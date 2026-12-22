import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGY_MESSAGE_BYTES,
  AGY_PIN,
  AGY_TOOL_RESULT_BYTES,
  agyAgentFile,
  agyAnswer,
  agyEnvironment,
  agyLiveLines,
  agyMcpConfig,
  agyPinnedArtifact,
  agyPlatform,
  agyRunArgs,
  agySettings,
  agyStdin,
  parseAgyModels,
  parseAgyStream,
  provisionAgy,
  readGoogleAccountClient,
  writeGoogleAccountClient
} from "../src/providers/antigravity.js";
import { AccountSessionManager, accountSessionClientModel, claudeStableSystem, cliUsageOf, clientPrompt, GROK_MESSAGE_BYTES, grokAgentProfile, macLoginScript, lexToolsMcpServerPath, nearestEffort } from "../src/providers/account-session.js";
import { knownContextWindow } from "../src/providers/model-catalog.js";

const roots: string[] = [];
const previous = {
  clients: process.env.LEX_OPTIONAL_ACCOUNT_CLIENTS_ROOT,
  client: process.env.LEX_GOOGLE_ACCOUNT_CLIENT,
  geminiHome: process.env.GEMINI_CLI_HOME
};

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-agy-"));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const [key, value] of [
    ["LEX_OPTIONAL_ACCOUNT_CLIENTS_ROOT", previous.clients],
    ["LEX_GOOGLE_ACCOUNT_CLIENT", previous.client],
    ["GEMINI_CLI_HOME", previous.geminiHome]
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// The real failure of agy 1.6.1 without a login (captured from the Linux binary, 2026-12-20).
const NOT_SIGNED_IN = {
  code: 1,
  stdout:
    '{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}\n',
  stderr: "Error: authentication required. Run 'antigravity' to log in, then retry.\nerror: authentication failed or timed out\n"
};

const normalize = (failure: { code: number; stderr: string }) => new Error(`ACCOUNT_SESSION_CLI_FAILED:google:${failure.code}:${failure.stderr}`);

describe("Antigravity CLI: przypięta wersja i instalacja", () => {
  it("wybiera artefakt platformy z przypiętej wersji i sumy SHA-512 manifestu Google", () => {
    expect(agyPlatform("darwin", "arm64")).toBe("darwin_arm64");
    expect(agyPlatform("win32", "x64")).toBe("windows_amd64");
    expect(agyPlatform("linux", "ia32")).toBeNull();
    const mac = agyPinnedArtifact("darwin_arm64");
    expect(mac.url).toBe(`https://storage.googleapis.com/antigravity-public/antigravity-cli/${AGY_PIN.build}/darwin-arm/cli_mac_arm64.tar.gz`);
    expect(mac.archive).toBe(true);
    expect(agyPinnedArtifact("windows_amd64").archive).toBe(false);
    for (const artifact of Object.values(AGY_PIN.artifacts)) expect(artifact.sha512).toMatch(/^[0-9a-f]{128}$/);
  });

  it.skipIf(process.platform === "win32")("pobiera i rozpakowuje klienta; gdy przypiętej kompilacji nie ma, bierze bieżącą z manifestu z ostrzeżeniem", async () => {
    const work = tempDir();
    const src = path.join(work, "src");
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, "antigravity"), "#!/bin/sh\necho agy\n");
    const archive = path.join(work, "cli.tar.gz");
    spawnSync("tar", ["-czf", archive, "-C", src, "antigravity"]);
    const bytes = fs.readFileSync(archive);
    const sha512 = createHash("sha512").update(bytes).digest("hex");
    const newer = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.2-1/linux-x64/cli_linux_x64.tar.gz";
    const fetched: string[] = [];
    const fetcher = async (url: string) => {
      fetched.push(url);
      if (url.includes(AGY_PIN.build)) return new Response("gone", { status: 404 });
      if (url.endsWith("/linux_amd64.json")) return Response.json({ version: "1.6.2", url: newer, sha512 });
      if (url === newer) return new Response(bytes);
      return new Response("", { status: 404 });
    };
    const root = tempDir();
    const result = await provisionAgy({ clientsRoot: root, fetcher, platform: "linux", arch: "x64" });
    expect(result.version).toBe("1.6.2");
    expect(result.warning).toBe("AGY_PINNED_BUILD_UNAVAILABLE:1.6.1->1.6.2");
    expect(fs.readFileSync(result.executable, "utf8")).toContain("echo agy");
    expect(fs.statSync(result.executable).mode & 0o111).not.toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(root, "google-antigravity", "version.json"), "utf8")).version).toBe("1.6.2");
    expect(fetched[0]).toContain(AGY_PIN.build);
  });

  it("odrzuca plik o złej sumie i manifest spoza serwera Google", async () => {
    const root = tempDir();
    const fetcher = async (url: string) => (url.endsWith(".json") ? Response.json({ version: "9", url: "https://example.com/x.tar.gz", sha512: "0" }) : new Response("bad"));
    await expect(provisionAgy({ clientsRoot: root, fetcher, platform: "linux", arch: "x64" })).rejects.toThrow("AGY_CHECKSUM_MISMATCH");
    const gone = async (url: string) => (url.endsWith(".json") ? Response.json({ version: "9", url: "https://example.com/x.tar.gz", sha512: "0" }) : new Response("", { status: 404 }));
    await expect(provisionAgy({ clientsRoot: root, fetcher: gone, platform: "linux", arch: "x64" })).rejects.toThrow("AGY_MANIFEST_INVALID");
    expect(fs.existsSync(path.join(root, "google-antigravity"))).toBe(false);
  });
});

describe("Antigravity CLI: uruchomienie bez okna", () => {
  it("konto Google zamiast klucza, klient bez samoaktualizacji, kompresja przy 90%", () => {
    const env = agyEnvironment({ GEMINI_API_KEY: "k", AGY_ADC_AUTH: "true", GOOGLE_GEMINI_BASE_URL: "x", PATH: "/bin" });
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.AGY_ADC_AUTH).toBeUndefined();
    expect(env.GOOGLE_GEMINI_BASE_URL).toBeUndefined();
    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");
    expect(env.AGY_CLI_AUTO_COMPACT_OVERRIDE).toBe("90%");
    expect(env.PATH).toBe("/bin");
  });

  it("agent Lex bez narzędzi hosta, narzędzia Lex ładowane od razu, ustawienia tylko na ten przebieg", () => {
    const agent = agyAgentFile("Instrukcje Lex");
    expect(agent).toMatch(/^---\nname: lex\n/);
    expect(agent).toContain("excludeDefaultComponents: true");
    expect(agent).toContain("inheritCustomizations: false");
    expect(agent).toContain('commandExecutionPolicy: "off"');
    expect(agent).toContain("# System Prompt\nInstrukcje Lex");
    const mcp = JSON.parse(agyMcpConfig({ command: "node", args: ["s.js"], env: { A: "1" } }, ["saos_search"])) as { mcpServers: { lex: { tools: Record<string, { eager: boolean }>; timeoutSeconds: number } } };
    expect(mcp.mcpServers.lex.tools.saos_search!.eager).toBe(true);
    expect(mcp.mcpServers.lex.timeoutSeconds).toBe(900);
    const settings = JSON.parse(agySettings("/w")) as Record<string, unknown> & { permissions: { deny: string[]; allow: string[] } };
    expect(settings.modelProvider).toBe("");
    expect(settings.useG1Credits).toBe(false);
    expect(settings.trustedWorkspaces).toEqual(["/w"]);
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"]));
    expect(settings.permissions.allow).toEqual(["mcp(lex/*)"]);
    expect(agyRunArgs({ model: "gemini-helium-high", effort: "high" })).toEqual([
      "--no-server", "--agent", "lex", "--input-format", "stream-json", "--output-format", "stream-json",
      "--disable-slash-commands", "--print-timeout", "30m", "--effort", "high", "--model", "gemini-helium-high"
    ]);
    expect(JSON.parse(agyStdin("a\nb"))).toEqual({ event: "user", message: { content: "a\nb" } });
  });

  it("czyta wynik strumienia, błąd logowania i listę modeli", () => {
    const ok = [
      '{"event":"init","conversation_id":"c1","init":{"cwd":"/w","tools":[],"permission_mode":"request-review"}}',
      '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_name":"mcp_lex_saos_search"}}',
      '{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","text_delta":"Odpo"}}',
      '{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","response":"Odpowiedź","usage":{"input_tokens":10,"output_tokens":2,"cache_read_tokens":5}}}'
    ].join("\n");
    const parsed = parseAgyStream(ok);
    expect(parsed).toMatchObject({ text: "Odpowiedź", status: "SUCCESS", conversationId: "c1", toolCalls: ["mcp_lex_saos_search"] });
    expect(agyAnswer({ code: 0, stdout: ok, stderr: "" }, normalize)).toBe("Odpowiedź");
    expect(() => agyAnswer(NOT_SIGNED_IN, normalize)).toThrow("ACCOUNT_SESSION_NOT_AUTHENTICATED:google");
    expect(() => agyAnswer({ code: 3, stdout: '{"event":"result","result":{"status":"ERROR","error":"quota exceeded"}}', stderr: "" }, normalize)).toThrow(
      "ACCOUNT_SESSION_CLI_FAILED:google:3:quota exceeded"
    );
    expect(() => agyAnswer({ code: 0, stdout: '{"event":"result","result":{"status":"SUCCESS","response":""}}', stderr: "" }, normalize)).toThrow(
      "ACCOUNT_SESSION_EMPTY_RESPONSE:google"
    );
    expect(parseAgyModels("Fetching available models...\ngemini-helium-high  Gemini Helium (High)\ngemini-4-neon-xhigh   Gemini Neon (XHigh)\nclaude-opus-5-5-thinking  Claude Opus 5.5 (Thinking)\n")).toEqual([
      { id: "gemini-helium-high", label: "Gemini Helium (High)" },
      { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)" },
      { id: "claude-opus-5-5-thinking", label: "Claude Opus 5.5 (Thinking)" }
    ]);
    expect(accountSessionClientModel("google", "account/google/gemini-helium-high")).toBe("gemini-helium-high");
    expect(knownContextWindow("google", "account/google/gemini-4-neon-xhigh")).toBe(512_000);
    expect(knownContextWindow("google", "account/google/default")).toBe(512_000);
  });

  it("wybór klienta: zapisany, inaczej Antigravity, poza istniejącym logowaniem Gemini CLI bez Antigravity", async () => {
    delete process.env.LEX_GOOGLE_ACCOUNT_CLIENT;
    const root = tempDir();
    expect(await readGoogleAccountClient(root, false)).toBe("antigravity");
    expect(await readGoogleAccountClient(root, true)).toBe("gemini-cli");
    await writeGoogleAccountClient(root, "antigravity");
    expect(await readGoogleAccountClient(root, true)).toBe("antigravity");
    process.env.LEX_GOOGLE_ACCOUNT_CLIENT = "gemini-cli";
    expect(await readGoogleAccountClient(root, false)).toBe("gemini-cli");
  });

  it("okno logowania na macOS nazywa Antigravity CLI i nie każe wpisywać /quit", () => {
    const script = macLoginScript({ provider: "google", executable: "/x/agy", loginArgs: ["login"], exitFile: "/x/e", env: {} });
    expect(script).toContain("Antigravity CLI");
    expect(script).not.toContain("/quit");
  });

  it.skipIf(process.platform === "win32")("uruchamia przypiętego agy: agent Lex, treść na stdin, status i modele konta", async () => {
    const root = tempDir();
    process.env.LEX_OPTIONAL_ACCOUNT_CLIENTS_ROOT = root;
    process.env.GEMINI_CLI_HOME = tempDir();
    process.env.LEX_GOOGLE_ACCOUNT_CLIENT = "antigravity";
    const dir = path.join(root, "google-antigravity");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "version.json"), JSON.stringify({ version: AGY_PIN.version }));
    const argsFile = path.join(root, "args.txt");
    const stdinFile = path.join(root, "stdin.txt");
    const agentFile = path.join(root, "agent.md");
    const envFile = path.join(root, "env.txt");
    const bin = path.join(dir, "agy");
    fs.writeFileSync(
      bin,
      [
        "#!/bin/sh",
        'if [ "$1" = "login" ]; then exit 0; fi',
        'if [ "$1" = "models" ]; then printf "gemini-helium-high  Gemini Helium (High)\\n"; exit 0; fi',
        `printf '%s\\n' "$@" > '${argsFile}'`,
        `cat > '${stdinFile}'`,
        `cp .agents/agents/lex.md '${agentFile}'`,
        `printf '%s|%s' "$AGY_CLI_DISABLE_AUTO_UPDATE" "$GEMINI_API_KEY" > '${envFile}'`,
        `printf '{"event":"result","result":{"conversation_id":"c","status":"SUCCESS","response":"Gotowe z Antigravity"}}\\n'`
      ].join("\n")
    );
    fs.chmodSync(bin, 0o755);
    const previousKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "nie-uzywac";
    try {
      const manager = new AccountSessionManager();
      const status = await manager.status("google");
      expect(status).toMatchObject({ installed: true, authenticated: true, accountClient: "antigravity", managedClientInstalled: true });
      expect(await manager.antigravityModels()).toEqual([{ id: "gemini-helium-high", label: "Gemini Helium (High)" }]);
      const text = await manager.runText("google", "PROMPT LEX", undefined, undefined, [], "gemini-helium-high", true, undefined, undefined, "max");
      expect(text).toBe("Gotowe z Antigravity");
      const args = fs.readFileSync(argsFile, "utf8").trim().split("\n");
      expect(args.slice(0, 3)).toEqual(["--no-server", "--agent", "lex"]);
      expect(args).toEqual(expect.arrayContaining(["--effort", "max", "--model", "gemini-helium-high", "--settings"]));
      expect(JSON.parse(fs.readFileSync(stdinFile, "utf8"))).toEqual({ event: "user", message: { content: "PROMPT LEX" } });
      expect(fs.readFileSync(agentFile, "utf8")).toContain("excludeDefaultComponents: true");
      expect(fs.readFileSync(envFile, "utf8")).toBe("true|");
    } finally {
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });

  // agy 1.6.1 drops the end of a user message over about 200 000 bytes, Grok the middle over 99 000
  // characters (2026-12-22): the question about art. 233 KK never reached the model.
  it("długi kontekst idzie do instrukcji, pytanie zostaje w wiadomości", () => {
    const prompt = `${"Przepis i komentarz, żółć.\n".repeat(12_000)}PYTANIE o art. 233 KK`;
    for (const limit of [AGY_MESSAGE_BYTES, GROK_MESSAGE_BYTES]) {
      const { system, message } = clientPrompt(prompt, limit, "STAŁA CZĘŚĆ");
      expect(system).toBe(`STAŁA CZĘŚĆ\n\n${prompt}`);
      expect(message.endsWith("PYTANIE o art. 233 KK")).toBe(true);
      expect(Buffer.byteLength(message)).toBeLessThan(limit);
    }
    expect(clientPrompt("krótkie", AGY_MESSAGE_BYTES)).toEqual({ system: "", message: "krótkie" });
    const stable = "# Reguły\n".repeat(1_000);
    const cached = claudeStableSystem({ model: "account/google/default", systemPrompt: `${stable}zmienne`, systemPromptCachePrefix: stable.length, messages: [{ role: "user", content: "[LOCAL_DOCUMENT_CONTEXT]\nakta" }, { role: "user", content: "pytanie" }] });
    expect(cached.stable).toContain("akta");
    expect(cached.params.messages).toEqual([{ role: "user", content: "pytanie" }]);
  });

  it("treść Lex stoi w pliku agenta dosłownie: ogrodzenie dla Antigravity, blok raw dla Groka", () => {
    const text = "# Nagłówek\n~~~~~~~~~~~~~~~~~~~~\n${{ x }}";
    const agent = agyAgentFile("Wstęp.", text);
    const fence = "~".repeat(21);
    expect(agent).toContain(`\n${fence}\n${text}\n${fence}\n`);
    expect(agyAgentFile("Wstęp.")).not.toContain("~~~");
    expect(grokAgentProfile(true, false, text)).toContain("${% raw %}" + text + "${% endraw %}");
  });

  it("zużycie z pamięcią podręczną, podgląd na żywo i poziom rozumowania modelu", () => {
    expect(cliUsageOf('{"event":"result","result":{"status":"SUCCESS","usage":{"input_tokens":200,"output_tokens":5,"thinking_tokens":7,"cache_read_tokens":800}}}')).toEqual({ inputTokens: 1000, outputTokens: 12, cacheReadTokens: 800, cacheWriteTokens: 0 });
    const shown: string[] = [];
    const line = agyLiveLines((text) => shown.push(text));
    const step = (value: unknown) => line(JSON.stringify({ event: "step_update", step_update: value }));
    step({ step_type: "agent_response", text_delta: "Czytam." });
    step({ step_type: "tool", state: "DONE", tool_name: "x" });
    step({ step_type: "agent_response", text_delta: "Odpo" });
    step({ step_type: "agent_response", text_delta: "wiedź" });
    expect(shown).toEqual(["Czytam.", "Odpo", "Odpowiedź"]);
    const refused = 'invalid model selection: gemini-3.1-pro has no "medium" effort (available: low, high)';
    expect(nearestEffort("medium", refused)).toBe("high");
    expect(nearestEffort("max", refused)).toBe("high");
    expect(nearestEffort("low", "model does not support effort")).toBeNull();
  });

  it.skipIf(process.platform === "win32")("długi wynik narzędzia: części poniżej limitu klienta, razem cała treść", async () => {
    const root = tempDir();
    const text = `${"Wiersz modułu, żółć 🔴.\n".repeat(1_500)}${"ą".repeat(12_000)}\nKONIEC`;
    const pipe = path.join(root, "p.sock");
    const lex = net.createServer((socket) => socket.once("data", () => socket.end(`${JSON.stringify({ content: text, isError: false })}\n`)));
    await new Promise<void>((resolve) => lex.listen(pipe, resolve));
    const schemas = path.join(root, "tools.json");
    fs.writeFileSync(schemas, JSON.stringify([{ name: "read_skill", description: "czyta" }]));
    const server = spawn(process.execPath, [lexToolsMcpServerPath()], {
      env: { ...process.env, LEX_TOOL_PIPE: pipe, LEX_TOOL_TOKEN: "t", LEX_TOOL_SCHEMAS: schemas, LEX_TOOL_RESULT_BYTES: String(AGY_TOOL_RESULT_BYTES) }
    });
    const replies = readline.createInterface({ input: server.stdout })[Symbol.asyncIterator]() as AsyncIterator<string>;
    const ask = async (name: string, input: unknown): Promise<string> => {
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } })}\n`);
      return JSON.parse((await replies.next()).value).result.content[0].text;
    };
    try {
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })}\n`);
      const { tools } = JSON.parse((await replies.next()).value).result;
      expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["read_skill", "wynik_czesc"]);
      expect(tools[0]._meta).toEqual({ "anthropic/maxResultSizeChars": 500_000 });
      const first = await ask("read_skill", {});
      const [, count = "", id = ""] = /część 1 z (\d+)[^]*wynik: "(w\d+)"/u.exec(first)!;
      const all = [first];
      for (let part = 2; part <= Number(count); part += 1) all.push(await ask("wynik_czesc", { wynik: id, czesc: part }));
      expect(all.every((part) => Buffer.byteLength(part) <= AGY_TOOL_RESULT_BYTES)).toBe(true);
      expect(all.map((part) => part.replace(/\n\[LEX: część [^\n]*\]$/u, "")).join("")).toBe(text);
      expect(await ask("wynik_czesc", { wynik: "w9", czesc: 2 })).toContain("UNKNOWN_RESULT_PART");
    } finally {
      server.kill();
      lex.close();
    }
  });
});
