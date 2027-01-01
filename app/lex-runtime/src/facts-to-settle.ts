// Facts of the matrix a pleading may not pass over in silence (user 2027-01-01): a statement its author
// limited ("potwierdzam ilości; cen nie sprawdzałam"), an admission, a refusal (mediation, acceptance,
// repair) and something a party did not do though it should have. They stood in the matrix like any other
// fact, the letter quoted the helpful half of the document, and the other half, or the consequence of a
// refusal, was nowhere. Each has a number (FR-1...) and the draft either uses it, discloses and answers it,
// or tells the user why it is left out; the application checks the numbers.
import type { DescribedFact } from "./fact-matrix.js";

export const SETTLE_KINDS = ["ZASTRZEŻENIE", "PRZYZNANIE", "ODMOWA", "ZANIECHANIE"] as const;
export type SettleKind = (typeof SETTLE_KINDS)[number];

const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ł/gu, "l")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();

export function settleKind(value: unknown): SettleKind | undefined {
  const word = fold(String(value ?? ""));
  return word ? SETTLE_KINDS.find((kind) => fold(kind) === word) : undefined;
}

/** The instruction for the call that describes one document. */
export const SETTLE_REQUEST =
  "FAKTY DO ROZLICZENIA opisz zawsze, także poza listą tematów, i dodaj do ich wiersza pola \"waga\" i \"kto\" (strona albo osoba, której zachowanie opisuje): " +
  "ZASTRZEŻENIE — autor ogranicza własne oświadczenie (czego nie sprawdził, czego ono nie obejmuje, pod jakim warunkiem je składa); " +
  "PRZYZNANIE — autor potwierdza okoliczność dla siebie niekorzystną; " +
  "ODMOWA — ktoś odmawia albo nie wyraża zgody (mediacja, ugoda, odbiór, naprawa, wydanie rzeczy lub dokumentu, udzielenie informacji); " +
  "ZANIECHANIE — ktoś nie zrobił tego, co powinien albo do czego go wezwano (brak odpowiedzi, badania, zgłoszenia, stawienia się, sprzeciwu). " +
  "Oznacz tylko to, co może zmienić wynik sprawy, moc dowodu albo koszty: zwykle najwyżej trzy fakty w dokumencie, często żaden. Nie oznaczaj samego sporu (odmowa zapłaty, nieuznanie roszczenia, niezapłacona kwota, twierdzenie strony o własnej racji) ani informacji neutralnej. " +
  "Cytat obejmuje zdanie z ograniczeniem razem z tym, czego ono dotyczy, gdy stoi to w zdaniu obok.";

export const SETTLE_FIELDS = ' (fakt do rozliczenia także: "waga": "ZASTRZEŻENIE", "kto": "...")';

export type FactToSettle = { id: string; kind: SettleKind; who: string; fact: DescribedFact };

const LIMIT = 24;
const ORDER: Record<SettleKind, number> = { ZASTRZEŻENIE: 0, ODMOWA: 1, PRZYZNANIE: 2, ZANIECHANIE: 3 };

/** The marked facts, each passage once, numbered in the matrix's order (the same matrix gives the same numbers). */
export function factsToSettle(facts: readonly DescribedFact[]): FactToSettle[] {
  const chosen: Array<Omit<FactToSettle, "id">> = [];
  for (const fact of facts) {
    const kind = settleKind(fact.settle);
    if (!kind) continue;
    const quote = fold(fact.quote);
    const same = chosen.findIndex((item) => item.fact.documentId === fact.documentId && (fold(item.fact.quote).includes(quote) || quote.includes(fold(item.fact.quote))));
    const item = { kind, who: fact.who ?? "", fact };
    // One passage, one number: the fuller quote stays ("Potwierdzam ilości." against "Potwierdzam ilości. Cen nie sprawdzałam.").
    if (same < 0) chosen.push(item);
    else if (quote.length > fold(chosen[same]!.fact.quote).length) chosen[same] = item;
  }
  const kept = chosen.length > LIMIT ? [...chosen].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]).slice(0, LIMIT) : chosen;
  return kept.map((item, index) => ({ id: `FR-${index + 1}`, ...item }));
}

// A pseudonym that stands for a thing ("z części [PII:PERSON:0007] nie sprawdzałam"): the document's word is hidden.
const MASKED = /\[PII:/u;

const line = (item: FactToSettle) =>
  `${item.id} · ${item.kind}${item.who ? ` · ${item.who}` : ""} · [${item.fact.record}] ${item.fact.topic}: ${item.fact.value} („${item.fact.quote}” [[LEXDOC:${item.fact.documentId}:${item.fact.chunkIndex}]])`;

const WAYS = [
  "a) WYKORZYSTANY: pomaga stronie, więc pismo wyciąga z niego skutek prawny. Odmowa, zaniechanie i przyznanie przeciwnika działają też poza głównym żądaniem: w kosztach procesu, wymagalności, początku odsetek, ciężarze dowodu. Skutek tylko z przepisu odczytanego w źródle;",
  "b) UJAWNIONY I ODPARTY: osłabia stronę albo dowód, na który pismo się powołuje. Kto cytuje korzystną część dokumentu, przytacza także jego zastrzeżenie i od razu mówi, dlaczego teza mimo to stoi albo jakim innym dowodem jest wykazana;",
  "c) POMINIĘTY: bez znaczenia dla żądań i obrony albo ujawnienie szkodziłoby stronie, a pismo nie powołuje się na ten dokument w tej sprawie. Powód i ryzyko podaj użytkownikowi poza pismem. Pominięcie nigdy nie usprawiedliwia twierdzenia sprzecznego z tym faktem."
];

export function settlePrompt(items: readonly FactToSettle[]): string {
  if (!items.length) return "";
  return [
    "# FAKTY DO ROZLICZENIA (wybrane z macierzy faktów: zastrzeżenia, przyznania, odmowy i zaniechania z dokumentów sprawy)",
    "Żadnego z nich pismo nie pomija milczeniem. Każdy jest w projekcie:",
    ...WAYS,
    "Z projektem pisma podaj poza nim tabelę „Rozliczenie faktów z dokumentów”: numer FR | sposób (a, b albo c) | miejsce w piśmie albo powód. Numery FR są robocze i nigdy nie stoją w treści pisma.",
    ...items.map(line),
    ...(items.some((item) => MASKED.test(item.fact.quote))
      ? ["Pseudonim stojący w zdaniu w miejscu rzeczy, a nie osoby, znaczy, że anonimizacja mogła zasłonić zwykłe słowo: nie zgaduj go, przytocz ostrożnie i poproś użytkownika poza pismem o odczytanie tego zdania w oryginale."]
      : [])
  ].join("\n");
}

const stems = (text: string) => new Set(fold(text).split(" ").filter((word) => word.length >= 4).map((word) => word.slice(0, 5)));

/** The facts the answer neither lists by number nor states in any of its paragraphs. */
export function unsettledFacts(answer: string, items: readonly FactToSettle[]): FactToSettle[] {
  if (!items.length) return [];
  const listed = new Set([...answer.matchAll(/(?<![\p{L}\d])FR[-‑–]?\s?(\d{1,2})(?:\s?[-–]\s?(?:FR[-‑–]?\s?)?(\d{1,2}))?(?!\d)/gu)].flatMap((match) => {
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    return to >= from && to - from < LIMIT ? Array.from({ length: to - from + 1 }, (_, index) => `FR-${from + index}`) : [`FR-${from}`];
  }));
  const open = items.filter((item) => !listed.has(item.id));
  if (!open.length) return [];
  const paragraphs = answer.split(/\n+/u).map(stems).filter((words) => words.size > 3);
  return open.filter((item) => {
    const own = [...stems(item.fact.quote)];
    return own.length < 3 || !paragraphs.some((words) => own.filter((stem) => words.has(stem)).length / own.length >= 0.6);
  });
}

export function settleCorrection(items: readonly FactToSettle[]): string {
  return [
    "KONTROLA APLIKACJI — fakty do rozliczenia, o których projekt milczy. Każdy rozlicz jednym ze sposobów:",
    ...WAYS,
    "Sposób a i b wymaga zmiany w treści pisma. Każdy z tych faktów dopisz też w tabeli „Rozliczenie faktów z dokumentów” poza pismem (gdy jej nie ma, dodaj ją przed zastrzeżeniem końcowym). Numerów FR nie wpisuj do pisma.",
    ...items.map(line)
  ].join("\n");
}

export const settleLabel = (item: FactToSettle): string => `${item.kind.toLowerCase()} bez rozliczenia: „${item.fact.quote.slice(0, 80)}” [${item.fact.record}]`;
