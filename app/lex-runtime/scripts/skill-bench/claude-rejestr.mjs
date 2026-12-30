#!/usr/bin/env node
// Stands in for the Claude CLI (LEX_CLAUDE_CLI): writes down what the application sends and what it costs.
// BENCH_MODE=zywy passes everything to the real CLI (BENCH_CLAUDE); otherwise it answers itself, without tokens.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const live = process.env.BENCH_MODE === "zywy";
const dir = process.env.BENCH_DIR;
const real = process.env.BENCH_CLAUDE ?? "claude";
const sha = (text) => crypto.createHash("sha1").update(text).digest("hex").slice(0, 8);
const after = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

if (!args.includes("-p")) {
  if (live) spawn(real, args, { stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));
  else if (args.includes("--version")) console.log("2.1.358 (Claude Code)");
  else if (args[0] === "auth") console.log(JSON.stringify({ loggedIn: true, authMethod: "oauth_token", apiProvider: "firstParty" }));
} else {
  const system = after("--system-prompt-file") ? fs.readFileSync(after("--system-prompt-file"), "utf8") : (after("--system-prompt") ?? "");
  let tools = "";
  try {
    tools = fs.readFileSync(JSON.parse(fs.readFileSync(after("--mcp-config"), "utf8")).mcpServers.lex.env.LEX_TOOL_SCHEMAS, "utf8");
  } catch {
    // A call without tools.
  }
  const input = [];
  for await (const part of process.stdin) input.push(part);
  const stdin = Buffer.concat(input).toString("utf8");
  // The application starts the CLI ahead of the question: the call begins when the question arrives.
  const at = Date.now();
  const id = `${at}-${process.pid}`;
  let blocks;
  try {
    blocks = JSON.parse(stdin).message.content.map((block) => ({ text: block.text ?? "", marked: Boolean(block.cache_control) }));
  } catch {
    blocks = [{ text: stdin, marked: false }];
  }
  const main = tools.length > 10_000;
  const record = {
    id, at, main,
    // The parts of the prompt in the order the cache reads them: a changed part spoils everything after it.
    parts: [{ n: tools.length, h: sha(tools) }, { n: system.length, h: sha(system) }, ...blocks.map((block) => ({ n: block.text.length, h: sha(block.text), ...(block.marked ? { marked: true } : {}) }))]
  };
  const save = (extra) => fs.appendFileSync(path.join(dir, "wywolania.jsonl"), `${JSON.stringify({ ...record, ms: Date.now() - at, ...extra })}\n`);
  // BENCH_ZAPIS=1 keeps the blocks themselves, to see which one has changed or moved.
  if (process.env.BENCH_ZAPIS) fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ system, blocks }));
  if (live) {
    const child = spawn(real, args, { stdio: ["pipe", "pipe", "inherit"] });
    process.on("SIGTERM", () => child.kill());
    child.stdin.end(stdin);
    let buffer = "";
    let rounds = 0;
    let result = null;
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      buffer += chunk;
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          const event = JSON.parse(line);
          if (event.type === "stream_event" && event.event.type === "message_start") rounds += 1;
          if (event.type === "result") result = event;
        } catch {
          // Not a line of events.
        }
      }
    });
    child.on("exit", (code) => {
      const usage = result?.usage ?? {};
      save({ rounds, write: usage.cache_creation_input_tokens ?? 0, read: usage.cache_read_input_tokens ?? 0, input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0, cost: result?.total_cost_usd ?? 0, ...(result?.is_error ? { error: String(result.result).slice(0, 200) } : {}) });
      process.exit(code ?? 1);
    });
  } else {
    // Before the answer: the application may end the process as soon as it has it.
    save({});
    const text = main ? "Pożyczkę należy zwrócić w umówionym terminie (art. 720 § 1 Kodeksu cywilnego). Roszczenie przedawnia się z upływem terminu z art. 118 Kodeksu cywilnego." : "{}";
    const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
    say({ type: "system", subtype: "init", session_id: "x" });
    say({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
    say({ type: "result", subtype: "success", is_error: false, result: text, session_id: "x", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, total_cost_usd: 0 });
  }
}
