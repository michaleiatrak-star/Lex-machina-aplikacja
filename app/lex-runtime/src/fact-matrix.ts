// The fact matrix as a lawyer (and the chat) builds it (user 2026-11-16: "the model builds the
// matrix from the descriptions of the facts"): every statement is first described as facts —
// topic, attribute, value, the verbatim words — by the model, which understands that "Trwało to
// może 3 miesiące" and "Dostawałem je raz na miesiąc" both speak of how long the messages went on;
// then the application checks every quote against the record, drops what it cannot find, and
// lays the facts out: topic × attribute × record, a difference marked where the values differ.
// Word matching (witness-statements.ts testimonyMatrix) stays the fallback.
import { SETTLE_FIELDS, SETTLE_REQUEST, settleKind, type SettleKind } from "./facts-to-settle.js";
import { completionRequest, linkRequest, parseLinks, undescribed, type FactLinks, type OpenPassage } from "./fact-links.js";
import { continuesPipeline } from "./pleading-standard.js";
import { transliteratedName } from "./witness-statements.js";
import type { WitnessStatement } from "./witness-statements.js";

export type DescribedFact = { topic: string; attribute: string; value: string; record: string; quote: string; documentId: string; chunkIndex: number;
  // A fact the pleading may not pass over in silence (facts-to-settle.ts): its kind and whose conduct it is.
  settle?: SettleKind; who?: string };
// inRecord: one document gives this attribute two values that do not say the same (a witness changing
// the hour within one protocol): a difference too, though there is no second document (test 2026-12-20).
export type FactRow = { topic: string; attribute: string; cells: Array<{ record: string; facts: DescribedFact[] }>; differs: boolean; inRecord?: boolean };

/** The row's mark in a prompt: RÓŻNE, saying when the difference is within one document. */
export const differsMark = (row: FactRow): string => (row.inRecord ? " · RÓŻNE (w tym samym dokumencie)" : " · RÓŻNE");

// Attributes a document naturally gives several values (the course of events, what was said, the
// evidence cited): two of them are parts of one account, not two versions.
const MANY_VALUED = /przebieg|tresc|opis|okolicznos|czynnos|dokument powolany|zrodlo wiedzy|dowod|zarzut|twierdzen|ocen|uzasadnien|skutek|obrazen|wypowiedz/u;

const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ł/gu, "l")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();

/** The request to the model: the statements by record, the facts to describe, JSON only. */
export function factDescriptionRequest(witness: string, statements: readonly WitnessStatement[]): { system: string; user: string } {
  const records = [...new Set(statements.map((item) => item.heading || item.documentId))];
  const system = [
    "Jesteś asystentem prawnika. Rozkładasz zeznania świadka na fakty, zanim prawnik je porówna.",
    "Zwróć WYŁĄCZNIE tablicę JSON obiektów: {\"temat\": krótki rzeczownikowy temat (np. „wiadomości od powoda”, „zakaz kontaktu”, „stanowiska powoda”), \"cecha\": jedna cecha tematu (np. „okres”, „częstotliwość”, „kanał”, „treść”, „data ostatniej”, „adresat”, „kolejność”, „źródło wiedzy”, „ocena świadka”), \"wartosc\": wartość tej cechy własnymi słowami, krótko, \"protokol\": nazwa protokołu dokładnie jak w nagłówku, \"cytat\": DOSŁOWNY fragment wypowiedzi (min. 3 słowa), z którego to wynika}.",
    "Ten sam temat i ta sama cecha w różnych protokołach muszą mieć identyczne nazwy, żeby dało się je porównać. Wypowiedź z zaimkiem („Trwało to…”, „Dostawałem je…”) przypisz do tematu poprzedniej wypowiedzi. Ocenę świadka („straszył”) i jego opis faktu („wysyłał, że mamy mówić prawdę”) zapisz jako osobne cechy tego samego tematu. Gdy świadek powołuje się na dokument (zarządzenie, umowa, notatka, wiadomość, pismo), zapisz go jako cechę „dokument powołany” z nazwą dokumentu jako wartością. Gdy świadek mówi, skąd wie (od innych, „z tego co wiem”), zapisz cechę „źródło wiedzy”. Gdy świadek mówi, że czegoś nie pamięta, nie wie albo nie miał z tym styczności, a także gdy ocenia lub opisuje szczegół tematu, zapisz cechę „wiedza świadka” (np. „nie pamięta”, „ocenia: współpraca dobra”), żeby niepamięć w jednym protokole stanęła obok wiedzy w drugim. Nazwy tej samej roli lub kanału (informatyk i programista, SMS i WhatsApp) to jeden temat. Nie dodawaj faktów spoza wypowiedzi."
  ].join("\n");
  const user = [
    `Świadek: ${witness}. Protokoły: ${records.join("; ")}.`,
    ...records.map((record) => `## ${record}\n${statements.filter((item) => (item.heading || item.documentId) === record).map((item) => `- ${item.text}`).join("\n")}`)
  ].join("\n\n");
  return { system, user };
}

/**
 * The statement the quote comes from. Verbatim words, but a word broken at a line end ("umo- wną"), a cut
 * marked with an ellipsis and a quote running into the next paragraph are the record's words too: those
 * facts were dropped (test 2026-12-22).
 */
function quoteSource(quote: string, statements: readonly WitnessStatement[]): WitnessStatement | undefined {
  if (fold(quote).split(" ").length < 3) return undefined;
  const joined = (text: string) => fold(text).replace(/ /gu, "");
  const pieces = quote.split(/\[?(?:…|\.{3})\]?/u).map((piece) => fold(piece)).filter(Boolean);
  if (pieces.length > 1 && pieces.some((piece) => piece.split(" ").length < 2)) return undefined;
  const holds = (text: string) => {
    let from = 0;
    for (const piece of pieces.map((item) => item.replace(/ /gu, ""))) {
      const at = text.indexOf(piece, from);
      if (at < 0) return false;
      from = at + piece.length;
    }
    return true;
  };
  const texts = statements.map((statement) => joined(statement.text));
  const own = texts.findIndex(holds);
  if (own >= 0) return statements[own];
  return statements.find((statement, index) => statements[index + 1]?.documentId === statement.documentId && holds(texts[index]! + texts[index + 1]!));
}

/** The model's facts whose quote is found in that record's statements (the rest dropped). */
export function verifiedFacts(reply: string, statements: readonly WitnessStatement[]): { facts: DescribedFact[]; dropped: number } {
  const items = jsonObjects(reply);
  const byRecord = new Map<string, WitnessStatement[]>();
  for (const statement of statements) byRecord.set(statement.heading || statement.documentId, [...(byRecord.get(statement.heading || statement.documentId) ?? []), statement]);
  const facts: DescribedFact[] = [];
  let dropped = 0;
  for (const item of items) {
    const topic = String(item.temat ?? "").trim();
    const attribute = String(item.cecha ?? "").trim();
    const value = String(item.wartosc ?? "").trim();
    const record = String(item.protokol ?? "").trim();
    const quote = String(item.cytat ?? "").trim();
    const source = quoteSource(quote, byRecord.get(record) ?? []);
    if (!topic || !attribute || !source) {
      dropped += 1;
      continue;
    }
    const settle = settleKind(item.waga);
    const who = settle ? String(item.kto ?? "").trim().slice(0, 80) : "";
    facts.push({ topic, attribute, value, record, quote, documentId: source.documentId, chunkIndex: source.chunkIndex, ...(settle ? { settle } : {}), ...(who ? { who } : {}) });
  }
  return { facts, dropped };
}

/** Topic × attribute rows; a row heard in two records with different values first. */
// A person's placeholder is one word: "[PII:PERSON:0002]" and "[PII:PERSON:0003]" shared two of their three.
const placeholders = (value: string) =>
  value.replace(/\[PII:([A-Z]+):(\d{4})[^\]]*\]/gu, "$2$1");

// Dates, amounts, percentages, durations and hours are compared by value, not by shared words: "30.06.2025"
// and "30.07.2025", "12 000 zł brutto" and "13 000 zł brutto", "88 dni zwłoki" and "91 dni zwłoki" passed as
// the same, "80 tys. zł" and "80 000 zł" as different (test 2026-12-22). Each becomes one token.
const MONTHS = ["stycz", "lut", "mar", "kwie", "maj", "czerw", "lip", "sierp", "wrze", "pa[zź]dziern", "listopad", "grud"];
const FIGURE_ATTRIBUTE = /^(?:data|termin|kwot|wysokos|stawk|liczb|ilos|godzin|czas|okres|wartos|cena|wynagrodz)/u;
export function figureTokens(value: string): { text: string; kinds: Map<string, Set<string>> } {
  const kinds = new Map<string, Set<string>>();
  const token = (kind: string, id: string) => {
    const name = `${kind}${id}`;
    kinds.set(kind, (kinds.get(kind) ?? new Set()).add(name));
    return ` ${name} `;
  };
  const day = (y: string, m: string | number, d: string) => token("dat", `${y}${String(m).padStart(2, "0")}${d.padStart(2, "0")}`);
  const number = (text: string) => Number(text.replace(/[\s.](?=\d{3}(?!\d))/gu, "").replace(",", "."));
  let text = value
    .toLowerCase()
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/gu, (_, y: string, m: string, d: string) => day(y, m, d))
    .replace(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/gu, (_, d: string, m: string, y: string) => day(y, m, d));
  MONTHS.forEach((month, index) => {
    text = text.replace(new RegExp(`\\b(\\d{1,2})\\s+${month}\\p{L}*\\s+(\\d{4})(?!\\d)`, "gu"), (_, d: string, y: string) => day(y, index + 1, d));
  });
  text = text
    .replace(/(?<![\d.,])(\d{1,3}(?:[\s.]\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*(tys\.?|mln)?\s*(zł|pln|euro?|€)(?!\p{L})/gu, (_, amount: string, scale: string | undefined, currency: string) =>
      token(/^(?:zł|pln)/u.test(currency) ? "kwz" : "kwe", String(Math.round(number(amount) * (scale ? (scale.startsWith("tys") ? 1_000 : 1_000_000) : 1) * 100)))
    )
    .replace(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:%|proc\p{L}*\.?)/gu, (_, amount: string) => token("pct", String(Math.round(Number(amount.replace(",", ".")) * 1_000))))
    .replace(/(?<![\d.,])(\d{1,3})\s*(dni|dnia|dzień|mies|tyg|lat|rok|godz|min)\p{L}*/gu, (_, amount: string, unit: string) => token(`d${{ dni: "d", dnia: "d", "dzień": "d", mies: "m", tyg: "t", lat: "r", rok: "r", godz: "g", min: "i" }[unit]}`, amount))
    .replace(/\b(\d{1,2})[:.](\d{2})\b(?![.:]\d)/gu, (_, h: string, m: string) => token("hhh", `${h.padStart(2, "0")}${m}`));
  return { text, kinds };
}

export function factRows(facts: readonly DescribedFact[]): FactRow[] {
  const key = (fact: DescribedFact) => `${fold(fact.topic)}|${fold(fact.attribute)}`;
  const rows = new Map<string, FactRow>();
  for (const fact of facts) {
    const row = rows.get(key(fact)) ?? { topic: fact.topic, attribute: fact.attribute, cells: [], differs: false };
    const cell = row.cells.find((item) => item.record === fact.record);
    if (cell) cell.facts.push(fact);
    else row.cells.push({ record: fact.record, facts: [fact] });
    rows.set(key(fact), row);
  }
  // Values worded differently but saying the same ("kontakt zakazany przez kierownika" / "kierownik
  // zakazał kontaktu") are not a
  // difference: cells differ when their words (5-letter stems, digits) overlap less than half.
  // Names written in another transliteration ("Jurij" / "Yurii") are the same word, not a difference.
  type Said = { words: Set<string>; kinds: Map<string, Set<string>> };
  const said = (cell: FactRow["cells"][number]): Said => {
    const kinds: Said["kinds"] = new Map();
    const words = new Set<string>();
    for (const fact of cell.facts) {
      const figures = figureTokens(placeholders(fact.value));
      for (const [kind, set] of figures.kinds) kinds.set(kind, new Set([...(kinds.get(kind) ?? []), ...set]));
      for (const word of transliteratedName(fold(figures.text)).split(" ")) if (/\d/u.test(word)) words.add(word); else if (word.length >= 3) words.add(word.slice(0, 5));
    }
    return { words, kinds };
  };
  const overlap = (a: Set<string>, b: Set<string>) => {
    const union = new Set([...a, ...b]);
    return union.size ? [...a].filter((word) => b.has(word)).length / union.size : 1;
  };
  for (const row of rows.values()) {
    const single = !MANY_VALUED.test(fold(row.attribute));
    const figureRow = FIGURE_ATTRIBUTE.test(fold(row.attribute));
    const unlike = (a: Said, b: Said): boolean => {
      const shared = single ? [...a.kinds.keys()].filter((kind) => b.kinds.has(kind)) : [];
      if (shared.some((kind) => ![...a.kinds.get(kind)!].some((token) => b.kinds.get(kind)!.has(token)))) return true;
      // The attribute is the figure itself and the figures are the same: the words around them do not matter.
      if (figureRow && shared.length && shared.every((kind) => a.kinds.get(kind)!.size === b.kinds.get(kind)!.size && [...a.kinds.get(kind)!].every((token) => b.kinds.get(kind)!.has(token)))) return false;
      return overlap(a.words, b.words) < 0.5;
    };
    const sets = row.cells.map(said);
    const between = sets.some((set, index) => sets.slice(index + 1).some((other) => unlike(set, other)));
    const inRecord =
      single &&
      row.cells.some((cell) => {
        const own = cell.facts.map((fact) => said({ record: cell.record, facts: [fact] }));
        return own.some((set, index) => own.slice(index + 1).some((other) => unlike(set, other)));
      });
    row.differs = between || inRecord;
    if (inRecord) row.inRecord = true;
  }
  const weight = (row: FactRow) => (row.cells.length >= 2 ? 10 : 0) + (row.differs ? 10 : 0);
  return [...rows.values()].sort((a, b) => weight(b) - weight(a) || a.topic.localeCompare(b.topic, "pl"));
}

export function factMatrixPrompt(witness: string, rows: readonly FactRow[], dropped: number, scope: "witness" | "documents" = "witness"): string {
  if (!rows.length) return "";
  if (scope === "documents") return documentMatrixPrompt(rows, dropped);
  const cited = rows.filter((row) => /dokument\s+powołany/iu.test(row.attribute));
  const byTopic = new Map<string, FactRow[]>();
  for (const row of rows) byTopic.set(row.topic, [...(byTopic.get(row.topic) ?? []), row]);
  return [
    `# MACIERZ FAKTÓW ZEZNAŃ ŚWIADKA ${witness} — TEMAT × CECHA × PROTOKÓŁ (fakty opisane przez model, każdy cytat sprawdzony przez aplikację w protokole${dropped ? `; odrzucono ${dropped} bez pokrycia w protokole` : ""})`,
    "RÓŻNE = ta sama cecha tematu ma w protokołach inne wartości, także dwie w tym samym protokole (kandydat na sprzeczność albo zmianę wersji). Fakty do pisma bierz z macierzy; każdą RÓŻNICĘ albo wykaż z cytatami obu protokołów, albo wyjaśnij, dlaczego nie jest sprzecznością.",
    "Dowody wynikające z macierzy (reguły ogólne): protokół z innej sprawy powołuj jako dokument urzędowy (k.p.c.: dowód tego, co w nim urzędowo zaświadczono); dokument, na który świadek się powołał, a który ma strona przeciwna — wniosek o jego przedstawienie; wiadomości, o których mówi świadek, a które ma strona — dowód z ich wydruku; wartość zależną od faktu jeszcze nieustalonego (np. dokładnej daty) przedstaw w wariantach, nie jako pewną.",
    ...[...byTopic].map(([topic, list]) =>
      [
        `## ${topic}`,
        ...list.map(
          (row) =>
            `- ${row.attribute}${row.differs ? differsMark(row) : row.cells.length >= 2 ? " · zgodne" : " · tylko w jednym protokole"}: ` +
            row.cells.map((cell) => `[${cell.record}] ${cell.facts.map((fact) => `${fact.value} („${fact.quote}” [[LEXDOC:${fact.documentId}:${fact.chunkIndex}]])`).join("; ")}`).join(" ‖ ")
        )
      ].join("\n")
    ),
    ...(cited.length ? [`Dokumenty powołane przez świadka (rozważ wniosek o ich przedstawienie): ${cited.flatMap((row) => row.cells.flatMap((cell) => cell.facts.map((fact) => `${fact.value} [${cell.record}]`))).join("; ")}`] : [])
  ].join("\n");
}

/** One goal per topic with a difference between records. */
export function factMatrixGoals(witness: string, rows: readonly FactRow[], limit = 6, scope: "witness" | "documents" = "witness"): string[] {
  const topics = [...new Set(rows.filter((row) => row.differs).map((row) => row.topic))];
  const attributes = (topic: string) => rows.filter((row) => row.topic === topic && row.differs).map((row) => row.attribute).join(", ");
  return topics
    .slice(0, limit)
    .map((topic) =>
      scope === "documents"
        ? `Rozstrzygnąć rozbieżność dokumentów na korzyść strony albo ją wyjaśnić: ${topic} (${attributes(topic)})`
        : `Wykazać sprzeczność lub zmianę wersji zeznań świadka ${witness}: ${topic} (${attributes(topic)})`
    );
}

/** The goals of the differing rows with the rows' own checked quotes as their evidence. */
export function factMatrixGoalEvidence(witness: string, rows: readonly FactRow[], limit = 6, scope: "witness" | "documents" = "witness"): Array<{ goal: string; evidence: Array<{ documentId: string; chunkIndex: number; page: number; text: string }> }> {
  const goals = factMatrixGoals(witness, rows, limit, scope);
  const topics = [...new Set(rows.filter((row) => row.differs).map((row) => row.topic))].slice(0, limit);
  return goals.map((goal, index) => ({
    goal,
    evidence: rows
      .filter((row) => row.topic === topics[index] && row.differs)
      .flatMap((row) => row.cells.map((cell) => cell.facts[0]!))
      .map((fact) => ({ documentId: fact.documentId, chunkIndex: fact.chunkIndex, page: 1, text: fact.quote }))
      .slice(0, 4)
  }));
}

/**
 * The witness's testimony against the documents on one topic: the rows of the witness matrix whose
 * topic the documents also speak of (same name, the document matrix was seeded with it).
 */
export function witnessVersusDocuments(witness: string, witnessRows: readonly FactRow[], documentRows: readonly FactRow[], labels: ReadonlyMap<string, string> = new Map()): string {
  const byTopic = new Map<string, { said: DescribedFact[]; documents: DescribedFact[] }>();
  for (const row of witnessRows) for (const cell of row.cells) for (const fact of cell.facts) {
    const entry = byTopic.get(fold(row.topic)) ?? { said: [], documents: [] };
    entry.said.push(fact);
    byTopic.set(fold(row.topic), entry);
  }
  for (const row of documentRows) for (const cell of row.cells) for (const fact of cell.facts) byTopic.get(fold(row.topic))?.documents.push(fact);
  const shared = [...byTopic.entries()].filter(([, entry]) => entry.said.length && entry.documents.length);
  if (!shared.length) return "";
  const line = (fact: DescribedFact) => `${fact.attribute}: ${fact.value} („${fact.quote}” [[LEXDOC:${fact.documentId}:${fact.chunkIndex}]])`;
  return [
    `# ZEZNANIA ŚWIADKA ${witness} WOBEC DOKUMENTÓW — TEN SAM TEMAT (zestawione przez aplikację z obu macierzy)`,
    "Co świadek zeznał i co o tym samym zdarzeniu mówią dokumenty. Sprawdź każdą cechę (czas, adresaci, nadawca, treść): niezgodność ze świadkiem wykaż cytatem obu stron; dokument z datą jest silniejszy niż ogólnikowe określenie czasu w zeznaniu.",
    ...shared.map(([, entry]) =>
      [
        `## ${entry.said[0]!.topic}`,
        ...entry.said.map((fact) => `- świadek [${fact.record}] ${line(fact)}`),
        ...entry.documents.map((fact) => `- dokument [${labels.get(fact.documentId) ?? fact.record}] ${line(fact)}`)
      ].join("\n")
    )
  ].join("\n");
}

/** The first fact of each record in each differing row: the pleading must use them or set them aside. */
export function factMatrixRequired(rows: readonly FactRow[], limitRows = 6): Array<{ documentId: string; chunkIndex: number; page: number; text: string }> {
  return rows
    .filter((row) => row.differs)
    .slice(0, limitRows)
    .flatMap((row) => row.cells.map((cell) => ({ documentId: cell.facts[0]!.documentId, chunkIndex: cell.facts[0]!.chunkIndex, page: 1, text: cell.facts[0]!.quote })));
}

// The same matrix for any pleading built from several documents (user 2026-11-16: "the same
// mechanism for any pleading from many documents"): the documents are cut into paragraphs (the
// passages on the issue when the documents are too long), the model describes the facts each
// document states, the application checks every quote in that document, and the matrix shows
// where documents state the same thing differently (a decision's finding against a ruling, a
// party's claim against a record) and where they agree.

type DocumentText = { documentId: string; label: string; chunks: ReadonlyArray<{ index: number; text: string }> };

/** Paragraph units of each document, labelled "<documentId> — <kind>"; null when too long. */
export function documentUnits(documents: readonly DocumentText[], maxChars = 60_000): WitnessStatement[] | null {
  const total = documents.reduce((sum, document) => sum + document.chunks.reduce((inner, chunk) => inner + chunk.text.length, 0), 0);
  if (total > maxChars) return null;
  return documents.flatMap((document) => {
    const heading = `${document.documentId} — ${document.label}`;
    return document.chunks.flatMap((chunk) => {
      const units: string[] = [];
      for (const paragraph of chunk.text.split(/\n\s*\n/u).map((item) => item.replace(/\s+/gu, " ").trim()).filter((item) => item.length >= 3)) {
        // Short lines (headings, signatures, list items) joined to the next up to a paragraph's length.
        if (units.length && units[units.length - 1]!.length < 200) units[units.length - 1] += ` ${paragraph}`;
        else units.push(paragraph);
      }
      return units.map((text) => ({ documentId: document.documentId, chunkIndex: chunk.index, heading, text }));
    });
  });
}

/** Units from the weighted passages on the issue, when the documents are too long to send whole. */
export function passageUnits(passages: ReadonlyArray<{ documentId: string; chunkIndex: number; text: string }>, labels: ReadonlyMap<string, string>): WitnessStatement[] {
  return passages.map((passage) => ({ documentId: passage.documentId, chunkIndex: passage.chunkIndex, heading: `${passage.documentId} — ${labels.get(passage.documentId) ?? "dokument"}`, text: passage.text }));
}

function documentMatrixPrompt(rows: readonly FactRow[], dropped: number): string {
  const byTopic = new Map<string, FactRow[]>();
  // Every row (shared and differing first, factRows order): a single strong fact of an official document (the
  // opponent's statement in a protocol) is a fact of the pleading too. Rows above 200 were cut without a word
  // (user 2027-01-01); now they only leave out the quote, which the passage they point to holds.
  const brief = new Set(rows.slice(200));
  for (const row of rows) byTopic.set(row.topic, [...(byTopic.get(row.topic) ?? []), row]);
  const cited = rows.filter((row) => /dokument\s+powołany|dowód\s+wskazany/iu.test(row.attribute));
  return [
    `# MACIERZ FAKTÓW Z DOKUMENTÓW SPRAWY — TEMAT × CECHA × DOKUMENT (fakty opisane przez model, każdy cytat sprawdzony przez aplikację w dokumencie${dropped ? `; odrzucono ${dropped} bez pokrycia w dokumencie` : ""})`,
    "RÓŻNE = dokumenty stwierdzają tę samą cechę tematu inaczej (np. ustalenie organu wobec wyroku, twierdzenie strony wobec protokołu) albo jeden dokument podaje ją na dwa sposoby: kandydat na zarzut błędnych ustaleń, sprzeczność albo pominięty dowód. Zgodne = fakt potwierdzony przez kilka dokumentów (mocniejszy dowód). Fakty do pisma bierz z macierzy; każdą RÓŻNICĘ wykorzystaj z cytatami obu dokumentów albo wyjaśnij, dlaczego nie ma znaczenia.",
    "Dowody wynikające z macierzy (reguły ogólne): dokument urzędowy (wyrok, protokół, postanowienie) powołuj jako dowód tego, co w nim urzędowo zaświadczono; dokument albo dowód powołany w aktach, którego nie ma w materiałach, a który ma strona przeciwna lub organ — wniosek o jego przedstawienie albo dołączenie akt; ustalenie bez wskazanego dowodu — zarzut dowolności oceny; wartość zależną od faktu jeszcze nieustalonego przedstaw w wariantach.",
    ...[...byTopic].map(([topic, list]) =>
      [
        `## ${topic}`,
        ...list.map(
          (row) =>
            `- ${row.attribute}${row.differs ? differsMark(row) : row.cells.length >= 2 ? " · zgodne" : " · tylko w jednym dokumencie"}: ` +
            row.cells.map((cell) => `[${cell.record}] ${cell.facts.map((fact) => `${fact.value} (${brief.has(row) ? "" : `„${fact.quote}” `}[[LEXDOC:${fact.documentId}:${fact.chunkIndex}]])`).join("; ")}`).join(" ‖ ")
        )
      ].join("\n")
    ),
    ...(cited.length ? [`Dokumenty i dowody powołane w aktach (sprawdź, czy są w materiałach; jeśli nie — wniosek o przedstawienie): ${[...new Set(cited.flatMap((row) => row.cells.flatMap((cell) => cell.facts.map((fact) => `${fact.value} [${cell.record}]`))))].slice(0, 20).join("; ")}`] : [])
  ].join("\n");
}

// The matrix built in stages (user 2026-11-16: "the matrix built by the model in stages, the
// answers taken in a stream"): one long call describing every document timed out and left
// nothing (0 facts after 180 s). Stage 1: one short call names the topics (events,
// facts, information) with their attributes and the documents that speak of them, so every
// document is described against the same names. Stage 2: one call per document, in parallel,
// facts as JSON lines; every line is taken as it streams in, so a call cut by the time limit
// still gives what it described.

export type MatrixScope = "witness" | "documents";
export type MatrixTopic = { topic: string; attributes: string[]; records: string[] };
/** A model call: the text received so far when it ends or the time is up, and why it stopped early. */
export type ModelCall = (system: string, user: string, timeoutMs: number) => Promise<{ text: string; failure: string }>;

/**
 * Every complete JSON object of the text: one per line, over several lines, in an array (also one cut by the
 * time limit) or in a wrapper ({"fakty": [...]}). Read by braces, so one broken object does not lose the rest.
 */
export function jsonObjects(text: string): Array<Record<string, unknown>> {
  const objects: Array<Record<string, unknown>> = [];
  let position = text.indexOf("{");
  while (position >= 0) {
    let depth = 0;
    let quoted = false;
    let end = -1;
    for (let index = position; index < text.length; index++) {
      const char = text[index];
      if (quoted) {
        if (char === "\\") index += 1;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "{") depth += 1;
      else if (char === "}" && --depth === 0) {
        end = index;
        break;
      }
    }
    let value: Record<string, unknown> | null = null;
    if (end >= 0) {
      try {
        value = JSON.parse(text.slice(position, end + 1)) as Record<string, unknown>;
      } catch {
        // not JSON: the next brace is tried
      }
    }
    if (value) {
      const wrapped = Object.values(value).find((item): item is Array<Record<string, unknown>> => Array.isArray(item) && item.length > 0 && item.every((entry) => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry)));
      objects.push(...(wrapped && value.temat === undefined ? wrapped : [value]));
    }
    position = text.indexOf("{", value ? end + 1 : position + 1);
  }
  return objects;
}

const unitList = (units: readonly WitnessStatement[], record: string) =>
  units
    .filter((item) => (item.heading || item.documentId) === record)
    .map((item) => `- ${item.text}`)
    .join("\n");

export function topicRequest(units: readonly WitnessStatement[], focus: string, scope: MatrixScope, limit = 20): { system: string; user: string } {
  const records = [...new Set(units.map((item) => item.heading || item.documentId))];
  const source = scope === "witness" ? "zeznaniach świadka w kilku protokołach" : "dokumentach sprawy";
  const system = [
    `Jesteś asystentem prawnika. Etap 1 budowy macierzy faktów: wskaż tematy, o których mowa w ${source}, zanim fakty zostaną opisane.`,
    `Temat to ZDARZENIE, FAKT albo INFORMACJA (np. „wiadomości do pokrzywdzonej”, „pismo z 4 maja”, „zakaz kontaktu”, „dane osobowe w piśmie”), NIGDY nazwa, rodzaj ani sygnatura dokumentu. Najpierw tematy, o których mówią co najmniej dwa ${scope === "witness" ? "protokoły" : "dokumenty"}, potem te ważne dla zagadnienia. Najwyżej ${limit} tematów.`,
    "Dla każdego tematu podaj cechy do porównania (np. „data”, „okres”, „kanał”, „treść”, „przebieg”, „ustalenie organu”, „ocena”, „twierdzenie strony”, „rozstrzygnięcie”, „źródło wiedzy”, „dokument powołany”) i nazwy dokumentów dokładnie jak w nagłówkach.",
    'Zwróć WYŁĄCZNIE wiersze JSON, jeden obiekt w wierszu: {"temat": "...", "cechy": ["..."], "dokumenty": ["..."]}',
    focus.trim() ? `Zagadnienie sprawy: ${focus.trim().slice(0, 600)}` : ""
  ]
    .filter(Boolean)
    .join("\n");
  return { system, user: records.map((record) => `## ${record}\n${unitList(units, record)}`).join("\n\n") };
}

export function parseTopics(text: string, records: readonly string[]): MatrixTopic[] {
  const known = new Map(records.map((record) => [fold(record), record]));
  // "D02" or "D02 — another label" is D02; an empty or unknown name is no document (it became the first one).
  const id = (name: string) => name.trim().split(/\s+/u)[0]!.toLowerCase();
  const resolve = (name: string) => (fold(name) ? known.get(fold(name)) ?? records.find((record) => id(record) === id(name)) ?? records.find((record) => fold(record).startsWith(fold(name))) : undefined);
  return jsonObjects(text)
    .map((item) => ({
      topic: String(item.temat ?? "").trim(),
      attributes: (Array.isArray(item.cechy) ? item.cechy : []).map((value) => String(value).trim()).filter(Boolean),
      records: [...new Set((Array.isArray(item.dokumenty) ? item.dokumenty : []).map((value) => resolve(String(value))).filter((value): value is string => Boolean(value)))]
    }))
    .filter((item) => item.topic && !records.some((record) => fold(record) === fold(item.topic)));
}

export function recordFactRequest(record: string, units: readonly WitnessStatement[], topics: readonly MatrixTopic[], scope: MatrixScope, others: readonly MatrixTopic[] = []): { system: string; user: string } {
  const system = [
    `Jesteś asystentem prawnika. Etap 2 budowy macierzy faktów: opisz, co ${scope === "witness" ? "świadek zeznał w tym protokole" : "stwierdza ten dokument"} o każdym temacie z listy.`,
    "Używaj DOKŁADNIE nazw tematów i cech z listy, żeby fakty z różnych dokumentów dało się porównać; nowy temat tylko wtedy, gdy ważnego faktu nie da się przypisać do żadnego z listy. Temat, o którym dokument nie mówi, pomiń.",
    "Ustalenie, ocenę i twierdzenie zapisz jako osobne cechy. Wypowiedź z zaimkiem przypisz do tematu poprzedniej. Gdy dokument powołuje się na inny dokument albo dowód, cecha „dokument powołany”; gdy mówi, skąd wie, cecha „źródło wiedzy”. Pomiń pouczenia, nagłówki i dane adresowe. Nie dodawaj faktów spoza dokumentu.",
    ...(scope === "documents" ? [SETTLE_REQUEST] : []),
    `Zwróć WYŁĄCZNIE wiersze JSON, jeden obiekt w wierszu: {"temat": "...", "cecha": "...", "wartosc": "najwyżej 12 słów", "cytat": "DOSŁOWNY fragment dokumentu, min. 3 słowa"}${scope === "documents" ? SETTLE_FIELDS : ""}`
  ].join("\n");
  const user = [
    "Tematy i cechy:",
    ...topics.map((topic) => `- ${topic.topic}: ${topic.attributes.join(", ") || "(cechy według treści)"}`),
    // Topics named from the beginnings of the documents: this one may speak of them further on, and under
    // another name its fact would not meet the other documents' in one row.
    ...(others.length ? ["Tematy z innych dokumentów (gdy ten dokument o nich mówi, użyj DOKŁADNIE tej nazwy i cech):", ...others.map((topic) => `- ${topic.topic}: ${topic.attributes.join(", ") || "(cechy według treści)"}`)] : []),
    "",
    `## ${record}`,
    unitList(units, record)
  ].join("\n");
  return { system, user };
}

/** The facts of one document's lines, each quote checked in that document. */
export function recordFacts(text: string, record: string, units: readonly WitnessStatement[]): { facts: DescribedFact[]; dropped: number } {
  const lines = jsonObjects(text).map((item) => ({ ...item, protokol: record }));
  return verifiedFacts(JSON.stringify(lines), units);
}

export async function stagedFactMatrix(
  units: readonly WitnessStatement[],
  focus: string,
  scope: MatrixScope,
  call: ModelCall,
  options: { concurrency?: number; topicTimeoutMs?: number; factTimeoutMs?: number } = {}
): Promise<{ facts: DescribedFact[]; dropped: number; topics: MatrixTopic[]; failures: string[]; open?: OpenPassage[] }> {
  const records = [...new Set(units.map((item) => item.heading || item.documentId))];
  const failures: string[] = [];
  const first = topicRequest(units, focus, scope);
  const topicReply = await call(first.system, first.user, options.topicTimeoutMs ?? 120_000);
  if (topicReply.failure) failures.push(`tematy: ${topicReply.failure}`);
  const topics = parseTopics(topicReply.text, records);
  if (!topics.length) return { facts: [], dropped: 0, topics, failures: [...failures, "tematy: brak tematów w odpowiedzi"] };
  // Every record is described (user 2027-01-01: all facts reach the matrix): the ten-record limit and the records the
  // topic list did not name left testimony out. Those of shared topics go first.
  const mentions = new Map(records.map((record) => [record, topics.filter((topic) => topic.records.includes(record)).length]));
  const chosen = [...records].sort((a, b) => mentions.get(b)! - mentions.get(a)!);
  const open: OpenPassage[] = [];
  const results: Array<{ facts: DescribedFact[]; dropped: number }> = [];
  let next = 0;
  const worker = async () => {
    while (next < chosen.length) {
      const record = chosen[next++]!;
      const own = topics.filter((topic) => !topic.records.length || topic.records.includes(record));
      const ask = recordFactRequest(record, units, own.length ? own : topics, scope, own.length ? topics.filter((topic) => !own.includes(topic)) : []);
      const reply = await call(ask.system, ask.user, options.factTimeoutMs ?? 150_000);
      if (reply.failure) failures.push(`${record}: ${reply.failure}`);
      const described = recordFacts(reply.text, record, units);
      const statements = units.filter((item) => (item.heading || item.documentId) === record);
      let left = undescribed(statements, described.facts);
      if (left.length && described.facts.length) {
        const more = completionRequest(record, left, topics, scope);
        const added = await call(more.system, more.user, options.factTimeoutMs ?? 150_000);
        if (added.failure) failures.push(`${record} (uzupełnienie): ${added.failure}`);
        described.facts.push(...recordFacts(added.text, record, units).facts);
        left = undescribed(statements, described.facts);
      }
      results.push(described);
      open.push(...left);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 4, chosen.length) }, worker));
  return { facts: results.flatMap((result) => result.facts), dropped: results.reduce((sum, result) => sum + result.dropped, 0), topics, failures, open };
}

// Nothing left out (2026-11-17): the 16.10.2025 protocol and the GDPR thread were not in
// the matrix because unrecognised documents were dropped above six, at most ten records were described
// and documents over 60k characters fell back to passages. Now every document is read: a document over
// ~20k characters in parts, each part one call, all in parallel and streamed; a part with no fact goes
// back to the model once and only an explicit "brak faktów do tematów" is accepted. What stays unread
// is a gap of the register (document-register.ts), and the pleading is then a draft.

export type MatrixDocument = { record: string; documentId: string; chunks: ReadonlyArray<{ index: number; text: string }> };
export type DocumentCoverage = { record: string; documentId: string; parts: number; facts: number; state: "READ" | "NO_FACTS" | "GAP"; reasons: string[] };
export const NO_FACTS_ANSWER = "brak faktów do tematów";

function paragraphUnits(document: MatrixDocument, maxUnit: number): WitnessStatement[] {
  return document.chunks.flatMap((chunk) => {
    const units: string[] = [];
    for (const paragraph of chunk.text.split(/\n\s*\n/u).map((item) => item.replace(/\s+/gu, " ").trim()).filter((item) => item.length >= 3)) {
      if (units.length && units[units.length - 1]!.length < 200) units[units.length - 1] += ` ${paragraph}`;
      else units.push(paragraph);
    }
    // A paragraph longer than a part (a scan without blank lines) is cut at sentence ends.
    return units
      .flatMap((text) => {
        if (text.length <= maxUnit) return [text];
        const pieces: string[] = [];
        let rest = text;
        while (rest.length > maxUnit) {
          const cut = rest.lastIndexOf(". ", maxUnit);
          const at = cut > maxUnit / 2 ? cut + 1 : maxUnit;
          pieces.push(rest.slice(0, at).trim());
          rest = rest.slice(at).trim();
        }
        return rest ? [...pieces, rest] : pieces;
      })
      .map((text) => ({ documentId: document.documentId, chunkIndex: chunk.index, heading: document.record, text }));
  });
}

/** The document in parts of about `partChars` characters, each part with its own heading. */
export function documentParts(document: MatrixDocument, partChars = 20_000): Array<{ part: string; units: WitnessStatement[] }> {
  const units = paragraphUnits(document, Math.max(1_000, Math.floor(partChars / 2)));
  const groups: WitnessStatement[][] = [];
  let size = 0;
  for (const unit of units) {
    if (!groups.length || size + unit.text.length > partChars) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1]!.push(unit);
    size += unit.text.length;
  }
  return groups.map((group, index) => {
    const part = groups.length > 1 ? `${document.record} (cz. ${index + 1}/${groups.length})` : document.record;
    return { part, units: group.map((unit) => ({ ...unit, heading: part })) };
  });
}

/** The beginning of every document within a common budget: the topics are named from all of them. */
export function topicExcerpts(documents: ReadonlyArray<{ record: string; units: readonly WitnessStatement[] }>, budget = 40_000): WitnessStatement[] {
  const share = Math.max(1_500, Math.floor(budget / Math.max(1, documents.length)));
  return documents.flatMap((document) => {
    const chosen: WitnessStatement[] = [];
    let size = 0;
    for (const unit of document.units) {
      if (size >= share) break;
      const text = unit.text.slice(0, share - size);
      chosen.push({ ...unit, heading: document.record, text });
      size += text.length;
    }
    return chosen;
  });
}

export function coverageRequest(part: string, units: readonly WitnessStatement[], topics: readonly MatrixTopic[]): { system: string; user: string } {
  const system = [
    "Jesteś asystentem prawnika. KONTROLA POKRYCIA macierzy faktów: z tego dokumentu (albo jego części) nie opisano dotąd żadnego faktu, a materiału nie wolno pominąć.",
    "Przeczytaj go jeszcze raz w całości. Opisz każdy fakt istotny dla tematów z listy; zdarzenie, oświadczenie albo informację ważną dla sprawy, której nie da się przypisać do tematu, zapisz pod nowym tematem.",
    `Tylko gdy dokument naprawdę nie zawiera żadnego faktu do tematów (np. sama koperta, pouczenie, potwierdzenie odbioru), zwróć jeden wiersz {"brak": "${NO_FACTS_ANSWER}", "powod": "czego dotyczy dokument, najwyżej 15 słów"}.`,
    SETTLE_REQUEST,
    `Fakty zwróć WYŁĄCZNIE jako wiersze JSON, jeden obiekt w wierszu: {"temat": "...", "cecha": "...", "wartosc": "najwyżej 12 słów", "cytat": "DOSŁOWNY fragment dokumentu, min. 3 słowa"}${SETTLE_FIELDS}`
  ].join("\n");
  const user = ["Tematy i cechy:", ...topics.map((topic) => `- ${topic.topic}: ${topic.attributes.join(", ") || "(cechy według treści)"}`), "", `## ${part}`, unitList(units, part)].join("\n");
  return { system, user };
}

/** The model's explicit answer that the document states nothing on the topics, with its reason. */
export function explicitNoFacts(text: string): string | null {
  const item = jsonObjects(text).find((object) => new RegExp(NO_FACTS_ANSWER, "iu").test(String(object.brak ?? "")));
  return item ? String(item.powod ?? "").trim() || NO_FACTS_ANSWER : null;
}

export async function fullDocumentMatrix(
  documents: readonly MatrixDocument[],
  focus: string,
  call: ModelCall,
  options: {
    concurrency?: number; partChars?: number; topicTimeoutMs?: number; factTimeoutMs?: number; retryTimeoutMs?: number; linkTimeoutMs?: number; topicBudget?: number; topicLimit?: number;
    // The witness matrix's topics: a document on the same event uses the same name, so the testimony
    // and the documents meet in one row (the ban message of 29.09 against "po ustaniu stosunku pracy").
    seedTopics?: readonly MatrixTopic[];
    // Each part read (done / all): the live steps show what is read and what is left, as the pleading monitor does.
    onPart?: (progress: { record: string; part: string; done: number; total: number; facts: number; retry: boolean }) => void;
  } = {}
): Promise<{ facts: DescribedFact[]; dropped: number; topics: MatrixTopic[]; failures: string[]; coverage: DocumentCoverage[]; open: OpenPassage[]; links?: FactLinks }> {
  const failures: string[] = [];
  const parted = documents.map((document) => ({ document, parts: documentParts(document, options.partChars ?? 20_000) }));
  const records = documents.map((document) => document.record);
  const excerpts = topicExcerpts(
    parted.map((item) => ({ record: item.document.record, units: item.parts.flatMap((part) => part.units) })),
    options.topicBudget ?? 40_000
  );
  const first = topicRequest(excerpts, focus, "documents", options.topicLimit ?? 24);
  const seeds = options.seedTopics ?? [];
  if (seeds.length) {
    first.system += `\nTematy z macierzy zeznań świadka w tej sprawie: gdy dokument mówi o tym samym zdarzeniu, użyj DOKŁADNIE tej nazwy tematu i tych cech: ${seeds.map((topic) => `„${topic.topic}” (${topic.attributes.join(", ")})`).join("; ")}.`;
  }
  const topicReply = await call(first.system, first.user, options.topicTimeoutMs ?? 90_000);
  if (topicReply.failure) failures.push(`tematy: ${topicReply.failure}`);
  const parsed = parseTopics(topicReply.text, records);
  // The seeds stay on the list for every document even when the model did not repeat them.
  const topics = [...parsed, ...seeds.filter((seed) => !parsed.some((topic) => fold(topic.topic) === fold(seed.topic))).map((seed) => ({ ...seed, records: [] }))];
  const jobs = parted.flatMap((item) => item.parts.map((part) => ({ document: item.document, ...part })));
  const results = new Map<string, { facts: DescribedFact[]; dropped: number; none: string | null; failure: string }>();
  let done = 0;
  const run = async (job: (typeof jobs)[number], retry: boolean) => {
    const own = topics.filter((topic) => !topic.records.length || topic.records.includes(job.document.record));
    const ask = retry ? coverageRequest(job.part, job.units, topics) : recordFactRequest(job.part, job.units, own.length ? own : topics, "documents", own.length ? topics.filter((topic) => !own.includes(topic)) : []);
    const reply = await call(ask.system, ask.user, retry ? options.retryTimeoutMs ?? 90_000 : options.factTimeoutMs ?? 120_000);
    const described = recordFacts(reply.text, job.part, job.units);
    // The facts of every part are the document's: RÓŻNE is counted between documents, not parts.
    const facts = described.facts.map((fact) => ({ ...fact, record: job.document.record }));
    const before = results.get(job.part);
    results.set(job.part, {
      facts: [...(before?.facts ?? []), ...facts],
      dropped: (before?.dropped ?? 0) + described.dropped,
      none: explicitNoFacts(reply.text),
      failure: reply.failure
    });
    if (reply.failure) failures.push(`${job.part}${retry ? " (kontrola pokrycia)" : ""}: ${reply.failure}`);
    if (!retry) done += 1;
    options.onPart?.({ record: job.document.record, part: job.part, done, total: jobs.length, facts: facts.length, retry });
  };
  const pool = async (list: typeof jobs, retry: boolean) => {
    let next = 0;
    const worker = async () => {
      while (next < list.length) await run(list[next++]!, retry);
    };
    await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 6, list.length) }, worker));
  };
  if (topics.length) await pool(jobs, false);
  else failures.push("tematy: brak tematów w odpowiedzi");
  // Every part with no fact goes back once (also when the topics failed: then it is described freely).
  await pool(jobs.filter((job) => !results.get(job.part)?.facts.length), true);
  // The sentences no fact quotes (left out by the reading, or described with words the document does not hold)
  // go back once; what nobody described then is shown to the writer verbatim (fact-links.ts).
  const openOf = (job: (typeof jobs)[number]) => undescribed(job.units, results.get(job.part)?.facts ?? []).map((item) => ({ ...item, record: job.document.record }));
  const incomplete = jobs.filter((job) => results.get(job.part)?.facts.length && openOf(job).length);
  let completing = 0;
  await Promise.all(Array.from({ length: Math.min(options.concurrency ?? 6, incomplete.length) }, async () => {
    while (completing < incomplete.length) {
      const job = incomplete[completing++]!;
      const ask = completionRequest(job.part, openOf(job), topics);
      const reply = await call(ask.system, ask.user, options.factTimeoutMs ?? 120_000);
      if (reply.failure) failures.push(`${job.part} (uzupełnienie): ${reply.failure}`);
      const added = recordFacts(reply.text, job.part, job.units);
      const before = results.get(job.part)!;
      // A quote the document does not hold is no loss by itself: its sentence stays on the open list.
      results.set(job.part, { ...before, facts: [...before.facts, ...added.facts.map((fact) => ({ ...fact, record: job.document.record }))] });
      options.onPart?.({ record: job.document.record, part: job.part, done, total: jobs.length, facts: added.facts.length, retry: true });
    }
  }));
  const coverage: DocumentCoverage[] = parted.map(({ document, parts }) => {
    const own = parts.map((part) => ({ part: part.part, result: results.get(part.part) }));
    const facts = own.reduce((sum, item) => sum + (item.result?.facts.length ?? 0), 0);
    const open = own.filter((item) => !item.result?.facts.length && !item.result?.none);
    const reasons = open.map((item) => `${item.part}: ${item.result?.failure || "brak faktów i brak potwierdzenia „brak faktów do tematów”"}`);
    // A document with no text (a scan without OCR) was "read, no facts": nothing of it was read.
    if (!parts.length) reasons.push("brak tekstu dokumentu (skan bez rozpoznanego tekstu)");
    const state: DocumentCoverage["state"] = open.length || !parts.length ? "GAP" : facts ? "READ" : "NO_FACTS";
    if (state === "NO_FACTS") reasons.push(...own.map((item) => item.result?.none ?? "").filter(Boolean));
    return { record: document.record, documentId: document.documentId, parts: parts.length, facts, state, reasons };
  });
  // In the documents' order, whichever answer came first: the same files give the same numbers.
  const all = jobs.flatMap((job) => results.get(job.part) ?? []);
  const facts = all.flatMap((item) => item.facts);
  let links: FactLinks | undefined;
  if (facts.length > 1) {
    const ask = linkRequest(facts, focus);
    const reply = await call(ask.system, ask.user, options.linkTimeoutMs ?? 180_000);
    if (reply.failure) failures.push(`powiązania faktów: ${reply.failure}`);
    links = parseLinks(reply.text, facts.length);
  }
  return { facts, dropped: all.reduce((sum, item) => sum + item.dropped, 0), topics, failures, coverage, open: jobs.flatMap(openOf), ...(links ? { links } : {}) };
}

// The case's matrices in an ordinary turn (user 2026-12-20: "czy model wraca do dokumentów, aby
// odświeżyć informacje, korzystając z macierzy faktów"): a matrix built for a pleading stays in the
// case's record; a later question about its topics gets its rows as a map of the files, each with
// the passage it came from, and the model reads the passage again before it relies on the fact.
// The application then checks which passages outside the context the turn really read.

export type StoredMatrix = { key: string; at: string; value: unknown };
export type MatrixPassage = { documentId: string; chunkIndex: number };

const recallStop = new Set(["ktory", "ktora", "ktore", "jaki", "jaka", "jakie", "czy", "jest", "sprawie", "sprawy", "tej", "tego", "oraz", "przez", "jako", "kiedy", "gdzie", "dlaczego", "moze", "mozna", "wedlug", "prosze", "napisz", "przygotuj"]);
const recallStems = (text: string) =>
  [...new Set(fold(text).split(" ").filter((word) => word.length >= 4 && !recallStop.has(word)).map((word) => word.slice(0, Math.max(4, word.length - 3))))];

/** The facts of the stored matrices (newest first), each fact once. */
export function storedMatrixFacts(entries: readonly StoredMatrix[]): DescribedFact[] {
  const seen = new Set<string>();
  const facts: DescribedFact[] = [];
  // D01..DN number the documents of one matrix: the same document has another number in an older one (two
  // columns, a fact "confirmed" by itself), another document the same (one column). The newest name stays.
  const names = new Map<string, string>();
  const named = (fact: DescribedFact): DescribedFact => {
    if (typeof fact.record !== "string" || !/^D\d+ — /u.test(fact.record)) return fact;
    const known = names.get(fact.documentId);
    const record = known ?? ([...names.values()].includes(fact.record) ? `${fact.record.replace(/^D\d+ — /u, "")} (${fact.documentId})` : fact.record);
    names.set(fact.documentId, record);
    return record === fact.record ? fact : { ...fact, record };
  };
  for (const entry of [...entries].sort((a, b) => b.at.localeCompare(a.at))) {
    const list = (entry.value as { facts?: unknown } | null)?.facts;
    if (!Array.isArray(list)) continue;
    for (const fact of list as DescribedFact[]) {
      if (!fact || typeof fact.topic !== "string" || typeof fact.attribute !== "string" || typeof fact.value !== "string" || typeof fact.documentId !== "string" || !Number.isInteger(fact.chunkIndex)) continue;
      const key = `${fact.documentId}|${fact.chunkIndex}|${fold(fact.topic)}|${fold(fact.attribute)}|${fold(fact.value)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      facts.push(named(fact));
    }
  }
  return facts;
}

/** The chat's own step message or a bare go-ahead: it names no topic. */
export function isStepMessage(message: string): boolean {
  const text = message.trim();
  return continuesPipeline(text) || /^\s*(?:kontynuuj|dokończ\s+analiz\p{L}*|dosyłam|przejdź\s+do\s+(?:etapu|kroku)|wykonaj\s+(?:ponownie\s+)?krok)(?![\p{L}])/iu.test(text);
}

/**
 * The words the recall goes by: the latest message, or for "Kontynuuj." / "tak" what the user asked last
 * (every step of a workflow is such a message, so the matrix never came back in one, probe 2026-12-22).
 */
export function recallQuestion(query: string): string {
  const turns = query
    .split(/\n\n(?=Użytkownik: |Asystent: )/u)
    .filter((part) => part.startsWith("Użytkownik: "))
    .map((part) => part.slice("Użytkownik: ".length));
  const latest = turns.at(-1) ?? query;
  if (!isStepMessage(latest)) return latest;
  return turns.filter((turn) => !isStepMessage(turn)).slice(-3).map((turn) => turn.slice(0, 2_000)).join("\n") || latest;
}

/**
 * The rows of the stored matrices the question is about, as a map of the files with the order to
 * read each passage that is not in the context; null when no row concerns the question.
 */
export function matrixRecall(
  entries: readonly StoredMatrix[],
  question: string,
  options: { inContext?: (passage: MatrixPassage) => boolean; readTool?: string | null; limitRows?: number; continuing?: boolean } = {}
): { prompt: string; passages: MatrixPassage[]; rows: number } | null {
  const stems = recallStems(question);
  if (!stems.length && !options.continuing) return null;
  const rows = factRows(storedMatrixFacts(entries));
  const score = (row: FactRow) => {
    const text = fold([row.topic, row.attribute, ...row.cells.flatMap((cell) => cell.facts.flatMap((fact) => [fact.value, fact.quote]))].join(" "));
    return stems.reduce((sum, stem) => sum + (text.includes(stem) ? 1 : 0), 0);
  };
  const picked = rows
    .map((row) => ({ row, value: score(row) + (row.differs ? 0.5 : 0) }))
    // A step of a workflow also gets the rows where the documents differ, whatever the words of the request.
    .filter((item) => item.value >= (options.continuing ? 0.5 : 1))
    .sort((a, b) => b.value - a.value)
    .slice(0, options.limitRows ?? 12)
    .map((item) => item.row);
  if (!picked.length) return null;
  const passages = new Map<string, MatrixPassage>();
  for (const row of picked) for (const cell of row.cells) for (const fact of cell.facts) {
    const passage = { documentId: fact.documentId, chunkIndex: fact.chunkIndex };
    if (!options.inContext?.(passage)) passages.set(`${passage.documentId}:${passage.chunkIndex}`, passage);
  }
  const readTool = options.readTool ?? null;
  const prompt = [
    "# MACIERZ FAKTÓW SPRAWY Z AKT — WIERSZE DOTYCZĄCE PYTANIA (zbudowana wcześniej w tej sprawie, cytaty sprawdzone wtedy w dokumentach)",
    "To mapa akt, nie dowód: pokazuje, gdzie w dokumentach jest dany fakt i gdzie dokumenty się różnią (RÓŻNE).",
    readTool
      ? `Zanim oprzesz odpowiedź na fakcie z macierzy, doczytaj wskazany fragment narzędziem ${readTool} (documentId i numer fragmentu z odsyłacza [[LEXDOC:documentId:fragment]]), chyba że jest już w LOCAL_DOCUMENT_CONTEXT. Rozstrzyga brzmienie dokumentu: gdy różni się od macierzy, powiedz to wprost.`
      : "Odczyt akt nie jest dostępny w tej turze: fakt z macierzy podawaj z jej cytatem i odsyłaczem i zaznacz, że nie sprawdzono go ponownie w dokumencie.",
    ...picked.map(
      (row) =>
        `- ${row.topic} / ${row.attribute}${row.differs ? differsMark(row) : row.cells.length >= 2 ? " · zgodne" : ""}: ` +
        row.cells.map((cell) => `[${cell.record}] ${cell.facts.map((fact) => `${fact.value} („${fact.quote}” [[LEXDOC:${fact.documentId}:${fact.chunkIndex}]])`).join("; ")}`).join(" ‖ ")
    ),
    ...(readTool && passages.size ? [`Fragmenty do doczytania: ${[...passages.values()].map((item) => `${item.documentId}:${item.chunkIndex}`).join(", ")}`] : [])
  ].join("\n");
  return { prompt, passages: [...passages.values()], rows: picked.length };
}

/** The passages the turn was told to read and did not. */
export function unreadPassages(passages: readonly MatrixPassage[], reads: ReadonlyArray<{ documentId: string; chunks: ReadonlyArray<{ index: number }> }>): MatrixPassage[] {
  const read = new Set(reads.flatMap((item) => item.chunks.map((chunk) => `${item.documentId}:${chunk.index}`)));
  return passages.filter((item) => !read.has(`${item.documentId}:${item.chunkIndex}`));
}
