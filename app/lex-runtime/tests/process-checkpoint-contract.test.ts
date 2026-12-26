import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHECKPOINT_RESOURCES, checkpointBlockedNotice, stepStoppedForUser, evaluateCheckpointOutput, processStepDone, processStepWroteDraft, readAtOtherCheckpoint } from "../src/process-checkpoint-contract.js";
import { PROCESS_PLEADING_CHECKPOINTS, createProcessPleadingState, acceptProcessPleadingStart } from "../src/process-pleading-state.js";
import { LexSkillRegistry } from "../src/registry.js";
import { completeProcessExecution, processCheckpointRegister, requireProcessExecutionPermit } from "../src/process-pleading-execution-gate.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

describe("pisma-procesowe-v3 checkpoint contract", () => {
  it("CP-PRE-W2: status bramki w każdym zapisie, werdykt z wiersza WYNIK, decyzja użytkownika zamyka GATE-STOP", () => {
    const missing = (text: string, facts = {}) => evaluateCheckpointOutput("CP-PRE-W2", `[CP-PRE-W2] ${text}`, facts).missing;
    for (const status of ["GATE-OK", "GATE‑WARN", "GATE – OK", "GATE: WARN"]) expect(missing(status), status).toEqual([]);
    expect(missing("bez statusu")).toEqual(["PRE-W2_STATUS_BRAMKI"]);
    const stop = "WYNIK PRE-W2: ⛔ GATE-STOP\nPo wyjaśnieniu możliwy GATE-WARN.";
    expect(missing(stop)).toEqual(["PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA"]);
    expect(missing(stop, { answered: true })).toEqual([]);
    expect(missing("Legenda: GATE-OK / GATE-WARN / GATE-STOP\nWYNIK: GATE-WARN")).toEqual([]);
    expect(stepStoppedForUser("CP-PRE-W2", `[CP-PRE-W2] ${stop}`)).toBe(true);
    expect(stepStoppedForUser("CP-W1", `[CP-PRE-W2] ${stop}`)).toBe(false);
    // Samo pytanie, bez nazwy kroku: też zatrzymanie bieżącego kroku.
    expect(stepStoppedForUser("CP-W1", "Proszę podać datę doręczenia.\n\n[CZEKAM NA ODPOWIEDŹ]")).toBe(true);
    expect(stepStoppedForUser("CP-W1", "Dalszy opis sprawy.")).toBe(false);
    expect(checkpointBlockedNotice("CP-PRE-W2", missing(stop))).toContain("napisz „tak”");
    expect(checkpointBlockedNotice("CP-PRE-W2", ["PRE-W2_STATUS_BRAMKI"])).toContain("napisz „Kontynuuj”");
  });

  it("covers every checkpoint of CP-REJESTR with existing files", () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const register = fs.readFileSync(path.join(CORPUS, "shared/CP-GATE.md"), "utf8");
    const ids = [...new Set([...register.matchAll(/^\s*\[(CP-[A-Za-z0-9-]+)\]/gm)].map((match) => match[1]))];
    expect([...ids].sort()).toEqual([...PROCESS_PLEADING_CHECKPOINTS].sort());
    for (const checkpoint of PROCESS_PLEADING_CHECKPOINTS) {
      expect(CHECKPOINT_RESOURCES[checkpoint].length).toBeGreaterThan(0);
      // As the application loads them: through the registry (JUR:<key> by the jurisdiction manifest).
      for (const resource of CHECKPOINT_RESOURCES[checkpoint]) expect(registry.resolveResource("pisma-procesowe-v3", resource), resource).toBeTruthy();
    }
  });

  it("requires the checkpoint report, by id or by its CP-REJESTR name", () => {
    expect(evaluateCheckpointOutput("CP-1a", "Analiza twierdzeń.\nET-2K: rekompensata ZGŁASZAM.\nRaport ET-4: zatwierdzone 3").missing).toEqual(["RAPORT_CP-1a"]);
    expect(evaluateCheckpointOutput("CP-1a", "✅ CHECKPOINT CLAIM-VALIDATION — ZAKOŃCZONY\nET-2K: rekompensata ZGŁASZAM.\nRaport ET-4: zatwierdzone 3").result).toBe("PASS");
  });

  it("CP-1a needs the ET-4 elimination list of MOD-ELIMINACJA-TEZ", () => {
    expect(evaluateCheckpointOutput("CP-1a", "[CP-1a] zakończony").missing).toEqual([expect.stringMatching(/^W1\.2a-POST_RAPORT_ET-4/u), expect.stringMatching(/^ET-2K_KOMPLETNOSC_ZADAN/u)]);
    expect(evaluateCheckpointOutput("CP-1a", "[CP-1a] zakończony\nŻądania: 2 zatwierdzone, 1 wyeliminowane. ET-2K: nie dotyczy, pismo bez żądań").result).toBe("PASS");
  });

  it("N/A only for a conditional checkpoint", () => {
    expect(evaluateCheckpointOutput("CP-1c-macierz", "[CP-1c-macierz] N/A — dostarczono jeden dokument").notApplicable).toMatch(/jeden dokument/);
    expect(evaluateCheckpointOutput("CP-W1", "[CP-W1] N/A").missing).toContain("CP-W1_NA_NIEDOZWOLONE");
  });

  it("reads the pleading's status in every form the skill writes it", () => {
    const missing = (status: string) =>
      evaluateCheckpointOutput("CP-PEER", `INFORMACJA WARUNKOWA\n${status}\nREJESTR KROKÓW\n| W3-RT | ⚠️ POMINIĘTY |`).missing.filter((item) => item.startsWith("ST-FINAL"));
    for (const status of ["STATUS PISMA: ⚠️ DRAFT", "│ STATUS DOKUMENTU: ⚠️ DRAFT — NIEZWERYFIKOWANY │", "## STATUS PISMA\n\n**⚠️ DRAFT — NIEZWERYFIKOWANY.** Pozostały 3 kroki."]) {
      expect(missing(status), status).toEqual([]);
    }
    for (const status of ["STATUS DOKUMENTU: ✅ FINAL — GOTOWE DO ZŁOŻENIA", "## STATUS PISMA\n\n**✅ FINAL**", "brak statusu"]) {
      expect(missing(status), status).toEqual(["ST-FINAL_STATUS_DRAFT_PRZY_POMINIETYCH"]);
    }
  });

  it("PRE-W2 status, W2 isolation and RAPORT D, ST-FINAL", () => {
    expect(evaluateCheckpointOutput("CP-PRE-W2", "[CP-PRE-W2] zakończony").missing).toContain("PRE-W2_STATUS_BRAMKI");
    expect(evaluateCheckpointOutput("CP-PRE-W2", "[CP-PRE-W2] GATE-STOP").missing).toContain("PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA");
    const w2 = evaluateCheckpointOutput("CP-ATAK", "[CP-ATAK] RAPORT D\nart. 471 KC (Dz. U. 2024 poz. 1061); wyrok SN z 1.01.2020, sygn. II CSK 123/19");
    expect(w2.missing).toEqual(["W2_IZOLACJA_DZ.U.", "W2_IZOLACJA_SYGNATURA_ORZECZENIA"]);
    // The application's own verification markers are not the draft citing Dz.U. (D16).
    expect(evaluateCheckpointOutput("CP-ATAK", "[CP-ATAK] RAPORT D\nart. 248 § 1 KPC ⚠️[WERYFIKACJA W3] ✅ [VER: Dz.U. 2026 poz. 468, s. 55, 2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)]").missing).toEqual([]);
    const peer = evaluateCheckpointOutput("CP-PEER", "[CP-PEER]\nSTATUS PISMA: ✅ FINAL — GOTOWE\nREJESTR KROKÓW\n[CP-1d] ⚠️ POMINIĘTY");
    expect(peer.missing).toEqual(["ST-FINAL_STATUS_DRAFT_PRZY_POMINIETYCH", "ST-FINAL_INFORMACJA_WARUNKOWA"]);
  });

  it("records an N/A with its reason and exposes it in the register", () => {
    let state = acceptProcessPleadingStart(createProcessPleadingState(`case_${"a".repeat(32)}`, "AUTO"));
    for (;;) {
      const permit = requireProcessExecutionPermit(state);
      if (permit.checkpoint === "CP-1b") {
        state = completeProcessExecution(state, permit, "[CP-1b] N/A — jedna ścieżka procesowa");
        break;
      }
      state = completeProcessExecution(state, permit);
    }
    expect(processCheckpointRegister(state).find((entry) => entry.checkpoint === "CP-1b")).toMatchObject({ status: "NA", reason: expect.stringMatching(/jedna ścieżka/) });
  });

  it("defers modules owned by other checkpoints to their own turn", () => {
    expect(readAtOtherCheckpoint("shared/MOD-MACIERZ-DOWOD-TEZA.md", "CP-1b")).toBe(true);
    expect(readAtOtherCheckpoint("shared/MOD-MACIERZ-DOWOD-TEZA.md", "CP-1c-macierz")).toBe(false);
    expect(readAtOtherCheckpoint("shared/MOD-RED-TEAM-WLASNY.md", "CP-1b")).toBe(true);
    expect(readAtOtherCheckpoint("shared/MOD-RED-TEAM-WLASNY.md", "CP-W1")).toBe(false);
    expect(readAtOtherCheckpoint("shared/MOD-GRAF-PRZYCZYNOWY.md", "CP-1c-lancuch")).toBe(false);
    expect(readAtOtherCheckpoint("pisma-procesowe-v3/references/AUTOMAT-STANOW.md", "CP-1b")).toBe(false);
  });

  it("lets a step before W3 stand on citations marked as unverified", () => {
    const marked = { result: "BLOCKED" as const, markedDraftOnly: true };
    expect(processStepDone(marked, "CP-1b")).toBe(true);
    expect(processStepDone(marked, "CP-ATAK")).toBe(true);
    // Every step: a soft finding is a warning on the draft, the sequence goes on to the letter (user, 2026-11-17).
    expect(processStepDone(marked, "CP-QUALITY")).toBe(true);
    expect(processStepDone(marked, "CP-PEER")).toBe(true);
    expect(processStepDone({ result: "BLOCKED" }, "CP-1b")).toBe(false);
    expect(processStepDone({ result: "PASS" }, "CP-PEER")).toBe(true);
  });

  it("keeps CP-PEER open when the independent reviewer stopped the pleading", () => {
    expect(processStepDone({ result: "PASS", peerVerdict: "PEER-STOP" }, "CP-PEER")).toBe(false);
    expect(processStepDone({ result: "BLOCKED", markedDraftOnly: true, peerVerdict: "PEER-STOP" }, "CP-PEER")).toBe(false);
    expect(processStepDone({ result: "PASS", peerVerdict: "PEER-UWAGI" }, "CP-PEER")).toBe(true);
    expect(processStepDone({ result: "PASS", peerVerdict: "PEER-STOP" }, "CP-AUDYT")).toBe(true);
    // The reviewer's corrections are still the draft's next version.
    expect(processStepWroteDraft({ result: "PASS", peerVerdict: "PEER-STOP" }, "CP-PEER")).toBe(true);
    expect(processStepWroteDraft({ result: "BLOCKED", peerVerdict: "PEER-STOP" }, "CP-PEER")).toBe(false);
    // The review's report lacked a part, its corrected version was whole; blocked citations keep the old one.
    expect(processStepWroteDraft({ result: "BLOCKED", peerVerdict: "PEER-STOP" }, "CP-PEER", "DEGRADED")).toBe(true);
    expect(processStepWroteDraft({ result: "BLOCKED", peerVerdict: "PEER-STOP" }, "CP-PEER", "BLOCKED")).toBe(false);
    expect(processStepWroteDraft({ result: "BLOCKED" }, "CP-AUDYT", "DEGRADED")).toBe(false);
  });
});

describe("a checkpoint left open: the notice for the user", () => {
  it("names what is missing in plain words and what to do next", async () => {
    const { blockedStepMissing, checkpointBlockedNotice, missingInWords } = await import("../src/process-checkpoint-contract.js");
    expect(missingInWords("RAPORT_CP-1a")).toBe("raport z etapu CP-1a");
    expect(missingInWords("CP-1a_NA_NIEDOZWOLONE")).toBe("etap CP-1a jest obowiązkowy, nie można go oznaczyć jako „nie dotyczy”");
    expect(missingInWords("W1.2a-POST_RAPORT_ET-4 (lista eliminacji żądań)")).toBe("lista eliminacji żądań");
    const missing = blockedStepMissing("CP-ATAK", "Atak: art. 6 KC, Dz.U. 2024 poz. 1061.\nSTATUS PISMA: GOTOWE DO ZŁOŻENIA");
    expect(missing).toContain("CP-PEER_REQUIRED_FOR_FINAL_STATUS");
    expect(missing).toContain("RAPORT_D_W2.4");
    const notice = checkpointBlockedNotice("CP-ATAK", missing);
    expect(notice).toContain("Etap CP-ATAK nie został zamknięty");
    expect(notice).toContain("raport D z etapu W2.4");
    expect(notice).toContain("nie wolno jeszcze powoływać przepisów");
    expect(notice).toContain("napisz „Kontynuuj”");
    expect(notice).not.toMatch(/RAPORT_|_W2\.4|CP-PEER_REQUIRED/);
    expect(checkpointBlockedNotice("CP-1a", [])).toContain("nie przeszła kontroli struktury etapu");
  });
});

describe("a completing round sends only what is missing", () => {
  it("asks for point edits and a supplement, not the answer again; a user's decision is not asked", async () => {
    const { checkpointCorrectionPrompt, correctableMissing } = await import("../src/process-checkpoint-contract.js");
    const prompt = checkpointCorrectionPrompt("CP-ATAK", ["W2_IZOLACJA_DZ.U.", "RAPORT_D_W2.4"]);
    expect(prompt).toContain("NIE przepisuj odpowiedzi");
    expect(prompt).toMatch(/Do zmiany w tym, co już jest \(wiersze JSON\):\n- W2_IZOLACJA_DZ\.U\./);
    expect(prompt).toMatch(/Do dopisania \(pod === DOPISEK ===\):\n- RAPORT_D_W2\.4/);
    expect(prompt).not.toContain("Podaj pełną odpowiedź");
    expect(correctableMissing(["PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA", "RAPORT_CP-PRE-W2"])).toEqual(["RAPORT_CP-PRE-W2"]);
  });

  it("puts the reply in place: edits applied, the supplement appended, a full rewrite recognised", async () => {
    const { applySupplement } = await import("../src/answer-corrections.js");
    const answer = "RAPORT A: atak strony przeciwnej, art. 6 KC (Dz.U. 2024 poz. 1061).\nWniosek: przygotować obronę.";
    const reply = '{"bylo": " (Dz.U. 2024 poz. 1061)", "ma_byc": ""}\n=== DOPISEK ===\nRAPORT D: przewidywane zarzuty.';
    const done = applySupplement(answer, reply);
    expect(done).toMatchObject({ rewritten: false, applied: 1, added: true });
    expect(done.text).not.toContain("Dz.U.");
    expect(done.text.endsWith("RAPORT D: przewidywane zarzuty.")).toBe(true);
    expect(done.text).toContain("Wniosek: przygotować obronę.");
    expect(applySupplement(answer, "RAPORT D: krótko.").text).toBe(`${answer}\n\nRAPORT D: krótko.`);
    const rewrite = `${answer}\nRAPORT D: zarzuty.`;
    expect(applySupplement(answer, rewrite)).toMatchObject({ rewritten: true, text: rewrite });
  });
});

describe("CP-QUALITY: zaślepki W2 po weryfikacji W3.1 (X P 19/26)", () => {
  const report = "CHECKPOINT CP-QUALITY — W3.1 ELI, W3.2 orzeczenia: wykonane.";
  it("zaślepka „— WERYFIKACJA W3” zostawia etap otwarty z poprawką do wykonania", () => {
    const result = evaluateCheckpointOutput("CP-QUALITY", `${report}\nPodstawą żądania są ⚠️[art. 24 § 1 k.c. — WERYFIKACJA W3] i art. 448 k.c.`);
    expect(result.missing).toContain("W3_ZASLEPKI_WERYFIKACJI");
  });
  it("przepis zweryfikowany albo oznaczony ⚠️ [NIEWERYFIKOWANE] zamyka etap", () => {
    expect(evaluateCheckpointOutput("CP-QUALITY", `${report}\nPodstawą żądania jest art. 24 § 1 k.c. ⚠️ [NIEWERYFIKOWANE] i art. 448 k.c.`).missing).not.toContain("W3_ZASLEPKI_WERYFIKACJI");
  });
  it("na etapie W2 zaślepka jest wymaganą formą (CP-ATAK)", () => {
    expect(evaluateCheckpointOutput("CP-ATAK", "RAPORT D\nCP-ATAK: ⚠️[art. 24 § 1 k.c. — WERYFIKACJA W3]").missing).not.toContain("W3_ZASLEPKI_WERYFIKACJI");
  });
});
