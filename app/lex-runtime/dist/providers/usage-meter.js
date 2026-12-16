import { AsyncLocalStorage } from "node:async_hooks";
// One record per call (measurement for optimization): where it was made, how long it took,
// how big the prompt was and what it cost. Kept beside the turn's totals.
const callRecords = new WeakMap();
export function modelCallRecords(usage) {
    return callRecords.get(usage) ?? [];
}
/** file:line of the first stack frame outside the provider layer. */
export function callSite(stack) {
    for (const line of (stack ?? "").split("\n").slice(1)) {
        const match = /\(?([^()\s]+\.(?:ts|js)):(\d+):\d+\)?\s*$/u.exec(line.trim());
        if (!match)
            continue;
        const file = match[1].replace(/^file:\/\//u, "");
        if (/[\\/]providers[\\/]/u.test(file) || /node_modules|node:/u.test(file))
            continue;
        return `${file.split(/[\\/]/u).pop()}:${match[2]}`;
    }
    return "unknown";
}
export function recordModelCall(record) {
    const usage = scope.getStore();
    if (!usage)
        return;
    const records = callRecords.get(usage) ?? [];
    records.push(record);
    callRecords.set(usage, records);
    if (process.env.LEX_MODEL_CALL_LOG === "1") {
        process.stderr.write(`MODEL_CALL:${JSON.stringify(record)}\n`);
    }
}
const scope = new AsyncLocalStorage();
export async function meterUsage(work) {
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, modelCalls: 0, unmeteredCalls: 0 };
    const result = await scope.run(usage, work);
    return { result, usage };
}
export function reportUsage(tokens) {
    const usage = scope.getStore();
    if (!usage)
        return;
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
