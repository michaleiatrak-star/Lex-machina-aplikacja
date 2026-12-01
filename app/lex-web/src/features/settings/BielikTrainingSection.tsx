import { Button } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useEffect, useState } from "react";
import {
  ApiError,
  cancelBielikTraining,
  checkBielikTraining,
  exportBielikTraining,
  getBielikTraining,
  startBielikTraining,
  type BielikTrainingCheck,
  type BielikTrainingSettings,
  type BielikTrainingStatus
} from "../../api.js";
import { InlineEdit } from "../documents/InlineEdit";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";

const PHASES: Record<BielikTrainingStatus["phase"], string> = {
  IDLE: N_("nie uruchomiono"),
  DATASET: N_("budowa zbioru uczącego z bazy RAG"),
  TRAINING: N_("trening"),
  MERGING: N_("scalanie z modelem bazowym"),
  CONVERTING: N_("konwersja do GGUF i kwantyzacja"),
  DONE: N_("gotowe"),
  FAILED: N_("przerwane błędem"),
  CANCELLED: N_("anulowane")
};

const PROBLEMS: Record<string, string> = {
  TRAIN_PYTHON_MISSING: N_("Brak Pythona (ustaw LEX_TRAIN_PYTHON albo zainstaluj Python 3.10+)."),
  TRAIN_PACKAGES_MISSING: N_("Brak pakietów Pythona: {packages}."),
  TRAIN_NO_GPU: N_("Brak karty NVIDIA z CUDA: trening modelu 11B na procesorze trwałby tygodnie."),
  TRAIN_BASE_MODEL_MISSING: N_("Wskaż katalog wag Bielika z Hugging Face (plik config.json), np. speakleash/Bielik-11B-v3.0-Instruct."),
  TRAIN_LLAMA_CPP_MISSING: N_("Wskaż katalog llama.cpp z convert_hf_to_gguf.py i llama-quantize."),
  TRAIN_ALREADY_RUNNING: N_("Trening już trwa."),
  TRAIN_DATASET_EMPTY: N_("Baza RAG nie dała żadnego przykładu: pobierz kopię aktów albo bazę orzeczeń."),
  TRAIN_QUANTIZE_MISSING: N_("Nie znaleziono llama-quantize w katalogu llama.cpp."),
  TRAIN_NOTHING_TO_EXPORT: N_("Nie ma gotowego modelu do eksportu."),
  TRAIN_EXPORT_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę katalogu eksportu."),
  TRAIN_EXPORT_URL_INVALID: N_("Adres publikacji musi zaczynać się od https:// i kończyć na .gguf."),
  TRAIN_EXPORT_VERIFY_FAILED: N_("Kopia modelu różni się od oryginału (suma SHA-256): eksport przerwany.")
};

function problemText(code: string, packages: string[] = []): string {
  const text = PROBLEMS[code];
  return text ? t(text, { packages: packages.join(", ") }) : code;
}

type EditableKey = "baseModelDir" | "llamaCppDir" | "epochs" | "learningRate" | "loraRank" | "targetDir" | "publishUrl";

/**
 * Developer mode: Bielik trained on the local RAG (ELI copy and case-law database), exported as a
 * GGUF with a model-pack entry for a future release. Training teaches form and current wording;
 * the app still checks every provision in its source.
 */
export function BielikTrainingSection() {
  const [settings, setSettings] = useState<BielikTrainingSettings | null>(null);
  const [status, setStatus] = useState<BielikTrainingStatus | null>(null);
  const [check, setCheck] = useState<BielikTrainingCheck | null>(null);
  const [editing, setEditing] = useState<EditableKey | null>(null);
  const [target, setTarget] = useState({ targetDir: "", publishUrl: "" });
  const [exported, setExported] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const fail = (failure: unknown) => setError(problemText(failure instanceof ApiError ? failure.code : String(failure)));
  const refresh = () => getBielikTraining().then((next) => { setSettings(next.settings); setStatus(next.status); }).catch(fail);
  useEffect(() => {
    void refresh();
  }, []);
  const running = status ? ["DATASET", "TRAINING", "MERGING", "CONVERTING"].includes(status.phase) : false;
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => void getBielikTraining().then((next) => setStatus(next.status)).catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (!settings) return null;

  async function saveSetting(key: EditableKey, value: string): Promise<boolean> {
    if (key === "targetDir" || key === "publishUrl") {
      setTarget((current) => ({ ...current, [key]: value.trim() }));
      setEditing(null);
      return true;
    }
    const numeric = key === "epochs" || key === "learningRate" || key === "loraRank";
    const parsed = numeric ? Number(value.replace(",", ".")) : value.trim();
    if (numeric && !Number.isFinite(parsed)) {
      setError(t("Podaj liczbę."));
      return false;
    }
    const next = { ...settings!, [key]: parsed } as BielikTrainingSettings;
    setSettings(next);
    setEditing(null);
    setCheck(null);
    return true;
  }

  async function runCheck(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setCheck(await checkBielikTraining(settings!));
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function start(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setStatus(await startBielikTraining(settings!));
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function exportModel(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setExported((await exportBielikTraining(target.targetDir, target.publishUrl)).files);
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  const row = (key: EditableKey, label: string, value: string, placeholder = "") => (
    <div className="rag-location-row" key={key}>
      <span className="rag-location-label">{label}</span>
      {editing === key ? (
        <InlineEdit value={value} label={label} placeholder={placeholder} maxLength={400} saveOnBlur={false} onCancel={() => setEditing(null)} onSave={(next) => saveSetting(key, next)} />
      ) : (
        <span className="rag-location-value">
          <code>{value || t("nie wskazano")}</code>
          <Button type="button" className="icon-button" aria-label={t("Zmień: {label}", { label })} disabled={running} onClick={() => { setEditing(key); setError(""); }}>
            <PencilIcon />
          </Button>
        </span>
      )}
    </div>
  );

  const ready = check !== null && check.problems.length === 0;
  return (
    <section className="core-law-updates rag-location bielik-training">
      <div className="maintenance-heading">
        <div>
          <strong>
            {t("Trening Bielika na bazie RAG")}
            <InfoTip>
              {t("Zbiór uczący powstaje z kopii aktów ELI (brzmienie artykułów z adresem ELI i datą kopii) i z bazy orzeczeń (tezy z sądem, datą i sygnaturą). Trening LoRA wymaga karty NVIDIA z CUDA (sprawdzenie wymagań pokazuje jej pamięć), wag Bielika z Hugging Face i llama.cpp. Wytrenowany model nie zastępuje źródeł: aplikacja nadal sprawdza każdy przepis w ELI.")}
            </InfoTip>
          </strong>
        </div>
      </div>
      {row("baseModelDir", t("Model bazowy (wagi z Hugging Face)"), settings.baseModelDir, "D:\\modele\\Bielik-11B-v3.0-Instruct")}
      {row("llamaCppDir", t("llama.cpp (konwersja do GGUF)"), settings.llamaCppDir, "D:\\llama.cpp")}
      {row("epochs", t("Liczba epok"), String(settings.epochs))}
      {row("learningRate", t("Współczynnik uczenia"), String(settings.learningRate))}
      {row("loraRank", t("Rząd LoRA"), String(settings.loraRank))}
      <div className="rag-location-row">
        <span className="rag-location-label">{t("Kwantyzacja wyniku")}</span>
        <ChoiceSelect
          label={t("Kwantyzacja wyniku")}
          hideLabel
          value={settings.quantization}
          onValueChange={(next) => setSettings({ ...settings, quantization: next === "Q5_K_M" || next === "Q8_0" ? next : "Q4_K_M" })}
          options={[
            { value: "Q4_K_M", label: t("Q4_K_M (jak obecny Bielik)") },
            { value: "Q5_K_M", label: t("Q5_K_M (dokładniejszy, większy plik)") },
            { value: "Q8_0", label: t("Q8_0 (najdokładniejszy, największy plik)") }
          ]}
        />
      </div>

      <div className="bielik-training-actions">
        <Button type="button" disabled={busy || running} onClick={() => void runCheck()}>{t("Sprawdź wymagania")}</Button>
        <Button type="button" disabled={busy || running || !ready} onClick={() => void start()}>{t("Rozpocznij trening")}</Button>
        {running ? <Button type="button" onClick={() => void cancelBielikTraining().then(setStatus)}>{t("Przerwij")}</Button> : null}
      </div>

      {check ? (
        <ul className="bielik-training-check">
          <li>{check.python ? t("Python: {python}", { python: check.python }) : problemText("TRAIN_PYTHON_MISSING")}</li>
          <li>{check.cuda ? t("Karta NVIDIA: {gb} GB pamięci", { gb: check.gpuMemoryGb ?? "?" }) : problemText("TRAIN_NO_GPU")}</li>
          {check.packages.length ? <li>{problemText("TRAIN_PACKAGES_MISSING", check.packages)}</li> : null}
          <li>{check.baseModel ? t("Model bazowy: znaleziony") : problemText("TRAIN_BASE_MODEL_MISSING")}</li>
          <li>{check.llamaCpp ? t("llama.cpp: znaleziony") : problemText("TRAIN_LLAMA_CPP_MISSING")}</li>
        </ul>
      ) : null}

      {status && status.phase !== "IDLE" ? (
        <div className="bielik-training-status">
          <p>
            <strong>{t("Stan: {phase}", { phase: t(PHASES[status.phase]) })}</strong>
            {status.totalSteps ? ` · ${t("krok {step} z {total}", { step: status.step, total: status.totalSteps })}` : ""}
            {status.loss !== null ? ` · ${t("strata {loss}", { loss: status.loss })}` : ""}
            {status.validLoss !== null ? ` · ${t("strata na zbiorze kontrolnym {loss}", { loss: status.validLoss })}` : ""}
          </p>
          {status.dataset ? (
            <p className="rag-location-size">
              {t("Zbiór: {train} przykładów do nauki, {valid} kontrolnych; {articles} artykułów z {acts} aktów (kopia z {date}), {rulings} orzeczeń.", {
                train: status.dataset.train,
                valid: status.dataset.valid,
                articles: status.dataset.sources.eliArticles,
                acts: status.dataset.sources.eliActs,
                date: status.dataset.sources.newestEliCopy ?? "-",
                rulings: status.dataset.sources.caseLaw
              })}
            </p>
          ) : null}
          {status.error ? <p className="field-error">{problemText(status.error)}</p> : null}
          {status.phase === "FAILED" && status.log.length ? <pre className="bielik-training-log">{status.log.slice(-8).join("\n")}</pre> : null}
        </div>
      ) : null}

      {status?.phase === "DONE" && status.gguf ? (
        <div className="bielik-training-export">
          <p>{t("Model gotowy: {size} GB, SHA-256 {sha}", { size: (status.gguf.bytes / 1024 ** 3).toFixed(1), sha: status.gguf.sha256.slice(0, 16) })}</p>
          {row("targetDir", t("Katalog eksportu"), target.targetDir, "D:\\LexMachina\\wydanie")}
          {row("publishUrl", t("Adres publikacji pliku (opcjonalnie)"), target.publishUrl, "https://github.com/.../Bielik-11B-v3.0-Lex.Q4_K_M.gguf")}
          <Button type="button" disabled={busy || !target.targetDir} onClick={() => void exportModel()}>{t("Eksportuj model do wydania")}</Button>
          {exported.length ? (
            <p className="rag-location-message">
              {t("Zapisano: {files}. Plik release-source.json dołącza model do paczki modeli podpisywanej przy wydaniu.", { files: exported.join(", ") })}
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
