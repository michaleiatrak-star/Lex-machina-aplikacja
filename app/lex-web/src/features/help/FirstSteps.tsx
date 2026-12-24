import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { Button, TextInput } from "../../ui/primitives/controls";
import type { AccountPrimaryModelSource } from "../chat/primary-model-policy";

const ACCOUNTS: ReadonlyArray<{ source: AccountPrimaryModelSource; label: string }> = [
  { source: "anthropic-account", label: "Claude" },
  { source: "openai-account", label: "ChatGPT" },
  { source: "google-account", label: "Google Gemini" },
  { source: "xai-account", label: "Grok" },
];

export type FirstStepsActions = {
  professional: boolean;
  busy: boolean;
  currentName?: string;
  access: "checking" | "configured" | "missing";
  openConnection?: () => void;
  chooseAccount?: (source: AccountPrimaryModelSource) => void;
  /** No key, no signed-in account, no local model; undefined until every source has answered. */
  noAssistant?: boolean;
  googleClient?: string;
  selectedAccount?: AccountPrimaryModelSource;
  accountAuthenticated?: boolean;
  accountBusy?: boolean;
  connectAccount?: () => void;
  accountStatus?: ReactNode;
  checkConnection?: () => void;
  connectionBusy?: boolean;
  runtimeOnline?: boolean;
  connectionError?: string;
  create: (name: string) => Promise<string>;
  openChat: () => void;
};

type Stage = "welcome" | "case" | "connection" | "settings";
export function FirstSteps({ actions, returning, surface, close, remember, practice }: {
  actions: FirstStepsActions; returning: boolean; surface: string;
  close: () => void; remember: () => void; practice: () => void;
}) {
  const [stage, setStage] = useState<Stage>(actions.access === "configured" ? "welcome" : "connection");
  const [chosenAccount, setChosenAccount] = useState<AccountPrimaryModelSource | null>(null);
  const [seconds, setSeconds] = useState(returning ? 0 : 5);
  const [name, setName] = useState("");
  const [casePrepared, setCasePrepared] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState(false);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => {
    if (returning || stage !== "welcome") return;
    const until = Date.now() + 5000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [returning, stage]);
  useEffect(() => {
    if (stage !== "settings") return;
    const host = document.querySelector("[data-first-steps-settings]");
    setSlot(host);
    if (!host) setStage("connection");
    else host.scrollIntoView({block: "nearest"});
  }, [stage, surface]);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    heading.current?.focus();
    return () => node.close();
  }, [stage]);

  function finish() { remember(); close(); }
  async function create() {
    if (pending.current || actions.busy || !name.trim()) return;
    pending.current = true;
    setSaving(true);
    setError(false);
    try {
      await actions.create(name.trim());
      setCasePrepared(true);
      if (actions.access === "configured") next();
      else setStage("connection");
    } catch { setError(true); }
    finally { pending.current = false; setSaving(false); }
  }
  function next() { actions.openChat(); practice(); }
  function continueAfterConnection() {
    if (actions.access !== "configured") return;
    if (actions.professional && !casePrepared) setStage("case");
    else next();
  }
  function setupConnection(open: () => void) { open(); setStage("settings"); }
  function pickAccount(source: AccountPrimaryModelSource) {
    actions.chooseAccount?.(source);
    setChosenAccount(source);
  }
  const chosenLabel = ACCOUNTS.find(item => item.source === chosenAccount)?.label;

  const connectionText = actions.access === "checking" ? t("Trwa sprawdzanie połączenia. Poczekaj chwilę.")
    : actions.runtimeOnline === false ? t("Usługa Lex Machina jeszcze nie działa. Poczekaj na jej uruchomienie i sprawdź połączenie ponownie.")
    : actions.access === "configured" ? t("Asystent jest skonfigurowany. Sprawdźmy go w pierwszej rozmowie.")
    : actions.openConnection ? t("Nie połączono jeszcze gotowego asystenta AI. Aby Lex Machina mogła odpowiadać, wybierz dostawcę i zaloguj się na swoje konto.")
    : t("Połączenie AI ustawia administrator tej aplikacji. Poproś go o dostęp, a następnie sprawdź połączenie ponownie.");
  if (stage === "settings") return slot && createPortal(<section className="lx-first-inline" data-guide-ui aria-label={t("Pierwsze kroki")}>
    <strong>{t("Wybierz, z którego asystenta chcesz korzystać")}</strong>
    <p>{t("Wybierz konto lub klucz API. Kliknij Połącz konto, dokończ oficjalne logowanie dostawcy i wróć do Lex Machina.")}</p>
    <p role="status">{connectionText}</p>
    {actions.connectionError && <p role="alert">{actions.connectionError}</p>}
    <div className="lx-guide-actions">
      {actions.access === "configured" ? <Button variant="primary" onClick={continueAfterConnection}>{actions.professional && !casePrepared ? t("Utwórz sprawę testową") : t("Przejdź do pytania")}</Button>
        : actions.checkConnection && <Button onClick={actions.checkConnection} disabled={actions.connectionBusy}>{actions.connectionBusy ? t("Sprawdzam połączenie…") : t("Sprawdź połączenie ponownie")}</Button>}
      <Button variant="ghost" onClick={finish}>{t("Wrócę później")}</Button>
    </div>
  </section>, slot);

  return createPortal(<dialog className="lx-first-dialog" ref={dialog} data-guide-ui aria-labelledby={id}
    onCancel={event => {event.preventDefault(); if (!saving && (stage !== "welcome" || !seconds)) finish();}}>
    <p className="lx-guide-counter">{t("Pierwsze kroki w Lex Machina")}</p>
    <h2 id={id} ref={heading} tabIndex={-1}>{stage === "welcome" ? t("Zacznijmy od Twojego pierwszego zadania") : stage === "case" ? t("Jak nazwiesz swoją sprawę?") : t("Połącz konto AI")}</h2>
    {stage === "welcome" && <>
      <p>{actions.professional ? t("1. Połączymy konto AI. 2. Założymy sprawę testową. 3. Zadasz pierwsze pytanie.") : t("1. Połączymy konto AI. 2. Zadasz pierwsze pytanie.")}</p>
      <p>{t("Lex Machina pomaga analizować dokumenty i wyszukiwać informacje prawne. Na początek użyj fikcyjnej sprawy, bez danych klientów. Przed wysłaniem dokumentu sprawdź wersję dla modelu i oznaczenia anonimizacji; nie wysyłaj danych, których nie chcesz przekazać wybranemu dostawcy.")}</p>
      <p>{t("Możesz wrócić tu w każdej chwili. Kliknij pytajnik w górnym pasku i wybierz „Pierwsze kroki”.")}</p>
      <div className="lx-guide-actions"><Button variant="primary" onClick={() => { if (actions.access === "configured") continueAfterConnection(); else setStage("connection"); }}>{t("Zaczynamy")}</Button>
      <Button disabled={seconds > 0} onClick={finish}>{seconds ? t("Pomiń za {n} s", {n: seconds}) : t("Pomiń na razie")}</Button></div>
    </>}
    {stage === "case" && <form onSubmit={event => {event.preventDefault(); void create();}}>
      <p>{t("Sprawa to miejsce na dokumenty, rozmowy i terminy dotyczące jednego tematu. Na próbę możesz ją nazwać „Umowa najmu”.")}</p>
      <label>{t("Nazwa sprawy")}<TextInput value={name} maxLength={180} onChange={event => setName(event.target.value)} disabled={saving}/></label>
      {error && <p role="alert">{t("Nie udało się utworzyć sprawy. Nazwa została w polu. Sprawdź połączenie z aplikacją i spróbuj ponownie.")}</p>}
      <div className="lx-guide-actions"><Button variant="primary" type="submit" disabled={!name.trim() || saving || actions.busy}>{saving ? t("Tworzenie…") : t("Utwórz sprawę")}</Button>
      {actions.currentName && <Button type="button" disabled={saving || actions.busy} onClick={() => { setCasePrepared(true); if (actions.access === "configured") next(); else setStage("connection"); }}>{t("Użyj otwartej sprawy")}</Button>}
      <Button type="button" variant="ghost" disabled={saving} onClick={finish}>{t("Zakończ")}</Button></div>
    </form>}
    {stage === "connection" && <>
      <p role="status">{connectionText}</p>
      {actions.access !== "configured" && actions.runtimeOnline !== false && actions.chooseAccount && !chosenAccount && <>
        <p>{t("Wybierz konto, z którego już korzystasz. Lex Machina otworzy oficjalne logowanie dostawcy. Nie wpisuj hasła do Lex Machina.")}</p>
        <div className="lx-first-provider-grid" aria-label={t("Dostawcy AI")}>
          {ACCOUNTS.map(({source,label}) => <Button key={source} disabled={actions.accountBusy || actions.access === "checking"} onClick={() => pickAccount(source)}>{label}</Button>)}
        </div>
        <p>{t("Na próbę nie wysyłaj danych klientów. Przed wysłaniem dokumentu sprawdź wersję dla modelu i oznaczenia anonimizacji.")}</p>
      </>}
      {chosenAccount && chosenLabel && actions.access !== "configured" && <>
        <p><strong>{chosenLabel}</strong></p>
        <p>{actions.accountAuthenticated ? t("Konto jest zalogowane. Sprawdzamy dostępność modelu.") : t("Kliknij Zaloguj się. Dokończ logowanie w oknie dostawcy lub w przeglądarce. Następnie wróć tutaj.")}</p>
        {chosenAccount === "google-account" && actions.googleClient === "antigravity" && <p>{t("Na kontach prywatnych Google może używać rozmów z Antigravity do ulepszania swoich modeli i dawać je do przeglądu pracownikom. Przed pracą na danych klientów wyłącz to w kliencie: „/config” → „Enable Telemetry”. Lex Machina nie zużywa dodatkowych środków AI (AI credits) z Twojego konta.")}</p>}
        {actions.accountStatus}
        <div className="lx-guide-actions">
          {!actions.accountAuthenticated && <Button variant="primary" disabled={actions.selectedAccount !== chosenAccount || actions.accountBusy || actions.runtimeOnline === false} onClick={actions.connectAccount}>{actions.accountBusy ? t("Trwa łączenie konta…") : t("Zaloguj się")}</Button>}
          <Button disabled={actions.accountBusy} onClick={() => setChosenAccount(null)}>{t("Wybierz innego dostawcę")}</Button>
        </div>
      </>}
      <div className="lx-guide-actions">
      {actions.access === "missing" && actions.runtimeOnline !== false && actions.openConnection && !chosenAccount && <Button variant={actions.chooseAccount ? "secondary" : "primary"} onClick={() => setupConnection(actions.openConnection!)}>{t("Klucz API lub model lokalny")}</Button>}
      {actions.access === "configured" && <Button variant="primary" onClick={continueAfterConnection}>{actions.professional && !casePrepared ? t("Utwórz sprawę testową") : t("Przejdź do pytania")}</Button>}
      {actions.access !== "configured" && actions.checkConnection && <Button disabled={actions.connectionBusy || actions.accountBusy} onClick={actions.checkConnection}>{actions.connectionBusy ? t("Sprawdzam połączenie…") : t("Sprawdź połączenie ponownie")}</Button>}
      {actions.connectionError && <p role="alert">{actions.connectionError}</p>}
      <Button variant="ghost" onClick={finish}>{t("Wrócę później")}</Button></div>
    </>}
  </dialog>, document.body);
}
