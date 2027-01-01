import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Panel } from "../../ui/layout/Panel";
import { Checkbox, TextInput, Button } from "../../ui/primitives/controls";
import "./library-search.css";
import { CaseLawBodies } from "./CaseLawBodies";
import { PublishedBases } from "./PublishedBases";
import { CaseLawPackage } from "./CaseLawPackage";
import { CaseLawSemanticRow } from "./CaseLawSemanticRow";
import { N_, t } from "../../i18n";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  ApiError,
  getCaseLawLibrary,
  removeCaseLawLibraryEntry,
  setCaseLawLibrary,
  type CaseLawCatalogEntry,
  type CaseLawServerStatus, buildCaseLawSource, resetCaseLawSource, runCaseLawSource } from "../../api.js";
import { CASE_RANGE_PRESETS, rangeForPreset, type CaseRangePreset } from "../cases/CaseAccessAdminPanel.js";
import { LawSourceVerification } from "./LawSourceVerification.js";
import { CheckWindowVerification } from "./CheckWindowVerification.js";
import { SnVerification } from "./SnVerification.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

function label(entry: CaseLawCatalogEntry): string {
  return [entry.court, entry.form, entry.signature, entry.date].filter(Boolean).join(" ") || entry.cardUrl;
}

type Sort = "date-desc" | "date-asc" | "fetched-desc" | "signature";
const SORT_LABELS: Record<Sort, string> = {
  "date-desc": N_("Data orzeczenia: najnowsze"),
  "date-asc": N_("Data orzeczenia: najstarsze"),
  "fetched-desc": N_("Ostatnio pobrane"),
  signature: N_("Sygnatura")
};
type RangeField = "date" | "fetched";

// The day an entry falls on for the range: the ruling's date or the day it was downloaded.
const dayOf = (entry: CaseLawCatalogEntry, field: RangeField) => ((field === "date" ? entry.date : entry.fetchedAt) ?? "").slice(0, 10);

/** Entries matching the court and date filters, in the chosen order (the text search runs on the server). */
export function filterCaseLaw(
  entries: readonly CaseLawCatalogEntry[],
  args: { court: string; sort: Sort; range: { from: string; to: string }; field: RangeField }
): CaseLawCatalogEntry[] {
  const listed = entries.filter((entry) => {
    if (args.court && entry.court !== args.court) return false;
    const day = dayOf(entry, args.field);
    if (args.range.from && (!day || day < args.range.from)) return false;
    if (args.range.to && (!day || day > args.range.to)) return false;
    return true;
  });
  const by = (key: (entry: CaseLawCatalogEntry) => string, desc = false) => (a: CaseLawCatalogEntry, b: CaseLawCatalogEntry) =>
    (desc ? -1 : 1) * key(a).localeCompare(key(b), "pl");
  if (args.sort === "date-desc") listed.sort(by((entry) => entry.date ?? "", true));
  else if (args.sort === "date-asc") listed.sort(by((entry) => entry.date ?? "9999"));
  else if (args.sort === "fetched-desc") listed.sort(by((entry) => entry.fetchedAt, true));
  else listed.sort(by((entry) => entry.signature ?? entry.cardUrl));
  return listed;
}

// NIL's folder of medical courts' rulings: opened in the application's window; the server downloads on
// that session (like sn.pl), with the rights the user has there.
const NIL_VERIFICATION = {
  url: "https://naczelnaizbalekarska.sharepoint.com/:f:/s/POS/EiRRs6eE8sNGtSJJRT69kHwBLaKO5R-jbumgeU3WZObHgg?e=VKXz6e",
  host: "naczelnaizbalekarska.sharepoint.com",
  label: "NIL"
};

// sn.pl asks for a captcha (Imperva): the build of SN waits until the session is confirmed here.
const SN_SEARCH_URL = "https://www.sn.pl/pl/wyszukiwarka-orzeczen";

const RPO_VERIFICATION = {
  url: "https://bip.brpo.gov.pl/sprawy-generalne/index.php?p_rodzaj=8779",
  host: "bip.brpo.gov.pl",
  label: "BIP RPO"
};

const RF_VERIFICATION = {
  url: "https://rf.gov.pl/dla-klientow/istotne-poglady-2/istotne-poglady/",
  host: "rf.gov.pl",
  label: "Rzecznik Finansowy"
};

const UOKIK_VERIFICATION = {
  url: "https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/",
  host: "decyzje.uokik.gov.pl",
  label: "Decyzje Prezesa UOKiK"
};

const SESSION_SOURCES: Record<string, { verification: typeof RPO_VERIFICATION; button: string }> = {
  NIL: { verification: NIL_VERIFICATION, button: N_("Otwórz folder NIL") }
};

// Checks passed in the system browser's window (runtime eli/checked-source-fetcher.ts): Imperva's (RPO,
// RF), F5's (UOKiK decisions, CBOSA) and the Portal Orzeczeń's picture code (SP, typed by the user;
// user 2026-12-09). Labels kept in Polish: the sources' own names.
const CHECK_WINDOW_SOURCES: Record<string, string> = {
  RPO: RPO_VERIFICATION.label,
  RF: RF_VERIFICATION.label,
  UOKIK: UOKIK_VERIFICATION.label,
  SP: "Portal Orzeczeń Sądów Powszechnych",
  CBOSA: "CBOSA (orzeczenia NSA i WSA)"
};

/** The source waits for the user (a check, a sign-in), not the application for its disk or its turn. */
export function needsUserWindow(run: CaseLawServerStatus["sources"][number]["lastRun"]): boolean {
  return Boolean(run?.waiting) && !run?.held;
}

export function runText(run: CaseLawServerStatus["sources"][number]["lastRun"]): string {
  if (!run) return "";
  // No run yet: only what the build waits for.
  if (!run.at) return run.waiting ?? "";
  const head = t("ostatni przebieg {date}: nowych {stored}, pominiętych duplikatów {duplicates}", {
    // The computer's own time: UTC stood an hour or two behind the clock.
    date: new Date(run.at).toLocaleString("sv-SE").slice(0, 16),
    stored: run.stored,
    duplicates: run.duplicates
  });
  if (run.waiting) return `${head} · ${run.waiting}`;
  if (!run.error) return head;
  // A network failure comes from the runtime in English: said in Polish.
  // The cause in brackets (ECONNRESET, ETIMEDOUT, HTTP 503) tells a blocked source from a slow one.
  // The runtime's diagnosis ("· diagnoza host: …", already in Polish) says where the connection
  // breaks: kept (before, the whole error became "brak połączenia ze źródłem" and the diagnosis of
  // 0.2.22 never reached the window).
  const at = run.error.indexOf(" · diagnoza ");
  const failure = at >= 0 ? run.error.slice(0, at) : run.error;
  const diagnosis = at >= 0 ? run.error.slice(at + 3) : "";
  const cause = /\(([A-Z_]{4,}|HTTP_\d{3})\)\s*$/u.exec(failure)?.[1] ?? /\b(HTTP_\d{3})\b/u.exec(failure)?.[1];
  const error = /fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network|aborted|timeout/iu.test(failure)
    ? `${cause ? t("brak połączenia ze źródłem ({cause})", { cause }) : t("brak połączenia ze źródłem")}${diagnosis ? ` · ${diagnosis}` : ""}`
    : run.error;
  return `${head} · ${t("błąd: {error}", { error })}`;
}

/**
 * The case-law library (off by default): every decision downloaded from an official source is
 * catalogued by court, signature and date, searchable here and by the model. In server mode the
 * list also shows the database of rulings the server downloads from bulk sources.
 */
export function CaseLawLibrarySection({ admin = false, inline = false }: { admin?: boolean; inline?: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [available, setAvailable] = useState(true);
  const [entries, setEntries] = useState<CaseLawCatalogEntry[]>([]);
  const [server, setServer] = useState<CaseLawServerStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [court, setCourt] = useState("");
  const [sort, setSort] = useState<Sort>("date-desc");
  const [preset, setPreset] = useState<CaseRangePreset>("all");
  const [range, setRange] = useState({ from: "", to: "" });
  const [field, setField] = useState<RangeField>("date");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titleId = useId();
  const [sessionWindow, setSessionWindow] = useState("");
  // A build stopped by a site's bot protection (sn.pl captcha, a folder needing sign-in) opens the
  // site's window by itself, as the chat does for sn.pl and the courts for their lists; once per source.
  const [autoOpened, setAutoOpened] = useState<string[]>([]);
  useEffect(() => {
    if (!admin || sessionWindow || !server || server.active) return;
    const blocked = server.sources.find(
      (item) => item.building && !item.refreshing && needsUserWindow(item.lastRun) && (item.source === "SN" || SESSION_SOURCES[item.source] || CHECK_WINDOW_SOURCES[item.source]) && !autoOpened.includes(item.source)
    );
    if (!blocked) return;
    setAutoOpened((current) => [...current, blocked.source]);
    setSessionWindow(blocked.source);
  }, [admin, server, sessionWindow, autoOpened]);

  const load = useCallback(async (search: string) => {
    try {
      const library = await getCaseLawLibrary(search);
      setEnabled(library.enabled);
      setAvailable(library.available);
      setEntries(library.entries);
      setServer(library.server ?? null);
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    }
  }, []);
  const reload = useCallback(() => void load(query), [load, query]);

  useEffect(() => {
    void load("");
  }, [load]);

  // While a source is being built, its counts are refreshed every few seconds.
  const working = Boolean(server?.sources.some((item) => item.running || item.building));
  useEffect(() => {
    if ((!open && !inline) || !working) return;
    const timer = window.setInterval(() => void load(query), 5000);
    return () => window.clearInterval(timer);
  }, [open, inline, working, load, query]);

  function build(source: string, stop: boolean): void {
    void buildCaseLawSource(source, stop)
      .then((reply) => setServer(reply.server))
      .catch((caught: unknown) => setError(caught instanceof ApiError ? caught.code : String(caught)));
  }

  // After a failure the source is built again from the start: its documents and place are removed.
  function reset(source: string, label: string, documents: number): void {
    if (!window.confirm(t("Zresetować źródło „{name}”? Usunie to {count} pobranych dokumentów i miejsce budowy; budowa zacznie się od początku.", { name: label, count: documents }))) return;
    setError("");
    void resetCaseLawSource(source)
      .then((reply) => setServer(reply.server))
      .catch((caught: unknown) => {
        const code = caught instanceof ApiError ? caught.code : String(caught);
        setError(code === "CASE_LAW_SOURCE_BUSY"
          ? t("Źródło „{name}” właśnie pobiera partię dokumentów: budowa została zatrzymana. Spróbuj zresetować je ponownie za chwilę.", { name: label })
          : code);
      });
  }

  const courts = useMemo(() => [...new Set(entries.map((entry) => entry.court).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pl")), [entries]);
  const listed = useMemo(() => filterCaseLaw(entries, { court, sort, range, field }), [entries, court, sort, range, field]);

  // Selection covers only what is listed: a filter change drops the hidden ones.
  useEffect(() => {
    setSelected((current) => {
      const visible = new Set(listed.map((entry) => entry.cardUrl));
      const next = new Set([...current].filter((url) => visible.has(url)));
      return next.size === current.size ? current : next;
    });
  }, [listed]);

  async function toggle(next: boolean): Promise<void> {
    setBusy(true);
    try {
      setEnabled((await setCaseLawLibrary(next)).enabled);
      await load(query);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove(urls: string[]): Promise<void> {
    setBusy(true);
    try {
      for (const url of urls) await removeCaseLawLibraryEntry(url);
      setSelected(new Set());
      await load(query);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const filtered = Boolean(query || court || range.from || range.to || sort !== "date-desc");
  const serverDocs = server?.sources.reduce((sum, item) => sum + item.documents, 0) ?? 0;
  const status = enabled ? t("pozycji: {count}", { count: entries.length }) : t("wyłączona");

  return (
    <section className={inline ? "core-law-updates library-workspace case-law-inline" : "core-law-updates"}>
      {!inline ? <Panel as="div" className="matter-compact-row">
        <span className="matter-compact-heading">
          <strong>
            {t("Baza orzeczeń (RAG)")}
            <InfoTip label={t("Co znajdę w bazie orzeczeń?")}>{t("Znajdziesz tu orzeczenia z oficjalnych baz. Szukaj według sądu, sygnatury lub daty. Na karcie przeczytasz orzeczenie i sprawdzisz jego źródło.")}</InfoTip>
          </strong>
          <span className={entries.length ? "matter-compact-count has-entries" : "matter-compact-count"}>
            {status}
            {server?.active ? ` · ${t("serwer: {count}", { count: serverDocs })}` : ""}
          </span>
        </span>
        <span className="matter-compact-actions">
          <Button
            type="button"
            aria-expanded={open}
            aria-controls={`${titleId}-body`}
            onClick={() => setOpen(!open)}
          >
            {open ? t("Zwiń") : t("Pokaż")}<span className="sr-only"> {t("Baza orzeczeń (RAG)")}</span>
          </Button>
        </span>
        {error && !open ? <p className="chat-error matter-compact-error">{error}</p> : null}
      </Panel> : null}
      <div
        id={`${titleId}-body`}
        className="case-law-inline-body"
        role="region"
        aria-labelledby={titleId}
        hidden={!open && !inline}
      >
        {(open || inline) && (
          <Panel className={`${inline ? "matter-section-dialog" : "settings-inline-details"} case-law-library-dialog`}>
            <div>
              <h2 id={titleId}>{t("Baza orzeczeń (RAG)")}</h2>
            </div>
            <label className="core-law-auto">
              <Checkbox checked={enabled} disabled={busy || !available || !admin} onChange={(event) => void toggle(event.target.checked)} />
              {t("Zapisuj pobrane orzeczenia w bazie")}
              <InfoTip label={t("Kiedy asystent korzysta z bazy orzeczeń?")}>{t("Jeśli włączysz bazę, asystent może przeszukiwać zebrane orzeczenia także w innych sprawach. Po wyłączeniu każde orzeczenie trafi tylko do akt sprawy, w której go użyto.")}</InfoTip>
            </label>
            {enabled ? (
              <>
                <div className="case-access-filters" role="search">
                  <form
                    className="case-access-filters-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void load(query);
                    }}
                  >
                    <label className="case-access-filter-search">
                      {t("Szukaj")}
                      <TextInput
                        type="search"
                        value={query}
                        placeholder={t("Sygnatura, sąd albo fraza z treści")}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    <ChoiceSelect
                      className="case-law-filter-court"
                      label={t("Sąd")}
                      value={court}
                      onValueChange={setCourt}
                      options={[
                        { value: "", label: t("Wszystkie sądy") },
                        ...courts.map((name) => ({ value: name, label: name }))
                      ]}
                    />
                    <ChoiceSelect
                      className="case-law-filter-sort"
                      label={t("Sortowanie")}
                      value={sort}
                      onValueChange={(value) => setSort(value as Sort)}
                      options={(Object.keys(SORT_LABELS) as Sort[]).map((key) => ({ value: key, label: t(SORT_LABELS[key]) }))}
                    />
                    <Button type="submit" className="case-law-filter-submit" disabled={busy}>
                      {t("Szukaj")}
                    </Button>
                  </form>
                  <div className="case-access-filters-row case-access-range">
                    <span className="case-access-filter-label">{t("Zakres")}</span>
                    <ChoiceSelect
                      label={t("Data, której dotyczy zakres")}
                      hideLabel
                      value={field}
                      onValueChange={(value) => setField(value as RangeField)}
                      options={[
                        { value: "date", label: t("data orzeczenia") },
                        { value: "fetched", label: t("data pobrania") }
                      ]}
                    />
                    <div className="case-access-chips" role="group" aria-label={t("Zakres dat")}>
                      {CASE_RANGE_PRESETS.map(([key, name]) => (
                        <Button variant="custom"
                          key={key}
                          type="button"
                          className={preset === key ? "case-access-chip active" : "case-access-chip"}
                          aria-pressed={preset === key}
                          onClick={() => {
                            setPreset(key);
                            const next = rangeForPreset(key, new Date(), { ...range, field: "created" });
                            setRange({ from: next.from, to: next.to });
                          }}
                        >
                          {t(name)}
                        </Button>
                      ))}
                    </div>
                    {preset === "custom" ? (
                      <span className="case-access-dates">
                        <label>
                          {t("od")}
                          <TextInput type="date" value={range.from} max={range.to || undefined} onChange={(event) => setRange({ ...range, from: event.target.value })} />
                        </label>
                        <label>
                          {t("do")}
                          <TextInput type="date" value={range.to} min={range.from || undefined} onChange={(event) => setRange({ ...range, to: event.target.value })} />
                        </label>
                      </span>
                    ) : null}
                  </div>
                  <div className="case-access-results">
                    <span>{t("Wyświetlono {shown} z {all}", { shown: listed.length, all: entries.length })}</span>
                    {filtered ? (
                      <Button variant="link"
                        type="button"
                        onClick={() => {
                          setCourt("");
                          setSort("date-desc");
                          setPreset("all");
                          setRange({ from: "", to: "" });
                          if (query) {
                            setQuery("");
                            void load("");
                          }
                        }}
                      >
                        {t("Wyczyść filtry")}
                      </Button>
                    ) : null}
                  </div>
                </div>
                {/* The library is shared by the installation: only the administrator removes from it. */}
                {admin ? <div className={selected.size ? "case-access-list-head has-selection" : "case-access-list-head"}>
                  <label className="case-access-select-all">
                    <Checkbox
                      ref={(element) => {
                        if (element) element.indeterminate = selected.size > 0 && selected.size < listed.length;
                      }}
                      checked={listed.length > 0 && selected.size === listed.length}
                      disabled={busy || listed.length === 0}
                      onChange={(event) => setSelected(event.target.checked ? new Set(listed.map((entry) => entry.cardUrl)) : new Set())}
                    />
                    {selected.size ? t("Zaznaczono {count}", { count: selected.size }) : t("Zaznacz wszystkie widoczne ({count})", { count: listed.length })}
                  </label>
                  {selected.size ? (
                    <>
                      <Button variant="link" type="button" disabled={busy} onClick={() => setSelected(new Set())}>
                        {t("Odznacz")}
                      </Button>
                      <Button type="button" disabled={busy} onClick={() => void remove([...selected])}>
                        {t("Usuń zaznaczone ({count})", { count: selected.size })}
                      </Button>
                    </>
                  ) : null}
                </div> : null}
                {listed.length ? (
                  <div className="case-law-list">
                    <ul>
                      {listed.map((entry) => (
                        <li key={entry.cardUrl}>
                          {admin ? <Checkbox
                            aria-label={t("Zaznacz {name}", { name: label(entry) })}
                            checked={selected.has(entry.cardUrl)}
                            disabled={busy}
                            onChange={(event) =>
                              setSelected((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.add(entry.cardUrl);
                                else next.delete(entry.cardUrl);
                                return next;
                              })
                            }
                          /> : null}
                          <span className="case-law-entry">
                            <a href={entry.cardUrl} target="_blank" rel="noreferrer" title={entry.cardUrl}>
                              {label(entry)}
                            </a>
                            <small> {t("· pobrane")} {entry.fetchedAt.slice(0, 10)}</small>
                            {entry.snippet ? <small className="field-help"> … {entry.snippet} …</small> : null}
                          </span>
                          {admin ? <Button variant="link" type="button" disabled={busy} onClick={() => void remove([entry.cardUrl])}>
                            {t("Usuń")}
                          </Button> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="field-help">{query || filtered ? t("Brak trafień.") : t("Baza jest pusta.")}</p>
                )}
              </>
            ) : null}
            {server && admin ? <PublishedBases server={server} onServer={setServer} onLoaded={reload} /> : null}
            {server ? <CaseLawPackage server={server} library={entries.length} onServer={setServer} onImported={() => void load(query)} /> : null}
            {server ? <CaseLawSemanticRow admin={admin} /> : null}
            {server ? (
              <div className="case-law-server">
                <h3>
                  {server.active ? t("Baza serwera — wszystkie orzeczenia") : t("Pełne bazy orzeczeń ze źródeł")}
                  <InfoTip>{t("W trybie serwerowym serwer pobiera całe oficjalne bazy orzeczeń (od najstarszych), potem już tylko nowe. Przerwane pobieranie wznawia się od miejsca zatrzymania. To samo orzeczenie z dwóch baz jest zapisywane raz.")}</InfoTip>
                </h3>
                {server.active ? (
                  <p className="field-help">
                    {t("Aktualizacja automatyczna co {minutes} min: najpierw pełne pobranie, potem dociągane są tylko nowe orzeczenia (przyrostowo).", {
                      minutes: server.schedule?.intervalMinutes ?? 10
                    })}
                    {server.schedule?.nextAt ? ` ${t("Następna: {time}.", { time: new Date(server.schedule.nextAt).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }) })}` : ""}
                  </p>
                ) : admin ? (
                  <p className="field-help">
                    {t("Automatycznie baza jest pobierana tylko w trybie serwerowym. Jako administrator możesz ją zbudować tutaj: pobieranie ruszy dopiero po kliknięciu „Buduj bazę” przy źródle i zakończy się samo, gdy źródło zostanie pobrane do końca. Przerwana budowa (zamknięcie aplikacji) wznawia się po ponownym uruchomieniu; po błędzie albo zatrzymaniu „Kontynuuj budowę” rusza od miejsca przerwania.")}
                  </p>
                ) : (
                  <p className="field-help">{t("Pobieranie działa w trybie serwerowym albo na żądanie administratora. Źródło pobrane w całości jest potem sprawdzane samo raz na dobę: nowe dokumenty, a raz w tygodniu braki.")}</p>
                )}
                {server.split && !server.split.done ? (
                  <p className="field-help">
                    {server.split.blocked
                      ? t("Podział bazy na pliki według rodzaju dokumentów wstrzymany: brak miejsca na dysku dla źródła {source} (potrzeba {needed} GB, wolne {free} GB). Zwolnij miejsce; podział wznowi się sam.", {
                          source: server.split.blocked.source,
                          needed: (server.split.blocked.neededBytes / 1e9).toFixed(1),
                          free: (server.split.blocked.freeBytes / 1e9).toFixed(1)
                        })
                      : t("Podział bazy na pliki według rodzaju dokumentów trwa w tle: do przeniesienia {count} dokumentów. Wyszukiwanie działa dalej.", { count: server.split.remaining })}
                  </p>
                ) : null}
                <ul>
                  {server.sources.map((item) => (
                    <li key={item.source}>
                      <strong>{item.label}</strong>: {t("dokumentów: {count}", { count: item.documents })} · {item.progress}
                      {item.refreshing ? ` · ${t("sprawdzanie nowych")}` : item.building ? ` · ${t("budowanie trwa")}` : item.running ? ` · ${t("pobieranie trwa")}` : ""}
                      {item.lastRun ? <small className="field-help"> {runText(item.lastRun)}</small> : null}
                      {admin && !server.active ? (
                        <Button variant="link"
                          type="button"
                          className="case-law-session-button"
                          onClick={() => build(item.source, Boolean(item.building))}
                        >
                          {item.building
                            ? t("Zatrzymaj")
                            : item.phase === "PARTIAL"
                              ? t("Kontynuuj budowę")
                              : item.phase === "COMPLETE"
                                ? t("Dociągnij nowe")
                                : t("Buduj bazę")}
                        </Button>
                      ) : null}
                      {admin && (item.documents > 0 || item.phase !== "NONE") ? (
                        <Button variant="link"
                          type="button"
                          className="case-law-session-button"
                          title={t("Usuwa pobrane dokumenty i miejsce budowy tego źródła; budowa zaczyna się od początku")}
                          onClick={() => reset(item.source, item.label, item.documents)}
                        >
                          {t("Resetuj źródło")}
                        </Button>
                      ) : null}
                      {server.active && !item.running ? (
                        <Button variant="link"
                          type="button"
                          className="case-law-session-button"
                          onClick={() => {
                            void runCaseLawSource(item.source)
                              .then((reply) => setServer(reply.server))
                              .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : String(caught)));
                          }}
                        >
                          {t("Pobierz teraz")}
                        </Button>
                      ) : null}
                      {item.bodies?.length ? (
                        item.source === "OSD" ? (
                          <>
                            <CaseLawBodies
                              title={t("Izby adwokackie")}
                              source={item.source}
                              bodies={item.bodies.filter((body) => body.group === "ADWOKACI")}
                              active={server.active}
                              onServer={setServer}
                              onError={setError}
                            />
                            <CaseLawBodies
                              title={t("Izby radców prawnych")}
                              source={item.source}
                              bodies={item.bodies.filter((body) => body.group !== "ADWOKACI")}
                              active={server.active}
                              onServer={setServer}
                              onError={setError}
                            />
                          </>
                        ) : (
                          <CaseLawBodies title={t("Sąd")} source={item.source} bodies={item.bodies} active={server.active} onServer={setServer} onError={setError} />
                        )
                      ) : null}
                      {item.source === "SN" && admin && !server.active ? (
                        sessionWindow === "SN" ? (
                          <SnVerification
                            verification={{ url: SN_SEARCH_URL }}
                            autoStart={autoOpened.includes("SN")}
                            onVerified={() => {
                              setSessionWindow("");
                              build("SN", false);
                            }}
                          />
                        ) : (
                          <Button variant="link" type="button" className="case-law-session-button" onClick={() => setSessionWindow("SN")}>
                            {t("Zweryfikuj w sn.pl")}
                          </Button>
                        )
                      ) : null}
                      {CHECK_WINDOW_SOURCES[item.source] && admin && !server.active ? (
                        <CheckWindowVerification
                          source={item.source}
                          label={CHECK_WINDOW_SOURCES[item.source]!}
                          autoStart={autoOpened.includes(item.source)}
                          onVerified={() => {
                            setSessionWindow("");
                            if (item.building) build(item.source, false);
                            void load(query);
                          }}
                        />
                      ) : null}
                      {SESSION_SOURCES[item.source] ? (
                        sessionWindow === item.source ? (
                          <LawSourceVerification
                            verification={SESSION_SOURCES[item.source]!.verification}
                            autoStart={autoOpened.includes(item.source)}
                            onVerified={() => {
                              setSessionWindow("");
                              if (item.building) build(item.source, false);
                              void load(query);
                            }}
                          />
                        ) : (
                          <Button variant="link" type="button" className="case-law-session-button" onClick={() => setSessionWindow(item.source)}>
                            {t(SESSION_SOURCES[item.source]!.button)}
                          </Button>
                        )
                      ) : null}
                    </li>
                  ))}
                  {server.notBulk.map((item) => (
                    <li key={item.source}>
                      <strong>{item.source}</strong>: {item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {error ? <p className="chat-inline-error">{error}</p> : null}
          </Panel>
        )}
      </div>
    </section>
  );
}
