import { beforeEach, describe, expect, it } from "vitest";
import { claudeCachedInput, resetCaseSections } from "../src/providers/account-session.js";

const rules = `# SKILLE SPRAWY\n${"zasada ".repeat(700)}`;
const module = `# MODUŁ KC\n${"art. 647 KC ".repeat(80)}`;
const register = (state: string) => `# REJESTR SPRAWY (aplikacja)\n${`${state} faktura `.repeat(60)}`;
const stable = (turns: string[]) => `INSTRUKCJE\n\n[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nakta\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n${turns.join("\n\n")}\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]`;
const prompt = (parts: string[]) => `${rules}\n\n# GATE I — PLAN\nkrok\n\n${parts.join("\n\n")}\n\nCONVERSATION:\nUSER:\n${module}`;
const blocks = (turns: string[], parts: string[], key: string | undefined = "sprawa-1"): Array<{ text: string; cache_control?: unknown }> =>
  JSON.parse(claudeCachedInput(prompt(parts), [], stable(turns), key).stdin).message.content;
const turn = (n: number) => [`Użytkownik: pytanie ${n}`, `Asystent: odpowiedź ${n} ${"treść ".repeat(50)}`];

describe("stałe instrukcje sprawy raz, jak w czacie", () => {
  beforeEach(resetCaseSections);

  it("dział powtórzony w następnym kroku staje przed znacznikiem i nie jest już wysyłany od nowa", () => {
    const first = blocks(turn(1), [module, "# ACTIVE STATE\nCP-1a"]);
    expect(first.at(-1)!.text).toContain("# MODUŁ KC");
    const second = blocks([...turn(1), ...turn(2)], [module, "# ACTIVE STATE\nCP-ATAK"]);
    const marked = second.findIndex((item) => item.cache_control);
    expect(second[marked]!.text).toContain("# MODUŁ KC");
    // The instructions leave the turn's part; what the user wrote stays where it was.
    expect(second.at(-1)!.text.split("CONVERSATION:")[0]).not.toContain("art. 647 KC art. 647 KC");
    expect(second.at(-1)!.text.split("CONVERSATION:")[1]).toContain("# MODUŁ KC");
    expect(second.at(-1)!.text).toContain("CP-ATAK");
    // The third step repeats all of the second up to its mark, letter by letter.
    const third = blocks([...turn(1), ...turn(2), ...turn(3)], [module, "# ACTIVE STATE\nCP-PEER"]);
    expect(third.slice(0, marked + 1).map((item) => item.text)).toEqual(second.slice(0, marked + 1).map((item) => item.text));
  });

  it("runda poprawek w tym samym kroku nie przenosi działu", () => {
    blocks(turn(1), [module]);
    expect(blocks(turn(1), [module]).at(-1)!.text.split("CONVERSATION:")[0]).toContain("# MODUŁ KC");
  });

  it("dział zmieniony idzie z krokiem jako wersja obowiązująca", () => {
    blocks(turn(1), [register("stara")]);
    blocks([...turn(1), ...turn(2)], [register("stara")]);
    const own = blocks([...turn(1), ...turn(2), ...turn(3)], [register("nowa")]).at(-1)!.text;
    expect(own).toContain("nowa faktura");
    expect(own).toMatch(/obowiązuje wersja poniżej: REJESTR SPRAWY/u);
  });

  it("wcześniejsza odpowiedź z nowym symbolem nazwy nie przenosi działu na koniec rozmowy", () => {
    const answer = (town: string) => [`Użytkownik: pozew`, `Asystent: projekt\n${"teza\n".repeat(20)}siedziba w ${town}\n${"dowód\n".repeat(20)}`];
    blocks(turn(1), [module]);
    blocks([...turn(1), ...answer("Poznaniu")], [module]);
    // The town got its symbol after the step: the turn is the same one, so the module stays behind it.
    const next = blocks([...turn(1), ...answer("[PII:ADDRESS:0004]"), ...turn(3)], [module]);
    const at = next.findIndex((item) => item.text.includes("# MODUŁ KC"));
    expect(next[at - 1]!.text).toContain("siedziba w [PII:ADDRESS:0004]");
    expect(at).toBeLessThan(next.findIndex((item) => item.text.includes("pytanie 3")));
  });

  it("inna sprawa i wywołanie bez klucza sprawy nie dostają działów tej sprawy", () => {
    blocks(turn(1), [register("tajne")]);
    blocks([...turn(1), ...turn(2)], [register("tajne")]);
    const other = JSON.stringify(blocks([...turn(1), ...turn(2)], [module], "sprawa-2"));
    expect(other).not.toContain("tajne");
    expect(JSON.stringify(JSON.parse(claudeCachedInput(prompt([module]), [], stable([...turn(1), ...turn(2)])).stdin))).not.toContain("tajne");
  });

  describe("pierwsza wiadomość rozmowy (2026-12-29)", () => {
    const opening = `${rules}\n\n# GATE I — PLAN\nkrok\n\n${module}\n\nCONVERSATION:\nUSER:\npytanie 1\n\n[DATA DZISIEJSZA (zegar aplikacji): 2026-12-29]`;
    const first = (text = opening) => JSON.parse(claudeCachedInput(text, [], "INSTRUKCJE", "sprawa-1").stdin).message.content as Array<{ text: string; cache_control?: unknown }>;

    it("dziedzina i moduł przed pytaniem, za nimi znacznik; dopytanie zaczyna się od tego samego, litera w literę", () => {
      const start = first();
      const marked = start.findIndex((item) => item.cache_control);
      expect(marked).toBe(1);
      expect(start[1]!.text).toContain("# MODUŁ KC");
      expect(start.at(-1)!.text).toContain("pytanie 1");
      expect(start.at(-1)!.text).not.toContain("# MODUŁ KC");
      const next = blocks(turn(1), []).filter((item) => !item.text.startsWith("[LOCAL_DOCUMENT_CONTEXT"));
      expect(next.slice(1, 2)).toEqual([{ type: "text", text: start[1]!.text }]);
      expect(next[0]!.text).toBe(start[0]!.text);
      expect(next.filter((item) => item.cache_control)).toHaveLength(1);
      // The module once, though the follow-up brings it again.
      expect(JSON.stringify(blocks([...turn(1), ...turn(2)], [module])).split("# MODUŁ KC").length - 1).toBe(2); // the second one is the user's own text
    });

    it("AUTO (bez wybranego zadania): moduł raz, przed pytaniem, i ten sam początek w dopytaniu", () => {
      const auto = (question: string) => `Jesteś modelem.\n\nSYSTEM:\n${module}\n\nCONVERSATION:\nUSER:\n${question}`;
      const start = JSON.parse(claudeCachedInput(auto("pytanie 1"), [], "INSTRUKCJE", "sprawa-1").stdin).message.content as Array<{ text: string; cache_control?: unknown }>;
      expect(start[0]!.cache_control).toBeTruthy();
      expect(start.map((item) => item.text).join("\n").split("# MODUŁ KC").length - 1).toBe(1);
      expect(start.at(-1)!.text).toContain("pytanie 1");
      const next = JSON.parse(claudeCachedInput(auto("pytanie 2"), [], stable(turn(1)).replace(/\[LOCAL_DOCUMENT_CONTEXT[^\n]*\nakta\n\n/u, ""), "sprawa-1").stdin).message.content as Array<{ text: string }>;
      expect(next[0]!.text).toBe(start[0]!.text);
      expect(next.map((item) => item.text).join("\n").split("# MODUŁ KC").length - 1).toBe(1);
    });

    it("runda poprawek pierwszej wiadomości nie dokłada działów przed znacznikiem", () => {
      const start = first();
      const round = first(opening.replace("\n\nCONVERSATION:", `\n\n# POPRAWKI\n${"popraw ".repeat(120)}\n\nCONVERSATION:`));
      expect(round.slice(0, 2)).toEqual(start.slice(0, 2));
      expect(round.at(-1)!.text).toContain("# POPRAWKI");
    });

    it("nowe nazwisko w rozmowie (klucz i legenda symboli) nie zmienia początku", () => {
      const symbols = `# LEGENDA: JAK ODPOWIADAĆ Z SYMBOLAMI ZASTĘPCZYMI (HARD GATE)\n${"zasada symboli ".repeat(60)}\n\n# KLUCZ SYMBOLI ZASTĘPCZYCH (HARD GATE)\n- [PII:PERSON:0001]\n\n`;
      const start = first();
      const named = first(`${symbols}${opening}`);
      expect(named[0]!.text.trim()).toBe(start[0]!.text.trim());
      expect(named.map((item) => item.text).join("\n")).toContain("LEGENDA: JAK ODPOWIADAĆ");
      expect(named.at(-1)!.text).toContain("[PII:PERSON:0001]");
    });
  });
});
