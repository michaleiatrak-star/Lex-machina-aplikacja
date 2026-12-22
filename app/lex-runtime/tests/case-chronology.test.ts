import { acknowledgedExchange, isTrivialChatCommand } from "../src/execution-engine.js";
import { describe, expect, it } from "vitest";
import { chronologyBlock, chronologyFromAnswer, chronologyText, queryWithChronology } from "../src/case-chronology.js";
import { latestUserTurn, parseSkillSelectionEnvelope, threadUserText } from "../src/skill-selection.js";

const TIMELINE = "## Oś czasu\n- 9.10.2024: porozumienie z pracownikiem\n- 3.12.2024: wezwanie do zapłaty 60 000 zł";

describe("oś czasu sprawy w pamięci", () => {
  it("zapisuje wynik chronologii (raport CHRONOLOGY_V1 albo skill chronologii w AUTO), nie inne odpowiedzi", () => {
    expect(chronologyFromAnswer({ answer: TIMELINE, status: "DRAFT_PRESENTABLE", reportClosed: true, now: "2026-10-15T10:00:00.000Z" })).toEqual({
      text: TIMELINE,
      updatedAt: "2026-10-15T10:00:00.000Z",
      source: "CHRONOLOGY_V1"
    });
    expect(chronologyFromAnswer({ answer: TIMELINE, status: "DRAFT_PRESENTABLE", taskSkill: "chronologia-sprawy-v1" })?.source).toBe("AUTO");
    expect(chronologyFromAnswer({ answer: TIMELINE, status: "DRAFT_PRESENTABLE", taskSkill: "analiza-sadowa-v6" })).toBeNull();
    expect(chronologyFromAnswer({ answer: TIMELINE, status: "BLOCKED", reportClosed: true })).toBeNull();
  });

  it("trafia do późniejszej pracy przed rozmową, jako wynik asystenta, bez zmiany prośby użytkownika", () => {
    const saved = { text: TIMELINE, updatedAt: "2026-10-15T10:00:00.000Z", source: "CHRONOLOGY_V1" as const };
    const first = "Przygotuj odpowiedź na pozew.";
    const block = chronologyBlock(saved, first)!;
    const query = queryWithChronology(`__LEX_SKILLS_V1__ {"auto":true}\n${first}`, block);
    expect(query.startsWith('__LEX_SKILLS_V1__ {"auto":true}\n\nAsystent: [Pamięć sprawy dołączona przez aplikację]\n[Oś czasu sprawy zapisana w sprawie 2026-10-15')).toBe(true);
    expect(latestUserTurn(parseSkillSelectionEnvelope(query).query)).toBe(first);
    expect(latestUserTurn(query)).toBe(first);
    expect(threadUserText(query)).not.toContain("porozumienie z pracownikiem");
    // A thread that still carries the same timeline gets no second copy.
    expect(chronologyBlock(saved, `Użytkownik: zrób chronologię\n\nAsystent: ${TIMELINE}`)).toBeNull();
  });
});

describe("case memory before the latest user turn (prompt cache)", () => {
  it("keeps the earlier conversation first and unchanged", async () => {
    const { queryWithChronology } = await import("../src/case-chronology.js");
    const query = "Użytkownik: pierwsze pytanie\n\nAsystent: odpowiedź\n\nUżytkownik: drugie pytanie";
    const withMemory = queryWithChronology(query, "[Rejestr]");
    expect(withMemory.startsWith("Użytkownik: pierwsze pytanie\n\nAsystent: odpowiedź\n\n")).toBe(true);
    expect(withMemory.endsWith("Asystent: [Pamięć sprawy dołączona przez aplikację]\n[Rejestr]\n\nUżytkownik: drugie pytanie")).toBe(true);
    expect(queryWithChronology("jedno pytanie", "[Rejestr]")).toBe("Asystent: [Pamięć sprawy dołączona przez aplikację]\n[Rejestr]\n\nUżytkownik: jedno pytanie");
  });
});

describe("the timeline alone (test 2026-12-20)", () => {
  const answer = [
    "⚠️ Uwaga: odpowiedź może nie mieć wszystkich części wymaganych dla tego rodzaju pracy.",
    "",
    "## Chronologia sprawy",
    "| Data | Zdarzenie |",
    "|---|---|",
    "| 4.05.2026 [[LEXDOCREF:docref_1]] | Przesłuchanie pokrzywdzonego |",
    "",
    "---",
    "⚖️ **Zastrzeżenie:** Niniejsza analiza ma charakter informacyjny. Nie stanowi",
    "porady prawnej ani opinii prawnej w rozumieniu art. 4 ust. 1 ustawy z dnia 26 maja 1982 r.",
    "– Prawo o adwokaturze ani art. 6 ust. 1 ustawy z dnia 6 lipca 1982 r. o radcach prawnych."
  ].join("\n");
  const table = "## Chronologia sprawy\n| Data | Zdarzenie |\n|---|---|\n| 4.05.2026 | Przesłuchanie pokrzywdzonego |";

  it("is kept without the disclaimer, the warnings and the passage links", () => {
    expect(chronologyText(answer)).toBe(table);
    expect(chronologyFromAnswer({ answer, status: "DRAFT_PRESENTABLE", reportClosed: true, now: "2026-12-20T10:00:00Z" })?.text).toBe(table);
  });

  it("is given to a later turn without them, also when kept before this cleaning", () => {
    const block = chronologyBlock({ text: answer, updatedAt: "2026-12-20T10:00:00Z", source: "CHRONOLOGY_V1" }, "Użytkownik: Przygotuj wniosek dowodowy.")!;
    expect(block).toContain("| 4.05.2026 | Przesłuchanie pokrzywdzonego |");
    expect(block).not.toMatch(/radcach prawnych|LEXDOCREF|⚠️/u);
  });
});

it("„ok” po dołączonej pamięci sprawy odpowiada na ostatnią odpowiedź asystenta, nie na pamięć", () => {
  const thread = (answer: string) => queryWithChronology(`Użytkownik: pytanie\n\nAsystent: ${answer}\n\nUżytkownik: ok`, "[Rejestr prac]\n- pozew");
  expect(isTrivialChatCommand(thread("Czy przygotować pozew?"))).toBe(false);
  expect(isTrivialChatCommand(thread("Termin wynosi 14 dni."))).toBe(true);
  expect(acknowledgedExchange(thread("Termin wynosi 14 dni."))).toBe("Asystent: Termin wynosi 14 dni.\n\nUżytkownik: ok");
});
