// The case's findings for the case file preview (user 2026-12-11: "Baza faktów, stron, chronologia
// i macierze powinny ... w aktach sprawy do podglądu ... tak jak sygnatura sprawy i sąd"): what the
// case memory already keeps (case-register.ts, the fact matrices, the chronology, the court) laid out
// for reading. Nothing is built here; a person's name is put back only by the caller's restore
// (the case's shared key, for an account that may re-identify), otherwise the symbol stays.
import { participantLabel, type CaseRegister } from "./case-register.js";
import { factRows, type DescribedFact } from "./fact-matrix.js";
import type { CaseCourt } from "./courts/case-court.js";
import { chronologyText } from "./case-chronology.js";

export type RecordViewSource = { documentId: string; label: string };

export type CaseRecordView = {
  updatedAt: string | null;
  court: { name: string; department: string | null; signature: string | null; source: CaseCourt["zrodlo"] } | null;
  parties: Array<{ name: string; kind: "OSOBA" | "PODMIOT"; roles: string[]; sources: RecordViewSource[] }>;
  facts: Array<{ kind: "KWOTA" | "TWIERDZENIE" | "USTALENIE" | "ZEZNANIE" | "WYJASNIENIA"; speaker: string; text: string; source: RecordViewSource }>;
  events: Array<{ date: string; text: string; source: RecordViewSource }>;
  chronology: { updatedAt: string; text: string } | null;
  matrices: Array<{
    kind: "ZEZNANIA" | "DOKUMENTY";
    at: string;
    rows: Array<{ topic: string; attribute: string; differs: boolean; inRecord: boolean; cells: Array<{ record: string; values: string[] }> }>;
  }>;
  reidentified: boolean;
};

type MemoryPart = {
  register?: CaseRegister;
  factMatrices?: Record<string, { at: string; value: unknown }>;
  chronology?: { text: string; updatedAt: string };
  court?: CaseCourt;
};

const ROWS_PER_MATRIX = 300;

function describedFacts(value: unknown): DescribedFact[] {
  const facts = (value as { facts?: unknown } | null)?.facts;
  if (!Array.isArray(facts)) return [];
  return facts.filter(
    (fact): fact is DescribedFact =>
      Boolean(fact) &&
      typeof fact === "object" &&
      ["topic", "attribute", "value", "record", "documentId"].every((key) => typeof (fact as Record<string, unknown>)[key] === "string")
  );
}

export function caseRecordView(
  memory: MemoryPart,
  // Puts a person's name back in a text (of the given document; "" for a case-wide text), identity when not allowed.
  restore: (documentId: string, text: string) => string,
  reidentified: boolean
): CaseRecordView {
  const register = memory.register;
  const label = (documentId: string): RecordViewSource => ({ documentId, label: register?.documents[documentId]?.label ?? documentId });
  const sources = (items: ReadonlyArray<{ documentId: string }>) => {
    const ids = [...new Set(items.map((item) => item.documentId))];
    return ids.map(label);
  };
  const matrices = Object.entries(memory.factMatrices ?? {})
    .map(([key, entry]) => {
      const facts = describedFacts(entry.value).map((fact) => ({
        ...fact,
        topic: restore(fact.documentId, fact.topic),
        attribute: restore(fact.documentId, fact.attribute),
        value: restore(fact.documentId, fact.value)
      }));
      return {
        kind: key.startsWith("witness:") ? ("ZEZNANIA" as const) : ("DOKUMENTY" as const),
        at: entry.at,
        rows: factRows(facts)
          .slice(0, ROWS_PER_MATRIX)
          .map((row) => ({
            topic: row.topic,
            attribute: row.attribute,
            differs: row.differs,
            inRecord: row.inRecord === true,
            cells: row.cells.map((cell) => ({ record: cell.record, values: [...new Set(cell.facts.map((fact) => fact.value))] }))
          }))
      };
    })
    .filter((matrix) => matrix.rows.length > 0)
    .sort((a, b) => b.at.localeCompare(a.at));
  const court = memory.court;
  return {
    updatedAt: register?.updatedAt ?? null,
    court: court
      ? { name: court.nazwa, department: court.wydzial ?? null, signature: court.sygnatura ?? null, source: court.zrodlo }
      : null,
    parties: (register?.participants ?? []).map((item) => ({
      name: participantLabel(item.sources[0] ? restore(item.sources[0].documentId, item.symbol) : item.symbol),
      kind: item.kind,
      roles: [...item.roles],
      sources: sources(item.sources)
    })),
    facts: (register?.facts ?? []).map((item) => ({
      kind: item.kind,
      speaker: restore(item.documentId, item.speaker),
      text: restore(item.documentId, item.text),
      source: label(item.documentId)
    })),
    events: (register?.events ?? []).map((item) => ({ date: item.date, text: restore(item.documentId, item.text), source: label(item.documentId) })),
    chronology: memory.chronology ? { updatedAt: memory.chronology.updatedAt, text: restore("", chronologyText(memory.chronology.text)) } : null,
    matrices,
    reidentified
  };
}
