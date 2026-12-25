import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configureJurisdiction, corpusSkillDirectories, inactiveCorpusFolders, setActiveCountry } from "../src/jurisdiction.js";
import { LegalCorpusToolRuntime } from "../src/legal-corpus-tool-runtime.js";
import { jurisdictionServerIds } from "../src/lex-mcp-connectors.js";
import { closeNationalLaw, followJurisdiction, nationalLawStore } from "../src/national-rag/index.js";
import { claudeCorpusArgs } from "../src/providers/account-session.js";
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

  // User 2026-12-25: "czy przełączanie na inną jurysdykcję (...) zostawia tylko to, co jest aktywne?"
  it("a switch in either direction leaves the modules, connectors, law copy and downloads of the chosen country alone", () => {
    const settings = fs.mkdtempSync(path.join(os.tmpdir(), "lex-jur-"));
    configureJurisdiction(settings);
    process.env.LEX_NATIONAL_LAW_DIR = path.join(settings, "law");
    const registry = new LexSkillRegistry(ROOT);
    registry.scan();
    const folders = corpusSkillDirectories(ROOT).map((directory) => path.basename(directory));
    const offered = () => folders.filter((name) => registry.get(name));
    try {
      for (const country of ["PL", "RW", "PL", "RW", "DE", "PL"]) {
        setActiveCountry(ROOT, country);
        followJurisdiction();
        const names = offered(), closed = inactiveCorpusFolders(ROOT);
        expect([country, names.some((name) => name.startsWith("dr-")), names.includes("prawo-polskie-v2")]).toEqual([country, country === "PL", country === "PL"]);
        expect([country, names.some((name) => name.startsWith("rw-")), names.includes("prawo-rwandyjskie")]).toEqual([country, country === "RW", country === "RW"]);
        expect(names).toContain("pisma-procesowe-v3");
        // The account model's own file tools: the other countries' folders are closed.
        expect(closed.some((folder) => /^(?:dr-|prawo-polskie)/u.test(folder))).toBe(country !== "PL");
        expect(closed.some((folder) => folder.startsWith("jurysdykcje/rwanda/"))).toBe(country !== "RW");
        expect(closed).not.toContain("shared");
        expect(claudeCorpusArgs("s", "m.json", [], undefined, false, true, closed).join(" ").includes("Read(./dr-02-")).toBe(country !== "PL");
        
        expect(jurisdictionServerIds(ROOT).length > 0).toBe(country === "PL");
        expect(nationalLawStore()?.status().country ?? null).toBe(country === "RW" ? "RW" : null);
        expect(nationalLawStore("RW")!.status().running).toBe(country === "RW");
      }
    } finally {
      closeNationalLaw();
      delete process.env.LEX_NATIONAL_LAW_DIR;
    }
  });
});
