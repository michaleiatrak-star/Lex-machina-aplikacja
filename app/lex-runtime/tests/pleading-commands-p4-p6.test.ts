import { describe, expect, it } from "vitest";
import { caseWorkBlock, recordCaseWork, type CaseWorkItem } from "../src/case-work.js";
import { applyPleadingChatReply } from "../src/process-pleading-chat-reply.js";
import { acceptProcessPleadingStart, createProcessPleadingState, markProcessCheckpointReady, PROCESS_PLEADING_CHECKPOINTS } from "../src/process-pleading-state.js";
import { answersPleadingStep, asksForOtherTask, intoTheLetter } from "../src/workflow-lane.js";
import { workflowRevision } from "../src/workflow-revision.js";

const CASE = `case_${"a".repeat(32)}`;

// Comparison of step corrections, chat vs application (2026-12-21), points 4–6.
describe("P4: „sprawdź … i dodaj do pisma” zostaje w piśmie", () => {
  it("rozpoznaje polecenie, którego wynik ma trafić do pisma", () => {
    for (const text of [
      "Sprawdź orzecznictwo SN w sprawie przedawnienia i dodaj do pisma",
      "Znajdź wyroki o zachowku i uwzględnij je w uzasadnieniu",
      "Sprawdź art. 118 k.c. i powołaj go w piśmie",
      "Wyszukaj uchwały SN i wstaw wnioski do projektu pisma"
    ]) {
      expect(intoTheLetter(text), text).toBe(true);
      expect(answersPleadingStep(text), text).toBe(true);
    }
    // Still a task of its own when nothing goes into the letter, or the letter is excluded.
    for (const text of ["Znajdź orzecznictwo SN o przedawnieniu", "Nie pisz pisma, tylko sprawdź orzecznictwo i dodaj do analizy", "Przygotuj raport sytuacyjny"]) {
      expect(intoTheLetter(text), text).toBe(false);
    }
    expect(asksForOtherTask("Znajdź orzecznictwo SN o przedawnieniu")).toBe(true);
    expect(answersPleadingStep("Znajdź orzecznictwo SN o przedawnieniu")).toBe(false);
  });

  it("po projekcie pisma (CP-ATAK zamknięty) polecenie otwiera ponownie etap projektu", () => {
    const upToDraft = PROCESS_PLEADING_CHECKPOINTS.slice(0, PROCESS_PLEADING_CHECKPOINTS.indexOf("CP-ATAK") + 1);
    const revision = workflowRevision("PROCESS_PLEADING_V1", "Sprawdź orzecznictwo SN w sprawie przedawnienia i dodaj do pisma", upToDraft);
    expect(revision).toMatchObject({ checkpoint: "CP-ATAK", basis: "NAMED" });
    // Before the draft: no closed step to reopen, the running step takes it.
    expect(workflowRevision("PROCESS_PLEADING_V1", "Sprawdź orzecznictwo SN i dodaj do pisma", ["CP-1a", "CP-1b"])).toBeNull();
  });
});

describe("P5: uwagi w trybie automatycznym", () => {
  const auto = () => markProcessCheckpointReady(markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "AUTO")), "CP-1a"), "CP-1b");

  it("uwagi do pokazanej pracy wysyłają ostatni zamknięty etap do poprawy, z uwagami", () => {
    const reply = applyPleadingChatReply(auto(), "Dodaj zarzut przedawnienia", undefined, "Etap CP-1b zakończony. Strategia: A.");
    expect(reply.state.checkpoints["CP-1a"]).toBe("CLOSED");
    expect(reply.state.checkpoints["CP-1b"]).toBe("OPEN");
    expect(reply.revision).toEqual({ checkpoint: "CP-1b", remarks: "Dodaj zarzut przedawnienia" });
    expect(reply.note).toBe("Twoja odpowiedź: etap CP-1b wykonuję ponownie z Twoimi uwagami.");
  });

  it("odpowiedź na pytanie etapu i wybór opcji nie cofają etapu", () => {
    const asked = applyPleadingChatReply(auto(), "Dodaj zarzut przedawnienia", undefined, "Brakuje daty wymagalności. Podaj ją. [CZEKAM NA ODPOWIEDŹ]");
    expect(asked.revision).toBeUndefined();
    expect(asked.state.checkpoints["CP-1b"]).toBe("CLOSED");
    expect(applyPleadingChatReply(auto(), "b) ścieżka ugodowa", undefined, "Etap zakończony.").revision).toBeUndefined();
  });
});

describe("P6: polecenia poprawek obowiązują w dalszych krokach", () => {
  it("rejestr pokazuje polecenia osobno, na początku i nie traci ich przy pełnym rejestrze", () => {
    let items: CaseWorkItem[] = recordCaseWork([], { now: "2026-12-01T10:00:00.000Z", interjections: ["polecenie poprawki w „Pismo procesowe” do etapu CP-1b: Dodaj zarzut przedawnienia"] });
    const issues = Array.from({ length: 80 }, (_, i) => ({ key: `brak:${i}`, label: `brak ${i}` }));
    items = recordCaseWork(items, { now: "2026-12-02T10:00:00.000Z", openIssues: issues });
    expect(items.length).toBeLessThanOrEqual(60);
    expect(items.some((item) => item.kind === "INTERJECTION")).toBe(true);
    const block = caseWorkBlock(items)!;
    expect(block.startsWith("[Polecenia i korekty użytkownika")).toBe(true);
    expect(block).toContain("obowiązują w każdym dalszym kroku");
    expect(block).toContain("do etapu CP-1b: Dodaj zarzut przedawnienia");
    expect(block.indexOf("[Koniec poleceń]")).toBeLessThan(block.indexOf("[Prace wykonane wcześniej"));
  });
});
