import { isIP } from "node:net";
import type { PiiKind, PiiSpan } from "./pseudonymizer.js";

/**
 * Deterministic detectors for identification numbers. Every number with a
 * checksum is validated, so ordinary numbers (amounts, case numbers, article
 * numbers) are not taken for identifiers; numbers without a checksum
 * (KRS, birth date, registration plate, policy, 9-digit phone) need their context word.
 */

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

function weighted(raw: string, weights: number[]): number {
  return weights.reduce((sum, weight, index) => sum + weight * Number(raw[index]), 0);
}

export function validPesel(value: string): boolean {
  const raw = digits(value);
  if (!/^\d{11}$/.test(raw)) return false;
  const month = Number(raw.slice(2, 4)) % 20;
  const day = Number(raw.slice(4, 6));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  return (10 - (weighted(raw, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10 === Number(raw[10]);
}

/** Sex from a PESEL (10th digit: even = female), and its date of birth; null when the number is invalid. */
export function peselFacts(value: string): { sex: "f" | "m"; birthDate: string } | null {
  const raw = digits(value);
  if (!validPesel(raw)) return null;
  const monthCode = Number(raw.slice(2, 4));
  const century = [1900, 2000, 2100, 2200, 1800][Math.floor(monthCode / 20)]!;
  const year = century + Number(raw.slice(0, 2));
  const month = String(monthCode % 20).padStart(2, "0");
  return { sex: Number(raw[9]) % 2 === 0 ? "f" : "m", birthDate: `${year}-${month}-${raw.slice(4, 6)}` };
}

export function validNip(value: string): boolean {
  const raw = digits(value);
  if (!/^\d{10}$/.test(raw) || /^0{10}$/.test(raw)) return false;
  return weighted(raw, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(raw[9]);
}

export function validRegon(value: string): boolean {
  const raw = digits(value);
  if (/^0+$/.test(raw)) return false;
  if (raw.length === 9) {
    return (weighted(raw, [8, 9, 2, 3, 4, 5, 6, 7]) % 11) % 10 === Number(raw[8]);
  }
  if (raw.length === 14) {
    return validRegon(raw.slice(0, 9)) &&
      (weighted(raw, [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]) % 11) % 10 === Number(raw[13]);
  }
  return false;
}

export function validIban(value: string): boolean {
  let compact = value.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{26}$/.test(compact)) compact = "PL" + compact;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact)) return false;
  if (compact.startsWith("PL") && compact.length !== 28) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const code = /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function letterValue(char: string): number {
  return /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 55;
}

/** Polish ID card: ABC123456, first digit is the check digit. */
export function validIdCard(value: string): boolean {
  const compact = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{3}\d{6}$/.test(compact)) return false;
  const weights = [7, 3, 1, 9, 7, 3, 1, 7, 3];
  const sum = [...compact].reduce((acc, char, index) => acc + weights[index]! * letterValue(char), 0);
  return sum % 10 === 0;
}

/** Polish passport: AB1234567, first digit is the check digit. */
export function validPassport(value: string): boolean {
  const compact = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{7}$/.test(compact)) return false;
  const weights = [7, 3, 9, 1, 7, 3, 1, 7, 3];
  const values = [...compact].map(letterValue);
  const check = values[2]!;
  const sum = values.reduce((acc, item, index) => (index === 2 ? acc : acc + weights[index]! * item), 0);
  return sum % 10 === check;
}

const LAND_REGISTRY_VALUES = "0123456789XABCDEFGHIJKLMNOPRSTUWYZ";

/** Land and mortgage register number: WA1M/00012345/6. */
export function validLandRegistry(value: string): boolean {
  const match = /^([A-Z]{2}\d[A-Z])\/(\d{8})\/(\d)$/.exec(value.toUpperCase());
  if (!match) return false;
  const chars = [...(match[1]! + match[2]!)];
  const weights = [1, 3, 7];
  let sum = 0;
  for (let index = 0; index < chars.length; index += 1) {
    const valueOf = LAND_REGISTRY_VALUES.indexOf(chars[index]!);
    if (valueOf < 0) return false;
    sum += valueOf * weights[index % 3]!;
  }
  return sum % 10 === Number(match[3]);
}

export function validLuhn(value: string): boolean {
  const raw = digits(value);
  if (raw.length < 13 || raw.length > 19) return false;
  let sum = 0;
  for (let index = 0; index < raw.length; index += 1) {
    let digit = Number(raw[raw.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

const MONTHS =
  "stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia";
const DATE = `(?:\\d{1,2}[.\\-/]\\d{1,2}[.\\-/](?:19|20)\\d{2}|\\d{1,2}\\s+(?:${MONTHS})\\s+(?:19|20)\\d{2}|(?:19|20)\\d{2}-\\d{2}-\\d{2})(?:\\s*r\\.)?`;

// A town of one to three capitalised words: "Tarnowie", "Nowym Sączu", "Kędzierzynie-Koźlu",
// "Nowym Mieście nad Wartą".
const TOWN = `\\p{Lu}[\\p{L}-]+(?:\\s+(?:(?:nad|pod)\\s+)?\\p{Lu}[\\p{L}-]+){0,2}`;

// GPS: a latitude and a longitude within range, with at least four decimals (a position to a few
// metres; "1.5, 2.5" is no position) or written with degrees.
function validCoordinates(value: string): boolean {
  const numbers = [...value.matchAll(/-?\d+(?:[.,]\d+)?/gu)].map((match) => Number(match[0].replace(",", ".")));
  if (numbers.length < 2) return false;
  if (/°/u.test(value)) return true;
  // "12.2024, 02.2025": months of a table, not a place.
  if ([...value.matchAll(/(\d{1,2})\.((?:19|20)\d\d)(?!\d)/gu)].filter((match) => Number(match[1]) >= 1 && Number(match[1]) <= 12).length >= 2) return false;
  const [lat, lon] = numbers;
  return Math.abs(lat!) <= 90 && Math.abs(lon!) <= 180;
}

// Between a document's name and its number: whose it is, "seria", "nr", "wydany przez ... o numerze".
const DOCUMENT_WORDS =
  "(?:[ \\t]+(?!(?:seri|nr|num|no|n°|№|decyzj|ustaw|wydano)\\p{L}*)[\\p{L}().-]{2,}){0,7}?[ \\t]*,?[ \\t]*(?:(?:o[ \\t]+)?(?:seri\\p{L}*|nr|numer\\p{L}*|number|no|n°|№|i)\\.?[ \\t]*(?::[ \\t]*)?){0,4}:?[ \\t]*";
const DOCUMENT_NUMBER = "((?!(?:UE|EU|RP)[ \\t]+(?:nr|№))(?:\\p{Lu}{1,2}[ -]?(?:nr|№)\\.?[ \\t]*|\\p{Lu}{1,3}[ -]?)?\\d[\\p{Lu}\\d]{4,10}|[\\p{Lu}]{1,2}\\d[\\p{Lu}\\d]{4,8})(?![\\p{L}\\d]|[.,/-]\\d|[ \\t]*(?:zł|PLN|EUR|USD|osob|osób|sztuk))";

/** Written in capitals and digits, at least five digits; "wydany 12052030" (a date) is no number. */
function documentNumber(value: string): boolean {
  const compact = value.replace(/nr\.?|№|[\s-]/giu, "");
  return compact === compact.toUpperCase() && (compact.match(/\d/gu)?.length ?? 0) >= 5 && compact.length >= 6;
}

type Detector = {
  kind: PiiKind;
  regex: RegExp;
  validate?: (value: string) => boolean;
  // Capture group holding the identifier when the pattern includes context.
  group?: number;
  // Words that must stand in the NEAR_CHARS before the match.
  near?: RegExp;
};
const NEAR_CHARS = 90;

/** 17 characters without I, O and Q, the serial number at the end in digits. */
export function validVin(value: string): boolean {
  const raw = value.toUpperCase().replace(/[\s-]/gu, "");
  return /^[A-HJ-NPR-Z0-9]{13}\d{4}$/u.test(raw) && /[A-Z]/u.test(raw.slice(0, 8)) && (raw.match(/\d/gu)?.length ?? 0) >= 5;
}
const VEHICLE_WORDS = /(?:pojazd|samoch[oó]d|ciągnik|ciagnik|naczep|przyczep|motocykl|motorower|ciężarów|autobus|\baut(?:o|a|em|u)\b|\brej\.|rejestracyjn|\bmark[iaąę]\b)/iu;

const DETECTORS: Detector[] = [
  { kind: "PESEL", regex: /(?<![\d-])\d{11}(?![\d-])/g, validate: validPesel },
  // Digits split by spaces or hyphens: "850 101 12345", "85 01 01 12345", a form
  // with one digit per box ("8 5 0 1 0 1 1 2 3 4 5" after joining PDF text items).
  {
    kind: "PESEL",
    regex: /(?<!\d[ \u00a0-]?)\d(?:[ \u00a0-]?\d){10}(?![ \u00a0-]?\d)/g,
    validate: (value) => /[ \u00a0-]/.test(value) && validPesel(value)
  },
  // After its label a PESEL is masked also when its check digit fails (a typo or OCR still
  // identifies the person; contract test 2026-11-08: "PESEL 44051401459" left in the clear).
  { kind: "PESEL", regex: /\bPESEL\s*(?:nr\.?|numer)?\s*:?\s*(\d{11})(?!\d)/gu, group: 1 },
  {
    kind: "NIP",
    regex: /(?<![\w-])(?:PL\s?)?(?:\d{3}-\d{3}-\d{2}-\d{2}|\d{3}-\d{2}-\d{2}-\d{3}|\d{3} \d{3} \d{2} \d{2}|\d{10})(?![\w-])/g,
    validate: validNip
  },
  // After its label a NIP is masked also when its check digit fails, as PESEL and REGON are
  // (contract test 2026-12-24: both parties' NIPs with a wrong check digit left in the clear).
  {
    kind: "NIP",
    regex: /\bNIP(?:[- ]UE)?\s*(?:nr\.?|numer)?\s*:?\s*((?:PL\s?)?(?:\d{3}-\d{3}-\d{2}-\d{2}|\d{3}-\d{2}-\d{2}-\d{3}|\d{3} \d{3} \d{2} \d{2}|\d{10}))(?![\w-])/gu,
    group: 1
  },
  { kind: "REGON", regex: /(?<![\d-])(?:\d{9}|\d{14})(?![\d-])/g, validate: validRegon },
  // After its label a REGON is masked also when its check digit fails (a typo in the
  // document, an OCR misreading): "REGON: 284106330" next to the register's 384106330.
  { kind: "REGON", regex: /\bREGON\s*(?:nr\.?|numer)?\s*:?\s*(\d{9}|\d{14})(?!\d)/g, group: 1 },
  {
    kind: "IBAN",
    regex: /(?<![\w])(?:[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?|\d{2}(?:[ -]?\d{4}){6})(?![\w])/g,
    validate: validIban
  },
  { kind: "EMAIL", regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  {
    kind: "PHONE",
    // "(032) 250 56 13" (trunk zero), "32 250-56-13" (mixed separators).
    regex: /(?<![\w+])(?:\+48[\s-]?)?(?:\d{3}[\s-]\d{3}[\s-]\d{3}|\(0?\d{2}\)\s?\d{3}[\s-]?\d{2}[\s-]?\d{2}|\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2})(?!\d)/g
  },
  {
    kind: "PHONE",
    regex: /(?:tel\.?|telefon\w*|kom\.?|komórk\w*|fax)\s*(?:nr\.?\s*)?:?\s*((?:\+48\s?)?\d{9})(?!\d)/gi,
    group: 1
  },
  // After "tel"/"fax" any grouping OCR leaves ("tel: 32250-56-13"): 9 digits, or 10 with a trunk zero.
  {
    kind: "PHONE",
    regex: /(?:tel\.?|telefon\w*|kom\.?|komórk\w*|fax)\s*(?:nr\.?\s*)?:?\s*((?:\+48[\s-]?)?\(?\d[\d\s()-]{7,16}\d)(?![\d-])/gi,
    group: 1,
    validate: (value) => {
      const digits = value.replace(/^\+48/u, "").replace(/\D/gu, "");
      return digits.length === 9 || (digits.length === 10 && digits.startsWith("0"));
    }
  },
  // "Zadzwonił z numeru 601234567", "SMS na numer ...": nine digits together, with the call named before the number.
  {
    kind: "PHONE",
    regex: /(?:dzwoni|telefon|komórk|\bsms|esemes|połącze|rozm[oó]w|whatsapp)[^\n.;]{0,60}?\b(?:nr|numer\w*)\.?\s*:?\s*([4-8]\d{8})(?!\d)/gi,
    group: 1
  },
  { kind: "PHONE", regex: /\+\d{2,3}[\s-]?\d{3}[\s-]?\d{3}[\s-]?\d{3,4}(?!\d)/g },
  { kind: "ID_CARD", regex: /(?<![\w])[A-Z]{3}\s?\d{6}(?![\w])/g, validate: validIdCard },
  // Named as an identity card ("nr dowodu ABC123456", "seria i numer"): masked also when its
  // check digit is wrong (a typo or OCR still identifies the person).
  {
    kind: "ID_CARD",
    regex: /(?:dow(?:ód|odu|odem|odzie)\s+osobist\p{L}*|nr\.?\s+dowodu|numer\s+dowodu|seri\p{L}*\s+i\s+(?:nr\.?|numer\p{L}*))\s*:?\s*(?:nr\.?\s*)?([A-Z]{3}\s?\d{6})(?![\w])/giu,
    group: 1
  },
  { kind: "PASSPORT", regex: /(?<![\w])[A-Z]{2}\s?\d{7}(?![\w])/g, validate: validPassport },
  // Named as a passport, of any country: masked whatever its pattern and check digit ("paszport ukraiński
  // nr FA 123456", "paszport Republiki Białorusi seria MP nr 1234567", "passport No. C01X00T47").
  {
    kind: "PASSPORT",
    regex: new RegExp(`(?<!\\p{L})(?:paszpor\\p{L}*|passport|reisepass|паспорт\\p{L}*|dokumen\\p{L}*\\s+podróży)${DOCUMENT_WORDS}${DOCUMENT_NUMBER}`, "giu"),
    group: 1,
    validate: documentNumber
  },
  // Papers of a foreigner: residence card, visa, a Union citizen's certificate, a temporary identity certificate.
  {
    kind: "ID_CARD",
    regex: new RegExp(
      `(?<!\\p{L})(?:kart\\p{L}*\\s+(?:sta[łl]ego\\s+)?pobytu|wiz(?:a|y|ę|ą|ie)|zaświadczeni\\p{L}*\\s+o\\s+zarejestrowaniu\\s+pobytu|tymczasow\\p{L}*\\s+zaświadczeni\\p{L}*\\s+tożsamości|residence\\s+(?:permit|card)|TZTC)${DOCUMENT_WORDS}${DOCUMENT_NUMBER}`,
      "giu"
    ),
    group: 1,
    validate: documentNumber
  },
  // The machine-readable lines of a passport or card ("P<UKRKOVALENKO<<OLENA<<<", "FA123456<7UKR9001011F...").
  { kind: "PASSPORT", regex: /(?<![A-Z0-9<])(?=[A-Z0-9<]*<<)[A-Z0-9<]{28,44}(?![A-Z0-9<])/gu },
  // Land register: the court's code, eight digits and the check digit are written no other way, so a
  // number with a wrong check digit (a typo, OCR) is masked too; after "KW" any spacing.
  { kind: "LAND_REGISTRY", regex: /(?<![\w])[A-Z]{2}\d[A-Z]\s?\/\s?\d{8}\s?\/\s?\d(?![\w])/g },
  {
    kind: "LAND_REGISTRY",
    regex: /(?<!\p{L}|\d\s?)(?:KW|ksi[ęe]g\p{L}*\s+wieczyst\p{L}*)\s*(?:(?:nr|numer\p{L}*)\.?)?\s*:?\s*([A-Z]{2}\d[A-Z][\s/-]{0,3}\d{5,8}(?:[\s/-]{1,3}\d)?|\d{5,8}(?:\/\d)?)(?![\w]|\s*(?:zł|PLN)|[.,-]\d)/gu,
    group: 1
  },
  // A plot: its identifier in the land and building register ("146510_8.0012.123/4"), or the number with
  // the word before it ("dz. ew. nr 17/12", "działki nr 45/2, 45/3 i 46"): a bare "45" or "17/12" found
  // again in the document would take exhibit and case numbers with it.
  { kind: "LAND_REGISTRY", regex: /(?<![\w.])\d{6}_\d\.\d{4}\.(?:AR_\d{1,3}\.)?\d{1,5}(?:\/\d{1,4})?(?![\w/])/g },
  {
    kind: "LAND_REGISTRY",
    regex: /(?<!\p{L})(?:dział(?:ka|ki|ce|kę|ką|ek|kom|kami|kach)|dz\.)(?:\s+(?:ewidencyjn\p{L}*|gruntu|ew\.|budowlan\p{L}*|roln\p{L}*))?\s*(?:o\s+)?(?:nr|numer\p{L}*)\.?\s*(?:ew(?:id)?\.|ewidencyjn\p{L}*)?\s*:?\s*\d{1,5}(?:\/\d{1,4})?(?:(?:\s*,\s*|\s+(?:i|oraz)\s+)\d{1,5}(?:\/\d{1,4})?(?!\s*(?:zł|PLN|m²|m2|ha|ar)|[\w/]))*(?![\w/]|\s*(?:zł|PLN)|,?\s*poz\.)/giu
  },
  // "KRS 0000 297714": the number is also written split after the leading zeros.
  { kind: "KRS", regex: /\bKRS\s*(?:nr\.?|numer)?\s*:?\s*(\d{10}|\d{4}\s\d{6})(?!\d)/g, group: 1 },
  // "wpisana do rejestru przedsiębiorców ... pod numerem 0000796445": a KRS number without
  // its label (ten digits, leading zeros).
  { kind: "KRS", regex: /\bpod\s+(?:nr\.?|numerem)\s*:?\s*(000\d{7})(?!\d)/giu, group: 1 },
  // Bar and chamber register numbers identify an advocate or legal adviser: "KAT/ADW/544",
  // "WAW/Adw/8925", "KR/RP/1234"; a bare "KAT 2575" only after the chamber (ORA, OIRP).
  { kind: "BAR_NUMBER", regex: /(?<![\w/])[A-Z]{2,4}\/(?:ADW|Adw|adw|RP|Rp|rp|R|AP)\/\d{1,6}(?![\w/])/g },
  {
    kind: "BAR_NUMBER",
    regex: /\b(?:ORA|OIRP|ORA\s+w\s+\p{L}+|OIRP\s+w\s+\p{L}+)(?:\s+\p{Lu}\p{L}+)?\s*,?\s*(?:nr\.?|numer)?\s*:?\s*([A-Z]{2,4}[\s/-]?\d{1,6})(?![\w/])/gu,
    group: 1
  },
  {
    kind: "BIRTH_DATE",
    regex: new RegExp(
      `(?:ur\\.|urodzon[aey]j?|urodzin|(?:data|dat[ąy])(?:\\s+i\\s+miejsc[ae])?\\s+(?:urodzenia|ur\\.))\\s*(?:się\\s*)?(?:dnia\\s*|w\\s+dniu\\s*)?:?\\s*(${DATE})`,
      "giu"
    ),
    group: 1
  },
  // "urodzona w Gdańsku dnia 1.02.1990": the date after the place.
  {
    kind: "BIRTH_DATE",
    regex: new RegExp(`(?:ur\\.|urodzon[aey]j?)\\s+w\\s+${TOWN}\\s*,?\\s*(?:dnia\\s*|w\\s+dniu\\s*)?(${DATE})`, "gu"),
    group: 1
  },
  // Place of birth, also when the sentence recognizers are down: "ur. 12.03.1980 r. w Tarnowie",
  // "urodzony w Nowym Sączu", "miejsce urodzenia: Kraków".
  {
    kind: "ADDRESS",
    regex: new RegExp(`(?:ur\\.|urodzon[aey]j?)\\s+(?:(?:dnia\\s*)?${DATE}\\s*,?\\s*)?w\\s+(${TOWN})`, "gu"),
    group: 1
  },
  {
    kind: "ADDRESS",
    regex: new RegExp(`(?:miejsce|miejscowość)\\s+urodzenia\\s*:?\\s*(${TOWN})`, "giu"),
    group: 1
  },
  {
    kind: "VEHICLE_PLATE",
    regex: /(?:nr\.?\s+rej\.?|numer(?:ze|u)?\s+rejestracyjn\w*|tablic\w*\s+rejestracyjn\w*)\s*:?\s*([A-Z]{1,3}\s?[0-9A-Z]{4,5})(?![\w])/giu,
    group: 1
  },
  // "ciągnik siodłowy WX 12345 z naczepą KR 9876P" (0.2.61 left every plate without "nr rej.").
  {
    kind: "VEHICLE_PLATE",
    // Two letters and five characters, or three and four to five; not an amount or a document ("PLN 12000", "CMR 1234").
    regex: /(?<![\p{L}\d])(?!(?:PLN|CMR|VAT|NIP|KRS|REG|PIT|CIT|TIR|DHL|CHF|CZK|HUF|RON|SEK|NOK|GBP|DKK|NR)[ \d-])(?:[BCDEFGHKLNOPRSTWZ][A-Z][ -]?(?=[A-Z]*\d[A-Z]*\d)[0-9A-Z]{5}|[BCDEFGHKLNOPRSTWZ][A-Z]{2}[ -]?(?=[A-Z]*\d[A-Z]*\d)[0-9A-Z]{4,5})(?![\p{L}\d]|[.,/]\d)/gu,
    near: VEHICLE_WORDS
  },
  { kind: "VIN", regex: /(?<![\p{L}\d])[A-HJ-NPR-Z0-9]{13}\d{4}(?![\p{L}\d])/gu, validate: validVin },
  { kind: "VIN", regex: /(?:\bVIN\b|\b(?:nr|numer\p{L}*)\s+(?:nadwozia|podwozia|ramy))(?:\s+(?:nr|numer)\.?)?\s*[:–-]?\s*((?=[\p{L}\d]*\d)[A-Z0-9]{10,17})(?![\p{L}\d])/giu, group: 1 },
  // A bicycle's or a trailer's frame: shorter than a VIN, with a hyphen ("nr ramy WT5-20931").
  { kind: "VIN", regex: /(?<!\p{L})(?:nr|numer\p{L}*)\s+(?:nadwozia|podwozia|ramy)\s*:?\s*((?=(?:[A-Z\d-]*\d){3})[A-Z\d][A-Z\d-]{4,19})(?![\p{L}\d-])/giu, group: 1 },
  // "polisa OC nr 123456789", "nr polisy: AB-1234567/22", "szkoda nr PL2026/123456".
  {
    kind: "POLICY_NUMBER",
    regex: /(?<!\p{L})(?:polis\p{L}*|szkod\p{L}*)(?:[^\n\d;.]{0,40}?(?<!\p{L})(?:nr|numer\p{L}*|seri\p{L}*)\.?)?\s*:?\s*((?:[A-Z]{1,6}[ /-]?){0,3}\d(?=(?:[A-Z0-9/-]*\d){4})[A-Z0-9/-]*[A-Z0-9])(?![\p{L}\d]|\s*(?:zł|PLN|EUR|euro))/giu,
    // A number written in capitals; "szkody z 2026-05-12" is a date.
    validate: (value) => !/[a-ząćęłńóśźż]/u.test(value) && !/^(?:19|20)\d{2}[-/]\d{1,2}[-/]\d{1,2}$/u.test(value),
    group: 1
  },
  // Network addresses: IPv4 (each octet 0-255), IPv6 (checked by node:net, so "12:30:45" is no
  // address) and MAC ("00:1A:2B:3C:4D:5E", "00-1a-2b-3c-4d-5e", "001a.2b3c.4d5e").
  { kind: "NETWORK_ID", regex: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\d|\.\d)/g },
  { kind: "NETWORK_ID", regex: /(?<![\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])/giu, validate: (value) => isIP(value) === 6 },
  { kind: "NETWORK_ID", regex: /(?<![\w:-])[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}(?![\w:-])/giu },
  { kind: "NETWORK_ID", regex: /(?<![\w.])[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?![\w.])/giu, validate: (value) => /[a-f]/iu.test(value) },
  // GPS coordinates: "50.06465, 19.94498", "50.0647° N, 19.9450° E", "50°03'53.0\"N 19°56'42.0\"E".
  {
    kind: "GEO_POSITION",
    regex: /(?<![\d.])-?\d{1,2}\.\d{4,}\s*°?\s*[NS]?\s*[,;]\s*-?\d{1,3}\.\d{4,}\s*°?\s*[EW]?(?!\d|\.\d)/gu,
    validate: validCoordinates
  },
  {
    kind: "GEO_POSITION",
    regex: /\d{1,2}\s*°\s*\d{1,2}\s*['′]\s*(?:\d{1,2}(?:[.,]\d+)?\s*(?:"|″|'')\s*)?[NS]\s*,?\s*\d{1,3}\s*°\s*\d{1,2}\s*['′]\s*(?:\d{1,2}(?:[.,]\d+)?\s*(?:"|″|'')\s*)?[EW]/gu,
    validate: validCoordinates
  },
  // Secrets: keys of the common services by their prefix, a JWT, and any value after a key,
  // token or password label.
  {
    kind: "SECRET",
    regex: /(?<![\w-])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})(?![\w-])/g
  },
  {
    kind: "SECRET",
    regex: /\b(?:api[\s_-]?key|klucz(?:a|em)?\s+API|access[\s_-]?token|token(?:u|em)?(?:\s+dostępu)?|secret|client[\s_-]?secret)\s*[:=]\s*["']?([A-Za-z0-9_\-./+=]{16,})/giu,
    group: 1
  },
  {
    kind: "SECRET",
    regex: /\b(?:hasło|hasła|hasłem|password|passwd|pwd|PIN)\s*(?:do\s+\S+\s*)?[:=]\s*["']?(\S{4,}?)["']?(?=[\s,;)]|$)/giu,
    group: 1
  },
  // A user name after its label ("Login użytkownika: hkowal77", "nazwa użytkownika – j.nowak").
  {
    kind: "NETWORK_ID",
    regex: /(?<![\p{L}])(?:login(?:u|em)?(?:\s+użytkownika)?|nazw[aęy]\s+użytkownika|user\s?name|user\s?id)\s*(?:[:=–]|\s-\s)\s*["'„]?([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9]))(?![\p{L}@])/giu,
    group: 1,
    validate: (value) => value.length >= 3 && !/^(?:brak|hasło|login|email|e-mail|admin|nie|tak|jest|nieznany|użytkownik)$/iu.test(value)
  },
  {
    kind: "PAYMENT_CARD",
    regex: /(?<![\d])(?:[3-6]\d{3}(?:[ -]?\d{4}){2}[ -]?\d{1,7})(?![\d])/g,
    validate: validLuhn
  }
];

/**
 * Nine digits in a row inside a technical mark of the application ("doc_2a4e6544f453067097f9f16a",
 * "CASE-QUOTE:1dc755133819d8e0df2b") are no REGON: masked, the mark no longer led to its file
 * (live lawsuits 2027-01-01).
 */
function insideTechnicalMark(text: string, start: number, end: number): boolean {
  let from = start;
  let to = end;
  while (from > 0 && /[0-9a-z_]/u.test(text[from - 1]!)) from -= 1;
  while (to < text.length && /[0-9a-z_]/u.test(text[to]!)) to += 1;
  return /^(?:[a-z]+_)?(?=\d*[a-f])[0-9a-f]{16,}$/u.test(text.slice(from, to));
}

export function detectIdentifiers(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  for (const detector of DETECTORS) {
    for (const match of text.matchAll(detector.regex)) {
      const value = detector.group ? match[detector.group] : match[0];
      if (!value || typeof match.index !== "number") continue;
      const offset = detector.group ? match[0].lastIndexOf(value) : 0;
      if (offset < 0) continue;
      if (detector.validate && !detector.validate(value)) continue;
      const start = match.index + offset;
      if (insideTechnicalMark(text, start, start + value.length)) continue;
      if (detector.near && !detector.near.test(text.slice(Math.max(0, start - NEAR_CHARS), start))) continue;
      spans.push({
        start,
        end: start + value.length,
        kind: detector.kind,
        value,
        confidence: 1,
        source: "AUTO"
      });
    }
  }
  return spans;
}
