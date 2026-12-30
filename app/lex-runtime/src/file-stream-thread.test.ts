import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { streamInThread } from "./file-stream-thread.js";

const BODY = Buffer.from(Array.from({ length: 400_000 }, (_, index) => (index * 7919) % 251));
const servers: http.Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) { server.closeAllConnections(); server.close(); } });

/** Gives the file in pieces every 20 ms; `cut` closes the connection there. */
async function serve(cut: number | null = null, etag = '"a"'): Promise<string> {
  const server = http.createServer((request, response) => {
    const from = Number(/^bytes=(\d+)-$/u.exec(String(request.headers.range))![1]);
    response.writeHead(206, { "content-range": `bytes ${from}-${BODY.length - 1}/${BODY.length}`, "content-length": BODY.length - from, etag });
    let at = from;
    const timer = setInterval(() => {
      if (cut !== null && at >= cut) { clearInterval(timer); response.destroy(); return; }
      if (at >= BODY.length) { clearInterval(timer); response.end(); return; }
      response.write(BODY.subarray(at, at + 20_000));
      at += 20_000;
    }, 20);
    response.on("close", () => clearInterval(timer));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/baza.tgz`;
}
const target = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lex-stream-")), "baza.tgz");
const request = (url: string, file: string, more: object = {}) => ({ url, headers: {}, target: file, from: 0, held: 0, size: BODY.length, etag: null, silentMs: 5_000, chunk: 50_000, ...more });

/** A server in a process of its own, which closes a connection that takes nothing for a second. */
const IMPATIENT = `
const http = require("node:http");
const size = 60_000_000;
http.createServer((request, response) => {
  response.writeHead(206, { "content-range": "bytes 0-" + (size - 1) + "/" + size, "content-length": size });
  const piece = Buffer.alloc(1_000_000, 7);
  let sent = 0;
  const next = () => {
    if (sent >= size) return response.end();
    sent += piece.length;
    const timer = setTimeout(() => response.destroy(), 1_000);
    response.write(piece, () => { clearTimeout(timer); setTimeout(next, 20); });
  };
  next();
}).listen(0, "127.0.0.1", function () { process.stdout.write(String(this.address().port)); });
`;

it("goes on writing while the application's thread is busy for longer than the server waits", async () => {
  const child = spawn(process.execPath, ["-e", IMPATIENT], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    const port = await new Promise<string>((resolve) => child.stdout.once("data", (data) => resolve(String(data))));
    const url = `http://127.0.0.1:${port}/baza.tgz`;
    const busy = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2_500);
    // On the application's thread the same stream breaks.
    await expect((async () => {
      const reply = await fetch(url);
      let stopped = false;
      for await (const _ of reply.body as unknown as AsyncIterable<Uint8Array>) if (!stopped) { stopped = true; busy(); }
    })()).rejects.toThrow(/terminated/u);
    const file = target();
    let stopped = false;
    const end = await streamInThread({ ...request(url, file), size: 60_000_000, chunk: 1_000_000 }, () => true, () => { if (!stopped) { stopped = true; busy(); } });
    expect(end).toMatchObject({ bytes: 60_000_000, error: null });
    expect(fs.statSync(file).size).toBe(60_000_000);
  } finally {
    child.kill();
  }
}, 20_000);

it("keeps what came before a break and passes over what is held", async () => {
  const file = target();
  const broken = await streamInThread(request(await serve(200_000), file), () => true, () => undefined);
  expect(broken.error).not.toBeNull();
  expect(broken.bytes).toBeGreaterThan(100_000);
  expect(fs.statSync(file).size).toBe(broken.bytes);
  // The server takes the download up from an earlier place than the one reached.
  const rest = await streamInThread(request(await serve(), file, { from: 60_000, held: broken.bytes, etag: '"a"' }), () => true, () => undefined);
  expect(rest).toMatchObject({ bytes: BODY.length, error: null });
  expect(fs.readFileSync(file).equals(BODY)).toBe(true);
});

it("stops when asked, names another file under the same name and an answer that is an error", async () => {
  const file = target();
  const stopped = await streamInThread(request(await serve(), file, { chunk: 10_000 }), () => !fs.existsSync(file), () => undefined);
  expect(stopped.error).toBeNull();
  expect(stopped.bytes).toBeLessThan(BODY.length);
  expect(fs.statSync(file).size).toBe(stopped.bytes);
  const other = await streamInThread(request(await serve(null, '"b"'), target(), { etag: '"a"' }), () => true, () => undefined);
  expect(other).toMatchObject({ changed: true, bytes: 0, error: null });
  const server = http.createServer((_, response) => { response.writeHead(500).end(); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const refused = await streamInThread(request(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, target()), () => true, () => undefined);
  expect(refused.error?.message).toMatch(/^HTTP_500/u);
});
