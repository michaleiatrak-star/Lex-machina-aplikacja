/**
 * MCP server (stdio) that a model CLI starts for one Lex run. It lists the
 * Lex runtime tools of that run (legal verification, case law, federated
 * sources such as SAOS or EUR-Lex) and forwards each call over the run's
 * private pipe to the Lex runtime, which executes and audits it. It holds no
 * data and no credentials besides the per-run token.
 */
import fs from "node:fs";
import net from "node:net";

type Schema = { name: string; description: string; parameters?: Record<string, unknown> };

const WRITING_TOOLS: ReadonlySet<string> = new Set(["create_file", "python"]);
const pipe = process.env.LEX_TOOL_PIPE ?? "";
const token = process.env.LEX_TOOL_TOKEN ?? "";
const schemaFile = process.env.LEX_TOOL_SCHEMAS ?? "";

function loadSchemas(): Schema[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(schemaFile, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as Schema[]) : [];
  } catch {
    return [];
  }
}

// Antigravity cuts every tool result over 10 000 bytes to a preview and a file the agent cannot open
// (agy 1.6.1, 2026-12-22): a longer result goes out in parts, the rest under PART_TOOL.
const resultBytes = Number(process.env.LEX_TOOL_RESULT_BYTES) || 0;
const PART_TOOL = "wynik_czesc";
const NOTE_BYTES = 700;
const kept = new Map<string, string[]>();

const schemas = loadSchemas();
if (resultBytes) {
  schemas.push({
    name: PART_TOOL,
    description: "Kolejna część długiego wyniku narzędzia Lex. Wywołuj dla wszystkich brakujących części naraz.",
    parameters: {
      type: "object",
      properties: { wynik: { type: "string", description: "identyfikator wyniku" }, czesc: { type: "integer", description: "numer części, od 2" } },
      required: ["wynik", "czesc"]
    }
  });
}

/** The text in parts of at most `limit` bytes, cut at line ends (a longer line at characters). */
function splitBytes(text: string, limit: number): string[] {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  const add = (piece: string, bytes: number) => {
    if (size + bytes > limit && part) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += piece;
    size += bytes;
  };
  for (const line of text.match(/[^\n]*\n|[^\n]+$/gu) ?? []) {
    const bytes = Buffer.byteLength(line);
    if (bytes <= limit) add(line, bytes);
    else for (const char of line) add(char, Buffer.byteLength(char));
  }
  if (part) parts.push(part);
  return parts;
}

function paged(content: string): string {
  if (!resultBytes || Buffer.byteLength(content) <= resultBytes) return content;
  const parts = splitBytes(content, resultBytes - NOTE_BYTES);
  const id = `w${kept.size + 1}`;
  kept.set(id, parts);
  const rest = parts.length > 2 ? `części 2-${parts.length}` : "część 2";
  return `${parts[0]}\n[LEX: część 1 z ${parts.length}. Wynik jest NIEPEŁNY. Pobierz teraz ${rest} narzędziem ${PART_TOOL} (wynik: "${id}", czesc: numer), wszystkie wywołania w jednej odpowiedzi.]`;
}

function laterPart(input: unknown): { content: string; isError: boolean } {
  const { wynik, czesc } = (input ?? {}) as { wynik?: unknown; czesc?: unknown };
  const parts = kept.get(String(wynik));
  const text = parts?.[Number(czesc) - 1];
  return text === undefined
    ? { content: `UNKNOWN_RESULT_PART:${String(wynik)}:${String(czesc)}`, isError: true }
    : { content: `${text}\n[LEX: część ${Number(czesc)} z ${parts!.length}]`, isError: false };
}

function send(message: unknown): void {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function callLex(name: string, input: unknown): Promise<{ content: string; isError: boolean }> {
  return new Promise((resolve) => {
    const socket = net.createConnection(pipe);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(JSON.stringify({ token, name, input }) + "\n"));
    socket.on("data", (chunk: string) => {
      buffer += chunk;
    });
    socket.on("end", () => {
      try {
        const reply = JSON.parse(buffer.trim()) as { content?: unknown; isError?: unknown };
        resolve({ content: String(reply.content ?? ""), isError: reply.isError === true });
      } catch {
        resolve({ content: "LEX_TOOL_BRIDGE_INVALID_REPLY", isError: true });
      }
    });
    socket.on("error", (error) => resolve({ content: `LEX_TOOL_BRIDGE_UNAVAILABLE:${error.message}`, isError: true }));
  });
}

async function handle(message: { id?: unknown; method?: unknown; params?: Record<string, unknown> }): Promise<void> {
  const id = message.id;
  const method = typeof message.method === "string" ? message.method : "";
  if (id === undefined || id === null) return; // notifications
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "lex", version: "1.0.0" }
      }
    });
    return;
  }
  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        tools: schemas.map((schema) => ({
          name: schema.name,
          description: schema.description,
          inputSchema: schema.parameters ?? { type: "object", properties: {} },
          // Read-only tools run side by side when the model calls several in one response.
          annotations: { readOnlyHint: !WRITING_TOOLS.has(schema.name) },
          // Claude Code writes a result over about 50 KB to a file and shows its start only.
          _meta: { "anthropic/maxResultSizeChars": 500_000 }
        }))
      }
    });
    return;
  }
  if (method === "tools/call") {
    const name = typeof message.params?.name === "string" ? message.params.name : "";
    if (!schemas.some((schema) => schema.name === name)) {
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `UNKNOWN_TOOL:${name}` }], isError: true } });
      return;
    }
    if (resultBytes && name === PART_TOOL) {
      const part = laterPart(message.params?.arguments);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: part.content }], isError: part.isError } });
      return;
    }
    const reply = await callLex(name, message.params?.arguments ?? {});
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: paged(reply.content) }], isError: reply.isError } });
    return;
  }
  send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
}

const answer = (line: string): void => {
  if (!line.trim()) return;
  try {
    void handle(JSON.parse(line) as { id?: unknown; method?: unknown; params?: Record<string, unknown> });
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
};

// Cut only at "\n": node:readline also ends a line at U+2028, which JSON leaves as it is inside a text (json-lines.ts;
// written out here, as the client starts this file alone).
process.stdin.setEncoding("utf8");
let unfinished = "";
process.stdin.on("data", (chunk: string) => {
  const lines = (unfinished + chunk).split("\n");
  unfinished = lines.pop()!;
  lines.forEach(answer);
});
process.stdin.on("end", () => answer(unfinished));
