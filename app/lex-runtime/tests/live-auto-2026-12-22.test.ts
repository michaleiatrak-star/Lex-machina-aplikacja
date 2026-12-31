import { describe, expect, it } from "vitest";
import { amountKeysIn, daysBetweenOnLine } from "../src/amount-references.js";
import { evaluateDeterministicWorkflowOutput } from "../src/deterministic-workflow.js";
import { FinalizationGate, completeBareArticleActs, detectLegalReferences, expectedVerificationMarker } from "../src/finalization-gate.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { STEP_NOTICES } from "../src/workflow-step-close.js";

const TITLE = "ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";
const base = { kind: "statute", status: "VERIFIED", sourceTier: "R1", fetchedAt: "2026-11-19T10:00:00Z" };
const kc = { ...base, claim: "art. 7 KC", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=3", evidence: "Art. 7. Domniemywa się istnienie dobrej wiary." } as never;
const uth = (claim: string) => ({ ...base, claim, sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html#arti_7", evidence: "Art. 7. 1. W transakcjach handlowych wierzycielowi przysługują odsetki." }) as never;
const text = `Kara umowna nie jest świadczeniem w rozumieniu ${TITLE} (Dz.U. 2023 poz. 1790) (dalej: UTH).\nPodstawą kary jest art. 483 § 1 KC.\nPrzesłanki art. 7 ust. 1 UTH nie pasują.`;

describe("the chronology in automatic mode (live test 2026-12-22)", () => {
  it("an article with the text's own abbreviation is that statute's, never the code's of the answer", () => {
    expect(detectLegalReferences(text).map((item) => item.claim)).toContain(`art. 7 ust. 1 ${TITLE}`);
    const other = detectLegalReferences("Podstawą kary jest art. 483 § 1 KC.\nWYJ-GATE (art. 7 UTH)").map((item) => item.claim);
    expect(other).toContain("art. 7 UTH");
    expect(other).not.toContain("art. 7 KC");
  });

  it("the code's article is not written into it; the statute's record is found, with a date in its title too", () => {
    const ledger = new VerificationLedger();
    ledger.add(kc);
    expect(completeBareArticleActs(text, ledger).completed).toEqual([]);
    for (const claim of [`art. 7 ust. 1 ${TITLE}`, `art. 7 ust. 1 ${TITLE.replace("ustawy", "ustawy z dnia 8 marca 2013 r.")}`]) {
      const own = new VerificationLedger();
      own.add(kc);
      own.add(uth(claim));
      const line = text.replace("UTH nie pasują", `UTH ${expectedVerificationMarker(uth(claim))} nie pasują`);
      expect(new FinalizationGate().evaluate(line, own).findings.find((item) => item.reference.claim.startsWith("art. 7"))?.status).toBe("VERIFIED");
    }
  });

  it("codes and ordinary abbreviations keep their reading", () => {
    const claims = (value: string) => detectLegalReferences(value).map((item) => item.claim);
    expect(claims("Zgodnie z art. 471 k.c. dłużnik odpowiada.")).toEqual(["art. 471 KC"]);
    expect(claims("Art. 471 KC i art. 476 m.in. o zwłoce.")).toContain("art. 476 KC");
  });

  it("a step titled with the chronology's name claims no report before the report's step", () => {
    const plan = { id: "CHRONOLOGY_V1" } as never;
    const step = "# Chronologia sprawy: inwentaryzacja dokumentów\n\nTabela.";
    expect(evaluateDeterministicWorkflowOutput(plan, step, { checkpointTurn: true, chronologyCheckpoint: "DOCUMENT_INVENTORY_COMPLETE" }).result).toBe("PASS");
    expect(evaluateDeterministicWorkflowOutput(plan, step, { checkpointTurn: true, chronologyCheckpoint: "CHRONOLOGY_REPORT_COMPLETE" }).result).toBe("BLOCKED");
  });

  it("notices name the step, not its code", () => {
    expect(STEP_NOTICES.closedAsDraft("Chronologia sprawy", "DOCUMENT_INVENTORY_COMPLETE", ["x"])).toMatch(/^Etap „inwentaryzacja dokumentów” \(„Chronologia sprawy”\) zamknięto/u);
    expect(STEP_NOTICES.closedAsDraft("Przesłuchanie", "KROK-PRE-W1-INTELLIGENCE", ["x"])).toMatch(/^Etap „rozpoznanie akt” \(/u);
    expect(STEP_NOTICES.closedAsDraft("Przesłuchanie", "KROK-X-NIEZNANY", ["x"])).toMatch(/^Etap pracy \(/u);
    expect(STEP_NOTICES.closedAsDraft("Pismo", "CP-1a", ["x"])).toMatch(/^Etap „weryfikacja roszczenia” \(/u);
  });

  it("a placeholder with the escaped bar of a table cell is restored", () => {
    const vault = new PseudonymizationVault();
    const token = vault.getOrCreate("FIRM", "Alfa sp. z o.o.");
    const restored = vault.deanonymize(`| powód: spółka ${token.slice(0, -1)}\\|NOM] | 1/1 |`);
    expect(restored).toContain("Alfa sp. z o.o.");
    expect(restored).not.toContain("PII");
  });

  it("days between the case's dates, in words too, and a balance after a payment need no provision", () => {
    expect(amountKeysIn("Zawarta 12 marca 2025 r.\nTermin: 30 czerwca 2025 r.")).toContain("110D");
    expect(daysBetweenOnLine("| wezwanie 01.10 → odsetki 15.10 | 14 dni |")).toContain("14D");
    expect(daysBetweenOnLine("od 1 lipca 2025 r. do 26 września 2025 r., czyli 88 dni")).toContain("88D");
    expect(daysBetweenOnLine("Termin na sprzeciw wynosi 14 dni (art. 505 § 1).")).toEqual([]);
    const ledger = new VerificationLedger();
    for (const key of amountKeysIn("Kara: 80 000 zł. Wpłata: 10 000 zł.")) ledger.addFactAmount(key);
    const amounts = (value: string) => new FinalizationGate().evaluate(value, ledger).findings.filter((item) => item.reference.kind === "amount").map((item) => item.reference.claim);
    expect(amounts("Podstawa: art. 484 § 2 KC. Saldo kary to 70 000 zł.\n| wezwanie 01.10 → odsetki 15.10 | 14 dni |")).toEqual([]);
    expect(amounts("Podstawa: art. 505 KPC. Termin wynosi 14 dni.")).toEqual(["14 dni"]);
  });
});
