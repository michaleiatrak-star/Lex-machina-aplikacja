import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFlashRouting } from "../src/domain-module-map.js";
import { LexSkillRegistry } from "../src/registry.js";
import { workflowMatterDomain } from "../src/workflow-domain.js";

const registry = new LexSkillRegistry(path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const routes = parseFlashRouting(registry.get("prawo-polskie-v2")!.body);
const domain = (question: string, headings = "") => workflowMatterDomain(registry, routes, question, headings)?.slice(0, 5);

describe("dziedzina sprawy w pracy krokowej", () => {
  const order = "Napisz pozew przeciwko towarzystwu ubezpieczeń na podstawie załączonych dokumentów i przygotuj plik Word; pozwu nie podpisuje pełnomocnik, tylko powód osobiście.";
  const annexes = "ZAŚWIADCZENIE PRACODAWCY\numowa o pracę, pracodawca zaświadcza\n\nWYROK\nSąd Rejonowy, II Wydział Karny, oskarżony o czyn z art. 177 § 1 k.k.\n\nUMOWA ZLECENIA\nzleceniodawca";

  it("załączniki z kilku dziedzin: rozstrzyga pytanie, a potwierdzenie kroku niczego nie zmienia", () => {
    expect(domain(order, annexes)).toBe("dr-02");
    expect(domain(`${order}\nZatwierdzam proponowaną strukturę. Kontynuuj do pisma.\ntak\ntak`, annexes)).toBe("dr-02");
  });

  it("dokument jednej dziedziny ją wskazuje", () => {
    expect(domain("Przygotuj pismo na podstawie załączników.", "POZEW\nSąd Rejonowy, Wydział Pracy\no wynagrodzenie za pracę, umowa o pracę, pracodawca")).toBe("dr-04");
  });
});
