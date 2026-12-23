import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import express from "express";
import { afterEach, expect, it } from "vitest";
import { registerWebApp } from "../src/http/browser-access.js";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const step of cleanup.splice(0)) step();
});

async function get(route: string, headers: Record<string, string> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-assets-"));
  fs.mkdirSync(path.join(root, "assets"));
  fs.writeFileSync(path.join(root, "index.html"), "<head></head>");
  fs.writeFileSync(path.join(root, "assets", "App-ByxW3O6t.js"), "const a = 1;\n".repeat(500));
  fs.writeFileSync(path.join(root, "assets", "plain.js"), "let b;");
  fs.writeFileSync(path.join(root, "secret-ByxW3O6t.js"), "x");
  const app = express();
  registerWebApp(app, root);
  const server = app.listen(0, "127.0.0.1");
  cleanup.push(() => server.close(), () => fs.rmSync(root, { recursive: true, force: true }));
  await new Promise((resolve) => server.once("listening", resolve));
  return await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path: route, headers, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    }).on("error", reject);
  });
}

it("sends a hashed script compressed, the same text, kept for a year", async () => {
  const answer = await get("/assets/App-ByxW3O6t.js", { "accept-encoding": "gzip, br" });
  expect(answer.headers["content-encoding"]).toBe("gzip");
  expect(answer.headers["cache-control"]).toContain("immutable");
  expect(answer.headers["content-type"]).toMatch(/javascript/u);
  expect(answer.body.length).toBeLessThan(500);
  expect(gunzipSync(answer.body).toString()).toBe("const a = 1;\n".repeat(500));
});

it("leaves a client without gzip, a name without a hash and a missing file to the plain route", async () => {
  const plain = await get("/assets/App-ByxW3O6t.js");
  expect(plain.headers["content-encoding"]).toBeUndefined();
  expect(plain.body.toString()).toBe("const a = 1;\n".repeat(500));
  const unhashed = await get("/assets/plain.js", { "accept-encoding": "gzip" });
  expect(unhashed.headers["content-encoding"]).toBeUndefined();
  expect(unhashed.headers["cache-control"]).toContain("max-age=3600");
  expect((await get("/assets/Gone-ByxW3O6t.js", { "accept-encoding": "gzip" })).status).toBe(404);
  expect((await get("/assets/..%2Fsecret-ByxW3O6t.js", { "accept-encoding": "gzip" })).headers["content-encoding"]).toBeUndefined();
});
