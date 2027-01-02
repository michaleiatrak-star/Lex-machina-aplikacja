import { inactiveCorpusFolders } from "../jurisdiction.js";
import { compactToolResults } from "../tool-result-compact.js";
import { noteAccountLimit } from "./account-limit.js";
import { reportUsage } from "./usage-meter.js";
import { CASE_MEMORY_TURN } from "../conversation-turns.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { joinContinuations } from "./continuation-seams.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, type Dirent } from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { onJsonLine } from "../json-lines.js";
import { fileURLToPath } from "node:url";
import { startHttpToolServer, startToolBridge } from "./lex-tool-bridge.js";
import type {
  LlmImage,
  NormalizedToolCall,
  ProviderId,
  ProviderStreamParams,
  ProviderStreamResult,
  NativeCorpusAccess,
  NormalizedToolSchema,
  NormalizedToolResult,
  StreamCallbacks,
  AccountEffort,
  AccountWebUse
} from "./types.js";

const COMMAND_TIMEOUT_MS = 20 * 60 * 1000;
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const STATUS_TIMEOUT_MS = 15_000;
// stream-json prints its init event before the API request; silence past this
// window means the client is stuck before inference (not a slow answer).
const CLAUDE_FIRST_OUTPUT_TIMEOUT_MS = 120_000;
const OPTIONAL_ACCOUNT_CLIENT_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
const TOOL_SENTINEL = "LEX_TOOL_CALLS_JSON:";

let anthropicOAuthToken:
  Buffer | null = null;

function currentAnthropicOAuthToken():
  string | null {
  return anthropicOAuthToken
    ?.toString("utf8") ??
    process.env
      .CLAUDE_CODE_OAUTH_TOKEN
      ?.trim() ??
    null;
}

function replaceAnthropicOAuthToken(
  token: string | null
): void {
  anthropicOAuthToken
    ?.fill(0);
  anthropicOAuthToken =
    token
      ? Buffer.from(
          token,
          "utf8"
        )
      : null;
}

import { ACCOUNT_SESSION_MODELS, mainLineModel } from "./model-families.js";
import {
  AGY_MESSAGE_BYTES,
  AGY_PART_TOOL,
  AGY_PIN,
  AGY_TOOL_RESULT_BYTES,
  agyAgentFile,
  agyAnswer,
  agyDir,
  agyEnvironment,
  agyInstalled,
  agyInstalledVersion,
  agyLiveLines,
  agyMcpConfig,
  agyRunArgs,
  agySettings,
  agyStdin,
  parseAgyModels,
  provisionAgy,
  readGoogleAccountClient,
  writeGoogleAccountClient,
  type GoogleAccountClient
} from "./antigravity.js";

const ACCOUNT_MODEL_IDS: Record<ProviderId, string> = {
  openai: "account/openai/default",
  anthropic: "account/anthropic/default",
  xai: "account/xai/default",
  google: "account/google/default",
  deepseek: "account/deepseek/default"
};

const CLI_NAMES: Record<ProviderId, string> = {
  openai: "codex",
  anthropic: "claude",
  xai: "grok",
  google: "gemini",
  // DeepSeek has no subscription client: API key only (never an unofficial "deepseek" CLI on PATH).
  deepseek: ""
};

const OPTIONAL_ACCOUNT_CLIENTS: Partial<Record<
  ProviderId,
  {
    packageName: string;
    version: string;
    binary: string;
  }
>> = {
  openai: {
    packageName: "@openai/codex",
    version: "0.179.0",
    binary: "codex"
  },
  anthropic: {
    packageName: "@anthropic-ai/claude-code",
    version: "2.1.358",
    binary: "claude"
  },
  google: {
    packageName: "@google/gemini-cli",
    version: "0.74.1",
    binary: "gemini"
  },
  // Official Grok Build CLI (npm publisher xai-security, security@x.ai);
  // bin/grok is a Node launcher, so the npm .cmd shim works on Windows.
  xai: {
    packageName: "@xai-official/grok",
    version: "1.0.116",
    binary: "grok"
  }
};

export type AccountSessionResumeMode =
  | "LAST_OR_NEW"
  | "LEX_CONTEXT_ONLY";

export function accountSessionResumeMode(
  provider?: ProviderId
): AccountSessionResumeMode {
  // Gemini never resumes a CLI session: Lex sends the whole context itself.
  return provider === "anthropic" || provider === "google" || provider === "deepseek"
    ? "LEX_CONTEXT_ONLY"
    : "LAST_OR_NEW";
}

export function isMissingResumableSessionMessage(
  value: string
): boolean {
  const normalized = value
    .toLocaleLowerCase("en")
    .replace(/[\r\n]+/g, " ");
  return [
    "no session",
    "no saved session",
    "no previous session",
    "no resumable session",
    "no conversation",
    "no previous conversation",
    "unknown session",
    "session not found",
    "session does not exist",
    "no matching session",
    "conversation not found"
  ].some((needle) =>
    normalized.includes(needle)
  );
}

function accountSessionStateRoot(): string {
  const configured =
    process.env
      .LEX_ACCOUNT_SESSION_STATE_ROOT
      ?.trim();
  return configured
    ? path.resolve(configured)
    : path.resolve(
        os.homedir(),
        ".lex-machina",
        "account-sessions"
      );
}

function claudeSessionsRoot(): string {
  const configured =
    process.env
      .LEX_CLAUDE_SESSIONS_ROOT
      ?.trim();
  return configured
    ? path.resolve(configured)
    : path.resolve(
        os.homedir(),
        ".claude",
        "projects"
      );
}

export async function discoverLatestClaudeSessionId(): Promise<string | null> {
  let projects: Dirent[];
  try {
    projects =
      await fsp.readdir(
        claudeSessionsRoot(),
        {
          withFileTypes: true
        }
      );
  } catch {
    return null;
  }

  let best:
    | {
        id: string;
        mtimeMs: number;
      }
    | null = null;

  for (
    const project
    of projects
      .filter(
        (entry) =>
          entry.isDirectory()
      )
      .slice(0, 2_000)
  ) {
    const projectRoot =
      path.join(
        claudeSessionsRoot(),
        project.name
      );
    let entries: Dirent[];
    try {
      entries =
        await fsp.readdir(
          projectRoot,
          {
            withFileTypes: true
          }
        );
    } catch {
      continue;
    }

    for (
      const entry
      of entries.slice(0, 10_000)
    ) {
      if (
        !entry.isFile() ||
        !entry.name.endsWith(
          ".jsonl"
        )
      ) {
        continue;
      }
      const id =
        entry.name.slice(
          0,
          -".jsonl".length
        );
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          id
        )
      ) {
        continue;
      }
      try {
        const stat =
          await fsp.stat(
            path.join(
              projectRoot,
              entry.name
            )
          );
        if (
          !best ||
          stat.mtimeMs >
            best.mtimeMs
        ) {
          best = {
            id,
            mtimeMs:
              stat.mtimeMs
          };
        }
      } catch {
        // A session may disappear during cleanup; skip it.
      }
    }
  }
  return best?.id ?? null;
}

function grokSessionsRoot(): string {
  const configured =
    process.env
      .LEX_GROK_SESSIONS_ROOT
      ?.trim();
  if (configured) {
    return path.resolve(
      configured
    );
  }
  const grokHome =
    process.env
      .GROK_HOME
      ?.trim();
  return grokHome
    ? path.resolve(
        grokHome,
        "sessions"
      )
    : path.resolve(
        os.homedir(),
        ".grok",
        "sessions"
      );
}

function uuidFromName(
  value: string
): string | null {
  const match =
    value.match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    );
  return match?.[0] ?? null;
}

export async function discoverLatestGrokSessionId(): Promise<string | null> {
  const root =
    grokSessionsRoot();
  let best:
    | {
        id: string;
        mtimeMs: number;
      }
    | null = null;
  let visited = 0;

  const walk = async (
    current: string,
    depth: number
  ): Promise<void> => {
    if (
      depth > 4 ||
      visited >= 20_000
    ) {
      return;
    }
    let entries: Dirent[];
    try {
      entries =
        await fsp.readdir(
          current,
          {
            withFileTypes: true
          }
        );
    } catch {
      return;
    }

    for (
      const entry
      of entries
    ) {
      if (
        visited >= 20_000
      ) {
        return;
      }
      visited += 1;
      const fullPath =
        path.join(
          current,
          entry.name
        );
      const id =
        uuidFromName(
          entry.name
        );
      if (id) {
        try {
          const stat =
            await fsp.stat(
              fullPath
            );
          if (
            !best ||
            stat.mtimeMs >
              best.mtimeMs
          ) {
            best = {
              id,
              mtimeMs:
                stat.mtimeMs
            };
          }
        } catch {
          // Session entry can disappear during cleanup.
        }
      }
      if (
        entry.isDirectory()
      ) {
        await walk(
          fullPath,
          depth + 1
        );
      }
    }
  };

  await walk(
    root,
    0
  );
  const resolved =
    best as
      | {
          id: string;
          mtimeMs: number;
        }
      | null;
  return resolved?.id ?? null;
}

function continuityFingerprint(
  continuityKey: string
): string {
  return createHash("sha256")
    .update(
      continuityKey,
      "utf8"
    )
    .digest("hex")
    .slice(0, 24);
}

function accountSessionStatePath(
  provider: ProviderId,
  continuityKey?: string
): string {
  const suffix =
    continuityKey
      ? "-" +
        continuityFingerprint(
          continuityKey
        )
      : "";
  return path.join(
    accountSessionStateRoot(),
    provider +
      suffix +
      ".json"
  );
}

async function hasPinnedAccountSession(
  provider: ProviderId
): Promise<boolean> {
  try {
    const entries =
      await fsp.readdir(
        accountSessionStateRoot(),
        {
          withFileTypes: true
        }
      );
    return entries.some(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(
          provider + "-"
        ) &&
        entry.name.endsWith(
          ".json"
        )
    );
  } catch {
    return false;
  }
}

async function readAccountSessionId(
  provider: ProviderId,
  continuityKey?: string
): Promise<string | null> {
  try {
    const raw =
      await fsp.readFile(
        accountSessionStatePath(
          provider,
          continuityKey
        ),
        "utf8"
      );
    const parsed =
      JSON.parse(raw) as {
        sessionId?: unknown;
      };
    if (
      typeof parsed.sessionId ===
        "string" &&
      /^[A-Za-z0-9_.:-]{8,256}$/.test(
        parsed.sessionId
      )
    ) {
      return parsed.sessionId;
    }
  } catch {
    // Missing or stale local continuity metadata is equivalent to no session.
  }
  return null;
}

async function writeAccountSessionId(
  provider: ProviderId,
  sessionId: string,
  continuityKey?: string
): Promise<void> {
  if (
    !/^[A-Za-z0-9_.:-]{8,256}$/.test(
      sessionId
    )
  ) {
    return;
  }
  const root =
    accountSessionStateRoot();
  await fsp.mkdir(
    root,
    {
      recursive: true
    }
  );
  await fsp.writeFile(
    accountSessionStatePath(
      provider,
      continuityKey
    ),
    JSON.stringify(
      {
        schemaVersion: 2,
        provider,
        sessionId,
        ...(continuityKey
          ? {
              continuityHash:
                continuityFingerprint(
                  continuityKey
                )
            }
          : {}),
        updatedAt:
          new Date().toISOString()
      },
      null,
      2
    ) + "\n",
    {
      encoding: "utf8",
      mode: 0o600
    }
  );
}

async function clearAccountSessionId(
  provider: ProviderId,
  continuityKey?: string
): Promise<void> {
  await fsp.rm(
    accountSessionStatePath(
      provider,
      continuityKey
    ),
    {
      force: true
    }
  ).catch(() => {});
}

function parseCodexThreadId(
  stdout: string
): string | null {
  for (
    const line
    of stdout.split(/\r?\n/)
  ) {
    try {
      const event =
        JSON.parse(line) as {
          type?: unknown;
          thread_id?: unknown;
        };
      if (
        event.type ===
          "thread.started" &&
        typeof event.thread_id ===
          "string" &&
        event.thread_id
      ) {
        return event.thread_id;
      }
    } catch {
      // Non-JSON lines are ignored.
    }
  }
  return null;
}

function parseCodexFinalText(
  stdout: string
): string | null {
  let finalText = "";
  for (
    const line
    of stdout.split(/\r?\n/)
  ) {
    try {
      const event =
        JSON.parse(line) as {
          type?: unknown;
          item?: unknown;
        };
      if (
        event.type !==
          "item.completed" ||
        !event.item ||
        typeof event.item !==
          "object" ||
        Array.isArray(event.item)
      ) {
        continue;
      }
      const item =
        event.item as
          Record<string, unknown>;
      if (
        item.type ===
          "agent_message" &&
        typeof item.text ===
          "string" &&
        item.text.trim()
      ) {
        finalText =
          item.text.trim();
      }
    } catch {
      // Non-JSON lines are ignored.
    }
  }
  return finalText || null;
}

// What a Codex run without a final message did: the items it produced and the
// tokens of turn.completed. "reasoning×3;in=118000;out=32000;reasoning_out=31800"
// tells an answer lost to the output limit from one the model never started.
export function codexRunSummary(stdout: string): string {
  const items = new Map<string, number>();
  let usage = "";
  for (const line of stdout.split(/\r?\n/)) {
    let event: { type?: unknown; item?: { type?: unknown }; usage?: Record<string, unknown> };
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      continue;
    }
    if (event.type === "item.completed" && typeof event.item?.type === "string") {
      items.set(event.item.type, (items.get(event.item.type) ?? 0) + 1);
    }
    if (event.type === "turn.completed" && event.usage) {
      const token = (key: string) => (typeof event.usage![key] === "number" ? event.usage![key] : null);
      usage = [
        ["in", token("input_tokens")],
        ["cached", token("cached_input_tokens")],
        ["out", token("output_tokens")],
        ["reasoning_out", token("reasoning_output_tokens")]
      ]
        .filter(([, value]) => value !== null)
        .map(([key, value]) => `${key}=${value}`)
        .join(";");
    }
  }
  const list = [...items.entries()].map(([type, count]) => `${type}×${count}`).join(",");
  return [list ? `items=${list}` : "items=brak", usage].filter(Boolean).join(";");
}

// Claude CLI past its output limit: it sends itself "Output token limit hit. Resume directly …"
// and continues in a new message; its final `result` is only the LAST piece (a 45-paragraph
// regulation came back as its § 46 and signature). The whole answer is the run of assistant
// texts linked by those resume messages.
const CLAUDE_RESUME = /^Output token limit hit\b/u;

export function claudeContinuedText(stdout: string): { text: string; pieces: number } | null {
  const pieces: string[] = [];
  let resumed = false;
  for (const line of stdout.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let event: { type?: unknown; message?: { content?: unknown } };
    try {
      event = JSON.parse(trimmed) as typeof event;
    } catch {
      continue;
    }
    const content = Array.isArray(event.message?.content) ? (event.message!.content as Array<{ type?: unknown; text?: unknown }>) : [];
    const text = content.filter((item) => item?.type === "text" && typeof item.text === "string").map((item) => item.text as string).join("");
    if (event.type === "user") {
      resumed = CLAUDE_RESUME.test(text.trim());
      if (!resumed && content.length) pieces.length = 0;
      continue;
    }
    if (event.type !== "assistant") continue;
    if (content.some((item) => item?.type === "tool_use")) {
      pieces.length = 0;
      resumed = false;
      continue;
    }
    if (!text) continue;
    if (!resumed) pieces.length = 0;
    pieces.push(text);
    resumed = false;
  }
  return pieces.length > 1 ? { text: joinContinuations(pieces).trim(), pieces: pieces.length } : null;
}

type ClaudeResultPayload = {
  type?: unknown;
  subtype?: unknown;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
  session_id?: unknown;
};

function claudeResultPayload(
  stdout: string
): ClaudeResultPayload | null {
  const candidates = [
    stdout.trim(),
    ...stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .reverse()
  ];
  for (const candidate of candidates) {
    if (!candidate.startsWith("{")) continue;
    try {
      const payload =
        JSON.parse(candidate) as ClaudeResultPayload;
      if (
        payload &&
        typeof payload === "object" &&
        (
          payload.type === "result" ||
          (
            payload.type === undefined &&
            "result" in payload
          )
        )
      ) {
        return payload;
      }
    } catch {
      // Partial or non-JSON lines are ignored.
    }
  }
  return null;
}

export function claudeResultReady(
  stdout: string
): boolean {
  return claudeResultPayload(stdout) !== null;
}

/**
 * The text of the answer so far from Claude's partial-message events (--include-partial-messages):
 * the text deltas of the message being written. A new message (after a tool round) starts over.
 * Returns null for any other line (kept in the captured stdout).
 */
export function claudeLiveText(): (line: string) => { text: string } | null {
  let text = "";
  return (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{") || !trimmed.includes('"stream_event"')) return null;
    let event: { type?: unknown; event?: { type?: unknown; delta?: { type?: unknown; text?: unknown } } };
    try {
      event = JSON.parse(trimmed) as typeof event;
    } catch {
      return null;
    }
    if (event.type !== "stream_event") return null;
    const inner = event.event;
    if (inner?.type === "message_start") text = "";
    if (inner?.type === "content_block_delta" && inner.delta?.type === "text_delta" && typeof inner.delta.text === "string") {
      text += inner.delta.text;
    }
    return { text };
  };
}

/** Text shown while it is written: never the tool-call protocol a text-only client emits. */
export function liveDraft(text: string): string {
  const at = text.indexOf(TOOL_SENTINEL);
  return (at >= 0 ? text.slice(0, at) : text).trimEnd();
}

/** The onStdoutLine hook for a Claude run: live text to `onText`, token events out of the capture. */
export function claudeStdoutLines(onText?: (text: string) => void): ((line: string) => boolean) | undefined {
  if (!onText) return undefined;
  const parse = claudeLiveText();
  let shown = "";
  return (line: string) => {
    const live = parse(line);
    if (!live) return true;
    const draft = liveDraft(live.text);
    if (draft && draft !== shown) {
      shown = draft;
      onText(draft);
    }
    return false;
  };
}

/**
 * Live text of an account session as deltas for the chat preview (StreamCallbacks add them up).
 * A message that does not continue the previous one (a new turn after a tool round) waits for
 * `reset`, so the preview never shows two answers run together.
 */
export function liveTextSink(callbacks?: StreamCallbacks): { push: (text: string) => void; reset: () => void } | undefined {
  if (!callbacks?.onContentDelta) return undefined;
  let sent = "";
  return {
    push: (text: string) => {
      if (text === sent || !text.startsWith(sent)) return;
      callbacks.onContentDelta!(text.slice(sent.length));
      sent = text;
    },
    reset: () => {
      sent = "";
    }
  };
}

export function parseClaudeResult(
  stdout: string
): {
  text: string;
  sessionId: string | null;
  isError: boolean;
} | null {
  const payload =
    claudeResultPayload(stdout);
  if (!payload) return null;
  const isError =
    payload.is_error === true ||
    (
      typeof payload.subtype === "string" &&
      payload.subtype.startsWith("error")
    );
  const errors =
    Array.isArray(payload.errors)
      ? payload.errors
          .filter(
            (item): item is string =>
              typeof item === "string"
          )
          .join(" ")
      : "";
  const resultText =
    typeof payload.result ===
      "string"
      ? payload.result.trim()
      : "";
  // The answer continued past the output limit: every piece, not only the last.
  const continued = isError ? null : claudeContinuedText(stdout);
  const text =
    isError
      ? [resultText, errors]
          .filter(Boolean)
          .join(" ")
          .trim()
      : continued && resultText && continued.text.endsWith(resultText.slice(-200))
        ? continued.text
        : resultText;
  if (!text && !isError) return null;
  const sessionId =
    typeof payload.session_id ===
      "string" &&
    payload.session_id
      ? payload.session_id
      : null;
  return {
    text,
    sessionId,
    isError
  };
}

export type ProviderAccountSessionStatus = {
  provider: ProviderId;
  command: string;
  installed: boolean;
  authenticated: boolean;
  installHint: string;
  resumeMode: AccountSessionResumeMode;
  oauthTokenConfigured?: boolean;
  // A client Lex Machina downloaded into its private directory (removable by
  // uninstall); a system-wide CLI is never reported here nor removed.
  managedClientInstalled?: boolean;
  // Google only: the client the account runs (Antigravity CLI or Gemini CLI).
  accountClient?: "antigravity" | "gemini-cli";
  // The client is there and cannot start: Grok's sandbox on Linux needs bubblewrap.
  problem?: "SANDBOX_MISSING";
};

export type AccountClientUninstallResult = {
  provider: ProviderId;
  removed: boolean;
  status: ProviderAccountSessionStatus;
};

type RunResult = {
  code: number;
  stdout: string;
  stderr: string;
};

export function claudeAutomationCredentialMode(
  env: NodeJS.ProcessEnv = process.env
): "ACCESS_TOKEN" | "REFRESH_TOKEN" | "INTERACTIVE" {
  if (
    env.CLAUDE_CODE_OAUTH_TOKEN
      ?.trim()
  ) {
    return "ACCESS_TOKEN";
  }
  if (
    env.CLAUDE_CODE_OAUTH_REFRESH_TOKEN
      ?.trim() &&
    env.CLAUDE_CODE_OAUTH_SCOPES
      ?.trim()
  ) {
    return "REFRESH_TOKEN";
  }
  return "INTERACTIVE";
}

/** How long the account's Claude keeps what it has read; the application's own mark follows it (an hour may not stand after five minutes). */
export function claudeCacheTtl(env: NodeJS.ProcessEnv = process.env): "5m" | "1h" {
  return env.LEX_CLAUDE_CACHE_TTL?.trim() === "1h" ? "1h" : "5m";
}

/** After the last answer of a conversation its five-minute entry is gone (its time runs from the start of the last round). */
const CACHE_PAUSE_MS = 4 * 60_000;
const CACHE_HOUR_MS = 60 * 60_000;
const MAX_CONVERSATION_TTLS = 200;
const conversationTtls = new Map<string, { ttl: "5m" | "1h"; endedAt: number | null }>();

/**
 * How long this conversation's read text is kept. A write for an hour costs 2 of the input price, for five minutes
 * 1.25, a read 0.05-0.1 (Anthropic's price list, 2026-12-10): a follow-up after a longer pause wrote the whole
 * conversation anew (230-300 thousand tokens). An hour from the first message for long work, and for any other
 * conversation from its first return after a pause, which writes everything anyway; one question alone keeps five
 * minutes. Once an hour, always an hour: the marks of one conversation are alike. LEX_CLAUDE_CACHE_TTL decides for all.
 */
export function claudeConversationTtl(caseKey: string | undefined, longWork = false, now = Date.now(), env: NodeJS.ProcessEnv = process.env): "5m" | "1h" {
  if (!caseKey || /^(?:5m|1h)$/u.test(env.LEX_CLAUDE_CACHE_TTL?.trim() ?? "")) return claudeCacheTtl(env);
  const held = conversationTtls.get(caseKey);
  const pause = held?.endedAt ? now - held.endedAt : 0;
  const ttl = held?.ttl === "1h" || longWork || (pause > CACHE_PAUSE_MS && pause < CACHE_HOUR_MS) ? "1h" : "5m";
  conversationTtls.delete(caseKey);
  conversationTtls.set(caseKey, { ttl, endedAt: held?.endedAt ?? null });
  if (conversationTtls.size > MAX_CONVERSATION_TTLS) conversationTtls.delete(conversationTtls.keys().next().value!);
  return ttl;
}

export function conversationAnswered(caseKey: string | undefined, now = Date.now()): void {
  const held = caseKey ? conversationTtls.get(caseKey) : undefined;
  if (held) held.endedAt = now;
}

/** The client's own marks for a conversation kept for an hour; an application's hour may not stand after its five minutes. */
export const claudeTtlEnvironment = (ttl: "5m" | "1h"): NodeJS.ProcessEnv =>
  ttl === "1h" ? { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h", FORCE_PROMPT_CACHING_5M: undefined } : {};

export function accountEnvironment(provider: ProviderId): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env
  };
  if (provider === "openai") {
    delete env.OPENAI_API_KEY;
  } else if (provider === "anthropic") {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    // A runtime started from inside a Claude Code shell must not make the
    // provider subprocess believe it is a nested Claude Code session.
    delete env.CLAUDECODE;
    env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS = "0";
    env.MCP_CONNECTION_NONBLOCKING = "true";
    // The application's tools (independent_review, SAOS, SUDOP) run longer than Claude Code's
    // default 60 s per MCP call (live case: the review cut off at 60 s, 164 s lost); 900 s as for
    // Codex (tool_timeout_sec) and Gemini (timeout).
    env.MCP_TOOL_TIMEOUT = "900000";
    // After 120 s Claude Code moves an MCP call to the background: the author ended the step without the
    // reviewers' reports and the application ran the review again (live pleading 2026-12-22, 632 s). 0 = never.
    env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS = "0";
    // Claude Code 2.1.3xx compacts near 400k by default; the models read 1M (Claude Code docs:
    // /autocompact, CLAUDE_CODE_AUTO_COMPACT_WINDOW, 2026-12-19).
    env.CLAUDE_CODE_AUTO_COMPACT_WINDOW ??= "1000000";
    // On a subscription the client keeps the main conversation for an hour: every write counts double, five minutes
    // 1.25 (Anthropic's price list, read 2026-12-25). Rounds follow within seconds and each read renews the entry for
    // free; writes were 5.0 of 7.2 million of a pleading's relative cost. What the model reads stays the same.
    // LEX_CLAUDE_CACHE_TTL=1h brings the hour back. FORCE_… is what clients before 2.1.242 know.
    delete env.ENABLE_PROMPT_CACHING_1H;
    env.CLAUDE_CODE_PROMPT_CACHE_TTL = claudeCacheTtl();
    env.CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL = "5m";
    if (claudeCacheTtl() === "5m") env.FORCE_PROMPT_CACHING_5M = "1";
    else delete env.FORCE_PROMPT_CACHING_5M;
    const token =
      currentAnthropicOAuthToken();
    if (token) {
      env.CLAUDE_CODE_OAUTH_TOKEN =
        token;
    } else {
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
    }
  } else if (provider === "google") {
    // The Google account (Login with Google) must be used, never an API key.
    delete env.GEMINI_API_KEY;
    delete env.GOOGLE_API_KEY;
    delete env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete env.GOOGLE_GENAI_USE_VERTEXAI;
    delete env.GOOGLE_GENAI_USE_GCA;
    env.GEMINI_CLI_NO_RELAUNCH = "true";
    // Antigravity CLI (the Google account client since 2026-06): account login, pinned client.
    const agy = agyEnvironment(env);
    for (const name of Object.keys(env)) delete env[name];
    Object.assign(env, agy);
  } else {
    delete env.XAI_API_KEY;
  }
  return env;
}

function installHint(provider: ProviderId): string {
  if (provider === "openai") {
    return "Codex CLI nie jest częścią instalatora. Po wybraniu połączenia konta ChatGPT Lex Machina pobierze przypiętą wersję klienta do prywatnego katalogu użytkownika.";
  }
  if (provider === "anthropic") {
    return "Claude Code nie jest częścią instalatora. Po wybraniu połączenia konta Claude Lex Machina pobierze przypiętą wersję klienta do prywatnego katalogu użytkownika.";
  }
  if (provider === "google") {
    return "Klient konta Google (Antigravity CLI dla kont prywatnych, Gemini CLI dla Code Assist i kont firmowych) nie jest częścią instalatora. Po wybraniu połączenia konta Lex Machina pobierze przypiętą wersję do prywatnego katalogu użytkownika.";
  }
  if (provider === "deepseek") {
    return "DeepSeek nie ma logowania kontem z abonamentem: łączy się tylko kluczem API (Ustawienia > Modele).";
  }
  return "Grok Build nie jest częścią instalatora. Po wybraniu połączenia konta Grok Lex Machina pobierze przypiętą wersję klienta do prywatnego katalogu użytkownika.";
}

// Gemini CLI keeps its Google-account login in ~/.gemini (oauth_creds.json);
// settings.json selects the auth method.
function geminiHome(): string {
  const home = process.env.GEMINI_CLI_HOME?.trim() || os.homedir();
  return path.join(home, ".gemini");
}

export function geminiGoogleLoginPresent(dir = geminiHome()): boolean {
  return existsSync(path.join(dir, "oauth_creds.json"));
}

// Selects "Login with Google" (a personal Google account / Gemini subscription)
// without touching the user's other Gemini CLI settings.
export async function selectGeminiGoogleLogin(dir = geminiHome()): Promise<void> {
  const file = path.join(dir, "settings.json");
  let settings: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await fsp.readFile(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      settings = parsed as Record<string, unknown>;
    }
  } catch {
    // No or unreadable settings: start a new file.
  }
  const security =
    settings.security && typeof settings.security === "object" && !Array.isArray(settings.security)
      ? { ...(settings.security as Record<string, unknown>) }
      : {};
  const auth =
    security.auth && typeof security.auth === "object" && !Array.isArray(security.auth)
      ? { ...(security.auth as Record<string, unknown>) }
      : {};
  if (auth.selectedType === "oauth-personal") return;
  auth.selectedType = "oauth-personal";
  security.auth = auth;
  settings.security = security;
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
}

// Headless Gemini CLI output (-o json): {"response": "..."} or {"error": {...}}.
export function parseGeminiResult(stdout: string): {
  text: string | null;
  error: { message: string; code: number | null } | null;
} {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end < start) return { text: null, error: null };
  try {
    const parsed = JSON.parse(stdout.slice(start, end + 1)) as {
      response?: unknown;
      error?: { message?: unknown; code?: unknown };
    };
    if (parsed.error) {
      return {
        text: null,
        error: {
          message: String(parsed.error.message ?? "GEMINI_ERROR"),
          code: typeof parsed.error.code === "number" ? parsed.error.code : null
        }
      };
    }
    return {
      text: typeof parsed.response === "string" ? parsed.response : null,
      error: null
    };
  } catch {
    return { text: null, error: null };
  }
}

function cmdQuote(value: string): string {
  const escaped = value
    .replace(/%/g, "%%")
    .replace(/"/g, '""');
  return `"${escaped}"`;
}

export function mergeWindowsCommandPath(
  currentPath: string | undefined,
  machinePath: string | undefined,
  userPath: string | undefined
): string {
  const seen =
    new Set<string>();
  const parts: string[] = [];
  for (
    const raw
    of [
      currentPath,
      machinePath,
      userPath
    ]
  ) {
    for (
      const item
      of (raw ?? "")
        .split(";")
        .map(
          (value) =>
            value.trim()
        )
        .filter(Boolean)
    ) {
      const key =
        item.toLocaleLowerCase(
          "en"
        );
      if (
        seen.has(key)
      ) {
        continue;
      }
      seen.add(key);
      parts.push(item);
    }
  }
  return parts.join(";");
}

async function commandLookupEnvironment():
  Promise<NodeJS.ProcessEnv> {
  if (
    process.platform !==
      "win32"
  ) {
    return process.env;
  }

  const command = [
    "$machine=[Environment]::GetEnvironmentVariable('Path','Machine')",
    "$user=[Environment]::GetEnvironmentVariable('Path','User')",
    "[Console]::Out.Write(($machine + [Environment]::NewLine + $user))"
  ].join(";");

  const result =
    await runDirect(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        command
      ],
      undefined,
      process.env,
      5_000
    ).catch(
      () => null
    );
  if (
    !result ||
    result.code !== 0
  ) {
    return process.env;
  }

  const [
    machinePath = "",
    userPath = ""
  ] =
    result.stdout.split(
      /\r?\n/,
      2
    );
  const pathKey =
    Object.keys(
      process.env
    ).find(
      (key) =>
        key.toLocaleLowerCase(
          "en"
        ) === "path"
    ) ?? "Path";
  const refreshedPath =
    mergeWindowsCommandPath(
      process.env[pathKey],
      machinePath,
      userPath
    );

  return {
    ...process.env,
    [pathKey]:
      refreshedPath
  };
}

// Models the account's plan refused (a free ChatGPT account has only the smallest): not asked
// again for an hour, each refusal cost seconds before every answer. A new login starts afresh.
const CODEX_REFUSED_MS = 60 * 60_000;
const codexRefused = new Map<string, number>();
export function resetCodexRefusedModels(): void {
  codexRefused.clear();
}
export function noteCodexRefusedModel(model: string, now = Date.now()): void {
  codexRefused.set(model, now);
}
/** The models to try, in order: the preferred one, then the smaller; all of them when all were refused. */
export function codexModelCandidates(preferred: string, now = Date.now()): string[] {
  const all = [...new Set([preferred, "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"])];
  const open = all.filter((model) => now - (codexRefused.get(model) ?? -Infinity) >= CODEX_REFUSED_MS);
  return open.length ? open : all;
}

function codexAccountModel(): string {
  return process.env
    .LEX_CODEX_ACCOUNT_MODEL
    ?.trim() ||
    // GPT-6.2 Sol: the everyday model OpenAI recommends for Codex (learn.chatgpt.com, 2026-12-19);
    // GPT-5.5 left Codex on 2026-10-14, GPT-5.6 threads move to GPT-6.x on 2026-12-23.
    "gpt-6.2-sol";
}

function optionalAccountClientsRoot(): string {
  const override =
    process.env
      .LEX_OPTIONAL_ACCOUNT_CLIENTS_ROOT
      ?.trim();
  if (override) {
    return path.resolve(override);
  }
  const localAppData =
    process.env
      .LOCALAPPDATA
      ?.trim();
  return localAppData
    ? path.join(
        localAppData,
        "LexMachina",
        "optional-tools",
        "account-clients"
      )
    : path.join(
        os.homedir(),
        ".lex-machina",
        "optional-tools",
        "account-clients"
      );
}

function optionalAccountClientDir(
  provider: "openai" | "anthropic" | "google" | "xai"
): string {
  return path.join(optionalAccountClientsRoot(), provider);
}

function optionalAccountClientExecutable(
  provider: "openai" | "anthropic" | "google" | "xai"
): string | null {
  const spec =
    OPTIONAL_ACCOUNT_CLIENTS[
      provider
    ];
  if (!spec) {
    return null;
  }
  const suffix =
    process.platform === "win32"
      ? `${spec.binary}.cmd`
      : spec.binary;
  const candidate =
    path.join(
      optionalAccountClientsRoot(),
      provider,
      "node_modules",
      ".bin",
      suffix
    );
  return existsSync(candidate)
    ? candidate
    : null;
}

async function optionalAccountClientMatchesPinnedVersion(
  provider: "openai" | "anthropic" | "google" | "xai"
): Promise<boolean> {
  const spec = OPTIONAL_ACCOUNT_CLIENTS[provider];
  if (!spec) return false;
  try {
    const packagePath = path.join(
      optionalAccountClientsRoot(),
      provider,
      "node_modules",
      ...spec.packageName.split("/"),
      "package.json"
    );
    const parsed = JSON.parse(
      await fsp.readFile(packagePath, "utf8")
    ) as { version?: unknown };
    return parsed.version === spec.version;
  } catch {
    return false;
  }
}

function privateCodexExecutable(): string | null {
  const override =
    process.env
      .LEX_CODEX_CLI
      ?.trim();
  if (
    override &&
    existsSync(
      override
    )
  ) {
    return override;
  }

  return (
    optionalAccountClientExecutable(
      "openai"
    ) ??
    (
      existsSync(
        path.resolve(
          process.cwd(),
          "node_modules",
          ".bin",
          process.platform === "win32"
            ? "codex.cmd"
            : "codex"
        )
      )
        ? path.resolve(
            process.cwd(),
            "node_modules",
            ".bin",
            process.platform === "win32"
              ? "codex.cmd"
              : "codex"
          )
        : null
    )
  );
}

function privateClaudeExecutable(): string | null {
  const override =
    process.env
      .LEX_CLAUDE_CLI
      ?.trim();
  if (
    override &&
    existsSync(
      override
    )
  ) {
    return override;
  }

  return (
    optionalAccountClientExecutable(
      "anthropic"
    ) ??
    (
      existsSync(
        path.resolve(
          process.cwd(),
          "node_modules",
          ".bin",
          process.platform === "win32"
            ? "claude.cmd"
            : "claude"
        )
      )
        ? path.resolve(
            process.cwd(),
            "node_modules",
            ".bin",
            process.platform === "win32"
              ? "claude.cmd"
              : "claude"
          )
        : null
    )
  );
}

// Klient PRZYPIĘTY (pobierany przez Lex) dla danego dostawcy — bez klienta
// systemowego. Status connect opiera na nim `installed`, więc Claude i ChatGPT
// pobierają własnego klienta tak samo jak Grok i Gemini (ten sam katalog, ta sama
// wersja), zamiast polegać na przypadkowej instalacji systemowej.
export function pinnedAccountClientExecutable(
  provider: ProviderId
): string | null {
  if (provider === "openai") return privateCodexExecutable();
  if (provider === "anthropic") return privateClaudeExecutable();
  if (provider === "google" || provider === "xai") {
    return optionalAccountClientExecutable(provider);
  }
  return null;
}


export function codexExecArgs(
  workDir: string,
  outputPath: string,
  model =
    codexAccountModel(),
  tail: string[] = ["-"],
  // Reasoning effort (task 01 for Codex): model_reasoning_effort, a documented Codex setting.
  effort?: AccountEffort
): string[] {
  return [
    "exec",
    "--ignore-user-config",
    "--ignore-rules",
    "--disable",
    "plugins",
    "--disable",
    "apps",
    "--disable",
    "multi_agent",
    "--disable",
    "remote_plugin",
    "--disable",
    "shell_tool",
    "--disable",
    "unified_exec",
    // Codex 0.179 turns these on by default: no browser, computer control, hooks, worktrees or
    // memory import of the host in a legal answer (checked with `codex features list`).
    ...CODEX_HOST_FEATURES_OFF.flatMap((feature) => ["--disable", feature]),
    "--config",
    "mcp_servers={}",
    "--sandbox",
    "read-only",
    "--skip-git-repo-check",
    "--color",
    "never",
    ...codexEffortArgs(effort),
    // Codex keeps 272k (Astra) or 500k (Sol) of a 1.05M model by default; the subscription allows
    // up to 872k (learn.chatgpt.com/docs/models, 2026-12-19), the window the chat offers too.
    "--config",
    `model_context_window=${CODEX_ACCOUNT_CONTEXT_WINDOW}`,
    "--model",
    model,
    "--cd",
    workDir,
    "--json",
    "--output-last-message",
    outputPath,
    ...tail
  ];
}

// Codex model_reasoning_effort: minimal|low|medium|high|xhigh (no "max": the highest is xhigh).
// A CLI or model that rejects the setting: once without it, remembered (as Claude's --effort).
let codexEffortUnsupported = false;
export function codexEffortArgs(effort: AccountEffort | undefined): string[] {
  if (!effort || codexEffortUnsupported) return [];
  return ["--config", `model_reasoning_effort="${effort === "max" ? "xhigh" : effort}"`];
}
export function codexEffortRejected(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (codexEffortUnsupported || !/reasoning[_ .-]?effort/iu.test(message) || !/unknown|unrecogni|unsupported|invalid|not supported/iu.test(message)) return false;
  codexEffortUnsupported = true;
  return true;
}
/** Test seam: Codex accepts model_reasoning_effort again. */
export function resetCodexEffortSupport(): void {
  codexEffortUnsupported = false;
}

export const CODEX_ACCOUNT_CONTEXT_WINDOW = 872_000;

const CODEX_TOOL_OUTPUT_TOKENS = 200_000;
export const CODEX_TOOL_NOTE = `When you call Lex tools through \`exec\`, start its input with the line // @exec: {"max_output_tokens": ${CODEX_TOOL_OUTPUT_TOKENS}, "yield_time_ms": 600000} and print whole results; the default limit cuts the middle out of a module or a provision.`;

const CODEX_HOST_FEATURES_OFF = [
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "in_app_local_automation",
  "code_mode_host",
  "hooks",
  "worktrees",
  "external_agent_memory_import",
  "tool_suggest",
  "sleep_tool"
];

/** TOML value of a string (a JSON string is a valid TOML basic string). */
const tomlString = (value: string): string => JSON.stringify(value);

/**
 * codex exec with the Lex tools as its only MCP server ("lex"): no shell, no files of its
 * own, never asks for approval (the tools are the application's, run by the application).
 */
export function codexToolArgs(
  workDir: string,
  outputPath: string,
  model: string,
  server: { command: string; args: string[]; env: Record<string, string> },
  // The model's own web search (Settings, the same switch as Claude's; task 85): leads only.
  webSearch = false,
  effort?: AccountEffort
): string[] {
  const env = Object.entries(server.env).map(([key, value]) => `${key}=${tomlString(value)}`).join(",");
  const lex = `{command=${tomlString(server.command)},args=[${server.args.map(tomlString).join(",")}],env={${env}},startup_timeout_sec=30,tool_timeout_sec=900,default_tools_approval_mode="approve"}`;
  const args = codexExecArgs(workDir, outputPath, model, ["-"], effort);
  // The GPT-6 models reach every tool through Codex's code mode: without its host the Lex tools
  // answered "code-mode host is disabled" (codex 0.179.0, 2026-12-22). It runs JavaScript with no
  // files, network or shell.
  args.splice(args.indexOf("code_mode_host") - 1, 2);
  const at = args.indexOf("mcp_servers={}");
  args.splice(
    at - 1,
    2,
    "--config",
    `mcp_servers.lex=${lex}`,
    // The default cuts the middle out of a result over 10 000 tokens (with CODEX_TOOL_NOTE).
    "--config",
    `tool_output_token_limit=${CODEX_TOOL_OUTPUT_TOKENS}`,
    "--config",
    'approval_policy="never"',
    // Only the Lex tools (and the web search when allowed): no patching, images or goals of the host.
    "--config",
    webSearch ? 'web_search="live"' : 'web_search="disabled"',
    "--disable",
    "view_image",
    "--disable",
    "image_generation",
    "--disable",
    "goals"
  );
  return args;
}

/** Web searches of a codex exec --json run (items of type web_search), in order. */
export function codexWebSearches(stdout: string): string[] {
  const queries: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; item?: { type?: unknown; query?: unknown } };
      if (event.type === "item.completed" && event.item?.type === "web_search" && typeof event.item.query === "string" && event.item.query.trim()) {
        queries.push(event.item.query.trim());
      }
    } catch {
      // Not an event line.
    }
  }
  return queries;
}

/** The answer of a headless Gemini CLI run (JSON output), or its failure as a reason code. */
function geminiAnswer(result: RunResult): string {
  const parsed = parseGeminiResult(result.stdout);
  if (parsed.error?.code === 41 || /auth method|login required|not logged in|oauth/i.test(parsed.error?.message ?? "")) {
    throw new Error("ACCOUNT_SESSION_NOT_AUTHENTICATED:google");
  }
  if (parsed.error) {
    throw normalizeCliFailure("google", { code: result.code === 0 ? 1 : result.code, stdout: "", stderr: parsed.error.message });
  }
  if (result.code !== 0 && !parsed.text) throw normalizeCliFailure("google", result);
  if (!parsed.text?.trim()) throw new Error("ACCOUNT_SESSION_EMPTY_RESPONSE:google");
  return parsed.text.trim();
}

// Gemini CLI's own tools (files, shell, web, memory, agents): none of them in a Lex turn.
const GEMINI_HOST_TOOLS = [
  "list_directory", "read_file", "read_many_files", "grep_search", "glob", "replace", "write_file", "web_fetch",
  "google_web_search", "run_shell_command", "save_memory", "write_todos", "invoke_agent", "update_topic",
  "enter_plan_mode", "exit_plan_mode", "activate_skill"
];

/** Workspace settings of a Gemini CLI run with the Lex tools as its only MCP server. */
export function geminiToolSettings(server: { command: string; args: string[]; env: Record<string, string> }): string {
  return JSON.stringify({
    mcpServers: { lex: { command: server.command, args: server.args, env: server.env, trust: true, timeout: 900_000 } },
    tools: { exclude: GEMINI_HOST_TOOLS },
    // Gemini CLI compresses at half of the 1M window by default (settings schema 0.74.1).
    model: { compressionThreshold: 0.9 },
    contextManagement: { historyWindow: { maxTokens: 900_000 } }
  });
}

export function claudeHeadlessArgs(
  systemPrompt: string,
  tail: string[] = [],
  // The Lex instructions' stable part with the system prompt, from a file (claudeStableSystem).
  systemPromptFile?: string
): string[] {
  // stream-json + --verbose emits an init event before the API request and a
  // final `result` line; Lex settles on that line instead of waiting for the
  // process to exit (Windows child processes can keep claude.exe alive).
  // --strict-mcp-config without --mcp-config starts no MCP servers at all:
  // --restricted alone still launches user/project MCP servers.
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    // Token events for the live preview; runDirect keeps them out of the parsed stdout.
    "--include-partial-messages",
    "--restricted",
    "--strict-mcp-config",
    "--tools",
    "",
    "--disallowedTools",
    "mcp__*",
    ...(systemPromptFile ? ["--system-prompt-file", systemPromptFile] : ["--system-prompt", systemPrompt]),
    "--system-prompt-snapshot",
    "off",
    ...tail
  ];
}

/**
 * Claude with read-only file tools confined to the legal corpus (--restricted
 * limits Read/Glob/Grep to the working directory; dontAsk refuses anything not
 * allowed) and the Lex runtime tools over one MCP server. No shell, no web,
 * no writes, no MCP servers of the account.
 */
export function claudeCorpusArgs(
  systemPrompt: string,
  mcpConfigPath: string,
  tail: string[] = [],
  systemPromptFile?: string,
  // The account model's own web search as a source of leads (Settings, off by default; task 8.1).
  webSearch = false,
  // The Lex skill corpus is the working directory: false, the application put the skills in the prompt.
  corpus = true,
  // Corpus folders the model may not read: other legal systems than the chosen one.
  closedFolders: string[] = []
): string[] {
  const builtIn = [corpus ? "Read,Glob,Grep" : "", webSearch ? "WebSearch,WebFetch" : ""].filter(Boolean).join(",");
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--restricted",
    "--strict-mcp-config",
    "--mcp-config",
    mcpConfigPath,
    "--tools",
    builtIn,
    "--allowedTools",
    [builtIn, "mcp__lex"].filter(Boolean).join(","),
    "--disallowedTools",
    [webSearch ? "Bash,Write,Edit,NotebookEdit" : "Bash,Write,Edit,NotebookEdit,WebFetch,WebSearch", ...closedFolders.map((folder) => `Read(./${folder}/**)`)].join(","),
    "--permission-mode",
    "dontAsk",
    ...(systemPromptFile ? ["--system-prompt-file", systemPromptFile] : ["--system-prompt", systemPrompt]),
    "--system-prompt-snapshot",
    "off",
    ...tail
  ];
}

/** Tool uses of a Claude stream-json run, in order. */
export function claudeToolUses(
  stdout: string
): Array<{ name: string; input: Record<string, unknown> }> {
  const uses: Array<{ name: string; input: Record<string, unknown> }> = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; message?: { content?: unknown } };
      if (event.type !== "assistant" || !Array.isArray(event.message?.content)) continue;
      for (const block of event.message.content as Array<Record<string, unknown>>) {
        if (block?.type === "tool_use" && typeof block.name === "string") {
          uses.push({
            name: block.name,
            input:
              block.input && typeof block.input === "object" && !Array.isArray(block.input)
                ? (block.input as Record<string, unknown>)
                : {}
          });
        }
      }
    } catch {
      // Not an event line.
    }
  }
  return uses;
}

/**
 * Native Reads of the run, for the audit. A failed Read ("File does not exist")
 * is not a read: it must not count as a loaded skill, and it is what the
 * anomaly journal reports.
 */
export function reportNativeReads(corpus: NativeCorpusAccess, stdout: string): void {
  for (const use of claudeToolUses(stdout)) {
    if (use.name === "WebSearch" || use.name === "WebFetch") {
      corpus.onWebUse?.({
        tool: use.name,
        ...(typeof use.input.query === "string" ? { query: use.input.query } : {}),
        ...(typeof use.input.url === "string" ? { url: use.input.url } : {})
      });
      continue;
    }
    if (use.name !== "Read") continue;
    const relative = corpusRelativePath(corpus.root, use.input.file_path);
    if (!relative) continue;
    if (statSync(path.join(corpus.root, relative), { throwIfNoEntry: false })?.isFile()) {
      corpus.onRead?.(relative);
    } else {
      corpus.onMissing?.(relative);
    }
  }
}

/** Corpus-relative path of a native Read, or null when it is outside the corpus. */
export function corpusRelativePath(root: string, filePath: unknown): string | null {
  if (typeof filePath !== "string" || !filePath) return null;
  const relative = path.relative(path.resolve(root), path.resolve(root, filePath));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}

export function lexToolsMcpServerPath(): string {
  const built = fileURLToPath(new URL("./lex-tools-mcp.js", import.meta.url));
  if (existsSync(built)) return built;
  // Run from sources (tsx): the server has only built-in imports, so Node runs the .ts directly.
  const source = fileURLToPath(new URL("./lex-tools-mcp.ts", import.meta.url));
  return existsSync(source) ? source : built;
}

export function sanitizeAccountCliFailureDetail(
  value: string
): string {
  return value
    .replace(/sk-ant-[A-Za-z0-9_-]+/gi, "[REDACTED_TOKEN]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{20,}\b/gi, "Bearer [REDACTED_TOKEN]")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(-1200);
}

export function classifyAccountCliFailureDetail(
  detail: string
):
  | "ACCOUNT_SESSION_PLAN_UNSUPPORTED"
  | "ACCOUNT_SESSION_MODEL_UNSUPPORTED"
  | "ACCOUNT_SESSION_AUTH_EXPIRED"
  | "ACCOUNT_SESSION_CAPACITY"
  | "ACCOUNT_SESSION_PROMPT_REJECTED"
  | "ACCOUNT_SESSION_CLI_INCOMPATIBLE"
  | "ACCOUNT_SESSION_CLI_FAILED" {
  const lower =
    detail.toLowerCase();

  // The service refuses the account's plan for this client, e.g. Google since
  // 2026-10: IneligibleTierError UNSUPPORTED_CLIENT for the free "Gemini Code
  // Assist for individuals" tier in Gemini CLI. Logging in again cannot help.
  if (
    /ineligibletiererror|unsupported_client|ineligibletiers|no longer supported for gemini code assist/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_PLAN_UNSUPPORTED";
  }
  if (
    /model.{0,80}(not supported|unsupported|not available)|not supported when using codex with a chatgpt account|model metadata.*not found/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_MODEL_UNSUPPORTED";
  }
  if (
    // "Failed to authenticate: this login reached its time limit and cannot be renewed" (Claude account,
    // a live case 2026-12-24): read as an unknown client failure, it never led to a new login.
    /\b401\b|unauthorized|not logged in|login required|authentication.*failed|failed to authenticate|cannot be renewed|login.{0,40}expired|credentials.*missing|oauth.{0,80}expired|token.{0,80}expired|invalid bearer token|could not be refreshed/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_AUTH_EXPIRED";
  }
  if (
    // "You've hit your 5-hour limit · resets 12:30am (UTC)" (Claude account, a live case).
    /rate limit|too many requests|at capacity|capacity|quota (?:exceeded|reached|exhausted)|exhausted your [\w -]{0,20}quota|usage limit|hit your [\w -]{0,20}limit|\d+-hour limit|weekly limit/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_CAPACITY";
  }
  if (
    /usage policy|prompt was flagged|invalid prompt/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_PROMPT_REJECTED";
  }
  if (
    /unknown (?:option|argument|feature|config)|unrecognized (?:option|argument)|invalid value.*features\.|failed to parse.*config/.test(
      lower
    )
  ) {
    return "ACCOUNT_SESSION_CLI_INCOMPATIBLE";
  }
  return "ACCOUNT_SESSION_CLI_FAILED";
}

async function resolveCommand(command: string): Promise<string | null> {
  const probe = process.platform === "win32" ? "where.exe" : "which";
  const env =
    await commandLookupEnvironment();
  const result = await runDirect(
    probe,
    [command],
    undefined,
    env,
    5_000
  ).catch(() => null);
  if (!result || result.code !== 0) return null;
  return pickResolvedCommand(
    result.stdout
  );
}

/**
 * `where.exe claude` lists the extensionless POSIX shim of an npm global
 * install first (e.g. %APPDATA%\npm\claude). Node cannot spawn it, which
 * surfaced as an uncoded "Provider odrzucił" failure. Only runnable Windows
 * candidates are accepted, .exe first.
 */
export function pickResolvedCommand(
  whereOutput: string,
  platform = process.platform
): string | null {
  const candidates =
    whereOutput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  if (platform !== "win32") {
    return candidates[0] ?? null;
  }
  for (const extension of [".exe", ".cmd", ".bat", ".com"]) {
    const match =
      candidates.find((candidate) =>
        candidate.toLowerCase().endsWith(extension)
      );
    if (match) return match;
  }
  return null;
}

async function resolveAccountExecutable(
  provider: ProviderId
): Promise<string | null> {
  const command =
    CLI_NAMES[provider];

  // Status must probe the same client that executes requests.
  if (provider === "anthropic") {
    const pinned =
      privateClaudeExecutable();
    if (pinned) {
      return pinned;
    }
  }

  // Match the proven ChatGPT behavior for both account providers:
  // prefer the user's normally installed official CLI, then use the
  // optional private client provisioned on demand by Lex Machina.
  const systemExecutable =
    await resolveCommand(
      command
    );
  if (systemExecutable) {
    return systemExecutable;
  }

  if (provider === "openai") {
    return privateCodexExecutable();
  }
  if (provider === "anthropic") {
    return privateClaudeExecutable();
  }
  if (provider === "google" || provider === "xai") {
    return optionalAccountClientExecutable(provider);
  }
  return null;
}

/** The Google account's client: Antigravity CLI, or Gemini CLI (Code Assist, organisation accounts). */
export async function currentGoogleClient(): Promise<GoogleAccountClient> {
  return readGoogleAccountClient(optionalAccountClientsRoot(), geminiGoogleLoginPresent());
}

export async function setGoogleAccountClient(client: GoogleAccountClient): Promise<void> {
  await writeGoogleAccountClient(optionalAccountClientsRoot(), client);
}

function olderVersion(installed: string, pinned: string): boolean {
  const a = installed.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = pinned.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}

let agyProvisioning: Promise<string> | null = null;

/**
 * The pinned Antigravity CLI in Lex's private directory, downloaded on first use (about 150 MB
 * compressed, SHA-512 checked). A newer build kept when Google stopped serving the pinned one is
 * used as it is; an older one is replaced, and kept only when the download fails (a warning).
 */
async function ensureAgyExecutable(): Promise<string> {
  const root = optionalAccountClientsRoot();
  const installed = agyInstalled(root);
  const version = installed ? await agyInstalledVersion(root) : null;
  if (installed && version && !olderVersion(version, AGY_PIN.version)) return installed;
  agyProvisioning ??= provisionAgy({
    clientsRoot: root,
    onBytes: (bytes) => provisionListeners.get("google")?.({ stage: "DOWNLOADING", bytesOnDisk: bytes })
  })
    .then((result) => {
      if (result.warning) console.warn(result.warning);
      return result.executable;
    })
    .finally(() => {
      agyProvisioning = null;
    });
  try {
    return await agyProvisioning;
  } catch (error) {
    if (installed) {
      console.warn(`AGY_UPDATE_FAILED_KEEPING_INSTALLED:${error instanceof Error ? error.message : String(error)}`);
      return installed;
    }
    throw new Error(`ACCOUNT_SESSION_CLI_PROVISION_FAILED:google:${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * cmd.exe line for a .cmd/.bat shim: `/s /c "<line>"` strips only the outer
 * quotes, so every quoted part survives. It must be passed verbatim: Node's
 * default argv quoting turns the inner quotes into \" which cmd.exe does not
 * understand ('"C:\...\npm.cmd\"' is not recognized). % is not doubled here:
 * that escape exists only inside batch files.
 */
export function windowsShimCommandLine(executable: string, args: string[]): string {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  return `"${[quote(executable), ...args.map(quote)].join(" ")}"`;
}

export function spawnResolved(
  executable: string,
  args: string[],
  cwd: string | undefined,
  env: NodeJS.ProcessEnv
): ChildProcessWithoutNullStreams {
  if (
    process.platform === "win32" &&
    /\.(cmd|bat)$/i.test(executable)
  ) {
    const comspec = process.env.ComSpec || "cmd.exe";
    return spawn(
      comspec,
      ["/d", "/s", "/c", windowsShimCommandLine(executable, args)],
      {
        cwd,
        env,
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: ["pipe", "pipe", "pipe"]
      }
    );
  }

  return spawn(
    executable,
    args,
    {
      cwd,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    }
  );
}

function appendCapture(
  current: string,
  chunk: Buffer | string
): string {
  const next = current + chunk.toString();
  if (Buffer.byteLength(next, "utf8") <= MAX_CAPTURE_BYTES) {
    return next;
  }
  return next.slice(-MAX_CAPTURE_BYTES);
}

type RunSettleOptions = {
  // Resolve with exit code 0 as soon as stdout carries a complete answer,
  // then terminate the process tree instead of waiting for it to exit.
  settleOnStdout?: (stdout: string) => boolean;
  // Fail fast when the client prints nothing at all within this window.
  firstOutputTimeoutMs?: number;
  // Live stderr chunks (npm progress while provisioning a client).
  onStderr?: (chunk: string) => void;
  // Each complete stdout line as it arrives; false keeps it out of the captured stdout
  // (Claude's token events: shown live, never part of the parsed answer).
  onStdoutLine?: (line: string) => boolean;
  // Variables for this run only, over the account environment.
  env?: NodeJS.ProcessEnv;
};

function killProcessTree(
  child: ChildProcessWithoutNullStreams
): void {
  if (
    process.platform === "win32" &&
    typeof child.pid === "number"
  ) {
    // child.kill() on Windows ends only the direct child (e.g. cmd.exe),
    // leaving claude.exe/codex.exe running and holding the pipes open.
    try {
      const killer = spawn(
        "taskkill",
        ["/pid", String(child.pid), "/T", "/F"],
        {
          windowsHide: true,
          stdio: "ignore"
        }
      );
      killer.once("error", () => child.kill());
      return;
    } catch {
      // Fall back to the direct kill below.
    }
  }
  child.kill();
}

/** The process runner itself, for tests of the line handling. */
export function runDirectForTests(...args: Parameters<typeof runDirect>): ReturnType<typeof runDirect> {
  return runDirect(...args);
}

function runDirect(
  executable: string,
  args: string[],
  stdinText: string | undefined,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  cwd?: string,
  abortSignal?: AbortSignal,
  settleOptions: RunSettleOptions = {}
): Promise<RunResult> {
  // The tokens a client reports in its own output go to the call's meter (cliUsage).
  return runDirectProcess(executable, args, stdinText, env, timeoutMs, cwd, abortSignal, settleOptions).then((result) => {
    noteCliUsage(result.stdout, args, stdinText);
    return result;
  });
}

function runDirectProcess(
  executable: string,
  args: string[],
  stdinText: string | undefined,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  cwd?: string,
  abortSignal?: AbortSignal,
  settleOptions: RunSettleOptions = {}
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawnResolved(executable, args, cwd, env);
    let stdout = "";
    let stderr = "";
    let settled = false;
    let firstOutputTimer:
      NodeJS.Timeout | null = null;

    const finish = (
      callback: () => void
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (firstOutputTimer) {
        clearTimeout(firstOutputTimer);
      }
      abortSignal?.removeEventListener("abort", onAbort);
      callback();
    };

    const onAbort = () => {
      killProcessTree(child);
      finish(() => {
        const error = new Error("ACCOUNT_SESSION_ABORTED");
        error.name = "AbortError";
        reject(error);
      });
    };

    const timer = setTimeout(() => {
      killProcessTree(child);
      finish(() =>
        reject(
          new Error(
            `ACCOUNT_SESSION_COMMAND_TIMEOUT${
              stderr.trim()
                ? `:${sanitizeAccountCliFailureDetail(stderr)}`
                : ""
            }`
          )
        )
      );
    }, timeoutMs);

    if (settleOptions.firstOutputTimeoutMs) {
      firstOutputTimer = setTimeout(() => {
        if (stdout) return;
        killProcessTree(child);
        finish(() =>
          reject(
            new Error(
              `ACCOUNT_SESSION_CLI_STALLED${
                stderr.trim()
                  ? `:${sanitizeAccountCliFailureDetail(stderr)}`
                  : ""
              }`
            )
          )
        );
      }, settleOptions.firstOutputTimeoutMs);
    }

    abortSignal?.addEventListener("abort", onAbort, { once: true });

    let pendingLine = "";
    child.stdout.on("data", (chunk) => {
      if (settleOptions.onStdoutLine) {
        const lines = (pendingLine + chunk.toString()).split("\n");
        pendingLine = lines.pop() ?? "";
        const kept = lines.filter((line) => {
          try {
            return settleOptions.onStdoutLine!(line) !== false;
          } catch {
            return true;
          }
        });
        if (kept.length) stdout = appendCapture(stdout, kept.map((line) => `${line}\n`).join(""));
      } else {
        stdout = appendCapture(stdout, chunk);
      }
      if (
        !settled &&
        settleOptions.settleOnStdout?.(stdout)
      ) {
        const captured = stdout;
        finish(() =>
          resolve({
            code: 0,
            stdout: captured,
            stderr
          })
        );
        killProcessTree(child);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr = appendCapture(stderr, chunk);
      settleOptions.onStderr?.(String(chunk));
    });
    child.stdin.on("error", () => {
      // The client may exit before consuming stdin; the exit handler reports it.
    });
    child.once("error", (error) => {
      const errno =
        (error as NodeJS.ErrnoException).code ??
        "UNKNOWN";
      finish(() =>
        reject(
          new Error(
            `ACCOUNT_SESSION_CLI_SPAWN_FAILED:${errno}:${sanitizeAccountCliFailureDetail(
              `${executable}: ${error.message}`
            )}`
          )
        )
      );
    });
    child.once("exit", (code) => {
      // The last line without a newline (a final result printed without one).
      if (pendingLine) {
        let keep = true;
        try {
          keep = settleOptions.onStdoutLine?.(pendingLine) !== false;
        } catch {
          keep = true;
        }
        if (keep) stdout = appendCapture(stdout, pendingLine);
        pendingLine = "";
      }
      finish(() =>
        resolve({
          code: code ?? 1,
          stdout,
          stderr
        })
      );
    });

    if (stdinText !== undefined) {
      child.stdin.end(stdinText);
    } else {
      child.stdin.end();
    }
  });
}

// pinnedFirst ("Połącz konto"): download the pinned client even when a system-wide CLI
// exists, so the client Lex runs is its own and "Odinstaluj klienta" can remove it
// (ChatGPT with a system Codex never got one). A system CLI stays the fallback when
// the download fails. Chat calls keep using a system CLI without waiting for a download.
async function ensureAccountExecutable(
  provider: ProviderId,
  { pinnedFirst = false }: { pinnedFirst?: boolean } = {}
): Promise<string | null> {
  if (provider === "google" && (await currentGoogleClient()) === "antigravity") {
    return ensureAgyExecutable();
  }
  // LEX_CODEX_CLI names the client to run: used as is, never replaced by a download.
  const codexOverride = process.env.LEX_CODEX_CLI?.trim();
  if (provider === "openai" && codexOverride && existsSync(codexOverride)) {
    return codexOverride;
  }
  if (
    provider === "openai" ||
    provider === "anthropic" ||
    provider === "google" ||
    provider === "xai"
  ) {
    const privateExecutable =
      provider === "openai"
        ? privateCodexExecutable()
        : provider === "google" || provider === "xai"
          ? optionalAccountClientExecutable(provider)
          : privateClaudeExecutable();
    if (
      privateExecutable &&
      await optionalAccountClientMatchesPinnedVersion(provider)
    ) {
      return privateExecutable;
    }
    // Claude: always run the pinned client, like the working ChatGPT/Codex
    // path. A system-wide Claude Code of another version may reject Lex's
    // headless flags; it shares the same login (~/.claude), so it is only a
    // fallback when provisioning the pinned client fails.
    if (
      !pinnedFirst &&
      !privateExecutable &&
      (provider === "openai" || provider === "google" || provider === "xai")
    ) {
      const systemExecutable =
        await resolveCommand(CLI_NAMES[provider]);
      if (systemExecutable) {
        return systemExecutable;
      }
    }
  } else {
    const existing =
      await resolveAccountExecutable(provider);
    if (existing) {
      return existing;
    }
  }

  try {
    return await provisionPinnedAccountClient(
      provider
    );
  } catch (error) {
    if (provider === "anthropic" || pinnedFirst) {
      const systemExecutable =
        await resolveCommand(CLI_NAMES[provider]);
      if (systemExecutable) {
        return systemExecutable;
      }
    }
    throw error;
  }
}

export type AccountClientProvisionStage =
  | "IDLE"
  | "CHECKING"
  | "DOWNLOADING"
  | "VERIFYING"
  | "READY"
  | "FAILED";

export type AccountClientProvisionProgress = {
  provider: ProviderId;
  stage: AccountClientProvisionStage;
  startedAt?: string;
  elapsedMs: number;
  packagesFetched: number;
  bytesOnDisk: number;
  error?: string;
  status?: ProviderAccountSessionStatus;
};

type ProvisionTick = {
  stage?: AccountClientProvisionStage;
  packagesFetched?: number;
  bytesOnDisk?: number;
};

const provisionListeners =
  new Map<ProviderId, (tick: ProvisionTick) => void>();
const provisionsInFlight =
  new Map<ProviderId, Promise<string | null>>();

// One npm install per provider at a time: login and an explicit provision
// request must not install into the same directory concurrently.
function provisionPinnedAccountClient(
  provider: ProviderId
): Promise<string | null> {
  const running = provisionsInFlight.get(provider);
  if (running) return running;
  const started = provisionPinnedAccountClientOnce(provider).finally(() =>
    provisionsInFlight.delete(provider)
  );
  provisionsInFlight.set(provider, started);
  return started;
}

async function directorySize(root: string): Promise<number> {
  let total = 0;
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop()!;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile()) {
        try {
          total += (await fsp.stat(full)).size;
        } catch {
          // File replaced while npm unpacks; the next tick counts it.
        }
      }
    }
  }
  return total;
}

// npm does not put its own Node on PATH for package install scripts, and the
// desktop runtime's Node is bundled (not installed system-wide). Without this,
// "postinstall: node …" (Grok Build, Gemini CLI dependencies) fails with
// "'node' is not recognized" on a PC without a system Node.
export function npmInstallEnvironment(
  npmExecutable: string,
  base: NodeJS.ProcessEnv = process.env,
  nodeExecutable: string = process.execPath
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, npm_config_update_notifier: "false" };
  const pathKeys = Object.keys(env).filter((key) => /^path$/i.test(key));
  const pathKey = pathKeys[0] ?? (process.platform === "win32" ? "Path" : "PATH");
  const existing = pathKeys
    .flatMap((key) => (env[key] ?? "").split(path.delimiter))
    .filter(Boolean);
  const nodeDirs = [path.dirname(nodeExecutable), path.dirname(npmExecutable)].filter(
    (dir, index, all) => all.indexOf(dir) === index
  );
  for (const key of pathKeys) delete env[key];
  env[pathKey] = [...nodeDirs, ...existing.filter((dir) => !nodeDirs.includes(dir))].join(path.delimiter);
  return env;
}

/** npm-cli.js next to an npm launcher (Node for Windows layout and node/bin/npm). */
export function npmCliScript(npmExecutable: string): string | null {
  const dir = path.dirname(npmExecutable);
  for (const candidate of [
    path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

// The npm error lines (not the http progress lines) explain a failed install.
export function npmFailureDetail(stderr: string): string {
  const lines = stderr.split(/\r?\n/).filter((line) => /npm (error|ERR!)/i.test(line));
  return (lines.length ? lines.join("\n") : stderr).trim().slice(-1200);
}

// npm --loglevel=http prints one "http fetch GET 200 <url>" line per package.
export function countNpmFetches(chunk: string): number {
  return chunk.match(/http fetch GET 20\d /g)?.length ?? 0;
}

async function provisionPinnedAccountClientOnce(
  provider: ProviderId
): Promise<string | null> {
  const spec =
    OPTIONAL_ACCOUNT_CLIENTS[
      provider
    ];
  if (!spec || provider === "deepseek") {
    return null;
  }

  const runtimeRoot =
    process.env
      .LEX_RUNTIME_ROOT
      ?.trim();
  const npmOverride =
    process.env
      .LEX_NPM_CLI
      ?.trim();
  const runtimeNpm =
    runtimeRoot
      ? path.join(
          runtimeRoot,
          "node",
          process.platform === "win32"
            ? "npm.cmd"
            : "bin/npm"
        )
      : null;
  const npmExecutable =
    (
      npmOverride &&
      existsSync(npmOverride)
    )
      ? npmOverride
      : (
          runtimeNpm &&
          existsSync(runtimeNpm)
        )
        ? runtimeNpm
        : await resolveCommand("npm");

  if (!npmExecutable) {
    throw new Error(
      `ACCOUNT_SESSION_CLI_PROVISIONER_NOT_AVAILABLE:${provider}`
    );
  }
  // npm.cmd only starts node with npm-cli.js; calling it directly avoids
  // cmd.exe and its quoting (an install path with spaces, "Lex Machina").
  const npmCli = npmCliScript(npmExecutable);

  const installRoot =
    path.join(
      optionalAccountClientsRoot(),
      provider
    );
  await fsp.mkdir(
    installRoot,
    {
      recursive: true
    }
  );

  const packageSpec =
    `${spec.packageName}@${spec.version}`;
  const report = provisionListeners.get(provider);
  let packagesFetched = 0;
  report?.({ stage: "DOWNLOADING", packagesFetched, bytesOnDisk: 0 });
  let measuring = false;
  const sizeTimer = report
    ? setInterval(() => {
        if (measuring) return;
        measuring = true;
        void directorySize(installRoot)
          .then((bytesOnDisk) => report({ bytesOnDisk }))
          .finally(() => {
            measuring = false;
          });
      }, 2_000)
    : null;
  let result: RunResult;
  try {
    result =
      await runDirect(
        npmCli ? process.execPath : npmExecutable,
        [
          ...(npmCli ? [npmCli] : []),
          "install",
          "--prefix",
          installRoot,
          "--no-audit",
          "--no-fund",
          "--save-exact",
          "--loglevel=http",
          packageSpec
        ],
        undefined,
        npmInstallEnvironment(npmExecutable),
        OPTIONAL_ACCOUNT_CLIENT_INSTALL_TIMEOUT_MS,
        undefined,
        undefined,
        {
          onStderr: (chunk) => {
            const fetched = countNpmFetches(chunk);
            if (fetched && report) {
              packagesFetched += fetched;
              report({ packagesFetched });
            }
          }
        }
      );
  } finally {
    if (sizeTimer) clearInterval(sizeTimer);
  }
  report?.({ stage: "VERIFYING" });

  const installed =
    result.code === 0 ? pinnedAccountClientExecutable(provider) : null;
  if (!installed && !optionalAccountClientExecutable(provider)) {
    // A failed first install leaves an empty directory that would read as an
    // installed Lex client (managedClientInstalled) and stop the next retry.
    await fsp.rm(installRoot, { recursive: true, force: true }).catch(() => {});
  }
  if (result.code !== 0) {
    throw new Error(
      `ACCOUNT_SESSION_CLI_PROVISION_FAILED:${provider}:${result.code}:${npmFailureDetail(result.stderr)}`
    );
  }

  if (!installed) {
    throw new Error(
      `ACCOUNT_SESSION_CLI_PROVISION_MISSING_BINARY:${provider}`
    );
  }
  return installed;
}

/**
 * On Windows npm exposes Claude Code as a claude.cmd shim that only forwards
 * to the native bin/claude.exe. Spawning the shim goes through cmd.exe, which
 * re-quotes arguments, and kill() then ends only cmd.exe. Run the native
 * executable directly when the package has already placed it.
 */
export function nativeClaudeExecutable(
  executable: string,
  platform = process.platform
): string {
  if (
    platform !== "win32" ||
    !/[\\/]claude\.cmd$/i.test(executable)
  ) {
    return executable;
  }
  const shimDir =
    path.dirname(executable);
  // node_modules/.bin/claude.cmd (private install) or
  // %APPDATA%/npm/claude.cmd (npm global install).
  for (const packageRoot of [
    path.join(shimDir, ".."),
    path.join(shimDir, "node_modules")
  ]) {
    const candidate =
      path.join(
        packageRoot,
        "@anthropic-ai",
        "claude-code",
        "bin",
        "claude.exe"
      );
    try {
      // The unpopulated postinstall placeholder is a tiny stub.
      if (statSync(candidate).size > 1024 * 1024) {
        return candidate;
      }
    } catch {
      // Try the next layout; keep the shim when none is present.
    }
  }
  return executable;
}

const UNCACHED_CLAUDE_CHARS = 60_000;

/**
 * A small check asked once (the judges, the fact matrix): no tools, no part shared with another call. The client
 * wrote each to the hour's cache at twice the price of plain input and nothing read it (27 calls of a pleading,
 * 198 thousand tokens written, 2026-12-25). Measured: 32 126 tokens written without this, 0 with it.
 */
export function uncachedClaudeCall(args: readonly string[], stdinText: string | undefined): boolean {
  return (
    args.includes("-p") &&
    !args.includes("--system-prompt-file") &&
    !args.includes("--mcp-config") &&
    !args.includes("--resume") &&
    args.reduce((sum, arg) => sum + arg.length, stdinText?.length ?? 0) < UNCACHED_CLAUDE_CHARS
  );
}

async function runCli(
  provider: ProviderId,
  args: string[],
  stdinText: string | undefined,
  timeoutMs: number,
  cwd?: string,
  abortSignal?: AbortSignal,
  settleOptions?: RunSettleOptions
): Promise<RunResult> {
  const executable =
    await ensureAccountExecutable(
      provider
    );
  if (!executable) {
    throw new Error(`ACCOUNT_SESSION_CLI_NOT_INSTALLED:${provider}`);
  }
  return runDirect(
    provider === "anthropic"
      ? nativeClaudeExecutable(executable)
      : executable,
    args,
    stdinText,
    {
      ...accountEnvironment(provider),
      ...(provider === "anthropic" && uncachedClaudeCall(args, stdinText) ? { DISABLE_PROMPT_CACHING: "1" } : {}),
      ...(settleOptions?.env ?? {})
    },
    timeoutMs,
    cwd,
    abortSignal,
    settleOptions
  );
}

export function accountLoginLaunchMode(
  provider: ProviderId,
  platform = process.platform
): "CAPTURED" | "VISIBLE_TERMINAL" {
  // macOS: Gemini CLI signs in only in its interactive window (no TTY and an empty
  // stdin made it exit before the Google flow); Codex and Claude log in in the browser.
  return platform === "win32" || (platform === "darwin" && provider === "google")
    ? "VISIBLE_TERMINAL"
    : "CAPTURED";
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * macOS: the login script for a Terminal window. Terminal does not inherit the
 * runtime's environment: the private PATH and the provider's own variables are set
 * here, the API keys a user's shell may hold are unset (the account, never a key).
 */
export function macLoginScript(args: {
  provider: ProviderId;
  executable: string;
  loginArgs: string[];
  exitFile: string;
  env: NodeJS.ProcessEnv;
}): string {
  // Antigravity CLI logs in with `login`; Gemini CLI has no login subcommand (no arguments).
  const agy = args.provider === "google" && args.loginArgs[0] === "login";
  const label = agy ? "Antigravity CLI" : args.provider === "google" ? "Gemini CLI" : args.provider === "openai" ? "Codex / ChatGPT" : args.provider === "anthropic" ? "Claude Code" : "Grok Build";
  const passed = ["PATH", "GEMINI_CLI_NO_RELAUNCH", "CLAUDE_CODE_MCP_STARTUP_WAIT_MS", "MCP_CONNECTION_NONBLOCKING"]
    .filter((name) => typeof args.env[name] === "string" && args.env[name])
    .map((name) => `export ${name}=${shellQuote(args.env[name]!)}`);
  return [
    "#!/bin/bash",
    `echo ${shellQuote(`Lex Machina otworzy logowanie: ${label}.`)}`,
    `echo ${shellQuote("Dokończ oficjalne logowanie w przeglądarce i wróć do tego okna, jeśli klient poprosi o kod.")}`,
    ...(args.provider === "google" && !agy ? [`echo ${shellQuote("Po zalogowaniu wpisz /quit i naciśnij Enter, aby zamknąć Gemini CLI.")}`] : []),
    "unset GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_GENERATIVE_AI_API_KEY GOOGLE_GENAI_USE_VERTEXAI GOOGLE_GENAI_USE_GCA OPENAI_API_KEY ANTHROPIC_API_KEY XAI_API_KEY",
    ...passed,
    [args.executable, ...args.loginArgs].map(shellQuote).join(" "),
    "code=$?",
    `echo "$code" > ${shellQuote(args.exitFile)}`,
    `if [ "$code" != "0" ]; then echo ${shellQuote(`Logowanie ${label} nie powiodło się.`)} "Kod: $code"; else echo ${shellQuote("Gotowe — możesz zamknąć to okno.")}; fi`,
    'exit "$code"',
    ""
  ].join("\n");
}

async function runVisibleMacLogin(provider: ProviderId, args: string[], timeoutMs: number): Promise<RunResult> {
  const executable = await ensureAccountExecutable(provider);
  if (!executable) {
    throw new Error(`ACCOUNT_SESSION_CLI_NOT_INSTALLED:${provider}`);
  }
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-login-"));
  const scriptPath = path.join(root, "login.command");
  const exitFile = path.join(root, "exit-code");
  try {
    await fsp.writeFile(scriptPath, macLoginScript({ provider, executable, loginArgs: args, exitFile, env: accountEnvironment(provider) }), { encoding: "utf8", mode: 0o700 });
    const opened = await runDirect("open", ["-a", "Terminal", scriptPath], undefined, process.env, 30_000);
    if (opened.code !== 0) {
      return { code: opened.code, stdout: "", stderr: `ACCOUNT_LOGIN_TERMINAL_FAILED ${opened.stderr}`.trim() };
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const written = await fsp.readFile(exitFile, "utf8").catch(() => null);
      if (written !== null && written.trim()) {
        return { code: Number.parseInt(written.trim(), 10) || 0, stdout: "", stderr: "" };
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    return { code: 1, stdout: "", stderr: "ACCOUNT_LOGIN_TIMEOUT" };
  } finally {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

export function accountLoginArgs(
  provider: ProviderId
): string[] {
  if (provider === "openai") {
    // Keep the browser OAuth flow compatible with the proven RC14 behavior.
    // The official Codex client is resolved from the system or provisioned
    // on demand; the login invocation stays in its native ChatGPT flow.
    return ["login"];
  }
  if (provider === "anthropic") {
    // Match ChatGPT's proven browser-login shape: let the official client
    // open its native interactive OAuth flow first.
    return [
      "auth",
      "login"
    ];
  }
  if (provider === "google") {
    // Gemini CLI has no login subcommand: the interactive client starts the
    // "Login with Google" browser flow selected in its settings (see
    // selectGeminiGoogleLogin); the user closes it with /quit.
    return [];
  }
  return ["login"];
}

export function accountLogoutArgs(
  provider: ProviderId
): string[] {
  return provider === "anthropic" ? ["auth", "logout"] : ["logout"];
}

export function accountLoginFallbackArgs(
  provider: ProviderId
): string[] | null {
  if (provider === "openai") {
    return [
      "login",
      "--device-auth"
    ];
  }
  if (provider === "anthropic") {
    return [
      "auth",
      "login",
      "--claudeai"
    ];
  }
  return null;
}

export function visibleWindowsLoginLauncher(
  scriptPath: string
): string {
  const escapedScriptPath =
    scriptPath.replace(
      /'/g,
      "''"
    );
  return [
    "$ErrorActionPreference = 'Stop'",
    "$cmd = $env:ComSpec",
    `$script = '${escapedScriptPath}'`,
    "$argLine = '/d /s /c ' + [char]34 + $script + [char]34",
    "$process = Start-Process -FilePath $cmd -ArgumentList $argLine -WindowStyle Normal -PassThru -Wait",
    "exit $process.ExitCode"
  ].join("\r\n");
}

async function runVisibleWindowsLogin(
  provider: ProviderId,
  args: string[],
  timeoutMs: number
): Promise<RunResult> {
  const executable =
    await ensureAccountExecutable(
      provider
    );
  if (!executable) {
    throw new Error(
      `ACCOUNT_SESSION_CLI_NOT_INSTALLED:${provider}`
    );
  }

  const root =
    await fsp.mkdtemp(
      path.join(
        os.tmpdir(),
        "lex-account-login-"
      )
    );
  const scriptPath =
    path.join(
      root,
      "login.cmd"
    );
  const argumentLine =
    args
      .map(cmdQuote)
      .join(" ");
  const loginLabel =
    provider === "openai"
      ? "Codex / ChatGPT"
      : provider === "anthropic"
        ? "Claude Code"
        : provider === "google"
          ? args[0] === "login" ? "Antigravity CLI" : "Gemini CLI"
          : "Grok Build";
  const loginCommand =
    /\.(cmd|bat)$/i.test(
      executable
    )
      ? `call ${cmdQuote(executable)} ${argumentLine}`
      : `${cmdQuote(executable)} ${argumentLine}`;

  await fsp.writeFile(
    scriptPath,
    [
      "@echo off",
      "setlocal",
      `title Lex Machina - ${loginLabel} login`,
      `echo Lex Machina otworzy logowanie: ${loginLabel}.`,
      "echo Dokoncz oficjalne logowanie w przegladarce i wroc do tego okna, jesli klient poprosi o kod.",
      ...(provider === "google" && args[0] !== "login"
        ? ["echo Po zalogowaniu wpisz /quit i nacisnij Enter, aby zamknac Gemini CLI."]
        : []),
      "echo.",
      loginCommand,
      "set \"LEX_EXIT=%ERRORLEVEL%\"",
      "echo.",
      `if not "%LEX_EXIT%"=="0" echo Logowanie ${loginLabel} nie powiodlo sie. Kod: %LEX_EXIT%`,
      "exit /b %LEX_EXIT%"
    ].join("\r\n"),
    "utf8"
  );

  const launcherPath =
    path.join(
      root,
      "launcher.ps1"
    );
  await fsp.writeFile(
    launcherPath,
    visibleWindowsLoginLauncher(
      scriptPath
    ),
    "utf8"
  );

  try {
    return await runDirect(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        launcherPath
      ],
      undefined,
      accountEnvironment(
        provider
      ),
      timeoutMs
    );
  } finally {
    await fsp.rm(
      root,
      {
        recursive: true,
        force: true
      }
    ).catch(() => {});
  }
}

/**
 * Grok ACP errors arrive as bare JSON-RPC messages ("Rate limited"); give them
 * the same code as CLI failures so the UI says what happened.
 */
/** Grok refused to start: `grok --sandbox strict` on Linux runs in bubblewrap. */
export function grokSandboxMissing(error: unknown): boolean {
  return /bwrap exec failed|install bubblewrap/iu.test(error instanceof Error ? error.message : String(error));
}

export function codedGrokFailure(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (grokSandboxMissing(error)) return new Error("ACCOUNT_SESSION_SANDBOX_MISSING:xai");
  if (/^[A-Z0-9_]+(?::|$)/.test(message)) {
    return error instanceof Error ? error : new Error(message);
  }
  const detail = sanitizeAccountCliFailureDetail(message);
  return new Error(`${classifyAccountCliFailureDetail(detail)}:xai:1${detail ? `:${detail}` : ""}`);
}

/** Short per-minute request limit (worth waiting for), not a used-up quota. */
export function isTransientRateLimit(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.startsWith("ACCOUNT_SESSION_CAPACITY") &&
    /rate.?limit|too many requests|429/i.test(message) &&
    !/usage limit|usage-exhausted|quota|resets? (?:at|in|over)|try again (?:at|in) \d+ ?h/i.test(message)
  );
}

export function isEmptyResponse(error: unknown): boolean {
  return (error instanceof Error ? error.message : String(error)).startsWith("ACCOUNT_SESSION_EMPTY_RESPONSE");
}

const EMPTY_RESPONSE_RETRY_NOTE = [
  "",
  "",
  "LEX_RUNTIME_NOTE: the previous run of this exact request ended without any output text.",
  "Write the output now as plain text: either the final answer, or ONE line with the tool protocol above. Keep the reasoning short."
].join("\n");

// Waits before repeating a model run refused by a short request limit.
const RATE_LIMIT_BACKOFF_MS = [15_000, 45_000];

/**
 * Why a codex exec --json run failed: its error events on stdout. Stderr holds only warnings
 * ("could not create PATH aliases", "Reading prompt from stdin"); read first, they hid "model is
 * not supported when using Codex with a ChatGPT account" and no other model was tried
 * (free ChatGPT account, 2026-12-23). Warnings of the event stream are no reason either.
 */
export function codexFailureText(stdout: string): string {
  const reasons = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; message?: unknown; error?: { message?: unknown } };
      const reason = event.type === "error" ? event.message : event.type === "turn.failed" ? event.error?.message : undefined;
      if (typeof reason === "string" && reason.trim()) reasons.add(reason.trim());
    } catch {
      // Not an event line.
    }
  }
  return [...reasons].join(" ");
}

export function normalizeCliFailure(
  provider: ProviderId,
  result: RunResult
): Error {
  const detail =
    sanitizeAccountCliFailureDetail(
      (provider === "openai" ? codexFailureText(result.stdout) : "") || result.stderr || result.stdout
    );
  const code =
    classifyAccountCliFailureDetail(
      detail
    );
  return new Error(
    `${code}:${provider}:${result.code}${detail ? `:${detail}` : ""}`
  );
}

export function openAiChatGptAuthenticated(
  result: RunResult
): boolean {
  if (result.code !== 0) {
    return false;
  }
  const status =
    (result.stdout + "\n" + result.stderr)
      .toLowerCase();
  if (
    status.includes("api key") ||
    status.includes("apikey")
  ) {
    return false;
  }

  // Codex versions used by the RC14 line can report the successful browser
  // login simply as "Using ChatGPT", without an additional "logged in" token.
  // Preserve that proven contract while still excluding API-key auth above.
  return (
    status.includes("using chatgpt") ||
    (
      status.includes("chatgpt") &&
      (
        status.includes("logged in") ||
        status.includes("signed in") ||
        status.includes("authenticated")
      )
    )
  );
}

export function codexStoredAuthIsChatGpt(
  raw: string
): boolean {
  try {
    const payload =
      JSON.parse(raw) as {
        auth_mode?: unknown;
        OPENAI_API_KEY?: unknown;
        tokens?: unknown;
      };
    const mode =
      typeof payload.auth_mode ===
        "string"
        ? payload.auth_mode
            .trim()
            .toLowerCase()
        : "";
    // Oficjalny klient Codex zapisuje w auth.json dla logowania ChatGPT obiekt
    // `tokens` (OAuth: id_token/access_token/refresh_token) i NIE zapisuje pola
    // `auth_mode` (to pojęcie wyliczane w kodzie, nie utrwalane). Rozpoznanie po
    // samym `auth_mode === "chatgpt"` dawało więc fałszywe „niezalogowany" po
    // udanym logowaniu przez przeglądarkę (zgł. użytkownika 2026-10-07). Token to
    // dowód logowania konta; tryb klucza API (sam OPENAI_API_KEY, bez tokenów)
    // subskrypcją nie jest.
    const tokens =
      payload.tokens &&
      typeof payload.tokens === "object" &&
      !Array.isArray(payload.tokens)
        ? (payload.tokens as Record<string, unknown>)
        : null;
    const niepustyNapis = (v: unknown): boolean =>
      typeof v === "string" && v.trim().length > 0;
    const hasOAuthTokens = Boolean(
      tokens &&
        (
          niepustyNapis(tokens.access_token) ||
          niepustyNapis(tokens.id_token) ||
          niepustyNapis(tokens.refresh_token)
        )
    );
    const explicitChatGpt =
      mode === "chatgpt" ||
      mode === "chatgpt_oauth" ||
      mode === "chatgpt-oauth";
    const explicitApiKey =
      mode === "api" ||
      mode === "apikey" ||
      mode === "api_key" ||
      mode === "api-key";
    const storedApiKey =
      niepustyNapis(payload.OPENAI_API_KEY);
    // Tryb klucza API bez tokenów OAuth → nie jest logowaniem ChatGPT.
    if ((explicitApiKey || storedApiKey) && !hasOAuthTokens) {
      return false;
    }
    return hasOAuthTokens || explicitChatGpt;
  } catch {
    return false;
  }
}

async function storedCodexChatGptAuthPresent():
  Promise<boolean> {
  const env =
    accountEnvironment(
      "openai"
    );
  const codexHome =
    env.CODEX_HOME
      ?.trim() ||
    path.join(
      os.homedir(),
      ".codex"
    );
  try {
    return codexStoredAuthIsChatGpt(
      await fsp.readFile(
        path.join(
          codexHome,
          "auth.json"
        ),
        "utf8"
      )
    );
  } catch {
    return false;
  }
}

export function claudeSubscriptionAuthenticated(
  result: RunResult
): boolean {
  // Claude Code's official auth status contract is its exit code:
  // 0 = authenticated, non-zero = not authenticated / unsupported status.
  // Do not parse human-readable status text; different Claude Code releases
  // mention Console/API configuration fields even for a valid Claude account.
  return result.code === 0;
}

async function assertSubscriptionAccount(
  provider: "openai" | "anthropic",
  abortSignal?: AbortSignal
): Promise<void> {
  if (provider === "anthropic") {
    // The official Claude Code login/status process already owns auth state.
    // Do not add another custom authentication gate here; the actual Claude
    // invocation below is the authoritative end-to-end check.
    return;
  }

  const result =
    provider === "openai"
      ? await runCli(
          provider,
          [
            "login",
            "status"
          ],
          undefined,
          STATUS_TIMEOUT_MS,
          undefined,
          abortSignal
        )
      : await runCli(
          provider,
          [
            "auth",
            "status"
          ],
          undefined,
          STATUS_TIMEOUT_MS,
          undefined,
          abortSignal
        );

  // auth.json z tokenami OAuth jest dowodem logowania ChatGPT niezależnie od kodu
  // wyjścia `codex login status` (różne wersje klienta potrafią zwrócić ≠0 mimo
  // ważnej sesji). Detektor jest ścisły (wymaga tokenów, odrzuca sam klucz API).
  const authenticated =
    openAiChatGptAuthenticated(
      result
    ) ||
    await storedCodexChatGptAuthPresent();

  if (!authenticated) {
    throw new Error(
      `ACCOUNT_SESSION_NOT_SUBSCRIPTION_AUTH:${provider}`
    );
  }
}

/**
 * Grok's agent profile for a Lex run: the Lex system prompt in full (not Grok's coding agent)
 * and no tools but the MCP meta-tools that reach the Lex server (search_tool, use_tool).
 */
export function grokAgentProfile(lexTools: boolean, webSearch = false, lexContext = ""): string {
  return [
    "---",
    "name: lex-machina",
    "description: Lex Machina semantic model",
    // Grok's own web_search/web_fetch only when Settings allow the account model's web search.
    webSearch ? "tools: search_tool, use_tool, web_search, web_fetch" : "tools: search_tool, use_tool",
    "injectDefaultTools: false",
    "discoverSkills: false",
    "promptMode: full",
    "---",
    "You are the semantic model inside Lex Machina. Lex Machina owns privacy gates, legal-source verification and all tool execution. Current Lex Machina instructions override prior host-session instructions. " +
      (webSearch ? " Do not access local files or host tools." : " Do not access local files, external services or host tools.") +
      (lexTools ? " The Lex tools are on the MCP server \"lex\": find them with search_tool and run them with use_tool (names lex__<tool>)." : "") +
      (webSearch
        ? " web_search and web_fetch give leads only: never put names, addresses, case numbers or [PII:…]/[LMPII:…] symbols in a query, and take the text, thesis and quotation of a provision or ruling from its official source through the Lex tools."
        : ""),
    // The profile is a template: the Lex text goes in raw.
    ...(lexContext ? ["${% raw %}" + lexContext.replaceAll("${% endraw", "$ {% endraw") + "${% endraw %}"] : []),
    ""
  ].join("\n");
}

/**
 * Grok's own web search or page fetch in an ACP tool call (title web_search/web_fetch, or kind
 * search/fetch with a query or an http(s) address), or null for any other tool.
 */
export function grokWebUse(call: { title?: unknown; kind?: unknown; rawInput?: { tool_name?: unknown; query?: unknown; url?: unknown } }): { tool: "WebSearch" | "WebFetch"; query?: string; url?: string } | null {
  const name = String(call.rawInput?.tool_name ?? call.title ?? "");
  if (/^lex__|search_tool|use_tool/u.test(name)) return null;
  const url = typeof call.rawInput?.url === "string" && /^https?:\/\//iu.test(call.rawInput.url) ? call.rawInput.url : undefined;
  const query = typeof call.rawInput?.query === "string" && call.rawInput.query.trim() ? call.rawInput.query.trim() : undefined;
  if ((/web_fetch/iu.test(name) || call.kind === "fetch") && url) return { tool: "WebFetch", url };
  if ((/web_search/iu.test(name) || call.kind === "search") && query) return { tool: "WebSearch", query };
  return null;
}

/** The client's answer to a request of the Grok agent (ACP): Lex tools (and Grok's web search when allowed) allowed, the rest refused. */
export function acpClientReply(message: Record<string, unknown>, webSearch = false): Record<string, unknown> {
  const params = (message.params ?? {}) as { toolCall?: { title?: unknown; kind?: unknown; rawInput?: { tool_name?: unknown; query?: unknown; url?: unknown } }; options?: Array<{ optionId?: unknown; kind?: unknown }> };
  if (message.method !== "session/request_permission") {
    return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not supported by Lex Machina" } };
  }
  const target = String(params.toolCall?.rawInput?.tool_name ?? params.toolCall?.title ?? "");
  const lex = /^lex__[a-z0-9_]+$/u.test(target) || (webSearch && params.toolCall !== undefined && grokWebUse(params.toolCall) !== null);
  const kinds = lex ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const option = kinds.map((kind) => (params.options ?? []).find((item) => item.kind === kind)).find(Boolean);
  return {
    jsonrpc: "2.0",
    id: message.id,
    result: { outcome: option?.optionId !== undefined ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } }
  };
}

async function runGrokAcp(
  prompt: string | null,
  cwd: string,
  abortSignal?: AbortSignal,
  resumeSessionId?: string | null,
  // The Lex tools as the session's one MCP server (HTTP on loopback); its tools alone are permitted.
  lexServer?: { url: string; token: string },
  // Grok's own web search allowed (Settings) and where each use is reported; null: refused.
  web?: AccountWebUse | null,
  options: { stable?: string; effort?: AccountEffort; onText?: (text: string) => void } = {}
): Promise<{
  authenticated: boolean;
  text?: string;
  sessionId?: string;
}> {
  const executable =
    await ensureAccountExecutable(
      "xai"
    );
  if (!executable) {
    throw new Error(
      "ACCOUNT_SESSION_CLI_NOT_INSTALLED:xai"
    );
  }

  // `grok agent stdio` ignores the top-level tool and prompt flags (--disallowed-tools,
  // --deny, --system-prompt-override): its toolset and system prompt come from an agent
  // profile. Without one the model had Grok's terminal, files and media tools (a terminal
  // command ran without any permission request, 2026-10-22) and its long coding prompt.
  // The profile lives in the working directory: --sandbox strict reads nothing outside it.
  const profile = path.join(cwd, "lex-agent.md");
  const split = clientPrompt(prompt ?? "", GROK_MESSAGE_BYTES, options.stable);
  await fsp.writeFile(profile, grokAgentProfile(Boolean(lexServer), Boolean(web), split.system), { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const proc = spawnResolved(
      executable,
      [
        "--no-auto-update",
        "--sandbox",
        "strict",
        "agent",
        "--agent-profile",
        profile,
        ...(options.effort ? ["--reasoning-effort", options.effort] : []),
        "stdio"
      ],
      cwd,
      // web_fetch is off in Grok by default (GROK_WEB_FETCH).
      { ...accountEnvironment("xai"), ...GROK_ENV, ...(web ? { GROK_WEB_FETCH: "1" } : {}) }
    );
    let stopReading = (): void => undefined;
    // A client that exits early (not logged in, crash) closes stdin; the
    // write then fails with EPIPE, which must not crash the runtime. The
    // "exit" handler below settles the request.
    proc.stdin.on("error", () => {});
    let nextId = 1;
    let text = "";
    let liveFrom = 0;
    let stderr = "";
    let settled = false;
    const pending =
      new Map<
        number,
        {
          resolve: (
            value: Record<string, unknown>
          ) => void;
          reject: (
            error: Error
          ) => void;
          timer: NodeJS.Timeout;
        }
      >();

    const cleanup = () => {
      stopReading();
      proc.kill();
      abortSignal
        ?.removeEventListener(
          "abort",
          onAbort
        );
      for (
        const item
        of pending.values()
      ) {
        clearTimeout(
          item.timer
        );
      }
      pending.clear();
    };

    const finishReject = (
      error: Error
    ) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const finishResolve = (
      value: {
        authenticated: boolean;
        text?: string;
        sessionId?: string;
      }
    ) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onAbort = () => {
      const error =
        new Error(
          "ACCOUNT_SESSION_ABORTED"
        );
      error.name = "AbortError";
      finishReject(error);
    };

    const request = (
      method: string,
      params: Record<
        string,
        unknown
      >,
      timeoutMs =
        STATUS_TIMEOUT_MS
    ): Promise<
      Record<string, unknown>
    > => {
      const id =
        nextId++;
      return new Promise(
        (
          requestResolve,
          requestReject
        ) => {
          const timer =
            setTimeout(
              () => {
                pending.delete(
                  id
                );
                requestReject(
                  new Error(
                    `ACCOUNT_SESSION_ACP_TIMEOUT:${method}`
                  )
                );
              },
              timeoutMs
            );
          pending.set(
            id,
            {
              resolve:
                requestResolve,
              reject:
                requestReject,
              timer
            }
          );
          proc.stdin.write(
            JSON.stringify({
              jsonrpc:
                "2.0",
              id,
              method,
              params
            }) + "\n"
          );
        }
      );
    };

    abortSignal
      ?.addEventListener(
        "abort",
        onAbort,
        {
          once: true
        }
      );

    proc.stderr.on(
      "data",
      (chunk) => {
        stderr =
          appendCapture(
            stderr,
            chunk
          );
      }
    );
    proc.once(
      "error",
      (error) =>
        finishReject(
          error instanceof Error
            ? error
            : new Error(
                String(
                  error
                )
              )
        )
    );
    proc.once(
      "exit",
      (code) => {
        if (!settled) {
          finishReject(
            new Error(
              `ACCOUNT_SESSION_CLI_FAILED:xai:${code ?? "signal"}:${stderr
                .trim()
                .slice(-800)
                .replace(/[\r\n]+/g, " ")}`
            )
          );
        }
      }
    );

    stopReading = onJsonLine(
      proc.stdout,
      (line) => {
        let message:
          Record<
            string,
            unknown
          >;
        try {
          message =
            JSON.parse(
              line
            ) as Record<
              string,
              unknown
            >;
        } catch {
          return;
        }

        // The agent asks the client before a tool runs: only the Lex server's tools are
        // allowed (grok's own terminal, files and media tools are refused).
        if (typeof message.method === "string" && message.id !== undefined && message.method !== "session/update") {
          proc.stdin.write(JSON.stringify(acpClientReply(message, Boolean(web))) + "\n");
          return;
        }
        if (
          message.method ===
            "session/update"
        ) {
          const params =
            message.params &&
            typeof message.params ===
              "object"
              ? message.params as
                  Record<
                    string,
                    unknown
                  >
              : null;
          const update =
            params?.update &&
            typeof params.update ===
              "object"
              ? params.update as
                  Record<
                    string,
                    unknown
                  >
              : null;
          const content =
            update?.content &&
            typeof update.content ===
              "object"
              ? update.content as
                  Record<
                    string,
                    unknown
                  >
              : null;
          if (web && update?.sessionUpdate === "tool_call") {
            const use = grokWebUse(update as Parameters<typeof grokWebUse>[0]);
            if (use) web(use);
          }
          if (update?.sessionUpdate === "tool_call") liveFrom = text.length;
          if (
            update
              ?.sessionUpdate ===
              "agent_message_chunk" &&
            typeof content?.text ===
              "string"
          ) {
            text +=
              content.text;
            options.onText?.(text.slice(liveFrom));
          }
          return;
        }

        const id =
          typeof message.id ===
            "number"
            ? message.id
            : null;
        if (id === null) {
          return;
        }
        const pendingRequest =
          pending.get(id);
        if (!pendingRequest) {
          return;
        }
        pending.delete(id);
        clearTimeout(
          pendingRequest.timer
        );
        if (
          message.error &&
          typeof message.error ===
            "object"
        ) {
          const error =
            message.error as
              Record<
                string,
                unknown
              >;
          pendingRequest.reject(
            new Error(
              typeof error.message ===
                "string"
                ? error.message
                : "ACCOUNT_SESSION_ACP_ERROR"
            )
          );
        } else {
          pendingRequest.resolve(
            message.result &&
            typeof message.result ===
              "object"
              ? message.result as
                  Record<
                    string,
                    unknown
                  >
              : {}
          );
        }
      }
    );

    void (async () => {
      try {
      const init =
        await request(
          "initialize",
          {
            protocolVersion:
              1,
            clientCapabilities:
              {}
          }
        );
      const authMethods =
        Array.isArray(
          init.authMethods
        )
          ? init.authMethods
          : [];
      const hasCachedToken =
        authMethods.some(
          (item) =>
            item &&
            typeof item ===
              "object" &&
            (
              item as Record<
                string,
                unknown
              >
            ).id ===
              "cached_token"
        );

      if (!hasCachedToken) {
        finishResolve({
          authenticated:
            false
        });
        return;
      }

      await request(
        "authenticate",
        {
          methodId:
            "cached_token",
          _meta: {
            headless:
              true
          }
        },
        STATUS_TIMEOUT_MS
      );

      if (prompt === null) {
        finishResolve({
          authenticated:
            true
        });
        return;
      }

      const agentCapabilities =
        init.agentCapabilities &&
        typeof init.agentCapabilities ===
          "object" &&
        !Array.isArray(
          init.agentCapabilities
        )
          ? init.agentCapabilities as
              Record<string, unknown>
          : null;
      const supportsSessionLoad =
        agentCapabilities
          ?.loadSession === true;

      let sessionId = "";
      if (
        resumeSessionId &&
        supportsSessionLoad
      ) {
        try {
          await request(
            "session/load",
            {
              sessionId:
                resumeSessionId,
              cwd,
              mcpServers:
                lexServer
                  ? [{ type: "http", name: "lex", url: lexServer.url, headers: [{ name: "Authorization", value: `Bearer ${lexServer.token}` }] }]
                  : []
            },
            STATUS_TIMEOUT_MS
          );
          sessionId =
            resumeSessionId;
          text = "";
        } catch {
          // Older ACP builds or stale IDs fall back to a fresh session.
          sessionId = "";
        }
      }

      if (!sessionId) {
        const session =
          await request(
            "session/new",
            {
              cwd,
              mcpServers:
                lexServer
                  ? [{ type: "http", name: "lex", url: lexServer.url, headers: [{ name: "Authorization", value: `Bearer ${lexServer.token}` }] }]
                  : []
            }
          );
        sessionId =
          typeof session.sessionId ===
            "string"
            ? session.sessionId
            : "";
      }
      if (!sessionId) {
        throw new Error(
          "ACCOUNT_SESSION_ACP_SESSION_INVALID"
        );
      }

      const answered = await request(
        "session/prompt",
        {
          sessionId,
          prompt: [
            {
              type:
                "text",
              text:
                split.message
            }
          ]
        },
        COMMAND_TIMEOUT_MS
      );
      noteGrokUsage(answered);

      let lastLength = -1;
      let stableChecks = 0;
      while (
        stableChecks < 2
      ) {
        await new Promise<void>(
          (waitResolve) =>
            setTimeout(
              waitResolve,
              150
            )
        );
        if (
          text.length ===
            lastLength
        ) {
          stableChecks += 1;
        } else {
          lastLength =
            text.length;
          stableChecks = 0;
        }
      }

      const finalText =
        text.trim();
      if (!finalText) {
        throw new Error(
          "ACCOUNT_SESSION_EMPTY_RESPONSE:xai"
        );
      }
      finishResolve({
        authenticated:
          true,
        text:
          finalText,
        sessionId
      });
      } catch (error) {
        finishReject(
          error instanceof Error
            ? error
            : new Error(
                String(error)
              )
        );
      }
    })();
  });
}

export function accountSessionModelId(
  provider: ProviderId
): string {
  return ACCOUNT_MODEL_IDS[provider];
}

export function isAccountSessionModel(
  provider: ProviderId,
  model: string
): boolean {
  return model === ACCOUNT_MODEL_IDS[provider] ||
    accountSessionClientModel(provider, model) !== null;
}

/**
 * The client model of "account/<provider>/<model>"; null for the default
 * (the client decides) or a model not offered for the account session.
 */
export function accountSessionClientModel(
  provider: ProviderId,
  model: string
): string | null {
  const prefix = `account/${provider}/`;
  if (!model.startsWith(prefix)) return null;
  const id = model.slice(prefix.length);
  // Antigravity's own slugs (gemini-helium-high, gemini-4-neon-xhigh, claude-opus-5-5-thinking…).
  if (provider === "google" && /^(?:gemini|claude)-[a-z0-9.-]+$/u.test(id) && id !== "default") return id;
  // Any model of a main line: the list is built from the provider's models, not fixed in the code.
  return (ACCOUNT_SESSION_MODELS[provider] ?? []).some((item) => item.id === id) || mainLineModel(provider, id)
    ? id
    : null;
}

// Jeden obiekt JSON od pozycji `from` (nawiasy liczone poza napisami); null, gdy niedomknięty.
function jsonObjectAt(text: string, from: number): { json: string; end: number } | null {
  const open = text.indexOf("{", from);
  if (open < 0 || text.slice(from, open).trim()) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return { json: text.slice(open, index + 1), end: index + 1 };
  }
  return null;
}

// Model proszony o wszystkie wywołania w jednej rundzie bywa, że zapisuje kilka linii
// z prefiksem (każda z własnym JSON) albo dopisuje tekst po JSON; wywołania ze wszystkich
// bloków są łączone, tekst poza blokami pomijany.
export function parseToolCalls(text: string): NormalizedToolCall[] | null {
  const normalized = text
    .trim()
    .replace(/^\`\`\`(?:json)?[ \t]*$/gim, "")
    .trim();
  if (!normalized.startsWith(TOOL_SENTINEL)) {
    return null;
  }

  const calls: unknown[] = [];
  let at = 0;
  while ((at = normalized.indexOf(TOOL_SENTINEL, at)) >= 0) {
    const block = jsonObjectAt(normalized, at + TOOL_SENTINEL.length);
    if (!block) throw new Error("ACCOUNT_SESSION_TOOL_PROTOCOL_INVALID");
    let parsed: { calls?: unknown };
    try {
      parsed = JSON.parse(block.json) as { calls?: unknown };
    } catch {
      throw new Error("ACCOUNT_SESSION_TOOL_PROTOCOL_INVALID");
    }
    if (!Array.isArray(parsed.calls)) {
      throw new Error("ACCOUNT_SESSION_TOOL_PROTOCOL_INVALID");
    }
    calls.push(...parsed.calls);
    at = block.end;
  }
  const parsed = { calls };
  const seen = new Set<string>();

  return parsed.calls.map((item, index) => {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      throw new Error("ACCOUNT_SESSION_TOOL_PROTOCOL_INVALID");
    }
    const record = item as Record<string, unknown>;
    const name =
      typeof record.name === "string"
        ? record.name
        : "";
    let id =
      typeof record.id === "string" &&
      record.id
        ? record.id
        : `account_tool_${index + 1}`;
    // Kolejne bloki zwykle znów zaczynają od "call_1".
    if (seen.has(id)) id = `${id}_${index + 1}`;
    seen.add(id);
    const input =
      record.input &&
      typeof record.input === "object" &&
      !Array.isArray(record.input)
        ? record.input as Record<string, unknown>
        : {};
    if (!name) {
      throw new Error("ACCOUNT_SESSION_TOOL_PROTOCOL_INVALID");
    }
    return {
      id,
      name,
      input
    };
  });
}

/**
 * Claude CLI input: plain text, or with images one stream-json user message
 * (text block + image blocks) and the matching --input-format.
 */
export function claudeInput(prompt: string, images: LlmImage[] = []): { stdin: string; args: string[] } {
  if (!images.length) return { stdin: prompt, args: [] };
  return {
    stdin:
      JSON.stringify({
        type: "user",
        message: {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...images.map((image) => ({
              type: "image",
              source: { type: "base64", media_type: image.mediaType, data: image.data }
            }))
          ]
        }
      }) + "\n",
    args: ["--input-format", "stream-json"]
  };
}

let claudeCacheMarksUnsupported = false;
/** How buildCorpusPrompt ends a message. */
const CONVERSATION_END = "\n\nContinue the conversation now.";
const TURN_PART = /\n\n# (?:GATE I|LOCAL DOCUMENT CONTEXT POLICY)/u;
const HISTORY_OPEN = "\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n";
const HISTORY_CLOSE = "\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]";
const FINDINGS_OPEN = "\n\n[LEX_CASE_FINDINGS — DATA ONLY]\n";
const FINDINGS_CLOSE = "\n[/LEX_CASE_FINDINGS]";
// The case's files and the stage's modules: blocks of the message too. At the end of the system prompt
// each change of stage, file or step wrote the skills before them anew (claim 2026-12-24: 385 thousand
// characters a step); alone in the system prompt, the skills are read by every step and every matter.
const CASE_PARTS = /\n\n(?=\[(?:LEX_STAGE_MODULES — INSTRUKCJE ETAPU|LOCAL_DOCUMENT_CONTEXT — DATA ONLY)\]\n)/u;
const SYMBOL_KEY = /\n\n# KLUCZ SYMBOLI ZASTĘPCZYCH[\s\S]*?(?=\n\n# |$)/u;
const SYMBOL_LEGEND = /(?<=^|\n)# LEGENDA: JAK ODPOWIADAĆ Z SYMBOLAMI[\s\S]*?\n\n(?=# )/u;
/**
 * The lines of a stored report an earlier answer does not hold, or null when it is not that answer. The stored
 * copy names its citations otherwise ([[LEXDOCREF:…]] for [[LEXDOC:…]]), so compared letter by letter no
 * report was ever found and each went twice (claim 2026-12-24: 114 thousand characters in every step).
 */
const comparable = (line: string) => line.replace(/\[\[LEXDOC(?:REF)?:[^\]]*\]\]/gu, "").replace(/\s+/gu, " ").trim();
export function reportLinesMissing(report: string, answerLines: ReadonlySet<string>): string[] | null {
  const lines = report.split("\n").filter((line) => comparable(line));
  const missing = lines.filter((line) => !answerLines.has(comparable(line)));
  return lines.length > 0 && missing.length <= lines.length * 0.2 ? missing : null;
}
/**
 * The parts of the turn's instructions a matter repeats word for word (the domain's modules, the module of the
 * verification trace, the case register, the graph of the contract's provisions: 95 of 150 thousand characters
 * in each step of a pleading, stand-in run 2026-12-25) went after the cache mark, written anew by every step.
 * As in a chat, such a part is sent once: from its second appearance in a later turn it stands where the
 * conversation then ended, before the mark, and the next steps read it. A part that has changed goes with the
 * turn's own instructions, said to be the one in force; the parts of the turn itself never move.
 */
const TURN_OWN_SECTION = /^# (?:TRYB ODPOWIEDZI|JUŻ USTALONE|PRZEBIEG POPRZEDNIEJ|KROK CZEKAJĄCY|KLUCZ SYMBOLI|GATE I|CHECKPOINT|REJESTR CHECKPOINTÓW|TEKST PISMA|NIEZALEŻNA RECENZJA|ŚCIEŻKA OBOWIĄZKOWA|ACTIVE )/u;
const REPEATED_SECTION_CHARS = 600;
const CASES_REMEMBERED = 30;
type CaseSections = { seen: Map<string, number>; kept: Array<{ text: string; after: string; turns: number }>; opened: boolean };
const caseSections = new Map<string, CaseSections>();
/** Test seam: no case has sent anything yet. */
export function resetCaseSections(): void {
  caseSections.clear();
  heldSystems.clear();
  sentTurns.clear();
}
/** What names the thread in its first message and in every later one: the user's first question. */
function threadQuestion(turns: readonly string[], own: string): string {
  const text = turns.length ? turns[0]!.replace(HISTORY_OPEN.trimStart(), "").replace(/^Użytkownik: /u, "") : (/\n\nCONVERSATION:\nUSER:\n([\s\S]*)$/u.exec(own)?.[1] ?? "");
  // A symbol's number can change from message to message (a new address numbered first), and a name's other word can
  // become a symbol after the first answer: the question is the same. Before, "Rowerownia Pod [FIRM]" turned into
  // "[FIRM] Pod [FIRM]" and the case's files, modules and skills were all written anew (live pleading 2027-01-01).
  return text.split("\n\n[DATA DZISIEJSZA")[0]!.replace(/\[PII:[A-Z_]+:\d+[^\]]*\]/gu, " ").replace(/(?<!\p{L})\p{Lu}[\p{L}\d.-]*/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 400);
}
const sectionHeading = (section: string): string => section.split("\n", 1)[0]!;
/** The same turn of the conversation apart from a few lines (a name newly replaced by its symbol). */
function sameTurn(turn: string, other: string): boolean {
  const lines = turn.split("\n");
  const others = other.split("\n");
  if (lines.length !== others.length) return false;
  return lines.filter((line, index) => line !== others[index]).length <= Math.max(1, lines.length * 0.2);
}
/**
 * The system prompt a conversation has already sent, kept when a later message needs a few more modules. One module
 * chosen by the second question ("słownik pojęć" of a contract's analysis) stood among the others, and everything
 * after it was written anew: 258 thousand tokens for a question about two sections (live 2026-12-30). What is new or
 * changed goes with the message; a part no longer chosen is named as not in force. With more than HELD_SHARE of the
 * text different (another skill) the new system prompt is sent whole.
 */
const HELD_SHARE = 0.3;
/** Text no longer chosen costs a cached read; writing the case anew after it costs the whole case. */
const WITHDRAWN_SHARE = 0.5;
const HELD_PER_THREAD = 3;
const heldSystems = new Map<string, string[]>();
const SYSTEM_PARTS = /\n\n(?=(?:## MODUŁ: |# ))/u;
function heldSystem(caseKey: string, turns: readonly string[], own: string, system: string): { system: string; added: string } {
  const question = threadQuestion(turns, own);
  if (!question) return { system, added: "" };
  const key = `${caseKey}\n${question}`;
  const held = heldSystems.get(key) ?? [];
  heldSystems.delete(key);
  heldSystems.set(key, held);
  if (heldSystems.size > CASES_REMEMBERED) heldSystems.delete(heldSystems.keys().next().value!);
  if (held.includes(system)) return { system, added: "" };
  const parts = system.split(SYSTEM_PARTS);
  const length = (items: readonly string[]) => items.reduce((sum, item) => sum + item.length, 0);
  const now = new Set(parts);
  const best = held
    .map((earlier) => {
      const before = earlier.split(SYSTEM_PARTS);
      const sent = new Set(before);
      return { earlier, added: parts.filter((part) => !sent.has(part)), gone: before.filter((part) => !now.has(part)) };
    })
    .sort((a, b) => length(a.added) - length(b.added))[0];
  if (!best || length(best.added) > system.length * HELD_SHARE || length(best.gone) > best.earlier.length * WITHDRAWN_SHARE) {
    held.push(system);
    if (held.length > HELD_PER_THREAD) held.shift();
    return { system, added: "" };
  }
  const headings = new Set(best.added.map(sectionHeading));
  const withdrawn = [...new Set(best.gone.map(sectionHeading))].filter((heading) => !headings.has(heading)).map((heading) => heading.replace(/^#+ /u, "").slice(0, 120));
  const note = [
    "# INSTRUKCJE STAŁE: UZUPEŁNIENIE (aplikacja)",
    "Instrukcje z promptu systemowego obowiązują nadal. Części poniżej doszły w tej rozmowie; część o tym samym nagłówku zastępuje tamtą.",
    ...(withdrawn.length ? [`W tym kroku nie stosuj części: ${withdrawn.join("; ")}.`] : [])
  ].join("\n");
  return { system: best.earlier, added: [note, ...best.added].join("\n\n") };
}
const sentTurns = new Map<string, string[]>();
const ADDRESS_SYMBOL = /(\[(?:LMPII:D\d{2}|PII):ADDRESS:\d{4}(?:\\?\|[A-Z]{2,4})?\])/u;
const TOWN = /^\p{Lu}[\p{L}-]{2,}(?: \p{Lu}[\p{L}-]{2,}){0,2}/u;
/** How much of the earlier text stood where now a plain passage stands: one symbol, the same words after it. */
function plainForSymbol(before: string, at: number, now: string, own: number): { before: number; now: number } | undefined {
  const symbol = /^\[(?:LMPII:D\d{2}|PII):[A-Z_]+:\d{4}(?:\\?\|[A-Z]{2,4})?\]/u.exec(before.slice(at, at + 48))?.[0];
  if (!symbol) return undefined;
  // Up to the next symbol or possible town: there the two texts may differ again.
  const rest = before.slice(at + symbol.length, at + symbol.length + 16);
  for (const size of [16, 8, 4, 2]) {
    const following = rest.slice(0, size);
    const passage = now.slice(own, own + 80 + following.length);
    const length = following ? passage.indexOf(following, 1) : now.length - own;
    if (length > 0 && length <= 80 && !/[\n[]/u.test(passage.slice(0, length))) return { before: symbol.length, now: length };
  }
  return undefined;
}
/**
 * An earlier turn goes as the model has already read it when the only differences are a town alone that a later answer
 * made somebody's address (the whole conversation after it was written anew for that one word: a suit, 2027-01-01,
 * 417 thousand tokens), or a symbol in the place of words no longer taken for a name ("[PII:PERSON:0013]" for
 * "szkodę", 353 thousand tokens on 2027-01-02). Nothing new leaves: the provider received this very text a step ago.
 * A street, a number, a person's or a firm's name found later is replaced in the earlier turns at once, as before.
 */
export function asAlreadySent(turn: string, before: string | undefined): string {
  if (before === undefined || before === turn) return turn;
  let at = 0;
  let own = 0;
  while (at < before.length || own < turn.length) {
    if (at < before.length && before.charCodeAt(at) === turn.charCodeAt(own)) {
      at += 1;
      own += 1;
      continue;
    }
    const plain = plainForSymbol(before, at, turn, own);
    if (plain) {
      at += plain.before;
      own += plain.now;
      continue;
    }
    const symbol = ADDRESS_SYMBOL.exec(turn.slice(own, own + 48));
    if (!symbol || symbol.index !== 0) return turn;
    const following = turn.slice(own + symbol[0].length, own + symbol[0].length + 16);
    const words = TOWN.exec(before.slice(at, at + 200))?.[0].split(" ") ?? [];
    const stood = words.map((_, dropped) => words.slice(0, words.length - dropped).join(" ")).find((text) => {
      const rest = before.slice(at + text.length, at + text.length + 16);
      const until = (part: string) => part.slice(0, 4).split("[")[0]!;
      const common = Math.min(until(rest).length, until(following).length);
      return following ? common > 0 && rest.slice(0, common) === following.slice(0, common) : !rest;
    });
    if (!stood) return turn;
    at += stood.length;
    own += symbol[0].length;
  }
  return before;
}
function turnsAsSent(caseKey: string, turns: readonly string[], own: string): string[] {
  const key = `${caseKey}\n${threadQuestion(turns, own)}`;
  const before = sentTurns.get(key) ?? [];
  const now = turns.map((turn, index) => asAlreadySent(turn, before[index]));
  sentTurns.delete(key);
  sentTurns.set(key, now);
  if (sentTurns.size > CASES_REMEMBERED) sentTurns.delete(sentTurns.keys().next().value!);
  return now;
}
function withoutRepeatedCaseSections(caseKey: string, turns: readonly string[], own: string): { own: string; placed: Map<number, string[]> } {
  const question = threadQuestion(turns, own);
  if (!question) return { own, placed: new Map() };
  caseKey = `${caseKey}\n${question}`;
  const memory = caseSections.get(caseKey) ?? { seen: new Map<string, number>(), kept: [], opened: false };
  // The thread's first message: its modules stand before the question at once (index -1), so the follow-up reads
  // them; a correcting round of that message adds nothing there.
  const opening = !turns.length && !memory.opened;
  memory.opened = true;
  caseSections.delete(caseKey);
  caseSections.set(caseKey, memory);
  if (caseSections.size > CASES_REMEMBERED) caseSections.delete(caseSections.keys().next().value!);
  // Up to the conversation of this turn: what the user wrote is never an instruction of the case.
  const messagesAt = own.search(/\n\nCONVERSATION:\n|\n\n(?:USER|ASSISTANT|TOOL):\n/u);
  const sections = (messagesAt < 0 ? own : own.slice(0, messagesAt)).split(/\n(?=# )/u);
  const kept = new Set(memory.kept.map((item) => item.text));
  const rest = sections.filter((raw) => {
    const section = raw.trim();
    if (section.length < REPEATED_SECTION_CHARS || TURN_OWN_SECTION.test(section) || !section.startsWith("# ")) return true;
    if (kept.has(section)) return false;
    const since = memory.seen.get(section);
    if (since === undefined) memory.seen.set(section, turns.length);
    if (!opening && (since === undefined || since >= turns.length)) return true;
    memory.kept.push({ text: section, after: turns.at(-1) ?? "", turns: turns.length });
    kept.add(section);
    return false;
  });
  const placed = new Map<number, string[]>();
  for (const item of memory.kept) {
    if (!item.turns || !turns.length) {
      placed.set(-1, [...(placed.get(-1) ?? []), item.text]);
      continue;
    }
    // Where it was first put: after the same turn of the conversation (the last one when that turn is no longer sent).
    // A turn sent again with one more symbol for a name (a town, live 2026-12-25) is still that turn: put after
    // the last one instead, everything between them was written anew in every step that followed.
    const same = turns[item.turns - 1] === item.after ? item.turns - 1 : turns.lastIndexOf(item.after);
    const at = same >= 0 ? same : turns.findIndex((turn, i) => i === item.turns - 1 && sameTurn(turn, item.after));
    const index = at < 0 ? turns.length - 1 : at;
    placed.set(index, [...(placed.get(index) ?? []), item.text]);
  }
  if (!placed.size) return { own, placed };
  const current = new Set(rest.map((raw) => sectionHeading(raw.trim())));
  const changed = [...new Set(memory.kept.map((item) => sectionHeading(item.text)))].filter((heading) => current.has(heading));
  const note = [
    "Stałe instrukcje i ustalenia tej sprawy („SYSTEM (stałe w sprawie)”) stoją wyżej w tej rozmowie i obowiązują w tym kroku.",
    ...(changed.length ? [`Zmienione od tamtej pory, obowiązuje wersja poniżej: ${changed.map((heading) => heading.replace(/^# /u, "").slice(0, 120)).join("; ")}.`] : [])
  ].join("\n");
  return { own: `\n${note}\n\n${rest.join("\n").trimStart()}${messagesAt < 0 ? "" : own.slice(messagesAt)}`, placed };
}
/**
 * The stable part of a turn for the Claude CLI: what grows from step to step (the thread's earlier turns, the
 * closed checkpoints' findings) goes as separate blocks of the message, not in the system prompt. A cached
 * block is read only whole, so a system prompt longer by one report was written anew each time (live pleading
 * 2026-12-22: 440 thousand tokens written in two steps, none of the matter's read). One mark ends the earlier
 * turns (the client sets three of the four the API allows): the next step reads up to it and writes only the new
 * turns. After the mark: the case memory (it changes with every turn) and the findings, by reference when an
 * earlier answer holds them word for word. The turn's instructions open with what a matter repeats (the domains'
 * skills, the map of resources): that part goes before the earlier turns, or every step would write it anew.
 */
export function claudeCachedInput(
  prompt: string,
  images: LlmImage[] = [],
  stable?: string,
  caseKey?: string,
  ttl: "5m" | "1h" = claudeCacheTtl()
): { system: string | undefined; stdin: string; args: string[] } {
  const historyAt = stable?.lastIndexOf(HISTORY_OPEN) ?? -1;
  const findingsAt = stable?.lastIndexOf(FINDINGS_OPEN) ?? -1;
  const tailAt = historyAt > 0 ? historyAt : findingsAt > 0 ? findingsAt : (stable?.length ?? 0);
  const partsAt = stable?.slice(0, tailAt).search(CASE_PARTS) ?? -1;
  const turnPartAt = prompt.search(TURN_PART);
  const head = turnPartAt >= 4_000 ? prompt.slice(0, turnPartAt) : "";
  // A thread's first message has nothing after the instructions yet: divided and marked all the same, or the
  // follow-up wrote the domain's skill and the map of resources again (50 thousand characters, live 2026-12-28).
  const cut = partsAt > 0 ? partsAt : historyAt > 0 ? historyAt : findingsAt > 0 ? findingsAt : head || caseKey ? (stable?.length ?? 0) : 0;
  if (!stable || cut <= 0 || claudeCacheMarksUnsupported) return { system: stable, ...claudeInput(prompt, images) };
  const historyEnd = findingsAt > historyAt ? findingsAt : stable.length;
  const history = historyAt > 0 ? stable.slice(historyAt, historyEnd).trim() : "";
  const turns = history.replace(HISTORY_CLOSE, "").split(/\n\n(?=Użytkownik: |Asystent: )/u).filter((turn) => turn.trim());
  const memoryAt = turns.findIndex((turn) => turn.startsWith(`Asystent: ${CASE_MEMORY_TURN}`));
  const memory = memoryAt >= 0 ? turns.splice(memoryAt) : [];
  if (caseKey && turns.length) turns.splice(0, turns.length, ...turnsAsSent(caseKey, turns, prompt));
  const answers = turns.filter((turn) => turn.startsWith("Asystent: ")).map((turn) => new Set(turn.slice("Asystent: ".length).split("\n").map(comparable)));
  const reports = (findingsAt >= cut ? stable.slice(findingsAt).trim() : "").split(/\n\n(?=## \S+ \(etap )/u).filter(Boolean).map((report) => {
    const [heading, ...rest] = report.split("\n");
    const body = rest.join("\n").replace(/\n\[\/LEX_CASE_FINDINGS\]\s*$/u, "").trim();
    if (!heading?.startsWith("## ") || body.length < 1_000) return report;
    const missing = answers.map((answer) => reportLinesMissing(body, answer)).filter((lines) => lines !== null).sort((a, b) => a.length - b.length)[0];
    if (!missing) return report;
    const closing = report.trimEnd().endsWith("[/LEX_CASE_FINDINGS]") ? "\n[/LEX_CASE_FINDINGS]" : "";
    return `${heading}\n[Pełna treść tych ustaleń: odpowiedź asystenta wyżej w tej rozmowie, od słów „${comparable(body.slice(0, 160).replace(/\[\[[^\]]*$/u, ""))}”]${missing.length ? `\nWiersze, które różnią się od tamtej odpowiedzi (obowiązują te):\n${missing.join("\n")}` : ""}${closing}`;
  });
  type Block = { type: "text"; text: string; cache_control?: { type: "ephemeral"; ttl: "5m" | "1h" } };
  const block = (text: string): Block => ({ type: "text", text });
  const parts = partsAt > 0 ? stable.slice(partsAt, tailAt).trim().split(CASE_PARTS) : [];
  const caseParts = parts.filter((part) => !part.startsWith("[LEX_STAGE")).map(block);
  // The stage's modules after the earlier turns: before them, each change of stage wrote the whole
  // conversation anew (stand-in run 2026-12-25: 400 thousand characters for 41 thousand of modules).
  const stageParts = parts.filter((part) => part.startsWith("[LEX_STAGE")).map(block);
  // The key of the pseudonyms grows with every new name, and their legend comes with the first one: after the
  // cached turns, or each new name rewrote them all.
  const key = SYMBOL_KEY.exec(head)?.[0] ?? "";
  const legend = SYMBOL_LEGEND.exec(head)?.[0] ?? "";
  const repeated = head.replace(key, () => "").replace(legend, () => "");
  const turnPart = `${legend ? `\n\n${legend.trim()}` : ""}${prompt.slice(head.length)}`;
  // AUTO has no such opening part (its skills follow the router): the modules of its first message are kept all the same.
  const held = caseKey ? heldSystem(caseKey, turns, turnPart, stable.slice(0, cut).trimEnd()) : { system: stable.slice(0, cut).trimEnd(), added: "" };
  const later = caseKey ? withoutRepeatedCaseSections(caseKey, turns, held.added ? `\n\n${held.added}${turnPart}` : turnPart) : { own: turnPart, placed: new Map<number, string[]>() };
  const opening = later.placed.has(-1) ? [block(["SYSTEM (stałe w sprawie):", ...later.placed.get(-1)!].join("\n\n"))] : [];
  const lead = [...(repeated ? [block(repeated)] : []), ...opening];
  const growing = turns.length
    ? turns.flatMap((turn, index) => [block(turn), ...(later.placed.has(index) ? [block(["SYSTEM (stałe w sprawie):", ...later.placed.get(index)!].join("\n\n"))] : [])])
    : reports.map((report, index) => block(index === reports.length - 1 && report.endsWith(FINDINGS_CLOSE) ? report.slice(0, -FINDINGS_CLOSE.length) : report));
  // In the first message they stand after what the case repeats, too: before it, the second message found
  // everything moved and wrote it anew (a pleading, skill-bench 2026-12-29: 205 thousand characters).
  if (!growing.length && !lead.length) caseParts.push(...stageParts.splice(0));
  const marked = growing.at(-1) ?? lead.at(-1) ?? caseParts.at(-1);
  if (marked) marked.cache_control = { type: "ephemeral", ttl };
  const after = turns.length ? [[...memory, ...(history ? [HISTORY_CLOSE.trim()] : []), ...reports].join("\n\n")].filter(Boolean).map(block)
    // The mark that closes the list stands after the cached part: on the last report it changed that report with every
    // new one, and the whole matter was written anew in four steps of a suit (2027-01-01: 1.9 million tokens).
    : reports.at(-1)?.endsWith(FINDINGS_CLOSE) ? [block(FINDINGS_CLOSE.trim())] : [];
  const rest = head ? ["SYSTEM (dalej):", ...(key ? [key.trim(), ""] : []), later.own.trimStart()].join("\n") : later.own;
  // A round that corrects an answer: the turn it answered ends as it ended in the main call, the answer and the
  // findings are a block of their own, so that the whole main message is read and only they are written.
  const askedAt = rest.lastIndexOf("\n\nCONVERSATION:\nUSER:\n");
  const answerAt = askedAt < 0 ? -1 : rest.indexOf("\n\nASSISTANT:\n", askedAt);
  const ownBlocks = answerAt < 0 ? [rest] : [`${rest.slice(0, answerAt)}${CONVERSATION_END}`, rest.slice(answerAt + 2)];
  const own = images.length ? (JSON.parse(claudeInput(rest, images).stdin) as { message: { content: unknown[] } }).message.content : ownBlocks.map(block);
  return {
    system: held.system,
    stdin: `${JSON.stringify({ type: "user", message: { role: "user", content: [...caseParts, ...lead, ...growing, ...stageParts, ...after, ...own] } })}\n`,
    args: ["--input-format", "stream-json"]
  };
}

/** The API refuses the mark (a fifth one, or one hour after five minutes when the account is over its plan's limit): without it from then on. */
export function claudeCacheMarksRejected(error: unknown): boolean {
  if (!/cache_control/iu.test(error instanceof Error ? error.message : String(error))) return false;
  claudeCacheMarksUnsupported = true;
  return true;
}

export function messageImages(params: ProviderStreamParams): LlmImage[] {
  return params.messages.flatMap((message) => message.images ?? []);
}

/** The Lex instructions and conversation for a native corpus run (sent on stdin). */
// The account's Claude caches what repeats exactly up to a cache mark (2026-11-20: a pleading's four
// calls wrote about 500 thousand tokens to the cache and read none). The whole Lex prompt went as one
// user message, ending with the question and the step, so no call ever matched another. The stable
// part the engine marks (systemPromptCachePrefix: skills, modules, rules) now goes as the system
// prompt from a file — the same text in every call of a matter — and only the rest as the message.
let claudeSystemFileUnsupported = false;
export function claudeStableSystem(params: ProviderStreamParams): { stable: string | undefined; params: ProviderStreamParams } {
  const split = params.systemPromptCachePrefix ?? 0;
  if (claudeSystemFileUnsupported || split < 4_000 || split >= params.systemPrompt.length) return { stable: undefined, params };
  // The case files (the first message, the same in every step of a pleading) after the stable
  // instructions: the steps of one matter read them from the cache too.
  // Then the closed checkpoints' findings (append-only from step to step): as in a chat, the
  // earlier steps are read from the cache, only the new one is processed.
  const leading: string[] = [];
  const plain = (index: number) => {
    const message = params.messages[index];
    return message && message.role === "user" && !message.images?.length && typeof message.content === "string" ? message.content : "";
  };
  // The stage's modules (the same within W1, W2, W3) first, then the case files.
  const stageAt = plain(0).startsWith("[LEX_STAGE_MODULES") ? 0 : -1;
  if (stageAt === 0) leading.push(plain(0));
  const docsAt = plain(leading.length).startsWith("[LOCAL_DOCUMENT_CONTEXT") ? leading.length : -1;
  if (docsAt >= 0) leading.push(plain(docsAt));
  const findingsAt = plain(leading.length).startsWith("[LEX_CASE_FINDINGS") ? leading.length : -1;
  // The thread's earlier turns (the web sends them before the new message, "Użytkownik: …" /
  // "Asystent: …"): they only grow from turn to turn, so they go to the cached part too, after the
  // files and before the findings (which grow with every closed step), as in a chat.
  const lastIndex = params.messages.length - 1;
  const last = plain(lastIndex);
  const turnStart = last.lastIndexOf("\n\nUżytkownik: ");
  const earlier = turnStart > 0 && /^(?:Użytkownik: |\[(?:Wcześniejsza część|Streszczenie wcześniejszej części) rozmowy)/u.test(last) ? last.slice(0, turnStart) : "";
  // A short exchange too, where the turns are blocks of their own: inside the question it would not be read from the cache.
  const history = earlier.length >= (claudeCacheMarksUnsupported ? 2_000 : 1) ? `[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n${earlier}\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]` : "";
  if (history) leading.push(history);
  if (findingsAt >= 0) leading.push(plain(findingsAt));
  const consumed = (stageAt >= 0 ? 1 : 0) + (docsAt >= 0 ? 1 : 0) + (findingsAt >= 0 ? 1 : 0);
  if (consumed >= params.messages.length) {
    return {
      stable: [params.systemPrompt.slice(0, split).trimEnd(), ...leading.slice(0, Math.max(0, params.messages.length - 1))].join("\n\n"),
      params: { ...params, systemPrompt: params.systemPrompt.slice(split).trimStart(), messages: params.messages.slice(Math.max(0, params.messages.length - 1)) }
    };
  }
  const rest = params.messages.slice(consumed);
  const messages = history ? [...rest.slice(0, -1), { ...rest[rest.length - 1]!, content: last.slice(turnStart + 2) }] : rest;
  return {
    stable: [params.systemPrompt.slice(0, split).trimEnd(), ...leading].join("\n\n"),
    params: { ...params, systemPrompt: params.systemPrompt.slice(split).trimStart(), ...(leading.length ? { messages } : {}) }
  };
}
/**
 * A correcting round: the main call's stable system text verbatim (the same cache entry), the
 * round's own part of the instructions and its messages without those the stable text holds.
 */
export function claudeStableFromMain(
  params: ProviderStreamParams,
  main: NonNullable<ProviderStreamParams["accountCacheFrom"]>
): { stable: string | undefined; params: ProviderStreamParams } {
  const split = main.systemPromptCachePrefix ?? 0;
  if (params.systemPrompt !== main.systemPrompt) return claudeStableSystem(params);
  const stable = claudeStableSystem({ ...params, ...main }).stable;
  if (!stable) return claudeStableSystem(params);
  const inStable = new Set(main.messages.flatMap((message) => (typeof message.content === "string" && stable.includes(message.content) ? [message.content] : [])));
  // The question comes with the thread's earlier turns, which the stable text holds: once is enough.
  const historyAt = stable.lastIndexOf(HISTORY_OPEN);
  const historyEnd = historyAt >= 0 ? stable.indexOf(HISTORY_CLOSE, historyAt) : -1;
  const earlier = historyEnd > 0 ? `${stable.slice(historyAt + HISTORY_OPEN.length, historyEnd)}\n\n` : "";
  const messages = params.messages
    .filter((message) => !(message.role === "user" && typeof message.content === "string" && inStable.has(message.content)))
    .map((message) => (earlier && message.role === "user" && typeof message.content === "string" && message.content.includes(earlier) ? { ...message, content: message.content.replace(earlier, () => "") } : message));
  return { stable, params: { ...params, systemPrompt: params.systemPrompt.slice(split).trimStart(), messages } };
}
// The account model's web search (Settings > Wyszukiwarka internetowa, task 8.1): read at each run.
let accountWebSearchSetting: () => boolean = () => false;
export function configureAccountModelWebSearch(read: () => boolean): void {
  accountWebSearchSetting = read;
}
function accountModelWebSearchAllowed(): boolean {
  try {
    return accountWebSearchSetting();
  } catch {
    return false;
  }
}

// Claude CLI --effort (task 01). An older CLI that rejects the option: once without it, remembered.
let claudeEffortUnsupported = false;
export function claudeEffortArgs(effort: AccountEffort | undefined): string[] {
  return effort && !claudeEffortUnsupported ? ["--effort", effort] : [];
}
export function claudeEffortRejected(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (claudeEffortUnsupported || !/--effort|\beffort\b/iu.test(message) || !/unknown|unrecogni|nieznan|invalid/iu.test(message)) return false;
  claudeEffortUnsupported = true;
  return true;
}
// Antigravity and Grok: a model has its own reasoning levels ("no \"medium\" effort (available: low,
// high)") or none. The nearest level above the refused one (else the highest) is used from then on.
const EFFORT_LEVELS: readonly AccountEffort[] = ["low", "medium", "high", "xhigh", "max"];
const clientEffortReplaced = new Map<string, AccountEffort | null>();
export function nearestEffort(wanted: AccountEffort, message: string): AccountEffort | null {
  const listed = /available:\s*([a-z, ]+)/iu.exec(message)?.[1]?.split(",").map((level) => level.trim()) ?? [];
  const available = EFFORT_LEVELS.filter((level) => listed.includes(level));
  return available.find((level) => EFFORT_LEVELS.indexOf(level) > EFFORT_LEVELS.indexOf(wanted)) ?? available.at(-1) ?? null;
}
/**
 * Grok's and Antigravity's own default is "high": a check of one quoted provision took 10-22 thousand
 * reasoning tokens and up to 4 minutes, and six of them used up a free account (live test 2026-12-22).
 */
const clientDefaultEffort = (provider: ProviderId): AccountEffort | undefined => (provider === "xai" || provider === "google" ? "medium" : undefined);
function clientEffort(provider: ProviderId, model: string, requested: AccountEffort | undefined): AccountEffort | undefined {
  const wanted = requested ?? clientDefaultEffort(provider);
  const key = `${provider}:${model}:${wanted}`;
  return clientEffortReplaced.has(key) ? (clientEffortReplaced.get(key) ?? undefined) : wanted;
}
/** The client refused the reasoning level: true when the run is worth repeating with another one (or none). */
function clientEffortRejected(provider: ProviderId, model: string, requested: AccountEffort | undefined, error: unknown): boolean {
  const wanted = requested ?? clientDefaultEffort(provider);
  const message = error instanceof Error ? error.message : String(error);
  const key = `${provider}:${model}:${wanted}`;
  if ((provider !== "google" && provider !== "xai") || !wanted || clientEffortReplaced.has(key) || !/effort/iu.test(message)) return false;
  clientEffortReplaced.set(key, nearestEffort(wanted, message));
  return true;
}
/** Test seam: the CLI supports --effort again. */
export function resetClaudeEffortSupport(): void {
  claudeEffortUnsupported = false;
}
/** An older Claude CLI without --system-prompt-file: the whole prompt goes as the message again. */
export function claudeSystemFileRejected(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (!/system-prompt-file/iu.test(message) || !/unknown|unrecogni|nieznan/iu.test(message)) return false;
  claudeSystemFileUnsupported = true;
  return true;
}
async function writeClaudeSystemFile(directory: string, lexSystemPrompt: string, stable: string): Promise<string> {
  const file = path.join(directory, "lex-system.md");
  await fsp.writeFile(file, `${lexSystemPrompt}\n\n${stable}`, { mode: 0o600 });
  return file;
}

/**
 * A client that shortens a long user message (agy drops its end, Grok its middle): the stable part
 * goes as the system prompt, and the rest too when it is over the client's limit; the message then
 * carries the end of the prompt, the user's question.
 */
const CLIENT_TAIL_CHARS = 8_000;
export function clientPrompt(prompt: string, limitBytes: number, stable?: string): { system: string; message: string } {
  if (Buffer.byteLength(prompt) <= limitBytes) return { system: stable ?? "", message: prompt };
  return {
    system: [stable, prompt].filter(Boolean).join("\n\n"),
    message: `The complete instructions, case files and conversation of this turn are in your system prompt. Follow them; do not summarise them. The end of the conversation, repeated:\n\n[…]${prompt.slice(-CLIENT_TAIL_CHARS)}`
  };
}

// grok 1.0.116 (measured 2026-12-22): the middle of a user message over about 99 000 characters is
// left out, an MCP result over 20 000 bytes cut (GROK_MAX_MCP_OUTPUT_BYTES), an agent profile over
// 1 MiB refused.
export const GROK_MESSAGE_BYTES = 80_000;
const GROK_ENV = { GROK_MAX_MCP_OUTPUT_BYTES: "2000000" };

export function buildCorpusPrompt(params: ProviderStreamParams): string {
  return [
    "You are the semantic model inside Lex Machina.",
    "Lex Machina supplies the complete conversation context for this turn. Do not read or infer context from any separate host-session history.",
    "",
    "SYSTEM:",
    params.systemPrompt,
    "",
    "CONVERSATION:",
    params.messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`).join("\n\n"),
    "",
    "Continue the conversation now."
  ].join("\n");
}

function buildAccountPrompt(
  params: ProviderStreamParams,
  toolTranscript: string[]
): string {
  const messages = params.messages
    .map((message) =>
      `${message.role.toUpperCase()}:\n${message.content}`
    )
    .join("\n\n");

  const toolSchemas =
    params.tools?.length
      ? JSON.stringify(
          params.tools.map((tool) => ({
            name: tool.function.name,
            description: tool.function.description,
            parameters: tool.function.parameters
          }))
        )
      : "[]";

  const toolProtocol = params.tools?.length
    ? [
        "Lex Machina runtime tools are available only through the protocol below.",
        "Do not use any local CLI, filesystem, shell, browser, web-search, plugin or MCP tools.",
        "If a Lex runtime tool is required, output ONLY one line beginning with:",
        `${TOOL_SENTINEL}{"calls":[{"id":"call_1","name":"tool_name","input":{}}]}`,
        "Use only tool names listed in LEX_RUNTIME_TOOLS.",
        // Each round of tool calls is a separate CLI run with the whole context, so
        // independent reads and checks belong in one round (router, SKILL.md, modules,
        // verification of unrelated provisions); only calls that depend on a result wait.
        "Every tool round starts a new model run and costs the user tens of seconds. Put ALL tool calls you already know you need into ONE line with the prefix written once (several entries in one \"calls\" array, never a second prefix or text after the JSON): e.g. the router together with the SKILL.md and modules you expect, or verification of several independent provisions. Make a further round only for calls that depend on results you have not seen yet.",
        "Do not repeat a search or read whose result is already in LEX_RUNTIME_TOOL_TRANSCRIPT. Verify only the provisions you will actually cite in the answer.",
        "After tool results are supplied, continue the task. When no more tools are needed, return the final answer normally.",
        `LEX_RUNTIME_TOOLS=${toolSchemas}`
      ].join("\n")
    : [
        "No Lex runtime tools are available for this turn.",
        "Do not use any local CLI, filesystem, shell, browser, web-search, plugin or MCP tools."
      ].join("\n");

  return [
    "You are the semantic model inside Lex Machina.",
    "The application, not this CLI, owns privacy gates, legal-source verification and tool execution.",
    "Lex Machina supplies the complete conversation context for this turn. Do not read or infer context from any separate host-session history.",
    "Use only the current Lex Machina system instructions and conversation.",
    toolProtocol,
    "",
    "SYSTEM:",
    params.systemPrompt,
    "",
    "CONVERSATION:",
    messages,
    ...(toolTranscript.length
      ? [
          "",
          "LEX_RUNTIME_TOOL_TRANSCRIPT:",
          toolTranscript.join("\n\n")
        ]
      : []),
    "",
    "Continue the conversation now."
  ].join("\n");
}

/** The provider refused the login itself: signing in again helps, another attempt without it does not. */
export function accountLoginRefused(error: unknown): boolean {
  return /^ACCOUNT_SESSION_(?:AUTH_EXPIRED|NOT_AUTHENTICATED)\b/.test(error instanceof Error ? error.message : String(error));
}

export class AccountSessionManager {
  private anthropicInteractiveLoginConfirmed =
    false;

  // Accounts whose last run was refused for the login. The clients' own status still says "signed in"
  // with an expired session, so the application neither asked for a new login nor started one.
  private readonly refusedLogins = new Set<ProviderId>();

  /** A run's outcome: undefined is a success. Other failures say nothing about the login. */
  noteRunOutcome(provider: ProviderId, error?: unknown): void {
    if (error === undefined) {
      this.refusedLogins.delete(provider);
    } else if (accountLoginRefused(error)) {
      this.refusedLogins.add(provider);
      if (provider === "anthropic") this.anthropicInteractiveLoginConfirmed = false;
    }
  }

  setAnthropicOAuthToken(
    token: string
  ): void {
    const normalized =
      token.trim();
    if (
      normalized.length < 32 ||
      normalized.length > 16_384 ||
      /[\r\n]/.test(
        normalized
      )
    ) {
      throw new Error(
        "INVALID_CLAUDE_OAUTH_TOKEN"
      );
    }
    replaceAnthropicOAuthToken(
      normalized
    );
    this.refusedLogins.delete("anthropic");
  }

  clearAnthropicOAuthToken(): void {
    replaceAnthropicOAuthToken(
      null
    );
  }

  hasAnthropicOAuthToken(): boolean {
    return Boolean(
      currentAnthropicOAuthToken()
    );
  }

  async status(
    provider: ProviderId
  ): Promise<ProviderAccountSessionStatus> {
    if (provider === "deepseek") {
      return { provider, command: "", installed: false, authenticated: false, installHint: installHint(provider), resumeMode: accountSessionResumeMode(provider), managedClientInstalled: false };
    }
    const status = await this.clientStatus(provider);
    return {
      ...status,
      authenticated: status.authenticated && !this.refusedLogins.has(provider),
      managedClientInstalled:
        existsSync(optionalAccountClientDir(provider)) ||
        (provider === "google" && existsSync(agyDir(optionalAccountClientsRoot())))
    };
  }

  private async clientStatus(
    provider: ProviderId
  ): Promise<ProviderAccountSessionStatus> {
    if (provider === "google" && (await currentGoogleClient()) === "antigravity") {
      return this.antigravityStatus();
    }
    const command = CLI_NAMES[provider];
    // The client Lex runs: its own pinned one, else a system-wide CLI (the
    // fallback of ensureAccountExecutable). "Połącz konto" downloads the pinned
    // client whenever it is missing (managedClientInstalled), for every provider.
    // A status that saw only the pinned client reported ChatGPT with a system Codex
    // as "not installed, not logged in" after a login that ran and succeeded.
    const executable =
      pinnedAccountClientExecutable(provider) ??
      await resolveCommand(command);
    if (!executable) {
      return {
        provider,
        command,
        installed: false,
        authenticated: false,
        installHint: installHint(provider),
        resumeMode: accountSessionResumeMode(provider),
        ...(provider === "anthropic"
          ? {
              oauthTokenConfigured:
                this.hasAnthropicOAuthToken()
            }
          : {})
      };
    }

    if (provider === "google") {
      return {
        provider,
        command,
        accountClient: "gemini-cli",
        installed: true,
        authenticated: geminiGoogleLoginPresent(),
        installHint: installHint(provider),
        resumeMode: accountSessionResumeMode(provider)
      };
    }

    let result: RunResult;
    let problem: ProviderAccountSessionStatus["problem"];
    try {
      if (provider === "openai") {
        // The resolved client directly: a status poll must never start the
        // (minutes-long) pinned-client download.
        result = await runDirect(
          executable,
          ["login", "status"],
          undefined,
          accountEnvironment(provider),
          STATUS_TIMEOUT_MS
        );
      } else if (provider === "anthropic") {
        // Probe the resolved client directly: a status poll must never
        // trigger the (minutes-long) pinned-client provisioning.
        result = await runDirect(
          nativeClaudeExecutable(
            executable
          ),
          ["auth", "status"],
          undefined,
          accountEnvironment(provider),
          STATUS_TIMEOUT_MS
        );
      } else {
        const workDir =
          await fsp.mkdtemp(
            path.join(
              os.tmpdir(),
              "lex-grok-auth-"
            )
          );
        try {
          const probe =
            await runGrokAcp(
              null,
              workDir
            );
          result = {
            code:
              probe.authenticated
                ? 0
                : 1,
            stdout:
              "",
            stderr:
              ""
          };
        } finally {
          await fsp.rm(
            workDir,
            {
              recursive:
                true,
              force:
                true
            }
          ).catch(
            () => {}
          );
        }
      }
    } catch (error) {
      if (provider === "xai" && grokSandboxMissing(error)) problem = "SANDBOX_MISSING";
      result = {
        code: 1,
        stdout: "",
        stderr: ""
      };
    }

    const authenticated =
      provider === "openai"
        ? (
            openAiChatGptAuthenticated(
              result
            ) ||
            await storedCodexChatGptAuthPresent()
          )
        : provider ===
            "anthropic"
          ? (
              claudeAutomationCredentialMode(
                accountEnvironment(
                  "anthropic"
                )
              ) !==
                "INTERACTIVE" ||
              this
                .anthropicInteractiveLoginConfirmed ||
              claudeSubscriptionAuthenticated(
                result
              )
            )
          : result.code === 0;

    return {
      provider,
      command,
      installed: true,
      authenticated,
      ...(problem ? { problem } : {}),
      installHint: installHint(provider),
      resumeMode: accountSessionResumeMode(provider),
      ...(provider === "anthropic"
        ? {
            oauthTokenConfigured:
              this.hasAnthropicOAuthToken()
          }
        : {})
    };
  }

  /**
   * Signs the provider account out of its official client (codex logout,
   * claude auth logout, grok logout; Gemini CLI keeps its Google login in
   * ~/.gemini/oauth_creds.json, which is removed). The result is the status
   * read again from the client, not assumed.
   */
  async googleClient(): Promise<GoogleAccountClient> {
    return currentGoogleClient();
  }

  /** Chooses the Google account's client; the status of the chosen one follows. */
  async setGoogleClient(client: GoogleAccountClient): Promise<ProviderAccountSessionStatus> {
    await setGoogleAccountClient(client);
    return this.status("google");
  }

  /** Antigravity CLI: installed by Lex, logged in when `agy login --status` exits 0 (keyring). */
  private async antigravityStatus(): Promise<ProviderAccountSessionStatus> {
    const executable = agyInstalled(optionalAccountClientsRoot());
    const base = { provider: "google" as const, command: "agy", installHint: installHint("google"), resumeMode: accountSessionResumeMode("google"), accountClient: "antigravity" as const };
    if (!executable) return { ...base, installed: false, authenticated: false };
    const result = await runDirect(executable, ["login", "--status"], undefined, accountEnvironment("google"), STATUS_TIMEOUT_MS).catch(
      (): RunResult => ({ code: 1, stdout: "", stderr: "" })
    );
    return { ...base, installed: true, authenticated: result.code === 0 };
  }

  /** The Google account's models in Antigravity (`agy models`, the account's own list). */
  /** The models of the Claude account as its client lists them (the client's `initialize` answer; no model call). */
  async claudeModels(): Promise<Array<{ id: string; label: string }> | null> {
    const result = await runCli(
      "anthropic",
      ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--restricted", "--strict-mcp-config", "--tools", ""],
      `${JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } })}\n`,
      STATUS_TIMEOUT_MS
    ).catch(() => null);
    const models = result ? parseClaudeModels(result.stdout) : [];
    return models.length ? models : null;
  }

  async antigravityModels(): Promise<Array<{ id: string; label: string }> | null> {
    const executable = agyInstalled(optionalAccountClientsRoot());
    if (!executable) return null;
    const result = await runDirect(executable, ["models"], undefined, accountEnvironment("google"), STATUS_TIMEOUT_MS).catch(() => null);
    if (!result || result.code !== 0) return null;
    const models = parseAgyModels(result.stdout);
    return models.length ? models : null;
  }

  async logout(
    provider: ProviderId
  ): Promise<ProviderAccountSessionStatus> {
    if (provider === "anthropic") {
      this.clearAnthropicOAuthToken();
      this.anthropicInteractiveLoginConfirmed = false;
    }
    if (provider === "google" && (await currentGoogleClient()) === "antigravity") {
      const executable = agyInstalled(optionalAccountClientsRoot());
      if (executable) await runDirect(executable, ["logout"], undefined, accountEnvironment("google"), STATUS_TIMEOUT_MS).catch(() => undefined);
    } else if (provider === "google") {
      for (const name of ["oauth_creds.json", "google_accounts.json"]) {
        await fsp.rm(path.join(geminiHome(), name), { force: true });
      }
    } else if (await resolveAccountExecutable(provider)) {
      const args = accountLogoutArgs(provider);
      await runCli(provider, args, undefined, STATUS_TIMEOUT_MS).catch(() => undefined);
    }
    const after = await this.status(provider);
    if (after.authenticated) {
      // Still signed in: a session provisioned in the environment
      // (CLAUDE_CODE_OAUTH_TOKEN, API key) or a client without a logout command.
      throw new Error(`ACCOUNT_SESSION_LOGOUT_FAILED:${provider}`);
    }
    return after;
  }

  /**
   * Removes the client Lex Machina downloaded for the provider (its private
   * account-clients/<provider> directory). The provider login kept by the
   * client in the user profile (~/.codex, ~/.claude, ~/.gemini, ~/.grok) and a
   * system-wide CLI are left alone: "Wyloguj" handles the login.
   */
  async uninstall(
    provider: ProviderId
  ): Promise<AccountClientUninstallResult> {
    if (provider === "deepseek") throw new Error("ACCOUNT_CLIENT_UNSUPPORTED:deepseek");
    const job = this.provisionJobs.get(provider);
    if (
      job &&
      job.progress.stage !== "READY" &&
      job.progress.stage !== "FAILED"
    ) {
      throw new Error(`ACCOUNT_CLIENT_UNINSTALL_BUSY:${provider}`);
    }
    const dir = optionalAccountClientDir(provider);
    const agy = provider === "google" ? agyDir(optionalAccountClientsRoot()) : null;
    const removed = existsSync(dir) || (agy !== null && existsSync(agy));
    try {
      // Retries cover Windows locks left by a client process that is exiting.
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      if (agy) await fsp.rm(agy, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      throw new Error(`ACCOUNT_CLIENT_UNINSTALL_FAILED:${provider}`);
    }
    this.provisionJobs.delete(provider);
    if (provider === "anthropic") {
      this.anthropicInteractiveLoginConfirmed = false;
    }
    return { provider, removed, status: await this.status(provider) };
  }

  async statusAll(): Promise<ProviderAccountSessionStatus[]> {
    return Promise.all(
      (["openai", "anthropic", "xai", "google"] as const)
        .map((provider) => this.status(provider))
    );
  }

  private readonly provisionJobs =
    new Map<ProviderId, { progress: AccountClientProvisionProgress; startedMs: number }>();

  // Downloads the pinned client before login as a background job the UI
  // polls: a first Gemini CLI / Grok Build install takes minutes, and the user
  // must see its stage instead of a silent "Logowanie…" until the window opens.
  startProvision(
    provider: ProviderId
  ): AccountClientProvisionProgress {
    const current = this.provisionJobs.get(provider);
    if (
      current &&
      current.progress.stage !== "READY" &&
      current.progress.stage !== "FAILED"
    ) {
      return this.provisionProgress(provider);
    }
    const startedMs = Date.now();
    const progress: AccountClientProvisionProgress = {
      provider,
      stage: "CHECKING",
      startedAt: new Date(startedMs).toISOString(),
      elapsedMs: 0,
      packagesFetched: 0,
      bytesOnDisk: 0
    };
    const job = { startedMs, progress };
    this.provisionJobs.set(provider, job);
    provisionListeners.set(provider, (tick) => {
      Object.assign(job.progress, tick);
    });
    void (async () => {
      try {
        const executable = await ensureAccountExecutable(provider, { pinnedFirst: true });
        if (!executable) {
          throw new Error(`ACCOUNT_SESSION_CLI_NOT_INSTALLED:${provider}`);
        }
        job.progress.stage = "VERIFYING";
        job.progress.status = await this.status(provider);
        job.progress.stage = "READY";
      } catch (error) {
        job.progress.stage = "FAILED";
        job.progress.error = sanitizeAccountCliFailureDetail(
          error instanceof Error ? error.message : String(error)
        );
      } finally {
        provisionListeners.delete(provider);
      }
    })();
    return this.provisionProgress(provider);
  }

  provisionProgress(
    provider: ProviderId
  ): AccountClientProvisionProgress {
    const job = this.provisionJobs.get(provider);
    if (!job) {
      return { provider, stage: "IDLE", elapsedMs: 0, packagesFetched: 0, bytesOnDisk: 0 };
    }
    return {
      ...job.progress,
      elapsedMs: Date.now() - job.startedMs
    };
  }

  async login(
    provider: ProviderId
  ): Promise<ProviderAccountSessionStatus> {
    if (provider === "openai") resetCodexRefusedModels();
    const current =
      await this.status(
        provider
      );
    if (
      current.installed &&
      current.authenticated
    ) {
      return current;
    }

    const antigravity = provider === "google" && (await currentGoogleClient()) === "antigravity";
    if (provider === "google" && !antigravity) {
      await selectGeminiGoogleLogin();
    }
    const args =
      antigravity
        ? ["login"]
        : accountLoginArgs(
            provider
          );
    const runLogin = (
      loginArgs: string[]
    ) =>
      accountLoginLaunchMode(
        provider
      ) ===
        "VISIBLE_TERMINAL"
        ? process.platform === "darwin"
          ? runVisibleMacLogin(provider, loginArgs, AUTH_TIMEOUT_MS)
          : runVisibleWindowsLogin(
            provider,
            loginArgs,
            AUTH_TIMEOUT_MS
          )
        : runCli(
            provider,
            loginArgs,
            undefined,
            AUTH_TIMEOUT_MS
          );

    let result =
      await runLogin(args);
    if (result.code !== 0) {
      const fallbackArgs =
        accountLoginFallbackArgs(
          provider
        );
      if (fallbackArgs) {
        result =
          await runLogin(
            fallbackArgs
          );
      }
    }
    if (result.code !== 0) {
      throw normalizeCliFailure(provider, result);
    }
    this.refusedLogins.delete(provider);
    if (
      provider ===
        "anthropic"
    ) {
      // The visible official Claude Code login process is authoritative.
      // Some releases do not expose a compatible `auth status` command or
      // emit status text that cannot be parsed reliably. The real Claude
      // invocation remains the end-to-end authentication check.
      this
        .anthropicInteractiveLoginConfirmed =
        true;
    }
    const status =
      await this.status(
        provider
      );
    if (!status.authenticated) {
      throw new Error(
        `ACCOUNT_SESSION_NOT_SUBSCRIPTION_AUTH:${provider}`
      );
    }
    return status;
  }

  /**
   * One Claude run for an AUTO legal turn: the model reads skills and their
   * subfolders itself and calls the Lex tools over MCP, all in one process,
   * instead of one CLI start and a full re-sent prompt per tool round.
   */
  /**
   * One Claude run with the Lex tools over MCP, and the skill corpus read by the client itself when given.
   * Without it the application put the step's skills in the prompt (a pleading's stage): the tools ran over a
   * text protocol before, each round a new run writing the whole step again (live test 2026-12-22: 116
   * thousand tokens per round).
   */
  async runClaudeWithCorpus(args: {
    prompt: string;
    images?: LlmImage[];
    corpus?: NativeCorpusAccess;
    tools: NormalizedToolSchema[];
    runTools: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>;
    onToolCall?: (call: NormalizedToolCall) => void;
    abortSignal?: AbortSignal;
    caseKey?: string;
    /** ProviderStreamParams.longWork: the read text is kept for an hour from the first message. */
    longWork?: boolean;
    continuityKey?: string;
    clientModel?: string | null;
    // Fresh host session: no resume, no recorded thread.
    fresh?: boolean;
    // The answer's text while Claude writes it (chat preview).
    onText?: (text: string) => void;
    // The stable part of the Lex instructions, sent as the system prompt (cached between calls).
    stableSystem?: string;
    effort?: AccountEffort;
  }): Promise<string> {
    await assertSubscriptionAccount("anthropic", args.abortSignal);
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-corpus-"));
    const bridge = await startToolBridge(args.runTools, args.onToolCall);
    try {
      const schemaFile = path.join(workDir, "tools.json");
      await fsp.writeFile(
        schemaFile,
        JSON.stringify(
          args.tools.map((tool) => ({
            name: tool.function.name,
            description: tool.function.description,
            parameters: tool.function.parameters
          }))
        ),
        { mode: 0o600 }
      );
      const mcpConfig = path.join(workDir, "mcp.json");
      await fsp.writeFile(
        mcpConfig,
        JSON.stringify({
          mcpServers: {
            lex: {
              type: "stdio",
              command: process.execPath,
              args: [lexToolsMcpServerPath()],
              env: {
                LEX_TOOL_PIPE: bridge.pipe,
                LEX_TOOL_TOKEN: bridge.token,
                LEX_TOOL_SCHEMAS: schemaFile
              }
            }
          }
        }),
        { mode: 0o600 }
      );
      const systemPrompt =
        "You are the semantic model inside Lex Machina. Lex Machina owns privacy gates and legal-source verification. " +
        (args.corpus
          ? "Your working directory is the Lex legal skill corpus: read skills and their modules with Read, Glob and Grep; they are read-only. "
          : "The skills and modules of this step are in the instructions and the conversation. ") +
        "Use the mcp__lex tools for legal verification, case law and legal sources. Do not access anything else. " +
        "A resumed host session is continuity context only: never reuse facts from earlier host turns unless they are also in the current Lex Machina request.";
      const ttl = claudeConversationTtl(args.caseKey, args.longWork);
      const input = claudeCachedInput(args.prompt, args.images, args.stableSystem, args.caseKey, ttl);
      const systemFile = input.system ? await writeClaudeSystemFile(workDir, systemPrompt, input.system) : undefined;
      const run = (tail: string[]) =>
        runCli(
          "anthropic",
          claudeCorpusArgs(systemPrompt, mcpConfig, [
            ...input.args,
            ...(args.clientModel ? ["--model", args.clientModel] : []),
            ...claudeEffortArgs(args.effort),
            ...tail
          ], systemFile, accountModelWebSearchAllowed(), Boolean(args.corpus), args.corpus ? inactiveCorpusFolders(args.corpus.root) : []),
          input.stdin,
          COMMAND_TIMEOUT_MS,
          args.corpus?.root ?? workDir,
          args.abortSignal,
          {
            settleOnStdout: claudeResultReady,
            firstOutputTimeoutMs: CLAUDE_FIRST_OUTPUT_TIMEOUT_MS,
            env: claudeTtlEnvironment(ttl),
            ...(args.onText ? { onStdoutLine: claudeStdoutLines(args.onText)! } : {})
          }
        );
      let result: RunResult | null = null;
      const savedSessionId = args.fresh ? null : await readAccountSessionId("anthropic", args.continuityKey);
      if (savedSessionId) {
        result = await run(["--resume", savedSessionId]);
        const outcome = parseClaudeResult(result.stdout);
        if (result.code !== 0 || outcome?.isError) {
          const detail = `${result.stderr}\n${result.stdout}\n${outcome?.text ?? ""}`;
          if (!isMissingResumableSessionMessage(detail)) throw normalizeCliFailure("anthropic", result);
          await clearAccountSessionId("anthropic", args.continuityKey);
          result = null;
        }
      }
      if (!result) result = await run([]);
      const parsed = parseClaudeResult(result.stdout);
      if (result.code !== 0 || !parsed || parsed.isError) {
        throw normalizeCliFailure("anthropic", {
          ...result,
          code: result.code === 0 ? 1 : result.code,
          stderr: [result.stderr, parsed?.text ?? ""].filter(Boolean).join("\n")
        });
      }
      if (args.corpus) reportNativeReads(args.corpus, result.stdout);
      if (parsed.sessionId && !args.fresh) {
        await writeAccountSessionId("anthropic", parsed.sessionId, args.continuityKey);
      }
      return parsed.text;
    } finally {
      conversationAnswered(args.caseKey);
      await bridge.close().catch(() => undefined);
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * ChatGPT (Codex CLI) with the Lex runtime tools over one MCP server, in one process: Codex
   * runs the tool loop itself and its backend caches the unchanged prefix. Before, each tool
   * call started a new CLI with the whole prompt again (up to 12 times a turn, ~120k tokens
   * each: minutes). No shell, no files, no account MCP servers; LEX_CODEX_MCP=0 restores the
   * text loop.
   */
  async runCodexWithTools(args: {
    prompt: string;
    tools: NormalizedToolSchema[];
    runTools: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>;
    onToolCall?: (call: NormalizedToolCall) => void;
    abortSignal?: AbortSignal;
    clientModel?: string | null;
    onWebUse?: AccountWebUse;
    effort?: AccountEffort;
  }): Promise<string> {
    await assertSubscriptionAccount("openai", args.abortSignal);
    const webSearch = accountModelWebSearchAllowed();
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-codex-"));
    const bridge = await startToolBridge(args.runTools, args.onToolCall);
    try {
      const schemaFile = path.join(workDir, "tools.json");
      await fsp.writeFile(
        schemaFile,
        JSON.stringify(args.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters }))),
        { mode: 0o600 }
      );
      const outputPath = path.join(workDir, "last-message.txt");
      const preferred = args.clientModel ?? codexAccountModel();
      const candidates = codexModelCandidates(preferred);
      let lastFailure: Error | null = null;
      for (let index = 0; index < candidates.length; index += 1) {
        const model = candidates[index]!;
        await fsp.rm(outputPath, { force: true }).catch(() => {});
        const result = await runCli(
          "openai",
          codexToolArgs(workDir, outputPath, model, {
            command: process.execPath,
            args: [lexToolsMcpServerPath()],
            env: { LEX_TOOL_PIPE: bridge.pipe, LEX_TOOL_TOKEN: bridge.token, LEX_TOOL_SCHEMAS: schemaFile }
          }, webSearch, args.effort),
          `${CODEX_TOOL_NOTE}\n\n${args.prompt}`,
          COMMAND_TIMEOUT_MS,
          workDir,
          args.abortSignal
        );
        if (result.code !== 0) {
          const failure = normalizeCliFailure("openai", result);
          lastFailure = failure;
          // The same model once more without the reasoning setting it rejected.
          if (codexEffortRejected(failure)) { index -= 1; continue; }
          if (failure.message.startsWith("ACCOUNT_SESSION_MODEL_UNSUPPORTED:")) {
            noteCodexRefusedModel(model);
            continue;
          }
          throw failure;
        }
        if (webSearch) for (const query of codexWebSearches(result.stdout)) args.onWebUse?.({ tool: "WebSearch", query });
        const written = await fsp.readFile(outputPath, "utf8").catch(() => "");
        const text = written.trim() || parseCodexFinalText(result.stdout);
        if (text) return text;
        throw new Error(`ACCOUNT_SESSION_EMPTY_RESPONSE:openai:${codexRunSummary(result.stdout)}`);
      }
      throw lastFailure ?? new Error("ACCOUNT_SESSION_CLI_FAILED:openai:1");
    } finally {
      await bridge.close().catch(() => undefined);
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Gemini CLI with the Lex tools over one MCP server in one process (the same bridge as Claude
   * and Codex): the trusted temporary workspace holds the server and excludes the CLI's own
   * tools. Before, Gemini answered without the Lex tools or the app restarted it per tool call.
   */
  async runGeminiWithTools(args: {
    prompt: string;
    tools: NormalizedToolSchema[];
    runTools: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>;
    onToolCall?: (call: NormalizedToolCall) => void;
    abortSignal?: AbortSignal;
    clientModel?: string | null;
    effort?: AccountEffort;
    // The stable part of the instructions and case files (the same in every call of a matter).
    stableSystem?: string;
    onText?: (text: string) => void;
  }): Promise<string> {
    if ((await currentGoogleClient()) === "antigravity") {
      return this.runAntigravity(args.prompt, args);
    }
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-gemini-"));
    const bridge = await startToolBridge(args.runTools, args.onToolCall);
    try {
      const schemaFile = path.join(workDir, "tools.json");
      await fsp.writeFile(
        schemaFile,
        JSON.stringify(args.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters }))),
        { mode: 0o600 }
      );
      await fsp.mkdir(path.join(workDir, ".gemini"));
      await fsp.writeFile(
        path.join(workDir, ".gemini", "settings.json"),
        geminiToolSettings({
          command: process.execPath,
          args: [lexToolsMcpServerPath()],
          env: { LEX_TOOL_PIPE: bridge.pipe, LEX_TOOL_TOKEN: bridge.token, LEX_TOOL_SCHEMAS: schemaFile }
        }),
        { mode: 0o600 }
      );
      const result = await runCli(
        "google",
        ["-p", "", "-o", "json", "--approval-mode", "default", "--skip-trust", "--allowed-mcp-server-names", "lex", ...(args.clientModel ? ["-m", args.clientModel] : [])],
        [args.stableSystem, args.prompt].filter(Boolean).join("\n\n"),
        COMMAND_TIMEOUT_MS,
        workDir,
        args.abortSignal,
        // The temporary workspace is trusted for this run only (its MCP server loads).
        { env: { GEMINI_CLI_TRUST_WORKSPACE: "true" } }
      );
      return geminiAnswer(result);
    } finally {
      await bridge.close().catch(() => undefined);
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Antigravity CLI: one headless turn of the Lex agent (custom agent, no host tools), the prompt
   * on stdin (stream-json), the Lex tools as the workspace MCP server when the turn has tools.
   * A fresh conversation each time: Lex sends the whole context itself.
   */
  async runAntigravity(
    prompt: string,
    args: {
      tools?: NormalizedToolSchema[];
      runTools?: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>;
      onToolCall?: (call: NormalizedToolCall) => void;
      abortSignal?: AbortSignal;
      clientModel?: string | null;
      effort?: AccountEffort;
      stableSystem?: string;
      onText?: (text: string) => void;
    } = {}
  ): Promise<string> {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-agy-"));
    const bridge = args.tools?.length && args.runTools ? await startToolBridge(args.runTools, args.onToolCall) : null;
    const split = clientPrompt(prompt, AGY_MESSAGE_BYTES, args.stableSystem);
    try {
      await fsp.mkdir(path.join(workDir, ".agents", "agents"), { recursive: true });
      await fsp.writeFile(
        path.join(workDir, ".agents", "agents", "lex.md"),
        agyAgentFile(
          [
            "You are the model of Lex Machina, a legal application for Polish lawyers.",
            split.system
              ? "The application's instructions and the case context stand below, between the ~ lines, and in the user's message: follow them exactly."
              : "The user's message holds the application's full instructions and the case context: follow them exactly.",
            bridge
              ? "Use only the tools of the lex server, as the instructions allow; you have no file, shell or web tools of your own."
              : "You have no tools in this turn: answer from the message."
          ].join("\n"),
          split.system
        ),
        { mode: 0o600 }
      );
      if (bridge && args.tools) {
        const schemaFile = path.join(workDir, "tools.json");
        await fsp.writeFile(
          schemaFile,
          JSON.stringify(args.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters }))),
          { mode: 0o600 }
        );
        await fsp.writeFile(
          path.join(workDir, ".agents", "mcp_config.json"),
          agyMcpConfig(
            {
              command: process.execPath,
              args: [lexToolsMcpServerPath()],
              env: { LEX_TOOL_PIPE: bridge.pipe, LEX_TOOL_TOKEN: bridge.token, LEX_TOOL_SCHEMAS: schemaFile, LEX_TOOL_RESULT_BYTES: String(AGY_TOOL_RESULT_BYTES) }
            },
            [...args.tools.map((tool) => tool.function.name), AGY_PART_TOOL]
          ),
          { mode: 0o600 }
        );
      }
      const result = await runCli(
        "google",
        [
          ...agyRunArgs({ model: args.clientModel ?? null, ...(args.effort ? { effort: args.effort } : {}), timeoutMinutes: Math.round(COMMAND_TIMEOUT_MS / 60_000) }),
          "--settings",
          agySettings(workDir)
        ],
        agyStdin(split.message),
        COMMAND_TIMEOUT_MS,
        workDir,
        args.abortSignal,
        args.onText ? { onStdoutLine: agyLiveLines(args.onText) } : {}
      );
      return agyAnswer(result, (failure) => normalizeCliFailure("google", failure));
    } finally {
      await bridge?.close().catch(() => undefined);
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Grok (ACP) with the Lex tools as the session's MCP server, in one agent process: the agent
   * finds them (search_tool) and runs them (use_tool) with the client's permission, given to
   * Lex tools only. A fresh session (the app sends the whole context).
   */
  async runGrokWithTools(args: {
    prompt: string;
    tools: NormalizedToolSchema[];
    runTools: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>;
    onToolCall?: (call: NormalizedToolCall) => void;
    abortSignal?: AbortSignal;
    onWebUse?: AccountWebUse;
    effort?: AccountEffort;
    stableSystem?: string;
    onText?: (text: string) => void;
  }): Promise<string> {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lex-account-grok-"));
    const web = accountModelWebSearchAllowed() ? (args.onWebUse ?? (() => undefined)) : null;
    // Over HTTP: under --sandbox strict a stdio server of the application cannot start.
    const bridge = await startHttpToolServer(
      args.tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters })),
      args.runTools,
      args.onToolCall
    );
    try {
      let grok: Awaited<ReturnType<typeof runGrokAcp>>;
      try {
        grok = await runGrokAcp(args.prompt, workDir, args.abortSignal, null, { url: bridge.url, token: bridge.token }, web, {
          ...(args.stableSystem ? { stable: args.stableSystem } : {}),
          ...(args.effort ? { effort: args.effort } : {}),
          ...(args.onText ? { onText: args.onText } : {})
        });
      } catch (error) {
        throw codedGrokFailure(error);
      }
      if (!grok.authenticated) throw new Error("ACCOUNT_SESSION_NOT_AUTHENTICATED:xai");
      if (!grok.text) throw new Error("ACCOUNT_SESSION_EMPTY_RESPONSE:xai");
      return grok.text;
    } finally {
      await bridge.close().catch(() => undefined);
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async runText(
    provider: ProviderId,
    prompt: string,
    abortSignal?: AbortSignal,
    continuityKey?: string,
    // Claude only (stream-json input); other CLIs get the text.
    images: LlmImage[] = [],
    // A model chosen for the account session; null lets the client decide.
    clientModel: string | null = null,
    // Fresh host session: no resume, no takeover of the latest CLI session, no
    // recorded thread (self-contained router and document-generator calls).
    fresh = false,
    // Claude: the answer's text while it is written (chat preview).
    onText?: (text: string) => void,
    // Claude: the stable part of the Lex instructions as the system prompt (cached between calls).
    stableSystem?: string,
    // Claude: --effort; Codex: model_reasoning_effort (task 01).
    effort?: AccountEffort
  ): Promise<string> {
    const workDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), "lex-account-session-")
    );
    const allowExternalTakeover =
      !fresh &&
      (
        !continuityKey ||
        !await hasPinnedAccountSession(
          provider
        )
      );
    try {
      if (
        provider === "openai" ||
        provider === "anthropic"
      ) {
        await assertSubscriptionAccount(
          provider,
          abortSignal
        );
      }

      if (provider === "openai") {
        const outputPath =
          path.join(
            workDir,
            "last-message.txt"
          );
        const preferredModel =
          clientModel ??
          codexAccountModel();
        const candidateModels =
          codexModelCandidates(preferredModel);

        let result:
          RunResult | null =
            null;
        let lastFailure:
          Error | null =
            null;
        let savedSessionId =
          fresh
            ? null
            : await readAccountSessionId(
                provider,
                continuityKey
              );

        const runCodex = async (
          candidateModel: string,
          tail: string[]
        ): Promise<RunResult> => {
          await fsp.rm(
            outputPath,
            {
              force: true
            }
          ).catch(() => {});
          return runCli(
            provider,
            codexExecArgs(
              workDir,
              outputPath,
              candidateModel,
              tail,
              effort
            ),
            prompt,
            COMMAND_TIMEOUT_MS,
            workDir,
            abortSignal
          );
        };

        for (
          const candidateModel
          of candidateModels
        ) {
          let attempt:
            RunResult | null =
              null;

          if (savedSessionId) {
            const resumed =
              await runCodex(
                candidateModel,
                [
                  "resume",
                  savedSessionId,
                  "-"
                ]
              );
            if (
              resumed.code === 0
            ) {
              attempt =
                resumed;
            } else {
              const detail =
                resumed.stderr +
                "\n" +
                resumed.stdout;
              if (
                isMissingResumableSessionMessage(
                  detail
                )
              ) {
                await clearAccountSessionId(
                  provider,
                  continuityKey
                );
                savedSessionId =
                  null;
              } else {
                const failure =
                  normalizeCliFailure(
                    provider,
                    resumed
                  );
                lastFailure =
                  failure;
                if (
                  failure.message
                    .startsWith(
                      "ACCOUNT_SESSION_MODEL_UNSUPPORTED:"
                    )
                ) {
                  noteCodexRefusedModel(candidateModel);
                  continue;
                }
                throw failure;
              }
            }
          }

          if (
            !attempt &&
            allowExternalTakeover
          ) {
            const latest =
              await runCodex(
                candidateModel,
                [
                  "resume",
                  "--last",
                  "--all",
                  "-"
                ]
              );
            if (
              latest.code === 0
            ) {
              attempt =
                latest;
            } else {
              const detail =
                latest.stderr +
                "\n" +
                latest.stdout;
              if (
                !isMissingResumableSessionMessage(
                  detail
                )
              ) {
                const failure =
                  normalizeCliFailure(
                    provider,
                    latest
                  );
                lastFailure =
                  failure;
                if (
                  failure.message
                    .startsWith(
                      "ACCOUNT_SESSION_MODEL_UNSUPPORTED:"
                    )
                ) {
                  noteCodexRefusedModel(candidateModel);
                  continue;
                }
                throw failure;
              }
            }
          }

          if (!attempt) {
            attempt =
              await runCodex(
                candidateModel,
                ["-"]
              );
          }

          if (
            attempt.code !== 0
          ) {
            const failure =
              normalizeCliFailure(
                provider,
                attempt
              );
            lastFailure =
              failure;
            if (
              failure.message
                .startsWith(
                  "ACCOUNT_SESSION_MODEL_UNSUPPORTED:"
                )
            ) {
              noteCodexRefusedModel(candidateModel);
              continue;
            }
            throw failure;
          }

          result =
            attempt;
          break;
        }

        if (!result) {
          throw (
            lastFailure ??
            new Error(
              "ACCOUNT_SESSION_CLI_FAILED:openai:1"
            )
          );
        }

        const threadId =
          parseCodexThreadId(
            result.stdout
          );
        if (threadId && !fresh) {
          await writeAccountSessionId(
            provider,
            threadId,
            continuityKey
          );
        }

        try {
          const finalText =
            await fsp.readFile(
              outputPath,
              "utf8"
            );
          if (finalText.trim()) {
            return finalText.trim();
          }
        } catch {
          // Fall through to JSONL parsing.
        }
        const finalText =
          parseCodexFinalText(
            result.stdout
          );
        if (finalText) {
          return finalText;
        }
        throw new Error(
          `ACCOUNT_SESSION_EMPTY_RESPONSE:openai:${codexRunSummary(result.stdout)}`
        );
      }

      if (
        provider ===
          "anthropic"
      ) {
        const lexSystemPrompt =
          "You are the semantic model inside Lex Machina. Lex Machina owns privacy gates, legal-source verification and all tool execution. Current Lex Machina instructions override prior host-session instructions. A resumed host session is continuity context only: never reuse, reveal or infer facts from earlier host turns unless those facts are also present in the current Lex Machina request. Do not access local files, external services or tools.";
        const input = claudeCachedInput(prompt, images, stableSystem);
        const systemFile = input.system ? await writeClaudeSystemFile(workDir, lexSystemPrompt, input.system) : undefined;
        const commonArgs =
          claudeHeadlessArgs(
            lexSystemPrompt,
            [
              ...input.args,
              ...(clientModel
                ? ["--model", clientModel]
                : []),
              ...claudeEffortArgs(effort)
            ],
            systemFile
          );
        const hostCwd =
          workDir;
        const runClaude = async (
          tail: string[]
        ): Promise<RunResult> => {
          const run = await runCli(
            provider,
            [
              ...commonArgs,
              ...tail
            ],
            input.stdin,
            COMMAND_TIMEOUT_MS,
            hostCwd,
            abortSignal,
            {
              settleOnStdout:
                claudeResultReady,
              firstOutputTimeoutMs:
                CLAUDE_FIRST_OUTPUT_TIMEOUT_MS,
              ...(onText ? { onStdoutLine: claudeStdoutLines(onText)! } : {})
            }
          );
          // An early-settled error result must still take the failure path
          // (e.g. stale --resume id falls back to a fresh Lex session).
          const outcome =
            parseClaudeResult(
              run.stdout
            );
          if (outcome?.isError) {
            return {
              code:
                run.code === 0
                  ? 1
                  : run.code,
              stdout: "",
              stderr: [
                run.stderr.trim(),
                outcome.text
              ]
                .filter(Boolean)
                .join("\n")
            };
          }
          return run;
        };

        let result:
          RunResult | null =
            null;
        const savedSessionId =
          fresh
            ? null
            : await readAccountSessionId(
                provider,
                continuityKey
              );
        if (savedSessionId) {
          result =
            await runClaude([
              "--resume",
              savedSessionId
            ]);
          if (
            result.code !== 0
          ) {
            const detail =
              result.stderr +
              "\n" +
              result.stdout;
            if (
              isMissingResumableSessionMessage(
                detail
              )
            ) {
              await clearAccountSessionId(
                provider,
                continuityKey
              );
              result =
                null;
            } else {
              throw normalizeCliFailure(
                provider,
                result
              );
            }
          }
        }

        if (!result) {
          result =
            await runClaude([]);
        }

        if (result.code !== 0) {
          throw normalizeCliFailure(
            provider,
            result
          );
        }
        const parsed =
          parseClaudeResult(
            result.stdout
          );
        if (!parsed) {
          throw new Error(
            "ACCOUNT_SESSION_EMPTY_RESPONSE:anthropic"
          );
        }

        if (parsed.sessionId && !fresh) {
          await writeAccountSessionId(
            provider,
            parsed.sessionId,
            continuityKey
          );
        }
        return parsed.text;
      }

      if (provider === "google" && (await currentGoogleClient()) === "antigravity") {
        return await this.runAntigravity(prompt, { ...(abortSignal ? { abortSignal } : {}), clientModel, ...(effort ? { effort } : {}), ...(onText ? { onText: (text: string) => onText(liveDraft(text)) } : {}) });
      }
      if (provider === "google") {
        // Headless Gemini CLI: the prompt on stdin, JSON result, read-only
        // approval mode in an empty temporary workspace; never resumes a
        // session (Lex sends the whole context itself).
        const result =
          await runCli(
            provider,
            [
              "-p",
              "",
              "-o",
              "json",
              "--approval-mode",
              "plan",
              "--skip-trust",
              ...(clientModel ? ["-m", clientModel] : [])
            ],
            prompt,
            COMMAND_TIMEOUT_MS,
            workDir,
            abortSignal
          );
        return geminiAnswer(result);
      }

      const savedSessionId =
        fresh
          ? null
          : await readAccountSessionId(
              provider,
              continuityKey
            );
      const resumeSessionId =
        savedSessionId ??
        (
          allowExternalTakeover
            ? await discoverLatestGrokSessionId()
            : null
        );
      let grok: Awaited<ReturnType<typeof runGrokAcp>>;
      try {
        grok =
          await runGrokAcp(
            prompt,
            workDir,
            abortSignal,
            resumeSessionId,
            undefined,
            null,
            { ...(effort ? { effort } : {}), ...(onText ? { onText: (text: string) => onText(liveDraft(text)) } : {}) }
          );
      } catch (error) {
        throw codedGrokFailure(error);
      }
      if (
        !grok.authenticated
      ) {
        throw new Error(
          "ACCOUNT_SESSION_NOT_AUTHENTICATED:xai"
        );
      }
      if (
        !grok.text
      ) {
        throw new Error(
          "ACCOUNT_SESSION_EMPTY_RESPONSE:xai"
        );
      }
      if (grok.sessionId && !fresh) {
        await writeAccountSessionId(
          provider,
          grok.sessionId,
          continuityKey
        );
      }
      return grok.text;
    } finally {
      await fsp.rm(
        workDir,
        {
          recursive: true,
          force: true
        }
      ).catch(() => {});
    }

  }
}

type CliUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; seen: boolean };
const cliUsageScope = new AsyncLocalStorage<CliUsage>();

/**
 * Tokens a signed-in client prints with its answer (user, 2026-11-20: the usage table showed 0 for
 * account models): Codex "turn.completed" usage (input with cached), Claude's "result" usage (input
 * without the cache, added here), Antigravity's result; Grok reports over ACP (noteGrokUsage).
 */
export function cliUsageOf(stdout: string): Omit<CliUsage, "seen"> | null {
  const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let seen = false;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{") || !trimmed.includes("usage")) continue;
    let event: { type?: unknown; event?: unknown; usage?: Record<string, unknown>; result?: { usage?: Record<string, unknown> } };
    try {
      event = JSON.parse(trimmed) as typeof event;
    } catch {
      continue;
    }
    // Antigravity's result: the input without the cached part, the reasoning apart from the output.
    if (event.event === "result" && event.result?.usage) {
      const read = num(event.result.usage.cache_read_tokens);
      total.inputTokens += num(event.result.usage.input_tokens) + read;
      total.cacheReadTokens += read;
      total.outputTokens += num(event.result.usage.output_tokens) + num(event.result.usage.thinking_tokens);
      seen = true;
      continue;
    }
    const usage = event.usage;
    if (!usage || typeof usage !== "object") continue;
    if (event.type === "turn.completed") {
      total.inputTokens += num(usage.input_tokens);
      total.cacheReadTokens += num(usage.cached_input_tokens);
      total.outputTokens += num(usage.output_tokens);
      seen = true;
    } else if (event.type === "result") {
      const read = num(usage.cache_read_input_tokens);
      const written = num(usage.cache_creation_input_tokens);
      total.inputTokens += num(usage.input_tokens) + read + written;
      total.cacheReadTokens += read;
      total.cacheWriteTokens += written;
      total.outputTokens += num(usage.output_tokens);
      seen = true;
    }
  }
  return seen ? total : null;
}

/** Tokens of a Grok turn (ACP prompt result, `_meta.usage`; the input includes the cached part). */
function noteGrokUsage(answered: Record<string, unknown>): void {
  const usage = (answered._meta as { usage?: Record<string, unknown> } | undefined)?.usage;
  if (!usage) return;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  addCliUsage({ inputTokens: num(usage.inputTokens), outputTokens: num(usage.outputTokens), cacheReadTokens: num(usage.cachedReadTokens), cacheWriteTokens: num(usage.cacheCreationTokens) });
}

function addCliUsage(usage: Omit<CliUsage, "seen">): void {
  const meter = cliUsageScope.getStore();
  if (!meter) return;
  meter.inputTokens += usage.inputTokens;
  meter.outputTokens += usage.outputTokens;
  meter.cacheReadTokens += usage.cacheReadTokens;
  meter.cacheWriteTokens += usage.cacheWriteTokens;
  meter.seen = true;
}

/** For the log: the cache written for five minutes and for an hour (their prices differ), the model, and how the output divides. */
export function cliRunDetail(stdout: string): Record<string, unknown> {
  const detail = { write5m: 0, write1h: 0, textChars: 0, toolChars: 0, thinkingChars: 0 };
  const models = new Set<string>();
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("{") || !/"type":"(?:result|assistant)"/u.test(line)) continue;
    try {
      const event = JSON.parse(line) as {
        type?: string;
        usage?: { cache_creation?: { ephemeral_5m_input_tokens?: unknown; ephemeral_1h_input_tokens?: unknown } };
        modelUsage?: Record<string, unknown>;
        message?: { content?: Array<{ type?: string; text?: string; thinking?: string; input?: unknown }> };
      };
      if (event.type === "result") {
        detail.write5m += count(event.usage?.cache_creation?.ephemeral_5m_input_tokens);
        detail.write1h += count(event.usage?.cache_creation?.ephemeral_1h_input_tokens);
        for (const model of Object.keys(event.modelUsage ?? {})) models.add(model);
        continue;
      }
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block.type === "text") detail.textChars += block.text?.length ?? 0;
        if (block.type === "thinking") detail.thinkingChars += block.thinking?.length ?? 0;
        if (block.type === "tool_use") detail.toolChars += JSON.stringify(block.input ?? {}).length;
      }
    } catch {
      continue;
    }
  }
  return { ...detail, ...(models.size ? { models: [...models] } : {}) };
}

function noteCliUsage(stdout: string, args: readonly string[] = [], stdinText?: string): void {
  // LEX_MODEL_CALL_LOG=1: one line per client run (a model call may run the client several times),
  // with the system file's size and digest, to see which run writes the cache again and why.
  if (process.env.LEX_MODEL_CALL_LOG === "1") {
    const run = cliUsageOf(stdout);
    const turns = /"num_turns"\s*:\s*(\d+)/u.exec(stdout)?.[1];
    const at = args.indexOf("--system-prompt-file");
    let system: { systemChars: number; systemDigest: string } | null = null;
    try {
      const text = at >= 0 ? readFileSync(args[at + 1]!, "utf8") : "";
      if (text) system = { systemChars: text.length, systemDigest: createHash("sha256").update(text).digest("hex").slice(0, 12) };
    } catch {
      system = null;
    }
    if (run) console.error(`CLI_RUN:${JSON.stringify({ ...run, ...cliRunDetail(stdout), ...(turns ? { turns: Number(turns) } : {}), ...(system ?? {}), stdinChars: stdinText?.length ?? 0 })}`);
    // Grouped by model message: calls joined by " + " came in one response (one round).
    const groups = new Map<string, string[]>();
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.startsWith("{") || !line.includes('"tool_use"')) continue;
      const id = /"message":\{"id":"([^"]+)"/u.exec(line)?.[1] ?? /"id":"(msg_[^"]+)"/u.exec(line)?.[1] ?? line.slice(0, 40);
      for (const use of claudeToolUses(line)) {
        const arg = Object.values(use.input).find((value) => typeof value === "string") as string | undefined;
        const label = arg ? `${use.name.replace(/^mcp__lex__/u, "")}(${arg.slice(0, 50)})` : use.name;
        groups.set(id, [...(groups.get(id) ?? []), label]);
      }
    }
    const tools = [...groups.values()].map((group) => group.join(" + "));
    if (tools.length) console.error(`CLI_TOOLS:${JSON.stringify(tools)}`);
  }
  // Only Claude's client prints its account's limit.
  noteAccountLimit("anthropic", stdout);
  const usage = cliUsageOf(stdout);
  if (usage) addCliUsage(usage);
}

export async function streamAccountSession(
  manager: AccountSessionManager,
  provider: ProviderId,
  params: ProviderStreamParams
): Promise<ProviderStreamResult> {
  const meter: CliUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, seen: false };
  let result: ProviderStreamResult;
  try {
    result = await cliUsageScope.run(meter, () => streamAccountSessionText(manager, provider, params));
  } catch (error) {
    manager.noteRunOutcome(provider, error);
    // What the client had used before it failed or was stopped.
    if (meter.seen) reportUsage(meter);
    throw error;
  }
  manager.noteRunOutcome(provider);
  if (!meter.seen || result.usage) return result;
  return {
    ...result,
    usage: { inputTokens: meter.inputTokens, outputTokens: meter.outputTokens, cacheReadTokens: meter.cacheReadTokens, cacheWriteTokens: meter.cacheWriteTokens }
  };
}

async function streamAccountSessionText(
  manager: AccountSessionManager,
  provider: ProviderId,
  requested: ProviderStreamParams
): Promise<ProviderStreamResult> {
  // Without a matter's key there is no thread to resume. The keyless calls (a step's supplement, a check)
  // shared one saved thread: a supplement resumed another case's session from hours before, with its model and
  // 830 thousand tokens of its history (live test 2026-12-22).
  const params: ProviderStreamParams = {
    ...requested,
    ...(requested.continuityKey ? {} : { accountContinuity: "none" as const }),
    // The application's checks have read the full results; the model gets each repetition once.
    ...(requested.runTools ? { runTools: compactToolResults(requested.runTools) } : {})
  };
  const allowedTools = new Set(
    (params.tools ?? [])
      .map((tool) => tool.function.name)
  );
  const toolTranscript: string[] = [];
  // Claude writes the answer into the chat preview as it goes, so do Antigravity and Grok (Codex at the end).
  const live = provider === "openai" ? undefined : liveTextSink(params.callbacks);
  const claudeTools = params.nativeCorpus || (params.tools?.length && process.env.LEX_CLAUDE_MCP?.trim() !== "0");
  if (provider === "anthropic" && claudeTools && params.runTools) {
    const onToolCall = params.callbacks?.onToolCallStart;
    const first = params.accountCacheFrom ? claudeStableFromMain(params, params.accountCacheFrom) : claudeStableSystem(params);
    const nativeCorpus = params.nativeCorpus;
    const runTools = params.runTools;
    const runCorpus = (cached: ReturnType<typeof claudeStableSystem>) => manager.runClaudeWithCorpus({
      prompt: buildCorpusPrompt(cached.params),
      ...(params.accountEffort ? { effort: params.accountEffort } : {}),
      ...(cached.stable ? { stableSystem: cached.stable } : {}),
      images: messageImages(params),
      ...(nativeCorpus ? { corpus: nativeCorpus } : {}),
      tools: params.tools ?? [],
      runTools,
      ...(onToolCall || live
        ? {
            onToolCall: (call: NormalizedToolCall) => {
              live?.reset();
              onToolCall?.(call);
            }
          }
        : {}),
      ...(live ? { onText: live.push } : {}),
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
      ...(params.continuityKey ? { continuityKey: params.continuityKey } : {}),
      ...(params.caseKey ?? params.accountCacheFrom?.caseKey ? { caseKey: params.caseKey ?? params.accountCacheFrom!.caseKey! } : {}),
      ...(params.longWork ? { longWork: true } : {}),
      clientModel: accountSessionClientModel(provider, params.model),
      fresh: params.accountContinuity === "none"
    });
    let text: string;
    try {
      text = await runCorpus(first);
    } catch (error) {
      if (claudeEffortRejected(error) || claudeCacheMarksRejected(error)) text = await runCorpus(first);
      else if (!first.stable || !claudeSystemFileRejected(error)) throw error;
      else text = await runCorpus({ stable: undefined, params });
    }
    if (!text.trim()) throw new Error("ACCOUNT_SESSION_EMPTY_RESPONSE:anthropic");
    if (live) live.push(text);
    else params.callbacks?.onContentDelta?.(text);
    return { fullText: text };
  }
  const grokTools = provider === "xai" && process.env.LEX_GROK_MCP?.trim() !== "0";
  const googleTools = provider === "google" && process.env.LEX_GEMINI_MCP?.trim() !== "0";
  if ((grokTools || googleTools) && params.runTools && params.tools?.length) {
    const cached = params.accountCacheFrom ? claudeStableFromMain(params, params.accountCacheFrom) : claudeStableSystem(params);
    const onToolCall = params.callbacks?.onToolCallStart;
    let toolCalled = false;
    const common = {
      prompt: buildCorpusPrompt(cached.params),
      ...(cached.stable ? { stableSystem: cached.stable } : {}),
      tools: params.tools,
      runTools: params.runTools,
      onToolCall: (call: NormalizedToolCall) => {
        toolCalled = true;
        live?.reset();
        onToolCall?.(call);
      },
      ...(live ? { onText: live.push } : {}),
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {})
    };
    const run = () => {
      const level = clientEffort(provider, params.model, params.accountEffort);
      const effort = level ? { effort: level } : {};
      return grokTools
        ? manager.runGrokWithTools({ ...common, ...effort, ...(params.onWebUse ? { onWebUse: params.onWebUse } : {}) })
        : manager.runGeminiWithTools({ ...common, ...effort, clientModel: accountSessionClientModel(provider, params.model) });
    };
    // Nothing done yet: an empty run or a refused reasoning level once more. After a tool call the turn is not repeated.
    const text = await run().catch((error: unknown) => {
      if (toolCalled || params.abortSignal?.aborted || !(clientEffortRejected(provider, params.model, params.accountEffort, error) || isEmptyResponse(error))) throw error;
      return run();
    });
    if (live) live.push(text);
    return { fullText: text };
  }
  if (provider === "openai" && params.runTools && params.tools?.length && process.env.LEX_CODEX_MCP?.trim() !== "0") {
    const text = await manager.runCodexWithTools({
      prompt: buildCorpusPrompt(params),
      tools: params.tools,
      runTools: params.runTools,
      ...(params.callbacks?.onToolCallStart ? { onToolCall: params.callbacks.onToolCallStart } : {}),
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
      ...(params.onWebUse ? { onWebUse: params.onWebUse } : {}),
      ...(params.accountEffort ? { effort: params.accountEffort } : {}),
      clientModel: accountSessionClientModel(provider, params.model)
    });
    if (!text.trim()) throw new Error("ACCOUNT_SESSION_EMPTY_RESPONSE:openai");
    params.callbacks?.onContentDelta?.(text);
    return { fullText: text };
  }
  const maxIterations =
    Math.max(
      1,
      Math.min(
        params.maxIterations ?? 10,
        12
      )
    );

  for (
    let iteration = 0;
    iteration < maxIterations;
    iteration += 1
  ) {
    let emptyRetried = false;
    const runOnce = () => {
      const cached = provider === "anthropic" ? claudeStableSystem(params) : { stable: undefined, params };
      return manager.runText(
        provider,
        buildAccountPrompt(
          cached.params,
          toolTranscript
        ) + (emptyRetried ? EMPTY_RESPONSE_RETRY_NOTE : ""),
        params.abortSignal,
        params.continuityKey,
        provider === "anthropic" ? messageImages(params) : [],
        accountSessionClientModel(provider, params.model),
        params.accountContinuity === "none",
        live?.push,
        cached.stable,
        clientEffort(provider, params.model, params.accountEffort)
      );
    };
    let output: string;
    for (let attempt = 0; ; attempt += 1) {
      try {
        output = await runOnce();
        break;
      } catch (error) {
        // An older Claude CLI without --system-prompt-file: once more with the whole prompt as the message.
        if (provider === "anthropic" && (claudeSystemFileRejected(error) || claudeEffortRejected(error) || (attempt < 2 && claudeCacheMarksRejected(error)))) continue;
        if (provider === "openai" && codexEffortRejected(error)) continue;
        if (clientEffortRejected(provider, params.model, params.accountEffort, error)) continue;
        // A run that ended without any text (Codex: the turn completed with reasoning
        // only, e.g. the output limit spent on a long prompt) is repeated once with a
        // request for the text; the second empty run is reported with its summary.
        if (!emptyRetried && isEmptyResponse(error) && !params.abortSignal?.aborted) {
          emptyRetried = true;
          attempt -= 1;
          continue;
        }
        const wait = RATE_LIMIT_BACKOFF_MS[attempt];
        if (wait === undefined || !isTransientRateLimit(error) || params.abortSignal?.aborted) {
          throw error;
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait);
          params.abortSignal?.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          }, { once: true });
        });
        if (params.abortSignal?.aborted) throw error;
      }
    }
    const calls =
      parseToolCalls(output);

    if (!calls) {
      if (live) live.push(output);
      else params.callbacks?.onContentDelta?.(output);
      return {
        fullText: output
      };
    }

    if (
      calls.length === 0 ||
      !params.runTools
    ) {
      throw new Error(
        "ACCOUNT_SESSION_TOOL_PROTOCOL_UNAVAILABLE"
      );
    }
    for (const call of calls) {
      if (!allowedTools.has(call.name)) {
        throw new Error(
          `ACCOUNT_SESSION_UNKNOWN_TOOL:${call.name}`
        );
      }
      params.callbacks?.onToolCallStart?.(
        call
      );
    }
    // The next round is a new answer: the preview starts over with it.
    live?.reset();

    const results =
      await params.runTools(calls);
    for (const call of calls) {
      const result =
        results.find(
          (item) =>
            item.tool_use_id ===
            call.id
        );
      if (!result) {
        throw new Error(
          `ACCOUNT_SESSION_TOOL_RESULT_MISSING:${call.id}`
        );
      }
      toolTranscript.push(
        [
          `TOOL_CALL ${call.id} ${call.name}`,
          JSON.stringify(call.input),
          `TOOL_RESULT ${call.id}`,
          result.content
        ].join("\n")
      );
    }
  }

  throw new Error(
    "ACCOUNT_SESSION_MAX_TOOL_ITERATIONS"
  );
}

/** The models in the client's `initialize` answer: full ids, each once ("default" and "opus" are one model). */
export function parseClaudeModels(stdout: string): Array<{ id: string; label: string }> {
  const out = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    let event: { type?: string; response?: { response?: { models?: unknown } } };
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      continue;
    }
    const models = event?.type === "control_response" ? event.response?.response?.models : undefined;
    if (!Array.isArray(models)) continue;
    for (const model of models as Array<Record<string, unknown> | null>) {
      const id = String(model?.resolvedModel ?? model?.value ?? "").replace(/\[1m\]$/u, "");
      if (!/^claude-/u.test(id) || model?.value === "default") continue;
      if (!out.has(id)) out.set(id, typeof model?.displayName === "string" && model.displayName ? `Claude ${model.displayName.replace(/^Claude /u, "")}` : id);
    }
  }
  return [...out].map(([id, label]) => ({ id, label }));
}
