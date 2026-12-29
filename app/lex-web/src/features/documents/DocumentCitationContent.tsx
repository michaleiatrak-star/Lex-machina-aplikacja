import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import type { WorkspaceDocumentCitation } from "../../app/services/workspace-client.js";
import { getAnonymizedVersion, getProtectedDocumentText, type AnonymizedVersion } from "../../api.js";
import { SourceLinkedText, type SourceClaim } from "../chat/SourceLinkedText.js";
import { MarkdownContent } from "../../ui/content/MarkdownContent.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

function HighlightedContext({
  citation
}: {
  citation: WorkspaceDocumentCitation;
}) {
  useEffect(() => {
    document.getElementById(`highlight-${citation.citationId}`)?.scrollIntoView({ block: "center" });
  }, [citation.citationId]);
  const start = citation.highlightStart;
  const end = citation.highlightEnd;
  if (
    start === undefined ||
    end === undefined ||
    start < 0 ||
    end < start ||
    end > citation.contextText.length
  ) {
    return <pre className="document-citation-context">{citation.contextText}</pre>;
  }
  return (
    <pre className="document-citation-context">
      {citation.contextText.slice(0, start)}
      <mark id={`highlight-${citation.citationId}`}>
        {citation.contextText.slice(start, end)}
      </mark>
      {citation.contextText.slice(end)}
    </pre>
  );
}

// Cały dokument z akt: wszystkie fragmenty po kolei, cytowane miejsca podświetlone,
// wybrane przewinięte do widoku.
/** The state of a quote from the files: verbatim, not verbatim (paraphrase), not matching, not checked. */
export function citationFidelity(citation: WorkspaceDocumentCitation): { className: string; label: string } {
  if (citation.quoteFidelity === "NOT_FOUND") return { className: "fidelity-mismatch", label: t("cytat niezgodny z dokumentem") };
  if (citation.quoteFidelity === "DIGEST_UNCHECKED") return { className: "fidelity-unchecked", label: t("cytat niesprawdzony") };
  if (citation.quote && citation.highlightStart !== undefined) return { className: "fidelity-exact", label: t("cytat dosłowny") };
  return { className: "fidelity-paraphrase", label: t("bez cytatu (omówienie)") };
}

function FullDocument({
  caseId,
  selected,
  protectedOnly,
  citations
}: {
  caseId: string;
  selected: WorkspaceDocumentCitation;
  protectedOnly: boolean;
  citations: WorkspaceDocumentCitation[];
}) {
  const [version, setVersion] = useState<AnonymizedVersion | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setVersion(null);
    setError("");
    (protectedOnly ? getProtectedDocumentText : getAnonymizedVersion)(caseId, selected.documentId)
      .then((loaded) => { if (!cancelled) setVersion(loaded); })
      .catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => { cancelled = true; };
  }, [caseId, selected.documentId, protectedOnly]);
  useEffect(() => {
    if (!version) return;
    const target = document.getElementById(`full-${selected.citationId}`);
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    // The place the link points to is shown at once: marked and briefly lit up.
    target.classList.remove("document-citation-arrived");
    void target.offsetWidth;
    target.classList.add("document-citation-arrived");
  }, [version, selected.citationId]);

  if (error) return <p className="document-citation-error">{t("Nie udało się wczytać dokumentu:")} {error}</p>;
  if (!version) return <p>{t("Wczytywanie całego dokumentu…")}</p>;
  const sameDocument = citations.filter((item) => item.documentId === selected.documentId);
  return (
    <div className="document-citation-full">
      {version.chunks.map((chunk) => {
        const marks = sameDocument
          .filter((item) =>
            item.chunkIndex === chunk.index &&
            item.contextText === chunk.text &&
            item.highlightStart !== undefined &&
            item.highlightEnd !== undefined &&
            item.highlightEnd <= chunk.text.length)
          .sort((a, b) => a.highlightStart! - b.highlightStart!);
        const cited = sameDocument.find((item) => item.chunkIndex === chunk.index);
        const parts: ReactNode[] = [];
        let cursor = 0;
        for (const mark of marks) {
          if (mark.highlightStart! < cursor) continue;
          parts.push(chunk.text.slice(cursor, mark.highlightStart));
          parts.push(
            <mark key={mark.citationId} id={`full-${mark.citationId}`} className={mark.citationId === selected.citationId ? "is-selected" : undefined}>
              {chunk.text.slice(mark.highlightStart, mark.highlightEnd)}
            </mark>
          );
          cursor = mark.highlightEnd!;
        }
        parts.push(chunk.text.slice(cursor));
        return (
          <section
            key={chunk.index}
            id={
              selected.chunkIndex === chunk.index &&
              !marks.some((mark) => mark.citationId === selected.citationId)
                ? `full-${selected.citationId}`
                : undefined
            }
            className={
              selected.chunkIndex === chunk.index
                ? "document-citation-full-chunk is-cited is-target"
                : cited
                  ? "document-citation-full-chunk is-cited"
                  : "document-citation-full-chunk"
            }
          >
            <small>s. {chunk.pageStart}{chunk.pageEnd !== chunk.pageStart ? `–${chunk.pageEnd}` : ""}</small>
            <pre>{parts}</pre>
          </section>
        );
      })}
    </div>
  );
}

/** The link's anchor: the document, its passage and the cited words' place in it. */
export function citationAnchor(citation: WorkspaceDocumentCitation): string {
  return `akta-${citation.documentId}-${citation.chunkIndex}${citation.highlightStart !== undefined ? `-${citation.highlightStart}` : ""}`.replace(/[^A-Za-z0-9_-]/gu, "_");
}

// The text the user marked in the viewer, else the quoted words, else the passage.
export function askAboutText(citation: WorkspaceDocumentCitation, viewer: HTMLElement | null): string {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  const marked =
    selection && viewer && selection.rangeCount > 0 && viewer.contains(selection.anchorNode)
      ? selection.toString().trim()
      : "";
  const highlighted =
    citation.highlightStart !== undefined && citation.highlightEnd !== undefined
      ? citation.contextText.slice(citation.highlightStart, citation.highlightEnd)
      : "";
  const passage = (marked || citation.quote || highlighted || citation.contextText).replace(/\s+/gu, " ").trim();
  const shown = passage.length > 600 ? `${passage.slice(0, 600)}…` : passage;
  return t("Wyjaśnij ten fragment ({label}): „{shown}”\n", { label: citation.label, shown: shown });
}

const NO_CITATIONS: WorkspaceDocumentCitation[] = [];

export function DocumentCitationContent({
  content,
  citations = NO_CITATIONS,
  onOpenUrl,
  markdown = true,
  caseId,
  documentAccess,
  sources,
  onAskAbout
}: {
  content: string;
  // "Zapytaj o ten fragment": puts the passage into the message box (nothing is sent).
  onAskAbout?: (text: string) => void;
  citations?: WorkspaceDocumentCitation[];
  // Sprawa, z której akt można wczytać cały cytowany dokument.
  caseId?: string;
  documentAccess?: (caseId: string, documentId: string) => "original" | "protected" | null;
  // Zweryfikowane przepisy: opis linku VER zamiast adresu.
  sources?: SourceClaim[];
  onOpenUrl?: (url: string) => Promise<void> | void;
  // Model answers: tables, lists, bold; a user's own text stays as typed.
  markdown?: boolean;
}) {
  const [selected, setSelected] = useState<WorkspaceDocumentCitation | null>(null);
  const [whole, setWhole] = useState(false);
  const viewerRef = useRef<HTMLElement>(null);
  // A citation opens where it points: the whole document when the case's files can be read, scrolled to
  // the cited words (or the cited passage) and marked; otherwise the passage itself (user 2026-11-19).
  const accessFor = (citation: WorkspaceDocumentCitation) => {
    const sourceCaseId = citation.caseId ?? caseId;
    // Text pasted into the chat is no file: its passage is already the whole text.
    if (!sourceCaseId || citation.documentId.startsWith("message:")) return null;
    return documentAccess ? documentAccess(sourceCaseId, citation.documentId) : "original";
  };
  const openAt = (citation: WorkspaceDocumentCitation) => {
    setSelected(citation);
    setWhole(Boolean(accessFor(citation)));
  };
  const selectedAccess = selected ? accessFor(selected) : null;
  // The drawn text is kept until the text itself changes: the conversation is drawn on every typed letter, and
  // reading the Markdown and the provisions of every message again took 190 ms a letter (40 messages, 2026-12-23).
  // A click reads the current props through the ref.
  const open = useRef(openAt);
  open.current = openAt;
  const locale = currentLocale();
  const body = useMemo(() => {
    const byMarker = new Map(citations.map((item) => [item.marker, item]));
    // Citation markers and links inside paragraphs, lists and table cells.
    const renderText = (text: string, key: string, before = "") =>
      text.split(/(\[\[LEXDOCREF:docref_\d+\]\])/g).map((part, index, parts) => {
        const citation = byMarker.get(part);
        if (!citation) {
          return (
            <SourceLinkedText
              key={`${key}-${index}`}
              content={part}
              onOpenUrl={onOpenUrl}
              {...(sources ? { sources } : {})}
              before={before + parts.slice(0, index).join("")}
            />
          );
        }
        // A footnote number (Patron-style) with the quote's state; the document and page in the title.
        const fidelity = citationFidelity(citation);
        const number = citations.indexOf(citation) + 1;
        return (
          <a
            key={`${key}-${citation.citationId}-${index}`}
            href={`#${citationAnchor(citation)}`}
            className={`document-citation-link document-citation-note ${fidelity.className}`}
            title={`${citation.label}, ${t("s.")} ${citation.pageStart} · ${fidelity.label}`}
            aria-label={t("Przypis {number}: {label}, {state}", { number, label: citation.label, state: fidelity.label })}
            aria-controls={`citation-${citation.citationId}`}
            onClick={(event) => {
              event.preventDefault();
              open.current(citation);
            }}
          >
            {number}
          </a>
        );
      });
    return markdown ? <MarkdownContent content={content} renderText={renderText} /> : renderText(content, "plain");
  }, [content, citations, sources, onOpenUrl, markdown, locale]);

  // A wide screen shows the cited passage next to the conversation (the chat makes room for it).
  useEffect(() => {
    document.body.classList.toggle("lex-citation-open", Boolean(selected));
    return () => document.body.classList.remove("lex-citation-open");
  }, [selected]);

  useEffect(() => {
    if (!selected) return;
    viewerRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest"
    });
    viewerRef.current?.focus({ preventScroll: true });
  }, [selected]);

  return (
    <>
      <div className="chat-message-content">
        {body}
      </div>

      {citations.length > 0 ? (
        <Disclosure className="chat-evidence document-citation-list">
          <DisclosureSummary>{t("Dokumenty z akt cytowane w odpowiedzi (")}{citations.length})</DisclosureSummary>
          <ul>
            {citations.map((citation) => (
              <li key={citation.citationId}>
                <span className={`document-citation-note ${citationFidelity(citation).className}`} aria-hidden="true">{citations.indexOf(citation) + 1}</span>
                <strong>{citation.label}</strong>
                <small className={`document-citation-state ${citationFidelity(citation).className}`}>{citationFidelity(citation).label}</small>
                {citation.quoteFidelity === "NOT_FOUND" ? <em className="document-citation-mismatch">{t("cytat niezgodny z dokumentem")}</em> : null}
                {citation.quote ? <span>„{citation.quote.length > 160 ? `${citation.quote.slice(0, 160)}…` : citation.quote}”</span> : null}
                <Button type="button" onClick={() => { setSelected(citation); setWhole(false); }}>
                  {t("Fragment")}
                </Button>
                {accessFor(citation) ? (
                  <Button type="button" onClick={() => openAt(citation)}>
                    {t("Cały dokument z zaznaczeniem")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      {selected ? (
        <aside
          ref={viewerRef}
          id={`citation-${selected.citationId}`}
          className="document-citation-viewer"
          aria-label={t("Cytowany fragment dokumentu")}
          aria-live="polite"
          tabIndex={-1}
        >
          <div className="document-citation-head">
            <div>
              <strong>{selected.label}</strong>
              <small>
                {t("Strona")} {selected.pageStart}
                {selected.pageEnd !== selected.pageStart ? `–${selected.pageEnd}` : ""}
                {selected.quote ? ` · „${selected.quote.length > 80 ? `${selected.quote.slice(0, 80)}…` : selected.quote}”` : ""}
              </small>
            </div>
            <div>
              {selectedAccess ? (
                <Button type="button" onClick={() => setWhole((value) => !value)}>
                  {whole ? t("Tylko fragment") : t("Cały dokument")}
                </Button>
              ) : null}
              {onAskAbout ? (
                <Button type="button" onClick={() => onAskAbout(askAboutText(selected, viewerRef.current))}>
                  {t("Zapytaj o ten fragment")}
                </Button>
              ) : null}
              <Button type="button" onClick={() => setSelected(null)}>
                {t("Zamknij")}
              </Button>
            </div>
          </div>
          {whole && selectedAccess ? (
            <FullDocument
              key={selectedAccess}
              caseId={(selected.caseId ?? caseId)!}
              selected={selected}
              protectedOnly={selectedAccess === "protected"}
              citations={citations}
            />
          ) : (
            <HighlightedContext citation={selected} />
          )}
          <div className="document-citation-foot">
            <span>
              {t("Strona")} {selected.pageStart}
              {selected.pageEnd !== selected.pageStart ? `–${selected.pageEnd}` : ""}
            </span>
            {selected.quoteFidelity === "NOT_FOUND" ? (
              <strong className="document-citation-mismatch">
                {t("Cytat niezgodny z dokumentem")}
                <InfoTip label={t("Dlaczego warto sprawdzić cytat?")}>{t("W dokumencie nie znaleziono dokładnie tych słów. Przed użyciem cytatu otwórz źródło i sprawdź jego brzmienie.")}</InfoTip>
              </strong>
            ) : selected.quoteFidelity === "DIGEST_UNCHECKED" ? (
              <span>
                {t("Cytatu nie sprawdzono")}
                <InfoTip label={t("Czy sprawdzono brzmienie cytatu?")}>{t("Asystent miał dostęp do skrótu tego fragmentu. Otwórz pełny tekst, żeby sprawdzić brzmienie cytatu.")}</InfoTip>
              </span>
            ) : selected.highlightStart !== undefined && selected.highlightEnd !== undefined ? (
              <strong>{t("Dokładny cytat zaznaczony w źródle")}</strong>
            ) : (
              <span>
                {t("Bez dokładnego cytatu")}
                <InfoTip label={t("Co oznacza odwołanie do fragmentu?")}>{t("Asystent opisał treść fragmentu własnymi słowami. Otwórz źródło, jeśli potrzebujesz dosłownego cytatu.")}</InfoTip>
              </span>
            )}
          </div>
        </aside>
      ) : null}
    </>
  );
}
