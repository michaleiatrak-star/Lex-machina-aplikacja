import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

/**
 * Developer mode: training Bielik on the local RAG (user 2026-12-01: "narzędzie w trybie
 * developerskim do trenowania bielika z bazy RAG ... z opcją eksportu bielika, aby wytrenowany był
 * częścią przyszłych wersji aplikacji").
 *
 * 1. dataset: chat examples from the ELI copy (article wording with its ELI address and the copy's
 *    date) and from the case-law database (thesis of a ruling with court, date, signature, link);
 * 2. training: LoRA on the Hugging Face weights of Bielik (a GGUF cannot be trained), run by
 *    storage/bielik_lora_train.py in a Python environment with torch, transformers and peft;
 * 3. export: LoRA merged, converted to GGUF and quantized with llama.cpp, then a model-pack entry
 *    (release-source.json) that build-model-pack-release signs for a future release.
 *
 * Training does not replace the sources: the app still checks every provision in ELI. The model
 * learns the language and form of answers on current law; its memory is never the source.
 */

export type TrainingExample = { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> };

export type DatasetOptions = {
  coreLawDir: string;
  caseLawDir: string;
  outDir: string;
  maxArticleChars?: number;
  maxCaseLaw?: number;
  validShare?: number;
};

export type DatasetManifest = {
  createdAt: string;
  train: number;
  valid: number;
  sources: { eliActs: number; eliArticles: number; caseLaw: number; newestEliCopy: string | null };
  sha256: { train: string; valid: string };
};

const SYSTEM = "Jesteś asystentem prawnym Lex Machina. Odpowiadasz po polsku, podajesz źródło (adres ELI albo sygnaturę i sąd) i datę stanu prawnego. Brzmienie przepisu sprawdza się zawsze w źródle urzędowym.";

const REPEALED = /uchylon|wygasł|nieobowiązując/iu;

type CoreRecordLike = {
  eli?: string;
  title?: string;
  status?: string | null;
  textSource?: string;
  fetchedAt?: string;
  articleOrder?: string[];
  articles?: Record<string, string>;
  extractionCheck?: { suspectArticles?: string[] };
};

type CardLike = { court?: string; date?: string | null; signatures?: string[]; summary?: string | null; url?: string | null; kind?: string | null; legalBases?: string[] };

function inValid(key: string, share: number): boolean {
  const byte = createHash("sha256").update(key).digest()[0]!;
  return byte / 256 < share;
}

/**
 * Text read from an old PDF or a scan often splits words into letters ("o b o w iąza ny"):
 * such an article would teach broken Polish. Share of one-letter tokens other than the
 * one-letter Polish words.
 */
const SHORT_WORDS = new Set(["a", "i", "o", "u", "w", "z", "na", "do", "od", "po", "za", "we", "ze", "ku", "to", "ta", "te", "go", "mu", "mi", "ci", "je", "ją", "są", "by", "bo", "że", "co", "ma", "nr", "r", "ust", "pkt", "lit", "art", "dz", "poz", "tj", "np", "zł", "m", "km", "ha", "kg", "lub", "nie", "ani", "albo", "oraz", "się", "jak", "czy", "ich", "jej", "ten", "tym", "tej", "pod", "nad", "bez", "dla", "ii", "iii", "iv", "vi", "vii", "ix", "xi", "xii"]);

export function looksGarbled(text: string): boolean {
  const cleaned = text
    .replace(/\d+\p{L}{0,4}/gu, " ") // article and point numbers: 94f, 44sb
    .replace(/lit\.\s*\p{L}{1,3}(?!\p{L})/gu, " ") // lit. b, lit. aa
    .replace(/(?<![\p{L}])\p{L}{1,2}[).](?=\s|$)/gu, " "); // a) b) points, initials "K."
  const tokens = cleaned.split(/\s+/u).map((token) => token.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")).filter((token) => /\p{L}/u.test(token));
  if (tokens.length < 8) return false;
  let bad = 0;
  for (const token of tokens) {
    if (/\p{L}[~:'/|{}]\p{L}/u.test(token)) bad += 1; // "kon/wen-c:ji", "użyt'e"
    else if (/^\p{Ll}{1,2}$/u.test(token) && !SHORT_WORDS.has(token)) bad += 1; // "kt óry", "dat ę"
  }
  return bad / tokens.length > 0.04;
}

function* eliExamples(dir: string, maxChars: number, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    let record: CoreRecordLike;
    try {
      record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as CoreRecordLike;
    } catch {
      continue;
    }
    if (!record.eli || !record.title || !record.articles || record.textSource === "none") continue;
    if (record.status && REPEALED.test(record.status)) continue;
    const suspect = new Set(record.extractionCheck?.suspectArticles ?? []);
    const date = record.fetchedAt?.slice(0, 10) ?? null;
    if (date && (!stats.newestEliCopy || date > stats.newestEliCopy)) stats.newestEliCopy = date;
    stats.eliActs += 1;
    for (const article of record.articleOrder ?? Object.keys(record.articles)) {
      const text = record.articles[article]?.trim();
      // Articles whose extraction is in doubt and repealed units do not teach the wording.
      if (!text || suspect.has(article) || text.length > maxChars || looksGarbled(text) || /^\(?uchylony\)?\.?$/iu.test(text.replace(/^Art\.\s*\S+\s*/u, ""))) continue;
      stats.eliArticles += 1;
      yield [`${record.eli}#${article}`, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Jakie jest brzmienie art. ${article} aktu: ${record.title.replace(/[.\s]+$/u, "")}?` },
          { role: "assistant", content: `${text}\n\nŹródło: ${record.eli} (ELI), tekst z kopii aktu pobranej ${date ?? "bez daty"}. Przed powołaniem sprawdź brzmienie na dzień zdarzenia.` }
        ]
      }];
    }
  }
}

function* caseLawExamples(dir: string, limit: number, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  const file = path.join(dir, "case-law.sqlite");
  if (!fs.existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare("SELECT id, card FROM documents ORDER BY id").iterate() as Iterable<{ id: string; card: string }>;
    for (const row of rows) {
      if (stats.caseLaw >= limit) break;
      let card: CardLike;
      try {
        card = JSON.parse(row.card) as CardLike;
      } catch {
        continue;
      }
      const summary = card.summary?.trim();
      const signature = card.signatures?.[0];
      if (!summary || !signature || !card.court || summary.length < 40) continue;
      stats.caseLaw += 1;
      const bases = card.legalBases?.length ? `\nPodstawa prawna: ${card.legalBases.slice(0, 6).join("; ")}.` : "";
      yield [row.id, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Co rozstrzygnął ${card.court} w sprawie ${signature}${card.date ? ` (${card.date})` : ""}?` },
          { role: "assistant", content: `${summary}${bases}\n\nŹródło: ${card.court}, ${card.kind ?? "orzeczenie"} z ${card.date ?? "daty nieustalonej"}, sygn. ${signature}${card.url ? `, ${card.url}` : ""}.` }
        ]
      }];
    }
  } finally {
    db.close();
  }
}

/** Writes train.jsonl, valid.jsonl and manifest.json to outDir. */
export async function buildTrainingDataset(options: DatasetOptions): Promise<DatasetManifest> {
  fs.mkdirSync(options.outDir, { recursive: true });
  const share = options.validShare ?? 0.02;
  const stats: DatasetManifest["sources"] = { eliActs: 0, eliArticles: 0, caseLaw: 0, newestEliCopy: null };
  const trainPath = path.join(options.outDir, "train.jsonl");
  const validPath = path.join(options.outDir, "valid.jsonl");
  const train = fs.openSync(trainPath, "w");
  const valid = fs.openSync(validPath, "w");
  const hash = { train: createHash("sha256"), valid: createHash("sha256") };
  const count = { train: 0, valid: 0 };
  try {
    const all = [
      eliExamples(options.coreLawDir, options.maxArticleChars ?? 6_000, stats),
      caseLawExamples(options.caseLawDir, options.maxCaseLaw ?? 200_000, stats)
    ];
    for (const source of all) {
      for (const [key, example] of source) {
        const line = `${JSON.stringify(example)}\n`;
        const part = inValid(key, share) ? "valid" : "train";
        fs.writeSync(part === "valid" ? valid : train, line);
        hash[part].update(line);
        count[part] += 1;
        // Let the server answer between batches: the whole copy is ~100 000 examples.
        if ((count.train + count.valid) % 2_000 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
    }
  } finally {
    fs.closeSync(train);
    fs.closeSync(valid);
  }
  const manifest: DatasetManifest = {
    createdAt: new Date().toISOString(),
    train: count.train,
    valid: count.valid,
    sources: stats,
    sha256: { train: hash.train.digest("hex"), valid: hash.valid.digest("hex") }
  };
  fs.writeFileSync(path.join(options.outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
  return manifest;
}

// ---------------------------------------------------------------- training job

export type TrainingSettings = {
  baseModelDir: string;
  llamaCppDir: string;
  epochs: number;
  learningRate: number;
  loraRank: number;
  quantization: "Q4_K_M" | "Q5_K_M" | "Q8_0";
};

export const DEFAULT_TRAINING_SETTINGS: TrainingSettings = { baseModelDir: "", llamaCppDir: "", epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M" };

export function readTrainingSettings(env: NodeJS.ProcessEnv = process.env): TrainingSettings {
  try {
    return { ...DEFAULT_TRAINING_SETTINGS, ...(JSON.parse(fs.readFileSync(path.join(trainingRoot(env), "settings.json"), "utf8")) as Partial<TrainingSettings>) };
  } catch {
    return { ...DEFAULT_TRAINING_SETTINGS };
  }
}

export function saveTrainingSettings(settings: TrainingSettings, env: NodeJS.ProcessEnv = process.env): void {
  fs.mkdirSync(trainingRoot(env), { recursive: true });
  fs.writeFileSync(path.join(trainingRoot(env), "settings.json"), JSON.stringify(settings, null, 1));
}

export type TrainingCheck = { python: string | null; torch: boolean; cuda: boolean; gpuMemoryGb: number | null; packages: string[]; baseModel: boolean; llamaCpp: boolean; problems: string[] };

export type TrainingPhase = "IDLE" | "DATASET" | "TRAINING" | "MERGING" | "CONVERTING" | "DONE" | "FAILED" | "CANCELLED";

export type TrainingStatus = {
  phase: TrainingPhase;
  startedAt: string | null;
  step: number;
  totalSteps: number;
  loss: number | null;
  validLoss: number | null;
  dataset: DatasetManifest | null;
  gguf: { path: string; bytes: number; sha256: string } | null;
  error: string | null;
  log: string[];
};

export function trainingRoot(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "bielik-training") : path.join(os.homedir(), ".lex-machina", "bielik-training");
}

export function trainingScript(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/bielik_lora_train.py");
}

function pythonCandidates(env: NodeJS.ProcessEnv): string[] {
  const configured = env.LEX_TRAIN_PYTHON?.trim();
  return configured ? [configured] : process.platform === "win32" ? ["py", "python"] : ["python3", "python"];
}

function probe(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8", timeout: 120_000, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/** Checks what training needs (asynchronously: importing torch takes seconds); installs nothing. */
export async function checkTraining(settings: Pick<TrainingSettings, "baseModelDir" | "llamaCppDir">, env: NodeJS.ProcessEnv = process.env): Promise<TrainingCheck> {
  const problems: string[] = [];
  let python: string | null = null;
  let report: { torch?: boolean; cuda?: boolean; gpu?: number | null; missing?: string[] } = {};
  for (const candidate of pythonCandidates(env)) {
    const stdout = await probe(candidate, [trainingScript(), "--check"]);
    if (stdout?.trim()) {
      python = candidate;
      try {
        report = JSON.parse(stdout.trim().split("\n").at(-1)!) as typeof report;
      } catch {
        report = {};
      }
      break;
    }
  }
  if (!python) problems.push("TRAIN_PYTHON_MISSING");
  const packages = report.missing ?? [];
  if (python && packages.length) problems.push("TRAIN_PACKAGES_MISSING");
  if (python && !report.cuda) problems.push("TRAIN_NO_GPU");
  const baseModel = Boolean(settings.baseModelDir) && fs.existsSync(path.join(settings.baseModelDir, "config.json"));
  if (!baseModel) problems.push("TRAIN_BASE_MODEL_MISSING");
  const llamaCpp = Boolean(settings.llamaCppDir) && fs.existsSync(path.join(settings.llamaCppDir, "convert_hf_to_gguf.py"));
  if (!llamaCpp) problems.push("TRAIN_LLAMA_CPP_MISSING");
  return { python, torch: Boolean(report.torch), cuda: Boolean(report.cuda), gpuMemoryGb: report.gpu ?? null, packages, baseModel, llamaCpp, problems };
}

const PROGRESS = /^BIELIK_TRAIN:(\w+)(?::(.*))?$/u;

/** Reads one line of the training script into the status (exported for tests). */
export function applyTrainingLine(status: TrainingStatus, line: string): TrainingStatus {
  const match = PROGRESS.exec(line.trim());
  if (!match) {
    if (line.trim()) status.log = [...status.log, line.trim().slice(0, 300)].slice(-40);
    return status;
  }
  const fields = Object.fromEntries((match[2] ?? "").split(";").filter(Boolean).map((pair) => pair.split("=", 2) as [string, string]));
  switch (match[1]) {
    case "PHASE":
      status.phase = (fields.phase as TrainingPhase) ?? status.phase;
      break;
    case "STEP":
      status.step = Number(fields.step ?? status.step);
      status.totalSteps = Number(fields.total ?? status.totalSteps);
      if (fields.loss) status.loss = Number(fields.loss);
      break;
    case "EVAL":
      if (fields.loss) status.validLoss = Number(fields.loss);
      break;
    case "ERROR":
      status.phase = "FAILED";
      status.error = fields.code ?? "TRAIN_FAILED";
      break;
  }
  return status;
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

export class BielikTrainer {
  private child: ChildProcess | null = null;
  private checking = false;
  private state: TrainingStatus = { phase: "IDLE", startedAt: null, step: 0, totalSteps: 0, loss: null, validLoss: null, dataset: null, gguf: null, error: null, log: [] };

  constructor(
    private readonly sources: () => { coreLawDir: string; caseLawDir: string },
    private readonly root: string = trainingRoot(),
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  status(): TrainingStatus {
    return { ...this.state, log: [...this.state.log] };
  }

  running(): boolean {
    return this.child !== null || this.state.phase === "DATASET";
  }

  /** Builds the dataset, then starts the training script; returns at once. */
  async start(settings: TrainingSettings, options: { allowCpu?: boolean } = {}): Promise<void> {
    if (this.running() || this.checking) throw new Error("TRAIN_ALREADY_RUNNING");
    this.checking = true;
    let check: TrainingCheck;
    try {
      check = await checkTraining(settings, this.env);
    } finally {
      this.checking = false;
    }
    // Without a CUDA card an 11B model would train for weeks: refused unless asked for (tests, a tiny model).
    const blocking = check.problems.filter((problem) => !(options.allowCpu && problem === "TRAIN_NO_GPU"));
    if (blocking.length) throw new Error(blocking[0]!);
    const runDir = path.join(this.root, new Date().toISOString().replace(/[:.]/g, "-"));
    this.state = { phase: "DATASET", startedAt: new Date().toISOString(), step: 0, totalSteps: 0, loss: null, validLoss: null, dataset: null, gguf: null, error: null, log: [] };
    try {
      this.state.dataset = await buildTrainingDataset({ ...this.sources(), outDir: path.join(runDir, "dataset") });
    } catch (error) {
      this.state.phase = "FAILED";
      this.state.error = error instanceof Error ? error.message : String(error);
      return;
    }
    if (!this.state.dataset.train) {
      this.state.phase = "FAILED";
      this.state.error = "TRAIN_DATASET_EMPTY";
      return;
    }
    this.state.phase = "TRAINING";
    const child = spawn(check.python!, [
      trainingScript(),
      "--base", settings.baseModelDir,
      "--data", path.join(runDir, "dataset"),
      "--out", runDir,
      "--llama-cpp", settings.llamaCppDir,
      "--epochs", String(settings.epochs),
      "--lr", String(settings.learningRate),
      "--rank", String(settings.loraRank),
      "--quant", settings.quantization
    ], { windowsHide: true, env: { ...this.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", TQDM_DISABLE: "1", HF_HUB_OFFLINE: "1" } });
    this.child = child;
    // One buffer per stream: interleaved stdout and stderr chunks would cut each other's lines.
    const reader = () => {
      let buffer = "";
      return (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split(/[\r\n]+/u);
        buffer = lines.pop() ?? "";
        for (const line of lines) applyTrainingLine(this.state, line);
      };
    };
    child.stdout?.on("data", reader());
    child.stderr?.on("data", reader());
    child.on("close", async (code) => {
      this.child = null;
      if (this.state.phase === "CANCELLED") return;
      const gguf = fs.existsSync(runDir) ? fs.readdirSync(runDir).find((name) => name.endsWith(".gguf")) : undefined;
      if (code === 0 && gguf) {
        const file = path.join(runDir, gguf);
        try {
          this.state.gguf = { path: file, bytes: fs.statSync(file).size, sha256: await sha256File(file) };
          this.state.phase = "DONE";
        } catch (error) {
          this.state.phase = "FAILED";
          this.state.error = error instanceof Error ? error.message : String(error);
        }
      } else if (this.state.phase !== "FAILED") {
        this.state.phase = "FAILED";
        this.state.error = `TRAIN_EXIT_${code ?? "SIGNAL"}`;
      }
    });
  }

  cancel(): void {
    if (!this.child) return;
    this.state.phase = "CANCELLED";
    this.child.kill();
    this.child = null;
  }

  /**
   * Copies the trained GGUF to targetDir with a release-source.json entry for
   * build-model-pack-release (the pack is signed in the release, not here) and the
   * dataset manifest (what the model learned from, and as of when).
   */
  async export(targetDir: string, publishUrl: string | null): Promise<{ files: string[] }> {
    const gguf = this.state.gguf;
    if (this.state.phase !== "DONE" || !gguf) throw new Error("TRAIN_NOTHING_TO_EXPORT");
    if (!path.isAbsolute(targetDir)) throw new Error("TRAIN_EXPORT_NOT_ABSOLUTE");
    if (publishUrl && !/^https:\/\/[^\s]+\.gguf$/iu.test(publishUrl)) throw new Error("TRAIN_EXPORT_URL_INVALID");
    fs.mkdirSync(targetDir, { recursive: true });
    const stamp = (this.state.dataset?.sources.newestEliCopy ?? new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    const quant = /\.(Q\d_K_M|Q8_0)\.gguf$/u.exec(gguf.path)?.[1] ?? "Q4_K_M";
    const filename = `Bielik-11B-v3.0-Lex-${stamp}.${quant}.gguf`;
    const target = path.join(targetDir, filename);
    await fs.promises.copyFile(gguf.path, target);
    if ((await sha256File(target)) !== gguf.sha256) {
      fs.rmSync(target, { force: true });
      throw new Error("TRAIN_EXPORT_VERIFY_FAILED");
    }
    const entry = {
      id: `local/bielik-11b-v3-lex-${stamp}-${quant.toLowerCase().replace(/_/g, "")}`,
      displayName: `Bielik 11B v3 Lex (prawo na ${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}) ${quant}`,
      updateFamily: "BIELIK",
      sourceModel: "speakleash/Bielik-11B-v3.0-Instruct",
      filename,
      ...(publishUrl ? { url: publishUrl } : {}),
      sha256: gguf.sha256,
      quantization: quant,
      nativeContext: 32_768,
      minimumContext: 32_000,
      maximumRuntimeContext: 200_000,
      license: "Apache-2.0"
    };
    const release = path.join(targetDir, "release-source.json");
    fs.writeFileSync(release, JSON.stringify({ models: { localLlm: [entry] } }, null, 2));
    const manifest = path.join(targetDir, "training-dataset.json");
    fs.writeFileSync(manifest, JSON.stringify(this.state.dataset, null, 1));
    return { files: [target, release, manifest] };
  }
}
