import { Button, TextInput } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useEffect, useState } from "react";
import {
  ApiError,
  browseRagDirectories,
  cancelRagMove,
  getRagLocation,
  removeOldRagCopy,
  setRagLocation,
  type RagDirectoryListing,
  type RagKind,
  type RagLocationMode,
  type RagLocationStatus
} from "../../api.js";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";

const ERRORS: Record<string, string> = {
  RAG_LOCATION_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę katalogu, np. D:\\LexMachina\\baza."),
  RAG_LOCATION_SAME: N_("To jest obecna lokalizacja."),
  RAG_LOCATION_NO_DATABASE: N_("W tym katalogu nie ma bazy - wybierz „Przenieś dane” albo „Skopiuj dane” albo wskaż katalog z bazą."),
  RAG_LOCATION_NESTED: N_("Nowy katalog nie może leżeć w obecnym ani go zawierać."),
  RAG_LOCATION_NOT_EMPTY: N_("Katalog docelowy nie jest pusty - wskaż pusty albo nowy katalog (dopisz nazwę nowego podkatalogu)."),
  RAG_OLD_NONE: N_("Starej bazy już nie ma."),
  RAG_OLD_IN_USE: N_("Stary katalog jest obecnie używany - nie można go usunąć."),
  RAG_OLD_NESTED: N_("Stary katalog leży w obecnym albo go zawiera - nie można go usunąć."),
  RAG_OLD_CURRENT_NO_DATABASE: N_("W obecnej lokalizacji nie ma bazy - stara baza nie zostanie usunięta."),
  RAG_OLD_CURRENT_INCOMPLETE: N_("Obecnej bazie brakuje pliku ze starej ({file}) - stara baza nie zostanie usunięta."),
  RAG_LOCATION_TRAINING_RUNNING: N_("Trening trwa: folder treningu można zmienić po jego zakończeniu albo przerwaniu."),
  RAG_MOVE_SOURCE_MISSING: N_("Obecnego katalogu nie ma na dysku - wybierz „Wskaż katalog”, aby zacząć w nowym miejscu.")
};

// Models and training: data that can also start in an empty folder (installation elsewhere).
const isModels = (kind: RagKind) => kind === "training" || kind === "localAi";

function errorText(failure: unknown): string {
  const code = failure instanceof ApiError ? failure.code : String(failure);
  const [name, detail = ""] = code.split(/:(.*)/su);
  return ERRORS[name!] ? t(ERRORS[name!]!, { file: detail }) : code;
}

export function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function joinPath(dir: string, name: string): string {
  const separator = dir.includes("\\") ? "\\" : "/";
  return dir.endsWith(separator) ? `${dir}${name}` : `${dir}${separator}${name}`;
}

/**
 * Folders on the computer that runs the runtime (the server's, in server mode): the app has no
 * system folder dialog, so the user walks the directories here and picks one.
 */
export function FolderPicker({ start, onPick, onClose }: { start: string; onPick: (path: string) => void; onClose: () => void }) {
  const [listing, setListing] = useState<RagDirectoryListing | null>(null);
  const [failure, setFailure] = useState("");
  const open = (dir: string | null) => browseRagDirectories(dir).then((next) => { setListing(next); setFailure(""); }).catch((error) => setFailure(errorText(error)));
  useEffect(() => {
    void open(start);
  }, [start]);

  return (
    <div className="rag-folder-picker" role="group" aria-label={t("Wybór folderu")}>
      {listing ? (
        <>
          <div className="rag-folder-picker-bar">
            {listing.roots.map((root) => (
              <Button key={root} type="button" variant="ghost" onClick={() => void open(root)}>{root}</Button>
            ))}
          </div>
          <code className="rag-folder-picker-path">{listing.path}</code>
          <ul className="rag-folder-picker-list">
            {listing.parent ? (
              <li><Button type="button" variant="link" onClick={() => void open(listing.parent)}>{t(".. (folder nadrzędny)")}</Button></li>
            ) : null}
            {listing.directories.map((entry) => (
              <li key={entry.path}><Button type="button" variant="link" onClick={() => void open(entry.path)}>{entry.name}</Button></li>
            ))}
            {!listing.directories.length ? <li className="rag-location-size">{t("Brak podfolderów albo brak dostępu.")}</li> : null}
          </ul>
          <div className="rag-folder-picker-bar">
            <Button type="button" variant="primary" onClick={() => onPick(listing.path)}>{t("Wybierz ten folder")}</Button>
            <Button type="button" onClick={onClose}>{t("Zamknij")}</Button>
          </div>
        </>
      ) : null}
      {failure ? <p className="field-error">{failure}</p> : null}
    </div>
  );
}

/**
 * Where the local RAG lives (case-law database, ELI copy): move or copy it to another disk, or point
 * at a copy already there. A move or copy runs at the next start of the app, before the databases
 * open. After a copy the old directory stays until the user removes it here, once it is checked
 * against the place in use.
 */
export function RagLocationSection({ developer = false }: { developer?: boolean }) {
  const [status, setStatus] = useState<RagLocationStatus | null>(null);
  const [editing, setEditing] = useState<RagKind | null>(null);
  const [mode, setMode] = useState<RagLocationMode>("move");
  const [target, setTarget] = useState("");
  const [subfolder, setSubfolder] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<RagKind | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = () => getRagLocation().then(setStatus).catch((failure) => setError(errorText(failure)));
  useEffect(() => {
    void refresh();
  }, []);

  function startEditing(kind: RagKind, current: string): void {
    setMode("move");
    setTarget(current);
    setSubfolder("");
    setPicking(false);
    setEditing(kind);
    setMessage("");
    setError("");
  }

  const finalTarget = () => (mode !== "use" && subfolder.trim() ? joinPath(target.trim(), subfolder.trim()) : target.trim());

  async function save(kind: RagKind): Promise<void> {
    setError("");
    setBusy(true);
    try {
      await setRagLocation(kind, finalTarget(), mode);
      setEditing(null);
      setMessage(mode === "move"
        ? t("Przeniesienie zaplanowane: dane zostaną skopiowane, sprawdzone i usunięte ze starego miejsca przy następnym uruchomieniu aplikacji.")
        : mode === "copy"
          ? isModels(kind)
            ? t("Kopiowanie zaplanowane: przy następnym uruchomieniu dane zostaną skopiowane i sprawdzone, aplikacja przejdzie na nową lokalizację, a stare dane zostaną. Usuniesz je tutaj, gdy zechcesz.")
            : t("Kopiowanie zaplanowane: przy następnym uruchomieniu dane zostaną skopiowane i sprawdzone, aplikacja przejdzie na nową lokalizację, a stara baza zostanie. Usuniesz ją tutaj, gdy zechcesz.")
          : t("Nowa lokalizacja zapisana: aplikacja użyje jej po ponownym uruchomieniu."));
      await refresh();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(kind: RagKind): Promise<void> {
    await cancelRagMove(kind).catch(() => undefined);
    setMessage(t("Zaplanowana zmiana anulowana."));
    await refresh();
  }

  async function removeOld(kind: RagKind): Promise<void> {
    setError("");
    setBusy(true);
    try {
      const { removed } = await removeOldRagCopy(kind);
      const summary = { path: removed.path, files: removed.files, size: size(removed.bytes) };
      setMessage(isModels(kind) ? t("Stare dane sprawdzone i usunięte: {path} ({files} plików, {size}).", summary) : t("Stara baza sprawdzona i usunięta: {path} ({files} plików, {size}).", summary));
      await refresh();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setConfirmRemove(null);
      setBusy(false);
    }
  }

  const rows: Array<{ kind: RagKind; label: string }> = [
    { kind: "caseLaw", label: t("Baza orzeczeń i interpretacji") },
    { kind: "coreLaw", label: t("Kopia aktów prawnych (ELI)") },
    { kind: "localAi", label: t("Modele lokalnej AI (pliki GGUF, llama.cpp)") },
    // The training folder: downloaded base weights, runs with their saves, the trained model.
    ...(developer ? [{ kind: "training" as const, label: t("Trening modelu: wagi bazowe, przebiegi, wytrenowany model") }] : [])
  ];

  return (
    <section className="core-law-updates rag-location">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Lokalizacja bazy RAG i modeli")}
            <InfoTip>
              {t("Baza orzeczeń i kopia aktów mogą zajmować wiele gigabajtów. Możesz je przenieść albo skopiować na inny dysk, albo wskazać kopię, która już tam jest. Zmiana wykonuje się przy następnym uruchomieniu aplikacji: dane są kopiowane i porównywane plik po pliku. Przy przeniesieniu stara baza jest wtedy usuwana. Przy kopiowaniu zostaje, a usuniesz ją tutaj po sprawdzeniu nowej.")}{" "}
              {t("Modele lokalnej AI i folder treningu (wagi bazowe ok. 21 GB, przebiegi, wytrenowany model) przenosisz tak samo; możesz też wskazać pusty folder na innym dysku, a kolejne pobrania i treningi trafią tam.")}
            </InfoTip>
          </strong>
        </div>
      </div>
      {status ? rows.map(({ kind, label }) => {
        const place = status[kind];
        if (!place) return null;
        return (
          <div key={kind} className="rag-location-row">
            <span className="rag-location-label">{label}</span>
            {editing === kind ? (
              <div className="rag-location-form">
                <ChoiceSelect
                  label={t("Sposób")}
                  hideLabel
                  value={mode}
                  onValueChange={(next) => setMode(next === "use" ? "use" : next === "copy" ? "copy" : "move")}
                  options={[
                    { value: "move", label: t("Przenieś dane do nowego katalogu") },
                    { value: "copy", label: isModels(kind) ? t("Skopiuj dane do nowego katalogu (stare zostają)") : t("Skopiuj dane do nowego katalogu (stara baza zostaje)") },
                    { value: "use", label: isModels(kind) ? t("Wskaż katalog z danymi albo pusty (nowe pobrania trafią tam)") : t("Wskaż katalog z istniejącą bazą") }
                  ]}
                />
                <span className="rag-location-edit">
                  <TextInput
                    aria-label={t("Nowa lokalizacja: {label}", { label })}
                    value={target}
                    maxLength={400}
                    disabled={busy}
                    onChange={(event) => setTarget(event.target.value)}
                  />
                  <Button type="button" disabled={busy} onClick={() => setPicking((open) => !open)}>{t("Wybierz folder…")}</Button>
                </span>
                {picking ? (
                  <FolderPicker start={target} onPick={(picked) => { setTarget(picked); setPicking(false); }} onClose={() => setPicking(false)} />
                ) : null}
                {mode !== "use" ? (
                  <span className="rag-location-edit">
                    <TextInput
                      aria-label={t("Nowy podfolder (opcjonalnie)")}
                      placeholder={t("Nowy podfolder (opcjonalnie), np. LexMachina-baza")}
                      value={subfolder}
                      maxLength={120}
                      disabled={busy}
                      onChange={(event) => setSubfolder(event.target.value.replace(/[\\/:*?"<>|]/gu, ""))}
                    />
                  </span>
                ) : null}
                {target.trim() ? <span className="rag-location-size">{t("Docelowo: {path}", { path: finalTarget() })}</span> : null}
                <span className="rag-location-edit">
                  <Button type="button" variant="primary" disabled={busy || !target.trim()} onClick={() => void save(kind)}>{t("Zapisz")}</Button>
                  <Button type="button" disabled={busy} onClick={() => setEditing(null)}>{t("Anuluj")}</Button>
                </span>
              </div>
            ) : (
              <span className="rag-location-value">
                <code>{place.path}</code>
                <span className="rag-location-size">{t("{files} plików, {size}", { files: place.files, size: size(place.bytes) })}</span>
                <Button type="button" className="icon-button" aria-label={t("Zmień lokalizację: {label}", { label })} onClick={() => startEditing(kind, place.path)}>
                  <PencilIcon />
                </Button>
              </span>
            )}
            {place.pending ? (
              <p className="rag-location-pending">
                {place.pending.keep
                  ? t("Czeka na ponowne uruchomienie: kopiowanie do {target}", { target: place.pending.to })
                  : t("Czeka na ponowne uruchomienie: przeniesienie do {target}", { target: place.pending.to })}{" "}
                <Button type="button" onClick={() => void cancel(kind)}>{place.pending.keep ? t("Anuluj kopiowanie") : t("Anuluj przeniesienie")}</Button>
              </p>
            ) : null}
            {place.kept ? (
              <p className="rag-location-pending">
                {isModels(kind)
                  ? t("Stare dane: {path} ({files} plików, {size}).", { path: place.kept.path, files: place.kept.files, size: size(place.kept.bytes) })
                  : t("Stara baza: {path} ({files} plików, {size}).", { path: place.kept.path, files: place.kept.files, size: size(place.kept.bytes) })}{" "}
                {confirmRemove === kind ? (
                  <>
                    {isModels(kind) ? t("Przed usunięciem aplikacja sprawdzi, że obecny katalog ma wszystkie ich pliki.") : t("Przed usunięciem aplikacja sprawdzi, że obecna baza ma wszystkie jej pliki.")}{" "}
                    <Button type="button" variant="danger" disabled={busy} onClick={() => void removeOld(kind)}>{t("Sprawdź i usuń")}</Button>{" "}
                    <Button type="button" disabled={busy} onClick={() => setConfirmRemove(null)}>{t("Anuluj")}</Button>
                  </>
                ) : (
                  <Button type="button" disabled={busy} onClick={() => setConfirmRemove(kind)}>{isModels(kind) ? t("Usuń stare dane") : t("Usuń starą bazę")}</Button>
                )}
              </p>
            ) : null}
          </div>
        );
      }) : null}
      {status?.lastResult ? (
        <p className={status.lastResult.ok ? "rag-location-done" : "field-error"}>
          {status.lastResult.ok
            ? t("Ostatnia zmiana lokalizacji ({date}) zakończona: {detail}.", { date: status.lastResult.at.slice(0, 10), detail: status.lastResult.detail })
            : isModels(status.lastResult.kind)
              ? t("Ostatnia zmiana lokalizacji ({date}) nie powiodła się, dane zostały w starym miejscu: {detail}.", { date: status.lastResult.at.slice(0, 10), detail: status.lastResult.detail })
              : t("Ostatnia zmiana lokalizacji ({date}) nie powiodła się, baza została w starym miejscu: {detail}.", { date: status.lastResult.at.slice(0, 10), detail: status.lastResult.detail })}
        </p>
      ) : null}
      {message ? <p className="rag-location-message">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
