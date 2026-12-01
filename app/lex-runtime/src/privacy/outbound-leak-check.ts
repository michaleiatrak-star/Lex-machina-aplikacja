import { detectIdentifiers } from "./identifiers.js";
import type { PiiKind, PseudonymizationVault } from "./pseudonymizer.js";
import { detectSpacedNames } from "./spaced-names.js";

/**
 * Final leak check on the text that actually goes to the model (user 2026-12-01, test A):
 * another spelling of a masked person ("M I C H A Ł W I A T R A K", "MICHAL WIATRAK"),
 * a name in spaced letters, contact data and identifiers left in clear are sealed with the
 * vault's token; one person under several tokens is reported. It never touches dates,
 * case numbers, procedural facts or the grammatical gender a token carries.
 */
export type LeakCheckResult = {
  text: string;
  sealed: number;
  // Kind of each sealed item ("inny zapis osoby", "rozstrzelone nazwisko", "EMAIL"…).
  sealedKinds: string[];
  // Persons with the same letters under more than one token.
  splitPersons: number;
};

const TOKEN = /\[(?:LM)?PII:[^\]]+\]/gu;
const PERSONLIKE = new Set<PiiKind>(["PERSON"] as PiiKind[]);

function letters(value: string): string {
  return value.replace(/ł/gu, "l").replace(/Ł/gu, "L").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pl").replace(/[^\p{L}]/gu, "");
}

/** Letters of the text (outside tokens) with the index of each in the text. */
function looseIndex(text: string): { loose: string; at: number[] } {
  const blocked = new Uint8Array(text.length);
  for (const match of text.matchAll(TOKEN)) blocked.fill(1, match.index!, match.index! + match[0].length);
  let loose = "";
  const at: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (blocked[index]) {
      loose += "\u0000";
      at.push(index);
      continue;
    }
    const piece = letters(text[index]!);
    for (const char of piece) {
      loose += char;
      at.push(index);
    }
  }
  return { loose, at };
}

const isLetter = (char: string | undefined) => !!char && /\p{L}/u.test(char);

export function finalLeakCheck(text: string, vault: PseudonymizationVault): LeakCheckResult {
  const replacements: Array<{ start: number; end: number; token: string; kind: string }> = [];
  const taken = (start: number, end: number) => replacements.some((item) => item.start < end && start < item.end);
  const surfaces = vault.tokenSurfaceList().filter((item) => PERSONLIKE.has(item.kind) && letters(item.text).length >= 6);

  // 1. Another spelling of a known person (case, marks, spaces aside).
  const { loose, at } = looseIndex(text);
  for (const surface of [...surfaces].sort((a, b) => letters(b.text).length - letters(a.text).length)) {
    const key = letters(surface.text);
    for (let from = loose.indexOf(key); from >= 0; from = loose.indexOf(key, from + 1)) {
      const start = at[from]!, end = at[from + key.length - 1]! + 1;
      if (isLetter(text[start - 1]) || isLetter(text[end]) || taken(start, end)) continue;
      const found = text.slice(start, end);
      const spaced = /^\p{L}(?:[  ]{1,3}\p{L})+$/u.test(found);
      const sameWords = found.split(/\s+/u).length === surface.text.split(/\s+/u).length;
      if (!spaced && !sameWords) continue;
      replacements.push({ start, end, token: surface.token, kind: "inny zapis osoby" });
    }
  }
  // 2. A name in spaced letters the pseudonymizer did not know.
  for (const span of detectSpacedNames(text)) {
    if (taken(span.start, span.end) || span.uncertain) continue;
    replacements.push({ start: span.start, end: span.end, token: vault.getOrCreate("PERSON", span.value), kind: "rozstrzelone nazwisko" });
  }
  // 3. Contact data and identifiers left in clear.
  for (const span of detectIdentifiers(text)) {
    if (taken(span.start, span.end) || /\[(?:LM)?PII:/u.test(text.slice(Math.max(0, span.start - 12), span.end))) continue;
    replacements.push({ start: span.start, end: span.end, token: vault.getOrCreate(span.kind, span.value), kind: span.kind });
  }

  let output = text;
  for (const item of [...replacements].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, item.start) + item.token + output.slice(item.end);
  }
  // 4. One person, several tokens: the same letters under more than one person token.
  const tokensByLetters = new Map<string, Set<string>>();
  for (const surface of surfaces) {
    const key = letters(surface.text);
    (tokensByLetters.get(key) ?? tokensByLetters.set(key, new Set()).get(key)!).add(surface.token);
  }
  const splitPersons = [...tokensByLetters.values()].filter((tokens) => tokens.size > 1).length;
  return { text: output, sealed: replacements.length, sealedKinds: replacements.map((item) => item.kind), splitPersons };
}
