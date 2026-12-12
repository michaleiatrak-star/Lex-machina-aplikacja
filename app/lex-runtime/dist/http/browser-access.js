import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
/**
 * Aplikacja w przeglądarce: serwer podaje stronę (lex-web) i API pod jednym adresem.
 * Domyślnie tylko z tego komputera (127.0.0.1); dostęp z sieci włącza administrator w trybie
 * serwerowym i tylko z tego komputera. Okno aplikacji desktop łączy się osobnym kanałem z tokenem.
 */
export const DEFAULT_BROWSER_PORT = 4317;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const BROWSER_SAME_ORIGIN = Symbol.for("lex.browserSameOrigin");
// Funkcje okna aplikacji desktop (jego token, tożsamość wsparcia) nie są dostępne ze strony.
const DESKTOP_WINDOW_ONLY = [/^\/api\/auth\/bootstrap-managed$/, /^\/api\/admin\/support(?:\/|$)/];
export function isLoopbackAddress(address) {
    if (!address)
        return false;
    const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
    return plain === "::1" || /^127\./.test(plain);
}
/**
 * An HTTP message passed on by a server in front (reverse proxy) on this computer: it comes from
 * 127.0.0.1, but from a person on the network or the internet. Such a message is never "from this
 * computer" (before: a proxy's message counted as local and opened the server computer's functions).
 */
export function forwardedMessage(req) {
    if (!isLoopbackAddress(req.socket.remoteAddress))
        return false;
    const headers = req.headers ?? {};
    if (headers["x-forwarded-for"] || headers["x-forwarded-host"] || headers["x-forwarded-proto"] || headers.forwarded)
        return true;
    const host = hostName(typeof headers.host === "string" ? headers.host : undefined);
    return Boolean(host) && !LOOPBACK_HOSTS.has(host);
}
/** From this computer itself: the loopback address and no server in front. */
export function fromThisComputer(req) {
    return isLoopbackAddress(req.socket.remoteAddress) && !forwardedMessage(req);
}
const FORWARDED_CLIENT = Symbol.for("lex.forwardedClient");
/** The person's address given by the server in front (PROXY access only): for the login limit. */
export function forwardedClientIp(req) {
    return req[FORWARDED_CLIENT];
}
function hostName(hostHeader) {
    if (!hostHeader)
        return "";
    try {
        return new URL(`http://${hostHeader}`).hostname.toLowerCase();
    }
    catch {
        return "";
    }
}
function isIpLiteral(hostname) {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || (hostname.startsWith("[") && hostname.endsWith("]"));
}
/** Nazwy hostów dopuszczone w dostępie z sieci poza adresami IP (np. nazwa serwera kancelarii). */
function allowedHostNames(publicBaseUrl) {
    const names = new Set();
    for (const item of (process.env.LEX_ALLOWED_HOSTS ?? "").split(",")) {
        const name = item.trim().toLowerCase();
        if (name)
            names.add(name);
    }
    const base = publicBaseUrl().trim();
    if (base) {
        try {
            names.add(new URL(base).hostname.toLowerCase());
        }
        catch {
            // Niepoprawny adres w ustawieniach nie poszerza listy.
        }
    }
    names.add(os.hostname().toLowerCase());
    return names;
}
export function resolveWebRoot() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        process.env.LEX_WEB_ROOT?.trim(),
        // Instalacja: app/dist/http -> app/web.
        path.resolve(here, "../../web"),
        // Repozytorium: app/lex-runtime/dist/http -> app/lex-web/dist.
        path.resolve(here, "../../../lex-web/dist")
    ].filter((item) => Boolean(item));
    return candidates.find((dir) => fs.existsSync(path.join(dir, "index.html")));
}
// Bez upgrade-insecure-requests: w sieci lokalnej strona działa także po HTTP.
const WEB_CSP = "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; frame-src 'self' blob:; " +
    "style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; " +
    "base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
/** Strona aplikacji (pliki z lex-web/dist) i powrót do index.html dla ścieżek aplikacji. */
export function registerWebApp(app, webRoot) {
    if (!webRoot)
        return;
    // Czytany przy każdym żądaniu: po aktualizacji strona wskazuje nowe pliki.
    const index = () => fs.readFileSync(path.join(webRoot, "index.html"), "utf8").replace("<head>", '<head>\n    <meta name="lex-api-base" content="same-origin" />');
    app.use(express.static(webRoot, { index: false, fallthrough: true, maxAge: "1h" }));
    app.get(/^\/(?!api(?:\/|$)|health$|oauth\/).*/, (req, res, next) => {
        if (path.extname(req.path)) {
            next();
            return;
        }
        res.set("Content-Security-Policy", WEB_CSP);
        res.set("Cache-Control", "no-store");
        res.type("html").send(index());
    });
}
export class BrowserAccess {
    handler;
    publicBaseUrl;
    localHost;
    tlsProvider;
    server;
    open = new Set();
    sockets = new WeakSet();
    mode = "LOCAL";
    port;
    tls;
    state = "OFF";
    error;
    constructor(handler, port, publicBaseUrl = () => "", localHost = "127.0.0.1", 
    // HTTPS (domyślnie w serwerze): certyfikat przy każdym uruchomieniu nasłuchu; brak: HTTP.
    tlsProvider) {
        this.handler = handler;
        this.publicBaseUrl = publicBaseUrl;
        this.localHost = localHost;
        this.tlsProvider = tlsProvider;
        this.port = port;
    }
    get networkAccess() {
        return this.mode;
    }
    get listeningPort() {
        return this.port;
    }
    get protocol() {
        return this.tls ? "https" : "http";
    }
    certificate() {
        if (!this.tls)
            return undefined;
        const { key: _key, ...publicPart } = this.tls;
        return publicPart;
    }
    isBrowserSocket(socket) {
        return this.sockets.has(socket);
    }
    /**
     * HTTP na porcie z HTTPS: strona przechodzi na https:// (ten sam adres i port); z tego komputera
     * API i /health odpowiadają też po HTTP (narzędzia lokalne), z sieci tylko HTTPS.
     */
    plainOverTls(serve) {
        return (req, res) => {
            const pathname = (req.url ?? "/").split("?")[0] ?? "/";
            const local = isLoopbackAddress(req.socket.remoteAddress);
            // Behind the server in front the connection to the person is HTTPS already (its certificate).
            if (local && this.mode === "PROXY" && forwardedMessage(req) && String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim() === "https") {
                serve(req, res);
                return;
            }
            if (local && (pathname === "/health" || pathname.startsWith("/api/") || pathname.startsWith("/oauth/"))) {
                serve(req, res);
                return;
            }
            const host = req.headers.host ?? "";
            if ((req.method === "GET" || req.method === "HEAD") && /^[A-Za-z0-9.\-:[\]]+$/.test(host)) {
                res.writeHead(308, { Location: `https://${host}${req.url ?? "/"}`, "Cache-Control": "no-store" });
                res.end();
                return;
            }
            res.writeHead(403, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "HTTPS_REQUIRED" }));
        };
    }
    listen(host) {
        const material = this.tlsProvider?.();
        this.tls = material;
        const serve = (req, res) => {
            this.sockets.add(req.socket);
            this.handler(req, res);
        };
        const plain = http.createServer(material ? this.plainOverTls(serve) : serve);
        const secure = material ? https.createServer({ key: material.key, cert: material.cert }, serve) : undefined;
        return new Promise((resolve, reject) => {
            const server = net.createServer((socket) => {
                this.open.add(socket);
                socket.once("close", () => this.open.delete(socket));
                if (!secure) {
                    plain.emit("connection", socket);
                    return;
                }
                // Pierwszy bajt 0x16 to początek uzgadniania TLS; inaczej zwykłe HTTP.
                socket.once("data", (chunk) => {
                    socket.pause();
                    socket.unshift(chunk);
                    (chunk[0] === 0x16 ? secure : plain).emit("connection", socket);
                    process.nextTick(() => socket.resume());
                });
            });
            server.once("error", reject);
            server.listen(this.port, host, () => {
                server.off("error", reject);
                const address = server.address();
                if (typeof address === "object" && address)
                    this.port = address.port;
                resolve(server);
            });
        });
    }
    async close() {
        const server = this.server;
        this.server = undefined;
        if (!server)
            return;
        await new Promise((resolve) => {
            server.close(() => resolve());
            for (const socket of this.open)
                socket.destroy();
            this.open.clear();
        });
    }
    async start(mode = "LOCAL") {
        try {
            // PROXY: only the server in front on this computer reaches the port.
            this.server = await this.listen(mode === "NETWORK" ? "0.0.0.0" : this.localHost);
            this.mode = mode;
            this.state = "LISTENING";
            this.error = undefined;
        }
        catch (error) {
            if (mode !== "LOCAL") {
                await this.start("LOCAL");
                return;
            }
            this.state = "UNAVAILABLE";
            this.error = error instanceof Error ? error.code ?? error.message : String(error);
        }
    }
    /** Zmiana dostępu: nasłuch od nowa na tym samym porcie (połączenia z sieci są zamykane). */
    async setMode(mode) {
        if (mode === this.mode && this.state === "LISTENING")
            return;
        await this.restart(mode);
    }
    /** Nowy nasłuch (np. po zmianie HTTPS/HTTP albo certyfikatu). */
    async restart(mode = this.mode) {
        await this.close();
        await this.start(mode);
    }
    async stop() {
        await this.close();
        this.state = "OFF";
    }
    addresses() {
        if (this.state !== "LISTENING")
            return [];
        const loopback = this.localHost.includes(":") ? `[${this.localHost}]` : this.localHost;
        const list = [`${this.protocol}://${loopback}:${this.port}`];
        const base = this.publicBaseUrl().trim();
        if (this.mode === "PROXY" && base)
            list.push(base);
        if (this.mode === "NETWORK") {
            for (const entries of Object.values(os.networkInterfaces())) {
                for (const entry of entries ?? []) {
                    if (entry.family === "IPv4" && !entry.internal)
                        list.push(`${this.protocol}://${entry.address}:${this.port}`);
                }
            }
        }
        return list;
    }
    /**
     * Zabezpieczenia kanału strony: w trybie lokalnym tylko adresy 127.0.0.1 i nazwy hostów
     * pętli zwrotnej (ochrona przed DNS rebinding); w dostępie z sieci adresy IP i nazwy hostów
     * wskazane przez administratora, ta sama strona (Origin = Host), bez funkcji komputera
     * serwera dla połączeń z sieci.
     */
    guard(localOnlyRoute) {
        return (req, res, next) => {
            if (!this.isBrowserSocket(req.socket)) {
                next();
                return;
            }
            const forwarded = forwardedMessage(req);
            const local = isLoopbackAddress(req.socket.remoteAddress) && !forwarded;
            const host = hostName(req.get("host"));
            // From the network: directly (NETWORK) or through the server in front on this computer (PROXY).
            const reachable = local || this.mode === "NETWORK" || (this.mode === "PROXY" && forwarded);
            if (!reachable) {
                res.status(403).json({ error: this.mode === "PROXY" ? "PROXY_REQUIRED" : "NETWORK_ACCESS_DISABLED" });
                return;
            }
            const hostAllowed = (local && LOOPBACK_HOSTS.has(host)) ||
                (this.mode === "NETWORK" && (LOOPBACK_HOSTS.has(host) || isIpLiteral(host) || allowedHostNames(this.publicBaseUrl).has(host))) ||
                // Behind the server in front: only the application's public name (and LEX_ALLOWED_HOSTS).
                (this.mode === "PROXY" && forwarded && allowedHostNames(this.publicBaseUrl).has(host));
            if (!hostAllowed) {
                res.status(403).json({ error: "HOST_NOT_ALLOWED" });
                return;
            }
            if (DESKTOP_WINDOW_ONLY.some((rule) => rule.test(req.path)) || (!local && localOnlyRoute(req))) {
                res.status(403).json({ error: "NOT_AVAILABLE_IN_BROWSER" });
                return;
            }
            if (this.mode === "PROXY" && forwarded) {
                const client = req.get("x-forwarded-for")?.split(",")[0]?.trim();
                if (client)
                    req[FORWARDED_CLIENT] = client;
                // The browser keeps to HTTPS for this name (the server in front holds the certificate).
                if (String(req.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https")
                    res.set("Strict-Transport-Security", "max-age=31536000");
            }
            const origin = req.get("origin");
            if (origin) {
                try {
                    if (new URL(origin).host.toLowerCase() === (req.get("host") ?? "").toLowerCase()) {
                        req[BROWSER_SAME_ORIGIN] = true;
                    }
                }
                catch {
                    // Niepoprawny Origin rozstrzyga dalsza kontrola pochodzenia.
                }
            }
            next();
        };
    }
}
/** Żądanie strony aplikacji z tego samego adresu (Origin = Host) na kanale przeglądarki. */
export function browserSameOrigin(req) {
    return req[BROWSER_SAME_ORIGIN] === true;
}
