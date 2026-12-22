/**
 * Antigravity CLI (`agy`): the client of a personal Google account (Free, AI Plus, AI Pro, Ultra)
 * since Google replaced Gemini CLI for unpaid and Google One users on 2026-06-18. Gemini CLI stays
 * for Code Assist and organisation accounts. Facts from antigravity.google/docs (2026-12-20):
 * native binary (no npm), headless `-p` with stream-json in and out, custom agent for the system
 * prompt and tools, workspace MCP in .agents/mcp_config.json, login kept in the OS keyring.
 * Terms (antigravity.google/terms, FAQ): running the unmodified CLI headless from another
 * application with custom agents and MCP servers is allowed; its OAuth tokens are never used
 * outside it, and it is not used as a raw model proxy (the agent works with the Lex tools).
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import * as fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";

export type AgyPlatform = "darwin_arm64" | "darwin_amd64" | "windows_amd64" | "windows_arm64" | "linux_amd64" | "linux_arm64";

const AGY_BASE = "https://storage.googleapis.com/antigravity-public/antigravity-cli";
export const AGY_MANIFEST_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";

// The version Lex was tested with: build and SHA-512 from Google's installer manifests.
export const AGY_PIN = {
  version: "1.6.1",
  build: "1.6.1-5833254750781440",
  artifacts: {
    darwin_arm64: { file: "darwin-arm/cli_mac_arm64.tar.gz", sha512: "d520f3b82986213f36b05220ce6fd4b249b4d41a5ac6b18de3db81631d79bbb6cf996550ebe74e7c46c638e11e9e01a3af05a9d95c375df4be956aac4c961e78" },
    darwin_amd64: { file: "darwin-x64/cli_mac_x64.tar.gz", sha512: "9c1679e9c8bee175a1bfea011b31df1621e3078a9f60e5d4b83a065f64af80f08617b9d40d98d50574a8d09345b6c1cb2ccf62a5f292ca009386ca8d7cb7215e" },
    windows_amd64: { file: "windows-x64/cli_windows_x64.exe", sha512: "1bc7d46da13a31c3520b108b31409274403a8dcb54266cd72e83e7415d5803d2542364e1880f0ddb51aa8de537a6e989bc4f0265a854c127e3ef2d5cfa31c410" },
    windows_arm64: { file: "windows-arm/cli_windows_arm64.exe", sha512: "18eead16d6bb0a533528c36ac4f124551247a20ab1893fb993c63cd1c985f99912a349ffc662b8ed8922f8aeb857cd298a4d4ca98fd293113eb477be984d87c3" },
    linux_amd64: { file: "linux-x64/cli_linux_x64.tar.gz", sha512: "30b9f46b8d3574f6b264ea4599d98ef026e32b46e0bcb1605221d8e2796968adf7ab5e5fafefde73719bca5fc3cc481fdc2716061d0463c76961533e3ebcf2c0" },
    linux_arm64: { file: "linux-arm/cli_linux_arm64.tar.gz", sha512: "285b61051acd1d6ff45caf837e7ec8c967fd19ebaae3f9f497f1e1518d90c7eed0cff59a5d210d59f52488655868e405f4fef4cd3d9c9908cd7288edf75cd474" }
  } satisfies Record<AgyPlatform, { file: string; sha512: string }>
} as const;

export function agyPlatform(platform: NodeJS.Platform = process.platform, arch: string = process.arch): AgyPlatform | null {
  const cpu = arch === "arm64" ? "arm64" : arch === "x64" ? "amd64" : null;
  if (!cpu) return null;
  if (platform === "darwin") return `darwin_${cpu}`;
  if (platform === "win32") return `windows_${cpu}`;
  if (platform === "linux") return `linux_${cpu}`;
  return null;
}

export function agyPinnedArtifact(target: AgyPlatform): { url: string; sha512: string; archive: boolean } {
  const artifact = AGY_PIN.artifacts[target];
  return { url: `${AGY_BASE}/${AGY_PIN.build}/${artifact.file}`, sha512: artifact.sha512, archive: artifact.file.endsWith(".tar.gz") };
}

export function agyDir(clientsRoot: string): string {
  return path.join(clientsRoot, "google-antigravity");
}

export function agyExecutablePath(clientsRoot: string, platform: NodeJS.Platform = process.platform): string {
  return path.join(agyDir(clientsRoot), platform === "win32" ? "agy.exe" : "agy");
}

export function agyInstalled(clientsRoot: string): string | null {
  const file = agyExecutablePath(clientsRoot);
  return existsSync(file) ? file : null;
}

export async function agyInstalledVersion(clientsRoot: string): Promise<string | null> {
  try {
    const parsed = JSON.parse(await fsp.readFile(path.join(agyDir(clientsRoot), "version.json"), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

async function download(fetcher: Fetcher, url: string, target: string, onBytes?: (bytes: number) => void): Promise<string> {
  const response = await fetcher(url);
  if (!response.ok || !response.body) throw new Error(`AGY_DOWNLOAD_FAILED:${response.status}`);
  const hash = createHash("sha512");
  let bytes = 0;
  const source = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>);
  source.on("data", (chunk: Buffer) => {
    hash.update(chunk);
    bytes += chunk.length;
    onBytes?.(bytes);
  });
  await pipeline(source, createWriteStream(target, { mode: 0o600 }));
  return hash.digest("hex");
}

export type AgyProvisionResult = { executable: string; version: string; warning?: string };

/**
 * Downloads the pinned Antigravity CLI into Lex's private directory and checks its SHA-512.
 * When Google no longer serves the pinned build, the current build of the official manifest is
 * taken (its own SHA-512 checked) with a warning instead of a refusal. Auto-update stays off at
 * run time (AGY_CLI_DISABLE_AUTO_UPDATE), so the tested client is the one that runs.
 */
export async function provisionAgy(args: {
  clientsRoot: string;
  fetcher?: Fetcher;
  platform?: NodeJS.Platform;
  arch?: string;
  onBytes?: (bytes: number) => void;
  extract?: (archive: string, into: string) => void;
}): Promise<AgyProvisionResult> {
  const platform = args.platform ?? process.platform;
  const target = agyPlatform(platform, args.arch ?? process.arch);
  if (!target) throw new Error("AGY_PLATFORM_UNSUPPORTED");
  const fetcher = args.fetcher ?? ((url: string) => fetch(url));
  const dir = agyDir(args.clientsRoot);
  const staging = `${dir}.staging`;
  await fsp.rm(staging, { recursive: true, force: true });
  await fsp.mkdir(staging, { recursive: true });
  try {
    let artifact = { ...agyPinnedArtifact(target), version: AGY_PIN.version as string };
    let warning: string | undefined;
    const downloaded = path.join(staging, artifact.archive ? "agy.tar.gz" : "agy.exe");
    let digest: string;
    try {
      digest = await download(fetcher, artifact.url, downloaded, args.onBytes);
    } catch {
      const manifest = (await (await fetcher(`${AGY_MANIFEST_BASE}/${target}.json`)).json()) as { version?: unknown; url?: unknown; sha512?: unknown };
      if (typeof manifest.url !== "string" || typeof manifest.sha512 !== "string" || typeof manifest.version !== "string" || !manifest.url.startsWith(`${AGY_BASE}/`)) {
        throw new Error("AGY_MANIFEST_INVALID");
      }
      artifact = { url: manifest.url, sha512: manifest.sha512, archive: manifest.url.endsWith(".tar.gz"), version: manifest.version };
      warning = `AGY_PINNED_BUILD_UNAVAILABLE:${AGY_PIN.version}->${manifest.version}`;
      digest = await download(fetcher, artifact.url, downloaded, args.onBytes);
    }
    if (digest !== artifact.sha512) throw new Error("AGY_CHECKSUM_MISMATCH");
    const executable = path.join(staging, platform === "win32" ? "agy.exe" : "agy");
    if (artifact.archive) {
      const into = path.join(staging, "x");
      await fsp.mkdir(into);
      (args.extract ?? extractTarGz)(downloaded, into);
      await fsp.rename(path.join(into, "antigravity"), executable);
      await fsp.rm(into, { recursive: true, force: true });
      await fsp.rm(downloaded, { force: true });
    }
    await fsp.chmod(executable, 0o755);
    if (platform === "darwin") spawnSync("xattr", ["-d", "com.apple.quarantine", executable], { stdio: "ignore" });
    await fsp.writeFile(path.join(staging, "version.json"), JSON.stringify({ version: artifact.version, sha512: artifact.sha512 }));
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    await fsp.rename(staging, dir);
    return { executable: agyExecutablePath(args.clientsRoot, platform), version: artifact.version, ...(warning ? { warning } : {}) };
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function extractTarGz(archive: string, into: string): void {
  const result = spawnSync("tar", ["-xzf", archive, "-C", into], { stdio: "pipe" });
  if (result.status !== 0) throw new Error(`AGY_EXTRACT_FAILED:${String(result.stderr ?? "").trim().slice(0, 200)}`);
}

/** The environment of an agy run: the Google account login only, the pinned client, compaction late. */
export function agyEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  // GEMINI_API_KEY counts only with modelProvider "gemini" (forced empty in agySettings); ADC and
  // a custom endpoint would leave the account: none of them in a Lex run.
  for (const name of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "AGY_ADC_AUTH", "GOOGLE_GEMINI_BASE_URL", "GOOGLE_CLOUD_QUOTA_PROJECT"]) {
    delete env[name];
  }
  env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  // The default compaction leaves part of the window unused (Gemini Neon and Helium read 512K).
  env.AGY_CLI_AUTO_COMPACT_OVERRIDE ??= "90%";
  return env;
}

export const AGY_AGENT = "lex";

// Limits of agy 1.6.1 (measured 2026-12-22 against a local model endpoint): the end of a user message
// over about 200 000 bytes is dropped, a tool result over 10 000 bytes becomes a preview; the agent
// file passes whole (1 MB checked).
export const AGY_MESSAGE_BYTES = 150_000;
export const AGY_TOOL_RESULT_BYTES = 9_500;
export const AGY_PART_TOOL = "wynik_czesc";

/**
 * The custom agent of a Lex run: its body is the system prompt, no tools of the host. agy rewrites
 * the headings of the body into tags, so the Lex text stands in a code fence, where it stays verbatim.
 */
export function agyAgentFile(systemPrompt: string, lexContext = ""): string {
  const longest = Math.max(0, ...[...lexContext.matchAll(/~{3,}/gu)].map((match) => match[0].length));
  const fence = "~".repeat(Math.max(16, longest + 1));
  return [
    "---",
    `name: ${AGY_AGENT}`,
    "description: Lex Machina, a legal assistant for Polish law that works only with the Lex tools.",
    "excludeDefaultComponents: true",
    "inheritCustomizations: false",
    "mainAgent: true",
    "subagent: false",
    'commandExecutionPolicy: "off"',
    "---",
    "",
    "# System Prompt",
    systemPrompt.trim(),
    ...(lexContext ? [fence, lexContext, fence] : []),
    ""
  ].join("\n");
}

/** Workspace MCP config: the Lex tools server, its tools registered eagerly (no lazy read_file step). */
export function agyMcpConfig(server: { command: string; args: string[]; env: Record<string, string> }, toolNames: string[]): string {
  return JSON.stringify({
    mcpServers: {
      lex: {
        command: server.command,
        args: server.args,
        env: server.env,
        timeoutSeconds: 900,
        tools: Object.fromEntries(toolNames.map((name) => [name, { eager: true, background: "off" }]))
      }
    }
  });
}

/** Per-run settings (never saved): account login, no AI-credit overage, no host tools, Lex tools allowed. */
export function agySettings(workDir: string): string {
  return JSON.stringify({
    modelProvider: "",
    useG1Credits: false,
    agentMode: "",
    toolPermission: "request-review",
    allowNonWorkspaceAccess: false,
    trustedWorkspaces: [workDir],
    permissions: {
      deny: ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "unsandboxed(*)"],
      allow: ["mcp(lex/*)"]
    }
  });
}

export type AccountEffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

export function agyRunArgs(args: { model?: string | null; effort?: AccountEffortLevel; timeoutMinutes?: number }): string[] {
  return [
    "--no-server",
    "--agent",
    AGY_AGENT,
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--disable-slash-commands",
    "--print-timeout",
    `${args.timeoutMinutes ?? 30}m`,
    ...(args.effort ? ["--effort", args.effort] : []),
    ...(args.model ? ["--model", args.model] : [])
  ];
}

/** One user turn on stdin (any prompt length; no command-line limit on Windows). */
export function agyStdin(prompt: string): string {
  return `${JSON.stringify({ event: "user", message: { content: prompt } })}\n`;
}

export type AgyResult = {
  text: string;
  status: string;
  error?: string;
  conversationId?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_tokens?: number; thinking_tokens?: number } | undefined;
  toolCalls: string[];
};

/** The answer of a stream-json run: the last result event, text deltas when the result is empty. */
export function parseAgyStream(stdout: string): AgyResult {
  let deltas = "";
  let result: Record<string, unknown> | null = null;
  const toolCalls: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (event.event === "result" && event.result && typeof event.result === "object") {
      result = event.result as Record<string, unknown>;
    } else if (event.event === "step_update" && event.step_update && typeof event.step_update === "object") {
      const step = event.step_update as Record<string, unknown>;
      if (step.step_type === "agent_response" && typeof step.text_delta === "string") deltas += step.text_delta;
      if (step.step_type === "tool" && step.state === "DONE" && typeof step.tool_name === "string") toolCalls.push(step.tool_name);
    }
  }
  const response = typeof result?.response === "string" ? result.response : "";
  return {
    text: (response || deltas).trim(),
    status: typeof result?.status === "string" ? result.status : result ? "UNKNOWN" : "NO_RESULT",
    ...(typeof result?.error === "string" && result.error ? { error: result.error } : {}),
    ...(typeof result?.conversation_id === "string" && result.conversation_id ? { conversationId: result.conversation_id } : {}),
    ...(result?.usage && typeof result.usage === "object" ? { usage: result.usage as AgyResult["usage"] } : {}),
    toolCalls
  };
}

/** The answer, or a reason code the app already explains (login, quota, empty answer). */
export function agyAnswer(
  run: { code: number; stdout: string; stderr: string },
  // The app's own classification of a client failure (capacity, quota, plan, timeout).
  normalize: (failure: { code: number; stdout: string; stderr: string }) => Error
): string {
  const parsed = parseAgyStream(run.stdout);
  const failure = `${parsed.error ?? ""}\n${run.stderr}`;
  if (/authentication (?:required|failed)|not signed in|run '(?:antigravity|agy) login'/i.test(failure)) {
    throw new Error("ACCOUNT_SESSION_NOT_AUTHENTICATED:google");
  }
  if (parsed.text && (parsed.status === "SUCCESS" || run.code === 0)) return parsed.text;
  if (parsed.error || run.code !== 0) {
    throw normalize({ code: run.code === 0 ? 1 : run.code, stdout: "", stderr: (parsed.error ?? run.stderr).trim() });
  }
  throw new Error("ACCOUNT_SESSION_EMPTY_RESPONSE:google");
}

/** The answer as agy writes it: the text of the step since the last tool call, to `onText`. */
export function agyLiveLines(onText: (text: string) => void): (line: string) => boolean {
  let text = "";
  return (line: string) => {
    if (!line.includes('"step_update"')) return true;
    const step = (JSON.parse(line) as { step_update?: { step_type?: unknown; text_delta?: unknown } }).step_update;
    if (step?.step_type === "tool") text = "";
    else if (step?.step_type === "agent_response" && typeof step.text_delta === "string") {
      text += step.text_delta;
      onText(text);
    }
    return true;
  };
}

/** `agy models`: two columns, the slug then its label. */
export function parseAgyModels(stdout: string): Array<{ id: string; label: string }> {
  const models: Array<{ id: string; label: string }> = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*([a-z0-9][a-z0-9.-]*[a-z0-9])\s{2,}(\S.*?)\s*$/u.exec(line);
    if (match && /^(?:gemini|claude)-/u.test(match[1]!)) models.push({ id: match[1]!, label: match[2]! });
  }
  return models;
}

export type GoogleAccountClient = "antigravity" | "gemini-cli";

/**
 * Which client a Google account session runs: the user's choice (stored), else Antigravity, except
 * for a Gemini CLI login that already exists while Antigravity was never installed (Code Assist or
 * organisation accounts keep working as before).
 */
export async function readGoogleAccountClient(clientsRoot: string, geminiLoginPresent: boolean): Promise<GoogleAccountClient> {
  const override = process.env.LEX_GOOGLE_ACCOUNT_CLIENT?.trim();
  if (override === "antigravity" || override === "gemini-cli") return override;
  try {
    const stored = JSON.parse(await fsp.readFile(path.join(clientsRoot, "google-client.json"), "utf8")) as { client?: unknown };
    if (stored.client === "antigravity" || stored.client === "gemini-cli") return stored.client;
  } catch {
    // No choice stored.
  }
  return geminiLoginPresent && !agyInstalled(clientsRoot) ? "gemini-cli" : "antigravity";
}

export async function writeGoogleAccountClient(clientsRoot: string, client: GoogleAccountClient): Promise<void> {
  await fsp.mkdir(clientsRoot, { recursive: true });
  await fsp.writeFile(path.join(clientsRoot, "google-client.json"), JSON.stringify({ client }), { mode: 0o600 });
}
