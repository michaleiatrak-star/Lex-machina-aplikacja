import { afterEach, describe, expect, it } from "vitest";
import { checkedSourceFetcher, confirmCheckWindow, openCheckWindow, type CheckedSource } from "./checked-source-fetcher.js";
import type { CheckBrowser } from "./check-browser.js";
import { clearLawSourceSession, lawSourceSessionHeaders } from "./law-source-sessions.js";

const HOST = "bip.brpo.gov.pl";
const LIST = `https://${HOST}/sprawy-generalne/index.php?p_rodzaj=8779`;
const CHECK = "<iframe>Request unsuccessful. Incapsula incident ID: 1</iframe>";
const PAGE = '<table><tr><td><a href="index.php?sprawa=1">Wystąpienie</a></td></tr></table>';
const source: CheckedSource = { host: HOST, url: LIST, isCheck: (html) => html.includes("Incapsula incident") };

function fakeBrowser(visible: boolean, pages: () => string, log: string[]): CheckBrowser {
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
    const log: string[] = [];
    const sent: Array<string | undefined> = [];
    const fallback = async (_url: string, init?: RequestInit) => {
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
    const log: string[] = [];
    const fetcher = checkedSourceFetcher(source, async () => new Response(CHECK), { open: async (_u, _h, headless) => fakeBrowser(!headless, () => PAGE, log), headlessMs: 1_000 });
    expect(await (await fetcher(LIST)).text()).toBe(PAGE);
    expect(await (await fetcher(`${LIST}&page=2`)).text()).toBe(PAGE);
    expect(log).toEqual([]);
    await fetcher.close();
    expect(log).toEqual(["headless closed"]);
  });

  it("bez okna nie przechodzi: widoczne okno, przebieg czeka (403); „Gotowe” przejmuje sesję i zamyka okno", async () => {
    const log: string[] = [];
    const deps = { open: async (_u: string, _h: string, headless: boolean) => fakeBrowser(!headless, () => CHECK, log), headlessMs: 300, visibleMs: 60_000 };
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
    const opened: boolean[] = [];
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
