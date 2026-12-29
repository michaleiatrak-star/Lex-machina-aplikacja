import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { t } from "../../i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  editDocumentPage,
  getDocumentPageScan,
  keepAllDirectives,
  visionReadDocumentPage,
  type DocumentReviewResponse,
  type PagePrivacyDirective,
  type PiiKind
} from "../../api.js";
import { PageScanView } from "../documents/PageScanView.js";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { Button, SelectField, TextArea, TextInput } from "../../ui/primitives/controls";
import { TranscriptEditor } from "../documents/TranscriptEditor.js";
import { isTranscript } from "../documents/transcript.js";
import { KIND_LABEL } from "./PrivacyKeyTable.js";
import { addMark, visibleSuggestions } from "./privacy-marks.js";
import { keepOpenReview, replaceOcrLine } from "../documents/ocr-line-fix.js";
import { cloudPageImage, lowConfidencePages, type CloudPageImage } from "../../ocr-page-actions.js";
import { ScanSnippet } from "../documents/ScanSnippet.js";

/**
 * The preview every processed document passes before it is finalized: what to decide first
 * (doubtful OCR lines, matches the local AI read as no person, words the OCR correction
 * changed), then the text with the masks. A click on a mask leaves it in clear text, a
 * selection is masked. Automatic detection is the proposal; the user confirms it here.
 */
export type PrivacyPreviewRequest = {
  caseId: string;
  review: DocumentReviewResponse;
  fileName: string;
  // OCR only: nothing is masked, the preview checks the text.
  keepClear: boolean;
  // Runs the processing again without the local model's OCR corrections.
  onUndoOcrFixes?: () => void;
  // A recording transcribed again with this many speakers (0 = estimated).
  onRetranscribe?: (speakers: number) => void;
};

type Suggestion = DocumentReviewResponse["suggestions"][number];

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && a.end > b.start;

// A firm found in the VAT white list or KRS says so: the register match is visible.
function suggestionLabel(mark: { kind: string; firm?: "REGISTRY" | "TEXT" }): string {
  if (mark.firm === "REGISTRY") return t("Firma (biała lista VAT / KRS)");
  if (mark.firm === "TEXT") return t("Firma");
  return KIND_LABEL[mark.kind] ?? mark.kind;
}

// Why a local recognizer is down, in words (the raw reason stays in the tooltip).
export function recognizerReason(reason: string): string {
  if (/No module named '?morfeusz2/iu.test(reason)) return t("brak biblioteki Morfeusz w Pythonie - uruchom naprawę instalacji");
  if (/No module named '?stanza/iu.test(reason)) return t("brak biblioteki Stanza w Pythonie - uruchom naprawę instalacji");
  if (/No module named/iu.test(reason)) return t("brak składnika Pythona - uruchom naprawę instalacji");
  if (/ENOENT|not recognized|nie jest rozpoznawan|cannot find|spawn/iu.test(reason)) return t("nie znaleziono Pythona - uruchom naprawę instalacji");
  if (/TIMEOUT_PARTIAL/u.test(reason)) return t("część tekstu nie została sprawdzona na czas (komputer obciążony) - nazwiska z pozostałej części są zakryte; sprawdź resztę ręcznie albo spróbuj ponownie");
  if (/TIMEOUT|did not start in time|timed out/iu.test(reason)) return t("nie odpowiedział na czas (komputer obciążony) - spróbuj ponownie");
  if (/SELF_TEST_NO_PERSON/u.test(reason)) return t("uruchomił się, ale nie rozpoznaje nazwisk (brak słownika) - uruchom naprawę instalacji");
  if (/MemoryError|out of memory/iu.test(reason)) return t("za mało pamięci");
  if (/DLL load failed|nie można odnaleźć określonego modułu|specified module could not be found|MSVCP|VCRUNTIME/iu.test(reason))
    return t("nie ładuje się biblioteka systemowa (Visual C++) - uruchom naprawę instalacji");
  if (/FileNotFoundError|No such file|\.tsv|\.dict?\b|surnames_pesel|given_names_pesel|teryt/iu.test(reason))
    return t("brak pliku słownika (PESEL/TERYT) - uruchom naprawę instalacji");
  if (/PermissionError|Access is denied|Odmowa dostępu|EACCES|EPERM/iu.test(reason))
    return t("brak uprawnień do plików programu (np. blokada antywirusa) - uruchom naprawę instalacji");
  if (/SyntaxError|ImportError|AttributeError|NameError/iu.test(reason))
    return t("niezgodna wersja skryptu - uruchom naprawę instalacji");
  if (/UnicodeDecodeError|UnicodeEncodeError/iu.test(reason)) return t("błąd kodowania znaków - zgłoś szczegóły techniczne");
  return t("błąd uruchomienia - zgłoś szczegóły techniczne");
}

export function PrivacyPreview(props: PrivacyPreviewRequest & {
  busy?: boolean;
  // Decisions made earlier (back to a file in the batch preview).
  initialDirectives?: PagePrivacyDirective[];
  confirmLabel?: string;
  // Why the last confirmation failed (shown here, next to the button that was clicked).
  confirmError?: string;
  // The review is passed back: the user may have corrected page texts.
  onConfirm: (directives: PagePrivacyDirective[], review: DocumentReviewResponse) => void;
  onCancel: () => void;
  // The whole file in clear text, without anonymization (the user's explicit choice).
  onKeepClear?: (review: DocumentReviewResponse) => void;
  // A low-certainty page's scan for the next message to a cloud model (after explicit consent).
  onSendPageImage?: (image: CloudPageImage) => void;
}) {
  const [review, setReview] = useState(props.review);
  const [directives, setDirectives] = useState<PagePrivacyDirective[]>(props.initialDirectives ?? []);
  const [markAction, setMarkAction] = useState<"PSEUDONYMIZE" | "LABEL">("PSEUDONYMIZE");
  const [markLabel, setMarkLabel] = useState("");
  const [editing, setEditing] = useState<{ page: number; text: string } | null>(null);
  // Corrections typed straight in the "Niepewne" list, by page and line.
  const [lineFixes, setLineFixes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // The doubtful line whose scan fragment is shown in a bubble (a click on it or its field).
  const [snippetKey, setSnippetKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ page: number; start: number; end: number } | null>(null);
  const [kind, setKind] = useState<PiiKind>("PERSON");
  const [error, setError] = useState("");
  // Task 06: low-certainty pages; the page whose cloud consent is open; the page being re-read.
  const lowPages = lowConfidencePages(review.pages);
  const [cloudConsent, setCloudConsent] = useState<number | null>(null);
  const [visionBusy, setVisionBusy] = useState<number | null>(null);
  const [lowNotice, setLowNotice] = useState("");
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  // The preview opens where the user is: a read file waited below the chat for a decision while
  // the user did not know what to wait for (user report 2026-11-06).
  const previewRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    previewRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [props.fileName]);
  // Scanned pages: the original is shown next to the text, the page in view follows the text.
  // Judged on the file as read: a page saved empty again is still unread, and typing keeps the picture on screen.
  const photos = new Set(props.review.pages.filter((page) => page.unread).map((page) => page.page));
  const unread = review.pages.filter((page) => photos.has(page.page) && !page.text.trim());
  const scanned = review.pages.some((page) => page.source === "OCR" || photos.has(page.page));
  const [scanPage, setScanPage] = useState(() => (review.pages.find((page) => page.source === "OCR" || photos.has(page.page)) ?? review.pages[0])?.page ?? 1);
  const [scanFocus, setScanFocus] = useState<{ line: number } | { offset: number } | null>(null);
  const [scanRevision, setScanRevision] = useState(0);

  // The doubtful line selected in the page text when its correction opens.
  const [editLine, setEditLine] = useState<string | null>(null);
  const editRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const area = editRef.current;
    if (!area || !editLine) return;
    const at = area.value.indexOf(editLine);
    setEditLine(null);
    if (at < 0) return;
    area.focus();
    area.setSelectionRange(at, at + editLine.length);
    // Brings the selection into view: the share of the text before it, of the full height.
    area.scrollTop = Math.max(0, (at / Math.max(1, area.value.length)) * area.scrollHeight - area.clientHeight / 3);
  }, [editLine]);

  // While the text pane scrolls to a page on request, its scrolling does not move the scan.
  const jumpUntil = useRef(0);

  function showOnScan(page: number, focus: { line: number } | { offset: number } | null, scrollText = false): void {
    setScanPage(page);
    setScanFocus(focus);
    if (scrollText) {
      jumpUntil.current = Date.now() + 1200;
      pageRefs.current.get(page)?.closest("article")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  // The page whose top is closest above the top of the text pane is the one being read.
  function followScroll(container: HTMLElement): void {
    if (editing || Date.now() < jumpUntil.current) return;
    const top = container.getBoundingClientRect().top + 40;
    let current = review.pages[0]?.page;
    for (const page of review.pages) {
      const element = pageRefs.current.get(page.page);
      if (element && element.getBoundingClientRect().top <= top) current = page.page;
    }
    if (current !== undefined && current !== scanPage) showOnScan(current, null);
  }

  const kept = (page: number, range: { start: number; end: number }) =>
    directives.some((item) => item.page === page && item.action === "KEEP" && overlaps(item, range));
  const aiHints = review.suggestions.filter((item) => (item.aiNotPerson || item.uncertain) && !props.keepClear);
  const health = props.keepClear ? [] : review.healthData ?? [];
  const healthMasked = (item: { page: number; start: number; end: number }) =>
    directives.some((directive) => directive.page === item.page && directive.action === "LABEL" && overlaps(directive, item));
  function maskHealth(items: Array<{ page: number; start: number; end: number }>): void {
    setDirectives((current) =>
      items.filter((item) => !healthMasked(item)).reduce((next, item) => addMark(next, { ...item, action: "LABEL", label: "dane o zdrowiu" }), current)
    );
  }
  function unmaskHealth(item: { page: number; start: number; end: number }): void {
    setDirectives((current) => current.filter((directive) => !(directive.page === item.page && directive.action === "LABEL" && overlaps(directive, item))));
  }
  const doubtful = review.pages.flatMap((page) => (page.review ?? []).map((line) => ({ page: page.page, line: line.line, text: line.text, stamp: line.reason === "STAMP", layer: line.reason === "LAYER_MISMATCH" })));
  const fixes = review.pages.flatMap((page) => (page.corrections ?? []).map((fix) => ({ page: page.page, ...fix })));
  const masked = props.keepClear
    ? 0
    : review.suggestions.filter((item) => !kept(item.page, item)).length +
      directives.filter((item) => item.action !== "KEEP").length;
  const clear = directives.filter((item) => item.action === "KEEP").length;

  function toggleKeep(suggestion: Suggestion): void {
    setDirectives((current) =>
      kept(suggestion.page, suggestion)
        ? current.filter((item) => !(item.page === suggestion.page && item.action === "KEEP" && overlaps(item, suggestion)))
        : [...current, { page: suggestion.page, start: suggestion.start, end: suggestion.end, action: "KEEP" }]
    );
  }

  function captureSelection(page: number): void {
    const container = pageRefs.current.get(page);
    const selected = window.getSelection();
    if (!container || !selected || selected.rangeCount === 0) return;
    const range = selected.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return;
    const before = document.createRange();
    before.selectNodeContents(container);
    before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length;
    const end = start + range.toString().length;
    // A click or a selection shows its line on the scan.
    if (scanned) showOnScan(page, { offset: start });
    if (end > start) setSelection({ page, start, end });
  }

  // The selection as a decision, joined with the decisions it touches; null when it cannot be one.
  function withSelection(current: PagePrivacyDirective[]): PagePrivacyDirective[] | null {
    if (!selection) return current;
    const label = markLabel.trim();
    if (markAction === "LABEL" && !label) {
      setError(t("Wpisz etykietę, którą zastąpić zaznaczony fragment."));
      return null;
    }
    setError("");
    return addMark(
      current,
      markAction === "LABEL"
        ? { ...selection, action: "LABEL", label }
        : { ...selection, action: "PSEUDONYMIZE", kind, ...(label ? { label } : {}) }
    );
  }

  function maskSelection(): void {
    const next = withSelection(directives);
    if (!next) return;
    setDirectives(next);
    setSelection(null);
    setMarkLabel("");
    window.getSelection()?.removeAllRanges();
  }

  // A fragment selected but not yet masked is masked too: confirming never drops it.
  // A page being edited is saved first: confirming never drops the correction.
  async function confirm(): Promise<void> {
    let current = { review, directives };
    if (editing) {
      const saved = await savePage();
      if (!saved) return;
      current = saved;
    }
    if (props.keepClear) {
      props.onConfirm(keepAllDirectives(current.review), current.review);
      return;
    }
    const next = withSelection(current.directives);
    if (!next) return;
    if (selection) {
      setDirectives(next);
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    }
    props.onConfirm(next, current.review);
  }


  /** One doubtful line corrected in the list: the page text changes there and is saved. */
  async function saveLineFix(line: { page: number; line: number; text: string }, key: string): Promise<void> {
    const corrected = (lineFixes[key] ?? line.text).trim();
    const pageText = review.pages.find((page) => page.page === line.page)?.text ?? "";
    const next = replaceOcrLine(pageText, line, corrected);
    if (next === null) {
      // Not found in the page text (or unchanged): the page editor at that line.
      if (corrected !== line.text) {
        if (scanned) showOnScan(line.page, { line: line.line });
        setEditing({ page: line.page, text: pageText });
        setEditLine(line.text);
      }
      return;
    }
    const saved = await savePage({ page: line.page, text: next });
    if (saved) setLineFixes((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)));
  }

  // The review and decisions after the save; null when the page was not saved.
  async function rereadWithVision(page: number): Promise<void> {
    setVisionBusy(page);
    setError("");
    setLowNotice("");
    try {
      const result = await visionReadDocumentPage(props.caseId, review.documentId, page);
      // A proposal in the page's text field: saved only by "Zapisz tekst strony".
      setEditing({ page, text: result.text });
      showOnScan(page, null);
    } catch (failure) {
      setError(t("Model wizyjny nie odczytał strony: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    } finally {
      setVisionBusy(null);
    }
  }

  async function sendPageImage(page: number): Promise<void> {
    setCloudConsent(null);
    setError("");
    try {
      const image = cloudPageImage(true, await getDocumentPageScan(props.caseId, review.documentId, page), props.fileName);
      if (!image) {
        setError(t("Brak obrazu tej strony."));
        return;
      }
      props.onSendPageImage?.(image);
      setLowNotice(t("Obraz strony {page} dołączono do następnej wiadomości.", { page }));
    } catch (failure) {
      setError(t("Nie udało się pobrać obrazu strony: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    }
  }

  async function savePage(
    target: { page: number; text: string } | null = editing
  ): Promise<{ review: DocumentReviewResponse; directives: PagePrivacyDirective[] } | null> {
    if (!target) return { review, directives };
    setSaving(true);
    setError("");
    try {
      const result = await editDocumentPage(props.caseId, review.documentId, target.page, target.text);
      const nextReview = {
        ...review,
        pages: review.pages.map((page) => (page.page === target.page ? keepOpenReview(page, result.page) : page)),
        suggestions: [...review.suggestions.filter((item) => item.page !== target.page), ...result.suggestions]
      };
      // Offsets of the old text no longer apply.
      const nextDirectives = directives.filter((item) => item.page !== target.page);
      setReview(nextReview);
      setDirectives(nextDirectives);
      setEditing(null);
      setSelection(null);
      setScanFocus(null);
      setScanRevision((value) => value + 1);
      return { review: nextReview, directives: nextDirectives };
    } catch (failure) {
      setError(t("Nie udało się zapisać tekstu strony: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
      return null;
    } finally {
      setSaving(false);
    }
  }

  // A recording's transcript: the pages its editor changed, saved one after another.
  const transcript = useMemo(() => isTranscript(review.pages, props.fileName), [review.pages, props.fileName]);
  async function saveTranscriptPages(changed: Array<{ page: number; text: string }>): Promise<boolean> {
    setSaving(true);
    setError("");
    try {
      let next = review;
      for (const target of changed) {
        const result = await editDocumentPage(props.caseId, next.documentId, target.page, target.text);
        next = {
          ...next,
          pages: next.pages.map((page) => (page.page === target.page ? result.page : page)),
          suggestions: [...next.suggestions.filter((item) => item.page !== target.page), ...result.suggestions]
        };
      }
      const pagesChanged = new Set(changed.map((item) => item.page));
      setReview(next);
      setDirectives((current) => current.filter((item) => !pagesChanged.has(item.page)));
      setSelection(null);
      return true;
    } catch (failure) {
      setError(t("Nie udało się zapisać transkrypcji: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const pages = useMemo(
    () =>
      review.pages.map((page) => {
        // OCR only: the text as it will be sent, nothing masked.
        if (props.keepClear) return { page: page.page, parts: [page.text] as ReactNode[] };
        const userMarks = directives.filter((item) => item.page === page.page && item.action !== "KEEP");
        const marks = [
          ...visibleSuggestions(review.suggestions.filter((item) => item.page === page.page), userMarks).map((item) => ({ ...item, user: false })),
          ...directives
            .filter((item) => item.page === page.page && item.action !== "KEEP")
            .map((item) => ({
              page: item.page,
              start: item.start,
              end: item.end,
              kind: item.action === "LABEL" ? `Etykieta: ${item.label ?? ""}` : item.kind ?? "CUSTOM",
              user: true
            }))
        ].sort((a, b) => a.start - b.start || b.end - a.end);
        const parts: ReactNode[] = [];
        let at = 0;
        for (const mark of marks) {
          if (mark.start < at) continue;
          if (mark.start > at) parts.push(page.text.slice(at, mark.start));
          const text = page.text.slice(mark.start, mark.end);
          const open = !mark.user && kept(page.page, mark);
          parts.push(
            <mark
              key={`${mark.start}-${mark.end}`}
              className={`privacy-preview-mark${open ? " is-clear" : ""}${mark.user ? " is-user" : ""}${("aiNotPerson" in mark && mark.aiNotPerson) || ("uncertain" in mark && mark.uncertain) ? " is-ai-hint" : ""}`}
              title={
                mark.user
                  ? t("{kind} - Twoje zaznaczenie; kliknij, aby cofnąć", { kind: KIND_LABEL[mark.kind] ?? mark.kind })
                  : open
                    ? t("Zostanie jawne - kliknij, aby zakryć")
                    : t("{mark} - zostanie zakryte; kliknij, aby zostawić jawne", { mark: suggestionLabel(mark) })
              }
              onClick={() =>
                mark.user
                  ? setDirectives((current) =>
                      current.filter((item) => !(item.page === mark.page && item.start === mark.start && item.end === mark.end && item.action !== "KEEP"))
                    )
                  : toggleKeep(mark as Suggestion)
              }
            >
              {text}
            </mark>
          );
          at = mark.end;
        }
        if (at < page.text.length) parts.push(page.text.slice(at));
        return { page: page.page, parts };
      }),
    // kept() reads directives
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [review, directives, props.keepClear]
  );

  return (
    <section ref={previewRef} data-help-target="privacy-preview" className={scanned ? "privacy-preview is-split" : "privacy-preview"} aria-label={t("Podgląd przed zatwierdzeniem: {fileName}", { fileName: props.fileName })}>
      <header className="privacy-preview-head">
        <div>
          <strong>{t("Podgląd przed zatwierdzeniem:")} {props.fileName}</strong>
          <small>
            {props.keepClear
              ? t("Tekst bez anonimizacji. Zatwierdź tylko wtedy, gdy możesz użyć w rozmowie niezakrytych danych.")
              : t("Zakryte zostanie: {masked} · zostawione jawne z Twojej decyzji: {clear}.", { masked: masked, clear: clear })}
          </small>
          {props.keepClear ? null : (
            <InfoTip label={t("Jak sprawdzić poufność dokumentu")}>{t("Zaznacz pominięty fragment i wybierz „Zakryj zaznaczenie”. Kliknij gotowe zaznaczenie tylko wtedy, gdy ten fragment ma pozostać jawny. Sprawdź widoczne dane przed zatwierdzeniem.")}</InfoTip>
          )}
        </div>
        <div className="privacy-preview-actions">
          <Button variant="ghost" title={t("Sprawdź skan i ukryj dane")} aria-label={t("Sprawdź skan i ukryj dane")}
            onClick={() => document.dispatchEvent(new Event("lex-guide-privacy"))}>?</Button>
          {review.pages.length > 1 ? (
            <SelectField
              id="privacy-preview-page-jump"
              aria-label={t("Przejdź do strony")}
              value=""
              onChange={(event) => {
                showOnScan(Number(event.target.value), null, true);
              }}
            >
              <option value="">{t("Przejdź do strony…")}</option>
              {review.pages.map((page) => (
                <option key={page.page} value={page.page}>s. {page.page}</option>
              ))}
            </SelectField>
          ) : null}
          <Button type="button" onClick={props.onCancel} disabled={props.busy}>
            {t("Anuluj")}
          </Button>
          {props.onKeepClear && !props.keepClear ? (
            <Button
              type="button"
              disabled={props.busy || saving || editing !== null}
              title={t("Cały plik bez anonimizacji: do modelu trafi tekst jawny z danymi osobowymi")}
              onClick={() => props.onKeepClear!(review)}
            >
              {t("Bez anonimizacji")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="primary"
            disabled={props.busy || saving}
            title={editing ? t("Zapisze poprawiony tekst strony {page} i zatwierdzi plik", { page: editing.page }) : undefined}
            data-help-target="privacy-save"
            data-help-text={t("Zapisz dokument z wybranymi oznaczeniami danych.")}
            onClick={() => void confirm()}
          >
            {props.busy ? t("Zatwierdzam…") : props.confirmLabel ?? t("Zatwierdź")}
          </Button>
        </div>
        {error || props.confirmError ? <p className="field-error" role="alert">{error || props.confirmError}</p> : null}
        {lowNotice ? <p className="ocr-low-page-notice" role="status">{lowNotice}</p> : null}
        {unread.length > 0 ? (
          <p className="ocr-low-page-notice" role="status">
            {t("Na tym zdjęciu nie znaleziono tekstu. Jeśli pokazuje rzecz (np. szkodę), zatwierdź je: model, który ogląda obrazy, dostanie samo zdjęcie. Jeśli to dokument, wgraj ostrzejsze zdjęcie albo wpisz tekst ręcznie.")}
          </p>
        ) : null}
        {lowPages.length > 0 ? (
          <p className="ocr-low-page-summary">
            {t("Strony odczytane niepewnie: {pages}. Sprawdź je ze skanem przed zatwierdzeniem.", { pages: lowPages.map((low) => low.page).join(", ") })}
          </p>
        ) : null}
      </header>
      {transcript ? <TranscriptEditor
          pages={review.pages}
          fileName={props.fileName}
          busy={saving || props.busy}
          onSave={saveTranscriptPages}
          {...(props.onRetranscribe ? { onRetranscribe: props.onRetranscribe } : {})}
        /> : null}

      {!props.keepClear && review.recognizerWarnings?.length ? (
        <>
          <p className="field-error" role="alert">
            {t("Nie udało się sprawdzić wszystkich danych osobowych. Przejrzyj dokument i zakryj pominięte dane przed zatwierdzeniem.")}
          </p>
          <Disclosure className="privacy-recognizer-details">
            <DisclosureSummary>{t("Przyczyna i wskazówki naprawy")}</DisclosureSummary>
            {review.recognizerWarnings.map((item) => (
              <p key={item.name}>{t("Nie działa")} {item.name}: {recognizerReason(item.reason)}.</p>
            ))}
            <Disclosure>
              <DisclosureSummary>{t("Szczegóły techniczne")}</DisclosureSummary>
              {review.recognizerWarnings.map((item) => (
                <pre key={item.name}>{`${item.name}: ${item.reason}`}</pre>
              ))}
            </Disclosure>
          </Disclosure>
        </>
      ) : null}
      {aiHints.length || doubtful.length || fixes.length || health.length ? (
        <div className="privacy-preview-todo">
          <strong>{t("Do decyzji")}</strong>
          {health.length ? (
            <Disclosure className="privacy-preview-group" open>
              <DisclosureSummary>{t("Dane o zdrowiu (")}{health.length})</DisclosureSummary>
              <small>
                {t("Szczególna kategoria danych (art. 9 RODO). Nie są zakrywane automatycznie, bo w sprawie o szkodę lub zadośćuczynienie są jej istotą. Zakryj je, gdy analiza ich nie potrzebuje.")}
              </small>
              <ul>
                {health.map((item) => (
                  <li key={`health-${item.page}-${item.start}`}>
                    <span>
                      s. {item.page} · „{review.pages.find((page) => page.page === item.page)?.text.slice(item.start, item.end)}”
                    </span>
                    <Button type="button" onClick={() => (healthMasked(item) ? unmaskHealth(item) : maskHealth([item]))}>
                      {healthMasked(item) ? t("Odkryj") : t("Zakryj")}
                    </Button>
                  </li>
                ))}
              </ul>
              {health.length > 1 && health.some((item) => !healthMasked(item)) ? (
                <Button type="button" onClick={() => maskHealth(health)}>
                  {t("Zakryj wszystkie")}
                </Button>
              ) : null}
            </Disclosure>
          ) : null}
          {aiHints.length ? (
            <Disclosure className="privacy-preview-group">
              <DisclosureSummary>{t("Do przejrzenia (")}{aiHints.length})</DisclosureSummary>
              <small>
                {aiHints.some((item) => item.aiNotPerson) ? t("Lokalne AI uznało część wykryć za nie-osoby. ") : ""}
                {aiHints.some((item) => item.uncertain) ? t("Nazwisko znanej osoby w miejscu, gdzie może to być zwykłe słowo. ") : ""}
                {t("Bez Twojej decyzji zostaną zakryte.")}
              </small>
              <ul>
                {aiHints.map((item) => (
                  <li key={`ai-${item.page}-${item.start}`}>
                    <span>
                      s. {item.page} · „{review.pages.find((page) => page.page === item.page)?.text.slice(item.start, item.end)}” · {item.aiNotPerson ? `AI: ${item.aiNotPerson}` : item.uncertain}
                    </span>
                    <Button type="button" onClick={() => toggleKeep(item)}>
                      {kept(item.page, item) ? t("Zakryj z powrotem") : t("Odkryj")}
                    </Button>
                  </li>
                ))}
              </ul>
            </Disclosure>
          ) : null}
          {doubtful.length ? (
            <Disclosure className="privacy-preview-group" open>
              <DisclosureSummary>{t("Niepewne (")}{doubtful.length})</DisclosureSummary>
              <small>
                {t("Odczyt niepewny: porównaj z oryginałem i popraw od razu w polu linii (Enter lub „Zapisz” zmienia tekst strony) albo w całym tekście strony.")}
                {doubtful.some((line) => line.stamp)
                  ? t(" Pieczęć lub kolorowy tusz (np. odręczny wpis) odczytane osobno i pominięte w tekście pisma: gdy niosą istotne dane (data wpływu, podpis, kwota), dopisz je przez „Popraw tekst strony”.")
                  : ""}
              </small>
              <ul>
                {doubtful.map((line, index) => {
                  // By the line, not its place in the list: a saved line leaves it, the rest keep their typing.
                  const key = `${line.page}:${line.line}:${line.text}`;
                  const value = lineFixes[key] ?? line.text;
                  return (
                  <li key={`ocr-${line.page}-${index}`}>
                    <Button
                      type="button"
                      className="privacy-preview-line-label"
                      aria-expanded={scanned ? snippetKey === key : undefined}
                      onClick={() => setSnippetKey(snippetKey === key ? null : key)}
                      title={scanned ? t("Pokaż ten fragment skanu") : undefined}
                    >
                      s. {line.page} · {line.stamp ? t("pieczęć · ") : ""}{line.layer ? t("liczba inna niż w warstwie tekstowej PDF · ") : ""}„{line.text}”
                    </Button>
                    {scanned && snippetKey === key ? (
                      <ScanSnippet caseId={props.caseId} documentId={review.documentId} page={line.page} line={line.line} onClose={() => setSnippetKey(null)} />
                    ) : null}
                    {line.stamp ? null : (
                      <span className="privacy-preview-line-fix">
                        <TextInput
                          type="text"
                          lang="pl"
                          aria-label={`Poprawka linii: ${line.text}`}
                          value={value}
                          disabled={saving}
                          onFocus={() => {
                            setSnippetKey(key);
                            if (scanned) showOnScan(line.page, { line: line.line });
                          }}
                          onChange={(event) => setLineFixes((current) => ({ ...current, [key]: event.target.value }))}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void saveLineFix(line, key);
                            }
                          }}
                        />
                        <Button type="button" disabled={saving || value.trim() === line.text} onClick={() => void saveLineFix(line, key)}>
                          {t("Zapisz")}
                        </Button>
                      </span>
                    )}
                    <span className="privacy-preview-todo-actions">
                      {scanned ? (
                        <Button type="button" onClick={() => showOnScan(line.page, { line: line.line }, true)}>
                          {t("Pokaż na skanie")}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        onClick={() => {
                          if (scanned) showOnScan(line.page, { line: line.line });
                          setEditing({ page: line.page, text: review.pages.find((page) => page.page === line.page)?.text ?? "" });
                          setEditLine(line.text);
                        }}
                      >
                        {t("Popraw tekst strony")}
                      </Button>
                    </span>
                  </li>
                  );
                })}
              </ul>
            </Disclosure>
          ) : null}
          {fixes.length ? (
            <Disclosure className="privacy-preview-group">
              <DisclosureSummary>{t("Skorygowane (")}{fixes.length})</DisclosureSummary>
              <small>{t("Słowa poprawione po OCR (odstępy, ogonki, model wizyjny lub Bielik).")}</small>
              <ul>
                {fixes.slice(0, 50).map((fix, index) => (
                  <li key={`fix-${fix.page}-${index}`}>
                    <span>s. {fix.page} · „{fix.from}” → „{fix.to}”</span>
                    {scanned ? (
                      <Button type="button" onClick={() => showOnScan(fix.page, { line: fix.line }, true)}>
                        {t("Pokaż na skanie")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {props.onUndoOcrFixes ? (
                <Button type="button" onClick={props.onUndoOcrFixes}>
                  {t("Przetwórz ponownie bez korekt modelu")}
                </Button>
              ) : null}
            </Disclosure>
          ) : null}
        </div>
      ) : null}

      {!props.keepClear && selection ? (
        <div className="privacy-preview-selection">
          <span>„{review.pages.find((page) => page.page === selection.page)?.text.slice(selection.start, selection.end)}”</span>
          <SelectField
            id="privacy-preview-action"
            aria-label={t("Co zrobić z zaznaczeniem")}
            value={markAction}
            onChange={(event) => setMarkAction(event.target.value as "PSEUDONYMIZE" | "LABEL")}
          >
            <option value="PSEUDONYMIZE">{t("Zakryj symbolem")}</option>
            <option value="LABEL">{t("Zastąp etykietą")}</option>
          </SelectField>
          {markAction === "PSEUDONYMIZE" ? (
            <SelectField id="privacy-preview-kind" aria-label={t("Rodzaj danych")} value={kind} onChange={(event) => setKind(event.target.value as PiiKind)}>
              {Object.entries(KIND_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </SelectField>
          ) : null}
          <TextInput
            id="privacy-preview-label"
            aria-label={t("Etykieta")}
            placeholder={markAction === "LABEL" ? t("np. POWÓD") : t("Własna etykieta (opcjonalnie)")}
            value={markLabel}
            onChange={(event) => setMarkLabel(event.target.value)}
          />
          <Button type="button" onClick={maskSelection}>
            {markAction === "LABEL" ? t("Zastąp etykietą") : t("Zakryj zaznaczenie")}
          </Button>
        </div>
      ) : null}

      <div className={scanned ? "privacy-preview-split" : "privacy-preview-body"}>
        {scanned ? (
          <PageScanView
            caseId={props.caseId}
            documentId={review.documentId}
            page={editing?.page ?? scanPage}
            focus={scanFocus}
            text={review.pages.find((page) => page.page === (editing?.page ?? scanPage))?.text ?? ""}
            revision={scanRevision}
            ocr={review.pages.find((page) => page.page === (editing?.page ?? scanPage))?.source === "OCR"}
          />
        ) : null}
        <div className="privacy-preview-work">
          {editing ? (
            <div className="privacy-preview-edit">
              <strong>{t("Tekst strony")} {editing.page}</strong>
              <TextArea variant="custom"
                id="privacy-preview-page-text"
                ref={editRef}
                lang="pl"
                onSelect={scanned ? (event) => setScanFocus({ offset: event.currentTarget.selectionStart }) : undefined}
                aria-label={`Tekst strony ${editing.page}`}
                value={editing.text}
                onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                rows={scanned ? 26 : 14}
              />
              <div className="privacy-preview-actions">
                <Button type="button" onClick={() => setEditing(null)} disabled={saving}>
                  {t("Anuluj poprawkę")}
                </Button>
                <Button type="button" variant="primary" onClick={() => void savePage()} disabled={saving}>
                  {saving ? "Zapisuję…" : t("Zapisz tekst strony")}
                </Button>
              </div>
            </div>
          ) : null}
          {editing && scanned ? null : (
            <div className="privacy-preview-pages" onScroll={scanned ? (event) => followScroll(event.currentTarget) : undefined}>
              {pages.map((page) => (
                <article key={page.page}>
                  <small>s. {page.page}</small>
                  {unread.some((item) => item.page === page.page) ? (
                    <div className="privacy-preview-actions">
                      <Button type="button" disabled={saving} onClick={() => { showOnScan(page.page, null); setEditing({ page: page.page, text: "" }); }}>
                        {t("Wpisz tekst ręcznie")}
                      </Button>
                      {review.visionReread ? (
                        <Button type="button" disabled={visionBusy !== null || saving} onClick={() => void rereadWithVision(page.page)}>
                          {visionBusy === page.page ? t("Odczytuję stronę (na procesorze do kilku minut)…") : t("Odczytaj ponownie modelem wizyjnym")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {lowPages.some((low) => low.page === page.page) ? (
                    <div className="ocr-low-page" role="note">
                      <span className="ocr-low-page-label">
                        {(() => {
                          const percent = lowPages.find((low) => low.page === page.page)?.percent;
                          return percent === null || percent === undefined ? t("Niska pewność odczytu") : t("Niska pewność odczytu ({percent}%)", { percent });
                        })()}
                        <InfoTip>{t("Program OCR odczytał tę stronę niepewnie: porównaj tekst ze skanem. Możesz odczytać ją ponownie modelem wizyjnym na tym komputerze albo, za zgodą, wysłać obraz strony do modelu w chmurze.")}</InfoTip>
                      </span>
                      <Button type="button" onClick={() => showOnScan(page.page, null, true)}>
                        {t("Pokaż skan")}
                      </Button>
                      {review.visionReread ? (
                        <Button type="button" disabled={visionBusy !== null || saving} onClick={() => void rereadWithVision(page.page)}>
                          {visionBusy === page.page ? t("Odczytuję stronę (na procesorze do kilku minut)…") : t("Odczytaj ponownie modelem wizyjnym")}
                        </Button>
                      ) : null}
                      {props.onSendPageImage ? (
                        <Button type="button" onClick={() => setCloudConsent(page.page)}>
                          {t("Wyślij obraz do modelu w chmurze")}
                        </Button>
                      ) : null}
                      {cloudConsent === page.page ? (
                        <div className="ocr-low-page-consent" role="alertdialog" aria-label={t("Zgoda na wysłanie obrazu strony")}>
                          <p>{t("Obraz strony {page} trafi do modelu w chmurze bez anonimizacji: widać na nim wszystkie dane osobowe z tej strony. Wyślij go tylko, jeśli się na to zgadzasz.", { page: page.page })}</p>
                          <div className="ocr-low-page-consent-actions">
                            <Button type="button" onClick={() => setCloudConsent(null)}>
                              {t("Anuluj")}
                            </Button>
                            <Button type="button" variant="primary" onClick={() => void sendPageImage(page.page)}>
                              {t("Zgadzam się, wyślij obraz")}
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  <div
                    className="privacy-preview-text"
                    ref={(element) => {
                      if (element) pageRefs.current.set(page.page, element);
                    }}
                    onMouseUp={() => captureSelection(page.page)}
                  >
                    {page.parts}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
