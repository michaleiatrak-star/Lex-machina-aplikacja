import { describe, expect, it } from "vitest";
import { FinalizationGate, detectLegalReferences } from "../src/finalization-gate.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { englishArticles, nationalRecord } from "../src/national-rag/references.js";
import { statuteItems } from "../src/statute-content-check.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const LABOUR = "LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", PENAL = "LAW N° 68/2018 OF 30/08/2018 DETERMINING OFFENCES AND PENALTIES IN GENERAL";
function ledger() {
  const held = new VerificationLedger();
  for (const [unit, name, act, id] of [["24", LABOUR, "66/2018", 1], ["13", LABOUR, "66/2018", 1], ["166", PENAL, "68/2018", 2], ["24", PENAL, "68/2018", 2]] as const) held.add({
    claim: `art. ${unit} ${name}`, kind: "statute", status: "VERIFIED", sourceUrl: `https://www.amategeko.gov.rw/view/doc/${id}/1`, fetchedAt: "2026-12-24T00:00:00Z",
    verificationMethod: "web_fetch", nationalActs: [act], evidence: `Article ${unit} wording of ${act}`
  });
  return held;
}
const read = (answer: string) => detectLegalReferences(answer).map((reference) => `${reference.claim} -> ${nationalRecord(ledger(), reference)?.evidence ?? "-"}`);

describe("an answer in English on another country's law", () => {
  it("matches the article with its act, before or after it", () => {
    expect(read("The notice is thirty days (Law N° 66/2018, Article 24).")).toEqual(["Article 24 -> Article 24 wording of 66/2018"]);
    expect(read("As stated in Article 13 of Law No. 66/2018 of 30/08/2018 regulating labour in Rwanda.")).toEqual(["Article 13 -> Article 13 wording of 66/2018"]);
    expect(read("Law No. 66/2018, Article 24; Law No. 68/2018, Article 166.")).toEqual(["Article 24 -> Article 24 wording of 66/2018", "Article 166 -> Article 166 wording of 68/2018"]);
    expect(read("Theft is punished under Law No. 68/2018 of 30/08/2018 determining offences.\n\nThe term is one to two years. (Article 166)")).toEqual(["Article 166 -> Article 166 wording of 68/2018"]);
  });
  it("an article not read, or of an act that is not told, has no reading", () => {
    expect(read("Law No. 66/2018, Article 95.")).toEqual(["Article 95 -> -"]);
    expect(read("Law No. 66/2018 and Law No. 68/2018 apply.\n\nSee Article 24.")).toEqual(["Article 24 -> -"]);
  });
  it("the judge gets the wording of the act the answer names", () => {
    const items = statuteItems("The notice is thirty days (Law N° 68/2018, Article 24).\n\nProbation lasts three months, Article 13 of Law N° 66/2018.", ledger().all());
    expect(items.map((item) => item.document.text)).toEqual(["Article 24 wording of 68/2018", "Article 13 wording of 66/2018"]);
    expect(items[0]!.document.claim).toContain("thirty days");
    expect(statuteItems("Okres wypowiedzenia wynosi 30 dni (art. 24 ustawy nr 66/2018).", ledger().all()).map((item) => item.document.text)).toEqual(["Article 24 wording of 66/2018"]);
  });
  it("the gate marks a read article as verified and an unread one as unverified", () => {
    const answer = "The notice is thirty days (Law N° 66/2018, Article 24).\nJudges: Law N° 14/2021, Article 95.";
    const statuses = new FinalizationGate().evaluate(answer, ledger(), { markers: "removed" }).findings.map((finding) => `${finding.reference.claim} ${finding.status}`);
    expect(statuses).toEqual(["Article 24 VERIFIED", "Article 95 UNVERIFIED_MARKED"]);
    expect(planAutomaticLegalVerification(answer, ledger()).calls).toEqual([]);
  });
  it("answers on Polish law stay as they were", () => {
    expect(englishArticles("Zgodnie z art. 6 KC oraz Article 6 EKPC.")("Article 6 EKPC")).toEqual([]);
    expect(detectLegalReferences("Article 6 EKPC, II SA/Wa 123/2020, Dz.U. 2024 poz. 1061").some((reference) => /article/iu.test(reference.claim))).toBe(false);
  });
});
