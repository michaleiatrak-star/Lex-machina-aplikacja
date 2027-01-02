import { useEffect, useState } from "react";
import { ApiError, cancelBackupRestore, getBackupStatus, listBackupFiles, prepareBackupRestore, runBackup, saveBackupSettings, type BackupFile, type BackupStatus } from "../../api.js";
import { currentLocale, N_, t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { Button, Checkbox, NativeInput, TextInput } from "../../ui/primitives/controls";
import { FolderPicker, size } from "./RagLocationSection.js";

const ERRORS: Record<string, string> = {
  BACKUP_PASSWORD_TOO_SHORT: N_("Hasło kopii musi mieć co najmniej 12 znaków."),
  BACKUP_PASSWORD_WRONG: N_("To nie jest hasło tej kopii."),
  BACKUP_FOLDER_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę folderu, np. E:\\Kopie Lex Machina."),
  BACKUP_FOLDER_INSIDE_DATA: N_("Ten folder leży w danych aplikacji. Wybierz inny, najlepiej na innym dysku."),
  BACKUP_FOLDER_UNAVAILABLE: N_("Folder kopii jest niedostępny: sprawdź, czy dysk jest podłączony i czy można w nim zapisywać."),
  BACKUP_NO_SPACE: N_("Na dysku brakuje miejsca."),
  BACKUP_RUNNING: N_("Kopia właśnie się tworzy."),
  BACKUP_FILE_UNKNOWN: N_("To nie jest kopia danych Lex Machina."),
  BACKUP_FILE_DAMAGED: N_("Plik kopii jest uszkodzony albo niepełny. Wybierz inną kopię."),
  BACKUP_VERSION_NEWER: N_("Tę kopię zrobiła nowsza wersja aplikacji. Najpierw zaktualizuj aplikację."),
  BACKUP_FAILED: N_("Nie udało się zrobić kopii.")
};
export const backupError = (code: string): string => (ERRORS[code] ? t(ERRORS[code]!) : code);
const when = (iso: string): string => new Date(iso).toLocaleString(currentLocale(), { dateStyle: "medium", timeStyle: "short" });

/** One line: what protects the firm's files now. */
export function backupSummary(status: BackupStatus): string {
  if (!status.configured) return t("Kopia nie jest włączona. Po awarii dysku akta spraw przepadną.");
  if (!status.lastAt) return t("Nie ma jeszcze żadnej kopii.");
  return t("Ostatnia kopia: {date}, {files} plików, {size}.", { date: when(status.lastAt), files: status.lastFiles, size: size(status.lastSize) });
}

/** The copy of the firm's data: a folder, a password, once a day; and putting a copy back. */
export function BackupSection() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [view, setView] = useState<"" | "settings" | "restore">("");
  const [folder, setFolder] = useState("");
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [daily, setDaily] = useState(true);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    getBackupStatus().then(setStatus).catch((failure: unknown) => setError(failure instanceof ApiError ? failure.code : String(failure)));
  }, []);

  async function act(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (failure) {
      setError(backupError(failure instanceof ApiError ? failure.code : String(failure)));
    } finally {
      setBusy(false);
    }
  }

  function open(next: "settings" | "restore"): void {
    setView(next);
    setFolder(status?.folder ?? "");
    setDaily(status?.daily ?? true);
    setPassword("");
    setRepeated("");
    setFiles(null);
    setChosen("");
    setPicking(false);
    setError("");
    setMessage("");
    if (next === "restore" && status?.folder) void look(status.folder);
  }

  const look = (place: string) => listBackupFiles(place).then(({ files: found }) => { setFiles(found); setChosen(found[0]?.file ?? ""); }).catch(() => setFiles([]));

  const save = () => act(async () => {
    if (password !== repeated) {
      setError(t("Hasła nie są takie same."));
      return;
    }
    const saved = await saveBackupSettings({ folder, daily, keep: status?.keep ?? 7, ...(password ? { password } : {}) });
    setStatus(saved);
    setView("");
    setMessage(t("Zapisano. Trwa pierwsza kopia…"));
    setStatus(await runBackup());
    setMessage(t("Kopia gotowa."));
  });

  const restore = () => act(async () => {
    const prepared = await prepareBackupRestore(chosen, password);
    setStatus(prepared.status);
    setView("");
    setPassword("");
  });

  if (!status) return null;
  const folderField = (
    <>
      <span className="rag-location-edit">
        <TextInput aria-label={t("Folder kopii")} placeholder={t("Folder kopii, najlepiej na innym dysku")} value={folder} maxLength={400} disabled={busy} onChange={(event) => setFolder(event.target.value)} onBlur={() => view === "restore" && folder && void look(folder)} />
        <Button type="button" disabled={busy} onClick={() => setPicking((shown) => !shown)}>{t("Wybierz folder…")}</Button>
      </span>
      {picking ? <FolderPicker start={folder} onPick={(picked) => { setFolder(picked); setPicking(false); if (view === "restore") void look(picked); }} onClose={() => setPicking(false)} /> : null}
    </>
  );
  return (
    <section className="core-law-updates rag-location">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Kopia zapasowa akt")}
            <InfoTip>
              {t("Jeden zaszyfrowany plik ze sprawami, dokumentami, pismami, kontami, wzorami i ustawieniami. Bazy orzeczeń i aktów prawnych nie wchodzą do kopii, bo aplikacja pobierze je ponownie. Zostaje 7 ostatnich kopii. Bez hasła kopii nie da się odtworzyć: zapisz je poza tym komputerem.")}
            </InfoTip>
          </strong>
        </div>
      </div>
      {status.restoreReady ? (
        <p className="rag-location-pending">
          {t("Kopia jest gotowa do odtworzenia. Zamknij aplikację i uruchom ją ponownie: dane z kopii zastąpią obecne, a obecne trafią do osobnego folderu obok. Zalogujesz się hasłem z dnia kopii.")}{" "}
          <Button type="button" disabled={busy} onClick={() => void act(async () => setStatus(await cancelBackupRestore()))}>{t("Anuluj odtworzenie")}</Button>
        </p>
      ) : (
        <p className={status.configured && !status.lastError ? "rag-location-size" : "rag-location-pending"}>
          {backupSummary(status)} {status.configured ? <code>{status.folder}</code> : null} {status.configured && !status.daily ? t("Codzienna kopia jest wyłączona.") : null}
        </p>
      )}
      {status.lastError ? <p className="field-error">{t("Ostatnia próba nie powiodła się: {reason}", { reason: backupError(status.lastError) })}</p> : null}
      {view ? (
        <div className="rag-location-form">
          {folderField}
          {view === "settings" ? (
            <>
              <span className="rag-location-edit">
                <TextInput type="password" autoComplete="new-password" aria-label={t("Hasło kopii")} placeholder={status.configured ? t("Nowe hasło kopii (puste: bez zmiany)") : t("Hasło kopii, co najmniej 12 znaków")} value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} />
                <TextInput type="password" autoComplete="new-password" aria-label={t("Powtórz hasło kopii")} placeholder={t("Powtórz hasło kopii")} value={repeated} disabled={busy} onChange={(event) => setRepeated(event.target.value)} />
              </span>
              <label><Checkbox checked={daily} disabled={busy} onChange={(event) => setDaily(event.target.checked)} /> {t("Rób kopię codziennie")}</label>
            </>
          ) : (
            <>
              {files?.length ? (
                <ul className="backup-files">
                  {files.map((item) => (
                    <li key={item.file}><label><NativeInput type="radio" name="backup-file" checked={chosen === item.file} disabled={busy} onChange={() => setChosen(item.file)} /> {when(item.createdAt)} <small>{size(item.size)}, {t("wersja {version}", { version: item.version })}</small></label></li>
                  ))}
                </ul>
              ) : files ? <p className="rag-location-size">{t("W tym folderze nie ma kopii.")}</p> : null}
              <span className="rag-location-edit">
                <TextInput type="password" autoComplete="off" aria-label={t("Hasło kopii")} placeholder={t("Hasło kopii")} value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} />
              </span>
            </>
          )}
          <span className="rag-location-edit">
            {view === "settings" ? (
              <Button type="button" variant="primary" disabled={busy || !folder.trim() || (!status.configured && !password)} onClick={() => void save()}>{t("Zapisz i zrób kopię")}</Button>
            ) : (
              <Button type="button" variant="primary" disabled={busy || !chosen || !password} onClick={() => void restore()}>{t("Przygotuj odtworzenie")}</Button>
            )}
            <Button type="button" disabled={busy} onClick={() => setView("")}>{t("Anuluj")}</Button>
          </span>
        </div>
      ) : (
        <span className="rag-location-edit">
          {status.configured ? <Button type="button" variant="primary" disabled={busy || status.running} onClick={() => void act(async () => { setStatus(await runBackup()); setMessage(t("Kopia gotowa.")); })}>{t("Zrób kopię teraz")}</Button> : null}
          <Button type="button" variant={status.configured ? "secondary" : "primary"} disabled={busy} onClick={() => open("settings")}>{status.configured ? t("Zmień ustawienia") : t("Włącz kopię")}</Button>
          <Button type="button" disabled={busy || status.restoreReady} onClick={() => open("restore")}>{t("Odtwórz z kopii")}</Button>
        </span>
      )}
      {busy ? <p className="rag-location-message" role="status">{t("Trwa…")}</p> : null}
      {message ? <p className="rag-location-message">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
