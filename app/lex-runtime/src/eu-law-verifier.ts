import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { claimedUnitState, superscriptsAsCaret } from "./legal-source-verifier.js";
import { provisionExcerpt } from "./provision-excerpt.js";
import type { VerificationRecord } from "./verification-ledger.js";

// EU law (regulations, directives) at its official source: the act by CELEX in Cellar, in force
// or not, its newest consolidated version applicable on the checked date, the cited article's
// Polish text from that version. Before, "art. 6 RODO" was DENIED (UNKNOWN_LEGAL_ACT) and the
// EUR-Lex connector gave metadata only, no article text (legal-cite-pl returns the article).

export type EuFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type EuAct = { celex: string; name: string };

const ALIASES: Array<[string, string, string[]]> = [
  ["32016R0679", "Rozporządzenie (UE) 2016/679 (RODO)", ["rodo", "gdpr", "ogólne rozporządzenie o ochronie danych"]],
  ["32022R2065", "Rozporządzenie (UE) 2022/2065 (DSA)", ["dsa", "akt o usługach cyfrowych"]],
  ["32022R1925", "Rozporządzenie (UE) 2022/1925 (DMA)", ["dma", "akt o rynkach cyfrowych"]],
  ["32024R1689", "Rozporządzenie (UE) 2024/1689 (AI Act)", ["ai act", "aia", "akt o sztucznej inteligencji"]],
  ["32022L2555", "Dyrektywa (UE) 2022/2555 (NIS2)", ["nis2", "nis 2"]],
  ["32022R0868", "Rozporządzenie (UE) 2022/868 (DGA)", ["dga", "akt w sprawie zarządzania danymi"]],
  ["32022R2554", "Rozporządzenie (UE) 2022/2554 (DORA)", ["dora"]],
  ["32023R2854", "Rozporządzenie (UE) 2023/2854 (Data Act)", ["data act", "akt w sprawie danych"]],
  ["32014R0910", "Rozporządzenie (UE) nr 910/2014 (eIDAS)", ["eidas"]],
  ["32008L0048", "Dyrektywa 2008/48/WE (kredyt konsumencki)", ["ccd"]],
  ["32023L2225", "Dyrektywa (UE) 2023/2225 (kredyt konsumencki)", ["ccd2", "ccd 2"]],
  ["31993L0013", "Dyrektywa 93/13/EWG (nieuczciwe warunki w umowach konsumenckich)", ["dyrektywa 93/13"]],
  ["32008R0593", "Rozporządzenie (WE) nr 593/2008 (Rzym I)", ["rzym i", "rome i"]],
  ["32007R0864", "Rozporządzenie (WE) nr 864/2007 (Rzym II)", ["rzym ii", "rome ii"]],
  ["32012R1215", "Rozporządzenie (UE) nr 1215/2012 (Bruksela I bis)", ["bruksela i bis", "brussels i bis"]]
];

// Abbreviations a lawyer writes without explaining them, as written (capital letters: "MAR" is no month and "REACH" no
// word). Each number read with its title in Cellar (2026-12-31). Left out: CSRD, whose provisions are cited in the
// directives it amends, and abbreviations two acts share (CRD).
const CODES: Array<[celex: string, name: string, written: string]> = [
  ["32017R0745", "Rozporządzenie (UE) 2017/745 (MDR)", "MDR"],
  ["32017R0746", "Rozporządzenie (UE) 2017/746 (IVDR)", "IVDR"],
  ["32024L1760", "Dyrektywa (UE) 2024/1760 (CSDDD)", "CSDDD|CS3D"],
  ["32013R0575", "Rozporządzenie (UE) nr 575/2013 (CRR)", "CRR"],
  ["32014L0065", "Dyrektywa 2014/65/UE (MiFID II)", "MiFID\\s?(?:II|2)"],
  ["32014R0600", "Rozporządzenie (UE) nr 600/2014 (MiFIR)", "MiFIR"],
  ["32014R0596", "Rozporządzenie (UE) nr 596/2014 (MAR)", "MAR"],
  ["32012R0648", "Rozporządzenie (UE) nr 648/2012 (EMIR)", "EMIR"],
  ["32015L2366", "Dyrektywa (UE) 2015/2366 (PSD2)", "PSD\\s?(?:2|II)"],
  ["32023R1114", "Rozporządzenie (UE) 2023/1114 (MiCA)", "MiCA|MICA"],
  ["32014L0059", "Dyrektywa 2014/59/UE (BRRD)", "BRRD"],
  ["32009L0065", "Dyrektywa 2009/65/WE (UCITS)", "UCITS"],
  ["32011L0061", "Dyrektywa 2011/61/UE (ZAFI)", "AIFMD|ZAFI"],
  ["32023R0988", "Rozporządzenie (UE) 2023/988 (GPSR)", "GPSR"],
  ["32019R1150", "Rozporządzenie (UE) 2019/1150 (P2B)", "P2B"],
  ["32019L0790", "Dyrektywa (UE) 2019/790 (DSM)", "DSM"],
  ["32005L0029", "Dyrektywa 2005/29/WE (UCPD)", "UCPD"],
  ["32006R1907", "Rozporządzenie (WE) nr 1907/2006 (REACH)", "REACH"],
  ["32008R1272", "Rozporządzenie (WE) nr 1272/2008 (CLP)", "CLP"],
  ["32023R0956", "Rozporządzenie (UE) 2023/956 (CBAM)", "CBAM"],
  ["32023R1115", "Rozporządzenie (UE) 2023/1115 (EUDR)", "EUDR"],
  ["32019R2088", "Rozporządzenie (UE) 2019/2088 (SFDR)", "SFDR"],
  ["32024R2847", "Rozporządzenie (UE) 2024/2847 (CRA)", "CRA"],
  ["32013R0952", "Rozporządzenie (UE) nr 952/2013 (UKC)", "UKC"]
];
const CODE_PATTERNS = CODES.map(([celex, name, written]) => ({ celex, name, pattern: new RegExp(`(?<![\\p{L}\\d])(?:${written})(?![\\p{L}\\d])`, "u") }));

// Treaties: their articles stand in Cellar under CELEX of their own (12016E107 is art. 107 TFUE), in the
// consolidated wording of a year. "art. 19 TUE" was UNKNOWN_LEGAL_ACT before (LawBenchmark run, 2026-12-31).
const TREATIES: Array<[letter: string, name: string, written: RegExp]> = [
  ["E", "Traktat o funkcjonowaniu Unii Europejskiej (TFUE)", /(?<![\p{L}\d])(?:tfue|tfeu|traktat\p{L}*\s+o\s+funkcjonowaniu\s+unii\s+europejskiej)(?![\p{L}\d]|-\d)/u],
  ["M", "Traktat o Unii Europejskiej (TUE)", /(?<![\p{L}\d])(?:tue|teu|traktat\p{L}*\s+o\s+unii\s+europejskiej)(?![\p{L}\d]|-\d)/u],
  ["P", "Karta praw podstawowych Unii Europejskiej (KPP)", /(?<![\p{L}\d])(?:kpp|kart\p{L}*\s+praw\s+podstawowych)(?![\p{L}\d]|-\d)/u]
];
/** The newest consolidated treaties published when this was written; Cellar is asked for a newer one. */
const TREATY_YEAR = "2016";
const TREATY = /^1(\d{4})([EMP])$/u;

const fold = (value: string) => value.toLocaleLowerCase("pl").replace(/\s+/gu, " ").trim();

/**
 * The EU act a reference names: an abbreviation (RODO, AI Act, DSA…), a CELEX number, or a
 * regulation/directive by its number ("rozporządzenie (UE) 2016/679", "dyrektywy 2008/48/WE",
 * "rozporządzenia (WE) nr 593/2008"). null for anything else (Polish acts stay with ELI).
 */
export function euAct(reference: string): EuAct | null {
  const text = fold(reference);
  const celex = /\b([0-9]\d{4}[RLD]\d{4})\b/iu.exec(reference)?.[1]?.toUpperCase();
  if (celex && celex.startsWith("3")) return { celex, name: ALIASES.find(([id]) => id === celex)?.[1] ?? `CELEX ${celex}` };
  // A treaty by its own CELEX ("12016E"): the plan names it so, and every article of the TFEU came back as an unknown act.
  const treatyId = /(?<![\p{L}\d])1\d{4}([EMP])(?:\d{3})?(?![\p{L}\d])/u.exec(reference)?.[1];
  if (treatyId) return { celex: `1${TREATY_YEAR}${treatyId}`, name: TREATIES.find(([letter]) => letter === treatyId)![1] };
  for (const [id, name, names] of ALIASES) {
    if (names.some((alias) => new RegExp(`(?<![\\p{L}\\d])${alias.replace(/[.*+?^$()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\d])`, "u").test(text))) return { celex: id, name };
  }
  const numbered = /(rozporządz\p{L}*|dyrektyw\p{L}*|decyzj\p{L}*)[^0-9]{0,80}?(?:\((?:ue|we|ewg|euratom)\)\s*)?(?:nr\s*)?(\d{2,4})\/(\d{1,4})(?:\/(?:ue|we|ewg))?/u.exec(text);
  if (!numbered) {
    const code = CODE_PATTERNS.find(({ pattern }) => pattern.test(reference));
    if (code) return { celex: code.celex, name: code.name };
    const treaty = TREATIES.find(([, , written]) => written.test(text));
    return treaty ? { celex: `1${TREATY_YEAR}${treaty[0]}`, name: treaty[1] } : null;
  }
  const type = numbered[1]!.startsWith("rozporządz") ? "R" : numbered[1]!.startsWith("dyrektyw") ? "L" : "D";
  const [first, second] = [numbered[2]!, numbered[3]!];
  // 2016/679 and 2008/48 (year first); nr 593/2008 and 1215/2012 (number first); 93/13 (two-digit year).
  // Two four-digit numbers: "2024/2853" has one that is no year yet, "2018/2001" two that could be. Number first is
  // written with "nr" ("nr 1907/2006"); the other way round the directive on product liability was looked for as
  // CELEX 32853L2024 and its articles stood unverified (own case set 2026-12-31).
  const aYear = (value: string) => value.length === 4 && Number(value) >= 1958 && Number(value) <= new Date().getFullYear() + 1;
  const yearFirst = aYear(first) && !(aYear(second) && /nr\s*$/u.test(text.slice(0, numbered.index + numbered[0].lastIndexOf(first))));
  const year = yearFirst ? Number(first) : second.length === 4 ? Number(second) : first.length === 2 ? 1900 + Number(first) : NaN;
  const number = yearFirst ? second : second.length === 4 ? first : second;
  if (!Number.isFinite(year) || year < 1958) return null;
  const id = `3${year}${type}${number.padStart(4, "0")}`;
  return { celex: id, name: ALIASES.find(([alias]) => alias === id)?.[1] ?? reference.trim().slice(0, 120) };
}

/** The act as an answer cites it: "RODO", "AI Act", "TFUE", "dyrektywy 2019/1937", "rozporządzenia nr 511/2014". */
export function euActCited(act: EuAct): string {
  const treaty = TREATY.exec(act.celex)?.[2] ?? /^1\d{4}([EMP])/u.exec(act.celex)?.[1];
  if (treaty) return ({ E: "TFUE", M: "TUE", P: "KPP" } as Record<string, string>)[treaty]!;
  const short = ALIASES.find(([id]) => id === act.celex)?.[1].match(/\((RODO|DSA|DMA|AI Act|NIS2|DGA|DORA|Data Act|eIDAS)\)$/u)?.[1]
    ?? CODES.find(([id]) => id === act.celex)?.[1].match(/\(([^)]+)\)$/u)?.[1];
  if (short) return short;
  const id = /^3(\d{4})([RLD])0*(\d+)$/u.exec(act.celex);
  if (!id) return act.name;
  const [, year, type, number] = id as unknown as [string, string, string, string];
  const shown = Number(year) < 1999 ? year.slice(2) : year;
  if (type === "R") return Number(year) >= 2015 ? `rozporządzenia ${year}/${number}` : `rozporządzenia nr ${number}/${shown}`;
  return `${type === "L" ? "dyrektywy" : "decyzji"} ${shown}/${number}`;
}

/** One act whatever its version: "02016R0679-20160504" and "32016R0679"; a treaty by its letter. */
export function euActKey(value: string): string | null {
  const act = /(?:^|CELEX:)[03](\d{4}[RLD]\d{4})/u.exec(value)?.[1];
  return act ?? /(?:^|CELEX:)1\d{4}([EMP])/u.exec(value)?.[1] ?? null;
}

const EU_NAME_START = /^(?:rozporządze\p{L}*|dyrektyw\p{L}*|decyzj\p{L}*|(?:RODO|GDPR|DSA|DMA|DGA|DORA|NIS\s?2|eIDAS|AIA|(?:AI|Data)\s+Act|MDR|IVDR|CSDDD|CS3D|CRR|MiFID\s?(?:II|2)|MiFIR|MAR|EMIR|PSD\s?(?:2|II)|MiCA|BRRD|UCITS|AIFMD|ZAFI|GPSR|P2B|DSM|UCPD|REACH|CLP|CBAM|EUDR|SFDR|CRA|UKC|TFUE|TUE|TFEU|TEU|KPP|Rzym\s+II?|Bruksela\s+I\s+bis)(?![\p{L}\d])|Kart\p{L}*\s+praw\s+podstawowych|Traktat\p{L}*\s+o\s+)/iu;
/** The EU act these words after an article begin with ("ust. 1 i 3 RODO", "lit. a dyrektywy 2019/1937 w zw. z RODO" is the directive). */
export function euActAfter(after: string): EuAct | null {
  const rest = after
    .replace(/^(?:\s*(?:,|i|oraz|lub|albo|ani|[–-])?\s*(?:(?:§|ust\.?|pkt|lit\.?|zd\.?|akapit|tiret)\s*)?(?:\d+[a-z]?|[a-z])(?![\p{L}\d/]))*/u, "")
    .replace(/^[\s*_„"(]+/u, "");
  if (!EU_NAME_START.test(rest)) return null;
  const numbered = /^(?:rozporządze|dyrektyw|decyzj)[^\d;]{0,120}?(?:nr\s*)?\d{2,4}\/\d{1,4}/iu.exec(rest)?.[0];
  return euAct(numbered ?? rest.split(/[,;)]|\s(?:w\s+zw|oraz|ani)(?!\p{L})/u)[0]!.slice(0, 60));
}

const SPARQL = "https://publications.europa.eu/webapi/rdf/sparql";
const CELLAR = "https://publications.europa.eu/resource/celex/";
const TIMEOUT_MS = 40_000;

type SparqlRows = Array<Record<string, { value: string }>>;

// Permanent local copies of what Cellar gave: a version's text is downloaded once, and the act's state (in force,
// versions, amendments) answers when Cellar does not, with the day it was checked. Set when the server starts.
let copyDir: string | null = null;
export function setEuLawCopyDir(dir: string | null): void {
  copyDir = dir;
}
const copyFile = (name: string): string => path.join(copyDir!, name);
export async function readCopy(name: string): Promise<string | null> {
  return copyDir ? fs.promises.readFile(copyFile(name), "utf8").catch(() => null) : null;
}
/** A copy that cannot be written (full disk) never stops the answer. */
export async function writeCopy(name: string, text: string): Promise<void> {
  if (!copyDir) return;
  const temporary = `${copyFile(name)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await fs.promises.mkdir(copyDir, { recursive: true });
    await fs.promises.writeFile(temporary, text, "utf8");
    await fs.promises.rename(temporary, copyFile(name));
  } catch {
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
  }
}

// The oldest saved state a verification had to rest on, by its fetcher (one wrapper for each verification).
const SAVED_STATE_USED = new WeakMap<EuFetch, string>();

// Articles of one act are verified side by side with the same questions about the act: asked once, kept ten minutes.
const ORIGINAL = new WeakMap<EuFetch, EuFetch>();
const ANSWERS = new WeakMap<EuFetch, Map<string, { at: number; rows: Promise<SparqlRows> }>>();
const ANSWER_KEPT_MS = 10 * 60_000;

function sharedAnswer(fetcher: EuFetch, query: string): Promise<SparqlRows> {
  const owner = ORIGINAL.get(fetcher) ?? fetcher;
  const held = ANSWERS.get(owner) ?? new Map<string, { at: number; rows: Promise<SparqlRows> }>();
  ANSWERS.set(owner, held);
  const hit = held.get(query);
  if (hit && Date.now() - hit.at < ANSWER_KEPT_MS) return hit.rows;
  const rows = askSparql(fetcher, query).catch(async (error: unknown) => {
    // A gateway error of a busy server passes: asked once more.
    if (!/CELLAR_SPARQL_HTTP_50[234]/u.test(String(error))) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return askSparql(fetcher, query);
  });
  const entry = { at: Date.now(), rows };
  held.set(query, entry);
  rows.catch(() => { if (held.get(query) === entry) held.delete(query); });
  return rows;
}

async function sparql(fetcher: EuFetch, query: string): Promise<SparqlRows> {
  const name = `stan-${createHash("sha256").update(query).digest("hex").slice(0, 32)}.json`;
  let rows: SparqlRows;
  try {
    rows = await sharedAnswer(fetcher, query);
  } catch (error) {
    let saved: { at: string; rows: SparqlRows } | null = null;
    try {
      saved = JSON.parse((await readCopy(name)) ?? "null");
    } catch {
      saved = null;
    }
    if (!saved || !Array.isArray(saved.rows) || typeof saved.at !== "string") throw error;
    const used = SAVED_STATE_USED.get(fetcher);
    if (!used || saved.at < used) SAVED_STATE_USED.set(fetcher, saved.at);
    return saved.rows;
  }
  await writeCopy(name, JSON.stringify({ at: new Date().toISOString(), rows }));
  return rows;
}

// Cellar leaves a question hanging at random: the same one took 0.5 s and 32 s within a minute (2027-01-01), and the
// check of later amendments to the GDPR was lost. Not answered in five seconds, it is asked once more beside the first.
const SECOND_ASK_MS = 5_000;
async function askSparql(fetcher: EuFetch, query: string): Promise<SparqlRows> {
  const first = askOnce(fetcher, query);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"SLOW">((resolve) => { timer = setTimeout(() => resolve("SLOW"), SECOND_ASK_MS); });
  const quick = await Promise.race([first, slow]).finally(() => clearTimeout(timer));
  if (quick !== "SLOW") return quick;
  return Promise.any([first, askOnce(fetcher, query)]).catch((error: unknown) => {
    throw error instanceof AggregateError ? error.errors[0] : error;
  });
}

async function askOnce(fetcher: EuFetch, query: string): Promise<SparqlRows> {
  const response = await fetcher(SPARQL, {
    method: "POST",
    headers: { Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ query }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!response.ok) throw new Error(`CELLAR_SPARQL_HTTP_${response.status}`);
  const data = (await response.json()) as { results?: { bindings?: Array<Record<string, { value: string }>> } };
  return data.results?.bindings ?? [];
}

export type EuActState = {
  inForce: boolean | null;
  /** The earliest date of entry into force; a later one is the start of application of a part. */
  entryIntoForce?: string | null;
  endOfValidity: string | null;
  title: string | null;
  // Consolidated versions by their date (02016R0679-20160504 -> 2016-05-04), oldest first.
  consolidated: Array<{ celex: string; date: string }>;
};

export async function euActState(fetcher: EuFetch, celex: string): Promise<EuActState | null> {
  if (!/^3\d{4}[RLD]\d{4}$/u.test(celex)) return null;
  const base = await sparql(
    fetcher,
    `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT (SAMPLE(?f) AS ?inforce) (MAX(STR(?e)) AS ?end) (MIN(STR(?s)) AS ?start) (SAMPLE(?t) AS ?title) WHERE {
  ?work cdm:resource_legal_id_celex "${celex}"^^xsd:string .
  OPTIONAL { ?work cdm:resource_legal_in-force ?f . }
  OPTIONAL { ?work cdm:resource_legal_date_end-of-validity ?e . }
  OPTIONAL { ?work cdm:resource_legal_date_entry-into-force ?s . }
  OPTIONAL { ?x cdm:expression_belongs_to_work ?work ;
    cdm:expression_uses_language <http://publications.europa.eu/resource/authority/language/POL> ;
    cdm:expression_title ?t . }
}`
  );
  const row = base[0];
  if (!row || (!row.inforce && !row.title && !row.end)) return null;
  // From the act to its consolidations: the prefix alone scanned every CELEX number, 504 after 10 s or no answer in 40 s,
  // and the GDPR stayed unverified in a finished contract (live run 2027-01-01); by the relation it takes about a second.
  const versions = await sparql(
    fetcher,
    `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT DISTINCT ?c WHERE {
  ?work cdm:resource_legal_id_celex "${celex}"^^xsd:string .
  ?w cdm:act_consolidated_consolidates_resource_legal|cdm:act_consolidated_based_on_resource_legal ?work ; cdm:resource_legal_id_celex ?c .
  FILTER(STRSTARTS(STR(?c), "0${celex.slice(1)}-"))
} LIMIT 200`
  );
  const consolidated = versions
    .map((item) => item.c?.value ?? "")
    .map((value) => /^(0\d{4}[RLD]\d{4})-(\d{4})(\d{2})(\d{2})$/u.exec(value))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ celex: match[0], date: `${match[2]}-${match[3]}-${match[4]}` }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // end-of-validity has several values: 9999-12-31 for an act without an end and beside it dates
  // a PART of the act lapses (32009R0470: 2022-01-27 = art. 30), so the latest one is the act's
  // (jamarpl21/prawo-pl-eli eurlex api.md); 1001-01-01 stands for an undetermined date.
  const end = row.end?.value && !row.end.value.startsWith("9999") && !row.end.value.startsWith("1001") ? row.end.value.slice(0, 10) : null;
  const inForce = row.inforce?.value === "true" || row.inforce?.value === "1" ? true : row.inforce?.value === "false" || row.inforce?.value === "0" ? false : null;
  // The later dates are those its parts start to apply from; 1001-01-01 stands for an undetermined one.
  const start = row.start?.value && !row.start.value.startsWith("1001") ? row.start.value.slice(0, 10) : null;
  return { inForce, entryIntoForce: start, endOfValidity: end, title: row.title?.value ?? null, consolidated };
}

export type EuRepeal = { celex: string; from: string | null };

/**
 * Acts repealing `celex` in so many words, with the earliest date of effect. Cellar keeps in-force = 1 and
 * the end 9999-12-31 long after a repeal (32008L0048, repealed from 2026-11-20 by 32023L2225, measured
 * 2026-12-25). Its dates are at times wrong (32005L0060: 2015 for 2017), so the repealing act decides.
 */
export async function euRepeals(fetcher: EuFetch, celex: string): Promise<EuRepeal[]> {
  if (!/^3\d{4}[RLD]\d{4}$/u.test(celex)) return [];
  const rows = await sparql(
    fetcher,
    `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX ann: <http://publications.europa.eu/ontology/annotation#>
SELECT ?cx (MIN(STR(?od)) AS ?from) WHERE {
  ?w cdm:resource_legal_id_celex "${celex}"^^xsd:string .
  ?a cdm:resource_legal_repeals_resource_legal ?w ; cdm:resource_legal_id_celex ?cx .
  OPTIONAL { ?x owl:annotatedSource ?a ; owl:annotatedTarget ?w ;
    owl:annotatedProperty cdm:resource_legal_repeals_resource_legal ; ann:start_of_validity ?od . }
} GROUP BY ?cx LIMIT 20`
  );
  return rows
    .map((row) => ({ celex: row.cx?.value ?? "", from: /^\d{4}-\d{2}-\d{2}/u.exec(row.from?.value ?? "")?.[0] ?? null }))
    .filter((item) => /^3\d{4}[A-Z]\d{4}$/u.test(item.celex));
}

export type EuAmendment = { celex: string; adopted: string | null; inForce: string | null };

/**
 * Acts amending `celex` adopted or entering into force after `after` (YYYY-MM-DD). A consolidated
 * version holds only the amendments in force on its date: CRR 02013R0575-20260626 does not hold
 * 32026R1221 (adopted 2026-06-04, in force 2027-01-01), measured 2026-12-03 (cyanheads/eur-lex-mcp-server
 * reads the same predicate, cdm:resource_legal_amends_resource_legal, in its natural direction).
 */
export async function euAmendmentsAfter(fetcher: EuFetch, celex: string, after: string): Promise<EuAmendment[]> {
  if (!/^3\d{4}[RLD]\d{4}$/u.test(celex) || !/^\d{4}-\d{2}-\d{2}$/u.test(after)) return [];
  const rows = await sparql(
    fetcher,
    `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?cx (STR(?d) AS ?adopted) (MAX(STR(?f)) AS ?inforce) WHERE {
  ?w cdm:resource_legal_id_celex "${celex}"^^xsd:string .
  ?a cdm:resource_legal_amends_resource_legal ?w ; cdm:resource_legal_id_celex ?cx ; cdm:work_date_document ?d .
  OPTIONAL { ?a cdm:resource_legal_date_entry-into-force ?f . }
} GROUP BY ?cx ?d HAVING (STR(?d) > "${after}" || MAX(STR(?f)) > "${after}") ORDER BY ?d LIMIT 50`
  );
  return rows
    .map((row) => ({ celex: row.cx?.value ?? "", adopted: row.adopted?.value?.slice(0, 10) || null, inForce: row.inforce?.value?.slice(0, 10) || null }))
    .filter((item) => /^3\d{4}[A-Z]\d{4}$/u.test(item.celex));
}

/** Whether an amending act's text names article `article` ("w art. 6 ust. 1", "art. 6 otrzymuje brzmienie"). */
export function amendmentNamesArticle(html: string, article: string): boolean {
  return namedAt(readable(html), article) !== null;
}

// "art. 6", "art. 4, 6 i 28", "art. 12–22": where the text names the article, alone, in a list or in a range.
const NAMED_ARTICLES = /(?<!\p{L})art\.\s*(\d+\p{L}*(?:\s*(?:,|–|-|(?<!\p{L})(?:i|oraz|lub|albo)(?!\p{L}))\s*\d+\p{L}*)*)/giu;
function namedAt(text: string, article: string): number | null {
  const wanted = article.toLowerCase();
  const number = Number.parseInt(wanted, 10);
  for (const match of text.matchAll(NAMED_ARTICLES)) {
    const list = match[1]!.toLowerCase();
    if ([...list.matchAll(/\d+\p{L}*/gu)].some((item) => item[0] === wanted)) return match.index;
    for (const range of list.matchAll(/(\d+)\p{L}*\s*[–-]\s*(\d+)/gu)) {
      if (number >= Number(range[1]) && number <= Number(range[2])) return match.index;
    }
  }
  return null;
}

function readable(html: string): string {
  return superscriptsAsCaret(html)
    .replace(/<script\b[\s\S]*?<\/script>/giu, " ")
    .replace(/<\s*(?:br\b[^>]*|\/?(?:p|div|li|tr|td|th|h[1-6]|table)\b[^>]*)>/giu, "\n")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;|&#160;/gu, " ")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .normalize("NFKC")
    .replace(/[ \t\f\v]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{2,}/gu, "\n")
    .trim();
}

// The article's element ("<div class=\"eli-subdivision\" id=\"art_6\">") up to its matching end.
// Older consolidated texts have no such element: the article runs from its title paragraph
// ("<p class=\"title-article-norm\">Artykuł 25</p>") to the next article's title or an annex.
const ARTICLE_TITLE = /<p\b[^>]*class="(?:title-article-norm|ti-art|oj-ti-art)"[^>]*>\s*Artykuł\s+(\d+[a-z]*)\s*<\/p>/giu;

function articleByTitle(html: string, article: string): string | null {
  const titles = [...html.matchAll(ARTICLE_TITLE)];
  const index = titles.findIndex((match) => match[1]!.toLowerCase() === article);
  if (index < 0) return null;
  const start = titles[index]!.index!;
  const next = titles[index + 1]?.index ?? html.length;
  const annex = html.slice(start, next).search(/<p\b[^>]*class="(?:title-annex-1|doc-ti|oj-doc-ti)"/u);
  return readable(html.slice(start, annex > 0 ? start + annex : next));
}

export function euArticle(html: string, article: string): string | null {
  const start = html.search(new RegExp(`<div\\b[^>]*\\bid="art_${article.replace(/[^\da-z]/giu, "")}"`, "u"));
  if (start < 0) return articleByTitle(html, article.toLowerCase());
  let depth = 0;
  const tags = /<\/?div\b[^>]*>/giu;
  tags.lastIndex = start;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return readable(html.slice(start, tag.index + tag[0].length));
  }
  return null;
}

// The act's rule on entry into force and application ("stosuje się od … z wyjątkiem …",
// AI Act art. 113): an article cited from such an act may apply only from a later date.
export function euApplicationRule(html: string): string | null {
  const subdivisions = [...html.matchAll(/<div\b[^>]*class="eli-subdivision"[^>]*\bid="art_(\d+[a-z]*)"/gu)].map((match) => match[1]!);
  const ids = subdivisions.length ? subdivisions : [...html.matchAll(ARTICLE_TITLE)].map((match) => match[1]!);
  for (const id of ids.slice(-3).reverse()) {
    const text = euArticle(html, id);
    if (text && /wejście w życie/iu.test(text) && /stosuje się od/iu.test(text) && /(?:z wyjątkiem|jednak|stosuje się od dnia \d)/iu.test(text)) {
      return text.slice(0, 2_000);
    }
  }
  return null;
}

// A version's text does not change (a new consolidation is a new CELEX): kept on disk for good and, for the
// session, in memory, a few acts at a time (the AI Act alone is ~1 MB and takes tens of seconds to fetch).
const TEXTS = new Map<string, Promise<string>>();

function actText(fetcher: EuFetch, version: string): Promise<string> {
  const hit = TEXTS.get(version);
  if (hit) return hit;
  const text = (async () => {
    const name = `${version.replace(/[^\dA-Z()-]/giu, "_")}.html`;
    const saved = await readCopy(name);
    if (saved) return saved;
    // CELLAR answers 303 with "Location: http://..." even to https: each hop is raised to HTTPS.
    // Older acts (31995L0046) have only an "html" manifestation: xhtml alone gives 404.
    let url = `${CELLAR}${version}`;
    let response!: Response;
    for (let hop = 0; hop < 6; hop += 1) {
      response = await fetcher(url.replace(/^http:\/\//u, "https://"), {
        headers: { Accept: "application/xhtml+xml, text/html;q=0.9", "Accept-Language": "pol" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS * 2)
      });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) break;
      url = new URL(location, url).toString();
    }
    if (!response.ok) throw new Error(`CELLAR_TEXT_HTTP_${response.status}`);
    const body = await response.text();
    // A page without an article heading (an outage notice sent with 200) is no text of an act.
    if (/Artykuł/iu.test(body)) await writeCopy(name, body);
    return body;
  })();
  TEXTS.set(version, text);
  text.catch(() => TEXTS.delete(version));
  while (TEXTS.size > 6) TEXTS.delete(TEXTS.keys().next().value!);
  return text;
}

const EVIDENCE_LIMIT = 12_000;
/**
 * The header and the article, cut to the limit around the cited unit: art. 3 AI Act (68 definitions) ended
 * at pkt 44, so a right definition from pkt 60 was called unconfirmed (LawBenchmark run, 2026-12-31).
 */
function evidenceOf(header: string, article: string, claim: string): string {
  const caret = superscriptsAsCaret(claim).replace(/\bust\.?\s*(\d)/gu, "ust. $1");
  return `${header}\n${provisionExcerpt(article, claim, caret, Math.max(2_000, EVIDENCE_LIMIT - header.length - 1))}`;
}

const isMissingText = (error: unknown): boolean => error instanceof Error && error.message === "CELLAR_TEXT_HTTP_404";

/**
 * The newest version Cellar holds a text of. A consolidated version may be listed without its text
 * (02016L0943-20160615: 404, the act as published: 200): an earlier version or the published act is read,
 * and the amendments after THAT version are checked as always.
 */
async function newestReadableVersion(fetcher: EuFetch, versions: string[]): Promise<{ version: string; html: string; withoutText: string[] }> {
  const withoutText: string[] = [];
  for (const version of versions) {
    try {
      return { version, html: await actText(fetcher, version), withoutText };
    } catch (error) {
      if (!isMissingText(error) || version === versions.at(-1)) throw error;
      withoutText.push(version);
    }
  }
  throw new Error("CELLAR_TEXT_HTTP_404");
}

/** The cited article of a founding treaty or the Charter, from the newest consolidated wording. */
async function verifyTreatyArticle(
  args: { fetcher: EuFetch; claim: string; act: EuAct; toolCallId: string; now: string },
  article: string | null
): Promise<EuVerification> {
  const [, , letter] = TREATY.exec(args.act.celex)!;
  let year = TREATY_YEAR;
  let newerChecked = true;
  // Named one by one: a pattern over all CELEX numbers times out in Cellar.
  const until = Math.max(Number(args.now.slice(0, 4)), Number(TREATY_YEAR));
  const years = Array.from({ length: until - Number(TREATY_YEAR) + 1 }, (_, index) => String(Number(TREATY_YEAR) + index));
  try {
    const rows = await sparql(
      args.fetcher,
      `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT DISTINCT ?c WHERE { VALUES ?c { ${years.map((item) => `"1${item}${letter}/TXT"^^xsd:string`).join(" ")} } ?w cdm:resource_legal_id_celex ?c . }`
    );
    const newest = rows.map((row) => /^1(\d{4})[EMP]\/TXT$/u.exec(row.c?.value ?? "")?.[1]).filter((value): value is string => Boolean(value)).sort().at(-1);
    if (newest && newest > year) year = newest;
    if (!newest) newerChecked = false;
  } catch {
    newerChecked = false;
  }
  const number = /^(\d+)([a-z]*)$/u.exec(article ?? "");
  const version = number ? `1${year}${letter}${number[1]!.padStart(3, "0")}${number[2]!.toUpperCase()}` : `1${year}${letter}/TXT`;
  const record = (status: "VERIFIED" | "UNVERIFIED", evidence: string): EuVerification => ({
    record: {
      claim: args.claim,
      kind: "statute",
      status,
      evidence,
      sourceUrl: `https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:${version}`,
      sourceTier: "R1",
      fetchedAt: args.now,
      toolCallId: args.toolCallId,
      verificationMethod: "web_fetch",
      sourceFormat: "TEXT"
    },
    act: args.act,
    version,
    applicationRule: null,
    laterVersions: [],
    amendmentsAfter: []
  });
  if (!number) return record("UNVERIFIED", "Powołanie nie wskazuje artykułu.");
  let html: string;
  try {
    html = await actText(args.fetcher, version);
  } catch (error) {
    if (!isMissingText(error)) throw error;
    return record("UNVERIFIED", `${args.act.name}, wersja skonsolidowana ${year}: Cellar nie ma artykułu ${article}.`);
  }
  // The page holds this one article: from its heading, without the journal's running head.
  const page = readable(html);
  const heading = new RegExp(`Artykuł\\s+${article}(?![\\p{L}\\d])`, "iu").exec(page);
  if (!heading) return record("UNVERIFIED", `W tekście ${version} nie ma artykułu ${article}.`);
  const text = page.slice(heading.index);
  if (claimedUnitState(args.claim.replace(/\bust\.?\s*(\d)/u, "ust. $1"), text, [], true).state === "MISSING") {
    return record("UNVERIFIED", `Artykuł ${article} nie ma powołanej jednostki.\n${text.slice(0, 600)}`);
  }
  const header = `[${args.act.name}, wersja skonsolidowana ${year} (${version}, EUR-Lex/Cellar); tekst skonsolidowany ma charakter dokumentacyjny.]` +
    (newerChecked ? "" : "\n[Nie sprawdzono, czy jest nowsza wersja skonsolidowana (Cellar nie odpowiedział).]");
  return record("VERIFIED", evidenceOf(header, text, args.claim));
}

export type EuVerification = {
  record: VerificationRecord;
  act: EuAct;
  version: string;
  applicationRule: string | null;
  laterVersions: string[];
  // Amendments after the version read: in force by today (named article checked) and pending ones.
  amendmentsAfter: EuAmendment[] | null;
};

/** The cited article of an EU act, verified at Cellar/EUR-Lex on `today`. */
export async function verifyEuArticle(args: {
  fetcher: EuFetch;
  claim: string;
  act: EuAct;
  toolCallId: string;
  today: string;
  now: string;
}): Promise<EuVerification> {
  // The record names its act: "art. 5" of the AI Act, asked for with act=AI Act, stood for art. 5 RODO of the same
  // answer, and one read of a directive made RODO's article "unverified" (cases of 2026-12-31).
  if (!euAct(args.claim)) args = { ...args, claim: `${args.claim.trim()} ${euActCited(args.act)}` };
  const article = /\bart(?:ykuł\p{L}*|\.)?\s*(\d+[a-z]*)/iu.exec(superscriptsAsCaret(args.claim))?.[1]?.toLowerCase() ?? null;
  const fetcher: EuFetch = (input, init) => args.fetcher(input, init);
  ORIGINAL.set(fetcher, args.fetcher);
  if (TREATY.test(args.act.celex)) return verifyTreatyArticle(args, article);
  const state = await euActState(fetcher, args.act.celex);
  const applicable = (state?.consolidated ?? []).filter((version) => version.date <= args.today);
  let version = applicable.at(-1)?.celex ?? args.act.celex;
  const laterVersions = (state?.consolidated ?? []).filter((item) => item.date > args.today).map((item) => item.celex);
  const sourceUrl = () => `https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:${version}`;
  const base = {
    claim: args.claim,
    kind: "statute" as const,
    get sourceUrl() {
      return sourceUrl();
    },
    sourceTier: "R1" as const,
    fetchedAt: args.now,
    toolCallId: args.toolCallId,
    verificationMethod: "web_fetch" as const,
    sourceFormat: "TEXT" as const
  };
  let amendmentsAfter: EuAmendment[] | null = [];
  const unverified = (evidence: string): EuVerification => ({
    record: { ...base, status: "UNVERIFIED", evidence },
    act: args.act,
    version,
    applicationRule: null,
    laterVersions,
    amendmentsAfter
  });
  if (!state) return unverified(`Cellar nie zna aktu CELEX ${args.act.celex}.`);
  if (state.inForce === false) return unverified(`Akt nie obowiązuje${state.endOfValidity ? ` (koniec obowiązywania ${state.endOfValidity})` : ""}: nie powołuj go jako prawa obowiązującego.`);
  if (!article) return unverified("Powołanie nie wskazuje artykułu.");
  // A consolidated version later than the date of the repeal shows the act alive and the repeal partial (31987R2658).
  const newest = state.consolidated.at(-1)?.date ?? "";
  let repeals: EuRepeal[] | null = null;
  try {
    repeals = (await euRepeals(fetcher, args.act.celex)).filter((item) => !item.from || newest <= item.from);
  } catch {
    repeals = null;
  }
  const repealLabel = (items: EuRepeal[]) => items.map((item) => `${item.celex}${item.from ? ` od ${item.from}` : ""}`).join(", ");
  const repealed = (repeals ?? []).filter((item) => !item.from || item.from <= args.today);
  const repealAhead = (repeals ?? []).filter((item) => item.from && item.from > args.today);
  const read = await newestReadableVersion(args.fetcher, [...applicable.map((item) => item.celex).reverse().slice(0, 3), args.act.celex]);
  const { html, withoutText } = read;
  version = read.version;
  const text = euArticle(html, article);
  if (!text) return unverified(`W tekście ${version} nie ma artykułu ${article}.`);
  if (repealed.length) {
    return unverified(`Akt ${args.act.celex} został uchylony przez ${repealLabel(repealed)}, choć EUR-Lex oznacza go jeszcze jako obowiązujący. ` +
      "Datę, zakres i przepisy przejściowe ustal z artykułu o uchyleniu w tym akcie; stary akt powołaj tylko wtedy, gdy nadal stosuje się do tej sprawy.\n" +
      `[Tekst ${version}:]\n${text.slice(0, 4_000)}`);
  }
  const unit = claimedUnitState(args.claim.replace(/\bust\.?\s*(\d)/u, "ust. $1"), text, [], true);
  if (/^\s*Artykuł\s+\S+\s*\(?(?:uchylony|skreślony)/iu.test(text)) return unverified(`Artykuł ${article} jest uchylony.\n${text.slice(0, 400)}`);
  if (unit.state === "MISSING") return unverified(`Artykuł ${article} nie ma powołanej jednostki.\n${text.slice(0, 600)}`);
  // Amendments the version read does not hold: one in force by today that names the article makes the
  // wording unverified (the consolidated text is behind); one not yet in force is reported.
  const versionDate = /-(\d{4})(\d{2})(\d{2})$/u.exec(version);
  const after = versionDate ? `${versionDate[1]}-${versionDate[2]}-${versionDate[3]}` : "0001-01-01";
  try {
    amendmentsAfter = await euAmendmentsAfter(fetcher, args.act.celex, after);
  } catch {
    amendmentsAfter = null;
  }
  const effective = (item: EuAmendment) => item.inForce ?? item.adopted ?? "";
  const inForceNow = (amendmentsAfter ?? []).filter((item) => effective(item) > after && effective(item) <= args.today);
  const pending = (amendmentsAfter ?? []).filter((item) => effective(item) > args.today);
  const label = (item: EuAmendment) => `${item.celex}${item.inForce ? ` (w życie ${item.inForce})` : ""}`;
  const untouched: EuAmendment[] = [];
  for (const item of inForceNow.slice(0, 5)) {
    let names = true;
    try {
      names = amendmentNamesArticle(await actText(args.fetcher, item.celex), article);
    } catch {
      names = true;
    }
    if (names) {
      return unverified(`Po wersji ${version} wszedł w życie akt zmieniający ${label(item)}, który wymienia art. ${article}; ` +
        `wersja skonsolidowana go nie obejmuje. Brzmienie art. ${article} na dzień ${args.today} ustal z tego aktu.`);
    }
    untouched.push(item);
  }
  if (inForceNow.length > 5) {
    return unverified(`Po wersji ${version} weszło w życie ${inForceNow.length} aktów zmieniających (${inForceNow.map(label).join(", ")}); ` +
      "wersja skonsolidowana ich nie obejmuje, a nie wszystkie sprawdzono.");
  }
  // A change not in force yet is read as well: "the wording may change" stood at every article of an act with one
  // change ahead, and the reader was left to find out which articles it names (live contract 2027-01-01).
  const ahead = { named: [] as string[], other: [] as string[], unread: [] as string[] };
  for (const [index, item] of pending.entries()) {
    try {
      if (index >= 5) throw new Error("NOT_READ");
      const amending = readable(await actText(args.fetcher, item.celex));
      const at = namedAt(amending, article);
      if (at === null) ahead.other.push(label(item));
      else ahead.named.push(`${label(item)}: „${amending.slice(Math.max(0, at - 100), at + 700).replace(/\s+/gu, " ").trim()}…”`);
    } catch {
      ahead.unread.push(label(item));
    }
  }
  const startsLater = state.entryIntoForce && state.entryIntoForce > args.today ? state.entryIntoForce : null;
  const savedState = SAVED_STATE_USED.get(fetcher);
  const notes = [
    withoutText.length ? `[Cellar nie ma tekstu wersji ${withoutText.join(", ")}; podano ${version}. Zmiany po tej wersji sprawdzono, sprostowań nie.]` : "",
    savedState ? `[Cellar teraz nie odpowiada: obowiązywanie i zmiany aktu sprawdzono ostatnio ${savedState.slice(0, 10)}; podaj tę datę w odpowiedzi.]` : "",
    untouched.length ? `[Zmiany po wersji ${version} w mocy: ${untouched.map(label).join(", ")}; ich tekst nie wymienia art. ${article}.]` : "",
    startsLater ? `[Akt wchodzi w życie dopiero ${startsLater}: dziś jeszcze nie obowiązuje. Podaj tę datę i nie przedstawiaj go jako prawa obowiązującego.]` : "",
    ahead.named.length ? `[Zmiany wchodzące w życie później, których tekst wymienia art. ${article}; sprawdź, czy dotyczą tego aktu, i podaj datę: ${ahead.named.join("; ")}]` : "",
    ahead.other.length ? `[Zmiany wchodzące w życie później: ${ahead.other.join(", ")}; ich tekst nie wymienia art. ${article}.]` : "",
    ahead.unread.length ? `[Zmiany wchodzące w życie później: ${ahead.unread.join(", ")}; brzmienie art. ${article} może się zmienić (tekstu zmiany nie odczytano).]` : "",
    repealAhead.length ? `[Akt zostanie uchylony: ${repealLabel(repealAhead)}.]` : "",
    repeals === null ? "[Nie sprawdzono, czy akt uchylono (Cellar nie odpowiedział).]" : "",
    amendmentsAfter === null ? `[Nie sprawdzono zmian po wersji ${version} (Cellar nie odpowiedział); wersja skonsolidowana może nie obejmować najnowszych zmian.]` : ""
  ].filter(Boolean).join("\n");
  const header = (version.startsWith("0")
    ? `[Wersja skonsolidowana ${version} (EUR-Lex/Cellar); tekst skonsolidowany ma charakter dokumentacyjny, wiążący jest tekst w Dz.U. UE.]`
    : `[Tekst ogłoszony ${version} (EUR-Lex/Cellar); ${withoutText.length ? "wersja skonsolidowana bez tekstu w Cellar" : "brak wersji skonsolidowanej na ten dzień"}.]`) + (notes ? `\n${notes}` : "");
  // The act in force, its consolidated versions, repeals and later amendments were asked about just now (or on the day
  // of the saved state): that is the check of its currency. Left out, every answer with a confirmed article of the GDPR
  // was shown as "weryfikacja nie jest kompletna", and a finished contract had no file (live run 2027-01-01).
  const currency = repeals !== null && amendmentsAfter !== null
    ? { temporalMode: "CURRENT" as const, temporalFreshnessStatus: "CURRENT" as const, freshnessCheckedAt: savedState ?? args.now }
    : {};
  return {
    record: { ...base, ...currency, status: "VERIFIED", evidence: evidenceOf(header, text, args.claim) },
    act: args.act,
    version,
    applicationRule: euApplicationRule(html),
    laterVersions,
    amendmentsAfter
  };
}
