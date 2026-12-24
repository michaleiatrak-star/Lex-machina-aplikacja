import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { glossaryOf, glossaryQuery, glossedQuestion, infinitives, questionGlossary, questionPhrases, refreshGlossary } from "../src/national-rag/glossary.js";
import { statuteWords } from "../src/national-rag/own-language.js";
import { RWANDA_SOURCE } from "../src/national-rag/rwanda.js";
import { NationalLawStore, type NationalRow, type NationalSource, type NationalUnit } from "../src/national-rag/store.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

// 240 articles in two languages: every fourth on probation, every fourth on theft, the others on neither.
const RW = ["igeragezwa ry'umukozi", "icyaha cy'ubujura", "ubutaka bwa leta", "imisoro y'ubucuruzi"];
const EN = ["the probation of an employee", "the offence of theft", "the land of the state", "the taxes of a business"];
const unit = (i: number, text: string): NationalUnit => ({ unit: String(i + 1), heading: `Article ${i + 1}`, text: `Article ${i + 1}\n${text} ${"x".repeat(2)} number${i} filler filler filler.` });
const units = (words: string[]) => Array.from({ length: 240 }, (_, i) => unit(i, words[i % 4]!));

async function law() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-glossary-"));
  roots.push(directory);
  const row: NationalRow = { ref: "1", file: "1", section: "act", name: "LAW N° 1/2020 OF 01/01/2020 ON TESTS", date: "2020-01-01", category: "", type: "Ordinary Law", caseNo: "", court: "", stage: "", kind: "", languages: "en,rw", keywords: "", number: "1/2020|2020-01-01", url: "https://www.amategeko.gov.rw/view/doc/1/1" };
  const source: NationalSource = { ...RWANDA_SOURCE, catalogue: async () => [row], text: async () => ({ sha256: "x", units: new Map([["en", units(EN)], ["rw", units(RW)]]), links: [] }) };
  const store = new NationalLawStore(source, directory, (() => Promise.reject(new Error("no network"))) as never, 1);
  await store.refreshCatalogue(true);
  return store;
}

describe("a dictionary of Kinyarwanda made from the acts", () => {
  it("a word means what stands in the same articles; a rare word and words standing everywhere are left out", async () => {
    const pairs = [...Array.from({ length: 8 }, () => ({ own: "igeragezwa filler", english: "the probation filler" })), ...Array.from({ length: 30 }, () => ({ own: "ubutaka filler", english: "the land filler" })), { own: "rimwe", english: "once" }];
    const found = await glossaryOf(pairs);
    expect(found.get("igeragezwa")![0]).toBe("probation");
    expect(found.get("ubutaka")![0]).toBe("land");
    expect(found.has("rimwe")).toBe(false);
    expect([...found.values()].flat()).not.toContain("the");
  });

  it("a rare form of a verb means what its infinitive means; a common word keeps its own meaning", async () => {
    expect(infinitives("rukuraho")).toContain("gukuraho");
    expect(infinitives("iki")).toEqual([]);
    expect(infinitives("yemera")).toContain("kwemera");
    const times = (count: number, own: string, english: string) => Array.from({ length: count }, () => ({ own, english }));
    const found = await glossaryOf([...times(30, "gukuraho", "remove"), ...times(4, "rukuraho", "seeker"), ...times(30, "rushobora", "court"), ...times(5, "gushobora", "reservation")]);
    expect(found.get("rukuraho")).toEqual(["remove"]);
    expect(found.get("rushobora")).toEqual(["court"]);
  });

  it("neighbouring words, also over a connecting particle", () => {
    expect(questionPhrases("Umukozi agira iminsi y’ikiruhuko cy’umwaka?")).toEqual(["umukozi agira", "agira iminsi", "iminsi y ikiruhuko", "ikiruhuko cy umwaka"]);
    expect(questionPhrases("Iki?")).toEqual([]);
  });

  it("is built once from the texts held here and answers for the question's words", async () => {
    const store = await law();
    expect(await refreshGlossary(store)).toBe(false); // no texts yet
    expect(questionGlossary(store, "Igeragezwa rimara igihe kingana iki?", "rw")).toEqual([]);
    await store.ensureText(1);
    expect(await refreshGlossary(store)).toBe(true);
    expect(await refreshGlossary(store)).toBe(false);
    const lines = questionGlossary(store, "Igeragezwa ry’umukozi rimara igihe kingana iki?", "rw");
    expect(lines.find((line) => line.startsWith("igeragezwa = "))).toMatch(/probation/u);
    expect(lines).toContain("kingana = how long / how much");
    // Two words together come first: they say more than each alone.
    expect(lines[0]).toMatch(/^igeragezwa ry umukozi = probation employee/u);
    expect(questionGlossary(store, "How long is the probation?", "en")).toEqual([]);
    expect(questionGlossary(store, "Ile trwa okres próbny?", null)).toEqual([]);
  });

  it("the translation is asked for with the dictionary; without an answer the first meanings are searched", async () => {
    const asked: Array<{ system: string; user: string }> = [];
    const gateway = (text: string | null) => ({ stream: async (_: string, request: { systemPrompt: string; messages: Array<{ content: string }> }) => {
      asked.push({ system: request.systemPrompt, user: request.messages[0]!.content });
      if (text === null) throw new Error("no model");
      return { fullText: text };
    } });
    const target = { provider: "openai", model: "local/x" } as const;
    const glossary = ["igeragezwa = probation / trials", "kingana = how long / how much"];
    expect(await statuteWords(gateway("Line 1: How long is probation?\nLine 2: probation period") as never, target, "Igeragezwa kingana iki?", { language: "en" }, 1_000, glossary)).toMatchObject({ question: "How long is probation?" });
    expect(asked[0]!.system).toMatch(/The glossary has the words/u);
    expect(asked[0]!.user).toContain("igeragezwa = probation / trials");
    expect(await statuteWords(gateway(null) as never, target, "Igeragezwa kingana iki?", { language: "en" }, 1_000, glossary)).toBeNull();
    expect(glossaryQuery(glossary)).toEqual({ question: "probation how long", terms: "" });
    expect(glossaryQuery([])).toBeNull();
    const given = glossedQuestion("Igeragezwa kingana iki?", glossary);
    for (const part of ["Igeragezwa kingana iki?", "igeragezwa = probation / trials", "Answer the question in English"]) expect(given).toContain(part);
    expect(given).not.toMatch(/translation, which/u);
  });
});
