import { describe, expect, it } from "vitest";
import { withoutMarkedPlaces } from "../src/document-authoring-service.js";
import { completeBareArticleActs, detectLegalReferences, expectedVerificationMarker, FinalizationGate, softenRemainingBlockers } from "../src/finalization-gate.js";
import { carriedRulings, mergeThreadEvidence, validThreadEvidence } from "../src/thread-evidence.js";
import { VerificationLedger, type VerificationRecord } from "../src/verification-ledger.js";

const provision = (claim: string, page: number): VerificationRecord => ({
  claim, kind: "statute", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", sourceTier: "R1", toolCallId: `c${page}`,
  verificationMethod: "file_read", sourceFormat: "PDF", temporalMode: "CURRENT", currentEli: "DU/2026/795", status: "VERIFIED",
  sourceAnchorUrl: `https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=${page}`, fetchedAt: "2026-11-19T11:05:29.646Z",
  retrieval: "RAG", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: "2027-01-01T00:50:26.844Z", evidence: claim
});
const ruling = (signature: string): VerificationRecord => ({
  claim: signature, kind: "case", status: "VERIFIED", sourceUrl: `https://www.sn.pl/orzeczenie/${encodeURIComponent(signature)}`, sourceTier: "R2A",
  fetchedAt: "2027-01-01T11:05:29.646Z", verificationMethod: "web_fetch", sourceFormat: "TEXT", caseScope: "FULL_TEXT", caseSignature: signature, evidence: signature
});

// Live claim 2027-01-01: one paragraph with three verified provisions and two rulings read in an earlier step.
describe("powołanie sprawdzone wcześniej zostaje sprawdzone w pliku", () => {
  const acts = [provision("art. 76 KC", 9), provision("art. 405 KC", 41), provision("art. 410 § 2 KC", 42)];
  const marks = acts.map((record) => expectedVerificationMarker(record)).join(" ");
  const text = `Zlecenie nie doszło do skutku (art. 76 k.c.), pozwana zwraca wartość robót (art. 405 k.c. i art. 410 § 2 k.c.; wyrok Sądu Najwyższego z dnia 7 lutego 2013 r., II CSK 248/12). ${marks} ${expectedVerificationMarker(ruling("II CSK 248/12"))}`;

  it("wyrok bez zapisu nie odbiera znacznika przepisom tego samego akapitu", () => {
    const ledger = new VerificationLedger();
    for (const record of acts) ledger.add(record);
    const gate = new FinalizationGate();
    expect(gate.evaluate(text, ledger).result).toBe("BLOCKED");
    const softened = softenRemainingBlockers(text, gate.evaluate(text, ledger));
    expect(softened.marked).toEqual(["II CSK 248/12"]);
    for (const record of acts) expect(softened.text).toContain(expectedVerificationMarker(record)!);
    expect(softened.text).not.toContain("sn.pl");
    expect(gate.evaluate(softened.text, ledger).findings.filter((finding) => finding.status !== "VERIFIED").map((finding) => finding.reference.claim)).toEqual(["II CSK 248/12"]);
  });

  it("wyrok przeczytany w źródle w tym wątku przechodzi do sesji pliku", () => {
    const stored = validThreadEvidence(JSON.parse(JSON.stringify(mergeThreadEvidence(null, [...acts, ruling("II CSK 248/12"), { ...ruling("V CSK 1/20"), status: "UNVERIFIED" }], [], "2027-01-01T12:00:00.000Z"))))!;
    expect(stored.rulings?.map((record) => record.claim)).toEqual(["II CSK 248/12"]);
    const ledger = new VerificationLedger();
    for (const record of acts) ledger.add(record);
    for (const record of carriedRulings(stored, ledger, text)) ledger.add(record);
    expect(new FinalizationGate().evaluate(text, ledger).result).toBe("PASS");
    // Already confirmed in this turn, or not cited: nothing is carried.
    expect(carriedRulings(stored, ledger, text)).toEqual([]);
    expect(carriedRulings(stored, new VerificationLedger(), "Pismo bez orzeczeń.")).toEqual([]);
  });

  it("nagłówek projektu nie odsyła do znaczników, których w pliku nie ma", () => {
    expect(withoutMarkedPlaces("nie wszystkie powołania potwierdzono w źródłach (II CSK 248/12) — miejsca oznaczone ⚠️ sprawdź przed użyciem odpowiedzi")).toBe("nie wszystkie powołania potwierdzono w źródłach (II CSK 248/12)");
    expect(withoutMarkedPlaces("kontrola przepisów nie przeszła — sprawdź art. 76 KC oraz miejsca oznaczone ⚠️, zanim oprzesz się na odpowiedzi lub złożysz pismo")).toBe("kontrola przepisów nie przeszła — sprawdź art. 76 KC, zanim oprzesz się na odpowiedzi lub złożysz pismo");
  });

  it("przepisy czytane łącznie są z kodeksu, który zamyka zapis", () => {
    const claims = (text: string) => detectLegalReferences(text).filter((reference) => reference.kind === "statute").map((reference) => reference.claim);
    expect(claims("Wynika to z art. 436 § 1 w zw. z art. 435 § 1 ustawy z dnia 23 kwietnia 1964 r. – Kodeks cywilny (Dz. U. z 2026 r. poz. 795; dalej: k.c.).")).toEqual(["art. 436 § 1 KC", "art. 435 § 1 KC"]);
    expect(claims("Uprawdopodobnienie (art. 753 § 1 w związku z art. 753¹ § 1 pkt 1 i § 3 k.p.c.).")[0]).toBe("art. 753 § 1 KPC");
    // A code has no "ust."; an act of its own stays its own.
    expect(claims("Zob. art. 5 ust. 1 w zw. z art. 415 k.c.")).toEqual(["art. 5 ust. 1", "art. 415 KC"]);
    expect(claims("Zob. art. 7 RODO w zw. z art. 24 § 1 k.c.")).not.toContain("art. 7 KC");
    expect(claims("Zob. art. 5 ustawy o lasach w zw. z art. 415 k.c.")).not.toContain("art. 5 KC");
  });

  it("nazwa ustawy stojąca przy artykule nie jest dopisywana drugi raz", () => {
    for (const act of ["Prawa o ruchu drogowym", "Prawo o ruchu drogowym", "PRD"]) {
      const ledger = new VerificationLedger();
      ledger.add({ claim: `art. 40 ust. 1 ${act}`, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2024/1251/text.pdf", sourceTier: "R1", fetchedAt: "2026-11-05T00:00:00Z", evidence: "Art. 40. 1." });
      const written = "Kask nie był obowiązkowy (art. 40 ust. 1 Prawa o ruchu drogowym).";
      expect(completeBareArticleActs(written, ledger).text).toBe(written);
      expect(completeBareArticleActs("Kask nie był obowiązkowy (art. 40 ust. 1).", ledger).completed).toHaveLength(1);
    }
  });
});
