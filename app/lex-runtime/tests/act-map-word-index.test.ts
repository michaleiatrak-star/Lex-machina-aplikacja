import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { requiredStems, wordIndex } from "../src/act-map-resolver.js";
import { fold } from "../src/domain-module-map.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const GAP = "(?:\\s+[a-z]+){0,1}\\s+";
const PATTERNS = [
  new RegExp(`(?<![a-z])czas[a-z]*${GAP}prac[a-z]*`, "u"),
  new RegExp(`(?<![a-z])dzialaln[a-z]*${GAP}gospodarc[a-z]*`, "u"),
  /(?<![a-z])(?:zachowe|zachowk)[a-z]{0,3}(?![a-z])/u,
  /(?<![a-z])(?:odszkodowani)[a-z]{0,3}(?![a-z])/u,
  // Another shape: run on every text.
  /(?<![a-z])pod[a-z]+ dochod|vat/u
];

// The index only leaves out the texts a pattern cannot match: what it finds is what reading all of them finds.
it("finds the same modules as reading every module", () => {
  const texts = fs.readdirSync(CORPUS).filter((name) => /^dr-0[2-6]/u.test(name)).flatMap((name) => {
    const dir = path.join(CORPUS, name, "modules");
    return fs.readdirSync(dir).filter((file) => file.endsWith(".md")).map((file) => fold(fs.readFileSync(path.join(dir, file), "utf8")));
  });
  const candidates = wordIndex(texts);
  for (const pattern of PATTERNS) {
    const all = texts.flatMap((text, index) => (pattern.test(text) ? [index] : []));
    expect(all.length).toBeGreaterThan(0);
    expect(candidates(pattern).filter((index) => pattern.test(texts[index]!))).toEqual(all);
  }
  expect(PATTERNS.map((pattern) => requiredStems(pattern))).toEqual([[["czas"], ["prac"]], [["dzialaln"], ["gospodarc"]], [["zachowe", "zachowk"]], [["odszkodowani"]], null]);
}, 60_000);
