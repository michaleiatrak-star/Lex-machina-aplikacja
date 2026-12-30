import { execFileSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { answerInterestCall, clearInterestRates, countInterest, firstDayOfDelay, INTEREST_TOOL_NAME, parseNbpArchive, setInterestCorpus, storedRates, type InterestInput } from "./statutory-interest.js";
import { LegalVerificationToolRuntime } from "./verification-tool-runtime.js";
import { VerificationLedger } from "./verification-ledger.js";
import { amountKeysIn } from "./amount-references.js";

const corpus = path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana");
const changes = storedRates(corpus)!.changes;
const down = (async () => new Response("", { status: 503 })) as typeof fetch;
beforeAll(() => { setInterestCorpus(corpus); clearInterestRates(); });

describe("interest counted by the application", () => {
  it("counts the delay by period with a part payment, both ways of crediting", () => {
    const input: InterestInput = { principal: 12_000, from: "2026-10-01", to: "2026-12-30", kind: "DELAY", payments: [{ date: "2026-10-15", amount: 2_000 }], paymentsTo: "PRINCIPAL" };
    expect(countInterest(input, changes)).toMatchObject({ interest: "238,22 zł", total: "10 238,22 zł", perDay: "2,53 zł", rows: [{ interest: "45,62 zł", days: 15 }, { interest: "192,60 zł", days: 76 }] });
    expect(countInterest({ ...input, paymentsTo: "INTEREST_FIRST" }, changes)).toMatchObject({ principalLeft: "10 045,62 zł", unpaidInterest: "193,48 zł", total: "10 239,10 zł" });
  });

  it("splits at a change of the rate and says what the rest of an overpayment is", () => {
    expect(countInterest({ principal: 10_000, from: "2025-12-01", to: "2025-12-31", kind: "DELAY" }, changes).rows.map((row) => row.interest)).toEqual(["8,01 zł", "72,88 zł"]);
    expect(countInterest({ principal: 100, from: "2026-05-01", to: "2026-06-30", kind: "DELAY", payments: [{ date: "2026-05-10", amount: 150 }] }, changes)).toMatchObject({ total: "0,00 zł", overpaid: "49,75 zł" });
  });

  it("holds commercial rates for the half-year and the former points for a contract made before 2020", () => {
    const rate = (more: Partial<InterestInput>) => countInterest({ principal: 1_000, from: "2026-04-01", to: "2026-04-30", kind: "COMMERCIAL", ...more }, changes).rows[0]!.rate;
    expect([rate({}), rate({ medicalEntity: true }), rate({ contractDate: "2019-05-10" })]).toEqual(["14,00%", "12,00%", "12,00%"]);
    expect(() => rate({ contractDate: "2015-05-10" })).toThrow("2015 poz. 1830");
    expect([rate({ contractRate: 5 }), rate({ contractRate: 30 })]).toEqual(["14,00%", "18,50%"]);
  });

  it("counts an agreed (bank) rate under the legal cap, also a variable one, the maximum one and a 360-day year", () => {
    const count = (more: Partial<InterestInput>) => countInterest({ principal: 10_000, from: "2026-04-01", to: "2026-04-30", kind: "CAPITAL", ...more }, changes);
    expect(count({ contractRate: 8 })).toMatchObject({ interest: "65,75 zł" });
    expect(count({ contractRate: 8, yearDays: 360 })).toMatchObject({ interest: "66,67 zł" });
    expect(count({ contractRate: 20 }).rows[0]).toMatchObject({ rate: "14,50%", basis: expect.stringContaining("art. 359 § 2[2]") });
    expect(count({ maximum: true }).rows[0]!.rate).toBe("14,50%");
    expect(count({ maximum: true, kind: "DELAY" }).rows[0]!.rate).toBe("18,50%");
    expect(count({ contractRates: [{ from: "2026-01-01", rate: 7.1234 }, { from: "2026-04-16", rate: 6 }] }).rows.map((row) => [row.days, row.rate, row.interest])).toEqual([[15, "7,1234%", "29,27 zł"], [15, "6,00%", "24,66 zł"]]);
    expect(() => count({ contractRates: [{ from: "2026-04-16", rate: 6 }] })).toThrow("2026-04-01");
  });

  it("counts interest on tax and ZUS arrears: lombard rate, the 8% floor, full złoty, proportional crediting", () => {
    const count = (more: Partial<InterestInput>) => countInterest({ principal: 10_000, from: "2026-07-01", to: "2026-07-31", kind: "TAX", ...more }, changes);
    expect(count({})).toMatchObject({ interest: "89,00 zł", total: "10 089,00 zł", rows: [{ rate: "10,50%" }] });
    expect(count({ taxShare: 50 }).rows[0]!.rate).toBe("5,25%");
    expect(count({ kind: "ZUS", from: "2021-01-01", to: "2021-01-31" }).rows[0]).toMatchObject({ rate: "8,00%", basis: expect.stringContaining("art. 23 ust. 1") });
    // 5 000 zł against 10 000 + 89,18: 4 955,80 of the arrears, 44,20 of the interest.
    expect(count({ payments: [{ date: "2026-07-31", amount: 5_000 }] })).toMatchObject({ principalLeft: "5 044,20 zł", unpaidInterest: "45,00 zł" });
  });

  it("starts after the due date, moved off a free day, and refuses days before 2016", () => {
    expect(firstDayOfDelay("2026-09-30")).toEqual({ from: "2026-10-01" });
    expect(firstDayOfDelay("2026-10-31")).toEqual({ from: "2026-11-03", moved: "2026-11-02" });
    expect(() => countInterest({ principal: 1, from: "2015-12-31", to: "2016-01-10", kind: "DELAY" }, changes)).toThrow("1.01.2016");
  });

  it("agrees with the calculator of the skills", () => {
    const cases: Array<[InterestInput, Record<string, unknown>]> = [];
    for (let index = 0; index < 75; index += 1) {
      const kind = (["DELAY", "CAPITAL", "COMMERCIAL", "TAX", "ZUS"] as const)[index % 5]!;
      const from = new Date(Date.UTC(2016, 0, 1 + index * 53)).toISOString().slice(0, 10);
      const to = new Date(Date.UTC(2016, 0, 1 + index * 53 + 20 + index * 9)).toISOString().slice(0, 10);
      const principal = 137.41 + index * 991.17;
      const contractRate = index % 4 === 3 && kind !== "TAX" && kind !== "ZUS" ? 4 + index / 4 : undefined;
      const contractDate = kind === "COMMERCIAL" && index % 2 ? "2019-03-01" : undefined;
      cases.push([
        { principal, from, to, kind, ...(contractRate === undefined ? {} : { contractRate }), ...(contractDate ? { contractDate } : {}) },
        { kwota: principal.toFixed(2), od: from, do: to, rodzaj: { DELAY: "za_opoznienie", CAPITAL: "ustawowe", COMMERCIAL: "handlowe", TAX: "za_zwloke", ZUS: "za_zwloke_zus" }[kind], ...(contractRate === undefined ? {} : { stopa_umowna: contractRate }), ...(contractDate ? { data_umowy: contractDate } : {}) }
      ]);
    }
    const script = "import json,sys,kalkulatory as k\nprint(json.dumps([k.oblicz('odsetki',x)['odsetki'] for x in json.load(sys.stdin)]))";
    const python = JSON.parse(execFileSync(process.platform === "win32" ? "python" : "python3", ["-c", script], { cwd: path.join(corpus, "shared", "tools"), input: JSON.stringify(cases.map(([, item]) => item)), encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } })) as string[];
    expect(cases.map(([item]) => countInterest(item, changes).interest.replace(/[^\d,]/gu, "").replace(",", "."))).toEqual(python);
  });

  it("reads the archive of NBP and keeps the stored rates when it does not answer", async () => {
    const xml = '<pozycje obowiazuje_od="2016-01-01"><pozycja id="ref" oprocentowanie="1,50" /><pozycja id="lom" oprocentowanie="2,50" /></pozycje><pozycje obowiazuje_od="2026-03-05">\n<pozycja\n id="ref"\n oprocentowanie="3,75"/></pozycje>';
    expect(parseNbpArchive(xml)).toEqual([{ from: "2016-01-01", rate: 1.5, lombard: 2.5 }, { from: "2026-03-05", rate: 3.75 }]);
    const { content } = await answerInterestCall({ principal: 1_000, dueDate: "2026-10-31", to: "2027-02-01", kind: "DELAY" }, down, "2026-12-30");
    expect(content).toMatchObject({ status: "COUNTED", ratesFrom: expect.stringContaining("kopia") });
    expect((content.notes as string[]).join(" ")).toMatch(/art\. 115 KC.*prognoza/su);
  });

  it("gives the tool's sums to the ledger, so the answer may state them", async () => {
    const ledger = new VerificationLedger();
    const runtime = new LegalVerificationToolRuntime(ledger, undefined, undefined, null, undefined, undefined, null, down);
    expect(runtime.schemas().map((schema) => schema.function.name)).toContain(INTEREST_TOOL_NAME);
    const [result, refused] = await runtime.runTools([
      { id: "a", name: INTEREST_TOOL_NAME, input: { principal: 12_000, dueDate: "2026-09-30", to: "2026-12-30", kind: "DELAY", payments: [{ date: "2026-10-15", amount: 2_000 }], paymentsTo: "PRINCIPAL" } },
      { id: "b", name: INTEREST_TOOL_NAME, input: { principal: 1, from: "2014-01-01", to: "2014-02-01", kind: "DELAY" } }
    ]);
    expect(JSON.parse(result!.content)).toMatchObject({ status: "COUNTED", total: "10 238,22 zł", otherCrediting: { total: "10 239,10 zł" } });
    expect(ledger.factAmountKeys()).toEqual(expect.arrayContaining(amountKeysIn("45,62 zł, 192,60 zł, 238,22 zł, 10 238,22 zł, 9,25%, 2,53 zł")));
    expect(JSON.parse(refused!.content).status).toBe("OUT_OF_SCOPE");
  });
});
