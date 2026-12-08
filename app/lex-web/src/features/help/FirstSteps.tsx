import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { Button, TextInput } from "../../ui/primitives/controls";

export type FirstStepsActions = {
  professional: boolean;
  busy: boolean;
  currentName?: string;
  access: "checking" | "configured" | "missing";
  openConnection?: () => void;
  create: (name: string) => Promise<string>;
  openChat: () => void;
};

type Stage = "welcome" | "case" | "connection" | "settings";
export function FirstSteps({ actions, returning, surface, close, remember, practice }: {
  actions: FirstStepsActions; returning: boolean; surface: string;
  close: () => void; remember: () => void; practice: () => void;
}) {
  const [stage, setStage] = useState<Stage>("welcome");
  const [seconds, setSeconds] = useState(returning ? 0 : 5);
  const [name, setName] = useState("");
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
      setStage("connection");
    } catch { setError(true); }
    finally { pending.current = false; setSaving(false); }
  }
  function next() { actions.openChat(); practice(); }

  const connectionText = actions.access === "checking" ? t("Trwa sprawdzanie ustawień asystenta. Możesz już przygotować pytanie.")
    : actions.access === "configured" ? t("Masz wybranego asystenta. Możesz przejść do rozmowy i napisać pierwsze pytanie.")
    : actions.openConnection ? t("Żeby otrzymać odpowiedź, wybierz asystenta w ustawieniach. Możesz też zostawić połączenie na później i przygotować szkic pytania.")
    : t("Połączenie z AI ustawia administrator tej aplikacji. Poproś go o dostęp. Już teraz możesz przygotować szkic pytania.");
  if (stage === "settings") return slot && createPortal(<section className="lx-first-inline" data-guide-ui aria-label={t("Pierwsze kroki")}>
    <strong>{t("Wybierz, z którego asystenta chcesz korzystać")}</strong>
    <p>{t("W ustawieniach poniżej wybierz dostawcę. Jeśli korzystasz z konta, wybierz logowanie i wykonaj polecenia dostawcy. Jeśli kancelaria przekazała Ci klucz API, wybierz połączenie kluczem.")}</p>
    <p role="status">{connectionText}</p>
    <Button onClick={next}>{actions.access === "configured" ? t("Przejdź do pytania") : t("Dokończę połączenie później")}</Button>
  </section>, slot);

  return createPortal(<dialog className="lx-first-dialog" ref={dialog} data-guide-ui aria-labelledby={id}
    onCancel={event => {event.preventDefault(); if (!saving && (stage !== "welcome" || !seconds)) finish();}}>
    <p className="lx-guide-counter">{t("Pierwsze kroki w Lex Machina")}</p>
    <h2 id={id} ref={heading} tabIndex={-1}>{stage === "welcome" ? t("Zacznijmy od Twojego pierwszego zadania") : stage === "case" ? t("Jak nazwiesz swoją sprawę?") : t("Czy możesz już zapytać asystenta?")}</h2>
    {stage === "welcome" && <>
      <p>{actions.professional ? t("Wspólnie założymy sprawę i przygotujemy pierwsze pytanie. Po drodze sprawdzimy, czy trzeba połączyć konto AI.") : t("Sprawdzimy dostęp do asystenta, a potem przygotujesz pierwsze pytanie w rozmowie.")}</p>
      <p>{t("Możesz wrócić tu w każdej chwili. Kliknij pytajnik w górnym pasku i wybierz „Pierwsze kroki”.")}</p>
      <div className="lx-guide-actions"><Button variant="primary" onClick={() => {remember(); setStage(actions.professional ? "case" : "connection");}}>{t("Zaczynamy")}</Button>
      <Button disabled={seconds > 0} onClick={finish}>{seconds ? t("Pomiń za {n} s", {n: seconds}) : t("Pomiń na razie")}</Button></div>
    </>}
    {stage === "case" && <form onSubmit={event => {event.preventDefault(); void create();}}>
      <p>{t("Sprawa to miejsce na dokumenty, rozmowy i terminy dotyczące jednego tematu. Na próbę możesz ją nazwać „Umowa najmu”.")}</p>
      <label>{t("Nazwa sprawy")}<TextInput value={name} maxLength={180} onChange={event => setName(event.target.value)} disabled={saving}/></label>
      {error && <p role="alert">{t("Nie udało się utworzyć sprawy. Nazwa została w polu. Sprawdź połączenie z aplikacją i spróbuj ponownie.")}</p>}
      <div className="lx-guide-actions"><Button variant="primary" type="submit" disabled={!name.trim() || saving || actions.busy}>{saving ? t("Tworzenie…") : t("Utwórz sprawę")}</Button>
      {actions.currentName && <Button type="button" disabled={saving || actions.busy} onClick={() => setStage("connection")}>{t("Użyj otwartej sprawy")}</Button>}
      <Button type="button" variant="ghost" disabled={saving} onClick={finish}>{t("Zakończ")}</Button></div>
    </form>}
    {stage === "connection" && <>
      {actions.professional && actions.currentName && <p>{t("Pracujesz w sprawie „{name}”.", {name: actions.currentName})}</p>}
      <p role="status">{connectionText}</p>
      <div className="lx-guide-actions">
      {actions.access === "missing" && actions.openConnection && <Button variant="primary" onClick={() => {actions.openConnection?.(); setStage("settings");}}>{t("Otwórz ustawienia AI")}</Button>}
      <Button variant={actions.access === "missing" && actions.openConnection ? "secondary" : "primary"} onClick={next}>{actions.access === "configured" ? t("Napisz pierwsze pytanie") : t("Przygotuj szkic pytania")}</Button>
      <Button variant="ghost" onClick={finish}>{t("Zakończ")}</Button></div>
    </>}
  </dialog>, document.body);
}
