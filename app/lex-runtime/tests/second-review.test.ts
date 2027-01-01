import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderAdapter, ProviderStreamParams } from "../src/providers/types.js";
import { pleadingStepText } from "../src/process-pleading-draft.js";
import { LexSkillRegistry } from "../src/registry.js";
import { euroRatesForDueMonths, monthsNamed } from "../src/nbp-rates.js";
import { applyRemarks, materialChange, parseEdits } from "../src/second-review.js";
import { SafeSessionExecutor, SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";

const LETTER = `POZEW O ZAPŁATĘ\n\nWnoszę o zasądzenie 14 490 zł reszty ceny z umowy sprzedaży stołów.\n\nPozwana odebrała stoły w dniu 3 maja 2026 r. i napisała: „stoły są piękne, resztę zapłacę po niedzieli”.\n\nPozwana opóźnia się 14 dni z zapłatą (art. 481 § 1 k.c.).\n\n${"Dowód: umowa sprzedaży, protokół odbioru oraz wiadomości stron. ".repeat(3)}`;

describe("second review after a material change", () => {
  it("leaves one full stop where the correction brings its own", () => {
    const text = "Umowę zawarto 7 maja 2025 roku. Zapłata nastąpiła.";
    expect(applyRemarks(text, [{ from: "7 maja 2025 roku", to: "7 maja 2025 r." }], "").text).toBe("Umowę zawarto 7 maja 2025 r. Zapłata nastąpiła.");
  });

  it("leaves a field the author left open, even when the files hold a number for it", () => {
    const text = `Powód: Alfa sp. z o.o., KRS: ⬛ [UZUPEŁNIJ: numer z odpisu], NIP 5260250995. ${LETTER}`;
    const known = "Umowa: Alfa sp. z o.o., KRS 0000123456. Zapłacono 14 490 zł.";
    const field = "KRS: ⬛ [UZUPEŁNIJ: numer z odpisu]";
    const filled = applyRemarks(text, [{ from: field, to: "KRS: 0000123456" }], known);
    expect(filled.applied).toEqual([]);
    expect(filled.rejected[0]!.reason).toContain("zostawił puste");
    // Dropping a needless field, or a field for something other than a register number, still goes through.
    expect(applyRemarks(text, [{ from: `${field}, NIP 5260250995`, to: "NIP 5260250995" }], known).rejected).toEqual([]);
    expect(applyRemarks(`${LETTER} Zapłacono ⬛ zł.`, [{ from: "Zapłacono ⬛ zł", to: "Zapłacono 14 490 zł" }], known).rejected).toEqual([]);
  });

  it("tells a changed figure or rewritten passage from an editorial touch", () => {
    expect(materialChange(LETTER, LETTER.replace("stoły są", "stoły są"))).toEqual([]);
    expect(materialChange(LETTER, LETTER.replace("opóźnia się", "spóźnia się"))).toEqual([]);
    // The application's own marks are no change of the letter.
    expect(materialChange(LETTER, LETTER.replace("k.c.)", "k.c. ✅ [VER: https://x.pl/a.pdf, 2026-12-01])"))).toEqual([]);
    expect(materialChange(LETTER, LETTER.replace("14 dni", "13 dni"))[0]).toContain("liczby");
    expect(materialChange(LETTER, `${LETTER}\n${Array.from({ length: 30 }, (_, index) => `słowo${"abcdefghijklmnopqrstuvwxyząćęłńó"[index]}`).join(" ")}`)[0]).toContain("treść");
  });

  it("lets in only corrections the letter, the files or the reports support", () => {
    const result = applyRemarks(LETTER, [
      { from: "opóźnia się 14 dni", to: "opóźnia się 13 dni" },
      { from: "(art. 481 § 1 k.c.)", to: "(art. 482 § 1 k.c.)" },
      { from: "Wnoszę o zasądzenie 14 490 zł", to: "Wnoszę o zasądzenie 99 999 zł" },
      { from: "odebrała stoły w dniu 3 maja 2026 r.", to: "odebrała stoły w dniu ⬛ [UZUPEŁNIJ: data]" },
      { from: " i napisała: „stoły są piękne, resztę zapłacę po niedzieli”", to: "" },
      { from: "zdanie, którego nie ma", to: "nowe" },
      { from: "reszty ceny z umowy sprzedaży stołów.", to: "reszty ceny z umowy sprzedaży stołów, zgodnie z wyrokiem IV CSK 1/20." }
    ], "Pismo podaje 14 dni, z akt wynika 13 dni. 20 1");
    expect(result.applied.map((edit) => edit.to)).toEqual(["opóźnia się 13 dni"]);
    expect(result.rejected.map((edit) => edit.reason)).toEqual([
      "przepis niesprawdzony (art. 482)",
      "liczba bez źródła (99999)",
      "nowe puste pole",
      "usuwa cytat z dokumentu",
      "wskazanego fragmentu nie ma w piśmie",
      "orzeczenie niesprawdzone (IV CSK 1/20)"
    ]);
    expect(result.text).toBe(LETTER.replace("14 dni", "13 dni").trim());
  });

  // Small claim 2026-12-26: the compensation's sum was refused and its mentions went in, so the letter announced a claim
  // it did not make.
  it("puts linked corrections in together or not at all, and counts a sum from its sourced parts", () => {
    const edits = parseEdits([
      "=== POPRAWKA === UWAGA 1\nBYŁO: reszty ceny z umowy\nMA BYĆ: reszty ceny i 292,87 zł rekompensaty z umowy\n=== KONIEC POPRAWKI ===",
      "=== POPRAWKA === UWAGA 2\nBYŁO: opóźnia się 14 dni\nMA BYĆ: opóźnia się 13 dni\n=== KONIEC POPRAWKI ===",
      "=== POPRAWKA === UWAGA 1\nBYŁO: Pozwana odebrała stoły\nMA BYĆ: Rekompensata to 70 euro × 4,1839 zł = 292,87 zł, razem z ceną 14 490 zł daje 14 782,87 zł, po zaokrągleniu 14 783 zł. Pozwana odebrała stoły\n=== KONIEC POPRAWKI ==="
    ].join("\n\n"));
    expect(edits.map((edit) => edit.group)).toEqual(["1", "2", "1"]);
    const without = applyRemarks(LETTER, edits, "Z akt wynika 13 dni. Należy się 70 euro.");
    expect(without.text).toBe(LETTER.replace("14 dni", "13 dni").trim());
    expect(without.rejected).toHaveLength(2);
    const withRate = applyRemarks(LETTER, edits, "Z akt wynika 13 dni. Należy się 70 euro. Kurs 4,1839 zł.");
    expect(withRate.rejected).toEqual([]);
    expect(withRate.text).toContain("14 783 zł");
  });

  // Main claim 2026-12-26: thirteen corrections of one claim fell, because its sum stood twice, once in bold.
  it("finds a fragment by its exact marks and knows interest counted from a sum, a rate and days", () => {
    const text = `${LETTER}\n\n**Wartość: 14 490 zł**\n\nWartość: 14 490 zł to cena.`;
    const edits = [
      { from: "**Wartość: 14 490 zł**", to: "**Wartość: 14 537 zł**", group: "3" },
      { from: "Wartość: 14 490 zł to cena.", to: "Odsetki: 4 000,00 zł × 15,75% × 27 / 365 = 46,60 zł, z ceną 14 536,60 zł, po zaokrągleniu 14 537 zł.", group: "3" }
    ];
    expect(applyRemarks(text, edits, "4 000,00 zł, 15,75%, 27 dni, 365").rejected).toEqual([]);
    expect(applyRemarks(text, edits, "4 000,00 zł, 27 dni, 365").rejected).toHaveLength(2);
  });

  it("refuses a quote nobody has written", () => {
    expect(applyRemarks(LETTER, [{ from: "Pozwana opóźnia się", to: "Pozwana przyznała „nie zapłacę, bo nie mam pieniędzy” i opóźnia się" }], "").rejected[0]?.reason).toContain("cytat");
  });

  it("reads the euro rate of the last working day before each due month from the NBP, months only", async () => {
    expect(monthsNamed("termin 10 kwietnia 2025 r., wpłata 07.05.2025, odbiór 2025-04-14")).toEqual(["2025-04", "2025-05"]);
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify({ rates: [{ no: "061/A/NBP/2025", effectiveDate: "2025-03-28", mid: 4.1819 }, { no: "062/A/NBP/2025", effectiveDate: "2025-03-31", mid: 4.1839 }] }));
    }) as unknown as typeof fetch;
    expect(await euroRatesForDueMonths("Rekompensata; termin 10 kwietnia 2025 r.", fetcher)).toContain("4,1839 zł za 1 euro, kurs z 2025-03-31");
    expect(asked).toEqual(["https://api.nbp.pl/api/exchangerates/rates/a/eur/2025-03-21/2025-03-31/?format=json"]);
    expect(await euroRatesForDueMonths("Termin 10 kwietnia 2025 r.", fetcher)).toBe("");
  });

  it.each([true, false])("the application runs it when the author changed the reviewed letter (changed: %s)", async (changes) => {
    const corpus = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    corpus.scan();
    const verification = (() => ({ schemas: () => [], systemPromptAppendix: () => "", auditEvents: () => [], async runTools(calls: Array<{ id: string }>) { return calls.map((call) => ({ tool_use_id: call.id, content: "{}" })); } })) as never;
    const reviewed: string[] = [];
    const final = changes ? LETTER.replace("reszty ceny", "reszty ceny wraz z odsetkami od 4 maja 2026 r.") : LETTER;
    const adapter: ProviderAdapter = {
      id: "openai",
      label: "second",
      capabilities: { streaming: true, tools: true, reasoning: false, modelDiscovery: false },
      async stream(received: ProviderStreamParams) {
        const system = received.systemPrompt ?? "";
        if (/WARUNKI TEJ RECENZJI/u.test(system)) {
          reviewed.push(String(received.messages[0]!.content));
          return { fullText: "Pismo podaje 14 dni, z akt wynika 13 dni.\nPEER-UWAGI" };
        }
        if (/Wprowadzasz do gotowego pisma/u.test(system)) {
          return { fullText: "=== POPRAWKA ===\nBYŁO: opóźnia się 14 dni\nMA BYĆ: opóźnia się 13 dni\n=== KONIEC POPRAWKI ===\n\n| Uwaga | Decyzja | Powód |\n|---|---|---|\n| liczba dni | WPROWADZONA | akta |" };
        }
        if (!reviewed.length) await received.runTools?.([{ id: "r1", name: "independent_review", input: { draft: LETTER } }]);
        return { fullText: `RAPORT W3\n\n=== PISMO ===\n${final}\n=== KONIEC PISMA ===\n\nSTATUS PISMA: ⚠️ DRAFT — NIEZWERYFIKOWANY` };
      }
    };
    const providers = new ProviderRegistry();
    providers.register(adapter);
    const result = await new SafeSessionExecutor(corpus, new ProviderGateway(providers), undefined, verification).execute({
      query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}\nWykonaj recenzję końcową pisma.`,
      documentAttachments: [{ documentId: "doc_bbbbbbbbbbbbbbbbbbbbbbbb", sourceScope: "CHAT_UPLOAD", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: "Umowa sprzedaży stołów. Zapłata do dnia 3 maja 2026 r." }] }],
      processWorkflowContext: { stage: "W3", checkpoint: "CP-PEER", mode: "AUTO", draft: { version: 1, source: "PIPELINE", stage: "W3", text: LETTER } },
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
      mode: "PRAWNIK"
    } as never);
    const events = result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? [];
    const written = pleadingStepText(result.answer ?? "", LETTER);
    expect(reviewed).toHaveLength(changes ? 6 : 3);
    expect(events.some((event) => event.target === "PEER_REVIEW_SECOND_ROUND")).toBe(changes);
    expect(written.kind).toBe("FULL");
    if (written.kind === "FULL") expect(written.text.includes("13 dni")).toBe(changes);
    if (changes) expect(result.answer).toContain("## DRUGA RECENZJA");
  }, 120_000);
});
