import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { useState } from "react";
import {
  createDeanonymizationIntent,
  downloadSensitiveArtifact,
  finalizeDeanonymization,
  previewDeanonymization,
  reauthorizeDeanonymization,
  saveNameForm,
  type CaseArtifact,
  type DeanonymizationPreview
} from "../../api.js";
import { DeanonymizationReview, applyAliasCorrection } from "../privacy/DeanonymizationReview.js";
import { downloadBlob } from "../../app/services/download-file.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

function finalName(filename: string): string {
  const dot = filename.lastIndexOf(".");
  const stem = (dot > 0 ? filename.slice(0, dot) : filename).replace(/[-_ ]?tokenized$/i, "");
  return `${stem} (deanonimizowany)${dot > 0 ? filename.slice(dot) : ""}`;
}

/**
 * Deanonymizes a model-made document with placeholders, the same way as in
 * chat: the values come from the case key of the signed-in session, no second
 * password. The preview is optional.
 */
export function ArtifactDeanonymize(props: {
  caseId: string;
  artifact: CaseArtifact;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<{
    grantId: string;
    preview: DeanonymizationPreview;
    overrides: Record<string, string>;
  } | null>(null);
  const [ticket, setTicket] = useState<{ ticketId: string; filename: string } | null>(null);

  async function authorize(): Promise<string> {
    const intent = await createDeanonymizationIntent(props.caseId, props.artifact.artifactId);
    const authorized = await reauthorizeDeanonymization(intent.intent.intentId);
    return authorized.grant.grantId;
  }

  async function finalize(grantId: string, overrides: Record<string, string>): Promise<void> {
    const final = await finalizeDeanonymization(grantId, finalName(props.artifact.filename), overrides);
    const unresolved = (final.restorations ?? []).filter((item) => item.status === "unresolved").length;
    const toCheck = (final.restorations ?? []).filter(
      (item) => item.status !== "ok" && item.status !== "unresolved"
    ).length;
    if (final.downloadTicket) setTicket({ ticketId: final.downloadTicket.ticketId, filename: final.artifact.filename });
    props.onDone(
      t("Utworzono „{filename}” ({replacements} podstawień) i zapisano w aktach sprawy.", { filename: final.artifact.filename, replacements: final.replacements }) +
        (toCheck ? t(" Formy do sprawdzenia: {toCheck} - użyj podglądu.", { toCheck: toCheck }) : "") +
        (unresolved ? ` Symbole spoza klucza: ${unresolved}.` : "")
    );
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : String(failure);
      setError(
        /REAUTH_GRANT_(EXPIRED|ALREADY_USED)/.test(code)
          ? t("Uprawnienie wygasło ({code}) - spróbuj ponownie.", { code: code })
          : t("Nie udało się deanonimizować: {code}", { code: code })
      );
      if (/REAUTH_GRANT_(EXPIRED|ALREADY_USED)/.test(code)) setReview(null);
    } finally {
      setBusy(false);
    }
  }

  if (ticket) {
    return (
      <div className="artifact-deanonymize">
        <p>{t("Plik z przywróconymi danymi jest w aktach sprawy.")}</p>
        <Button
          type="button"
          onClick={() =>
            void run(async () => {
              const savedPath = await downloadBlob(
                await downloadSensitiveArtifact(ticket.ticketId),
                ticket.filename,
                { oneTime: true }
              );
              setTicket(null);
              if (savedPath) props.onDone(`Zapisano: ${savedPath}`);
              props.onCancel();
            })
          }
        >
          {t("Pobierz teraz (jednorazowo)")}
        </Button>
        <Button type="button" onClick={props.onCancel}>{t("Zamknij")}</Button>
        {error ? <p className="chat-inline-error">{error}</p> : null}
      </div>
    );
  }

  if (review) {
    return (
      <div className="artifact-deanonymize">
        <DeanonymizationReview
          preview={review.preview}
          busy={busy}
          onCorrect={async (restoration, text, remember) => {
            if (remember && restoration.canonical && restoration.gender && restoration.case) {
              await saveNameForm({
                canonical: restoration.canonical,
                gender: restoration.gender,
                case: restoration.case,
                text: text.trim()
              });
            }
            setReview((current) =>
              current
                ? {
                    ...current,
                    preview: applyAliasCorrection(current.preview, restoration.alias, text),
                    overrides: { ...current.overrides, [restoration.alias]: text.trim() }
                  }
                : current
            );
          }}
          onConfirm={() => void run(() => finalize(review.grantId, review.overrides))}
          onCancel={() => setReview(null)}
        />
        {error ? <p className="chat-inline-error">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="artifact-deanonymize">
      <p>
        {t("Przywróć dane osobowe w dokumencie.")}
        <InfoTip>{t("Dane wrócą z klucza tej sprawy w przypadkach podanych przez model. Plik z symbolami zostaje bez zmian.")}</InfoTip>
      </p>
      <div className="chat-form-row compact">
        <Button variant="primary"
          type="button"
          disabled={busy}
          onClick={() => void run(async () => finalize(await authorize(), {}))}
        >
          {busy ? "Deanonimizuję…" : t("Deanonimizuj")}
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const grantId = await authorize();
              setReview({ grantId, preview: await previewDeanonymization(grantId), overrides: {} });
            })
          }
        >
          {t("Podgląd przed deanonimizacją")}
        </Button>
        <Button type="button" disabled={busy} onClick={props.onCancel}>{t("Anuluj")}</Button>
      </div>
      {error ? <p className="chat-inline-error">{error}</p> : null}
    </div>
  );
}
