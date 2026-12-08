import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { PageHeader } from "../../ui/layout/PageHeader";
import { useRef, useState } from "react";
import { N_, t } from "../../i18n";
import { Button, TextArea, TextInput } from "../../ui/primitives/controls";
import { guides } from "./guide-catalog";
import "./workspace-help.css";

const topics = [
  {
    id: "new-chat",
    title: N_("Jak zacząć rozmowę?"),
    answer: N_(
      "Wybierz Nowa rozmowa, wpisz pytanie i wybierz Wyślij. Przycisk z plusem pozwala dołączyć plik.",
    ),
    firmAnswer: N_(
      "Na pulpicie wpisz zadanie i wskaż sprawę lub nowy temat. Wybierz Rozpocznij rozmowę, aby przenieść zadanie do szkicu wiadomości. Możesz też otworzyć zakładkę Rozmowa w wybranej sprawie.",
    ),
  },
  {
    id: "model",
    title: N_("Asystent jest niedostępny"),
    answer: N_(
      "W rozmowie wybierz Sprawdź połączenie ponownie. Jeśli to nie pomoże, poproś administratora o sprawdzenie konfiguracji asystenta. Administrator może wybrać Ustawienia połączenia i przejść do Połączenie z asystentem.",
    ),
  },
  {
    id: "files",
    title: N_("Co dzieje się z dołączonym dokumentem?"),
    answer: N_(
      "Po dodaniu pliku sprawdź tekst odczytany przez aplikację. Jeżeli korzystasz z anonimizacji, obejrzyj wynik i popraw oznaczenia przed zatwierdzeniem. Do modelu trafia wersja wybrana jako załącznik: z symbolami lub jako tekst jawny. Sprawdź oznaczenie wersji przed wysłaniem.",
    ),
  },
  {
    id: "scan",
    title: N_("Tekst z odczytanego skanu jest nieczytelny"),
    answer: N_(
      "W podglądzie porównaj odczytany tekst z obrazem strony. Jeśli brakuje istotnego fragmentu lub tekst jest błędny, przygotuj czytelniejszy skan i dodaj go ponownie. Przed zatwierdzeniem sprawdź również oznaczenia danych chronionych.",
    ),
  },
  {
    id: "case-files",
    title: N_("Gdzie są akta i terminy sprawy?"),
    answer: N_(
      "Otwórz sprawę z listy Sprawy. W Dokumentach znajdziesz pliki tej sprawy. Terminy przypisane do sprawy zobaczysz w jej sekcji Terminy, a terminy z wielu spraw w Kalendarzu.",
    ),
  },
  {
    id: "access",
    title: N_("Dlaczego nie widzę sprawy lub nie mogę zmienić dostępu?"),
    answer: N_(
      "Sprawdź, czy pracujesz na właściwym koncie. Właściciel sprawy może sprawdzić Twój dostęp w zespole sprawy i nadać Ci rolę. Rola administratora aplikacji nie daje automatycznie prawa do zmiany dostępu do każdej sprawy.",
    ),
  },
  {
    id: "appearance",
    title: N_("Jak powiększyć tekst lub zmienić język?"),
    answer: N_(
      "W Ustawienia → Wygląd i czytelność zmień rozmiar tekstu rozmowy, motyw lub język. Wybierz Zapisz zmiany. Zmiana języka odświeża aplikację.",
    ),
  },
  {
    id: "password",
    title: N_("Jak odzyskać hasło do konta?"),
    answer: N_(
      "Jeśli masz kod odzyskiwania, wybierz Odzyskaj konto kodem odzyskiwania na ekranie logowania. Po odzyskaniu dostępu zapisz nowy kod. Jeżeli logowanie oferuje reset e-mailem, możesz użyć opcji Nie pamiętam hasła.",
    ),
  },
];

const firmOnlyTopics = new Set(["case-files", "access"]);

function searchText(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/gu, "l");
}

export function findWorkspaceHelpTopics(professional: boolean, query: string) {
  const words = searchText(query).trim().split(/\s+/u).filter(Boolean);
  return topics
    .filter((topic) => professional || !firmOnlyTopics.has(topic.id))
    .map((topic) => ({
      id: topic.id,
      title: t(topic.title),
      answer: t(
        professional && topic.firmAnswer ? topic.firmAnswer : topic.answer,
      ),
    }))
    .filter(({ title, answer }) => {
      const content = searchText(`${title} ${answer}`);
      return words.every((word) => content.includes(word));
    });
}

export function workspaceHelpProblemTemplate(): string {
  return [
    t("Co próbuję zrobić?"),
    t("Co zrobiłem krok po kroku?"),
    t("Co miało się wydarzyć?"),
    t("Co się wydarzyło?"),
    t("System operacyjny i wersja aplikacji:"),
  ]
    .map((line) => `${line}\n`)
    .join("\n");
}

export function WorkspaceHelp({
  professional,
  onBack,
  onGuide,
  availableGuides = [],
}: {
  professional: boolean;
  onBack: () => void;
  onGuide?: (id: string) => void;
  availableGuides?: string[];
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const results = findWorkspaceHelpTopics(professional, query);
  const searching = Boolean(query.trim());

  async function copyProblemTemplate() {
    try {
      await navigator.clipboard.writeText(workspaceHelpProblemTemplate());
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <WorkspacePage
      className="workspace-help"
      aria-labelledby="workspace-help-title"
    >
      <PageHeader title={t("Pomoc")} titleId="workspace-help-title">
        <Button onClick={onBack}>{t("Wróć")}</Button>
      </PageHeader>
      <div className="workspace-help-content">
        <label className="workspace-help-search">
          {t("Szukaj w pomocy")}
          <TextInput
            autoFocus
            ref={searchInput}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <p role="status" className="sr-only">
          {t("Wyniki: {count}", { count: results.length })}
        </p>
        <div className="workspace-help-topics">
          {results.map((topic) => (
            <Disclosure key={topic.id} open={searching}>
              <DisclosureSummary>{topic.title}</DisclosureSummary>
              <p>{topic.answer}</p>
            </Disclosure>
          ))}
          {results.length === 0 && (
            <div className="workspace-help-empty">
              <p>{t("Nie znaleziono tematów. Spróbuj krótszego hasła.")}</p>
              <Button
                onClick={() => {
                  setQuery("");
                  searchInput.current?.focus();
                }}
              >
                {t("Wyczyść wyszukiwanie")}
              </Button>
            </div>
          )}
        </div>
        {!searching && <Disclosure>
          <DisclosureSummary>{t("Przewodniki podczas pracy")}</DisclosureSummary>
          <p>{t("Otwórz odpowiedni ekran i wybierz pytajnik przy jego nagłówku. Lex Machina pokaże przewodniki dostępne w tym miejscu.")}</p>
          <ul>{guides.filter((guide) => professional || !["calendar", "pleading"].includes(guide.id)).map((guide) => (
            <li key={guide.id}>{onGuide && availableGuides.includes(guide.id)
              ? <Button onClick={() => onGuide(guide.id)}>{t(guide.title)}</Button>
              : t(guide.title)}</li>
          ))}</ul>
        </Disclosure>}
        <Disclosure className="workspace-help-report">
          <DisclosureSummary>{t("Opisz problem")}</DisclosureSummary>
          <div className="workspace-help-report-content">
            <p>
              {t(
                "Skopiuj pusty formularz do schowka i uzupełnij go bez nazw klientów, sygnatur, dokumentów i danych logowania.",
              )}
            </p>
            <Button onClick={() => void copyProblemTemplate()}>
              {t("Skopiuj formularz opisu")}
            </Button>
            <p
              role="status"
              className={copyStatus === "idle" ? "sr-only" : undefined}
            >
              {copyStatus === "copied" && t("Formularz skopiowany.")}
              {copyStatus === "failed" &&
                t(
                  "Schowek jest niedostępny. Zaznacz i skopiuj formularz poniżej.",
                )}
            </p>
            {copyStatus === "failed" && (
              <label className="workspace-help-search">
                {t("Formularz opisu")}
                <TextArea
                  readOnly
                  value={workspaceHelpProblemTemplate()}
                  rows={9}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            )}
          </div>
        </Disclosure>
      </div>
    </WorkspacePage>
  );
}
