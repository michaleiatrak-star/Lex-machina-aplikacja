import { Button } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useEffect, useState } from "react";
import { ApiError, cancelRagMove, getRagLocation, setRagLocation, type RagKind, type RagLocationStatus } from "../../api.js";
import { InlineEdit } from "../documents/InlineEdit";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";

const ERRORS: Record<string, string> = {
  RAG_LOCATION_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę katalogu, np. D:\\LexMachina\\baza."),
  RAG_LOCATION_SAME: N_("To jest obecna lokalizacja."),
  RAG_LOCATION_NO_DATABASE: N_("W tym katalogu nie ma bazy - wybierz „Przenieś dane” albo wskaż katalog z bazą."),
  RAG_LOCATION_NESTED: N_("Nowy katalog nie może leżeć w obecnym ani go zawierać."),
  RAG_LOCATION_NOT_EMPTY: N_("Katalog docelowy nie jest pusty - wskaż pusty albo nowy katalog."),
};

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

/**
 * Where the local RAG lives (case-law database, ELI copy): move it to another disk or point at a
 * copy already there. A move runs at the next start of the app, before the databases open.
 */
export function RagLocationSection() {
  const [status, setStatus] = useState<RagLocationStatus | null>(null);
  const [editing, setEditing] = useState<RagKind | null>(null);
  const [mode, setMode] = useState<"move" | "use">("move");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = () => getRagLocation().then(setStatus).catch((failure) => setError(failure instanceof ApiError ? failure.code : String(failure)));
  useEffect(() => {
    void refresh();
  }, []);

  async function save(kind: RagKind, target: string): Promise<boolean> {
    setError("");
    try {
      await setRagLocation(kind, target, mode);
      setEditing(null);
      setMessage(mode === "move"
        ? t("Przeniesienie zaplanowane: dane zostaną skopiowane, sprawdzone i usunięte ze starego miejsca przy następnym uruchomieniu aplikacji.")
        : t("Nowa lokalizacja zapisana: aplikacja użyje jej po ponownym uruchomieniu."));
      await refresh();
      return true;
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : String(failure);
      setError(ERRORS[code] ? t(ERRORS[code]!) : code);
      return false;
    }
  }

  async function cancel(kind: RagKind): Promise<void> {
    await cancelRagMove(kind).catch(() => undefined);
    setMessage(t("Przeniesienie anulowane."));
    await refresh();
  }

  const rows: Array<{ kind: RagKind; label: string }> = [
    { kind: "caseLaw", label: t("Baza orzeczeń i interpretacji") },
    { kind: "coreLaw", label: t("Kopia aktów prawnych (ELI)") }
  ];

  return (
    <section className="core-law-updates rag-location">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Lokalizacja bazy RAG")}
            <InfoTip>
              {t("Baza orzeczeń i kopia aktów mogą zajmować wiele gigabajtów. Możesz przenieść je na inny dysk albo wskazać kopię, która już tam jest. Przeniesienie wykonuje się przy następnym uruchomieniu aplikacji: dane są kopiowane, porównywane plik po pliku i dopiero wtedy usuwane ze starego miejsca.")}
            </InfoTip>
          </strong>
        </div>
      </div>
      {status ? rows.map(({ kind, label }) => {
        const place = status[kind];
        return (
          <div key={kind} className="rag-location-row">
            <span className="rag-location-label">{label}</span>
            {editing === kind ? (
              <span className="rag-location-edit">
                <ChoiceSelect
                  label={t("Sposób")}
                  hideLabel
                  value={mode}
                  onValueChange={(next) => setMode(next === "use" ? "use" : "move")}
                  options={[
                    { value: "move", label: t("Przenieś dane do nowego katalogu") },
                    { value: "use", label: t("Wskaż katalog z istniejącą bazą") }
                  ]}
                />
                <InlineEdit
                  value={place.path}
                  label={t("Nowa lokalizacja: {label}", { label })}
                  maxLength={400}
                  saveOnBlur={false}
                  onCancel={() => setEditing(null)}
                  onSave={(next) => save(kind, next)}
                />
              </span>
            ) : (
              <span className="rag-location-value">
                <code>{place.path}</code>
                <span className="rag-location-size">{t("{files} plików, {size}", { files: place.files, size: size(place.bytes) })}</span>
                <Button type="button" className="icon-button" aria-label={t("Zmień lokalizację: {label}", { label })} onClick={() => { setMode("move"); setEditing(kind); setMessage(""); }}>
                  <PencilIcon />
                </Button>
              </span>
            )}
            {place.pending ? (
              <p className="rag-location-pending">
                {t("Czeka na ponowne uruchomienie: przeniesienie do {target}", { target: place.pending.to })}{" "}
                <Button type="button" onClick={() => void cancel(kind)}>{t("Anuluj przeniesienie")}</Button>
              </p>
            ) : null}
          </div>
        );
      }) : null}
      {status?.lastResult ? (
        <p className={status.lastResult.ok ? "rag-location-done" : "field-error"}>
          {status.lastResult.ok
            ? t("Ostatnie przeniesienie ({date}) zakończone: {detail}.", { date: status.lastResult.at.slice(0, 10), detail: status.lastResult.detail })
            : t("Ostatnie przeniesienie ({date}) nie powiodło się, baza została w starym miejscu: {detail}.", { date: status.lastResult.at.slice(0, 10), detail: status.lastResult.detail })}
        </p>
      ) : null}
      {message ? <p className="rag-location-message">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
