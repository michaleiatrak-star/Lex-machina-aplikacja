import { describe, expect, it } from "vitest";
import { onlyAnnouncesAnswer, withoutAnnouncement } from "../src/announced-action.js";
import { answerLetterMarkup } from "../src/answer-document.js";
import { citedDocuments } from "../src/case-content-grounding.js";
import { detectLegalReferences, FinalizationGate } from "../src/finalization-gate.js";
import { onlyAnchoredRulings } from "../src/gate-i-invariants.js";
import { evaluateDeterministicWorkflowOutput } from "../src/deterministic-workflow.js";
import { materialInWords } from "../src/session-executor.js";
import { TemporalSourceFreshnessChecker } from "../src/temporal-source-freshness.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const statute = (claim: string, evidence: string, position = "1244") => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, sourceUrl: `https://api.sejm.gov.pl/eli/acts/DU/2026/${position}/text.pdf`, fetchedAt: "2026-12-29T10:00:00.000Z", sourceTier: "R1" as const, verificationMethod: "mcp_call" as const, evidence });
const ARTICLE = "Art. 43e. 1. Jeżeli towar jest niezgodny z umową, konsument może złożyć oświadczenie. 4. Konsument nie może odstąpić, jeżeli brak jest nieistotny.";
const statusOf = (ledger: VerificationLedger, text: string, claim: string) =>
  new FinalizationGate().evaluate(text, ledger).findings.find((finding) => finding.reference.claim === claim)?.status;

describe("live answers of 2026-12-29, fourth run (a complaint about a laptop)", () => {
  it("an answer announced with what it will hold is still only announced", () => {
    expect(onlyAnnouncesAnswer("Sprawdziłem już przepisy o reklamacji oraz przygotowałem widget raportu; teraz składam krótką odpowiedź z tekstem dla klienta i uwagami dla prawnika.")).toBe(true);
    expect(onlyAnnouncesAnswer("Przygotowuję odpowiedź na pozew, termin mija 15 stycznia.")).toBe(false);
    expect(onlyAnnouncesAnswer("Sklep uznał reklamację: nie składam odpowiedzi z ostrożności.")).toBe(false);
  });

  it("a unit written without its act belongs to the one article read under this number", () => {
    const sentence = "Zachodzi jedna z pięciu przesłanek z art. 43e ust. 1 i wada nie jest nieistotna.";
    const ledger = new VerificationLedger();
    ledger.add(statute("art. 43e ustawy o prawach konsumenta", ARTICLE));
    expect(statusOf(ledger, sentence, "art. 43e ust. 1")).not.toBe("MISSING_LEDGER_RECORD");
    // A unit its text does not have, and a number read in two acts, stay unverified.
    expect(statusOf(ledger, "Tak stanowi art. 43e ust. 9 wprost.", "art. 43e ust. 9")).toBe("MISSING_LEDGER_RECORD");
    ledger.add(statute("art. 43e ustawy o ochronie danych", ARTICLE, "999"));
    expect(statusOf(ledger, sentence, "art. 43e ust. 1")).toBe("MISSING_LEDGER_RECORD");
  });

  it("a short term proposed in a demand is its sender's choice", () => {
    const amounts = (text: string) => detectLegalReferences(text).filter((item) => item.kind === "amount").map((item) => item.claim);
    const missing = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount" && finding.status !== "VERIFIED").length;
    expect(missing("- Proszę teraz wysłać wezwanie z krótkim terminem, np. 7 dni. To termin praktyczny, nie ustawowy.")).toBe(0);
    expect(missing("Ustawowy termin na odpowiedź wynosi 7 dni.") + amounts("Ustawowy termin na odpowiedź wynosi 7 dni.").length).toBeGreaterThan(0);
  });

  it("rulings read in the court's own database are no failed check, a missing one is", () => {
    const finding = (lineText: string, status = "UNVERIFIED_MARKED") => ({ reference: { claim: "I C 163/24", kind: "case", line: 1, lineText }, status });
    const report = (findings: unknown[], support: unknown[] = []) => ({ findings, caseQuoteFindings: [], caseSupportFindings: support }) as unknown as Parameters<typeof onlyAnchoredRulings>[0];
    expect(onlyAnchoredRulings(report([finding("SR w Szczytnie, I C 163/24 🟨 [KOTWICA-URZĘDOWA]")]))).toBe(true);
    expect(onlyAnchoredRulings(report([finding("SR w Szczytnie, I C 163/24 🟨 [KOTWICA-URZĘDOWA]"), finding("I C 1/20 ⚠️ [NIEWERYFIKOWANE]")]))).toBe(false);
    expect(onlyAnchoredRulings(report([finding("I C 163/24", "MISSING_LEDGER_RECORD")]))).toBe(false);
    expect(onlyAnchoredRulings(report([finding("I C 163/24 🟨 [KOTWICA-URZĘDOWA]")], [{ status: "NOT_SUPPORTED" }]))).toBe(false);
  });

  it("an EU judgment is found by its CELEX number and by Cellar's own hyphen", () => {
    const answer = "TSUE w wyroku C-307/25 orzekł, że brak bezpieczeństwa nie musi uzasadniać natychmiastowego rozwiązania umowy.";
    const ruling = "brak zgodności z umową dotyczący bezpieczeństwa towaru nie musi koniecznie zostać uznany za na tyle poważny, iż uzasadnia natychmiastowe rozwiązanie umowy sprzedaży. ".repeat(6);
    const whole = JSON.stringify({ status: "FOUND", celex: "62025CJ0307", sentencja: ruling, tekst: `WYROK TRYBUNAŁU W sprawie C\u2010307/25 ${ruling}` });
    const points = JSON.stringify({ status: "FOUND", celex: "62025CJ0307", punkty: [{ nr: 31, tekst: ruling }] });
    const other = JSON.stringify({ status: "FOUND", celex: "62024CJ0307", punkty: [{ nr: 31, tekst: ruling }] });
    for (const source of [whole, points]) expect(citedDocuments(answer, [source])[0]?.text).toContain("nie musi koniecznie");
    expect(citedDocuments(answer, [other])).toEqual([]);
  });

  it("the author's note that all is checked does not open the answer", () => {
    expect(withoutAnnouncement("Składam teraz odpowiedź: przepisy i orzecznictwo mam już sprawdzone.\n\n# Kiedy konsument może odstąpić")).toBe("# Kiedy konsument może odstąpić");
    const kept = "Składam odpowiedź: termin minął 15 grudnia.\n\nDalej treść.";
    expect(withoutAnnouncement(kept)).toBe(kept);
  });

  it("a letter closed with its end line is complete without the heading, and a spacer is no line of the file", () => {
    const letter = `Lublin, 30 grudnia 2026 r.\n\n**Kupujący:**\nJan Przykładowy\n\n**Sprzedawca:**\nElektro Wzorzec sp. z o.o.\n\n# REKLAMACJA – ŻĄDANIE NAPRAWY TOWARU\n\n${"Zgłaszam brak zgodności towaru z umową i żądam naprawy laptopa. ".repeat(6)}\n\n&nbsp;\n\n……………………\nJan Przykładowy\n\n=== KONIEC PISMA ===\n\n## Uwagi praktyczne\n- Nagraj usterkę.\n\n## Co dalej\n- Wyślij pismo.\n\n## HYBRID-VALIDATION\nPismo zawiera 0 pól do uzupełnienia.`;
    const plan = { id: "SIMPLE_LETTER_V1", executionSkill: "pisma-proste-v2", requiredResources: [] };
    expect(evaluateDeterministicWorkflowOutput(plan as never, letter, { checkpointTurn: true } as never)).toMatchObject({ result: "PASS", missing: [] });
    expect(evaluateDeterministicWorkflowOutput(plan as never, letter.slice(letter.indexOf("## Uwagi")), { checkpointTurn: true } as never).missing).toContain("TREŚĆ PISMA");
    expect(answerLetterMarkup(letter)).not.toContain("&nbsp;");
  });

  it("a short contract pasted into the message is the material", () => {
    const lease = "Przeanalizuj umowę.\nUMOWA NAJMU\n§ 1. Wynajmujący oddaje w najem lokal mieszkalny przy ul. Lipowej 5 w Lublinie na 12 miesięcy.\n§ 2. Czynsz wynosi 2 400 zł miesięcznie i jest płatny do 5. dnia miesiąca z góry.\n§ 3. Kaucja wynosi 36 000 zł i nie podlega zwrotowi, jeżeli Najemca rozwiąże umowę przed terminem, na jaki została zawarta.";
    expect(materialInWords("analizator-umow-v1", lease)).toBe(true);
    expect(materialInWords("analizator-umow-v1", "Przeanalizuj moją umowę najmu, zwłaszcza § 3 i § 4.")).toBe(false);
  });

  it("an act never consolidated is read from its published text once in force", async () => {
    const act = (over: object) => ({ ELI: "DU/2022/2337", title: "Ustawa o zmianie ustawy o prawach konsumenta", status: "obowiązujący", promulgation: "2022-11-16", entryIntoForce: "2023-01-01", textHTML: true, textPDF: true, ...over });
    const check = (over: object, refs: object = { "Akty zmienione": [] }) =>
      new TemporalSourceFreshnessChecker((async (url: string) => new Response(JSON.stringify(String(url).endsWith("/references") ? refs : act(over)))) as never, () => "2026-12-30T10:00:00.000Z")
        .check({ eli: "DU/2022/2337", baseEli: "DU/2022/2337", title: "Ustawa zmieniająca" } as never, { claim: "art. 4 ust. 1" });
    expect(await check({})).toMatchObject({ status: "CURRENT", sourceUrl: expect.stringContaining("DU/2022/2337/text.html") });
    expect((await check({ entryIntoForce: "2027-09-27" })).status).toBe("NO_CURRENT_CONSOLIDATED_TEXT");
    expect((await check({ status: "uchylony" })).status).not.toBe("CURRENT");
    // A consolidated text no longer in force is not replaced by the text first published.
    expect((await check({}, { "Inf. o tekście jednolitym": [{ act: { ELI: "DU/2024/1", year: 2024, pos: 1, status: "uchylony" } }] })).status).toBe("NO_CURRENT_CONSOLIDATED_TEXT");
  });
});
