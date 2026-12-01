import { SelectField, TextInput, Button } from "../../ui/primitives/controls";
import { EditorWorkbenchHeader } from "./EditorWorkbenchHeader.js";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { useState } from "react";
import { columnLabel, normalizeRows, trimRows, withExtension } from "./office-editing.js";
import { editedFilename } from "./text-editing.js";
import type { EditableSheets } from "../../app/services/workspace-client.js";

const PAGE_ROWS = 200;

type SheetFormat = "xlsx" | "csv" | "tsv";

export function SheetEditor(props: {
  filename: string;
  format: SheetFormat;
  model: EditableSheets;
  macros: boolean;
  readOnly: boolean;
  onSave: (filename: string, format: SheetFormat, model: EditableSheets) => Promise<void>;
}) {
  const [sheets, setSheets] = useState(() =>
    props.model.sheets.map((sheet) => ({ name: sheet.name, rows: normalizeRows(sheet.rows.length ? sheet.rows : [[""]]) }))
  );
  const [active, setActive] = useState(0);
  const [page, setPage] = useState(0);
  const [format, setFormat] = useState<SheetFormat>(props.format);
  const [saveAs, setSaveAs] = useState(editedFilename(props.filename));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const sheet = sheets[active] ?? { name: "Arkusz1", rows: [[""]] };
  const width = sheet.rows[0]?.length ?? 1;
  const pages = Math.max(1, Math.ceil(sheet.rows.length / PAGE_ROWS));
  const firstRow = Math.min(page, pages - 1) * PAGE_ROWS;
  const visible = sheet.rows.slice(firstRow, firstRow + PAGE_ROWS);
  const editable = !props.readOnly && !props.model.truncated;

  function update(change: (rows: string[][]) => string[][]): void {
    setSheets((current) =>
      current.map((entry, index) => (index === active ? { ...entry, rows: change(entry.rows) } : entry))
    );
    setDirty(true);
  }

  function setCell(row: number, column: number, value: string): void {
    update((rows) => rows.map((cells, index) =>
      index === row ? cells.map((cell, col) => (col === column ? value : cell)) : cells
    ));
  }

  async function save(): Promise<void> {
    if (!saveAs.trim()) return;
    const name = withExtension(saveAs.trim(), format);
    setSaving(true);
    setStatus("");
    try {
      // CSV/TSV hold one sheet: the active one is saved.
      const chosen = format === "xlsx" ? sheets : [sheet];
      await props.onSave(name, format, {
        kind: "sheet",
        truncated: false,
        ...(props.model.delimiter ? { delimiter: props.model.delimiter } : {}),
        sheets: chosen.map((entry) => ({ name: entry.name, rows: trimRows(entry.rows) }))
      });
      setDirty(false);
      setStatus(t("Zapisano jako „{name}”. Oryginał pozostaje bez zmian.", { name: name }));
      setSaveAs(editedFilename(name));
    } catch (failure) {
      setStatus(t("Nie udało się zapisać: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="text-editor office-editor editor-workbench" aria-label={t("Arkusz kalkulacyjny")}>
      <EditorWorkbenchHeader title={t("Arkusz kalkulacyjny")} details={sheet.name} />
      {sheets.length > 1 ? (
        <div className="sheet-tabs" role="group" aria-label={t("Arkusze")}>
          {sheets.map((entry, index) => (
            <Button variant="custom"
              key={`${entry.name}-${index}`}
              type="button"
              aria-pressed={index === active}
              onClick={() => {
                setActive(index);
                setPage(0);
              }}
            >
              {entry.name}
            </Button>
          ))}
        </div>
      ) : null}
      {editable ? (
        <div className="text-editor-toolbar" role="group" aria-label={t("Edycja arkusza")}>
          <Button variant="custom" type="button" onClick={() => update((rows) => [...rows, Array<string>(width).fill("")])}>
            {t("+ Wiersz")}
          </Button>
          <Button variant="custom" type="button" onClick={() => update((rows) => rows.map((cells) => [...cells, ""]))}>
            {t("+ Kolumna")}
          </Button>
          <Button variant="custom"
            type="button"
            disabled={sheet.rows.length <= 1}
            onClick={() => update((rows) => rows.slice(0, -1))}
          >
            {t("− Ostatni wiersz")}
          </Button>
          <Button variant="custom"
            type="button"
            disabled={width <= 1}
            onClick={() => update((rows) => rows.map((cells) => cells.slice(0, -1)))}
          >
            {t("− Ostatnia kolumna")}
          </Button>
        </div>
      ) : null}
      {props.model.truncated ? (
        <p className="office-editor-note">
          {t("Arkusz jest większy niż limit edycji w aplikacji; pokazano jego początek tylko do odczytu. Użyj „Otwórz w systemie”, aby edytować całość.")}
        </p>
      ) : editable ? (
        <p className="office-editor-note">
          {t("Formatowanie, scalenia, wykresy")}{props.macros ? t(" i makra") : ""} {t("nie są przenoszone.")}
          {format !== "xlsx" && sheets.length > 1 ? t(" CSV/TSV zapisuje tylko bieżący arkusz.") : ""}
          <InfoTip>{t("Zapis tworzy nowy plik z wartościami i formułami (od „=”). Oryginał pozostaje bez zmian.")}</InfoTip>
        </p>
      ) : null}
      <div className="sheet-grid-wrap" tabIndex={0} role="region" aria-label={sheet.name}>
        <table className="sheet-grid">
          <thead>
            <tr>
              <th />
              {Array.from({ length: width }, (_, col) => <th key={col} scope="col">{columnLabel(col)}</th>)}
            </tr>
          </thead>
          <tbody>
            {visible.map((cells, offset) => {
              const row = firstRow + offset;
              return (
                <tr key={row}>
                  <th scope="row">{row + 1}</th>
                  {cells.map((cell, col) => (
                    <td key={col}>
                      {editable ? (
                        <TextInput variant="custom"
                          aria-label={`${columnLabel(col)}${row + 1}`}
                          value={cell}
                          onChange={(event) => setCell(row, col, event.target.value)}
                        />
                      ) : (
                        <span>{cell}</span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <nav className="sheet-pages" aria-label={t("Strony arkusza")}>
          <Button variant="custom" type="button" disabled={firstRow === 0} onClick={() => setPage(firstRow / PAGE_ROWS - 1)}>{t("Poprzednie")}</Button>
          <small role="status">{t("Wiersze")} {firstRow + 1}–{firstRow + visible.length} z {sheet.rows.length}</small>
          <Button variant="custom" type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{t("Następne")}</Button>
        </nav>
      ) : null}
      <div className="text-editor-footer">
        <small>
          {sheet.rows.length} {t("wierszy ·")} {width} {t("kolumn")}{dirty ? " · niezapisane zmiany" : ""}
        </small>
        {editable ? (
          <div className="text-editor-save">
            <TextInput variant="custom"
              aria-label={t("Nazwa zapisywanego pliku")}
              value={saveAs}
              onChange={(event) => setSaveAs(event.target.value)}
            />
            <SelectField variant="custom"
              aria-label={t("Format zapisu")}
              value={format}
              onChange={(event) => setFormat(event.target.value as SheetFormat)}
            >
              <option value="xlsx">XLSX</option>
              <option value="csv">CSV</option>
              <option value="tsv">TSV</option>
            </SelectField>
            <Button variant="custom"
              type="button"
              className="editor-workbench-save"
              disabled={(!dirty && format === props.format && !props.macros) || saving || !saveAs.trim()}
              onClick={() => void save()}
            >
              {saving ? t("Zapisywanie…") : t("Zapisz jako nowy plik")}
            </Button>
          </div>
        ) : props.readOnly ? (
          <small>{t("Sprawa tylko do odczytu.")}</small>
        ) : null}
      </div>
      {status ? <p className="text-editor-status" role="status">{status}</p> : null}
    </section>
  );
}
