import { describe, expect, it } from "vitest";
import { countPercentages, PERCENT_TOOL_NAME, unsourcedPercentages } from "./percent-amounts.js";
import { LegalVerificationToolRuntime } from "./verification-tool-runtime.js";
import { VerificationLedger } from "./verification-ledger.js";
import { amountKeysIn } from "./amount-references.js";

const RATES = "Art. 22. 1. Stopy procentowe składek wynoszą: 1) 19,52 % podstawy wymiaru – na ubezpieczenie emerytalne; 2) 8,00 % podstawy wymiaru – na ubezpieczenia rentowe; 3) 2,45 % podstawy wymiaru – na ubezpieczenie chorobowe";

describe("percentages counted by the application", () => {
  it("counts contributions, one on the base less the others, and what is left", () => {
    const result = countPercentages([
      { label: "emerytalna", base: 6_000, percent: 9.76 }, { label: "rentowa", base: 6_000, percent: 1.5 }, { label: "chorobowa", base: 6_000, percent: 2.45 },
      { label: "zdrowotna", base: 6_000, minus: ["emerytalna", "rentowa", "chorobowa"], percent: 9 }
    ]);
    expect(result.rows.map((row) => row.amount)).toEqual(["585,60 zł", "90,00 zł", "147,00 zł", "465,97 zł"]);
    expect(result).toMatchObject({ sum: "1 288,57 zł", baseLessSum: "4 711,43 zł" });
  });

  it("counts a daily benefit, a limit of the base, a chain and full złoty", () => {
    expect(countPercentages([{ label: "chorobowe", base: 5_177.40, percent: 80, days: 12 }]).rows[0]).toMatchObject({ days: "12 dni, dziennie 138,06 zł", amount: "1 656,72 zł" });
    expect(countPercentages([{ label: "a", base: 30_000, cap: 10_000, percent: 19.52 }]).rows[0]!.amount).toBe("1 952,00 zł");
    expect(countPercentages([{ label: "a", base: 1_000, percent: 50 }, { label: "b", baseOf: "a", percent: 10 }]).rows[1]!.amount).toBe("50,00 zł");
    expect(countPercentages([{ label: "a", base: 1_234, percent: 12 }], "ZLOTY").rows[0]!.amount).toBe("148,00 zł");
    expect(() => countPercentages([{ label: "b", baseOf: "a", percent: 10 }])).toThrow("„a”");
  });

  it("counts the excess over a pensioner's limit and holds the reduction at its maximum", () => {
    const limits = "70 % przeciętnego miesięcznego wynagrodzenia wynosi 6522,00 zł; 130 % wynosi 12 112,20 zł; 989,41 zł – dla emerytur";
    const items = [
      { label: "przekroczenie", base: 8_000, over: 6_522, percent: 100 }, { label: "zmniejszenie", base: 8_000, over: 6_522, percent: 100, max: 989.41 },
      { label: "ponad 130%", base: 8_000, over: 12_112.2, percent: 100 }
    ];
    expect(countPercentages(items).rows.map((row) => row.amount)).toEqual(["1 478,00 zł", "989,41 zł", "0,00 zł"]);
    expect(unsourcedPercentages(items, [limits], [])).toEqual([]);
    expect(unsourcedPercentages([{ ...items[0]!, over: 6_400 }], [limits], [])).toEqual(["6 400,00 zł"]);
  });

  it("wants every percentage in a provision read or in the case", () => {
    const items = [{ label: "a", base: 100, percent: 19.52 }, { label: "b", base: 100, percent: 8 }, { label: "c", base: 100, percent: 9.76 }];
    expect(unsourcedPercentages(items, [RATES], [])).toEqual(["9,76%"]);
    expect(unsourcedPercentages(items, [RATES], amountKeysIn("po 9,76%"))).toEqual([]);
  });

  it("gives sums to the ledger only after the provision was read, and answers again then", async () => {
    const ledger = new VerificationLedger();
    const runtime = new LegalVerificationToolRuntime(ledger);
    const call = { id: "a", name: PERCENT_TOOL_NAME, input: { items: [{ label: "emerytalna", base: 6_000, percent: 19.52, provision: "art. 22 ust. 1 pkt 1 u.s.u.s." }] } };
    const run = async () => JSON.parse((await runtime.runTools([call]))[0]!.content) as Record<string, unknown>;
    expect(await run()).toMatchObject({ status: "RATE_UNCONFIRMED", unconfirmed: ["19,52%"] });
    expect(ledger.factAmountKeys()).toEqual([]);
    ledger.add({ claim: "art. 22", kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/1474/text.pdf", sourceTier: "R1", fetchedAt: "2026-12-30T00:00:00Z", toolCallId: "x", verificationMethod: "web_fetch_pdf", sourceFormat: "PDF", evidence: RATES });
    expect(await run()).toMatchObject({ status: "COUNTED", sum: "1 171,20 zł" });
    expect(ledger.factAmountKeys()).toEqual(expect.arrayContaining(amountKeysIn("1 171,20 zł")));
  });
});
