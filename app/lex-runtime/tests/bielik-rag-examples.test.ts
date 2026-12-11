import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ragExamples } from "../src/bielik-rag-examples.js";
import { forgettingDue, outdatedDue } from "../src/bielik-training.js";
import { learnedSummary, recordLearned, trainingLedger } from "../src/bielik-learned.js";

const rule = (n: number, word: string) =>
  `Art. ${n}. 1. Przedsiębiorca prowadzący działalność ${word} obowiązany jest prowadzić dokumentację zgodnie z przepisami niniejszej ustawy w terminie ${n} dni. 2. Organ nadzoru może nałożyć karę pieniężną na podmiot, który nie dopełnia obowiązku określonego w ust. 1, w wysokości do ${n * 1000} złotych.`;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-rag-ex-"));
  const core = path.join(root, "core-law");
  fs.mkdirSync(core);
  const acts: Record<string, unknown> = {};
  for (let a = 1; a <= 6; a += 1) {
    const eli = `DU/2024/${a}`;
    const articles: Record<string, string> = {};
    for (let n = 1; n <= 40; n += 1) articles[String(n)] = rule(n, ["gospodarczą", "rolniczą", "leczniczą", "transportową", "budowlaną", "farmaceutyczną"][a - 1]!);
    fs.writeFileSync(path.join(core, `act-${a}.json`), JSON.stringify({ eli, title: `Ustawa o sprawie ${a}`, fetchedAt: "2026-12-01T00:00:00Z", articles, articleOrder: Object.keys(articles) }));
    acts[eli] = a === 2 ? { amendmentsAfter: [{ eli: "DU/2025/9", title: "Nowelizacja", promulgation: "2025-03-01" }] } : {};
  }
  fs.writeFileSync(path.join(core, "index.json"), JSON.stringify({ acts }));
  const caseLaw = path.join(root, "case-law");
  fs.mkdirSync(caseLaw);
  const db = new DatabaseSync(path.join(caseLaw, "case-law.sqlite"));
  db.exec("CREATE TABLE documents (id TEXT PRIMARY KEY, card TEXT)");
  const insert = db.prepare("INSERT INTO documents VALUES (?, ?)");
  for (let n = 1; n <= 120; n += 1) {
    const court = n % 2 ? "Naczelny Sąd Administracyjny" : "Sąd Najwyższy";
    insert.run(`d${n}`, JSON.stringify({ court, date: "2023-05-10", signatures: [`II FSK ${n}/23`], kind: n % 3 ? "wyrok" : "uchwała", summary: `Teza ${n}. Organ podatkowy nie może odmówić stronie wglądu w akta postępowania prowadzonego w sprawie numer ${n}, jeżeli strona wykazała interes prawny w terminie.` }));
  }
  db.close();
  return { core, caseLaw };
}

describe("Learning to use the RAG", () => {
  it("ACTS: passages from the consolidated texts, the golden one cited with its date, a fifth without an answer", () => {
    const { core, caseLaw } = fixture();
    const examples = [...ragExamples("ACTS", core, caseLaw, 60)];
    expect(examples.length).toBeGreaterThan(20);
    expect(examples.every(([key]) => key.startsWith("rag:DU/"))).toBe(true);
    let abstained = 0;
    for (const [, example] of examples) {
      const [, user, assistant] = example.messages;
      expect(user!.content).toContain("# LOKALNE TEKSTY USTAW");
      expect(user!.content).not.toContain("# ORZECZENIA");
      if (assistant!.content.startsWith("Żaden")) {
        abstained += 1;
        expect(assistant!.content).toContain("search_core_law");
        continue;
      }
      expect(assistant!.content).toMatch(/^Tę kwestię reguluje art\. \d+ Ustawa o sprawie \d \(DU\/2024\/\d\), tekst z ELI z dnia 2026-12-01:/u);
      const quote = /„([^”]+)”/u.exec(assistant!.content)![1]!;
      expect(user!.content).toContain(quote);
    }
    expect(abstained / examples.length).toBeGreaterThan(0.05);
    expect(abstained / examples.length).toBeLessThan(0.4);
    // The act amended after its t.j.: the answer keeps the caution.
    const amended = examples.find(([key, example]) => key.startsWith("rag:DU/2024/2#") && !example.messages[2]!.content.startsWith("Żaden"));
    expect(amended?.[1].messages[2]!.content).toContain("UWAGA: nowelizacje po tekście jednolitym (1)");
  });

  it("ALL: also rulings and resolutions, an NSA card marked as a CBOSA copy to verify", () => {
    const { core, caseLaw } = fixture();
    const examples = [...ragExamples("ALL", core, caseLaw, 40)];
    const rulings = examples.filter(([key]) => key.startsWith("rag:case:"));
    expect(rulings.length).toBeGreaterThan(5);
    const nsa = rulings.find(([, example]) => example.messages[2]!.content.startsWith("Takie stanowisko zajął Naczelny Sąd Administracyjny"));
    expect(nsa?.[1].messages[2]!.content).toContain("verify_case_reference");
    expect(nsa?.[1].messages[1]!.content).toContain("(kopia z CBOSA)");
    expect([...ragExamples("OFF", core, caseLaw)]).toEqual([]);
  });
});

describe("Automatic forgetting and learning tracks", () => {
  it("rebuilds when the adapter holds rulings, after many runs, or with many outdated articles", () => {
    expect(forgettingDue({ caseLaw: 200000, runsSinceRebuild: 0 }, "LAW")).toBe("CASE_LAW_TO_RAG");
    expect(forgettingDue({ caseLaw: 200000, runsSinceRebuild: 0 }, "ROUTING")).toBeNull();
    expect(forgettingDue({ caseLaw: 0, runsSinceRebuild: 5 }, "LAW")).toBe("MANY_RUNS");
    expect(forgettingDue({ caseLaw: 0, runsSinceRebuild: 2 }, "BOTH")).toBeNull();
    expect(outdatedDue({ changed: 2000, repealed: 1100 }, 100000)).toBe(true);
    expect(outdatedDue({ changed: 400, repealed: 100 }, 100000)).toBe(false);
    expect(outdatedDue({ changed: 20, repealed: 5 }, 300)).toBe(true);
  });

  it("keeps routing apart from the law and counts the runs since a rebuild", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-tracks-"));
    const base = "speakleash/Bielik-11B-v3.2-Instruct";
    expect(trainingLedger(base, "LAW")).toBe(base);
    expect(trainingLedger(base, "BOTH")).toBe(base);
    expect(trainingLedger(base, "ROUTING")).not.toBe(base);
    const run = (name: string, rebuild: boolean) => {
      const dir = path.join(root, name);
      fs.mkdirSync(path.join(dir, "dataset"), { recursive: true });
      fs.writeFileSync(path.join(dir, "dataset", "learned-keys.tsv"), `f-${name}\tDU/1#1\tc-${name}\n`);
      fs.mkdirSync(path.join(dir, "lora"));
      fs.writeFileSync(path.join(dir, "lora.complete"), "");
      recordLearned(root, base, dir, path.join(dir, "lora"), undefined, rebuild);
    };
    run("r1", true);
    run("r2", false);
    run("r3", false);
    expect(learnedSummary(root, base).runsSinceRebuild).toBe(2);
    run("r4", true);
    expect(learnedSummary(root, base).runsSinceRebuild).toBe(0);
    expect(learnedSummary(root, trainingLedger(base, "ROUTING")).runs).toBe(0);
  });
});
