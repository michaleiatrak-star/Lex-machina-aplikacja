import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TurnRouter } from "../src/routing-benchmark.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const router = new TurnRouter(CORPUS);
const first = (question: string) => router.route(question).domains[0]?.slice(0, 5) ?? null;

// The most common citizen matters (benefits, family, violence, consumer finance, free legal aid,
// foreigners, allotments): each reaches the DR skill that holds its ISAP-verified module.
describe("popularne sprawy: dziedzina", () => {
  it.each([
    ["Ojciec dziecka utrudnia mi kontakty z córką", "dr-02"],
    ["Bank odrzucił reklamację, czy mogę iść do Rzecznika Finansowego?", "dr-02"],
    ["Zarząd ogrodu działkowego wypowiedział mi umowę dzierżawy działki", "dr-02"],
    ["Podwyżka opłat ogrodowych dla działkowców – czy mogę zakwestionować?", "dr-02"],
    ["Mąż mnie bije, policja wydała nakaz opuszczenia mieszkania, co dalej?", "dr-03"],
    ["Założono niebieską kartę, co to oznacza dla mnie?", "dr-03"],
    ["Sąd orzekł zakaz zbliżania się, a on dalej przychodzi", "dr-03"],
    ["Jestem świadkiem w sprawie karnej i boję się zemsty, jak dostać ochronę świadka?", "dr-03"],
    ["Jak złożyć wniosek o 800 plus na drugie dziecko?", "dr-04"],
    ["Odmówili mi świadczenia z funduszu alimentacyjnego, bo dochód za wysoki", "dr-04"],
    ["Syn z niepełnosprawnością od dzieciństwa, czy dostanie rentę socjalną?", "dr-04"],
    ["Jak wyrobić Kartę Dużej Rodziny dla rodziców?", "dr-04"],
    ["Wychowałam czworo dzieci, czy należy mi się mama 4+?", "dr-04"],
    ["Konsul odmówił mi Karty Polaka, jak się odwołać?", "dr-05"],
    ["Gdzie dostanę darmową poradę prawną? Czy przysługuje mi nieodpłatna pomoc prawna?", "dr-12"]
  ])("%s -> %s", (question, domain) => {
    expect(first(question)).toBe(domain);
  });

  it("obywatel Ukrainy: pobyt w DR-05 albo DR-14", () => {
    expect(["dr-05", "dr-14"]).toContain(first("Jestem obywatelką Ukrainy, do kiedy mam legalny pobyt w Polsce?"));
  });
});

describe("popularne sprawy: bez fałszywych trafień", () => {
  // "wyrok" cut to "wyro" matched "wyrobić" (kartę, dowód) and sent it to judgment analysis.
  it.each(["Jak wyrobić Kartę Dużej Rodziny?", "Jak wyrobić nowy dowód osobisty?"])("%s: bez analizy wyroku", (question) => {
    expect(router.route(question).executive).not.toBe("analiza-sadowa-v6");
  });
  it("wyrok nadal trafia do analizy wyroku", () => {
    expect(router.route("Przeanalizuj wyrok sądu rejonowego").executive).toBe("analiza-sadowa-v6");
  });
  // "mama 4+" as a flash phrase matched "Mam pytanie".
  it("Mam pytanie: ile to jest 15% z 240? -> nie prawne", () => {
    expect(router.route("Mam pytanie: ile to jest 15% z 240?").legal).toBe(false);
  });
});

describe("popularne sprawy: moduły z kwalifikatorami", () => {
  it.each([
    ["dr-02-prawo-cywilne-rodzinne-gospodarcze", "mod-ustawa-reklamacje-rynek-finansowy-rzecznik-finansowy"],
    ["dr-02-prawo-cywilne-rodzinne-gospodarcze", "mod-ustawa-rodzinne-ogrody-dzialkowe"],
    ["dr-03-prawo-karne-wykroczenia-egzekucja", "mod-ustawa-ochrona-pokrzywdzonego-swiadka"],
    ["dr-04-prawo-pracy-zus-swiadczenia", "mod-ustawa-swiadczenie-wychowawcze-800plus"],
    ["dr-04-prawo-pracy-zus-swiadczenia", "mod-ustawa-fundusz-alimentacyjny"],
    ["dr-04-prawo-pracy-zus-swiadczenia", "mod-ustawa-rodzicielskie-swiadczenie-uzupelniajace"],
    ["dr-04-prawo-pracy-zus-swiadczenia", "mod-ustawa-renta-socjalna"],
    ["dr-04-prawo-pracy-zus-swiadczenia", "mod-ustawa-karta-duzej-rodziny"],
    ["dr-05-prawo-administracyjne-sadowoadministracyjne", "mod-ustawa-karta-polaka"],
    ["dr-12-sadownictwo-prokuratura-zawody-prawnicze", "mod-ustawa-nieodplatna-pomoc-prawna"]
  ])("%s/%s", (skill, module) => {
    const text = fs.readFileSync(path.join(CORPUS, skill, "modules", `${module}.md`), "utf8");
    expect(text).toMatch(/\*\*Akt:\*\* .+ t\.j\. Dz\.U\. \d{4} poz\. \d+/u);
    expect(text).toContain("Stan prawny na dzień");
    expect(fs.readFileSync(path.join(CORPUS, skill, "SKILL.md"), "utf8")).toContain(`[✓] NOWY  ${module}`);
  });
});
