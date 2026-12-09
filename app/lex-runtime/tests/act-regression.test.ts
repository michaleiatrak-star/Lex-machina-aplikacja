import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveActs } from "../src/act-identity.js";
import { REFERENCE, unglue } from "../src/case-law-selection.js";

/**
 * A frozen sample of the acts recognised for provisions: 90 passages of CBOSA, SP and EUREKA
 * documents (2026-12-09, from parts of the copies never used while tuning the rules). Any change
 * of a rule shows here as the references whose act changed; review them, then accept with
 * LEX_UPDATE_ACT_SAMPLE=1 npx vitest run tests/act-regression.test.ts
 */
type Case = { id: string; text: string; expected?: string[] };

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/act-regression.json");
const cases = JSON.parse(fs.readFileSync(file, "utf8")) as Case[];

function recognised(text: string): string[] {
  const plain = unglue(text).replace(/\s+/gu, " ");
  const refs = [...plain.matchAll(new RegExp(REFERENCE.source, REFERENCE.flags))];
  const acts = resolveActs(plain, refs.map((match) => [match.index, match.index + match[0].length] as const));
  return refs.map((match, i) => `${match[0]} => ${acts[i]?.act ?? "-"} (${acts[i]?.source ?? "-"})`);
}

describe("acts recognised in a frozen sample (regression)", () => {
  if (process.env.LEX_UPDATE_ACT_SAMPLE) {
    it("rewrites the expected acts", () => {
      fs.writeFileSync(file, `${JSON.stringify(cases.map((item) => ({ ...item, expected: recognised(item.text) })), null, 1)}\n`);
    });
    return;
  }

  it("holds 90 passages with their expected acts", () => {
    expect(cases).toHaveLength(90);
    expect(cases.every((item) => Array.isArray(item.expected) && item.expected.length > 0)).toBe(true);
  });

  it("recognises the same act for every reference", () => {
    const changed = cases.flatMap((item) => {
      const now = recognised(item.text);
      return now.flatMap((line, i) => (line === item.expected![i] ? [] : [`${item.id}: ${item.expected![i] ?? "(brak)"}  ->  ${line}`]))
        .concat(now.length < item.expected!.length ? [`${item.id}: references lost ${item.expected!.length - now.length}`] : []);
    });
    expect(changed).toEqual([]);
  });
});
