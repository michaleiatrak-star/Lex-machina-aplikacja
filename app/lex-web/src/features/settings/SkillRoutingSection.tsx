import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Button } from "../../ui/primitives/controls";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { t } from "../../i18n";
import { useEffect, useState } from "react";
import {
  ApiError,
  cancelBielikRoutingEvaluation,
  evaluateBielikRouting,
  getBielikRouting,
  getLocalModelList,
  getSkillRouting,
  setSkillRouting,
  type BielikRoutingEvaluation,
  type SkillRoutingSettings
} from "../../api.js";

type LocalModel = { id: string; displayName: string; installed: boolean };

const pct = (value: { ok: number; total: number }) => (value.total ? `${((100 * value.ok) / value.total).toFixed(1)}% (${value.ok}/${value.total})` : "-");

/**
 * Who routes an AUTO turn: the chat's model (default) or the local Bielik (domain, secondary
 * domains, execution skills), and — for the administrator — how well Bielik does it on the
 * labelled cases kept out of training.
 */
export function SkillRoutingSection({ admin }: { admin: boolean }) {
  const [settings, setSettings] = useState<SkillRoutingSettings | null>(null);
  const [bieliks, setBieliks] = useState<LocalModel[]>([]);
  const [evaluation, setEvaluation] = useState<BielikRoutingEvaluation | null>(null);
  const [holdout, setHoldout] = useState(0);
  const [foreign, setForeign] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fail = (failure: unknown) => setError(failure instanceof ApiError ? failure.code : String(failure));

  useEffect(() => {
    void getSkillRouting().then(setSettings).catch(fail);
    void getLocalModelList()
      .then((data) => setBieliks(data.models.filter((model) => (model.id.startsWith("local/bielik-") || model.id.startsWith("local/mistral-nemo-12b")) && model.installed)))
      .catch(() => setBieliks([]));
    if (admin) {
      void getBielikRouting()
        .then((data) => {
          setEvaluation(data.evaluation);
          setHoldout(data.cases.holdout);
          setForeign(data.cases.foreign ?? 0);
        })
        .catch(() => undefined);
    }
  }, [admin]);

  useEffect(() => {
    if (!evaluation?.running) return undefined;
    const timer = window.setInterval(() => void getBielikRouting().then((data) => setEvaluation(data.evaluation)).catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [evaluation?.running]);

  if (!settings) return error ? <p className="field-error">{error}</p> : null;

  async function change(router: "session" | "bielik", model: string | null): Promise<void> {
    setBusy(true);
    try {
      setSettings({ ...settings!, ...(await setSkillRouting(router, model)) });
      setError("");
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function evaluate(limit: number, sample: "HOLDOUT" | "FOREIGN" = "HOLDOUT"): Promise<void> {
    setError("");
    try {
      setEvaluation(await evaluateBielikRouting(limit, undefined, sample));
    } catch (failure) {
      fail(failure);
    }
  }

  const result = evaluation?.result ?? null;
  return (
    <section className="core-law-updates">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Routing spraw i dobór skilli")}
            <InfoTip>
              {t("W trybie AUTO dziedzinę prawa i skille dobiera model rozmowy. Po wybraniu Bielika robi to lokalny Bielik (na pseudonimizowanym pytaniu, na tym komputerze), a odpowiada model rozmowy z tym doborem. Gdy Bielik nie jest zainstalowany albo nie odpowie, dobiera model rozmowy. Rozmowa z modelem lokalnym zawsze dobiera skille sama.")}
            </InfoTip>
          </strong>
        </div>
        <span>{settings.router === "bielik" ? settings.bielikModel : t("model rozmowy")}</span>
      </div>
      <ChoiceSelect
        className="core-law-auto"
        label={t("Dobiera:")}
        value={settings.router}
        disabled={busy}
        options={[
          { value: "session", label: t("Model rozmowy (domyślnie)") },
          { value: "bielik", label: t("Lokalny Bielik") }
        ]}
        onValueChange={(value) => void change(value === "bielik" ? "bielik" : "session", settings.model)}
      />
      {settings.router === "bielik" ? (
        <ChoiceSelect
          className="core-law-auto"
          label={t("Który Bielik:")}
          value={settings.model ?? ""}
          disabled={busy}
          options={[
            { value: "", label: t("Najnowszy zainstalowany") },
            ...bieliks.map((model) => ({ value: model.id, label: model.displayName }))
          ]}
          onValueChange={(value) => void change("bielik", value || null)}
        />
      ) : null}
      {admin ? (
        <div className="bielik-training-status">
          <p>
            {t("Pomiar na kazusach odłożonych od treningu ({count}): bramka prawne/nieprawne, dziedzina główna, skill wykonawczy.", { count: holdout })}
          </p>
          <div className="bielik-training-actions">
            <Button type="button" disabled={Boolean(evaluation?.running)} onClick={() => void evaluate(60)}>{t("Zmierz (60 kazusów)")}</Button>
            <Button type="button" disabled={Boolean(evaluation?.running)} onClick={() => void evaluate(holdout || 209)}>{t("Zmierz (wszystkie)")}</Button>
            {evaluation?.running ? <Button type="button" onClick={() => void cancelBielikRoutingEvaluation().then(setEvaluation)}>{t("Przerwij")}</Button> : null}
          </div>
          {foreign ? (
            <>
              <p>
                {t("Obca próbka ({count}): zadania napisane poza korpusami, w innych ujęciach (mail, notatka, bez polskich znaków, pilne). Nigdy nie trafia do treningu, więc pokazuje, jak model radzi sobie z nowymi wiadomościami.", { count: foreign })}
              </p>
              <div className="bielik-training-actions">
                <Button type="button" disabled={Boolean(evaluation?.running)} onClick={() => void evaluate(100, "FOREIGN")}>{t("Zmierz na obcej próbce (100)")}</Button>
                <Button type="button" disabled={Boolean(evaluation?.running)} onClick={() => void evaluate(foreign, "FOREIGN")}>{t("Zmierz na obcej próbce (wszystkie)")}</Button>
              </div>
            </>
          ) : null}
          {evaluation?.running ? (
            <div className="local-ai-progress">
              <progress max={evaluation.total || 1} value={evaluation.done} />
              <small>{t("{done} z {total}", { done: evaluation.done, total: evaluation.total })}</small>
            </div>
          ) : null}
          {result ? (
            <p className="rag-location-size">
              {t("{sample} · {model}: bramka {gate} · dziedzina {domain} · skill {skill} · błędy modelu {failed} · {ms} ms na kazus", {
                sample: evaluation?.sample === "FOREIGN" ? t("Obca próbka") : t("Kazusy odłożone"),
                model: result.model,
                gate: pct(result.legalGate),
                domain: pct(result.primaryDomain),
                skill: pct(result.executionSkill),
                failed: result.failed,
                ms: result.msPerCase
              })}
            </p>
          ) : null}
          {result?.misses.length && !evaluation?.running ? (
            <pre className="bielik-training-log">{result.misses.slice(0, 12).map((miss) => `${miss.id}: oczekiwano ${miss.expected}, jest ${miss.got}`).join("\n")}</pre>
          ) : null}
          {evaluation?.error ? <p className="field-error">{evaluation.error}</p> : null}
        </div>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
