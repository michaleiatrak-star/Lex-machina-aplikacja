import path from "node:path";
import { describe, expect, it } from "vitest";
import { TurnRouter } from "../src/routing-benchmark.js";

// Accounting matters (u.o.r., sprawozdania, KSeF, JPK, biura rachunkowe), 2026-12-19: 50 questions,
// the first domain must be one of the expected ones. Before the DR-06 accounting phrases: 42/50.
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const CASES: Array<[string, string]> = [
  ["Spółka z o.o. nie złożyła sprawozdania finansowego do KRS za 2025 rok, jakie konsekwencje?", "dr-06"],
  ["Kto zatwierdza sprawozdanie finansowe w spółce z o.o. i w jakim terminie?", "dr-02|dr-06"],
  ["Czy mała spółka musi badać sprawozdanie finansowe przez biegłego rewidenta?", "dr-06"],
  ["Jaki jest próg przejścia z KPiR na pełną księgowość w 2026?", "dr-06"],
  ["Biuro rachunkowe popełniło błąd w deklaracji VAT, czy odpowiada za odsetki?", "dr-02|dr-06"],
  ["Wypowiedzenie umowy z biurem rachunkowym a zwrot dokumentów księgowych", "dr-02|dr-06"],
  ["Jak długo przechowywać dokumenty księgowe po likwidacji spółki?", "dr-06"],
  ["Kierownik jednostki odpowiada za rachunkowość, a zarząd zlecił ją biuru – kto odpowiada karnie za nieprowadzenie ksiąg?", "dr-03|dr-06"],
  ["Nierzetelne prowadzenie ksiąg rachunkowych art. 61 KKS – grozi mi kara?", "dr-03"],
  ["Jak zaksięgować fakturę korygującą w KSeF?", "dr-06"],
  ["Od kiedy obowiązkowy KSeF dla małych firm i jakie kary za brak faktury w KSeF?", "dr-06"],
  ["Termin wysyłki JPK_KR_PD dla spółki z rokiem obrotowym równym kalendarzowemu", "dr-06"],
  ["Amortyzacja samochodu osobowego w działalności – limit 150 tys. zł", "dr-06"],
  ["Inwentaryzacja środków trwałych – jak często trzeba ją przeprowadzać?", "dr-06"],
  ["Sprawozdanie finansowe fundacji – uproszczone czy pełne?", "dr-06"],
  ["Sprawozdanie zrównoważonego rozwoju CSRD – kogo obowiązuje od 2026?", "dr-06|dr-15"],
  ["Odpowiedzialność członka zarządu za niezłożenie sprawozdania finansowego – grzywna z art. 79 ustawy o rachunkowości", "dr-03|dr-06"],
  ["Rachunkowość budżetowa gminy – plan kont i sprawozdania", "dr-06|dr-08"],
  ["Czy ryczałtowiec musi prowadzić ewidencję przychodów w formie elektronicznej od 2026?", "dr-06"],
  ["Kontrola podatkowa zakwestionowała koszty – jak bronić się dowodami z ksiąg?", "dr-06"],
  ["Wycena należności w walucie obcej na dzień bilansowy", "dr-06"],
  ["Podpisanie sprawozdania finansowego przez członka zarządu, który odmawia podpisu", "dr-06|dr-02"],
  ["Biegły rewident wydał opinię z zastrzeżeniem – co dalej ze zgromadzeniem wspólników?", "dr-06|dr-02"],
  ["Konsolidacja sprawozdań grupy kapitałowej – zwolnienie z obowiązku", "dr-06"],
  ["Księgowa ukryła zadłużenie wobec ZUS, chcę ją pozwać o odszkodowanie", "dr-02|dr-04"],
  ["Obowiązkowe ubezpieczenie OC biura rachunkowego – jaka minimalna suma?", "dr-06"],
  ["Wezwanie z urzędu skarbowego do przedłożenia ksiąg rachunkowych w czynnościach sprawdzających", "dr-06"],
  ["Różnice kursowe w księgach a przychód podatkowy w CIT", "dr-06"],
  ["Pełna księgowość w spółce komandytowej – czy obowiązkowa?", "dr-06"],
  ["Jak poprawić błąd w zamkniętych księgach z lat ubiegłych?", "dr-06"],
  ["Zarząd chce zmienić sprawozdanie po wykryciu oszustwa magazyniera, a zgromadzenie jeszcze nie zatwierdziło", "dr-06"],
  ["Czy spółka jawna dwóch osób fizycznych z przychodem 3 mln euro musi przejść na księgi rachunkowe?", "dr-06"],
  ["Odpis aktualizujący należności od dłużnika w upadłości", "dr-06"],
  ["Czy wspólnicy mogą podzielić zysk, jeśli biegły odmówił wydania opinii?", "dr-06|dr-02"],
  ["Rezerwa na odprawy emerytalne w bilansie małej spółki", "dr-06"],
  ["Kiedy złożyć zeznanie CIT-8 i e-sprawozdanie do Szefa KAS?", "dr-06"],
  ["Leasing operacyjny a bilansowy – jak ująć samochód w księgach spółki?", "dr-06"],
  ["Mikro spółka nie sporządza informacji dodatkowej – czy to dopuszczalne?", "dr-06"],
  ["Kto w zarządzie musi podpisać e-sprawozdanie finansowe?", "dr-06"],
  ["Fundacja prowadząca działalność gospodarczą – zasady ewidencji przychodów i kosztów", "dr-06|dr-02"],
  ["Księgowa nie wysłała JPK_V7 w terminie, urząd nałożył karę", "dr-06|dr-03"],
  ["Polityka rachunkowości – czy musi być na piśmie i kto ją zatwierdza?", "dr-06"],
  ["Spółka w likwidacji – bilans otwarcia likwidacji", "dr-06|dr-02"],
  ["Rozliczenie dotacji unijnej w księgach – przychody przyszłych okresów", "dr-06|dr-07"],
  ["Biuro rachunkowe żąda zapłaty za usługi, a zgubiło nasze faktury", "dr-02|dr-06"],
  ["Wspólnik żąda wglądu do ksiąg spółki z o.o. – art. 212 KSH", "dr-02"],
  ["Pracownik działu księgowości przywłaszczył pieniądze z kasy firmy", "dr-03"],
  ["Czy prowadzenie ksiąg rachunkowych w chmurze poza UE jest dozwolone?", "dr-06|dr-11"],
  ["Korekta kosztów z lat ubiegłych po otrzymaniu faktury korygującej", "dr-06"],
  ["Ile kosztuje złożenie sprawozdania finansowego do KRS i czy jest opłata?", "dr-06|dr-02"]
];

describe("accounting matters", () => {
  const router = new TurnRouter(CORPUS);
  it.each(CASES)("%s", (query, expected) => {
    const first = (router.route(query).domains[0] ?? "").slice(0, 5);
    expect(first).toMatch(new RegExp(`^(${expected})$`));
  });
});
