import { execFileSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { countArrears, countShares, MAINTENANCE_TOOL_NAME, type ArrearsInput } from "./maintenance-amounts.js";
import { clearInterestRates, setInterestCorpus, storedRates } from "./statutory-interest.js";
import { VerificationLedger } from "./verification-ledger.js";
import { LegalVerificationToolRuntime } from "./verification-tool-runtime.js";
import { amountKeysIn } from "./amount-references.js";

const corpus = path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana");
const rates = storedRates(corpus)!.changes;
const base: ArrearsInput = { monthly: 1_000, fromMonth: "2026-01", toMonth: "2026-02", payDay: 10, to: "2026-02-28" };
beforeAll(() => { setInterestCorpus(corpus); clearInterestRates(); });

describe("maintenance counted by the application", () => {
  it("moves a due day off a Saturday and credits a payment made before it, or for a named month", () => {
    const result = countArrears({ ...base, payments: [{ date: "2026-01-05", amount: 400 }, { date: "2026-02-10", amount: 1_000, forMonth: "2026-02" }] }, rates);
    expect(result.rows.map((row) => [row.due, row.left])).toEqual([["2026-01-12", "600,00 zł"], ["2026-02-10", "0,00 zł"]]);
    expect(result.overpaid).toBeUndefined();
  });

  it("takes a changed amount and a day the month does not have", () => {
    const result = countArrears({ ...base, payDay: 31, toMonth: "2026-04", to: "2026-04-30", changes: [{ fromMonth: "2026-03", amount: 1_200 }] }, rates);
    expect(result.rows.map((row) => [row.month, row.due, row.amount])).toEqual([
      ["2026-01", "2026-02-02", "1 000,00 zł"], ["2026-02", "2026-03-02", "1 000,00 zł"], ["2026-03", "2026-03-31", "1 200,00 zł"], ["2026-04", "2026-04-30", "1 200,00 zł"]
    ]);
    expect(result.principalLeft).toBe("4 400,00 zł");
  });

  it("points at the time bar with the end of the year, never for a child under parental authority", () => {
    const old = { ...base, fromMonth: "2022-12", toMonth: "2023-02", to: "2026-01-20" };
    expect(countArrears(old, rates).rows.map((row) => row.timeBar?.slice(0, 7))).toEqual(["możliwe", "3 lata ", undefined]);
    expect(countArrears({ ...old, parentalAuthority: true }, rates).rows.some((row) => row.timeBar)).toBe(false);
  });

  it("splits the costs by capacity and gives the value of the claim", () => {
    expect(countShares({ needs: [{ label: "wyżywienie", amount: 1_200 }, { label: "szkoła", amount: 800 }], obliged: [{ name: "ojciec", capacity: 6_000 }, { name: "matka", capacity: 4_000, care: 500 }], current: 700 })).toMatchObject({
      needs: "2 000,00 zł",
      obliged: [{ share: "60,00%", cash: "1 200,00 zł", claimValue: "14 400,00 zł", increase: "500,00 zł", claimValueOfIncrease: "6 000,00 zł" }, { share: "40,00%", care: "500,00 zł", cash: "300,00 zł" }]
    });
  });

  it("agrees with the calculator of the skills", () => {
    const cases: ArrearsInput[] = Array.from({ length: 40 }, (_, index) => ({
      monthly: 500 + index * 37.5, fromMonth: `${2021 + (index % 5)}-${String((index % 12) + 1).padStart(2, "0")}`, toMonth: `${2022 + (index % 5)}-${String(((index * 5) % 12) + 1).padStart(2, "0")}`,
      payDay: (index % 31) + 1, to: "2027-12-15", ...(index % 2 ? { changes: [{ fromMonth: `${2022 + (index % 5)}-01`, amount: 900 + index }] } : {}),
      payments: Array.from({ length: index % 6 }, (_, turn) => ({ date: `${2021 + (index % 5) + (turn % 2)}-${String(((index + turn * 3) % 12) + 1).padStart(2, "0")}-0${(turn % 9) + 1}`, amount: 300 * (turn + 1), ...(turn === 2 ? { forMonth: `${2022 + (index % 5)}-01` } : {}) }))
    }));
    const input = cases.map((item) => ({
      kwota_miesieczna: item.monthly, od_miesiaca: item.fromMonth, do_miesiaca: item.toMonth, do: item.to, dzien_platnosci: item.payDay,
      zmiany: (item.changes ?? []).map((change) => ({ od_miesiaca: change.fromMonth, kwota: change.amount })), wplaty: (item.payments ?? []).map((payment) => ({ data: payment.date, kwota: payment.amount, za: payment.forMonth }))
    }));
    const script = "import json,sys,kalkulatory as k\nprint(json.dumps([[w['kapital_zalegly'],w['odsetki_zalegle'],w['razem'],w['nadplata']] for w in (k.oblicz('alimenty_zalegle',x) for x in json.load(sys.stdin))]))";
    const python = JSON.parse(execFileSync(process.platform === "win32" ? "python" : "python3", ["-c", script], { cwd: path.join(corpus, "shared", "tools"), input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } })) as string[][];
    const plain = (value = "0,00") => value.replace(/[^\d,]/gu, "").replace(",", ".");
    expect(cases.map((item) => { const found = countArrears(item, rates); return [found.principalLeft, found.unpaidInterest, found.total, found.overpaid].map(plain); })).toEqual(python);
  });

  it("is offered to the model, and its sums may be stated", async () => {
    const ledger = new VerificationLedger();
    const runtime = new LegalVerificationToolRuntime(ledger, undefined, undefined, null, undefined, undefined, null, (async () => new Response("", { status: 503 })) as typeof fetch);
    expect(runtime.schemas().map((schema) => schema.function.name)).toContain(MAINTENANCE_TOOL_NAME);
    const [counted, refused] = await runtime.runTools([
      { id: "a", name: MAINTENANCE_TOOL_NAME, input: { mode: "ARREARS", ...base } }, { id: "b", name: MAINTENANCE_TOOL_NAME, input: { mode: "ARREARS", monthly: 800 } }
    ]);
    const result = JSON.parse(counted!.content) as { status: string; total: string };
    expect(result.status).toBe("COUNTED");
    expect(ledger.factAmountKeys()).toEqual(expect.arrayContaining(amountKeysIn(result.total)));
    expect(JSON.parse(refused!.content).status).toBe("INVALID_INPUT");
  });
});
