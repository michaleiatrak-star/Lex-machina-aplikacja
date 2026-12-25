import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { SemanticIndex } from "../src/case-law-semantic.js";
import { runAdapter, type SyncAdapter } from "../src/case-law-sync.js";
import { documentWork } from "../src/document-work.js";
import { isUserTask, userWork, UserWork } from "../src/user-work.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const directory = () => mkdtempSync(path.join(os.tmpdir(), "lex-user-work-"));
const ends: Array<() => void> = [];
const begin = () => {
  const end = userWork.begin();
  ends.push(end);
  return end;
};
afterEach(() => ends.splice(0).forEach((end) => end()));

/** Three documents, one request each. */
const adapter = (asked: number[]): SyncAdapter => ({
  source: "SN",
  label: "SN",
  progress: () => "",
  run: async (ctx: { get(url: string): Promise<unknown> }) => {
    for (let item = 0; item < 3; item += 1) {
      await ctx.get(`https://example.org/${item}`);
      asked.push(item);
    }
  }
}) as unknown as SyncAdapter;

describe("praca w tle ustępuje zadaniom kancelarii (użytkownik 2026-12-25)", () => {
  it("pobieranie orzeczeń staje na czas zadania i kończy się po nim, bez błędu przerwanego połączenia", async () => {
    const asked: number[] = [];
    const first = begin(), second = begin();
    // 50 ms without an answer is a stall here: the time of the office's task is not.
    const run = runAdapter(adapter(asked), new CaseLawDatabase(directory()), (async () => new Response("")) as never, 10, 0, () => new Date(), null, null, 50);
    await wait(200);
    expect(asked).toEqual([]);
    first();
    await wait(50);
    expect(asked).toEqual([]);
    second();
    expect((await run).error).toBeUndefined();
    expect(asked).toEqual([0, 1, 2]);
  });

  it("to, czego potrzebuje samo zadanie, nie czeka na jego koniec", async () => {
    begin();
    await Promise.race([userWork.idle(), wait(500).then(() => Promise.reject(new Error("zadanie czeka na siebie")))]);
  });

  it("indeksowanie kończy porcję i wznawia ją od tego samego orzeczenia", async () => {
    const index = new SemanticIndex(directory(), { embed: async (texts) => texts.map(() => new Float32Array(384)), close() {} });
    let end: (() => void) | null = null;
    const source = {
      *passages(after = "") {
        for (const id of ["SN:1", "SN:2", "SN:3", "SN:4"].filter((item) => item > after)) {
          if (id === "SN:3" && !end) end = begin();
          yield { id, passage: "tekst" };
        }
      }
    };
    expect(await index.indexNext(source, 100)).toBe(2);
    end!();
    expect(await index.indexNext(source, 100)).toBe(2);
    expect(index.count()).toBe(4);
    index.close();
  });

  it("anonimizacja i zatwierdzanie dokumentu też wstrzymują pracę w tle, także między stronami skanu", async () => {
    let seen = false, file = false;
    await documentWork.foreground(async () => {
      seen = userWork.paused();
      file = existsSync(userWork.pauseFile);
    });
    expect([seen, file, userWork.paused(), existsSync(userWork.pauseFile)]).toEqual([true, true, false, false]);
  });

  it("zadania następujące po sobie bez przerwy nie wstrzymują bazy na zawsze", async () => {
    const work = new UserWork(60);
    const end = work.begin();
    let done = false;
    const background = work.background(() => work.idle()).then(() => (done = true));
    await wait(20);
    expect(done).toBe(false);
    await background;
    expect(work.paused()).toBe(false);
    end();
    const again = work.begin();
    expect(work.paused()).toBe(true);
    again();
  });

  it("rozpoznaje zadania kancelarii, a nie podgląd i ustawienia", () => {
    for (const item of ["/api/sessions/execute", "/api/auth/login", "/api/documents/ingest", "/api/documents/d1/detect", "/api/documents/d1/finalize", "/api/cases/c1/files/f1/process", "/api/cases/c1/documents/d1/anonymized/text", "/api/deanonymization/finalize"]) expect(isUserTask("POST", item), item).toBe(true);
    for (const item of ["/api/cases", "/api/settings", "/api/case-law/build"]) expect(isUserTask("POST", item), item).toBe(false);
    expect(isUserTask("GET", "/api/sessions/execute")).toBe(false);
  });
});
