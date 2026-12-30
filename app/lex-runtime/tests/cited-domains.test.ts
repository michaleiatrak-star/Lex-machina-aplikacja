import path from "node:path";
import { describe, expect, it } from "vitest";
import { letterHeadingDomains, orderTurnDomains, threadDomain } from "../src/cited-domains.js";
import { parseFlashRouting, rankDomains, signalModule, suggestDomainModules, withoutAuthors } from "../src/domain-module-map.js";
import { documentHeadings } from "../src/session-executor.js";
import { LexSkillRegistry } from "../src/registry.js";
import { amendsDocument } from "../src/document-edit.js";
import { earlierUserTurns, threadUserText } from "../src/skill-selection.js";
import { requestIntent, requestOf } from "../src/request-intent.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const rows = parseFlashRouting(registry.get("prawo-polskie-v2")!.body);
const DR12 = { skill: "dr-12-sadownictwo-prokuratura-zawody-prawnicze", matched: ["rzecznik dyscyplinarny"], modules: [], strong: true };

describe("dziedzina przepisu powołanego w pytaniu", () => {
  it("art. 415 KC w sprawie z postanowieniem dyscyplinarnym w aktach: najpierw prawo cywilne", () => {
    const question = "Jakie jest aktualne brzmienie art. 415 KC i jakie są przesłanki odpowiedzialności deliktowej z tego przepisu?";
    const ordered = orderTurnDomains(registry, question, [DR12], rankDomains(registry, rows, question));
    expect(ordered[0]).toMatchObject({ skill: "dr-02-prawo-cywilne-rodzinne-gospodarcze", strong: true });
    expect(ordered.map((domain) => domain.skill)).toContain(DR12.skill);
  });

  it("samo słowo z mapy aktów nie staje obok nagłówka akt, a pytanie bez przepisu zostawia nagłówek pierwszy", () => {
    const question = "Co mam przygotować na rozprawę?";
    const ordered = orderTurnDomains(registry, question, [DR12], [{ skill: "dr-05-prawo-administracyjne-sadowoadministracyjne", matched: ["mapa aktów: rozprawa"], modules: [], strong: false }]);
    expect(ordered.map((domain) => domain.skill)).toEqual([DR12.skill]);
  });

  it("przepis kodeksu pracy powołany w pytaniu wskazuje prawo pracy", () => {
    const question = "Czy zwolnienie z art. 52 § 1 pkt 1 k.p. było zgodne z prawem?";
    expect(orderTurnDomains(registry, question, [], rankDomains(registry, rows, question))[0]?.skill).toBe("dr-04-prawo-pracy-zus-swiadczenia");
  });

  it("dziedzina przepisu dostaje moduł tego przepisu, nie moduł dobrany po innych słowach pytania", () => {
    const question = "Czy pozwana odpowiada wobec powoda na podstawie art. 415 KC? Odpowiedz krótko, z podstawą.";
    const ordered = orderTurnDomains(registry, question, [DR12], rankDomains(registry, rows, question));
    expect(ordered[0]!.modules.map((module) => path.basename(module.resource))).toEqual(["mod-KC-current-state-COV.md"]);
  });
});

describe("słowa funkcyjne i strony postępowania nie wskazują aktu (test na żywo 2026-12-17)", () => {
  it("„wobec” i „powoda” nie dobierają reklamy wobec nieletnich ani lekarza sądowego", () => {
    const question = "Czy pozwana odpowiada wobec powoda na podstawie art. 415 KC?";
    expect(suggestDomainModules(registry, "dr-02-prawo-cywilne-rodzinne-gospodarcze", question)).toEqual([]);
    expect(suggestDomainModules(registry, "dr-12-sadownictwo-prokuratura-zawody-prawnicze", question)).toEqual([]);
  });

  it("sprawa, której akt dotyczy, nadal go wskazuje", () => {
    const reklama = suggestDomainModules(registry, "dr-02-prawo-cywilne-rodzinne-gospodarcze", "Reklama skierowana do dzieci w mediach społecznościowych");
    expect(reklama.map((module) => path.basename(module.resource))).toContain("mod-reklama-wobec-nieletnich.md");
    const lekarz = suggestDomainModules(registry, "dr-12-sadownictwo-prokuratura-zawody-prawnicze", "Lekarz sądowy wystawił zaświadczenie o niestawiennictwie z powodu choroby");
    expect(lekarz[0]?.resource).toMatch(/mod-ustawa-lekarz-sadowy\.md$/u);
  });
});

describe("moduł dziedziny wtórnej według sygnału dziedziny (test na żywo 2026-12-17)", () => {
  it("dziedzinę wskazał „adwokat”: moduł adwokatury, nie regulatorów trafionych słowami „kar”, „interes”", () => {
    const domain = {
      matched: ["adwokat", "sędzia", "kancelaria adwokacka"],
      modules: [
        { resource: "dr-12/modules/mod-ustawa-regulatorzy-UOKiK-URE-UKE-KNF.md", why: "", score: 2, matched: ["kar", "interes"] },
        { resource: "dr-12/modules/mod-ustawa-adwokatura.md", why: "", score: 1, matched: ["adwokat", "wpis"] }
      ]
    };
    expect(signalModule(domain)?.resource).toMatch(/adwokatura/u);
  });

  it("bez trafienia sygnału zostaje pierwszy moduł", () => {
    const modules = [{ resource: "a.md", why: "", score: 1, matched: ["x"] }];
    expect(signalModule({ matched: ["model zapasowy routingu"], modules })?.resource).toBe("a.md");
  });
});

describe("routing: autor pisma i fałszywi przyjaciele (test na żywo 2026-12-17)", () => {
  it("nagłówek kancelarii i podpis sędziego nie wskazują DR-12 w sprawie pracowniczej", () => {
    const heading = documentHeadings([{ chunks: [{ text: "KANCELARIA ADWOKACKA ADWOKAT JAN NOWAK\nSąd Okręgowy w Katowicach X Wydział Pracy\nPozew o przywrócenie do pracy\nSędzia Anna Kowalska" }] }]);
    expect(rankDomains(registry, rows, heading).filter((domain) => domain.strong).map((domain) => domain.skill.slice(0, 5))).toEqual(["dr-04"]);
  });

  it("sprawa dotycząca adwokata nadal wskazuje DR-12", () => {
    expect(rankDomains(registry, rows, "Adwokat nie wniósł apelacji w terminie — czy mogę złożyć skargę dyscyplinarną?")[0]?.skill).toMatch(/^dr-12/u);
    expect(withoutAuthors("przewinienie dyscyplinarne adwokata")).toContain("adwokata");
  });

  it("„zachowanie” nie jest ani „Zachemem”, ani „zachowkiem”", () => {
    const ranked = rankDomains(registry, rows, "Czy zachowanie pełnomocnika pozwanej może stanowić przewinienie dyscyplinarne adwokata?");
    expect(ranked.map((domain) => domain.skill.slice(0, 5))).not.toContain("dr-09");
    expect(ranked.flatMap((domain) => domain.matched)).not.toContain("zachowek");
    expect(rankDomains(registry, rows, "Zanieczyszczenie gleby po zakładach Zachem w Bydgoszczy")[0]?.skill).toMatch(/^dr-09/u);
    expect(rankDomains(registry, rows, "Czy wnuk ma prawo do zachowku po babci?")[0]?.skill).toMatch(/^dr-02/u);
  });
});

describe("kolejność dziedzin: pytanie przed nagłówkami akt (test na żywo 2026-12-17)", () => {
  it("pytanie o zwolnienie z pracy: DR-04 przed dziedziną nagłówków akt", () => {
    const question = "Czy rozwiązanie z powodem umowy o pracę bez wypowiedzenia było w tej sprawie zgodne z prawem?";
    const heading = [{ skill: "dr-02-prawo-cywilne-rodzinne-gospodarcze", matched: ["pozew o zapłatę"], modules: [], strong: true }];
    expect(orderTurnDomains(registry, question, heading, rankDomains(registry, rows, question)).map((domain) => domain.skill.slice(0, 5))).toEqual(["dr-04", "dr-02"]);
  });
});

describe("kolejność dziedzin pytania zostaje (test na żywo 2026-12-18)", () => {
  it("odmowa pozwolenia na budowę z powodu planu miejscowego: DR-09 przed DR-08", () => {
    const question = "Starosta odmówił mi pozwolenia na budowę domu jednorodzinnego z powodu niezgodności z planem miejscowym. Jak się odwołać?";
    expect(orderTurnDomains(registry, question, [], rankDomains(registry, rows, question))[0]?.skill).toMatch(/^dr-09/u);
  });

  it("does not read a contractor's fee and a deduction from it as labour law", () => {
    const claim = "Pozew o zapłatę wynagrodzenia z umowy o dzieło. Zamawiający dokonał potrącenia z wynagrodzenia wykonawcy kary umownej za opóźnienie.";
    expect(rankDomains(registry, rows, claim).filter((domain) => domain.strong).map((domain) => domain.skill.slice(0, 5))).not.toContain("dr-04");
    const wage = "Pracodawca dokonał potrącenia z wynagrodzenia bez zgody pracownika.";
    expect(rankDomains(registry, rows, wage)[0]?.skill.slice(0, 5)).toBe("dr-04");
  });
});

describe("pismo proste: dziedzina z okoliczności w dokumentach nie dokłada modułów (na żywo 2026-12-27)", () => {
  const domain = (skill: string) => ({ skill, matched: ["słowo"], modules: [], strong: true });

  it("szpital i siostra za granicą nie dołączają prawa medycznego ani międzynarodowego do wniosku o przywrócenie terminu", () => {
    expect(letterHeadingDomains([domain("dr-02-a"), domain("dr-14-b"), domain("dr-10-c")]).map((item) => item.skill)).toEqual(["dr-02-a"]);
    expect(letterHeadingDomains([domain("dr-02-a"), domain("dr-03-b")]).map((item) => item.skill)).toEqual(["dr-02-a", "dr-03-b"]);
    expect(letterHeadingDomains([])).toEqual([]);
  });

  it("polecenia pism prostych rozpoznaje się po samych słowach, a pozew nie", () => {
    const skill = (query: string) => requestIntent(requestOf(query), (name) => registry.skills.has(name))?.primary;
    expect(skill("Napisz dla Romana Wiąza wniosek o przywrócenie terminu do złożenia wniosku o uzasadnienie wyroku i przygotuj gotowy plik Word. Podaj też, do kiedy trzeba je złożyć i ile to kosztuje.")).toBe("pisma-proste-v2");
    expect(skill("Napisz skargę na czynność komornika w imieniu Eweliny Jarząb i przygotuj gotowy plik Word.")).toBe("pisma-proste-v2");
    expect(skill("Napisz pozew o zapłatę. Nie zadawaj pytań.")).not.toBe("pisma-proste-v2");
  });
});

describe("dziedzina rozmowy", () => {
  const read = {
    cited: (text: string) => (/art\. 415/u.test(text) ? "dr-02-prawo-cywilne-rodzinne-gospodarcze" : undefined),
    matter: (text: string, strongOnly: boolean) => rankDomains(registry, rows, text).filter((domain) => domain.strong || !strongOnly)[0]?.skill
  };
  const COMPLAINT = "Przygotuj reklamację laptopa z żądaniem naprawy. Kupujący: Jan Przykładowy, ul. Lipowa 5, 20-001 Lublin. Zakup przez internet 3 listopada 2026 r., cena 4 200 zł, odbiór 5 listopada 2026 r., do użytku prywatnego. Ekran gaśnie od 26 listopada 2026 r.";
  const DATA = "Uzupełnij dane: numer zamówienia 778/2026, e-mail jan@example.com.";

  it("uzupełnienie danych nie zmienia dziedziny pisma", () => {
    expect(threadDomain([COMPLAINT], read)).toMatch(/^dr-02/u);
    expect(threadDomain([DATA, COMPLAINT], read)).toMatch(/^dr-02/u);
    expect(threadDomain(["Zmień żądanie na wymianę na nowy egzemplarz.", DATA, COMPLAINT], read)).toMatch(/^dr-02/u);
  });

  it("uzupełnienie i korekta zachowują dziedzinę nawet przy wyraźnej nazwie innej", () => {
    for (const change of [
      "Uzupełnij dane: umowa o pracę z 3 marca 2026 r., pracodawca ABC sp. z o.o.",
      "Uzupełnij braki: numer zamówienia publicznego 12/2026 i faktura VAT 7/2026.",
      "Popraw pismo: dodaj, że odwołuję się od decyzji ZUS.",
      "Zmień w piśmie podstawę na art. 415 KC."
    ]) {
      expect(threadDomain([change, "Pracodawca wręczył mi wypowiedzenie umowy o pracę."], read), change).toMatch(/^dr-04/u);
      expect(threadDomain([change, COMPLAINT], read), change).toMatch(/^dr-02/u);
    }
  });

  it("wiadomość wprost o innej dziedzinie albo z przepisem ją zmienia", () => {
    expect(threadDomain(["Pracodawca wręczył mi wypowiedzenie umowy o pracę, czy mogę odwołać się do sądu pracy?", COMPLAINT], read)).toMatch(/^dr-04/u);
    expect(threadDomain(["A co z art. 415 KC?", "Pracodawca wręczył mi wypowiedzenie umowy o pracę."], read)).toMatch(/^dr-02/u);
  });

  it("rzeczownik od czasownika zmiany nie jest poleceniem korekty", () => {
    for (const request of [COMPLAINT, "Przygotuj wezwanie o usunięcie wady lokalu.", "Napisz pozew o naprawienie szkody.", "Przygotuj wniosek o zmianę imienia."]) expect(amendsDocument(request), request).toBe(false);
    for (const change of ["Napraw pismo.", "Popraw pozew.", "Zmień żądanie na wymianę.", "Zmieńcie termin w piśmie.", "Usuń akapit o odsetkach.", "Dodaj do umowy karę umowną.", "Uzupełnij braki.", DATA, "Wprowadź poprawki do pisma."]) expect(amendsDocument(change), change).toBe(true);
  });

  it("nagłówek wyboru skilli nie jest treścią rozmowy", () => {
    const thread = `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nUżytkownik: ${COMPLAINT}\n\nAsystent: Gotowe.\n\nUżytkownik: ${DATA}`;
    expect(earlierUserTurns(thread)).toEqual([COMPLAINT]);
    expect(threadUserText(thread)).toBe(`${COMPLAINT}\n${DATA}`);
  });
});
