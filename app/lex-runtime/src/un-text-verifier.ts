import { readCopy, writeCopy, type EuFetch } from "./eu-law-verifier.js";
import type { VerificationRecord } from "./verification-ledger.js";

// International texts no journal of laws promulgates: the articles of the International Law Commission, a declaration
// of the General Assembly, the Statute of the ICJ (promulgated with the UN Charter under one address, so its article
// numbers mean two provisions there). Answers on international law cite them constantly and each citation stood as
// unverified, for no source of the application had the text (own case set 2026-12-31). Read at the UN's or the Court's
// own page, once; the text is kept next to the copies of EU law and never shipped with the application.

export type UnText = { key: string; name: string; title: string; url: string };

/** `key` is the address the treaty table gives (treaty-names.ts); each page was read on 2026-12-31. */
export const UN_TEXTS: readonly UnText[] = [
  { key: "UN/ARSIWA", name: "ARSIWA", title: "Responsibility of States for Internationally Wrongful Acts (ILC 2001, A/RES/56/83)", url: "https://legal.un.org/ilc/texts/instruments/english/draft_articles/9_6_2001.pdf" },
  { key: "UN/ARIO", name: "ARIO", title: "Draft articles on the responsibility of international organizations (ILC 2011)", url: "https://legal.un.org/ilc/texts/instruments/english/draft_articles/9_11_2011.pdf" },
  { key: "UN/ADP", name: "artykułów KPM o ochronie dyplomatycznej", title: "Draft Articles on Diplomatic Protection (ILC 2006)", url: "https://legal.un.org/ilc/texts/instruments/english/draft_articles/9_8_2006.pdf" },
  { key: "UN/PREVENTION", name: "artykułów KPM o zapobieganiu szkodom transgranicznym", title: "Prevention of Transboundary Harm from Hazardous Activities (ILC 2001)", url: "https://legal.un.org/ilc/texts/instruments/english/draft_articles/9_7_2001.pdf" },
  { key: "UN/UNDRIP", name: "UNDRIP", title: "United Nations Declaration on the Rights of Indigenous Peoples (A/RES/61/295)", url: "https://documents.un.org/api/symbol/access?s=A/RES/61/295&l=en&t=pdf" },
  { key: "UN/ICJ-STATUTE", name: "Statutu MTS", title: "Statute of the International Court of Justice", url: "https://www.icj-cij.org/statute" }
];

export const UN_TEXT_HOSTS = [...new Set(UN_TEXTS.map((item) => new URL(item.url).hostname))];

export const unText = (act: string): UnText | null => UN_TEXTS.find((item) => item.key === act.trim()) ?? null;

const HEADING = /^[ \t]*Article[ \t]+(\d+|l)[ \t]*[\d*]{0,2}[ \t]*$/u;

/** The articles by number: a heading "Article 31" alone in its line, the next number each time (a list of contents or a
 * cross-reference opens no article). The PDF of the ILC writes "Article l" for the first one. */
export function unArticles(text: string): Record<string, string> {
  const found: Record<string, string[]> = {};
  let current = 0;
  for (const line of text.split(/\r?\n/u)) {
    const number = HEADING.exec(line)?.[1]?.replace("l", "1");
    if (number && Number(number) === current + 1) {
      current += 1;
      found[current] = [];
      continue;
    }
    if (current) found[current]!.push(line.trim());
  }
  return Object.fromEntries(Object.entries(found).map(([number, lines]) => [number, lines.join("\n").replace(/\n{2,}/gu, "\n").trim()]));
}

const ENTITIES: Record<string, string> = { amp: "&", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", quot: "\"", lt: "<", gt: ">" };
function htmlLines(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/giu, "")
    .replace(/<br\s*\/?>|<\/(?:p|h\d|li|div|tr)>/giu, "\n")
    .replace(/<[^>]+>/gu, "")
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(\p{L}+);/gu, (whole, name: string) => ENTITIES[name] ?? whole);
}

async function articlesOf(fetcher: EuFetch, item: UnText): Promise<{ articles: Record<string, string>; readAt: string }> {
  const file = `un-${item.key.slice(3).toLowerCase()}.json`;
  const held = await readCopy(file);
  if (held) {
    try {
      const parsed = JSON.parse(held) as { articles: Record<string, string>; readAt: string };
      if (parsed.articles && Object.keys(parsed.articles).length) return parsed;
    } catch {
      // An unreadable copy: read again.
    }
  }
  const response = await fetcher(item.url, { signal: AbortSignal.timeout(40_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${item.url}`);
  const body = new Uint8Array(await response.arrayBuffer());
  let text: string;
  if (body[0] === 0x25 && body[1] === 0x50) {
    const { LocalPdfTextExtractor } = await import("./pdf-text-extractor.js");
    text = (await new LocalPdfTextExtractor(undefined, { lines: true }).extract(body)).text;
  } else text = htmlLines(new TextDecoder().decode(body));
  const read = { articles: unArticles(text), readAt: new Date().toISOString() };
  if (Object.keys(read.articles).length < 5) throw new Error(`No articles read from ${item.url}`);
  await writeCopy(file, JSON.stringify(read));
  return read;
}

/** One article (and its paragraph, when cited) of such a text. */
export async function verifyUnArticle(args: { fetcher: EuFetch; claim: string; item: UnText; toolCallId: string; now: string }): Promise<VerificationRecord> {
  const { articles, readAt } = await articlesOf(args.fetcher, args.item);
  const number = /art(?:ykuł\p{L}*|\.)?\s*(\d+)/iu.exec(args.claim)?.[1] ?? "";
  const text = articles[number];
  const paragraph = /ust\.?\s*(\d+)/iu.exec(args.claim)?.[1];
  const held = Boolean(text) && (!paragraph || new RegExp(`(?:^|\\n)\\s*${paragraph}\\.\\s`, "u").test(text!) || (paragraph === "1" && !/(?:^|\n)\s*2\.\s/u.test(text!)));
  return {
    claim: args.claim,
    kind: "statute",
    sourceUrl: args.item.url,
    sourceTier: "R1",
    fetchedAt: args.now,
    toolCallId: args.toolCallId,
    verificationMethod: "web_fetch",
    sourceFormat: "TEXT",
    status: held ? "VERIFIED" : "UNVERIFIED",
    evidence: held
      ? `[${args.item.title}; tekst angielski odczytany ${readAt.slice(0, 10)}. To nie jest akt ogłoszony w Dzienniku Ustaw ani umowa ratyfikowana, jeżeli tytuł tego nie mówi; cytat po polsku jest tłumaczeniem własnym.]\nArticle ${number}\n${text!.slice(0, 6_000)}`
      : `${args.item.title}: ${text ? `Article ${number} nie ma powołanego ustępu.\n${text.slice(0, 600)}` : `nie ma artykułu ${number}.`}`
  };
}
