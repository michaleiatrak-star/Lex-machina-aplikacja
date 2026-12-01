# Lex Machina - dokumentacja aplikacji

Stan: 2026-09-29 · wersja desktop 0.1.10 (hotfix 9) · dokumentacja techniczna: [`DOKUMENTACJA-TECHNICZNA.md`](DOKUMENTACJA-TECHNICZNA.md) · zmiany: [`ZMIANY-0.1.10.md`](ZMIANY-0.1.10.md)

**Najważniejsze:** dane spraw nie opuszczają komputera w postaci jawnej, chyba że użytkownik świadomie wyśle tekst jawny. Do modeli zewnętrznych trafiają symbole zastępcze (`[PII:PERSON:0001|GEN]`), a klucz do nich jest zaszyfrowany lokalnie. Przepisy są cytowane wyłącznie po weryfikacji (ELI), nigdy z pamięci modelu.

---

## 1. Architektura

| Warstwa | Katalog | Rola |
|---|---|---|
| Desktop (Tauri, Rust) | `app/lex-desktop` | okno aplikacji, uruchamia runtime, granica zaufania (CORS, nagłówki) |
| Runtime (TypeScript, Node 24) | `app/lex-runtime` | API HTTP na 127.0.0.1, sprawy, szyfrowanie, anonimizacja, modele, narzędzia prawne |
| Interfejs (React) | `app/lex-web` | czat, zakładka Sprawa, Kancelaria, Ustawienia |
| Workery Python | `app/privacy`, `app/ocr`, `app/storage` | Morfeusz2/SGJP, Stanza NER, OCR (Paddle), odczyt i zapis Office |
| Korpus skilli prawnych | `Wersja rozwojowa rozpakowana/` | prawny-router-v3, prawo-polskie-v2, DR-01...DR-16, skille wykonawcze |
| Instalator | `app/installer`, `.github/workflows/lex-installer.yml` | instalator online (NSIS), pobiera Node, Python i pakiety |

Runtime jest źródłem prawdy; `app/lex-runtime/dist` jest zbudowany i trzymany w repozytorium (instalator kopiuje `dist`).

---

## 2. Instalacja i aktualizacja

- **Pierwsza instalacja online.** Na Windows instalator przygotowuje podstawowe składniki w profilu użytkownika. Na macOS po instalacji pakietu otwórz Lex Machina. Aplikacja sama przygotuje składniki potrzebne do rozpoczęcia pracy. W wariancie online biblioteka aktów prawnych synchronizuje się po otwarciu programu.
- **Odczyt skanów i rozpoznawanie danych osobowych.** Administrator może pobrać narzędzia do dokumentów z aplikacji. Po ich przygotowaniu zapisz pracę i uruchom aplikację ponownie. Instalacja offline korzysta ze składników dołączonych do pakietu.
- Pierwsze logowanie: `admin` / hasło początkowe - aplikacja wymusza zmianę na min. 10 znaków.
- Skille z kont (Claude/Codex/Grok) w nowszej wersji niż wbudowane są używane automatycznie (scalony prywatny korpus, walidowany przy starcie).
- **Skille z repozytorium Lex Machina** (Ustawienia → Konserwacja → Skille, administrator): kanał `Wersja stabilna` albo `Wersja rozwojowa` i przycisk `Odśwież skille`. Każdy plik jest sprawdzany sumą z repozytorium, skille przechodzą walidację, poprzednia wersja zostaje do wycofania; nowe skille działają po ponownym uruchomieniu programu.
- **Aktualizacja aplikacji.** Wybierz „Przygotuj aktualizację”. Możesz dalej pracować podczas pobierania. Gdy plik zostanie sprawdzony, zapisz pracę i wybierz „Uruchom ponownie i zaktualizuj”. Program pobiera pakiet dla bieżącego systemu i wznawia przerwany transfer, jeśli serwer to obsługuje. Na Macu zarządzanym przez administratora może być potrzebna ręczna instalacja z odpowiednimi uprawnieniami.

---

## 3. Start, kalendarz, sprawy i pliki

- **Start** (ekran po zalogowaniu): zalogowany użytkownik, model domyślny, najbliższe zdarzenia wszystkich aktywnych spraw (`GET /api/schedule/upcoming`), sprawy od ostatnio zmienionej, skrót do modułu Kancelaria.
- **Model domyślny** = ostatnio używany (wysłanie wiadomości lub wybór modelu), zapamiętany per użytkownik w pamięci lokalnej aplikacji. Jeśli był to model lokalny, uruchamia się sam po zalogowaniu (raz na sesję).
- **Kalendarz**: miesiąc ze zdarzeniami wszystkich spraw; nowe zdarzenie wymaga wskazania sprawy (OWNER/EDITOR) i trafia do jej terminarza.
- **Kontakty w sprawie** (zakładka Sprawa): osoby i organizacje z rolą, telefonem, e-mailem, adresem. Przechowywane w zaszyfrowanym pliku terminarza sprawy (ten sam klucz i rotacja); audyt bez danych osobowych. API: `GET/POST /api/cases/:id/contacts`, `DELETE /api/cases/:id/contacts/:contactId`.

- Każda sprawa ma własny zaszyfrowany magazyn i klucz; foldery są logiczną strukturą (folder główny nosi nazwę sprawy).
- Obsługiwane: PDF, obrazy, DOCX, ODT, XLSX/XLSM, CSV/TSV, TXT/MD, ZIP (rozpakowanie członków).
- **Przetwarzanie** (wybór przy każdym pliku, nic nie startuje samo): `OCR + anonimizacja`, `OCR + anonimizacja z AI`, `Tylko OCR` (tekst jawny, bez klucza), `Tylko OCR z korektą AI`. OCR uruchamia się tylko dla stron bez warstwy tekstowej lub z grafiką; tekst cyfrowy idzie od razu dalej. Tryby „z AI” wymagają działającego modelu lokalnego (`Uruchom model lokalny` nad listą).
- Pasek postępu: odczyt → OCR (strony) → wykrywanie → [lokalne AI] → anonimizacja → zapis klucza.
- **Dodane pliki czekają na decyzję** (czat i `Dodaj pliki`): przy każdym pliku sposób przetwarzania (te same 4 tryby) i `Przetwórz`, albo `Zapisz bez przetwarzania` / `Usuń`; zbiorczo `Przetwórz wszystkie (wybrane sposoby)`. Tryby z anonimizacją przechodzą przegląd prywatności; `Tylko OCR` zapisuje plik w sprawie i dołącza go do wiadomości.
- **Edytor**: DOCX/ODT (akapity, nagłówki, listy, tabele) i arkusze - zapis jako nowy plik.
- **Wersja zanonimizowana**: podgląd z zaznaczonymi słowami, wersja dla modelu (znaczniki `Strona n z N`), klucz. Zaznaczenie tekstu dodaje go do anonimizacji; w kluczu można poprawić formy przypadków lub usunąć symbol - wersja i klucz zmieniają się razem.
- **Dokumenty modelu**: pliki wygenerowane przez model trafiają do sprawy; deanonimizacja automatyczna z opcją podglądu; plik z symbolami wgrany z zewnątrz można zdeanonimizować przyciskiem.

---

## 4. Anonimizacja

**Rozpoznawacze** (suma wyników, jeden błąd nie wyłącza pozostałych):
1. Słownik SGJP (Morfeusz2): wszystkie imiona i nazwiska we wszystkich formach, adresy ze struktury (ul., al., kod pocztowy).
2. Stanza NER (model polski, offline).
3. Detektory identyfikatorów: PESEL, NIP, REGON, IBAN, KRS, dowód, paszport, telefon, e-mail, księga wieczysta, rejestracja, karta.
4. Opcjonalnie lokalny model (poniżej).

**Reguły instytucji i ról** (`app/privacy/generic_words.json`, generowany przez `generate_generic_words.py`):
- Rzeczownik instytucji na początku trafienia (Bank, Rada, Skarb, Kasa, Izba, Związek, Sąd...) - to nie osoba: `Pozwany Bank`, `Bank Pekao S.A.`, `Rada Gminy` zostają jawne. Wyjątek: słowo wskazujące osobę przed nim (`pani Rada`).
- Rola strony (najemca, wynajmujący, wierzyciel, dłużnik, powód/powódka, pożyczkobiorca...) sama nie jest anonimizowana, ale wskazuje, że następne słowo to osoba: `Najemca Kowalski` → `Najemca [PII:PERSON:0001]`.

**Z AI** (tryby `... z AI` przy pliku, model lokalny np. Bielik; gdy model nie działa, nad listą jest `Uruchom model lokalny` z postępem):
- model dodatkowo wyszukuje dane osobowe;
- wątpliwe trafienia (jedno słowo, słowo pospolite, rzeczownik instytucji) ocenia na podstawie **całego zdania** z zaznaczonym słowem;
- trafienie znika tylko przy jednoznacznym „nie osoba”; brak odpowiedzi = pozostaje zanonimizowane;
- bez działającego modelu przetwarzanie kończy się komunikatem (`LOCAL_PRIVACY_MODEL_NOT_READY`), nie cichym pominięciem.
- **korekta OCR** (skany, zdjęcia). Najpierw bez modelu: ligatury (ﬁ → fi), znaki niewidoczne i miękkie łączniki, nietypowe spacje, litery cyrylicy lub greki w polskich słowach. Potem model czyta **całe fragmenty** (kilka linii, pełne zdania) z liniami o niskiej pewności, słowami spoza słownika SGJP lub przypadkowymi symbolami i zwraca listę poprawek, nie przepisany tekst. Poprawka obejmuje 1-3 słowa jednej linii albo wyraz przeniesiony (`zapła- / ty` → `zapłaty`) i przechodzi, gdy:
  - każde słowo wyniku jest w słowniku;
  - zmiana jest drobna: ogonki, sklejenie lub rozcięcie słów, 1-2 znaki (1 w wyrazie z wielkiej litery), usunięcie symboli bez znaczenia (`|`, `~`, `¦`, `•`, `^`...);
  - słowo istniejące w słowniku zmienia się tylko o ogonki (`sad` → `sąd`) i tylko w linii odczytanej niepewnie;
  - liczby, daty, kwoty, identyfikatory i `§` zostają; nie można dodać ani usunąć `nie`.

  Styl i gramatyka autora dokumentu zostają bez zmian. Lista poprawek pojawia się po przetworzeniu; `Cofnij korekty` przetwarza plik ponownie bez nich. Model lokalny nie widzi obrazu.

**Osoby, rodziny, firmy, strony wieloosobowe**:
- `Kowalscy`, `Nowakowie`, `państwo Wiśniewscy` → jeden symbol „kilka osób” z odmianą mnogą (`Kowalskich`, `Nowakom`); `Zielińskie` → kilka kobiet.
- Wspólne nazwisko: `Piotrowi i Marii Nowakom`, `Jan, Ewa i Anna Wiśniewscy` → osobne osoby z własnym nazwiskiem (Piotr Nowak, Maria Nowak).
- Firma z imieniem/nazwiskiem (`PHU Jan Kowalski`, `Nowak sp. z o.o.`, `Kowalski i Wspólnicy sp.k.`, `pod firmą …`) → osobny symbol „firma” (z formą prawną), nieodmieniany; ta sama osoba jako przedsiębiorca ma własny symbol, model dostaje informację o powiązaniu.
- Klucz dla modelu: rodzaj i liczba każdego symbolu, strony wieloosobowe (`powodowie: [..], [..]` → męskoosobowy / same kobiety → niemęskoosobowy) i nakaz rozstrzygnięcia solidarności przy kilku osobach po jednej stronie.
- Kontrola odpowiedzi: czasownik lub rola przy symbolu niezgodna z kluczem (`[kobieta] wniósł`, `Pozwany [rodzina]`) → oznaczenie do przeglądu przed deanonimizacją (czat i pisma).
- Tabela klucza: pole „kim jest” (mężczyzna, kobieta, kilka osób, kilka kobiet, firma) - zmiana od razu w kluczu dla modelu i w odmianie.

**Klucz sprawy (wspólny)**: jedna osoba ma jeden symbol we wszystkich plikach sprawy i w czacie. Starsze dokumenty z kluczem osobnym łączy przycisk `Połącz klucze sprawy`.

**Odmiana**: model musi dopisać przypadek do symbolu (`|NOM|GEN|DAT|ACC|INS|LOC|VOC`, HARD GATE) i dostaje rodzaj osoby; Lex odmienia wartość lokalnie. Brak przypadku lub niepewna forma → oznaczenie do przeglądu.
**Legenda i klucz symboli** otwierają prompt każdego modelu (także odpowiedź konwersacyjną, gdy w wiadomości są symbole): legenda - format `[PII:PERSON:0001|GEN]`, przypadki z pytaniami pomocniczymi, przedrostki dokumentów, firmy (`|NOM`, odmiana słowa „spółka”), inne symbole bez zmian, zakaz wpisywania danych; klucz - rodzaj, liczba, grupy, firmy, strony wieloosobowe. Bez wartości.
**Poza programem**: w „Wersja zanonimizowana” → `Kopiuj dla modelu (z kluczem)` / `Pobierz .txt dla modelu` - legenda i klucz na początku, potem tekst ze stronami; odpowiedź zewnętrznego modelu przywraca `Deanonimizuj plik`.

Kopia przeznaczona do przywrócenia danych zawiera podpis w każdym symbolu zastępczym. Dotyczy to eksportu TXT, schowka i zanonimizowanego DOCX. W kopii lub odpowiedzi modelu można edytować tekst, przenosić symbole i zmieniać ich przypadek gramatyczny. Pełny symbol z kodem po znaku `~` musi pozostać przy odpowiednim fragmencie. Przy przywracaniu wybierz sprawę i dokument źródłowy. Symbole z innego dokumentu lub sprawy blokują przywracanie całej kopii.

Starsze kopie bez kodu wymagają ponownego eksportu z właściwych akt, także jeśli źródło przetworzono przed aktualizacją. Ponów eksport również po zmianie znaczenia użytego symbolu lub po rotacji klucza sprawy. Widok roboczy dokumentu nadal pokazuje krótkie symbole. Kod w eksporcie pozwala sprawdzić powiązanie symbolu z dokumentem i wpisem słownika. Tekst wokół symbolu może się zmienić.

Dostęp do oryginałów i przywracania danych administrator nadaje osobno dla każdej sprawy. Sama rola edytora nie wystarcza do otwarcia klucza, podglądu pliku źródłowego ani utworzenia kopii z przywróconymi danymi.

Wyniki audytu dotyczą konkretnych próbek. Historyczny test 500 dokumentów (`app/privacy/benchmarks/privacy_audit.mts`) raportował pełną zgodność ze swoim wzorcem. W dodatkowej próbie 50 fikcyjnych polskich dokumentów z 27 listopada 2026 r. oba warianty zakryły 928 z 928 oznaczonych wystąpień. W trudniejszym zbiorze 20 dokumentów pełny wariant lokalny zakrył też 100 fragmentów poza wzorcem. Osobne próby wykazały przeoczenie telefonu z kropkami, adresu e-mail zapisanego słownie i końcowej cyfry telefonu na skanie. Przed udostępnieniem warto sprawdzić zarówno tekst, jak i obraz oraz nazwę pliku.

---

## 5. Czat

- **Bramka prawna**: krótkie polecenie bez plików (`ok`, `test`, `dzięki`, powitanie, `napisz ok`) dostaje zwykłą odpowiedź - bez skilli, routera, wyszukiwania w sprawie i workflow rodzaju sprawy (także w trybie mechanicznym). Potwierdzenia etapów workflow idą osobnym przyciskiem, nie tekstem.
- **Pliki** rozwija listę z dwiema zakładkami: `Dokumenty sprawy` i `Wzory i know-how kancelarii` (drzewo folderów, wyszukiwarka bez polskich znaków, zaznaczanie całego folderu).
- Dokument zanonimizowany idzie tylko w wersji z symbolami; przetworzony bez anonimizacji - jako tekst jawny (ostrzeżenie). Każda strona jest oznaczona `=== STRONA n/N ===`.
- **Wzory kancelarii** (DOCX/ODT) idą jako tekst ze strukturą, oznaczone `WZÓR KANCELARII`; model przejmuje układ i formuły, nie przenosi danych przykładowych, puste pola wstawia jako `[Kwota]`, `[Termin]`. Wzór jest tekstem jawnym.
- **Limity**: 20 plików na wiadomość dla modelu w hoście, 4 dla lokalnego; ponad limit - komunikat, nic nie znika po cichu.
- **Okno modelu**: przed wysyłką pasek `~X tys. z Y tys. tokenów`; gdy za dużo - wskazanie największych plików i blokada wysyłki. Pliki zaznaczone idą w całości albo wcale.
- **Po wysyłce**: `Do modelu trafiło w całości: X z Y plików` + szczegóły (w całości / częściowo / streszczenie / pominięty).
- **Obrazy jako dowód** (tylko modele w hoście, które widzą obrazy: API i konto Claude):
  - **zdjęcia** (plik graficzny bez tekstu albo z pojedynczymi napisami) idą jako obraz domyślnie;
  - **strony z tekstem** idą jako obraz tylko po zaznaczeniu `Wysyłaj też obrazy stron z tekstem`;
  - zwykłe PDF idą jako sam tekst.

  Na obrazie czarne prostokąty zakrywają każde wystąpienie wartości z bieżącego klucza anonimizacji (także nazwisko rozdzielone między linie), obszary nieczytelne dla OCR oraz linie o pewności poniżej 0,5. Strony, której obrazu nie da się dopasować do tekstu, nie wysyła się. Limit: 20 obrazów na wiadomość, pierwsze 30 stron dokumentu. Model lokalny, Codex i Grok dostają sam tekst, a w etapach pojawia się informacja `obrazy pominięte`. Twarzy nie wykrywa się: zdjęcie z osobą trafia do modelu, jeśli użytkownik je wyśle.
- **Etapy pracy**: `Etap n z 6`, zakończone i pozostałe: anonimizacja → routing → skille i moduły → model i narzędzia → weryfikacja źródeł → przywrócenie danych; pod etapami - wczytane skille i pliki, użyte narzędzia.

---

## 6. Modele

| Rodzaj | Jak działa |
|---|---|
| Wybór modelu | API: dwie najnowsze wersje każdej rodziny (Claude Fable/Opus/Sonnet, GPT, Grok), bez Haiku/mini/nano i wariantów specjalnych. Konto: `domyślny` (decyduje klient) albo Claude Fable 5.1/5, Opus 5.5/5, Sonnet 5/4.6 (`claude --model`), GPT-5.6 Luna/5.5 (Codex) |
| Konto Claude (CLI) | AUTO: jeden proces `claude -p`; katalog roboczy = korpus skilli (`--restricted`, tylko `Read/Glob/Grep`, `dontAsk`); narzędzia Lex przez serwer MCP `lex` |
| Konto Codex / Grok | protokół tekstowy narzędzi Lex (runda na narzędzie) |
| API (OpenAI, Anthropic, xAI) | klucz w pamięci procesu lub keyringu systemu |
| Lokalny (llama.cpp, np. Bielik) | kompaktowy routing, RAG z rdzenia aktów w prompcie, limit 4 plików |
| Role modeli | jeden model główny odpowiada na całość; nie ma modelu pomocniczego. Modele lokalne (Bielik, Mistral): pliki (korekta OCR, dane osobowe - tryby „z AI”) i model główny przy prostych pytaniach. Odwołania w pytaniu sprawdza runtime (Gate I, ELI) |

**Bramka złożoności (wejście, bez wywołania modelu)**: `TRIVIAL` (polecenie bez treści prawnej), `SIMPLE` (jedno krótkie pytanie: do 320 znaków, do 3 zdań i 2 pytań, bez plików, trybu mechanicznego, zlecenia pisma/analizy, orzecznictwa, >3 kwot/dat, >2 stron, >2 aktów), `STANDARD` (reszta, z kodami powodów). Wynik widać w oknie postępu. Przy wątpliwości - `STANDARD`.

**Szybka odpowiedź (model lokalny, `SIMPLE`)**: router wybiera tylko domenę DR; model dostaje zasady HARD GATE, skrót skilla DR, przepisy z rdzenia aktów (ELI) i - w sprawie karnej - wybrane przez runtime węzły kwalifikatora zamiast całego indeksu; narzędzia: rdzeń aktów, `verify_legal_reference`, źródła MCP (ISAP/ELI, EUR-Lex i inne); maks. 3 rundy, odpowiedź do 900 tokenów; bez automatycznego dociągania akt sprawy. Prompt ok. 8-11 tys. znaków zamiast ok. 25 tys.

**Strażnik źródeł (szybka odpowiedź)**: każdy artykuł, pozycja Dz.U., adres URL i powołane narzędzie w odpowiedzi musi pochodzić z tekstów ELI lub wyników narzędzi tej tury; inaczej jedna runda korekty („pobierz albo usuń”), potem blokada `QUICK_LEGAL_UNSOURCED_PROVISION`. Rozumowanie modelu (`<think>`, angielskie akapity przed polską odpowiedzią) jest wycinane.

**Źródło przepisów**: modele w chmurze (API i konta) weryfikują każdy akt, także KC/KPC/KK/KPK, w Sejm ELI z kontrolą aktualności (bieżący tekst jednolity, nowelizacje po nim). Lokalna kopia ELI (RAG) jest używana tylko przy awarii ELI - wtedy przy przepisie pojawia się informacja „zweryfikowano na lokalnej kopii ELI z dnia …, ELI niedostępne”. Modele lokalne (Bielik, Mistral) najpierw korzystają z lokalnej kopii, a gdy jej brakuje - z ELI. Akt spoza map DR jest wyszukiwany w ELI i po weryfikacji dołączany do lokalnej kopii.

**Finalizacja (wszystkie modele)**: niezweryfikowany przepis lub Dz.U. jest pokazywany wyłącznie z `⚠️ [NIEWERYFIKOWANE]` przy samym odwołaniu (wstawia runtime); zmyślona lub zmieniona sygnatura, cytat albo teza orzeczenia blokuje odpowiedź.

**Narzędzia Lex dostępne dla modeli** (w Claude jako `mcp__lex__*`): rdzeń aktów prawnych (teksty z ELI, lokalnie), weryfikacja przepisów i orzeczeń, orzecznictwo (SAOS, CBOSA, SN), źródła federacyjne MCP (ISAP, EUR-Lex, KRS i inne), raporty. Każde wywołanie przechodzi przez audytowany runtime.

**Gwarancje routingu**: prawny-router-v3 zawsze pierwszy (w Claude - podany w całości w prompcie); sprawa karna wymaga kwalifikatora karnomaterialnego (DR-03), brak = runda korekty, dalej brak = blokada; przed plikiem `.docx` walidacja HYBRID-VAL.

---

## 7. Źródła prawa: konektory MCP i Wyszukiwanie

- **Konektory MCP** (Ustawienia → Konektory MCP, administrator): instalacja, `Sprawdź` (czy serwer odpowiada, z datą), deinstalacja.
- **CEIDG wymaga własnego klucza API** (token z [Hurtowni danych CEIDG](https://dane.biznes.gov.pl/pl/portal/034872), logowanie Profilem Zaufanym): wklej go w polu „Token CEIDG”, `Zatwierdź klucz`, potem `Zainstaluj` przy CEIDG. Token jest imienny i zawiera PESEL - nie udostępniaj go. Bez klucza CEIDG jest „niedostępny”, nie „brak podmiotu”. Nad listą - czy pakiet serwerów jest zgodny z sumą kontrolną skilla („najnowsza instalacja”).
- **Wyszukiwanie** (karta dla każdego zalogowanego): źródło → narzędzie → formularz → wynik wprost z API źródła, bez modelu. Słowo kluczowe lub fragment tekstu: orzeczenia SAOS (treść, teza, uzasadnienie), NSA/WSA (CBOSA), interpretacje podatkowe (EUREKA), decyzje UODO, TSUE (tytuł), fragment w treści aktu (ISAP). To materiał do odnalezienia źródła, nie weryfikacja; NSA/WSA to snapshot, brak trafień = `OUT_OF_SCOPE`. Nie wpisuj faktów sprawy ani danych klienta.

---

## 8. Biblioteka kancelarii (zakładka Kancelaria)

Osobny zaszyfrowany magazyn `Wiedza kancelarii`: wzory DOCX/ODT (dodaje administrator) i dokumenty know-how w folderach. Wyszukiwanie semantyczne; w czacie opcja `Przeszukuj know-how kancelarii` (fragmenty) albo wybór całych plików przez `Pliki`.

---

## 9. Bezpieczeństwo

- Runtime nasłuchuje tylko na 127.0.0.1; desktop przepuszcza wyłącznie nagłówki `X-Lex-*` z listy i wyłącznie trasy z listy dozwolonych (kontrola: `python3 app/lex-desktop/scripts/check-route-allowlist.py`).
- Magazyny spraw i klucze anonimizacji szyfrowane kluczem sprawy; rotacja przy odebraniu dostępu.
- Model Claude nie ma powłoki, internetu, zapisu ani serwerów MCP konta; odczyt ograniczony do korpusu skilli.
- Most narzędzi MCP: prywatny kanał (named pipe / socket 0600) z jednorazowym tokenem na turę.
- Postęp przetwarzania trzyma tylko etapy, liczniki i słowa sprawdzane przez lokalne AI - w pamięci, w obrębie sprawy.

---

## 10. Budowa ze źródeł

```bash
# runtime
cd app/lex-runtime && npm install && npm run typecheck && npx vitest run && npm run build
# interfejs
cd app/lex-web && npm install && npx tsc -b && npx vitest run && npm run build && npm run validate:g14
# walidatory (przykłady)
cd app/lex-runtime && npm run validate:g33d && npm run validate:g36
# trasy runtime a allowlista proxy desktopu
python3 app/lex-desktop/scripts/check-route-allowlist.py
# lista słów instytucji i ról (po zmianie list w skrypcie)
python app/privacy/generate_generic_words.py
```

Instalator: workflow `lex-installer.yml` (Windows, ~25 min; wyzwalacze: pull request, `workflow_dispatch`). Nie wymaga sekretów (instalator niepodpisany). Podpis Authenticode i paczki offline używają sekretów `LEX_WINDOWS_SIGNING_PFX_*`, `LEX_MODEL_PACK_PRIVATE_KEY_PEM`, `LEX_SKILL_UPDATE_PRIVATE_KEY_PEM` w innych workflow.

W nowym repozytorium: dodaj `push: branches: [main]` do `on:` w `lex-installer.yml` i `lex-runtime.yml`, aby budować po każdym wypchnięciu na `main`.

---

## 11. Zmienne środowiskowe (runtime)

| Zmienna | Znaczenie |
|---|---|
| `LEX_CLAUDE_NATIVE_CORPUS=off` | Claude wraca do protokołu tekstowego narzędzi |
| `LEX_ACCOUNT_SKILL_DIRS` | własne katalogi skilli z kont (`off` - wyłącza) |
| `LEX_SKILLS_PATH` | przypięty korpus (rozwój, walidacja) |
| `LEX_CORE_LAW_REFRESH=off` | bez odświeżania rdzenia aktów w tle |
| `LEX_MODEL_CATALOG_ALL=1` | pełna lista modeli API zamiast dwóch najnowszych wersji rodziny |
| `LEX_NER_PYTHON`, `LEX_GAZETTEER_WORKER`, `LEX_GENERIC_WORDS` | ścieżki workerów i listy słów |
| `LEX_HOST`, `LEX_PORT` | adres runtime (tylko loopback) |
| `LEX_OCR_PYTHON`, `LEX_OCR_REDACTOR` | Python OCR (Pillow) i skrypt maskowania obrazów |
| `LEX_CORE_LAW_DIR` | katalog lokalnej kopii ELI |
| `LEX_MCP_PACKAGE`, `LEX_MCP_STATE_DIR`, `CEIDG_API_KEY` | pakiet serwerów MCP, stan konektorów, klucz CEIDG |

---

## 12. Znane ograniczenia

- Przyspieszenie trybu natywnego Claude i weryfikacja przez lokalne AI nie były mierzone na prawdziwym koncie/modelu (pokryte testami).
- Czas szybkiej odpowiedzi modelu lokalnego nie był mierzony na prawdziwym modelu; zmierzony jest rozmiar promptu (ok. 3 razy mniejszy).
- Strażnik źródeł porównuje numery artykułów, nie akty: art. 119 KC przejdzie, jeśli w turze był tekst art. 119 KW (finalizacja ELI nadal go sprawdza).
- Codex i Grok nie mają zamknięcia odczytu w jednym katalogu - zostają przy protokole tekstowym.
- Okna kontekstu modeli w hoście są przyjęte ostrożnie (Claude 200 tys., OpenAI/Grok 128 tys. tokenów).
- Korekta OCR i obrazy z PaddleOCR sprawdzone testami i atrapą silnika; nie mierzono jakości na prawdziwym Bieliku ani na prawdziwych skanach.
- Maskowanie w obrębie linii jest proporcjonalne do liczby znaków (z zapasem); przy nietypowych czcionkach fragment sąsiedniego słowa może zostać zakryty.
- Instalator offline wstrzymany.
- Odświeżanie skilli z kanału nie było jeszcze wykonane przez API GitHub z zainstalowanej aplikacji (sprawdzone na kopii repozytorium); sprawdzenie stanu kanału zużywa 2 z 60 zapytań GitHub na godzinę bez logowania.
