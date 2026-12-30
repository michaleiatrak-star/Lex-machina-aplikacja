// RT-5 (shared/MOD-REJESTR-TWIERDZEN.md, F-243): what a new pipeline version of a pleading lost
// against the previous one. Anchors a court checks (case numbers, provisions, file cards, dates,
// amounts, quotations, table rows) are compared after folding typography; a lost anchor is said
// to the user with the version, never dropped silently (live case: a "shortened" version lost
// two tables and a judgment, found only by the user).

export type LostAnchorKind = "SYGNATURA" | "PRZEPIS" | "KARTA" | "DATA" | "KWOTA" | "CYTAT" | "TABELA";
export type LostAnchor = { kind: LostAnchorKind; text: string };

const MONTHS = "stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia";
const ANCHORS: ReadonlyArray<[LostAnchorKind, RegExp]> = [
  [
    "SYGNATURA",
    /\b(?:[IVXL]{1,5}\s+[A-Z][A-Za-z]{0,5}(?:-[A-Za-z]{1,3})?\s+\d{1,5}\/\d{2}|[A-Z][A-Za-z]{1,4}\s+\d{1,5}\/\d{2}|[A-Z]\.[IVX]{1,4}\.\s*\d{1,5}\/\d{2}|\d{4}-\d\.Ds\.\d+\.\d{4}(?:\.\w+)?)\b/gu
  ],
  [
    "PRZEPIS",
    /\bart\.\s*\d+[a-z]?[⁰¹²³⁴⁵⁶⁷⁸⁹]*(?:\s*§\s*\d+[⁰¹²³⁴⁵⁶⁷⁸⁹]*)?(?:\s*(?:ust|pkt)\.\s*\d+[a-z]?)?(?:\s+(?:k\.p\.c|k\.c|k\.p|k\.k|k\.p\.k|k\.p\.a|k\.r\.o|k\.s\.h|p\.p\.s\.a)\.)?/gu
  ],
  ["KARTA", /\bk\.\s*\d{1,5}v?(?:\s*[–-]\s*\d{1,5}v?)?/gu],
  ["DATA", new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS})\\s+\\d{4}|\\b\\d{1,2}\\.\\d{1,2}\\.\\d{4}\\b`, "gu")],
  ["KWOTA", /\b\d{1,3}(?:[  ]\d{3})*(?:,\d{2})?\s*zł/gu]
];
const QUOTE = /„([^„”\n]{2,})”/gu;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/gmu;

export function fold(value: string): string {
  return value
    .replace(/ł/gu, "l")
    .replace(/Ł/gu, "L")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^0-9a-z]+/gu, " ")
    .trim();
}

function inventory(text: string): Array<LostAnchor> {
  const out = new Map<string, LostAnchor>();
  const add = (kind: LostAnchorKind, raw: string) => {
    const shown = raw.replace(/\s+/gu, " ").trim();
    if (shown) out.set(`${kind}:${fold(shown)}`, { kind, text: shown });
  };
  for (const [kind, pattern] of ANCHORS) for (const match of text.matchAll(pattern)) add(kind, match[0]);
  for (const match of text.matchAll(QUOTE)) if (fold(match[1]!).split(" ").length >= 3) add("CYTAT", match[1]!);
  for (const match of text.matchAll(TABLE_ROW)) {
    const row = match[1]!;
    if (/^[\s:|-]+$/u.test(row)) continue;
    add("TABELA", row);
  }
  return [...out.values()];
}

/** Anchors of `previous` that `next` no longer holds (as an anchor or anywhere in its text). */
export function lostAnchors(previous: string, next: string): LostAnchor[] {
  const nextFolded = ` ${fold(next)} `;
  const nextAnchors = inventory(next);
  const kept = new Set(nextAnchors.map((anchor) => `${anchor.kind}:${fold(anchor.text)}`));
  const rows = nextAnchors.filter((anchor) => anchor.kind === "TABELA").map((anchor) => new Set(fold(anchor.text).split(" ")));
  return inventory(previous).filter((anchor) => {
    const key = fold(anchor.text);
    if (kept.has(`${anchor.kind}:${key}`)) return false;
    if (anchor.kind !== "TABELA") return !nextFolded.includes(` ${key} `);
    // An edited row (a cell corrected, a name added) is kept; a row whose words are gone is lost.
    const words = key.split(" ");
    return !rows.some((row) => words.filter((word) => row.has(word)).length / words.length >= 0.6);
  });
}

const LABEL: Record<LostAnchorKind, string> = {
  SYGNATURA: "sygnatury",
  PRZEPIS: "przepisy",
  KARTA: "karty akt",
  DATA: "daty",
  KWOTA: "kwoty",
  CYTAT: "cytaty",
  TABELA: "wiersze tabel"
};

/** One notice for the answer: the version is kept, the losses are named for a decision. */
export function lostAnchorsNotice(version: number, lost: readonly LostAnchor[], shown = 12): string {
  const groups = new Map<LostAnchorKind, string[]>();
  for (const anchor of lost) groups.set(anchor.kind, [...(groups.get(anchor.kind) ?? []), anchor.text]);
  const parts = [...groups.entries()].map(([kind, items]) => {
    const head = items.slice(0, shown).map((item) => (item.length > 80 ? `${item.slice(0, 80)}…` : item));
    return `${LABEL[kind]}: ${head.join("; ")}${items.length > shown ? ` (i ${items.length - shown} więcej)` : ""}`;
  });
  return `**Wersja ${version} projektu pisma nie zawiera elementów wersji ${version - 1}** (${lost.length}) — ${parts.join(" | ")}. Przywróć je w kolejnym kroku albo potwierdź, że usunięcie jest zamierzone.`;
}

/**
 * What a corrected document left out of the one it changes. A value the user asked to change is
 * replaced, not lost: a kind counts only when the new text holds fewer of its values than before.
 * Quotes and table rows are left to the reader (names in them carry other symbols).
 */
export function omittedAnchors(previous: string, next: string): LostAnchor[] {
  const lost = lostAnchors(previous, next).filter((anchor) => anchor.kind !== "CYTAT" && anchor.kind !== "TABELA");
  if (!lost.length) return [];
  const added = lostAnchors(next, previous);
  return lost.filter((anchor) => lost.filter((item) => item.kind === anchor.kind).length > added.filter((item) => item.kind === anchor.kind).length);
}

export function omittedAnchorsNotice(lost: readonly LostAnchor[], shown = 12): string {
  const groups = new Map<LostAnchorKind, string[]>();
  for (const anchor of lost) groups.set(anchor.kind, [...(groups.get(anchor.kind) ?? []), anchor.text]);
  const parts = [...groups.entries()].map(([kind, items]) => `${LABEL[kind]}: ${items.slice(0, shown).join("; ")}${items.length > shown ? ` (i ${items.length - shown} więcej)` : ""}`);
  return `**Do sprawdzenia: poprawiona wersja nie zawiera elementów pierwotnego pisma** (${lost.length}) — ${parts.join(" | ")}. Jeśli nie miały zniknąć, napisz „przywróć pominięte elementy”.`;
}
