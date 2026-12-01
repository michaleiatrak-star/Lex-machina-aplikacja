import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const MARKER = { caseLaw: "case-law.sqlite", coreLaw: "index.json" };
export function ragLocationFile(env = process.env) {
    const base = env.LOCALAPPDATA?.trim();
    return base ? path.join(base, "LexMachina", "rag-location.json") : path.join(os.homedir(), ".lex-machina", "rag-location.json");
}
export function readRagLocation(env = process.env) {
    try {
        return JSON.parse(fs.readFileSync(ragLocationFile(env), "utf8"));
    }
    catch {
        return {};
    }
}
function writeRagLocation(next, env = process.env) {
    const file = ragLocationFile(env);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 1));
    fs.renameSync(`${file}.tmp`, file);
}
/** The chosen directory of one kind, when the user set one (an environment variable still wins). */
export function chosenRagDir(kind, env = process.env) {
    const value = kind === "caseLaw" ? readRagLocation(env).caseLawDir : readRagLocation(env).coreLawDir;
    return value?.trim() ? path.resolve(value) : null;
}
function files(root) {
    const out = new Map();
    if (!fs.existsSync(root))
        return out;
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory())
                walk(full);
            else if (entry.isFile())
                out.set(path.relative(root, full), fs.statSync(full).size);
        }
    };
    walk(root);
    return out;
}
export function directorySize(root) {
    const all = files(root);
    return { files: all.size, bytes: [...all.values()].reduce((sum, size) => sum + size, 0) };
}
const inside = (child, parent) => {
    const relative = path.relative(parent, child);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
/** Checks a request; throws RAG_LOCATION_* with the reason. Returns the resolved target. */
export function validateRagTarget(kind, current, target, mode) {
    if (!target.trim() || !path.isAbsolute(target.trim()))
        throw new Error("RAG_LOCATION_NOT_ABSOLUTE");
    const resolved = path.resolve(target.trim());
    if (resolved === path.resolve(current))
        throw new Error("RAG_LOCATION_SAME");
    if (mode === "use") {
        if (!fs.existsSync(path.join(resolved, MARKER[kind])))
            throw new Error("RAG_LOCATION_NO_DATABASE");
        return resolved;
    }
    if (inside(resolved, current) || inside(current, resolved))
        throw new Error("RAG_LOCATION_NESTED");
    if (fs.existsSync(resolved) && fs.readdirSync(resolved).length)
        throw new Error("RAG_LOCATION_NOT_EMPTY");
    return resolved;
}
/** Records the change; a move waits for the next start, "use" switches the path for the next start. */
export function requestRagLocation(kind, current, target, mode, env = process.env) {
    const resolved = validateRagTarget(kind, current, target, mode);
    const state = readRagLocation(env);
    const pending = (state.pending ?? []).filter((move) => move.kind !== kind);
    const next = mode === "use"
        ? { ...state, pending, ...(kind === "caseLaw" ? { caseLawDir: resolved } : { coreLawDir: resolved }) }
        : { ...state, pending: [...pending, { kind, from: path.resolve(current), to: resolved }] };
    writeRagLocation(next, env);
    return next;
}
export function cancelRagMove(kind, env = process.env) {
    const state = readRagLocation(env);
    const next = { ...state, pending: (state.pending ?? []).filter((move) => move.kind !== kind) };
    writeRagLocation(next, env);
    return next;
}
/**
 * At start, before the databases open: each pending move is copied, checked file by file
 * (same names and sizes), switched, and only then the old directory is removed. A failed
 * copy leaves the old one in use and removes the partial copy.
 */
export function applyPendingRagMoves(env = process.env) {
    const state = readRagLocation(env);
    const results = [];
    if (!state.pending?.length)
        return results;
    let next = { ...state, pending: [] };
    for (const move of state.pending) {
        try {
            if (!fs.existsSync(move.from))
                throw new Error("RAG_MOVE_SOURCE_MISSING");
            // An empty target directory (allowed by validateRagTarget) is removed first: cpSync with
            // errorOnExist refuses an existing directory on some Node versions (EEXIST in CI on Node 22).
            if (fs.existsSync(move.to)) {
                if (fs.readdirSync(move.to).length)
                    throw new Error("RAG_LOCATION_NOT_EMPTY");
                fs.rmdirSync(move.to);
            }
            fs.mkdirSync(path.dirname(move.to), { recursive: true });
            fs.cpSync(move.from, move.to, { recursive: true, errorOnExist: true, force: false });
            const before = files(move.from), after = files(move.to);
            const mismatch = [...before].find(([name, size]) => after.get(name) !== size);
            if (mismatch)
                throw new Error(`RAG_MOVE_VERIFY_FAILED:${mismatch[0]}`);
            next = { ...next, ...(move.kind === "caseLaw" ? { caseLawDir: move.to } : { coreLawDir: move.to }) };
            writeRagLocation(next, env);
            // The new place is already in use: a failure to delete the old copy (for example a
            // write-protected program folder) must not undo the move, only be reported.
            let leftOld = "";
            try {
                fs.rmSync(move.from, { recursive: true, force: true });
            }
            catch {
                leftOld = `; stary katalog nie został usunięty: ${move.from}`;
            }
            const size = directorySize(move.to);
            results.push({ kind: move.kind, ok: true, detail: `${size.files} plików, ${(size.bytes / 1024 ** 2).toFixed(0)} MB${leftOld}` });
        }
        catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            if (!/RAG_MOVE_SOURCE_MISSING|RAG_LOCATION_NOT_EMPTY/u.test(detail))
                fs.rmSync(move.to, { recursive: true, force: true });
            results.push({ kind: move.kind, ok: false, detail });
        }
    }
    const last = results.at(-1);
    writeRagLocation({ ...next, ...(last ? { lastResult: { at: new Date().toISOString(), ...last } } : {}) }, env);
    for (const result of results)
        process.stderr.write(`RAG_MOVE:${result.kind}:${result.ok ? "OK" : "FAILED"}:${result.detail.slice(0, 200)}\n`);
    return results;
}
