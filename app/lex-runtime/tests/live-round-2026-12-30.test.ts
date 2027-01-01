import { describe, expect, it } from "vitest";
import { caseContentFindings, verbatimRulingLine } from "../src/case-content-grounding.js";
import { processDocumentCitationMarkers } from "../src/document-citations.js";
import { unsourcedCaseClaims } from "../src/citation-identity.js";
import { FinalizationGate, markUnverifiedReferences, softenRemainingBlockers } from "../src/finalization-gate.js";
import { VerificationLedger, type VerificationRecord } from "../src/verification-ledger.js";

// False alarms of the live round of 2026-12-30 (a loan and a tenancy), each repeated in both cases.
const record = (claim: string, evidence: string, more: Partial<VerificationRecord> = {}): VerificationRecord => ({
  claim, evidence, kind: "statute", status: "VERIFIED", sourceTier: "R1", verificationMethod: "mcp_call", toolCallId: "v", fetchedAt: "2026-12-30T10:00:00.000Z",
  sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=17", temporalMode: "CURRENT", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: "2026-12-30T10:00:00.000Z", ...more
});
const ledgerOf = (...records: VerificationRecord[]) => {
  const ledger = new VerificationLedger();
  records.forEach((item, index) => ledger.add({ ...item, toolCallId: `v${index}` }));
  return ledger;
};
const marked = (text: string, ledger: VerificationLedger) => markUnverifiedReferences(text, new FinalizationGate().evaluate(text, ledger));

const RULING = `Sygn. akt III CSK 99/21\nPOSTANOWIENIE\nPrzepis ten stanowi normę iuris dispositivi, a zatem strony mogą oznaczyć inny\ntermin, którego upływ doprowadzi do powstania stanu wymagalności. Zwrot kaucji następuje po opróżnieniu lokalu.`;
const QUOTE = "Przepis ten stanowi normę iuris dispositivi, a zatem strony mogą oznaczyć inny termin, którego upływ doprowadzi do powstania stanu wymagalności.";

describe("a true quotation of a ruling", () => {
  const line = `- „${QUOTE}” ✅ [CASE-QUOTE:aaaaaaaaaaaaaaaaaaaa] (sygn. III CSK 99/21)`;
  const soften = (text: string) => softenRemainingBlockers(text, new FinalizationGate().evaluate(text, new VerificationLedger()), (item) => verbatimRulingLine(item, [RULING])).text;

  it("keeps no warning when the text read has it, and gets one when it does not", () => {
    expect(verbatimRulingLine(line, [RULING])).toBe(true);
    expect(soften(line)).not.toContain("brak potwierdzenia w tekście orzeczenia");
    expect(soften(line)).not.toContain("CASE-QUOTE");
    expect(soften(line.replace("inny termin", "dłuższy termin"))).toContain("brak potwierdzenia w tekście orzeczenia");
    expect(verbatimRulingLine(line.replace("99/21", "98/21"), [RULING])).toBe(false);
  });

  it("a claim next to a true quotation keeps its warning", () => {
    const claim = `SN przesądził tę zasadę. „${QUOTE}” 🔗 [CASE-SUPPORT:aaaaaaaaaaaaaaaaaaaa] (sygn. III CSK 99/21)`;
    const support = (text: string) => softenRemainingBlockers(text, { ...new FinalizationGate().evaluate(text, new VerificationLedger()) }, () => true).text;
    expect(support(claim)).toContain("⚠️ [NIEWERYFIKOWANE: cytat zgodny; zdania przed nim nie porównano z orzeczeniem]");
    expect(support(claim.replace("SN przesądził tę zasadę. ", "- "))).not.toContain("nie porównano");
  });

  it("the application's mark inside the quotation changes nothing", () => {
    expect(verbatimRulingLine(line.replace("Przepis ten", "Przepis ten ⚠️ [NIEWERYFIKOWANE]"), [RULING])).toBe(true);
  });

  it("'zwrocie' is in a text about 'zwrot'; a term the text does not have is still named", () => {
    const sources = [JSON.stringify({ sygnatura: "III CSK 99/21", tekst: RULING })];
    expect(caseContentFindings("Wyrok III CSK 99/21 mówi o zwrocie kaucji.", sources, "orzeczenia o zwrocie pieniędzy")).toEqual([]);
    expect(caseContentFindings("Wyrok III CSK 99/21 mówi o najemcy i eksmisji.", sources, "orzeczenia o eksmisji")[0]?.missing).toContain("eksmisji");
  });
});

describe("provisions", () => {
  it("'art. 3581' of a quoted ruling is the verified art. 358¹; outside a quotation it is not", () => {
    const ledger = ledgerOf(record("art. 358^1 § 3 KC", "Art. 358^1. § 3. W razie istotnej zmiany siły nabywczej pieniądza sąd może zmienić wysokość świadczenia."));
    expect(marked("Sąd: „Wkład podlegał waloryzacji na podstawie art. 3581 § 3 k.c.”", ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked("Sąd: „waloryzacji na podstawie art. 3581” V CNP 102/11", ledger)).not.toMatch(/3581 ⚠️/u);
    expect(marked("Teza: „nie wyłącza stosowania art. 358-1 § 3 k.c. w zakresie waloryzacji”.", ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked("Teza: „nie wyłącza stosowania art. 359-1 § 3 k.c. w zakresie waloryzacji”.", ledger)).toContain("NIEWERYFIKOWANE");
    expect(marked("Podstawą jest art. 3581 § 3 k.c.", ledger)).toContain("NIEWERYFIKOWANE");
  });

  it("the act by its full title after a bare article", () => {
    const title = { actDescriptor: { title: "Ustawa z dnia 21 czerwca 2001 r. o ochronie praw lokatorów, mieszkaniowym zasobie gminy i o zmianie Kodeksu cywilnego" } } as unknown as Partial<VerificationRecord>;
    const ledger = ledgerOf(record("art. 6e ust. 1 OchrLok", "Art. 6e. 1. Po zakończeniu najmu najemca jest obowiązany odnowić lokal.", title));
    expect(marked("Sam nie rozstrzygał o zakresie art. 6e ustawy o ochronie praw lokatorów.", ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked("Sam nie rozstrzygał o zakresie art. 6e ustawy o ochronie praw pacjenta.", ledger)).toContain("NIEWERYFIKOWANE");
  });
});

describe("a ruling dated in a heading", () => {
  it("has its signature in the line under it", () => {
    expect(unsourcedCaseClaims("### 1. Uchwała SN z 27.07.2021 r. (Izba Cywilna)\nsygn. III CZP 17/21\n\nTeza.")).toEqual([]);
    expect(unsourcedCaseClaims("### 1. Uchwała SN z 27.07.2021 r. (Izba Cywilna)\n\nTeza bez numeru.")).toHaveLength(1);
  });
});

describe("figures", () => {
  const limitation = record("art. 118 KC", "Art. 118. Jeżeli przepis szczególny nie stanowi inaczej, termin przedawnienia wynosi sześć lat, a dla roszczeń związanych z prowadzeniem działalności gospodarczej - trzy lata.");
  const other = record("art. 117^1 KC", "Art. 117^1. § 1. W wyjątkowych przypadkach sąd może nie uwzględnić upływu terminu przedawnienia.");
  const mark = (text: string, ...records: VerificationRecord[]) => marked(text, ledgerOf(...records));

  it("a limitation period of a provision read elsewhere in the answer", () => {
    expect(mark("Termin przedawnienia wynosiłby wtedy 3 lata, z wyjątkiem (art. 117¹ KC).", limitation, other)).not.toMatch(/3 lata ⚠️/u);
    expect(mark("Termin przedawnienia wynosiłby wtedy 4 lata, z wyjątkiem (art. 117¹ KC).", limitation, other)).toMatch(/4 lata ⚠️/u);
  });

  it("a term of the provision quoted on a line of its own, repeated further on", () => {
    const loan = record("art. 723 KC", "Art. 723. Jeżeli termin zwrotu pożyczki nie jest oznaczony, dłużnik obowiązany jest zwrócić pożyczkę w ciągu sześciu tygodni po wypowiedzeniu przez dającego pożyczkę.");
    const answer = (term: string) => `Podstawa: art. 723 KC.\n- Brzmienie: „dłużnik obowiązany jest zwrócić pożyczkę w ciągu sześciu tygodni po wypowiedzeniu”.\n- Termin zwrotu wynosi ${term} od wypowiedzenia, a dopiero potem biegnie przedawnienie.`;
    expect(mark(answer("6 tygodni"), loan)).not.toMatch(/6 tygodni ⚠️/u);
    expect(mark(answer("8 tygodni"), loan)).toMatch(/8 tygodni ⚠️/u);
  });

  it("a heading with the limitation period its paragraph explains", () => {
    expect(mark("**Odsetki: 3 lata**\n- Odsetki za 2026 r. przedawnią się 31.12.2029.", limitation)).not.toContain("NIEWERYFIKOWANE");
    expect(mark("**Odsetki: 5 lat**\n- Odsetki za 2026 r. przedawnią się 31.12.2029.", limitation)).toContain("NIEWERYFIKOWANE");
  });

  it("a term the sender sets by way of example, but not a term of the law", () => {
    expect(mark("**1. Wezwanie do zapłaty** (list polecony i e-mail), np. z terminem 7 dni.")).not.toContain("NIEWERYFIKOWANE");
    expect(mark("Wyślij wezwanie do podpisu (termin np. 7 dni to moja propozycja, nie termin ustawowy).")).not.toContain("NIEWERYFIKOWANE");
    expect(mark("Na zażalenie masz termin 7 dni.")).toContain("NIEWERYFIKOWANE");
  });

  it("time counted to today", () => {
    const start = new Date(Date.now() - 660 * 86_400_000);
    const date = `${start.getDate()} ${["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"][start.getMonth()]} ${start.getFullYear()} r.`;
    expect(mark(`Od ${date} upłynął niespełna rok i 10 miesięcy, więc roszczenie nie jest przedawnione.`)).not.toContain("NIEWERYFIKOWANE");
    expect(mark(`Od ${date} upłynął rok i 4 miesiące, więc roszczenie nie jest przedawnione.`)).toContain("NIEWERYFIKOWANE");
  });

  it("twice the announced rate of interest", () => {
    const notice = record("M.P. 2026 poz. 367", "w sprawie wysokości odsetek ustawowych za opóźnienie: od dnia 5 marca 2026 r. wynosi 9,25 % w stosunku rocznym.", { kind: "journal" });
    expect(mark("Limitem jest dwukrotność odsetek ustawowych za opóźnienie, dziś 18,50%.", notice)).not.toContain("NIEWERYFIKOWANE");
    expect(mark("Limitem jest dwukrotność odsetek ustawowych za opóźnienie, dziś 19,50%.", notice)).toContain("NIEWERYFIKOWANE");
  });
});

describe("wording for the user's own letter", () => {
  const check = (text: string) => processDocumentCitationMarkers(text, []).text;
  it("is no quotation of the files", () => {
    expect(check("**Do wezwania lub pozwu:** „12 000 zł wraz z odsetkami ustawowymi za opóźnienie od dnia 11 marca 2025 r. do dnia zapłaty”")).not.toContain("CYTAT");
    expect(check("**Formuła do wezwania lub pozwu:** „4 500 zł wraz z odsetkami ustawowymi za opóźnienie od dnia 16 października 2026 r. do dnia zapłaty”")).not.toContain("CYTAT");
    expect(check("**Formuła do wezwania lub pozwu:**\n> „4 500 zł wraz z odsetkami ustawowymi za opóźnienie od dnia 16 października 2026 r. do dnia zapłaty”")).not.toContain("CYTAT");
  });
});
