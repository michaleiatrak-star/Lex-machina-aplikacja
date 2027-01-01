import { describe, expect, it } from "vitest";
import { DOCUMENT_FORMALITIES_RULE, documentFormalities, documentFormalitiesWarning, givenDocumentsFormalities } from "../src/document-formalities.js";
import { documentCompletenessWarnings } from "../src/document-completeness.js";
import { validateLegalDocumentAst } from "../src/legal-document-ast.js";
import { letterFormalities } from "../src/letter-formalities.js";

const missing = (text: string) => documentFormalities(text)?.missing.map((item) => item.datum) ?? null;
const FILL = "Strony ustaliły to postanowienie po negocjacjach i zgodnie potwierdzają jego treść oraz skutki dla obu stron umowy. ".repeat(4);
const PARTIES = "zawarta w Zmyślowie dnia 2 grudnia 2026 r. pomiędzy:\nJanem Próbnym, zamieszkałym w Zmyślowie, ul. Leśna 4, zwanym dalej „Stroną A”,\na\nZmyślona sp. z o.o. z siedzibą w Zmyślowie, KRS 0000000000, reprezentowaną przez prezesa zarządu, zwaną dalej „Stroną B”.";
const SIGN = "…………………………          …………………………\nStrona A                         Strona B";
const contract = (title: string, paragraphs: string[], o: { parties?: string; sign?: string } = {}) =>
  [`# ${title}`, o.parties ?? PARTIES, ...paragraphs.map((text, index) => `§ ${index + 1}\n${text}`), `§ ${paragraphs.length + 1}\n${FILL}`, `§ ${paragraphs.length + 2}\nZmiany wymagają formy pisemnej.`, o.sign ?? SIGN].join("\n\n");

describe("contracts", () => {
  const work = ["Przedmiotem umowy jest wykonanie strony internetowej.", "Wynagrodzenie wynosi 5 000 zł brutto."];
  it("finds the signature lines above attachments written out in full", () => {
    const attachments = "Załącznik nr 2 – harmonogram\n\n" + Array.from({ length: 60 }, (_, index) => `Zadanie ${index + 1}: opis czynności wykonawcy.`).join("\n");
    const list = "Załączniki stanowią część umowy:\n- załącznik nr 1 – opis,\n- załącznik nr 2 – harmonogram.";
    expect(missing(contract("UMOWA O DZIEŁO", work, { sign: `${list}\n\nZAMAWIAJĄCY: ________________________\n\nWYKONAWCA: ________________________\n\n${attachments}` }))).toEqual([]);
    expect(missing(contract("UMOWA O DZIEŁO", work, { sign: `${list}\n\n${attachments}` }))).toContain("miejsce na podpis");
  });

  it("ends the contract at the application's mark, above the table of changes", () => {
    const changes = "\n\n=== KONIEC TEKSTU UMOWY ===\n\n## Wykaz zmian\n\n| Miejsce | Zmiana |\n|---|---|\n" + Array.from({ length: 30 }, (_, index) => `| § ${index + 1} | zmieniono brzmienie ustępu |`).join("\n");
    const signs = "Zamawiający: ………………………………\n\nWykonawca: ………………………………";
    expect(missing(`=== TEKST UMOWY ===\n\n${contract("UMOWA O DZIEŁO", work, { sign: signs })}${changes}`)).toEqual([]);
    expect(missing(`=== TEKST UMOWY ===\n\n${contract("UMOWA O DZIEŁO", work, { sign: "" })}${changes}`)).toContain("miejsce na podpis");
  });

  it("accepts a complete contract and names each missing element", () => {
    expect(documentFormalities(contract("UMOWA O DZIEŁO", work))).toEqual({ kind: "umowa", missing: [], form: [] });
    expect(missing(contract("UMOWA O DZIEŁO", [work[0]!, "Strony współpracują przy wykonaniu dzieła."]))).toEqual([expect.stringMatching(/wynagrodzenie/)]);
    expect(missing(contract("UMOWA O DZIEŁO", work, { sign: "" }))).toContain("miejsce na podpis");
    expect(missing(contract("UMOWA O DZIEŁO", work, { parties: "zawarta dnia 2 grudnia 2026 r. między stronami" }))).toEqual([expect.stringMatching(/oznaczenie obu stron/)]);
    expect(missing(contract("UMOWA O DZIEŁO", work, { parties: PARTIES.replace(", reprezentowaną przez prezesa zarządu", "") }))).toEqual([expect.stringMatching(/kto podpisuje za spółkę/)]);
  });
  it("takes a marked field as given", () => {
    expect(missing(contract("UMOWA O DZIEŁO", [work[0]!, "Wynagrodzenie wynosi ⬛ [UZUPEŁNIJ: kwota]."]))).toEqual([]);
  });
  it("asks for the fields of use when copyright passes", () => {
    const paragraphs = ["Przedmiotem umowy jest utwór graficzny.", "Wynagrodzenie wynosi 900 zł."];
    expect(missing(contract("UMOWA O PRZENIESIENIE AUTORSKICH PRAW MAJĄTKOWYCH", paragraphs))).toEqual([expect.stringMatching(/pola eksploatacji/)]);
    expect(missing(contract("UMOWA O PRZENIESIENIE AUTORSKICH PRAW MAJĄTKOWYCH", [...paragraphs, "Przeniesienie obejmuje pola eksploatacji: zwielokrotnianie, wprowadzanie do obrotu."]))).toEqual([]);
  });
  it("names the notarial form where the law asks for it and the draft is silent", () => {
    const sale = ["Przedmiotem sprzedaży jest działka nr 12, księga wieczysta ZM1Z/00000000/0.", "Cena wynosi 90 000 zł."];
    expect(documentFormalities(contract("UMOWA SPRZEDAŻY NIERUCHOMOŚCI", sale))?.form).toEqual([expect.stringMatching(/aktu notarialnego.*art\. 158 KC/)]);
    expect(documentFormalities(contract("UMOWA SPRZEDAŻY NIERUCHOMOŚCI", [...sale, "Umowa zostanie zawarta w formie aktu notarialnego."]))?.form).toEqual([]);
    expect(documentFormalities(contract("UMOWA SPRZEDAŻY SAMOCHODU", ["Przedmiotem umowy jest pojazd marki Zmyślona.", "Cena wynosi 9 000 zł."]))).toEqual({ kind: "sprzedaż, darowizna", missing: [], form: [] });
    expect(documentFormalities(contract("UMOWA SPRZEDAŻY UDZIAŁÓW", ["Przedmiotem jest 10 udziałów.", "Cena wynosi 9 000 zł."]))?.form).toEqual([expect.stringMatching(/art\. 180 KSH/)]);
  });
  it("asks an occasional lease for its three attachments", () => {
    const lease = ["Przedmiotem najmu jest lokal mieszkalny.", "Czynsz wynosi 2 000 zł miesięcznie, najem na czas oznaczony do dnia 1 grudnia 2027 r."];
    expect(missing(contract("UMOWA NAJMU OKAZJONALNEGO LOKALU", lease))).toHaveLength(3);
    expect(missing(contract("UMOWA NAJMU LOKALU", lease))).toEqual([]);
    expect(missing(contract("UMOWA NAJMU OKAZJONALNEGO LOKALU", [...lease, "Załączniki: oświadczenie najemcy w formie aktu notarialnego o poddaniu się egzekucji; wskazanie innego lokalu; oświadczenie właściciela tego lokalu o zgodzie."]))).toEqual([]);
  });
  it("checks an amendment, a settlement, a loan and data processing", () => {
    expect(missing(contract("ANEKS NR 1", ["Paragraf drugi otrzymuje brzmienie: wynagrodzenie 6 000 zł."], { parties: "Strony postanawiają:" }))).toEqual([expect.stringMatching(/zmienianej umowy/)]);
    expect(missing(contract("ANEKS NR 1 DO UMOWY Z DNIA 2 MAJA 2026 R.", ["Paragraf drugi otrzymuje brzmienie: wynagrodzenie 6 000 zł."]))).toEqual([]);
    expect(missing(contract("UGODA", ["Ugoda dotyczy roszczenia z umowy najmu."]))).toEqual(["wzajemne ustępstwa stron"]);
    expect(missing(contract("UMOWA POŻYCZKI", ["Przedmiotem pożyczki jest kwota 5 000 zł."]))).toEqual([expect.stringMatching(/zwrot pożyczki/)]);
    const dpa = missing(contract("UMOWA POWIERZENIA PRZETWARZANIA DANYCH OSOBOWYCH", ["Administrator powierza dane na czas trwania umowy głównej.", "Charakter przetwarzania jest stały, celem jest obsługa kadr."]))!;
    expect(dpa).toEqual(expect.arrayContaining(["rodzaj danych osobowych", "prawo administratora do audytu", "warunki dalszego powierzenia"]));
  });
});

describe("employment and personal data", () => {
  const job = ["Umowa zostaje zawarta na czas nieokreślony od rozpoczęcia pracy w dniu 4 stycznia 2027 r.", "Pracownik obejmuje stanowisko księgowej, miejscem pracy jest biuro w Zmyślowie, w pełnym wymiarze czasu pracy.", "Wynagrodzenie zasadnicze wynosi 7 000 zł brutto."];
  it("checks the elements of an employment contract", () => {
    expect(missing(contract("UMOWA O PRACĘ", job))).toEqual([]);
    expect(missing(contract("UMOWA O PRACĘ", [job[0]!, job[2]!]))).toEqual(["rodzaj pracy", "miejsce lub miejsca wykonywania pracy", "wymiar czasu pracy"]);
  });
  it("asks a non-compete after employment for its term and compensation", () => {
    expect(missing(contract("UMOWA O ZAKAZIE KONKURENCJI", ["Pracownik nie prowadzi działalności konkurencyjnej wobec pracodawcy po ustaniu stosunku pracy."]))).toEqual([expect.stringMatching(/okres/), expect.stringMatching(/25%/)]);
  });
  it("checks a privacy notice", () => {
    const notice = "# KLAUZULA INFORMACYJNA\n\nAdministratorem danych jest Zmyślona sp. z o.o., ul. Leśna 4, 00-001 Zmyślowo, e-mail: biuro@example.com.\nCelem przetwarzania jest wykonanie umowy (art. 6 ust. 1 lit. b RODO).\nOdbiorcami danych są dostawcy usług IT.\nDane przechowujemy przez okres 6 lat.\nMa Pani prawo dostępu do danych, sprostowania, usunięcia, ograniczenia, przenoszenia i sprzeciwu.\nPodanie danych jest dobrowolne, ale konieczne do zawarcia umowy.\n";
    expect(missing(notice)).toEqual([expect.stringMatching(/prawo skargi/)]);
    expect(missing(`${notice}Przysługuje skarga do Prezesa UODO.`)).toEqual([]);
  });
});

describe("regulations", () => {
  const act = (title: string, paragraphs: string[]) => contract(title, paragraphs, { parties: "", sign: "" });
  it("checks the statutory list of an online service's terms", () => {
    const terms = ["Usługodawcą jest Zmyślona sp. z o.o., ul. Leśna 4, NIP 0000000000, e-mail biuro@example.com.", "Rodzaje usług: konto i formularz zamówienia. Umowa zostaje zawarta z chwilą rejestracji; klient może ją rozwiązać w każdej chwili.", "Do korzystania potrzebna jest przeglądarka internetowa.", "Zakazane jest dostarczanie treści bezprawnych.", "Reklamacje rozpatrujemy w 14 dni.", "Regulamin udostępniamy nieodpłatnie, można go pobrać i zapisać."];
    expect(documentFormalities(act("REGULAMIN SERWISU INTERNETOWEGO", terms))).toEqual({ kind: "regulamin usług elektronicznych", missing: [], form: [] });
    expect(missing(act("REGULAMIN SERWISU INTERNETOWEGO", terms.filter((_, index) => index !== 3 && index !== 4)))).toEqual(["zakaz dostarczania treści bezprawnych", "tryb postępowania reklamacyjnego"]);
    expect(missing(act("REGULAMIN SKLEPU INTERNETOWEGO", terms))).toEqual([expect.stringMatching(/prawo odstąpienia/)]);
  });
  it("checks work rules, the social fund and the whistleblowing procedure", () => {
    expect(missing(act("REGULAMIN PRACY", ["Czas pracy: system podstawowy, okres rozliczeniowy miesiąc.", "Pora nocna trwa od 22 do 6.", "Wypłata następuje ostatniego dnia miesiąca."]))).toEqual([expect.stringMatching(/BHP/), expect.stringMatching(/obecności/), expect.stringMatching(/mobbing/), expect.stringMatching(/karach/), expect.stringMatching(/wejścia w życie/)]);
    expect(documentFormalities(act("REGULAMIN ZAKŁADOWEGO FUNDUSZU ŚWIADCZEŃ SOCJALNYCH", ["Osobami uprawnionymi są pracownicy.", "Dofinansowanie zależy od stażu."]))).toMatchObject({ missing: [{ datum: expect.stringMatching(/sytuacji życiowej/) }], form: [expect.stringMatching(/uzgadnia/)] });
    expect(missing(act("PROCEDURA ZGŁOSZEŃ WEWNĘTRZNYCH", ["Zgłoszenia przyjmuje komisja uprawniona do ich przyjmowania, pisemnie lub e-mailem.", "Komisja potwierdza przyjęcie w terminie 7 dni."]))).toEqual(["działania następcze", expect.stringMatching(/informacji zwrotnej/), expect.stringMatching(/zewnętrznych/)]);
    expect(missing(act("REGULAMIN KONKURSU FOTOGRAFICZNEGO", ["Organizatorem jest Zmyślona sp. z o.o.", "Prace ocenia jury."]))).toEqual(["data obowiązywania"]);
  });
});

describe("companies and declarations", () => {
  it("checks the articles of a company and a resolution", () => {
    const articles = documentFormalities(contract("UMOWA SPÓŁKI Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ", ["Firma spółki brzmi: Zmyślona sp. z o.o., siedzibą jest Zmyślowo.", "Kapitał zakładowy wynosi 5 000 zł."]))!;
    expect(articles.missing.map((item) => item.datum)).toEqual(["przedmiot działalności", "czy wspólnik może mieć więcej niż jeden udział", "liczba i wartość udziałów każdego wspólnika"]);
    expect(articles.form).toEqual([expect.stringMatching(/aktu notarialnego/)]);
    const resolution = "# UCHWAŁA NR 3/2026\n\nZgromadzenia Wspólników Zmyślona sp. z o.o. z dnia 2 grudnia 2026 r. w sprawie zmiany umowy spółki\n\n§ 1\nZgromadzenie zmienia § 5 umowy spółki w ten sposób, że siedzibą spółki jest Przykładowo.\n§ 2\nUchwała wchodzi w życie z dniem podjęcia.";
    expect(documentFormalities(resolution)).toMatchObject({ kind: "uchwała", missing: [{ datum: "wynik głosowania" }], form: [expect.stringMatching(/protokole notariusza/)] });
  });
  it("checks a power of attorney, also one for real property", () => {
    const power = (scope: string) => `PEŁNOMOCNICTWO\n\nJa, Jan Próbny, zamieszkały w Zmyślowie, ul. Leśna 4, PESEL ⬛, udzielam pełnomocnictwa Annie Zmyślonej, zamieszkałej w Zmyślowie, ul. Polna 1, ${scope}\n\nZmyślowo, 2 grudnia 2026 r.\n\n…………………………\nJan Próbny`;
    expect(documentFormalities(power("do reprezentowania mnie przed Urzędem Miasta w sprawie dowodu rejestracyjnego."))).toEqual({ kind: "pełnomocnictwo", missing: [], form: [] });
    expect(documentFormalities(power("do sprzedaży należącej do mnie nieruchomości w Zmyślowie."))?.form).toEqual([expect.stringMatching(/aktu notarialnego/)]);
  });
  it("says that a printed will is void", () => {
    const will = "TESTAMENT\n\nJa, Jan Próbny, urodzony w Zmyślowie, powołuję do całości spadku moją córkę Annę Próbną. Zobowiązuję ją do wydania zegara mojemu bratu Adamowi Próbnemu.\n\nZmyślowo, 2 grudnia 2026 r.\nJan Próbny";
    expect(documentFormalities(will)).toMatchObject({ missing: [], form: [expect.stringMatching(/wydruk z podpisem jest nieważny/)] });
    expect(documentFormalities(`${will}\n\nUwaga: ten tekst trzeba w całości przepisać ręcznie.`)?.form).toEqual([]);
    expect(missing(will.replace("Zmyślowo, 2 grudnia 2026 r.\n", ""))).toEqual(["data testamentu"]);
  });
  it("checks a notice, a complaint and a demand for payment", () => {
    const notice = (body: string) => `WYPOWIEDZENIE UMOWY NAJMU\n\nJan Próbny, ul. Leśna 4, Zmyślowo\n\nDo: Anna Zmyślona, ul. Polna 1, Zmyślowo\n\n${body}\n\n…………………………\nJan Próbny`;
    expect(missing(notice("Działając jako właściciel lokalu mieszkalnego wypowiadam umowę najmu lokalu z dnia 2 maja 2024 r. z zachowaniem miesięcznego okresu wypowiedzenia."))).toEqual(["przyczyna wypowiedzenia"]);
    expect(missing(notice("Wypowiadam umowę najmu lokalu użytkowego. Proszę o odbiór kluczy i o rozliczenie kaucji na wskazany przeze mnie rachunek bankowy."))).toEqual([expect.stringMatching(/oznaczenie umowy/), expect.stringMatching(/termin wypowiedzenia/)]);
    expect(missing("REKLAMACJA\n\nJan Próbny, ul. Leśna 4, Zmyślowo\nDo: Zmyślona sp. z o.o.\n\nDnia 2 maja 2026 r. kupiłem pralkę. Pralka nie działa od 10 maja. Składam reklamację i oczekuję odpowiedzi na podany adres w ustawowym terminie.")).toEqual([expect.stringMatching(/żądanie/)]);
    expect(missing("WEZWANIE DO ZAPŁATY\n\nJan Próbny, ul. Leśna 4, Zmyślowo\nDo: Zmyślona sp. z o.o., ul. Polna 1\n\nWzywam do zapłaty kwoty 5 000 zł z faktury z dnia 2 maja 2026 r. Brak zapłaty spowoduje skierowanie sprawy do sądu bez dalszych wezwań.\n\nJan Próbny")).toEqual(["termin zapłaty", expect.stringMatching(/rachunku/)]);
  });
});

describe("the rarer documents", () => {
  const act = (title: string, paragraphs: string[]) => documentFormalities(contract(title, paragraphs, { parties: "", sign: "" }));
  const data = (check: ReturnType<typeof documentFormalities>) => check?.missing.map((item) => item.datum);
  const firm = ["Firma spółki brzmi: Zmyślona, siedzibą jest Zmyślowo.", "Przedmiotem działalności spółki jest handel. Przedmiot działalności obejmuje sprzedaż."];
  it("tells the four kinds of articles apart", () => {
    const sa = act("STATUT SPÓŁKI AKCYJNEJ", [...firm, "Kapitał zakładowy wynosi 100 000 zł, przed zarejestrowaniem wpłacono 25 000 zł.", "Wartość nominalna akcji wynosi 1 zł.", "Założycielem jest Jan Próbny.", "Zarząd liczy 1 członka, rada nadzorcza 3 członków."]);
    expect(sa).toEqual({ kind: "statut", missing: [], form: [expect.stringMatching(/art\. 301 § 2 KSH/)] });
    expect(data(act("STATUT SPÓŁKI KOMANDYTOWO-AKCYJNEJ", [...firm, "Kapitał zakładowy wynosi 50 000 zł.", "Wartość nominalna akcji wynosi 1 zł."]))).toEqual([expect.stringMatching(/komplementariusze/)]);
    expect(data(act("STATUT FUNDACJI", ["Siedzibą fundacji jest Zmyślowo.", "Celem jest pomoc.", "Zarząd powołuje fundator."]))).toEqual(["majątek fundacji"]);
    expect(data(act("STATUT STOWARZYSZENIA", ["Terenem działania jest kraj, a siedzibą Zmyślowo.", "Celem jest sport.", "Członkostwo nabywa się uchwałą zarządu, a traci przez wykluczenie.", "Zarząd reprezentuje stowarzyszenie.", "Zmiana statutu wymaga większości głosów."]))).toEqual(["środki finansowe i składki", "sposób rozwiązania stowarzyszenia"]);
    expect(data(act("STATUT SPÓŁDZIELNI", ["Siedzibą jest Zmyślowo, przedmiot działalności to handel.", "Wpisowe wynosi 10 zł, udział 100 zł.", "Członka można wykluczyć.", "Walne zgromadzenie zwołuje zarząd."]))).toEqual([expect.stringMatching(/nadwyżki/)]);
  });
  it("checks a simple joint-stock company, a partnership and the founding deed", () => {
    expect(documentFormalities(contract("UMOWA PROSTEJ SPÓŁKI AKCYJNEJ", [...firm, "Akcje serii A mają numery od 1 do 100.", "Organem jest zarząd."]))).toMatchObject({ missing: [{ datum: expect.stringMatching(/cena emisyjna/) }], form: [expect.stringMatching(/S24/)] });
    expect(missing(contract("UMOWA SPÓŁKI PARTNERSKIEJ", [...firm, "Partnerzy wnoszą wkłady po 1 000 zł."]))).toEqual([expect.stringMatching(/wolny zawód/)]);
    expect(documentFormalities(contract("AKT ZAŁOŻYCIELSKI SPÓŁKI Z O.O.", firm))?.kind).toBe("umowa spółki z o.o.");
  });
  it("checks a loan from a bank, also a consumer's, and a registered pledge", () => {
    const loan = ["Bank udziela kredytu w kwocie 90 000 zł.", "Spłata następuje w ratach miesięcznych.", "Oprocentowanie wynosi 7% rocznie."];
    expect(missing(contract("UMOWA KREDYTU", loan))).toEqual([expect.stringMatching(/cel kredytu/), expect.stringMatching(/zabezpieczenie/)]);
    expect(missing(contract("UMOWA O KREDYT KONSUMENCKI", [...loan, "Kredytobiorca jest konsumentem. Całkowita kwota kredytu wynosi 90 000 zł."]))).toEqual([expect.stringMatching(/rzeczywista roczna/)]);
    expect(documentFormalities(contract("UMOWA ZASTAWNICZA", ["Przedmiotem zastawu rejestrowego jest maszyna.", "Zastaw zabezpiecza wierzytelność z umowy pożyczki."]))).toMatchObject({ kind: "zastaw rejestrowy", missing: [{ datum: "najwyższa suma zabezpieczenia" }], form: [expect.stringMatching(/wpis/)] });
  });
  it("checks insurance terms, remote work and an internal policy", () => {
    expect(data(act("OGÓLNE WARUNKI UBEZPIECZENIA MIESZKANIA", ["Przedmiotem ubezpieczenia jest mieszkanie.", "Ubezpieczający ma obowiązek zgłosić szkodę.", "Zakres ubezpieczenia obejmuje pożar.", "Składkę opłaca się z góry."]))).toEqual([expect.stringMatching(/odstąpienia/)]);
    expect(data(act("REGULAMIN PRACY ZDALNEJ", ["Pracą zdalną objęte są stanowiska biurowe.", "Pracodawca pokrywa koszty energii i wypłaca ryczałt.", "Obecność potwierdza się w systemie.", "Kontrola odbywa się w godzinach pracy."]))).toEqual([expect.stringMatching(/serwis/)]);
    expect(data(act("POLITYKA KORZYSTANIA Z NARZĘDZI AI", ["Zarząd spółki wprowadza zasady dla pracowników.", "Zakazane jest wpisywanie danych osobowych."]))).toEqual(["data obowiązywania"]);
  });
  it("checks a notice of change, a set-off and a withdrawal for mistake", () => {
    const by = (title: string, body: string) => missing(`${title}\n\nJan Próbny, ul. Leśna 4, Zmyślowo\nDo: Anna Zmyślona, ul. Polna 1, Zmyślowo\n\n${body}\n\n…………………………\nJan Próbny`);
    expect(by("WYPOWIEDZENIE WARUNKÓW PRACY I PŁACY", "Wypowiadam warunki pracy z zachowaniem okresu wypowiedzenia z powodu likwidacji działu. Po jego upływie proponuję stanowisko referenta. Przysługuje odwołanie do sądu pracy.")).toEqual([expect.stringMatching(/do połowy/)]);
    expect(by("OŚWIADCZENIE O POTRĄCENIU", "Potrącam wierzytelność z faktury 1/2026 na kwotę 5 000 zł, której termin płatności minął 2 maja 2026 r., z Pani wierzytelnością z umowy najmu.")).toEqual(["kwoty obu wierzytelności"]);
    expect(by("OŚWIADCZENIE O UCHYLENIU SIĘ OD SKUTKÓW OŚWIADCZENIA WOLI", "Uchylam się od skutków oświadczenia złożonego w umowie z dnia 2 maja 2026 r., ponieważ jej treść odbiega od ustaleń stron.")).toEqual([expect.stringMatching(/błąd/)]);
  });
  it("is not taken in by a clause that only names the requirement", () => {
    const ban = (pay: string) => missing(contract("UMOWA O ZAKAZIE KONKURENCJI", ["Zakaz obowiązuje przez okres 6 miesięcy po ustaniu stosunku pracy.", pay, "Pracodawca i Pracownik podpisują dwa egzemplarze."]));
    expect(ban("Pracownik powstrzymuje się od konkurencji bez prawa do odszkodowania.")).toEqual([expect.stringMatching(/25%/)]);
    expect(ban("Pracodawca wypłaca odszkodowanie w wysokości 40% wynagrodzenia.")).toEqual([]);
    const rights = (fields: string) => missing(contract("UMOWA O PRZENIESIENIE AUTORSKICH PRAW MAJĄTKOWYCH", ["Przedmiotem jest utwór muzyczny, wynagrodzenie wynosi 900 zł.", fields]));
    expect(rights("Prawa przechodzą na wszelkich znanych polach eksploatacji.")).toEqual([expect.stringMatching(/pola eksploatacji/)]);
    expect(rights("Prawa przechodzą w zakresie następujących pól eksploatacji: nadawanie i odtwarzanie.")).toEqual([]);
  });
  it("sees the sale of shares under a plain title, and other words for the same element", () => {
    expect(documentFormalities(contract("UMOWA", ["Jan Próbny jest wspólnikiem Przykładowa sp. z o.o.", "Jan Próbny zbywa 10 udziałów za 900 zł."]))).toEqual({ kind: "umowa", missing: [], form: [expect.stringMatching(/art\. 180 KSH/)] });
    expect(data(act("REGULAMIN PORTALU", ["Portal prowadzi Zmyślona sp. z o.o., NIP 0000000000, e-mail biuro@example.com.", "Usługa świadczona drogą elektroniczną to prowadzenie konta.", "Wystarczy połączenie z Internetem.", "Nie wolno publikować treści naruszających prawo.", "Umowę zawiera się przez rejestrację, a rozwiązuje przez usunięcie konta.", "Skargi na działanie portalu rozpatrujemy w 14 dni."]))).toEqual([]);
  });
  it("adds the list of a public contract and the form of a marital agreement", () => {
    const work = ["Zamawiający zleca dostawę komputerów na podstawie ustawy Prawo zamówień publicznych.", "Wynagrodzenie wynosi 90 000 zł, termin dostawy 14 dni.", "Kara umowna wynosi 1% za dzień zwłoki."];
    expect(missing(contract("UMOWA DOSTAWY", work))).toEqual(["łączny limit kar umownych"]);
    expect(missing(contract("UMOWA DOSTAWY", [...work, "Łączna wysokość kar umownych nie przekroczy 20% wynagrodzenia."]))).toEqual([]);
    expect(documentFormalities(contract("UMOWA MAJĄTKOWA MAŁŻEŃSKA", ["Strony ustanawiają rozdzielność majątkową."]))?.form).toEqual([expect.stringMatching(/art\. 47 § 1 KRO/)]);
  });
});

describe("documents known by one title only", () => {
  // Per kind: the whole text gives nothing; without the marked sentence exactly that element is missing.
  const END = "\n\n…………………………\nJan Próbny";
  const FILLER = "Dokument sporządzono w Zmyślowie w dwóch jednobrzmiących egzemplarzach, po jednym dla każdej z osób.";
  const cases: Array<[title: string, text: string, cut: string, missing: RegExp]> = [
    ["WEKSEL", "Zmyślowo, dnia 2 grudnia 2026 r., na 5 000 zł. Dnia 2 marca 2027 r. zapłacę za ten weksel własny na zlecenie Anny Zmyślonej sumę pięciu tysięcy złotych. Płatny w Zmyślowie.", " na zlecenie Anny Zmyślonej", /na czyje zlecenie/],
    ["ŚWIADECTWO PRACY", "Jan Próbny był zatrudniony w Zmyślona sp. z o.o. od 2 maja 2024 r. do 30 listopada 2026 r. na stanowisku magazyniera. Stosunek pracy ustał za wypowiedzeniem pracodawcy. Wykorzystał 20 dni urlopu.", " Wykorzystał 20 dni urlopu.", /urlop/],
    ["INFORMACJA O WARUNKACH ZATRUDNIENIA", "Pracownika obowiązuje norma czasu pracy 8 godzin na dobę i 40 na tydzień. Przerwa trwa 15 minut. Odpoczynek wynosi 11 i 35 godzin. Praca w godzinach nadliczbowych wymaga polecenia. Urlop wynosi 26 dni. Okres wypowiedzenia określa Kodeks pracy. Pracodawca zapewnia szkolenia.", " Odpoczynek wynosi 11 i 35 godzin.", /odpoczynek/],
    ["ZGODA NA PRZETWARZANIE DANYCH OSOBOWYCH", "Wyrażam zgodę na przetwarzanie mojego adresu e-mail przez Zmyślona sp. z o.o. w celu wysyłki newslettera. Zgodę mogę w każdej chwili wycofać.", " Zgodę mogę w każdej chwili wycofać.", /wycofania/],
    ["REJESTR CZYNNOŚCI PRZETWARZANIA", "Administrator: Zmyślona sp. z o.o., ul. Leśna 4. Cel: obsługa kadr. Kategorie osób: pracownicy. Odbiorcy: biuro rachunkowe. Termin usunięcia: 10 lat. Środki techniczne: szyfrowanie dysków.", " Odbiorcy: biuro rachunkowe.", /odbiorców/],
    ["ZGŁOSZENIE NARUSZENIA OCHRONY DANYCH OSOBOWYCH", "Naruszenie stwierdzono 2 grudnia 2026 r.; dotyczy adresów 40 osób. Inspektor: iod@example.com. Możliwe konsekwencje to niechciane wiadomości. Zastosowane środki to zmiana haseł.", " Możliwe konsekwencje to niechciane wiadomości.", /konsekwencje/],
    ["PROTOKÓŁ Z POSIEDZENIA ZARZĄDU", "Posiedzenie odbyło się 2 grudnia 2026 r. O posiedzeniu zawiadomiono wszystkich członków. Obecni byli wszyscy. Uchwałę nr 1 podjęto jednogłośnie.", " O posiedzeniu zawiadomiono wszystkich członków.", /zawiadomienie/],
    ["PROTOKÓŁ ZDAWCZO-ODBIORCZY", "Dnia 2 grudnia 2026 r. przekazano lokal przy ul. Leśnej 4 wraz z kompletem kluczy. Stan lokalu jest dobry, licznik prądu wskazuje 100.", " Stan lokalu jest dobry, licznik prądu wskazuje 100.", /stan rzeczy/],
    ["OFERTA HANDLOWA", "Zmyślona sp. z o.o., NIP 0000000000, oferuje dostawę 10 krzeseł. Cena wynosi 2 000 zł. Oferta jest ważna do 31 grudnia.", " Cena wynosi 2 000 zł.", /cena/],
    ["ZAWIADOMIENIE O CESJI", "Zawiadamiam, że wierzytelność z faktury 1/2026 przelałem na rzecz Anny Zmyślonej. Zapłaty proszę dokonać na jej rachunek bankowy.", " Zapłaty proszę dokonać na jej rachunek bankowy.", /rachunek/],
    ["WEZWANIE DO USUNIĘCIA NARUSZEŃ", "Wzywam do usunięcia mojego zdjęcia ze strony internetowej w terminie 7 dni, ponieważ jego publikacja narusza moje prawo do wizerunku.", " w terminie 7 dni", /termin/],
    ["OŚWIADCZENIE O SKORZYSTANIU Z SANKCJI KREDYTU DARMOWEGO", "Oświadczam, że korzystam z uprawnienia z art. 45 ustawy o kredycie konsumenckim co do umowy nr 7 z dnia 2 maja 2025 r. Kredytodawca zaniżył rzeczywistą stopę procentową, co jest naruszeniem.", " Kredytodawca zaniżył rzeczywistą stopę procentową, co jest naruszeniem.", /naruszenie/]
  ];
  it.each(cases)("%s", (title, text, cut, expected) => {
    const whole = `${title}\n\n${text} ${FILLER}${END}`;
    expect(text).toContain(cut);
    expect(missing(whole)).toEqual([]);
    expect(missing(whole.replace(cut, ""))).toEqual([expect.stringMatching(expected)]);
  });
  it("reminds of the deadline and the durable medium in an answer to a complaint", () => {
    const answer = `ODPOWIEDŹ NA REKLAMACJĘ\n\nPo rozpatrzeniu reklamacji pralki ${"informujemy o wyniku sprawdzenia sprzętu przez serwis. ".repeat(3)}`;
    expect(missing(answer)).toEqual(["rozstrzygnięcie reklamacji"]);
    expect(documentFormalities(`${answer} Reklamację uznajemy i wymienimy pralkę.`)).toMatchObject({ missing: [], form: [expect.stringMatching(/14 dni/)] });
  });
  it("knows a contract under a name of its own, but not an opinion about one", () => {
    expect(documentFormalities(contract("ZASADY WSPÓŁDZIAŁANIA PARTNERÓW", ["Przedmiotem jest wspólna sprzedaż.", "Wynagrodzenie wynosi 900 zł."]))).toEqual({ kind: "umowa", missing: [], form: [] });
    expect(documentFormalities(contract("OPINIA O PROJEKCIE", ["Przedmiotem jest wspólna sprzedaż.", "Wynagrodzenie wynosi 900 zł."]))).toBeNull();
    expect(documentFormalities(contract("RAMOWA UMOWA WSPÓŁPRACY", ["Przedmiotem jest wspólna sprzedaż."]))?.kind).toBe("umowa");
  });
});

describe("what is no such document", () => {
  it("leaves analyses, chapters, templates of provisions and letters to a court alone", () => {
    expect(documentFormalities(`# Analiza umowy najmu\n\n1. Strony są oznaczone.\n2. Czynsz jest podany.\n3. Kaucja przekracza limit.\n${FILL}`)).toBeNull();
    expect(documentFormalities(`## Ugoda\n\n1. Możesz zaproponować ugodę.\n2. Druga strona odpowie.\n3. Sąd ją zatwierdzi.\n${FILL}`)).toBeNull();
    expect(documentFormalities(`## Pełnomocnictwo\n\nPełnomocnictwo dołącza się przy pierwszej czynności. Mocodawca może je odwołać w każdym czasie, a pełnomocnik wypowiedzieć. ${FILL}`)).toBeNull();
    expect(documentFormalities(`## Umowa o pracę (art. 29 KP)\n\n§ 1. Umowa.\n§ 2. Umowa.\n§ 3. Umowa.\n${FILL}`)).toBeNull();
  });
  it("leaves notes under the document out of it", () => {
    const text = `${contract("UMOWA O DZIEŁO", ["Przedmiotem umowy jest obraz."])}\n\nUwagi:\nwynagrodzenie 5 000 zł trzeba jeszcze uzgodnić`;
    expect(missing(text)).toEqual([expect.stringMatching(/wynagrodzenie/)]);
  });
  it("stops at notes with a remark in brackets and takes [●] as a field", () => {
    const will = "# TESTAMENT\n\nJa, Jan Próbny, powołuję do całego spadku moją córkę Annę Próbną, urodzoną w Zmyślowie, zamieszkałą tamże przy ul. Leśnej 4, i odwołuję wcześniejsze testamenty.\n\nZmyślowo, 2 grudnia 2026 r.\n\n⬛ [UZUPEŁNIJ: podpis]\n\n---\n\n## Uwagi (nie przepisuj ich do testamentu)\n\n";
    expect(missing(will + "- Zachowek wynosi połowę udziału.\n".repeat(20))).toEqual([]);
    expect(documentFormalities(`${will}Trzeba go przepisać odręcznie.`)?.form).toEqual([]);
    expect(documentFormalities(will)?.form).toHaveLength(1);
    expect(missing("# Uchwała nr [●]\n\n**z dnia [●] r.**\n\nZgromadzenie Wspólników uchwala, co następuje:\n\n§ 1\nZatwierdza się sprawozdanie finansowe spółki za rok obrotowy.\n\n§ 2\nUchwałę podjęto jednogłośnie, oddano 100 głosów za.")).toEqual([]);
  });
  it("does not take an employer's notice twice", () => {
    const text = "Wypowiedzenie umowy o pracę\n\nRozwiązuję z Panem umowę o pracę zawartą 2 maja 2024 r. z zachowaniem okresu wypowiedzenia.\n\n…………………………";
    expect(letterFormalities(text)?.procedure).toBe("KP");
    expect(documentFormalities(text)).toBeNull();
  });
});

describe("where the check goes", () => {
  it("gives one line with the provision", () => {
    const line = documentFormalitiesWarning(contract("UGODA", ["Ugoda dotyczy roszczenia z umowy najmu."]))!;
    expect(line).toBe("wymogi formalne (ugoda), których nie widać w dokumencie: wzajemne ustępstwa stron (art. 917 KC)");
  });
  it("gives the model a starting list for the documents under analysis", () => {
    const note = givenDocumentsFormalities([{ name: "dokument 1", text: contract("UGODA", ["Ugoda dotyczy roszczenia z umowy najmu."]) }, { name: "dokument 2", text: "Notatka" }])!;
    expect(note).toContain("- dokument 1: wymogi formalne (ugoda)");
    expect(note).not.toContain("dokument 2");
    expect(givenDocumentsFormalities([{ name: "x", text: "Notatka" }])).toBeNull();
  });
  it("warns in the file of a contract", () => {
    const text = contract("UGODA", ["Ugoda dotyczy roszczenia z umowy najmu."]);
    const checked = validateLegalDocumentAst({ schemaVersion: "1", documentType: "contract", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", title: [{ type: "text", text: "UGODA" }], blocks: [{ type: "paragraph", content: [{ type: "text", text: "Treść" }] }] }, []);
    const ast = checked.ast;
    expect(ast).toBeTruthy();
    expect(documentCompletenessWarnings(ast!, text).join("\n")).toContain("wzajemne ustępstwa stron");
  });
  it("keeps the rule short", () => {
    expect(DOCUMENT_FORMALITIES_RULE.length).toBeLessThan(2_600);
  });

  it("an opinion on a contract, headed with the contract's name, is no contract without its parties", () => {
    const body = "\n\n## 1. Zestawienie\n§ 5 ust. 2 jest nieważny.\n§ 6 ust. 2 jest nieważny.\n§ 7 jest ryzykowny.\n§ 8 jest sprzeczny z § 3.\n" + "Skutek dla Wykonawcy opisano niżej razem z podstawą prawną. ".repeat(10);
    expect(documentFormalitiesWarning(`# Umowa o dzieło nr 14/2025: ocena z pozycji Wykonawcy${body}`)).toBeNull();
    expect(documentFormalitiesWarning(`# Umowa o dzieło nr 14/2025${body}`)).toContain("oznaczenie obu stron");
  });
});
