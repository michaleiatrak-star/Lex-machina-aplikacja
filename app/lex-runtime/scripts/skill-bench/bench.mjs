#!/usr/bin/env node
// Cache, tokens, time and quality of the skills, on a running application with an empty data directory.
//
//   node scripts/skill-bench/bench.mjs [--zywy] [--grupa proste|proste2|duze|dr|korekty] [--tylko pozew,dr04] [--etykieta nazwa]
//                                      [--porownaj nazwa] [--port 8820] [--dane <empty folder>]
// Conversations run one after another; to go faster, start several with their own --port, --dane and --grupa.
//
// Without --zywy no tokens are used: only the size and the order of the prompt are checked. With it the
// answers are also compared with the key in scenariusze.json (its provisions were read from ELI: "src").
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const runtime = path.resolve(here, "../..");
const option = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const live = process.argv.includes("--zywy");
const port = option("port", "8820");
const home = path.resolve(option("dane", path.join(os.tmpdir(), "lex-skill-bench")));
const label = option("etykieta", live ? "zywy" : "atrapa");
const scenarios = JSON.parse(fs.readFileSync(path.join(here, "scenariusze.json"), "utf8"));
const only = option("tylko", "")?.split(",").filter(Boolean);
const names = Object.keys(scenarios).filter((name) => (only.length ? only.includes(name) : !option("grupa") || scenarios[name].g === option("grupa")));

// Limits a change must not cross. A follow-up and a correcting round write what is new, not the instructions again.
const LIMITS = { firstPromptChars: 700_000, repeatedNewShare: 0.25, cacheShare: 60, keyShare: 0.9 };

const records = path.join(home, "pomiary", label);
fs.mkdirSync(records, { recursive: true });
fs.rmSync(path.join(records, "wywolania.jsonl"), { force: true });
const base = `http://127.0.0.1:${port}`;
const server = spawn("npx", ["tsx", "src/http/server.ts"], {
  cwd: runtime,
  detached: true,
  stdio: ["ignore", fs.openSync(path.join(records, "serwer.log"), "w"), fs.openSync(path.join(records, "serwer.err"), "w")],
  env: { LEX_SKILL_AUTO_UPDATE: "0", LEX_CORE_LAW_REFRESH: "0", LEX_SEARXNG_AUTOSTART: "0", ...process.env, LEX_PORT: port, LEX_CLAUDE_CLI: path.join(here, "claude-rejestr.mjs"), BENCH_DIR: records, BENCH_MODE: live ? "zywy" : "atrapa", ...(process.env.BENCH_KEEP_HOME ? {} : { HOME: home, USERPROFILE: home, LOCALAPPDATA: home }) }
});
const stop = () => {
  try {
    process.kill(-server.pid);
  } catch {
    // Already gone.
  }
};
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));

const post = async (url, body, token, headers = {}) => {
  // node:http, not fetch: fetch gives up after 300 s without a header, and a case-law question may take longer.
  const { status, text } = await new Promise((resolve, reject) => {
    const request = http.request(base + url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }, (answer) => {
      const parts = [];
      answer.on("data", (part) => parts.push(part)).on("end", () => resolve({ status: answer.statusCode, text: Buffer.concat(parts).toString("utf8") })).on("error", reject);
    });
    request.on("error", reject).end(JSON.stringify(body));
  });
  try {
    return { status, body: JSON.parse(text) };
  } catch {
    return { status, body: { raw: text } };
  }
};
for (let attempt = 0; ; attempt += 1) {
  if (await fetch(base, { redirect: "manual", signal: AbortSignal.timeout(3000) }).then(() => true, () => false)) break;
  if (attempt > 120 || server.exitCode !== null) throw new Error(`Aplikacja nie wstała: ${path.join(records, "serwer.err")}`);
  await new Promise((done) => setTimeout(done, 1000));
}
const password = "Benchmark-Haslo-2026!";
let login = await post("/api/auth/login", { loginName: "admin", password });
if (login.status !== 200) {
  login = await post("/api/auth/login", { loginName: "admin", password: "admin" });
  await post("/api/auth/password", { currentPassword: "admin", newPassword: password }, login.body.sessionToken);
  login = await post("/api/auth/login", { loginName: "admin", password });
}
const token = login.body.sessionToken;
if (!token) throw new Error(`Logowanie: ${JSON.stringify(login.body).slice(0, 300)}`);

const turns = [];
async function converse(name) {
  const scenario = scenarios[name];
  const caseId = (await post("/api/cases", { displayName: `Test ${name}` }, token)).body.caseId;
  const envelope = scenario.skills ? { auto: false, manual: scenario.skills, caseType: scenario.skills } : { auto: true, manual: [], caseType: "AUTO" };
  const thread = [];
  for (const [index, question] of scenario.q.entries()) {
    const id = randomUUID();
    const at = Date.now();
    let first = null;
    let running = true;
    const watch = (async () => {
      while (running) {
        const response = await fetch(`${base}/api/sessions/progress/${id}`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
        if (response?.ok && (await response.json()).text) first ??= Date.now() - at;
        await new Promise((done) => setTimeout(done, 250));
      }
    })();
    const reply = await post("/api/sessions/execute", {
      query: `__LEX_SKILLS_V1__ ${JSON.stringify(envelope)}\n${thread.length ? `${thread.join("\n\n")}\n\nUżytkownik: ${question}` : question}`,
      provider: "anthropic", model: process.env.BENCH_MODEL ?? "account/anthropic/claude-sonnet-5-6", auxiliaryText: question,
      primarySkill: scenario.skills ? (scenario.dr ?? "dr-02-prawo-cywilne-rodzinne-gospodarcze") : "AUTO",
      mode: "PRAWNIK", effort: "medium", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
    }, token, { "X-Lex-Execution-Id": id });
    running = false;
    await watch;
    const answer = reply.body.answer ?? "";
    turns.push({ name, index, question, at, end: Date.now(), first, status: reply.status, answer, ...(answer ? {} : { error: JSON.stringify(reply.body).slice(0, 400) }) });
    if (process.env.BENCH_VERBOSE) console.error(`${name} ${index + 1}: ${reply.status}, ${((Date.now() - at) / 1000).toFixed(0)} s`);
    if (!answer) break;
    thread.push(`Użytkownik: ${question}`, `Asystent: ${answer}`);
  }
}
// The account's usage limit is no fault of the application: the rest would only repeat it.
const skipped = [];
for (const name of names) {
  if (turns.some((turn) => /ACCOUNT_SESSION_CAPACITY/u.test(turn.error ?? ""))) skipped.push(name);
  else await converse(name);
}
await new Promise((done) => setTimeout(done, live ? 3000 : 200));
stop();

const calls = fs.existsSync(path.join(records, "wywolania.jsonl")) ? fs.readFileSync(path.join(records, "wywolania.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
for (const call of calls) {
  const owner = turns.find((turn) => turn.at - 50 <= call.at && call.at <= turn.end);
  if (owner) (owner.calls ??= []).push(call);
}
const problems = skipped.length ? [`limit konta wyczerpany, nie wykonano: ${skipped.join(", ")}`] : [];
const rows = [];
const previous = new Map();
for (const turn of turns.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name) || a.index - b.index)) {
  const mine = turn.calls ?? [];
  const main = mine.filter((call) => call.main).sort((a, b) => a.at - b.at);
  const sum = (key) => mine.reduce((total, call) => total + (call[key] ?? 0), 0);
  const where = `${turn.name} ${turn.index + 1}`;
  const chars = (parts) => parts.reduce((total, part) => total + part.n, 0);
  const size = main.length ? chars(main[0].parts) : 0;
  // What no earlier call of this conversation has sent in the same place: the model's cache cannot hold it.
  const before = previous.get(turn.name) ?? [];
  const hadCalls = before.length;
  const fresh = main.map(({ parts }) => {
    const shared = before.map((old) => {
      const end = parts.findIndex((part, i) => part.h !== old[i]?.h);
      return chars(end < 0 ? parts : parts.slice(0, end));
    });
    before.push(parts);
    return chars(parts) - Math.max(0, ...shared);
  });
  previous.set(turn.name, before);
  const row = { name: turn.name, turn: turn.index + 1, seconds: Math.round((turn.end - turn.at) / 100) / 10, promptChars: size, newChars: fresh.reduce((total, part) => total + part, 0), calls: mine.length };
  if (turn.status !== 200) problems.push(`${where}: HTTP ${turn.status} ${turn.error}`);
  else if (!main.length && !scenarios[turn.name].bezModelu?.includes(turn.index + 1)) problems.push(`${where}: brak wywołania modelu`);
  if (size > LIMITS.firstPromptChars) problems.push(`${where}: prompt ${size} znaków (limit ${LIMITS.firstPromptChars})`);
  fresh.forEach((part, i) => {
    if (hadCalls + i > 0 && part > LIMITS.repeatedNewShare * chars(main[i].parts)) problems.push(`${where}, wywołanie ${i + 1}: zapisuje od nowa ${part} z ${chars(main[i].parts)} znaków`);
  });
  if (live && turn.status === 200) {
    const all = sum("write") + sum("read") + sum("input");
    const text = turn.answer.replace(/[*_`]/gu, "").replace(/[\u00a0\u202f]/gu, " ");
    const key = scenarios[turn.name].must?.[turn.index] ?? [];
    const missing = key.filter((pattern) => !new RegExp(pattern.replaceAll("\\w", "[\\p{L}\\p{N}_]"), "imu").test(text));
    Object.assign(row, { firstText: turn.first === null ? null : turn.first / 1000, rounds: main.reduce((total, call) => total + call.rounds, 0), write: sum("write"), read: sum("read"), input: sum("input"), output: sum("output"), cost: Math.round(sum("cost") * 100) / 100, cacheShare: Math.round((100 * sum("read")) / Math.max(1, all)), key: key.length, hit: key.length - missing.length, missing });
    if (row.cacheShare < LIMITS.cacheShare) problems.push(`${where}: z pamięci podręcznej tylko ${row.cacheShare}%`);
    if (missing.length) problems.push(`${where}: w odpowiedzi brak ${missing.join(" ; ")}`);
  }
  rows.push(row);
}
fs.writeFileSync(path.join(records, "wynik.json"), JSON.stringify({ label, live, rows, answers: turns.map(({ calls: _calls, ...turn }) => turn) }, null, 1));
console.table(rows.map(({ missing: _missing, ...row }) => row));
const compared = option("porownaj");
if (compared) {
  const old = JSON.parse(fs.readFileSync(path.join(home, "pomiary", compared, "wynik.json"), "utf8")).rows;
  for (const row of rows) {
    const was = old.find((item) => item.name === row.name && item.turn === row.turn);
    if (was && row.newChars > was.newChars * 1.2 + 5_000) problems.push(`${row.name} ${row.turn}: nowych znaków ${was.newChars} -> ${row.newChars}`);
    if (was?.output && row.output > was.output * 1.5) problems.push(`${row.name} ${row.turn}: tokenów odpowiedzi ${was.output} -> ${row.output}`);
    if (was?.seconds && live && row.seconds > was.seconds * 1.5) problems.push(`${row.name} ${row.turn}: czas ${was.seconds} -> ${row.seconds} s`);
  }
}
const keys = rows.reduce((total, row) => total + (row.key ?? 0), 0);
const hits = rows.reduce((total, row) => total + (row.hit ?? 0), 0);
if (live) console.log(`Klucz odpowiedzi: ${hits}/${keys}; koszt ${rows.reduce((total, row) => total + (row.cost ?? 0), 0).toFixed(2)} USD`);
console.log(problems.length ? `Do sprawdzenia:\n- ${problems.join("\n- ")}` : "Bez uwag.");
const broken = problems.some((problem) => !/w odpowiedzi brak/u.test(problem)) || (keys > 0 && hits / keys < LIMITS.keyShare);
process.exit(broken ? 1 : 0);
