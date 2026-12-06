# Integracja interfejsu demo z Lex Machina

Podstawa prac: GitHub `origin/main` w rewizji `ba4e4bb4`. Gałąź `codex/demo-integration`. Projekt demo wyznacza nawigację i układ ekranów. Źródłem danych i reguł są istniejące komponenty React i serwer aplikacji. Ekrany przenosimy po kolei, w działających pionowych etapach.

| Etap | Integracja | Co sprawdzić przed przejściem dalej |
| --- | --- | --- |
| 1. Lista spraw | Rozbudować aktualną listę, zachowując zakresy, sortowanie, zmianę nazw i operacje zbiorcze. Pobierać podsumowanie widocznej strony jednym żądaniem. Otwierać zarządzanie dostępem w obszarze roboczym przy użyciu bieżącego panelu właściciela. | Wyszukanie, wiele stron, zaznaczenie, archiwum i otwarcie sprawy. Zmiana roli, nadanie i odebranie dostępu oraz uprawnienia po powrocie na listę. |
| 2. Podział pracy w kancelarii | Dodać filtrowanie spraw według przypisanych osób na podstawie uprawnień. Zweryfikować model klienta i sygnatury przed dodaniem tych pól do wyszukiwania. Zaprojektować trwałe powiązanie sprawy z grupą, jeśli ma być podstawą automatycznego dostępu. | Przypadki osoby należącej do kilku grup, indywidualnych wyjątków, konta wyłączonego, zmiany składu grupy i przekazania własności. |
| 3. Powłoka aplikacji | Wprowadzić wąski pasek obszarów i panel kontekstowy z pulpitem, listą oraz ostatnimi sprawami. Ustawić nawigację odpowiednią dla konta indywidualnego, kancelarii, administratora i dewelopera. | Osiągalność wszystkich dotychczasowych ekranów, obsługa klawiaturą, powrót do sprawy i zachowanie widoku podczas pracy w tle. |
| 4. Sprawa, dokument i rozmowa | Przenieść przegląd sprawy, akta i przegląd dokumentu do wspólnego obszaru roboczego. Użyć istniejących komponentów rozmowy, cytatów, edytorów oraz kolejki dokumentów. | Przejście od odpowiedzi do cytatu i dokumentu, zachowanie szkicu, OCR, przegląd pseudonimizacji, zapis kopii i generowanie pisma. Kolejka musi pracować podczas zmiany widoku. |
| 5. Pozostałe obszary | Ujednolicić kalendarz, bibliotekę, wyszukiwanie, faktury, konto, administrację i diagnostykę. Przed zmianą każdego obszaru spisać aktualne akcje i ich nowe miejsca. | Porównanie z aktualną aplikacją dla każdej roli. Próby na macOS, Windows i w przeglądarce w trybie serwerowym, z testowymi danymi oraz ekranami ładowania, odmowy i błędu. |

## Pierwszy zakres na gałęzi

„Lista spraw” wyświetla po 25 pozycji i zachowuje zaznaczenie między stronami. Widoczne wiersze korzystają z istniejącego żądania podsumowania. Serwer dołącza dane o dostępie wyłącznie po tej samej kontroli, której używa panel zarządzania sprawą. Właściciel widzi siebie, maksymalnie dwie osoby z rolami oraz licznik pozostałych. Pełną listę otwiera przycisk „Zarządzaj dostępem”. Panel wykonuje istniejące operacje i zachowuje dotychczasowe zabezpieczenia, w tym obrót klucza przy odbieraniu dostępu.

Serwer udostępnia sprawę obecnym członkom grupy indywidualnie i pomija osoby, które już mają dostęp. Etap 1 pokazuje osoby i role zapisane w sprawie.

## Integracja w interfejsie aplikacji

| Obszar | Miejsce i zachowanie po integracji |
| --- | --- |
| Pulpit i nawigacja | Pasek obszarów oraz panel z ostatnimi sprawami, wyszukiwaniem i zmianą nazwy. Na pulpicie termin prowadzi do odpowiedniej sprawy, a sekcja wymagająca uwagi do kalendarza lub faktur. Konto indywidualne zaczyna pracę w rozmowie. |
| Akta | W sprawie dostępne są dokumenty, kontakty i terminy, sąd i sygnatura, pamięć oraz zarządzanie. Dokument można czytać obok bieżącej rozmowy. Otwarcie czytnika zachowuje szkic wiadomości. Przycisk przy oczekującym przeglądzie prowadzi do decyzji o ochronie danych. |
| Praca na dokumentach | Edytory tekstu, DOCX, arkuszy i transkrypcji, podgląd cytatów oraz przegląd przywróconych danych korzystają z istniejących operacji. Zapis edycji dokumentu tworzy kopię. |
| Kalendarz i faktury | Wybór dnia pokazuje jego plan. Dodawanie i edycja zdarzenia mają własny formularz. Rejestr faktur prowadzi do szkicu, podglądu, wystawienia i eksportu. |
| Biblioteka i źródła | Wiedza kancelarii, pliki i wzory oraz katalog orzeczeń są w Bibliotece. Wyszukiwanie źródeł prawa jest w tym samym obszarze nawigacji. Obowiązują dotychczasowe ograniczenia dotyczące konfiguracji źródeł. |
| Konto i administracja | Ustawienia wykorzystują drugi panel nawigacji. Administrator ma zarządzanie użytkownikami, grupami, dostępami i tryb dewelopera. Dostęp do ustawień serwera zależy od sposobu uruchomienia aplikacji. Dostępne są poprzednie motywy, nowy domyślny motyw niebieski i rozmiary tekstu. |

## Weryfikacja gałęzi

Próby wykonano na Macu w WebKit i Chromium na izolowanych danych. Główne ekrany sprawdzono przy szerokości 1280 i 1440 px. W przeglądarce przeszły zapis terminu, utworzenie i zmiana nazwy sprawy, przydział zespołu, udzielenie dostępu, otwarcie dokumentu obok szkicu rozmowy oraz wystawienie i pobranie testowej faktury jako PDF. Przydział zespołu pozostał po restarcie i przejściu z lokalnego trybu serwera w tryb serwerowy.

Weryfikacja wydania powinna dodatkowo objąć instalowaną aplikację macOS i Windows/WebView2, połączenie z rzeczywistym modelem, pełne przetwarzanie skanu z ochroną danych oraz usługi wymagające zewnętrznego konta. W lokalnym środowisku QA ścieżkę kolejki i świadomego przeglądu sprawdzono na syntetycznym pliku tekstowym. Weryfikacja nie obejmowała wywołań produkcyjnego KSeF ani wysyłania treści do zewnętrznego modelu.

## Trwałe przypisanie sprawy do zespołu

Lista spraw obsługuje jawne przypisanie organizacyjne przez właściciela i filtrowanie według przypisanych zespołów. Zapis przechowuje parę `caseId` i `groupId` oraz autora i datę przypisania. Używa identyfikatora grupy, więc zmiana jej nazwy zachowuje powiązanie. Nazwy zespołów widzą osoby uprawnione do zarządzania daną sprawą. Po usunięciu grupy przez administratora powiązanie znika z aktywnych filtrów. Nowa grupa o tej samej nazwie ma własny identyfikator. Zapis i usunięcie przypisania mają odrębne akcje od „Udostępnij grupie”. Dotychczasowe przypisania do osób zachowują aktualne role i koperty kluczy. Historyczne przypisania zespołów wymagają jawnego wyboru właściciela.

`POST /api/cases/:caseId/access/group` korzysta z `shareWithGroup` i `CaseAccessService.grantAccess`. Tabela `case_access` ma jeden rekord i jedną kopertę na parę sprawa–osoba. `UserGroupStore` zapisuje skład w osobnym pliku JSON. Zmiana składu przez administratora aktualizuje ten plik. Nadanie dostępu i obrót klucza wymagają `MANAGE` właściciela oraz odblokowanej sesji, z której można odczytać klucz sprawy.

Jeżeli powiązanie ma sterować dostępem, do akceptacji produktowej jest model z osobnymi źródłami uprawnień. Wszystkie istniejące rekordy poza właścicielem migrują jako indywidualne uprawnienia zastane, z obecną rolą i flagą identyfikacji. Nowe źródła to jawne uprawnienie indywidualne oraz uprawnienia z każdej przypisanej grupy. `case_access` nadal przechowuje jedną kopertę i wynikową rolę na użytkownika. W proponowanym modelu wynikowa rola jest najwyższą z aktywnych źródeł (`EDITOR` > `ANALYST` > `VIEWER`), a identyfikacja wymaga co najmniej jednego aktywnego źródła z tym uprawnieniem. Indywidualna rola i odznaczona flaga stanowią grant o danym zakresie. Wyjątki ograniczające dostęp mimo członkostwa wymagają osobnej decyzji. Właściciel zachowuje dostęp niezależnie od członkostwa, a przeniesienie własności korzysta z odrębnej operacji.

| Przypadek | Skutek po zatwierdzeniu zmian przez właściciela |
| --- | --- |
| Dopisanie do grupy | Dla aktywnego konta z gotowym kluczem publicznym utworzyć kopertę aktualnej wersji klucza w sesji właściciela. Dla konta bez gotowych kluczy pokazać status oczekujący. |
| Wypisanie z grupy lub usunięcie całego przypisania | Usunąć tylko odpowiednie źródło. Dla pozostałych źródeł przeliczyć rolę i identyfikację. Utratę ostatniego źródła zastosować z rotacją klucza i wydaniem nowych kopert pozostałym osobom. Utratę samej roli lub identyfikacji egzekwować w kontroli uprawnień; użytkownik nadal ma klucz do odczytu sprawy. |
| Zmiana składu bez sesji właściciela | Zapisać nową wersję składu i pokazać oczekujące zmiany wraz z aktualnym dostępem. Ostatnio zastosowany stan obowiązuje do zatwierdzenia. Natychmiastowe odebranie dostępu bez sesji wymaga odrębnej decyzji o blokadzie i późniejszej rotacji albo o zmianie modelu przechowywania kluczy. |
| Konto wyłączone lub ponownie włączone | Zastosować istniejące ograniczenia sesji i pominąć wyłączone konto przy nowych nadaniach. Ustalić, czy wyłączenie ma też skutkować trwałym cofnięciem źródeł i rotacją oraz czy ponowne włączenie wymaga zgody właściciela. |
| Przeniesienie własności | Ponownie wyliczyć oczekujące zmiany, zatwierdzać je w sesji nowego właściciela i zapisać dla byłego właściciela indywidualną rolę `EDITOR` z zachowaną flagą identyfikacji zgodnie z obecną operacją przekazania. |

Synchronizację wersji składu wykonać pod blokadą sprawy. Po jej uzyskaniu odczytać ponownie skład, źródła uprawnień, właściciela i wersję klucza. Utrata dostępu przez kilka osób wymaga jednej rotacji na sprawę. Istniejące `rotateCaseKey` przyjmuje jednego odbiorcę do usunięcia, więc przed wdrożeniem synchronizacji rozszerzyć operację o pełny docelowy stan dostępu. Zatwierdzać zastosowaną wersję składu razem z rekordami dostępu i wersją klucza. Zapewnić ponowienie po restarcie i odzyskanie zgodności plików z bazą przy przerwaniu rotacji. Obecne przepakowanie kopert, ponowne szyfrowanie magazynów i próba cofnięcia zapisu są punktem wyjścia.

W testach sprawdzić dostęp z dwóch grup o różnych rolach, dostęp grupowy z zastanym grantem indywidualnym, utratę identyfikacji przy zachowaniu odczytu, utratę ostatniego źródła przez kilka osób, niedostępny klucz publiczny, wyłączenie konta, zmianę składu bez właściciela i podczas synchronizacji, przekazanie sprawy oraz restart w trakcie rotacji. Po operacji zweryfikować odczyt akt przez osoby zachowujące dostęp i odmowę dla osób, które go utraciły.
