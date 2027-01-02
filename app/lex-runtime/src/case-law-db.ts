import { caretSuperscripts, flattenedNumber, htmlSuperscripts, nfkcKeepingSuperscripts, rulingSuperscripts } from "./superscripts.js";
import { userWork } from "./user-work.js";
import { DiskWatch } from "./disk-answers.js";
import { replacesHeld, textDamage } from "./case-law-text-repair.js";
import { signatureKey } from "./signature-key.js";
// Local database of court rulings and interpretations (user, 2026-11-13: "serwer bazy wyroków z
// CBOSA, SN, pozostałych wyroków z bazy i interpretacji … w przypadku przerwania kontynuowany od
// najstarszych dokumentów aż do najnowszych z okresowym sprawdzaniem … odczyt i przeszukiwanie ma
// pierwszeństwo przed pobieraniem kopii ze źródła, gdy są tożsame … karty i powiązania").
// One SQLite file: a card per document as the source gives it (court, signatures, date, judges,
// keywords, legal bases, the lower court's ruling), its text, the links to other documents (cited
// rulings, cited acts, the lower court's case) and each source's synchronisation cursor. A source
// adapter reads its own pages oldest first; an interrupted run continues from the cursor; after the
// full pass only changes are read. The source stays the authority: a card says where it came from
// and when, and the status of a ruling is not promoted by being held here.
import { basisIndexEntries, mergeIndexEntries, provisionIndexEntries, publicationActs, publishedAs } from "./case-law-selection.js";
import { chosenRagDir } from "./rag-location.js";
import { emptyDuplicateCheck, SAME_DOCUMENT_CONTAIN, textAgreement, type DuplicateCheck } from "./case-law-agreement.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { lawBaseClosed } from "./jurisdiction.js";

export type CaseLawSource = "SAOS" | "CBOSA" | "SN" | "EUREKA" | "SP" | "TK" | "KIO" | "UODO" | "WSD" | "OSD" | "SEJM" | "NIL" | "URE" | "RPO" | "KNF" | "UKE" | "RIO" | "KRRIT" | "RF" | "UOKIK" | "ZUS" | "DZU" | "PRAWMI";

export type CaseLawCard = {
  id: string;
  source: CaseLawSource;
  sourceId: string;
  court: string;
  courtType: string;
  division: string | null;
  signatures: string[];
  date: string | null;
  kind: string | null;
  judges: string[];
  keywords: string[];
  legalBases: string[];
  summary: string | null;
  url: string | null;
  modified: string | null;
  fetchedAt: string;
  textSha256: string | null;
  /**
   * Set only on a document taken from an open copy of the official base (user 2026-12-09: copies
   * speed up the build, the official source decides): "hf:<dataset>@<revision>". The official
   * source's own run reads such a document again and replaces it (has() does not count it).
   */
  origin?: string;
  // Set by searchHybrid only (not stored): all_words = the full-text query matched every word;
  // by_meaning = found only by the semantic index, an analogy to check (Leksio supplementaryResults).
  match?: "all_words" | "by_meaning";
};

export type CaseLawLink = { kind: "CITES_CASE" | "CITES_ACT" | "LOWER_COURT"; target: string; label: string | null };

export type SyncCursor = { phase: "FULL" | "INCREMENTAL"; year: number; page: number; since: string | null; completedAt: string | null };

export function builtInCaseLawDbDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(path.join(env.LEX_DATA_DIR ?? path.join(os.homedir(), ".lex-machina", "data"), "case-law-db"));
}
export function defaultCaseLawDbDir(env: NodeJS.ProcessEnv = process.env): string {
  // Settings > baza RAG (rag-location.ts) chooses another directory; the environment still wins.
  return path.resolve(env.LEX_CASE_LAW_DB_DIR ?? chosenRagDir("caseLaw", env) ?? builtInCaseLawDbDir(env));
}

/** "II  K 336/17" -> "II K 336/17"; the form a signature is compared in. */
/** Bases kept only where no official source holds the ruling (case-law-prawmi.ts). */
export const SECONDARY_SOURCES: ReadonlySet<CaseLawSource> = new Set<CaseLawSource>(["PRAWMI"]);
/** The origin of a ruling held from PrawMi in the base of its court (before 0.2.37: source PRAWMI). */
export const SECONDARY_ORIGIN = "prawmi";

export const CASE_LAW_PACKAGE_FORMAT = "lex-case-law/1";
export const CASE_LAW_SOURCES: readonly CaseLawSource[] = ["SAOS", "CBOSA", "SN", "EUREKA", "SP", "TK", "KIO", "UODO", "WSD", "OSD", "SEJM", "NIL", "URE", "RPO", "KNF", "UKE", "RIO", "KRRIT", "RF", "UOKIK", "ZUS", "DZU", "PRAWMI"];
export function caseLawPackageManifest(documents: Record<string, number>, library = 0): string {
  return JSON.stringify({ format: CASE_LAW_PACKAGE_FORMAT, exportedAt: new Date().toISOString(), documents, library });
}
export type CaseLawImportResult = { format: string | null; imported: number; /** Of the imported: held before, damaged or poorer. */ repaired?: number; skipped: number; invalid: number; sources: Record<string, number> };

/** The database's key of a signature: the one key of signature-key.ts. */
export const normalizeSignature = signatureKey;

/** The key a database built before 0.2.36 stored (dots and a "sygn." prefix kept). */
const formerSignatureKey = (value: string): string => value.normalize("NFKC").replace(/\s+/gu, " ").replace(/\s*\/\s*/gu, "/").trim().toLocaleUpperCase("pl");

/** Filters of a search in the database, applied in the query itself. */
// offset: the hits to skip (a next page, after Leksio's paging of the local database).
export type SearchFilters = { sources?: readonly CaseLawSource[]; from?: string; to?: string; kind?: string; exclude?: readonly string[]; newest?: boolean; offset?: number };

// changes: only documents saying the provision was amended or repealed (read from the sentence naming it).
export type ProvisionQuery = { act?: string; own?: boolean; kinds?: readonly string[]; changes?: readonly string[]; sources?: readonly CaseLawSource[]; from?: string; to?: string };
export type ProvisionLine = {
  total: number;
  inCourtsOwnText: number;
  byKind: Record<string, number>;
  byChange: Record<string, number>;
  byYear: Record<string, number>;
  byCourt: Array<{ court: string; decisions: number }>;
  mostCited: Array<{ signature: string; court: string; date: string | null; cardUrl: string | null; citedBy: number }>;
};

// 7 = the index of an article kept ("385¹", before under "385"), "190 a k.k." as 190a.
const PROVISION_INDEX_VERSION = 7;

/**
 * The kind of ruling (wyrok, postanowienie, uchwała, zarządzenie) when a card names it. One case
 * can have a judgment and a decision on the same day; documents of different kinds are not copies
 * of each other. A missing or other label (uzasadnienie, orzeczenie) matches any kind.
 */
export function rulingKind(kind: string | null | undefined): string | null {
  const word = (kind ?? "").trim().toLowerCase().match(/^(wyrok|postanowienie|uchwała|zarządzenie)/u);
  return word?.[1] ?? null;
}

export function sameRulingKind(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = rulingKind(a);
  const right = rulingKind(b);
  return !left || !right || left === right;
}

/**
 * One SQLite file of the database: the catalogue (case-law.sqlite: synchronisation state, and the
 * documents stored before the split until they are moved) or one kind of documents (CASE_LAW_FILES).
 */
/**
 * The documents of the semantic index's base scope: rulings of the Supreme Court, the
 * Constitutional Tribunal and the Supreme Administrative Court. Every other document is found by
 * words (FTS, the base RAG): vectors for all the bases (millions of documents) took days of CPU
 * and gigabytes of disk and memory (user 2026-12-14).
 */
export const SEMANTIC_BASE_SQL = "(source IN ('SN', 'TK') OR (source = 'CBOSA' AND json_extract(card, '$.court') LIKE 'Naczelny Sąd Administracyjny%'))";

// Signature index entries read per slice of the deduplication inspection.
const DUPLICATE_KEY_PAGE_ROWS = 20_000;

const SLOW_STATEMENT_MS = 2_000;

// A connection that met a disk error stays broken after the disk is back (its file handles and
// shared memory are gone): until now only a restart of the application helped (runtime.log 2026-12-17/23).
let diskFault = false;
function noteDiskFault(sql: string): void {
  if (!diskFault) process.stderr.write(`LEX_CASE_LAW_DISK:IO_ERROR:${sql.replace(/\s+/gu, " ").trim().slice(0, 80)}\n`);
  diskFault = true;
}

/** The disk of this installation's database, asked outside the runtime's thread (disk-answers.ts). */
export const caseLawDisk = new DiskWatch(() => watchedFiles);
let watchedFiles: readonly string[] = [];
const DISK_WATCH_MS = 20_000;
let diskWatchTimer: NodeJS.Timeout | null = null;
/** Whether the database's own disk does not answer now: nothing may touch it on the runtime's thread. */
const diskSilent = (directory: string): boolean => !caseLawDisk.answers && watchedFiles.some((file) => path.dirname(file) === path.resolve(directory));
/**
 * A statement that held the runtime's only thread for seconds is named in runtime.log (its SQL, never
 * the values): a sign-in that waited 120 s left no trace of what it waited for (user 2026-12-23).
 */
function reportingSlow(db: DatabaseSync): DatabaseSync {
  const timed = <A extends unknown[], R>(sql: string, call: (...args: A) => R) => (...args: A): R => {
    const started = performance.now();
    try {
      return call(...args);
    } catch (error) {
      if (error instanceof Error && /disk I\/O error/iu.test(error.message)) noteDiskFault(sql);
      throw error;
    } finally {
      const ms = performance.now() - started;
      if (ms >= SLOW_STATEMENT_MS) process.stderr.write(`LEX_CASE_LAW_SLOW:${Math.round(ms)}ms:${sql.replace(/\s+/gu, " ").trim().slice(0, 160)}\n`);
    }
  };
  const prepare = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    const statement = prepare(sql);
    statement.run = timed(sql, statement.run.bind(statement)) as typeof statement.run;
    statement.get = timed(sql, statement.get.bind(statement)) as typeof statement.get;
    statement.all = timed(sql, statement.all.bind(statement)) as typeof statement.all;
    return statement;
  }) as typeof db.prepare;
  const exec = db.exec.bind(db);
  db.exec = (sql: string) => timed(sql, exec)(sql);
  return db;
}

export class CaseLawFile {
  private readonly db: DatabaseSync;
  readonly fts: boolean;
  private allIndexed = false;
  private backfillFrom = "";
  /** The file that keeps the synchronisation state (the catalogue); null: this one. */
  stateOwner: CaseLawFile | null = null;
  /** The act of a publication by the votes of every file; null: this file's votes. */
  actResolver: ((publication: string) => string | null) | null = null;

  constructor(readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = reportingSlow(new DatabaseSync(file, { timeout: 5_000 }));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL, card TEXT NOT NULL,
        text TEXT, text_sha256 TEXT, modified TEXT, date TEXT, fetched_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signatures (signature TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (signature, id));
      CREATE TABLE IF NOT EXISTS links (id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT, PRIMARY KEY (id, kind, target));
      CREATE INDEX IF NOT EXISTS links_target ON links (target);
      CREATE INDEX IF NOT EXISTS signatures_id ON signatures (id);
      CREATE TABLE IF NOT EXISTS sync_state (source TEXT PRIMARY KEY, cursor TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS provisions (id TEXT NOT NULL, key TEXT NOT NULL, act TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, own INTEGER NOT NULL, PRIMARY KEY (key, act, id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS provisions_id ON provisions (id);
      CREATE TABLE IF NOT EXISTS provisions_done (id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS fts_rows (id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS publication_votes (publication TEXT NOT NULL, id TEXT NOT NULL, act TEXT NOT NULL, PRIMARY KEY (publication, id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS publication_votes_id ON publication_votes (id);
      CREATE TABLE IF NOT EXISTS doc_facts (
        id TEXT PRIMARY KEY, source TEXT NOT NULL, court TEXT, origin TEXT, date_key TEXT NOT NULL, base INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS doc_facts_list ON doc_facts (source, date_key DESC, id);
      CREATE INDEX IF NOT EXISTS doc_facts_court ON doc_facts (source, court, date_key DESC, id);
      CREATE INDEX IF NOT EXISTS doc_facts_origin ON doc_facts (source, origin);
      CREATE INDEX IF NOT EXISTS doc_facts_base ON doc_facts (base) WHERE base = 1;
      CREATE TABLE IF NOT EXISTS case_law_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    `);
    // A database with no facts table filled yet (made before it, or a package from an older
    // version): an empty one is complete at once, a filled one is read by backfillFacts.
    if (!this.meta("facts_done") && !this.db.prepare("SELECT 1 FROM documents LIMIT 1").get()) this.setMeta("facts_done", "1");
    // The provision index is rebuilt (in parts, by backfillProvisions) when what it reads changes:
    // 2 = amended/repealed per sentence, 3 = one act key for abbreviation and name (act-identity.ts).
    const columns = (this.db.prepare("PRAGMA table_info(provisions)").all() as Array<{ name: string }>).map((column) => column.name);
    if (!columns.includes("change")) this.db.exec("ALTER TABLE provisions ADD COLUMN change TEXT NOT NULL DEFAULT ''");
    const version = (this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (version < PROVISION_INDEX_VERSION) this.db.exec(`DELETE FROM provisions_done; PRAGMA user_version = ${PROVISION_INDEX_VERSION};`);
    let fts = true;
    try {
      this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(id UNINDEXED, signatures, keywords, summary, text, tokenize = "unicode61 remove_diacritics 2");`);
    } catch {
      fts = false;
    }
    this.fts = fts;
    if (fts && this.meta("facts_done") && !this.meta("fts_rows_done") && !this.db.prepare("SELECT 1 FROM documents LIMIT 1").get()) this.setMeta("fts_rows_done", "1");
  }

  close(): void {
    this.db.close();
  }

  /** Whether fts_rows names every full-text row (else backfillFtsRows goes on). */
  ftsRowsReady(): boolean {
    return !this.fts || this.meta("fts_rows_done") === "1";
  }

  /** Names the next `limit` full-text rows in fts_rows (by row number); true while some remain. */
  backfillFtsRows(limit = 5_000): boolean {
    if (this.ftsRowsReady()) return false;
    const after = Number(this.meta("fts_rows_after") ?? 0);
    // The table's own storage, read by row number: the id is its first column, the text is not read.
    const rows = this.db.prepare("SELECT id AS n, c0 AS id FROM documents_fts_content WHERE id > ? ORDER BY id LIMIT ?").all(after, limit) as Array<{ n: number; id: string }>;
    this.db.exec("BEGIN");
    try {
      // The newest row of a document wins, as on every write.
      const name = this.db.prepare("INSERT INTO fts_rows (id, fts_rowid) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET fts_rowid = MAX(fts_rowid, excluded.fts_rowid)");
      for (const row of rows) name.run(row.id, row.n);
      if (rows.length === limit) this.setMeta("fts_rows_after", String(rows.at(-1)!.n));
      else {
        this.db.prepare("DELETE FROM case_law_meta WHERE key = 'fts_rows_after'").run();
        this.setMeta("fts_rows_done", "1");
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return !this.ftsRowsReady();
  }

  /**
   * Deleting by id reads the whole full-text table (gigabytes, minutes): done only while its rows are
   * not all named yet. Once they are, a document without a named row has none.
   */
  private deleteFtsRow(id: string): void {
    const row = this.db.prepare("SELECT fts_rowid FROM fts_rows WHERE id = ?").get(id) as { fts_rowid: number } | undefined;
    if (row) this.db.prepare("DELETE FROM documents_fts WHERE rowid = ?").run(row.fts_rowid);
    else if (!this.ftsRowsReady()) this.db.prepare("DELETE FROM documents_fts WHERE id = ?").run(id);
  }

  /** Inserts or replaces a document; returns false when the same version (modification and text) is already held. */
  upsert(card: Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">, text: string | null, links: CaseLawLink[], fetchedAt = new Date().toISOString(), force = false): boolean {
    const id = `${card.source}:${card.sourceId}`;
    const sha = text ? createHash("sha256").update(text).digest("hex") : null;
    const held = this.db.prepare("SELECT modified, text_sha256, json_extract(card, '$.origin') AS origin FROM documents WHERE id = ?").get(id) as { modified: string | null; text_sha256: string | null; origin: string | null } | undefined;
    // A copy read again from the source is replaced even when nothing differs: it becomes the source's own.
    if (held && held.modified === card.modified && held.text_sha256 === sha && (held.origin ?? null) === (card.origin ?? null)) return false;
    // A copy never replaces what was read from the source itself.
    if (!force && held && card.origin && held.origin === null) return false;
    const full: CaseLawCard = { ...card, id, fetchedAt, textSha256: sha };
    this.db.exec("BEGIN");
    try {
      this.db.prepare("INSERT OR REPLACE INTO documents (id, source, source_id, card, text, text_sha256, modified, date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        id, card.source, card.sourceId, JSON.stringify(full), text, sha, card.modified, card.date, fetchedAt
      );
      this.db.prepare("DELETE FROM signatures WHERE id = ?").run(id);
      for (const signature of card.signatures) this.db.prepare("INSERT OR IGNORE INTO signatures (signature, id) VALUES (?, ?)").run(normalizeSignature(signature), id);
      this.db.prepare("DELETE FROM links WHERE id = ?").run(id);
      this.db.prepare(`INSERT OR REPLACE INTO doc_facts (id, source, court, origin, date_key, base) SELECT id, source, json_extract(card, '$.court'), json_extract(card, '$.origin'), COALESCE(date, ''), ${SEMANTIC_BASE_SQL} FROM documents WHERE id = ?`).run(id);
      this.indexProvisions(id, card.court, text, card.legalBases ?? []);
      for (const link of links) this.db.prepare("INSERT OR IGNORE INTO links (id, kind, target, label) VALUES (?, ?, ?, ?)").run(id, link.kind, link.target, link.label);
      if (this.fts) {
        // id is UNINDEXED in the full-text table: deleting by it reads the whole table, so each
        // write slowed with the size of the database (6 000 documents: 26 ms a write, growing).
        // A new document has nothing to delete; a held one is deleted by its row number, kept in
        // fts_rows (by id only for one stored before fts_rows existed).
        if (held) {
          this.deleteFtsRow(id);
        }
        const inserted = this.db.prepare("INSERT INTO documents_fts (id, signatures, keywords, summary, text) VALUES (?, ?, ?, ?, ?)").run(id, card.signatures.join(" "), card.keywords.join(" "), card.summary ?? "", text ?? "");
        this.db.prepare("INSERT OR REPLACE INTO fts_rows (id, fts_rowid) VALUES (?, ?)").run(id, Number(inserted.lastInsertRowid));
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return true;
  }

  /** The documents held under a signature (exact, after normalisation). */
  bySignature(signature: string): Array<{ card: CaseLawCard; text: string | null }> {
    const rows = this.db.prepare("SELECT DISTINCT d.id, d.card, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature IN (?, ?)").all(normalizeSignature(signature), formerSignatureKey(signature)) as Array<{ card: string; text: string | null }>;
    return rows.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, text: row.text }));
  }

  /** Documents of the given sources whose text holds the exact phrase (FTS5 phrase query), with their text. */
  withPhrase(phrase: string, sources: readonly CaseLawSource[], limit = 20): Array<{ card: CaseLawCard; text: string | null }> {
    const clean = phrase.normalize("NFKC").replace(/["*^():]/gu, " ").replace(/\s+/gu, " ").trim();
    if (!clean) return [];
    const marks = sources.map(() => "?").join(",");
    const rows = this.fts
      ? (this.db.prepare(`SELECT d.card, d.text FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ? AND d.source IN (${marks}) LIMIT ?`).all(`"${clean}"`, ...sources, limit) as Array<{ card: string; text: string | null }>)
      : (this.db.prepare(`SELECT card, text FROM documents WHERE text LIKE ? AND source IN (${marks}) LIMIT ?`).all(`%${clean}%`, ...sources, limit) as Array<{ card: string; text: string | null }>);
    return rows.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, text: row.text }));
  }

  // Facts of every document (source, court, origin, date, base scope) in doc_facts, kept on every
  // write: counting and listing by them read the cards of every ruling (JSON) and, on a database of
  // millions of documents, outlasted the desktop proxy's 120 s and blocked the runtime meanwhile (user
  // 2026-12-15: os error 10060 on the reset of the semantic index, the MCP connectors and the search).
  private meta(key: string): string | null {
    return (this.db.prepare("SELECT value FROM case_law_meta WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare("INSERT OR REPLACE INTO case_law_meta (key, value) VALUES (?, ?)").run(key, value);
  }

  /** Whether doc_facts covers the whole database (else backfillFacts goes on, and the old reads stand in). */
  factsReady(): boolean {
    return this.meta("facts_done") === "1";
  }

  /** Reads the facts of the next `limit` documents (by id); true while some remain. */
  backfillFacts(limit = 2_000): boolean {
    if (this.factsReady()) return false;
    const after = this.meta("facts_after") ?? "";
    const last = (this.db.prepare("SELECT id FROM documents WHERE id > ? ORDER BY id LIMIT 1 OFFSET ?").get(after, limit - 1) as { id: string } | undefined)?.id;
    this.db.exec("BEGIN");
    try {
      const insert = `INSERT OR REPLACE INTO doc_facts (id, source, court, origin, date_key, base) SELECT id, source, json_extract(card, '$.court'), json_extract(card, '$.origin'), COALESCE(date, ''), ${SEMANTIC_BASE_SQL} FROM documents`;
      if (last) {
        this.db.prepare(`${insert} WHERE id > ? AND id <= ?`).run(after, last);
        this.setMeta("facts_after", last);
      } else {
        this.db.prepare(`${insert} WHERE id > ?`).run(after);
        this.db.prepare("DELETE FROM case_law_meta WHERE key = 'facts_after'").run();
        this.setMeta("facts_done", "1");
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return !this.factsReady();
  }

  semanticBaseIds(): Set<string> {
    const ids = new Set<string>();
    for (const row of this.db.prepare("SELECT id FROM doc_facts WHERE base = 1").iterate() as Iterable<{ id: string }>) ids.add(row.id);
    return ids;
  }

  semanticCount(scope: "BASE" | "FULL" = "BASE"): number {
    return (this.db.prepare(scope === "BASE" ? "SELECT COUNT(*) AS n FROM doc_facts WHERE base = 1" : "SELECT COUNT(*) AS n FROM documents").get() as { n: number }).n;
  }

  *passages(after = "", scope: "BASE" | "FULL" = "FULL"): Generator<{ id: string; passage: string }> {
    const rows = this.db.prepare(
      scope === "BASE"
        ? "SELECT d.id, d.card, substr(d.text, 1, 1500) AS head FROM doc_facts f JOIN documents d ON d.id = f.id WHERE f.base = 1 AND f.id > ? ORDER BY f.id"
        : "SELECT id, card, substr(text, 1, 1500) AS head FROM documents WHERE id > ? ORDER BY id"
    ).iterate(after) as Iterable<{ id: string; card: string; head: string | null }>;
    for (const row of rows) {
      const card = JSON.parse(row.card) as CaseLawCard;
      const passage = [card.court, card.signatures.join(", "), card.kind, card.keywords.join(", "), card.summary, row.head].filter(Boolean).join(". ");
      // Cut by code points, not UTF-16 units: a surrogate pair cut in half makes the embedder reject the batch.
      yield { id: row.id, passage: Array.from(passage.replace(/\s+/gu, " ")).slice(0, 2000).join("") };
    }
  }

  /**
   * Documents whose text names a provision ("art. 16 ust. 1 pkt 4"), newest first: an FTS5 phrase
   * on the text column (indexed, so it answers on a large database), at most `limit` with their text.
   */
  withProvision(provision: string, options: { sources?: readonly CaseLawSource[]; from?: string; to?: string; limit?: number } = {}): Array<{ card: CaseLawCard; text: string | null }> {
    const words = (value: string) => value.toLocaleLowerCase("pl").replace(/[^\p{L}\d⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, " ").trim();
    const written = words(rulingSuperscripts(provision));
    const tokens = words(caretSuperscripts(provision).normalize("NFKC"));
    // The index as a ruling prints it: "385¹", "385[1]" (two words of the search), "3851".
    const lost = flattenedNumber(written.split(" ")[1] ?? "");
    const phrases = [...new Set([tokens, written, ...(lost ? [["art", lost, ...written.split(" ").slice(2)].join(" ")] : [])])];
    if (!/^art \d/u.test(tokens)) return [];
    const limit = Math.max(1, Math.min(200, options.limit ?? 60));
    const where: string[] = ["d.text IS NOT NULL"];
    const args: Array<string | number> = [];
    if (options.sources?.length) {
      where.push(`d.source IN (${options.sources.map(() => "?").join(",")})`);
      args.push(...options.sources);
    }
    if (options.from) { where.push("d.date >= ?"); args.push(options.from); }
    if (options.to) { where.push("d.date <= ?"); args.push(options.to); }
    const rows = this.fts
      ? (this.db.prepare(`SELECT d.card, d.text FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ? AND ${where.join(" AND ")} ORDER BY d.date DESC LIMIT ?`).all(`text : (${phrases.map((phrase) => `"${phrase}"`).join(" OR ")})`, ...args, limit) as Array<{ card: string; text: string | null }>)
      : (this.db.prepare(`SELECT d.card, d.text FROM documents d WHERE d.text LIKE ? AND ${where.join(" AND ")} ORDER BY d.date DESC LIMIT ?`).all(`%art. ${tokens.split(" ")[1]}%`, ...args, limit) as Array<{ card: string; text: string | null }>);
    return rows.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, text: row.text }));
  }

  /** The provisions a document names (case-law-selection.ts), replacing what was held for it. */
  private indexProvisions(id: string, court: string, text: string | null, bases: readonly string[] = []): void {
    this.db.prepare("DELETE FROM provisions WHERE id = ?").run(id);
    const insert = this.db.prepare("INSERT OR REPLACE INTO provisions (id, key, act, kind, own, change) VALUES (?, ?, ?, ?, ?, ?)");
    // The provisions the base itself assigns to the ruling (its legal bases) count with the text's.
    // A publication ("Dz.U. 2002 nr 153 poz 1270") is the act the rulings' own texts name with it:
    // each ruling votes once, the act with most votes (two at least) wins.
    this.db.prepare("DELETE FROM publication_votes WHERE id = ?").run(id);
    for (const vote of bases.length ? publicationActs(bases, text) : []) this.db.prepare("INSERT OR REPLACE INTO publication_votes (publication, id, act) VALUES (?, ?, ?)").run(vote.publication, id, vote.act);
    const entries = mergeIndexEntries(text ? provisionIndexEntries(text, court) : [], bases.length ? basisIndexEntries(bases, text, (publication) => this.publicationAct(publication)) : []);
    for (const entry of entries) insert.run(id, entry.key, entry.act ?? "", entry.kind, entry.own ? 1 : 0, entry.change ?? "");
    this.db.prepare("INSERT OR IGNORE INTO provisions_done (id) VALUES (?)").run(id);
  }

  /** The act the rulings' texts name with a publication (most votes, two at least); null when unknown. */
  publicationAct(publication: string): string | null {
    if (this.actResolver) return this.actResolver(publication);
    const row = this.db.prepare("SELECT act, COUNT(*) AS n FROM publication_votes WHERE publication = ? GROUP BY act ORDER BY n DESC LIMIT 1").get(publication) as { act: string; n: number } | undefined;
    return row && row.n >= 2 ? row.act : publishedAs(publication);
  }

  /** This file's votes for the act of a publication. */
  publicationVotes(publication: string): Array<{ act: string; n: number }> {
    return (this.db.prepare("SELECT act, COUNT(*) AS n FROM publication_votes WHERE publication = ? GROUP BY act").all(publication) as Array<{ act: string; n: number }>).map((row) => ({ act: row.act, n: Number(row.n) }));
  }

  /** Index entries still keyed by a publication now known as an act move to the act; returns how many moved. */
  relinkPublications(): number {
    const pending = this.db.prepare("SELECT DISTINCT act FROM provisions WHERE act LIKE 'dz.u. %'").all() as Array<{ act: string }>;
    let moved = 0;
    for (const { act: publication } of pending) {
      const act = this.publicationAct(publication);
      if (!act) continue;
      moved += Number(this.db.prepare("UPDATE OR REPLACE provisions SET act = ? WHERE act = ?").run(act, publication).changes);
    }
    return moved;
  }

  /**
   * Indexes the provisions of documents held before the index existed, at most `limit` per call
   * (the sync calls it after each run, so a large database is indexed in parts); returns how many
   * were indexed and whether any remain.
   */
  backfillProvisions(limit = 500): { indexed: number; remaining: boolean } {
    // From where the last call stopped (by id), so a large database is not scanned again each time;
    // at the end one more pass from the start catches documents stored meanwhile without an index.
    const rows = this.db.prepare("SELECT d.id, d.card, d.text FROM documents d WHERE d.id > ? AND NOT EXISTS (SELECT 1 FROM provisions_done p WHERE p.id = d.id) ORDER BY d.id LIMIT ?").all(this.backfillFrom, limit + 1) as Array<{ id: string; card: string; text: string | null }>;
    const batch = rows.slice(0, limit);
    if (!batch.length) {
      if (this.backfillFrom) {
        this.backfillFrom = "";
        return { indexed: 0, remaining: true };
      }
      this.allIndexed = true;
      this.relinkPublications();
      return { indexed: 0, remaining: false };
    }
    this.backfillFrom = batch.at(-1)!.id;
    this.db.exec("BEGIN");
    try {
      for (const row of batch) {
        const card = JSON.parse(row.card) as CaseLawCard;
        this.indexProvisions(row.id, card.court, row.text, card.legalBases ?? []);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return { indexed: batch.length, remaining: true };
  }

  /** Whether every held document has its provisions indexed (once true it stays: upsert indexes what it stores). */
  provisionsIndexed(): boolean {
    if (!this.allIndexed) this.allIndexed = !this.db.prepare("SELECT 1 FROM documents d LEFT JOIN provisions_done p ON p.id = d.id WHERE p.id IS NULL LIMIT 1").get();
    return this.allIndexed;
  }

  private provisionWhere(key: string, options: ProvisionQuery): { sql: string; args: Array<string | number> } {
    // The key is the prefix of its sub-units' keys ("16 ust 1 " holds "16 ust 1 pkt 4 "): an index range.
    // "385¹ " also as the rulings that lost the index print it ("3851 ").
    const [article, ...units] = key.split(" ");
    const flat = flattenedNumber(article!);
    const keys = flat ? [key, [flat, ...units].join(" ")] : [key];
    const where = [`(${keys.map(() => "p.key >= ? AND p.key < ?").join(" OR ")})`];
    const args: Array<string | number> = keys.flatMap((item) => [item, `${item}\uffff`]);
    if (options.act) { where.push("p.act = ?"); args.push(options.act); }
    if (options.own) where.push("p.own = 1");
    if (options.kinds?.length) { where.push(`p.kind IN (${options.kinds.map(() => "?").join(",")})`); args.push(...options.kinds); }
    if (options.changes?.length) { where.push(`p.change IN (${options.changes.map(() => "?").join(",")})`); args.push(...options.changes); }
    if (options.sources?.length) { where.push(`d.source IN (${options.sources.map(() => "?").join(",")})`); args.push(...options.sources); }
    if (options.from) { where.push("d.date >= ?"); args.push(options.from); }
    if (options.to) { where.push("d.date <= ?"); args.push(options.to); }
    return { sql: where.join(" AND "), args };
  }

  /** Documents that name a provision (by its index key, provisionKey()), newest first, with their text. */
  byProvision(key: string, options: ProvisionQuery & { limit?: number } = {}): Array<{ card: CaseLawCard; text: string | null }> {
    const { sql, args } = this.provisionWhere(key, options);
    const limit = Math.max(1, Math.min(200, options.limit ?? 60));
    const rows = this.db.prepare(`SELECT d.card, d.text FROM documents d WHERE d.id IN (SELECT DISTINCT p.id FROM provisions p JOIN documents d ON d.id = p.id WHERE ${sql}) ORDER BY d.date DESC LIMIT ?`).all(...args, limit) as Array<{ card: string; text: string | null }>;
    return rows.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, text: row.text }));
  }

  /**
   * Full-text search over cards and texts (FTS5; without it, signatures and keywords only). The
   * filters are part of the query, not applied to its first hits: on a large database the top
   * hits of one source used to crowd out another asked for (bases=["KIO"] gave nothing while KIO
   * held hits).
   */
  searchRanked(query: string, limit = 20, filters: SearchFilters = {}): Array<{ card: CaseLawCard; rank: number }> {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filters.sources?.length) { where.push(`d.source IN (${filters.sources.map(() => "?").join(",")})`); args.push(...filters.sources); }
    if (filters.from) { where.push("d.date >= ?"); args.push(filters.from); }
    if (filters.to) { where.push("d.date <= ?"); args.push(filters.to); }
    if (filters.kind) { where.push("lower(json_extract(d.card, '$.kind')) LIKE ?"); args.push(`%${filters.kind.toLocaleLowerCase("pl")}%`); }
    // A stable order, so that the next page continues this one.
    const order = filters.newest ? "d.date DESC, d.id" : "rank, d.id";
    const offset = Math.max(0, Math.floor(filters.offset ?? 0));
    if (this.fts) {
      // "385¹" is one word of the index, "385[1]" two and "3851" another: each finds the same article.
      const terms = nfkcKeepingSuperscripts(rulingSuperscripts(query)).split(/\s+/u).map((term) => term.replace(/["*^():]/gu, "")).filter((term) => term.length > 1).map((term) => {
        if (!/\d[a-z]{0,3}[⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(term)) return `"${term}"`;
        const lost = flattenedNumber(term);
        return `("${term}" OR "${term.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, (digits) => ` ${digits.normalize("NFKC")}`)}"${lost ? ` OR "${lost}"` : ""})`;
      }).join(" AND ");
      if (!terms) return [];
      const excluded = (filters.exclude ?? []).map((term) => term.normalize("NFKC").replace(/["*^():\s]/gu, "")).filter((term) => term.length > 1).map((term) => ` NOT "${term}"`).join("");
      const rows = this.db.prepare(`SELECT d.card, f.rank AS r FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ?${where.length ? ` AND ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ? OFFSET ?`).all(excluded ? `(${terms})${excluded}` : terms, ...args, limit, offset) as Array<{ card: string; r: number }>;
      return rows.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, rank: Number(row.r) }));
    }
    const rows = this.db.prepare(`SELECT d.card FROM documents d WHERE d.card LIKE ?${where.length ? ` AND ${where.join(" AND ")}` : ""}${filters.newest ? ` ORDER BY ${order}` : " ORDER BY d.id"} LIMIT ? OFFSET ?`).all(`%${query}%`, ...args, limit, offset) as Array<{ card: string }>;
    return rows.map((row) => JSON.parse(row.card) as CaseLawCard).filter((card) => !(filters.exclude ?? []).some((term) => JSON.stringify(card).toLocaleLowerCase("pl").includes(term.toLocaleLowerCase("pl")))).map((card) => ({ card, rank: 0 }));
  }

  /** The cards of documents by id (those this file holds). */
  cards(ids: readonly string[]): CaseLawCard[] {
    if (!ids.length) return [];
    return (this.db.prepare(`SELECT card FROM documents WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as Array<{ card: string }>).map((row) => JSON.parse(row.card) as CaseLawCard);
  }

  /** Of the given ids, those whose card or text holds any of the words (the excluded words of a search). */
  holdingAny(terms: readonly string[], ids: readonly string[]): string[] {
    if (!terms.length || !ids.length) return [];
    const marks = ids.map(() => "?").join(",");
    return this.fts
      ? (this.db.prepare(`SELECT id FROM documents_fts WHERE documents_fts MATCH ? AND id IN (${marks})`).all(terms.map((term) => `"${term}"`).join(" OR "), ...ids) as Array<{ id: string }>).map((row) => row.id)
      : (this.db.prepare(`SELECT id, card, text FROM documents WHERE id IN (${marks})`).all(...ids) as Array<{ id: string; card: string; text: string | null }>)
          .filter((row) => terms.some((term) => `${row.card} ${row.text ?? ""}`.toLocaleLowerCase("pl").includes(term.toLocaleLowerCase("pl")))).map((row) => row.id);
  }

  /** What a held document cites, and its own signatures (normalised); null when not held here. */
  linksOf(id: string): { cites: CaseLawLink[]; signatures: string[] } | null {
    const card = this.db.prepare("SELECT card FROM documents WHERE id = ?").get(id) as { card: string } | undefined;
    if (!card) return null;
    const cites = this.db.prepare("SELECT kind, target, label FROM links WHERE id = ?").all(id) as Array<{ kind: CaseLawLink["kind"]; target: string; label: string | null }>;
    return { cites, signatures: (JSON.parse(card.card) as CaseLawCard).signatures.map(normalizeSignature) };
  }

  /** The held documents citing any of the signatures (case citations and the lower court's ruling). */
  citing(targets: readonly string[]): Array<{ id: string; signatures: string[] }> {
    if (!targets.length) return [];
    return (this.db.prepare(`SELECT DISTINCT l.id, d.card FROM links l JOIN documents d ON d.id = l.id WHERE l.kind IN ('CITES_CASE', 'LOWER_COURT') AND l.target IN (${targets.map(() => "?").join(",")})`).all(...targets) as Array<{ id: string; card: string }>)
      .map((row) => ({ id: row.id, signatures: (JSON.parse(row.card) as CaseLawCard).signatures }));
  }

  /** Whether the file holds any document. */
  holdsAny(): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents LIMIT 1").get());
  }

  /** Whether the file holds a document by id. */
  holdsId(id: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents WHERE id = ?").get(id));
  }

  /**
   * Keys (normalised signature and date) held by more than one document of this file: where the
   * same ruling may be held twice (deduplication inspection, case-law-dedup.ts). Read only.
   */
  duplicateKeys(): Array<{ signature: string; date: string }> {
    const keys: Array<{ signature: string; date: string }> = [];
    for (let page = this.duplicateKeyPage("", DUPLICATE_KEY_PAGE_ROWS); ; page = this.duplicateKeyPage(page.next!, DUPLICATE_KEY_PAGE_ROWS)) {
      keys.push(...page.keys);
      if (page.next === null) return keys;
    }
  }

  /**
   * One slice of duplicateKeys: the signature index read in order from `after`, `rows` entries at a
   * time, so a base of millions is inspected between other requests (one GROUP BY over the whole
   * join held the runtime past the desktop's 120 s: os error 10060, user 2026-12-17). `next` is the
   * last signature read in full, null at the end.
   */
  duplicateKeyPage(after: string, rows: number): { keys: Array<{ signature: string; date: string }>; next: string | null } {
    const read = this.db.prepare("SELECT signature FROM signatures WHERE signature > ? ORDER BY signature LIMIT ?").all(after, rows) as Array<{ signature: string }>;
    if (!read.length) return { keys: [], next: null };
    // The last signature's entries may go on past the slice: it is read whole by the next one,
    // unless it alone fills the slice (then it is held by more than one document anyway).
    let end = read.length;
    if (read.length === rows) {
      const last = read[read.length - 1]!.signature;
      while (end > 0 && read[end - 1]!.signature === last) end -= 1;
      if (end === 0) end = read.length;
    }
    const repeated: string[] = [];
    for (let index = 0; index < end; ) {
      let to = index + 1;
      while (to < end && read[to]!.signature === read[index]!.signature) to += 1;
      if (to - index > 1 || (end === read.length && read.length === rows && index === 0 && to === end)) repeated.push(read[index]!.signature);
      index = to;
    }
    const dates = this.db.prepare(
      "SELECT d.date AS date FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date IS NOT NULL GROUP BY d.date HAVING COUNT(DISTINCT d.id) > 1"
    );
    const keys = repeated.flatMap((signature) => (dates.all(signature) as Array<{ date: string }>).map((row) => ({ signature, date: row.date })));
    return { keys, next: read[end - 1]!.signature };
  }

  /** The documents held under one normalised signature and date, with their texts (deduplication). */
  keyDocuments(signature: string, date: string): DedupDocument[] {
    return (this.db
      .prepare("SELECT d.id, d.source, d.card, d.text, d.fetched_at FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ?")
      .all(signature, date) as Array<{ id: string; source: string; card: string; text: string | null; fetched_at: string }>)
      .map((row) => dedupDocument(row));
  }

  /** One held document with its text, or null (deduplication re-checks a report against it). */
  dedupDocument(id: string): DedupDocument | null {
    const row = this.db.prepare("SELECT id, source, card, text, fetched_at FROM documents WHERE id = ?").get(id) as { id: string; source: string; card: string; text: string | null; fetched_at: string } | undefined;
    return row ? dedupDocument(row) : null;
  }

  /** The first ids of a source (a portion to move to its own file). */
  idsOf(source: string, limit: number): string[] {
    return (this.db.prepare("SELECT id FROM documents WHERE id >= ? AND id < ? ORDER BY id LIMIT ?").all(`${source}:`, `${source};`, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  /** The sources of the documents held (by their stored column; a source no longer known included). */
  heldSources(): string[] {
    const found: string[] = [];
    let after = "";
    // One index probe per source (the id starts with the source), not a scan of every row.
    for (;;) {
      const row = this.db.prepare("SELECT id FROM documents WHERE id > ? ORDER BY id LIMIT 1").get(after) as { id: string } | undefined;
      if (!row) return found;
      const source = row.id.slice(0, Math.max(0, row.id.indexOf(":")));
      found.push(source);
      after = `${source};`;
    }
  }

  /** The stored rows of documents, to move them to another file (moveInto). */
  rows(ids: readonly string[]): CaseLawRows[] {
    const doc = this.db.prepare("SELECT id, source, source_id, card, text, text_sha256, modified, date, fetched_at FROM documents WHERE id = ?");
    const signatures = this.db.prepare("SELECT signature FROM signatures WHERE id = ?");
    const links = this.db.prepare("SELECT kind, target, label FROM links WHERE id = ?");
    const provisions = this.db.prepare("SELECT key, act, kind, own, change FROM provisions WHERE id = ?");
    const done = this.db.prepare("SELECT 1 FROM provisions_done WHERE id = ?");
    const votes = this.db.prepare("SELECT publication, act FROM publication_votes WHERE id = ?");
    const out: CaseLawRows[] = [];
    for (const id of ids) {
      const row = doc.get(id) as CaseLawRows["document"] | undefined;
      if (!row) continue;
      out.push({
        document: { ...row },
        signatures: (signatures.all(id) as Array<{ signature: string }>).map((item) => item.signature),
        links: (links.all(id) as CaseLawRows["links"]).map((item) => ({ ...item })),
        provisions: (provisions.all(id) as CaseLawRows["provisions"]).map((item) => ({ ...item })),
        indexed: Boolean(done.get(id)),
        votes: (votes.all(id) as CaseLawRows["votes"]).map((item) => ({ ...item }))
      });
    }
    return out;
  }

  /** Stores moved rows as they were (a document already held here is kept: it is the newer one). */
  putRows(rows: readonly CaseLawRows[]): void {
    const has = this.db.prepare("SELECT 1 FROM documents WHERE id = ?");
    const doc = this.db.prepare("INSERT INTO documents (id, source, source_id, card, text, text_sha256, modified, date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const signature = this.db.prepare("INSERT OR IGNORE INTO signatures (signature, id) VALUES (?, ?)");
    const link = this.db.prepare("INSERT OR IGNORE INTO links (id, kind, target, label) VALUES (?, ?, ?, ?)");
    const provision = this.db.prepare("INSERT OR REPLACE INTO provisions (id, key, act, kind, own, change) VALUES (?, ?, ?, ?, ?, ?)");
    const done = this.db.prepare("INSERT OR IGNORE INTO provisions_done (id) VALUES (?)");
    const vote = this.db.prepare("INSERT OR REPLACE INTO publication_votes (publication, id, act) VALUES (?, ?, ?)");
    const facts = this.db.prepare(`INSERT OR REPLACE INTO doc_facts (id, source, court, origin, date_key, base) SELECT id, source, json_extract(card, '$.court'), json_extract(card, '$.origin'), COALESCE(date, ''), ${SEMANTIC_BASE_SQL} FROM documents WHERE id = ?`);
    const fts = this.fts ? this.db.prepare("INSERT INTO documents_fts (id, signatures, keywords, summary, text) VALUES (?, ?, ?, ?, ?)") : null;
    const ftsRow = this.db.prepare("INSERT OR REPLACE INTO fts_rows (id, fts_rowid) VALUES (?, ?)");
    this.db.exec("BEGIN");
    try {
      for (const row of rows) {
        const d = row.document;
        if (has.get(d.id)) continue;
        doc.run(d.id, d.source, d.source_id, d.card, d.text, d.text_sha256, d.modified, d.date, d.fetched_at);
        for (const item of row.signatures) signature.run(item, d.id);
        for (const item of row.links) link.run(d.id, item.kind, item.target, item.label);
        for (const item of row.provisions) provision.run(d.id, item.key, item.act, item.kind, item.own, item.change);
        if (row.indexed) done.run(d.id);
        for (const item of row.votes) vote.run(item.publication, d.id, item.act);
        facts.run(d.id);
        if (fts) {
          const card = JSON.parse(d.card) as CaseLawCard;
          const inserted = fts.run(d.id, (card.signatures ?? []).join(" "), (card.keywords ?? []).join(" "), card.summary ?? "", d.text ?? "");
          ftsRow.run(d.id, Number(inserted.lastInsertRowid));
        }
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Deletes moved documents from the old catalogue. Their full-text rows stay (a search joins the
   * documents, so they are not found): the whole old file is replaced once empty (splitStep).
   */
  deleteRows(ids: readonly string[]): void {
    const deletes = ["signatures", "links", "provisions", "provisions_done", "publication_votes", "doc_facts", "fts_rows", "documents"].map((table) => this.db.prepare(`DELETE FROM ${table} WHERE id = ?`));
    this.db.exec("BEGIN");
    try {
      for (const id of ids) for (const statement of deletes) statement.run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** The synchronisation state rows as stored (to carry them to a new catalogue). */
  stateRows(): Array<{ source: string; cursor: string; updated_at: string }> {
    return (this.db.prepare("SELECT source, cursor, updated_at FROM sync_state").all() as Array<{ source: string; cursor: string; updated_at: string }>).map((row) => ({ ...row }));
  }

  putStateRows(rows: ReadonlyArray<{ source: string; cursor: string; updated_at: string }>): void {
    const put = this.db.prepare("INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)");
    for (const row of rows) put.run(row.source, row.cursor, row.updated_at);
  }

  /** A meta value of the file (case_law_meta). */
  metaValue(key: string): string | null {
    return this.meta(key);
  }

  setMetaValue(key: string, value: string): void {
    this.setMeta(key, value);
  }

  /** The candidates for the most cited of a provision line: this file's own most cited (by its links). */
  provisionStats(key: string, options: ProvisionQuery = {}): ProvisionStats {
    const { sql, args } = this.provisionWhere(key, options);
    const base = `FROM provisions p JOIN documents d ON d.id = p.id WHERE ${sql}`;
    const totals = this.db.prepare(`SELECT COUNT(DISTINCT p.id) AS total, COUNT(DISTINCT CASE WHEN p.own = 1 THEN p.id END) AS own ${base}`).get(...args) as { total: number; own: number };
    const kinds = this.db.prepare(`SELECT p.kind AS kind, COUNT(DISTINCT p.id) AS n ${base} GROUP BY p.kind`).all(...args) as Array<{ kind: string; n: number }>;
    const changes = this.db.prepare(`SELECT p.change AS change, COUNT(DISTINCT p.id) AS n ${base} AND p.change <> '' GROUP BY p.change`).all(...args) as Array<{ change: string; n: number }>;
    const years = this.db.prepare(`SELECT substr(d.date, 1, 4) AS year, COUNT(DISTINCT p.id) AS n ${base} AND d.date IS NOT NULL GROUP BY year`).all(...args) as Array<{ year: string; n: number }>;
    const courts = this.db.prepare(`SELECT json_extract(d.card, '$.court') AS court, COUNT(DISTINCT p.id) AS n ${base} GROUP BY court`).all(...args) as Array<{ court: string; n: number }>;
    const cited = this.db.prepare(
      `SELECT d.id AS id, d.card AS card, (SELECT COUNT(DISTINCT l.id) FROM signatures s JOIN links l ON l.target = s.signature AND l.kind IN ('CITES_CASE', 'LOWER_COURT') WHERE s.id = d.id) AS citedBy
       FROM documents d WHERE d.id IN (SELECT p.id ${base} AND p.own = 1) AND d.source <> 'SAOS' ORDER BY citedBy DESC, d.date DESC LIMIT 5`
    ).all(...args) as Array<{ id: string; card: string; citedBy: number }>;
    return {
      total: Number(totals.total),
      own: Number(totals.own),
      kinds: kinds.map((row) => [row.kind, Number(row.n)] as const),
      changes: changes.map((row) => [row.change, Number(row.n)] as const),
      years: years.map((row) => [row.year, Number(row.n)] as const),
      courts: courts.map((row) => [String(row.court ?? ""), Number(row.n)] as const),
      cited: cited.map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, citedBy: Number(row.citedBy) }))
    };
  }

  /** The ids of held documents citing any of the signatures (to count citations across the files). */
  citingIds(targets: readonly string[]): string[] {
    if (!targets.length) return [];
    return (this.db.prepare(`SELECT DISTINCT id FROM links WHERE kind IN ('CITES_CASE', 'LOWER_COURT') AND target IN (${targets.map(() => "?").join(",")})`).all(...targets) as Array<{ id: string }>).map((row) => row.id);
  }

  /** Package lines of the file's documents, by id. */
  *documentLines(sources: readonly CaseLawSource[] | null): Generator<{ id: string; line: string }> {
    const where = sources ? `WHERE source IN (${sources.map(() => "?").join(",")})` : "";
    const rows = this.db.prepare(`SELECT id, card, text FROM documents ${where} ORDER BY id`).iterate(...(sources ?? []));
    const links = this.db.prepare("SELECT kind, target, label FROM links WHERE id = ?");
    for (const row of rows as Iterable<{ id: string; card: string; text: string | null }>) {
      yield { id: row.id, line: JSON.stringify({ card: JSON.parse(row.card), text: row.text, links: links.all(row.id) }) };
    }
  }

  /** Every synchronisation state held in this file. */
  states(): Array<{ source: string; cursor: string }> {
    return this.db.prepare("SELECT source, cursor FROM sync_state").all() as Array<{ source: string; cursor: string }>;
  }


  /** The texts of documents by id (for reading what a hit is about without its whole card). */
  texts(ids: readonly string[]): Map<string, string> {
    if (!ids.length) return new Map();
    const rows = this.db.prepare(`SELECT id, text FROM documents WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as Array<{ id: string; text: string | null }>;
    return new Map(rows.filter((row) => row.text).map((row) => [row.id, row.text!]));
  }

  count(source?: CaseLawSource): number {
    // By the id's prefix ("SN:..."): a range of the primary key, not a scan of every row.
    const row = (source ? this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE id >= ? AND id < ?").get(`${source}:`, `${source};`) : this.db.prepare("SELECT COUNT(*) AS n FROM documents").get()) as { n: number };
    return row.n;
  }

  /** Documents per issuing body (court, chamber) of a source, most first. */
  courts(source: CaseLawSource): Array<{ court: string; documents: number }> {
    return this.db
      .prepare(this.factsReady()
        ? "SELECT court, COUNT(*) AS documents FROM doc_facts WHERE source = ? GROUP BY court ORDER BY documents DESC"
        : "SELECT json_extract(card, '$.court') AS court, COUNT(*) AS documents FROM documents WHERE source = ? GROUP BY court ORDER BY documents DESC")
      .all(source)
      .map((row) => ({ court: String((row as { court: unknown }).court ?? ""), documents: Number((row as { documents: number }).documents) }));
  }

  /** A page of a source's documents (optionally one body's), newest first. */
  list(source: CaseLawSource, court: string | null, offset: number, limit: number): { total: number; cards: CaseLawCard[] } {
    if (this.factsReady()) {
      const where = court ? "source = ? AND court = ?" : "source = ?";
      const args = court ? [source, court] : [source];
      const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM doc_facts WHERE ${where}`).get(...args) as { n: number }).n);
      const ids = (this.db.prepare(`SELECT id FROM doc_facts WHERE ${where} ORDER BY date_key DESC, id LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<{ id: string }>).map((row) => row.id);
      const card = this.db.prepare("SELECT card FROM documents WHERE id = ?");
      const cards = ids.map((id) => (card.get(id) as { card: string } | undefined)?.card).filter((text): text is string => Boolean(text));
      return { total, cards: cards.map((text) => JSON.parse(text) as CaseLawCard) };
    }
    const where = court ? "source = ? AND json_extract(card, '$.court') = ?" : "source = ?";
    const args = court ? [source, court] : [source];
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM documents WHERE ${where}`).get(...args) as { n: number }).n);
    const rows = this.db.prepare(`SELECT card FROM documents WHERE ${where} ORDER BY date IS NULL, date DESC, id LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<{ card: string }>;
    return { total, cards: rows.map((row) => JSON.parse(row.card) as CaseLawCard) };
  }

  /**
   * Removes a source's documents (with their signatures, links and full-text rows) and its
   * synchronisation state ("SOURCE" and "SOURCE:..." keys): the next build starts from the
   * beginning (user 2026-12-03: a reset after a failure). Returns the number of documents removed.
   */
  resetSource(source: CaseLawSource): number {
    const removed = this.count(source);
    const ids = "SELECT id FROM documents WHERE source = ?";
    this.db.exec("BEGIN");
    try {
      this.db.prepare(`DELETE FROM signatures WHERE id IN (${ids})`).run(source);
      this.db.prepare(`DELETE FROM links WHERE id IN (${ids})`).run(source);
      this.db.prepare(`DELETE FROM provisions WHERE id IN (${ids})`).run(source);
      this.db.prepare(`DELETE FROM provisions_done WHERE id IN (${ids})`).run(source);
      this.db.prepare(`DELETE FROM publication_votes WHERE id IN (${ids})`).run(source);
      this.db.prepare(`DELETE FROM fts_rows WHERE id IN (${ids})`).run(source);
      this.db.prepare("DELETE FROM doc_facts WHERE source = ?").run(source);
      if (this.fts) this.db.prepare(`DELETE FROM documents_fts WHERE id IN (${ids})`).run(source);
      this.db.prepare("DELETE FROM documents WHERE source = ?").run(source);
      this.db.prepare("DELETE FROM sync_state WHERE source = ? OR substr(source, 1, length(?) + 1) = ? || ':'").run(source, source, source);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return removed;
  }

  /** Removes one document with its signatures, links, provisions and full-text row; false when not held. */
  removeDocument(id: string): boolean {
    if (!this.db.prepare("SELECT 1 FROM documents WHERE id = ?").get(id)) return false;
    this.db.exec("BEGIN");
    try {
      for (const table of ["signatures", "links", "provisions", "provisions_done", "publication_votes", "doc_facts"]) this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      if (this.fts) {
        this.deleteFtsRow(id);
      }
      this.db.prepare("DELETE FROM fts_rows WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM documents WHERE id = ?").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return true;
  }

  /** Whether a document of this source is held as read from the source itself (a copy does not count: it is read again). */
  has(source: CaseLawSource, sourceId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents WHERE id = ? AND json_extract(card, '$.origin') IS NULL").get(`${source}:${sourceId}`));
  }

  /** Whether a document is held at all, from the source or from a copy of it. */
  holds(source: CaseLawSource, sourceId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM documents WHERE id = ?").get(`${source}:${sourceId}`));
  }

  /** The held document when it came from a copy (the official read compares itself with it). */
  heldCopy(id: string): { card: CaseLawCard; text: string | null } | null {
    const row = this.db.prepare("SELECT card, text FROM documents WHERE id = ? AND json_extract(card, '$.origin') IS NOT NULL").get(id) as { card: string; text: string | null } | undefined;
    return row ? { card: JSON.parse(row.card) as CaseLawCard, text: row.text } : null;
  }

  /** Rulings of a base held only from PrawMi (no official source holds them yet). */
  secondaryCount(source: CaseLawSource): number {
    if (this.factsReady()) return (this.db.prepare("SELECT COUNT(*) AS n FROM doc_facts WHERE source = ? AND origin = 'prawmi'").get(source) as { n: number }).n;
    return (this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE source = ? AND json_extract(card, '$.origin') = 'prawmi'").get(source) as { n: number }).n;
  }

  /** Documents of a source still held only from a copy (not yet read from the source). */
  copies(source: CaseLawSource): number {
    if (this.factsReady()) return (this.db.prepare("SELECT COUNT(*) AS n FROM doc_facts WHERE source = ? AND origin IS NOT NULL AND origin <> 'prawmi'").get(source) as { n: number }).n;
    return (this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE source = ? AND json_extract(card, '$.origin') IS NOT NULL AND json_extract(card, '$.origin') <> 'prawmi'").get(source) as { n: number }).n;
  }

  /**
   * Documents of a source dated in a period (both days included), PrawMi's left out: the source's
   * own count is compared with it (case-law-gaps.ts). Needs the facts table (factsReady).
   */
  countBetween(source: CaseLawSource, from: string, to: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM doc_facts WHERE source = ? AND date_key >= ? AND date_key <= ? AND COALESCE(origin, '') <> 'prawmi'").get(source, from, to) as { n: number }).n;
  }

  /** Documents of a source whose identifier starts so ("LB/2009/", "druk:10/"). */
  countPrefix(source: CaseLawSource, prefix: string): number {
    const from = `${source}:${prefix}`;
    return (this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE id >= ? AND id < ?").get(from, `${from}\uffff`) as { n: number }).n;
  }

  /**
   * Of the next documents of a source by identifier, those whose text is no more than their title;
   * `last` is where the part ended, null at the end of the source.
   */
  titleOnly(source: CaseLawSource, after: string, limit: number): { cards: CaseLawCard[]; last: string | null } {
    const rows = this.db.prepare("SELECT id, card, length(text) AS size FROM documents WHERE id > ? AND id < ? ORDER BY id LIMIT ?").all(after, `${source}:\uffff`, limit) as Array<{ id: string; card: string; size: number | null }>;
    const cards = rows.filter((row) => (row.size ?? 0) < 2_000).map((row) => ({ size: row.size ?? 0, card: JSON.parse(row.card) as CaseLawCard }));
    return { cards: cards.filter(({ size, card }) => size <= (card.summary ?? "").length + 60).map(({ card }) => card), last: rows.at(-1)?.id ?? null };
  }

  /** PrawMi's rulings of a base after an identifier, in order (reconcileSecondary). */
  secondaryIds(source: CaseLawSource, after: string, limit: number): string[] {
    return (this.db.prepare("SELECT id FROM doc_facts WHERE source = ? AND origin = 'prawmi' AND id > ? ORDER BY id LIMIT ?").all(source, after, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  /**
   * CBOSA's rulings held under their page's address ("CBOSA:6447E5BA57"): its capitals and digits
   * come before the identifiers of NSA's file ("CBOSA:nsa142846-137549"), so only they are read.
   * PrawMi's rulings are not among them.
   */
  pageIds(source: CaseLawSource, limit: number): string[] {
    return (this.db.prepare("SELECT id FROM documents WHERE id >= ? AND id < ? AND COALESCE(json_extract(card, '$.origin'), '') <> 'prawmi' LIMIT ?").all(`${source}:`, `${source}:a`, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  pageCount(source: CaseLawSource): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE id >= ? AND id < ? AND COALESCE(json_extract(card, '$.origin'), '') <> 'prawmi'").get(`${source}:`, `${source}:a`) as { n: number }).n;
  }

  /** The rulings of the same base read from its source (or a copy of it) under a signature and date. */
  primaryOf(source: CaseLawSource, signature: string, date: string): Array<{ card: CaseLawCard; text: string | null }> {
    return (this.db
      .prepare("SELECT d.card, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ? AND d.source = ? AND COALESCE(json_extract(d.card, '$.origin'), '') <> 'prawmi'")
      .all(normalizeSignature(signature), date, source) as Array<{ card: string; text: string | null }>)
      .map((row) => ({ card: JSON.parse(row.card) as CaseLawCard, text: row.text }));
  }

  /**
   * The same ruling already held from another official source (same signature and date): the
   * database keeps one copy, e.g. a WSA ruling from CBOSA is not stored again from another base.
   */
  duplicateOf(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, secondaryOrigin = false): string | null {
    if (!date) return null;
    // A secondary base (PrawMi) yields to anything held, a copy of an official base included, in
    // its own court's base too; an official source never yields to it.
    const secondary = secondaryOrigin || SECONDARY_SOURCES.has(source);
    for (const signature of signatures) {
      const rows = this.db
        .prepare(
          secondary
            ? "SELECT d.id, json_extract(d.card, '$.kind') AS kind, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ? AND (d.source <> ? OR ? = 1) AND d.source <> 'SAOS' AND d.source <> 'PRAWMI' AND COALESCE(json_extract(d.card, '$.origin'), '') <> 'prawmi'"
            : "SELECT d.id, json_extract(d.card, '$.kind') AS kind, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ? AND d.source <> ? AND d.source <> 'SAOS' AND d.source <> 'PRAWMI' AND json_extract(d.card, '$.origin') IS NULL"
        )
        .all(...(secondary ? [normalizeSignature(signature), date, source, secondaryOrigin ? 1 : 0] : [normalizeSignature(signature), date, source])) as Array<{ id: string; kind: string | null; text: string | null }>;
      for (const row of rows) {
        if (!sameRulingKind(row.kind, kind)) continue;
        // One signature is used by many courts (I ACa 101/13 in every court of appeal): the texts decide.
        if (this.sameDocument(row.id, row.text, `${source}:(nowy)`, text)) return row.id;
      }
    }
    return null;
  }

  /**
   * Whether two documents with one signature, date and kind are one document, judged by their
   * texts; every comparison is counted (state DUPLICATE_CHECK). Without both texts they are taken
   * as one, as before.
   */
  sameDocument(kept: string, keptText: string | null, other: string, otherText: string | null): boolean {
    const check = this.state<DuplicateCheck>("DUPLICATE_CHECK") ?? emptyDuplicateCheck();
    check.checked += 1;
    let same = true;
    if (!keptText || !otherText) check.untested += 1;
    else {
      const agreement = textAgreement(keptText, otherText);
      const verdict: "identical" | "minor" | "different" = agreement.identical ? "identical" : agreement.contain >= SAME_DOCUMENT_CONTAIN ? "minor" : "different";
      check[verdict] += 1;
      check.last = [...check.last, { kept, other, contain: agreement.contain, dice: agreement.dice, verdict }].slice(-20);
      same = verdict !== "different";
    }
    this.saveState("DUPLICATE_CHECK", check);
    return same;
  }

  /**
   * Removes the secondary bases' copies (PrawMi) of a ruling now held from an official source or
   * from a copy of one (same signature, date, kind and text); returns how many were removed.
   */
  dropSecondary(signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, kept = "(urzędowy)"): number {
    if (!date) return 0;
    let removed = 0;
    for (const signature of signatures) {
      const rows = this.db
        .prepare("SELECT d.id, json_extract(d.card, '$.kind') AS kind, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ? AND (d.source = 'PRAWMI' OR json_extract(d.card, '$.origin') = 'prawmi')")
        .all(normalizeSignature(signature), date) as Array<{ id: string; kind: string | null; text: string | null }>;
      for (const row of rows) {
        if (sameRulingKind(row.kind, kind) && this.sameDocument(kept, text, row.id, row.text)) removed += this.removeDocument(row.id) ? 1 : 0;
      }
    }
    return removed;
  }

  /**
   * Copies (open datasets) of another base holding the same ruling (signature, date, kind, text).
   * The database keeps one text of a ruling: a copy yields to an earlier copy of another base, and
   * an original read from a source removes the other bases' copies of it (user 2026-12-14: "tylko
   * oryginały ... a w przypadku kopii by była tylko jedna kopia"). The copy of the same base is
   * replaced by its original under the same id (upsert).
   */
  otherCopies(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, kept = `${source}:(nowy)`): string[] {
    if (!date) return [];
    const found = new Set<string>();
    for (const signature of signatures) {
      const rows = this.db
        .prepare("SELECT d.id, json_extract(d.card, '$.kind') AS kind, d.text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ? AND d.date = ? AND d.source <> ? AND d.source <> 'SAOS' AND d.source <> 'PRAWMI' AND json_extract(d.card, '$.origin') IS NOT NULL AND json_extract(d.card, '$.origin') <> 'prawmi'")
        .all(normalizeSignature(signature), date, source) as Array<{ id: string; kind: string | null; text: string | null }>;
      for (const row of rows) {
        if (found.has(row.id) || !sameRulingKind(row.kind, kind)) continue;
        // Without both texts two bases' copies are not taken as one: a signature is shared by many courts.
        if (!text || !row.text) continue;
        if (this.sameDocument(kept, text, row.id, row.text)) found.add(row.id);
      }
    }
    return [...found];
  }

  /** Removes the other bases' copies of an original just stored; returns how many were removed. */
  dropOtherCopies(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null, text: string | null, kept: string): number {
    let removed = 0;
    for (const id of this.otherCopies(source, signatures, date, kind, text, kept)) removed += this.removeDocument(id) ? 1 : 0;
    return removed;
  }

  /** Any JSON state of a source's synchronisation (its cursor), saved after every unit of work. */
  state<T>(source: string): T | null {
    if (this.stateOwner) return this.stateOwner.state<T>(source);
    const row = this.db.prepare("SELECT cursor FROM sync_state WHERE source = ?").get(source) as { cursor: string } | undefined;
    return row ? (JSON.parse(row.cursor) as T) : null;
  }

  saveState(source: string, state: unknown): void {
    if (this.stateOwner) return this.stateOwner.saveState(source, state);
    this.db.prepare("INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)").run(source, JSON.stringify(state), new Date().toISOString());
  }

  cursor(source: CaseLawSource): SyncCursor | null {
    if (this.stateOwner) return this.stateOwner.cursor(source);
    const row = this.db.prepare("SELECT cursor FROM sync_state WHERE source = ?").get(source) as { cursor: string } | undefined;
    return row ? (JSON.parse(row.cursor) as SyncCursor) : null;
  }

  saveCursor(source: CaseLawSource, cursor: SyncCursor): void {
    if (this.stateOwner) return this.stateOwner.saveCursor(source, cursor);
    this.db.prepare("INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)").run(source, JSON.stringify(cursor), new Date().toISOString());
  }
}

/** A held document as the deduplication compares it (case-law-dedup.ts). */
export type DedupDocument = {
  id: string;
  source: string;
  origin: string | null;
  kind: string | null;
  court: string;
  signatures: string[];
  date: string | null;
  fetchedAt: string;
  text: string | null;
};

function dedupDocument(row: { id: string; source: string; card: string; text: string | null; fetched_at: string }): DedupDocument {
  const card = JSON.parse(row.card) as CaseLawCard;
  return {
    id: row.id,
    source: row.source,
    origin: card.origin ?? null,
    kind: card.kind ?? null,
    court: card.court ?? "",
    signatures: card.signatures ?? [],
    date: card.date ?? null,
    fetchedAt: card.fetchedAt ?? row.fetched_at,
    text: row.text
  };
}

// ── The database split by kind of document (user 2026-12-15: "podział bazy orzecznictwa i
// interpretacji"): one file of 2.2 million documents made every count, list and reset of the
// whole slow (os error 10060). Each kind is its own SQLite file; the catalogue (case-law.sqlite)
// keeps the synchronisation state and, until they are moved in portions (splitStep), the
// documents stored before the split. A read asks only the files of the sources it wants.

export type CaseLawRows = {
  document: { id: string; source: string; source_id: string; card: string; text: string | null; text_sha256: string | null; modified: string | null; date: string | null; fetched_at: string };
  signatures: string[];
  links: Array<{ kind: string; target: string; label: string | null }>;
  provisions: Array<{ key: string; act: string; kind: string; own: number; change: string }>;
  indexed: boolean;
  votes: Array<{ publication: string; act: string }>;
};

export type ProvisionStats = {
  total: number;
  own: number;
  kinds: Array<readonly [string, number]>;
  changes: Array<readonly [string, number]>;
  years: Array<readonly [string, number]>;
  courts: Array<readonly [string, number]>;
  cited: Array<{ card: CaseLawCard; citedBy: number }>;
};

export type CaseLawGroup = "orzeczenia" | "interpretacje" | "prawo-miejscowe" | "organy" | "sejm";

/** The file of each kind of document. */
export const CASE_LAW_GROUPS: Record<CaseLawGroup, readonly CaseLawSource[]> = {
  orzeczenia: ["SN", "TK", "CBOSA", "SP", "SAOS", "KIO", "WSD", "OSD", "NIL", "PRAWMI"],
  interpretacje: ["EUREKA", "ZUS", "KNF", "RF"],
  "prawo-miejscowe": ["DZU"],
  organy: ["UODO", "UOKIK", "UKE", "URE", "RIO", "KRRIT", "RPO"],
  sejm: ["SEJM"]
};

export const CASE_LAW_CATALOG_FILE = "case-law.sqlite";

export function caseLawGroupOf(source: string): CaseLawGroup {
  for (const [group, sources] of Object.entries(CASE_LAW_GROUPS) as Array<[CaseLawGroup, readonly CaseLawSource[]]>) {
    if (sources.includes(source as CaseLawSource)) return group;
  }
  return "orzeczenia";
}

export const caseLawGroupFile = (group: CaseLawGroup): string => `case-law-${group}.sqlite`;

/** The database's files in a directory that exist (the catalogue first). */
export function caseLawFiles(directory: string): string[] {
  return [CASE_LAW_CATALOG_FILE, ...(Object.keys(CASE_LAW_GROUPS) as CaseLawGroup[]).map(caseLawGroupFile)]
    .map((name) => path.join(directory, name))
    .filter((file) => fs.existsSync(file));
}

/** Whether a directory holds the database (any of its files). */
export const hasCaseLawDatabase = (directory: string): boolean => !lawBaseClosed("PL") && !diskSilent(directory) && caseLawFiles(directory).length > 0;

/** Rows of several files, each sorted by id, as one sequence sorted by id. */
export function* mergedById<T extends { id: string }>(sources: Iterable<T>[]): Generator<T> {
  const iterators = sources.map((source) => source[Symbol.iterator]());
  const heads = iterators.map((iterator) => iterator.next());
  try {
    for (;;) {
      let best = -1;
      for (let index = 0; index < heads.length; index += 1) {
        const head = heads[index]!;
        if (head.done) continue;
        if (best < 0 || head.value.id < (heads[best]!.value as T).id) best = index;
      }
      if (best < 0) return;
      yield heads[best]!.value as T;
      heads[best] = iterators[best]!.next();
    }
  } finally {
    for (const iterator of iterators) iterator.return?.();
  }
}

/** Rows of every file of the database in a directory, by id (the query orders by id), read-only. */
export function* readCaseLawRows<T extends { id: string }>(directory: string, sql: string, ...params: Array<string | number>): Generator<T> {
  const dbs = caseLawFiles(directory).map((file) => new DatabaseSync(file, { readOnly: true }));
  try {
    yield* mergedById(dbs.map((db) => db.prepare(sql).iterate(...params) as Iterable<T>));
  } finally {
    for (const db of dbs) db.close();
  }
}

/** The number of documents in every file of the database in a directory. */
export function caseLawDocumentTotal(directory: string): number {
  let total = 0;
  for (const file of caseLawFiles(directory)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      total += Number((db.prepare("SELECT COUNT(*) AS n FROM documents").get() as { n: number }).n);
    } finally {
      db.close();
    }
  }
  return total;
}

const byDateDesc = (a: CaseLawCard, b: CaseLawCard): number => (b.date ?? "").localeCompare(a.date ?? "") || a.id.localeCompare(b.id);

export type SplitStatus = { done: boolean; remaining: number; blocked: { source: string; neededBytes: number; freeBytes: number } | null };

const freeBytes = (directory: string): number | null => {
  try {
    const stats = fs.statfsSync(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
};

export class CaseLawDatabase {
  static readonly SEMANTIC_BASE_SQL = SEMANTIC_BASE_SQL;
  private catalog: CaseLawFile;
  private readonly parts = new Map<CaseLawGroup, CaseLawFile>();
  /** Whether the catalogue still holds documents stored before the split. */
  private legacy: boolean;
  private bytesPerDocument: number | null = null;
  private blocked: SplitStatus["blocked"] = null;
  private splitQueue: Array<{ source: string; n: number }> | null = null;
  private remaining: number | null = null;
  /** Readings that span awaits (passages, exportLines) still open. */
  private reading = 0;
  readonly fts: boolean;

  constructor(readonly directory: string = defaultCaseLawDbDir()) {
    // A replacement of the catalogue cut short (replaceCatalog): the new one is used when the old
    // one is gone, else it is made again.
    if (diskSilent(directory)) throw new Error("CASE_LAW_DISK_NOT_ANSWERING");
    const next = path.join(directory, `${CASE_LAW_CATALOG_FILE}.next`);
    if (fs.existsSync(next)) {
      if (fs.existsSync(path.join(directory, CASE_LAW_CATALOG_FILE))) fs.rmSync(next, { force: true });
      else fs.renameSync(next, path.join(directory, CASE_LAW_CATALOG_FILE));
    }
    fs.mkdirSync(directory, { recursive: true });
    this.catalog = new CaseLawFile(path.join(directory, CASE_LAW_CATALOG_FILE));
    this.catalog.actResolver = (publication) => this.publicationAct(publication);
    this.fts = this.catalog.fts;
    for (const group of Object.keys(CASE_LAW_GROUPS) as CaseLawGroup[]) {
      if (fs.existsSync(path.join(directory, caseLawGroupFile(group)))) this.part(group);
    }
    this.legacy = this.catalog.holdsAny();
  }

  private part(group: CaseLawGroup): CaseLawFile {
    let file = this.parts.get(group);
    if (!file) {
      file = new CaseLawFile(path.join(this.directory, caseLawGroupFile(group)));
      file.stateOwner = this.catalog;
      file.actResolver = (publication) => this.publicationAct(publication);
      this.parts.set(group, file);
    }
    return file;
  }

  /** The files holding documents (of the given sources; every one without them). */
  private files(sources?: readonly string[] | null): CaseLawFile[] {
    const groups = sources?.length ? new Set(sources.map(caseLawGroupOf)) : null;
    const parts = [...this.parts.entries()].filter(([group]) => !groups || groups.has(group)).map(([, file]) => file);
    return this.legacy ? [this.catalog, ...parts] : parts;
  }

  private holder(id: string): CaseLawFile | null {
    const own = this.parts.get(caseLawGroupOf(id.slice(0, Math.max(0, id.indexOf(":")))));
    if (own?.holdsId(id)) return own;
    if (this.legacy && this.catalog.holdsId(id)) return this.catalog;
    return null;
  }

  private closed = false;

  close(): void {
    this.closed = true;
    this.catalog.close();
    for (const file of this.parts.values()) file.close();
  }

  upsert(card: Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">, text: string | null, links: CaseLawLink[], fetchedAt = new Date().toISOString(), force = false): boolean {
    const id = `${card.source}:${card.sourceId}`;
    // A document stored before the split moves to its file first: the version check compares with it.
    if (this.legacy && this.catalog.holdsId(id)) {
      this.move(caseLawGroupOf(card.source), [id]);
      if (this.remaining !== null) this.remaining -= 1;
    }
    return this.part(caseLawGroupOf(card.source)).upsert(card, text, links, fetchedAt, force);
  }

  private move(group: CaseLawGroup, ids: readonly string[]): void {
    const rows = this.catalog.rows(ids);
    this.part(group).putRows(rows);
    this.catalog.deleteRows(ids);
  }

  /**
   * Moves a portion of the documents stored before the split to their files (smallest source
   * first, so that the sources split even when the disk lacks room for the largest); returns
   * whether any remain. The old file gives its space back only once empty (VACUUM): until then
   * the disk holds the moved documents twice, so a source is moved only when the disk has room.
   */
  splitStep(limit = 200): boolean {
    if (!this.legacy || this.closed) return false;
    // The order is counted once: counting the old file's sources at every portion read millions of index entries.
    this.splitQueue ??= this.catalog.heldSources().map((source) => ({ source, n: this.catalog.count(source as CaseLawSource) })).sort((a, b) => a.n - b.n);
    while (this.splitQueue.length) {
      const next = this.splitQueue[0]!;
      const ids = this.catalog.idsOf(next.source, limit);
      if (!ids.length) {
        this.splitQueue.shift();
        continue;
      }
      if (this.catalog.metaValue("split_source") !== next.source) {
        this.bytesPerDocument ??= fs.statSync(path.join(this.directory, CASE_LAW_CATALOG_FILE)).size / Math.max(1, this.splitQueue.reduce((sum, item) => sum + item.n, 0));
        const needed = Math.ceil(next.n * this.bytesPerDocument * 1.2);
        const free = freeBytes(this.directory);
        if (free !== null && free < needed) {
          this.blocked = { source: next.source, neededBytes: needed, freeBytes: free };
          return true;
        }
        this.catalog.setMetaValue("split_source", next.source);
      }
      this.blocked = null;
      this.move(caseLawGroupOf(next.source), ids);
      if (this.remaining !== null) this.remaining = Math.max(0, this.remaining - ids.length);
      return true;
    }
    // Every source moved: a document left (a source read meanwhile by an older copy) starts the order again.
    this.splitQueue = null;
    // A reading still open on the old file (search by meaning, a package being exported) ends first.
    if (this.catalog.holdsAny() || this.reading > 0) return true;
    this.replaceCatalog();
    this.legacy = false;
    this.blocked = null;
    this.remaining = 0;
    return false;
  }

  /**
   * The emptied old catalogue is replaced by a new one holding only the synchronisation state:
   * dropping its tables or VACUUM read the gigabytes the documents left, for minutes, while the
   * runtime answered nothing. Another process holding the old file open (Windows refuses to delete
   * it) keeps it until the next attempt.
   */
  private replaceCatalog(): void {
    const target = path.join(this.directory, CASE_LAW_CATALOG_FILE);
    const next = `${target}.next`;
    fs.rmSync(next, { force: true });
    const fresh = new CaseLawFile(next);
    fresh.putStateRows(this.catalog.stateRows());
    fresh.close();
    this.catalog.close();
    try {
      for (const suffix of ["-wal", "-shm", ""]) fs.rmSync(`${target}${suffix}`, { force: true });
      fs.renameSync(next, target);
    } finally {
      // The old file when it could not be deleted, else the new one.
      this.catalog = new CaseLawFile(fs.existsSync(target) ? target : next);
      this.catalog.actResolver = (publication) => this.publicationAct(publication);
      for (const part of this.parts.values()) part.stateOwner = this.catalog;
    }
  }

  /** Whether documents stored before the split remain to be moved. */
  splitPending(): boolean {
    return this.legacy && !this.closed;
  }

  /** Whether the move waits for room on the disk (cheap: no counting). */
  splitBlocked(): boolean {
    return this.blocked !== null;
  }

  splitStatus(): SplitStatus {
    if (!this.legacy || this.closed) return { done: true, remaining: 0, blocked: null };
    this.remaining ??= this.catalog.count();
    return { done: false, remaining: this.remaining, blocked: this.blocked };
  }

  bySignature(signature: string): Array<{ card: CaseLawCard; text: string | null }> {
    const seen = new Set<string>();
    return this.files().flatMap((file) => file.bySignature(signature)).filter((item) => !seen.has(item.card.id) && seen.add(item.card.id));
  }

  /** What a document cites, and which held documents cite it (by any of its signatures). */
  related(id: string): { cites: CaseLawLink[]; citedBy: Array<{ id: string; signatures: string[] }> } {
    const own = this.holder(id)?.linksOf(id) ?? null;
    if (!own) return { cites: [], citedBy: [] };
    const seen = new Set<string>();
    const citedBy = own.signatures.length ? this.files().flatMap((file) => file.citing(own.signatures)).filter((item) => !seen.has(item.id) && seen.add(item.id)) : [];
    return { cites: own.cites, citedBy };
  }

  withPhrase(phrase: string, sources: readonly CaseLawSource[], limit = 20): Array<{ card: CaseLawCard; text: string | null }> {
    const out: Array<{ card: CaseLawCard; text: string | null }> = [];
    for (const file of this.files(sources)) {
      if (out.length >= limit) break;
      out.push(...file.withPhrase(phrase, sources, limit - out.length));
    }
    return out;
  }

  /**
   * Search by words fused with search by meaning (ids ranked by the semantic index, best first):
   * Reciprocal Rank Fusion, score = sum of 1 / (60 + rank) over both lists (Cormack, Clarke and
   * Buettcher 2009; the default of Elasticsearch and OpenSearch hybrid search). Without semantic ids
   * it is the search by words.
   */
  searchHybrid(query: string, limit = 20, semanticIds: readonly string[] = [], filters: SearchFilters = {}): CaseLawCard[] {
    const skip = Math.max(0, Math.floor(filters.offset ?? 0));
    if (!semanticIds.length) return this.search(query, limit, filters);
    const lexical = this.search(query, Math.max(limit + skip, 50), { ...filters, offset: 0 });
    const score = new Map<string, number>();
    lexical.forEach((card, rank) => score.set(card.id, (score.get(card.id) ?? 0) + 1 / (60 + rank + 1)));
    semanticIds.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (60 + rank + 1)));
    const byId = new Map<string, CaseLawCard>(lexical.map((card) => [card.id, { ...card, match: "all_words" }]));
    let missing = semanticIds.filter((id) => !byId.has(id));
    // Excluded words apply to the cards found by meaning too (before, such a card came back with the word).
    const excluded = (filters.exclude ?? []).map((term) => term.normalize("NFKC").replace(/["*^():\s]/gu, "")).filter((term) => term.length > 1);
    if (missing.length && excluded.length) {
      const hit = new Set(this.files().flatMap((file) => file.holdingAny(excluded, missing)));
      missing = missing.filter((id) => !hit.has(id));
    }
    for (const card of this.files().flatMap((file) => file.cards(missing))) byId.set(card.id, { ...card, match: "by_meaning" });
    // The cards found by meaning pass the same filters (the semantic index does not know them).
    const passes = (card: CaseLawCard): boolean =>
      (!filters.sources?.length || filters.sources.includes(card.source)) &&
      (!filters.from || (card.date ?? "") >= filters.from) &&
      (!filters.to || (card.date !== null && card.date <= filters.to)) &&
      (!filters.kind || (card.kind ?? "").toLocaleLowerCase("pl").includes(filters.kind.toLocaleLowerCase("pl")));
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)).filter((card): card is CaseLawCard => Boolean(card) && passes(card!));
    if (filters.newest) ranked.sort(byDateDesc);
    return ranked.slice(skip, skip + limit);
  }

  /**
   * Full-text search over the files of the wanted sources: each file's first hits (to the page's
   * end), merged by rank (BM25) or, for the newest, by date.
   */
  search(query: string, limit = 20, filters: SearchFilters = {}): CaseLawCard[] {
    const offset = Math.max(0, Math.floor(filters.offset ?? 0));
    const files = this.files(filters.sources);
    if (files.length === 1) return files[0]!.searchRanked(query, limit, filters).map((item) => item.card);
    const hits = files.flatMap((file) => file.searchRanked(query, limit + offset, { ...filters, offset: 0 }));
    hits.sort(filters.newest ? (a, b) => byDateDesc(a.card, b.card) : (a, b) => a.rank - b.rank || a.card.id.localeCompare(b.card.id));
    return hits.slice(offset, offset + limit).map((item) => item.card);
  }

  texts(ids: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const file of this.files()) for (const [id, text] of file.texts(ids)) out.set(id, text);
    return out;
  }

  factsReady(): boolean {
    return [this.catalog, ...this.parts.values()].every((file) => file.factsReady());
  }

  backfillFacts(limit = 2_000): boolean {
    const file = [this.catalog, ...this.parts.values()].find((item) => !item.factsReady());
    if (!file) return false;
    file.backfillFacts(limit);
    return !this.factsReady();
  }

  ftsRowsReady(): boolean {
    return [this.catalog, ...this.parts.values()].every((file) => file.ftsRowsReady());
  }

  backfillFtsRows(limit = 5_000): boolean {
    [this.catalog, ...this.parts.values()].find((item) => !item.ftsRowsReady())?.backfillFtsRows(limit);
    return !this.ftsRowsReady();
  }

  semanticBaseIds(): Set<string> {
    const ids = new Set<string>();
    for (const file of this.files(["SN", "TK", "CBOSA"])) for (const id of file.semanticBaseIds()) ids.add(id);
    return ids;
  }

  semanticCount(scope: "BASE" | "FULL" = "BASE"): number {
    return this.files(scope === "BASE" ? ["SN", "TK", "CBOSA"] : null).reduce((sum, file) => sum + file.semanticCount(scope), 0);
  }

  *passages(after = "", scope: "BASE" | "FULL" = "FULL"): Generator<{ id: string; passage: string }> {
    this.reading += 1;
    try {
      yield* mergedById(this.files(scope === "BASE" ? ["SN", "TK", "CBOSA"] : null).map((file) => file.passages(after, scope)));
    } finally {
      this.reading -= 1;
    }
  }

  withProvision(provision: string, options: { sources?: readonly CaseLawSource[]; from?: string; to?: string; limit?: number } = {}): Array<{ card: CaseLawCard; text: string | null }> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 60));
    return this.files(options.sources).flatMap((file) => file.withProvision(provision, options)).sort((a, b) => byDateDesc(a.card, b.card)).slice(0, limit);
  }

  /** The act of a publication by the votes of every file (most votes, two at least); else its known act. */
  publicationAct(publication: string): string | null {
    const votes = new Map<string, number>();
    for (const file of [this.catalog, ...this.parts.values()]) for (const row of file.publicationVotes(publication)) votes.set(row.act, (votes.get(row.act) ?? 0) + row.n);
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    return best && best[1] >= 2 ? best[0] : publishedAs(publication);
  }

  relinkPublications(): number {
    return this.files().reduce((sum, file) => sum + file.relinkPublications(), 0);
  }

  backfillProvisions(limit = 500): { indexed: number; remaining: boolean } {
    for (const file of this.files()) {
      if (file.provisionsIndexed()) continue;
      const result = file.backfillProvisions(limit);
      if (result.indexed || result.remaining) return { indexed: result.indexed, remaining: true };
    }
    return { indexed: 0, remaining: false };
  }

  provisionsIndexed(): boolean {
    return this.files().every((file) => file.provisionsIndexed());
  }

  byProvision(key: string, options: ProvisionQuery & { limit?: number } = {}): Array<{ card: CaseLawCard; text: string | null }> {
    const limit = Math.max(1, Math.min(200, options.limit ?? 60));
    return this.files(options.sources).flatMap((file) => file.byProvision(key, options)).sort((a, b) => byDateDesc(a.card, b.card)).slice(0, limit);
  }

  /**
   * The line of decisions on a provision, from the index alone: how many name it and in the court's
   * own text, by kind of reference, by year and by court, and those most cited by other held decisions.
   */
  provisionLine(key: string, options: ProvisionQuery = {}): ProvisionLine {
    const files = this.files(options.sources);
    const stats = files.map((file) => file.provisionStats(key, options));
    const sum = (pick: (item: ProvisionStats) => Array<readonly [string, number]>): Map<string, number> => {
      const out = new Map<string, number>();
      for (const item of stats) for (const [name, n] of pick(item)) out.set(name, (out.get(name) ?? 0) + n);
      return out;
    };
    // The citations of a candidate are counted in every file (an interpretation cites an NSA ruling).
    const all = this.files();
    const cited = stats.flatMap((item) => item.cited).map((item) => {
      const targets = item.card.signatures.map(normalizeSignature);
      const citing = new Set(all.flatMap((file) => file.citingIds(targets)));
      return { card: item.card, citedBy: citing.size };
    });
    cited.sort((a, b) => b.citedBy - a.citedBy || byDateDesc(a.card, b.card));
    return {
      total: stats.reduce((n, item) => n + item.total, 0),
      inCourtsOwnText: stats.reduce((n, item) => n + item.own, 0),
      byKind: Object.fromEntries(sum((item) => item.kinds)),
      byChange: Object.fromEntries(sum((item) => item.changes)),
      byYear: Object.fromEntries([...sum((item) => item.years).entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 15)),
      byCourt: [...sum((item) => item.courts).entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([court, decisions]) => ({ court, decisions })),
      mostCited: cited.slice(0, 5).map(({ card, citedBy }) => ({ signature: card.signatures[0] ?? "", court: card.court, date: card.date, cardUrl: card.url, citedBy }))
    };
  }

  count(source?: CaseLawSource): number {
    return this.files(source ? [source] : null).reduce((sum, file) => sum + file.count(source), 0);
  }

  courts(source: CaseLawSource): Array<{ court: string; documents: number }> {
    const out = new Map<string, number>();
    for (const file of this.files([source])) for (const row of file.courts(source)) out.set(row.court, (out.get(row.court) ?? 0) + row.documents);
    return [...out.entries()].map(([court, documents]) => ({ court, documents })).sort((a, b) => b.documents - a.documents);
  }

  list(source: CaseLawSource, court: string | null, offset: number, limit: number): { total: number; cards: CaseLawCard[] } {
    const files = this.files([source]).filter((file) => file.count(source) > 0);
    if (!files.length) return { total: 0, cards: [] };
    if (files.length === 1) return files[0]!.list(source, court, offset, limit);
    const pages = files.map((file) => file.list(source, court, 0, offset + limit));
    return { total: pages.reduce((n, page) => n + page.total, 0), cards: pages.flatMap((page) => page.cards).sort(byDateDesc).slice(offset, offset + limit) };
  }

  /**
   * Removes a source's documents from every file, and its synchronisation state: the next build
   * starts from the beginning. Returns the number of documents removed.
   */
  resetSource(source: CaseLawSource): number {
    let removed = 0;
    for (const file of this.files([source])) if (file !== this.catalog) removed += file.resetSource(source);
    // The catalogue: its documents of the source (before the split) and the source's state.
    removed += this.catalog.resetSource(source);
    // Counted again; an emptied old file is given back by splitStep.
    this.remaining = null;
    return removed;
  }

  removeDocument(id: string): boolean {
    const holder = this.holder(id);
    if (holder === this.catalog) this.remaining = null;
    return holder?.removeDocument(id) ?? false;
  }

  has(source: CaseLawSource, sourceId: string): boolean {
    return this.files([source]).some((file) => file.has(source, sourceId));
  }

  holds(source: CaseLawSource, sourceId: string): boolean {
    return this.files([source]).some((file) => file.holds(source, sourceId));
  }

  heldCopy(id: string): { card: CaseLawCard; text: string | null } | null {
    for (const file of this.files()) {
      const copy = file.heldCopy(id);
      if (copy) return copy;
    }
    return null;
  }

  secondaryCount(source: CaseLawSource): number {
    return this.files([source]).reduce((sum, file) => sum + file.secondaryCount(source), 0);
  }

  copies(source: CaseLawSource): number {
    return this.files([source]).reduce((sum, file) => sum + file.copies(source), 0);
  }

  countBetween(source: CaseLawSource, from: string, to: string): number {
    return this.files([source]).reduce((sum, file) => sum + file.countBetween(source, from, to), 0);
  }

  countPrefix(source: CaseLawSource, prefix: string): number {
    return this.files([source]).reduce((sum, file) => sum + file.countPrefix(source, prefix), 0);
  }

  /** A held document's card. */
  cardOf(source: CaseLawSource, sourceId: string): CaseLawCard | null {
    for (const file of this.files([source])) {
      const [card] = file.cards([`${source}:${sourceId}`]);
      if (card) return card;
    }
    return null;
  }

  titleOnly(source: CaseLawSource, after: string, limit: number): { cards: CaseLawCard[]; last: string | null } {
    const parts = this.files([source]).map((file) => file.titleOnly(source, after, limit)).filter((part) => part.last !== null);
    // Up to where every file has been read, so that none is passed over.
    const last = parts.map((part) => part.last!).sort()[0] ?? null;
    return { cards: parts.flatMap((part) => part.cards).filter((card) => card.id <= last!).sort((a, b) => (a.id < b.id ? -1 : 1)), last };
  }

  secondaryIds(source: CaseLawSource, after: string, limit: number): string[] {
    return this.files([source]).flatMap((file) => file.secondaryIds(source, after, limit)).sort().slice(0, limit);
  }

  pageIds(source: CaseLawSource, limit: number): string[] {
    return this.files([source]).flatMap((file) => file.pageIds(source, limit)).slice(0, limit);
  }

  pageCount(source: CaseLawSource): number {
    return this.files([source]).reduce((sum, file) => sum + file.pageCount(source), 0);
  }

  primaryOf(source: CaseLawSource, signature: string, date: string): Array<{ card: CaseLawCard; text: string | null }> {
    return this.files([source]).flatMap((file) => file.primaryOf(source, signature, date));
  }

  duplicateOf(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, secondaryOrigin = false): string | null {
    for (const file of this.files()) {
      const found = file.duplicateOf(source, signatures, date, kind, text, secondaryOrigin);
      if (found) return found;
    }
    return null;
  }

  sameDocument(kept: string, keptText: string | null, other: string, otherText: string | null): boolean {
    return this.catalog.sameDocument(kept, keptText, other, otherText);
  }

  dropSecondary(signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, kept = "(urzędowy)"): number {
    return this.files().reduce((sum, file) => sum + file.dropSecondary(signatures, date, kind, text, kept), 0);
  }

  otherCopies(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null = null, text: string | null = null, kept = `${source}:(nowy)`): string[] {
    return [...new Set(this.files().flatMap((file) => file.otherCopies(source, signatures, date, kind, text, kept)))];
  }

  dropOtherCopies(source: CaseLawSource, signatures: string[], date: string | null, kind: string | null, text: string | null, kept: string): number {
    return this.files().reduce((sum, file) => sum + file.dropOtherCopies(source, signatures, date, kind, text, kept), 0);
  }

  state<T>(source: string): T | null {
    return this.catalog.state<T>(source);
  }

  saveState(source: string, state: unknown): void {
    this.catalog.saveState(source, state);
  }

  cursor(source: CaseLawSource): SyncCursor | null {
    return this.catalog.cursor(source);
  }

  saveCursor(source: CaseLawSource, cursor: SyncCursor): void {
    this.catalog.saveCursor(source, cursor);
  }

  /** Keys held by more than one document in some file (deduplication; documents of two files are not paired). */
  duplicateKeys(): Array<{ signature: string; date: string }> {
    const seen = new Set<string>();
    const keys: Array<{ signature: string; date: string }> = [];
    for (const file of this.files()) {
      for (const key of file.duplicateKeys()) {
        const mark = `${key.signature}\u0000${key.date}`;
        if (seen.has(mark)) continue;
        seen.add(mark);
        keys.push(key);
      }
    }
    return keys;
  }

  /** duplicateKeys read in slices, `pause` between them: the runtime answers other requests meanwhile. */
  async duplicateKeysInSlices(pause: () => Promise<void>, progress?: (keys: number) => void): Promise<Array<{ signature: string; date: string }>> {
    const seen = new Set<string>();
    const keys: Array<{ signature: string; date: string }> = [];
    for (const file of this.files()) {
      for (let page = file.duplicateKeyPage("", DUPLICATE_KEY_PAGE_ROWS); ; page = file.duplicateKeyPage(page.next!, DUPLICATE_KEY_PAGE_ROWS)) {
        for (const key of page.keys) {
          const mark = `${key.signature}\u0000${key.date}`;
          if (seen.has(mark)) continue;
          seen.add(mark);
          keys.push(key);
        }
        progress?.(keys.length);
        if (page.next === null) break;
        await pause();
      }
    }
    return keys;
  }

  keyDocuments(signature: string, date: string): DedupDocument[] {
    const found = new Map<string, DedupDocument>();
    for (const file of this.files()) for (const item of file.keyDocuments(signature, date)) if (!found.has(item.id)) found.set(item.id, item);
    return [...found.values()];
  }

  dedupDocument(id: string): DedupDocument | null {
    return this.holder(id)?.dedupDocument(id) ?? null;
  }

  /** Whether a document is held by id (in any file). */
  holdsDocument(id: string): boolean {
    return this.holder(id) !== null;
  }

  documentCounts(sources: readonly CaseLawSource[] | null = null): Record<string, number> {
    return sources?.length
      ? Object.fromEntries(sources.map((source) => [source, this.count(source)]))
      : Object.fromEntries(CASE_LAW_SOURCES.map((source) => [source, this.count(source)] as const).filter(([, n]) => n > 0));
  }

  /**
   * A package of the database (user, 2026-11-20: the user builds the base where a source answers
   * only a browser — sn.pl behind its check — and loads it elsewhere): one JSON line per document
   * with its card (the source it came from), text and links, then each source's synchronisation
   * state, so the next run there continues where this one stopped. Only the given sources.
   */
  *exportLines(sources: readonly CaseLawSource[] | null = null, withManifest = true): Generator<string> {
    const wanted = sources?.length ? sources : null;
    if (withManifest) yield caseLawPackageManifest(this.documentCounts(wanted));
    this.reading += 1;
    try {
      for (const item of mergedById(this.files(wanted).map((file) => file.documentLines(wanted)))) yield item.line;
    } finally {
      this.reading -= 1;
    }
    for (const state of this.catalog.states()) {
      const source = state.source.split(":")[0]!;
      if (!wanted || wanted.includes(source as CaseLawSource)) yield JSON.stringify({ state: state.source, cursor: JSON.parse(state.cursor) });
    }
  }

  /**
   * Loads a package line by line. A document already held in the same version is skipped; a
   * ruling held from another official source is not stored twice; the sync state is taken only
   * when this database has none for the source (its own run is never moved back). A document held in
   * another version gives way only to a better one (replacesHeld): damaged and missing texts are put
   * right, a fuller one stays.
   * `only`: documents of this source alone; `takeState`: the package's state replaces the held one
   * (a first base in several files, each with a newer state).
   */
  importLine(line: string, result: CaseLawImportResult, options: { only?: CaseLawSource; takeState?: boolean } = {}): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let item: Record<string, unknown>;
    try {
      item = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      result.invalid += 1;
      return;
    }
    if (typeof item.format === "string") {
      if (item.format !== CASE_LAW_PACKAGE_FORMAT) throw new Error("CASE_LAW_PACKAGE_FORMAT_UNKNOWN");
      result.format = item.format;
      return;
    }
    if (typeof item.state === "string") {
      // What this computer took from the published bases, and its queue, are not another's.
      if (/(?:^|:)PUBLISHED(?:$|:)/u.test(item.state)) return;
      if (options.only && item.state.split(":")[0] !== options.only) return;
      if (options.takeState || !this.state(item.state)) this.saveState(item.state, item.cursor);
      return;
    }
    const card = item.card as CaseLawCard | undefined;
    if (!card || !CASE_LAW_SOURCES.includes(card.source) || typeof card.sourceId !== "string" || !Array.isArray(card.signatures)) {
      result.invalid += 1;
      return;
    }
    if (options.only && card.source !== options.only) {
      result.skipped += 1;
      return;
    }
    const { id: _id, fetchedAt, textSha256: _sha, ...rest } = card;
    const text = typeof item.text === "string" ? item.text : null;
    const held = this.cardOf(card.source, card.sourceId);
    const heldText = held ? (this.texts([held.id]).get(held.id) ?? null) : null;
    const same = (heldText ?? "") === (text ?? "");
    // A copy takes the place of what the source itself gave only when that is damaged (the copy's text, marked as one).
    const copyOfOwn = held && rest.origin && !held.origin;
    const stays = !held ? false
      : same ? Boolean(held.modified && card.modified && card.modified < held.modified)
      : !replacesHeld({ text: heldText, summary: held.summary, modified: held.modified }, { text, summary: card.summary, modified: card.modified }) || (copyOfOwn && textDamage(heldText, held.summary) === 0);
    if (stays) {
      result.skipped += 1;
      return;
    }
    if (!held && this.duplicateOf(card.source, card.signatures, card.date, card.kind ?? null, text)) {
      result.skipped += 1;
      return;
    }
    const links = Array.isArray(item.links) ? (item.links as CaseLawLink[]).filter((link) => link && typeof link.target === "string") : [];
    const stored = this.upsert(rest, text, links, typeof fetchedAt === "string" ? fetchedAt : undefined, !same);
    if (stored) {
      result.imported += 1;
      if (held && !same) result.repaired = (result.repaired ?? 0) + 1;
      result.sources[card.source] = (result.sources[card.source] ?? 0) + 1;
    } else result.skipped += 1;
  }
}

// ── SAOS: the public dump, year by year from the oldest, then changes since the last run ──
export const SAOS_DUMP = "https://www.saos.org.pl/api/dump/judgments";
export const SAOS_FIRST_YEAR = 1990;
const SAOS_PAGE_SIZE = 100;
// SAOS asks API users to keep a pause between requests.
const SAOS_GAP_MS = 1_000;

type SaosItem = {
  id: number;
  courtType?: string;
  courtCases?: Array<{ caseNumber?: string }>;
  judgmentType?: string;
  judgmentDate?: string;
  judges?: Array<{ name?: string }>;
  keywords?: string[];
  legalBases?: string[];
  summary?: string | null;
  textContent?: string;
  division?: { name?: string; court?: { name?: string } } | null;
  source?: { judgmentUrl?: string; publicationDate?: string } | null;
  referencedCourtCases?: Array<{ caseNumber?: string }>;
  referencedRegulations?: Array<{ journalYear?: number; journalEntry?: number; journalNo?: number; journalTitle?: string }>;
  lowerCourtJudgments?: Array<{ caseNumber?: string } | string>;
  modificationDate?: string;
};

const plain = (html: string): string => htmlSuperscripts(html).replace(/<[^>]+>/gu, " ").replace(/&nbsp;/gu, " ").replace(/&amp;/gu, "&").replace(/&quot;/gu, '"').replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/\s+/gu, " ").trim();

/** One dump item -> card, text and links (cited rulings, cited Dz.U. acts as ELI, the lower court's case). */
export function saosRecord(item: SaosItem): { card: Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">; text: string | null; links: CaseLawLink[] } {
  const signatures = (item.courtCases ?? []).map((entry) => entry.caseNumber ?? "").filter(Boolean);
  const links: CaseLawLink[] = [
    ...(item.referencedCourtCases ?? []).map((entry) => entry.caseNumber).filter((value): value is string => Boolean(value)).map((value) => ({ kind: "CITES_CASE" as const, target: normalizeSignature(value), label: null })),
    ...(item.referencedRegulations ?? [])
      .filter((entry) => entry.journalYear && entry.journalEntry)
      .map((entry) => ({ kind: "CITES_ACT" as const, target: `DU/${entry.journalYear}/${entry.journalEntry}`, label: entry.journalTitle ?? null })),
    ...(item.lowerCourtJudgments ?? [])
      .map((entry) => (typeof entry === "string" ? entry : entry.caseNumber))
      .filter((value): value is string => Boolean(value))
      .map((value) => ({ kind: "LOWER_COURT" as const, target: normalizeSignature(value), label: null }))
  ];
  return {
    card: {
      source: "SAOS",
      sourceId: String(item.id),
      court: item.division?.court?.name ?? (item.courtType === "SUPREME" ? "Sąd Najwyższy" : item.courtType ?? ""),
      courtType: item.courtType ?? "",
      division: item.division?.name ?? null,
      signatures,
      date: item.judgmentDate ?? null,
      kind: item.judgmentType ?? null,
      judges: (item.judges ?? []).map((judge) => judge.name ?? "").filter(Boolean),
      keywords: item.keywords ?? [],
      legalBases: item.legalBases ?? [],
      summary: item.summary ? plain(item.summary) : null,
      url: `https://www.saos.org.pl/judgments/${item.id}`,
      modified: item.modificationDate ?? item.source?.publicationDate ?? null
    },
    text: item.textContent ? plain(item.textContent) : null,
    links
  };
}

type DumpFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * One run of the SAOS synchronisation: from the cursor, year by year (the oldest first), page by
 * page; the cursor is saved after every page, so a broken run continues where it stopped. After the
 * last year the full pass is complete and later runs read only what changed since the previous run.
 */
export async function syncSaos(store: CaseLawDatabase, args: { fetcher?: DumpFetch; maxPages?: number; gapMs?: number; now?: () => Date; firstYear?: number } = {}): Promise<{ pages: number; stored: number; cursor: SyncCursor }> {
  const fetcher = args.fetcher ?? (globalThis.fetch.bind(globalThis) as unknown as DumpFetch);
  const now = args.now ?? (() => new Date());
  const gap = args.gapMs ?? SAOS_GAP_MS;
  const thisYear = now().getUTCFullYear();
  let cursor: SyncCursor = store.cursor("SAOS") ?? { phase: "FULL", year: args.firstYear ?? SAOS_FIRST_YEAR, page: 0, since: null, completedAt: null };
  const startedAt = now().toISOString();
  let pages = 0;
  let stored = 0;
  while (pages < (args.maxPages ?? Infinity)) {
    const range =
      cursor.phase === "FULL"
        ? `judgmentStartDate=${cursor.year}-01-01&judgmentEndDate=${cursor.year}-12-31`
        : `sinceModificationDate=${encodeURIComponent((cursor.since ?? startedAt).replace("Z", ""))}`;
    if (gap && pages) await new Promise((resolve) => setTimeout(resolve, gap));
    const reply = await fetcher(`${SAOS_DUMP}?pageSize=${SAOS_PAGE_SIZE}&pageNumber=${cursor.page}&${range}`, { signal: AbortSignal.timeout(120_000), headers: { accept: "application/json" } });
    if (!reply.ok) throw new Error(`SAOS_DUMP_HTTP_${reply.status}`);
    const body = (await reply.json()) as { items?: SaosItem[]; links?: Array<{ rel?: string }> };
    pages += 1;
    for (const item of body.items ?? []) {
      const record = saosRecord(item);
      if (store.upsert(record.card, record.text, record.links)) stored += 1;
    }
    const more = (body.links ?? []).some((link) => link.rel === "next") && (body.items?.length ?? 0) > 0;
    if (more) cursor = { ...cursor, page: cursor.page + 1 };
    else if (cursor.phase === "FULL" && cursor.year < thisYear) cursor = { ...cursor, year: cursor.year + 1, page: 0 };
    else {
      // A pass is done: the next runs read the changes since this one began.
      cursor = { phase: "INCREMENTAL", year: thisYear, page: 0, since: startedAt, completedAt: now().toISOString() };
      store.saveCursor("SAOS", cursor);
      break;
    }
    store.saveCursor("SAOS", cursor);
  }
  return { pages, stored, cursor };
}

// One process builds the database (user 2026-12-04: KIO stopped on "database is locked" while every
// source stood on "brak połączenia ze źródłem" at once; one runtime holds one connection, so a second
// running copy of the application was writing the same file and asking the same sources). The builder
// keeps its process id and time in builds.owner.json; another copy waits while that owner is alive.
const OWNER_FRESH_MS = 120_000;
let ownerTimer: NodeJS.Timeout | null = null;

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

/**
 * The process id of another live copy that builds this database, read only (otherCaseLawBuilder
 * takes the place when it is free; the deduplication only asks).
 */
export function caseLawBuilderElsewhere(directory: string = defaultCaseLawDbDir(), now = Date.now()): number | null {
  try {
    const owner = JSON.parse(fs.readFileSync(path.join(directory, "builds.owner.json"), "utf8")) as { pid?: number; at?: number };
    if (typeof owner.pid === "number" && owner.pid !== process.pid && typeof owner.at === "number" && now - owner.at < OWNER_FRESH_MS && processAlive(owner.pid)) return owner.pid;
  } catch {
    // No owner: nobody else builds.
  }
  return null;
}

/** The process id of another running copy that builds this database, or null (this process builds it). */
export function otherCaseLawBuilder(directory: string = defaultCaseLawDbDir(), now = Date.now()): number | null {
  const file = path.join(directory, "builds.owner.json");
  try {
    const owner = JSON.parse(fs.readFileSync(file, "utf8")) as { pid?: number; at?: number };
    if (typeof owner.pid === "number" && owner.pid !== process.pid && typeof owner.at === "number" && now - owner.at < OWNER_FRESH_MS && processAlive(owner.pid)) return owner.pid;
  } catch {
    // No owner yet, or an unreadable file: this process takes the place.
  }
  const write = () => {
    if (diskSilent(directory)) return;
    try {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() }));
    } catch {
      // A read-only directory: the database itself fails there too.
    }
  };
  write();
  if (!ownerTimer) {
    ownerTimer = setInterval(write, 30_000);
    ownerTimer.unref?.();
  }
  return null;
}

// The database of this installation, when the synchronisation has created it (server mode or
// LEX_CASE_LAW_SYNC=1); null otherwise, so a desktop without it asks the sources as before.
let shared: CaseLawDatabase | null | undefined;
export function sharedCaseLawDatabase(): CaseLawDatabase | null {
  if (lawBaseClosed("PL")) return null;
  // A silent disk: the sources are asked as on an installation without the database.
  if (shared && !caseLawDisk.answers) return null;
  if (shared && diskFault) {
    const broken = shared;
    // Closed first: a second connection of this process would take over the broken one's shared memory.
    try {
      shared.close();
    } catch {
      // Its files are gone; nothing to keep.
    }
    diskFault = false;
    shared = undefined;
    try {
      setSharedCaseLawDatabase(new CaseLawDatabase(defaultCaseLawDbDir()));
      process.stderr.write("LEX_CASE_LAW_DISK:DATABASE_REOPENED\n");
    } catch (error) {
      process.stderr.write(`LEX_CASE_LAW_DISK:REOPEN_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
      // Tried again at the next question.
      shared = broken;
      diskFault = true;
      return null;
    }
  }
  if (shared !== undefined) return shared;
  const directory = defaultCaseLawDbDir();
  shared = process.env.VITEST || !hasCaseLawDatabase(directory) ? null : new CaseLawDatabase(directory);
  return shared;
}

/** The synchronisation's database becomes the installation's shared one. */
export function setSharedCaseLawDatabase(database: CaseLawDatabase | null): void {
  shared = database;
  if (database) {
    watchedFiles = caseLawFiles(path.resolve(database.directory));
    if (!diskWatchTimer && !process.env.VITEST) {
      diskWatchTimer = setInterval(() => void caseLawDisk.check(), DISK_WATCH_MS);
      diskWatchTimer.unref?.();
    }
    fillFacts(database);
    splitInBackground(database);
  }
}

/** How often work held by the office's task (user-work.ts) looks whether it may go on. */
const TASK_WATCH_MS = 1_000;
const splitting = new WeakSet<CaseLawDatabase>();

/**
 * Moves the documents stored before the split to their files (splitStep) in slices of at most
 * ~250 ms, so requests are answered in between; when the disk lacks room it tries again later.
 */
export function splitInBackground(database: CaseLawDatabase, sliceMs = 250, pauseMs = 50, retryMs = 600_000): void {
  if (splitting.has(database) || !database.splitPending()) return;
  splitting.add(database);
  const step = () => {
    if (!caseLawDisk.answers) return void setTimeout(step, DISK_WATCH_MS).unref?.();
    if (userWork.paused()) return void setTimeout(step, TASK_WATCH_MS).unref?.();
    let more = false;
    let wait = pauseMs;
    try {
      const started = Date.now();
      do more = database.splitStep(200);
      while (more && !database.splitBlocked() && Date.now() - started < sliceMs);
      if (database.splitBlocked()) wait = retryMs;
    } catch {
      // A busy file or a statement still open (VACUUM): the next slice tries again.
      more = database.splitPending();
      wait = 60_000;
    }
    if (more) setTimeout(step, wait).unref?.();
    else splitting.delete(database);
  };
  setTimeout(step, 0).unref?.();
}

const filling = new WeakSet<CaseLawDatabase>();

/**
 * Fills doc_facts and fts_rows of a database made before them (backfillFacts, backfillFtsRows) in slices of at most ~250 ms, so
 * requests are answered in between; once, then kept on every write.
 */
export function fillFacts(database: CaseLawDatabase, sliceMs = 250, pauseMs = 50): void {
  // A read the disk refuses ("disk I/O error") leaves the facts for the next opening: it is never a
  // reason to end the runtime (runtime-crash.log 2026-12-17/18: an uncaught error here from a build timer).
  let ready = true;
  try {
    ready = database.factsReady() && database.ftsRowsReady();
  } catch (error) {
    process.stderr.write(`CASE_LAW_FACTS_DEFERRED:${error instanceof Error ? error.message : String(error)}\n`);
  }
  if (filling.has(database) || ready) return;
  filling.add(database);
  const step = () => {
    if (!caseLawDisk.answers) return void setTimeout(step, DISK_WATCH_MS).unref?.();
    if (userWork.paused()) return void setTimeout(step, TASK_WATCH_MS).unref?.();
    let more = false;
    try {
      const started = Date.now();
      do more = database.backfillFacts(2_000) || database.backfillFtsRows(5_000);
      while (more && Date.now() - started < sliceMs);
    } catch {
      more = false;
    }
    if (more) setTimeout(step, pauseMs).unref?.();
    else filling.delete(database);
  };
  setTimeout(step, 0).unref?.();
}
