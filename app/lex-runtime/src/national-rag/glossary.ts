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
  return found;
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

/** "igeragezwa = probation / trials", for the words of a question; empty for another language or without the dictionary. */
export function questionGlossary(store: NationalLawStore, question: string, language: string | null): string[] {
  const own = store.source.glossary;
  if (!own || language !== own.language) return [];
  const words = [...new Set(question.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[a-z]{2,}/gu) ?? [])].slice(0, 80);
  const held = store.glossary(words);
  if (!held.size) return [];
  return words.flatMap((word) => {
    const meaning = own.questionWords[word] ?? held.get(word)?.join(" / ");
    return meaning && meaning !== word ? [`${word} = ${meaning}`] : [];
  });
}

/** Without the model's translation the search still gets the first meaning of each word. */
export function glossaryQuery(glossary: readonly string[]): { question: string; terms: string } | null {
  const words = glossary.map((line) => line.slice(line.indexOf(" = ") + 3).split(" / ")[0]!);
  return words.length ? { question: words.join(" "), terms: "" } : null;
}

/** The question for a model that does not know the language: as asked, with the words' official meaning and the translation marked as rough. */
export const glossedQuestion = (question: string, glossary: readonly string[], translation: string): string =>
  `The question is in Kinyarwanda: "${question}"\nIts words in the official translations of the statutes:\n${glossary.join("\n")}\nA rough machine translation, which may be wrong: "${translation}"\nAnswer the original question in English.`;
