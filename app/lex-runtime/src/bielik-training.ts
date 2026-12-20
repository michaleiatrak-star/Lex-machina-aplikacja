import { holdGpu, releaseGpu } from "./gpu-reservation.js";
import { chosenRagDir } from "./rag-location.js";
import { ragExamples, type RagUse } from "./bielik-rag-examples.js";
import { CANON_LIMIT, canonExamples, canonRulings, citationCounts } from "./bielik-case-law-canon.js";
import { exportKnowledge, importKnowledge, inspectKnowledge, unusedImports, type ImportedKnowledge, type KnowledgeManifest } from "./bielik-knowledge.js";
import { contentFingerprint, exampleFingerprint, keyHash, KEYS_FILE, learnedContents, learnedFingerprints, learnedKeys, learnedSummary, recordLearned, trainingLedger, type LearnedSummary } from "./bielik-learned.js";
import { mechanicsExamples } from "./bielik-mechanics.js";
import { routingExamples } from "./model-routing.js";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { hasCaseLawDatabase, readCaseLawRows } from "./case-law-db.js";
import { removeScanned, removeTemporary, scanTemporary, temporaryEnv, type TemporaryScan } from "./temporary-data.js";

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
  // What Bielik learns (settings): the law of the RAG copy, routing of matters and skills, or both.
  rag?: boolean;
  routing?: boolean;
  // Routing examples (model-auto-routing routingTrainingExamples): the router's own prompt and the
  // expected JSON decision of a labelled case; the holdout cases are never among them.
  routingExamples?: (shortCatalog?: boolean) => Array<[string, TrainingExample]>;
  // The routing cases with the skill names alone (routingCatalog SHORT).
  shortCatalog?: boolean;
  // DATASET_SIZES: the repeat of the hand cases; parts: what of the split parts this run learns.
  size?: DatasetSize;
  parts?: DatasetParts;
  // Stage 2: the parts of the set stage 1 learned (its adapter's), the pool of the replay.
  replayParts?: DatasetParts | null;
  // With the RAG's ~100 000 examples the ~1 700 hand-labelled routing ones are repeated in train so
  // they are not lost; the DR pack (32 000, ids "drp-") goes once.
  routingRepeat?: number;
  // Mechanics examples per family (bielik-mechanics.ts MECHANICS_COUNTS); tests pass fewer.
  mechanicsCounts?: { hardgate: number; verify: number; steps: number };
  // The corpus of requests with files (model-routing.ts, 20 000 cases); on with routing unless false.
  materialsRouting?: boolean;
  maxArticleChars?: number;
  maxCaseLaw?: number;
  // The canon of rulings learned in every run (bielik-case-law-canon.ts); 0: none.
  canonLimit?: number;
  // Where the citation counts read from the rulings' texts are kept between builds (none: links only).
  citationCache?: string;
  log?: (line: string) => void;
  // Learning to use the RAG (bielik-rag-examples.ts): off, on the acts, or on all its data.
  ragUse?: RagUse;
  ragExamplesPerKind?: number;
  /** What the model learns: the law (ELI, case law), the routing of requests, or both. */
  scope?: DatasetScope;
  // CORE_RAFT: the wording of the core acts only, each asked in ARTICLE_VARIANTS ways; ALL_WORDING (the
  // default here, as before 0.2.55): every act's wording once. LawKnowledge says why.
  lawKnowledge?: LawKnowledge;
  validShare?: number;
  // "Tylko nowe": examples already learned on this base (bielik-learned.ts) are left out, but for a
  // replay share kept so the model does not forget them; the validation part stays whole.
  // keys: the hashed keys learned (an article learned in another wording, or since repealed).
  learned?: { fingerprints: ReadonlySet<string>; keys?: ReadonlySet<string>; contents?: ReadonlySet<string>; replayShare?: number };
};

export type DatasetManifest = {
  createdAt: string;
  train: number;
  valid: number;
  sources: { eliActs: number; eliArticles: number; caseLaw: number; routing?: number; rag?: number; canon?: number; mechanics?: number; newestEliCopy: string | null };
  sha256: { train: string; valid: string };
  // Training examples not learned before on this base, and the learned ones repeated with them.
  fresh?: number;
  replayed?: number;
  incremental?: boolean;
  // Learned articles whose wording changed (taught in several copies) and learned ones now
  // repealed (taught as repealed): the old wording is pushed out, not kept alongside.
  changed?: number;
  repealed?: number;
  // Learned wording from a new source (a new t.j. of the same text): learned once more, for the source.
  resourced?: number;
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

// The model learned this article before (incremental run): a repealed one is taught as repealed.
type LearnedKey = (key: string) => boolean;

const repealedExample = (key: string, title: string, article: string, note: string, date: string | null, eli: string = key.slice(0, key.indexOf("#"))): [string, TrainingExample] => [
  key,
  {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: `Jakie jest brzmienie art. ${article} aktu: ${title.replace(/[.\s]+$/u, "")}?` },
      { role: "assistant", content: `${note} Wcześniejsze brzmienie nie obowiązuje i nie należy go powoływać.\n\nŹródło: ${eli} (ELI), kopia aktu pobrana ${date ?? "bez daty"}. Stan na dzień zdarzenia sprawdź w źródle urzędowym.` }
    ]
  }
];

/**
 * The act an ELI copy is the text of (index.json of the copy): a newer consolidated text (t.j.) keeps
 * the act's key, so its articles are the act's articles in a new wording, not a new act (user
 * 2026-12-11: amendments, a new t.j.: the old wording forgotten). A superseded t.j. still on disk is
 * no text to learn. Amendments after the t.j. go with the act.
 */
type ActIdentity = {
  byEli: Map<string, string>;
  superseded: Set<string>;
  amendments: Map<string, Array<{ eli: string; title: string | null; promulgation: string | null }>>;
  // Repealed in ELI (core-law-index.ts: "Akty uchylające"), with the acts that repealed it.
  repealed: Map<string, Array<{ eli: string; title: string | null; date: string | null }>>;
};

export function actIdentity(dir: string): ActIdentity {
  const identity: ActIdentity = { byEli: new Map(), superseded: new Set(), amendments: new Map(), repealed: new Map() };
  let state: {
    acts?: Record<string, { currentEli?: string; status?: string | null; amendmentsAfter?: Array<{ eli: string; title: string | null; promulgation: string | null }>; repealedBy?: Array<{ eli: string; title: string | null; date: string | null }> }>;
    adopted?: Array<{ eli: string; baseEli?: string }>;
  } = {};
  try {
    state = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as typeof state;
  } catch {
    return identity;
  }
  for (const [eli, act] of Object.entries(state.acts ?? {})) {
    const current = act.currentEli ?? eli;
    identity.byEli.set(current, eli);
    if (current !== eli) identity.superseded.add(eli);
    if (act.amendmentsAfter?.length) identity.amendments.set(eli, act.amendmentsAfter);
    const today = new Date().toISOString().slice(0, 10);
    const by = (act.repealedBy ?? []).filter((item) => !item.date || item.date <= today);
    if (by.length) identity.repealed.set(eli, by);
  }
  for (const adopted of state.adopted ?? []) if (adopted.baseEli && !identity.byEli.has(adopted.eli)) identity.byEli.set(adopted.eli, adopted.baseEli);
  return identity;
}

function* eliExamples(dir: string, maxChars: number, stats: DatasetManifest["sources"], learnedKey: LearnedKey | null = null, keep: (title: string, key: string) => boolean = () => true, knowledge: LawKnowledge | "NONE" = "ALL_WORDING", status = true): Generator<[string, TrainingExample]> {
  if (!fs.existsSync(dir)) return;
  const identity = actIdentity(dir);
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    let record: CoreRecordLike;
    try {
      record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as CoreRecordLike;
    } catch {
      continue;
    }
    if (!record.eli || !record.title || !record.articles || record.textSource === "none") continue;
    // An older t.j. of an act whose newer one is in the copy: not learned (its wording is past).
    if (identity.superseded.has(record.eli)) continue;
    const act = identity.byEli.get(record.eli) ?? record.eli;
    const date = record.fetchedAt?.slice(0, 10) ?? null;
    const repealedBy = identity.repealed.get(act) ?? [];
    if ((record.status && REPEALED.test(record.status)) || repealedBy.length) {
      const name = record.title.replace(/[.\s]+$/u, "");
      const successors = repealedBy.map((item) => `${item.title ?? item.eli} (${item.eli}${item.date ? `, z dniem ${item.date}` : ""})`).join("; ");
      const note = successors ? `Akt ${name} nie obowiązuje: uchylił go ${successors}.` : `Akt ${name} nie obowiązuje (status: ${record.status}).`;
      // The act's status, learned by every model: the successor often bears another name.
      if (status) yield [`${act}#status`, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Czy ${name} obowiązuje?` },
          { role: "assistant", content: `${note}${successors ? " Stosuj przepisy aktu, który go uchylił, z uwzględnieniem jego przepisów przejściowych." : ""}\n\nŹródło: relacje aktu ${record.eli} w ELI. Stan na dzień zdarzenia sprawdź w źródle urzędowym.` }
        ]
      }];
      // A repealed act the model learned: each learned article taught as no longer in force.
      if (learnedKey) {
        for (const article of record.articleOrder ?? Object.keys(record.articles)) {
          const key = `${act}#${article}`;
          if (learnedKey(key)) yield repealedExample(key, record.title, article, note, date, record.eli);
        }
      }
      continue;
    }
    const suspect = new Set(record.extractionCheck?.suspectArticles ?? []);
    if (date && (!stats.newestEliCopy || date > stats.newestEliCopy)) stats.newestEliCopy = date;
    stats.eliActs += 1;
    for (const article of record.articleOrder ?? Object.keys(record.articles)) {
      const text = record.articles[article]?.trim();
      // A repealed article the model learned in force: taught as repealed (its old wording forgotten).
      if (text && learnedKey && /^\(?uchylony\)?\.?$/iu.test(text.replace(/^Art\.\s*\S+\s*/u, "")) && learnedKey(`${act}#${article}`)) {
        yield repealedExample(`${act}#${article}`, record.title, article, `Art. ${article} został uchylony.`, date, record.eli);
        continue;
      }
      // Articles whose extraction is in doubt and repealed units do not teach the wording.
      if (!text || suspect.has(article) || text.length > maxChars || looksGarbled(text) || /^\(?uchylony\)?\.?$/iu.test(text.replace(/^Art\.\s*\S+\s*/u, ""))) continue;
      // CORE_RAFT: the wording of the core acts only; the others the model reads from the RAG.
      const name = actName(record.title);
      if (knowledge === "NONE" || (knowledge === "CORE_RAFT" && !CORE_ACT.test(name))) continue;
      const answer = `${text}\n\nŹródło: ${record.eli} (ELI), tekst z kopii aktu pobranej ${date ?? "bez daty"}. Przed powołaniem sprawdź brzmienie na dzień zdarzenia.`;
      const questions = knowledge === "CORE_RAFT" ? ARTICLE_VARIANTS.map((ask) => ask(article, name)) : [ARTICLE_VARIANTS[0]!(article, name)];
      let counted = false;
      for (const [n, question] of questions.entries()) {
        // Each wording of the question its own key (and its own part of the set): ~2, ~3.
        const key = n ? `${act}#${article}~${n + 1}` : `${act}#${article}`;
        // In another part of the set (DATASET_SIZES): a later run learns it.
        if (!keep(name, key)) continue;
        if (!counted) stats.eliArticles += 1;
        counted = true;
        yield [key, { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: question }, { role: "assistant", content: answer }] }];
      }
    }
    // Amended after its t.j.: the model learns that the t.j. wording may no longer be the one in
    // force (the example changes with each new amendment, so it is learned again).
    const amendments = identity.amendments.get(act);
    if (status && amendments?.length) {
      yield [`${act}#nowelizacje-po-tj`, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Czy ${record.title.replace(/[.\s]+$/u, "")} był zmieniany po ogłoszeniu tekstu jednolitego?` },
          { role: "assistant", content: `Tak. Po tekście jednolitym ${record.eli} akt zmieniły: ${amendments.map((item) => `${item.title ?? item.eli} (${item.eli}${item.promulgation ? `, ogłoszony ${item.promulgation}` : ""})`).join("; ")}. Brzmienie artykułów sprzed tych zmian może już nie obowiązywać: sprawdź je w ELI na dzień zdarzenia.` }
        ]
      }];
    }
  }
}

function* caseLawExamples(dir: string, limit: number, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  if (!hasCaseLawDatabase(dir)) return;
  const rows = readCaseLawRows<{ id: string; card: string }>(dir, "SELECT id, card FROM documents ORDER BY id");
  try {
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
    rows.return(undefined);
  }
}

/** Writes train.jsonl, valid.jsonl and manifest.json to outDir. */
function* countRouting(source: Iterable<[string, TrainingExample]>, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  for (const item of source) {
    stats.routing = (stats.routing ?? 0) + 1;
    yield item;
  }
}

function* countCanon(source: Generator<[string, TrainingExample]>, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  for (const item of source) {
    if (!item[0].includes("#")) stats.canon = (stats.canon ?? 0) + 1;
    yield item;
  }
}

function* countMechanics(source: Generator<[string, TrainingExample]>, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  for (const item of source) {
    stats.mechanics = (stats.mechanics ?? 0) + 1;
    yield item;
  }
}

function* countRag(source: Iterable<[string, TrainingExample]>, stats: DatasetManifest["sources"]): Generator<[string, TrainingExample]> {
  for (const item of source) {
    stats.rag = (stats.rag ?? 0) + 1;
    yield item;
  }
}

const CHANGED_COPIES = 3;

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
  const keys = fs.openSync(path.join(options.outDir, KEYS_FILE), "w");
  const learned = options.learned;
  const replayShare = learned?.replayShare ?? 0.05;
  let fresh = 0;
  let replayed = 0;
  let changed = 0;
  let repealed = 0;
  let resourced = 0;
  const learnedKey: LearnedKey | null = learned?.keys ? (key) => learned.keys!.has(keyHash(key)) : null;
  try {
    // The scope wins; without it (tests, the export) rag defaults on and routing off: the law only.
    const scope: DatasetScope = options.scope ?? (options.rag === false ? (options.routing === true ? "ROUTING" : "LAW") : options.routing === true ? "BOTH" : "LAW");
    // rag: the law's knowledge (wording, canon); stage 1 (ROUTING_MECHANICS) has the skills of work:
    // routing, the mechanics, the use of the RAG and the acts' status (user 2026-12-12: "dodaj ten etap
    // do 1"); stage 2 (LAW_ON_ROUTING) the knowledge, with stage 1 as a replay (STAGE_REPLAY_SHARE).
    const rag = scope === "LAW" || scope === "BOTH" || scope === "LAW_ON_ROUTING";
    const stage = scope === "LAW_ON_ROUTING";
    const skills = scope === "ROUTING_MECHANICS";
    const withRouting = scope === "ROUTING" || scope === "BOTH" || scope === "ROUTING_MECHANICS" || stage;
    const withMechanics = scope === "MECHANICS" || scope === "BOTH" || scope === "ROUTING_MECHANICS" || stage;
    // With the law (1 epoch) the mechanics' few examples would be learned once where alone they get 3
    // epochs (training-presets.ts): 3 copies (user 2026-12-12: the parts evened out in one run).
    const mechanicsCopies = scope === "BOTH" ? MECHANICS_COPIES_WITH_LAW : 1;
    // Two routing sources: the corpus of requests with files (model-routing.ts: skill and pipeline)
    // and the labelled matters for the router of matters and skills (without the held-out cases).
    const size = DATASET_SIZES[options.size ?? "FULL"];
    const parts = options.parts ?? null;
    // The hand cases whole (they are few and teach the skills), the DR pack split into parts.
    const routing = withRouting && options.routingExamples
      ? stage
        ? options.routingExamples(options.shortCatalog === true)
        : [...partOf(options.routingExamples(options.shortCatalog === true), parts, learnedKey, (key) => !key.startsWith("routing:drp-"))]
      : [];
    if (routing.length) stats.routing = (stats.routing ?? 0) + routing.length;
    const repeat = rag && !stage ? Math.max(1, Math.round(options.routingRepeat ?? size.routingRepeat)) : 1;
    const canonLimit = options.canonLimit ?? CANON_LIMIT;
    if (rag && canonLimit > 0 && options.citationCache && hasCaseLawDatabase(options.caseLawDir)) await citationCounts(options.caseLawDir, options.citationCache, options.log);
    const canon = rag && canonLimit > 0 ? canonRulings(options.caseLawDir, canonLimit, options.citationCache ?? null) : [];
    const all: Array<Iterable<[string, TrainingExample]>> = [
      ...(rag
        ? [eliExamples(options.coreLawDir, options.maxArticleChars ?? 6_000, stats, learnedKey, (name, key) => WHOLE_ACT.test(name) || inParts(key, parts, learnedKey), options.lawKnowledge ?? "ALL_WORDING", !stage), caseLawExamples(options.caseLawDir, options.maxCaseLaw ?? 200_000, stats)]
        : skills
          ? [eliExamples(options.coreLawDir, options.maxArticleChars ?? 6_000, stats, learnedKey, () => true, "NONE", true)]
          : []),
      ...(canon.length ? [countCanon(canonExamples(canon), stats)] : []),
      ...((rag || skills) && !stage && options.ragUse && options.ragUse !== "OFF" ? [countRag(partOf(ragExamples(options.ragUse, options.coreLawDir, options.caseLawDir, options.ragExamplesPerKind, new Set(canon.map((item) => item.id))), parts, learnedKey), stats)] : []),
      ...(stage ? [] : [
        ...(withRouting && options.materialsRouting !== false ? [countRouting(partOf(routingExamples(), parts, learnedKey), stats)] : []),
        routing,
        ...(withMechanics ? [countMechanics(mechanicsExamples(options.caseLawDir, options.mechanicsCounts), stats)] : [])
      ])
    ];
    if (stage) {
      // The replay of stage 1, drawn once the law is written: STAGE_REPLAY_SHARE of the training part.
      // The mechanics whole (a few thousand rules of work, a share drawn from ~170 000 would keep a few
      // hundred); the rest drawn evenly from what stage 1 learned (its parts), a new draw each run
      // (salted by the part learned), the same examples for the same part.
      const learnedOne = options.replayParts ?? null;
      const whole = (key: string) => !key.startsWith("routing:drp-") && !key.startsWith("rag:") && !key.startsWith("routing#");
      const fromStageOne = (source: Iterable<[string, TrainingExample]>) => partOf(source, learnedOne, null, whole);
      const sources = (): Array<Iterable<[string, TrainingExample]>> => [
        ...(options.materialsRouting !== false ? [fromStageOne(routingExamples())] : []),
        fromStageOne(routing),
        ...(options.ragUse && options.ragUse !== "OFF" ? [fromStageOne(ragExamples(options.ragUse, options.coreLawDir, options.caseLawDir, options.ragExamplesPerKind))] : []),
        eliExamples(options.coreLawDir, options.maxArticleChars ?? 6_000, { eliActs: 0, eliArticles: 0, caseLaw: 0, newestEliCopy: null }, null, () => true, "NONE", true)
      ];
      const mechanics = [...mechanicsExamples(options.caseLawDir, options.mechanicsCounts)];
      const salt = parts ? parts.include.join(",") : "0";
      let rate: number | null = null;
      // The pool counted by a pass over it (the RAG examples are too many to hold).
      const size = () => {
        let total = 0;
        for (const source of sources()) for (const _ of source) total += 1;
        return total;
      };
      const drawn = function* (): Generator<[string, TrainingExample]> {
        const target = (count.train * STAGE_REPLAY_SHARE) / (1 - STAGE_REPLAY_SHARE);
        const pool = size();
        rate ??= pool ? Math.min(1, Math.max(0, target - mechanics.length) / pool) : 0;
        for (const source of sources()) {
          for (const item of source) {
            if (unitOf(`stage:${salt}:${item[0]}`) >= rate) continue;
            if (item[0].startsWith("rag:")) stats.rag = (stats.rag ?? 0) + 1;
            else if (item[0].startsWith("routing")) stats.routing = (stats.routing ?? 0) + 1;
            yield item;
          }
        }
      };
      all.push(countMechanics((function* () {
        yield* mechanics;
      })(), stats), drawn());
    }
    for (const source of all) {
      for (const [key, example] of source) {
        const line = `${JSON.stringify(example)}\n`;
        // Routing cases are few: a tenth of them for validation, the rest repeated in train.
        const routingCase = key.startsWith("routing:");
        // The canon is learned whole in every run: none held out, none skipped as known.
        const canon = key.startsWith("canon:");
        const part = !canon && inValid(key, routingCase ? Math.max(share, 0.1) : share) ? "valid" : "train";
        // The routing and the mechanics of a staged run: a replay of stage 1, never in its ledger.
        const stageReplay = stage && STAGE_REPLAY_KEY.test(key);
        if (part === "train" && stageReplay) replayed += 1;
        else if (part === "train") {
          const fingerprint = exampleFingerprint(key, line);
          if (learned?.fingerprints.has(fingerprint)) {
            // Learned before: a replay share only (by its key, the same examples each run).
            if (!canon && !inValid(`replay:${key}`, replayShare)) continue;
            replayed += 1;
          } else {
            fresh += 1;
            fs.writeSync(keys, `${fingerprint}\t${key}\t${contentFingerprint(key, example.messages.at(-1)?.content ?? "")}\n`);
          }
        }
        // Learned before in another wording (amended, or now repealed): CHANGED_COPIES copies, so the
        // new state outweighs the old the adapter still holds.
        const sameContent = part === "train" && !stageReplay && Boolean(learned?.contents?.has(contentFingerprint(key, example.messages.at(-1)?.content ?? "")));
        const relearned = part === "train" && !stageReplay && !sameContent && Boolean(learnedKey?.(key)) && !learned!.fingerprints.has(exampleFingerprint(key, line));
        if (sameContent && !learned!.fingerprints.has(exampleFingerprint(key, line))) resourced += 1;
        if (relearned) {
          if (/został uchylony|nie obowiązuje[ :(]/u.test(example.messages[2]?.content ?? "")) repealed += 1;
          else changed += 1;
        }
        // The DR pack ("routing:drp-…", 32 000) is many already: once, the hand cases repeated.
        const copies = relearned
          ? CHANGED_COPIES
          : part === "train" && routingCase && !stageReplay && !key.startsWith("routing:drp-")
            ? repeat
            : part === "train" && key.startsWith("mech:") && !stageReplay
              ? mechanicsCopies
              : 1;
        for (let copy = 0; copy < copies; copy += 1) {
          fs.writeSync(part === "valid" ? valid : train, line);
          hash[part].update(line);
          count[part] += 1;
        }
        // Let the server answer between batches: the whole copy is ~100 000 examples.
        if ((count.train + count.valid) % 2_000 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
    }
  } finally {
    fs.closeSync(train);
    fs.closeSync(valid);
    fs.closeSync(keys);
  }
  const manifest: DatasetManifest = {
    createdAt: new Date().toISOString(),
    train: count.train,
    valid: count.valid,
    sources: stats,
    sha256: { train: hash.train.digest("hex"), valid: hash.valid.digest("hex") },
    fresh,
    replayed,
    incremental: Boolean(learned),
    changed,
    repealed,
    resourced
  };
  fs.writeFileSync(path.join(options.outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
  return manifest;
}

/** The parts of the set an adapter's runs learned (its run's state.json; null before 0.2.54: none recorded). */
export function adapterParts(adapterDir: string): { count: number; learned: number[] } | null {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(adapterDir), "state.json"), "utf8")) as { datasetParts?: { count?: number; learned?: number[] } };
    const parts = saved.datasetParts;
    return parts && typeof parts.count === "number" && Array.isArray(parts.learned) ? { count: parts.count, learned: parts.learned.filter((part) => Number.isInteger(part)) } : null;
  } catch {
    return null;
  }
}

/**
 * A stamp of an adapter's weights: their size and the first and last MiB. Stable when the adapter is
 * copied (export, import), unlike its path; changes with each run.
 */
export function adapterStamp(adapterDir: string): string | null {
  const file = ["adapter_model.safetensors", "adapter_model.bin"].map((name) => path.join(adapterDir, name)).find((item) => fs.existsSync(item));
  if (!file) return null;
  const size = fs.statSync(file).size;
  const span = Math.min(size, 1024 ** 2);
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(span);
    const tail = Buffer.alloc(span);
    fs.readSync(fd, head, 0, span, 0);
    fs.readSync(fd, tail, 0, span, size - span);
    return createHash("sha256").update(String(size)).update(head).update(tail).digest("hex").slice(0, 24);
  } finally {
    fs.closeSync(fd);
  }
}

/** The stage-1 adapter a staged run's adapter grew on (its state.json stageBase). */
export function adapterStageBase(adapterDir: string): string | null {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(adapterDir), "state.json"), "utf8")) as { stageBase?: string | null };
    return typeof saved.stageBase === "string" ? saved.stageBase : null;
  } catch {
    return null;
  }
}

/** The skill catalog an adapter's run learned routing with (its state.json; FULL before 0.2.53). */
export function adapterCatalog(adapterDir: string): "SHORT" | "FULL" {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(adapterDir), "state.json"), "utf8")) as { routingCatalog?: string };
    return saved.routingCatalog === "SHORT" ? "SHORT" : "FULL";
  } catch {
    return "FULL";
  }
}

// ---------------------------------------------------------------- training job

const GPU_OWNER = "bielik-training";

/** Copies of each mechanics example when it is learned with the law in one run (scope BOTH). */
export const MECHANICS_COPIES_WITH_LAW = 3;

// ROUTING_MECHANICS: routing and the mechanics together, both short answers of a fixed shape, on the
// routing track (user 2026-12-12: "mechanika i routing nie powinny być połączone").
// MECHANICS: the mechanics of work (bielik-mechanics.ts: hard gate, verification contract, the
// steps of a pleading); BOTH has it too.
// LAW_ON_ROUTING (stage 2): the law learned on top of the ROUTING_MECHANICS adapter (stage 1), with a
// replay of stage 1 (user 2026-12-12: "wytrenować na jednym zbiorze routing i skile a później prawo").
// ROUTING and MECHANICS alone are no longer offered (user 2026-12-12: "wywal osobny routing i naukę
// mechaniki"): saved settings with them run ROUTING_MECHANICS; the dataset builder still knows them.
export type TrainingScope = "LAW" | "BOTH" | "ROUTING_MECHANICS" | "LAW_ON_ROUTING";
export type DatasetScope = TrainingScope | "ROUTING" | "MECHANICS";

/**
 * The share of a staged run (LAW_ON_ROUTING) that replays stage 1. Continual training under a strong
 * shift of the data needs ~25% replay of the earlier data to match training on both at once; 5% was
 * enough only under a weak shift (Ibrahim et al. 2024, TMLR, "Simple and Scalable Strategies to
 * Continually Pre-train Large Language Models"). Law after routing is a strong shift.
 */
export const STAGE_REPLAY_SHARE = 0.25;
const STAGE_REPLAY_KEY = /^(?:routing[:#]|mech:|rag:)|#(?:status|nowelizacje-po-tj)$/u;

function unitOf(text: string): number {
  return createHash("sha256").update(text).digest().readUInt32BE(0) / 2 ** 32;
}

/** The scope of a run: the scope set, else the two switches of older settings (both on: BOTH). */
export function trainingScope(settings: { scope?: string | undefined; rag?: boolean | undefined; routing?: boolean | undefined }): TrainingScope {
  if (settings.scope === "LAW" || settings.scope === "BOTH" || settings.scope === "ROUTING_MECHANICS" || settings.scope === "LAW_ON_ROUTING") return settings.scope;
  if (settings.scope === "ROUTING" || settings.scope === "MECHANICS") return "ROUTING_MECHANICS";
  const rag = settings.rag !== false;
  const routing = settings.routing !== false;
  return rag && routing ? "BOTH" : routing ? "ROUTING_MECHANICS" : "LAW";
}

/**
 * How the law is learned. CORE_RAFT (default from 0.2.55): the wording of the core acts only (CORE_ACT),
 * each article asked in ARTICLE_VARIANTS ways, and the RAG examples (passages with distractors, the
 * answer citing the passage) for every act. Fine-tuning injects new facts poorly next to the RAG (Ovadia
 * et al., EMNLP 2024), new facts are learned slowly and raise hallucination (Gekhman et al., EMNLP 2024),
 * a fact is extractable only when seen in varied wording (Allen-Zhu & Li, ICML 2024), and training on
 * passages with distractors teaches using the context (RAFT, Zhang et al. 2024). ALL_WORDING: every
 * act's wording, one question each (before 0.2.55).
 */
// Without any wording: stage 1 alone (it learns the use of the RAG and the acts' status; user
// 2026-12-12: "czy prawo ma najmniejsze znaczenie skoro i tak jest pobierane z eli?").
export type LawKnowledge = "CORE_RAFT" | "ALL_WORDING";

/**
 * The core acts (their name, actName): the codes, the Constitution and the acts most used in practice.
 * Edit this list to change what is learned by heart; the rest comes from the RAG.
 */
export const CORE_ACT = new RegExp(
  "^(?:Kodeks |Konstytucja|Ordynacja podatkowa|Prawo (?:upadłościowe|restrukturyzacyjne|o postępowaniu przed sądami administracyjnymi|zamówień publicznych|budowlane|przedsiębiorców|o ustroju sądów powszechnych|o aktach stanu cywilnego)" +
    "|ustawa o (?:podatku dochodowym od osób (?:fizycznych|prawnych)|podatku od towarów i usług|kosztach sądowych w sprawach cywilnych|systemie ubezpieczeń społecznych|emeryturach i rentach z Funduszu Ubezpieczeń Społecznych" +
    "|ochronie praw lokatorów|księgach wieczystych i hipotece|gospodarce nieruchomościami|ochronie danych osobowych$|własności lokali|komornikach sądowych|postępowaniu egzekucyjnym w administracji" +
    "|prawach konsumenta|ochronie konkurencji i konsumentów|zwalczaniu nieuczciwej konkurencji|prawie autorskim i prawach pokrewnych|przeciwdziałaniu przemocy domowej|Krajowym Rejestrze Sądowym" +
    // Family law beyond the KRO (user 2026-12-20): civil status, foster care, the alimony fund, family
    // benefits, 800+, juveniles and the Hague adoption convention.
    "|wspieraniu rodziny i systemie pieczy zastępczej|pomocy osobom uprawnionym do alimentów|świadczeniach rodzinnych|pomocy państwa w wychowywaniu dzieci|wspieraniu i resocjalizacji nieletnich)" +
    "|Konwencja o ochronie dzieci i współpracy w dziedzinie przysposobienia międzynarodowego)",
  "u"
);

/** An act's name as people say it: the t.j. notice and the "Ustawa z dnia" left out ("Kodeks cywilny", "ustawa o ..."). */
export function actName(title: string): string {
  let name = title.replace(/\s+/gu, " ").trim().replace(/[.\s]+$/u, "");
  name = name.replace(/^Obwieszczenie .*? w sprawie ogłoszenia jednolitego tekstu\s+/iu, "");
  name = name.replace(/^(?:ustawy|Ustawa z dnia \d{1,2} \S+ \d{4} r\.)\s+-\s+/u, "");
  name = name.replace(/^(?:ustawy|Ustawa z dnia \d{1,2} \S+ \d{4} r\.)\s+(?=o |z dnia|zmieniaj)/u, "ustawa ");
  return name.replace(/^Konstytucja Rzeczypospolitej Polskiej.*$/u, "Konstytucja Rzeczypospolitej Polskiej");
}

/** The ways an article's wording is asked for (CORE_RAFT: all; ALL_WORDING: the first). */
export const ARTICLE_VARIANTS: Array<(article: string, name: string) => string> = [
  (article, name) => `Jakie jest brzmienie art. ${article} aktu: ${name}?`,
  (article, name) => `Przytocz dosłownie art. ${article} (${name}).`,
  (article, name) => `${name}, art. ${article}: co stanowi ten przepis? Podaj jego treść.`
];

export type BaseFamily = "BIELIK" | "MISTRAL";

/** The trainable bases: Hugging Face weights (a GGUF cannot be trained) and how the result is named. */
export const TRAINING_BASES: Record<BaseFamily, { repo: string; fileStem: string; idStem: string; displayName: string; updateFamily: string; nativeContext: number; license: string }> = {
  BIELIK: { repo: "speakleash/Bielik-11B-v3.0-Instruct", fileStem: "Bielik-11B-v3.0-Lex", idStem: "local/bielik-11b-v3-lex", displayName: "Bielik 11B v3 Lex", updateFamily: "BIELIK", nativeContext: 32_768, license: "Apache-2.0" },
  MISTRAL: { repo: "mistralai/Mistral-Nemo-Instruct-2407", fileStem: "Mistral-Nemo-12B-Lex", idStem: "local/mistral-nemo-12b-lex", displayName: "Mistral NeMo 12B Lex", updateFamily: "MISTRAL", nativeContext: 131_072, license: "Apache-2.0" }
};

export function baseFamily(settings: { baseFamily?: BaseFamily | undefined } | undefined): BaseFamily {
  return settings?.baseFamily === "MISTRAL" ? "MISTRAL" : "BIELIK";
}

/** The Bielik version trained ("3.0" unless a newer installed one is chosen). */
export function bielikVersion(settings: { bielikVersion?: string | undefined } | undefined): string {
  return typeof settings?.bielikVersion === "string" && /^\d{1,2}\.\d{1,2}$/u.test(settings.bielikVersion) ? settings.bielikVersion : "3.0";
}

/**
 * The base of a run: Mistral NeMo, or the chosen Bielik version (its full weights in
 * speakleash/Bielik-11B-vX.Y-Instruct, the repository the installed GGUF names as its source).
 * v3.0 keeps the names of the trained models before versions could be chosen.
 */
export function trainingBase(settings: { baseFamily?: BaseFamily | undefined; bielikVersion?: string | undefined } | undefined) {
  if (baseFamily(settings) === "MISTRAL") return { ...TRAINING_BASES.MISTRAL, version: TRAINING_BASES.MISTRAL.repo.slice(-4) };
  const version = bielikVersion(settings);
  if (version === "3.0") return { ...TRAINING_BASES.BIELIK, version };
  return {
    ...TRAINING_BASES.BIELIK,
    repo: `speakleash/Bielik-11B-v${version}-Instruct`,
    fileStem: `Bielik-11B-v${version}-Lex`,
    idStem: `local/bielik-11b-v${version}-lex`,
    displayName: `Bielik 11B v${version} Lex`,
    version
  };
}

// The folders the preparation fills in by default for any base (a models/ folder or the HF cache).
const BASE_FOLDER = /^(?:Bielik-11B-v\d{1,2}\.\d{1,2}-Instruct|Mistral-Nemo-Instruct-2407)$/u;
const BASE_CACHE = /^models--(?:speakleash--Bielik-11B-v\d{1,2}\.\d{1,2}-Instruct|mistralai--Mistral-Nemo-Instruct-2407)$/u;

export type TrainingSettings = {
  baseModelDir: string;
  llamaCppDir: string;
  epochs: number;
  learningRate: number;
  loraRank: number;
  quantization: "Q4_K_M" | "Q5_K_M" | "Q8_0";
  /** Prawo (ELI, orzeczenia), routing spraw, albo oba w jednym treningu. */
  scope?: TrainingScope;
  // Older settings (the first panel of routing training): the same choice as two switches; read through trainingScope().
  rag?: boolean;
  routing?: boolean;
  /** The model trained: Bielik 11B v3 or Mistral NeMo 12B (both MistralForCausalLM). */
  baseFamily?: BaseFamily;
  /** The Bielik version trained: "3.0" or a newer installed one ("3.1"). */
  bielikVersion?: string;
  /**
   * NEW_ONLY (default): from the last finished run's adapter, only what it has not learned (an amended
   * or repealed article pushes its old wording out). REBUILD: a new adapter from the base weights on
   * the whole set with the new elements; the old wording is gone for certain.
   */
  trainingMode?: "NEW_ONLY" | "REBUILD";
  /**
   * AUTO (default): "tylko nowe" becomes a rebuild from the base weights when the adapter holds too
   * much that is no longer true (see forgettingDue). OFF: only when REBUILD is chosen.
   */
  forgetting?: "AUTO" | "OFF";
  /**
   * Learning to use the RAG with the law (bielik-rag-examples.ts): ACTS (default) on the consolidated
   * texts, ALL also on rulings, resolutions and interpretations, OFF none.
   */
  ragUse?: RagUse;
  /** How much of the set one run learns (DATASET_SIZES); FULL when not set (runs before 0.2.53). */
  datasetSize?: DatasetSize;
  /**
   * The skill catalog in the routing examples: FULL as a local model is routed (name and description),
   * SHORT names only. A model trained on SHORT is routed with SHORT (its id carries the marker).
   */
  routingCatalog?: "SHORT" | "FULL";
  /** How the law is learned (LawKnowledge); CORE_RAFT when not set. */
  lawKnowledge?: LawKnowledge;
};

export type DatasetSize = "FAST" | "MEDIUM" | "FULL";

/**
 * The set split into disjoint parts, one learned per run (user 2026-12-12: 283 000 examples, ~240 M
 * tokens, weeks on an RTX 4070). Split: the articles outside the codes and the Constitution, the DR pack
 * of routing cases, the routing of requests with files, the RAG examples. Whole in every part: the codes
 * and the Constitution, the hand-labelled routing cases (repeated routingRepeat times with the law), the
 * canon, the mechanics. "Tylko nowe" runs take the next part not learned and replay the learned ones
 * (their replay share): continual training with replay of earlier data matches training on all of it
 * at once (Ibrahim et al. 2024, TMLR, "Simple and Scalable Strategies to Continually Pre-train LLMs").
 * After the last part a new cycle starts from the first.
 */
export const DATASET_SIZES: Record<DatasetSize, { parts: number; routingRepeat: number }> = {
  FAST: { parts: 10, routingRepeat: 1 },
  MEDIUM: { parts: 3, routingRepeat: 2 },
  FULL: { parts: 1, routingRepeat: 3 }
};

/**
 * Acts learned whole at every size: the codes and the Constitution, by their name (actName). Before
 * 0.2.55 this was tested on the ELI title, which for a t.j. begins "Obwieszczenie Marszałka Sejmu": the
 * codes went into parts like any act.
 */
const WHOLE_ACT = /^(Kodeks |Konstytucja)/u;

/** The part of the set an example belongs to (stable: the same key, the same part, in every run). */
export function datasetPart(key: string, parts: number): number {
  if (parts <= 1) return 0;
  return Math.min(parts - 1, Math.floor((createHash("sha256").update(`part:${key}`).digest().readUInt32BE(0) / 2 ** 32) * parts));
}

/**
 * The parts a run learns: include (the new part, or with an automatic rebuild every part learned so far
 * and the new one); count. A key outside them still goes in when it was learned before (learnedKey),
 * for the replay share and for a changed wording (buildTrainingDataset decides).
 */
export type DatasetParts = { count: number; include: number[] };

function inParts(key: string, parts: DatasetParts | null, learnedKey: LearnedKey | null): boolean {
  if (!parts || parts.count <= 1) return true;
  return parts.include.includes(datasetPart(key, parts.count)) || Boolean(learnedKey?.(key));
}

function* partOf(source: Iterable<[string, TrainingExample]>, parts: DatasetParts | null, learnedKey: LearnedKey | null, always: (key: string) => boolean = () => false): Generator<[string, TrainingExample]> {
  for (const item of source) if (always(item[0]) || inParts(item[0], parts, learnedKey)) yield item;
}

/**
 * The parts of the next run. continuing: the parts the adapter's runs learned (its run's state.json);
 * the next is the first not learned, after the last a new cycle. rebuild (automatic, from the base
 * weights): every part learned so far and the next, so the rebuild drops outdated wording and keeps the
 * rest. A first run or a rebuild asked for: the first part.
 */
export function nextDatasetParts(size: DatasetSize, previous: { count: number; learned: number[] } | null, mode: "CONTINUE" | "AUTO_REBUILD" | "FRESH"): { parts: DatasetParts; learned: number[] } {
  const count = DATASET_SIZES[size].parts;
  const known = mode !== "FRESH" && previous && previous.count === count ? [...new Set(previous.learned)].filter((part) => part >= 0 && part < count).sort((a, b) => a - b) : [];
  const cycleDone = known.length >= count;
  const before = cycleDone ? [] : known;
  const next = Array.from({ length: count }, (_, part) => part).find((part) => !before.includes(part)) ?? 0;
  const learned = [...before, next].sort((a, b) => a - b);
  return { parts: { count, include: mode === "AUTO_REBUILD" ? learned : [next] }, learned };
}

// Automatic forgetting (user 2026-12-11: "opcje zapominania przedawnionych faktow"). Training on top
// of an adapter pushes an old wording out but does not erase it; a rebuild does. A rebuild is due when
// the amended and repealed articles reach this share of those learned, after this many runs on top of
// one another, or when the adapter still holds rulings (case law now comes from the RAG only).
export const FORGET_OUTDATED_SHARE = 0.03;
export const FORGET_OUTDATED_MIN = 25;
export const FORGET_AFTER_RUNS = 6;
// CATALOG: the adapter learned routing with the other skill catalog (routingCatalog).
// STAGE_BASE: a staged run's adapter grew on a stage-1 adapter that has since been trained again.
export type ForgetReason = "CASE_LAW_TO_RAG" | "MANY_RUNS" | "OUTDATED" | "CATALOG" | "STAGE_BASE";

/** Why "tylko nowe" should be a rebuild now, before the set is built (exported for tests). */
export function forgettingDue(learned: Pick<LearnedSummary, "caseLaw" | "runsSinceRebuild">, scope: TrainingScope, size: DatasetSize = "FULL"): ForgetReason | null {
  if ((scope === "LAW" || scope === "BOTH" || scope === "LAW_ON_ROUTING") && learned.caseLaw > 0) return "CASE_LAW_TO_RAG";
  // Not with the set in parts: runs on top of one another with replay match training on everything at
  // once (Ibrahim et al. 2024), and a rebuild after 6 runs would fall inside a cycle of 10 parts (user
  // 2026-12-12). Outdated wording still makes a rebuild (OUTDATED), with every part learned.
  if (size === "FULL" && learned.runsSinceRebuild + 1 >= FORGET_AFTER_RUNS) return "MANY_RUNS";
  return null;
}

/** Whether the outdated articles found while building the set call for a rebuild (exported for tests). */
export function outdatedDue(dataset: Pick<DatasetManifest, "changed" | "repealed">, learnedArticles: number): boolean {
  const outdated = (dataset.changed ?? 0) + (dataset.repealed ?? 0);
  return outdated >= Math.max(FORGET_OUTDATED_MIN, Math.ceil(learnedArticles * FORGET_OUTDATED_SHARE));
}

// The preset of BOTH (lex-web training-presets.ts): 1 epoch, 0.0001, rank 32.
export const DEFAULT_TRAINING_SETTINGS: TrainingSettings = { baseModelDir: "", llamaCppDir: "", epochs: 1, learningRate: 1e-4, loraRank: 32, quantization: "Q4_K_M", scope: "BOTH", baseFamily: "BIELIK" };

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

export type TrainingCheck = {
  python: string | null;
  /** "3.12.4", read from the interpreter (the user saw only the launcher's name "py"). */
  pythonVersion: string | null;
  torch: boolean;
  cuda: boolean;
  /** The NVIDIA card found by nvidia-smi, with or without torch (user 2026-12-02: RTX 4070 not shown). */
  gpu: { name: string; memoryGb: number } | null;
  gpuMemoryGb: number | null;
  packages: string[];
  baseModel: boolean;
  // The weights' files missing from an interrupted download (config.json is there).
  baseModelMissing?: string[];
  llamaCpp: boolean;
  /** The settings with the missing paths filled in by default (saved by the caller). */
  settings: Pick<TrainingSettings, "baseModelDir" | "llamaCppDir">;
  /** The model the check is for (its weights, its repository). */
  baseFamily?: BaseFamily;
  baseRepo?: string;
  /** A Hugging Face token saved on this computer (the application's or that of `hf auth login`). */
  hfTokenStored?: boolean;
  problems: string[];
};

/**
 * Where huggingface_hub keeps the token (HF_TOKEN_PATH, else HF_HOME/token, else
 * ~/.cache/huggingface/token): the place `hf auth login` writes to, read by the preparation and the CLI.
 */
export function hfTokenPath(env: NodeJS.ProcessEnv = process.env): string {
  const own = env.HF_TOKEN_PATH?.trim();
  if (own) return path.resolve(own);
  const home = env.HF_HOME?.trim() || path.join(env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache"), "huggingface");
  return path.join(home, "token");
}

export function hfTokenStored(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    return fs.readFileSync(hfTokenPath(env), "utf8").trim().length > 0;
  } catch {
    return false;
  }
}

/** The line the preparation writes once Hugging Face has accepted the token (storage/bielik_prepare.py). */
export const HF_ACCESS_CONFIRMED = "BIELIK_PREP:model:dostęp do modelu potwierdzony";

export type TrainingPhase = "IDLE" | "DATASET" | "TRAINING" | "MERGING" | "CONVERTING" | "DONE" | "FAILED" | "CANCELLED";

export type TrainingStatus = {
  phase: TrainingPhase;
  // The skill catalog the routing cases were learned with, and how much of the set this run learns.
  routingCatalog?: "SHORT" | "FULL";
  datasetSize?: DatasetSize;
  // The parts of the set (DATASET_SIZES): learned in this run (include) and by the adapter once it is done (learned).
  datasetParts?: { count: number; include: number[]; learned: number[] } | null;
  // A staged run (LAW_ON_ROUTING): the stamp of the stage-1 adapter it grew on (adapterStamp).
  stageBase?: string | null;
  // How the law was learned (LawKnowledge).
  lawKnowledge?: LawKnowledge;
  startedAt: string | null;
  step: number;
  totalSteps: number;
  loss: number | null;
  validLoss: number | null;
  dataset: DatasetManifest | null;
  gguf: { path: string; bytes: number; sha256: string } | null;
  error: string | null;
  log: string[];
  // The run's folder: an interrupted run continues there (resume).
  runDir?: string | null;
  // Where a resumed run picked up: "TRAINING checkpoint-120", "MERGING", ...
  resumedFrom?: string | null;
  // The model this run trains (Bielik unless chosen otherwise) and its Bielik version.
  baseFamily?: BaseFamily;
  bielikVersion?: string;
  // Computed for the panel: share of the whole run done, time left at the current pace.
  progress?: { stage: number; stages: number; percent: number | null; etaSeconds: number | null };
  // Idle: the last run that did not finish, with where it stopped.
  resumable?: { runDir: string; phase: TrainingPhase; step: number; totalSteps: number; savedAt: string } | null;
  // The adapter this run continues from ("tylko nowe"); null: from the base weights.
  continuesFrom?: string | null;
  // What the chosen base already learned in finished runs (bielik-learned.ts).
  learned?: LearnedSummary;
  // Where the model was loaded (DEVICE line of the script): a card too small moves layers to RAM.
  device?: TrainingDevice | null;
  // How the examples go through the card (OPTIONS, FIT and BATCHES lines of the script).
  batching?: TrainingBatching | null;
  // A "tylko nowe" run turned into a rebuild by the automatic forgetting, and why.
  forgot?: ForgetReason | null;
  // What each learning track already learned on this base: the acts, and routing alone.
  tracks?: { law: LearnedSummary; routing: LearnedSummary; mechanics?: LearnedSummary; staged?: LearnedSummary };
};

// version 1: a run started before 0.2.51 (one example a pass, kept when it resumes); fitted: the budget
// was measured on the card (0.2.52); longer: examples over the budget, which still spill into RAM.
// skipped: examples over the budget left out (version 4); oomSkipped: examples that ran out of card memory even alone and were left out (passes before 0.2.58); oomSplit: passes retried in parts after running out of card memory.
export type TrainingBatching = { version: number; budget: number; fitted: boolean; failed: boolean; freeGb: number | null; longer: number; rows: number | null; examples: number | null; skipped?: number; oomSkipped?: number; oomSplit?: number };

export type TrainingDevice = { cuda: boolean; quantized: boolean; gpu: string | null; vramGb: number | null; freeGb: number | null; freeBeforeGb?: number | null; bf16: boolean | null; offloaded: number; layers: number };

// Stages of a run, in order, for "etap 2 z 5" and the overall percent.
const STAGES: TrainingPhase[] = ["DATASET", "TRAINING", "MERGING", "CONVERTING", "DONE"];
// Training is most of the time; the other stages share the rest.
const STAGE_WEIGHT: Partial<Record<TrainingPhase, [start: number, size: number]>> = {
  DATASET: [0, 3],
  TRAINING: [3, 85],
  MERGING: [88, 5],
  CONVERTING: [93, 7],
  DONE: [100, 0]
};

/** Overall progress and time left (exported for tests). */
export function trainingProgress(
  status: Pick<TrainingStatus, "phase" | "step" | "totalSteps">,
  pace: { step: number; at: number } | null,
  now: number = Date.now()
): NonNullable<TrainingStatus["progress"]> {
  const stage = STAGES.indexOf(status.phase);
  const weight = STAGE_WEIGHT[status.phase];
  if (stage < 0 || !weight) return { stage: 0, stages: STAGES.length - 1, percent: null, etaSeconds: null };
  const within = status.phase === "TRAINING" && status.totalSteps > 0 ? Math.min(1, status.step / status.totalSteps) : 0;
  const percent = Math.round((weight[0] + weight[1] * within) * 10) / 10;
  let etaSeconds: number | null = null;
  if (status.phase === "TRAINING" && pace && status.step > pace.step && status.totalSteps > status.step) {
    const perStep = (now - pace.at) / 1000 / (status.step - pace.step);
    // The stages after training take about as long as a tenth of it.
    etaSeconds = Math.round(perStep * (status.totalSteps - status.step) + perStep * status.totalSteps * 0.1);
  }
  return { stage: Math.min(stage + 1, STAGES.length - 1), stages: STAGES.length - 1, percent, etaSeconds };
}

/** The default folder of training (weights, runs, the trained model), before the user moves it. */
export function builtInTrainingRoot(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "bielik-training") : path.join(os.homedir(), ".lex-machina", "bielik-training");
}

/** The folder of training: the one chosen in Settings (rag-location.ts), else the default. */
export function trainingRoot(env: NodeJS.ProcessEnv = process.env): string {
  return chosenRagDir("training", env) ?? builtInTrainingRoot(env);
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

export const BIELIK_REPO = TRAINING_BASES.BIELIK.repo;
// Kept in step with installer/windows-release-source.json (runtime.llamaCpp, CPU_X64_PORTABLE): the
// binaries hold llama-quantize; the sources of the same tag hold convert_hf_to_gguf.py.
export const LLAMA_CPP_TAG = "b10964";
export const LLAMA_CPP_SOURCES = `https://github.com/ggml-org/llama.cpp/archive/refs/tags/${LLAMA_CPP_TAG}.zip`;
export const LLAMA_CPP_WINDOWS_BIN = {
  url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_CPP_TAG}/llama-${LLAMA_CPP_TAG}-bin-win-cpu-x64.zip`,
  sha256: "917f39c076402c421224824607397af20f53625a60defc20e8dd22446bf4c5d7"
};

/** The NVIDIA card as nvidia-smi reports it (the driver's tool: no torch needed). */
export async function detectNvidiaGpu(run: (command: string, args: string[]) => Promise<string | null> = probe): Promise<{ name: string; memoryGb: number } | null> {
  const out = await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
  const line = out?.split(/\r?\n/u).map((item) => item.trim()).find(Boolean);
  if (!line) return null;
  const [name, memory] = line.split(",").map((item) => item.trim());
  const mib = Number(memory);
  return name ? { name, memoryGb: Number.isFinite(mib) ? Math.round((mib / 1024) * 10) / 10 : 0 } : null;
}

const hasConfig = (dir: string) => Boolean(dir) && fs.existsSync(path.join(dir, "config.json"));

/**
 * The weights' files that are not there (empty: complete). The download writes the small .json
 * files first, so config.json alone is no sign of the weights (user 2026-12-10: training stopped on
 * a missing model-00001-of-00005.safetensors after an interrupted download).
 */
export function missingWeights(dir: string): string[] {
  if (!hasConfig(dir)) return ["config.json"];
  const present = (name: string) => {
    try {
      return fs.statSync(path.join(dir, name)).size > 0;
    } catch {
      return false;
    }
  };
  let index: { weight_map?: Record<string, string> } | null = null;
  try {
    index = JSON.parse(fs.readFileSync(path.join(dir, "model.safetensors.index.json"), "utf8")) as { weight_map?: Record<string, string> };
  } catch {
    index = null;
  }
  const shards = index?.weight_map ? [...new Set(Object.values(index.weight_map))].sort() : ["model.safetensors"];
  return [...shards, "tokenizer_config.json"].filter((name) => !present(name));
}

const weightsComplete = (dir: string) => missingWeights(dir).length === 0;

/**
 * Old training runs (user 2026-12-11: "aplikacja nie usuwa starych przebiegow ... zrob to"): every run
 * keeps its set, checkpoints, a GGUF and, when cut off while merging, a full-size merged model. Kept:
 * the newest run whole (its model, or the stage it resumes from) and in older runs only the adapters
 * the ledgers name (where "tylko nowe" continues, one per base and track). The rest goes.
 */
export type RunsCleanup = { runs: number; bytes: number; paths: string[] };

export function oldRuns(root: string): RunsCleanup {
  const out: RunsCleanup = { runs: 0, bytes: 0, paths: [] };
  let names: string[];
  try {
    names = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, "state.json")))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return out;
  }
  const adapters = new Set<string>();
  try {
    for (const file of fs.readdirSync(path.join(root, "learned")).filter((name) => name.endsWith(".json"))) {
      const meta = JSON.parse(fs.readFileSync(path.join(root, "learned", file), "utf8")) as { adapterDir?: string | null };
      if (meta.adapterDir) adapters.add(path.resolve(meta.adapterDir));
    }
  } catch {
    // no ledger yet: nothing continues from an older run
  }
  // Imported packages (bielik-knowledge.ts) a later run no longer continues from.
  for (const dir of unusedImports(root, adapters)) {
    out.runs += 1;
    out.bytes += folderSize(dir);
    out.paths.push(dir);
  }
  for (const name of names.slice(0, -1)) {
    const run = path.join(root, name);
    const kept = [...adapters].filter((dir) => path.dirname(dir) === path.resolve(run)).map((dir) => path.basename(dir));
    const keep = new Set(["state.json", ...kept, ...kept.map((dir) => `${dir}.complete`)]);
    const doomed = kept.length ? fs.readdirSync(run).filter((entry) => !keep.has(entry)).map((entry) => path.join(run, entry)) : [run];
    if (!doomed.length) continue;
    out.runs += 1;
    for (const item of doomed) {
      out.bytes += fs.statSync(item).isDirectory() ? folderSize(item) : fs.statSync(item).size;
      out.paths.push(item);
    }
  }
  return out;
}

/** Weights of a trainable base downloaded by the application (models/ or the Hugging Face cache). */
export type DownloadedWeights = {
  id: string;
  repo: string;
  path: string;
  sizeBytes: number;
  location: "MODELS" | "HF_CACHE";
  complete: boolean;
  // Parts of a download in progress or left by an interrupted one (models/<name>/.cache), not weights.
  partialBytes?: number;
  // Weight files (shards) present of those the index names.
  parts?: { done: number; total: number };
};

/** The shards the index names and how many are there (model.safetensors alone without an index). */
function weightParts(dir: string): { done: number; total: number } {
  const missing = missingWeights(dir);
  let shards: string[] = ["model.safetensors"];
  try {
    const index = JSON.parse(fs.readFileSync(path.join(dir, "model.safetensors.index.json"), "utf8")) as { weight_map?: Record<string, string> };
    if (index.weight_map) shards = [...new Set(Object.values(index.weight_map))];
  } catch {
    // no index yet: one file
  }
  return { done: shards.filter((name) => !missing.includes(name)).length, total: shards.length };
}

function folderSize(dir: string, skip: string | null = null): number {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      // The cache's snapshots are links to blobs/: counted once, there; a link is never followed.
      if (entry.isDirectory()) {
        if (current === dir && entry.name === skip) continue;
        stack.push(full);
      }
      else if (entry.isFile()) total += fs.lstatSync(full).size;
    }
  }
  return total;
}

/**
 * The base weights the application downloads and may remove (user 2026-12-11: "opcje usunięcia
 * wag"): only folders named for a known base, in its models/ folder or the Hugging Face cache. A
 * folder the user typed elsewhere is never listed, so never removed.
 */
export function downloadedWeights(root: string, env: NodeJS.ProcessEnv = process.env): DownloadedWeights[] {
  const found: DownloadedWeights[] = [];
  const models = path.join(root, "models");
  const hubRoot = path.join(env.HF_HOME?.trim() || path.join(os.homedir(), ".cache", "huggingface"), "hub");
  const list = (dir: string) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink());
    } catch {
      return [];
    }
  };
  for (const entry of list(models)) {
    if (!BASE_FOLDER.test(entry.name)) continue;
    const dir = path.join(models, entry.name);
    const owner = entry.name.startsWith("Mistral") ? "mistralai" : "speakleash";
    // snapshot_download with local_dir keeps the parts being downloaded in .cache/huggingface/download
    // (user 2026-12-11: "27.1 GB, niekompletne" for weights of 20.8 GB): shown apart, not as weights.
    const complete = weightsComplete(dir);
    found.push({
      id: `MODELS:${entry.name}`,
      repo: `${owner}/${entry.name}`,
      path: dir,
      sizeBytes: folderSize(dir, ".cache"),
      location: "MODELS",
      complete,
      partialBytes: folderSize(path.join(dir, ".cache")),
      ...(complete ? {} : { parts: weightParts(dir) })
    });
  }
  for (const entry of list(hubRoot)) {
    if (!BASE_CACHE.test(entry.name)) continue;
    const dir = path.join(hubRoot, entry.name);
    const snapshots = list(path.join(dir, "snapshots")).map((item) => path.join(dir, "snapshots", item.name));
    // No weights there: the download into models/ (snapshot_download with local_dir) leaves only
    // refs/main in the cache (user 2026-12-11: "0.0 GB, pamięć podręczna (niekompletne)" next to the
    // complete copy training used). Not a copy of the weights: not listed.
    if (!snapshots.length && folderSize(path.join(dir, "blobs")) === 0) continue;
    found.push({
      id: `HF_CACHE:${entry.name}`,
      repo: entry.name.slice("models--".length).replace("--", "/"),
      path: dir,
      sizeBytes: folderSize(dir),
      location: "HF_CACHE",
      complete: snapshots.some(weightsComplete)
    });
  }
  return found.sort((a, b) => a.repo.localeCompare(b.repo) || a.location.localeCompare(b.location));
}
const hasConvert = (dir: string) => Boolean(dir) && fs.existsSync(path.join(dir, "convert_hf_to_gguf.py"));

/**
 * The paths training uses when none is set (user 2026-12-02: "ustawione zgodnie z domyślnymi, a
 * brakujące od razu uzupełniane"): the weights already in the Hugging Face cache, else the folder
 * the preparation downloads them to; llama.cpp in the training folder.
 */
export function defaultTrainingPaths(settings: Pick<TrainingSettings, "baseModelDir" | "llamaCppDir" | "baseFamily" | "bielikVersion">, root: string, env: NodeJS.ProcessEnv = process.env): Pick<TrainingSettings, "baseModelDir" | "llamaCppDir"> {
  const repo = trainingBase(settings).repo;
  const hubRoot = path.join(env.HF_HOME?.trim() || path.join(os.homedir(), ".cache", "huggingface"), "hub");
  // A folder filled in by default for another model or another Bielik version is not this one's:
  // it is chosen again. A folder the user typed stays.
  const otherDefault = (() => {
    if (!settings.baseModelDir) return false;
    const dir = path.resolve(settings.baseModelDir);
    const models = path.resolve(root, "models");
    if (path.dirname(dir) === models && BASE_FOLDER.test(path.basename(dir))) return path.basename(dir) !== repo.split("/")[1];
    const relative = path.relative(path.resolve(hubRoot), dir);
    const cache = relative.startsWith("..") || path.isAbsolute(relative) ? "" : relative.split(path.sep)[0]!;
    return BASE_CACHE.test(cache) && cache !== `models--${repo.replace("/", "--")}`;
  })();
  let baseModelDir = settings.baseModelDir && !otherDefault ? settings.baseModelDir : "";
  if (!weightsComplete(baseModelDir)) {
    const hub = path.join(hubRoot, `models--${repo.replace("/", "--")}`, "snapshots");
    let cached: string | null = null;
    try {
      const snapshots = fs.readdirSync(hub).map((name) => path.join(hub, name));
      cached = snapshots.find(weightsComplete) ?? snapshots.find(hasConfig) ?? null;
    } catch {
      cached = null;
    }
    // A complete copy in the cache wins over an incomplete folder; otherwise the folder set stays
    // (the preparation completes the download there).
    baseModelDir = (cached && (weightsComplete(cached) || !hasConfig(baseModelDir)) ? cached : null) ?? (baseModelDir || path.join(root, "models", repo.split("/")[1]!));
  }
  const llamaCppDir = hasConvert(settings.llamaCppDir) ? settings.llamaCppDir : settings.llamaCppDir || path.join(root, `llama.cpp-${LLAMA_CPP_TAG}`);
  return { baseModelDir, llamaCppDir };
}

/** Checks what training needs (asynchronously: importing torch takes seconds); installs nothing. */
export async function checkTraining(settings: Pick<TrainingSettings, "baseModelDir" | "llamaCppDir" | "baseFamily" | "bielikVersion">, env: NodeJS.ProcessEnv = process.env, root: string = trainingRoot(env)): Promise<TrainingCheck> {
  const problems: string[] = [];
  let python: string | null = null;
  let report: { torch?: boolean; cuda?: boolean; gpu?: number | null; missing?: string[]; version?: string } = {};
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
  const gpu = await detectNvidiaGpu();
  const paths = defaultTrainingPaths(settings, root, env);
  if (!python) problems.push("TRAIN_PYTHON_MISSING");
  const packages = report.missing ?? [];
  if (python && packages.length) problems.push("TRAIN_PACKAGES_MISSING");
  // No card at all: training an 11B model would take weeks. A card with torch built without CUDA:
  // the preparation installs the CUDA build.
  if (!gpu && !report.cuda) problems.push("TRAIN_NO_GPU");
  else if (python && report.torch && !report.cuda) problems.push("TRAIN_TORCH_WITHOUT_CUDA");
  const missing = missingWeights(paths.baseModelDir);
  const baseModel = missing.length === 0;
  if (!baseModel) problems.push(hasConfig(paths.baseModelDir) ? "TRAIN_BASE_MODEL_INCOMPLETE" : "TRAIN_BASE_MODEL_MISSING");
  const llamaCpp = hasConvert(paths.llamaCppDir);
  if (!llamaCpp) problems.push("TRAIN_LLAMA_CPP_MISSING");
  return {
    python, pythonVersion: report.version ?? null, torch: Boolean(report.torch), cuda: Boolean(report.cuda), gpu,
    gpuMemoryGb: report.gpu ?? gpu?.memoryGb ?? null, packages, baseModel, ...(missing.length && hasConfig(paths.baseModelDir) ? { baseModelMissing: missing } : {}), llamaCpp, settings: paths,
    baseFamily: baseFamily(settings), baseRepo: trainingBase(settings).repo, hfTokenStored: hfTokenStored(env), problems
  };
}

/** Problems the preparation fills in by itself. */
export const PREPARABLE = new Set(["TRAIN_PACKAGES_MISSING", "TRAIN_TORCH_WITHOUT_CUDA", "TRAIN_BASE_MODEL_MISSING", "TRAIN_BASE_MODEL_INCOMPLETE", "TRAIN_LLAMA_CPP_MISSING"]);

export type PreparationStatus = { running: boolean; step: string | null; log: string[]; error: string | null; finishedAt: string | null };

export function prepareScript(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/bielik_prepare.py");
}

/** The steps the preparation runs for a check: packages, then llama.cpp, then the weights (the largest). */
export function preparationSteps(check: TrainingCheck, platform: NodeJS.Platform = process.platform): string[][] {
  const steps: string[][] = [];
  if (check.problems.includes("TRAIN_PACKAGES_MISSING") || check.problems.includes("TRAIN_TORCH_WITHOUT_CUDA")) steps.push(["packages", ...(check.gpu ? ["--cuda"] : [])]);
  if (check.problems.includes("TRAIN_LLAMA_CPP_MISSING")) {
    const bin = platform === "win32" ? LLAMA_CPP_WINDOWS_BIN : null;
    steps.push(["llama", check.settings.llamaCppDir, LLAMA_CPP_SOURCES, bin?.url ?? "-", bin?.sha256 ?? "-"]);
  }
  // An interrupted download continues: the files already there are not downloaded again.
  if (check.problems.includes("TRAIN_BASE_MODEL_MISSING") || check.problems.includes("TRAIN_BASE_MODEL_INCOMPLETE")) steps.push(["model", check.settings.baseModelDir, check.baseRepo ?? BIELIK_REPO]);
  return steps;
}

/** Where a resumed run continues: the stage it stopped in, or training when it stopped by failing (exported for tests). */
export function resumeLabel(phase: TrainingPhase, dataset: DatasetManifest | null | undefined): string {
  if (phase === "MERGING" || phase === "CONVERTING" || phase === "TRAINING" || phase === "DATASET") return phase;
  return dataset ? "TRAINING" : "DATASET";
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
    case "RESUME":
      status.resumedFrom = [fields.stage, fields.checkpoint].filter(Boolean).join(" ") || null;
      if (fields.stage && fields.stage !== "QUANTIZING") status.phase = fields.stage as TrainingPhase;
      break;
    case "DEVICE":
      status.device = {
        cuda: fields.cuda === "1",
        quantized: fields.quantized === "1",
        gpu: fields.gpu ?? null,
        vramGb: fields.vram ? Number(fields.vram) : null,
        freeGb: fields.free ? Number(fields.free) : null,
        // Before the model was loaded: what other programs left on the card (freeGb is after loading).
        freeBeforeGb: fields.freeBefore ? Number(fields.freeBefore) : null,
        bf16: fields.bf16 === undefined ? null : fields.bf16 === "1",
        offloaded: Number(fields.offloaded ?? 0),
        layers: Number(fields.layers ?? 0)
      };
      break;
    case "OPTIONS":
      status.batching = {
        version: Number(fields.version ?? 1),
        budget: Number(fields.budget ?? 0),
        fitted: fields.fitted === "1",
        failed: false,
        freeGb: fields.free ? Number(fields.free) : null,
        longer: 0,
        rows: null,
        examples: null
      };
      break;
    case "FIT":
      if (status.batching) {
        status.batching.budget = Number(fields.budget ?? status.batching.budget);
        status.batching.fitted = fields.failed !== "1";
        status.batching.failed = fields.failed === "1";
        status.batching.freeGb = fields.free ? Number(fields.free) : null;
        status.batching.longer = Number(fields.longer ?? 0);
      }
      break;
    case "BATCHES":
      if (status.batching) {
        status.batching.rows = Number(fields.rows ?? 0);
        status.batching.examples = Number(fields.examples ?? 0);
      }
      break;
    case "SKIPPED_OVER_BUDGET":
      if (status.batching && fields.part === "train") status.batching.skipped = Number(fields.count ?? 0);
      break;
    case "OOM_SKIPPED":
      if (status.batching) status.batching.oomSkipped = Number(fields.count ?? 0);
      break;
    case "OOM_SPLIT":
      if (status.batching) status.batching.oomSplit = Number(fields.count ?? 0);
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
  /** Temporary data left behind (system temp, training folders, downloads): Settings lists it. */
  temporary(): TemporaryScan {
    return scanTemporary({ trainingRoot: this.root, busy: this.busyFolders(), env: this.env });
  }

  /** Removes what temporary() lists; the folders of a running run or preparation are never listed. */
  removeTemporaryData(): { removed: number; bytes: number } {
    return removeScanned(this.temporary(), false);
  }

  /** The application's own leftovers (not shared caches): before a run or preparation starts. */
  sweepOwnTemporary(): void {
    try {
      const freed = removeScanned(this.temporary(), true);
      if (freed.removed) this.state.log = [...this.state.log, `Usunięto pozostałości tymczasowe: ${freed.removed}, zwolniono ${(freed.bytes / 1024 ** 3).toFixed(1)} GB.`].slice(-40);
    } catch {
      // a file in use: the next sweep removes it
    }
  }

  private busyFolders(): string[] {
    return [
      ...(this.running() && this.state.runDir ? [path.join(this.state.runDir, "tmp")] : []),
      ...(this.prep.running ? [path.join(this.root, "tmp-prep")] : [])
    ];
  }

  private child: ChildProcess | null = null;
  private checking = false;
  private state: TrainingStatus = { phase: "IDLE", startedAt: null, step: 0, totalSteps: 0, loss: null, validLoss: null, dataset: null, gguf: null, error: null, log: [] };

  constructor(
    private readonly sources: () => { coreLawDir: string; caseLawDir: string; routingExamples?: () => Array<[string, TrainingExample]> },
    private readonly root: string = trainingRoot(),
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  // Pace of the steps since this process started training (for the time left).
  private pace: { step: number; at: number } | null = null;
  private work: Promise<void> = Promise.resolve();

  status(): TrainingStatus {
    return {
      ...this.state,
      log: [...this.state.log],
      progress: trainingProgress(this.state, this.pace),
      resumable: this.running() ? null : this.resumableRun(),
      ...(() => {
        const saved = readTrainingSettings(this.env);
        const base = trainingBase(this.running() && this.state.baseFamily ? { baseFamily: this.state.baseFamily, bielikVersion: this.state.bielikVersion } : saved).repo;
        const tracks = {
          law: learnedSummary(this.root, trainingLedger(base, "LAW")),
          routing: learnedSummary(this.root, trainingLedger(base, "ROUTING")),
          mechanics: learnedSummary(this.root, trainingLedger(base, "MECHANICS")),
          staged: learnedSummary(this.root, trainingLedger(base, "LAW_ON_ROUTING"))
        };
        const scope = trainingScope(saved);
        return { learned: scope === "ROUTING_MECHANICS" ? tracks.routing : scope === "LAW_ON_ROUTING" ? tracks.staged : tracks.law, tracks };
      })()
    };
  }

  private saveState(settings?: TrainingSettings): void {
    const runDir = this.state.runDir;
    if (!runDir || !fs.existsSync(runDir)) return;
    const file = path.join(runDir, "state.json");
    let saved: { settings?: TrainingSettings } = {};
    try {
      saved = JSON.parse(fs.readFileSync(file, "utf8")) as { settings?: TrainingSettings };
    } catch {
      saved = {};
    }
    const { log: _log, progress: _progress, resumable: _resumable, learned: _learned, ...state } = this.state;
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ ...state, settings: settings ?? saved.settings, savedAt: new Date().toISOString() }, null, 1));
    fs.renameSync(temporary, file);
  }

  /** The newest run that stopped before DONE (cancelled, failed or cut off with the application). */
  private resumableRun(): NonNullable<TrainingStatus["resumable"]> | null {
    if (!fs.existsSync(this.root)) return null;
    const runs = fs
      .readdirSync(this.root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(this.root, entry.name, "state.json")))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    for (const name of runs.slice(0, 1)) {
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(this.root, name, "state.json"), "utf8")) as TrainingStatus & { savedAt?: string; settings?: TrainingSettings };
        if (saved.phase === "DONE" || !saved.settings) return null;
        return { runDir: path.join(this.root, name), phase: saved.phase, step: saved.step ?? 0, totalSteps: saved.totalSteps ?? 0, savedAt: saved.savedAt ?? "" };
      } catch {
        return null;
      }
    }
    return null;
  }

  running(): boolean {
    return this.child !== null || this.state.phase === "DATASET";
  }

  private prep: PreparationStatus = { running: false, step: null, log: [], error: null, finishedAt: null };
  private prepChild: ChildProcess | null = null;

  preparation(): PreparationStatus {
    return { ...this.prep, log: [...this.prep.log] };
  }

  /** What removing the old runs would free (Settings shows it before the button). */
  oldRuns(): { runs: number; bytes: number } {
    const found = oldRuns(this.root);
    return { runs: found.runs, bytes: found.bytes };
  }

  /** Removes the old runs but the adapters training continues from; not while anything runs. */
  removeOldRuns(): { runs: number; bytes: number } {
    if (this.prep.running || this.running() || this.checking) throw new Error("TRAIN_ALREADY_RUNNING");
    const found = oldRuns(this.root);
    for (const item of found.paths) fs.rmSync(item, { recursive: true, force: true });
    return { runs: found.runs, bytes: found.bytes };
  }

  /** The downloaded base weights (Settings: remove what is no longer needed). */
  weights(): DownloadedWeights[] {
    return downloadedWeights(this.root, this.env);
  }

  /**
   * Removes downloaded weights by their id from the listing (no path from the request). Not while
   * the preparation or a run uses them; an interrupted run that needs them downloads them again.
   */
  removeWeights(id: string): DownloadedWeights[] {
    if (this.prep.running || this.running() || this.checking) throw new Error("TRAIN_ALREADY_RUNNING");
    const item = this.weights().find((entry) => entry.id === id);
    if (!item) throw new Error("TRAIN_WEIGHTS_NOT_FOUND");
    fs.rmSync(item.path, { recursive: true, force: true });
    return this.weights();
  }

  /**
   * Fills in what is missing (user 2026-12-02): the Python packages (torch with CUDA when the card is
   * there), llama.cpp and the weights of Bielik, one step after another in the background.
   */
  async prepare(settings: Pick<TrainingSettings, "baseModelDir" | "llamaCppDir" | "baseFamily" | "bielikVersion">, hfToken: string | null = null): Promise<TrainingCheck> {
    if (this.prep.running || this.running()) throw new Error("TRAIN_ALREADY_RUNNING");
    const check = await checkTraining(settings, this.env, this.root);
    if (!check.python) throw new Error("TRAIN_PYTHON_MISSING");
    const steps = preparationSteps(check);
    this.prep = { running: steps.length > 0, step: null, log: [], error: null, finishedAt: steps.length ? null : new Date().toISOString() };
    this.sweepOwnTemporary();
    // pip's builds and wheels, torch's caches: in tmp-prep, removed when the preparation ends.
    const prepTemp = path.join(this.root, "tmp-prep");
    const env = { ...this.env, ...temporaryEnv(prepTemp), PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", HF_HUB_DISABLE_PROGRESS_BARS: "1", ...(hfToken ? { HF_TOKEN: hfToken } : {}) };
    const runStep = (args: string[]) =>
      new Promise<string | null>((resolve) => {
        this.prep.step = args[0]!;
        const child = spawn(check.python!, [prepareScript(), ...args], { windowsHide: true, env });
        this.prepChild = child;
        let failure: string | null = null;
        let buffer = "";
        const read = (chunk: Buffer) => {
          buffer += chunk.toString("utf8");
          const lines = buffer.split(/[\r\n]+/u);
          buffer = lines.pop() ?? "";
          for (const line of lines.map((item) => item.trim()).filter(Boolean)) {
            const failed = /^BIELIK_PREP:FAILED:(\w+)/u.exec(line)?.[1];
            if (failed) failure = failed;
            // The token typed once is kept (user 2026-12-12: "aby nie wpisywał go za każdym razem").
            if (line === HF_ACCESS_CONFIRMED && hfToken) this.saveHfToken(hfToken);
            this.prep.log = [...this.prep.log, line.slice(0, 300)].slice(-40);
          }
        };
        child.stdout?.on("data", read);
        child.stderr?.on("data", read);
        child.on("error", () => resolve("PREP_FAILED"));
        child.on("close", (code) => {
          this.prepChild = null;
          resolve(code === 0 ? null : failure ?? `PREP_EXIT_${code ?? "SIGNAL"}`);
        });
      });
    void (async () => {
      try {
        for (const step of steps) {
          if (!this.prep.running) return;
          const failure = await runStep(step);
          if (failure) {
            this.prep = { ...this.prep, running: false, error: failure, finishedAt: new Date().toISOString() };
            return;
          }
        }
        this.prep = { ...this.prep, running: false, step: null, finishedAt: new Date().toISOString() };
      } finally {
        removeTemporary(prepTemp);
      }
    })();
    return check;
  }

  /** Saved where huggingface_hub reads it, readable by this user only. */
  private saveHfToken(token: string): void {
    try {
      const file = hfTokenPath(this.env);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, token, { mode: 0o600 });
      fs.chmodSync(file, 0o600);
    } catch {
      // not saved: asked for again next time
    }
  }

  /** Removes the saved token (also the one of `hf auth login`: the same file). */
  forgetHfToken(): boolean {
    if (this.prep.running) throw new Error("TRAIN_ALREADY_RUNNING");
    fs.rmSync(hfTokenPath(this.env), { force: true });
    return hfTokenStored(this.env);
  }

  cancelPreparation(): void {
    this.prep = { ...this.prep, running: false, error: "PREP_CANCELLED", finishedAt: new Date().toISOString() };
    this.prepChild?.kill();
  }

  /** Builds the dataset, then starts the training script; returns at once. */
  async start(settings: TrainingSettings, options: { allowCpu?: boolean } = {}): Promise<void> {
    if (this.running() || this.checking) throw new Error("TRAIN_ALREADY_RUNNING");
    this.checking = true;
    let check: TrainingCheck;
    try {
      check = await checkTraining(settings, this.env, this.root);
    } finally {
      this.checking = false;
    }
    settings = { ...settings, ...check.settings };
    // Without a CUDA card an 11B model would train for weeks: refused unless asked for (tests, a tiny model).
    const blocking = check.problems.filter((problem) => !(options.allowCpu && problem === "TRAIN_NO_GPU"));
    if (blocking.length) throw new Error(blocking[0]!);
    this.sweepOwnTemporary();
    const runDir = path.join(this.root, new Date().toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(runDir, { recursive: true });
    this.state = { phase: "DATASET", startedAt: new Date().toISOString(), step: 0, totalSteps: 0, loss: null, validLoss: null, dataset: null, gguf: null, error: null, log: [], runDir, resumedFrom: null, baseFamily: baseFamily(settings), bielikVersion: bielikVersion(settings), routingCatalog: settings.routingCatalog ?? "FULL", datasetSize: settings.datasetSize ?? "FULL" };
    this.pace = null;
    this.saveState(settings);
    this.launch(check, settings, runDir, false);
  }

  /**
   * Continues the last run that did not finish, in its folder, from the stage it reached: the
   * dataset is kept, training goes on from its last checkpoint, a finished training is not repeated.
   */
  async resume(options: { allowCpu?: boolean } = {}): Promise<void> {
    if (this.running() || this.checking) throw new Error("TRAIN_ALREADY_RUNNING");
    const run = this.resumableRun();
    if (!run) throw new Error("TRAIN_NOTHING_TO_RESUME");
    const saved = JSON.parse(fs.readFileSync(path.join(run.runDir, "state.json"), "utf8")) as TrainingStatus & { settings: TrainingSettings };
    this.checking = true;
    let check: TrainingCheck;
    try {
      check = await checkTraining(saved.settings, this.env, this.root);
    } finally {
      this.checking = false;
    }
    const settings = { ...saved.settings, ...check.settings };
    const blocking = check.problems.filter((problem) => !(options.allowCpu && problem === "TRAIN_NO_GPU"));
    if (blocking.length) throw new Error(blocking[0]!);
    this.state = {
      phase: saved.dataset ? "TRAINING" : "DATASET",
      startedAt: saved.startedAt ?? new Date().toISOString(),
      step: saved.step ?? 0,
      totalSteps: saved.totalSteps ?? 0,
      loss: saved.loss ?? null,
      validLoss: saved.validLoss ?? null,
      dataset: saved.dataset ?? null,
      gguf: null,
      error: null,
      log: [],
      runDir: run.runDir,
      // Where it continues (the script names the checkpoint when it finds one), not "FAILED".
      resumedFrom: resumeLabel(run.phase, saved.dataset),
      continuesFrom: saved.continuesFrom ?? null,
      baseFamily: saved.baseFamily ?? baseFamily(saved.settings),
      bielikVersion: saved.bielikVersion ?? bielikVersion(saved.settings),
      routingCatalog: saved.routingCatalog ?? "FULL",
      datasetSize: saved.datasetSize ?? "FULL"
    };
    this.pace = null;
    this.saveState(settings);
    this.launch(check, settings, run.runDir, true);
  }

  /**
   * The dataset is built and the script started after the request has its answer: building 277 000
   * examples takes minutes, and the panel, waiting for the answer, showed nothing and did not refresh
   * (user 2026-12-12: "Rozpocznij trening nic nie daje"). The panel follows it through the status.
   */
  private launch(check: TrainingCheck, settings: TrainingSettings, runDir: string, resume: boolean): void {
    this.work = this.datasetAndLaunch(check, settings, runDir, resume).catch((error: unknown) => {
      this.state.phase = "FAILED";
      this.state.error = error instanceof Error ? error.message : String(error);
      this.saveState();
    });
  }

  /** Settles once the run's dataset is built and its script started (or it failed): for tests. */
  launched(): Promise<void> {
    return this.work;
  }

  private async datasetAndLaunch(check: TrainingCheck, settings: TrainingSettings, runDir: string, resume: boolean): Promise<void> {
    const manifestFile = path.join(runDir, "dataset", "manifest.json");
    if (!(resume && this.state.dataset && fs.existsSync(manifestFile))) {
      this.state.phase = "DATASET";
      // "Tylko nowe": from the adapter of the last finished run of this track, the examples it has not learned.
      const scope = trainingScope(settings);
      const base = trainingBase(settings).repo;
      const ledger = trainingLedger(base, scope);
      const summary = learnedSummary(this.root, ledger);
      const auto = settings.forgetting !== "OFF";
      const size = settings.datasetSize ?? "FULL";
      const knowledge = settings.lawKnowledge ?? "CORE_RAFT";
      // A staged run grows on the stage-1 adapter (routing and mechanics): without one, nothing to grow on.
      const staged = scope === "LAW_ON_ROUTING";
      const stageOne = staged ? learnedSummary(this.root, trainingLedger(base, "ROUTING_MECHANICS")).adapterDir : null;
      if (staged && (!stageOne || !fs.existsSync(stageOne))) {
        this.state.phase = "FAILED";
        this.state.error = "TRAIN_ROUTING_FIRST";
        this.saveState();
        return;
      }
      const stageStamp = stageOne ? adapterStamp(stageOne) : null;
      let forgot: ForgetReason | null = settings.trainingMode !== "REBUILD" && summary.adapterDir && auto ? forgettingDue(summary, scope, size) : null;
      // The staged adapter grew on an older stage 1: rebuilt on the new one (forgetting on or off: the
      // new routing would otherwise be lost under the old).
      if (!forgot && staged && settings.trainingMode !== "REBUILD" && summary.adapterDir && adapterStageBase(summary.adapterDir) !== stageStamp) forgot = "STAGE_BASE";
      // The routing catalog: a staged run keeps stage 1's (its model is routed with it).
      const catalog = staged ? adapterCatalog(stageOne!) : settings.routingCatalog ?? "FULL";
      this.state.routingCatalog = catalog;
      this.state.stageBase = stageStamp;
      this.state.lawKnowledge = knowledge;
      // An adapter that learned routing with the other skill catalog would route by neither: a rebuild,
      // forgetting on or off (its model would be given a catalog it did not learn).
      const withRoutingCases = scope === "BOTH" || scope === "ROUTING_MECHANICS";
      if (!forgot && settings.trainingMode !== "REBUILD" && summary.adapterDir && withRoutingCases && adapterCatalog(summary.adapterDir) !== catalog) forgot = "CATALOG";
      let continuing = settings.trainingMode !== "REBUILD" && !forgot && Boolean(summary.adapterDir);
      // Acts only (current consolidated texts, amendments after them, repeals): rulings, interpretations
      // and resolutions are not learned, the model reads them from the RAG with their signature and date.
      // The parts of the set this run learns (DATASET_SIZES): the next one, or with an automatic rebuild
      // every part learned so far and the next (a rebuild that kept only the new part would lose the rest).
      const previousParts = summary.adapterDir ? adapterParts(summary.adapterDir) : null;
      const partsFor = (going: boolean) =>
        nextDatasetParts(size, previousParts, going ? "CONTINUE" : summary.adapterDir && settings.trainingMode !== "REBUILD" ? "AUTO_REBUILD" : "FRESH");
      const build = (going: boolean) => buildTrainingDataset({
        ...this.sources(),
        outDir: path.join(runDir, "dataset"),
        scope,
        lawKnowledge: knowledge,
        maxCaseLaw: 0,
        ragUse: settings.ragUse ?? "ALL",
        size,
        parts: partsFor(going).parts,
        shortCatalog: catalog === "SHORT",
        ...(stageOne ? { replayParts: (() => {
          const one = adapterParts(stageOne);
          return one ? { count: one.count, include: one.learned } : null;
        })() } : {}),
        citationCache: path.join(this.root, "citations.sqlite"),
        log: (line) => {
          this.state.log = [...this.state.log, line].slice(-40);
          this.saveState();
        },
        ...(going ? { learned: { fingerprints: learnedFingerprints(this.root, ledger), keys: learnedKeys(this.root, ledger), contents: learnedContents(this.root, ledger) } } : {})
      });
      try {
        this.state.dataset = await build(continuing);
        if (continuing && auto && (scope === "LAW" || scope === "BOTH" || staged) && outdatedDue(this.state.dataset, summary.articles)) {
          forgot = "OUTDATED";
          continuing = false;
          fs.rmSync(path.join(runDir, "dataset"), { recursive: true, force: true });
          this.state.dataset = await build(false);
        }
        // Where the weights start: this track's adapter, else (a staged run) stage 1's, else the base.
        this.state.continuesFrom = continuing ? summary.adapterDir : stageOne;
        this.state.forgot = forgot;
        const chosen = partsFor(continuing);
        this.state.datasetParts = { count: chosen.parts.count, include: chosen.parts.include, learned: chosen.learned };
      } catch (error) {
        this.state.phase = "FAILED";
        this.state.error = error instanceof Error ? error.message : String(error);
        this.saveState();
        return;
      }
    }
    if (this.state.dataset!.incremental && !this.state.dataset!.fresh) {
      // Nothing new since the last run: no training (the replay alone would teach nothing new).
      this.state.phase = "FAILED";
      this.state.error = "TRAIN_NOTHING_NEW";
      this.saveState();
      return;
    }
    if (!this.state.dataset!.train) {
      this.state.phase = "FAILED";
      this.state.error = "TRAIN_DATASET_EMPTY";
      this.saveState();
      return;
    }
    this.state.phase = "TRAINING";
    this.saveState();
    holdGpu(GPU_OWNER);
    const child = spawn(check.python!, [
      trainingScript(),
      "--base", settings.baseModelDir,
      "--data", path.join(runDir, "dataset"),
      "--out", runDir,
      "--llama-cpp", settings.llamaCppDir,
      "--epochs", String(settings.epochs),
      "--lr", String(settings.learningRate),
      "--rank", String(settings.loraRank),
      "--quant", settings.quantization,
      // The router's prompt carries the whole skill catalog (~2 000 tokens) before a long matter.
      // The RAG examples carry ~4 000 characters of passages (~1 500 tokens) before the question.
      "--max-length", trainingScope(settings) !== "LAW" && this.state.dataset!.sources.routing ? "4096" : this.state.dataset!.sources.rag ? "3072" : "2048",
      ...(resume ? ["--resume"] : []),
      ...(this.state.continuesFrom ? ["--init-adapter", this.state.continuesFrom] : [])
      // USE_HUB_KERNELS=NO: transformers 5 with the "kernels" package fetches kernels-community/rotary
      // from the Hub in from_pretrained, which fails offline (Bielik 3.2, 2026-12-11); torch's own is used.
    ], { windowsHide: true, env: { ...this.env, ...temporaryEnv(path.join(runDir, "tmp")), PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", TQDM_DISABLE: "1", HF_HUB_OFFLINE: "1", USE_HUB_KERNELS: "NO" } });
    this.child = child;
    // One buffer per stream: interleaved stdout and stderr chunks would cut each other's lines.
    const reader = () => {
      let buffer = "";
      return (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split(/[\r\n]+/u);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const before = `${this.state.phase}:${this.state.step}`;
          applyTrainingLine(this.state, line);
          if (this.state.phase === "TRAINING" && this.state.step > 0 && (!this.pace || this.state.step < this.pace.step)) {
            this.pace = { step: this.state.step, at: Date.now() };
          }
          if (`${this.state.phase}:${this.state.step}` !== before) this.saveState();
        }
      };
    };
    child.stdout?.on("data", reader());
    child.stderr?.on("data", reader());
    child.on("error", () => releaseGpu(GPU_OWNER));
    child.on("close", async (code) => {
      releaseGpu(GPU_OWNER);
      this.child = null;
      // The run's temporary files (datasets' cache of the set, torch's, the system temp): rebuilt on resume.
      removeTemporary(path.join(runDir, "tmp"));
      if (this.state.phase === "CANCELLED") {
        this.saveState();
        return;
      }
      const gguf = fs.existsSync(runDir) ? fs.readdirSync(runDir).find((name) => name.startsWith("bielik-lex.") && name.endsWith(".gguf")) : undefined;
      if (code === 0 && gguf) {
        const file = path.join(runDir, gguf);
        try {
          this.state.gguf = { path: file, bytes: fs.statSync(file).size, sha256: await sha256File(file) };
          this.state.phase = "DONE";
          // Its examples are learned now; its adapter is where the next "tylko nowe" run starts.
          // A run from the base weights (a rebuild, or the first) replaces what the ledger held.
          // A staged run that started on stage 1's adapter begins its own ledger anew.
          const fresh = !this.state.continuesFrom || (trainingScope(settings) === "LAW_ON_ROUTING" && !this.state.dataset?.incremental);
          recordLearned(this.root, trainingLedger(trainingBase(settings).repo, trainingScope(settings)), runDir, path.join(runDir, "lora"), undefined, fresh);
          // A finished run: the older ones are no longer needed but for the adapters training continues from.
          try {
            const freed = oldRuns(this.root);
            for (const item of freed.paths) fs.rmSync(item, { recursive: true, force: true });
            if (freed.runs) this.state.log = [...this.state.log, `Usunięto stare przebiegi: ${freed.runs}, zwolniono ${(freed.bytes / 1024 ** 3).toFixed(1)} GB.`].slice(-40);
          } catch {
            // a file in use: the next finished run or the button removes it
          }
        } catch (error) {
          this.state.phase = "FAILED";
          this.state.error = error instanceof Error ? error.message : String(error);
        }
      } else if (this.state.phase !== "FAILED") {
        this.state.phase = "FAILED";
        this.state.error = `TRAIN_EXIT_${code ?? "SIGNAL"}`;
      }
      this.saveState();
    });
  }

  cancel(): void {
    if (!this.child) return;
    this.state.phase = "CANCELLED";
    this.child.kill();
    this.child = null;
    this.saveState();
  }

  /**
   * "-ks" in the model id of a run that learned routing on the short catalog: the router gives that model
   * the names alone (model-auto-routing.ts SHORT_CATALOG_MODEL_MARKER, "-lex-ks-").
   */
  private catalogMarker(): string {
    return this.state.routingCatalog === "SHORT" && this.state.dataset?.sources.routing ? "-ks" : "";
  }

  /** The finished run's GGUF as a local model (Ustawienia: zainstaluj lokalnie, np. jako router). */
  trainedModel(): { ggufPath: string; sha256: string; filename: string; id: string; displayName: string; quantization: string } {
    const gguf = this.state.gguf;
    if (this.state.phase !== "DONE" || !gguf) throw new Error("TRAIN_NOTHING_TO_EXPORT");
    const stamp = (this.state.dataset?.sources.newestEliCopy ?? new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    // Two runs on one copy of the law are two models: the run's time tells them apart.
    const run = (this.state.startedAt ?? new Date().toISOString()).slice(11, 19).replace(/:/g, "");
    const quantization = /\.(Q\d_K_M|Q8_0)\.gguf$/u.exec(gguf.path)?.[1] ?? "Q4_K_M";
    const what = this.state.dataset?.sources.routing ? (this.state.dataset.sources.eliArticles ? "prawo i routing" : "routing") : "prawo";
    const base = trainingBase(this.state);
    return {
      ggufPath: gguf.path,
      sha256: gguf.sha256,
      filename: `${base.fileStem}-${stamp}-${run}.${quantization}.gguf`,
      id: `${base.idStem}${this.catalogMarker()}-${stamp}-${run}-${quantization.toLowerCase().replace(/_/g, "")}`,
      displayName: `${base.displayName} (${what}, ${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)} ${run.slice(0, 2)}:${run.slice(2, 4)}) ${quantization}`,
      quantization
    };
  }

  /**
   * Copies the trained GGUF to targetDir with a release-source.json entry for
   * build-model-pack-release (the pack is signed in the release, not here) and the
   * dataset manifest (what the model learned from, and as of when).
   */
  /**
   * The package of what the current base learned (bielik-knowledge.ts): the adapters and ledgers of
   * its tracks and, after a finished run on that base, its GGUF when withModel.
   */
  async exportKnowledge(targetDir: string, withModel: boolean): Promise<{ dir: string; manifest: KnowledgeManifest }> {
    if (this.prep.running || this.running()) throw new Error("TRAIN_ALREADY_RUNNING");
    const base = trainingBase(readTrainingSettings(this.env)).repo;
    const done = this.state.phase === "DONE" && this.state.gguf && trainingBase(this.state).repo === base;
    const model = withModel && done ? (({ ggufPath, sha256, filename, id, displayName, quantization }) => ({ ggufPath, sha256, filename, id, displayName, quantization }))(this.trainedModel()) : null;
    return exportKnowledge({ root: this.root, base, targetDir, model });
  }

  inspectKnowledge(source: string): KnowledgeManifest {
    return inspectKnowledge(source);
  }

  /** A package imported: the next "tylko nowe" run on its base continues from it. */
  async importKnowledge(source: string, replace: boolean): Promise<ImportedKnowledge> {
    if (this.prep.running || this.running()) throw new Error("TRAIN_ALREADY_RUNNING");
    return importKnowledge({ root: this.root, source, replace });
  }

  async export(targetDir: string, publishUrl: string | null): Promise<{ files: string[] }> {
    const gguf = this.state.gguf;
    if (this.state.phase !== "DONE" || !gguf) throw new Error("TRAIN_NOTHING_TO_EXPORT");
    if (!path.isAbsolute(targetDir)) throw new Error("TRAIN_EXPORT_NOT_ABSOLUTE");
    if (publishUrl && !/^https:\/\/[^\s]+\.gguf$/iu.test(publishUrl)) throw new Error("TRAIN_EXPORT_URL_INVALID");
    fs.mkdirSync(targetDir, { recursive: true });
    const stamp = (this.state.dataset?.sources.newestEliCopy ?? new Date().toISOString().slice(0, 10)).replace(/-/g, "");
    const quant = /\.(Q\d_K_M|Q8_0)\.gguf$/u.exec(gguf.path)?.[1] ?? "Q4_K_M";
    const base = trainingBase(this.state);
    const filename = `${base.fileStem}-${stamp}.${quant}.gguf`;
    const target = path.join(targetDir, filename);
    await fs.promises.copyFile(gguf.path, target);
    if ((await sha256File(target)) !== gguf.sha256) {
      fs.rmSync(target, { force: true });
      throw new Error("TRAIN_EXPORT_VERIFY_FAILED");
    }
    const entry = {
      id: `${base.idStem}${this.catalogMarker()}-${stamp}-${quant.toLowerCase().replace(/_/g, "")}`,
      displayName: `${base.displayName} (prawo na ${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}) ${quant}`,
      updateFamily: base.updateFamily,
      sourceModel: base.repo,
      filename,
      ...(publishUrl ? { url: publishUrl } : {}),
      sha256: gguf.sha256,
      quantization: quant,
      nativeContext: base.nativeContext,
      minimumContext: 32_000,
      maximumRuntimeContext: 200_000,
      license: base.license
    };
    const release = path.join(targetDir, "release-source.json");
    fs.writeFileSync(release, JSON.stringify({ models: { localLlm: [entry] } }, null, 2));
    const manifest = path.join(targetDir, "training-dataset.json");
    fs.writeFileSync(manifest, JSON.stringify(this.state.dataset, null, 1));
    return { files: [target, release, manifest] };
  }
}
