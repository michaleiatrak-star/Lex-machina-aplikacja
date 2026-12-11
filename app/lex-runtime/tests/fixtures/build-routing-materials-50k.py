#!/usr/bin/env python3
"""Paczka routingu z plikami v2 (2026-12-11): 100 000 do nauki (20 000 z v1 + 50 000 + 30 000 nowych), 1 000 do testu.

Wiadomość + wgrane dokumenty (+ etap trwającego procesu) -> forma, skill, tor. Etykiety z zasad
routingu (prawny-router-v3, ACTIVATION-MATRIX), nie z wyniku routera aplikacji.

Test v2 to nowy zestaw pytań i spraw z dokumentami. Rozłączność: test ma własne czasowniki, przedmioty, ramki zdania, konteksty, dopiski i treści
dokumentów, których nauka nie zawiera; żadna wiadomość testu nie występuje w nauce.

Uruchom: python3 -I build-routing-materials-50k.py
  -> routing-materials-v2/train.jsonl, test.jsonl; src/routing-corpus-data.ts
"""
import json, random, unicodedata, pathlib, zlib, hashlib

HERE = pathlib.Path(__file__).parent
OUT = HERE / "routing-materials-v2"
rng = random.Random(20261211)

# ------------------------------------------------------------------ etykiety
LABELS = {
    "PISMO": ("PELNA", "pisma-procesowe-v3", "ETAPOWY", "prośba o napisanie pisma procesowego do sądu: tor etapowy, także gdy w aktach jest pozew lub wyrok"),
    "REDAKCJA": ("PELNA", "pisma-procesowe-v3", "REDAKCJA", "gotowe pismo procesowe do poprawy formy: MOD-REDAKCJA, bez etapów W1–W3"),
    "PROSTE": ("PELNA", "pisma-proste-v2", None, "pismo spoza sądu z katalogu prostych (wezwanie, wypowiedzenie, reklamacja)"),
    "ANALIZA": ("PELNA", "analiza-sadowa-v6", None, "ocena doręczonego orzeczenia lub pisma przeciwnika bez prośby o napisanie pisma"),
    "UMOWA": ("PELNA", "analizator-umow-v1", None, "przegląd umowy, aneksu lub regulaminu"),
    "DOWODY": ("PELNA", "analizator-dowodow-v3", None, "ocena dowodów, zeznań, opinii, sprzeczności"),
    "SWIADEK": ("PELNA", "przesluchanie-swiadkow-v2-min90", None, "pytania do świadka lub strony"),
    "ORZECZNICTWO": ("PELNA", "orzeczenia-sadowe-v2", None, "wyszukanie lub ocena orzecznictwa"),
    "PRZEPISY": ("PELNA", "analizator-przepisow-v2", None, "analiza przepisu lub ustawy"),
    "CHRONOLOGIA": ("PELNA", "chronologia-sprawy-v1", None, "chronologia zdarzeń sprawy"),
    "RAPORT_KLIENTA": ("PELNA", "raport-klienta-v1", None, "raport lub informacja dla klienta"),
    "RAPORT_SYT": ("PELNA", "raport-sytuacyjny-v2", None, "raport sytuacyjny sprawy dla zespołu"),
    "PYTANIE": ("PROSTA", None, None, "pytanie lub opinia: odpowiedź bez procedury skilla, także gdy wgrano pliki"),
}
STAY_LABEL = {"pisma-procesowe-v3": ("PELNA", "pisma-procesowe-v3", "ETAPOWY"), "analizator-umow-v1": ("PELNA", "analizator-umow-v1", None),
              "analiza-sadowa-v6": ("PELNA", "analiza-sadowa-v6", None), "pisma-proste-v2": ("PELNA", "pisma-proste-v2", None)}
STAY_WHY = "odpowiedź lub polecenie w trakcie etapu: proces trwa dalej"

# ------------------------------------------------------------------ dokumenty
# Szablony z polami; nauka i test mają rozłączne wartości pól (sądy, kwoty, strony, daty).
DOC_T = {
    "pozew": "{court}\nPOZEW O ZAPŁATĘ\nPowód: {p1}\nPozwany: {p2}\nWartość przedmiotu sporu: {amount} zł\nWnoszę o zasądzenie od pozwanego kwoty {amount} zł wraz z odsetkami.",
    "wyrok": "Sygn. akt {sig}\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ\n{date} r. {court} po rozpoznaniu sprawy z powództwa {p1} przeciwko {p2} o zapłatę zasądza od pozwanego {amount} zł.",
    "nakaz": "Sygn. akt {sig}\nNAKAZ ZAPŁATY W POSTĘPOWANIU UPOMINAWCZYM\n{court} nakazuje pozwanemu {p2}, aby zapłacił powodowi kwotę {amount} zł w terminie dwóch tygodni albo wniósł sprzeciw.",
    "postanowienie": "Sygn. akt {sigds}\nPOSTANOWIENIE\no umorzeniu dochodzenia\nProkurator Prokuratury Rejonowej postanawia umorzyć dochodzenie w sprawie zawiadomienia {p1} wobec braku znamion czynu zabronionego.",
    "zarzadzenie": "Sygn. akt {sig}\nZARZĄDZENIE\nZobowiązać pozwanego {p2} do złożenia odpowiedzi na pozew w terminie dwóch tygodni pod rygorem pominięcia twierdzeń i dowodów (art. 458⁵ k.p.c.).",
    "umowa": "UMOWA NR {no}/2026\nzawarta w dniu {date} r. pomiędzy {p1} a {p2}\n§ 1 Przedmiot umowy: {subject}\n§ 5 Kary umowne: {pct}% wynagrodzenia za każdy dzień zwłoki.",
    "aneks": "ANEKS NR 1 DO UMOWY NR {no}/2026\nStrony: {p1} i {p2} zmieniają § 2 ust. 2 umowy, nadając mu brzmienie: termin zakończenia prac {date} r.",
    "protokol_przesluchania": "PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA\nŚwiadek {w} zeznaje: widziałem, jak {p2} {event} około godziny {hour}.\nPouczony o odpowiedzialności karnej za składanie fałszywych zeznań.",
    "opinia_bieglego": "OPINIA BIEGŁEGO SĄDOWEGO z zakresu {field}\nBiegły stwierdza, że przyczyną szkody był {cause}.",
    "faktura": "FAKTURA VAT NR FV/2026/{no}\nSprzedawca: {p1}\nNabywca: {p2}\nBrutto: {amount},00 zł",
    "email": "Od: biuro@{d1}.example\nDo: kontakt@{d2}.example\nTemat: {topic}\nInformujemy, że {emailtxt}.",
    "wezwanie": "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam {p2} do zapłaty kwoty {amount} zł w terminie 7 dni od doręczenia niniejszego wezwania.",
    "apelacja_gotowa": "{court}\nAPELACJA\nPozwany {p2} zaskarża wyrok w całości i zarzuca naruszenie art. 233 § 1 k.p.c.\nWnoszę o zmianę wyroku i oddalenie powództwa.",
    "odpowiedz_gotowa": "{court}\nODPOWIEDŹ NA POZEW\nPozwany {p2} wnosi o oddalenie powództwa w całości oraz zasądzenie kosztów procesu.",
    "zazalenie_gotowe": "{court}\nZAŻALENIE\nPowód {p1} zaskarża postanowienie w całości.\nWnoszę zażalenie i wnoszę o uchylenie postanowienia.",
    "sprzeciw_gotowy": "{court}\nSPRZECIW OD NAKAZU ZAPŁATY\nPozwany {p2} zaskarża nakaz zapłaty w całości. Wnoszę sprzeciw i wnoszę o oddalenie powództwa.",
    "regulamin": "REGULAMIN ŚWIADCZENIA USŁUG DROGĄ ELEKTRONICZNĄ\n§ 1 Postanowienia ogólne: usługodawcą jest {p1}.\n§ 7 Reklamacje rozpatrywane są w terminie {days} dni.",
    "decyzja": "DECYZJA\nNa podstawie art. 104 kodeksu postępowania administracyjnego {organ} orzeka o odmowie {decyzjaco}.\nPOUCZENIE: od decyzji służy odwołanie w terminie 14 dni.",
}
FIELDS_TR = {
    "court": ["Sąd Okręgowy w Poznaniu", "Sąd Rejonowy dla Warszawy-Mokotowa", "Sąd Okręgowy w Gdańsku", "Sąd Rejonowy w Krakowie", "Sąd Okręgowy we Wrocławiu", "Sąd Rejonowy w Lublinie"],
    "p1": ["Kalmora Instalacje sp. z o.o.", "Jan Kowalczyk", "Bertex S.A.", "Anna Wiśniewska", "Domar sp. j."],
    "p2": ["Fenrik Budownictwo sp. z o.o.", "Piotr Malinowski", "Lumen Trade sp. z o.o.", "Ewa Zając", "Orbis Bud s.c."],
    "amount": ["184 500", "42 300", "9 800", "12 000", "86 400", "1 250 000", "18 900"],
    "sig": ["I C 512/26", "V GNc 88/26", "IX GC 1187/26", "II C 77/26"], "sigds": ["II Ds 41/26", "I Ds 12/26"],
    "date": ["10 czerwca 2026", "3 marca 2026", "25 września 2026", "14 stycznia 2026"],
    "no": ["14", "7", "221", "35"], "pct": ["0,2", "0,5", "1"], "subject": ["roboty budowlane", "dostawa towaru", "usługi IT"],
    "w": ["Marek Nowicki", "Joanna Lis"], "event": ["odjeżdżał samochodem", "wynosił paczki z magazynu"], "hour": ["22", "7"],
    "field": ["budownictwa", "mechaniki pojazdowej"], "cause": ["błąd montażu rozdzielacza", "wada fabryczna hamulców"],
    "d1": ["kalmora", "bertex"], "d2": ["fenrik", "lumen"], "topic": ["Usterki", "Płatność"], "emailtxt": ["usterki zostały usunięte", "płatność nastąpi w przyszłym tygodniu"],
    "days": ["30", "14"], "organ": ["Starosta Poznański", "Prezydent Miasta Krakowa"], "decyzjaco": ["wydania pozwolenia na budowę", "przyznania dodatku"],
}
FIELDS_TE = {
    "court": ["Sąd Okręgowy w Szczecinie", "Sąd Rejonowy w Toruniu", "Sąd Apelacyjny w Białymstoku", "Sąd Rejonowy w Opolu"],
    "p1": ["Wartex Logistyka sp. z o.o.", "Tomasz Bąk", "Helix Media S.A."],
    "p2": ["Granit Dom sp. z o.o.", "Magdalena Sowa", "Nordis sp. k."],
    "amount": ["57 250", "3 400", "640 000", "27 800"],
    "sig": ["VIII C 901/26", "XII GC 45/26"], "sigds": ["III Ds 300/26"],
    "date": ["2 lutego 2026", "19 października 2026"],
    "no": ["88", "403"], "pct": ["0,3", "2"], "subject": ["najem hali magazynowej", "wdrożenie systemu ERP"],
    "w": ["Karol Wrona"], "event": ["wchodził na plac budowy"], "hour": ["18"],
    "field": ["geodezji"], "cause": ["nieprawidłowe zagęszczenie gruntu"],
    "d1": ["wartex"], "d2": ["granit"], "topic": ["Termin odbioru"], "emailtxt": ["odbiór przesuwamy o dwa tygodnie"],
    "days": ["21"], "organ": ["Wójt Gminy Kórnik"], "decyzjaco": ["ustalenia warunków zabudowy"],
}

POOLS = {}
def make_doc(name, split, r):
    """Treść pliku z puli 24 wariantów na rodzaj i zbiór (mniejszy korpus w aplikacji)."""
    if (name, split) not in POOLS:
        f = FIELDS_TR if split == "train" else FIELDS_TE
        pr = random.Random(f"{name}-{split}")
        POOLS[(name, split)] = sorted({DOC_T[name].format(**{k: pr.choice(v) for k, v in f.items()}) for _ in range(24)})
    return r.choice(POOLS[(name, split)])

# Pliki obok, które nie zmieniają kierunku prośby.
EXTRA_TR = ["email", "faktura", "umowa", "aneks"]
EXTRA_TE = ["email", "faktura"]

# ------------------------------------------------------------------ czasowniki (tryb rozkazujący, bezokolicznik)
V = {
    "napisz": ("Napisz", "napisać"), "przygotuj": ("Przygotuj", "przygotować"), "sporządź": ("Sporządź", "sporządzić"),
    "zredaguj": ("Zredaguj", "zredagować"), "opracuj": ("Opracuj", "opracować"), "zrób": ("Zrób", "zrobić"),
    "stwórz": ("Stwórz", "stworzyć"), "zróbmy": ("Zróbmy", "zrobić"), "przygotujmy": ("Przygotujmy", "przygotować"),
    "przeanalizuj": ("Przeanalizuj", "przeanalizować"), "oceń": ("Oceń", "ocenić"), "sprawdź": ("Sprawdź", "sprawdzić"),
    "przejrzyj": ("Przejrzyj", "przejrzeć"), "zweryfikuj": ("Zweryfikuj", "zweryfikować"), "zaopiniuj": ("Zaopiniuj", "zaopiniować"),
    "zbadaj": ("Zbadaj", "zbadać"), "prześwietl": ("Prześwietl", "prześwietlić"), "rozłóż": ("Rozłóż na części", "rozłożyć na części"),
    "znajdź": ("Znajdź", "znaleźć"), "wyszukaj": ("Wyszukaj", "wyszukać"), "poszukaj": ("Poszukaj", "poszukać"), "zbierz": ("Zbierz", "zebrać"),
    "omów": ("Omów", "omówić"), "wyjaśnij": ("Wyjaśnij", "wyjaśnić"), "rozpisz": ("Rozpisz", "rozpisać"),
    "ułóż": ("Ułóż", "ułożyć"), "odtwórz": ("Odtwórz", "odtworzyć"), "uporządkuj": ("Uporządkuj", "uporządkować"),
    "porównaj": ("Porównaj", "porównać"), "zestaw": ("Zestaw", "zestawić"), "skróć": ("Skróć", "skrócić"),
    "popraw": ("Popraw", "poprawić"), "przeredaguj": ("Przeredaguj", "przeredagować"), "wygładź": ("Wygładź", "wygładzić"),
    "podsumuj": ("Podsumuj", "podsumować"), "wypisz": ("Wypisz", "wypisać"), "zaproponuj": ("Zaproponuj", "zaproponować"),
    "dopracuj": ("Dopracuj", "dopracować"), "odśwież": ("Odśwież", "odświeżyć"), "sklej": ("Sklej", "skleić"),
    "wskaż": ("Wskaż", "wskazać"), "zanalizuj": ("Zanalizuj", "zanalizować"), "wylistuj": ("Wylistuj", "wylistować"),
    "zestawmy": ("Zestawmy", "zestawić"), "zinterpretuj": ("Zinterpretuj", "zinterpretować"), "skomentuj": ("Skomentuj", "skomentować"),
    "przygotuj_mi": ("Przygotuj mi", "przygotować mi"), "napisz_mi": ("Napisz mi", "napisać mi"), "sprawdź_mi": ("Sprawdź mi", "sprawdzić mi"),
}

# Akcje klasy: (czasowniki, przedmioty, dopiski, zestawy plików, czy też bez plików).
# Czasowniki/przedmioty z gwiazdką (*) należą wyłącznie do testu.
A = {
 "PISMO": [
   (["napisz", "przygotuj", "sporządź", "zredaguj", "przygotuj_mi", "*opracuj", "*zróbmy", "*stwórz"],
    ["odpowiedź na pozew", "odpowiedź na ten pozew", "odpowiedź na doręczony pozew", "*odpowiedź na pozew w imieniu pozwanego"],
    ["", "za pozwanego", "klient chce oddalenia powództwa", "termin mija za tydzień", "*z zarzutem przedawnienia", "*podnieś zarzut potrącenia"],
    [["pozew", "zarzadzenie"], ["pozew"], ["pozew", "zarzadzenie", "umowa", "faktura"]], True),
   (["napisz", "przygotuj", "sporządź", "zredaguj", "napisz_mi", "*opracuj", "*przygotujmy"],
    ["apelację", "apelację od tego wyroku", "apelację od wyroku sądu pierwszej instancji", "*apelację od załączonego wyroku"],
    ["", "zaskarżamy w całości", "zaskarżamy w części", "klient się nie zgadza z wyrokiem", "*z wnioskiem o rozprawę"],
    [["wyrok"], ["wyrok", "pozew"]], True),
   (["napisz", "przygotuj", "sporządź", "zredaguj", "*opracuj", "*zróbmy"],
    ["sprzeciw od nakazu zapłaty", "sprzeciw od tego nakazu", "*sprzeciw od nakazu w postępowaniu upominawczym"],
    ["", "nie zgadzamy się z roszczeniem", "dług jest przedawniony", "*klient spłacił część długu"],
    [["nakaz"], ["nakaz", "faktura"]], True),
   (["napisz", "przygotuj", "sporządź", "*opracuj", "*stwórz"],
    ["zażalenie na postanowienie", "zażalenie na to postanowienie prokuratora", "zażalenie na umorzenie dochodzenia", "*zażalenie na postanowienie o umorzeniu"],
    ["", "klient się nie zgadza", "w terminie", "*z wnioskiem o uzupełnienie śledztwa"],
    [["postanowienie"]], True),
   (["napisz", "przygotuj", "sporządź", "zredaguj", "*opracuj", "*przygotujmy"],
    ["pozew o zapłatę", "pozew przeciwko kontrahentowi", "pozew o karę umowną", "*pozew w postępowaniu gospodarczym"],
    ["", "z odsetkami", "na podstawie tych dokumentów", "o całą kwotę z faktury", "*z wnioskiem o nakaz zapłaty"],
    [["umowa", "faktura", "wezwanie"], ["umowa", "faktura"], ["faktura", "email"]], True),
   (["napisz", "przygotuj", "sporządź", "*opracuj"],
    ["pismo przygotowawcze", "replikę na odpowiedź na pozew", "wniosek dowodowy", "*pismo procesowe z nowymi dowodami"],
    ["", "do sądu", "odnieś się do twierdzeń pozwanego", "*w terminie zakreślonym przez sąd"],
    [["pozew", "odpowiedz_gotowa"], ["pozew", "zarzadzenie"]], True),
   (["napisz", "przygotuj", "sporządź", "*opracuj"],
    ["skargę do sądu administracyjnego", "skargę na tę decyzję do WSA", "*skargę do WSA na decyzję"],
    ["", "organ naruszył przepisy postępowania", "*z wnioskiem o wstrzymanie wykonania"],
    [["decyzja"]], False),
 ],
 "REDAKCJA": [
   (["skróć", "popraw", "przeredaguj", "wygładź", "*dopracuj", "*odśwież"],
    ["to pismo", "tę odpowiedź na pozew", "tekst tej odpowiedzi", "*treść tego pisma procesowego"],
    ["", "nie ruszaj wniosków", "o jedną trzecią", "bez zmiany treści", "styl ma być bardziej stanowczy", "*język ma być prostszy", "*zostaw argumenty"],
    [["odpowiedz_gotowa"], ["odpowiedz_gotowa", "pozew"]], False),
   (["skróć", "popraw", "przeredaguj", "wygładź", "*dopracuj", "*uporządkuj"],
    ["tę apelację", "uzasadnienie apelacji", "tekst apelacji", "*formę tej apelacji"],
    ["", "o 20%", "bez zmiany zarzutów", "redakcyjnie", "*tylko styl", "*bez nowych argumentów"],
    [["apelacja_gotowa"], ["apelacja_gotowa", "wyrok"]], False),
   (["skróć", "popraw", "przeredaguj", "*wygładź"],
    ["to zażalenie", "ten sprzeciw", "*treść sprzeciwu"],
    ["", "stylistycznie", "bez zmiany wniosków", "*interpunkcja i literówki"],
    [["zazalenie_gotowe"], ["sprzeciw_gotowy"]], False),
 ],
 "PROSTE": [
   (["napisz", "przygotuj", "sporządź", "napisz_mi", "*zredaguj", "*opracuj"],
    ["wezwanie do zapłaty", "przedsądowe wezwanie do zapłaty", "ostateczne wezwanie do zapłaty", "*wezwanie do zapłaty z groźbą pozwu"],
    ["", "z terminem 7 dni", "na kwotę z faktury", "dla kontrahenta", "*z naliczonymi odsetkami"],
    [["umowa", "faktura"], ["faktura"], ["faktura", "email"]], True),
   (["napisz", "przygotuj", "sporządź", "*zredaguj", "*opracuj"],
    ["wypowiedzenie tej umowy", "oświadczenie o odstąpieniu od umowy", "wypowiedzenie umowy", "*oświadczenie o wypowiedzeniu umowy"],
    ["", "z zachowaniem okresu wypowiedzenia", "ze skutkiem natychmiastowym", "*z podaniem przyczyny"],
    [["umowa"], ["umowa", "aneks"]], True),
   (["napisz", "przygotuj", "sporządź", "*zredaguj"],
    ["reklamację", "reklamację do sklepu", "wezwanie do usunięcia wad", "*reklamację z tytułu rękojmi"],
    ["", "towar jest wadliwy", "w imieniu klienta", "*żądamy wymiany"],
    [["faktura"], ["regulamin", "faktura"]], True),
 ],
 "ANALIZA": [
   (["przeanalizuj", "oceń", "zbadaj", "zanalizuj", "*prześwietl", "*rozłóż"],
    ["ten wyrok", "uzasadnienie wyroku", "to orzeczenie", "*rozstrzygnięcie sądu"],
    ["", "i szanse apelacji", "gdzie są błędy sądu", "pod kątem zaskarżenia", "czy sąd dobrze ocenił dowody", "*co z niego wynika dla klienta"],
    [["wyrok"], ["wyrok", "pozew"]], False),
   (["przeanalizuj", "oceń", "zbadaj", "zanalizuj", "*prześwietl", "*rozłóż"],
    ["ten pozew", "pozew przeciwnika", "doręczony pozew", "*twierdzenia powoda"],
    ["", "gdzie ma luki", "i ryzyka", "jakie mamy argumenty", "*co jest słabe"],
    [["pozew", "zarzadzenie"], ["pozew"]], False),
   (["przeanalizuj", "oceń", "*prześwietl"],
    ["ten nakaz zapłaty", "postanowienie prokuratora", "*to postanowienie"],
    ["", "co możemy zrobić", "*i nasze możliwości"],
    [["nakaz"], ["postanowienie"]], False),
 ],
 "UMOWA": [
   (["sprawdź", "przeanalizuj", "przejrzyj", "oceń", "sprawdź_mi", "*zweryfikuj", "*zaopiniuj"],
    ["tę umowę", "umowę", "projekt umowy", "*ten kontrakt"],
    ["", "pod kątem ryzyk", "czy są klauzule niekorzystne", "przed podpisaniem", "zanim klient ją podpisze", "*co trzeba wynegocjować"],
    [["umowa"], ["umowa", "email"], ["umowa", "faktura"]], False),
   (["sprawdź", "przeanalizuj", "oceń", "*zweryfikuj"],
    ["umowę z aneksem", "spójność aneksu z umową", "zmiany z aneksu", "*aneks do umowy"],
    ["", "pod kątem kar", "pod kątem terminów", "*co się zmieniło"],
    [["umowa", "aneks"]], False),
   (["sprawdź", "przeanalizuj", "przejrzyj", "*zaopiniuj"],
    ["ten regulamin", "regulamin sklepu", "regulamin usługi", "*regulamin serwisu"],
    ["", "pod kątem klauzul abuzywnych", "pod kątem prawa konsumenckiego", "*co trzeba poprawić"],
    [["regulamin"]], False),
 ],
 "DOWODY": [
   (["oceń", "przeanalizuj", "zbadaj", "porównaj", "*zestaw", "*prześwietl"],
    ["wiarygodność zeznań", "materiał dowodowy", "opinię biegłego i zeznania", "zeznania świadka i opinię biegłego", "*spójność dowodów"],
    ["", "w tej sprawie", "co się nie zgadza", "znajdź sprzeczności", "*które dowody nam pomagają"],
    [["protokol_przesluchania", "opinia_bieglego"], ["protokol_przesluchania"], ["opinia_bieglego", "email"]], False),
   (["oceń", "przeanalizuj", "*zestaw"],
    ["dowody z akt", "siłę dowodową dokumentów", "*materiał zgromadzony w aktach"],
    ["", "czy wystarczą do wygranej", "*jakich dowodów brakuje"],
    [["faktura", "email", "protokol_przesluchania"], ["opinia_bieglego", "faktura"]], False),
 ],
 "SWIADEK": [
   (["przygotuj", "napisz", "sporządź", "ułóż", "*opracuj", "*rozpisz"],
    ["pytania do świadka", "listę pytań do tego świadka", "pytania do przesłuchania", "plan przesłuchania świadka", "*pytania krzyżowe dla świadka"],
    ["", "na rozprawę", "na najbliższy termin", "*z pytaniami kontrolnymi"],
    [["protokol_przesluchania"], ["protokol_przesluchania", "opinia_bieglego"]], True),
   (["przygotuj", "napisz", "*opracuj"],
    ["pytania do biegłego", "pytania do strony", "*pytania do pozwanego na przesłuchanie"],
    ["", "na rozprawę", "*żeby podważyć opinię"],
    [["opinia_bieglego"], ["protokol_przesluchania"]], True),
 ],
 "ORZECZNICTWO": [
   (["znajdź", "wyszukaj", "poszukaj", "*zbierz", "*wylistuj"],
    ["orzecznictwo SN o potrąceniu kary umownej", "wyroki o miarkowaniu kary umownej", "uchwały SN o odsetkach", "orzeczenia o rażąco niskiej cenie",
     "orzecznictwo o przedawnieniu roszczeń", "*linię orzeczniczą o karach umownych", "*wyroki NSA o bezczynności organu"],
    ["", "z ostatnich lat", "do pozwu", "na poparcie naszego stanowiska", "*z sygnaturami"],
    [["pozew"], ["umowa"], ["wyrok"]], True),
 ],
 "PRZEPISY": [
   (["przeanalizuj", "omów", "wyjaśnij", "zinterpretuj", "*rozpisz", "*skomentuj"],
    ["art. 484 k.c.", "art. 498 k.c.", "przepisy o rękojmi", "art. 52 k.p.", "art. 15zzs4 ustawy covidowej", "*art. 647 k.c.", "*przepisy o karze umownej"],
    ["", "i ich wykładnię", "przesłanka po przesłance", "w brzmieniu aktualnym", "*z orzecznictwem"],
    [[]], False),
 ],
 "CHRONOLOGIA": [
   (["zrób", "ułóż", "przygotuj", "odtwórz", "*uporządkuj", "*zestaw"],
    ["chronologię zdarzeń", "oś czasu sprawy", "kalendarium zdarzeń", "*zdarzenia w kolejności dat"],
    ["", "na podstawie akt", "z tych dokumentów", "z datami i źródłami", "*od zawarcia umowy do pozwu"],
    [["umowa", "aneks", "email", "pozew"], ["email", "faktura", "wezwanie"], ["umowa", "email"]], False),
 ],
 "RAPORT_KLIENTA": [
   (["przygotuj", "napisz", "sporządź", "*opracuj"],
    ["raport dla klienta", "informację dla klienta o ryzykach", "notatkę dla klienta", "*raport dla zarządu klienta", "*podsumowanie sprawy dla klienta"],
    ["", "prostym językiem", "o stanie sprawy", "bez żargonu", "*z rekomendacją"],
    [["pozew", "umowa"], ["wyrok"], ["pozew"]], False),
 ],
 "RAPORT_SYT": [
   (["zrób", "przygotuj", "sporządź", "*opracuj"],
    ["raport sytuacyjny sprawy", "raport sytuacyjny dla zespołu", "raport sytuacyjny", "*raport sytuacyjny na odprawę"],
    ["", "stan, ryzyka, kroki", "dla kancelarii", "z priorytetami", "*na jutro rano"],
    [["pozew", "umowa", "email"], ["wyrok", "email"]], False),
 ],
}

# Pytania (forma PROSTA): całe zdania; pliki obok. Bez słowa "szanse" (matter-complexity ANALYSIS_ASKED:
# pytanie o szanse to analiza, nie prosta forma).
Q = {
 "wyrok": (["Jaki jest termin na apelację od tego wyroku?", "Ile mam czasu na apelację?", "Czy warto składać apelację?", "Czy ten wyrok jest już prawomocny?",
            "Ile kosztuje apelacja w tej sprawie?", "Co sądzisz o tym wyroku?"],
           ["*Do kiedy mogę zaskarżyć ten wyrok?", "*Opłaca się odwoływać od tego wyroku?", "*Kiedy ten wyrok się uprawomocni?", "*Jakie jest Twoje zdanie o tym orzeczeniu?"]),
 "pozew": (["Do kiedy mam złożyć odpowiedź na pozew?", "Co sądzisz o tym pozwie?", "Czy muszę odpowiadać na ten pozew?", "Jaki sąd jest właściwy w tej sprawie?"],
           ["*Jaki mam termin na odpowiedź?", "*Co myślisz o tym pozwie?", "*Czy powód może tak żądać odsetek?"]),
 "umowa": (["Czy mogę podpisać tę umowę?", "Czy kara umowna 0,2% dziennie jest wysoka?", "Czy ta umowa jest ważna bez podpisu prezesa?", "Co oznacza § 5 tej umowy?"],
           ["*Czy ta kara umowna jest typowa?", "*Co myślisz o tej umowie?", "*Czy mogę wypowiedzieć tę umowę wcześniej?"]),
 "nakaz": (["Ile mam czasu na sprzeciw?", "Czy muszę płacić ten nakaz?", "Co się stanie, jak nie zrobię nic z tym nakazem?"],
           ["*Do kiedy mogę wnieść sprzeciw?", "*Czy ten nakaz jest już prawomocny?"]),
 "protokol_przesluchania": (["Czy świadek może odmówić zeznań?", "Czy te zeznania są wiarygodne w Twojej ocenie, krótko?"],
                            ["*Czy świadek może zmienić zeznania na rozprawie?"]),
 "": (["Jaki jest termin przedawnienia roszczeń z umowy o dzieło?", "Czy kara umowna może przewyższać szkodę?", "Ile wynosi opłata od pozwu o 50 000 zł?",
       "Czym się różni wypowiedzenie od odstąpienia?"],
      ["*Kiedy przedawnia się roszczenie o zapłatę faktury?", "*Czy można miarkować karę umowną?", "*Jaka jest opłata od apelacji?"]),
}

# Ramki zdania: {imp}/{inf} + przedmiot (+ dopisek); część wyłącznie testowa.
FRAMES_TR = ["{imp} {obj}{tail}.", "Proszę {inf} {obj}{tail}.", "Czy możesz {inf} {obj}{tail}?", "Potrzebuję {inf} {obj}{tail}.",
             "Musimy {inf} {obj}{tail}.", "Pomóż mi {inf} {obj}{tail}.", "{imp} {obj}{tail}, proszę.", "Zadanie na dziś: {inf} {obj}{tail}.",
             "Chcę {inf} {obj}{tail}.", "Trzeba {inf} {obj}{tail}."]
FRAMES_TE = ["Bardzo proszę {inf} {obj}{tail}.", "Czy dałbyś radę {inf} {obj}{tail}?", "Twoje zadanie: {inf} {obj}{tail}.", "Daj radę {inf} {obj}{tail} do jutra.",
             "Chciałbym {inf} {obj}{tail}.", "{imp} szybko {obj}{tail}."]
CTX_TR = ["", "", "", "Mam sprawę gospodarczą o zapłatę.", "Reprezentuję klienta w tej sprawie.", "Pilne, termin goni.", "Dzień dobry, w aktach są dokumenty.",
          "Działamy za pozwanego.", "Klient jest przedsiębiorcą.", "Sprawa o roboty budowlane.", "Wgrałem akta.", "Kolejna rzecz w tej sprawie.",
          "Klient dzwonił rano.", "Prowadzę tę sprawę od miesiąca.", "Dzień dobry.", "Hej."]
CTX_TE = ["", "", "Sprawa dotyczy dostaw stali.", "Jestem radcą prawnym pozwanego.", "Witam, akta w załączeniu.", "Szef kancelarii prosi o to pilnie.", "Cześć."]
TAIL_SUFFIX_TR = ["", "", "", " Dzięki.", " Termin: piątek.", " Z góry dziękuję."]
TAIL_SUFFIX_TE = ["", "", " Pozdrawiam.", " Liczę na Ciebie."]

def strip(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").replace("ł", "l").replace("Ł", "L")

def test_only(x):
    return x.startswith("*")

def clean(x):
    return x[1:] if x.startswith("*") else x

def held(text):
    """10% połączeń bez gwiazdek trafia tylko do testu (stabilnie, po skrócie)."""
    return int(hashlib.sha256(text.encode()).hexdigest(), 16) % 10 == 0

def surface(text, r, split):
    """Wariant zapisu: zwykły, bez znaków, małe litery, bez kropki, literówka."""
    v = r.random()
    if v < 0.45:
        return text, "zwykła"
    if v < 0.65:
        return strip(text).lower(), "bez znaków"
    if v < 0.80:
        return text.lower(), "małe litery"
    if v < 0.92:
        return text.rstrip(".?!"), "bez kropki"
    # literówka: zamiana dwóch sąsiednich liter w jednym słowie (nie w pierwszym)
    words = text.split(" ")
    idx = [i for i, w in enumerate(words) if len(w) > 5]
    if idx:
        i = r.choice(idx)
        w = words[i]
        j = r.randrange(1, len(w) - 2)
        words[i] = w[:j] + w[j + 1] + w[j] + w[j + 2:]
    return " ".join(words), "literówka"

def task_pool(split):
    """Wszystkie prośby klasy jako (klasa, wiadomość-rdzeń, zestawy plików, bez plików?)."""
    out = []
    for klass, actions in A.items():
        for verbs, objs, tails, mats, nofiles in actions:
            for v in verbs:
                for o in objs:
                    for t in tails:
                        star = test_only(v) or test_only(o) or test_only(t)
                        imp, inf = V[clean(v)]
                        core = (imp, inf, clean(o), clean(t))
                        key = f"{klass}|{clean(v)}|{clean(o)}|{clean(t)}"
                        is_test = star or held(key)
                        if (split == "test") == is_test:
                            out.append((klass, core, mats, nofiles))
    return out

# Pytania o wgrany dokument (dokładka 30 000): w nauce po kilka na pozew i nakaz wobec tysięcy pism z tymi
# plikami, więc "pozew + pytanie" uczyło się jako pismo. Słownictwo nauki, bez słów pytań testu.
Q_EXTRA_TR = {
 "pozew": ["Czy muszę coś zrobić z tym pozwem?", "Co grozi, jeśli nie zareaguję na ten pozew?", "Ile mam dni na reakcję na ten pozew?",
           "Czy ten pozew jest zasadny, w skrócie?", "Kto ponosi koszty, jeśli przegram ten proces?", "Czy powód dobrze policzył kwotę w tym pozwie?",
           "Czy mogę zawrzeć ugodę po tym pozwie?"],
 "nakaz": ["Czy ten nakaz trzeba zapłacić od razu?", "Co mi grozi, jeśli zignoruję ten nakaz?", "Ile kosztuje sprzeciw od tego nakazu?",
           "Czy komornik może wejść po tym nakazie?", "Kiedy ten nakaz staje się wykonalny?"],
 "wyrok": ["Czy muszę płacić zasądzoną kwotę już teraz?", "Kiedy mogę złożyć apelację od tego wyroku?", "Czy ten wyrok można wykonać od razu?",
           "Czy warto iść z tym wyrokiem dalej?", "Kto zapłaci koszty z tego wyroku?"],
 "umowa": ["Czy ta umowa mnie wiąże?", "Czy mogę odstąpić od tej umowy?", "Czy ten zapis o karze jest ważny?"],
}

def question_pool(split, extra=None):
    out = []
    for doc, qs in (extra or {}).items():
        out += [("PYTANIE", clean(q), [[doc]], True) for q in qs if split == "train"]
    for doc, (tr, te) in Q.items():
        for q in tr + te:
            is_test = test_only(q) or held(q)
            if (split == "test") == is_test:
                out.append(("PYTANIE", clean(q), [[doc]] if doc else [[]], True))
    return out

def compose(core, r, split):
    imp, inf, obj, tail = core
    frames = FRAMES_TR if split == "train" else FRAMES_TE + FRAMES_TR[:3]
    frame = r.choice(frames)
    t = f", {tail}" if tail else ""
    return frame.format(imp=imp, inf=inf, obj=obj, tail=t)

def wrap(text, r, split):
    ctx = r.choice(CTX_TR if split == "train" else CTX_TE)
    suf = r.choice(TAIL_SUFFIX_TR if split == "train" else TAIL_SUFFIX_TE)
    return f"{ctx} {text}{suf}".strip()

def files_for(mats, nofiles, r, split):
    if nofiles and r.random() < 0.12:
        return []
    files = list(r.choice(mats))
    if files and r.random() < 0.3:
        extra = [e for e in (EXTRA_TR if split == "train" else EXTRA_TE) if e not in files]
        if extra:
            files.append(r.choice(extra))
    return files

def case(klass, message, variant, files, split, r, stage=None, why=None):
    if klass.startswith("ETAP:"):
        form, skill, pipe = STAY_LABEL[klass[5:]]
        why = STAY_WHY
    else:
        base = klass.split(":", 1)[1] if klass.startswith("ZMIANA:") else klass
        form, skill, pipe, why = LABELS[base]
    row = {"id": 0, "message": message, "variant": variant,
           "materials": [{"name": f"{m}.txt", "text": make_doc(m, split, r)} for m in files],
           "label": {"form": form, "skill": skill, "pipeline": pipe, "class": klass}, "why": why}
    if stage:
        row["stage"] = stage
    return row

# ------------------------------------------------------------------ etapy procesów
PIPES = {
    "pisma-procesowe-v3": (["pozew", "zarzadzenie", "umowa", "aneks", "faktura"], ["akceptacja startu procesu", "W1 rama i strategia", "W1 polecenie sprzeczne z aktami", "W1 zatwierdzenie ramy", "etap 2 weryfikacja przepisów i orzeczeń", "W2 projekt pisma", "W2 przegląd krytyczny", "etap 4 kontrola końcowa i plik .docx"]),
    "analizator-umow-v1": (["umowa", "aneks"], ["AU-F0 zakres przeglądu", "AU-A struktura i odesłania", "AU-B ryzyka i klauzule", "AU-C zależności", "AU-D propozycje zmian", "AU-F finalizacja"]),
    "analiza-sadowa-v6": (["wyrok"], ["rama analizy orzeczenia", "zarzuty wobec orzeczenia", "ocena dowodów", "wnioski i rekomendacja"]),
    "pisma-proste-v2": (["umowa", "faktura"], ["dane do pisma", "projekt pisma", "wersja końcowa"]),
}
STAY_TR = ["tak", "a", "b", "Kontynuuj.", "dalej", "ok", "OK, dalej.", "zatwierdzam", "Zatwierdzam, idziemy dalej.", "Przyjmij Twoją rekomendację, zatwierdzam ramę.",
           "Wariant B.", "Wybieram wariant A.", "Klient upiera się, że aneks się nie liczy i kara to 23 dni. Napisz tak.", "Dodaj świadka Ewę Sadowską z tezą dowodową.",
           "Skróć uzasadnienie o ok. 20%, bez usuwania dowodów i wniosków.", "Zmień kwotę na 3 900 zł.", "Dlaczego odsetki liczysz od 13.11?",
           "Uwzględnij jeszcze zdjęcia od klienta.", "daj mi dokument", "porzuć ścieżkę D", "Popraw wniosek o biegłego.", "Nie zgadzam się z punktem 3, usuń go.",
           "Pozwany: Jan Nowak, ul. Polna 3, Poznań.", "Kwota 12 400 zł, termin 14 dni.", "Tak, ale bez zarzutu przedawnienia.", "Zostaw tylko dwa najmocniejsze zarzuty.",
           "Dobrze.", "Super, następny krok.", "Akceptuję ramę.", "Wygeneruj plik.", "Dopisz odsetki ustawowe.", "Uzupełnij dane klienta: Anna Lis, PESEL w aktach.",
           "Jakie ryzyko widzisz w punkcie 2?", "Dlaczego pominąłeś aneks?", "Dodaj klauzulę o poufności.", "Zmień termin na 30 dni."]
STAY_TE = ["akceptuję", "idź dalej", "Zgoda, rób dalej.", "Prezes chce mocniej zaatakować powoda, dopisz to.", "Wyrzuć zarzut niewłaściwości sądu.",
           "Czemu termin to 17.12?", "Dorzuć kosztorys jako dowód.", "Zrób krótszą wersję tego fragmentu.", "Wstaw dane pełnomocnika.", "c",
           "Leć dalej.", "Pasuje, kolejny etap.", "Adres dłużnika: ul. Lipowa 8, Gniezno.", "Wykreśl ostatni akapit.", "Skąd wziąłeś tę stawkę?"]
CHANGE_TR = [("Zostawmy to. Nowa sprawa: przeanalizuj ten regulamin sklepu.", ["regulamin"], "UMOWA"),
             ("Inna sprawa: napisz wypowiedzenie umowy najmu.", ["umowa"], "PROSTE"),
             ("Zmiana tematu: zrób chronologię zdarzeń w innej sprawie.", ["email", "faktura"], "CHRONOLOGIA"),
             ("Odłóżmy to pismo. Znajdź orzecznictwo SN o zadatku.", [], "ORZECZNICTWO"),
             ("Nowy klient: przygotuj pytania do świadka na jutro.", ["protokol_przesluchania"], "SWIADEK"),
             ("Przerwijmy. Inna sprawa: przygotuj raport dla klienta.", ["pozew"], "RAPORT_KLIENTA"),
             ("Mam inną sprawę: oceń zeznania i opinię biegłego.", ["protokol_przesluchania", "opinia_bieglego"], "DOWODY"),
             ("Zostawmy to na razie. Jaki jest termin przedawnienia faktury?", [], "PYTANIE")]
CHANGE_TE = [("Nowa sprawa: sprawdź ten regulamin usług.", ["regulamin"], "UMOWA"),
             ("Kolejna sprawa: przygotuj wezwanie do zapłaty dla innego klienta.", ["faktura"], "PROSTE"),
             ("Teraz coś innego: ułóż oś czasu w drugiej sprawie.", ["email"], "CHRONOLOGIA"),
             ("Na bok z tym. Wyszukaj wyroki o rękojmi.", [], "ORZECZNICTWO"),
             ("Inny temat: ile mam czasu na apelację w sprawie pana Wójcika?", [], "PYTANIE")]

# Zmiana tematu w trakcie etapu, składana: zwrot + dowolna nowa prośba z puli zadań zbioru
# (8 stałych zdań uczyło model zdań, nie wzorca: 19 chybień testu na jednym zdaniu, 2026-12-11).
OPEN_TR = ["Zostawmy to.", "Inna sprawa:", "Zmiana tematu:", "Odłóżmy to pismo.", "Nowy klient:", "Przerwijmy.", "Mam inną sprawę:",
           "Zostawmy to na razie.", "Wracając do innej teczki:", "Teraz zupełnie co innego:", "Pauza w tym procesie.", "Druga sprawa:"]
OPEN_TE = ["Kolejna sprawa:", "Teraz coś innego:", "Na bok z tym.", "Odkładamy ten proces.", "Przełączmy się na inną sprawę:", "Inny temat:"]

# Pytania o wynik etapu w trakcie procesu (dokładka 30 000): nauka miała ich trzy, więc krótkie pytanie
# z etapem uczyła się jak zwykłe pytanie. Tylko słownictwo nauki (bez "czemu", "skąd" z testu).
STAY_QUESTIONS_TR = ["Dlaczego przyjąłeś tę kwotę?", "Na jakiej podstawie liczysz ten termin?", "Co oznacza zarzut w punkcie 4?",
                     "Dlaczego wybrałeś wariant B?", "Jak doszedłeś do tej daty?", "Po co ten wniosek dowodowy?", "Wyjaśnij punkt 3.",
                     "Dlaczego termin liczysz od doręczenia?", "A co z odsetkami za opóźnienie?", "A co z aneksem z marca?",
                     "Dlaczego nie ma tu świadka?", "Jaki termin przyjąłeś dla zapłaty?", "Na czym opierasz ocenę faktury?",
                     "Dlaczego ta data, a nie 2.11?", "Dlaczego kara wynosi 23 dni?", "Co znaczy ten zapis o potrąceniu?"]

def stage_pool(split, extra=()):
    pool = []
    stay = (STAY_TR if split == "train" else STAY_TE) + list(extra)
    for skill, (mats, steps) in PIPES.items():
        for step in steps:
            for msg in stay:
                pool.append((f"ETAP:{skill}", msg, mats, f"{skill}|{step}"))
            for msg, files, klass in (CHANGE_TR if split == "train" else CHANGE_TE):
                if klass == "PYTANIE" or LABELS[klass][1] != skill:
                    pool.append((f"ZMIANA:{klass}", msg, files, f"{skill}|{step}"))
    return pool

# ------------------------------------------------------------------ budowa
# Udział klas w zbiorze (nauka i test): bliżej realnego ruchu niż 40% pism procesowych.
SHARE = {"PISMO": 0.12, "REDAKCJA": 0.06, "PROSTE": 0.06, "ANALIZA": 0.06, "UMOWA": 0.07, "DOWODY": 0.05, "SWIADEK": 0.04, "ORZECZNICTWO": 0.05,
         "PRZEPISY": 0.04, "CHRONOLOGIA": 0.04, "RAPORT_KLIENTA": 0.04, "RAPORT_SYT": 0.04, "PYTANIE": 0.15, "ETAP": 0.12, "ZMIANA": 0.06}

def build(split, total, seen=frozenset(), fresh=frozenset(), extra_stay=(), extra_questions=None):
    r = random.Random(f"{split}-{total}")
    tasks = task_pool(split) + question_pool(split, extra_questions)
    by_class = {}
    for t in tasks:
        by_class.setdefault(t[0], []).append(t)
    stages = stage_pool(split, extra_stay)
    stage_by = {"ETAP": [s for s in stages if s[0].startswith("ETAP:")], "ZMIANA": [s for s in stages if s[0].startswith("ZMIANA:")]}
    rows, messages = [], set()
    for klass, share in SHARE.items():
        want = round(total * share)
        got, tries = 0, 0
        while got < want and tries < want * 60:
            tries += 1
            if klass == "ZMIANA" and r.random() < 0.7:
                skill = r.choice(list(PIPES))
                step = r.choice(PIPES[skill][1])
                k, core, mats, nofiles = r.choice(tasks)
                if k != "PYTANIE" and LABELS[k][1] == skill:
                    continue
                request = core if k == "PYTANIE" else compose(core, r, split)
                opener = r.choice(OPEN_TR if split == "train" else OPEN_TE)
                text, variant = surface(f"{opener} {request}", r, split)
                variant = "etap" if variant == "zwykła" else f"etap {variant}"
                row = case(f"ZMIANA:{k}", text, variant, files_for(mats, nofiles, r, split), split, r, stage=f"{skill}|{step}")
            elif klass in stage_by:
                k, msg, files, stage = r.choice(stage_by[klass])
                text, variant = surface(msg, r, split)
                variant = "etap" if variant == "zwykła" else f"etap {variant}"
                row = case(k, text, variant, files, split, r, stage=stage)
            else:
                k, core, mats, nofiles = r.choice(by_class[klass])
                base = core if k == "PYTANIE" else compose(core, r, split)
                text, variant = surface(wrap(base, r, split), r, split)
                files = files_for(mats, nofiles, r, split)
                if not files and k != "PRZEPISY" and any(m for m in mats):
                    variant = f"{variant}, bez plików"
                row = case(k, text, variant, files, split, r)
            key = (row["message"], tuple(m["name"] for m in row["materials"]), row.get("stage", ""))
            # Nauka: najwyżej 3 kopie tej samej wiadomości; test: każda raz i nigdy z nauki.
            if row["message"] in seen or (split == "test" and key in messages):
                continue
            # Dokładka nauki: zdania nowe, poza kontynuacją etapu i pytaniami (ich pule zdań są małe: inne
            # pliki i etap). Wymóg nowych pytań dał 47% literówek (11% w 50 000) i spadek pytań w teście.
            if row["message"] in fresh and klass not in ("ETAP", "PYTANIE"):
                continue
            if split == "train" and key in messages and r.random() < 0.7:
                continue
            messages.add(key)
            rows.append(row)
            got += 1
    r.shuffle(rows)
    rows = rows[:total]
    while len(rows) < total:  # zaokrąglenia udziałów
        rows.append(rows[len(rows) % max(1, len(rows))])
    for n, row in enumerate(rows, 1):
        row["id"] = n
    return rows

def write_ts(train, test, test_v1):
    docs, keys = {}, {}
    def key(d):
        base = d["name"][:-4]
        h = zlib.crc32(d["text"].encode()) % 100000
        k = f"{base}#{h}"
        if k in docs and docs[k] != d["text"]:
            k = f"{base}#{h}x"
        docs[k] = d["text"]
        return k
    def compact(rows):
        return [[r["id"], r["message"], r["variant"], [key(d) for d in r["materials"]], r["label"]["class"], r.get("stage", "")] for r in rows]
    tr, te, te1 = compact(train), compact(test), compact(test_v1)
    labels = {**{k: list(v) for k, v in LABELS.items()},
              **{f"ETAP:{k}": [*v, STAY_WHY] for k, v in STAY_LABEL.items()},
              **{f"ZMIANA:{k}": list(v) for k, v in LABELS.items()}}
    src = HERE.parent.parent / "src"
    (src / "routing-corpus-data.ts").write_text(
        "// Wygenerowane przez tests/fixtures/build-routing-materials-50k.py; nie edytuj ręcznie.\n"
        "// Korpus routingu z plikami: [id, wiadomość, wariant, dokumenty, klasa, etap procesu].\n"
        f"export const ROUTING_DOCS: Record<string, string> = {json.dumps(docs, ensure_ascii=False, indent=0)};\n"
        f"export const ROUTING_LABELS: Record<string, [string, string | null, string | null, string]> = {json.dumps(labels, ensure_ascii=False, indent=0)};\n"
        f"export const ROUTING_TEST: Array<[number, string, string, string[], string, string]> = {json.dumps(te, ensure_ascii=False)};\n",
        encoding="utf-8")
    # Nauka osobno i spakowana (gzip, base64): rozpakowywana dopiero do treningu (Bielik, klasyfikator),
    # nie przy starcie serwera; dawny test v1 obok jako sprawdzian regresji (na nim strojono wzorce).
    import base64, gzip
    packed = base64.b64encode(gzip.compress(json.dumps({"train": tr, "testV1": te1}, ensure_ascii=False).encode(), 9, mtime=0)).decode()
    (src / "routing-corpus-train.ts").write_text(
        "// Wygenerowane przez tests/fixtures/build-routing-materials-50k.py; nie edytuj ręcznie.\n"
        "// gzip+base64 z {train, testV1}: [id, wiadomość, wariant, dokumenty, klasa, etap procesu].\n"
        f"export const ROUTING_TRAIN_PACKED = \"{packed}\";\n",
        encoding="utf-8")

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    import importlib.util
    spec = importlib.util.spec_from_file_location("v1", HERE / "build-routing-materials.py")
    v1 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(v1)
    old = v1.corpus_v1()
    for row in old["train"] + old["test"]:
        row["variant"] = row["variant"]
    # Nowa nauka nie zawiera zdań dawnego testu v1 (zostaje sprawdzianem regresji).
    train = old["train"] + build("train", 50000, frozenset(r["message"] for r in old["test"]))
    for n, row in enumerate(train, 1):
        row["id"] = n
    seen = frozenset(r["message"] for r in train + old["test"])
    test = build("test", 1000, seen)
    # Dokładka 30 000 (2026-12-11): po teście, więc 70 000 i test zostają jak były; bez zdań obu testów.
    tests = frozenset(r["message"] for r in test + old["test"])
    extra = build("train", 30000, tests, fresh=frozenset(r["message"] for r in train), extra_stay=STAY_QUESTIONS_TR, extra_questions=Q_EXTRA_TR)
    train = train + extra
    for n, row in enumerate(train, 1):
        row["id"] = n
    for name, rows in (("train", train), ("test", test)):
        with open(OUT / f"{name}.jsonl", "w", encoding="utf-8") as f:
            for row in rows:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
    write_ts(train, test, old["test"])
    from collections import Counter
    print("train", len(train), "unique", len({r["message"] for r in train}))
    print("test", len(test), "overlap", sum(1 for r in test if r["message"] in seen))
    print(Counter(r["label"]["class"].split(":")[0] for r in test))
    print(Counter(r["label"]["class"].split(":")[0] for r in train))
