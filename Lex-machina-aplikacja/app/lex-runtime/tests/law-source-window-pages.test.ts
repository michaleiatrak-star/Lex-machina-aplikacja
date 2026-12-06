import { describe, expect, it } from "vitest";
import { requestWindowPage, resolveWindowPage, windowPageFetcher, windowPageRequests, windowPresent } from "../src/eli/law-source-window-pages.js";

describe("pages read by the open window of a source (user 2026-12-02: RPO, RF at 0)", () => {
  it("the request waits for the window's answer and comes back as the page", async () => {
    const pending = requestWindowPage("bip.brpo.gov.pl", "https://bip.brpo.gov.pl/a");
    const [request] = windowPageRequests("bip.brpo.gov.pl");
    expect(request).toMatchObject({ host: "bip.brpo.gov.pl", url: "https://bip.brpo.gov.pl/a" });
    expect(resolveWindowPage(request!.id, { status: 200, contentType: "text/html", body: new TextEncoder().encode("<p>wystąpienie</p>") })).toBe(true);
    const page = await pending;
    expect(new TextDecoder().decode(page.body)).toBe("<p>wystąpienie</p>");
    expect(resolveWindowPage(request!.id, { error: "x" })).toBe(false);
  });

  it("the fetcher goes through the window only for its host while the window polls", async () => {
    const fallback = async () => new Response("serwer");
    const fetcher = windowPageFetcher("rf.gov.pl", fallback, () => true);
    expect(await (await fetcher("https://example.org/x", {})).text()).toBe("serwer");
    const answer = fetcher("https://rf.gov.pl/stanowisko.pdf", {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [request] = windowPageRequests("rf.gov.pl");
    resolveWindowPage(request!.id, { status: 200, contentType: "application/pdf", body: new Uint8Array([0x25, 0x50, 0x44, 0x46]) });
    const response = await answer;
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await response.arrayBuffer())[0]).toBe(0x25);
    const closed = windowPageFetcher("rf.gov.pl", fallback, () => false);
    expect(await (await closed("https://rf.gov.pl/x", {})).text()).toBe("serwer");
  });

  it("the window counts as open for a while after its last poll", () => {
    windowPageRequests("bip.brpo.gov.pl", 1_000);
    expect(windowPresent("bip.brpo.gov.pl", 5_000)).toBe(true);
    expect(windowPresent("bip.brpo.gov.pl", 60_000)).toBe(false);
  });
});
