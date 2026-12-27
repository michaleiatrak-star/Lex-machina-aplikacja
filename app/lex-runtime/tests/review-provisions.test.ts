import { describe, expect, it } from "vitest";
import { deadProvisions, deadProvisionsNote, type ReviewProvisionIndex } from "../src/review-provisions.js";
import { reviewReportSection } from "../src/independent-review.js";
import { applyRemarks } from "../src/second-review.js";

// The cut from the consolidated KPC (DU/2026/468): art. 458³ is repealed, art. 187 stands.
const KPC = {
  title: "Ustawa z dnia 17 listopada 1964 r. - Kodeks postępowania cywilnego",
  textSource: "pdf",
  articleOrder: ["187", "458²", "458³"],
  articles: { "187": "Art. 187. § 1. Pozew powinien czynić zadość warunkom pisma procesowego", "458²": "Art. 458². § 1. Sprawami gospodarczymi są sprawy:", "458³": "Art. 458³. (uchylony)" } as Record<string, string>
};
const index = (amendmentsAfter: Array<{ eli: string }> = [], texts: Record<string, string> = {}) =>
  ({
    resolve: (act: string) => (act === "KPC" ? { eli: "DU/1964/296" } : null),
    summary: () => ({ title: KPC.title, amendmentsAfter }),
    summaries: () => [],
    currentRecord: (eli: string) => (eli === "DU/1964/296" ? KPC : null),
    record: (eli: string) => (texts[eli] ? { text: texts[eli], textSource: "pdf", articleOrder: [], articles: {} } : null)
  }) as unknown as ReviewProvisionIndex;

const remark = "| 1 | ISTOTNA | Pozew nie podaje adresu poczty elektronicznej powódki, czego wymaga art. 458³ § 1 k.p.c. |";

describe("remarks resting on a repealed provision", () => {
  it("names the repealed article a reviewer relied on, in each way of writing it", () => {
    for (const written of ["art. 458³ § 1 k.p.c.", "art. 458[3] § 1 KPC", "art. 458^3 KPC"]) {
      expect(deadProvisions(`Brak adresu e-mail (${written}).`, "Pozew o zapłatę.", index()), written).toEqual([{ article: "458³", act: "KPC", eli: "DU/1964/296", state: "REPEALED" }]);
    }
    expect(deadProvisionsNote(deadProvisions(remark, "Pozew.", index()))).toContain("art. 458³ KPC: uchylony (DU/1964/296)");
  });

  it("names an article the act does not have", () => {
    expect(deadProvisions("Narusza art. 9999 KPC.", "Pozew.", index())[0]?.state).toBe("MISSING");
  });

  it("leaves a provision in force, the letter's own citation, and a remark that says it is repealed", () => {
    expect(deadProvisions("Brak daty wymagalności (art. 187 § 1 KPC).", "Pozew.", index())).toEqual([]);
    expect(deadProvisions(remark, "Zgodnie z art. 458³ § 1 k.p.c. podaję adres.", index())).toEqual([]);
    expect(deadProvisions("Pismo powołuje art. 458³ KPC, który jest uchylony.", "Pozew.", index())).toEqual([]);
  });

  it("says nothing when a later amendment touches the article or cannot be read", () => {
    const later = [{ eli: "DU/2026/9999" }];
    expect(deadProvisions(remark, "Pozew.", index(later))).toEqual([]);
  });

  it("puts the note under the reports and keeps the article out of the letter", () => {
    const provisionNote = deadProvisionsNote(deadProvisions(remark, "Pozew.", index()));
    const section = reviewReportSection(JSON.stringify({ verdict: "PEER-UWAGI", isolation: "BLIND", provisionNote, reviews: { sedzia: { status: "OK", verdict: "PEER-UWAGI", review: remark } } }));
    expect(section).toContain("KONTROLA PRZEPISÓW W UWAGACH");
    const letter = "Powódka jest spółką. Wnoszę o zapłatę.";
    const result = applyRemarks(letter, [{ from: "Powódka jest spółką.", to: "Powódka jest spółką i nie ma adresu e-mail (art. 458³ § 1 k.p.c.)." }], section);
    expect(result.text).toBe(letter);
    expect(result.rejected[0]?.reason).toContain("przepis uchylony");
  });
});
