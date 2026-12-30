import { describe, expect, it } from "vitest";
import { turnIssues } from "../src/case-work.js";
import { draftedAgreementSpans } from "../src/drafted-agreement.js";
import { FinalizationGate } from "../src/finalization-gate.js";
import { amountKeysIn, ratioKeysOnLine } from "../src/amount-references.js";
import { nativeArguments, sourceOfDocument } from "../src/legal-federation-tool-runtime.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const answer = `Przygotowałem bezpieczne brzmienie § 4.

## Proponowane brzmienie

### § 4. Wypowiedzenie

1. Najemca może wypowiedzieć umowę w razie:
   - a) zmiany miejsca pracy,
   - e) naruszenia przez Wynajmującego obowiązków, nieusuniętego w terminie 14 dni od pisemnego wezwania.

**Dlaczego tak:**
- Ustawowy termin na odpowiedź wynosi 21 dni.

## Kontrola

Ustawowy termin zwrotu wynosi 45 dni.`;
const unconfirmed = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount" && finding.status !== "VERIFIED").map((finding) => finding.reference.claim);

describe("live answers of 2026-12-30 (a lease, second question)", () => {
  it("a term of a clause under „Proponowane brzmienie” is the parties' own; the reasons under it are checked", () => {
    expect(unconfirmed(answer)).toEqual(["21 dni", "45 dni"]);
    const spans = draftedAgreementSpans(answer).map((span) => answer.slice(span.start, span.end));
    expect(spans).toHaveLength(1);
    // The same clauses under bold headings.
    expect(draftedAgreementSpans("## Proponowane brzmienie\n\n**§ 3. Kaucja**\n\n1. Zwrot w ciągu 30 dni.\n\n**§ 4. Wypowiedzenie**\n\n1. W razie zwłoki.\n\n## Uzasadnienie")).toHaveLength(2);
    expect(spans[0]).toMatch(/^### § 4[\s\S]*wezwania\.\s*$/u);
  });

  it("the wording of a provision is no clause", () => {
    expect(draftedAgreementSpans("## Nowe brzmienie art. 6 ustawy\n\nTermin wynosi 14 dni.")).toEqual([]);
  });

  it("an article read and not used leaves no open point", () => {
    const evidence = [{ claim: "art. 12 ustawy o ochronie praw lokatorów", status: "UNVERIFIED" }, { claim: "art. 6b ust. 2 pkt 4 ustawy o ochronie praw lokatorów", status: "UNVERIFIED" }];
    expect(turnIssues({ evidence, answer: "Elementy z art. 6b ust. 2 pkt 4 i art. 120 KC." }).open.map((item) => item.label)).toEqual(["do weryfikacji w źródle: art. 6b ust. 2 pkt 4 ustawy o ochronie praw lokatorów"]);
  });

  const read = (claim: string, sourceUrl: string, evidence: string) => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, sourceUrl, fetchedAt: "2026-12-30T10:00:00.000Z", sourceTier: "R1" as const, verificationMethod: "mcp_call" as const, evidence });
  const DIRECTIVE = "Artykuł 13\n1.\nW przypadku braku zgodności.\n▼M1\n2a.\nZanim sprzedawca zapewni środek ochrony prawnej, informuje konsumenta.\n▼B\n3.\nSprzedawca może odmówić.";
  const known = (text: string, ...records: ReturnType<typeof read>[]) => {
    const ledger = new VerificationLedger();
    for (const record of records) ledger.add(record);
    return new FinalizationGate().evaluate(text, ledger).findings.every((finding) => finding.status !== "MISSING_LEDGER_RECORD");
  };

  it("an amending act named by its date alone is the one read", () => {
    const act = read("art. 4 ust. 1 ustawy z dnia 4 listopada 2022 r. o zmianie ustawy o prawach konsumenta", "https://api.sejm.gov.pl/eli/acts/DU/2022/2337/text.html", "Art. 4.\n1.\nDo umów stosuje się przepisy dotychczasowe.");
    expect(known("Przejściowe: art. 4 ust. 1 ustawy z 4.11.2022 r.", act)).toBe(true);
    expect(known("Przejściowe: art. 4 ust. 1 ustawy z dnia 5 listopada 2022 r.", act)).toBe(false);
  });

  it("a directive's paragraph is covered by the article read, by its number or as the only one read", () => {
    const url = (celex: string) => `https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:${celex}`;
    const article = read("art. 13 dyrektywy 2019/771", url("02019L0771-20260731"), DIRECTIVE);
    expect(known("Zawiera to art. 13 ust. 2a dyrektywy 2019/771.", article)).toBe(true);
    expect(known("Skonsolidowana dyrektywa zawiera już art. 13 ust. 2a.", article)).toBe(true);
    expect(known("Zawiera to art. 13 ust. 9 dyrektywy 2019/771.", article)).toBe(false);
    expect(known("Zawiera to art. 13 ust. 2a dyrektywy 2019/770.", article)).toBe(false);
    expect(known("Skonsolidowana dyrektywa zawiera już art. 13 ust. 2a.", article, read("art. 5 dyrektywy 2019/770", url("32019L0770"), DIRECTIVE))).toBe(false);
  });

  it("a document of the courts' portal is read there, and one phrase is a list of one", () => {
    expect(sourceOfDocument("saos", "150515300000503_I_C_000163_2024_Uz_2026-08-24_001")).toBe("sp");
    expect(sourceOfDocument("saos", "I C 163/24")).toBe("saos");
    expect(nativeArguments("eurlex_tekst", { celex: "62025CJ0307", szukaj: "w sentencji" })).toEqual({ celex: "62025CJ0307", szukaj: ["w sentencji"] });
  });

  it("a rent per square metre and the base of a percentage are arithmetic on the case's figures", () => {
    const facts = amountKeysIn("Lokal 48 m² w Lublinie. Czynsz wynosi 2 400 zł miesięcznie, kaucja 36 000 zł.");
    expect(facts).toEqual(expect.arrayContaining(["600Z", "50Z"]));
    expect(ratioKeysOnLine("Powyżej 3% wartości odtworzeniowej (600 zł/m² rocznie), gdy wskaźnik jest niższy niż 20 000 zł/m²")).toContain("20000Z");
    expect(ratioKeysOnLine("Stawka 3%, opłata 600 zł, grzywna 25 000 zł")).not.toContain("25000Z");
  });
});
