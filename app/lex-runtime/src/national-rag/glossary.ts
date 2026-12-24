import type { NationalLawStore } from "./store.js";

/**
 * A dictionary of a country's own language, made from its acts: the gazette prints every article in Kinyarwanda and in
 * English, so the English words that stand in the same articles as "igeragezwa" say what it means ("probation").
 * A local model does not know the language ("How long is maternity leave?" came out as "When does the statute of
 * limitations expire?", 2026-12-24) and a general translator knows it from religious texts ("worker" -> "minister").
 */
const TOP = 3;
/** Shared articles over all articles of both words (Dice); below it the pair is chance. */
const LEAST = 0.12;
const RARE = 4;
/** Built anew when the pairs of articles changed by more than a twentieth. */
const GROWTH = 0.05;
const FEWEST_PAIRS = 200;
const EVERYWHERE = new Set("the and for shall with from that this are any its not has have been other which under who may his her their such than into was were article law following relating applicable concerned accordance".split(" "));

export const glossaryWords = (text: string): string[] => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[a-z]{3,}/gu) ?? [];

type Index = { words: string[]; rows: number[][]; ofRow: number[][] };
/** The server answers other requests between the portions of the work. */
type Breath = () => Promise<void>;
const PORTION = 400;
async function index(texts: string[], skip: ReadonlySet<string>, breath: Breath): Promise<Index> {
  const seen = new Map<string, number[]>();
  for (const [row, text] of texts.entries()) {
    if (row % PORTION === PORTION - 1) await breath();
    for (const word of new Set(glossaryWords(text.slice(0, 3_000)))) if (!skip.has(word)) {
      const rows = seen.get(word);
      if (rows) rows.push(row);
      else seen.set(word, [row]);
    }
  }
  await breath();
  const words = [...seen.keys()].filter((word) => seen.get(word)!.length >= RARE);
  const rows = words.map((word) => seen.get(word)!);
  const ofRow: number[][] = texts.map(() => []);
  rows.forEach((list, word) => { for (const row of list) ofRow[row]!.push(word); });
  return { words, rows, ofRow };
}

// "rukuraho" is ru- (the court) + "gukuraho", to remove: a verb of a question stands under its infinitive in the dictionary.
const INFINITIVE_OFTENER = 3;
const VERB_PREFIXES = ["aba", "ba", "bi", "bu", "bya", "bwa", "cya", "gi", "ha", "ka", "ki", "ku", "kwa", "mu", "ri", "ru", "rwa", "rya", "tu", "twa", "wa", "ya", "za", "zi", "a", "i", "n", "u", "y"];
/** The infinitives a word may be a form of (gu- before a voiceless consonant, ku- before another, kw- before a vowel). */
export function infinitives(word: string): string[] {
  return [...new Set(VERB_PREFIXES.filter((prefix) => word.startsWith(prefix) && word.length - prefix.length >= 4).map((prefix) => {
    const stem = word.slice(prefix.length);
    return `${/^[aeiou]/u.test(stem) ? "kw" : /^[cfhkpst]/u.test(stem) ? "gu" : "ku"}${stem}`;
  }))].filter((infinitive) => infinitive !== word);
}

/** Each word of the first texts with the words of the second that mean it, the likeliest first. */
export async function glossaryOf(pairs: Array<{ own: string; english: string }>, breath: Breath = () => new Promise((resolve) => setImmediate(resolve))): Promise<Map<string, string[]>> {
  const own = await index(pairs.map((pair) => pair.own), new Set(), breath);
  const english = await index(pairs.map((pair) => pair.english), EVERYWHERE, breath);
  const found = new Map<string, string[]>();
  const together = new Uint32Array(english.words.length);
  let work = 0;
  for (let word = 0; word < own.words.length; word += 1) {
    const rows = own.rows[word]!, touched: number[] = [];
    for (const row of rows) for (const other of english.ofRow[row]!) {
      if (!together[other]) touched.push(other);
      together[other]! += 1;
      work += 1;
    }
    const best = touched.map((other) => ({ other, score: (2 * together[other]!) / (rows.length + english.rows[other]!.length) }))
      .filter(({ score }) => score >= LEAST).sort((a, b) => b.score - a.score).slice(0, TOP);
    for (const other of touched) together[other] = 0;
    if (best.length) found.set(own.words[word]!, best.map(({ other }) => english.words[other]!));
    if (work > 400_000) {
      work = 0;
      await breath();
    }
  }
  // A form met in few articles takes chance neighbours ("rukuraho" = seeker, declined, bone): its infinitive speaks for it
  // when it stands in several times as many. Not the other way round: a rare "infinitive" of a common word is another word.
  const often = new Map(own.words.map((word, at) => [word, own.rows[at]!.length]));
  const byInfinitive = new Map<string, string[]>();
  for (const word of found.keys()) {
    const base = infinitives(word).filter((infinitive) => found.has(infinitive) && often.get(infinitive)! >= INFINITIVE_OFTENER * often.get(word)!).sort((a, b) => often.get(b)! - often.get(a)!)[0];
    if (base) byInfinitive.set(word, found.get(base)!);
  }
  return new Map([...found, ...byInfinitive]);
}

/** Makes the country's dictionary once its texts are here, and again when they grew. */
export async function refreshGlossary(store: NationalLawStore): Promise<boolean> {
  const language = store.source.glossary?.language;
  if (!language) return false;
  const { pairs, built } = store.glossaryState(language);
  if (pairs < FEWEST_PAIRS || (built && Math.abs(pairs - built) <= built * GROWTH)) return false;
  const texts: Array<{ own: string; english: string }> = [];
  for (let after = 0; ;) {
    const part = store.glossaryPairs(language, after, PORTION);
    if (!part.length) break;
    texts.push(...part);
    after = part.at(-1)!.id;
    await new Promise((resolve) => setImmediate(resolve));
  }
  store.putGlossary(await glossaryOf(texts), pairs);
  return true;
}

// Two words together say what neither says alone: "ikiruhuko" is any leave, "ikiruhuko cy'umwaka" annual leave.
const PHRASE_FEWEST = 7, PHRASE_MOST = 500, PHRASE_LEAST = 0.4, PHRASE_CANDIDATES = 12;
type Phrase = { own: string; meaning: string[]; score: number };
function phraseMeaning(store: NationalLawStore, language: string, own: string): Phrase | null {
  const texts = store.phraseInEnglish(language, own, PHRASE_MOST);
  if (!texts || texts.length < PHRASE_FEWEST) return null;
  const count = new Map<string, number>();
  for (const text of texts) {
    const words = glossaryWords(text).filter((word) => !EVERYWHERE.has(word));
    for (const pair of new Set(words.slice(1).map((word, at) => `${words[at]} ${word}`))) count.set(pair, (count.get(pair) ?? 0) + 1);
  }
  const best = [...count].sort((a, b) => b[1] - a[1]).slice(0, PHRASE_CANDIDATES)
    .map(([pair, together]) => ({ pair, score: (2 * together) / (texts.length + Math.max(together, store.phraseCount(pair))) }))
    .filter(({ score }) => score >= PHRASE_LEAST).sort((a, b) => b.score - a.score);
  return best.length ? { own, meaning: best.filter(({ score }) => score >= best[0]!.score * 0.85).slice(0, 2).map(({ pair }) => pair), score: best[0]!.score } : null;
}
/** Neighbouring words of the question, also over a connecting particle (cy', ry', yo, cyo, mu). */
export function questionPhrases(question: string): string[] {
  const words = question.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[a-z]+/gu) ?? [];
  const particle = (word: string | undefined): boolean => word !== undefined && word.length <= 3;
  return [...new Set(words.flatMap((word, at) => {
    if (particle(word)) return [];
    const end = particle(words[at + 1]) ? at + 2 : at + 1;
    return words[end] && !particle(words[end]) ? [words.slice(at, end + 1).join(" ")] : [];
  }))].slice(0, 30);
}

/** "ikiruhuko cy umwaka = annual leave", then "igeragezwa = probation / trials", for a question; empty for another language or without the dictionary. */
export function questionGlossary(store: NationalLawStore, question: string, language: string | null): string[] {
  const own = store.source.glossary;
  if (!own || language !== own.language) return [];
  const words = [...new Set(question.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[a-z]{2,}/gu) ?? [])].slice(0, 80);
  const held = store.glossary([...new Set(words.flatMap((word) => [word, ...infinitives(word)]))]);
  if (!held.size) return [];
  const phrases = questionPhrases(question).flatMap((phrase) => phraseMeaning(store, own.language, phrase) ?? []).sort((a, b) => b.score - a.score);
  return [...phrases.map((phrase) => `${phrase.own} = ${phrase.meaning.join(" / ")}`), ...words.flatMap((word) => {
    const meaning = own.questionWords[word] ?? (held.get(word) ?? infinitives(word).map((infinitive) => held.get(infinitive)).find(Boolean))?.join(" / ");
    return meaning && meaning !== word ? [`${word} = ${meaning}`] : [];
  })];
}

/** Without the model's translation the search still gets the first meaning of each word. */
export function glossaryQuery(glossary: readonly string[]): { question: string; terms: string } | null {
  const words = glossary.map((line) => line.slice(line.indexOf(" = ") + 3).split(" / ")[0]!);
  return words.length ? { question: words.join(" "), terms: "" } : null;
}

/**
 * The question for a model that does not know the language: as asked, with the official meaning of its words and pairs of
 * words. The rough translation used for the search is not shown: the model answered it instead of the question. Measured
 * 2026-12-24 with a local 12B model on 14 questions in Kinyarwanda, right answers: with it 9, without it 11 (without the
 * pairs of words 8).
 */
export const glossedQuestion = (question: string, glossary: readonly string[]): string =>
  `The question is in Kinyarwanda: "${question}"\nIts words in the official translations of the statutes:\n${glossary.join("\n")}\nAnswer the question in English. First work out what it asks from its words and the glossary, then use the article that answers exactly that; ignore articles on other matters. Do not repeat the question. Write what the article says (the conditions, the period, the amount, the penalty), then the act and the number of the article; the number alone is no answer.`;
