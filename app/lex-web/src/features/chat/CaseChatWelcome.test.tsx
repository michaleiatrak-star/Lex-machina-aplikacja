import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { appendChatSuggestion, CaseChatWelcome } from "./CaseChatWelcome";

describe("empty conversation suggestions", () => {
  it.each([true, false])("offers two draft actions (individual=%s)", (individual) => {
    const html = renderToStaticMarkup(
      <CaseChatWelcome individual={individual} readOnly={false} onSuggest={() => {}} />
    );
    expect(html).toContain(individual ? "W czym mogę pomóc?" : "Zacznij od tego, czego potrzebujesz.");
    expect(html).toContain(individual ? '>Zrozumieć umowę' : '>Podsumowanie');
    expect(html).toContain(individual ? '>Przygotować pismo' : '>Projekt pisma');
  });

  it("keeps archived conversations read-only", () => {
    const html = renderToStaticMarkup(
      <CaseChatWelcome individual={false} readOnly onSuggest={() => {}} />
    );
    expect(html).toContain("Sprawa archiwalna jest tylko do odczytu.");
    expect(html).not.toContain('type="button"');
  });

  it("keeps a drafted question when an example is chosen", () => {
    expect(appendChatSuggestion("", "Podsumuj.")).toBe("Podsumuj.");
    expect(appendChatSuggestion("Moje pytanie. ", "Podsumuj.")).toBe("Moje pytanie.\n\nPodsumuj.");
    expect(appendChatSuggestion("Podsumuj.\n\nMoje pytanie.", "Podsumuj.")).toBe("Podsumuj.\n\nMoje pytanie.");
    const fullDraft = "x".repeat(20_000);
    expect(appendChatSuggestion(fullDraft, "Podsumuj.")).toBe(fullDraft);
  });
});
