import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { seedCoreLawCopy } from "../src/core-law-index.js";

const act = (eli: string, extra: Record<string, unknown> = {}) => ({
  title: `Akt ${eli}`,
  status: "obowiązujący",
  textSource: "html",
  articleCount: 3,
  fetchedAt: "2026-11-19T00:00:00.000Z",
  lastError: null,
  ...extra
});

function dir(name: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
}

function writeSeed(seed: string, acts: Record<string, ReturnType<typeof act>>, files: string[]): void {
  fs.writeFileSync(path.join(seed, "index.json"), JSON.stringify({ acts, blockedUntil: null }));
  for (const file of files) fs.writeFileSync(path.join(seed, file), JSON.stringify({ eli: file }));
}

describe("the ELI copy shipped with the installer", () => {
  it("starts an empty copy with every act that has its text, the newer t.j. file included", () => {
    const seed = dir("seed");
    const user = path.join(dir("user"), "core-law");
    writeSeed(
      seed,
      {
        "DU/2024/1564": act("DU/2024/1564"),
        "DU/2020/100": act("DU/2020/100", { currentEli: "DU/2026/468" }),
        "DU/1990/5": act("DU/1990/5", { fetchedAt: null, textSource: null, articleCount: 0 })
      },
      ["DU_2024_1564.json", "DU_2026_468.json", "DU_2026_1290.json"]
    );
    const { added } = seedCoreLawCopy(user, seed);
    expect(added.sort()).toEqual(["DU/2020/100", "DU/2024/1564"]);
    expect(fs.existsSync(path.join(user, "DU_2026_468.json"))).toBe(true);
    // An amending act's record (read for changes after the t.j.) comes along.
    expect(fs.existsSync(path.join(user, "DU_2026_1290.json"))).toBe(true);
    const state = JSON.parse(fs.readFileSync(path.join(user, "index.json"), "utf8"));
    expect(Object.keys(state.acts).sort()).toEqual(["DU/2020/100", "DU/2024/1564"]);
  });

  it("keeps what the user's copy already holds (it may be newer) and the user's settings", () => {
    const seed = dir("seed");
    const user = dir("user");
    writeSeed(seed, { "DU/2024/1564": act("DU/2024/1564", { fetchedAt: "2026-11-01T00:00:00.000Z" }), "DU/2023/1": act("DU/2023/1") }, ["DU_2024_1564.json", "DU_2023_1.json"]);
    fs.writeFileSync(path.join(user, "DU_2024_1564.json"), JSON.stringify({ eli: "user's newer" }));
    fs.writeFileSync(
      path.join(user, "index.json"),
      JSON.stringify({ acts: { "DU/2024/1564": act("DU/2024/1564", { fetchedAt: "2026-11-18T00:00:00.000Z" }) }, blockedUntil: null, autoApply: false })
    );
    const { added } = seedCoreLawCopy(user, seed);
    expect(added).toEqual(["DU/2023/1"]);
    expect(JSON.parse(fs.readFileSync(path.join(user, "DU_2024_1564.json"), "utf8")).eli).toBe("user's newer");
    const state = JSON.parse(fs.readFileSync(path.join(user, "index.json"), "utf8"));
    expect(state.autoApply).toBe(false);
    expect(state.acts["DU/2024/1564"].fetchedAt).toBe("2026-11-18T00:00:00.000Z");
  });

  it("gives a copy that holds only a scan's title page the text read by OCR, and one read with fewer articles the fuller text", () => {
    const seed = dir("seed");
    const user = dir("user");
    const scan = { textSource: "ocr", articleCount: 79 };
    writeSeed(seed, { "DU/1982/98": act("DU/1982/98", scan), "DU/1980/48": act("DU/1980/48", { textSource: "ocr", articleCount: 17 }), "DU/2011/382": act("DU/2011/382", { textSource: "ocr", articleCount: 12 }), "DU/2020/7": act("DU/2020/7") }, ["DU_1982_98.json", "DU_1980_48.json", "DU_2011_382.json", "DU_2020_7.json"]);
    for (const name of ["DU_1982_98.json", "DU_1980_48.json", "DU_2011_382.json", "DU_2020_7.json"]) fs.writeFileSync(path.join(user, name), JSON.stringify({ eli: "own" }));
    fs.writeFileSync(path.join(user, "index.json"), JSON.stringify({ blockedUntil: null, acts: {
      "DU/1982/98": act("DU/1982/98", { textSource: "pdf", articleCount: 0, lastError: "OCR skanu ELI nie powiódł się (strona 43)" }),
      "DU/1980/48": act("DU/1980/48", { textSource: "ocr", articleCount: 17 }),
      "DU/2011/382": act("DU/2011/382", { textSource: "ocr", articleCount: 10 }),
      "DU/2020/7": act("DU/2020/7", { articleCount: 0 })
    } }));
    expect(seedCoreLawCopy(user, seed).added).toEqual(["DU/1982/98", "DU/2011/382"]);
    const held = (name: string) => JSON.parse(fs.readFileSync(path.join(user, name), "utf8")).eli;
    expect([held("DU_1982_98.json"), held("DU_1980_48.json"), held("DU_2020_7.json")]).toEqual(["DU_1982_98.json", "own", "own"]);
    expect(JSON.parse(fs.readFileSync(path.join(user, "index.json"), "utf8")).acts["DU/1982/98"]).toMatchObject({ articleCount: 79, lastError: null });
  });

  it("does nothing without a seed", () => {
    expect(seedCoreLawCopy(dir("user"), dir("empty")).added).toEqual([]);
  });
});
