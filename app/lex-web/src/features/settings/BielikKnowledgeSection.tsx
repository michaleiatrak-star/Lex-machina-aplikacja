import { Button, Checkbox } from "../../ui/primitives/controls";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useState } from "react";
import {
  ApiError,
  exportBielikKnowledge,
  importBielikKnowledge,
  inspectBielikKnowledge,
  type BielikKnowledgeManifest,
  type BielikKnowledgeTrack,
  type BielikTrainingStatus
} from "../../api.js";
import { InlineEdit } from "../documents/InlineEdit";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";

const TRACK_NAMES: Record<BielikKnowledgeTrack, string> = {
  LAW: N_("prawo"),
  ROUTING: N_("routing spraw"),
  MECHANICS: N_("zasady pracy"),
  STAGED: N_("prawo na modelu z etapu 1")
};

const KNOWLEDGE_PROBLEMS: Record<string, string> = {
  TRAIN_KNOWLEDGE_EMPTY: N_("Ten model nie ma jeszcze zakończonego treningu: nie ma czego zapisać."),
  TRAIN_KNOWLEDGE_NOT_FOUND: N_("We wskazanym katalogu nie ma paczki wiedzy (pliku manifest.json)."),
  TRAIN_KNOWLEDGE_FORMAT: N_("To nie jest paczka wiedzy Lex Machina albo jej opis jest uszkodzony."),
  TRAIN_KNOWLEDGE_DAMAGED: N_("Pliki paczki różnią się od jej opisu (rozmiar albo suma SHA-256): paczka jest niepełna albo uszkodzona. Nic nie zmieniono."),
  TRAIN_KNOWLEDGE_BUSY: N_("Wczytywanie trwa. Spróbuj ponownie za chwilę."),
  TRAIN_IMPORT_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę katalogu paczki.")
};

const day = (iso: string) => iso.slice(0, 10);

/**
 * What the trained model learned, carried to another computer or kept aside (user 2026-12-12): the
 * package holds the adapters and the record of learned examples, so training there continues with
 * "tylko nowe" in place of starting from zero.
 */
export function BielikKnowledgeSection({
  running,
  base,
  hasModel,
  problem,
  onImported
}: {
  running: boolean;
  // The weights repository of the model chosen for training ("speakleash/Bielik-11B-v3.0-Instruct").
  base: string;
  hasModel: boolean;
  problem: (code: string) => string;
  onImported: (status: BielikTrainingStatus) => void;
}) {
  const [editing, setEditing] = useState<"target" | "source" | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [withModel, setWithModel] = useState(true);
  const [source, setSource] = useState("");
  const [manifest, setManifest] = useState<BielikKnowledgeManifest | null>(null);
  const [installModel, setInstallModel] = useState(true);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const fail = (failure: unknown) => {
    const code = failure instanceof ApiError ? failure.code : String(failure);
    const own = KNOWLEDGE_PROBLEMS[code];
    setError(own ? t(own) : problem(code));
  };
  const act = async (work: () => Promise<void>) => {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await work();
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  };

  const chooseSource = async (value: string): Promise<boolean> => {
    setSource(value.trim());
    setEditing(null);
    setManifest(null);
    setConfirmReplace(false);
    if (value.trim()) await act(async () => setManifest((await inspectBielikKnowledge(value.trim())).manifest));
    return true;
  };

  const exportNow = () =>
    act(async () => {
      const { dir, manifest: written } = await exportBielikKnowledge(targetDir, withModel && hasModel);
      const examples = Object.values(written.tracks).reduce((sum, track) => sum + (track?.examples ?? 0), 0);
      setMessage(t("Zapisano paczkę wiedzy: {dir} (przykładów: {examples}{model}).", { dir, examples, model: written.model ? t(", z gotowym modelem") : "" }));
    });

  const importNow = (replace: boolean) =>
    act(async () => {
      try {
        const result = await importBielikKnowledge(source, replace, installModel && Boolean(manifest?.model));
        setConfirmReplace(false);
        onImported(result.status);
        const tracks = result.imported.tracks.map((track) => t(TRACK_NAMES[track])).join(", ");
        const parts = [t("Wczytano wiedzę ({tracks}). Następny trening w trybie „tylko nowe” zacznie od niej, nie od zera.", { tracks })];
        if (result.installed) parts.push(t("Zainstalowano gotowy model: {name}.", { name: result.installed.displayName }));
        if (result.installError) parts.push(t("Gotowego modelu nie zainstalowano: {reason}", { reason: problem(result.installError) }));
        setMessage(parts.join(" "));
      } catch (failure) {
        if (failure instanceof ApiError && failure.code === "TRAIN_KNOWLEDGE_LEDGER_EXISTS") {
          setConfirmReplace(true);
          return;
        }
        throw failure;
      }
    });

  const pathRow = (key: "target" | "source", label: string, value: string, placeholder: string, save: (next: string) => Promise<boolean>) => (
    <div className="rag-location-row">
      <span className="rag-location-label">{label}</span>
      {editing === key ? (
        <InlineEdit value={value} label={label} placeholder={placeholder} maxLength={400} saveOnBlur={false} onCancel={() => setEditing(null)} onSave={save} />
      ) : (
        <span className="rag-location-value">
          <code>{value || t("nie wskazano")}</code>
          <Button type="button" className="icon-button" aria-label={t("Zmień: {label}", { label })} disabled={running || busy} onClick={() => { setEditing(key); setError(""); }}>
            <PencilIcon />
          </Button>
        </span>
      )}
    </div>
  );

  const otherBase = manifest && manifest.base !== base;
  return (
    <div className="bielik-knowledge">
      <p className="rag-location-label">
        <strong>{t("Wiedza modelu: zapis i wczytanie")}</strong>
        <InfoTip>
          {t("Paczka wiedzy zawiera wynik nauki (adapter LoRA) i spis przykładów, których model już się nauczył, osobno dla prawa, routingu spraw i zasad pracy. Wczytana na innym komputerze albo po reinstalacji sprawia, że trening uczy tylko nowych przykładów. Wagi modelu bazowego trzeba mieć osobno, w tej samej wersji.")}
        </InfoTip>
      </p>
      {pathRow("target", t("Zapisz paczkę w katalogu"), targetDir, "D:\\LexMachina\\wiedza", async (next) => {
        setTargetDir(next.trim());
        setEditing(null);
        return true;
      })}
      <div className="rag-location-row">
        {hasModel ? (
          <label>
            <Checkbox checked={withModel} disabled={busy} onChange={(event) => setWithModel(event.target.checked)} /> {t("Dołącz gotowy model (plik GGUF, kilka GB)")}
          </label>
        ) : null}
        <Button type="button" disabled={running || busy || !targetDir} onClick={() => void exportNow()}>{t("Zapisz wiedzę")}</Button>
      </div>
      {pathRow("source", t("Wczytaj paczkę z katalogu"), source, "E:\\lex-wiedza-Bielik-11B-v3.0-Instruct-20261212-080000", chooseSource)}
      {manifest ? (
        <div className="rag-location-row">
          <p className="rag-location-size">
            {t("Paczka z {date} dla modelu {base}: {tracks}.", {
              date: day(manifest.createdAt),
              base: manifest.base,
              tracks: (Object.keys(manifest.tracks) as BielikKnowledgeTrack[])
                .map((track) => t("{name} – {examples} przykładów, przebiegów: {runs}", { name: t(TRACK_NAMES[track]), examples: (manifest.tracks[track]?.examples ?? 0).toLocaleString("pl-PL"), runs: manifest.tracks[track]?.runs ?? 0 }))
                .join("; ")
            })}
            {manifest.model ? ` ${t("Zawiera gotowy model: {name}.", { name: manifest.model.displayName })}` : ""}
          </p>
          {otherBase ? <p className="rag-location-message">{t("Paczka dotyczy innego modelu niż obecnie wybrany do treningu: zadziała po wybraniu modelu {base}.", { base: manifest.base })}</p> : null}
          {manifest.model ? (
            <label>
              <Checkbox checked={installModel} disabled={busy} onChange={(event) => setInstallModel(event.target.checked)} /> {t("Zainstaluj gotowy model z paczki")}
            </label>
          ) : null}
          <Button type="button" disabled={running || busy} onClick={() => void importNow(false)}>{t("Wczytaj wiedzę")}</Button>
        </div>
      ) : null}
      {confirmReplace ? (
        <div className="rag-location-row" role="alert">
          <p className="field-error">{t("Ten komputer ma już własną wiedzę tego modelu. Wczytanie paczki ją zastąpi (obecne pliki zostaną zachowane w katalogu wczytanej paczki, w folderze „poprzedni”).")}</p>
          <Button type="button" variant="danger" disabled={busy} onClick={() => void importNow(true)}>{t("Zastąp obecną wiedzę")}</Button>{" "}
          <Button type="button" disabled={busy} onClick={() => setConfirmReplace(false)}>{t("Anuluj")}</Button>
        </div>
      ) : null}
      {busy ? <p className="rag-location-size">{t("Trwa kopiowanie i sprawdzanie plików…")}</p> : null}
      {message ? <p className="rag-location-message">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}
