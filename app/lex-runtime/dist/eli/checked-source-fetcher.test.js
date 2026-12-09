import { afterEach, describe, expect, it } from "vitest";
import { checkedSourceFetcher, confirmCheckWindow, openCheckWindow } from "./checked-source-fetcher.js";
import { clearLawSourceSession, lawSourceSessionHeaders } from "./law-source-sessions.js";
const HOST = "bip.brpo.gov.pl";
const LIST = `https://${HOST}/sprawy-generalne/index.php?p_rodzaj=8779`;
const CHECK = "<iframe>Request unsuccessful. Incapsula incident ID: 1</iframe>";
const PAGE = '<table><tr><td><a href="index.php?sprawa=1">Wystąpienie</a></td></tr></table>';
const source = { host: HOST, url: LIST, isCheck: (html) => html.includes("Incapsula incident") };
function fakeBrowser(visible, pages, log) {
    let alive = true;
    return {
        visible,
        content: async () => pages(),
        fetchPage: async () => ({ status: 200, text: pages() }),
        session: async () => ({ cookie: "incap_ses_1=a; visid_incap_1=b", userAgent: "Mozilla/5.0 Chrome/140" }),
        setCookies: async () => undefined,
        reload: async () => undefined,
        alive: () => alive,
        close: async () => {
            alive = false;
            log.push(visible ? "visible closed" : "headless closed");
        }
    };
}
afterEach(() => clearLawSourceSession(HOST));
describe("RPO za Imperva: obejście jak sn.pl (user 2026-12-08)", () => {
    it("bez okna: przeglądarka przechodzi kontrolę, sesja trafia do zapytań serwera, przeglądarka się zamyka", async () => {
        const log = [];
        const sent = [];
        const fallback = async (_url, init) => {
            const cookie = new Headers(init?.headers).get("cookie") ?? undefined;
            sent.push(cookie);
            return new Response(cookie ? PAGE : CHECK, { headers: { "content-type": "text/html" } });
        };
        const fetcher = checkedSourceFetcher(source, fallback, { open: async (_u, _h, headless) => fakeBrowser(!headless, () => PAGE, log), headlessMs: 1_000 });
        const reply = await fetcher(LIST);
        expect(await reply.text()).toBe(PAGE);
        expect(sent).toEqual([undefined, "incap_ses_1=a; visid_incap_1=b"]);
        expect(lawSourceSessionHeaders(HOST)?.["user-agent"]).toBe("Mozilla/5.0 Chrome/140");
        expect(log).toEqual(["headless closed"]);
    });
    it("źródło odrzuca zapytania serwera mimo sesji: strony czyta przeglądarka bez okna do końca przebiegu", async () => {
        const log = [];
        const fetcher = checkedSourceFetcher(source, async () => new Response(CHECK), { open: async (_u, _h, headless) => fakeBrowser(!headless, () => PAGE, log), headlessMs: 1_000 });
        expect(await (await fetcher(LIST)).text()).toBe(PAGE);
        expect(await (await fetcher(`${LIST}&page=2`)).text()).toBe(PAGE);
        expect(log).toEqual([]);
        await fetcher.close();
        expect(log).toEqual(["headless closed"]);
    });
    it("bez okna nie przechodzi: widoczne okno, przebieg czeka (403); „Gotowe” przejmuje sesję i zamyka okno", async () => {
        const log = [];
        const deps = { open: async (_u, _h, headless) => fakeBrowser(!headless, () => CHECK, log), headlessMs: 300, visibleMs: 60_000 };
        const fetcher = checkedSourceFetcher(source, async () => new Response(CHECK), deps);
        expect((await fetcher(LIST)).status).toBe(403);
        expect(log).toEqual(["headless closed"]);
        // The window is already open: another request waits without a new browser.
        expect((await fetcher(LIST)).status).toBe(403);
        expect(await openCheckWindow(source, deps)).toBe(true);
        expect(await confirmCheckWindow(HOST)).toEqual({ ready: true, open: true });
        expect(log).toEqual(["headless closed", "visible closed"]);
        expect(lawSourceSessionHeaders(HOST)?.cookie).toBe("incap_ses_1=a; visid_incap_1=b");
    });
    it("inne hosty i zapytania bez kontroli idą zwykłą drogą, bez przeglądarki", async () => {
        const opened = [];
        const fetcher = checkedSourceFetcher(source, async () => new Response(PAGE), { open: async (_u, _h, headless) => (opened.push(headless), null) });
        expect(await (await fetcher("https://example.org/")).text()).toBe(PAGE);
        expect(await (await fetcher(LIST)).text()).toBe(PAGE);
        expect(opened).toEqual([]);
    });
});
describe("bajty źródła bez zmian", () => {
    it("PDF i CSV w Windows-1250 przechodzą przez fetcher bez dekodowania jako UTF-8 (2026-12-08)", async () => {
        const { checkedSourceFetcher } = await import("./checked-source-fetcher.js");
        const bytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0xe2, 0xe3, 0xcf, 0xd3, 0x53, 0xb9, 0x64]);
        const fetcher = checkedSourceFetcher({ host: "rf.gov.pl", url: "https://rf.gov.pl/", isCheck: () => false }, async () => new Response(bytes, { headers: { "content-type": "application/pdf" } }));
        const answer = await fetcher("https://rf.gov.pl/plik.pdf", {});
        expect(new Uint8Array(await answer.arrayBuffer())).toEqual(bytes);
        expect(answer.headers.get("content-type")).toBe("application/pdf");
    });
});
describe("CBOSA zrywa połączenia serwera, SP z kodem z obrazka (user 2026-12-09)", () => {
    const CBOSA = "orzeczenia.nsa.gov.pl";
    const SEARCH = `https://${CBOSA}/cbo/search`;
    const RESULT = '<span class="info-list-value">Wyrok NSA</span>';
    const cbosa = { host: CBOSA, url: `https://${CBOSA}/cbo/query`, isCheck: (html) => html.includes("Request Rejected"), refusesServer: true };
    afterEach(() => clearLawSourceSession(CBOSA));
    it("zerwane połączenie przy POST formularza: ten sam POST z karty przeglądarki", async () => {
        const asked = [];
        const browser = fakeBrowser(false, () => RESULT, []);
        browser.fetchPage = async (_url, init) => (asked.push({ ...(init?.method ? { method: init.method } : {}), ...(init?.body ? { body: init.body } : {}) }), { status: 200, text: RESULT });
        const fetcher = checkedSourceFetcher(cbosa, async () => { throw new TypeError("fetch failed: ECONNRESET"); }, { open: async () => browser, headlessMs: 1_000 });
        const reply = await fetcher(SEARCH, { method: "POST", body: "symbole=6480&submit=Szukaj", headers: { "content-type": "application/x-www-form-urlencoded" } });
        expect(await reply.text()).toBe(RESULT);
        expect(asked).toEqual([{ method: "POST", body: "symbole=6480&submit=Szukaj" }]);
        expect(fetcher.route).toEqual({ direct: 0, browser: 1, refused: 2 });
    });
    it("503 od serwera to odmowa, 200 idzie bezpośrednio", async () => {
        let calls = 0;
        const fetcher = checkedSourceFetcher(cbosa, async () => new Response(++calls === 1 ? "x" : RESULT, { status: calls === 1 ? 503 : 200 }), { open: async () => fakeBrowser(false, () => RESULT, []), headlessMs: 1_000 });
        expect(await (await fetcher(SEARCH, { method: "POST", body: "a=1" })).text()).toBe(RESULT);
        expect(fetcher.route).toEqual({ direct: 1, browser: 0, refused: 1 });
    });
    it("źródło bez refusesServer: błąd sieci leci dalej, POST nie trafia do przeglądarki", async () => {
        const opened = [];
        const fetcher = checkedSourceFetcher(source, async () => { throw new TypeError("fetch failed"); }, { open: async (_u, _h, headless) => (opened.push(headless), null) });
        await expect(fetcher(LIST)).rejects.toThrow("fetch failed");
        await expect(fetcher(LIST, { method: "POST", body: "a" })).rejects.toThrow("fetch failed");
        expect(opened).toEqual([]);
    });
    it("visibleOnly: bez próby headless, od razu widoczne okno dla użytkownika", async () => {
        const opened = [];
        const sp = { host: "orzeczenia.ms.gov.pl", url: "https://orzeczenia.ms.gov.pl/search/simple", isCheck: (html) => html.includes("captcha"), visibleOnly: true };
        const fetcher = checkedSourceFetcher(sp, async () => new Response("<img id='captcha'>"), { open: async (_u, _h, headless) => (opened.push(headless), null), headlessMs: 1_000 });
        expect((await fetcher(sp.url)).status).toBe(403);
        await new Promise((r) => setTimeout(r, 0));
        expect(opened).toEqual([false]);
        clearLawSourceSession(sp.host);
    });
});
