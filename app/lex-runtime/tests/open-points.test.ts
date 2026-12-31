// The four points left open by the audit of 2026-12-22 (evidence batches, language remarks, the witness
// steps made on request, the order of the legal guide) and what the simulated case showed about them.
import { describe, expect, it } from "vitest";
import { amountKeysIn, daysBetweenOnLine, factSumKeys, ratioKeysOnLine } from "../src/amount-references.js";
import { draftedAgreementSpans } from "../src/drafted-agreement.js";
import { processDocumentCitationMarkers } from "../src/document-citations.js";
import { splitTrailingDisclaimer } from "../src/legal-disclaimer.js";
import { ambiguousBareArticles, FinalizationGate } from "../src/finalization-gate.js";
import type { SessionDocumentAttachment } from "../src/session-executor.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { evaluateGuideOutput } from "../src/guide-session-state.js";
import { guideTurn } from "../src/guide-turn.js";
import { completeOrderedCaseExecution, createOrderedCaseWorkflowState, nextOrderedCaseCheckpoint, requireOrderedCaseExecutionPermit, type OrderedCaseWorkflowState } from "../src/ordered-case-workflow-state.js";
import { languageRemark, namedReplacements, replaceInDraft } from "../src/pleading-text-edit.js";
import { asksForStepApproval } from "../src/process-checkpoint-contract.js";
import { applyDeterministicProcessApplicability } from "../src/process-pleading-applicability.js";
import { pleadingChatReply } from "../src/process-pleading-chat-reply.js";
import { acceptProcessPleadingStart, createProcessPleadingState, markProcessCheckpointReady } from "../src/process-pleading-state.js";
import { optionalWitnessTurn, requestedWitnessSteps, thesesApproved, witnessStepsRemaining } from "../src/witness-optional-steps.js";
import { workflowRevision } from "../src/workflow-revision.js";

const CASE = `case_${"b".repeat(32)}`;

describe("porcjowanie dowodów: jeden próg 16 i 30 plików", () => {
  const planned = (files: number) => {
    let started = acceptProcessPleadingStart(createProcessPleadingState(CASE, "AUTO"));
    for (const step of ["CP-1a", "CP-1b", "CP-1c-skan"] as const) started = markProcessCheckpointReady(started, step);
    const result = applyDeterministicProcessApplicability(started, { fileCount: files, complete: true, source: "ENCRYPTED_CASE_UPLOADS" });
    return result.state.checkpoints["CP-PD"];
  };
  it.each([[1, "NA"], [6, "NA"], [15, "NA"], [16, "OPEN"], [30, "OPEN"]] as const)("%i plików", (files, expected) => expect(planned(files)).toBe(expected));
});

describe("uwaga językowa do pisma", () => {
  it.each([
    "Popraw literówkę: zamiast „pozwny” wpisz „pozwany”.",
    "Popraw literówki i interpunkcję.",
    "Brakuje przecinka w punkcie 3."
  ])("%s", (message) => expect(languageRemark(message)).toBe(true));
  it.each([
    "Popraw literówkę: zamiast „40 000 zł” wpisz „45 000 zł”.",
    "Popraw literówkę: zamiast „zapłacił” wpisz „nie zapłacił”.",
    "Popraw literówki i dodaj zarzut przedawnienia.",
    "Popraw stylistycznie i zmień kwotę roszczenia.",
    "Czy są tu literówki?"
  ])("treść, nie język: %s", (message) => expect(languageRemark(message)).toBe(false));
  it("zmienia wskazane słowo w zapisanym projekcie, resztę zostawia", () => {
    const message = "Popraw literówkę: zamiast „pozwny” wpisz „pozwany”.";
    expect(namedReplacements(message)).toEqual([{ from: "pozwny", to: "pozwany" }]);
    expect(replaceInDraft("Pozwny nie zapłacił. Dług ma pozwny.", message)?.text).toBe("Pozwany nie zapłacił. Dług ma pozwany.");
    expect(replaceInDraft("Bez błędu.", message)).toBeNull();
  });
});

describe("zatwierdzenie kroku pisma przyciskiem czatu", () => {
  it.each(["Zatwierdzam proponowaną strukturę i założenia robocze. Kontynuuj do pisma.", "Zatwierdzam plan partii."])("%s", (message) => expect(pleadingChatReply(message)).toBe("ACCEPT"));
  it("z zastrzeżeniem to uwaga", () => expect(pleadingChatReply("Akceptuję strategię, ale zmień kolejność zarzutów.")).toBe("REVISE"));
});

describe("uwaga wraca do właściwego kroku", () => {
  it("literówka w analizie nie otwiera przejść, na których nic się nie zmienia", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1" as never, "Popraw literówki.", ["SD_VER_COMPLETE", "PASS_I_ISOLATION_CLEAN", "PASS_II_SOURCES_VERIFIED"])).toBeNull();
  });
  const court = ["SD_VER_COMPLETE", "PASS_I_ISOLATION_CLEAN", "PASS_II_SOURCES_VERIFIED"];
  it("zwykła uwaga nadal otwiera wskazany krok", () => {
    expect(workflowRevision("COURT_ANALYSIS_V1" as never, "Wykonaj ponownie krok „Przejście II” (PASS_II_SOURCES_VERIFIED).", court)?.checkpoint).toBe("PASS_II_SOURCES_VERIFIED");
  });
});

describe("świadkowie: próba, segregator i wsparcie na żądanie", () => {
  const ready = (): OrderedCaseWorkflowState => {
    let state = createOrderedCaseWorkflowState("WITNESS_QUESTIONING_V1", CASE);
    for (let next = nextOrderedCaseCheckpoint(state); next && next !== "W4-REHEARSAL"; next = nextOrderedCaseCheckpoint(state)) {
      state = completeOrderedCaseExecution(state, requireOrderedCaseExecutionPermit(state), ["test://step"]);
    }
    return state;
  };
  it("rozpoznaje zamówienie i odmowę", () => {
    expect(requestedWitnessSteps("Przygotuj segregator.")).toEqual(["W5-BINDER"]);
    expect(requestedWitnessSteps("Jutro rozprawa.")).toEqual(["W4-REHEARSAL"]);
    expect(requestedWitnessSteps("Bez próby generalnej.")).toEqual([]);
    expect(requestedWitnessSteps("Była próba ugodowa.")).toEqual([]);
  });
  it("prowadzi tylko zamówiony krok, „Wystarczy” kończy, pytanie niczego nie rusza", () => {
    const state = ready();
    expect(witnessStepsRemaining(state)).toEqual(["W4-REHEARSAL", "W5-BINDER", "W6-LIVE-DIRECT"]);
    const run = optionalWitnessTurn(state, "Przygotuj segregator.");
    expect(run.kind === "RUN" && nextOrderedCaseCheckpoint(run.state)).toBe("W5-BINDER");
    const done = optionalWitnessTurn(state, "Wystarczy.");
    expect(done.kind === "FINISH" && nextOrderedCaseCheckpoint(done.state)).toBeNull();
    expect(optionalWitnessTurn(state, "Czy świadek może odmówić zeznań?").kind).toBe("ASIDE");
  });
});

describe("świadkowie: jedno zatwierdzenie tez", () => {
  const talk = (answer: string, reply: string) => `Użytkownik: Przygotuj przesłuchanie.\n\nAsystent: ${answer}\n\nUżytkownik: ${reply}`;
  it("zgoda po pytaniu kroku W2 wystarcza; uwagi i brak pytania zatrzymują przed pytaniami", () => {
    expect(thesesApproved(talk("Czy zatwierdzasz tezy?\n[CZEKAM NA ODPOWIEDŹ]", "Zatwierdzam tezy."))).toBe(true);
    expect(thesesApproved(talk("Czy zatwierdzasz tezy?\n[CZEKAM NA ODPOWIEDŹ]", "Kontynuuj."))).toBe(true);
    expect(thesesApproved(talk("Czy zatwierdzasz tezy?\n[CZEKAM NA ODPOWIEDŹ]", "Dodaj tezę o spłacie."))).toBe(false);
    expect(thesesApproved(talk("Tezy gotowe.", "Kontynuuj."))).toBe(false);
  });
});

describe("przewodnik: kolejność kroków ustala aplikacja", () => {
  const talk = (...turns: string[]) => {
    const query = turns.map((turn, index) => `${index % 2 ? "Asystent" : "Użytkownik"}: ${turn}`).join("\n\n");
    return guideTurn({ sessionId: `authsess_${"c".repeat(32)}`, audience: "LAIK" as never, query, documents: false });
  };
  it("nakaz zapłaty: najpierw data doręczenia, wtrącenie jej nie zmienia, po dacie następny krok", () => {
    const first = talk("Dostałem nakaz zapłaty i nie wiem, co robić.");
    const aside = talk("Dostałem nakaz zapłaty i nie wiem, co robić.", "Kiedy go odebrano?", "Czy to poważne?");
    const dated = talk("Dostałem nakaz zapłaty i nie wiem, co robić.", "Kiedy go odebrano?", "Odebrałem go 10 grudnia 2026 r.");
    expect(first.instruction).toMatch(/doręcz|odebr/iu);
    expect(aside.state.step).toBe(first.state.step);
    expect(aside.aside).toBe(true);
    expect(dated.state.step).not.toBe(first.state.step);
  });
  it("pytanie wprowadzające, na które tekst sam odpowiada, nie jest drugim pytaniem do użytkownika", () => {
    const state = { interactionMode: "PROWADZENIE", pendingIrreversibleAction: null } as never;
    expect(evaluateGuideOutput(state, "Kiedy odebrano nakaz?\n\n**Dlaczego to takie pilne?** Od tej daty biegnie termin.").questionCount).toBe(1);
    expect(evaluateGuideOutput(state, "Kiedy odebrano nakaz? Czy zgadza się Pan z kwotą?").questionCount).toBe(2);
  });
});

describe("kwota z akt podana potocznie to fakt sprawy, nie niesprawdzony przepis", () => {
  it.each([["Oddałem ci już 15 tysięcy w sierpniu, zostało 25.", "15000Z"], ["Pożyczyłem mu 1,5 mln złotych.", "1500000Z"], ["Oddałem dwadzieścia pięć tysięcy.", "25000Z"]])("%s", (text, key) => expect(amountKeysIn(text)).toContain(key));
  it("reszta długu wynika z kwot sprawy", () => expect(factSumKeys(["40000Z", "15000Z"])).toContain("25000Z"));
  it("czas między datami sprawy i długość wskazanego miesiąca też są z akt", () => {
    expect(amountKeysIn("Umowę zawarto 12 marca 2026 r.", new Date("2026-12-22T10:00:00Z"))).toContain("9M");
    expect(amountKeysIn("Umowę zawarto 12 czerwca 2026 r.", new Date("2026-12-22T10:00:00Z"))).not.toContain("6M");
    expect(daysBetweenOnLine("| W3 | sierpień 2026 (bez dnia) | do 31 dni |")).toContain("31D");
  });
  it("udział jednej kwoty wiersza w drugiej to rachunek, stawka znikąd nie", () => {
    const keys = ratioKeysOnLine("500 zł dziennie od 40 000 zł to 1,25% dziennie, ok. 456% rocznie, a ustawowo 11%.");
    expect(keys).toEqual(expect.arrayContaining(["1,25P", "456P"]));
    expect(keys).not.toContain("11P");
  });
  it("liczba osób to nie kwota", () => expect(amountKeysIn("Zatrudnia 3 tysiące osób.")).not.toContain("3000Z"));
});

describe("krok, którego STOP to zatwierdzenie wyniku", () => {
  const report = "## S5. Raport\nCzy zatwierdzasz tę strukturę?\n✅ CHECKPOINT CP-1b: MOD-STRATEGIA-WYBOR, wykonany\n[CZEKAM NA ODPOWIEDŹ]";
  it("gotowa strategia czeka na decyzję, nie na ponowne wykonanie", () => expect(asksForStepApproval("CHECKPOINT", "CP-1b", report)).toBe(true));
  it("bez raportu kroku, przy pytaniu o fakty i w trybie AUTO krok zostaje otwarty", () => {
    expect(asksForStepApproval("CHECKPOINT", "CP-1b", "Kto jest powodem? [CZEKAM NA ODPOWIEDŹ]")).toBe(false);
    expect(asksForStepApproval("CHECKPOINT", "CP-1a", "✅ CHECKPOINT CP-1a ET-4 [CZEKAM NA ODPOWIEDŹ]")).toBe(false);
    expect(asksForStepApproval("AUTO", "CP-1b", report)).toBe(false);
  });
});

describe("treść proponowanego aneksu: warunki stron, nie przepisy i nie cytaty z akt", () => {
  const annex = `## Treść aneksu

---

**ANEKS NR 1**
**do umowy pożyczki zawartej w dniu 12 marca 2026 r.**

zawarty pomiędzy Janem Kowalskim, zwanym dalej „Pożyczkodawcą”, a Adamem Nowakiem, zwanym dalej „Pożyczkobiorcą”.

§ 1 Aneksu. § 4 Umowy otrzymuje brzmienie:
„§ 4. 1. Pożyczkodawca może wypowiedzieć Umowę, gdy Pożyczkobiorca nie zapłacił zaległości w terminie 14 dni od doręczenia mu pisemnego wezwania.”

## Uwagi do redakcji

Od wezwania biegnie ustawowy termin 14 dni.`;
  const attachment = { documentId: "doc_aaaaaaaaaaaaaaaaaaaaaaaa", chunks: [{ index: 1, startPage: 1, endPage: 1, text: "UMOWA POŻYCZKI\n§ 1. Kwota 40 000 zł.\n§ 4. Wypowiedzenie w każdej chwili." }] } as unknown as SessionDocumentAttachment;
  it("kwoty i terminy aneksu nie są oznaczane, te same w objaśnieniu są", () => {
    const amounts = new FinalizationGate().evaluate(annex, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount");
    expect(amounts.map((finding) => finding.reference.lineText)).toEqual(["Od wezwania biegnie ustawowy termin 14 dni."]);
  });
  it("§ aneksu nie prowadzi do § umowy z akt, a poza aneksem prowadzi", () => {
    const linked = processDocumentCitationMarkers(`Obecny § 4 daje swobodę wypowiedzenia.\n\n${annex}`, [attachment]).text;
    expect(linked.split("## Treść aneksu")[0]).toContain("[[LEXDOCREF:");
    expect(linked.split("## Treść aneksu")[1]).not.toMatch(/LEXDOCREF|CYTAT NIEODNALEZIONY/u);
  });
  it("relacja z dokumentu („aneks stanowi…”) nie jest propozycją", () => {
    expect(draftedAgreementSpans("Aneks nr 2 stanowi, że § 3 otrzymuje brzmienie: „Kara wynosi 14 dni.”\n")).toEqual([]);
    expect(draftedAgreementSpans("Umowa pożyczki jest ważna.\n\nUMOWA jest zawarta na piśmie i nie budzi wątpliwości.")).toEqual([]);
  });

  it("umowa sięga do końca załączników, także po wierszu „Uwagi” protokołu", () => {
    const contract = "UMOWA NAJMU LOKALU\n\nzawarta w Toruniu pomiędzy stronami.\n\n§ 1. Przedmiot\nLokal nr 3.\n\nZałącznik nr 2 – Protokół\n\nUwagi: brak\n\nZałącznik nr 3 – Oświadczenie\n\nNa podstawie art. 777 § 1 KPC termin na zapłatę wynosi 7 dni.";
    const spans = draftedAgreementSpans(contract);
    expect(spans).toEqual([{ start: 0, end: contract.length }]);
    const answer = `Gotowe.\n\n=== TEKST UMOWY ===\n\n# ${contract}\n\n=== KONIEC TEKSTU UMOWY ===\n\n# NOTATKA\nUstawowy termin 7 dni.`;
    expect(answer.slice(draftedAgreementSpans(answer)[0]!.end)).toBe("\n\n# NOTATKA\nUstawowy termin 7 dni.");
    expect(draftedAgreementSpans(answer)).toHaveLength(1);
    expect(draftedAgreementSpans(`${contract}\n\n## Uwagi do umowy\nTermin.`)[0]!.end).toBe(contract.length + 2);
  });

  it("kwota ustalona w umowie obok przepisu o samej czynności to warunek stron, także w notatce", () => {
    const contract = "# UMOWA NAJMU LOKALU\n\nzawarta w Toruniu pomiędzy:\nA, zwanym dalej Wynajmującym, a B, zwanym dalej Najemcą.\n\n§ 1. Egzekucja\n1. Na podstawie art. 777 § 1 pkt 5 KPC Najemca poddaje się egzekucji do kwoty 110 000,00 zł, po bezskutecznym upływie 7 dni od wezwania.\n";
    const amounts = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.reference.claim);
    expect(amounts(`${contract}\n## Założenia\nEgzekucja do 110 000,00 zł.`)).toEqual([]);
    const deposit = `${contract}2. Wynajmujący zwróci kaucję w terminie 60 dni od zwrotu lokalu.\n\n## Założenia\nPodstawą egzekucji jest art. 777 KPC.\n\n`;
    expect(amounts(`${deposit}Kaucja wraca w terminie 60 dni, bez odsetek.`)).toEqual([]);
    expect(amounts(`${deposit}Kaucja wraca w terminie 90 dni, bez odsetek.`)).toEqual(["90 dni"]);
    expect(amounts(`${deposit}Według ustawy kaucja wraca w terminie 60 dni.`)).toEqual(["60 dni"]);
    expect(amounts(`${contract}2. Zgodnie z art. 118 KC termin przedawnienia wynosi 30 dni.\n`)).toEqual(["30 dni"]);
    expect(amounts("Zgodnie z art. 53 ustawy kara pieniężna wynosi do 110 000 zł.")).toEqual(["110 000 zł"]);
  });
});

it("dosłowny cytat zamknięty prostym cudzysłowem zgadza się z dokumentem, zmieniony nie", () => {
  const note = { documentId: "doc_bbbbbbbbbbbbbbbbbbbbbbbb", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: "Widział, jak Jan Kowalski liczył banknoty i przekazał kopertę. Nie wie, ile pieniędzy było w kopercie." }] } as unknown as SessionDocumentAttachment;
  const link = "[[LEXDOC:doc_bbbbbbbbbbbbbbbbbbbbbbbb:1]]";
  const cited = (last: string) => processDocumentCitationMarkers(`Świadek „liczył banknoty" i „przekazał kopertę" ${link}, ale „${last}" ${link}.`, [note]).quoteFindings.mismatched;
  expect(cited("Nie wie, ile pieniędzy było w kopercie.")).toBe(0);
  expect(cited("Wie, że w kopercie było 40 tysięcy złotych.")).toBe(1);
});

it("tytuł przelewu w wezwaniu nie jest cytatem z akt, zmyślony cytat z umowy jest oznaczany", () => {
  const contract = { documentId: "doc_cccccccccccccccccccccccc", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: "UMOWA POŻYCZKI. Kwota 40 000 zł." }] } as unknown as SessionDocumentAttachment;
  const unsourced = (text: string) => processDocumentCitationMarkers(text, [contract]).quoteFindings.unsourced;
  expect(unsourced("Należność z umowy proszę zapłacić przelewem, z tytułem „Zwrot pożyczki z dnia 12.03.2026”.")).toBe(0);
  expect(unsourced("W umowie zapisano: „Pożyczkobiorca odda całość wcześniej”.")).toBe(1);
});

it("stawka z przepisu zapisanego z nazwą aktu jest potwierdzona, inna stawka nie", () => {
  const ledger = new VerificationLedger();
  ledger.add({
    claim: "art. 13 ust. 2 ustawy o kosztach sądowych w sprawach cywilnych", kind: "statute", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/1228/text.pdf", sourceTier: "R1", toolCallId: "t1", status: "VERIFIED",
    fetchedAt: "2026-12-22T00:00:00.000Z", currentEli: "DU/2025/1228", temporalMode: "CURRENT", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: "2026-12-22T00:00:00.000Z", sourceFormat: "PDF", verificationMethod: "file_read",
    evidence: "Art. 13. 2. W sprawach o prawa majątkowe przy wartości przedmiotu sporu ponad 20 000 złotych pobiera się od pisma opłatę stosunkową wynoszącą 5 % tej wartości, nie więcej jednak niż 100 000 złotych."
  } as Parameters<VerificationLedger["add"]>[0]);
  const line = (cap: string) => `Zgodnie z art. 13 ust. 2 ustawy o kosztach sądowych w sprawach cywilnych (Dz.U. 2025 poz. 1228) opłata stosunkowa wynosi 5% wartości, nie więcej niż ${cap}.`;
  const status = (cap: string) => new FinalizationGate().evaluate(line(cap), ledger).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.status);
  expect(status("100 000 zł")).toEqual(["VERIFIED", "VERIFIED"]);
  expect(status("200 000 zł")).toEqual(["VERIFIED", "UNVERIFIED_NOT_MARKED"]);
});

describe("ścieżka świadka i aneksu w CLI: własne propozycje i zastrzeżenie", () => {
  const file = { documentId: "doc_dddddddddddddddddddddddd", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: "Notatka ze spotkania ze świadkiem." }] } as unknown as SessionDocumentAttachment;
  it("proponowane brzmienie tezy nie jest cytatem, przypisane dokumentowi jest sprawdzane", () => {
    const unsourced = (text: string) => processDocumentCitationMarkers(text, [file]).quoteFindings.unsourced;
    expect(unsourced("**Proponowane brzmienie tezy we wniosku dowodowym:** „na okoliczność przekazania przez powoda pozwanemu gotówki”.")).toBe(0);
    expect(unsourced("W notatce powoda zapisano: „pozwany oddał całą kwotę w sierpniu”.")).toBe(1);
  });
  it("proponowane okresy umowne nie wymagają przepisu, termin ustawowy wymaga", () => {
    const amounts = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount").length;
    expect(amounts("- okres wypowiedzenia w nowym § 4 umowy (proponowane: 2 raty / 30 dni / 14 dni), odsetki bez zmian")).toBe(0);
    expect(amounts("- ustawowy okres wypowiedzenia to 30 dni")).toBe(1);
    const annex = "```\nANEKS NR 1\nzawarty pomiędzy stronami.\n2. Wezwanie w terminie nie krótszym niż 14 dni.\n```\n\n## Uwagi\n\n";
    expect(amounts(`${annex}Propozycje liczbowe (termin 14 dni) to wartości umowne. Nie są terminami ustawowymi.`)).toBe(0);
    expect(amounts(`${annex}Wartości umowne: termin 21 dni.`)).toBe(1);
    expect(amounts(`${annex}Ustawowy termin to 14 dni.`)).toBe(1);
  });
  it("zastrzeżenie przed tabelą nie wnosi powołań do kontroli, analiza zostaje", () => {
    const { body, disclaimer } = splitTrailingDisclaimer("# Analiza\n\nart. 6 KC.\n\n⚖️ **Zastrzeżenie:** Nie stanowi\nporady prawnej w rozumieniu art. 4 ust. 1 ustawy.\n\n## Rejestr\n\nA.\n\nB.\n\nC.\n\nD.\n\nE.");
    expect(disclaimer).toContain("art. 4 ust. 1");
    expect(body).toBe("# Analiza\n\nart. 6 KC.\n\n## Rejestr\n\nA.\n\nB.\n\nC.\n\nD.\n\nE.");
  });
  it("akt z zastrzeżenia nie czyni art. 6 niejednoznacznym", () => {
    const ledger = new VerificationLedger();
    for (const claim of ["art. 6 KC", "art. 6 ustawy o radcach prawnych"]) ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", sourceTier: "R1", toolCallId: claim, fetchedAt: "2026-12-22T00:00:00.000Z", evidence: "Art. 6. Ciężar." } as Parameters<VerificationLedger["add"]>[0]);
    expect(ambiguousBareArticles("Ciężar dowodu: art. 6.", ledger)).toEqual([]);
    expect(ambiguousBareArticles("Radca prawny działa na podstawie ustawy o radcach prawnych. Zob. też art. 6.", ledger)).toHaveLength(1);
  });
});

it("kara w wierszu tabeli jest sprawdzana z przepisem z nagłówka kolumny", () => {
  const ledger = new VerificationLedger();
  const add = (claim: string, evidence: string) =>
    ledger.add({
      claim, kind: "statute", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/1342/text.pdf", sourceTier: "R1", toolCallId: claim, status: "VERIFIED",
      fetchedAt: "2026-12-22T00:00:00.000Z", currentEli: "DU/2026/1342", temporalMode: "CURRENT", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: "2026-12-22T00:00:00.000Z", sourceFormat: "PDF", verificationMethod: "file_read", evidence
    } as Parameters<VerificationLedger["add"]>[0]);
  add("art. 233 KK", "Art. 233. § 1. Kto zeznaje nieprawdę, podlega karze pozbawienia wolności od 6 miesięcy do lat 8.");
  add("art. 238 KK", "Art. 238. Kto zawiadamia o przestępstwie, podlega grzywnie, karze ograniczenia wolności albo pozbawienia wolności do lat 2.");
  const table = (last: string) => `| Element | art. 233 KK | art. 238 KK |\n|---|---|---|\n| Warunek | uprzedzenie (art. 233 KK) | brak |\n| Zagrożenie | kara do 8 lat | kara pozbawienia wolności do ${last} |`;
  const statuses = (last: string) => new FinalizationGate().evaluate(table(last), ledger).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.status);
  expect(statuses("2 lat")).toEqual(["VERIFIED", "VERIFIED"]);
  expect(statuses("5 lat")).toEqual(["VERIFIED", "UNVERIFIED_NOT_MARKED"]);
});

it("„tekst jednolity ELI (stan na dzień odczytu)” to data źródła, nie pytanie o stan historyczny", () => {
  const ledger = new VerificationLedger();
  ledger.add({
    claim: "art. 233 KK", kind: "statute", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/1342/text.pdf", sourceTier: "R1", toolCallId: "t", status: "VERIFIED",
    fetchedAt: "2026-11-19T10:00:00.000Z", currentEli: "DU/2026/1342", temporalMode: "CURRENT", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: "2026-12-22T00:00:00.000Z", sourceFormat: "PDF", verificationMethod: "file_read", evidence: "Art. 233."
  } as Parameters<VerificationLedger["add"]>[0]);
  const asOf = (date: string) =>
    planAutomaticLegalVerification(`Nowelizacja: Dz.U. 2026 poz. 1466.\n\nBrzmienie z tekstu jednolitego ELI (stan na ${date}).`, ledger).calls.map((call) => call.input.asOf);
  expect(asOf("19.11.2026")).toEqual([undefined]);
  expect(asOf("01.05.2023")).toEqual(["2023-05-01"]);
});
