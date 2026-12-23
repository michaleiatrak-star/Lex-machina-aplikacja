import type { NationalArticle } from "./readers.js";
import type { NationalFetch, NationalLawAnswer, NationalLawRequest } from "./national-law.js";

/**
 * Rwanda: amategeko.gov.rw, the official portal of laws (Ministry of Justice / Rwanda Law Reform Commission).
 * An act is a PDF of the Official Gazette in three columns: Kinyarwanda | English | French. The portal keeps every act
 * as published, without consolidated texts: an amending law is a separate act.
 *
 * Addresses: …/view/doc/{document}/{file} (language: ?lang=en|rw|fr, English by default) and
 * …/search/results?search={words}[&section=1.1 in force | 1.2 repealed | 2.1 judgments].
 * Only the portal's GET addresses are used.
 */
export const AMATEGEKO_HOST = /^(?:www\.)?amategeko\.gov\.rw$/u;
const API = "https://apis.amategeko.gov.rw/v1/site";

export type RwandaLanguage = "rw" | "en" | "fr";
type Word = { text: string; x: number; right: number; y: number };

const HEADINGS: Record<RwandaLanguage, RegExp> = {
  en: /^\s*Articles?[\s_]*(One|\d+(?:\s?(?:bis|ter|quater))?)\s*[:.]/gmu,
  rw: /^\s*Ingingo\s+ya\s+(mbere|\d+(?:\s?(?:bis|ter|quater))?)\s*[:.]/gmu,
  fr: /^\s*Article\s+(premier|\d+(?:\s?(?:bis|ter|quater))?)\s*[:.]/gmu
};
const FIRST = new Set(["One", "mbere", "premier"]);

/** The two gutters of a three-column page: near 1/3 and 2/3 of the text's width, where the fewest lines cross. */
function gutters(words: Word[]): [number, number] {
  const left = Math.min(...words.map((word) => word.x));
  const width = Math.max(...words.map((word) => word.right)) - left;
  const at = (share: number): number => {
    const middle = left + width * share;
    let best = { crossed: Number.POSITIVE_INFINITY, away: 0, x: middle };
    for (let x = Math.floor(left + width * (share - 0.09)); x < left + width * (share + 0.09); x += 1) {
      const crossed = words.filter((word) => word.x < x && x < word.right).length;
      const away = Math.abs(x - middle);
      if (crossed < best.crossed || (crossed === best.crossed && away < best.away)) best = { crossed, away, x };
    }
    return best.x;
  };
  return [at(1 / 3), at(2 / 3)];
}

export function rwandaLines(words: Word[]): string[] {
  const rows: Array<{ y: number; words: Word[] }> = [];
  for (const word of [...words].sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - word.y) <= 4) row.words.push(word);
    else rows.push({ y: word.y, words: [word] });
  }
  return rows.map((row) => row.words.sort((a, b) => a.x - b.x).map((word, index, all) => {
    const previous = all[index - 1];
    return (previous && word.x - previous.right > 1 ? " " : "") + word.text;
  }).join("").replace(/\s+/gu, " ").trim());
}

/** The text of one language column, pages in order (the gazette's running head and page numbers left out). */
/** A page in the gazette's three columns (Kinyarwanda, English, French). */
export function rwandaColumned(page: Word[]): boolean {
  if (page.length < 18) return false;
  const [first, second] = gutters(page);
  const crossing = page.filter((word) => (word.x < first && first < word.right) || (word.x < second && second < word.right)).length;
  const middle = (word: Word) => (word.x + word.right) / 2;
  const left = page.filter((word) => middle(word) < first).length, right = page.filter((word) => middle(word) >= second).length;
  return crossing <= page.length * 0.12 && Math.min(left, right, page.length - left - right) >= page.length * 0.15;
}

export function rwandaColumn(pages: Word[][], language: RwandaLanguage): string {
  const out: string[] = [];
  for (const page of pages) {
    const head = page.filter((word) => /Official Gaz/u.test(word.text)).sort((a, b) => b.y - a.y)[0];
    let words = head ? page.filter((word) => word.y < head.y - 6) : page;
    const bottom = Math.min(...words.map((word) => word.y));
    const last = words.filter((word) => word.y < bottom + 2);
    if (last.length === 1 && /^\d+$/u.test(last[0]!.text.trim())) words = words.filter((word) => word !== last[0]);
    if (words.length < 3) continue;
    const [first, second] = gutters(words);
    const middle = (word: Word) => (word.x + word.right) / 2;
    out.push(...rwandaLines(words.filter((word) => (language === "rw" ? middle(word) < first : language === "en" ? middle(word) >= first && middle(word) < second : middle(word) >= second))));
  }
  return out.join("\n");
}

/** Articles of a column; the table of contents (the first run of headings) is skipped. */
export function rwandaArticles(text: string, language: RwandaLanguage): NationalArticle[] {
  const headings = (pattern: RegExp) => [...text.matchAll(pattern)].map((match) => ({ unit: FIRST.has(match[1]!) ? "1" : match[1]!.replace(/\s/gu, ""), at: match.index }));
  const printed = headings(HEADINGS[language]);
  const firsts = printed.filter((head) => head.unit === "1");
  const from = (firsts[1] ?? firsts[0])?.at ?? 0;
  const known = new Set(printed.filter((head) => head.at >= from).map((head) => head.unit));
  // A heading the gazette printed without the colon ("Article 192 Public petition"): only for a number missing otherwise.
  const bare = headings(new RegExp(HEADINGS[language].source.replace("\\s*[:.]", "\\s+(?=\\p{Lu})"), "gmu")).filter((head) => !known.has(head.unit));
  const heads = [...printed, ...bare].filter((head) => head.at >= from).sort((a, b) => a.at - b.at);
  const articles = new Map<string, NationalArticle>();
  for (let index = 0; index < heads.length; index += 1) {
    const { unit, at } = heads[index]!;
    // A later heading of the same number is an annex or a quoted provision, not this act's article.
    if (articles.has(unit)) continue;
    const body = text.slice(at, heads[index + 1]?.at ?? text.length).trim();
    articles.set(unit, { unit, heading: body.split("\n", 1)[0]!, text: body, amendments: [] });
  }
  return [...articles.values()];
}

export async function rwandaPageCount(data: Uint8Array): Promise<number> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

export async function rwandaPages(data: Uint8Array): Promise<Word[][]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const document = await task.promise;
    const pages: Word[][] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const content = await (await document.getPage(number)).getTextContent();
      pages.push(content.items.flatMap((item) => ("str" in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, right: (item.transform[4] as number) + item.width, y: item.transform[5] as number }] : [])));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

type FileRecord = { file_url?: string; document?: { name?: string; date?: string; section?: string } };
type SearchHit = { _source?: Record<string, unknown>; highlight?: { file_text?: string[] } };

const SECTIONS: Record<string, string> = { "1.1": "obowiązujący według portalu", "1.2": "uchylony według portalu", "2.1": "orzeczenie", "2.2.1": "zbiór orzeczeń (Rwanda Law Reports)" };

export async function readRwanda(url: URL, request: NationalLawRequest, fetchImpl: NationalFetch): Promise<NationalLawAnswer> {
  const get = async (address: string, accept: string): Promise<ArrayBuffer> => {
    const reply = await fetchImpl(address, { headers: { accept }, signal: AbortSignal.timeout(120_000) });
    if (!reply.ok) throw new Error(`NATIONAL_LAW_SOURCE_${reply.status}`);
    return reply.arrayBuffer();
  };
  const json = async <T>(path: string): Promise<T> => (JSON.parse(new TextDecoder().decode(await get(`${API}/${path}`, "application/json"))) as { data: T }).data;

  const words = url.searchParams.get("search") ?? url.searchParams.get("keyword");
  if (words) {
    const section = url.searchParams.get("section");
    const query = new URLSearchParams({ start: "0", length: "10", language: "en", search: words.slice(0, 200), ...(section && SECTIONS[section] ? { section } : {}) });
    const found = await json<{ recordsFiltered: number; data: SearchHit[] }>(`documents/search?${query}`);
    const articles = found.data.map(({ _source: source = {}, highlight }): NationalArticle => {
      const title = String(source.document_name ?? "").replace(/\s+/gu, " ").trim();
      const excerpt = (highlight?.file_text ?? []).slice(0, 2).join(" … ").replace(/<\/?mark>/gu, "").replace(/\s+/gu, " ").slice(0, 500);
      return {
        unit: String(source.document_id ?? ""),
        heading: title,
        text: [title, `${SECTIONS[String(source.document_section)] ?? "dokument"}, ${String(source.document_date ?? "")}${source.document_case_no ? `, ${String(source.document_case_no)}` : ""}`, `https://www.amategeko.gov.rw/view/doc/${String(source.document_id)}/${String(source.file_id)}`, excerpt].filter(Boolean).join("\n"),
        amendments: []
      };
    });
    return { country: "RW", url: url.href, status: `amategeko.gov.rw: lista trafień (${found.recordsFiltered}), nie brzmienie przepisu`, articles, note: "otwórz akt adresem /view/doc/… z jednostką (Article N)" };
  }

  const file = /^\/view\/(?:toc\/)?doc\/\d+\/(\d+)\/?$/u.exec(url.pathname)?.[1];
  if (!file) throw new Error("NATIONAL_LAW_RW_DOCUMENT_REQUIRED");
  const found = await json<FileRecord | FileRecord[]>(`documents-files/${file}`);
  const record = Array.isArray(found) ? found[0] : found;
  const address = new URL(record?.file_url ?? "");
  if (address.protocol !== "https:" || address.hostname !== "files.amategeko.gov.rw") throw new Error("NATIONAL_LAW_RW_FILE_ADDRESS");
  const lang = url.searchParams.get("lang");
  const language: RwandaLanguage = lang === "rw" || lang === "fr" ? lang : "en";
  const pages = await rwandaPages(new Uint8Array(await get(address.href, "application/pdf")));
  const title = record?.document?.name?.replace(/\s+/gu, " ").trim();
  const base = {
    country: "RW",
    url: url.href,
    ...(title ? { title } : {}),
    ...(record?.document?.date ? { version: `Official Gazette z ${record.document.date}, tekst ogłoszony (portal nie ma tekstów jednolitych — sprawdź ustawy zmieniające)` } : {})
  };
  if (pages.every((page) => page.length < 5)) return { ...base, status: "skan bez warstwy tekstowej", articles: [], note: "brzmienie do odczytu z PDF (OCR), nie zweryfikowane" };
  const status = `Official Gazette (amategeko.gov.rw), ${SECTIONS[record?.document?.section ?? ""] ?? "dokument"}; kolumna ${{ en: "angielska", rw: "kinyarwanda", fr: "francuska" }[language]}; przy rozbieżności wersji rozstrzyga język, w którym akt uchwalono (przepis językowy aktu)`;
  if (record?.document?.section?.startsWith("2")) {
    const { judgmentParagraphs } = await import("./readers.js");
    return { ...base, status: "orzeczenie (amategeko.gov.rw)", articles: judgmentParagraphs(pages.map((page) => rwandaLines(page).join("\n")).join("\n").replace(/^\[(\d+)\]/gmu, "$1.")) };
  }
  const articles = rwandaArticles(rwandaColumn(pages, language), language);
  return { ...base, status, articles };
}
