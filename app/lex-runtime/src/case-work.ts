// Work done in the case (case memory): what later turns, in any thread, start from instead of
// doing it again, and what is still open. Recorded by the application from the turn itself
// (pages read, a chronology kept, a workflow completed), not from the model's own words.

import { mergeRanges, missingPages, type DocumentCoverage, type PageRange } from "./document-coverage.js";

export type CaseWorkItem = {
  key: string;
  // OPEN_ISSUE: a point left for later ("do weryfikacji w źródle", "do zbadania"), kept
  // with its label so a later turn (and an API model, which keeps nothing) takes it up.
  // FILE: a document file the application generated in the case (its name and format).
  // CORRECTION: a fact the user corrected ("to ta sama firma, błąd OCR"), in the user's words.
  // INTERJECTION: information or an instruction the user put between a workflow's steps (workflow-interjection.ts).
  kind: "DOCUMENT_ANALYSIS" | "CHRONOLOGY" | "WORKFLOW" | "OPEN_ISSUE" | "FILE" | "CORRECTION" | "INTERJECTION";
  label: string;
  status: "DONE" | "OPEN";
  at: string;
  skill?: string;
  documentId?: string;
  totalPages?: number;
  pages?: PageRange[];
};

export const MAX_CASE_WORK = 60;
// The user's binding commands and corrections whole (an interjection has up to 1 500 characters): cut at
// 300 the later steps lost the rest of the command once the conversation was trimmed.
export const MAX_WORK_LABEL = 1_700;

export function validCaseWork(value: unknown): CaseWorkItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_CASE_WORK) return null;
  const items: CaseWorkItem[] = [];
  for (const raw of value) {
    const item = raw as Partial<CaseWorkItem> | null;
    if (
      !item ||
      typeof item.key !== "string" || item.key.length > 200 ||
      !["DOCUMENT_ANALYSIS", "CHRONOLOGY", "WORKFLOW", "OPEN_ISSUE", "FILE", "CORRECTION", "INTERJECTION"].includes(String(item.kind)) ||
      typeof item.label !== "string" || item.label.length > MAX_WORK_LABEL ||
      (item.status !== "DONE" && item.status !== "OPEN") ||
      typeof item.at !== "string" || Number.isNaN(Date.parse(item.at)) ||
      (item.skill !== undefined && (typeof item.skill !== "string" || item.skill.length > 100)) ||
      (item.documentId !== undefined && !/^doc_[a-f0-9]{24}$/.test(String(item.documentId))) ||
      (item.totalPages !== undefined && (!Number.isInteger(item.totalPages) || item.totalPages < 1)) ||
      (item.pages !== undefined &&
        (!Array.isArray(item.pages) || item.pages.length > 500 ||
          !item.pages.every((range) => Array.isArray(range) && range.length === 2 && range.every((page) => Number.isInteger(page) && page >= 1))))
    ) {
      return null;
    }
    items.push({ ...(item as CaseWorkItem), ...(item.pages ? { pages: item.pages.map(([a, b]) => [a, b] as PageRange) } : {}) });
  }
  return items;
}

// Parts of one document a message may select.
const MAX_SELECTED_CHUNKS = 32;

/** Documents whose analysis is open and which the message does not carry: attached to the workflow's next step. */
export function unfinishedDocumentSelections(
  items: readonly CaseWorkItem[],
  documents: ReadonlyArray<{ documentId: string; chunks: number }>,
  carried: ReadonlySet<string>
): Array<{ documentId: string; chunkIndices: number[] }> {
  return items.flatMap((item) => {
    const document = item.kind === "DOCUMENT_ANALYSIS" && item.status === "OPEN" ? documents.find((entry) => entry.documentId === item.documentId) : undefined;
    if (!document || document.chunks < 1 || carried.has(document.documentId)) return [];
    return [{ documentId: document.documentId, chunkIndices: Array.from({ length: Math.min(MAX_SELECTED_CHUNKS, document.chunks) }, (_, at) => at + 1) }];
  });
}

const WORKFLOW_LABEL: Record<string, string> = {
  COURT_ANALYSIS_V1: "analiza sądowa (wszystkie etapy)",
  CONTRACT_ANALYSIS_V1: "analiza / redakcja umowy (wszystkie etapy)",
  CHRONOLOGY_V1: "chronologia sprawy (wszystkie etapy)",
  EVIDENCE_ANALYSIS_V1: "analiza dowodów (wszystkie etapy)",
  WITNESS_QUESTIONING_V1: "przygotowanie przesłuchania (wszystkie etapy)",
  PROCESS_PLEADING_V1: "pismo procesowe ze statusem FINAL"
};

/** The register after a turn: documents analysed (pages summed up), a chronology, a workflow done. */
export function recordCaseWork(
  previous: readonly CaseWorkItem[],
  turn: {
    now: string;
    skill?: string;
    documentAnalysis?: boolean;
    coverage?: readonly DocumentCoverage[];
    chronologySaved?: boolean;
    completedWorkflows?: readonly string[];
    // Facts the user corrected (their words).
    corrections?: readonly string[];
    // Interjections between a workflow's steps (their register line).
    interjections?: readonly string[];
    // Files generated in the case (artifacts/generate).
    files?: ReadonlyArray<{ artifactId: string; filename: string; draft?: boolean }>;
    // Points left open in this turn and points this turn settled (by issueKey).
    openIssues?: ReadonlyArray<{ key: string; label: string }>;
    resolvedIssues?: readonly string[];
    // The answer listed the case's gaps anew: an earlier gap it no longer lists is filled.
    gapsListed?: boolean;
  }
): CaseWorkItem[] {
  const items = new Map(previous.map((item) => [item.key, { ...item }]));
  if (turn.documentAnalysis) {
    for (const entry of turn.coverage ?? []) {
      const key = `DOCUMENT_ANALYSIS:${entry.documentId}`;
      const earlier = items.get(key);
      const totalPages = Math.max(entry.totalPages, earlier?.totalPages ?? 0);
      const pages = mergeRanges([...(earlier?.pages ?? []), ...entry.pages]);
      items.set(key, {
        key,
        kind: "DOCUMENT_ANALYSIS",
        label: entry.title ?? earlier?.label ?? entry.documentId,
        status: missingPages(totalPages, pages).length ? "OPEN" : "DONE",
        at: turn.now,
        ...(turn.skill ? { skill: turn.skill } : earlier?.skill ? { skill: earlier.skill } : {}),
        documentId: entry.documentId,
        totalPages,
        pages
      });
    }
  }
  if (turn.chronologySaved) {
    items.set("CHRONOLOGY", { key: "CHRONOLOGY", kind: "CHRONOLOGY", label: "chronologia sprawy (oś czasu w pamięci sprawy)", status: "DONE", at: turn.now });
  }
  for (const correction of turn.corrections ?? []) {
    const key = `CORRECTION:${issueKey(correction)}`.slice(0, 200);
    items.set(key, { key, kind: "CORRECTION", label: correction.slice(0, MAX_WORK_LABEL), status: "DONE", at: turn.now });
  }
  for (const interjection of turn.interjections ?? []) {
    const key = `INTERJECTION:${issueKey(interjection)}`.slice(0, 200);
    items.set(key, { key, kind: "INTERJECTION", label: interjection.slice(0, MAX_WORK_LABEL), status: "DONE", at: turn.now });
  }
  for (const file of turn.files ?? []) {
    const key = `FILE:${file.artifactId}`;
    items.set(key, { key, kind: "FILE", label: `plik „${file.filename}”${file.draft ? " (projekt)" : ""}`.slice(0, 300), status: "DONE", at: turn.now });
  }
  for (const workflow of turn.completedWorkflows ?? []) {
    const key = `WORKFLOW:${workflow}`;
    if (!items.has(key)) items.set(key, { key, kind: "WORKFLOW", label: WORKFLOW_LABEL[workflow] ?? workflow, status: "DONE", at: turn.now });
  }
  if (turn.gapsListed) {
    const listed = new Set((turn.openIssues ?? []).map((issue) => `ISSUE:${issue.key}`));
    for (const [key, item] of items) {
      if (key.startsWith("ISSUE:brak:") && item.status === "OPEN" && !listed.has(key)) items.set(key, { ...item, status: "DONE", at: turn.now });
    }
  }
  for (const issue of turn.openIssues ?? []) {
    const key = `ISSUE:${issue.key}`;
    items.set(key, { key, kind: "OPEN_ISSUE", label: issue.label.slice(0, 300), status: "OPEN", at: turn.now, ...(turn.skill ? { skill: turn.skill } : {}) });
  }
  for (const resolved of turn.resolvedIssues ?? []) {
    const key = `ISSUE:${resolved}`;
    const item = items.get(key);
    if (item?.status === "OPEN") items.set(key, { ...item, status: "DONE", at: turn.now });
  }
  // Open work first, then the newest; the register stays bounded. The user's binding commands and
  // corrections (the newest MAX_BINDING) are kept before the rest: as closed items they sorted last
  // and were the first to go when the register was full.
  const sorted = [...items.values()].sort((a, b) => (a.status === b.status ? b.at.localeCompare(a.at) : a.status === "OPEN" ? -1 : 1));
  const binding = new Set(sorted.filter(isBinding).slice(0, MAX_BINDING));
  const rest = sorted.filter((item) => !binding.has(item)).slice(0, MAX_CASE_WORK - binding.size);
  const kept = new Set([...binding, ...rest]);
  return sorted.filter((item) => kept.has(item));
}

// The user's corrections and commands (interjections, step remarks, corrections of closed steps): binding.
const MAX_BINDING = 20;
function isBinding(item: CaseWorkItem): boolean {
  return item.kind === "CORRECTION" || item.kind === "INTERJECTION";
}

const pages = (ranges: readonly PageRange[]) => ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");

/** One line per item for the next turns and the case memory view. */
export function caseWorkLine(item: CaseWorkItem): string {
  const date = item.at.slice(0, 10);
  if (item.kind === "DOCUMENT_ANALYSIS" && item.totalPages) {
    return item.status === "DONE"
      ? `ZAMKNIĘTE: analiza dokumentu „${item.label}” w całości (${item.totalPages} s.)${item.skill ? `, ${item.skill}` : ""}, ${date}`
      : `OTWARTE: analiza dokumentu „${item.label}” — przeczytane s. ${pages(item.pages ?? [])} z ${item.totalPages}, brakuje s. ${pages(missingPages(item.totalPages, item.pages ?? []))}`;
  }
  if (item.kind === "CORRECTION") return `KOREKTA UŻYTKOWNIKA (obowiązuje): „${item.label}”, ${date}`;
  if (item.kind === "INTERJECTION") return `WTRĄCENIE UŻYTKOWNIKA (obowiązuje w dalszych krokach): ${item.label}, ${date}`;
  return `${item.status === "DONE" ? "ZAMKNIĘTE" : "OTWARTE"}: ${item.label}, ${date}`;
}

/** The register for a later turn: use the results, do not repeat closed work, finish the open. */
export function caseWorkBlock(items: readonly CaseWorkItem[]): string | null {
  if (!items.length) return null;
  // The user's commands and corrections first and always whole: binding in every later step, also after
  // the conversation is trimmed (in the chat they are lost then).
  const binding = items.filter(isBinding).slice(0, MAX_BINDING);
  const work = items.filter((item) => !isBinding(item)).slice(0, 30);
  return [
    ...(binding.length
      ? [
          "[Polecenia i korekty użytkownika w tej sprawie (rejestr aplikacji) — obowiązują w każdym dalszym kroku, odpowiedzi i piśmie, także gdy wcześniejsza część rozmowy została skrócona; przy sprzeczności późniejsze zastępuje wcześniejsze:]",
          ...binding.map((item) => `- ${caseWorkLine(item)}`),
          "[Koniec poleceń]"
        ]
      : []),
    ...(work.length
      ? [
          "[Prace wykonane wcześniej w tej sprawie (rejestr aplikacji). Korzystaj z ich wyników z rozmowy i pamięci sprawy, nie wykonuj ich od nowa; prace OTWARTE dokończ, gdy prośba ich dotyczy; kwestie OTWARTE (do weryfikacji, do zbadania) rozstrzygnij w źródle, zanim oprzesz na nich odpowiedź albo pismo:]",
          ...work.map((item) => `- ${caseWorkLine(item)}`),
          "[Koniec rejestru prac]"
        ]
      : [])
  ].join("\n");
}

/** The key of an open point: its text, normalized (the same provision in any spelling). */
export function issueKey(text: string): string {
  return text.toLocaleLowerCase("pl").replace(/\s+/gu, " ").replace(/[„”"]/gu, "").trim().slice(0, 160);
}

/**
 * The points a turn left open and those it settled, from the application's own records:
 * references the verification could not confirm (do weryfikacji w źródle), a step the
 * answer announced but did not do (do zbadania); a reference verified later closes its point.
 */
export function turnIssues(result: {
  blockedReferences?: ReadonlyArray<{ claim: string; status: string }>;
  evidence?: ReadonlyArray<{ claim: string; status: string }>;
  announcedStep?: string | null;
  answer?: string;
}): { open: Array<{ key: string; label: string }>; resolved: string[]; gapsListed: boolean } {
  const open = new Map<string, string>();
  const gaps = answerGaps(result.answer ?? "");
  for (const gap of gaps ?? []) open.set(issueKey(`brak:${gap}`), `brak (do uzupełnienia): ${gap}`);
  for (const reference of result.blockedReferences ?? []) {
    if (/UNVERIFIED|NOT_FOUND|AMBIGUOUS/u.test(reference.status)) open.set(issueKey(reference.claim), `do weryfikacji w źródle: ${reference.claim}`);
  }
  for (const record of result.evidence ?? []) {
    // Only what the answer says: an article it read and dropped came back as "czwarta pozycja na liście otwartych nie
    // dotyczy żadnej tezy tej analizy" (live lease 2026-12-30).
    const unit = /art\.\s*\d+\p{L}{0,3}/iu.exec(record.claim)?.[0].replace(/\s+/gu, " ").toLowerCase();
    if (unit && result.answer && !new RegExp(`${unit.replace(".", "\\.")}(?![\\p{L}\\d])`, "iu").test(result.answer.replace(/\s+/gu, " "))) continue;
    if (record.status === "UNVERIFIED") open.set(issueKey(record.claim), `do weryfikacji w źródle: ${record.claim}`);
  }
  if (result.announcedStep) open.set(issueKey(`krok:${result.announcedStep}`), `do zbadania (zapowiedziane, niewykonane): ${result.announcedStep}`);
  const resolved = (result.evidence ?? [])
    .filter((record) => record.status === "VERIFIED" || record.status === "SUPPORTED")
    .map((record) => issueKey(record.claim))
    .filter((key) => !open.has(key));
  return { open: [...open].map(([key, label]) => ({ key, label })), resolved, gapsListed: gaps !== null };
}

const GAP_HEADING = /^\s*(?:#{1,4}\s*)?(?:\*\*)?\s*(?:[IVX]+\.\s*|\d+\.\s*)?(?:DANE DO UZUPEŁNIENIA|BRAKI(?: DANYCH| W DOKUMENTACJI)?|BRAKUJĄCE DANE|INFORMACJE DO UZUPEŁNIENIA)\b[^\n]*$/imu;
const GAP_LINE = /^\s*(?:[-*•–]|\d{1,2}[.)])\s+(\S.*)$/u;

/**
 * The gaps an answer lists (its DANE DO UZUPEŁNIENIA / BRAKI section, one per item), null when
 * it has no such section (the gaps of earlier turns stay as they were).
 */
export function answerGaps(answer: string): string[] | null {
  const lines = answer.replace(/\r\n?/gu, "\n").split("\n");
  const start = lines.findIndex((line) => GAP_HEADING.test(line));
  if (start < 0) return null;
  const gaps: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) {
      if (gaps.length) break;
      continue;
    }
    const item = GAP_LINE.exec(line);
    if (!item) break;
    const text = item[1]!.replace(/\*\*/gu, "").replace(/\s+/gu, " ").trim();
    if (text && !/^(?:brak|nie ma|—|-)\.?$/iu.test(text)) gaps.push(text.slice(0, 200));
    if (gaps.length >= 15) break;
  }
  return gaps;
}
