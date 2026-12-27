import path from "node:path";
import { describe, expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { skillModules } from "../src/skill-module-map.js";

const registry = new LexSkillRegistry(path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const read = (text: string) => skillModules(registry, "pisma-proste-v2", { text }).map((entry) => entry.resource).join("\n");

describe("a simple letter reads the schema and the modules of its own kind (27 kinds checked 2026-12-27)", () => {
  it.each(["Napisz ostateczne przedsądowe wezwanie do zapłaty", "Napisz wniosek o interpretację podatkową do Dyrektora KIS o ulgę mieszkaniową"])("no consumer credit: %s", (text) => {
    expect(read(text)).not.toMatch(/kredyt-konsumencki/u);
  });
  it("the credit module stays with the free-credit sanction", () => {
    expect(read("Napisz oświadczenie o sankcji kredytu darmowego do banku")).toMatch(/kredyt-konsumencki-SKD[\s\S]*SPM-skd/u);
  });
  it("a final demand keeps its own schema; a tax request does not get it", () => {
    expect(read("Napisz ostateczne przedsądowe wezwanie do zapłaty")).toContain("SPE-ostateczne");
    expect(read("Napisz wniosek o interpretację podatkową do Dyrektora KIS")).not.toContain("SPE-ostateczne");
  });
  it("a request to restore a time limit comes first, with the schema of the act that was late", () => {
    const modules = read("Napisz wniosek o przywrócenie terminu do złożenia sprzeciwu od nakazu zapłaty");
    expect(modules).toMatch(/^JUR:pisma-proste-sph-inne\nJUR:pisma-proste-spa-sprzeciw/u);
    expect(read("Napisz wniosek o przywrócenie terminu")).not.toContain("spa-sprzeciw");
  });
  it.each(["Napisz zarzuty od nakazu zapłaty", "Napisz wniosek o nadanie klauzuli wykonalności", "Napisz wniosek o uzasadnienie wyroku", "Napisz wniosek o zabezpieczenie roszczenia", "Napisz skargę na czynności komornika"])("court fee: %s", (text) => {
    expect(read(text)).toContain("m6-oplaty");
  });
  it("a demand between traders reads no court fees, though its contract names a court and a fee", () => {
    expect(read("Napisz wezwanie do zapłaty. Umowa: opłata abonamentowa 200 zł, spory rozstrzyga sąd, termin zawity reklamacji 14 dni.")).not.toMatch(/oplaty|terminy-procesowe/u);
  });
});
