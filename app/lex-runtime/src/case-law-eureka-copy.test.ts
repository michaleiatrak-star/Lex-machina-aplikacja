import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { eurekaAdapter, runAdapter, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
const now = () => new Date("2008-01-20T12:00:00Z");
const copied = (id: string, status: string, text: string | null) =>
  [{ source: "EUREKA" as const, sourceId: id, court: "EUREKA (Ministerstwo Finansów)", courtType: "TAX" as const, division: null, signatures: [`IBPB-${id}`], date: "2007-12-28", kind: "Interpretacja indywidualna", judges: [], keywords: [`status: ${status}`], legalBases: [], summary: null, url: `https://eureka.mf.gov.pl/informacje/podglad/${id}`, modified: null, origin: "hf:x@1" }, text, []] as const;
const hit = (id: string, status: string) => ({ ID_INFORMACJI: id, SYG: `IBPB-${id}`, DT_WYD: "2007-12-28", KATEGORIA_INFORMACJI: ["Interpretacja indywidualna"], STATUS_INFORMACJI: [status] });
const LONG = "Treść interpretacji indywidualnej w sprawie podatku. ".repeat(20);

function setup() {
  const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-eureka-copy-")));
  db.upsert(...(copied("1", "Aktualna", LONG) as unknown as Parameters<CaseLawDatabase["upsert"]>));
  db.upsert(...(copied("2", "Aktualna", LONG) as unknown as Parameters<CaseLawDatabase["upsert"]>));
  db.upsert(...(copied("3", "Aktualna", null) as unknown as Parameters<CaseLawDatabase["upsert"]>));
  db.saveState("EUREKA", { phase: "FULL", day: "2007-12-24", page: 0, since: null });
  return db;
}
const reply = (url: string) => new Response(JSON.stringify(url.includes("/wyszukiwarka/")
  ? { totalHits: 4, results: [hit("1", "Aktualna"), hit("2", "Nieaktualna"), hit("3", "Aktualna"), hit("4", "Aktualna")] }
  : { dokument: { fields: [{ key: "TRESC", value: `<p>${LONG}</p>` }] } }), { headers: { "content-type": "application/json" } });

describe("EUREKA after its open copy (user 2026-12-29: \"2007-12-24, strona 5\" for weeks)", () => {
  it("reads what the copy lacks, has without text or holds in another state; the rest stands", async () => {
    const db = setup();
    const asked: string[] = [];
    const fetcher: SyncFetch = async (url) => { if (!url.includes("/wyszukiwarka/")) asked.push(url.split("/").pop()!); return reply(url); };
    const run = await runAdapter(eurekaAdapter, db, fetcher, 40, 0, now);
    expect(run.error).toBeUndefined();
    expect(asked).toEqual(["2", "3", "4"]);
    expect(db.state<{ phase: string }>("EUREKA")).toMatchObject({ phase: "INCREMENTAL" });
  });

  it("asks again when the portal gives no answer, more than three times", async () => {
    const db = setup();
    let silent = 5;
    const fetcher: SyncFetch = async (url) => {
      if (silent-- > 0) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return reply(url);
    };
    const run = await runAdapter(eurekaAdapter, db, fetcher, 40, 0, now);
    expect(run.error).toBeUndefined();
    expect(db.state<{ phase: string }>("EUREKA")).toMatchObject({ phase: "INCREMENTAL" });
  });
});
