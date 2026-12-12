// What a trained model already learned, per base model (user 2026-12-11: "ile już jest nauczone",
// "zbiór powiększany wraz z nowymi aktami, wtedy nauka tylko nowych"). Each finished run adds the
// fingerprints of its training examples (key and text: a changed article is a new example) and its
// LoRA adapter; the next run with "tylko nowe" learns the examples not among them, from that adapter.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type LearnedCounts = { examples: number; articles: number; acts: number; caseLaw: number; routing: number; rag?: number; canon?: number; mechanics?: number };

export type LearnedSummary = LearnedCounts & {
  base: string;
  runs: number;
  // Finished runs since the last one trained from the base weights (a rebuild, or the first run).
  runsSinceRebuild: number;
  lastAt: string | null;
  // The adapter of the last finished run: the next "tylko nowe" run continues from it.
  adapterDir: string | null;
};

type LedgerMeta = { base: string; counts: LearnedCounts; acts: string[]; runs: Array<{ runDir: string; at: string; added: number; rebuild?: boolean }>; adapterDir: string | null };

/**
 * The ledger of one learning track on a base model (user 2026-12-11: acts and routing learned apart,
 * case law from the RAG). The law (with or without routing) keeps the base's own ledger, as before;
 * routing alone has its own, so neither run continues from the other's adapter.
 */
// Routing with the mechanics continues the routing track (its adapter, its package folder "routing").
export function trainingLedger(base: string, scope: "LAW" | "ROUTING" | "BOTH" | "MECHANICS" | "ROUTING_MECHANICS" | "LAW_ON_ROUTING" | "STAGED"): string {
  // LAW_ON_ROUTING (STAGED as a track): the law learned on top of the routing adapter, its own ledger.
  if (scope === "LAW_ON_ROUTING" || scope === "STAGED") return `${base}@staged`;
  return scope === "ROUTING" || scope === "ROUTING_MECHANICS" ? `${base}@routing` : scope === "MECHANICS" ? `${base}@mechanics` : base;
}

/** What an example says, its source line aside: the same wording from a new t.j. is no new content. */
export function contentFingerprint(key: string, answer: string): string {
  return createHash("sha256").update(key).update("\n").update(answer.split("\n\nŹródło:")[0]!).digest("hex").slice(0, 16);
}

/** The base model's ledger: its id is the weights' repository ("speakleash/Bielik-11B-v3.2-Instruct"). */
export function ledgerFiles(root: string, base: string) {
  const name = base.replace(/[^\w.-]+/gu, "--");
  return { meta: path.join(root, "learned", `${name}.json`), keys: path.join(root, "learned", `${name}.keys`) };
}

export const KEYS_FILE = "learned-keys.tsv";

/** One example's fingerprint: its key and its text (the same article reworded is learned again). */
export function exampleFingerprint(key: string, line: string): string {
  return createHash("sha256").update(key).update("\n").update(line).digest("hex").slice(0, 16);
}

/** What an example teaches: routing, an article of an act ("eli#art"), or a ruling. */
export function exampleKind(key: string): "routing" | "article" | "amendments" | "caseLaw" | "rag" | "canon" | "mechanics" {
  // The mechanics of work (bielik-mechanics.ts): no law, no rulings learned.
  if (key.startsWith("mech:")) return "mechanics";
  if (key.startsWith("routing:") || key.startsWith("routing#")) return "routing";
  // The canon of rulings is learned on purpose; "caseLaw" are the rulings of the former full set.
  if (key.startsWith("canon:")) return "canon";
  if (key.startsWith("rag:")) return "rag";
  if (key.endsWith("#nowelizacje-po-tj") || key.endsWith("#status")) return "amendments";
  return key.includes("#") ? "article" : "caseLaw";
}

const EMPTY: LearnedCounts = { examples: 0, articles: 0, acts: 0, caseLaw: 0, routing: 0 };

function readMeta(root: string, base: string): LedgerMeta {
  try {
    return JSON.parse(fs.readFileSync(ledgerFiles(root, base).meta, "utf8")) as LedgerMeta;
  } catch {
    return { base, counts: { ...EMPTY }, acts: [], runs: [], adapterDir: null };
  }
}

export function learnedSummary(root: string, base: string): LearnedSummary {
  const meta = readMeta(root, base);
  const adapterDir = meta.adapterDir && fs.existsSync(`${meta.adapterDir}.complete`) ? meta.adapterDir : null;
  const lastRebuild = meta.runs.map((run, index) => (run.rebuild || index === 0 ? index : -1)).reduce((a, b) => Math.max(a, b), -1);
  const runsSinceRebuild = lastRebuild < 0 ? 0 : meta.runs.length - 1 - lastRebuild;
  return { ...meta.counts, base, runs: meta.runs.length, runsSinceRebuild, lastAt: meta.runs.at(-1)?.at ?? null, adapterDir };
}

/** The fingerprints learned on this base (empty: nothing yet). */
export function learnedFingerprints(root: string, base: string): Set<string> {
  return new Set(ledgerLines(root, base).map((line) => line.split(" ", 1)[0]!));
}

// One line per learned example: "<fingerprint> <key hash> <content fingerprint>"; the key hash counts
// an article once however often its wording changed.
function ledgerLines(root: string, base: string): string[] {
  try {
    return fs.readFileSync(ledgerFiles(root, base).keys, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

export const keyHash = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);

/** The keys learned on this base (hashed): an article learned before whose wording changed or was repealed. */
export function learnedKeys(root: string, base: string): Set<string> {
  return new Set(ledgerLines(root, base).map((line) => line.split(" ")[1] ?? "").filter(Boolean));
}

/** The contents learned (an example whose only change is its source: learned once more, not three times). */
export function learnedContents(root: string, base: string): Set<string> {
  return new Set(ledgerLines(root, base).map((line) => line.split(" ")[2] ?? "").filter(Boolean));
}

/** A finished run: its examples join the ledger, its adapter is the one the next run continues from. */
// rebuild: the run trained a new adapter on the whole set from the base weights, so the ledger
// starts again from its examples (what earlier adapters learned, an old wording included, is gone).
export function recordLearned(root: string, base: string, runDir: string, adapterDir: string, at: string = new Date().toISOString(), rebuild = false): LearnedSummary {
  const files = ledgerFiles(root, base);
  fs.mkdirSync(path.dirname(files.meta), { recursive: true });
  if (rebuild && !readMeta(root, base).runs.some((run) => run.runDir === runDir)) {
    const kept = readMeta(root, base).runs;
    fs.rmSync(files.keys, { force: true });
    const fresh: LedgerMeta = { base, counts: { ...EMPTY }, acts: [], runs: kept.map((run) => ({ ...run, added: 0 })), adapterDir: null };
    fs.writeFileSync(files.meta, JSON.stringify(fresh));
  }
  const meta = readMeta(root, base);
  if (meta.runs.some((run) => run.runDir === runDir)) return learnedSummary(root, base);
  const lines0 = ledgerLines(root, base);
  const known = new Set(lines0.map((line) => line.split(" ", 1)[0]!));
  const knownKeys = new Set(lines0.map((line) => line.split(" ")[1] ?? ""));
  const acts = new Set(meta.acts);
  const added: string[] = [];
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(path.join(runDir, "dataset", KEYS_FILE), "utf8").split("\n");
  } catch {
    lines = [];
  }
  for (const line of lines) {
    const [fingerprint, key, content] = line.split("\t", 3);
    if (!fingerprint || !key || known.has(fingerprint)) continue;
    known.add(fingerprint);
    const hashed = keyHash(key);
    added.push(`${fingerprint} ${hashed}${content ? ` ${content}` : ""}`);
    meta.counts.examples += 1;
    if (knownKeys.has(hashed)) continue;
    knownKeys.add(hashed);
    const kind = exampleKind(key);
    if (kind === "routing") meta.counts.routing += 1;
    else if (kind === "rag") meta.counts.rag = (meta.counts.rag ?? 0) + 1;
    else if (kind === "mechanics") meta.counts.mechanics = (meta.counts.mechanics ?? 0) + 1;
    else if (kind === "canon") {
      if (!key.includes("#")) meta.counts.canon = (meta.counts.canon ?? 0) + 1;
    }
    else if (kind === "caseLaw") meta.counts.caseLaw += 1;
    else if (kind === "amendments") acts.add(key.slice(0, key.indexOf("#")));
    else {
      meta.counts.articles += 1;
      acts.add(key.slice(0, key.indexOf("#")));
    }
  }
  if (added.length) fs.appendFileSync(files.keys, `${added.join("\n")}\n`);
  meta.acts = [...acts].sort();
  meta.counts.acts = meta.acts.length;
  meta.runs.push({ runDir, at, added: added.length, ...(rebuild ? { rebuild: true } : {}) });
  meta.adapterDir = adapterDir;
  const temporary = `${files.meta}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(meta));
  fs.renameSync(temporary, files.meta);
  return learnedSummary(root, base);
}
