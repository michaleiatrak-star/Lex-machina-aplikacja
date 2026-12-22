import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asksForAutomaticSteps, declinesPleadingStart, generalLaneQuery, LANE_NOTICES, withNotices } from "../src/workflow-lane.js";
import { parseSkillSelectionEnvelope, SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";
import { automaticContractMode, suggestedContractMode } from "../src/contract-mode.js";

const EXECUTION = ["pisma-procesowe-v3", "pisma-proste-v2", "orzeczenia-sadowe-v2", "analizator-umow-v1"];

describe("general way of a turn (workflow-lane.ts)", () => {
  it("drops the stateful workflow skills from the envelope and keeps the user's other choices", () => {
    const query = `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({
      auto: false,
      manual: ["pisma-procesowe-v3", "orzeczenia-sadowe-v2"],
      caseType: ["pisma-procesowe-v3"],
      domains: ["dr-02-prawo-cywilne-rodzinne-gospodarcze"],
      workflow: "pisma-procesowe-v3"
    })}\nPrzygotuj pismo.\n\nAsystent: Raport.\n\nUżytkownik: Jaki jest termin?`;
    const next = generalLaneQuery(query, EXECUTION);
    const envelope = parseSkillSelectionEnvelope(next);
    expect(envelope.manualSkills).toEqual(["orzeczenia-sadowe-v2"]);
    expect(envelope.workflowExecutionSkill).toBeNull();
    expect(envelope.executionRestrictionActive).toBe(true);
    expect(envelope.executionAllowList).toEqual(["pisma-proste-v2", "orzeczenia-sadowe-v2"]);
    expect(envelope.domainAllowList).toEqual(["dr-02-prawo-cywilne-rodzinne-gospodarcze"]);
    expect(envelope.automatic).toBe(false);
    expect(envelope.query).toBe("Przygotuj pismo.\n\nAsystent: Raport.\n\nUżytkownik: Jaki jest termin?");
  });

  it("adds an envelope to a message without one and narrows an allow-list the user gave", () => {
    const plain = parseSkillSelectionEnvelope(generalLaneQuery("Jaki jest termin na apelację?", EXECUTION));
    expect(plain.automatic).toBe(true);
    expect(plain.executionAllowList).not.toContain("pisma-procesowe-v3");
    expect(plain.query).toBe("Jaki jest termin na apelację?");
    const limited = parseSkillSelectionEnvelope(
      generalLaneQuery(`${SKILL_SELECTION_ENVELOPE_PREFIX} {"auto":true,"manual":[],"execution":["analizator-umow-v1","pisma-proste-v2"]}\nPytanie`, EXECUTION)
    );
    expect(limited.executionAllowList).toEqual(["pisma-proste-v2"]);
  });

  it("reads the start's refusal and the request for automatic steps", () => {
    for (const text of ["b", "b) Nie — zakończ lub wyjaśnij wątpliwości", "nie", "Nie, jeszcze nie."]) expect(declinesPleadingStart(text), text).toBe(true);
    for (const text of ["a", "tak", "Przygotuj odpowiedź na pozew", "niezależnie od tego przygotuj pismo", "bez"]) expect(declinesPleadingStart(text), text).toBe(false);
    expect(asksForAutomaticSteps("Przygotuj pozew automatycznie")).toBe(true);
    expect(asksForAutomaticSteps("Napisz apelację bez potwierdzania etapów")).toBe(true);
    expect(asksForAutomaticSteps("Przygotuj odpowiedź na pozew")).toBe(false);
  });

  it("puts the notices at the head of the answer, in Polish, without English workflow terms", () => {
    expect(withNotices("Odpowiedź.", ["A.", "B."])).toBe("A.\n\nB.\n\nOdpowiedź.");
    expect(withNotices("Odpowiedź.", [])).toBe("Odpowiedź.");
    const texts = [
      LANE_NOTICES.pleadingStarted("CHECKPOINT"),
      LANE_NOTICES.pleadingStarted("AUTO"),
      LANE_NOTICES.pleadingStartAccepted,
      LANE_NOTICES.pleadingNotRequested,
      LANE_NOTICES.pleadingStartPending,
      LANE_NOTICES.pleadingConfirmationPending("CP-W1"),
      LANE_NOTICES.pleadingFinal(),
      LANE_NOTICES.pleadingFinal("DRAFT"),
      LANE_NOTICES.workflowComplete("Analiza sądowa"),
      LANE_NOTICES.caseRequired("Analiza umowy"),
      LANE_NOTICES.serviceUnavailable("Chronologia sprawy"),
      LANE_NOTICES.contractModeSet("Analiza umowy")
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/pipeline|checkpoint|runtime|backend|workflow|provider|chunk/iu);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe("contract mode the runtime sets (contract-mode.ts)", () => {
  // The chat's rule (lex-web features/chat/contract-mode.ts) and the runtime's give the same mode.
  const REQUESTS = [
    "Przeanalizuj umowę najmu.",
    "Czy ta umowa jest zgodna z prawem?",
    "Zredaguj tę umowę, popraw błędy.",
    "Przygotuj umowę zlecenia dla programisty.",
    "Napisz umowę o dzieło.",
    "Przygotuj aneks do umowy najmu.",
    "Dopisz klauzulę poufności.",
    "Przygotuj projekt umowy i wykonaj analizę kontraktową.",
    "W załączniku wezwanie do zapłaty, które dostałem. Co mi grozi?",
    "Oceń ryzyka tej umowy.",
    "Umowa"
  ];
  it("is the chat's own rule (lex-web features/chat/contract-mode.ts), word for word", () => {
    const rule = (file: string) => {
      const text = fs.readFileSync(file, "utf8");
      return text.slice(text.indexOf("// The mode a request most likely means")).replaceAll("ContractAnalysisMode", "MODE").replaceAll("ContractWorkflowMode", "MODE");
    };
    const runtime = rule(path.resolve(__dirname, "../src/contract-mode.ts"));
    expect(runtime.length).toBeGreaterThan(500);
    expect(runtime).toBe(rule(path.resolve(__dirname, "../../lex-web/src/features/chat/contract-mode.ts")));
    for (const text of REQUESTS) expect(["ANALYSIS", "REDACTION", "DRAFT", "SUPPLEMENT"], text).toContain(suggestedContractMode(text));
    expect(automaticContractMode("Przeanalizuj umowę najmu.")).toBe("ANALYSIS");
    expect(automaticContractMode("Napisz umowę o dzieło.")).toBeNull();
    expect(suggestedContractMode("Napisz umowę zlecenia dla programisty.")).toBe("DRAFT");
    expect(suggestedContractMode("Zredaguj tę umowę.")).toBe("REDACTION");
    expect(suggestedContractMode("Przygotuj aneks do umowy najmu.")).toBe("SUPPLEMENT");
    expect(suggestedContractMode("Przeanalizuj umowę najmu.")).toBe("ANALYSIS");
  });
});

describe("krótka odpowiedź po zamkniętych etapach (X P 19/26)", () => {
  it("samo potwierdzenie albo podziękowanie, nie prośba ani pytanie", async () => {
    const { bareAcknowledgment } = await import("../src/workflow-lane.js");
    for (const text of ["tak", "Tak.", "ok", "Dziękuję bardzo!", "dobrze, dzięki", " super "]) expect(bareAcknowledgment(text)).toBe(true);
    for (const text of ["tak, popraw punkt 3", "Czy mogę złożyć pismo?", "Nie", "tak proszę wygeneruj docx", ""]) expect(bareAcknowledgment(text)).toBe(false);
  });
});
