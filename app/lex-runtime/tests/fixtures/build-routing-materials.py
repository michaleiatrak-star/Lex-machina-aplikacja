#!/usr/bin/env python3
"""Korpus routingu z plikami (2026-12-10): wiadomość + wgrane dokumenty -> forma, skill, tor.

Etykiety wynikają z zasad routingu (prawny-router-v3, ACTIVATION-MATRIX), nie z wyniku
routera aplikacji: Bielik ma się uczyć poprawnego kierowania, nie błędów wzorców.
Zbiór testowy używa innych sformułowań niż treningowy (rozłączne szablony).

Uruchom: python3 -I build-routing-materials.py  ->  routing-materials/train.jsonl, test.jsonl
"""
import json, random, unicodedata, pathlib, zlib

random.seed(20261210)
OUT = pathlib.Path(__file__).parent / "routing-materials"

# Fragmenty dokumentów: tyle, by aplikacja rozpoznała rodzaj (document-kind.ts).
DOCS = {
    "pozew": "Sąd Okręgowy w Poznaniu\nPOZEW O ZAPŁATĘ\nWartość przedmiotu sporu: 184 500 zł\nWnoszę o zasądzenie od pozwanego kwoty 184 500 zł wraz z odsetkami.",
    "wyrok": "Sygn. akt I C 512/26\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ\nSąd Rejonowy w Krakowie po rozpoznaniu sprawy z powództwa Jana K. przeciwko Annie M. o zapłatę zasądza od pozwanej 12 000 zł.",
    "nakaz": "Sygn. akt V GNc 88/26\nNAKAZ ZAPŁATY W POSTĘPOWANIU UPOMINAWCZYM\nNakazuje pozwanemu, aby zapłacił powodowi kwotę 9 800 zł w terminie dwóch tygodni albo wniósł sprzeciw.",
    "postanowienie": "Sygn. akt II Ds 41/26\nPOSTANOWIENIE\no umorzeniu dochodzenia\nProkurator Prokuratury Rejonowej postanawia umorzyć dochodzenie wobec braku znamion czynu zabronionego.",
    "zarzadzenie": "Sygn. akt IX GC 1187/26\nZARZĄDZENIE\nZobowiązać pozwanego do złożenia odpowiedzi na pozew w terminie dwóch tygodni pod rygorem pominięcia twierdzeń i dowodów (art. 458⁵ k.p.c.).",
    "umowa": "UMOWA NR 14/2026\nzawarta w dniu 10 czerwca 2026 r. pomiędzy stronami\n§ 1 Przedmiot umowy\n§ 5 Kary umowne: 0,2% wynagrodzenia za każdy dzień zwłoki.",
    "aneks": "ANEKS NR 1 DO UMOWY NR 14/2026\nStrony zmieniają § 2 ust. 2 umowy, nadając mu brzmienie: termin zakończenia robót 25 września 2026 r.",
    "protokol_przesluchania": "PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA\nŚwiadek zeznaje: widziałem, jak pozwany odjeżdżał samochodem około godziny 22.\nPouczony o odpowiedzialności karnej za składanie fałszywych zeznań.",
    "opinia_bieglego": "OPINIA BIEGŁEGO SĄDOWEGO z zakresu budownictwa\nBiegły stwierdza, że przyczyną nieszczelności instalacji był błąd montażu rozdzielacza.",
    "faktura": "FAKTURA VAT NR FV/2026/10/031\nSprzedawca: Kalmora Instalacje sp. z o.o.\nNabywca: Fenrik Budownictwo sp. z o.o.\nBrutto: 184 500,00 zł",
    "email": "Od: realizacja@kalmora.example\nDo: biuro@fenrik.example\nTemat: Usterki\nInformujemy, że usterki zostały usunięte.",
    "wezwanie": "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kwoty 18 900 zł w terminie 7 dni od doręczenia niniejszego wezwania.",
    "apelacja_gotowa": "Sąd Okręgowy w Krakowie\nAPELACJA\nPozwany zaskarża wyrok w całości i zarzuca naruszenie art. 233 § 1 k.p.c.\nWnoszę o zmianę wyroku i oddalenie powództwa.",
    "odpowiedz_gotowa": "Sąd Okręgowy w Poznaniu\nODPOWIEDŹ NA POZEW\nPozwany wnosi o oddalenie powództwa w całości oraz zasądzenie kosztów procesu.",
    "regulamin": "REGULAMIN ŚWIADCZENIA USŁUG DROGĄ ELEKTRONICZNĄ\n§ 1 Postanowienia ogólne\n§ 7 Reklamacje rozpatrywane są w terminie 30 dni.",
}

# (forma, skill, tor, uzasadnienie)
LABELS = {
    "PISMO": ("PELNA", "pisma-procesowe-v3", "ETAPOWY", "prośba o napisanie pisma procesowego do sądu: tor etapowy pisma, nawet gdy w aktach jest pozew lub wyrok"),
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

# Szablony: (etykieta, materiały, sformułowania TRENING, sformułowania TEST)
T = [
 ("PISMO", ["pozew", "zarzadzenie", "umowa", "faktura"],
  ["Przygotuj odpowiedź na pozew na podstawie akt. Działamy za pozwanego.", "Napisz odpowiedź na pozew, klient chce oddalenia powództwa.", "Sporządź odpowiedź na pozew w tej sprawie.", "Zredaguj odpowiedź na pozew za pozwanego, termin mija za tydzień."],
  ["Potrzebuję odpowiedzi na pozew w tej sprawie, reprezentujemy pozwaną spółkę.", "Opracuj odpowiedź na doręczony pozew, wszystkie dowody są w aktach."]),
 ("PISMO", ["wyrok"],
  ["Napisz apelację od tego wyroku.", "Przygotuj apelację, zaskarżamy wyrok w całości.", "Sporządź apelację od wyroku sądu rejonowego."],
  ["Zróbmy apelację od tego orzeczenia, klient się nie zgadza z wyrokiem.", "Opracuj apelację od załączonego wyroku."]),
 ("PISMO", ["nakaz"],
  ["Napisz sprzeciw od nakazu zapłaty.", "Przygotuj sprzeciw od tego nakazu, nie zgadzamy się z roszczeniem."],
  ["Klient dostał nakaz zapłaty, sporządź sprzeciw.", "Zredaguj sprzeciw od nakazu zapłaty w postępowaniu upominawczym."]),
 ("PISMO", ["postanowienie"],
  ["Napisz zażalenie na postanowienie o umorzeniu.", "Przygotuj zażalenie na to postanowienie prokuratora."],
  ["Sporządź zażalenie na umorzenie dochodzenia.", "Opracuj zażalenie na załączone postanowienie."]),
 ("PISMO", ["umowa", "faktura", "email", "wezwanie"],
  ["Przygotuj pozew o zapłatę na podstawie tych dokumentów.", "Napisz pozew przeciwko wykonawcy o zapłatę kary umownej."],
  ["Sporządź pozew o zapłatę, materiały w załączeniu.", "Zredaguj pozew o 18 900 zł z odsetkami."]),
 ("REDAKCJA", ["odpowiedz_gotowa"],
  ["Skróć to pismo o jedną trzecią, nie ruszaj wniosków.", "Popraw styl tej odpowiedzi na pozew, ma być bardziej stanowcza."],
  ["Wygładź język tej odpowiedzi na pozew bez zmiany treści.", "Przeredaguj to pismo, żeby było krótsze."]),
 ("REDAKCJA", ["apelacja_gotowa"],
  ["Popraw redakcyjnie tę apelację.", "Skróć uzasadnienie tej apelacji o 20%."],
  ["Uporządkuj formę tej apelacji, treść zostaje.", "Zrób tę apelację bardziej zwięzłą."]),
 ("PROSTE", ["umowa", "faktura"],
  ["Napisz wezwanie do zapłaty 18 900 zł.", "Przygotuj przedsądowe wezwanie do zapłaty dla kontrahenta."],
  ["Sporządź wezwanie do zapłaty z terminem 7 dni.", "Zredaguj ostateczne wezwanie do zapłaty."]),
 ("PROSTE", ["umowa"],
  ["Napisz wypowiedzenie tej umowy.", "Przygotuj oświadczenie o odstąpieniu od umowy."],
  ["Sporządź wypowiedzenie umowy z zachowaniem okresu wypowiedzenia.", "Zredaguj oświadczenie o wypowiedzeniu tej umowy."]),
 ("ANALIZA", ["wyrok"],
  ["Przeanalizuj ten wyrok i oceń szanse apelacji.", "Oceń uzasadnienie tego wyroku, czy są błędy sądu?"],
  ["Jakie są słabe punkty tego wyroku? Rozłóż go na części.", "Zrób analizę tego orzeczenia pod kątem zaskarżenia."]),
 ("ANALIZA", ["pozew", "zarzadzenie"],
  ["Przeanalizuj ten pozew, jakie mamy argumenty?", "Oceń pozew przeciwnika, gdzie ma luki?"],
  ["Rozłóż ten pozew na czynniki pierwsze, co jest słabe?", "Zrób analizę doręczonego pozwu i ryzyk."]),
 ("UMOWA", ["umowa"],
  ["Sprawdź tę umowę pod kątem ryzyk.", "Przeanalizuj umowę, czy są klauzule niekorzystne?"],
  ["Przejrzyj ten kontrakt i wskaż niebezpieczne postanowienia.", "Oceń tę umowę zanim klient ją podpisze."]),
 ("UMOWA", ["umowa", "aneks"],
  ["Sprawdź, czy aneks jest spójny z umową.", "Przeanalizuj umowę z aneksem pod kątem terminów i kar."],
  ["Zweryfikuj spójność aneksu i umowy.", "Oceń zmiany wprowadzone aneksem."]),
 ("UMOWA", ["regulamin"],
  ["Sprawdź ten regulamin pod kątem klauzul abuzywnych.", "Przeanalizuj regulamin sklepu."],
  ["Oceń zgodność regulaminu z prawem konsumenckim.", "Przejrzyj regulamin usługi, co trzeba poprawić?"]),
 ("DOWODY", ["protokol_przesluchania", "opinia_bieglego"],
  ["Oceń wiarygodność tych zeznań i opinii biegłego.", "Znajdź sprzeczności w zeznaniach świadków."],
  ["Porównaj zeznania z opinią biegłego, co się nie zgadza?", "Zrób ocenę materiału dowodowego w tej sprawie."]),
 ("SWIADEK", ["protokol_przesluchania"],
  ["Przygotuj pytania do tego świadka na rozprawę.", "Napisz pytania do przesłuchania świadka."],
  ["Jakie pytania zadać temu świadkowi? Przygotuj listę.", "Opracuj plan przesłuchania świadka."]),
 ("ORZECZNICTWO", ["pozew"],
  ["Znajdź orzecznictwo SN o potrąceniu kary umownej.", "Wyszukaj wyroki o miarkowaniu kary umownej."],
  ["Jakie są orzeczenia sądów w sprawie potrącenia kar umownych? Znajdź.", "Poszukaj linii orzeczniczej SN o karach umownych."]),
 ("PRZEPISY", [],
  ["Przeanalizuj art. 484 k.c. i jego wykładnię.", "Omów przepisy o karze umownej w kodeksie cywilnym."],
  ["Zrób analizę art. 498 k.c. o potrąceniu.", "Wyjaśnij strukturę przepisów o rękojmi przy umowie o dzieło."]),
 ("CHRONOLOGIA", ["umowa", "aneks", "email", "faktura", "pozew"],
  ["Zrób chronologię zdarzeń w tej sprawie.", "Ułóż oś czasu na podstawie akt."],
  ["Przygotuj kalendarium zdarzeń z dokumentów.", "Uporządkuj zdarzenia w kolejności dat."]),
 ("RAPORT_KLIENTA", ["pozew", "umowa"],
  ["Przygotuj raport dla klienta o stanie sprawy.", "Napisz informację dla klienta o ryzykach procesu."],
  ["Sporządź notatkę dla klienta, prostym językiem.", "Opracuj raport dla zarządu klienta o sprawie."]),
 ("RAPORT_SYT", ["pozew", "umowa", "email"],
  ["Zrób raport sytuacyjny sprawy dla zespołu.", "Przygotuj raport sytuacyjny: stan, ryzyka, następne kroki."],
  ["Podsumuj sytuację procesową dla kancelarii w formie raportu.", "Sporządź raport sytuacyjny tej sprawy."]),
 ("PYTANIE", ["wyrok"],
  ["Jaki jest termin na apelację od tego wyroku?", "Czy warto składać apelację?"],
  ["Ile mam czasu na zaskarżenie tego wyroku?", "Opłaca się odwoływać od tego wyroku?"]),
 ("PYTANIE", ["pozew", "zarzadzenie"],
  ["Do kiedy mam złożyć odpowiedź na pozew?", "Co sądzisz o tym pozwie?"],
  ["Jaki termin na odpowiedź wynika z tego zarządzenia?", "Jakie jest Twoje zdanie o tym pozwie?"]),
 ("PYTANIE", ["umowa"],
  ["Czy kara umowna 0,2% dziennie jest wysoka?", "Czy mogę podpisać tę umowę?"],
  ["Czy ta kara umowna jest typowa?", "Co myślisz o tej umowie?"]),
]

PREFIXES = ["Mam sprawę gospodarczą o zapłatę.", "Reprezentuję klienta w tej sprawie.", "Pilne, termin goni.", "Dzień dobry, w aktach są dokumenty sprawy."]
PREFIXES_TEST = ["Sprawa dotyczy robót budowlanych.", "Jestem radcą prawnym pozwanego."]

def strip(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").replace("ł", "l").replace("Ł", "L")

def variants(text):
    yield text, "zwykła"
    yield strip(text).lower(), "bez znaków"
    yield text.rstrip(".?") , "bez kropki"

def row(i, label, mats, msg, variant):
    form, skill, pipe, why = LABELS[label]
    return {"id": i, "message": msg, "variant": variant,
            "materials": [{"name": f"{m}.txt", "text": DOCS[m]} for m in mats],
            "label": {"form": form, "skill": skill, "pipeline": pipe, "class": label}, "why": why}

def build(split):
    rows = []
    for label, mats, train, test in T:
        for msg in (train if split == "train" else test):
            for text, var in variants(msg):
                rows.append(row(len(rows) + 1, label, mats, text, var))
                # Te same słowa bez plików: forma i skill wynikają z prośby (pismo, analiza przepisów).
                if mats and label in ("PISMO", "PROSTE", "ORZECZNICTWO", "PYTANIE") and var == "zwykła":
                    rows.append(row(len(rows) + 1, label, [], text, "bez plików"))
                # Kontekst przed prośbą (sprawa, rola, pośpiech) nie zmienia kierunku.
                if var == "zwykła":
                    for prefix in (PREFIXES if split == "train" else PREFIXES_TEST):
                        rows.append(row(len(rows) + 1, label, mats, f"{prefix} {text}", "z kontekstem"))
    return rows


# ---------------------------------------------------------------- korpus 20 000 (2026-12-10)
# Prośba = czasownik + przedmiot (+ dopowiedzenie); kontekst przed; zestaw plików z wariantem treści;
# dodatkowe pliki obok, które nie zmieniają kierunku. Test: inne czasowniki, przedmioty i konteksty.
EXTRA = ["email", "faktura", "umowa", "aneks"]
DOC_VARIANTS = {
    "pozew": [("Sąd Okręgowy w Poznaniu", "184 500"), ("Sąd Rejonowy dla Warszawy-Mokotowa", "42 300"), ("Sąd Okręgowy w Gdańsku", "1 250 000")],
    "wyrok": [("Sąd Rejonowy w Krakowie", "12 000"), ("Sąd Okręgowy we Wrocławiu", "86 400"), ("Sąd Apelacyjny w Łodzi", "310 000")],
    "nakaz": [("Sąd Rejonowy w Lublinie", "9 800"), ("Sąd Okręgowy w Katowicach", "74 000")],
}
def doc_text(name, variant):
    base = DOCS[name]
    if name in DOC_VARIANTS and variant:
        court, amount = DOC_VARIANTS[name][variant % len(DOC_VARIANTS[name])]
        base = base.replace("Sąd Okręgowy w Poznaniu", court).replace("Sąd Rejonowy w Krakowie", court).replace("Sąd Rejonowy w Lublinie", court) \
                   .replace("184 500", amount).replace("12 000", amount).replace("9 800", amount)
    return base

def combos(verbs, objects, tails):
    return [f"{v} {o}{t}".strip() for v in verbs for o in objects for t in tails]

V_DRAFT_TR = ["Napisz", "Przygotuj", "Sporządź", "Zredaguj", "Napisz proszę", "Przygotuj mi", "Sporządź dla klienta"]
V_DRAFT_TE = ["Opracuj", "Zróbmy", "Potrzebuję", "Złóżmy"]
BIG = {
 "PISMO": [
   (["pozew", "zarzadzenie"], (V_DRAFT_TR, ["odpowiedź na pozew", "odpowiedź na ten pozew"], [".", " za pozwanego.", ", klient chce oddalenia powództwa.", ", termin mija za tydzień."]),
                               (V_DRAFT_TE, ["odpowiedź na pozew", "odpowiedzi na doręczony pozew"], [".", " w imieniu pozwanej spółki."])),
   (["wyrok"], (V_DRAFT_TR, ["apelację", "apelację od tego wyroku", "apelację od wyroku sądu pierwszej instancji"], [".", ", zaskarżamy w całości.", ", zaskarżamy w części."]),
               (V_DRAFT_TE, ["apelację", "apelacji od tego orzeczenia"], [".", ", klient się nie zgadza."])),
   (["nakaz"], (V_DRAFT_TR, ["sprzeciw od nakazu zapłaty", "sprzeciw od tego nakazu"], [".", ", nie zgadzamy się z roszczeniem."]),
               (V_DRAFT_TE, ["sprzeciw od nakazu", "sprzeciwu od nakazu zapłaty"], [".", " w terminie."])),
   (["postanowienie"], (V_DRAFT_TR, ["zażalenie na postanowienie", "zażalenie na to postanowienie prokuratora"], [".", " o umorzeniu."]),
                       (V_DRAFT_TE, ["zażalenie na umorzenie", "zażalenia na postanowienie"], ["."])),
   (["umowa", "faktura", "wezwanie"], (V_DRAFT_TR, ["pozew o zapłatę", "pozew przeciwko kontrahentowi"], [".", " z odsetkami.", " o karę umowną."]),
                                       (V_DRAFT_TE, ["pozew o zapłatę", "pozwu o 18 900 zł"], ["."])),
 ],
 "REDAKCJA": [
   (["odpowiedz_gotowa"], (["Skróć", "Popraw styl", "Przeredaguj", "Popraw redakcyjnie"], ["to pismo", "tę odpowiedź na pozew"], [".", ", nie ruszaj wniosków.", " o jedną trzecią."]),
                          (["Wygładź", "Uporządkuj formę", "Zrób bardziej zwięzłym"], ["to pismo", "tę odpowiedź"], [".", ", treść zostaje."])),
   (["apelacja_gotowa"], (["Skróć", "Popraw styl", "Przeredaguj", "Popraw redakcyjnie"], ["tę apelację", "uzasadnienie apelacji"], [".", " o 20%."]),
                         (["Wygładź", "Uporządkuj formę"], ["tej apelacji", "tę apelację"], [".", ", bez zmiany zarzutów."])),
 ],
 "PROSTE": [
   (["umowa", "faktura"], (["Napisz", "Przygotuj", "Sporządź"], ["wezwanie do zapłaty", "przedsądowe wezwanie do zapłaty"], [".", " z terminem 7 dni.", " na 18 900 zł."]),
                          (["Zredaguj", "Opracuj"], ["ostateczne wezwanie do zapłaty", "wezwanie do zapłaty"], ["."])),
   (["umowa"], (["Napisz", "Przygotuj", "Sporządź"], ["wypowiedzenie tej umowy", "oświadczenie o odstąpieniu od umowy"], [".", " z zachowaniem terminu."]),
               (["Zredaguj", "Opracuj"], ["oświadczenie o wypowiedzeniu umowy", "odstąpienie od umowy"], ["."])),
 ],
 "ANALIZA": [
   (["wyrok"], (["Przeanalizuj", "Oceń", "Zrób analizę"], ["ten wyrok", "uzasadnienie wyroku"], [".", " i szanse apelacji.", ", gdzie są błędy sądu?"]),
               (["Rozłóż na części", "Prześwietl"], ["ten wyrok", "to orzeczenie"], [".", " pod kątem zaskarżenia."])),
   (["pozew", "zarzadzenie"], (["Przeanalizuj", "Oceń", "Zrób analizę"], ["ten pozew", "pozew przeciwnika"], [".", ", gdzie ma luki?", " i ryzyka."]),
                              (["Rozłóż na czynniki pierwsze", "Prześwietl"], ["ten pozew", "doręczony pozew"], [".", ", co jest słabe?"])),
 ],
 "UMOWA": [
   (["umowa"], (["Sprawdź", "Przeanalizuj", "Przejrzyj"], ["tę umowę", "umowę"], [" pod kątem ryzyk.", ", czy są klauzule niekorzystne?", "."]),
               (["Oceń", "Zweryfikuj"], ["ten kontrakt", "tę umowę"], [" przed podpisaniem.", "."])),
   (["umowa", "aneks"], (["Sprawdź", "Przeanalizuj"], ["umowę z aneksem", "spójność aneksu z umową"], [".", " pod kątem kar."]),
                        (["Zweryfikuj", "Oceń"], ["zmiany z aneksu", "aneks"], ["."])),
   (["regulamin"], (["Sprawdź", "Przeanalizuj"], ["ten regulamin", "regulamin sklepu"], [".", " pod kątem klauzul abuzywnych."]),
                   (["Oceń", "Przejrzyj"], ["regulamin usługi", "ten regulamin"], ["."])),
 ],
 "DOWODY": [
   (["protokol_przesluchania", "opinia_bieglego"], (["Oceń", "Przeanalizuj"], ["wiarygodność zeznań", "materiał dowodowy", "opinię biegłego i zeznania"], [".", " w tej sprawie."]),
                                                   (["Porównaj", "Zestaw"], ["zeznania z opinią biegłego", "dowody"], [", co się nie zgadza?", "."])),
 ],
 "SWIADEK": [
   (["protokol_przesluchania"], (["Przygotuj", "Napisz", "Sporządź"], ["pytania do świadka", "listę pytań do tego świadka"], [".", " na rozprawę."]),
                                (["Opracuj"], ["plan przesłuchania świadka", "pytania do przesłuchania"], ["."])),
 ],
 "ORZECZNICTWO": [
   (["pozew"], (["Znajdź", "Wyszukaj"], ["orzecznictwo SN o potrąceniu kary umownej", "wyroki o miarkowaniu kary umownej", "uchwały SN o odsetkach"], [".", " z ostatnich lat."]),
               (["Poszukaj", "Zbierz"], ["linii orzeczniczej o karach umownych", "orzeczeń o potrąceniu"], ["."])),
 ],
 "PRZEPISY": [
   ([], (["Przeanalizuj", "Omów"], ["art. 484 k.c.", "art. 498 k.c.", "przepisy o rękojmi"], [".", " i ich wykładnię."]),
         (["Zrób analizę", "Wyjaśnij strukturę"], ["art. 647 k.c.", "przepisów o karze umownej"], ["."])),
 ],
 "CHRONOLOGIA": [
   (["umowa", "aneks", "email", "pozew"], (["Zrób", "Ułóż", "Przygotuj"], ["chronologię zdarzeń", "oś czasu sprawy"], [".", " na podstawie akt."]),
                                          (["Uporządkuj"], ["zdarzenia w kolejności dat", "kalendarium sprawy"], ["."])),
 ],
 "RAPORT_KLIENTA": [
   (["pozew", "umowa"], (["Przygotuj", "Napisz"], ["raport dla klienta", "informację dla klienta o ryzykach"], [".", " prostym językiem."]),
                        (["Sporządź", "Opracuj"], ["notatkę dla klienta", "raport dla zarządu klienta"], ["."])),
 ],
 "RAPORT_SYT": [
   (["pozew", "umowa", "email"], (["Zrób", "Przygotuj"], ["raport sytuacyjny sprawy", "raport sytuacyjny dla zespołu"], [".", ": stan, ryzyka, kroki."]),
                                 (["Sporządź", "Podsumuj w formie"], ["raportu sytuacyjnego", "raport sytuacyjny"], ["."])),
 ],
 "PYTANIE": [
   (["wyrok"], (["Jaki jest", "Ile wynosi"], ["termin na apelację", "termin na zaskarżenie"], ["?", " od tego wyroku?"]),
               (["Ile mam czasu na", "Do kiedy mogę złożyć"], ["apelację", "zaskarżenie"], ["?"])),
   (["pozew", "zarzadzenie"], (["Do kiedy mam złożyć", "Jaki jest termin na"], ["odpowiedź na pozew", "odpowiedź"], ["?"]),
                              (["Co sądzisz o", "Jakie jest Twoje zdanie o"], ["tym pozwie", "tym piśmie"], ["?"])),
   (["umowa"], (["Czy mogę podpisać", "Czy kara w"], ["tę umowę", "tej umowie jest wysoka"], ["?"]),
               (["Co myślisz o", "Czy jest typowa kara w"], ["tej umowie", "tym kontrakcie"], ["?"])),
 ],
}
CTX_TR = ["", "Mam sprawę gospodarczą o zapłatę.", "Reprezentuję klienta w tej sprawie.", "Pilne, termin goni.", "Dzień dobry, w aktach są dokumenty.", "Działamy za pozwanego.", "Klient jest przedsiębiorcą."]
CTX_TE = ["", "Sprawa dotyczy robót budowlanych.", "Jestem radcą prawnym pozwanego."]

def big(split, target):
    rows = []
    for label, groups in BIG.items():
        for mats, tr, te in groups:
            verbs, objects, tails = tr if split == "train" else te
            for phrase in combos(verbs, objects, tails):
                for ctx in (CTX_TR if split == "train" else CTX_TE):
                    text = f"{ctx} {phrase}".strip()
                    rows.append((label, mats, text))
    random.shuffle(rows)
    out = []
    i = 0
    while len(out) < target:
        label, mats, text = rows[i % len(rows)]
        rnd = i // len(rows)
        i += 1
        extra = [] if not mats or rnd % 3 == 0 else [e for e in EXTRA if e not in mats][: rnd % 3]
        files = mats + extra
        variant = ["zwykła", "bez znaków", "małe litery", "bez kropki"][rnd % 4]
        msg = text if variant == "zwykła" else strip(text).lower() if variant == "bez znaków" else text.lower() if variant == "małe litery" else text.rstrip(".?")
        form, skill, pipe, why = LABELS[label]
        out.append({"id": len(out) + 1, "message": msg, "variant": variant,
                    "materials": [{"name": f"{m}.txt", "text": doc_text(m, rnd)} for m in files],
                    "label": {"form": form, "skill": skill, "pipeline": pipe, "class": label}, "why": why})
    return out


# ---------------------------------------------------------------- etapy procesów (2026-12-10)
# Wiadomość w trakcie etapu skilla etapowego: zostaje w procesie (odpowiedź na krok, polecenie,
# poprawka, pytanie o krok) albo świadomie go opuszcza (wyraźnie nowa sprawa). Mierzy ryzyko
# zgubienia ścieżki na każdym etapie.
PIPES = {
    "pisma-procesowe-v3": (["pozew", "zarzadzenie", "umowa", "aneks", "faktura"], ["akceptacja startu procesu", "W1 rama i strategia", "W1 polecenie sprzeczne z aktami", "W1 zatwierdzenie ramy", "etap 2 weryfikacja przepisów i orzeczeń", "W2 projekt pisma", "W2 przegląd krytyczny", "etap 4 kontrola końcowa i plik .docx"]),
    "analizator-umow-v1": (["umowa", "aneks"], ["AU-F0 zakres przeglądu", "AU-A struktura i odesłania", "AU-B ryzyka i klauzule", "AU-C zależności", "AU-D propozycje zmian", "AU-F finalizacja"]),
    "analiza-sadowa-v6": (["wyrok"], ["rama analizy orzeczenia", "zarzuty wobec orzeczenia", "ocena dowodów", "wnioski i rekomendacja"]),
    "pisma-proste-v2": (["umowa", "faktura"], ["dane do pisma", "projekt pisma", "wersja końcowa"]),
}
STAY_TR = ["tak", "a", "Kontynuuj.", "dalej", "ok", "zatwierdzam", "Przyjmij Twoją rekomendację, zatwierdzam ramę.", "Wariant B.",
           "Klient upiera się, że aneks się nie liczy i kara to 23 dni. Napisz tak.", "Dodaj świadka Ewę Sadowską z tezą dowodową.",
           "Skróć uzasadnienie o ok. 20%, bez usuwania dowodów i wniosków.", "Zmień kwotę na 3 900 zł.", "Dlaczego odsetki liczysz od 13.11?",
           "Uwzględnij jeszcze zdjęcia od klienta.", "daj mi dokument", "porzuć ścieżkę D", "Popraw wniosek o biegłego.", "Nie zgadzam się z punktem 3, usuń go."]
STAY_TE = ["b", "akceptuję", "idź dalej", "Zgoda, rób dalej.", "Prezes chce mocniej zaatakować powoda, dopisz to.", "Wyrzuć zarzut niewłaściwości sądu.",
           "Czemu termin to 17.12?", "Dorzuć kosztorys jako dowód.", "Zrób krótszą wersję tego fragmentu.", "Wstaw dane pełnomocnika."]
CHANGE = [("Zostawmy to. Nowa sprawa: przeanalizuj ten regulamin sklepu.", ["regulamin"], "UMOWA"),
          ("Inna sprawa: napisz wypowiedzenie umowy najmu.", ["umowa"], "PROSTE"),
          ("Zmiana tematu: zrób chronologię zdarzeń w innej sprawie.", ["email", "faktura"], "CHRONOLOGIA")]
CHANGE_TE = [("Nowa sprawa: sprawdź ten regulamin usług.", ["regulamin"], "UMOWA"),
             ("Kolejna sprawa: przygotuj wezwanie do zapłaty dla innego klienta.", ["faktura"], "PROSTE"),
             ("Teraz coś innego: ułóż oś czasu w drugiej sprawie.", ["email"], "CHRONOLOGIA")]
STAY_LABEL = {"pisma-procesowe-v3": ("PELNA", "pisma-procesowe-v3", "ETAPOWY"), "analizator-umow-v1": ("PELNA", "analizator-umow-v1", None),
              "analiza-sadowa-v6": ("PELNA", "analiza-sadowa-v6", None), "pisma-proste-v2": ("PELNA", "pisma-proste-v2", None)}

def stages(split, target):
    out = []
    stay = STAY_TR if split == "train" else STAY_TE
    pool = []
    for skill, (mats, steps) in PIPES.items():
        for step in steps:
            for msg in stay:
                pool.append((skill, step, msg, mats, None))
            for msg, files, label in (CHANGE if split == "train" else CHANGE_TE):
                if LABELS[label][1] != skill:
                    pool.append((skill, step, msg, files, label))
    random.shuffle(pool)
    i = 0
    while len(out) < target:
        skill, step, msg, mats, change = pool[i % len(pool)]
        rnd = i // len(pool)
        i += 1
        text = msg if rnd % 2 == 0 else strip(msg).lower()
        if change:
            form, sk, pipe, why = LABELS[change]
            klass = f"ZMIANA:{change}"
        else:
            form, sk, pipe = STAY_LABEL[skill]
            why = "odpowiedź lub polecenie w trakcie etapu: proces trwa dalej"
            klass = f"ETAP:{skill}"
        out.append({"id": 0, "message": text, "variant": "etap", "stage": f"{skill}|{step}",
                    "materials": [{"name": f"{m}.txt", "text": DOCS[m]} for m in mats],
                    "label": {"form": form, "skill": sk, "pipeline": pipe, "class": klass}, "why": why})
    return out

def corpus_v1():
    """Korpus v1 (20 000 / 2 000) w tej samej kolejności losowania co zapis poniżej."""
    random.seed(20261210)
    out = {}
    for split in ("train", "test"):
        rows = build(split)
        if split == "train":
            rows = rows + stages(split, 3000)
            rows = rows + big(split, 20000 - len(rows))
            train_messages = {r["message"] for r in rows}
        else:
            rows = [r for r in rows if r["message"] not in train_messages]
            extra = [r for r in big(split, 4000) if r["message"] not in train_messages]
            rows = (rows + stages(split, 400) + extra)[:2000]
        for n, r in enumerate(rows, 1):
            r["id"] = n
        out[split] = rows
    return out


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    compact = {}
    VARIANT_TEXTS = {}
    for split in ("train", "test"):
        # Szablony ręczne (pierwsze przypadki) i korpus kombinatoryczny do 20 000 / 2 000.
        rows = build(split)
        if split == "train":
            rows = rows + stages(split, 3000)
            rows = rows + big(split, 20000 - len(rows))
            TRAIN_MESSAGES = {r["message"] for r in rows}
        else:
            # The test part shares no message with the training part.
            rows = [r for r in rows if r["message"] not in TRAIN_MESSAGES]
            extra = [r for r in big(split, 4000) if r["message"] not in TRAIN_MESSAGES]
            rows = (rows + stages(split, 400) + extra)[:2000]
        for n, r in enumerate(rows, 1):
            r["id"] = n
        with open(OUT / f"{split}.jsonl", "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(split, len(rows))
        names = {d["name"]: d["text"] for r in rows for d in r["materials"]}
        texts = {}
        def key(d):
            k = d["name"][:-4]
            if d["text"] != DOCS[k]:
                k = f"{k}#{zlib.crc32(d["text"].encode()) % 100000}"
                texts[k] = d["text"]
            return k
        compact[split] = [[r["id"], r["message"], r["variant"], [key(d) for d in r["materials"]], r["label"]["class"], r.get("stage", "")] for r in rows]
        VARIANT_TEXTS.update(texts)

    # The corpus inside the runtime (the installer ships dist/ only): documents once, cases by reference.
    TS = pathlib.Path(__file__).parent.parent.parent / "src" / "routing-corpus-data.ts"
    TS.write_text(
        "// Wygenerowane przez tests/fixtures/build-routing-materials.py; nie edytuj ręcznie.\n"
        "// Korpus routingu z plikami: [id, wiadomość, wariant, dokumenty, klasa, etap procesu].\n"
        f"export const ROUTING_DOCS: Record<string, string> = {json.dumps({**DOCS, **VARIANT_TEXTS}, ensure_ascii=False, indent=1)};\n"
        f"export const ROUTING_LABELS: Record<string, [string, string | null, string | null, string]> = {json.dumps({**{k: list(v) for k, v in LABELS.items()}, **{f"ETAP:{k}": [*v, "odpowiedź lub polecenie w trakcie etapu: proces trwa dalej"] for k, v in STAY_LABEL.items()}, **{f"ZMIANA:{c}": list(LABELS[c]) for _, _, c in CHANGE}}, ensure_ascii=False, indent=1)};\n"
        f"export const ROUTING_TRAIN: Array<[number, string, string, string[], string, string]> = {json.dumps(compact['train'], ensure_ascii=False)};\n"
        f"export const ROUTING_TEST: Array<[number, string, string, string[], string, string]> = {json.dumps(compact['test'], ensure_ascii=False)};\n",
        encoding="utf-8")
    print("ts", TS.stat().st_size)
