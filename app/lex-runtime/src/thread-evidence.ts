import type { LegalActDescriptor } from "./legal-act-resolver.js";
import type { TemporalFreshnessResult } from "./temporal-source-freshness.js";
import { FinalizationGate } from "./finalization-gate.js";
import { caseFileKey, type VerificationLedger, type VerificationRecord } from "./verification-ledger.js";
import { mandatoryPathPrompt, type MandatoryPathReport } from "./mandatory-path.js";
import type { QueryMode } from "./query-mode.js";
import { figuresPrompt, mergeFigures, validFigures, type ThreadFigure } from "./thread-figures.js";

/**
 * Evidence memory of a matter's thread: provisions verified in earlier
 * messages (with the consolidated text they were checked against), skills
 * read and sources used. Stored by the runtime in the encrypted case
 * workspace, never taken from the client.
 */
export type ThreadEvidence = {
  schemaVersion: 1;
  updatedAt: string;
  provisions: VerificationRecord[];
  skills: string[];
  sources: Array<{ claim: string; status: string; url: string; fetchedAt: string }>;
  // Rulings found in an official database in this thread, with their records.
  rulings?: VerificationRecord[];
  // Mode of the matter decided at the entry (kept when a later question is ambiguous).
  mode?: QueryMode;
  // The register of the last answer's mandatory path.
  lastPath?: { at: string; report: MandatoryPathReport };
  // Hashes of real values restored into answers (privacy/example-data.ts).
  realValueHashes?: string[];
  // Signatures the case's materials name (another proceeding): marked "z materiałów sprawy",
  // also in a file rendered later from the thread (live case: the export blocked them).
  caseReferences?: string[];
  // Courts and rates the thread's tools already gave: every step of a pleading asked for them again.
  lookups?: ThreadLookup[];
  // Sums and rates the answers wrote or marked, with the outcome of their check, and the letter's empty fields.
  figures?: ThreadFigure[];
  openFields?: string[];
};

export type ThreadLookup = { what: string; result: string; at: string; courts?: string[] };

const MAX_LOOKUPS = 12;
const MAX_LOOKUP_CHARS = 1_500;

/** The courts a court_for_address result names. */
export function courtsInResult(content: string): string[] {
  try {
    const found = JSON.parse(content) as Record<string, { nazwa?: unknown; alternatives?: Array<{ nazwa?: unknown }> } | undefined>;
    return [found.sr?.nazwa, found.so?.nazwa, found.sa?.nazwa, ...(found.kind?.alternatives ?? []).map((court) => court.nazwa)].filter((name): name is string => typeof name === "string" && name.length > 0);
  } catch {
    return [];
  }
}

/**
 * What a turn's tool calls settled for the whole matter: the court of an address (its result holds no
 * address), a dated NBP rate and a registry that did not answer. A registry's record is not kept: it
 * names persons.
 */
export function threadLookup(name: string, input: Record<string, unknown>, content: string, failed: boolean, at: string, courts: string[] = []): ThreadLookup | null {
  if (name === "court_for_address") {
    if (failed || !courts.length) return null;
    const address = String(input.address ?? "").match(/\[(?:LMPII:D\d{2}|PII):[A-Z_]+:\d{4}(?:\|[A-Z]{2,4})?\]/gu)?.join(" ") ?? "";
    const kind = [input.kind, input.basis].filter((part) => typeof part === "string" && part).join(", ");
    return { what: `court_for_address(${address || "adres strony"}${kind ? `; ${kind}` : ""})`, result: content.slice(0, MAX_LOOKUP_CHARS), at, courts };
  }
  const source = String(input.source ?? input.sourceId ?? "");
  const asked = [input.query, input.documentId, input.dateTo].filter((part) => typeof part === "string" && part).join(", ");
  if (source === "nbp" && !failed && /\d,\d|\d\.\d/u.test(content)) return { what: `kurs NBP (${asked})`, result: content.replace(/\s+/gu, " ").slice(0, MAX_LOOKUP_CHARS), at };
  if (failed && ["krs", "ceidg", "wl"].includes(source)) return { what: `rejestr ${source} (${asked})`, result: "bez wyniku: rejestr nie odpowiedział albo nie znalazł wpisu", at };
  return null;
}

const MAX_CASE_REFERENCES = 200;

const MAX_REAL_VALUE_HASHES = 4_000;

const MAX_PROVISIONS = 160;
const MAX_SKILLS = 40;
const MAX_SOURCES = 60;
const MAX_RULINGS = 60;
const MAX_ACT_CHECKS = 12;

// A provision may be reused only when it was checked against the current
// consolidated text of a known act (not a substitute source, not historical).
export function reusableProvision(record: VerificationRecord): boolean {
  return (
    record.kind === "statute" &&
    record.status === "VERIFIED" &&
    (record.temporalMode ?? "CURRENT") === "CURRENT" &&
    record.temporalFreshnessStatus === "CURRENT" &&
    Boolean(record.currentEli) &&
    Boolean(record.actDescriptor?.baseEli) &&
    !record.substituteFor &&
    !record.officialAnchor &&
    Boolean(record.sourceUrl)
  );
}

/** A ruling an official database gave: it does not change, so its verification holds for the whole thread. */
const reusableRuling = (record: VerificationRecord): boolean =>
  record.kind === "case" && record.status === "VERIFIED" && Boolean(record.sourceUrl) && !record.substituteFor && !record.officialAnchor && JSON.stringify(record).length <= 20_000;

const claimKey = (claim: string): string => claim.replace(/\s+/g, " ").trim().toLowerCase();

/** Previous evidence updated with one answer's records; newest wins per claim. */
export function mergeThreadEvidence(
  previous: ThreadEvidence | null,
  records: VerificationRecord[],
  skills: string[],
  now: string,
  turn: { mode?: QueryMode; path?: MandatoryPathReport; realValueHashes?: string[]; caseReferences?: string[]; lookups?: ThreadLookup[]; figures?: ThreadFigure[]; openFields?: string[] } = {}
): ThreadEvidence {
  const provisions = new Map<string, VerificationRecord>();
  for (const record of [...(previous?.provisions ?? []), ...records.filter(reusableProvision)]) {
    const key = claimKey(record.claim);
    provisions.delete(key);
    provisions.set(key, { ...record });
  }
  const sources = new Map<string, ThreadEvidence["sources"][number]>();
  for (const source of [
    ...(previous?.sources ?? []),
    ...records
      .filter((record) => record.kind !== "statute" && record.sourceUrl)
      .map((record) => ({ claim: record.claim, status: record.status, url: record.sourceUrl!, fetchedAt: record.fetchedAt }))
  ]) {
    sources.delete(claimKey(source.claim));
    sources.set(claimKey(source.claim), source);
  }
  const rulings = new Map<string, VerificationRecord>();
  for (const record of [...(previous?.rulings ?? []), ...records.filter(reusableRuling)]) {
    rulings.delete(claimKey(record.claim));
    rulings.set(claimKey(record.claim), { ...record });
  }
  const lookups = new Map<string, ThreadLookup>();
  for (const lookup of [...(previous?.lookups ?? []), ...(turn.lookups ?? [])]) {
    lookups.delete(lookup.what);
    lookups.set(lookup.what, lookup);
  }
  const figures = mergeFigures(previous?.figures ?? [], turn.figures ?? []);
  // An answer without a letter leaves the fields of the last one open.
  const fields = turn.openFields ?? previous?.openFields ?? [];
  return {
    schemaVersion: 1,
    updatedAt: now,
    provisions: [...provisions.values()].slice(-MAX_PROVISIONS),
    skills: [...new Set([...(previous?.skills ?? []), ...skills])].slice(-MAX_SKILLS),
    sources: [...sources.values()].slice(-MAX_SOURCES),
    ...(rulings.size ? { rulings: [...rulings.values()].slice(-MAX_RULINGS) } : {}),
    ...((turn.mode ?? previous?.mode) ? { mode: (turn.mode ?? previous?.mode)! } : {}),
    ...(turn.path ? { lastPath: { at: now, report: turn.path } } : previous?.lastPath ? { lastPath: previous.lastPath } : {}),
    realValueHashes: [...new Set([...(previous?.realValueHashes ?? []), ...(turn.realValueHashes ?? [])])].slice(-MAX_REAL_VALUE_HASHES),
    ...((previous?.caseReferences?.length || turn.caseReferences?.length)
      ? { caseReferences: [...new Set([...(previous?.caseReferences ?? []), ...(turn.caseReferences ?? [])])].slice(-MAX_CASE_REFERENCES) }
      : {}),
    ...(lookups.size ? { lookups: [...lookups.values()].slice(-MAX_LOOKUPS) } : {}),
    ...(figures.length ? { figures } : {}),
    ...(fields.length ? { openFields: [...fields] } : {})
  };
}

export function validThreadEvidence(value: unknown): ThreadEvidence | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ThreadEvidence>;
  if (
    raw.schemaVersion !== 1 ||
    typeof raw.updatedAt !== "string" ||
    !Array.isArray(raw.provisions) ||
    !Array.isArray(raw.skills) ||
    !Array.isArray(raw.sources)
  ) {
    return null;
  }
  return {
    schemaVersion: 1,
    updatedAt: raw.updatedAt,
    provisions: raw.provisions.filter(
      (record): record is VerificationRecord =>
        Boolean(record) && typeof record.claim === "string" && typeof record.fetchedAt === "string" && reusableProvision(record)
    ),
    skills: raw.skills.filter((skill): skill is string => typeof skill === "string"),
    sources: raw.sources.filter(
      (source) => Boolean(source) && typeof source.claim === "string" && typeof source.url === "string"
    ),
    ...(Array.isArray(raw.rulings)
      ? { rulings: raw.rulings.filter((record): record is VerificationRecord => Boolean(record) && typeof record.claim === "string" && typeof record.fetchedAt === "string" && reusableRuling(record)).slice(-MAX_RULINGS) }
      : {}),
    ...(raw.mode === "LAIK" || raw.mode === "PRAWNIK" ? { mode: raw.mode } : {}),
    ...(raw.lastPath && typeof raw.lastPath.at === "string" && Array.isArray(raw.lastPath.report?.steps) ? { lastPath: raw.lastPath } : {}),
    ...(Array.isArray(raw.realValueHashes)
      ? { realValueHashes: raw.realValueHashes.filter((value): value is string => typeof value === "string" && /^[0-9a-f]{16}$/.test(value)) }
      : {}),
    ...(Array.isArray(raw.caseReferences)
      ? { caseReferences: raw.caseReferences.filter((value): value is string => typeof value === "string" && value.length <= 60).slice(-MAX_CASE_REFERENCES) }
      : {}),
    ...(Array.isArray(raw.lookups)
      ? { lookups: raw.lookups.filter((item): item is ThreadLookup => Boolean(item) && typeof item.what === "string" && typeof item.result === "string" && typeof item.at === "string").slice(-MAX_LOOKUPS) }
      : {}),
    ...(validFigures(raw.figures).length ? { figures: validFigures(raw.figures) } : {}),
    ...(Array.isArray(raw.openFields) && raw.openFields.length ? { openFields: raw.openFields.filter((field): field is string => typeof field === "string" && field.length <= 200).slice(0, 60) } : {})
  };
}

/**
 * Rulings the text cites that this turn's own lookup did not confirm and an earlier step of the thread did: the
 * session that writes the file asked the database again, got no answer and named two rulings read a few minutes
 * before "unverified" (live claims 2026-12-31, 2027-01-01). Added after the lookup, which still reads the texts.
 */
export function carriedRulings(evidence: ThreadEvidence | undefined, ledger: VerificationLedger, text: string): VerificationRecord[] {
  if (!evidence?.rulings?.length) return [];
  const open = new Set(
    new FinalizationGate().evaluate(text, ledger).findings
      .filter((finding) => finding.reference.kind === "case" && finding.record?.status !== "VERIFIED")
      .map((finding) => caseFileKey(finding.reference.claim))
  );
  return evidence.rulings.filter((record) => open.has(caseFileKey(record.caseSignature ?? record.claim))).map((record) => ({ ...record }));
}

export type ThreadEvidenceReuse = {
  // Records unchanged in ELI: added to this turn's ledger.
  reused: VerificationRecord[];
  // Consolidated text replaced or amendments after it.
  recheck: Array<{ claim: string; reason: string }>;
};

/**
 * One ELI check per act: a provision is reused only when the act's current
 * consolidated text is still the one it was verified against and no
 * amendment followed it.
 */
export async function revalidateThreadEvidence(
  evidence: ThreadEvidence,
  check: (act: LegalActDescriptor) => Promise<TemporalFreshnessResult>
): Promise<ThreadEvidenceReuse> {
  const byAct = new Map<string, VerificationRecord[]>();
  for (const record of evidence.provisions) {
    const base = record.actDescriptor!.baseEli;
    byAct.set(base, [...(byAct.get(base) ?? []), record]);
  }
  const reused: VerificationRecord[] = [];
  const recheck: ThreadEvidenceReuse["recheck"] = [];
  const acts = [...byAct.entries()];
  // Side by side: one after another, twelve acts held the answer for twelve ELI round trips.
  const checks = acts.slice(0, MAX_ACT_CHECKS).map(async ([, records]) => check(records[0]!.actDescriptor!).catch(() => null));
  for (const [index, [, records]] of acts.entries()) {
    if (index >= MAX_ACT_CHECKS) {
      recheck.push(...records.map((record) => ({ claim: record.claim, reason: "ACT_CHECK_LIMIT" })));
      continue;
    }
    const result = await checks[index]!;
    for (const record of records) {
      // ELI does not answer: the earlier verification stands, with its own date. Only a known change takes it back.
      if (!result) {
        reused.push({ ...record });
        continue;
      }
      const reason = result.status !== "CURRENT"
          ? result.status
          : result.currentEli !== record.currentEli
            ? "CONSOLIDATED_TEXT_CHANGED"
            : result.amendmentsAfter.length > 0
              ? "POST_TJ_AMENDMENTS"
              : null;
      if (reason) recheck.push({ claim: record.claim, reason });
      else reused.push({ ...record, freshnessCheckedAt: result.checkedAt });
    }
  }
  return { reused, recheck };
}

/** The wordings the application gives with the thread's provisions, all together. */
export const THREAD_WORDING_CHARS = 60_000;

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** One article of an act, whichever unit and spelling a claim names: "art. 126¹ § 3 KPC" and "art. 126^1 KPC". */
export function threadArticleKey(claim: string): string {
  const plain = claim.trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, (digits) => `^${[...digits].map((digit) => RAISED.indexOf(digit)).join("")}`);
  const number = /^art\.\s*(\d+[a-z]*(?:\^\d+[a-z]*)?)/iu.exec(plain)?.[1];
  return number ? `${number.toLowerCase()}|${claimAct(claim).toLowerCase().replace(/\s+/gu, " ")}` : claimKey(claim);
}

/**
 * The wordings by article: the same article stood in the prompt once for every unit cited (art. 126 KPC three
 * times), and the articles past the budget were read by the model again (24 of 45 calls, live claim 2026-12-25).
 */
export function wordingsByArticle(wordings: ReadonlyMap<string, string>): Array<{ claims: string[]; text: string }> {
  const articles = new Map<string, { claims: string[]; text: string }>();
  for (const [claim, text] of wordings) {
    const key = threadArticleKey(claim);
    const known = articles.get(key);
    if (!known) articles.set(key, { claims: [claim], text });
    else {
      known.claims.push(claim);
      if (text.length > known.text.length) known.text = text;
    }
  }
  return [...articles.values()];
}

/** The act of a stored claim: "art. 498 § 1 KC" -> "KC", "art. 7 ustawy o …" -> "ustawy o …". */
export function claimAct(claim: string): string {
  return /^art\.\s*\d+[a-z]*(?:\^\d+[a-z]*|\[\d+\]|[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?(?:\s*(?:ust\.|§|pkt|lit\.|zd\.)\s*[\da-z^]+\)?)*\s+(\p{L}.*)$/u.exec(claim.trim())?.[1] ?? claim;
}

export function threadEvidencePrompt(
  evidence: ThreadEvidence,
  reuse: ThreadEvidenceReuse,
  // Claims read again by the application in this turn, with the wording (empty: over the budget).
  wordings: ReadonlyMap<string, string> = new Map()
): string {
  const lines = [
    "# JUŻ USTALONE W TEJ SPRAWIE (pamięć dowodowa wątku)",
    "Z poprzednich wiadomości. Status pochodzi z rejestru weryfikacji, nie z pamięci modelu."
  ];
  if (wordings.size) {
    lines.push(
      "Przepisy z poprzednich odpowiedzi odczytane przez aplikację teraz, w tej turze, z ELI i wpisane do rejestru weryfikacji. Nie wywołuj dla nich narzędzi; cytuj brzmienie stąd. Weryfikuj tylko przepisy spoza tej listy oraz brzmienie na inną datę:",
      ...wordingsByArticle(wordings).map(({ claims: [claim, ...units], text }) => `- ${claim}${units.length ? ` (także: ${units.join(", ")})` : ""}: VERIFIED${text ? `: ${text.replace(/\s*\n\s*/gu, " ")}` : " (brzmienie: read_core_law_article)"}`)
    );
  }
  const unread = reuse.reused.filter((record) => !wordings.has(record.claim));
  if (unread.length) {
    lines.push(
      "Przepisy zweryfikowane wcześniej; ten sam tekst jednolity w Sejm ELI, bez znanej nowelizacji po nim (data ostatniego sprawdzenia przy każdym; dawniejsza oznacza, że ELI teraz nie odpowiada). Nie weryfikuj ich ponownie; znacznik wstawi aplikacja z rejestru. Brzmienie cytuj wyłącznie z narzędzia (read_core_law_article), nigdy z pamięci:",
      ...unread.map(
        (record) =>
          `- ${record.claim}: VERIFIED, ${record.currentEli ? `t.j. ELI ${record.currentEli}, ` : ""}pobrano ${record.fetchedAt.slice(0, 10)}, aktualność potwierdzona ${(record.freshnessCheckedAt ?? record.fetchedAt).slice(0, 10)} (${record.sourceAnchorUrl ?? record.sourceUrl})`
      )
    );
  }
  if (reuse.recheck.length) {
    lines.push(
      "Przepisy zweryfikowane wcześniej, ale do ponownej weryfikacji (zmiana w ELI albo limit sprawdzeń); bez nowej weryfikacji są niezweryfikowane:",
      ...reuse.recheck.map((item) => `- ${item.claim}: ${item.reason}`)
    );
  }
  if (evidence.sources.length) {
    lines.push(
      "Inne źródła użyte wcześniej (status z chwili użycia; orzeczenia NSA/WSA z CBOSA to kopia bazy, bez potwierdzenia na żywo):",
      ...evidence.sources.slice(-30).map((source) => `- ${source.claim}: ${source.status}, ${source.url}, ${source.fetchedAt.slice(0, 10)}`)
    );
  }
  if (evidence.lookups?.length) {
    lines.push(
      "Ustalenia narzędzi z poprzednich kroków (bierz je stąd; pytaj ponownie tylko o inny adres, inną datę albo gdy wynik był pusty, a jest teraz potrzebny):",
      ...evidence.lookups.map((lookup) => `- ${lookup.what}, ${lookup.at.slice(0, 10)}: ${lookup.result}`)
    );
  }
  lines.push(...figuresPrompt(evidence.figures ?? [], evidence.openFields ?? []));
  if (evidence.skills.length) {
    lines.push(`Skille przeczytane wcześniej w tej sprawie: ${evidence.skills.join(", ")}.`);
  }
  if (evidence.lastPath) {
    lines.push("", mandatoryPathPrompt(evidence.lastPath.report, evidence.lastPath.at));
  }
  return lines.join("\n");
}
