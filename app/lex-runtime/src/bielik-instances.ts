/**
 * Newer Bielik 11B instances (v3.1, v3.2, ...) straight from the publisher's Hugging Face
 * repositories (speakleash/Bielik-11B-vX.Y-Instruct-GGUF). Each one is pinned to the repository's
 * revision and to the SHA-256 of the GGUF that Hugging Face keeps for the file (LFS), so the
 * provisioner downloads exactly what was checked; it is not signed by Lex Machina. A newer version
 * is a model of its own (its own id, file and profile): the installed one stays until removed.
 *
 * v3.1+ use their own chat template (tool results as `<|im_start|>tool`); bielik-web-grounded.jinja
 * is v3.0's contract, so the template mapping stays keyed by the v3.0 id.
 */

export const BIELIK_BASE_ID = "local/bielik-11b-v3-q4km";
export const BIELIK_INSTANCE_SOURCE = "HF_SPEAKLEASH";
// A Bielik trained here (developer training, bielik-training.ts) and installed from its own GGUF:
// the file is copied into models/ and checked by its hash, so the address is never downloaded.
export const BIELIK_TRAINED_SOURCE = "LEX_TRAINED";
export const TRAINED_URL = "https://lex-machina.invalid/trained";
// v3.0 keeps its first names (bielik-11b-v3-lex); a newer version trained here names itself (v3.1).
const TRAINED_ID = /^local\/bielik-11b-v(\d{1,2})(?:\.(\d{1,2}))?-lex(?:-ks)?-\d{8}(?:-\d{6})?-(?:q4km|q5km|q80)$/u;
const TRAINED_FILE = /^Bielik-11B-v(\d{1,2})\.(\d{1,2})-Lex-\d{8}(?:-\d{6})?\.(?:Q4_K_M|Q5_K_M|Q8_0)\.gguf$/u;

/** The Bielik version of a model trained here ("3.0", "3.1"); null for anything else. */
export function trainedBielikVersion(id: string): string | null {
  const match = TRAINED_ID.exec(id);
  if (!match) return null;
  const version = `${Number(match[1])}.${Number(match[2] ?? 0)}`;
  // One name per version: v3.0 only as bielik-11b-v3-lex, the others with their minor number.
  return (version === "3.0") === (match[2] === undefined) ? version : null;
}
// A Mistral NeMo trained by the application: kept with the trained models, never a Bielik.
const TRAINED_MISTRAL_ID = /^local\/mistral-nemo-12b-lex(?:-ks)?-\d{8}(?:-\d{6})?-(?:q4km|q5km|q80)$/u;
const TRAINED_MISTRAL_FILE = /^Mistral-Nemo-12B-Lex-\d{8}(?:-\d{6})?\.(?:Q4_K_M|Q5_K_M|Q8_0)\.gguf$/u;
export const TRAINED_MISTRAL_VERSION = "2407";

const HF = "https://huggingface.co";
const AUTHOR = "speakleash";
const REPOSITORY = /^speakleash\/Bielik-11B-v(\d{1,2})\.(\d{1,2})-Instruct-GGUF$/u;
const LICENSES = new Set(["apache-2.0"]);
const SHA256 = /^[0-9a-f]{64}$/u;
const REVISION = /^[0-9a-f]{40}$/u;

export type BielikVersion = readonly [major: number, minor: number];

export type BielikInstance = {
  id: string;
  displayName: string;
  sourceModel: string;
  filename: string;
  sha256: string;
  url: string;
  quantization: string;
  nativeContext: number;
  minimumContext?: number;
  maximumRuntimeContext?: number;
  license: string;
  instanceSource: typeof BIELIK_INSTANCE_SOURCE | typeof BIELIK_TRAINED_SOURCE;
  repository: string;
  revision: string;
  sizeBytes: number;
  version: string;
};

export type BielikDiscovery = {
  instances: BielikInstance[];
  skipped: Array<{ repository: string; reason: string }>;
  checkedAt: string;
};

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** v3.0 is the shipped id; v3.1 → local/bielik-11b-v3.1-q4km. */
export function bielikModelId(version: BielikVersion, quantization = "Q4_K_M"): string {
  const quant = quantization.toLowerCase().replace(/_/gu, "");
  if (version[0] === 3 && version[1] === 0 && quant === "q4km") return BIELIK_BASE_ID;
  return `local/bielik-11b-v${version[0]}.${version[1]}-${quant}`;
}

export function bielikVersionOfId(id: string): BielikVersion | null {
  const trained = trainedBielikVersion(id);
  if (trained) return trained.split(".").map(Number) as unknown as BielikVersion;
  const match = /^local\/bielik-11b-v(\d{1,2})(?:\.(\d{1,2}))?-[a-z0-9]+$/u.exec(id);
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : null;
}

export function compareBielik(a: BielikVersion, b: BielikVersion): number {
  return a[0] - b[0] || a[1] - b[1];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

async function getJson(fetchImpl: FetchLike, url: string): Promise<unknown> {
  const response = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`BIELIK_HF_HTTP_${response.status}`);
  return response.json();
}

/** An entry as the provisioner and the model list take it; null when anything is not as checked. */
export function validBielikInstance(value: unknown): BielikInstance | null {
  const item = record(value);
  if (!item) return null;
  if (item.instanceSource === BIELIK_TRAINED_SOURCE) {
    const filename = typeof item.filename === "string" ? item.filename : "";
    const sha256 = typeof item.sha256 === "string" ? item.sha256 : "";
    const mistral = typeof item.id === "string" && TRAINED_MISTRAL_ID.test(item.id);
    const fileVersion = TRAINED_FILE.exec(filename);
    const version = mistral ? TRAINED_MISTRAL_VERSION : typeof item.id === "string" ? trainedBielikVersion(item.id) : null;
    return typeof item.id === "string" &&
      version !== null &&
      (mistral
        ? TRAINED_MISTRAL_FILE.test(filename)
        : fileVersion !== null && `${Number(fileVersion[1])}.${Number(fileVersion[2])}` === version && item.sourceModel === `speakleash/Bielik-11B-v${version}-Instruct`) &&
      SHA256.test(sha256) &&
      item.url === `${TRAINED_URL}/${filename}` &&
      item.repository === "lex-machina/trained" &&
      item.revision === sha256.slice(0, 40) &&
      typeof item.quantization === "string" &&
      filename.endsWith(`.${item.quantization}.gguf`) &&
      typeof item.license === "string" &&
      LICENSES.has(item.license) &&
      Number.isInteger(item.nativeContext) &&
      (item.nativeContext as number) >= 4_096 &&
      Number.isInteger(item.sizeBytes) &&
      (item.sizeBytes as number) > 0 &&
      item.version === version
      ? (item as unknown as BielikInstance)
      : null;
  }
  const version = typeof item.version === "string" ? /^(\d{1,2})\.(\d{1,2})$/u.exec(item.version) : null;
  const repository = typeof item.repository === "string" ? REPOSITORY.exec(item.repository) : null;
  if (!version || !repository || repository[1] !== version[1] || repository[2] !== version[2]) return null;
  const parsed: BielikVersion = [Number(version[1]), Number(version[2])];
  const quantization = typeof item.quantization === "string" ? item.quantization : "";
  const filename = typeof item.filename === "string" ? item.filename : "";
  const revision = typeof item.revision === "string" ? item.revision : "";
  const sha256 = typeof item.sha256 === "string" ? item.sha256 : "";
  if (
    item.id !== bielikModelId(parsed, quantization) ||
    item.id === BIELIK_BASE_ID ||
    item.instanceSource !== BIELIK_INSTANCE_SOURCE ||
    filename !== `Bielik-11B-v${parsed[0]}.${parsed[1]}-Instruct.${quantization}.gguf` ||
    !REVISION.test(revision) ||
    !SHA256.test(sha256) ||
    item.url !== `${HF}/${item.repository}/resolve/${revision}/${filename}` ||
    typeof item.license !== "string" ||
    !LICENSES.has(item.license) ||
    !Number.isInteger(item.nativeContext) ||
    (item.nativeContext as number) < 4_096 ||
    !Number.isInteger(item.sizeBytes) ||
    (item.sizeBytes as number) <= 0
  ) {
    return null;
  }
  return item as unknown as BielikInstance;
}

/**
 * The publisher's Instruct GGUF repositories newer than `newerThan`, each with the file of the
 * given quantization. A repository that does not hold such a file, has another license or lacks
 * the LFS hash is skipped with the reason; one failed repository does not stop the others.
 */
export async function discoverBielikInstances(options: {
  fetchImpl?: FetchLike;
  newerThan?: BielikVersion;
  quantization?: string;
  base: { minimumContext?: number | undefined; maximumRuntimeContext?: number | undefined };
  limit?: number;
}): Promise<BielikDiscovery> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const quantization = options.quantization ?? "Q4_K_M";
  const newerThan = options.newerThan ?? [3, 0];
  const listed = await getJson(fetchImpl, `${HF}/api/models?author=${AUTHOR}&search=Bielik-11B-v&limit=500`);
  if (!Array.isArray(listed)) throw new Error("BIELIK_HF_LIST_INVALID");
  const candidates = listed
    .map((item) => (typeof record(item)?.id === "string" ? (record(item)!.id as string) : ""))
    .map((repository) => ({ repository, match: REPOSITORY.exec(repository) }))
    .filter((item): item is { repository: string; match: RegExpExecArray } => item.match !== null)
    .map((item) => ({ repository: item.repository, version: [Number(item.match[1]), Number(item.match[2])] as BielikVersion }))
    .filter((item) => compareBielik(item.version, newerThan) > 0)
    .sort((a, b) => compareBielik(b.version, a.version))
    .slice(0, options.limit ?? 4);

  const instances: BielikInstance[] = [];
  const skipped: BielikDiscovery["skipped"] = [];
  for (const { repository, version } of candidates) {
    try {
      const info = record(
        await getJson(fetchImpl, `${HF}/api/models/${repository}?expand[]=sha&expand[]=gguf&expand[]=cardData`)
      );
      const revision = typeof info?.sha === "string" ? info.sha : "";
      if (!REVISION.test(revision)) throw new Error("BIELIK_HF_REVISION_MISSING");
      const license = record(info?.cardData)?.license;
      if (typeof license !== "string" || !LICENSES.has(license)) throw new Error(`BIELIK_HF_LICENSE:${String(license)}`);
      const nativeContext = record(info?.gguf)?.context_length;
      if (!Number.isInteger(nativeContext) || (nativeContext as number) < 4_096) throw new Error("BIELIK_HF_CONTEXT_MISSING");
      const filename = `Bielik-11B-v${version[0]}.${version[1]}-Instruct.${quantization}.gguf`;
      const tree = await getJson(fetchImpl, `${HF}/api/models/${repository}/tree/${revision}`);
      const file = Array.isArray(tree) ? tree.map(record).find((item) => item?.path === filename) : undefined;
      if (!file) throw new Error(`BIELIK_HF_FILE_MISSING:${filename}`);
      const lfs = record(file.lfs);
      const sha256 = typeof lfs?.oid === "string" ? lfs.oid.toLowerCase() : "";
      const sizeBytes = Number(lfs?.size ?? file.size);
      if (!SHA256.test(sha256)) throw new Error("BIELIK_HF_HASH_MISSING");
      const instance = validBielikInstance({
        id: bielikModelId(version, quantization),
        displayName: `Bielik 11B v${version[0]}.${version[1]} Instruct ${quantization}`,
        sourceModel: `speakleash/Bielik-11B-v${version[0]}.${version[1]}-Instruct`,
        filename,
        sha256,
        url: `${HF}/${repository}/resolve/${revision}/${filename}`,
        quantization,
        nativeContext,
        ...(options.base.minimumContext ? { minimumContext: options.base.minimumContext } : {}),
        ...(options.base.maximumRuntimeContext ? { maximumRuntimeContext: options.base.maximumRuntimeContext } : {}),
        license,
        instanceSource: BIELIK_INSTANCE_SOURCE,
        repository,
        revision,
        sizeBytes,
        version: `${version[0]}.${version[1]}`
      });
      if (!instance) throw new Error("BIELIK_HF_ENTRY_INVALID");
      instances.push(instance);
    } catch (error) {
      skipped.push({ repository, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { instances, skipped, checkedAt: new Date().toISOString() };
}
