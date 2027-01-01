import type { PseudonymizationResult } from "./pseudonymizer.js";

/*
 * The user's choice "without anonymization" covers the whole matter: the message, the history, the
 * findings of the steps and the draft go as written, like the files. Before, only the file did: the
 * model saw one person once by name (the file) and once by symbol (the message).
 *
 * It is off only when every client file of the case was added in clear. One file with symbols keeps the
 * anonymization on: the conversation repeats its data, and the user chose to hide them.
 */
export type FilePrivacyState = { findings: number; clearText?: boolean };

export function anonymizationOff(files: readonly FilePrivacyState[]): boolean {
  return files.some((file) => file.clearText === true) && files.every((file) => file.findings === 0);
}

/** Every page with text is kept whole, by the user's choice. */
export function wholeTextKept(
  pages: readonly { page: number; text: string }[],
  directives: readonly { page: number; start: number; end: number; action: string }[]
): boolean {
  const written = pages.filter((page) => page.text.trim().length > 0);
  return written.length > 0 && written.every((page) => directives.some((item) => item.action === "KEEP" && item.page === page.page && item.start <= 0 && item.end >= page.text.length));
}

export const clearTextPseudonymizer = {
  async pseudonymize(text: string): Promise<PseudonymizationResult> {
    return { text, findings: [], annotations: [], keptRanges: [], counts: {} };
  }
};
