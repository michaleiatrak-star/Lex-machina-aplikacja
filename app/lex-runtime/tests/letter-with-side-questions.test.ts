import path from "node:path";
import { describe, expect, it } from "vitest";
import { requestOf } from "../src/request-intent.js";
import { TurnRouter } from "../src/routing-benchmark.js";
import { decideTask } from "../src/task-routing.js";

const router = new TurnRouter(path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana")) as any;
const skill = (question: string, materials: any[] = []) => decideTask(router.routes, router.matrix, question, materials, router.redaction, router.simple)?.primary ?? null;
const RULES = " Dziś jest 27 grudnia 2026 r. Podaj też, do kiedy trzeba je złożyć i ile to kosztuje. Nie zadawaj pytań, przyjmij rozsądne założenia i zaznacz je.";

describe("what a request asks for besides the letter does not hide the letter (live run 2026-12-27)", () => {
  it.each([
    "Napisz sprzeciw od nakazu zapłaty dla pozwanej i przygotuj gotowy plik Word.",
    "Napisz wypowiedzenie umowy najmu lokatorowi w imieniu właścicielki.",
    "Napisz skargę na czynność komornika w imieniu dłużniczki.",
    "Napisz wniosek o przywrócenie terminu do złożenia wniosku o uzasadnienie wyroku.",
    "Napisz wniosek o uzasadnienie wyroku ogłoszonego 21 grudnia 2026 r."
  ])("a simple letter stays a simple letter: %s", (letter) => {
    for (const materials of [[], [{ category: "UMOWA", kind: "UMOWA", evidence: false, label: "umowa" }], [{ category: "ORZECZENIE", kind: "WYROK", evidence: false, label: "wyrok" }]]) {
      expect(skill(letter, materials)).toBe("pisma-proste-v2");
      expect(skill(letter + RULES, materials)).toBe("pisma-proste-v2");
      expect(skill(`${letter} Do kiedy trzeba je złożyć? Ile to kosztuje?`, materials)).toBe("pisma-proste-v2");
    }
  });

  it("a pleading and a contract keep their skills", () => {
    expect(skill(`Napisz apelację od wyroku Sądu Rejonowego.${RULES}`)).toBe("pisma-procesowe-v3");
    expect(skill(`Przygotuj umowę najmu mieszkania.${RULES}`)).toBe("analizator-umow-v1");
  });

  it("a question alone, and another task after the letter, stay the request", () => {
    expect(requestOf("Dostałem nakaz zapłaty. Jest z 3 grudnia. Podaj, do kiedy mam złożyć sprzeciw.")).toContain("Podaj, do kiedy");
    expect(requestOf("Napisz wezwanie do zapłaty. Dług wynosi 500 zł. Przeanalizuj potem umowę.")).toContain("Przeanalizuj potem umowę");
  });
});
