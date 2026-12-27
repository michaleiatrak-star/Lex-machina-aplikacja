import { describe, expect, it } from "vitest";
import { ELI_MIRROR, eliMirrorUrl, withEliMirror } from "./eli-mirror.js";

const F5 = "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.</body></html>";
const KC = "https://api.sejm.gov.pl/eli/acts/DU/1964/93";
const reply = (status: number, type: string, body: string) => new Response(body, { status, headers: { "content-type": type } });

describe("ELI: zapasowy host eli.gov.pl przy odmowie api.sejm.gov.pl", () => {
  it("maps only ELI API addresses", () => {
    expect(eliMirrorUrl(KC)).toBe(`${ELI_MIRROR}/acts/DU/1964/93`);
    expect(eliMirrorUrl("https://eli.gov.pl/api/acts/DU/1964/93")).toBeNull();
    expect(eliMirrorUrl("https://example.org/eli/acts")).toBeNull();
  });

  it("redirects only Polish ELI: other jurisdictions and EU sources are never touched", async () => {
    const foreign = [
      "https://www.legifrance.gouv.fr/eli/loi/2016/10/7/ECFI1524250L/jo/texte",
      "https://www.boe.es/eli/es/l/2015/10/01/39",
      "https://eur-lex.europa.eu/eli/reg/2016/679/oj",
      "https://www.legislation.gov.uk/ukpga/2018/12",
      "https://api.sejm.gov.pl/sejm/term10/prints"
    ];
    for (const url of foreign) {
      expect(eliMirrorUrl(url)).toBeNull();
      const calls: string[] = [];
      const get = withEliMirror(async (u) => (calls.push(u), reply(503, "text/html", F5)));
      expect((await get(url)).status).toBe(503);
      expect(calls).toEqual([url]);
    }
  });

  it("F5 page instead of JSON goes to the mirror, which stays first for 10 minutes", async () => {
    let t = 1_000_000;
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return url.startsWith("https://api.sejm.gov.pl") ? reply(200, "text/html", F5) : reply(200, "application/json", '{"ELI":"DU/1964/93"}');
    };
    const get = withEliMirror(fetcher, () => t);
    expect(await (await get(`${KC}/references`)).json()).toEqual({ ELI: "DU/1964/93" });
    expect(calls).toEqual([`${KC}/references`, `${ELI_MIRROR}/acts/DU/1964/93/references`]);
    calls.length = 0;
    await get(KC);
    expect(calls).toEqual([`${ELI_MIRROR}/acts/DU/1964/93`]);
    t += 601_000;
    calls.length = 0;
    await get(KC);
    expect(calls[0]).toBe(KC);
  });

  it("act HTML from the primary host is kept; only a rejection page in text.html switches", async () => {
    const calls: string[] = [];
    const ok = withEliMirror(async (url) => (calls.push(url), reply(200, "text/html", "<html><body>Art. 1.</body></html>")));
    expect(await (await ok(`${KC}/text.html`)).text()).toContain("Art. 1.");
    expect(calls).toHaveLength(1);
    const blocked = withEliMirror(async (url) => (url.startsWith("https://api.sejm") ? reply(200, "text/html", F5) : reply(200, "text/html", "<html>Art. 2.</html>")));
    expect(await (await blocked(`${KC}/text.html`)).text()).toContain("Art. 2.");
  });

  it("a 404 of both hosts and a bare 403/503 are answers for the caller, not a firewall page; both hosts rejecting returns the last reply", async () => {
    const calls: string[] = [];
    const missing = withEliMirror(async (url) => (calls.push(url), reply(404, "application/json", "{}")));
    expect((await missing(KC)).status).toBe(404);
    expect(calls).toHaveLength(2);
    const bare: string[] = [];
    const plain = withEliMirror(async (url) => (bare.push(url), new Response("", { status: 503 })));
    expect((await plain(KC)).status).toBe(503);
    expect(bare).toHaveLength(1);
    const down = withEliMirror(async () => reply(403, "text/html", F5));
    expect((await down(KC)).status).toBe(403);
  });

  it("an act is missing only when both hosts say so: one server of api.sejm lacks acts the others have (DU/1997/517)", async () => {
    const calls: string[] = [];
    const get = withEliMirror(async (url) => (calls.push(url), url.startsWith("https://api.sejm") ? reply(404, "text/plain", "Act not found") : reply(200, "application/json", '{"ELI":"DU/1997/517"}')));
    expect(await (await get(KC)).json()).toEqual({ ELI: "DU/1997/517" });
    // The primary host is asked first next time too: it is no refusal.
    await get(KC);
    expect(calls[2]).toBe(KC);
    const cut = withEliMirror(async (url) => {
      if (url.startsWith("https://api.sejm")) return reply(404, "text/plain", "Act not found");
      throw new Error("ECONNRESET");
    });
    expect((await cut(KC)).status).toBe(404);
    // Other 404s (a missing file, a search) are not asked twice.
    calls.length = 0;
    await get("https://api.sejm.gov.pl/eli/changes/acts");
    expect(calls).toHaveLength(1);
  });

  it("a hanging primary host gets its own short deadline, then the mirror answers within the caller's time", async () => {
    const calls: string[] = [];
    const hang = (url: string, init?: RequestInit) => {
      calls.push(url);
      if (!url.startsWith("https://api.sejm")) return Promise.resolve(reply(200, "application/json", '{"ok":true}'));
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    };
    const get = withEliMirror(hang, Date.now, 50);
    const response = await get(KC, { signal: AbortSignal.timeout(5_000) });
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toEqual([KC, `${ELI_MIRROR}/acts/DU/1964/93`]);
  });

  it("network error on the primary host tries the mirror", async () => {
    const get = withEliMirror(async (url) => {
      if (url.startsWith("https://api.sejm")) throw new Error("LAW_SOURCE_VERIFICATION_REQUIRED:api.sejm.gov.pl");
      return reply(200, "application/pdf", "%PDF-1.7");
    });
    expect(await (await get(`${KC}/text.pdf`)).text()).toBe("%PDF-1.7");
  });
});
