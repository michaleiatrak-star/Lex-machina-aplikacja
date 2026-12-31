import { describe, expect, it } from "vitest";
import { letterFormalities, letterFormalitiesWarning, LETTER_FORMALITIES_RULE } from "../src/letter-formalities.js";

const data = (text: string) => letterFormalities(text)?.missing.map((item) => item.datum) ?? null;
const COURT = "Sąd Rejonowy w Zmyślowie\nIII Wydział Rodzinny i Nieletnich\nul. Sądowa 1\n00-001 Zmyślowo";
const POWER = "Załączniki:\n1. Pełnomocnictwo;\n2. Dowód uiszczenia opłaty skarbowej.";

// The layout of the reported letter, invented people.
const entry = (o: { counsel?: string; minor?: string; subject?: string } = {}) => `Zmyślowo, dnia 2 grudnia 2026 r.

**${COURT.split("\n")[0]}**
**III Wydział Rodzinny i Nieletnich**
ul. Sądowa 1
00-001 Zmyślowo

**Uczestniczka:**
Anna Próbna
ul. Leśna 4 m. 2, 00-002 Zmyślowo
matka i przedstawicielka ustawowa małoletniej,
reprezentowana przez adwokata
Jana Testowego${o.counsel ?? ""}

**Uczestniczka:**
**małoletnia Ewa Próbna**
${o.minor ?? "PESEL 00000000000"}

**Zawiadamiający:**
**Szpital Zmyślony**
al. Zdrowia 20, 00-003 Zmyślowo

**Sygn. akt III Nsm 1/26**
Termin rozprawy: 10 grudnia 2026 r., godz. 12:00
${o.subject ?? ""}
# ZGŁOSZENIE UDZIAŁU PEŁNOMOCNIKA W SPRAWIE

Działając w imieniu uczestniczki Anny Próbnej, matki i przedstawicielki ustawowej małoletniej Ewy Próbnej, na podstawie pełnomocnictwa z dnia 30 listopada 2026 r., które przedkładam w załączeniu (art. 89 § 1 Kodeksu postępowania cywilnego), zgłaszam swój udział w sprawie w charakterze pełnomocnika uczestniczki i wnoszę o:

1. Doręczanie pism sądowych pełnomocnikowi;
2. Zawiadamianie pełnomocnika o terminach posiedzeń sądowych.

adwokat Jan Testowy

${POWER}`;

const claim = (o: { plaintiff?: string; defendant?: string; counsel?: string; body?: string; title?: string } = {}) => `Zmyślowo, dnia 2 grudnia 2026 r.

Sąd Rejonowy w Zmyślowie
I Wydział Cywilny
ul. Sądowa 1, 00-001 Zmyślowo

Powód: Jan Próbny
${o.plaintiff ?? "ul. Leśna 4, 00-002 Zmyślowo\nPESEL 00000000000"}
${o.counsel ?? ""}
Pozwana: Zmyślona sp. z o.o.
${o.defendant ?? "ul. Polna 7, 00-004 Zmyślowo, KRS 0000000000"}

${o.title ?? "POZEW O ZAPŁATĘ"}

Wnoszę o zasądzenie od pozwanej na rzecz powoda kwoty 5 000 zł z odsetkami od dnia 2 maja 2026 r.

UZASADNIENIE
${o.body ?? "Roszczenie stało się wymagalne 1 maja 2026 r. Strony nie podjęły mediacji, bo pozwana nie odpowiada na pisma."}

Jan Próbny

Załączniki:
1. umowa`;

describe("counsel's entry into a case opened by the court", () => {
  it("names what the reported letter lacked and the number nobody asks for", () => {
    const check = letterFormalities(entry())!;
    expect([check.procedure, check.stage]).toEqual(["KPC", "ENTRY"]);
    expect(check.missing.map((item) => item.datum)).toEqual([
      "adres: uczestniczka (osoba małoletnia)",
      "adres pełnomocnika",
      "oznaczenie przedmiotu sporu",
      "numer wpisu pełnomocnika na listę (adwokat, radca prawny, rzecznik patentowy)"
    ]);
    expect(check.excess).toEqual(["PESEL: uczestniczka"]);
    expect(letterFormalitiesWarning(entry())).toContain("art. 126 § 2 pkt 1¹ k.p.c.");
  });
  it("is silent when the data are there, or marked as fields, or shared with the mother", () => {
    const counsel = ", nr wpisu ABC/Adw/123\nKancelaria: ul. Prosta 1, 00-005 Zmyślowo";
    const subject = "w sprawie o wydanie zarządzeń opiekuńczych\n";
    expect(letterFormalitiesWarning(entry({ counsel, subject, minor: "ul. Leśna 4 m. 2, 00-002 Zmyślowo" }))).toBeNull();
    expect(letterFormalitiesWarning(entry({ counsel, subject, minor: "zam. wraz z matką" }))).toBeNull();
    expect(letterFormalitiesWarning(entry({ counsel: "\n⬛ [UZUPEŁNIJ: adres kancelarii]\nnr wpisu na listę: ⬛ [UZUPEŁNIJ]", subject, minor: "⬛ [UZUPEŁNIJ: adres małoletniej]" }))).toBeNull();
  });
  it("reads the anonymised letter the model writes", () => {
    const text = entry({ counsel: "\n[PII:ADDRESS:0003]\n[PII:BAR_NUMBER:0001]", minor: "[PII:ADDRESS:0001]", subject: "w sprawie o ograniczenie władzy rodzicielskiej\n" })
      .replace("Anna Próbna", "[PII:PERSON:0001]").replace("ul. Leśna 4 m. 2, 00-002 Zmyślowo", "[PII:ADDRESS:0001]");
    expect(letterFormalitiesWarning(text)).toBeNull();
  });
});

describe("a statement of claim", () => {
  it("passes when complete", () => expect(data(claim())).toEqual([]));
  it("needs the defendant's address and the claimant's number, not the defendant's", () => {
    expect(data(claim({ plaintiff: "ul. Leśna 4, 00-002 Zmyślowo", defendant: "" }))).toEqual(["adres: pozwana", "PESEL lub NIP albo numer KRS: powód"]);
    expect(data(claim({ defendant: "ul. Polna 7, 00-004 Zmyślowo" }))).toEqual([]);
  });
  it("needs the due date and the word on mediation", () => {
    expect(data(claim({ body: "Pozwana nie zapłaciła." }))).toEqual(["informacja o próbie mediacji lub innego pozasądowego rozwiązania sporu albo przyczyny jej braku", "data wymagalności roszczenia"]);
  });
  it("needs the counsel's address, number and power of attorney", () => {
    expect(data(claim({ counsel: "reprezentowany przez: r.pr. Marię Testową" }))).toEqual(["adres pełnomocnika", "numer wpisu pełnomocnika na listę (adwokat, radca prawny, rzecznik patentowy)", "pełnomocnictwo w załącznikach"]);
  });
  it("needs the value of the claim when it is not for money", () => {
    const text = claim({ title: "POZEW O WYDANIE LOKALU" }).replace(/Wnoszę[^\n]*/u, "Wnoszę o nakazanie pozwanej wydania lokalu.");
    expect(data(text)).toEqual(["wartość przedmiotu sporu"]);
  });
  it("leaves out the home address of the defendant of a press claim", () => {
    expect(data(claim({ defendant: "", body: "Prawo prasowe. Wymagalne 1 maja 2026 r. Mediacji nie było, bo pozwana odmówiła." }))).toEqual([]);
  });
});

describe("other letters", () => {
  const nonContentious = (applicant: string) => `Sąd Rejonowy w Zmyślowie\nI Wydział Cywilny\n\nWnioskodawczyni: Anna Próbna\n${applicant}\n\nUczestnik: Piotr Próbny\nul. Leśna 9, 00-002 Zmyślowo\n\nWNIOSEK O STWIERDZENIE NABYCIA SPADKU\n\nWnoszę o stwierdzenie nabycia spadku po Janie Próbnym.\n\nAnna Próbna`;
  it("an application that opens a case", () => {
    expect(data(nonContentious("ul. Leśna 4, 00-002 Zmyślowo, PESEL 00000000000"))).toEqual([]);
    expect(data(nonContentious(""))).toEqual(["adres: wnioskodawczyni", "PESEL lub NIP albo numer KRS: wnioskodawczyni"]);
  });
  it("a further letter needs only the case number", () => {
    const later = (number: string) => `Sąd Okręgowy w Zmyślowie\nI Wydział Cywilny\n\nPowód: Jan Próbny\nPozwany: Adam Testowy\n${number}\nPISMO PRZYGOTOWAWCZE POWODA\n\nWnoszę o dopuszczenie dowodu z dokumentu.\n\n[podpis]`;
    expect(data(later("Sygn. akt I C 12/26"))).toEqual([]);
    expect(data(later(""))).toEqual(["sygnatura akt"]);
  });
  it("a complaint to an administrative court: the complainant's PESEL, no address asked of the authority", () => {
    const complaint = (id: string) => `Wojewódzki Sąd Administracyjny w Zmyślowie\nza pośrednictwem Burmistrza Zmyślowa\n\nSkarżący: Jan Próbny\nul. Leśna 4, 00-002 Zmyślowo\n${id}\n\nOrgan: Samorządowe Kolegium Odwoławcze w Zmyślowie\n\nSKARGA NA DECYZJĘ\n\nZaskarżam decyzję z dnia 5 listopada 2026 r. w całości, zarzucam naruszenie prawa i wnoszę o jej uchylenie.\n\nJan Próbny`;
    expect(letterFormalities(complaint("PESEL 00000000000"))).toMatchObject({ procedure: "PPSA", stage: "INITIATING", missing: [] });
    expect(data(complaint(""))).toEqual(["PESEL lub NIP albo numer KRS: skarżący"]);
  });
  it("the parties above the court", () => {
    const text = (id: string) => `Zmyślowo, dnia [data]\n\n**Skarżący:**\nJan Próbny\nul. Leśna 4, 00-002 Zmyślowo\n${id}\n\n**Organ:**\nSamorządowe Kolegium Odwoławcze w Zmyślowie\n\n**Do:**\nWojewódzkiego Sądu Administracyjnego w Zmyślowie\n\n## SKARGA\n**na decyzję z dnia 5 listopada 2026 r.**\n\nDecyzja narusza prawo. Wnoszę o uchylenie decyzji.\n\nJan Próbny`;
    expect(data(text("PESEL: [numer]"))).toEqual([]);
    expect(data(text(""))).toEqual(["PESEL lub NIP albo numer KRS: skarżący"]);
  });
  it("a crime report: address, telephone and e-mail", () => {
    const report = (contact: string) => `Zmyślowo, dnia 2 grudnia 2026 r.\n\nProkuratura Rejonowa w Zmyślowie\nul. Sądowa 3, 00-001 Zmyślowo\n\nZawiadamiający: Jan Próbny\n${contact}\n\nZAWIADOMIENIE O PODEJRZENIU POPEŁNIENIA PRZESTĘPSTWA\n\nZawiadamiam o podejrzeniu popełnienia przestępstwa.\n\nJan Próbny`;
    expect(data(report("ul. Leśna 4, 00-002 Zmyślowo\ntel. 000 000 000, e-mail: jan@example.com"))).toEqual([]);
    expect(data(report(""))).toEqual(["adres wnoszącego pismo", "numer telefonu i adres e-mail wnoszącego albo oświadczenie, że ich nie ma"]);
  });
  it("is silent on letters that go to no Polish court, and on answers that only speak of one", () => {
    expect(data("Zmyślona sp. z o.o.\nul. Polna 7\n\nWEZWANIE DO ZAPŁATY\n\nWzywam do zapłaty 5 000 zł, inaczej skieruję sprawę do sądu.")).toBeNull();
    expect(data("Wojewódzki Fundusz Ochrony Środowiska\n\nWNIOSEK O UMORZENIE POŻYCZKI\n\nWnoszę o umorzenie.")).toBeNull();
    expect(data("Sąd Rejonowy w Zmyślowie jest właściwy, bo pozwany tam mieszka. Pozew kosztuje 400 zł.")).toBeNull();
    expect(data("## Sąd\nSąd Rejonowy wydał nakaz zapłaty.\n\n## Co dalej\nZłóż sprzeciw od nakazu w terminie 14 dni.")).toBeNull();
    expect(data("Sąd Okręgowy w Kigali\n\nPowód: A\n\nPOZEW O ZAPŁATĘ\n\nWnoszę.")).toBeNull();
  });
  it("the rule names every kind of letter", () => {
    for (const word of ["Każde pismo do sądu", "Pierwsze pismo", "Środek zaskarżenia", "Sprawa karna", "Pismo do urzędu", "Pismo do kontrahenta"]) expect(LETTER_FORMALITIES_RULE).toContain(word);
  });
});

const PARTIES = "Powód: Jan Próbny\nPozwany: Adam Testowy\nSygn. akt I C 12/26";
const civil = (title: string, body: string, end = "Adam Testowy") => `Sąd Okręgowy w Zmyślowie\nI Wydział Cywilny\n\n${PARTIES}\n\n${title}\n\n${body}\n\n${end}`;

describe("appeals", () => {
  const appeal = "Zaskarżam wyrok Sądu Rejonowego z dnia 3 listopada 2026 r. w całości.\nZarzucam naruszenie art. 233 § 1 k.p.c.\nWnoszę o zmianę wyroku i oddalenie powództwa o zapłatę.\nWartość przedmiotu zaskarżenia: 5 000 zł\n\nUZASADNIENIE\nSąd pominął dowód.";
  it("a civil appeal", () => {
    expect(data(civil("APELACJA", appeal))).toEqual([]);
    expect(data(civil("APELACJA", "Nie zgadzam się z wyrokiem w sprawie o zapłatę."))).toEqual([
      "oznaczenie zaskarżonego orzeczenia i czy zaskarżono je w całości, czy w części", "zwięzłe przedstawienie zarzutów", "uzasadnienie zarzutów", "wniosek o zmianę lub uchylenie wyroku z zakresem", "wartość przedmiotu zaskarżenia"
    ]);
    expect(data(civil("APELACJA", appeal.replace(" w całości", "")))).toEqual(["oznaczenie zaskarżonego orzeczenia i czy zaskarżono je w całości, czy w części"]);
  });
  it("the court behind \"Do:\"", () => expect(data(civil("APELACJA", appeal).replace("Sąd Okręgowy", "**Do:** Sądu Okręgowego").replace("dnia 3 listopada", "3 listopada"))).toEqual([]));
  it("a reply to an appeal is no appeal", () => expect(data(civil("ODPOWIEDŹ NA APELACJĘ", "Wnoszę o oddalenie apelacji."))).toEqual([]));
  it("a complaint against an order", () => {
    expect(data(civil("ZAŻALENIE", "Zaskarżam postanowienie z dnia 3 listopada 2026 r. Wnoszę o jego uchylenie.\nUZASADNIENIE\nTermin nie minął."))).toEqual([]);
    expect(data(civil("ZAŻALENIE", "Składam zażalenie."))).toEqual(["wskazanie zaskarżonego postanowienia", "wniosek o zmianę lub uchylenie postanowienia", "zwięzłe uzasadnienie zażalenia"]);
  });
  it("a cassation appeal needs the motion to accept it", () => {
    const body = "Zaskarżam wyrok z dnia 3 listopada 2026 r. w całości. Podstawa: naruszenie art. 415 k.c. Wnoszę o uchylenie wyroku.\nUZASADNIENIE\nSąd błędnie wyłożył przepis.";
    expect(data(civil("SKARGA KASACYJNA", body))).toEqual(["wniosek o przyjęcie skargi kasacyjnej do rozpoznania z uzasadnieniem"]);
    expect(data(civil("SKARGA KASACYJNA", `${body} Wnoszę o przyjęcie skargi kasacyjnej do rozpoznania.`))).toEqual([]);
  });
  it("before the administrative court the hearing is asked for or waived", () => {
    const text = (more: string) => `Naczelny Sąd Administracyjny\n\nSkarżący: Jan Próbny\nSygn. akt I SA/Zm 1/26\n\nSKARGA KASACYJNA\n\nZaskarżam wyrok z dnia 3 listopada 2026 r. w całości. Zarzucam naruszenie prawa. Wnoszę o uchylenie wyroku.${more}\nUZASADNIENIE\nSąd pominął dowód.\n\nJan Próbny`;
    expect(data(text(""))).toEqual(["wniosek o rozpoznanie na rozprawie albo oświadczenie o zrzeczeniu się rozprawy"]);
    expect(data(text(" Zrzekam się rozprawy."))).toEqual([]);
  });
  it("a criminal appeal: grounds and reasons only from counsel", () => {
    const text = (sender: string, more = "") => `Zmyślowo, dnia 2 grudnia 2026 r.\n\nSąd Okręgowy w Zmyślowie\nIV Wydział Karny Odwoławczy\n\nOskarżony: Jan Próbny\n${sender}\nSygn. akt II K 5/26\n\nAPELACJA\n\nZaskarżam wyrok z dnia 3 listopada 2026 r. i wnoszę o jego zmianę.${more}\n\n[podpis]`;
    expect(data(text("ul. Leśna 4, 00-002 Zmyślowo"))).toEqual([]);
    expect(data(text("obrońca: adw. Maria Testowa, ul. Prosta 1, 00-005 Zmyślowo"))).toEqual(["zarzuty wobec rozstrzygnięcia", "uzasadnienie", "numer wpisu obrońcy lub pełnomocnika na listę adwokatów albo radców prawnych"]);
  });
  it("an objection to a payment order says how far it goes", () => {
    const text = (extent: string) => `Sąd Rejonowy w Zmyślowie\nI Wydział Cywilny\n\nPowód: Zmyślona sp. z o.o.\nul. Polna 7, 00-004 Zmyślowo\nPozwany: Jan Próbny\nul. Leśna 4, 00-002 Zmyślowo\nSygn. akt I Nc 5/26\n\nSPRZECIW OD NAKAZU ZAPŁATY\n\nZaskarżam nakaz zapłaty${extent} i wnoszę o oddalenie powództwa o zapłatę.\n\nJan Próbny`;
    expect(data(text(" w całości"))).toEqual([]);
    expect(data(text(""))).toEqual(["wskazanie, czy nakaz jest zaskarżony w całości, czy w części"]);
  });
  it("an appeal from a decision of the social insurance office goes to the court", () => {
    const text = (body: string) => `Sąd Okręgowy w Zmyślowie\nSąd Pracy i Ubezpieczeń Społecznych\nza pośrednictwem ZUS Oddział w Zmyślowie\n\nOdwołujący się: Jan Próbny\nul. Leśna 4, 00-002 Zmyślowo\nPESEL 00000000000\n\nODWOŁANIE\n\n${body}\n\nJan Próbny`;
    expect(data(text("Od decyzji z dnia 3 listopada 2026 r., znak 1/26, wnoszę o jej zmianę i przyznanie renty. Decyzja jest błędna, ponieważ pominięto dokumentację."))).toEqual([]);
    expect(data(text("Odwołuję się."))).toEqual(["oznaczenie zaskarżonej decyzji lub orzeczenia", "zwięzłe zarzuty i wnioski z uzasadnieniem"]);
  });
});

describe("every letter", () => {
  it("has a place to sign and lists what it attaches", () => {
    expect(data(civil("PISMO PRZYGOTOWAWCZE", "Wnoszę o dopuszczenie dowodu z umowy, którą załączam.", ""))).toEqual(["miejsce na podpis", "wymienienie załączników"]);
    expect(data(civil("PISMO PRZYGOTOWAWCZE", "Wnoszę o dopuszczenie dowodu z umowy, którą załączam.", "Adam Testowy\n\nZałączniki:\n1. umowa"))).toEqual([]);
  });
  it("a file has its own check of the signature", () => {
    expect(letterFormalitiesWarning(civil("PISMO PRZYGOTOWAWCZE", "Wnoszę o dopuszczenie dowodu.", ""), { signature: false })).toBeNull();
  });
  it("to a bailiff: the performance and the enforcement title", () => {
    const text = (body: string) => `Komornik Sądowy przy Sądzie Rejonowym w Zmyślowie\n\nWierzyciel: Jan Próbny\nul. Leśna 4, 00-002 Zmyślowo\nDłużnik: Adam Testowy\nul. Polna 7, 00-004 Zmyślowo\n\nWNIOSEK O WSZCZĘCIE EGZEKUCJI\n\n${body}\n\nJan Próbny`;
    expect(data(text("Na podstawie tytułu wykonawczego wnoszę o egzekucję kwoty 5 000 zł."))).toEqual([]);
    expect(data(text("Wnoszę o wszczęcie egzekucji."))).toEqual(["świadczenie, które ma być spełnione", "tytuł wykonawczy (dołączony do wniosku)"]);
  });
});

describe("letters to offices", () => {
  const office = (address: string, title: string, body: string, to = "Burmistrz Zmyślowa\nul. Rynek 1, 00-001 Zmyślowo") => `Jan Próbny\n${address}\n\n${to}\n\n${title}\n\n${body}\n\nJan Próbny`;
  it("who writes, the address and the request; no PESEL asked for", () => {
    expect(letterFormalities(office("ul. Leśna 4, 00-002 Zmyślowo", "WNIOSEK O WYDANIE ZAŚWIADCZENIA", "Wnoszę o wydanie zaświadczenia."))).toEqual({ procedure: "KPA", stage: "OTHER", missing: [], excess: [] });
    expect(data(office("", "WNIOSEK O WYDANIE ZAŚWIADCZENIA", "Zaświadczenie."))).toEqual(["adres osoby, od której pochodzi pismo", "treść żądania"]);
  });
  it("an appeal names the decision", () => {
    expect(data(office("ul. Leśna 4, 00-002 Zmyślowo", "ODWOŁANIE", "Odwołuję się od decyzji.", "Samorządowe Kolegium Odwoławcze w Zmyślowie"))).toEqual(["wskazanie decyzji, od której wniesiono odwołanie"]);
  });
  it("to the tax office: the tax number, in an appeal charges, scope and evidence", () => {
    const to = "Naczelnik Urzędu Skarbowego w Zmyślowie";
    expect(data(office("ul. Leśna 4, 00-002 Zmyślowo", "ODWOŁANIE", "Odwołuję się od decyzji z dnia 3 listopada 2026 r.", to))).toEqual(["identyfikator podatkowy (NIP albo PESEL)", "zarzuty przeciw decyzji", "istota i zakres żądania", "dowody uzasadniające żądanie"]);
    expect(data(office("ul. Leśna 4, 00-002 Zmyślowo, NIP 0000000000", "WNIOSEK O STWIERDZENIE NADPŁATY", "Wnoszę o stwierdzenie nadpłaty.", to))).toEqual([]);
  });
  it("a title that ends with the date", () => {
    expect(data(office("ul. Leśna 4, 00-002 Zmyślowo", "## Odwołanie od decyzji Burmistrza Zmyślowa z 3 grudnia 2026 r.", "Zaskarżam decyzję nr 1/26.\n\n### Zarzuty\n\n1. Decyzja jest błędna."))).toEqual([]);
  });
  it("an answer that explains the way is no letter", () => {
    expect(data("Starosta wydaje zezwolenie w 30 dni.\nOrgan może odmówić. Strona ma wtedy środek.\n\n## Odwołanie\n\nWnosi się je do kolegium.")).toBeNull();
    expect(data("Wojewoda – organ odwoławczy\n- termin 14 dni\n\n## Odwołanie\n\nSkładasz je przez starostę.")).toBeNull();
  });
  it("leaves requests with their own rules alone", () => {
    expect(data(office("", "WNIOSEK O UDOSTĘPNIENIE INFORMACJI PUBLICZNEJ", "Wnoszę o udostępnienie."))).toBeNull();
  });
});

describe("an employer's notice", () => {
  const notice = (body: string) => `Zmyślona sp. z o.o.\n\nPani Anna Próbna\n\nWYPOWIEDZENIE UMOWY O PRACĘ\n\n${body}\n\n[podpis pracodawcy]`;
  it("needs the cause and the word on the labour court", () => {
    expect(data(notice("Rozwiązujemy z Panią umowę o pracę z zachowaniem okresu wypowiedzenia."))).toEqual(["przyczyna wypowiedzenia lub rozwiązania umowy", "pouczenie o prawie odwołania do sądu pracy"]);
    expect(data(notice("Rozwiązujemy z Panią umowę o pracę. Przyczyną jest likwidacja stanowiska. Przysługuje Pani odwołanie do Sądu Rejonowego – Sądu Pracy."))).toEqual([]);
  });
  it("reads the employee named further in the sentence", () => {
    expect(data(notice("Wypowiadam umowę o pracę na czas nieokreślony zawartą z Panią 1 marca 2020 r."))).toEqual(["przyczyna wypowiedzenia lub rozwiązania umowy", "pouczenie o prawie odwołania do sądu pracy"]);
  });
  it("an employee's notice needs neither", () => expect(data("WYPOWIEDZENIE UMOWY O PRACĘ\n\nWypowiadam umowę o pracę zawartą 1 marca 2020 r.\n\nAnna Próbna")).toBeNull());
});

describe("pełnomocnik przeciwnika nie jest pełnomocnikiem autora pisma", () => {
  const objection = (opening: string, own = "") => `Zmyślowo, dnia 30 grudnia 2026 r.

Sąd Rejonowy w Zmyślowie
I Wydział Cywilny
ul. Sądowa 1, 00-001 Zmyślowo

**Powód:**
Fikcja sp. z o.o.
ul. Polna 2, 00-002 Zmyślowo
reprezentowana przez: adw. Jana Testowego, ul. Boczna 3, 00-003 Zmyślowo

**Pozwany:**
Adam Próbny
ul. Leśna 4, 00-004 Zmyślowo
${own}
Sygn. akt I Nc 1/26

# SPRZECIW OD NAKAZU ZAPŁATY

${opening} wnoszę sprzeciw od nakazu zapłaty.

Adam Próbny

Załączniki:
1. Odpis sprzeciwu z załącznikami.`;
  const power = expect.stringMatching(/pełnomocnictw/iu);

  it("pozwany działa sam: bez wymagania pełnomocnictwa", () => {
    expect(data(objection("Działając w imieniu własnym,"))).not.toContainEqual(power);
    expect(data(objection("Jako pozwany"))).not.toContainEqual(power);
  });

  it("pozwany z własnym pełnomocnikiem: brak pełnomocnictwa jest wskazany", () => {
    expect(data(objection("Działając w imieniu pozwanego,", "reprezentowany przez: adw. Ewę Testową, ul. Inna 5, 00-005 Zmyślowo\n"))).toContainEqual(power);
  });
});
