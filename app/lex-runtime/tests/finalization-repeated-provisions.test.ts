import { describe, expect, it } from "vitest";
import { FinalizationGate, addMissingVerificationMarkers, markUnverifiedReferences } from "../src/finalization-gate.js";
import { evaluateStatusConsistency, reconcileStatusMarkers } from "../src/status-consistency-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

function ledger(): VerificationLedger {
  const result = new VerificationLedger();
  for (const [article, url] of [["233 § 1", "https://eli.gov.pl/a233"], ["234", "https://eli.gov.pl/a234"], ["238", "https://eli.gov.pl/a238"]] as const) {
    result.add({ claim: `art. ${article} KK`, kind: "statute", status: "VERIFIED", sourceUrl: url, sourceTier: "R1", fetchedAt: "2026-10-03T00:00:00Z", toolCallId: `v${article}` });
  }
  return result;
}

function finalize(text: string, records: VerificationLedger) {
  const gate = new FinalizationGate();
  const before = gate.evaluate(text, records);
  const repaired = reconcileStatusMarkers(addMissingVerificationMarkers(markUnverifiedReferences(text, before), before), records).text;
  return { before, text: repaired, after: gate.evaluate(repaired, records), consistency: evaluateStatusConsistency(repaired, records) };
}

describe("G8: verified provisions cited again (233/234/238 KK comparison)", () => {
  it("adds the ledger markers to repeated mentions and a comparison table instead of blocking", () => {
    const text = [
      "Art. 233 § 1 KK — fałszywe zeznania. ✅ [VER: https://eli.gov.pl/a233, 2026-10-03]",
      "Art. 234 KK — fałszywe oskarżenie. ✅ [VER: https://eli.gov.pl/a234, 2026-10-03]",
      "Art. 238 KK — fałszywe zawiadomienie. ✅ [VER: https://eli.gov.pl/a238, 2026-10-03]",
      "",
      "| Cecha | art. 233 § 1 KK | art. 234 KK | art. 238 KK |",
      "|---|---|---|---|",
      "W odróżnieniu od art. 238 KK przepis art. 234 KK wymaga wskazania osoby."
    ].join("\n");
    const result = finalize(text, ledger());
    expect(result.before.result).toBe("BLOCKED");
    expect(result.after.result).toBe("PASS");
    expect(result.consistency.result).toBe("PASS");
    const table = result.text.split("\n")[4]!;
    expect(table.endsWith("|")).toBe(true);
    expect(table).toContain("https://eli.gov.pl/a234");
  });

  it("keeps blocking a fabricated verification marker", () => {
    const text = "Art. 233 § 1 KK — fałszywe zeznania. ✅ [VER: https://example.com/zmyslone, 2026-10-03]";
    expect(finalize(text, ledger()).after.result).toBe("BLOCKED");
  });

  it("keeps the case-material marker of a signature before a verified article", () => {
    const records = ledger();
    records.add({ claim: "art. 107 KW", kind: "statute", status: "VERIFIED", sourceUrl: "https://eli.gov.pl/kw107", sourceTier: "R1", fetchedAt: "2026-10-03T00:00:00Z", toolCallId: "v107" });
    const line = "Wyrok w sprawie II W 101/25 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy] (art. 107 KW) ✅ [VER: https://eli.gov.pl/kw107, 2026-10-03]";
    const reconciled = reconcileStatusMarkers(line, records);
    expect(reconciled.text).toBe(line);
    expect(reconciled.repaired).toBe(0);
  });

  it("keeps the case-material marker of a signature after a verified article of the line", () => {
    const records = ledger();
    const line = "Wbrew art. 233 § 1 KK ✅ [VER: https://eli.gov.pl/a233, 2026-10-03] toczy się sprawa IV P 12/25 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy], w której zeznawał.";
    const reconciled = reconcileStatusMarkers(line, records);
    expect(reconciled.text).toBe(line);
    expect(new FinalizationGate().evaluate(reconciled.text, records).result).not.toBe("BLOCKED");
  });
});


describe("G8: a verified term named again without its provision (contract case, 2026-12-24)", () => {
  const records = () => {
    const result = new VerificationLedger();
    result.add({
      claim: "art. 646 KC", kind: "statute", status: "VERIFIED", sourceUrl: "https://eli.gov.pl/a646", sourceTier: "R1", fetchedAt: "2026-12-24T00:00:00Z", toolCallId: "v1",
      evidence: "Zapłata następuje w terminie 60 dni od dnia doręczenia faktury, pod karą do 2 lat pozbawienia wolności."
    });
    return result;
  };
  const amounts = (text: string) => new FinalizationGate().evaluate(text, records()).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.status);
  const cited = "Termin zapłaty wynosi 60 dni: art. 646 KC ✅ [VER: https://eli.gov.pl/a646, 2026-12-24].";

  it("takes the later mention for the same term", () => {
    expect(amounts(`${cited}\nDłużnika obciąża art. 700 KC ⚠️ [NIEWERYFIKOWANE].\nStatus decyduje o ustawowym terminie 60 dni.`)).toEqual(["VERIFIED"]);
  });

  it("does not lend the term to another provision, nor confirm another term or a penalty", () => {
    expect(amounts(`${cited}\nTermin 60 dni wynika z art. 700 KC.`)[0]).toBe("UNVERIFIED_NOT_MARKED");
    expect(amounts(`${cited}\nDłużnika obciąża art. 700 KC.\nUstawowy termin wynosi 30 dni.`)[0]).toBe("UNVERIFIED_NOT_MARKED");
    expect(amounts("Kara do 2 lat pozbawienia wolności: art. 646 KC.\nInny czyn: art. 700 KC.\nGrozi kara do 2 lat pozbawienia wolności.")[1]).toBe("UNVERIFIED_NOT_MARKED");
  });
});
