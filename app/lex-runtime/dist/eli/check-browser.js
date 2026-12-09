import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { systemBrowserCandidates } from "../system-browser.js";
const FORBIDDEN_IN_PAGE = /^(?:cookie|origin|referer|host|user-agent|content-length|connection|accept-encoding)$/iu;
/** The request as the tab may send it: method, allowed headers, a text body (a form's fields). */
export function pageRequest(init = {}) {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).filter(([name]) => !FORBIDDEN_IN_PAGE.test(name)));
    return { method, headers, ...(method !== "GET" && method !== "HEAD" && typeof init.body === "string" ? { body: init.body } : {}) };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function findCheckBrowser(exists = fs.existsSync) {
    return systemBrowserCandidates().find((candidate) => exists(candidate)) ?? null;
}
export function checkBrowserArgs(profile, url, headless, asRoot = process.platform === "linux" && process.getuid?.() === 0) {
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
    ws;
    next = 0;
    pending = new Map();
    constructor(ws) {
        this.ws = ws;
        ws.addEventListener("message", (event) => {
            let message;
            try {
                message = JSON.parse(String(event.data));
            }
            catch {
                return;
            }
            const call = message.id === undefined ? undefined : this.pending.get(message.id);
            if (!call)
                return;
            this.pending.delete(message.id);
            if (message.error)
                call.reject(new Error(message.error.message ?? "CDP_ERROR"));
            else
                call.resolve(message.result ?? {});
        });
        ws.addEventListener("close", () => {
            for (const call of this.pending.values())
                call.reject(new Error("CHECK_BROWSER_CLOSED"));
            this.pending.clear();
        });
    }
    static async open(url, socket) {
        const ws = socket(url);
        await new Promise((resolve, reject) => {
            ws.addEventListener("open", () => resolve());
            ws.addEventListener("error", () => reject(new Error("CHECK_BROWSER_SOCKET")));
        });
        return new Cdp(ws);
    }
    send(method, params = {}, sessionId, timeoutMs = 60_000) {
        this.next += 1;
        const id = this.next;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`CHECK_BROWSER_TIMEOUT ${method}`));
            }, timeoutMs);
            timer.unref?.();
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
            try {
                this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
            }
            catch (error) {
                this.pending.delete(id);
                clearTimeout(timer);
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }
    close() {
        try {
            this.ws.close();
        }
        catch {
            // already closed
        }
    }
}
// fetch() in the source's tab; the body as Latin-1 bytes in base64 so any charset survives.
const FETCH_IN_PAGE = `async (url, init) => { const r = await fetch(url, { ...init, credentials: "include" });
  const b = new Uint8Array(await r.arrayBuffer()); let s = "";
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
  return JSON.stringify({ status: r.status, type: r.headers.get("content-type") || "", body: btoa(s) }); }`;
function decode(body, contentType) {
    const charset = /charset=([\w-]+)/iu.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/iu.exec(body.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
    try {
        return new TextDecoder(charset).decode(body);
    }
    catch {
        return body.toString("utf8");
    }
}
/** Starts the browser on `url` (headless or a visible window) for one source's host. */
export async function openCheckBrowser(url, host, headless, deps = {}) {
    const executable = deps.executable === undefined ? findCheckBrowser() : deps.executable;
    if (!executable)
        return null;
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lex-check-browser-"));
    const removeProfile = () => {
        try {
            fs.rmSync(profile, { recursive: true, force: true });
        }
        catch {
            // a file still held by the closing browser
        }
    };
    const spawn = deps.spawn ?? ((command, args) => nodeSpawn(command, args, { stdio: "ignore", windowsHide: headless }));
    const child = spawn(executable, checkBrowserArgs(profile, url, headless));
    let exited = false;
    child.once("exit", () => {
        exited = true;
    });
    child.once("error", () => {
        exited = true;
    });
    const kill = () => {
        if (!exited)
            child.kill();
    };
    process.once("exit", kill);
    const socket = deps.socket ?? ((address) => new WebSocket(address));
    const portFile = path.join(profile, "DevToolsActivePort");
    const deadline = Date.now() + (deps.startMs ?? 20_000);
    let cdp = null;
    while (!cdp && Date.now() < deadline && !exited) {
        const [port, browserPath] = fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").split(/\r?\n/u) : [];
        if (port && browserPath)
            cdp = await Cdp.open(`ws://127.0.0.1:${Number(port)}${browserPath}`, socket).catch(() => null);
        if (!cdp)
            await sleep(200);
    }
    const close = async () => {
        process.removeListener("exit", kill);
        if (cdp) {
            await cdp.send("Browser.close", {}, undefined, 3_000).catch(() => undefined);
            cdp.close();
        }
        for (let i = 0; i < 20 && !exited; i += 1)
            await sleep(150);
        kill();
        removeProfile();
    };
    if (!cdp) {
        await close();
        return null;
    }
    const browser = cdp;
    const sameSite = (target) => {
        try {
            const name = new URL(target).hostname;
            return name === host || name.endsWith(`.${host}`);
        }
        catch {
            return false;
        }
    };
    // One session on the source's tab for the browser's life: overrides set on it (the User-Agent) hold
    // only while it stays attached.
    let attached = null;
    const tab = async () => {
        if (attached)
            return attached;
        const { targetInfos = [] } = await browser.send("Target.getTargets");
        const page = targetInfos.find((item) => item.type === "page" && sameSite(item.url)) ?? targetInfos.find((item) => item.type === "page");
        if (!page)
            throw new Error("CHECK_BROWSER_NO_TAB");
        const { sessionId } = await browser.send("Target.attachToTarget", { targetId: page.targetId, flatten: true });
        attached = sessionId;
        return sessionId;
    };
    const evaluate = async (expression) => {
        const sessionId = await tab();
        try {
            const reply = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId, 90_000);
            if (reply.exceptionDetails)
                throw new Error(`CHECK_BROWSER_SCRIPT ${reply.exceptionDetails.text ?? ""}`.trim());
            return reply.result?.value;
        }
        catch (error) {
            // The tab went away (a new window, a crash): the next call attaches again.
            if (/session|target/iu.test(String(error)))
                attached = null;
            throw error;
        }
    };
    const navigate = async () => {
        const sessionId = await tab();
        await browser.send("Page.navigate", { url }, sessionId).catch(() => undefined);
    };
    if (headless) {
        // A headless browser names itself "HeadlessChrome"; the check refuses that name.
        const { userAgent = "" } = await browser.send("Browser.getVersion").catch(() => ({ userAgent: "" }));
        const sessionId = await tab().catch(() => null);
        if (sessionId) {
            await browser.send("Page.enable", {}, sessionId).catch(() => undefined);
            if (userAgent)
                await browser.send("Network.setUserAgentOverride", { userAgent: userAgent.replace("HeadlessChrome", "Chrome"), acceptLanguage: "pl-PL,pl;q=0.9", platform: process.platform === "win32" ? "Win32" : process.platform === "darwin" ? "MacIntel" : "Linux x86_64" }, sessionId).catch(() => undefined);
            await navigate();
        }
    }
    return {
        visible: !headless,
        alive: () => !exited,
        content: () => evaluate("document.documentElement ? document.documentElement.outerHTML : ''").then((html) => html ?? ""),
        async fetchPage(target, init) {
            if (!sameSite(target))
                throw new Error("CHECK_BROWSER_OTHER_SITE");
            const raw = await evaluate(`(${FETCH_IN_PAGE})(${JSON.stringify(target)}, ${JSON.stringify(pageRequest(init))})`);
            const answer = JSON.parse(raw);
            return { status: answer.status, text: decode(Buffer.from(answer.body, "base64"), answer.type) };
        },
        async session() {
            const { cookies = [] } = await browser.send("Storage.getCookies");
            const cookie = cookies
                .filter((item) => {
                const domain = item.domain.replace(/^\./u, "");
                return host === domain || host.endsWith(`.${domain}`);
            })
                .map((item) => `${item.name}=${item.value}`)
                .join("; ");
            const userAgent = await evaluate("navigator.userAgent").catch(() => "");
            return { cookie, userAgent: userAgent ?? "" };
        },
        async setCookies(cookie) {
            const cookies = cookie.split(/;\s*/u).map((pair) => pair.split("=")).filter(([name]) => name)
                .map(([name, ...value]) => ({ name: name.trim(), value: value.join("="), domain: host, path: "/", secure: true }));
            if (cookies.length)
                await browser.send("Storage.setCookies", { cookies }).catch(() => undefined);
        },
        // Imperva's check sets its cookies and waits for the next visit of the page.
        reload: navigate,
        close
    };
}
/**
 * Waits until the browser's page is past the check (`passed`), up to `limitMs`. Headless, the page
 * is reloaded every few seconds: Imperva's check sets its cookies and waits for the next request.
 */
export async function waitForCheck(browser, passed, limitMs, pollMs = 3_000, confirmed = () => false) {
    const deadline = Date.now() + limitMs;
    let round = 0;
    while (Date.now() < deadline && browser.alive()) {
        // The user's "Gotowe" in the application: the session is taken as it is (as sn.pl's window).
        if (confirmed())
            return true;
        const html = await browser.content().catch(() => "");
        if (html && passed(html))
            return true;
        round += 1;
        if (!browser.visible && round % 2 === 0)
            await browser.reload().catch(() => undefined);
        for (let waited = 0; waited < pollMs && !confirmed(); waited += 250)
            await sleep(250);
    }
    return confirmed();
}
