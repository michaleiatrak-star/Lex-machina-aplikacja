import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFlashRouting, rankDomains } from "../src/domain-module-map.js";
import { LexSkillRegistry } from "../src/registry.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();
const rows = parseFlashRouting(fs.readFileSync(path.join(CORPUS, "prawo-polskie-v2/SKILL.md"), "utf8"));
const first = (question: string) => rankDomains(registry, rows, question)[0]?.skill.slice(0, 5) ?? null;

// Zlecenie is a KC contract (DR-02, mod-KC-zlecenie-uslugi); employment status and the hourly rate are DR-04.
describe("umowa zlecenia: DR-02 cywilnie, DR-04 pracowniczo", () => {
  it.each([
    ["Zleceniodawca wypowiedział mi umowę zlecenia bez powodu, co mi przysługuje?", "dr-02"],
    ["Przeanalizuj umowę zlecenia, którą mam podpisać", "dr-02"],
    ["Czy umowa zlecenia to stosunek pracy?", "dr-04"],
    ["Ile wynosi minimalna stawka godzinowa na zleceniu?", "dr-04"]
  ])("%s -> %s", (question, domain) => {
    expect(first(question)).toBe(domain);
  });
});
