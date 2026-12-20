import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertPublicTypedText, ModelBrowser, privateRequestHost } from "../src/model-browser.js";

describe("model browser rules", () => {
  it("private hosts and case data are refused", () => {
    expect(privateRequestHost("127.0.0.1")).toBe(true);
    expect(privateRequestHost("192.168.1.1")).toBe(true);
    expect(privateRequestHost("localhost")).toBe(true);
    expect(privateRequestHost("router")).toBe(true);
    expect(privateRequestHost("www.sn.pl")).toBe(false);
    expect(privateRequestHost("8.8.8.8")).toBe(false);
    expect(() => assertPublicTypedText("[PII:PERSON:0001] wyrok")).toThrow("BROWSER_CASE_DATA_FORBIDDEN");
    expect(() => assertPublicTypedText("x".repeat(301))).toThrow("BROWSER_TEXT_TOO_LONG");
    expect(assertPublicTypedText("  II  CSK 1/24 ")).toBe("II CSK 1/24");
  });
});

// A real Chromium (Playwright's, in this environment): a page under a public name mapped to a
// local HTTPS server; the Node side sees the name as a public address.
const CHROME = "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const HOST = "portal.lex-test.example";
const PAGES: Record<string, string> = {
  "/": `<html><head><meta charset="utf-8"><title>Portal</title></head><body><h1>Wyszukiwarka orzeczeń</h1>
    <form action="/szukaj"><input name="q" placeholder="Sygnatura"><button type="submit">Szukaj</button></form>
    <a href="/o-portalu">O portalu</a> <a href="https://127.0.0.1:1/admin">Panel</a>
    <input type="password" name="haslo" placeholder="Hasło">
    <script>fetch("https://192.168.1.1/").then(() => document.title = "LEAK", () => {});</script></body></html>`,
  "/o-portalu": `<html><head><meta charset="utf-8"><title>O portalu</title></head><body>Portal sądu: publikacja orzeczeń.</body></html>`
};

const runnable = fs.existsSync(CHROME) && process.platform === "linux";

describe.skipIf(!runnable)("model browser on a real Chromium", () => {
  let server: https.Server;
  let chrome: ChildProcess;
  let profile: string;
  const port = 9300 + Math.floor(Math.random() * 400);
  let browser: ModelBrowser;

  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lexbrowser-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem"), "-days", "1", "-subj", `/CN=${HOST}`], { stdio: "ignore" });
    server = https.createServer({ key: fs.readFileSync(path.join(dir, "k.pem")), cert: fs.readFileSync(path.join(dir, "c.pem")) }, (req, res) => {
      const url = new URL(req.url ?? "/", `https://${HOST}`);
      if (url.pathname === "/szukaj") {
        res.end(`<html><head><meta charset="utf-8"><title>Wyniki</title></head><body>Wyniki dla: ${url.searchParams.get("q")?.replace(/[<>&]/g, "")}</body></html>`);
        return;
      }
      res.end(PAGES[url.pathname] ?? "<html><body>404</body></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const local = (server.address() as { port: number }).port;
    profile = path.join(dir, "profile");
    chrome = spawn(CHROME, [
      "--headless=new", "--no-sandbox", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
      `--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${local}`, "--ignore-certificate-errors", "--no-proxy-server", "about:blank"
    ], { stdio: "ignore" });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break;
      } catch {
        // starting
      }
      await new Promise((done) => setTimeout(done, 200));
    }
    browser = new ModelBrowser(`http://127.0.0.1:${port}`, undefined, undefined, async () => [{ address: "93.184.216.34", family: 4 }], 5_000);
  }, 30_000);

  afterAll(async () => {
    await browser?.closeAll();
    chrome?.kill();
    server?.close();
  });

  it("opens, numbers the elements, types and submits, follows a link, refuses the private network and passwords", async () => {
    const page = await browser.open(`https://${HOST}/`);
    expect(page.title).toBe("Portal");
    expect(page.text).toContain("Wyszukiwarka orzeczeń");
    const field = page.elements.find((item) => item.kind === "field")!;
    const password = page.elements.find((item) => item.kind === "password")!;
    const about = page.elements.find((item) => item.label === "O portalu")!;
    const panel = page.elements.find((item) => item.label === "Panel")!;
    expect(field.label).toBe("Sygnatura");

    const results = await browser.type(page.tab, field.ref, "II CSK 1/24", true);
    expect(results.title).toBe("Wyniki");
    expect(results.text).toContain("Wyniki dla: II CSK 1/24");

    const back = await browser.back(page.tab);
    expect(back.title).not.toBe("LEAK");
    const fresh = back.elements.find((item) => item.label === "O portalu")!;
    expect((await browser.click(page.tab, fresh.ref)).text).toContain("publikacja orzeczeń");

    const again = await browser.goto(page.tab, `https://${HOST}/`);
    const panelRef = again.elements.find((item) => item.label === "Panel")!.ref;
    await expect(browser.click(page.tab, panelRef)).rejects.toThrow(/BROWSER_ADDRESS_FORBIDDEN/);
    const passwordRef = (await browser.read(page.tab)).elements.find((item) => item.kind === "password")?.ref ?? password.ref;
    await expect(browser.type(page.tab, passwordRef, "tajne", false)).rejects.toThrow("BROWSER_PASSWORD_FORBIDDEN");
    await expect(browser.open("https://127.0.0.1/")).rejects.toThrow(/BROWSER_ADDRESS_FORBIDDEN/);
    await expect(browser.read("tab_unknown")).rejects.toThrow("BROWSER_TAB_UNKNOWN");
    expect(about.ref).toBeGreaterThan(0);
    expect(panel.href).toContain("127.0.0.1");
  }, 60_000);
});

describe("browse_page in the federation tools", () => {
  it("offered only with a browser on; case data typed into a page is a policy refusal", async () => {
    const { configureModelBrowser } = await import("../src/model-browser.js");
    const { LegalFederationToolRuntime } = await import("../src/legal-federation-tool-runtime.js");
    const runtime = new LegalFederationToolRuntime();
    configureModelBrowser(null);
    expect(runtime.schemas().some((schema) => schema.function.name === "browse_page")).toBe(false);
    const fake = { type: async () => { throw new Error("must not be reached"); } } as unknown as ModelBrowser;
    configureModelBrowser(fake, () => true);
    try {
      expect(runtime.schemas().some((schema) => schema.function.name === "browse_page")).toBe(true);
      expect(runtime.handles("browse_page")).toBe(true);
      const [result] = await runtime.runTools([{ id: "c1", name: "browse_page", input: { action: "type", tab: "tab_x", ref: 1, text: "[PII:PERSON:0001]" } }], []);
      expect(JSON.parse(result!.content).status).toBe("POLICY_BLOCKED");
      configureModelBrowser(fake, () => false);
      expect(runtime.schemas().some((schema) => schema.function.name === "browse_page")).toBe(false);
    } finally {
      configureModelBrowser(null);
    }
  });
});
