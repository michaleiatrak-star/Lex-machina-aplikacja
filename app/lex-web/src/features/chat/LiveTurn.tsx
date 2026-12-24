// The parts of the working message that change while the model answers: the clock, the phases, the draft's text
// and the runtime's pulse. Kept in the chat's own state, every poll (four a second) and every second drew the whole
// conversation again (script time of the tab 3-4 times higher, measured 2026-12-22).
import { useSyncExternalStore } from "react";
import { getHealth, type ExecutionStepsSnapshot } from "../../api";
import { t } from "../../i18n";
import { draftDisplayText, phaseLabel } from "../settings/developer-mode.js";

export type LiveTurnState = {
  elapsedSeconds: number;
  pulse: "CHECKING" | "OK" | "LOST";
  draft: string;
  steps: ExecutionStepsSnapshot | null;
  // Seconds to the next attempt while the connection to the model is lost; null when it works.
  reconnectIn: number | null;
};

const IDLE: LiveTurnState = { elapsedSeconds: 0, pulse: "CHECKING", draft: "", steps: null, reconnectIn: null };

export type LiveTurnStore = {
  get(): LiveTurnState;
  update(change: Partial<LiveTurnState>): void;
  subscribe(listener: () => void): () => void;
};

export function createLiveTurnStore(): LiveTurnStore {
  let state = IDLE;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    update(change) {
      const next = { ...state, ...change };
      // Every poll brings a new object with the same phases: nothing to draw.
      if (JSON.stringify(next.steps) === JSON.stringify(state.steps)) next.steps = state.steps;
      if ((Object.keys(next) as Array<keyof LiveTurnState>).every((key) => next[key] === state[key])) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

/** The clock and the runtime's pulse of one turn; the returned function ends them. */
export function followRuntime(store: LiveTurnStore, probe: () => Promise<unknown> = getHealth): () => void {
  let ended = false;
  const startedAt = Date.now();
  const tick = () => store.update({ elapsedSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) });
  const check = async () => {
    const pulse = await probe().then(() => "OK" as const, () => "LOST" as const);
    if (!ended) store.update({ pulse });
  };
  tick();
  void check();
  const clock = setInterval(tick, 1000);
  const heartbeat = setInterval(() => void check(), 4000);
  return () => {
    ended = true;
    clearInterval(clock);
    clearInterval(heartbeat);
    store.update({ elapsedSeconds: 0, pulse: "CHECKING" });
  };
}

export function LiveElapsed({ store }: { store: LiveTurnStore }) {
  return <>{useSyncExternalStore(store.subscribe, () => store.get().elapsedSeconds, () => 0)}s</>;
}

// The notice opens under the message field when the conversation is scrolled to its end.
function showNotice(element: HTMLDivElement | null): void {
  element?.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

export function LiveTurnDetails({ store, developerMode }: { store: LiveTurnStore; developerMode: boolean }) {
  const steps = useSyncExternalStore(store.subscribe, () => store.get().steps, () => null);
  const draft = useSyncExternalStore(store.subscribe, () => store.get().draft, () => "");
  const pulse = useSyncExternalStore(store.subscribe, () => store.get().pulse, () => "CHECKING" as const);
  const reconnectIn = useSyncExternalStore(store.subscribe, () => store.get().reconnectIn, () => null);
  return (
    <>
      {reconnectIn !== null ? (
        <div className="chat-reconnect" role="status" ref={showNotice}>
          {reconnectIn > 0
            ? t("Połączenie z modelem zostało przerwane. Aplikacja wznowi pracę sama, następna próba za {seconds} s.", { seconds: reconnectIn })
            : t("Połączenie z modelem zostało przerwane. Trwa ponowne łączenie…")}
        </div>
      ) : null}
      {steps ? (
        <ol className="chat-steps" aria-label={t("Etapy pracy")}>
          <li className="chat-steps-summary">
            {t("Ta odpowiedź: etap {current} z {total}", { current: steps.current, total: steps.total })} {t("· zakończone:")}{" "}
            {steps.phases.filter((phase) => phase.status === "done").length} {t("· pozostało:")}{" "}
            {steps.phases.filter((phase) => phase.status !== "done").length}
          </li>
          {steps.phases.map((phase) => (
            <li key={phase.key} className={`chat-step chat-step-${phase.status}`}>
              <span className="chat-step-status">
                {phase.status === "done" ? "zakończono" : phase.status === "active" ? t("w toku") : "oczekuje"}
              </span>
              <strong>{phaseLabel(phase.key, phase.label, developerMode)}</strong>
              {developerMode && phase.details.length ? (
                <small>{phase.details.slice(-6).join(" · ")}</small>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      {draft ? (
        <div className="chat-draft">
          <div className="chat-draft-label">
            {t("Wersja robocza — odpowiedź powstaje, weryfikacja źródeł jeszcze trwa")}
          </div>
          <div className="chat-draft-text">
            {draftDisplayText(draft, developerMode)}
          </div>
        </div>
      ) : null}
      <div className="chat-working-meta">
        <span>
          {pulse === "OK"
            ? developerMode ? t("Usługa aplikacji odpowiada") : t("Aplikacja pracuje")
            : pulse === "LOST"
              ? developerMode
                ? t("Brak odpowiedzi usługi aplikacji — operacja nadal oczekuje")
                : t("Aplikacja chwilowo nie odpowiada — operacja nadal oczekuje")
              : developerMode ? "Sprawdzam runtime…" : t("Sprawdzam połączenie…")}
        </span>
        <span>
          {t("To okno aktualizuje się podczas oczekiwania na model i źródła.")}
        </span>
      </div>
    </>
  );
}
