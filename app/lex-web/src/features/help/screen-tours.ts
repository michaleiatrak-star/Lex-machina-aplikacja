import { N_ } from "../../i18n";

export type TourStop = readonly [selector: string, title: string, text: string];

export const screenTours: Record<string, TourStop[]> = {
  home: [
    [".lex-home-composer textarea", N_("Zacznij od pytania"), N_("Opisz, w czym potrzebujesz pomocy. Wybierz sprawę albo nadaj nowej temat. Po otwarciu rozmowy możesz jeszcze poprawić pytanie przed wysłaniem.")],
    [".lex-home-composer-context", N_("Wybierz, gdzie zapisać rozmowę"), N_("Rozwiń listę. Jeśli sprawa już istnieje, wybierz ją po nazwie. Jeśli zaczynasz nową, wpisz jej temat.")],
    [".lex-home-recent", N_("Wróć do sprawy"), N_("Wpisz część nazwy, żeby skrócić listę. Wybierz nazwę sprawy, którą chcesz otworzyć.")],
    [".lex-home-agenda", N_("Sprawdź najbliższe terminy"), N_("Tutaj pojawiają się nadchodzące terminy. Wybierz wpis, żeby otworzyć powiązaną sprawę.")],
    [".lex-home-library-shortcut", N_("Znajdź gotowy wzór"), N_("Biblioteka gromadzi dokumenty, z których możesz korzystać w różnych sprawach.")],
  ],
  chat: [
    [".chat-composer textarea", N_("Napisz do asystenta"), N_("Wpisz pytanie. Jeśli dotyczy dokumentu, użyj plusa obok wiadomości, żeby dołączyć plik. Przed wysłaniem sprawdź jego nazwę.")],
    [".chat-add-menu summary", N_("Dołącz dokument do pytania"), N_("Plus otwiera wybór pliku. Wybierz dokument z komputera albo z akt sprawy. Po dołączeniu zobaczysz jego nazwę przy wiadomości.")],
    ['[data-help-target="send"]', N_("Wyślij pytanie, kiedy będzie gotowe"), N_("Przeczytaj szkic i sprawdź załączniki. Wybranie tego przycisku przekazuje wiadomość asystentowi.")],
    [".chat-message-list", N_("Przeczytaj odpowiedź"), N_("Tutaj znajdziesz pytania i odpowiedzi z tej rozmowy. Gdy odpowiedź zawiera odnośnik do źródła, możesz otworzyć go i sprawdzić przytoczony fragment.")],
  ],
  calendar: [
    [".lex-calendar-editor form > label select", N_("Do której sprawy należy termin?"), N_("Wybierz sprawę z listy. Wpis będzie widoczny w jej aktach i w kalendarzu.")],
    ['.lex-calendar-editor input[type="date"]', N_("Kiedy przypada termin?"), N_("Sprawdź dzień oraz godzinę w sąsiednim polu. Aplikacja użyje ich przy wpisaniu zdarzenia do kalendarza.")],
    [".lex-calendar-editor input[maxlength]", N_("Nazwij zdarzenie"), N_("Wpisz krótki opis, na przykład „Rozprawa apelacyjna”. Miejsce i dodatkowe uwagi możesz uzupełnić poniżej.")],
    ['.lex-calendar-editor button[type="submit"]', N_("Zapisz wpis w kalendarzu"), N_("Po sprawdzeniu sprawy, opisu, daty i godziny zapisz formularz. Termin znajdziesz pod wybranym dniem.")],
    [".lex-calendar-grid [aria-pressed=true], .lex-calendar-head", N_("Wybierz dzień"), N_("Wybierz dzień w kalendarzu, żeby zobaczyć jego terminy.")],
    ['[data-help-target="calendar-add"]', N_("Zaplanuj termin"), N_("Ten przycisk otwiera formularz. Wybierzesz w nim sprawę i wpiszesz, czego dotyczy termin.")],
    ["#calendar-agenda", N_("Przejrzyj terminy"), N_("Na liście możesz sprawdzić, którego dnia i jakiej sprawy dotyczy wpis.")],
  ],
  cases: [
    [".case-list-search input", N_("Znajdź sprawę"), N_("Wpisz fragment nazwy sprawy. Wyczyść pole, żeby znów zobaczyć pełną listę.")],
    [".case-list-primary-filters", N_("Zawęź listę"), N_("Wybierz warunki, które ma spełniać sprawa. To zmienia listę na ekranie, a dane spraw pozostają takie same.")],
    [".case-list-results, .case-list-scroll", N_("Otwórz akta"), N_("Odszukaj sprawę na liście i wybierz jej nazwę, żeby przejść do szczegółów.")],
  ],
  case: [
    [".case-section-links", N_("Wybierz część akt"), N_("Wybierz dział sprawy, który chcesz przejrzeć. Każdy dział pokazuje inne informacje o tej samej sprawie.")],
    [".case-document-preview, .case-workspace-browser, .case-section-body", N_("Przejrzyj otwartą część sprawy"), N_("Tutaj pracujesz z informacjami z wybranego działu. Poniżej możesz poznać dostępne w nim przyciski.")],
  ],
  search: [
    [".source-search-query", N_("Poszukaj przepisu lub orzeczenia"), N_("Wybierz źródło i wpisz zagadnienie prawne. Im bardziej szczegółowe pytanie, tym łatwiej ocenisz wyniki.")],
    [".source-search-results", N_("Sprawdź wynik"), N_("Przejrzyj znalezione pozycje i otwórz tę, która dotyczy Twojego pytania.")],
  ],
  invoices: [
    [".lex-invoice-register", N_("Odszukaj fakturę"), N_("W rejestrze możesz odszukać dokument i sprawdzić jego stan. Szkic możesz otworzyć i uzupełnić.")],
    [".invoice-templates", N_("Skorzystaj ze wzoru"), N_("Tutaj znajdziesz wzory, które pomagają przygotowywać podobne faktury.")],
  ],
  invoiceEditor: [
    [".invoice-parties .invoice-party:first-child", N_("Sprawdź dane sprzedawcy"), N_("Sprawdź nazwę i adres sprzedawcy. Jeśli masz NIP, użyj „Pobierz dane” i porównaj wynik z danymi firmy.")],
    [".invoice-parties .invoice-party:nth-child(2)", N_("Wpisz dane nabywcy"), N_("Podaj NIP, nazwę i adres nabywcy. Możesz pobrać dane po NIP i poprawić je przed zapisem.")],
    [".invoice-lines tbody tr:first-child", N_("Dodaj towar lub usługę"), N_("Wpisz nazwę, ilość, cenę netto i stawkę VAT. Jeśli sprzedajesz kilka rzeczy, dodaj dla każdej osobną pozycję.")],
    [".invoice-editor .office-field-with-help select", N_("Ustal sposób płatności"), N_("Przy przelewie wpisz numer rachunku i termin. Jeśli zmienisz metodę na inną, aplikacja wyczyści te dwa pola.")],
    [".invoice-payment-term .lx-choice-trigger", N_("Wybierz termin przelewu"), N_("Wybierz liczbę dni od wystawienia faktury. Jeśli termin uzgodniono osobno, wybierz „inna data” i wpisz ją w polu obok.")],
    [".invoice-requirements-details > summary", N_("Sprawdź dane przed zapisem"), N_("Otwórz listę wymaganych elementów, żeby sprawdzić, czy faktura jest gotowa do wystawienia.")],
    ['[data-help-target="invoice-save-draft"]', N_("Zapisz szkic"), N_("Zachowaj wpisane dane. Możesz jeszcze wrócić do edycji przed wystawieniem faktury.")],
  ],
  firm: [
    [".library-documents-toolbar", N_("Znajdź materiał"), N_("Skorzystaj z narzędzi nad listą, żeby odszukać potrzebny dokument kancelarii.")],
    [".library-documents-body, .library-workspace", N_("Przejrzyj bibliotekę"), N_("Tutaj znajdziesz materiały wspólne dla kancelarii. Wybierz dokument, który chcesz przeczytać.")],
  ],
  privacyReview: [
    [".text-editor-modes", N_("Porównaj dwie wersje dokumentu"), N_("W pierwszej zobaczysz zaznaczone dane. Otwórz „Wersja dla modelu”, żeby przeczytać tekst, który dostanie asystent.")],
    [".anonymized-toolbar input", N_("Ukryj pominięte dane"), N_("Jeśli w tekście zostało nazwisko lub adres, wpisz ten fragment i wybierz ukrycie wszystkich wystąpień. Przeczytaj wynik jeszcze raz.")],
    ['[data-help-target="privacy-approve"]', N_("Zatwierdź dopiero po sprawdzeniu"), N_("Sprawdź, czy asystent nadal zrozumie treść i czy wszystkie prywatne dane są ukryte. Zatwierdzenie zapisuje Twoją decyzję.")],
  ],
  connection: [
    [".chat-settings-field-grid select, .chat-settings-field-grid [role=combobox]", N_("Wybierz dostawcę asystenta"), N_("Wskaż usługę, z której korzystasz, albo wybierz model lokalny, jeśli został zainstalowany na tym komputerze.")],
    [".chat-settings-channel", N_("Wybierz sposób połączenia"), N_("Jeśli masz konto u wybranego dostawcy, wybierz logowanie kontem. Klucz API wybierz wtedy, gdy masz od dostawcy specjalny klucz do aplikacji.")],
    [".chat-settings-primary", N_("Sprawdź wynik połączenia"), N_("Przeczytaj stan przy wybranym sposobie połączenia. Po połączeniu wybierz dostępny model i wróć do rozmowy, żeby zadać pytanie.")],
  ],
  filePicker: [
    [".chat-case-file-picker input[type=search], .chat-case-file-picker input[type=text]", N_("Znajdź plik po nazwie"), N_("Wpisz część nazwy dokumentu, który ma przeczytać asystent. Wyczyść pole, aby wrócić do pozostałych plików.")],
    ['.chat-case-file-picker-list input[type="checkbox"], .chat-case-file-picker-head', N_("Wybierz plik do tej wiadomości"), N_("Zaznacz dokument. Jego nazwa pojawi się przy szkicu wiadomości. Przed wysłaniem sprawdź, czy to właściwy plik.")],
  ],
  settings: [
    [".chat-settings-nav, .settings-workspace-section-picker", N_("Wybierz ustawienia"), N_("Otwórz dział, w którym chcesz coś zmienić. Dostępne działy zależą od Twojego konta.")],
    [".chat-settings-content", N_("Sprawdź wybrane opcje"), N_("Tu zobaczysz ustawienia wybranego działu. Możesz obejrzeć jego przyciski przed wprowadzeniem zmian.")],
  ],
  help: [
    [".workspace-help-search", N_("Znajdź instrukcję"), N_("Wpisz słowo związane z problemem, na przykład „skan” albo „hasło”.")],
    [".workspace-help-topics summary", N_("Wybierz temat"), N_("Otwórz temat, żeby przeczytać wskazówki. Możesz wrócić do pomocy także w trakcie pracy.")],
    [".workspace-help-report > summary", N_("Opisz problem"), N_("Tutaj znajdziesz formularz, który pomoże Ci opisać, co się stało.")],
  ],
  auth: [
    ['input[autocomplete="username"]', N_("Wskaż swoje konto"), N_("Wpisz nazwę użytkownika przypisaną do Twojego konta.")],
    ['input[autocomplete="current-password"]', N_("Podaj hasło"), N_("Wpisz hasło do tego konta, a potem wybierz przycisk pod formularzem.")],
    ['input[autocomplete="new-password"]', N_("Ustal hasło do konta"), N_("Wpisz nowe hasło. Jeśli widzisz pole powtórzenia, wpisz w nim to samo hasło.")],
  ],
};
