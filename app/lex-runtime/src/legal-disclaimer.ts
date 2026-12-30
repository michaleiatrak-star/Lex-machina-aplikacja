// KROK 7 routera: ostatnim elementem odpowiedzi prawnej jest disclaimer z
// shared/DISCLAIMER.md (wariant LAIK albo PRAWNIK, przy projekcie pisma także
// WARIANT PISMO SĄDOWE). Gdy model go nie dał na końcu, dokłada go aplikacja.

export type DisclaimerTexts = { laik: string; prawnik: string; pismo?: string };

const CLOSING = /nie\s+stanowi\s+porady\s+prawnej/iu;

function block(markdown: string, heading: RegExp): string | null {
  const at = markdown.search(heading);
  if (at < 0) return null;
  const fence = /```[^\n]*\n([\s\S]*?)```/u.exec(markdown.slice(at));
  return fence?.[1]?.trim() || null;
}

/** Warianty z pliku kanonicznego; null, gdy plik nie ma oczekiwanej budowy. */
export function parseDisclaimer(markdown: string): DisclaimerTexts | null {
  const laik = block(markdown, /^###\s+TRYB LAIK/mu);
  const prawnik = block(markdown, /^###\s+TRYB PRAWNIK/mu);
  const pismo = block(markdown, /^###\s+WARIANT PISMO/mu);
  if (!laik || !prawnik) return null;
  return { laik, prawnik, ...(pismo ? { pismo } : {}) };
}

/** Another country's law: the closing note without the Polish professions' acts and Polish sources. */
export function countryDisclaimer(country: string, source?: string): DisclaimerTexts {
  const advice = "W indywidualnej sprawie zalecam konsultację z prawnikiem uprawnionym do wykonywania zawodu w tym kraju.";
  const checked = source ? `\nWeryfikacja przepisów i orzeczeń: ${source}.` : "";
  return {
    laik: `---\n⚖️ **Ważna informacja:** Niniejsza analiza (prawo: ${country}) ma charakter wyłącznie informacyjny\ni edukacyjny. Nie stanowi porady prawnej ani opinii prawnej. ${advice}`,
    prawnik: `---\n⚖️ **Zastrzeżenie:** Niniejsza analiza (prawo: ${country}) ma charakter informacyjny. Nie stanowi porady prawnej\nani opinii prawnej. ${advice}${checked}`,
    pismo: "---\n⚠️ **Przed podpisaniem i złożeniem do sądu/organu:** ten projekt wymaga samodzielnej lektury i weryfikacji przez pełnomocnika,\nw szczególności każdej powołanej sygnatury, daty orzeczenia i tezy prawnej."
  };
}

/** Disclaimer jest ostatnim akapitem odpowiedzi. */
export function endsWithDisclaimer(answer: string): boolean {
  const paragraphs = answer.trim().split(/\n\s*\n/u).filter((paragraph) => !/^\s*(?:-{3,}|\*{3,})\s*$/u.test(paragraph));
  return CLOSING.test(paragraphs.slice(-2).join("\n"));
}

const OPENING = /^\s*(?:-{3,}\s*\n\s*)?(?:⚖️|⚠️\s*\*\*Przed podpisaniem|\*\*(?:Zastrzeżenie|Ważna informacja)|Zastrzeżenie\s*:)/u;

// The pleading variant's note written alone, in the model's own words: it stood twice under the answer, and its
// "art. 4 Prawa o adwokaturze" set off the checks of a step that cites no provision (live pleading 2026-12-22).
const PLEADING_NOTE = /^\s*(?:-{3,}\s*\n\s*)?⚠️\s*(?:\*\*)?Przed podpisaniem(?=[\s\S]*Odpowiedzialność zawodowa)/u;

/** The answer without its disclaimer and without the pleading note, wherever they stand. */
export function splitTrailingDisclaimer(answer: string): { body: string; disclaimer: string | null } {
  const paragraphs = answer.trimEnd().split(/(\n\s*\n)/u);
  const note = paragraphs.findIndex((paragraph) => PLEADING_NOTE.test(paragraph) && !CLOSING.test(paragraph) && paragraph.length < 1_500);
  if (note < 0) return splitDisclaimer(answer);
  const rest = splitDisclaimer([...paragraphs.slice(0, note), ...paragraphs.slice(note + 2)].join(""));
  return { body: rest.body.replace(/(?:\n\s*-{3,}[^\S\n]*)+\s*$/u, "").trimEnd(), disclaimer: [rest.disclaimer, paragraphs[note]!.trim()].filter(Boolean).join("\n\n") };
}

/** A section the application adds to the model's answer, before the closing disclaimer (after it, it was cut off with it). */
export function withSectionBeforeDisclaimer(answer: string, section: string): string {
  const { body, disclaimer } = splitTrailingDisclaimer(answer);
  return [body.trimEnd(), section, ...(disclaimer ? [`---\n${disclaimer}`] : [])].join("\n\n");
}

/**
 * The model's closing disclaimer, cut off: it is the fixed text of
 * shared/DISCLAIMER.md (acts verified there in ELI), so the gates check the
 * analysis without it and the application appends the canonical text.
 */
function splitDisclaimer(answer: string): { body: string; disclaimer: string | null } {
  const text = answer.trimEnd();
  // The same note in the model's own words, last under a rule ("*Materiał ma charakter pomocniczy … Nie zastępuje
  // porady adwokata ani radcy prawnego w rozumieniu …*"): it stood next to the fixed one, and the acts of the two
  // professions were checked as the letter's own (live demand 2026-12-29).
  const own = /\n[^\S\n]*(?:-{3,}[^\S\n]*)?\n\s*(?=[*_>\s⚖️]*(?:To\s+(?:jest\s+)?(?:ogólna\s+)?informacja|Materiał|Dokument|Projekt|Pismo|Niniejsz|Analiza|Odpowiedź)[^\n]{0,600}Nie\s+(?:zastępuje|stanowi|jest)\s+(?:ona\s+)?porad[yą])[^\n]{0,900}$/iu.exec(text);
  if (own && !CLOSING.test(text.slice(0, own.index).slice(-2500))) return { body: text.slice(0, own.index).trimEnd(), disclaimer: own[0].replace(/^\s*-{3,}\s*/u, "").trim() };
  const starts = [0, ...[...text.matchAll(/\n\s*\n/gu)].map((match) => match.index! + match[0].length)];
  // The earliest of the last few paragraphs that opens the disclaimer.
  for (const start of starts.slice(-4)) {
    const tail = text.slice(start);
    if (!OPENING.test(tail) || !CLOSING.test(tail) || tail.length > 2500) continue;
    let body = text.slice(0, start).trimEnd();
    // A "---" rule left alone above it belongs to the disclaimer.
    body = body.replace(/\n\s*(?:-{3,}|\*{3,})\s*$/u, "").trimEnd();
    return { body, disclaimer: tail };
  }
  // Written before a register or a scoring table: its acts are no citations of the analysis either
  // ("art. 4 ust. 1" of the disclaimer counted as an unverified provision, CLI test 2026-12-22).
  const paragraphs = text.split(/(\n\s*\n)/u);
  const inner = paragraphs.findIndex((paragraph) => OPENING.test(paragraph) && CLOSING.test(paragraph) && paragraph.length < 1_500);
  if (inner >= 0) return { body: [...paragraphs.slice(0, inner), ...paragraphs.slice(inner + 2)].join("").trimEnd(), disclaimer: paragraphs[inner]! };
  return { body: answer, disclaimer: null };
}

export function withDisclaimer(
  answer: string,
  texts: DisclaimerTexts,
  options: { mode: "LAIK" | "PRAWNIK"; pleading: boolean }
): { text: string; appended: boolean } {
  if (endsWithDisclaimer(answer)) return { text: answer, appended: false };
  const parts = [options.mode === "LAIK" ? texts.laik : texts.prawnik];
  if (options.pleading && options.mode === "PRAWNIK" && texts.pismo) parts.push(texts.pismo);
  // The note opens with its own rule: one left at the answer's end stood above it as a second.
  return { text: `${answer.trimEnd().replace(/(?:\n\s*-{3,}[^\S\n]*)+$/u, "").trimEnd()}\n\n${parts.join("\n\n")}`, appended: true };
}
