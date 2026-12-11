import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { courtGenitive, mechanicsExamples } from "../src/bielik-mechanics.js";
import { CONDITIONAL_CHECKPOINTS, evaluateCheckpointOutput } from "../src/process-checkpoint-contract.js";
import type { ProcessPleadingCheckpoint } from "../src/process-pleading-state.js";

function library(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-mech-"));
  const db = new DatabaseSync(path.join(dir, "case-law.sqlite"));
  db.exec("CREATE TABLE documents (id TEXT PRIMARY KEY, card TEXT)");
  const insert = db.prepare("INSERT INTO documents VALUES (?, ?)");
  const courts = ["Sąd Najwyższy", "Naczelny Sąd Administracyjny", "Sąd Apelacyjny w Krakowie", "Wojewódzki Sąd Administracyjny w Gliwicach"];
  for (let n = 1; n <= 400; n += 1) {
    insert.run(`c${n}`, JSON.stringify({
      court: courts[n % 4], date: `2021-0${1 + (n % 9)}-1${n % 10}`, signatures: [`I ACa ${n}/21`], kind: n % 3 ? "wyrok" : "postanowienie",
      summary: `Teza ${n}. Sąd ocenia wiarygodność dowodu z dokumentu prywatnego na tle całego materiału sprawy, a nie w oderwaniu od niego, numer ${n}.`
    }));
  }
  db.close();
  return dir;
}

describe("Learning the mechanics of work", () => {
  const examples = [...mechanicsExamples(library(), { hardgate: 60, verify: 200, steps: 300 })];
  const family = (name: string) => examples.filter(([key]) => key.startsWith(`mech:${name}:`));

  it("hard gate: nothing from memory, the reading tool, NIEWERYFIKOWANE until read", () => {
    expect(family("hardgate")).toHaveLength(60);
    for (const [, example] of family("hardgate")) {
      const answer = example.messages[2]!.content;
      expect(answer).toMatch(/^Nie podam .* z pamięci/u);
      expect(answer).toContain("⚠️ [NIEWERYFIKOWANE]");
      expect(answer).not.toMatch(/Dz\.\s?U\.\s*(?:z\s*)?\d{4}/u);
    }
  });

  it("verification contract: FOUND only with the same date, NOT_FOUND for another, OUT_OF_SCOPE for no hits, NSA/WSA copy without promotion", () => {
    const rows = family("verify").map(([, example]) => ({ user: example.messages[1]!.content, row: example.messages[2]!.content.split("\n")[2]! }));
    expect(rows.length).toBeGreaterThan(100);
    const results = new Set(rows.map(({ row }) => row.split("|")[5]!.trim().split(" ")[0]));
    expect(results).toEqual(new Set(["FOUND", "NOT_FOUND", "OUT_OF_SCOPE", "🟨"]));
    for (const { user, row } of rows) {
      const cells = row.split("|").map((cell) => cell.trim());
      if (cells[5] === "FOUND") {
        expect(cells[3]).toBe(cells[4]);
        expect(cells[8]).toMatch(/^(?:wyrok|postanowienie|uchwała) (?:Sądu|Naczelnego|Wojewódzkiego) .* z dnia \d{1,2} \p{L}+ \d{4} r\., /u);
        expect(user).not.toContain("kopii indeksu");
      }
      if (cells[5] === "NOT_FOUND") expect(cells[3]).not.toBe(cells[4]);
      if (cells[5]!.startsWith("🟨")) expect(user).toMatch(/Administracyjn/u);
      if (cells[5] !== "FOUND") expect(cells[8]).toMatch(/^brak/u);
    }
    expect(courtGenitive("Sąd Okręgowy w Łodzi")).toBe("Sądu Okręgowego w Łodzi");
    expect(courtGenitive("Trybunał Konstytucyjny")).toBeNull();
  });

  it("steps: every answer passes the application's own check of that step", () => {
    const steps = family("steps");
    expect(steps.length).toBeGreaterThan(250);
    for (const [, example] of steps) {
      const checkpoint = /etap \S+, tryb CHECKPOINT\n# CHECKPOINT (\S+)/u.exec(example.messages[0]!.content)![1] as ProcessPleadingCheckpoint;
      const answer = example.messages[2]!.content;
      if (answer.startsWith(`[${checkpoint}] ▶ BIEŻĄCY`)) {
        expect(CONDITIONAL_CHECKPOINTS.has(checkpoint)).toBe(false);
        expect(answer).toContain("N/A niedozwolone");
      } else if (answer.includes("N/A —")) {
        expect(evaluateCheckpointOutput(checkpoint, answer).notApplicable).toBeTruthy();
      } else if (checkpoint === "CP-ATAK") {
        expect(evaluateCheckpointOutput(checkpoint, answer)).toMatchObject({ result: "PASS" });
      } else {
        expect(answer).toContain("STATUS PISMA: ⚠️ DRAFT");
        expect(evaluateCheckpointOutput("CP-PEER", answer).missing.filter((item) => item.startsWith("ST-FINAL"))).toEqual([]);
      }
    }
  });
});
