import { describe, expect, it } from "vitest";
import { reopenedSteps, revisionNotice, workflowRevision } from "../src/workflow-revision.js";
import { COURT_ANALYSIS_CHECKPOINTS, completeCourtAnalysisCheckpoint, createCourtAnalysisState, reopenCourtAnalysisFrom } from "../src/court-analysis-state.js";
import { createChronologyState, completeChronologyCheckpoint, reopenChronologyFrom } from "../src/chronology-state.js";
import { acceptProcessPleadingStart, createProcessPleadingState, reopenProcessPleadingFrom, nextRequiredProcessCheckpoint } from "../src/process-pleading-state.js";
import { completeOrderedCaseExecution, createOrderedCaseWorkflowState, requireOrderedCaseExecutionPermit, reopenOrderedCaseFrom } from "../src/ordered-case-workflow-state.js";

const CASE = "case_" + "a".repeat(32);
const REF = ["artifact://artifact_" + "0".repeat(32)];
const court = ["SD_VER_COMPLETE", "PASS_I_ISOLATION_CLEAN", "PASS_II_SOURCES_VERIFIED"];

describe("workflowRevision", () => {
  it("takes the step the command names, the earliest one", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1", "Pominąłeś świadka Jana Kowalskiego w mapie faktów, uwzględnij go.", court)).toMatchObject({ checkpoint: "PASS_I_ISOLATION_CLEAN", basis: "NAMED" });
    expect(workflowRevision("COURT_ANALYSIS_V1", "Wróć do Przejścia I i popraw kwalifikację.", court)).toMatchObject({ checkpoint: "PASS_I_ISOLATION_CLEAN" });
    expect(workflowRevision("COURT_ANALYSIS_V1", "Przebuduj kwalifikację prawną, bo nie uwzględniłeś art. 286 k.k.", court)).toMatchObject({ checkpoint: "PASS_II_SOURCES_VERIFIED", basis: "NAMED" });
  });
  it("the reviewers' remarks go to the final review, a question about them nowhere", () => {
    const closed = ["CP-1a", "CP-ATAK", "CP-QUALITY", "CP-AUDYT", "CP-PEER"];
    for (const message of ["Wprowadź uwagi recenzentów do pisma.", "Popraw projekt według uwag z recenzji.", "Uwzględnij uwagi sędziego i red teamu."]) {
      expect(workflowRevision("PROCESS_PLEADING_V1", message, closed)?.checkpoint, message).toBe("CP-PEER");
    }
    expect(workflowRevision("PROCESS_PLEADING_V1", "Co oznacza uwaga recenzenta o art. 433?", closed)).toBeNull();
    expect(workflowRevision("PROCESS_PLEADING_V1", "Popraw w projekcie żądanie odsetek.", closed)?.checkpoint).toBe("CP-ATAK");
  });

  it("sends a changed fact to the step establishing the facts", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1", "Chodziło o 15 000 zł, nie 1 500 zł.", court)).toMatchObject({ checkpoint: "PASS_I_ISOLATION_CLEAN", basis: "FACTS" });
    expect(workflowRevision("PROCESS_PLEADING_V1", "Uzupełniam: umowa była zawarta ustnie 3 marca 2025 r.", ["CP-1a", "CP-1b"])).toMatchObject({ checkpoint: "CP-1a", basis: "FACTS" });
  });
  it("sends a complaint with no step named to the last closed one", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1", "Pominąłeś istotny argument przeciwnika, popraw.", court)).toMatchObject({ checkpoint: "PASS_II_SOURCES_VERIFIED", basis: "LAST" });
  });
  it("is no correction: a continuation, a question, a forward-only instruction, a step not done yet", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1", "Kontynuuj.", court)).toBeNull();
    expect(workflowRevision("COURT_ANALYSIS_V1", "Jaki jest termin na apelację?", court)).toBeNull();
    expect(workflowRevision("COURT_ANALYSIS_V1", "W dalszych krokach uwzględnij, że klient chce ugody.", court)).toBeNull();
    expect(workflowRevision("COURT_ANALYSIS_V1", "Popraw raport końcowy.", court)).toBeNull();
    expect(workflowRevision("COURT_ANALYSIS_V1", "Pominąłeś świadka, popraw.", [])).toBeNull();
  });
  it("lists the reopened steps and announces them", () => {
    const revision = workflowRevision("COURT_ANALYSIS_V1", "Popraw mapę faktów.", court)!;
    const reopened = reopenedSteps("COURT_ANALYSIS_V1", revision, court);
    expect(reopened).toEqual(["Przejście I: mapa faktów", "Przejście II: kwalifikacja prawna"]);
    expect(revisionNotice(revision, reopened)).toMatch(/^Poprawka: krok „Przejście I: mapa faktów” wykonuję ponownie.*Przejście II/u);
  });
});

describe("reopen from a step", () => {
  it("court: the step and the later ones open again, also after the analysis is complete", () => {
    const complete = COURT_ANALYSIS_CHECKPOINTS.reduce((state, checkpoint) => completeCourtAnalysisCheckpoint(state, checkpoint, REF), createCourtAnalysisState(CASE));
    const reopened = reopenCourtAnalysisFrom(complete, "PASS_I_ISOLATION_CLEAN");
    expect(reopened.stage).toBe("PASS_I_FACTS");
    expect(reopened.closedCheckpoints).toEqual(["SD_VER_COMPLETE"]);
    expect(reopened.revision).toBe(complete.revision + 1);
    expect(() => reopenCourtAnalysisFrom(createCourtAnalysisState(CASE), "PASS_I_ISOLATION_CLEAN")).toThrow("COURT_ANALYSIS_REOPEN_INVALID");
  });
  it("chronology", () => {
    let state = createChronologyState(CASE);
    state = completeChronologyCheckpoint(state, "DOCUMENT_INVENTORY_COMPLETE", REF);
    state = completeChronologyCheckpoint(state, "THREAD_IDENTIFICATION_COMPLETE", REF);
    const reopened = reopenChronologyFrom(state, "DOCUMENT_INVENTORY_COMPLETE");
    expect(reopened.stage).toBe("INVENTORY");
    expect(reopened.closedCheckpoints).toEqual([]);
  });
  it("ordered: findings of the reopened steps are dropped", () => {
    let state = createOrderedCaseWorkflowState("WITNESS_QUESTIONING_V1", CASE);
    for (let index = 0; index < 5; index += 1) state = completeOrderedCaseExecution(state, requireOrderedCaseExecutionPermit(state), REF);
    state = { ...state, findings: { "KROK-0-KONTEKST": { text: "a", at: state.updatedAt }, "W1-INTAKE": { text: "b", at: state.updatedAt } } };
    const reopened = reopenOrderedCaseFrom(state, "W1-INTAKE");
    expect(reopened.closedCheckpoints).toHaveLength(4);
    expect(Object.keys(reopened.findings ?? {})).toEqual(["KROK-0-KONTEKST"]);
    expect(requireOrderedCaseExecutionPermit(reopened).checkpoint).toBe("W1-INTAKE");
  });
  it("pleading: back to DRAFT from the named step", () => {
    let state = acceptProcessPleadingStart(createProcessPleadingState(CASE, "AUTO"));
    state = { ...state, checkpoints: { ...state.checkpoints, "CP-1a": "CLOSED", "CP-1b": "CLOSED" } };
    const reopened = reopenProcessPleadingFrom(state, "CP-1a", "poprawka użytkownika: umowa była ustna");
    expect(reopened.checkpoints["CP-1a"]).toBe("OPEN");
    expect(reopened.checkpoints["CP-1b"]).toBe("OPEN");
    expect(reopened.documentStatus).toBe("DRAFT");
    expect(nextRequiredProcessCheckpoint(reopened)).toBe("CP-1a");
  });
  it("a new assignment asking what is missing opens no closed step", () => {
    const closed = ["DOCUMENT_INVENTORY_COMPLETE", "THREAD_IDENTIFICATION_COMPLETE", "EVENT_EXTRACTION_COMPLETE", "TEMPORAL_GATE_COMPLETE", "CONTRADICTION_INDEX_COMPLETE", "CHRONOLOGY_REPORT_COMPLETE"];
    for (const text of [
      "Oceń materiał dowodowy z punktu widzenia powoda: co jest udowodnione, czego brakuje i gdzie są sprzeczności.",
      "Sprawdź, jakich dokumentów brakuje w aktach, i opisz sprzeczności.",
      "Przygotuj wykaz sprzeczności i napisz, czego brakuje."
    ]) expect(workflowRevision("CHRONOLOGY_V1", text, closed), text).toBeNull();
    expect(workflowRevision("CHRONOLOGY_V1", "W indeksie sprzeczności brakuje rozbieżności dat na fakturze.", closed)?.checkpoint).toBe("CONTRADICTION_INDEX_COMPLETE");
    expect(workflowRevision("CHRONOLOGY_V1", "Popraw indeks sprzeczności: pominąłeś notę.", closed)?.checkpoint).toBe("CONTRADICTION_INDEX_COMPLETE");
  });
});
