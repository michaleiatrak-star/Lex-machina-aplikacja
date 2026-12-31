import { describe, expect, it } from "vitest";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const claims = (text: string) => detectLegalReferences(text).map((item) => item.claim);

describe("wyliczenie artykułów zamknięte skrótem kodeksu", () => {
  it("każdy artykuł listy jest osobnym przepisem do sprawdzenia", () => {
    expect(claims("Podstawa: art. 415, 444 § 1, 445 i 448 KC.")).toEqual(["art. 415 KC", "art. 444 § 1 KC", "art. 445 KC", "art. 448 KC"]);
    expect(claims("(art. 65 § 1, 560 § 1, 638 § 1, 508 KC)")).toEqual(["art. 65 § 1 KC", "art. 560 § 1 KC", "art. 638 § 1 KC", "art. 508 KC"]);
  });

  it("liczba, której żaden artykuł nie ma jako paragrafu, jest artykułem", () => {
    expect(claims("art. 638 § 1 i 508 KC")).toEqual(["art. 638 § 1 KC", "art. 508 KC"]);
  });

  it("dalsze paragrafy tego samego artykułu pozostają paragrafami", () => {
    expect(claims("art. 638 § 1 i 2 KC")).toEqual(["art. 638 § 1 KC", "art. 638 § 2 KC"]);
    expect(claims("art. 85 § 2 i 3 KP")).toEqual(["art. 85 § 2 KP", "art. 85 § 3 KP"]);
  });

  it("lista bez skrótu kodeksu nie tworzy nowych przepisów", () => {
    expect(claims("art. 5, 10 i 15 dni po terminie")).not.toContainEqual(expect.stringMatching(/^art\. 1[05]/u));
  });
});

describe("wyliczenie zamknięte umową, aktem UE albo ustawą", () => {
  it("każdy artykuł listy dostaje akt nazwany po niej", () => {
    expect(claims("Zob. art. 47 i 41 KPP.")).toHaveLength(2);
    expect(claims("Pozew oparto na art. 7 i 8 EKPC.").length).toBe(2);
    const planned = planAutomaticLegalVerification("Prawo odstąpienia: art. 12 i 13 ustawy o prawach konsumenta.", new VerificationLedger()).calls;
    expect(planned.map((call) => (call.input as { claim: string }).claim)).toEqual(["art. 12 ustawy o prawach konsumenta", "art. 13 ustawy o prawach konsumenta"]);
  });

  it("akt podany przed przepisem nie ustępuje kodeksowi z końca wyliczenia", () => {
    expect(claims("PPSA art. 52 § 3 i art. 16 KPA")).not.toContain("art. 52 § 3 KPA");
    expect(claims("PPSA art. 52 § 3 i art. 16 KPA")).toContain("art. 16 KPA");
    const planned = planAutomaticLegalVerification("Zgodnie z k.p.a. art. 7 i art. 77 KPA oraz EKPC art. 6.", new VerificationLedger()).calls;
    const act = (claim: string) => (planned.find((call) => (call.input as { claim: string }).claim.startsWith(claim))?.input as { act?: string } | undefined)?.act;
    expect(act("art. 7")).toMatch(/^KPA$/u);
    expect(act("art. 6")).toBe("DU/1993/284");
  });

  it("a list of paragraphs with raised numbers is closed by its code", () => {
    const claims = detectLegalReferences("Najwyżej odsetki maksymalne: art. 481 § 2¹ i 2² KC. Szkoda na osobie: art. 442¹ § 1 i 3 KC.").filter((reference) => reference.kind === "statute").map((reference) => reference.claim);
    expect(claims.filter((claim) => !/KC$/u.test(claim))).toEqual([]);
    expect(claims).toEqual(expect.arrayContaining(["art. 481 § 2^1 KC", "art. 481 § 2^2 KC", "art. 442^1 § 3 KC"]));
  });
});
