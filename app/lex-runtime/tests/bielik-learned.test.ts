import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { learnedContents, learnedFingerprints, learnedKeys, learnedSummary, recordLearned } from "../src/bielik-learned.js";
import { buildTrainingDataset } from "../src/bielik-training.js";
import { actHistory } from "../src/core-law-index.js";
import { stateOnDate } from "../src/core-law-tool-runtime.js";

// What a model already learned and "tylko nowe" (user 2026-12-11): a run learns only what is new on
// its base, an amended article or a new consolidated text pushes the old wording out, a repealed one
// is taught as repealed, and a rebuild starts the ledger again.
const BASE = "speakleash/Bielik-11B-v3.2-Instruct";
const record = (eli: string, articles: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  eli,
  title: "Ustawa o próbie",
  status: "obowiązujący",
  textSource: "html",
  fetchedAt: "2026-12-01T00:00:00Z",
  articleOrder: Object.keys(articles),
  articles,
  ...extra
});
const write = (dir: string, eli: string, articles: Record<string, string>, extra: Record<string, unknown> = {}) =>
  fs.writeFileSync(path.join(dir, `${eli.replaceAll("/", "_")}.json`), JSON.stringify(record(eli, articles, extra)));
const lines = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const answers = (dir: string) => lines(path.join(dir, "train.jsonl")).map((line) => (JSON.parse(line) as { messages: Array<{ content: string }> }).messages[2]!.content);

describe("learning only what is new", () => {
  it("counts what was learned, then learns the new, the amended and the repealed only", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-learned-"));
    const eli = path.join(root, "eli");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), JSON.stringify({ acts: { "DU/2020/1": {} } }));
    const one = "Art. 1. Ustawa określa zasady prowadzenia próby oraz obowiązki jej uczestników w każdym przypadku.";
    const two = "Art. 2. Uczestnik próby składa wniosek do organu właściwego ze względu na miejsce zamieszkania.";
    const three = "Art. 3. Organ rozpatruje wniosek bez zbędnej zwłoki, nie później niż w terminie miesiąca.";
    write(eli, "DU/2020/1", { "1": one, "2": two, "3": three });
    const run1 = path.join(root, "run1");
    const first = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(run1, "dataset"), validShare: 0 });
    expect(first).toMatchObject({ train: 3, fresh: 3, incremental: false });
    fs.mkdirSync(path.join(run1, "lora"));
    fs.writeFileSync(path.join(run1, "lora.complete"), "");
    expect(recordLearned(root, BASE, run1, path.join(run1, "lora"))).toMatchObject({ examples: 3, articles: 3, acts: 1, runs: 1, adapterDir: path.join(run1, "lora") });

    // A new consolidated text of the same act (index.json: currentEli), art. 2 amended, art. 3
    // repealed, a new art. 4, one amendment after the t.j.; the old t.j. file is still on disk.
    fs.writeFileSync(
      path.join(eli, "index.json"),
      JSON.stringify({ acts: { "DU/2020/1": { currentEli: "DU/2025/9", amendmentsAfter: [{ eli: "DU/2026/3", title: "Ustawa zmieniająca", promulgation: "2026-02-01" }] } } })
    );
    const amended = "Art. 2. Uczestnik próby składa wniosek elektronicznie do organu właściwego ze względu na siedzibę.";
    const four = "Art. 4. Ustawa wchodzi w życie po upływie czternastu dni od dnia ogłoszenia w dzienniku urzędowym.";
    write(eli, "DU/2025/9", { "1": one, "2": amended, "3": "Art. 3. (uchylony)", "4": four });
    const run2 = path.join(root, "run2");
    const second = await buildTrainingDataset({
      coreLawDir: eli,
      caseLawDir: path.join(root, "none"),
      outDir: path.join(run2, "dataset"),
      validShare: 0,
      learned: { fingerprints: learnedFingerprints(root, BASE), keys: learnedKeys(root, BASE), contents: learnedContents(root, BASE), replayShare: 0 }
    });
    // Art. 1: the same wording, its source now the new t.j.: once. Art. 2 and 3: the old wording pushed
    // out (3 copies each). Art. 4 and the amendments note: new. The old t.j. file is no text to learn.
    expect(second).toMatchObject({ incremental: true, fresh: 5, changed: 1, repealed: 1, resourced: 1, replayed: 0, train: 1 + 3 + 3 + 1 + 1 });
    const taught = answers(path.join(run2, "dataset"));
    expect(taught.filter((text) => text.startsWith(one))).toEqual([expect.stringContaining("Źródło: DU/2025/9 (ELI)")]);
    expect(taught.filter((text) => text.startsWith(amended))).toHaveLength(3);
    expect(taught.filter((text) => text.startsWith("Art. 3 został uchylony."))).toHaveLength(3);
    expect(taught.some((text) => text.startsWith(two))).toBe(false);
    expect(taught.some((text) => text.includes("Ustawa zmieniająca (DU/2026/3"))).toBe(true);
    fs.mkdirSync(path.join(run2, "lora"));
    fs.writeFileSync(path.join(run2, "lora.complete"), "");
    // The act is one act across its texts; an amended article is still one article.
    expect(recordLearned(root, BASE, run2, path.join(run2, "lora"))).toMatchObject({ examples: 8, articles: 4, acts: 1, runs: 2, adapterDir: path.join(run2, "lora") });

    // Nothing changed: nothing new to learn.
    const third = await buildTrainingDataset({
      coreLawDir: eli,
      caseLawDir: path.join(root, "none"),
      outDir: path.join(root, "run3", "dataset"),
      validShare: 0,
      learned: { fingerprints: learnedFingerprints(root, BASE), keys: learnedKeys(root, BASE), contents: learnedContents(root, BASE), replayShare: 0 }
    });
    expect(third).toMatchObject({ fresh: 0, train: 0 });

    // A rebuild (from the base weights, the whole set) starts the ledger again: old wordings gone.
    const run4 = path.join(root, "run4");
    await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(run4, "dataset"), validShare: 0 });
    fs.mkdirSync(path.join(run4, "lora"));
    fs.writeFileSync(path.join(run4, "lora.complete"), "");
    expect(recordLearned(root, BASE, run4, path.join(run4, "lora"), undefined, true)).toMatchObject({ examples: 4, articles: 3, acts: 1, runs: 3 });
    expect(learnedSummary(root, "mistralai/Mistral-Nemo-Instruct-2407")).toMatchObject({ examples: 0, adapterDir: null });
  });

  it("keeps a replay share of what was learned, the same examples each run", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-learned-"));
    const eli = path.join(root, "eli");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), "{}");
    const articles = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [String(index + 1), `Art. ${index + 1}. Przepis numer ${index + 1} określa obowiązek uczestnika próby w zakresie sprawozdawczości rocznej.`]));
    write(eli, "DU/2021/5", articles);
    const run1 = path.join(root, "run1");
    await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(run1, "dataset"), validShare: 0 });
    recordLearned(root, BASE, run1, path.join(run1, "lora"));
    const learned = { fingerprints: learnedFingerprints(root, BASE), keys: learnedKeys(root, BASE), contents: learnedContents(root, BASE), replayShare: 0.1 };
    const a = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(root, "a"), validShare: 0, learned });
    const b = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(root, "b"), validShare: 0, learned });
    expect(a.fresh).toBe(0);
    expect(a.replayed).toBeGreaterThan(5);
    expect(a.replayed).toBeLessThan(45);
    expect(a.sha256.train).toBe(b.sha256.train);
  });
});

describe("an act repealed in ELI by an act under another name", () => {
  it("is taught as repealed, its successor named, its learned articles as no longer in force", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-learned-"));
    const eli = path.join(root, "eli");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), JSON.stringify({ acts: { "DU/2010/7": {} } }));
    const text = "Art. 1. Ustawa o ochronie danych osobowych określa zasady przetwarzania danych przez administratora.";
    write(eli, "DU/2010/7", { "1": text });
    const run1 = path.join(root, "run1");
    await buildTrainingDataset({ coreLawDir: eli, caseLawDir: path.join(root, "none"), outDir: path.join(run1, "dataset"), validShare: 0 });
    recordLearned(root, BASE, run1, path.join(run1, "lora"));
    fs.writeFileSync(
      path.join(eli, "index.json"),
      JSON.stringify({ acts: { "DU/2010/7": { status: "uchylony", repealedBy: [{ eli: "DU/2018/1000", title: "Ustawa o ochronie danych osobowych z 2018 r.", date: "2018-05-25" }] } } })
    );
    const out = path.join(root, "run2", "dataset");
    const manifest = await buildTrainingDataset({
      coreLawDir: eli,
      caseLawDir: path.join(root, "none"),
      outDir: out,
      validShare: 0,
      learned: { fingerprints: learnedFingerprints(root, BASE), keys: learnedKeys(root, BASE), contents: learnedContents(root, BASE), replayShare: 0 }
    });
    const taught = answers(out);
    expect(manifest).toMatchObject({ repealed: 1, changed: 0 });
    expect(taught.filter((item) => item.startsWith("Akt Ustawa o próbie nie obowiązuje: uchylił go Ustawa o ochronie danych osobowych z 2018 r. (DU/2018/1000, z dniem 2018-05-25)."))).toHaveLength(4);
    expect(taught.some((item) => item.startsWith(text))).toBe(false);
  });

  it("reads the act's whole history from its ELI relations", () => {
    const history = actHistory(
      {
        "Akty zmieniające": [{ act: { ELI: "DU/2015/2", title: "Zmiana B" }, date: "2015-03-01" }, { act: { ELI: "DU/2012/9", title: "Zmiana A" }, date: "2012-01-01" }],
        "Inf. o tekście jednolitym": [{ act: { ELI: "DU/2016/1", promulgation: "2016-01-05" } }],
        "Akty uchylające": [{ act: { ELI: "DU/2018/1000", title: "Nowa ustawa" }, date: "2018-05-25" }]
      },
      "2026-12-11T00:00:00Z"
    );
    expect(history.amendments.map((item) => item.eli)).toEqual(["DU/2012/9", "DU/2015/2"]);
    expect(history.consolidated).toEqual([{ eli: "DU/2016/1", promulgation: "2016-01-05" }]);
    expect(history.repealedBy).toEqual([{ eli: "DU/2018/1000", title: "Nowa ustawa", date: "2018-05-25" }]);
  });
});

describe("the state of an act on the day of a past event", () => {
  it("names the t.j. then in force, the amendments since, the later ones and the repeal", () => {
    const history = {
      checkedAt: "2026-12-11T00:00:00Z",
      amendments: [
        { eli: "DU/2012/9", title: "Zmiana A", date: "2012-01-01", promulgation: "2011-12-01" },
        { eli: "DU/2017/4", title: "Zmiana B", date: "2017-06-01", promulgation: "2017-03-01" },
        { eli: "DU/2019/8", title: "Zmiana C", date: "2019-01-01", promulgation: "2018-11-01" }
      ],
      consolidated: [{ eli: "DU/2016/1", promulgation: "2016-01-05" }],
      repealedBy: [{ eli: "DU/2020/5", title: "Nowa ustawa", date: "2020-07-01" }]
    };
    const state = stateOnDate(history, history.repealedBy, "2018-03-10");
    expect(state.consolidatedText).toEqual({ eli: "DU/2016/1", promulgation: "2016-01-05" });
    expect(state.amendmentsSinceConsolidatedText.map((item) => item.eli)).toEqual(["DU/2017/4"]);
    expect(state.laterAmendments.map((item) => item.eli)).toEqual(["DU/2019/8"]);
    expect(state.repealed).toEqual([]);
    expect(state.repealedLater.map((item) => item.eli)).toEqual(["DU/2020/5"]);
    expect(stateOnDate(history, history.repealedBy, "2021-01-01").repealed.map((item) => item.eli)).toEqual(["DU/2020/5"]);
  });
});
