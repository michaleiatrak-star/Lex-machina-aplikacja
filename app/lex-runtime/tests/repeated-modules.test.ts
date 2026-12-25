import { describe, expect, it } from "vitest";
import { withoutRepeatedModules } from "../src/repeated-modules.js";

const module = (name: string, lines = 60) => `# ${name}\n\n${Array.from({ length: lines }, (_, index) => `Reguła ${index + 1} modułu ${name}: zbadaj dokument i zapisz wynik.`).join("\n\n")}`;

describe("a module given twice in one prompt", () => {
  it("stays at its first place; the second copy points to it and keeps its own lines", () => {
    const text = [module("A"), module("B"), `${module("A")}\n\nTylko tutaj: termin 14 dni.`, "# C\n\nkoniec"].join("\n\n");
    const out = withoutRepeatedModules(text);
    expect(out.startsWith(`${module("A")}\n\n${module("B")}`)).toBe(true);
    expect(out.match(/Reguła 7 modułu A/gu)).toHaveLength(1);
    expect(out).toContain("Pełna treść tego modułu jest wyżej");
    expect(out).toContain("Tylko tutaj: termin 14 dni.");
    expect(out.endsWith("# C\n\nkoniec")).toBe(true);
  });

  it("changes nothing when nothing repeats, when the section is short or its text is another", () => {
    const text = [module("A"), module("B"), "# KROK\n\nkrótko", "# KROK\n\nkrótko"].join("\n\n");
    expect(withoutRepeatedModules(text)).toBe(text);
    const other = `# A\n\n${"Inna treść pod tym samym nagłówkiem. ".repeat(120)}`;
    expect(withoutRepeatedModules([module("A"), other].join("\n\n"))).toContain(other);
  });

  it("leaves a cached prefix as it is when the turn's part repeats a module of it", () => {
    const stable = withoutRepeatedModules([module("A"), module("B")].join("\n\n"));
    expect(withoutRepeatedModules(`${stable}\n\n${module("B")}`).startsWith(`${stable}\n\n`)).toBe(true);
  });
});
