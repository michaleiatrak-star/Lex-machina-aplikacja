import { joinContinuation, joinRewrittenTail, rewriteTailPrompt, unfinishedTail } from "./continuation-seams.js";
import type { LanguageModel, LanguageModelUsage, ModelMessage, SystemModelMessage, ToolSet } from "ai";
import { compactToolResults } from "../tool-result-compact.js";
import { AI_SDK_MODEL_FACTORIES } from "./ai-sdk-factories.js";
import {
  MissingProviderCredentialError,
  type ProviderCredentialResolver
} from "./credentials.js";
import { ProviderRegistry } from "./gateway.js";
import type {
  NormalizedToolCall,
  NormalizedToolResult,
  ProviderAdapter,
  ProviderCapabilities,
  ProviderId,
  ProviderStreamParams,
  ProviderStreamResult
} from "./types.js";
import type { LocalModelRuntime } from "../local-model-runtime.js";
import {
  AccountSessionManager,
  isAccountSessionModel,
  streamAccountSession
} from "./account-session.js";

const MAX_OUTPUT_TOKENS = 16_384;
// An answer cut at MAX_OUTPUT_TOKENS is continued at most this many times.
const MAX_LENGTH_CONTINUATIONS = 3;
export const LENGTH_CONTINUATION_PROMPT =
  "Twoja poprzednia odpowiedź została ucięta na limicie długości. Kontynuuj dokładnie od miejsca przerwania: bez powtarzania, bez wstępu i bez podsumowania tego, co już napisałeś.";
export const TOOL_LIMIT_FINAL_PROMPT =
  "Limit wywołań narzędzi w tej odpowiedzi został wyczerpany. Odpowiedz teraz na pytanie na podstawie wyników narzędzi, które już masz, bez kolejnych wywołań. Czego nie zweryfikowałeś, oznacz jako niezweryfikowane.";
export const LENGTH_TRUNCATED_NOTE =
  "\n\n[ODPOWIEDŹ UCIĘTA: model osiągnął limit długości odpowiedzi także po kontynuacji. Poproś o dalszą część albo zawęź pytanie.]";
const LOCAL_DEFAULT_OUTPUT_TOKENS =
  4_096;
const LOCAL_CONTEXT_SAFETY_TOKENS =
  1_024;
// llama-server samples at 0.8 unless told otherwise; 11-12B instruct models
// (Mistral NeMo recommends 0.3) then drift off the instruction or out of
// Polish. Short commands are answered deterministically.
const LOCAL_TEMPERATURE = 0.3;
const LOCAL_TRIVIAL_TEMPERATURE = 0;
// A local model on CPU may read a legal prompt for several minutes before
// the first token; the UI shows a live draft meanwhile. Both limits stay below
// the 1200 s desktop proxy limit for session execution.
const LOCAL_HTTP_RESPONSE_TIMEOUT_MS =
  900_000;
const LOCAL_FIRST_CONTENT_TIMEOUT_MS =
  900_000;
const LOCAL_STREAM_IDLE_TIMEOUT_MS =
  120_000;
const LOCAL_JSON_BODY_TIMEOUT_MS =
  300_000;

const LOCAL_TOOL_SENTINEL =
  "LEX_TOOL_CALLS_JSON:";

const THINK_OPEN = /^\s*<(think|thinking|reasoning)>/i;

/**
 * Removes model reasoning a local chat template left in the content: whole
 * <think>...</think> blocks, and everything before a closing tag whose
 * opening tag the template emitted in the prompt.
 */
export function stripLocalReasoning(text: string): string {
  let result = text.replace(
    /<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi,
    ""
  );
  const close = /<\/(?:think|thinking|reasoning)>/i.exec(result);
  if (close) {
    result = result.slice(close.index + close[0].length);
  }
  // An unclosed block at the end (output cut by the token limit).
  result = result.replace(/<(think|thinking|reasoning)>[\s\S]*$/i, "");
  return dropLeadingEnglishReasoning(result.trim());
}

const ENGLISH_WORDS =
  /\b(?:the|and|that|this|is|are|was|were|i'm|let's|let|me|need|should|user|user's|asking|okay|so|first|then|about|from|with|which|it|if|but|be|could|might|can|there|they|these|those|what|would|seems|maybe|wait|also|into|than|not|doesn't|isn't|don't|got|of|in|on|for|an|has|have|such|under|its|their|each|will|any|all|here|no)\b/gi;
// Function words of Polish: a Polish sentence of five words or more practically always has one.
const POLISH_WORDS =
  /(?<![\p{L}])(?:w|z|ze|na|się|nie|jest|do|że|oraz|lub|dla|przez|od|po|czy|jak|ale|są|być|może|ten|ta|który|która|które|tym|tego|jego|jej|ich|przy|bez|tak|już|także|gdy|jeśli|jeżeli)(?![\p{L}])/giu;
const POLISH_LETTERS = /[ąćęłńóśźż]/i;

function words(text: string): string[] {
  return text.split(/\s+/).filter((word) => /\p{L}/u.test(word));
}

/**
 * A line of reasoning in English. Bielik leaked it with Polish terms inside ("the
 * porozumienie o rozwiązaniu umowy o pracę", "5,000 zł"), so a Polish letter alone does
 * not make a line Polish: Polish function words and the share of words with Polish
 * letters decide (user report 2026-11-06).
 */
function looksEnglish(line: string): boolean {
  const all = words(line);
  if (all.length < 5) return false;
  const english = (line.match(ENGLISH_WORDS) ?? []).length / all.length;
  const polish = (line.match(POLISH_WORDS) ?? []).length / all.length;
  const diacritics = all.filter((word) => POLISH_LETTERS.test(word)).length / all.length;
  return english >= 0.1 && polish < 0.08 && diacritics < 0.25;
}

// What a model writes between its reasoning and the answer ("Odpowiedź na pytanie użytkownika:").
const ANSWER_LABEL = /^\s*(?:\*\*)?(?:odpowied[źz]\s+(?:na\s+pytanie\s+u[żz]ytkownika|dla\s+u[żz]ytkownika)|answer)\s*:?\s*(?:\*\*)?\s*:?\s*/iu;

/**
 * Untagged reasoning: leading English lines before a Polish answer (a Polish answer never
 * starts that way; nothing is removed when the whole text is English). Blank lines inside
 * the English run go with it.
 */
export function dropLeadingEnglishReasoning(text: string): string {
  const lines = text.split("\n");
  let index = 0;
  let english = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (looksEnglish(line)) english += 1;
    else if (line.trim()) break;
    index += 1;
  }
  if (english === 0) return text;
  const rest = lines.slice(index).join("\n").replace(ANSWER_LABEL, "").trim();
  return POLISH_LETTERS.test(rest) ? rest : text;
}

/**
 * Forwards local streaming text as a live draft, but never the text tool
 * protocol: output that starts with the tool sentinel stays hidden.
 */
export function localDraftForwarder(
  onContentDelta?: (text: string) => void
): {
  push: (text: string) => void;
  finish: (fullText: string) => void;
} {
  let pending = "";
  let decided:
    "TEXT" | "TOOL" | null = null;
  let forwarded = false;
  return {
    push: (text: string) => {
      if (!onContentDelta || decided === "TOOL") return;
      if (decided === "TEXT") {
        forwarded = true;
        onContentDelta(text);
        return;
      }
      pending += text;
      let head =
        pending.trimStart();
      if (!head) return;
      // Reasoning is not shown: wait for the end of a <think> block.
      if (THINK_OPEN.test(head) || "<think".startsWith(head.slice(0, 6).toLowerCase())) {
        const close = /<\/(?:think|thinking|reasoning)>/i.exec(head);
        if (!close) return;
        pending = head.slice(close.index + close[0].length);
        head = pending.trimStart();
        if (!head) return;
      }
      if (
        LOCAL_TOOL_SENTINEL.startsWith(head) ||
        head.startsWith(LOCAL_TOOL_SENTINEL)
      ) {
        if (head.startsWith(LOCAL_TOOL_SENTINEL)) {
          decided = "TOOL";
        }
        return;
      }
      // Untagged English reasoning (Bielik): held back line by line until the first complete
      // line of the Polish answer; the reasoning never reaches the live draft.
      const lines = head.split("\n");
      const complete = lines.slice(0, -1);
      const first = complete.findIndex((line) => line.trim() && !looksEnglish(line));
      if (first < 0 && head.length < 8_000) return;
      const start = first < 0 ? 0 : first;
      const shown = lines.slice(start).join("\n");
      decided = "TEXT";
      forwarded = true;
      onContentDelta(start > 0 ? shown.replace(ANSWER_LABEL, "") : shown);
      pending = "";
    },
    finish: (fullText: string) => {
      if (!onContentDelta) return;
      if (!forwarded) {
        onContentDelta(stripLocalReasoning(fullText));
      } else if (pending) {
        onContentDelta(pending);
      }
      pending = "";
    }
  };
}

function compactLocalSchema(
  value: unknown,
  depth = 0
): unknown {
  if (
    depth > 6 ||
    value === null ||
    typeof value !== "object"
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 64)
      .map(
        (item) =>
          compactLocalSchema(
            item,
            depth + 1
          )
      );
  }

  const source =
    value as
      Record<string, unknown>;
  const result:
    Record<string, unknown> = {};
  const keys = [
    "type",
    "required",
    "enum",
    "properties",
    "items",
    "additionalProperties"
  ];
  for (const key of keys) {
    if (
      source[key] !==
        undefined
    ) {
      result[key] =
        compactLocalSchema(
          source[key],
          depth + 1
        );
    }
  }
  if (
    typeof source.description ===
      "string" &&
    source.description.trim()
  ) {
    result.description =
      source.description
        .replace(
          /\s+/g,
          " "
        )
        .trim()
        .slice(0, 180);
  }
  return result;
}

export function compactLocalToolSchemas(
  tools:
    NonNullable<
      ProviderStreamParams[
        "tools"
      ]
    >
): Array<{
  name: string;
  description: string;
  parameters: unknown;
}> {
  return tools.map(
    (tool) => ({
      name:
        tool.function.name,
      description:
        tool.function
          .description
          .replace(
            /\s+/g,
            " "
          )
          .trim()
          .slice(0, 240),
      parameters:
        compactLocalSchema(
          tool.function
            .parameters
        )
    })
  );
}

export function classifyLocalInferenceFailure(
  detail: string
):
  | "LOCAL_MODEL_SERVER_UNREACHABLE"
  | "LOCAL_MODEL_REQUEST_REJECTED"
  | "LOCAL_MODEL_SERVER_ERROR"
  | "LOCAL_MODEL_CONTEXT_OVERFLOW"
  | "LOCAL_MODEL_RESOURCE_EXHAUSTED"
  | "LOCAL_MODEL_RESPONSE_TIMEOUT"
  | "LOCAL_MODEL_EMPTY_ANSWER"
  | "LOCAL_MODEL_INFERENCE_FAILED" {
  const lower =
    detail.toLowerCase();

  if (
    /context.{0,60}(exceed|overflow|too (large|long)|window)/i.test(
      detail
    ) ||
    /(exceed|overflow|too (large|long)).{0,60}context/i.test(
      detail
    ) ||
    /available context size|context size has been exceeded|too many tokens|prompt is too long|maximum context|n_prompt_tokens|\bn_ctx\b/i.test(
      detail
    )
  ) {
    return "LOCAL_MODEL_CONTEXT_OVERFLOW";
  }

  if (
    /out of memory|\boom\b|bad_alloc|failed to allocate|insufficient memory|device memory/i.test(
      detail
    )
  ) {
    return "LOCAL_MODEL_RESOURCE_EXHAUSTED";
  }

  if (
    /local_model_(?:http_response|sse_first_content|sse_idle|json_body)_timeout|headers timeout|body timeout/i.test(
      lower
    )
  ) {
    return "LOCAL_MODEL_RESPONSE_TIMEOUT";
  }

  if (
    /econnrefused|und_err_connect|und_err_socket|terminated|connection refused|fetch failed|socket hang up|socket closed|network error|failed to connect/i.test(
      lower
    )
  ) {
    return "LOCAL_MODEL_SERVER_UNREACHABLE";
  }

  const statusMatch =
    detail.match(
      /(?:http(?: status)?|status(?: code)?)[^0-9]{0,8}([45]\d\d)/i
    ) ??
    detail.match(
      /\b([45]\d\d)\s+(?:bad request|unauthorized|forbidden|not found|request|internal|server|service|gateway)/i
    );
  if (statusMatch) {
    const status =
      Number(
        statusMatch[1]
      );
    if (
      status >= 400 &&
      status < 500
    ) {
      return "LOCAL_MODEL_REQUEST_REJECTED";
    }
    if (
      status >= 500 &&
      status < 600
    ) {
      return "LOCAL_MODEL_SERVER_ERROR";
    }
  }

  // The server finished without text, or the text was only model reasoning
  // that Lex removes. Not a llama.cpp failure: the model said nothing usable.
  if (
    /local_model_http_empty_response|local_model_empty_answer|empty (?:deterministic-workflow )?(?:result|answer)/i.test(
      lower
    )
  ) {
    return "LOCAL_MODEL_EMPTY_ANSWER";
  }

  // A reply llama-server sent but Lex could not read (broken stream frame,
  // error frame, invalid JSON body).
  if (
    /local_model_http_(?:invalid_sse_json|invalid_json|stream_error)|local_model_sse_read_failed/i.test(
      lower
    )
  ) {
    return "LOCAL_MODEL_SERVER_ERROR";
  }

  return "LOCAL_MODEL_INFERENCE_FAILED";
}

export function parseLocalToolCalls(
  text: string
): NormalizedToolCall[] | null {
  let normalized =
    text.trim();
  if (
    normalized.startsWith("~~~") &&
    normalized.endsWith("~~~")
  ) {
    normalized = normalized
      .replace(/^~~~(?:json)?\s*/i, "")
      .replace(/\s*~~~$/, "")
      .trim();
  }
  if (
    normalized.startsWith("```") &&
    normalized.endsWith("```")
  ) {
    normalized = normalized
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  if (
    !normalized.startsWith(
      LOCAL_TOOL_SENTINEL
    )
  ) {
    return null;
  }

  let parsed: {
    calls?: unknown;
  };
  try {
    parsed =
      JSON.parse(
        normalized
          .slice(
            LOCAL_TOOL_SENTINEL.length
          )
          .trim()
      ) as {
        calls?: unknown;
      };
  } catch {
    throw new Error(
      "LOCAL_MODEL_TOOL_PROTOCOL_INVALID"
    );
  }
  if (
    !Array.isArray(
      parsed.calls
    )
  ) {
    throw new Error(
      "LOCAL_MODEL_TOOL_PROTOCOL_INVALID"
    );
  }

  return parsed.calls.map(
    (item, index) => {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item)
      ) {
        throw new Error(
          "LOCAL_MODEL_TOOL_PROTOCOL_INVALID"
        );
      }
      const record =
        item as
          Record<string, unknown>;
      const name =
        typeof record.name ===
          "string"
          ? record.name
          : "";
      const id =
        typeof record.id ===
          "string" &&
        record.id
          ? record.id
          : `local_tool_${index + 1}`;
      const input =
        record.input &&
        typeof record.input ===
          "object" &&
        !Array.isArray(
          record.input
        )
          ? record.input as
              Record<
                string,
                unknown
              >
          : {};
      if (!name) {
        throw new Error(
          "LOCAL_MODEL_TOOL_PROTOCOL_INVALID"
        );
      }
      return {
        id,
        name,
        input
      };
    }
  );
}

export function buildLocalToolSystemPrompt(
  params: ProviderStreamParams,
  toolTranscript: string[]
): string {
  const toolSchemas =
    params.tools?.length
      ? JSON.stringify(
          compactLocalToolSchemas(
            params.tools
          )
        )
      : "[]";

  const protocol =
    params.tools?.length
      ? [
          "LEX MACHINA LOCAL TOOL PROTOCOL:",
          "Tool execution belongs exclusively to Lex Machina runtime.",
          "Never invent a tool result and never claim that a tool ran unless its result appears in LEX_RUNTIME_TOOL_TRANSCRIPT.",
          "When a runtime tool is required, output ONLY one line beginning with:",
          `${LOCAL_TOOL_SENTINEL}{"calls":[{"id":"call_1","name":"tool_name","input":{}}]}`,
          "Use only names listed in LEX_RUNTIME_TOOLS.",
          "After tool results are supplied, continue the task. When no more tools are required, return the final answer normally.",
          `LEX_RUNTIME_TOOLS=${toolSchemas}`
        ]
      : [
          "LEX MACHINA LOCAL TOOL PROTOCOL:",
          "No runtime tools are available for this turn."
        ];

  return [
    params.systemPrompt,
    "",
    ...protocol,
    ...(toolTranscript.length
      ? [
          "",
          "LEX_RUNTIME_TOOL_TRANSCRIPT:",
          toolTranscript.join(
            "\n\n"
          )
        ]
      : [])
  ].join("\n");
}

export type LocalToolTranscriptEntry = {
  id: string;
  name: string;
  input: Record<string, unknown>;
  content: string;
};

// Odpowiedź modelu lokalnego musi się zmieścić obok promptu: tyle tokenów zostaje
// zarezerwowane, zanim zapis wyników narzędzi dostanie resztę okna.
const LOCAL_TRANSCRIPT_OUTPUT_RESERVE_TOKENS = 2_048;

function transcriptEntry(entry: LocalToolTranscriptEntry, content: string): string {
  return [
    `TOOL_CALL ${entry.id} ${entry.name}`,
    JSON.stringify(entry.input),
    `TOOL_RESULT ${entry.id}`,
    content
  ].join("\n");
}

/**
 * Wyniki narzędzi modelu lokalnego jako kolejne porcje w oknie kontekstu (np. 32k):
 * najnowszy wynik zostaje, a gdy nie mieści się w budżecie, jest obcinany z informacją,
 * od którego znaku czytać dalej (read_legal_resource ma offset). Starsze wyniki, już
 * wykorzystane przez model, zastępuje jedna linia - można je odczytać ponownie.
 */
export function fitLocalToolTranscript(
  entries: readonly LocalToolTranscriptEntry[],
  budgetChars: number
): string[] {
  const fitted: string[] = [];
  let used = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    const whole = transcriptEntry(entry, entry.content);
    const newest = index === entries.length - 1;
    if (used + whole.length + 2 <= budgetChars) {
      fitted.unshift(whole);
      used += whole.length + 2;
      continue;
    }
    if (newest) {
      const offset =
        typeof entry.input.offset === "number" && Number.isInteger(entry.input.offset)
          ? entry.input.offset
          : 0;
      const room = Math.max(0, budgetChars - used - transcriptEntry(entry, "").length - 400);
      const shown = entry.content.slice(0, room);
      const next = offset + shown.length;
      const partial = transcriptEntry(
        entry,
        shown +
          `\n[LEX_RUNTIME: wynik obcięty do okna modelu lokalnego - pokazano ${shown.length} z ${entry.content.length} znaków. ` +
          `Jeśli potrzebujesz dalszej części, wywołaj ponownie ${entry.name} z tymi samymi argumentami i offset=${next}.]`
      );
      fitted.unshift(partial);
      used += partial.length + 2;
      continue;
    }
    const stub =
      `TOOL_CALL ${entry.id} ${entry.name} ${JSON.stringify(entry.input)}\n` +
      `TOOL_RESULT ${entry.id} [LEX_RUNTIME: wynik ${entry.content.length} znaków wykorzystany i usunięty z okna modelu lokalnego; wywołaj ponownie, jeśli jest potrzebny.]`;
    if (used + stub.length + 2 > budgetChars) break;
    fitted.unshift(stub);
    used += stub.length + 2;
  }
  return fitted;
}

export type LocalChatBudget = {
  contextTokens: number;
  promptChars: number;
  estimatedPromptTokens: number;
  maxOutputTokens: number;
};

export function localChatBudget(
  contextTokens: number,
  systemPrompt: string,
  messages: ProviderStreamParams["messages"],
  conservativeCharsPerToken = 2
): LocalChatBudget {
  const promptChars =
    systemPrompt.length +
    messages.reduce(
      (sum, message) =>
        sum +
        message.content.length,
      0
    );
  const charsPerToken =
    Number.isFinite(
      conservativeCharsPerToken
    ) &&
    conservativeCharsPerToken >= 1
      ? conservativeCharsPerToken
      : 2;
  // Reserve a small fixed margin for role/chat-template tokens that are not
  // represented directly by the raw character count.
  const estimatedPromptTokens =
    Math.ceil(
      promptChars /
        charsPerToken
    ) +
    512;
  const available =
    contextTokens -
    estimatedPromptTokens -
    LOCAL_CONTEXT_SAFETY_TOKENS;

  if (available < 64) {
    throw new Error(
      `LOCAL_MODEL_CONTEXT_OVERFLOW:context=${contextTokens}:estimated_prompt=${estimatedPromptTokens}:prompt_chars=${promptChars}`
    );
  }

  return {
    contextTokens,
    promptChars,
    estimatedPromptTokens,
    maxOutputTokens:
      Math.max(
        64,
        Math.min(
          MAX_OUTPUT_TOKENS,
          LOCAL_DEFAULT_OUTPUT_TOKENS,
          available
        )
      )
  };
}

export function buildLocalChatRequest(
  modelId: string,
  systemPrompt: string,
  messages: ProviderStreamParams["messages"],
  maxOutputTokens:
    number = LOCAL_DEFAULT_OUTPUT_TOKENS,
  stream = true,
  temperature = LOCAL_TEMPERATURE
): {
  model: string;
  messages: Array<{
    role: "system" | "user" | "assistant";
    content: string;
  }>;
  max_tokens: number;
  temperature: number;
  stream: boolean;
  cache_prompt: boolean;
  reasoning_format: "deepseek";
  chat_template_kwargs: { enable_thinking: boolean };
} {
  return {
    // Reasoning never belongs in a Lex answer: templates that support it
    // skip the thinking phase, and llama-server moves any reasoning into
    // reasoning_content, which Lex does not read.
    reasoning_format: "deepseek",
    chat_template_kwargs: { enable_thinking: false },
    // Reuse llama.cpp's KV cache for the unchanged prompt prefix (system
    // prompt + earlier turns) instead of re-reading it on every request.
    cache_prompt: true,
    model: modelId,
    messages: [
      {
        role: "system",
        content: systemPrompt
      },
      ...messages
    ],
    max_tokens:
      maxOutputTokens,
    temperature,
    stream
  };
}

export function isLocalSseTerminalLine(
  rawLine: string
): boolean {
  const line =
    rawLine.trim();
  if (
    !line.startsWith(
      "data:"
    )
  ) {
    return false;
  }
  const data =
    line.slice(5).trim();
  if (
    data === "[DONE]"
  ) {
    return true;
  }
  if (!data) {
    return false;
  }
  try {
    const payload =
      JSON.parse(data) as {
        choices?: Array<{
          finish_reason?: unknown;
        }>;
      };
    return payload.choices?.some(
      (choice) =>
        typeof choice
          .finish_reason ===
          "string" &&
        choice.finish_reason
          .trim().length > 0
    ) === true;
  } catch {
    return false;
  }
}

export function parseLocalSseErrorLine(
  rawLine: string
): string | null {
  const line =
    rawLine.trim();
  const prefix =
    line.startsWith(
      "error:"
    )
      ? "error:"
      : line.startsWith(
          "data:"
        )
        ? "data:"
        : null;
  if (!prefix) {
    return null;
  }
  const raw =
    line.slice(
      prefix.length
    ).trim();
  if (
    !raw ||
    raw === "[DONE]"
  ) {
    return null;
  }
  try {
    const payload =
      JSON.parse(raw) as {
        code?: unknown;
        message?: unknown;
        error?: {
          code?: unknown;
          message?: unknown;
        };
      };
    const error =
      payload.error ??
      (
        prefix ===
          "error:"
          ? payload
          : null
      );
    if (!error) {
      return null;
    }
    const message =
      typeof error.message ===
        "string"
        ? error.message
        : "llama.cpp stream error";
    const code =
      typeof error.code ===
        "number" ||
      typeof error.code ===
        "string"
        ? String(
            error.code
          )
        : "";
    return [
      code,
      message
    ].filter(Boolean)
      .join(":");
  } catch {
    return prefix ===
      "error:"
      ? raw.slice(
          0,
          1200
        )
      : null;
  }
}

export function parseLocalSseLine(
  rawLine: string
): string {
  const line =
    rawLine.trim();
  if (
    !line.startsWith(
      "data:"
    )
  ) {
    return "";
  }
  const data =
    line.slice(5).trim();
  if (
    !data ||
    data === "[DONE]"
  ) {
    return "";
  }

  let payload: {
    choices?: Array<{
      delta?: {
        content?: unknown;
      };
    }>;
    error?: {
      message?: unknown;
    };
  };
  try {
    payload =
      JSON.parse(data) as
        typeof payload;
  } catch {
    throw new Error(
      "LOCAL_MODEL_HTTP_INVALID_SSE_JSON"
    );
  }

  if (
    payload.error
  ) {
    throw new Error(
      `LOCAL_MODEL_HTTP_STREAM_ERROR:${
        typeof payload.error
          .message === "string"
          ? payload.error
              .message
          : "unknown"
      }`
    );
  }

  const content =
    payload.choices?.[0]
      ?.delta?.content;
  return typeof content ===
    "string"
    ? content
    : "";
}

function timeoutError(
  code: string
): Error {
  return new Error(code);
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  code: string,
  onTimeout?: () => void | Promise<void>
): Promise<T> {
  let timer:
    ReturnType<typeof setTimeout> |
    undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>(
        (_, reject) => {
          timer =
            setTimeout(
              () => {
                reject(
                  timeoutError(
                    code
                  )
                );
                try {
                  void onTimeout?.();
                } catch {
                  // Timeout remains authoritative even if cleanup fails.
                }
              },
              timeoutMs
            );
        }
      )
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function linkedAbortController(
  external?: AbortSignal
): {
  controller:
    AbortController;
  cleanup:
    () => void;
} {
  const controller =
    new AbortController();
  const onAbort = () =>
    controller.abort(
      external?.reason
    );
  if (external) {
    if (external.aborted) {
      onAbort();
    } else {
      external.addEventListener(
        "abort",
        onAbort,
        { once: true }
      );
    }
  }
  return {
    controller,
    cleanup: () =>
      external?.removeEventListener(
        "abort",
        onAbort
      )
  };
}

async function fetchLocalChatResponse(
  endpoint: string,
  body: ReturnType<
    typeof buildLocalChatRequest
  >,
  abortSignal?: AbortSignal
): Promise<Response> {
  const {
    controller,
    cleanup
  } =
    linkedAbortController(
      abortSignal
    );
  try {
    return await withTimeout(
      fetch(
        `${endpoint.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
            Accept:
              body.stream
                ? "text/event-stream"
                : "application/json"
          },
          body: JSON.stringify(
            body
          ),
          signal:
            controller.signal
        }
      ),
      LOCAL_HTTP_RESPONSE_TIMEOUT_MS,
      "LOCAL_MODEL_HTTP_RESPONSE_TIMEOUT",
      () =>
        controller.abort(
          "LOCAL_MODEL_HTTP_RESPONSE_TIMEOUT"
        )
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.message ===
        "LOCAL_MODEL_HTTP_RESPONSE_TIMEOUT"
    ) {
      throw error;
    }
    if (
      abortSignal?.aborted
    ) {
      throw error;
    }
    throw new Error(
      `LOCAL_MODEL_HTTP_NETWORK:${
        error instanceof Error
          ? error.message
          : String(error)
      }`
    );
  } finally {
    cleanup();
  }
}

async function localHttpFailure(
  response: Response
): Promise<never> {
  const detail =
    await response.text()
      .catch(() => "");
  throw new Error(
    `HTTP status ${response.status}: ${detail
      .replace(/[\r\n]+/g, " ")
      .slice(-1200)}`
  );
}

export async function readLocalSse(
  response: Response,
  timeouts?: {
    firstContentMs?: number;
    idleMs?: number;
  },
  onDelta?: (text: string) => void,
  // Long answers only: a short routing or JSON budget is cut on purpose.
  noteWhenCut = false
): Promise<string> {
  if (!response.body) {
    throw new Error(
      "LOCAL_MODEL_HTTP_EMPTY_BODY"
    );
  }

  const reader =
    response.body.getReader();
  const decoder =
    new TextDecoder();
  let buffer = "";
  let fullText = "";

  let terminalSeen =
    false;
  let lengthCut = false;
  const firstContentDeadline =
    Date.now() +
    Math.max(
      1,
      timeouts?.firstContentMs ??
        LOCAL_FIRST_CONTENT_TIMEOUT_MS
    );
  const idleTimeoutMs =
    Math.max(
      1,
      timeouts?.idleMs ??
        LOCAL_STREAM_IDLE_TIMEOUT_MS
    );

  const consumeLine = (
    rawLine: string
  ) => {
    const streamError =
      parseLocalSseErrorLine(
        rawLine
      );
    if (streamError) {
      throw new Error(
        `LOCAL_MODEL_HTTP_STREAM_ERROR:${streamError}`
      );
    }
    const piece =
      parseLocalSseLine(
        rawLine
      );
    fullText += piece;
    if (piece) {
      onDelta?.(piece);
    }
    if (
      isLocalSseTerminalLine(
        rawLine
      )
    ) {
      terminalSeen = true;
      // Cut at the output budget (llama-server "length"): said in the text, as for hosted models.
      if (/"finish_reason"\s*:\s*"length"/u.test(rawLine)) lengthCut = true;
    }
  };

  try {
    while (true) {
      const {
        done,
        value
      } =
        await withTimeout(
          reader.read(),
          fullText.trim()
            ? idleTimeoutMs
            : Math.max(
                1,
                firstContentDeadline -
                  Date.now()
              ),
          fullText.trim()
            ? "LOCAL_MODEL_SSE_IDLE_TIMEOUT"
            : "LOCAL_MODEL_SSE_FIRST_CONTENT_TIMEOUT",
          () =>
            reader.cancel()
        );
      buffer +=
        decoder.decode(
          value,
          {
            stream:
              !done
          }
        );

      let newline =
        buffer.indexOf("\n");
      while (
        newline >= 0
      ) {
        consumeLine(
          buffer.slice(
            0,
            newline
          )
        );
        buffer =
          buffer.slice(
            newline + 1
          );
        newline =
          buffer.indexOf("\n");
        if (
          terminalSeen
        ) {
          break;
        }
      }

      if (
        terminalSeen
      ) {
        try {
          await reader.cancel();
        } catch {
          // The server may already have closed the stream. The terminal
          // SSE frame is authoritative and the generated text is complete.
        }
        break;
      }

      if (done) {
        if (
          buffer.trim()
        ) {
          consumeLine(
            buffer
          );
        }
        break;
      }
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.name ===
        "AbortError"
    ) {
      throw error;
    }
    throw new Error(
      `LOCAL_MODEL_SSE_READ_FAILED:${
        error instanceof Error
          ? error.message
          : String(error)
      }`
    );
  }

  if (!fullText.trim()) {
    throw new Error(
      "LOCAL_MODEL_HTTP_EMPTY_RESPONSE"
    );
  }
  return lengthCut && noteWhenCut ? fullText + LENGTH_TRUNCATED_NOTE : fullText;
}

async function readLocalJson(
  response: Response
): Promise<string> {
  let payload: {
    choices?: Array<{
      message?: {
        content?: unknown;
      };
    }>;
    error?: {
      message?: unknown;
    };
  };
  try {
    const raw =
      await withTimeout(
        response.text(),
        LOCAL_JSON_BODY_TIMEOUT_MS,
        "LOCAL_MODEL_JSON_BODY_TIMEOUT",
        () =>
          response.body?.cancel()
      );
    payload =
      JSON.parse(raw) as
        typeof payload;
  } catch (error) {
    throw new Error(
      `LOCAL_MODEL_HTTP_INVALID_JSON:${
        error instanceof Error
          ? error.message
          : String(error)
      }`
    );
  }

  if (payload.error) {
    throw new Error(
      `LOCAL_MODEL_HTTP_RESPONSE_ERROR:${
        typeof payload.error
          .message === "string"
          ? payload.error
              .message
          : "unknown"
      }`
    );
  }

  const content =
    payload.choices?.[0]
      ?.message?.content;
  if (
    typeof content !==
      "string" ||
    !content.trim()
  ) {
    throw new Error(
      "LOCAL_MODEL_HTTP_EMPTY_RESPONSE"
    );
  }
  return content;
}

async function directLocalJsonCompletion(
  endpoint: string,
  modelId: string,
  systemPrompt: string,
  messages: ProviderStreamParams["messages"],
  maxOutputTokens: number,
  abortSignal?: AbortSignal
): Promise<ProviderStreamResult> {
  const response =
    await fetchLocalChatResponse(
      endpoint,
      buildLocalChatRequest(
        modelId,
        systemPrompt,
        messages,
        Math.max(
          16,
          Math.min(
            1_024,
            maxOutputTokens
          )
        ),
        false,
        LOCAL_TRIVIAL_TEMPERATURE
      ),
      abortSignal
    );
  if (!response.ok) {
    await localHttpFailure(
      response
    );
  }
  return {
    fullText:
      await readLocalJson(
        response
      )
  };
}

async function exactLocalInputTokens(
  endpoint: string,
  body: ReturnType<
    typeof buildLocalChatRequest
  >,
  abortSignal?: AbortSignal
): Promise<number | null> {
  const {
    controller,
    cleanup
  } =
    linkedAbortController(
      abortSignal
    );
  try {
    const response =
      await withTimeout(
        fetch(
          `${endpoint.replace(/\/$/, "")}/chat/completions/input_tokens`,
          {
            method:
              "POST",
            headers: {
              "Content-Type":
                "application/json",
              Accept:
                "application/json"
            },
            body:
              JSON.stringify({
                model:
                  body.model,
                messages:
                  body.messages
              }),
            signal:
              controller.signal
          }
        ),
        30_000,
        "LOCAL_MODEL_TOKEN_COUNT_TIMEOUT",
        () =>
          controller.abort(
            "LOCAL_MODEL_TOKEN_COUNT_TIMEOUT"
          )
      );
    if (
      response.status ===
        404
    ) {
      return null;
    }
    if (!response.ok) {
      const detail =
        await response
          .text()
          .catch(
            () => ""
          );
      throw new Error(
        `LOCAL_MODEL_TOKEN_COUNT_FAILED:HTTP_${response.status}:${detail
          .replace(/[\r\n]+/g, " ")
          .slice(-800)}`
      );
    }
    const payload =
      await response.json() as {
        input_tokens?:
          unknown;
      };
    return typeof payload
      .input_tokens ===
        "number" &&
      Number.isInteger(
        payload.input_tokens
      ) &&
      payload.input_tokens >=
        0
      ? payload.input_tokens
      : null;
  } catch (error) {
    if (
      abortSignal?.aborted
    ) {
      throw error;
    }

    // Exact token counting is a guardrail optimization, not a prerequisite
    // for inference. Some llama.cpp builds or chat templates can reject or
    // time out on the auxiliary input_tokens request even though the actual
    // chat completion endpoint is healthy. Fall back to the conservative
    // localChatBudget estimate and attempt the real generation.
    return null;
  } finally {
    cleanup();
  }
}

async function streamLocalChatCompletion(
  endpoint: string,
  modelId: string,
  systemPrompt: string,
  messages: ProviderStreamParams["messages"],
  contextTokens: number,
  conservativeCharsPerToken: number,
  abortSignal?: AbortSignal,
  onDelta?: (text: string) => void,
  maxOutputCap?: number
): Promise<ProviderStreamResult> {
  const estimated =
    localChatBudget(
      contextTokens,
      systemPrompt,
      messages,
      conservativeCharsPerToken
    );
  // Every generated token costs time on CPU: a caller that knows its answer
  // is short caps the output.
  const budget =
    maxOutputCap && maxOutputCap >= 64
      ? {
          ...estimated,
          maxOutputTokens: Math.min(
            estimated.maxOutputTokens,
            maxOutputCap
          )
        }
      : estimated;
  const countBody =
    buildLocalChatRequest(
      modelId,
      systemPrompt,
      messages,
      budget.maxOutputTokens,
      false
    );
  const exactPromptTokens =
    await exactLocalInputTokens(
      endpoint,
      countBody,
      abortSignal
    );
  const exactAvailable =
    exactPromptTokens ===
      null
      ? null
      : contextTokens -
        exactPromptTokens -
        LOCAL_CONTEXT_SAFETY_TOKENS;
  if (
    exactAvailable !== null &&
    exactAvailable < 64
  ) {
    throw new Error(
      `LOCAL_MODEL_CONTEXT_OVERFLOW:context=${contextTokens}:exact_prompt=${exactPromptTokens}:prompt_chars=${budget.promptChars}`
    );
  }
  const maxOutputTokens =
    exactAvailable === null
      ? budget.maxOutputTokens
      : Math.max(
          64,
          Math.min(
            budget.maxOutputTokens,
            exactAvailable
          )
        );
  const streamingBody =
    buildLocalChatRequest(
      modelId,
      systemPrompt,
      messages,
      maxOutputTokens,
      true
    );
  const response =
    await fetchLocalChatResponse(
      endpoint,
      streamingBody,
      abortSignal
    );
  if (!response.ok) {
    await localHttpFailure(
      response
    );
  }

  try {
    return {
      fullText:
        await readLocalSse(
          response,
          undefined,
          onDelta,
          maxOutputTokens >= 1_024
        )
    };
  } catch (streamError) {
    if (
      streamError instanceof
        Error &&
      streamError.name ===
        "AbortError"
    ) {
      throw streamError;
    }

    const streamDetail =
      streamError instanceof Error
        ? streamError.message
        : String(streamError);
    if (
      /LOCAL_MODEL_SSE_(?:FIRST_CONTENT|IDLE)_TIMEOUT/.test(
        streamDetail
      )
    ) {
      // A timeout on CPU may mean the model is still evaluating a large
      // prompt. Starting a second full generation would compete for the same
      // RAM/CPU and make recovery less likely, so surface the timeout directly.
      throw streamError;
    }

    // llama.cpp can successfully serve the same request in JSON mode even
    // when a platform-specific SSE/undici stream is interrupted. Local
    // inference has no external side effect, so one controlled retry is safe.
    const fallback =
      await fetchLocalChatResponse(
        endpoint,
        buildLocalChatRequest(
          modelId,
          systemPrompt,
          messages,
          maxOutputTokens,
          false
        ),
        abortSignal
      );
    if (!fallback.ok) {
      await localHttpFailure(
        fallback
      );
    }

    try {
      return {
        fullText:
          await readLocalJson(
            fallback
          )
      };
    } catch (fallbackError) {
      const first =
        streamError instanceof Error
          ? streamError.message
          : String(streamError);
      const second =
        fallbackError instanceof Error
          ? fallbackError.message
          : String(
              fallbackError
            );
      throw new Error(
        `LOCAL_MODEL_STREAM_AND_JSON_FAILED:stream=${first}:json=${second}:context=${budget.contextTokens}:estimated_prompt=${budget.estimatedPromptTokens}:prompt_chars=${budget.promptChars}:exact_prompt=${exactPromptTokens ?? "unavailable"}:max_output=${maxOutputTokens}`
      );
    }
  }
}

export async function streamLocalModel(
  endpoint: string,
  modelId: string,
  contextTokens: number,
  conservativeCharsPerToken: number,
  params: ProviderStreamParams
): Promise<ProviderStreamResult> {
  const allowedTools =
    new Set(
      (params.tools ?? [])
        .map(
          (tool) =>
            tool.function.name
        )
    );
  const toolTranscript:
    LocalToolTranscriptEntry[] = [];
  // Budżet znaków na zapis narzędzi: okno minus prompt bazowy, rezerwa na odpowiedź i margines.
  const transcriptBudget = (): number => {
    const baseChars =
      buildLocalToolSystemPrompt(params, []).length +
      params.messages.reduce((sum, message) => sum + message.content.length, 0);
    const tokens =
      contextTokens -
      512 -
      LOCAL_CONTEXT_SAFETY_TOKENS -
      LOCAL_TRANSCRIPT_OUTPUT_RESERVE_TOKENS;
    return Math.max(
      0,
      Math.floor(tokens * Math.max(1, conservativeCharsPerToken)) - baseChars
    );
  };
  const maxIterations =
    Math.max(
      1,
      Math.min(
        params.maxIterations ??
          10,
        12
      )
    );

  // One more attempt when the model returns no usable text (an empty stream,
  // or only reasoning that Lex strips): a second sample usually answers.
  let emptyRetries = 0;
  for (
    let iteration = 0;
    iteration <
      maxIterations;
    iteration += 1
  ) {
    let result:
      ProviderStreamResult;
    const {
      tools:
        _nativeTools,
      runTools:
        _nativeRunTools,
      callbacks:
        _nativeCallbacks,
      ...localParams
    } = params;
    const draft =
      localDraftForwarder(
        params.callbacks
          ?.onContentDelta
      );
    try {
      result =
        await streamLocalChatCompletion(
          endpoint,
          modelId,
          buildLocalToolSystemPrompt(
            params,
            fitLocalToolTranscript(
              toolTranscript,
              transcriptBudget()
            )
          ),
          localParams.messages,
          contextTokens,
          conservativeCharsPerToken,
          localParams.abortSignal,
          draft.push,
          params.localMaxOutputTokens
        );
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : String(error);
      const reason =
        classifyLocalInferenceFailure(
          detail
        );
      if (
        reason === "LOCAL_MODEL_EMPTY_ANSWER" &&
        emptyRetries === 0 &&
        !localParams.abortSignal?.aborted
      ) {
        emptyRetries += 1;
        iteration -= 1;
        continue;
      }
      throw new Error(
        `${reason}:${detail
          .replace(/[\r\n]+/g, " ")
          .slice(-800)}`
      );
    }

    const rawChars =
      result.fullText.trim().length;
    result = {
      ...result,
      fullText:
        stripLocalReasoning(
          result.fullText
        )
    };
    if (!result.fullText.trim()) {
      if (
        emptyRetries === 0 &&
        !localParams.abortSignal?.aborted
      ) {
        emptyRetries += 1;
        iteration -= 1;
        continue;
      }
      throw new Error(
        `LOCAL_MODEL_EMPTY_ANSWER:raw_chars=${rawChars}`
      );
    }
    const calls =
      parseLocalToolCalls(
        result.fullText
      );
    if (!calls) {
      draft.finish(
        result.fullText
      );
      return result;
    }

    if (
      calls.length === 0 ||
      !params.runTools
    ) {
      throw new Error(
        "LOCAL_MODEL_TOOL_PROTOCOL_UNAVAILABLE"
      );
    }

    for (
      const call
      of calls
    ) {
      if (
        !allowedTools.has(
          call.name
        )
      ) {
        throw new Error(
          `LOCAL_MODEL_UNKNOWN_TOOL:${call.name}`
        );
      }
      params.callbacks
        ?.onToolCallStart?.(
          call
        );
    }

    const results =
      await params.runTools(
        calls
      );
    for (
      const call
      of calls
    ) {
      const toolResult =
        results.find(
          (item) =>
            item.tool_use_id ===
              call.id
        );
      if (!toolResult) {
        throw new Error(
          `LOCAL_MODEL_TOOL_RESULT_MISSING:${call.id}`
        );
      }
      toolTranscript.push({
        id: call.id,
        name: call.name,
        input: call.input,
        content: toolResult.content
      });
    }
  }

  throw new Error(
    "LOCAL_MODEL_MAX_TOOL_ITERATIONS"
  );
}

type PendingToolExecution = {
  call: NormalizedToolCall;
  resolve: (content: string) => void;
  reject: (error: unknown) => void;
};

class ToolExecutionBatcher {
  private pending: PendingToolExecution[] = [];
  private scheduled = false;

  constructor(
    private readonly runTools: NonNullable<ProviderStreamParams["runTools"]>
  ) {}

  execute(call: NormalizedToolCall): Promise<string> {
    return new Promise((resolve, reject) => {
      this.pending.push({ call, resolve, reject });
      if (!this.scheduled) {
        this.scheduled = true;
        queueMicrotask(() => void this.flush());
      }
    });
  }

  private async flush(): Promise<void> {
    const pending = this.pending;
    this.pending = [];
    this.scheduled = false;

    try {
      const results = await this.runTools(
        pending.map(({ call }) => call)
      );
      const byId = new Map(
        results.map((result: NormalizedToolResult) => [
          result.tool_use_id,
          result.content
        ])
      );

      for (const item of pending) {
        const content = byId.get(item.call.id);
        if (content === undefined) {
          item.reject(
            new Error(
              `Tool ${item.call.name} returned no result for call ${item.call.id}.`
            )
          );
        } else {
          item.resolve(content);
        }
      }
    } catch (error) {
      for (const item of pending) item.reject(error);
    }
  }
}

function normalizeToolInput(
  input: unknown
): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
}

async function toAiSdkTools(
  params: ProviderStreamParams
): Promise<ToolSet | undefined> {
  const schemas = params.tools ?? [];
  if (schemas.length === 0) return undefined;

  const sdk = await import("ai");
  const batcher = params.runTools
    ? new ToolExecutionBatcher(compactToolResults(params.runTools))
    : null;

  return Object.fromEntries(
    schemas.map((schema) => {
      const definition = {
        description: schema.function.description,
        inputSchema: sdk.jsonSchema<Record<string, unknown>>(
          schema.function.parameters as never
        ),
        ...(batcher
          ? {
              execute: (
                input: Record<string, unknown>,
                { toolCallId }: { toolCallId: string }
              ) =>
                batcher.execute({
                  id: toolCallId,
                  name: schema.function.name,
                  input: normalizeToolInput(input)
                })
            }
          : {})
      };

      return [
        schema.function.name,
        sdk.tool(definition as never)
      ];
    })
  );
}

export function accountSessionBackendAllowed(
  id: ProviderId
): boolean {
  // DeepSeek: API key only (no official subscription client).
  return id !== "deepseek";
}

function providerLabel(id: ProviderId): string {
  if (id === "openai") return "OpenAI";
  if (id === "anthropic") return "Anthropic";
  // Before 2026-12-19 a Gemini API error was labelled "xAI".
  if (id === "google") return "Google";
  if (id === "deepseek") return "DeepSeek";
  return "xAI";
}

function providerCapabilities(): ProviderCapabilities {
  return {
    streaming: true,
    tools: true,
    reasoning: true,
    modelDiscovery: false
  };
}

export async function streamModel(
  model: LanguageModel,
  params: ProviderStreamParams,
  label: string
): Promise<ProviderStreamResult> {
  const sdk = await import("ai");
  const tools = await toAiSdkTools(params);
  const reasoning = reasoningForModel(model, (params.reasoning ?? "none") as
    | "provider-default"
    | "none"
    | "low"
    | "medium"
    | "high"
    | "xhigh");

  let withImages = params.messages.some((message) => message.images?.length);
  let fullText = "";
  let first: StreamOnceResult;
  try {
    first = await streamModelOnce(sdk, model, params, label, tools, reasoning, withImages, (text) => {
      fullText += text;
    });
  } catch (error) {
    // A model without vision rejects the images: answer from the text alone.
    if (!withImages || fullText || (error as Error)?.name === "AbortError") throw error;
    process.stderr.write(`PROVIDER_IMAGES_REJECTED:${label}:${String((error as Error)?.message ?? error).slice(0, 300)}\n`);
    withImages = false;
    first = await streamModelOnce(sdk, model, params, label, tools, reasoning, false, () => {});
  }
  // The tool loop stopped at its step limit on a tool call: no answer yet.
  first = await answerAfterToolLimit(first, (history) =>
    // Tools stay defined (the history holds tool calls) but cannot be called.
    streamModelOnce(sdk, model, params, label, tools, reasoning, withImages, () => {}, {
      messages: [...history, { role: "user", content: TOOL_LIMIT_FINAL_PROMPT }],
      toolChoice: "none"
    })
  );
  return await continueAtLength(
    first,
    (messages) => streamModelOnce(sdk, model, { ...params, messages }, label, tools, reasoning, withImages, () => {}),
    params.messages
  );
}

type StreamOnceResult = ProviderStreamResult & {
  finishReason?: string;
  // Assistant and tool messages of all steps (tool results included).
  responseMessages?: ModelMessage[];
};

/**
 * When the steps ran out on a tool call, one more turn without tools asks
 * for the answer from the tool results already gathered.
 */
export async function answerAfterToolLimit(
  first: StreamOnceResult,
  final: (history: ModelMessage[]) => Promise<StreamOnceResult>
): Promise<StreamOnceResult> {
  if (first.finishReason !== "tool-calls" || !first.responseMessages?.length) return first;
  const answer = await final(first.responseMessages);
  const usage = addUsage(first.usage, answer.usage);
  return {
    fullText: first.fullText.trim() ? `${first.fullText}\n\n${answer.fullText}` : answer.fullText,
    ...(answer.finishReason ? { finishReason: answer.finishReason } : {}),
    ...(usage ? { usage } : {})
  };
}

function addUsage(
  left: ProviderStreamResult["usage"],
  right: ProviderStreamResult["usage"]
): ProviderStreamResult["usage"] {
  if (!left) return right;
  if (!right) return left;
  const cacheRead = (left.cacheReadTokens ?? 0) + (right.cacheReadTokens ?? 0);
  const cacheWrite = (left.cacheWriteTokens ?? 0) + (right.cacheWriteTokens ?? 0);
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {})
  };
}

/**
 * An answer cut at the output limit ("length") is continued from where it
 * stopped; one still cut after the last continuation says so in the text.
 */
export async function continueAtLength(
  first: StreamOnceResult,
  next: (messages: ProviderStreamParams["messages"]) => Promise<StreamOnceResult>,
  messages: ProviderStreamParams["messages"]
): Promise<ProviderStreamResult> {
  let text = first.fullText;
  let finishReason = first.finishReason;
  let usage = first.usage;
  for (let round = 0; finishReason === "length" && round < MAX_LENGTH_CONTINUATIONS; round += 1) {
    // The unfinished paragraph is dropped and asked for again whole: the seam falls between
    // paragraphs. Without such a boundary the answer is continued where it stopped.
    const cut = unfinishedTail(text);
    const result = await next([
      ...messages,
      { role: "assistant", content: cut ? cut.kept : text },
      { role: "user", content: cut ? rewriteTailPrompt(cut.tail) : LENGTH_CONTINUATION_PROMPT }
    ]);
    // The model resumes mid-thought and repeats a few letters or lines: dropped at the seam.
    text = cut ? joinRewrittenTail(cut.kept, cut.tail, result.fullText) : joinContinuation(text, result.fullText);
    finishReason = result.finishReason;
    usage = addUsage(usage, result.usage);
  }
  return { fullText: finishReason === "length" ? text + LENGTH_TRUNCATED_NOTE : text, ...(usage ? { usage } : {}) };
}

function sdkMessages(messages: ProviderStreamParams["messages"], images: boolean) {
  return messages.map((message) =>
    images && message.role === "user" && message.images?.length
      ? {
          role: "user" as const,
          content: [
            { type: "text" as const, text: message.content },
            ...message.images.map((image) => ({
              type: "image" as const,
              image: image.data,
              mediaType: image.mediaType
            }))
          ]
        }
      : { role: message.role, content: message.content }
  );
}

// Anthropic API: the workflow's unchanged part and the checkpoint's part as two system
// blocks, a cache breakpoint after each (ProviderStreamParams.systemPromptCachePrefix).
// The text the model reads is the same as one block.
export function anthropicSystem(model: LanguageModel, params: ProviderStreamParams): string | SystemModelMessage[] {
  const split = params.systemPromptCachePrefix ?? 0;
  if (!isAnthropicModel(model) || split < 4_096 || split >= params.systemPrompt.length) return params.systemPrompt;
  const cacheControl = { type: "ephemeral" as const, ...(params.promptCacheTtl === "1h" ? { ttl: "1h" as const } : {}) };
  // The part every domain shares, then the domain's own stable part (systemPromptSharedPrefix):
  // three system breakpoints and the moving one of the conversation, Anthropic's limit of four.
  const shared = params.systemPromptSharedPrefix ?? 0;
  const bounds = shared >= 4_096 && shared < split ? [0, shared, split] : [0, split];
  return [
    ...bounds.slice(0, -1).map((start, index) => ({
      role: "system" as const,
      content: params.systemPrompt.slice(start, bounds[index + 1]),
      providerOptions: { anthropic: { cacheControl } }
    })),
    // A second breakpoint at the end of the system prompt: a correcting round over the same
    // prompt (tools not callable, so its messages are cached apart) reads all of it. Five
    // minutes: the case's part serves this turn; a 1-hour write costs twice the input price.
    {
      role: "system",
      content: params.systemPrompt.slice(split),
      providerOptions: {
        anthropic: { cacheControl: { type: "ephemeral" } }
      }
    }
  ];
}

/** Tokens of one call, with the prompt cache reads and writes the provider reports. */
export function modelUsage(usage: LanguageModelUsage): NonNullable<StreamOnceResult["usage"]> {
  const read = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const write = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    ...(read ? { cacheReadTokens: read } : {}),
    ...(write ? { cacheWriteTokens: write } : {})
  };
}

/** Request settings that route a request with a known stable prefix to the provider's cache. */
export function promptCacheRouting(model: LanguageModel, params: ProviderStreamParams): {
  providerOptions?: { openai: { promptCacheKey: string } };
  headers?: Record<string, string>;
} {
  const key = params.promptCacheKey;
  const provider = typeof model === "object" && model !== null ? String((model as { provider?: unknown }).provider ?? "") : "";
  if (!key) return {};
  if (provider.startsWith("openai")) return { providerOptions: { openai: { promptCacheKey: key } } };
  if (provider.startsWith("xai")) return { headers: { "x-grok-conv-id": key } };
  return {};
}

// Claude models whose thinking cannot be turned off over the API: {type: "disabled"} is a 400
// (Fable 5/5.1, Mythos, Opus 5.5 at every effort; Sonnet 5.5 takes only its own
// "between_tools", which the SDK does not send). Measured 2026-10-22 with the API.
const THINKING_ALWAYS_ON = /claude-(?:fable-5|mythos-5|opus-5-5|sonnet-5-5)/u;

/**
 * "none" (no reasoning) for a model that cannot disable thinking: the least of it instead
 * (adaptive thinking at effort low). Before, Fable answered every Lex turn with
 * PROVIDER_UNCODED_FAILURE: "thinking.type.disabled" is not supported for this model.
 */
export function reasoningForModel<T extends string>(model: LanguageModel, reasoning: T): T | "low" {
  if (reasoning !== "none" || !isAnthropicModel(model)) return reasoning;
  const id = typeof model === "object" && model !== null ? String((model as { modelId?: unknown }).modelId ?? "") : String(model);
  return THINKING_ALWAYS_ON.test(id) ? "low" : reasoning;
}

/** A model served by the Anthropic API provider (not an account CLI or a local server). */
export function isAnthropicModel(model: LanguageModel): boolean {
  return typeof model === "object" && model !== null && String((model as { provider?: unknown }).provider ?? "").startsWith("anthropic");
}

async function streamModelOnce(
  sdk: typeof import("ai"),
  model: LanguageModel,
  params: ProviderStreamParams,
  label: string,
  tools: Awaited<ReturnType<typeof toAiSdkTools>>,
  reasoning: "provider-default" | "none" | "low" | "medium" | "high" | "xhigh",
  images: boolean,
  onText: (text: string) => void,
  // Messages after the request's own (tool steps of an earlier call).
  extra: { messages: ModelMessage[]; toolChoice?: "none" } = { messages: [] }
): Promise<StreamOnceResult> {
  const result = sdk.streamText({
    model,
    system: anthropicSystem(model, params),
    // Anthropic API: automatic prompt caching (a top-level cache breakpoint that
    // moves with the conversation), so each tool round of a turn reads the
    // unchanged system prompt and history from the cache instead of re-processing
    // ~30k tokens. The prompt itself is unchanged. OpenAI and Gemini cache a
    // repeated prefix on their own. Five minutes (the turn's own rounds); only the shared
    // system prefix takes promptCacheTtl "1h".
    ...(isAnthropicModel(model)
      ? {
          providerOptions: {
            anthropic: {
              cacheControl: { type: "ephemeral" as const }
            }
          }
        }
      : promptCacheRouting(model, params)),
    messages: [...(sdkMessages(params.messages, images) as ModelMessage[]), ...extra.messages],
    ...(tools ? { tools } : {}),
    ...(tools && (extra.toolChoice ?? params.toolChoice) ? { toolChoice: extra.toolChoice ?? params.toolChoice } : {}),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    stopWhen: sdk.stepCountIs(params.maxIterations ?? 10),
    ...(params.abortSignal
      ? { abortSignal: params.abortSignal }
      : {}),
    reasoning
  });

  let fullText = "";
  const openReasoning = new Set<string>();

  for await (const part of result.stream) {
    switch (part.type) {
      case "text-delta":
        fullText += part.text;
        onText(part.text);
        params.callbacks?.onContentDelta?.(part.text);
        break;

      case "reasoning-start":
        openReasoning.add(part.id);
        break;

      case "reasoning-delta":
        openReasoning.add(part.id);
        params.callbacks?.onReasoningDelta?.(part.text);
        break;

      case "reasoning-end":
        if (openReasoning.delete(part.id)) {
          params.callbacks?.onReasoningBlockEnd?.();
        }
        break;

      case "tool-call":
        params.callbacks?.onToolCallStart?.({
          id: part.toolCallId,
          name: part.toolName,
          input: normalizeToolInput(part.input)
        });
        break;

      case "tool-error":
        throw new Error(
          part.error instanceof Error
            ? part.error.message
            : `${label} tool execution failed.`
        );

      case "error":
        throw new Error(
          part.error instanceof Error
            ? part.error.message
            : `${label} stream failed.`
        );

      case "abort": {
        const error = new Error(part.reason || "Stream aborted.");
        error.name = "AbortError";
        throw error;
      }
    }
  }

  for (const id of openReasoning) {
    openReasoning.delete(id);
    params.callbacks?.onReasoningBlockEnd?.();
  }

  const finishReason = await result.finishReason;
  const usage = await Promise.resolve(result.usage).catch(() => null);
  return {
    fullText,
    finishReason,
    ...(usage ? { usage: modelUsage(usage) } : {}),
    ...(finishReason === "tool-calls" ? { responseMessages: await result.responseMessages } : {})
  };
}

export function shouldRetryLocalAtMinimumContext(
  error: unknown,
  currentContextTokens: number,
  minimumContextTokens: number
): boolean {
  if (
    currentContextTokens <=
      minimumContextTokens
  ) {
    return false;
  }
  const detail =
    error instanceof Error
      ? error.message
      : String(error);
  return /LOCAL_MODEL_(?:RESPONSE|HTTP_RESPONSE|SSE_FIRST_CONTENT|SSE_IDLE|JSON_BODY)_TIMEOUT/.test(
    detail
  );
}

export class AiSdkProviderAdapter implements ProviderAdapter {
  readonly label: string;
  readonly capabilities = providerCapabilities();

  constructor(
    readonly id: ProviderId,
    private readonly credentials: ProviderCredentialResolver,
    private readonly localModels?: LocalModelRuntime,
    private readonly accountSessions?: AccountSessionManager
  ) {
    this.label = providerLabel(id);
  }

  // Claude account sessions confine Read/Glob/Grep to the corpus (--restricted).
  // LEX_CLAUDE_NATIVE_CORPUS=off keeps the one-tool-per-round text protocol.
  nativeCorpusAccess(model: string): boolean {
    return (
      this.id === "anthropic" &&
      Boolean(this.accountSessions) &&
      isAccountSessionModel(this.id, model) &&
      !/^(off|0|false)$/i.test(process.env.LEX_CLAUDE_NATIVE_CORPUS?.trim() ?? "")
    );
  }

  // API models read images; of the account CLIs only Claude takes them
  // (stream-json input); local models are text-only.
  supportsImages(model: string): boolean {
    if (model.startsWith("local/")) return false;
    if (isAccountSessionModel(this.id, model)) return this.id === "anthropic";
    return true;
  }

  /** A chat answer on the local model, inside the lease of withGeneration. */
  private async streamLocal(
    localModels: LocalModelRuntime,
    params: ProviderStreamParams
  ): Promise<Awaited<ReturnType<typeof streamModel>>> {
      const configuredModel =
        await localModels
          .ensureRunning(
            params.model
          );
      const localStatus =
        localModels
          .status();
      const contextTokens =
        localStatus
          .configuredContextTokens ??
        configuredModel.contextWindow;
      const conservativeCharsPerToken =
        localStatus
          .qualification
          ?.tokenizerCalibration
          ?.conservativeCharsPerToken ??
        2;
      const localParams = {
        ...params,
        model:
          configuredModel.id,
        reasoning: "none" as const
      };

      if (
        params.localTransport ===
          "json"
      ) {
        try {
          const direct =
            await directLocalJsonCompletion(
              localStatus.endpoint,
              configuredModel.id,
              params.systemPrompt,
              params.messages,
              params.localMaxOutputTokens ??
                128,
              params.abortSignal
            );
          direct.fullText =
            stripLocalReasoning(
              direct.fullText
            );
          params.callbacks
            ?.onContentDelta?.(
              direct.fullText
            );
          return direct;
        } catch (error) {
          const detail =
            error instanceof Error
              ? error.message
              : String(error);
          throw new Error(
            `${classifyLocalInferenceFailure(
              detail
            )}:${detail
              .replace(/[\r\n]+/g, " ")
              .slice(-800)}`
          );
        }
      }

      try {
        return await streamLocalModel(
          localStatus.endpoint,
          configuredModel.id,
          contextTokens,
          conservativeCharsPerToken,
          localParams
        );
      } catch (error) {
        const minimumContextTokens =
          configuredModel
            .minimumContextWindow;
        if (
          // A server the runtime only connects to has its own context: the timeout itself is reported.
          localModels.external ||
          !shouldRetryLocalAtMinimumContext(
            error,
            contextTokens,
            minimumContextTokens
          )
        ) {
          throw error;
        }

        await localModels
          .reconfigureContext(
            configuredModel.id,
            minimumContextTokens
          );
        const recoveredModel =
          await localModels
            .ensureRunning(
              configuredModel.id
            );
        const recoveredStatus =
          localModels
            .status();
        const recoveredContextTokens =
          recoveredStatus
            .configuredContextTokens ??
          recoveredModel
            .contextWindow;
        const recoveredCharsPerToken =
          recoveredStatus
            .qualification
            ?.tokenizerCalibration
            ?.conservativeCharsPerToken ??
          conservativeCharsPerToken;

        return await streamLocalModel(
          recoveredStatus.endpoint,
          recoveredModel.id,
          recoveredContextTokens,
          recoveredCharsPerToken,
          {
            ...localParams,
            model:
              recoveredModel.id
          }
        );
      }
  }

  async stream(
    params: ProviderStreamParams
  ): Promise<ProviderStreamResult> {
    if (
      isAccountSessionModel(
        this.id,
        params.model
      )
    ) {
      if (
        !accountSessionBackendAllowed(
          this.id
        )
      ) {
        throw new Error(
          "ACCOUNT_SESSION_PROVIDER_POLICY_UNSUPPORTED:anthropic"
        );
      }
      if (!this.accountSessions) {
        throw new Error(
          "ACCOUNT_SESSION_RUNTIME_UNAVAILABLE"
        );
      }
      return streamAccountSession(
        this.accountSessions,
        this.id,
        params
      );
    }

    if (params.model.startsWith("local/")) {
      if (this.id !== "openai" || !this.localModels) {
        throw new Error("LOCAL_MODEL_RUNTIME_UNAVAILABLE");
      }
      const localModels = this.localModels;
      return localModels.withGeneration(() => this.streamLocal(localModels, params));
    }

    const apiKey = await this.credentials.getApiKey(this.id);
    if (!apiKey) {
      throw new MissingProviderCredentialError(this.id);
    }

    const model = await AI_SDK_MODEL_FACTORIES[
      this.id
    ].createModel({
      apiKey,
      model: params.model
    });

    return streamModel(model, params, this.label);
  }
}

export function createLiveProviderRegistry(
  credentials: ProviderCredentialResolver,
  localModels?: LocalModelRuntime,
  accountSessions?: AccountSessionManager
): ProviderRegistry {
  const registry = new ProviderRegistry();
  for (const id of ["openai", "anthropic", "xai", "google", "deepseek"] as const) {
    registry.register(
      new AiSdkProviderAdapter(
        id,
        credentials,
        id === "openai" ? localModels : undefined,
        accountSessions
      )
    );
  }
  return registry;
}
