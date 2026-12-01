import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import type { DocumentCoverageEntry, DocumentRegisterEntry } from "../../api.js";

type Range = [number, number];

function merge(ranges: readonly Range[]): Range[] {
  const sorted = ranges.map(([a, b]) => [a, b] as Range).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else out.push(range);
  }
  return out;
}

function missing(total: number, ranges: readonly Range[]): Range[] {
  const gaps: Range[] = [];
  let next = 1;
  for (const [start, end] of merge(ranges)) {
    if (start > next) gaps.push([next, Math.min(start - 1, total)]);
    next = Math.max(next, end + 1);
  }
  if (next <= total) gaps.push([next, total]);
  return gaps;
}

export function formatRanges(ranges: readonly Range[]): string {
  return ranges.map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`)).join(", ");
}

export type UnfinishedDocument = { documentId: string; title?: string; totalPages: number; read: Range[]; missing: Range[] };

/**
 * Documents an analysis in this thread read only in part: the pages of all answers summed up,
 * so a later turn that reads the rest closes the work.
 */
export function unfinishedDocuments(
  messages: ReadonlyArray<{ documentCoverage?: DocumentCoverageEntry[]; documentAnalysis?: boolean }>
): UnfinishedDocument[] {
  const all = new Map<string, { title?: string; totalPages: number; ranges: Range[]; analysed: boolean }>();
  for (const message of messages) {
    for (const entry of message.documentCoverage ?? []) {
      const item = all.get(entry.documentId) ?? { totalPages: entry.totalPages, ranges: [], analysed: false };
      item.totalPages = Math.max(item.totalPages, entry.totalPages);
      if (entry.title && !item.title) item.title = entry.title;
      item.ranges.push(...entry.pages);
      item.analysed ||= message.documentAnalysis === true;
      all.set(entry.documentId, item);
    }
  }
  return [...all.entries()]
    .filter(([, item]) => item.analysed)
    .map(([documentId, item]) => ({
      documentId,
      ...(item.title ? { title: item.title } : {}),
      totalPages: item.totalPages,
      read: merge(item.ranges),
      missing: missing(item.totalPages, item.ranges)
    }))
    .filter((item) => item.missing.length > 0);
}

/** The request sent by "Dokończ analizę": the pages left, without going over the read ones. */
export function finishAnalysisMessage(name: string, item: UnfinishedDocument): string {
  return (
    t("Dokończ analizę dokumentu „{name}”: przeczytaj nieprzeczytane strony {missing} z {totalPages} ", { name: name, missing: formatRanges(item.missing), totalPages: item.totalPages }) +
    t("(read_case_file, kolejne fragmenty) i uzupełnij wcześniejszy wynik. Nie powtarzaj stron już omówionych ({read}).", { read: formatRanges(item.read) })
  );
}

/** Under an answer: which pages of each document it rests on. */
export function CoverageLine({ entries, label }: { entries: DocumentCoverageEntry[]; label: (entry: DocumentCoverageEntry) => string }) {
  return (
    <small className="chat-coverage-line">
      {t("Przeczytane:")}{" "}
      {entries
        .map((entry) =>
          entry.status === "FULL"
            ? t("{entry} w całości ({totalPages} s.)", { entry: label(entry), totalPages: entry.totalPages })
            : t("{entry} częściowo: s. {pages} z {totalPages}", { entry: label(entry), pages: formatRanges(entry.pages), totalPages: entry.totalPages })
        )
        .join("; ")}
    </small>
  );
}

/** Above the input: the analysis is not closed while pages of a document are unread. */
export function UnfinishedAnalysis({
  items,
  label,
  disabled,
  onFinish
}: {
  items: UnfinishedDocument[];
  label: (item: UnfinishedDocument) => string;
  disabled: boolean;
  onFinish: (text: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="chat-unfinished-analysis" role="status">
      <strong>{t("Analiza niedokończona: praca nad dokumentem nie jest zamknięta")}</strong>
      <ul>
        {items.map((item) => (
          <li key={item.documentId}>
            <span>
              {label(item)}{t(": przeczytane s.")} {formatRanges(item.read)} z {item.totalPages}{t("; nieprzeczytane s.")} {formatRanges(item.missing)}
            </span>
            <Button type="button" disabled={disabled} onClick={() => onFinish(finishAnalysisMessage(label(item), item))}>
              {t("Dokończ analizę")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The register D01..DN under a pleading's answer: read, read without facts, gap — like the pleading monitor's steps. */
export function RegisterLine({ entries }: { entries: DocumentRegisterEntry[] }) {
  const read = entries.filter((entry) => entry.state === "READ" || entry.state === "NO_FACTS").length;
  return (
    <small className="chat-coverage-line">
      {t("Rejestr dokumentów: przeczytane {read} z {total}", { read, total: entries.length })}
      {": "}
      {entries
        .map((entry) =>
          entry.state === "READ"
            ? t("{id} {label} — przeczytany ({facts} faktów)", { id: entry.id, label: entry.label, facts: entry.facts })
            : entry.state === "NO_FACTS"
              ? t("{id} {label} — przeczytany, bez faktów do tematów", { id: entry.id, label: entry.label })
              : t("{id} {label} — do dokończenia{reason}", { id: entry.id, label: entry.label, reason: entry.reasons?.length ? ` (${entry.reasons[0]})` : "" })
        )
        .join("; ")}
    </small>
  );
}
