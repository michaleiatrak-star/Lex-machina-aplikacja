import path from "node:path";
import { describe, expect, it } from "vitest";
import { domainSubject } from "../src/domain-module-map.js";
import { LexSkillRegistry } from "../src/registry.js";
import { skillModules } from "../src/skill-module-map.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const modules = (text: string) => skillModules(registry, "analizator-umow-v1", { text, stage: null }).map((item) => item.resource);

const SOFTWARE = `Popraw umowę. UMOWA WDROŻENIOWA zawarta pomiędzy spółką A, zwaną „Zamawiającym”, a spółką B, zwaną „Wykonawcą”.
§ 1. Wykonawca stworzy system zamówień dla 24 sklepów Zamawiającego. § 2. Terminy przedłużają się o czas przeszkody.
§ 3. Kara umowna 0,5% za opóźnienie. § 8. Wykonawca przetwarza dane osobowe klientów i pracowników Zamawiającego.`;

describe("an ordinary contract is read without another field's modules", () => {
  it("a private „Zamawiający” is not a public procurement", () => {
    expect(domainSubject(SOFTWARE)).not.toMatch(/zamawiając|zamówie/iu);
    const works = `${SOFTWARE} Umowę zawarto po przeprowadzeniu przetargu.`;
    expect(domainSubject(works)).toMatch(/Zamawiając/u);
    // Without the party's definition the words stay: a question about a procurement.
    expect(domainSubject("Czy zamawiający może odrzucić naszą ofertę?")).toMatch(/zamawiający/u);
  });

  it("a software contract brings no employment, AI-code, competition or court-deadline modules", () => {
    const got = modules(SOFTWARE);
    expect(got.length).toBeGreaterThanOrEqual(3);
    for (const name of ["umowy-umowy-o-prace", "umowy-j9a-kod-ai", "mod-shared-ai-act", "terminy-procesowe", "umowy-zakaz-konkurencji"])
      expect(got.some((resource) => resource.includes(name)), name).toBe(false);
  });

  it("the same modules come when the contract is about them", () => {
    expect(modules("Sprawdź umowę o pracę z zakazem konkurencji pracownika.").some((item) => item.includes("umowy-o-prace"))).toBe(true);
    expect(modules("Umowa o zakazie konkurencji po ustaniu zatrudnienia: oceń klauzulę.").some((item) => item.includes("zakaz-konkurencji"))).toBe(true);
    expect(modules("Umowa na kod tworzony z udziałem AI: test wkładu, klauzule, asystent kodu.").some((item) => item.includes("j9a-kod-ai"))).toBe(true);
  });
});
