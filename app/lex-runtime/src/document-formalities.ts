// The formal requirements of every document that is no letter to a court or an office: a contract, terms and conditions,
// a company's resolution, a power of attorney, HR and GDPR documents, a will, a notice, a complaint. The skills hold the
// matrix (JUR:wymogi-formalne-dokumentow, WF-GATE); this reads the draft itself, without a model round.
// Wording: ELI 2026-12-29 (KC 2026/795, KSH 2024/18 with 2026/1440, KP 2026/1245, PrAut 2025/24, u.o.p.l. 2023/725,
// u.ś.u.d.e. 2024/1513, PZP 2026/793, u.k.k. 2025/1362, sygnaliści 2024/928, ZFŚS 2024/288 with 2026/25), RODO: EUR-Lex.
import { ADDRESS, AFTER_LETTER, capitals, needIn, plain, signed, SIGNATURE, type MissingDatum, type Need } from "./letter-formalities.js";

export type DocumentFormalities = { kind: string; missing: MissingDatum[]; /** The form the law asks for, or how the document takes effect, that the draft does not mention. */ form: string[] };

type Doc = { title: string; body: string; whole: string };
type Rule = {
  kind: string;
  title: RegExp;
  /** CONTRACT and ACT are divided into paragraphs; STATEMENT is a short declaration recognised by its operative words. */
  shape: "CONTRACT" | "ACT" | "STATEMENT";
  words?: RegExp;
  check: (doc: Doc, need: Need, form: (given: boolean, note: string) => void) => void;
};

const BLANK = "⬛|●|\\[(?:UZUPEŁNIJ|LMPII:|PII:)";
const PARTY_ID = new RegExp(`(?<!\\p{L})(?:PESEL|NIP|KRS|CEIDG|REGON)(?!\\p{L})|zwan\\p{L}+\\s+(?:dalej|w\\s+dalszej)|reprezentowan|zamieszka|siedzib|${BLANK}`, "giu");
const MONEY = new RegExp(`\\d\\s*(?:zł|PLN|EUR|euro|USD|%)|(?:kwo[tc]|cen|czynsz|wynagrodzeni|opłat)\\p{L}*[^\\n]{0,80}(?:${BLANK}|\\[|\\d)`, "iu");
const DATED = /\d{4}|⬛|●|\[[^\]]*dat|\.{4,}|…{2,}|_{3,}/iu;
const COMPANY = /(?<!\p{L})(?:sp(?:\.|ółk\p{L}*)\s*z\s*o\.?\s*o|S\.\s?A\.|spółk\p{L}*\s+akcyjn|sp\.\s?[jk]\.)/iu;
const NOTARY = /akt\p{L}*\s+notarialn|notariusz/iu;
const CERTIFIED = /podpis\p{L}*\s+notarialnie\s+poświadczon|notarialn\p{L}*\s+poświadczon/iu;
const PLOT = /nieruchomoś|lokal\p{L}*\s+(?:mieszkaln|użytkow|stanowiąc)|odrębn\p{L}*\s+własnoś|użytkowani\p{L}*\s+wieczyst|działk|księg\p{L}*\s+wieczyst/iu;
const has = (doc: Doc, pattern: RegExp): boolean => pattern.test(doc.whole);

/** Both parties sign on their own lines or under their role names. */
const SIGN_ROLES = /^(?:[|\s_.…-]*(?:Zamawiając|Wykonawc|Wynajmując|Najemc|Sprzedając|Sprzedawc|Kupując|Zleceniodawc|Zleceniobiorc|Pożyczkodawc|Pożyczkobiorc|Pracodawc|Pracownik|Licencjodawc|Licencjobiorc|Darczyńc|Obdarowan|Poręczyciel|Wierzyciel|Dłużnik|Administrator|Procesor|Podmiot\s+przetwarzając|Usługodawc|Usługobiorc|Zlecając|Wydzierżawiając|Dzierżawc|Strona|Przyjmując|Zbywc|Nabywc|Cedent|Cesjonariusz|Finansując|Korzystając|Twórc|Autor|Ujawniając|Otrzymując|Udostępniając|Odbiorc|Inwestor|Podwykonawc|Wspólni|Partner|Franczyzodawc|Franczyzobiorc|Agent|Dając)\p{L}*[^\p{L}\n]*){1,3}/u;
// "ZAMAWIAJĄCY: ________": a party's name or role with the place to sign, on its line.
const SIGN_LINE = /^[|\s*]*\p{Lu}[^\n|]{0,60}?[:|\s]\s*(?:_{5,}|\.{5,}|…{2,})[|\s*_.…]*$/u;
function contractSigned(doc: Doc): boolean {
  const lines = doc.body.split("\n").filter((line) => line !== "");
  // The parties sign under the last paragraph; the attachments written out after them may run for pages, and the contract
  // with its two signature lines was told it had none (live contract 2027-01-01).
  const last = lines.findLastIndex((line) => /^[\s*#]*§\s*\d+/u.test(line));
  if (last >= 0 && lines.slice(last).some((line) => SIGN_LINE.test(line))) return true;
  return signed(doc.body) || /podpis(?:y|ano)?\s+(?:stron|:)|(?:…|\.{3}|_){4,}/iu.test(lines.slice(-40).join("\n")) || lines.slice(-20).some((line) => line.length <= 90 && SIGN_ROLES.test(line));
}

const contract = (basis: string, subject: RegExp, subjectName: string, price: string | null) => (doc: Doc, need: Need): void => {
  need((doc.whole.slice(0, 4_000).match(PARTY_ID) ?? []).length >= 2, "oznaczenie obu stron (imię i nazwisko z adresem albo firma, siedziba, numer rejestru)", basis);
  if (COMPANY.test(doc.whole.slice(0, 4_000))) need(/reprezentowan|działając|(?<!\p{L})przez\s*:|prokurent|prezes|członk\p{L}*\s+zarządu|pełnomocnik/iu.test(doc.whole.slice(0, 4_000)) || /(?:wspólnikiem|udział\p{L}*\s+w)\s/iu.test(doc.whole.slice(0, 4_000)), "kto podpisuje za spółkę i na jakiej podstawie", "art. 205 § 1 i art. 373 § 1 KSH");
  need(subject.test(doc.body), subjectName, basis);
  if (price) need(MONEY.test(doc.body) || /nieodpłatn|bezpłatn/iu.test(doc.body), price, basis);
  need(DATED.test(doc.whole.slice(0, 1_500)) || DATED.test(doc.body.slice(-600)), "data zawarcia umowy", "potrzebna do ustalenia skutków umowy");
  need(contractSigned(doc), SIGNATURE, "art. 78 § 1 KC");
};

const collective = (need: Need, form: (given: boolean, note: string) => void, doc: Doc): void => {
  need(/w(?:chodzi|ejdzie|ejści\p{L}*)\s+w\s+życie/iu.test(doc.body), "data lub termin wejścia w życie", "art. 104³ § 1, art. 77² § 6 KP");
  form(/związk\p{L}*\s+zawodow|organizacj\p{L}*\s+związkow|przedstawiciel\p{L}*\s+(?:pracownik|załog)/iu.test(doc.body), "jeśli działa związek zawodowy, treść trzeba z nim uzgodnić");
};

const RULES: Rule[] = [
  // Statements first: their titles are the narrowest.
  {
    kind: "testament", title: /^(?:mój\s+)?testament(?!\p{L}|\s+(?:nie|jest|może|własnoręczny\s+(?:jest|musi)))/iu, shape: "STATEMENT", words: /powołuję|zapisuję|rozrządzam/iu,
    check: (doc, need, form) => {
      need(DATED.test(doc.whole), "data testamentu", "art. 949 § 1 KC");
      need(signed(doc.body), SIGNATURE, "art. 949 § 1 KC");
      form(/pism\p{L}*\s+ręczn|odręczn|przepis\p{L}*\s+ręczn|własnoręcznie\s+(?:napis|spisa|sporządz)/iu.test(doc.whole) || NOTARY.test(doc.whole), "testament własnoręczny trzeba w całości napisać ręcznie, podpisać i datować; wydruk z podpisem jest nieważny (art. 949 KC). Ten tekst służy do przepisania albo do aktu notarialnego");
    }
  },
  {
    kind: "prokura", title: /^(?:udzielenie\s+)?prokur[ayę](?!\p{L})/iu, shape: "STATEMENT", words: /udziela(?:m|my)(?!\p{L})|udziela\s+(?:się\s+)?prokury/iu,
    check: (doc, need, form) => {
      need(/samoistn|oddzieln|łączn|oddziałow/iu.test(doc.whole), "rodzaj prokury (samoistna, łączna, oddziałowa)", "do wpisu w rejestrze");
      need(signed(doc.body), SIGNATURE, "art. 109² § 1 KC (forma pisemna pod rygorem nieważności)");
      form(/rejestr|KRS|CEIDG/iu.test(doc.body), "prokurę zgłasza się do rejestru przedsiębiorców");
    }
  },
  {
    kind: "pełnomocnictwo", title: /^pełnomocnictwo(?!\p{L})/iu, shape: "STATEMENT", words: /(?:udziela|upoważnia|umocowuj|ustanawia)(?:m|my|ę|emy)(?!\p{L})/iu,
    check: (doc, need, form) => {
      need((doc.whole.match(PARTY_ID) ?? []).length >= 2 || /(?:mocodawc|pełnomocnik)\p{L}*\s*:/iu.test(doc.whole), "dane mocodawcy i pełnomocnika", "art. 98, 99 KC");
      need(/(?:udziela|upoważnia|umocow|ustanawia)\p{L}*[^]{0,900}?\sdo\s+(?:\p{L}|\n|:)|w\s+zakresie|obejmuje|w\s+sprawie/iu.test(doc.body), "zakres umocowania", "art. 98 KC");
      need(DATED.test(doc.whole), "data udzielenia", "potrzebna do ustalenia umocowania");
      need(signed(doc.body), "podpis mocodawcy", "art. 99 § 2 KC");
      if (/(?:sprzeda|zby|kup|naby|przenies|darow|ustanowi)\p{L}*[^.\n]{0,120}(?:nieruchomoś|lokal\p{L}*\s+mieszkaln|działk)/iu.test(doc.body)) form(NOTARY.test(doc.whole), "pełnomocnictwo do zbycia lub nabycia nieruchomości wymaga aktu notarialnego (art. 99 § 1 w zw. z art. 158 KC)");
    }
  },
  {
    kind: "wypowiedzenie lub odstąpienie", title: /^(?:oświadczenie\s+o\s+)?(?:wypowiedzeni|odstąpieni|rozwiązani)[eau]?\s+(?:od\s+)?umowy(?!\s+o\s+pracę)/iu, shape: "STATEMENT", words: /(?:wypowiada|oświadcza)(?:m|my)(?!\p{L})|(?:odstępuj|rozwiązuj)(?:ę|emy)(?!\p{L})/iu,
    check: (doc, need, form) => {
      need(/umow\p{L}*[^\n]{0,200}?(?:\d{4}|⬛|\[|nr)/iu.test(doc.whole), "oznaczenie umowy (data lub numer)", "art. 77 KC");
      if (/^(?:oświadczenie\s+o\s+)?wypowiedz/iu.test(doc.title)) {
        need(/okres\p{L}*\s+wypowiedzeni|termin\p{L}*\s+wypowiedzeni|ze\s+skutkiem|(?<!\p{L})na\s+(?:dzień|koniec)|natychmiast|bez\s+zachowania/iu.test(doc.body), "termin wypowiedzenia lub dzień rozwiązania umowy", "przepis lub umowa o wypowiedzeniu");
        // The landlord of a flat ends the lease only in writing and with a reason.
        if (/(?:jako|działając[^\n]{0,30})\s*wynajmując|właściciel\p{L}*\s+lokalu|11\s+ust\.\s+[1-8][^\n]{0,60}(?:lokator|u\.o\.p\.l)/iu.test(doc.whole) && /lokal\p{L}*\s+mieszkaln|mieszkani|lokator/iu.test(doc.whole)) need(/przyczyn|powod(?:em|u)|ponieważ|z\s+uwagi|zaległ|gdyż/iu.test(doc.body), "przyczyna wypowiedzenia", "art. 11 ust. 1 ustawy o ochronie praw lokatorów");
      }
      need(signed(doc.body), SIGNATURE, "forma pisemna lub dokumentowa, art. 77 § 2 KC");
    }
  },
  {
    kind: "reklamacja", title: /^reklamacja(?!\p{L})/iu, shape: "STATEMENT", words: /(?:żąda|domaga|składa|reklamuj)(?:m|my|ę|emy)(?!\p{L})|(?:wnosz|prosz)(?:ę|imy)/iu,
    check: (doc, need) => {
      need(DATED.test(doc.body), "data zakupu lub umowy", "art. 43c–43d ustawy o prawach konsumenta");
      need(/wad|niezgodn|uszkodz|nie\s+działa|usterk|awari|przesta/iu.test(doc.body), "opis wady lub niezgodności z umową", "art. 43d ust. 1 ustawy o prawach konsumenta");
      need(/napraw|wymian|wymien|obniż|odst[ęą]p|zwrot|uznani/iu.test(doc.body), "żądanie (naprawa, wymiana, obniżenie ceny, odstąpienie)", "art. 43d i 43e ustawy o prawach konsumenta");
    }
  },
  {
    kind: "wezwanie do zapłaty", title: /^(?:ostateczne\s+|przedsądowe\s+|ostateczne\s+przedsądowe\s+)?wezwanie\s+do\s+zapłaty/iu, shape: "STATEMENT", words: /wzywa(?:m|my)(?!\p{L})/iu,
    check: (doc, need) => {
      need(MONEY.test(doc.body), "kwota do zapłaty", "art. 455 KC");
      need(/w\s+(?:\p{L}+\s+){0,2}terminie|do\s+dnia|w\s+ciągu|niezwłocznie|(?<!\p{L})dni(?!\p{L})/iu.test(doc.body), "termin zapłaty", "art. 455 KC");
      need(/umow|stosunk\p{L}*\s+(?:pracy|prawn)|wynagrodzeni|należność\s+(?:wynika|powstała)|faktur|rachun\p{L}*\s+nr|pożyczk|najm|wyrok|tytuł|szkod|z\s+tytułu|z\s+dnia/iu.test(doc.body), "z czego wynika należność", "art. 455 KC");
      need(/rachun|kont\p{L}*\s+bankow|przelew|gotówk|⬛/iu.test(doc.body), "numer rachunku lub sposób zapłaty", "wskazanie miejsca świadczenia");
    }
  },
  // HR and GDPR.
  {
    kind: "umowa o pracę", title: /^umowa\s+o\s+pracę/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const basis = "art. 29 § 1 KP";
      need((doc.whole.slice(0, 4_000).match(PARTY_ID) ?? []).length >= 2 || /pracodawc[^]{0,600}pracowni/iu.test(doc.whole), "strony umowy i adres siedziby pracodawcy", basis);
      need(/okres\p{L}*\s+próbn|czas\p{L}*\s+(?:nie)?(?:określon|oznaczon)/iu.test(doc.whole), "rodzaj umowy (okres próbny, czas określony, nieokreślony)", basis);
      need(/stanowisk|rodzaj\p{L}*\s+(?:umówionej\s+)?pracy/iu.test(doc.body), "rodzaj pracy", basis);
      need(/miejsc\p{L}*\s+(?:wykonywania\s+|świadczenia\s+)?pracy|miejscem\s+pracy/iu.test(doc.body), "miejsce lub miejsca wykonywania pracy", basis);
      need(/wynagrodzeni/iu.test(doc.body) && MONEY.test(doc.body), "wynagrodzenie ze składnikami", basis);
      need(/wymiar\p{L}*\s+(?:czasu\s+pracy|etatu)|pełn\p{L}*\s+(?:etat|wymiar)|etatu/iu.test(doc.body), "wymiar czasu pracy", basis);
      need(/rozpocz[ęy]\p{L}*\s+(?:pracy|wykonywania)|rozpoczni/iu.test(doc.body), "dzień rozpoczęcia pracy", basis);
      need(contractSigned(doc), SIGNATURE, "art. 29 § 2 KP");
    }
  },
  {
    kind: "zakaz konkurencji pracownika", title: /^umowa\s+o\s+zakazie\s+konkurencji/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      need((doc.whole.slice(0, 4_000).match(PARTY_ID) ?? []).length >= 2 || /pracodawc[^]{0,600}pracowni/iu.test(doc.whole), "strony umowy", "art. 101¹ KP");
      if (/po\s+(?:ustaniu|rozwiązaniu|zakończeniu)/iu.test(doc.body) && /pracowni|pracodawc/iu.test(doc.whole)) {
        need(/(?:przez\s+okres|okres\p{L}*|w\s+ciągu)[^\n]{0,80}(?:miesi|rok|lat|⬛|\[)/iu.test(doc.body), "okres obowiązywania zakazu", "art. 101² § 1 KP");
        need(/odszkodowani/iu.test(doc.body) && !/nie\s+(?:przysługuje|należy\s+się|otrzym\p{L}*|będzie\s+wypłac\p{L}*)[^.\n]{0,60}odszkodowani|bez\s+(?:prawa\s+do\s+)?odszkodowani|odszkodowani\p{L}*\s+nie\s+(?:przysługuje|należy)/iu.test(doc.body), "wysokość odszkodowania (co najmniej 25% wynagrodzenia)", "art. 101² § 1 i 3 KP");
      }
      need(contractSigned(doc), SIGNATURE, "art. 101³ KP (forma pisemna pod rygorem nieważności)");
    }
  },
  {
    kind: "powierzenie przetwarzania danych", title: /^umowa\s+(?:o\s+)?powierzeni[ae]\s+(?:do\s+)?przetwarzani|^umowa\s+powierzenia/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const b = "art. 28 ust. 3 RODO";
      need(/czas\p{L}*\s+(?:trwania|przetwarzani|obowiązywani)|okres/iu.test(doc.body), "czas trwania przetwarzania", b);
      need(/charakter/iu.test(doc.body) && /(?<!\p{L})cel/iu.test(doc.body), "charakter i cel przetwarzania", b);
      need(/(?:rodzaj|kategori)\p{L}*\s+(?:powierzonych\s+)?danych|dane\s+(?:zwykłe|kontaktowe|identyfikacyjne)/iu.test(doc.body), "rodzaj danych osobowych", b);
      need(/kategori\p{L}*\s+osób|osób,?\s+których\s+dane/iu.test(doc.body), "kategorie osób, których dane dotyczą", b);
      need(/polecen/iu.test(doc.body), "przetwarzanie tylko na udokumentowane polecenie administratora", `${b} lit. a`);
      need(/tajemnic|poufnoś/iu.test(doc.body), "zobowiązanie osób upoważnionych do tajemnicy", `${b} lit. b`);
      need(/środk\p{L}*\s+(?:techniczn|organizacyjn|bezpieczeństw|ochron)|art\.\s*32/iu.test(doc.body), "środki bezpieczeństwa", `${b} lit. c`);
      need(/podpowierz|dalsz\p{L}*\s+(?:powierz|podmiot|przetwarz)|inn\p{L}*\s+podmiot\p{L}*\s+przetwarz/iu.test(doc.body), "warunki dalszego powierzenia", `${b} lit. d`);
      need(/żąda\p{L}*\s+os[oó]b|praw\p{L}*\s+(?:osób|osoby)|rozdział\p{L}*\s+III/iu.test(doc.body), "pomoc przy żądaniach osób, których dane dotyczą", `${b} lit. e`);
      need(/narusze\p{L}*\s+(?:ochrony|bezpieczeństw|danych)|art\.\s*3[2-6]/iu.test(doc.body), "pomoc administratorowi przy obowiązkach z art. 32–36", `${b} lit. f`);
      need(/usu(?:wa|nię|ną)|zwr(?:aca|óc|ot)/iu.test(doc.body), "usunięcie lub zwrot danych po zakończeniu", `${b} lit. g`);
      need(/audyt|inspekcj|kontrol/iu.test(doc.body), "prawo administratora do audytu", `${b} lit. h`);
      need(contractSigned(doc), SIGNATURE, "art. 28 ust. 9 RODO (forma pisemna lub elektroniczna)");
    }
  },
  {
    kind: "informacja o przetwarzaniu danych", title: /^(?:polityka\s+prywatności|klauzula\s+informacyjna|obowiązek\s+informacyjny|informacja\s+o\s+przetwarzaniu\s+danych)/iu, shape: "STATEMENT", words: /administrator\p{L}*\s+(?:\p{L}+\s+){0,6}(?:jest|są)(?!\p{L})|jesteśmy\s+administrator/iu,
    check: (doc, need) => {
      need(/administrator\p{L}*[^]{0,400}(?:adres|e-?mail|@|siedzib|⬛|\[|kontakt|ul\.)/iu.test(doc.whole), "administrator i jego dane kontaktowe", "art. 13 ust. 1 lit. a RODO");
      need(/(?<!\p{L})cel/iu.test(doc.body) && /podstaw\p{L}*\s+prawn|art\.\s*6/iu.test(doc.body), "cele i podstawa prawna przetwarzania", "art. 13 ust. 1 lit. c RODO");
      need(/odbiorc|przekazyw|udostępni/iu.test(doc.body), "odbiorcy danych", "art. 13 ust. 1 lit. e RODO");
      need(/okres|przechowyw|(?<!\p{L})lat(?!\p{L})/iu.test(doc.body), "okres przechowywania danych", "art. 13 ust. 2 lit. a RODO");
      need(/dostęp/iu.test(doc.body) && /sprostowani/iu.test(doc.body) && /usunięci/iu.test(doc.body), "prawa osoby (dostęp, sprostowanie, usunięcie, ograniczenie, sprzeciw, przenoszenie)", "art. 13 ust. 2 lit. b RODO");
      if (/zgod[aęyz]|6\s+ust\.\s*1\s+lit\.\s*a/iu.test(doc.body)) need(/cofn|wycof/iu.test(doc.body), "prawo do cofnięcia zgody", "art. 13 ust. 2 lit. c RODO");
      need(/skarg/iu.test(doc.body), "prawo skargi do organu nadzorczego", "art. 13 ust. 2 lit. d RODO");
      need(/dobrowoln|obowiązkow|wymog\p{L}*\s+(?:ustawow|umown)|niepodani|warunk\p{L}*\s+zawarcia|konieczne\s+do/iu.test(doc.body), "czy podanie danych jest obowiązkowe i skutki niepodania", "art. 13 ust. 2 lit. e RODO");
    }
  },
  // Regulations.
  {
    kind: "regulamin pracy", title: /^regulamin\s+pracy(?!\p{L}|\s+zdaln)/iu, shape: "ACT",
    check: (doc, need, form) => {
      const b = "art. 104¹ § 1 KP";
      need(/systemy?\s|system\p{L}*\s+(?:i\s+rozkład|czasu)|rozkład\p{L}*\s+czasu|okres\p{L}*\s+rozliczeniow/iu.test(doc.body), "systemy i rozkłady czasu pracy, okresy rozliczeniowe", b);
      need(/por\p{L}+\s+nocn|noc[ny]/iu.test(doc.body), "pora nocna", b);
      need(/wypłat/iu.test(doc.body), "termin, miejsce i czas wypłaty wynagrodzenia", b);
      need(/bezpieczeństw\p{L}*\s+i\s+higien|(?<!\p{L})bhp(?!\p{L})/iu.test(doc.body), "obowiązki BHP i informowanie o ryzyku zawodowym", b);
      need(/potwierdz\p{L}*[^\n]{0,60}(?:obecnoś|przyby)|list\p{L}*\s+obecnoś|usprawiedliwi/iu.test(doc.body), "potwierdzanie obecności i usprawiedliwianie nieobecności", b);
      need(/mobbing/iu.test(doc.body) || /94³a|94\[3a\]/u.test(doc.body), "przeciwdziałanie mobbingowi i dyskryminacji (albo odrębny regulamin)", `${b} pkt 10`);
      need(/upomnieni|nagan|kar\p{L}*\s+porządkow/iu.test(doc.body), "informacja o karach porządkowych", "art. 104¹ § 2 KP");
      collective(need, form, doc);
    }
  },
  {
    kind: "regulamin wynagradzania", title: /^regulamin\s+wynagradzania/iu, shape: "ACT",
    check: (doc, need, form) => {
      need(/stawk|taryfikator|tabel\p{L}*\s+(?:wynagrodz|stawek|zaszeregow)|kategori\p{L}*\s+zaszeregow/iu.test(doc.body), "stawki lub zasady ustalania wynagrodzenia", "art. 77² KP");
      collective(need, form, doc);
    }
  },
  {
    kind: "regulamin ZFŚS", title: /^regulamin\s+(?:korzystania\s+z\s+)?(?:ZFŚS|zakładowego\s+funduszu\s+świadczeń\s+socjalnych)/iu, shape: "ACT",
    check: (doc, need, form) => {
      const b = "art. 8 ust. 1–2 ustawy o ZFŚS";
      need(/sytuacj\p{L}*[^\n]{0,60}(?:życiow|rodzinn|materialn)/iu.test(doc.body), "zależność świadczeń od sytuacji życiowej, rodzinnej i materialnej", b);
      need(/uprawnion/iu.test(doc.body), "osoby uprawnione", b);
      need(/przeznacz|rodzaj\p{L}*\s+(?:świadczeń|działalności)|dofinansowani/iu.test(doc.body), "cele i rodzaje działalności socjalnej", b);
      form(/związk\p{L}*\s+zawodow|organizacj\p{L}*\s+związkow|przedstawiciel|uzgodni/iu.test(doc.body), "treść uzgadnia się ze związkiem zawodowym albo z przedstawicielami pracowników (art. 8 ust. 2 ustawy o ZFŚS)");
    }
  },
  {
    kind: "procedura zgłoszeń wewnętrznych", title: /^(?:regulamin|procedura)\s+(?:dokonywania\s+|przyjmowania\s+)?zgłoszeń\s+(?:wewnętrznych|naruszeń)|^procedura\s+(?:zgłaszania\s+naruszeń|ochrony\s+sygnalist)/iu, shape: "ACT",
    check: (doc, need, form) => {
      const b = "art. 25 ust. 1 ustawy o ochronie sygnalistów";
      need(/przyjmowani/iu.test(doc.body), "podmiot upoważniony do przyjmowania zgłoszeń", b);
      need(/ustn|pisemn|elektroniczn|adres|e-?mail/iu.test(doc.body), "sposoby przekazywania zgłoszeń", b);
      need(/potwierdz[^\n]{0,160}(?:7|siedmiu)\s+dni|(?:7|siedmiu)\s+dni[^\n]{0,160}potwierdz/iu.test(doc.body), "potwierdzenie przyjęcia zgłoszenia w 7 dni", b);
      need(/działa\p{L}*\s+następcz/iu.test(doc.body), "działania następcze", b);
      need(/informacj\p{L}*\s+zwrotn|3\s+miesi|trzech\s+miesi/iu.test(doc.body), "termin informacji zwrotnej (do 3 miesięcy)", b);
      need(/zewnętrzn/iu.test(doc.body), "informacja o zgłoszeniach zewnętrznych", b);
      form(/konsultacj/iu.test(doc.body), "procedurę ustala się po konsultacjach (5–10 dni) i wchodzi ona w życie po 7 dniach od ogłoszenia (art. 24 tej ustawy)");
    }
  },
  {
    kind: "regulamin usług elektronicznych", title: /^regulamin\s+(?:sklepu(?:\s+internetowego)?|serwisu|portalu|platformy|aplikacji|strony|świadczenia\s+usług|usług\p{L}*\s+(?:elektroniczn|drogą)|newslettera|konta)/iu, shape: "ACT",
    check: (doc, need, form) => {
      const b = "art. 8 ust. 3 ustawy o świadczeniu usług drogą elektroniczną";
      need(/(?<!\p{L})(?:NIP|KRS|REGON|CEIDG)(?!\p{L})|⬛/u.test(doc.whole) && (ADDRESS.test(doc.whole) || /@|e-?mail/iu.test(doc.whole)), "dane usługodawcy (nazwa, adres, adres elektroniczny, rejestr)", "art. 5 tej ustawy");
      need(/rodzaj\p{L}*[^\n]{0,60}usług|usług\p{L}*\s+(?:polega|obejmuj|dostępn)|świadczy[^\n]{0,80}usług|(?:aplikacj|serwis|sklep|portal|platform|konto|kont[ae])\p{L}*\s+(?:umożliwia|pozwala|służy)|usługi?\s+(?:i\s|\p{L}+\s*:)|usług\p{L}*[^\n]{0,80}:$|usług\p{L}*\s+świadczon/imu.test(doc.body), "rodzaje i zakres usług", b);
      need(/wymaga\p{L}*\s+techniczn|przeglądark|system\p{L}*\s+(?:operacyjn|Android|iOS|Windows)|(?:dostęp|połączeni)\p{L}*\s+(?:do|z)\s+(?:sieci|internet)|systemem?\s+teleinformatyczn/iu.test(doc.body), "wymagania techniczne", b);
      need(/bezprawn|(?:sprzeczn|niezgodn)\p{L}*\s+z\s+praw|narusza\p{L}*\s+praw/iu.test(doc.body), "zakaz dostarczania treści bezprawnych", b);
      need(/(?:zawar|zawier|rozwiąz|wypowied)/iu.test(doc.body), "warunki zawierania i rozwiązywania umów", b);
      need(/reklamac|(?:zastrzeże|uwag|skarg)\p{L}*[^\n]{0,120}(?:zgłasza|zgłosi|rozpatr|odpowia)/iu.test(doc.body), "tryb postępowania reklamacyjnego", b);
      if (/^regulamin\s+sklepu/iu.test(doc.title) || /konsument/iu.test(doc.body)) need(/odst[ąę]p/iu.test(doc.body), "prawo odstąpienia konsumenta od umowy", "art. 12 i 27 ustawy o prawach konsumenta");
      form(/nieodpłatn|udostępni|pobra|utrwal|zapisa/iu.test(doc.body), "regulamin udostępnia się nieodpłatnie przed zawarciem umowy, tak by dało się go zapisać; nieudostępniony nie wiąże (art. 8 ust. 1–2 tej ustawy)");
    }
  },
  {
    kind: "weksel", title: /^weksel(?!\p{L}|\s+(?:jest|nie|może|musi))/iu, shape: "STATEMENT", words: /zapłac/iu,
    check: (doc, need) => {
      const b = "art. 1 i 101 Prawa wekslowego";
      need(/weks(?:el|l)/iu.test(doc.body), "słowo „weksel” w samym tekście dokumentu", b);
      need(MONEY.test(doc.body), "oznaczona suma pieniężna", b);
      need(/dnia|termin|okazani|płatn/iu.test(doc.body), "termin płatności", b);
      need(/[Pp]łatn\p{L}*[^\n]{0,30}\s(?:w|we)\s+\p{Lu}|miejsc\p{L}*\s+płatności|domicyl/u.test(doc.body), "miejsce płatności", b);
      need(/na\s+(?:zlecenie|rzecz)/iu.test(doc.body), "na czyje zlecenie lub rzecz ma nastąpić zapłata", b);
      need(DATED.test(doc.whole), "data i miejsce wystawienia", b);
      need(signed(doc.body), "podpis wystawcy", b);
    }
  },
  {
    kind: "świadectwo pracy", title: /^świadectwo\s+pracy/iu, shape: "STATEMENT", words: /zatrudnion|stosun\p{L}*\s+pracy/iu,
    check: (doc, need) => {
      const b = "art. 97 § 2 KP";
      need(/(?<!\p{L})od[^\n]{0,60}(?<!\p{L})do(?!\p{L})/iu.test(doc.body), "okres pracy", b);
      need(/stanowisk|rodzaj\p{L}*\s+(?:wykonywanej\s+)?pracy/iu.test(doc.body), "rodzaj pracy i stanowiska", b);
      need(/rozwiązan|wygaś|wypowiedzeni|porozumieni/iu.test(doc.body), "tryb rozwiązania albo wygaśnięcia stosunku pracy", b);
      need(/urlop/iu.test(doc.body), "wykorzystany urlop i inne dane do uprawnień", `${b} i rozporządzenie o świadectwie pracy`);
      need(signed(doc.body), SIGNATURE, "rozporządzenie o świadectwie pracy");
    }
  },
  {
    kind: "informacja o warunkach zatrudnienia", title: /^informacja\s+o\s+(?:\p{L}+\s+)?warunkach\s+zatrudnienia/iu, shape: "STATEMENT", words: /pracownik|czas\p{L}*\s+pracy/iu,
    check: (doc, need) => {
      const b = "art. 29 § 3 KP";
      need(/norm\p{L}*\s+czasu\s+pracy|wymiar\p{L}*\s+czasu\s+pracy/iu.test(doc.body), "dobowa i tygodniowa norma oraz wymiar czasu pracy", b);
      need(/przerw/iu.test(doc.body), "przerwy w pracy", b);
      need(/odpoczyn/iu.test(doc.body), "odpoczynek dobowy i tygodniowy", b);
      need(/nadgodzin|godzin\p{L}*\s+nadliczbow/iu.test(doc.body), "praca w godzinach nadliczbowych", b);
      need(/urlop/iu.test(doc.body), "wymiar płatnego urlopu", b);
      need(/wypowiedzeni|rozwiązani/iu.test(doc.body), "zasady rozwiązania stosunku pracy", b);
      need(/szkole/iu.test(doc.body), "prawo do szkoleń, jeśli pracodawca je zapewnia", b);
    }
  },
  {
    kind: "zgoda na przetwarzanie danych", title: /^zgoda\s+na\s+przetwarzanie/iu, shape: "STATEMENT", words: /zgod/iu,
    check: (doc, need) => {
      need(/(?:przez|administrator)/iu.test(doc.body), "administrator, któremu udziela się zgody", "art. 7 ust. 1 RODO");
      need(/cel|w\s+związku|aby|żeby/iu.test(doc.body), "cel przetwarzania", "art. 6 ust. 1 lit. a RODO");
      need(/wycofa|cofn/iu.test(doc.body), "informacja o prawie wycofania zgody", "art. 7 ust. 3 RODO");
    }
  },
  {
    kind: "rejestr czynności przetwarzania", title: /^rejestr\s+(?:kategorii\s+)?czynności\s+przetwarzania/iu, shape: "STATEMENT", words: /przetwarza|dan\p{L}+|administrator/iu,
    check: (doc, need) => {
      const processor = /kategorii/iu.test(doc.title);
      const b = processor ? "art. 30 ust. 2 RODO" : "art. 30 ust. 1 RODO";
      need(/administrator/iu.test(doc.body) && (/@|tel|adres|ul\./iu.test(doc.body) || /⬛/u.test(doc.body)), "nazwa i dane kontaktowe administratora", b);
      if (!processor) {
        need(/cel/iu.test(doc.body), "cele przetwarzania", b);
        need(/kategori\p{L}*\s+(?:osób|danych)/iu.test(doc.body), "kategorie osób i danych", b);
        need(/odbiorc/iu.test(doc.body), "kategorie odbiorców", b);
        need(/termin|okres|usuni/iu.test(doc.body), "planowane terminy usunięcia danych", b);
      }
      need(/środk\p{L}*[^\n]{0,60}(?:bezpiecz|techniczn|organizacyjn)|zabezpiecz|szyfrow/iu.test(doc.body), "opis środków bezpieczeństwa", b);
    }
  },
  {
    kind: "zgłoszenie naruszenia ochrony danych", title: /^zgłoszenie\s+naruszenia\s+(?:ochrony\s+)?danych/iu, shape: "STATEMENT", words: /naruszeni/iu,
    check: (doc, need) => {
      const b = "art. 33 ust. 3 RODO";
      need(/kategori|liczb|osób/iu.test(doc.body), "charakter naruszenia, kategorie i liczba osób oraz wpisów", b);
      need(/inspektor|kontakt|@/iu.test(doc.body), "inspektor ochrony danych lub punkt kontaktowy", b);
      need(/konsekwencj|skut/iu.test(doc.body), "możliwe konsekwencje naruszenia", b);
      need(/środk|zaradz|zablokowa|zmieni\p{L}*\s+hasł/iu.test(doc.body), "środki zastosowane lub proponowane", b);
      need(DATED.test(doc.body), "data stwierdzenia naruszenia (termin 72 godzin)", "art. 33 ust. 1 RODO");
    }
  },
  {
    kind: "upoważnienie do przetwarzania danych", title: /^upoważnienie(?!\p{L})/iu, shape: "STATEMENT", words: /upoważnia(?:m|my|\s)/iu,
    check: (doc, need) => {
      need((doc.whole.match(PARTY_ID) ?? []).length >= 1 || /pan\p{L}*\s+\p{Lu}|imię/iu.test(doc.body), "osoba upoważniona", "art. 29 RODO albo art. 98 KC");
      need(/(?<!\p{L})do\s+\p{L}|w\s+zakresie/iu.test(doc.body), "zakres upoważnienia", "art. 29 RODO albo art. 98 KC");
      need(signed(doc.body), SIGNATURE, "do wykazania upoważnienia");
    }
  },
  {
    kind: "protokół posiedzenia organu spółki", title: /^protokół\s+(?:nr\s+\S+\s+)?(?:z\s+)?posiedzenia\s+(?:zarządu|rady)/iu, shape: "STATEMENT", words: /uchwał|porząd|obecn/iu,
    check: (doc, need) => {
      const board = /rady/iu.test(doc.title);
      const b = board ? "art. 222 KSH" : "art. 208 § 5 KSH";
      need(/zawiadomi|zaprosz|zwoła/iu.test(doc.body), "zawiadomienie wszystkich członków o posiedzeniu", b);
      need(/obecn|uczestnic/iu.test(doc.body), board ? "obecni i kworum (co najmniej połowa członków)" : "obecni członkowie zarządu", b);
      need(/głos|jednogłośn|jednomyśln/iu.test(doc.body), "wynik głosowania", b);
      need(DATED.test(doc.whole), "data posiedzenia", b);
      need(signed(doc.body), SIGNATURE, "umowa spółki lub regulamin organu");
    }
  },
  {
    kind: "protokół odbioru lub przekazania", title: /^protokół\s+(?:\p{L}+\s+){0,2}(?:zdawczo|odbioru|przekazania)/iu, shape: "STATEMENT", words: /przekaza(?:no|ł|li)|przekazuj|odebra|odbiera|wydan|wydał/iu,
    check: (doc, need) => {
      const b = "dla celów dowodowych; ustawa nie zastrzega formy";
      need(DATED.test(doc.whole), "data odbioru", b);
      need(/stan|wad|usterk|uwag|zastrzeże|licznik/iu.test(doc.body), "stan rzeczy, wady lub zastrzeżenia", b);
      need(contractSigned(doc), "podpisy przekazującego i odbierającego", b);
    }
  },
  {
    kind: "oferta", title: /^oferta(?!\p{L})/iu, shape: "STATEMENT", words: /oferuj(?:ę|emy|e\s)|(?:składa|przedstawia)(?:m|my)[^\n]{0,40}ofert/iu,
    check: (doc, need) => {
      need(MONEY.test(doc.body), "cena lub sposób jej ustalenia", "art. 66 § 1 KC (istotne postanowienia umowy)");
      need((doc.whole.match(PARTY_ID) ?? []).length >= 1 || /@|tel\./iu.test(doc.whole), "kto składa ofertę", "art. 66 § 1 KC");
    }
  },
  {
    kind: "odpowiedź na reklamację", title: /^odpowiedź\s+na\s+reklamację/iu, shape: "STATEMENT", words: /reklamacj/iu,
    check: (doc, need, form) => {
      need(/uznaj|uznan|uwzględni|odrzuc|odmaw|odmow|nie\s+(?:znajd|zasługuj)/iu.test(doc.body), "rozstrzygnięcie reklamacji", "art. 7a ustawy o prawach konsumenta");
      form(/trwał\p{L}*\s+nośnik|papier|e-?mail|(?<!\p{L})list/iu.test(doc.whole), "odpowiedź trzeba przekazać konsumentowi na papierze lub trwałym nośniku w 14 dni od otrzymania reklamacji; po terminie reklamację uważa się za uznaną (art. 7a ustawy o prawach konsumenta)");
    }
  },
  {
    kind: "zawiadomienie o przelewie wierzytelności", title: /^zawiadomienie\s+o\s+(?:cesji|przelewie)/iu, shape: "STATEMENT", words: /cesj|przela|przele|naby/iu,
    check: (doc, need) => {
      need(/umow|faktur|tytuł/iu.test(doc.body), "oznaczenie wierzytelności", "art. 512 KC");
      need(/nabywc|cesjonariusz|na\s+rzecz/iu.test(doc.body), "nabywca wierzytelności", "art. 512 KC");
      need(/rachun/iu.test(doc.body) || /⬛/u.test(doc.body), "rachunek do zapłaty", "do prawidłowej zapłaty nabywcy");
      need(signed(doc.body), "podpis zbywcy (zawiadamia zbywca)", "art. 512 KC");
    }
  },
  {
    kind: "wezwanie do wykonania lub zaniechania", title: /^(?:\p{L}+\s+)?wezwanie\s+do\s+(?!zapłaty)/iu, shape: "STATEMENT", words: /wzywa(?:m|my)(?!\p{L})/iu,
    check: (doc, need) => {
      const b = "do wykazania żądania i jego terminu; art. 455 KC";
      need(/w\s+(?:\p{L}+\s+){0,2}terminie|do\s+dnia|w\s+ciągu|niezwłocznie|natychmiast|(?<!\p{L})dni(?!\p{L})/iu.test(doc.body), "termin wykonania", b);
      need(/umow|art\.|ustaw|praw|narusz/iu.test(doc.body), "podstawa żądania", b);
      need(signed(doc.body), SIGNATURE, b);
    }
  },
  {
    kind: "oświadczenie o sankcji kredytu darmowego", title: /^oświadczenie[^\n]{0,60}(?:kredytu\s+darmowego|art\.?\s*45)/iu, shape: "STATEMENT", words: /oświadcza(?:m|my)|korzysta/iu,
    check: (doc, need) => {
      const b = "art. 45 ust. 1 ustawy o kredycie konsumenckim";
      need(/umow\p{L}*[^\n]{0,200}?(?:\d{4}|⬛|\[|nr)/iu.test(doc.whole), "oznaczenie umowy kredytu", b);
      need(/art\.\s*(?:29|30|31|32|33|36)|narusz/iu.test(doc.body), "wskazane naruszenie kredytodawcy", b);
      need(signed(doc.body), "własnoręczny podpis (oświadczenie pisemne)", b);
    }
  },
  {
    kind: "ogólne warunki ubezpieczenia", title: /^ogólne\s+warunki\s+(?:\p{L}+\s+){0,3}ubezpiecze/iu, shape: "ACT",
    check: (doc, need) => {
      const b = "art. 16 ustawy o działalności ubezpieczeniowej i reasekuracyjnej";
      need(/przedmiot\p{L}*\s+(?:i\s+\p{L}+\s+)?ubezpieczeni|rodzaj\p{L}*\s+ubezpieczeni/iu.test(doc.body), "rodzaj i przedmiot ubezpieczenia", b);
      need(/obowiąz/iu.test(doc.body), "prawa i obowiązki stron", b);
      need(/zakres\p{L}*\s+(?:odpowiedzialności|ubezpieczenia|ochrony)|odpowiedzialnoś/iu.test(doc.body), "zakres odpowiedzialności zakładu ubezpieczeń", b);
      need(/składk/iu.test(doc.body), "sposób ustalania i opłacania składki", b);
      need(/odstąpi/iu.test(doc.body), "termin i sposób odstąpienia od umowy", b);
    }
  },
  {
    kind: "zasady pracy zdalnej", title: /^(?:regulamin|porozumienie|zasady)\s+(?:\p{L}+\s+){0,5}pracy\s+zdalnej/iu, shape: "ACT",
    check: (doc, need, form) => {
      const b = "art. 67²⁰ § 6 KP";
      need(/grup\p{L}*|stanowisk/iu.test(doc.body), "grupy pracowników objętych pracą zdalną", b);
      need(/koszt/iu.test(doc.body), "zasady pokrywania kosztów", b);
      need(/ekwiwalent|ryczałt/iu.test(doc.body), "zasady ustalania ekwiwalentu lub ryczałtu", b);
      need(/porozumiewani|komunik|kontakt|obecnoś/iu.test(doc.body), "zasady porozumiewania się i potwierdzania obecności", b);
      need(/kontrol/iu.test(doc.body), "zasady kontroli pracy, BHP i ochrony informacji", b);
      need(/instalacj|serwis|konserwacj|inwentaryzacj/iu.test(doc.body), "instalacja, konserwacja i serwis narzędzi pracy", b);
      form(/związk\p{L}*\s+zawodow|organizacj\p{L}*\s+związkow|przedstawiciel\p{L}*\s+(?:pracownik|załog)/iu.test(doc.body), "zasady ustala się w porozumieniu ze związkiem zawodowym, a bez związku w regulaminie po konsultacji z przedstawicielami pracowników (art. 67²⁰ KP)");
    }
  },
  {
    kind: "wypowiedzenie zmieniające", title: /^wypowiedzenie\s+(?:zmieniające|(?:\p{L}+\s+){0,2}warunków)/iu, shape: "STATEMENT", words: /wypowiada(?:m|my)(?!\p{L})|propon/iu,
    check: (doc, need) => {
      need(/propon|nowe\s+warunki/iu.test(doc.body), "proponowane nowe warunki", "art. 42 § 2 KP");
      need(/okres\p{L}*\s+wypowiedzeni/iu.test(doc.body), "okres wypowiedzenia", "art. 42 § 1 i 3 KP");
      need(/przyczyn|powod(?:em|u)|ponieważ|z\s+uwagi|gdyż/iu.test(doc.body), "przyczyna wypowiedzenia", "art. 30 § 4 w zw. z art. 42 § 1 KP");
      need(/połow/iu.test(doc.body), "pouczenie, że odmowę składa się do połowy okresu wypowiedzenia", "art. 42 § 3 KP");
      need(/sąd\p{L}*/iu.test(doc.body), "pouczenie o odwołaniu do sądu pracy", "art. 30 § 5 w zw. z art. 42 § 1 KP");
      need(signed(doc.body), SIGNATURE, "art. 30 § 3 w zw. z art. 42 § 1 KP");
    }
  },
  {
    kind: "oświadczenie o potrąceniu", title: /^(?:oświadczenie\s+o\s+potrąceniu|potrącenie\s+wierzytelności)/iu, shape: "STATEMENT", words: /potrąca(?:m|my)|dokonuj(?:ę|emy)\s+potrącenia|oświadcza(?:m|my)/iu,
    check: (doc, need) => {
      need((doc.body.match(/\d\s*(?:zł|PLN|EUR|euro|USD)|⬛|●/giu) ?? []).length >= 2, "kwoty obu wierzytelności", "art. 498 § 1–2 KC");
      need(/wymagaln|termin\p{L}*\s+(?:płatności|zapłaty)/iu.test(doc.body), "wymagalność wierzytelności", "art. 498 § 1 KC");
      need(signed(doc.body), SIGNATURE, "do wykazania złożenia oświadczenia, art. 499 KC");
    }
  },
  {
    kind: "uchylenie się od skutków oświadczenia", title: /^(?:oświadczenie\s+o\s+)?uchyleni[eu]\s+się\s+od\s+skutków/iu, shape: "STATEMENT", words: /uchyla(?:m|my)(?!\p{L})/iu,
    check: (doc, need) => {
      need(/błęd|błąd|podstęp|groźb/iu.test(doc.body), "błąd, podstęp albo groźba", "art. 84–88 KC");
      need(DATED.test(doc.body), "data oświadczenia i wykrycia błędu", "art. 88 § 2 KC (rok)");
      need(signed(doc.body), SIGNATURE, "art. 88 § 1 KC (na piśmie)");
    }
  },
  {
    kind: "statut", title: /^statut(?!\p{L}|\s+(?:jest|nie|może|musi))/iu, shape: "ACT",
    check: (doc, need, form) => {
      const name = `${doc.title}\n${doc.whole.slice(0, 1_500)}`;
      const shares = /komandytowo-akcyjn|S\.K\.A/iu.test(name);
      if (shares || /akcyjn|S\.\s?A\./iu.test(name)) {
        const b = shares ? "art. 130 KSH" : "art. 304 § 1 KSH";
        need(/siedzib/iu.test(doc.body) && /firm|nazw/iu.test(doc.body), "firma i siedziba spółki", b);
        need(/przedmiot\p{L}*\s+(?:przeważającej\s+)?działalności/iu.test(doc.body), "przedmiot działalności", b);
        need(/kapitał\p{L}*\s+zakładow/iu.test(doc.body), "wysokość kapitału zakładowego", b);
        need(/wartoś\p{L}*\s+nominaln|nominaln\p{L}*\s+wartoś/iu.test(doc.body), "wartość nominalna i liczba akcji", b);
        if (shares) need(/komplementariusz/iu.test(doc.body), "komplementariusze i ich wkłady", b);
        else {
          need(/wpłac/iu.test(doc.body), "kwota wpłacona na kapitał przed zarejestrowaniem", b);
          need(/założyciel/iu.test(doc.body), "założyciele spółki", b);
          need(/zarząd/iu.test(doc.body) && /rad\p{L}*\s+nadzorcz/iu.test(doc.body), "liczba członków zarządu i rady nadzorczej", b);
        }
        form(NOTARY.test(doc.whole), `statut wymaga aktu notarialnego (${shares ? "art. 131" : "art. 301 § 2"} KSH)`);
      } else if (/fundacj/iu.test(name)) {
        const b = "art. 5 ust. 1 ustawy o fundacjach";
        need(/siedzib/iu.test(doc.body), "siedziba fundacji", b);
        need(/majątk|majątek|fundusz/iu.test(doc.body), "majątek fundacji", b);
        need(/cel/iu.test(doc.body), "cele, zasady, formy i zakres działalności", b);
        need(/zarząd/iu.test(doc.body) && /powoł|wybier|wybór/iu.test(doc.body), "skład i sposób powoływania zarządu", b);
      } else if (/spółdzieln/iu.test(name)) {
        const b = "art. 5 § 1 Prawa spółdzielczego";
        need(/siedzib/iu.test(doc.body), "siedziba spółdzielni", b);
        need(/przedmiot\p{L}*\s+(?:\p{L}+\s+)?działalności/iu.test(doc.body), "przedmiot działalności", b);
        need(/udział/iu.test(doc.body) && /wpisow/iu.test(doc.body), "wysokość wpisowego i udziałów", b);
        need(/wyklucz|wykreśl/iu.test(doc.body), "przyjmowanie, wykreślanie i wykluczanie członków", b);
        need(/walne\p{L}*\s+zgromadzeni/iu.test(doc.body), "zwoływanie walnych zgromadzeń i podejmowanie uchwał", b);
        need(/nadwyżk|strat/iu.test(doc.body), "podział nadwyżki i pokrywanie strat", b);
      } else if (/stowarzyszeni|związk\p{L}*\s+sportow|klub/iu.test(name)) {
        const b = "art. 10 ust. 1 Prawa o stowarzyszeniach";
        need(/teren|obszar/iu.test(doc.body) && /siedzib/iu.test(doc.body), "teren działania i siedziba", b);
        need(/cel/iu.test(doc.body), "cele i sposoby ich realizacji", b);
        need(/członkostw/iu.test(doc.body) && /utrat|ustaj|ustani|wyklucz|skreśl/iu.test(doc.body), "nabycie i utrata członkostwa", b);
        need(/zarząd|władz/iu.test(doc.body), "władze, ich wybór i kompetencje", b);
        need(/reprezent/iu.test(doc.body), "sposób reprezentowania i zaciągania zobowiązań", b);
        need(/składk/iu.test(doc.body), "środki finansowe i składki", b);
        need(/zmian\p{L}*\s+(?:w\s+)?statut/iu.test(doc.body), "zasady zmiany statutu", b);
        need(/rozwiązani/iu.test(doc.body), "sposób rozwiązania stowarzyszenia", b);
      }
    }
  },
  {
    kind: "umowa prostej spółki akcyjnej", title: /^umowa\s+prostej\s+spółki\s+akcyjnej/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      const b = "art. 300⁵ § 1 KSH";
      need(/siedzib/iu.test(doc.body) && /firm|nazw/iu.test(doc.body), "firma i siedziba spółki", b);
      need(/przedmiot\p{L}*\s+(?:przeważającej\s+)?działalności/iu.test(doc.body), "przedmiot działalności", b);
      need(/seri/iu.test(doc.body) && /numer|(?<!\p{L})nr(?!\p{L})/iu.test(doc.body), "liczba, serie i numery akcji", b);
      need(/cen\p{L}*\s+emisyjn/iu.test(doc.body), "cena emisyjna i akcjonariusze obejmujący akcje", b);
      need(/zarząd|rad\p{L}*\s+dyrektorów/iu.test(doc.body), "organy spółki i liczba ich członków", b);
      form(NOTARY.test(doc.whole) || /S24|wzorc/iu.test(doc.whole), "umowa prostej spółki akcyjnej wymaga aktu notarialnego albo wzorca w systemie S24 (art. 300⁶ i 300⁷ KSH)");
    }
  },
  {
    kind: "umowa spółki partnerskiej", title: /^umowa\s+spółki\s+partnerskiej/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const b = "art. 91 KSH";
      need(/woln\p{L}*\s+zaw[oó]d/iu.test(doc.body), "wolny zawód wykonywany w spółce", b);
      need(/przedmiot\p{L}*\s+działalności/iu.test(doc.body), "przedmiot działalności", b);
      need(/siedzib/iu.test(doc.body) && /firm/iu.test(doc.body), "firma i siedziba spółki", b);
      need(/wkład/iu.test(doc.body), "wkłady partnerów i ich wartość", b);
      need(contractSigned(doc), SIGNATURE, "art. 92 KSH (forma pisemna pod rygorem nieważności)");
    }
  },
  {
    kind: "kredyt", title: /^umowa\s+(?:o\s+)?kredyt/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const b = "art. 69 ust. 2 Prawa bankowego";
      contract(b, /kredyt/iu, "przedmiot umowy", "kwota i waluta kredytu")(doc, need);
      need(/spłat|spłac/iu.test(doc.body), "zasady i termin spłaty", b);
      need(/oprocentowani/iu.test(doc.body), "oprocentowanie i warunki jego zmiany", b);
      if (/konsumen/iu.test(doc.whole)) {
        need(/całkowit\p{L}*\s+kwot\p{L}*\s+(?:kredytu|do\s+zapłaty)/iu.test(doc.body), "całkowita kwota kredytu i do zapłaty", "art. 30 ust. 1 ustawy o kredycie konsumenckim");
        need(/rzeczywist\p{L}*\s+roczn|RRSO/iu.test(doc.body), "rzeczywista roczna stopa oprocentowania", "art. 30 ust. 1 pkt 7 ustawy o kredycie konsumenckim");
      } else {
        need(/cel/iu.test(doc.body), "cel kredytu", b);
        need(/zabezpiecz/iu.test(doc.body), "zabezpieczenie spłaty", b);
      }
    }
  },
  {
    kind: "zastaw rejestrowy", title: /^umowa\s+(?:o\s+ustanowieni\p{L}\s+)?(?:zastawnicza|zastawu(?![^\n]{0,30}udziałów))/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      contract("art. 3 ust. 2 ustawy o zastawie rejestrowym", /przedmiot\p{L}*\s+zastawu|zastaw/iu, "przedmiot zastawu", null)(doc, need);
      need(/wierzytelnoś/iu.test(doc.body), "zabezpieczona wierzytelność", "art. 3 ust. 2 pkt 4 ustawy o zastawie rejestrowym");
      if (/rejestrow/iu.test(doc.whole)) {
        need(/najwyższ\p{L}*\s+sum/iu.test(doc.body), "najwyższa suma zabezpieczenia", "art. 3 ust. 2 pkt 4 ustawy o zastawie rejestrowym");
        form(/wpis\p{L}*/iu.test(doc.body), "zastaw rejestrowy powstaje dopiero z wpisem do rejestru zastawów (art. 2 ustawy o zastawie rejestrowym)");
      }
    }
  },
  {
    kind: "umowa majątkowa małżeńska lub zrzeczenie się dziedziczenia", title: /^umowa\s+(?:(?:majątkowa\s+małżeńska|małżeńska\s+majątkowa)|o\s+zrzeczeni\p{L}\s+się\s+dziedziczenia|(?:o\s+)?ustan\p{L}+\s+rozdzielnoś)|^intercyza/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      need((doc.whole.slice(0, 4_000).match(PARTY_ID) ?? []).length >= 2, "dane obu stron", "art. 47 KRO, art. 1048 KC");
      form(NOTARY.test(doc.whole), "umowa wymaga aktu notarialnego (art. 47 § 1 KRO, art. 1048 § 1 KC)");
    }
  },
  {
    kind: "regulamin", title: /^(?:regulamin|ogólne\s+warunki|OWU|polityka|procedura|instrukcja|kodeks\s+(?:etyk|postępowania\s+dla)\p{L}*)(?!\p{L})/iu, shape: "ACT",
    check: (doc, need) => {
      need(/w(?:chodzi|ejdzie|ejści\p{L}*)\s+w\s+życie|obowiązuje\s+od/iu.test(doc.body), "data obowiązywania", "potrzebna do ustalenia, kogo wiąże");
      need(PARTY_ID.test(doc.whole) || /organizator|spółk|wspólnot|spółdzielni|zarząd|właściciel/iu.test(doc.whole), "kto wydaje regulamin i kogo on dotyczy", "art. 384 KC");
    }
  },
  // Companies and other organisations.
  {
    kind: "umowa spółki z o.o.", title: /^(?:umowa\s+spółki\s+z\s+ograniczoną|akt\s+założycielski)/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      const b = "art. 157 § 1 KSH";
      need(/siedzib/iu.test(doc.body) && /firm|nazw/iu.test(doc.body), "firma i siedziba spółki", b);
      need(/przedmiot\p{L}*\s+(?:przeważającej\s+)?działalności/iu.test(doc.body), "przedmiot działalności", b);
      need(/kapitał\p{L}*\s+zakładow/iu.test(doc.body), "wysokość kapitału zakładowego", b);
      need(/więcej\s+niż\s+jeden\s+udział|większą\s+liczbę\s+udziałów|po\s+jednym\s+udziale/iu.test(doc.body), "czy wspólnik może mieć więcej niż jeden udział", b);
      need(/obejmuj|objął|objęł|obejmie/iu.test(doc.body), "liczba i wartość udziałów każdego wspólnika", b);
      form(NOTARY.test(doc.whole) || /S24|wzorc/iu.test(doc.whole), "umowa spółki z o.o. wymaga aktu notarialnego albo zawarcia na wzorcu w systemie S24 (art. 157 § 2 i art. 157¹ KSH)");
    }
  },
  {
    kind: "umowa spółki jawnej", title: /^umowa\s+spółki\s+jawnej/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const b = "art. 25 KSH";
      need(/siedzib/iu.test(doc.body) && /firm/iu.test(doc.body), "firma i siedziba spółki", b);
      need(/wkład/iu.test(doc.body), "wkłady wspólników i ich wartość", b);
      need(/przedmiot\p{L}*\s+działalności/iu.test(doc.body), "przedmiot działalności", b);
      need(contractSigned(doc), SIGNATURE, "art. 23 KSH (forma pisemna pod rygorem nieważności)");
    }
  },
  {
    kind: "umowa spółki komandytowej", title: /^umowa\s+spółki\s+komandytowej/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      need(/sum\p{L}*\s+komandytow|akcj/iu.test(doc.body), "zakres odpowiedzialności komandytariusza (suma komandytowa)", "art. 105 KSH");
      need(/wkład/iu.test(doc.body), "wkłady wspólników", "art. 105 KSH");
      form(NOTARY.test(doc.whole) || /S24|wzorc/iu.test(doc.whole), "umowa spółki komandytowej wymaga aktu notarialnego (art. 106 KSH; w S24 wzorzec)");
    }
  },
  {
    kind: "umowa spółki cywilnej", title: /^umowa\s+spółki\s+cywilnej/iu, shape: "CONTRACT",
    check: (doc, need) => {
      need(/cel/iu.test(doc.body), "wspólny cel gospodarczy", "art. 860 § 1 KC");
      need(/wkład/iu.test(doc.body), "wkłady wspólników", "art. 860 § 1 KC");
      need(contractSigned(doc), SIGNATURE, "art. 860 § 2 KC");
    }
  },
  {
    kind: "protokół zgromadzenia", title: /^protokół\s+(?:\p{L}+\s+){0,2}(?:nadzwyczajn\p{L}+\s+|zwyczajn\p{L}+\s+)?(?:walnego\s+)?(?:zgromadzenia|zebrania)/iu, shape: "STATEMENT", words: /(?:otworzył|otwarł|zagaił|przewodnicząc)\p{L}*[^]*uchwał/iu,
    check: (doc, need, form) => {
      const b = "art. 248 § 2 KSH";
      const company = /wspólników|akcjonariusz|sp\.\s?z\s?o/iu.test(doc.whole);
      const basis = company ? b : "przepisy i statut organizacji";
      need(/zwołan|art\.\s*240/iu.test(doc.body), "stwierdzenie prawidłowości zwołania", basis);
      need(/zdoln\p{L}*[^\n]{0,30}do\s+(?:powzięcia|podejmowania)|kworum|quorum/iu.test(doc.body), "zdolność do podejmowania uchwał", basis);
      need(/głos\p{L}*[^\n]{0,60}(?:za|przeciw)|jednogłośn|jednomyśln/iu.test(doc.body), "liczba głosów oddanych za każdą uchwałą", basis);
      if (company) need(/list\p{L}*\s+obecnoś/iu.test(doc.body), "lista obecności z podpisami", basis);
      need(signed(doc.body), "podpisy przewodniczącego i protokolanta", basis);
      if (company && /zmian\p{L}*\s+(?:umowy\s+spółki|statutu)/iu.test(doc.body)) form(NOTARY.test(doc.whole), "uchwałę o zmianie umowy spółki lub statutu umieszcza się w protokole notariusza (art. 255 § 3 KSH)");
    }
  },
  {
    kind: "uchwała", title: /^uchwała(?!\p{L})/iu, shape: "STATEMENT", words: /^\s*§\s*\d|uchwala,?\s+co|postanawia,?\s+co/imu,
    check: (doc, need, form) => {
      need(/(?:nr|numer)\s*(?:\d|⬛|●|\[|_|…|\.)/iu.test(`${doc.title}\n${doc.body.slice(0, 200)}`) && DATED.test(doc.whole.slice(0, 600)), "numer i data uchwały", "do identyfikacji uchwały");
      need(/zgromadzeni|zarząd|rad[ayę]|wspólni|zebrani|właścicieli/iu.test(doc.whole.slice(0, 900)), "organ podejmujący uchwałę", "umowa spółki, statut lub ustawa");
      need(/głos|jednogłośn|jednomyśln|głosowani/iu.test(doc.body), "wynik głosowania", "art. 248 § 2 KSH; dla wspólnoty art. 23 ustawy o własności lokali");
      if (/zmian\p{L}*\s+(?:umowy\s+spółki|statutu\s+spółki)|podwyższeni\p{L}*\s+kapitału/iu.test(doc.whole) && COMPANY.test(doc.whole)) form(NOTARY.test(doc.whole), "zmiana umowy spółki wymaga uchwały w protokole notariusza (art. 255 § 3 KSH)");
    }
  },
  // Contracts with a form of their own.
  {
    kind: "sprzedaż, darowizna", title: /^(?:umowa\s+(?:sprzedaży|darowizny|zamiany|przeniesienia\s+własności|deweloperska|dożywocia|ustanowienia)|akt\s+notarialny)/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      const donation = /darowizn/iu.test(doc.title);
      const developer = /dewelopersk/iu.test(doc.title);
      const estate = PLOT.test(`${doc.title}\n${doc.body.slice(0, 2_500)}`) || developer || /dożywoci/iu.test(doc.title);
      contract(donation ? "art. 888 KC" : "art. 535 KC", donation ? /daruj|darowizn|przekaz/iu : /przedmiot|sprzeda|rzecz|towar|pojazd|lokal|nieruchomoś|zamieni|przenos/iu, "przedmiot umowy", donation || /zamian|dożywoci/iu.test(doc.title) ? null : "cena")(doc, need);
      if (estate) form(NOTARY.test(doc.whole), developer ? "umowę deweloperską zawiera się w formie aktu notarialnego (art. 40 ustawy deweloperskiej)" : "przeniesienie własności nieruchomości wymaga aktu notarialnego, inaczej umowa jest nieważna (art. 158 KC)");
      else if (donation) form(NOTARY.test(doc.whole) || /wydan|przekazan|odebra|spełnion/iu.test(doc.body), "oświadczenie darczyńcy wymaga aktu notarialnego; bez niego darowizna staje się ważna po wydaniu przedmiotu (art. 890 § 1 KC)");
    }
  },
  {
    kind: "zbycie udziałów", title: /^umowa\s+(?:sprzedaży|zbycia|darowizny|zastawu)[^\n]{0,30}udziałów/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      contract("art. 180 KSH", /udział/iu, "liczba i wartość udziałów", /darowizn|zastaw/iu.test(doc.title) ? null : "cena")(doc, need);
      form(CERTIFIED.test(doc.whole) || NOTARY.test(doc.whole) || /S24/u.test(doc.whole), "zbycie i zastawienie udziałów wymaga podpisów notarialnie poświadczonych (art. 180 KSH)");
    }
  },
  {
    kind: "zbycie przedsiębiorstwa", title: /^umowa\s+(?:sprzedaży|zbycia|dzierżawy)[^\n]{0,30}przedsiębiorstwa/iu, shape: "CONTRACT",
    check: (doc, need, form) => {
      contract("art. 75¹ KC", /przedsiębiorstw/iu, "składniki przedsiębiorstwa", "cena lub czynsz")(doc, need);
      form(CERTIFIED.test(doc.whole) || NOTARY.test(doc.whole), "umowa wymaga podpisów notarialnie poświadczonych (art. 75¹ § 1 KC)");
    }
  },
  {
    kind: "najem okazjonalny", title: /^umowa\s+najmu\s+okazjonalnego/iu, shape: "CONTRACT",
    check: (doc, need) => {
      const b = "art. 19a ustawy o ochronie praw lokatorów";
      contract("art. 659 KC", /lokal|przedmiot/iu, "lokal", "czynsz")(doc, need);
      need(/czas\p{L}*\s+(?:oznaczon|określon)|(?<!\p{L})do\s+dnia/iu.test(doc.body), "czas oznaczony (do 10 lat)", `${b} ust. 1`);
      need(/poddani|podda\p{L}*\s+się\s+egzekucji/iu.test(doc.body) && NOTARY.test(doc.body), "oświadczenie najemcy w formie aktu notarialnego o poddaniu się egzekucji", `${b} ust. 2 pkt 1`);
      need(/inn\p{L}*\s+lokal/iu.test(doc.body), "wskazanie innego lokalu, w którym najemca zamieszka", `${b} ust. 2 pkt 2`);
      need(/(?:zgod\p{L}*|oświadczeni\p{L}*)[^\n]{0,60}właściciel|właściciel[^\n]{0,120}(?:zgod|oświadczeni)/iu.test(doc.body), "oświadczenie właściciela tego lokalu o zgodzie", `${b} ust. 2 pkt 3`);
    }
  },
  {
    kind: "najem lub dzierżawa", title: /^umowa\s+(?:pod)?(?:najmu|dzierżawy)/iu, shape: "CONTRACT",
    check: contract("art. 659 i 693 KC", /lokal|przedmiot|rzecz|nieruchomoś|grunt|pojazd|pomieszczeni/iu, "przedmiot najmu lub dzierżawy", "czynsz")
  },
  {
    kind: "przeniesienie praw autorskich lub licencja", title: /^umowa\s+(?:o\s+)?(?:przeniesieni\p{L}\s+(?:autorskich\s+)?praw|licencyjna|licencji)/iu, shape: "CONTRACT",
    check: (doc, need) => {
      contract("art. 41 PrAut", /utw[oó]r|program|oprogramowani|znak|patent|wynalaz|dzieł|projekt/iu, "utwór lub inny przedmiot praw", "wynagrodzenie (albo zapis o nieodpłatności)")(doc, need);
      if (/utw[oó]r|autorski|oprogramowani|program\p{L}*\s+komputerow/iu.test(doc.whole)) need(/zwielokrotni|utrwal|(?:wprowadz|obr[oó])\p{L}*[^\n]{0,30}obrotu|rozpowszechni|publiczn\p{L}*\s+(?:wystawi|wyświetl|udostępni|odtw)|zakres\p{L}*\s+licencj|p[oó]l\p{L}*\s+eksploatacji[^\n]{0,60}(?::|⬛|\[|załącznik)/iu.test(doc.body), "wyraźnie wymienione pola eksploatacji", "art. 41 ust. 2 PrAut");
    }
  },
  { kind: "pożyczka", title: /^umowa\s+pożyczki/iu, shape: "CONTRACT", check: (doc, need) => { contract("art. 720 KC", /pożycz/iu, "przedmiot pożyczki", "kwota pożyczki")(doc, need); need(/zwr[oó]t|zwróc|spłat|spłac/iu.test(doc.body), "zwrot pożyczki (termin, raty)", "art. 720 § 1 i art. 723 KC"); } },
  {
    kind: "poręczenie", title: /^(?:umowa\s+poręczenia|poręczenie)(?!\p{L})/iu, shape: "CONTRACT",
    check: (doc, need) => {
      contract("art. 876 KC", /dług|zobowiązani|wierzytelnoś/iu, "poręczany dług", "kwota, do której poręczyciel odpowiada (przy długu przyszłym obowiązkowa, art. 878 KC)")(doc, need);
    }
  },
  { kind: "roboty budowlane", title: /^umowa\s+(?:o\s+)?(?:roboty\s+budowlane|podwykonawcz)/iu, shape: "CONTRACT", check: (doc, need) => { contract("art. 647 i 648 KC", /robot|obiekt|budow|prac/iu, "zakres robót", "wynagrodzenie")(doc, need); need(/projekt|dokumentacj|kosztorys/iu.test(doc.body), "dokumentacja projektowa jako część umowy", "art. 647 i 648 § 2 KC"); } },
  { kind: "ugoda", title: /^ugoda(?!\p{L})/iu, shape: "CONTRACT", check: (doc, need) => { contract("art. 917 KC", /sp[oó]r|roszczeni|stosun|należnoś|umow/iu, "stosunek prawny, którego dotyczy ugoda", null)(doc, need); need(/ustępstw|zrzeka|umarza|zwalnia|rozkład|wyczerpuj|rozlicz|obniż|ratach/iu.test(doc.body), "wzajemne ustępstwa stron", "art. 917 KC"); } },
  {
    kind: "aneks", title: /^aneks(?!\p{L})/iu, shape: "CONTRACT",
    check: (doc, need) => {
      need(/umow\p{L}*[^\n]{0,200}?(?:\d{4}|⬛|\[|nr)/iu.test(doc.whole), "oznaczenie zmienianej umowy (data, numer)", "art. 77 § 1 KC");
      need(/otrzymuj\p{L}*\s+brzmieni|zmieni|zastęp|dodaj|skreśl|uchyl|przedłuż|zmian/iu.test(doc.body), "treść zmiany", "art. 77 § 1 KC");
      need(contractSigned(doc), SIGNATURE, "art. 77 § 1 KC (forma jak przy zawarciu)");
    }
  },
  { kind: "umowa przedwstępna", title: /^(?:umowa\s+przedwstępna|przedwstępna\s+umowa)/iu, shape: "CONTRACT", check: (doc, need, form) => { contract("art. 389 § 1 KC", /przyrzeczon|przedmiot|sprzeda/iu, "istotne postanowienia umowy przyrzeczonej", "cena lub wynagrodzenie z umowy przyrzeczonej")(doc, need); if (PLOT.test(doc.whole)) form(NOTARY.test(doc.whole), "tylko akt notarialny pozwala żądać przed sądem zawarcia umowy przyrzeczonej o nieruchomość (art. 390 § 2 KC)"); } },
  { kind: "umowa", title: /^(?:(?:ramowa|dwustronna|wzajemna|generalna|jednostronna)\s+umowa|umowa|kontrakt|porozumienie|list\s+intencyjny|NDA|term\s+sheet|founders)(?!\p{L})/iu, shape: "CONTRACT", check: (doc, need) => contract("ustalenie stron i treści umowy", /przedmiot|zobowiązuj|cel|zakres|postanawia|sprzeda|zbywa|kupuje|zleca|powierza|dostarcz|świadcz/iu, "przedmiot umowy", /poufnoś|NDA|term\s+sheet|founders|wspólnik|rozwiąz|współprac|porozumieni|przejęci|przelew|cesj|użyczeni|intencyjn|konsorcj/iu.test(doc.title) ? null : "wynagrodzenie lub cena (albo zapis o nieodpłatności)")(doc, need) }
];
// The narrower rule wins: shares, an enterprise and an occasional lease before a plain sale or lease.
const SALE = RULES.find((rule) => rule.kind === "sprzedaż, darowizna")!;
const LAST = RULES.at(-1)!;
const ORDER = [...RULES.filter((rule) => rule !== SALE && rule !== LAST), SALE, LAST];
const FOREIGN = /(?<!\p{L})(?:Rwand|Kigali)|praw\p{L}*\s+(?:niemieck|angielsk|francusk|szwedzk|czesk)/iu;
const UNIT = /^\s*(?:§\s*\d+[.\s]*(?:$|[^\d\s])|artykuł\s*\d|rozdział\s)/gimu;
const NUMBERED = /^\s*(?:\d+\.\s+\p{L}|[IVX]+\.\s)/gimu;
const PARTIES_CLAUSE = /zwan\p{L}+\s+(?:dalej|w\s+dalszej)|zawart\p{L}+\s+(?:w\s+dniu|dnia|w\s+\p{Lu}|po?między)|niniejsz\p{L}+\s+(?:regulamin|procedur|umow)/iu;
/** Divided into paragraphs, or a numbered text that names its parties: a chapter of an analysis with such a title is neither. */
const divided = (body: string): boolean => (body.match(UNIT) ?? []).length >= 3 || ((body.match(NUMBERED) ?? []).length >= 3 && PARTIES_CLAUSE.test(body));

// The application's own mark under a drafted contract: the table of changes below it is no part of the contract.
const endsDocument = (line: string): boolean => AFTER_LETTER.test(line) || /^=== KONIEC TEKSTU UMOWY/u.test(line);

/** The document of an answer or a file, from its title to the notes below it; null when it is no document of a known kind. */
function documentIn(text: string): { doc: Doc; notes: string; rule: Rule } | null {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const raw = lines[at]!;
    const line = plain(raw);
    const heading = /^\s{0,3}#{1,3}\s/u.test(raw) || /^\s*\*\*[^*]+\*\*\s*$/u.test(raw) || capitals(line) || line.length <= 60;
    if (!line || line.length > 160 || !heading || !/^\p{Lu}/u.test(line) || /(?<!\p{L})art\.\s*\d|JUR:/iu.test(line) || /[.?!:;,]$/u.test(line.replace(/\s(?:r|nr|z\s?o\.\s?o|S\.\s?A|sp\.\s?[jkp]|S\.\s?K\.\s?A)\.$/iu, "")) || /[|→]|\s[–—-]\s\p{Ll}/u.test(line)) continue;
    const rule = ORDER.find((item) => item.title.test(line));
    // "# Umowa o dzieło nr 14/2025: ocena z pozycji Wykonawcy" is an opinion on that contract, not a contract without its
    // parties (live analysis 2026-12-31).
    if (!rule || /(?::|,|\s[–—-])\s*(?:analiz|ocen|opini|uwag|raport|przegląd|omówien|porównan|streszczen|audyt)/iu.test(line)) continue;
    const end = lines.findIndex((next, index) => index > at && endsDocument(plain(next)));
    const body = lines.slice(at + 1, end < 0 ? undefined : end).map(plain).join("\n");
    // A section of an analysis with such a name, or a mention, is no document: it has paragraphs or the operative words.
    if (rule.shape === "STATEMENT" ? body.length < 150 || !rule.words!.test(body) : body.length < 400 || !divided(body)) continue;
    if (!capitals(line) && !/^\s{0,3}#{1,3}\s|^\s*\*\*/u.test(raw) && rule.shape === "STATEMENT") continue;
    const above = lines.slice(Math.max(0, at - 14), at).map(plain).filter((item) => item.length <= 140).join("\n");
    return { rule, notes: end < 0 ? "" : lines.slice(end).map(plain).join("\n"), doc: { title: line, body, whole: `${above}\n${line}\n${body}` } };
  }
  // A contract under a name of its own: the parties conclude it and it is divided into paragraphs.
  const at = lines.findIndex((line) => /^\s{0,3}#{1,2}\s+\p{Lu}/u.test(line) || (capitals(plain(line)) && plain(line).length > 3));
  if (at >= 0 && !/[.?!:;,]$|(?<!\p{L})(?:analiz|opini|raport|ocen|porównani|uwag)/iu.test(plain(lines[at]!))) {
    const end = lines.findIndex((next, index) => index > at && endsDocument(plain(next)));
    const body = lines.slice(at + 1, end < 0 ? undefined : end).map(plain).join("\n");
    if ((body.match(UNIT) ?? []).length >= 3 && /zawart\p{L}+[^\n]{0,80}(?:po)?między/iu.test(body.slice(0, 1_500))) {
      const title = plain(lines[at]!);
      return { rule: LAST, notes: end < 0 ? "" : lines.slice(end).map(plain).join("\n"), doc: { title, body, whole: `${title}\n${body}` } };
    }
  }
  return null;
}

/** What the law asks of this document and the draft neither gives nor marks as a field to fill in. */
export function documentFormalities(text: string): DocumentFormalities | null {
  const found = documentIn(text);
  if (!found || FOREIGN.test(found.doc.whole.slice(0, 3_000))) return null;
  const missing: MissingDatum[] = [];
  const form: string[] = [];
  const { doc, notes, rule } = found;
  rule.check(doc, needIn(missing), () => undefined);
  // Shares sold under a plain title need the same form.
  if (rule.kind === "umowa" && COMPANY.test(doc.whole) && /(?:sprzeda|zbywa|przenos|daruj)\p{L}*[^.\n]{0,80}udział/iu.test(doc.body) && !CERTIFIED.test(doc.whole) && !NOTARY.test(doc.whole)) form.push("zbycie udziałów wymaga podpisów notarialnie poświadczonych (art. 180 KSH)");
  // A public contract adds its own list, whatever the contract is called.
  if (rule.shape === "CONTRACT" && /zamawiając/iu.test(doc.body) && /praw\p{L}*\s+zamówień\s+publicznych|(?<!\p{L})p\.?z\.?p(?!\p{L})/iu.test(doc.whole)) {
    const need = needIn(missing);
    need(/termin/iu.test(doc.body), "termin zakończenia usługi, dostawy lub robót", "art. 436 pkt 1 PZP");
    need(!/kar\p{L}*\s+umown/iu.test(doc.body) || /(?:łączn|maksymaln)[^\n]{0,120}kar|kar[^\n]{0,160}(?:łączn|maksymaln|nie\s+(?:może\s+)?przekr)/iu.test(doc.body), "łączny limit kar umownych", "art. 436 pkt 3 PZP");
  }
  // The form may be explained in the notes under the document: said there, it need not be said again.
  rule.check({ title: doc.title, body: `${doc.body}\n${notes}`, whole: `${doc.whole}\n${notes}` }, () => undefined, (given, note) => { if (!given) form.push(note); });
  return { kind: found.rule.kind, missing, form };
}

/** One line for the document's warnings. A file has its own check of the signature block. */
export function documentFormalitiesWarning(text: string, options: { signature?: boolean } = {}): string | null {
  const check = documentFormalities(text);
  if (!check) return null;
  const missing = check.missing.filter((item) => options.signature !== false || item.datum !== SIGNATURE);
  const parts: string[] = [];
  if (missing.length) parts.push(`wymogi formalne (${check.kind}), których nie widać w dokumencie: ${missing.map((item) => `${item.datum} (${item.basis})`).join("; ")}`);
  if (check.form.length) parts.push(`forma i wejście w życie: ${check.form.join("; ")}`);
  return parts.length ? parts.join(". ") : null;
}

/** The same check of the documents the user gave for analysis or correction: a starting list for the model, not a finding. */
export function givenDocumentsFormalities(documents: ReadonlyArray<{ name: string; text: string }>): string | null {
  const lines = documents.flatMap(({ name, text }) => {
    const warning = documentFormalitiesWarning(text);
    return warning ? [`- ${name}: ${warning}`] : [];
  });
  if (!lines.length) return null;
  return ["# WSTĘPNA KONTROLA WYMOGÓW FORMALNYCH OTRZYMANYCH DOKUMENTÓW (aplikacja, po słowach w tekście)", ...lines.slice(0, 8), "Sprawdź każdą pozycję w dokumencie: potwierdzony brak podaj w wyniku z podstawą i skutkiem, niepotwierdzony pomiń. Gdy widzisz tylko fragment dokumentu, napisz to."].join("\n");
}

export const DOCUMENT_FORMALITIES_RULE = [
  "# WYMOGI FORMALNE DOKUMENTU (kontrola aplikacji po każdym dokumencie; macierz: JUR:wymogi-formalne-dokumentow)",
  "Przy każdej analizie, korekcie i tworzeniu dokumentu sprawdź wymogi jego rodzaju. Element bez danych: ⬛ [UZUPEŁNIJ: nazwa danej] w tekście. W analizie brak jest osobnym punktem z podstawą i skutkiem. Wymaganą formę, zgody, załączniki i sposób wprowadzenia podaj pod dokumentem, w uwagach.",
  "- Umowa: strony z adresem albo siedzibą i rejestrem, kto podpisuje za spółkę, przedmiot, cena lub nieodpłatność, data, podpisy, załączniki. Forma: nieruchomość, darowizna, spółka z o.o. akt notarialny (z wyjątkami ustawy); udziały i przedsiębiorstwo podpisy notarialnie poświadczone; prawa autorskie i licencja wyłączna, zakaz konkurencji, zamówienie publiczne, poręczenie pismo pod rygorem nieważności. Kilka czynności w jednej umowie: wymogi każdej z nich.",
  "- Regulamin, wzorzec, procedura: katalog elementów z ustawy, wydający i adresaci, wejście w życie, doręczenie przed umową, uzgodnienie lub konsultacja z pracownikami.",
  "- Uchwała, protokół, statut, umowa spółki: organ, numer i data, zwołanie, zdolność do uchwał, głosy, podpisy; zmiana umowy spółki protokół notariusza.",
  "- Pełnomocnictwo, prokura: obie osoby, zakres, data, podpis mocodawcy, forma czynności, do której upoważnia. Testament własnoręczny: w całości ręcznie, wydruk jest nieważny.",
  "- Praca i dane osobowe: elementy z art. 29 KP, art. 13, 14 albo 28 RODO.",
  "- Wypowiedzenie, odstąpienie, reklamacja, wezwanie: umowa lub tytuł, podstawa, termin i skutek, żądanie, podpis.",
  "Nie wymyślaj wymogów: gdy ustawa nie zastrzega formy ani elementów, napisz to."
].join("\n");
