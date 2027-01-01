import { userWork } from "../user-work.js";
import type { MeaningUnit, NationalMeaning, VectorRow } from "./meaning.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * A country's own RAG (user 2026-12-23: "w przypadku przełączenia na Rwandę uruchom osobny RAG, gdzie będą ustawy i na
 * żądanie ściągane orzecznictwo", "to samo ma być dla innych krajów"): one SQLite file per country, apart from the
 * Polish copy. The list of acts and judgments is held whole; the texts of the acts in force come in the background, a
 * judgment (or a repealed act) when it is asked for. What a country's portal gives is its NationalSource.
 */
/** "guidance": how an authority applies the law (rulings, tariff, customs act), from the authority's own site. */
export type NationalSection = "act" | "repealed" | "judgment" | "report" | "guidance";
export type NationalRow = {
  /** The document's identifier on the portal, and the version of its file (a changed one is read again). */
  ref: string; file: string; section: NationalSection; name: string; date: string; category: string; type: string;
  caseNo: string; court: string; stage: string; kind: string; languages: string; keywords: string;
  /** The act's number as other acts name it ("22/2018|2018-04-29"), the target of the links. */
  number: string; url: string; amends?: string[];
};
export type NationalDoc = Omit<NationalRow, "amends"> & { id: number; textStatus: string | null };
export type NationalUnit = { unit: string; heading: string; text: string };
export type NationalLink = { key: string; kind: "REPEALS" | "REPEALS_PART" };
export type NationalHit = { doc: NationalDoc; unit: string; heading: string; snippet: string };
export type NationalChange = { kind: "AMENDS" | "REPEALS" | "REPEALS_PART"; doc: NationalDoc };
export type NationalStatus = { country: string; name: string; portal: string; directory: string; acts: number; actsWithText: number; scans: number; failed: number; judgments: number; judgmentsWithText: number; repealed: number; repealedWithText: number; listed: number; done: number; guidance: number; guidanceWithText: number; catalogueAt: string | null; running: boolean };
export type NationalRagFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;
export type NationalHttp = { bytes(url: string, accept: string, limitMs?: number): Promise<Uint8Array>; json<T>(url: string): Promise<T> };

/** A tool only this country has (its time limits, courts, central bank). */
export type NationalTool = { name: string; description: string; required: string[]; properties: Record<string, unknown>; run(input: Record<string, unknown>, http: NationalHttp): Promise<Record<string, unknown>> };

/** Reads the pages of a scan: the words with their places in points, as in a text layer. */
export type NationalOcr = (data: Uint8Array, pages: number) => Promise<Array<Array<{ text: string; x: number; right: number; y: number }>>>;

export type NationalSource = {
  /** Titles of acts that only change another act: they go after it in the search by meaning. */
  changing?: RegExp;
  /** Raised when the reading of the source's files was corrected: texts it may have spoiled are read again. */
  reader?: number;
  country: string; name: string; portal: string;
  /** The language of the search and the languages an act may be held in. */
  language: string; languages: string[];
  /** The ready bases published for the country (case-law-published.ts): a folder each, by the sections of the list. */
  published?: { folder: string; parts: Array<{ source: string; folder: string; label: string; sections: NationalSection[] }> };
  typeOrder: string[]; weights: Record<string, number>; stopWords: string[];
  /** The commonest words of each language of the acts: they tell the language of a question and are no search terms. */
  functionWords?: Record<string, string[]>;
  /** Beginnings of words typical of a language, a weaker sign of it. */
  wordForms?: Record<string, RegExp>;
  /** A language no model here knows: its dictionary is made from the acts printed in it and in English (glossary.ts). */
  glossary?: { language: string; questionWords: Readonly<Record<string, string>> };
  /** What the model has to know about this country's texts. */
  note: string;
  /** Every document of the portal; a section it could not read is left out, and the list held here stays. */
  catalogue(http: NationalHttp): Promise<NationalRow[]>;
  tools?: NationalTool[];
  /** `ocr` reads a scan; the units come from its words then. */
  text(doc: NationalDoc, http: NationalHttp, ocr?: NationalOcr | null): Promise<{ sha256: string; units: Map<string, NationalUnit[]>; links: NationalLink[]; ocr?: boolean }>;
  /** A portal address or identifier to the document's ref. */
  reference(value: string): string | null;
  actNumber(value: string): { full: string } | { prefix: string } | null;
  caseKey(value: string): string | null;
  searchJudgments?(query: string, limit: number, http: NationalHttp): Promise<{ total: number; hits: Array<{ ref: string; excerpt: string }> }>;
};

/** One document of a country's ready base: its place in the list, and its text when it has one. */
export type PackedDocument = NationalRow & { country: string; read: { file: string; sha256: string; fetchedAt: string; ocr: boolean; units: Record<string, NationalUnit[]>; links: NationalLink[] } | null };

const CATALOGUE_MS = 24 * 3_600_000;
const RETRY_MS = 24 * 3_600_000;

export function defaultNationalLawDir(country: string, env: NodeJS.ProcessEnv = process.env): string {
  const chosen = env.LEX_NATIONAL_LAW_DIR?.trim();
  const base = env.LOCALAPPDATA?.trim();
  return path.join(chosen ? path.resolve(chosen) : base ? path.resolve(base, "LexMachina", "national-law") : path.resolve(os.homedir(), ".lex-machina", "national-law"), country.toLowerCase());
}

type Row = Record<string, unknown>;
export const oneLine = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(/\s+/gu, " ").trim();

/** Words of a query for FTS5, quoted; the shortest and commonest left out. */
export function ftsTerms(query: string, stopWords: readonly string[] = []): string[] {
  const words = query.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\d]+/gu) ?? [];
  return [...new Set(words.filter((word) => word.length > 1 && !stopWords.includes(word)))].slice(0, 12).map((word) => `"${word}"`);
}

/** Of a tariff's editions only the newest answers a question; an older one is read when it is named. */
const NEWEST_TARIFF = "AND NOT (doc.type='tariff' AND doc.date < (SELECT max(newest.date) FROM doc AS newest WHERE newest.type='tariff'))";

/** Added to an article's score for each word of the question in the subject of its act. */
const SUBJECT_WEIGHT = 0.15;

/** In body.error of a text read from a scan. */
const OCR_TEXT = "OCR";
/** A scan the OCR found no text in: not read again until its file changes. */
const OCR_EMPTY = "OCR_EMPTY";
/** The pause after a scan read in the background: the OCR takes the processor. */
const SCAN_GAP_MS = 30_000;

const quote = (value: string): string => `'${value.replace(/'/gu, "''")}'`;

/** Named anew when the dictionary is made in another way: a held one is then built again. */
const GLOSSARY_KEY = "glossary-2";

export class NationalLawStore {
  private readonly db: DatabaseSync;
  private readonly loading = new Map<number, Promise<void>>();
  private listing: Promise<void> | null = null;
  private stopped = true;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly source: NationalSource,
    readonly directory: string = defaultNationalLawDir(source.country),
    private readonly fetcher: NationalRagFetch = globalThis.fetch.bind(globalThis) as unknown as NationalRagFetch,
    private readonly gapMs = 1_200,
    private readonly now: () => number = () => Date.now()
  ) {
    fs.mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, "law.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS doc(id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE, file TEXT, section TEXT, name TEXT, date TEXT, category TEXT, type TEXT, caseNo TEXT, court TEXT, stage TEXT, kind TEXT, languages TEXT, keywords TEXT, number TEXT, url TEXT);
      CREATE INDEX IF NOT EXISTS doc_number ON doc(number);
      CREATE TABLE IF NOT EXISTS body(doc INTEGER PRIMARY KEY, file TEXT, status TEXT, fetchedAt TEXT, sha256 TEXT, error TEXT, triedAt INTEGER);
      CREATE TABLE IF NOT EXISTS link(doc INTEGER, target TEXT, kind TEXT, PRIMARY KEY(doc, target, kind));
      CREATE INDEX IF NOT EXISTS link_target ON link(target);
      CREATE VIRTUAL TABLE IF NOT EXISTS title USING fts5(name, keywords, caseNo, tokenize='porter unicode61 remove_diacritics 2');
      CREATE TABLE IF NOT EXISTS unit(id INTEGER PRIMARY KEY, doc INTEGER, lang TEXT, pos INTEGER, unit TEXT, heading TEXT, body TEXT);
      CREATE INDEX IF NOT EXISTS unit_doc ON unit(doc, lang, pos);
      CREATE VIRTUAL TABLE IF NOT EXISTS unit_fts USING fts5(heading, body, content='unit', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS unit_in AFTER INSERT ON unit BEGIN INSERT INTO unit_fts(rowid, heading, body) VALUES (new.id, new.heading, new.body); END;
      CREATE TRIGGER IF NOT EXISTS unit_out AFTER DELETE ON unit BEGIN INSERT INTO unit_fts(unit_fts, rowid, heading, body) VALUES ('delete', old.id, old.heading, old.body); END;
      CREATE TABLE IF NOT EXISTS glossary(word TEXT PRIMARY KEY, meaning TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS unit_vector(unit INTEGER PRIMARY KEY, vec BLOB NOT NULL);
      CREATE TRIGGER IF NOT EXISTS unit_vector_out AFTER DELETE ON unit BEGIN DELETE FROM unit_vector WHERE unit=old.id; END;
    `);
    this.readAgain();
  }

  // ---- the dictionary of the country's own language (glossary.ts) ----

  private readonly inBoth = "unit AS own JOIN doc ON doc.id=own.doc AND doc.section='act' JOIN unit AS other ON other.doc=own.doc AND other.unit=own.unit AND other.lang=? WHERE own.lang=? AND length(own.body) > 40";
  glossaryState(language: string): { pairs: number; built: number } {
    return {
      pairs: this.one<{ count: number }>(`SELECT count(*) AS count FROM ${this.inBoth}`, this.source.language, language)!.count,
      built: Number(this.one<{ value: string }>("SELECT value FROM meta WHERE key=?", GLOSSARY_KEY)?.value ?? 0)
    };
  }
  glossaryPairs(language: string, after: number, limit: number): Array<{ id: number; own: string; english: string }> {
    return this.all(`SELECT own.id, substr(own.body, 1, 3000) AS own, substr(other.body, 1, 3000) AS english FROM ${this.inBoth} AND own.id > ? ORDER BY own.id LIMIT ${Math.trunc(limit)}`, this.source.language, language, after);
  }
  putGlossary(meanings: ReadonlyMap<string, string[]>, pairs: number): void {
    this.transaction(() => {
      this.db.exec("DELETE FROM glossary");
      const put = this.db.prepare("INSERT INTO glossary VALUES (?,?)");
      for (const [word, meaning] of meanings) put.run(word, meaning.join("|"));
      this.db.prepare("INSERT OR REPLACE INTO meta VALUES (?, ?)").run(GLOSSARY_KEY, String(pairs));
    });
  }
  glossary(words: readonly string[]): Map<string, string[]> {
    if (!words.length) return new Map();
    return new Map(this.all<{ word: string; meaning: string }>(`SELECT word, meaning FROM glossary WHERE word IN (${words.map(() => "?").join(",")})`, ...words).map((row) => [row.word, row.meaning.split("|")]));
  }

  /** English texts of the articles whose own-language text has the phrase; null when it stands in too many to mean one thing. */
  phraseInEnglish(language: string, phrase: string, most: number): string[] | null {
    const rows = this.all<{ english: string }>(`SELECT substr(other.body, 1, 3000) AS english FROM unit_fts JOIN unit AS own ON own.id=unit_fts.rowid AND own.lang=? JOIN doc ON doc.id=own.doc AND doc.section='act' JOIN unit AS other ON other.doc=own.doc AND other.unit=own.unit AND other.lang=? WHERE unit_fts MATCH ? LIMIT ${Math.trunc(most) + 1}`, language, this.source.language, `body:"${phrase}"`);
    return rows.length > most ? null : rows.map((row) => row.english);
  }
  /** In how many texts the phrase stands. */
  phraseCount(phrase: string): number {
    return this.one<{ count: number }>("SELECT count(*) AS count FROM unit_fts WHERE unit_fts MATCH ?", `body:"${phrase}"`)!.count;
  }

  // ---- articles by meaning (meaning.ts) ----

  meaning: NationalMeaning | null = null;
  private readonly withMeaning = "unit JOIN doc ON doc.id=unit.doc AND doc.section='act' LEFT JOIN unit_vector ON unit_vector.unit=unit.id WHERE unit.lang=? AND length(unit.body) > 40";
  unitsWithoutVector(limit: number): MeaningUnit[] {
    return this.all<MeaningUnit>(`SELECT unit.id, doc.name, unit.heading, substr(unit.body, 1, 700) AS body FROM ${this.withMeaning} AND unit_vector.unit IS NULL LIMIT ${Math.trunc(limit)}`, this.source.language);
  }
  putVectors(rows: Array<{ id: number; vector: Uint8Array }>): void {
    // An act read anew meanwhile has other rows: a vector of a row that is gone is not kept.
    const put = this.db.prepare("INSERT OR REPLACE INTO unit_vector SELECT id, ? FROM unit WHERE id=?");
    this.transaction(() => rows.forEach(({ id, vector }) => put.run(vector, id)));
  }
  vectorCounts(): { units: number; vectors: number } {
    return this.one<{ units: number; vectors: number }>(`SELECT count(*) AS units, count(unit_vector.unit) AS vectors FROM ${this.withMeaning}`, this.source.language)!;
  }
  vectorRows(): Iterable<VectorRow> {
    return this.db.prepare(`SELECT doc.ref, unit.unit, doc.name, unit_vector.vec AS vector FROM ${this.withMeaning} AND unit_vector.unit IS NOT NULL`).iterate(this.source.language) as Iterable<VectorRow>;
  }

  /**
   * Acts whose held text shows the corrected fault — headings with nothing under them, or no first article — are fetched
   * again: at once when opened, else by the background download. The held text stays until the new one is read.
   */
  private readAgain(): void {
    const reader = String(this.source.reader ?? 1);
    if ((this.one<{ value: string }>("SELECT value FROM meta WHERE key='reader'")?.value ?? "1") === reader) return;
    this.transaction(() => {
      this.db.exec(`
        UPDATE body SET file='' WHERE status='TEXT' AND doc IN (
          SELECT unit.doc FROM unit JOIN doc ON doc.id=unit.doc WHERE doc.section IN ('act','repealed') AND unit.unit GLOB '[0-9]*'
          GROUP BY unit.doc, unit.lang HAVING sum(length(unit.body) <= length(unit.heading) + 80) * 4 >= count(*) OR sum(unit.unit='1') = 0)`);
      this.db.prepare("INSERT OR REPLACE INTO meta VALUES ('reader', ?)").run(reader);
    });
  }

  close(): void {
    this.stop();
    this.meaning?.stop();
    this.db.close();
  }

  private all<T = Row>(sql: string, ...values: Array<string | number>): T[] {
    return this.db.prepare(sql).all(...values) as T[];
  }
  private one<T = Row>(sql: string, ...values: Array<string | number>): T | undefined {
    return this.db.prepare(sql).get(...values) as T | undefined;
  }
  private transaction(work: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  readonly http: NationalHttp = {
    bytes: async (url, accept, limitMs = 60_000) => {
      const reply = await this.fetcher(url, { headers: { accept }, signal: AbortSignal.timeout(limitMs) });
      if (!reply.ok) throw new Error(`NATIONAL_SOURCE_${reply.status}`);
      return new Uint8Array(await reply.arrayBuffer());
    },
    json: async <T>(url: string) => JSON.parse(new TextDecoder().decode(await this.http.bytes(url, "application/json"))) as T
  };

  // ---- the list ----

  catalogueAt(): string | null {
    return (this.one<{ value: string }>("SELECT value FROM meta WHERE key='catalogueAt'")?.value) ?? null;
  }

  /** The list of all acts and judgments, read again once a day. */
  refreshCatalogue(force = false): Promise<void> {
    const at = this.catalogueAt();
    if (!force && at && this.now() - Date.parse(at) < CATALOGUE_MS) return Promise.resolve();
    return (this.listing ??= this.readCatalogue().finally(() => (this.listing = null)));
  }

  private async readCatalogue(): Promise<void> {
    const rows = await this.source.catalogue(this.http);
    this.transaction(() => {
      const ids = new Map(this.all<{ id: number; ref: string }>("SELECT id, ref FROM doc").map((item) => [item.ref, item.id]));
      const read = [...new Set(rows.map((item) => item.section))].map(quote).join(",") || "''";
      this.db.exec(`DELETE FROM title WHERE rowid IN (SELECT id FROM doc WHERE section IN (${read})); DELETE FROM doc WHERE section IN (${read}); DELETE FROM link WHERE kind='AMENDS'`);
      const put = this.db.prepare("INSERT INTO doc(id, ref, file, section, name, date, category, type, caseNo, court, stage, kind, languages, keywords, number, url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
      const title = this.db.prepare("INSERT INTO title(rowid, name, keywords, caseNo) VALUES (?,?,?,?)");
      const link = this.db.prepare("INSERT OR IGNORE INTO link VALUES (?,?,'AMENDS')");
      const seen = new Set<string>();
      // A document keeps its row number from one list to the next: the texts hang on it.
      for (const row of rows) {
        if (seen.has(row.ref)) continue;
        seen.add(row.ref);
        const id = Number(put.run(ids.get(row.ref) ?? null, row.ref, row.file, row.section, row.name, row.date, row.category, row.type, row.caseNo, row.court, row.stage, row.kind, row.languages, row.keywords, row.number, row.url).lastInsertRowid);
        title.run(id, row.name, row.keywords, row.caseNo);
        for (const target of row.amends ?? []) link.run(id, target);
      }
      this.db.prepare("INSERT OR REPLACE INTO meta VALUES ('catalogueAt', ?)").run(new Date(this.now()).toISOString());
    });
  }

  // ---- texts ----

  /** The application's OCR: a scan somebody opens is read at once, the others one by one when all else is on the disk. */
  ocr: NationalOcr | null = null;

  /** The text of one document, fetched unless held (a file replaced on the portal is read again). */
  ensureText(id: number, readScan = false): Promise<void> {
    const doc = this.doc(id);
    if (!doc) return Promise.reject(new Error("NATIONAL_DOCUMENT_UNKNOWN"));
    const held = this.one<{ file: string; status: string }>("SELECT file, status FROM body WHERE doc=?", id);
    if (held?.status === "TEXT" && held.file === doc.file) return Promise.resolve();
    const running = this.loading.get(id) ?? this.load(doc, readScan ? this.ocr : null).finally(() => this.loading.delete(id));
    this.loading.set(id, running);
    return running;
  }

  private async load(doc: NationalDoc, engine: NationalOcr | null): Promise<void> {
    const ocr: NationalOcr | null = engine && (async (data, pages) => {
      this.scans += 1;
      try {
        return await engine(data, pages);
      } finally {
        this.scans -= 1;
      }
    });
    try {
      const { sha256, units, links, ocr: read } = await this.source.text(doc, this.http, ocr);
      this.transaction(() => this.keep(doc, { file: doc.file, sha256, fetchedAt: new Date(this.now()).toISOString(), note: read ? (units.size ? OCR_TEXT : OCR_EMPTY) : null, units, links }));
    } catch (error) {
      const code = error instanceof Error ? error.message.slice(0, 160) : String(error);
      this.db.prepare("INSERT INTO body(doc, file, status, error, triedAt) VALUES (?,?,'FAILED',?,?) ON CONFLICT(doc) DO UPDATE SET error=excluded.error, triedAt=excluded.triedAt, status=CASE WHEN body.status='TEXT' THEN 'TEXT' ELSE 'FAILED' END").run(doc.id, doc.file, code, this.now());
      throw error;
    }
  }

  /** Within a transaction. */
  private keep(doc: Pick<NationalDoc, "id" | "number">, text: { file: string; sha256: string; fetchedAt: string; note: string | null; units: ReadonlyMap<string, NationalUnit[]>; links: NationalLink[] }): void {
    this.db.prepare("DELETE FROM unit WHERE doc=?").run(doc.id);
    const put = this.db.prepare("INSERT INTO unit(doc, lang, pos, unit, heading, body) VALUES (?,?,?,?,?,?)");
    for (const [lang, items] of text.units) items.forEach((item, pos) => put.run(doc.id, lang, pos, item.unit, item.heading, item.text));
    this.db.prepare("INSERT OR REPLACE INTO body VALUES (?,?,?,?,?,?,?)").run(doc.id, text.file, text.units.size ? "TEXT" : "SCAN", text.fetchedAt, text.sha256, text.note, this.now());
    this.db.prepare("DELETE FROM link WHERE doc=? AND kind IN ('REPEALS','REPEALS_PART')").run(doc.id);
    const link = this.db.prepare("INSERT OR IGNORE INTO link VALUES (?,?,?)");
    for (const { key, kind } of text.links) if (key !== doc.number) link.run(doc.id, key, kind);
  }

  // ---- the ready base of the country: export and import ----

  count(sections: readonly NationalSection[]): number {
    return this.one<{ n: number }>(`SELECT count(*) AS n FROM doc JOIN body ON body.doc=doc.id WHERE body.status='TEXT' AND doc.section IN (${sections.map(quote).join(",")})`)!.n;
  }

  *exportLines(sections: readonly NationalSection[]): Generator<string> {
    for (const { id } of this.all<{ id: number }>(`SELECT id FROM doc WHERE section IN (${sections.map(quote).join(",")}) ORDER BY section, ref`)) {
      const { id: _, textStatus, ...row } = this.doc(id)!;
      const body = this.one<{ file: string; sha256: string; fetchedAt: string }>("SELECT file, sha256, fetchedAt FROM body WHERE doc=? AND status='TEXT'", id);
      const links = this.all<{ key: string; kind: "AMENDS" | NationalLink["kind"] }>("SELECT target AS key, kind FROM link WHERE doc=? ORDER BY kind, target", id);
      const packed: PackedDocument = {
        country: this.source.country, ...row, amends: links.filter((link) => link.kind === "AMENDS").map((link) => link.key),
        read: body && textStatus === "TEXT" ? { ...body, ocr: this.readByOcr(id), units: Object.fromEntries(this.languagesHeld(id).sort().map((lang) => [lang, this.units(id, lang)])), links: links.filter((link): link is NationalLink => link.kind !== "AMENDS") } : null
      };
      yield JSON.stringify({ national: packed });
    }
  }

  /** A document of a ready base: added when missing here, put in place of one without its text, of an older file or cut short. */
  importEntry(value: unknown): "imported" | "repaired" | "skipped" | "invalid" {
    const entry = value as PackedDocument | null;
    const fields = ["ref", "file", "section", "name", "date", "category", "type", "caseNo", "court", "stage", "kind", "languages", "keywords", "number", "url"] as const;
    if (!entry || typeof entry !== "object" || entry.country !== this.source.country || !fields.every((field) => typeof entry[field] === "string") ||
      !["act", "repealed", "judgment", "report", "guidance"].includes(entry.section) || !entry.url.startsWith("https://") || this.source.reference(entry.url) !== entry.ref) return "invalid";
    const strings = (items: unknown): items is string[] => Array.isArray(items) && items.every((item) => typeof item === "string");
    const read = entry.read ?? null;
    if (read && (!strings([read.file, read.sha256, read.fetchedAt]) || !Number.isFinite(Date.parse(read.fetchedAt)) || !read.units || typeof read.units !== "object" || !Object.keys(read.units).length || !Array.isArray(read.links) ||
      !Object.entries(read.units).every(([lang, items]) => this.source.languages.includes(lang) && Array.isArray(items) && items.length && items.every((item) => strings([item?.unit, item?.heading, item?.text]))) ||
      !read.links.every((link) => typeof link?.key === "string" && ["REPEALS", "REPEALS_PART"].includes(link.kind)))) return "invalid";
    const known = this.byRef(entry.ref);
    const held = known ? this.one<{ file: string; status: string; fetchedAt: string; length: number }>("SELECT file, status, fetchedAt, (SELECT coalesce(sum(length(body)), 0) FROM unit WHERE doc=body.doc) AS length FROM body WHERE doc=?", known.id) : undefined;
    if (known) {
      if (!read) return "skipped";
      if (held?.status === "TEXT") {
        const offered = Object.values(read.units).flat().reduce((sum, item) => sum + item.text.length, 0);
        if (held.file === read.file ? held.length >= offered * 0.9 : read.file !== known.file && held.fetchedAt >= read.fetchedAt) return "skipped";
      }
    }
    this.transaction(() => {
      let id = known?.id;
      if (id === undefined) {
        id = Number(this.db.prepare(`INSERT INTO doc(${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`).run(...fields.map((field) => entry[field])).lastInsertRowid);
        this.db.prepare("INSERT INTO title(rowid, name, keywords, caseNo) VALUES (?,?,?,?)").run(id, entry.name, entry.keywords, entry.caseNo);
        const link = this.db.prepare("INSERT OR IGNORE INTO link VALUES (?,?,'AMENDS')");
        for (const target of strings(entry.amends) ? entry.amends : []) link.run(id, target);
      }
      else if (read && held?.status === "TEXT" && held.fetchedAt < read.fetchedAt) this.db.prepare("UPDATE doc SET file=? WHERE id=?").run(read.file, id);
      if (read) this.keep({ id, number: entry.number }, { file: read.file, sha256: read.sha256, fetchedAt: read.fetchedAt, note: read.ocr ? OCR_TEXT : null, units: new Map(Object.entries(read.units)), links: read.links });
    });
    return held ? "repaired" : "imported";
  }

  /** The background download waits until the returned function is called. */
  pause(): () => void {
    const running = !this.stopped;
    this.stop();
    return () => {
      if (running) this.start();
    };
  }

  /** Documents being read by the OCR now. */
  reading(): number {
    return this.scans;
  }
  private scans = 0;

  readByOcr(id: number): boolean {
    return this.one<{ error: string | null }>("SELECT error FROM body WHERE doc=? AND status='TEXT'", id)?.error === OCR_TEXT;
  }

  /**
   * The next document without its text: acts in force and guidance first (laws first, the newest first), then
   * judgments, repealed acts and reports, so the whole country's law ends up on this disk.
   */
  private nextDocument(): number | null {
    const order = this.source.typeOrder.map((type, index) => `WHEN ${quote(type)} THEN ${index}`).join(" ");
    return this.one<{ id: number }>(
      `SELECT doc.id FROM doc LEFT JOIN body ON body.doc=doc.id WHERE (body.doc IS NULL OR (body.file!=doc.file AND (body.error IS NULL OR body.triedAt < ?)) OR (body.status='FAILED' AND body.triedAt < ?)) ${NEWEST_TARIFF}
       ORDER BY CASE doc.section WHEN 'act' THEN 0 WHEN 'guidance' THEN 0 WHEN 'judgment' THEN 1 WHEN 'repealed' THEN 2 ELSE 3 END, ${order ? `CASE lower(doc.type) ${order} ELSE 99 END,` : ""} doc.date DESC LIMIT 1`, this.now() - RETRY_MS, this.now() - RETRY_MS)?.id ?? null;
  }

  /** The next scan the OCR has not tried. */
  private nextScan(): number | null {
    if (!this.ocr) return null;
    return this.one<{ id: number }>("SELECT doc.id FROM doc JOIN body ON body.doc=doc.id WHERE body.status='SCAN' AND body.error IS NULL ORDER BY doc.section='act' DESC, doc.date DESC LIMIT 1")?.id ?? null;
  }

  /** Background download while this is the chosen country; a restart goes on where it stopped. */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const step = async (): Promise<void> => {
      if (this.stopped) return;
      let wait = this.gapMs;
      try {
        await userWork.idle();
        if (this.stopped) return;
        await this.refreshCatalogue();
        const next = this.stopped ? null : this.nextDocument();
        const scan = this.stopped || next !== null ? null : this.nextScan();
        if (next !== null) await this.ensureText(next);
        else if (scan !== null) {
          wait = Math.max(this.gapMs, this.gapMs < 1_000 ? 0 : SCAN_GAP_MS);
          await this.ensureText(scan, true);
        } else wait = 3_600_000;
      } catch (error) {
        // The document's own failure is recorded; a source that does not answer is asked again later.
        wait = /NATIONAL_SOURCE_[45]|fetch failed|timeout|aborted|INCOMPLETE/iu.test(error instanceof Error ? error.message : "") ? 60_000 : this.gapMs;
      }
      if (this.stopped) return;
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

  // ---- reading ----

  doc(id: number): NationalDoc | null {
    return (this.one<NationalDoc>("SELECT doc.*, body.status AS textStatus FROM doc LEFT JOIN body ON body.doc=doc.id WHERE doc.id=?", id)) ?? null;
  }

  byRef(ref: string): NationalDoc | null {
    return this.one<NationalDoc>("SELECT doc.*, body.status AS textStatus FROM doc LEFT JOIN body ON body.doc=doc.id WHERE doc.ref=?", ref) ?? null;
  }

  /** An act or judgment named by its portal address or identifier, number ("22/2018"), case number or title. */
  find(reference: string, judgments = false): NationalDoc[] {
    const value = reference.trim();
    const ref = this.source.reference(value);
    if (ref) {
      const doc = this.byRef(ref);
      return doc ? [doc] : [];
    }
    const sections = judgments ? "'judgment','report'" : "'act','repealed','guidance'";
    const select = `SELECT doc.*, body.status AS textStatus FROM doc LEFT JOIN body ON body.doc=doc.id WHERE doc.section IN (${sections})`;
    if (judgments) {
      const wanted = this.source.caseKey(value);
      const exact = wanted ? this.all<NationalDoc>(select).filter((doc) => this.source.caseKey(doc.caseNo) === wanted || (wanted.length > 6 && this.source.caseKey(doc.name)?.includes(wanted))) : [];
      if (exact.length) return exact;
    } else {
      // A title written out: "Public ruling … on Article 18 of Law n° 027/2022" is the ruling, not that law.
      const titled = value.length > 24 ? this.all<NationalDoc>(`${select} AND instr(lower(doc.name), ?) > 0 ORDER BY doc.section, doc.date DESC LIMIT 8`, value.toLowerCase()) : [];
      if (titled.length) return titled;
      const number = this.source.actNumber(value);
      const found = !number ? [] : "full" in number ? this.all<NationalDoc>(`${select} AND doc.number=? ORDER BY doc.section`, number.full)
        : this.all<NationalDoc>(`${select} AND substr(doc.number, 1, ?)=? ORDER BY doc.section, doc.date DESC`, number.prefix.length, number.prefix);
      if (found.length) return found;
    }
    const terms = ftsTerms(value, this.source.stopWords);
    if (!terms.length) return [];
    return this.all<NationalDoc>(`SELECT doc.*, body.status AS textStatus FROM title JOIN doc ON doc.id=title.rowid LEFT JOIN body ON body.doc=doc.id WHERE title MATCH ? AND doc.section IN (${sections}) ORDER BY doc.section, bm25(title, 4, 1, 1) LIMIT 8`, terms.join(" AND "));
  }

  units(id: number, lang: string): NationalUnit[] {
    return this.all<NationalUnit>("SELECT unit, heading, body AS text FROM unit WHERE doc=? AND lang=? ORDER BY pos", id, lang);
  }
  languagesHeld(id: number): string[] {
    return this.all<{ lang: string }>("SELECT DISTINCT lang FROM unit WHERE doc=?", id).map((row) => row.lang);
  }
  fetchedAt(id: number): string | null {
    return this.one<{ fetchedAt: string | null }>("SELECT fetchedAt FROM body WHERE doc=?", id)?.fetchedAt ?? null;
  }

  /** Acts that change or repeal this one, newest first (from titles and from repealing provisions held). */
  changes(doc: NationalDoc): Array<{ kind: "AMENDS" | "REPEALS" | "REPEALS_PART"; doc: NationalDoc }> {
    if (!doc.number) return [];
    return this.all<{ id: number; kind: "AMENDS" | "REPEALS" | "REPEALS_PART" }>("SELECT link.doc AS id, link.kind FROM link JOIN doc ON doc.id=link.doc WHERE link.target=? AND link.doc!=? ORDER BY doc.date DESC", doc.number, doc.id)
      .flatMap((row) => {
        const other = this.doc(row.id);
        return other ? [{ kind: row.kind, doc: other }] : [];
      });
  }

  /** The acts this one amends or repeals. */
  changedBy(doc: NationalDoc): NationalDoc[] {
    return this.all<{ id: number }>("SELECT DISTINCT target.id FROM link JOIN doc AS target ON target.number=link.target WHERE link.doc=? AND target.id!=?", doc.id, doc.id).flatMap(({ id }) => this.doc(id) ?? []);
  }

  /** Acts published since a day (YYYY-MM-DD), newest first; with words, those whose title or subject heading has every one of them. */
  recent(since: string, words = "", limit = 20): { total: number; acts: NationalDoc[] } {
    const roots = ftsTerms(words, this.source.stopWords).map((term) => term.slice(1, -1)).map((word) => word.slice(0, Math.max(4, word.length - 3)));
    const plain = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
    const found = this.all<{ id: number }>("SELECT id FROM doc WHERE section='act' AND date>=? ORDER BY date DESC, id DESC", since)
      .flatMap(({ id }) => this.doc(id) ?? [])
      .filter((doc) => { const title = plain(`${doc.name} ${doc.category}`); return roots.every((root) => title.includes(root)); });
    return { total: found.length, acts: found.slice(0, limit) };
  }

  /** A law before the orders and regulations made under it. */
  private typeWeight(): string {
    const weights = Object.entries(this.source.weights).map(([type, weight]) => `WHEN ${quote(type)} THEN ${weight}`).join(" ");
    return weights ? `* CASE lower(doc.type) ${weights} ELSE 1 END` : "";
  }

  /** The articles of the acts in force nearest by any of the words, in one language, best first. */
  nearest(query: string, lang: string, limit: number): Array<{ ref: string; unit: string; score: number }> {
    const terms = ftsTerms(query, this.source.functionWords?.[lang] ?? this.source.stopWords).filter((term) => term.length > 4);
    if (!terms.length) return [];
    const rows = this.all<{ id: number; name: string; ref: string; unit: string; score: number }>(
      `SELECT doc.id, doc.name, doc.ref, unit.unit, -bm25(unit_fts, 4, 1) ${this.typeWeight()} AS score FROM unit_fts JOIN unit ON unit.id=unit_fts.rowid JOIN doc ON doc.id=unit.doc
       WHERE unit_fts MATCH ? AND unit.lang=? AND doc.section='act' ORDER BY score DESC LIMIT ${Math.trunc(Math.max(limit, 80))}`, terms.join(" OR "), lang);
    // The same words stand in many acts ("appeal", "time limit"): an act about the question's matter, by its title and first article, goes first.
    const about = new Map<number, string>();
    const roots = terms.map((term) => term.slice(1, -1)).map((word) => word.slice(0, Math.max(5, word.length - 3)));
    return rows.map(({ id, name, ...row }) => {
      if (!about.has(id)) about.set(id, `${name} ${this.one<{ body: string }>("SELECT substr(body, 1, 400) AS body FROM unit WHERE doc=? AND lang=? ORDER BY pos LIMIT 1", id, lang)?.body ?? ""}`.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, ""));
      return { ...row, score: row.score * (1 + SUBJECT_WEIGHT * roots.filter((root) => about.get(id)!.includes(root)).length) };
    }).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  search(query: string, options: { sections?: NationalSection[]; doc?: number; limit?: number; lang?: string } = {}): NationalHit[] {
    const terms = ftsTerms(query, options.lang && options.lang !== this.source.language ? this.source.functionWords?.[options.lang] ?? this.source.stopWords : this.source.stopWords);
    if (!terms.length) return [];
    const sections = (options.sections ?? ["act"]).map(quote).join(",");
    const limit = Math.min(options.limit ?? 10, 30);
    const run = (match: string) => this.all<{ docId: number; unit: string; heading: string; snippet: string }>(
      `SELECT unit.doc AS docId, unit.unit, unit.heading, snippet(unit_fts, 1, '', '', ' … ', 45) AS snippet
       FROM unit_fts JOIN unit ON unit.id=unit_fts.rowid JOIN doc ON doc.id=unit.doc
       WHERE unit_fts MATCH ? AND unit.lang=? AND doc.section IN (${sections}) ${options.doc ? `AND unit.doc=${Math.trunc(options.doc)}` : NEWEST_TARIFF}
       ORDER BY bm25(unit_fts, 6, 1) ${this.typeWeight()} LIMIT ${limit}`,
      match, options.lang ?? this.source.language);
    const rows = run(terms.join(" AND "));
    if (rows.length < Math.min(4, limit) && terms.length > 1) {
      const known = new Set(rows.map((row) => `${row.docId}#${row.unit}`));
      rows.push(...run(terms.join(" OR ")).filter((row) => !known.has(`${row.docId}#${row.unit}`)).slice(0, limit - rows.length));
    }
    return rows.flatMap(({ docId, ...row }) => {
      const doc = this.doc(docId);
      return doc ? [{ doc, ...row, snippet: row.snippet.replace(/\s+/gu, " ") }] : [];
    });
  }

  /** Judgments: the portal's full-text search first, then the list held here (titles, keywords, case numbers). */
  async searchJudgments(query: string, options: { offline?: boolean; limit?: number } = {}): Promise<{ hits: Array<{ doc: NationalDoc; excerpt: string }>; portal: boolean; total: number }> {
    const limit = Math.min(options.limit ?? 10, 20);
    const hits = new Map<number, { doc: NationalDoc; excerpt: string }>();
    let portal = false, total = 0;
    if (!options.offline && this.source.searchJudgments) {
      try {
        const found = await this.source.searchJudgments(query, limit, this.http);
        portal = true;
        total = found.total;
        for (const { ref, excerpt } of found.hits) {
          const doc = this.byRef(ref);
          if (doc) hits.set(doc.id, { doc, excerpt });
        }
      } catch {
        portal = false;
      }
    }
    for (const doc of this.find(query, true)) if (hits.size < limit && !hits.has(doc.id)) hits.set(doc.id, { doc, excerpt: doc.keywords.slice(0, 400) });
    for (const hit of this.search(query, { sections: ["judgment"], limit })) if (hits.size < limit && !hits.has(hit.doc.id)) hits.set(hit.doc.id, { doc: hit.doc, excerpt: hit.snippet });
    return { hits: [...hits.values()], portal, total: Math.max(total, hits.size) };
  }

  status(): NationalStatus {
    const count = (where: string) => Number(this.one<{ n: number }>(`SELECT count(*) AS n FROM doc LEFT JOIN body ON body.doc=doc.id WHERE ${where}`)?.n ?? 0);
    const acts = "doc.section='act'", judgments = "doc.section='judgment'";
    return {
      country: this.source.country, name: this.source.name, portal: this.source.portal, directory: this.directory, acts: count(acts), actsWithText: count(`${acts} AND body.status='TEXT'`), scans: count(`${acts} AND body.status='SCAN'`), failed: count(`${acts} AND body.status='FAILED'`),
      judgments: count(judgments), judgmentsWithText: count(`${judgments} AND body.status='TEXT'`), repealed: count("doc.section='repealed'"), repealedWithText: count("doc.section='repealed' AND body.status='TEXT'"),
      // The whole list and how much of it was already fetched (a scan and a document the portal does not give count as done).
      listed: count(`1=1 ${NEWEST_TARIFF}`), done: count(`body.doc IS NOT NULL AND body.file=doc.file ${NEWEST_TARIFF}`),
      guidance: count("doc.section='guidance'"), guidanceWithText: count("doc.section='guidance' AND body.status='TEXT'"), catalogueAt: this.catalogueAt(), running: !this.stopped
    };
  }
}
