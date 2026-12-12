// What a trained model learned, carried between computers (user 2026-12-12: "import i eksport
// wytrenowanych danych przez model aby za każdym razem nie było potrzeby treningu od 0"). A package is
// a folder: per track (law, routing, mechanics) the LoRA adapter the next "tylko nowe" run continues
// from and the ledger of the examples it learned, optionally the finished GGUF, and manifest.json with
// every file's size and SHA-256. Imported, the package becomes the point the next run continues from.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { learnedSummary, ledgerFiles, trainingLedger, type LearnedSummary } from "./bielik-learned.js";

export const KNOWLEDGE_FORMAT = "lex-machina/bielik-knowledge";
export const KNOWLEDGE_MANIFEST = "manifest.json";

export type KnowledgeTrack = "LAW" | "ROUTING" | "MECHANICS" | "STAGED";
const TRACKS: KnowledgeTrack[] = ["LAW", "ROUTING", "MECHANICS", "STAGED"];
// STAGED: the law learned on the routing adapter (scope LAW_ON_ROUTING).
const TRACK_DIR: Record<KnowledgeTrack, string> = { LAW: "prawo", ROUTING: "routing", MECHANICS: "mechanika", STAGED: "prawo-na-routingu" };

export type KnowledgeModel = { filename: string; id: string; displayName: string; quantization: string; sha256: string };
type PackedFile = { path: string; bytes: number; sha256: string };

export type KnowledgeManifest = {
  format: typeof KNOWLEDGE_FORMAT;
  version: 1;
  createdAt: string;
  base: string;
  tracks: Partial<Record<KnowledgeTrack, Omit<LearnedSummary, "adapterDir" | "base"> & { adapter: boolean }>>;
  model?: KnowledgeModel;
  files: PackedFile[];
};

export type ImportedKnowledge = {
  base: string;
  tracks: KnowledgeTrack[];
  replaced: KnowledgeTrack[];
  // The finished model of the package, ready for installTrainedBielik (null: the package has none).
  model: (KnowledgeModel & { ggufPath: string }) | null;
};

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function filesUnder(dir: string, prefix = ""): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`) : entry.isFile() ? [`${prefix}${entry.name}`] : []
  );
}

const stampNow = (at: Date) => at.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

/** Writes the package of base into a new folder inside targetDir; the manifest last (no manifest: an unfinished package). */
export async function exportKnowledge(args: { root: string; base: string; targetDir: string; model?: (KnowledgeModel & { ggufPath: string }) | null; now?: Date }): Promise<{ dir: string; manifest: KnowledgeManifest }> {
  if (!path.isAbsolute(args.targetDir)) throw new Error("TRAIN_EXPORT_NOT_ABSOLUTE");
  const now = args.now ?? new Date();
  const tracks = TRACKS.filter((track) => fs.existsSync(ledgerFiles(args.root, trainingLedger(args.base, track)).meta));
  if (!tracks.length) throw new Error("TRAIN_KNOWLEDGE_EMPTY");
  const dir = path.join(args.targetDir, `lex-wiedza-${args.base.split("/").pop()!.replace(/[^\w.-]+/gu, "-")}-${stampNow(now)}`);
  fs.mkdirSync(dir, { recursive: true });
  const files: PackedFile[] = [];
  const put = async (source: string, relative: string) => {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(source, target);
    files.push({ path: relative, bytes: fs.statSync(target).size, sha256: await sha256File(target) });
  };
  try {
    const manifest: KnowledgeManifest = { format: KNOWLEDGE_FORMAT, version: 1, createdAt: now.toISOString(), base: args.base, tracks: {}, files };
    for (const track of tracks) {
      const ledger = trainingLedger(args.base, track);
      const { meta, keys } = ledgerFiles(args.root, ledger);
      const summary = learnedSummary(args.root, ledger);
      const folder = TRACK_DIR[track];
      // The adapter's path is this computer's: in the package it is the folder beside the ledger.
      const stored = JSON.parse(fs.readFileSync(meta, "utf8")) as Record<string, unknown>;
      const ledgerCopy = path.join(dir, folder, "ledger.json");
      fs.mkdirSync(path.dirname(ledgerCopy), { recursive: true });
      fs.writeFileSync(ledgerCopy, JSON.stringify({ ...stored, adapterDir: summary.adapterDir ? "lora" : null }));
      files.push({ path: `${folder}/ledger.json`, bytes: fs.statSync(ledgerCopy).size, sha256: await sha256File(ledgerCopy) });
      if (fs.existsSync(keys)) await put(keys, `${folder}/ledger.keys`);
      if (summary.adapterDir) for (const name of filesUnder(summary.adapterDir)) await put(path.join(summary.adapterDir, name), `${folder}/lora/${name}`);
      const { adapterDir: _adapter, base: _base, ...counts } = summary;
      manifest.tracks[track] = { ...counts, adapter: Boolean(summary.adapterDir) };
    }
    if (args.model) {
      const { ggufPath, ...model } = args.model;
      await put(ggufPath, `model/${path.basename(model.filename)}`);
      if (files.at(-1)!.sha256 !== model.sha256.toLowerCase()) throw new Error("TRAIN_EXPORT_VERIFY_FAILED");
      manifest.model = { ...model, filename: path.basename(model.filename) };
    }
    fs.writeFileSync(path.join(dir, KNOWLEDGE_MANIFEST), JSON.stringify(manifest, null, 1));
    return { dir, manifest };
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

// A path inside the package: a track's or the model's folder, plain names, no way out of it.
const PACKED_PATH = /^(prawo|routing|mechanika|model)(\/[\w][\w.-]*)+$/u;

function readManifest(source: string): { dir: string; manifest: KnowledgeManifest } {
  if (!path.isAbsolute(source)) throw new Error("TRAIN_IMPORT_NOT_ABSOLUTE");
  const dir = path.basename(source) === KNOWLEDGE_MANIFEST ? path.dirname(source) : source;
  let manifest: KnowledgeManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, KNOWLEDGE_MANIFEST), "utf8")) as KnowledgeManifest;
  } catch {
    throw new Error("TRAIN_KNOWLEDGE_NOT_FOUND");
  }
  const tracks = Object.keys(manifest?.tracks ?? {});
  if (
    manifest?.format !== KNOWLEDGE_FORMAT ||
    manifest.version !== 1 ||
    typeof manifest.base !== "string" ||
    !/^[\w.-]+\/[\w.-]+$/u.test(manifest.base) ||
    !Array.isArray(manifest.files) ||
    !tracks.length ||
    tracks.some((track) => !TRACKS.includes(track as KnowledgeTrack))
  ) throw new Error("TRAIN_KNOWLEDGE_FORMAT");
  for (const file of manifest.files) {
    if (typeof file?.path !== "string" || !PACKED_PATH.test(file.path) || typeof file.sha256 !== "string" || !Number.isInteger(file.bytes)) throw new Error("TRAIN_KNOWLEDGE_FORMAT");
  }
  if (manifest.model && (typeof manifest.model.filename !== "string" || !manifest.files.some((file) => file.path === `model/${manifest.model!.filename}`))) throw new Error("TRAIN_KNOWLEDGE_FORMAT");
  return { dir, manifest };
}

/** What a package holds, read without importing it (its files are checked on import). */
export function inspectKnowledge(source: string): KnowledgeManifest {
  return readManifest(source).manifest;
}

/**
 * Checks every file of the package against the manifest, then copies it to root/imported/<time> and
 * points the ledgers of its tracks there: the next "tylko nowe" run on that base continues from the
 * package's adapters and skips what its ledgers hold. A ledger this computer already has is replaced
 * only with replace (its files are kept in the import's folder, "poprzedni").
 */
export async function importKnowledge(args: { root: string; source: string; replace?: boolean; now?: Date }): Promise<ImportedKnowledge> {
  const { dir, manifest } = readManifest(args.source);
  for (const file of manifest.files) {
    const full = path.join(dir, file.path);
    let bytes: number;
    try {
      bytes = fs.statSync(full).size;
    } catch {
      throw new Error("TRAIN_KNOWLEDGE_DAMAGED");
    }
    if (bytes !== file.bytes || (await sha256File(full)) !== file.sha256.toLowerCase()) throw new Error("TRAIN_KNOWLEDGE_DAMAGED");
  }
  const tracks = TRACKS.filter((track) => manifest.tracks[track]);
  const replaced = tracks.filter((track) => learnedSummary(args.root, trainingLedger(manifest.base, track)).runs > 0);
  if (replaced.length && !args.replace) throw new Error("TRAIN_KNOWLEDGE_LEDGER_EXISTS");
  const target = path.join(args.root, "imported", stampNow(args.now ?? new Date()));
  if (fs.existsSync(target)) throw new Error("TRAIN_KNOWLEDGE_BUSY");
  for (const file of manifest.files) {
    const to = path.join(target, file.path);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    await fs.promises.copyFile(path.join(dir, file.path), to);
  }
  for (const track of tracks) {
    const folder = path.join(target, TRACK_DIR[track]);
    const ledger = ledgerFiles(args.root, trainingLedger(manifest.base, track));
    fs.mkdirSync(path.dirname(ledger.meta), { recursive: true });
    for (const [file, name] of [[ledger.meta, "ledger.json"], [ledger.keys, "ledger.keys"]] as const) {
      if (!fs.existsSync(file)) continue;
      fs.mkdirSync(path.join(folder, "poprzedni"), { recursive: true });
      fs.copyFileSync(file, path.join(folder, "poprzedni", name));
    }
    const adapter = manifest.tracks[track]!.adapter && fs.existsSync(path.join(folder, "lora")) ? path.join(folder, "lora") : null;
    if (adapter) fs.writeFileSync(`${adapter}.complete`, "");
    const stored = JSON.parse(fs.readFileSync(path.join(folder, "ledger.json"), "utf8")) as Record<string, unknown>;
    const temporary = `${ledger.meta}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ ...stored, base: trainingLedger(manifest.base, track), adapterDir: adapter }));
    fs.renameSync(temporary, ledger.meta);
    if (fs.existsSync(path.join(folder, "ledger.keys"))) fs.copyFileSync(path.join(folder, "ledger.keys"), ledger.keys);
    else fs.rmSync(ledger.keys, { force: true });
  }
  const model = manifest.model ? { ...manifest.model, ggufPath: path.join(target, "model", manifest.model.filename) } : null;
  return { base: manifest.base, tracks, replaced, model };
}

/** Imports whose adapters no ledger names any longer (a later run continued from them): removable. */
export function unusedImports(root: string, adapters: Set<string>): string[] {
  const folder = path.join(root, "imported");
  let names: string[];
  try {
    names = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
  return names
    .map((name) => path.resolve(folder, name))
    .filter((dir) => ![...adapters].some((adapter) => adapter.startsWith(`${dir}${path.sep}`)));
}
