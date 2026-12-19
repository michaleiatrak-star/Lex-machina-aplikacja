import path from "node:path";
import { describe, expect, it } from "vitest";
import { TurnRouter } from "../src/routing-benchmark.js";

// Named and other contracts (KC, UIT, UGN), 2026-12-19: 45 questions, 30 by contract name and 15 colloquial;
// the first domain must be one of the expected ones. Before the DR-02/DR-10 contract phrases: 34/45.
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const CASES: Array<[string, string]> = [
  ["Umowa kontraktacji buraków cukrowych – cukrownia nie odebrała plonów", "dr-02|dr-10"],
  ["Przejęcie długu przez nowego wspólnika – czy potrzebna zgoda wierzyciela?", "dr-02"],
  ["Umowa pośrednictwa w sprzedaży mieszkania – biuro żąda prowizji mimo że sam znalazłem kupca", "dr-02|dr-09"],
  ["Umowa o udział w imprezie turystycznej – biuro podróży odwołało wycieczkę", "dr-02|dr-10"],
  ["Umowa sponsoringu klubu sportowego – sponsor nie zapłacił raty", "dr-02"],
  ["Cesja wierzytelności z faktury – czy dłużnik musi wyrazić zgodę?", "dr-02"],
  ["Umowa spółki cywilnej – wystąpienie wspólnika i rozliczenie", "dr-02"],
  ["Umowa przekazu – przekazany odmówił zapłaty", "dr-02"],
  ["Umowa dożywocia a opieka nad rodzicami", "dr-02"],
  ["Umowa użyczenia mieszkania synowi – jak go wyprowadzić?", "dr-02"],
  ["Umowa komisu samochodu – komisant sprzedał taniej niż ustalono", "dr-02"],
  ["Umowa przechowania – przechowawca zgubił rzeczy", "dr-02"],
  ["Umowa dostawy – dostawca opóźnia partie towaru", "dr-02"],
  ["Umowa o roboty budowlane – inwestor nie płaci wykonawcy", "dr-02|dr-09"],
  ["Umowa o dzieło – zamawiający odstąpił w trakcie", "dr-02"],
  ["Umowa leasingu – leasingodawca wypowiedział i żąda całości rat", "dr-02"],
  ["Umowa franczyzy – kara umowna za konkurencję po zakończeniu", "dr-02"],
  ["Umowa licencyjna na oprogramowanie – czy mogę ją wypowiedzieć?", "dr-02|dr-11"],
  ["Umowa o zakazie konkurencji po ustaniu zatrudnienia – brak odszkodowania", "dr-04"],
  ["Umowa przedwstępna sprzedaży działki – sprzedający się wycofał", "dr-02"],
  ["Umowa deweloperska – opóźnienie odbioru mieszkania", "dr-02"],
  ["Umowa przewozu – przewoźnik uszkodził towar", "dr-02|dr-09"],
  ["Umowa spedycji – odpowiedzialność spedytora za wybór przewoźnika", "dr-02|dr-09"],
  ["Umowa rachunku bankowego – bank zablokował konto", "dr-02|dr-06"],
  ["Umowa darowizny mieszkania – czy mogę odwołać za rażącą niewdzięczność?", "dr-02"],
  ["Umowa poręczenia kredytu – czy poręczyciel odpowiada za odsetki?", "dr-02"],
  ["Umowa ugody z dłużnikiem – czy przerywa przedawnienie?", "dr-02"],
  ["Umowa dzierżawy gruntu rolnego – wypowiedzenie przez wydzierżawiającego", "dr-02|dr-10"],
  ["Umowa agencyjna – świadczenie wyrównawcze dla agenta", "dr-02"],
  ["Umowa zlecenia – zleceniobiorca nie dokończył pracy", "dr-02|dr-04"],
  ["Wziąłem auto w leasing, firma leasingowa zabrała samochód i chce odszkodowania", "dr-02"],
  ["Biuro nieruchomości chce 3% prowizji, choć umowę wypowiedziałem tydzień przed aktem", "dr-02"],
  ["Wycieczka do Egiptu nie odpowiadała ofercie – jakie obniżenie ceny?", "dr-02|dr-10"],
  ["Nowy wspólnik przejmuje długi spółki cywilnej wobec banku", "dr-02"],
  ["Rolnik podpisał z mleczarnią kontrakt na dostawy mleka, mleczarnia obniżyła cenę", "dr-02|dr-10"],
  ["Sprzedałem fakturę firmie windykacyjnej, dłużnik twierdzi że nie był zawiadomiony", "dr-02"],
  ["Wydzierżawiłem sad sąsiadowi, nie płaci czynszu od roku", "dr-02"],
  ["Programista przekazał kod bez przeniesienia praw autorskich", "dr-11|dr-02"],
  ["Klub sportowy nie wywiązał się z ekspozycji logo sponsora", "dr-02|dr-10"],
  ["Zamówiłem wykonanie mebli na wymiar, stolarz spóźnia się dwa miesiące", "dr-02"],
  ["Przewoźnik zgubił paletę z towarem, list przewozowy CMR", "dr-02|dr-09|dr-14"],
  ["Rodzice przepisali mi dom w zamian za opiekę, teraz chcą go z powrotem", "dr-02"],
  ["Komisant oddał mi niesprzedany rower uszkodzony", "dr-02"],
  ["Hurtownia nie dostarcza zamówionych partii cementu", "dr-02"],
  ["Agent ubezpieczeniowy po rozwiązaniu współpracy żąda świadczenia wyrównawczego", "dr-02"]
];

describe("contract matters", () => {
  const router = new TurnRouter(CORPUS);
  it.each(CASES)("%s", (query, expected) => {
    const first = (router.route(query).domains[0] ?? "").slice(0, 5);
    expect(first).toMatch(new RegExp(`^(${expected})$`));
  });
});
