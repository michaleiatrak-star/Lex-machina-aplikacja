import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Panel } from "../../ui/layout/Panel";
import { PageHeader } from "../../ui/layout/PageHeader";
import { Checkbox, TextInput, NativeInput, Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { UserAccountDialog } from "./UserAccountDialog.js";
import {
  ApiError,
  assignServerPlan,
  clearServerProviderKey,
  deleteServerPlan,
  getServerSettings,
  listLiveTurns,
  listServerAccounts,
  listServerPlans,
  listServerProviderKeys,
  saveServerPlan,
  sendServerTestMail,
  setServerAccountStatus,
  setServerModeEnabled,
  setServerBrowserProtocol,
  setServerNetworkAccess,
  setServerProviderKey,
  updateServerSettings,
  type BrowserProtocol,
  type LiveTurn,
  type NetworkAccess,
  type ProviderId,
  type ServerAccount,
  type ServerPlan,
  type ServerProviderKey,
  type ServerSettings
} from "../../api.js";

const PROVIDERS: Array<[ProviderId, string]> = [
  ["openai", "OpenAI"],
  ["anthropic", t("Anthropic")],
  ["xai", "xAI"],
  ["google", "Google"],
  ["deepseek", "DeepSeek"]
];

const STAGES: Record<string, string> = {
  PREPARE: "przygotowanie",
  ROUTING: "routing",
  SKILLS: "skille",
  MODEL: "model",
  VERIFY: "weryfikacja",
  RESTORE: "przywracanie danych"
};

function failureText(failure: unknown): string {
  if (!(failure instanceof ApiError)) return t("Brak połączenia z usługą aplikacji.");
  const known: Record<string, string> = {
    AUTHORIZATION_DENIED: t("Brak uprawnień administratora."),
    SERVER_MODE_FORCED: t("Tryb jest ustalony zmienną LEX_SERVER_MODE_FORCE i nie można go zmienić tutaj."),
    NETWORK_ACCESS_FORCED: t("Dostęp jest ustalony w konfiguracji serwera (zmienna LEX_NETWORK_ACCESS_FORCE) i nie można go zmienić tutaj."),
    INVALID_SMTP_SETTINGS: t("Nieprawidłowe ustawienia SMTP."),
    INVALID_PUBLIC_BASE_URL: t("Nieprawidłowy adres aplikacji (https://…)."),
    MAIL_NOT_CONFIGURED: t("Uzupełnij serwer SMTP, nadawcę i adres aplikacji."),
    MAIL_DELIVERY_FAILED: t("Serwer SMTP odrzucił wiadomość albo jest nieosiągalny."),
    INVALID_PLAN: t("Nieprawidłowy plan (nazwa, limit tokenów)."),
    PLAN_NAME_EXISTS: t("Plan o tej nazwie już istnieje."),
    PLAN_IN_USE: t("Plan jest przypisany do kont albo jest planem domyślnym."),
    INVALID_PROVIDER_API_KEY: t("Nieprawidłowy klucz API."),
    INVALID_GLOBAL_TOKEN_LIMIT: t("Limit globalny musi być liczbą całkowitą (0 lub puste: bez limitu)."),
    ADMIN_HAS_NO_PLAN: t("Administrator nie podlega planom."),
    USER_STATUS_CONFLICT: t("Nie można zmienić statusu konta administratora."),
    SERVER_MODE_REQUIRED: t("Dostęp z sieci wymaga włączonego trybu serwerowego."),
    NETWORK_CHANGE_LOCAL_ONLY: t("Dostęp z sieci zmienia się tylko na komputerze serwera (http://127.0.0.1)."),
    HTTPS_REQUIRED_FOR_NETWORK: t("Dostęp z sieci działa tylko z HTTPS."),
    TEMPORARY_ADMIN_PASSWORD: t("Najpierw zmień tymczasowe hasło administratora (admin/admin)."),
    PUBLIC_URL_REQUIRED: t("Dostęp z internetu wymaga adresu aplikacji zaczynającego się od https:// (pole „Adres aplikacji” niżej)."),
    PROXY_REQUIRED: t("W dostępie z internetu strona działa tylko przez serwer pośredniczący, pod adresem aplikacji."),
    BROWSER_ACCESS_UNAVAILABLE: t("Strona aplikacji nie nasłuchuje (port zajęty albo wyłączony).")
  };
  return known[failure.code] ?? failure.code;
}

function tokens(value: number): string {
  return value.toLocaleString(currentLocale());
}

type PlanDraft = { planId: string | null; name: string; limit: string; providers: ProviderId[]; external: string };

const EMPTY_PLAN: PlanDraft = { planId: null, name: "", limit: "", providers: ["openai", "anthropic", "xai", "google"], external: "" };

/** Administrator: włączenie trybu serwerowego, SMTP, klucze API, limit globalny, plany, konta i podgląd tur na żywo. */
export function ServerAdminPanel({ onModeChanged, currentUserId = "" }: { onModeChanged?: (enabled: boolean) => void; currentUserId?: string }) {
  // Account dialog opened by clicking the account's login.
  const accountOpener = useRef<HTMLButtonElement>(null);
  const accountsTitle = useRef<HTMLHeadingElement>(null);
  const [openUserId, setOpenUserId] = useState<string | null>(null);
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [plans, setPlans] = useState<ServerPlan[]>([]);
  const [accounts, setAccounts] = useState<ServerAccount[]>([]);
  const [turns, setTurns] = useState<LiveTurn[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [smtp, setSmtp] = useState({ host: "", port: "587", secure: false, user: "", from: "", password: "" });
  const [testTo, setTestTo] = useState("");
  const [plan, setPlan] = useState<PlanDraft>(EMPTY_PLAN);
  const [providerKeys, setProviderKeys] = useState<ServerProviderKey[]>([]);
  const [keyInputs, setKeyInputs] = useState<Partial<Record<ProviderId, string>>>({});
  const [globalLimit, setGlobalLimit] = useState("");

  async function refresh(): Promise<void> {
    const current = await getServerSettings();
    setSettings(current);
    setBaseUrl(current.publicBaseUrl);
    setGlobalLimit(current.globalMonthlyTokenLimit === null ? "" : String(current.globalMonthlyTokenLimit));
    if (current.smtp) {
      setSmtp({ host: current.smtp.host, port: String(current.smtp.port), secure: current.smtp.secure, user: current.smtp.user, from: current.smtp.from, password: "" });
    }
    const [planList, accountList, keyList] = await Promise.all([listServerPlans(), listServerAccounts(), listServerProviderKeys()]);
    setPlans(planList);
    setAccounts(accountList);
    setProviderKeys(keyList);
  }

  useEffect(() => {
    void refresh().catch((failure: unknown) => setError(failureText(failure)));
  }, []);

  // Podgląd tur: same metadane (konto, sprawa, skill, etap, tokeny), co 3 sekundy.
  useEffect(() => {
    if (!settings?.serverMode) return;
    let cancelled = false;
    const poll = () =>
      void listLiveTurns()
        .then((items) => {
          if (!cancelled) setTurns(items);
        })
        .catch(() => undefined);
    poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [settings?.serverMode]);

  async function run(work: () => Promise<unknown>, done: string): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      await refresh();
      setMessage(done);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!settings) {
    return (
      <Panel as="article">
        <p className="eyebrow">{t("Tryb serwerowy")}</p>
        {error ? <div className="alert alert-error">{error}</div> : <p>{t("Wczytywanie…")}</p>}
      </Panel>
    );
  }

  return (
    <section className="admin-users-panel">
      <div>
        <PageHeader
          as="h2"
          variant="plain"
          title={t("Tryb serwerowy")}
          description={
            t("W trybie serwerowym ukryte są funkcje działające na komputerze (logowanie kontem dostawcy przez klienta CLI, instalacja modeli lokalnych, aktualizacje aplikacji, zapis do folderu Pobrane). Dochodzi rejestracja e-mailem, plany z limitem tokenów oraz globalne klucze API i globalny limit tokenów ustawiane przez administratora. Płatności nie są obsługiwane.")
          }
        />
        <label className="chat-settings-channel-option">
          <Checkbox
            checked={settings.serverMode}
            disabled={busy || settings.forced}
            onChange={(event) => {
              const enabled = event.target.checked;
              void run(async () => {
                await setServerModeEnabled(enabled);
                onModeChanged?.(enabled);
              }, enabled ? t("Tryb serwerowy włączony.") : t("Tryb serwerowy wyłączony."));
            }}
          />
          {t("Tryb serwerowy")} {settings.forced ? t("(ustalony przez LEX_SERVER_MODE_FORCE)") : ""}
        </label>
      </div>

      <div>
        <h3>{t("Dostęp przez przeglądarkę")}</h3>
        <p className="field-help">
          {settings.browser?.state === "LISTENING"
            ? `Aplikacja: ${settings.browser.addresses.join(", ")}.`
            : t("Strona aplikacji nie nasłuchuje{value}.", { value: settings.browser?.error ? ` (${settings.browser.error})` : "" })}
        </p>
        <fieldset className="server-access-group" disabled={busy || settings.browser?.state !== "LISTENING"}>
          <legend>{t("Skąd można się łączyć")}</legend>
          {settings.networkForced ? <p className="rag-location-size">{t("Dostęp ustalono w konfiguracji serwera (zmienna LEX_NETWORK_ACCESS_FORCE).")}</p> : null}
          {(
            [
              ["LOCAL", t("Lokalny (domyślny)"), t("Tylko z tego komputera (127.0.0.1). Połączenia z sieci są odrzucane.")],
              [
                "NETWORK",
                t("Z sieci"),
                t("Także z innych komputerów, tylko przez HTTPS: adresy IP serwera i nazwy wskazane przez administratora, ta sama strona, bez funkcji komputera serwera, limit logowań. Wymaga trybu serwerowego.")
              ],
              [
                "PROXY",
                t("Z internetu (przez serwer pośredniczący)"),
                t("Dla usługi w internecie: serwer pośredniczący na tym komputerze (np. Caddy albo nginx) ma certyfikat dla adresu aplikacji i przekazuje ruch na {address} z nagłówkami Host, X-Forwarded-For i X-Forwarded-Proto. Aplikacja odpowiada tylko pod adresem aplikacji, bez funkcji komputera serwera, z limitem logowań dla każdej osoby. Wymaga trybu serwerowego i adresu aplikacji https://.", {
                  // Plain HTTP on this computer also when the page is HTTPS: the server in front holds the certificate.
                  address: `http://127.0.0.1:${settings.browser?.port ?? 4317}`
                })
              ]
            ] as Array<[NetworkAccess, string, string]>
          ).map(([mode, label, help]) => (
            <label key={mode} className="chat-settings-channel-option">
              <NativeInput
                type="radio"
                name="lex-network-access"
                checked={settings.networkAccess === mode}
                disabled={Boolean(settings.networkForced) || (mode !== "LOCAL" && !settings.serverMode)}
                onChange={() => {
                  void run(async () => {
                    await setServerNetworkAccess(mode);
                    // Serwer nasłuchuje od nowa; chwila na zamknięcie połączeń.
                    await new Promise((resolve) => window.setTimeout(resolve, 600));
                  }, mode === "NETWORK" ? t("Dostęp z sieci włączony.") : mode === "PROXY" ? t("Dostęp z internetu przez serwer pośredniczący włączony.") : t("Dostęp tylko z tego komputera."));
                }}
              />
              <span>
                <strong>{label}</strong> — {help}
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className="server-access-group" disabled={busy || settings.browser?.state !== "LISTENING"}>
          <legend>{t("Szyfrowanie połączenia")}</legend>
          {(
            [
              ["HTTPS", t("HTTPS (domyślny)"), t("Połączenie szyfrowane. Wpisany adres http:// przechodzi na https://.")],
              ["HTTP", "HTTP", t("Bez szyfrowania; tylko dostęp lokalny albo za serwerem pośredniczącym z HTTPS.")]
            ] as Array<[BrowserProtocol, string, string]>
          ).map(([protocol, label, help]) => (
            <label key={protocol} className="chat-settings-channel-option">
              <NativeInput
                type="radio"
                name="lex-browser-protocol"
                checked={settings.browserProtocol === protocol}
                disabled={protocol === "HTTP" && settings.networkAccess === "NETWORK"}
                onChange={() => {
                  void run(async () => {
                    await setServerBrowserProtocol(protocol);
                    await new Promise((resolve) => window.setTimeout(resolve, 600));
                    // Strona otwarta pod innym protokołem przechodzi na nowy adres.
                    const target = protocol === "HTTPS" ? "https:" : "http:";
                    if (window.location.protocol !== target) {
                      window.location.href = `${target}//${window.location.host}${window.location.pathname}`;
                    }
                  }, protocol === "HTTPS" ? t("HTTPS włączone.") : t("HTTP włączone."));
                }}
              />
              <span>
                <strong>{label}</strong> — {help}
              </span>
            </label>
          ))}
        </fieldset>
        {settings.browser?.certificate && (
          <p className="field-help">
            {t("Certyfikat")} {settings.browser.certificate.custom ? "kancelarii" : t("aplikacji (przeglądarka ostrzega, dopóki nie dodasz go do zaufanych)")}{t(", ważny do")} {settings.browser.certificate.validTo.slice(0, 10)}{t(", dla:")} {settings.browser.certificate.names.join(", ")}{t(". Odcisk SHA-256:")} <code>{settings.browser.certificate.fingerprint256}</code>.{" "}
            <a href="/lex-certificate.crt" download="lex-machina.crt">{t("Pobierz certyfikat")}</a>{t(". Własny certyfikat: pliki custom.crt i custom.key w katalogu danych server/tls albo zmienne LEX_TLS_CERT i LEX_TLS_KEY.")}
          </p>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert">{message}</div>}

      <div>
        <h3>{t("Poczta (SMTP)")}</h3>
        <p className="field-help">
          {t("Bez skonfigurowanej poczty rejestracja i reset hasła są niedostępne. Hasło SMTP jest szyfrowane i nie wraca do przeglądarki.")}
        </p>
        <div className="admin-user-create">
          <label>
            {t("Adres aplikacji (do linków w wiadomościach)")}
            <TextInput value={baseUrl} placeholder={t("https://kancelaria.example.pl")} onChange={(event) => setBaseUrl(event.target.value)} />
          </label>
          <label>
            {t("Serwer SMTP")}
            <TextInput value={smtp.host} onChange={(event) => setSmtp({ ...smtp, host: event.target.value })} />
          </label>
          <label>
            {t("Port")}
            <TextInput value={smtp.port} inputMode="numeric" onChange={(event) => setSmtp({ ...smtp, port: event.target.value })} />
          </label>
          <label className="chat-settings-channel-option">
            <Checkbox checked={smtp.secure} onChange={(event) => setSmtp({ ...smtp, secure: event.target.checked })} />
            {t("TLS od początku połączenia (port 465); bez zaznaczenia STARTTLS")}
          </label>
          <label>
            {t("Użytkownik")}
            <TextInput value={smtp.user} autoComplete="off" onChange={(event) => setSmtp({ ...smtp, user: event.target.value })} />
          </label>
          <label>
            {t("Hasło (")}{settings.smtp?.passwordSet ? "ustawione" : "nieustawione"})
            <TextInput
              type="password"
              value={smtp.password}
              autoComplete="new-password"
              placeholder={settings.smtp?.passwordSet ? t("pozostaw puste, aby nie zmieniać") : ""}
              onChange={(event) => setSmtp({ ...smtp, password: event.target.value })}
            />
          </label>
          <label>
            {t("Nadawca (adres e-mail)")}
            <TextInput value={smtp.from} onChange={(event) => setSmtp({ ...smtp, from: event.target.value })} />
          </label>
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  updateServerSettings({
                    publicBaseUrl: baseUrl,
                    ...(smtp.host
                      ? {
                          smtp: {
                            host: smtp.host.trim(),
                            port: Number(smtp.port),
                            secure: smtp.secure,
                            user: smtp.user.trim(),
                            from: smtp.from.trim(),
                            ...(smtp.password ? { password: smtp.password } : {})
                          }
                        }
                      : {})
                  }),
                "Zapisano ustawienia poczty."
              )
            }
          >
            {t("Zapisz")}
          </Button>
        </div>
        <div className="admin-user-create">
          <label>
            {t("Wyślij wiadomość testową na adres")}
            <TextInput value={testTo} onChange={(event) => setTestTo(event.target.value)} />
          </label>
          <Button type="button" disabled={busy || !testTo.trim()} onClick={() => void run(() => sendServerTestMail(testTo.trim()), t("Wiadomość testowa wysłana."))}>
            {t("Wyślij test")}
          </Button>
        </div>
      </div>

      <div>
        <h3>{t("Klucze API dostawców")}</h3>
        <p className="field-help">
          {t("Jeden klucz na dostawcę dla wszystkich kont. Klucz jest szyfrowany kluczem serwera i nie wraca do przeglądarki; widać tylko, czy jest ustawiony. Bez klucza używany jest klucz ze zmiennej środowiskowej serwera, jeśli jest.")}
        </p>
        <div className="admin-users-list">
          {PROVIDERS.map(([id, label]) => {
            const stored = providerKeys.find((item) => item.provider === id);
            return (
              <article key={id} className="admin-user-row">
                <div>
                  <strong>{label}</strong>
                  <span>
                    {stored?.configured
                      ? `klucz ustawiony${stored.updatedAt ? ` (${new Date(stored.updatedAt).toLocaleString(currentLocale())})` : ""}`
                      : "klucz nieustawiony"}
                  </span>
                </div>
                <div className="admin-user-actions">
                  <TextInput
                    type="password"
                    autoComplete="off"
                    aria-label={`Klucz API ${label}`}
                    placeholder={stored?.configured ? t("nowy klucz zastąpi obecny") : t("Wklej klucz API")}
                    value={keyInputs[id] ?? ""}
                    onChange={(event) => setKeyInputs({ ...keyInputs, [id]: event.target.value })}
                  />
                  <Button
                    type="button"
                    disabled={busy || !(keyInputs[id] ?? "").trim()}
                    onClick={() =>
                      void run(async () => {
                        await setServerProviderKey(id, (keyInputs[id] ?? "").trim());
                        setKeyInputs({ ...keyInputs, [id]: "" });
                      }, `Zapisano klucz ${label}.`)
                    }
                  >
                    {t("Zapisz")}
                  </Button>
                  {stored?.configured && (
                    <Button variant="custom" type="button" className="danger-button" disabled={busy} onClick={() => void run(() => clearServerProviderKey(id), t("Usunięto klucz {label}.", { label: label }))}>
                      {t("Usuń")}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <div>
        <h3>{t("Limit globalny")}</h3>
        <p className="field-help">
          {t("Suma tokenów wejścia i wyjścia wszystkich kont w miesiącu kalendarzowym (UTC). Sprawdzany przed każdym wywołaniem modelu razem z limitem planu. 0 albo puste: bez limitu globalnego.")}
        </p>
        <p>
          {t("Zużycie w")} {settings.month}: <strong>{tokens(settings.globalUsage.inputTokens + settings.globalUsage.outputTokens)}</strong>
          {settings.globalMonthlyTokenLimit !== null ? t(" z {globalMonthlyTokenLimit}", { globalMonthlyTokenLimit: tokens(settings.globalMonthlyTokenLimit) }) : " (bez limitu)"} {t("tokenów")}
        </p>
        <div className="admin-user-create">
          <label>
            {t("Limit tokenów miesięcznie (wszystkie konta)")}
            <TextInput value={globalLimit} inputMode="numeric" onChange={(event) => setGlobalLimit(event.target.value)} />
          </label>
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () => updateServerSettings({ globalMonthlyTokenLimit: globalLimit.trim() ? Number(globalLimit.trim()) : null }),
                "Zapisano limit globalny."
              )
            }
          >
            {t("Zapisz limit")}
          </Button>
        </div>
      </div>

      <div>
        <h3>{t("Plany")}</h3>
        <p className="field-help">
          {t("Limit to suma tokenów wejścia i wyjścia w miesiącu kalendarzowym (UTC). Konto bez planu korzysta z planu domyślnego; bez niego (poza administratorem) model nie jest dostępny.")}
        </p>
        <ChoiceSelect
          label={t("Plan domyślny nowych kont")}
           value={settings.defaultPlanId ?? ""}
           disabled={busy}
           options={[{ value: "", label: t("(brak)") }, ...plans.map((item) => ({ value: item.planId, label: item.name }))]}
           onValueChange={(value) => void run(() => updateServerSettings({ defaultPlanId: value || null }), t("Zapisano plan domyślny."))}
        />
        <div className="admin-users-list">
          {plans.map((item) => (
            <article key={item.planId} className="admin-user-row">
              <div>
                <strong>{item.name}</strong>
                <span>
                  {item.monthlyTokenLimit === null ? "bez limitu" : t("{monthlyTokenLimit} tokenów / mies.", { monthlyTokenLimit: tokens(item.monthlyTokenLimit) })} ·{" "}
                  {item.allowedProviders.join(", ") || t("brak dostawców")}
                </span>
              </div>
              <div className="admin-user-actions">
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setPlan({
                      planId: item.planId,
                      name: item.name,
                      limit: item.monthlyTokenLimit === null ? "" : String(item.monthlyTokenLimit),
                      providers: item.allowedProviders,
                      external: item.externalSubscriptionId ?? ""
                    })
                  }
                >
                  {t("Edytuj")}
                </Button>
                <Button variant="custom" type="button" className="danger-button" disabled={busy} onClick={() => void run(() => deleteServerPlan(item.planId), t("Plan usunięty."))}>
                  {t("Usuń")}
                </Button>
              </div>
            </article>
          ))}
        </div>
        <div className="admin-user-create">
          <label>
            {t("Nazwa planu")}
            <TextInput value={plan.name} maxLength={80} onChange={(event) => setPlan({ ...plan, name: event.target.value })} />
          </label>
          <label>
            {t("Limit tokenów miesięcznie (puste: bez limitu)")}
            <TextInput value={plan.limit} inputMode="numeric" onChange={(event) => setPlan({ ...plan, limit: event.target.value })} />
          </label>
          <fieldset className="chat-settings-channel">
            <legend>{t("Dozwoleni dostawcy")}</legend>
            {PROVIDERS.map(([id, label]) => (
              <label key={id} className="chat-settings-channel-option">
                <Checkbox
                  checked={plan.providers.includes(id)}
                  onChange={(event) =>
                    setPlan({ ...plan, providers: event.target.checked ? [...plan.providers, id] : plan.providers.filter((item) => item !== id) })
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label>
            {t("Identyfikator subskrypcji zewnętrznej (opcjonalnie, bez płatności)")}
            <TextInput value={plan.external} maxLength={200} onChange={(event) => setPlan({ ...plan, external: event.target.value })} />
          </label>
          <Button
            type="button"
            disabled={busy || !plan.name.trim()}
            onClick={() =>
              void run(async () => {
                await saveServerPlan(plan.planId, {
                  name: plan.name.trim(),
                  monthlyTokenLimit: plan.limit.trim() ? Number(plan.limit.trim()) : null,
                  allowedProviders: plan.providers,
                  externalSubscriptionId: plan.external.trim() || null
                });
                setPlan(EMPTY_PLAN);
              }, plan.planId ? "Plan zapisany." : "Plan dodany.")
            }
          >
            {plan.planId ? t("Zapisz plan") : t("Dodaj plan")}
          </Button>
          {plan.planId && (
            <Button type="button" disabled={busy} onClick={() => setPlan(EMPTY_PLAN)}>
              {t("Anuluj edycję")}
            </Button>
          )}
        </div>
      </div>

      <div>
        <h3 ref={accountsTitle} tabIndex={-1}>{t("Konta")}</h3>
        <div className="admin-users-list settings-admin-user-list" hidden={accounts.some((account) => account.userId === openUserId)}>
          {accounts.map((account) => (
            <article key={account.userId} className="admin-user-row">
              <div>
                <Button variant="custom" type="button" className="admin-user-name" title={t("Ustawienia konta")} onClick={(event) => {
                  accountOpener.current = event.currentTarget;
                  setError("");
                  setMessage("");
                  setOpenUserId(account.userId);
                }}>
                  {account.loginName}
                </Button>
                <span>
                  {account.appRole} · {account.status === "ACTIVE" ? "aktywne" : "wyłączone"} ·{" "}
                  {account.emailVerified ? "e-mail potwierdzony" : "konto lokalne"} {t("· plan:")} {account.appRole === "ADMIN" ? t("bez ograniczeń planu") : account.planName ?? "brak"} {t("· w tym miesiącu:")}{" "}
                  {tokens(account.usage.inputTokens + account.usage.outputTokens)}
                  {account.monthlyTokenLimit !== null ? ` / ${tokens(account.monthlyTokenLimit)}` : ""} {t("tokenów")}
                </span>
              </div>
              <div className="admin-user-actions">
                {account.appRole !== "ADMIN" && (
                <ChoiceSelect
                  label={`Plan konta ${account.loginName}`}
                   hideLabel
                   value={account.planId ?? ""}
                   disabled={busy}
                   options={[{ value: "", label: t("(plan domyślny)") }, ...plans.map((item) => ({ value: item.planId, label: item.name }))]}
                   onValueChange={(value) => void run(() => assignServerPlan(account.userId, value || null), "Plan konta zmieniony.")}
                />
                )}
                {account.appRole === "USER" && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => setServerAccountStatus(account.userId, account.status === "ACTIVE" ? "DISABLED" : "ACTIVE"),
                        account.status === "ACTIVE" ? t("Konto wyłączone.") : t("Konto włączone.")
                      )
                    }
                  >
                    {account.status === "ACTIVE" ? t("Wyłącz") : t("Włącz")}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
        {(() => {
          const open = accounts.find((account) => account.userId === openUserId);
          const closeAccount = () => {
            setOpenUserId(null);
            requestAnimationFrame(() => {
              if (accountOpener.current?.isConnected) accountOpener.current.focus();
              else accountsTitle.current?.focus();
            });
          };
          return open ? (
            <UserAccountDialog
              user={open}
              currentUserId={currentUserId}
              serverMode={settings?.serverMode === true}
              message={message}
              onClose={closeAccount}
              onChanged={(text, removed) => {
                setError("");
                setMessage(text);
                if (removed) closeAccount();
                void refresh();
              }}
            />
          ) : null;
        })()}
      </div>

      {settings.serverMode && (
        <div>
          <h3>{t("Tury na żywo")}</h3>
          <p className="field-help">{t("Tylko metadane: konto, identyfikator sprawy, skill, etap, tokeny i stan. Treść spraw nie jest pokazywana.")}</p>
          {turns.length === 0 ? (
            <p className="field-help">{t("Brak trwających tur.")}</p>
          ) : (
            <div className="admin-users-list">
              {turns.map((turn) => (
                <article key={turn.turnId} className="admin-user-row">
                  <div>
                    <strong>
                      {turn.loginName} · {turn.status === "RUNNING" ? "trwa" : turn.status === "DONE" ? "zakończona" : "błąd"}
                    </strong>
                    <span>
                      {t("sprawa:")} {turn.caseId ?? "brak"} {t("· skill:")} {turn.skill ?? "?"} {t("· etap")} {turn.step}/{turn.totalSteps}
                      {turn.stage ? ` (${STAGES[turn.stage] ?? turn.stage})` : ""} {t("· tokeny:")} {tokens(turn.inputTokens)} {t("we /")} {tokens(turn.outputTokens)} {t("wy · start")}{" "}
                      {new Date(turn.startedAt).toLocaleTimeString(currentLocale())}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
