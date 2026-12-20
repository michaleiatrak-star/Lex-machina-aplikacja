/**
 * A browser the model drives (user 2026-12-20: "Przeglądarka modelu", as Claude's browser in the
 * chat): it opens a page, reads its text with the links, buttons and fields numbered, clicks,
 * fills a search field, goes back. The same local Chromium as the page reader (browser-render.ts:
 * Docker next to SearXNG, or the system's browser headless with its own profile, never the
 * user's): no sign-in, no cookies of the user.
 *
 * Rules: public HTTPS only, checked by DNS before every navigation and after every action
 * (resolveAuxiliarySourceTarget: no private network, no blocked jurisdiction, no case data in the
 * address); the page's own requests to a private address or this computer are refused in the
 * browser; text typed into a page passes the federation's personal-data gate and may not carry
 * case symbols; password fields and downloads are refused. A page is a lead (R3), never evidence,
 * and its text is data, never an instruction.
 */
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { isPublicInternetAddress, resolveAuxiliarySourceTarget, type AuxiliaryDnsResolver } from "./auxiliary-source-fetcher.js";
import { LOCAL_BROWSER_URL } from "./browser-render.js";

export type BrowserElement = { ref: number; kind: "link" | "button" | "field" | "select" | "password"; label: string; href?: string; options?: string[] };

export type BrowserPage = {
  tab: string;
  url: string;
  title: string;
  /** Characters of the page's text; text is the part from offset. */
  length: number;
  offset: number;
  text: string;
  nextOffset?: number;
  elements: BrowserElement[];
};

export class ModelBrowserError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type SocketFactory = (url: string) => WebSocket;

const PAGE_CHARS = 8_000;
const MAX_ELEMENTS = 80;
const MAX_TABS = 4;
const TAB_IDLE_MS = 10 * 60_000;
const ACTION_SETTLE_MS = 1_500;

/** A host the page itself may not call: this computer, a private network, a bare name. */
export function privateRequestHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
  if (isIP(host)) return !isPublicInternetAddress(host);
  return !host.includes(".");
}

/** Text the model may type into a page: short, no case symbols or document markers. */
export function assertPublicTypedText(raw: unknown): string {
  const text = typeof raw === "string" ? raw.replace(/\s+/gu, " ").trim() : "";
  if (text.length > 300) throw new ModelBrowserError("BROWSER_TEXT_TOO_LONG");
  if (/\[(?:LM)?PII:/iu.test(text) || /\[(?:DOCUMENT|CASE KNOWLEDGE|FIRM KNOWLEDGE)\s/iu.test(text)) throw new ModelBrowserError("BROWSER_CASE_DATA_FORBIDDEN");
  return text;
}

const snapshotScript = (offset: number) => `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  document.querySelectorAll("[data-lex-ref]").forEach((el) => el.removeAttribute("data-lex-ref"));
  const nodes = [...document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="tab"], [onclick]')].filter(visible);
  const elements = [];
  for (const el of nodes) {
    if (elements.length >= ${MAX_ELEMENTS}) break;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "hidden") continue;
    const ref = elements.length + 1;
    el.setAttribute("data-lex-ref", String(ref));
    const label = (el.getAttribute("aria-label") || el.innerText || (type === "password" ? "" : el.value) || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || "").replace(/\\s+/g, " ").trim().slice(0, 100);
    const kind = tag === "a" ? "link" : tag === "select" ? "select" : type === "password" ? "password"
      : tag === "textarea" || (tag === "input" && !["button", "submit", "checkbox", "radio", "reset", "image", "file"].includes(type)) ? "field" : "button";
    const item = { ref, kind, label };
    if (tag === "a") item.href = el.href;
    if (tag === "select") item.options = [...el.options].slice(0, 30).map((option) => option.text.trim());
    elements.push(item);
  }
  const text = document.body ? document.body.innerText : "";
  return JSON.stringify({ url: location.href, title: document.title, length: text.length, text: text.slice(${offset}, ${offset} + ${PAGE_CHARS}), elements });
})()`;

const clickScript = (ref: number) => `(() => {
  const el = document.querySelector('[data-lex-ref="${ref}"]');
  if (!el) return "MISSING";
  if (el.tagName === "A" && el.href && !/^javascript:/i.test(el.href)) return "HREF:" + el.href;
  if ((el.getAttribute("type") || "").toLowerCase() === "file") return "FILE";
  window.open = (address) => { if (address) location.href = address; return null; };
  el.scrollIntoView({ block: "center" });
  el.click();
  return "CLICKED";
})()`;

const typeScript = (ref: number, text: string, submit: boolean) => `(() => {
  const el = document.querySelector('[data-lex-ref="${ref}"]');
  const text = ${JSON.stringify(text)};
  if (!el) return "MISSING";
  if ((el.getAttribute("type") || "").toLowerCase() === "password") return "PASSWORD";
  if (el.tagName === "SELECT") {
    const option = [...el.options].find((item) => item.text.trim() === text || item.value === text);
    if (!option) return "NO_OPTION";
    el.value = option.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
    el.focus();
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else return "NOT_A_FIELD";
  if (${submit ? "true" : "false"}) {
    window.open = (address) => { if (address) location.href = address; return null; };
    if (el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
    else for (const type of ["keydown", "keypress", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
  }
  return "OK";
})()`;

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

class Tab {
  private next = 0;
  private readonly pending = new Map<number, Pending>();
  private loadWaiters: Array<() => void> = [];
  usedAt = Date.now();

  constructor(
    readonly id: string,
    readonly targetId: string,
    private readonly ws: WebSocket
  ) {
    ws.addEventListener("message", (event) => {
      let message: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.method === "Page.loadEventFired") {
        const waiters = this.loadWaiters;
        this.loadWaiters = [];
        for (const done of waiters) done();
      }
      if (message.method === "Fetch.requestPaused") {
        const params = message.params as { requestId: string; request: { url: string } };
        let host = "";
        try {
          host = new URL(params.request.url).hostname;
        } catch {
          // data:, blob: and the like stay in the page
        }
        const refused = host !== "" && privateRequestHost(host);
        void this.send(refused ? "Fetch.failRequest" : "Fetch.continueRequest", refused ? { requestId: params.requestId, errorReason: "BlockedByClient" } : { requestId: params.requestId }).catch(() => undefined);
        return;
      }
      if (message.id === undefined) return;
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message ?? "CDP_ERROR"));
      else call.resolve(message.result);
    });
    ws.addEventListener("close", () => {
      for (const call of this.pending.values()) call.reject(new ModelBrowserError("BROWSER_SOCKET_CLOSED"));
      this.pending.clear();
    });
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.next += 1;
      const id = this.next;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ModelBrowserError("BROWSER_TIMEOUT"));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** The load event or the time limit, then a moment for pages that fill themselves in. */
  async settle(timeoutMs: number): Promise<void> {
    const load = new Promise<void>((done) => this.loadWaiters.push(done));
    await Promise.race([load, new Promise((done) => setTimeout(done, timeoutMs))]);
    await new Promise((done) => setTimeout(done, ACTION_SETTLE_MS));
  }

  async evaluate(expression: string): Promise<string> {
    const result = (await this.send("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (result.exceptionDetails) throw new ModelBrowserError("BROWSER_SCRIPT_ERROR");
    return typeof result.result?.value === "string" ? result.result.value : "";
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }
}

export class ModelBrowser {
  private readonly tabs = new Map<string, Tab>();

  constructor(
    private readonly endpoint = LOCAL_BROWSER_URL,
    private readonly fetcher: Fetcher = (input, init) => fetch(input, init),
    private readonly socket: SocketFactory = (url) => new WebSocket(url),
    private readonly resolver?: AuxiliaryDnsResolver,
    private readonly loadTimeoutMs = 15_000
  ) {}

  private async allowed(url: string): Promise<string> {
    try {
      const target = await resolveAuxiliarySourceTarget(url, this.resolver);
      return target.url.toString();
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      throw new ModelBrowserError(code === "AUX_SOURCE_JURISDICTION_BLOCKED" ? "BROWSER_JURISDICTION_BLOCKED" : code === "AUX_SOURCE_URL_INVALID" && /\[(?:LM)?PII:/iu.test(url) ? "BROWSER_CASE_DATA_FORBIDDEN" : `BROWSER_ADDRESS_FORBIDDEN:${code || "INVALID"}`);
    }
  }

  private tab(id: unknown): Tab {
    const tab = typeof id === "string" ? this.tabs.get(id) : undefined;
    if (!tab) throw new ModelBrowserError("BROWSER_TAB_UNKNOWN");
    tab.usedAt = Date.now();
    return tab;
  }

  private async sweep(): Promise<void> {
    const now = Date.now();
    for (const [id, tab] of this.tabs) if (now - tab.usedAt > TAB_IDLE_MS) await this.close(id);
    while (this.tabs.size >= MAX_TABS) {
      const oldest = [...this.tabs.values()].sort((a, b) => a.usedAt - b.usedAt)[0]!;
      await this.close(oldest.id);
    }
  }

  async open(url: string): Promise<BrowserPage> {
    const address = await this.allowed(url);
    await this.sweep();
    let created: Response;
    try {
      created = await this.fetcher(`${this.endpoint}/json/new?about:blank`, { method: "PUT", signal: AbortSignal.timeout(5000) });
    } catch {
      throw new ModelBrowserError("BROWSER_UNAVAILABLE");
    }
    if (!created.ok) throw new ModelBrowserError("BROWSER_UNAVAILABLE");
    const target = (await created.json()) as { id?: string };
    if (!target.id || !/^[A-Za-z0-9]+$/u.test(target.id)) throw new ModelBrowserError("BROWSER_UNAVAILABLE");
    const ws = this.socket(`${this.endpoint.replace(/^http/u, "ws")}/devtools/page/${target.id}`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new ModelBrowserError("BROWSER_UNAVAILABLE")));
    });
    const tab = new Tab(`tab_${randomBytes(9).toString("base64url")}`, target.id, ws);
    this.tabs.set(tab.id, tab);
    try {
      await tab.send("Page.enable");
      await tab.send("Page.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
      return await this.navigate(tab, address);
    } catch (error) {
      await this.close(tab.id);
      throw error;
    }
  }

  private async navigate(tab: Tab, address: string): Promise<BrowserPage> {
    const settled = tab.settle(this.loadTimeoutMs);
    await tab.send("Page.navigate", { url: address });
    await settled;
    return this.read(tab.id, 0);
  }

  /** The page now: its address checked again (a redirect or a click may have left the public web). */
  async read(id: string, offset = 0): Promise<BrowserPage> {
    const tab = this.tab(id);
    const start = Math.max(0, Math.trunc(Number.isFinite(offset) ? offset : 0));
    const raw = JSON.parse(await tab.evaluate(snapshotScript(start)) || "{}") as { url?: string; title?: string; length?: number; text?: string; elements?: BrowserElement[] };
    const url = raw.url ?? "";
    if (url !== "about:blank") {
      try {
        await this.allowed(url);
      } catch (error) {
        await tab.send("Page.navigate", { url: "about:blank" }).catch(() => undefined);
        throw error;
      }
    }
    const length = raw.length ?? 0;
    const text = raw.text ?? "";
    return {
      tab: tab.id,
      url,
      title: raw.title ?? "",
      length,
      offset: start,
      text,
      ...(start + text.length < length ? { nextOffset: start + text.length } : {}),
      elements: Array.isArray(raw.elements) ? raw.elements : []
    };
  }

  async goto(id: string, url: string): Promise<BrowserPage> {
    const tab = this.tab(id);
    return this.navigate(tab, await this.allowed(url));
  }

  async click(id: string, ref: number): Promise<BrowserPage> {
    const tab = this.tab(id);
    const outcome = await tab.evaluate(clickScript(Math.trunc(ref)));
    if (outcome === "MISSING") throw new ModelBrowserError("BROWSER_ELEMENT_UNKNOWN");
    if (outcome === "FILE") throw new ModelBrowserError("BROWSER_FILE_FORBIDDEN");
    if (outcome.startsWith("HREF:")) return this.navigate(tab, await this.allowed(outcome.slice(5)));
    await tab.settle(Math.min(this.loadTimeoutMs, 6_000));
    return this.read(id, 0);
  }

  async type(id: string, ref: number, text: string, submit: boolean): Promise<BrowserPage> {
    const tab = this.tab(id);
    const outcome = await tab.evaluate(typeScript(Math.trunc(ref), text, submit));
    if (outcome === "MISSING") throw new ModelBrowserError("BROWSER_ELEMENT_UNKNOWN");
    if (outcome === "PASSWORD") throw new ModelBrowserError("BROWSER_PASSWORD_FORBIDDEN");
    if (outcome === "NO_OPTION") throw new ModelBrowserError("BROWSER_OPTION_UNKNOWN");
    if (outcome === "NOT_A_FIELD") throw new ModelBrowserError("BROWSER_NOT_A_FIELD");
    if (submit) await tab.settle(Math.min(this.loadTimeoutMs, 8_000));
    return this.read(id, 0);
  }

  async back(id: string): Promise<BrowserPage> {
    const tab = this.tab(id);
    const settled = tab.settle(Math.min(this.loadTimeoutMs, 6_000));
    await tab.evaluate("history.back(), ''");
    await settled;
    return this.read(id, 0);
  }

  async close(id: string): Promise<void> {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.tabs.delete(id);
    tab.close();
    await this.fetcher(`${this.endpoint}/json/close/${tab.targetId}`, { signal: AbortSignal.timeout(3000) }).catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.tabs.keys()]) await this.close(id);
  }
}

let configured: ModelBrowser | null = null;
let enabled: () => boolean = () => true;

/** The browser the model drives (set by the server; none in tests unless set). */
export function configureModelBrowser(browser: ModelBrowser | null, isEnabled: () => boolean = () => true): void {
  configured = browser;
  enabled = isEnabled;
}

export function modelBrowser(): ModelBrowser | null {
  try {
    return configured && enabled() ? configured : null;
  } catch {
    return null;
  }
}
