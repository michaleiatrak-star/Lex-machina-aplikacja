// A fact told twice in the prose of a letter (the user, 2026-12-27: a repeated fact tires the judge; it may stand again
// only in a table, elsewhere the letter refers back to the first description). The application lists the places; whether
// one of them is a needed argument is for the author and the correcting call to say.

const MONTHS = "stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia";
const DATE = new RegExp(`\\d{1,2}\\s+(?:${MONTHS})\\s+\\d{4}`, "giu");
const QUOTED_FACT = /protok|wiadomoś|e-mail|pozwan|powód/iu;
const QUOTE = /„([^”]{25,})”/gu;
/** Sections that stand on their own: the demands, the evidence motions, the annexes. */
const STANDALONE = /żądani|wnios|petitum|dowod|dowód|załącznik|wykaz|informacj|spis|istota sprawy/iu;
const heading = (line: string) => /^#{1,4}\s/u.test(line) || /^\*\*[^*]{4,120}\*\*$/u.test(line) || (/^[^\p{Ll}]{8,120}$/u.test(line) && /\p{Lu}{4}/u.test(line));
const OWN = /^\s*(?:\||#|>|dow(?:ód|ody)\b|\*\*dow(?:ód|ody)|załącznik)/iu;
const STOP = /^(?:który|która|które|przez|został|została|zostało|tego|tych|także|jest|była|było|dnia|roku|powód|pozwan|strona|strony|sprawie|wynika)/u;

export type RepeatedFact = { fact: string; first: string; again: string };

const flat = (text: string) => text.replace(/⚠️?\[[^\]]*\]|[*_]/gu, " ").replace(/\s+/gu, " ").trim();
// "ust. 1", "sp. z o.o.", "r." end no sentence.
const sentences = (paragraph: string) => paragraph.split(/(?<=\p{L}{4,}[”")\]]*[.!?]|\br\.)\s+(?=[„"(]?\p{Lu})/u).filter((item) => item.length > 30);
const stems = (sentence: string) => new Set((sentence.toLocaleLowerCase("pl").match(/\p{L}{4,}/gu) ?? []).filter((word) => !STOP.test(word) && !new RegExp(`^(?:${MONTHS})$`, "u").test(word)).map((word) => word.slice(0, 4)));

export function repeatedFacts(letter: string): RepeatedFact[] {
  const lines = letter.split("\n");
  // The heading of the letter and the marking of the parties come before the first section of demands or grounds.
  const from = lines.findIndex((line) => heading(line.trim()) && /żądani|wnios|petitum|uzasadnien|stan faktyczny/iu.test(line));
  if (from < 0) return [];
  let standalone = false;
  const told: Array<{ text: string; paragraph: number; dates: Set<string>; stems: Set<string>; quotes: string[] }> = [];
  lines.slice(from).forEach((line, paragraph) => {
    if (heading(line.trim())) standalone = STANDALONE.test(line) && !/uzasadnien/iu.test(line);
    if (standalone || heading(line.trim()) || OWN.test(line)) return;
    for (const text of sentences(flat(line))) {
      // A judgment is named by its date each time.
      if (/\bwyrok|uchwał[aęy]|postanowieni[eau] S/iu.test(text) && !QUOTED_FACT.test(text)) continue;
      told.push({
        text, paragraph,
        dates: new Set((text.match(DATE) ?? []).map((date) => date.toLocaleLowerCase("pl").replace(/\s+/gu, " "))),
        stems: stems(text),
        quotes: [...text.matchAll(QUOTE)].map((match) => match[1]!.toLocaleLowerCase("pl").replace(/[^\p{L}\d ]/gu, "").trim())
      });
    }
  });
  const found: RepeatedFact[] = [];
  told.forEach((again, index) => {
    for (const first of told.slice(0, index)) {
      if (first.paragraph === again.paragraph) continue;
      const quote = again.quotes.find((item) => first.quotes.some((other) => other.includes(item) || item.includes(other)));
      const date = [...again.dates].find((item) => first.dates.has(item));
      const shared = [...again.stems].filter((item) => first.stems.has(item)).length;
      const overlap = shared / Math.min(first.stems.size, again.stems.size);
      const same = date && ((shared >= 4 && overlap >= 0.4) || (shared >= 3 && overlap >= 0.6));
      if (!quote && !same) continue;
      found.push({ fact: quote ? "ten sam cytat" : `to samo zdarzenie (${date})`, first: first.text.slice(0, 220), again: again.text });
      return;
    }
  });
  return found.slice(0, 12);
}

/** For the reviewers' reports; empty when every fact is told once. */
export function repeatedFactsNote(letter: string): string {
  const found = repeatedFacts(letter);
  return found.length
    ? [
        "### FAKTY OPISANE DRUGI RAZ (kontrola aplikacji)",
        "Fakt opisuje się w tekście raz, a powtórzyć go wolno tylko w tabeli. W drugim miejscu wystarczy odesłanie i to, co z faktu wynika. Lista jest mechaniczna: pozycję, w której data tylko oznacza dokument albo wchodzi do rachunku, pomiń.",
        ...found.map((item) => `- ${item.fact}. Najpierw: „${item.first.slice(0, 160)}”. Ponownie: „${item.again.slice(0, 220)}”`)
      ].join("\n")
    : "";
}
