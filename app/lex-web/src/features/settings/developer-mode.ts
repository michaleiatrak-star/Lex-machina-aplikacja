import { createContext, useContext } from "react";
import { currentLocale, t } from "../../i18n";

/**
 * Developer mode: whether the app shows what matters only to a programmer (the
 * execution journal, skills and modules of a turn, gates, checkpoint ids, token
 * counters, error codes and traces). Off (the default) the lawyer sees the answer,
 * its sources, documents and the decisions asked of them, and errors in one plain
 * sentence. Kept per user in the app's local storage, like the last used model.
 */

function storageKey(userId: string): string {
  return `lex.developerMode.${userId}`;
}

export function loadDeveloperMode(userId: string): boolean {
  try {
    return window.localStorage.getItem(storageKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function saveDeveloperMode(userId: string, enabled: boolean): void {
  try {
    if (enabled) window.localStorage.setItem(storageKey(userId), "1");
    else window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage unavailable (private window): the switch holds for this session only.
  }
}

export const DeveloperModeContext = createContext(false);

export function useDeveloperMode(): boolean {
  return useContext(DeveloperModeContext);
}

export const PLAIN_ERROR = "Nie udało się przygotować odpowiedzi. Spróbuj ponownie.";

const PLAIN_BLOCKED =
  "Nie udało się przygotować odpowiedzi, która przeszłaby kontrolę jakości. Spróbuj ponownie albo doprecyzuj pytanie.";

// Process pleading checkpoints in words (CP-REJESTR of pisma-procesowe-v3).
export const CHECKPOINT_LABELS: Readonly<Record<string, string>> = {
  "CP-1a": "Weryfikacja roszczenia",
  "CP-1b": "Wybór strategii",
  "CP-1c-skan": "Przegląd kompletności dowodów",
  "CP-PD": "Uporządkowanie dowodów",
  "CP-FSL-D": "Powiązanie faktów z dokumentami",
  "CP-1c-macierz": "Zestawienie dowodów i twierdzeń",
  "CP-1c-lancuch": "Łańcuch dowodowy",
  "CP-1d-anomalie": "Nieprawidłowości w dokumentach",
  "CP-1d": "Poszlaki i kontekst",
  "CP-W1": "Rama pisma i strategia",
  "CP-PRE-W2": "Weryfikacja przed projektem",
  "CP-ATAK": "Krytyczny przegląd projektu",
  "CP-PODMIOT": "Kontrola stron i podmiotów",
  "CP-QUALITY": "Kontrola jakości prawnej",
  "CP-AUDYT": "Kontrola końcowa",
  "CP-PEER": "Recenzja końcowa"
};

/** A checkpoint in words; an unknown id is named only as a step. */
export function checkpointLabel(checkpoint: string): string {
  return CHECKPOINT_LABELS[checkpoint] ?? "Kolejny krok";
}

// Stages of a turn as the runtime names them (execution-steps.ts), in a lawyer's words.
const PHASE_LABELS: Readonly<Record<string, string>> = {
  PREPARE: "Ochrona danych w wiadomości i plikach",
  ROUTING: "Rozpoznanie zagadnienia prawnego",
  SKILLS: "Przygotowanie sposobu pracy",
  MODEL: "Analiza prawna",
  VERIFY: "Weryfikacja przepisów i źródeł",
  RESTORE: "Przywrócenie danych w odpowiedzi"
};

export function phaseLabel(key: string, label: string, developer: boolean): string {
  return developer ? label : (PHASE_LABELS[key] ?? label);
}

// Executive skills by what they do for the lawyer.
const SKILL_LABELS: Readonly<Record<string, string>> = {
  "analiza-sadowa-v6": "analiza sądowa",
  "analizator-dowodow-v3": "analiza dowodów",
  "analizator-przepisow-v2": "analiza przepisów",
  "analizator-umow-v1": "analiza umowy",
  "chronologia-sprawy-v1": "chronologia sprawy",
  "orzeczenia-sadowe-v2": "orzecznictwo",
  "pisma-procesowe-v3": "pismo procesowe",
  "pisma-proste-v2": "pismo proste",
  "przesluchanie-swiadkow-v2-min90": "przesłuchanie świadków",
  "przewodnik-prawny-v2": "przewodnik prawny",
  "raport-klienta-v1": "raport dla klienta",
  "raport-sytuacyjny-v2": "raport sytuacyjny"
};

export function skillLabel(name: string, developer: boolean): string {
  return developer ? name : (SKILL_LABELS[name] ?? "dalsza analiza");
}

/**
 * The line under a message. Off: only what tells the lawyer something (a file's
 * name, an automatic step in words); routing, skills, tokens, model and gate
 * counters are dropped.
 */
export function plainMeta(meta: string): string {
  if (meta.startsWith("dokument:")) return meta;
  if (meta.startsWith("automatycznie")) {
    return meta
      .split(" · ")
      .map((item) => stripStepIds(item))
      .join(" · ");
  }
  return "";
}

// "krok AU-F0 — Intake: tryb (INTAKE-GAP)" -> "krok Intake: tryb"; a bare CP id -> its label.
function stripStepIds(text: string): string {
  return text
    .replace(/\b(CP-[A-Za-z0-9-]+)\b(?! —)/g, (id) => CHECKPOINT_LABELS[id] ?? id)
    .replace(/\b[A-Z][A-Z0-9]*(?:[-_][A-Z0-9][A-Za-z0-9]*)+ — /g, "")
    .replace(/\b[A-Z][A-Z0-9]*(?:[-_][A-Z0-9][A-Za-z0-9.]*)+-(?=\p{Lu}\p{Ll})/gu, "")
    .replace(/\s*\([A-ZĄĆĘŁŃÓŚŹŻ0-9]+(?:[-_][A-ZĄĆĘŁŃÓŚŹŻ0-9]+)+\)/g, "");
}

/** A step of a checkpoint workflow ("AU-F0 — Intake: ..."): the words only when off. */
export function plainStepLabel(label: string, developer: boolean): string {
  return developer ? label : stripStepIds(label);
}

/**
 * Text of a system message (an error, a blocked turn, a workflow note) for a lawyer:
 * no codes, no "Przyczyna" block of gates, no stack of identifiers.
 */
export function plainSystemText(content: string): string {
  if (/^Nie udało się zaprezentować odpowiedzi z powodu blokady/.test(content)) return PLAIN_BLOCKED;
  if (/^Nie udało się wykonać sesji:/.test(content)) return PLAIN_ERROR;
  if (/zablokował wykonanie: [A-Z_]+/.test(content)) {
    return "Nie udało się wykonać tego etapu pracy. Spróbuj ponownie; jeśli się powtórzy, rozpocznij nowy etap.";
  }
  let text = content.replace(/\n\nPrzyczyna:\n[\s\S]*$/, "");
  text = text.replace(/^(Nie udało się utworzyć pliku pisma): [^\n]*?\. (Możesz poprosić)/, "$1. $2");
  text = text
    .replace(/\s*Szczegóły: [\s\S]*$/, "")
    .replace(/\s*\((?:kod|Kod): [^)]*\)/g, "")
    .replace(/\s*Kod: [A-Z0-9_:,.-]+\.?/g, "")
    .replace(/jeśli się powtórzy, zgłoś kod: [^\s.]+/g, "jeśli się powtórzy, skontaktuj się z administratorem")
    .replace(/walidacja HYBRID-VAL/g, "końcowa kontrola pisma")
    .replace(/\s*\(HYBRID-VAL[^)]*\)/g, "")
    .replace(/ po walidacji HYBRID-VAL/g, " po końcowej kontroli");
  return stripStepIds(text).trim() || PLAIN_ERROR;
}

/**
 * An answer for a lawyer: checkpoint ids in headings and notices by their names
 * (the server joins automatic steps under "## CP-..."). The legal text is not touched.
 */
// Wiersze kontrolne modułów (CN-GATE, WYJ-GATE S1-S4, REM-GATE, wynik bramki, tryb zdegradowany):
// ślad wykonania dla audytu, nie treść dla prawnika ani laika. Widoczne w trybie dewelopera.
const QUALITY_GATE_LINE =
  /^\s*(?:#{1,6}\s*)?(?:[-*]\s*)?(?:\*\*)?\s*(?:(?:CN|WYJ|REM)-GATE\b|(?:CN|REM)-\d+\b|Oś sporu \d+\s*:|S[1-4](?:\s*[(–—:-]|\s+\p{L}+(?:\s+\p{L}+)?\s*[:)]|\s*\*\*)|→\s*WYNIK:|TRYB\s+ZDEGRADOWANY)/u;

// Sekcje kontrolne pisane przez model (test 500, C12 na żywo: forma 0 we wszystkich przypadkach):
// ślad routingu KROK 3A, „Kontrole przy tej odpowiedzi”, bloki z etykietą bramki (CN/OŚ/WYJ/REM-GATE).
// Usuwane razem z treścią: listy, wcięcia, blok kodu i kolejne wiersze z etykietą do pierwszego
// zwykłego akapitu, nagłówka albo zastrzeżenia.
const CONTROL_SECTION =
  /^\s*(?:#{1,6}\s*)?(?:[-*]\s*)?(?:\*\*)?\s*(?:Ślad routingu\b|Bloki techniczne\b|Bramki (?:routera|kontrolne|jakości)\b|Kontrol[ae](?: wykonane)? przy tej odpowiedzi|Kontrol[ae] techniczn|Ścieżka:(?:\*\*)?\s*tryb\b|[^*\n]{0,80}\b(?:CN|OŚ|WYJ|REM)-GATE\b)/iu;
// "CN-GATE" alone on its line, its list after a blank line (live 2026-11-15, art. 245 KK): a heading.
const BARE_GATE_LABEL = /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(?:CN|OŚ|WYJ|REM)-GATE\s*(?:\*\*)?\s*[:.]?\s*(?:\*\*)?\s*$/u;
const HEADING_ONLY = /^\s*(?:#{1,6}\s+.+|(?:[-*]\s*)?\*\*[^*\n]+\*\*\s*:?)\s*$/u;
const SECTION_BODY = /^\s*(?:$|[-*•]\s|\d{1,2}[.)]\s)|^\s{2,}\S/u;

// The routing trace also comes as a bare code block ("```\nTRYB: LAIK\nPRIMARY: …\n```",
// test 500, C12-008): a fenced block of the router's own keys is the trace, heading or not.
const TRACE_KEYS = /^\s*(?:[-*]\s*)?(?:TRYB|PRIMARY|SECONDARY|ODRZUCONE|PROFIL|ODROCZONE|WERSJA ROUTERA|ROUTER-WCZYTANY):/u;

function routingTraceBlockEnd(lines: string[], start: number): number {
  if (!/^\s*```\s*$/u.test(lines[start]!)) return -1;
  const close = lines.findIndex((line, at) => at > start && /^\s*```/u.test(line));
  if (close < 0) return -1;
  const body = lines.slice(start + 1, close).filter((line) => line.trim());
  return body.length > 0 && body.every((line) => TRACE_KEYS.test(line) || /^\s+\S/u.test(line)) && body.some((line) => /PRIMARY:/u.test(line)) ? close : -1;
}

// "<details><summary>Dane techniczne (dla prawnika)</summary> … </details>" and "<details>" with
// "<summary>Ślad routingu (techniczny)</summary>" on the next line: the model's own fold for the
// trace (PRIMARY, router version, CN/WYJ-GATE, modules read; live C12-008, C13-013).
const TECHNICAL_SUMMARY = /<summary>\s*(?:\*\*)?\s*(?:Dane techniczne|Ślad\b|Kontrol[ae]\b)/iu;

function technicalDetailsEnd(lines: string[], start: number): number {
  if (!/^\s*<details\b/iu.test(lines[start]!)) return -1;
  const summaryLine = lines.slice(start, start + 3).find((line) => /<summary>/iu.test(line));
  if (!summaryLine || !TECHNICAL_SUMMARY.test(summaryLine)) return -1;
  return lines.findIndex((line, at) => at >= start && /<\/details>/iu.test(line));
}

// REM-GATE says what is missing and how far the sources carry the answer: the user reads it,
// under plain labels (user 2026-11-15). "⬛ BLOKADA" there is a gap only a document closes, not a
// blocked answer, so it reads "LUKA". REM-3 that does not apply is left out. REM-1 (a dismissed claim paired with
// its alternative) and a REM-2 without an open gap ("braki ujęto wariantowo") prove the module's work, not the
// answer: "Oddalone roszczenia i zarzuty: …" closed every benchmark answer (user, 2026-12-31).
const REM_LABEL = /^(\s*(?:[-*•]\s*)?(?:\*\*)?\s*)REM-([0-4])\b(?:\s+[\p{L} ]{0,30}?)?\s*(?:\*\*)?\s*[:.]\s*(?:\*\*)?/u;
const REM_HEADING = /^\s*(?:#{1,6}\s*)?(?:[-*]\s*)?(?:\*\*)?\s*REM-GATE\s*(?:\*\*)?\s*[:.]?\s*(?:\*\*)?\s*$/u;
const remNames = () => [t("Sprawdzone źródła"), "", t("Braki"), t("Akty niewiążące"), t("Pokrycie źródłami")];
const REM_NOT_APPLICABLE = /nie\s+dotyczy|brak\s+obszar/iu;
// Closed: nothing missing, or each missing fact already has its answer ("rozstrzygnięty wariantowo", "decyzja → ostateczność").
const CLOSED_GAP = /nie\s+dotyczy|brak\s+(?:brak|luk)|rozstrzygni\p{L}*[^.]{0,60}(?:wariant|warunk)|(?:wariant|warunk)\p{L}*[^.]{0,40}rozstrzyg|→/iu;
const OPEN_GAP = /⬛|blokad|(?<!\p{L})luk[aięą](?!\p{L})/iu;

function plainRemLine(line: string): string | null {
  const label = REM_LABEL.exec(line);
  if (!label) return line;
  const index = Number(label[2]);
  const rest = line.slice(label[0].length).trim();
  if (index === 1 || (index === 3 && REM_NOT_APPLICABLE.test(rest))) return null;
  // Left out only when the line itself says the gap is closed; anything else is shown.
  if (index === 2 && CLOSED_GAP.test(rest) && !OPEN_GAP.test(rest)) return null;
  // The model's own bold ("- **REM-0:**") is in the prefix: kept, it gave "- ****Sprawdzone źródła:**"
  // (X P 19/26 test, 2026-12-22).
  const prefix = label[1]!.replace(/\*\*\s*$/u, "");
  return `${prefix}**${remNames()[index]!}:** ${rest}`.trimEnd();
}

function plainRemBlockLine(line: string): string {
  return line
    .replace(/⬛\s*BLOKADA\b/gu, `⬛ ${t("LUKA")}`)
    .replace(/(:|(?<=\S)\s*[–—-])\s*(CIENKA|CZĘŚCIOWA|PEŁNA)(?!\p{L})/gu, (_match, sign: string, level: string) =>
      `${sign === ":" ? sign : ` ${sign.trim()}`} ${t(level === "CIENKA" ? "słabe" : level === "PEŁNA" ? "pełne" : "częściowe")}`
    );
}

export function plainRemGate(lines: string[]): string[] {
  const out: string[] = [];
  let inBlock = false;
  // Indent of a REM line left out: its own list goes with it, else "Sąd uzna karę → …" stood with no heading of its own
  // (live court analysis 2026-12-31).
  let dropped = -1;
  const indent = (line: string) => /^\s*/u.exec(line)![0].length;
  for (const line of lines) {
    if (dropped >= 0) {
      if (line.trim() && indent(line) > dropped && !REM_LABEL.test(line)) continue;
      dropped = -1;
    }
    if (REM_HEADING.test(line)) {
      inBlock = true;
      out.push(`**${t("Braki i pokrycie źródłami")}**`);
      continue;
    }
    const isRem = REM_LABEL.test(line);
    if (inBlock && !isRem && (!line.trim() || !/^\s{2,}\S|^\s*[-*•→]/u.test(line))) inBlock = false;
    if (isRem) inBlock = true;
    if (!inBlock) {
      out.push(line);
      continue;
    }
    const plain = plainRemLine(line);
    if (plain !== null) out.push(plainRemBlockLine(plain));
    else dropped = indent(line);
  }
  // A block whose lines all went leaves no heading.
  const heading = `**${t("Braki i pokrycie źródłami")}**`;
  return out.filter((line, index) => line !== heading || /^\s*(?:[-*•→]|\*\*|\p{L})/u.test(out[index + 1] ?? ""));
}

function withoutControlSections(lines: string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const details = technicalDetailsEnd(lines, index);
    if (details >= 0) {
      index = details;
      continue;
    }
    const trace = routingTraceBlockEnd(lines, index);
    if (trace >= 0) {
      index = trace;
      continue;
    }
    if (!CONTROL_SECTION.test(lines[index]!)) {
      kept.push(lines[index]!);
      continue;
    }
    let next = index + 1;
    while (next < lines.length) {
      const line = lines[next]!;
      if (/^\s*```/u.test(line)) {
        const close = lines.findIndex((other, at) => at > next && /^\s*```/u.test(other));
        next = close < 0 ? lines.length : close + 1;
        continue;
      }
      if (/^\s*⚖/u.test(line) || /^\s*#{1,6}\s/u.test(line) && !CONTROL_SECTION.test(line)) break;
      // After a blank line only another control label continues; a list there is the answer's.
      // A bare heading ("**Kontrole przy tej odpowiedzi**") keeps its list after a blank line;
      // a label with its text on the line ("**WYJ-GATE.** Brak wyjątków.") is the whole block.
      if (!line.trim() && !(next === index + 1 && (HEADING_ONLY.test(lines[index]!) || BARE_GATE_LABEL.test(lines[index]!)))) {
        const following = lines.slice(next + 1).find((other) => other.trim());
        if (!following || !CONTROL_SECTION.test(following)) break;
      }
      // "REM-0 próby: …" with its indented list under "REM-GATE": the same block (live 2026-11-15, SDI 8/12).
      if (!SECTION_BODY.test(line) && !CONTROL_SECTION.test(line) && !QUALITY_GATE_LINE.test(line)) break;
      next += 1;
    }
    index = next - 1;
  }
  return kept;
}

// The model's own work trace (live test 2026-11-15): "Wykonane: V-SYG-0 …, verify_case_reference →
// OUT_OF_SCOPE …", "Status wg prawny-router-v3/references/HARD-GATES-ORZECZNICTWO.md", "Aplikacja
// skierowała tę sprawę do `orzeczenia-sadowe-v2` … dociągnąłem `dr-04-…/SKILL.md`": skill files and
// tool names are developer information, not part of the answer.
const SKILL_FILE = /\b[a-z0-9]+(?:-[a-z0-9]+)*-v\d+\/[\w./-]*\.md\b|\bdr-\d{2}-[a-z-]+(?:\/[\w./-]+)?\b|\b(?:shared|references|modules)\/[\w./-]+\.md\b/u;
const TOOL_NAME = /\b(?:verify_[a-z_]+|search_[a-z_]+|fetch_[a-z_]+|web_search|read_[a-z_]+|lookup_[a-z_]+)\b/gu;
// "Ślad: PRIMARY orzeczenia-sadowe-v2, Faza 1-0 A …", "Faza 1-Z: brak trafienia …", "Aplikacja skierowała
// tę sprawę do `orzeczenia-sadowe-v2`" (live test 2026-11-15, SDI 8/12): the skill's own path, not the answer.
const TRACE_LABEL = /^\s*(?:[-*•]\s*)?(?:\*\*)?\s*(?:Ślad(?:\s+pracy)?(?:\*\*)?\s*:|Faza\s+\d+-[0-9A-Z]+\b)/u;
const SKILL_ID = /`?\b(?:[a-z]+-)+v\d+\b`?/u;
export function isWorkTraceLine(line: string): boolean {
  return (
    SKILL_FILE.test(line) ||
    (line.match(TOOL_NAME)?.length ?? 0) >= 2 ||
    TRACE_LABEL.test(line) ||
    (SKILL_ID.test(line) && /\b(?:PRIMARY|SECONDARY|skill\w*|skierowa\w*|routing\w*|ścieżk\w*)\b/iu.test(line))
  );
}

// One tool name left in a sentence or a table row: its meaning in words.
const TOOL_WORDS: Readonly<Record<string, string>> = {
  verify_case_reference: "sprawdzenie sygnatury",
  verify_case_quote: "sprawdzenie cytatu z orzeczenia",
  verify_legal_reference: "sprawdzenie przepisu w ELI",
  verify_interpretation: "sprawdzenie interpretacji",
  search_case_law: "wyszukiwarka orzeczeń",
  search_case_law_library: "biblioteka orzeczeń",
  read_case_law_text: "odczyt tekstu orzeczenia",
  search_federated_legal_sources: "wyszukiwanie w źródłach prawnych",
  web_search: "wyszukiwarka internetowa"
};

export function withoutToolNames(line: string): string {
  return line
    .replace(/\s*\(\s*`?((?:verify|search|fetch|read|lookup)_[a-z_]+|web_search)`?((?:,[^)]*)?)\)/gu, (_match, tool: string, rest: string) =>
      TOOL_WORDS[tool] ? ` (${TOOL_WORDS[tool]}${rest ?? ""})` : rest ? ` (${rest.replace(/^,\s*/u, "")})` : "")
    .replace(/`?\b((?:verify|search|fetch|read|lookup)_[a-z_]+|web_search)\b`?/gu, (_match, tool: string) => TOOL_WORDS[tool] ?? "narzędzie aplikacji");
}

// A model told to answer in one paragraph writes the gates inside it ("… pojazdu. **CN-GATE:** czasowy — TAK
// … **REM-GATE:** … ⚠️ [PRZEPIS …]", ChatGPT, 2026-12-23): each gate on its own line, the
// application's warning after it on another, so only the gates are left out.
const INLINE_GATE = /(?<=[^\s|>*-])[ \t]+(?=\*\*(?:CN|WYJ|REM)-GATE\b[^*\n]{0,40}\*\*)/gu;
function gatesOnOwnLines(content: string): string {
  if (!INLINE_GATE.test(content)) return content;
  INLINE_GATE.lastIndex = 0;
  return content
    .replace(INLINE_GATE, "\n")
    .split("\n")
    .map((line) => (/^\*\*(?:CN|WYJ|REM)-GATE\b/u.test(line) ? line.replace(/[ \t]+(?=⚠️)/gu, "\n") : line))
    .join("\n");
}

// The three tests of the CN gate as a table ("| Oś | CN-1 czas | CN-2 podmiot | …") under "Kontrola metodyczna (poza
// memorandum)" or "Aneks: kontrola podstaw": the table goes, with the heading that opens it (K-02, K-04, 2026-12-31).
const GATE_TABLE = /^\s*\|.*\b(?:CN|REM)-\d\b/u;
const GATE_NAME = /\b(?:CN|WYJ|OŚ|REM)-GATE\b/u;
const TABLE_ROW = /^\s*\|/u;
const CONTROL_HEADING = /^\s*(?:#{1,6}\s+)?(?:\*\*)?[^|\n]{0,60}\bkontrol[aei]\b[^|\n]{0,80}$/iu;
function withoutGateTables(lines: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!GATE_TABLE.test(lines[index]!) || !/^\s*\|[\s:|-]+$/u.test(lines[index + 1] ?? "")) {
      out.push(lines[index]!);
      continue;
    }
    while (index + 1 < lines.length && TABLE_ROW.test(lines[index + 1]!)) index += 1;
    // The gate's own label ("**CN-GATE**") and the heading above it opened the table.
    for (;;) {
      let last = out.length - 1;
      while (last >= 0 && !out[last]!.trim()) last -= 1;
      if (last < 0 || !HEADING_ONLY.test(out[last]!) || !(CONTROL_HEADING.test(out[last]!) || GATE_NAME.test(out[last]!))) break;
      out.splice(last);
    }
  }
  return out;
}

// The workflow's own checkpoints as a table ("| AU-F0 | ✅ … |", "| AU-STRIP | ✅ … |") under a finished contract (live
// run 2026-12-31): what the application follows. A table with a step not done is shown.
const CHECKPOINT_ROW = /^\s*\|\s*[*`]*(?:AU|CP|AD|SD|KM|RT|ST)-[A-Z0-9][A-Za-z0-9-]*[*`]*\s*\|/u;
function withoutCheckpointTables(lines: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (TABLE_ROW.test(lines[index]!) && /^\s*\|[\s:|-]+$/u.test(lines[index + 1] ?? "")) {
      let end = index + 2;
      while (end < lines.length && TABLE_ROW.test(lines[end]!)) end += 1;
      const rows = lines.slice(index + 2, end);
      if (rows.length > 2 && rows.every((row) => CHECKPOINT_ROW.test(row)) && !rows.some((row) => /⛔|❌|⚠️/u.test(row))) {
        index = end - 1;
        // "## Ślad kroków" opened the table and stood alone without it (live contract 2027-01-01).
        let heading = out.length - 1;
        while (heading >= 0 && !out[heading]!.trim()) heading -= 1;
        if (heading >= 0 && HEADING_ONLY.test(out[heading]!) && /krok|etap|checkpoint|ślad|przebieg/iu.test(out[heading]!)) out.splice(heading);
        continue;
      }
    }
    out.push(lines[index]!);
  }
  return out;
}

/** "## 8. Bramki" whose every line was a hidden control: a heading with nothing under it is left out as well. */
const HASH_HEADING = /^\s*(#{1,6})\s+\S/u;
function withoutEmptiedHeadings(shown: string[], written: string[]): string[] {
  const empty = (lines: string[], at: number) => {
    const level = HASH_HEADING.exec(lines[at]!)![1]!.length;
    const next = lines.slice(at + 1).find((line) => line.trim() && !/^\s*-{3,}\s*$/u.test(line));
    return next === undefined || (HASH_HEADING.exec(next)?.[1]?.length ?? 7) <= level;
  };
  return shown.filter((line, at) => {
    if (!HASH_HEADING.test(line) || !empty(shown, at)) return true;
    const before = written.indexOf(line);
    return before < 0 || empty(written, before);
  });
}

// "Sprawdziłem przepisy i rozporządzenia w ELI, podsumowuję wynik.": what the model does next, said to itself.
const WORK_NOTE = /^\s*(?:Sprawdził[ae]m|Zweryfikował[ae]m|Odczytał[ae]m|Mam\s+(?:już\s+)?(?:komplet|wszystk))[^.\n]{0,160}?(?:podsumowuję|piszę|przygotowuję|przechodzę\s+do|formułuję|redaguję)[^.\n]{0,80}\.\s*$/u;

export function withoutQualityGateLines(written: string): string {
  // "&nbsp;" alone on a line as the letter's spacing stood on the screen as six characters (live 2026-12-31).
  const content = gatesOnOwnLines(written.replace(/^[ \t]*(?:&nbsp;[ \t]*)+$/gmu, "").replace(/&nbsp;/gu, "\u00a0"));
  const lines = content.split("\n");
  const kept = withoutControlSections(plainRemGate(withoutCheckpointTables(withoutGateTables(lines))))
    .filter((line) => !WORK_NOTE.test(line))
    .map((line) => line.replace(/REJESTR KROKÓW \(ST-FINAL, potwierdzony przez aplikację\):/u, `${t("Stan pisma (sprawdzony przez aplikację)")}:`)).filter((line) => !QUALITY_GATE_LINE.test(line) && !isWorkTraceLine(line));
  const plain = withoutEmptiedHeadings(kept, lines).map(withoutToolNames);
  if (kept.length === lines.length) return plain.join("\n");
  return plain.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

const EVIDENCE_MODES: Readonly<Record<string, string>> = { A: "analiza jednej strony", B: "dwustronny", C: "przygotowawczy" };

/**
 * Step codes of the working path in a lawyer's words (report on 0.2.61, claim of 2026-12-24:
 * "✅ CHECKPOINT [CP-1b] MOD-STRATEGIA-WYBOR", "CN-1 czasowy"). Only what is shown changes;
 * the stored answer keeps the codes the application reads.
 */
export function plainStepCodes(content: string): string {
  return content
    .replace(
      /CHECKPOINT\s+\[(CP-[A-Za-z0-9-]+)\][^\n]*?—\s*(ZAMKNIĘTY(?:\s+Z\s+BRAKAMI)?)(?:\s*\(BRAK-DOK:\s*(\d+)[^)\n]*\))?/gu,
      (_line, id: string, state: string, missing?: string) =>
        `Krok „${checkpointLabel(id)}” ${/BRAKAMI/u.test(state) ? "zamknięty z brakami" : "zamknięty"}${missing ? ` (brakujące dokumenty: ${missing})` : ""}`
    )
    .replace(/\[?\b(CP-[A-Za-z0-9-]*[A-Za-z0-9])\b\]?/gu, (code: string, id: string) => (CHECKPOINT_LABELS[id] ? `„${CHECKPOINT_LABELS[id]}”` : code))
    .replace(/\bRaport checkpointu\b/gu, "Podsumowanie kroku")
    // The evidence skill's own modes and its completeness scan (live run 2026-12-31).
    .replace(/\bMODE=[ABC](?:\+[ABC])*\s*\(([^()\n]+)\)/gu, "$1")
    .replace(/\bMODE=[ABC]:\s*/gu, "")
    .replace(/\bMODE=([ABC](?:\+[ABC])*)/gu, (_all, modes: string) => `„${modes.split("+").map((mode) => EVIDENCE_MODES[mode]).join(" + ")}”`)
    .replace(/\bCHECKPOINT\s+SD-VER:\s*/gu, "Kontrola: ")
    .replace(/\bSD-VER:\s*(?=skan\s+kompletności)/gu, "")
    .replace(/\s*\(SD-VER\)/gu, "")
    .replace(/\bSD-VER\b/gu, "kontroli kompletności")
    .replace(/\bCN-[123]\s+(?=(?:czasowy|podmiotowy|przedmiotowy)\b)/gu, "Zakres ")
    .replace(/\bBRAK-DOK\b/gu, "brakujące dokumenty");
}

export function plainAnswerText(content: string): string {
  return plainStepCodes(cleanAnswerText(content));
}

// "Nie powołuję przepisów, dlatego bloki CN-GATE, WYJ-GATE i REM-GATE nie mają zastosowania.": the end of seven steps of
// one chronology (live run 2026-12-31). The gates' names say nothing to the reader; the reason before them stays.
const GATES_DO_NOT_APPLY =
  /(?:(?<=[.!?]|^)([ \t]*)[^.,!?\n]{0,40}?|,\s*(?:dlatego|więc|zatem)\s+)(?:(?:blok|bramk)\p{L}*\s+)?(?:\p{Lu}{2,4}-GATE(?:\s*(?:,|i|oraz)\s*)?)+\s*nie\s+(?:mają|ma)\s+(?:tu(?:taj)?\s+)?zastosowania\s*\./gmu;

function cleanAnswerText(content: string): string {
  return withoutQualityGateLines(content.replace(GATES_DO_NOT_APPLY, (_all, sentence?: string) => (sentence === undefined ? "." : "")))
    // The hash ties a judgment to its evidence for the application; to the reader it is noise in a copied note.
    .replace(/[ \t]*🔗\s*\[CASE-SUPPORT:[a-f0-9]{20}\]/giu, "")
    .replace(/✅\s*\[CASE-QUOTE:[a-f0-9]{20}\]/giu, "✅ [cytat zgodny z orzeczeniem]")
    .replace("Weryfikacja źródeł lub śladu Gate I nie jest kompletna.", "Weryfikacja źródeł nie jest kompletna.")
    .replace(
      /^Etap nie został zamknięty: w tej turze odmówiono kroku \(.*?\)\. Odpowiedź poniżej jest robocza; powtórz etap, aby zamknąć go z pełnym śladem audytu\./mu,
      "Etap nie został zamknięty. Odpowiedź poniżej jest robocza; powtórz etap."
    )
    .replace(/^(#{1,6}) (CP-[A-Za-z0-9-]+)\s*$/gm, (_line, hashes: string, id: string) => `${hashes} ${checkpointLabel(id)}`)
    .replace(/\*\*Projekt pisma nie został zaktualizowany \((CP-[A-Za-z0-9-]+)\):\*\*/g, "**Projekt pisma nie został zaktualizowany:**");
}

/**
 * A message the app sent for the user (a chosen next stage names its skill for the
 * server): the choice in words. What the user typed stays as typed.
 */
export function plainUserText(content: string): string {
  const handoff = /^Następny etap pipeline'u: (\S+?)\. (Wynik powyżej jest zadowalający)?/u.exec(content);
  if (!handoff) return content;
  const label = skillLabel(handoff[1]!, false);
  return handoff[2] ? `Przygotuj dokument: ${label}.` : `Dalsza analiza: ${label}.`;
}

/** What a message shows: everything in developer mode, the lawyer's view otherwise. */
type ShownMessage = { role: string; content: string; plainContent?: string };
const shownAnswers = new WeakMap<ShownMessage, { content: string; locale: string; text: string }>();

export function visibleContent(message: ShownMessage, developer: boolean): string {
  if (developer) return message.content;
  if (message.plainContent) return message.plainContent;
  if (message.role === "system") return plainSystemText(message.content);
  if (message.role !== "assistant") return plainUserText(message.content);
  // Cleaned once per answer, not on every drawing of the conversation (7 ms a typed letter with 20 answers, 2026-12-23).
  const locale = currentLocale();
  const known = shownAnswers.get(message);
  if (known && known.content === message.content && known.locale === locale) return known.text;
  const text = plainAnswerText(message.content);
  shownAnswers.set(message, { content: message.content, locale, text });
  return text;
}

// Errors with a step the lawyer can take, in their words (the rest: one plain sentence).
const PLAIN_ERRORS: Readonly<Record<string, string>> = {
  // The user stopped the answer: not a failure.
  EXECUTION_CANCELLED: "Odpowiedź zatrzymana. Tekst napisany do tej chwili jest powyżej jako roboczy.",
  ACCOUNT_SESSION_CLI_NOT_INSTALLED:
    "Nie można połączyć asystenta z kontem dostawcy. Jeśli zarządzasz połączeniem, sprawdź je w Ustawieniach → Połączenie z asystentem. W pozostałych przypadkach skontaktuj się z administratorem.",
  ACCOUNT_SESSION_LOGIN_NOT_CONFIRMED: "Nie udało się potwierdzić logowania do konta modelu. Zaloguj się ponownie i spróbuj jeszcze raz.",
  ACCOUNT_SESSION_LOGIN_ADMIN_REQUIRED: "Konto modelu nie jest połączone. Poproś administratora aplikacji o jego połączenie.",
  PRIMARY_MODEL_NOT_READY: "Asystent nie jest gotowy do rozmowy. Sprawdź połączenie ponownie. Jeśli problem się powtórzy, skontaktuj się z administratorem.",
  PROVIDER_NOT_CONFIGURED: "Brakuje klucza dostawcy. Administrator może go dodać w Ustawieniach → Połączenie z asystentem.",
  CHAT_PRIVACY_GATE_FAILED:
    "Nie udało się zabezpieczyć danych osobowych przed wysłaniem, więc wiadomość nie została wysłana. Spróbuj ponownie; jeśli się powtórzy, skontaktuj się z administratorem.",
  DOCUMENT_NOT_REVIEWED:
    "Dokument nie jest jeszcze zatwierdzony. Otwórz go w aktach sprawy („Podgląd i zatwierdzenie”), sprawdź i zatwierdź.",
  DOCUMENT_ATTACHMENT_RESOLUTION_FAILED: "Nie udało się dołączyć wybranych fragmentów dokumentu. Wybierz je ponownie.",
  CONTRACT_STATE_REQUIRED: "Analiza umowy wymaga wyboru trybu dla tej sprawy. Wybierz go poniżej — wiadomość zostanie wysłana ponownie.",
  CONTRACT_CASE_REQUIRED: "Analiza umowy musi dotyczyć jednej sprawy. Dołącz plik umowy ze sprawy.",
  CONTRACT_ALREADY_COMPLETE: "Analiza umowy w tej sprawie jest już zakończona. Możesz rozpocząć nową poniżej.",
  PROCESS_PLEADING_STATE_REQUIRED: "Pismo procesowe powstaje etapami. Rozpocznij je poniżej — wiadomość zostanie wysłana ponownie.",
  PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED: "Pismo procesowe czeka na Twoją zgodę na rozpoczęcie. Zaakceptuj start poniżej.",
  PROCESS_PLEADING_CONFIRMATION_REQUIRED: "Pismo procesowe czeka na potwierdzenie bieżącego etapu: napisz „tak”, aby go zatwierdzić, lub napisz, co poprawić.",
  PROCESS_PLEADING_CASE_REQUIRED: "Pismo procesowe musi dotyczyć wybranej sprawy.",
  PROCESS_PLEADING_ALREADY_FINAL: "Pismo procesowe w tej sprawie jest już gotowe. Możesz rozpocząć nowe poniżej.",
  COURT_ANALYSIS_CASE_REQUIRED: "Analiza sądowa musi dotyczyć wybranej sprawy.",
  COURT_ANALYSIS_ALREADY_COMPLETE: "Analiza sądowa tej sprawy jest już zakończona. Możesz rozpocząć nową poniżej.",
  ORDERED_WORKFLOW_ALREADY_COMPLETE: "Ten etap pracy ze sprawą jest już zakończony. Możesz rozpocząć nowy poniżej.",
  ORDERED_WORKFLOW_CASE_REQUIRED: "Ta praca musi dotyczyć jednej sprawy. Dołącz pliki ze sprawy."
};

// Model failures by their reason (local model, provider account), in words.
const PLAIN_MODEL_REASONS: Readonly<Record<string, string>> = {
  LOCAL_MODEL_CONTEXT_OVERFLOW: "Rozmowa lub załączniki są za długie dla lokalnego modelu. Zawęź pytanie albo odznacz część plików.",
  LOCAL_MODEL_RESOURCE_EXHAUSTED: "Zabrakło pamięci komputera do przygotowania odpowiedzi. Odznacz część plików i spróbuj ponownie.",
  ACCOUNT_SESSION_AUTH_EXPIRED: "Połączenie z kontem dostawcy wygasło. Administrator może połączyć je ponownie w Ustawieniach → Połączenie z asystentem.",
  ACCOUNT_SESSION_NOT_SUBSCRIPTION_AUTH: "Połączenie z kontem dostawcy wygasło. Administrator może połączyć je ponownie w Ustawieniach → Połączenie z asystentem.",
  ACCOUNT_SESSION_SANDBOX_MISSING: "Grok nie może się uruchomić: brakuje programu bubblewrap, w którym na Linuksie pracuje odizolowany od plików. Zainstaluj pakiet bubblewrap (np. „sudo apt install bubblewrap”) i odśwież stan połączenia.",
  ACCOUNT_SESSION_CAPACITY: "Konto dostawcy osiągnęło limit zapytań. Odczekaj kilka minut i spróbuj ponownie.",
  ACCOUNT_SESSION_PLAN_UNSUPPORTED: "Plan konta dostawcy nie obsługuje tego połączenia. Poproś administratora o zmianę sposobu połączenia.",
  ACCOUNT_SESSION_EMPTY_RESPONSE: "Model nie zwrócił odpowiedzi. Ponów wiadomość albo zawęź pytanie.",
  ACCOUNT_SESSION_CLI_SPAWN_FAILED: "Nie udało się połączyć z kontem dostawcy. Administrator może sprawdzić połączenie w ustawieniach asystenta.",
  ACCOUNT_SESSION_CLI_INCOMPATIBLE: "Nie udało się połączyć z kontem dostawcy. Administrator może sprawdzić połączenie w ustawieniach asystenta."
};

/**
 * The error the lawyer sees for a failed turn: the technical message stays for
 * developer mode; otherwise a plain sentence (and what to do, where there is something).
 */
export function providerCause(technical: string): string | null {
  const text = technical.toLowerCase();
  if (/\b429\b|rate.?limit|too many requests|quota|insufficient_quota|limit zapyta/u.test(text)) {
    return "Dostawca osiągnął limit zapytań lub środków na koncie. Spróbuj ponownie za kilka minut. Jeśli to nie pomoże, poproś administratora o sprawdzenie konta.";
  }
  if (/\b401\b|\b403\b|invalid.?api.?key|incorrect api key|unauthori[sz]ed|authentication/u.test(text)) {
    return "Dostawca odrzucił klucz lub logowanie. Administrator może sprawdzić połączenie w ustawieniach asystenta.";
  }
  if (/\b(?:500|502|503|529)\b|overloaded|service unavailable|bad gateway/u.test(text)) {
    return "Usługa dostawcy jest chwilowo niedostępna. Spróbuj ponownie za chwilę.";
  }
  if (/timed?.?out|timeout|etimedout|econnreset|socket hang up/u.test(text)) {
    return "Połączenie z dostawcą modelu zostało przerwane albo przekroczyło czas. Sprawdź połączenie z internetem i spróbuj ponownie.";
  }
  return null;
}

/**
 * When the account's own limit renews, from the provider's text: a clock time as written ("12:30am (UTC)"), a wait
 * ("in 167h46m26s", Antigravity's weekly limit) as the user's local date and hour. Null: the text does not say.
 */
export function limitRenewal(technical: string, now = Date.now()): string | null {
  // Grok's free plan: "Usage resets over a rolling 24-hour window".
  const window = /resets?\s+over\s+a\s+rolling\s+(\d+)[- ]hour/iu.exec(technical)?.[1];
  if (window) return `stopniowo, w ciągu ${window} godzin`;
  const value = /resets?\s+(?:at\s+)?([^·\n]{1,40}?)\s*(?:$|·|\n)/iu.exec(technical)?.[1]?.trim();
  if (!value) return null;
  const [, days, hours, minutes] = /^in\s+(?:(\d+)d\s*)?(?:(\d+)h\s*)?(?:(\d+)m)?/iu.exec(value) ?? [];
  if (!days && !hours && !minutes) return value;
  const wait = ((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes ?? 0)) * 60_000;
  return new Date(now + wait).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The computer's own refusal, by its system code: a full disk stopped a pleading mid-way as "no answer" (2027-01-02). */
const COMPUTER_ERRORS: Array<[RegExp, string]> = [
  [/\b(?:ENOSPC|EDQUOT)\b|no space left|database or disk is full/iu, "Na dysku komputera zabrakło miejsca. Zwolnij kilka gigabajtów i ponów wiadomość; dotychczasowa praca jest zapisana."],
  [/\b(?:ENOMEM|EMFILE)\b/u, "Komputerowi zabrakło pamięci. Zamknij inne programy i ponów wiadomość; dotychczasowa praca jest zapisana."]
];

export function plainErrorMessage(code: string, technical: string, reason?: string): string {
  const computer = COMPUTER_ERRORS.find(([pattern]) => pattern.test(`${code} ${reason ?? ""} ${technical}`));
  if (computer) return computer[1];
  const mapped = PLAIN_ERRORS[code];
  if (mapped) return mapped;
  if (/^(?:PROCESS_PLEADING_|COURT_ANALYSIS_|ORDERED_WORKFLOW_|LEGAL_WORKFLOW_)/.test(code)) {
    return "Nie udało się wykonać tego etapu pracy. Spróbuj ponownie; jeśli się powtórzy, rozpocznij nowy etap.";
  }
  // The file's generation fails with the account's own code ("ACCOUNT_SESSION_CAPACITY:anthropic:1:…
  // resets 3pm (UTC)"): the same sentence as a chat turn, not the generic error.
  const accountReason = /^(ACCOUNT_SESSION_[A-Z_]+)(?::|$)/.exec(code)?.[1];
  if (accountReason && PLAIN_MODEL_REASONS[accountReason]) return plainErrorMessage("PROVIDER_EXECUTION_FAILED", `${code} ${technical}`, accountReason);
  if (code === "PROVIDER_EXECUTION_FAILED" || code === "LOCAL_MODEL_EXECUTION_FAILED") {
    // The account's own limit says when it renews ("resets 12:30am (UTC)"): the lawyer gets that time.
    const resets = reason === "ACCOUNT_SESSION_CAPACITY" ? limitRenewal(technical) : null;
    if (resets) return `Konto dostawcy osiągnęło limit. Ponów wiadomość po jego odnowieniu (${resets}).`;
    if (reason && PLAIN_MODEL_REASONS[reason]) return PLAIN_MODEL_REASONS[reason];
    // The provider's own error names the cause (HTTP status, "rate limit", "invalid api key"): the
    // lawyer gets what to do instead of a bare "no answer" (inspection 0.2.0).
    const provider = providerCause(technical);
    if (provider) return provider;
    return reason?.startsWith("LOCAL_MODEL_")
      ? "Lokalny model nie przygotował odpowiedzi. Spróbuj ponownie; aplikacja uruchomi go od nowa."
      : "Nie udało się przygotować odpowiedzi. Spróbuj ponownie. Jeśli problem się powtórzy, skontaktuj się z administratorem.";
  }
  // Messages about files already say what to do; only codes and gate names go.
  if (/DOCUMENT|EXPORT|LETTER_MARKUP/.test(code)) return plainSystemText(technical);
  if (/^Nie udało się uruchomić lokalnego modelu|^Lokalny model wymaga naprawy profilu/.test(code)) return technical;
  return PLAIN_ERROR;
}

/** The live draft is plain text: bold marks, heading marks and rules are not shown as characters. */
function withoutMarkdownMarks(text: string): string {
  return text
    .replace(/\*\*([^*\n]+)\*\*/gu, "$1")
    .replace(/^#{1,6}\s+/gmu, "")
    .replace(/^[ \t]*(?:-{3,}|```\w*)[ \t]*$\n?/gmu, "");
}

/**
 * The draft shown while the answer is written: a ✅ in it is the model's own claim, the
 * verification has not run yet (live 2026-11-06: "art. 483 § 1 KC ✅" over the wording of
 * art. 484 § 1). Shown as pending; the gate blocks go as in the answer.
 */
export function draftDisplayText(content: string, developer: boolean): string {
  const pending = content
    .replace(/✅\s*\[VER:[^\]\n]*\]/gu, "⏳ [weryfikacja w toku]")
    .replace(/✅/gu, "⏳");
  return developer ? pending : withoutMarkdownMarks(plainStepCodes(withoutQualityGateLines(pending)));
}
