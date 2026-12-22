import { describe, expect, it } from "vitest";
import { quoteEvidenceHash } from "../src/case-law-verifier.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const QUOTE = "Przepis art. 433 k.c. nie ma zastosowania do odpowiedzialności za szkodę polegającą na zalaniu lokalu położonego niżej z lokalu znajdującego się na wyższej kondygnacji.";
const line = (quote: string) =>
  `Sąd Najwyższy w uchwale z 19 lutego 2013 r., III CZP 63/12, przyjął: „${quote}” ✅ [CASE-QUOTE:${quoteEvidenceHash("III CZP 63/12", QUOTE)}] Następnie „inny cytat” z akt.`;
const quoteCalls = (text: string, ledger = new VerificationLedger()) =>
  planAutomaticLegalVerification(text, ledger).calls.filter((call) => call.name === "verify_case_quote").map((call) => call.input);

// The file made of the stored letter starts with an empty ledger: its head warned of a quotation verified a step before.
describe("cytat orzeczenia potwierdzony we wcześniejszym kroku", () => {
  it("jest ponownie porównywany z tekstem orzeczenia", () => {
    expect(quoteCalls(line(QUOTE))).toEqual([{ caseClaim: "III CZP 63/12", signature: "III CZP 63/12", quote: QUOTE, courtFamily: "SN" }]);
  });

  it("zostaje dosłowny, gdy tekst do wykrywania przepisów ma skrócone nazwy aktów", () => {
    const text = line(QUOTE);
    const calls = planAutomaticLegalVerification(text.replaceAll("k.c.", "KC"), new VerificationLedger(), undefined, text).calls;
    expect(calls.find((call) => call.name === "verify_case_quote")?.input.quote).toBe(QUOTE);
  });

  it("zmieniony po weryfikacji nie jest zgłaszany do ponownego potwierdzenia", () => {
    expect(quoteCalls(line(QUOTE.replace("nie ma zastosowania", "ma zastosowanie")))).toEqual([]);
  });

  it("obecny w dowodach tury nie jest sprawdzany drugi raz", () => {
    const ledger = new VerificationLedger();
    ledger.add({
      claim: QUOTE, kind: "case", status: "VERIFIED", sourceUrl: "https://sn.pl/x", sourceTier: "R1", fetchedAt: "2026-12-22T10:00:00.000Z", toolCallId: "t1",
      verificationMethod: "web_fetch", sourceFormat: "TEXT", caseScope: "EXACT_QUOTE", caseSignature: "III CZP 63/12", evidenceHash: quoteEvidenceHash("III CZP 63/12", QUOTE)
    });
    expect(quoteCalls(line(QUOTE), ledger)).toEqual([]);
  });
});
