import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { t } from "../../i18n";
import { useEffect, useState } from "react";
import { ApiError, getDomainFallback, setDomainFallback, type DomainFallbackChoice } from "../../api.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

const LABELS: Record<DomainFallbackChoice, string> = {
  off: t("Wyłączony"),
  session: t("Model rozmowy (ten sam, co odpowiada)"),
  "local/bielik-11b-v3-q4km": "Lokalny Bielik 11B (najnowszy zainstalowany; zalecany lokalnie)",
  "local/mistral-nemo-12b-q4km": "Lokalny Mistral NeMo 12B"
};

/**
 * The domain fallback and arbiter (the conversation's model by default): when the rules name no legal domain for a
 * question, one short call to the chosen model names it from the domains' descriptions.
 * The question goes pseudonymized; a local model keeps it on this computer.
 */
export function DomainFallbackSection() {
  const [choice, setChoice] = useState<DomainFallbackChoice>("off");
  const [choices, setChoices] = useState<DomainFallbackChoice[]>(["off"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void getDomainFallback()
      .then((settings) => {
        setChoice(settings.choice);
        setChoices(settings.choices);
      })
      .catch((failure) => setError(failure instanceof ApiError ? failure.code : String(failure)));
  }, []);

  async function change(next: DomainFallbackChoice): Promise<void> {
    setBusy(true);
    try {
      setChoice((await setDomainFallback(next)).choice);
      setError("");
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="core-law-updates">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Model zapasowy routingu dziedzin")}
            <InfoTip>
              {t("Gdy reguły nie wskażą dziedziny prawa (ok. 1–3% pytań) albo sprawa leży na granicy dwóch dziedzin, wybrany model dostaje krótkie zapytanie i wybiera spośród kandydatów na podstawie ich opisów i map aktów. Pytanie idzie po pseudonimizacji; model lokalny zostaje na tym komputerze.")}
            </InfoTip>
          </strong>
        </div>
        <span>{LABELS[choice]}</span>
      </div>
      <ChoiceSelect
        className="core-law-auto"
         label={t("Model:")}
         value={choice}
         disabled={busy}
         options={choices.map((value) => ({ value, label: LABELS[value] }))}
         onValueChange={(value) => void change(value as DomainFallbackChoice)}
      />
      <InfoTip>{t("Model lokalny musi być zainstalowany. Jeśli nie odpowie, rozmowa toczy się dalej bez wskazówki dziedziny.")}</InfoTip>
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
