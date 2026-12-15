import { Button } from "../../ui/primitives/controls";
import type { ProcessingProgress } from "../../api";
import { t } from "../../i18n";

interface ChatFileDecision {
  uploadId: string;
  filename: string;
}

interface ChatFileDecisionsProps {
  waiting: readonly ChatFileDecision[];
  documentProgress: Readonly<Record<string, ProcessingProgress>>;
  caseFileErrors: Readonly<Record<string, string>>;
  pickerAnonymizing: string | null;
  onProcess: (file: ChatFileDecision, keepClear: boolean) => void;
  onProcessAll: (files: readonly ChatFileDecision[], keepClear: boolean) => void;
  onPostpone: (uploadId: string) => void;
}

export function ChatFileDecisions({
  waiting, documentProgress, caseFileErrors, pickerAnonymizing, onProcess, onProcessAll, onPostpone,
}: ChatFileDecisionsProps) {
  if (!waiting.length) return null;
  return (
    <section className="chat-file-decisions" aria-label={t("Pliki do decyzji o anonimizacji")}>
      <p className="chat-file-decisions-head">
        <strong>{t("Dodane pliki: zdecyduj o anonimizacji")}</strong>
        <small>{t("Odczyt (OCR tylko dla skanów) trwa w tle; plik trafi do rozmowy po Twoim wyborze.")}</small>
        {waiting.length > 1 ? (
          <span className="chat-file-decisions-all">
            <Button variant="primary" type="button" disabled={pickerAnonymizing !== null} title={t("Pliki po kolei; każdy otworzy podgląd anonimizacji do zatwierdzenia")} onClick={() => onProcessAll(waiting, false)}>
              {t("Anonimizuj i dołącz wszystkie ({count})", { count: waiting.length })}
            </Button>
            <Button type="button" disabled={pickerAnonymizing !== null} onClick={() => onProcessAll(waiting, true)}>
              {t("Wszystkie bez anonimizacji")}
            </Button>
          </span>
        ) : null}
      </p>
      <ul>
        {waiting.map((entry) => {
          const progress = documentProgress[entry.uploadId];
          return (
            <li key={entry.uploadId}>
              <span className="chat-file-decisions-name" title={entry.filename}>{entry.filename}</span>
              {progress ? <small>{t("przetwarzanie…")}</small> : null}
              {caseFileErrors[entry.uploadId] ? <small className="chat-inline-error">{caseFileErrors[entry.uploadId]}</small> : null}
              <Button variant="primary" type="button" disabled={pickerAnonymizing !== null} onClick={() => onProcess(entry, false)}>
                {pickerAnonymizing === entry.uploadId ? t("Przetwarzam…") : t("Anonimizuj i dołącz")}
              </Button>
              <Button type="button" disabled={pickerAnonymizing !== null} title={t("Tylko odczyt tekstu, bez anonimizacji - plik trafi do modelu z jawnymi danymi")} onClick={() => onProcess(entry, true)}>
                {t("Bez anonimizacji")}
              </Button>
              <Button variant="link" type="button" title={t("Plik zostaje w aktach sprawy; decyzję podejmiesz tam")} onClick={() => onPostpone(entry.uploadId)}>
                {t("Później")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
