// The case's findings for the case file preview (user 2026-12-11: "Baza faktów, stron, chronologia
// i macierze powinny ... w aktach sprawy do podglądu ... tak jak sygnatura sprawy i sąd"): what the
// case memory already keeps (case-register.ts, the fact matrices, the chronology, the court) laid out
// for reading. Nothing is built here; a person's name is put back only by the caller's restore
// (the case's shared key, for an account that may re-identify), otherwise the symbol stays.
import { participantLabel, type CaseRegister } from "./case-register.js";
import { factRows, type DescribedFact } from "./fact-matrix.js";
import type { CaseCourt } from "./courts/case-court.js";
import { chronologyText } from "./case-chronology.js";
import type { AnalysisMatrix } from "./analysis-matrices.js";
import { settleStatutoryCheck, statutoryCatalogue } from "./contract-statutory.js";
import {
  ACT_NAMES,
  CONTRACT_TYPE_LABELS,
  SUBJECT_LABELS,
  SUBJECT_MODULES,
  contractDependencies,
  contractFlags,
  contractKind,
  contractRegime,
  subjectProvisions,
  type ContractNode,
  type FlagBasis,
  type FlagLevel
} from "./contract-graph.js";

export type RecordViewSource = { documentId: string; label: string };

export type CaseRecordView = {
  updatedAt: string | null;
  court: { name: string; department: string | null; signature: string | null; source: CaseCourt["zrodlo"] } | null;
  parties: Array<{
    name: string;
    kind: "OSOBA" | "PODMIOT";
    roles: string[];
    sources: RecordViewSource[];
    // A witness (user 2026-12-21): kind, who the person is, tie to the parties, who calls the person,
    // and what the person said (the statements the register gives to that person).
    witness?: { types: string[]; traits: string[]; relation: string[]; calledBy: string[]; statements: Array<{ text: string; source: RecordViewSource }> };
  }>;
  facts: Array<{ kind: "KWOTA" | "TWIERDZENIE" | "USTALENIE" | "ZEZNANIE" | "WYJASNIENIA"; speaker: string; text: string; source: RecordViewSource }>;
  events: Array<{ date: string; text: string; source: RecordViewSource }>;
  chronology: { updatedAt: string; text: string } | null;
  matrices: Array<{
    kind: "ZEZNANIA" | "DOKUMENTY";
    at: string;
    rows: Array<{ topic: string; attribute: string; differs: boolean; inRecord: boolean; settle: string[]; cells: Array<{ record: string; values: string[] }> }>;
  }>;
  // The court analysis's matrices (analysis-matrices.ts): fact-norm (Pass II) and strategic.
  analysisMatrices: Array<{ kind: AnalysisMatrix["kind"]; at: string; columns: string[]; rows: string[][]; notes: Array<{ label: string; text: string }> }>;
  // The dependency matrix of each agreement (contract-graph.ts): its points and the relations between them.
  contracts: Array<{
    documentId: string;
    label: string;
    at: string;
    parties: string[];
    points: Array<{
      unit: string;
      bound: string[];
      favour: string[];
      kinds: string[];
      topics: string[];
      text: string;
      dependsOn: string[];
      affects: string[];
      // instead: what applies in place of the term, where the statute replaces it.
      flags: Array<{ level: FlagLevel; reason: string; instead: string | null; basis: RecordBasis[]; register: RecordRegisterEntry[] }>;
    }>;
    relations: Array<{ from: string; relation: string; to: string; note: string }>;
    // The kind of the agreement and its parties, the rule of that kind and the provisions that define it.
    // statutory: the rules a term of this kind of agreement cannot fall short of (contract-statutory.ts).
    kind: { subject: string; type: string; dwelling: boolean; module: string; regime: string; provisions: RecordBasis[]; statutory: Array<{ topic: string; rule: string; instead: string; basis: RecordBasis[] }> };
  }>;
  reidentified: boolean;
};

// A provision a mark points to: its name and its wording from the local ELI copy (null when the copy lacks it).
export type RecordBasis = { citation: string; wording: string | null; source: string | null };
export type RecordRegisterEntry = { signature: string | null; date: string | null; text: string; url: string | null };

type MemoryPart = {
  register?: CaseRegister;
  factMatrices?: Record<string, { at: string; value: unknown }>;
  chronology?: { text: string; updatedAt: string };
  court?: CaseCourt;
  analysisMatrices?: AnalysisMatrix[];
};

const ROWS_PER_MATRIX = 300;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function contractView(entry: { at: string; value: unknown }, restore: (documentId: string, text: string) => string): CaseRecordView["contracts"][number] | null {
  const value = entry.value as Record<string, unknown> | null;
  if (!value || value.kind !== "CONTRACT_GRAPH" || typeof value.documentId !== "string") return null;
  const documentId = value.documentId;
  const points = (Array.isArray(value.nodes) ? value.nodes : [])
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && typeof (item as Record<string, unknown>).unit === "string")
    .map((item) => ({ unit: text(item.unit), bound: strings(item.bound), favour: strings(item.favour), kinds: strings(item.kinds), topics: strings(item.topics), text: restore(documentId, text(item.text)) }));
  const relations = (Array.isArray(value.edges) ? value.edges : [])
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && typeof (item as Record<string, unknown>).relation === "string")
    .map((item) => ({ from: text(item.from), relation: text(item.relation), to: text(item.to), note: restore(documentId, text(item.note)) }));
  if (!points.length) return null;
  const graph = { nodes: points.map((point) => ({ ...point, references: [] }) as unknown as ContractNode), edges: relations as never };
  const citation = (item: Partial<FlagBasis>) => `art. ${text(item.article)}${item.unit ? ` ${item.unit}` : ""} ${ACT_NAMES[item.act as FlagBasis["act"]] ?? ""}`.trim();
  const basisOf = (value: unknown): RecordBasis[] =>
    (Array.isArray(value) ? value : [])
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({ citation: citation(item as Partial<FlagBasis>), wording: typeof item.wording === "string" ? item.wording : null, source: typeof item.source === "string" ? item.source : null }));
  // The kind and the marks as the turn kept them (with the wording of the provisions and the UOKiK
  // register); an older entry gets them read again from the graph, without the wording.
  const keptKind = value.contractKind as Record<string, unknown> | undefined;
  const kind = keptKind && typeof keptKind.subject === "string" && typeof keptKind.type === "string"
    ? ({ companies: [], businesses: [], ...keptKind } as unknown as ReturnType<typeof contractKind>)
    : contractKind(points.map((point) => `${point.unit}. ${point.text}`).join("\n"), strings(value.parties));
  const keptFlags = Array.isArray(value.flags) ? (value.flags as Array<Record<string, unknown>>) : null;
  // An entry kept before the marks were stored: the year's amounts are not looked up here, so a
  // comparison with the minimum wage stays open (settleStatutoryCheck with no regulation).
  const computed = () =>
    contractFlags({ ...graph, year: typeof value.year === "number" ? value.year : null }, kind)
      .map((flag) => settleStatutoryCheck({ ...flag, instead: flag.instead ?? "" }, null))
      .filter((flag): flag is NonNullable<typeof flag> => flag !== null) as unknown as Array<Record<string, unknown>>;
  const flags = (keptFlags ?? computed()).map((flag) => ({
    unit: text(flag.unit),
    level: flag.level as FlagLevel,
    reason: restore(documentId, text(flag.reason)),
    instead: typeof flag.instead === "string" && flag.instead ? flag.instead : null,
    basis: basisOf(flag.basis),
    register: (Array.isArray(flag.register) ? (flag.register as unknown[]) : []).filter((item): item is RecordRegisterEntry => Boolean(item) && typeof (item as RecordRegisterEntry).text === "string")
  }));
  const dependencies = contractDependencies(graph);
  return {
    documentId,
    label: text(value.label) || documentId,
    at: entry.at,
    parties: strings(value.parties),
    points: points.map((point) => ({
      ...point,
      dependsOn: dependencies.get(point.unit)?.dependsOn ?? [],
      affects: dependencies.get(point.unit)?.affects ?? [],
      flags: flags.filter((flag) => flag.unit === point.unit).map(({ level, reason, instead, basis, register }) => ({ level, reason, instead, basis, register }))
    })),
    relations,
    kind: {
      subject: SUBJECT_LABELS[kind.subject] ?? text(kind.subject),
      type: CONTRACT_TYPE_LABELS[kind.type] ?? text(kind.type),
      dwelling: kind.dwelling === true,
      module: SUBJECT_MODULES[kind.subject] ?? "",
      regime: typeof keptKind?.regime === "string" ? keptKind.regime : contractRegime(kind),
      provisions: keptKind && Array.isArray(keptKind.provisions) ? basisOf(keptKind.provisions) : basisOf(subjectProvisions(kind)),
      statutory:
        keptKind && Array.isArray(keptKind.statutory)
          ? (keptKind.statutory as Array<Record<string, unknown>>).map((rule) => ({ topic: text(rule.topic), rule: text(rule.rule), instead: text(rule.instead), basis: basisOf(rule.basis) }))
          : statutoryCatalogue(kind).map((rule) => ({ topic: rule.topic, rule: rule.rule, instead: rule.instead, basis: basisOf(rule.basis) }))
    }
  };
}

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

const LEGAL_FORM = /[\s,]+(sp\.?\s*z\s*o\.?\s*o\.?(?:\s*sp\.?\s*k\.?)?|spółka\s+z\s+ograniczoną\s+odpowiedzialnością|p\.?\s*s\.?\s*a\.?|s\.?\s*k\.?\s*a\.?|s\.\s*a\.?|SA|spółka\s+akcyjna|sp\.?\s*[jkp]\.?|spółka\s+(?:jawna|komandytowa|partnerska))$/iu;

/** One company the documents name with and without its legal form ("Beta", "Beta S.A.") is one party; two
 * companies of one name and different forms stay apart, and so does a person (test 2026-12-22). */
function withoutDoubledCompanies(parties: CaseRecordView["parties"]): CaseRecordView["parties"] {
  const read = parties.map((party) => {
    const form = LEGAL_FORM.exec(party.name);
    const bare = (form ? party.name.slice(0, form.index) : party.name).trim().toLocaleLowerCase("pl");
    return { party: form && party.kind === "OSOBA" && !party.witness ? { ...party, kind: "PODMIOT" as const } : party, form: form ? form[1]!.replace(/[\s.]+/gu, "").toLocaleLowerCase("pl") : null, bare };
  });
  const kept: typeof read = [];
  for (const item of read) {
    const same = item.party.kind === "PODMIOT" ? kept.filter((other) => other.party.kind === "PODMIOT" && other.bare === item.bare) : [];
    // A bare name between two forms is neither of them.
    const forms = new Set(read.filter((other) => other.party.kind === "PODMIOT" && other.bare === item.bare && other.form).map((other) => other.form));
    const match = forms.size <= 1 ? same[0] : same.find((other) => other.form === item.form);
    if (!match || item.bare.startsWith("[")) {
      kept.push(item);
      continue;
    }
    const sources = [...match.party.sources, ...item.party.sources.filter((source) => !match.party.sources.some((other) => other.documentId === source.documentId))];
    match.party = { ...match.party, name: match.form ? match.party.name : item.party.name, roles: [...new Set([...match.party.roles, ...item.party.roles])], sources };
    match.form ??= item.form;
  }
  return kept.map((item) => item.party);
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
  const contracts = Object.entries(memory.factMatrices ?? {})
    .filter(([key]) => key.startsWith("contract:"))
    .flatMap(([, entry]) => contractView(entry, restore) ?? [])
    .sort((a, b) => b.at.localeCompare(a.at));
  // A document added to the case gives a new matrix of all of them: the older one of the same documents is not
  // shown beside it (test 2026-12-22).
  const documentMatrices = Object.entries(memory.factMatrices ?? {})
    .filter(([key]) => key.startsWith("documents:"))
    .map(([key, entry]) => ({ key, at: entry.at, ids: new Set(describedFacts(entry.value).map((fact) => fact.documentId)) }))
    .filter((item) => item.ids.size > 0)
    .sort((a, b) => b.at.localeCompare(a.at));
  const superseded = new Set(documentMatrices.filter((item, index) => documentMatrices.slice(0, index).some((newer) => [...item.ids].every((id) => newer.ids.has(id)))).map((item) => item.key));
  const matrices = Object.entries(memory.factMatrices ?? {})
    .filter(([key]) => !key.startsWith("contract:") && !superseded.has(key))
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
            settle: [...new Set(row.cells.flatMap((cell) => cell.facts.flatMap((fact) => (fact.settle ? [fact.settle] : []))))],
            // A record named by its document (no heading to name it by): the document's label.
            cells: row.cells.map((cell) => ({ record: register?.documents[cell.record]?.label ?? cell.record, values: [...new Set(cell.facts.map((fact) => fact.value))] }))
          }))
      };
    })
    .filter((matrix) => matrix.rows.length > 0)
    .sort((a, b) => b.at.localeCompare(a.at));
  const witnessView = (item: CaseRegister["participants"][number]) => {
    const pick = (aspect: string) => [...new Set((item.witness ?? []).filter((note) => note.aspect === aspect).map((note) => restore(note.documentId, note.text)))];
    // The person's own statements: the register marks the speaker of a multi-witness record by symbol,
    // and a record hearing only this person by its role.
    // Another witness only named in that record ("Policję wezwał [PII]") does not take the statements: the heard
    // one is the person the record's heading describes (age, occupation, caution) (test 2026-12-21).
    const heard = (documentId: string) => {
      const witnesses = (register?.participants ?? []).filter((other) => other.roles.includes("świadek") && other.sources.some((source) => source.documentId === documentId));
      if (witnesses.length <= 1) return witnesses[0]?.symbol ?? null;
      const described = witnesses.filter((other) => (other.witness ?? []).some((note) => note.documentId === documentId && note.aspect === "CECHA"));
      return described.length === 1 ? described[0]!.symbol : null;
    };
    const own = (register?.facts ?? []).filter((fact) => fact.kind === "ZEZNANIE" && (fact.speaker.includes(item.symbol)
      || (/^(?:świadek|pokrzywdzony)\b(?!\s*\[)/u.test(fact.speaker) && item.sources.some((source) => source.documentId === fact.documentId)
        && heard(fact.documentId) === item.symbol)));
    return {
      types: pick("TYP"),
      traits: pick("CECHA"),
      relation: pick("STOSUNEK"),
      calledBy: pick("POWOLUJE"),
      statements: own.slice(0, 8).map((fact) => ({ text: restore(fact.documentId, fact.text), source: label(fact.documentId) }))
    };
  };
  const court = memory.court;
  return {
    updatedAt: register?.updatedAt ?? null,
    court: court
      ? { name: court.nazwa, department: court.wydzial ?? null, signature: court.sygnatura ?? null, source: court.zrodlo }
      : null,
    parties: withoutDoubledCompanies((register?.participants ?? []).map((item) => ({
      name: participantLabel(item.sources[0] ? restore(item.sources[0].documentId, item.symbol) : item.symbol),
      kind: item.kind,
      roles: [...item.roles],
      sources: sources(item.sources),
      ...(item.witness?.length || item.roles.includes("świadek") ? { witness: witnessView(item) } : {})
    }))),
    facts: (register?.facts ?? []).map((item) => ({
      kind: item.kind,
      speaker: restore(item.documentId, item.speaker),
      text: restore(item.documentId, item.text),
      source: label(item.documentId)
    })),
    events: (register?.events ?? []).map((item) => ({ date: item.date, text: restore(item.documentId, item.text), source: label(item.documentId) })),
    chronology: memory.chronology ? { updatedAt: memory.chronology.updatedAt, text: restore("", chronologyText(memory.chronology.text)) } : null,
    matrices,
    analysisMatrices: (memory.analysisMatrices ?? [])
      .map((matrix) => ({
        kind: matrix.kind,
        at: matrix.at,
        columns: matrix.columns.map((cell) => restore("", cell)),
        rows: matrix.rows.map((row) => row.map((cell) => restore("", cell))),
        notes: matrix.notes.map((note) => ({ label: note.label, text: restore("", note.text) }))
      }))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "FAKT_NORMA" ? -1 : 1)),
    contracts,
    reidentified
  };
}
