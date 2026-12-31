import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyDocument } from "../src/document-kind.js";
import { routingCorpus, sampleEvenly } from "../src/model-routing.js";
import { patternMaterialsRoute } from "../src/routing-materials.js";
import { TurnRouter } from "../src/routing-benchmark.js";
import { decideTask } from "../src/task-routing.js";

const router = new TurnRouter(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana")) as unknown as { routes: never; matrix: never; redaction: never; simple: never };
const decide = (message: string, kinds: ReturnType<typeof classifyDocument>[]) => decideTask(router.routes, router.matrix, message, kinds, router.redaction, router.simple);
const docs = new Map(routingCorpus("test").flatMap((item) => item.materials.map((m) => [m.name, m] as const)));
const route = (message: string, ...names: string[]) => patternMaterialsRoute(message, names.map((name) => docs.get(`${name}.txt`)!), decide);

// Phrasings written apart from the corpus.
describe("polecenie ważniejsze niż rodzaj plików (2026-12-11)", () => {
  it.each([
    ["Popraw styl tej apelacji.", ["apelacja_gotowa"], "pisma-procesowe-v3"],
    ["Sprawdź proszę tę umowę, zanim klient ją podpisze.", ["umowa", "email"], "analizator-umow-v1"],
    ["Wyszukaj orzecznictwo o miarkowaniu kar umownych.", ["pozew"], "orzeczenia-sadowe-v2"],
    ["Zrób raport dla naszego klienta.", ["pozew", "umowa"], "raport-klienta-v1"],
    ["Napisz przedsądowe wezwanie do zapłaty.", ["umowa", "faktura", "email"], "pisma-proste-v2"]
  ])("%s", (message, names, skill) => {
    expect(route(message, ...names).skill).toBe(skill);
  });

  it("próbka pomiaru obejmuje cały zbiór testowy", () => {
    const all = routingCorpus("test");
    const sample = sampleEvenly(all, 400);
    expect(sample).toHaveLength(400);
    expect(sample.at(-1)!.id).toBeGreaterThan(all[900]!.id);
  });
});

// Benchmark 2026-12-19: a contract type that only a document can be ("NDA", "kontrakt menedżerski",
// "polityka prywatności") is the contract to work on even without a work verb.
describe("typ umowy bez czasownika (2026-12-19)", () => {
  it.each([
    "Przygotuj NDA - umowę o zachowaniu poufności",
    "Umowa franczyzy - ryzyka dla franczyzobiorcy",
    "Kontrakt menedżerski członka zarządu",
    "Umowa z podwykonawcą w zamówieniu publicznym",
    "Polityka prywatności i umowa powierzenia przetwarzania danych (RODO) dla sklepu internetowego",
    "Ugoda z kontrahentem w sprawie zaległych płatności"
  ])("%s", (message) => {
    expect(decide(message, [])?.primary).toBe("analizator-umow-v1");
  });

  it("umowa jako tło sporu zostaje poza analizatorem", () => {
    expect(decide("Deweloper nie wykonał umowy, mieszkanie ma wady", [])?.primary ?? null).not.toBe("analizator-umow-v1");
  });
});

// Benchmark 02 run, 2026-12-31: "klauzula" of a court or an office sent the question to the contract skill.
describe("klauzula na orzeczeniu to nie klauzula umowna", () => {
  const live = new TurnRouter(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
  it.each([
    "Czy decyzji o warunkach zabudowy nadaje się klauzulę ostateczności?",
    "Jaką klauzulę daje się decyzji wójta: ostateczności czy prawomocności?",
    "Kiedy sąd nadaje klauzulę prawomocności postanowieniu spadkowemu?",
    "Kto nadaje klauzulę natychmiastowej wykonalności?"
  ])("%s", (message) => {
    expect(live.route(message)).toMatchObject({ legal: true });
    expect(live.route(message).executive).not.toBe("analizator-umow-v1");
  });
  it("umowa i pismo zostają przy swoich skillach", () => {
    expect(live.route("Czy klauzula zakazu konkurencji w umowie B2B jest dopuszczalna?").executive).toBe("analizator-umow-v1");
    expect(live.route("Napisz wniosek o nadanie klauzuli wykonalności nakazowi zapłaty").executive).toBe("pisma-proste-v2");
  });
  it("zakup nieruchomości przez cudzoziemca to najpierw prawo administracyjne", () => {
    expect(live.route("Cudzoziemiec kupuje dom, czy musi mieć zezwolenie na nabycie nieruchomości?").domains[0]).toMatch(/^dr-05/);
    expect(live.route("Kupiłem nieruchomość od obywatela Polski, wady ukryte").domains[0]).toMatch(/^dr-02/);
  });
  it("tytuły konwencji nie robią ze słowa samorządu słowa ogólnego", () => {
    expect(live.route("Pracownik samorządowy, nabór na stanowisko urzędnicze").domains[0]).toMatch(/^dr-08/);
  });
});
