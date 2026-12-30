import { isFreeDay } from "./deadline-check.js";
import type { NormalizedToolSchema } from "./providers/types.js";
import { countInterest, InterestOutOfScope, type RateChange } from "./statutory-interest.js";

// Maintenance (alimenty) counted by the application: arrears month by month with interest on every instalment, and the
// split of a child's costs between those obliged. Same rules as alimenty_zalegle and alimenty_podzial of
// shared/tools/kalkulatory.py, which a chat model cannot run (live demand 2026-12-30).

export const MAINTENANCE_TOOL_NAME = "count_maintenance";

export const MAINTENANCE_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: MAINTENANCE_TOOL_NAME,
    description:
      "Count maintenance (alimenty) under Polish law; never count it yourself. mode ARREARS: unpaid monthly instalments with statutory interest on each, part payments, a changed amount, what may be time-barred. " +
      "mode SHARE: a person's monthly costs split between those obliged by their earning capacity (art. 135 KRO), personal care valued in zł taken off; a starting point for the claim, not the court's formula. Both give the value of the claim (art. 22 KPC). Sums only from the user or the files. Copy the result as returned.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["mode"],
      properties: {
        mode: { type: "string", enum: ["ARREARS", "SHARE"] },
        monthly: { type: "number", description: "ARREARS: the monthly amount set in the judgment, settlement or agreement, in zł." },
        fromMonth: { type: "string", description: "ARREARS: first unpaid month, YYYY-MM." },
        toMonth: { type: "string", description: "ARREARS: last month counted, YYYY-MM." },
        payDay: { type: "integer", description: "ARREARS: day of the month by which it is payable, from the judgment." },
        to: { type: "string", description: "ARREARS: last day of interest, YYYY-MM-DD." },
        changes: {
          type: "array", maxItems: 30,
          items: { type: "object", additionalProperties: false, required: ["fromMonth", "amount"], properties: { fromMonth: { type: "string" }, amount: { type: "number" } } },
          description: "ARREARS: another monthly amount from a given month on."
        },
        payments: {
          type: "array", maxItems: 240,
          items: { type: "object", additionalProperties: false, required: ["date", "amount"], properties: { date: { type: "string" }, amount: { type: "number" }, forMonth: { type: "string", description: "YYYY-MM, only when the payer named the month." } } },
          description: "ARREARS: every payment made. Without a named month: the oldest instalment first, its interest before its principal (art. 451 KC)."
        },
        parentalAuthority: { type: "boolean", description: "ARREARS: a child's claim against a parent who has parental authority (no time bar runs, art. 121 pkt 1 KC)." },
        needs: {
          type: "array", maxItems: 40,
          items: { type: "object", additionalProperties: false, required: ["label", "amount"], properties: { label: { type: "string" }, amount: { type: "number", description: "Per month, in zł." } } },
          description: "SHARE: justified monthly costs of the entitled person, item by item."
        },
        obliged: {
          type: "array", maxItems: 8,
          items: {
            type: "object", additionalProperties: false, required: ["name", "capacity"],
            properties: { name: { type: "string" }, capacity: { type: "number", description: "Monthly earning and property capacity, in zł." }, care: { type: "number", description: "Personal care valued per month, in zł, when part of the costs is met by it (art. 135 § 2 KRO)." } }
          },
          description: "SHARE: those obliged, both parents as a rule."
        },
        current: { type: "number", description: "SHARE: the amount already set per month, when the claim is to change it." }
      }
    }
  }
};

export class MaintenanceInputError extends Error {}

type Payment = { date: string; amount: number; forMonth?: string };
export type ArrearsInput = { monthly: number; fromMonth: string; toMonth: string; payDay: number; to: string; changes?: Array<{ fromMonth: string; amount: number }>; payments?: Payment[]; parentalAuthority?: boolean };
export type ArrearsRow = { month: string; due: string; amount: string; left: string; unpaidInterest: string; timeBar?: string };
export type ArrearsResult = { rows: ArrearsRow[]; principalLeft: string; unpaidInterest: string; total: string; overpaid?: string };
export type ShareInput = { needs: Array<{ label: string; amount: number }>; obliged: Array<{ name: string; capacity: number; care?: number }>; current?: number };

const money = (cents: number): string => `${String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/gu, " ")},${String(cents % 100).padStart(2, "0")} zł`;
const cents = (text: string): number => Number(text.replace(/\D/gu, ""));
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/u;
const nextDay = (day: string, by = 1): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const validDay = (day: string): boolean => /^\d{4}-\d{2}-\d{2}$/u.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) && nextDay(day, 0) === day;

/** The last day for payment in this month; a Saturday or a holiday moves it on (art. 115 KC), a short month ends it. */
function dueDay(month: string, payDay: number): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  let due = `${month}-${String(Math.min(payDay, new Date(Date.UTC(year, number, 0)).getUTCDate())).padStart(2, "0")}`;
  while (isFreeDay(due)) due = nextDay(due);
  return due;
}

function months(from: string, to: string): string[] {
  const found: string[] = [];
  for (let [year, month] = from.split("-").map(Number) as [number, number]; ; month === 12 ? (year++, month = 1) : month++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > to) return found;
    found.push(key);
  }
}

export function countArrears(input: ArrearsInput, rates: readonly RateChange[]): ArrearsResult {
  const changes = [...(input.changes ?? [])].sort((a, b) => a.fromMonth.localeCompare(b.fromMonth));
  const payments = [...(input.payments ?? [])].filter((item) => item.date <= input.to).sort((a, b) => a.date.localeCompare(b.date));
  if (![input.fromMonth, input.toMonth, ...changes.map((item) => item.fromMonth), ...payments.flatMap((item) => item.forMonth ?? [])].every((month) => MONTH.test(month))) throw new MaintenanceInputError("miesiące w zapisie RRRR-MM");
  if (![input.to, ...(input.payments ?? []).map((item) => item.date)].every(validDay)) throw new MaintenanceInputError("daty w zapisie RRRR-MM-DD");
  if (!positive(input.monthly) || ![...changes, ...payments].every((item) => positive(item.amount))) throw new MaintenanceInputError("kwoty muszą być dodatnie");
  if (!(Number.isInteger(input.payDay) && input.payDay >= 1 && input.payDay <= 31)) throw new MaintenanceInputError("payDay: dzień miesiąca z orzeczenia lub umowy");
  if (input.toMonth < input.fromMonth || Number(input.toMonth.slice(0, 4)) - Number(input.fromMonth.slice(0, 4)) > 30) throw new MaintenanceInputError("zakres miesięcy");
  const instalments = months(input.fromMonth, input.toMonth).map((month) => {
    const due = dueDay(month, input.payDay);
    const amount = Math.round((changes.filter((item) => item.fromMonth <= month).at(-1)?.amount ?? input.monthly) * 100);
    return { month, due, amount, left: amount, interest: 0, start: nextDay(due) };
  });
  const run = (item: (typeof instalments)[number], until: string) => {
    if (item.left > 0 && item.start <= until) item.interest += cents(countInterest({ principal: item.left / 100, from: item.start, to: until, kind: "DELAY" }, rates).interest);
    if (item.start <= until) item.start = nextDay(until);
  };
  let overpaid = 0;
  for (const payment of payments) {
    let rest = Math.round(payment.amount * 100);
    // The month the payer named, then the oldest due, at last the ones not due yet.
    const rank = (item: (typeof instalments)[number]) => (item.month === payment.forMonth ? 0 : item.due > payment.date ? 2 : 1);
    for (const item of [...instalments].sort((a, b) => rank(a) - rank(b) || a.due.localeCompare(b.due))) {
      if (item.due <= payment.date) {
        run(item, payment.date);
        const part = Math.min(rest, item.interest);
        item.interest -= part;
        rest -= part;
      }
      const part = Math.min(rest, item.left);
      item.left -= part;
      rest -= part;
    }
    overpaid += rest;
  }
  const rows = instalments.map((item): ArrearsRow => {
    run(item, input.to);
    const years = `${Number(item.due.slice(0, 4)) + 3}`;
    const open = item.left + item.interest > 0 && !input.parentalAuthority;
    const timeBar = !open || input.to <= `${years}${item.due.slice(4)}` ? undefined : input.to > `${years}-12-31` ? `możliwe: 3 lata i koniec roku ${years} minęły` : `3 lata minęły, koniec roku ${years} jeszcze nie`;
    return { month: item.month, due: item.due, amount: money(item.amount), left: money(item.left), unpaidInterest: money(item.interest), ...(timeBar ? { timeBar } : {}) };
  });
  const [left, interest] = [instalments.reduce((sum, item) => sum + item.left, 0), instalments.reduce((sum, item) => sum + item.interest, 0)];
  return { rows, principalLeft: money(left), unpaidInterest: money(interest), total: money(left + interest), ...(overpaid ? { overpaid: money(overpaid) } : {}) };
}

export function countShares(input: ShareInput) {
  if (!input.needs.length || !input.needs.every((item) => positive(item.amount))) throw new MaintenanceInputError("needs: miesięczne koszty z kwotami dodatnimi");
  if (!input.obliged.length || !input.obliged.every((item) => item.name && item.capacity >= 0 && (item.care ?? 0) >= 0)) throw new MaintenanceInputError("obliged: osoby z możliwościami zarobkowymi");
  const needs = input.needs.reduce((sum, item) => sum + Math.round(item.amount * 100), 0);
  const capacities = input.obliged.map((item) => Math.round(item.capacity * 100));
  const all = capacities.reduce((sum, value) => sum + value, 0);
  if (!(all > 0)) throw new MaintenanceInputError("możliwości zarobkowe muszą być dodatnie");
  const ratio = (value: number, of: number) => Number((BigInt(value) * BigInt(of) * 2n + BigInt(all)) / (2n * BigInt(all)));
  const current = positive(input.current) ? Math.round(input.current * 100) : null;
  return {
    needs: money(needs), needsPerYear: money(needs * 12),
    obliged: input.obliged.map((item, index) => {
      const due = ratio(needs, capacities[index]!);
      const care = Math.round((item.care ?? 0) * 100);
      const cash = Math.max(0, due - care);
      return {
        name: item.name, share: `${(ratio(10_000, capacities[index]!) / 100).toFixed(2).replace(".", ",")}%`, due: money(due), ...(care ? { care: money(care) } : {}), cash: money(cash), claimValue: money(cash * 12),
        ...(current !== null && cash > current ? { increase: money(cash - current), claimValueOfIncrease: money((cash - current) * 12) } : {})
      };
    })
  };
}

const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? (value as Array<Record<string, unknown>>).filter((item) => item && typeof item === "object") : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export async function answerMaintenanceCall(
  call: Record<string, unknown>, rates: () => Promise<{ changes: RateChange[]; source: string; until: string }>, today: string
): Promise<Record<string, unknown>> {
  if (call.mode === "SHARE") {
    const result = countShares({
      needs: list(call.needs).map((item) => ({ label: text(item.label), amount: Number(item.amount) })),
      obliged: list(call.obliged).map((item) => ({ name: text(item.name), capacity: Number(item.capacity), ...(item.care === undefined ? {} : { care: Number(item.care) }) })),
      ...(typeof call.current === "number" ? { current: call.current } : {})
    });
    return {
      status: "COUNTED", mode: "SHARE", ...result,
      method: "koszty × możliwości osoby / suma możliwości, minus osobiste starania; wartość przedmiotu sporu = 12 miesięcy (art. 22 KPC)",
      notes: [
        "Punkt wyjścia, nie wzór ustawowy: sąd ocenia potrzeby i możliwości (art. 135 § 1 i 2 KRO). Napisz to przy kwocie.",
        "Świadczenia z art. 135 § 3 KRO (m.in. świadczenie wychowawcze i rodzinne) nie zmniejszają alimentów."
      ]
    };
  }
  if (call.mode !== "ARREARS") throw new MaintenanceInputError("mode: ARREARS albo SHARE");
  const input: ArrearsInput = {
    monthly: Number(call.monthly), fromMonth: text(call.fromMonth), toMonth: text(call.toMonth), payDay: Number(call.payDay), to: text(call.to),
    changes: list(call.changes).map((item) => ({ fromMonth: text(item.fromMonth), amount: Number(item.amount) })),
    payments: list(call.payments).map((item) => ({ date: text(item.date), amount: Number(item.amount), ...(text(item.forMonth) ? { forMonth: text(item.forMonth) } : {}) })),
    parentalAuthority: call.parentalAuthority === true
  };
  const { changes, source, until } = await rates();
  const result = countArrears(input, changes);
  const barred = result.rows.some((row) => row.timeBar);
  return {
    status: "COUNTED", mode: "ARREARS", ...result,
    method: "odsetki ustawowe za opóźnienie od każdej raty osobno (art. 481 § 1 i 2 KC), od dnia po terminie, do grosza", ratesFrom: `${source}, stan na ${until}`,
    notes: [
      ...(input.payments!.length ? ["Wpłaty zaliczono: wskazana rata, potem najdawniej wymagalna, w niej najpierw odsetki (art. 451 KC); nadwyżka na najbliższe raty."] : []),
      ...(barred ? ["Przedawnienie: 3 lata (art. 137 § 1 KRO), koniec z końcem roku (art. 118 zd. 2 KC). Sprawdź przerwanie i zawieszenie, zwłaszcza egzekucję i władzę rodzicielską (art. 121 pkt 1 i art. 123 KC)."] : []),
      ...(input.to > today ? ["Dzień końcowy jest w przyszłości: to prognoza przy obecnej stopie."] : [])
    ]
  };
}

export const maintenanceError = (error: unknown): string | null =>
  error instanceof MaintenanceInputError || error instanceof InterestOutOfScope ? error.message : null;
