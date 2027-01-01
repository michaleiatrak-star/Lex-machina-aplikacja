import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getPublishedBases, stopPublishedBases, takePublishedBases, type CaseLawServerStatus, type PublishedPackage, type PublishedProgress } from "../../api.js";
import { N_, t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { Button, Checkbox } from "../../ui/primitives/controls";

const ERRORS: Record<string, string> = {
  PUBLISHED_BASE_NO_ROOM: N_("Za mało miejsca na dysku na tę bazę."),
  PUBLISHED_BASE_DAMAGED: N_("Pobrany plik nie zgadza się z sumą kontrolną. Spróbuj ponownie później."),
  PUBLISHED_BASE_MISSING: N_("Tej bazy nie ma w repozytorium paczek."),
  CASE_LAW_PACKAGE_FORMAT_UNKNOWN: N_("Paczka ma nieznany format.")
};
const megabytes = (bytes: number): string => (bytes / 1024 ** 2).toLocaleString("pl-PL", { maximumFractionDigits: bytes < 10 * 1024 ** 2 ? 1 : 0 });
const active = (item: PublishedProgress | undefined): boolean => item !== undefined && ["WAITING", "DOWNLOADING", "IMPORTING"].includes(item.state);

export function progressLine(item: PublishedProgress): string {
  const loaded = t("nowych {added}, naprawionych {repaired}", { added: item.imported - item.repaired, repaired: item.repaired });
  if (item.state === "WAITING") return t("czeka w kolejce");
  if (item.state === "FAILED") return t("przerwane: {reason}", { reason: ERRORS[item.error ?? ""] ? t(ERRORS[item.error!]!) : t("brak połączenia z repozytorium paczek") });
  if (item.state === "STOPPED") return t("zatrzymane; {loaded}", { loaded });
  if (item.state === "DONE") return item.files ? t("gotowe; {loaded}", { loaded }) : t("wszystko już wczytane");
  const values = { file: item.filesDone + 1, files: item.files, done: megabytes(item.bytesDone), all: megabytes(item.bytes), loaded };
  return item.state === "DOWNLOADING" ? t("pobieranie pliku {file} z {files} ({done} z {all} MB); {loaded}", values) : t("wczytywanie pliku {file} z {files}; {loaded}", values);
}

/** The ready bases on GitHub: a source's first base, or what is missing or damaged in the one held here. */
export function PublishedBases({ server, onServer, onLoaded }: { server: CaseLawServerStatus; onServer: (server: CaseLawServerStatus) => void; onLoaded: () => void }) {
  const [packages, setPackages] = useState<PublishedPackage[] | null>(null);
  const [progress, setProgress] = useState<Record<string, PublishedProgress>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const headingId = useId();
  const working = Object.values(progress).some(active);
  const wasWorking = useRef(false);

  const look = useCallback(async (list: boolean) => {
    const reply = await getPublishedBases(!list);
    setProgress(reply.progress);
    onServer(reply.server);
    if (list) setPackages(reply.packages);
  }, [onServer]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void look(false).catch(() => undefined);
    // Once, for a download begun before this window was opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (wasWorking.current && !working) onLoaded();
    wasWorking.current = working;
    if (!working) return undefined;
    const timer = window.setInterval(() => void look(false).catch(() => undefined), 3_000);
    return () => window.clearInterval(timer);
  }, [working, look, onLoaded]);

  const held = new Map(server.sources.map((item) => [item.source, item.documents]));
  const names = new Map(server.sources.map((item) => [item.source, item.label]));
  const due = (packages ?? []).filter((item) => !active(progress[item.source]));
  const shown = Object.entries(progress);
  return (
    <div className="case-law-package" aria-labelledby={headingId} role="group">
      <h3 id={headingId}>
        {t("Gotowe bazy z GitHuba")}
        <InfoTip>
          {t(
            "Pierwszą bazę źródła aplikacja może wziąć gotową z repozytorium paczek danych, zamiast pobierać dokument po dokumencie; potem dociąga ze źródła już tylko nowe. W bazie, którą już masz, uzupełnia brakujące dokumenty i zastępuje uszkodzone (bez treści, z uciętym tekstem albo zgubionymi literami). Dokumentów, które u Ciebie są pełniejsze, nie zmienia. Każdy plik jest sprawdzany sumą kontrolną, a przerwane pobieranie idzie dalej od miejsca przerwania."
          )}
        </InfoTip>
      </h3>
      {packages ? (
        packages.length ? (
          <>
            <div className="case-access-list-head">
              <label className="case-access-select-all">
                <Checkbox
                  ref={(element) => {
                    if (element) element.indeterminate = chosen.size > 0 && chosen.size < due.length;
                  }}
                  checked={due.length > 0 && chosen.size === due.length}
                  disabled={busy || !due.length}
                  onChange={(event) => setChosen(event.target.checked ? new Set(due.map((item) => item.source)) : new Set())}
                />
                {chosen.size
                  ? t("Wybrano baz: {count} ({size} MB do pobrania)", { count: chosen.size, size: megabytes(due.filter((item) => chosen.has(item.source) && !item.taken).reduce((sum, item) => sum + item.bytes, 0)) })
                  : t("Wszystkie gotowe bazy ({count})", { count: packages.length })}
              </label>
            </div>
            <ul className="case-law-package-sources case-law-published">
              {packages.map((item) => (
                <li key={item.source}>
                  <label>
                    <Checkbox
                      checked={chosen.has(item.source)}
                      disabled={busy || active(progress[item.source])}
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
                      {item.label}{" "}
                      <small>
                        {item.taken
                          ? t("(wczytana, u Ciebie {held})", { held: held.get(item.source) ?? 0 })
                          : t("(w paczce {documents}, u Ciebie {held}; {size} MB)", { documents: item.documents, held: held.get(item.source) ?? 0, size: megabytes(item.bytes) })}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="field-help">{t("W repozytorium paczek nie ma teraz gotowych baz.")}</p>
        )
      ) : null}
      {shown.length ? (
        <ul className="case-law-published-progress" role="status">
          {shown.map(([source, item]) => (
            <li key={source}>
              {names.get(source) ?? source}: {progressLine(item)}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="case-law-package-actions">
        {packages ? (
          <Button
            type="button"
            variant="primary"
            disabled={busy || !chosen.size}
            onClick={() =>
              void act(async () => {
                const reply = await takePublishedBases([...chosen]);
                setProgress(reply.progress);
                setChosen(new Set());
              })
            }
          >
            {t("Pobierz i uzupełnij wybrane")}
          </Button>
        ) : null}
        <Button type="button" disabled={busy} onClick={() => void act(() => look(true))}>
          {packages ? t("Sprawdź ponownie") : t("Pokaż gotowe bazy")}
        </Button>
        {working ? (
          <Button type="button" disabled={busy} onClick={() => void act(async () => setProgress((await stopPublishedBases()).progress))}>
            {t("Zatrzymaj pobieranie")}
          </Button>
        ) : null}
        {busy ? <span className="field-help" role="status">{t("Trwa…")}</span> : null}
      </div>
      {failed ? <p className="chat-inline-error">{t("Nie udało się połączyć z repozytorium paczek.")}</p> : null}
    </div>
  );
}
