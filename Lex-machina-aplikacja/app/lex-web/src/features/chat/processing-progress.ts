import { getProcessingProgress, newProgressId, type ProcessingProgress } from "../../api.js";

type Stage = ProcessingProgress["stage"];

// Share of the whole bar per stage; OCR dominates on scans.
const RANGES: Record<Stage, [number, number]> = {
  READING: [0, 5],
  OCR: [5, 60],
  TRANSCRIPTION: [5, 60],
  DETECTING: [60, 72],
  AI_CHECK: [72, 85],
  PSEUDONYMIZING: [85, 96],
  SAVING: [96, 100]
};

const LABELS: Record<Stage, string> = {
  READING: "Odczyt pliku",
  OCR: "OCR",
  TRANSCRIPTION: "Transkrypcja nagrania",
  DETECTING: "Wykrywanie danych osobowych",
  AI_CHECK: "Lokalne AI sprawdza w kontekście zdania",
  PSEUDONYMIZING: "Anonimizacja",
  SAVING: "Zapis zaszyfrowanego klucza"
};

export function progressPercent(progress: Pick<ProcessingProgress, "stage" | "done" | "total">): number {
  const [from, to] = RANGES[progress.stage];
  const fraction =
    progress.total && progress.total > 0 ? Math.min(1, Math.max(0, (progress.done ?? 0) / progress.total)) : 0;
  return Math.round(from + (to - from) * fraction);
}

export function progressLabel(progress: Pick<ProcessingProgress, "stage" | "done" | "total" | "item" | "page">): string {
  const label = LABELS[progress.stage];
  if (progress.stage === "AI_CHECK") {
    const count = progress.total ? ` (${Math.min(progress.done ?? 0, progress.total)} z ${progress.total} sprawdzonych)` : "";
    return progress.item ? `${label}: ${progress.item}${count}` : `${label}${count}`;
  }
  if (!progress.total || progress.stage === "SAVING" || progress.stage === "READING") return `${label}…`;
  if (progress.stage === "TRANSCRIPTION") {
    const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
    return `${label}: ${clock(Math.min(progress.total, progress.done ?? 0))} z ${clock(progress.total)}`;
  }
  const current = Math.min(progress.total, (progress.done ?? 0) + (progress.stage === "OCR" ? 0 : 1));
  if (progress.stage === "OCR") {
    const done = Math.min(progress.total, progress.done ?? 0);
    return progress.page && done < progress.total
      ? `${label}: strona ${progress.page} (${done + 1} z ${progress.total} stron skanu)`
      : `${label}: ${done} z ${progress.total} stron`;
  }
  const where = progress.page
    ? `${label}: strona ${progress.page} (${current} z ${progress.total})`
    : `${label}: strona ${current} z ${progress.total}`;
  // What runs now on that page ("rozpoznawanie nazwisk…"): a long first model load is not a stall.
  return progress.stage === "DETECTING" && progress.item ? `${where} - ${progress.item}` : where;
}

/**
 * Polls the runtime for the stage and page of one document request; the
 * request carries the returned id as X-Lex-Progress. stop() ends polling.
 */
export function trackProgress(
  caseId: string,
  onUpdate: (progress: ProcessingProgress) => void,
  intervalMs = 500
): { progressId: string; stop: () => void } {
  const progressId = newProgressId();
  const timer = setInterval(() => {
    void getProcessingProgress(caseId, progressId)
      .then((progress) => {
        if (progress) onUpdate(progress);
      })
      .catch(() => undefined);
  }, intervalMs);
  return { progressId, stop: () => clearInterval(timer) };
}
