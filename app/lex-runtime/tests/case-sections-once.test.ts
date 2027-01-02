import { beforeEach, describe, expect, it } from "vitest";
import { asAlreadySent, claudeCachedInput, claudeStableSystem, resetCaseSections } from "../src/providers/account-session.js";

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

  it("moduły etapu w pierwszej wiadomości stoją za stałą częścią sprawy: druga wiadomość i runda uzupełniająca czytają ją z pamięci", () => {
    const stage = "\n\n[LEX_STAGE_MODULES — INSTRUKCJE ETAPU]\nmoduły W1";
    const question = "Przygotuj pozew";
    const ask = (stableText: string, text: string) =>
      JSON.parse(claudeCachedInput(`${rules}\n\n# GATE I — PLAN\nkrok\n\n${module}\n\nCONVERSATION:\nUSER:\n${text}`, [], stableText, "sprawa-9").stdin).message.content as Array<{ text: string; cache_control?: unknown }>;
    const first = ask(`INSTRUKCJE${stage}`, question);
    const marked = first.findIndex((item) => item.cache_control);
    expect(first[marked]!.text).toContain("# MODUŁ KC");
    expect(first.findIndex((item) => item.text.includes("moduły W1"))).toBeGreaterThan(marked);
    const same = (other: typeof first) => expect(other.slice(0, marked + 1).map((item) => item.text)).toEqual(first.slice(0, marked + 1).map((item) => item.text));
    same(ask(`INSTRUKCJE${stage}`, `${question}\n\n[DATA DZISIEJSZA]\n\nASSISTANT:\nprojekt\n\nUSER:\nuzupełnij`));
    same(ask(`INSTRUKCJE${stage}\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\nUżytkownik: ${question}\n\nAsystent: projekt\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]`, "Zmień żądanie"));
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
    blocks([...turn(1), ...answer("ul. Długiej 5")], [module]);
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

  it("moduł wybrany dopiero przez drugie pytanie idzie z nim, a wysłana już stała część zostaje bez zmian", () => {
    const base = (extra: string, turns: string[]) =>
      `# RDZEŃ\n${"zasada ".repeat(900)}\n\n# MODUŁY WYZWOLONE\n- a${extra ? "\n- słownik" : ""}\n\n## MODUŁ: a\n\n${"treść a ".repeat(400)}${extra}\n\n## MODUŁ: z\n\n${"treść z ".repeat(400)}` +
      (turns.length ? `\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n${turns.join("\n\n")}\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]` : "");
    const ask = (text: string, extra: string, turns: string[]) => claudeCachedInput(`${rules}\n\n# GATE I — PLAN\nkrok\n\nCONVERSATION:\nUSER:\n${text}`, [], base(extra, turns), "sprawa-umowa");
    const dictionary = `\n\n## MODUŁ: słownik\n\n${"hasło ".repeat(200)}`;
    const first = ask("pytanie 1", "", []);
    const second = ask("pytanie 2", dictionary, turn(1));
    expect(second.system).toBe(first.system);
    expect(second.stdin).toContain("## MODUŁ: słownik");
    expect(second.stdin).toContain("zastępuje tamtą");
    // A module no longer chosen is named; what the system prompt already holds is not sent again.
    expect(ask("pytanie 3", "", [...turn(1), ...turn(2)]).stdin).not.toContain("UZUPEŁNIENIE (aplikacja)");
    expect(second.stdin).not.toContain("treść z treść z");
    // Another skill's instructions replace the system prompt.
    const other = claudeCachedInput(`${rules}\n\n# GATE I — PLAN\nkrok\n\nCONVERSATION:\nUSER:\npytanie 4`, [], `# INNY SKILL\n${"reguła ".repeat(2_000)}\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n${turn(1).join("\n\n")}\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]`, "sprawa-umowa");
    expect(other.system).toContain("# INNY SKILL");
    // Another matter never gets this one's text.
    expect(claudeCachedInput("x\n\nCONVERSATION:\nUSER:\npytanie 1", [], base(dictionary, turn(1)), "inna-sprawa").system).toContain("## MODUŁ: słownik");
  });

  // Live 2026-12-30: the second question about a contract wrote 274 thousand tokens again, because the address in the
  // first question went from [PII:ADDRESS:0002] to [PII:ADDRESS:0001] and the conversation was taken for another one.
  it("nowy moduł przy drugim pytaniu nie zmienia promptu systemowego, także po przenumerowaniu symboli", () => {
    const system = (extra: string) => `INSTRUKCJE\n\n## MODUŁ: a\n${"zasada a ".repeat(800)}${extra}\n\n## MODUŁ: z\n${"zasada z ".repeat(800)}`;
    const glossary = `\n\n## MODUŁ: slownik\n${"pojęcie ".repeat(200)}`;
    const contract = (address: string) => `Przeanalizuj umowę najmu lokalu w [PII:ADDRESS:${address}] zawartą z [PII:PERSON:0001|INS].`;
    const ask = (stableText: string, text: string) => claudeCachedInput(`${rules}\n\nCONVERSATION:\nUSER:\n${text}`, [], stableText, "sprawa-7");
    const later = (address: string, question = contract(address)) =>
      ask(`${system(glossary)}\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\nUżytkownik: ${question}\n\nAsystent: analiza\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]`, "Zaproponuj brzmienie § 3.");
    const first = ask(system(""), contract("0002"));
    const second = later("0001");
    expect(second.system).toBe(first.system);
    expect(second.stdin).toContain("## MODUŁ: slownik");
    // Another conversation of the case gets its own instructions whole.
    expect(later("0001", "Napisz wypowiedzenie umowy.").system).toContain("## MODUŁ: slownik");
  });

  // Live pleading 2027-01-01: another word of the firm's name became a symbol after the first answer, the conversation
  // was taken for a new one and the next step wrote the case's files, modules and skills anew (434 of 440 thousand characters).
  it("słowo nazwy zamienione na symbol po pierwszej odpowiedzi nie zmienia rozmowy", () => {
    const question = (firm: string) => `Napisz pozew w imieniu [PII:PERSON:0002] przeciwko [PII:PERSON:0001], firma ${firm}, i przygotuj plik Word.`;
    const system = (extra: string) => `INSTRUKCJE\n\n# SKILL: a\n${"zasada a ".repeat(800)}koniec${extra}`;
    const ask = (stableText: string, text: string) => claudeCachedInput(`${rules}\n\n${module}\n\nCONVERSATION:\nUSER:\n${text}`, [], stableText, "sprawa-8");
    const first = ask(system(""), question("Rowerownia Pod [PII:FIRM:0001]"));
    const later = (firm: string, text = question(firm)) =>
      ask(`${system(`\n\n# SKILL: b\n${"reguła ".repeat(200)}`)}\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\nUżytkownik: ${text}\n\nAsystent: plan\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]`, "Dalej.");
    const second = later("[PII:FIRM:0002] Pod [PII:FIRM:0001]");
    expect(second.system).toBe(first.system);
    const texts = (stdin: string): string[] => JSON.parse(stdin).message.content.map((item: { text: string }) => item.text);
    const at = texts(second.stdin).findIndex((text) => text.includes("# MODUŁ KC"));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(texts(second.stdin).findIndex((text) => text.includes("Asystent: plan")));
    expect(later("", "Sprawdź termin apelacji.").system).toContain("# SKILL: b");
  });

  it("nowe ustalenie dopisane do listy nie zmienia wcześniejszych", () => {
    const report = (n: number) => `## CP-${n} (etap W3)\n${`wniosek ${n} `.repeat(200)}`;
    const ask = (reports: string[]) =>
      JSON.parse(claudeCachedInput(prompt(["# STAN\nkrok"]), [], `INSTRUKCJE\n\n[LEX_CASE_FINDINGS — DATA ONLY]\n# USTALENIA\n\n${reports.join("\n\n")}\n[/LEX_CASE_FINDINGS]`, "sprawa-5").stdin).message.content as Array<{ text: string; cache_control?: unknown }>;
    const first = ask([report(1)]);
    const second = ask([report(1), report(2)]);
    const marked = first.findIndex((item) => item.cache_control);
    expect(first[marked]!.text).toContain("wniosek 1");
    expect(second.slice(0, marked + 1).map((item) => item.text)).toEqual(first.slice(0, marked + 1).map((item) => item.text));
    expect(second.map((item) => item.text).join("\n").match(/\[\/LEX_CASE_FINDINGS\]/gu)).toHaveLength(1);
  });

  it("rozmowa po streszczeniu idzie turami, nie w treści pytania", () => {
    const query = "[Streszczenie wcześniejszej części rozmowy (10 wiadomości), zapisane w sprawie:]\n## Fakty\n- fakt\n\nUżytkownik: tak\n\nAsystent: projekt pozwu\n\nUżytkownik: dalej";
    const split = claudeStableSystem({ model: "m", systemPrompt: "x".repeat(5_000) + "krok", systemPromptCachePrefix: 5_000, messages: [{ role: "user", content: query }] } as never);
    expect(split.stable).toContain("projekt pozwu");
    expect(split.params.messages.at(-1)!.content).toBe("Użytkownik: dalej");
  });

  it("samo miasto uznane później za adres nie zmienia wysłanej już tury; ulica, numer i nazwisko zmieniają", () => {
    const now = "Asystent: sąd okręgowy, [PII:ADDRESS:0001]. Powód [PII:PERSON:0002] mieszka w [PII:ADDRESS:0001|LOC].";
    const sent = "Asystent: sąd okręgowy, Elbląg. Powód [PII:PERSON:0002] mieszka w Nowym Targu.";
    expect(asAlreadySent(now, sent)).toBe(sent);
    for (const other of [sent.replace("Elbląg", "ul. Długa 5"), sent.replace("[PII:PERSON:0002]", "Jan Nowak"), sent.replace("okręgowy", "rejonowy"), undefined]) expect(asAlreadySent(now, other)).toBe(now);
  });

  it("sends a turn as before when a word is no longer taken for a name", () => {
    const now = "Asystent: kask nie miał wpływu na szkodę. | Numer szkody: 7 | [PII:ADDRESS:0001]\nSTATUS DOKUMENTU: szkic";
    const sent = "Asystent: kask nie miał wpływu na [PII:PERSON:0013]. | Numer [PII:PERSON:0013]: 7 | Elbląg\n[PII:FIRM:0004]: szkic";
    expect(asAlreadySent(now, sent)).toBe(sent);
    // A name known only now goes as a symbol at once; a changed turn goes as it is.
    expect(asAlreadySent(sent, now)).toBe(sent);
    expect(asAlreadySent(now.replace("kask", "pas"), sent)).toBe(now.replace("kask", "pas"));
    expect(asAlreadySent(now.replace("szkodę. |", "[PII:PERSON:0002]. |"), sent)).toBe(now.replace("szkodę. |", "[PII:PERSON:0002]. |"));
  });

  it("compares a whole large pleading with many addresses, and never fails on its size", () => {
    const passage = `${"Powód żąda zapłaty (art. 444 § 1 k.c.) [[LEXDOC:doc_1:1]] kwoty 122 181,12 zł. ".repeat(40)}Sąd w `;
    const now = `Asystent: ${`${passage}[PII:ADDRESS:0001], `.repeat(150)}koniec`;
    const sent = now.replaceAll("[PII:ADDRESS:0001]", "Elbląg");
    expect(now.length).toBeGreaterThan(400_000);
    expect(asAlreadySent(now, sent)).toBe(sent);
    expect(asAlreadySent(now, `${sent}!`)).toBe(now);
  });
});
