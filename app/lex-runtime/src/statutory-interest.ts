import fs from "node:fs";
import path from "node:path";
import { isFreeDay } from "./deadline-check.js";
import type { NormalizedToolSchema } from "./providers/types.js";

// Statutory interest counted by the application, never by the model: the rate follows from the act (art. 359 § 2 and
// 481 § 2 KC, art. 4 pkt 3 and 11b of the act on late payment in commercial transactions) and the reference rate of
// NBP, period by period. Same rules as shared/tools/kalkulatory.py, which a chat model cannot run (live demand
// 2026-12-30: right sums of interest counted by the model could not be told from wrong ones and became fields).

export const INTEREST_TOOL_NAME = "count_statutory_interest";
export type InterestType = "DELAY" | "CAPITAL" | "COMMERCIAL" | "TAX" | "ZUS";
/** `lombard`: the lombard rate of the same day, which the interest on tax and ZUS arrears follows. */
export type RateChange = { from: string; rate: number; lombard?: number };
export type InterestInput = {
  principal: number; from: string; to: string; kind: InterestType;
  payments?: Array<{ date: string; amount: number }>;
  paymentsTo?: "INTEREST_FIRST" | "PRINCIPAL";
  /** The rate agreed in the contract (bank, loan): one, or its changes; `maximum` = the contract says „odsetki maksymalne”. */
  contractRate?: number; contractRates?: RateChange[]; maximum?: boolean;
  yearDays?: 365 | 360;
  /** TAX only: the reduced (art. 56a) or increased (art. 56b) rate of the Tax Ordinance, in % of the basic one. */
  taxShare?: 50 | 150;
  medicalEntity?: boolean;
  /** COMMERCIAL: the day the transaction was concluded; the act in force then sets the points (transitional provisions). */
  contractDate?: string;
};
export type InterestRow = { principal: string; from: string; to: string; days: number; rate: string; interest: string; basis: string };
export type InterestResult = {
  rows: InterestRow[]; interest: string; unpaidInterest: string; principalLeft: string; total: string; perDay: string; overpaid?: string;
};

export const INTEREST_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: INTEREST_TOOL_NAME,
    description:
      "Count statutory and contractual (bank, loan) interest under Polish law: rates by period from NBP, part payments, the legal cap on agreed rates. Use it for EVERY sum of interest you state; never count interest yourself. " +
      "kind: DELAY = za opóźnienie (art. 481 KC); COMMERCIAL = za opóźnienie w transakcjach handlowych (goods or services between businesses; not a loan, not a consumer); CAPITAL = for the use of money (art. 359 KC: loan, credit), also at the agreed rate; TAX = za zwłokę on tax arrears (art. 56 Ordynacji podatkowej); ZUS = za zwłokę on unpaid contributions (art. 23 u.s.u.s.). A benefit that ZUS paid late: DELAY (art. 85 u.s.u.s.). Not for annuity schedules. " +
      "Copy the sums as returned; the rates in the result need no separate check in Monitor Polski. One call per principal with its own due date.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["principal", "to", "kind"],
      properties: {
        principal: { type: "number", description: "The sum owed at the start, in zł." },
        dueDate: { type: "string", description: "Last day for payment, YYYY-MM-DD: interest runs from the next day (a Saturday or holiday moves it, art. 115 KC). Give dueDate or from." },
        from: { type: "string", description: "First day of interest, YYYY-MM-DD, when it is known itself." },
        to: { type: "string", description: "Last day counted, YYYY-MM-DD (the day of the letter or of payment)." },
        kind: { type: "string", enum: ["DELAY", "COMMERCIAL", "CAPITAL", "TAX", "ZUS"] },
        payments: {
          type: "array", maxItems: 60,
          items: { type: "object", additionalProperties: false, required: ["date", "amount"], properties: { date: { type: "string" }, amount: { type: "number" } } },
          description: "Part payments made after the due date."
        },
        paymentsTo: { type: "string", enum: ["INTEREST_FIRST", "PRINCIPAL"], description: "How they are credited: INTEREST_FIRST (default, the creditor's right, art. 451 § 1 KC) or PRINCIPAL; for TAX and ZUS always in proportion (art. 55 § 2). The other variant is returned in short." },
        contractRate: { type: "number", description: "Yearly rate agreed in the contract (bank, loan), in %. Without it the statutory rate." },
        contractRates: {
          type: "array", maxItems: 60,
          items: { type: "object", additionalProperties: false, required: ["from", "rate"], properties: { from: { type: "string" }, rate: { type: "number" } } },
          description: "Instead of contractRate: a variable agreed rate, each with its first day."
        },
        maximum: { type: "boolean", description: "The contract provides for odsetki maksymalne (no figure)." },
        yearDays: { type: "integer", enum: [365, 360], description: "360 only when the contract says so." },
        taxShare: { type: "integer", enum: [50, 150], description: "TAX only: 50 = reduced (art. 56a), 150 = increased (art. 56b), when its conditions are met." },
        contractDate: { type: "string", description: "COMMERCIAL: the day the contract was concluded, YYYY-MM-DD; before 2020 the lower rate still applies." },
        medicalEntity: { type: "boolean", description: "COMMERCIAL only: the debtor is a public entity that is a podmiot leczniczy." }
      }
    }
  }
};

const DAY = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/u;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);
const next = (day: string) => iso(time(day) + DAY);
const before = (day: string) => iso(time(day) - DAY);
const valid = (day: string) => ISO.test(day) && Number.isFinite(time(day)) && iso(time(day)) === day;
const money = (cents: number) => `${String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/gu, " ")},${String(cents % 100).padStart(2, "0")} zł`;
const percent = (rate: number) => `${(Math.abs(rate * 100 - Math.round(rate * 100)) < 1e-6 ? rate.toFixed(2) : rate.toFixed(4)).replace(".", ",")}%`;
const FIRST_DAY = "2016-01-01";
const KC = "KC";
const COMMERCIAL_ACT = "ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";

export class InterestOutOfScope extends Error {}

/** The reference rate from NBP's archive of base rates (XML), oldest first. */
export function parseNbpArchive(xml: string): RateChange[] {
  const changes: RateChange[] = [];
  for (const block of xml.split(/(?=obowiazuje_od\s*=\s*"\d{4}-\d{2}-\d{2}")/u).slice(1)) {
    const from = /^obowiazuje_od\s*=\s*"(\d{4}-\d{2}-\d{2})"/u.exec(block)![1]!;
    const rate = /<pozycja\b(?=[^>]*\bid\s*=\s*"ref")[^>]*\boprocentowanie\s*=\s*"(\d{1,2}(?:[.,]\d{1,2})?)"/u.exec(block)?.[1];
    const lombard = /<pozycja\b(?=[^>]*\bid\s*=\s*"lom")[^>]*\boprocentowanie\s*=\s*"(\d{1,2}(?:[.,]\d{1,2})?)"/u.exec(block)?.[1];
    if (rate) changes.push({ from, rate: Number(rate.replace(",", ".")), ...(lombard ? { lombard: Number(lombard.replace(",", ".")) } : {}) });
  }
  return changes.sort((a, b) => a.from.localeCompare(b.from));
}

let corpusRoot: string | null = null;
export const setInterestCorpus = (root: string): void => { corpusRoot = root; };

/** The rates kept with the skills, used when NBP does not answer; `until` is the day they were read. */
export function storedRates(root = corpusRoot): { changes: RateChange[]; until: string } | null {
  if (!root) return null;
  try {
    const data = JSON.parse(fs.readFileSync(path.join(root, "shared", "tools", "dane_kalkulatory.json"), "utf8")) as {
      stopa_referencyjna_nbp?: { zrodlo?: string; zmiany?: Array<{ od: string; stopa: number }> };
      stopa_lombardowa_nbp?: { zmiany?: Array<{ od: string; stopa: number }> };
    };
    const lombard = new Map((data.stopa_lombardowa_nbp?.zmiany ?? []).map((item) => [item.od, item.stopa]));
    const kept = data.stopa_referencyjna_nbp;
    const changes = (kept?.zmiany ?? []).map((item) => ({ from: item.od, rate: item.stopa, ...(lombard.has(item.od) ? { lombard: lombard.get(item.od)! } : {}) }));
    return changes.length ? { changes, until: /pobrane\s+(\d{4}-\d{2}-\d{2})/u.exec(kept?.zrodlo ?? "")?.[1] ?? changes.at(-1)!.from } : null;
  } catch {
    return null;
  }
}

const NBP_ARCHIVE = "https://static.nbp.pl/dane/stopy/stopy_procentowe_archiwum.xml";
const KEEP_MS = 6 * 60 * 60 * 1000;
let live: { changes: RateChange[]; at: number } | null = null;
export const clearInterestRates = (): void => { live = null; };

export async function referenceRates(fetcher: typeof fetch | null = fetch, now = Date.now()): Promise<{ changes: RateChange[]; source: string; until: string }> {
  const kept = storedRates();
  if (fetcher) {
    if (!live || now - live.at > KEEP_MS) {
      try {
        const response = await fetcher(NBP_ARCHIVE, { signal: AbortSignal.timeout(10_000) });
        const changes = response.ok ? parseNbpArchive(await response.text()) : [];
        // A page that is no archive, or one shorter than the kept copy, does not replace it.
        if (changes.length && changes[0]!.from <= FIRST_DAY && changes.at(-1)!.from >= (kept?.changes.at(-1)?.from ?? "")) live = { changes, at: now };
      } catch { /* the kept copy below */ }
    }
    if (live && now - live.at <= KEEP_MS) return { changes: live.changes, source: NBP_ARCHIVE, until: iso(live.at) };
  }
  if (!kept) throw new Error("INTEREST_RATES_UNAVAILABLE");
  return { changes: kept.changes, source: "kopia archiwum stóp NBP w skillach", until: kept.until };
}

export const arrears = (kind: InterestType): boolean => kind === "TAX" || kind === "ZUS";

function lombardRate(changes: readonly RateChange[], day: string): number {
  const found = changes.filter((item) => item.from <= day && item.lombard !== undefined).at(-1);
  if (!found) throw new InterestOutOfScope("brak stopy lombardowej NBP dla tej daty");
  return found.lombard!;
}

function reference(changes: readonly RateChange[], day: string): number {
  const found = changes.filter((item) => item.from <= day).at(-1);
  if (!found) throw new InterestOutOfScope("brak stopy referencyjnej NBP dla tej daty");
  return found.rate;
}

const halfYear = (day: string) => `${day.slice(0, 4)}-${day.slice(5, 7) <= "06" ? "01-01" : "07-01"}`;

const halfYears = (from: string, to: string): string[] =>
  Array.from({ length: Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1 }, (_, index) => Number(from.slice(0, 4)) + index).flatMap((year) => [`${year}-01-01`, `${year}-07-01`]);

/** The yearly rate of one day and the provision it follows from. */
export function interestRate(changes: readonly RateChange[], input: Pick<InterestInput, "kind" | "contractRate" | "contractRates" | "maximum" | "taxShare" | "medicalEntity" | "contractDate">, day: string): { rate: number; basis: string } {
  if (day < FIRST_DAY) throw new InterestOutOfScope("odsetki za dni przed 1.01.2016 podlegają wcześniejszym przepisom i rozporządzeniom o stopie");
  if (arrears(input.kind)) {
    const lombard = lombardRate(changes, day);
    const full = Math.max(8, 2 * lombard + 2);
    const share = input.kind === "TAX" ? input.taxShare : undefined;
    return {
      rate: share ? (full * share) / 100 : full,
      basis: `${input.kind === "ZUS" ? "art. 23 ust. 1 ustawy o systemie ubezpieczeń społecznych w zw. z " : ""}art. 56 § 1 Ordynacji podatkowej: 200% stopy lombardowej NBP ${percent(lombard)} + 2 p.p., nie mniej niż 8%${share ? `; ${share}% tej stawki (art. ${share === 50 ? "56a" : "56b"})` : ""}`
    };
  }
  const nbp = reference(changes, day);
  let statutory: { rate: number; basis: string };
  if (input.kind === "COMMERCIAL") {
    // The rate of NBP on 1 January or 1 July holds for the half-year; ten points since 2020 (eight for a medical entity).
    // A contract made before 1.01.2020 stays under the former wording (art. 20 ust. 1, Dz.U. 2019 poz. 1649), one made
    // before 1.01.2016 under the wording before that (art. 55 ust. 1, Dz.U. 2015 poz. 1830).
    const concluded = input.contractDate ?? day;
    if (concluded < FIRST_DAY) throw new InterestOutOfScope("transakcja handlowa zawarta przed 1.01.2016 podlega przepisom dotychczasowym (art. 55 ust. 1 ustawy z 9.10.2015, Dz.U. 2015 poz. 1830)");
    const base = reference(changes, halfYear(day));
    const points = day < "2020-01-01" || concluded < "2020-01-01" || input.medicalEntity ? 8 : 10;
    statutory = { rate: base + points, basis: `art. 4 pkt 3 i art. 11b ${COMMERCIAL_ACT}: stopa NBP ${percent(base)} + ${points} p.p.` };
  } else {
    const points = input.kind === "DELAY" ? 5.5 : 3.5;
    statutory = { rate: nbp + points, basis: `${input.kind === "DELAY" ? "art. 481 § 2" : "art. 359 § 2"} ${KC}: stopa NBP ${percent(nbp)} + ${String(points).replace(".", ",")} p.p.` };
  }
  const agreed = input.contractRates?.length ? input.contractRates.filter((item) => item.from <= day).sort((a, b) => a.from.localeCompare(b.from)).at(-1)?.rate : input.contractRate;
  if (agreed === undefined && input.contractRates?.length) throw new InterestOutOfScope(`brak umówionej stopy na dzień ${day}`);
  if (agreed === undefined && !input.maximum) return statutory;
  const cap = 2 * (nbp + (input.kind === "CAPITAL" ? 3.5 : 5.5));
  const limit = `odsetki maksymalne, ${input.kind === "CAPITAL" ? "art. 359 § 2[1]" : "art. 481 § 2[1]"} ${KC}: 2 × (stopa NBP ${percent(nbp)} + ${input.kind === "CAPITAL" ? "3,5" : "5,5"} p.p.)`;
  const capped = agreed === undefined
    ? { rate: cap, basis: limit }
    : agreed > cap
      ? { rate: cap, basis: `stopa umowna ${percent(agreed)} obniżona do maksymalnej (${limit}; ${input.kind === "CAPITAL" ? "art. 359 § 2[2]" : "art. 481 § 2[2]"} ${KC})` }
      : { rate: agreed, basis: `stopa umowna ${percent(agreed)}, w granicy odsetek maksymalnych` };
  // Between businesses the parties may only agree on more than the statutory rate (art. 7 ust. 1 of that act).
  return input.kind === "COMMERCIAL" && capped.rate < statutory.rate ? statutory : capped;
}

/** A yearly rate that the acts and the stored rates of NBP gave on some day ("9,25%"): statutory, maximum, for tax arrears. */
export function isStatutoryRate(rate: number, changes: readonly RateChange[] = storedRates()?.changes ?? []): boolean {
  return changes.some(({ rate: nbp, lombard }) => [
    nbp + 5.5, nbp + 3.5, 2 * (nbp + 5.5), 2 * (nbp + 3.5), nbp + 8, nbp + 10, ...(lombard === undefined ? [] : [Math.max(8, 2 * lombard + 2)])
  ].some((value) => Math.abs(value - rate) < 1e-6));
}

/** principal × rate × days / year (four decimals of the rate: WIBOR-based ones have them), rounded half up to the grosz. */
function share(cents: number, rate: number, days: number, yearDays: number): number {
  const over = BigInt(yearDays) * 1_000_000n;
  return Number((BigInt(cents) * BigInt(Math.round(rate * 10_000)) * BigInt(days) * 2n + over) / (2n * over));
}

export function countInterest(input: InterestInput, changes: readonly RateChange[]): InterestResult {
  if (![input.from, input.to, ...(input.contractDate ? [input.contractDate] : []), ...(input.contractRates ?? []).map((item) => item.from), ...(input.payments ?? []).map((item) => item.date)].every(valid)) throw new InterestOutOfScope("daty w zapisie RRRR-MM-DD");
  if (!(input.principal > 0) || (input.payments ?? []).some((item) => !(item.amount > 0)) || [input.contractRate, ...(input.contractRates ?? []).map((item) => item.rate)].some((rate) => rate !== undefined && !(rate >= 0 && rate <= 1000))) throw new InterestOutOfScope("kwoty i stopa muszą być dodatnie");
  if (input.to < input.from) throw new InterestOutOfScope("dzień końcowy przed pierwszym dniem odsetek");
  if (input.from < FIRST_DAY) throw new InterestOutOfScope("odsetki za dni przed 1.01.2016 podlegają wcześniejszym przepisom i rozporządzeniom o stopie");
  const payments = [...(input.payments ?? [])].filter((item) => item.date <= input.to).sort((a, b) => a.date.localeCompare(b.date));
  const year = input.yearDays ?? 365;
  const rows: InterestRow[] = [];
  let principal = Math.round(input.principal * 100), counted = 0, open = 0, overpaid = 0, start = input.from;
  const run = (until: string) => {
    while (start <= until && principal > 0) {
      const { rate, basis } = interestRate(changes, input, start);
      const days = [...changes.map((item) => item.from), ...(input.contractRates ?? []).map((item) => item.from), ...(input.kind === "COMMERCIAL" ? halfYears(start, until) : [])]
        .filter((day) => day > start && day <= until).sort();
      // Neighbouring periods of one rate and basis are one row.
      const change = days.find((day) => { const other = interestRate(changes, input, day); return other.rate !== rate || other.basis !== basis; });
      const end = change ? before(change) : until;
      const count = (time(end) - time(start)) / DAY + 1;
      const value = share(principal, rate, count, year);
      rows.push({ principal: money(principal), from: start, to: end, days: count, rate: percent(rate), interest: money(value), basis });
      counted += value;
      open += value;
      start = next(end);
    }
    if (start <= until) start = next(until);
  };
  for (const payment of payments) {
    // The day of payment is still a day of delay; a payment before the first day of interest only lowers the sum.
    if (payment.date >= start) run(payment.date);
    let left = Math.round(payment.amount * 100);
    if (arrears(input.kind)) {
      // Art. 55 § 2 of the Tax Ordinance: in proportion of the arrears to the interest on the day of payment.
      const owed = principal + open;
      const paid = Math.min(left, owed);
      const main = owed ? Math.round((paid * principal) / owed) : 0;
      principal -= main;
      open -= paid - main;
      overpaid += left - paid;
      continue;
    }
    if ((input.paymentsTo ?? "INTEREST_FIRST") === "INTEREST_FIRST") { const part = Math.min(left, open); open -= part; left -= part; }
    const part = Math.min(left, principal);
    principal -= part;
    left -= part;
    if (left && open) { const rest = Math.min(left, open); open -= rest; left -= rest; }
    overpaid += left;
  }
  run(input.to);
  if (arrears(input.kind)) {
    // Art. 63 § 1: interest to be paid is rounded to a full złoty; a payment credited in part is not (§ 3).
    const whole = (cents: number) => Math.floor((cents + 50) / 100) * 100;
    if (!payments.length) counted = whole(counted);
    open = whole(open);
  }
  return {
    rows, interest: money(counted), unpaidInterest: money(open), principalLeft: money(principal), total: money(principal + open),
    perDay: money(principal ? share(principal, interestRate(changes, input, input.to).rate, 1, year) : 0), ...(overpaid ? { overpaid: money(overpaid) } : {})
  };
}

/** The first day of interest: the day after the due date, which a Saturday or a holiday moves on (art. 115 KC). */
export function firstDayOfDelay(dueDate: string): { from: string; moved?: string } {
  let end = dueDate;
  while (isFreeDay(end)) end = next(end);
  return { from: next(end), ...(end === dueDate ? {} : { moved: end }) };
}

export type InterestAnswer = { input: InterestInput; result: InterestResult; content: Record<string, unknown> };

export async function answerInterestCall(call: Record<string, unknown>, fetcher: typeof fetch | null, today: string): Promise<InterestAnswer> {
  const text = (name: string) => (typeof call[name] === "string" ? (call[name] as string).trim() : "");
  const kind = text("kind") as InterestType;
  if (!["DELAY", "CAPITAL", "COMMERCIAL", "TAX", "ZUS"].includes(kind)) throw new InterestOutOfScope("kind: DELAY, COMMERCIAL, CAPITAL, TAX albo ZUS");
  if (arrears(kind) && (call.contractRate !== undefined || call.contractRates !== undefined || call.maximum === true)) throw new InterestOutOfScope("odsetki za zwłokę nie mają stopy umownej");
  const due = text("dueDate");
  if (due && !valid(due)) throw new InterestOutOfScope("daty w zapisie RRRR-MM-DD");
  const start = due ? firstDayOfDelay(due) : { from: text("from") };
  const input: InterestInput = {
    principal: Number(call.principal), from: start.from, to: text("to"), kind,
    payments: Array.isArray(call.payments) ? (call.payments as Array<Record<string, unknown>>).map((item) => ({ date: String(item?.date ?? ""), amount: Number(item?.amount) })) : [],
    paymentsTo: text("paymentsTo") === "PRINCIPAL" ? "PRINCIPAL" : "INTEREST_FIRST",
    ...(typeof call.contractRate === "number" ? { contractRate: call.contractRate } : {}),
    ...(Array.isArray(call.contractRates) && call.contractRates.length ? { contractRates: (call.contractRates as Array<Record<string, unknown>>).map((item) => ({ from: String(item?.from ?? ""), rate: Number(item?.rate) })) } : {}),
    ...(call.maximum === true ? { maximum: true } : {}),
    ...(call.yearDays === 360 ? { yearDays: 360 as const } : {}),
    ...(kind === "TAX" && (call.taxShare === 50 || call.taxShare === 150) ? { taxShare: call.taxShare } : {}),
    ...(text("contractDate") ? { contractDate: text("contractDate") } : {}),
    ...(call.medicalEntity === true ? { medicalEntity: true } : {})
  };
  const { changes, source, until } = await referenceRates(fetcher);
  const result = countInterest(input, changes);
  const other = input.payments!.length && !arrears(kind) ? countInterest({ ...input, paymentsTo: input.paymentsTo === "PRINCIPAL" ? "INTEREST_FIRST" : "PRINCIPAL" }, changes) : null;
  const notes = [
    ...(start.moved ? [`Termin zapłaty ${due} wypadał w dzień wolny: upłynął ${start.moved} (art. 115 KC).`] : []),
    ...(kind === "COMMERCIAL" && !input.contractDate && !input.medicalEntity ? ["Przyjęto umowę zawartą od 1.01.2020; przy wcześniejszej podaj contractDate (niższa stopa)."] : []),
    ...(input.to > until ? [`Stopa NBP znana na ${until}; za późniejsze dni przyjęto ostatnią.`] : []),
    ...(input.to > today ? ["Dzień końcowy jest w przyszłości: to prognoza przy obecnej stopie."] : []),
    ...(kind === "TAX" ? ["Odsetki zaokrąglono do pełnych złotych (art. 63 § 1 Ordynacji podatkowej); sprawdź przerwy w naliczaniu (art. 54)."] : []),
    ...(kind === "ZUS" ? ["Odsetki zaokrąglono do pełnych złotych; nie nalicza się ich, gdy nie przekraczałyby 1% minimalnego wynagrodzenia (art. 23 ust. 1a u.s.u.s.)."] : []),
    ...(input.payments!.length && arrears(kind) ? ["Wpłaty zaliczono proporcjonalnie na należność i odsetki (art. 55 § 2 Ordynacji podatkowej)."] : []),
    ...(input.payments!.length && !arrears(kind) ? [`Wpłaty zaliczono ${input.paymentsTo === "PRINCIPAL" ? "na należność główną" : "najpierw na odsetki (art. 451 § 1 KC)"}; napisz to w piśmie.`] : [])
  ];
  return {
    input, result,
    content: {
      status: "COUNTED", kind, ...result, paymentsTo: input.payments!.length ? (arrears(kind) ? "PROPORTIONAL" : input.paymentsTo) : undefined,
      ...(other ? { otherCrediting: { interest: other.interest, unpaidInterest: other.unpaidInterest, principalLeft: other.principalLeft, total: other.total } } : {}),
      method: `należność × stopa × dni / ${input.yearDays ?? 365}, każdy okres osobno, do grosza; oba dni skrajne włącznie; bez odsetek od odsetek (art. 482 § 1 KC)`, ratesFrom: `${source}, stan na ${until}`, ...(notes.length ? { notes } : {})
    }
  };
}
