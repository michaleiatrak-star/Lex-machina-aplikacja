import { evidenceHasAmount } from "./amount-references.js";
import type { NormalizedToolSchema } from "./providers/types.js";

// Percentages of a sum counted by the application: contributions (ZUS, health), sick pay and benefits, taxes, a share of
// a claim. The application does the arithmetic and the rounding; the percentage itself must stand in a provision read in
// this turn or in the case, or the result says so and is not a sourced figure (live demand 2026-12-30).

export const PERCENT_TOOL_NAME = "count_percentages";
export type PercentItem = { label: string; base?: number; baseOf?: string; minus?: string[]; percent: number; cap?: number; over?: number; max?: number; days?: number; daysOf?: number; provision?: string };
export type PercentRow = { label: string; base: string; percent: string; days?: string; amount: string; provision?: string };
export type PercentResult = { rows: PercentRow[]; sum: string; baseLessSum?: string };

export const PERCENT_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: PERCENT_TOOL_NAME,
    description:
      "Count percentages of sums: ZUS and health contributions, sick pay, benefits, pension, tax, shares of a claim, the part above a limit (kwota graniczna, tax bracket) and a reduction of a benefit. Use it instead of counting yourself (interest: count_statutory_interest). " +
      "The percentages and limits must come from the provision or announcement you verified this turn (first verify_legal_reference) or from the user's documents, never from memory. Copy the sums as returned.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["items"],
      properties: {
        items: {
          type: "array", minItems: 1, maxItems: 40,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["label", "percent"],
            properties: {
              label: { type: "string", description: "What it is, e.g. „emerytalna – ubezpieczony”." },
              base: { type: "number", description: "The sum the percentage is of, in zł." },
              baseOf: { type: "string", description: "Instead of base: the label of an earlier item whose result is the base." },
              minus: { type: "array", maxItems: 20, items: { type: "string" }, description: "Labels of earlier items taken off the base first (health contribution: base less the social ones)." },
              percent: { type: "number" },
              cap: { type: "number", description: "Upper limit of the base (e.g. the yearly limit left), if any." },
              over: { type: "number", description: "Only the part of the base above this limit counts (0 when it is not exceeded); with percent 100 it is the excess itself." },
              max: { type: "number", description: "Upper limit of the result (e.g. the largest reduction of a pension)." },
              days: { type: "number", description: "Days due, for a sum paid by day: base / daysOf × days." },
              daysOf: { type: "number", description: "Days the base stands for (30 by default)." },
              provision: { type: "string", description: "Provision that sets the percentage, or „akta”." }
            }
          }
        },
        round: { type: "string", enum: ["GROSZ", "ZLOTY"], description: "ZLOTY only where the act says full złoty." }
      }
    }
  }
};

export class PercentInputError extends Error {}

const money = (cents: number): string => `${cents < 0 ? "-" : ""}${String(Math.floor(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+(?!\d))/gu, " ")},${String(Math.abs(cents) % 100).padStart(2, "0")} zł`;
const percentText = (value: number): string => `${String(Math.round(value * 10_000) / 10_000).replace(".", ",")}%`;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
/** a × b / c in whole numbers, half up. */
const ratio = (a: bigint, b: bigint, c: bigint): number => Number((a * b * 2n + c) / (2n * c));

export function countPercentages(items: readonly PercentItem[], round: "GROSZ" | "ZLOTY" = "GROSZ"): PercentResult {
  if (!items.length) throw new PercentInputError("items: co najmniej jedna pozycja");
  const done = new Map<string, number>();
  const earlier = (label: string): number => {
    const found = done.get(label);
    if (found === undefined) throw new PercentInputError(`brak wcześniejszej pozycji „${label}”`);
    return found;
  };
  let bases = new Set<number>();
  const rows = items.map((item): PercentRow => {
    if (!item.label || done.has(item.label)) throw new PercentInputError("każda pozycja potrzebuje własnej nazwy");
    if (!(typeof item.percent === "number" && item.percent >= 0 && item.percent <= 1000)) throw new PercentInputError(`procent pozycji „${item.label}”`);
    if (item.baseOf === undefined && !positive(item.base)) throw new PercentInputError(`podstawa pozycji „${item.label}”`);
    let base = item.baseOf === undefined ? Math.round(item.base! * 100) : earlier(item.baseOf);
    if (item.baseOf === undefined) bases.add(base); else bases = new Set([-1, -2]);
    if (positive(item.cap)) base = Math.min(base, Math.round(item.cap * 100));
    for (const label of item.minus ?? []) base -= earlier(label);
    if (positive(item.over)) base = Math.max(0, base - Math.round(item.over * 100));
    if (base < 0) throw new PercentInputError(`potrącenia większe niż podstawa pozycji „${item.label}”`);
    const byDay = item.days !== undefined;
    const daysOf = item.daysOf ?? 30;
    if (byDay && !(Number.isInteger(item.days) && item.days! > 0 && Number.isInteger(daysOf) && daysOf > 0)) throw new PercentInputError(`dni pozycji „${item.label}”`);
    let amount: number;
    if (byDay) {
      // A daily sum is money of its own: rounded to the grosz, then times the days.
      amount = ratio(BigInt(base), BigInt(Math.round(item.percent * 10_000)), 1_000_000n * BigInt(daysOf)) * item.days!;
    } else amount = ratio(BigInt(base), BigInt(Math.round(item.percent * 10_000)), 1_000_000n);
    if (positive(item.max)) amount = Math.min(amount, Math.round(item.max * 100));
    if (round === "ZLOTY") amount = Math.floor((amount + 50) / 100) * 100;
    done.set(item.label, amount);
    return {
      label: item.label, base: money(base), percent: percentText(item.percent), ...(byDay ? { days: `${item.days} dni, dziennie ${money(amount / item.days!)}` } : {}),
      amount: money(amount), ...(item.provision ? { provision: item.provision } : {})
    };
  });
  const sum = [...done.values()].reduce((total, value) => total + value, 0);
  // What is left of one common base (gross pay less the contributions).
  const common = bases.size === 1 ? [...bases][0]! : null;
  return { rows, sum: money(sum), ...(common !== null && items.length > 1 && common >= sum ? { baseLessSum: money(common - sum) } : {}) };
}

/** The percentages and limits that neither a provision or announcement read in this turn nor the case states. */
export function unsourcedPercentages(items: readonly PercentItem[], evidence: readonly string[], facts: readonly string[]): string[] {
  const known = new Set(facts);
  const sourced = (key: string) => known.has(key) || evidence.some((source) => evidenceHasAmount(source, key));
  const limits = [...new Set(items.flatMap((item) => [item.cap, item.over, item.max]).filter(positive).map((value) => Math.round(value * 100)))]
    .filter((cents) => !sourced(cents % 100 ? `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z` : `${cents / 100}Z`)).map(money);
  return [...limits, ...[...new Set(items.map((item) => item.percent))].filter((value) => value !== 100).map(percentText).filter((text) => !sourced(`${text.slice(0, -1)}P`))];
}
