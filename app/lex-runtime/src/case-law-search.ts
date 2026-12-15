import { currentSourceScope } from "./domain-sources.js";
import { semanticIds } from "./case-law-semantic.js";
import { SECONDARY_ORIGIN, sharedCaseLawDatabase, type CaseLawCard, type CaseLawDatabase, type CaseLawSource } from "./case-law-db.js";
import { interpretationSubject, taxMatches, type Applicant, type InterpretationSubject, type Tax } from "./interpretation-subject.js";
import { COPY_NOTE } from "./case-law-copies.js";
import { signatureRedirect } from "./court-of-signature.js";
import { supremeCourtSearch, type SupremeCourtSearchFilters } from "./case-law-verifier.js";
export type CaseLawSearchFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export type CaseLawSearchSource =
  | "SAOS"
  | "CBOSA"
  | "SN"
  // The server's database of official sources (case-law-sync.ts) other than SAOS.
  | "BAZA";

export type CaseLawSearchRequest = {
  source: CaseLawSearchSource;
  query: string;
  limit?: number;
  // SN only: the other fields of the sn.pl search form.
  sn?: Omit<SupremeCourtSearchFilters, "tresc" | "strona" | "rozmiar_strony">;
  // SAOS only: court type (SUPREME, COMMON, ...) and form (SENTENCE = wyrok, DECISION, RESOLUTION).
  saos?: { courtType?: string; judgmentType?: string };
  // BAZA only: the databases to search (CaseLawSource codes); all official ones when absent.
  bases?: string[];
  // The local database (BAZA and the local copies of SAOS/CBOSA/SN): dates, form, words to exclude, newest first.
  // offset: the next page (nextOffset of the previous result); tax: tax interpretations (EUREKA) about this tax only.
  local?: { from?: string; to?: string; kind?: string; exclude?: string[]; newest?: boolean; offset?: number; tax?: Tax };
};

export type CaseLawSearchCandidate = {
  source: CaseLawSearchSource;
  id: string;
  caseNumbers: string[];
  judgmentDate?: string;
  court?: string;
  courtType?: string;
  sourceUrl: string;
  // BAZA: the database the decision comes from (UODO, KIO, OSD, NIL, ...).
  database?: string;
  // Local database: ALL_WORDS = every word of the query is in the text; BY_MEANING = found by meaning only (an analogy).
  match?: "ALL_WORDS" | "BY_MEANING";
  // EUREKA: the tax and the applicant read from the interpretation's own text (null: not stated).
  tax?: Tax[];
  applicant?: Applicant | null;
  contentScope: "DISCOVERY";
};

export type CaseLawSearchResult = {
  source: CaseLawSearchSource;
  status:
    | "FOUND"
    | "NOT_FOUND"
    | "OUT_OF_SCOPE";
  query: string;
  candidates: CaseLawSearchCandidate[];
  total?: number;
  reason?: string;
  note?: string;
  // Local database: where the next page starts (pass it as local.offset); absent on the last page.
  nextOffset?: number;
  // BAZA: each base searched, with its documents held, its hits on this page and whether it is fully
  // downloaded (Leksio researchCoverage). A base not complete is no proof that a ruling does not exist.
  coverage?: BaseCoverage[];
  // A search across several live sources (SAOS asked: CBOSA, sn.pl, the common courts' portal, then
  // SAOS): what each answered, so a failed source is not taken as "nothing there".
  searched?: SourceSearched[];
  // BAZA with no bases named: the bases of the matter's domains (domain-sources.ts); widened = they had
  // nothing, so every base was searched.
  scope?: { domains: string[]; bases: string[]; widened: boolean };
};

export type SourceSearched = { source: string; status: "FOUND" | "NOT_FOUND" | "FAILED" | "NOT_ASKED"; hits: number; reason?: string };
export const SEARCHED_NOTE = "searched: what each source answered. FAILED means that source could not be asked (no hit there is no proof of absence): say so and repeat or check it directly; NOT_ASKED means an earlier source already answered.";

export type BaseCoverage = { base: string; held: number; hits: number; complete: boolean | null };
// Set by case-law-sync.ts (which imports this module): whether a base's full pass has ended.
let baseComplete: (database: CaseLawDatabase, base: string) => boolean | null = () => null;
export function setBaseCompleteness(probe: (database: CaseLawDatabase, base: string) => boolean | null): void {
  baseComplete = probe;
}
export const COVERAGE_NOTE = "coverage: bases searched; complete=false means the base is still being downloaded, so no hit there is no proof of absence: say so and check the official source.";
function coverageOf(database: CaseLawDatabase, bases: readonly string[], cards: readonly CaseLawCard[]): BaseCoverage[] {
  return bases.map((base) => {
    let complete: boolean | null = null;
    try {
      complete = baseComplete(database, base);
    } catch {
      complete = null;
    }
    return { base, held: database.count(base as CaseLawSource), hits: cards.filter((card) => card.source === base).length, complete };
  });
}

export const CASE_LAW_SEARCH_HOSTS = [
  "saos.org.pl",
  "www.saos.org.pl",
  "orzeczenia.nsa.gov.pl",
  "sn.pl",
  // source=BAZA reads the server's database; the court portal stands for its official sources.
  "orzeczenia.ms.gov.pl"
] as const;

/** The last ruling of SAOS's sets that are no longer fed (newer ones: sn.pl, ipo.trybunal.gov.pl, orzeczenia.uzp.gov.pl). */
const SAOS_SET_ENDS: Record<string, string> = { SUPREME: "2016-06-22", CONSTITUTIONAL_TRIBUNAL: "2015-12-09", NATIONAL_APPEAL_CHAMBER: "2018-09-06" };

const SAOS_ENDPOINT =
  "https://www.saos.org.pl/api/search/judgments";
const CBOSA_QUERY =
  "https://orzeczenia.nsa.gov.pl/cbo/query";
const CBOSA_SEARCH =
  "https://orzeczenia.nsa.gov.pl/cbo/search";
const CBOSA_SEARCH_GET =
  "https://orzeczenia.nsa.gov.pl/cbo/search";

const REQUEST_TIMEOUT_MS = 60_000;
// SAOS is the fallback source: it does not hold a turn for a minute (live test 2026-11-15: 60 s).
const SAOS_TIMEOUT_MS = 20_000;
const MAX_RESULTS = 10;
const CBOSA_PAGE_SIZE = 10;
const MAX_CBOSA_REDIRECTS = 3;
const MAX_CBOSA_TRANSPORT_ATTEMPTS = 3;

const USER_AGENT =
  "Lex-Machina/0.1 (+local legal research runtime)";
const CBOSA_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

function clampLimit(
  value: number | undefined
): number {
  if (
    value === undefined ||
    !Number.isFinite(value)
  ) {
    return 5;
  }
  return Math.max(
    1,
    Math.min(
      MAX_RESULTS,
      Math.trunc(value)
    )
  );
}

function object(
  value: unknown
): Record<string, unknown> | null {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value as Record<string, unknown>
    : null;
}

function array(
  value: unknown
): unknown[] {
  return Array.isArray(value)
    ? value
    : [];
}

function text(
  value: unknown
): string | undefined {
  return typeof value === "string" &&
    value.trim()
    ? value.trim()
    : undefined;
}

function decodeHtml(
  value: string
): string {
  return value
    .replace(/&nbsp;|&#160;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/<[^>]+>/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function saosCourt(
  item: Record<string, unknown>
): string | undefined {
  const division =
    object(item.division);
  const court =
    object(division?.court);
  const courtName =
    text(court?.name);
  if (courtName) {
    return courtName;
  }

  const chamber =
    object(array(item.chambers)[0]);
  return text(chamber?.name);
}

function saosCaseNumbers(
  item: Record<string, unknown>
): string[] {
  return array(item.courtCases)
    .map(object)
    .map((entry) =>
      text(entry?.caseNumber)
    )
    .filter(
      (value): value is string =>
        Boolean(value)
    );
}

function saosCandidate(
  raw: unknown
): CaseLawSearchCandidate | null {
  const item = object(raw);
  if (!item) return null;

  const idValue = item.id;
  const id =
    (
      typeof idValue === "number" ||
      typeof idValue === "string"
    )
      ? String(idValue)
      : "";

  if (!id) return null;

  const judgmentDate =
    text(item.judgmentDate);
  const courtType =
    text(item.courtType);
  const court =
    saosCourt(item);

  return {
    source: "SAOS",
    id,
    caseNumbers:
      saosCaseNumbers(item),
    ...(judgmentDate
      ? { judgmentDate }
      : {}),
    ...(court
      ? { court }
      : {}),
    ...(courtType
      ? { courtType }
      : {}),
    sourceUrl:
      `https://www.saos.org.pl/judgments/${encodeURIComponent(id)}`,
    contentScope:
      "DISCOVERY"
  };
}

function saosTotal(
  payload: Record<string, unknown>
): number | undefined {
  const info = object(payload.info);
  const value =
    info?.totalResults ??
    info?.total ??
    payload.totalResults ??
    payload.total;

  return typeof value === "number" &&
    Number.isFinite(value)
    ? value
    : undefined;
}

function cookiesFrom(
  response: Response
): string[] {
  const headers =
    response.headers as Headers & {
      getSetCookie?: () => string[];
    };

  const values =
    headers.getSetCookie?.() ??
    (
      response.headers.get(
        "set-cookie"
      )
        ? [
            response.headers.get(
              "set-cookie"
            )!
          ]
        : []
    );

  return values
    .map((value) =>
      value.split(";", 1)[0]?.trim()
    )
    .filter(
      (value): value is string =>
        Boolean(value)
    );
}

function mergeCookies(
  current: string[],
  incoming: string[]
): string[] {
  const byName =
    new Map<string, string>();

  for (const cookie of [
    ...current,
    ...incoming
  ]) {
    const name =
      cookie.split("=", 1)[0]?.trim();
    if (name) {
      byName.set(name, cookie);
    }
  }

  return [...byName.values()];
}

function sleep(
  milliseconds: number
): Promise<void> {
  return new Promise(
    (resolve) =>
      setTimeout(
        resolve,
        milliseconds
      )
  );
}

export async function fetchCbosa(
  fetcher: CaseLawSearchFetch,
  input: string,
  init: RequestInit,
  cookies: string[]
): Promise<{
  response: Response;
  cookies: string[];
}> {
  let url = input;
  let method =
    (init.method ?? "GET")
      .toUpperCase();
  let body = init.body;
  let jar = [...cookies];

  for (
    let redirect = 0;
    redirect <= MAX_CBOSA_REDIRECTS;
    redirect += 1
  ) {
    const {
      body: _initBody,
      ...initWithoutBody
    } = init;
    const requestInit:
      RequestInit = {
        ...initWithoutBody,
        method,
        redirect: "manual",
        headers: {
          "User-Agent":
            CBOSA_USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language":
            "pl-PL,pl;q=0.9,en;q=0.7",
          "Upgrade-Insecure-Requests":
            "1",
          ...(init.headers ?? {}),
          ...(jar.length
            ? {
                Cookie:
                  jar.join("; ")
              }
            : {})
        }
      };

    if (
      method !== "GET" &&
      method !== "HEAD" &&
      body !== undefined &&
      body !== null
    ) {
      requestInit.body = body;
    }

    let response:
      Response | undefined;
    let lastError:
      unknown;

    for (
      let attempt = 1;
      attempt <=
        MAX_CBOSA_TRANSPORT_ATTEMPTS;
      attempt += 1
    ) {
      try {
        response =
          await fetcher(
            url,
            {
              ...requestInit,
              signal:
                AbortSignal.timeout(
                  REQUEST_TIMEOUT_MS
                )
            }
          );
        // CBOSA answers 503 under load: one more attempt after a pause, like a transport error.
        if (response.status === 503 && attempt < MAX_CBOSA_TRANSPORT_ATTEMPTS) {
          await sleep(500 * 2 ** (attempt - 1));
          continue;
        }
        break;
      } catch (error) {
        lastError = error;
        if (
          attempt >=
          MAX_CBOSA_TRANSPORT_ATTEMPTS
        ) {
          throw lastError;
        }
        await sleep(
          500 *
          2 ** (attempt - 1)
        );
      }
    }

    if (!response) {
      throw lastError ??
        new Error(
          "CBOSA_TRANSPORT_FAILED"
        );
    }

    jar = mergeCookies(
      jar,
      cookiesFrom(response)
    );

    if (
      response.status >= 300 &&
      response.status < 400
    ) {
      const location =
        response.headers.get(
          "location"
        );
      if (!location) {
        throw new Error(
          "CBOSA_REDIRECT_WITHOUT_LOCATION"
        );
      }

      const next =
        new URL(location, url);
      if (
        next.protocol !== "https:" ||
        next.hostname.toLowerCase() !==
          "orzeczenia.nsa.gov.pl"
      ) {
        throw new Error(
          "CBOSA_REDIRECT_HOST_DENIED"
        );
      }

      url = next.toString();
      if (
        response.status === 303 ||
        (
          response.status === 302 &&
          method === "POST"
        )
      ) {
        method = "GET";
        body = undefined;
      }
      continue;
    }

    return {
      response,
      cookies: jar
    };
  }

  throw new Error(
    "CBOSA_REDIRECT_LIMIT_EXCEEDED"
  );
}

export function cbosaTotal(
  html: string
): number | undefined {
  const normalized =
    decodeHtml(html);
  const match =
    normalized.match(
      /Znaleziono\s+(\d+)\s+orzecze(?:ń|nia|nie)/iu
    );
  return match?.[1]
    ? Number(match[1])
    : undefined;
}

export function cbosaDocIds(
  html: string
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const regex =
    /href\s*=\s*["']\/doc\/([A-Z0-9]{10})\/?["']/giu;

  for (
    const match of html.matchAll(regex)
  ) {
    const id =
      match[1]?.toUpperCase();
    if (
      id &&
      !seen.has(id)
    ) {
      seen.add(id);
      ids.push(id);
    }
  }

  return ids;
}

export function cbosaCaseNumber(
  html: string
): string[] {
  const titleMatch =
    html.match(
      /<title\b[^>]*>([\s\S]*?)<\/title>/iu
    );
  const title =
    titleMatch?.[1]
      ? decodeHtml(titleMatch[1])
      : "";

  const match =
    title.match(
      /^(.+?)\s+-\s+(?:Wyrok|Postanowienie|Uchwała)\b/iu
    );

  return match?.[1]?.trim()
    ? [match[1].trim()]
    : [];
}

export function cbosaField(
  html: string,
  label: string
): string | undefined {
  const escaped =
    label.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );
  const pattern =
    new RegExp(
      `<td[^>]*class=["'][^"']*lista-label[^"']*["'][^>]*>\\s*${escaped}\\s*<\\/td>[\\s\\S]{0,500}?<td[^>]*class=["'][^"']*info-list-value[^"']*["'][^>]*>([\\s\\S]*?)<\\/td>`,
      "iu"
    );
  const value =
    html.match(pattern)?.[1];
  return value
    ? decodeHtml(value)
    : undefined;
}

function cbosaCandidate(
  id: string,
  html: string
): CaseLawSearchCandidate {
  const judgmentDate =
    cbosaField(
      html,
      "Data orzeczenia"
    );
  const court =
    cbosaField(
      html,
      "Sąd"
    );

  return {
    source: "CBOSA",
    id,
    caseNumbers:
      cbosaCaseNumber(html),
    ...(judgmentDate
      ? { judgmentDate }
      : {}),
    ...(court
      ? { court }
      : {}),
    courtType:
      "ADMINISTRATIVE",
    sourceUrl:
      `https://orzeczenia.nsa.gov.pl/doc/${id}`,
    contentScope:
      "DISCOVERY"
  };
}

export function caseLawSearchEntryUrl(
  source: CaseLawSearchSource
): string {
  if (source === "BAZA") return "https://orzeczenia.ms.gov.pl/";
  return source === "SAOS"
    ? SAOS_ENDPOINT
    : source === "SN"
      ? "https://sn.pl/index.php"
      : CBOSA_SEARCH;
}

// Which held sources answer a search addressed to a source: SAOS stands for the common courts,
// SN and TK, now read from the official bases the server downloaded.
const LOCAL_SOURCES: Record<CaseLawSearchSource, string[]> = {
  SAOS: ["SP", "SN", "TK", "KIO"],
  CBOSA: ["CBOSA"],
  SN: ["SN"],
  BAZA: ["SP", "CBOSA", "SN", "TK", "KIO", "UODO", "EUREKA", "WSD", "OSD", "NIL", "URE", "RPO", "SEJM", "KNF", "UKE", "RIO", "KRRIT", "RF", "UOKIK", "ZUS", "DZU", "PRAWMI"]
};

// SAOS court types → the local bases holding such courts' rulings.
const SAOS_COURT_BASES: Record<string, string[]> = {
  COMMON: ["SP"],
  SUPREME: ["SN"],
  CONSTITUTIONAL_TRIBUNAL: ["TK"],
  NATIONAL_APPEAL_CHAMBER: ["KIO"]
};

/** Hits from the local database of official rulings, or null when it holds none for the query. */
export function searchLocalDatabase(
  request: CaseLawSearchRequest,
  query: string,
  limit: number,
  database: CaseLawDatabase | null = sharedCaseLawDatabase(),
  byMeaning: readonly string[] = []
): CaseLawSearchResult | null {
  if (!database || query.length < 2) return null;
  if (request.sn && Object.values(request.sn).some((value) => value !== undefined && value !== "")) return null;
  // A SAOS court type narrows the local bases (user 2026-11-15: the local rulings first, SAOS only
  // when they have nothing); before, any filter skipped the local database and went to SAOS.
  const courtBases = request.source === "SAOS" && request.saos?.courtType ? SAOS_COURT_BASES[request.saos.courtType] : undefined;
  if (request.source === "SAOS" && request.saos?.courtType && !courtBases) return null;
  const official = courtBases ?? LOCAL_SOURCES[request.source];
  const asked = request.source === "BAZA" && request.bases?.length ? official.filter((base) => request.bases!.includes(base)) : official;
  const local = request.local ?? {};
  const filters = {
    sources: asked as CaseLawSource[],
    ...(local.from ? { from: local.from } : {}),
    ...(local.to ? { to: local.to } : {}),
    ...(local.kind ? { kind: local.kind } : {}),
    ...(local.exclude?.length ? { exclude: local.exclude } : {}),
    ...(local.newest ? { newest: true } : {})
  };
  const offset = Math.max(0, Math.floor(local.offset ?? 0));
  const window = limit * 3;
  const rows = byMeaning.length ? database.searchHybrid(query, window, byMeaning, { ...filters, offset }) : database.search(query, window, { ...filters, offset });
  // What a tax interpretation is about, from its text; with local.tax an explicit other tax drops it (unknown stays).
  const subjects = new Map<string, InterpretationSubject>();
  const eureka = rows.filter((card) => card.source === "EUREKA").map((card) => card.id);
  if (eureka.length) for (const [id, text] of database.texts(eureka)) subjects.set(id, interpretationSubject(text, rows.find((card) => card.id === id)?.summary ?? ""));
  const cards: CaseLawCard[] = [];
  let consumed = 0;
  for (const card of rows) {
    if (cards.length >= limit) break;
    consumed += 1;
    if (!asked.includes(card.source) || !card.url) continue;
    const subject = subjects.get(card.id);
    if (local.tax && subject && !taxMatches(subject, local.tax)) continue;
    cards.push(card);
  }
  const nextOffset = consumed < rows.length || rows.length === window ? offset + consumed : undefined;
  const coverage = request.source === "BAZA" ? coverageOf(database, asked, cards) : undefined;
  if (!cards.length) {
    // BAZA has no other place to look: its empty answer says which bases were searched and how complete they are.
    return request.source === "BAZA" && coverage ? { source: "BAZA", status: "NOT_FOUND", query, candidates: [], reason: "LOCAL_DATABASE_NO_HITS", coverage, note: COVERAGE_NOTE } : null;
  }
  return {
    source: request.source,
    status: "FOUND",
    query,
    candidates: cards.map((card) => ({
      source: request.source,
      id: card.id,
      caseNumbers: card.signatures,
      ...(card.date ? { judgmentDate: card.date } : {}),
      ...(card.court ? { court: card.court } : {}),
      ...(card.courtType ? { courtType: card.courtType } : {}),
      sourceUrl: card.url!,
      ...(request.source === "BAZA" ? { database: card.source } : {}),
      ...(card.match ? { match: card.match === "all_words" ? "ALL_WORDS" as const : "BY_MEANING" as const } : {}),
      ...(card.origin && card.origin !== SECONDARY_ORIGIN ? { origin: "COPY" as const } : {}),
      ...(secondaryCard(card) ? { origin: "SECONDARY" as const } : {}),
      ...(card.origin || card.source === "PRAWMI" ? officialCheck(card) : {}),
      ...(subjects.has(card.id) ? { tax: subjects.get(card.id)!.taxes, applicant: subjects.get(card.id)!.applicant } : {}),
      contentScope: "DISCOVERY" as const
    })),
    reason: "LOCAL_DATABASE",
    ...(nextOffset !== undefined ? { nextOffset } : {}),
    ...(coverage ? { coverage } : {}),
    ...(cards.some((card) => card.match === "by_meaning") || cards.some((card) => card.origin || card.source === "PRAWMI") || coverage?.some((item) => item.complete === false)
      ? { note: [cards.some((card) => card.match === "by_meaning") ? BY_MEANING_NOTE : "", cards.some((card) => card.origin && card.origin !== SECONDARY_ORIGIN) ? COPY_NOTE : "", cards.some(secondaryCard) ? SECONDARY_NOTE : "", coverage?.some((item) => item.complete === false) ? COVERAGE_NOTE : ""].filter(Boolean).join(" ") }
      : {})
  };
}

const secondaryCard = (card: { source: string; origin?: string }): boolean => card.source === "PRAWMI" || card.origin === SECONDARY_ORIGIN;

export const SECONDARY_NOTE = "origin SECONDARY: a ruling held from PrawMi, a licensed non-official base, because no official source the application reads holds it yet. " +
  "Its text may differ from the court's publication: confirm the signature, date and quoted passage in the official base named in verifyWith (officialSearch) before citing it; until then it stays unverified.";

/**
 * Where a ruling held from a copy or from PrawMi is confirmed: the official base of its court and
 * the tool that reads it. A copy's card is already the official address (cardUrl), PrawMi's is not.
 */
export function officialCheck(card: Pick<CaseLawCard, "signatures" | "source" | "origin">): { verifyWith?: string; officialSearch?: string } {
  for (const signature of card.signatures) {
    const where = signatureRedirect(signature);
    if (where) return { verifyWith: where.useInstead, officialSearch: where.officialSearch };
  }
  if (card.source === "EUREKA") return { verifyWith: "eureka_sprawdz_sygnature (Ministerstwo Finansów)", officialSearch: "https://eureka.mf.gov.pl" };
  return {};
}

export const BY_MEANING_NOTE = "match BY_MEANING: found by meaning only, the text lacks some words of the query. Treat it as an analogy to check, " +
  "not as a decision on the same issue: read its text before relying on it and do not carry its conclusion over without the same facts and provision.";

/** Search of the common courts' portal (the "sp" connector), set by the server; none in tests. */
export type CommonCourtsSearch = (query: string, limit: number) => Promise<CaseLawSearchResult | null>;
let commonCourtsSearch: CommonCourtsSearch | null = null;

export function configureCommonCourtsSearch(search: CommonCourtsSearch | null): void {
  commonCourtsSearch = search;
}

export function currentCommonCourtsSearch(): CommonCourtsSearch | null {
  return commonCourtsSearch;
}

/** The text of a common court's ruling from its portal ("sp" connector, sp_pobierz); none in tests. */
export type CommonCourtsReader = (urlOrId: string) => Promise<{ text: string; signature?: string; court?: string; date?: string } | null>;
let commonCourtsReader: CommonCourtsReader | null = null;

export function configureCommonCourtsReader(reader: CommonCourtsReader | null): void {
  commonCourtsReader = reader;
}

export function currentCommonCourtsReader(): CommonCourtsReader | null {
  return commonCourtsReader;
}

/** The "sp" connector's sp_szukaj reply as search candidates (the decision's own link only). */
export function commonCourtsCandidates(reply: unknown, query: string, limit: number): CaseLawSearchResult | null {
  const value = reply as { kandydaci?: unknown; result?: unknown; dokumenty?: unknown };
  const items = (Array.isArray(value?.kandydaci) ? value.kandydaci : Array.isArray(value?.dokumenty) ? value.dokumenty : value?.result ? [value.result] : []) as Array<Record<string, unknown>>;
  const candidates = items
    .filter((item) => typeof item.url_orzeczenia === "string" && typeof item.sygnatura === "string")
    .slice(0, limit)
    .map((item) => ({
      source: "SAOS" as const,
      id: String(item.docId ?? item.url_orzeczenia),
      caseNumbers: [String(item.sygnatura)],
      ...(typeof item.data === "string" ? { judgmentDate: item.data } : {}),
      ...(typeof item.sad === "string" ? { court: item.sad } : {}),
      courtType: "COMMON",
      sourceUrl: String(item.url_orzeczenia),
      contentScope: "DISCOVERY" as const
    }));
  return candidates.length ? { source: "SAOS", status: "FOUND", query, candidates, reason: "COMMON_COURTS_PORTAL" } : null;
}

/** What one source answered in a search across several sources. */
function sourceSearched(source: string, result: CaseLawSearchResult | null): SourceSearched {
  if (!result) return { source, status: "NOT_FOUND", hits: 0 };
  if (result.status === "FOUND") return { source, status: "FOUND", hits: result.candidates.length };
  if (result.status === "NOT_FOUND") return { source, status: "NOT_FOUND", hits: 0 };
  // OUT_OF_SCOPE with a transport or blocking reason: the source was not really searched.
  return { source, status: "FAILED", hits: 0, ...(result.reason ? { reason: result.reason } : {}) };
}

export class CaseLawSearchService {
  constructor(
    private readonly fetcher:
      CaseLawSearchFetch =
        globalThis.fetch.bind(
          globalThis
        )
  ) {}

  async search(
    request: CaseLawSearchRequest
  ): Promise<CaseLawSearchResult> {
    const query =
      request.query
        .normalize("NFKC")
        .replace(/\s+/gu, " ")
        .trim();
    const limit =
      clampLimit(request.limit);

    // The server's database of official rulings (case-law-sync.ts) is read before the source.
    const byMeaning = await semanticIds(query);
    // BAZA with no bases named: the bases of the matter's domains first (domain-sources.ts), all of
    // them when those have nothing.
    const scope = request.source === "BAZA" && !request.bases?.length ? currentSourceScope() : null;
    if (scope) {
      const scoped = searchLocalDatabase({ ...request, bases: scope.bases }, query, limit, sharedCaseLawDatabase(), byMeaning);
      if (scoped?.status === "FOUND") return { ...scoped, scope: { domains: scope.domains, bases: scope.bases, widened: false } };
    }
    const local = searchLocalDatabase(request, query, limit, sharedCaseLawDatabase(), byMeaning);
    if (local && scope) return { ...local, scope: { domains: scope.domains, bases: scope.bases, widened: true } };
    if (local) return local;
    if (request.source === "BAZA") {
      return { source: "BAZA", status: "NOT_FOUND", query, candidates: [], reason: sharedCaseLawDatabase() ? "LOCAL_DATABASE_NO_HITS" : "LOCAL_DATABASE_UNAVAILABLE" };
    }

    if (request.source === "SN") {
      return await this.searchSn(query, limit, request.sn ?? {});
    }

    if (
      query.length < 2 ||
      query.length > 500
    ) {
      return {
        source: request.source,
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "INVALID_SEARCH_QUERY"
      };
    }

    // SAOS is the fallback (an aggregator, lowest rank; user 2026-11-15: the local database, CBOSA,
    // only then SAOS). The official search goes first: sn.pl for the Supreme Court, CBOSA otherwise
    // (common courts have no official search the application can ask; their rulings are in the
    // local database from the courts' portal). SAOS only when the official one gives nothing or fails.
    if (request.source === "SAOS" && !request.saos?.judgmentType && query.length >= 2 && query.length <= 500) {
      const courtType = request.saos?.courtType;
      const found = (result: CaseLawSearchResult | null) => (result?.status === "FOUND" && result.candidates.length ? result : null);
      // Common courts: their own portal (the "sp" connector) before SAOS (user 2026-11-15).
      const portal = courtType === undefined || courtType === "COMMON" ? commonCourtsSearch : null;
      const searched: SourceSearched[] = [];
      // Each official source's answer is kept, a failure included (before, a failure read as "nothing").
      const ask = async (source: string, run: () => Promise<CaseLawSearchResult | null>): Promise<CaseLawSearchResult | null> => {
        try {
          const result = await run();
          searched.push(sourceSearched(source, result));
          return result;
        } catch (error) {
          searched.push({ source, status: "FAILED", hits: 0, reason: error instanceof Error ? error.message.slice(0, 80) : "SEARCH_FAILED" });
          return null;
        }
      };
      const [sn, cbosa, common] = await Promise.all([
        courtType === "SUPREME" ? ask("SN", () => this.searchSn(query, limit, {})) : null,
        courtType === undefined || courtType === "ADMINISTRATIVE" ? ask("CBOSA", () => this.searchCbosa(query, limit)) : null,
        portal ? ask("SP", () => portal(query, limit)) : null
      ]);
      const official = [found(common), found(sn), found(cbosa)].filter((result): result is CaseLawSearchResult => Boolean(result));
      if (official.length) {
        searched.push({ source: "SAOS", status: "NOT_ASKED", hits: 0 });
        return {
          ...official[0]!,
          candidates: official.flatMap((result) => result.candidates).slice(0, limit),
          reason: "OFFICIAL_BEFORE_SAOS",
          searched,
          ...(searched.some((item) => item.status === "FAILED") ? { note: [official[0]!.note, SEARCHED_NOTE].filter(Boolean).join(" ") } : {})
        };
      }
      const saos = await ask("SAOS", () => this.searchSaos(query, limit, request.saos ?? {}));
      if (!saos) return { source: "SAOS", status: "OUT_OF_SCOPE", query, candidates: [], reason: "SAOS_SEARCH_TRANSPORT_FAILED", searched, note: SEARCHED_NOTE };
      const failed = searched.some((item) => item.status === "FAILED");
      return { ...saos, searched, ...(failed ? { note: [saos.note, SEARCHED_NOTE].filter(Boolean).join(" ") } : {}) };
    }

    return request.source === "SAOS"
      ? await this.searchSaos(
          query,
          limit,
          request.saos ?? {}
        )
      : await this.searchCbosa(
          query,
          limit
        );
  }

  // sn.pl search form: text of the decision and its reasons plus the other
  // fields. Hits are checked against the asked signature, form and dates.
  private async searchSn(
    query: string,
    limit: number,
    filters: NonNullable<CaseLawSearchRequest["sn"]>
  ): Promise<CaseLawSearchResult> {
    const hasFilter = Object.values(filters).some((value) => typeof value === "string" && value.trim());
    if ((query.length < 2 && !hasFilter) || query.length > 500) {
      return { source: "SN", status: "OUT_OF_SCOPE", query, candidates: [], reason: "INVALID_SEARCH_QUERY" };
    }
    let hits;
    try {
      hits = await supremeCourtSearch(
        { ...(query.length >= 2 ? { tresc: query } : {}), ...filters, strona: 1, rozmiar_strony: Math.max(10, limit) },
        this.fetcher
      );
    } catch (error) {
      return {
        source: "SN",
        status: "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason: error instanceof Error && /^SN_/.test(error.message) ? error.message : "SN_SEARCH_TRANSPORT_FAILED"
      };
    }
    const same = (a: string, b: string) => a.replace(/[.\s]+/g, " ").trim().toUpperCase() === b.replace(/[.\s]+/g, " ").trim().toUpperCase();
    const matching = hits.filter(
      (hit) =>
        (!filters.sygnatura || same(hit.signature, filters.sygnatura)) &&
        (!filters.forma_orzeczenia || !hit.form || same(hit.form, filters.forma_orzeczenia)) &&
        (!filters.data_wydania_od || !hit.date || hit.date >= filters.data_wydania_od) &&
        (!filters.data_wydania_do || !hit.date || hit.date <= filters.data_wydania_do)
    );
    const candidates: CaseLawSearchCandidate[] = matching.slice(0, limit).map((hit) => ({
      source: "SN",
      id: hit.id,
      caseNumbers: [hit.signature],
      ...(hit.date ? { judgmentDate: hit.date } : {}),
      court: "Sąd Najwyższy",
      ...(hit.form ? { courtType: hit.form } : {}),
      sourceUrl: hit.cardUrl,
      contentScope: "DISCOVERY"
    }));
    return {
      source: "SN",
      status: candidates.length ? "FOUND" : "NOT_FOUND",
      query,
      candidates,
      total: matching.length,
      ...(hits.length > matching.length ? { reason: `REJECTED_${hits.length - matching.length}_NOT_MATCHING_FILTERS` } : {})
    };
  }

  private async searchSaos(
    query: string,
    limit: number,
    filters: NonNullable<CaseLawSearchRequest["saos"]> = {}
  ): Promise<CaseLawSearchResult> {
    const url =
      new URL(SAOS_ENDPOINT);
    url.searchParams.set(
      "all",
      query
    );
    if (filters.courtType) url.searchParams.set("courtType", filters.courtType);
    if (filters.judgmentType) url.searchParams.set("judgmentTypes", filters.judgmentType);
    // Newest first would put records with a date in the future first (I ACa 772/13: 3013-12-04,
    // jamarpl21/prawo-pl-eli saos api.md): no judgment is dated after today.
    url.searchParams.set("judgmentDateTo", new Date().toISOString().slice(0, 10));
    url.searchParams.set(
      "pageSize",
      String(
        Math.max(10, limit)
      )
    );
    url.searchParams.set(
      "pageNumber",
      "0"
    );
    url.searchParams.set(
      "sortingField",
      "JUDGMENT_DATE"
    );
    url.searchParams.set(
      "sortingDirection",
      "DESC"
    );

    let response: Response;
    try {
      response =
        await this.fetcher(
          url,
          {
            method: "GET",
            redirect: "error",
            signal:
              AbortSignal.timeout(
                SAOS_TIMEOUT_MS
              ),
            headers: {
              Accept:
                "application/json",
              "User-Agent":
                USER_AGENT
            }
          }
        );
    } catch {
      return {
        source: "SAOS",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "SAOS_TRANSPORT_FAILED"
      };
    }

    if (!response.ok) {
      return {
        source: "SAOS",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "SAOS_HTTP_" +
          response.status
      };
    }

    const contentType =
      response.headers
        .get(
          "content-type"
        )
        ?.toLowerCase() ??
      "";
    if (
      !contentType.includes(
        "application/json"
      )
    ) {
      return {
        source: "SAOS",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "SAOS_NON_JSON_RESPONSE"
      };
    }

    let payload: unknown;
    try {
      payload =
        await response.json();
    } catch {
      return {
        source: "SAOS",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "SAOS_JSON_DRIFT"
      };
    }

    const root =
      object(payload);
    if (!root) {
      return {
        source: "SAOS",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "SAOS_SCHEMA_DRIFT"
      };
    }

    const candidates =
      array(root.items)
        .map(saosCandidate)
        .filter(
          (
            item
          ): item is CaseLawSearchCandidate =>
            Boolean(item)
        )
        .slice(0, limit);

    const total =
      saosTotal(root);

    // SAOS's SN, TK and KIO sets are not fed after these dates (checked live 2026-08-23,
    // jamarpl21/prawo-pl-eli): no hit there is out of SAOS's range, not "no such ruling".
    const end = filters.courtType ? SAOS_SET_ENDS[filters.courtType] : undefined;
    return {
      source: "SAOS",
      status:
        candidates.length
          ? "FOUND"
          : end
            ? "OUT_OF_SCOPE"
            : "NOT_FOUND",
      query,
      candidates,
      ...(total !== undefined
        ? { total }
        : {}),
      ...(!candidates.length && end ? { reason: `SAOS_SET_ENDS_${end}` } : {})
    };
  }

  private async searchCbosa(
    query: string,
    limit: number
  ): Promise<CaseLawSearchResult> {
    const form =
      new URLSearchParams({
        wszystkieSlowa:
          query,
        wystepowanie:
          "gdziekolwiek",
        odmiana:
          "on",
        sygnatura:
          "",
        sad:
          "dowolny",
        rodzaj:
          "dowolny",
        symbole:
          "",
        odDaty:
          "",
        doDaty:
          "",
        sedziowie:
          "",
        funkcja:
          "",
        submit:
          "Szukaj"
      });

    let first:
      | {
          response:
            Response;
          cookies:
            string[];
        }
      | undefined;

    let warmupCookies:
      string[] = [];

    try {
      const warmup =
        await fetchCbosa(
          this.fetcher,
          CBOSA_QUERY,
          {
            method: "GET"
          },
          []
        );

      if (warmup.response.ok) {
        warmupCookies =
          warmup.cookies;
      }
    } catch {
      // Continue to the same-host search fallback below.
    }

    try {
      first =
        await fetchCbosa(
          this.fetcher,
          CBOSA_SEARCH,
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/x-www-form-urlencoded",
              Origin:
                "https://orzeczenia.nsa.gov.pl",
              Referer:
                CBOSA_QUERY
            },
            body:
              form.toString()
          },
          warmupCookies
        );
    } catch {
      try {
        const fallbackUrl =
          new URL(
            CBOSA_SEARCH_GET
          );
        for (
          const [key, value]
          of form.entries()
        ) {
          fallbackUrl
            .searchParams
            .set(
              key,
              value
            );
        }

        first =
          await fetchCbosa(
            this.fetcher,
            fallbackUrl.toString(),
            {
              method:
                "GET",
              headers: {
                Referer:
                  CBOSA_QUERY
              }
            },
            warmupCookies
          );
      } catch {
        return {
          source: "CBOSA",
          status:
            "OUT_OF_SCOPE",
          query,
          candidates: [],
          reason:
            "CBOSA_TRANSPORT_FAILED"
        };
      }
    }

    if (!first.response.ok) {
      return {
        source: "CBOSA",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "CBOSA_HTTP_" +
          first.response.status
      };
    }

    const firstHtml =
      await first.response.text();

    const total =
      cbosaTotal(firstHtml);
    if (total === undefined) {
      return {
        source: "CBOSA",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        reason:
          "CBOSA_RESULT_COUNT_DRIFT"
      };
    }

    // NSA/WSA (CBOSA) policy: no hits is OUT_OF_SCOPE, never evidence that
    // no judgment exists.
    if (total === 0) {
      return {
        source: "CBOSA",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        total: 0,
        reason:
          "CBOSA_NO_HITS"
      };
    }

    const ids: string[] = [];
    const seen =
      new Set<string>();
    const collect =
      (html: string) => {
        for (
          const id
          of cbosaDocIds(html)
        ) {
          if (!seen.has(id)) {
            seen.add(id);
            ids.push(id);
          }
        }
      };

    collect(firstHtml);

    const needed =
      Math.min(
        total,
        limit
      );
    let page = 2;

    while (
      ids.length < needed
    ) {
      if (
        page > 25 ||
        (
          page - 1
        ) * CBOSA_PAGE_SIZE >
          total + CBOSA_PAGE_SIZE
      ) {
        return {
          source:
            "CBOSA",
          status:
            "OUT_OF_SCOPE",
          query,
          candidates: [],
          total,
          reason:
            "CBOSA_PAGINATION_LIMIT"
        };
      }

      let next:
        | {
            response:
              Response;
            cookies:
              string[];
          }
        | undefined;
      try {
        next =
          await fetchCbosa(
            this.fetcher,
            `https://orzeczenia.nsa.gov.pl/cbo/find?p=${page}`,
            {
              method:
                "GET"
            },
            first.cookies
          );
      } catch {
        return {
          source:
            "CBOSA",
          status:
            "OUT_OF_SCOPE",
          query,
          candidates: [],
          total,
          reason:
            "CBOSA_PAGINATION_TRANSPORT_FAILED"
        };
      }

      if (!next.response.ok) {
        return {
          source:
            "CBOSA",
          status:
            "OUT_OF_SCOPE",
          query,
          candidates: [],
          total,
          reason:
            "CBOSA_PAGINATION_HTTP_" +
            next.response.status
        };
      }

      const html =
        await next.response.text();
      const before =
        ids.length;
      collect(html);
      if (
        ids.length === before
      ) {
        return {
          source:
            "CBOSA",
          status:
            "OUT_OF_SCOPE",
          query,
          candidates: [],
          total,
          reason:
            "CBOSA_PAGINATION_STALLED"
        };
      }
      page += 1;
    }

    if (!ids.length) {
      return {
        source: "CBOSA",
        status:
          "OUT_OF_SCOPE",
        query,
        candidates: [],
        total,
        reason:
          "CBOSA_RESULT_LINK_DRIFT"
      };
    }

    const candidates:
      CaseLawSearchCandidate[] = [];
    const skipped: string[] = [];

    for (
      const id
      of ids.slice(0, needed)
    ) {
      let document:
        | {
            response:
              Response;
            cookies:
              string[];
          }
        | undefined;
      try {
        document =
          await fetchCbosa(
            this.fetcher,
            `https://orzeczenia.nsa.gov.pl/doc/${id}`,
            {
              method:
                "GET"
            },
            first.cookies
          );
      } catch {
        // One document that cannot be read drops that document, not the whole search.
        skipped.push("CBOSA_DOCUMENT_TRANSPORT_FAILED");
        continue;
      }

      if (!document.response.ok) {
        skipped.push("CBOSA_DOCUMENT_HTTP_" + document.response.status);
        continue;
      }

      const html =
        await document.response.text();
      const caseNumbers =
        cbosaCaseNumber(html);
      if (!caseNumbers.length) {
        skipped.push("CBOSA_DOCUMENT_SCHEMA_DRIFT");
        continue;
      }

      candidates.push(
        cbosaCandidate(
          id,
          html
        )
      );
    }

    return {
      source: "CBOSA",
      status:
        candidates.length
          ? "FOUND"
          : "OUT_OF_SCOPE",
      query,
      candidates,
      total,
      ...(candidates.length
        ? {}
        : {
            reason:
              skipped[0] ?? "CBOSA_NO_HITS"
          })
    };
  }
}
