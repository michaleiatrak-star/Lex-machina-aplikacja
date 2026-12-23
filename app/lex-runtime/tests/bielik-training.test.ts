import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { actName, adapterCatalog, adapterStamp, applyTrainingLine, CORE_ACT, STAGE_REPLAY_SHARE, BielikTrainer, DATASET_SIZES, datasetPart, forgettingDue, nextDatasetParts, adapterParts, HF_ACCESS_CONFIRMED, MECHANICS_COPIES_WITH_LAW, hfTokenPath, hfTokenStored, buildTrainingDataset, defaultTrainingPaths, trainingBase, trainingScope, TRAINING_BASES, detectNvidiaGpu, LLAMA_CPP_TAG, LLAMA_CPP_WINDOWS_BIN, looksGarbled, missingWeights, preparationSteps, resumeLabel, type TrainingCheck, type TrainingStatus } from "../src/bielik-training.js";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { exampleFingerprint, keyHash, recordLearned, trainingLedger } from "../src/bielik-learned.js";

function act(eli: string, extra: Record<string, unknown>) {
  return { eli, title: "Ustawa z dnia 1 lipca 2026 r. o próbie.", status: "obowiązujący", textSource: "html", fetchedAt: "2026-11-30T10:00:00Z", ...extra };
}

// Every fixture holds ~240 MB of training output; 1162 runs left behind filled the disk (2026-12-18).
const roots: string[] = [];
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-"));
  roots.push(root);
  const eli = path.join(root, "eli");
  fs.mkdirSync(eli);
  fs.writeFileSync(path.join(eli, "index.json"), "{}");
  fs.writeFileSync(path.join(eli, "DU_2026_1.json"), JSON.stringify(act("DU/2026/1", {
    articleOrder: ["1", "2", "3", "4"],
    articles: {
      "1": "Art. 1. Ustawa określa zasady prowadzenia próby oraz obowiązki jej uczestników.",
      "2": "Art. 2. (uchylony)",
      "3": "Art. 3. Prz ewożący o b o w iąza ny jest do wydawa nia b iletu p o dróży, kt óry winien zaw ierać dane.",
      "4": "Art. 4. Tekst artykułu, w który mógł wpaść sąsiedni artykuł po zgubionym nagłówku."
    },
    extractionCheck: { gaps: [], outOfOrder: 0, duplicates: 0, suspectArticles: ["4"] }
  })));
  fs.writeFileSync(path.join(eli, "DU_1990_2.json"), JSON.stringify(act("DU/1990/2", { status: "uchylony", articleOrder: ["1"], articles: { "1": "Art. 1. Przepis uchylonego aktu." } })));
  const caseLaw = path.join(root, "case-law");
  const db = new CaseLawDatabase(caseLaw);
  db.upsert({ source: "SAOS", sourceId: "1", court: "Sąd Najwyższy", courtType: "SN", division: null, signatures: ["III CZP 1/26"], date: "2026-03-01", kind: "uchwała", judges: [], keywords: [], legalBases: ["art. 5 k.c."], summary: "Nadużycie prawa podmiotowego wyłącza ochronę roszczenia także w stosunkach między przedsiębiorcami.", url: "https://www.sn.pl/x", modified: null }, null, []);
  db.upsert({ source: "SAOS", sourceId: "2", court: "Sąd Okręgowy w Lublinie", courtType: "SO", division: null, signatures: ["I C 2/26"], date: "2026-03-02", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null }, "pełny tekst", []);
  db.close();
  return { root, eli, caseLaw };
}

describe("Bielik training from the local RAG (developer mode)", () => {
  it("MECHANICS: only the mechanics of work, counted apart, no law and no routing", async () => {
    const { root, eli, caseLaw } = fixture();
    const manifest = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "mech"), validShare: 0, scope: "MECHANICS", mechanicsCounts: { hardgate: 10, verify: 10, steps: 20 } });
    expect(manifest.sources.mechanics).toBeGreaterThan(20);
    expect(manifest.sources.eliArticles).toBe(0);
    expect(manifest.sources.routing ?? 0).toBe(0);
    const keys = fs.readFileSync(path.join(root, "mech", "learned-keys.tsv"), "utf8").trim().split("\n").map((line) => line.split("\t")[1]!);
    expect(keys.every((key) => key.startsWith("mech:"))).toBe(true);
  });

  it("BOTH: the mechanics' examples three times (alone they get 3 epochs, with the law 1)", async () => {
    const { root, eli, caseLaw } = fixture();
    const counts = { hardgate: 10, verify: 10, steps: 20 };
    const alone = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "m1"), validShare: 0, scope: "MECHANICS", mechanicsCounts: counts });
    const both = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "m3"), validShare: 0, scope: "BOTH", canonLimit: 0, ragUse: "OFF", materialsRouting: false, mechanicsCounts: counts });
    const lines = (dir: string) => fs.readFileSync(path.join(root, dir, "train.jsonl"), "utf8").trim().split("\n");
    const mechanics = (dir: string) => lines(dir).filter((line) => alone.train && lines("m1").includes(line)).length;
    expect(mechanics("m3")).toBe(alone.train * MECHANICS_COPIES_WITH_LAW);
    expect(both.sources.mechanics).toBe(alone.sources.mechanics);
  });

  it("the set in disjoint parts: the codes whole, one part of the rest a run, all parts learned after a cycle", async () => {
    const { root, caseLaw } = fixture();
    const eli = path.join(root, "eli-size");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), "{}");
    const articles = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), `Art. ${index + 1}. Przepis numer ${index + 1} określa obowiązki stron w sprawie.`]));
    fs.writeFileSync(path.join(eli, "DU_1964_93.json"), JSON.stringify(act("DU/1964/93", { title: "Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 18 maja 2024 r. w sprawie ogłoszenia jednolitego tekstu ustawy - Kodeks cywilny", articles: articles(200) })));
    fs.writeFileSync(path.join(eli, "DU_2026_5.json"), JSON.stringify(act("DU/2026/5", { articles: articles(2000) })));
    const example = (key: string): [string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }] => [key, { messages: [{ role: "system", content: "K" }, { role: "user", content: key }, { role: "assistant", content: "{}" }] }];
    const routingExamples = () => [...Array.from({ length: 50 }, (_, index) => example(`routing:h${index}`)), ...Array.from({ length: 1000 }, (_, index) => example(`routing:drp-${index}`))];
    const build = (dir: string, size: "FAST" | "FULL", include: number[] = [0]) =>
      buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, dir), validShare: 0, scope: "BOTH", canonLimit: 0, ragUse: "OFF", materialsRouting: false, routingExamples, mechanicsCounts: { hardgate: 0, verify: 0, steps: 0 }, size, parts: { count: DATASET_SIZES[size].parts, include } });
    // Train and validation together: a tenth of the routing cases is held out for validation.
    const read = (dir: string, part: string) => fs.readFileSync(path.join(root, dir, `${part}.jsonl`), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line).messages[1].content as string);
    const keys = (dir: string) => [...read(dir, "train"), ...read(dir, "valid")];
    const full = await build("full", "FULL");
    expect(full.sources.eliArticles).toBe(2200);
    const runs = await Promise.all(Array.from({ length: 10 }, (_, part) => build(`fast${part}`, "FAST", [part])));
    // Each run: the code whole and about a tenth of the other act; the ten parts are disjoint and whole.
    const other = runs.map((manifest) => manifest.sources.eliArticles - 200);
    expect(Math.min(...other)).toBeGreaterThan(130);
    expect(Math.max(...other)).toBeLessThan(270);
    expect(other.reduce((sum, count) => sum + count, 0)).toBe(2000);
    const packs = runs.map((_, part) => keys(`fast${part}`).filter((key) => key.startsWith("routing:drp-")));
    expect(new Set(packs.flat()).size).toBe(1000);
    expect(packs.flat()).toHaveLength(1000);
    const first = keys("fast0");
    expect(first.filter((key) => key.endsWith("Kodeks cywilny?")).length).toBe(200);
    // Hand cases whole and once (no law repeat in the fast set), three times in the full set.
    expect(first.filter((key) => /^routing:h\d+$/u.test(key))).toHaveLength(50);
    expect(new Set(read("fast0", "train").filter((key) => /^routing:h\d+$/u.test(key))).size).toBe(read("fast0", "train").filter((key) => /^routing:h\d+$/u.test(key)).length);
    const repeated = read("full", "train").find((key) => /^routing:h\d+$/u.test(key))!;
    expect(read("full", "train").filter((key) => key === repeated)).toHaveLength(DATASET_SIZES.FULL.routingRepeat);
    expect(datasetPart("routing:drp-1", 10)).toBe(datasetPart("routing:drp-1", 10));

    // The next run ("tylko nowe", part 1): part 0 learned comes back only as the replay share, part 1 whole.
    const lines = fs.readFileSync(path.join(root, "fast0", "train.jsonl"), "utf8").trim().split("\n");
    const learnedKeys = lines.map((line) => JSON.parse(line).messages[1].content as string);
    // The example keys of the learned lines (the article's ELI and number, the routing case's id).
    const keyOf = (question: string) => question.startsWith("routing:") ? question : `DU/${question.includes("Kodeks") ? "1964/93" : "2026/5"}#${/art\. (\d+)/u.exec(question)?.[1] ?? question}`;
    const next = await buildTrainingDataset({
      coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "next"), validShare: 0, scope: "BOTH", canonLimit: 0, ragUse: "OFF", materialsRouting: false, routingExamples, mechanicsCounts: { hardgate: 0, verify: 0, steps: 0 }, size: "FAST", parts: { count: 10, include: [1] },
      learned: { fingerprints: new Set(lines.map((line, index) => exampleFingerprint(keyOf(learnedKeys[index]!), `${line}\n`))), keys: new Set(learnedKeys.map((question) => keyHash(keyOf(question)))) }
    });
    const nextKeys = read("next", "train");
    const part1 = keys("fast1").filter((key) => key.startsWith("routing:drp-"));
    expect(part1.every((key) => nextKeys.includes(key) || read("next", "valid").includes(key))).toBe(true);
    const replayedPack = nextKeys.filter((key) => key.startsWith("routing:drp-") && first.includes(key)).length;
    const firstPack = first.filter((key) => key.startsWith("routing:drp-")).length;
    expect(replayedPack).toBeGreaterThan(0);
    expect(replayedPack).toBeLessThan(firstPack * 0.25);
    expect(next.replayed).toBeGreaterThan(0);
    expect(next.fresh).toBeGreaterThan(part1.length * 0.8);
  });

  it("names acts as people say them and picks the core acts by name (the ELI title of a t.j. is a notice)", () => {
    expect(actName("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 6 marca 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy - Kodeks karny")).toBe("Kodeks karny");
    expect(actName("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 1 września 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy o kosztach sądowych w sprawach cywilnych")).toBe("ustawa o kosztach sądowych w sprawach cywilnych");
    expect(actName("Ustawa z dnia 10 maja 2018 r. o ochronie danych osobowych")).toBe("ustawa o ochronie danych osobowych");
    expect(actName("Konstytucja Rzeczypospolitej Polskiej z dnia 2 kwietnia 1997 r.")).toBe("Konstytucja Rzeczypospolitej Polskiej");
    const core = (title: string) => CORE_ACT.test(actName(title));
    expect(core("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 7 listopada 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy - Kodeks postępowania administracyjnego")).toBe(true);
    expect(core("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 7 listopada 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy o emeryturach i rentach z Funduszu Ubezpieczeń Społecznych")).toBe(true);
    expect(core("Ustawa z dnia 26 lipca 1991 r. - Ordynacja podatkowa")).toBe(true);
    // Acts amending a code, and acts close to a core one by name, are not core.
    expect(core("Ustawa z dnia 7 lipca 2022 r. o zmianie ustawy - Kodeks karny oraz niektórych innych ustaw")).toBe(false);
    expect(core("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 11 maja 2023 r. w sprawie ogłoszenia jednolitego tekstu ustawy o ochronie danych osobowych przetwarzanych w związku z zapobieganiem i zwalczaniem przestępczości")).toBe(false);
    expect(core("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 13 kwietnia 2018 r. w sprawie ogłoszenia jednolitego tekstu ustawy o emeryturach kapitałowych")).toBe(false);
    // The seven family acts beyond the KRO, by the titles of the core law copy (user 2026-12-20).
    const seed = path.resolve(__dirname, "../../../core-law-seed");
    for (const file of ["DU_2026_393", "DU_2026_980", "DU_2026_79", "DU_2026_1240", "DU_2026_508", "DU_2026_163", "DU_2000_448"]) {
      const title = (JSON.parse(fs.readFileSync(path.join(seed, `${file}.json`), "utf8")) as { title: string }).title;
      expect(core(title), `${file}: ${actName(title)}`).toBe(true);
    }
    expect(core("Ustawa z dnia 9 czerwca 2011 r. o zmianie ustawy o wspieraniu rodziny i systemie pieczy zastępczej")).toBe(false);
  });

  it("CORE_RAFT: the wording of the core acts only, each article asked three ways", async () => {
    const { root, caseLaw } = fixture();
    const eli = path.join(root, "eli-core");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), "{}");
    const articles = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), `Art. ${index + 1}. Przepis numer ${index + 1} określa obowiązki stron w sprawie.`]));
    fs.writeFileSync(path.join(eli, "DU_2025_383.json"), JSON.stringify(act("DU/2025/383", { title: "Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 6 marca 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy - Kodeks karny", articles: articles(3) })));
    fs.writeFileSync(path.join(eli, "DU_2026_5.json"), JSON.stringify(act("DU/2026/5", { articles: articles(2) })));
    fs.writeFileSync(path.join(eli, "DU_2022_2600.json"), JSON.stringify(act("DU/2022/2600", { title: "Ustawa z dnia 7 lipca 2022 r. o zmianie ustawy - Kodeks karny oraz niektórych innych ustaw", articles: articles(1) })));
    const build = (dir: string, lawKnowledge?: "CORE_RAFT" | "ALL_WORDING") =>
      buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, dir), validShare: 0, scope: "LAW", canonLimit: 0, ragUse: "OFF", maxCaseLaw: 0, ...(lawKnowledge ? { lawKnowledge } : {}) });
    const core = await build("core", "CORE_RAFT");
    expect(core.sources.eliArticles).toBe(3);
    const questions = fs.readFileSync(path.join(root, "core", "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).messages[1].content as string);
    expect(questions).toHaveLength(9);
    expect(questions.every((question) => question.includes("Kodeks karny"))).toBe(true);
    expect(new Set(questions).size).toBe(9);
    const keys = fs.readFileSync(path.join(root, "core", "learned-keys.tsv"), "utf8").trim().split("\n").map((line) => line.split("\t")[1]);
    expect(keys).toEqual(expect.arrayContaining(["DU/2025/383#1", "DU/2025/383#1~2", "DU/2025/383#1~3"]));
    // Every act's wording once (before 0.2.55, and still the dataset builder's default).
    expect((await build("all")).sources.eliArticles).toBe(6);
  });

  it("stage 1 (ROUTING_MECHANICS): the skills of work with the use of the RAG and the acts' status, no wording", async () => {
    const { root, eli, caseLaw } = fixture();
    const long = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [String(index + 1), `Art. ${index + 1}. Strona umowy obowiązana jest do naprawienia szkody wyrządzonej niewykonaniem zobowiązania w terminie numer ${index + 1}. Odpowiedzialność ta obejmuje także utracone korzyści drugiej strony.`]));
    fs.writeFileSync(path.join(eli, "DU_2026_7.json"), JSON.stringify(act("DU/2026/7", { articles: long })));
    const manifest = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "one"), validShare: 0, scope: "ROUTING_MECHANICS", ragUse: "ACTS", ragExamplesPerKind: 5, canonLimit: 0, materialsRouting: false, routingExamples: () => [], mechanicsCounts: { hardgate: 5, verify: 0, steps: 5 } });
    const keys = fs.readFileSync(path.join(root, "one", "learned-keys.tsv"), "utf8").trim().split("\n").map((line) => line.split("\t")[1]!);
    expect(keys).toContain("DU/1990/2#status");
    expect(keys.some((key) => key.startsWith("rag:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("mech:"))).toBe(true);
    expect(manifest.sources.eliArticles).toBe(0);
    expect(manifest.sources.canon ?? 0).toBe(0);
  });

  it("LAW_ON_ROUTING: the law with a quarter of the set replaying routing and the mechanics, never in its ledger", async () => {
    const { root, caseLaw } = fixture();
    const eli = path.join(root, "eli-stage");
    fs.mkdirSync(eli);
    fs.writeFileSync(path.join(eli, "index.json"), "{}");
    const articles = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), `Art. ${index + 1}. Przepis numer ${index + 1} określa obowiązki stron w sprawie.`]));
    fs.writeFileSync(path.join(eli, "DU_2025_383.json"), JSON.stringify(act("DU/2025/383", { title: "Ustawa z dnia 6 czerwca 1997 r. - Kodeks karny", articles: articles(400) })));
    const example = (key: string): [string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }] => [key, { messages: [{ role: "system", content: "K" }, { role: "user", content: key }, { role: "assistant", content: "{}" }] }];
    const routingExamples = () => [...Array.from({ length: 500 }, (_, index) => example(`routing:h${index}`)), ...Array.from({ length: 5000 }, (_, index) => example(`routing:drp-${index}`))];
    const build = (dir: string, include: number[]) =>
      buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, dir), validShare: 0, scope: "LAW_ON_ROUTING", lawKnowledge: "CORE_RAFT", canonLimit: 0, ragUse: "OFF", maxCaseLaw: 0, materialsRouting: false, routingExamples, mechanicsCounts: { hardgate: 20, verify: 0, steps: 20 }, size: "FAST", parts: { count: 10, include } });
    const manifest = await build("stage", [0]);
    const train = fs.readFileSync(path.join(root, "stage", "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).messages[1].content as string);
    const law = train.filter((question) => question.includes("Kodeks karny")).length;
    expect(law).toBe(1200);
    const replay = manifest.train - law;
    expect(replay / manifest.train).toBeGreaterThan(STAGE_REPLAY_SHARE - 0.05);
    expect(replay / manifest.train).toBeLessThan(STAGE_REPLAY_SHARE + 0.05);
    expect(manifest.replayed).toBe(replay);
    // The mechanics whole in the replay (a share of them would keep a handful).
    expect(train.filter((question) => !question.startsWith("routing") && !question.includes("Kodeks karny")).length).toBe(manifest.sources.mechanics);
    expect(manifest.sources.mechanics).toBeGreaterThan(30);
    // Only what stage 1 learned is replayed: its parts (here the first of ten).
    await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "stage-parts"), validShare: 0, scope: "LAW_ON_ROUTING", lawKnowledge: "CORE_RAFT", canonLimit: 0, ragUse: "OFF", maxCaseLaw: 0, materialsRouting: false, routingExamples, mechanicsCounts: { hardgate: 20, verify: 0, steps: 20 }, size: "FAST", parts: { count: 10, include: [0] }, replayParts: { count: 10, include: [0] } });
    const packed = fs.readFileSync(path.join(root, "stage-parts", "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).messages[1].content as string).filter((question) => question.startsWith("routing:drp-"));
    expect(packed.length).toBeGreaterThan(0);
    expect(packed.every((key) => datasetPart(key, 10) === 0)).toBe(true);
    // The hand cases are not repeated in the replay; nothing of it goes to the run's ledger.
    expect(new Set(train.filter((question) => question.startsWith("routing:h"))).size).toBe(train.filter((question) => question.startsWith("routing:h")).length);
    const keys = fs.readFileSync(path.join(root, "stage", "learned-keys.tsv"), "utf8").trim().split("\n").map((line) => line.split("\t")[1]!);
    expect(keys.some((key) => key.startsWith("routing") || key.startsWith("mech:"))).toBe(false);
    // Another part, another draw of the replay.
    await build("stage1", [1]);
    const other = fs.readFileSync(path.join(root, "stage1", "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).messages[1].content as string).filter((question) => question.startsWith("routing:"));
    expect(other.filter((question) => train.includes(question)).length).toBeLessThan(other.length * 0.5);
  });

  it("adapter stamps: the same weights copied keep theirs, other weights have another", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-stamp-"));
    const write = (dir: string, fill: number) => {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
      fs.writeFileSync(path.join(root, dir, "adapter_model.safetensors"), Buffer.alloc(3 * 1024 ** 2, fill));
      return path.join(root, dir);
    };
    expect(adapterStamp(write("a", 1))).toBe(adapterStamp(write("copy", 1)));
    expect(adapterStamp(write("b", 2))).not.toBe(adapterStamp(path.join(root, "a")));
    expect(adapterStamp(path.join(root, "none"))).toBeNull();
  });

  it("the next part of the set: the first not learned, a new cycle after the last, every learned part on an automatic rebuild", () => {
    expect(nextDatasetParts("FAST", null, "FRESH")).toEqual({ parts: { count: 10, include: [0] }, learned: [0] });
    expect(nextDatasetParts("FAST", { count: 10, learned: [0, 1, 2] }, "CONTINUE")).toEqual({ parts: { count: 10, include: [3] }, learned: [0, 1, 2, 3] });
    expect(nextDatasetParts("FAST", { count: 10, learned: [0, 1, 2] }, "AUTO_REBUILD")).toEqual({ parts: { count: 10, include: [0, 1, 2, 3] }, learned: [0, 1, 2, 3] });
    expect(nextDatasetParts("FAST", { count: 10, learned: [0, 1, 2] }, "FRESH").parts.include).toEqual([0]);
    expect(nextDatasetParts("FAST", { count: 10, learned: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] }, "CONTINUE")).toEqual({ parts: { count: 10, include: [0] }, learned: [0] });
    // Another size: its own parts from the first.
    expect(nextDatasetParts("MEDIUM", { count: 10, learned: [0, 1] }, "CONTINUE")).toEqual({ parts: { count: 3, include: [0] }, learned: [0] });
    expect(nextDatasetParts("FULL", null, "CONTINUE")).toEqual({ parts: { count: 1, include: [0] }, learned: [0] });
    // The rebuild after 6 runs only with the whole set; in parts it would fall inside a cycle.
    expect(forgettingDue({ caseLaw: 0, runsSinceRebuild: 5 }, "BOTH", "FULL")).toBe("MANY_RUNS");
    expect(forgettingDue({ caseLaw: 0, runsSinceRebuild: 5 }, "BOTH", "FAST")).toBeNull();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-parts-"));
    fs.mkdirSync(path.join(root, "run", "lora"), { recursive: true });
    fs.writeFileSync(path.join(root, "run", "state.json"), JSON.stringify({ datasetParts: { count: 10, include: [2], learned: [0, 1, 2] } }));
    expect(adapterParts(path.join(root, "run", "lora"))).toEqual({ count: 10, learned: [0, 1, 2] });
    expect(adapterParts(path.join(root, "none", "lora"))).toBeNull();
  });

  it("knows the skill catalog an adapter learned routing with (FULL for runs before the choice)", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-catalog-"));
    fs.mkdirSync(path.join(root, "short", "lora"), { recursive: true });
    fs.writeFileSync(path.join(root, "short", "state.json"), JSON.stringify({ routingCatalog: "SHORT" }));
    fs.mkdirSync(path.join(root, "old", "lora"), { recursive: true });
    fs.writeFileSync(path.join(root, "old", "state.json"), JSON.stringify({}));
    expect(adapterCatalog(path.join(root, "short", "lora"))).toBe("SHORT");
    expect(adapterCatalog(path.join(root, "old", "lora"))).toBe("FULL");
    expect(adapterCatalog(path.join(root, "none", "lora"))).toBe("FULL");
  });

  it("ROUTING_MECHANICS: routing and the mechanics, no law, on the routing track", async () => {
    const { root, eli, caseLaw } = fixture();
    const manifest = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "rm"), validShare: 0, scope: "ROUTING_MECHANICS", materialsRouting: false, routingExamples: () => [["routing:t1", { messages: [{ role: "system", content: "Kieruj sprawy." }, { role: "user", content: "Zwolnienie z pracy" }, { role: "assistant", content: JSON.stringify({ legal: true }) }] }]], mechanicsCounts: { hardgate: 10, verify: 10, steps: 20 } });
    expect(manifest.sources.mechanics).toBeGreaterThan(20);
    expect(manifest.sources.routing ?? 0).toBeGreaterThan(0);
    expect(manifest.sources.eliArticles).toBe(0);
    expect(trainingLedger("speakleash/Bielik-11B-v3.2-Instruct", "ROUTING_MECHANICS")).toBe(trainingLedger("speakleash/Bielik-11B-v3.2-Instruct", "ROUTING"));
    expect(trainingScope({ scope: "ROUTING_MECHANICS" })).toBe("ROUTING_MECHANICS");
  });

  it("builds chat examples from current articles and case-law theses only", async () => {
    const { root, eli, caseLaw } = fixture();
    const manifest = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "out"), validShare: 0, canonLimit: 0 });
    // Art. 1 only (repealed unit, garbled scan text, suspect extraction left out); the repealed act only
    // as not in force (no wording of it); one ruling with a thesis.
    expect(manifest.sources).toMatchObject({ eliActs: 1, eliArticles: 1, caseLaw: 1, newestEliCopy: "2026-11-30" });
    const all = fs.readFileSync(path.join(root, "out", "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(all).toHaveLength(3);
    expect(all[0].messages[2].content).toMatch(/^Akt .* nie obowiązuje \(status: uchylony\)\./u);
    expect(all.some((line) => line.messages[2].content.includes("Przepis uchylonego aktu"))).toBe(false);
    const lines = all.slice(1);
    expect(lines[0].messages[1].content).toBe("Jakie jest brzmienie art. 1 aktu: ustawa o próbie?");
    expect(lines[0].messages[2].content).toContain("Źródło: DU/2026/1 (ELI), tekst z kopii aktu pobranej 2026-11-30");
    expect(lines[1].messages[2].content).toContain("sygn. III CZP 1/26");
    expect(lines[1].messages[2].content).toContain("Podstawa prawna: art. 5 k.c.");
    expect(manifest.sha256.train).toMatch(/^[a-f0-9]{64}$/);
  });

  it("the canon of rulings: the SN resolution learned whole in every run, also when known", async () => {
    const { root, eli, caseLaw } = fixture();
    const manifest = await buildTrainingDataset({ coreLawDir: eli, caseLawDir: caseLaw, outDir: path.join(root, "canon"), validShare: 0.5, maxCaseLaw: 0, citationCache: path.join(root, "citations.sqlite") });
    expect(manifest.sources.canon).toBe(1);
    const train = fs.readFileSync(path.join(root, "canon", "train.jsonl"), "utf8");
    expect(train.match(/sygn\. III CZP 1\/26/gu)?.length).toBe(2);
    expect(fs.readFileSync(path.join(root, "canon", "valid.jsonl"), "utf8")).not.toContain("III CZP 1/26");
  });

  it("tells text broken into letters from ordinary legal text", () => {
    expect(looksGarbled("Art. 3. Prz ewożący o b o w iąza ny jest do wydawa nia b iletu p o dróży, kt óry winien zaw ierać dane.")).toBe(true);
    expect(looksGarbled("Art. 94f. W okresie urlopu rehabilitacyjnego sędziemu przysługuje 80 % wynagrodzenia.")).toBe(false);
    expect(looksGarbled("Art. 5. 1. W przypadkach, o których mowa w ust. 2 pkt 1 lit. b oraz pkt 3 lit. c, stosuje się art. 7 § 2. Prezydent: K. Nawrocki")).toBe(false);
  });

  it("reads the script's progress lines", () => {
    const status = { phase: "TRAINING", step: 0, totalSteps: 0, loss: null, validLoss: null, log: [] } as unknown as TrainingStatus;
    applyTrainingLine(status, "BIELIK_TRAIN:STEP:step=3;total=15;loss=2.8885");
    applyTrainingLine(status, "BIELIK_TRAIN:EVAL:loss=2.6654");
    applyTrainingLine(status, "BIELIK_TRAIN:PHASE:phase=MERGING");
    expect(status).toMatchObject({ phase: "MERGING", step: 3, totalSteps: 15, loss: 2.8885, validLoss: 2.6654 });
    applyTrainingLine(status, "BIELIK_TRAIN:ERROR:code=TRAIN_QUANTIZE_MISSING");
    expect(status).toMatchObject({ phase: "FAILED", error: "TRAIN_QUANTIZE_MISSING" });
  });

  it("reads how the examples go through the card: the old settings of a resumed run, the fitted budget", () => {
    const status = { phase: "TRAINING", step: 0, totalSteps: 0, loss: null, validLoss: null, log: [] } as unknown as TrainingStatus;
    applyTrainingLine(status, "BIELIK_TRAIN:OPTIONS:version=1;budget=0;fitted=0");
    expect(status.batching).toMatchObject({ version: 1, budget: 0, fitted: false });
    applyTrainingLine(status, "BIELIK_TRAIN:OPTIONS:version=3;budget=4096;fitted=0");
    applyTrainingLine(status, "BIELIK_TRAIN:FIT:budget=6080;free=5.1;token=600;longer=12");
    applyTrainingLine(status, "BIELIK_TRAIN:BATCHES:rows=40000;examples=277530;accumulate=2");
    expect(status.batching).toEqual({ version: 3, budget: 6080, fitted: true, failed: false, freeGb: 5.1, longer: 12, rows: 40000, examples: 277530 });
    applyTrainingLine(status, "BIELIK_TRAIN:FIT:budget=4096;failed=1");
    expect(status.batching).toMatchObject({ budget: 4096, fitted: false, failed: true });
    applyTrainingLine(status, "BIELIK_TRAIN:OOM_SPLIT:count=3;examples=8");
    applyTrainingLine(status, "BIELIK_TRAIN:OOM_SKIPPED:count=1;tokens=2176");
    expect(status.batching).toMatchObject({ oomSplit: 3, oomSkipped: 1 });
  });

  it("reads where the model was loaded and names the stage a failed run resumes in", () => {
    const status = { phase: "TRAINING", step: 0, totalSteps: 0, loss: null, validLoss: null, log: [] } as unknown as TrainingStatus;
    applyTrainingLine(status, "BIELIK_TRAIN:DEVICE:cuda=1;quantized=1;gpu=NVIDIA GeForce RTX 3060;vram=12.0;free=4.5;freeBefore=11.4;bf16=1;offloaded=7;layers=44");
    expect(status.device).toEqual({ cuda: true, quantized: true, gpu: "NVIDIA GeForce RTX 3060", vramGb: 12, freeGb: 4.5, freeBeforeGb: 11.4, bf16: true, offloaded: 7, layers: 44 });
    applyTrainingLine(status, "BIELIK_TRAIN:DEVICE:cuda=0;quantized=0;offloaded=0;layers=0");
    expect(status.device).toMatchObject({ cuda: false, quantized: false, gpu: null, vramGb: null, freeBeforeGb: null, bf16: null });
    const dataset = { train: 1 } as never;
    expect(resumeLabel("FAILED", dataset)).toBe("TRAINING");
    expect(resumeLabel("CANCELLED", null)).toBe("DATASET");
    expect(resumeLabel("MERGING", dataset)).toBe("MERGING");
  });

  it.skipIf(process.platform === "win32")("runs the training script, then exports the GGUF with a model-pack entry", async () => {
    const { root, eli, caseLaw } = fixture();
    // A stand-in for Python: answers --check and "trains" by writing a GGUF.
    const fake = path.join(root, "python");
    fs.writeFileSync(fake, `#!/bin/sh
if [ "$2" = "--check" ]; then echo '{"torch":true,"cuda":true,"gpu":24,"missing":[]}'; exit 0; fi
while [ $# -gt 0 ]; do [ "$1" = "--out" ] && OUT="$2"; shift; done
echo "BIELIK_TRAIN:STEP:step=1;total=1;loss=1.5"
echo "BIELIK_TRAIN:PHASE:phase=CONVERTING"
printf 'arrow' > "$HF_DATASETS_CACHE/cache.arrow"; printf 'x' > "$TMPDIR/junk"
printf '%s' "$TMPDIR" > "$OUT/tmpdir.txt"
printf 'GGUF-test' > "$OUT/bielik-lex.Q4_K_M.gguf"
`, { mode: 0o755 });
    const base = path.join(root, "base"), llama = path.join(root, "llama");
    fs.mkdirSync(base); for (const file of ["config.json", "tokenizer_config.json", "model.safetensors"]) fs.writeFileSync(path.join(base, file), "{}");
    fs.mkdirSync(llama); fs.writeFileSync(path.join(llama, "convert_hf_to_gguf.py"), "");
    const trainer = new BielikTrainer(() => ({ coreLawDir: eli, caseLawDir: caseLaw }), path.join(root, "runs"), { ...process.env, LEX_TRAIN_PYTHON: fake });
    await trainer.start({ baseModelDir: base, llamaCppDir: llama, epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M" });
    await trainer.launched();
    for (let i = 0; i < 100 && trainer.status().phase !== "DONE" && trainer.status().phase !== "FAILED"; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trainer.status()).toMatchObject({ phase: "DONE", loss: 1.5, gguf: { bytes: 9 } });
    // Its temporary files were in the run's folder and are gone with the run (user 2026-12-19).
    const runDir = trainer.status().runDir!;
    expect(fs.readFileSync(path.join(runDir, "tmpdir.txt"), "utf8").startsWith(path.join(runDir, "tmp"))).toBe(true);
    expect(fs.existsSync(path.join(runDir, "tmp"))).toBe(false);

    await expect(trainer.export(path.join(root, "export"), "http://example.com/x.gguf")).rejects.toThrow("TRAIN_EXPORT_URL_INVALID");
    const { files } = await trainer.export(path.join(root, "export"), "https://github.com/o/r/releases/download/v1/Bielik-11B-v3.0-Lex-20261130.Q4_K_M.gguf");
    expect(files.map((file) => path.basename(file))).toEqual(["Bielik-11B-v3.0-Lex-20261130.Q4_K_M.gguf", "release-source.json", "training-dataset.json"]);
    const entry = JSON.parse(fs.readFileSync(files[1]!, "utf8")).models.localLlm[0];
    expect(entry).toMatchObject({ id: "local/bielik-11b-v3-lex-20261130-q4km", updateFamily: "BIELIK", quantization: "Q4_K_M", license: "Apache-2.0" });
    expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/);
  }, 60_000); // the whole dataset: 100 000 routing examples with files (2026-12-11)

  it.skipIf(process.platform === "win32")("stage 2 (law on routing) refuses to start before stage 1 has an adapter", async () => {
    const { root, eli, caseLaw } = fixture();
    const fake = path.join(root, "python");
    fs.writeFileSync(fake, `#!/bin/sh
if [ "$2" = "--check" ]; then echo '{"torch":true,"cuda":true,"gpu":24,"missing":[]}'; exit 0; fi
exit 1
`, { mode: 0o755 });
    const base = path.join(root, "base"), llama = path.join(root, "llama");
    fs.mkdirSync(base); for (const file of ["config.json", "tokenizer_config.json", "model.safetensors"]) fs.writeFileSync(path.join(base, file), "{}");
    fs.mkdirSync(llama); fs.writeFileSync(path.join(llama, "convert_hf_to_gguf.py"), "");
    const trainer = new BielikTrainer(() => ({ coreLawDir: eli, caseLawDir: caseLaw }), path.join(root, "runs"), { ...process.env, LEX_TRAIN_PYTHON: fake });
    await trainer.start({ baseModelDir: base, llamaCppDir: llama, epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M", scope: "LAW_ON_ROUTING" });
    await trainer.launched();
    expect(trainer.status()).toMatchObject({ phase: "FAILED", error: "TRAIN_ROUTING_FIRST" });

    // Stage 1 done (short catalog): stage 2 starts on its adapter, with its catalog, in a ledger of its own.
    const runs = path.join(root, "runs");
    const one = path.join(runs, "stage-one");
    fs.mkdirSync(path.join(one, "dataset"), { recursive: true });
    fs.writeFileSync(path.join(one, "dataset", "learned-keys.tsv"), "f1\trouting:h1\tc1\n");
    fs.mkdirSync(path.join(one, "lora"));
    fs.writeFileSync(path.join(one, "lora", "adapter_model.safetensors"), "weights-1");
    fs.writeFileSync(path.join(one, "lora.complete"), "");
    fs.writeFileSync(path.join(one, "state.json"), JSON.stringify({ routingCatalog: "SHORT" }));
    const repo = trainingBase({}).repo;
    recordLearned(runs, trainingLedger(repo, "ROUTING_MECHANICS"), one, path.join(one, "lora"), undefined, true);
    await trainer.start({ baseModelDir: base, llamaCppDir: llama, epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M", scope: "LAW_ON_ROUTING", routingCatalog: "FULL", datasetSize: "FAST" });
    await trainer.launched();
    for (let i = 0; i < 100 && trainer.status().phase !== "FAILED"; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trainer.status()).toMatchObject({ continuesFrom: path.join(one, "lora"), routingCatalog: "SHORT", lawKnowledge: "CORE_RAFT", stageBase: adapterStamp(path.join(one, "lora")) });
    expect(trainer.status().dataset!.incremental).toBe(false);
    expect(trainer.status().dataset!.replayed).toBeGreaterThan(0);
  }, 60_000);

  it("refuses to start without a CUDA card (an 11B model would train for weeks)", async () => {
    const { root, eli, caseLaw } = fixture();
    const trainer = new BielikTrainer(() => ({ coreLawDir: eli, caseLawDir: caseLaw }), path.join(root, "runs"), { ...process.env, LEX_TRAIN_PYTHON: path.join(root, "missing-python") });
    await expect(trainer.start({ baseModelDir: "", llamaCppDir: "", epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M" })).rejects.toThrow("TRAIN_PYTHON_MISSING");
  });
});

describe("training set-up filled in by itself (user 2026-12-02)", () => {
  it("the NVIDIA card is read from nvidia-smi, without torch", async () => {
    const gpu = await detectNvidiaGpu(async () => "NVIDIA GeForce RTX 4070, 12282\n");
    expect(gpu).toEqual({ name: "NVIDIA GeForce RTX 4070", memoryGb: 12 });
    expect(await detectNvidiaGpu(async () => null)).toBeNull();
  });

  it("default paths: the weights in the Hugging Face cache, else the training folder", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-paths-"));
    roots.push(root);
    const hf = path.join(root, "hf");
    expect(defaultTrainingPaths({ baseModelDir: "", llamaCppDir: "" }, root, { HF_HOME: hf })).toEqual({
      baseModelDir: path.join(root, "models", "Bielik-11B-v3.0-Instruct"),
      llamaCppDir: path.join(root, `llama.cpp-${LLAMA_CPP_TAG}`)
    });
    const snapshot = path.join(hf, "hub", "models--speakleash--Bielik-11B-v3.0-Instruct", "snapshots", "abc");
    fs.mkdirSync(snapshot, { recursive: true });
    fs.writeFileSync(path.join(snapshot, "config.json"), "{}");
    expect(defaultTrainingPaths({ baseModelDir: "", llamaCppDir: "" }, root, { HF_HOME: hf }).baseModelDir).toBe(snapshot);
  });

  it("Mistral NeMo as the base: its own weights, not the Bielik folder filled in before", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-mistral-"));
    roots.push(root);
    const hf = path.join(root, "hf");
    const bielikDefault = path.join(root, "models", "Bielik-11B-v3.0-Instruct");
    expect(defaultTrainingPaths({ baseModelDir: bielikDefault, llamaCppDir: "", baseFamily: "MISTRAL" }, root, { HF_HOME: hf }).baseModelDir).toBe(
      path.join(root, "models", "Mistral-Nemo-Instruct-2407")
    );
    const custom = path.join(root, "moje-wagi");
    expect(defaultTrainingPaths({ baseModelDir: custom, llamaCppDir: "", baseFamily: "MISTRAL" }, root, { HF_HOME: hf }).baseModelDir).toBe(custom);
    const check = {
      python: "py", pythonVersion: "3.12.4", torch: true, cuda: true, gpu: null, gpuMemoryGb: 24, packages: [], baseModel: false, llamaCpp: true,
      settings: { baseModelDir: "M", llamaCppDir: "L" }, baseFamily: "MISTRAL", baseRepo: TRAINING_BASES.MISTRAL.repo, problems: ["TRAIN_BASE_MODEL_MISSING"]
    } satisfies TrainingCheck;
    expect(preparationSteps(check, "linux")).toEqual([["model", "M", "mistralai/Mistral-Nemo-Instruct-2407"]]);
  });

  it("a newer installed Bielik is trained from its own full weights and named by its version", () => {
    expect(trainingBase({})).toMatchObject({ repo: "speakleash/Bielik-11B-v3.0-Instruct", idStem: "local/bielik-11b-v3-lex", fileStem: "Bielik-11B-v3.0-Lex", version: "3.0" });
    expect(trainingBase({ bielikVersion: "3.1" })).toMatchObject({
      repo: "speakleash/Bielik-11B-v3.1-Instruct", idStem: "local/bielik-11b-v3.1-lex", fileStem: "Bielik-11B-v3.1-Lex", displayName: "Bielik 11B v3.1 Lex", updateFamily: "BIELIK"
    });
    expect(trainingBase({ bielikVersion: "../x" }).repo).toBe("speakleash/Bielik-11B-v3.0-Instruct");
    expect(trainingBase({ baseFamily: "MISTRAL", bielikVersion: "3.1" }).repo).toBe("mistralai/Mistral-Nemo-Instruct-2407");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-v31-"));
    roots.push(root);
    const hf = path.join(root, "hf");
    // The folder filled in for v3.0 (models/ or the HF cache) is not v3.1's; a typed one stays.
    const v31 = path.join(root, "models", "Bielik-11B-v3.1-Instruct");
    expect(defaultTrainingPaths({ baseModelDir: path.join(root, "models", "Bielik-11B-v3.0-Instruct"), llamaCppDir: "", bielikVersion: "3.1" }, root, { HF_HOME: hf }).baseModelDir).toBe(v31);
    const cached30 = path.join(hf, "hub", "models--speakleash--Bielik-11B-v3.0-Instruct", "snapshots", "abc");
    expect(defaultTrainingPaths({ baseModelDir: cached30, llamaCppDir: "", bielikVersion: "3.1" }, root, { HF_HOME: hf }).baseModelDir).toBe(v31);
    const custom = path.join(root, "moje-wagi");
    expect(defaultTrainingPaths({ baseModelDir: custom, llamaCppDir: "", bielikVersion: "3.1" }, root, { HF_HOME: hf }).baseModelDir).toBe(custom);
  });

  it("downloaded weights: listed with their size, removed by id only, a typed folder never", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-weights-"));
    roots.push(root);
    const hf = path.join(root, "hf");
    const v30 = path.join(root, "models", "Bielik-11B-v3.0-Instruct");
    fs.mkdirSync(v30, { recursive: true });
    fs.writeFileSync(path.join(v30, "config.json"), "{}");
    fs.writeFileSync(path.join(v30, "model-00001-of-00001.safetensors"), "x".repeat(100));
    const cache = path.join(hf, "hub", "models--mistralai--Mistral-Nemo-Instruct-2407");
    fs.mkdirSync(path.join(cache, "blobs"), { recursive: true });
    fs.writeFileSync(path.join(cache, "blobs", "abc"), "y".repeat(50));
    const typed = path.join(root, "models", "moje-wagi");
    fs.mkdirSync(typed, { recursive: true });
    fs.mkdirSync(path.join(hf, "hub", "models--other--model"), { recursive: true });
    // What a download into models/ leaves in the cache: refs/main and nothing of the weights.
    const stub = path.join(hf, "hub", "models--speakleash--Bielik-11B-v3.2-Instruct", "refs");
    fs.mkdirSync(stub, { recursive: true });
    fs.writeFileSync(path.join(stub, "main"), "0123456789abcdef");
    const trainer = new BielikTrainer(() => ({ coreLawDir: root, caseLawDir: root }), root, { HF_HOME: hf });
    const listed = trainer.weights();
    expect(listed.map((item) => [item.id, item.repo, item.location])).toEqual([
      ["HF_CACHE:models--mistralai--Mistral-Nemo-Instruct-2407", "mistralai/Mistral-Nemo-Instruct-2407", "HF_CACHE"],
      ["MODELS:Bielik-11B-v3.0-Instruct", "speakleash/Bielik-11B-v3.0-Instruct", "MODELS"]
    ]);
    expect(listed.find((item) => item.location === "MODELS")?.sizeBytes).toBe(102);
    // A download in progress: its parts in .cache are shown apart, with the weight files present.
    const v32 = path.join(root, "models", "Bielik-11B-v3.2-Instruct");
    fs.mkdirSync(path.join(v32, ".cache", "huggingface", "download"), { recursive: true });
    fs.writeFileSync(path.join(v32, "config.json"), "{}");
    fs.writeFileSync(path.join(v32, "model.safetensors.index.json"), JSON.stringify({ weight_map: { a: "model-00001-of-00002.safetensors", b: "model-00002-of-00002.safetensors" } }));
    fs.writeFileSync(path.join(v32, "model-00001-of-00002.safetensors"), "w".repeat(200));
    fs.writeFileSync(path.join(v32, ".cache", "huggingface", "download", "x.incomplete"), "p".repeat(300));
    const loading = trainer.weights().find((item) => item.id === "MODELS:Bielik-11B-v3.2-Instruct")!;
    expect(loading.complete).toBe(false);
    expect(loading.parts).toEqual({ done: 1, total: 2 });
    expect(loading.partialBytes).toBe(300);
    expect(loading.sizeBytes).toBeLessThan(300);
    fs.rmSync(v32, { recursive: true });
    expect(() => trainer.removeWeights("MODELS:moje-wagi")).toThrow("TRAIN_WEIGHTS_NOT_FOUND");
    expect(() => trainer.removeWeights(typed)).toThrow("TRAIN_WEIGHTS_NOT_FOUND");
    expect(trainer.removeWeights("MODELS:Bielik-11B-v3.0-Instruct").map((item) => item.id)).toEqual(["HF_CACHE:models--mistralai--Mistral-Nemo-Instruct-2407"]);
    expect(fs.existsSync(v30)).toBe(false);
    expect(fs.existsSync(typed)).toBe(true);
  });

  it("what is trained: one scope, also read from the two switches of older settings", () => {
    expect(trainingScope({})).toBe("BOTH");
    expect(trainingScope({ scope: "LAW", routing: true })).toBe("LAW");
    expect(trainingScope({ rag: false })).toBe("ROUTING_MECHANICS");
    expect(trainingScope({ routing: false })).toBe("LAW");
  });

  it("steps: torch with CUDA when the card is there, llama.cpp verified binaries on Windows, then the weights", () => {
    const check = {
      python: "py", pythonVersion: "3.12.4", torch: false, cuda: false, gpu: { name: "NVIDIA GeForce RTX 4070", memoryGb: 12 }, gpuMemoryGb: 12,
      packages: ["torch"], baseModel: false, llamaCpp: false, settings: { baseModelDir: "M", llamaCppDir: "L" },
      problems: ["TRAIN_PACKAGES_MISSING", "TRAIN_BASE_MODEL_MISSING", "TRAIN_LLAMA_CPP_MISSING"]
    } satisfies TrainingCheck;
    const steps = preparationSteps(check, "win32");
    expect(steps.map((step) => step[0])).toEqual(["packages", "llama", "model"]);
    expect(steps[0]).toContain("--cuda");
    expect(steps[1]).toContain(LLAMA_CPP_WINDOWS_BIN.sha256);
    expect(steps[2]).toEqual(["model", "M", "speakleash/Bielik-11B-v3.0-Instruct"]);
  });

  it("weights from an interrupted download are incomplete: config.json alone is not enough (user 2026-12-10)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-weights-"));
    roots.push(dir);
    expect(missingWeights(dir)).toEqual(["config.json"]);
    fs.writeFileSync(path.join(dir, "config.json"), "{}");
    fs.writeFileSync(path.join(dir, "tokenizer_config.json"), "{}");
    fs.writeFileSync(path.join(dir, "model.safetensors.index.json"), JSON.stringify({ weight_map: { a: "model-00001-of-00002.safetensors", b: "model-00002-of-00002.safetensors", c: "model-00002-of-00002.safetensors" } }));
    fs.writeFileSync(path.join(dir, "model-00002-of-00002.safetensors"), "x");
    fs.writeFileSync(path.join(dir, "model-00001-of-00002.safetensors"), "");
    expect(missingWeights(dir)).toEqual(["model-00001-of-00002.safetensors"]);
    fs.writeFileSync(path.join(dir, "model-00001-of-00002.safetensors"), "x");
    expect(missingWeights(dir)).toEqual([]);

    // An incomplete download in the training folder: the preparation continues it there.
    const incomplete = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-incomplete-"));
    roots.push(incomplete);
    fs.writeFileSync(path.join(incomplete, "config.json"), "{}");
    expect(defaultTrainingPaths({ baseModelDir: incomplete, llamaCppDir: "" }, incomplete, { HF_HOME: path.join(incomplete, "none") }).baseModelDir).toBe(incomplete);
    const check = {
      python: "py", pythonVersion: "3.12.4", torch: true, cuda: true, gpu: null, gpuMemoryGb: 12, packages: [], baseModel: false, llamaCpp: true,
      settings: { baseModelDir: incomplete, llamaCppDir: "L" }, problems: ["TRAIN_BASE_MODEL_INCOMPLETE"]
    } satisfies TrainingCheck;
    expect(preparationSteps(check, "win32")).toEqual([["model", incomplete, "speakleash/Bielik-11B-v3.0-Instruct"]]);
  });

  it("the llama.cpp build is the one the Windows installer pins", () => {
    const source = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../installer/windows-release-source.json"), "utf8")) as { runtime?: { llamaCpp?: { version?: string; url?: string; sha256?: string } }; llamaCpp?: { version?: string; url?: string; sha256?: string } };
    const pinned = source.runtime?.llamaCpp ?? source.llamaCpp;
    expect(pinned).toMatchObject({ version: LLAMA_CPP_TAG, url: LLAMA_CPP_WINDOWS_BIN.url, sha256: LLAMA_CPP_WINDOWS_BIN.sha256 });
  });
});

describe("old training runs (user 2026-12-11)", () => {
  it("keeps the newest run whole and, of older ones, only the adapters a ledger continues from", async () => {
    const { oldRuns } = await import("../src/bielik-training.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-runs-"));
    const run = (name: string, files: string[]) => {
      for (const file of ["state.json", ...files]) {
        fs.mkdirSync(path.dirname(path.join(root, name, file)), { recursive: true });
        fs.writeFileSync(path.join(root, name, file), "x".repeat(10));
      }
    };
    run("2026-12-01T10-00-00-000Z", ["dataset/train.jsonl", "merged/model.safetensors", "lora/adapter.safetensors", "bielik-lex.Q4_K_M.gguf"]);
    run("2026-12-02T10-00-00-000Z", ["dataset/train.jsonl", "checkpoints/checkpoint-5/a", "lora/adapter.safetensors", "lora.complete"]);
    run("2026-12-03T10-00-00-000Z", ["dataset/train.jsonl", "bielik-lex.Q4_K_M.gguf"]);
    fs.mkdirSync(path.join(root, "learned"));
    fs.writeFileSync(path.join(root, "learned", "law.json"), JSON.stringify({ adapterDir: path.join(root, "2026-12-02T10-00-00-000Z", "lora") }));
    fs.mkdirSync(path.join(root, "models", "Bielik-11B-v3.2-Instruct"), { recursive: true });
    const found = oldRuns(root);
    expect(found.runs).toBe(2);
    expect(found.bytes).toBe(5 * 10 + 2 * 10); // the first whole (with its state), of the second its set and checkpoint
    for (const item of found.paths) fs.rmSync(item, { recursive: true, force: true });
    expect(fs.existsSync(path.join(root, "2026-12-01T10-00-00-000Z"))).toBe(false);
    expect(fs.readdirSync(path.join(root, "2026-12-02T10-00-00-000Z")).sort()).toEqual(["lora", "lora.complete", "state.json"]);
    expect(fs.readdirSync(path.join(root, "2026-12-03T10-00-00-000Z")).sort()).toEqual(["bielik-lex.Q4_K_M.gguf", "dataset", "state.json"]);
    expect(fs.existsSync(path.join(root, "models", "Bielik-11B-v3.2-Instruct"))).toBe(true);
    expect(oldRuns(root).runs).toBe(0);
  });
});

describe("Hugging Face token (user 2026-12-12: kept once typed)", () => {
  async function prepared(answer: string, token: string | null) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-token-"));
    roots.push(root);
    const fake = path.join(root, "python");
    fs.writeFileSync(fake, `#!/bin/sh
if [ "$2" = "--check" ]; then echo '{"torch":true,"cuda":true,"gpu":24,"missing":[]}'; exit 0; fi
${answer}
`, { mode: 0o755 });
    const llama = path.join(root, "llama");
    fs.mkdirSync(llama); fs.writeFileSync(path.join(llama, "convert_hf_to_gguf.py"), "");
    const env = { PATH: process.env.PATH, LEX_TRAIN_PYTHON: fake, HF_HOME: path.join(root, "hf") };
    const trainer = new BielikTrainer(() => ({ coreLawDir: root, caseLawDir: root }), path.join(root, "runs"), env);
    await trainer.prepare({ baseModelDir: path.join(root, "base"), llamaCppDir: llama }, token);
    for (let i = 0; i < 100 && trainer.preparation().running; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    return { trainer, env };
  }
  const token = "hf_abcdefghijklmnopqrstuvwxyz";

  it("is saved where huggingface_hub reads it once Hugging Face accepted it, and can be removed", async () => {
    const { trainer, env } = await prepared(`echo "${HF_ACCESS_CONFIRMED}"; echo "BIELIK_PREP:FAILED:PREP_MODEL_DOWNLOAD_FAILED"; exit 1`, token);
    expect(trainer.preparation().error).toBe("PREP_MODEL_DOWNLOAD_FAILED");
    expect(hfTokenPath(env)).toBe(path.join(env.HF_HOME, "token"));
    expect(fs.readFileSync(hfTokenPath(env), "utf8")).toBe(token);
    if (process.platform !== "win32") expect(fs.statSync(hfTokenPath(env)).mode & 0o777).toBe(0o600);
    expect(hfTokenStored(env)).toBe(true);
    expect(trainer.forgetHfToken()).toBe(false);
    expect(fs.existsSync(hfTokenPath(env))).toBe(false);
  });

  it("is not saved when Hugging Face refused it", async () => {
    const { trainer, env } = await prepared(`echo "BIELIK_PREP:FAILED:PREP_MODEL_GATED"; exit 1`, token);
    expect(trainer.preparation().error).toBe("PREP_MODEL_GATED");
    expect(hfTokenStored(env)).toBe(false);
  });

  it("the preparation script writes the line the application waits for", () => {
    const script = fs.readFileSync(path.resolve(__dirname, "../../storage/bielik_prepare.py"), "utf8");
    expect(script).toContain(`ACCESS_CONFIRMED = "${HF_ACCESS_CONFIRMED.slice("BIELIK_PREP:model:".length)}"`);
    expect(script).toContain('say("model", ACCESS_CONFIRMED)');
  });
});

describe("checkpoints of the training script (user 2026-12-12: TRAIN_FAILED \"849 is not a round multiple of 3396\")", () => {
  const python = process.env.LEX_STORAGE_PYTHON ?? "python3";
  const available = spawnSync(python, ["-c", "pass"]).status === 0;
  it.skipIf(!available)("saves at a multiple of the evaluation steps whenever the best checkpoint is kept", () => {
    const script = path.resolve(__dirname, "../../storage/bielik_lora_train.py");
    const code = `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("t", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print(json.dumps([[t, *m.checkpoint_steps(t, True)] for t in (1, 50, 199, 16983, 100000)]))`;
    const run = spawnSync(python, ["-I", "-c", code, script], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    for (const [total, save, evaluate] of JSON.parse(run.stdout) as number[][]) {
      expect(save! % evaluate!, `total ${total}`).toBe(0);
      expect(evaluate).toBeLessThanOrEqual(Math.max(40, total!));
    }
  });
});

describe("batches of the training script (user 2026-12-12: 1621 h for 277 530 examples)", () => {
  const python = process.env.LEX_STORAGE_PYTHON ?? "python3";
  const available = spawnSync(python, ["-c", "pass"]).status === 0;
  const script = path.resolve(__dirname, "../../storage/bielik_lora_train.py");
  const run = (code: string, ...args: string[]) => {
    const result = spawnSync(python, ["-I", "-c", `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("t", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
${code}`, script, ...args], { encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    // The script's own progress lines (BIELIK_TRAIN:...) come before the JSON.
    return JSON.parse(args.includes("--last-line") ? result.stdout.trim().split("\n").at(-1)! : result.stdout);
  };

  it.skipIf(!available)("packs short examples together within the token budget, the same rows for a resumed run", () => {
    const { rows, again, lengths } = run(`lengths = [10, 500, 2000, 4000, 30, 30, 30, 3000] * 50
rows = m.pack_rows(lengths, 4096, 16, 7)
print(json.dumps({"rows": rows, "again": m.pack_rows(lengths, 4096, 16, 7), "lengths": lengths}))`) as { rows: number[][]; again: number[][]; lengths: number[] };
    expect(rows.flat().sort((a, b) => a - b)).toEqual(lengths.map((_, index) => index));
    for (const row of rows) {
      expect(row.length).toBeLessThanOrEqual(16);
      if (row.length > 1) expect(Math.max(...row.map((index) => lengths[index]!)) * row.length).toBeLessThanOrEqual(4096);
    }
    expect(rows.length).toBeLessThan(lengths.length / 2);
    expect(again).toEqual(rows);
  });

  it.skipIf(!available)("a resumed run keeps the options it was started with; one started before them keeps the old ones", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-options-"));
    roots.push(root);
    const result = run(`import os, types
out = sys.argv[2]
checkpoints = os.path.join(out, "checkpoints")
fresh = m.run_options(types.SimpleNamespace(out=out, resume=False, max_length=4096), True, checkpoints)
os.makedirs(os.path.join(checkpoints, "checkpoint-5"))
kept = m.run_options(types.SimpleNamespace(out=out, resume=True, max_length=2048), False, checkpoints)
os.remove(os.path.join(out, m.OPTIONS_FILE))
legacy = m.run_options(types.SimpleNamespace(out=out, resume=True, max_length=4096), True, checkpoints)
print(json.dumps({"fresh": fresh, "kept": kept, "legacy": legacy}))`, root);
    expect(result.fresh).toMatchObject({ version: 4, doubleQuant: true, optim: "adamw_bnb_8bit", tokenBudget: 4096, fit: true });
    expect(result.kept).toEqual(result.fresh);
    expect(result.legacy).toMatchObject({ doubleQuant: false, optim: "adamw_torch", tokenBudget: 0 });
  });

  it.skipIf(!available)("fits the token budget to the card's free memory, within its bounds", () => {
    const GB = 1024 ** 3;
    const result = run(`GB = 1024 ** 3
probe = ((512, 0.8 * GB), (1024, 1.1 * GB))
print(json.dumps({
  "fits": m.budget_from_probe(*probe, 5 * GB, 12 * GB, 0.2 * GB, 4096),
  "more": m.budget_from_probe(*probe, 7 * GB, 12 * GB, 0.2 * GB, 4096)[0],
  "answers": m.budget_from_probe(*probe, 5 * GB, 12 * GB, 0.2 * GB, 4096, 50000)[0],
  "none": m.budget_from_probe(*probe, 1 * GB, 12 * GB, 0.2 * GB, 4096)[0],
  "plenty": m.budget_from_probe(*probe, 40 * GB, 48 * GB, 0.2 * GB, 4096)[0]}))`) as { fits: [number, number]; more: number; answers: number; none: number; plenty: number };
    const [budget, perToken] = result.fits;
    expect(budget % 64).toBe(0);
    // What the budget's tokens cost, with the fixed part and the optimizer, stays within the free memory less the reserve.
    expect(budget * perToken + (0.8 * GB - perToken * 512) + 0.2 * GB).toBeLessThanOrEqual(5 * GB - 0.72 * GB);
    expect(budget).toBeGreaterThan(4096);
    expect(result.more).toBeGreaterThan(budget);
    expect(result.answers).toBeLessThan(budget);
    expect(result.none).toBe(256);
    expect(result.plenty).toBe(4 * 4096);
  });

  it.skipIf(!available)("counts a row's answer logits, so a row of short examples with long answers is split (user 2026-12-14: CUDA out of memory at step 1891)", () => {
    const { plain, exact } = run(`lengths = [300, 310, 320, 900, 1000, 2000]
answers = [60, 10, 200, 40, 40, 40]
print(json.dumps({"plain": m.pack_rows(lengths, 2176, 8, 7), "exact": m.pack_rows(lengths, 2176, 8, 7, answers=answers, logit_cost=1.5)}))`) as { plain: number[][]; exact: number[][] };
    const lengths = [300, 310, 320, 900, 1000, 2000];
    const answers = [60, 10, 200, 40, 40, 40];
    // Without the logits the two longer examples share a row of 2000 tokens.
    expect(plain.some((row) => row.length === 2 && row.includes(3) && row.includes(4))).toBe(true);
    for (const row of exact) {
      const width = Math.max(...row.map((index) => lengths[index]!));
      const start = Math.min(...row.map((index) => lengths[index]! - answers[index]!));
      if (row.length > 1) expect(width * row.length + 1.5 * row.length * (width - start)).toBeLessThanOrEqual(2176);
    }
    expect(exact.flat().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  const torchAvailable = available && spawnSync(python, ["-c", "import torch"]).status === 0;

  it.skipIf(!torchAvailable)("a pass that runs out of card memory is retried in halves down to single examples, with the same gradient (user 2026-12-15: 69 passes left out)", () => {
    const result = run(`import torch
torch.manual_seed(0)
class Trainer:
    def training_step(self, model, inputs, num_items_in_batch=None):
        mask = inputs["attention_mask"]
        # A card that holds at most 6 tokens a pass; a row of more than 6 real tokens never fits.
        if inputs["input_ids"].numel() > 6:
            # Half a backward done before the memory runs out: partial gradients left behind.
            (model.weight.sum() * 0.5).backward()
            raise torch.cuda.OutOfMemoryError("CUDA out of memory")
        out = model(inputs["input_ids"].float().unsqueeze(-1)).squeeze(-1)
        loss = ((out - inputs["labels"].float()) ** 2 * mask).sum() / num_items_in_batch
        loss.backward()
        return loss.detach()
Answer = m.answer_loss_trainer(Trainer, torch)
ids = torch.tensor([[1, 2, 0, 0], [3, 4, 5, 0], [6, 7, 0, 0], [8, 9, 10, 11]])
mask = (ids > 0).long()
inputs = {"input_ids": ids, "attention_mask": mask, "labels": ids * 2}
def grad(trainer_class, inputs):
    torch.manual_seed(0)
    model = torch.nn.Linear(1, 1)
    loss = trainer_class().training_step(model, inputs, num_items_in_batch=int(mask.sum()))
    return float(loss), [float(model.weight.grad), float(model.bias.grad)]
class Whole(Trainer):
    pass
def whole_step(self, model, inputs, num_items_in_batch=None):
    out = model(inputs["input_ids"].float().unsqueeze(-1)).squeeze(-1)
    loss = ((out - inputs["labels"].float()) ** 2 * inputs["attention_mask"]).sum() / num_items_in_batch
    loss.backward()
    return loss.detach()
Whole.training_step = whole_step
expected = grad(Whole, inputs)
got = grad(Answer, inputs)
print(json.dumps({"expected": expected, "got": got, "split": Answer.oom_split, "skipped": Answer.oom_skipped}))`, "--last-line") as { expected: [number, number[]]; got: [number, number[]]; split: number; skipped: number };
    // Equal up to float32 rounding (the parts are summed in another order).
    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6 * Math.max(1, Math.abs(b)));
    close(result.got[0], result.expected[0]);
    close(result.got[1][0]!, result.expected[1][0]!);
    close(result.got[1][1]!, result.expected[1][1]!);
    expect(result.split).toBe(1);
    expect(result.skipped).toBe(0);
  });

  it.skipIf(!torchAvailable)("only an example that does not fit even alone is left out, and too many of them stop the run", () => {
    const result = run(`import torch
class Trainer:
    def training_step(self, model, inputs, num_items_in_batch=None):
        if int(inputs["attention_mask"].sum(dim=1).max()) > 3:
            raise torch.cuda.OutOfMemoryError("CUDA out of memory")
        return torch.tensor(1.0)
Answer = m.answer_loss_trainer(Trainer, torch)
model = torch.nn.Linear(1, 1)
ids = torch.tensor([[1, 2, 0, 0], [3, 4, 5, 6], [7, 0, 0, 0], [8, 9, 10, 0]])
inputs = {"input_ids": ids, "attention_mask": (ids > 0).long(), "labels": ids}
Answer.oom_limit = 1
loss = float(Answer().training_step(model, inputs))
try:
    Answer().training_step(model, inputs)
    stopped = False
except torch.cuda.OutOfMemoryError:
    stopped = True
print(json.dumps({"loss": loss, "skipped": Answer.oom_skipped, "stopped": stopped}))`, "--last-line") as { loss: number; skipped: number; stopped: boolean };
    // The example of four tokens left out; the first alone (1.0) and the last two together (1.0) learned.
    expect(result.loss).toBe(2);
    expect(result.skipped).toBe(2);
    expect(result.stopped).toBe(true);
  });

  it.skipIf(!available)("the evaluation takes the loss alone, so an answer computed in chunks does not stop the run (user 2026-12-23: 'NoneType' object is not subscriptable at step 2824)", () => {
    // Stand-ins for torch and transformers' Trainer: prediction_step reads outputs[1:] as the real one does.
    const result = run(`import contextlib, types
class OutOfMemoryError(Exception):
    pass
torch = types.ModuleType("torch"); torch.nn = types.ModuleType("torch.nn"); torch.nn.functional = types.ModuleType("torch.nn.functional")
torch.cuda = types.SimpleNamespace(OutOfMemoryError=OutOfMemoryError, empty_cache=lambda: None)
torch.no_grad = contextlib.nullcontext
sys.modules.update({"torch": torch, "torch.nn": torch.nn, "torch.nn.functional": torch.nn.functional})
class Loss(float):
    def detach(self): return self
    def mean(self): return self
class Trainer:
    def _prepare_inputs(self, inputs): return inputs
    def compute_loss_context_manager(self): return contextlib.nullcontext()
    def prediction_step(self, model, inputs, prediction_loss_only, ignore_keys=None):
        loss, outputs = self.compute_loss(model, inputs, return_outputs=True)
        return loss, outputs[1:], None
Answer = m.answer_loss_trainer(Trainer, torch)
fails = {"left": 0}
def compute_loss(self, model, inputs, return_outputs=False, num_items_in_batch=None):
    if fails["left"] > 0:
        fails["left"] -= 1
        raise OutOfMemoryError()
    return (Loss(1.5), None) if return_outputs else Loss(1.5)
Answer.compute_loss = compute_loss
plain = Answer().prediction_step(None, {}, True)
fails["left"] = 1
retried = Answer().prediction_step(None, {}, True)
fails["left"] = 2
skipped = Answer().prediction_step(None, {}, True)
print(json.dumps({"plain": plain, "retried": retried, "skipped": skipped}))`, "--last-line");
    expect(result).toEqual({ plain: [1.5, null, null], retried: [1.5, null, null], skipped: [null, null, null] });
  });

  it("leaves out examples longer than the budget instead of sending them to the card whole", () => {
    const text = fs.readFileSync(script, "utf8");
    expect(text).toContain('say("SKIPPED_OVER_BUDGET"');
    expect(text).toContain("FIT_RESERVE_BYTES = 1.1 * 1024**3");
  });

  it("evaluates one example at a time and loads with nested quantization", () => {
    const text = fs.readFileSync(script, "utf8");
    expect(text).toContain("per_device_eval_batch_size=1");
    expect(text).toContain('bnb_4bit_use_double_quant=options["doubleQuant"]');
    expect(text).toContain("logits_to_keep=keep");
  });
});
