import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configureJurisdiction, setActiveCountry } from "../src/jurisdiction.js";
import { LegalCorpusToolRuntime } from "../src/legal-corpus-tool-runtime.js";
import { LexSkillRegistry } from "../src/registry.js";

const ROOT = path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana");

describe("the corpus is valid under every legal system (user 2026-12-24)", () => {
  afterEach(() => configureJurisdiction(null));

  // The router names two modules of Polish domain skills: with another country chosen they are not
  // offered, and the application did not start and refused skill updates.
  it.each(["PL", "RW", "DE"])("no missing declarations: %s", (country) => {
    configureJurisdiction(fs.mkdtempSync(path.join(os.tmpdir(), "lex-jur-")));
    const registry = new LexSkillRegistry(ROOT);
    registry.scan();
    setActiveCountry(ROOT, country);
    expect(registry.validateDeclarations()).toEqual([]);
  });

  it("a module that is not in the corpus at all is still reported", () => {
    configureJurisdiction(fs.mkdtempSync(path.join(os.tmpdir(), "lex-jur-")));
    const registry = new LexSkillRegistry(ROOT);
    registry.scan();
    setActiveCountry(ROOT, "RW");
    const router = registry.get("prawny-router-v3")!;
    const before = router.frontmatter.required_modules ?? [];
    router.frontmatter.required_modules = ["dr-03-prawo-karne-wykroczenia-egzekucja/modules/nie-ma-takiego.md"];
    expect(registry.validateDeclarations()).toHaveLength(1);
    router.frontmatter.required_modules = before;
  });

  it("a Polish module asked for under Rwanda gives Rwanda's domain of the same number; the router's keys give its modules", async () => {
    configureJurisdiction(fs.mkdtempSync(path.join(os.tmpdir(), "lex-jur-")));
    const registry = new LexSkillRegistry(ROOT);
    registry.scan();
    const read = async (skill: string, file: string) =>
      JSON.parse((await new LegalCorpusToolRuntime(registry).runTools([{ id: "1", name: "read_legal_resource", input: { skill, path: file } }]))[0]!.content) as Record<string, string>;
    const polish = "dr-03-prawo-karne-wykroczenia-egzekucja/modules/mod-KW-kodeks-wykroczen.md";

    setActiveCountry(ROOT, "RW");
    for (const [skill, file] of [["prawny-router-v3", polish], [polish.split("/")[0]!, "modules/mod-KW-kodeks-wykroczen.md"]] as const) {
      const answer = await read(skill, file);
      expect(answer.path).toMatch(/rw-03-[^/]+\/SKILL\.md$/u);
      expect(answer.counterpartOf).toContain("mod-KW-kodeks-wykroczen.md");
    }
    expect((await read("prawny-router-v3", "JUR:kwalifikator-karny")).path).toMatch(/rw-03-[^/]+\/modules\/mod-KK-kwalifikator-karnomaterialny\.md$/u);
    expect((await read("prawny-router-v3", "JUR:kontroler-kompletnosci")).path).toMatch(/prawo-rwandyjskie\/krajowe\/kontroler-kompletnosci\.md$/u);

    setActiveCountry(ROOT, "PL");
    expect((await read("prawny-router-v3", "JUR:kwalifikator-karny")).path).toContain("mod-KK-kwalifikator-karnomaterialny.md");
    const own = await read(polish.split("/")[0]!, "modules/mod-KW-kodeks-wykroczen.md");
    expect(own.path).toContain("mod-KW-kodeks-wykroczen.md");
    expect(own.counterpartOf).toBeUndefined();
  });
});
