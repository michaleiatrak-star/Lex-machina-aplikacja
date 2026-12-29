import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { domainHintPrompt, parseFlashRouting, rankDomains } from "../src/domain-module-map.js";
import { domainSkillForModel, facadeForModel, facadeRoutingTable } from "../src/domain-register.js";
import { partFor, withParts } from "../src/module-parts.js";
import { LexSkillRegistry } from "../src/registry.js";

// DR modules on demand (user 2026-12-11): the domain's SKILL.md as an index of its modules for the
// matter, the part of a split module the case needs, and a doubtful domain left to the model.
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();
const DR02 = "dr-02-prawo-cywilne-rodzinne-gospodarcze";
const DR03 = "dr-03-prawo-karne-wykroczenia-egzekucja";
const skillText = (name: string) => fs.readFileSync(path.join(CORPUS, name, "SKILL.md"), "utf8");

describe("a domain's SKILL.md read on demand", () => {
  it("sends the module register as an index: DR-03 at least 40% shorter", () => {
    const raw = skillText(DR03);
    const view = domainSkillForModel(raw, DR03, "");
    expect(view.text.length).toBeLessThan(raw.length * 0.6);
    expect(view.text).toContain("- mod-KW-kodeks-wykroczen");
    expect(view.text).toContain("OBOWIĄZKOWY KWALIFIKATOR");
  });

  it("leaves petty offences out of a criminal case that does not touch them, with a note", () => {
    const view = domainSkillForModel(skillText(DR03), DR03, "Kolega pobił mnie pod sklepem, mam złamany nos. Co mu grozi?");
    expect(view.text).not.toMatch(/^- mod-KW-/mu);
    expect(view.text).not.toMatch(/^- mod-KPW-/mu);
    expect(view.text).toMatch(/pominięte w indeksie, sprawa ich nie dotyczy: wykroczenia/u);
    expect(view.text).toContain("- mod-KK-art148-162-przeciwko-zyciu-zdrowiu");
    expect(view.omitted.map((item) => item.label)).toEqual(expect.arrayContaining(["wykroczenia (KW, KPW, mandaty)", "wykonanie kar (KKW)", "przestępstwa skarbowe (KKS)"]));
  });

  it("keeps them when the case is a petty offence", () => {
    const view = domainSkillForModel(skillText(DR03), DR03, "Dostałem mandat za przekroczenie prędkości i go nie przyjąłem.");
    expect(view.text).toMatch(/^- mod-KW-kodeks-wykroczen/mu);
  });
});

describe("the part of a split module", () => {
  it.each([
    [DR02, "modules/mod-KRO-rodzinne.md", "Ojciec dziecka nie płaci alimentów od pół roku.", "modules/kro-rodzinne/czesc-04-alimenty.md"],
    [DR02, "modules/mod-KRO-rodzinne.md", "Chcę ustalić ojcostwo dziecka.", "modules/kro-rodzinne/czesc-05-pochodzenie-dziecka.md"],
    [DR03, "modules/mod-KK-kwalifikator-karnomaterialny.md", "Kolega pobił mnie, mam uszczerbek na zdrowiu.", "modules/kwalifikator-karnomaterialny/part-02-zdrowie-zycie-pobicia.md"],
    [DR02, "modules/mod-KC-cywilne-zobowiazania-odpowiedzialnosc.md", "Dłużnik przepisał dom na żonę, skarga pauliańska?", "modules/kc-zobowiazania/czesc-02-skarga-paulianska.md"],
    // "Klient" is the request's word: it tied the road part with the sanctions part (live 2026-12-19).
    [DR03, "modules/mod-KK-kwalifikator-karnomaterialny.md", "Klient prowadził samochód mając 0,6 promila alkoholu, jaka kwalifikacja?", "modules/kwalifikator-karnomaterialny/part-04-narkotyki-drogowe.md"],
    [DR02, "modules/mod-KC-cywilne-zobowiazania-odpowiedzialnosc.md", "Pożyczyłem znajomemu 20 tys. zł bez umowy na piśmie, jak odzyskać?", "modules/kc-zobowiazania/czesc-01-przedawnienie-kara-umowna-wady-wzbogacenie-odsetki.md"]
  ])("%s %s: %s", (skill, resource, text, part) => {
    expect(partFor(registry, skill, resource, text)?.resource).toBe(part);
  });

  it("names no part without a word of one, nor for a module that is no index", () => {
    expect(partFor(registry, DR03, "modules/mod-KK-kwalifikator-karnomaterialny.md", "Co mi grozi?")).toBeNull();
    expect(partFor(registry, DR02, "modules/mod-PrUpad-skutki-masa-bezskutecznosc.md", "Dłużnik przepisał dom na żonę, skarga pauliańska?")).toBeNull();
  });

  it("goes right after its index module", () => {
    const modules = withParts(registry, [{ skill: DR02, resource: "modules/mod-KRO-rodzinne.md", why: "x" }], "alimenty na dziecko");
    expect(modules.map((item) => item.resource)).toEqual(["modules/mod-KRO-rodzinne.md", "modules/kro-rodzinne/czesc-04-alimenty.md"]);
  });
});

describe("a doubtful domain", () => {
  it("is left to the model: nothing preloaded, only the modules the case needs", () => {
    const prompt = domainHintPrompt([{ skill: DR02, matched: ["klasyfikator dziedzin (pewność 62%)"], modules: [], strong: false }]);
    expect(prompt).toContain("Dziedzina niepewna");
    expect(domainHintPrompt([{ skill: DR02, matched: ["umowa o dzieło"], modules: [], strong: true }])).not.toContain("Dziedzina niepewna");
  });
});

describe("the facade with the domain settled", () => {
  const facade = skillText("prawo-polskie-v2");
  it("keeps the phrase table only on doubt; the sections on keeping the skill never go", () => {
    expect(facadeRoutingTable(facade)).toContain("| Fraza / temat sprawy |");
    const settled = facadeForModel(facade, true);
    const doubtful = facadeForModel(facade, false);
    expect(settled).not.toContain("| Fraza / temat sprawy |");
    expect(settled).toContain("tabela fraz wykonana przez aplikację");
    expect(settled).toContain("## Jak wywołać DR-skill");
    expect(doubtful).toContain("| Fraza / temat sprawy |");
    for (const text of [settled, doubtful]) {
      expect(text).not.toContain("### Jak zaktualizować po zmianie w DR-skill");
      expect(text).not.toContain("Wyzwalacz zmiany decyzji");
    }
    expect(settled.length).toBeLessThan(facade.length * 0.4);
  });

  it("one phrase the classifier confirms settles the domain", () => {
    const rows = parseFlashRouting(facade);
    expect(rankDomains(registry, rows, "Ojciec dziecka nie płaci alimentów od pół roku. Jak podwyższyć alimenty?")[0]).toMatchObject({ skill: DR02, strong: true });
  });
});
