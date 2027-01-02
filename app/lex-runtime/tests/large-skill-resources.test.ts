import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  contractAutomaticModules,
  contractDocumentKind,
  contractWorkflowResources,
  declaredLargeSkillResources,
  extraFilesCeiling,
  pleadingStepResources,
  type PleadingFacts
} from "../src/large-skill-resources.js";
import { loadCheckpointResources } from "../src/process-checkpoint-contract.js";
import { LexSkillRegistry } from "../src/registry.js";
import { skillModules } from "../src/skill-module-map.js";
import { laterWorkflowStep } from "../src/step-resources.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const names = (items: Array<{ resource: string }>) => items.map((item) => item.resource.replace(/^.*\//u, "").replace(/\.md$/u, ""));
const facts = (request: string, more: Partial<PleadingFacts> = {}): PleadingFacts => ({ request, text: request, documents: 1, opponentPleading: false, ...more });
const step = (checkpoint: Parameters<typeof pleadingStepResources>[0], request: string, more: Partial<PleadingFacts> = {}) =>
  names(pleadingStepResources(checkpoint, facts(request, more)).map((resource) => ({ resource })));

describe("the files the contract and pleading skills read at their steps", () => {
  it("every declared file exists in the corpus", () => {
    for (const item of declaredLargeSkillResources()) {
      const file = registry.resolveResource(item.skill, item.resource);
      expect(file && fs.existsSync(file), item.resource).toBeTruthy();
    }
  });

  it("each kind of document gets its own generator and the law that generator starts from", () => {
    const cases: Array<[string, string, string, string | null]> = [
      ["Napisz regulamin sklepu internetowego.", "TERMS", "generator-regulaminu", "JUR:umowy-shared-abusive-clauses"],
      ["Przygotuj uchwałę zgromadzenia wspólników.", "RESOLUTION", "generator-dokumentow-korporacyjnych", "JUR:umowy-essentialia-regulaminy-i-korporacyjne"],
      ["Przygotuj umowę spółki z o.o.", "FOUNDING", "generator-dokumentow-korporacyjnych", "JUR:umowy-fa-founders-dokumenty-zalozycielskie"],
      ["Sporządź pełnomocnictwo do zawarcia umowy sprzedaży.", "PROXY", "generator-dokumentow-korporacyjnych", "JUR:umowy-essentialia-regulaminy-i-korporacyjne"],
      ["Napisz regulamin pracy dla firmy.", "HR", "generator-dokumentow-hr-rodo", "JUR:umowy-j21-rodo-archiwizacja-regulaminy"],
      ["Napisz politykę prywatności.", "PRIVACY", "generator-dokumentow-hr-rodo", "JUR:umowy-j21-rodo-archiwizacja-regulaminy"],
      ["Napisz politykę wykorzystania AI w firmie.", "AI_POLICY", "generator-dokumentow-hr-rodo", "doktryna-uzupelnienie"],
      ["Zgodnie z uchwałą zarządu przygotuj umowę najmu lokalu.", "CONTRACT", "generator-umowy", null],
      ["Napisz umowę o pracę z okresem wypowiedzenia i regulaminem pracy w załączniku.", "CONTRACT", "generator-umowy", null]
    ];
    for (const [request, kind, workflow, law] of cases) {
      expect(contractDocumentKind(request), request).toBe(kind);
      for (const checkpoint of ["AU-GENCORE", "AU-GENBUILD"] as const) {
        const got = names(contractWorkflowResources("DRAFT", checkpoint, request));
        expect(got[0], `${request} ${checkpoint}`).toBe(workflow);
        if (law) expect(got, `${request} ${checkpoint}`).toContain(law);
      }
    }
    expect(contractDocumentKind("Napisz wypowiedzenie umowy najmu.")).toBe("NOTICE");
    expect(contractWorkflowResources("DRAFT", "AU-GENBUILD", "Napisz wypowiedzenie umowy najmu.")).toEqual([]);
  });

  it("a correction reads the correction's workflow, the golden rules and the law of the document", () => {
    const whole = names(contractWorkflowResources("REDACTION", "AU-GENBUILD", "Popraw regulamin sklepu."));
    expect(whole).toEqual(expect.arrayContaining(["korekta-umowy", "style-format-generowania", "mod-shared-zlote-reguly", "JUR:umowy-shared-abusive-clauses"]));
    expect(names(contractWorkflowResources("REDACTION", "AU-GENBUILD", "Popraw § 5."))[0]).toBe("popraw-fragment");
  });

  it("an analysis opens the triage, the opponent's view and the cross-reference check on their signal only", () => {
    expect(names(contractWorkflowResources("ANALYSIS", "AU-F0", "Czy mogę to podpisać?"))).toEqual(["triage-szybki"]);
    expect(names(contractWorkflowResources("ANALYSIS", "AU-D", "Co druga strona może zarzucić?"))).toEqual(["ocena-drugiej-strony"]);
    const attack = ["atak-na-regulamin", "JUR:umowy-atak-na-regulamin-podstawy"];
    for (const request of ["Zaatakuj regulamin sklepu.", "Czy ten regulamin się obroni przed UOKiK?", "Red team regulaminu"]) expect(names(contractWorkflowResources("ANALYSIS", "AU-D", request))).toEqual(attack);
    expect(names(contractWorkflowResources("ANALYSIS", "AU-D", "Co można tu zarzucić?", "# Regulamin sklepu\n§ 1\nCennik."))).toEqual(attack);
    expect(contractWorkflowResources("ANALYSIS", "AU-D", "Oceń regulamin.")).toEqual([]);
    const long = Array.from({ length: 18 }, (_, index) => `§ ${index + 1}\nTreść postanowienia.`).join("\n");
    expect(names(contractWorkflowResources("ANALYSIS", "AU-D", "Oceń umowę.", long))).toEqual(["weryfikacja-spojnosci-odeslan"]);
    for (const checkpoint of ["AU-F0", "AU-D", "AU-GENBUILD"] as const) expect(contractWorkflowResources("ANALYSIS", checkpoint, "Oceń umowę najmu.", "§ 1\nCzynsz.")).toEqual([]);
  });

  it("„wczytuj AUTOMATYCZNIE” modules follow the contract's words", () => {
    expect(names(contractAutomaticModules("Kara umowna wynosi 5% wynagrodzenia."))).toEqual(["JUR:umowy-shared-orzecznictwo-umow", "mod-shared-economic"]);
    expect(contractAutomaticModules("Strony oświadczają, że się znają.")).toEqual([]);
    const modules = (text: string) => names(skillModules(registry, "analizator-umow-v1", { text, stage: null }));
    expect(modules("Umowa najmu lokalu. § 9 Klauzula RODO: Wynajmujący przetwarza dane osobowe Najemcy.")).not.toContain("JUR:umowy-j21-rodo-archiwizacja-regulaminy");
    expect(modules("Napisz politykę prywatności i klauzule informacyjne.")).toContain("JUR:umowy-j21-rodo-archiwizacja-regulaminy");
  });

  it("a pleading is planned with the admissibility gate and checked with the modules of W3.4", () => {
    for (const request of ["Napisz pozew o zapłatę.", "Napisz apelację od wyroku."]) {
      expect(step("CP-1a", request)).toEqual(expect.arrayContaining(["MOD-DOPUSZCZALNOSC-GATE", "MOD-SLOWNIK-STATUSOW", "INTAKE-GAP", "pleading-engine-v8"]));
      expect(step("CP-QUALITY", request)).toEqual(
        expect.arrayContaining(["JUR:tryby-procesowe", "JUR:wymogi-formalne-pism", "JUR:braki-formalne", "RISK-ASSESSMENT", "MOD-KONCENTRACJA", "FACT-SOURCE-LOCK", "LEGAL-STATUS-LOCK", "WERYFIKACJA-SLAD"])
      );
      expect(step("CP-AUDYT", request)).toContain("court-simulation-engine");
    }
  });

  it("the step that writes the text has the engine and the template of its kind", () => {
    expect(step("CP-ATAK", "Napisz apelację od wyroku.")).toContain("appellate-engine-v8");
    expect(step("CP-ATAK", "Napisz pozew o zapłatę.")).toEqual(expect.arrayContaining(["pozew-expert-template", "MOD-DOWODY", "MOD-INTRO"]));
    expect(step("CP-ATAK", "Napisz pozew o zapłatę.")).not.toContain("appellate-engine-v8");
    const answer = step("CP-ATAK", "Napisz odpowiedź na pozew.", { opponentPleading: true });
    expect(answer).toEqual(expect.arrayContaining(["rebuttal-drafting-engine-v9", "MOD-OBAL", "odpowiedz-na-pozew-expert-template"]));
    expect(answer).not.toContain("pozew-expert-template");
    expect(step("CP-ATAK", "Napisz skargę do WSA na decyzję SKO.")).toEqual(expect.arrayContaining(["MOD-ADMIN", "admin-pleading-engine-v8"]));
    expect(step("CP-ATAK", "Napisz zażalenie na postanowienie.", { text: "Prokurator odmówił wszczęcia śledztwa." })).toContain("prosecution-complaint-engine-v8");
  });

  it("the step's extra files are mandatory, once, and wait for the model when over the ceiling", () => {
    const extra = pleadingStepResources("CP-QUALITY", facts("Napisz pozew."));
    const all = loadCheckpointResources(registry, "CP-QUALITY", new Set(["shared/RISK-ASSESSMENT.md"]), 45_000, undefined, 350_000, extra);
    const loaded = all.loaded.map((item) => item.resource);
    expect(all.toRead).toEqual([]);
    expect(new Set(loaded).size).toBe(loaded.length);
    expect(loaded).toContain("shared/WERYFIKACJA-SLAD.md");
    expect(loaded).not.toContain("shared/RISK-ASSESSMENT.md");
    expect(loadCheckpointResources(registry, "CP-QUALITY", new Set(), 45_000, undefined, 45_000, extra).toRead.length).toBeGreaterThan(0);
    const small = loadCheckpointResources(registry, "CP-QUALITY", new Set(), 105_000, undefined, 350_000, extra, extraFilesCeiling(200_000));
    expect(small.loaded.reduce((sum, item) => sum + item.content.length, 0)).toBeLessThanOrEqual(170_000);
    expect(small.loaded.map((item) => item.resource)).toEqual(expect.arrayContaining(["shared/LEGAL-QUALITY-GATE.md", "JUR:wymogi-formalne-pism"]));
    expect(extraFilesCeiling(1_000_000)).toBe(Number.POSITIVE_INFINITY);
  });

  it("a pleading continued in a new thread has the skill's later sections", () => {
    expect(laterWorkflowStep({ processWorkflowContext: { checkpoint: "CP-1a" } })).toBe(false);
    expect(laterWorkflowStep({ processWorkflowContext: { checkpoint: "CP-QUALITY" } })).toBe(true);
  });
});
