// Every fact of the files reaches the letter (user 2027-01-01: "wszystkie zebrane fakty, absolutnie wszystkie,
// powinny trafiać do macierzy, aby system mógł je używać"). Three leaks were measured on a large claim:
// 1. a sentence nobody described was nowhere in the matrix and nobody knew it;
// 2. two documents dated the accident differently, but one date stood under "przebieg wypadku / data" and the
//    other under "ochrona z OC / data zdarzenia podana w decyzji": no row held both, so no difference was seen;
// 3. the hospital stay was in the matrix under the treatment, and the claim it justifies never mentioned it.
// So: the words no fact quotes go back to the model and what is still left is shown verbatim; all facts are then
// linked in one call (contradictions across topics, the facts for and against each claim); facts linked to
// nothing are listed; the draft is checked against the links.
import { figureTokens, jsonObjects, type DescribedFact, type MatrixTopic } from "./fact-matrix.js";
import { SETTLE_FIELDS, SETTLE_REQUEST } from "./facts-to-settle.js";
import type { WitnessStatement } from "./witness-statements.js";

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/gu, "l");
const letters = (text: string) => fold(text).replace(/[^\p{L}\d]+/gu, "");

export type OpenPassage = { documentId: string; chunkIndex: number; record: string; text: string };

/** The sentences of a document no fact quotes, in the document's own words and order. */
export function undescribed(units: readonly WitnessStatement[], facts: readonly DescribedFact[]): OpenPassage[] {
  let joined = "";
  const origin: Array<[unit: number, at: number]> = [];
  units.forEach((unit, index) => {
    let at = 0;
    for (const char of unit.text) {
      for (const letter of letters(char)) {
        joined += letter;
        origin.push([index, at]);
      }
      at += char.length;
    }
  });
  const quoted = units.map((unit) => new Uint8Array(unit.text.length));
  for (const fact of facts) {
    let from = 0;
    for (const piece of fact.quote.split(/\[?(?:…|\.{3})\]?/u).map(letters).filter(Boolean)) {
      const at = joined.indexOf(piece, from);
      if (at < 0) break;
      for (let index = at; index < at + piece.length; index += 1) quoted[origin[index]![0]]![origin[index]![1]] = 1;
      from = at + piece.length;
    }
  }
  return units.flatMap((unit, index) => {
    const open: OpenPassage[] = [];
    let start = 0;
    const ends = [...unit.text.matchAll(/(?<=(?<!(?<!\p{L})(?:art|ust|pkt|godz|nr|poz|tel|ok|zob|por|str|dr|im|ul|al|os|zł|tys|mln|św|ds|lek|med|mgr|inż|prof|sygn))[.;!?])\s+(?=[\p{Lu}\d„"–-])|\s+(?=[–•*-]\s+\p{L})/gu)].map((match) => match.index);
    for (const end of [...ends, unit.text.length]) {
      const text = unit.text.slice(start, end);
      const words = [...text.matchAll(/[\p{L}\d]+/gu)];
      const free = words.filter((word) => !quoted[index]![start + word.index]);
      // A quote takes the words that say the fact; a few connecting ones beside it are no gap.
      if (free.length >= 4 && free.length >= words.length * 0.4) open.push({ documentId: unit.documentId, chunkIndex: unit.chunkIndex, record: unit.heading || unit.documentId, text: text.trim() });
      start = end;
    }
    return open;
  });
}

/** The call that describes what the first reading left out. */
export function completionRequest(part: string, open: readonly OpenPassage[], topics: readonly MatrixTopic[], scope: "documents" | "witness" = "documents"): { system: string; user: string } {
  return {
    system: [
      "Jesteś asystentem prawnika. UZUPEŁNIENIE macierzy faktów: poniższe zdania dokumentu nie mają w niej żadnego faktu, a macierz ma objąć wszystkie fakty z akt.",
      "Z każdego zdania zapisz każdy fakt: zdarzenie, datę, okres, kwotę, liczbę, osobę i jej rolę, stan zdrowia lub rzeczy, oświadczenie, żądanie, stanowisko, powołany dowód. Drobny szczegół też jest faktem: o jego znaczeniu rozstrzyga prawnik, nie ty. Pomiń tylko nagłówki, adresy, pouczenia, zwroty grzecznościowe i zdania bez treści.",
      "Gdy fakt należy do tematu i cechy z listy, użyj DOKŁADNIE tych nazw; w innym razie nazwij nowy temat rzeczownikowo.",
      ...(scope === "documents" ? [SETTLE_REQUEST] : []),
      `Zwróć WYŁĄCZNIE wiersze JSON, jeden obiekt w wierszu: {"temat": "...", "cecha": "...", "wartosc": "najwyżej 12 słów", "cytat": "DOSŁOWNY fragment zdania, min. 3 słowa"}${scope === "documents" ? SETTLE_FIELDS : ""}. Gdy żadne zdanie nie zawiera faktu, zwróć {"brak": "brak faktów do tematów"}.`
    ].join("\n"),
    user: ["Tematy i cechy:", ...topics.map((topic) => `- ${topic.topic}: ${topic.attributes.join(", ") || "(cechy według treści)"}`), "", `## ${part}`, ...open.map((item) => `- ${item.text}`)].join("\n")
  };
}

/** Numbers of facts are their places in the matrix's fact list. */
export type FactConflict = { about: string; facts: number[]; effect: string };
// key: the supporting facts without which the claim or its amount is not shown; the draft is checked for these.
export type ClaimFacts = { claim: string; supports: number[]; opposes: number[]; key: number[]; assessed?: boolean };
export type FactLinks = { conflicts: FactConflict[]; claims: ClaimFacts[] };

const shortRecord = (record: string) => record.split(" — ")[0]!;
const factLine = (fact: DescribedFact) => `[${shortRecord(fact.record)}] ${fact.attribute}: ${fact.value}`;

export function linkRequest(facts: readonly DescribedFact[], focus: string): { system: string; user: string } {
  const byTopic = new Map<string, string[]>();
  facts.forEach((fact, index) => byTopic.set(fact.topic, [...(byTopic.get(fact.topic) ?? []), `${index + 1} ${factLine(fact)}`]));
  return {
    system: [
      "Jesteś asystentem prawnika. Etap 3 budowy macierzy faktów: powiąż ponumerowane fakty. Opieraj się tylko na nich.",
      "SPRZECZNOŚĆ — co najmniej dwa fakty podają tę samą okoliczność inaczej (data, okres, kwota, liczba, osoba, miejsce, przebieg), także gdy stoją pod różnymi tematami i cechami albo w jednym dokumencie. Porównaj każdą datę, kwotę i liczbę powtarzaną w kilku dokumentach. Wskaż też błąd w dokumencie strony przeciwnej lub organu (zła data zdarzenia, zły rachunek, pominięta pozycja) i wyliczenie, które nie zgadza się z danymi źródłowymi. Różnica ocen albo stanowisk stron bez różnicy faktów nie jest sprzecznością.",
      "ŻĄDANIE — każde roszczenie, wniosek i zarzut, o których mówi zagadnienie albo akta, także koszty, odsetki i zarzuty przeciwnika. „za”: wszystkie fakty, które uzasadniają jego istnienie, WYSOKOŚĆ (czas trwania, natężenie, trwałość, skutki, liczba dni, rokowania, wiek, sposób wyliczenia), wymagalność albo dowód; „przeciw”: wszystkie, które je osłabiają. Zarzut przeciwnika zapisz jako „Obrona przed zarzutem: …”; „za” to wtedy fakty, które go odpierają. Jeden fakt może należeć do kilku żądań. Każdy fakt, który do czegoś służy, ma się znaleźć co najmniej raz. „klucz”: z „za” tylko te, bez których żądanie albo jego wysokość traci uzasadnienie (w kwocie zależnej od oceny: czas trwania z liczbami, zabiegi i operacje, skutki trwałe, rokowania), zwykle 2–8; nie dowód na coś, co podaje już inny fakt kluczowy. Żądanie, którego pismo nie powinno zgłaszać, oraz pozycje formalne (właściwość, oznaczenie stron, koszty, wnioski dowodowe) mają klucz pusty. „ocenne”: true, gdy wysokość żądania zależy od oceny sądu (np. zadośćuczynienie, renta, miarkowanie), a nie z rachunku.",
      'Zwróć WYŁĄCZNIE wiersze JSON, jeden obiekt w wierszu: {"rodzaj": "SPRZECZNOŚĆ", "okolicznosc": "...", "fakty": [3, 57], "skutek": "która wersja ma mocniejszy dowód, czyj to błąd i co z niego wynika; najwyżej 25 słów"} albo {"rodzaj": "ŻĄDANIE", "zadanie": "...", "za": [1, 2, 5], "przeciw": [9], "klucz": [2], "ocenne": true}',
      focus.trim() ? `Zagadnienie sprawy: ${focus.trim().slice(0, 1_500)}` : ""
    ].filter(Boolean).join("\n"),
    user: [...byTopic].map(([topic, lines]) => `## ${topic}\n${lines.join("\n")}`).join("\n\n")
  };
}

export function parseLinks(text: string, count: number): FactLinks {
  const numbers = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).map(Number).filter((item) => Number.isInteger(item) && item >= 1 && item <= count))].map((item) => item - 1);
  const links: FactLinks = { conflicts: [], claims: [] };
  for (const item of jsonObjects(text)) {
    const about = String(item.okolicznosc ?? "").trim();
    const claim = String(item.zadanie ?? "").trim();
    const facts = numbers(item.fakty);
    if (about && facts.length >= 2) links.conflicts.push({ about, facts, effect: String(item.skutek ?? "").trim() });
    const supports = numbers(item.za);
    const opposes = numbers(item.przeciw);
    if (claim && supports.length + opposes.length) links.claims.push({ claim, supports, opposes, key: numbers(item.klucz).filter((index) => supports.includes(index)), ...(item.ocenne === true ? { assessed: true } : {}) });
  }
  return links;
}

/** The facts neither a contradiction nor a claim holds. */
export function unlinkedFacts(facts: readonly DescribedFact[], links: FactLinks): number[] {
  const linked = new Set([...links.conflicts.flatMap((item) => item.facts), ...links.claims.flatMap((item) => [...item.supports, ...item.opposes])]);
  return facts.map((_, index) => index).filter((index) => !linked.has(index));
}

export function linksPrompt(facts: readonly DescribedFact[], links: FactLinks | undefined, open: readonly OpenPassage[] = []): string {
  const sections: string[] = [];
  const list = (numbers: readonly number[]) => numbers.map((index) => factLine(facts[index]!)).join("; ");
  if (links && (links.claims.length || links.conflicts.length)) {
    const loose = unlinkedFacts(facts, links);
    sections.push(
      [
        "# FAKTY Z MACIERZY PRZYPISANE DO ŻĄDAŃ",
        "Uzasadnienie każdego żądania opiera się na wszystkich faktach „za”, które coś do niego wnoszą: fakt podany tylko w opisie zdarzeń nie uzasadnia jeszcze żądania. Kwotę zależną od oceny uzasadniają czas trwania, natężenie, trwałość i skutki, z liczbami i datami. Fakty „przeciw” pismo ujawnia i odpiera albo o ryzyku mówi użytkownikowi poza pismem.",
        ...links.claims.map((item) => `## ${item.claim}${item.supports.length ? `\n- za: ${list(item.supports)}` : ""}${item.opposes.length ? `\n- przeciw: ${list(item.opposes)}` : ""}`),
        ...(loose.length ? [`## Bez przypisania (sprawdź, czy któryś nie wspiera żądania albo zarzutu)\n- ${list(loose)}`] : [])
      ].join("\n")
    );
  }
  if (open.length) {
    const shown: string[] = [];
    let size = 0;
    for (const item of open) {
      if (size + item.text.length > OPEN_CHARS) break;
      size += item.text.length;
      shown.push(`- [${shortRecord(item.record)}] „${item.text}” [[LEXDOC:${item.documentId}:${item.chunkIndex}]]`);
    }
    sections.push(
      [
        "# ZDANIA DOKUMENTÓW BEZ OPISANEGO FAKTU (dosłownie; zwykle formuły i nagłówki, ale sprawdź każde)",
        ...shown,
        ...(shown.length < open.length ? [`Oraz ${open.length - shown.length} dalszych zdań z: ${[...new Set(open.slice(shown.length).map((item) => item.record))].join("; ")} — przeczytaj je w dokumentach.`] : [])
      ].join("\n")
    );
  }
  return sections.join("\n\n");
}
const OPEN_CHARS = 15_000;

const words = (text: string) => new Set(fold(text).replace(/[^\p{L}\d]+/gu, " ").split(" ").filter((word) => word.length >= 4 && !/\d/u.test(word)).map((word) => word.slice(0, 5)));
const figures = (text: string) => new Set([...figureTokens(text).kinds.values()].flatMap((set) => [...set]));
// "Datę 12 listopada potwierdzają…": a date said again without its year is the same date; a period's first day
// ("od 12 do 21 listopada") is a date too.
const MONTH = "(?:stycz|lut|mar|kwie|maj|czerw|lip|sierp|wrze|pa[zź]dziern|listopad|grud)";
const days = (text: string) => {
  const found = new Set<string>();
  for (const match of text.toLowerCase().matchAll(new RegExp(`(?:\\b(\\d{1,2})\\s*(?:do|[–-]|i|a)\\s*)?\\b(\\d{1,2})\\s+(${MONTH})`, "gu"))) for (const day of [match[1], match[2]]) if (day) found.add(`${Number(day)} ${match[3]!.slice(0, 3)}`);
  for (const token of figureTokens(text).kinds.get("dat") ?? []) {
    const [, month, day] = /^dat\d{4}(\d{2})(\d{2})$/u.exec(token) ?? [];
    if (month) found.add(`${Number(day)} ${["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paz", "lis", "gru"][Number(month) - 1]}`);
  }
  return new Set([...found].map((item) => item.replace("ź", "z")));
};
/** Amounts, durations and the like as they are, dates by day and month. */
const numbersOf = (text: string) => new Set([...[...figures(text)].filter((item) => !item.startsWith("dat")), ...days(text)]);

/** A contradiction is used when one paragraph states the figures of two of its versions (or nearly all words of both). */
export function conflictStated(answer: string, versions: readonly string[]): boolean {
  const sides = versions.map((version) => ({ figures: numbersOf(version), words: words(version) }));
  const shared = (pick: (side: (typeof sides)[number]) => Set<string>) => [...pick(sides[0]!)].filter((item) => sides.every((side) => pick(side).has(item)));
  const common = new Set([...shared((side) => side.figures), ...shared((side) => side.words)]);
  return answer.split(/\n+/u).some((paragraph) => {
    const own = { figures: numbersOf(paragraph), words: words(paragraph) };
    return (
      sides.filter((side) => {
        const numbers = [...side.figures].filter((item) => !common.has(item));
        if (numbers.length) return numbers.some((item) => own.figures.has(item));
        const said = [...side.words].filter((item) => !common.has(item));
        return said.length > 0 && said.filter((item) => own.words.has(item)).length / said.length >= 0.6;
      }).length >= 2
    );
  });
}

export type UnusedClaimFacts = { claim: string; facts: DescribedFact[] };

const heading = (line: string) => /^\s*(?:#{1,6}\s|\*\*|(?:[IVX]+|\d+|[a-z])[.)]\s*\p{Lu}|[-–•]?\s*\*\*)/u.test(line);

/**
 * The key facts of each claim the draft does not give. A claim whose amount the court assesses needs them where it is
 * argued (the sections whose heading names it): a hospital stay told among the events does not yet justify the amount.
 * For the others any place in the draft will do.
 */
export function unusedClaimFacts(answer: string, facts: readonly DescribedFact[], links: FactLinks | undefined): UnusedClaimFacts[] {
  if (!links) return [];
  const sections: Array<{ title: Set<string>; lines: string[] }> = [{ title: new Set(), lines: [] }];
  for (const line of answer.split(/\n+/u)) {
    if (heading(line) && line.length < 160) sections.push({ title: words(line.replace(/[.:].{60,}$/u, "")), lines: [line] });
    else sections.at(-1)!.lines.push(line);
  }
  const claimWords = links.claims.map((item) => words(item.claim));
  return links.claims.flatMap((item, at) => {
    // Words of this claim most others do not have ("zadośćuczynienia", not "dopłata").
    const own = [...claimWords[at]!].filter((word) => claimWords.filter((other) => other.has(word)).length <= 2);
    const named = sections.filter((section) => own.some((word) => section.title.has(word)));
    const place = item.assessed && named.length && named.reduce((sum, section) => sum + section.lines.join(" ").length, 0) > 300 ? named : sections;
    const lines = place.flatMap((section) => section.lines).map((line) => ({ figures: numbersOf(line), words: words(line) }));
    const all = new Set(lines.flatMap((line) => [...line.figures]));
    const left = item.key.filter((index) => {
      const numbers = [...numbersOf(facts[index]!.value)];
      const said = [...words(facts[index]!.value)];
      if (numbers.length && numbers.filter((number) => all.has(number)).length / numbers.length >= 0.5) return false;
      return !lines.some((line) => said.length > 0 && said.filter((word) => line.words.has(word)).length / said.length >= 0.5);
    });
    return left.length ? [{ claim: item.claim, facts: left.map((index) => facts[index]!) }] : [];
  });
}

export function unusedCorrection(unused: readonly UnusedClaimFacts[]): string {
  return [
    "KONTROLA APLIKACJI — fakty z macierzy, bez których żądanie albo jego wysokość jest słabiej uzasadnione, a których projekt nie podaje przy tym żądaniu (mogą stać tylko w opisie zdarzeń). Fakt, który wzmacnia żądanie, jego wysokość, wymagalność albo dowód, dopisz zwięźle w uzasadnieniu TEGO żądania, z cytowanym dokumentem. Fakt, który tylko powtarza treść pisma albo nic nie wnosi, zostaw poza nim bez komentarza. Jeden fakt to dopowiedzenie w zdaniu, które już stoi w tym miejscu, albo najwyżej jedno krótkie zdanie: liczba, data albo skutek. Nie dodawaj rozdziałów, wyliczeń ani streszczeń i nie przepisuj opisu zdarzeń; pismo po poprawkach ma być dłuższe najwyżej o kilka procent.",
    ...unused.map((item) => `- ${item.claim}:\n${item.facts.map((fact) => `  - ${factLine(fact)} („${fact.quote}” [[LEXDOC:${fact.documentId}:${fact.chunkIndex}]])`).join("\n")}`)
  ].join("\n");
}
