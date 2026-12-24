import { AsyncLocalStorage } from "node:async_hooks";
import type { NormalizedToolCall, NormalizedToolResult, ProviderStreamParams } from "./types.js";

/**
 * A lost connection to the model (network down, the provider's server overloaded, the computer
 * woken from sleep) is resumed by the application itself: the call is repeated after a pause until
 * the model answers, the user stops the turn or the longest wait passes (user, 2026-12-24). Before,
 * the turn ended with a red error and the whole step had to be sent again by hand.
 */
export type ConnectionWait = {
  // Consecutive lost connections so far.
  attempt: number;
  // When the call is repeated (ms since epoch).
  retryAt: number;
};

/** The turn's listener: a wait for the connection, null when the model answers again. */
export const connectionListener = new AsyncLocalStorage<(wait: ConnectionWait | null) => void>();

export const RECONNECT_PAUSES_MS = [5_000, 15_000, 30_000, 60_000] as const;
// From the first lost connection without a finished tool in between.
export const RECONNECT_LIMIT_MS = 30 * 60_000;

// Failures the user or the administrator resolves, or that a repeated call meets again.
const NOT_CONNECTION =
  /ACCOUNT_SESSION_(?:AUTH_EXPIRED|NOT_SUBSCRIPTION_AUTH|CAPACITY|PLAN_UNSUPPORTED|MODEL_UNSUPPORTED|PROMPT_REJECTED|CLI_INCOMPATIBLE|CLI_SPAWN_FAILED|SANDBOX_MISSING|EMPTY_RESPONSE|ABORTED|COMMAND_TIMEOUT|MAX_TOOL_ITERATIONS)|LOCAL_MODEL_|\b(?:400|401|403|404|413|422|429)\b|rate.?limit|usage limit|quota|certificate|self.signed/iu;

const CONNECTION =
  /\b(?:ECONNRESET|ECONNABORTED|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_\w+)\b|ACCOUNT_SESSION_CLI_STALLED|connection (?:error|closed|lost|reset|refused|timed out|interrupted)|unable to connect|could not connect|failed to connect|network (?:error|connection|is unreachable)|socket (?:hang up|closed|connection was closed)|fetch failed|stream (?:disconnected|closed|ended) (?:before|unexpectedly)|premature close|other side closed|request timed out|overloaded|internal server error|bad gateway|service unavailable|gateway time-?out|(?:api error|status(?: code)?|http)[^0-9]{0,8}(?:500|502|503|504|520|522|524|529)\b/iu;

/** The error's own texts and codes with those of its causes (undici: "fetch failed", cause ECONNRESET). */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (typeof current !== "object") {
      parts.push(String(current));
      break;
    }
    const item = current as { message?: unknown; code?: unknown; statusCode?: unknown; cause?: unknown; lastError?: unknown };
    if (typeof item.message === "string") parts.push(item.message);
    if (typeof item.code === "string") parts.push(item.code);
    if (typeof item.statusCode === "number") parts.push(`status ${item.statusCode}`);
    current = item.cause ?? item.lastError;
  }
  return parts.join(" ");
}

export function isConnectionLoss(error: unknown): boolean {
  if (error instanceof Error && error.name === "AbortError") return false;
  const text = errorText(error);
  return CONNECTION.test(text) && !NOT_CONNECTION.test(text);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The tools of one call across its repetitions: work finished before the connection was lost
 * (a provision read, a ruling searched) is given to the repeated call at once. Each result is given
 * back once per repetition, so a tool the model really asks for twice runs twice, as before.
 */
export function resumableTools(run: NonNullable<ProviderStreamParams["runTools"]>): {
  run: NonNullable<ProviderStreamParams["runTools"]>;
  finished: () => number;
  restart: () => void;
} {
  const done = new Map<string, string[]>();
  let available = new Map<string, string[]>();
  let finished = 0;
  const key = (call: NormalizedToolCall) => `${call.name}:${canonical(call.input)}`;
  return {
    run: async (calls) => {
      const kept = new Map<string, NormalizedToolResult>();
      const open: NormalizedToolCall[] = [];
      for (const call of calls) {
        const content = available.get(key(call))?.shift();
        if (content === undefined) open.push(call);
        else kept.set(call.id, { tool_use_id: call.id, content });
      }
      for (const result of open.length ? await run(open) : []) {
        kept.set(result.tool_use_id, result);
        const call = open.find((item) => item.id === result.tool_use_id);
        if (!call) continue;
        done.set(key(call), [...(done.get(key(call)) ?? []), result.content]);
        finished += 1;
      }
      return calls.flatMap((call) => kept.get(call.id) ?? []);
    },
    finished: () => finished,
    restart: () => {
      available = new Map([...done].map(([name, results]) => [name, [...results]]));
    }
  };
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener("abort", end, { once: true });
  });
}

/** Repeats a model call whose connection was lost; any other failure goes to the caller unchanged. */
export async function withReconnect<T>(
  params: ProviderStreamParams,
  call: (params: ProviderStreamParams) => Promise<T>,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = pause,
  now: () => number = Date.now
): Promise<T> {
  const notify = connectionListener.getStore();
  const tools = params.runTools ? resumableTools(params.runTools) : null;
  // The first sign of work after a loss (text, a tool) takes the notice off the screen; waiting for
  // the whole answer kept "Trwa ponowne łączenie" on it for a minute (live, 2026-12-24).
  let lost = false;
  const alive = () => {
    if (!lost) return;
    lost = false;
    notify?.(null);
  };
  const callbacks = params.callbacks && notify
    ? (Object.fromEntries(
        Object.entries(params.callbacks).map(([name, callback]) => [
          name,
          typeof callback === "function" && name !== "onRestart"
            ? (...values: unknown[]) => {
                alive();
                return (callback as (...given: unknown[]) => unknown)(...values);
              }
            : callback
        ])
      ) as NonNullable<ProviderStreamParams["callbacks"]>)
    : params.callbacks;
  const attempted: ProviderStreamParams = {
    ...params,
    ...(callbacks ? { callbacks } : {}),
    ...(tools
      ? {
          runTools: (calls) => {
            alive();
            return tools.run(calls);
          }
        }
      : {})
  };
  let attempt = 0;
  let since = 0;
  let finished = 0;
  for (;;) {
    try {
      const result = await call(attempted);
      alive();
      return result;
    } catch (error) {
      if (params.abortSignal?.aborted || !isConnectionLoss(error)) {
        notify?.(null);
        throw error;
      }
      // The model worked on after the last loss: this is a new one, counted from the start.
      if (tools && tools.finished() > finished) {
        finished = tools.finished();
        attempt = 0;
      }
      if (!attempt) since = now();
      const ms = RECONNECT_PAUSES_MS[Math.min(attempt, RECONNECT_PAUSES_MS.length - 1)]!;
      if (now() - since + ms > RECONNECT_LIMIT_MS) {
        notify?.(null);
        throw error;
      }
      attempt += 1;
      process.stderr.write(`MODEL_RECONNECT:attempt=${attempt};wait=${ms};finishedTools=${finished}\n`);
      lost = true;
      notify?.({ attempt, retryAt: now() + ms });
      await wait(ms, params.abortSignal);
      if (params.abortSignal?.aborted) {
        notify?.(null);
        throw error;
      }
      tools?.restart();
      // The unfinished text of the lost call leaves the live preview.
      params.callbacks?.onRestart?.();
    }
  }
}
