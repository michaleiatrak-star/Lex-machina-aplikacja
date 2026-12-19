import { Button } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { ApiError, benchmarkRouting, getRouting, saveRouting, type RoutingBenchmark, type RoutingInfo, type RoutingMode } from "../../api.js";

const CLASSES: Record<string, string> = {
  PISMO: "pismo etapowe", REDAKCJA: "redakcja pisma", PROSTE: "pismo proste", ANALIZA: "analiza orzeczenia/pozwu", UMOWA: "umowa", DOWODY: "dowody",
  SWIADEK: "świadek", ORZECZNICTWO: "orzecznictwo", PRZEPISY: "przepisy", CHRONOLOGIA: "chronologia", RAPORT_KLIENTA: "raport klienta",
  RAPORT_SYT: "raport sytuacyjny", PYTANIE: "pytanie"
};

/** Routing spraw: the application's patterns or the local model (Bielik) choose the skill and the pipeline. */
export function RoutingModeSection() {
  const [info, setInfo] = useState<RoutingInfo | null>(null);
  const [result, setResult] = useState<RoutingBenchmark | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const seenJob = useRef<string | null>(null);

  useEffect(() => {
    void getRouting().then(setInfo).catch(() => setInfo(null));
  }, []);

  // The local model's measure runs in the server's background: its progress is polled, and its
  // result shown when it ends, also after the settings were closed and opened again.
  const job = info?.job ?? null;
  useEffect(() => {
    if (!job) return;
    if (!job.running) {
      const key = `${job.startedAt}`;
      if (seenJob.current === key || !job.finishedAt) return;
      seenJob.current = key;
      if (job.result) setResult(job.result);
      if (job.error) setMessage(t("Pomiar modelu lokalnego nie powiódł się: {code}", { code: job.error }));
      return;
    }
    const timer = window.setTimeout(() => void getRouting().then(setInfo).catch(() => undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [job]);

  async function choose(mode: RoutingMode): Promise<void> {
    setMessage("");
    try {
      const saved = await saveRouting(mode);
      setInfo((current) => (current ? { ...current, settings: saved.settings } : current));
    } catch {
      setMessage(t("Nie udało się zapisać ustawienia routingu."));
    }
  }

  async function measure(router: "PATTERNS" | "LOCAL"): Promise<void> {
    setBusy(true);
    setMessage("");
    setResult(null);
    try {
      if (router === "LOCAL") {
        await benchmarkRouting("LOCAL");
        seenJob.current = null;
      } else {
        setResult(await benchmarkRouting("PATTERNS"));
      }
      setInfo(await getRouting());
    } catch (failure) {
      // The code and detail of the failure are shown: "nie powiódł się" alone said nothing (user 2026-12-14).
      const code = failure instanceof ApiError ? failure.code : failure instanceof Error ? failure.message : String(failure);
      const detail = failure instanceof ApiError && failure.description ? ` (${failure.description})` : "";
      setMessage(
        code === "ROUTING_LOCAL_MODEL_MISSING"
          ? t("Pomiar wymaga zainstalowanego i uruchomionego modelu lokalnego.")
          : code === "ROUTING_BENCHMARK_RUNNING"
            ? t("Pomiar modelu lokalnego już trwa.")
          : router === "LOCAL"
            ? t("Pomiar modelu lokalnego nie powiódł się: {code}", { code: code + detail })
            : t("Pomiar routingu programowego nie powiódł się: {code}", { code: code + detail })
      );
    } finally {
      setBusy(false);
    }
  }

  if (!info) return null;
  return (
    <section className="core-law-updates rag-location">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Routing spraw")}
            <InfoTip>
              {t("Wybór skilla i toru pracy (pismo etapowe, analiza, pytanie) dla każdej wiadomości. Routing programowy korzysta ze wzorców słów i rodzajów plików. Routing przez Bielika pyta lokalny model; gdy model nie odpowie, decydują wzorce. Model uczy się na korpusie z oznaczonymi przypadkami (trening Bielika).")}
            </InfoTip>
          </strong>
        </div>
      </div>
      <div className="rag-location-row">
        <span className="rag-location-label">{t("Kto kieruje sprawy")}</span>
        <ChoiceSelect
          label={t("Kto kieruje sprawy")}
          hideLabel
          value={info.settings.mode}
          onValueChange={(next) => void choose(next === "BIELIK" ? "BIELIK" : "PATTERNS")}
          options={[
            { value: "PATTERNS", label: t("Routing programowy (wzorce)") },
            { value: "BIELIK", label: t("Bielik (model lokalny)") }
          ]}
        />
      </div>
      <p className="field-help">
        {info.model ? t("Model lokalny: {model}", { model: info.model }) : t("Brak zainstalowanego modelu lokalnego: routing przez Bielika nie zadziała, decydują wzorce.")}{" "}
        {t("Korpus routingu: {train} przypadków uczących, {test} testowych.", { train: info.corpus.train, test: info.corpus.test })}
      </p>
      <div className="bielik-training-actions">
        <Button type="button" disabled={busy || Boolean(job?.running)} onClick={() => void measure("PATTERNS")}>
          {t("Zmierz routing programowy")}
        </Button>
        <Button type="button" disabled={busy || Boolean(job?.running) || !info.model} onClick={() => void measure("LOCAL")}>
          {busy || job?.running ? t("Trwa pomiar…") : t("Zmierz model lokalny")}
        </Button>
      </div>
      {job?.running ? (
        <p className="field-help">
          {t("Pomiar modelu {model}: {done} z {total} spraw. Trwa w tle, można zamknąć ustawienia; wynik trafi do tabeli.", { model: job.model, done: job.done, total: job.total })}
        </p>
      ) : null}
      <p className="field-help">{t("Aby porównać Bielika z Mistralem albo nową wersję modelu ze starą, zmień model w Lokalnej AI (albo zaktualizuj go) i zmierz ponownie: wyniki zostają w tabeli.")}</p>
      {result ? (
        <p className="field-help">
          {t("Trafność: {ok} z {total} ({percent}%), bez odpowiedzi: {unanswered}, średnio {ms} ms na sprawę.", { ok: result.ok, total: result.total, percent: Math.round(result.accuracy * 100), unanswered: result.unanswered, ms: result.msPerCase })}
        </p>
      ) : null}
      {result?.misses.length ? (
        <Disclosure className="routing-misses">
          <DisclosureSummary variant="plain">{t("Pomyłki ({count}): oczekiwano / odpowiedź modelu", { count: result.misses.length })}</DisclosureSummary>
          <ul>
            {result.misses.map((miss) => (
              <li key={miss.id}>
                {`${t(CLASSES[miss.class] ?? miss.class)}: ${routeText(miss.expected)} / ${miss.got === null ? t("brak odpowiedzi") : routeText(miss.got)}`}
                <br />
                <small>{miss.message}</small>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {info.history.length ? (
        <div className="routing-scores">
          <table>
            <thead>
              <tr>
                <th>{t("Data")}</th>
                <th>{t("Router")}</th>
                <th>{t("Trafność")}</th>
                <th>{t("bez odpowiedzi")}</th>
                {Object.keys(CLASSES).map((key) => <th key={key}>{t(CLASSES[key]!)}</th>)}
              </tr>
            </thead>
            <tbody>
              {info.history.slice(0, 10).map((row) => (
                <tr key={row.at}>
                  <td>{row.at.slice(0, 16).replace("T", " ")}</td>
                  <td>{row.router === "PATTERNS" ? t("programowy") : row.model ?? t("model lokalny")}</td>
                  <td>{Math.round(row.accuracy * 100)}%</td>
                  <td>{`${row.unanswered}/${row.total}`}</td>
                  {Object.keys(CLASSES).map((key) => {
                    const bucket = row.byClass[key];
                    return <td key={key}>{bucket ? `${bucket.ok}/${bucket.total}` : "–"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {message ? <p className="field-help">{message}</p> : null}
    </section>
  );
}

/** A route as one line (form, skill, pipeline), or the error code of a case without an answer. */
function routeText(route: unknown): string {
  if (typeof route === "string") return route;
  if (!route || typeof route !== "object") return "–";
  const value = route as { form?: unknown; skill?: unknown; pipeline?: unknown };
  return [value.form, value.skill, value.pipeline].filter((part) => typeof part === "string" && part).join(" ");
}
