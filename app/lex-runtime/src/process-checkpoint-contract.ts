import { waitsForUser } from "./workflow-wait.js";
import { BATCHING_FILES } from "./process-pleading-applicability.js";
import fs from "node:fs";
import type { LexSkillRegistry } from "./registry.js";
import type { ProcessPleadingCheckpoint } from "./process-pleading-state.js";
import { pleadingStepText } from "./process-pleading-draft.js";
import { SUPPLEMENT_FORM, SUPPLEMENT_MARKER } from "./answer-corrections.js";

/**
 * pisma-procesowe-v3, one checkpoint per turn: the files that checkpoint runs on
 * (CP-REJESTR of shared/CP-GATE.md and MODULY-MAPA.md) and what its report must
 * show (AUTOMAT-STANOW: ZAKAZ-1B, ZAKAZ-2, ZAKAZ-9; SD-GATE ST-FINAL).
 */
export const CHECKPOINT_RESOURCES: Readonly<Record<ProcessPleadingCheckpoint, readonly string[]>> = {
  "CP-1a": ["shared/CLAIM-VALIDATION.md"],
  "CP-1b": ["shared/MOD-STRATEGIA-WYBOR.md"],
  "CP-1c-skan": ["shared/MOD-SKAN-DOWODOW-KOMPLETNY.md"],
  "CP-PD": ["shared/MOD-PORCJOWANIE-DOWODOW.md"],
  "CP-FSL-D": ["shared/MOD-FSL-DOKUMENTY.md", "shared/FACT-SOURCE-LOCK.md"],
  "CP-1c-macierz": ["shared/MOD-MACIERZ-DOWOD-TEZA.md"],
  "CP-1c-lancuch": ["shared/MOD-LANCUCH-DOWODOWY.md"],
  "CP-1d-anomalie": ["shared/MOD-DOKUMENT-ANOMALIE_v1.1.0.md"],
  "CP-1d": ["shared/MOD-POSZLAKI-KONTEKST.md"],
  "CP-W1": ["pisma-procesowe-v3/references/W1-SZCZEGOLY.md"],
  "CP-PRE-W2": ["JUR:pre-w2-verification-gate"],
  "CP-ATAK": ["shared/MOD-ATAK-NA-DRAFT.md", "pisma-procesowe-v3/references/W2-SZCZEGOLY.md"],
  "CP-PODMIOT": ["JUR:pisma-w3-podmiot-gate"],
  "CP-QUALITY": ["shared/LEGAL-QUALITY-GATE.md", "shared/MOD-WALIDACJA_v2.md", "pisma-procesowe-v3/references/W3-WERYFIKACJA.md"],
  // HYBRID-VALIDATION before the .docx: the final audit (user preference "HYBRID-VAL przed .docx").
  "CP-AUDYT": ["shared/AUDYT-KONCOWY.md", "shared/HYBRID-VALIDATION.md"],
  "CP-PEER": ["shared/MOD-PEER-REVIEW.md", "shared/POST-VALIDATION.md"]
};

// Modules of a later W1 step that the module map lists for the whole stage W1 (MODULY-MAPA:
// MOD-RED-TEAM-WLASNY at W1.6; SKILL.md W1.2c KROK PRZ: MOD-GRAF-PRZYCZYNOWY before W1.3).
const LATER_STEP_RESOURCES: Readonly<Partial<Record<ProcessPleadingCheckpoint, readonly string[]>>> = {
  // The skill's own modules, at the step SKILL.md and MODULY-MAPA run them (2026-11-13: each rode on
  // every step): ELIMINACJA-TEZ W1.2a-POST after CLAIM-VALIDATION, KARTA-DOWODU KROK KD before the
  // chain, FAKTY W3.3, REDAKCJA the text's quality, AUDIT-BUNDLE after FINAL.
  "CP-1a": ["pisma-procesowe-v3/modules/MOD-ELIMINACJA-TEZ.md", "JUR:pisma-zadania-uboczne"],
  "CP-1c-macierz": ["shared/MOD-KARTA-DOWODU.md"],
  "CP-1c-lancuch": ["shared/MOD-GRAF-PRZYCZYNOWY.md", "shared/MOD-KARTA-DOWODU.md"],
  "CP-W1": ["shared/MOD-RED-TEAM-WLASNY.md", "shared/MOD-GRAF-PRZYCZYNOWY.md"],
  "CP-QUALITY": ["shared/FAKTY_v2.md", "pisma-procesowe-v3/modules/MOD-REDAKCJA.md"],
  "CP-PEER": ["pisma-procesowe-v3/modules/MOD-AUDIT-BUNDLE.md"]
};

/**
 * A resource the skill reads at another checkpoint of the pipeline (CP-REJESTR of
 * shared/CP-GATE.md, MODULY-MAPA.md), not at this one: the macierz D×T at CP-1c-macierz,
 * the red team at W1.6. One checkpoint per turn reads its own files; the rest wait for theirs.
 */
/** A file one or more checkpoints read: kept out of the prefix the steps share (prompt cache). */
export function checkpointOwned(resource: string): boolean {
  return checkpointsReading(resource).length > 0;
}

export function readAtOtherCheckpoint(resource: string, checkpoint: ProcessPleadingCheckpoint): boolean {
  const owners = (Object.keys(CHECKPOINT_RESOURCES) as ProcessPleadingCheckpoint[]).filter(
    (owner) => CHECKPOINT_RESOURCES[owner].includes(resource) || (LATER_STEP_RESOURCES[owner] ?? []).includes(resource)
  );
  return owners.length > 0 && !owners.includes(checkpoint);
}

/** The checkpoints that read a resource (empty: not a checkpoint's own file). */
export function checkpointsReading(resource: string): ProcessPleadingCheckpoint[] {
  return (Object.keys(CHECKPOINT_RESOURCES) as ProcessPleadingCheckpoint[]).filter(
    (owner) => CHECKPOINT_RESOURCES[owner].includes(resource) || (LATER_STEP_RESOURCES[owner] ?? []).includes(resource)
  );
}

// Conditional checkpoints (CP-REJESTR "warunkowy", "gdy ..."): N/A is allowed with a reason.
export const CONDITIONAL_CHECKPOINTS: ReadonlySet<ProcessPleadingCheckpoint> = new Set([
  "CP-1b",
  "CP-1c-skan",
  "CP-PD",
  "CP-FSL-D",
  "CP-1c-macierz",
  "CP-1c-lancuch",
  "CP-1d-anomalie",
  "CP-1d"
]);

// Names of the checkpoints in CP-REJESTR: the report header "✅ CHECKPOINT [nazwa]" may use them.
const CHECKPOINT_NAMES: Readonly<Record<ProcessPleadingCheckpoint, RegExp>> = {
  "CP-1a": /CLAIM-VALIDATION/iu,
  "CP-1b": /STRATEGIA-WYBOR/iu,
  "CP-1c-skan": /SD-VER|SKAN\s+(?:DOWODÓW|PLIKÓW)/iu,
  "CP-PD": /PORCJOWANIE/iu,
  "CP-FSL-D": /FSL-D|FACT-SOURCE-LOCK/iu,
  "CP-1c-macierz": /MACIERZ\s+D\s*[×x]\s*T|MACIERZ-DOWOD-TEZA/iu,
  "CP-1c-lancuch": /ŁAŃCUCH\s+DOWODOWY|LANCUCH-DOWODOWY/iu,
  "CP-1d-anomalie": /DOKUMENT-ANOMALIE/iu,
  "CP-1d": /POSZLAKI-KONTEKST/iu,
  "CP-W1": /RAPORT\s+W1/iu,
  "CP-PRE-W2": /PRE-W2-VERIFICATION-GATE|PRE-W2/iu,
  "CP-ATAK": /ATAK-NA-DRAFT/iu,
  "CP-PODMIOT": /PODMIOT-GATE/iu,
  "CP-QUALITY": /LEGAL-QUALITY-GATE/iu,
  "CP-AUDYT": /AUDYT-KOŃCOWY|AUDYT-KONCOWY|AUDYT\s+KOŃCOWY/iu,
  "CP-PEER": /PEER-REVIEW|PEER-OK/iu
};

export const CHECKPOINT_BUDGET_CHARS = 45_000;

/** The checkpoint's files that exist, loaded within the budget; the rest for the model to read. */
// Modules a later step applies that an earlier step read (task 04): in the chat a module read stays
// in the conversation; here each step gets its own files. Read from the skill's state machine
// (references/AUTOMAT-STANOW.md): the "view …" lines of a checkpoint's block ("→ … [CP-ATAK]" up to
// "[CP-ATAK] →"), with the condition of their "ROZSZERZENIE … (gdy …)" header.
export type CarriedResource = { resource: string; condition: string; from: ProcessPleadingCheckpoint | null };
const carriedCache = new Map<string, Map<string, CarriedResource[]>>();

export function carriedCheckpointResources(registry: LexSkillRegistry, checkpoint: ProcessPleadingCheckpoint): CarriedResource[] {
  const file = registry.resolveResource("pisma-procesowe-v3", "pisma-procesowe-v3/references/AUTOMAT-STANOW.md");
  if (!file) return [];
  let byCheckpoint = carriedCache.get(file);
  if (!byCheckpoint) {
    byCheckpoint = new Map();
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      text = "";
    }
    const lines = text.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const opens = /→[^\n]*\[(CP-[\w.-]+)\]\s*$/u.exec(lines[index]!);
      if (!opens) continue;
      const owner = opens[1]! as ProcessPleadingCheckpoint;
      if (!(owner in CHECKPOINT_RESOURCES)) continue;
      const entries: CarriedResource[] = [];
      let condition = "";
      for (let at = index + 1; at < lines.length && at < index + 80; at += 1) {
        const line = lines[at]!;
        // "⛔ STOP [CP-1b] → …", "[CP-1d] INFORMACYJNY → …" end the block too: unmatched, CP-1b took the modules
        // of the next stages (92k characters in place of 14k, 2026-12-22).
        if (new RegExp(`^\\s*(?:⛔\\s*STOP\\s*)?\\[${owner}\\](?:\\s+INFORMACYJNY[^→]*)?\\s*→`, "u").test(line)) break;
        const extension = /ROZSZERZENIE[^\n]*\((gdy[^)]*)\)/u.exec(line);
        if (extension) condition = extension[1]!;
        const view = /view\s+((?:shared|pisma-procesowe-v3)\/[\w./-]+\.md)/u.exec(line);
        if (!view || CHECKPOINT_RESOURCES[owner].includes(view[1]!)) continue;
        const readers = checkpointsReading(view[1]!).filter((reader) => reader !== owner);
        entries.push({ resource: view[1]!, condition, from: readers[0] ?? null });
      }
      byCheckpoint.set(owner, entries);
    }
    carriedCache.set(file, byCheckpoint);
  }
  return byCheckpoint.get(checkpoint) ?? [];
}

/** Whether the case meets a carried module's condition ("gdy ≥1 ogniwo = zeznanie", "gdy znany materiał"). */
export function carriedConditionMet(condition: string, facts: CheckpointCaseFacts & { documents?: boolean }): boolean {
  if (!condition) return true;
  if (/zeznani|świad/iu.test(condition)) return Boolean(facts.witnessTestimony);
  if (/materiał|łańcuch|dowod/iu.test(condition)) return Boolean(facts.documents);
  return false;
}

export function loadCheckpointResources(
  registry: LexSkillRegistry,
  checkpoint: ProcessPleadingCheckpoint,
  inContext: ReadonlySet<string>,
  budget = CHECKPOINT_BUDGET_CHARS,
  facts?: CheckpointCaseFacts & { documents?: boolean },
  // The checkpoint's own files are mandatory: bounded by the model's window, not by the budget (requiredCeiling).
  ceiling = budget,
  // What the skill's text reads at this step beside them (large-skill-resources.ts).
  extra: readonly string[] = [],
  extraCeiling = Number.POSITIVE_INFINITY
): { loaded: Array<{ resource: string; content: string; carriedFrom?: string }>; toRead: string[] } {
  const loaded: Array<{ resource: string; content: string; carriedFrom?: string }> = [];
  const toRead: string[] = [];
  let used = 0;
  // The narrowest condition first (testimony in the files: the module the skill makes a critical
  // gap of, ZAKAZ-13), then the rest while the budget lasts.
  const carried = facts
    ? carriedCheckpointResources(registry, checkpoint)
        .filter((item) => carriedConditionMet(item.condition, facts))
        .sort((a, b) => Number(/zeznani|świad/iu.test(b.condition)) - Number(/zeznani|świad/iu.test(a.condition)))
    : [];
  // The checkpoint's own files, then the skill's modules run at this step (LATER_STEP_RESOURCES): all
  // of them in the checkpoint's part, after the cached prefix every step shares; then the modules an
  // earlier step read that this one applies (carried).
  const mandatory = new Set([...CHECKPOINT_RESOURCES[checkpoint], ...(LATER_STEP_RESOURCES[checkpoint] ?? []), ...extra]);
  for (const resource of new Set([...mandatory, ...carried.map((item) => item.resource)])) {
    if (inContext.has(resource)) continue;
    const file = registry.resolveResource("pisma-procesowe-v3", resource);
    let content = "";
    try {
      content = file ? fs.readFileSync(file, "utf8") : "";
    } catch {
      content = "";
    }
    if (!content.trim()) continue;
    if (used + content.length > (!mandatory.has(resource) ? budget : extra.includes(resource) ? Math.min(extraCeiling, Math.max(budget, ceiling)) : Math.max(budget, ceiling))) {
      toRead.push(resource);
      continue;
    }
    used += content.length;
    const from = carried.find((item) => item.resource === resource);
    loaded.push({ resource, content, ...(from ? { carriedFrom: from.from ?? "W1" } : {}) });
  }
  return { loaded, toRead };
}

export type CheckpointRegisterEntry = { checkpoint: string; status: "CLOSED" | "NA" | "OPEN" | "PENDING_CONFIRMATION"; reason?: string };

const REQUIREMENTS: Partial<Record<ProcessPleadingCheckpoint, string[]>> = {
  "CP-PRE-W2": ["status bramki: GATE-OK, GATE-WARN albo GATE-STOP (GATE-STOP blokuje W2 do decyzji użytkownika — ZAKAZ-1B)"],
  "CP-ATAK": [
    "RAPORT D z W2.4 MOD-ATAK-NA-DRAFT (ZAKAZ-9)",
    "izolacja W2: żadnego pełnego oznaczenia Dz.U. i żadnej sygnatury orzeczenia — przepis jako ⚠️[art. X ustawa — WERYFIKACJA W3], orzeczenie jako [ORZECZENIE: opis → WERYFIKACJA W3] (ZAKAZ-2)"
  ],
  "CP-PEER": [
    "RAPORT W3 → STATUS PISMA → UWAGI REDAKCYJNE PRZED ZŁOŻENIEM → REJESTR KROKÓW (ST-FINAL)",
    "gdy w rejestrze jest krok ⚠️ POMINIĘTY albo ○ OCZEKUJE: STATUS PISMA = ⚠️ DRAFT — NIEZWERYFIKOWANY i blok INFORMACJA WARUNKOWA (ZAKAZ-14)"
  ]
};

export function checkpointPrompt(
  checkpoint: ProcessPleadingCheckpoint,
  resources: ReturnType<typeof loadCheckpointResources>,
  register?: CheckpointRegisterEntry[],
  answered = false
): string {
  return [
    `# CHECKPOINT ${checkpoint} — KONTRAKT (CP-REJESTR, shared/CP-GATE.md; AUTOMAT-STANOW)`,
    `- Zakończ odpowiedź raportem [${checkpoint}] w formacie skilla; aplikacja zamknie ${checkpoint} tylko z tym raportem.`,
    // C10-004 (live 2026-11-06): the start information was shown again in W1 and the user asked
    // to decide once more, after "Akceptuję warunki i rozpoczynam" in the application.
    "- Informację wstępną (KROK CG-1, warunki i zakres pisma) użytkownik już zobaczył i zaakceptował w aplikacji: nie wyświetlaj jej ponownie i nie pytaj o zgodę na start; zacznij od pracy tego kroku.",
    "- Brak dokumentu (nie wgrany, „uzupełnię później”, pozycja rejestru bez treści) = BRAK-DOK (shared/CP-GATE.md §3B): wypisz brakujące pozycje w raporcie i zamknij checkpoint jako ZAMKNIĘTY Z BRAKAMI. Nie odmawiaj zamknięcia z powodu brakującego dokumentu i nie pytaj o niego ponownie, gdy użytkownik już odpowiedział.",
    // C09-026 (live 2026-11-01): CP-1a refused to close for facts not given, and every "kontynuuj"
    // repeated the same questions at the cost of a whole model turn.
    "- Brak faktu lub danych (strona, data doręczenia, kwota, stanowisko klienta) = BRAK-FAKT: przyjmij to, co wynika z akt (np. powód z „z powództwa …”, pozwany z „przeciwko …”), oznacz założenie, zadaj pytania jednym blokiem „Pytania do klienta” i zamknij checkpoint jako ZAMKNIĘTY Z BRAKAMI. Brak danych nie blokuje kroku; „kontynuuj” bez odpowiedzi oznacza: idź dalej na założeniach, nie powtarzaj pytań.",
    ...(answered
      ? [`- Użytkownik odpowiedział już na zatrzymanie ${checkpoint} i chce iść dalej: nie zadawaj tych pytań ponownie i nie zatrzymuj kroku. Uwzględnij odpowiedź, a to, czego nadal brakuje, wypisz jako założenia i braki (⬛ w piśmie), pismo zostaje projektem.${checkpoint === "CP-PRE-W2" ? " Zaktualizuj raport PRE-W2 i wydaj GATE-WARN z listą nierozstrzygniętych rozbieżności; żadnej nie oznaczaj jako potwierdzonej." : ""}`]
      : []),
    ...(CONDITIONAL_CHECKPOINTS.has(checkpoint)
      ? [`- ${checkpoint} jest warunkowy: gdy warunek techniczny nie zachodzi, napisz wprost „[${checkpoint}] N/A — <powód>” (N/A wyłącznie per warunek techniczny, ZAKAZ-14).`]
      : [`- ${checkpoint} jest obowiązkowy: N/A niedozwolone.`]),
    ...(REQUIREMENTS[checkpoint] ?? []).map((item) => `- ${item}`),
    ...resources.loaded.map((item) => `- ${item.resource} — wczytany poniżej`),
    ...resources.toRead.map((item) => `- ${item} — wczytaj sam narzędziem korpusu przed raportem`),
    ...(register?.length
      ? [
          "",
          "# REJESTR CHECKPOINTÓW WEDŁUG APLIKACJI (stan sprawy; REJESTR KROKÓW w odpowiedzi musi się z nim zgadzać)",
          ...register.map(
            (entry) =>
              `- [${entry.checkpoint}] ${entry.status === "CLOSED" ? "✅ WYKONANY" : entry.status === "NA" ? `— N/A (${entry.reason ?? "bez powodu"})` : entry.checkpoint === checkpoint ? "▶ BIEŻĄCY" : "○ OCZEKUJE"}`
          )
        ]
      : []),
    ...resources.loaded.map((item) => `## ${item.resource}\n\n${item.content}`)
  ].join("\n");
}

const DZU = /\bDz\.\s?U\.\s*(?:z\s*)?\d{4}\b/u;
const JUDGMENT_SIGNATURE =
  /(?<![\p{L}])(?:wyrok\p{L}*|uchwał\p{L}*|postanowieni\p{L}*)\b[^\n]{0,120}?\b(?:SN|NSA|WSA|TK|SA|Sądu\s+Najwyższego|Naczelnego\s+Sądu|Trybunału)\b[^\n]{0,120}?\b[IVX]{1,4}\s+[A-Z][A-Za-z]{0,4}\s+\d{1,5}\/\d{2,4}\b/u;
const APP_VERIFICATION_MARKER = /(?:✅|⚠️|🟨|🟧)?\s*\[(?:VER|KOTWICA-URZĘDOWA|NIEWERYFIKOWANE|ŹRÓDŁO)\b[^\]\n]*\]/gu;
const NOT_APPLICABLE = /\bN\/A\b|nie\s+dotyczy|nie\s+ma\s+zastosowania|nieaktywn\p{L}*|nie\s+zachodzi/iu;
// The checkpoint's own status: "[CP-1c-skan] — N/A (…)", "CP-PD: nie dotyczy", "CHECKPOINT … status: nieaktywny".
// A finding inside the report ("dowód nr 3 nie dotyczy przesłanki", "anomalia nie zachodzi") is not.
const STATUS_NOT_APPLICABLE =
  /^[\s\]\)*:—–-]{0,8}(?:status\s*[:=]?\s*)?(?:⏭️?\s*)?(?:N\/A\b|nie\s+dotyczy(?![\p{L}])\s*(?:$|[(—–:-])|nie\s+ma\s+zastosowania|nieaktywn\p{L}*|nie\s+zachodzi(?![\p{L}])\s*(?:$|[(—–:-]))/iu;
// The skill writes both names (SKILL.md "STATUS PISMA", AUTOMAT-STANOW and CP-GATE "STATUS DOKUMENTU"), on
// one line or as a heading with the status below. Read as absent, it kept a finished CP-PEER open for good
// (live run 2026-12-22).
const DRAFT_STATUS = /STATUS\s+(?:PISMA|DOKUMENTU)[\s*_:=|]*(?:⚠️?[\s*_]*)?DRAFT/iu;
const FINAL_STATUS = /STATUS\s+(?:PISMA|DOKUMENTU)(?:[ \t*_:=|]*(?:✅[ \t*_]*)?(?:FINAL|GOTOWE)|[\s*_:=|]*✅[\s*_]*(?:FINAL|GOTOWE))/iu;

export type CheckpointOutputReport = {
  result: "PASS" | "BLOCKED";
  missing: string[];
  notApplicable: string | null;
};

/** What the checkpoint turn's answer must show (and an N/A of a conditional checkpoint). */
// "Świadczenie" (a contract's performance, a benefit) is no witness: an acceptance protocol with it brought the
// witness module, 26 thousand characters, into every step of a claim for payment (measured 2026-12-25).
const TESTIMONY = /(?<!\p{L})(?:świad(?:ek|k)\p{L}*|zezna\p{L}*)/iu;

/**
 * The case's files hold a witness's testimony the pleading builds on: two or more hearing records with
 * testimony, or one when the request is about testimony (SKILL.md W1.2c-SW, SW-DETECT-HARD).
 */
export function witnessTestimonyCase(documentContext: string | undefined, request: string): boolean {
  if (!documentContext) return false;
  const records = documentContext
    .split(/\n\n---\n\n/u)
    .filter((block) => /PROTOK[OÓ]Ł/iu.test(block) && TESTIMONY.test(block)).length;
  return records >= 2 || (records >= 1 && TESTIMONY.test(request));
}

export type CheckpointCaseFacts = {
  witnessTestimony?: boolean;
  evidenceFiles?: number;
  // The user has accepted ("tak", "kontynuuj") after this very step stopped for them: it asks no second time.
  answered?: boolean;
  // The letter as it stood before this answer: what is left to verify is judged on it with the answer's corrections in.
  letter?: string;
};

/** Text a correction replaces ("BYŁO: …") is quoted, not written: the placeholder in it is the one just resolved. */
const REPLACED_TEXT = /^[ \t]*BYŁO:[\s\S]*?(?=^[ \t]*MA BYĆ:)/gmu;

/** A W3 placeholder still open after the answer: in its own text, or in the letter it corrected. */
function placeholderLeft(text: string, letter: string | undefined): boolean {
  if (W3_PLACEHOLDER.test(text.replace(REPLACED_TEXT, ""))) return true;
  if (!letter) return false;
  const written = pleadingStepText(text, letter);
  return W3_PLACEHOLDER.test(written.kind === "FULL" ? written.text : letter);
}

/**
 * The previous answer is this step's and it stopped for the user (a question, GATE-STOP). The reply runs the step
 * once more with it; a step that stopped again on every "tak" never let the pleading go on (X P 19/26, 2026-12-22:
 * CP-PRE-W2 twelve times).
 */
export function stepStoppedForUser(checkpoint: ProcessPleadingCheckpoint, previousAnswer: string): boolean {
  // A bare question names no step at all; an answer that names only other steps is not this one's.
  if (!previousAnswer.includes(checkpoint) && /\bCP-[A-Z0-9]/u.test(previousAnswer)) return false;
  return waitsForUser(previousAnswer) || (checkpoint === "CP-PRE-W2" && gateStopped(previousAnswer));
}

// "GATE-OK", also with another dash, a space or a colon: a status not recognised kept the step open for good.
const GATE_STATUS = /GATE[\s:‐-―_-]{1,3}(OK|WARN|STOP)(?![\p{L}\d])/gu;

/** The gate's verdict is STOP: the only status named, or the one of its result line ("WYNIK PRE-W2: ⛔ GATE-STOP"). */
export function gateStopped(text: string): boolean {
  const statuses = (value: string) => new Set([...value.matchAll(GATE_STATUS)].map((match) => match[1]));
  const only = (found: Set<string | undefined>) => found.size === 1 && found.has("STOP");
  const verdict = text.split("\n").filter((line) => /WYNIK/iu.test(line)).map(statuses).filter((found) => found.size === 1).at(-1);
  return verdict ? only(verdict) : only(statuses(text));
}

const FILES_NEEDED: Partial<Record<ProcessPleadingCheckpoint, number>> = { "CP-1c-skan": 1, "CP-PD": BATCHING_FILES, "CP-1c-macierz": 2, "CP-1d": 1 };

const W3_PLACEHOLDER = /(?:—|–|-|→)\s*WERYFIKACJA\s+W3\s*\]/u;

export function evaluateCheckpointOutput(checkpoint: ProcessPleadingCheckpoint, text: string, facts: CheckpointCaseFacts = {}): CheckpointOutputReport {
  const missing: string[] = [];
  // Testimony in the files: the SW-INW table in W1 (W1.2c-SW, "niewykonane = W1-SW-INW ✗") and the
  // defence of our witness in W2 (W2.4c SW-TARCZKA, ZAKAZ-13); "nie dotyczy" with a reason counts.
  // Live runs 2026-11-21: SW-INW in one answer of four.
  if (facts.witnessTestimony && checkpoint === "CP-1a" && !/SW-INW/u.test(text)) missing.push("W1.2c-SW_TABELA_SW-INW (inwentarz zeznań świadka: MOD-ATAK-NA-SWIADKA FAZA 0-1A)");
  // MOD-ELIMINACJA-TEZ is loaded at every CP-1a; its output is the ET-4 list (ET-Q2: "raport ET-4
  // wygenerowany?"). Live run 2026-11-24 (real9): CP-1a closed without it, real7 had it.
  if (checkpoint === "CP-1a" && !/\bET-4\b|WYELIMINOWAN\p{L}*/iu.test(text)) missing.push("W1.2a-POST_RAPORT_ET-4 (lista eliminacji żądań: zatwierdzone / ewentualne + CV-ALT / wyeliminowane, MOD-ELIMINACJA-TEZ)");
  // The same claim went out once with interest and compensation and once without (runs of 2026-12-26):
  // every item of the fixed list gets a decision, or the step says why the list does not apply.
  if (checkpoint === "CP-1a" && !/\bET-2K\b|KOMPLETNOŚ\p{L}*\s+ŻĄDA\p{L}*/iu.test(text)) missing.push("ET-2K_KOMPLETNOSC_ZADAN (żądania uboczne i wnioski: ZGŁASZAM / POMIJAM / DO DECYZJI z powodem, MOD-ELIMINACJA-TEZ; pismo bez żądań: „ET-2K: nie dotyczy — powód”)");
  if (facts.witnessTestimony && checkpoint === "CP-ATAK" && !/SW-TARCZKA/u.test(text)) missing.push("W2.4c_SW-TARCZKA (antycypacja ataku na naszego świadka albo „SW-TARCZKA: nie dotyczy — powód”)");
  const escaped = checkpoint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mention = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "iu");
  const lines = text.split("\n").filter((line) => mention.test(line) || (/CHECKPOINT/iu.test(line) && CHECKPOINT_NAMES[checkpoint].test(line)));
  // The report: the checkpoint by its id, or a "CHECKPOINT <name>" header (AUTOMAT-STANOW format).
  if (!lines.length) missing.push(`RAPORT_${checkpoint}`);
  const naLine = lines.find((line) => {
    // A list of steps ("ZAMKNIĘTE: CP-1a, CP-1c-skan N/A, …") says nothing of this one's own work.
    if (!NOT_APPLICABLE.test(line) || /^\W*(?:zamknięte|otwarte|closed|open)\s*(?:CP\s*)?:/iu.test(line)) return false;
    const at = mention.exec(line);
    // Its own status: what stands after its code, up to the next step's code.
    const after = (at ? line.slice(at.index + at[0].length) : line.replace(/^.*?CHECKPOINT[^:—–-]*/iu, "")).split(/(?<![\w-])CP-[\w-]+/u, 1)[0]!;
    return STATUS_NOT_APPLICABLE.test(after) || /^[^.;]{0,60}?\bN\/A\b/u.test(after);
  });
  // The step's condition is a number of files the case has (ZAKAZ-14: N/A only by the technical condition).
  const due = facts.evidenceFiles !== undefined && facts.evidenceFiles >= (FILES_NEEDED[checkpoint] ?? Number.POSITIVE_INFINITY);
  const notApplicable = naLine && !due && CONDITIONAL_CHECKPOINTS.has(checkpoint) ? naLine.replace(/\s+/g, " ").trim().slice(0, 300) : null;
  if (naLine && !CONDITIONAL_CHECKPOINTS.has(checkpoint)) missing.push(`${checkpoint}_NA_NIEDOZWOLONE`);
  if (naLine && due) missing.push(`${checkpoint}_NA_WARUNEK_SPELNIONY (w sprawie są pliki dowodowe: ${facts.evidenceFiles}; wykonaj krok)`);
  if (checkpoint === "CP-PRE-W2") {
    if (text.search(GATE_STATUS) < 0) missing.push("PRE-W2_STATUS_BRAMKI");
    else if (gateStopped(text) && !facts.answered) missing.push("PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA");
  }
  if (checkpoint === "CP-ATAK") {
    if (!/RAPORT\s+D\b/u.test(text)) missing.push("RAPORT_D_W2.4");
    // The application's verification markers ("✅ [VER: Dz.U. 2026 poz. 795, s. 33, ...]") are its
    // evidence of the read, not the draft's text: the isolation is about what the draft cites (D16).
    const draft = text.replace(APP_VERIFICATION_MARKER, "");
    if (DZU.test(draft)) missing.push("W2_IZOLACJA_DZ.U.");
    if (JUDGMENT_SIGNATURE.test(draft)) missing.push("W2_IZOLACJA_SYGNATURA_ORZECZENIA");
  }
  // W3.1 verifies every provision W2 left as "⚠️[art. X ustawa — WERYFIKACJA W3]": after it each one is
  // a verified citation or ⚠️ [NIEWERYFIKOWANE] (X P 19/26, 2026-12-22: four placeholders reached the file).
  if (checkpoint === "CP-QUALITY" && placeholderLeft(text, facts.letter)) missing.push("W3_ZASLEPKI_WERYFIKACJI");
  if (checkpoint === "CP-PEER") {
    const register = text.slice(Math.max(0, text.toLocaleUpperCase("pl").lastIndexOf("REJESTR KROKÓW")));
    // "POMINIĘTY: 0", "OCZEKUJE: brak" count none.
    const open = /⚠️\s*POMINIĘT|○\s*OCZEKUJE|POMINIĘTY|OCZEKUJE/u.test(register.replace(/(?:⚠️\s*|○\s*)?(?:POMINIĘT\p{L}*|OCZEKUJ\p{L}*)\s*[:=—–-]\s*(?:0(?!\d)|brak(?!\p{L}))/giu, ""));
    if (open && (FINAL_STATUS.test(text) || !DRAFT_STATUS.test(text))) missing.push("ST-FINAL_STATUS_DRAFT_PRZY_POMINIETYCH");
    if (open && !/INFORMACJA\s+WARUNKOWA/iu.test(text)) missing.push("ST-FINAL_INFORMACJA_WARUNKOWA");
  }
  return { result: missing.length ? "BLOCKED" : "PASS", missing, notApplicable };
}

// Missing elements fixed by changing what the answer has (a point edit), not by adding a section.
const CHANGES_WHAT_IS_THERE = /_NA_NIEDOZWOLONE$|_NA_WARUNEK_SPELNIONY|^W2_IZOLACJA_|^W3_ZASLEPKI_WERYFIKACJI$|^ST-FINAL_STATUS_DRAFT|^CP-PEER_REQUIRED_FOR_FINAL_STATUS$/u;
// Only the user can give it: no completing round asks the model for it.
const USER_ONLY = /^PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA$/u;

/** What a completing round can fix (a user's decision is not asked of the model). */
export function correctableMissing(missing: readonly string[]): string[] {
  return missing.filter((item) => !USER_ONLY.test(item));
}

export function checkpointCorrectionPrompt(checkpoint: ProcessPleadingCheckpoint, missing: string[]): string {
  const change = missing.filter((item) => CHANGES_WHAT_IS_THERE.test(item));
  const add = missing.filter((item) => !CHANGES_WHAT_IS_THERE.test(item));
  return [
    `Odpowiedź dla ${checkpoint} nie spełnia kontraktu checkpointu (aplikacja): ${missing.join(", ")}.`,
    ...(change.length ? ["Do zmiany w tym, co już jest (wiersze JSON):", ...change.map((item) => `- ${item}`)] : []),
    ...(add.length ? [`Do dopisania (pod ${SUPPLEMENT_MARKER}):`, ...add.map((item) => `- ${item}`)] : []),
    SUPPLEMENT_FORM,
    "Nie przechodź do następnego checkpointu."
  ].join("\n");
}

/** Correction rounds for a checkpoint answer missing contract elements (each must shorten the list). */
export const CHECKPOINT_CORRECTION_ROUNDS = 2;

// The contract's codes in plain words for the user (the codes stay in the audit).
const MISSING_IN_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/^RAPORT_D_W2\.4$/u, "raport D z etapu W2.4 (przewidywane ataki strony przeciwnej)"],
  [/^RAPORT_(CP-[\w.-]+)$/u, "raport z etapu $1"],
  [/^(CP-[\w.-]+)_NA_NIEDOZWOLONE$/u, "etap $1 jest obowiązkowy, nie można go oznaczyć jako „nie dotyczy”"],
  [/^PRE-W2_STATUS_BRAMKI$/u, "status bramki przed etapem W2 (GATE-OK, GATE-WARN albo GATE-STOP)"],
  [/^PRE-W2_GATE-STOP_DECYZJA_UZYTKOWNIKA$/u, "bramka zatrzymała pracę (GATE-STOP): potrzebna Twoja decyzja"],
  [/^W2_IZOLACJA_DZ\.U\.$/u, "na etapie ataku nie wolno jeszcze powoływać przepisów (Dz.U.)"],
  [/^W2_IZOLACJA_SYGNATURA_ORZECZENIA$/u, "na etapie ataku nie wolno jeszcze powoływać sygnatur orzeczeń"],
  [/^W3_ZASLEPKI_WERYFIKACJI$/u, "przepisy oznaczone „WERYFIKACJA W3” mają po W3.1 brzmienie z weryfikacją albo znacznik ⚠️ [NIEWERYFIKOWANE]"],
  [/^ST-FINAL_STATUS_DRAFT_PRZY_POMINIETYCH$/u, "przy pominiętych krokach pismo musi mieć status projektu (DRAFT)"],
  [/^ST-FINAL_INFORMACJA_WARUNKOWA$/u, "informacja warunkowa o pominiętych krokach"],
  [/^CP-PEER_REQUIRED_FOR_FINAL_STATUS$/u, "status „gotowe do złożenia” przed recenzją końcową (CP-PEER)"]
];

export function missingInWords(code: string): string {
  const described = /\(([^)]+)\)\s*$/u.exec(code);
  if (described) return described[1]!;
  for (const [pattern, words] of MISSING_IN_WORDS) if (pattern.test(code)) return code.replace(pattern, words);
  return code;
}

/**
 * The step stayed open after the correction rounds: the user is told what is missing and what
 * comes next (before: the answer came without a word and, in AUTO, the step's text was dropped).
 */
export function checkpointBlockedNotice(checkpoint: ProcessPleadingCheckpoint, missing: readonly string[]): string {
  const items = [...new Set(missing.map(missingInWords))];
  return [
    `**Etap ${checkpoint} nie został zamknięty.** Pismo nie przejdzie do następnego etapu, dopóki ten nie zostanie uzupełniony.`,
    ...(items.length
      ? ["Brakuje:", ...items.map((item) => `- ${item}`)]
      : ["Odpowiedź nie przeszła kontroli struktury etapu."]),
    missing.length > 0 && missing.every((item) => USER_ONLY.test(item))
      ? "Co dalej: podaj prawidłowe dane w odpowiedzi albo napisz „tak”, aby pójść dalej z tą rozbieżnością jako nierozstrzygniętą (pismo pozostanie projektem)."
      : "Co dalej: napisz „Kontynuuj”, a ten sam etap zostanie wykonany ponownie. Jeśli brak wynika z braku informacji, dopisz je w odpowiedzi."
  ].join("\n");
}

/** What keeps the step open, read from its answer (the contract and a premature final status). */
export function blockedStepMissing(checkpoint: ProcessPleadingCheckpoint, text: string): string[] {
  const premature =
    checkpoint !== "CP-PEER" && /STATUS\s+(?:PISMA|DOKUMENTU)\s*[:=]\s*(?:✅\s*)?(?:FINAL\s*[—-]\s*)?GOTOWE(?:\s+DO\s+ZŁOŻENIA)?/u.test(text);
  return [...(premature ? ["CP-PEER_REQUIRED_FOR_FINAL_STATUS"] : []), ...evaluateCheckpointOutput(checkpoint, text).missing];
}

// W3 verifies the citations (CP-QUALITY: W3.1 ELI, W3.2 orzeczenia; then the audit and peer review).
const VERIFYING_CHECKPOINTS: ReadonlySet<ProcessPleadingCheckpoint> = new Set(["CP-QUALITY", "CP-AUDYT", "CP-PEER"]);

/** The steps whose STOP is the user's approval of what the step proposes (CP-GATE §3C). */
const DECISION_CHECKPOINTS: ReadonlySet<ProcessPleadingCheckpoint> = new Set<ProcessPleadingCheckpoint>(["CP-1b", "CP-PD", "CP-PEER"]);

/**
 * The answer asks for that approval and the step itself is complete: it waits as done. Left open, the user's
 * approval ran the same step again (CLI test 2026-12-22: CP-1b twice, no approval button after the first).
 */
export function asksForStepApproval(mode: string, checkpoint: ProcessPleadingCheckpoint, answer: string, facts: CheckpointCaseFacts = {}): boolean {
  return (facts.answered === true || (mode === "CHECKPOINT" && DECISION_CHECKPOINTS.has(checkpoint))) && evaluateCheckpointOutput(checkpoint, answer, facts).missing.length === 0;
}

/**
 * The step's work stands: the workflow passed, or before W3 it stopped only on citations marked
 * ⚠️ [NIEWERYFIKOWANE] (hardgate: a marked citation in a DRAFT is the correct output until W3).
 */
export function processStepDone(
  workflow: { result: "PASS" | "BLOCKED"; markedDraftOnly?: boolean; peerVerdict?: string } | undefined,
  checkpoint: ProcessPleadingCheckpoint
): boolean {
  // PEER-STOP blocks marking the pleading ready (W3.7): CP-PEER stays open, the pleading a draft.
  // Closing it let a "tak" finalize a letter the reviewer stopped (live run 2026-12-17).
  if (checkpoint === "CP-PEER" && workflow?.peerVerdict === "PEER-STOP") return false;
  if (workflow?.result === "PASS") return true;
  // A step presentable with warnings closes too, the verifying ones included: the warnings stay in the
  // answer and the step register, the pleading stays a draft (ST-FINAL), and the sequence reaches the
  // pleading the skill prescribes instead of stopping the AUTO mode on a soft gate.
  return workflow?.markedDraftOnly === true;
}

/**
 * The step's answer is presentable and its pleading block is the draft's next version, also when
 * the step stays open over PEER-STOP: the reviewer's corrections (PEER-APPLY) are kept and the
 * draft's file is made from them. A review whose report lacks a part (a reviewer's session broke)
 * still wrote its corrected version: the chat showed "wersja 7" and the case kept 6 (live replica
 * 2026-12-22). Only a turn whose citations are blocked keeps the previous version.
 */
export function processStepWroteDraft(
  workflow: { result: "PASS" | "BLOCKED"; markedDraftOnly?: boolean; peerVerdict?: string } | undefined,
  checkpoint: ProcessPleadingCheckpoint,
  finalization?: string
): boolean {
  if (checkpoint === "CP-PEER" && workflow?.peerVerdict && finalization !== undefined && finalization !== "BLOCKED") return true;
  return processStepDone(workflow ? { result: workflow.result, ...(workflow.markedDraftOnly !== undefined ? { markedDraftOnly: workflow.markedDraftOnly } : {}) } : undefined, checkpoint);
}

/** The module names (file stems) each checkpoint reads: where a section of the skill text belongs. */
export function checkpointModuleNames(): Map<string, ProcessPleadingCheckpoint> {
  const names = new Map<string, ProcessPleadingCheckpoint>();
  for (const [checkpoint, resources] of [...Object.entries(CHECKPOINT_RESOURCES), ...Object.entries(LATER_STEP_RESOURCES)] as Array<[ProcessPleadingCheckpoint, readonly string[]]>) {
    for (const resource of resources ?? []) {
      if (resource.startsWith("JUR:")) continue;
      const stem = resource.split("/").pop()!.replace(/\.md$/u, "").replace(/_v[\d.]+$/u, "");
      if (!names.has(stem)) names.set(stem, checkpoint);
    }
  }
  return names;
}


/**
 * The section of each checkpoint in one answer that did several (AUTO, W1): from the first line
 * naming it in a heading ("## [CP-1b] …") or a checkpoint frame to the next one's; a checkpoint
 * not found, or found out of order, has no section (it runs as its own turn).
 */
export function checkpointSections(answer: string, checkpoints: readonly ProcessPleadingCheckpoint[]): Map<ProcessPleadingCheckpoint, string> {
  // The register the application puts under the letter (step-register.ts) names CP-AUDYT as still to come: read as
  // the last section's own words, it sent a finished audit to run again as its own turn.
  const lines = answer.split(/^REJESTR KROKÓW \(ST-FINAL, potwierdzony przez aplikację\)/mu, 1)[0]!.split("\n");
  const starts: Array<{ checkpoint: ProcessPleadingCheckpoint; line: number }> = [];
  let from = 0;
  for (const checkpoint of checkpoints) {
    const escaped = checkpoint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const mention = new RegExp(`\\[${escaped}(?![\\w-])`, "u");
    const at = lines.findIndex((line, index) => index >= from && /^\s*(?:#{1,4}\s|\*\*|[✅⚠️⛔]|CHECKPOINT)/u.test(line) && mention.test(line));
    if (at < 0) break;
    starts.push({ checkpoint, line: at });
    from = at + 1;
  }
  const sections = new Map<ProcessPleadingCheckpoint, string>();
  starts.forEach((start, index) => {
    const end = starts[index + 1]?.line ?? lines.length;
    sections.set(start.checkpoint, lines.slice(index === 0 ? 0 : start.line, end).join("\n").trim());
  });
  return sections;
}


/**
 * A checkpoint done ahead in a shared AUTO answer closes only when its own section shows the work
 * done and closed (user 2026-11-21: "weryfikacja, czy faktycznie wszystko zrobiono i zamknięto", as
 * CP-GATE and the step register require in the chat): the contract's report (evaluateCheckpointOutput)
 * and a closing status for this checkpoint — ZAMKNIĘTY / WYKONANY / ✅, or N/A of a conditional one —
 * with no open, waiting or stopped status for it. Otherwise it runs as its own turn.
 */
export function aheadSectionVerdict(checkpoint: ProcessPleadingCheckpoint, text: string, facts: CheckpointCaseFacts = {}): { closed: boolean; missing: string[] } {
  const report = evaluateCheckpointOutput(checkpoint, text, facts);
  const missing = [...report.missing];
  const escaped = checkpoint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mention = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "iu");
  const lines = text.split("\n").filter((line) => mention.test(line) || /CHECKPOINT|STATUS/iu.test(line));
  const closing = lines.some((line) => /(?:ZAMKNIĘT|WYKONAN|CLOSED|✅)/u.test(line) || (report.notApplicable !== null && /N\/A|NIE\s+DOTYCZY/iu.test(line)));
  // A register on one line names closed and open steps ("zamknięte CP-1a i CP-1b; otwarty CP-1c-skan"): only the part
  // naming this step counts (live case 2026-12-25: the strategy and the frame, both done, ran again, 3 minutes each).
  const open = lines
    .flatMap((line) => line.split(/[;.](?=\s|$)|,?\s+(?=(?:a\s+)?otwart\p{L}*\s*:?\s+\[?CP-)/iu))
    .some((part) => mention.test(part) && /(?:OTWART|OCZEKUJE|○|⛔|GATE-STOP|BLOKUJ|NIEZAMKNIĘT|NIE\s+ZAMKNIĘT|DO\s+WYKONANIA)/iu.test(part));
  if (!closing) missing.push(`STATUS_ZAMKNIECIA_${checkpoint}`);
  if (open) missing.push(`STATUS_OTWARTY_${checkpoint}`);
  return { closed: missing.length === 0, missing };
}

/**
 * analiza-sadowa-v6: what each checkpoint's message must hold (SKILL.md, "Format wyniku" of each pass).
 * The final report keeps its own output gate (deterministic-workflow.ts); the earlier ones were closed on
 * the audit alone, whatever the message held.
 */
const COURT_CHECKPOINT_PARTS: Record<string, Array<[RegExp, string]>> = {
  SD_VER_COMPLETE: [[/SD-(?:INW|REJ)/u, "SD-INW (rejestr plików D[id])"], [/SD-VER/u, "SD-VER (wszystkie D[id] odczytane)"]],
  PASS_I_ISOLATION_CLEAN: [[/MAPA\s+FAKTYCZNA/iu, "MAPA FAKTYCZNA (chronologia, podmioty, kwoty/daty, dokumenty)"]],
  PASS_II_SOURCES_VERIFIED: [[/MACIERZ\s+FAKT[\s-]*NORMA/iu, "MACIERZ FAKT-NORMA (normy z ELI, RZĄD 1)"]],
  FIRST_VERIFICATION_COMPLETE: [[/(?<![\w-])W4(?![\w-])|WERYFIKACJA\s+PIERWSZA/iu, "WERYFIKACJA PIERWSZA W1-W4 (z listą korekt W4)"]],
  FINAL_VERIFICATION_COMPLETE: [
    [/(?<![\w-])P5(?![\w-])/u, "AUTOKOREKTA P1-P5"],
    [/(?<![\w-])O5(?![\w-])|WERYFIKACJA\s+OSTATECZNA/iu, "WERYFIKACJA OSTATECZNA O1-O5"]
  ],
  FINAL_GATE_APPROVED: [[/GATE[^\n]{0,40}(?:TAK|NIE)/u, "GATE: ZATWIERDZONE TAK albo NIE z listą braków"]]
};

export function courtCheckpointGaps(checkpoint: string, text: string): string[] {
  return (COURT_CHECKPOINT_PARTS[checkpoint] ?? []).filter(([pattern]) => !pattern.test(text)).map(([, label]) => label);
}

/** The court analysis's gate before the final report closed with NIE (not the template "TAK / NIE"). */
export function finalGateRefused(text: string): boolean {
  return text.split("\n").some((line) => {
    if (!/GATE|BRAMK|ZATWIERDZON/iu.test(line) || /TAK\s*\/\s*NIE/u.test(line)) return false;
    return /ZATWIERDZON\p{L}*[\s*:=—–-]*(?:❌\s*)?NIE(?!\p{L})|(?:GATE|BRAMK\p{L}*)[^\n]{0,60}[:=—–-][\s*]*(?:❌\s*)?NIE(?!\p{L})/iu.test(line);
  });
}
