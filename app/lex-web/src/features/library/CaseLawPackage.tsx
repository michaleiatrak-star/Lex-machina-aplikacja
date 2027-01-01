import { Checkbox, Button, NativeInput } from "../../ui/primitives/controls";
import { N_, t } from "../../i18n";
import { useId, useRef, useState } from "react";
import { ApiError, chooseSavePath, exportCaseLawPackage, exportCaseLawPackageToFile, importCaseLawPackage, isDesktopShell, type CaseLawImportResult, type CaseLawServerStatus } from "../../api.js";
import { downloadBlob } from "../../app/services/download-file.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

const ERRORS: Record<string, string> = {
  CASE_LAW_PACKAGE_FORMAT_UNKNOWN: N_("To nie jest paczka bazy orzeczeń Lex Machina."),
  CASE_LAW_DATABASE_EMPTY: N_("Baza jest pusta: nie ma czego wyeksportować."),
  CASE_LAW_IMPORT_FAILED: N_("Nie udało się wczytać paczki."),
  AUTHORIZATION_DENIED: N_("Wczytać paczkę może tylko administrator.")
};

/** The source name of the repealed law in a package (the runtime's mcp-connector-routes). */
const REPEALED_LAW = "PRAWO_UCHYLONE";

/**
 * A package of the local database of rulings: built where a source answers only a browser (sn.pl
 * behind its check) and loaded on another installation. Each ruling keeps the source it came from;
 * the model searches this database first and asks the online sources only for what is missing.
 */
export function CaseLawPackage({
  server,
  library,
  onServer,
  onImported
}: {
  server: CaseLawServerStatus;
  library: number;
  onServer: (server: CaseLawServerStatus) => void;
  onImported: () => void;
}) {
  const held = [
    ...server.sources.filter((item) => item.documents > 0).map((item) => ({ source: item.source, name: item.label, documents: item.documents })),
    ...(server.repealedLaw ? [{ source: REPEALED_LAW, name: t("Prawo uchylone (akty)"), documents: server.repealedLaw }] : [])
  ];
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const total = held.reduce((sum, item) => sum + item.documents, 0);
  const selectedCount = held.filter((item) => chosen.has(item.source)).reduce((sum, item) => sum + item.documents, 0);

  const failure = (caught: unknown) => {
    const code = caught instanceof ApiError ? caught.code : String(caught);
    setError(ERRORS[code] ? t(ERRORS[code]!) : code);
  };

  async function exportPackage(): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (isDesktopShell()) {
        // The place chosen as for an import; the runtime writes the package straight into it.
        const filename = `orzeczenia-${new Date().toISOString().slice(0, 10)}.lexcl.gz`;
        const target = await chooseSavePath(filename, { name: t("Paczka orzeczeń"), extensions: ["gz"] });
        if (!target) return;
        const saved = await exportCaseLawPackageToFile([...chosen], target);
        setMessage(t("Zapisano paczkę: {path}", { path: saved.path }));
        return;
      }
      const { blob, filename } = await exportCaseLawPackage([...chosen]);
      await downloadBlob(blob, filename);
      setMessage(t("Paczka została pobrana."));
    } catch (caught) {
      failure(caught);
    } finally {
      setBusy(false);
    }
  }

  async function importPackage(file: File): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result: CaseLawImportResult & { server: CaseLawServerStatus } = await importCaseLawPackage(file);
      onServer(result.server);
      onImported();
      setMessage(
        t("Wczytano {imported} (w tym naprawionych {repaired}), pominięto {skipped} (już w bazie), błędnych wierszy {invalid}.", {
          repaired: result.repaired ?? 0,
          imported: result.imported,
          skipped: result.skipped,
          invalid: result.invalid
        })
      );
    } catch (caught) {
      failure(caught);
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="case-law-package" aria-labelledby={headingId} role="group">
      <h3 id={headingId}>
        {t("Paczka bazy (eksport i import)")}
        <InfoTip>
          {t(
            "Bazę z orzeczeniami, których aplikacja nie może pobrać sama (np. SN za zabezpieczeniem strony), zbuduj na komputerze, gdzie przechodzisz weryfikację, wyeksportuj i wczytaj tutaj. Każde orzeczenie zachowuje źródło. Prawo uchylone jest osobną pozycją: eksportujesz je tak samo, a wczytać możesz też gotowy plik law-history.sqlite.gz pobrany z repozytorium paczek danych. Model szuka najpierw w tej bazie, a w źródłach w sieci tylko tego, czego w niej nie ma."
          )}
        </InfoTip>
      </h3>
      {held.length ? (
        <>
          <div className="case-access-list-head">
            <label className="case-access-select-all">
              <Checkbox
                ref={(element) => {
                  if (element) element.indeterminate = chosen.size > 0 && chosen.size < held.length;
                }}
                checked={chosen.size === held.length}
                disabled={busy}
                onChange={(event) => setChosen(event.target.checked ? new Set(held.map((item) => item.source)) : new Set())}
              />
              {chosen.size
                ? t("Wybrano źródeł: {count} (dokumentów: {documents})", { count: chosen.size, documents: selectedCount })
                : t("Wszystkie źródła ({count}, dokumentów: {documents})", { count: held.length, documents: total })}
            </label>
          </div>
          <ul className="case-law-package-sources">
            {held.map((item) => (
              <li key={item.source}>
                <label>
                  <Checkbox
                    checked={chosen.has(item.source)}
                    disabled={busy}
                    onChange={(event) =>
                      setChosen((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(item.source);
                        else next.delete(item.source);
                        return next;
                      })
                    }
                  />
                  <span>
                    {item.name} <small>({item.documents})</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {library ? (
        <p className="field-help">{t("Paczka obejmie też orzeczenia z biblioteki pobrane w pracy nad sprawami: {count} (z wybranych źródeł albo wszystkie).", { count: library })}</p>
      ) : null}
      {!held.length && !library ? <p className="field-help">{t("Baza jest pusta. Wczytaj paczkę zbudowaną na innym komputerze.")}</p> : null}
      <div className="case-law-package-actions">
        <Button type="button" disabled={busy || (!held.length && !library)} onClick={() => void exportPackage()}>
          {chosen.size ? t("Eksportuj wybrane") : t("Eksportuj całą bazę")}
        </Button>
        <Button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
          {t("Wczytaj paczkę")}
        </Button>
        <NativeInput
          ref={fileInput}
          type="file"
          accept=".gz,.jsonl,application/gzip"
          hidden
          aria-label={t("Plik paczki bazy orzeczeń")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importPackage(file);
          }}
        />
        {busy ? <span className="field-help" role="status">{t("Trwa…")}</span> : null}
      </div>
      {message ? <p className="field-help" role="status">{message}</p> : null}
      {error ? <p className="chat-inline-error">{error}</p> : null}
    </div>
  );
}
