import { afterEach, describe, expect, it } from "vitest";
import { withVerifiedPublisher } from "../src/finalization-gate.js";
import {
  actsNamedByTitle, caseDateFindings, caseDateWarning, checkNamedActs, decisionDatesInSource, missingActs, setActExistenceFetch, setDecisionOracle, statedCaseDates, unsourcedCaseClaims
} from "../src/citation-identity.js";
import { FinalizationGate, addMissingVerificationMarkers, expectedVerificationMarker, markCaseDates } from "../src/finalization-gate.js";
import { VerificationLedger, type VerificationRecord } from "../src/verification-ledger.js";

afterEach(() => {
  setDecisionOracle(null);
  setActExistenceFetch(null);
});

// The errors the courts described (rejestr dr. P. Kowalskiego, poz. 47 and 56): signature, the date
// in the complaint, the real decision.
const COURT_FOUND = [
  ["II GSK 1502/22", "wyrok NSA z dnia 8 lutego 2023 r.", "2023-04-14", "postanowienie"],
  ["II GSK 965/22", "wyrok NSA z dnia 15 listopada 2022 r.", "2023-02-22", "wyrok"],
  ["II OSK 2043/16", "wyrok NSA z 5 lipca 2018 r.", "2018-07-24", "wyrok"],
  ["VII SA/Wa 491/20", "wyrok WSA w Warszawie z 21.10.2020 r.", "2020-05-29", "postanowienie"]
] as const;
// Rulings of the same register with their own dates.
const TRUE_CITATIONS = [
  ["I FZ 104/26", "2026-06-23"], ["I OSK 590/26", "2026-08-31"], ["I OSK 935/26", "2026-08-27"], ["II AKa 46/26", "2026-06-08"], ["I SA/Go 210/26", "2026-09-03"],
  ["II SAB/Po 175/26", "2026-09-16"], ["III SA/Kr 488/26", "2026-07-23"], ["I OPP 7/26", "2026-04-30"], ["I SA/Kr 305/26", "2026-06-19"], ["III OSK 428/26", "2026-10-22"],
  ["VII SA/Wa 420/26", "2026-09-30"], ["II Cz 438/21", "2025-06-10"], ["I SA/Po 750/26", "2026-10-08"], ["II SAB/Lu 186/25", "2026-02-03"], ["IV SO/Wr 40/26", "2026-11-23"],
  ["VI SA/Wa 197/26", "2026-09-03"], ["I GSK 1668/24", "2026-11-17"], ["KIO 3342/25", "2025-10-17"]
] as const;
const TODAY = "2026-12-23";
const pl = (iso: string) => iso.split("-").reverse().join(".");

describe("the ruling's date (NSA I FZ 104/26, I OSK 590/26)", () => {
  it.each(COURT_FOUND)("%s cited as %s", (signature, cited, date, kind) => {
    const known = (value: string) => (value === signature ? [{ date, kind }] : []);
    for (const text of [`Por. ${cited}, sygn. akt ${signature}.`, `Por. ${cited} (${signature}).`, `Tak ${cited} w sprawie ${signature}, LEX.`]) {
      const [finding] = caseDateFindings(text, known, TODAY);
      expect(finding).toMatchObject({ signature, problem: "OTHER_DATE" });
      expect(caseDateWarning([finding!])).toContain(`${kind} z ${pl(date)}`);
    }
  });

  it.each(TRUE_CITATIONS)("%s with its own date %s is left alone", (signature, date) => {
    const text = `Wyrok z dnia ${pl(date)} r., sygn. akt ${signature}, oraz ${signature} z ${pl(date)} r.`;
    expect(statedCaseDates(text)).toHaveLength(2);
    expect(caseDateFindings(text, () => [{ date }], TODAY)).toEqual([]);
    expect(caseDateFindings(text, () => [], TODAY)).toEqual([]);
  });

  it("finds an impossible date without any source", () => {
    expect(caseDateFindings("wyrok NSA z dnia 5 stycznia 2021 r., sygn. akt I OSK 590/26", () => [], TODAY)[0]?.problem).toBe("BEFORE_CASE");
    expect(caseDateFindings("wyrok NSA z dnia 5 stycznia 2028 r., sygn. akt I OSK 590/26", () => [], TODAY)[0]?.problem).toBe("FUTURE");
    expect(caseDateFindings("wyrok SN z dnia 5 stycznia 1996 r., sygn. akt II CRN 100/95", () => [], TODAY)).toEqual([]);
  });

  it("accepts any decision of a case with several, and never reads another paper's date as the ruling's", () => {
    expect(caseDateFindings("wyrok z 3.09.2026 r., I SA/Go 210/26", () => [{ date: "2026-05-01" }, { date: "2026-09-03" }], TODAY)).toEqual([]);
    expect(statedCaseDates("skarga z dnia 5 maja 2025 r., sygn. akt I SA/Kr 305/26")).toEqual([]);
    expect(statedCaseDates("Wyrok zapadł po rozprawie z dnia 5 maja 2025 r., sygn. akt I SA/Kr 305/26")).toEqual([]);
    expect(statedCaseDates("wyroki SN II KK 64/21 i II KK 97/21: zakaz z rozporządzenia z 10.04.2020 (II KK 97/21)")).toEqual([]);
    expect(statedCaseDates("⚠️ Kontrola aplikacji: sygn. I OSK 590/26, wyrok z dnia 1 maja 2021 r., I OSK 590/26")).toEqual([]);
  });
});

describe("in the gate and in the file", () => {
  const record = (signature: string, evidence: string): VerificationRecord => ({
    claim: signature, kind: "case", status: "VERIFIED", sourceUrl: "https://www.sn.pl/x?ItemSID=1", sourceTier: "R1", fetchedAt: "2026-12-23T10:00:00Z", verificationMethod: "web_fetch", caseScope: "FULL_TEXT", caseSignature: signature, evidence
  });
  const setup = () => {
    const ledger = new VerificationLedger();
    ledger.add(record("III CZP 25/11", "Sąd Najwyższy · III CZP 25/11 · 2011-07-06 · uchwała"));
    return { ledger, marker: expectedVerificationMarker(ledger.all()[0]!)! };
  };

  it("does not keep ✅ at a verified signature with another date", () => {
    const { ledger, marker } = setup();
    const text = `Zob. uchwała SN z dnia 5 maja 2012 r., III CZP 25/11 ${marker}, dalej.`;
    const report = new FinalizationGate().evaluate(text, ledger);
    expect(report.result).toBe("BLOCKED");
    expect(addMissingVerificationMarkers(text, report)).toBe(text);
    const marked = markCaseDates(text, ledger);
    expect(marked).toBe("Zob. uchwała SN z dnia 5 maja 2012 r., III CZP 25/11 ⚠️ [NIEWERYFIKOWANE: inna data niż w źródle (w źródle: 06.07.2011)], dalej.");
    expect(new FinalizationGate().evaluate(marked, ledger).result).toBe("DEGRADED");
    expect(markCaseDates(marked, ledger)).toBe(marked);
    // The document without markers: the user decides, it does not pass as verified.
    expect(new FinalizationGate().evaluate("uchwała SN z dnia 5 maja 2012 r., III CZP 25/11", ledger, { markers: "removed" }).result).toBe("DEGRADED");
  });

  it("changes nothing for the right date, no date, or the proceeding's own case", () => {
    const { ledger, marker } = setup();
    for (const text of [`uchwała SN z dnia 6 lipca 2011 r., III CZP 25/11 ${marker}`, `uchwała SN III CZP 25/11 ${marker}`]) {
      expect(markCaseDates(text, ledger)).toBe(text);
      expect(new FinalizationGate().evaluate(text, ledger).result).toBe("PASS");
    }
    ledger.addCaseFileNumber("I SA/Kr 305/26");
    ledger.addCaseDate("I SA/Kr 305/26", { date: "2026-06-19" });
    expect(markCaseDates("wyrok z dnia 1 lipca 2026 r., I SA/Kr 305/26", ledger)).toBe("wyrok z dnia 1 lipca 2026 r., I SA/Kr 305/26");
  });

  it("replaces 🟨 of an NSA ruling by the dates the database or the read source gives", () => {
    const text = "wyrok NSA z dnia 15 listopada 2022 r., II GSK 965/22 🟨 [KOTWICA-URZĘDOWA]";
    const ledger = new VerificationLedger();
    expect(markCaseDates(text, ledger)).toBe(text);
    for (const item of decisionDatesInSource("II GSK 965/22 - Wyrok NSA z 2023-02-22")) ledger.addCaseDate(item.signature, item);
    expect(markCaseDates(text, ledger)).toBe("wyrok NSA z dnia 15 listopada 2022 r., II GSK 965/22 ⚠️ [NIEWERYFIKOWANE: inna data niż w źródle (w źródle: wyrok z 22.02.2023)]");
    expect(ledger.sourcedCaseDates()).toEqual([{ signature: "II GSK 965/22", date: "2023-02-22", kind: "Wyrok" }]);
    setDecisionOracle(() => [{ date: "2023-02-22" }]);
    expect(markCaseDates(text, new VerificationLedger())).toContain("⚠️ [NIEWERYFIKOWANE: inna data");
  });

  it("reads the dates of a hit list", () => {
    expect(decisionDatesInSource(JSON.stringify({ hits: [{ signature: "II OSK 2043/16", judgmentDate: "2018-07-24", form: "wyrok" }, { signature: "II OSK 1/16" }] }))).toEqual([{ signature: "II OSK 2043/16", date: "2018-07-24", kind: "wyrok" }]);
  });
});

describe("case law nobody can check (WSA I SA/Go 210/26, VII SA/Wa 420/26)", () => {
  const kinds = (text: string, read: string[] = []) => unsourcedCaseClaims(text, read).map((item) => item.kind);
  const quote = "pełna przedpłata wyklucza zarzut braku należytej staranności po stronie podatnika";

  it("names a ruling given by its date alone, a quotation without a source, settled case law without a ruling", () => {
    expect(kinds("Tak też Sąd Najwyższy w wyroku z dnia 14 marca 2019 r.")).toEqual(["RULING_WITHOUT_SIGNATURE"]);
    expect(kinds(`Jak wskazał NSA: „${quote}”.`)).toEqual(["QUOTE_WITHOUT_SOURCE"]);
    expect(kinds(`NSA podkreślił, że „${quote}”.`)).toEqual(["QUOTE_WITHOUT_SOURCE"]);
    expect(kinds("Potwierdza to jednolita linia orzecznicza sądów administracyjnych.")).toEqual(["SETTLED_WITHOUT_RULING"]);
  });

  it("is silent when the ruling is named, the quotation was read, or the claim is denied", () => {
    expect(kinds(`Jak wskazał NSA: „${quote}”.`, [`… ${quote.toUpperCase()} …`])).toEqual([]);
    expect(kinds(`Wyrok NSA z 22.02.2023 r., II GSK 965/22.\n\nSąd ten, NSA, wskazał, że „${quote}”.`)).toEqual([]);
    expect(kinds("Utrwalone orzecznictwo (III CZP 25/11) to potwierdza.")).toEqual([]);
    expect(kinds("Brak utrwalonej linii orzeczniczej w tej sprawie.")).toEqual([]);
    expect(kinds("Wnoszę o uchylenie zaskarżonego wyroku WSA w Krakowie z dnia 3 lutego 2021 r.")).toEqual([]);
    expect(kinds("Sąd Rejonowy w Opolu wydał wyrok z dnia 3 lutego 2021 r.")).toEqual([]);
  });
});

describe("an act that does not exist (NSA I OSK 935/26)", () => {
  const FAKE = "ustawa z dnia 17 czerwca 2004 r. o postępowaniu w sprawach dotyczących pomocy społecznej";
  const day: Record<string, string[]> = {
    "2004-06-17": ["Ustawa z dnia 17 czerwca 2004 r. o skardze na naruszenie prawa strony do rozpoznania sprawy w postępowaniu przygotowawczym i postępowaniu sądowym bez nieuzasadnionej zwłoki"],
    "1964-04-23": ["Ustawa z dnia 23 kwietnia 1964 r. - Kodeks cywilny."]
  };
  const titled = [
    "Ustawa z dnia 12 marca 2004 r. o pomocy społecznej",
    "Ustawa z dnia 30 kwietnia 2004 r. o postępowaniu w sprawach dotyczących pomocy publicznej",
    "Ustawa z dnia 20 lipca 2017 r. o zmianie ustawy o ochronie zdrowia zwierząt oraz zwalczaniu chorób zakaźnych zwierząt"
  ];
  const byTitle = (url: string) => titled.filter((title) => title.includes(decodeURIComponent(/title=([^&]+)/u.exec(url)?.[1] ?? "?")));
  const eli = async (url: string) => ({ ok: true, json: async () => ({ items: (/date=/u.test(url) ? day[/date=([\d-]+)/u.exec(url)![1]!] ?? [] : byTitle(url)).map((title) => ({ title })) }) });

  it("compares the date and the title with ELI", async () => {
    const acts = actsNamedByTitle(`Naruszono: ${FAKE}; ustawa z dnia 17 czerwca 2004 r. o skardze na naruszenie prawa strony; ustawa z dnia 23 kwietnia 1964 r. – Kodeks cywilny.`);
    expect((await checkNamedActs(acts, eli)).map((item) => item.status)).toEqual(["NOT_FOUND", "FOUND", "FOUND"]);
  });

  it("decides nothing when ELI does not answer, and leaves EU acts out", async () => {
    expect((await checkNamedActs(actsNamedByTitle(FAKE), async () => { throw new Error("offline"); }))[0]!.status).toBe("UNCHECKED");
    expect(actsNamedByTitle("rozporządzenie Parlamentu Europejskiego i Rady (UE) 2016/679 z dnia 27 kwietnia 2016 r. w sprawie ochrony osób fizycznych")).toEqual([]);
    expect((await missingActs(FAKE)).checked).toBe(0);
  });

  it("gives the real date of a known title, and does not call a renamed act missing", async () => {
    const checked = await checkNamedActs(actsNamedByTitle("ustawa z dnia 5 maja 2004 r. o pomocy społecznej; ustawa z dnia 11 marca 2004 r. o ochronie zdrowia zwierząt oraz zwalczaniu chorób"), eli);
    expect(checked.map((item) => [item.status, item.realDate])).toEqual([["OTHER_DAY", "2004-03-12"], ["UNCHECKED", undefined]]);
  });

  it("leaves out bills, denied acts and titles in shorthand", () => {
    expect(actsNamedByTitle("brak odrębnej polskiej ustawy z 5.07.2018 o ochronie tajemnic przedsiębiorstwa")).toEqual([]);
    expect(actsNamedByTitle("PROJEKT – ustawa z 19.11.2026 r. o sprawiedliwym dostępie do danych")).toEqual([]);
    expect(actsNamedByTitle("ustawa z 25.07.2025 o zmianie PrRestr")).toEqual([]);
  });

  it("asks ELI once for a day", async () => {
    let calls = 0;
    setActExistenceFetch((url) => { calls += 1; return eli(url); });
    await missingActs(FAKE);
    expect((await missingActs(FAKE)).missing).toHaveLength(1);
    expect(calls).toBe(2);
  });
});

describe("the journal number before a verification mark", () => {
  it("is the one the mark's link reads", () => {
    const link = "✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=57, 2026-11-19]";
    expect(withVerifiedPublisher(`art. 556 KC (Dz.U. 2022 poz. 1360) ${link}`)).toBe(`art. 556 KC (Dz.U. 2026 poz. 795) ${link}`);
    expect(withVerifiedPublisher(`art. 556 KC (Dz.U. z 2024 r. poz. 1061 ze zm.) ${link}`)).toBe(`art. 556 KC (Dz.U. 2026 poz. 795) ${link}`);
    for (const right of [`art. 556 KC (Dz.U. 2026 poz. 795) ${link}`, `ustawa (Dz.U. 2022 poz. 1360) zmieniła art. 556 KC ${link}`]) expect(withVerifiedPublisher(right)).toBe(right);
  });
});

describe("data uzasadnienia w źródle to nie data wyroku", () => {
  const reasons = () => [{ date: "2019-02-27", kind: "uzasadnienie" }];
  it("wcześniejsza data wyroku nie jest błędem", () => {
    expect(caseDateFindings("wyrok Sądu Rejonowego z 5 lutego 2019 r., I C 1656/18", reasons, "2026-12-31")).toEqual([]);
  });
  it("data po uzasadnieniu, o lata wcześniejsza albo inna niż data samego wyroku nadal jest błędem", () => {
    expect(caseDateFindings("wyrok z 5 marca 2019 r., I C 1656/18", reasons, "2026-12-31")).toHaveLength(1);
    expect(caseDateFindings("wyrok z 5 stycznia 2018 r., I C 1656/18", reasons, "2026-12-31")).toHaveLength(1);
    expect(caseDateFindings("wyrok z 5 lutego 2019 r., I C 1656/18", () => [{ date: "2019-02-27", kind: "wyrok" }], "2026-12-31")).toHaveLength(1);
  });
});
