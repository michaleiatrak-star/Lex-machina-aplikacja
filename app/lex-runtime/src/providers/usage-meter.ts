import { AsyncLocalStorage } from "node:async_hooks";

/** Tokens of all model calls made within one metered turn. */
export type ModelUsage = {
  inputTokens: number;
  outputTokens: number;
  // Of inputTokens: read from the provider's prompt cache / written to it.
  cacheReadTokens: number;
  cacheWriteTokens: number;
  modelCalls: number;
  // Calls whose adapter does not report tokens (account CLI clients).
  unmeteredCalls: number;
};

// One record per call (measurement for optimization): where it was made, how long it took,
// how big the prompt was and what it cost. Kept beside the turn's totals.
const callRecords = new WeakMap<ModelUsage, ModelCallRecord[]>();

export function modelCallRecords(usage: ModelUsage): readonly ModelCallRecord[] {
  return callRecords.get(usage) ?? [];
}

export type ModelCallRecord = {
  // The first frame outside providers/ (file:line of the caller).
  site: string;
  model: string;
  ms: number;
  systemChars: number;
  messageChars: number;
  tools: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  failed?: boolean;
  /** The failure's code alone (ENOSPC, ACCOUNT_SESSION_CAPACITY): its text may quote the case. */
  reason?: string;
};

/** file:line of the first stack frame outside the provider layer. */
export function callSite(stack: string | undefined): string {
  for (const line of (stack ?? "").split("\n").slice(1)) {
    const match = /\(?([^()\s]+\.(?:ts|js)):(\d+):\d+\)?\s*$/u.exec(line.trim());
    if (!match) continue;
    const file = match[1]!.replace(/^file:\/\//u, "");
    if (/[\\/]providers[\\/]/u.test(file) || /node_modules|node:/u.test(file)) continue;
    return `${file.split(/[\\/]/u).pop()}:${match[2]}`;
  }
  return "unknown";
}

export function recordModelCall(record: ModelCallRecord): void {
  const usage = scope.getStore();
  if (!usage) return;
  const records = callRecords.get(usage) ?? [];
  records.push(record);
  callRecords.set(usage, records);
  if (process.env.LEX_MODEL_CALL_LOG === "1") {
    process.stderr.write(`MODEL_CALL:${JSON.stringify(record)}\n`);
  }
}

const scope = new AsyncLocalStorage<ModelUsage>();

/** `onFailure`: the tokens a failed or stopped work had used; they cost as much as those of an answer. */
export async function meterUsage<T>(work: () => Promise<T>, onFailure?: (usage: ModelUsage) => void): Promise<{ result: T; usage: ModelUsage }> {
  const usage: ModelUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, modelCalls: 0, unmeteredCalls: 0 };
  try {
    return { result: await scope.run(usage, work), usage };
  } catch (error) {
    onFailure?.(usage);
    throw error;
  }
}

export function reportUsage(
  tokens: { inputTokens?: number | undefined; outputTokens?: number | undefined; cacheReadTokens?: number | undefined; cacheWriteTokens?: number | undefined } | null
): void {
  const usage = scope.getStore();
  if (!usage) return;
  usage.modelCalls += 1;
  if (!tokens || (tokens.inputTokens === undefined && tokens.outputTokens === undefined)) {
    usage.unmeteredCalls += 1;
    return;
  }
  usage.inputTokens += tokens.inputTokens ?? 0;
  usage.outputTokens += tokens.outputTokens ?? 0;
  usage.cacheReadTokens += tokens.cacheReadTokens ?? 0;
  usage.cacheWriteTokens += tokens.cacheWriteTokens ?? 0;
}
