import { describe, expect, it, vi } from "vitest";

const sent: Array<{ id: number; page: { status?: number; error?: string } }> = [];
vi.mock("./SnVerification.js", () => ({ desktopInvoke: () => null }));
vi.mock("../../api.js", () => ({
  getWindowPageRequests: vi.fn(async () => ({ requests: [{ id: 1, host: "bip.brpo.gov.pl", url: "https://bip.brpo.gov.pl/a" }] })),
  sendWindowPage: vi.fn(async (id: number, page: { status?: number; error?: string }) => void sent.push({ id, page }))
}));

describe("strony z okna źródła", () => {
  it("okno przeniesione na folder NIL wraca do BIP RPO i strona jest pobrana", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    let site = "naczelnaizbalekarska.sharepoint.com";
    const opened: string[] = [];
    const invoke = async (command: string, args?: Record<string, unknown>) => {
      if (command === "law_source_verification_open") {
        site = new URL(String(args?.url)).host;
        opened.push(site);
      }
      if (command === "law_source_window_fetch") {
        if (new URL(String(args?.url)).host !== site) throw "LAW_SOURCE_URL_INVALID";
        return { status: 200, contentType: "text/html", body: btoa("<html>RPO</html>"), error: "" };
      }
      return undefined;
    };
    // The hook believes the window is on BIP RPO; the NIL button moved it to SharePoint.
    await serveWindowPages(invoke, { openHost: "bip.brpo.gov.pl" }, async () => undefined);
    expect(opened).toEqual(["bip.brpo.gov.pl"]);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 200 }) }]);
  });

  it("BIP RPO ładuje się dłużej niż pierwsze czekanie: okno nie jest otwierane ponownie, strona pobrana po załadowaniu", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    let site = "naczelnaizbalekarska.sharepoint.com";
    let loading = 0;
    const opened: string[] = [];
    const invoke = async (command: string, args?: Record<string, unknown>) => {
      if (command === "law_source_verification_open") {
        opened.push(new URL(String(args?.url)).host);
        site = "";
        loading = 3; // the check page holds the window for three more waits
      }
      if (command === "law_source_window_fetch") {
        if (loading > 0 && --loading === 0) site = "bip.brpo.gov.pl";
        if (new URL(String(args?.url)).host !== site) throw "LAW_SOURCE_URL_INVALID";
        return { status: 200, contentType: "text/html", body: btoa("<html>RPO</html>"), error: "" };
      }
      return undefined;
    };
    await serveWindowPages(invoke, { openHost: "bip.brpo.gov.pl" }, async () => undefined);
    expect(opened).toEqual(["bip.brpo.gov.pl"]);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 200 }) }]);
  });

  it("strona PDF z podglądu NIL: najpierw link gościnny, potem podgląd dokumentu, potem zrzut strony", async () => {
    const api = await import("../../api.js");
    vi.mocked(api.getWindowPageRequests).mockResolvedValueOnce({ requests: [{ id: 2, host: "naczelnaizbalekarska.sharepoint.com", url: "https://naczelnaizbalekarska.sharepoint.com/sites/POS/_layouts/15/embed.aspx?UniqueId=da88", capture: 3 }] });
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    const calls: string[] = [];
    const invoke = async (command: string, args?: Record<string, unknown>) => {
      calls.push(`${command} ${String(args?.url ?? args?.page ?? "")}`);
      if (command === "law_source_window_capture") return { status: 200, contentType: "image/png; pages=5; page=3", body: btoa("PNG"), error: "" };
      return undefined;
    };
    await serveWindowPages(invoke, { openHost: null }, async () => undefined);
    expect(calls).toEqual([
      expect.stringMatching(/^law_source_verification_open https:\/\/naczelnaizbalekarska\.sharepoint\.com\/:f:/u),
      "law_source_verification_open https://naczelnaizbalekarska.sharepoint.com/sites/POS/_layouts/15/embed.aspx?UniqueId=da88",
      "law_source_window_capture 3"
    ]);
    expect(sent.at(-1)).toEqual({ id: 2, page: expect.objectContaining({ status: 200, contentType: "image/png; pages=5; page=3" }) });
  });
  it("fetch() z okna dostaje stronę kontroli Imperva: okno samo przechodzi na stronę i oddaje jej treść, bez pokazywania okna", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    const calls: string[] = [];
    const invoke = async (command: string) => {
      calls.push(command);
      if (command === "law_source_window_fetch") return { status: 200, contentType: "text/html", body: btoa("<html><script src=\"/_Incapsula_Resource?x\"></script></html>"), error: "" };
      if (command === "law_source_window_read") return { status: 200, contentType: "text/html; charset=utf-8", body: btoa("<html><table><tr><a href=\"/x\">RPO</a></tr></table></html>"), error: "" };
      return undefined;
    };
    await serveWindowPages(invoke, { openHost: "bip.brpo.gov.pl" }, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "law_source_window_read"]);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 200 }) }]);
  });

  it("strona kontroli także po przejściu okna: okno się pokazuje, by użytkownik potwierdził", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    const calls: string[] = [];
    const check = { status: 403, contentType: "text/html", body: btoa("<html>Incapsula incident</html>"), error: "" };
    const invoke = async (command: string) => {
      calls.push(command);
      return command === "law_source_window_fetch" || command === "law_source_window_read" ? check : undefined;
    };
    await serveWindowPages(invoke, { openHost: "bip.brpo.gov.pl" }, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "law_source_window_read", "verification_window_show"]);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 403 }) }]);
  });
  it("okno pokazane, użytkownik przeszedł kontrolę, fetch() nadal odrzucany: okno samo czyta stronę i wraca w tło (user 2026-12-05)", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    const calls: string[] = [];
    const injected = "<script src=\"/_Incapsula_Resource?SWJIYLWA=1\"></script>";
    const check = { status: 403, contentType: "text/html", body: btoa("<html><iframe src=\"/_Incapsula_Resource?SWUDNSAI=31\"></iframe>Incapsula incident</html>"), error: "" };
    const list = { status: 200, contentType: "text/html", body: btoa(`<html>${injected}<table><tr><a href="/x">RPO</a></tr></table></html>`), error: "" };
    const invoke = async (command: string) => {
      calls.push(command);
      if (command === "law_source_window_fetch") return check;
      if (command === "law_source_window_current" || command === "law_source_window_read") return list;
      return undefined;
    };
    const state = { openHost: "bip.brpo.gov.pl", shown: true };
    await serveWindowPages(invoke, state, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "law_source_window_current", "verification_window_minimize", "law_source_window_read"]);
    expect(state.shown).toBe(false);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 200 }) }]);
  });
  it("okno pokazuje już stronę, o którą prosi pobieranie: jest brana bez ponownego wejścia (Imperva sprawdzałaby znowu, user 2026-12-07)", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    const calls: string[] = [];
    const check = { status: 403, contentType: "text/html", body: btoa("<html>Incapsula incident</html>"), error: "" };
    const list = { status: 200, contentType: "text/html", body: btoa("<html><table><tr><a href=\"/x\">RPO</a></tr></table></html>"), error: "", url: "https://bip.brpo.gov.pl/a#lista" };
    const invoke = async (command: string) => {
      calls.push(command);
      if (command === "law_source_window_fetch" || command === "law_source_window_read") return check;
      if (command === "law_source_window_current") return list;
      return undefined;
    };
    const state = { openHost: "bip.brpo.gov.pl", shown: true };
    await serveWindowPages(invoke, state, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "law_source_window_current", "verification_window_minimize"]);
    expect(state.shown).toBe(false);
    expect(sent).toEqual([{ id: 1, page: expect.objectContaining({ status: 200 }) }]);
  });
  it("bez próśb o strony przez 90 s okno ukryte w tle jest zamykane; okno czekające na użytkownika zostaje", async () => {
    const { serveWindowPages, IDLE_CLOSE_MS } = await import("./useLawSourceWindowPages.js");
    const api = await import("../../api.js");
    const none = vi.mocked(api.getWindowPageRequests);
    const calls: string[] = [];
    const invoke = async (command: string) => void calls.push(command);
    const shown = { openHost: "bip.brpo.gov.pl", shown: true, lastRequestAt: 0 };
    none.mockResolvedValueOnce({ requests: [] });
    await serveWindowPages(invoke, shown, async () => undefined, () => IDLE_CLOSE_MS * 2);
    expect(calls).toEqual([]);
    const hidden = { openHost: "bip.brpo.gov.pl", shown: false, lastRequestAt: 0 };
    none.mockResolvedValueOnce({ requests: [] });
    await serveWindowPages(invoke, hidden, async () => undefined, () => IDLE_CLOSE_MS - 1);
    expect(calls).toEqual([]);
    none.mockResolvedValueOnce({ requests: [] });
    await serveWindowPages(invoke, hidden, async () => undefined, () => IDLE_CLOSE_MS);
    expect(calls).toEqual(["law_source_verification_close"]);
    expect(hidden.openHost).toBeNull();
  });
  it("ten sam adres strony mimo kolejności parametrów i kotwicy", async () => {
    const { samePage } = await import("./useLawSourceWindowPages.js");
    expect(samePage("https://bip.brpo.gov.pl/s/index.php?b=2&a=1#x", "https://bip.brpo.gov.pl/s/index.php?a=1&amp;b=2")).toBe(true);
    expect(samePage("https://bip.brpo.gov.pl/s/index.php?a=1", "https://bip.brpo.gov.pl/s/index.php?a=2")).toBe(false);
  });
  it("strona z wstrzykniętym skryptem Imperva i odnośnikami to nie strona kontroli", async () => {
    const { isCheckHtml } = await import("./useLawSourceWindowPages.js");
    expect(isCheckHtml("<html><script src=\"/_Incapsula_Resource?SWJIYLWA=1\"></script><a href=\"/x\">RPO</a></html>")).toBe(false);
    expect(isCheckHtml("<html><script src=\"/_Incapsula_Resource?SWJIYLWA=1\"></script></html>")).toBe(true);
    expect(isCheckHtml("<html><title>lexum.com</title><script src=\"https://ct.captcha-delivery.com/c.js\"></script></html>")).toBe(true);
    expect(isCheckHtml("<html><a href=\"/\">x</a>Request unsuccessful. Incapsula incident ID: 1</html>")).toBe(true);
  });
  it("po potwierdzeniu w oknie kolejna strona przechodzi: okno wraca w tło; okna pokazanego użytkownikowi nie przenosi się na inną stronę", async () => {
    const { serveWindowPages } = await import("./useLawSourceWindowPages.js");
    sent.length = 0;
    const calls: string[] = [];
    let passed = false;
    const check = { status: 403, contentType: "text/html", body: btoa("<html>Incapsula incident</html>"), error: "" };
    const page = { status: 200, contentType: "text/html", body: btoa("<html><table><tr><a href=\"/x\">RPO</a></tr></table></html>"), error: "" };
    const invoke = async (command: string) => {
      calls.push(command);
      if (command === "law_source_window_fetch") return passed ? page : check;
      if (command === "law_source_window_read") return check;
      return undefined;
    };
    const state = { openHost: "bip.brpo.gov.pl", shown: false };
    await serveWindowPages(invoke, state, async () => undefined);
    expect(state.shown).toBe(true);
    calls.length = 0;
    // Still waiting for the user: no navigation away from the check, no second "show".
    await serveWindowPages(invoke, state, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "law_source_window_current"]);
    passed = true;
    calls.length = 0;
    await serveWindowPages(invoke, state, async () => undefined);
    expect(calls).toEqual(["law_source_window_fetch", "verification_window_minimize"]);
    expect(state.shown).toBe(false);
    expect(sent.at(-1)).toEqual({ id: 1, page: expect.objectContaining({ status: 200 }) });
  });
});
