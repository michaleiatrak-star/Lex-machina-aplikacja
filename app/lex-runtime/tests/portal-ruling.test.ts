import { describe, expect, it } from "vitest";
import { caseContentFindings } from "../src/case-content-grounding.js";
import { portalRuling } from "../src/court-of-signature.js";

const text = `Sygn. akt:I C 772/23\nWYROK\nDnia 20 stycznia 2025 roku\nSąd Okręgowy w Gliwicach I Wydział Cywilny\n${"po rozpoznaniu sprawy o zapłatę zachowku. ".repeat(10)}`;
const reply = (result: Record<string, unknown>, status = "FOUND") =>
  JSON.stringify({ status, result: { sygnatura: "I C 772/23", data: "2025-01-20", data_uzasadnienia: "2025-03-12", sad: "Sąd Okręgowy w Gliwicach", url_orzeczenia: "https://orzeczenia.ms.gov.pl/content/$N/151515000000503_I_C_000772_2023_Uz_2025-03-12_001", tresc: text, tresc_offset: 0, ...result } });

describe("a common court's ruling read from the official portal", () => {
  it("is confirmed by its text, with the day of the ruling", () => {
    expect(portalRuling(reply({}))).toMatchObject({ signature: "I C 772/23", date: "2025-01-20", court: "Sąd Okręgowy w Gliwicach" });
  });

  it("is not confirmed by another ruling's text, another site, a failure or a stub", () => {
    for (const content of [reply({ sygnatura: "I C 773/23" }), reply({ url_orzeczenia: "https://www.saos.org.pl/judgments/1" }), reply({ url_orzeczenia: "https://orzeczenia.ms.gov.pl.example.com/x" }), reply({}, "NOT_FOUND"), reply({ tresc: "Sygn. akt I C 772/23" }), "x"])
      expect(portalRuling(content)).toBeNull();
  });

  it("another ruling's quotation in the same paragraph and the user's family are not its content", () => {
    const quote = "Gdyby zdanie drugie odnosiło się wyłącznie do terminów wskazanych w zdaniu pierwszym zastrzeżenie takie byłoby zbędne.";
    const answer = `Łagodniej SN w sprawie o sygn. II CSK 178/10.\n„${quote}” – sygn. III CZP 7/25\nDo zachowku regułę zastosował SO w Gliwicach, I C 772/23.\n\nTermin wobec siostry jako spadkobierczyni kończy się 31.12.2028.`;
    const resolution = JSON.stringify({ sygnatura: "III CZP 7/25", tresc: `Sygn. akt III CZP 7/25 UCHWAŁA. ${quote}` });
    const topic = "cały spadek dostała moja siostra, do kiedy mogę żądać zachowku";
    expect(caseContentFindings(answer, [reply({}), resolution], topic)).toEqual([]);
    // Words no ruling has are still reported.
    expect(caseContentFindings(answer, [reply({})], topic)[0]?.missing[0]).toContain("cytat");
  });
});
