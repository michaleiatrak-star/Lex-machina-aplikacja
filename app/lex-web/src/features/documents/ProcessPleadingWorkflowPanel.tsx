import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { TextArea, Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import {
  useEffect,
  useMemo,
  useState
} from "react";
import {
  acceptProcessPleadingWorkflowStart,
  confirmProcessPleadingCheckpoint,
  getProcessPleadingDraft,
  getProcessPleadingWorkflow,
  initializeProcessPleadingWorkflow,
  resetCaseWorkflow,
  reviseProcessPleadingCheckpoint,
  saveProcessPleadingDraft,
  type ProcessPleadingDraftView,
  type ProcessPleadingCheckpoint,
  type ProcessPleadingWorkflowState
} from "../../api.js";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { checkpointLabel, plainErrorMessage, useDeveloperMode } from "../settings/developer-mode.js";
import "./process-workflow.css";

const CHECKPOINT_ORDER: readonly ProcessPleadingCheckpoint[] = [
  "CP-1a",
  "CP-1b",
  "CP-1c-skan",
  "CP-PD",
  "CP-FSL-D",
  "CP-1c-macierz",
  "CP-1c-lancuch",
  "CP-1d-anomalie",
  "CP-1d",
  "CP-W1",
  "CP-PRE-W2",
  "CP-ATAK",
  "CP-PODMIOT",
  "CP-QUALITY",
  "CP-AUDYT",
  "CP-PEER"
];

const STAGE_LABELS: Record<
  ProcessPleadingWorkflowState["stage"],
  string
> = {
  CG_ACCEPTANCE: t("Akceptacja startu"),
  W1: t("W1 · rama i strategia"),
  PRE_W2: "PRE-W2 · weryfikacja",
  W2: t("W2 · projekt i red-team"),
  W3: t("W3 · walidacja końcowa"),
  FINAL: "FINAL"
};

// The same stages for a lawyer (developer mode off): no stage codes.
const PLAIN_STAGE_LABELS: Record<
  ProcessPleadingWorkflowState["stage"],
  string
> = {
  CG_ACCEPTANCE: t("Akceptacja startu"),
  W1: t("Etap 1 · rama i strategia"),
  PRE_W2: "Etap 2 · weryfikacja",
  W2: t("Etap 3 · projekt i przegląd krytyczny"),
  W3: t("Etap 4 · kontrola końcowa"),
  FINAL: t("Pismo gotowe")
};

const PLAIN_DOCUMENT_STATUS: Record<string, string> = {
  DRAFT: "projekt",
  FINAL: "gotowe"
};

function checkpointStats(
  state: ProcessPleadingWorkflowState
) {
  let closed = 0;
  let na = 0;
  let open = 0;
  for (const checkpoint of CHECKPOINT_ORDER) {
    const status =
      state.checkpoints[checkpoint];
    if (status === "CLOSED") closed += 1;
    else if (status === "NA") na += 1;
    else open += 1;
  }
  return { closed, na, open };
}

export function ProcessPleadingWorkflowPanel({
  caseId,
  forceVisible,
  refreshToken,
  canWrite,
  busy,
  onContinue,
  onDownloadDraft,
  onStartAccepted
}: {
  caseId: string;
  forceVisible: boolean;
  refreshToken: number;
  canWrite: boolean;
  busy: boolean;
  onContinue: () => void;
  // A .docx of the stored pleading (marked PROJEKT – NIE SKŁADAĆ until FINAL).
  onDownloadDraft?: (final: boolean) => void;
  // After the start is accepted here: the conversation sends again the request that waited for it.
  onStartAccepted?: () => void;
}) {
  const [state, setState] =
    useState<ProcessPleadingWorkflowState | null>(null);
  const [draft, setDraft] = useState<ProcessPleadingDraftView>(null);
  // Editing the pleading: the user's version and whether it changes facts or legal basis.
  const [editText, setEditText] = useState<string | null>(null);
  const [remarks, setRemarks] = useState<string | null>(null);
  const [showDraft, setShowDraft] = useState(false);
  const [loading, setLoading] = useState(false);
  const [operation, setOperation] = useState(false);
  const [error, setError] = useState("");
  const developer = useDeveloperMode();
  const stageLabels = developer ? STAGE_LABELS : PLAIN_STAGE_LABELS;
  const shownError = error && !developer ? plainErrorMessage(error, error) : error;

  async function refresh(): Promise<void> {
    if (!caseId) {
      setState(null);
      return;
    }
    setLoading(true);
    try {
      const result =
        await getProcessPleadingWorkflow(caseId);
      setState(result.state);
      setDraft(result.state ? (await getProcessPleadingDraft(caseId).catch(() => ({ draft: null }))).draft : null);
      setError("");
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : String(problem)
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [caseId, refreshToken]);

  const stats = useMemo(
    () => state
      ? checkpointStats(state)
      : null,
    [state]
  );

  if (!caseId) return null;
  if (!forceVisible && !state && !loading) {
    return null;
  }

  async function run(
    operationFn: () => Promise<{
      state: ProcessPleadingWorkflowState;
    }>
  ): Promise<void> {
    if (operation || !canWrite) return;
    setOperation(true);
    setError("");
    try {
      const result =
        await operationFn();
      setState(result.state);
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : String(problem)
      );
    } finally {
      setOperation(false);
    }
  }

  const locked =
    operation ||
    busy ||
    !canWrite;

  async function saveEdit(change: "MINOR" | "SUBSTANTIVE"): Promise<void> {
    if (editText === null) return;
    await run(async () => {
      const result = await saveProcessPleadingDraft(caseId, {
        text: editText,
        change,
        expectedRevision: draft?.revision ?? 0
      });
      setDraft(result.draft);
      setEditText(null);
      return result;
    });
  }

  async function sendBack(): Promise<void> {
    if (!state?.pendingCheckpoint || !remarks?.trim()) return;
    const checkpoint = state.pendingCheckpoint;
    await run(async () => {
      const result = await reviseProcessPleadingCheckpoint(caseId, checkpoint, remarks);
      setRemarks(null);
      return result;
    });
    await refresh();
  }

  async function restart(): Promise<void> {
    if (operation || !canWrite) return;
    if (!window.confirm(t("Rozpocząć nowe pismo? Bieżący proces i zapisany projekt zostaną usunięte (historia czatu zostaje)."))) return;
    setOperation(true);
    try {
      await resetCaseWorkflow(caseId, { kind: "process-pleading" });
      setState(null);
      setDraft(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setOperation(false);
    }
  }

  const latest = draft?.latest ?? null;
  const draftSection = state && state.stage !== "CG_ACCEPTANCE" ? (
    <div className="process-workflow-draft">
      <div className="process-workflow-draft-head">
        <strong>{t("Projekt pisma")}</strong>
        <span>
          {latest
            ? t("wersja {version} · {value}", { version: latest.version, value: latest.source === "USER" ? "Twoja poprawka" : developer ? `pipeline, etap ${latest.stage}` : t("przygotowana przez aplikację") })
            : developer ? t("jeszcze nie powstał (pojawi się po W2)") : t("jeszcze nie powstał (pojawi się w etapie projektu)")}
        </span>
      </div>
      {latest && editText === null ? (
        <div className="process-workflow-actions">
          <Button type="button" onClick={() => setShowDraft((value) => !value)}>
            {showDraft ? t("Ukryj tekst") : t("Pokaż tekst")}
          </Button>
          <Button type="button" disabled={locked} onClick={() => setEditText(latest.text)}>
            {t("Edytuj projekt")}
          </Button>
          {onDownloadDraft ? (
            <Button type="button" disabled={locked} data-help-target={state.documentStatus === "FINAL" ? "pleading-download" : undefined} onClick={() => onDownloadDraft(state.documentStatus === "FINAL")}>
              {state.documentStatus === "FINAL" ? "Pobierz pismo (.docx)" : "Pobierz szkic (.docx)"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {latest && showDraft && editText === null ? <pre className="process-workflow-draft-text">{latest.text}</pre> : null}
      {editText !== null ? (
        <>
          <TextArea variant="custom"
            className="process-workflow-draft-edit"
            value={editText}
            onChange={(event) => setEditText(event.target.value)}
            aria-label={t("Edycja projektu pisma")}
          />
          <div className="process-workflow-actions">
            <Button type="button" disabled={locked || !editText.trim()} onClick={() => void saveEdit("MINOR")} title={t("literówki, styl, układ — zamknięte kontrole zostają")}>
              {t("Zapisz: drobna poprawka")}
            </Button>
            <Button type="button" disabled={locked || !editText.trim()} onClick={() => void saveEdit("SUBSTANTIVE")} title={t("fakty, żądania, podstawa prawna — atak na projekt i kontrole W3 od nowa")}>
              {t("Zapisz: zmiana merytoryczna")}
            </Button>
            <Button type="button" disabled={operation} onClick={() => setEditText(null)}>
              {t("Anuluj")}
            </Button>
          </div>
          <small>
            {developer ? t("Zmiana merytoryczna cofa pismo do W2 i stanu projektu (DRAFT).") : t("Zmiana merytoryczna cofa pismo do etapu projektu.")}
            <InfoTip>
              {t("Merytoryczna (fakty, żądania, podstawa prawna): atak na projekt i kontrole W3 od nowa. Drobna zachowuje zamknięte kontrole.")}
            </InfoTip>
          </small>
        </>
      ) : null}
      {draft && draft.versions.length > 1 ? (
        <Disclosure>
          <DisclosureSummary>{t("Historia wersji (")}{draft.versions.length})</DisclosureSummary>
          <ul className="process-workflow-versions">
            {draft.versions
              .slice()
              .reverse()
              .map((item) => (
                <li key={item.version}>
                  {t("v{version} · {value} · {value2}", { version: item.version, value: item.source === "USER" ? `użytkownik${item.change === "SUBSTANTIVE" ? " (merytoryczna)" : " (drobna)"}` : developer ? `pipeline ${item.checkpoint ?? item.stage}` : "aplikacja", value2: new Date(item.createdAt).toLocaleString(currentLocale()) })}
                </li>
              ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  ) : null;

  return (
    <section className="process-workflow-panel" data-help-target="pleading">
      <div className="process-workflow-heading">
        <div>
          <p className="eyebrow">
            {developer ? t("Pismo w stałym procesie") : t("Pismo procesowe")}
          </p>
          <h3>
            {state
              ? stageLabels[state.stage]
              : developer ? "Pisma procesowe v3" : t("Pismo procesowe etapami")}
          </h3>
        </div>
        <span
          className={
            state?.documentStatus === "FINAL"
              ? "process-workflow-status final"
              : "process-workflow-status"
          }
        >
          {developer
            ? (state?.documentStatus ?? "NIEAKTYWNY")
            : state?.documentStatus
              ? (PLAIN_DOCUMENT_STATUS[state.documentStatus] ?? "projekt")
              : "nieaktywne"}
        </span>
      </div>

      {!state ? (
        <>
          <p>
            {developer ? "Pipeline W1 → PRE-W2 → W2 → W3." : t("Pismo powstaje w czterech etapach: rama, weryfikacja, projekt, kontrola końcowa.")}
            <InfoTip>
              {developer
                ? t("Punkty kontrolne zapisują się w zaszyfrowanym stanie sprawy; bez wymaganych potwierdzeń nie da się przejść dalej.")
                : t("Postęp zapisuje się w zaszyfrowanej sprawie; bez Twoich potwierdzeń pismo nie przejdzie dalej.")}
            </InfoTip>
          </p>
          <Button
            type="button"
            disabled={locked}
            onClick={() =>
              void run(() =>
                initializeProcessPleadingWorkflow(
                  caseId,
                  "CHECKPOINT"
                )
              )
            }
          >
            {developer ? t("Uruchom proces z punktami kontrolnymi") : t("Rozpocznij pismo z potwierdzaniem etapów")}
          </Button>
        </>
      ) : state.stage === "CG_ACCEPTANCE" ? (
        <>
          <p>
            {developer
              ? t("Dokument pozostaje projektem (DRAFT), dopóki cały wymagany rejestr CP nie zostanie rozwiązany.")
              : t("Pismo pozostaje projektem, dopóki wszystkie wymagane etapy nie zostaną zakończone.")}
            <InfoTip>
              {developer
                ? t("Proces ma wiele etapów kontroli jakości; każde przejście jest zapisywane w zaszyfrowanym obszarze roboczym sprawy.")
                : t("Pismo przechodzi kilka kontroli jakości; postęp zapisuje się w zaszyfrowanej sprawie.")}
            </InfoTip>
          </p>
          <Button
            type="button"
            disabled={locked}
            onClick={() =>
              void run(async () => {
                const result = await acceptProcessPleadingWorkflowStart(caseId);
                onStartAccepted?.();
                return result;
              })
            }
          >
            {developer ? t("Akceptuję warunki i rozpoczynam W1") : t("Akceptuję warunki i rozpoczynam")}
          </Button>
        </>
      ) : (
        <>
          <div className="process-workflow-stats">
            <span>
              {developer ? t("Zamknięte") : t("Zakończone kroki")}: {stats?.closed ?? 0}
            </span>
            <span>
              {developer ? "N/A" : t("Pominięte")}: {stats?.na ?? 0}
            </span>
            <span>
              {developer ? t("Otwarte / oczekujące") : t("Pozostało")}: {stats?.open ?? 0}
            </span>
            {developer ? (
              <span>
                {t("Rewizja:")} {state.revision}
              </span>
            ) : null}
          </div>

          {state.pendingCheckpoint ? (
            <div className="process-workflow-checkpoint">
              <strong>
                {t("Oczekuje na potwierdzenie:")} {developer ? state.pendingCheckpoint : checkpointLabel(state.pendingCheckpoint)}
              </strong>
              <InfoTip>
                {developer
                  ? t("Następny punkt kontrolny ruszy dopiero po potwierdzeniu wyniku tego kroku.")
                  : t("Następny krok ruszy dopiero po potwierdzeniu wyniku tego kroku.")}
              </InfoTip>
              <Button
                type="button"
                disabled={locked}
                onClick={() =>
                  void run(() =>
                    confirmProcessPleadingCheckpoint(
                      caseId,
                      state.pendingCheckpoint!
                    )
                  )
                }
              >
                {developer ? t("Potwierdź punkt kontrolny i odblokuj kolejny krok") : t("Potwierdź i przejdź do kolejnego kroku")}
              </Button>
              {remarks === null ? (
                <Button type="button" disabled={locked} onClick={() => setRemarks("")}>
                  {t("Popraw z uwagami")}
                </Button>
              ) : (
                <>
                  <TextArea variant="custom"
                    className="process-workflow-remarks"
                    value={remarks}
                    onChange={(event) => setRemarks(event.target.value)}
                    placeholder={t("Co poprawić w tym kroku (np. dodaj zarzut przedawnienia, zmień kwotę żądania)")}
                    aria-label={t("Uwagi do kroku")}
                  />
                  <div className="process-workflow-actions">
                    <Button type="button" disabled={locked || !remarks.trim()} onClick={() => void sendBack()}>
                      {t("Odeślij krok do poprawy")}
                    </Button>
                    <Button type="button" disabled={operation} onClick={() => setRemarks(null)}>
                      {t("Anuluj")}
                    </Button>
                  </div>
                  <small>{t("Krok wróci do wykonania z Twoimi uwagami po kliknięciu „")}{developer ? t("Kontynuuj proces") : t("Kontynuuj")}”.</small>
                </>
              )}
            </div>
          ) : state.stage === "FINAL" ? (
            <div>
              <p className="process-workflow-final">
                {developer
                  ? t("Wszystkie wymagane punkty kontrolne są rozwiązane. Stan procesu: wersja końcowa (FINAL).")
                  : t("Wszystkie wymagane etapy są zakończone. Pismo jest gotowe.")}
                <InfoTip>{t("Poprawki przez „Edytuj projekt”: drobna zostawia FINAL, merytoryczna cofa do W2.")}</InfoTip>
              </p>
              <Button type="button" disabled={locked} onClick={() => void restart()}>
                {t("Nowe pismo w tej sprawie")}
              </Button>
            </div>
          ) : (
            <div className="process-workflow-checkpoint">
              <strong>
                {developer ? t("Etap gotowy do następnego punktu kontrolnego") : t("Etap gotowy do kolejnego kroku")}
              </strong>
              <InfoTip>
                {developer
                  ? t("Kolejny krok dotyczy pierwszego nierozwiązanego CP; model nie przeskoczy do późniejszego etapu.")
                  : t("Kroki idą po kolei; aplikacja nie przeskoczy do późniejszego etapu.")}
              </InfoTip>
              <Button
                type="button"
                disabled={locked}
                onClick={onContinue}
              >
                {developer ? t("Kontynuuj proces") : t("Kontynuuj")}
              </Button>
            </div>
          )}
        </>
      )}

      {draftSection}

      {!canWrite ? (
        <small>
          {developer
            ? t("Tylko odczyt: sprawa lub Twoja rola nie pozwala zmieniać procesu.")
            : t("Tylko odczyt: sprawa lub Twoja rola nie pozwala zmieniać pisma.")}
        </small>
      ) : null}
      {loading ? (
        <small>{developer ? t("Odświeżam stan procesu…") : t("Odświeżam stan pisma…")}</small>
      ) : null}
      {error ? (
        <p className="process-workflow-error">
          {shownError}
        </p>
      ) : null}
    </section>
  );
}
