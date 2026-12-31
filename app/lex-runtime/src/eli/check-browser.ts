import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { systemBrowserCandidates } from "../system-browser.js";

/**
 * A source behind a bot check (BIP RPO: Imperva), passed as sn.pl is (sn-captcha-auto.mjs): the
 * system's Chromium-family browser (Edge, Chrome) started for this source alone, with a temporary
 * profile and DevTools on 127.0.0.1. Headless first: Imperva's JavaScript check passes after a few
 * reloads without a person. When it does not, a visible window of that browser, where the user passes
 * the check; the window closes itself once the source answers (user 2026-12-08: the application's
 * RPO window stayed open and never closed). The session (cookies, User-Agent) then serves the
 * server's own requests; where the source refuses them, the headless browser reads the pages with
 * fetch() on the source's own site until the run ends, and is closed with it.
 */
export type CheckBrowserPage = { status: number; text: string };
/** A request the tab sends itself: the browser adds its own cookies, Origin and Referer (forbidden headers are not set). */
export type CheckBrowserRequest = { method?: string; headers?: Record<string, string>; body?: string };
const FORBIDDEN_IN_PAGE = /^(?:cookie|origin|referer|host|user-agent|content-length|connection|accept-encoding)$/iu;
/** The request as the tab may send it: method, allowed headers, a text body (a form's fields). */
export function pageRequest(init: CheckBrowserRequest = {}): { method: string; headers: Record<string, string>; body?: string } {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).filter(([name]) => !FORBIDDEN_IN_PAGE.test(name)));
  return { method, headers, ...(method !== "GET" && method !== "HEAD" && typeof init.body === "string" ? { body: init.body } : {}) };
}
export type CheckBrowser = {
  readonly visible: boolean;
  /** The page the browser shows now. */
  content(): Promise<string>;
  /** One page of the same site read with the browser's session (fetch() in its tab); a form's POST too (CBOSA). */
  fetchPage(url: string, init?: CheckBrowserRequest): Promise<CheckBrowserPage>;
  session(): Promise<{ cookie: string; userAgent: string }>;
  /** The session's cookies (a Cookie header) set in the browser for its host. */
  setCookies(cookie: string): Promise<void>;
  reload(): Promise<void>;
  /** The tab goes to another page of the same site. */
  visit?(url: string): Promise<void>;
  /** A script run in the shown page (null) or in its frame from another host (Word's web viewer in NIL's folder). */
  evaluateIn?<T>(frameHost: string | null, expression: string): Promise<T>;
  alive(): boolean;
  close(): Promise<void>;
};

type Spawner = (command: string, args: string[]) => ChildProcess;
export type CheckBrowserDeps = {
  executable?: string | null;
  spawn?: Spawner;
  socket?: (url: string) => WebSocket;
  startMs?: number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function findCheckBrowser(exists: (file: string) => boolean = fs.existsSync): string | null {
  return systemBrowserCandidates().find((candidate) => exists(candidate)) ?? null;
}

export function checkBrowserArgs(profile: string, url: string, headless: boolean, asRoot = process.platform === "linux" && process.getuid?.() === 0): string[] {
  return [
    ...(asRoot ? ["--no-sandbox"] : []),
    ...(headless ? ["--headless=new"] : ["--new-window", "--window-size=1000,760"]),
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-blink-features=AutomationControlled",
    "--lang=pl-PL",
    url
  ];
}

class Cdp {
  private next = 0;
  /** The DevTools connection ended: the browser is closed. */
  closed = false;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      let message: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const call = message.id === undefined ? undefined : this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id!);
      if (message.error) call.reject(new Error(message.error.message ?? "CDP_ERROR"));
      else call.resolve(message.result ?? {});
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const call of this.pending.values()) call.reject(new Error("CHECK_BROWSER_CLOSED"));
      this.pending.clear();
    });
  }

  static async open(url: string, socket: (url: string) => WebSocket): Promise<Cdp> {
    const ws = socket(url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("CHECK_BROWSER_SOCKET")));
    });
    return new Cdp(ws);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 60_000): Promise<T> {
    this.next += 1;
    const id = this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CHECK_BROWSER_TIMEOUT ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }
}

// fetch() in the source's tab; the body as Latin-1 bytes in base64 so any charset survives.
const FETCH_IN_PAGE = `async (url, init) => { const r = await fetch(url, { ...init, credentials: "include" });
  const b = new Uint8Array(await r.arrayBuffer()); let s = "";
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
  return JSON.stringify({ status: r.status, type: r.headers.get("content-type") || "", body: btoa(s) }); }`;

function decode(body: Buffer, contentType: string): string {
  const charset = /charset=([\w-]+)/iu.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/iu.exec(body.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

const PROFILE_PREFIX = "lex-check-browser-";
const OWNER_FILE = "lex-owner";
const devToolsAddress = (profile: string): string | null => {
  try {
    const [port, browserPath] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split(/\r?\n/u);
    return Number(port) && browserPath ? `ws://127.0.0.1:${Number(port)}${browserPath}` : null;
  } catch {
    return null;
  }
};
const ownerRuns = (profile: string): boolean => {
  try {
    process.kill(Number(fs.readFileSync(path.join(profile, OWNER_FILE), "utf8")), 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Closes the check browsers an earlier run of the application left open (killed, or a window handed
 * over to another process, 2026-12-30). Only this application's own temporary profiles, each reached
 * by the DevTools address in it; a profile of a running application is left alone.
 */
export async function closeLeftCheckBrowsers(root = os.tmpdir(), socket: (url: string) => WebSocket = (address) => new WebSocket(address)): Promise<number> {
  let closed = 0;
  const names = await fs.promises.readdir(root).catch(() => [] as string[]);
  for (const name of names.filter((item) => item.startsWith(PROFILE_PREFIX))) {
    const profile = path.join(root, name);
    if (ownerRuns(profile)) continue;
    const address = devToolsAddress(profile);
    const left = address ? await Cdp.open(address, socket).catch(() => null) : null;
    if (left) {
      await left.send("Browser.close", {}, undefined, 3_000).catch(() => undefined);
      left.close();
      closed += 1;
      await sleep(500);
    }
    await fs.promises.rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
  return closed;
}
let leftClosed: Promise<unknown> | null = null;

/** Starts the browser on `url` (headless or a visible window) for one source's host. */
export async function openCheckBrowser(url: string, host: string, headless: boolean, deps: CheckBrowserDeps = {}): Promise<CheckBrowser | null> {
  const executable = deps.executable === undefined ? findCheckBrowser() : deps.executable;
  if (!executable) return null;
  await (leftClosed ??= closeLeftCheckBrowsers().catch(() => undefined));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  fs.writeFileSync(path.join(profile, OWNER_FILE), String(process.pid));
  const removeProfile = () => {
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {
      // a file still held by the closing browser
    }
  };
  const spawn: Spawner = deps.spawn ?? ((command, args) => nodeSpawn(command, args, { stdio: "ignore", windowsHide: headless }));
  const child = spawn(executable, checkBrowserArgs(profile, url, headless));
  // Edge and Chrome may hand the window over to another process and end the one started here (Windows:
  // an application run as administrator; user 2026-12-30: the courts' portal window stayed open and its
  // session was not taken). The end of the started process is not the end of the browser: the DevTools
  // connection says that. A process that failed gets a short grace, a clean end the whole start time.
  let exited = false;
  let deadline = Date.now() + (deps.startMs ?? 20_000);
  let browserPid: number | null = null;
  let cdp: Cdp | null = null;
  const ended = (graceMs: number) => {
    exited = true;
    deadline = Math.min(deadline, Date.now() + graceMs);
  };
  child.once("exit", (code) => ended(code === 0 ? Infinity : 2_000));
  child.once("error", () => ended(0));
  const kill = () => {
    if (!exited) child.kill();
    else if (browserPid !== null && cdp && !cdp.closed) {
      try {
        process.kill(browserPid);
      } catch {
        // already ended
      }
    }
  };
  process.once("exit", kill);
  const socket = deps.socket ?? ((address: string) => new WebSocket(address));
  while (!cdp && Date.now() < deadline) {
    const address = devToolsAddress(profile);
    if (address) cdp = await Cdp.open(address, socket).catch(() => null);
    if (!cdp) await sleep(200);
  }
  const close = async () => {
    process.removeListener("exit", kill);
    if (cdp) {
      await cdp.send("Browser.close", {}, undefined, 3_000).catch(() => undefined);
      for (let i = 0; i < 20 && !(exited && cdp.closed); i += 1) await sleep(150);
    }
    kill();
    cdp?.close();
    removeProfile();
  };
  if (!cdp) {
    await close();
    return null;
  }
  const browser = cdp;
  browserPid = await browser
    .send<{ processInfo?: Array<{ type: string; id: number }> }>("SystemInfo.getProcessInfo", {}, undefined, 5_000)
    .then(({ processInfo = [] }) => processInfo.find((item) => item.type === "browser")?.id ?? null)
    .catch(() => null);
  const sameSite = (target: string) => {
    try {
      const name = new URL(target).hostname;
      return name === host || name.endsWith(`.${host}`);
    } catch {
      return false;
    }
  };
  // One session on the source's tab for the browser's life: overrides set on it (the User-Agent) hold
  // only while it stays attached.
  let attached: string | null = null;
  const tab = async (): Promise<string> => {
    if (attached) return attached;
    const { targetInfos = [] } = await browser.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>("Target.getTargets");
    const page = targetInfos.find((item) => item.type === "page" && sameSite(item.url)) ?? targetInfos.find((item) => item.type === "page");
    if (!page) throw new Error("CHECK_BROWSER_NO_TAB");
    const { sessionId } = await browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId: page.targetId, flatten: true });
    attached = sessionId;
    return sessionId;
  };
  // The user may pass the check in another tab of the window: each look goes to the source's next tab.
  let looked: string | null = null;
  const nextTab = async (): Promise<void> => {
    const { targetInfos = [] } = await browser.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>("Target.getTargets");
    const ids = targetInfos.filter((item) => item.type === "page" && sameSite(item.url)).map((item) => item.targetId);
    const next = ids[(ids.indexOf(looked ?? "") + 1) % ids.length];
    if (!next || next === looked) return;
    if (attached) await browser.send("Target.detachFromTarget", { sessionId: attached }).catch(() => undefined);
    attached = null;
    attached = (await browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId: next, flatten: true })).sessionId;
    looked = next;
  };
  let frameSession: { sessionId: string; contextId?: number } | null = null;
  const evaluate = async <T>(expression: string): Promise<T> => {
    const sessionId = await tab();
    try {
      const reply = await browser.send<{ result?: { value?: T }; exceptionDetails?: { text?: string } }>(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
        90_000
      );
      if (reply.exceptionDetails) throw new Error(`CHECK_BROWSER_SCRIPT ${reply.exceptionDetails.text ?? ""}`.trim());
      return reply.result?.value as T;
    } catch (error) {
      // The tab went away (a new window, a crash): the next call attaches again.
      if (/session|target/iu.test(String(error))) attached = null;
      throw error;
    }
  };
  const navigate = async () => {
    const sessionId = await tab();
    await browser.send("Page.navigate", { url }, sessionId).catch(() => undefined);
  };
  if (headless) {
    // A headless browser names itself "HeadlessChrome"; the check refuses that name.
    const { userAgent = "" } = await browser.send<{ userAgent?: string }>("Browser.getVersion").catch(() => ({ userAgent: "" }));
    const sessionId = await tab().catch(() => null);
    if (sessionId) {
      await browser.send("Page.enable", {}, sessionId).catch(() => undefined);
      if (userAgent) await browser.send("Network.setUserAgentOverride", { userAgent: userAgent.replace("HeadlessChrome", "Chrome"), acceptLanguage: "pl-PL,pl;q=0.9", platform: process.platform === "win32" ? "Win32" : process.platform === "darwin" ? "MacIntel" : "Linux x86_64" }, sessionId).catch(() => undefined);
      await navigate();
    }
  }
  return {
    visible: !headless,
    alive: () => !browser.closed,
    async content() {
      if (!headless) await nextTab();
      return (await evaluate<string>("document.documentElement ? document.documentElement.outerHTML : ''")) ?? "";
    },
    async fetchPage(target, init) {
      if (!sameSite(target)) throw new Error("CHECK_BROWSER_OTHER_SITE");
      const raw = await evaluate<string>(`(${FETCH_IN_PAGE})(${JSON.stringify(target)}, ${JSON.stringify(pageRequest(init))})`);
      const answer = JSON.parse(raw) as { status: number; type: string; body: string };
      return { status: answer.status, text: decode(Buffer.from(answer.body, "base64"), answer.type) };
    },
    async session() {
      const { cookies = [] } = await browser.send<{ cookies?: Array<{ name: string; value: string; domain: string }> }>("Storage.getCookies");
      const cookie = cookies
        .filter((item) => {
          const domain = item.domain.replace(/^\./u, "");
          return host === domain || host.endsWith(`.${domain}`);
        })
        .map((item) => `${item.name}=${item.value}`)
        .join("; ");
      const userAgent = await evaluate<string>("navigator.userAgent").catch(() => "");
      return { cookie, userAgent: userAgent ?? "" };
    },
    async setCookies(cookie) {
      const cookies = cookie.split(/;\s*/u).map((pair) => pair.split("=")).filter(([name]) => name)
        .map(([name, ...value]) => ({ name: name!.trim(), value: value.join("="), domain: host, path: "/", secure: true }));
      if (cookies.length) await browser.send("Storage.setCookies", { cookies }).catch(() => undefined);
    },
    // Imperva's check sets its cookies and waits for the next visit of the page.
    reload: navigate,
    async visit(target) {
      if (!sameSite(target)) throw new Error("CHECK_BROWSER_OTHER_SITE");
      const sessionId = await tab();
      frameSession = null;
      // A document's viewer draws its page as large as its window: a full page at twice the density, for OCR.
      await browser.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 1700, deviceScaleFactor: 2, mobile: false }, sessionId).catch(() => undefined);
      await browser.send("Page.navigate", { url: target }, sessionId);
      // The script of the next call must meet the new page, not the one being left.
      for (let i = 0; i < 60; i += 1) {
        await sleep(250);
        const shown = await evaluate<{ href: string; ready: string }>("({ href: location.href, ready: document.readyState })").catch(() => null);
        if (shown && shown.ready !== "loading" && shown.href.split("#")[0] === target.split("#")[0]) return;
      }
    },
    async evaluateIn<T>(frameHost: string | null, expression: string) {
      if (!frameHost) return evaluate<T>(expression);
      const inFrame = (address: string) => {
        try {
          const name = new URL(address).hostname;
          return name === frameHost || name.endsWith(`.${frameHost}`);
        } catch {
          return false;
        }
      };
      if (!frameSession) {
        for (let i = 0; i < 40 && !frameSession; i += 1) {
          // Another site's frame is a target of its own; without site isolation it is a frame of the tab.
          const { targetInfos = [] } = await browser.send<{ targetInfos?: Array<{ targetId: string; type: string; url: string }> }>("Target.getTargets", { filter: [{ type: "iframe" }] });
          const target = targetInfos.find((item) => item.type === "iframe" && inFrame(item.url));
          if (target) {
            const { sessionId } = await browser.send<{ sessionId: string }>("Target.attachToTarget", { targetId: target.targetId, flatten: true });
            frameSession = { sessionId };
            break;
          }
          type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] };
          const sessionId = await tab();
          const { frameTree } = await browser.send<{ frameTree: Tree }>("Page.getFrameTree", {}, sessionId);
          const flat = (tree: Tree): Tree["frame"][] => [tree.frame, ...(tree.childFrames ?? []).flatMap(flat)];
          const frame = flat(frameTree).find((item) => inFrame(item.url));
          if (frame) {
            const { executionContextId } = await browser.send<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frame.id }, sessionId);
            frameSession = { sessionId, contextId: executionContextId };
            break;
          }
          await sleep(500);
        }
      }
      if (!frameSession) throw new Error("CHECK_BROWSER_NO_FRAME");
      const { sessionId, contextId } = frameSession;
      const reply = await browser.send<{ result?: { value?: T }; exceptionDetails?: { text?: string } }>(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true, ...(contextId === undefined ? {} : { contextId }) },
        sessionId,
        90_000
      );
      if (reply.exceptionDetails) throw new Error(`CHECK_BROWSER_SCRIPT ${reply.exceptionDetails.text ?? ""}`.trim());
      return reply.result?.value as T;
    },
    close
  };
}

/**
 * Waits until the browser's page is past the check (`passed`), up to `limitMs`. Headless, the page
 * is reloaded every few seconds: Imperva's check sets its cookies and waits for the next request.
 */
export async function waitForCheck(browser: CheckBrowser, passed: (html: string) => boolean, limitMs: number, pollMs = 3_000, confirmed: () => boolean = () => false): Promise<boolean> {
  const deadline = Date.now() + limitMs;
  let round = 0;
  while (Date.now() < deadline && browser.alive()) {
    // The user's "Gotowe" in the application: the session is taken as it is (as sn.pl's window).
    if (confirmed()) return true;
    const html = await browser.content().catch(() => "");
    if (html && passed(html)) return true;
    round += 1;
    if (!browser.visible && round % 2 === 0) await browser.reload().catch(() => undefined);
    for (let waited = 0; waited < pollMs && !confirmed(); waited += 250) await sleep(250);
  }
  return confirmed();
}
