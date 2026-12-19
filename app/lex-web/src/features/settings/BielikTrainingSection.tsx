import { Button } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  cancelBielikPreparation,
  cancelBielikTraining,
  checkBielikTraining,
  prepareBielikTraining,
  exportBielikTraining,
  getBielikTraining,
  getBielikTrainingWeights,
  getBielikOldRuns,
  getBielikTemporary,
  removeBielikTemporary,
  type BielikTemporary,
  removeBielikOldRuns,
  type BielikOldRuns,
  removeBielikTrainingWeights,
  forgetBielikHfToken,
  type BielikTrainingWeights,
  installTrainedBielik,
  resumeBielikTraining,
  startBielikTraining,
  type BielikTrainingCheck,
  type BielikTrainingPreparation,
  type BielikTrainingSettings,
  type BielikTrainingStatus
} from "../../api.js";
import { InlineEdit } from "../documents/InlineEdit";
import { datasetSummary, shownScope, trainingPreset, type TrainingScope } from "./training-presets";
import { PencilIcon } from "../cases/CaseAccessAdminPanel";
import { BielikKnowledgeSection } from "./BielikKnowledgeSection";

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

// A run stopped by an error or a cancel continues in training (or in building the set).
function resumeStage(phase: BielikTrainingStatus["phase"]): BielikTrainingStatus["phase"] {
  return phase === "FAILED" || phase === "CANCELLED" || phase === "IDLE" || phase === "DONE" ? "TRAINING" : phase;
}

// "TRAINING checkpoint-120" from the runtime, shown in Polish.
function resumedText(from: string): string {
  const [stage, checkpoint] = from.split(" ");
  const phase = (stage && stage in PHASES ? stage : "TRAINING") as BielikTrainingStatus["phase"];
  const step = /checkpoint-(\d+)/u.exec(checkpoint ?? "")?.[1];
  return t(PHASES[resumeStage(phase)]) + (step ? `, ${t("zapis z kroku {step}", { step })}` : phase === "TRAINING" ? `, ${t("od początku (brak zapisu)")}` : "");
}

function TrainingBatchingNote({ batching }: { batching: NonNullable<BielikTrainingStatus["batching"]> }) {
  if (batching.version < 2) {
    return (
      <p className="bielik-training-warning" role="status">
        <strong>{t("Ten przebieg działa na ustawieniach sprzed wersji 0.2.51.")}</strong>{" "}
        {t("Wznowienie zachowuje ustawienia, z którymi trening ruszył: jeden przykład naraz, bez oszczędzania pamięci karty. Nowe ustawienia obejmą dopiero nowy trening rozpoczęty od zera.")}
      </p>
    );
  }
  const packed = batching.rows !== null && batching.examples ? ` ${t("{examples} przykładów w {rows} porcjach.", { examples: batching.examples, rows: batching.rows })}` : "";
  return (
    <>
      <p className="rag-location-size">
        {batching.fitted && batching.freeGb !== null
          ? t("Porcja danych na jeden przebieg: do {budget} tokenów, dobrana do wolnej pamięci karty ({free} GB).", { budget: batching.budget, free: batching.freeGb })
          : batching.fitted
            ? t("Porcja danych na jeden przebieg: do {budget} tokenów, dobrana do wolnej pamięci karty przy starcie tego treningu.", { budget: batching.budget })
          : batching.failed
            ? t("Porcja danych na jeden przebieg: do {budget} tokenów (nie udało się zmierzyć pamięci karty, przyjęto stałą wartość).", { budget: batching.budget })
            : t("Porcja danych na jeden przebieg: do {budget} tokenów.", { budget: batching.budget })}
        {packed}
        <InfoTip>{t("Krótkie przykłady przechodzą przez model razem, do tej liczby tokenów naraz. Przy starcie nowego treningu aplikacja mierzy, ile pamięci karty zajmuje jeden token, i dobiera porcję tak, żeby trening nie przenosił danych do pamięci RAM. Wznowienie zachowuje porcję z początku przebiegu.")}</InfoTip>
      </p>
      {batching.version >= 4 && (batching.skipped ?? 0) > 0 ? (
        <p className="bielik-training-warning" role="status">
          {t("{count} najdłuższych przykładów nie mieści się w wolnej pamięci karty i zostało pominiętych. Zamknięcie programów korzystających z karty przed startem nowego treningu zwiększy porcję.", { count: batching.skipped })}
        </p>
      ) : batching.version < 4 && batching.longer > 0 ? (
        <p className="bielik-training-warning" role="status">
          {t("{count} najdłuższych przykładów nie mieści się naraz w wolnej pamięci karty. Ten przebieg ruszył w wersji, która wysyłała je na kartę w całości; jeśli zabraknie pamięci, aplikacja pominie taką porcję i trening pójdzie dalej.", { count: batching.longer })}
        </p>
      ) : null}
      {(batching.oomSplit ?? 0) > 0 ? (
        <p role="status">
          {t("Porcje podzielone po braku pamięci karty: {count}. Ich przykłady przeszły w mniejszych częściach, z tym samym wynikiem nauki.", { count: batching.oomSplit })}
        </p>
      ) : null}
      {(batching.oomSkipped ?? 0) > 0 ? (
        <p className="bielik-training-warning" role="status">
          {t("Pominięte z powodu braku pamięci karty: {count}. Trening trwa dalej; przy wielu takich przypadkach zamknij inne programy korzystające z karty.", { count: batching.oomSkipped })}
        </p>
      ) : null}
    </>
  );
}

// Training at this pace for over two weeks: something is wrong with where the model sits.
const SLOW_ETA_SECONDS = 14 * 24 * 3600;


const PROBLEMS: Record<string, string> = {
  TRAIN_PYTHON_MISSING: N_("Brak Pythona (ustaw LEX_TRAIN_PYTHON albo zainstaluj Python 3.10+)."),
  TRAIN_PACKAGES_MISSING: N_("Brak pakietów Pythona: {packages}."),
  TRAIN_NO_GPU: N_("Nie wykryto karty NVIDIA: trening modelu 11–12B na procesorze trwałby tygodnie."),
  TRAIN_TORCH_WITHOUT_CUDA: N_("Zainstalowany torch nie obsługuje karty graficznej; aplikacja doinstaluje wersję z CUDA."),
  TRAIN_WEIGHTS_NOT_FOUND: N_("Tych wag już nie ma na dysku; lista została odświeżona."),
  TRAIN_BASE_MODEL_MISSING: N_("Brak wag modelu bazowego ({repo}, ok. {size} GB); aplikacja je pobierze."),
  TRAIN_GPU_MEMORY: N_("Zabrakło pamięci karty graficznej (CUDA out of memory). Zamknij programy korzystające z karty (przeglądarka z akceleracją, gry, inne modele AI) i kliknij „Wznów od etapu”: trening ruszy od ostatniego zapisu, a porcja, która nie zmieści się na karcie, zostanie pominięta zamiast przerywać trening."),
  TRAIN_BASE_MODEL_INCOMPLETE: N_("Wagi modelu bazowego są niekompletne (przerwane pobieranie): brakuje {packages}. „Uzupełnij brakujące” dokończy pobieranie bez pobierania ponownie gotowych plików."),
  TRAIN_LLAMA_CPP_MISSING: N_("Brak llama.cpp do konwersji modelu; aplikacja go pobierze."),
  PREP_PIP_FAILED: N_("Instalacja pakietów Pythona nie powiodła się. Szczegóły w dzienniku poniżej."),
  PREP_PIP_NO_PERMISSION: N_("Brak prawa zapisu w folderze Pythona, także przy instalacji dla bieżącego użytkownika. Uruchom aplikację jako administrator albo zainstaluj Pythona tylko dla siebie i spróbuj ponownie."),
  PREP_TORCH_UNAVAILABLE: N_("Dla tej wersji Pythona nie ma pakietu PyTorch z obsługą karty NVIDIA. Zainstaluj 64-bitowy Python 3.12 lub 3.13 i spróbuj ponownie."),
  PREP_MODEL_GATED: N_("Hugging Face wymaga akceptacji warunków modelu: zaloguj się na huggingface.co, zaakceptuj warunki na stronie {repo} i wklej token dostępu (zaczyna się od hf_)."),
  PREP_MODEL_DOWNLOAD_FAILED: N_("Pobieranie wag modelu bazowego przerwało się (połączenie). Pobrane pliki i części zostają: ponowne uzupełnianie dokończy pobieranie od miejsca przerwania."),
  PREP_MODEL_NO_SPACE: N_("Za mało miejsca na dysku na wagi modelu bazowego. Zwolnij miejsce albo wskaż folder modelu na innym dysku; pobrane pliki zostają."),
  PREP_HF_HUB_MISSING: N_("Brak pakietu huggingface_hub: najpierw uzupełnij pakiety Pythona."),
  PREP_LLAMA_SHA256_MISMATCH: N_("Pobrany plik llama.cpp ma inną sumę SHA-256 niż oczekiwana: instalacja przerwana."),
  PREP_LLAMA_FAILED: N_("Pobieranie llama.cpp nie powiodło się."),
  PREP_CANCELLED: N_("Uzupełnianie przerwane."),
  PREP_FAILED: N_("Uzupełnianie nie powiodło się. Szczegóły w dzienniku poniżej."),
  TRAIN_ALREADY_RUNNING: N_("Trening już trwa."),
  TRAIN_ROUTING_FIRST: N_("Etap 2 wymaga ukończonego etapu 1: najpierw wytrenuj routing spraw i mechanikę pracy."),
  TRAIN_NOTHING_NEW: N_("Nic nowego do nauki: model zna już wszystkie przykłady zbioru. Gdy pojawią się nowe akty lub zmiany przepisów, trening obejmie tylko je."),
  TRAIN_DATASET_EMPTY: N_("Baza RAG nie dała żadnego przykładu: pobierz kopię aktów albo bazę orzeczeń."),
  TRAIN_QUANTIZE_MISSING: N_("Nie znaleziono llama-quantize w katalogu llama.cpp."),
  TRAIN_NOTHING_TO_EXPORT: N_("Nie ma gotowego modelu do eksportu."),
  TRAIN_EXPORT_NOT_ABSOLUTE: N_("Podaj pełną ścieżkę katalogu eksportu."),
  TRAIN_EXPORT_URL_INVALID: N_("Adres publikacji musi zaczynać się od https:// i kończyć na .gguf."),
  TRAIN_EXPORT_VERIFY_FAILED: N_("Kopia modelu różni się od oryginału (suma SHA-256): eksport przerwany."),
  TRAIN_NOTHING_TO_RESUME: N_("Nie ma przerwanego treningu do wznowienia."),
  LOCAL_MODEL_TRAINED_HASH_MISMATCH: N_("Kopia modelu w folderze modeli różni się od wyniku treningu (SHA-256): instalacja przerwana."),
  LOCAL_MODEL_PROVISIONING_IN_PROGRESS: N_("Trwa instalacja innego modelu lokalnego: spróbuj po jej zakończeniu.")
};

function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.max(1, Math.round((seconds % 3600) / 60));
  return hours ? t("{hours} h {minutes} min", { hours, minutes }) : t("{minutes} min", { minutes });
}

// The trainable bases (bielik-training.ts TRAINING_BASES): repository and size of the weights.
const BASES = {
  BIELIK: { repo: "speakleash/Bielik-11B-v3.0-Instruct", size: 22, folder: "D:\\modele\\Bielik-11B-v3.0-Instruct" },
  MISTRAL: { repo: "mistralai/Mistral-Nemo-Instruct-2407", size: 25, folder: "D:\\modele\\Mistral-Nemo-Instruct-2407" }
} as const;

function baseOf(settings: Pick<BielikTrainingSettings, "baseFamily" | "bielikVersion"> | null) {
  if (settings?.baseFamily === "MISTRAL") return BASES.MISTRAL;
  const version = settings?.bielikVersion && /^\d{1,2}\.\d{1,2}$/u.test(settings.bielikVersion) ? settings.bielikVersion : "3.0";
  // A newer Bielik: the full weights of the installed version (bielik-training.ts trainingBase).
  return version === "3.0"
    ? BASES.BIELIK
    : { repo: `speakleash/Bielik-11B-v${version}-Instruct`, size: BASES.BIELIK.size, folder: `D:\\modele\\Bielik-11B-v${version}-Instruct` };
}

function problemText(code: string, packages: string[] = [], base: { repo: string; size: number } = BASES.BIELIK): string {
  const text = PROBLEMS[code];
  if (text) return t(text, { packages: packages.join(", "), repo: base.repo, size: base.size });
  // The program's background service does not answer (restarting, or stopped after an error).
  if (code.startsWith("DESKTOP_RUNTIME_PROXY_FAILED")) return t("Usługa programu nie odpowiada (trwa ponowne uruchomienie albo zatrzymała się po błędzie). Odczekaj chwilę i wybierz „Sprawdź ponownie”; jeśli to się powtarza, uruchom program ponownie. Kod: {code}", { code });
  return code;
}

type EditableKey = "baseModelDir" | "llamaCppDir" | "epochs" | "learningRate" | "loraRank" | "targetDir" | "publishUrl" | "hfToken";

const PREPARABLE = ["TRAIN_PACKAGES_MISSING", "TRAIN_TORCH_WITHOUT_CUDA", "TRAIN_BASE_MODEL_MISSING", "TRAIN_BASE_MODEL_INCOMPLETE", "TRAIN_LLAMA_CPP_MISSING"];
const PREP_STEPS: Record<string, string> = {
  packages: N_("instalacja pakietów Pythona"),
  llama: N_("pobieranie llama.cpp"),
  model: N_("pobieranie wag modelu bazowego")
};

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
  const [installed, setInstalled] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(false);
  const [preparation, setPreparation] = useState<BielikTrainingPreparation | null>(null);
  const problem = (code: string, packages: string[] = []) => problemText(code, packages, baseOf(settings));
  const [bielikVersions, setBielikVersions] = useState<string[]>(["3.0"]);
  const [weights, setWeights] = useState<BielikTrainingWeights[] | null>(null);
  const [oldRuns, setOldRuns] = useState<BielikOldRuns | null>(null);
  const [temporary, setTemporary] = useState<BielikTemporary | null>(null);
  const loadWeights = () => {
    void getBielikTrainingWeights().then((next) => setWeights(next.weights)).catch(() => undefined);
    void getBielikOldRuns().then(setOldRuns).catch(() => undefined);
    void getBielikTemporary().then(setTemporary).catch(() => undefined);
  };
  const [hfToken, setHfToken] = useState("");
  const autoPrepared = useRef(false);

  const fail = (failure: unknown) => setError(problem(failure instanceof ApiError ? failure.code : String(failure)));
  // Another model or version: its weights live elsewhere, so the folder is chosen again by the check.
  const rebase = (next: BielikTrainingSettings) => {
    const cleared = { ...next, baseModelDir: "" };
    setSettings(cleared);
    setCheck(null);
    void checkBielikTraining(cleared)
      .then((checked) => {
        setSettings({ ...cleared, ...checked.settings });
        setCheck(checked);
      })
      .catch(fail);
  };
  // Opened: the requirements are checked at once and the defaults filled in (user 2026-12-02).
  // The section shows as soon as the state is read: a requirements check that fails or outlasts the
  // connection (a running training holds the card) is an error inside it, not a missing section
  // (user 2026-12-19: the training window was gone).
  const load = () => {
    setError("");
    void getBielikTraining()
      .then(async (next) => {
        setStatus(next.status);
        setPreparation(next.preparation ?? null);
        setTrainingRoot(next.trainingRoot ?? null);
        if (next.bielikVersions?.length) setBielikVersions(next.bielikVersions);
        setSettings((current) => current ?? next.settings);
        loadWeights();
        try {
          const checked = await checkBielikTraining(next.settings);
          setSettings({ ...next.settings, ...checked.settings });
          setCheck(checked);
        } catch (failure) {
          fail(failure);
        }
      })
      .catch((failure: unknown) => {
        fail(failure);
        setUnread(true);
      });
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // What the application can fill in by itself is filled in at once, once per opening.
  useEffect(() => {
    if (!settings || !check || autoPrepared.current || preparation?.running || !check.python) return;
    if (!check.problems.some((problem) => PREPARABLE.includes(problem))) return;
    autoPrepared.current = true;
    void prepare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check, settings]);
  useEffect(() => {
    if (!preparation?.running) return undefined;
    const timer = window.setInterval(() => {
      void getBielikTraining()
        .then(async (next) => {
          setPreparation(next.preparation ?? null);
          if (next.preparation && !next.preparation.running) {
            loadWeights();
            const checked = await checkBielikTraining({ ...next.settings });
            setSettings({ ...next.settings, ...checked.settings });
            setCheck(checked);
          }
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [preparation?.running]);
  const running = status ? ["DATASET", "TRAINING", "MERGING", "CONVERTING"].includes(status.phase) : false;
  const [trainingRoot, setTrainingRoot] = useState<string | null>(null);
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => void getBielikTraining().then((next) => setStatus(next.status)).catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (!settings) {
    if (!unread) return null;
    return (
      <section className="core-law-updates rag-location bielik-training">
        <div className="maintenance-heading">
          <div>
            <strong>{t("Trening modelu lokalnego (Bielik, Mistral) na bazie RAG")}</strong>
          </div>
        </div>
        <p className="field-error">{error || t("Nie udało się odczytać stanu treningu.")}</p>
        <Button type="button" onClick={() => { setUnread(false); load(); }}>
          {t("Sprawdź ponownie")}
        </Button>
      </section>
    );
  }
  const scope: TrainingScope = shownScope(settings.scope);
  // The learned line and the presets follow the chosen track: law and routing learn on separate adapters.
  const trackOf = (of: TrainingScope) =>
    status?.tracks ? (of === "ROUTING_MECHANICS" ? status.tracks.routing : of === "LAW_ON_ROUTING" ? status.tracks.staged ?? null : status.tracks.law) : status?.learned ?? null;
  const track = trackOf(scope);
  // Stage 2 needs the stage-1 adapter to grow on.
  const stageOneReady = Boolean(status?.tracks?.routing.adapterDir);
  const continuing = (settings.trainingMode ?? "NEW_ONLY") === "NEW_ONLY" && Boolean(track?.adapterDir);
  const presetNote = continuing
    ? t("Nauka dalej: połowa zwykłego współczynnika uczenia, aby nowe przykłady nie wypłukały tego, czego model już się nauczył.")
    : scope === "ROUTING_MECHANICS"
      ? t("Zalecane dla etapu 1: 2 epoki, współczynnik 0,0002, rząd 16 (umiejętności pracy, odpowiedzi o stałym kształcie).")
      : scope === "LAW_ON_ROUTING"
        ? t("Zalecane dla etapu 2: 1 epoka, współczynnik 0,0001 (pełny, bo to nowy rodzaj danych); rząd LoRA zostaje z etapu 1. Jedna czwarta zbioru to powtórka etapu 1: cała mechanika pracy i część routingu, korzystania z RAG i aktualności aktów, aby ich nie zapomnieć.")
      : scope === "BOTH"
        ? t("Zalecane dla nauki całości: 1 epoka, współczynnik 0,0001, rząd 32; przykłady mechaniki pracy są powielane 3 razy, a ręczne kazusy routingu 3 razy, aby każda część dostała tyle powtórzeń, ile osobno.")
        : t("Zalecane dla prawa: 1 epoka, współczynnik 0,0001, rząd 32 (więcej epok utrwala stare brzmienia).");
  // A choice of set or mode puts in the recommended values at once; each can still be changed.
  const choose = (nextScope: TrainingScope, mode: "NEW_ONLY" | "REBUILD") => {
    const nextTrack = trackOf(nextScope);
    const preset = trainingPreset(nextScope, mode === "NEW_ONLY" && Boolean(nextTrack?.adapterDir));
    setSettings({ ...settings, scope: nextScope, trainingMode: mode, epochs: preset.epochs, learningRate: preset.learningRate, ...(preset.loraRank ? { loraRank: preset.loraRank } : {}) });
  };

  async function prepare(token = hfToken): Promise<void> {
    setError("");
    try {
      const next = await prepareBielikTraining(settings!, token);
      setSettings({ ...settings!, ...next.check.settings });
      setCheck(next.check);
      setPreparation(next.preparation);
    } catch (failure) {
      fail(failure);
    }
  }

  async function saveSetting(key: EditableKey, value: string): Promise<boolean> {
    if (key === "hfToken") {
      if (!/^hf_[A-Za-z0-9]{20,}$/u.test(value.trim())) {
        setError(t("Token Hugging Face zaczyna się od hf_."));
        return false;
      }
      setHfToken(value.trim());
      setEditing(null);
      void prepare(value.trim());
      return true;
    }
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

  // Old runs removed, but the adapters training continues from, after a confirmation (user 2026-12-11).
  async function removeOldRuns(): Promise<void> {
    if (!oldRuns) return;
    const size = (oldRuns.bytes / 1024 ** 3).toFixed(1);
    if (!window.confirm(t("Usunąć stare przebiegi treningu ({runs}, {size} GB)? Zostaje najnowszy przebieg i wyniki, od których trening idzie dalej.", { runs: oldRuns.runs, size }))) return;
    setBusy(true);
    setError("");
    try {
      setOldRuns((await removeBielikOldRuns()).left);
    } catch (failure) {
      fail(failure);
      loadWeights();
    } finally {
      setBusy(false);
    }
  }

  // Temporary data left behind, after a confirmation (user 2026-12-19).
  async function removeTemporaryData(): Promise<void> {
    if (!temporary) return;
    if (!window.confirm(t("Usunąć zbędne dane tymczasowe ({count}, {size} GB)? Pamięć podręczna bibliotek uczenia zostanie odtworzona przy następnym treningu.", { count: temporary.items.length, size: (temporary.bytes / 1024 ** 3).toFixed(1) }))) return;
    setBusy(true);
    setError("");
    try {
      setTemporary((await removeBielikTemporary()).left);
    } catch (failure) {
      fail(failure);
      loadWeights();
    } finally {
      setBusy(false);
    }
  }

  // Downloaded weights removed one by one, after a confirmation (user 2026-12-11).
  async function forgetToken(): Promise<void> {
    if (!window.confirm(t("Usunąć zapamiętany token Hugging Face z tego komputera? Przestanie działać także dla polecenia hf w wierszu poleceń."))) return;
    setError("");
    try {
      const { hfTokenStored } = await forgetBielikHfToken();
      setHfToken("");
      if (check) setCheck({ ...check, hfTokenStored });
    } catch (failure) {
      fail(failure);
    }
  }

  async function removeWeights(item: BielikTrainingWeights): Promise<void> {
    const size = (item.sizeBytes / 1024 ** 3).toFixed(1);
    if (!window.confirm(t("Usunąć wagi {repo} ({size} GB) z dysku? Trening tego modelu pobierze je ponownie.", { repo: item.repo, size }))) return;
    setBusy(true);
    setError("");
    try {
      setWeights((await removeBielikTrainingWeights(item.id)).weights);
      if (settings) {
        const checked = await checkBielikTraining(settings);
        setSettings({ ...settings, ...checked.settings });
        setCheck(checked);
      }
    } catch (failure) {
      fail(failure);
      loadWeights();
    } finally {
      setBusy(false);
    }
  }

  async function runCheck(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      const checked = await checkBielikTraining(settings!);
      setSettings({ ...settings!, ...checked.settings });
      setCheck(checked);
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function refreshStatus(): Promise<void> {
    try {
      setStatus((await getBielikTraining()).status);
    } catch {
      // the error shown already says what failed
    }
  }

  async function start(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setStatus(await startBielikTraining(settings!));
    } catch (failure) {
      fail(failure);
      // The run may be going on anyway (the answer came late, or another window started it): the panel
      // reads it again and follows it (user 2026-12-12: "Trening już trwa." with every button active).
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  }

  async function resume(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setStatus(await resumeBielikTraining());
    } catch (failure) {
      fail(failure);
      // The run may be going on anyway (the answer came late, or another window started it): the panel
      // reads it again and follows it (user 2026-12-12: "Trening już trwa." with every button active).
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  }

  async function installLocally(): Promise<void> {
    setError("");
    setBusy(true);
    try {
      setInstalled((await installTrainedBielik()).model.displayName);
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
            {t("Trening modelu lokalnego (Bielik, Mistral) na bazie RAG")}
            <InfoTip>
              {t("Zbiór uczący powstaje z kopii aktów ELI (brzmienie artykułów z adresem ELI i datą kopii) i z bazy orzeczeń (tezy z sądem, datą i sygnaturą). Trening LoRA wymaga karty NVIDIA z CUDA (sprawdzenie wymagań pokazuje jej pamięć), wag modelu bazowego (Bielik 11B v3 albo Mistral NeMo 12B) z Hugging Face i llama.cpp. Wytrenowany model nie zastępuje źródeł: aplikacja nadal sprawdza każdy przepis w ELI.")}
            </InfoTip>
          </strong>
        </div>
      </div>
      <div className="rag-location-row">
        <span className="rag-location-label">{t("Model do treningu")}</span>
        <ChoiceSelect
          label={t("Model do treningu")}
          hideLabel
          disabled={running || Boolean(preparation?.running)}
          value={settings.baseFamily ?? "BIELIK"}
          onValueChange={(next) => {
            const baseFamily = next === "MISTRAL" ? "MISTRAL" : "BIELIK";
            if (baseFamily === (settings.baseFamily ?? "BIELIK")) return;
            rebase({ ...settings, baseFamily });
          }}
          options={[
            { value: "BIELIK", label: t("Bielik 11B (speakleash)") },
            { value: "MISTRAL", label: t("Mistral NeMo 12B (mistralai)") }
          ]}
        />
      </div>
      {(settings.baseFamily ?? "BIELIK") === "BIELIK" ? (
        <div className="rag-location-row">
          <span className="rag-location-label">
            {t("Wersja Bielika")}
            <InfoTip>
              {t("Do wyboru wersja 3.0 i każda nowsza zainstalowana w aplikacji. Trening pobiera pełne wagi wybranej wersji z Hugging Face (plik GGUF nie nadaje się do treningu).")}
            </InfoTip>
          </span>
          <ChoiceSelect
            label={t("Wersja Bielika")}
            hideLabel
            disabled={running || Boolean(preparation?.running)}
            value={bielikVersions.includes(settings.bielikVersion ?? "3.0") ? (settings.bielikVersion ?? "3.0") : "3.0"}
            onValueChange={(next) => {
              if (next === (settings.bielikVersion ?? "3.0")) return;
              rebase({ ...settings, bielikVersion: next });
            }}
            options={bielikVersions.map((version) => ({
              value: version,
              label: version === "3.0" ? t("v3.0 (poprzednia wersja podstawowa)") : t("v{version} (zainstalowana)", { version })
            }))}
          />
        </div>
      ) : null}
      {trainingRoot ? (
        <p className="rag-location-size">
          {t("Folder treningu: {path}. Tu trafiają pobrane wagi (gdy nie wskażesz innego folderu niżej), przebiegi z zapisami postępu i wytrenowany model. Przeniesiesz go w sekcji „Lokalizacja bazy RAG i modeli”.", { path: trainingRoot })}
        </p>
      ) : null}
      {row("baseModelDir", t("Model bazowy (wagi z Hugging Face)"), settings.baseModelDir, baseOf(settings).folder)}
      <p className="rag-location-size">
        {t("Aby pobrać wagi w inne miejsce (np. na inny dysk), wpisz tu nowy folder przed „Uzupełnij brakujące”; wagi już pobrane przeniesiesz razem z folderem treningu.")}
      </p>
      {row("llamaCppDir", t("llama.cpp (konwersja do GGUF)"), settings.llamaCppDir, "D:\\llama.cpp")}
      {row("epochs", t("Liczba epok"), String(settings.epochs))}
      {row("learningRate", t("Współczynnik uczenia"), String(settings.learningRate))}
      {row("loraRank", t("Rząd LoRA"), String(settings.loraRank))}
      <div className="rag-location-row">
        <span className="rag-location-label">
          {t("Czego uczyć")}
          <InfoTip>
            {t("Prawo: aktualne teksty jednolite z ELI, nowelizacje ogłoszone po nich i uchylenia oraz kanon orzeczeń: do 5000 najważniejszych (uchwały SN i NSA, orzeczenia TK, orzeczenia cytowane w co najmniej 3 innych z biblioteki), uczony w każdym przebiegu. Pozostałe orzeczenia, uchwały i interpretacje model bierze z bazy RAG w chwili pytania, z sygnaturą i datą. Routing: kazusy z oznaczoną dziedziną i skillem (bez próbki odłożonej do pomiaru), w tym samym prompcie, którym aplikacja kieruje sprawy. Mechanika pracy: zachowania wymagane przez zasady obowiązkowe skilli: zakaz podawania przepisów i sygnatur z pamięci, kontrakt weryfikacji orzeczeń (potwierdzone, inna data, poza zakresem bazy, kopia indeksu NSA i WSA bez awansu) i kolejność kroków pisma procesowego (krok obowiązkowy nie jest pomijany, pismo z otwartymi krokami pozostaje projektem). Model nie uczy się tekstu skilli, bo aplikacja podaje go w każdej rozmowie, a wyuczona kopia starzałaby się z każdą wersją. Zalecana kolejność: etap 1 uczy umiejętności pracy: routingu, mechaniki, korzystania z fragmentów RAG (wybór właściwego spośród podsuniętych, cytowanie z adresem ELI i datą, „brak w źródłach”) i aktualności aktów (akt nie obowiązuje, zmiany po tekście jednolitym). Model po etapie 1 nadaje się już do pracy, bo brzmienie przepisów i tak pochodzi z ELI. Etap 2 dodaje wiedzę: brzmienie przepisów i kanon orzeczeń, na wyniku etapu 1, z powtórką jednej czwartej etapu 1, w tym całej mechaniki, aby jej nie zapomnieć (Ibrahim i in., 2024). Wynik etapu 2 to jeden kompletny model do codziennej pracy. „Naraz” uczy wszystkiego w jednym treningu; „Tylko prawo” daje osobny model bez routingu. Każdy wybór ma własną ścieżkę nauki: modele z różnych ścieżek nie łączą się same. Orzecznictwo działa z bazy RAG niezależnie od tego wyboru.")}
          </InfoTip>
        </span>
        <ChoiceSelect
          label={t("Czego uczyć")}
          hideLabel
          value={scope}
          onValueChange={(next) => choose(shownScope(next), settings.trainingMode ?? "NEW_ONLY")}
          options={[
            { value: "ROUTING_MECHANICS", label: t("Etap 1: routing, mechanika pracy, korzystanie z RAG i aktualność aktów (zalecany początek)") },
            { value: "LAW_ON_ROUTING", label: t("Etap 2: prawo na modelu z etapu 1") },
            { value: "BOTH", label: t("Prawo, routing i mechanika naraz w jednym treningu") },
            { value: "LAW", label: t("Tylko prawo (osobny model, bez routingu)") }
          ]}
        />
      </div>
      {scope === "LAW_ON_ROUTING" && status?.tracks && !stageOneReady ? (
        <p className="rag-location-size">{t("Etap 2 wymaga ukończonego etapu 1: najpierw wytrenuj routing spraw i mechanikę pracy.")}</p>
      ) : null}
      {scope === "LAW" || scope === "BOTH" || scope === "LAW_ON_ROUTING" ? (
        <div className="rag-location-row">
          <span className="rag-location-label">
            {t("Sposób nauki prawa")}
            <InfoTip>
              {t("Rdzeń z RAG: model uczy się na pamięć brzmienia tylko najczęściej stosowanych aktów (kodeksy, Konstytucja, Ordynacja podatkowa, ustawy o podatkach dochodowych i VAT, prawo upadłościowe i restrukturyzacyjne, postępowanie przed sądami administracyjnymi, zamówienia publiczne, koszty sądowe, ubezpieczenia społeczne i emerytury, lokatorzy, księgi wieczyste, nieruchomości, prawo budowlane, dane osobowe i kilka innych). Każdy artykuł dostaje trzy różnie sformułowane pytania. Pozostałe akty model czyta z bazy RAG; korzystania z RAG (fragmenty niezwiązane z pytaniem obok właściwego, cytowanie, „brak w źródłach”) uczy etap 1. Tak zalecają badania: dotrenowanie słabo wprowadza nowe fakty w porównaniu z RAG (Ovadia i in., 2024), nowe fakty uczone na siłę zwiększają zmyślanie (Gekhman i in., 2024), fakt jest dostępny dla modelu, gdy widział go w różnych sformułowaniach (Allen-Zhu i Li, 2024), a nauka na fragmentach z zakłócaczami uczy korzystania z kontekstu (RAFT, Zhang i in., 2024). Model bez nauki brzmienia to model po samym etapie 1: korzystania z RAG i aktualności aktów uczy już etap 1. Wszystkie akty: brzmienie każdego artykułu każdego aktu, jedno pytanie na artykuł (sposób sprzed wersji 0.2.55).")}
            </InfoTip>
          </span>
          <ChoiceSelect
            label={t("Sposób nauki prawa")}
            hideLabel
            value={settings.lawKnowledge ?? "CORE_RAFT"}
            onValueChange={(next) => setSettings({ ...settings, lawKnowledge: next === "ALL_WORDING" ? "ALL_WORDING" : "CORE_RAFT" })}
            options={[
              { value: "CORE_RAFT", label: t("Rdzeń aktów na pamięć, reszta z RAG (zalecane)") },
              { value: "ALL_WORDING", label: t("Brzmienie wszystkich aktów (dawny sposób)") }
            ]}
          />
        </div>
      ) : null}
      <div className="rag-location-row">
        <span className="rag-location-label">
          {t("Tryb nauki")}
          <InfoTip>
            {t("Tylko nowe: model uczy się dalej od poprzedniego wyniku, tylko przykładów, których jeszcze nie zna (nowe akty, zmienione brzmienia, uchylenia), z krótką powtórką znanych. Zmienione i uchylone przepisy są uczone w nowym stanie, co wypiera stare brzmienie, ale nie gwarantuje jego całkowitego zapomnienia. Przebudowa: nowa nauka od wag bazowych na całym zbiorze; stare brzmienia znikają na pewno, trwa jak pierwszy trening.")}
          </InfoTip>
        </span>
        <ChoiceSelect
          label={t("Tryb nauki")}
          hideLabel
          value={settings.trainingMode ?? "NEW_ONLY"}
          onValueChange={(next) => choose(scope, next === "REBUILD" ? "REBUILD" : "NEW_ONLY")}
          options={[
            { value: "NEW_ONLY", label: t("Tylko nowe (dalej od poprzedniego wyniku)") },
            { value: "REBUILD", label: t("Przebudowa od nowa (cały zbiór z nowymi elementami)") }
          ]}
        />
      </div>
      <div className="rag-location-row">
        <span className="rag-location-label">
          {t("Wielkość zbioru w jednym treningu")}
          <InfoTip>
            {t("Pełny zbiór to ok. 280 000 przykładów: na karcie z 12 GB pamięci kilka tygodni nauki. Szybki dzieli artykuły spoza kodeksów, pakiet kazusów routingu, routing materiałów i przykłady RAG na 10 rozłącznych części, średni na 3. Każdy trening w trybie „Tylko nowe” uczy następnej części i powtarza fragment poprzednich, żeby ich nie zapomnieć. Kodeksy, Konstytucja, ręcznie opisane kazusy routingu, kanon orzeczeń i mechanika są w każdej części. Po wszystkich częściach model zna cały zbiór; takie douczanie z powtórką daje wynik porównywalny z nauką całości naraz (Ibrahim i in., 2024).")}
          </InfoTip>
        </span>
        <ChoiceSelect
          label={t("Wielkość zbioru w jednym treningu")}
          hideLabel
          value={settings.datasetSize ?? "FULL"}
          onValueChange={(next) => setSettings({ ...settings, datasetSize: next === "FAST" || next === "MEDIUM" ? next : "FULL" })}
          options={[
            { value: "FAST", label: t("Szybki: 10 części, jedna na trening (zalecany)") },
            { value: "MEDIUM", label: t("Średni: 3 części, jedna na trening") },
            { value: "FULL", label: t("Pełny: cały zbiór") }
          ]}
        />
      </div>
      {scope === "LAW_ON_ROUTING" ? <p className="rag-location-size">{t("Katalog umiejętności w powtórce routingu: taki sam jak w etapie 1.")}</p> : null}
      {scope === "BOTH" || scope === "ROUTING_MECHANICS" ? (
        <div className="rag-location-row">
          <span className="rag-location-label">
            {t("Katalog umiejętności w nauce routingu")}
            <InfoTip>
              {t("Każdy kazus routingu zawiera katalog umiejętności, z którego model wybiera. Pełny katalog (nazwa i opis) to ok. 6 800 znaków, prawie cały przykład. Skrócony podaje same nazwy, ok. 2 500 znaków, więc nauka routingu trwa mniej więcej o połowę krócej. Model uczony skróconym katalogiem dostaje w pracy ten sam skrócony katalog. Po dodaniu nowej umiejętności trzeba go douczyć, bo opisu nowej nazwy nie zna. Zmiana katalogu przy nauce dalej oznacza przebudowę od wag bazowych.")}
            </InfoTip>
          </span>
          <ChoiceSelect
            label={t("Katalog umiejętności w nauce routingu")}
            hideLabel
            value={settings.routingCatalog ?? "FULL"}
            onValueChange={(next) => setSettings({ ...settings, routingCatalog: next === "SHORT" ? "SHORT" : "FULL" })}
            options={[
              { value: "SHORT", label: t("Skrócony: same nazwy umiejętności (szybciej)") },
              { value: "FULL", label: t("Pełny: nazwy i opisy") }
            ]}
          />
        </div>
      ) : null}
      {scope === "LAW" || scope === "BOTH" || scope === "ROUTING_MECHANICS" ? (
        <div className="rag-location-row">
          <span className="rag-location-label">
            {t("Nauka korzystania z RAG")}
            <InfoTip>
              {t("Przykłady w formacie, w jakim aplikacja podaje modelowi znalezione fragmenty: pytanie, kilka fragmentów (właściwy wśród podobnych) i odpowiedź, która cytuje właściwy fragment z adresem ELI albo sygnaturą, datą i ostrzeżeniem, a gdy żaden nie pasuje, mówi to i wskazuje, jak szukać dalej. Podstawowa: tylko teksty jednolite. Pełna: także orzeczenia, uchwały i interpretacje z bazy. Po 20 000 przykładów na rodzaj.")}
            </InfoTip>
          </span>
          <ChoiceSelect
            label={t("Nauka korzystania z RAG")}
            hideLabel
            value={settings.ragUse ?? "ALL"}
            onValueChange={(next) => setSettings({ ...settings, ragUse: next === "ACTS" || next === "OFF" ? next : "ALL" })}
            options={[
              { value: "ALL", label: t("Pełna: teksty jednolite, orzeczenia, uchwały i interpretacje (zalecane)") },
              { value: "ACTS", label: t("Podstawowa: tylko teksty jednolite") },
              { value: "OFF", label: t("Bez nauki korzystania z RAG") }
            ]}
          />
        </div>
      ) : null}
      <div className="rag-location-row">
        <span className="rag-location-label">
          {t("Zapominanie nieaktualnych przepisów")}
          <InfoTip>
            {t("Nauka dalej wypiera stare brzmienie, ale go nie usuwa; przebudowa od wag bazowych usuwa je na pewno. Automatycznie: zamiast nauki dalej aplikacja robi przebudowę, gdy zmienione i uchylone artykuły to co najmniej 3% nauczonych (najmniej 25), po 6 przebiegach dalej od ostatniej przebudowy (tylko przy pełnym zbiorze; przy zbiorze w częściach douczanie z powtórką nie wymaga okresowej przebudowy), albo gdy model zna jeszcze orzeczenia z dawnego zbioru (teraz bierze je z RAG).")}
          </InfoTip>
        </span>
        <ChoiceSelect
          label={t("Zapominanie nieaktualnych przepisów")}
          hideLabel
          value={settings.forgetting ?? "AUTO"}
          onValueChange={(next) => setSettings({ ...settings, forgetting: next === "OFF" ? "OFF" : "AUTO" })}
          options={[
            { value: "AUTO", label: t("Automatycznie: przebudowa, gdy przybyło nieaktualnych (zalecane)") },
            { value: "OFF", label: t("Tylko gdy wybiorę przebudowę") }
          ]}
        />
      </div>
      {presetNote ? <p className="rag-location-size">{presetNote}</p> : null}
      {track ? (
        <p className="rag-location-size">
          {track.examples
            ? scope === "ROUTING_MECHANICS"
              ? t("Routing nauczony dotąd: {routing} kazusów; przebiegów: {runs}, ostatni {date}.", { routing: track.routing, runs: track.runs, date: track.lastAt?.slice(0, 10) ?? "-" })
              : t("Prawo nauczone dotąd: {articles} artykułów z {acts} aktów, {canon} orzeczeń z kanonu, {rag} przykładów korzystania z RAG, {routing} kazusów routingu; przebiegów: {runs}, ostatni {date}.", {
                  articles: track.articles,
                  acts: track.acts,
                  canon: track.canon ?? 0,
                  rag: track.rag ?? 0,
                  routing: track.routing,
                  runs: track.runs,
                  date: track.lastAt?.slice(0, 10) ?? "-"
                })
            : scope === "LAW_ON_ROUTING"
              ? t("Etap 2 nie był jeszcze trenowany: pierwszy trening zacznie od wyniku etapu 1.")
              : t("Ta ścieżka nauki nie była jeszcze trenowana na tym modelu: pierwszy trening obejmie cały zbiór od wag bazowych.")}
          {track.caseLaw && scope !== "ROUTING_MECHANICS" ? ` ${t("Model zna jeszcze {count} orzeczeń z dawnego zbioru: przy zapominaniu automatycznym najbliższy trening będzie przebudową bez nich.", { count: track.caseLaw })}` : ""}
          {continuing || (scope === "LAW_ON_ROUTING" && stageOneReady) ? ` ${t("Nauka dalej zachowuje rząd LoRA poprzedniego wyniku ({rank} nie zostanie użyty).", { rank: settings.loraRank })}` : ""}
        </p>
      ) : null}
      <div className="rag-location-row">
        <span className="rag-location-label">{t("Kwantyzacja wyniku")}</span>
        <ChoiceSelect
          label={t("Kwantyzacja wyniku")}
          hideLabel
          value={settings.quantization}
          onValueChange={(next) => setSettings({ ...settings, quantization: next === "Q5_K_M" || next === "Q8_0" ? next : "Q4_K_M" })}
          options={[
            { value: "Q4_K_M", label: t("Q4_K_M (jak obecne modele lokalne)") },
            { value: "Q5_K_M", label: t("Q5_K_M (dokładniejszy, większy plik)") },
            { value: "Q8_0", label: t("Q8_0 (najdokładniejszy, największy plik)") }
          ]}
        />
      </div>

      <div className="bielik-training-actions">
        <Button type="button" disabled={busy || running || Boolean(preparation?.running)} onClick={() => void runCheck()}>{t("Sprawdź wymagania")}</Button>
        {check?.python && check.problems.some((problem) => PREPARABLE.includes(problem)) && !preparation?.running ? (
          <Button type="button" disabled={busy || running} onClick={() => void prepare()}>{t("Uzupełnij brakujące")}</Button>
        ) : null}
        {preparation?.running ? <Button type="button" onClick={() => void cancelBielikPreparation().then(setPreparation)}>{t("Przerwij uzupełnianie")}</Button> : null}
        <Button type="button" disabled={busy || running || !ready} onClick={() => void start()}>{t("Rozpocznij trening")}</Button>
        {running ? <Button type="button" onClick={() => void cancelBielikTraining().then(setStatus)}>{t("Przerwij")}</Button> : null}
        {!running && status?.resumable ? (
          <Button type="button" disabled={busy || Boolean(preparation?.running)} onClick={() => void resume()}>
            {t("Wznów od etapu: {phase}", { phase: t(PHASES[resumeStage(status.resumable.phase)]) })}
            {status.resumable.totalSteps ? ` (${t("krok {step} z {total}", { step: status.resumable.step, total: status.resumable.totalSteps })})` : ""}
          </Button>
        ) : null}
      </div>

      {check ? (
        <ul className="bielik-training-check">
          <li>{check.python ? t("Python {version} (polecenie {python})", { version: check.pythonVersion ?? "?", python: check.python }) : problem("TRAIN_PYTHON_MISSING")}</li>
          <li>
            {check.gpu
              ? t("Karta graficzna: {name}, {gb} GB pamięci", { name: check.gpu.name, gb: check.gpu.memoryGb })
              : check.cuda
                ? t("Karta NVIDIA: {gb} GB pamięci", { gb: check.gpuMemoryGb ?? "?" })
                : problem("TRAIN_NO_GPU")}
            {check.problems.includes("TRAIN_TORCH_WITHOUT_CUDA") ? ` ${problem("TRAIN_TORCH_WITHOUT_CUDA")}` : ""}
          </li>
          <li>{check.packages.length ? problem("TRAIN_PACKAGES_MISSING", check.packages) : t("Pakiety Pythona: zainstalowane")}</li>
          <li>
            {check.baseModel
              ? t("Model bazowy: kompletny")
              : check.problems.includes("TRAIN_BASE_MODEL_INCOMPLETE")
                ? problem("TRAIN_BASE_MODEL_INCOMPLETE", check.baseModelMissing ?? [])
                : problem("TRAIN_BASE_MODEL_MISSING")}
          </li>
          <li>{check.llamaCpp ? t("llama.cpp: znaleziony") : problem("TRAIN_LLAMA_CPP_MISSING")}</li>
          {check.hfTokenStored ? (
            <li>
              {t("Token Hugging Face: zapamiętany na tym komputerze")}
              <InfoTip>{t("Token wpisany raz jest zapisywany po tym, jak Hugging Face go przyjmie, w tym samym miejscu co po poleceniu hf auth login. Nie trzeba go wpisywać ponownie.")}</InfoTip>{" "}
              <Button type="button" disabled={busy || Boolean(preparation?.running)} onClick={() => void forgetToken()}>
                {t("Usuń token")}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="field-help">{t("Sprawdzam wymagania…")}</p>
      )}

      {weights && weights.length ? (
        <div className="bielik-training-weights">
          <p>
            <strong>{t("Pobrane wagi modeli bazowych ({count})", { count: weights.length })}</strong>
            <InfoTip>
              {t("Wagi pobrane przez aplikację do treningu (folder aplikacji albo pamięć podręczna Hugging Face). Folder wskazany ręcznie nie jest tu pokazywany i nie zostanie usunięty.")}
            </InfoTip>
          </p>
          <ul className="bielik-training-check">
            {weights.map((item) => (
              <li key={item.id}>
                {t("{repo}: {size} GB, {where}", {
                  repo: item.repo,
                  size: (item.sizeBytes / 1024 ** 3).toFixed(1),
                  where: item.location === "MODELS" ? t("folder aplikacji") : t("pamięć podręczna Hugging Face")
                })}
                {item.complete ? "" : item.parts ? ` ${t("(niekompletne: {done} z {total} plików wag)", { done: item.parts.done, total: item.parts.total })}` : ` ${t("(niekompletne)")}`}
                {(item.partialBytes ?? 0) >= 0.05 * 1024 ** 3
                  ? ` ${t("+ {size} GB części w trakcie pobierania albo pozostałych po przerwanym (usuwane po pobraniu całości)", { size: ((item.partialBytes ?? 0) / 1024 ** 3).toFixed(1) })}`
                  : ""}{" "}
                <Button type="button" aria-label={t("Usuń wagi {repo}", { repo: item.repo })} disabled={busy || running || Boolean(preparation?.running)} onClick={() => void removeWeights(item)}>
                  {t("Usuń")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {oldRuns && oldRuns.runs > 0 ? (
        <p className="rag-location-size">
          {t("Stare przebiegi treningu: {runs}, {size} GB (zbiory uczące, zapisy postępu, poprzednie modele).", { runs: oldRuns.runs, size: (oldRuns.bytes / 1024 ** 3).toFixed(1) })}
          <InfoTip>
            {t("Po każdym ukończonym treningu aplikacja sama usuwa starsze przebiegi. Zostaje najnowszy przebieg (jego model albo etap do wznowienia) i z wcześniejszych tylko wynik, od którego trening idzie dalej w trybie „Tylko nowe”.")}
          </InfoTip>{" "}
          <Button type="button" disabled={busy || running || Boolean(preparation?.running)} onClick={() => void removeOldRuns()}>
            {t("Usuń stare przebiegi")}
          </Button>
        </p>
      ) : null}

      {temporary && temporary.items.length > 0 ? (
        <p className="rag-location-size">
          {t("Zbędne dane tymczasowe: {count}, {size} GB.", { count: temporary.items.length, size: (temporary.bytes / 1024 ** 3).toFixed(1) })}
          <InfoTip>
            {t("Pozostałości przerwanych treningów i pobrań, pamięć podręczna zbiorów uczących z wcześniejszych wersji oraz pliki tymczasowe aplikacji starsze niż doba. Własne pozostałości aplikacja usuwa sama przy starcie i przed treningiem; pamięć podręczną bibliotek uczenia (wspólną z innymi programami) usuwa ten przycisk.")}
          </InfoTip>{" "}
          <Button type="button" disabled={busy || running || Boolean(preparation?.running)} onClick={() => void removeTemporaryData()}>
            {t("Usuń dane tymczasowe")}
          </Button>
        </p>
      ) : null}

      {preparation && (preparation.running || preparation.error) ? (
        <div className="bielik-training-status">
          <p>
            <strong>
              {preparation.running
                ? t("Uzupełnianie: {step}", { step: t(PREP_STEPS[preparation.step ?? ""] ?? N_("przygotowanie")) })
                : problem(preparation.error ?? "PREP_FAILED")}
            </strong>
          </p>
          {preparation.error === "PREP_MODEL_GATED" ? row("hfToken", t("Token Hugging Face"), hfToken ? "hf_…" : "", "hf_...") : null}
          {preparation.log.length ? <pre className="bielik-training-log">{preparation.log.slice(-6).join("\n")}</pre> : null}
        </div>
      ) : null}

      {status && status.phase !== "IDLE" ? (
        <div className="bielik-training-status">
          <p>
            <strong>{t("Stan: {phase}", { phase: t(PHASES[status.phase]) })}</strong>
            {status.totalSteps ? ` · ${t("krok {step} z {total}", { step: status.step, total: status.totalSteps })}` : ""}
            {status.loss !== null ? ` · ${t("strata {loss}", { loss: status.loss })}` : ""}
            {status.validLoss !== null ? ` · ${t("strata na zbiorze kontrolnym {loss}", { loss: status.validLoss })}` : ""}
          </p>
          {status.progress && status.progress.percent !== null && status.phase !== "FAILED" && status.phase !== "CANCELLED" ? (
            <div className="local-ai-progress">
              <progress max={100} value={status.progress.percent} />
              <small>
                {t("etap {stage} z {stages}", { stage: status.progress.stage, stages: status.progress.stages })}
                {` · ${status.progress.percent}%`}
                {status.progress.etaSeconds !== null ? ` · ${t("pozostało ok. {time}", { time: duration(status.progress.etaSeconds) })}` : ""}
                {status.resumedFrom ? ` · ${t("wznowiono od: {from}", { from: resumedText(status.resumedFrom) })}` : ""}
              </small>
            </div>
          ) : null}
          {status.device ? (
            <p className="rag-location-size">
              {status.device.cuda
                ? typeof status.device.freeBeforeGb === "number"
                  ? t("Karta graficzna: {gpu}, {vram} GB pamięci; wolne przed wczytaniem modelu {before} GB, po wczytaniu {free} GB; model {mode}.", {
                      gpu: status.device.gpu ?? "?",
                      vram: status.device.vramGb ?? "?",
                      before: status.device.freeBeforeGb,
                      free: status.device.freeGb ?? "?",
                      mode: status.device.quantized ? t("4-bitowy") : t("w pełnej precyzji (bez 4-bitów)")
                    })
                  : t("Karta graficzna: {gpu}, {vram} GB pamięci (wolne po wczytaniu modelu: {free} GB); model {mode}.", {
                      gpu: status.device.gpu ?? "?",
                      vram: status.device.vramGb ?? "?",
                      free: status.device.freeGb ?? "?",
                      mode: status.device.quantized ? t("4-bitowy") : t("w pełnej precyzji (bez 4-bitów)")
                    })
                : t("Trening na procesorze: nie wykryto karty z CUDA.")}
              {status.device.cuda && typeof status.device.freeBeforeGb === "number" && status.device.vramGb && status.device.vramGb - status.device.freeBeforeGb > 1.5
                ? ` ${t("Inne programy zajmowały {used} GB pamięci karty przed startem; zamknięcie ich przyspieszy trening.", { used: (status.device.vramGb - status.device.freeBeforeGb).toFixed(1) })}`
                : ""}
              {status.device.offloaded ? ` ${t("Na karcie nie zmieściło się {count} z {layers} części modelu: są w pamięci RAM lub na dysku.", { count: status.device.offloaded, layers: status.device.layers })}` : ""}
            </p>
          ) : null}
          {status.batching ? <TrainingBatchingNote batching={status.batching} /> : null}
          {status.phase === "TRAINING" && status.gpuShared ? (
            <p className="bielik-training-warning" role="status">
              <strong>{t("Lokalny model aplikacji działa na tej samej karcie.")}</strong>{" "}
              {t("Zajmuje kilka GB jej pamięci, więc trening przenosi resztę do RAM i zwalnia wielokrotnie. Aplikacja zatrzymuje go przy starcie treningu; uruchomił się ponownie, bo użyto lokalnej AI. Na czas treningu korzystaj z modeli w chmurze.")}
            </p>
          ) : null}
          {status.phase === "TRAINING" && ((status.device && (!status.device.cuda || !status.device.quantized || status.device.offloaded > 0)) || (status.progress?.etaSeconds ?? 0) > SLOW_ETA_SECONDS) ? (
            <p className="bielik-training-warning" role="status">
              <strong>{t("Trening idzie bardzo wolno.")}</strong>{" "}
              {status.device && !status.device.cuda
                ? t("Model 11B na procesorze uczy się miesiącami: potrzebna karta NVIDIA z CUDA.")
                : status.device && !status.device.quantized
                  ? t("Model nie jest 4-bitowy (brak pakietu bitsandbytes), więc nie mieści się na karcie: użyj \u201eUzupełnij brakujące\u201d i wznów.")
                  : status.device && status.device.offloaded > 0
                    ? t("Część modelu jest poza kartą i każdy krok przechodzi przez pamięć RAM. Do 4-bitowego Bielika 11B potrzeba co najmniej 12 GB, wygodnie 16 do 24 GB pamięci karty; zamknij inne programy używające karty.")
                    : t("Sprawdź, czy kartą nie dzieli się inny program (lokalny model, gra, przeglądarka z akceleracją, LM Studio, Ollama).") + " "
                      + t("Najczęstsza przyczyna w Windows: sterownik NVIDIA przenosi brakującą pamięć karty do RAM (ustawienie \u201eCUDA - zasady rezerwy pamięci systemowej\u201d w Panelu sterowania NVIDIA). Ustaw \u201eWolę bez rezerwy pamięci systemowej\u201d dla Pythona; jeśli trening przerwie się brakiem pamięci, karta jest za mała.")}{" "}
              {t("Czas skraca też tryb \u201eTylko nowe\u201d przy kolejnych treningach.")}
            </p>
          ) : null}
          {status.dataset ? (
            <p className="rag-location-size">
              {datasetSummary(status.dataset)}
              {status.dataset.sources.routing ? ` ${t("Kazusy routingu: {count}.", { count: status.dataset.sources.routing })}` : ""}
              {status.dataset.sources.canon ? ` ${t("Kanon orzeczeń (uczony zawsze): {count}.", { count: status.dataset.sources.canon })}` : ""}
              {status.dataset.sources.rag ? ` ${t("Przykłady korzystania z RAG: {count}.", { count: status.dataset.sources.rag })}` : ""}
              {status.dataset.sources.mechanics ? ` ${t("Przykłady mechaniki pracy: {count}.", { count: status.dataset.sources.mechanics })}` : ""}
              {status.datasetParts && status.datasetParts.count > 1
                ? ` ${t("Część zbioru: {parts} z {count}; po tym treningu poznane części: {learned} z {count}.", { parts: status.datasetParts.include.map((part) => part + 1).join(", "), count: status.datasetParts.count, learned: status.datasetParts.learned.length })}`
                : ""}
              {status.forgot
                ? ` ${
                    status.forgot === "CASE_LAW_TO_RAG"
                      ? t("Przebudowa od wag bazowych: model znał orzeczenia z dawnego zbioru, teraz bierze je z RAG.")
                      : status.forgot === "MANY_RUNS"
                        ? t("Przebudowa od wag bazowych: 6 przebiegów nauki dalej od ostatniej przebudowy.")
                        : status.forgot === "OUTDATED" && status.datasetParts && status.datasetParts.include.length > 1
                          ? t("Przebudowa od wag bazowych: przybyło nieaktualnych przepisów; uczy wszystkich części zbioru poznanych dotąd, w obecnym brzmieniu.")
                        : status.forgot === "STAGE_BASE"
                          ? t("Etap 2 od nowa na nowym wyniku etapu 1: etap 1 był trenowany ponownie.")
                        : status.forgot === "CATALOG"
                          ? t("Przebudowa od wag bazowych: poprzedni model uczył się routingu z innym katalogiem umiejętności.")
                        : t("Przebudowa od wag bazowych: przybyło nieaktualnych przepisów (zmienione i uchylone artykuły ponad próg).")
                  }`
                : ""}
              {status.dataset.incremental
                ? ` ${t("Nowe do nauki: {fresh} (zmienione brzmienia: {changed}, uchylone: {repealed}, nowe źródło: {resourced}); powtórka znanych: {replayed}.", {
                    fresh: status.dataset.fresh ?? 0,
                    changed: status.dataset.changed ?? 0,
                    repealed: status.dataset.repealed ?? 0,
                    resourced: status.dataset.resourced ?? 0,
                    replayed: status.dataset.replayed ?? 0
                  })}`
                : ""}
            </p>
          ) : null}
          {status.dataset && status.totalSteps > 0 && (status.phase === "TRAINING" || status.phase === "MERGING" || status.phase === "CONVERTING" || status.phase === "DONE") ? (
            <p className="rag-location-size">
              {t("Nauczone w tym przebiegu: {done} z {total} przykładów ({percent}%).", {
                done: Math.round((status.dataset.train * Math.min(status.step, status.totalSteps)) / status.totalSteps),
                total: status.dataset.train,
                percent: Math.round((100 * Math.min(status.step, status.totalSteps)) / status.totalSteps)
              })}
              {status.continuesFrom ? ` ${t("Ciąg dalszy poprzedniego wyniku.")}` : ""}
            </p>
          ) : null}
          {status.error ? <p className="field-error">{problem(status.error)}</p> : null}
          {status.phase === "FAILED" && status.log.length ? <pre className="bielik-training-log">{status.log.slice(-8).join("\n")}</pre> : null}
        </div>
      ) : null}

      {status?.phase === "DONE" && status.gguf ? (
        <div className="bielik-training-export">
          <p>{t("Model gotowy: {size} GB, SHA-256 {sha}", { size: (status.gguf.bytes / 1024 ** 3).toFixed(1), sha: status.gguf.sha256.slice(0, 16) })}</p>
          {row("targetDir", t("Katalog eksportu"), target.targetDir, "D:\\LexMachina\\wydanie")}
          {row("publishUrl", t("Adres publikacji pliku (opcjonalnie)"), target.publishUrl, "https://github.com/.../Bielik-11B-v3.0-Lex.Q4_K_M.gguf")}
          <Button type="button" disabled={busy || !target.targetDir} onClick={() => void exportModel()}>{t("Eksportuj model do wydania")}</Button>{" "}
          <Button type="button" disabled={busy} onClick={() => void installLocally()}>{t("Zainstaluj lokalnie")}</Button>
          {installed ? (
            <p className="rag-location-message">
              {t("Zainstalowano: {name}. Wybierz go jako router w sekcji „Routing spraw i dobór skilli” albo jako model w ustawieniach lokalnej AI.", { name: installed })}
            </p>
          ) : null}
          {exported.length ? (
            <p className="rag-location-message">
              {t("Zapisano: {files}. Plik release-source.json dołącza model do paczki modeli podpisywanej przy wydaniu.", { files: exported.join(", ") })}
            </p>
          ) : null}
        </div>
      ) : null}
      <BielikKnowledgeSection running={running} base={baseOf(settings).repo} hasModel={status?.phase === "DONE" && Boolean(status.gguf)} problem={problem} onImported={setStatus} />
      {error ? <p className="field-error">{error}</p> : null}
    </section>
  );
}
