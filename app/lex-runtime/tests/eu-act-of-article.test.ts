import { describe, expect, it } from "vitest";
import { euAct, euActAfter, euActCited, euActKey } from "../src/eu-law-verifier.js";
import { FinalizationGate } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const RODO = "02016R0679-20160504", AI = "02024R1689-20260727", WHISTLE = "02019L1937-20241230", TFUE = "12016E107";
function ledger(): VerificationLedger {
  const result = new VerificationLedger();
  const add = (claim: string, celex: string, status: "VERIFIED" | "UNVERIFIED" = "VERIFIED") =>
    result.add({ claim, kind: "statute", status, sourceTier: "R1", sourceUrl: `https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:${celex}`, fetchedAt: "2026-12-31T00:00:00Z", toolCallId: "v", evidence: "Artykuł\n1. a\n2. b" });
  for (const article of ["art. 5", "art. 22", "art. 15"]) add(`${article} RODO`, RODO);
  for (const article of ["art. 5", "art. 26"]) add(`${article} AI Act`, AI);
  add("art. 15 dyrektywy 2019/1937", WHISTLE, "UNVERIFIED");
  add("art. 6 dyrektywy 2019/1937", WHISTLE);
  add("art. 107 TFUE", TFUE);
  return result;
}
const read = (text: string) =>
  new FinalizationGate().evaluate(text, ledger()).findings.map((finding) => (finding.record ? `${finding.record.status} ${/CELEX:(\S+)/u.exec(finding.record.sourceUrl ?? "")?.[1]}` : finding.status));

describe("an article of an EU act has the reading of that act only", () => {
  it("whatever other acts have an article of the same number", () => {
    expect(read("Zasady (art. 5 RODO).")).toEqual([`VERIFIED ${RODO}`]);
    expect(read("Zasady: art. 5 rozporządzenia (UE) 2016/679.")).toEqual([`VERIFIED ${RODO}`]);
    expect(read("Zakaz z art. 22 ust. 1 RODO.")).toEqual([`VERIFIED ${RODO}`]);
    expect(read("Zakazane praktyki: art. 5 AI Act.")).toEqual([`VERIFIED ${AI}`]);
    expect(read("Środki: art. 15 dyrektywy (UE) 2019/1937.")).toEqual([`UNVERIFIED ${WHISTLE}`]);
    expect(read("Pomoc: art. 107 ust. 1 TFUE.")).toEqual([`VERIFIED ${TFUE}`]);
    expect(read("Obok art. 5 KC stoi art. 5 RODO.")).toEqual(["MISSING_LEDGER_RECORD", `VERIFIED ${RODO}`]);
    expect(read("Inaczej art. 5 RODO, inaczej art. 5 AI Act.")).toEqual([`VERIFIED ${RODO}`, `VERIFIED ${AI}`]);
    // Read of another act only: this act's article is not confirmed by it.
    expect(read("Zob. art. 26 RODO.")).toEqual(["MISSING_LEDGER_RECORD"]);
    expect(read("Zob. art. 6 RODO.")).toEqual(["MISSING_LEDGER_RECORD"]);
  });

  it("names the act of a record and finds the one after an article", () => {
    expect(["RODO", "AI Act", "dyrektywa 2019/1937", "rozporządzenie nr 511/2014", "TFUE", "dyrektywa 93/13/EWG", "decyzja 2005/370/WE"].map((name) => euActCited(euAct(name)!)))
      .toEqual(["RODO", "AI Act", "dyrektywy 2019/1937", "rozporządzenia nr 511/2014", "TFUE", "dyrektywy 93/13", "decyzji 2005/370"]);
    expect(euActAfter(" ust. 1 i 3 RODO")?.celex).toBe("32016R0679");
    expect(euActAfter(" dyrektywy 2019/1937 w zw. z art. 5 RODO")?.celex).toBe("32019L1937");
    expect(euActAfter(" ustawy o ochronie danych i RODO")).toBeNull();
    expect(euActKey("CELEX:02016R0679-20160504")).toBe(euActKey("32016R0679"));
  });
});
