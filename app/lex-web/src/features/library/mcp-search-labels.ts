import { N_, t } from "../../i18n";
// Polskie nazwy narzędzi i pól karty Wyszukiwanie. Serwery MCP (lex-mcp) mają nazwy
// techniczne i opisy pisane dla modelu; tu to, co widzi użytkownik.

export type McpToolLabel = {
  label: string;
  help: string;
  // Wyszukiwanie po słowie kluczowym albo fragmencie tekstu: na górze listy.
  fullText?: boolean;
  // Obsługa dostępu do źródła (sesja, weryfikacja), nie wyszukiwanie: na dole listy.
  maintenance?: boolean;
};

export const MCP_TOOL_LABELS: Record<string, McpToolLabel> = {
  isap_lookup: { label: N_("Znajdź akt prawny (tytuł lub ELI)"), help: N_("Status obowiązywania aktu i jego aktualny tekst jednolity.") },
  isap_tekst: { label: N_("Przepis lub fragment w treści aktu"), help: N_("Cały artykuł albo miejsca, w których występuje szukany fragment tekstu jednolitego."), fullText: true },
  eurlex_lookup: { label: N_("Akt UE po numerze CELEX"), help: N_("Tytuł, data i status obowiązywania aktu prawa UE.") },
  eurlex_tsue: { label: N_("Wyroki TSUE"), help: N_("Po sygnaturze, ECLI, CELEX albo słowie kluczowym w tytule wyroku."), fullText: true },
  saos_search: { label: N_("Orzeczenia sądów powszechnych, SN i KIO (agregator SAOS)"), help: N_("Słowo kluczowe lub fragment treści, tezy albo uzasadnienia; albo kontrola sygnatury."), fullText: true },
  saos_cytator: { label: N_("Orzeczenia powołujące wskazaną sygnaturę"), help: N_("Późniejsze orzeczenia, które przywołują dane orzeczenie.") },
  cbosa_szukaj: { label: N_("Orzeczenia NSA i WSA"), help: N_("Słowo kluczowe lub fragment tekstu orzeczenia; wynik to lista dokumentów do pobrania."), fullText: true },
  cbosa_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę NSA/WSA"), help: N_("Czy orzeczenie o tej sygnaturze jest w CBOSA.") },
  cbosa_pobierz: { label: N_("Pobierz orzeczenie NSA/WSA"), help: N_("Sentencja i uzasadnienie po identyfikatorze dokumentu z wyszukiwania.") },
  sn_szukaj: { label: N_("Orzeczenia Sądu Najwyższego (fraza i filtry)"), help: N_("Słowo kluczowe lub fragment treści orzeczenia i uzasadnienia; do tego sygnatura, izba, forma, data albo sędzia. Wynik to karty orzeczeń sn.pl."), fullText: true },
  sn_sesja_status: { label: N_("Dostęp do sn.pl: stan weryfikacji"), help: N_("Czy aplikacja ma aktywną sesję po weryfikacji przeglądarki sn.pl (potrzebna, gdy sn.pl blokuje wyszukiwanie)."), maintenance: true },
  sn_captcha_auto: { label: N_("Dostęp do sn.pl: przejdź weryfikację"), help: N_("Otwiera weryfikację sn.pl; gdy wymaga Twojego działania, pojawi się okno przeglądarki."), maintenance: true },
  sn_sesja_ustaw: { label: N_("Dostęp do sn.pl: wklej sesję z przeglądarki (zaawansowane)"), help: N_("Gdy weryfikacja automatyczna nie działa: nagłówek Cookie z przeglądarki po wejściu na sn.pl. Wartość nie jest zapisywana w dziennikach."), maintenance: true },
  sn_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę SN"), help: N_("Czy w bazie sn.pl jest orzeczenie o tej sygnaturze; źródłem jest karta orzeczenia.") },
  sn_pobierz: { label: N_("Pobierz orzeczenie SN"), help: N_("Treść orzeczenia z karty sn.pl (link karty albo jej numer).") },
  sp_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę sądu powszechnego"), help: N_("Portal Orzeczeń szuka po sygnaturze; ta sama sygnatura bywa w kilku sądach — wtedy podaj portal sądu (np. tychy.sr).") },
  sp_szukaj: { label: N_("Orzeczenia sądów powszechnych (fraza)"), help: N_("Portal Orzeczeń szuka tylko po frazie albo sygnaturze; wynik to stałe linki do orzeczeń."), fullText: true },
  sp_pobierz: { label: N_("Pobierz orzeczenie sądu powszechnego"), help: N_("Treść spod stałego linku Portalu Orzeczeń.") },
  tk_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę TK"), help: N_("Karta sprawy IPO i OTK ZU (źródła urzędowe TK; bez SAOS).") },
  tk_pobierz: { label: N_("Pobierz orzeczenie TK"), help: N_("Treść spod linku IPO albo OTK ZU, z kontrolą sygnatury.") },
  etpcz_szukaj: { label: N_("Orzeczenia ETPCz (baza MS)"), help: N_("Po numerze skargi (np. 43447/19) albo frazie; baza Ministerstwa Sprawiedliwości z polskimi tłumaczeniami — wybrane orzeczenia, pełny zbiór: HUDOC."), fullText: true },
  etpcz_pobierz: { label: N_("Pobierz orzeczenie ETPCz"), help: N_("Treść spod stałego linku etpcz.ms.gov.pl.") },
  kio_szukaj: { label: N_("Orzeczenia KIO i sądów zamówień"), help: N_("Słowo kluczowe lub fragment treści (z odmianą), sygnatura albo zakres dat; wyszukiwarka Urzędu Zamówień Publicznych."), fullText: true },
  kio_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę KIO"), help: N_("Czy orzeczenie o tej sygnaturze jest w wyszukiwarce UZP (np. KIO 827/18).") },
  kio_kontrola_sadowa: { label: N_("Czy orzeczenie KIO zaskarżono do sądu"), help: N_("Wyrok lub postanowienie sądu zamówień publicznych (SO, SA, SN) na skargę na orzeczenie KIO o tej sygnaturze i jak je rozstrzygnięto.") },
  kio_pobierz: { label: N_("Pobierz orzeczenie KIO"), help: N_("Metryka (rozstrzygnięcie, zamawiający, przepisy Pzp) i treść po identyfikatorze z wyszukiwania.") },
  krs_lookup: { label: N_("Podmiot w KRS"), help: N_("Odpis aktualny: czy podmiot istnieje i nie jest wykreślony.") },
  krs_szukaj: { label: N_("Podmiot w KRS po NIP albo REGON"), help: N_("Numer KRS z wykazu podatników VAT, potem odpis aktualny. Podmiot spoza wykazu VAT znajdziesz po numerze KRS.") },
  krs_reprezentacja: { label: N_("Reprezentacja podmiotu w KRS"), help: N_("Zarząd, sposób reprezentacji, prokurenci.") },
  ceidg_szukaj_firmy: { label: N_("Przedsiębiorca w CEIDG po NIP"), help: N_("Wpis przedsiębiorcy-osoby fizycznej: nazwa, właściciel, REGON, status (wymaga klucza CEIDG).") },
  wl_sprawdz_nip: { label: N_("Status VAT (biała lista)"), help: N_("Status podatnika VAT i rachunki z wykazu na wskazany dzień.") },
  wl_sprawdz_rachunek: { label: N_("Czy rachunek jest na białej liście"), help: N_("Sprawdzenie rachunku kontrahenta na wskazany dzień.") },
  nbp_kurs_waluty: { label: N_("Kurs waluty NBP"), help: N_("Kurs średni (tabela A) oraz kupna i sprzedaży (tabela C, wybrane waluty) na wskazany dzień.") },
  eureka_szukaj: { label: N_("Interpretacje i objaśnienia podatkowe"), help: N_("Słowo kluczowe lub fragment tekstu interpretacji; każdy wynik z informacją o aktualności."), fullText: true },
  eureka_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę interpretacji"), help: N_("Czy interpretacja o dokładnie tej sygnaturze istnieje i jest aktualna.") },
  eureka_pobierz: { label: N_("Pobierz interpretację"), help: N_("Treść i status aktualności po identyfikatorze z wyszukiwania.") },
  sudop_szukaj_pomocy: { label: N_("Pomoc publiczna dla NIP (SUDOP)"), help: N_("Otrzymana pomoc publiczna i de minimis.") },
  sudop_odbierz_wynik: { label: N_("Odbierz wynik z SUDOP"), help: N_("Wynik wcześniejszego wyszukiwania pomocy publicznej.") },
  uodo_szukaj: { label: N_("Decyzje Prezesa UODO"), help: N_("Słowo kluczowe lub fragment tekstu decyzji; filtr prawomocności i dat ogłoszenia."), fullText: true },
  uodo_sprawdz_sygnature: { label: N_("Sprawdź sygnaturę decyzji UODO"), help: N_("Czy decyzja o tej sygnaturze istnieje i jaka jest jej prawomocność.") },
  uodo_pobierz: { label: N_("Pobierz decyzję UODO"), help: N_("Pełna treść decyzji z informacją o prawomocności.") },
  umowy_szukaj: { label: N_("Umowy jednostek publicznych (Centralny Rejestr Umów)"), help: N_("Przedmiot umowy, strona po nazwie, NIP albo REGON, daty i wartość; rejestr działa od 1 lipca 2026 r."), fullText: true },
  umowy_pobierz: { label: N_("Pobierz umowę z rejestru"), help: N_("Strony, przedmiot, wartość, okres i zmiany umowy (aneksy, rozwiązanie) po identyfikatorze z wyszukiwania.") }
};

export type McpFieldLabel = {
  label: string;
  help?: string;
  placeholder?: string;
  date?: boolean;
  options?: Record<string, string>;
};

const KEYWORD: McpFieldLabel = {
  label: N_("Słowo kluczowe lub fragment tekstu"),
  placeholder: N_("np. zadośćuczynienie za krzywdę")
};

export const MCP_FIELD_LABELS: Record<string, McpFieldLabel> = {
  fraza: KEYWORD,
  tresc: { label: N_("Słowo kluczowe lub fragment treści orzeczenia"), placeholder: N_("np. zadośćuczynienie za krzywdę") },
  forma: { label: N_("Forma orzeczenia") },
  dataWDniu: { label: N_("Data wydania"), date: true },
  izba: { label: N_("Izba") },
  sklad: { label: N_("Skład") },
  sedzia: { label: N_("Sędzia (w składzie)") },
  przewodniczacy: { label: N_("Przewodniczący") },
  sprawozdawca: { label: N_("Sprawozdawca") },
  wspolsprawozdawca: { label: N_("Współsprawozdawca") },
  autorUzasadnienia: { label: N_("Autor uzasadnienia") },
  naStrone: { label: N_("Wyników na stronie"), options: { "10": "10", "25": "25", "50": "50", "100": "100" } },
  cookie: { label: N_("Nagłówek Cookie z przeglądarki"), help: N_("po wejściu na sn.pl i przejściu weryfikacji") },
  userAgent: { label: N_("Przeglądarka (User-Agent)"), help: N_("opcjonalnie, ta sama co przy weryfikacji") },
  headless: { label: N_("Bez widocznego okna przeglądarki") },
  szukaj: { label: N_("Fragment tekstu w akcie"), placeholder: N_("np. stan nietrzeźwości") },
  query: { label: N_("Tytuł aktu"), placeholder: N_("np. Kodeks wykroczeń") },
  eli: { label: N_("Identyfikator ELI"), placeholder: N_("np. DU/1964/93") },
  artykul: { label: N_("Artykuł"), placeholder: N_("np. 178a albo 385^1") },
  offset: { label: N_("Od znaku (dalsza część tekstu)") },
  wersja: { label: N_("Wersja tekstu"), options: { aktualna: N_("aktualna (tekst jednolity)"), ogloszona: N_("ogłoszona (pierwotna)") } },
  celex: { label: N_("Numer CELEX"), placeholder: N_("np. 32016R0679") },
  sygnatura: { label: N_("Sygnatura"), placeholder: N_("np. II PK 291/09") },
  ecli: { label: N_("ECLI") },
  courtType: {
    label: N_("Rodzaj sądu"),
    options: {
      COMMON: N_("sądy powszechne"),
      SUPREME: N_("Sąd Najwyższy"),
      CONSTITUTIONAL_TRIBUNAL: N_("Trybunał Konstytucyjny"),
      NATIONAL_APPEAL_CHAMBER: N_("Krajowa Izba Odwoławcza"),
      ADMINISTRATIVE: N_("sądy administracyjne (brak w SAOS, użyj CBOSA)")
    }
  },
  dataOd: { label: N_("Data od"), date: true },
  dataDo: { label: N_("Data do"), date: true },
  odDaty: { label: N_("Data od"), date: true },
  doDaty: { label: N_("Data do"), date: true },
  data: { label: N_("Na dzień"), date: true },
  pageSize: { label: N_("Liczba wyników") },
  limit: { label: N_("Liczba wyników") },
  rozmiar: { label: N_("Liczba wyników") },
  strona: { label: N_("Strona wyników") },
  sad: { label: N_("Portal sądu"), placeholder: N_("np. tychy.sr, katowice.so, katowice.sa"), help: N_("pusty = wszystkie sądy (orzeczenia.ms.gov.pl)") },
  url_lub_id: { label: N_("Link do orzeczenia albo identyfikator"), help: N_("z wyników wyszukiwania") },
  karta: { label: N_("Karta orzeczenia SN"), placeholder: "https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=…" },
  url: { label: N_("Link do dokumentu") },
  numer_skargi: { label: N_("Numer skargi"), placeholder: N_("np. 43447/19") },
  doc_id: { label: N_("Identyfikator dokumentu"), help: N_("10 znaków, z wyników wyszukiwania NSA/WSA") },
  id: { label: N_("Identyfikator dokumentu"), help: N_("z wyników wyszukiwania") },
  numerKrs: { label: N_("Numer KRS") },
  nip: { label: N_("NIP") },
  regon: { label: N_("REGON") },
  rachunek: { label: N_("Numer rachunku") },
  kodWaluty: { label: N_("Waluta"), placeholder: N_("np. EUR") },
  kolejka_id: { label: N_("Numer zlecenia"), help: N_("z odpowiedzi PENDING") },
  urn_lub_sygnatura: { label: N_("Sygnatura lub URN decyzji") },
  tylkoAktualne: { label: N_("Tylko aktualne") },
  nazwa: { label: N_("Nazwa strony umowy"), help: N_("z polskimi znakami; każde słowo musi wystąpić") },
  rola: { label: N_("Czyja nazwa, NIP lub REGON"), options: { zamawiajacy: N_("zamawiającego (jednostki publicznej)"), wykonawca: N_("drugiej strony (wykonawcy)"), dowolna: N_("dowolnej strony") } },
  wykonawca: { label: N_("Nazwa wykonawcy") },
  wykonawcaNip: { label: N_("NIP wykonawcy") },
  wojewodztwo: { label: N_("Województwo zamawiającego") },
  miejscowosc: { label: N_("Miejscowość zamawiającego") },
  dataZawarciaOd: { label: N_("Zawarta od"), date: true },
  dataZawarciaDo: { label: N_("Zawarta do"), date: true },
  dataPublikacjiOd: { label: N_("Opublikowana od"), date: true },
  dataPublikacjiDo: { label: N_("Opublikowana do"), date: true },
  wartoscOd: { label: N_("Wartość od"), help: N_("rejestr nie podaje waluty ani tego, czy to kwota netto czy brutto") },
  wartoscDo: { label: N_("Wartość do") },
  status: { label: N_("Status umowy"), options: { Aktywna: N_("aktywna"), Nieaktywna: N_("nieaktywna") } },
  rodzajZmiany: { label: N_("Rodzaj zmiany umowy"), options: { TSU02: N_("aneks"), TSU03: N_("zmiana wyłączenia jawności"), TSU04: N_("zmiana danych strony"), TSU05: N_("rozwiązanie"), TSU06: N_("wypowiedzenie"), TSU07: N_("odstąpienie"), TSU10: N_("wygaśnięcie"), TSU11: N_("cesja"), inne: N_("inne") } },
  sortuj: { label: N_("Kolejność"), options: { publicationDateDesc: N_("najnowsze publikacje"), executionDateDesc: N_("najnowsze zawarcia"), priceDesc: N_("najwyższa wartość"), priceAsc: N_("najniższa wartość") } },
  rodzaj: {
    label: N_("Organ"),
    options: { KIO: N_("Krajowa Izba Odwoławcza"), SO: N_("sądy okręgowe (skargi na orzeczenia KIO)"), SA: N_("sądy apelacyjne"), SN: N_("Sąd Najwyższy"), wszystkie: N_("wszystkie") }
  },
  kategoria: {
    label: N_("Rodzaj dokumentu"),
    options: { "1": N_("interpretacja indywidualna"), "3": N_("interpretacja ogólna"), "11": N_("objaśnienia podatkowe") }
  },
  prawomocnosc: {
    label: N_("Prawomocność"),
    options: {
      prawomocna: N_("prawomocna"),
      nieprawomocna: N_("nieprawomocna"),
      czesciowo: N_("częściowo prawomocna"),
      uchylona: N_("uchylona")
    }
  }
};

// Nieznane pole: "dataOd" -> "Data od", "kolejka_id" -> "Kolejka id".
export function fieldLabel(name: string): McpFieldLabel {
  const known = MCP_FIELD_LABELS[name];
  if (known) return { ...known, label: t(known.label), help: known.help ? t(known.help) : undefined, placeholder: known.placeholder ? t(known.placeholder) : undefined, options: known.options ? Object.fromEntries(Object.entries(known.options).map(([value, label]) => [value, t(label)])) : undefined };
  const words = name
    .replace(/_/g, " ")
    .replace(/([a-ząćęłńóśźż])([A-ZĄĆĘŁŃÓŚŹŻ])/g, "$1 $2")
    .toLocaleLowerCase("pl");
  return { label: words.charAt(0).toLocaleUpperCase("pl") + words.slice(1) };
}

export function toolLabel(name: string, description?: string): McpToolLabel {
  const known = MCP_TOOL_LABELS[name];
  return known ? { ...known, label: t(known.label), help: t(known.help) } : { label: name, help: description ?? "" };
}

// Kolejność narzędzi w karcie Wyszukiwanie: najpierw szukanie po frazie (podstawowa
// forma), potem kontrola sygnatury, odczyty i pobieranie, na końcu obsługa dostępu.
function toolRank(name: string): number {
  const label = MCP_TOOL_LABELS[name];
  if (label?.fullText) return 0;
  if (label?.maintenance) return 4;
  if (/_sprawdz_|_lookup$|_szukaj/.test(name)) return 1;
  if (/_pobierz$|_odbierz_/.test(name)) return 3;
  return 2;
}

export function orderTools<T extends { name: string }>(tools: T[]): T[] {
  return tools
    .map((tool, index) => ({ tool, index }))
    .sort((a, b) => toolRank(a.tool.name) - toolRank(b.tool.name) || a.index - b.index)
    .map((item) => item.tool);
}

const PHRASE_FIELDS = new Set(["fraza", "tresc", "szukaj"]);

// Pola formularza: wymagane wskazanie (np. akt w ISAP), potem fraza, potem reszta.
export function orderFields<T>(fields: Array<[string, T]>, required: Set<string>): Array<[string, T]> {
  const rank = ([name]: [string, T]) => (required.has(name) && !PHRASE_FIELDS.has(name) ? 0 : PHRASE_FIELDS.has(name) ? 1 : 2);
  return fields
    .map((field, index) => ({ field, index }))
    .sort((a, b) => rank(a.field) - rank(b.field) || a.index - b.index)
    .map((item) => item.field);
}

/** Źródło z wyszukiwaniem po frazie (jego narzędzie z tą możliwością jest pierwsze). */
export function sourceHasPhraseSearch(sourceId: string): boolean {
  return Object.entries(MCP_TOOL_LABELS).some(([name, label]) => label.fullText && name.startsWith(`${sourceId}_`));
}
