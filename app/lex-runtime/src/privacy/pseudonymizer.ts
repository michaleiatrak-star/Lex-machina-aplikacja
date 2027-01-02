import { surnameMentions } from "./surname-propagation.js";
import { anotherGivenName, samePerson } from "./person-identity.js";
import { degradedRecognizers } from "./gazetteer-ner.js";
import { detectNameHandles, detectPeselNames, mayBePersonName, peselNameKind } from "./pesel-names.js";
import { detectSpacedNames } from "./spaced-names.js";
import { detectStreetAddresses } from "./street-addresses.js";
import { detectForeignAddresses } from "./foreign-addresses.js";
import { detectFirmNames, isKindOfFirm, wholeFirmName, type FirmSpan } from "./firm-names.js";
import { genericWords, belowLegalForm, personPart } from "./generic-words.js";
import { joinLines, originalRange, spansAcrossLines } from "./line-joins.js";
import { detectRwandanData } from "./rwandan-persons.js";
import { detectIdentifiers } from "./identifiers.js";
import { findNameApproximately } from "./fuzzy-names.js";
import type { RegistryFormsProvider } from "./registry-enrichment.js";
import {
  PERSON_CASES,
  type PersonCase,
  type PersonEntity,
  type PersonMorphology
} from "./person-morphology.js";

export type PiiKind =
  | "PESEL"
  | "NIP"
  | "REGON"
  | "IBAN"
  | "EMAIL"
  | "PHONE"
  | "PERSON"
  | "ADDRESS"
  | "ID_CARD"
  | "PASSPORT"
  | "KRS"
  | "LAND_REGISTRY"
  | "BIRTH_DATE"
  | "VEHICLE_PLATE"
  | "VIN"
  | "POLICY_NUMBER"
  | "BAR_NUMBER"
  | "PAYMENT_CARD"
  // An IP or MAC address, GPS coordinates, an API key, token or password (Poufnik detects them too).
  | "NETWORK_ID"
  | "GEO_POSITION"
  | "SECRET"
  // Token label of a firm only ([PII:FIRM:0001]); its entries keep the kind PERSON.
  | "FIRM"
  | "CUSTOM";

export type PiiSpan = {
  start: number;
  end: number;
  kind: PiiKind;
  value: string;
  confidence?: number;
  source?: "AUTO" | "USER";
  label?: string;
  // A person match a local model should confirm from its sentence.
  ambiguous?: boolean;
  // The local model read it as no person (its answer, e.g. "słowo pospolite"). Still masked:
  // the user unmasks it with one click.
  aiNotPerson?: string;
  // A loose match the user should confirm (a register's masked or OCR-distorted name).
  uncertain?: string;
};

export type PrivacyDirectiveAction =
  | "PSEUDONYMIZE"
  | "KEEP"
  | "LABEL";

export type ManualPrivacyDirective = {
  start: number;
  end: number;
  action: PrivacyDirectiveAction;
  // "FIRM": the user's mark of a firm name - a PERSON token with the firm's identity
  // (declined as a name, its legal form left in the text), as found firms get.
  kind?: PiiKind | "FIRM";
  label?: string;
};

export interface NamedEntityRecognizer {
  recognize(text: string): Promise<PiiSpan[]>;
}

export type PseudonymizationFinding = {
  token: string;
  kind: PiiKind;
  // A firm's name: from a public register (VAT white list, KRS, CEIDG) or from the text
  // (legal form, business prefix, the user's "Firma" mark).
  firm?: "REGISTRY" | "TEXT";
  start: number;
  end: number;
  source: "AUTO" | "USER";
  label?: string;
  // A known person's surname where the word may also be a common noun (sentence start,
  // capitals): masked, for the user to confirm (surname-propagation.ts).
  uncertain?: string;
};

export type PrivacyAnnotation = {
  start: number;
  end: number;
  label: string;
};

export type PseudonymizationVaultToken = {
  token: string;
  kind: PiiKind;
  value: string;
  createdAt: string;
  // PERSON: canonical identity and the inflected forms used on restore.
  entity?: PersonEntity;
};

/** [PII:PERSON:0001] or, with the grammatical case a model asked for, [PII:PERSON:0001|INS]. */
export const PII_TOKEN_WITH_CASE =
  /\[PII:([A-Z_]+):(\d{4})(?:\\?\|([A-Z]{2,4}))?\]/g;

function isShouting(text: string): boolean {
  return text === text.toLocaleUpperCase("pl") && /\p{L}{2}/u.test(text);
}

function titleCase(text: string): string {
  return text
    .toLocaleLowerCase("pl")
    .replace(/(^|[\s\-'’])(\p{L})/gu, (_match, lead: string, letter: string) => lead + letter.toLocaleUpperCase("pl"));
}

/**
 * A name read from an all-caps heading ("JAN KOWALSKI") is restored in normal
 * spelling inside sentences; abbreviations of addresses (ul., al.) stay lower.
 */
function calmEntity(entity: PersonEntity): PersonEntity {
  if (!isShouting(entity.canonical)) return entity;
  const calm = (text: string) =>
    titleCase(text).replace(/\b(Ul|Al|Pl|Os|Ulica|Ulicy|Ulicę|Ulicą|Ulico|Aleja|Alei|Aleję|Aleją|Alejo|Plac|Placu|Placem|Osiedle|Osiedla|Osiedlu|Osiedlem)\b/gu, (word) =>
      word.toLocaleLowerCase("pl")
    );
  return {
    ...entity,
    canonical: calm(entity.canonical),
    forms: Object.fromEntries(
      Object.entries(entity.forms).map(([key, form]) => [key, { ...form, text: calm(form.text) }])
    ) as PersonEntity["forms"]
  };
}

// Persons and addresses with a paradigm: one token per canonical entity.
const ENTITY_KINDS = new Set<PiiKind>(["PERSON", "ADDRESS"]);
// Numbers that identify a person or a firm wherever they appear (no context word needed).
const IDENTIFIER_KINDS = new Set<PiiKind>(["PESEL", "NIP", "REGON", "KRS", "IBAN", "ID_CARD", "PASSPORT", "VIN", "POLICY_NUMBER", "PAYMENT_CARD", "EMAIL", "PHONE", "BAR_NUMBER", "LAND_REGISTRY", "NETWORK_ID", "GEO_POSITION", "SECRET"]);

// The role before a name tells a foreign name's gender, which the morphology can only guess
// ("Powódka Juneyoung Park" is a woman: her name is not declined; 2026-12-15 test).
// Only roles that stand in apposition to the same person ("Powódka Juneyoung Park"); kinship and
// "pełnomocnik" take the genitive of another person ("żona Jana Kowalskiego"), so they say nothing.
const FEMININE_ROLE = new Set(["powódka", "pozwana", "pani", "wnioskodawczyni", "uczestniczka", "oskarżona", "pokrzywdzona", "obwiniona",
  "skazana", "podejrzana", "świadkini", "skarżąca", "odwołująca"]);
const MASCULINE_ROLE = new Set(["powód", "pozwany", "pan", "oskarżony", "pokrzywdzony", "obwiniony", "skazany", "podejrzany", "skarżący", "odwołujący"]);

// "opiekowała się mną żona Bronisława", "jego córka Czesława": after a pronoun the kinship word already has its person, so
// the name is the relative's own. Without one it may be another person's genitive ("żona Bronisława" = Bronisław's wife).
// The wife came out as "Świadek Bronisław" in the list of evidence (live claim 2027-01-01).
const FEMININE_KIN = new Set(["żona", "matka", "mama", "córka", "siostra", "babcia", "wnuczka", "teściowa", "synowa", "bratowa", "narzeczona", "partnerka", "ciotka", "macocha"]);
const MASCULINE_KIN = new Set(["mąż", "ojciec", "tata", "syn", "brat", "dziadek", "wnuk", "teść", "zięć", "szwagier", "narzeczony", "partner", "wujek", "ojczym"]);
const KIN_OWNER = new Set(["mój", "moja", "nasz", "nasza", "twój", "twoja", "wasz", "wasza", "swój", "swoja", "jego", "jej", "ich", "mną", "mnie", "mi", "nim", "nią", "nami", "nam", "nas", "nimi", "mu", "im"]);

/** "f" or "m1" when every role word before the name and past-tense verb after it agree, else undefined. */
// Words that say where a person comes from or lives (privacy/person_country.py reads the country).
const ORIGIN_CUE = /(?:obywatel|narodowości|pochodz|zamieszka|zameldowan|mieszka|urodzon|\bur\.|\bzam\.|przyby|wyjecha|cudzoziem)/iu;

/** The text after the first mentions of a person that names their origin or residence, or undefined. */
export function originContext(text: string, surface: string): string | undefined {
  const windows: string[] = [];
  for (let at = text.indexOf(surface); at >= 0 && windows.length < 3; at = text.indexOf(surface, at + surface.length)) {
    const window = text.slice(at + surface.length, at + surface.length + 120);
    if (ORIGIN_CUE.test(window)) windows.push(window);
  }
  return windows.length ? windows.join(" | ") : undefined;
}

/** The word straight before `at` (letters, then white space), not reaching before `from`. */
function wordBefore(text: string, at: number, from: number): { word: string; start: number; gap: number } {
  let gap = at;
  while (gap > from && /\s/u.test(text[gap - 1]!)) gap -= 1;
  let start = gap;
  if (gap < at) {
    while (start > from) {
      const step = start - from >= 2 && /[\uDC00-\uDFFF]/.test(text[start - 1]!) && /[\uD800-\uDBFF]/.test(text[start - 2]!) ? 2 : 1;
      if (!/^\p{L}$/u.test(text.slice(start - step, start))) break;
      start -= step;
    }
  }
  return { word: text.slice(start, gap), start, gap };
}

const VERB_AFTER = /\s+(?:się\s+|nie\s+)?(\p{Ll}{3,})(?![\p{L}])/uy;
const LETTER_AT = /\p{L}/uy;

export function roleGender(text: string, surface: string): "f" | "m1" | undefined {
  const found = new Set<"f" | "m1">();
  if (!surface) return undefined;
  // Looked up by the name itself, not by a pattern tried at every letter of the text: a long
  // document was read twice per person, seconds in which nothing else was answered.
  let roleFrom = 0;
  let verbFrom = 0;
  for (let at = text.indexOf(surface); at >= 0; at = text.indexOf(surface, at + 1)) {
    const end = at + surface.length;
    if (at >= roleFrom) {
      const before = wordBefore(text, at, roleFrom);
      LETTER_AT.lastIndex = end;
      if (before.word && !LETTER_AT.test(text)) {
        const role = before.word.toLocaleLowerCase("pl");
        if (FEMININE_ROLE.has(role)) found.add("f");
        else if (MASCULINE_ROLE.has(role)) found.add("m1");
        else if ((FEMININE_KIN.has(role) || MASCULINE_KIN.has(role)) && KIN_OWNER.has(wordBefore(text, before.start, roleFrom).word.toLocaleLowerCase("pl"))) {
          found.add(FEMININE_KIN.has(role) ? "f" : "m1");
        }
        roleFrom = end;
      }
    }
    // The verb after the name agrees with it in the past tense: "X wniosła" (a woman), "X wniósł" (a man).
    // Plural verbs say nothing of one name ("Jan Kowalski i Anna Nowak wnieśli").
    // Only where the name is the subject: at the start of a sentence or after such a role
    // ("Pełnomocnik Walentyny Czoskiej złożył" agrees with the attorney, not with her).
    if (at < verbFrom) continue;
    VERB_AFTER.lastIndex = end;
    const after = VERB_AFTER.exec(text);
    if (!after) continue;
    const before = wordBefore(text, at, verbFrom);
    const opens = at === 0 || (before.gap > verbFrom && /[.!?;:\n]/.test(text[before.gap - 1]!)) || text.slice(before.gap, at).includes("\n");
    if (!before.word && !opens) continue;
    verbFrom = VERB_AFTER.lastIndex;
    const role = before.word.toLocaleLowerCase("pl");
    if (role && !FEMININE_ROLE.has(role) && !MASCULINE_ROLE.has(role)) continue;
    const verb = after[1]!;
    if (/(?:ła|łam|łaby)$/u.test(verb)) found.add("f");
    else if (/[^aeiouyąęó]ł$|(?:ał|ył|ił|ął|ół|ął|eł|ółby|ałby)$/u.test(verb)) found.add("m1");
  }
  return found.size === 1 ? [...found][0] : undefined;
}

function personEntityKey(entity: PersonEntity, kind: PiiKind = "PERSON"): string {
  return `${kind}\u0000entity\u0000${entity.canonical.toLocaleLowerCase("pl")}\u0000${entity.gender}\u0000${entity.type ?? ""}${entity.number ?? ""}`;
}

// A firm named after a person has its own token, never the person's.
function valueKey(kind: PiiKind, value: string, entity?: PersonEntity): string {
  return entity?.type === "organization" ? `${kind}\u0000org\u0000${value}` : `${kind}\u0000${value}`;
}

// Words after which a surname names several persons ("państwo Kowalscy").
const GROUP_WORDS = new Set([
  "państwo", "państwa", "państwu", "państwem", "małżonkowie", "małżonków", "małżonkom", "małżonkami",
  "małżonkach", "rodzeństwo", "rodzeństwa", "rodzeństwu", "rodzeństwem", "rodzina", "rodziny", "rodzinie",
  "rodzinę", "rodziną", "powodowie", "pozwani", "powódki", "pozwane", "wnioskodawcy", "uczestnicy",
  "dłużnicy", "wierzyciele", "spadkobiercy", "najemcy", "oskarżeni", "obwinieni", "skarżący", "oboje", "obaj", "obie"
]);

// "PHU Jan Kowalski", "pod firmą Jan Nowak", "Kancelaria Adwokacka Jan Kowalski".
const FIRM_BEFORE =
  /(?:\b(?:P\.?P\.?H\.?U\.?|P\.?H\.?U\.?|F\.?H\.?U\.?|F\.?P\.?H\.?U\.?|Firma|Przedsiębiorstwo|Zakład|Kancelaria|Biuro|Studio|Sklep|Warsztat|Hurtownia|Gabinet|Pracownia|Agencja)(?:\s+(?:\p{Lu}[\p{L}-]*|[\p{L}]+\.)){0,2}|\bpod\s+(?:firmą|nazwą))\s*[„"»]?\s*$/u;
// "Nowak sp. z o.o.", "Kowalski i Wspólnicy sp.k.", "Jan Nowak Transport".
const LEGAL_FORM =
  /(sp\.\s?z\s?o\.\s?o\.|spółk[aiąę]\s+z\s+ograniczoną\s+odpowiedzialnością|spółk[aiąę]\s+(?:akcyjn|komandytow|jawn|partnersk|cywiln)\p{L}*|S\.\s?A\.|sp\.\s?k\.(?:\s?a\.)?|sp\.\s?j\.|sp\.\s?p\.|s\.\s?c\.|S\.K\.A\.|P\.S\.A\.)/iu;
const FIRM_AFTER =
  /^\s*(?:i\s+(?:Wspólnicy|Partnerzy|Syn|Synowie|S-ka)\b|&|(?:Usługi|Transport|Handel|Budownictwo|Consulting|Group|Trade|Service|Serwis|Invest|Development|Logistics|Holding|Media|Design|Auto|Bud|Tech|Soft|Med|Eko)\b|,?\s*(?:[Ss][Pp]\.|[Ss][Pp][Óó][Łł][Kk]|S\.\s?A\.|[Ss]\.\s?[Cc]\.|S\.K\.A\.|P\.S\.A\.))/u;

/** The firm around a person-name mention, if the name is part of a firm name. */
export function firmContext(text: string, start: number, end: number): { legalForm?: string } | null {
  const before = text.slice(Math.max(0, start - 60), start).split(/[\n.;:!?](?=\s)/).pop() ?? "";
  // To the end of the sentence: "PHU Jan Kowalski. Umowę zawarła X sp.k." is not one firm.
  const lineAfter = (text.slice(end, end + 80).split("\n")[0] ?? "").split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0] ?? "";
  if (!FIRM_BEFORE.test(before) && !FIRM_AFTER.test(lineAfter)) return null;
  const legal = LEGAL_FORM.exec(lineAfter.slice(0, 60));
  return legal ? { legalForm: legal[1]!.replace(/\s+/g, " ") } : {};
}

const STREET_MARK = /(?:^|\s)(?:ul\.|ulica|ulicy|al\.|aleja|alei|pl\.|plac|placu|os\.|osiedle|osiedlu)(?:\s|$)/iu;
// The name of a court, prosecutor's office, police unit or other office runs up to the town:
// "Prokuratura Rejonowa Katowice-Zachód w Katowicach", "Komisariat Policji VII w Katowicach".
const INSTITUTION_BEFORE =
  /(?:\b(?:Sąd|Sądu|Sądem|Sądzie|Prokuratur|Komisariat|Komend|Urząd|Urzęd|Izb|Starostw|Komornik|Kuratori|Inspektorat|Oddział|Policji)\p{L}*)[^.;:\n]{0,70}$/u;

// The address block of a court or an office ("Sąd Rejonowy w Zielonej Górze⏎I Wydział
// Cywilny⏎Pl. Słowiański 2⏎65-069 Zielona Góra"): a public institution's address is no personal
// data and the reader needs it (user report 2026-11-06: the court's postal code was masked).
const INSTITUTION_LINE =
  /^\s*(?:\*\*)?(?:Sąd|Sądu|Prokuratur|Komisariat|Komend|Urząd|Urzędu|Izb[ay]|Starostw|Komornik|Kancelaria\s+Komornika|Kuratori|Inspektorat|Zakład\s+Ubezpieczeń|ZUS|Krajowa\s+Izba|Naczelny\s+Sąd|Wojewódzki\s+Sąd|Samorządowe\s+Kolegium|Ministerstw|Minister|Wojewoda|Prezydent\s+Miasta|Burmistrz|Wójt|Starosta|Marszałek)\p{L}*/u;
// Lines that stay inside such a block: the division, the address, the contact data.
const INSTITUTION_BLOCK_LINE =
  /^\s*(?:[IVXLC]+\s+)?(?:Wydział|Oddział|Biuro|Sekretariat|Zespół|Departament|Delegatura|Filia)(?!\p{L})|^\s*(?:ul\.|ulica|al\.|aleja|pl\.|plac|os\.)\s|^\s*\d{2}-\d{3}\s|^\s*(?:tel|fax|e-?mail|www)\b|^\s*\p{Lu}[\p{L} -]{1,40},\s*(?:dnia\s*)?\d{1,2}[.\s]/iu;
// (the last: the letter's place and date set between the court's lines in an OCR read)

const COURT_THEN_ADDRESS =
  /(?<!\p{L})(?:Sąd\p{L}{0,3}\s+(?:Rejonow|Okręgow|Apelacyjn|Najwyższ|Administracyjn)|Wojewódzki\p{L}{0,2}\s+Sąd)\p{L}*[^.;:|\n\d]{0,90}(?:(?:ul|al|pl|os|płk|gen|św|im|ks|dr)\.[^.;:|\n]{0,40}){0,3},?\s*(?:\d{1,4}\p{L}?(?:\/\d{1,4})?,\s*)?$/iu;

/** "Sąd Rejonowy w Toruniu wezwał świadka Jana Nowaka, ul. ...": the address after a party or a person is theirs. */
function somebodyElse(part: string): boolean {
  if (/pow[oó]d|pozw(?:an|ał)|zamieszka|\bzam\.|wnioskodaw|uczestni|oskarż|obwinion|świad(?:ek|k[aóoi])|dłużni|wierzyciel|pełnomocn|adwokat|\badw\.|radc[aąęy]|klient|wezwał|doręcz|\[(?:LMPII|PII):/iu.test(part)) return true;
  return !/Komornik/iu.test(part) && detectPeselNames(part).length > 0;
}

/** An address in the address block of a court or a public office, not a person's or a firm's. */
export function institutionAddress(text: string, start: number, value = ""): boolean {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const ownLine = text.slice(lineStart, start);
  // On the institution's own line: its street or postal address in the same sentence
  // ("Komornik Sądowy przy SR w Toruniu, ul. Grudziądzka 45"), never a town further on.
  const sentence = ownLine.split(/;|[.!?]\s+(?=\p{Lu})/u).at(-1) ?? "";
  // In a table or after a label ("| Sąd | **Sąd Rejonowy w Iławie**, ul. Kopernika 4B", "Adresat: Sąd ..."): the cell
  // that opens with the institution; masked there, the case text changed between two steps.
  const cell = sentence.split(/[|:]/u).at(-1) ?? "";
  // And a court named further in the sentence ("Pozew składam w: Sąd Okręgowy w Elblągu, wydział cywilny, ul. Płk.
  // Dąbka 21, 82-300 ..."): with nothing but its division, town and address between.
  const court = COURT_THEN_ADDRESS.exec(ownLine)?.[0] ?? "";
  if (/\d/u.test(value) && [sentence, cell, court].some((part) => INSTITUTION_LINE.test(part) && !LEGAL_FORM_WORDS.test(part) && !somebodyElse(part))) return true;
  if (ownLine.trim() && !INSTITUTION_BLOCK_LINE.test(ownLine)) return false;
  const previous = text.slice(Math.max(0, lineStart - 400), Math.max(0, lineStart - 1)).split("\n").reverse();
  for (const line of previous.slice(0, 5)) {
    if (!line.trim()) return false;
    if (INSTITUTION_LINE.test(line) && !LEGAL_FORM_WORDS.test(line)) return true;
    if (!INSTITUTION_BLOCK_LINE.test(line)) return false;
  }
  return false;
}
// A housing community is named after its building ("Wspólnota Mieszkaniowa Piłsudskiego 45",
// "Wspólnota Mieszkaniowa Nieruchomości przy ul. Lipowej 7"): the party's name, not a person or a
// home address (user report 2026-11-06: the plaintiff masked, the analysis found no other party).
// A housing cooperative too, with or without a number ("Spółdzielnia Mieszkaniowa Piłsudskiego 45",
// "Spółdzielnia Mieszkaniowa „Przyszłość”").
const HOUSING_COMMUNITY =
  /(?:Wsp[óo]lnot|Sp[óo]łdzielni)\p{L}*\s+Mieszkaniow\p{L}*(?:\s+Lokatorsko-Własnościow\p{L}*)?\s+(?:(?:Nieruchomo\p{L}*|Budynku)\s+)?(?:(?:przy|nr)\s+)?(?:(?:ul\.|ulicy|al\.|alei|pl\.|placu|os\.|osiedla)\s*)?(?:[„"]?\p{Lu}[\p{L}.-]*[”"]?(?:\s+|$|(?=[,;:).]))){1,4}(?:\d{1,4}[A-Za-z]?(?:\s*[/-]\s*\d{1,4}[A-Za-z]?)?)?/gu;

export function housingCommunityNames(text: string): Array<{ start: number; end: number }> {
  return [...text.matchAll(HOUSING_COMMUNITY)].map((match) => ({ start: match.index!, end: match.index! + match[0].length }));
}
const LEGAL_FORM_WORDS = /\bsp\.\s*z\s*o\.\s*o\.|\bspółk\p{L}*|\bS\.A\.|\bsp\.\s*k\./iu;

/** A town inside an institution's name: before it the institution, or it starts "Katowice-Zachód". */
export function institutionTown(text: string, start: number, end: number): boolean {
  if (/^-\p{Lu}/u.test(text.slice(end, end + 2))) return true;
  return INSTITUTION_BEFORE.test(text.slice(Math.max(0, start - 90), start));
}

export function organizationEntity(value: string, legalForm?: string): PersonEntity {
  const form = { text: value, source: "frozen", confidence: 1 };
  return {
    canonical: value,
    gender: "n",
    genderAlternatives: [],
    status: "ok",
    forms: { NOM: form, GEN: form, DAT: form, ACC: form, INS: form, LOC: form, VOC: form },
    warnings: ["ORGANIZATION"],
    type: "organization",
    ...(legalForm ? { legalForm } : {})
  };
}

const FORM_OF_ADDRESS = /(?<![\p{L}])(?:pan|pani|panie|panu|panią|pana|panem)\s+$/iu;

/** The only known person with this given name, when the mention is "Pan"/"Pani" and the name alone. */
function addressedByGivenName(text: string, finding: PiiSpan, own: PersonEntity | undefined, known: readonly PersonEntity[]): PersonEntity | undefined {
  const value = finding.value.trim();
  if (/\s/u.test(value) || !FORM_OF_ADDRESS.test(text.slice(Math.max(0, finding.start - 8), finding.start))) return undefined;
  const lower = (word: string) => word.toLocaleLowerCase("pl");
  const read = new Set([value, ...(own ? [own.canonical] : [])].map(lower));
  const persons = new Map<string, PersonEntity>();
  for (const person of known) {
    if (person.number === "pl" || person.canonical.trim().split(/\s+/u).length < 2) continue;
    const given = Object.values(person.forms).map((form) => lower(form.text.trim().split(/\s+/u)[0]!));
    if (given.some((form) => read.has(form))) persons.set(lower(person.canonical), person);
  }
  return persons.size === 1 ? [...persons.values()][0] : undefined;
}

export type RestoredToken = {
  token: string;
  requestedCase: PersonCase | null;
  text: string;
  kind: PiiKind;
  source: string;
  confidence: number;
  // ok, invalid_case (unknown case suffix, nominative used), no_forms, unknown_token
  status: "ok" | "invalid_case" | "no_forms" | "unknown_token";
};

export type PseudonymizationVaultSnapshot = {
  counters:
    Partial<Record<PiiKind, number>>;
  tokens:
    PseudonymizationVaultToken[];
};

export type PseudonymizationResult = {
  text: string;
  findings: PseudonymizationFinding[];
  annotations: PrivacyAnnotation[];
  keptRanges: Array<{
    start: number;
    end: number;
  }>;
  counts: Partial<Record<PiiKind, number>>;
};

const PRIORITY: Record<PiiKind, number> = {
  PESEL: 100,
  PAYMENT_CARD: 99,
  SECRET: 99,
  ID_CARD: 98,
  PASSPORT: 97,
  LAND_REGISTRY: 96,
  NIP: 95,
  REGON: 90,
  IBAN: 85,
  EMAIL: 80,
  PHONE: 70,
  NETWORK_ID: 69,
  GEO_POSITION: 68,
  // A structural address wins over a name inside it ("ul. Jana Kowalskiego 5").
  ADDRESS: 65,
  PERSON: 60,
  FIRM: 60,
  BIRTH_DATE: 54,
  // A VIN or a policy number is not the phone or REGON its digits could be.
  VIN: 98,
  POLICY_NUMBER: 96,
  VEHICLE_PLATE: 53,
  BAR_NUMBER: 53,
  KRS: 52,
  CUSTOM: 50
};

function overlaps(
  a: { start: number; end: number },
  b: { start: number; end: number }
): boolean {
  return a.start < b.end && a.end > b.start;
}

function nonOverlapping(spans: PiiSpan[]): PiiSpan[] {
  const sorted = [...spans].sort((a, b) =>
    a.start - b.start ||
    (a.source === "USER" ? -1 : 1) -
      (b.source === "USER" ? -1 : 1) ||
    PRIORITY[b.kind] - PRIORITY[a.kind] ||
    (b.end - b.start) - (a.end - a.start)
  );
  const accepted: PiiSpan[] = [];
  // Sorted by start: a span overlaps an accepted one exactly when it starts before the furthest accepted end.
  let reached = 0;

  for (const candidate of sorted) {
    if (
      candidate.start < 0 ||
      candidate.end <= candidate.start
    ) {
      continue;
    }
    if (candidate.start >= reached) {
      accepted.push(candidate);
      reached = candidate.end;
    }
  }

  return accepted;
}

function normalizeDirectives(
  text: string,
  directives: ManualPrivacyDirective[]
): ManualPrivacyDirective[] {
  const normalized = directives.map((directive) => {
    if (
      !Number.isInteger(directive.start) ||
      !Number.isInteger(directive.end) ||
      directive.start < 0 ||
      directive.end <= directive.start ||
      directive.end > text.length
    ) {
      throw new Error("INVALID_PRIVACY_DIRECTIVE_RANGE");
    }

    const label = directive.label?.trim();
    if (
      directive.action === "LABEL" &&
      (!label || label.length > 120)
    ) {
      throw new Error("INVALID_PRIVACY_DIRECTIVE_LABEL");
    }

    return {
      ...directive,
      ...(label ? { label } : {})
    };
  }).sort((a, b) => a.start - b.start || a.end - b.end);

  for (let index = 1; index < normalized.length; index += 1) {
    if (overlaps(normalized[index - 1]!, normalized[index]!)) {
      throw new Error("OVERLAPPING_PRIVACY_DIRECTIVES");
    }
  }

  return normalized;
}

// SGJP gives some surnames two declensions (Stępień: Stępnia and Stępienia) and the
// nominative alone does not tell which one a person uses. A later mention written in
// the other one ("Wojciecha Stępnia") is the document's evidence: its forms replace the
// generated ones in the dependent cases; the nominative stays as written.
const formsSeen = new WeakMap<PersonEntity["forms"], Set<string>>();
/** The case forms of a person in lower case (forms are replaced whole, never edited in place). */
function lowerForms(entity: PersonEntity): Set<string> {
  let forms = formsSeen.get(entity.forms);
  if (!forms) {
    forms = new Set(Object.values(entity.forms).map((form) => form.text.toLocaleLowerCase("pl")));
    formsSeen.set(entity.forms, forms);
  }
  return forms;
}

function documentVariant(current: PersonEntity, incoming: PersonEntity, surface: string): PersonEntity | null {
  if (current.type === "organization" || incoming.type === "organization" || isShouting(surface)) return null;
  const same = (a: string, b: string) => a.toLocaleLowerCase("pl") === b.toLocaleLowerCase("pl");
  if ((current.number ?? "") !== (incoming.number ?? "") || current.gender !== incoming.gender) return null;
  if (!same(current.forms.NOM.text, incoming.forms.NOM.text)) return null;
  if (Object.values(current.forms).some((form) => same(form.text, surface))) return null;
  if (!Object.values(incoming.forms).some((form) => same(form.text, surface))) return null;
  return { ...current, forms: { ...incoming.forms, NOM: current.forms.NOM } };
}

export class PseudonymizationVault {
  private readonly tokenToValue =
    new Map<string, string>();
  private readonly keyToToken =
    new Map<string, string>();
  private readonly counters =
    new Map<PiiKind, number>();
  private readonly tokenMetadata =
    new Map<
      string,
      {
        kind: PiiKind;
        createdAt: string;
      }
    >();
  private readonly tokenEntities =
    new Map<string, PersonEntity>();
  // Every surface mapped to a token in this session (for entity merging).
  // Readings of a person merged into its token (mergePerson).
  private readonly personReadings = new Set<PersonEntity>();
  private readonly tokenSurfaces =
    new Map<string, Set<string>>();

  constructor(
    snapshot?:
      PseudonymizationVaultSnapshot
  ) {
    if (snapshot) {
      this.hydrate(snapshot);
    }
  }

  private hydrate(
    snapshot:
      PseudonymizationVaultSnapshot
  ): void {
    for (
      const [
        kind,
        rawCount
      ] of Object.entries(
        snapshot.counters
      ) as Array<
        [PiiKind, number]
      >
    ) {
      if (
        !Number.isInteger(
          rawCount
        ) ||
        rawCount < 0
      ) {
        throw new Error(
          "INVALID_PRIVACY_VAULT_COUNTER"
        );
      }
      this.counters.set(
        kind,
        rawCount
      );
    }

    for (
      const item
      of snapshot.tokens
    ) {
      const match =
        /^\[PII:([A-Z_]+):(\d{4})\]$/
          .exec(item.token);
      if (
        !match ||
        // A firm's token: FIRM since 2026-11-08, PERSON in older vaults.
        (match[1] !== item.kind && !(match[1] === "FIRM" && item.kind === "PERSON" && item.entity?.type === "organization")) ||
        typeof item.value !==
          "string" ||
        typeof item.createdAt !==
          "string" ||
        !Number.isFinite(
          Date.parse(
            item.createdAt
          )
        ) ||
        this.tokenToValue.has(
          item.token
        )
      ) {
        throw new Error(
          "INVALID_PRIVACY_VAULT_TOKEN"
        );
      }

      const key = valueKey(item.kind, item.value, item.entity);
      if (
        this.keyToToken.has(key)
      ) {
        throw new Error(
          "DUPLICATE_PRIVACY_VAULT_VALUE"
        );
      }

      const sequence =
        Number(match[2]);
      const label = match[1] as PiiKind;
      if (sequence > (this.counters.get(label) ?? 0)) this.counters.set(label, sequence);

      this.keyToToken.set(
        key,
        item.token
      );
      this.tokenToValue.set(
        item.token,
        item.value
      );
      // As in getOrCreate: a key read from disk merges entities by surface too.
      this.tokenSurfaces.set(item.token, new Set([item.value]));
      this.tokenMetadata.set(
        item.token,
        {
          kind: item.kind,
          createdAt:
            item.createdAt
        }
      );
      if (item.entity) {
        this.tokenEntities.set(
          item.token,
          item.entity
        );
        this.keyToToken.set(
          personEntityKey(item.entity, item.kind),
          item.token
        );
      }
    }
  }

  getOrCreate(
    kind: PiiKind,
    value: string,
    entity?: PersonEntity
  ): string {
    const key = valueKey(kind, value, entity);
    const existing =
      this.keyToToken.get(key);
    if (existing) {
      return existing;
    }
    // One person, one token: "Jana Kowalskiego" and "Janem Kowalskim" are the
    // same Jan Kowalski.
    const entityKey =
      ENTITY_KINDS.has(kind) && entity
        ? personEntityKey(entity, kind)
        : null;
    const sameEntity =
      entityKey
        ? this.keyToToken.get(entityKey) ?? this.overlappingEntityToken(kind, entity!, value)
        : undefined;
    if (sameEntity) {
      this.keyToToken.set(
        key,
        sameEntity
      );
      if (entityKey) this.keyToToken.set(entityKey, sameEntity);
      // The document's own nominative decides the paradigm: "Martyna Jurga"
      // wins over "Martyna Jurda" read from "Martynie Jurdze".
      this.tokenSurfaces.get(sameEntity)?.add(value);
      const current = this.tokenEntities.get(sameEntity);
      const nominative =
        entity &&
        current &&
        value.toLocaleLowerCase("pl") === entity.canonical.toLocaleLowerCase("pl") &&
        current.canonical.toLocaleLowerCase("pl") !== entity.canonical.toLocaleLowerCase("pl") &&
        this.keyToToken.get(valueKey(kind, current.canonical, current)) !== sameEntity;
      // An unambiguous reading replaces an ambiguous one, and a normally
      // written name replaces one read from an all-caps heading.
      const clearer = entity && current && current.status !== "ok" && entity.status === "ok";
      const calmer = entity && current && isShouting(current.canonical) && !isShouting(entity.canonical);
      if (entity && (nominative || clearer || calmer)) {
        this.tokenEntities.set(sameEntity, calmEntity(entity));
      } else if (entity && current) {
        const variant = documentVariant(current, entity, value);
        if (variant) this.tokenEntities.set(sameEntity, variant);
      }
      return sameEntity;
    }

    // "JAN KOWALSKI" from a heading, without a paradigm: the same person as a
    // known "Jan Kowalski" (one token, restored in normal spelling).
    if (ENTITY_KINDS.has(kind) && !entity && isShouting(value)) {
      const upper = value.toLocaleUpperCase("pl");
      for (const [token, known] of this.tokenToValue) {
        if (this.tokenMetadata.get(token)?.kind !== kind || this.tokenEntities.get(token)?.type === "organization") continue;
        if (known.toLocaleUpperCase("pl") === upper) {
          this.keyToToken.set(key, token);
          this.tokenSurfaces.get(token)?.add(value);
          return token;
        }
      }
    }

    // A firm is no person: its own label ([FIRMA], REGULY-ANONIMIZACJI), the kind stays PERSON
    // for the matching and the vault (contract test 2026-11-07: "[PII:PERSON] for a company").
    const label: PiiKind = kind === "PERSON" && entity?.type === "organization" ? "FIRM" : kind;
    const next = (this.counters.get(label) ?? 0) + 1;
    this.counters.set(label, next);
    const token = `[PII:${label}:${String(next).padStart(4, "0")}]`;
    this.keyToToken.set(
      key,
      token
    );
    this.tokenToValue.set(
      token,
      value
    );
    this.tokenSurfaces.set(token, new Set([value]));
    this.tokenMetadata.set(
      token,
      {
        kind,
        createdAt:
          new Date()
            .toISOString()
      }
    );
    if (entity && entityKey) {
      this.tokenEntities.set(
        token,
        calmEntity(entity)
      );
      this.keyToToken.set(
        entityKey,
        token
      );
    }
    return token;
  }

  /**
   * Two analyses of one person can reach different lemmas (Malek from
   * "Daniel Malek", Malc from "Danielem Malkiem"); when two paradigms share at
   * a case form they are the same entity.
   */
  private overlappingEntityToken(
    kind: PiiKind,
    entity: PersonEntity,
    value: string
  ): string | undefined {
    const lower = (text: string) => text.toLocaleLowerCase("pl");
    const written = lower(value);
    const forms = lowerForms(entity);
    if (entity.type === "organization") return undefined;
    for (const [token, other] of this.tokenEntities) {
      if (this.tokenMetadata.get(token)?.kind !== kind) continue;
      // A firm, or one person against a family: never the same entity.
      if (other.type === "organization" || (other.number ?? "sg") !== (entity.number ?? "sg")) continue;
      const otherForms = lowerForms(other);
      // The mention is one of the forms of a known entity, or a known mention
      // is one of this entity's forms - whatever gender either analysis chose
      // for an ambiguous form ("Martynie Jurdze").
      if (otherForms.has(written)) return token;
      const surfaces = this.tokenSurfaces.get(token);
      if (surfaces && [...surfaces].some((surface) => forms.has(lower(surface)))) return token;
      // "Jan Nowak" and "Jana Nowak" share only "Janie Nowaku": two given names, two persons.
      if (anotherGivenName(value, other) || anotherGivenName(other.canonical, entity)) continue;
      if (other.gender === entity.gender && [...otherForms].some((text) => forms.has(text))) return token;
    }
    return undefined;
  }

  entity(
    token: string
  ): PersonEntity | undefined {
    return this.tokenEntities.get(
      token
    );
  }

  /**
   * Value for a token in a model's output. A person token with a case
   * ([PII:PERSON:0001|INS]) gets that inflected form; a bare person token gets
   * the nominative. Other kinds return the stored value.
   */
  restore(
    token: string,
    requestedCase: string | null
  ): RestoredToken {
    const value =
      this.tokenToValue.get(
        token
      );
    const metadata =
      this.tokenMetadata.get(
        token
      );
    if (value === undefined || !metadata) {
      throw new Error(
        `Unknown pseudonymization token: ${token}`
      );
    }
    const entity =
      this.tokenEntities.get(
        token
      );
    const validCase =
      requestedCase &&
      (PERSON_CASES as readonly string[]).includes(
        requestedCase
      )
        ? requestedCase as PersonCase
        : null;
    if (!entity) {
      return {
        token,
        requestedCase: validCase,
        text: value,
        kind: metadata.kind,
        source: "stored",
        confidence: 1,
        status:
          metadata.kind === "PERSON" && requestedCase
            ? "no_forms"
            : "ok"
      };
    }
    const form =
      entity.forms[
        validCase ?? "NOM"
      ];
    return {
      token,
      requestedCase: validCase,
      text: form.text,
      kind: metadata.kind,
      source: form.source,
      confidence: form.confidence,
      status:
        requestedCase && !validCase
          ? "invalid_case"
          : "ok"
    };
  }

  /**
   * Every known written form of every person in this vault: the surfaces
   * found so far and, with the morphology engine, all seven cases.
   */
  /** Drops a token and everything that maps to it (the user un-anonymized it). */
  remove(token: string): boolean {
    if (!this.tokenToValue.has(token)) return false;
    this.tokenToValue.delete(token);
    this.tokenMetadata.delete(token);
    this.tokenEntities.delete(token);
    this.tokenSurfaces.delete(token);
    for (const [key, value] of [...this.keyToToken]) {
      if (value === token) this.keyToToken.delete(key);
    }
    return true;
  }

  /**
   * Case forms corrected by the user: each given form becomes a manual,
   * certain form; the nominative also becomes the entity's canonical name.
   */
  updateForms(token: string, forms: Partial<Record<PersonCase, string>>): PersonEntity {
    const entity = this.tokenEntities.get(token);
    if (!entity) throw new Error("PRIVACY_KEY_ENTITY_NOT_FOUND");
    const next: PersonEntity = {
      ...entity,
      forms: { ...entity.forms },
      warnings: [...entity.warnings]
    };
    for (const personCase of PERSON_CASES) {
      const text = forms[personCase]?.trim();
      if (!text) continue;
      next.forms[personCase] = { text, source: "manual", confidence: 1 };
    }
    next.canonical = next.forms.NOM.text;
    next.status = "ok";
    this.tokenEntities.set(token, next);
    this.keyToToken.set(`${this.tokenMetadata.get(token)!.kind}\u0000${next.canonical}`, token);
    return next;
  }

  /**
   * Replaces a person token's entity after the user set what it is (a man,
   * a woman, several persons, a firm): the token and its surfaces stay, the
   * keys follow the new kind of entity.
   */
  setEntity(token: string, next: PersonEntity): void {
    const kind = this.tokenMetadata.get(token)?.kind;
    const current = this.tokenEntities.get(token);
    if (kind !== "PERSON" || !current) throw new Error("PRIVACY_KEY_ENTITY_NOT_FOUND");
    const wasFirm = current.type === "organization";
    const isFirm = next.type === "organization";
    for (const [key, value] of [...this.keyToToken]) {
      if (value !== token) continue;
      if (key.startsWith(`${kind}\u0000entity\u0000`)) {
        this.keyToToken.delete(key);
      } else if (wasFirm !== isFirm) {
        const surface = wasFirm ? key.slice(`${kind}\u0000org\u0000`.length) : key.slice(`${kind}\u0000`.length);
        const moved = valueKey(kind, surface, next);
        const other = this.keyToToken.get(moved);
        if (other && other !== token) throw new Error("PRIVACY_KEY_CONFLICT");
        this.keyToToken.delete(key);
        this.keyToToken.set(moved, token);
      }
    }
    const entityKey = personEntityKey(next, kind);
    const other = this.keyToToken.get(entityKey);
    if (other && other !== token) throw new Error("PRIVACY_KEY_CONFLICT");
    this.keyToToken.set(entityKey, token);
    this.tokenEntities.set(token, next);
  }

  /** Every token with the surfaces it stands for (value and a person's case forms). */
  tokenSurfaceList(): Array<{ token: string; kind: PiiKind; text: string }> {
    const out: Array<{ token: string; kind: PiiKind; text: string }> = [];
    for (const [token, value] of this.tokenToValue) {
      const kind = this.tokenMetadata.get(token)?.kind;
      if (!kind) continue;
      out.push({ token, kind, text: value });
      for (const form of Object.values(this.tokenEntities.get(token)?.forms ?? {})) {
        if (form.text !== value) out.push({ token, kind, text: form.text });
      }
    }
    return out;
  }

  knownEntityForms(): Array<{ text: string; kind: PiiKind; entity?: PersonEntity }> {
    const forms = new Map<string, { kind: PiiKind; entity?: PersonEntity }>();
    for (const [token, value] of this.tokenToValue) {
      const kind = this.tokenMetadata.get(token)?.kind;
      if (!kind || !ENTITY_KINDS.has(kind)) continue;
      const stored = this.tokenEntities.get(token);
      // A firm's name also protects other mentions, but they are read afresh
      // (the same words may be the owner's name).
      const entity = stored?.type === "organization" ? undefined : stored;
      if (!forms.has(value)) forms.set(value, entity ? { kind, entity } : { kind });
      if (entity) {
        for (const form of Object.values(entity.forms)) {
          if (!forms.has(form.text)) forms.set(form.text, { kind, entity });
        }
      }
    }
    return [...forms]
      .filter(([text]) => text.trim().length >= 4)
      .map(([text, item]) => ({ text, ...item }));
  }

  /** Firms already protected (another page): their names, the register's spelling first. */
  knownOrganizationNames(): Array<{ name: string; canonical: string; legalForm?: string }> {
    const names = new Map<string, { canonical: string; legalForm?: string }>();
    for (const [token, value] of this.tokenToValue) {
      const entity = this.tokenEntities.get(token);
      if (entity?.type !== "organization") continue;
      for (const name of [entity.canonical, value]) {
        if (/\p{Lu}/u.test(name) && name.replace(/\s+/gu, " ").trim().length >= 6 && !names.has(name)) {
          names.set(name, { canonical: entity.canonical, ...(entity.legalForm ? { legalForm: entity.legalForm } : {}) });
        }
      }
    }
    return [...names].map(([name, item]) => ({ name, ...item }));
  }

  /**
   * Another reading of a known person (samePerson): its key leads to the person's token, and a
   * clearer reading (a normal spelling, an unambiguous paradigm) becomes the person's paradigm,
   * so the answer restores "Michał Kowalczyk", not the OCR's "MICHAL KOWALCZYK". False when the
   * person has no token yet.
   */
  mergePerson(known: PersonEntity, reading: PersonEntity): boolean {
    const token = [...this.tokenEntities].find(([, entity]) => entity === known)?.[0] ?? this.keyToToken.get(personEntityKey(known, "PERSON"));
    if (!token) return false;
    this.keyToToken.set(personEntityKey(reading, "PERSON"), token);
    this.personReadings.add(reading);
    // Never a reading with fewer words ("MICHAŁKOWALCZYK" read without its space).
    const current = this.tokenEntities.get(token) ?? known;
    const wordCount = (entity: PersonEntity) => entity.canonical.split(/\s+/u).filter(Boolean).length;
    // An oblique form of the person ("Marka Ścieboruka" of "Mark Ścieboruk", read as a nominative of
    // its own) never becomes the paradigm: the answer would restore "Marki Ścieboruki".
    const lower = (text: string) => text.toLocaleLowerCase("pl");
    const oblique = Object.entries(current.forms).some(([grammaticalCase, form]) => grammaticalCase !== "NOM" && lower(form.text) === lower(reading.canonical) && lower(form.text) !== lower(current.canonical));
    if (oblique) return true;
    const fuller = wordCount(reading) >= Math.max(2, wordCount(current));
    const clearer = current.status !== "ok" && reading.status === "ok";
    const calmer = isShouting(current.canonical) && !isShouting(reading.canonical);
    if (fuller && (clearer || calmer)) this.tokenEntities.set(token, calmEntity(reading));
    return true;
  }

  /** Persons already protected (another page of the document). */
  knownPersons(): PersonEntity[] {
    // Every reading merged into a person, so a later mention matches any of them.
    const persons = new Set<PersonEntity>([...this.personReadings]);
    for (const token of this.tokenToValue.keys()) {
      const entity = this.tokenEntities.get(token);
      if (entity && entity.type !== "organization" && this.tokenMetadata.get(token)?.kind === "PERSON") persons.add(entity);
    }
    return [...persons];
  }

  /** Identifiers already protected (another page of the document): their values by kind. */
  knownIdentifierValues(): Array<{ kind: PiiKind; value: string }> {
    const known: Array<{ kind: PiiKind; value: string }> = [];
    for (const [token, value] of this.tokenToValue) {
      const kind = this.tokenMetadata.get(token)?.kind;
      if (kind && IDENTIFIER_KINDS.has(kind)) known.push({ kind, value });
    }
    return known;
  }

  hasToken(
    token: string
  ): boolean {
    return this.tokenToValue
      .has(token);
  }

  resolveToken(
    token: string
  ): string {
    const value =
      this.tokenToValue.get(
        token
      );
    if (value === undefined) {
      throw new Error(
        `Unknown pseudonymization token: ${token}`
      );
    }
    return value;
  }

  snapshot():
    PseudonymizationVaultSnapshot {
    const counters:
      Partial<
        Record<PiiKind, number>
      > = {};
    for (
      const [kind, count]
      of this.counters
    ) {
      counters[kind] = count;
    }

    const tokens =
      [...this.tokenToValue
        .entries()]
        .map(
          ([token, value]) => {
            const metadata =
              this.tokenMetadata
                .get(token);
            if (!metadata) {
              throw new Error(
                "PRIVACY_VAULT_METADATA_MISSING"
              );
            }
            const entity =
              this.tokenEntities.get(
                token
              );
            return {
              token,
              kind:
                metadata.kind,
              value,
              createdAt:
                metadata.createdAt,
              ...(entity
                ? { entity }
                : {})
            };
          }
        )
        .sort((a, b) =>
          a.token.localeCompare(
            b.token,
            "en"
          )
        );

    return {
      counters,
      tokens
    };
  }

  deanonymize(
    source: string
  ): string {
    const text = nominativeAddressBlocks(source);
    return text.replace(
      PII_TOKEN_WITH_CASE,
      (_match, kind: string, sequence: string, requestedCase: string | undefined, offset: number) => {
        const token = `[PII:${kind}:${sequence}]`;
        // A bare place token: the case its preposition requires ("w [miejsce]" → "w Tarnowie").
        const inferred = !requestedCase && kind === "ADDRESS" ? placeCase(text.slice(Math.max(0, offset - 24), offset)) : undefined;
        if (inferred) {
          const restored = this.restore(token, inferred);
          if (restored.status === "ok") return restored.text;
        }
        return this.restore(token, requestedCase ?? null).text;
      }
    );
  }

  get size(): number {
    return this.tokenToValue
      .size;
  }
}

// After these a place name stands in one case: "w Tarnowie", "przy ul. Długiej 5", "do Tarnowa".
// Not for persons: "z Janem" is the instrumental. "na", "za", "pod" take two cases.
const PLACE_PREPOSITION_CASE: Record<string, string> = {
  w: "LOC", we: "LOC", przy: "LOC", po: "LOC",
  do: "GEN", z: "GEN", ze: "GEN", od: "GEN", ode: "GEN", u: "GEN", koło: "GEN", obok: "GEN",
  spod: "GEN", sprzed: "GEN", zza: "GEN", niedaleko: "GEN", wokół: "GEN", naprzeciw: "GEN", naprzeciwko: "GEN", k: "GEN"
};

export function placeCase(before: string): string | undefined {
  const word = /(?<![\p{L}])(\p{L}+)\.?\s+$/u.exec(before)?.[1]?.toLocaleLowerCase("pl");
  return word ? PLACE_PREPOSITION_CASE[word] : undefined;
}

const BLOCK_ADDRESS = /(\[(?:LMPII:D\d{2}|PII):ADDRESS:\d{4})(\\?\|)(?!NOM\])[A-Z]{2,4}\]/g;
const BLOCK_SYMBOL = /\[(?:LMPII:D\d{2}|PII):(?:ADDRESS|PERSON|FIRM):\d{4}(?:\\?\|[A-Z]{2,4})?\]/g;
const GOVERNING_WORD = new RegExp(`(?<!\\p{L})(?:${Object.keys(PLACE_PREPOSITION_CASE).join("|")}|pod|nad|przed|za|na)\\s*:?[\\s*_]*$`, "iu");

/**
 * An address standing alone in its line (a letter's header, a party's block) or after its label
 * ("adres: …") is written in the nominative whatever case the model put on the symbol: it wrote
 * |LOC there and the letter's header read "ul. Próbnej 1, Warszawie" (live test 2026-12-22).
 */
export function nominativeAddressBlocks(text: string): string {
  if (!text.includes(":ADDRESS:")) return text;
  const nominative = (value: string) => value.replace(BLOCK_ADDRESS, "$1$2NOM]");
  let previous = "";
  return text
    .split("\n")
    .map((line) => {
      const alone = line.includes(":ADDRESS:") && !/\p{L}/u.test(line.replace(BLOCK_SYMBOL, "").replace(/<br\s*\/?>/giu, ""));
      const result = alone && !GOVERNING_WORD.test(previous)
        ? nominative(line)
        : line.replace(/(?<!\p{L})adres(?:\s+[\p{L} ]{1,30})?\s*:[\s*_]*\[(?:LMPII:D\d{2}|PII):ADDRESS:\d{4}\\?\|[A-Z]{2,4}\]/giu, nominative);
      if (line.trim()) previous = line;
      return result;
    })
    .join("\n");
}

/** A line naming a role or an office ("Radców Prawnych", "Kancelaria Adwokatów"), not a person. */
function roleHeading(line: string): boolean {
  const first = /\p{L}+/u.exec(line)?.[0]?.toLowerCase();
  const words = genericWords();
  return Boolean(first && (words.personOnlyTriggers.has(first) || words.institutions.has(first)));
}

// A long document is read in steps: between them the chat and the other requests are answered.
// Never between reading the vault's persons and giving the tokens.
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export class LocalPolishPseudonymizer {
  constructor(
    private readonly vault: PseudonymizationVault,
    private readonly namedEntities?: NamedEntityRecognizer,
    private readonly morphology?: PersonMorphology,
    // Firm name, address and representatives from the VAT white list and KRS for a NIP/KRS in the text.
    private readonly registry?: RegistryFormsProvider
  ) {}

  async pseudonymize(
    text: string,
    directives: ManualPrivacyDirective[] = []
  ): Promise<PseudonymizationResult> {
    const manual = normalizeDirectives(text, directives);
    const keep = manual.filter(
      (item) => item.action === "KEEP"
    );
    // The whole page kept as written (a file confirmed without anonymization): nothing to
    // recognize, so no recognizer runs - it may be unavailable on this computer (user 2026-11-17).
    if (
      text.trim() &&
      keep.length > 0 &&
      manual.every((item) => item.action === "KEEP") &&
      keep.some((item) => item.start <= 0 && item.end >= text.length)
    ) {
      return { text, findings: [], annotations: [], keptRanges: keep.map((item) => ({ start: item.start, end: item.end })), counts: {} };
    }
    const labelDirectives = manual.filter(
      (item) => item.action === "LABEL"
    );
    const annotations: PrivacyAnnotation[] =
      labelDirectives.map((item) => ({
        start: item.start,
        end: item.end,
        label: item.label!
      }));

    const manualPseudonyms: PiiSpan[] = manual
      .filter(
        (item) => item.action === "PSEUDONYMIZE"
      )
      .map((item) => ({
        start: item.start,
        end: item.end,
        kind: item.kind === "FIRM" ? "PERSON" as const : item.kind ?? "CUSTOM",
        value: text.slice(item.start, item.end),
        source: "USER" as const,
        ...(item.label ? { label: item.label } : {})
      }));

    const autoSpans: PiiSpan[] = detectIdentifiers(text);
    // Street addresses by structure, also when the local gazetteer worker is unavailable.
    autoSpans.push(...detectStreetAddresses(text));
    // Addresses of other countries: a foreign postal code before a locality of the EU base.
    autoSpans.push(...detectForeignAddresses(text));
    // Rwanda chosen as the jurisdiction: its names and numbers.
    autoSpans.push(...detectRwandanData(text));
    // Private firms ([FIRMA]): a name before a legal form or after a business prefix,
    // and its later mentions; one organization token per name.
    const firms = detectFirmNames(text);
    // The same data split by a line break ("440514⏎01359", "Janów⏎Lubelski", "jan.kowal⏎ski@...").
    autoSpans.push(...spansAcrossLines(text, detectIdentifiers));
    autoSpans.push(...spansAcrossLines(text, detectIdentifiers, "glued", new Set(["EMAIL"])));
    // A town's second word on the next line ("Janów⏎Lubelski,") but not the next sentence's first
    // word ("40-001 Katowice⏎Katowice to siedziba."): without a digit after the break the line
    // must end with the address.
    autoSpans.push(
      ...spansAcrossLines(text, detectStreetAddresses).filter(
        (span) => /\d/u.test(span.value.slice(span.value.lastIndexOf("\n"))) || !/^[ \t\u00a0]+[\p{L}\p{N}]/u.test(text.slice(span.end))
      )
    );
    for (const firm of spansAcrossLines(text, detectFirmNames)) {
      if (!firms.some((other) => other.start === firm.start && other.end === firm.end)) firms.push(firm);
    }
    autoSpans.push(...firms);

    await nextTurn();
    // Register data of firms named by NIP/KRS: their names, addresses and people are
    // protected even where no legal form or prefix marks them ("umowę z Transkomem").
    const registryFirms = new Map<string, string | undefined>();
    // A firm's name as OCR damaged it -> the register's name: one firm, one token
    // ("Lumen Park Giobal" is "Lumen Park Global", not a second company).
    const registryCanonical = new Map<string, { name: string; note: string }>();
    let registered: Awaited<ReturnType<RegistryFormsProvider["forms"]>> = [];
    try {
      registered = this.registry ? await this.registry.forms(text) : [];
    } catch (error) {
      process.stderr.write(`REGISTRY_ENRICHMENT_DEGRADED:${error instanceof Error ? error.message : String(error)}\n`);
    }
    for (const form of registered) {
      // A bank account of the firm from the white list: also as OCR damaged it (a digit or two
      // misread, "O" for 0, "l" for 1), masked and marked: the register names whose account it is.
      if (form.kind === "IBAN") {
        const digits = form.text.replace(/\D/gu, "");
        for (const match of text.matchAll(/(?<![\p{L}\p{N}])(?:PL\s?)?[\dOolI|]{2}(?:[ \u00a0-]?[\dOolI|]{4}){6}(?![\p{L}\p{N}])/gu)) {
          const read = match[0].replace(/^PL\s?/u, "").replace(/[Oo]/gu, "0").replace(/[lI|]/gu, "1").replace(/\D/gu, "");
          let differ = read.length === digits.length ? 0 : Infinity;
          for (let index = 0; index < read.length && differ <= 2; index += 1) if (read[index] !== digits[index]) differ += 1;
          if (differ > 2) continue;
          autoSpans.push({
            start: match.index!, end: match.index! + match[0].length, kind: "IBAN", value: match[0], confidence: differ ? 0.9 : 1, source: "AUTO",
            ...(differ ? { uncertain: `odczyt zniekształcony przez OCR, ${form.uncertain ?? "rachunek z białej listy VAT"}` } : {})
          });
        }
        continue;
      }
      // The firm's KRS and REGON: the same digits anywhere; one digit off only after the label.
      if (form.kind === "KRS" || form.kind === "REGON") {
        for (const match of text.matchAll(/(?<![\p{L}\p{N}])\d(?:[ \u00a0-]?\d){8,13}(?![\p{L}\p{N}])/gu)) {
          const read = match[0].replace(/\D/gu, "");
          if (read.length !== form.text.length) continue;
          let differ = 0;
          for (let index = 0; index < read.length && differ <= 1; index += 1) if (read[index] !== form.text[index]) differ += 1;
          const labelled = new RegExp(`\\b${form.kind}\\s*(?:nr\\.?|numer)?\\s*:?\\s*$`, "u").test(text.slice(Math.max(0, match.index! - 20), match.index!));
          if (differ > 1 || (differ === 1 && !labelled)) continue;
          autoSpans.push({
            start: match.index!, end: match.index! + match[0].length, kind: form.kind, value: match[0], confidence: differ ? 0.9 : 1, source: "AUTO",
            ...(differ ? { uncertain: `${form.kind} różni się od rejestru o jedną cyfrę (literówka lub błąd OCR); ${form.uncertain}` } : {})
          });
        }
        continue;
      }
      // Any letter case and spacing ("UL. DŁUGA 5", "Długa  5", "DŁUGA 5"): the same letters with
      // the register's house number do not appear by chance. A firm's name in any case too,
      // but not written all in small letters (a common phrase, not the name).
      const escaped = form.pattern ?? form.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/gu, "\\s+");
      const anyCase = !form.pattern && (form.kind === "ADDRESS" || Boolean(form.organization));
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, anyCase ? "giu" : "gu"))) {
        if (form.organization && match[0] !== form.text && match[0] === match[0].toLocaleLowerCase("pl")) continue;
        autoSpans.push({
          start: match.index!, end: match.index! + match[0].length, kind: form.kind, value: match[0], confidence: 1, source: "AUTO",
          ...(form.uncertain ? { uncertain: form.uncertain } : {})
        });
        if (form.organization) registryFirms.set(match[0], form.organization.legalForm);
      }
      // The same name or address as OCR damaged it ("umen Park Global", "Michal Kowalczyk",
      // "Pukowca l5"): the whole of it within a letter or two, masked and marked for the user to
      // confirm. An address only with its own numbers: "Pukowca 16" is another building.
      if (form.pattern || (form.kind !== "PERSON" && form.kind !== "ADDRESS")) continue;
      const numbers = (value: string) => value.replace(/[Oo](?=[\d\s,/-]|$)|(?<=\d)[Oo]/gu, "0").replace(/[lI|](?=\d|$)|(?<=\d)[lI|]/gu, "1").replace(/\D/gu, "");
      for (const match of findNameApproximately(text, form.text)) {
        if (match.exact) continue;
        if (form.kind === "ADDRESS" && numbers(match.value) !== numbers(form.text)) continue;
        autoSpans.push({
          start: match.start, end: match.end, kind: form.kind, value: match.value, confidence: 0.9, source: "AUTO",
          uncertain: `odczyt zniekształcony przez OCR, w rejestrze: ${form.text}`
        });
        if (form.organization) {
          registryFirms.set(match.value, form.organization.legalForm);
          // The whole name wins over a fragment of it ("Park Global").
          const known = registryCanonical.get(match.value);
          if (!known || known.name.length < form.text.length) {
            registryCanonical.set(match.value, { name: form.text, note: `odczyt zniekształcony przez OCR, w rejestrze: ${form.text}` });
          }
        }
      }
    }

    await nextTurn();
    // A person found once is protected everywhere: mentions the recognizer
    // missed (another page, another case form) are matched by known forms.
    const propagatedEntities =
      new Map<string, PersonEntity>();
    // Also the all-caps spelling of a known form ("POWÓD: JAN KOWALSKI" in a heading).
    const knownForms = this.vault.knownEntityForms().flatMap((form) => {
      const shouted = form.text.toLocaleUpperCase("pl");
      return shouted === form.text ? [form] : [form, { ...form, text: shouted }];
    });
    for (const form of knownForms) {
      if (!text.includes(form.text)) continue;
      const escaped = form.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // A town alone (no street, no number) masked where it was someone's address is not
      // carried into a court's, office's or police unit's name ("Sąd Rejonowy Katowice-Zachód
      // w Katowicach"): that is no personal data and the analysis needs the court.
      const town = form.kind === "ADDRESS" && !/\d/u.test(form.text) && !STREET_MARK.test(form.text);
      for (const match of text.matchAll(
        new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu")
      )) {
        if (town && institutionTown(text, match.index!, match.index! + match[0].length)) continue;
        autoSpans.push({
          start: match.index!,
          end: match.index! + match[0].length,
          kind: form.kind,
          value: match[0],
          confidence: 1,
          source: "AUTO"
        });
        if (form.entity) propagatedEntities.set(`${form.kind}\u0000${match[0]}`, form.entity);
      }
    }

    // A number the register names with a note (one digit off its REGON, an account read with
    // errors) keeps the note: the same span found by its label alone carries none.
    for (const noted of autoSpans.filter((span) => span.uncertain && (span.kind === "REGON" || span.kind === "KRS" || span.kind === "IBAN"))) {
      for (let index = autoSpans.length - 1; index >= 0; index -= 1) {
        const other = autoSpans[index]!;
        if (other !== noted && !other.uncertain && other.start === noted.start && other.end === noted.end) autoSpans.splice(index, 1);
      }
    }
    // A firm protected on another page (its NIP and register data were there): its name here
    // too, as the same firm; a recognized span running past it is cut off below.
    for (const { name, canonical, legalForm } of this.vault.knownOrganizationNames()) {
      // An older case key holds "Spółdzielnia Mieszkaniowa" as a firm (a part of a register's name): not masked.
      if (isKindOfFirm(name)) continue;
      const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/gu, "\\s+");
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"))) {
        if (match[0] === match[0].toLocaleLowerCase("pl")) continue;
        autoSpans.push({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON", value: match[0], confidence: 1, source: "AUTO" });
        if (!registryFirms.has(match[0])) registryFirms.set(match[0], legalForm);
        // The firm's own name: one token whatever the case it is written in (no note).
        if (!registryCanonical.has(match[0])) registryCanonical.set(match[0], { name: canonical, note: "" });
      }
    }
    // An identifier protected on another page (a KRS after its label on page 2, alone on
    // page 3): the same digits in any grouping, the same text for the others.
    for (const { kind, value } of this.vault.knownIdentifierValues()) {
      const digits = value.replace(/\D/gu, "");
      const pattern =
        digits.length >= 6 && !/\p{L}{2}/u.test(value.replace(/^PL/u, ""))
          ? digits.split("").join("[ \\u00a0-]?")
          : value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:PL\\s?)?${pattern}(?![\\p{L}\\p{N}])`, "gu"))) {
        autoSpans.push({ start: match.index!, end: match.index! + match[0].length, kind, value: match[0], confidence: 1, source: "AUTO" });
      }
    }
    // A postal code of a protected address also where it stands apart ("w Katowicach 40-847
    // przy ul. ..."): it narrows the address down.
    const codes = new Set(
      [...autoSpans.filter((span) => span.kind === "ADDRESS").map((span) => span.value), ...this.vault.knownEntityForms().filter((form) => form.kind === "ADDRESS").map((form) => form.text)]
        .flatMap((value) => value.match(/\b\d{2}-\d{3}\b/gu) ?? [])
    );
    for (const code of codes) {
      for (const match of text.matchAll(new RegExp(`(?<![\\p{N}-])${code}(?![\\p{N}-])`, "gu"))) {
        autoSpans.push({ start: match.index!, end: match.index! + match[0].length, kind: "ADDRESS", value: match[0], confidence: 0.9, source: "AUTO" });
      }
    }

    if (this.namedEntities) {
      const named =
        await this.namedEntities.recognize(text);
      // A name hyphenated at a line end ("Kowal-⏎skiego"): read once more with the word whole;
      // only a name across such a break is taken from that reading.
      if (/\p{L}-[ \t]*\r?\n[ \t]*\p{Ll}/u.test(text)) {
        const view = joinLines(text, "spaced");
        if (view) {
          for (const recognized of await this.namedEntities.recognize(view.text)) {
            if (recognized.kind !== "PERSON") continue;
            const range = originalRange(view, text, recognized.start, recognized.end);
            if (!range || !/\p{L}-[ \t]*\r?\n[ \t]*\p{Ll}/u.test(text.slice(range.start, range.end))) continue;
            autoSpans.push({ ...recognized, ...range, value: text.slice(range.start, range.end), source: "AUTO" });
          }
        }
      }
      for (const read of named) {
        const recognized = read.kind === "PERSON" ? belowLegalForm(text, read) : read;
        if (!recognized) continue;
        // A name never runs over a line: "Paweł Kania⏎os. Kosmonautów 86/9" (a heading
        // and the address under it) is the name; the address is found on its own.
        const lineEnd = recognized.kind === "PERSON" ? recognized.value.indexOf("\n") : -1;
        // A role heading on the first line ("Radców Prawnych⏎Nowak Lis"): the name is below.
        const heading = lineEnd > 0 && roleHeading(recognized.value.slice(0, lineEnd));
        const below = heading ? recognized.value.slice(lineEnd + 1).split("\n")[0]!.trim() : "";
        // A given name at the end of a line and the surname opening the next ("Adwokata
        // Andrzeja⏎Zawadzkiego z Kancelarii"): one name; an address below is no part of it.
        const wrapped =
          lineEnd > 0 &&
          !heading &&
          /^\p{Lu}\p{Ll}+$/u.test(recognized.value.slice(0, lineEnd).trim()) &&
          /^\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?$/u.test(recognized.value.slice(lineEnd + 1).trim()) &&
          !STREET_MARK.test(` ${recognized.value.slice(lineEnd + 1)} `);
        const found =
          heading
            ? { ...recognized, start: recognized.start + recognized.value.indexOf(below, lineEnd + 1), value: below }
            : lineEnd > 0 && !wrapped
              ? { ...recognized, end: recognized.start + lineEnd, value: recognized.value.slice(0, lineEnd).trimEnd() }
              : recognized;
        if (lineEnd > 0) found.end = found.start + found.value.length;
        if (!found.value) continue;
        if (found.kind === "PERSON") {
          // "Sz. P.", "Szan. Pani": a form of address, not a name.
          if (/^(?:Od|Do|DW|Dw|UDW|Temat|From|To|Cc|Bcc)$/u.test(found.value.trim()) && /^\s*:/u.test(text.slice(found.end, found.end + 3))) continue;
          if (/^(?:Sz(?:an)?\.?\s*P(?:\.|an|ani|aństwo)?|P\.|Pan|Pani|Państwo)\.?$/u.test(found.value.trim())) continue;
          // "Katowice, dnia 4 czerwca", "Katowice, 01.01.2023": the place of a letter's date line.
          const after = text.slice(found.end, found.end + 24);
          const lineStart = found.start === 0 || text[found.start - 1] === "\n";
          if (lineStart && !/\s/u.test(found.value) && /^\s*,\s*(?:dnia\s+)?\d/u.test(after)) continue;
          // The name of a firm from the register is the register's span: a recognized span that
          // runs past it takes words of the sentence with it ("Pomiędzy Lumen Park Global").
          const firm = autoSpans.find(
            (span) => registryFirms.has(span.value) && span.start < found.end && found.start < span.end && (found.start !== span.start || found.end !== span.end)
          );
          if (firm) continue;
        }
        // A double surname the recognizer cut at the hyphen ("Nicole Brzezińska" of "Nicole Brzezińska-Król").
        if (found.kind === "PERSON") {
          const rest = /^-\p{Lu}\p{Ll}+/u.exec(text.slice(found.end, found.end + 40));
          if (rest) {
            found.end += rest[0].length;
            found.value = text.slice(found.start, found.end);
          }
        }
        // "Bank", "Rada Gminy": an institution; "Najemca Jan Kowalski": the name only.
        const span = found.kind === "PERSON" ? personPart(text, found) : found;
        if (
          span &&
          text.slice(
            span.start,
            span.end
          ) === span.value
        ) {
          autoSpans.push({
            ...span,
            source: "AUTO"
          });
        }
      }
    }

    const byRegister = new Set<string>();
    // Names by the PESEL registers in every text (pesel-names.ts), not only when the gazetteer is
    // down: a pair no recognizer saw ("Li Wei"), or a name of which one took a part ("Thi Lan" of
    // "Tran Thi Lan").
    for (const span of detectPeselNames(text)) {
      const touching = autoSpans.filter((other) => other.start < span.end && span.start < other.end);
      if (touching.every((other) => other.kind === "PERSON" && !firms.includes(other as (typeof firms)[number]) && !registryFirms.has(other.value) &&
        other.start >= span.start && other.end <= span.end && other.value.length < span.value.length)) {
        for (const other of touching) autoSpans.splice(autoSpans.indexOf(other), 1);
        autoSpans.push(span);
        // Also as a heading in capitals, found from it below.
        byRegister.add(span.value).add(span.value.toLocaleUpperCase("pl"));
      }
    }

    for (const span of detectNameHandles(text)) {
      if (!autoSpans.some((other) => other.start < span.end && span.start < other.end)) autoSpans.push(span);
    }

    // A name in spaced letters (letterhead, OCR): "M I C H A Ł W I A T R A K" (spaced-names.ts).
    for (const span of detectSpacedNames(text)) {
      if (!autoSpans.some((other) => other.start < span.end && span.start < other.end)) autoSpans.push(span);
    }

    // A maiden name after "z d." / "z domu" ("Anna Nowak z d. Kot"): a person, whatever the word.
    for (const match of text.matchAll(/(?<![\p{L}])z\s*(?:d\.|domu)\s+(\p{Lu}[\p{L}'’]+(?:-\p{Lu}[\p{L}'’]+)?)/gu)) {
      const start = match.index! + match[0].length - match[1]!.length;
      autoSpans.push({ start, end: start + match[1]!.length, kind: "PERSON", value: match[1]!, confidence: 0.95, source: "AUTO" });
    }

    // A firm name read after a prefix may run into its owner's name ("P.H.U. Marex Marek
    // Nowak"): the firm ends where a recognized person starts; the person keeps its own token.
    // A name before a legal form is the firm whole: "Zawadzki Rak Spółka Komandytowa" keeps
    // "Zawadzki Rak" as one element, though both words are also surnames.
    for (const firm of firms) {
      if (firm.legalForm) continue;
      const owner = autoSpans
        .filter((span) => span.kind === "PERSON" && !firms.includes(span) && span.start > firm.start && span.start < firm.end && span.end >= firm.end)
        .sort((a, b) => a.start - b.start)[0];
      if (!owner) continue;
      const value = text.slice(firm.start, owner.start).trimEnd();
      firm.end = firm.start + value.length;
      firm.value = value;
    }
    for (let index = autoSpans.length - 1; index >= 0; index -= 1) {
      const span = autoSpans[index]!;
      if (firms.includes(span as (typeof firms)[number]) && !/\p{L}{2}/u.test(span.value)) autoSpans.splice(index, 1);
    }

    // A firm read before its legal form may take the words before its name ("Pomiędzy Human
    // Park Global Sp. z o.o.", "(dalej „Rozporządzenie”) Lumen Park Sp. z o.o."): a name the
    // register or another page gave that ends the span is the firm.
    for (const firm of firms) {
      const known = autoSpans
        .filter((span) => span !== firm && registryFirms.has(span.value) && span.end === firm.end && span.start > firm.start)
        .sort((a, b) => a.start - b.start)[0];
      if (!known) continue;
      firm.start = known.start;
      firm.value = known.value;
    }

    // The bare surname of a person recognized in this text, written with a capital inside a
    // sentence ("spotkał się z Lis", "Lis" also being a common noun the recognizer skips).
    const surnames = new Set(
      autoSpans
        .filter((span) => span.kind === "PERSON" && /\s/u.test(span.value) && !isShouting(span.value))
        .map((span) => span.value.split(/\s+/u).at(-1)!)
        .filter((surname) => /^\p{Lu}\p{Ll}{2,}(?:-\p{Lu}\p{Ll}+)?$/u.test(surname))
    );
    for (const surname of surnames) {
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}.-])${surname}(?![\\p{L}\\p{N}-])`, "gu"))) {
        const before = text.slice(Math.max(0, match.index! - 3), match.index!);
        if (/(?:^|[.!?]\s*|\n\s*)$/u.test(before) && !/\p{L}\s$/u.test(before)) continue;
        autoSpans.push({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON", value: match[0], confidence: 0.9, source: "AUTO" });
      }
    }

    // A name recognized in the text also protects its all-caps spelling in the same text
    // ("NICOLE BARAN" in a heading above "Nicole Baran"): NER misses names in capitals.
    const shoutedNames = new Set<string>();
    for (const found of [...autoSpans]) {
      if (found.kind !== "PERSON" || !/\s/u.test(found.value) || isShouting(found.value)) continue;
      const shouted = found.value.toLocaleUpperCase("pl");
      if (shoutedNames.has(shouted)) continue;
      shoutedNames.add(shouted);
      if (!text.includes(shouted)) continue;
      const escaped = shouted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"))) {
        autoSpans.push({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON", value: match[0], confidence: 1, source: "AUTO" });
      }
    }

    await nextTurn();
    const communities = housingCommunityNames(text);
    const autoAllowed = autoSpans.filter(
      (span) =>
        !(span.kind === "ADDRESS" && institutionAddress(text, span.start, span.value)) &&
        !((span.kind === "ADDRESS" || span.kind === "PERSON") && communities.some((name) => span.start >= name.start && span.end <= name.end)) &&
        !keep.some((item) => overlaps(span, item)) &&
        !labelDirectives.some(
          (item) => overlaps(span, item)
        ) &&
        !manualPseudonyms.some(
          (item) => overlaps(span, item)
        )
    );

    const findings = nonOverlapping([
      ...manualPseudonyms,
      ...autoAllowed
    ]);
    // A dash or hyphen at a name's edge is punctuation, not part of the name ("adw. Andrzej
    // Zawadzki- pełnomocnictwo" in a hearing record): it came back as "Zawadzkiego-" in answers.
    for (let index = 0; index < findings.length; index += 1) {
      const finding = findings[index]!;
      if (finding.kind !== "PERSON" || finding.source === "USER") continue;
      const tail = /[\s\-\u2010-\u2015]+$/u.exec(finding.value)?.[0] ?? "";
      const head = /^[\s\-\u2010-\u2015]+/u.exec(finding.value)?.[0] ?? "";
      if (!tail && !head) continue;
      const value = finding.value.slice(head.length, finding.value.length - tail.length);
      if (value.length < 2) continue;
      findings[index] = { ...finding, value, start: finding.start + head.length, end: finding.end - tail.length };
    }
    const publicFindings: PseudonymizationFinding[] = [];

    // Canonical identity and paradigm of every person mention. Without the
    // morphology engine tokens fall back to exact-surface identity.
    // Canonical identity and paradigm of every person and address mention,
    // keyed by kind and surface. Without the morphology engine tokens fall back
    // to exact-surface identity.
    const entities =
      new Map<string, PersonEntity>(propagatedEntities);
    // An inflected mention ("z Transkomem") shares the firm's canonical name and so its token.
    for (const firm of firms) entities.set(`PERSON\u0000${firm.value}`, organizationEntity(firm.canonical ?? firm.value, firm.legalForm));
    for (const [value, legalForm] of registryFirms) {
      const canonical = registryCanonical.get(value)?.name;
      if (canonical || !entities.has(`PERSON\u0000${value}`)) entities.set(`PERSON\u0000${value}`, organizationEntity(canonical ?? value, legalForm));
    }
    // The user's "Firma" marks: the firm's identity, with the legal form written next to it.
    for (const item of manual) {
      if (item.action !== "PSEUDONYMIZE" || item.kind !== "FIRM") continue;
      const value = text.slice(item.start, item.end);
      entities.set(`PERSON\u0000${value}`, organizationEntity(value, firmContext(text, item.start, item.end)?.legalForm));
    }
    // Surfaces written after "państwo", "małżonkowie", a plural role...: a family.
    const plural = new Set(
      findings
        .filter((finding) => finding.kind === "PERSON")
        .filter((finding) => {
          const previous = /([\p{L}]+)\s*$/u.exec(text.slice(Math.max(0, finding.start - 30), finding.start));
          return previous && GROUP_WORDS.has(previous[1]!.toLocaleLowerCase("pl"));
        })
        .map((finding) => finding.value)
    );
    const analyse = async (
      kind: PiiKind,
      run: ((surfaces: string[]) => Promise<Array<PersonEntity | null>>) | undefined
    ) => {
      if (!run) return;
      const surfaces = [
        ...new Set(
          findings
            .filter((finding) => finding.kind === kind)
            .map((finding) => finding.value)
            .filter((value) => !entities.has(`${kind}\u0000${value}`))
        )
      ];
      if (surfaces.length === 0) return;
      try {
        const analysed = await run(surfaces);
        surfaces.forEach((surface, index) => {
          const entity = analysed[index];
          if (entity) entities.set(`${kind}\u0000${surface}`, entity);
        });
      } catch (error) {
        process.stderr.write(
          `${kind}_MORPHOLOGY_DEGRADED:${error instanceof Error ? error.message : String(error)}\n`
        );
      }
    };
    if (this.morphology) {
      const morphology = this.morphology;
      await analyse("PERSON", (surfaces) =>
        morphology.analyze(surfaces, surfaces.map((surface) => {
          if (plural.has(surface)) return { numberHint: "pl" as const };
          const gender = roleGender(text, surface);
          const contextHint = originContext(text, surface);
          return gender || contextHint ? { ...(gender ? { genderHint: gender } : {}), ...(contextHint ? { contextHint } : {}) } : undefined;
        }))
      );
      await analyse(
        "ADDRESS",
        morphology.analyzeAddresses
          ? (surfaces) => morphology.analyzeAddresses!(surfaces)
          : undefined
      );
    }

    // A known person by surname alone or surname first ("Nowakowi", "Pan Wilk", "WILK JAN"):
    // the full name's token, so the model sees one person (surname-propagation.ts).
    {
      // Persons only: an address's last word ("40-847 Katowice") or a firm's ("Lumen Park") is
      // no surname, and a person sharing it would be read as ambiguous.
      // Also persons named in full only on another page ("Park Juneyoung" here, "Juneyoung Park" there).
      // Read surname first, "Wilk Jan" would be a person of the surname "Jan".
      const surnameFirst = new Set(findings.map((item) => item.value).filter((value) => byRegister.has(value) && !peselNameKind(value.split(/\s+/u)[0]!).given));
      const known = [
        ...new Set([
          ...[...entities].filter(([key, entity]) => key.startsWith("PERSON\u0000") && entity.type !== "organization" && !surnameFirst.has(key.slice(7))).map(([, entity]) => entity),
          ...this.vault.knownEntityForms().filter((form) => form.kind === "PERSON" && form.entity && form.entity.type !== "organization").map((form) => form.entity!)
        ])
      ];
      const singleWordPerson = (item: PiiSpan) => item.kind === "PERSON" && !/\s/u.test(item.value.trim());
      // A span of the registers alone is no identity: "Wilk Jan" of a list is the known "Jan Wilk".
      // Marked once per character: asked for every mention of every surname in the text.
      const occupied = new Uint8Array(text.length + 1);
      for (const item of [...keep, ...labelDirectives, ...findings.filter((item) => !singleWordPerson(item) && !byRegister.has(item.value))]) occupied.fill(1, item.start, item.end);
      const blocked = (start: number, end: number) => {
        for (let at = start; at < end; at += 1) if (occupied[at]) return true;
        return false;
      };
      for (const mention of surnameMentions(text, known, blocked)) {
        const same = findings.find((item) => item.kind === "PERSON" && item.start === mention.start && item.end === mention.end);
        // A longer mention ("Nowak Piotr") takes the place of a lone surname found inside it,
        // which would leave the given name in clear text under another token.
        const inside = findings.filter(
          (item) => item !== same && singleWordPerson(item) && item.source !== "USER" && item.start >= mention.start && item.end <= mention.end
        );
        for (const item of inside) findings.splice(findings.indexOf(item), 1);
        if (!same && findings.some((item) => overlaps(mention, item))) continue;
        if (!same) {
          findings.push({
            start: mention.start,
            end: mention.end,
            kind: "PERSON",
            value: mention.value,
            confidence: 0.9,
            source: "AUTO",
            ...(mention.ambiguous ? { ambiguous: true } : {})
          });
        }
        entities.set(`PERSON\u0000${mention.value}`, mention.entity);
      }
    }

    await nextTurn();
    // Per mention: a firm named after a person, a family the recognizer
    // missed ("małżonkowie Kowalscy") and given names that share the next
    // person's surname ("Piotrowi i Marii Nowakom"). New mentions are added
    // only when the dictionary confirms them.
    const byFinding = new Map<PiiSpan, PersonEntity>();
    // A sole trader's firm named after the person ("pod firmą Jan Nowak Usługi Remontowe"): the
    // name is the person named outside the firm too ("Powód Jan Nowak"), one token for both.
    const namedAlone = new Set(
      findings
        .filter((finding) => finding.kind === "PERSON" && !firmContext(text, finding.start, finding.end))
        .map((finding) => finding.value)
    );
    for (const finding of findings) {
      if (finding.kind !== "PERSON" || finding.source === "USER") continue;
      const firm = firmContext(text, finding.start, finding.end);
      if (firm && !firm.legalForm && namedAlone.has(finding.value)) continue;
      if (firm) {
        const canonical = registryCanonical.get(finding.value)?.name ?? (finding as FirmSpan).canonical ?? finding.value;
        byFinding.set(finding, organizationEntity(canonical, firm.legalForm));
      }
    }
    if (this.morphology) {
      const morphology = this.morphology;
      const taken = (start: number, end: number) =>
        [...keep, ...labelDirectives, ...findings].some((item) => overlaps({ start, end }, item));
      const analyseSafely = async (surfaces: string[], hints?: Array<{ numberHint: "pl" } | undefined>) => {
        try {
          return await morphology.analyze(surfaces, hints);
        } catch (error) {
          process.stderr.write(`PERSON_MORPHOLOGY_DEGRADED:${error instanceof Error ? error.message : String(error)}\n`);
          return surfaces.map(() => null);
        }
      };

      const families: PiiSpan[] = [];
      for (const match of text.matchAll(/(?<![\p{L}])(\p{L}+)\s+(\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?)(?![\p{L}])/gu)) {
        if (!GROUP_WORDS.has(match[1]!.toLocaleLowerCase("pl"))) continue;
        const start = match.index! + match[0].length - match[2]!.length;
        const end = start + match[2]!.length;
        if (!taken(start, end)) families.push({ start, end, kind: "PERSON", value: match[2]!, confidence: 0.9, source: "AUTO" });
      }
      if (families.length) {
        const analysed = await analyseSafely(families.map((span) => span.value), families.map(() => ({ numberHint: "pl" as const })));
        families.forEach((span, position) => {
          const entity = analysed[position];
          if (entity?.number !== "pl" || taken(span.start, span.end)) return;
          findings.push(span);
          entities.set(`PERSON\u0000${span.value}`, entity);
        });
      }

      const shared: Array<{ span: PiiSpan; surface: string; added: boolean }> = [];
      for (const finding of [...findings]) {
        const entity = entities.get(`PERSON\u0000${finding.value}`);
        if (finding.kind !== "PERSON" || byFinding.has(finding) || !entity?.warnings.includes("SHARED_SURNAME")) continue;
        const surname = finding.value.split(/\s+/).pop()!;
        let cursor = finding.start;
        for (let step = 0; step < 5; step += 1) {
          const before = text.slice(Math.max(0, cursor - 60), cursor);
          const match = /(?<![\p{L}])(\p{Lu}\p{Ll}+)\s*(?:,|\bi\b|\boraz\b)\s*$/u.exec(before);
          if (!match) break;
          const start = cursor - before.length + match.index;
          const end = start + match[1]!.length;
          const existing = findings.find((item) => item.start === start && item.end === end && item.kind === "PERSON");
          if (!existing && taken(start, end)) break;
          shared.push({
            span: existing ?? { start, end, kind: "PERSON", value: match[1]!, confidence: 0.9, source: "AUTO" },
            surface: `${match[1]} ${surname}`,
            added: !existing
          });
          cursor = start;
        }
      }
      if (shared.length) {
        const analysed = await analyseSafely(shared.map((item) => item.surface));
        shared.forEach((item, position) => {
          const entity = analysed[position];
          // Only a name SGJP knows as a given name gets the shared surname.
          if (!entity?.warnings.includes("SHARED_SURNAME")) return;
          if (item.added) {
            if (taken(item.span.start, item.span.end)) return;
            findings.push(item.span);
          }
          byFinding.set(item.span, entity);
        });
      }
      findings.sort((a, b) => a.start - b.start);
    }

    await nextTurn();
    // A firm's name whole or not at all (firm-names.ts wholeFirmName): a mention inside a trade
    // chain grows to the chain, or, of common words only, is not masked.
    for (let index = findings.length - 1; index >= 0; index -= 1) {
      const finding = findings[index]!;
      // A firm the firm rules found (legal form, business prefix) is already its whole name.
      if (finding.kind !== "PERSON" || finding.source === "USER" || firms.some((firm) => firm.start === finding.start && firm.end === finding.end)) continue;
      const whole = wholeFirmName(text, finding, mayBePersonName);
      if (whole === undefined) continue;
      if (whole === null) {
        findings.splice(index, 1);
        continue;
      }
      if (whole.start === finding.start && whole.end === finding.end) continue;
      // Another finding in the chain (an owner's name after the firm's): the mention stays as found.
      if (findings.some((other) => other !== finding && other.start < whole.end && whole.start < other.end)) continue;
      finding.start = whole.start;
      finding.end = whole.end;
      finding.value = text.slice(whole.start, whole.end);
    }
    findings.sort((a, b) => a.start - b.start);

    // One person, one token: a mention the morphology read as another person ("MICHAL
    // KOWALCZYK" without its mark, "MICHAŁKOWALCZYK" without the space, "Michałem Kowalczyk" with
    // the surname not inflected, "Junreyoung Park" with a letter misread) is the person known
    // from this document (person-identity.ts).
    const addressedAs = new Map<PiiSpan, string>();
    {
      const known = [
        ...new Set([
          ...this.vault.knownPersons(),
          ...[...entities].filter(([key, entity]) => key.startsWith("PERSON\u0000") && entity.type !== "organization").map(([, entity]) => entity)
        ])
      ];
      // The persons compared stay the same through the loop: one answer per spelling and reading.
      const answers = new Map<PersonEntity | undefined, Map<string, ReturnType<typeof samePerson>>>();
      const personOf = (value: string, own: PersonEntity | undefined) => {
        let byValue = answers.get(own);
        if (!byValue) answers.set(own, (byValue = new Map()));
        let same = byValue.get(value);
        if (same === undefined) byValue.set(value, (same = samePerson(value, own, known)));
        return same;
      };
      for (const finding of findings) {
        if (finding.kind !== "PERSON" || finding.source === "USER") continue;
        const own = byFinding.get(finding) ?? entities.get(`PERSON\u0000${finding.value}`);
        if (own?.type === "organization") continue;
        // "Pani Oksano" in a letter to Oksana Kravchuk: the one person of the case with this given name.
        const addressed = addressedByGivenName(text, finding, own, known);
        if (addressed) {
          byFinding.set(finding, addressed);
          // Known by the full name only: the given name must not join another person to the token later.
          addressedAs.set(finding, addressed.canonical);
          continue;
        }
        const same = personOf(finding.value, own);
        if (!same) continue;
        // The mention's own reading joins the person's token; the clearer one becomes its paradigm.
        byFinding.set(finding, own && this.vault.mergePerson(same.entity, own) ? own : same.entity);
        if (same.uncertain && !finding.uncertain) finding.uncertain = same.uncertain;
      }
    }

    // One firm, one token in every case form: "Stolarnię Jarzębina" in a sentence is the
    // "Stolarnia Jarzębina" of the contract (Morfeusz; live 2026-12-24: two symbols, and the
    // model reported that the debit note named another company).
    if (this.morphology?.analyzeFirms) {
      const firmOf = (finding: PiiSpan) => {
        const entity = finding.kind === "PERSON" ? byFinding.get(finding) ?? entities.get(`PERSON\u0000${finding.value}`) : undefined;
        return entity?.type === "organization" ? entity : undefined;
      };
      const names = [...new Set(findings.map((finding) => firmOf(finding)?.canonical).filter((name): name is string => Boolean(name)))];
      try {
        const read = new Map((await this.morphology.analyzeFirms(names)).map((entity, index) => [names[index]!, entity]));
        for (const finding of findings) {
          const own = firmOf(finding);
          const declined = own && read.get(own.canonical);
          if (declined) byFinding.set(finding, { ...declined, type: "organization", ...(own.legalForm ? { legalForm: own.legalForm } : {}) });
        }
      } catch (error) {
        process.stderr.write(`FIRM_MORPHOLOGY_DEGRADED:${error instanceof Error ? error.message : String(error)}\n`);
      }
    }

    // Without the morphology (Morfeusz down) a person has no entity yet: mentions with the same
    // letters (case, marks and spaces aside: "M I C H A Ł W I A T R A K", "MICHAŁ WIATRAK",
    // "Michał Wiatrak") still share one token, keyed by the clearest spelling (2026-12-01).
    const sameLetters = new Map<string, string>();
    const letters = (value: string) => value.replace(/ł/gu, "l").replace(/Ł/gu, "L").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pl").replace(/[^\p{L}]/gu, "");
    const clearer = (a: string, b: string) => (/\p{Ll}/u.test(b) && !/\p{Ll}/u.test(a)) || (!/\p{L} \p{L} \p{L}/u.test(b) && /\p{L} \p{L} \p{L}/u.test(a)) ? b : a;
    for (const finding of findings) {
      if (finding.kind !== "PERSON" || byFinding.has(finding)) continue;
      const key = letters(finding.value);
      if (key.length < 6) continue;
      sameLetters.set(key, sameLetters.has(key) ? clearer(sameLetters.get(key)!, finding.value) : finding.value);
    }
    const vaultValue = (finding: { kind: PiiKind; value: string }) =>
      finding.kind === "PERSON" ? sameLetters.get(letters(finding.value)) ?? finding.value : finding.value;

    // Numbers in the order of the text: a conversation that only grows keeps them, so the provider's cache of its
    // earlier turns keeps matching (numbered from the end, a new name renumbered all: live pleading 2026-12-22).
    for (const finding of findings) {
      this.vault.getOrCreate(
        finding.kind,
        addressedAs.get(finding) ?? (byFinding.has(finding) ? finding.value : vaultValue(finding)),
        byFinding.get(finding) ?? entities.get(`${finding.kind}\u0000${finding.value}`)
      );
    }
    // Joined once at the end, not the whole text copied for every finding.
    const pieces: string[] = [];
    let written = text.length;
    for (
      let index = findings.length - 1;
      index >= 0;
      index -= 1
    ) {
      const finding = findings[index]!;
      const token = this.vault.getOrCreate(
        finding.kind,
        addressedAs.get(finding) ?? (byFinding.has(finding) ? finding.value : vaultValue(finding)),
        byFinding.get(finding) ?? entities.get(`${finding.kind}\u0000${finding.value}`)
      );
      pieces.push(text.slice(finding.end, written), token);
      written = finding.start;
      const entity = byFinding.get(finding) ?? entities.get(`${finding.kind}\u0000${finding.value}`);
      publicFindings.push({
        token,
        kind: finding.kind,
        ...(entity?.type === "organization" ? { firm: registryFirms.has(finding.value) ? "REGISTRY" as const : "TEXT" as const } : {}),
        start: finding.start,
        end: finding.end,
        source: finding.source ?? "AUTO",
        ...(finding.label
          ? { label: finding.label }
          : {}),
        ...(finding.uncertain && finding.source !== "USER"
          ? { uncertain: finding.uncertain }
          // Kept when the firm rule, not the register, gave the span.
          : registryCanonical.get(finding.value)?.note && finding.source !== "USER"
            ? { uncertain: registryCanonical.get(finding.value)!.note }
          : finding.ambiguous && finding.kind === "PERSON" && finding.source !== "USER" && entity
            ? { uncertain: `nazwisko osoby ${entity.canonical} czy słowo pospolite?` }
            : {})
      });
    }

    pieces.push(text.slice(0, written));
    const output = pieces.reverse().join("");

    publicFindings.reverse();
    const counts: Partial<Record<PiiKind, number>> = {};
    for (const finding of publicFindings) {
      counts[finding.kind] =
        (counts[finding.kind] ?? 0) + 1;
    }

    return {
      text: output,
      findings: publicFindings,
      annotations,
      keptRanges: keep.map((item) => ({
        start: item.start,
        end: item.end
      })),
      counts
    };
  }

  deanonymize(text: string): string {
    return this.vault.deanonymize(text);
  }
}

/**
 * Leak test of the outgoing text (as in a pre-send tightness check): a value the
 * pseudonymizer replaced must not survive anywhere else in the protected text
 * (a second occurrence the recognizer missed). Every remaining occurrence is
 * replaced by the same token, so the answer still restores it. Values shorter
 * than 3 characters are skipped (they also occur inside ordinary words).
 */
const INSTITUTION_SEAT =
  /(?:Sąd\p{L}*|Prokuratur\p{L}*|Urz[ąę]d\p{L}*|Komend\p{L}*|Izb\p{L}*|Trybunał\p{L}*|Starost\p{L}*|Inspektorat\p{L}*|Zakład\p{L}*\s+Ubezpiecze\p{L}*|Okręgow\p{L}*\s+Rad\p{L}*|Rad\p{L}*\s+(?:Adwokack|Radc)\p{L}*)(?:\s+[\p{L}.]+){0,4}?\s+(?:w|we)\s+$/u;

export function sealResidualValues(
  original: string,
  protectedText: string,
  findings: ReadonlyArray<Pick<PseudonymizationFinding, "start" | "end" | "token">>
): { text: string; sealed: number } {
  const byValue = new Map<string, string>();
  for (const finding of findings) {
    const value = original.slice(finding.start, finding.end).trim();
    if (value.length >= 3 && !byValue.has(value)) byValue.set(value, finding.token);
  }
  let text = protectedText;
  let sealed = 0;
  // Longest values first: "Jan Kowalski" before "Kowalski".
  for (const [value, token] of [...byValue.entries()].sort((a, b) => b[0].length - a[0].length)) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu");
    const place = token.startsWith("[PII:ADDRESS:");
    text = text.replace(pattern, (match, offset: number, whole: string) => {
      // A town of an address also names courts and offices ("Prokuratura Rejonowa w Tarnowie"):
      // the institution's seat stays readable (2026-12-15 TERYT test).
      if (place && INSTITUTION_SEAT.test(whole.slice(Math.max(0, offset - 80), offset))) return match;
      sealed += 1;
      return token;
    });
  }
  return { text, sealed };
}
