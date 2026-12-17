import { Button, Checkbox, TextInput } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./dedup.css";
import {
  ApiError,
  applyCaseLawDedup,
  connectionDropped,
  applyLawDedup,
  cancelCaseLawDedup,
  cancelLawDedup,
  getCaseLawDedup,
  getLawDedup,
  inspectCaseLawDedup,
  inspectLawDedup,
  type CaseLawDedupReport,
  type CaseLawDedupStatus,
  type LawDedupReport,
  type LawDedupStatus
} from "../../api.js";

// Why a chosen copy was not removed (runtime case-law-dedup.ts, law-dedup.ts).
const SKIPPED: Record<string, string> = {
  NOT_IN_REPORT: N_("nie ma jej w raporcie"),
  ORIGINAL_PROTECTED: N_("to oryginał, zawsze zostaje"),
  ORIGINAL_MISSING: N_("oryginału już nie ma, kopia zostaje"),
  ALREADY_REMOVED: N_("już usunięta"),
  COPY_NOW_OFFICIAL: N_("pobrana tymczasem ze źródła urzędowego, zostaje"),
  NO_LONGER_SAME: N_("treść zmieniła się od sprawdzenia, kopia zostaje"),
  BUSY: N_("trwa pobieranie kopii prawa, spróbuj później"),
  SOURCE_BUSY: N_("jej źródło jest właśnie pobierane, usuń ją po zakończeniu")
};

const ERRORS: Record<string, string> = {
  CASE_LAW_DEDUP_BUSY: N_("Trwa pobieranie albo budowa bazy orzeczeń. Usuń kopie, gdy się zakończy."),
  CASE_LAW_DEDUP_REPORT_STALE: N_("Raport jest nieaktualny. Sprawdź duplikaty ponownie."),
  LAW_DEDUP_REPORT_STALE: N_("Raport jest nieaktualny. Sprawdź duplikaty ponownie."),
  LAW_DEDUP_BUSY: N_("Trwa pobieranie albo sprawdzanie kopii prawa. Usuń kopie, gdy się zakończy."),
  LAW_DEDUP_ALREADY_RUNNING: N_("Sprawdzanie już trwa."),
  CASE_LAW_DEDUP_ALREADY_RUNNING: N_("Sprawdzanie już trwa."),
  CASE_LAW_DATABASE_EMPTY: N_("Baza orzeczeń jest pusta.")
};

const CLASS_LABELS: Record<string, string> = {
  OFFICIAL: N_("źródło urzędowe"),
  COPY: N_("kopia z otwartego zbioru"),
  UNOFFICIAL: N_("SAOS (nieurzędowy)"),
  SECONDARY: N_("baza wtórna")
};

export const errorText = (failure: unknown): string => {
  // The desktop window lost the answer (os error 10060): the program was busy, e.g. downloading the base.
  if (connectionDropped(failure)) return t("Program nie odpowiedział na czas, bo wykonuje inną pracę (np. pobieranie bazy). Stan sprawdzania odświeży się sam; jeśli się nie rozpoczęło, spróbuj ponownie za chwilę.");
  const code = failure instanceof ApiError ? failure.code : String(failure);
  return ERRORS[code] ? t(ERRORS[code]!) : code;
};

const percent = (value: number): string => `${(value * 100).toLocaleString("pl-PL", { maximumFractionDigits: 1 })}%`;
const day = (iso: string | null) => (iso ?? "").slice(0, 10);

type Row = { key: string; title: string; detail: string; measure: string; removable: boolean; note?: string; filter: string; search: string };
type Group = { id: string; title: string; detail: string; filter: string; copies: Row[] };

function summary(results: Array<{ status: string }>): string {
  const removed = results.filter((item) => item.status === "REMOVED").length;
  const skipped = new Map<string, number>();
  for (const item of results) if (item.status !== "REMOVED") skipped.set(item.status, (skipped.get(item.status) ?? 0) + 1);
  const reasons = [...skipped].map(([status, count]) => `${t(SKIPPED[status] ?? status)} (${count})`).join(", ");
  return reasons ? t("Usunięto kopii: {removed}. Pominięto: {reasons}.", { removed, reasons }) : t("Usunięto kopii: {removed}.", { removed });
}

/**
 * A report's groups: the original kept (no checkbox) and its copies to choose. Filters in one
 * block, result count, "select all visible" with a partial state, removal only while selected.
 */
function DedupList({
  groups,
  filters,
  busy,
  onRemove
}: {
  groups: Group[];
  filters: Array<{ value: string; label: string }>;
  busy: boolean;
  onRemove: (keys: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const all = groups.reduce((sum, group) => sum + group.copies.length, 0);
  const listed = useMemo(() => {
    const wanted = query.trim().toLocaleLowerCase("pl");
    return groups
      .map((group) => ({
        ...group,
        copies: group.copies.filter((row) => (!filter || row.filter === filter || group.filter === filter) && (!wanted || `${group.title} ${row.search}`.toLocaleLowerCase("pl").includes(wanted)))
      }))
      .filter((group) => group.copies.length);
  }, [groups, query, filter]);
  const visible = useMemo(() => listed.flatMap((group) => group.copies.filter((row) => row.removable).map((row) => row.key)), [listed]);
  const shown = listed.reduce((sum, group) => sum + group.copies.length, 0);

  // Selection covers only what is listed and can be removed.
  useEffect(() => {
    setSelected((current) => {
      const keep = new Set(visible);
      const next = new Set([...current].filter((key) => keep.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  return (
    <>
      <div className="case-access-filters" role="search">
        <div className="case-access-filters-row">
          <label className="case-access-filter-search">
            {t("Szukaj")}
            <TextInput type="search" value={query} placeholder={t("Nazwa, sygnatura albo numer aktu")} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <ChoiceSelect label={t("Rodzaj")} value={filter} onValueChange={setFilter} options={[{ value: "", label: t("Wszystkie") }, ...filters]} />
        </div>
        <div className="case-access-results">
          <span>{t("Wyświetlono kopii: {shown} z {all}", { shown, all })}</span>
          {query || filter ? (
            <Button variant="link" type="button" onClick={() => { setQuery(""); setFilter(""); }}>
              {t("Wyczyść filtry")}
            </Button>
          ) : null}
        </div>
      </div>
      <div className={selected.size ? "case-access-list-head has-selection" : "case-access-list-head"}>
        <label className="case-access-select-all">
          <Checkbox
            ref={(element) => {
              if (element) element.indeterminate = selected.size > 0 && selected.size < visible.length;
            }}
            checked={visible.length > 0 && selected.size === visible.length}
            disabled={busy || visible.length === 0}
            onChange={(event) => setSelected(event.target.checked ? new Set(visible) : new Set())}
          />
          {selected.size ? t("Zaznaczono {count}", { count: selected.size }) : t("Zaznacz wszystkie widoczne kopie ({count})", { count: visible.length })}
        </label>
        {selected.size ? (
          <>
            <Button variant="link" type="button" disabled={busy} onClick={() => setSelected(new Set())}>
              {t("Odznacz")}
            </Button>
            <Button type="button" disabled={busy} onClick={() => onRemove([...selected])}>
              {t("Usuń zaznaczone kopie ({count})", { count: selected.size })}
            </Button>
          </>
        ) : null}
      </div>
      {listed.length ? (
        <ul className="dedup-groups">
          {listed.map((group) => (
            <li key={group.id} className="dedup-group">
              <div className="dedup-original">
                <span className="dedup-badge">{t("Oryginał - zostaje")}</span>
                <strong>{group.title}</strong>
                <small className="field-help"> {group.detail}</small>
              </div>
              <ul>
                {group.copies.map((row) => (
                  <li key={row.key} className="dedup-copy">
                    <Checkbox
                      aria-label={t("Zaznacz kopię {name}", { name: row.title })}
                      checked={selected.has(row.key)}
                      disabled={busy || !row.removable}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(row.key);
                          else next.delete(row.key);
                          return next;
                        })
                      }
                    />
                    <span>
                      {row.title}
                      <small className="field-help"> {row.detail} · {row.measure}{row.note ? ` · ${row.note}` : ""}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : (
        <p className="field-help">{all ? t("Brak trafień.") : t("Nie znaleziono duplikatów.")}</p>
      )}
    </>
  );
}

const LAW_KINDS: Record<string, string> = {
  CORE_LAW: N_("kopia prawa podstawowego"),
  OFFICIAL_TEXT: N_("tekst urzędowy spoza Dziennika Ustaw"),
  CASE_LAW_CACHE: N_("orzeczenie w pamięci podręcznej")
};

const LAW_ORIGINALS: Record<string, string> = {
  CORE_LAW: N_("tekst jednolity, z którego korzysta asystent"),
  OFFICIAL_TEXT: N_("tekst czytany ze źródła"),
  CASE_LAW_CACHE: N_("biblioteka orzeczeń")
};

function lawGroups(report: LawDedupReport): Group[] {
  return report.groups.map((group) => ({
    id: group.groupId,
    title: group.kind === "CORE_LAW" ? `${group.title} · ${group.original.label}` : group.original.label,
    detail: t("{kind}, pobrane {date}", { kind: t(LAW_ORIGINALS[group.kind] ?? group.kind), date: day(group.original.fetchedAt) }),
    filter: group.kind,
    copies: group.copies.map((copy) => ({
      key: copy.ref,
      title: copy.label,
      detail: t("{kind}, pobrane {date}", { kind: t(LAW_KINDS[group.kind] ?? group.kind), date: day(copy.fetchedAt) }),
      measure: copy.identical ? t("tekst zgodny (100%)") : t("zgodność tekstu {value}", { value: percent(Math.min(copy.contain, copy.dice)) }),
      removable: true,
      filter: group.kind,
      search: `${group.title} ${copy.label}`
    }))
  }));
}

function caseLawGroups(report: CaseLawDedupReport, writing: readonly string[] = []): Group[] {
  // A source downloading now holds only its own copies (and the copies of its originals).
  const held = new Set(writing);
  return report.groups.map((group) => ({
    id: group.groupId,
    title: [group.original.court, group.original.signatures[0], day(group.original.date)].filter(Boolean).join(" "),
    detail: t("{source}, {kind}", { source: `${group.original.source} (${t(CLASS_LABELS[group.original.class] ?? group.original.class)})`, kind: group.original.kind ?? "" }),
    filter: "",
    copies: group.copies.map((copy) => ({
      key: copy.id,
      title: `${copy.source} · ${copy.signatures[0] ?? ""}`,
      detail: t("{kind}, pobrane {date}", { kind: t(CLASS_LABELS[copy.class] ?? copy.class), date: day(copy.fetchedAt) }),
      measure: copy.identical ? t("tekst zgodny (100%)") : t("zgodność tekstu {value}", { value: percent(copy.contain) }),
      removable: copy.class !== "OFFICIAL" && !held.has(copy.source) && !held.has(group.original.source),
      ...(copy.class !== "OFFICIAL" && (held.has(copy.source) || held.has(group.original.source)) ? { note: t("źródło w trakcie pobierania") } : {}),
      filter: copy.class,
      search: `${copy.source} ${copy.signatures.join(" ")} ${copy.court}`
    }))
  }));
}

function LawDedup() {
  const [status, setStatus] = useState<LawDedupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const refresh = useCallback(() => getLawDedup().then(setStatus).catch((failure: unknown) => setError(errorText(failure))), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const running = Boolean(status?.job);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [running, refresh]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (failure) {
      setError(errorText(failure));
      // A lost answer may still have started the work: its state is read again.
      if (connectionDropped(failure)) void refresh();
    } finally {
      setBusy(false);
    }
  };
  const report = status?.report ?? null;
  const groups = useMemo(() => (report ? lawGroups(report) : []), [report]);
  if (!status) return null;
  return (
    <div className="dedup-block">
      <h3>
        {t("Akty prawne")}
        <InfoTip>{t("Kopia prawa podstawowego z Dziennika Ustaw, teksty urzędowe spoza niego (np. kodeksy etyki) i orzeczenia zapisane w bibliotece. Oryginałem jest tekst, z którego korzysta asystent: najnowszy tekst jednolity, tekst czytany ze źródła albo wpis w bibliotece orzeczeń. Kopią jest starszy plik tego samego aktu albo kopia w pamięci podręcznej o tej samej treści. Orzeczeń zapisanych w aktach spraw sprawdzanie nie obejmuje.")}</InfoTip>
      </h3>
      {status.job ? (
        <p className="field-help" role="status">
          {status.job.cancelling ? t("Zatrzymywanie…") : t("Sprawdzanie: {done} z {total} pozycji.", { done: status.job.done, total: status.job.total })}
        </p>
      ) : report ? (
        <p className="field-help">
          {t("Sprawdzono {date}: akty {acts}, teksty urzędowe {texts}, orzeczenia w bibliotece {cached}; kopii {copies}.", {
            date: report.finishedAt.slice(0, 16).replace("T", " "),
            acts: report.checked.CORE_LAW,
            texts: report.checked.OFFICIAL_TEXT,
            cached: report.checked.CASE_LAW_CACHE,
            copies: report.copies
          })}
          {report.libraryOff ? ` ${t("Biblioteka orzeczeń jest wyłączona: pobrane orzeczenia są używane bezpośrednio i nie są kopiami.")}` : ""}
          {report.cancelled ? ` ${t("Sprawdzanie przerwano: raport jest niepełny.")}` : ""}
        </p>
      ) : (
        <p className="field-help">{t("Sprawdzenie niczego nie zmienia. Kopie usuwasz dopiero po przejrzeniu raportu.")}</p>
      )}
      {status.failed?.error ? <p className="field-error">{t("Sprawdzanie nie powiodło się: {error}", { error: status.failed.error })}</p> : null}
      {status.busy ? <p className="field-help">{t("Trwa pobieranie albo sprawdzanie kopii prawa: kopie aktów można usunąć po jego zakończeniu.")}</p> : null}
      {status.job ? (
        <Button type="button" disabled={busy || status.job.cancelling} onClick={() => void act(async () => { await cancelLawDedup(); await refresh(); })}>
          {t("Zatrzymaj")}
        </Button>
      ) : (
        <Button type="button" disabled={busy} onClick={() => void act(async () => { await inspectLawDedup(); await refresh(); })}>
          {t("Sprawdź duplikaty")}
        </Button>
      )}
      {report && !status.job ? (
        <DedupList
          groups={groups}
          busy={busy}
          filters={["CORE_LAW", "OFFICIAL_TEXT", "CASE_LAW_CACHE"].map((value) => ({ value, label: t(LAW_KINDS[value]!) }))}
          onRemove={(refs) => {
            if (!window.confirm(t("Usunąć zaznaczone kopie ({count})? Oryginały zostają. Każda kopia zostanie przed usunięciem sprawdzona ponownie.", { count: refs.length }))) return;
            void act(async () => {
              const result = await applyLawDedup(report.reportId, refs);
              setMessage(summary(result.results));
              await refresh();
            });
          }}
        />
      ) : null}
      {message ? <p className="field-help" role="status">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}

function CaseLawDedup() {
  const [status, setStatus] = useState<CaseLawDedupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const refresh = useCallback(() => getCaseLawDedup().then(setStatus).catch((failure: unknown) => setError(errorText(failure))), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const running = Boolean(status?.job);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [running, refresh]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (failure) {
      setError(errorText(failure));
      // A lost answer may still have started the work: its state is read again.
      if (connectionDropped(failure)) void refresh();
    } finally {
      setBusy(false);
    }
  };
  const report = status?.report ?? null;
  const writing = status?.busy ?? [];
  const groups = useMemo(() => (report ? caseLawGroups(report, writing) : []), [report, writing.join(",")]);
  if (!status) return null;
  return (
    <div className="dedup-block">
      <h3>
        {t("Orzeczenia, interpretacje, akty prawa miejscowego i rozstrzygnięcia organów")}
        <InfoTip>{t("Cała baza serwera: orzeczenia sądów, interpretacje podatkowe i inne, akty prawa miejscowego, rozstrzygnięcia organów i materiały Sejmu. To samo orzeczenie zapisane więcej niż raz: ta sama sygnatura, data i rodzaj oraz zgodny tekst. Oryginałem jest zawsze dokument ze źródła urzędowego; gdy go brak, najwcześniej pobrana kopia. Usunięta kopia znika też z wyszukiwania po znaczeniu.")}</InfoTip>
      </h3>
      {status.job ? (
        <p className="field-help" role="status">
          {status.job.cancelling ? t("Zatrzymywanie…") : t("Sprawdzanie: {done} z {total} sygnatur.", { done: status.job.done, total: status.job.total })}
        </p>
      ) : report ? (
        <p className="field-help">
          {t("Sprawdzono {date}: sygnatur z więcej niż jednym dokumentem {keys}, kopii {copies}.", { date: report.finishedAt.slice(0, 16).replace("T", " "), keys: report.keys, copies: report.copies })}
          {report.untested ? ` ${t("Bez tekstu do porównania (pominięte): {count}.", { count: report.untested })}` : ""}
          {report.truncated ? ` ${t("Pokazano pierwsze {count} grup.", { count: report.groups.length })}` : ""}
          {report.cancelled ? ` ${t("Sprawdzanie przerwano: raport jest niepełny.")}` : ""}
        </p>
      ) : (
        <p className="field-help">{t("Sprawdzenie niczego nie zmienia. Kopie usuwasz dopiero po przejrzeniu raportu.")}</p>
      )}
      {status.failed?.error ? <p className="field-error">{t("Sprawdzanie nie powiodło się: {error}", { error: status.failed.error })}</p> : null}
      {status.busy.length ? <p className="field-help">{t("Trwa pobieranie bazy ({sources}): kopie z tych źródeł usuniesz po jego zakończeniu, pozostałe już teraz.", { sources: status.busy.join(", ") })}</p> : null}
      {status.job ? (
        <Button type="button" disabled={busy || status.job.cancelling} onClick={() => void act(async () => { await cancelCaseLawDedup(); await refresh(); })}>
          {t("Zatrzymaj")}
        </Button>
      ) : (
        <Button type="button" disabled={busy} onClick={() => void act(async () => { await inspectCaseLawDedup(); await refresh(); })}>
          {t("Sprawdź duplikaty")}
        </Button>
      )}
      {report && !status.job && report.orphanVectors > 0 ? (
        <p className="field-help">
          {t("Wyszukiwanie po znaczeniu ma wpisy usuniętych orzeczeń: {count}.", { count: report.orphanVectors })}{" "}
          <Button variant="link" type="button" disabled={busy || status.busy.length > 0} onClick={() => void act(async () => {
            const result = await applyCaseLawDedup(report.reportId, [], true);
            setMessage(t("Usunięto wpisy: {count}.", { count: result.orphanVectorsRemoved }));
            await refresh();
          })}>
            {t("Wyczyść")}
          </Button>
        </p>
      ) : null}
      {report && !status.job ? (
        <DedupList
          groups={groups}
          busy={busy || status.busy.some((item) => item.startsWith("proces "))}
          filters={["COPY", "UNOFFICIAL", "SECONDARY"].map((value) => ({ value, label: t(CLASS_LABELS[value]!) }))}
          onRemove={(ids) => {
            if (!window.confirm(t("Usunąć zaznaczone kopie ({count}) z bazy orzeczeń? Oryginały zostają. Każda kopia zostanie przed usunięciem sprawdzona ponownie.", { count: ids.length }))) return;
            void act(async () => {
              const result = await applyCaseLawDedup(report.reportId, ids);
              setMessage(summary(result.results));
              await refresh();
            });
          }}
        />
      ) : null}
      {message ? <p className="field-help" role="status">{message}</p> : null}
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}

/** "Deduplikacja": inspection first (changes nothing), then removal of the chosen copies; the original always stays. */
export function DedupSection({ admin }: { admin: boolean }) {
  // The rulings database and the copies of the law are one for the installation: the administrator's.
  if (!admin) return null;
  return (
    <section className="core-law-updates dedup-section">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Duplikaty w bazie RAG")}
            <InfoTip>{t("Baza RAG to orzeczenia, interpretacje, akty prawa miejscowego i akty prawne, z których korzysta asystent. Dokumentów spraw sprawdzanie nie obejmuje. Najpierw sprawdź duplikaty: raport pokazuje grupy tych samych treści, a w każdej oryginał, który zawsze zostaje, i jego kopie ze stopniem zgodności. Potem zaznacz kopie do usunięcia.")}</InfoTip>
          </strong>
        </div>
      </div>
      <CaseLawDedup />
      <LawDedup />
    </section>
  );
}
