import type { PiiSpan } from "./pseudonymizer.js";
import { findNameApproximately } from "./fuzzy-names.js";
import { genericWords } from "./generic-words.js";
import { peselNameKind, peselRegistersAvailable } from "./pesel-names.js";

// Names of private firms (REGULY-ANONIMIZACJI: [FIRMA]). A name is a firm when a legal
// form follows it ("Transkom sp. z o.o.", "Budex S.A.", "TERMEX SP. Z O.O.") or a business
// prefix precedes it ("P.H.U. Marex", "firma Budex", "Zakład Usługowy Mar-Pol"); every later
// mention of the same name, also inflected ("z Transkomem", "Budeksowi"), is the same firm.
// Public bodies stay visible.

// Legal forms in any letter case: headings and KRS extracts are written in capitals.
// OCR spellings count too: "Spólka", "Sp6łka", "sp. z 0.o.", "sp. zo.o.".
const SPOLK = "sp[óo60][łl1]k";
const LEGAL_FORM_AFTER = new RegExp(
  String.raw`^\s*,?\s*(?:sp\.\s?z\s?[o0]\.\s?[o0]\.|${SPOLK}[aiąę]\s+z\s+ograniczoną\s+odpowiedzialnością|${SPOLK}[aiąę]\s+(?:akcyjn|komandytow|jawn|partnersk)\p{L}*|s\.\s?a\.|sp\.\s?k\.(?:\s?a\.)?|sp\.\s?j\.|sp\.\s?p\.|s\.\s?c\.|s\.k\.a\.|p\.s\.a\.)`,
  "iu"
);
const PREFIX_BEFORE =
  /(?:\b(?:P\.?\s?P\.?\s?H\.?\s?U\.?|P\.?\s?H\.?\s?U\.?|F\.?\s?H\.?\s?U\.?|F\.?\s?P\.?\s?H\.?\s?U\.?)|(?<![\p{L}])(?:[Ff]irm(?:a|y|ie|ę|ą)|[Ss]p[óo60][łl1]k(?:a|i|ę|ą)|[Ss]p[óo60][łl1]ce|Przedsiębiorstw(?:o|a|u|em)))\s+[„"»]?$/u;
// Adjectives of a trade between a prefix and the name ("Firma Handlowa Budex",
// "Zakład Usługowy Mar-Pol", "Biuro Rachunkowe Bilans").
const TRADE_ADJECTIVE =
  /^(?:(?:Handlowo|Usługowo|Produkcyjno|Przemysłowo|Budowlano|Transportowo)-)?(?:Usługow|Handlow|Remontow|Budowlan|Ogólnobudowlan|Transportow|Produkcyjn|Rachunkow|Księgow|Instalacyjn|Projektow|Gastronomiczn|Spedycyjn|Techniczn|Kosmetyczn|Medyczn|Wielobranżow|Przemysłow|Elektryczn|Stolarsk|Ślusarsk|Mechaniczn|Informatyczn|Reklamow|Turystyczn|Poligraficzn|Ogrodnicz|Rolnicz|Weterynaryjn|Fryzjersk|Dekarsk|Brukarsk|Malarsk|Hydrauliczn)\p{L}*$/u;
// A trade noun is a business prefix only with a trade adjective after it:
// "Zakład Usługowy X" is a firm, "Zakład Ubezpieczeń Społecznych" is not.
const TRADE_NOUN =
  /(?<![\p{L}])(?:Zakład|Zakładu|Zakładem|Zakładzie|Biuro|Biura|Biurem|Usługi|Usług|Hurtownia|Hurtowni|Sklep|Sklepu|Warsztat|Warsztatu|Pracownia|Pracowni|Studio|Firma|Firmy|Firmie|Firmę|Firmą|Przedsiębiorstwo|Przedsiębiorstwa|Przedsiębiorstwie|Przedsiębiorstwem)\s+/gu;
const MAX_NAME_WORDS = 4;

// Words that open a sentence or name a role or a public body, never a firm's own name.
const NOT_A_NAME = new Set([
  "pozwana", "pozwany", "pozwanej", "pozwanego", "powód", "powódka", "powoda", "spółka", "spółki", "spółce", "spółkę", "spółką",
  "firma", "firmy", "firmie", "firmę", "firmą", "wierzyciel", "dłużnik", "zamawiający", "wykonawca", "najemca", "wynajmujący",
  "sprzedawca", "kupujący", "zleceniodawca", "zleceniobiorca", "pracodawca", "ubezpieczyciel", "przedsiębiorca", "uczestnik",
  "wnioskodawca", "w", "z", "ze", "i", "oraz", "a", "przez", "od", "do", "na", "dla", "przeciwko", "umowa", "umowę", "umowy",
  "zgodnie", "według", "strona", "strony", "skarb", "sąd", "sądu", "urząd", "urzędu", "gmina", "gminy", "miasto", "powiat",
  "województwo", "zakład", "prokuratura", "ministerstwo", "minister", "prezes", "rzecznik", "agencja", "instytut", "narodowy",
  "państwowy", "państwowe", "polski", "polska", "rzeczypospolitej", "pozwanym", "pozwaną", "spółkom", "krs", "nip", "regon",
  // The legal form itself, written with capitals ("Zawadzki Rak Spółka Komandytowa").
  "komandytowa", "komandytowej", "komandytową", "akcyjna", "akcyjnej", "akcyjną", "jawna", "jawnej", "jawną",
  "partnerska", "partnerskiej", "partnerską", "cywilna", "cywilnej", "cywilną",
  "zarząd", "zarządu", "zarządem", "zarządzie",
  // A profession or an office before a partnership's name ("Kancelaria Adwokatów i Radców
  // Prawnych Nowak Lis sp.k."): the name is the partners', not the profession's.
  "kancelaria", "kancelarii", "kancelarią", "adwokatów", "adwokata", "radców", "radcy", "prawnych", "prawnego",
  "notariusza", "notarialna", "notarialnej", "komorniczej", "doradców", "podatkowych"
]);

// A role word as OCR spells it ("Spólka" for "Spółka") is still a role word.
function notAName(lower: string): boolean {
  return NOT_A_NAME.has(lower) || NOT_A_NAME.has(lower.replace(/^sp[óo60][łl1]k/u, "spółk").replace(/^sp[óo60][łl1]c/u, "spółc"));
}

// The document before the firm that wrote it ("Pismo Tkalni Modrak sp. z o.o."): with it the firm had a second
// code (demand of 2026-12-27).
const DOCUMENT_WORD = /^(?:pism\p{L}{1,3}|wezwani\p{L}*|wiadomoś[cć]\p{L}*|e-?mail\p{L}*|list(?:u|em|y)?|faktur\p{L}{0,3}|not[aęy]|oświadczeni\p{L}*|wnios\p{L}*|poz(?:ew|wu|wem)|odpowied[zź]\p{L}*|zawiadomieni\p{L}*|protoko\p{L}*|protokół|ofert\p{L}{1,3}|reklamacj\p{L}*|zamówieni\p{L}*|stanowisk\p{L}*)$/iu;

const NAME_WORD = /^(?:[„"»]?\p{Lu}[\p{L}\d&'’.-]*[”"«]?|\d[\p{L}\d-]*|i|&)$/u;

/** The firm name right before a legal form: up to four name words, back to a role word. */
function nameBefore(text: string, end: number): { start: number; value: string } | null {
  const line = text.slice(Math.max(0, end - 80), end);
  const words = [...line.matchAll(/\S+/gu)];
  const picked: RegExpMatchArray[] = [];
  for (let index = words.length - 1; index >= 0 && picked.length < 4; index -= 1) {
    const word = words[index]![0];
    const clean = word.replace(/^[„"»(]+|[”"«),:;]+$/gu, "");
    const joiner = clean === "i" || clean === "&";
    if (!clean || !NAME_WORD.test(clean) || (!joiner && notAName(clean.toLocaleLowerCase("pl")))) break;
    if (picked.length && DOCUMENT_WORD.test(clean)) break;
    // A word ending a sentence is not part of the name ("…zapłaty. Budex S.A.").
    if (index < words.length - 1 && /[.;:!?]$/u.test(word) && !/^\p{Lu}\.$/u.test(word)) break;
    // Nor a word of the paragraph above ("I. TEZA WSTĘPNA\n\nElectra S.A.").
    if (picked.length && /\n[^\S\n]*\n/u.test(line.slice(words[index]!.index!, picked[0]!.index!))) break;
    picked.unshift(words[index]!);
    // An opening bracket starts the name: "Zamawiającego (ALFA LOGISTYKA sp. z o.o.)" names
    // ALFA LOGISTYKA, not "Zamawiającego (ALFA LOGISTYKA" (contract test 2026-11-08: two tokens
    // for one firm and the role word gone from the request).
    if (/^[(\[]/u.test(word)) break;
  }
  // The word a trade name begins with, left out as a common word or past the four ("Centrum | Opieki Domowej Ciepły Kąt s.c.").
  if (picked.length >= 2) {
    const first = words.length - picked.length;
    for (let index = first - 1; index >= Math.max(0, first - 3); index -= 1) {
      const word = words[index]![0];
      if (!/^[„"»]?\p{Lu}[\p{L}-]+$/u.test(word) || /\n/u.test(line.slice(words[index]!.index!, words[index + 1]!.index!))) break;
      if (!TRADE_HEAD.test(`${cleanWord(word)} `) && !CHAIN_HEAD.test(`${cleanWord(word)} `)) continue;
      picked.unshift(...words.slice(index, first));
      break;
    }
  }
  // "w Katowicach i Lumen Park sp. z o.o.": a place after "w" is not the first firm's name.
  const before = words[words.length - picked.length - 1]?.[0];
  const joinerAt = picked.findIndex((word) => /^(?:i|&)$/u.test(word[0]));
  if (joinerAt > 0 && before && /^(?:w|we)$/iu.test(before)) picked.splice(0, joinerAt + 1);
  // A name of two words or more on its own line does not take words from the line above
  // ("Kancelaria Adwokatów i Radców Prawnych\nZawadzki Rak Spółka Komandytowa").
  const breakAt = picked.findIndex((word, index) => index > 0 && /\n/u.test(line.slice(picked[index - 1]!.index!, word.index!)));
  if (breakAt > 0 && picked.length - breakAt >= 2) picked.splice(0, breakAt);
  while (picked.length && /^(?:i|&)$/u.test(picked[0]![0])) picked.shift();
  if (!picked.length) return null;
  const startInLine = picked[0]!.index!;
  const lastWord = picked.at(-1)!;
  const raw = line.slice(startInLine, lastWord.index! + lastWord[0].length).replace(/[,:;]+$/u, "").replace(/^[„"»(]+/u, "");
  const offset = line.slice(startInLine).indexOf(raw);
  const value = raw.replace(/[”"«]+$/u, "");
  if (!/\p{L}{2}/u.test(value)) return null;
  return { start: end - line.length + startInLine + offset, value };
}

function cleanWord(word: string): string {
  return word.replace(/^[„"»(]+|[”"«),:;]+$/gu, "");
}

/**
 * The name after a business prefix ("P.H.U. Marex", "spółce Nordic Trade Group"): up to four
 * capitalized words, after any trade adjectives; it stops at a lowercase word, a role or
 * public-body word and at the end of a sentence. Null for an institution ("spółka Skarbu
 * Państwa") or a prefix abbreviation ("firma P.H.U. Marex": the name follows it).
 */
function nameAfter(text: string, start: number, requireTrade = false, abbreviation = false): { start: number; value: string } | null {
  const institutions = genericWords().institutions;
  const words = [...text.slice(start, start + 120).matchAll(/\S+/gu)];
  let index = 0;
  let trade = false;
  while (index < words.length && TRADE_ADJECTIVE.test(cleanWord(words[index]![0]))) {
    trade = true;
    index += 1;
  }
  if (requireTrade && !trade) return null;
  const picked: RegExpMatchArray[] = [];
  for (; index < words.length && picked.length < MAX_NAME_WORDS; index += 1) {
    const raw = words[index]![0];
    const word = cleanWord(raw.replace(/[.!?]+$/u, ""));
    const joiner = picked.length > 0 && (word === "i" || word === "&");
    if (!joiner && !/^(?:\p{Lu}[\p{L}\d&'’-]*|\d[\p{L}\d-]*)$/u.test(word)) break;
    const lower = word.toLocaleLowerCase("pl");
    // After "P.H.U." every word is the firm's ("P.H.U. Mazowieckie Centrum Logistyki"); after
    // "spółka"/"firma" an institution word opens no name ("spółka Skarbu Państwa").
    const institution = !abbreviation && picked.length === 0 && institutions.has(lower);
    if (!joiner && (notAName(lower) || institution)) {
      if (picked.length === 0) return null;
      break;
    }
    // An abbreviation of the prefix itself ("firma P.H.U. Marex").
    if (picked.length === 0 && /^\p{Lu}{1,4}\.$/u.test(raw)) return null;
    picked.push(words[index]!);
    // A word that ends a sentence ends the name; an opening quote closes at its pair.
    if (/[.!?;:,)”"«]$/u.test(raw)) break;
  }
  while (picked.length && /^(?:i|&)$/u.test(picked.at(-1)![0])) picked.pop();
  if (!picked.length) return null;
  const first = picked[0]!;
  const last = picked.at(-1)!;
  const raw = text.slice(start + first.index!, start + last.index! + last[0].length);
  const lead = /^[„"»(]*/u.exec(raw)![0].length;
  const value = raw.slice(lead).replace(/[.,:;!?)”"«]+$/u, "");
  if (!/\p{L}{2}/u.test(value)) return null;
  return { start: start + first.index! + lead, value };
}

// A law or professional office: its brand before it is the firm's own name ("AEQUITAS IURIS
// Kancelaria Adwokatów i Radców Prawnych", a letterhead "Lex Nova⏎Kancelaria Radcy Prawnego").
const OFFICE =
  /(?<![\p{L}])(?:Kancelari[aiąę]|KANCELARI[AIĄĘ])\s+(?:i\s+)?(?:Adwokac|Adwokat|Radc|Radcy|Prawn|Notarial|Notariusz|Komornicz|Komornik|Doradc|Podatkow|Patentow|ADWOKA|RADC|PRAWN|NOTARI|KOMORNI|DORADC|PODATKOW|PATENTOW)/gu;
const BRAND_WORD = /^\p{Lu}[\p{L}&'’.-]*$/u;

/** The brand right before an office: up to three capitalized words on its line, or a line of them above. */
function brandBefore(text: string, officeStart: number): { start: number; value: string } | null {
  const lineStart = text.lastIndexOf("\n", officeStart - 1) + 1;
  let segment = text.slice(lineStart, officeStart);
  let segmentStart = lineStart;
  if (!segment.trim() && lineStart > 0) {
    // The office opens its line: the brand is the whole line above ("AEQUITAS IURIS⏎Kancelaria ...").
    const above = text.lastIndexOf("\n", lineStart - 2) + 1;
    segment = text.slice(above, lineStart - 1);
    segmentStart = above;
    const words = segment.trim().split(/\s+/u);
    if (!segment.trim() || words.length > 3 || !words.every((word) => BRAND_WORD.test(word) && !notAName(word.toLocaleLowerCase("pl")))) return null;
  }
  const words = [...segment.matchAll(/\S+/gu)];
  const picked: RegExpMatchArray[] = [];
  for (let index = words.length - 1; index >= 0 && picked.length < 3; index -= 1) {
    const word = words[index]![0];
    if (!BRAND_WORD.test(word) || notAName(word.toLocaleLowerCase("pl")) || genericWords().institutions.has(word.toLocaleLowerCase("pl"))) break;
    // A word ending a sentence or a clause is not part of the brand ("Sąd Rejonowy. Kancelaria ...").
    if (/[.;:!?,]$/u.test(word)) break;
    picked.unshift(words[index]!);
  }
  if (!picked.length) return null;
  const start = segmentStart + picked[0]!.index!;
  const last = picked.at(-1)!;
  const value = text.slice(start, segmentStart + last.index! + last[0].length).replace(/[.,]+$/u, "");
  return /\p{L}{3}/u.test(value) ? { start, value } : null;
}

// OCR reads a capital I as l or 1 ("Aequitas luris"): a brand's later mentions allow it.
function ocrTolerant(value: string): string {
  return [...value]
    .map((char) => (/[iIl1]/u.test(char) ? "[iIlł1|]" : /\s/u.test(char) ? "\\s+" : char.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")))
    .join("");
}

// Case endings of a firm's own name in a sentence ("z Transkomem", "Budeksowi").
const FIRM_ENDINGS = "a|u|owi|em|iem|ie|ze|y|ę|ą|om|ach|ami";

function inflectedStems(name: string): string[] {
  if (/\s/u.test(name) || name.length < 4 || !/\p{Ll}/u.test(name)) return [];
  const stems = [name];
  if (/x$/u.test(name)) stems.push(name.slice(0, -1) + "ks");
  return stems;
}

export type FirmSpan = PiiSpan & { legalForm?: string; canonical?: string };

// A part of a firm's name neither starts nor ends with a connector ("i Wspólnicy") and is
// not made of generic words alone ("Global Group").
const FRAGMENT_CONNECTOR = /^(?:i|oraz|&|and|und|et|w|z|na|do|-)$/iu;
const FRAGMENT_GENERIC = /^(?:global|group|grupa|polska|poland|international|invest|service|serwis|holding|consulting|trade|centrum|sp\.|spółka)$/iu;
// The kind of a legal person, also inflected: "Spółdzielnia Mieszkaniowa" of "Spółdzielnia Mieszkaniowa
// Lokatorsko-Własnościowa „Zorza”" is every cooperative, not this one (live pleading 2026-12-22: masked in
// the letter, it came back uninflected, "zobowiązanie Spółdzielnia Mieszkaniowa „Lipowa”").
const LEGAL_PERSON_KIND = /^(?:spółdzieln|wspólno[tc]|stowarzyszeni|fundacj|przedsiębiorstw|mieszkaniow|lokatorsk|własnościow)[\p{L}-]*$/iu;
const genericWord = (word: string) => FRAGMENT_GENERIC.test(word) || FRAGMENT_CONNECTOR.test(word) || LEGAL_PERSON_KIND.test(word);

/** "Spółdzielnia Mieszkaniowa": words of a kind only, nobody's name. */
export function isKindOfFirm(name: string): boolean {
  const words = name.trim().split(/\s+/u);
  return words.some((word) => LEGAL_PERSON_KIND.test(word)) && words.every(genericWord);
}

/**
 * Parts of a firm's name of two or more words, as OCR or a later mention cuts it: "Park
 * Global" and "Lumen Park" of "Lumen Park Global". A name is one element: a surname or a
 * word inside it ("Park", "Rak" of "Zawadzki Rak") belongs to the firm there, not to a
 * person; outside the name it is judged on its own.
 */
export function firmFragments(name: string): string[] {
  const words = name.trim().split(/\s+/u);
  if (words.length < 3) return [];
  const parts: string[] = [];
  for (let size = words.length - 1; size >= 2; size -= 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      const part = words.slice(start, start + size);
      if (FRAGMENT_CONNECTOR.test(part[0]!) || FRAGMENT_CONNECTOR.test(part[part.length - 1]!)) continue;
      if (part.every(genericWord)) continue;
      if (!part.every((word) => /^[\p{Lu}\p{N}]/u.test(word) || FRAGMENT_CONNECTOR.test(word))) continue;
      parts.push(part.join(" "));
    }
  }
  return parts;
}

// A sole trader's firm is the person's name, often with a trade ("Grzegorz Brzęczyszczykiewicz
// Usługi Remontowe", art. 43^4 KC). The name is the person (one token with "Powód Grzegorz
// Brzęczyszczykiewicz", found by the person recognizers); the trade words stay readable; a
// brand of its own after the name ("Jan Nowak Kowbud") is still a firm.
const SOLE_TRADER = /działalnoś\p{L}*\s+gospodarcz\p{L}*\s+pod\s+(?:firmą|nazwą)\s*[„"»]?$/iu;
const TRADE_WORD = /^(?:Usługi|Usług|Zakład|Zakładu|Biuro|Biura|Hurtownia|Sklep|Warsztat|Pracownia|Pracowni|Pracownię|Pracownią|Studio|i|&|-|–)$/u;

/**
 * "Pracownia Introligatorska Ziarnko": the trade in front stays readable, the brand is the firm's name, so
 * every mention, with the trade or without it, has one symbol. A name of trade words alone stays as it is.
 */
function withoutTrade(name: { start: number; value: string }): { start: number; value: string } {
  const words = [...name.value.matchAll(/\S+/gu)];
  if (words.length < 3 || !TRADE_WORD.test(words[0]![0])) return name;
  let at = 1;
  while (at < words.length && /^\p{Lu}\p{Ll}+(?:sk|ck|n|w)(?:a|i|ie|y|e|iej|ej|ą)$/u.test(words[at]![0])) at += 1;
  if (at === 1 || at >= words.length) return name;
  return { start: name.start + words[at]!.index!, value: name.value.slice(words[at]!.index!) };
}

function soleTrader(text: string, name: { start: number; value: string }): { start: number; value: string } | null | undefined {
  const words = [...name.value.matchAll(/\S+/gu)];
  if (words.length < 2) return undefined;
  // The person's name may close the firm's: "Kawiarnia Ziarnko Rafał Gutek" of "Rafał Gutek, prowadzący działalność".
  // Taken for a trader called "Kawiarnia Ziarnko", it gave the tenant a firm's symbol, which is not declined
  // ("a Rafał Gutek, prowadzącym"), and left the brand itself unmasked (lease 2026-12-27).
  // The name is read up to four words: the surname after them ("Rowerownia Pod Dębem Anna" + "Lis") counts too,
  // or the trader's given name went into the firm and its first words were read as a person (live lawsuit
  // 2027-01-01: "Rowerownia Pod" left in clear, masked only from the second message on).
  const next = words.length >= MAX_NAME_WORDS ? /^\s+(\p{Lu}\p{Ll}[\p{L}-]*)/u.exec(text.slice(name.start + name.value.length))?.[1] : undefined;
  const parts = [...words.map((word) => word[0]), ...(next ? [next] : [])];
  const stem = (word: string) => word.slice(0, Math.max(3, word.length - 2)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (let at = parts.length - 2; at >= 1 && parts.length > 2; at -= 1) {
    const named = [...text.matchAll(new RegExp(`(?<![\\p{L}])${stem(parts[at]!)}\\p{L}{0,4}\\s+${stem(parts[at + 1]!)}\\p{L}{0,5}(?![\\p{L}])`, "gu"))].some(
      (match) => match.index! < name.start || match.index! >= name.start + name.value.length
    );
    if (!named || !/^\p{Lu}/u.test(parts[at]!) || !/^\p{Lu}/u.test(parts[at + 1]!)) continue;
    const brand = words.slice(0, at);
    if (brand.every((word) => TRADE_WORD.test(cleanWord(word[0])) || TRADE_ADJECTIVE.test(cleanWord(word[0])))) return null;
    return withoutTrade({ start: name.start, value: name.value.slice(0, brand.at(-1)!.index! + brand.at(-1)![0].length) });
  }
  // No person opens the name: a trade ("Pracownia ..."), or words of which neither is a given name.
  if (TRADE_WORD.test(cleanWord(words[0]![0]))) return undefined;
  if (/^(?:pod|nad|przy|na|u|za|w|we|dla|do)$/iu.test(words[1]![0])) return undefined;
  if (peselRegistersAvailable() && !peselNameKind(cleanWord(words[0]![0])).given && !peselNameKind(cleanWord(words[1]![0])).given) return undefined;
  const person = `${words[0]![0]} ${words[1]![0]}`;
  const escaped = person.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const elsewhere = [...text.matchAll(new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`, "gu"))].some(
    (match) => match.index! < name.start || match.index! >= name.start + name.value.length
  );
  if (!elsewhere && !SOLE_TRADER.test(text.slice(Math.max(0, name.start - 80), name.start))) return undefined;
  const rest = words.slice(2).filter((word) => !TRADE_WORD.test(cleanWord(word[0])) && !TRADE_ADJECTIVE.test(cleanWord(word[0])));
  if (!rest.length) return null;
  const from = rest[0]!.index!;
  return { start: name.start + from, value: name.value.slice(from) };
}

// A business of one trade before its own name, without a legal form: "Gabinet Fizjoterapii Ruchome Kolano",
// "Szkółka Wspinaczki Nadrzeczna Ściana", "Fundacja Dawnego Druku". Two capitalized words or more: "Salon
// Kosmetyczny" alone names nobody. Trial of 43 documents, 2027-01-02: six such names were left in clear.
const BUSINESS_HEAD =
  /(?<![\p{L}])(?:Serwis(?:u|em|ie)?|Gabine(?:t|tu|tem|cie)|Szkółk(?:a|i|ę|ą)|Szkółce|Salon(?:u|em|ie)?|Pracowni(?:a|ę|ą)?|Studi(?:o|a|u|em)|Warsztat(?:u|em)?|Restauracj(?:a|i|ę|ą)|Kawiarni(?:a|ę|ą)?|Pensjonat(?:u|em)?|Klinik(?:a|i|ę|ą)|Fundacj(?:a|i|ę|ą)|FUNDACJ(?:A|I|Ę|Ą)|Stowarzyszeni(?:e|a|u|em)|STOWARZYSZENI(?:E|A|U|EM))[^\S\n]+(?=[„"»]?\p{Lu}[\p{L}-]*[^\S\n]+(?:(?:i|nad|pod|przy)[^\S\n]+)?\p{Lu})/gu;
const GENITIVE_HEAD = /^(?:Serwis|Gabine|Szkółk|Szkółce|Fundacj|FUNDACJ|Stowarzyszeni|STOWARZYSZENI)/u;
const PUBLIC_OFFICE = /^[„"»]?(?:Prez|Minist|Polity|Marsz|Wojew|Rektor|Dyrektor|PREZ|MINIST)/u;
// "Szprycha i Prąd – serwis rowerów": a line that opens with a name and says after a dash what the business is.
const BRAND_LINE =
  /^[^\S\n]*([„"»]?\p{Lu}[\p{L}\d'’-]*(?:[^\S\n]+(?:i|&|\p{Lu}[\p{L}\d'’-]*)){0,4}[”"«]?)[^\S\n]+[–—-][^\S\n]+(?:serwis|sklep|zakład|usługi|pracownia|warsztat|gabinet|biuro|salon|hurtownia|studio|kawiarnia|restauracja|szkółka)(?!\p{L})/gmu;
// "Sprzedawca: Bramy i Automatyka Lutosława Gąsienik": in a party's line, the words before the trader's given name.
const PARTY_LINE =
  /(?<![\p{L}])(?:Sprzedawca|Nabywca|Wystawca|Usługodawca|Wykonawca|Zleceniodawca|Zleceniobiorca|Zamawiający|Dostawca|Odbiorca|Wynajmujący|Najemca)[^\S\n]*:[^\S\n]*([^\n,;:([]{5,100})/gu;
const TITLE = /^(?:pan\p{L}{0,2}|państw\p{L}*|adwoka\p{L}*|radc\p{L}*|prawn\p{L}*|dokto\p{L}*|profeso\p{L}*|inżynie\p{L}*|preze\p{L}*|zarząd\p{L}*|dyrekto\p{L}*|członk\p{L}*|człone\p{L}*|komorni\p{L}*|notariusz\p{L}*|sądow\p{L}*|właścicie\p{L}*|pełnomocni\p{L}*|dr|mgr|inż|prof|adw|hab)\.?$/iu;

/** The words before a person's given name and surname in a party's line, two at least, none a title. */
function brandBeforeTrader(line: string): string | null {
  const words = [...line.matchAll(/\S+/gu)];
  for (let at = 2; at + 1 < words.length && at <= 8; at += 1) {
    const given = cleanWord(words[at]![0]);
    if (!/^\p{Lu}\p{Ll}/u.test(given) || !/^\p{Lu}\p{Ll}/u.test(words[at + 1]![0]) || !peselNameKind(given).given) continue;
    const brand = words.slice(0, at).map((word) => word[0]);
    if (!brand.every((word) => /^(?:i|&)$/u.test(word) || (/^[„"»]?\p{Lu}/u.test(word) && !TITLE.test(cleanWord(word)) && !notAName(cleanWord(word).toLocaleLowerCase("pl"))))) return null;
    if (/^(?:i|&)$/u.test(brand.at(-1)!) || brand.some((word) => genericWords().institutions.has(cleanWord(word).toLocaleLowerCase("pl")))) return null;
    return line.slice(words[0]!.index!, words[at - 1]!.index! + words[at - 1]![0].length);
  }
  return null;
}

export function detectFirmNames(text: string): FirmSpan[] {
  const names = new Map<string, string | undefined>();
  const spans: FirmSpan[] = [];
  for (const match of text.matchAll(/\s*,?\s*(?:sp\.|sp[óo60][łl1]k|s\.\s?a\.|s\.\s?c\.|s\.k\.a\.|p\.s\.a\.)/giu)) {
    const legal = LEGAL_FORM_AFTER.exec(text.slice(match.index!, match.index! + 60));
    if (!legal) continue;
    // A sentence ends before the form: "magazyn w Gdyni. Spółka akcyjna zawarła..." names no firm.
    if (/[.!?;:]\s*$/u.test(text.slice(Math.max(0, match.index! - 2), match.index!))) continue;
    const name = nameBefore(text, match.index!);
    if (!name) continue;
    const form = legal[0].replace(/^[\s,]+/u, "").replace(/\s+/g, " ");
    names.set(name.value, form);
    spans.push({ start: name.start, end: name.start + name.value.length, kind: "PERSON", value: name.value, confidence: 0.95, source: "AUTO", legalForm: form });
  }
  const after = (end: number, requireTrade: boolean, abbreviation = false) => {
    // "... nieujawniona spółce⏎STATUS DOKUMENTU: DRAFT": a label opens the next line, not the company's name.
    if (/\n\s*$/u.test(text.slice(Math.max(0, end - 6), end)) && /^[^\n:]{1,60}:/u.test(text.slice(end, end + 62))) return;
    const found = nameAfter(text, end, requireTrade, abbreviation);
    const trader = found ? soleTrader(text, found) : undefined;
    const name = trader === undefined ? found : trader;
    // A name already known (with its legal form) is added below as a later mention.
    if (!name || names.has(name.value) || spans.some((span) => span.start <= name.start && name.start < span.end)) return;
    names.set(name.value, undefined);
    spans.push({ start: name.start, end: name.start + name.value.length, kind: "PERSON", value: name.value, confidence: 0.9, source: "AUTO" });
  };
  for (const match of text.matchAll(/(?:P\.?\s?P\.?\s?H\.?\s?U\.?|P\.?\s?H\.?\s?U\.?|F\.?\s?H\.?\s?U\.?|[Ff]irm(?:a|y|ie|ę|ą)|[Ss]p[óo60][łl1]k(?:a|i|ę|ą)|[Ss]p[óo60][łl1]ce|Przedsiębiorstw(?:o|a|u|em))\s+/gu)) {
    const end = match.index! + match[0].length;
    if (!PREFIX_BEFORE.test(text.slice(match.index!, end))) continue;
    after(end, false, /^[PF]\.?\s?/u.test(match[0]) && !/^[Ff]irm|^Przeds/u.test(match[0]));
  }
  for (const match of text.matchAll(TRADE_NOUN)) after(match.index! + match[0].length, true);
  const own = (start: number, value: string) => {
    if (names.has(value) || spans.some((span) => span.start < start + value.length && start < span.end)) return;
    names.set(value, undefined);
    spans.push({ start, end: start + value.length, kind: "PERSON", value, confidence: 0.9, source: "AUTO" });
  };
  for (const match of text.matchAll(BRAND_LINE)) {
    const value = match[1]!.replace(/^[„"»]|[”"«]$/gu, "");
    if (value.split(/\s+/u).some((word) => notAName(word.toLocaleLowerCase("pl")) && !/^(?:i|&)$/u.test(word)) || TRADE_WORD.test(value.split(/\s+/u)[0]!)) continue;
    own(match.index! + match[0].indexOf(value), value);
  }
  for (const match of text.matchAll(PARTY_LINE)) {
    const value = peselRegistersAvailable() ? brandBeforeTrader(match[1]!) : null;
    if (value) own(match.index! + match[0].length - match[1]!.length + match[1]!.indexOf(value), value);
  }
  for (const match of text.matchAll(BUSINESS_HEAD)) {
    const end = match.index! + match[0].length;
    if (PUBLIC_OFFICE.test(text.slice(end, end + 12))) continue;
    const lineEnd = text.indexOf("\n", end);
    const name = nameAfter(lineEnd < 0 ? text : text.slice(0, lineEnd), end, false, true);
    if (!name) continue;
    // The trader's own name after the business's ("... Ruchome Kolano Tymon Wrzos") is a person's.
    const words = [...text.slice(name.start, lineEnd < 0 ? undefined : lineEnd).matchAll(/\S+/gu)];
    const person = words.findIndex((word, at) => at > 0 && word.index! < name.value.length && /^\p{Lu}\p{Ll}/u.test(words[at + 1]?.[0] ?? "") && peselNameKind(cleanWord(word[0])).given);
    const value = person > 0 ? name.value.slice(0, words[person - 1]!.index! + words[person - 1]![0].length) : name.value;
    // "Fundację Dawnego Druku", "Serwis Maszyn ...": words in the genitive decline with their head only
    // (without it the name came back as "Fundacja Dawny Druk").
    const head = GENITIVE_HEAD.test(match[0]) ? match.index! : name.start;
    own(head, text.slice(head, name.start + value.length).replace(/[.,:;!?)”"«]+$/u, ""));
  }
  // Brands of law offices, and their mentions in any letter case and OCR spelling.
  const brands = new Set<string>();
  for (const match of text.matchAll(OFFICE)) {
    const brand = brandBefore(text, match.index!);
    if (!brand || spans.some((span) => span.start < brand.start + brand.value.length && brand.start < span.end)) continue;
    brands.add(brand.value);
    spans.push({ start: brand.start, end: brand.start + brand.value.length, kind: "PERSON", value: brand.value, confidence: 0.9, source: "AUTO" });
  }
  for (const brand of brands) {
    for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${ocrTolerant(brand)}(?![\\p{L}\\p{N}])`, "giu"))) {
      if (spans.some((span) => span.start < match.index! + match[0].length && match.index! < span.end)) continue;
      // Not a common phrase in small letters.
      if (match[0] === match[0].toLocaleLowerCase("pl")) continue;
      spans.push({
        start: match.index!, end: match.index! + match[0].length, kind: "PERSON", value: match[0], confidence: 0.9, source: "AUTO",
        ...(match[0] !== brand ? { canonical: brand } : {})
      });
    }
  }
  // Every other mention of a found name, also in another case.
  for (const [value, legalForm] of names) {
    // A name written in capitals in a heading is the same firm in normal spelling below
    // ("DOMBUD SP. Z O.O. ... Przedstawiciel Dombud").
    const spelled = value === value.toLocaleUpperCase("pl") && /\p{L}{2}/u.test(value)
      ? value.toLocaleLowerCase("pl").replace(/(^|[\s-])(\p{L})/gu, (_m, lead: string, letter: string) => lead + letter.toLocaleUpperCase("pl"))
      : null;
    const forms = [value, ...(spelled ? [spelled] : [])]
      .flatMap((form) => [form, ...firmFragments(form)])
      .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const stems = [value, ...(spelled ? [spelled] : [])]
      .flatMap((form) => inflectedStems(form))
      .map((stem) => stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const pattern = stems.length
      ? `(?:${forms.join("|")}|(?:${stems.join("|")})(?:${FIRM_ENDINGS}))`
      : `(?:${forms.join("|")})`;
    for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "gu"))) {
      if (spans.some((span) => span.start <= match.index! && match.index! < span.end)) continue;
      spans.push({
        start: match.index!, end: match.index! + match[0].length, kind: "PERSON", value: match[0], confidence: 0.9, source: "AUTO",
        ...(legalForm ? { legalForm } : {}),
        ...(match[0] !== value ? { canonical: value } : {})
      });
    }
  }
  // A name of two or more words as OCR damaged it ("umen Park Global"): the whole name within a
  // letter or two (fuzzy-names.ts), the same firm.
  for (const [value, legalForm] of names) {
    for (const match of findNameApproximately(text, value)) {
      if (spans.some((span) => span.start < match.end && match.start < span.end)) continue;
      spans.push({
        start: match.start, end: match.end, kind: "PERSON", value: match.value, confidence: 0.85, source: "AUTO",
        ...(legalForm ? { legalForm } : {}),
        canonical: value
      });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

// A firm's name is masked whole or not at all (REGULY-ANONIMIZACJI [FIRMA]; live case 2026-11-22:
// "Obróbki Cieplnej" masked out of "Zakład Obróbki Cieplnej", the rest left in the text). A
// mention inside a chain "Zakład/Przedsiębiorstwo/Firma + capitalized words": with a word of the
// firm's own (a brand: capitals, a digit, a hyphen, a non-inflected ending) the whole chain is one
// span; of common words only (a department, a trade) nothing is masked - it identifies nobody and
// the analysis needs it. A public body ("Zakład Ubezpieczeń Społecznych", "Zakład Karny") stays.
const CHAIN_HEAD =
  /(?<![\p{L}])(?:Zakład(?:u|em|zie|y|ów)?|Przedsiębiorstw(?:o|a|u|em|ie)|Firm(?:a|y|ie|ę|ą)|Biur(?:o|a|em|ze)|Wytwórni(?:a)?|Fabryk(?:a|i|ę|ą|ce)|Huty|Huta|Hucie|Kopalni(?:a)?)\s+$/u;
// Other trades a name begins with ("Centrum Opieki Domowej Ciepły Kąt s.c.": masked without its first word, the rest was
// declined as a name of its own, "z cennika Centrum Opieka Domowa..."). Their common words alone stay as found.
const TRADE_HEAD =
  /(?<![\p{L}])(?:Centr(?:um|a)|(?:Przychodni|Poradni|Hurtowni|Stolarni|Pracowni|Księgarni|Cukierni|Piekarni|Drukarni|Restauracj|Agencj|Kancelari|Klini|Aptek|Szkoł)\p{L}{0,3}|(?:Gabinet|Salon|Warsztat|Sklep|Serwis|Klub|Ośrodek|Ośrodk|Instytut|Dom)(?:u|em|ie|owi|iem)?|Studi(?:o|a|u|em|um)|(?:Przedszkol|Gospodarstw)(?:e|o|a|u|em|ie))\s+$/u;
const PUBLIC_TRADE = /^(?:Centr\p{L}+\s+(?:Pomocy|Usług\s+Społecznych|Zarządzania\s+Kryzysowego)|Ośrod\p{L}+\s+Pomocy|Dom\p{L}*\s+Pomocy|Szkoł\p{L}+\s+(?:Podstawow|Policj|Główn))/u;
const PUBLIC_CHAIN = /^(?:Zakład\p{L}*\s+(?:Ubezpieczeń|Karn|Poprawcz|Opiekuńcz|Leczniczo|Medycyny|Higieny|Emerytaln|Unieszkodliwiania)|Przedsiębiorstw\p{L}*\s+Państwow)/u;
const COMMON_ENDING = /(?:ej|ych|ich|ego|emu|ymi|imi|ów|ami|ach|om|owy|owa|owe|ny|na|ne|ki|ka|ko|ą|ę|i|y|a|u|e|o)$/u;
const ownNameWord = (word: string) => /\d|-|^[„"»]/u.test(word) || (/^\p{Lu}{2,}$/u.test(word) && word.length >= 3) || !COMMON_ENDING.test(word.toLocaleLowerCase("pl"));

/**
 * The span a firm mention inside a trade chain stands for: the whole chain (with a word of its
 * own), null (common words or a public body: not masked), or undefined (no chain: as found).
 */
export function wholeFirmName(
  text: string,
  span: { start: number; end: number },
  // A word that may be a person's name: a chain with one is never left unmasked (a sole trader).
  mayBePerson: (word: string) => boolean = () => false
): { start: number; end: number } | null | undefined {
  const lineStart = Math.max(text.lastIndexOf("\n", span.start - 1) + 1, span.start - 80);
  const before = text.slice(lineStart, span.start);
  // Back over capitalized words to the chain's head.
  const words = [...before.matchAll(/\S+\s+/gu)];
  let head = -1;
  let trade = false;
  for (let index = words.length - 1; index >= 0; index -= 1) {
    if (CHAIN_HEAD.test(words[index]![0])) {
      head = index;
      break;
    }
    if (TRADE_HEAD.test(words[index]![0])) {
      head = index;
      trade = true;
      break;
    }
    if (!/^\p{Lu}/u.test(words[index]![0])) break;
  }
  if (head < 0) return undefined;
  const start = lineStart + words[head]!.index!;
  // Forward: the capitalized words after the mention, up to six words in the chain.
  let end = span.end;
  const after = text.slice(span.end, span.end + 80);
  for (const match of after.matchAll(/\s+(\S+)/gu)) {
    if (match.index !== (end - span.end) || !/^(?:\p{Lu}|\d)/u.test(match[1]!)) break;
    end = span.end + match.index + match[0].length;
  }
  end = start + text.slice(start, end).replace(/[\s,.;:)]+$/u, "").length;
  const chain = text.slice(start, end);
  const chainWords = chain.split(/\s+/u);
  // "Kancelaria Jan Kowalski": the person stays a person, with the person's symbol.
  if (trade) return !mayBePerson(chainWords[1]?.replace(/[^\p{L}-]/gu, "") ?? "") && chainWords.length <= 7 && !PUBLIC_TRADE.test(chain) && chainWords.slice(1).some(ownNameWord) ? { start, end } : undefined;
  if (chainWords.length > 7 || PUBLIC_CHAIN.test(chain)) return chainWords.length > 7 ? undefined : null;
  if (chainWords.slice(1).some(ownNameWord)) return { start, end };
  return chainWords.slice(1).some((word) => mayBePerson(word.replace(/[^\p{L}-]/gu, ""))) ? { start, end } : null;
}
