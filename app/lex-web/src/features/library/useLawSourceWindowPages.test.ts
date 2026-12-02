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
});
