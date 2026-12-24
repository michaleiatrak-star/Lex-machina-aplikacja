import { activeCountry } from "../jurisdiction.js";
import { rwandaPlaces } from "../national-rag/rwanda-courts.js";
import type { PiiSpan } from "./pseudonymizer.js";

/**
 * People and numbers in documents of Rwanda, used while Rwanda is the chosen jurisdiction. The recognizers of the
 * application know Polish names; a Rwandan surname is known here by its build (open syllables with the consonant groups of
 * Kinyarwanda), with the given names beside it, and any name by its title or its place in a case's caption.
 */
const ONSET = "(?:nshyw|nshy|nsh|ngw|nkw|ndw|ntw|nyw|mbw|mpw|nsw|nzw|njy|ncy|shyw|shy|shw|sh|cyw|cy|jyw|jy|byw|by|ryw|ry|pfy|pf|ts|mf|mv|mb|mp|nd|ng|nk|nt|ns|nz|nj|nc|ny|rw|kw|gw|tw|mw|bw|nw|sw|zw|hw|dw|cw|vw|vy|py|my|ly|[bcdfghjklmnprstvwyz])";
const RWANDAN = new RegExp(`^(?:[aeiou]|${ONSET}[aeiou])(?:${ONSET}?[aeiou]){1,}$`, "u");
const WORD = /\p{Lu}[\p{L}'’-]*\p{L}/gu;

// Capitalised words of legal texts built like a name (English, French, Kinyarwanda) and names of offices.
const NOT_NAMES = new Set(("rwanda republic state page name rule rate date case none same some come take make made more before before there these those here were where one no so to do go me he she we the are due tax fee sale site life wife safe code mode note vote role sole type use january february june july august " +
  "urukiko ubujurire ubutabera amategeko itegeko ingingo iteka umwaka ukwakira ugushyingo ukuboza mutarama gashyantare werurwe mata gicurasi kamena nyakanga kanama nzeri umujyi akarere umurenge intara akagari umudugudu segiteri komini selire perefegitura leta minisiteri minisitiri perezida umucamanza umwanditsi ubushinjacyaha urubanza ikirego ubwanditsi repubulika igihugu inteko sena umutwe igika agace " +
  "ubushinjacyaha bushinjacyaha umushinjacyaha ubugenzacyaha bugenzacyaha umugenzacyaha umushinjabyaha mpanabyaha abavoka umukuru umuhesha umunyamabanga umuvunyi abaturage urega uregwa urwego inzego rwego ibanze igitabo imanza ingingo umutungo umwuga urutonde urugero ikibazo ryacyo kigize kubijyanye yongeraho akamaro hanyuma inshingano imyitwarire ishinzwe igabanyagihano igororero karere komite polisi muganga ngenga nkuru bukuru yakomeje yavuze usanga ntawe hagati nteko igitekerezo avoka tutsi hutu interahamwe impuzamugambi incamake rukuru rwisumbuye ikirenga ubucuruzi rukiko urugereko ubuyobozi uhagarariye asobanura basobanura asanga anavuga akomeza bakomeza ikomeza asoza basaba yanasabwe yamureganye ruvuze imitere imiterere bigize ryabyo isesengura ibibazo icyemezo iburanisha inyandiko inkiko amagarama umuburanyi uretse usibye uwaretse iminsi umunsi inama amajyambere imiturire imiyoborere imikoreshereze ubutegetsi rusange nshinga tegeko ishinga intumwa amasezerano nyafurika afurika yunze ubumwe demokarasi riharanira kurengera ibidukikije kumenya igisobanuro ikindi abaminisitiri rwategetse icyakora byongeye mukuru murenge mudugudu mujyi gisirikare imisoro ubukemurampaka ikurikiranarubanza hashingiye dosiye bwanditsi imitungo abandi nabandi " +
  "avuga kuba ibyo ibi iyo iyi uru uyu aba abo ariko bityo nyuma mbere kandi naho kubera hashingiwe hakurikijwe rutegetse rwemeje rwasanze rusanga ababuranyi umwavoka me maitre banki kaminuza ikigo sosiyete koperative amafaranga ubutaka ubukungu uburenganzira " +
  "east africa african uganda kenya tanzania burundi congo kinshasa nairobi arusha kampala bujumbura goma bukavu kinyarwanda kiswahili gacaca abunzi umuganda ubudehe umuganura ikinyarwanda").split(/\s+/u));
// Written with a capital beside a surname, but no given name.
const COMMON = /^(?:the|law|article|court|courts|supreme|high|appeal|primary|intermediate|commercial|judge|justice|president|registrar|prosecution|prosecutor|prosecutorial|counsel|advocate|bailiff|minister|ministry|ministerial|order|presidential|district|sector|cell|village|province|city|republic|national|bank|ltd|plc|sarl|company|cooperative|university|hospital|school|church|authority|board|agency|office|facts|held|whereas|also|and|or|of|in|on|for|by|with|versus|v|vs|et|al|mr|mrs|ms|dr|me|hon|honourable|honorable|her|his|he|she|they|this|that|it|if|when|as|at|from|to|after|because|since|therefore|however|thus|furthermore|moreover|regarding|concerning|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|frw|rwf|usd|official|gazette|plot|house|road|hotel|group|insurance|general|civil|criminal|case|judgment|judgement|rwandan|p\.?j|j\.?p|j)$/iu;
const TITLE = /(?<!\p{L})(?:Mr|Mrs|Ms|Miss|Dr|Me|Maître|Maitre|Hon|Counsel|Judge|Justice|Advocate|Bailiff|Bwana|Madamu|Madame|Monsieur|named|called)\.?\s+((?:\p{Lu}[\p{L}'’-]+)(?:[ \t]+(?:\p{Lu}[\p{L}'’-]+|\p{Lu}\.)){0,3})/gu;
const CAPTION = /^[ \t]*(?:Re[. ]+)?((?:\p{Lu}[\p{Lu}'’.-]+[ \t,&]*){1,5}?)(?:[ \t]+ET[ \t]+AL\.?)?[ \t]+(?:v|vs|c|VS|V)\.?[ \t]+((?:\p{Lu}[\p{Lu}'’.-]+[ \t,&]*){1,5})/gmu;

let places: Set<string> | null = null;
const fold = (value: string): string => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/['’]/gu, "");
function isPlace(word: string): boolean {
  places ??= new Set([...rwandaPlaces()].map(fold));
  return places.has(word);
}

/** A word built like a Rwandan surname. */
export function rwandanSurname(word: string): boolean {
  const plain = fold(word);
  return plain.length >= 5 && RWANDAN.test(plain) && !NOT_NAMES.has(plain) && !isPlace(plain);
}

export function detectRwandanPersons(text: string): PiiSpan[] {
  const words = [...text.matchAll(WORD)].map((match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
  const lower = new Set([...text.matchAll(/(?<![\p{L}'’-])\p{Ll}[\p{L}'’-]*/gu)].map((match) => fold(match[0])));
  const spans = new Map<number, PiiSpan>();
  const add = (start: number, end: number): void => {
    if (!spans.has(start) || spans.get(start)!.end < end) spans.set(start, { start, end, kind: "PERSON", value: text.slice(start, end), confidence: 0.8, source: "AUTO" });
  };
  const beside = (left: number, right: number): boolean => right > left && /^(?:[ \t]*\r?\n?[ \t]*|[ \t]+\p{Lu}\.[ \t]+)$/u.test(text.slice(left, right));
  const given = (word: string): boolean => /^\p{Lu}\p{Ll}{2,}|^\p{Lu}{3,}$/u.test(word) && !COMMON.test(word) && !NOT_NAMES.has(fold(word)) && !isPlace(fold(word)) && !lower.has(fold(word));
  for (let index = 0; index < words.length; index += 1) {
    const { word } = words[index]!;
    // A word also written small in the text is a word of the language.
    // "Y’URUBANZA", "RW’IBICURUZWA": a joining particle, words of the language.
    if (!rwandanSurname(word) || lower.has(fold(word)) || /^[bcrwyzkmnt]\p{L}{0,2}['’]/iu.test(word)) continue;
    let from = index, to = index;
    while (to + 1 < words.length && to - index < 3 && beside(words[to]!.end, words[to + 1]!.start) && (given(words[to + 1]!.word) || rwandanSurname(words[to + 1]!.word))) to += 1;
    while (from > 0 && index - from < 2 && beside(words[from - 1]!.end, words[from]!.start) && given(words[from - 1]!.word)) from -= 1;
    add(words[from]!.start, words[to]!.end);
  }
  for (const pattern of [TITLE, CAPTION]) {
    for (const match of text.matchAll(pattern)) {
      for (const part of match.slice(1)) {
        if (!part) continue;
        const kept = part.replace(/[ \t,&]+$/u, "");
        const names = kept.split(/[ \t,&]+/u);
        // A party that is a firm or an office stays readable here (firm-names.ts masks private firms).
        if (names.some((item) => COMMON.test(item.replace(/\.$/u, "")) || isPlace(fold(item)))) continue;
        const start = text.indexOf(kept, match.index);
        if (start >= 0 && kept.length > 2) add(start, start + kept.length);
      }
    }
  }
  // The surname alone, wherever it stands, once the person was named.
  const known = new Set([...spans.values()].flatMap((span) => [...span.value.matchAll(WORD)].map((match) => match[0])).filter((word) => word.length >= 4 && !COMMON.test(word)).map(fold));
  const covered = [...spans.values()];
  for (const { word, start, end } of words) if (known.has(fold(word)) && !covered.some((span) => span.start <= start && end <= span.end)) add(start, end);
  return [...spans.values()].sort((a, b) => a.start - b.start);
}

const NUMBERS: Array<{ kind: PiiSpan["kind"]; regex: RegExp }> = [
  // National ID: 1 (citizen), 2 (refugee) or 3 (foreigner), year of birth, 8 or 7 (sex), order, issue, check.
  { kind: "ID_CARD", regex: /(?<![\d/-])([1-3][ ]?(?:19|20)\d{2}[ ]?[78][ ]?\d{7}[ ]?\d[ ]?\d{2})(?![\d/-])/gu },
  { kind: "NIP", regex: /\b(?:TIN|Tax(?:payer)? Identification Number|NIF)\b\s*(?:no\.?|number|n[°ºo])?\s*:?\s*(\d{9})(?!\d)/giu },
  { kind: "PHONE", regex: /(?<![\d/.-])((?:\+?250[ -]?|0)7[2389]\d?[ -]?\d{3}[ -]?\d{3,4})(?![\d/-])/gu },
  // Unique parcel identifier: province/district/sector/cell/parcel.
  { kind: "LAND_REGISTRY", regex: /(?<![\d/])([1-5]\/\d{2}\/\d{2}\/\d{2}\/\d{1,6})(?![\d/])/gu },
  { kind: "PASSPORT", regex: /\bpassport\s*(?:no\.?|number|n[°ºo])?\s*:?\s*([A-Z]{1,2}\d{6,8})(?!\w)/giu },
  { kind: "BIRTH_DATE", regex: /\b(?:born (?:on )?|date of birth\s*:?\s*|yavutse ku wa |né(?:e)? le )(\d{1,2}[/. -](?:\d{1,2}|\p{L}+)[/. -]\d{4}|\d{4}-\d{2}-\d{2})/giu }
];

/** For the pseudonymizer: nothing unless Rwanda is the chosen jurisdiction. */
export function detectRwandanData(text: string, country = activeCountry()): PiiSpan[] {
  if (country !== "RW") return [];
  const numbers = NUMBERS.flatMap(({ kind, regex }) => [...text.matchAll(regex)].map((match): PiiSpan => {
    const start = match.index + match[0].lastIndexOf(match[1]!);
    return { start, end: start + match[1]!.length, kind, value: match[1]!, confidence: 1, source: "AUTO" };
  }));
  return [...numbers, ...detectRwandanPersons(text)];
}
