import { caretSuperscripts } from "./superscripts.js";
import { signatureKey } from "./signature-key.js";
import { detectLegalReferences } from "./finalization-gate.js";
import { canonicalInterpretationSignature, interpretationSignaturesInLine } from "./interpretation-verifier.js";
import { courtOfSignature } from "./court-of-signature.js";

// What the answer says a judgment is about must be in that judgment's text read in the
// turn. Version 0.1.27: a real signature (II SAB/Po 175/26, access to public information)
// was presented as a ruling on lawyers' AI hallucinations; the fetched CBOSA text never
// mentioned AI. Only signatures whose text a source tool returned are checked.

export type CaseGroundingFinding = {
  signature: string;
  // The user's topic words the answer gives this judgment, absent from its text.
  missing: string[];
};

// I KZP 3/24, III CZP 25/11, II SAB/Po 175/26, II SA/Wa 123/24, I OSK 12/24, XXV C 123/20.
// Common courts write the repertory in mixed case: II Ca 990/26, I ACa 12/25, IV Ka 3/26, III Ns 5/24.
const SIGNATURE =
  /(?<![\p{L}\d])[IVXL]{1,5}\s+[A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]{0,5}(?:\/[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]{0,2})?(?:-[A-Z]{1,3})?\s+\d{1,5}\/\d{2,4}(?!\d)/gu;

// Tool results arrive as JSON with the document nested as a string (escaped line breaks,
// quotes, sometimes \u escapes of a Python server, sometimes JSON inside JSON): the plain text.
export function readableSource(source: string): string {
  const strings: string[] = [];
  const collect = (value: unknown, depth: number): void => {
    if (typeof value === "string") {
      const nested = depth < 3 && /^\s*[[{]/u.test(value) ? tryParse(value) : undefined;
      if (nested !== undefined) collect(nested, depth + 1);
      else strings.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) collect(item, depth);
    } else if (value && typeof value === "object") {
      for (const item of Object.values(value)) collect(item, depth);
    } else if (typeof value === "number") {
      strings.push(String(value));
    }
  };
  const parsed = tryParse(source);
  if (parsed === undefined) {
    return source
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\[nrt]/g, "\n")
      .replace(/\\(["\\/])/g, "$1");
  }
  collect(parsed, 0);
  return strings.join("\n");
}

function tryParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function caseSignaturesIn(text: string): string[] {
  return [...text.matchAll(SIGNATURE)].map((match) => match[0].replace(/\s+/g, " "));
}

const fold = (value: string): string =>
  value.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLocaleLowerCase("pl");


// Words of the request, the court and the search itself, not of the topic.
const NON_TOPIC = [
  "znajd", "wyszu", "szuka", "poszu", "wyrok", "orzec", "uchwa", "posta", "sadu", "sadow", "sadzi", "najwy", "admin", "dotyc",
  "prosz", "prosi", "polsk", "inneg", "innym", "innyc", "takim", "razie", "wydan", "kogos", "ktory", "ktore", "ktora", "teraz",
  "wskaz", "podaj", "sygna", "spraw", "jakis", "jakie", "jakim", "takze", "rowni", "ponie", "wlasn", "trzeb", "chcia", "chcem",
  "mozes", "mozna", "robis", "dalej", "kontyn", "dobrz", "zgodn", "dotyk", "przyk", "bazie", "bazy", "portal", "inter", "stron",
  "ktos", "kiedy", "gdzie", "dlacz", "potwi", "zwery", "weryf", "rejon", "okreg", "apela", "najno", "aktua", "ostat",
  // The user's own case and task ("Porównaj odpowiedzi pozwanych… dowody… wspierają stanowisko
  // powoda", live CLI test 2026-12-17): words of the documents analysed, not of a ruling's topic.
  "pozwan", "powod", "odpowi", "dowod", "sprzec", "porown", "przepi", "wspier", "stanow", "analiz", "dokume", "zlozon",
  "przygo", "napisz", "pisma", "pismo", "klient", "uczest",
  // The user's own people ("cały spadek dostała moja siostra", live 2027-01-02): who is who in this case, not what a ruling decided.
  "siostr", "braci", "brata", "bratu", "bratem", "bratow", "szwagi", "ojcie", "ojcow", "ojczym", "matka", "matki", "matce", "macoch",
  "corka", "corki", "corce", "synow", "dzieci", "dzieck", "wnuk", "wnucz", "babci", "babka", "dziadk", "dziade", "ciotk", "kuzyn", "tescio", "tesci", "zieci",
  "sasiad", "partne", "narzec", "kolega", "koleza", "znajom"
];
const COURT_ACRONYMS = new Set(["SN", "NSA", "WSA", "TK", "SA", "SR", "SO", "TSUE", "ETPC", "ETPCZ", "KIO", "UODO", "KC", "KPC", "KK", "KPK", "KPA", "PPSA", "RP", "UE", "OK"]);
const NEGATION = /(?<![\p{L}])(?:nie|brak\p{L}*|żadn\p{L}*|zadn\p{L}*|bez)(?![\p{L}])/iu;

type Term = { stem: string; word: string; acronym: boolean; base?: string };

// "zwrocie" is "zwrot": the consonant changes before the ending, so the first six letters were in no text of the
// ruling (live tenancy case 2026-12-30: a false "nie ma pojęć … zwrocie").
const SOFTENED: Array<[RegExp, string]> = [[/szcze$/u, "szcz"], [/scie$/u, "st"], [/cie$/u, "t"], [/dzie$/u, "d"], [/dze$/u, "g"], [/rze$/u, "r"], [/le$/u, "l"], [/ce$/u, "k"]];
function baseStem(folded: string): string | undefined {
  const rule = SOFTENED.find(([ending]) => ending.test(folded));
  const base = rule && folded.replace(rule[0], rule[1]);
  return base && base.length >= 4 ? base.slice(0, 6) : undefined;
}

function topicTerms(topicText: string): Term[] {
  const terms = new Map<string, Term>();
  for (const match of topicText.matchAll(/[\p{L}]+/gu)) {
    const word = match[0];
    if (/^[A-ZĄĆĘŁŃÓŚŹŻ]{2,5}$/u.test(word) && !COURT_ACRONYMS.has(word)) {
      const stem = fold(word);
      if (!terms.has(stem)) terms.set(stem, { stem, word, acronym: true });
      continue;
    }
    const folded = fold(word);
    if (folded.length < 6) continue;
    const stem = folded.slice(0, 6);
    if (NON_TOPIC.some((prefix) => stem.startsWith(prefix))) continue;
    if (!terms.has(stem)) {
      const base = baseStem(folded);
      terms.set(stem, { stem, word: word.toLocaleLowerCase("pl"), acronym: false, ...(base ? { base } : {}) });
    }
  }
  return [...terms.values()];
}

function contains(foldedText: string, term: Term): boolean {
  return term.acronym
    ? new RegExp(`(?<![a-z0-9])${term.stem}(?![a-z0-9])`, "u").test(foldedText)
    : new RegExp(`(?<![a-z0-9])(?:${term.stem}${term.base ? `|${term.base}` : ""})`, "u").test(foldedText);
}

// The paragraph with the signature and the paragraphs after it, up to the next signature.
function claimWindow(paragraphs: string[], index: number): string {
  const parts = [paragraphs[index]!];
  for (let next = index + 1; next < paragraphs.length && parts.length < 3; next += 1) {
    if (new RegExp(SIGNATURE.source, "u").test(paragraphs[next]!)) break;
    parts.push(paragraphs[next]!);
  }
  return parts.join("\n");
}

/**
 * A paragraph that gives each of several rulings a line of its own: what it says of one is its line and the lines
 * below it, up to the next ruling ("Do zachowku regułę zastosował SO…" was given to the Supreme Court's resolution on
 * the line above, live 2027-01-02). Null where one line or one ruling makes the paragraph.
 */
function ownLines(paragraph: string, at: number, key: string): string | null {
  const lines = paragraph.split("\n");
  const names = lines.map((line) => [...line.matchAll(SIGNATURE)].map((match) => signatureKey(match[0])));
  const own = paragraph.slice(0, at).split("\n").length - 1;
  if (!names.some((found) => found.length && !found.includes(key))) return null;
  const next = names.findIndex((found, index) => index > own && found.length > 0);
  return next < 0 ? null : lines.slice(own, next).join("\n");
}

/**
 * The quote belongs to another ruling named beside it, and is in that ruling's text word for word: the nearest
 * signature before the quote, or the first one after it in the same sentence ("„…” (wyrok I CSK 748/12)").
 * Two rulings in one paragraph: the words of one were reported as missing from the other (live 2026-12-25).
 */
function quotedFromNeighbour(window: string, quote: string, key: string, sources: string[]): boolean {
  const at = window.indexOf(quote);
  if (at < 0) return false;
  const before = [...window.slice(0, at).matchAll(SIGNATURE)].at(-1);
  const after = [...(window.slice(at + quote.length).split(/(?<=\p{L}{4}[”"»)]?\.)(?<!sygn\.)\s/iu)[0] ?? "").matchAll(SIGNATURE)][0];
  return [before, after].some((match) => {
    const owner = match ? signatureKey(match[0]) : key;
    if (owner === key) return false;
    const text = sourceTextFor(owner, sources);
    return text !== null && squeeze(fold(text)).includes(squeeze(fold(quote)));
  });
}

/**
 * The parts of the answer headed by the provision itself ("**art. 238 KK**" with its elements and penalty below).
 * Judged by the first mention alone, a one-line summary was said to omit an element the answer states two
 * paragraphs further (live test 2026-12-22).
 */
function provisionSections(paragraphs: string[], claim: string, seen: string): string[] {
  const sections: string[] = [];
  paragraphs.forEach((paragraph, index) => {
    if (sections.length >= 2 || seen.includes(paragraph)) return;
    const heading = paragraph.trimStart().split("\n")[0]!;
    const head = comparableClaim(heading.replace(/(?:✅|⚠️?)?\s*\[[^\]]*\]/gu, " ").replace(/^[#>*\s\d.)-]*|\*/gu, ""));
    if (head !== claim && !head.startsWith(`${claim} `)) return;
    if ((head.match(/(?<!\p{L})art\s+\d/gu) ?? []).length !== 1) return;
    // A heading alone: its text is the next paragraph.
    sections.push((paragraph.includes("\n") ? paragraph : [paragraph, paragraphs[index + 1] ?? ""].join("\n")).slice(0, 2_500));
  });
  return sections;
}

const assertedSentences = (window: string): string =>
  window
    .split(/(?<=[.!?])\s+|\n+/u)
    .filter((sentence) => !NEGATION.test(sentence))
    .join(" ");

const squeeze = (value: string): string => value.replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Quotations of at least six words: „...”, "...", «...».
function quotesIn(window: string): string[] {
  return [...window.matchAll(/[„"«]([^„”"«»]{30,})[”"»]/gu)]
    .map((match) => match[1]!.trim())
    .filter((quote) => quote.split(/\s+/u).length >= 6);
}

// The document's text for one signature: a full document whole; a hit list only around it.
// In a hit list (an array of entries), the one entry that carries the signature: the other
// hits' subjects must not be read as this judgment's.
function hitListEntry(key: string, source: string): string | null {
  const parsed = tryParse(source);
  let found: string | null = null;
  const visit = (value: unknown): void => {
    if (found || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      if (value.length > 1) {
        for (const item of value) {
          if (item && typeof item === "object" && signatureKey(readableSource(JSON.stringify(item))).includes(key)) {
            found = readableSource(JSON.stringify(item));
            return;
          }
        }
      }
      for (const item of value) visit(item);
      return;
    }
    for (const item of Object.values(value)) visit(item);
  };
  visit(parsed);
  return found;
}

/**
 * What a tool's result holds for one judgment, without the application's own notes around it. A fetched page listed the
 * signatures it names ("leads"): read as a hit list, the page itself was dropped and the judge got the portal's address
 * and the check of the provisions' currency instead of the court's reasoning (live analysis 2026-12-29).
 */
function judgmentSources(key: string, raw: string[]): string[] {
  const pages: string[] = [];
  const others: string[] = [];
  const checks: string[] = [];
  for (const source of raw) {
    const value = tryParse(source) as { status?: unknown; referenceDate?: unknown; leads?: { signatures?: Array<{ signature?: unknown }> }; retrieval?: { text?: unknown } } | undefined;
    if (value?.status === "CHECKED" && value.referenceDate !== undefined) {
      checks.push(source);
      continue;
    }
    const text = value?.retrieval?.text;
    if (!Array.isArray(value?.leads?.signatures) || typeof text !== "string") {
      others.push(source);
      continue;
    }
    const own = value.leads.signatures[0]?.signature;
    if (typeof own === "string" && signatureKey(own) === key) pages.push(`${own}\n${text}`);
    else if (signatureKey(text).includes(key)) others.push(text);
  }
  if (pages.length) return pages;
  return others.length ? others : checks;
}

/**
 * Cellar writes "C‐307/25" with a typographic hyphen, and a reading by paragraphs names the CELEX number only: the
 * judgment read was not found under its signature, and the judge got its subject without the ruling (live analysis
 * 2026-12-30: a false warning about C-307/25).
 */
function namedEuCase(key: string, source: string): string {
  const eu = /^([CT])-?(\d{1,4})\/(\d{2})$/iu.exec(key);
  if (!eu) return source;
  const celex = new RegExp(`(?<!\\d)6(?:19|20)${eu[3]}${eu[1]}[A-Z]${eu[2]!.padStart(4, "0")}(?!\\d)`, "giu");
  return source.replace(/(?<=[CT])[\u2010-\u2013](?=\d)/gu, "-").replace(celex, (id) => `${id} (${eu[1]}-${eu[2]}/${eu[3]})`);
}

function sourceTextFor(key: string, raw: string[]): string | null {
  raw = judgmentSources(key, raw.map((source) => namedEuCase(key, source)));
  // The document itself, fetched in the turn, comes before its line on a hit list: the list
  // has only the title, the judge needs the reasoning.
  const whole = raw.filter((source) => !hitListEntry(key, source) && signatureKey(readableSource(source)).includes(key));
  const texts: string[] = [];
  for (const entry of whole.length ? [] : raw.map((source) => hitListEntry(key, source))) if (entry) texts.push(entry);
  if (texts.length) return texts.join("\n");
  raw = whole.length ? whole : raw;
  for (const source of raw.map(readableSource)) {
    const normalized = signatureKey(source);
    const at = normalized.indexOf(key);
    if (at < 0) continue;
    const others = new Set([...source.matchAll(SIGNATURE)].map((match) => signatureKey(match[0])));
    // A result naming many cases is cut around the signature; the document itself (its
    // signature in the heading) stays whole, though its reasoning cites other judgments.
    const itself = at < 800;
    texts.push(!itself && others.size >= 3 ? source.slice(Math.max(0, at - 1500), at + 3000) : source);
  }
  return texts.length ? texts.join("\n") : null;
}

// Other legal texts with a signature: TK (K 3/21, SK 12/20), KIO 1234/24, TSUE and General
// Court (C-123/22, T-45/21), UODO decisions (DKN.5130.123.2024, DKE.523.18.2021, ZSOŚS.440.58.2018,
// ZSPR.421.2.2019), ETPC applications (nr 12345/19), SN chambers without a Roman division
// (SNO 11/16 disciplinary, WZ 5/16 military, I DSI 3/24 is caught by SIGNATURE).
const OTHER_SIGNATURE =
  /(?<![\p{L}\d-])(?:(?:Kpt|Kp|SK|Pp|Ts|K|P|U|S)\s+\d{1,4}\/\d{2}|KIO\s+\d{1,5}\/\d{2}|[CT]-\d{1,4}\/\d{2}|(?:DKN|DKE|DKUE|DOL|DS|DIS|ZSOŚS|ZSZZS|ZSPR|ZSPU|ZKE|ZSZ|ZWAD)\.\d{3,4}\.\d{1,5}\.\d{4}|(?:SNO|SDI|SDU|WZ|WO|WK)\s+\d{1,4}\/\d{2}|(?<=(?:skarg[aięi]|application)\s+(?:nr|no\.?)\s*)\d{3,6}\/\d{2})(?![\d\p{L}])/gu;

const comparableClaim = (value: string): string =>
  caretSuperscripts(value).normalize("NFKC").toLocaleLowerCase("pl").replace(/[.,;:()[\]{}]/g, " ").replace(/\s+/g, " ").trim();

// Provisions verified in ELI in this turn: claim -> the wording read from the source.
function verifiedWordings(sources: string[]): Map<string, string> {
  const wordings = new Map<string, string>();
  for (const source of sources) {
    let value: unknown;
    try {
      value = JSON.parse(source);
    } catch {
      continue;
    }
    const record = value as { claim?: unknown; evidence?: unknown; status?: unknown };
    if (typeof record.claim === "string" && typeof record.evidence === "string" && record.evidence.trim()) {
      wordings.set(comparableClaim(record.claim), record.evidence);
    }
  }
  return wordings;
}

export type CitedDocument = {
  signature: string;
  kind: "case" | "interpretation" | "other" | "statute";
  // What the answer says about it: its paragraph and the ones after it.
  claim: string;
  // The text the source tools returned for it in this turn.
  text: string;
};

/** Judgments and tax interpretations the answer cites whose text a source returned in the turn. */
/**
 * A tool's status note ("OUT_OF_SCOPE SN_SEARCH_HTTP_403 SDI 9/12 SN_WERYFIKACJA_WYMAGANA") names the
 * signature but holds no text of the ruling: judging the answer against it produced "SDI 9/12 nie
 * dotyczy pytania … Tekst dokumentu: notatka systemowa" (live test 2026-11-15).
 */
/** The signature's own lookup failed: a status code stands next to it ("OUT_OF_SCOPE … SDI 9/12 SN_WERYFIKACJA_WYMAGANA"). */
export function failedLookupOf(text: string, signature: string): boolean {
  const at = text.indexOf(signature);
  if (at < 0) return false;
  const around = text.slice(Math.max(0, at - 200), at + signature.length + 200);
  return /\b(?:OUT_OF_SCOPE|NOT_FOUND|[A-Z]+_HTTP_\d{3}|[A-Z]+_WERYFIKACJA_WYMAGANA)\b/u.test(around);
}

export function carriesDocumentText(text: string): boolean {
  // Only a text with the application's status codes can be a bare note.
  if (!/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/u.test(text)) return true;
  const words = text
    .replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/gu, " ")
    .replace(/\b(?:OUT_OF_SCOPE|DISCOVERY_ONLY|FOUND|NOT_FOUND|AMBIGUOUS)\b/gu, " ")
    .match(/\p{L}{3,}/gu);
  return (words?.length ?? 0) >= 3;
}

const GATE_BLOCK = /^[\s>*#_-]*(?:CN|WYJ|REM)-GATE(?![\p{L}])/u;

/**
 * provisionOf: the claim of the record a cited provision rests on (the finalization gate's own match), null for none.
 * By the article's number alone "art. 46 PrAut" was judged against art. 46 § 1 KPC read in the same turn, and a true
 * statement got a warning (live run 2027-01-01).
 */
export function citedDocuments(answer: string, sources: string[], provisionOf?: (line: number, claim: string) => string | null | undefined): CitedDocument[] {
  const paragraphs = answer.split(/\n\s*\n/u);
  const cited = new Map<string, CitedDocument>();
  paragraphs.forEach((paragraph, index) => {
    const found: Array<{ signature: string; key: string; kind: CitedDocument["kind"] }> = [
      ...[...paragraph.matchAll(SIGNATURE)].map((match) => ({ signature: match[0].replace(/\s+/g, " "), key: signatureKey(match[0]), kind: "case" as const })),
      ...interpretationSignaturesInLine(paragraph).map((signature) => ({ signature, key: signature, kind: "interpretation" as const })),
      ...[...paragraph.matchAll(OTHER_SIGNATURE)].map((match) => ({ signature: match[0].replace(/\s+/g, " "), key: signatureKey(match[0]), kind: "other" as const }))
    ];
    for (const item of found) {
      if (cited.has(item.key)) continue;
      const text = item.kind === "interpretation" ? interpretationTextFor(item.key, sources) : sourceTextFor(item.key, sources);
      if (text && carriesDocumentText(text) && !failedLookupOf(text, item.signature)) cited.set(item.key, { signature: item.signature, kind: item.kind, claim: claimWindow(paragraphs, index), text });
    }
  });
  // Provisions: what the answer says about a verified article against its wording.
  const wordings = verifiedWordings(sources);
  if (wordings.size) {
    for (const reference of detectLegalReferences(answer)) {
      if (reference.kind !== "statute") continue;
      if (/^article/iu.test(reference.claim)) continue; // another country's act: nationalItems (statute-content-check.ts)
      const restsOn = provisionOf?.(reference.line, reference.claim);
      if (restsOn === null) continue;
      const claim = comparableClaim(restsOn ?? reference.claim);
      const wording = wordings.get(claim) ?? (restsOn ? undefined : [...wordings.entries()].find(([key]) => key.startsWith(`${claim} `))?.[1]);
      const key = `statute:${claim}`;
      if (!wording || cited.has(key)) continue;
      const about = statuteClaim(paragraphs, reference.lineText, comparableClaim(reference.claim));
      if (about === null) continue;
      cited.set(key, { signature: restsOn ?? reference.claim, kind: "statute", claim: about, text: wording });
    }
  }
  return [...cited.values()];
}

/**
 * What the answer says about a provision cited on this line, with the sections headed by it; null for a
 * technical gate block ("**WYJ-GATE** … nowelizacje po t.j. nie dotykają art. 231"), which describes the check,
 * not the provision: judged as a claim it brought a false warning (live pleading 2026-12-22).
 */
export function statuteClaim(paragraphs: string[], lineText: string, claim: string): string | null {
  const line = lineText.trim();
  const whole = paragraphs.findIndex((paragraph) => paragraph.includes(line));
  const index = whole >= 0 ? whole : paragraphs.findIndex((paragraph) => paragraph.includes(line.slice(0, 40)));
  if (index >= 0 && GATE_BLOCK.test(paragraphs[index]!)) return null;
  const first = index >= 0 ? claimWindow(paragraphs, index) : lineText;
  return [first, ...provisionSections(paragraphs, claim, first)].join("\n\n");
}

/** What the answer says about the provision cited on this line: its paragraph and the ones after it. */
export function claimAt(answer: string, line: number): string {
  const paragraphs = answer.split(/\n\s*\n/u);
  const lineText = (answer.split(/\r?\n/u)[line - 1] ?? "").trim();
  const index = paragraphs.findIndex((paragraph) => paragraph.includes(lineText));
  return index >= 0 ? claimWindow(paragraphs, index) : lineText;
}

function interpretationTextFor(signature: string, raw: string[]): string | null {
  // As for judgments: the interpretation itself before its line on a hit list, and from a
  // list only its own entry (another hit's subject is not this interpretation's).
  const key = signatureKey(signature);
  const whole = raw.filter((source) => !hitListEntry(key, source) && canonicalInterpretationSignature(readableSource(source)).includes(signature));
  if (whole.length) return whole.map(readableSource).join("\n");
  const entries = raw.map((source) => hitListEntry(key, source)).filter((entry): entry is string => Boolean(entry));
  if (entries.length) return entries.join("\n");
  const texts = raw.map(readableSource).filter((source) => canonicalInterpretationSignature(source).includes(signature));
  return texts.length ? texts.join("\n") : null;
}

// The court the answer names for a judgment against the court of its signature (II SA/Wa ...
// is a WSA, I OSK ... the NSA, I ACa ... a court of appeal). The judge leaves identification
// to the application; this is that check.
type CourtGroup = "SN" | "NSA" | "WSA" | "SA" | "TK" | "KIO";
const NSA_REPERTORIES = new Set(["OSK", "FSK", "GSK", "OZ", "FZ", "GZ", "OPS", "FPS", "GPS", "OW", "FW", "GW", "OPK", "FPK", "GPK"]);
const SN_GROUP = new Set(["CSK", "CSKP", "CZP", "CNP", "CNPP", "KK", "KZP", "KO", "KS", "KZ", "KA", "PK", "PSK", "PSKP", "PZP", "PZ", "UK", "USK", "UZP", "NSNZP", "NSNK", "NSNP", "NSK", "NO", "NZP", "NSP", "IZP", "SNO", "ZO", "CO"]);
function courtOfDocument(signature: string): CourtGroup | null {
  if (/^KIO\s/u.test(signature)) return "KIO";
  const match = /^(?:[IVXL]{1,5}\s+)?([A-ZĄĆĘŁŃÓŚŹŻ][A-Za-ząćęłńóśźż]{0,5})(\/[A-Z][a-z]{1,2})?\s+\d/u.exec(signature);
  if (!match) return null;
  const [, repertory, seat] = match as unknown as [string, string, string | undefined];
  if (seat) return "WSA";
  if (NSA_REPERTORIES.has(repertory)) return "NSA";
  if (SN_GROUP.has(repertory) || courtOfSignature(signature) === "SN") return "SN";
  if (/^A[A-Z][a-z]$/u.test(repertory)) return "SA";
  if (/^(?:K|SK|P|U|Kp|Kpt|Pp|Ts)$/u.test(repertory) && !/^[IVXL]/u.test(signature)) return "TK";
  return null;
}
const COURT_NAMES: Array<[CourtGroup, RegExp]> = [
  ["NSA", /(?<![\p{L}])(?:NSA|Naczeln\p{L}*\s+Sąd\p{L}*\s+Administracyjn\p{L}*)(?![\p{L}])/u],
  ["WSA", /(?<![\p{L}])(?:WSA|Wojewódzk\p{L}*\s+Sąd\p{L}*\s+Administracyjn\p{L}*)(?![\p{L}])/u],
  ["SN", /(?<![\p{L}])(?:SN|Sąd\p{L}*\s+Najwyższ\p{L}*)(?![\p{L}])/u],
  ["SA", /(?<![\p{L}])Sąd\p{L}*\s+Apelacyjn\p{L}*(?![\p{L}])/u],
  ["TK", /(?<![\p{L}])(?:TK|Trybunał\p{L}*\s+Konstytucyjn\p{L}*)(?![\p{L}])/u],
  ["KIO", /(?<![\p{L}])(?:KIO|Krajow\p{L}*\s+Izb\p{L}*\s+Odwoławcz\p{L}*)(?![\p{L}])/u]
];
// "to nie jest orzeczenie NSA", "nie NSA, lecz WSA": a named court that is denied.
const DENIED_COURT = /(?<![\p{L}])nie(?:\s+jest)?(?:\s+(?:to|orzeczenie|wyrok|uchwała|postanowienie))*\s+(?:\p{L}+\s+){0,2}$/iu;

export type CourtFinding = { signature: string; named: CourtGroup; actual: CourtGroup };

/** Other points of the same list say nothing of this one's ruling ("serwis TK nie odpowiedział" above "I CSK 198/08", live
 * 2026-12-29); the line that introduces the list does ("Trybunał Konstytucyjny:"). */
function withoutSiblingItems(before: string): string {
  const lines = before.split("\n");
  const item = /^\s*(?:[-*•]|\d+[.)])\s/u;
  if (!item.test(lines.at(-1)!)) return before;
  return lines.filter((line, index) => index === lines.length - 1 || (index > 0 && !item.test(line)) || (index === 0 && /:\s*\**\s*$/u.test(line))).join("\n");
}

export function courtAttributionFindings(answer: string): CourtFinding[] {
  const findings: CourtFinding[] = [];
  const paragraphs = answer.split(/\n\s*\n/u);
  paragraphs.forEach((paragraph, index) => {
    for (const match of paragraph.matchAll(SIGNATURE)) {
      const signature = match[0].replace(/\s+/g, " ");
      const actual = courtOfDocument(signature);
      if (!actual || findings.some((item) => item.signature === signature)) continue;
      // The sentence that carries the signature, where the court is named for it.
      const window = claimWindow(paragraphs, index);
      // From the previous signature (or 200 characters back) to the end of this clause.
      const at = window.indexOf(match[0]);
      const before = [...window.slice(0, at).matchAll(SIGNATURE)].at(-1);
      const start = Math.max(before ? before.index! + before[0].length : 0, at - 200);
      const tail = window.slice(at + match[0].length, at + match[0].length + 60);
      const sentence = withoutSiblingItems(window.slice(start, at + match[0].length)) + tail.split(/[;.\n]/u)[0];
      const named = COURT_NAMES.filter(([group, pattern]) => {
        const found = pattern.exec(sentence);
        return found && !DENIED_COURT.test(sentence.slice(0, found.index)) && group !== undefined;
      }).map(([group]) => group);
      if (!named.length || named.includes(actual)) continue;
      findings.push({ signature, named: named[0]!, actual });
    }
  });
  return findings;
}

const COURT_LABEL: Record<CourtGroup, string> = { SN: "Sąd Najwyższy", NSA: "Naczelny Sąd Administracyjny", WSA: "wojewódzki sąd administracyjny", SA: "sąd apelacyjny", TK: "Trybunał Konstytucyjny", KIO: "Krajowa Izba Odwoławcza" };

export function courtCorrectionPrompt(findings: CourtFinding[]): string {
  return [
    "KONTROLA SĄDU (aplikacja, według sygnatury):",
    ...findings.map((item) => `- sygn. ${item.signature} to orzeczenie: ${COURT_LABEL[item.actual]}, a odpowiedź przypisuje je: ${COURT_LABEL[item.named]}.`),
    "Popraw nazwę sądu; gdy pytanie dotyczyło innego sądu, napisz wprost, że to orzeczenie innego sądu niż pytany."
  ].join("\n");
}

export function courtWarning(findings: CourtFinding[]): string {
  return findings.map((item) => `⚠️ Kontrola aplikacji: sygn. ${item.signature} to orzeczenie — ${COURT_LABEL[item.actual]}, nie ${COURT_LABEL[item.named]}.`).join("\n");
}

/**
 * Every quotation of the line stands word for word in the text of a ruling the line names, read in this turn. The mark
 * the model copied for it may be wrong or cut by the application's own marks; the text decides (live 2026-12-30: four
 * true quotations of the Supreme Court shown as "brak potwierdzenia w tekście orzeczenia").
 */
export function verbatimRulingLine(line: string, sources: string[]): boolean {
  const plain = line.replace(/\s*(?:✅|⚠️|🟨|🔗)\s*\[[^\]\n]*\]/gu, "");
  const quotes = quotesIn(plain);
  const texts = [...plain.matchAll(SIGNATURE)].map((match) => sourceTextFor(signatureKey(match[0]), sources)).filter((text): text is string => Boolean(text)).map((text) => squeeze(fold(text)));
  return quotes.length > 0 && texts.length > 0 && quotes.every((quote) => texts.some((text) => text.includes(squeeze(fold(quote)))));
}

export function caseContentFindings(answer: string, sources: string[], topicText: string, caseFiles: string[] = []): CaseGroundingFinding[] {
  const terms = topicTerms(topicText);
  if (!terms.length || !sources.length) return [];
  const paragraphs = answer.split(/\n\s*\n/u);
  // The parties' own documents are quoted next to a ruling too (a report and an e-mail were taken for its words, live 2026-12-25).
  const own = squeeze(fold(caseFiles.join("\n")));
  const findings = new Map<string, CaseGroundingFinding>();
  paragraphs.forEach((paragraph, index) => {
    for (const match of paragraph.matchAll(SIGNATURE)) {
      const signature = match[0].replace(/\s+/g, " ");
      const key = signatureKey(signature);
      const text = sourceTextFor(key, sources);
      if (!text) continue;
      const window = fold(assertedSentences(ownLines(paragraph, match.index, key) ?? claimWindow(paragraphs, index)));
      const foldedText = fold(text);
      const missing = [
        ...terms.filter((term) => contains(window, term) && !contains(foldedText, term)).map((term) => term.word),
        // A thesis quoted as the judgment's own words must be in its text, word for word.
        ...quotesIn(claimWindow(paragraphs, index))
          .filter((quote) => !squeeze(foldedText).includes(squeeze(fold(quote))) && !own.includes(squeeze(fold(quote))) && !quotedFromNeighbour(claimWindow(paragraphs, index), quote, key, sources))
          .map((quote) => `cytat „${quote.length > 80 ? `${quote.slice(0, 77)}...` : quote}”`)
      ];
      if (!missing.length) continue;
      const current = findings.get(key);
      findings.set(key, { signature, missing: [...new Set([...(current?.missing ?? []), ...missing])] });
    }
  });
  return [...findings.values()];
}

export function caseContentCorrectionPrompt(findings: CaseGroundingFinding[]): string {
  return [
    "KONTROLA TREŚCI ORZECZEŃ (aplikacja): odpowiedź przypisuje orzeczeniom treść, której nie ma w tekście pobranym w tej turze ze źródła:",
    ...findings.map((finding) => `- sygn. ${finding.signature}: w pobranym tekście nie ma: ${finding.missing.join(", ")}`),
    "Popraw odpowiedź: każde orzeczenie opisuj wyłącznie tym, co jest w jego pobranym tekście (sąd, sygnatura, data, przedmiot sprawy). Orzeczenia, które nie dotyczą pytania, nie przedstawiaj jako trafienia.",
    "Gdy żadne pobrane orzeczenie nie spełnia kryteriów, napisz wprost, że nie znaleziono orzeczenia spełniającego te kryteria (brak trafień = OUT_OF_SCOPE, nie dowód braku orzeczenia), i wskaż, co sprawdzono.",
    "Podaj pełną poprawioną odpowiedź."
  ].join("\n");
}

export function caseContentWarning(findings: CaseGroundingFinding[]): string {
  return findings
    .map(
      (finding) =>
        `⚠️ Kontrola aplikacji: w tekście orzeczenia sygn. ${finding.signature} pobranym w tej turze nie ma pojęć, które odpowiedź mu przypisuje (${finding.missing.join(", ")}). Nie powołuj go jako orzeczenia w tej sprawie bez sprawdzenia treści w źródle.`
    )
    .join("\n");
}
