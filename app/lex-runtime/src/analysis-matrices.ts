// The matrices of a court analysis (analiza-sadowa-v6) kept in the case file (user 2026-12-21):
// the fact-norm matrix of Pass II (fact, norm verified in ELI, element, status) and the strategic
// matrix of the adversarial pass (problem, how the opponent uses it, how the court sees it, our
// answer, evidence, risk). They were written only in the chat's answer; a later turn and the case
// file had no trace of them. Read from the answer's table, kept per kind (the newest replaces).

export type AnalysisMatrixKind = "FAKT_NORMA" | "STRATEGICZNA";
export type AnalysisMatrixNote = { label: string; text: string };
export type AnalysisMatrix = {
  kind: AnalysisMatrixKind;
  at: string;
  columns: string[];
  rows: string[][];
  notes: AnalysisMatrixNote[];
  sessionId?: string;
  // A matrix headed as a supplement: its rows join the kept matrix, they do not replace it.
  supplement?: true;
};

const MAX_ROWS = 80;
const MAX_COLUMNS = 10;
const MAX_CELL = 600;
const MAX_NOTES = 40;

const HEADINGS: Array<[AnalysisMatrixKind, RegExp]> = [
  ["FAKT_NORMA", /MACIERZ\s+FAKT\s*[-–—×x]?\s*NORM[AY]/iu],
  ["STRATEGICZNA", /MACIERZ\s+STRATEGICZN[AEY]/iu]
];
// The fact-norm matrix's closing lines (SKILL.md, Pass II format).
const NOTE_LABELS = /^(ZNAMIONA\s+SPORNE|ZNAMIONA\s+NIESPORNE|FAKTY\s+NEUTRALNE|ZWI[ĄA]ZEK\s+PRZYCZYNOWY)\s*:\s*(.*)$/iu;
// Where a matrix ends: the next heading, a rule, the next pass or the stop point of the pass.
const SECTION_END = /^(?:#{1,6}\s|-{3,}\s*$|\*{3,}\s*$|PUNKT\s+STOP|⚑|PRZEJ[ŚS]CIE\s+[IVX]+|MAPA\s+FAKTYCZNA|WERYFIKACJA\s+(?:PIERWSZA|OSTATECZNA))/iu;

const clean = (value: string) =>
  value
    .replace(/[ \t]?\[\[LEXDOCREF:[^\]\r\n]{1,96}\]\][¹²³⁴⁵⁶⁷⁸⁹⁰]*/gu, "")
    .replace(/\s*<br\s*\/?>\s*/giu, "; ")
    .replace(/\*\*|__/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
const plain = (line: string) => clean(line.replace(/^\s*(?:[-*•]\s+|>\s*)/u, ""));
const cells = (line: string) => {
  const inner = line.trim().replace(/^\|/u, "").replace(/(?<!\\)\|$/u, "");
  return inner.split(/(?<!\\)\|/u).map((cell) => clean(cell.replace(/\\\|/gu, "|")).slice(0, MAX_CELL));
};
const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/u.test(line);
// A row with one filled cell ("| **Odsetki** | | |") is a row when it has the edge pipes.
const isTableLine = (line: string) => line.includes("|") && cells(line).filter(Boolean).length >= (/^\|.*\|$/u.test(line.trim()) ? 1 : 2);
const headingLevel = (line: string) => /^(#{1,6})\s/u.exec(line.trim())?.[1]!.length ?? 0;

/**
 * One matrix from the lines after its heading, or null when they hold no table row. A matrix written claim
 * by claim (a deeper subheading and a table with the same columns for each) is one matrix, the subheading a
 * row of its own; a table with other columns in the section is not part of it (test 2026-12-22).
 */
function matrixAfter(kind: AnalysisMatrixKind, lines: readonly string[], start: number, at: string): AnalysisMatrix | null {
  const level = headingLevel(lines[start - 1] ?? "");
  let columns: string[] | null = null;
  const rows: string[][] = [];
  const notes: AnalysisMatrixNote[] = [];
  let note: AnalysisMatrixNote | null = null;
  let part: string | null = null;
  // The table is over (text, a subheading or other columns after it): rows only from a table with the same header.
  let closed = false;
  for (let index = start; index < lines.length; index++) {
    const raw = lines[index]!;
    if (/^\s*```/u.test(raw)) continue;
    const line = raw.trim();
    if (HEADINGS.some(([other, pattern]) => other !== kind && pattern.test(line)) && !line.startsWith("|")) break;
    const deeper = level > 0 && headingLevel(line) > level;
    if (deeper && !SECTION_END.test(plain(line).replace(/^#+\s*/u, ""))) {
      part = plain(line).replace(/^#+\s*/u, "");
      note = null;
      closed = columns !== null;
      continue;
    }
    if (!isSeparator(line) || !line.includes("|")) {
      if (/^[-*]{3,}$/u.test(line) && !rows.length) continue;
      if (SECTION_END.test(line) || SECTION_END.test(plain(line))) break;
    }
    if (!line) {
      note = null;
      continue;
    }
    if (isSeparator(line)) continue;
    const labelled = NOTE_LABELS.exec(plain(line));
    if (labelled) {
      note = { label: labelled[1]!.toUpperCase().replace(/\s+/gu, " "), text: clean(labelled[2]!).slice(0, MAX_CELL) };
      if (notes.length < MAX_NOTES) notes.push(note);
      continue;
    }
    if (isTableLine(line)) {
      note = null;
      const row = cells(line).slice(0, MAX_COLUMNS);
      const header = isSeparator(lines[index + 1]?.trim() ?? "");
      if (!columns) {
        columns = row;
      } else if (header) {
        closed = row.join("|").toLowerCase() !== columns.join("|").toLowerCase();
        if (closed) part = null;
      } else if (!closed && row.some(Boolean)) {
        if (part && rows.length < MAX_ROWS) rows.push([part.slice(0, MAX_CELL)]);
        part = null;
        if (rows.length < MAX_ROWS) rows.push(row);
      }
      continue;
    }
    // A note running on into the next line (the format indents it).
    if (note && /^\s{2,}/u.test(raw)) {
      note.text = `${note.text} ${plain(line)}`.slice(0, MAX_CELL);
      continue;
    }
    // Text before the table is skipped; after it only the closing lines and tables with the same header count.
    if (columns && rows.length) closed = true;
  }
  if (!columns || !rows.length) return null;
  const width = columns.length;
  return { kind, at, columns, rows: rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? "")), notes };
}

// "MACIERZ FAKT-NORMA — uzupełnienie" after a deepened thread or a corrected fact.
const SUPPLEMENT = /uzupełni|aktualizacj|ciąg\s+dalszy|c\.\s?d\.|dodatkow\p{L}*\s+wiersz|zmienion\p{L}*\s+wiersz/iu;

/** The kept matrix with the supplement's rows: a row with the same first cell is replaced, others added. */
function supplemented(kept: AnalysisMatrix, added: AnalysisMatrix): AnalysisMatrix {
  if (kept.columns.join("|").toLowerCase() !== added.columns.join("|").toLowerCase()) return kept;
  const key = (row: readonly string[]) => row[0]!.toLowerCase();
  const fresh = new Map(added.rows.filter((row) => row[0]).map((row) => [key(row), row]));
  const rows = kept.rows.map((row) => {
    const next = row[0] ? fresh.get(key(row)) : undefined;
    if (next) fresh.delete(key(row));
    return next ?? row;
  });
  const labels = new Set(added.notes.map((note) => note.label));
  const rest = added.rows.filter((row) => !row[0] || fresh.has(key(row)));
  const { supplement: _supplement, ...base } = added;
  return { ...base, columns: kept.columns, rows: [...rows, ...rest].slice(0, MAX_ROWS), notes: [...kept.notes.filter((note) => !labels.has(note.label)), ...added.notes].slice(0, MAX_NOTES) };
}

// The fact-norm matrix has a column of facts or of elements. A list of the acts under the same heading ("MACIERZ
// FAKT-NORMA — źródła norm") took the place of the matrix itself (test 2026-12-22).
const ownColumns = (matrix: Pick<AnalysisMatrix, "kind" | "columns">) => matrix.kind !== "FAKT_NORMA" || matrix.columns.some((column) => /fakt|znami|przesłank/iu.test(column));

/** The court-analysis matrices an answer holds (the last of each kind), with the time they are kept at. */
export function analysisMatricesFromAnswer(answer: string | undefined, now = new Date().toISOString(), sessionId?: string): AnalysisMatrix[] {
  if (!answer) return [];
  const lines = answer.split(/\r?\n/u);
  const found = new Map<AnalysisMatrixKind, AnalysisMatrix>();
  lines.forEach((line, index) => {
    for (const [kind, pattern] of HEADINGS) {
      if (!pattern.test(line)) continue;
      // A heading, not a mention in a sentence ("…przed wpisaniem do macierzy fakt-norma…").
      const head = plain(line).replace(/^#+\s*/u, "");
      if (head.length > 80 || !pattern.test(head.slice(0, 40))) continue;
      const matrix = matrixAfter(kind, lines, index + 1, now);
      if (!matrix || !ownColumns(matrix)) continue;
      const next: AnalysisMatrix = { ...matrix, ...(sessionId ? { sessionId } : {}), ...(SUPPLEMENT.test(head) ? { supplement: true as const } : {}) };
      const before = found.get(kind);
      found.set(kind, before && next.supplement ? { ...supplemented(before, next), ...(before.supplement ? { supplement: true as const } : {}) } : next);
    }
  });
  return [...found.values()];
}

export function validAnalysisMatrices(value: unknown): AnalysisMatrix[] | null {
  if (!Array.isArray(value)) return null;
  const kept: AnalysisMatrix[] = [];
  for (const item of value as Array<Partial<AnalysisMatrix>>) {
    if (!item || typeof item !== "object") continue;
    if (item.kind !== "FAKT_NORMA" && item.kind !== "STRATEGICZNA") continue;
    if (typeof item.at !== "string" || Number.isNaN(Date.parse(item.at))) continue;
    const columns = Array.isArray(item.columns) ? item.columns.filter((cell): cell is string => typeof cell === "string").slice(0, MAX_COLUMNS) : [];
    const rows = Array.isArray(item.rows)
      ? item.rows
          .filter((row): row is string[] => Array.isArray(row))
          .slice(0, MAX_ROWS)
          .map((row) => row.slice(0, MAX_COLUMNS).map((cell) => (typeof cell === "string" ? cell.slice(0, MAX_CELL) : "")))
      : [];
    if (!columns.length || !rows.length || !ownColumns({ kind: item.kind, columns })) continue;
    const notes = Array.isArray(item.notes)
      ? item.notes
          .filter((note): note is AnalysisMatrixNote => Boolean(note) && typeof note.label === "string" && typeof note.text === "string")
          .slice(0, MAX_NOTES)
          .map((note) => ({ label: note.label.slice(0, 60), text: note.text.slice(0, MAX_CELL) }))
      : [];
    kept.push({
      kind: item.kind,
      at: item.at,
      columns,
      rows,
      notes,
      ...(typeof item.sessionId === "string" && item.sessionId.length <= 200 ? { sessionId: item.sessionId } : {})
    });
  }
  const latest = new Map<AnalysisMatrixKind, AnalysisMatrix>();
  for (const matrix of kept) {
    const before = latest.get(matrix.kind);
    if (!before || before.at <= matrix.at) latest.set(matrix.kind, matrix);
  }
  return latest.size ? [...latest.values()] : null;
}

/** The kept matrices with the new ones put in place of those of the same kind. */
export function mergeAnalysisMatrices(kept: readonly AnalysisMatrix[] | undefined, added: readonly AnalysisMatrix[]): AnalysisMatrix[] {
  const kinds = new Set(added.map((matrix) => matrix.kind));
  return [
    ...(kept ?? []).filter((matrix) => !kinds.has(matrix.kind)),
    ...added.map((matrix) => {
      const before = matrix.supplement ? kept?.find((item) => item.kind === matrix.kind) : undefined;
      if (before) return supplemented(before, matrix);
      const { supplement: _supplement, ...whole } = matrix;
      return whole;
    })
  ];
}
