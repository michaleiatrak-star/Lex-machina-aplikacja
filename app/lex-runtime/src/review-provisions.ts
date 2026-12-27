import type { CoreLawIndex } from "./core-law-index.js";
import { postConsolidationImpact, resolveActByTitle } from "./core-law-verification.js";
import { detectLegalReferences } from "./finalization-gate.js";
import { normalizeArticleId } from "./source-anchor.js";

export type ReviewProvisionIndex = Pick<CoreLawIndex, "resolve" | "summary" | "summaries" | "currentRecord"> & Partial<Pick<CoreLawIndex, "record">>;
export type DeadProvision = { article: string; act: string; eli: string; state: "REPEALED" | "MISSING" };

const STATUTE = /^(?:art\.?|artykuł\p{L}*)\s*(\d+\p{L}{0,2}[⁰¹²³⁴⁵⁶⁷⁸⁹]*\p{L}{0,2}(?:\[\d+\p{L}*\]|\^\d+\p{L}*)?)(?![\d\p{L}]).*?\s([A-ZĄĆĘŁŃÓŚŹŻ]{2,8})$/iu;
const REPEALED = /^Art\.?\s*\S+\s*\((?:uchylon|skreślon|pominięt)\p{L}*\)/iu;
const SAYS_SO = /uchylon|skreślon|nie istnieje|nie ma takiego|już nie obowiązuje/iu;

/**
 * Provisions a reviewer relies on that are repealed or not in the act, by the local copy of ELI. Two reviews of four
 * letters held against them a declaration that a repealed article had required (2026-12-27). Left out: what the letter
 * itself cites (then the remark may be about just that), a line that already says the article is gone, and an article
 * an amendment after the consolidated text may have touched.
 */
export function deadProvisions(report: string, draft: string, index: ReviewProvisionIndex): DeadProvision[] {
  const cited = (text: string) =>
    detectLegalReferences(text).flatMap((reference) => {
      const match = reference.kind === "statute" ? STATUTE.exec(reference.claim.trim()) : null;
      return match ? [{ article: normalizeArticleId(match[1]!), act: match[2]!.toUpperCase(), lineText: reference.lineText }] : [];
    });
  const inLetter = new Set(cited(draft).map((item) => `${item.act} ${item.article}`));
  const found = new Map<string, DeadProvision>();
  for (const { article, act, lineText } of cited(report)) {
    const key = `${act} ${article}`;
    if (found.has(key) || inLetter.has(key) || SAYS_SO.test(lineText)) continue;
    const eli = index.resolve(act)?.eli ?? resolveActByTitle(index, act);
    const record = eli ? index.currentRecord(eli) : null;
    if (!eli || !record || !record.articleOrder.length || record.textSource === "ocr") continue;
    const text = record.articles[article];
    if (text !== undefined && !REPEALED.test(text.trim())) continue;
    const later = index.summary(eli)?.amendmentsAfter ?? [];
    if (later.length && postConsolidationImpact(index, later.map((item) => item.eli), article, index.summary(eli)?.title ?? undefined, record.text).status !== "UNAFFECTED") continue;
    found.set(key, { article, act, eli, state: text === undefined ? "MISSING" : "REPEALED" });
  }
  return [...found.values()];
}

/** The note under the reports: whoever brings the remarks into the letter must drop those resting on these articles. */
export function deadProvisionsNote(items: readonly DeadProvision[]): string {
  if (!items.length) return "";
  return [
    "KONTROLA PRZEPISÓW W UWAGACH (aplikacja, kopia ELI):",
    ...items.map((item) => `- art. ${item.article} ${item.act}: ${item.state === "REPEALED" ? "uchylony" : "nie ma takiego artykułu"} (${item.eli}).`),
    "Uwagę opartą na takim przepisie odrzuć."
  ].join("\n");
}
