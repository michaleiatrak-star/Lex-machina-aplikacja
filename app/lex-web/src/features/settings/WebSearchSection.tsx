import { Panel } from "../../ui/layout/Panel";
import { Checkbox, Button } from "../../ui/primitives/controls";
import "./settings-workspace.css";
import { currentLocale, t } from "../../i18n";
import { useEffect, useId, useState } from "react";
import {
  ApiError,
  getLocalBrowser,
  getWebSearchSettings,
  runWebSearchTest,
  setFirecrawlApiKey,
  setSearxngUrl,
  setStartpageSession,
  setAccountModelWebSearch,
  setModelBrowser,
  setStartpageSessionKeep,
  setupLocalBrowser,
  setupLocalSearxng,
  type LocalSearxngResult,
  type SearchEngineName,
  type SearchEngineScore,
  type WebSearchSettings
} from "../../api.js";
import { localSearxngRecommended, onWebSearchSetupRequest, takeWebSearchSetupRequest } from "./web-search-setup-prompt.js";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { InlineEdit } from "../documents/InlineEdit";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";
import { LawSourceVerification } from "../library/LawSourceVerification.js";

// The Startpage window as the chat opens it (eli/law-source-sessions.ts): the user passes the check in it.
const STARTPAGE_VERIFICATION = { url: "https://www.startpage.com/sp/search?query=kodeks+karny&language=polski&lui=polski", host: "www.startpage.com", label: "Startpage" };

const SEARXNG_EXAMPLE = "http://localhost:8888";
const FIRECRAWL_EXAMPLE = "fc-…";

const ENGINE_LABELS: Record<SearchEngineName, string> = {
  startpage: "Startpage",
  gemini: "Gemini + Google",
  searxng: "SearXNG",
  duckduckgo: "DuckDuckGo",
  firecrawl: "Firecrawl",
  claude: "Claude",
  openai: "OpenAI"
};

function localSearxngText(result: LocalSearxngResult): string {
  if (result.reachable) return t("Lokalny SearXNG działa: {url}. Adres jest ustawiony.", { url: result.url });
  if (result.error === "CONTAINER_ENGINE_MISSING" && result.platform === "linux") {
    return t("Pliki SearXNG są gotowe w {directory}. Na serwerze nie ma Dockera ani Podmana. Kliknij „Zainstaluj Docker Engine i uruchom SearXNG” (wymaga uruchomienia serwera Lex Machina z uprawnieniami administratora albo sudo bez hasła) albo zainstaluj Docker Engine samodzielnie i uruchom: {command}", {
      directory: result.directory,
      command: result.commands.join(" && ")
    });
  }
  if (result.error === "INSTALLED_RESTART_NEEDED" && result.platform === "linux") return t("Docker Engine został zainstalowany. Uruchom ponownie serwer Lex Machina (usługę), aby jego użytkownik dostał dostęp do Dockera, a potem kliknij ponownie.");
  if (result.error === "CONTAINER_ENGINE_MISSING") {
    return t("Pliki SearXNG są gotowe w {directory}. Na tym komputerze nie ma Dockera ani Podmana. Kliknij „Zainstaluj Docker Desktop i uruchom SearXNG” albo zainstaluj Dockera samodzielnie i uruchom: {command}", {
      directory: result.directory,
      command: result.commands.join(" && ")
    });
  }
  if (result.error === "CONTAINER_ENGINE_NOT_RUNNING") {
    return t("Docker jest zainstalowany, ale nie działa (Docker Desktop nie jest uruchomiony i nie udało się go uruchomić). Uruchom Docker Desktop, poczekaj, aż będzie gotowy, i kliknij ponownie „Utwórz lokalny SearXNG na tym komputerze”. Jeśli Docker był przed chwilą instalowany, najpierw uruchom ponownie komputer. Pliki są w {directory}.", { directory: result.directory });
  }
  if (result.error === "INSTALLED_RESTART_NEEDED") return t("Docker Desktop został zainstalowany. Uruchom ponownie komputer, a potem kliknij „Utwórz lokalny SearXNG na tym komputerze”.");
  if (result.error?.startsWith("INSTALLER_MISSING:")) {
    const tool = result.error.slice("INSTALLER_MISSING:".length);
    return t("Nie można zainstalować Dockera automatycznie: brak instalatora pakietów ({tool}). Zainstaluj Docker Desktop ze strony docker.com i kliknij ponownie „Utwórz lokalny SearXNG na tym komputerze”.", { tool: tool === "linux" ? t("Linux: zainstaluj Dockera menedżerem pakietów systemu") : tool });
  }
  if (result.error?.startsWith("INSTALL_FAILED")) return t("Instalacja Docker Desktop nie powiodła się ({error}). Zainstaluj go ze strony docker.com i kliknij ponownie „Utwórz lokalny SearXNG na tym komputerze”.", { error: result.error.slice("INSTALL_FAILED: ".length) });
  if (result.error === "NOT_ANSWERING") {
    return t("SearXNG uruchomiony, ale jeszcze nie odpowiada. Spróbuj ponownie za chwilę (pierwsze uruchomienie pobiera obraz).");
  }
  return t("Nie udało się uruchomić SearXNG ({error}). Pliki są w {directory}; uruchom ręcznie: {command}", {
    error: result.error ?? "",
    directory: result.directory,
    command: result.commands.join(" && ")
  });
}

function localBrowserText(result: LocalSearxngResult): string {
  if (result.reachable) return t("Przeglądarka działa na tym komputerze ({url}).", { url: result.url });
  if (result.error === "CONTAINER_ENGINE_MISSING" && result.platform === "linux") return t("Na serwerze nie ma Dockera ani Podmana. Kliknij „Zainstaluj Docker Engine i przeglądarkę” (wymaga uruchomienia serwera Lex Machina z uprawnieniami administratora albo sudo bez hasła) albo zainstaluj Docker Engine samodzielnie i uruchom: {command}", { command: result.commands.join(" && ") });
  if (result.error === "INSTALLED_RESTART_NEEDED" && result.platform === "linux") return t("Docker Engine został zainstalowany. Uruchom ponownie serwer Lex Machina (usługę), aby jego użytkownik dostał dostęp do Dockera, a potem kliknij ponownie „Zainstaluj przeglądarkę”.");
  if (result.error === "CONTAINER_ENGINE_MISSING") return t("Na tym komputerze nie ma Dockera ani Podmana. Kliknij „Zainstaluj Docker Desktop i przeglądarkę” albo zainstaluj Dockera samodzielnie i uruchom: {command}", { command: result.commands.join(" && ") });
  if (result.error === "CONTAINER_ENGINE_NOT_RUNNING") return t("Docker jest zainstalowany, ale nie działa. Uruchom Docker Desktop, poczekaj, aż będzie gotowy, i kliknij ponownie „Zainstaluj przeglądarkę”.");
  if (result.error === "INSTALLED_RESTART_NEEDED") return t("Docker Desktop został zainstalowany. Uruchom ponownie komputer, a potem kliknij „Zainstaluj przeglądarkę”.");
  if (result.error === "INSTALLER_MISSING:linux") return t("Serwer z systemem Linux: serwer Lex Machina nie ma uprawnień administratora ani sudo bez hasła, więc nie zainstaluje Dockera sam. Zainstaluj Docker Engine z wtyczką compose menedżerem pakietów systemu (np. sudo apt install docker.io docker-compose-v2), uruchom usługę (sudo systemctl enable --now docker) i kliknij ponownie „Zainstaluj przeglądarkę”. Polecenie uruchomienia przeglądarki: {command}", { command: result.commands.join(" && ") });
  if (result.error?.startsWith("INSTALLER_MISSING:")) return t("Nie można zainstalować Dockera automatycznie: brak instalatora pakietów ({tool}). Zainstaluj Docker Desktop ze strony docker.com i kliknij ponownie „Zainstaluj przeglądarkę”.", { tool: result.error.slice("INSTALLER_MISSING:".length) });
  if (result.error === "NOT_ANSWERING") return t("Przeglądarka uruchomiona, ale jeszcze nie odpowiada. Spróbuj ponownie za chwilę (pierwsze uruchomienie pobiera ok. 550 MB).");
  return t("Nie udało się uruchomić przeglądarki ({error}). Uruchom ręcznie: {command}", { error: result.error ?? "", command: result.commands.join(" && ") });
}

const SOURCE_ENGINE_NAMES: Record<string, string> = { google: "Google", bing: "Bing", brave: "Brave", qwant: "Qwant", mojeek: "Mojeek", duckduckgo: "DuckDuckGo", startpage: "Startpage", wikipedia: "Wikipedia" };

function engineRefusal(reason: string): string {
  if (/access denied|forbidden/iu.test(reason)) return t("odmowa dostępu");
  if (/captcha/iu.test(reason)) return t("weryfikacja CAPTCHA");
  if (/timeout/iu.test(reason)) return t("brak odpowiedzi w czasie");
  if (/too many|rate/iu.test(reason)) return t("limit zapytań");
  if (/ssl|certificate/iu.test(reason)) return t("błąd certyfikatu");
  return t("błąd");
}

/** "W SearXNG odpowiedziały: Brave (24), Bing (10) · odmówiły: Google (odmowa dostępu)". */
export function searxngEnginesLine(engines: NonNullable<SearchEngineScore["engines"]>): string {
  const name = (value: string) => SOURCE_ENGINE_NAMES[value] ?? value;
  const answered = engines.answered.map((item) => `${name(item.name)} (${item.results})`).join(", ");
  const refused = engines.refused.map((item) => `${name(item.name)} (${engineRefusal(item.reason)})`).join(", ");
  return [
    answered ? t("W SearXNG odpowiedziały: {engines}", { engines: answered }) : t("W SearXNG żadna wyszukiwarka nie dała wyników"),
    ...(refused ? [t("odmówiły: {engines}", { engines: refused })] : [])
  ].join(" · ");
}

function number(value: number): string {
  return value.toLocaleString(currentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function errorText(code: string | undefined, engine?: SearchEngineName): string {
  switch (code) {
    case "NOT_CONFIGURED":
      return engine === "searxng" ? t("brak adresu") : t("brak klucza");
    case "RATE_LIMITED":
      return engine === "gemini"
        ? t("Google odrzucił zapytania z powodu limitu, nie podając jego rodzaju; sprawdź limity projektu w Google AI Studio")
        : t("serwer odrzucił zapytania (limit)");
    case "QUOTA_MINUTE":
      return t("wyczerpany minutowy limit klucza Gemini mimo odczekania; spróbuj ponownie za kilka minut");
    case "BOT_CHECK":
      return t("serwer wymaga weryfikacji przeglądarki");
    case "JSON_FORMAT_DISABLED":
      return t("serwer nie udostępnia wyników w formacie JSON");
    case "QUOTA_DAILY":
      return t("wyczerpany dzienny darmowy limit klucza Gemini (odnawia się następnego dnia)");
    case "QUOTA_ZERO":
      return t("klucz Gemini nie ma darmowego limitu dla wyszukiwania Google; włącz płatności dla projektu w Google AI Studio");
    case "CREDITS_EXHAUSTED":
      return t("wyczerpany miesięczny limit planu darmowego");
    case "KEY_REJECTED":
      return t("klucz odrzucony");
    case "PROVIDER_ERROR":
      return t("dostawca nie wykonał wyszukiwania");
    case "TIMEOUT":
      return t("brak odpowiedzi w wyznaczonym czasie");
    case "LAW_SOURCE_VERIFICATION_REQUIRED:www.startpage.com":
      return t("potrzebne potwierdzenie w oknie Startpage (przycisk wyżej albo w czacie)");
    default:
      return code ?? "";
  }
}

/**
 * Internet search (Ustawienia): the SearXNG address and a comparison test run from this computer.
 * The test scores every engine 0-10 and the search tool then asks them best first.
 */
export function WebSearchSection({ admin }: { admin: boolean }) {
  const [settings, setSettings] = useState<WebSearchSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [busy, setBusy] = useState<"" | "test" | "save" | "searxng" | "docker" | "browser" | "browser-docker">("");
  const [browserReady, setBrowserReady] = useState<boolean | null>(null);
  const [browserMessage, setBrowserMessage] = useState("");
  const [browserEngineMissing, setBrowserEngineMissing] = useState(false);
  // The server's system: Linux installs the Docker Engine from its packages, not Docker Desktop.
  const [serverLinux, setServerLinux] = useState(false);
  const [error, setError] = useState("");
  const [localMessage, setLocalMessage] = useState("");
  const [engineMissing, setEngineMissing] = useState(false);
  const [open, setOpen] = useState(false);
  const [startpageWindow, setStartpageWindow] = useState(false);
  const [startpageMessage, setStartpageMessage] = useState("");
  const titleId = useId();


  // Sent here after the first model was chosen: the settings open with the recommendation.
  useEffect(() => {
    if (takeWebSearchSetupRequest()) setOpen(true);
    return onWebSearchSetupRequest(() => setOpen(true));
  }, []);

  useEffect(() => {
    void getWebSearchSettings()
      .then(setSettings)
      .catch((failure) => setError(failure instanceof ApiError ? failure.code : String(failure)));
  }, []);

  async function saveUrl(next: string): Promise<boolean> {
    setBusy("save");
    try {
      setSettings(await setSearxngUrl(next));
      setEditing(false);
      setError("");
      return true;
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
      return false;
    } finally {
      setBusy("");
    }
  }

  async function saveKey(next: string): Promise<boolean> {
    setBusy("save");
    try {
      setSettings(await setFirecrawlApiKey(next));
      setEditingKey(false);
      setError("");
      return true;
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
      return false;
    } finally {
      setBusy("");
    }
  }

  async function saveStartpage(change: () => Promise<WebSearchSettings>): Promise<void> {
    setBusy("save");
    try {
      setSettings(await change());
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy("");
    }
  }

  async function createLocalSearxng(install = false): Promise<void> {
    setBusy(install ? "docker" : "searxng");
    setLocalMessage("");
    try {
      const reply = await setupLocalSearxng(install);
      setEngineMissing(reply.local.error === "CONTAINER_ENGINE_MISSING");
      setServerLinux(reply.local.platform === "linux");
      setSettings(reply.settings);
      setLocalMessage(localSearxngText(reply.local));
      if (reply.local.reachable) void getLocalBrowser().then((state) => setBrowserReady(state.ready)).catch(() => undefined);
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    void getLocalBrowser()
      .then((state) => setBrowserReady(state.ready))
      .catch(() => setBrowserReady(null));
  }, []);

  async function installBrowser(install = false): Promise<void> {
    setBusy(install ? "browser-docker" : "browser");
    setBrowserMessage("");
    try {
      const reply = await setupLocalBrowser(install);
      setBrowserReady(reply.ready);
      setBrowserEngineMissing(reply.local.error === "CONTAINER_ENGINE_MISSING");
      setServerLinux(reply.local.platform === "linux");
      setBrowserMessage(localBrowserText(reply.local));
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy("");
    }
  }

  async function test(): Promise<void> {
    setBusy("test");
    try {
      setSettings(await runWebSearchTest());
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy("");
    }
  }

  if (!settings) return error ? <p className="field-error">{error}</p> : null;
  const order = settings.effectiveOrder.map((engine) => ENGINE_LABELS[engine]).join(" → ");
  const summary = settings.providerForced ? t("ustawione w konfiguracji serwera: {value}", { value: settings.providerForced }) : order;
  const best = settings.lastTest?.scores[0];
  const recommendLocal = localSearxngRecommended(admin, settings);
  return (
    <section className="core-law-updates">
      <Panel as="div" className="matter-compact-row">
        <span className="matter-compact-heading">
          <strong>
            {t("Wyszukiwarka internetowa")}
            <InfoTip>
              {t("Wyszukiwarka służy tylko do znajdowania tropów: każdy przepis i orzeczenie z wyników aplikacja sprawdza w źródle urzędowym (ELI, SN, NSA, SAOS). Test wysyła 8 pytań prawnych do każdej wyszukiwarki z tego komputera i ocenia je w skali 0–10: dostępność (3 pkt), źródła w pierwszej piątce (3 pkt: urzędowe w całości, darmowe artykuły i komentarze, także z serwisów komercyjnych, w 70%; płatne bazy za logowaniem się nie liczą), trafność (2 pkt), szybkość (2 pkt). Najlepsza jest pytana jako pierwsza.")}
            </InfoTip>
          </strong>
          <span className="matter-compact-count has-entries">
            {summary}
            {best ? ` · ${t("najlepsza w teście: {name} {score}/10", { name: ENGINE_LABELS[best.engine], score: number(best.score) })}` : ""}
            {recommendLocal ? ` · ${t("zalecane: lokalny SearXNG")}` : ""}
          </span>
        </span>
        <span className="matter-compact-actions">
          <Button
            type="button"
            aria-expanded={open}
            aria-controls={titleId}
            onClick={() => setOpen(!open)}
          >
            {open ? t("Zwiń") : t("Pokaż")}<span className="sr-only"> {t("Wyszukiwarka internetowa")}</span>
          </Button>
        </span>
        {error && !open ? <p className="chat-error matter-compact-error">{error}</p> : null}
      </Panel>
      <div id={titleId} hidden={!open}>
        {open && (
          <Panel as="div" className="settings-inline-details web-search-settings">
            <small>{t("Gemini + Google: wyszukiwanie Google przez Twój klucz Google z ustawień modeli; ponad darmowy limit płatne według cennika Google.")}</small>
            <small>{t("Claude i OpenAI: wyszukiwarka dostawcy przez Twój klucz z ustawień modeli; płatne według cennika dostawcy (opłata za wyszukiwanie i za tekst). Używane na końcu, gdy darmowe wyszukiwarki nic nie dadzą.")}</small>

            <label className="core-law-auto">
              <Checkbox
                checked={Boolean(settings.accountModelWebSearch)}
                disabled={!admin || Boolean(busy)}
                onChange={(event) => void saveStartpage(() => setAccountModelWebSearch(event.target.checked))}
              />
              <span>{t("Wyszukiwanie własne modelu z konta (Claude, ChatGPT, Grok)")}</span>
              <InfoTip label={t("Wyszukiwanie własne modelu z konta (Claude, ChatGPT, Grok)")}>
                {t("Model połączony przez konto (Claude, ChatGPT albo Grok) może sam wyszukiwać w internecie, a Claude i Grok także otwierać strony. Wyniki są tylko tropem: przepis i orzeczenie aplikacja sprawdza w źródle urzędowym. Każde zapytanie widać w postępie, zapytanie z symbolem danych sprawy jest odnotowane jako naruszenie zasady, a otwarte strony trafiają do źródeł pomocniczych do sprawdzenia.")}
              </InfoTip>
            </label>

            <label className="core-law-auto">
              <Checkbox
                checked={settings.modelBrowser !== false}
                disabled={!admin || Boolean(busy)}
                onChange={(event) => void saveStartpage(() => setModelBrowser(event.target.checked))}
              />
              <span>{t("Przeglądarka modelu")}</span>
              <InfoTip label={t("Przeglądarka modelu")}>
                {t("Model sam otwiera strony w przeglądarce na tym komputerze (ta sama co do czytania stron): klika, wpisuje frazę w wyszukiwarkę portalu sądu albo rejestru, wraca. Ma osobny profil, bez Twoich logowań; otwiera tylko publiczne strony https, nie wpisuje danych sprawy ani haseł i nie wysyła plików. Strona jest tylko tropem: przepis i orzeczenie aplikacja sprawdza w źródle urzędowym. Wymaga przeglądarki do czytania stron (niżej).")}
              </InfoTip>
            </label>

            <label className="core-law-auto">
              <Checkbox
                checked={settings.startpageSession}
                disabled={!admin || Boolean(busy)}
                onChange={(event) => void saveStartpage(() => setStartpageSession(event.target.checked))}
              />
              <span>{t("Startpage na Twojej sesji")}</span>
              <InfoTip>
                {t("Wyszukiwanie idzie przez startpage.com (wyniki Google) z sesji okna aplikacji, jak przy sn.pl. Przy pierwszym wyszukiwaniu i gdy Startpage znów poprosi o weryfikację, w czacie pojawi się przycisk otwierający okno Startpage: weryfikację przechodzisz Ty, okno zamyka się samo, a pytanie ponawia się z wynikami. Do tego czasu wyniki daje następna wyszukiwarka. Działa w aplikacji na tym komputerze, nie w trybie serwerowym. Regulamin Startpage może zakazywać zapytań automatycznych: włączasz to na własną odpowiedzialność.")}
              </InfoTip>
            </label>
            {settings.startpageSession ? (
              <div className="web-search-session-window">
                <span>
                  {settings.startpageSessionActive ? t("Sesja Startpage aktywna.") : t("Brak sesji Startpage: potwierdź w oknie Startpage, zanim wyszukiwarka zostanie użyta.")}
                </span>
                {startpageWindow ? (
                  <LawSourceVerification
                    verification={STARTPAGE_VERIFICATION}
                    autoStart={false}
                    onVerified={() => {
                      setStartpageWindow(false);
                      setStartpageMessage(t("Potwierdzone w oknie Startpage — sesja aktywna."));
                      void getWebSearchSettings().then(setSettings).catch(() => undefined);
                    }}
                  />
                ) : (
                  <Button type="button" disabled={Boolean(busy)} onClick={() => { setStartpageMessage(""); setStartpageWindow(true); }}>
                    {settings.startpageSessionActive ? t("Odnów sesję w oknie Startpage") : t("Potwierdź w oknie Startpage")}
                  </Button>
                )}
                {startpageMessage ? <small>{startpageMessage}</small> : null}
              </div>
            ) : null}
            {settings.startpageSession ? (
              <label className="core-law-auto web-search-keep">
                <Checkbox
                  checked={settings.startpageSessionKeep}
                  disabled={!admin || Boolean(busy)}
                  onChange={(event) => void saveStartpage(() => setStartpageSessionKeep(event.target.checked))}
                />
                <span>
                  {t("Pamiętaj sesję po ponownym uruchomieniu")}
                  {settings.startpageSessionKeep ? (
                    <small> · {settings.startpageSessionSaved ? t("sesja zapisana") : t("zapisze się po najbliższym potwierdzeniu w oknie Startpage")}</small>
                  ) : null}
                </span>
                <InfoTip>
                  {t("Bez tej opcji sesja Startpage trwa do 6 godzin i znika przy zamknięciu aplikacji. Z nią ciasteczka okna Startpage są zapisane zaszyfrowane na tym komputerze (najwyżej 30 dni) i okno nie pojawia się po każdym uruchomieniu. Gdy Startpage znów poprosi o weryfikację, zapis jest usuwany, a okno wraca. Wyłączenie opcji usuwa zapisaną sesję.")}
                </InfoTip>
              </label>
            ) : null}

            <div className="web-search-url">
              <span>{t("Adres SearXNG:")}</span>
              {editing ? (
                <InlineEdit
                  value={settings.searxngUrl}
                  label={t("Adres SearXNG")}
                  placeholder={SEARXNG_EXAMPLE}
                  maxLength={300}
                  onCancel={() => setEditing(false)}
                  onSave={saveUrl}
                />
              ) : (
                <>
                  <code>{settings.searxngUrl || t("nie ustawiono")}</code>
                  {admin && !settings.searxngUrlForced ? (
                    <Button variant="custom"
                      type="button"
                      className="matter-title-pencil"
                      title={t("Zmień adres SearXNG")}
                      aria-label={t("Zmień adres SearXNG")}
                      disabled={Boolean(busy)}
                      onClick={() => setEditing(true)}
                    >
                      <PencilIcon />
                    </Button>
                  ) : null}
                  {admin && settings.searxngUrl && !settings.searxngUrlForced ? (
                    <Button type="button" disabled={Boolean(busy)} onClick={() => void saveUrl("")}>
                      {t("Usuń adres")}
                    </Button>
                  ) : null}
                </>
              )}
              <InfoTip>
                {t("Publiczne serwery SearXNG zwykle odrzucają zapytania aplikacji (limit, weryfikacja przeglądarki). Pewnie działa własny SearXNG na tym komputerze lub w kancelarii, z włączonym formatem JSON (search.formats: json w settings.yml).")}
              </InfoTip>
            </div>
            {admin && !settings.searxngUrlForced ? (
              <div className="web-search-local">
                {recommendLocal ? (
                  <p className="web-search-recommendation" role="note">
                    <strong>{t("Zalecane:")}</strong>{" "}
                    {t("utwórz SearXNG na tym komputerze. W teście wyszukiwarek wypadł najlepiej (najwięcej źródeł urzędowych, najszybszy), działa lokalnie, bez klucza i bez weryfikacji przeglądarki, i uruchamia się razem z aplikacją. Po utworzeniu uruchom test: najlepsza wyszukiwarka jest pytana w czacie jako pierwsza.")}
                  </p>
                ) : null}
                <Button variant={recommendLocal ? "primary" : "secondary"} type="button" disabled={Boolean(busy)} onClick={() => void createLocalSearxng()}>
                  {busy === "searxng" ? t("Tworzenie lokalnego SearXNG… (pierwsze uruchomienie do kilku minut)") : t("Utwórz lokalny SearXNG na tym komputerze")}
                </Button>
                <InfoTip>
                  {t("Aplikacja zapisuje konfigurację SearXNG (format JSON włączony, tylko adres 127.0.0.1) i uruchamia ją w Dockerze albo Podmanie, jeśli są zainstalowane. Gdy wyszukiwarka odpowie, adres ustawia się sam. Bez Dockera i Podmana dostajesz gotowe pliki i polecenie do uruchomienia.")}
                </InfoTip>
                {localMessage ? <small>{localMessage}</small> : null}
                {engineMissing ? (
                  <>
                    <Button type="button" disabled={Boolean(busy)} onClick={() => void createLocalSearxng(true)}>
                      {serverLinux
                        ? busy === "docker" ? t("Instalowanie Docker Engine… (do kilkunastu minut)") : t("Zainstaluj Docker Engine i uruchom SearXNG")
                        : busy === "docker" ? t("Instalowanie Docker Desktop… (do kilkudziesięciu minut; system poprosi o zgodę administratora)") : t("Zainstaluj Docker Desktop i uruchom SearXNG")}
                    </Button>
                    <InfoTip>{serverLinux ? t("Serwer z systemem Linux: Docker Engine z pakietów systemu (apt: docker.io i docker-compose-v2; dnf: Podman z podman-compose). Instalacja wymaga, by serwer Lex Machina działał z uprawnieniami administratora albo miał sudo bez hasła; inaczej dostaniesz polecenia do wykonania.") : t("Instalacja: Windows przez winget, macOS przez Homebrew; system poprosi o zgodę administratora, a po instalacji może być potrzebne ponowne uruchomienie komputera. Docker Desktop jest bezpłatny dla małych firm (do 250 pracowników i do 10 mln USD rocznego przychodu); większa kancelaria potrzebuje płatnej subskrypcji Docker.")}</InfoTip>
                  </>
                ) : null}
              </div>
            ) : null}

            <div className="web-search-url web-search-browser">
              <span>{t("Przeglądarka do czytania stron:")}</span>
              <code>{browserReady === null ? t("nie sprawdzono") : browserReady ? t("działa") : t("brak")}</code>
              {admin && browserReady === false && !browserEngineMissing ? (
                <Button type="button" disabled={Boolean(busy)} onClick={() => void installBrowser()}>
                  {busy === "browser" ? t("Instalowanie przeglądarki… (pierwsze uruchomienie do kilku minut)") : t("Zainstaluj przeglądarkę")}
                </Button>
              ) : null}
              {admin && browserEngineMissing ? (
                <Button type="button" disabled={Boolean(busy)} onClick={() => void installBrowser(true)}>
                  {serverLinux
                    ? busy === "browser-docker" ? t("Instalowanie Docker Engine… (do kilkunastu minut)") : t("Zainstaluj Docker Engine i przeglądarkę")
                    : busy === "browser-docker" ? t("Instalowanie Docker Desktop… (do kilkudziesięciu minut; system poprosi o zgodę administratora)") : t("Zainstaluj Docker Desktop i przeglądarkę")}
                </Button>
              ) : null}
              <InfoTip>
                {t("Chromium działający w Dockerze na tym komputerze (tylko adres 127.0.0.1, ok. 550 MB). Aplikacja czyta nim strony budowane skryptami i strony z prostą weryfikacją przeglądarki (portale sądów, Eureka), niezależnie od wybranej wyszukiwarki. Lokalny SearXNG instaluje ją sam; tutaj można ją doinstalować bez SearXNG. Bez Dockera aplikacja może go zainstalować.")}
              </InfoTip>
              {browserMessage ? <small>{browserMessage}</small> : null}
            </div>

            <div className="web-search-url">
              <span>{t("Klucz Firecrawl:")}</span>
              {editingKey ? (
                <InlineEdit
                  value=""
                  label={t("Klucz Firecrawl")}
                  placeholder={FIRECRAWL_EXAMPLE}
                  maxLength={220}
                  onCancel={() => setEditingKey(false)}
                  onSave={saveKey}
                />
              ) : (
                <>
                  <code>{settings.firecrawlConfigured ? t("zapisany (zaszyfrowany)") : t("nie ustawiono")}</code>
                  {admin && !settings.firecrawlKeyForced ? (
                    <Button variant="custom"
                      type="button"
                      className="matter-title-pencil"
                      title={t("Zmień klucz Firecrawl")}
                      aria-label={t("Zmień klucz Firecrawl")}
                      disabled={Boolean(busy)}
                      onClick={() => setEditingKey(true)}
                    >
                      <PencilIcon />
                    </Button>
                  ) : null}
                  {admin && settings.firecrawlConfigured && !settings.firecrawlKeyForced ? (
                    <Button type="button" disabled={Boolean(busy)} onClick={() => void saveKey("")}>
                      {t("Usuń klucz")}
                    </Button>
                  ) : null}
                </>
              )}
              <InfoTip>
                {t("Firecrawl to płatna usługa z planem darmowym (1000 kredytów miesięcznie, wyszukiwanie: 2 kredyty za 10 wyników, ok. 500 wyszukiwań). Klucz zakładasz na firecrawl.dev; aplikacja przechowuje go zaszyfrowany i wysyła tylko ogólne frazy, nigdy dane sprawy. Po wyczerpaniu limitu aplikacja korzysta z kolejnej wyszukiwarki.")}
              </InfoTip>
            </div>

            {settings.lastTest ? (
              <div className="web-search-scores">
                <small>{t("Wynik testu z {date}", { date: new Date(settings.lastTest.testedAt).toLocaleString(currentLocale()) })}</small>
                <ol>
                  {settings.lastTest.scores.map((item) => (
                    <li key={item.engine}>
                      <span className="web-search-score-head">
                        <strong>{ENGINE_LABELS[item.engine]}</strong>
                        <strong>{number(item.score)}/10</strong>
                      </span>
                      <small>
                        {t("Odpowiedzi")}: {t("{answered} z {queries}", { answered: item.answered, queries: item.queries })}
                        {" · "}{t("Źródła urzędowe")}: {item.officialSources}%
                        {" · "}{t("Darmowe źródła")}: {item.freeSources ?? 0}%
                        {" · "}{t("Trafność")}: {item.relevance}%
                        {" · "}{t("Czas (mediana)")}: {item.medianMs === null ? "—" : t("{value} s", { value: number(item.medianMs / 1000) })}
                      </small>
                      {item.error && item.answered < item.queries ? <small className="web-search-score-error">{errorText(item.error, item.engine)}</small> : null}
                      {item.engines ? <small>{searxngEnginesLine(item.engines)}</small> : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <small>{t("Test nie był jeszcze uruchomiony.")}</small>
            )}

            {admin ? (
              <Button type="button" disabled={Boolean(busy) || Boolean(settings.providerForced)} onClick={() => void test()}>
                {busy === "test" ? t("Testowanie wyszukiwarek… (do 2 minut)") : t("Uruchom test wyszukiwarek")}
              </Button>
            ) : (
              <small>{t("Zmienia administrator.")}</small>
            )}
            {error ? <p className="field-error">{error}</p> : null}
          </Panel>
        )}
      </div>
    </section>
  );
}
