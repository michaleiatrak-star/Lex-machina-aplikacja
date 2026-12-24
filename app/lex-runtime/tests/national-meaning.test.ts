import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Embedder } from "../src/case-law-semantic.js";
import { NationalMeaning, passageOf, subjectOf } from "../src/national-rag/meaning.js";
import { RWANDA_SOURCE } from "../src/national-rag/rwanda.js";
import { NationalLawStore, type NationalRow, type NationalSource, type NationalUnit } from "../src/national-rag/store.js";
import { NationalRagToolRuntime } from "../src/national-rag/tool-runtime.js";

const row = (ref: string, name: string, number: string): NationalRow => ({ ref, file: "1", section: "act", name, date: "2018-09-06", category: "", type: "Ordinary Law", caseNo: "", court: "", stage: "", kind: "", languages: "en", keywords: "", number, url: `https://www.amategeko.gov.rw/view/doc/${ref}/1` });
const body = (heading: string, text: string): NationalUnit => ({ unit: /\d+/u.exec(heading)![0], heading, text: `${heading}\n${text} This provision is long enough.` });
const TEXTS: Record<string, NationalUnit[]> = {
  "1": [body("Article 25: Compensation notice", "Termination without notice is compensated."), body("Article 56: Leave for childbirth", "A woman who gives birth rests twelve weeks.")],
  "2": [body("Article 2: Leave for childbirth", "Article 56 is amended: a woman who gives birth rests fourteen weeks.")]
};
/** Meaning by two topics: birth and termination. */
class Topics implements Embedder {
  closed = 0;
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const vector = new Float32Array(384);
      vector[0] = /birth|maternity|baby/iu.test(text) ? 1 : 0.1;
      vector[1] = /terminat|dismiss/iu.test(text) ? 1 : 0.1;
      const size = Math.hypot(...vector);
      return vector.map((value) => value / size);
    });
  }
  close(): void { this.closed += 1; }
}
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

async function law() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-meaning-"));
  roots.push(directory);
  let texts = TEXTS;
  const rows = [row("1", "LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", "66/2018|2018-08-30"), row("2", "LAW N° 027/2023 OF 18/05/2023 AMENDING THE LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", "27/2023|2023-05-18")];
  const source: NationalSource = { ...RWANDA_SOURCE, catalogue: async () => rows, text: async (doc) => ({ sha256: "x", units: new Map([["en", texts[doc.ref] ?? []]]), links: [] }) };
  const store = new NationalLawStore(source, directory, (() => Promise.reject(new Error("no network"))) as never, 1);
  await store.refreshCatalogue(true);
  for (const id of [1, 2]) await store.ensureText(id);
  const embedder = new Topics();
  store.meaning = new NationalMeaning(store, embedder, async () => true);
  return { store, embedder, reread: async () => { texts = { ...TEXTS, "1": [TEXTS["1"]![0]!] }; rows[0] = { ...rows[0]!, file: "2" }; await store.refreshCatalogue(true); await store.ensureText(1); } };
}

describe("a country's articles by meaning", () => {
  it("the passage: heading, subject of the act, wording", () => {
    expect(subjectOf("LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA")).toBe("regulating labour in rwanda");
    expect(passageOf({ id: 1, name: "LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", ...{ heading: "Article 25: Notice", body: "Article 25: Notice\nWithout notice." } })).toBe("Article 25: Notice. regulating labour in rwanda. \nWithout notice.");
  });

  it("finds an article that shares no word with the question; the changed act before the one changing it", async () => {
    const { store } = await law();
    expect(await store.meaning!.nearest("maternity")).toEqual([]); // no vectors yet: the search by words answers alone
    expect(await store.meaning!.indexNext()).toBe(3);
    expect(await store.meaning!.indexNext()).toBe(0);
    expect(store.nearest("maternity", "en", 10)).toEqual([]);
    expect((await store.meaning!.nearest("maternity")).slice(0, 2)).toEqual([{ ref: "1", unit: "56" }, { ref: "2", unit: "2" }]);
    const prompt = await new NationalRagToolRuntime(store, true, undefined, () => []).provisionsPrompt("Ile trwa urlop macierzyński?", { articles: 1, chars: 6_000, article: 2_000 }, { question: "How long is maternity?", terms: "maternity" });
    expect(prompt).toContain("rests twelve weeks");
    store.close();
  });

  it("an act read again loses its old vectors; a failing model leaves the search by words", async () => {
    const { store, embedder, reread } = await law();
    await store.meaning!.indexNext();
    await reread();
    expect(store.vectorCounts()).toEqual({ units: 2, vectors: 1 });
    await store.meaning!.indexNext();
    expect(store.vectorCounts()).toEqual({ units: 2, vectors: 2 });
    embedder.embed = () => Promise.reject(new Error("SEMANTIC_WORKER_EXITED"));
    expect(await store.meaning!.nearest("birth")).toEqual([]);
    store.close();
    expect(embedder.closed).toBeGreaterThan(0);
  });
});
