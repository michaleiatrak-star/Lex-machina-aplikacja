import { describe, expect, it } from "vitest";
import { queryWithChronology } from "../src/case-chronology.js";
import { acceptsDraftAsIs, applyPleadingChatReply, lastAssistantTurn, pleadingChatReply, reopensDraft, pleadingContinuationQuery, PLEADING_CONTINUATION } from "../src/process-pleading-chat-reply.js";
import { acceptProcessPleadingStart, confirmProcessCheckpoint, createProcessPleadingState, markProcessCheckpointReady, nextRequiredProcessCheckpoint } from "../src/process-pleading-state.js";

const CASE = `case_${"a".repeat(32)}`;

describe("odpowiedzi w czacie przesuwające pipeline pisma (jak w czacie ze skillem)", () => {
  it("rozpoznaje akceptację, „daj mi dokument” i odpowiedzi zmieniające wynik", () => {
    for (const text of ["a", "a)", "tak", "Tak, akceptuję", "ok", "zatwierdzam", "a — wczytaj checklistę i rozpocznij", "a) Tak, akceptuję — wczytaj checklistę i rozpocznij", "a) Akceptuję pismo jako DRAFT (bez tych kroków)", "kontynuuj", "dalej", "zamknij i rób dalej"]) expect(pleadingChatReply(text), text).toBe("ACCEPT");
    for (const text of ["ok trzymaj to i daj mi dokument", "daj mi gotowy plik", "przygotuj od razu pismo", "wygeneruj teraz plik", "dokończ bez zatrzymywania", "resztę etapów automatycznie"]) expect(pleadingChatReply(text), text).toBe("FINISH");
    for (const text of ["popraw ścieżkę B", "porzuć ścieżkę D", "tak, ale dodaj zarzut przedawnienia", "modyfikuj: bez wątku D", "Modyfikuj: porzuć ścieżkę E", "Uwagi: brak zarzutu przedawnienia"]) expect(pleadingChatReply(text), text).toBe("REVISE");
    for (const text of ["nie", "Jaki jest termin na zażalenie?", "czy dodać zarzut przedawnienia?", "zatrzymaj", "Przygotuj pismo procesowe w tej sprawie.", "Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem."]) expect(pleadingChatReply(text), text).toBeNull();
  });

  it("długa opcja a) z przycisku to akceptacja, także gdy wymienia, czego użytkownik nie podał", () => {
    const optionA =
      "a) Akceptuję pismo jako DRAFT. Fakty, których nie podałem (zarządzenie sądu, pozwany 4, miejscowość, karty akt, data pisma 1b, prawomocność postanowienia z 14.10.2026, część VIII, świadek pozwanych), zostaw w piśmie jako wyraźnie oznaczone miejsca do uzupełnienia. Przygotuj plik .docx z oznaczeniem PROJEKT, bez kolejnych etapów.";
    expect(optionA.length).toBeGreaterThan(300);
    expect(pleadingChatReply(optionA)).toBe("ACCEPT");
    expect(acceptsDraftAsIs(optionA)).toBe(true);
    for (const text of ["Przyjmuję projekt jako szkic.", "akceptuję to pismo jako wersję roboczą"]) expect(acceptsDraftAsIs(text), text).toBe(true);
    // The option as a live answer wrote it, and "a" to it (2026-12-22): neither may start the review again.
    const offered = "Asystent\n│ Decyzja:                          │\n│  a) Akceptuję wersję 7 jako DRAFT  │\n│  b) Uzupełnię dane; wykonaj rundę 2 │\n[CZEKAM NA ODPOWIEDŹ]";
    for (const text of ["a) Akceptuję wersję 7 jako DRAFT", "a", "a)", "A."]) expect(acceptsDraftAsIs(text, offered), text).toBe(true);
    expect(acceptsDraftAsIs("b", offered)).toBe(false);
    expect(acceptsDraftAsIs("a", "a) Uzupełnię dane\nb) Akceptuję pismo jako DRAFT")).toBe(false);
    for (const text of ["Czy mogę zaakceptować pismo jako DRAFT?", "Przygotuj pismo procesowe.", "tak", "b) podam fakty"]) expect(acceptsDraftAsIs(text), text).toBe(false);
  });

  it("„zatwierdzam CP-1b, idziemy…” zamyka ten etap, a dopisek idzie do następnego; inny wybór, zastrzeżenie i inny etap nie", () => {
    const pending = () => markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    const reply = (message: string) => applyPleadingChatReply(pending(), message, undefined, "Asystent: [CZEKAM NA ODPOWIEDŹ]", true);
    for (const text of ["Zatwierdzam CP-1a, idziemy obroną warstwową zgodnie z rekomendacją.", "Akceptuję rekomendację, przypozwanie Spółdzielni tak.", "Zatwierdzam ten etap. OC pozwanego: ma polisę."]) {
      expect(reply(text).state.checkpoints["CP-1a"], text).toBe("CLOSED");
      expect(reply(text).note, text).toContain("uwzględniam w kolejnym etapie");
    }
    for (const text of ["Zatwierdzam CP-1b, idziemy obroną warstwową.", "Zatwierdzam CP-1a, ale najpierw sprawdź art. 433 KC.", "Akceptuję rekomendację, zamiast A2 główna ma być B1.", "Zatwierdzam etap, popraw odsetki."]) expect(reply(text).state.checkpoints["CP-1a"], text).not.toBe("CLOSED");
  });

  it("„a” akceptuje start, „tak” potwierdza etap, „daj mi dokument” potwierdza etap bez pomijania reszty (ZAKAZ-CP, ZAKAZ-12)", () => {
    let state = createProcessPleadingState(CASE, "CHECKPOINT");
    const start = applyPleadingChatReply(state, "a");
    expect(start.state.stage).toBe("W1");
    expect(start.note).toBe("Twoja odpowiedź: start pisma zaakceptowany.");

    state = markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    const confirmed = applyPleadingChatReply(state, "tak");
    expect(confirmed.state.checkpoints["CP-1a"]).toBe("CLOSED");
    expect(confirmed.state.mode).toBe("CHECKPOINT");

    const finish = applyPleadingChatReply(state, "ok trzymaj to i daj mi dokument");
    expect(finish.state.checkpoints["CP-1a"]).toBe("CLOSED");
    expect(finish.state.mode).toBe("CHECKPOINT");
    expect(finish.state.pendingCheckpoint).toBeNull();
    expect(finish.note).toContain("plik .docx powstanie dopiero po zamknięciu wszystkich etapów");
    expect(finish.note).toContain("ZAKAZ-CP, ZAKAZ-12");
    expect(finish.note).toMatch(/zostało \d+: CP-1b/);
    expect(finish.note).toContain("DRAFT — NIEZWERYFIKOWANY");

    // "daj mi dokument" at the start or without a waiting step does not move the pipeline.
    expect(applyPleadingChatReply(createProcessPleadingState(CASE, "CHECKPOINT"), "daj mi dokument").state.stage).toBe("CG_ACCEPTANCE");
    expect(applyPleadingChatReply(confirmed.state, "daj mi dokument").state.revision).toBe(confirmed.state.revision);

    const revised = applyPleadingChatReply(state, "porzuć ścieżkę D");
    expect(revised.state.checkpoints["CP-1a"]).toBe("OPEN");
    expect(revised.state.pendingCheckpoint).toBeNull();
    expect(revised.revision).toEqual({ checkpoint: "CP-1a", remarks: "porzuć ścieżkę D" });

    const unchanged = applyPleadingChatReply(state, "Jaki jest termin na zażalenie?");
    expect(unchanged.state.revision).toBe(state.revision);
    expect(unchanged.note).toBeNull();
  });

  it("długa odpowiedź na pytania etapu (ponad 300 znaków) wraca do etapu jako uwagi, nie do zwykłej odpowiedzi", () => {
    const state = markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    const answers = "Odpowiedzi do CP-1a: C0 — wybieram wariant b). 2. Data doręczenia odpisu odpowiedzi: do uzupełnienia. 3. Świadek A nie był obecny przy rozmowie. 4. Dokumenty z teczki osobowej przedłożę. 5. Pozwana 1 nie kwestionowała wysokości wynagrodzenia. 6. Termin na replikę zakreślił sąd. 7. Nie mam innych pism. Przejdź dalej.";
    expect(answers.length).toBeGreaterThan(300);
    expect(applyPleadingChatReply(state, answers).state.revision).toBe(state.revision);
    const revised = applyPleadingChatReply(state, answers, undefined, "", true);
    expect(revised.state.checkpoints["CP-1a"]).toBe("OPEN");
    expect(revised.state.pendingCheckpoint).toBeNull();
    expect(revised.revision).toEqual({ checkpoint: "CP-1a", remarks: answers });
    expect(revised.note).toContain("z Twoimi odpowiedziami na jego pytania");
    // A short own question keeps the pipeline as it was, even marked as an answer.
    expect(applyPleadingChatReply(state, "Jaki jest termin na zażalenie?", undefined, "", true).state.revision).toBe(state.revision);
  });

  it("wielkość liter i odpowiedzi „nie”, „b”, „C” jak w rozmowach ze skillem", () => {
    for (const text of ["A", "A)", "TAK", "Tak", "OK", "A) Tak, akceptuję — wczytaj checklistę i rozpocznij"]) expect(pleadingChatReply(text), text).toBe("ACCEPT");
    // An option other than a) or a refusal with its reason: the step runs again on it.
    for (const text of ["b", "B", "B) Nie — zakończ lub wyjaśnij wątpliwości", "c", "C", "d) wstrzymaj", "Nie, wolę ścieżkę D", "NIE — najpierw reklamacja"]) {
      expect(pleadingChatReply(text), text).toBe("REVISE");
    }
    // A bare "nie" says nothing to run on: the step waits (the app asks what to change).
    for (const text of ["Nie", "NIE", "nie.", "bez zmian?", "Czy termin minął?"]) expect(pleadingChatReply(text), text).toBeNull();
  });

  it("wybór b/C przy etapie do potwierdzenia wraca do modelu jak w rozmowie ze skillem", () => {
    const state = markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    for (const text of ["C", "b) Nie — zakończ"]) {
      const result = applyPleadingChatReply(state, text);
      expect(result.revision, text).toEqual({ checkpoint: "CP-1a", remarks: text });
      expect(result.note, text).toContain(`z Twoim wyborem «${text}»`);
      expect(result.state.pendingCheckpoint).toBeNull();
    }
    expect(applyPleadingChatReply(state, "Nie, wolę ścieżkę D").note).toContain("z Twoimi uwagami");
    // At the start the choice is not a step's revision (the start waits for "a").
    const start = createProcessPleadingState(CASE, "CHECKPOINT");
    expect(applyPleadingChatReply(start, "b").note).toBeNull();
  });

  it("krótka odpowiedź uruchamia etap jak „Kontynuuj” z panelu, z cytatem odpowiedzi", () => {
    const envelope = '__LEX_SKILLS_V1__ {"auto":false}';
    expect(pleadingContinuationQuery(`${envelope}\nPrzygotuj pismo.\n\nAsystent: Raport CP-1b?\n\nUżytkownik: tak`, "tak")).toBe(
      `${envelope}\nPrzygotuj pismo.\n\nAsystent: Raport CP-1b?\n\nUżytkownik: ${PLEADING_CONTINUATION} Odpowiedź użytkownika na poprzedni etap: «tak»`
    );
    expect(pleadingContinuationQuery(`${envelope}\nc`, "c")).toBe(`${envelope}\n${PLEADING_CONTINUATION} Odpowiedź użytkownika na poprzedni etap: «c»`);
  });

  it("„tak” na ramkę z „ponowieniem CP-ATAK” i „ponów atak” cofają projekt do W2 (§7.2)", () => {
    let state = acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT"));
    for (let next = nextRequiredProcessCheckpoint(state); next && next !== "CP-PODMIOT"; next = nextRequiredProcessCheckpoint(state)) {
      state = confirmProcessCheckpoint(markProcessCheckpointReady(state, next), next);
    }
    state = markProcessCheckpointReady(state, "CP-PODMIOT");
    expect(state.stage).toBe("W3");
    const frame = "│ ✅ CHECKPOINT [CP-PODMIOT] — ZAKOŃCZONY │\n│ ➡️ Kontynuować (ponowienie CP-ATAK → W3.1)? \"tak\"/uwagi │";
    const confirmed = applyPleadingChatReply(state, "tak", undefined, frame);
    expect(confirmed.state.checkpoints["CP-PODMIOT"]).toBe("CLOSED");
    expect(confirmed.state.checkpoints["CP-ATAK"]).toBe("OPEN");
    expect(confirmed.state.stage).toBe("W2");
    expect(confirmed.note).toContain("projekt wraca do W2");
    // Without the proposal "tak" only confirms the step.
    const plain = applyPleadingChatReply(state, "tak", undefined, "│ ✅ CHECKPOINT [CP-PODMIOT] — ZAKOŃCZONY │\n│ ➡️ Kontynuować do W3.1? │");
    expect(plain.state.checkpoints["CP-ATAK"]).toBe("CLOSED");
    expect(plain.state.stage).toBe("W3");
    // Asked by the user: the attack runs again, the pending step goes back to OPEN.
    expect(reopensDraft("Ponów atak na projekt — doszedł nowy fakt")).toBe(true);
    const asked = applyPleadingChatReply(state, "Ponów atak na projekt — doszedł nowy fakt");
    expect(asked.state.stage).toBe("W2");
    expect(asked.state.checkpoints["CP-PODMIOT"]).toBe("OPEN");
    expect(lastAssistantTurn("Użytkownik: x\n\nAsystent: raport\n\nUżytkownik: tak")).toBe("raport");
  });
});

describe("a confirmation in words moves the pending step (live CLI test 2026-12-17)", () => {
  it("\"Tak, przejdź do następnego etapu\" and \"przejdź dalej\" confirm, a change asked for sends it back", async () => {
    const { pleadingChatReply } = await import("../src/process-pleading-chat-reply.js");
    expect(pleadingChatReply("Tak, przejdź do następnego etapu.")).toBe("ACCEPT");
    expect(pleadingChatReply("przejdź dalej")).toBe("ACCEPT");
    expect(pleadingChatReply("Tak, kontynuuj.")).toBe("ACCEPT");
    expect(pleadingChatReply("Tak, przejdź dalej i dodaj świadka")).toBe("REVISE");
    expect(pleadingChatReply("nie")).toBeNull();
  });
});

describe("deepening and a change of facts at a pending step", () => {
  it("go back to the step as remarks; a question about the law does not", () => {
    for (const text of ["Pogłęb analizę kary umownej z § 7.", "Rozwiń ocenę zarzutu potrącenia.", "Doprecyzuj, jakie dowody na szkodę mamy.", "Kontynuuj, ale pogłęb wątek kary umownej", "Korekta: umowę zawarto 5 maja 2025 r., nie 12 marca."]) {
      expect(pleadingChatReply(text), text).toBe("REVISE");
    }
    for (const text of ["Jakie przepisy mają zastosowanie do kary umownej w tej sytuacji?", "Czy można miarkować karę umowną?"]) {
      expect(pleadingChatReply(text), text).toBeNull();
    }
    expect(pleadingChatReply("ok")).toBe("ACCEPT");
  });

  it("a statement of facts at a pending step goes back to it as remarks", () => {
    const state = markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    const facts = "Pozwany zapłacił 3 000 zł 1 lipca 2025 r.";
    expect(applyPleadingChatReply(state, facts, undefined, "", true).revision).toEqual({ checkpoint: "CP-1a", remarks: facts });
    for (const text of ["Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem.", "Jakie przepisy mają zastosowanie do kary umownej w tej sytuacji?"]) {
      expect(applyPleadingChatReply(state, text, undefined, "", true).revision, text).toBeUndefined();
    }
  });

  it("\"tak\" with the answer to a question asked without blocking confirms the step; a reservation does not", () => {
    const state = markProcessCheckpointReady(acceptProcessPleadingStart(createProcessPleadingState(CASE, "CHECKPOINT")), "CP-1a");
    const frame = "➡️ Kontynuować do CP-1b? „tak” / uwagi\nPytanie do klienta (bez blokady): czy jest k. 229?";
    const reply = "tak. Odpowiedź na pytanie o k. 229: brak danych, oznacz jako do uzupełnienia.";
    const confirmed = applyPleadingChatReply(state, reply, undefined, frame, true);
    expect(confirmed.state.checkpoints["CP-1a"]).toBe("CLOSED");
    expect(confirmed.revision).toBeUndefined();
    expect(confirmed.note).toContain("Twoją odpowiedź uwzględniam w kolejnym etapie");
    expect(applyPleadingChatReply(state, reply, undefined, "Podaj, czy jest k. 229. Bez tego etap stoi.", true).revision?.remarks).toBe(reply);
    // A client that sends the message without the thread.
    expect(applyPleadingChatReply(state, reply, undefined, "", true).state.checkpoints["CP-1a"]).toBe("CLOSED");
    expect(applyPleadingChatReply(state, "tak, ale najpierw sprawdź kartę 229 w aktach", undefined, frame, true).revision).toBeDefined();
  });
});

it("poprzednia odpowiedź to odpowiedź asystenta, nie pamięć sprawy dołączona przez aplikację", () => {
  const query = "Użytkownik: Przygotuj pozew\n\nAsystent: Krok gotowy.\n\nCzy zatwierdzasz?\n[CZEKAM NA ODPOWIEDŹ]\n\nUżytkownik: a";
  const withMemory = queryWithChronology(query, "[Prace wykonane wcześniej w tej sprawie:]\n- pozew\n\n[Koniec rejestru prac]");
  expect(withMemory).toContain("Prace wykonane");
  expect(lastAssistantTurn(withMemory)).toBe(lastAssistantTurn(query));
  expect(lastAssistantTurn(query)).toBe("Krok gotowy.\n\nCzy zatwierdzasz?\n[CZEKAM NA ODPOWIEDŹ]");
});
