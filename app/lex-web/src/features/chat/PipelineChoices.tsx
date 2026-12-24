import type { SessionExecutionResponse } from "../../api";
import { t } from "../../i18n";
import { plainStepLabel, skillLabel } from "../settings/developer-mode";
import { Button } from "../../ui/primitives/controls";
import { InfoTip } from "../../ui/feedback/InfoTip";

// The runtime uses this prefix to identify a handoff between stages.
const PIPELINE_HANDOFF = "Następny etap pipeline'u:";

type PipelineNext = NonNullable<SessionExecutionResponse["pipelineNext"]>;

/** The message the app sends for a chosen option: the stage alone, without a new analysis. */
// The file of the result itself, by its kind: directDocumentRequest reads the kind from these
// words, and the server makes it through that skill's pipeline (pleading: W1–W3; contract:
// AU-HYBRID and AU-STRIP), with HYBRID-VAL before the file.
const OWN_DOCUMENT_NOUN: Record<string, string> = {
  "pisma-procesowe-v3": "pismo procesowe",
  "analizator-umow-v1": "umowę",
  "pisma-proste-v2": "pismo"
};

// Kept in Polish: messages the runtime and the model read as instructions (task-routing.ts).
export function pipelineChoiceMessage(choice: { skill: string; kind: "DOCUMENT" | "ANALYSIS" | "CONTINUE"; own?: true; reason?: string }): string {
  // A long letter in parts: the next part, or the same part again with its problems.
  const part = choice.kind === "CONTINUE" ? /^(Popraw )?część (\d{1,2}) z (\d{1,2})/iu.exec(choice.reason ?? "") : null;
  if (part) return part[1] ? `Popraw część ${part[2]} z ${part[3]}.` : `Kontynuuj: napisz część ${part[2]} z ${part[3]}.`;
  if (choice.kind === "CONTINUE") {
    return "Kontynuuj: wykonaj teraz zapowiedzianą weryfikację przepisów w źródłach (ELI) i podaj pełną odpowiedź na pismo, bez zapowiadania kolejnych kroków.";
  }
  if (choice.own) {
    return `Wygeneruj ${OWN_DOCUMENT_NOUN[choice.skill] ?? "dokument"} w pliku .docx z powyższego wyniku, bez zmian merytorycznych.`;
  }
  return choice.kind === "DOCUMENT"
    ? `${PIPELINE_HANDOFF} ${choice.skill}. Wynik powyżej jest zadowalający: przygotuj dokument na jego podstawie, bez ponownej analizy i bez nowych wątków.`
    : `${PIPELINE_HANDOFF} ${choice.skill}. Kontynuuj na podstawie powyższego wyniku, tylko w zakresie tego etapu.`;
}

type StepSummary = NonNullable<NonNullable<PipelineNext["choices"]>[number]["steps"]>;

// A reason taken from the model's report keeps its markup: "**[…] N/A: …**" and the checkpoint
// box's "│" (X P 19/26 test, 2026-12-22). Shown to a lawyer as plain words.
export function plainStepReason(reason: string | undefined): string {
  // The runtime's own note for a step the number of case files decides on, not a sentence for a lawyer
  // (Krzysztof's report, 2026-12-24: "DETERMINISTIC_NA: persisted case evidence inventory contains 0 files").
  const files = /^DETERMINISTIC_NA:.*?contains (\d+)/u.exec(reason ?? "");
  if (files) return files[1] === "0" ? t("w sprawie nie ma plików") : t("w sprawie jest za mało plików na ten krok ({count})", { count: files[1]! });
  return (reason ?? "")
    .replace(/[│┃|]+/gu, " ")
    .replace(/\*\*|__|`/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^[;,.\s]+|[;,\s]+$/gu, "");
}

/** The pipeline's steps before a file: done, skipped and why, still open (in words). */
export function stepSummaryText(steps: StepSummary, developer = true, skill?: string): string {
  const contract = skill === "analizator-umow-v1";
  if (!developer) {
    // No step codes for a lawyer: the reasons of skipped steps and how many are still open.
    const reasons = [...new Set(steps.skipped.map((entry) => plainStepReason(entry.reason)).filter(Boolean))];
    return [
      contract ? t("Kroki umowy: wykonane {done} z {total}", { done: steps.done, total: steps.total }) : t("Kroki pisma: wykonane {done} z {total}", { done: steps.done, total: steps.total }),
      reasons.length ? t("pominięte: {value}", { value: reasons.join("; ") }) : "",
      steps.open.length ? t("do wykonania: {count}", { count: steps.open.length }) : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const skipped = steps.skipped.map((entry) => `${entry.checkpoint} (${entry.reason ?? "bez podanego powodu"})`);
  return [
    contract ? t("Kroki umowy: wykonane {done} z {total}", { done: steps.done, total: steps.total }) : t("Kroki pisma: wykonane {done} z {total}", { done: steps.done, total: steps.total }),
    skipped.length ? t("pominięte: {value}", { value: skipped.join("; ") }) : "",
    steps.open.length ? `otwarte: ${steps.open.join(", ")}` : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A file over open or unexplained steps is only a draft (ZAKAZ-14: DRAFT — NIEWERYFIKOWANY). */
export function documentChoiceLabel(steps: StepSummary | undefined, developer = true): string {
  if (!(steps && (steps.open.length || steps.skipped.some((entry) => !entry.reason)))) return t("Generuj dokument");
  return developer ? "Generuj projekt (DRAFT)" : t("Generuj projekt (wersja robocza)");
}

/**
 * After a result: generate the document when it is satisfactory, or one further stage of
 * analysis. Nothing starts on its own, so the conversation does not drift into side issues.
 */
export function PipelineChoices({
  developer = true,
  next,
  auto,
  disabled,
  onChoose,
  onDocument,
  onLongDocument
}: {
  // Off: skills by what they do, no validation names.
  developer?: boolean;
  next: PipelineNext;
  auto: boolean;
  disabled: boolean;
  onChoose: (text: string) => void;
  // The answer is itself a ready letter: the file is made from it, no new session.
  onDocument?: () => void;
  // A long letter written in parts: one file of all its checked parts.
  onLongDocument?: (longDocumentId: string) => void;
}) {
  const choices: NonNullable<PipelineNext["choices"]> = next.choices?.length
    ? next.choices
    : [{ skill: next.skill, kind: /^pisma-/.test(next.skill) ? "DOCUMENT" : "ANALYSIS", reason: next.reason }];
  const longFile = choices.find((choice) => choice.kind === "DOCUMENT" && choice.longDocumentId && !choice.partial);
  // Parts still to write: a working file of the parts written so far, beside "Kontynuuj".
  const partialFile = choices.find((choice) => choice.kind === "DOCUMENT" && choice.longDocumentId && choice.partial);
  const partialButton = partialFile?.longDocumentId && onLongDocument ? (
    <Button variant="secondary" type="button" disabled={disabled} title={partialFile.reason} onClick={() => onLongDocument(partialFile.longDocumentId!)}>
      {t("Plik roboczy z gotowych części")}
    </Button>
  ) : null;
  if (longFile?.longDocumentId && onLongDocument) {
    const id = longFile.longDocumentId;
    return (
      <div className="chat-pipeline-next" role="note">
        <Button variant="primary" type="button" disabled={disabled} onClick={() => onLongDocument(id)}>
          {t("Generuj dokument")}
        </Button>
        <InfoTip label={t("Co znajdzie się w gotowym dokumencie?")}>
          {developer
            ? t("Pismo powstało w częściach, każda sprawdzona z planem (numeracja, sekcje, załączniki). Plik .docx powstaje z całości ({reason}) po walidacji HYBRID-VAL.", { reason: longFile.reason })
            : t("Pismo powstało w częściach, każda sprawdzona z planem (numeracja, sekcje, załączniki). Plik .docx powstaje z całości po końcowej kontroli.")}
        </InfoTip>
      </div>
    );
  }
  const ownDocument = choices.find((choice) => choice.own);
  const resume = choices.find((choice) => choice.kind === "CONTINUE");
  const resumesPart = Boolean(resume && /część \d{1,2} z \d{1,2}/iu.test(resume.reason));
  if (!auto && resume) {
    return (
      <div className="chat-pipeline-next" role="note">
        <Button variant="primary" type="button" disabled={disabled} onClick={() => onChoose(pipelineChoiceMessage(resume))}>
          {t("Kontynuuj")}
        </Button>
        {partialButton}
        <InfoTip label={t("Co zrobi przycisk Kontynuuj?")}>
          {resumesPart
            ? t("Długie pismo powstaje w częściach ({reason}). „Kontynuuj” prosi o tę część; aplikacja sprawdza ją z planem i poprzednimi częściami.", { reason: resume.reason })
            : t("Odpowiedź zapowiada krok (np. weryfikację przepisów), którego jeszcze nie wykonała. „Kontynuuj” go uruchamia.")}
        </InfoTip>
      </div>
    );
  }
  if (!auto) {
    // A mechanical thread stays with its skill; the file of its own result is still at hand.
    const others = choices.filter((choice) => !choice.own);
    return (
      <div className="chat-pipeline-next" role="note">
        {ownDocument ? (
          <Button variant="primary" type="button" disabled={disabled} onClick={() => onChoose(pipelineChoiceMessage(ownDocument))}>
            {documentChoiceLabel(ownDocument.steps, developer)}
          </Button>
        ) : null}
        {ownDocument?.steps ? <small className="field-help">{plainStepLabel(stepSummaryText(ownDocument.steps, developer, ownDocument.skill), developer)}</small> : null}
        {others.length ? (
          <span>
            {t("Dalej możliwe:")} {others.map((choice) => skillLabel(choice.skill, developer)).join(", ")}.
            <InfoTip label={t("Jak zmienić tryb pracy?")}>
              {developer
                ? t("Ten wątek jest przypięty do swojego skilla. Inny skill wybierzesz w nowym wątku tej sprawy; pamięć sprawy przejdzie razem z nim.")
                : t("Ten wątek jest przypięty do swojego rodzaju pracy. Inną pracę wybierzesz w nowym wątku tej sprawy; pamięć sprawy przejdzie razem z nim.")}
            </InfoTip>
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="chat-pipeline-next" role="group" aria-label={t("Co dalej")}>
      <span>
        {t("Co dalej? Wybierz jedną opcję; nic nie uruchomi się bez Twojej decyzji.")}
        {choices.some((choice) => choice.kind === "DOCUMENT") ? (
          <InfoTip label={t("Jak powstanie plik z odpowiedzi?")}>
            {!developer
              ? t("„Generuj dokument” tworzy plik .docx z tego wyniku po końcowej kontroli pisma.")
              : ownDocument
              ? t("„Generuj dokument” tworzy plik z tego wyniku po walidacji HYBRID-VAL.")
              : onDocument
                ? t("„Generuj dokument” tworzy plik .docx z pisma powyżej (format kancelaryjny, pola do uzupełnienia) po walidacji HYBRID-VAL.")
                : t("„Generuj dokument” tworzy plik po walidacji HYBRID-VAL ({skill}).", { skill: choices.find((choice) => choice.kind === "DOCUMENT")!.skill })}
          </InfoTip>
        ) : null}
      </span>
      <div className="chat-pipeline-choices">
        {choices.filter((choice) => !choice.partial).map((choice) => (
          <Button variant={choice.kind === "DOCUMENT" || choice.kind === "CONTINUE" ? "primary" : "secondary"}
            key={`${choice.kind}-${choice.skill}`}
            type="button"
            disabled={disabled}
            title={developer ? `${choice.skill} (${choice.reason})` : choice.reason}
            onClick={() =>
              choice.kind === "DOCUMENT" && !choice.own && onDocument ? onDocument() : onChoose(pipelineChoiceMessage(choice))
            }
          >
            {choice.kind === "CONTINUE"
              ? t("Kontynuuj")
              : choice.kind === "DOCUMENT"
                ? documentChoiceLabel(choice.steps, developer)
                : `Dalsza analiza: ${skillLabel(choice.skill, developer)}`}
          </Button>
        ))}
        {partialButton}
      </div>
      {ownDocument?.steps ? <small className="field-help">{plainStepLabel(stepSummaryText(ownDocument.steps, developer, ownDocument.skill), developer)}</small> : null}
    </div>
  );
}
