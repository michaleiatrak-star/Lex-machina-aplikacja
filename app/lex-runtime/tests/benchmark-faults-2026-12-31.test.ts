import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { processDocumentCitationMarkers, QUOTE_UNSOURCED_MARKER } from "../src/document-citations.js";
import { FinalizationGate } from "../src/finalization-gate.js";
import { isCourtPleading } from "../src/pleading-standard.js";
import { routerRulesOnly, withOneClosingDisclaimer } from "../src/session-executor.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const base = { kind: "statute" as const, status: "VERIFIED" as const, sourceTier: "R1" as const, fetchedAt: "2026-12-31T10:00:00Z", toolCallId: "t", verificationMethod: "file_read" as const, evidence: "Artykuł" };
const ledgerOf = (...records: Array<[string, string]>) => {
  const ledger = new VerificationLedger();
  for (const [claim, sourceUrl] of records) ledger.add({ ...base, claim, sourceUrl } as never);
  return ledger;
};
const RODO = "https://publications.europa.eu/resource/celex/32016R0679";
const UFR = "https://api.sejm.gov.pl/eli/acts/DU/2023/326/text.pdf";
const recordOf = (text: string, ledger: VerificationLedger, claim = "art. 9") =>
  new FinalizationGate().evaluate(text, ledger).findings.find((finding) => finding.reference.claim.startsWith(claim))?.record?.sourceUrl;

describe("an abbreviation after an article decides whose article it is", () => {
  it("art. 9 of an unknown abbreviation takes no ✅ of another act's art. 9", () => {
    for (const read of ["art. 9", "art. 9 RODO"]) expect(recordOf("Granicą jest wartość mienia (art. 9 UFR).", ledgerOf([read, RODO])), read).toBeUndefined();
    expect(recordOf("Granicą jest wartość mienia (art. 9 u.f.r.).", ledgerOf(["art. 9", RODO]))).toBeUndefined();
  });
  it("the answer's own list of abbreviations names the act", () => {
    const text = "Skróty: UFR – ustawa o fundacji rodzinnej (Dz.U. 2023 poz. 326), PrUp – Prawo upadłościowe.\n\nGranicą jest wartość mienia (art. 9 UFR).";
    expect(recordOf(text, ledgerOf(["art. 9", RODO], ["art. 9 ustawy o fundacji rodzinnej", UFR]))).toBe(UFR);
  });
  it("an abbreviation made of the title's words keeps its record", () => {
    const uth = "https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.pdf";
    expect(recordOf("Odsetki: art. 7 UTH.", ledgerOf(["art. 7 ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych", uth]), "art. 7")).toBe(uth);
    expect(recordOf("Dane o zdrowiu: art. 9 RODO.", ledgerOf(["art. 9 RODO", RODO]))).toBe(RODO);
  });
});

describe("a provision of an act written by its abbreviation", () => {
  const PPSA = "https://api.sejm.gov.pl/eli/acts/DU/2026/143/text.pdf";
  const read = (claim: string, sourceUrl: string, evidence: string, status = "VERIFIED") => {
    const ledger = new VerificationLedger();
    ledger.add({ ...base, claim, sourceUrl, evidence, status } as never);
    return ledger;
  };
  const deadline = "Art. 53. § 1. Skargę wnosi się w terminie trzydziestu dni. § 2. Jeżeli ustawa nie przewiduje.";
  const appeal = "Art. 145. § 1. Sąd uwzględniając skargę: 1) uchyla decyzję; 2) stwierdza nieważność. § 2. W sprawach.";
  const health = "Artykuł 9 Przetwarzanie szczególnych kategorii 1. Zabrania się przetwarzania. 2. Ust. 1 nie ma zastosowania: a) zgoda";
  it("the article read covers its units, however the act is named", () => {
    for (const claim of ["art. 53 PPSA", "art. 53 p.p.s.a.", "art. 53 Prawa o postępowaniu przed sądami administracyjnymi"])
      for (const act of ["PPSA", "p.p.s.a."]) expect(recordOf(`Termin biegnie od doręczenia (art. 53 § 1 ${act}).`, read(claim, PPSA, deadline), "art. 53"), `${claim} / ${act}`).toBe(PPSA);
    expect(recordOf("Uchylenie: art. 145 § 1 pkt 1 PPSA.", read("art. 145 PPSA", PPSA, appeal), "art. 145")).toBe(PPSA);
    expect(recordOf("Uchylenie: art. 145 § 1 pkt 1 PPSA.", read("art. 145 § 1 PPSA", PPSA, appeal), "art. 145")).toBe(PPSA);
    for (const claim of ["art. 9 RODO", "art. 9 rozporządzenia 2016/679"]) expect(recordOf("Dane o zdrowiu (art. 9 ust. 2 lit. a RODO).", read(claim, RODO, health)), claim).toBe(RODO);
  });
  it("a unit the text does not have, another act, another article or a failed reading covers nothing", () => {
    expect(recordOf("Termin (art. 53 § 7 PPSA).", read("art. 53 PPSA", PPSA, deadline), "art. 53")).toBeUndefined();
    expect(recordOf("Termin (art. 53 § 1 OP).", read("art. 53 PPSA", PPSA, deadline), "art. 53")).toBeUndefined();
    expect(recordOf("Termin (art. 53 § 1 USG).", read("art. 53 PPSA", PPSA, deadline), "art. 53")).toBeUndefined();
    expect(recordOf("Termin (art. 53a § 1 PPSA).", read("art. 53 PPSA", PPSA, deadline), "art. 53")).toBeUndefined();
    const failed = new FinalizationGate().evaluate("Termin (art. 53 § 1 PPSA).", read("art. 53 PPSA", PPSA, deadline, "UNVERIFIED"));
    expect(failed.findings.some((finding) => finding.reference.claim.startsWith("art. 53") && finding.record?.status === "VERIFIED")).toBe(false);
  });
});

describe("a quotation with no case file", () => {
  const flagged = (text: string) => processDocumentCitationMarkers(text, []).text.includes(QUOTE_UNSOURCED_MARKER);
  it("the answer's own terms and the statute's words are not missing quotes", () => {
    expect(flagged("Umowa obejmuje tylko pola „wyraźnie w niej wymienione”: art. 41 ust. 2 PrAut.")).toBe(false);
    expect(flagged("Wniosek jest za szeroki. Zakaz „wszelkich wypowiedzi o deweloperze” byłby nieproporcjonalny.")).toBe(false);
    expect(flagged("Wniosek należy oprzeć na nieprawdziwości informacji („takiej rozmowy i obietnicy nie było”).")).toBe(false);
  });
  it("words said to stand in a document are still checked", () => {
    expect(flagged("W umowie zapisano „wynagrodzenie płatne po odbiorze całości prac”.")).toBe(true);
    expect(flagged("Pozwana w piśmie twierdzi, że „powód nigdy nie pracował po godzinach”.")).toBe(true);
  });
});

describe("what is asked for", () => {
  const facts = "Spółka przygotowuje projekt wydobycia rudy i czeka na zgodę ministra. ".repeat(16);
  it("a long case that only mentions a project and a complaint is no order for a pleading", () => {
    expect(isCourtPleading(`${facts}\nSpołeczność złożyła skargę do sądu administracyjnego.\nCzy odmowa była zgodna z prawem?`)).toBe(false);
    expect(isCourtPleading(`${facts}\nPrzygotuj skargę do sądu administracyjnego.`)).toBe(true);
    expect(isCourtPleading(`${facts}\nCzęść rady poparła projekt, część sprzeciwiła się każdemu wydobyciu.\nPrzygotuj memorandum.`)).toBe(false);
    expect(isCourtPleading(`${facts}\nProszę o projekt skargi na tę odmowę.`)).toBe(true);
    expect(isCourtPleading("Napisz proszę. Chodzi o pozew o zapłatę.")).toBe(true);
  });
});

describe("one closing disclaimer", () => {
  const full = `⚖️ Zastrzeżenie: Niniejsza analiza ma charakter informacyjny. ${"Nie stanowi porady prawnej w rozumieniu ustawy. ".repeat(5)}`;
  it("the model's plain sentence before the full text goes", () => {
    for (const own of ["Informacja ma charakter ogólny i nie zastępuje oceny konkretnego dokumentu przez adwokata lub radcę prawnego.", "*Niniejsza analiza nie stanowi porady prawnej.*"]) {
      expect(withOneClosingDisclaimer(`Treść.\n\n${own}\n\n${full}`)).not.toContain(own);
    }
    expect(withOneClosingDisclaimer(`Treść.\n\nZastrzeżenie: opracowanie analityczne. Nie stanowi porady prawnej.\n\n⚠️ Kontrola aplikacji: sygn. X.\n\n${full}`)).not.toContain("opracowanie analityczne");
    const out = withOneClosingDisclaimer(`Treść.\n\nOdpowiedź ma charakter informacyjny i nie zastępuje oceny przez adwokata.\n\n${full}`);
    expect(out).not.toContain("nie zastępuje oceny");
    expect(out).toContain("Treść.");
    expect(out).toContain("Niniejsza analiza");
  });
  it("a sentence of the answer's content stays", () => {
    const text = `Pismo organu ma charakter informacyjny i nie jest decyzją.\n\n${full}`;
    expect(withOneClosingDisclaimer(text)).toBe(text);
  });
});

it("the rule on a choice between two means reaches the model in every step", () => {
  const router = fs.readFileSync(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana/prawny-router-v3/SKILL.md"), "utf8");
  expect(routerRulesOnly(router)).toContain("WYBÓR „A CZY B”");
});
