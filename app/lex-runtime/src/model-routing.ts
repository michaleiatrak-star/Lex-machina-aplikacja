import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { trainingRoot, type TrainingExample } from "./bielik-training.js";
import { classifyDocument } from "./document-kind.js";
import { ROUTING_DOCS, ROUTING_LABELS, ROUTING_TEST } from "./routing-corpus-data.js";
import { ROUTING_TRAIN_PACKED } from "./routing-corpus-train.js";
import type { ProviderGateway } from "./providers/gateway.js";
import { sameRoute, type MaterialsCase, type MaterialsRoute } from "./routing-materials.js";

/**
 * Routing of a turn by the local model (Bielik) instead of the patterns (user 2026-12-10: "tych
 * porażek jest zdecydowanie za dużo … kierujmy routing spraw i dobieranie skili przez bielika").
 * An option in Settings; the patterns stay the fallback when the local model is not installed, does
 * not answer in time or answers outside the allowed set. Learned from the labeled corpus
 * tests/fixtures/routing-materials (train), measured on its test part.
 */
export type RoutingMode = "PATTERNS" | "BIELIK";
export type RoutingSettings = { mode: RoutingMode };

const SKILLS = [
  "pisma-procesowe-v3", "pisma-proste-v2", "analiza-sadowa-v6", "analizator-umow-v1", "analizator-dowodow-v3",
  "przesluchanie-swiadkow-v2-min90", "orzeczenia-sadowe-v2", "analizator-przepisow-v2", "chronologia-sprawy-v1",
  "raport-klienta-v1", "raport-sytuacyjny-v2"
] as const;

export const ROUTING_SYSTEM = [
  "Jesteś routerem aplikacji prawniczej Lex Machina. Odpowiadasz wyłącznie jednym obiektem JSON, bez komentarza.",
  'Pola: "form": "PROSTA" (pytanie, opinia, termin, krótkie wyjaśnienie) albo "PELNA" (praca prowadzona przez skill);',
  '"skill": przy PELNA jedna nazwa z listy, przy PROSTA null; "pipeline": "ETAPOWY" (nowe pismo procesowe do sądu: odpowiedź na pozew, apelacja, zażalenie, sprzeciw, pozew, skarga), "REDAKCJA" (poprawa formy gotowego pisma procesowego) albo null.',
  "Zasady: prośba o napisanie pisma do sądu to pisma-procesowe-v3 z ETAPOWY, także gdy w aktach jest pozew lub wyrok. Wezwanie, wypowiedzenie, odstąpienie, reklamacja to pisma-proste-v2.",
  "Ocena doręczonego wyroku lub pozwu bez prośby o pismo to analiza-sadowa-v6. Przegląd umowy, aneksu, regulaminu: analizator-umow-v1. Zeznania, opinie, sprzeczności: analizator-dowodow-v3. Pytania do świadka: przesluchanie-swiadkow-v2-min90.",
  "Wyszukanie orzecznictwa: orzeczenia-sadowe-v2. Analiza przepisu: analizator-przepisow-v2. Oś czasu: chronologia-sprawy-v1. Raport dla klienta: raport-klienta-v1. Raport sytuacyjny dla zespołu: raport-sytuacyjny-v2.",
  "Pytanie o termin, szanse, opinię albo „czy mogę podpisać” to PROSTA, także z plikami.",
  "Dopuszczalne skille: " + SKILLS.join(", ") + "."
].join("\n");

let routingModel: () => string | null = () => null;
/** The installed local model (server.ts: the local runtime's configured model). */
export function setRoutingModel(source: () => string | null): void {
  routingModel = source;
}

// Beside the training directory; inside it when that sits at a drive's root (user 2026-12-15: training
// moved to D:, the benchmark failed with "EPERM: operation not permitted, mkdir 'D:\\'").
export function routingStateDir(env: NodeJS.ProcessEnv = process.env): string {
  const root = trainingRoot(env);
  const parent = path.dirname(root);
  return parent === path.parse(parent).root ? root : parent;
}
function settingsFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(routingStateDir(env), "routing.json");
}
export function readRoutingSettings(env: NodeJS.ProcessEnv = process.env): RoutingSettings {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(env), "utf8")) as Partial<RoutingSettings>;
    return { mode: value.mode === "BIELIK" ? "BIELIK" : "PATTERNS" };
  } catch {
    return { mode: env.LEX_ROUTING_MODE === "BIELIK" ? "BIELIK" : "PATTERNS" };
  }
}
export function saveRoutingSettings(settings: RoutingSettings, env: NodeJS.ProcessEnv = process.env): void {
  fs.mkdirSync(path.dirname(settingsFile(env)), { recursive: true });
  fs.writeFileSync(settingsFile(env), JSON.stringify({ mode: settings.mode === "BIELIK" ? "BIELIK" : "PATTERNS" }));
}

/** The user message the model routes: the request and what each delivered file is, with its opening. */
export function routingPrompt(message: string, materials: Array<{ name?: string; text: string }>, stage?: string): string {
  const files = materials.slice(0, 12).map((item, index) => {
    const kind = classifyDocument({ text: item.text });
    return `${index + 1}. ${item.name ?? "plik"} (${kind.label}): ${item.text.replace(/\s+/gu, " ").slice(0, 160)}`;
  });
  const [stageSkill, stageStep] = stage ? stage.split("|") : [];
  const running = stageSkill ? `Trwający proces: ${stageSkill}, etap: ${stageStep}. Odpowiedź na krok, polecenie lub poprawka w tym procesie zostaje w nim; inny skill tylko przy wyraźnie nowej sprawie.\n\n` : "";
  return `${running}Prośba użytkownika:\n${message.slice(0, 1_500)}${files.length ? `\n\nPliki w sprawie:\n${files.join("\n")}` : "\n\nPliki w sprawie: brak"}`;
}

export function parseModelRoute(text: string): MaterialsRoute | null {
  const json = /\{[\s\S]*\}/u.exec(text)?.[0];
  if (!json) return null;
  try {
    const value = JSON.parse(json) as { form?: unknown; skill?: unknown; pipeline?: unknown };
    if (value.form === "PROSTA") return { form: "PROSTA", skill: null, pipeline: null };
    if (value.form !== "PELNA" || typeof value.skill !== "string" || !(SKILLS as readonly string[]).includes(value.skill)) return null;
    const pipeline = value.skill === "pisma-procesowe-v3" ? (value.pipeline === "REDAKCJA" ? "REDAKCJA" : "ETAPOWY") : null;
    return { form: "PELNA", skill: value.skill, pipeline };
  } catch {
    return null;
  }
}

const cache = new Map<string, MaterialsRoute>();
/**
 * The local model's route of one turn, or null (mode PATTERNS, no local model, no answer in time,
 * an answer outside the set): the caller keeps the patterns then.
 */
export async function modelRoute(
  gateway: Pick<ProviderGateway, "stream">,
  message: string,
  materials: Array<{ name?: string; text: string }>,
  options: { settings?: RoutingSettings; model?: string | null; timeoutMs?: number; stage?: string } = {}
): Promise<{ route: MaterialsRoute | null; model: string | null; error: string | null }> {
  const settings = options.settings ?? readRoutingSettings();
  if (settings.mode !== "BIELIK") return { route: null, model: null, error: null };
  const model = options.model ?? routingModel();
  if (!model) return { route: null, model: null, error: "ROUTING_LOCAL_MODEL_MISSING" };
  const prompt = routingPrompt(message, materials, options.stage);
  const key = createHash("sha256").update(`${model}\u0000${prompt}`).digest("hex");
  const held = cache.get(key);
  if (held) return { route: held, model, error: null };
  try {
    const response = await gateway.stream("openai", {
      model,
      systemPrompt: ROUTING_SYSTEM,
      messages: [{ role: "user", content: prompt }],
      reasoning: "none",
      accountContinuity: "none",
      localMaxOutputTokens: 80,
      abortSignal: AbortSignal.timeout(options.timeoutMs ?? 20_000)
    } as Parameters<ProviderGateway["stream"]>[1]);
    const route = parseModelRoute(response.fullText);
    if (route) {
      if (cache.size >= 500) cache.delete(cache.keys().next().value!);
      cache.set(key, route);
    }
    return { route, model, error: route ? null : "ROUTING_MODEL_UNPARSED" };
  } catch (error) {
    return { route: null, model, error: error instanceof Error ? error.message.slice(0, 120) : "ROUTING_MODEL_FAILED" };
  }
}

type CompactCase = [number, string, string, string[], string, string];
let unpacked: { train: CompactCase[]; testV1: CompactCase[] } | null = null;
/** The training part (100 000) and the former test v1, unpacked on first use (training, not server start). */
function packedCorpus(): { train: CompactCase[]; testV1: CompactCase[] } {
  unpacked ??= JSON.parse(gunzipSync(Buffer.from(ROUTING_TRAIN_PACKED, "base64")).toString("utf8")) as { train: CompactCase[]; testV1: CompactCase[] };
  return unpacked;
}

/**
 * The labeled corpus shipped with the runtime (build-routing-materials-50k.py): "train" 100 000,
 * "test" 1 000 new requests and matters with documents, "testV1" the former 2 000 test (the patterns
 * were tuned on it, so a regression check, not a measure).
 */
export function routingCorpus(split: "train" | "test" | "testV1"): MaterialsCase[] {
  return (split === "train" ? packedCorpus().train : split === "testV1" ? packedCorpus().testV1 : (ROUTING_TEST as CompactCase[])).map(([id, message, variant, docs, label, stage]) => {
    const [form, skill, pipeline, why] = ROUTING_LABELS[label]!;
    return {
      id, message, variant, ...(stage ? { stage } : {}),
      materials: docs.map((name) => ({ name: `${name.split("#")[0]}.txt`, text: ROUTING_DOCS[name] ?? "" })),
      label: { form: form as MaterialsRoute["form"], skill, pipeline: pipeline as MaterialsRoute["pipeline"], class: label },
      why
    };
  });
}

/** Training examples of the routing corpus, in the format of the Bielik training (bielik-training.ts). */
export function* routingExamples(): Generator<[string, TrainingExample]> {
  for (const item of routingCorpus("train")) {
    const { form, skill, pipeline } = item.label;
    yield [`routing#${item.id}`, {
      messages: [
        { role: "system", content: ROUTING_SYSTEM },
        { role: "user", content: routingPrompt(item.message, item.materials, item.stage) },
        { role: "assistant", content: JSON.stringify({ form, skill, pipeline }) }
      ]
    }];
  }
}

export type RoutingScore = {
  at: string;
  router: "PATTERNS" | "LOCAL";
  model: string | null;
  total: number;
  ok: number;
  unanswered: number;
  accuracy: number;
  msPerCase: number;
  byClass: Record<string, { total: number; ok: number }>;
  misses: Array<{ id: number; class: string; message: string; expected: MaterialsRoute; got: MaterialsRoute | string | null }>;
};

/** A sample spread over the whole list: the first 400 test cases overstated some classes (contracts 30/30, 78/163 in full). */
export function sampleEvenly<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  return Array.from({ length: limit }, (_, index) => items[Math.floor((index * items.length) / limit)]!);
}

/** Scoring of one router on the corpus' test part: accuracy, per class, the misses. */
export async function scoreRouting(
  router: RoutingScore["router"],
  model: string | null,
  route: (item: MaterialsCase) => Promise<{ route: MaterialsRoute | null; error?: string | null }>,
  cases: MaterialsCase[] = routingCorpus("test"),
  onProgress?: (done: number, total: number) => void
): Promise<RoutingScore> {
  const started = Date.now();
  const byClass: RoutingScore["byClass"] = {};
  const misses: RoutingScore["misses"] = [];
  let ok = 0;
  let unanswered = 0;
  for (const item of cases) {
    const result = await route(item);
    onProgress?.(cases.indexOf(item) + 1, cases.length);
    const bucket = (byClass[item.label.class] ??= { total: 0, ok: 0 });
    bucket.total += 1;
    if (!result.route) unanswered += 1;
    const expected = { form: item.label.form, skill: item.label.skill, pipeline: item.label.pipeline };
    if (result.route && sameRoute(expected, result.route)) {
      ok += 1;
      bucket.ok += 1;
    } else if (misses.length < 40) misses.push({ id: item.id, class: item.label.class, message: item.message.slice(0, 140), expected, got: result.route ?? result.error ?? null });
  }
  return {
    at: new Date().toISOString(), router, model, total: cases.length, ok, unanswered,
    accuracy: cases.length ? ok / cases.length : 0, msPerCase: cases.length ? Math.round((Date.now() - started) / cases.length) : 0, byClass, misses
  };
}

function historyFile(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(routingStateDir(env), "routing-scores.json");
}
/** The scores measured so far (newest first, without the misses), to compare routers and model versions. */
export function routingHistory(env: NodeJS.ProcessEnv = process.env): Array<Omit<RoutingScore, "misses">> {
  try {
    return JSON.parse(fs.readFileSync(historyFile(env), "utf8")) as Array<Omit<RoutingScore, "misses">>;
  } catch {
    return [];
  }
}
export function saveRoutingScore(score: RoutingScore, env: NodeJS.ProcessEnv = process.env): void {
  const { misses: _misses, ...kept } = score;
  const history = [kept, ...routingHistory(env)].slice(0, 30);
  fs.mkdirSync(path.dirname(historyFile(env)), { recursive: true });
  fs.writeFileSync(historyFile(env), JSON.stringify(history, null, 1));
}
