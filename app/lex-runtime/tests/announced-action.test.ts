import path from "node:path";
import { describe, expect, it } from "vitest";
import { leavesLawUnchecked, onlyAnnouncesAnswer, onlyAnnouncesWork, withoutAnnouncement } from "../src/announced-action.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

const DISCLAIMER = "\n\n⚖️ Ważna informacja: Niniejsza analiza ma charakter wyłącznie informacyjny i edukacyjny.";

describe("an answer that only announces the work", () => {
  it.each([
    "Szukam teraz polskiego orzeczenia innego sądu niż Sąd Najwyższy — przede wszystkim sądów powszechnych oraz administracyjnych — dotyczącego użycia AI przez prawnika.",
    "Oficjalna baza Sądu Najwyższego wymaga dodatkowej weryfikacji użytkownika (captcha), więc nie mogę jeszcze potwierdzić wyroku. Przeszukuję bazę pomocniczą SAOS; znaleziony wynik będzie oznaczony jako kandydat i wymaga potwierdzenia na stronie SN."
  ])("is recognised (0.1.27): %s", (answer) => {
    expect(onlyAnnouncesWork(answer + DISCLAIMER)).toBe(true);
  });

  it.each([
    "Nie znaleziono w oficjalnej bazie Sądu Najwyższego wyroku dotyczącego halucynacji AI. Sprawdzam też, czy chodzi o sprawę zagraniczną.",
    "Uchwała SN z 2.10.2024 r., sygn. I KZP 3/24, dotyczy udziału neosędziów w składzie.",
    "Sprawdzam, czy dobrze rozumiem: chodzi o wyrok sądu powszechnego?",
    "Termin przedawnienia roszczenia o zapłatę ceny wynosi dwa lata."
  ])("a finished answer is not: %s", (answer) => {
    expect(onlyAnnouncesWork(answer + DISCLAIMER)).toBe(false);
  });
});

describe("an answer only announced (live 2026-12-29)", () => {
  it.each([
    "Sprawdziłem w Kodeksie cywilnym terminy, początek biegu i wyjątki, więc teraz składam odpowiedź.",
    "Mam już wszystkie przepisy. Przygotowuję raport.",
    "Przepisy zweryfikowane. Teraz napiszę pełną odpowiedź:"
  ])("%s", (answer) => {
    expect(onlyAnnouncesAnswer(answer + DISCLAIMER)).toBe(true);
    expect(onlyAnnouncesWork(answer + "\n\n---" + DISCLAIMER)).toBe(true);
  });
  it.each([
    "Bez daty doręczenia nie przygotuję pisma.",
    "Podaj datę doręczenia, a przygotuję pismo.",
    "Nie, wezwanie do zapłaty nie przerywa przedawnienia. Jeśli chcesz, przygotuję pismo.",
    "Termin mija 13 stycznia 2027 r."
  ])("a finished one: %s", (answer) => {
    expect(onlyAnnouncesAnswer(answer + DISCLAIMER)).toBe(false);
  });
});

describe("an answer that opens with the announcement", () => {
  it("goes without it; a real opening stays", () => {
    expect(withoutAnnouncement("Sprawdziłem już podstawy zwrotu pożyczki i odsetek. Teraz składam odpowiedź.\n\n**Tak, może Pan.**")).toBe("**Tak, może Pan.**");
    expect(withoutAnnouncement("Sprawdziłem przepisy dla poszczególnych ryzyk i teraz piszę rozwinięcie.\n\n# Ryzyka")).toBe("# Ryzyka");
    for (const kept of ["**Nie.** Wezwanie nie przerywa biegu.\n\nDalej.", "Termin zmieniłem na 14 dni.\n\n## TREŚĆ PISMA"]) expect(withoutAnnouncement(kept)).toBe(kept);
  });
});

describe("the announced search runs in the same turn", () => {
  it("a second round with the tools replaces the announcement", async () => {
    const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "announce",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return {
          fullText:
            calls.length === 1
              ? "Szukam teraz polskiego orzeczenia innego sądu niż Sąd Najwyższy dotyczącego użycia AI przez prawnika."
              : "Nie znalazłem polskiego orzeczenia spełniającego te kryteria. Sprawdzono CBOSA i portal orzeczeń sądów powszechnych."
        };
      }
    });
    const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: "Znajdź polski wyrok innego sądu niż SN dotyczący użycia AI przez prawnika",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK"
    } as never);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.tools?.length).toBeGreaterThan(0);
    expect(typeof calls[1]!.runTools).toBe("function");
    expect(result.answer).toContain("Nie znalazłem polskiego orzeczenia");
    expect(result.answer).not.toContain("Szukam teraz");
  }, 60_000);
});

// Live test 2026-12-23 (ChatGPT, a car with a turned-back odometer).
describe("an answer that leaves the law unchecked", () => {
  it("is one without a provision that says so", () => {
    expect(leavesLawUnchecked("Nie da się tego przesądzić na podstawie samych dat. **Niezweryfikowane:** nie mogę tu potwierdzić aktualnego brzmienia przepisów o terminie zawiadomienia; dlatego nie podaję ich numerów.")).toBe(true);
  });
  it("is not one that cites a provision, or says nothing of checking", () => {
    expect(leavesLawUnchecked("Tak, art. 568 § 6 KC. Nie mogę potwierdzić brzmienia przepisów wykonawczych.")).toBe(false);
    expect(leavesLawUnchecked("Umowę zawarto 3 lutego 2026 r. Kara wynosi 27 000 zł.")).toBe(false);
    expect(leavesLawUnchecked("Nie mogę potwierdzić daty doręczenia, bo nie ma jej w aktach.")).toBe(false);
  });

  it("gets one more round with the tools", async () => {
    const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "unchecked",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return {
          fullText:
            calls.length === 1
              ? "Nie da się tego przesądzić na podstawie samych dat. **Niezweryfikowane:** nie mogę tu potwierdzić aktualnego brzmienia przepisów o terminie zawiadomienia; dlatego nie podaję ich numerów."
              : "Tak, kupująca może żądać obniżenia ceny. Podstawą jest art. 560 § 1 Kodeksu cywilnego."
        };
      }
    });
    const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: "Kupiłam auto od osoby prywatnej, sprzedawca cofnął licznik. Czy mogę żądać obniżenia ceny?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
      modelSelectsSkills: true,
      mode: "LAIK"
    } as never);
    expect(calls[1]!.messages.at(-1)!.content).toContain("nie powołuje żadnego przepisu");
    expect(calls[1]!.tools?.length).toBeGreaterThan(0);
    expect(result.answer).toContain("może żądać obniżenia ceny");
    expect(result.answer).not.toContain("Nie da się tego przesądzić");
  }, 60_000);
});
