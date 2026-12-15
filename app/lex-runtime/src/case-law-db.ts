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
export type CaseLawImportResult = { format: string | null; imported: number; skipped: number; invalid: number; sources: Record<string, number> };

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

const PROVISION_INDEX_VERSION = 6;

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

export class CaseLawDatabase {
  private readonly db: DatabaseSync;
  readonly fts: boolean;
  private allIndexed = false;
  private backfillFrom = "";

  constructor(readonly directory: string = defaultCaseLawDbDir()) {
    fs.mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, "case-law.sqlite"), { timeout: 5_000 });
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
  }

  close(): void {
    this.db.close();
  }

  /** Inserts or replaces a document; returns false when the same version (modification and text) is already held. */
  upsert(card: Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">, text: string | null, links: CaseLawLink[], fetchedAt = new Date().toISOString()): boolean {
    const id = `${card.source}:${card.sourceId}`;
    const sha = text ? createHash("sha256").update(text).digest("hex") : null;
    const held = this.db.prepare("SELECT modified, text_sha256, json_extract(card, '$.origin') AS origin FROM documents WHERE id = ?").get(id) as { modified: string | null; text_sha256: string | null; origin: string | null } | undefined;
    // A copy read again from the source is replaced even when nothing differs: it becomes the source's own.
    if (held && held.modified === card.modified && held.text_sha256 === sha && (held.origin ?? null) === (card.origin ?? null)) return false;
    // A copy never replaces what was read from the source itself.
    if (held && card.origin && held.origin === null) return false;
    const full: CaseLawCard = { ...card, id, fetchedAt, textSha256: sha };
    this.db.exec("BEGIN");
    try {
      this.db.prepare("INSERT OR REPLACE INTO documents (id, source, source_id, card, text, text_sha256, modified, date, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        id, card.source, card.sourceId, JSON.stringify(full), text, sha, card.modified, card.date, fetchedAt
      );
      this.db.prepare("DELETE FROM signatures WHERE id = ?").run(id);
      for (const signature of card.signatures) this.db.prepare("INSERT OR IGNORE INTO signatures (signature, id) VALUES (?, ?)").run(normalizeSignature(signature), id);
      this.db.prepare("DELETE FROM links WHERE id = ?").run(id);
      this.db.prepare(`INSERT OR REPLACE INTO doc_facts (id, source, court, origin, date_key, base) SELECT id, source, json_extract(card, '$.court'), json_extract(card, '$.origin'), COALESCE(date, ''), ${CaseLawDatabase.SEMANTIC_BASE_SQL} FROM documents WHERE id = ?`).run(id);
      this.indexProvisions(id, card.court, text, card.legalBases ?? []);
      for (const link of links) this.db.prepare("INSERT OR IGNORE INTO links (id, kind, target, label) VALUES (?, ?, ?, ?)").run(id, link.kind, link.target, link.label);
      if (this.fts) {
        // id is UNINDEXED in the full-text table: deleting by it reads the whole table, so each
        // write slowed with the size of the database (6 000 documents: 26 ms a write, growing).
        // A new document has nothing to delete; a held one is deleted by its row number, kept in
        // fts_rows (by id only for one stored before fts_rows existed).
        if (held) {
          const row = this.db.prepare("SELECT fts_rowid FROM fts_rows WHERE id = ?").get(id) as { fts_rowid: number } | undefined;
          if (row) this.db.prepare("DELETE FROM documents_fts WHERE rowid = ?").run(row.fts_rowid);
          else this.db.prepare("DELETE FROM documents_fts WHERE id = ?").run(id);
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

  /** What a document cites, and which held documents cite it (by any of its signatures). */
  related(id: string): { cites: CaseLawLink[]; citedBy: Array<{ id: string; signatures: string[] }> } {
    const cites = (this.db.prepare("SELECT kind, target, label FROM links WHERE id = ?").all(id) as Array<{ kind: CaseLawLink["kind"]; target: string; label: string | null }>);
    const card = this.db.prepare("SELECT card FROM documents WHERE id = ?").get(id) as { card: string } | undefined;
    const own = card ? (JSON.parse(card.card) as CaseLawCard).signatures.map(normalizeSignature) : [];
    const citedBy = own.length
      ? (this.db.prepare(`SELECT DISTINCT l.id, d.card FROM links l JOIN documents d ON d.id = l.id WHERE l.kind IN ('CITES_CASE', 'LOWER_COURT') AND l.target IN (${own.map(() => "?").join(",")})`).all(...own) as Array<{ id: string; card: string }>)
          .map((row) => ({ id: row.id, signatures: (JSON.parse(row.card) as CaseLawCard).signatures }))
      : [];
    return { cites, citedBy };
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
      const marks = missing.map(() => "?").join(",");
      const hit = new Set(this.fts
        ? (this.db.prepare(`SELECT id FROM documents_fts WHERE documents_fts MATCH ? AND id IN (${marks})`).all(excluded.map((term) => `"${term}"`).join(" OR "), ...missing) as Array<{ id: string }>).map((row) => row.id)
        : (this.db.prepare(`SELECT id, card, text FROM documents WHERE id IN (${marks})`).all(...missing) as Array<{ id: string; card: string; text: string | null }>)
            .filter((row) => excluded.some((term) => `${row.card} ${row.text ?? ""}`.toLocaleLowerCase("pl").includes(term.toLocaleLowerCase("pl")))).map((row) => row.id));
      missing = missing.filter((id) => !hit.has(id));
    }
    if (missing.length) {
      const rows = this.db.prepare(`SELECT card FROM documents WHERE id IN (${missing.map(() => "?").join(",")})`).all(...missing) as Array<{ card: string }>;
      for (const row of rows) {
        const card = JSON.parse(row.card) as CaseLawCard;
        byId.set(card.id, { ...card, match: "by_meaning" });
      }
    }
    // The cards found by meaning pass the same filters (the semantic index does not know them).
    const passes = (card: CaseLawCard): boolean =>
      (!filters.sources?.length || filters.sources.includes(card.source)) &&
      (!filters.from || (card.date ?? "") >= filters.from) &&
      (!filters.to || (card.date !== null && card.date <= filters.to)) &&
      (!filters.kind || (card.kind ?? "").toLocaleLowerCase("pl").includes(filters.kind.toLocaleLowerCase("pl")));
    const ranked = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)).filter((card): card is CaseLawCard => Boolean(card) && passes(card!));
    if (filters.newest) ranked.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.id.localeCompare(b.id));
    return ranked.slice(skip, skip + limit);
  }

  /** Documents for the semantic index: id and a passage (signatures, court, thesis, start of the text). */
  /**
   * The documents of the semantic index's base scope: rulings of the Supreme Court, the
   * Constitutional Tribunal and the Supreme Administrative Court. Every other document is found by
   * words (FTS, the base RAG): vectors for all the bases (millions of documents) took days of CPU
   * and gigabytes of disk and memory (user 2026-12-14).
   */
  static readonly SEMANTIC_BASE_SQL = "(source IN ('SN', 'TK') OR (source = 'CBOSA' AND json_extract(card, '$.court') LIKE 'Naczelny Sąd Administracyjny%'))";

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
      const insert = `INSERT OR REPLACE INTO doc_facts (id, source, court, origin, date_key, base) SELECT id, source, json_extract(card, '$.court'), json_extract(card, '$.origin'), COALESCE(date, ''), ${CaseLawDatabase.SEMANTIC_BASE_SQL} FROM documents`;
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
    const tokens = provision.normalize("NFKC").toLocaleLowerCase("pl").replace(/[^\p{L}\d]+/gu, " ").trim();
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
      ? (this.db.prepare(`SELECT d.card, d.text FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ? AND ${where.join(" AND ")} ORDER BY d.date DESC LIMIT ?`).all(`text : "${tokens}"`, ...args, limit) as Array<{ card: string; text: string | null }>)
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
    const row = this.db.prepare("SELECT act, COUNT(*) AS n FROM publication_votes WHERE publication = ? GROUP BY act ORDER BY n DESC LIMIT 1").get(publication) as { act: string; n: number } | undefined;
    return row && row.n >= 2 ? row.act : publishedAs(publication);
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
    const where = ["p.key >= ?", "p.key < ?"];
    const args: Array<string | number> = [key, `${key}\uffff`];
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
   * The line of decisions on a provision, from the index alone: how many name it and in the court's
   * own text, by kind of reference, by year and by court, and those most cited by other held decisions.
   */
  provisionLine(key: string, options: ProvisionQuery = {}): ProvisionLine {
    const { sql, args } = this.provisionWhere(key, options);
    const base = `FROM provisions p JOIN documents d ON d.id = p.id WHERE ${sql}`;
    const totals = this.db.prepare(`SELECT COUNT(DISTINCT p.id) AS total, COUNT(DISTINCT CASE WHEN p.own = 1 THEN p.id END) AS own ${base}`).get(...args) as { total: number; own: number };
    const kinds = this.db.prepare(`SELECT p.kind AS kind, COUNT(DISTINCT p.id) AS n ${base} GROUP BY p.kind`).all(...args) as Array<{ kind: string; n: number }>;
    const changes = this.db.prepare(`SELECT p.change AS change, COUNT(DISTINCT p.id) AS n ${base} AND p.change <> '' GROUP BY p.change`).all(...args) as Array<{ change: string; n: number }>;
    const years = this.db.prepare(`SELECT substr(d.date, 1, 4) AS year, COUNT(DISTINCT p.id) AS n ${base} AND d.date IS NOT NULL GROUP BY year ORDER BY year DESC LIMIT 15`).all(...args) as Array<{ year: string; n: number }>;
    const courts = this.db.prepare(`SELECT json_extract(d.card, '$.court') AS court, COUNT(DISTINCT p.id) AS n ${base} GROUP BY court ORDER BY n DESC LIMIT 10`).all(...args) as Array<{ court: string; n: number }>;
    const cited = this.db.prepare(
      `SELECT d.id AS id, d.card AS card, (SELECT COUNT(DISTINCT l.id) FROM signatures s JOIN links l ON l.target = s.signature AND l.kind IN ('CITES_CASE', 'LOWER_COURT') WHERE s.id = d.id) AS citedBy
       FROM documents d WHERE d.id IN (SELECT p.id ${base} AND p.own = 1) AND d.source <> 'SAOS' ORDER BY citedBy DESC, d.date DESC LIMIT 5`
    ).all(...args) as Array<{ id: string; card: string; citedBy: number }>;
    return {
      total: totals.total,
      inCourtsOwnText: totals.own,
      byKind: Object.fromEntries(kinds.map((row) => [row.kind, row.n])),
      byChange: Object.fromEntries(changes.map((row) => [row.change, row.n])),
      byYear: Object.fromEntries(years.map((row) => [row.year, row.n])),
      byCourt: courts.map((row) => ({ court: row.court, decisions: row.n })),
      mostCited: cited.map((row) => {
        const card = JSON.parse(row.card) as CaseLawCard;
        return { signature: card.signatures[0] ?? "", court: card.court, date: card.date, cardUrl: card.url, citedBy: row.citedBy };
      })
    };
  }

  /**
   * Full-text search over cards and texts (FTS5; without it, signatures and keywords only). The
   * filters are part of the query, not applied to its first hits: on a large database the top
   * hits of one source used to crowd out another asked for (bases=["KIO"] gave nothing while KIO
   * held hits).
   */
  search(query: string, limit = 20, filters: SearchFilters = {}): CaseLawCard[] {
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
      const terms = query.normalize("NFKC").split(/\s+/u).map((term) => term.replace(/["*^():]/gu, "")).filter((term) => term.length > 1).map((term) => `"${term}"`).join(" ");
      if (!terms) return [];
      const excluded = (filters.exclude ?? []).map((term) => term.normalize("NFKC").replace(/["*^():\s]/gu, "")).filter((term) => term.length > 1).map((term) => ` NOT "${term}"`).join("");
      const rows = this.db.prepare(`SELECT d.card FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ?${where.length ? ` AND ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ? OFFSET ?`).all(`${terms}${excluded}`, ...args, limit, offset) as Array<{ card: string }>;
      return rows.map((row) => JSON.parse(row.card) as CaseLawCard);
    }
    const rows = this.db.prepare(`SELECT d.card FROM documents d WHERE d.card LIKE ?${where.length ? ` AND ${where.join(" AND ")}` : ""}${filters.newest ? ` ORDER BY ${order}` : " ORDER BY d.id"} LIMIT ? OFFSET ?`).all(`%${query}%`, ...args, limit, offset) as Array<{ card: string }>;
    return rows.map((row) => JSON.parse(row.card) as CaseLawCard).filter((card) => !(filters.exclude ?? []).some((term) => JSON.stringify(card).toLocaleLowerCase("pl").includes(term.toLocaleLowerCase("pl"))));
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
        const row = this.db.prepare("SELECT fts_rowid FROM fts_rows WHERE id = ?").get(id) as { fts_rowid: number } | undefined;
        if (row) this.db.prepare("DELETE FROM documents_fts WHERE rowid = ?").run(row.fts_rowid);
        else this.db.prepare("DELETE FROM documents_fts WHERE id = ?").run(id);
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
    const row = this.db.prepare("SELECT cursor FROM sync_state WHERE source = ?").get(source) as { cursor: string } | undefined;
    return row ? (JSON.parse(row.cursor) as T) : null;
  }

  saveState(source: string, state: unknown): void {
    this.db.prepare("INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)").run(source, JSON.stringify(state), new Date().toISOString());
  }

  cursor(source: CaseLawSource): SyncCursor | null {
    const row = this.db.prepare("SELECT cursor FROM sync_state WHERE source = ?").get(source) as { cursor: string } | undefined;
    return row ? (JSON.parse(row.cursor) as SyncCursor) : null;
  }

  /**
   * A package of the database (user, 2026-11-20: the user builds the base where a source answers
   * only a browser — sn.pl behind its check — and loads it elsewhere): one JSON line per document
   * with its card (the source it came from), text and links, then each source's synchronisation
   * state, so the next run there continues where this one stopped. Only the given sources.
   */
  documentCounts(sources: readonly CaseLawSource[] | null = null): Record<string, number> {
    return sources?.length
      ? Object.fromEntries(sources.map((source) => [source, this.count(source)]))
      : Object.fromEntries(CASE_LAW_SOURCES.map((source) => [source, this.count(source)] as const).filter(([, n]) => n > 0));
  }

  *exportLines(sources: readonly CaseLawSource[] | null = null, withManifest = true): Generator<string> {
    const wanted = sources?.length ? sources : null;
    if (withManifest) yield caseLawPackageManifest(this.documentCounts(wanted));
    const where = wanted ? `WHERE source IN (${wanted.map(() => "?").join(",")})` : "";
    const rows = this.db.prepare(`SELECT id, card, text FROM documents ${where} ORDER BY id`).iterate(...(wanted ?? []));
    const links = this.db.prepare("SELECT kind, target, label FROM links WHERE id = ?");
    for (const row of rows as Iterable<{ id: string; card: string; text: string | null }>) {
      yield JSON.stringify({ card: JSON.parse(row.card), text: row.text, links: links.all(row.id) });
    }
    const states = this.db.prepare("SELECT source, cursor FROM sync_state").all() as Array<{ source: string; cursor: string }>;
    for (const state of states) {
      const source = state.source.split(":")[0]!;
      if (!wanted || wanted.includes(source as CaseLawSource)) yield JSON.stringify({ state: state.source, cursor: JSON.parse(state.cursor) });
    }
  }

  /**
   * Loads a package line by line. A document already held in the same version is skipped; a
   * ruling held from another official source is not stored twice; the sync state is taken only
   * when this database has none for the source (its own run is never moved back).
   */
  importLine(line: string, result: CaseLawImportResult): void {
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
      if (!this.state(item.state)) this.saveState(item.state, item.cursor);
      return;
    }
    const card = item.card as CaseLawCard | undefined;
    if (!card || !CASE_LAW_SOURCES.includes(card.source) || typeof card.sourceId !== "string" || !Array.isArray(card.signatures)) {
      result.invalid += 1;
      return;
    }
    const { id: _id, fetchedAt, textSha256: _sha, ...rest } = card;
    if (this.duplicateOf(card.source, card.signatures, card.date, card.kind ?? null, typeof item.text === "string" ? item.text : null)) {
      result.skipped += 1;
      return;
    }
    const links = Array.isArray(item.links) ? (item.links as CaseLawLink[]).filter((link) => link && typeof link.target === "string") : [];
    const stored = this.upsert(rest, typeof item.text === "string" ? item.text : null, links, typeof fetchedAt === "string" ? fetchedAt : undefined);
    if (stored) {
      result.imported += 1;
      result.sources[card.source] = (result.sources[card.source] ?? 0) + 1;
    } else result.skipped += 1;
  }

  saveCursor(source: CaseLawSource, cursor: SyncCursor): void {
    this.db.prepare("INSERT OR REPLACE INTO sync_state (source, cursor, updated_at) VALUES (?, ?, ?)").run(source, JSON.stringify(cursor), new Date().toISOString());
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

const plain = (html: string): string => html.replace(/<[^>]+>/gu, " ").replace(/&nbsp;/gu, " ").replace(/&amp;/gu, "&").replace(/&quot;/gu, '"').replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/\s+/gu, " ").trim();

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
  if (shared !== undefined) return shared;
  const directory = defaultCaseLawDbDir();
  shared = process.env.VITEST || !fs.existsSync(path.join(directory, "case-law.sqlite")) ? null : new CaseLawDatabase(directory);
  return shared;
}

/** The synchronisation's database becomes the installation's shared one. */
export function setSharedCaseLawDatabase(database: CaseLawDatabase | null): void {
  shared = database;
  if (database) fillFacts(database);
}

const filling = new WeakSet<CaseLawDatabase>();

/**
 * Fills doc_facts of a database made before it (backfillFacts) in slices of at most ~250 ms, so
 * requests are answered in between; once, then kept on every write.
 */
export function fillFacts(database: CaseLawDatabase, sliceMs = 250, pauseMs = 50): void {
  if (filling.has(database) || database.factsReady()) return;
  filling.add(database);
  const step = () => {
    let more = false;
    try {
      const started = Date.now();
      do more = database.backfillFacts(2_000);
      while (more && Date.now() - started < sliceMs);
    } catch {
      more = false;
    }
    if (more) setTimeout(step, pauseMs).unref?.();
    else filling.delete(database);
  };
  setTimeout(step, 0).unref?.();
}
