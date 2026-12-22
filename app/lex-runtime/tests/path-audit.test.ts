// The audit of the executive skills' paths against the application (2026-12-22): each case is a deviation
// found by a probe, with the message or the answer that showed it.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analysisMatricesFromAnswer } from "../src/analysis-matrices.js";
import { chronologyBlock, chronologyFromAnswer, keepsEarlierTimeline } from "../src/case-chronology.js";
import { createChronologyState, completeChronologyCheckpoint, reopenChronologyFrom, withChronologyFinding } from "../src/chronology-state.js";
import { documentCoveragePrompt, orchestrateDocumentContext } from "../src/context-orchestrator.js";
import { suggestedContractMode } from "../src/contract-mode.js";
import { completeCourtAnalysisCheckpoint, COURT_ANALYSIS_CHECKPOINTS, createCourtAnalysisState, reopenCourtAnalysisFrom, withCourtFinding } from "../src/court-analysis-state.js";
import { pagesToReadFirst, requestedPages } from "../src/document-coverage.js";
import { isStepMessage, recallQuestion } from "../src/fact-matrix.js";
import { evaluateGuideOutput } from "../src/guide-session-state.js";
import { createOrderedCaseWorkflowState, orderedFindingsPrompt, withOrderedFinding } from "../src/ordered-case-workflow-state.js";
import { orderedCheckpointGaps, orderedStepNotApplicable } from "../src/ordered-checkpoint-contract.js";
import { carriedCheckpointResources, evaluateCheckpointOutput, finalGateRefused } from "../src/process-checkpoint-contract.js";
import { applyDeterministicProcessApplicability } from "../src/process-pleading-applicability.js";
import { acceptProcessPleadingStart, createProcessPleadingState, markProcessCheckpointReady } from "../src/process-pleading-state.js";
import { LexSkillRegistry } from "../src/registry.js";
import { requestIntent } from "../src/request-intent.js";
import type { SessionDocumentAttachment } from "../src/session-executor.js";
import { workflowRevision } from "../src/workflow-revision.js";

const CASE = `case_${"a".repeat(32)}`;
const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();

describe("umowy: tryb pracy z polecenia", () => {
  it.each([
    ["Zmień § 5 umowy na 30 dni.", "REDACTION"],
    ["Usuń karę umowną z umowy.", "REDACTION"],
    ["Zaproponuj zmiany do umowy.", "REDACTION"],
    ["Zaznacz zmiany w trybie śledzenia.", "REDACTION"],
    ["Dodaj do tej umowy karę umowną.", "SUPPLEMENT"],
    ["Potrzebuję aneksu do umowy najmu.", "SUPPLEMENT"],
    ["Przygotuj porozumienie zmieniające warunki pracy.", "SUPPLEMENT"],
    ["Przygotuj NDA.", "DRAFT"],
    ["Potrzebuję umowy najmu.", "DRAFT"],
    ["Chcę wzór ugody.", "DRAFT"],
    ["Przeanalizuj umowę i zaproponuj zmiany.", "ANALYSIS"],
    ["Co zmienić w tej umowie?", "ANALYSIS"],
    ["Czy usunąć karę umowną?", "ANALYSIS"],
    ["Chcę podpisać umowę, sprawdź ją.", "ANALYSIS"],
    ["Potrzebuję analizy umowy.", "ANALYSIS"]
  ])("%s -> %s", (text, mode) => {
    expect(suggestedContractMode(text)).toBe(mode);
  });
});

describe("rozpoznanie zadania", () => {
  it.each([
    ["Napisz pismo przygotowawcze w tej sprawie.", "pisma-procesowe-v3"],
    ["Przygotuj kontrprzesłuchanie świadka Nowaka.", "przesluchanie-swiadkow-v2-min90"],
    ["Podsumuj sprawę.", "raport-sytuacyjny-v2"],
    ["Co ustaliliśmy do tej pory?", "raport-sytuacyjny-v2"],
    ["Zrób umowę najmu lokalu.", "analizator-umow-v1"],
    ["Przygotuj list intencyjny.", "analizator-umow-v1"]
  ])("%s -> %s", (text, skill) => {
    expect(requestIntent(text, () => true)?.primary).toBe(skill);
  });
});

describe("pismo procesowe: kontrakty kroków", () => {
  it("krok dostaje tylko własne moduły (koniec bloku „⛔ STOP [CP] →” i „[CP] INFORMACYJNY →”)", () => {
    // Before: the evidence scan and the attack on the draft came with the choice of strategy (92k characters).
    for (const checkpoint of ["CP-1b", "CP-1d"] as const) expect(carriedCheckpointResources(registry, checkpoint), checkpoint).toEqual([]);
  });

  it("status innego kroku i lista zamkniętych nie robią z wykonanego kroku N/A", () => {
    expect(evaluateCheckpointOutput("CP-1c-skan", "[CP-1c-skan] ✅ ZAMKNIĘTY\nZamknięte: CP-1a, CP-1c-skan, CP-1b N/A").notApplicable).toBeNull();
    expect(evaluateCheckpointOutput("CP-W1", "[CP-W1] ✅ raport; [CP-1d-anomalie] N/A").missing.join()).not.toContain("NA_NIEDOZWOLONE");
    expect(evaluateCheckpointOutput("CP-1c-skan", "[CP-1c-skan] N/A — 0 plików").notApplicable).toContain("0 plików");
  });

  it("N/A przy obecnych plikach jest brakiem, a licznik „POMINIĘTY: 0” nim nie jest", () => {
    const report = evaluateCheckpointOutput("CP-1c-macierz", "[CP-1c-macierz] N/A — sprawa prosta", { evidenceFiles: 3 });
    expect(report.notApplicable).toBeNull();
    expect(report.missing.join()).toContain("NA_WARUNEK_SPELNIONY");
    expect(evaluateCheckpointOutput("CP-1c-macierz", "[CP-1c-macierz] N/A — 1 dowód", { evidenceFiles: 1 }).notApplicable).toContain("N/A");
    const peer = "[CP-PEER] ✅\nREJESTR KROKÓW\nWYKONANY: 16\n⚠️ POMINIĘTY: 0\n○ OCZEKUJE: brak\nSTATUS PISMA: FINAL";
    expect(evaluateCheckpointOutput("CP-PEER", peer).missing.join()).not.toContain("ST-FINAL");
    expect(evaluateCheckpointOutput("CP-PEER", peer.replace("POMINIĘTY: 0", "POMINIĘTY: 2")).missing.join()).toContain("ST-FINAL");
  });

  it("pliki dodane po „0 plików” otwierają skan dowodów", () => {
    let state = acceptProcessPleadingStart(createProcessPleadingState(CASE, "AUTO"));
    state = markProcessCheckpointReady(state, "CP-1a");
    state = markProcessCheckpointReady(state, "CP-1b");
    const none = applyDeterministicProcessApplicability(state, { fileCount: 0, complete: true, source: "ENCRYPTED_CASE_UPLOADS" }).state;
    expect(none.checkpoints["CP-1c-skan"]).toBe("NA");
    const added = applyDeterministicProcessApplicability(none, { fileCount: 2, complete: true, source: "ENCRYPTED_CASE_UPLOADS" });
    expect(added.nextCheckpoint).toBe("CP-1c-skan");
    expect(added.state.checkpoints["CP-1a"]).toBe("CLOSED");
    // The same count changes nothing the second time.
    expect(applyDeterministicProcessApplicability(added.state, { fileCount: 2, complete: true, source: "ENCRYPTED_CASE_UPLOADS" }).state.revision).toBe(added.state.revision);
  });
});

describe("analiza sądowa, chronologia, dowody, świadkowie", () => {
  it("wynik zamkniętego kroku zostaje dla następnych i znika po jego cofnięciu", () => {
    let court = createCourtAnalysisState(CASE);
    for (const checkpoint of COURT_ANALYSIS_CHECKPOINTS.slice(0, 3)) court = withCourtFinding(completeCourtAnalysisCheckpoint(court, checkpoint, ["audit:test"]), checkpoint, `wynik ${checkpoint}`);
    expect(Object.keys(court.findings!)).toHaveLength(3);
    expect(Object.keys(reopenCourtAnalysisFrom(court, "PASS_I_ISOLATION_CLEAN").findings!)).toEqual(["SD_VER_COMPLETE"]);
    const chronology = withChronologyFinding(completeChronologyCheckpoint(createChronologyState(CASE), "DOCUMENT_INVENTORY_COMPLETE", ["audit:test"]), "DOCUMENT_INVENTORY_COMPLETE", "DOK-01");
    expect(chronology.findings!.DOCUMENT_INVENTORY_COMPLETE!.text).toBe("DOK-01");
    expect(reopenChronologyFrom(chronology, "DOCUMENT_INVENTORY_COMPLETE").findings).toEqual({});
  });

  it("długi wynik zachowuje początek i koniec ze znacznikiem skrótu; ocena dowodów trafia do świadków", () => {
    const state = withOrderedFinding(createOrderedCaseWorkflowState("EVIDENCE_ANALYSIS_V1", CASE), "AD-KROK3-WYKONANIE", `POCZĄTEK ${"A".repeat(15_000)} KROK 3B`);
    const text = state.findings!["AD-KROK3-WYKONANIE"]!.text;
    expect(text).toContain("POCZĄTEK");
    expect(text).toContain("KROK 3B");
    expect(text).toContain("skrócono środek");
    expect(orderedFindingsPrompt({ workflowId: "WITNESS_QUESTIONING_V1" }, "KROK-0-KONTEKST", 40_000, [{ title: "ocena dowodów", text: "MACIERZ" }])).toContain("MACIERZ");
  });

  it("blok warunkowy bez warunku nie ma braków, a przy spełnionym warunku ma", () => {
    const text = "BLOK H — N/A: D3=NIE i D4=NIE, brak kwestii spornych.";
    expect(orderedCheckpointGaps("EVIDENCE_ANALYSIS_V1", "AD-BLOKH-DIS", text)).toEqual([]);
    expect(orderedStepNotApplicable("AD-BLOKH-DIS", text)).toContain("D3=NIE");
    const router = { "AD-KROK2-ROUTER": { text: "D3. Kwestie sporne: TAK", at: "2026-12-22T00:00:00.000Z" } };
    expect(orderedCheckpointGaps("EVIDENCE_ANALYSIS_V1", "AD-BLOKH-DIS", text, router).length).toBeGreaterThan(0);
    expect(orderedCheckpointGaps("EVIDENCE_ANALYSIS_V1", "AD-KROK0a-MODE", "[MODE B: Dwustronny]")).toEqual([]);
  });

  it("odmowa bramki przed raportem jest rozpoznana, szablon „TAK / NIE” i zgoda nie", () => {
    expect(finalGateRefused("GATE: RAPORT KOŃCOWY ZATWIERDZONY: NIE — brak odczytu D3")).toBe(true);
    expect(finalGateRefused("GATE: RAPORT KOŃCOWY ZATWIERDZONY: TAK")).toBe(false);
    expect(finalGateRefused("GATE: RAPORT KOŃCOWY ZATWIERDZONY: TAK / NIE [blokada jeśli NIE]")).toBe(false);
  });

  it.each([
    ["COURT_ANALYSIS_V1", "Wróć do drugiego przejścia i popraw kwalifikację.", "PASS_II_SOURCES_VERIFIED"],
    ["COURT_ANALYSIS_V1", "Popraw Przejście III.", "FIRST_VERIFICATION_COMPLETE"],
    ["COURT_ANALYSIS_V1", "Popraw analizę adversarialną.", "FIRST_VERIFICATION_COMPLETE"],
    ["COURT_ANALYSIS_V1", "Popraw raport końcowy: ocena podstawy prawnej jest błędna.", "FINAL_REPORT_PRESENTED"],
    ["COURT_ANALYSIS_V1", "Popraw macierz fakt – norma.", "PASS_II_SOURCES_VERIFIED"]
  ] as const)("%s: %s -> %s", (workflow, message, checkpoint) => {
    expect(workflowRevision(workflow, message, COURT_ANALYSIS_CHECKPOINTS)?.checkpoint).toBe(checkpoint);
  });

  it("macierz pod długim nagłówkiem jest zapisywana", () => {
    const [matrix] = analysisMatricesFromAnswer("## Wiadomość 2 — PRZEJŚCIE II — KWALIFIKACJA PRAWNA: MACIERZ FAKT-NORMA\n| Fakt nr | Norma | Znamię | Status |\n|---|---|---|---|\n| F1 | art. 415 KC | wina | SPEŁNIONE |");
    expect(matrix?.rows).toHaveLength(1);
  });

  it("odpowiedź o jednej dacie nie zastępuje osi czasu, a skrót osi zachowuje indeks sprzeczności", () => {
    const auto = (answer: string) => chronologyFromAnswer({ answer, status: "DRAFT_PRESENTABLE", taskSkill: "chronologia-sprawy-v1" });
    expect(auto("Data 5.05 jest sporna, bo dwa dokumenty podają inną.")).toBeNull();
    const timeline = auto("OŚ CZASU\n| 2024-05-05 | umowa |\n| 2024-06-01 | faktura |\n| 2024-07-01 | wezwanie |")!;
    expect(timeline.source).toBe("AUTO");
    expect(keepsEarlierTimeline({ ...timeline, source: "CHRONOLOGY_V1", text: "x".repeat(5_000) }, timeline)).toBe(true);
    const block = chronologyBlock({ ...timeline, text: `# OŚ CZASU\n${"| 2024-05-05 | zdarzenie |\n".repeat(700)}\n## INDEKS SPRZECZNOŚCI\nS-01 data umowy` }, "")!;
    expect(block).toContain("S-01 data umowy");
    expect(block.length).toBeLessThan(13_000);
  });
});

describe("odczyt częściowy i powrót do treści spoza kontekstu", () => {
  const attachment = (): SessionDocumentAttachment =>
    ({
      documentId: "doc_long",
      title: "opinia.pdf",
      selectedByUser: true,
      totalPages: 40,
      chunks: Array.from({ length: 40 }, (_, index) => ({ index, pageStart: index + 1, pageEnd: index + 1, text: `Strona ${index + 1}. ${"treść opinii biegłego ".repeat(170)}` }))
    }) as unknown as SessionDocumentAttachment;
  const pagesSent = (priorityPages?: Map<string, Array<[number, number]>>) => {
    const sent = orchestrateDocumentContext({ attachments: [attachment()], query: "Użytkownik: Dokończ analizę", modelContextTokens: 64_000, ...(priorityPages ? { priorityPages } : {}) } as never);
    return sent.attachments[0]!.chunks.filter((chunk) => chunk.representation !== "EXTRACTIVE_DIGEST").map((chunk) => chunk.pageStart);
  };

  it("strony wskazane albo nieodczytane idą pierwsze, w kolejności pliku; bez nich nic się nie zmienia", () => {
    const usual = pagesSent();
    expect(usual[0]).toBe(1);
    expect(usual).not.toContain(38);
    const asked = pagesSent(new Map([["doc_long", [[35, 40]]]]));
    expect(asked).toEqual(expect.arrayContaining([35, 36, 37, 38, 39, 40]));
    expect(asked).toEqual([...asked].sort((a, b) => a - b));
  });

  it("czyta strony z polecenia i braki z rejestru prac", () => {
    expect(requestedPages("Dokończ analizę dokumentu „opinia.pdf”: przeczytaj s. 12–20 i 25.")).toEqual([[12, 20], [25, 25]]);
    expect(requestedPages("Na stronie 5 jest błąd.")).toEqual([]);
    const documents = [{ documentId: "doc_long", title: "opinia.pdf", totalPages: 40 }, { documentId: "doc_2", title: "umowa.pdf", totalPages: 60 }];
    expect([...pagesToReadFirst("Przeczytaj strony 30-32 z opinia.pdf", documents).keys()]).toEqual(["doc_long"]);
    expect(pagesToReadFirst("Kontynuuj.", documents, new Map([["doc_2", [[20, 60]]]])).get("doc_2")).toEqual([[20, 60]]);
  });

  it("model wie, które strony dosłano teraz", () => {
    const whole = attachment();
    const part = { ...whole, chunks: whole.chunks.slice(34) };
    expect(documentCoveragePrompt([whole], [part], { local: true, readTool: null, priorityPages: new Map([["doc_long", [[35, 40]]]]) })).toContain("DOSŁANE TERAZ s. 35–40");
  });

  it("„Kontynuuj” i „tak” przypominają macierz słowami ostatniego polecenia", () => {
    const query = "Użytkownik: Oceń karę umowną za opóźnienie.\n\nAsystent: Krok 1.\n\nUżytkownik: Kontynuuj.";
    expect(isStepMessage("Kontynuuj.")).toBe(true);
    expect(isStepMessage("tak")).toBe(true);
    expect(recallQuestion(query)).toBe("Oceń karę umowną za opóźnienie.");
    expect(recallQuestion("Użytkownik: Jaki jest termin zapłaty?")).toBe("Jaki jest termin zapłaty?");
  });
});

describe("przewodnik: jedno pytanie", () => {
  const state = { interactionMode: "PROWADZENIE", pendingIrreversibleAction: null } as const;
  it("cytat i warianty odpowiedzi nie są kolejnymi pytaniami, dwa pytania są", () => {
    expect(evaluateGuideOutput(state, "Sąd zapyta: „Czy strony zawarły umowę?”\nKiedy odebrałeś pismo?\nA) w tym tygodniu?\nB) wcześniej?").result).toBe("PASS");
    expect(evaluateGuideOutput(state, "Kiedy odebrałeś pismo? Kto je podpisał?").result).toBe("BLOCKED");
  });
});
