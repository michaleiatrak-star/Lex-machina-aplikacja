import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, hasCaseLawDatabase, setSharedCaseLawDatabase, sharedCaseLawDatabase } from "../src/case-law-db.js";
import { CoreLawIndex } from "../src/core-law-index.js";
import { configureJurisdiction, holdJurisdiction, lawBaseClosed } from "../src/jurisdiction.js";
import { LegalFederationToolRuntime } from "../src/legal-federation-tool-runtime.js";
import { closeNationalLaw, nationalLawStore } from "../src/national-rag/index.js";

// User 2026-12-25: "nakładać mechaniczną blokadę na pozostałe jurysdykcje i na pozostałe bazy RAG".
let dir: string;
const choose = (pack: string, country: string) => fs.writeFileSync(path.join(dir, "jurisdiction.json"), JSON.stringify({ pack, country }));
const request = <T>(work: () => Promise<T> | T) => new AsyncLocalStorage<null>().run(null, async () => { await Promise.resolve(); holdJurisdiction(); return work(); });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-lock-"));
  process.env.LEX_NATIONAL_LAW_DIR = path.join(dir, "law");
  configureJurisdiction(dir);
});
afterEach(() => {
  setSharedCaseLawDatabase(null);
  closeNationalLaw();
  delete process.env.LEX_NATIONAL_LAW_DIR;
  configureJurisdiction(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the law bases of the other countries are closed for the whole request", () => {
  it("Poland: its rulings open, Rwanda's base closed even when named; Rwanda and Germany: the reverse", async () => {
    const rulings = new CaseLawDatabase(path.join(dir, "rulings"));
    setSharedCaseLawDatabase(rulings);
    const seen = async (pack: string, country: string) => {
      choose(pack, country);
      return request(() => ({ rulings: sharedCaseLawDatabase() === rulings, files: hasCaseLawDatabase(path.join(dir, "rulings")), rwanda: nationalLawStore("RW") !== null }));
    };
    expect(await seen("prawo-polskie-v2", "PL")).toEqual({ rulings: true, files: true, rwanda: false });
    expect(await seen("prawo-rwandyjskie", "RW")).toEqual({ rulings: false, files: false, rwanda: true });
    expect(await seen("", "DE")).toEqual({ rulings: false, files: false, rwanda: false });
    // Downloads and the page of the bases in Settings work outside a request.
    expect([lawBaseClosed("PL"), sharedCaseLawDatabase() === rulings, nationalLawStore("RW") !== null]).toEqual([false, true, true]);
    rulings.close();
  });

  it("the copy of the Polish acts answers nothing under another law", async () => {
    fs.mkdirSync(path.join(dir, "acts"));
    const index = new CoreLawIndex(path.join(dir, "acts"));
    index.addUserAct({ eli: "DU/1964/93", title: "Kodeks cywilny" } as never, false as never);
    choose("prawo-polskie-v2", "PL");
    expect(await request(() => index.summaries().length)).toBe(1);
    choose("prawo-rwandyjskie", "RW");
    expect(await request(() => [index.summaries().length, index.resolve("KC"), index.record("DU/1964/93"), index.search("umowa")])).toEqual([0, null, null, []]);
  });

  it("a Polish register called by name is refused, not only missing from the list", async () => {
    choose("prawo-rwandyjskie", "RW");
    const runtime = new LegalFederationToolRuntime();
    const own = new Set(runtime.foreignSchemas().map((schema) => schema.function.name));
    const polish = runtime.schemas().map((schema) => schema.function.name).filter((name) => !own.has(name));
    expect(polish.length).toBeGreaterThan(3);
    const refused = await request(() => runtime.runTools(polish.map((name, id) => ({ id: String(id), name, input: { source: "sn", query: "umowa" } }))));
    expect(refused.every((result) => result.content.includes("OTHER_JURISDICTION"))).toBe(true);
    // The tools of every country (the web, national legislation) stay open.
    const [open] = await request(() => runtime.runTools([{ id: "1", name: "assess_legal_source", input: { url: "https://amategeko.gov.rw/" } }]));
    expect(open!.content).not.toContain("OTHER_JURISDICTION");
  });
});
