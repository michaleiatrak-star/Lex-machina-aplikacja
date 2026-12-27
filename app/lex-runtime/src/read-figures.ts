// Figures read from official sources in a case: in its earlier steps and by its reviewers. The check of a letter's
// figures (unsourced-figures.ts) knew only the texts of the current answer, so a rate of the NBP read three steps
// before and a penalty rate the reviewers read in a judgment became empty fields in the finished statement of claim
// (live run 2026-12-27). Only the figures are kept, in memory, by case; a page of the open web gives none.

const CASES_AT_MOST = 40;
const FIGURES_AT_MOST = 6_000;
const OFFICIAL_TOOL = /^(?:get_federated_legal_document|call_federated_legal_source|read_case_law_text|read_core_law_article|core_law_act_history|verify_|read_national_legislation)/u;
const SPACE = "[ \\u00a0\\u202f.]";
const FIGURE = new RegExp(
  `(?<![\\d,.])(?:\\d{1,3}(?:${SPACE}\\d{3})+(?:,\\d{1,2})?\\s*(?:zł|PLN)|\\d+(?:,\\d{1,2})?\\s*(?:zł|PLN)|\\d{1,3}(?:[.,]\\d{1,4})?\\s*%|\\d{1,2}[.,]\\d{4}(?![\\d]|[.,]\\d))`,
  "gu"
);
const byCase = new Map<string, Set<string>>();

/** The figures of a text as the letter writes them: "601.851,85 zł" is "601 851,85 zł". */
export function figuresIn(text: string): string[] {
  return [...new Set([...text.matchAll(FIGURE)].map((match) =>
    match[0].replace(/[\u00a0\u202f]/gu, " ").replace(/(\d)\.(?=\d{3}(?:[ .,]|\s*(?:zł|PLN)))/gu, (whole: string, digit: string) => (/zł|PLN/u.test(match[0]) ? `${digit} ` : whole))
  ))];
}

export function keepReadFigures(caseId: string | undefined, tool: string, content: string): void {
  if (!caseId || !OFFICIAL_TOOL.test(tool)) return;
  const kept = byCase.get(caseId) ?? new Set<string>();
  byCase.delete(caseId);
  byCase.set(caseId, kept);
  for (const figure of figuresIn(content)) if (kept.size < FIGURES_AT_MOST) kept.add(figure);
  while (byCase.size > CASES_AT_MOST) byCase.delete(byCase.keys().next().value!);
}

/** One figure a line, for the check's texts read. */
export const readFiguresText = (caseId: string | undefined): string => [...(caseId ? byCase.get(caseId) ?? [] : [])].join("\n");
