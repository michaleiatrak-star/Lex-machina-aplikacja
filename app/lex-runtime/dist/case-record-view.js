import { factRows } from "./fact-matrix.js";
const ROWS_PER_MATRIX = 300;
function describedFacts(value) {
    const facts = value?.facts;
    if (!Array.isArray(facts))
        return [];
    return facts.filter((fact) => Boolean(fact) &&
        typeof fact === "object" &&
        ["topic", "attribute", "value", "record", "documentId"].every((key) => typeof fact[key] === "string"));
}
export function caseRecordView(memory, 
// Puts a person's name back in a text (of the given document; "" for a case-wide text), identity when not allowed.
restore, reidentified) {
    const register = memory.register;
    const label = (documentId) => ({ documentId, label: register?.documents[documentId]?.label ?? documentId });
    const sources = (items) => {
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
            kind: key.startsWith("witness:") ? "ZEZNANIA" : "DOKUMENTY",
            at: entry.at,
            rows: factRows(facts)
                .slice(0, ROWS_PER_MATRIX)
                .map((row) => ({
                topic: row.topic,
                attribute: row.attribute,
                differs: row.differs,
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
            name: item.sources[0] ? restore(item.sources[0].documentId, item.symbol) : item.symbol,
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
        chronology: memory.chronology ? { updatedAt: memory.chronology.updatedAt, text: restore("", memory.chronology.text) } : null,
        matrices,
        reidentified
    };
}
