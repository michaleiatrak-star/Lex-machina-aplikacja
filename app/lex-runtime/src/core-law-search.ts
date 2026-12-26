/**
 * Ranked full-text search over core law articles (BM25).
 *
 * Polish is heavily inflected, so terms are reduced to a short stem (the first
 * six letters after diacritics folding): "zapłaty", "zapłatą" and "zapłacie"
 * meet at "zaplat"/"zaplac" closely enough for retrieval, and a question in
 * natural language ranks the right articles without every word matching.
 */

const STOPWORDS = new Set(
  (
    "a aby albo ale bez by byc byl byla bylo czy dla do gdy gdzie i ich ile im jak jaka jakie jaki jest jestem " +
    "jego jej juz ktora ktore ktory kto lub ma mam mi moge moze mozna na nad nie niz o od oraz po pod przez przy " +
    "sa sie so ta tak tego tej to tu ty w we wiec z za ze zeby zgodnie art ust pkt lit par paragraf ustawa ustawy " +
    "kodeks kodeksu prosze czym jesli jezeli co mnie moj moja moje"
  ).split(" ")
);

export function searchStems(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOPWORDS.has(word))
    .map((word) => (/^\d+$/.test(word) ? word : word.slice(0, 6)));
}

// Everyday names of offences and acts differ from the statutory wording
// ("kradzież" vs "kto kradnie / zabiera w celu przywłaszczenia"). A question
// stem adds the stems the statutes use for the same act.
const QUERY_EXPANSIONS: Record<string, string[]> = {
  kradzi: ["kradni", "zabier", "przywl"],
  ukradl: ["kradni", "zabier", "przywl"],
  ukradz: ["kradni", "zabier", "przywl"],
  wlaman: ["kradni", "wlaman"],
  rozboj: ["kradni", "przemo"],
  przywl: ["przywl", "powier"],
  oszust: ["wprowa", "niekor", "rozpor"],
  oszuka: ["wprowa", "niekor", "rozpor"],
  zabojs: ["zabija"],
  zabici: ["zabija"],
  grozb: ["grozi"],
  grozba: ["grozi"],
  zniszc: ["niszcz", "uszkad"],
  uszkod: ["niszcz", "uszkad"],
  pobici: ["pobici", "bojce"],
  bojka: ["bojce", "pobici"],
  pijan: ["nietrz", "odurz"],
  alkoho: ["nietrz", "odurz"],
  nietrz: ["nietrz", "odurz"],
  nekani: ["uporcz", "nekaj"],
  stalki: ["uporcz", "nekaj"],
  znies: ["znies", "zniewa"],
  obraz: ["zniewa", "znies"],
  wymusz: ["wymusz", "przemo", "grozb"]
};

export function expandQueryStems(stems: string[]): string[] {
  const expanded = new Set(stems);
  for (const stem of stems) {
    for (const [prefix, extra] of Object.entries(QUERY_EXPANSIONS)) {
      if (stem.startsWith(prefix)) {
        for (const item of extra) expanded.add(item);
      }
    }
  }
  return [...expanded];
}

export type SearchableArticle = {
  eli: string;
  title: string;
  article: string;
  text: string;
};

// The index keeps references only; article text is read back from the act.
// `unit`: the paragraph ("ust. 2", "§ 3") of a long article that matched best.
export type SearchHit = Omit<SearchableArticle, "text"> & { score: number; unit?: string };

// Long articles are indexed per paragraph: BM25 length normalisation otherwise
// buries the one matching paragraph of a 20-paragraph article under short ones.
const SPLIT_MIN_STEMS = 120;

export type ArticleUnit = { unit: string | null; text: string };

/** Paragraphs ("1. …" = ust., "§ 1. …") of an article; one unit when it has none. */
export function articleUnits(text: string): ArticleUnit[] {
  // "Art. 3. § 1. …" i "Art. 10. 1. …": pierwszy ustęp stoi w linii nagłówka.
  const heading = /^\s*(?:Art\.\s*\d+[a-z]{0,4}\.|Artykuł\s+\d+[a-z]{0,4}\.?)[ \t]*/u.exec(text)?.[0] ?? "";
  const body = text.slice(heading.length);
  // A line broken after a reference ("w ust.\n3. …" of a PDF line) starts no unit (legal-cite-pl #14).
  const marks = [...body.matchAll(/(?:^|\n)[ \t]*(?<!(?:^|[^\p{L}])(?:[Aa]rt|[Uu]st|poz|[Pp]ar|pkt|lit)\.\s*)(§\s*\d+[a-z]{0,3}|\d+[a-z]{0,3})\.\s/gu)].map((match) => ({
    label: match[1]!.startsWith("§") ? match[1]!.replace(/\s+/g, " ") : `ust. ${match[1]}`,
    start: match.index! + (match[0].startsWith("\n") ? 1 : 0)
  }));
  if (marks.length < 2) return [{ unit: null, text }];
  const head = (heading + body.slice(0, marks[0]!.start)).trim();
  return marks.map((mark, index) => ({
    unit: mark.label,
    // The heading keeps a heading-only term findable from each paragraph.
    text: `${head}\n${body.slice(mark.start, marks[index + 1]?.start ?? body.length).trim()}`
  }));
}

const K1 = 1.2;
const B = 0.75;

export class CoreLawSearchIndex {
  private readonly docs: Array<Omit<SearchableArticle, "text"> & { unit?: string }> = [];
  private readonly lengths: number[] = [];
  // Per stem: document, count, document, count, … (a pair object per posting took three times the memory).
  private readonly postings = new Map<string, number[]>();
  // The documents of one source (an act's text), so that a newly downloaded text replaces only its own.
  private readonly sources = new Map<string, [number, number]>();
  private readonly removed = new Set<number>();
  private totalLength = 0;

  constructor(articles: Iterable<SearchableArticle> = []) {
    this.add("", articles);
  }

  has(source: string): boolean {
    return this.sources.has(source);
  }

  sourceKeys(): string[] {
    return [...this.sources.keys()].filter(Boolean);
  }

  remove(source: string): void {
    const range = this.sources.get(source);
    if (!range) return;
    this.sources.delete(source);
    for (let id = range[0]; id < range[1]; id += 1) {
      this.removed.add(id);
      this.totalLength -= this.lengths[id]!;
    }
  }

  /** Removed documents still take room in the lists: past a third, building anew is cheaper. */
  get worn(): boolean {
    return this.removed.size * 3 > this.docs.length && this.removed.size > 1_000;
  }

  add(source: string, articles: Iterable<SearchableArticle>): void {
    this.remove(source);
    const first = this.docs.length;
    for (const article of articles) {
      const whole = searchStems(article.text);
      const units = whole.length >= SPLIT_MIN_STEMS ? articleUnits(article.text) : [{ unit: null, text: article.text }];
      for (const unit of units) {
        const id = this.docs.length;
        this.docs.push({
          eli: article.eli,
          title: article.title,
          article: article.article,
          ...(unit.unit ? { unit: unit.unit } : {})
        });
        const stems = units.length === 1 ? whole : searchStems(unit.text);
        this.lengths.push(stems.length);
        this.totalLength += stems.length;
        const counts = new Map<string, number>();
        for (const stem of stems) counts.set(stem, (counts.get(stem) ?? 0) + 1);
        for (const [stem, count] of counts) {
          const list = this.postings.get(stem);
          if (list) list.push(id, count);
          else this.postings.set(stem, [id, count]);
        }
      }
    }
    this.sources.set(source, [first, this.docs.length]);
  }

  get size(): number {
    return this.docs.length - this.removed.size;
  }

  search(query: string, options: { eli?: string; limit?: number } = {}): SearchHit[] {
    const stems = expandQueryStems([...new Set(searchStems(query))]);
    const scores = new Map<number, number>();
    const n = this.size;
    const averageLength = n ? this.totalLength / n : 1;
    for (const stem of stems) {
      const list = this.postings.get(stem);
      if (!list) continue;
      let holding = list.length / 2;
      if (this.removed.size) for (let at = 0; at < list.length; at += 2) if (this.removed.has(list[at]!)) holding -= 1;
      if (!holding) continue;
      const idf = Math.log(1 + (n - holding + 0.5) / (holding + 0.5));
      for (let at = 0; at < list.length; at += 2) {
        const id = list[at]!;
        const tf = list[at + 1]!;
        if (this.removed.has(id)) continue;
        if (options.eli && this.docs[id]!.eli !== options.eli) continue;
        const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * this.lengths[id]!) / averageLength));
        scores.set(id, (scores.get(id) ?? 0) + idf * norm);
      }
    }
    // One hit per article: its best paragraph.
    const best = new Map<string, [number, number]>();
    for (const [id, score] of scores) {
      const doc = this.docs[id]!;
      const key = `${doc.eli}\u0000${doc.article}`;
      const current = best.get(key);
      if (!current || score > current[1]) best.set(key, [id, score]);
    }
    return [...best.values()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, options.limit ?? 10)
      .map(([id, score]) => ({ ...this.docs[id]!, score: Math.round(score * 100) / 100 }));
  }
}
