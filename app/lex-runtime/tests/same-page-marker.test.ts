import { describe, expect, it } from "vitest";
import { FinalizationGate } from "../src/finalization-gate.js";
import { VerificationLedger, type VerificationRecord } from "../src/verification-ledger.js";

const KPC = "https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf";
const record = (claim: string, page: number, day: string) =>
  ({ claim, kind: "statute", status: "VERIFIED", sourceUrl: KPC, sourceAnchorUrl: `${KPC}#page=${page}`, sourceTier: "R1", fetchedAt: `${day}T04:00:00.000Z`, evidence: claim, toolCallId: "t" }) as unknown as VerificationRecord;
const statuses = (text: string, ...records: VerificationRecord[]) => {
  const ledger = new VerificationLedger();
  for (const item of records) ledger.add(item);
  return new FinalizationGate().evaluate(text, ledger).findings.filter((finding) => finding.reference.kind === "statute").map((finding) => finding.status);
};

describe("two provisions of one page read on different days (replica 2026-12-22)", () => {
  const text = `Obowiązek z art. 248 KPC, wniosek ewentualny z art. 243² KPC. ✅ [VER: ${KPC}#page=55, 2026-11-19]`;
  it("one marker of that page serves both", () => {
    expect(statuses(text, record("art. 248 KPC", 55, "2026-11-19"), record("art. 243^2 KPC", 55, "2026-12-22"))).toEqual(["VERIFIED", "VERIFIED"]);
  });
  it("a marker of another page or of no verified provision does not", () => {
    expect(statuses(text, record("art. 248 KPC", 55, "2026-11-19"), record("art. 243^2 KPC", 54, "2026-12-22"))).toContain("VERIFICATION_MARKER_MISMATCH");
    expect(statuses(text.replace("2026-11-19", "2026-01-01"), record("art. 248 KPC", 55, "2026-11-19"), record("art. 243^2 KPC", 55, "2026-12-22"))).toContain("VERIFICATION_MARKER_MISMATCH");
  });
});

describe("a provision's own warning next to a judgment", () => {
  const status = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.find((finding) => finding.reference.kind === "case")?.status;
  it("does not disclose the judgment", () => {
    expect(status("Podstawą jest art. 5 KC ⚠️ [NIEWERYFIKOWANE] i wyrok SN, sygn. akt II CSK 101/25.")).toBe("MISSING_LEDGER_RECORD");
    expect(status("Podstawą jest art. 5 KC i wyrok SN, sygn. akt II CSK 101/25 ⚠️ [NIEWERYFIKOWANE].")).toBe("UNVERIFIED_MARKED");
  });
});

describe("the application's own source mark (replica 2026-12-22)", () => {
  const text = `Odpowiedzialność z art. 430 KPC, ewentualnie z art. 416 KPC. [ŹRÓDŁO BRZMIENIA: ${KPC}#page=43, 2026-11-19] ✅ [VER: ${KPC}#page=42, 2026-11-19]`;
  it("leaves the provision unconfirmed, not mismatched", () => {
    expect(statuses(text, record("art. 430 KPC", 43, "2026-11-19"), record("art. 416 KPC", 42, "2026-11-19"))).toEqual(["UNVERIFIED_MARKED", "VERIFIED"]);
  });
  it("of another address does not serve it", () => {
    expect(statuses(text, record("art. 430 KPC", 44, "2026-11-19"), record("art. 416 KPC", 42, "2026-11-19"))).toContain("VERIFICATION_MARKER_MISMATCH");
  });
});
