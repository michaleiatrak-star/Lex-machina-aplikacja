import { PERSON_CASES } from "./person-morphology.js";
import type { PseudonymizationResult, PseudonymizationVault } from "./pseudonymizer.js";

/**
 * A stored text of the application's own (a pleading's draft, a contract, a closed step's answer) with its names behind
 * tokens again, each with the grammatical case it stands in: "przez Prezes Zarządu Halinę Wesołą" is
 * "[PII:PERSON:0002|ACC]". A bare token is restored in the nominative, so the letter that came back from the reviewers'
 * corrections read "przez Prezes Zarządu Halina Wesoła" and "świadka Bogumił Cichy" (live pleading 2026-12-27).
 * The case is written only where that form of the key is, letter for letter, what the text says.
 */
export function withKeptCases(source: string, result: PseudonymizationResult, vault: Pick<PseudonymizationVault, "restore">): string {
  const findings = [...result.findings].sort((left, right) => left.start - right.start);
  let bare = "";
  let kept = "";
  let at = 0;
  for (const finding of findings) {
    const between = source.slice(at, finding.start);
    bare += between + finding.token;
    kept += between + inCase(finding.token, source.slice(finding.start, finding.end), vault);
    at = finding.end;
  }
  // Findings that do not account for the whole result (a later pass changed the text): the result as it is.
  return bare + source.slice(at) === result.text ? kept + source.slice(at) : result.text;
}

function inCase(token: string, surface: string, vault: Pick<PseudonymizationVault, "restore">): string {
  if (!/^\[PII:(?:PERSON|FIRM|ADDRESS):\d{4}\]$/u.test(token)) return token;
  try {
    if (vault.restore(token, null).text === surface) return token;
    const found = PERSON_CASES.find((personCase) => {
      const restored = vault.restore(token, personCase);
      return restored.status === "ok" && restored.text === surface;
    });
    return found ? `${token.slice(0, -1)}|${found}]` : token;
  } catch {
    return token;
  }
}
