import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JsonLineWorker, WorkerStartBackoff, WorkerStartError } from "./json-line-worker.js";
/**
 * Grammatical cases a model may request for a person token:
 * [PII:PERSON:0001|INS] -> "Janem Kowalskim".
 */
export const PERSON_CASES = [
    "NOM",
    "GEN",
    "DAT",
    "ACC",
    "INS",
    "LOC",
    "VOC"
];
const WORKER_CASE = {
    nom: "NOM",
    gen: "GEN",
    dat: "DAT",
    acc: "ACC",
    inst: "INS",
    loc: "LOC",
    voc: "VOC"
};
const CASE_TO_WORKER = {
    NOM: "nom",
    GEN: "gen",
    DAT: "dat",
    ACC: "acc",
    INS: "inst",
    LOC: "loc",
    VOC: "voc"
};
const NAME_TEXT = /^[\p{L}\p{M}'’. -]{1,200}$/u;
/**
 * Word forms the user confirmed ("Müller" -> DAT "Müllerowi"). Stored per
 * word, not per person or case, so the file is a spelling dictionary rather
 * than a list of clients.
 */
export function defaultNameExceptionsPath(env = process.env) {
    const override = env.LEX_NAME_EXCEPTIONS?.trim();
    if (override)
        return path.resolve(override);
    const base = env.LOCALAPPDATA?.trim();
    return base
        ? path.resolve(base, "LexMachina", "privacy", "name-forms.json")
        : path.resolve(os.homedir(), ".lex-machina", "privacy", "name-forms.json");
}
export async function saveNameFormCorrection(file, correction) {
    if (!NAME_TEXT.test(correction.canonical) ||
        !NAME_TEXT.test(correction.text) ||
        !PERSON_CASES.includes(correction.case) ||
        (correction.gender !== "m1" && correction.gender !== "f")) {
        throw new Error("NAME_FORM_INVALID");
    }
    const words = correction.canonical.trim().split(/[\s-]+/u);
    const forms = correction.text.trim().split(/[\s-]+/u);
    if (words.length !== forms.length) {
        throw new Error("NAME_FORM_WORDS_MISMATCH");
    }
    let entries = {};
    try {
        entries = JSON.parse(await readFile(file, "utf8"));
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
    words.forEach((word, index) => {
        const byGender = (entries[word] ??= {});
        const paradigm = (byGender[correction.gender] ??= {});
        paradigm.nom ??= word;
        paradigm[CASE_TO_WORKER[correction.case]] = forms[index];
    });
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(entries, null, 1), { encoding: "utf8", mode: 0o600 });
    await rename(temporary, file);
}
function defaultWorkerPath() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(here, "../../../privacy/polish_person_morphology.py");
}
function toEntity(raw) {
    if (!raw || typeof raw !== "object")
        return null;
    const value = raw;
    const forms = value.forms;
    if (typeof value.canonical !== "string" || !forms)
        return null;
    const mapped = {};
    for (const [key, form] of Object.entries(forms)) {
        const personCase = WORKER_CASE[key];
        if (!personCase || typeof form?.text !== "string")
            return null;
        mapped[personCase] = {
            text: form.text,
            source: String(form.source ?? "unresolved"),
            confidence: Number(form.confidence ?? 0)
        };
    }
    if (PERSON_CASES.some((personCase) => !mapped[personCase]))
        return null;
    return {
        canonical: value.canonical,
        gender: value.gender === "f" || value.gender === "m3" || value.gender === "n"
            ? value.gender
            : "m1",
        genderAlternatives: Array.isArray(value.genderAlternatives)
            ? value.genderAlternatives.map(String)
            : [],
        status: value.status === "gender_ambiguous" || value.status === "needs_review"
            ? value.status
            : "ok",
        forms: mapped,
        warnings: Array.isArray(value.warnings) ? value.warnings.map(String) : [],
        ...(value.number === "pl" ? { number: "pl" } : {})
    };
}
/** Morfeusz2/SGJP engine in the payload Python (same interpreter as Stanza NER). */
export class LocalPersonMorphology {
    timeoutMs;
    python;
    workerPath;
    exceptionsPath;
    cache = new Map();
    addressCache = new Map();
    // Morfeusz, SGJP and the name bases loaded once for every page and file of the session,
    // not a fresh Python per page (the start-stop that made long documents slow).
    persistent;
    backoff = new WorkerStartBackoff();
    worker = null;
    constructor(options = {}, timeoutMs = options.timeoutMs ?? 120_000) {
        this.timeoutMs = timeoutMs;
        this.python =
            options.python ??
                process.env.LEX_NER_PYTHON ??
                "python3";
        this.workerPath =
            options.workerPath ??
                process.env.LEX_PERSON_MORPHOLOGY_WORKER ??
                defaultWorkerPath();
        this.exceptionsPath =
            options.exceptionsPath ??
                defaultNameExceptionsPath();
        this.persistent = options.persistent ?? process.env.LEX_PERSON_MORPHOLOGY_PERSISTENT !== "0";
    }
    /** Starts the worker in the background (server start), so no document waits for it. */
    warmUp() {
        if (this.persistent)
            void this.analyze(["Jana Kowalskiego"]).catch(() => undefined);
    }
    close() {
        this.worker?.close();
        this.worker = null;
    }
    async saveCorrection(correction) {
        await saveNameFormCorrection(this.exceptionsPath, correction);
        this.cache.clear();
        this.addressCache.clear();
        // The worker read the exceptions at its start: the next request starts it with the new file.
        this.close();
    }
    async analyze(surfaces, hints = []) {
        // The cache key carries the hints: "Kowalskim" alone and after "państwu" differ.
        const keys = surfaces.map((surface, index) => {
            const hint = hints[index];
            return hint?.genderHint || hint?.numberHint || hint?.contextHint
                ? `${surface}\u0000${hint.genderHint ?? ""}\u0000${hint.numberHint ?? ""}\u0000${hint.contextHint ?? ""}`
                : surface;
        });
        const hintByKey = new Map(keys.map((key, index) => [key, hints[index]]));
        return this.cached(keys, this.cache, (missing) => this.run(missing.map((key) => ({ surface: key.split("\u0000")[0], ...(hintByKey.get(key) ?? {}) })), []).then((r) => r.persons));
    }
    async analyzeAddresses(surfaces) {
        return this.cached(surfaces, this.addressCache, (missing) => this.run([], missing).then((r) => r.addresses));
    }
    async knownWords(words) {
        if (!words.length)
            return [];
        return (await this.run([], [], words)).known;
    }
    async cached(surfaces, cache, load) {
        const missing = [...new Set(surfaces)].filter((surface) => !cache.has(surface));
        if (missing.length > 0) {
            const results = await load(missing);
            missing.forEach((surface, index) => {
                cache.set(surface, results[index] ?? null);
            });
        }
        return surfaces.map((surface) => cache.get(surface) ?? null);
    }
    async run(surfaces, addresses, words = []) {
        const request = {
            persons: surfaces.map((item) => (typeof item === "string" ? { surface: item } : item)),
            addresses: addresses.map((surface) => ({ surface })),
            words
        };
        let parsed = null;
        if (this.persistent && this.backoff.usable()) {
            this.worker ??= new JsonLineWorker("Person morphology", this.python, ["-X", "utf8", this.workerPath, "--serve"], 2 * 60 * 1000, this.timeoutMs, { LEX_NAME_EXCEPTIONS: this.exceptionsPath });
            try {
                parsed = await this.worker.ask(JSON.stringify(request));
                this.backoff.started();
            }
            catch (error) {
                if (error instanceof WorkerStartError) {
                    this.backoff.failed();
                    process.stderr.write(`LOCAL_PERSON_MORPHOLOGY_PERSISTENT_UNAVAILABLE:${error.message.slice(0, 300)}\n`);
                }
                else {
                    process.stderr.write(`LOCAL_PERSON_MORPHOLOGY_RETRY:${(error instanceof Error ? error.message : String(error)).slice(0, 300)}\n`);
                    this.close();
                }
            }
        }
        parsed ??= await this.oneShot(request);
        return {
            persons: (parsed.persons ?? []).map(toEntity),
            addresses: (parsed.addresses ?? []).map(toEntity),
            known: words.map((_, index) => parsed.known?.[index] === true)
        };
    }
    async oneShot(request) {
        const tempRoot = await mkdtemp(path.join(os.tmpdir(), "lex-person-morphology-"));
        const input = path.join(tempRoot, "input.json");
        const output = path.join(tempRoot, "output.json");
        try {
            await writeFile(input, JSON.stringify(request), "utf8");
            await new Promise((resolve, reject) => {
                const child = spawn(this.python, ["-X", "utf8", this.workerPath, "--input", input, "--output", output], {
                    windowsHide: true,
                    stdio: ["ignore", "ignore", "pipe"],
                    env: { ...process.env, LEX_NAME_EXCEPTIONS: this.exceptionsPath }
                });
                let stderr = "";
                child.stderr?.on("data", (chunk) => {
                    stderr = (stderr + String(chunk)).slice(-4000);
                });
                const timer = setTimeout(() => {
                    child.kill();
                    reject(new Error("PERSON_MORPHOLOGY_TIMEOUT"));
                }, this.timeoutMs);
                child.once("error", (error) => {
                    clearTimeout(timer);
                    reject(error);
                });
                child.once("exit", (code) => {
                    clearTimeout(timer);
                    if (code === 0)
                        resolve();
                    else
                        reject(new Error(`PERSON_MORPHOLOGY_FAILED:${code}:${stderr.trim().slice(-400)}`));
                });
            });
            return JSON.parse(await readFile(output, "utf8"));
        }
        finally {
            await rm(tempRoot, { recursive: true, force: true });
        }
    }
}
