/**
 * The law of past years (user, 2027-01-01: "czy jest opcja budowy RAG z aktów uchylonych, aby było całe prawo?",
 * "uchylane akty są przenoszone do bazy historycznej, a zastępowane nowymi przy zmianach"): repealed acts, acts as
 * first published and the consolidated texts replaced since, in one SQLite file next to the copy of the law in force.
 * It never answers a question about the law of today: a text is read or found here only for a given day.
 *
 * Consecutive consolidated texts repeat most of their articles, so a passage is kept once (by its SHA-256) and the
 * texts point at it. What is missing is fetched from ELI when it is asked for; the whole set comes in the background
 * unless it is switched off.
 */
import { unitNumber } from "./collision-clauses.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { brotliCompressSync, brotliDecompressSync, constants, createGunzip, deflateRawSync, inflateRawSync } from "node:zlib";
import { articleWording } from "./core-law-footnotes.js";
import { CODE_NAMES, CoreLawIndex, normalizeForSearch, type CoreActRecord, type CoreLawFetch, splitParagraphs } from "./core-law-index.js";
import { expandQueryStems, searchStems } from "./core-law-search.js";
import { NO_OWN_RULES } from "./eli-catalog.js";
import { fetchEliChanges, sinceWithOverlap, type EliChangedAct } from "./eli-changes.js";
import { userWork } from "./user-work.js";

const API = "https://api.sejm.gov.pl/eli/acts";
const LIST_EVERY_MS = 7 * 24 * 3_600_000;
// Under a day, so that a run started daily a little earlier than the day before still asks.
const CHANGES_EVERY_MS = 20 * 3_600_000;
// What fetchEliChanges reads at most: 20 pages of 500.
const CHANGES_MOST = 10_000;
const META_FRESH_MS = 24 * 3_600_000;
const RETRY_MS = 7 * 24 * 3_600_000;
const FIRST_YEAR = 1918;
/**
 * The ready base (law-history-build.ts), kept with the other data packages and not with the installers (user,
 * 2027-01-01): taken whole when this computer holds next to nothing yet.
 */
export const HISTORY_PACK = "law-history.sqlite.gz";
const PACK_URL = `https://github.com/michaleiatrak-star/Paczki-danych/releases/download/prawo-uchylone/${HISTORY_PACK}`;
const PACK_BELOW = 1_000;
// Most passages are a paragraph long, too short to be packed well alone: they are packed against a dictionary of the
// phrases that recur in the law (half the size), taken once from the first passages and kept in the file.
const DICTIONARY_AFTER = 4_000;
const DICTIONARY_BYTES = 32_000;
// Articles longer than this are kept paragraph by paragraph: an amendment then adds one paragraph, not the article.
const SPLIT_FROM = 900;
const LIST_AT_ONCE = 4;
const SEARCH_POOL = 4_000;
const AMENDMENTS_READ = 40;

export type HistoryMode = "OFF" | "STATUTES" | "ALL";
export const isHistoryMode = (value: unknown): value is HistoryMode => value === "OFF" || value === "STATUTES" || value === "ALL";

type Dated = { eli: string; date: string | null };
type Meta = {
  base: string | null;
  tjs: string[];
  amending: Dated[];
  repealing: Dated[];
  entry: string | null;
  end: string | null;
  rulings?: string[];
  bases?: string[];
  legalStatus: string | null;
};
type ActRow = {
  id: number; eli: string; title: string; type: string; status: string; promulgation: string | null; amending: number; level: number;
  meta: string | null; metaAt: number | null; state: string | null; validFrom: string | null; validTo: string | null;
};
type Extra = Pick<CoreActRecord, "footnotes" | "articleNotes" | "markedArticles" | "articleAnchors" | "paragraphUnits" | "extractionCheck">;

export type HistoricalRecord = Extra & {
  eli: string; title: string; type: string | null; status: string | null; promulgation: string | null; textSource: string;
  sourceUrl: string; fetchedAt: string; articleOrder: string[]; articles: Record<string, string>;
};
/** What applied on a day: the text to read and what changed it between its publication and that day. */
export type HistoricalVersion = {
  state: "IN_FORCE" | "NOT_YET" | "REPEALED";
  base: string;
  text: string;
  date: string;
  end: string | null;
  entry: string | null;
  /** The day the text's wording was set; later amendments are not in it. */
  textAsOf: string | null;
  amendmentsSince: Array<Dated & { title: string | null }>;
  laterAmendments: number;
  repealedBy: Array<Dated & { title: string | null }>;
  /** Rulings of the Constitutional Tribunal published between the text and the day: no amendment, yet a provision can lose force by one. */
  rulingsSince: Array<{ eli: string; title: string | null; published: string | null }>;
  /** Of a regulation: the acts it was issued under, when none of them applied on the day (ELI goes on calling it in force). */
  basisRepealed: Array<Dated & { title: string | null }>;
};
export type HistoricalHit = { eli: string; title: string; article: string; validFrom: string | null; validTo: string | null; score: number; text: string };
export type HistoryStatus = {
  mode: HistoryMode; listed: number; statutes: { wanted: number; held: number }; regulations: { wanted: number; held: number };
  scans: number; failed: number; bytes: number; listedAt: string | null; running: boolean;
};

const day = (value: unknown): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/u.test(value) ? value.slice(0, 10) : null);
const ENDED = /uchyl|nieobowi|wyga[sś]/iu;

/**
 * The order of the download; 0: not wanted. A consolidated text replaced since comes first, then statutes and decrees
 * with their own content, then the acts that only change others, one-off acts and those ELI gives no status, and at the
 * end the regulations.
 */
export function historyLevel(act: { title: string; type: string; status: string; year: number }): number {
  const current = act.status === "obowiązujący" || act.status === "akt indywidualny";
  if (act.type === "Obwieszczenie") return /jednolit/iu.test(act.title) && !current ? 1 : 0;
  // Until 1939 the President's regulations had the force of a statute (the Commercial Code of 1934).
  const statute = act.type === "Ustawa" || act.type === "Dekret" || act.type === "Rozporządzenie z mocą ustawy" || (act.type === "Rozporządzenie" && act.year < 1940 && /^Rozporządzenie Prezydenta/iu.test(act.title));
  if (!statute && act.type !== "Rozporządzenie") return 0;
  if (current) return 0;
  const changing = NO_OWN_RULES.test(act.title);
  if (!statute) return !changing && ENDED.test(act.status) ? 5 : 0;
  if (changing) return 3;
  return ENDED.test(act.status) || act.status === "akt posiada tekst jednolity" ? 2 : 4;
}

/** An article as the passages it is kept in; joined they are the article again. */
export function passages(text: string): string[] {
  if (text.length < SPLIT_FROM) return [text];
  const parts = text.split(/(?=\n[ \t]*(?:§\s*\d+[a-z]{0,3}|\d+[a-z]{0,3})\.\s)/u);
  return parts.length ? parts : [text];
}

/** The phrases of four words that recur most, the most frequent at the end (the cheapest place to point at). */
export function phraseDictionary(texts: string[]): Buffer {
  const counts = new Map<string, number>();
  for (const text of texts) for (const phrase of new Set(text.match(/\S+\s+\S+\s+\S+\s+\S+/gu) ?? [])) counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
  const top = [...counts].filter(([, count]) => count > 2).sort((a, b) => b[1] * b[0].length - a[1] * a[0].length).slice(0, 1_400).map(([phrase]) => phrase);
  return Buffer.from(top.reverse().join("\n")).subarray(-DICTIONARY_BYTES);
}

/** Dates and links of an act from its ELI record. */
export function actMeta(raw: Record<string, unknown>): Meta {
  const links = (raw.references ?? {}) as Record<string, unknown>;
  const list = (name: RegExp): Dated[] =>
    Object.entries(links).filter(([key]) => name.test(key)).flatMap(([, items]) => (Array.isArray(items) ? items : [])).flatMap((item: { id?: string; date?: string; act?: { ELI?: string } }) => {
      const eli = item?.id ?? item?.act?.ELI;
      return eli ? [{ eli, date: day(item.date) }] : [];
    });
  const repealing = list(/^Akty uchylające$/iu);
  return {
    base: list(/jednolit\S* dla/iu)[0]?.eli ?? null,
    tjs: list(/^Inf\. o tekście jednolitym$/iu).map((item) => item.eli),
    amending: list(/^Akty zmieniające$/iu),
    repealing,
    entry: day(raw.entryIntoForce) ?? day(raw.validFrom),
    end: day(raw.repealDate) ?? day(raw.expirationDate) ?? (ENDED.test(String(raw.status ?? "")) ? repealing.map((item) => item.date).filter((date): date is string => Boolean(date)).sort()[0] ?? null : null),
    legalStatus: day(raw.legalStatusDate),
    rulings: list(/^Orzeczenie TK$/iu).map((item) => item.eli),
    bases: list(/^Podstawa prawna$/iu).map((item) => item.eli)
  };
}

const RULINGS_READ = 12;
const order = (eli: string): number => {
  const match = /\/(\d{4})\/(\d+)$/u.exec(eli);
  return match ? Number(match[1]) * 1_000_000 + Number(match[2]) : 0;
};

/** "Art. 515¹a" as amending acts write it: 515¹a, 515[1]a, 515[1a]. */
function numberPattern(article: string): string {
  const [, base = article, raised = "", letters = ""] = /^(.*?)([¹²³⁴⁵⁶⁷⁸⁹⁰]+)(.*)$/u.exec(article) ?? [];
  const safe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  if (!raised) return safe(article);
  const plain = [...raised].map((digit) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit)).join("");
  return `${safe(base)}(?:${raised}${safe(letters)}|\\[${plain}\\]${safe(letters)}|\\[${plain}${safe(letters)}\\])`;
}

const OPENS_WORDING = /(?:brzmieni\p{L}*\s*:|„)\s*$/u;
const NAMES_ACT = /^\s*(?:W|We)\s+(?:ustawie|dekrecie|rozporządzeniu|kodeksie|przepisach|prawie)(?!\p{L})/iu;
// "Art. 8. W ustawie z dnia …" in the middle of a piece: an article of the amending act the split by numbers missed.
const NEXT_ACT = /(?:(?:^|\n)[ \t]*Art\.\s*(\d+)\.\s*|\n\s*)(?=W\s+(?:ustawie|dekrecie|rozporządzeniu)\s+z\s+dnia)/gu;
const QUOTED = "\u0001";

/** The text with quoted wordings blanked, so that what is left are the instructions. A quotation that never closes blanks nothing. */
function instructions(text: string): string {
  let depth = 0;
  let orders = "";
  for (const char of text) {
    if (char === "„") depth += 1;
    orders += depth > 0 ? QUOTED.repeat(char.length) : char;
    if ((char === "”" || char === "“") && depth > 0) depth -= 1;
  }
  return depth > 0 ? text : orders;
}

/**
 * The amending act by the acts it changes. A new wording quoted in one of its articles ("art. 78a w brzmieniu: „Art. 78a.
 * …”; 2) w art. 263 …") was split off as an article by itself together with the points after it: here it is back.
 */
function amendingArticles(record: Pick<HistoricalRecord, "articleOrder" | "articles">): Array<{ article: string; text: string; orders: string }> {
  const blocks: Array<{ article: string; text: string }> = [];
  let last = 0;
  for (const id of record.articleOrder) {
    const text = record.articles[id] ?? "";
    // Without the amending act's own number: its "Art. 1." is no article of the amended one.
    const own = text.replace(/^\s*(?:Art\.?\s*[\d\p{L}]+\.?|§\s*\d+\p{L}*\.?)/u, "");
    const number = Number(/^§?\s*(\d+)$/u.exec(id)?.[1] ?? Number.NaN);
    const before = blocks.at(-1);
    const opened = before ? OPENS_WORDING.test(before.text) : false;
    if (before && !(Number.isFinite(number) && NAMES_ACT.test(own)) && (opened || number !== last + 1)) {
      before.text += `${opened && !/„\s*$/u.test(before.text) ? "„" : ""}\n${text}`;
    } else {
      blocks.push({ article: id, text: own });
      last = Number.isFinite(number) ? number : last;
    }
  }
  return blocks.flatMap((block) => {
    const starts = [...block.text.matchAll(NEXT_ACT)].map((found) => ({ at: found.index, from: found.index + found[0].length, article: found[1] ?? block.article }));
    const pieces = [{ at: 0, from: 0, article: block.article }, ...starts];
    return pieces.map((piece, index) => {
      const text = block.text.slice(piece.from, pieces[index + 1]?.at);
      return { article: piece.article, text, orders: instructions(text) };
    }).filter((piece) => piece.text.trim());
  });
}

const MARK = "[IVXLC\\d]+\\p{L}{0,3}(?![\\p{L}\\d])";
// "uchyla się rozdział IIb", "rozdział 3 otrzymuje brzmienie", "użyte w ustawie wyrazy … zastępuje się": no article is named.
const WIDER = new RegExp(`(?:uchyla|skreśla)\\s+się\\s+(?:oznaczeni\\p{L}*\\s+)?(?:księg|tytuł|dział|rozdział|oddział)\\p{L}*\\s+${MARK}|(?<!\\p{L})(?:księga|tytuł|dział|rozdział|oddział)\\s+${MARK}[^;:]{0,80}?(?:otrzymuje\\s+brzmienie|uchyla\\s+się|skreśla\\s+się)|(?:użyt\\p{L}+\\s+w\\s+(?:całej\\s+|niniejszej\\s+)?(?:ustawie|dekrecie|kodeksie)|w\\s+całej\\s+ustawie)[^;:]{0,300}?zastępuje`, "iu");

/** The final provision of an act when it gives some of its provisions a day of their own; null: one day for all, or none found. */
export function entryProvision(record: Pick<HistoricalRecord, "articleOrder" | "articles">): string | null {
  for (const id of [...record.articleOrder].reverse()) {
    const text = (record.articles[id] ?? "").replace(/\s+/gu, " ");
    const at = text.search(/(?:Ustawa|Dekret|Rozporządzenie|Kodeks)\s+(?:niniejsz\p{L}+\s+)?wchodzi\s+w\s+życie/u);
    if (at >= 0) return /wyjątkiem|,\s*(?:a|przy\s+czym|zaś)\s/u.test(text.slice(at)) ? text.slice(at, at + 1_500).trim() : null;
  }
  return null;
}

const UNIT_RANGE = /(?:[Aa]rt\.?|§)\s*(?:\d+\p{L}*\s*(?:,|i|oraz)\s*)*(\d+)\p{L}*\s*[-–—]\s*(\d+)/gu;
function mentionOf(article: string): RegExp {
  const paragraph = article.startsWith("§");
  return new RegExp(`(?<!po\\s{1,3})${paragraph ? "§\\s*" : "[Aa]rt\\.?\\s*(?:[\\d\\p{L}¹²³⁴⁵⁶⁷⁸⁹⁰\\[\\]]+(?:\\s*[,i]|\\s+oraz)\\s*(?:art\\.\\s*)?){0,12}"}${numberPattern(article.replace(/^§\s*/u, ""))}(?![\\d\\p{L}¹²³⁴⁵⁶⁷⁸⁹⁰\\[])`, "u");
}
/** Whether a final provision names the article among those with a day of their own ("z wyjątkiem art. 28", "art. 5–9"). */
export function namesUnit(text: string, article: string): boolean {
  const plain = Number(/^§?\s*(\d+)/u.exec(article)?.[1] ?? Number.NaN);
  return mentionOf(article).test(text) || [...text.matchAll(UNIT_RANGE)].some((found) => Number(found[1]) <= plain && plain <= Number(found[2]));
}
/** "wider": the instruction names a chapter, a division or the whole act, not the article. */
export type Place = { article: string; excerpt: string; wider?: true; unit?: [string, string] };
const UNIT_KINDS: Array<[RegExp, string]> = [[/^ks/iu, "księga"], [/^tyt/iu, "tytuł"], [/^dzia/iu, "dział"], [/^roz/iu, "rozdział"], [/^odd/iu, "oddział"]];

/** The places of an amending act where it changes the given article of the given act, or a whole unit the article may lie in. */
export function placesChanging(record: Pick<HistoricalRecord, "articleOrder" | "articles">, act: { elis: string[]; name: string }, article: string): Place[] {
  const mention = mentionOf(article);
  const plain = Number(/^§?\s*(\d+)/u.exec(article)?.[1] ?? Number.NaN);
  // The act by its name or by a place in the journal ("Dz. U. Nr 88, poz. 553", "Dz. U. z 2016 r. poz. 1137").
  const positions = act.elis.map((eli) => `poz\\.\\s*${order(eli) % 1_000_000}(?!\\d)`).join("|");
  const byNumber = positions ? new RegExp(positions, "u") : null;
  const name = normalizeForSearch(act.name).replace(/\s+/gu, " ").trim();
  return amendingArticles(record).flatMap(({ article: id, text, orders }) => {
    const heading = text.slice(0, 1_500);
    const named = (byNumber?.test(NAMES_ACT.test(text) ? heading : text) ?? false) || (name.length > 5 && normalizeForSearch(heading).replace(/\s+/gu, " ").includes(name));
    if (!named) return [];
    let at = orders.search(mention);
    if (at < 0 && Number.isFinite(plain)) at = [...orders.matchAll(UNIT_RANGE)].find((found) => Number(found[1]) <= plain && plain <= Number(found[2]))?.index ?? -1;
    if (at >= 0) return [{ article: id, excerpt: text.slice(Math.max(0, at - 60), at + 900).trim() }];
    const wider = [...orders.matchAll(new RegExp(WIDER.source, "giu"))].slice(0, 3);
    return wider.map((found) => {
      const [, kind, number] = /(?<!\p{L})((?:księg|tytuł|dział|rozdział|oddział)\p{L}*)\s+([IVXLC\d]+\p{L}{0,3})/iu.exec(found[0]) ?? [];
      const unit = kind && number ? ([UNIT_KINDS.find(([name]) => name.test(kind))![1], unitNumber(number)] as [string, string]) : undefined;
      return { article: id, excerpt: text.slice(Math.max(0, found.index - 60), found.index + 300).trim(), wider: true as const, ...(unit ? { unit } : {}) };
    });
  });
}

/** The act's name without "Ustawa z dnia …" or "Obwieszczenie … jednolitego tekstu ustawy". */
export function actName(title: string): string {
  return title
    .replace(/^.*?jednolitego\s+tekstu\s+(?:ustawy|dekretu|rozporządzenia)?\s*/iu, "")
    .replace(/^\p{L}+(?:\s+\p{L}+){0,4}\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.?\s*/iu, "")
    .replace(/^[\s\-–—]+|[\s.]+$/gu, "");
}

/** An act in a package: its text and ELI's dates and links. */
type PackedAct = HistoricalRecord & { meta: string | null; metaAt: number | null; validFrom: string | null; validTo: string | null };

/** How many acts with text a file of this base holds; 0 when it is not one or is damaged. */
function sound(file: string): number {
  let base: DatabaseSync | null = null;
  try {
    base = new DatabaseSync(file, { readOnly: true });
    if ((base.prepare("PRAGMA quick_check").get() as { quick_check?: string }).quick_check !== "ok") return 0;
    return (base.prepare("SELECT count(*) AS n FROM act JOIN unit ON unit.act=act.id AND unit.pos=1 WHERE act.state='TEXT'").get() as { n: number }).n;
  } catch {
    return 0;
  } finally {
    base?.close();
    // Left behind by opening a file for reading only.
    for (const end of ["-wal", "-shm"]) fs.rmSync(file + end, { force: true });
  }
}

export class LawHistory {
  private db: DatabaseSync;
  private readonly reader: CoreLawIndex;
  private readonly running = new Map<string, Promise<boolean>>();
  private readonly answers = new Map<string, Record<string, unknown>>();
  private listing: Promise<void> | null = null;
  private dictionary: Buffer | null = null;
  private stopped = true;
  // A switch off and on starts a new round; the one still waiting for ELI ends by itself.
  private round = 0;
  private timer: NodeJS.Timeout | null = null;
  /** Since the start: records ELI named as changed, and acts held whose dates or links those changed. */
  asked = 0;
  changed = 0;

  constructor(
    readonly directory: string,
    private readonly fetcher: CoreLawFetch = globalThis.fetch.bind(globalThis),
    private readonly now: () => number = () => Date.now(),
    private readonly gapMs = 750
  ) {
    fs.mkdirSync(directory, { recursive: true });
    this.db = this.opened(this.file);
    this.takeDictionary();
    // The same reading rules as for the law in force (columns, footnotes, annexes), without its list and its folder.
    this.reader = new CoreLawIndex(directory, ((url: string, init?: RequestInit) => this.ask(url, init)) as CoreLawFetch, undefined, now, 0, null);
  }

  private opened(file: string): DatabaseSync {
    const db = new DatabaseSync(file);
    db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS act(id INTEGER PRIMARY KEY, eli TEXT UNIQUE, title TEXT, type TEXT, status TEXT, promulgation TEXT, amending INTEGER,
        level INTEGER, meta TEXT, metaAt INTEGER, state TEXT, error TEXT, triedAt INTEGER, validFrom TEXT, validTo TEXT, textSource TEXT, sourceUrl TEXT, fetchedAt TEXT, extra BLOB);
      CREATE INDEX IF NOT EXISTS act_next ON act(level, state);
      CREATE TABLE IF NOT EXISTS passage(id INTEGER PRIMARY KEY, hash BLOB UNIQUE, packed INTEGER, body BLOB);
      CREATE TABLE IF NOT EXISTS unit(act INTEGER, pos INTEGER, article TEXT, passage INTEGER, PRIMARY KEY(act, pos)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS unit_passage ON unit(passage);
      CREATE VIRTUAL TABLE IF NOT EXISTS passage_fts USING fts5(stems, content='', contentless_delete=1);
    `);
    return db;
  }
  private takeDictionary(): void {
    const held = this.setting("dictionary");
    this.dictionary = held ? Buffer.from(held, "base64") : null;
  }

  get file(): string {
    return path.join(this.directory, "law-history.sqlite");
  }

  /** ELI's record of an act is asked for by the reader anyway: its dates and links are taken from that answer. */
  private async ask(url: string, init?: RequestInit): Promise<Response> {
    const reply = (await this.fetcher(url, init as never)) as Response;
    const eli = /\/acts\/(DU\/\d{4}\/\d+)$/u.exec(url)?.[1];
    if (!eli || !reply.ok) return reply;
    const body = await reply.text();
    try {
      if (this.answers.size > 50) this.answers.clear();
      this.answers.set(eli, JSON.parse(body) as Record<string, unknown>);
    } catch {
      // The reader reports the answer itself.
    }
    return new Response(body, { status: reply.status, headers: { "content-type": "application/json" } });
  }

  private one<T>(sql: string, ...values: Array<string | number | null>): T | undefined {
    return this.db.prepare(sql).get(...values) as T | undefined;
  }
  private all<T>(sql: string, ...values: Array<string | number | null>): T[] {
    return this.db.prepare(sql).all(...values) as T[];
  }
  private transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private setting(key: string): string | null {
    return this.one<{ value: string }>("SELECT value FROM meta WHERE key=?", key)?.value ?? null;
  }
  private set(key: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO meta VALUES (?,?)").run(key, value);
  }

  mode(): HistoryMode {
    const value = this.setting("mode");
    return isHistoryMode(value) ? value : "STATUTES";
  }
  setMode(mode: HistoryMode): void {
    this.set("mode", mode);
    this.stop();
    this.start();
  }

  act(eli: string): ActRow | null {
    return this.one<ActRow>("SELECT * FROM act WHERE eli=?", eli) ?? null;
  }
  holds(eli: string): boolean {
    return this.act(eli)?.state === "TEXT";
  }

  // ---- the list of every act of the Journal of Laws ----

  /** Titles, kinds and dates of all acts since 1918, one request a year; once a week. Daily only what ELI changed. */
  refreshListing(force = false): Promise<void> {
    const at = Date.parse(this.setting("listedAt") ?? "") || 0;
    const seen = Math.max(at, Date.parse(this.setting("changesAt") ?? "") || 0);
    const full = force || this.now() - at >= LIST_EVERY_MS;
    if (!full && this.now() - seen < CHANGES_EVERY_MS) return Promise.resolve();
    return (this.listing ??= (async () => {
      // The list does not carry the links between acts: the day an act ended or was replaced comes with the changes.
      // Without any earlier list there is nothing to change yet.
      const whole = !at || (await this.readChanges(new Date(seen).toISOString()));
      if (full || !whole) await this.readListing();
    })().finally(() => (this.listing = null)));
  }

  private changesFailedAt = 0;
  /** For a question or the reading in the background: a list held already is used at once, and ELI being out does not stop the work. */
  private async listingAtHand(wait: boolean): Promise<void> {
    if (!this.setting("listedAt")) return this.refreshListing();
    if (this.now() - this.changesFailedAt < 3_600_000) return;
    const refreshed = this.refreshListing().catch(() => { this.changesFailedAt = this.now(); });
    if (wait) await refreshed;
  }

  /**
   * ELI's records changed since the given moment: an act repealed or replaced since then gets its new status (and so its
   * place among the texts to read), and the texts held already the day until which they applied. False: more changes
   * than ELI gives this way, the whole listing is due.
   */
  private async readChanges(since: string): Promise<boolean> {
    const started = new Date(this.now()).toISOString();
    const all = await fetchEliChanges(sinceWithOverlap(since.slice(0, 19)), this.fetcher, 60_000);
    const changed = all.filter((item) => /^DU\/\d{4}\/\d+$/u.test(item.ELI)) as Array<EliChangedAct & Record<string, unknown>>;
    this.asked += changed.length;
    const own = new Set(changed.map((item) => item.ELI));
    const touched = new Set<string>();
    this.transaction(() => {
      for (const item of changed) {
        this.putListed(item.ELI, item);
        const row = this.act(item.ELI)!;
        if (row.meta && row.meta !== JSON.stringify(actMeta(item))) {
          this.answers.set(item.ELI, item);
          this.putMeta(item.ELI);
          this.changed += 1;
        }
        for (const ref of ["Tekst jednolity dla aktu", "Akty uchylone", "Akty uznane za uchylone", "Akty zmienione"].flatMap((name) => item.references?.[name] ?? []))
          if (ref.id && !own.has(ref.id) && this.act(ref.id)?.meta) touched.add(ref.id);
      }
    });
    // An act named by a changed one whose own record was not on the list.
    for (const eli of touched) {
      const before = this.act(eli)!.meta;
      const reply = await this.ask(`${API}/${eli}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (!reply.ok) throw new Error(`ELI_HTTP_${reply.status}`);
      this.putMeta(eli);
      if (this.act(eli)!.meta !== before) this.changed += 1;
    }
    this.names = null;
    this.set("changesAt", started);
    return all.length < CHANGES_MOST;
  }

  private putListed(eli: string, item: Record<string, unknown>): void {
    const act = { title: String(item.title ?? ""), type: String(item.type ?? ""), status: String(item.status ?? ""), year: Math.floor(order(eli) / 1_000_000) };
    this.db.prepare(`INSERT INTO act(eli, title, type, status, promulgation, amending, level) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(eli) DO UPDATE SET title=excluded.title, type=excluded.type, status=excluded.status, promulgation=coalesce(excluded.promulgation, act.promulgation), amending=excluded.amending, level=excluded.level`)
      .run(eli, act.title, act.type, act.status, day(item.promulgation) ?? day(item.announcementDate), NO_OWN_RULES.test(act.title) ? 1 : 0, historyLevel(act));
  }

  private async readListing(): Promise<void> {
    const last = new Date(this.now()).getUTCFullYear();
    const years = Array.from({ length: last - FIRST_YEAR + 1 }, (_, index) => last - index);
    for (let at = 0; at < years.length; at += LIST_AT_ONCE) {
      const group = years.slice(at, at + LIST_AT_ONCE);
      const lists = await Promise.all(group.map(async (year) => {
        const reply = (await this.fetcher(`${API}/DU/${year}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(60_000) } as never)) as Response;
        // No journal that year (1940-1943 in part).
        if (reply.status === 404) return [];
        if (!reply.ok) throw new Error(`ELI_HTTP_${reply.status}`);
        return ((await reply.json()) as { items?: Array<Record<string, unknown>> }).items ?? [];
      }));
      this.transaction(() => lists.forEach((items) => items.forEach((item) => this.putListed(String(item.ELI), item))));
    }
    // Acts read before the list: the days of their consolidated texts are known only now.
    for (const row of this.all<{ eli: string; meta: string }>("SELECT eli, meta FROM act WHERE meta IS NOT NULL")) this.family(row.eli, JSON.parse(row.meta) as Meta);
    this.set("listedAt", new Date(this.now()).toISOString());
  }

  // ---- texts ----

  /** The act's dates and links; asked again after a day when the act is still in force. */
  private async meta(eli: string): Promise<Meta | null> {
    const row = this.act(eli);
    const held = row?.meta ? (JSON.parse(row.meta) as Meta) : null;
    if (held?.rulings && (ENDED.test(row!.status) || this.now() - (row!.metaAt ?? 0) < META_FRESH_MS)) return held;
    try {
      const reply = await this.ask(`${API}/${eli}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (!reply.ok) throw new Error(`ELI_HTTP_${reply.status}`);
      return this.putMeta(eli);
    } catch (error) {
      if (held) return held;
      throw error;
    }
  }

  private async withFamily(eli: string): Promise<void> {
    const meta = await this.meta(eli);
    if (meta?.base) await this.meta(meta.base);
  }

  private putMeta(eli: string): Meta | null {
    const raw = this.answers.get(eli);
    if (!raw) return null;
    this.answers.delete(eli);
    const meta = actMeta(raw);
    const title = String(raw.title ?? eli);
    this.db.prepare(`INSERT INTO act(eli, title, type, status, promulgation, amending, level, meta, metaAt) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(eli) DO UPDATE SET meta=excluded.meta, metaAt=excluded.metaAt, status=excluded.status, promulgation=coalesce(excluded.promulgation, act.promulgation)`)
      .run(eli, title, String(raw.type ?? ""), String(raw.status ?? ""), day(raw.promulgation) ?? day(raw.announcementDate), NO_OWN_RULES.test(title) ? 1 : 0,
        historyLevel({ title, type: String(raw.type ?? ""), status: String(raw.status ?? ""), year: Math.floor(order(eli) / 1_000_000) }), JSON.stringify(meta), this.now());
    this.family(eli, meta);
    return meta;
  }

  /** From when to when each text of one act was the one to read. */
  private family(eli: string, meta: Meta): void {
    const set = this.db.prepare("UPDATE act SET validFrom=?, validTo=? WHERE eli=?");
    if (meta.base) {
      // A consolidated text alone: its act's record gives the day it was replaced.
      if (!this.act(eli)?.validFrom) set.run(this.act(eli)?.promulgation ?? null, null, eli);
      return;
    }
    const texts = meta.tjs.map((tj) => ({ eli: tj, from: this.act(tj)?.promulgation ?? null })).filter((item) => item.from).sort((a, b) => order(a.eli) - order(b.eli));
    const until = (next: string | null | undefined) => (next && meta.end ? (next < meta.end ? next : meta.end) : next ?? meta.end);
    set.run(meta.entry ?? this.act(eli)?.promulgation ?? null, until(texts[0]?.from), eli);
    texts.forEach((item, index) => set.run(item.from, until(texts[index + 1]?.from), item.eli));
  }

  /** Keeps a text read already: one the copy of the law in force replaces or an act repealed there. */
  keep(record: CoreActRecord): void {
    if (!record.articleOrder.length && !record.text.trim()) return;
    if (!this.act(record.eli))
      this.db.prepare("INSERT INTO act(eli, title, type, status, promulgation, amending, level) VALUES (?,?,?,?,?,?,?)")
        .run(record.eli, record.title, record.type ?? "", record.status ?? "", day(record.promulgation), NO_OWN_RULES.test(record.title) ? 1 : 0, historyLevel({ title: record.title, type: record.type ?? "", status: record.status ?? "", year: Math.floor(order(record.eli) / 1_000_000) }));
    this.put(record);
  }

  private put(record: CoreActRecord): void {
    const row = this.act(record.eli)!;
    // An act without articles (an old regulation, a table): its whole text, in parts of a page.
    const articles: Array<[string, string]> = record.articleOrder.length
      ? record.articleOrder.map((id) => [id, record.articles[id] ?? ""])
      : (record.text.match(/[\s\S]{1,2400}(?:\n|$)|[\s\S]{1,2400}/gu) ?? []).map((text, index) => [`część ${index + 1}`, text]);
    const extra: Extra = {
      ...(record.footnotes ? { footnotes: record.footnotes } : {}), ...(record.articleNotes ? { articleNotes: record.articleNotes } : {}),
      ...(record.markedArticles ? { markedArticles: record.markedArticles } : {}), ...(record.articleAnchors ? { articleAnchors: record.articleAnchors } : {}),
      ...(record.paragraphUnits ? { paragraphUnits: true } : {}), ...(record.extractionCheck ? { extractionCheck: record.extractionCheck } : {})
    };
    this.makeDictionary();
    this.transaction(() => {
      this.dropText(row.id);
      const find = this.db.prepare("SELECT id FROM passage WHERE hash=?");
      const add = this.db.prepare("INSERT INTO passage(hash, packed, body) VALUES (?,?,?)");
      const index = this.db.prepare("INSERT INTO passage_fts(rowid, stems) VALUES (?,?)");
      const unit = this.db.prepare("INSERT INTO unit(act, pos, article, passage) VALUES (?,?,?,?)");
      let pos = 0;
      for (const [id, text] of articles) for (const part of passages(text)) {
        const hash = createHash("sha256").update(part).digest().subarray(0, 16);
        let passage = (find.get(hash) as { id: number } | undefined)?.id;
        if (passage === undefined) {
          const [packed, body] = this.pack(part);
          passage = Number(add.run(hash, packed, body).lastInsertRowid);
          index.run(passage, searchStems(part).join(" "));
        }
        unit.run(row.id, (pos += 1), id, passage);
      }
      this.db.prepare("UPDATE act SET state='TEXT', error=NULL, triedAt=?, textSource=?, sourceUrl=?, fetchedAt=?, extra=? WHERE id=?")
        .run(this.now(), record.textSource, record.sourceUrl, record.fetchedAt, Object.keys(extra).length ? brotliCompressSync(JSON.stringify(extra), { params: { [constants.BROTLI_PARAM_QUALITY]: 7 } }) : null, row.id);
    });
  }

  private dropText(act: number): void {
    const held = this.all<{ passage: number }>("SELECT DISTINCT passage FROM unit WHERE act=?", act);
    if (!held.length) return;
    this.db.prepare("DELETE FROM unit WHERE act=?").run(act);
    for (const { passage } of held) {
      if (this.one("SELECT 1 FROM unit WHERE passage=? LIMIT 1", passage)) continue;
      this.db.prepare("DELETE FROM passage_fts WHERE rowid=?").run(passage);
      this.db.prepare("DELETE FROM passage WHERE id=?").run(passage);
    }
  }

  /** The text of an act, read from ELI unless held. False: ELI gives no text that can be read. */
  ensure(eli: string): Promise<boolean> {
    if (this.holds(eli)) return Promise.resolve(true);
    const running = this.running.get(eli) ?? this.fetch(eli).finally(() => this.running.delete(eli));
    this.running.set(eli, running);
    return running;
  }

  private async fetch(eli: string): Promise<boolean> {
    try {
      const record = await this.reader.readAct(eli);
      const meta = this.putMeta(eli);
      this.keep(record);
      if (!this.holds(eli)) throw new Error("ELI_BEZ_TEKSTU");
      if (meta?.base && !this.act(meta.base)?.meta) await this.meta(meta.base).catch(() => null);
      return true;
    } catch (error) {
      this.putMeta(eli);
      const message = error instanceof Error ? error.message : String(error);
      const scan = /skan/iu.test(message);
      this.db.prepare("UPDATE act SET state=?, error=?, triedAt=? WHERE eli=?").run(scan ? "SCAN" : "FAILED", message.slice(0, 200), this.now(), eli);
      if (!scan && /fetch failed|HTTP_[45]|timeout|aborted|ECONN|socket/iu.test(message)) throw error;
      return false;
    }
  }

  record(eli: string): HistoricalRecord | null {
    const row = this.one<ActRow & { textSource: string; sourceUrl: string; fetchedAt: string; extra: Uint8Array | null }>("SELECT * FROM act WHERE eli=? AND state='TEXT'", eli);
    if (!row) return null;
    const head = () => ({ eli: row.eli, title: row.title, type: row.type, status: row.status, promulgation: row.promulgation, textSource: row.textSource, sourceUrl: row.sourceUrl, fetchedAt: row.fetchedAt });
    const articleOrder: string[] = [];
    const articles: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const { article, packed, body } of this.all<{ article: string; packed: number; body: Uint8Array }>("SELECT unit.article, passage.packed, passage.body FROM unit JOIN passage ON passage.id=unit.passage WHERE unit.act=? ORDER BY unit.pos", row.id)) {
      if (articles[article] === undefined) articleOrder.push(article);
      articles[article] = (articles[article] ?? "") + this.text(packed, body);
    }
    const extra = row.extra ? (JSON.parse(brotliDecompressSync(row.extra).toString("utf8")) as Extra) : {};
    // A regulation is kept as the parts of its text; its paragraphs are its units for reading, as in the copy of the law in force.
    if (articleOrder[0] === "część 1" && /^(?:Rozporządzenie|Zarządzenie|Uchwała|Obwieszczenie)/iu.test(row.type)) {
      const paragraphs = splitParagraphs(articleOrder.map((id) => articles[id]).join(""));
      if (paragraphs.order.length) {
        articleOrder.splice(0, articleOrder.length, ...paragraphs.order);
        return { ...head(), ...extra, paragraphUnits: true, articleOrder, articles: paragraphs.articles };
      }
    }
    return { ...head(), ...extra, articleOrder, articles };
  }
  // packed: 0 plain, 1 packed alone, 2 packed against the dictionary.
  private text(packed: number, body: Uint8Array): string {
    if (!packed) return Buffer.from(body).toString("utf8");
    return inflateRawSync(body, packed === 2 ? { dictionary: this.dictionary! } : {}).toString("utf8");
  }
  private pack(text: string): [number, Buffer] {
    const plain = Buffer.from(text);
    const packed = deflateRawSync(plain, { level: 9, ...(this.dictionary ? { dictionary: this.dictionary } : {}) });
    return packed.length < plain.length ? [this.dictionary ? 2 : 1, packed] : [0, plain];
  }
  private makeDictionary(): void {
    if (this.dictionary || this.one<{ n: number }>("SELECT count(*) AS n FROM passage")!.n < DICTIONARY_AFTER) return;
    const texts = this.all<{ packed: number; body: Uint8Array }>("SELECT packed, body FROM passage").map((row) => this.text(row.packed, row.body));
    const dictionary = phraseDictionary(texts);
    if (!dictionary.length) return;
    this.set("dictionary", dictionary.toString("base64"));
    this.dictionary = dictionary;
  }

  // ---- the law on a day ----

  /** Which text of an act applied on a day (any of the act's numbers), and what changed it since that text. */
  async version(eli: string, date: string): Promise<HistoricalVersion | null> {
    await this.listingAtHand(false).catch(() => undefined);
    const own = await this.meta(eli);
    if (!own) return null;
    const base = own.base ?? eli;
    const meta = own.base ? await this.meta(base) : own;
    if (!meta) return null;
    const published = (id: string) => this.act(id)?.promulgation ?? null;
    const titled = (item: Dated) => ({ ...item, title: this.act(item.eli)?.title ?? null });
    const common = { base, date, end: meta.end, entry: meta.entry, repealedBy: meta.repealing.map(titled), rulingsSince: [], basisRepealed: [] };
    const first = published(base);
    if (first && first > date) return { ...common, state: "NOT_YET", text: base, textAsOf: null, amendmentsSince: [], laterAmendments: 0 };
    const tj = meta.tjs.filter((id) => (published(id) ?? "9999") <= date).sort((a, b) => order(a) - order(b)).at(-1) ?? null;
    const of = tj ? await this.meta(tj).catch(() => null) : null;
    // A change published between the day of the wording and the day of its publication is not in the text.
    const asOf = tj ? [of?.legalStatus, published(tj)].filter((value): value is string => Boolean(value)).sort()[0] ?? null : first;
    const ended = Boolean(meta.end && meta.end <= date);
    const until = ended ? meta.end! : date;
    const since = meta.amending.filter((item) => item.eli !== base && (published(item.eli) ?? item.date ?? "") >= (asOf ?? ""));
    const ruled = (meta.rulings ?? []).map((id) => ({ eli: id, title: this.act(id)?.title ?? null, published: published(id) }))
      .filter((item) => (item.published ?? `${item.eli.split("/")[1]}-12-31`) >= (asOf ?? "") && (item.published ?? `${item.eli.split("/")[1]}-01-01`) <= until);
    return {
      ...common,
      rulingsSince: ruled.sort((a, b) => order(a.eli) - order(b.eli)),
      basisRepealed: await this.goneBases(base, meta, date),
      state: ended ? "REPEALED" : "IN_FORCE",
      text: tj ?? base,
      textAsOf: asOf,
      amendmentsSince: since.filter((item) => (item.date ?? published(item.eli) ?? "9999") <= until).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).map(titled),
      laterAmendments: since.filter((item) => (item.date ?? published(item.eli) ?? "9999") > until).length
    };
  }

  /** The acts a regulation was issued under, when each of them had ended by the day. One in force or unknown: none. */
  private async goneBases(eli: string, meta: Meta, date: string): Promise<HistoricalVersion["basisRepealed"]> {
    if (!/^(?:Rozporządzenie|Zarządzenie|Uchwała)/iu.test(this.act(eli)?.type ?? "") || !meta.bases?.length) return [];
    const gone: HistoricalVersion["basisRepealed"] = [];
    for (const basis of new Set(meta.bases)) {
      const end = (await this.meta(basis).catch(() => null))?.end ?? null;
      if (!end || end > date) return [];
      gone.push({ eli: basis, date: end, title: this.act(basis)?.title ?? null });
    }
    return gone;
  }

  private names: Array<{ eli: string; name: string; text: string; promulgation: string | null }> | null = null;
  /** An act by its name in force on a day: "Kodeks karny" of 1990 is the code of 1969. */
  async named(name: string, date: string): Promise<HistoricalVersion | null> {
    await this.listingAtHand(false).catch(() => undefined);
    const wanted = normalizeForSearch(CODE_NAMES[normalizeForSearch(name).replace(/[.\s]+/gu, "")] ?? name).replace(/^ustaw[aey]\s+/u, "").replace(/\s+/gu, " ").trim();
    if (wanted.length < 4) return null;
    this.names ??= this.all<{ eli: string; title: string; promulgation: string | null }>("SELECT eli, title, promulgation FROM act WHERE amending=0 AND type IN ('Ustawa','Dekret','Rozporządzenie z mocą ustawy','Rozporządzenie') AND (type!='Rozporządzenie' OR title LIKE 'Rozporządzenie Prezydenta%')")
      .map((row) => ({ eli: row.eli, name: normalizeForSearch(actName(row.title)).replace(/\s+/gu, " "), text: normalizeForSearch(row.title).replace(/\s+/gu, " "), promulgation: row.promulgation }));
    const found = this.names.filter((row) => row.promulgation && row.promulgation <= date && row.text.includes(wanted))
      .sort((a, b) => Number(b.name === wanted) - Number(a.name === wanted) || Number(b.name.startsWith(wanted)) - Number(a.name.startsWith(wanted)) || order(b.eli) - order(a.eli));
    for (const row of found.slice(0, 5)) {
      const version = await this.version(row.eli, date).catch(() => null);
      // Announced is not yet in force: in October 1997 "Kodeks karny" was still the code of 1969.
      if (version?.state === "IN_FORCE" && !(version.entry && version.entry > date)) return version;
    }
    return null;
  }

  /** The article's wording on the day: of two printed wordings the one that applied then. */
  wording(record: HistoricalRecord, article: string, date: string): { text: string; unresolved: boolean } | null {
    const plain = record.articles[article];
    if (plain === undefined) return null;
    const marked = record.markedArticles?.[article];
    if (!marked || !record.footnotes) return { text: plain, unresolved: false };
    const chosen = articleWording(marked, record.footnotes, date);
    return { text: chosen.unresolved ? plain : chosen.text, unresolved: Boolean(chosen.unresolved) };
  }

  /** The amendments in force on the day that change the article, each with its place; "unread": those whose text ELI did not give. */
  async changesOf(version: HistoricalVersion, article: string, path?: Array<[string, string]>): Promise<{ changes: Array<Dated & { title: string | null; places: Place[]; entryProvision: string | null }>; read: number; unread: string[] }> {
    const act = { elis: [version.base, ...((await this.meta(version.base))?.tjs ?? [])], name: actName(this.act(version.base)?.title ?? "") };
    const asked = version.amendmentsSince.slice(-AMENDMENTS_READ);
    const unread = version.amendmentsSince.slice(0, -AMENDMENTS_READ).map((item) => item.eli);
    const changes: Awaited<ReturnType<LawHistory["changesOf"]>>["changes"] = [];
    for (let at = 0; at < asked.length; at += 4) {
      const group = asked.slice(at, at + 4);
      const ready = await Promise.all(group.map((item) => this.ensure(item.eli).catch(() => false)));
      group.forEach((item, index) => {
        const record = ready[index] ? this.record(item.eli) : null;
        if (!record) return void unread.push(item.eli);
        // A chapter with another number than the article's own is not about it; with the path unknown it stays to be judged.
        const places = placesChanging(record, act, article).filter(({ unit }) => !unit || !path?.some(([kind, number]) => kind === unit[0] && number !== unit[1]));
        if (places.length) changes.push({ ...item, places, entryProvision: entryProvision(record) });
      });
    }
    return { changes, read: asked.length, unread };
  }

  /** The Tribunal's rulings since the text that name the article; "unread": those whose text ELI did not give. */
  async rulingsOn(version: HistoricalVersion, article: string): Promise<{ rulings: Array<HistoricalVersion["rulingsSince"][number] & { excerpt: string }>; unread: string[] }> {
    const asked = version.rulingsSince.slice(-RULINGS_READ);
    const unread = version.rulingsSince.slice(0, -RULINGS_READ).map((item) => item.eli);
    const ready = await Promise.all(asked.map((item) => this.ensure(item.eli).catch(() => false)));
    const rulings = asked.flatMap((item, index) => {
      const record = ready[index] ? this.record(item.eli) : null;
      if (!record) {
        unread.push(item.eli);
        return [];
      }
      const text = record.articleOrder.map((id) => record.articles[id]).join("\n").replace(/\s+/gu, " ");
      const at = text.search(mentionOf(article));
      return at < 0 ? [] : [{ ...item, excerpt: text.slice(Math.max(0, at - 200), at + 700).trim() }];
    });
    return { rulings, unread };
  }

  /** Of a regulation in force by ELI: the acts it was issued under when none of them applies any more. */
  async basisGone(eli: string): Promise<HistoricalVersion["basisRepealed"]> {
    const meta = await this.meta(eli).catch(() => null);
    return meta ? this.goneBases(meta.base ?? eli, meta.base ? (await this.meta(meta.base).catch(() => null)) ?? meta : meta, new Date(this.now()).toISOString().slice(0, 10)) : [];
  }

  /** Articles that applied on a day, by words. */
  search(query: string, date: string, options: { base?: string; limit?: number } = {}): HistoricalHit[] {
    const stems = expandQueryStems([...new Set(searchStems(query))]).slice(0, 24);
    if (!stems.length) return [];
    const match = stems.map((stem) => `"${stem}"`).join(" OR ");
    const inForce = "act.amending=0 AND act.validFrom<=? AND (act.validTo IS NULL OR act.validTo>?)";
    const select = "SELECT act.id, act.eli, act.title, act.validFrom, act.validTo, unit.article, -best.rank AS score FROM";
    const rows = options.base
      ? this.all<Omit<HistoricalHit, "text"> & { id: number }>(
          `${select} (SELECT rowid, bm25(passage_fts) AS rank FROM passage_fts WHERE passage_fts MATCH ?) best JOIN unit ON unit.passage=best.rowid JOIN act ON act.id=unit.act WHERE ${inForce} AND act.eli IN (SELECT value FROM json_each(?)) ORDER BY best.rank LIMIT 60`,
          match, date, date, JSON.stringify([options.base, ...(JSON.parse(this.act(options.base)?.meta ?? "{}") as Partial<Meta>).tjs ?? []]))
      : this.all<Omit<HistoricalHit, "text"> & { id: number }>(
          `${select} (SELECT rowid, bm25(passage_fts) AS rank FROM passage_fts WHERE passage_fts MATCH ? ORDER BY rank LIMIT ${SEARCH_POOL}) best JOIN unit ON unit.passage=best.rowid JOIN act ON act.id=unit.act WHERE ${inForce} ORDER BY best.rank LIMIT 200`,
          match, date, date);
    const seen = new Set<string>();
    const hits: HistoricalHit[] = [];
    for (const { id, ...row } of rows) {
      const key = `${row.eli}|${row.article}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const text = this.all<{ packed: number; body: Uint8Array }>("SELECT passage.packed, passage.body FROM unit JOIN passage ON passage.id=unit.passage WHERE unit.act=? AND unit.article=? ORDER BY unit.pos", id, row.article).map((part) => this.text(part.packed, part.body)).join("");
      hits.push({ ...row, score: Math.round(row.score * 100) / 100, text });
      if (hits.length >= (options.limit ?? 10)) break;
    }
    return hits;
  }

  // ---- the whole set, in the background ----

  /** The next acts without their text, in the order of historyLevel; the newest first within a level. */
  waiting(limit: number, mode: HistoryMode = this.mode()): string[] {
    if (mode === "OFF") return [];
    return this.all<{ eli: string }>(
      `SELECT eli FROM act WHERE level BETWEEN 1 AND ? AND (state IS NULL OR (state='FAILED' AND triedAt<?)) ORDER BY level, state IS NOT NULL, promulgation DESC, id LIMIT ${Math.trunc(limit)}`,
      mode === "ALL" ? 5 : 4, this.now() - RETRY_MS).map((row) => row.eli);
  }

  /** Reads the waiting acts until the given moment, a few at a time (the release build). */
  async readAll(until: number, lanes: number): Promise<{ read: number; failed: number; changed: number }> {
    await this.refreshListing();
    const busy = new Set<string>();
    const result = { read: 0, failed: 0, changed: this.changed };
    const lane = async (): Promise<void> => {
      while (Date.now() < until) {
        const next = this.waiting(lanes * 3).find((eli) => !busy.has(eli));
        if (!next) return;
        busy.add(next);
        try {
          await this.ensure(next);
          result.read += 1;
        } catch {
          result.failed += 1;
          await new Promise((resolve) => setTimeout(resolve, Math.min(20_000, this.gapMs * 20)));
        }
        busy.delete(next);
        if (this.gapMs) await new Promise((resolve) => setTimeout(resolve, this.gapMs / 2));
      }
    };
    await Promise.all(Array.from({ length: lanes }, lane));
    return result;
  }

  /**
   * The base shipped with the latest release, in place of hours of reading from ELI. What this computer holds already
   * (texts moved here by the copy of the law in force) goes into it. False: no such file, or nothing gained.
   */
  async takePack(): Promise<boolean> {
    const held = this.one<{ n: number }>("SELECT count(*) AS n FROM act WHERE state='TEXT'")!.n;
    if (this.mode() === "OFF" || held >= PACK_BELOW || this.now() - (Date.parse(this.setting("packAt") ?? "") || 0) < RETRY_MS) return false;
    this.set("packAt", new Date(this.now()).toISOString());
    const taken = path.join(this.directory, "law-history.pack.sqlite");
    try {
      const reply = (await this.fetcher(PACK_URL, { signal: AbortSignal.timeout(3_600_000) } as never)) as Response;
      if (!reply.ok || !reply.body) return false;
      await pipeline(Readable.fromWeb(reply.body as never), createGunzip(), fs.createWriteStream(taken));
      return await this.takeFile(taken, held);
    } catch {
      return false;
    } finally {
      for (const end of ["", "-wal", "-shm"]) fs.rmSync(taken + end, { force: true });
    }
  }

  /** Puts a whole base in place of this one when it holds more; the texts held only here go into it. */
  private async takeFile(taken: string, held: number): Promise<boolean> {
    if (sound(taken) <= held) return false;
    await this.listing?.catch(() => undefined);
    const mode = this.mode();
    const packAt = this.setting("packAt");
    const before = `${this.file}.before`;
    this.db.close();
    try {
      fs.renameSync(this.file, before);
      fs.renameSync(taken, this.file);
    } finally {
      if (!fs.existsSync(this.file)) fs.renameSync(before, this.file);
      this.db = this.opened(this.file);
      this.takeDictionary();
      this.names = null;
    }
    this.set("mode", mode);
    if (packAt) this.set("packAt", packAt);
    if (fs.existsSync(before)) {
      await this.addFrom(before);
      for (const end of ["", "-wal", "-shm"]) fs.rmSync(before + end, { force: true });
    }
    return true;
  }

  /** The texts of another base that this one lacks. */
  private async addFrom(file: string): Promise<{ imported: number; skipped: number }> {
    const result = { imported: 0, skipped: 0 };
    const folder = fs.mkdtempSync(path.join(this.directory, "import-"));
    fs.renameSync(file, path.join(folder, "law-history.sqlite"));
    const other = new LawHistory(folder, this.fetcher, this.now, 0);
    try {
      const lacking = new Set(other.all<{ eli: string }>("SELECT eli FROM act WHERE state='TEXT'").map((row) => row.eli).filter((eli) => !this.holds(eli)));
      result.skipped = other.held() - lacking.size;
      for (const line of lacking.size ? other.exportLines(lacking) : []) {
        const outcome = this.importEntry((JSON.parse(line) as { law: unknown }).law);
        if (outcome !== "invalid") result[outcome] += 1;
        // The window and the questions go on while thousands of acts are added.
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      other.close();
      fs.rmSync(folder, { recursive: true, force: true });
    }
    return result;
  }

  // ---- the package of a base: export and import ----

  held(): number {
    return this.one<{ n: number }>("SELECT count(*) AS n FROM act WHERE state='TEXT'")!.n;
  }

  /** Every text held, one act a line, with what ELI says of its dates and links. */
  *exportLines(only?: ReadonlySet<string>): Generator<string> {
    for (const { eli } of this.all<{ eli: string }>("SELECT eli FROM act WHERE state='TEXT' ORDER BY id")) {
      if (only && !only.has(eli)) continue;
      const row = this.act(eli);
      const record = this.record(eli);
      if (!row || !record) continue;
      const law: PackedAct = { ...record, meta: row.meta, metaAt: row.metaAt, validFrom: row.validFrom, validTo: row.validTo };
      yield JSON.stringify({ law });
    }
  }

  importEntry(value: unknown): "imported" | "skipped" | "invalid" {
    const law = value as Partial<PackedAct> | null;
    if (!law || typeof law !== "object" || typeof law.eli !== "string" || !/^DU\/\d{4}\/\d{1,5}$/u.test(law.eli) || typeof law.title !== "string" ||
      !Array.isArray(law.articleOrder) || !law.articleOrder.length || !law.articles || typeof law.articles !== "object" ||
      !law.articleOrder.every((id) => typeof id === "string" && typeof law.articles![id] === "string")) return "invalid";
    if (this.holds(law.eli)) return "skipped";
    const date = (day: unknown) => (typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(day) ? day : null);
    let meta: string | null = null;
    try {
      const read = JSON.parse(law.meta ?? "null") as Meta | null;
      meta = read && Array.isArray(read.tjs) ? JSON.stringify(read) : null;
    } catch {
      // Without it the background run asks ELI for the act's dates and links.
    }
    this.keep({ ...law, text: "" } as CoreActRecord);
    this.db.prepare("UPDATE act SET validFrom=coalesce(validFrom,?1), validTo=coalesce(validTo,?2), metaAt=CASE WHEN meta IS NULL AND ?3 IS NOT NULL THEN ?4 ELSE metaAt END, meta=coalesce(meta,?3) WHERE eli=?5")
      .run(date(law.validFrom), date(law.validTo), meta, Number.isFinite(law.metaAt) ? Math.min(Number(law.metaAt), this.now()) : 0, law.eli);
    this.names = null;
    return "imported";
  }

  /** A whole base chosen in the window (the file published for download), already unpacked from gzip. */
  async importFile(taken: string): Promise<{ imported: number; skipped: number }> {
    const offered = sound(taken);
    if (!offered) throw new Error("LAW_HISTORY_FILE_INVALID");
    const held = this.held();
    if (await this.takeFile(taken, held)) {
      const now = this.held();
      return { imported: now - held, skipped: held - (now - offered) };
    }
    return this.addFrom(taken);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const round = (this.round += 1);
    const over = () => this.stopped || round !== this.round;
    const step = async (): Promise<void> => {
      let wait = this.gapMs;
      try {
        await userWork.idle();
        if (over()) return;
        // A text handed over by the copy of the law in force: from when to when it applied.
        const moved = this.one<{ eli: string }>("SELECT eli FROM act WHERE state='TEXT' AND meta IS NULL LIMIT 1")?.eli;
        if (moved) await this.withFamily(moved);
        await this.takePack();
        if (this.mode() !== "OFF") await this.listingAtHand(true);
        const next = this.waiting(1)[0];
        if (moved) wait = this.gapMs;
        else if (next) await this.ensure(next);
        else wait = 3_600_000;
      } catch {
        wait = 60_000;
      }
      if (over()) return;
      this.timer = setTimeout(() => void step(), wait);
      this.timer.unref?.();
    };
    void userWork.background(step);
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  close(): void {
    this.stop();
    this.db.close();
  }

  status(): HistoryStatus {
    const count = (levels: string) => this.one<{ wanted: number; held: number }>(`SELECT count(*) AS wanted, coalesce(sum(state='TEXT'),0) AS held FROM act WHERE level ${levels}`)!;
    const rest = this.one<{ listed: number; scans: number; failed: number }>("SELECT count(*) AS listed, coalesce(sum(state='SCAN'),0) AS scans, coalesce(sum(state='FAILED'),0) AS failed FROM act")!;
    return {
      mode: this.mode(), ...rest, statutes: { ...count("BETWEEN 1 AND 4") }, regulations: { ...count("=5") },
      bytes: fs.statSync(this.file).size, listedAt: this.setting("listedAt"), running: !this.stopped && this.mode() !== "OFF"
    };
  }
}

let shared: LawHistory | null = null;
export function setLawHistory(store: LawHistory | null): void {
  shared = store;
}
export function lawHistory(): LawHistory | null {
  return shared;
}
