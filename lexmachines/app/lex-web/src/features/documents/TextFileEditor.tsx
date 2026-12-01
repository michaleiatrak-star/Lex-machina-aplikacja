import { Checkbox, TextArea, TextInput, Button } from "../../ui/primitives/controls";
import { EditorWorkbenchHeader } from "./EditorWorkbenchHeader.js";
import { t, N_ } from "../../i18n";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import {
  applyFormat,
  countOccurrences,
  editedFilename,
  findNext,
  parseMarkdown,
  replaceAll,
  textStats,
  type FormatAction,
  type MarkdownInline
} from "./text-editing.js";

const TOOLBAR: Array<{ action: FormatAction; label: string; title: string }> = [
  { action: "bold", label: "B", title: "Pogrubienie (Ctrl+B)" },
  { action: "italic", label: "I", title: N_("Kursywa (Ctrl+I)") },
  { action: "underline", label: "U", title: N_("Podkreślenie (Ctrl+U)") },
  { action: "strike", label: "S", title: t("Przekreślenie") },
  { action: "h1", label: "H1", title: N_("Nagłówek 1") },
  { action: "h2", label: "H2", title: N_("Nagłówek 2") },
  { action: "h3", label: "H3", title: N_("Nagłówek 3") },
  { action: "bullet", label: "• Lista", title: t("Lista punktowana") },
  { action: "numbered", label: "1. Lista", title: t("Lista numerowana") },
  { action: "quote", label: t("Cytat"), title: t("Cytat") },
  { action: "code", label: "</>", title: "Kod / sygnatura" },
  { action: "link", label: t("Link"), title: t("Odnośnik") },
  { action: "rule", label: "―", title: t("Linia pozioma") }
];

const SHORTCUTS: Record<string, FormatAction> = { b: "bold", i: "italic", u: "underline" };

function renderInline(nodes: MarkdownInline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "bold":
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case "italic":
        return <em key={index}>{renderInline(node.children)}</em>;
      case "underline":
        return <u key={index}>{renderInline(node.children)}</u>;
      case "strike":
        return <s key={index}>{renderInline(node.children)}</s>;
      case "code":
        return <code key={index}>{node.text}</code>;
      case "link":
        // Shown, never followed: the preview must not navigate the webview.
        return (
          <span key={index} className="text-editor-link" title={node.href}>
            {node.text}
          </span>
        );
    }
  });
}

export function MarkdownView(props: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(props.source), [props.source]);
  return (
    <div className="text-editor-rendered">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading": {
            const Tag = `h${Math.min(block.level + 1, 6)}` as "h2";
            return <Tag key={index}>{renderInline(block.content)}</Tag>;
          }
          case "paragraph":
            return <p key={index}>{renderInline(block.content)}</p>;
          case "quote":
            return <blockquote key={index}>{renderInline(block.content)}</blockquote>;
          case "code":
            return <pre key={index}>{block.text}</pre>;
          case "rule":
            return <hr key={index} />;
          case "list": {
            const items = block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{renderInline(item)}</li>
            ));
            return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
          }
        }
      })}
    </div>
  );
}

export function TextFileEditor(props: {
  filename: string;
  mediaType: string;
  initialText: string;
  encoding: string;
  readOnly: boolean;
  onSave: (filename: string, text: string) => Promise<void>;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const markdown = props.mediaType === "text/markdown" || /\.(md|markdown)$/i.test(props.filename);
  const [text, setText] = useState(props.initialText);
  const [mode, setMode] = useState<"view" | "edit" | "split">(markdown ? "view" : "edit");
  const [history, setHistory] = useState<{ past: string[]; future: string[] }>({ past: [], future: [] });
  const [findOpen, setFindOpen] = useState(false);
  const [needle, setNeedle] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [saveAs, setSaveAs] = useState(editedFilename(props.filename));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [savedText, setSavedText] = useState(props.initialText);
  const dirty = text !== savedText;
  const stats = textStats(text);

  function commit(next: string, selection?: { start: number; end: number }): void {
    if (next === text) return;
    setHistory((current) => ({ past: [...current.past.slice(-199), text], future: [] }));
    setText(next);
    if (selection) {
      requestAnimationFrame(() => {
        area.current?.focus();
        area.current?.setSelectionRange(selection.start, selection.end);
      });
    }
  }

  function format(action: FormatAction): void {
    const target = area.current;
    if (!target || props.readOnly) return;
    const result = applyFormat(
      { text, start: target.selectionStart, end: target.selectionEnd },
      action
    );
    commit(result.text, { start: result.start, end: result.end });
  }

  function undo(): void {
    const previous = history.past[history.past.length - 1];
    if (previous === undefined) return;
    setHistory({ past: history.past.slice(0, -1), future: [text, ...history.future] });
    setText(previous);
  }

  function redo(): void {
    const [next, ...rest] = history.future;
    if (next === undefined) return;
    setHistory({ past: [...history.past, text], future: rest });
    setText(next);
  }

  function find(): void {
    const target = area.current;
    const match = findNext(text, needle, target ? target.selectionEnd : 0, matchCase);
    if (!match || !target) {
      setStatus(needle ? t("Brak wyników.") : "");
      return;
    }
    target.focus();
    target.setSelectionRange(match.start, match.end);
    setStatus("");
  }

  function replaceOne(): void {
    const target = area.current;
    if (!target || props.readOnly) return;
    const selected = text.slice(target.selectionStart, target.selectionEnd);
    const same = matchCase
      ? selected === needle
      : selected.toLocaleLowerCase("pl") === needle.toLocaleLowerCase("pl");
    if (!needle || !same) {
      find();
      return;
    }
    const start = target.selectionStart;
    commit(text.slice(0, start) + replacement + text.slice(target.selectionEnd), {
      start,
      end: start + replacement.length
    });
  }

  function replaceEvery(): void {
    if (props.readOnly) return;
    const result = replaceAll(text, needle, replacement, matchCase);
    commit(result.text);
    setStatus(`Zamieniono: ${result.count}.`);
  }

  async function save(): Promise<void> {
    const name = saveAs.trim();
    if (props.readOnly || saving || !dirty || !name) return;
    setSaving(true);
    setStatus("");
    try {
      await props.onSave(name, text);
      setSavedText(text);
      setStatus(t("Zapisano jako „{name}”. Oryginał pozostaje bez zmian.", { name: name }));
      setSaveAs(editedFilename(name));
    } catch (failure) {
      setStatus(t("Nie udało się zapisać: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    } finally {
      setSaving(false);
    }
  }

  const editor = (
    <TextArea variant="custom"
      ref={area}
      className="text-editor-area"
      value={text}
      readOnly={props.readOnly}
      spellCheck
      lang="pl"
      aria-label={`Edycja ${props.filename}`}
      onChange={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (!(event.ctrlKey || event.metaKey)) return;
        const key = event.key.toLowerCase();
        if (props.readOnly && key !== "f") return;
        if (SHORTCUTS[key]) {
          event.preventDefault();
          format(SHORTCUTS[key]!);
        } else if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          undo();
        } else if (key === "y" || (key === "z" && event.shiftKey)) {
          event.preventDefault();
          redo();
        } else if (key === "f" || key === "h") {
          event.preventDefault();
          setFindOpen(true);
        } else if (key === "s") {
          event.preventDefault();
          void save();
        }
      }}
    />
  );

  return (
    <section className="text-editor editor-workbench" aria-label={t("Plik tekstowy")}>
      <EditorWorkbenchHeader
        title={t("Plik tekstowy")}
        actions={
          <div className="text-editor-modes" role="group" aria-label={t("Widok")}>
            <Button variant="custom" type="button" aria-pressed={mode === "view"} onClick={() => setMode("view")}>{t("Podgląd")}</Button>
            <Button variant="custom" type="button" aria-pressed={mode === "edit"} onClick={() => setMode("edit")}>{props.readOnly ? t("Tekst źródłowy") : t("Edycja")}</Button>
            {markdown ? (
              <Button variant="custom" type="button" aria-pressed={mode === "split"} onClick={() => setMode("split")}>{t("Obok siebie")}</Button>
            ) : null}
          </div>
        }
      />
      {mode !== "view" ? (
        <div className="text-editor-toolbar" role="group" aria-label={props.readOnly ? t("Widok tekstu") : t("Formatowanie tekstu")}>
          {props.readOnly ? null : (
            <>
              {TOOLBAR.map((button) => (
                <Button variant="custom"
                  key={button.action}
                  type="button"
                  title={t(button.title)}
                  className={`text-editor-${button.action}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => format(button.action)}
                >
                  {t(button.label)}
                </Button>
              ))}
              <Button variant="custom" type="button" title={t("Cofnij (Ctrl+Z)")} disabled={!history.past.length} onClick={undo}>{t("Cofnij")}</Button>
              <Button variant="custom" type="button" title={t("Ponów (Ctrl+Y)")} disabled={!history.future.length} onClick={redo}>{t("Ponów")}</Button>
            </>
          )}
          <Button variant="custom" type="button" aria-expanded={findOpen} title={props.readOnly ? t("Znajdź") : t("Znajdź i zamień (Ctrl+F)")} onClick={() => setFindOpen((open) => !open)}>
            {t("Znajdź")}
          </Button>
        </div>
      ) : null}

      {findOpen && mode !== "view" ? (
        <div className="text-editor-find">
          <TextInput variant="custom"
            placeholder={t("Szukaj")}
            value={needle}
            onChange={(event) => setNeedle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") find();
            }}
          />
          {props.readOnly ? null : (
            <TextInput variant="custom"
              placeholder={t("Zamień na")}
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
            />
          )}
          <label>
            <Checkbox checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} />
            {t("Aa")}
          </label>
          <small>{needle ? `${countOccurrences(text, needle, matchCase)} wyst.` : ""}</small>
          <Button variant="custom" type="button" onClick={find}>{t("Następne")}</Button>
          {props.readOnly ? null : (
            <>
              <Button variant="custom" type="button" onClick={replaceOne}>{t("Zamień")}</Button>
              <Button variant="custom" type="button" onClick={replaceEvery}>{t("Zamień wszystkie")}</Button>
            </>
          )}
        </div>
      ) : null}

      <div className={`text-editor-body text-editor-body-${mode}`}>
        {mode === "view" ? (
          markdown ? <MarkdownView source={text} /> : <pre>{text}</pre>
        ) : mode === "split" ? (
          <>
            {editor}
            <MarkdownView source={text} />
          </>
        ) : (
          editor
        )}
      </div>

      <div className="text-editor-footer">
        <small>
          {stats.words} {t("słów ·")} {stats.characters} {t("znaków ·")} {stats.lines} {t("wierszy ·")} {props.encoding.toUpperCase()}
          {dirty ? " · niezapisane zmiany" : ""}
        </small>
        {props.readOnly ? (
          <small>{t("Sprawa tylko do odczytu.")}</small>
        ) : (
          <div className="text-editor-save">
            <TextInput variant="custom"
              aria-label={t("Nazwa zapisywanego pliku")}
              value={saveAs}
              onChange={(event) => setSaveAs(event.target.value)}
            />
            <Button variant="custom" className="editor-workbench-save" type="button" disabled={!dirty || saving || !saveAs.trim()} onClick={() => void save()}>
              {saving ? t("Zapisywanie…") : t("Zapisz jako nowy plik")}
            </Button>
          </div>
        )}
      </div>
      {status ? <p className="text-editor-status" role="status">{status}</p> : null}
    </section>
  );
}
