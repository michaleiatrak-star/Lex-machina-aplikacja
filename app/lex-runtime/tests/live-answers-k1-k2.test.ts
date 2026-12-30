import { describe, expect, it } from "vitest";
import { withoutAnnouncement } from "../src/announced-action.js";
import { answerLetterLines } from "../src/answer-document.js";
import { courtAttributionFindings } from "../src/case-content-grounding.js";
import { addVerifiedJournalAddresses, detectLegalReferences, FinalizationGate, markUnverifiedReferences } from "../src/finalization-gate.js";
import { splitTrailingDisclaimer, withDisclaimer } from "../src/legal-disclaimer.js";
import { placeLegislativeNotes } from "../src/sejm-pending-acts.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const claims = (text: string) => detectLegalReferences(text).filter((item) => item.kind === "statute").map((item) => item.claim);
const statute = (claim: string) => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", fetchedAt: "2026-12-29T10:00:00.000Z", sourceTier: "R1" as const, verificationMethod: "mcp_call" as const, evidence: "x" });

/** A ledger holding a court's exact words, and the answer's line quoting them. */
function documentCitationFixture(quote: string, signature: string): { ledger: VerificationLedger; line: string } {
  const hash = "ab12cd34ef56ab12cd34";
  const ledger = new VerificationLedger();
  ledger.add({ claim: quote, kind: "case", status: "VERIFIED", caseScope: "EXACT_QUOTE", caseSignature: signature, evidenceHash: hash, sourceUrl: "https://www.sn.pl/x", fetchedAt: "2026-12-29T10:00:00.000Z", sourceTier: "R1", verificationMethod: "mcp_call", evidence: quote });
  return { ledger, line: `- Teza. „${quote}” ${signature} ✅ [CASE-QUOTE:${hash}]` };
}

describe("live answers of 2026-12-29 (deposit and unpaid wages)", () => {
  it("each unit of an enumeration is a provision of its own", () => {
    expect(claims("w dniu poprzedzającym (art. 85 § 2 i 3 KP).")).toEqual(["art. 85 § 2 KP", "art. 85 § 3 KP"]);
    expect(claims("Zgodnie z art. 45 § 1, 2 i 3 KP sąd orzeka")).toEqual(["art. 45 § 1 KP", "art. 45 § 2 KP", "art. 45 § 3 KP"]);
    expect(claims("art. 6 ust. 1 i 3 ustawy o ochronie praw lokatorów")).toEqual(["art. 6 ust. 1", "art. 6 ust. 3"]);
    // A number with a word of its own is no unit.
    expect(claims("Według art. 264 § 1, 21 dni od doręczenia")).toHaveLength(1);
    expect(claims("art. 36 § 1 i 3 miesiące wypowiedzenia")).toHaveLength(1);
    expect(claims("art. 264 § 1, 31.12.2026")).toHaveLength(1);
  });

  it("„tej ustawy” is the act named above, without the mark that follows its name", () => {
    expect(claims("- Odprawa: art. 10 ust. 1 ustawy o zwolnieniach z przyczyn niedotyczących pracowników ✅ [VER: https://x/y.pdf, 2026-12-29].\n  - Limit (art. 8 ust. 4 tej ustawy)."))
      .toEqual(["art. 10 ust. 1", "art. 8 ust. 4 ustawy o zwolnieniach z przyczyn niedotyczących pracowników"]);
  });

  it("an unverified unit of an enumeration is not covered by the first one's mark", () => {
    const ledger = new VerificationLedger();
    ledger.add(statute("art. 85 § 2 KP"));
    const report = new FinalizationGate().evaluate("Podstawa: art. 85 § 2 i 3 KP.", ledger);
    expect(report.findings.filter((item) => item.reference.claim === "art. 85 § 3 KP").map((item) => item.status)).toEqual(["MISSING_LEDGER_RECORD"]);
  });

  it("a court's words confirmed word for word keep the copy's lost superscript and get no mark or address inside", () => {
    const { ledger, line } = documentCitationFixture("Zwracany wkład mieszkaniowy podlegał waloryzacji na podstawie art. 3581 § 3 k.c.", "V CNP 102/11");
    const report = new FinalizationGate().evaluate(line, ledger);
    expect(report.caseQuoteFindings.map((item) => item.status)).toEqual(["VERIFIED"]);
    expect(report.findings.some((item) => item.reference.claim.includes("3581"))).toBe(false);
    expect(markUnverifiedReferences(line, report)).toBe(line);
    const other = new VerificationLedger();
    other.add(statute("art. 354 KC"));
    expect(addVerifiedJournalAddresses("Sąd: „w rozumieniu art. 354 k.c.” V CNP 74/10", other).added).toEqual([]);
    expect(addVerifiedJournalAddresses("Zgodnie z art. 354 KC dłużnik", other).added).toHaveLength(1);
  });

  it("another point of the list does not name the ruling's court", () => {
    expect(courtAttributionFindings("- **Braki:** Trybunał Konstytucyjny nie odpowiedział.\n- **Odrzucone:** I CSK 198/08 dotyczy robót.")).toEqual([]);
    expect(courtAttributionFindings("Trybunał Konstytucyjny:\n- wyrok I CSK 198/08 dotyczy robót.")).toHaveLength(1);
    expect(courtAttributionFindings("Trybunał Konstytucyjny w wyroku I CSK 198/08 uznał")).toHaveLength(1);
  });

  it("a letter that demands with „Żądam”, or only closes with its end line, is a letter", () => {
    const letter = (body: string) => `Gotowe.\n\n## TREŚĆ PISMA\n\nLublin, dnia 29 grudnia 2026 r.\n\n# OSTATECZNE WEZWANIE DO ZAPŁATY\n\n${body}\n\nArt. 85 § 2 KP.\n\n=== KONIEC PISMA ===\n\nUwagi: art. 85 § 2 KP.`;
    for (const body of ["Żądam zapłaty 12 000 zł.", "Proszę o zapłatę 12 000 zł."]) {
      expect(answerLetterLines(letter(body))).toEqual({ from: 4, to: 12 });
      expect(placeLegislativeNotes(letter(body), [{ anchors: ["art. 85", "Art. 85"], line: "N" }], answerLetterLines(letter(body)))).toMatch(/Uwagi: art\. 85 § 2 KP\.\n\n> N$/u);
    }
  });

  it("drops the author's progress line and a second closing note", () => {
    expect(withoutAnnouncement("Kończę zestawienie; weryfikacja jest już zrobiona.\n\n**SN dopuszcza waloryzację.**")).toBe("**SN dopuszcza waloryzację.**");
    expect(withoutAnnouncement("Mam już 2 orzeczenia w tej sprawie.\n\nDalej.")).toContain("Mam już 2");
    const own = "Termin mija jutro.\n\n*To informacja prawna oparta na podanych faktach, nie zastępuje porady adwokata lub radcy prawnego.*";
    expect(splitTrailingDisclaimer(own).body).toBe("Termin mija jutro.");
    const texts = { laik: "---\nL", prawnik: "---\nNie stanowi porady prawnej." };
    expect(withDisclaimer("Termin mija jutro.\n\n---", texts, { mode: "PRAWNIK", pleading: false }).text).toBe("Termin mija jutro.\n\n---\nNie stanowi porady prawnej.");
  });
});
