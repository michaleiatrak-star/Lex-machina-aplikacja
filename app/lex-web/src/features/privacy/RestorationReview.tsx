import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { TextInput, Button } from "../../ui/primitives/controls";
import { EditorWorkbenchHeader } from "../documents/EditorWorkbenchHeader.js";
import { t } from "../../i18n";
import { useId, useState, type ReactNode } from "react";
import {
  TONE_LABEL,
  caseLabel,
  restorationTone,
  substitutionKey,
  type RestorationTone
} from "./restoration-review.js";

export type ReviewMark = {
  start: number;
  end: number;
  kind: string;
  case?: string;
  source: string;
  confidence: number;
  status: string;
  canonical?: string;
  gender?: "m1" | "f";
  token?: string;
  caseMissing?: boolean;
  // A verb or role word next to the symbol disagrees with the key's gender or number.
  agreement?: string;
};

const TONES: RestorationTone[] = ["certain", "rule", "review", "manual", "stored"];

/**
 * Restored text with every value put back from the local key marked by how
 * sure the program is. Clicking a mark lets the user correct it here only, or
 * also remember the form for this name.
 */
/** A piece of a line without the answer's notation: emphasis, headings, table bars, document markers. */
export function readableLine(text: string, opens = true, ends = true): string {
  const plain = text
    .replace(/\[\[LEXDOC(?:REF)?:[^\]\n]*\]\]/gu, "")
    .replace(/\*\*|__/gu, "")
    .replace(/^\s*#{1,6}\s+/u, (heading) => (opens ? "" : heading));
  return (ends ? plain.replace(/\s*\|\s*$/u, "") : plain)
    .replace(/^\s*\|\s*/u, opens ? "" : " · ")
    .replace(/\s*\|\s*/gu, " · ");
}

export function RestorationReview(props: {
  content: string;
  marks: ReviewMark[];
  unresolved?: string[];
  readOnly?: boolean;
  defaultOpen?: boolean;
  onCorrect: (index: number, text: string, remember: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(
    // A form to check is counted in the header; opened by itself, the panel repeated the whole
    // answer under it in its raw notation (claim of 2026-12-24).
    props.defaultOpen ?? Boolean(props.unresolved?.length)
  );
  const panelId = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const counts = props.marks.reduce<Record<RestorationTone, number>>(
    (total, mark) => ({ ...total, [restorationTone(mark)]: total[restorationTone(mark)] + 1 }),
    { certain: 0, rule: 0, review: 0, manual: 0, stored: 0 }
  );
  const unresolved = props.unresolved ?? [];
  const current = selected === null ? null : props.marks[selected] ?? null;
  const keyRows = substitutionKey(props.content, props.marks);

  function select(index: number): void {
    if (busy) return;
    const mark = props.marks[index]!;
    setSelected(index);
    setDraft(props.content.slice(mark.start, mark.end));
    setStatus("");
  }

  async function correct(remember: boolean): Promise<void> {
    if (props.readOnly || busy || selected === null || !draft.trim()) return;
    setBusy(true);
    setStatus("");
    try {
      await props.onCorrect(selected, draft, remember);
      setStatus(remember ? t("Poprawiono i zapamiętano formę dla tego nazwiska.") : t("Poprawiono w tym miejscu."));
      setSelected(null);
    } catch (failure) {
      setStatus(t("Nie udało się zapisać: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    } finally {
      setBusy(false);
    }
  }

  const parts: ReactNode[] = [];
  // Only the lines with restored data; the answer itself stands above.
  const shown = (start: number, end: number) => readableLine(props.content.slice(start, end), !start || props.content[start - 1] === "\n", end === props.content.length || props.content[end] === "\n");
  let cursor = 0;
  let lineEnd = 0;
  props.marks.forEach((mark, index) => {
    if (mark.start >= lineEnd) {
      if (lineEnd > cursor) parts.push(<span key={`e${index}`}>{shown(cursor, lineEnd)}</span>);
      if (index) parts.push(<br key={`b${index}`} />);
      cursor = props.content.lastIndexOf("\n", mark.start - 1) + 1;
    }
    if (mark.start > cursor) parts.push(<span key={`t${index}`}>{shown(cursor, mark.start)}</span>);
    const tone = restorationTone(mark);
    parts.push(
      <mark
        key={`m${index}`}
        className={`restored restored-${tone}${selected === index ? " restored-selected" : ""}`}
        title={t("{kind}{value} · {value2} · pewność {value3}%", { kind: mark.kind, value: mark.case ? ` · ${caseLabel(mark.case)}` : "", value2: TONE_LABEL[tone], value3: Math.round(mark.confidence * 100) })}
        role="button"
        tabIndex={0}
        onClick={() => select(index)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            select(index);
          }
        }}
      >
        {props.content.slice(mark.start, mark.end)}
      </mark>
    );
    cursor = mark.end;
    const next = props.content.indexOf("\n", mark.end);
    lineEnd = next < 0 ? props.content.length : next;
  });
  if (lineEnd > cursor) parts.push(<span key="tail">{shown(cursor, lineEnd)}</span>);

  return (
    <section className="restoration-review editor-workbench" aria-label={t("Przywrócone dane")}>
      <EditorWorkbenchHeader
        title={t("Przywrócone dane")}
        details={[
          t("Przywrócono: {count}", { count: props.marks.length }),
          counts.review > 0 ? t("do sprawdzenia: {review}", { review: counts.review }) : null,
          counts.manual > 0 ? t("poprawiono: {count}", { count: counts.manual }) : null,
          unresolved.length > 0 ? t("nieodtworzone symbole: {count}", { count: unresolved.length }) : null
        ].filter(Boolean).join(" · ")}
        actions={
          <Button type="button" aria-controls={panelId} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? t("Zwiń przegląd") : t("Sprawdź dane")}
          </Button>
        }
      />
      <div id={panelId} hidden={!open}>
        {open ? (
          <>
            {unresolved.length > 0 ? (
              <div className="restoration-unresolved" role="alert">
                {t("Nieodtworzone symbole (brak w kluczu tej sprawy):")} {unresolved.join(", ")}
              </div>
            ) : null}
            <div className="restoration-legend">
              {TONES.filter((tone) => counts[tone] > 0).map((tone) => (
                <span key={tone} className={`restored restored-${tone}`}>
                  {TONE_LABEL[tone]} ({counts[tone]})
                </span>
              ))}
            </div>
            <div className="restoration-text">{parts}</div>
            {current ? (
              <div className="restoration-editor">
                <div>
                  <strong>{current.kind}</strong>
                  {current.case ? ` · ${caseLabel(current.case)}` : ""}
                  {current.canonical ? ` · osoba: ${current.canonical}` : ""}
                  {` · ${TONE_LABEL[restorationTone(current)]}`}
                  {current.status === "gender_ambiguous" ? t(" · niepewna płeć") : ""}
                  {current.caseMissing ? t(" · model nie podał przypadku") : ""}
                  {current.agreement ? ` · ${current.agreement}` : ""}
                </div>
                <TextInput
                  aria-label={t("Poprawiona forma")}
                  value={draft}
                  readOnly={props.readOnly || busy}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void correct(false);
                    if (!busy && event.key === "Escape") setSelected(null);
                  }}
                />
                {props.readOnly ? null : (
                  <>
                    <Button type="button" disabled={busy || !draft.trim()} onClick={() => void correct(false)}>
                      {t("Popraw tylko tutaj")}
                    </Button>
                    {current.kind === "PERSON" && current.canonical && current.case && current.gender ? (
                      <Button
                        type="button"
                        disabled={busy || !draft.trim()}
                        title={t("Zapamiętuje formę każdego słowa (np. Müller → Müllerowi) na tym komputerze")}
                        onClick={() => void correct(true)}
                      >
                        {t("Popraw i zapamiętaj formę")}
                      </Button>
                    ) : null}
                  </>
                )}
                <Button type="button" disabled={busy} onClick={() => setSelected(null)}>{props.readOnly ? t("Zamknij") : t("Anuluj")}</Button>
              </div>
            ) : (
              <small className="restoration-hint">{props.readOnly ? t("Wybierz oznaczone słowo, aby sprawdzić jego formę.") : t("Kliknij oznaczone słowo, aby je poprawić.")}</small>
            )}
            <Disclosure className="substitution-key">
              <DisclosureSummary>{t("Klucz podstawień: symbol z przypadkiem → odtworzone słowa (")}{keyRows.length})</DisclosureSummary>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t("Symbol od modelu")}</th>
                    <th scope="col">{t("Przypadek")}</th>
                    <th scope="col">{t("Odtworzono jako")}</th>
                    <th scope="col">{t("Wystąpienia")}</th>
                    <th scope="col">{t("Źródło formy")}</th>
                  </tr>
                </thead>
                <tbody>
                  {keyRows.map((row) => (
                    <tr key={`${row.placeholder}-${row.text}`} className={`substitution-${row.tone}`}>
                      <td><code>{row.placeholder}</code></td>
                      <td>
                        {row.caseMissing
                          ? t("brak - model nie podał przypadku, przyjęto mianownik")
                          : caseLabel(row.case) || "-"}
                      </td>
                      <td>{row.text}</td>
                      <td>{row.occurrences}</td>
                      <td>{TONE_LABEL[row.tone]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Disclosure>
            {status ? <p className="restoration-status" role="status">{status}</p> : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
