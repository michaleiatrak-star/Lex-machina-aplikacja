import { N_ } from "../../i18n";

export type GuideStep = {
  target: string;
  title: string;
  text: string;
  advanceOn?: string;
};

export type Guide = {
  id: string;
  title: string;
  steps: GuideStep[];
};

const step = (target: string, title: string, text: string, advanceOn?: string): GuideStep =>
  ({ target, title, text, advanceOn });

const write = step(".chat-composer textarea", N_("Wpisz pytanie"), N_("Opisz, czego potrzebujesz. Aby zacząć nową linię, użyj Shift+Enter."));
const send = step('[data-help-target="send"]', N_("Wyślij wiadomość"), N_("Sprawdź pytanie i załączniki, a potem kliknij „Wyślij”. Jeśli widzisz informację o niedostępnym asystencie, sprawdź połączenie nad rozmową."), "message-accepted");

export const guides: Guide[] = [
  {
    id: "first-message", title: N_("Rozpocznij rozmowę"),
    steps: [
      step('[data-help-target="home-task"]', N_("Opisz zadanie"), N_("Wpisz pytanie i wybierz sprawę lub nowy temat. Użyj „Rozpocznij rozmowę”, aby otworzyć szkic."), "composer-opened"),
      write, send,
    ],
  },
  {
    id: "attachment", title: N_("Dołącz dokument z akt"),
    steps: [
      step(".chat-add-menu summary", N_("Otwórz menu +"), N_("Wybierz, skąd dodać dokument. W tym zadaniu użyjesz pliku, który jest już w aktach."), "attachment-menu"),
      step('[data-help-target="case-files"]', N_("Dokumenty sprawy"), N_("Otwórz listę dokumentów zapisanych w tej sprawie."), "file-picker"),
      step(".chat-case-file-picker", N_("Wybierz dokument"), N_("Zaznacz plik, który chcesz dołączyć. Jeśli lista jest pusta, najpierw dodaj i przygotuj plik w aktach."), "file-attached"),
      step(".chat-attachment-chips", N_("Sprawdź załącznik"), N_("Upewnij się, że przy wiadomości widzisz właściwy plik i właściwą wersję. Możesz teraz wrócić do pracy nad wiadomością.")),
    ],
  },
  {
    id: "privacy", title: N_("Sprawdź skan i ukryj dane"),
    steps: [
      step('[data-help-target="privacy-preview"]', N_("Porównaj tekst ze skanem"), N_("Otwórz obraz strony i porównaj go z odczytanym tekstem. Popraw zauważone błędy.")),
      step('[data-help-target="privacy-preview"]', N_("Sprawdź oznaczenia"), N_("Przejrzyj dane do ukrycia. Zakryj brakujące fragmenty i sprawdź, które dane pozostaną widoczne.")),
      step('[data-help-target="privacy-save"], [data-help-target="privacy-retry"]', N_("Zatwierdź plik"), N_("Kliknij „Zatwierdź plik”, gdy sprawdzisz wynik. Jeśli zapis się nie powiedzie, poprawki zostaną na liście plików do ponownego zatwierdzenia."), "privacy-saved"),
    ],
  },
  {
    id: "source", title: N_("Sprawdź źródło odpowiedzi"),
    steps: [
      step(".source-inline-link, .document-citation-link", N_("Otwórz źródło"), N_("Wybierz odnośnik przy odpowiedzi, aby otworzyć materiał użyty przez asystenta."), "source-opened"),
      step(".document-citation-viewer, .source-inline-link, .document-citation-link", N_("Sprawdź materiał i wróć"), N_("Porównaj fragment z odpowiedzią. Zamknij podgląd lub wróć z przeglądarki do tej samej odpowiedzi, a potem wybierz „Gotowe”.")),
    ],
  },
  {
    id: "pleading", title: N_("Przygotuj pismo etapami"),
    steps: [
      step('[data-help-target="pleading"]', N_("Przejrzyj bieżący etap"), N_("Rozpocznij pismo lub wróć do przerwanego etapu. Przeczytaj warunki i przygotuj materiały.")),
      step('[data-help-target="pleading"]', N_("Potwierdzaj albo poprawiaj"), N_("Kliknij „Kontynuuj”, aby uruchomić etap. Jeśli asystent jest niedostępny, sprawdź połączenie nad rozmową. Po otrzymaniu wyniku potwierdź etap lub odeślij go z uwagami."), "pleading-final"),
      step('[data-help-target="pleading-download"]', N_("Przygotuj plik pisma"), N_("Wybierz „Pobierz pismo (.docx)”. Jeśli pojawi się karta pliku, pobierzesz go z tej karty."), "pleading-file-ready"),
      step('[data-help-target="pleading-file"]', N_("Pobierz gotowe pismo"), N_("Kliknij „Pobierz” na karcie pisma. Jeśli plik ma symbole, sprawdź, czy potrzebujesz wersji z przywróconymi danymi."), "pleading-file-downloaded"),
    ],
  },
  {
    id: "calendar", title: N_("Dodaj termin do sprawy"),
    steps: [
      step("#calendar-month", N_("Wybierz dzień"), N_("Wybierz dzień w kalendarzu. Następnie kliknij „Dodaj termin”."), "calendar-form"),
      step(".lex-calendar-editor form", N_("Uzupełnij termin"), N_("Wybierz sprawę, wpisz opis i sprawdź datę oraz godzinę. Kliknij „Dodaj zdarzenie”, aby zapisać termin."), "calendar-saved"),
      step(".lex-calendar-detail", N_("Sprawdź zapisany termin"), N_("Odszukaj nowy wpis pod wybraną datą.")),
    ],
  },
];

export const reviewedPrivacyGuide: Guide = {
  id: "privacy",
  title: N_("Sprawdź skan i ukryj dane"),
  steps: [
    step('[data-help-target="privacy-reviewed"]', N_("Sprawdź zaznaczenia w tekście"), N_("Przejrzyj kolorowe zaznaczenia. Jeśli aplikacja pominęła dane, zaznacz fragment albo wpisz go w polu i wybierz „Anonimizuj wszystkie wystąpienia”.")),
    step('[data-help-target="privacy-approve"]', N_("Zatwierdź sprawdzoną wersję"), N_("Sprawdź zakładkę „Wersja dla modelu”. Gdy dokument jest gotowy, wybierz „Zatwierdzam po sprawdzeniu”."), "privacy-saved"),
  ],
};

export function guideSignal(name: string) {
  document.dispatchEvent(new CustomEvent("lex-guide-progress", { detail: name }));
}
