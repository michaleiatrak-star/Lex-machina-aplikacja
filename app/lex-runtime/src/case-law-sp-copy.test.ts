import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { runAdapter, spPortalAdapter, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const now = () => new Date("2026-12-29T12:00:00Z");
const row = (id: string, signature: string) => `<div class="single_result"><h4><a href="/details/$N/${id}">${signature}</a></h4><p>Wyrok</p><p>Sąd Okręgowy w Lublinie</p><p>Data orzeczenia: 2026-12-01</p><p>Data publikacji: 2026-12-20</p></div>`;
const list = `<i class="big_number">2</i>${row("new-1", "I C 1/26")}${row("copied-1", "I C 2/12")}`;

describe("Portal Orzeczeń after its open copy (user 2026-12-29: the walk stood at the picture code)", () => {
  it("reads the new publications only, not the copied rulings one by one", async () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-sp-copy-")));
    db.upsert({ source: "SP", sourceId: "copied-1", court: "Sąd Okręgowy w Lublinie", courtType: "COMMON", division: null, signatures: ["I C 2/12"], date: "2012-03-01", kind: "Wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://orzeczenia.ms.gov.pl/details/$N/copied-1", modified: null, origin: "hf:x@1" }, "Tekst kopii orzeczenia sądu okręgowego. ".repeat(20), []);
    db.saveState("SP:COPY", { revision: "x", files: ["a"], file: 1, row: 0, stored: 1, done: true });
    db.saveState("SP", { phase: "FULL", day: "2003-05-06", page: 1, since: null, v: 2 });
    const asked: string[] = [];
    const fetcher: SyncFetch = async (url) => {
      asked.push(url);
      return new Response(url.includes("/content/") ? `<div class="single_result">${"Wyrok w imieniu Rzeczypospolitej Polskiej. ".repeat(30)}</div>Deklaracja dostępności` : list);
    };
    const run = await runAdapter(spPortalAdapter, db, fetcher, 40, 0, now);
    expect(run.error).toBeUndefined();
    expect(asked.filter((url) => url.includes("/content/")).map((url) => url.split("/").pop())).toEqual(["new-1"]);
    expect(asked.some((url) => url.includes("2003-05-06"))).toBe(false);
    expect(db.has("SP", "new-1")).toBe(true);
    expect(db.state<{ phase: string }>("SP")).toMatchObject({ phase: "INCREMENTAL" });
  });
});
