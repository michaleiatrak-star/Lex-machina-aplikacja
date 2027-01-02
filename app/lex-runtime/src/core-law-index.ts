import { replacedTreatyText, treatyByName } from "./treaty-names.js";
import { repairGapHeadings, undamagedId } from "./gap-headings.js";
import { annexStart, withoutQuotedHtmlUnits } from "./consolidated-text-body.js";
import { userWork } from "./user-work.js";
import { ActResolver, clausesOfAct, CollisionIndex, COLLISION_FILE_VERSION, structureOf, type CollisionClause, type CollisionFile } from "./collision-clauses.js";
import { chosenRagDir } from "./rag-location.js";
import { todayWarsaw } from "./warsaw-date.js";
import { FRESHNESS_MAX_AGE_MS } from "./verification-ledger.js";
import {
  CoreLawSearchIndex,
  searchStems,
  type SearchHit,
  type SearchableArticle
} from "./core-law-search.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LocalPdfTextExtractor,
  SMALL_LINE_MARK,
  type PdfTextExtractor
} from "./pdf-text-extractor.js";
import { PAGE_TEXTS } from "./core-law-page-texts.js";
import type { OcrEngine } from "./document-ingestion.js";
import type { CoreLawActLookup } from "./core-law-act-lookup.js";
import {
  articleFootnotes,
  articleWording,
  extractPageFootnotes,
  stripTrailingHeadings
} from "./core-law-footnotes.js";
import {
  articleHeadingPattern,
  articleIdsFromHeading,
  htmlArticleAnchors,
  pdfArticleAnchors
} from "./source-anchor.js";
import { activeJurisdictionPack, corpusFile, jurisdictionDomainMap, isDomainSkill, lawBaseClosed, listJurisdictions } from "./jurisdiction.js";
import { affectedTrackedActs, eliSince, fetchEliChanges, nextEliSince, seenChanges, sinceWithOverlap, unseenChanges } from "./eli-changes.js";
import { amendmentsAfterTj, catalogDue, catalogFile, catalogRefs, loadCatalog, plainRefs, refreshEliCatalog } from "./eli-catalog.js";
import { withEliMirror } from "./eli/eli-mirror.js";
import { findMszTreaty, MSZ_SEARCH, MSZ_TREATIES } from "./eli/msz-treaties.js";
import { consecutiveHeadings, isTreaty, linesByColumn, polishPart, polishTextWhole, foreignPage, translationProbes, treatyHeading } from "./eli/treaty-text.js";

// The whole catalogue of in-force acts with a t.j. (eli-catalog.ts), not only those of the DR maps.
// Off with LEX_ELI_FULL_CATALOG=0 (a slow link); Polish law only.
function fullCatalogOn(): boolean {
  // Tests run with scripted ELI replies: the catalogue only when a test asks for it (=1).
  const flag = process.env.LEX_ELI_FULL_CATALOG ?? (process.env.VITEST ? "0" : "1");
  return flag !== "0" && activeJurisdictionPack() === "prawo-polskie-v2";
}
// Requests of one catalogue build step: the build continues at the next tick (resumable).
const CATALOG_REQUESTS_PER_RUN = 400;

/**
 * Core law: every Dz.U. act named in the domain act maps (dr-* MAPA-AKTOW.md)
 * and the central prawo-polskie routing map, fetched from the official Sejm
 * ELI API in the version the map points to, split into articles and kept
 * locally so every model (local ones included) can read the exact wording,
 * also offline. The text is never generated from model memory.
 */

export type CoreActRef = {
  eli: string;
  // The map marks this reference as a consolidated text (t.j.).
  consolidated: boolean;
  labels: string[];
  domains: string[];
  notes: string[];
  // In force without a consolidated text and in no map (eli-catalog.ts plainRefs): searched and named
  // after the acts of the maps, a scan of it read only when the act is asked for.
  plain?: "TREATY" | "STATUTE";
};

export type CoreActRecord = {
  eli: string;
  title: string;
  type: string | null;
  status: string | null;
  promulgation: string | null;
  // ocr: PDF ELI to skan (strony bez warstwy tekstowej) odczytany lokalnym OCR.
  textSource: "html" | "pdf" | "ocr" | "none";
  // Wersja ekstrakcji: 2 = pusty HTML obwieszczenia t.j. -> PDF, PDF z wierszami (0.1.10 hotfix 7);
  // 3 = kotwice jednostek (articleAnchors) liczone przy pobraniu;
  // 4 = artykuły z indeksem górnym osobno (11¹), bez przytoczeń z części obwieszczenia t.j.;
  // 5 = PDF: wyrazy rozbite przez pdf.js złączone, przypisy z dołu strony poza treścią
  // artykułu (footnotes), bez nagłówków rozdziałów; zakresy „Art. 133–142.”.
  extraction?: 2 | 3 | 4 | 5;
  // PDF: suma SHA-256 urzędowego pliku i sposób odczytu (nieurzędowy odczyt urzędowego PDF).
  pdfSha256?: string;
  extractor?: string;
  // Odnośniki t.j. z PDF: numer -> treść; numery odnośników artykułu; treść artykułu ze
  // znacznikami „N )” (tylko artykuły z odnośnikami) do wyboru brzmienia obowiązującego.
  footnotes?: Record<string, string>;
  articleNotes?: Record<string, string[]>;
  markedArticles?: Record<string, string>;
  // Odczyt PDF porównany ze starszym t.j. w urzędowym HTML: artykuły identyczne co do słowa.
  htmlCheck?: { eli: string; confirmed: string[]; compared: number };
  // Strony PDF odczytane OCR (pozostałe z warstwy tekstowej).
  ocrPages?: number[];
  // Scan read column by column; an OCR copy without it may have two columns read as one.
  ocrColumns?: true;
  // Read without the provisions of the neighbouring acts printed on the same pages (withoutNeighbourActs).
  ownPages?: true;
  // A treaty without articles in ELI, looked for in the MSZ treaty base.
  mszChecked?: true | typeof MSZ_SEARCH;
  // Read with the damaged headings and picture pages of a gap in the numbering put right (gap-headings.ts).
  gapsChecked?: true;
  pages?: number;
  fetchedAt: string;
  sourceUrl: string;
  articleOrder: string[];
  // Units are paragraphs ("§5"): a regulation held as text, split when read.
  paragraphUnits?: boolean;
  articles: Record<string, string>;
  // Kotwica artykułu w sourceUrl: id jednostki HTML ELI albo "page=N" w PDF.
  articleAnchors?: Record<string, string>;
  // Kontrola tekstu wyciągniętego z PDF: artykuły, w które mógł wpaść tekst
  // sąsiedniego artykułu (zgubiony nagłówek "Art. N."); weryfikowane w ELI.
  extractionCheck?: ExtractionCheck;
  text: string;
};

export type ExtractionCheck = {
  gaps: string[];
  outOfOrder: number;
  duplicates: number;
  suspectArticles: string[];
};

export type CoreActSummary = {
  eli: string;
  title: string | null;
  status: string | null;
  consolidated: boolean;
  labels: string[];
  domains: string[];
  textSource: CoreActRecord["textSource"] | null;
  articleCount: number;
  fetchedAt: string | null;
  lastError: string | null;
  // ELI nie publikuje tekstu aktu: przyczyna (to nie błąd pobierania).
  unavailable: string | null;
  // Last successful check of ELI relations (new amendments, newer t.j.);
  // null until checkConsolidated() has actually run for this act.
  relationsCheckedAt: string | null;
  // ELI of the consolidated text actually served (a newer t.j. than the map's).
  currentEli: string;
  amendmentsAfter: CoreAmendment[];
  // Found by a check but not applied yet (automatic updates off): a newer
  // t.j. replaces the text, new amendments are added to RAG as documents.
  pendingConsolidated: CoreAmendment | null;
  pendingAmendments: CoreAmendment[];
  // Amendments the served t.j. already contains that are not in force yet
  // (ELI "Akty zmieniające" of the base act: entry into force after today).
  notYetInForce: CoreAmendmentInForce[];
  // MAP: z map DR; VERIFIED: dołączony po weryfikacji przepisu w ELI;
  // USER: dodany przez użytkownika (sprawdzony w ELI przy dodaniu).
  origin: "MAP" | "VERIFIED" | "USER";
  addedAt: string | null;
  addedBy: string | null;
  plain?: CoreActRef["plain"];
};

/**
 * Why the copy of an act cannot be taken as the current wording (verification
 * from the copy is refused and the act must be checked in ELI), or null.
 */
// ELI status of a text that is no longer law ("uchylony", "uznany za uchylony",
// "wygaśnięcie aktu"); a superseded t.j. is replaced by the newer one before use.
const NOT_IN_FORCE = /uchylon|wygaśnięcie|nieobowiązując/iu;

export function coreLawEliCaution(
  act: Pick<CoreActSummary, "amendmentsAfter" | "pendingConsolidated" | "pendingAmendments"> &
    Partial<Pick<CoreActSummary, "eli" | "textSource" | "notYetInForce" | "status">>
): string | null {
  const replaced = act.eli ? replacedTreatyText(act.eli) : null;
  if (replaced) return replaced;
  if (act.status && NOT_IN_FORCE.test(act.status)) {
    return `akt nieobowiązujący według ELI (${act.status})`;
  }
  if (act.notYetInForce?.length) {
    const listed = act.notYetInForce.map((item) => `${item.eli} od ${item.from}`).join(", ");
    return `tekst jednolity zawiera zmiany jeszcze nieobowiązujące (${listed}) — do zdarzeń sprzed tych dat stosuje się brzmienie sprzed zmiany`;
  }
  if (act.pendingConsolidated) return "w ELI jest nowszy tekst jednolity, jeszcze niezastosowany";
  if (act.pendingAmendments.length) {
    return `nowe nowelizacje w ELI, jeszcze niezastosowane (${act.pendingAmendments.length})`;
  }
  if (act.amendmentsAfter.length) return `nowelizacje po tekście jednolitym (${act.amendmentsAfter.length})`;
  if (act.textSource === "ocr") return "tekst odczytany OCR ze skanu (bez warstwy tekstowej), możliwe błędy odczytu";
  return null;
}

/**
 * Sprawdzenie w ELI przy użyciu kopii. CURRENT: ELI nie ma nowszego t.j. ani nowych
 * nowelizacji; UPDATE_FOUND: ma (kopia odświeżana w tle, do tego czasu odmowa z kopii);
 * UNREACHABLE: ELI nie odpowiada, kopia tylko z wyraźną informacją; NO_COPY: brak tekstu.
 */
export type CoreLawUseCheck = {
  state: "CURRENT" | "UPDATE_FOUND" | "UNREACHABLE" | "NO_COPY";
  checkedAt: string | null;
  error?: string;
};

/** A copy of an old PDF with articles missing from the numbering, read before 2026-12-31: the Constitution had lost 12, the ECHR 11. */
export function gapsUnchecked(record: Partial<Pick<CoreActRecord, "eli" | "textSource" | "gapsChecked" | "extractionCheck">>): boolean {
  return record.textSource === "pdf" && !record.gapsChecked && Boolean(record.extractionCheck?.gaps.length) && Number(/^(?:DU|MP)\/(\d{4})\//u.exec(record.eli ?? "")?.[1] ?? 9999) <= 2011;
}

/** Numbers missing between 1 and the last article. */
function articleGaps(order: readonly string[]): number[] {
  const numbers = new Set(order.map((id) => Number.parseInt(id, 10)));
  return Array.from({ length: Math.max(0, ...numbers) }, (_, index) => index + 1).filter((number) => !numbers.has(number));
}

/** Kopia sprzed kotwic jednostek: link bez kotwicy, do ponownego pobrania. */
/** A copy read before 2026-12-27 from a file with whole pages of the issue (until 2011): it may hold the next act's provisions as its own. */
export function sharedPagesUnchecked(record: Partial<Pick<CoreActRecord, "eli" | "textSource" | "ownPages">>): boolean {
  return record.textSource === "pdf" && !record.ownPages && Number(/^(?:DU|MP)\/(\d{4})\//u.exec(record.eli ?? "")?.[1] ?? 9999) <= 2011;
}

const FILE_COMES_WITHIN_MS = 60 * 24 * 60 * 60 * 1000;
/** ELI lists an act some hours or days before its file (DU/2026/1761): read then, the copy held it with no text for good. */
const fileMayCome = (promulgation: string | null | undefined, at: number): boolean => at - Date.parse(promulgation ?? "") <= FILE_COMES_WITHIN_MS;

export function needsAnchorUpgrade(record: Pick<CoreActRecord, "extraction" | "textSource" | "articleOrder" | "ocrColumns"> & Partial<Pick<CoreActRecord, "title" | "type" | "pages" | "mszChecked" | "eli" | "ownPages" | "gapsChecked" | "extractionCheck" | "text" | "promulgation" | "fetchedAt">>): boolean {
  if (sharedPagesUnchecked(record) || gapsUnchecked(record)) return true;
  if (record.textSource === "none") return !record.text && fileMayCome(record.promulgation, Date.parse(record.fetchedAt ?? ""));
  if (record.textSource === "ocr") return !record.ocrColumns;
  if (record.title && treatyWithoutText({ ...record, title: record.title, type: record.type ?? null })) return record.mszChecked !== MSZ_SEARCH;
  return (
    (record.extraction ?? 0) < EXTRACTION_VERSION &&
    (record.textSource === "html" || record.textSource === "pdf") &&
    record.articleOrder.length > 0
  );
}

export type CoreLawChange = {
  at: string;
  kind: "CONSOLIDATED" | "AMENDMENT" | "ADDED" | "REMOVED" | "REPEALED";
  actEli: string;
  eli: string;
  title: string | null;
};

export type CoreLawActStatus = CoreActSummary & {
  // UNAVAILABLE: ELI nie publikuje tekstu aktu (np. sam skan strony z odesłaniem do załącznika).
  state: "CURRENT" | "UPDATE_AVAILABLE" | "CHECK_DUE" | "MISSING" | "ERROR" | "UNAVAILABLE";
};

// Pobieranie w toku: OCR dużego skanu trwa długo, więc UI pokazuje postęp zamiast starego błędu.
export type CoreLawProgress = {
  eli: string;
  phase: "download" | "extract" | "ocr";
  done: number;
  total: number;
};

export type CoreLawStatus = {
  autoApply: boolean;
  refreshing: boolean;
  progress: CoreLawProgress | null;
  blockedUntil: string | null;
  lastCheckAt: string | null;
  counts: {
    consolidated: number;
    amendments: number;
    other: number;
    articles: number;
  };
  pending: { consolidated: number; amendments: number };
  recent: CoreLawChange[];
  acts: CoreLawActStatus[];
};

export type CoreAmendmentInForce = { eli: string; title: string | null; from: string };

export type CoreAmendment = {
  eli: string;
  title: string | null;
  promulgation: string | null;
};

export type CoreLawFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

const ELI_API = "https://api.sejm.gov.pl/eli";
// Texts are downloaded once. Consolidated texts are re-checked (ELI relations
// only, no text) at most once a day for new amendments or a newer t.j.
const CHECK_AFTER_MS = 24 * 60 * 60 * 1000;
// Following /eli/changes/acts, a full per-act check once a week (user's proposal, task 08.4).
const FULL_CHECK_AFTER_MS = 7 * CHECK_AFTER_MS;
// The feed counts as followed when it answered within two days.
const CHANGES_FRESH_MS = 2 * CHECK_AFTER_MS;
const CHANGES_EVERY_MS = 60 * 60 * 1000;
const CHANGES_RULE = 2;
const CHANGES_REACH_MS = 60 * CHECK_AFTER_MS;
const RETRY_AFTER_BLOCK_MS = 60 * 60 * 1000;
const SCHEDULE_TICK_MS = 60 * 60 * 1000;
const REQUEST_GAP_MS = 750;
const REQUEST_TIMEOUT_MS = 90_000;
// Tekst ogłoszony w Dz.U. bywa całym numerem z załącznikami (umowa MRG Polska–Ukraina:
// 608 stron, 8 MB), więc kopia ELI ma własne, wyższe limity niż dokumenty sprawy.
const CORE_LAW_PDF_LIMITS = { maxBytes: 128 * 1024 * 1024, maxPages: 5_000, maxTextChars: 60_000_000 };
const PDF_TIMEOUT_MS = 10 * 60_000;
// Strona, na której po usunięciu nagłówka Dz.U. zostaje mniej znaków, jest skanem.
const OCR_MIN_PAGE_CHARS = 40;
// In a scan, a page next to an image page with less text than this may hold only the issue's heading over an
// image (DU/2011/382: art. 1-2 of the protocol; headings have 470-1050 characters, whole pages over 1700).
const OCR_PART_PAGE_CHARS = 1_200;
// OCR idzie strona po stronie, każda zapisywana od razu: strona trwa 2-4 min na słabszym komputerze,
// a przerwana partia 25 stron traciła całą pracę i zaczynała się od nowa (raport z testów 0.2.61).
const OCR_BATCH_PAGES = 1;
// Po tylu nieudanych podejściach do tej samej strony akt czeka tydzień (użytkownik może wymusić).
const OCR_PAGE_ATTEMPTS = 3;
const OCR_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
const OCR_MAX_PAGES = 1_000;
// 2: the translations after the Polish text of a treaty are recognised by their length in letters.
const OCR_READING_RULE = 2;
const MAX_CONSECUTIVE_FAILURES = 5;
// Przy użyciu kopii relacje aktu są sprawdzane w ELI co kwadrans (jak dotąd), ale w tle:
// odpowiedź nie czeka na ELI (zgłoszenie 2026-11-11), a wykryta zmiana kieruje kolejne odczyty
// do ELI. Czekanie tylko przy pierwszym użyciu aktu albo kopii niesprawdzanej ponad limit świeżości.
const USE_CHECK_AFTER_MS = 15 * 60 * 1000;
const USE_CHECK_TIMEOUT_MS = 8_000;
// Nieudane sprawdzenie (ELI wolne lub niedostępne) nie jest ponawiane przy każdym przepisie
// tego aktu: przez ten czas kolejne użycia dostają od razu UNREACHABLE.
const USE_CHECK_RETRY_AFTER_MS = 5 * 60 * 1000;
// Kopie sprzed kotwic jednostek (extraction < 3) są pobierane ponownie, partiami.
const ANCHOR_UPGRADES_PER_RUN = 5;
// Possibly another act's provisions in the text: these do not wait weeks for their turn.
const SHARED_PAGES_PER_RUN = 60;
const NOTE_CHARS = 400;

// "Dz.U. 2011 Nr 230, poz. 1370", "Dz.U. 2026 poz. 421, 638 i 901", "Dz.U. z 2024 r. poz. 1".
const REF_PATTERN =
  /Dz\.\s?U\.\s?(?:z\s)?(\d{4})\s?(?:r\.\s?,?\s?)?(?:[Nn]r\s?\d+\s?,?\s)?poz\.\s?(\d+)((?:\s*(?:,|\si)\s*(?:\d{4}\s?poz\.\s?)?\d+(?!\d|\.\d))*)(\s*t\.\s?j\.)?/g;

function cleanNote(line: string): string {
  return line
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NOTE_CHARS);
}

// "✅ DODANE 2026-10-04 (AUDYT-2026-10-04h):" — a status note of the map, not the act's name.
// "było „Dz.U. 2007 poz. 75”", "poprzedni t.j. Dz.U. 2024 poz. 135", "nie mylić z ...",
// "potwierdzone krzyżowo w Dz.U. ...": a number the map names only to set it aside.
const HISTORICAL_MENTION =
  /(?:było|poprzedn\p{L}*|dawn\p{L}*|błędn\p{L}*|zamiast|zastąpi\p{L}*|potwierdzon\p{L}*\s+krzyżowo\s+w)\s*[„"“(]?[^|„"“]{0,30}$/iu;

function historicalMention(line: string, index: number): boolean {
  const cellStart = line.lastIndexOf("|", index) + 1;
  return HISTORICAL_MENTION.test(line.slice(Math.max(cellStart, index - 45), index));
}

const STATUS_NOTE =
  /^[\s✅⚠⛔🟨⬛\uFE0F]*(?:DODANE|DODANY|NOWY|NOWE|ZMIANA|ZMIENIONE|UWAGA|AKTUALIZACJA|SYNCHRONIZACJA|KOREKTA)\b[^:]*:\s*/iu;

function labelFor(line: string): string | null {
  const bold = /\*\*(?:Baza\s+)?([^*:]{1,40}):\*\*/.exec(line);
  if (bold?.[1] && !STATUS_NOTE.test(`${bold[1]}:`)) return bold[1].trim();
  if (line.trim().startsWith("|")) {
    const cell = line.split("|")[1]?.replace(/\*\*/g, "").replace(STATUS_NOTE, "").trim();
    if (cell && !/^-+$/.test(cell) && !/^Akt prawny$/i.test(cell) && !/^Zakres$/i.test(cell)) {
      return cell.slice(0, 80);
    }
  }
  return null;
}

/**
 * Which jurisdictions' acts the index keeps current. On a desktop: only the chosen one (its domain
 * skills and routing map; another country's acts are not downloaded). In server mode the whole corpus,
 * every jurisdiction's package, since accounts may work under different legal systems.
 */
export type CoreLawScope = "active" | "all";
let scopeOf: () => CoreLawScope = () => "active";
export function setCoreLawScope(scope: () => CoreLawScope): void {
  scopeOf = scope;
}
export function coreLawScope(): CoreLawScope {
  return scopeOf();
}

// A domain skill the index covers: the chosen jurisdiction's, or in server mode any jurisdiction's.
function coveredDomainSkill(corpusRoot: string, name: string): boolean {
  // A country without a package (Settings) has no domain skills: Polish acts are not updated for it.
  if (scopeOf() === "active") return Boolean(activeJurisdictionPack()) && isDomainSkill(name);
  const prefixes = new Set(["dr", ...listJurisdictions(corpusRoot).map((provider) => provider.domainPrefix).filter(Boolean)]);
  return [...prefixes].some((prefix) => new RegExp(`^${prefix}-\\d{2}-`, "u").test(name));
}

function mapFiles(corpusRoot: string): Array<{ domain: string; file: string }> {
  const files: Array<{ domain: string; file: string }> = [];
  for (const entry of fs.readdirSync(corpusRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !coveredDomainSkill(corpusRoot, entry.name)) continue;
    const file = path.join(corpusRoot, entry.name, "MAPA-AKTOW.md");
    if (fs.existsSync(file)) files.push({ domain: entry.name, file });
    // All in-force consolidated texts of the domain (scripts/mapy_tj.py in the skills): with the full
    // ELI catalogue on, they give the catalogue's acts their domain instead of the title heuristic.
    const catalogue = path.join(corpusRoot, entry.name, "KATALOG-TJ.md");
    if (fullCatalogOn() && fs.existsSync(catalogue)) files.push({ domain: entry.name, file: catalogue });
    // The domain's official forms (scripts/wzory_urzedowe.py indeksy, user 2026-12-19: "kopie wzorów
    // urzędowych dla systemu, z obowiązkiem sprawdzania zmian"): the regulations that set them are
    // kept locally and checked daily like the catalogue's acts, under the same switch.
    const forms = path.join(corpusRoot, entry.name, "WZORY-URZEDOWE.md");
    if (fullCatalogOn() && fs.existsSync(forms)) files.push({ domain: entry.name, file: forms });
  }
  // The jurisdictions' routing maps (Polish law: prawo-polskie-v2/ROUTING-MAP.md): the chosen one,
  // or in server mode every package's.
  const routings = scopeOf() === "all"
    ? listJurisdictions(corpusRoot).map((provider) => ({ domain: provider.pack, map: provider.domains || `${provider.pack}/ROUTING-MAP.md` }))
    : [{ domain: activeJurisdictionPack(), map: jurisdictionDomainMap(corpusRoot) }];
  for (const { domain, map } of routings) {
    if (!domain || !map) continue;
    const routing = corpusFile(corpusRoot, map);
    if (fs.existsSync(routing) && !files.some((item) => item.file === routing)) files.push({ domain, file: routing });
  }
  return files.sort((a, b) => a.domain.localeCompare(b.domain));
}

/**
 * Source registries of a domain (dr-* /references/<zakres>/sources.json): the acts whose
 * full texts the skill ships, e.g. the amendments after the last t.j. of PrUp/PrRestr.
 */
function sourceRegistries(corpusRoot: string): Array<{ domain: string; file: string }> {
  const files: Array<{ domain: string; file: string }> = [];
  for (const entry of fs.readdirSync(corpusRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !coveredDomainSkill(corpusRoot, entry.name)) continue;
    const references = path.join(corpusRoot, entry.name, "references");
    let scopes: fs.Dirent[];
    try {
      scopes = fs.readdirSync(references, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const scope of scopes) {
      const file = path.join(references, scope.name, "sources.json");
      if (scope.isDirectory() && fs.existsSync(file)) files.push({ domain: entry.name, file });
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

// Only amendments: "historyczny_nie_stosuj_jako_biezacy" texts (original acts, superseded
// t.j.) are reference points for a past state, not wording to quote as current law.
const REGISTRY_ROLES = new Set(["nowelizacja"]);

// ELI title of an act that amends others ("Ustawa z dnia ... o zmianie ustawy ...").
const AMENDING_ACT = /^Ustawa(?: z dnia [^,]{5,40}?)? (?:o zmianie|zmieniająca)\b/u;

/** All Dz.U. acts named in the domain act maps, the routing map and the source registries. */
export function extractCoreActs(corpusRoot: string): CoreActRef[] {
  const acts = new Map<string, CoreActRef>();
  const add = (
    eli: string,
    consolidated: boolean,
    domain: string,
    label: string | null,
    note: string
  ) => {
    const current =
      acts.get(eli) ??
      { eli, consolidated: false, labels: [], domains: [], notes: [] };
    current.consolidated ||= consolidated;
    if (label && !current.labels.includes(label)) current.labels.push(label);
    if (!current.domains.includes(domain)) current.domains.push(domain);
    if (note && current.notes.length < 6 && !current.notes.includes(note)) {
      current.notes.push(note);
    }
    acts.set(eli, current);
  };

  for (const { domain, file } of mapFiles(corpusRoot)) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const label = labelFor(line);
      const note = cleanNote(line);
      // The row's name belongs to its first act; the others in the row (amendments,
      // "nie mylić z ...") are named by their ELI title, not by this row.
      let first = true;
      for (const match of line.matchAll(REF_PATTERN)) {
        if (historicalMention(line, match.index ?? 0)) continue;
        const year = match[1]!;
        const tail = match[3] ?? "";
        const consolidated = Boolean(match[4]) && tail.trim() === "";
        add(`DU/${year}/${Number(match[2])}`, consolidated, domain, first ? label : null, note);
        first = false;
        let currentYear = year;
        for (const item of tail.split(/,|\si\s/).map((part) => part.trim()).filter(Boolean)) {
          const withYear = /^(\d{4})\s?poz\.\s?(\d+)$/.exec(item);
          if (withYear) {
            currentYear = withYear[1]!;
            add(`DU/${currentYear}/${Number(withYear[2])}`, false, domain, null, note);
          } else if (/^\d+$/.test(item)) {
            add(`DU/${currentYear}/${Number(item)}`, false, domain, null, note);
          }
        }
      }
    }
  }
  for (const { domain, file } of sourceRegistries(corpusRoot)) {
    let sources: unknown;
    try {
      sources = (JSON.parse(fs.readFileSync(file, "utf8")) as { sources?: unknown }).sources;
    } catch {
      continue;
    }
    if (!Array.isArray(sources)) continue;
    const scope = path.basename(path.dirname(file));
    for (const source of sources as Array<{ eli?: unknown; role?: unknown; id?: unknown }>) {
      if (typeof source.eli !== "string" || typeof source.role !== "string") continue;
      const eli = /^DU\/(\d{4})\/(\d+)$/.exec(source.eli);
      if (!eli || !REGISTRY_ROLES.has(source.role)) continue;
      const id = typeof source.id === "string" ? ` (${source.id})` : "";
      add(`DU/${eli[1]}/${Number(eli[2])}`, false, domain, null, cleanNote(`references/${scope}/sources.json: ${source.role}${id}`));
    }
  }
  return [...acts.values()].sort(
    (a, b) =>
      Number(b.consolidated) - Number(a.consolidated) ||
      a.eli.localeCompare(b.eli, "en", { numeric: true })
  );
}

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  ndash: "–",
  mdash: "—",
  sect: "§",
  bdquo: "„",
  rdquo: "”",
  hellip: "…"
};

const EXTRACTION_VERSION = 5;
// Odczyt PDF w kopii: pdf.js (warstwa tekstowa), wiersze i elementy łączone geometrią.
const PDF_EXTRACTOR = "pdf.js-lines/2";

export { withoutQuotedHtmlUnits };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    // Treść odnośnika w dymku (<span class="tooltip-text">) i jego znacznik „2)” nie należą
    // do brzmienia przepisu: bez tego trafiały do środka artykułu („społeczny.2)Zdanie trzecie…”).
    .replace(/<span class="tooltip-text">[\s\S]*?<\/span>\s*<\/span>/gi, "")
    .replace(/<sup[^>]*>\s*\d{1,3}\)\s*<\/sup>/gi, "")
    // Zbiorcza lista odnośników na końcu dokumentu (<div class="gloss">) i przycisk „Pokaż
    // całość”: inaczej doklejały się do ostatniego artykułu (KSH t.j. 2024/18, art. 633).
    .replace(/<div class="gloss"[^>]*>\s*<div>[^<]*<\/div>\s*<div>[\s\S]*?<\/div>\s*<\/div>/gi, "")
    .replace(/<div id="show-all"[\s\S]*?<\/div>/gi, "")
    // Indeks górny numeru artykułu (<sup>1</sup>) jak w PDF: „Art. 11[1].”, nie „Art. 111.”.
    .replace(/<sup[^>]*>\s*(\d+[a-z]{0,4})\s*<\/sup>/gi, "[$1]")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|table|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (entity, name: string) => ENTITIES[name.toLowerCase()] ?? entity)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const NOTE_PLACEHOLDER = "\u2060";

/**
 * HTML t.j. z odnośnikami: znacznik odnośnika (<sup>6)</sup> z dymkiem) zostaje w tekście jako
 * „6 )” — jak w PDF — a treść odnośnika trafia do footnotes. Znacznik przy nagłówku artykułu
 * („Art. 3b<sup>6)</sup>.”) staje za kropką, żeby nagłówek był rozpoznany.
 */
export function htmlToTextWithNotes(html: string): { text: string; footnotes: Record<string, string> } {
  const footnotes: Record<string, string> = {};
  const marked = html.replace(
    /<a class="gloss-link[^"]*"[^>]*>\s*<sup>\s*(\d{1,3})\)\s*<\/sup>\s*<span class="tooltip-text">\s*<span class="pro-gloss-inner">([\s\S]*?)<\/span>\s*<\/span>\s*<\/a>/giu,
    (_, number: string, body: string) => {
      footnotes[number] = htmlToText(body).replace(/\s+/gu, " ").trim();
      return `${NOTE_PLACEHOLDER}${number}${NOTE_PLACEHOLDER}`;
    }
  );
  const text = htmlToText(marked)
    .replace(
      new RegExp(String.raw`((?:Art\.|§)\s*\d+[a-z]*(?:\[[^\]\n]+\][a-z]*)?)\s*${NOTE_PLACEHOLDER}(\d{1,3})${NOTE_PLACEHOLDER}\s*\.`, "gu"),
      "$1. $2 )"
    )
    .replace(new RegExp(String.raw`\s*${NOTE_PLACEHOLDER}(\d{1,3})${NOTE_PLACEHOLDER}`, "gu"), " $1 )");
  return { text, footnotes };
}

/**
 * A word carried over at a line end ("zna-\nleziony") joined back. A compound written with a hyphen
 * ("wodno-\nbłotnych") keeps it when the document writes it so within a line, or does not have the
 * joined form anywhere (test konektorów 01.11.2026: "obszarów wodno- błotnych" in art. 17 u.o.p.);
 * a carried-over word the document has whole elsewhere is joined.
 */
export function joinLineBreakHyphens(text: string, documentWords?: ReadonlySet<string>): string {
  // Polish typesetting repeats the hyphen of a compound at the start of the next line ("wodno-" /
  // "-błotnych", Dz.U. 2026 poz. 1315); a hyphen set as its own run inside a line comes out as
  // "wodno- błotnych". Both are one compound word (test of connectors 2026-12-01, case E03).
  text = text
    .replace(new RegExp(`(\\p{L}+)-[ \\t]*\\n(${SMALL_LINE_MARK}?)[ \\t]*-[ \\t]*(\\p{Ll}+)`, "gu"), "$1-$2$3")
    .replace(/(\p{L}{3,})- (?!(?:i|oraz|lub|albo|czy|a|bądź|ani)(?!\p{L}))(\p{Ll}{3,})/gu, "$1-$2");
  const pattern = new RegExp(`(\\p{L}+)-[ \\t]*\\n(${SMALL_LINE_MARK}?)(\\p{Ll}+)`, "gu");
  const words = new Set([...wordsOf(text), ...(documentWords ?? [])]);
  return text.replace(pattern, (_whole, first: string, mark: string, second: string) => {
    const joined = `${first}${second}`.toLocaleLowerCase("pl");
    const compound = `${first}-${second}`.toLocaleLowerCase("pl");
    // Dokument pisze złożenie łącznie w innej formie („cywilnoprawnej” obok przeniesionego
    // „cywilno-/prawnych”, u.r.p. t.j. 2024/499 art. 36²): łącznik był tylko przeniesieniem.
    const solidElsewhere = () => {
      const stem = `${first}${second.slice(0, 4)}`.toLocaleLowerCase("pl");
      for (const word of words) if (word.startsWith(stem)) return true;
      return false;
    };
    const keepHyphen = words.has(compound) || (!words.has(joined) && /o$/iu.test(first) && first.length >= 4 && /(?:ych|ego|emu|ymi|ym|ej|ą|y|a|e|i)$/u.test(second) && COMPOUND_FIRST.test(first) && !solidElsewhere());
    return `${first}${keepHyphen ? "-" : ""}${mark}${second}`;
  });
}

// First parts of compound adjectives written with a hyphen in statutes ("wodno-błotny", "społeczno-
// gospodarczy", "prawno-administracyjny"): a word stem ending "-no/-czo/-sko/-cko/-wo" of 5+ letters.
const COMPOUND_FIRST = /(?:wodno|społeczno|gospodarczo|prawno|naukowo|techniczno|organizacyjno|finansowo|administracyjno|ekonomiczno|kulturowo|przyrodniczo|krajobrazowo|rolno|leśno|medyczno|polsko|biało|czerwono|północno|południowo|wschodnio|zachodnio|środkowo|wojskowo|cywilno|karno|dydaktyczno|badawczo|informacyjno|edukacyjno|sanitarno|epidemiologiczno|budowlano|kanalizacyjno|wodociągowo|ciepłowniczo|energetyczno|górniczo|turystyczno|rekreacyjno|sportowo|mieszkaniowo|usługowo|handlowo|przemysłowo|produkcyjno|magazynowo|transportowo|komunikacyjno|drogowo|kolejowo|lotniczo|morsko|rzeczno|śródlądowo|morsko)$/iu;

// Nagłówek/stopka strony Dz.U. z ISAP ("©Kancelaria Sejmu s. 12/180", data t.j.) przerywa
// artykuł na granicy stron i psułby porównanie cytatu.
/** Słowa tekstu (małymi literami) do rozstrzygania przeniesień; dla całego dokumentu: documentWords. */
function wordsOf(text: string): string[] {
  return (text.match(/\p{L}+(?:-\p{L}+)*/gu) ?? []).map((word) => word.toLocaleLowerCase("pl"));
}

/**
 * Słownik całego dokumentu: przeniesienie na stronie rozstrzyga też forma z innej strony („cywilno-/
 * prawnych” na stronie bez innej formy, a „cywilnoprawnej” na kilku innych; u.r.p. t.j. 2024/499 art. 36²).
 */
export function documentWords(pageTexts: readonly string[]): Set<string> {
  const words = new Set<string>();
  for (const page of pageTexts) for (const word of wordsOf(page)) words.add(word);
  return words;
}

export function stripPdfPageHeaders(text: string, words?: ReadonlySet<string>): string {
  // Wiersz małą czcionką ma na początku SMALL_LINE_MARK; filtry nagłówków go pomijają.
  const plain = (line: string) => line.replaceAll(SMALL_LINE_MARK, "");
  return text
    .split("\n")
    .filter((line) => !/^\s*©?\s*Kancelaria Sejmu\s+s\.\s*\d+\s*\/\s*\d+\s*$/iu.test(plain(line)))
    .filter((line) => !/^\s*\d{4}-\d{2}-\d{2}\s*$/u.test(plain(line)))
    .filter((line) => !/^\s*Dziennik Ustaw(?:\s+Nr\s*\d+)?\s*[–—-]\s*\d+\s*[–—-]\s*Poz\.\s*\d+(?:\s*,\s*\d+)*(?:\s*i\s*\d+)?(?:\s+www\.rcl\.gov\.pl)?\s*$/iu.test(plain(line)))
    .filter((line) => !/^\s*www\.rcl\.gov\.pl\s*$/iu.test(plain(line)))
    // OCR dzieli nagłówek na dwa wiersze: "Dziennik Ustaw Nr 103 — 7712 —" i "Poz. 858".
    .filter((line) => !/^\s*Dziennik Ustaw(?:\s+Nr\s*\d+)?\s*[–—-]\s*\d+\s*[–—-]?\s*$/iu.test(plain(line)))
    .filter((line) => !/^\s*Poz\.\s*\d+(?:\s*,\s*\d+)*(?:\s*i\s*\d+)?\s*$/iu.test(plain(line)))
    .join("\n")
    // Przeniesienie wyrazu na granicy wiersza ("zna-\nleziony"), także w przypisie.
    // Bez poprawiania pisowni „nie”: tekst urzędowy zostaje, jak jest w Dz.U. Wydruk KP t.j. 2026/1245
    // art. 180² ma „niewiększą” (sprawdzone obrazem strony 65); dawne rozdzielanie zmieniało brzmienie
    // przepisu (test różnicowy z legal-cite 2026-12-08). Odstęp widoczny na wydruku zachowuje
    // joinLineItems (sklejanie tylko przy przerwie < 0,12 em).
    .replace(/[\s\S]*/u, (whole) => joinLineBreakHyphens(whole, words));
}

// PDF Dz.U. z lat ok. 2000-2011 mają kroje z własnym kodowaniem: pdf.js zwraca "mi´dzy Rzàdem ma∏ego"
// zamiast "między Rządem małego". Kroje Univers/Times "PL": bajty MacCE odczytane jako MacRoman.
const DZU_MAC_MAP: Record<string, string> = {
  "à": "ą", "ç": "ć", "´": "ę", "∏": "ł", "ƒ": "ń", "Ê": "ś", "ê": "ź", "˝": "ż",
  "Ñ": "Ą", "å": "Ć", "¢": "Ę", "¸": "Ł", "¡": "Ń", "Â": "Ś", "è": "Ź", "˚": "Ż"
};
// Wklejone formularze (np. DU/2001/81) mają kroje "CE": CP1250 odczytane jako CP1252. Ten sam znak
// znaczy tam co innego (Ñ to "Ń", a w krojach PL "Ą"), dlatego mapę wybiera się osobno dla wiersza.
const DZU_CE_MAP: Record<string, string> = {
  "¹": "ą", "æ": "ć", "ê": "ę", "³": "ł", "ñ": "ń", "œ": "ś", "Ÿ": "ź", "¿": "ż",
  "¥": "Ą", "Æ": "Ć", "Ê": "Ę", "£": "Ł", "Ñ": "Ń", "Œ": "Ś", "¯": "Ż"
};
const MAC_MARK = /[´∏ƒ˝¸˚¡¢Âàå]/u;
const CE_MARK = /\p{L}[³¹¿œ]\p{L}|\p{L}[£¥Œ¯]|[£Œ¯]\p{Lu}|(?<!\p{L})(?:œ\p{L}|z³)/u;

/** Naprawia tekst PDF Dz.U. z błędnym kodowaniem czcionki; inny tekst bez zmian. */
export function repairDzuPdfEncoding(text: string): string {
  // Te znaki obok litery nie występują w poprawnym polskim tekście.
  const mac = /\p{L}[´∏˝ƒ]|[∏˝]\p{L}|\p{Lu}[¸˚¡¢]\p{Lu}/u.test(text);
  if (!mac && !CE_MARK.test(text)) return text;
  return text.split("\n").map((line) => {
    if (!MAC_MARK.test(line) && CE_MARK.test(line)) {
      // "m³", "cm³" zostaje jednostką objętości.
      return line.replace(/(?<!(?<!\p{L})[cdk]?m)³|[¹æêñœŸ¿¥ÆÊ£ÑŒ¯]/gu, (char) => DZU_CE_MAP[char] ?? char);
    }
    return mac ? line.replace(/[àç´∏ƒÊê˝Ñå¢¸¡Âè˚]/gu, (char) => DZU_MAC_MAP[char] ?? char) : line;
  }).join("\n");
}

function articleBase(id: string): number {
  return Number.parseInt(id, 10);
}

/**
 * Luki i zaburzenia numeracji artykułów po wyciągnięciu tekstu. W tekście jednolitym
 * uchylone artykuły zostają jako "Art. N. (uchylony)", więc luka zwykle znaczy zgubiony
 * nagłówek: tekst brakującego artykułu dopisał się do poprzedniego.
 */
export function checkArticleExtraction(text: string, order: string[]): ExtractionCheck {
  // Zakres „Art. 133–142. (pominięte)” to jeden nagłówek: liczy się raz, numery z niego nie są luką.
  const headings = [...text.matchAll(articleHeadingPattern())];
  const marks = headings.map((match) => articleIdsFromHeading(match)[0]!);
  const startOf = new Map<string, number>();
  headings.forEach((match, index) => {
    if (!startOf.has(marks[index]!)) startOf.set(marks[index]!, match.index!);
  });
  const gaps: string[] = [];
  const suspect = new Set<string>();
  let outOfOrder = 0;
  for (let index = 1; index < order.length; index += 1) {
    const previous = articleBase(order[index - 1]!);
    const current = articleBase(order[index]!);
    // Luka po rozdziale uchylonym w całości („Rozdział 13\n(uchylony)”, PrAut t.j. 2025/24) to
    // nie zgubiony nagłówek: między artykułami stoi nagłówek jednostki z „(uchylony)”.
    const between = text.slice(startOf.get(order[index - 1]!) ?? 0, startOf.get(order[index]!) ?? 0);
    if (current > previous + 1 && /\n(?:Rozdział|ROZDZIAŁ|DZIAŁ|Dział|Oddział|TYTUŁ|Tytuł)\s[^\n]*\n\s*\(uchylon[yae]\)/u.test(between)) {
      continue;
    }
    if (current > previous + 1) {
      gaps.push(current === previous + 2 ? String(previous + 1) : `${previous + 1}–${current - 1}`);
      suspect.add(order[index - 1]!);
    } else if (current < previous) {
      outOfOrder += 1;
      suspect.add(order[index - 1]!);
    }
  }
  const seen = new Set<string>();
  let duplicates = 0;
  marks.forEach((id, index) => {
    if (seen.has(id)) {
      duplicates += 1;
      if (index > 0) suspect.add(marks[index - 1]!);
    }
    seen.add(id);
  });
  return { gaps, outOfOrder, duplicates, suspectArticles: [...suspect].filter((id) => order.includes(id)) };
}

/**
 * Article number -> article text. The first occurrence of a number wins; later occurrences
 * (t.j. drukuje cały artykuł w dwóch brzmieniach: obecnym i wchodzącym w życie) są w repeats.
 */
export function splitArticles(text: string): {
  order: string[];
  articles: Record<string, string>;
  repeats: Record<string, string[]>;
} {
  // "Art. 5." w ustawach, "Art. 11[1]." (art. 11¹) w PDF Dz.U.; "Artykuł 5" w umowach międzynarodowych.
  const marks = [...text.matchAll(articleHeadingPattern())].map((match) => ({
    ids: articleIdsFromHeading(match),
    start: match.index! + (match[0].startsWith("\n") ? 1 : 0)
  }));
  const order: string[] = [];
  const articles: Record<string, string> = {};
  const repeats: Record<string, string[]> = {};
  marks.forEach((mark, index) => {
    const end = marks[index + 1]?.start ?? text.length;
    const body = text.slice(mark.start, end).trim();
    if (articles[mark.ids[0]!] !== undefined) {
      if (mark.ids.length === 1) (repeats[mark.ids[0]!] ??= []).push(body);
      return;
    }
    // „Art. 133–142. (pominięte)”: każdy numer z zakresu ma ten wpis, a art. 132 go nie wchłania.
    for (const id of mark.ids) {
      if (articles[id] !== undefined) continue;
      articles[id] = body;
      order.push(id);
    }
  });
  return { order, articles, repeats };
}

/**
 * A regulation's main unit is the paragraph ("§ 5."), not the article: the copy split by "Art." kept
 * 2440 of 2444 regulations without units (check 2026-12-21). The paragraphs at a line start, keyed
 * "§5" as normalizeArticleId writes "§ 5"; a paragraph printed again (annex, repeated wording) keeps
 * the first print, as articles do.
 */
/** Units a copy is read by: its articles, or a regulation's paragraphs (record() splits them at read). */
export function unitCount(record: { articleOrder: string[]; text?: string | null }): number {
  return record.articleOrder.length || (record.text ? splitParagraphs(record.text).order.length : 0);
}

/** Articles or paragraphs printed in a text. */
/**
 * The share of words with a sign inside them, a capital after a small letter or signs alone. Whole acts have under 1%,
 * the worst readable ones about 10%; from 12% on the words themselves are wrong (DU/1988/65: 39%, DU/1984/247: 24%).
 */
export function damagedLayer(text: string): boolean {
  const words = text.split(/\s+/u).filter(Boolean);
  if (words.length < 100) return false;
  const broken = words.filter((word) =>
    /\p{L}[^\p{L}\p{N}\s\-–—./()„”"'’*,:;&+@]+\p{L}/u.test(word) || /\p{Ll}\p{Lu}/u.test(word) || /^[,.;:'’!~^•\\]+[\p{L}\p{N}]/u.test(word) ||
    (/^[^\p{L}\p{N}§]+$/u.test(word) && !/^[–\-—*/„”()|]+$/u.test(word)));
  return broken.length / words.length >= 0.12;
}

function textUnits(text: string): number {
  return unitCount({ articleOrder: splitArticles(text).order, text });
}

/**
 * The act's own provisions are whole in the text layer and only its forms after them are pictures
 * (DU/2001/408: § 1-15 on two pages, then six pages of register cards, was refused as a scan).
 * Whole: numbered from 1 without a gap, the last one says when the act takes effect, no picture before it.
 */
export function wholeActBeforeForms(pageTexts: string[], scanned: number[]): boolean {
  const last = pageTexts.findLastIndex((page) => /(?:^|\n)[ \t]*(?:§|Art\.)[ \t]*\d/u.test(page));
  if (last < 0 || scanned.some((page) => page <= last + 1)) return false;
  const text = pageTexts.slice(0, last + 1).join("\n");
  const split = splitArticles(text);
  const { order, articles } = split.order.length ? split : splitParagraphs(text);
  const numbers = order.map((id) => Number(/\d+/.exec(id)?.[0]));
  return (
    numbers.length > 1 &&
    numbers[0] === 1 &&
    numbers.every((number, index) => index === 0 || number === numbers[index - 1] || number === numbers[index - 1]! + 1) &&
    /wchodzi\s+w\s+życie/u.test(articles[order.at(-1)!] ?? "")
  );
}

/** Do the article numbers skip some across a page without text? */
export function articlesLostOnBlankPages(pageTexts: string[], scanned: number[]): boolean {
  const numbers = pageTexts.map((page) => splitArticles(`${page}\n`).order.map((id) => Number.parseInt(id, 10)));
  return scanned.some((page) => {
    const before = numbers.slice(0, page - 1).flat().at(-1);
    const after = numbers.slice(page).flat()[0];
    return before !== undefined && after !== undefined && after > before + 1;
  });
}

/**
 * A regulation's units are its paragraphs. An article quoted in it, or one left by the neighbouring act in a
 * column, made the whole regulation "art. 2" (DU/2001/1119, DU/1992/452): the articles do not start from 1.
 */
export function regulationParagraphs(type: string | null, body: string): boolean {
  if (!/^(?:Rozporządzenie|Zarządzenie)$/u.test(type ?? "")) return false;
  const articles = splitArticles(body).order;
  if (!articles.length || articles[0] === "1") return false;
  const own = splitParagraphs(body).order.filter((id) => id.startsWith("§"));
  return own[0] === "§1" && own.length > 1;
}

const ACT_HEADING = "(?:ROZPORZĄDZENIE|USTAWA|OBWIESZCZENIE|UCHWAŁA|ZARZĄDZENIE|KONWENCJA|UMOWA|PROTOKÓŁ|OŚWIADCZENIE|POSTANOWIENIE|WYROK|DEKRET)";

/**
 * Until 2011 the file of one act has whole pages of the issue: the end of the act before it and the beginning
 * of the next one. Their provisions passed for this act's own (DU/2001/1318: § 2 of item 1317 stood as its § 2).
 * Cut only when the page's own header names the other item ("Poz. 1317 i 1318"), at the printed number with an
 * act's heading under it, and only when provision 1 comes next: in two columns the number can stand after the
 * act's own text (DU/2001/408).
 */
export function withoutNeighbourActs(pageTexts: string[], printed: string[], eli: string): string[] {
  const position = Number(/^(?:DU|MP)\/\d+\/(\d+)$/.exec(eli)?.[1]);
  if (!position || !pageTexts.length) return pageTexts;
  const shares = (page: number, item: number) =>
    [...(printed[page] ?? "").matchAll(/Poz\.[ \t]*(\d+)[ \t]*(?:i|[-–—,])[ \t]*(?:\d+[ \t]*i[ \t]*)?(\d+)/gu)].some((match) => Number(match[1]) <= item && item <= Number(match[2]));
  const provision = /(?:^|\n)[ \t]*(?:§|Art\.)[ \t]*(\d+)/u;
  const heading = (page: string, item: number, following = ""): number => {
    const at = new RegExp(`(?:^|\\n)[\\s\u2063]*${item}\\.?[ \\t]*\\n[^\\p{L}\\d]*${ACT_HEADING}`, "u").exec(page)?.index ?? -1;
    // The act's own provisions can begin on its second page.
    return at >= 0 && (provision.exec(page.slice(at)) ?? provision.exec(following))?.[1] === "1" ? at : -1;
  };
  const pages = [...pageTexts];
  const own = shares(0, position - 1) ? heading(pages[0]!, position, pages[1]) : -1;
  if (own >= 0) pages[0] = withoutActPrintedBefore(pages[0]!.slice(own).trimStart());
  const last = pages.length - 1;
  const next = shares(last, position + 1) ? heading(pages[last]!, position + 1) : -1;
  if (next > 0) pages[last] = pages[last]!.slice(0, next).trimEnd();
  return pages;
}

/**
 * The file can hold the page's texts in another order than they are printed: this act first, then the end of the
 * act above it (DU/2008/180: § 1-2, then § 26-28 of item 179). The act ends with its signature and the footnotes
 * under it; the rest is cut only when its provisions do not continue this act's numbers.
 */
function withoutActPrintedBefore(page: string): string {
  const provisions = [...page.matchAll(/(?:^|\n)[ \t]*(?:§|Art\.)[ \t]*(\d+)/gu)];
  const jump = provisions.findIndex((match, index) => index > 0 && Number(match[1]) > Number(provisions[index - 1]![1]) + 1);
  if (jump < 1) return page;
  const from = provisions[jump - 1]!.index!;
  const signature = /\n(?:Prezes|Wiceprezes|Minister|Przewodnicząc|Prezydent|Marszałek|w z\.)[^\n]*:[ \t]*\p{Lu}[^\n]*(?:\n(?:[\u2063][^\n]*|[—–-]{3,}[ \t]*))*/u.exec(page.slice(from));
  if (!signature) return page;
  const end = from + signature.index + signature[0].length;
  const rest = page.slice(end);
  return end < provisions[jump]!.index! && !/(?:^|\n)[\s\u2063]*Załącznik/u.test(rest) ? page.slice(0, end).trimEnd() : page;
}

/** ELI's HTML has paragraphs that the PDF's text lacks (they stand on pages without a text layer). */
function htmlHasMore(html: string, pdf: string): boolean {
  const own = (text: string) => splitParagraphs(text.slice(Math.max(0, annexStart(text)))).order.filter((id) => id.startsWith("§"));
  const held = new Set(own(pdf));
  return own(html).some((id) => !held.has(id));
}

export function splitParagraphs(text: string): { order: string[]; articles: Record<string, string> } {
  const marks = [...text.matchAll(/(?:^|\n)[ \t]*§[ \t]*(\d+[a-z]{0,4})(?:[ \t]*\[[ \t]*(\d+)[ \t]*\]|([¹²³⁴⁵⁶⁷⁸⁹⁰]+))?[ \t]?\.(?=\s|1\.\s)/gu)].map((match) => {
    const sup = match[2] ? [...match[2]].map((digit) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(digit)]).join("") : match[3] ?? "";
    return { id: `§${match[1]}${sup}`, start: match.index! + (match[0].startsWith("\n") ? 1 : 0) };
  });
  const order: string[] = [];
  const articles: Record<string, string> = {};
  if (!marks.length) return { order, articles };
  // Annexes after the paragraphs (a fines tariff, a form) are units of their own: the last paragraph
  // ran on into the whole annex (DU/2013/1624, check 2026-12-21). The obwieszczenie's own
  // "Załącznik do obwieszczenia" heading stands before the first paragraph and is no annex.
  const annexes = [...text.matchAll(/\n[ \t]*(?:Załącznik|ZAŁĄCZNIK)(?:[ \t]+(?:nr|Nr|NR)[ \t]*(\d+[a-z]?))?\b/gu)]
    .filter((match) => match.index! > marks[0]!.start)
    .map((match) => ({ id: `załącznik${match[1] ? `nr${match[1].toLocaleLowerCase("pl")}` : ""}`, start: match.index! + 1 }));
  const firstAnnex = annexes[0]?.start ?? text.length;
  marks.filter((mark) => mark.start < firstAnnex).forEach((mark, index, own) => {
    if (articles[mark.id] !== undefined) return;
    articles[mark.id] = text.slice(mark.start, own[index + 1]?.start ?? firstAnnex).trim();
    order.push(mark.id);
  });
  annexes.forEach((annex, index) => {
    if (articles[annex.id] !== undefined) return;
    articles[annex.id] = text.slice(annex.start, annexes[index + 1]?.start ?? text.length).trim();
    order.push(annex.id);
  });
  return { order, articles };
}

// Abbreviations of the codes (as in the act maps and the questions) -> the code's name.
export const CODE_NAMES: Record<string, string> = {
  kc: "Kodeks cywilny",
  kpc: "Kodeks postępowania cywilnego",
  kk: "Kodeks karny",
  kpk: "Kodeks postępowania karnego",
  kkw: "Kodeks karny wykonawczy",
  kks: "Kodeks karny skarbowy",
  kp: "Kodeks pracy",
  kro: "Kodeks rodzinny i opiekuńczy",
  ksh: "Kodeks spółek handlowych",
  kpa: "Kodeks postępowania administracyjnego",
  kw: "Kodeks wykroczeń",
  kpw: "Kodeks postępowania w sprawach o wykroczenia",
  ppsa: "Prawo o postępowaniu przed sądami administracyjnymi",
  op: "Ordynacja podatkowa"
};

// Words of a title that name no act in particular.
const TITLE_COMMON = new Set(searchStems("ustawa dekret umowa międzynarodowa konwencja protokół porozumienie traktat układ statut sporządzona sporządzony sporządzone podpisana podpisany podpisane przyjęta dnia roku między pomiędzy Rzeczpospolita Polska Polską Polskiej Ludowej Rządem Rządu Republiki Republiką stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia niektórych oraz sprawie dotycząca"));

/** Whether a query names an act: every distinctive word of a short title, at least two of a long one. */
export function namesPlainAct(query: string, title: string): boolean {
  const asked = new Set(searchStems(query));
  const own = [...new Set(searchStems(title))].filter((stem) => !TITLE_COMMON.has(stem) && !/^\d+$/u.test(stem));
  if (!own.length) return false;
  const shared = own.filter((stem) => asked.has(stem)).length;
  return shared >= Math.min(own.length, 2) && shared * 3 >= Math.min(own.length, 9);
}

export function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLocaleLowerCase("pl");
}

// A name's search forms, kept: resolve() compares the asked act with every label of the copy, and working them
// out anew each time held the whole server for 5 s at a pleading's final check (live pleading 2026-12-22).
type NameForms = { text: string; compact: string; words: string };
const NAME_FORMS = new Map<string, NameForms>();
const NAME_FORMS_MAX = 40_000;

function nameForms(name: string): NameForms {
  const kept = NAME_FORMS.get(name);
  if (kept) return kept;
  const normalized = normalizeForSearch(name);
  const forms = {
    text: normalized.trim(),
    compact: normalized.replace(/[.\s]+/g, ""),
    words: ` ${normalized.replace(/[^\p{L}\p{N}§]+/gu, " ").trim()} `
  };
  if (NAME_FORMS.size >= NAME_FORMS_MAX) NAME_FORMS.clear();
  NAME_FORMS.set(name, forms);
  return forms;
}

type ActState = {
  // The repealed text handed over to the law of past years (retireReplaced): the search leaves it out.
  retired?: string;
  title: string | null;
  status: string | null;
  textSource: CoreActRecord["textSource"] | null;
  articleCount: number;
  fetchedAt: string | null;
  lastError: string | null;
  checkedAt?: string | null;
  relationsCheckedAt?: string | null;
  currentEli?: string;
  // The act whose consolidated text is held: ELI's list of changes names it, not the text.
  baseEli?: string;
  amendmentsAfter?: CoreAmendment[];
  pendingConsolidated?: CoreAmendment | null;
  pendingAmendments?: CoreAmendment[];
  notYetInForce?: CoreAmendmentInForce[];
  // Po trwałym błędzie pobrania: wcześniej nie ponawiać (poza wymuszonym).
  retryAt?: string | null;
  // Trwały brak tekstu w ELI (nie awaria): opis przyczyny.
  unavailable?: string | null;
  // Strona skanu, na której OCR się zatrzymał, i ile razy z rzędu.
  // since: the rule of what is read; a page given up under an older one is tried again at once.
  // A scan of an act without a consolidated text, not read yet: SHA-256 of its file.
  scanWaits?: string | null;
  ocrFailed?: { page: number; count: number; since?: number } | null;
  // The act's history in ELI from its promulgation (relations of the act itself, not of its t.j.):
  // every amending act, every consolidated text, the acts that repealed it (user 2026-12-11).
  history?: ActHistory;
  // Repealed in ELI ("Akty uchylające"): by which act and from when; a newer act under another name.
  repealedBy?: Array<{ eli: string; title: string | null; date: string | null }>;
};

export type ActHistory = {
  checkedAt: string;
  amendments: Array<{ eli: string; title: string | null; date: string | null; promulgation: string | null }>;
  consolidated: Array<{ eli: string; promulgation: string | null }>;
  repealedBy: Array<{ eli: string; title: string | null; date: string | null }>;
  /** Rulings of the Constitutional Tribunal; absent in a history kept before 0.2.141. */
  rulings?: Array<{ eli: string; title: string | null; promulgation: string | null }>;
};

/** The history of an act from its own ELI references (exported for tests). */
export function actHistory(references: unknown, at: string): ActHistory {
  const byOrder = <T extends { eli: string }>(items: T[]) => items.sort((a, b) => { const [ay, ap] = eliOrder(a.eli); const [by, bp] = eliOrder(b.eli); return ay - by || ap - bp; });
  return {
    checkedAt: at,
    amendments: byOrder(eliLinks(references, (key) => /^Akty zmieniające$/i.test(key)).map((link) => ({ eli: link.eli, title: link.title, date: link.date, promulgation: link.promulgation }))),
    consolidated: byOrder(eliLinks(references, (key) => /^Inf\. o tekście jednolitym$/i.test(key)).map((link) => ({ eli: link.eli, promulgation: link.promulgation }))),
    repealedBy: byOrder(eliLinks(references, (key) => /^Akty uchylające$/i.test(key)).map((link) => ({ eli: link.eli, title: link.title, date: link.date }))),
    rulings: byOrder(eliLinks(references, (key) => /^Orzeczenie TK$/i.test(key)).map((link) => ({ eli: link.eli, title: link.title, promulgation: link.promulgation })))
  };
}

type RefreshOptions = {
  // Check every consolidated text now, not only those due (daily).
  force?: boolean;
  // Apply findings: "all", the given map ELIs, or (undefined) per autoApply.
  apply?: "all" | string[];
  // Limit the run to these map ELIs.
  only?: string[];
  // The second attempt at the acts whose connection was cut in this run.
  repeated?: boolean; allUpgrades?: boolean;
  // Time (ms) after which no further act is begun; what was read is kept and the next run goes on from there.
  until?: number;
  // With a fresh list of ELI's changes: time (ms) until which the periodic full checks of unchanged acts are made, the
  // longest unchecked first; the rest wait for the next run (the release copy: 2700 acts fell due on one day, 2027-01-01).
  periodicUntil?: number;
  // A repealed act not held is not downloaded (the release copy); the installed application reads it as any other act.
  skipRepealed?: boolean;
};

type IndexState = {
  acts: Record<string, ActState>;
  blockedUntil: string | null;
  // false: a check only finds updates; they are applied from Settings.
  autoApply?: boolean;
  lastCheckAt?: string;
  changes?: CoreLawChange[];
  // Files handed over to the law of past years (retireReplaced): the shipped copy does not bring them back.
  retiredFiles?: string[];
  // Akty spoza map DR dołączone po weryfikacji w źródle (ELI t.j. i tytuł).
  adopted?: AdoptedAct[];
  // Task 08.4b: the ELI changes feed. With a fresh feed every act is checked in full once a week.
  // rule 2: the amending acts' base acts are followed too; seen: the records of the overlap already taken.
  eliChanges?: { since: string; checkedAt: string | null; error?: string | null; rule?: number; seen?: Record<string, string> };
};

type AdoptedAct = {
  eli: string;
  title: string;
  // Krótka nazwa (etykieta dla list i modeli); bez niej pełny tytuł.
  label?: string;
  origin?: "USER";
  baseEli?: string;
  addedAt?: string;
  addedBy?: string;
};

export type EliActLink = {
  eli: string;
  year: number;
  pos: number;
  title: string | null;
  promulgation: string | null;
  status: string;
  // The relation's date: for "Akty zmieniające" the day the change takes effect.
  date: string | null;
};

function adoptedRef(entry: AdoptedAct): CoreActRef {
  return {
    eli: entry.eli,
    consolidated: true,
    labels: entry.label ? [entry.label, entry.title] : [entry.title],
    domains: [],
    notes: [
      entry.origin === "USER"
        ? "Dodany przez użytkownika, sprawdzony w źródle (Sejm ELI)."
        : "Dołączony po weryfikacji w źródle (Sejm ELI), spoza map DR."
    ]
  };
}

export function eliLinks(refs: unknown, relation: (key: string) => boolean): EliActLink[] {
  if (!refs || typeof refs !== "object") return [];
  const links: EliActLink[] = [];
  for (const [key, value] of Object.entries(refs as Record<string, unknown>)) {
    if (!relation(key) || !Array.isArray(value)) continue;
    for (const item of value) {
      const wrapper = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const act = (wrapper.act && typeof wrapper.act === "object" ? wrapper.act : wrapper) as Record<string, unknown>;
      const match = /^(DU|MP)\/(\d{4})\/(\d+)$/i.exec(String(act.ELI ?? "").trim());
      if (!match) continue;
      links.push({
        eli: `${match[1]!.toUpperCase()}/${match[2]}/${Number(match[3])}`,
        year: Number(match[2]),
        pos: Number(match[3]),
        title: typeof act.title === "string" ? act.title : null,
        promulgation: typeof act.promulgation === "string" ? act.promulgation : null,
        status: typeof act.status === "string" ? act.status : "",
        date: typeof wrapper.date === "string" ? wrapper.date : null
      });
    }
  }
  return links;
}

function eliOrder(eli: string): [number, number] {
  const match = /^(?:DU|MP)\/(\d{4})\/(\d+)$/.exec(eli);
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

/**
 * The copy of the core law shipped with the installer (built by core-law-seed-build.ts from the
 * same act maps): every act the user's copy does not hold yet is taken from it, so the acts are
 * there at the first start instead of downloading for an hour. Acts already held stay (they may
 * be newer); the daily ELI check then keeps all of them current. A seed entry without its text
 * (ELI had none, a scan without OCR) is not copied: the user's copy tries it itself. An act held
 * without any provision (a scan's title page) takes the seed's text read by OCR.
 */
export function seedCoreLawCopy(directory: string, seedDir: string): { added: string[] } {
  const seedIndex = path.join(seedDir, "index.json");
  if (!fs.existsSync(seedIndex)) return { added: [] };
  let seed: IndexState;
  try {
    seed = JSON.parse(fs.readFileSync(seedIndex, "utf8")) as IndexState;
  } catch {
    return { added: [] };
  }
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, "index.json");
  let state: IndexState = { acts: {}, blockedUntil: null };
  try {
    state = JSON.parse(fs.readFileSync(target, "utf8")) as IndexState;
  } catch {
    // No copy yet: the seed starts it.
  }
  const added: string[] = [];
  for (const [eli, entry] of Object.entries(seed.acts ?? {})) {
    const own = state.acts[eli];
    // A scan held without its articles, or read with fewer of them than the shipped copy has.
    const readScan =
      Boolean(own?.fetchedAt) && entry.textSource === "ocr" && entry.articleCount > own!.articleCount &&
      (own!.articleCount === 0 || (own!.textSource === "ocr" && own!.currentEli === entry.currentEli));
    if (own?.fetchedAt && !readScan) continue;
    const file = fileNameFor(entry.currentEli ?? eli);
    const source = path.join(seedDir, file);
    if (!entry.fetchedAt || !fs.existsSync(source)) continue;
    const destination = path.join(directory, file);
    if (readScan || !fs.existsSync(destination)) fs.copyFileSync(source, destination);
    state.acts[eli] = { ...entry, lastError: null };
    added.push(eli);
  }
  const retired = new Set(state.retiredFiles ?? []);
  // Amending acts and other records the seed holds besides the map acts (read for post-t.j. changes).
  for (const name of fs.readdirSync(seedDir)) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    const destination = path.join(directory, name);
    if (!fs.existsSync(destination) && !retired.has(name)) fs.copyFileSync(path.join(seedDir, name), destination);
  }
  if (added.length) {
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(state, null, 1));
    fs.renameSync(`${target}.tmp`, target);
  }
  return { added };
}

export function defaultCoreLawDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.LEX_CORE_LAW_DIR?.trim();
  if (override) return path.resolve(override);
  const chosen = chosenRagDir("coreLaw", env);
  if (chosen) return chosen;
  return builtInCoreLawDir(env);
}

export function builtInCoreLawDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base
    ? path.resolve(base, "LexMachina", "core-law")
    : path.resolve(os.homedir(), ".lex-machina", "core-law");
}

/** Błąd, którego ponowienie za godzinę nic nie zmieni (np. ELI nie ma tekstu aktu). */
class CoreLawPermanentError extends Error {
  // noText: ELI nie ma tekstu aktu (stan UNAVAILABLE, nie "błąd pobierania").
  // scan: the file is a picture and its pages are not read (SHA-256 of the file).
  constructor(message: string, readonly noText = false, readonly scan?: string) {
    super(message);
  }
}

/** ELI lists the act, its file is not there yet. */
class CoreLawFileAwaitedError extends CoreLawPermanentError {
  constructor(eli: string) {
    super(`ELI ogłosiło akt ${eli}, ale nie ma jeszcze pliku z jego tekstem.`, true);
  }
}

/** An act no longer in force, left out of the release copy. */
class CoreLawRepealedError extends CoreLawPermanentError {
  constructor(readonly status: string, readonly title: string | null) {
    super(`Akt nie obowiązuje (${status}): bez kopii w instalatorze, program pobiera go sam.`);
  }
}
const REPEALED_STATUS = /uchyl|nieobowi|wyga[sś]/iu;
export const isRepealedStatus = (status: string | null): boolean => REPEALED_STATUS.test(status ?? "");

/** ELI has a page or two about the treaty (its number's contents, the announcement), not its articles. */
function treatyWithoutText(act: Pick<CoreActRecord, "title" | "type" | "articleOrder" | "textSource"> & { pages?: number }): boolean {
  return (act.textSource === "pdf" || act.textSource === "ocr") && act.articleOrder.length === 0 && (act.pages ?? 99) <= 3 && isTreaty(act);
}

/** A treaty printed in parallel languages: its articles without the foreign columns; the whole text stays in "text". */
function keepPolishArticles(record: CoreActRecord): void {
  if (record.textSource !== "pdf" || record.articleNotes || !record.text || !isTreaty(record)) return;
  const own = polishPart(record.text);
  if (own === record.text) return;
  const { order, articles } = splitArticles(own);
  if (order.length) Object.assign(record, { articleOrder: order, articles });
}

/** OCR skanu zatrzymał się na stronie; wcześniejsze strony są zapisane. */
const CONNECTION_CUT = "Połączenie z ELI zostało przerwane";

/** The connection to the source failed (no answer, cut off, timed out): says nothing about the act or its text. */
function connectionCut(error: unknown): boolean {
  return error instanceof Error && (/^(?:TimeoutError|AbortError)$/u.test(error.name) || /fetch failed|^terminated$|aborted due to timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/u.test(error.message));
}

/** An OCR failure in one line: the worker's whole output is in the OCR log, not on the list of acts. */
function ocrFailureText(detail: string): string {
  const failed = /^OCR_ENGINE_FAILED: .*?failed with exit code (\w+)/su.exec(detail);
  if (!failed) return detail;
  const reason = detail.split("\n").findLast((line) => /^\w*(?:Error|Exception)\b/u.test(line.trim()))?.trim().slice(0, 200);
  return `silnik OCR przerwał pracę (kod ${failed[1]})${reason ? `: ${reason}` : ""}`;
}

class CoreLawOcrError extends Error {
  constructor(message: string, readonly page: number) {
    super(message);
  }
}

/**
 * Umowa międzynarodowa, której ELI nie publikuje: jest tylko strona numeru ze spisem treści, a tekst był
 * w załączniku do numeru (CMR, DU/1962/238: 1 strona, 0 artykułów, wcześniej uznana za pobraną).
 */
function treatyIssuePageOnly(act: Pick<CoreActRecord, "title" | "type" | "pages" | "articleOrder" | "text" | "textSource">): boolean {
  return (
    (act.textSource === "pdf" || act.textSource === "ocr") &&
    act.articleOrder.length === 0 &&
    (act.pages ?? 99) <= 2 &&
    /^(?:konwencj|umow|protok|traktat|porozumieni|pakt|kart)/iu.test(act.type || act.title) &&
    /\bT\s?R\s?E\s?[ŚS]\s?[ĆC]\b/u.test(act.text.toUpperCase().replace(/Ś/gu, "S").replace(/Ć/gu, "C"))
  );
}
const TREATY_ISSUE_PAGE = "ELI udostępnia tylko stronę numeru Dz.U. ze spisem treści; tekstu umowy międzynarodowej tam nie ma.";

// Trwały błąd pobrania jest ponawiany raz na dobę, nie przy każdym cyklu.
export const SCAN_WAITS = "ELI ma dla tego aktu tylko skan. Aplikacja odczyta go, gdy akt będzie potrzebny w sprawie.";
const SCAN_WAITS_RETRY_MS = 90 * 24 * 60 * 60 * 1000;
const PERMANENT_RETRY_MS = 24 * 60 * 60 * 1000;
// Reasons given up to 0.2.117, also for regulations whose text the program held: tried again at once.
const FORMER_NO_TEXT = /(?:bez tekstu artykułów|; załącznika nie ma w ELI)\.$/u;

function fileNameFor(eli: string): string {
  return eli.replace(/\//g, "_") + ".json";
}

/** The text of a scanned page: columns one after another, treaty headings as the articles are split by. */
/** "Arł. 18. 1. Przepisów" of a scan: the article's mark with one letter misread. */
export function articleMark(line: string): string {
  return line.replace(/^\s*(?:Ar[^\s\dtk.,]|A[^\s\drk.,]t)\s*[.,]\s*(\d{1,3}[a-z]?)\s*[.,]\s+/u, "Art. $1. ");
}

function scanText(result: { page?: number; text: string; lines?: Array<{ text: string; box?: [number, number, number, number]; stamp?: boolean }> }): string {
  const lines = (result.lines ?? []).filter((line) => !line.stamp);
  const ordered = lines.length ? linesByColumn(lines) : result.text.split("\n");
  return ordered.map((line) => treatyHeading(articleMark(line))).filter((line) => line.trim() !== String(result.page) && !/^\s*[–—-]\s*\d{1,3}\s*[–—-]\s*$/u.test(line)).join("\n");
}

/** Is this copy's text from the MSZ treaty base, not from ELI? */
export function fromMszBase(record: Pick<CoreActRecord, "sourceUrl">): boolean {
  return record.sourceUrl.startsWith(MSZ_TREATIES);
}

// The longest piece of index building between two turns of the event loop.
const SEARCH_STEP_MS = 25;

export class CoreLawIndex {
  private refs: CoreActRef[] = [];
  private state: IndexState = { acts: {}, blockedUntil: null };
  private readonly cache = new Map<string, CoreActRecord>();
  private searchIndex: CoreLawSearchIndex | null = null;
  // The acts without a consolidated text apart: the ranking of the others stays as it was.
  private plainIndex: CoreLawSearchIndex | null = null;
  // The act being read is a plain one nobody asked for: its scan waits (hours of OCR for some 1000 treaties).
  private scansWait = false;
  private plainAct = false;
  private searchStale = true;
  private readonly searchDirty = new Set<string>();
  private searchPreparing: Promise<void> | null = null;
  private collisionIndex: CollisionIndex | null = null;
  private readonly structureCache = new Map<string, Map<string, Array<[string, string]>>>();
  private refreshing: Promise<void> | null = null;
  private progress: CoreLawProgress | null = null;
  private readonly useChecks = new Map<string, Promise<CoreLawUseCheck>>();
  private readonly failedUseChecks = new Map<string, { at: number; error: string }>();
  private readonly backgroundUseChecks = new Set<string>();

  constructor(
    readonly directory: string = defaultCoreLawDir(),
    private readonly fetcher: CoreLawFetch = globalThis.fetch.bind(globalThis),
    // Wiersze z PDF: splitArticles szuka "Art. N." na początku wiersza; bez nich tekst
    // jednolity dostępny tylko w PDF (np. kodeksy) dawał zero artykułów.
    private readonly pdf: PdfTextExtractor = new LocalPdfTextExtractor(CORE_LAW_PDF_LIMITS, {
      lines: true,
      allowEmpty: true,
      markSmallLines: true
    }),
    private readonly now: () => number = () => Date.now(),
    private readonly gapMs: number = REQUEST_GAP_MS,
    // Lokalny OCR dla PDF ELI będących skanem (stare Dz.U.); null = bez OCR.
    private readonly ocr: OcrEngine | null = null
  ) {}

  private corpusRoot: string | null = null;
  private mapsSignature = "";

  // Size and mtime of every act map and source registry: a skill update changes it.
  private static mapsSignatureOf(corpusRoot: string): string {
    // The scope and the chosen jurisdiction are part of it: switching either re-reads the act list.
    return [`scope:${scopeOf()}:${scopeOf() === "active" ? activeJurisdictionPack() : "*"}`, ...[...mapFiles(corpusRoot), ...sourceRegistries(corpusRoot)]
      .map(({ file }) => {
        try {
          const stat = fs.statSync(file);
          return `${file}:${stat.size}:${stat.mtimeMs}`;
        } catch {
          return `${file}:-`;
        }
      })]
      .join("|");
  }

  /**
   * After a skill update the act maps change: the act list is read again, so new
   * acts are downloaded on the next refresh (not only after a restart).
   * Returns the ELIs added.
   */
  // The acts of the DR maps, then the catalogue's acts not named there (the newest t.j., marked as such).
  private withCatalog(refs: CoreActRef[]): CoreActRef[] {
    if (!fullCatalogOn()) return refs;
    const known = new Set(refs.map((ref) => ref.eli));
    const added: CoreActRef[] = [];
    const catalog = loadCatalog(this.directory);
    for (const act of catalogRefs(catalog)) {
      if (known.has(act.tj) || known.has(act.eli)) continue;
      known.add(act.tj);
      added.push({ eli: act.tj, consolidated: true, labels: [act.title.slice(0, 80)], domains: act.domains, notes: [`katalog ELI: akt bazowy ${act.eli}`] });
    }
    for (const act of plainRefs(catalog)) {
      if (known.has(act.eli)) continue;
      known.add(act.eli);
      added.push({ eli: act.eli, consolidated: true, labels: [act.title.slice(0, 80)], domains: act.domains, notes: ["katalog ELI: akt obowiązujący bez tekstu jednolitego"], plain: act.treaty ? "TREATY" : "STATUTE" });
    }
    return [...refs, ...added];
  }

  private catalogSignature(): string {
    try {
      const stat = fs.statSync(catalogFile(this.directory));
      return `|catalog:${fullCatalogOn()}:${stat.size}:${stat.mtimeMs}`;
    } catch {
      return `|catalog:${fullCatalogOn()}:-`;
    }
  }

  reloadMapsIfChanged(): string[] {
    if (!this.corpusRoot) return [];
    const signature = CoreLawIndex.mapsSignatureOf(this.corpusRoot) + this.catalogSignature();
    if (signature === this.mapsSignature) return [];
    const before = new Set(this.refs.map((ref) => ref.eli));
    const adopted = this.refs.filter((ref) => (this.state.adopted ?? []).some((item) => item.eli === ref.eli));
    this.refs = this.withCatalog(extractCoreActs(this.corpusRoot));
    for (const ref of adopted) if (!this.ref(ref.eli)) this.refs.push(ref);
    this.mapsSignature = signature;
    return this.refs.map((ref) => ref.eli).filter((eli) => !before.has(eli));
  }

  load(corpusRoot: string, seedDir?: string | null): void {
    this.corpusRoot = corpusRoot;
    this.mapsSignature = CoreLawIndex.mapsSignatureOf(corpusRoot) + this.catalogSignature();
    fs.mkdirSync(this.directory, { recursive: true });
    if (seedDir) seedCoreLawCopy(this.directory, seedDir);
    this.refs = this.withCatalog(extractCoreActs(corpusRoot));
    try {
      this.state = JSON.parse(
        fs.readFileSync(path.join(this.directory, "index.json"), "utf8")
      ) as IndexState;
    } catch {
      this.state = { acts: {}, blockedUntil: null };
    }
    for (const adopted of this.state.adopted ?? []) {
      if (!this.ref(adopted.eli)) this.refs.push(adoptedRef(adopted));
    }
    this.adoptCatalogAmendments();
  }

  /**
   * The ELI catalogue's amendments after each act's t.j. (eli-catalog.ts reads them from the act's
   * amending acts) joined to the act's own list (report 2026-11-20: the release copy lost them for
   * 520 acts, because the act's references in ELI rarely list "Nowelizacje po tekście jednolitym"
   * and the copy of an older release replaced a fuller one). Only for the same t.j.: a newer t.j.
   * already holds them. Returns how many were joined.
   */
  adoptCatalogAmendments(): number {
    let joined = 0;
    let catalog: ReturnType<typeof loadCatalog>;
    try {
      catalog = loadCatalog(this.directory);
    } catch {
      return 0;
    }
    const byTj = new Map(Object.values(catalog.acts ?? {}).filter((act) => act.inForce && act.amendmentsAfter?.length).map((act) => [act.tj, act]));
    if (!byTj.size) return 0;
    for (const [key, state] of Object.entries(this.state.acts)) {
      const act = byTj.get(state.currentEli ?? key);
      if (!act) continue;
      const known = new Set((state.amendmentsAfter ?? []).map((item) => item.eli));
      for (const eli of act.amendmentsAfter) {
        if (known.has(eli)) continue;
        known.add(eli);
        state.amendmentsAfter = [...(state.amendmentsAfter ?? []), { eli, title: this.record(eli)?.title ?? null, promulgation: null }];
        joined += 1;
      }
    }
    return joined;
  }

  /**
   * Akt zweryfikowany w źródle (ELI): spoza map -> dołączony do kopii i RAG; z map, ale z
   * nowszym t.j. w źródle niż w kopii -> wymuszone sprawdzenie relacji przy odświeżaniu.
   * Pobieranie odbywa się w tle, jak dla aktów z map.
   */
  adopt(act: { eli: string; baseEli: string; title: string }, currentEli: string = act.eli): void {
    const known = this.refs.find(
      (ref) =>
        ref.eli === act.eli ||
        ref.eli === currentEli ||
        this.state.acts[ref.eli]?.currentEli === currentEli
    );
    if (known) {
      const state = this.state.acts[known.eli];
      if (!state || (state.currentEli ?? known.eli) === currentEli) return;
      state.checkedAt = null;
    } else {
      const entry = { eli: currentEli, title: act.title };
      this.state.adopted = [...(this.state.adopted ?? []), entry];
      this.refs.push(adoptedRef(entry));
    }
    this.saveState();
    void this.refresh().catch(() => undefined);
  }

  /**
   * The map row's name, unless ELI shows the act is an amendment the row only
   * mentions ("Prawo budowlane ... Dz.U. 2026 poz. 1161": an act amending it).
   */
  private labelsOf(ref: CoreActRef): string[] {
    const title = this.state.acts[ref.eli]?.title ?? "";
    if (!AMENDING_ACT.test(title)) return ref.labels;
    return ref.labels.filter((label) => /zmian|noweliz|zmieniaj/iu.test(label));
  }

  summaries(): CoreActSummary[] {
    if (lawBaseClosed("PL")) return [];
    const adopted = new Map((this.state.adopted ?? []).map((entry) => [entry.eli, entry]));
    const today = todayWarsaw(this.now());
    return this.refs.map((ref) => {
      const state = this.state.acts[ref.eli];
      const entry = adopted.get(ref.eli);
      return {
        eli: ref.eli,
        title: state?.title ?? null,
        status: state?.status ?? null,
        consolidated: ref.consolidated,
        labels: this.labelsOf(ref),
        domains: ref.domains,
        textSource: state?.textSource ?? null,
        articleCount: state?.articleCount ?? 0,
        fetchedAt: state?.fetchedAt ?? null,
        lastError: state?.lastError ?? null,
        unavailable: state?.unavailable ?? null,
        relationsCheckedAt: state?.relationsCheckedAt ?? null,
        currentEli: state?.currentEli ?? ref.eli,
        amendmentsAfter: state?.amendmentsAfter ?? [],
        pendingConsolidated: state?.pendingConsolidated ?? null,
        pendingAmendments: state?.pendingAmendments ?? [],
        notYetInForce: (state?.notYetInForce ?? []).filter((item) => item.from > today),
        origin: entry ? (entry.origin === "USER" ? "USER" : "VERIFIED") : "MAP",
        addedAt: entry?.addedAt ?? null,
        addedBy: entry?.addedBy ?? null,
        ...(ref.plain ? { plain: ref.plain } : {})
      };
    });
  }

  /** Akt już w kopii (z map albo dołączony) dla któregokolwiek z podanych ELI. */
  present(elis: string[]): string | null {
    const wanted = new Set(elis);
    const ref = this.refs.find(
      (item) =>
        wanted.has(item.eli) ||
        wanted.has(this.state.acts[item.eli]?.currentEli ?? item.eli) ||
        (this.state.adopted ?? []).some((entry) => entry.eli === item.eli && entry.baseEli && wanted.has(entry.baseEli))
    );
    return ref?.eli ?? null;
  }

  /**
   * Akt dodany przez użytkownika po sprawdzeniu w ELI (lookupCoreLawAct): tekst
   * (najnowszy t.j. albo akt) jest pobierany w tle i trafia do kopii i RAG.
   */
  addUserAct(
    act: { currentEli: string; baseEli: string; title: string; shortTitle?: string },
    addedBy: string
  ): { added: boolean; eli: string } {
    const existing = this.present([act.currentEli, act.baseEli]);
    if (existing) return { added: false, eli: existing };
    const entry = this.addAdopted(act, { origin: "USER", addedBy });
    void this.refresh({ force: true, only: [entry.eli] }).catch(() => undefined);
    return { added: true, eli: entry.eli };
  }

  /**
   * Akt, którego brak w kopii, sprawdzony w ELI (lookupCoreLawAct): dołączany do kopii
   * jako pamięć podręczna oficjalnego tekstu (najnowszy t.j., data pobrania). Czeka na
   * pobranie najwyżej waitMs; ready=false oznacza, że tekst jeszcze się pobiera.
   */
  async addMissingAct(act: CoreLawActLookup, waitMs = 20_000): Promise<{ eli: string; added: boolean; ready: boolean }> {
    const existing = this.present([act.currentEli, act.baseEli, act.inputEli]);
    const eli = existing ?? this.addAdopted(act).eli;
    if (this.currentRecord(eli)) return { eli, added: false, ready: true };
    const run = this.refresh({ force: true, only: [eli] }).then(
      () => true,
      () => false
    );
    let timer: NodeJS.Timeout | undefined;
    const ready = await Promise.race([
      run,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), waitMs);
        timer.unref?.();
      })
    ]);
    clearTimeout(timer);
    return { eli, added: !existing, ready: ready && this.currentRecord(eli) !== null };
  }

  private addAdopted(
    act: { currentEli: string; baseEli: string; title: string; shortTitle?: string },
    user?: { origin: "USER"; addedBy: string }
  ): AdoptedAct {
    const entry: AdoptedAct = {
      eli: act.currentEli,
      title: act.title,
      ...(act.shortTitle ? { label: act.shortTitle } : {}),
      ...(user ? { origin: user.origin } : {}),
      baseEli: act.baseEli,
      addedAt: new Date(this.now()).toISOString(),
      ...(user ? { addedBy: user.addedBy } : {})
    };
    this.state.adopted = [...(this.state.adopted ?? []), entry];
    this.refs.push(adoptedRef(entry));
    this.logChange({ kind: "ADDED", actEli: entry.eli, eli: entry.eli, title: act.title });
    this.saveState();
    return entry;
  }

  /**
   * Przy użyciu kopii: czy ELI nie ma nowszego t.j. albo nowych nowelizacji (same relacje,
   * bez tekstu). Znaleziona zmiana trafia do pendingConsolidated/pendingAmendments, więc
   * weryfikacja z kopii jest odmawiana do czasu odświeżenia; przy automatycznych
   * aktualizacjach odświeżenie rusza od razu w tle. Kopia sprzed kotwic jest pobierana ponownie.
   */
  confirmCurrent(eli: string): Promise<CoreLawUseCheck> {
    const running = this.useChecks.get(eli);
    if (running) return running;
    const run = this.runUseCheck(eli).finally(() => this.useChecks.delete(eli));
    this.useChecks.set(eli, run);
    return run;
  }

  private async runUseCheck(eli: string): Promise<CoreLawUseCheck> {
    const ref = this.ref(eli);
    const state = this.state.acts[eli];
    const record = this.currentRecord(eli);
    if (!ref || !state || !record) return { state: "NO_COPY", checkedAt: null };
    const pending = () => Boolean(state.pendingConsolidated || state.pendingAmendments?.length);
    const result = (): CoreLawUseCheck => ({
      state: pending() ? "UPDATE_FOUND" : "CURRENT",
      checkedAt: state.relationsCheckedAt ?? null
    });
    if (needsAnchorUpgrade(record)) {
      void this.refresh({ force: true, only: [eli] }).catch(() => undefined);
    }
    const last = state.relationsCheckedAt ? Date.parse(state.relationsCheckedAt) : 0;
    const age = this.now() - last;
    if (!pending() && age < USE_CHECK_AFTER_MS) return result();
    // Kopia ma pierwszeństwo (zgłoszenie 2026-11-11): sprawdzona w ELI w ciągu
    // FRESHNESS_MAX_AGE_MS odpowiada od razu, a wersja jest sprawdzana w tle; wykryta nowsza
    // wersja kieruje kolejne odczyty do ELI. Czekanie na ELI tylko przy pierwszym użyciu aktu
    // (brak sprawdzenia albo starsze niż limit świeżości).
    if (!pending() && age < FRESHNESS_MAX_AGE_MS) {
      if (!this.backgroundUseChecks.has(eli)) {
        this.backgroundUseChecks.add(eli);
        void this.liveUseCheck(eli, ref, state).finally(() => this.backgroundUseChecks.delete(eli));
      }
      // The last check failed a moment ago: the copy still answers, with the outage stated.
      const failed = this.failedUseChecks.get(eli);
      if (failed && this.now() - failed.at < USE_CHECK_RETRY_AFTER_MS) {
        return { state: "UNREACHABLE", checkedAt: state.relationsCheckedAt ?? null, error: failed.error };
      }
      return result();
    }
    if (!pending()) {
      const failure = await this.liveUseCheck(eli, ref, state);
      if (failure) return { state: "UNREACHABLE", checkedAt: state.relationsCheckedAt ?? null, error: failure };
    } else if (this.autoApply) {
      void this.refresh({ force: true, apply: [eli], only: [eli] }).catch(() => undefined);
    }
    return result();
  }

  /** Sprawdzenie relacji aktu w ELI; zwraca powód niepowodzenia albo null. */
  private async liveUseCheck(eli: string, ref: CoreActRef, state: ActState): Promise<string | null> {
    if (this.state.blockedUntil && Date.parse(this.state.blockedUntil) > this.now()) return "ELI_BLOCKED";
    const failed = this.failedUseChecks.get(eli);
    if (failed && this.now() - failed.at < USE_CHECK_RETRY_AFTER_MS) return failed.error;
    try {
      await this.checkConsolidated(ref, state, false, USE_CHECK_TIMEOUT_MS);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failedUseChecks.set(eli, { at: this.now(), error: message });
      return message;
    }
    this.failedUseChecks.delete(eli);
    this.saveState();
    if ((state.pendingConsolidated || state.pendingAmendments?.length) && this.autoApply) {
      void this.refresh({ force: true, apply: [eli], only: [eli] }).catch(() => undefined);
    }
    return null;
  }

  /** Whether a download or check of the copy is running (deduplication waits for it). */
  isRefreshing(): boolean {
    return this.refreshing !== null;
  }

  /**
   * Files of the copy every act's state still uses: the served text (currentEli), the
   * amendments after it and those in vacatio legis, the pending ones. A map number's own file
   * is "used" only while it is the served text.
   */
  private usedFiles(): Set<string> {
    const used = new Set<string>();
    for (const [eli, state] of Object.entries(this.state.acts)) {
      used.add(state.currentEli ?? eli);
      for (const item of [...(state.amendmentsAfter ?? []), ...(state.notYetInForce ?? []), ...(state.pendingAmendments ?? [])]) used.add(item.eli);
      if (state.pendingConsolidated) used.add(state.pendingConsolidated.eli);
      for (const item of state.repealedBy ?? []) used.add(item.eli);
    }
    for (const entry of this.state.adopted ?? []) if (!this.state.acts[entry.eli]?.currentEli || this.state.acts[entry.eli]?.currentEli === entry.eli) used.add(entry.eli);
    return used;
  }

  private rawText(eli: string): { text: string; fetchedAt: string | null } | null {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(this.directory, fileNameFor(eli)), "utf8")) as Partial<CoreActRecord>;
      const text = record.text ?? (record.articleOrder ?? []).map((unit) => `Art. ${unit}. ${record.articles?.[unit] ?? ""}`).join("\n");
      return { text, fetchedAt: record.fetchedAt ?? null };
    } catch {
      return null;
    }
  }

  /**
   * Deduplication (law-dedup.ts): an act's map number kept as its own file after a newer
   * consolidated text replaced it (state.currentEli), when the two files hold the same text.
   * The original is the served text: the file of currentEli, the newest consolidated text from
   * ELI (or the same file copied from the installer's seed, which seeds exactly that file). The
   * copy is the map number's older file, which the copy no longer serves or checks (refresh reads
   * currentEli) and no other act uses as its text or amendment.
   */
  duplicateFiles(): Array<{ actEli: string; title: string | null; original: { eli: string; fetchedAt: string | null; text: string }; copy: { eli: string; fetchedAt: string | null; text: string } }> {
    const used = this.usedFiles();
    const found: ReturnType<CoreLawIndex["duplicateFiles"]> = [];
    for (const [eli, state] of Object.entries(this.state.acts)) {
      const current = state.currentEli ?? eli;
      if (current === eli || used.has(eli)) continue;
      const copy = this.rawText(eli);
      const original = copy ? this.rawText(current) : null;
      if (!copy || !original || !copy.text.trim() || !original.text.trim()) continue;
      found.push({ actEli: eli, title: state.title, original: { eli: current, ...original }, copy: { eli, ...copy } });
    }
    return found;
  }

  /**
   * Removes the map number's older file found by duplicateFiles, checked again now: still not
   * the served text nor used by another act, the served file still held, the texts still one
   * (judge). Never the served file.
   */
  removeDuplicateFile(actEli: string, judge: (original: string, copy: string) => boolean): "REMOVED" | "ORIGINAL_PROTECTED" | "ORIGINAL_MISSING" | "ALREADY_REMOVED" | "NO_LONGER_SAME" | "BUSY" {
    if (this.refreshing) return "BUSY";
    const state = this.state.acts[actEli];
    const current = state?.currentEli ?? actEli;
    if (!state || current === actEli || this.usedFiles().has(actEli)) return "ORIGINAL_PROTECTED";
    const original = this.rawText(current);
    if (!original?.text.trim()) return "ORIGINAL_MISSING";
    const copy = this.rawText(actEli);
    if (!copy) return "ALREADY_REMOVED";
    if (!judge(original.text, copy.text)) return "NO_LONGER_SAME";
    fs.rmSync(path.join(this.directory, fileNameFor(actEli)), { force: true });
    this.cache.delete(actEli);
    this.searchChanged([actEli]);
    this.collisionIndex = null;
    this.structureCache.clear();
    return "REMOVED";
  }

  /** Usuwa z kopii akt dodany przez użytkownika (akty z map zostają). */
  removeUserAct(eli: string): boolean {
    const entry = (this.state.adopted ?? []).find((item) => item.eli === eli && item.origin === "USER");
    if (!entry) return false;
    const state = this.state.acts[eli];
    const files = new Set([eli, state?.currentEli ?? eli, ...(state?.amendmentsAfter ?? []).map((item) => item.eli), ...(state?.notYetInForce ?? []).map((item) => item.eli)]);
    this.state.adopted = (this.state.adopted ?? []).filter((item) => item !== entry);
    this.refs = this.refs.filter((ref) => ref.eli !== eli);
    delete this.state.acts[eli];
    // Pliki współdzielone z innym aktem kopii zostają.
    const used = new Set<string>();
    for (const ref of this.refs) {
      const other = this.state.acts[ref.eli];
      used.add(ref.eli);
      if (other?.currentEli) used.add(other.currentEli);
      for (const item of [...(other?.amendmentsAfter ?? []), ...(other?.notYetInForce ?? [])]) used.add(item.eli);
    }
    for (const file of files) {
      if (used.has(file)) continue;
      fs.rmSync(path.join(this.directory, fileNameFor(file)), { force: true });
      this.cache.delete(file);
    }
    this.searchChanged(files);
    this.collisionIndex = null;
    this.structureCache.clear();
    this.logChange({ kind: "REMOVED", actEli: eli, eli, title: entry.title });
    this.saveState();
    return true;
  }

  summary(eli: string): CoreActSummary | null {
    if (lawBaseClosed("PL")) return null;
    return this.summaries().find((act) => act.eli === eli) ?? null;
  }

  /**
   * One entry per text actually served: map numbers of the same act (its
   * original, an older and a newer t.j.) lead to one current text and are
   * merged, labels and domains together; the first map number names it.
   */
  distinctSummaries(): CoreActSummary[] {
    if (lawBaseClosed("PL")) return [];
    const byCurrent = new Map<string, CoreActSummary>();
    for (const act of this.summaries()) {
      const key = act.articleCount > 0 ? act.currentEli : act.eli;
      const held = byCurrent.get(key);
      if (!held) {
        byCurrent.set(key, { ...act, labels: [...act.labels], domains: [...act.domains] });
        continue;
      }
      for (const label of act.labels) if (!held.labels.includes(label)) held.labels.push(label);
      for (const domain of act.domains) if (!held.domains.includes(domain)) held.domains.push(domain);
      held.consolidated ||= act.consolidated;
      for (const amendment of act.amendmentsAfter) {
        if (!held.amendmentsAfter.some((item) => item.eli === amendment.eli)) held.amendmentsAfter = [...held.amendmentsAfter, amendment];
      }
      held.pendingConsolidated ??= act.pendingConsolidated;
    }
    return [...byCurrent.values()];
  }

  /** The act's history in ELI (amendments, consolidated texts, repeal) as last checked; null: not yet checked. */
  history(eli: string): { history: ActHistory | null; repealedBy: NonNullable<ActState["repealedBy"]>; title: string | null; currentEli: string } | null {
    const state = this.state.acts[eli];
    if (!state) return null;
    return { history: state.history ?? null, repealedBy: state.repealedBy ?? [], title: state.title, currentEli: state.currentEli ?? eli };
  }

  /** The text to serve for a map act: its newest downloaded t.j. */
  currentRecord(eli: string): CoreActRecord | null {
    if (lawBaseClosed("PL")) return null;
    const current = this.state.acts[eli]?.currentEli ?? eli;
    return this.record(current) ?? this.record(eli);
  }

  ref(eli: string): CoreActRef | undefined {
    return this.refs.find((item) => item.eli === eli);
  }

  // Amendments downloaded after a consolidated text are readable by ELI too.
  private refOrAmendment(eli: string): CoreActRef | null {
    const ref = this.ref(eli);
    if (ref) return ref;
    for (const [mapEli, state] of Object.entries(this.state.acts)) {
      if (state.amendmentsAfter?.some((item) => item.eli === eli)) {
        return {
          eli,
          consolidated: false,
          labels: [],
          domains: this.ref(mapEli)?.domains ?? [],
          notes: [`Nowelizacja po tekście jednolitym ${state.currentEli ?? mapEli}`]
        };
      }
    }
    return null;
  }

  /** ELI, "Dz.U. 2025 poz. 383", a map label (KK, Kodeks spółek handlowych) or a title fragment. */
  resolve(act: string): CoreActRef | null {
    if (lawBaseClosed("PL")) return null;
    const trimmed = act.trim();
    // An agreement by the name in use ("KWPT", "CISG"): its official title holds other words.
    const treaty = treatyByName(trimmed);
    if (treaty) return this.refOrAmendment(treaty.eli);
    const eli = /^DU\/(\d{4})\/(\d+)$/i.exec(trimmed);
    if (eli) return this.refOrAmendment(`DU/${eli[1]}/${Number(eli[2])}`);
    const dzu = /(\d{4})\s*(?:r\.\s*)?poz\.\s*(\d+)/i.exec(trimmed);
    if (dzu) return this.refOrAmendment(`DU/${dzu[1]}/${Number(dzu[2])}`);
    // "ustawy o PIT" names the act the map labels "Ustawa o PIT": the inflected head word is not a different name.
    const named = trimmed.replace(/^ustaw(?:y|ie|ą|ę)(?=\s)/iu, "Ustawa");
    const wanted = normalizeForSearch(named).replace(/[.\s]+/g, "");
    if (!wanted) return null;
    // A code's abbreviation names its code: "KP" is the Labour Code, not a label that only
    // starts with the letters ("KPA art. 156 + ustawa reprywatyzacyjna", "KRO" in a regulation).
    // The code's name or abbreviation opens a label of the act's map ("Kodeks pracy (KP)",
    // "KP art. 94³ — mobbing"); "Kodeks karny" does not open "Kodeks karny skarbowy".
    const code = CODE_NAMES[wanted];
    const opens = (label: string, name: string) => {
      const text = nameForms(label).text;
      return text.startsWith(name) && /^\s*(?:$|[(—–\-:,+]|art\b)/u.test(text.slice(name.length));
    };
    const abbreviation = !code && /^\p{Lu}{2,8}$/u.test(trimmed)
      ? new RegExp(`^(?:Ustawa\\s+(?:o\\s+)?)?${trimmed}\\s*(?:$|[—–\\-:,+(]|art(?![\\p{L}]))|\\(${trimmed}\\)\\s*(?:$|[—–:-])`, "u")
      : null;
    const words = (name: string) => nameForms(name).words;
    const wantedWords = words(named.replace(/\./g, ""));
    // An act joined after a check but never downloaded names nothing: "KC" led to the code's older t.j.
    // without a text, and with ELI down the held current one was not read (outage test 2026-12-22).
    // Its own ELI address still finds it, and an act the user added keeps its name.
    const empty = new Set((this.state.adopted ?? []).filter((entry) => entry.origin !== "USER" && !this.state.acts[entry.eli]?.fetchedAt).map((entry) => entry.eli));
    const scored = this.refs
      .filter((ref) => !empty.has(ref.eli) || ref.domains.length > 0)
      .map((ref) => {
        const raw = [...this.labelsOf(ref), this.state.acts[ref.eli]?.title ?? ""];
        if (code) {
          const name = normalizeForSearch(code);
          // The code itself ("Kodeks karny (KK)", "KK") before a row that starts with it ("KK art. 278–295").
          // The official titles are the code itself too: "Ustawa z dnia 23 kwietnia 1964 r. - Kodeks cywilny.",
          // "Ustawa z dnia 26 czerwca 1974 r. Kodeks pracy.", "…jednolitego tekstu ustawy - Kodeks pracy".
          const labels = raw.map((label) => nameForms(label).text
            .replace(/^(?:ustawa z dnia \d+ \p{L}+ \d{4} r\.?|obwieszczenie .*? jednolitego tekstu ustawy)\s*[-–—]?\s*/u, "").replace(/\.$/u, ""));
          const itself = labels.some((label) => label === name || label === wanted || label === `${name} (${wanted})`);
          const named = labels.some((label) => opens(label, name) || opens(label, wanted));
          return { ref, score: itself ? 3 : named ? 2 : 0 };
        }
        const names = raw.map((name) => nameForms(name).compact);
        const exact = names.some((name) => name === wanted);
        // An abbreviation is an act only where a label gives it as the act's own ("UPP — o prawach pacjenta …", "Ustawa o
        // VAT", "… (UPEA)"): "MDR" and "SN" mentioned in a label named the VAT act and the act on the common courts.
        if (abbreviation) return { ref, score: exact ? 2 : raw.some((name) => abbreviation.test(name)) ? 1.5 : 0 };
        // Whole words only: a fragment of a word names nothing.
        const partial = !exact && wantedWords.trim().length > 0 && raw.some((name) => words(name).includes(wantedWords));
        // The name opening a label ("PIT — o podatku dochodowym…", "Ustawa o PIT — …") is that act's name;
        // the same word inside another act's row ("Ustawa VAT art. 86a + ustawa PIT art. 12") is a mention.
        const leads = partial && raw.some((name) => {
          const label = words(name);
          return label.startsWith(wantedWords) || label.replace(/^ ustawa (?:o )?/u, " ").startsWith(wantedWords);
        });
        return { ref, score: exact ? 2 : leads ? 1.5 : partial ? 1 : 0 };
      })
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(Boolean(a.ref.plain)) - Number(Boolean(b.ref.plain)) ||
          Number(b.ref.consolidated) - Number(a.ref.consolidated) ||
          // The newer consolidated text of the same code.
          eliOrder(b.ref.eli)[0] - eliOrder(a.ref.eli)[0] ||
          eliOrder(b.ref.eli)[1] - eliOrder(a.ref.eli)[1]
      );
    return scored[0]?.ref ?? null;
  }

  /**
   * Collision clauses between the acts of the copy (lex specialis: exclusions, supplementary use,
   * references), read from every act's text. Kept in collisions.json next to the copy, so only
   * acts whose text changed since are read again; targets are resolved anew each time (cheap),
   * because a target act may have a newer t.j. than when its clause was read.
   */
  collisions(): CollisionIndex {
    if (this.collisionIndex) return this.collisionIndex;
    const file = path.join(this.directory, "collisions.json");
    let held: CollisionFile | null = null;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as CollisionFile;
      if (parsed.version === COLLISION_FILE_VERSION && parsed.acts && typeof parsed.acts === "object") held = parsed;
    } catch {
      // No file yet: every act is read once.
    }
    const aliases = new Map<string, string>();
    for (const act of this.summaries()) {
      if (!act.fetchedAt) continue;
      aliases.set(act.eli, act.currentEli);
      aliases.set(act.currentEli, act.currentEli);
    }
    const acts = this.distinctSummaries().filter((act) => act.fetchedAt && act.articleCount > 0);
    const resolver = new ActResolver(acts.map((act) => ({ eli: act.currentEli, title: act.title })), aliases);
    const bySource = new Map<string, CollisionClause[]>();
    const stored: CollisionFile = { version: COLLISION_FILE_VERSION, acts: {} };
    let changed = !held;
    for (const act of acts) {
      const eli = act.currentEli;
      const kept = held?.acts[eli];
      let clauses: CollisionClause[];
      if (kept && kept.fetchedAt === act.fetchedAt && Array.isArray(kept.clauses)) {
        clauses = kept.clauses.map((clause) => ({
          ...clause,
          targetEli: clause.targetName ? resolver.resolve(clause.targetName, clause.targetAddress) : null
        })).filter((clause) => clause.targetEli !== eli);
      } else {
        const record = this.record(eli);
        if (!record) continue;
        clauses = clausesOfAct(eli, record, resolver);
        changed = true;
      }
      bySource.set(eli, clauses);
      stored.acts[eli] = { fetchedAt: act.fetchedAt!, clauses };
    }
    if (held && Object.keys(held.acts).some((eli) => !stored.acts[eli])) changed = true;
    if (changed) {
      try {
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(stored));
        fs.renameSync(`${file}.tmp`, file);
      } catch {
        // A read-only copy still answers from memory.
      }
    }
    this.collisionIndex = new CollisionIndex(bySource);
    return this.collisionIndex;
  }

  /** Heading path (księga, tytuł, dział, rozdział) of an article in the current text of an act. */
  articlePath(eli: string, article: string): Array<[string, string]> | undefined {
    let structure = this.structureCache.get(eli);
    if (!structure) {
      const record = this.record(eli);
      structure = record?.text ? structureOf(record.text) : new Map();
      if (this.structureCache.size > 50) this.structureCache.clear();
      this.structureCache.set(eli, structure);
    }
    return structure.get(article);
  }

  private searchChanged(files: Iterable<string>): void {
    for (const file of files) this.searchDirty.add(file);
    this.searchStale = true;
  }

  /**
   * Brings the search index up to the texts held, one act per step. Read and indexed at once, the whole copy (3 500 acts)
   * stopped the application for 20 s, for 219 s on a computer short of memory: the finished answers of two reviewers were
   * lost and the review was paid for twice (objection of 2026-12-26). It was also built anew after every downloaded act.
   */
  private *searchWork(): Generator<void, void> {
    if (this.searchIndex?.worn) this.searchIndex = null;
    if (this.plainIndex?.worn) this.plainIndex = null;
    const main = (this.searchIndex ??= new CoreLawSearchIndex());
    const plainOnes = (this.plainIndex ??= new CoreLawSearchIndex());
    this.searchStale = false;
    const dirty = new Set(this.searchDirty);
    this.searchDirty.clear();
    const wanted = new Map<string, { files: string[]; plain: boolean; read: () => CoreActRecord | null }>();
    const summaries = this.distinctSummaries();
    for (const act of summaries) {
      // A regulation held as text was counted with 0 units before paragraphs (2444 in the seed):
      // its copy is read anyway, and the count is put right for the next summaries.
      if (act.articleCount === 0 && !act.fetchedAt) continue;
      if (this.state.acts[act.eli]?.retired === (this.state.acts[act.eli]?.currentEli ?? act.eli)) continue;
      const current = this.state.acts[act.eli]?.currentEli ?? act.eli;
      wanted.set(current, { files: [current, act.eli], plain: Boolean(act.plain), read: () => this.readRecord(current) ?? this.readRecord(act.eli) });
    }
    // An amendment after the t.j. is its own document in RAG.
    for (const act of summaries) {
      for (const { eli } of act.amendmentsAfter) if (!wanted.has(eli)) wanted.set(eli, { files: [eli], plain: Boolean(act.plain), read: () => this.readRecord(eli) });
    }
    for (const key of main.sourceKeys()) if (wanted.get(key)?.plain !== false) main.remove(key);
    for (const key of plainOnes.sourceKeys()) if (!wanted.get(key)?.plain) plainOnes.remove(key);
    let counted = false;
    for (const [key, { files, plain, read }] of wanted) {
      const index = plain ? plainOnes : main;
      if (index.has(key) && !files.some((file) => dirty.has(file))) continue;
      const record = read();
      index.add(key, record ? record.articleOrder.map((id) => ({ eli: record.eli, title: record.title, article: id, text: record.articles[id]! })) : []);
      const state = this.state.acts[files.at(-1)!];
      if (record?.articleOrder.length && state?.articleCount === 0 && files.length > 1) { state.articleCount = record.articleOrder.length; counted = true; }
      yield;
    }
    if (counted) this.saveState();
  }

  /** Before a search: the index is completed in short steps, the application answers in between. */
  async prepareSearch(): Promise<void> {
    if (lawBaseClosed("PL")) return;
    while (this.searchPreparing || this.searchStale) {
      this.searchPreparing ??= (async () => {
        const work = this.searchWork();
        for (let started = performance.now(); !work.next().done; ) {
          if (performance.now() - started < SEARCH_STEP_MS) continue;
          await new Promise<void>((resolve) => setImmediate(resolve));
          started = performance.now();
        }
      })().finally(() => { this.searchPreparing = null; });
      await this.searchPreparing;
    }
  }

  /**
   * Ranked search over the current text of every downloaded act (BM25), completed on use;
   * a caller that can wait calls prepareSearch first.
   */
  search(query: string, options: { eli?: string; limit?: number } = {}): SearchHit[] {
    if (lawBaseClosed("PL")) return [];
    if (this.searchStale || this.searchPreparing) {
      const work = this.searchWork();
      while (!work.next().done);
    }
    const eli = options.eli ? (this.state.acts[options.eli]?.currentEli ?? options.eli) : undefined;
    const limit = options.limit ?? 10;
    const hits = this.searchIndex!.search(query, { ...(eli ? { eli } : {}), limit });
    // An act without a consolidated text answers when the query names it, or nothing else does: 116 tax treaties
    // with nearly the same articles would otherwise fill every search for a resident's income.
    const others = this.plainIndex!.search(query, { ...(eli ? { eli } : {}), limit: eli ? limit : limit * 5 })
      .filter((hit) => eli || !hits.length || namesPlainAct(query, hit.title))
      .slice(0, limit);
    return others.length ? [...hits, ...others].sort((a, b) => b.score - a.score).slice(0, limit) : hits;
  }

  record(eli: string): CoreActRecord | null {
    if (lawBaseClosed("PL")) return null;
    const cached = this.cache.get(eli);
    if (cached) return cached;
    const record = this.readRecord(eli);
    if (!record) return null;
    if (this.cache.size > 24) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    this.cache.set(eli, record);
    return record;
  }

  private readRecord(eli: string): CoreActRecord | null {
    const cached = this.cache.get(eli);
    if (cached) return cached;
    try {
      const record = JSON.parse(
        fs.readFileSync(path.join(this.directory, fileNameFor(eli)), "utf8")
      ) as CoreActRecord;
      // Kopia bez artykułów sprzed wersji 2 (pusty HTML t.j. albo PDF bez wierszy) jest
      // traktowana jak niepobrana, więc odświeżanie pobiera ją ponownie.
      if (!record.extraction && record.articleOrder.length === 0) return null;
      if (treatyIssuePageOnly(record)) return null;
      keepPolishArticles(record);
      // A regulation held as text: its paragraphs are its units for reading (§ 5 rozporządzenia).
      if (record.articleOrder.length === 0 && record.text) {
        const paragraphs = splitParagraphs(record.text);
        if (paragraphs.order.length) {
          record.articleOrder = paragraphs.order;
          record.articles = paragraphs.articles;
          record.paragraphUnits = true;
        }
      }
      // Kopie z PDF pobrane przed kontrolą jakości: wynik liczony przy odczycie.
      if (record.textSource === "pdf" && !record.extractionCheck && record.text) {
        const check = checkArticleExtraction(record.text, record.articleOrder);
        if (check.suspectArticles.length || check.gaps.length) record.extractionCheck = check;
      }
      return record;
    } catch {
      return null;
    }
  }

  /** Daily per-act checks, or weekly while the ELI changes feed is followed. */
  private checkAfterMs(): number {
    const feed = this.state.eliChanges?.checkedAt;
    return feed && this.now() - Date.parse(feed) < CHANGES_FRESH_MS ? FULL_CHECK_AFTER_MS : CHECK_AFTER_MS;
  }

  /** ELI's list of changes was read in the last hour or two: an act it does not name has not changed. */
  private changesFollowed(): boolean {
    const feed = this.state.eliChanges;
    return Boolean(feed?.checkedAt && !feed.error && feed.rule === CHANGES_RULE && this.now() - Date.parse(feed.checkedAt) < 4 * CHANGES_EVERY_MS);
  }

  /**
   * Acts changed in ELI since the previous look (at most hourly): those touching the copy are
   * checked in this run. The first run only sets the starting point; the daily check covers it.
   */
  private async followEliChanges(): Promise<void> {
    const startedAt = eliSince(new Date(this.now()));
    const feed = this.state.eliChanges;
    if (!feed) {
      this.state.eliChanges = { since: startedAt, checkedAt: null, rule: CHANGES_RULE };
      this.saveState();
      return;
    }
    if (feed.checkedAt && this.now() - Date.parse(feed.checkedAt) < CHANGES_EVERY_MS) return;
    try {
      // A copy followed without the base acts missed their amendments: once from the oldest check of an act held.
      const oldest = Object.values(this.state.acts).map((state) => state.checkedAt).filter((at): at is string => Boolean(at)).sort()[0];
      const from =
        feed.rule === CHANGES_RULE || !oldest
          ? feed.since
          : eliSince(new Date(Math.max(Math.min(Date.parse(oldest), Date.parse(`${feed.since}Z`)), this.now() - CHANGES_REACH_MS)));
      const listed = await fetchEliChanges(sinceWithOverlap(from), this.fetcher);
      const changed = unseenChanges(listed, feed.rule === CHANGES_RULE ? feed.seen : {});
      const bases = new Map<string, string[]>();
      for (const act of Object.values(loadCatalog(this.directory).acts)) bases.set(act.tj, [...(bases.get(act.tj) ?? []), act.eli]);
      const adopted = new Map((this.state.adopted ?? []).map((act) => [act.eli, act.baseEli]));
      const tracked = this.refs.map((ref) => {
        const state = this.state.acts[ref.eli];
        const base = [state?.baseEli, adopted.get(ref.eli)].filter((eli): eli is string => Boolean(eli));
        return { eli: ref.eli, currentEli: state?.currentEli, baseElis: [...base, ...(bases.get(state?.currentEli ?? ref.eli) ?? []), ...(bases.get(ref.eli) ?? [])] };
      });
      for (const eli of affectedTrackedActs(changed, tracked)) {
        const state = this.state.acts[eli];
        if (state) {
          state.checkedAt = null;
          state.relationsCheckedAt = null;
        }
      }
      this.state.eliChanges = { since: nextEliSince(listed, startedAt), checkedAt: new Date(this.now()).toISOString(), error: null, rule: CHANGES_RULE, seen: seenChanges(listed) };
    } catch (error) {
      // The feed down: the daily per-act check takes over (checkAfterMs) until it answers again.
      this.state.eliChanges = { ...feed, error: error instanceof Error ? error.message.slice(0, 120) : "ELI_CHANGES_FAILED" };
    }
    this.saveState();
  }

  /** Background refresh; returns immediately when one is already running. */
  refresh(options: RefreshOptions = {}): Promise<void> {
    // A requested check/apply runs after the one in progress, not instead of it.
    const run: Promise<void> = (this.refreshing && options.force
      ? // Błąd trwającego odświeżenia nie anuluje wymuszonego.
        this.refreshing.catch(() => undefined).then(() => this.refreshAll(options))
      : this.refreshing ?? (options.force ? this.refreshAll(options) : userWork.background(() => this.refreshAll(options)))
    ).finally(() => {
      if (this.refreshing === run) this.refreshing = null;
    });
    this.refreshing = run;
    return run;
  }

  get autoApply(): boolean {
    return this.state.autoApply !== false;
  }

  setAutoApply(value: boolean): void {
    this.state.autoApply = value;
    this.saveState();
  }

  /**
   * Checks the copy while the application runs: every tick runs a regular
   * (not forced) refresh, so each consolidated text is checked in ELI at most
   * once a day and texts not downloaded yet are retried. Returns a stop function.
   */
  startSchedule(intervalMs: number = SCHEDULE_TICK_MS): () => void {
    const timer = setInterval(() => {
      void this.refresh().catch(() => undefined);
    }, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  /** Checks every consolidated text now (relations only unless auto-apply). */
  checkNow(): Promise<void> {
    return this.refresh({ force: true });
  }

  /** Applies found updates: all acts, or the given map ELIs. */
  applyUpdates(elis?: string[]): Promise<void> {
    return this.refresh(
      elis?.length ? { force: true, apply: elis, only: elis } : { force: true, apply: "all" }
    );
  }

  status(): CoreLawStatus {
    // The act list follows the chosen jurisdiction (and server mode) without waiting for a refresh.
    this.reloadMapsIfChanged();
    const acts = this.summaries().map((act): CoreLawActStatus => {
      const due =
        act.consolidated &&
        (!act.relationsCheckedAt || this.now() - Date.parse(act.relationsCheckedAt) >= this.checkAfterMs());
      const state: CoreLawActStatus["state"] =
        act.articleCount === 0 && !act.fetchedAt && act.unavailable
          ? "UNAVAILABLE"
          : act.articleCount === 0 && !act.fetchedAt
          ? act.lastError
            ? "ERROR"
            : "MISSING"
          : act.pendingConsolidated || act.pendingAmendments.length
            ? "UPDATE_AVAILABLE"
            : act.lastError && !act.lastError.startsWith(CONNECTION_CUT)
              ? "ERROR"
              : due || act.lastError
                ? "CHECK_DUE"
                : "CURRENT";
      return { ...act, state };
    });
    return {
      autoApply: this.autoApply,
      refreshing: this.refreshing !== null,
      progress: this.progress,
      blockedUntil: this.state.blockedUntil,
      lastCheckAt: this.state.lastCheckAt ?? null,
      counts: {
        consolidated: acts.filter((act) => act.consolidated && act.fetchedAt).length,
        amendments: acts.reduce((sum, act) => sum + act.amendmentsAfter.length, 0),
        other: acts.filter((act) => !act.consolidated && act.fetchedAt).length,
        articles: acts.reduce((sum, act) => sum + act.articleCount, 0)
      },
      pending: {
        consolidated: acts.filter((act) => act.pendingConsolidated).length,
        amendments: acts.reduce((sum, act) => sum + act.pendingAmendments.length, 0)
      },
      recent: [...(this.state.changes ?? [])].reverse().slice(0, 50),
      acts
    };
  }

  private logChange(change: Omit<CoreLawChange, "at">): void {
    this.state.changes = [
      ...(this.state.changes ?? []),
      { at: new Date(this.now()).toISOString(), ...change }
    ].slice(-200);
  }

  private saveState(): void {
    const target = path.join(this.directory, "index.json");
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(this.state, null, 1));
    fs.renameSync(`${target}.tmp`, target);
  }

  private async store(eli: string): Promise<CoreActRecord> {
    let record: CoreActRecord;
    try {
      record = await this.fetchAct(eli);
    } finally {
      this.progress = null;
    }
    fs.writeFileSync(
      path.join(this.directory, fileNameFor(eli)),
      JSON.stringify(record)
    );
    this.cache.delete(eli);
    this.searchChanged([eli]);
    this.collisionIndex = null;
    this.structureCache.clear();
    return record;
  }

  /** Takes the texts this copy no longer serves (law-history.ts); they are moved there, not lost. */
  onRetired: ((record: CoreActRecord) => void) | null = null;

  /**
   * Moves to the law of past years what the copy of today's law no longer uses: the consolidated text a newer one
   * replaced, the amendments that one took in. A repealed act goes there too; its file stays for the warnings that name
   * the repeal, but the search leaves it out.
   */
  async retireReplaced(): Promise<string[]> {
    const keep = this.onRetired;
    if (!keep) return [];
    const used = this.usedFiles();
    const moved: string[] = [];
    for (const name of fs.readdirSync(this.directory)) {
      const eli = /^(DU)_(\d{4})_(\d+)\.json$/u.exec(name)?.slice(1).join("/");
      if (!eli || used.has(eli)) continue;
      const record = this.readRecord(eli);
      if (!record) continue;
      try {
        keep(record);
      } catch {
        continue;
      }
      fs.rmSync(path.join(this.directory, name), { force: true });
      this.cache.delete(eli);
      moved.push(eli);
      this.state.retiredFiles = [...new Set([...(this.state.retiredFiles ?? []), name])];
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (const [eli, state] of Object.entries(this.state.acts)) {
      const current = state.currentEli ?? eli;
      if (state.retired === current || !this.repealedToday(state)) continue;
      const record = this.readRecord(current);
      if (!record) continue;
      try {
        keep(record);
      } catch {
        continue;
      }
      state.retired = current;
      moved.push(current);
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (moved.length) {
      this.searchChanged(moved);
      this.saveState();
    }
    return moved;
  }

  /** The act itself is repealed as of today (not only one of its consolidated texts replaced). */
  private repealedToday(state: ActState): boolean {
    const today = todayWarsaw(this.now());
    return isRepealedStatus(state.status) && (state.repealedBy ?? []).some((item) => item.date && item.date <= today);
  }

  /** One act read by this copy's rules and not kept (law-history.ts). */
  readAct(eli: string): Promise<CoreActRecord> {
    return this.fetchAct(eli).finally(() => (this.progress = null));
  }

  /** The newest consolidated text of an act that ELI lists as in force. */
  private async newestConsolidated(eli: string): Promise<string | null> {
    await this.pause();
    const references = await (await this.get(`${ELI_API}/acts/${eli}/references`, "application/json")).json();
    return eliLinks(references, (key) => /^Inf\. o tekście jednolitym$/i.test(key))
      .filter((link) => !/uchyl|nieobowi/i.test(link.status))
      .sort((a, b) => a.year - b.year || a.pos - b.pos)
      .at(-1)?.eli ?? null;
  }

  private async pause(): Promise<void> {
    if (this.gapMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.gapMs));
    }
  }

  /**
   * A consolidated text is re-read only when ELI shows a newer t.j. of the
   * same act; a new amendment after the t.j. is downloaded on its own. With
   * apply=false the findings are only recorded as pending.
   */
  private async checkConsolidated(
    ref: CoreActRef,
    state: ActState,
    apply: boolean,
    timeoutMs: number = REQUEST_TIMEOUT_MS
  ): Promise<void> {
    const current = state.currentEli ?? ref.eli;
    const references = await (
      await this.get(`${ELI_API}/acts/${current}/references`, "application/json", timeoutMs)
    ).json();

    const known = new Set((state.amendmentsAfter ?? []).map((item) => item.eli));
    const newAmendments = eliLinks(references, (key) => /^Nowelizacje po tekście jednolitym$/i.test(key))
      .filter((amendment) => !known.has(amendment.eli))
      .map((amendment) => ({ eli: amendment.eli, title: amendment.title, promulgation: amendment.promulgation }));

    let newer: CoreAmendment | null = null;
    const base = eliLinks(references, (key) => /jednolit\S* dla/i.test(key))[0];
    // The act's own references (the base act's when the served text is a t.j.): its whole history.
    let ownReferences: unknown = references;
    if (!base) {
      // Tekst aktu, nie t.j.: każdy t.j. jest nowszy, a do czasu jego ogłoszenia
      // nowelizacjami są akty zmieniające (inaczej kopia uchodziłaby za aktualną).
      const consolidatedText = eliLinks(references, (key) => /^Inf\. o tekście jednolitym$/i.test(key))
        .filter((link) => !/uchyl|nieobowi/i.test(link.status))
        .sort((a, b) => a.year - b.year || a.pos - b.pos)
        .at(-1);
      if (consolidatedText) {
        newer = {
          eli: consolidatedText.eli,
          title: consolidatedText.title,
          promulgation: consolidatedText.promulgation
        };
        newAmendments.length = 0;
      } else {
        newAmendments.push(
          ...eliLinks(references, (key) => /^Akty zmieniające$/i.test(key))
            .filter((amendment) => !known.has(amendment.eli))
            .map((amendment) => ({ eli: amendment.eli, title: amendment.title, promulgation: amendment.promulgation }))
        );
      }
    } else {
      state.baseEli = base.eli;
      await this.pause();
      const baseReferences = await (
        await this.get(`${ELI_API}/acts/${base.eli}/references`, "application/json", timeoutMs)
      ).json();
      ownReferences = baseReferences;
      // ELI's "Nowelizacje po tekście jednolitym" (read above) is not kept in step with the base act's
      // "Akty zmieniające" (k.p.c. DU/2026/468: 2 of 5, jamarpl21/prawo-pl-eli api.md): the base act's
      // amending acts published after the served t.j. are added.
      const currentTj = ((baseReferences as Record<string, unknown>)?.["Inf. o tekście jednolitym"] as Array<{ act?: { ELI?: string } }> | undefined)
        ?.find((item) => item?.act?.ELI === current)?.act as Parameters<typeof amendmentsAfterTj>[0] | undefined;
      if (currentTj) {
        const listed = new Set(newAmendments.map((item) => item.eli));
        const links = new Map(eliLinks(baseReferences, (key) => /^Akty zmieniające$/i.test(key)).map((link) => [link.eli, link]));
        for (const { eli } of amendmentsAfterTj(currentTj, baseReferences as Record<string, unknown>)) {
          if (known.has(eli) || listed.has(eli)) continue;
          const link = links.get(eli);
          newAmendments.push({ eli, title: link?.title ?? eli, promulgation: link?.promulgation ?? null });
        }
      }
      const [currentYear, currentPos] = eliOrder(current);
      const newest = eliLinks(baseReferences, (key) => /^Inf\. o tekście jednolitym$/i.test(key))
        .filter((link) => !/uchyl|nieobowi/i.test(link.status))
        .sort((a, b) => a.year - b.year || a.pos - b.pos)
        .at(-1);
      if (
        newest &&
        (newest.year > currentYear ||
          (newest.year === currentYear && newest.pos > currentPos))
      ) {
        newer = { eli: newest.eli, title: newest.title, promulgation: newest.promulgation };
      }
      // A t.j. carries every change published before it, also one still in
      // vacatio legis (KP t.j. 2026/1245 with 2026/1046 in force from 5.11.2026).
      const served = apply && newer ? newer.eli : current;
      const servedPromulgation = eliLinks(baseReferences, (key) => /^Inf\. o tekście jednolitym$/i.test(key))
        .find((link) => link.eli === served)?.promulgation;
      const today = todayWarsaw(this.now());
      state.notYetInForce = servedPromulgation
        ? eliLinks(baseReferences, (key) => /^Akty zmieniające$/i.test(key))
            .filter((link) => link.date && link.date > today && link.promulgation && link.promulgation <= servedPromulgation)
            .map((link) => ({ eli: link.eli, title: link.title, from: link.date! }))
        : [];
    }

    // History and repeal: a repealed act is no law in force, its successor (often under another name)
    // goes to the copy, and training teaches the old act's provisions as repealed (bielik-training.ts).
    state.history = actHistory(ownReferences, new Date(this.now()).toISOString());
    const repeals = state.history.repealedBy;
    const today0 = todayWarsaw(this.now());
    const inForce = repeals.filter((item) => !item.date || item.date <= today0);
    if (repeals.length && JSON.stringify(state.repealedBy ?? []) !== JSON.stringify(repeals)) {
      const known0 = new Set((state.repealedBy ?? []).map((item) => item.eli));
      state.repealedBy = repeals;
      for (const item of repeals) {
        if (known0.has(item.eli)) continue;
        this.logChange({ kind: "REPEALED", actEli: ref.eli, eli: item.eli, title: item.title });
        if (apply && !this.record(item.eli)) {
          await this.pause();
          await this.store(item.eli).catch(() => undefined);
        }
      }
    }
    if (inForce.length && !/uchyl|nieobowi|wygas/i.test(state.status ?? "")) state.status = `uchylony (${inForce.map((item) => `${item.eli}${item.date ? ` z dniem ${item.date}` : ""}`).join("; ")})`;

    // The amending acts in vacatio legis: their text in the copy too, as for the amendments
    // after the t.j., so a provision none of them touches is verified from the copy
    // (core-law-verification.ts) instead of a download of the whole code from ELI.
    for (const item of state.notYetInForce ?? []) {
      if (this.record(item.eli)) continue;
      await this.pause();
      await this.store(item.eli).catch(() => undefined);
    }

    if (!apply) {
      state.pendingConsolidated = newer;
      state.pendingAmendments = newAmendments;
    } else if (newer) {
      // A newer t.j. replaces the text; amendments before it are part of it.
      await this.pause();
      const record = await this.store(newer.eli).catch((error) => {
        if (error instanceof CoreLawFileAwaitedError) return null;
        throw error;
      });
      if (!record) {
        // The text held stays, marked as outdated, and the next check asks for the file again.
        state.pendingConsolidated = newer;
        state.pendingAmendments = newAmendments;
        state.checkedAt = state.relationsCheckedAt = new Date(this.now()).toISOString();
        return;
      }
      state.currentEli = newer.eli;
      state.amendmentsAfter = [];
      state.title = record.title;
      state.status = record.status;
      state.textSource = record.textSource;
      state.articleCount = unitCount(record);
      state.fetchedAt = record.fetchedAt;
      state.pendingConsolidated = null;
      state.pendingAmendments = [];
      this.logChange({ kind: "CONSOLIDATED", actEli: ref.eli, eli: newer.eli, title: record.title });
      // Amendments published after the new t.j. are found by the next check.
      state.checkedAt = null;
      state.relationsCheckedAt = new Date(this.now()).toISOString();
      return;
    } else {
      // A new amendment is added to RAG as its own document.
      const awaited: typeof newAmendments = [];
      for (const amendment of newAmendments) {
        await this.pause();
        if (!this.record(amendment.eli)) {
          const added = await this.store(amendment.eli).catch((error) => {
            if (error instanceof CoreLawFileAwaitedError) return null;
            throw error;
          });
          if (!added) {
            awaited.push(amendment);
            continue;
          }
        }
        state.amendmentsAfter = [...(state.amendmentsAfter ?? []), amendment];
        this.logChange({ kind: "AMENDMENT", actEli: ref.eli, eli: amendment.eli, title: amendment.title });
      }
      state.pendingConsolidated = null;
      state.pendingAmendments = awaited;
    }
    state.checkedAt = new Date(this.now()).toISOString();
    state.relationsCheckedAt = state.checkedAt;
  }

  /** For a run with a time limit: acts with no text, then texts to be read anew, then those checked longest ago. */
  private dueFirst(): CoreActRef[] {
    const rank = (ref: CoreActRef): string => {
      const state = this.state.acts[ref.eli];
      const held = this.record(state?.currentEli ?? ref.eli);
      return !held ? "0" : needsAnchorUpgrade(held) ? "1" : `2${state?.checkedAt ?? ""}`;
    };
    return this.refs.map((ref) => ({ ref, rank: rank(ref) })).sort((a, b) => a.rank.localeCompare(b.rank)).map(({ ref }) => ref);
  }

  private async refreshAll(options: RefreshOptions = {}): Promise<void> {
    // The catalogue of all in-force acts: built in parts, checked once a day; new acts join the refs.
    if (fullCatalogOn() && this.corpusRoot && catalogDue(loadCatalog(this.directory), this.now())) {
      const mapDomains = new Map(extractCoreActs(this.corpusRoot).map((ref) => [ref.eli, ref.domains]));
      await refreshEliCatalog({
        directory: this.directory,
        fetcher: this.fetcher as never,
        mapDomains: (eli) => mapDomains.get(eli) ?? [],
        gapMs: this.gapMs,
        maxRequests: CATALOG_REQUESTS_PER_RUN,
        now: this.now
      }).catch(() => undefined);
      if (this.adoptCatalogAmendments()) this.saveState();
    }
    this.reloadMapsIfChanged();
    if (
      !options.force &&
      this.state.blockedUntil &&
      Date.parse(this.state.blockedUntil) > this.now()
    ) {
      return;
    }
    if (!options.only?.length) await this.followEliChanges();
    let consecutiveFailures = 0;
    const cut: string[] = [];
    let anchorUpgrades = 0;
    for (const ref of options.until === undefined ? this.refs : this.dueFirst()) {
      if (options.only?.length && !options.only.includes(ref.eli)) continue;
      if (options.until !== undefined && this.now() >= options.until) {
        this.saveState();
        return;
      }
      const state: ActState =
        this.state.acts[ref.eli] ??
        { title: null, status: null, textSource: null, articleCount: 0, fetchedAt: null, lastError: null };
      const held = this.record(state.currentEli ?? ref.eli);
      const downloaded = held !== null;
      const upgrade =
        held !== null &&
        needsAnchorUpgrade(held) &&
        (options.force || !state.retryAt || Date.parse(state.retryAt) <= this.now()) &&
        (Boolean(options.only?.includes(ref.eli)) || options.allUpgrades || anchorUpgrades < (sharedPagesUnchecked(held) ? SHARED_PAGES_PER_RUN : ANCHOR_UPGRADES_PER_RUN));
      if (upgrade) anchorUpgrades += 1;
      const checkDue =
        downloaded &&
        ref.consolidated &&
        (options.force ||
          !state.checkedAt ||
          (this.now() - Date.parse(state.checkedAt) >= this.checkAfterMs() &&
            (options.periodicUntil === undefined || !this.changesFollowed() || this.now() < options.periodicUntil)));
      // Pobrany inną drogą (np. nowelizacja ściągnięta przy sprawdzaniu t.j.): bez stanu akt na liście wyglądałby na
      // niepobrany (DU/2026/184 przy t.j. 2023/501), także gdy w tym samym przebiegu przypada jego sprawdzenie.
      if (held && !state.fetchedAt) {
        Object.assign(state, {
          title: held.title,
          status: held.status,
          textSource: held.textSource,
          articleCount: unitCount(held),
          fetchedAt: held.fetchedAt,
          currentEli: state.currentEli ?? ref.eli
        });
        this.state.acts[ref.eli] = state;
        this.saveState();
      }
      if (downloaded && !checkDue && !upgrade) continue;
      if (!downloaded && options.skipRepealed && isRepealedStatus(state.status)) continue;
      this.scansWait = Boolean(ref.plain) && !options.only?.includes(ref.eli);
      this.plainAct = Boolean(ref.plain);
      if (!downloaded && !options.force && !(state.scanWaits && this.ocr?.holdsFile?.(state.scanWaits)) && !FORMER_NO_TEXT.test(state.unavailable ?? "") && !(state.ocrFailed && state.ocrFailed.since !== OCR_READING_RULE) && state.retryAt && Date.parse(state.retryAt) > this.now()) continue;
      const apply =
        options.apply === "all" ||
        (Array.isArray(options.apply) && options.apply.includes(ref.eli)) ||
        (options.apply === undefined && this.autoApply);

      try {
        if (!downloaded) {
          this.inForceOnly = Boolean(options.skipRepealed);
          const record = await this.store(ref.eli).finally(() => (this.inForceOnly = false)).catch(async (error) => {
            // The file of the first text is a scan or only its forms (DU/1996/99, 1996/100): the
            // consolidated text in force has the provisions.
            const newest = error instanceof CoreLawPermanentError && !(error instanceof CoreLawRepealedError) ? await this.newestConsolidated(ref.eli).catch(() => null) : null;
            if (!newest) throw error;
            await this.pause();
            return this.store(newest);
          });
          Object.assign(state, {
            title: record.title,
            status: record.status,
            textSource: record.textSource,
            articleCount: unitCount(record),
            fetchedAt: record.fetchedAt,
            currentEli: record.eli,
            checkedAt: new Date(this.now()).toISOString()
          });
          // Requested runs (a user-added act, "Sprawdź teraz") check ELI
          // relations right away, so amendments after the text are known.
          // A statute never consolidated is read as first published: what amended it must be known at once.
          if ((options.force || ref.plain === "STATUTE") && ref.consolidated) {
            if (ref.plain) state.checkedAt = null;
            await this.pause();
            await this.checkConsolidated(ref, state, apply);
          }
        } else {
          if (upgrade) {
            // Ten sam tekst ponownie z ELI, teraz z kotwicami jednostek.
            const record = await this.store(state.currentEli ?? ref.eli);
            Object.assign(state, {
              title: record.title,
              status: record.status,
              textSource: record.textSource,
              articleCount: unitCount(record),
              fetchedAt: record.fetchedAt
            });
          }
          if (checkDue) {
            if (upgrade) await this.pause();
            await this.checkConsolidated(ref, state, apply);
          }
        }
        state.lastError = null;
        state.retryAt = null;
        state.unavailable = null;
        state.scanWaits = null;
        state.ocrFailed = null;
        consecutiveFailures = 0;
      } catch (error) {
        // Keep the text already held; only record why this attempt failed.
        state.lastError = error instanceof Error ? error.message : String(error);
        if (error instanceof CoreLawRepealedError) {
          // Nothing keeps the installed application from reading it at its first start, like any act it lacks.
          Object.assign(state, { title: error.title, status: error.status, lastError: null, retryAt: null, unavailable: null });
        } else if (error instanceof CoreLawPermanentError) {
          // Brak tekstu w ELI to nie awaria źródła: nie blokuje pozostałych aktów.
          state.retryAt = new Date(this.now() + PERMANENT_RETRY_MS).toISOString();
          state.unavailable = error.noText ? error.message : null;
          state.scanWaits = error.scan ?? null;
          if (error.scan) state.retryAt = new Date(this.now() + SCAN_WAITS_RETRY_MS).toISOString();
          if (error.noText) {
            state.lastError = null;
            if (!this.record(state.currentEli ?? ref.eli)) Object.assign(state, { fetchedAt: null, articleCount: 0 });
          }
        } else if (error instanceof CoreLawOcrError) {
          // A page of a scan is this computer's failure, not ELI's: the other acts go on.
          const count = state.ocrFailed?.page === error.page ? state.ocrFailed.count + 1 : 1;
          if (error.page) state.ocrFailed = { page: error.page, count, since: OCR_READING_RULE };
          if (error.page && count >= OCR_PAGE_ATTEMPTS) state.retryAt = new Date(this.now() + OCR_RETRY_MS).toISOString();
        } else {
          consecutiveFailures += 1;
          if (connectionCut(error)) {
            state.lastError = `${CONNECTION_CUT} (${state.lastError}). ${held ? "Kopia zachowuje dotychczasowy tekst; sprawdzenie" : "Pobranie"} zostanie powtórzone samo.`;
            cut.push(ref.eli);
          }
        }
      }
      this.state.acts[ref.eli] = state;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.state.blockedUntil = new Date(this.now() + RETRY_AFTER_BLOCK_MS).toISOString();
        this.saveState();
        return;
      }
      this.saveState();
      await this.pause();
      await userWork.idle();
    }
    this.state.blockedUntil = null;
    // Single connections cut in a run that otherwise worked: once more at its end, not in a day (user's list, 2026-12-27).
    if (cut.length && !options.repeated) await this.refreshAll({ ...options, only: cut, repeated: true });
    if (!options.only?.length) {
      await this.retireReplaced();
      this.state.lastCheckAt = new Date(this.now()).toISOString();
    }
    this.saveState();
  }

  private async get(url: string, accept: string, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<Response> {
    const response = await withEliMirror(this.fetcher as never)(url, {
      headers: {
        Accept: accept,
        "User-Agent": "LexMachina-core-law-index/1.0"
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      throw new Error(`ELI_HTTP_${response.status}`);
    }
    return response;
  }

  /**
   * Tekst PDF strona po stronie. Gdy PDF jest skanem (połowa stron albo więcej
   * bez warstwy tekstowej, albo brak jakichkolwiek artykułów), strony-obrazy
   * czyta lokalny OCR partiami po OCR_BATCH_PAGES stron, a tekst składa się
   * z powrotem w kolejności stron.
   */
  private async pdfText(
    eli: string,
    bytes: Uint8Array,
    // Languages of the file, when its source names them (the MSZ base).
    languages?: number,
    // ELI's own HTML has the act's paragraphs: a scan is not read by OCR then.
    htmlHeld = false
  ): Promise<{ text: string; pages: number; ocrPages: number[]; pageTexts: string[]; blankPages: number; scanSkipped?: true }> {
    this.progress = { eli, phase: "extract", done: 0, total: 0 };
    const extracted = await this.pdf.extract(bytes);
    const transcribed = PAGE_TEXTS[createHash("sha256").update(bytes).digest("hex")];
    const repaired = (extracted.pageTexts ?? [extracted.text]).map((page, index) => transcribed?.[index + 1] ?? repairDzuPdfEncoding(page));
    const vocabulary = documentWords(repaired);
    const pageTexts = withoutNeighbourActs(repaired.map((page) => stripPdfPageHeaders(page, vocabulary).trim()), repaired, eli);
    const joined = () => pageTexts.filter(Boolean).join("\n");
    // A layer full of misread characters is a picture with noise on it: every page is read from its image.
    const noisy = this.plainAct && !htmlHeld && pageTexts.length <= OCR_MAX_PAGES && damagedLayer(joined());
    const scanned = pageTexts.flatMap((page, index) =>
      noisy || page.replace(/\s+/g, "").length < OCR_MIN_PAGE_CHARS ? [index + 1] : []
    );
    const isScan =
      scanned.length > 0 &&
      // A regulation has paragraphs, not articles: one page with a drawing or a form made 67 acts
      // "a scan without text" and their text was thrown away (user's list, 2026-12-24).
      (scanned.length * 2 >= pageTexts.length || textUnits(joined()) === 0) &&
      !wholeActBeforeForms(pageTexts, scanned);
    // A few picture pages in the middle of the text, with articles missing from the numbering just there (ECHR,
    // DU/1993/284: 5 of 17 pages, art. 3-5 and 11-16): read by OCR too; without it the text stays as it was.
    const lost = !isScan && scanned.length <= OCR_MAX_PAGES && articlesLostOnBlankPages(pageTexts, scanned);
    if (!isScan && !lost && Number(/\/(\d{4})\//u.exec(eli)?.[1] ?? 9999) <= 2011) {
      const whole = await this.wholePages(eli, bytes, pageTexts);
      if (whole) return { text: whole.filter(Boolean).join("\n"), pages: extracted.pages, ocrPages: whole.map((_, index) => index + 1), pageTexts: whole, blankPages: scanned.length };
    }
    const sha256 = this.scansWait && (isScan || lost) ? createHash("sha256").update(bytes).digest("hex") : null;
    const waits = sha256 && !this.ocr?.holdsFile?.(sha256) ? sha256 : null;
    if (!isScan && (!lost || !this.ocr || waits)) {
      if (!joined()) throw new Error("PDF w ELI nie zawiera tekstu.");
      return { text: joined(), pages: extracted.pages, ocrPages: [], pageTexts, blankPages: scanned.length };
    }
    if (htmlHeld) return { text: joined(), pages: extracted.pages, ocrPages: [], pageTexts, blankPages: scanned.length, scanSkipped: true };
    if (waits) throw new CoreLawPermanentError(SCAN_WAITS, true, waits);
    if (!this.ocr) {
      throw new CoreLawPermanentError("PDF w ELI jest skanem bez warstwy tekstowej, a lokalny OCR jest niedostępny.");
    }
    if (scanned.length > OCR_MAX_PAGES) {
      throw new CoreLawPermanentError(`PDF w ELI jest skanem ${scanned.length} stron; limit OCR kopii to ${OCR_MAX_PAGES} stron.`);
    }
    // Odczytane partie są zapisywane: przerwane OCR (zamknięcie aplikacji) wznawia się
    // od pierwszej nieodczytanej strony tego samego pliku.
    const cacheFile = path.join(
      this.directory,
      "ocr-cache",
      createHash("sha256").update(bytes).digest("hex") + ".json"
    );
    let cached: Record<string, string> = {};
    try {
      cached = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as Record<string, string>;
    } catch {
      cached = {};
    }
    const letters = (text: string) => text.replace(/\s+/g, "").length;
    const partly = pageTexts.flatMap((page, index) =>
      !scanned.includes(index + 1) && letters(page) < OCR_PART_PAGE_CHARS && (scanned.includes(index) || scanned.includes(index + 2)) ? [index + 1] : []
    );
    const layers = [...pageTexts];
    const images = [...scanned, ...partly].sort((a, b) => a - b);
    const todo = images.filter((page) => typeof cached[page] !== "string");
    this.progress = { eli, phase: "ocr", done: images.length - todo.length, total: images.length };
    // The Polish text comes first; once it is whole, the translations after it are not read (CMR: 11 of 29 pages).
    // The pages held so far, in order; a page with its own text layer (the first one of ELI's file) counts too.
    const readSoFar = (): string[] => {
      const read: string[] = [];
      for (let page = 1; page <= pageTexts.length; page += 1) {
        const text = images.includes(page) ? cached[page] : pageTexts[page - 1];
        if (typeof text !== "string") break;
        read.push(text);
      }
      return read;
    };
    const ocr = this.ocr;
    const readPages = async (batch: number[]): Promise<void> => {
      const before = this.progress!.done;
      let results;
      try {
        results = await ocr.recognizePages(bytes, batch, (done) => {
          if (this.progress?.eli === eli) this.progress.done = before + done;
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (detail.startsWith("BACKGROUND_WORK_DEFERRED")) throw new CoreLawOcrError("Odczyt skanu odłożony: komputer ma za mało wolnej pamięci. Aplikacja wróci do niego sama.", 0);
        throw new CoreLawOcrError(`OCR skanu ELI nie powiódł się (strona ${batch[0]}): ${ocrFailureText(detail)}`, batch[0]!);
      }
      for (const result of results) {
        const text = scanText(result);
        const layer = layers[result.page - 1] ?? "";
        // The page's own text stays unless the image adds to it.
        cached[result.page] = partly.includes(result.page) && letters(text) < letters(layer) * 1.2 ? layer : text;
      }
      this.progress!.done = before + batch.length;
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(cached));
    };
    if (lost) {
      try {
        for (let start = 0; start < todo.length; start += OCR_BATCH_PAGES) await readPages(todo.slice(start, start + OCR_BATCH_PAGES));
      } catch {
        return { text: joined(), pages: extracted.pages, ocrPages: [], pageTexts, blankPages: scanned.length };
      }
    }
    let probed = false;
    for (let start = 0; start < todo.length; start += OCR_BATCH_PAGES) {
      const read = readSoFar();
      if (polishTextWhole(read, pageTexts.length, languages ?? 1)) break;
      // Polish again after a foreign passage: the next foreign run is tried anew.
      if (read.length && !foreignPage(read.at(-1)!)) probed = false;
      const probes = probed || languages !== undefined ? null : translationProbes(read, pageTexts.length)?.filter((page) => images.includes(page));
      if (probes?.length) {
        probed = true;
        let whole = true;
        for (const page of probes) {
          if (typeof cached[page] !== "string") await readPages([page]);
          whole &&= foreignPage(cached[page]!);
          if (!whole) break;
        }
        if (whole) {
          // Only translations are left: neither they nor the pages tried belong to the text.
          const last = read.findLastIndex((text) => !foreignPage(text)) + 1;
          for (const page of images) if (page > last) delete cached[page];
          break;
        }
      }
      const batch = todo.slice(start, start + OCR_BATCH_PAGES).filter((page) => typeof cached[page] !== "string");
      if (batch.length) await readPages(batch);
    }
    for (const page of images) {
      if (typeof cached[page] === "string" && page <= pageTexts.length) {
        pageTexts[page - 1] = stripPdfPageHeaders(cached[page]!).trim();
      }
    }
    // A scanned page of the issue has the neighbouring acts too (DU/1993/161: § 27-28 of item 160 above it).
    const own = withoutNeighbourActs(pageTexts, pageTexts.map((page, index) => (images.includes(index + 1) ? cached[index + 1] : repaired[index]) ?? page), eli);
    pageTexts.splice(0, pageTexts.length, ...consecutiveHeadings(own));
    fs.rmSync(cacheFile, { force: true });
    return { text: joined(), pages: extracted.pages, ocrPages: images.filter((page) => typeof cached[page] === "string" && cached[page] !== layers[page - 1]), pageTexts, blankPages: scanned.length };
  }

  /**
   * A pre-war act whose text layer lost articles (DU/1946/279: 11 of 44) is read from the images of all its pages, when
   * those pages are kept in the repository. The reading replaces the layer only when it has every article the layer
   * has and some of the missing ones.
   */
  private async wholePages(eli: string, bytes: Uint8Array, layer: string[]): Promise<string[] | null> {
    const pages = layer.map((_, index) => index + 1);
    const held = splitArticles(repairGapHeadings(layer).filter(Boolean).join("\n")).order;
    // A layer too damaged for a single provision to be found in it (the Convention against Torture, DU/1989/378) is the same case.
    const illegible = held.length === 0 && textUnits(layer.join("\n")) === 0;
    if (!this.ocr?.holdsPages || !(illegible || articleGaps(held).length) || !this.ocr.holdsPages(bytes, pages)) return null;
    const raw = (await this.ocr.recognizePages(bytes, pages)).map((result) => scanText(result));
    const read = consecutiveHeadings(withoutNeighbourActs(raw.map((page) => stripPdfPageHeaders(page).trim()), raw, eli));
    const order = splitArticles(repairGapHeadings(read).filter(Boolean).join("\n")).order;
    // An article read and then cut with the neighbouring act is not lost.
    const seen = new Set([...order, ...splitArticles(raw.join("\n")).order]);
    return held.every((id) => seen.has(id) || seen.has(undamagedId(id))) && (illegible ? order.length > 1 : articleGaps(order).length < articleGaps(held).length) ? read : null;
  }

  /** The treaty's scan from the MSZ base; null when it is not there or the base does not answer (asked again in a day). */
  private async mszTreaty(eli: string, title: string) {
    let url = "";
    let bytes: Uint8Array;
    let languages = 1;
    try {
      const file = await findMszTreaty((address, init) => this.fetcher(address, init), { eli, title }, () => this.pause());
      if (!file) return null;
      await this.pause();
      ({ url, languages } = file);
      const response = await this.fetcher(url, { headers: { "User-Agent": "LexMachina-core-law-index/1.0" }, signal: AbortSignal.timeout(PDF_TIMEOUT_MS) });
      if (!response.ok) return null;
      bytes = new Uint8Array(await response.arrayBuffer());
      if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return null;
    } catch {
      return null;
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return { ...(await this.pdfText(eli, bytes, languages)), url, sha256 };
  }

  private inForceOnly = false;

  private async fetchAct(eli: string): Promise<CoreActRecord> {
    const base = `${ELI_API}/acts/${eli}`;
    const meta = (await (await this.get(base, "application/json")).json()) as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    if (this.inForceOnly && REPEALED_STATUS.test(text(meta.status) ?? "")) throw new CoreLawRepealedError(text(meta.status)!, text(meta.title));

    let body = "";
    let textSource: CoreActRecord["textSource"] = "none";
    let sourceUrl = base;
    let html = "";
    let pageTexts: string[] = [];
    let footnotes: Record<string, string> = {};
    let pdfSha256: string | undefined;
    if (meta.textHTML === true) {
      sourceUrl = `${base}/text.html`;
      html = withoutQuotedHtmlUnits(await (await this.get(sourceUrl, "text/html")).text());
      const withNotes = htmlToTextWithNotes(html);
      body = withNotes.text;
      footnotes = withNotes.footnotes;
      textSource = "html";
    }
    // text.html obwieszczenia t.j. bywa pusty (0 B): obowiązujące brzmienie jest tylko w PDF.
    let ocrPages: number[] = [];
    let pages: number | undefined;
    if (splitArticles(body).order.length === 0 && meta.textPDF === true) {
      sourceUrl = `${base}/text.pdf`;
      this.progress = { eli, phase: "download", done: 0, total: 0 };
      const bytes = new Uint8Array(
        await (await this.get(sourceUrl, "application/pdf", PDF_TIMEOUT_MS)).arrayBuffer()
      );
      const pdf = await this.pdfText(eli, bytes, undefined, splitParagraphs(body).order.length > 0);
      if (pdf.scanSkipped || (pdf.blankPages && htmlHasMore(body, pdf.pageTexts.filter(Boolean).join("\n")))) {
        sourceUrl = `${base}/text.html`;
      } else {
        // Przypisy z dołu stron poza treścią: inaczej wpadały do artykułu kończącego stronę.
        const split = extractPageFootnotes(pdf.pageTexts);
        pageTexts = repairGapHeadings(split.pages);
        body = pageTexts.filter(Boolean).join("\n");
        footnotes = split.footnotes;
        pdfSha256 = createHash("sha256").update(bytes).digest("hex");
        ocrPages = pdf.ocrPages;
        pages = pdf.pages;
        textSource = ocrPages.length ? "ocr" : "pdf";
      }
    }
    let mszChecked = false;
    const named = { title: text(meta.title) ?? eli, type: text(meta.type) };
    if (isTreaty(named) && (textSource === "ocr" || textSource === "pdf") && splitArticles(body).order.length === 0 && (textSource === "ocr" || (pages ?? 99) <= 3)) {
      mszChecked = true;
      const scan = await this.mszTreaty(eli, text(meta.title) ?? eli);
      if (scan) {
        const own = polishPart(scan.pageTexts.filter(Boolean).join("\n"));
        if (splitArticles(own).order.length) {
          body = own;
          pageTexts = scan.pageTexts;
          footnotes = {};
          pages = scan.pages;
          ocrPages = scan.ocrPages;
          textSource = "ocr";
          sourceUrl = scan.url;
          pdfSha256 = scan.sha256;
        }
      }
    }
    // Two languages side by side: the Polish text alone, when it keeps every article (the ECHR's art. 2 held a page of English).
    if (isTreaty(named) && !mszChecked && (textSource === "ocr" || textSource === "pdf")) {
      const own = pageTexts.map((page) => polishPart(page));
      const text = own.filter(Boolean).join("\n");
      if (text.length < body.length && splitArticles(text).order.length >= splitArticles(body).order.length && splitArticles(text).order.length > 0) {
        body = text;
        pageTexts = own;
      }
    }
    if (textSource === "none" && !body && fileMayCome(text(meta.promulgation), this.now())) throw new CoreLawFileAwaitedError(eli);
    // Obwieszczenie t.j.: przed „Załącznik do obwieszczenia” są przytoczone przepisy ustaw
    // zmieniających („Art. 6. Uprawnienia pracownicze…”), które jako pierwsze wystąpienie numeru
    // zastępowały artykuły samego aktu. Artykuły są tylko w załączniku.
    const annex = meta.type === "Obwieszczenie" ? annexStart(body) : -1;
    if (annex > 0) {
      body = body.slice(annex);
      const page = pageTexts.findIndex((text) => annexStart(text) >= 0);
      if (page >= 0) {
        pageTexts = pageTexts.map((text, index) =>
          index < page ? "" : index === page ? text.slice(annexStart(text)) : text
        );
      }
    }
    const { order, articles, repeats } = regulationParagraphs(text(meta.type), body) ? { order: [], articles: {}, repeats: {} } : splitArticles(body);
    const articleNotes: Record<string, string[]> = {};
    const markedArticles: Record<string, string> = {};
    const today = todayWarsaw(this.now());
    for (const id of order) {
      // Artykuł drukowany kilka razy (brzmienie obecne i wchodzące w życie): wszystkie wydruki
      // zostają w markedArticles, w articles — brzmienie obowiązujące w dniu pobrania.
      const prints = [articles[id]!, ...(repeats[id] ?? [])].map(stripTrailingHeadings);
      const text = prints.join("\n");
      const marked = articleFootnotes(text, footnotes);
      articles[id] = marked.text;
      if (marked.notes.length) {
        articleNotes[id] = marked.notes;
        markedArticles[id] = text;
      }
      if (prints.length > 1) {
        // Bez daty w odnośniku: pierwszy wydruk (jak dotąd), a odczyt poda ostrzeżenie (unresolved).
        const wording = articleWording(text, footnotes, today);
        articles[id] = wording.unresolved ? articleFootnotes(prints[0]!, footnotes).text : wording.text;
        markedArticles[id] = text;
      }
    }
    const extractionCheck = textSource === "pdf" ? checkArticleExtraction(body, order) : null;
    const articleAnchors =
      textSource === "html"
        ? htmlArticleAnchors(html, order)
        : textSource === "pdf"
          ? pdfArticleAnchors(pageTexts)
          : {};
    if (textSource === "ocr" && textUnits(body) === 0) {
      // Np. DU/1965/232: w ELI jest tylko strona numeru z adnotacją, że tekst
      // umowy zamieszczono w załączniku do numeru (załącznika ELI nie publikuje).
      // OCR myli litery ("ńumeru"), więc dopasowanie po tekście bez znaków diakrytycznych.
      const annex = /zalacznik\p{L}*\s+do\s+niniejsz/u.test(normalizeForSearch(body));
      throw new CoreLawPermanentError(
        annex
          ? `ELI udostępnia tylko skan ${pages} str. numeru Dz.U. z adnotacją, że tekst aktu zamieszczono w załączniku do numeru; tekstu tego załącznika nie ma w ELI.`
          : `ELI udostępnia dla tego aktu tylko skan (${pages} str.), w którym nie ma tekstu przepisów.`,
        true
      );
    }
    if (treatyIssuePageOnly({ title: text(meta.title) ?? eli, type: text(meta.type), textSource, articleOrder: order, text: body, ...(pages ? { pages } : {}) })) {
      throw new CoreLawPermanentError(TREATY_ISSUE_PAGE, true);
    }
    // Niezależne potwierdzenie odczytu PDF: artykuł słowo w słowo zgodny ze starszym t.j. w
    // urzędowym HTML ELI. Tylko potwierdza (różnica to zwykle nowelizacja), nie odmawia.
    const htmlCheck =
      (textSource === "pdf" || textSource === "ocr") && meta.type === "Obwieszczenie"
        ? await this.officialHtmlCheck(eli, articles).catch(() => null)
        : null;
    const record: CoreActRecord = {
      eli,
      title: text(meta.title) ?? eli,
      type: text(meta.type),
      status: text(meta.status),
      promulgation: text(meta.promulgation),
      textSource,
      extraction: EXTRACTION_VERSION,
      ...(textSource === "pdf" ? { ownPages: true as const, gapsChecked: true as const } : {}),
      ...(ocrPages.length ? { ocrPages, ocrColumns: true as const } : {}),
      ...(mszChecked ? { mszChecked: MSZ_SEARCH } : {}),
      ...(pages ? { pages } : {}),
      fetchedAt: new Date(this.now()).toISOString(),
      sourceUrl,
      articleOrder: order,
      articles,
      ...(Object.keys(articleAnchors).length ? { articleAnchors } : {}),
      ...(extractionCheck && (extractionCheck.suspectArticles.length || extractionCheck.gaps.length)
        ? { extractionCheck }
        : {}),
      ...(pdfSha256 ? { pdfSha256, extractor: textSource === "ocr" ? `${PDF_EXTRACTOR}+ocr` : PDF_EXTRACTOR } : {}),
      ...(Object.keys(articleNotes).length ? { footnotes, articleNotes, markedArticles } : {}),
      ...(htmlCheck ? { htmlCheck } : {}),
      text: body
    };
    keepPolishArticles(record);
    return record;
  }

  /**
   * Starszy t.j. tego samego aktu w urzędowym HTML (najwyżej 3 wcześniejsze t.j.): numery
   * artykułów, których słowa są identyczne z odczytem PDF. null: brak HTML w ELI.
   */
  private async officialHtmlCheck(
    eli: string,
    articles: Record<string, string>
  ): Promise<{ eli: string; confirmed: string[]; compared: number } | null> {
    const references = await (await this.get(`${ELI_API}/acts/${eli}/references`, "application/json")).json();
    const base = eliLinks(references, (key) => /jednolit\S* dla/i.test(key))[0];
    if (!base) return null;
    await this.pause();
    const baseReferences = await (await this.get(`${ELI_API}/acts/${base.eli}/references`, "application/json")).json();
    const older = eliLinks(baseReferences, (key) => /^Inf\. o tekście jednolitym$/i.test(key))
      .filter((link) => link.eli !== eli)
      .sort((a, b) => b.year - a.year || b.pos - a.pos)
      .slice(0, 3);
    for (const candidate of older) {
      await this.pause();
      const meta = (await (await this.get(`${ELI_API}/acts/${candidate.eli}`, "application/json")).json()) as Record<string, unknown>;
      if (meta.textHTML !== true) continue;
      await this.pause();
      const html = withoutQuotedHtmlUnits(await (await this.get(`${ELI_API}/acts/${candidate.eli}/text.html`, "text/html")).text());
      const parsed = htmlToTextWithNotes(html);
      const split = splitArticles(parsed.text);
      const words = (value: string) => (value.match(/[^\W\d_⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu) ?? []).join(" ");
      const confirmed: string[] = [];
      let compared = 0;
      for (const id of split.order) {
        if (articles[id] === undefined) continue;
        compared += 1;
        const official = articleFootnotes(stripTrailingHeadings(split.articles[id]!), parsed.footnotes).text;
        if (words(official) === words(articles[id]!)) confirmed.push(id);
      }
      return { eli: candidate.eli, confirmed, compared };
    }
    return null;
  }
}
