import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { closeLeftCheckBrowsers, openCheckBrowser, waitForCheck } from "./check-browser.js";

/** A browser's DevTools endpoint: tabs with their pages; Browser.close ends the connection. */
class FakeDevTools {
  tabs: Array<{ targetId: string; type: string; url: string; html: string }> = [];
  closes = 0;
  socket = (): WebSocket => {
    const ws = new EventTarget() as EventTarget & { send(raw: string): void; close(): void };
    const end = () => ws.dispatchEvent(new Event("close"));
    ws.close = end;
    ws.send = (raw) => {
      const { id, method, params, sessionId } = JSON.parse(raw) as { id: number; method: string; params: { targetId?: string; expression?: string }; sessionId?: string };
      const html = this.tabs.find((tab) => `s-${tab.targetId}` === sessionId)?.html;
      const result: unknown =
        method === "Target.getTargets" ? { targetInfos: this.tabs }
        : method === "Target.attachToTarget" ? { sessionId: `s-${params.targetId}` }
        : method === "Runtime.evaluate" ? { result: { value: params.expression!.includes("userAgent") ? "Edg/143" : html } }
        : method === "Storage.getCookies" ? { cookies: [{ name: "JSESSIONID", value: "1", domain: "orzeczenia.example.pl" }] }
        : {};
      queueMicrotask(() => {
        ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id, result }) }));
        if (method === "Browser.close") {
          this.closes += 1;
          end();
        }
      });
    };
    setTimeout(() => ws.dispatchEvent(new Event("open")), 0);
    return ws as unknown as WebSocket;
  };
}

const HOST = "orzeczenia.example.pl";
const URL_ = `https://${HOST}/`;
const tab = (targetId: string, html: string) => ({ targetId, type: "page", url: URL_, html });

/** The started process ends at once with `code`; with 0 another process shows the window a moment later. */
const handingOver = (code: number, profiles: string[]) => (_command: string, args: string[]): ChildProcess => {
  const profile = args.find((item) => item.startsWith("--user-data-dir="))!.slice("--user-data-dir=".length);
  profiles.push(profile);
  const child = Object.assign(new EventEmitter(), { kill: () => true });
  setTimeout(() => child.emit("exit", code), 5);
  if (code === 0) setTimeout(() => fs.writeFileSync(path.join(profile, "DevToolsActivePort"), "9222\n/devtools/browser/x"), 300);
  return child as unknown as ChildProcess;
};

describe("check browser window", () => {
  it("follows a window the browser handed over to another process, takes its session and closes it", async () => {
    const dev = new FakeDevTools();
    dev.tabs = [tab("a", "kod z obrazka")];
    const profiles: string[] = [];
    const browser = (await openCheckBrowser(URL_, HOST, false, { executable: "edge", spawn: handingOver(0, profiles), socket: dev.socket }))!;
    expect(browser?.alive()).toBe(true);
    setTimeout(() => (dev.tabs[0]!.html = "wyniki"), 100);
    expect(await waitForCheck(browser, (html) => !html.includes("kod z obrazka"), 5_000, 250)).toBe(true);
    expect((await browser.session()).cookie).toBe("JSESSIONID=1");
    await browser.close();
    expect([dev.closes, browser.alive(), fs.existsSync(profiles[0]!)]).toEqual([1, false, false]);
  });

  it("notices the check passed in another tab of the window", async () => {
    const dev = new FakeDevTools();
    dev.tabs = [tab("a", "kod z obrazka"), tab("b", "wyniki")];
    const browser = (await openCheckBrowser(URL_, HOST, false, { executable: "edge", spawn: handingOver(0, []), socket: dev.socket }))!;
    expect(await waitForCheck(browser, (html) => !html.includes("kod z obrazka"), 5_000, 250)).toBe(true);
    await browser.close();
  });

  it("reports a browser that failed to start without waiting the whole start time", async () => {
    const started = Date.now();
    expect(await openCheckBrowser(URL_, HOST, false, { executable: "edge", spawn: handingOver(1, []), socket: new FakeDevTools().socket })).toBeNull();
    expect(Date.now() - started).toBeLessThan(6_000);
  });

  it("closes windows left by an earlier run and leaves those of a running application", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-left-"));
    const make = (name: string, owner: string | null) => {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "DevToolsActivePort"), "9222\n/devtools/browser/x");
      if (owner) fs.writeFileSync(path.join(dir, "lex-owner"), owner);
      return dir;
    };
    const left = make("lex-check-browser-old", null);
    const running = make("lex-check-browser-now", String(process.pid));
    const foreign = make("inny-profil", null);
    const dev = new FakeDevTools();
    expect(await closeLeftCheckBrowsers(root, dev.socket)).toBe(1);
    expect([dev.closes, ...[left, running, foreign].map((dir) => fs.existsSync(dir))]).toEqual([1, false, true, true]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
