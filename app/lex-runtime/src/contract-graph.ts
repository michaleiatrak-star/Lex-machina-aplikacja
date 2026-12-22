// The graph of a delivered agreement's provisions, read mechanically from its words before the
// model runs: who each numbered point binds, in whose favour, what it sanctions or waives, and
// the relations between points (a reference, a sanction, a waiver that cancels another point's
// right, two sanctions on the same conduct, an obligation left without a sanction). It is a
// skeleton the model confirms or corrects (analizator-umow-v1 CAL-GATE), not a legal finding:
// an 11B model read pkt 5 and pkt 10 apart until the relation was put in front of it (user
// report 2026-11-06).

import { contractYear, statutoryCatalogue, statutoryFlags, type StatutoryCheck } from "./contract-statutory.js";

export type ContractNode = {
  unit: string;
  text: string;
  bound: string[];
  favour: string[];
  kinds: Array<"OBOWIĄZEK" | "PRAWO" | "KARA" | "ZRZECZENIE" | "OŚWIADCZENIE">;
  references: string[];
  topics: string[];
};

export type ContractEdge = {
  from: string;
  to: string;
  relation: "ODSYŁA" | "SANKCJONUJE" | "ZNOSI PRAWO" | "PODWÓJNA SANKCJA" | "ASYMETRIA" | "SPRZECZNOŚĆ";
  note: string;
};

export type ContractGraph = { parties: string[]; nodes: ContractNode[]; edges: ContractEdge[]; kind?: ContractKind; year?: number | null };

const BOTH = "obie strony";

// Subjects two points can share: a sanction on one of them is a sanction on the same conduct.
const TOPICS: Array<[string, RegExp]> = [
  ["poufność", /poufno\p{L}*|tajemnic\p{L}*|ujawni\p{L}*/iu],
  ["konkurencja", /konkurencj\p{L}*|nakłani\p{L}*|rozpowszechni\p{L}*/iu],
  ["wynagrodzenie", /wynagrodzeni\p{L}*|odpraw\p{L}*|ekwiwalent\p{L}*|premi\p{L}*/iu],
  ["roszczenia", /roszcze\p{L}*/iu],
  ["odpowiedzialność", /odpowiedzialno\p{L}*|szkod\p{L}*/iu],
  ["termin", /termin\p{L}*|z dniem|do dnia/iu],
  ["czynsz", /czynsz\p{L}*/iu],
  ["kaucja", /kaucj\p{L}*/iu],
  ["wypowiedzenie", /wypowi[ae]d\p{L}*|wypowiedz\p{L}*/iu]
];

// Subjects whose amount one document gives once: two points with two amounts contradict each other.
const AMOUNT_TOPICS = new Set(["czynsz", "wynagrodzenie", "kaucja"]);
const amounts = (text: string) => [...text.matchAll(/(\d{1,3}(?:[ \u00a0.]\d{3})*|\d+)(?:,(\d{2}))?\s*(?:zł|złotych|PLN)/giu)].map((match) => Number(match[1]!.replace(/[ \u00a0.]/gu, "")) + Number(match[2] ?? 0) / 100);
// "żadna ze stron nie może wypowiedzieć" against "każda ze stron może wypowiedzieć".
const FORBIDS = /(?<![\p{L}])nie\s+(?:może|mogą|wolno|ma\s+prawa|mają\s+prawa)(?![\p{L}])|zakaz\p{L}*|wyłącz\p{L}*\s+(?:się\s+)?(?:możliwoś\p{L}*|praw\p{L}*)/iu;
const ALLOWS = /(?<![\p{L}])(?<!nie\s)(?:może|mogą|ma\s+prawo|mają\s+prawo|uprawnion\p{L}*)(?![\p{L}])/iu;

const stem = (word: string) => word.toLocaleLowerCase("pl").slice(0, Math.max(5, word.length - 3));

// Role names of the parties to agreements: a bracket ("(dalej: „Zamawiający”)", "(Wykonawca)") defines a party
// only by such a name, any other word in a bracket is a term of the agreement ("(zwane dalej „Informacjami”)").
const ROLE =
  /^(?:Zamawiając|Wykonawc|Podwykonawc|Inwestor|Sprzedając|Sprzedawc|Kupując|Nabywc|Zbywc|Wynajmując|Najemc|Podnajemc|Wydzierżawiając|Dzierżawc|Użyczając|Biorąc|Zleceniodawc|Zleceniobiorc|Pracodawc|Pracowni[ck]|Pożyczkodawc|Pożyczkobiorc|Kredytodawc|Kredytobiorc|Darczyńc|Obdarowan|Licencjodawc|Licencjobiorc|Dostawc|Odbiorc|Usługodawc|Usługobiorc|Finansując|Korzystając|Leasingodawc|Leasingobiorc|Poręczyciel|Wierzyciel|Dłużni[ck]|Agen[tc]|Komitent|Komisant|Przewoźni[ck]|Spedytor|Nadawc|Przechowawc|Składając|Ubezpieczyciel|Ubezpieczając|Franczyzodawc|Franczyzobiorc|Administrator|Przetwarzając|Deweloper|Cedent|Cesjonariusz|Zastawni[ck]|Lider|Partner|Wspólni[ck]|Klien[tc]|Zobowiązan|Uprawnion)/u;
const DEFINITION = /(?:zwan\p{L}*\s+(?:dalej|w\s+(?:dalszej|dalszych)\s+(?:części|częściach|treści|postanowieniach))(?:\s+(?:niniejszej\s+)?umowy)?|(?<!\p{L})dalej(?:\s+zwan\p{L}*)?)(?:\s+(?:także|również|jako|łącznie))?\s*[:–-]?\s*[„"»*]*(\p{Lu}\p{L}+)[”"«*]*/gu;
const BRACKETED = /\(\s*[„"»*]*(\p{Lu}\p{L}+)[”"«*]*\s*\)/gu;

/** Where the text names each party's role ("zwaną dalej „Pracodawcą”", "(dalej: „Zamawiający”)", "(Wykonawca)"). */
function partyDefinitions(text: string): Array<{ name: string; index: number; end: number }> {
  // "Pracodawcą" → Pracodawca, "Pracownikiem" → Pracownik, "Wynajmującym" → Wynajmujący, "WYKONAWCĄ" → Wykonawca.
  const nominative = (name: string) =>
    (name.length > 3 && name === name.toLocaleUpperCase("pl") ? name[0]! + name.slice(1).toLocaleLowerCase("pl") : name)
      .replace(/([cn])ym$/u, "$1y")
      .replace(/(?:ą|iem|em)$/u, (ending) => (ending === "ą" ? "a" : ""));
  const inBracket = (index: number) => text.lastIndexOf("(", index) > text.lastIndexOf(")", index) && index - text.lastIndexOf("(", index) < 40;
  const found: Array<{ name: string; index: number; end: number }> = [];
  for (const match of text.matchAll(DEFINITION)) {
    const name = nominative(match[1]!);
    if ((inBracket(match.index) || !/zwan/iu.test(match[0])) && !ROLE.test(name)) continue;
    found.push({ name, index: match.index, end: match.index + match[0].length });
  }
  // A bare role in a bracket after the party's data: only when nothing else names two parties.
  if (new Set(found.map((item) => item.name)).size < 2) {
    for (const match of text.matchAll(BRACKETED)) {
      const name = nominative(match[1]!);
      if (ROLE.test(name)) found.push({ name, index: match.index, end: match.index + match[0].length });
    }
  }
  // "Zamawiający: Alfa sp. z o.o." at the start of a line, the form of a table or a header.
  if (new Set(found.map((item) => item.name)).size < 2) {
    for (const match of text.matchAll(/(?:^|\n)[ \t|*]*(\p{Lu}\p{L}+)[ \t*]*[:|](?=[ \t*]*\S)/gu)) {
      const name = nominative(match[1]!);
      // The data follow the name here: the segment read for "sp. z o.o." or NIP is the line.
      const line = text.indexOf("\n", match.index + 1);
      if (ROLE.test(name)) found.push({ name, index: line < 0 ? text.length : line, end: line < 0 ? text.length : line });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

/** The parties' role names, in the nominative where the text gives it. */
export function contractParties(text: string): string[] {
  return [...new Set(partyDefinitions(text).map((item) => item.name))];
}

/**
 * Numbered points of the document, each with its text up to the next: "§ 4" (also alone on its line, with a
 * title under it), its paragraphs "§ 4 ust. 2" when it has any, or "pkt 5" / "12.W" in a document without "§".
 * An agreement with "§ 1" on a line of its own and paragraphs under it, the common layout, had no points at
 * all and so no dependency matrix in the case file (test 2026-12-22).
 */
export function contractUnits(text: string): Array<{ unit: string; text: string }> {
  const flat = (value: string) => value.replace(/\*\*/gu, "").replace(/\s+/gu, " ").trim();
  const sections: Array<{ label: string; number: number; index: number; start: number }> = [];
  for (const match of text.matchAll(/(?:^|\n)[ \t#*]*§[ \t]*(\d{1,3})([a-z]?)(?![\d\p{L}])[ \t]*[.):*]*/gu)) {
    const start = match.index + match[0].length;
    // A reference wrapped to the start of a line ("… zgodnie z\n§ 5 ust. 2") is no heading.
    if (/^[ \t]*(?:,|;|ust\.|pkt|zd\.|lit\.|(?:i|oraz|lub|niniejsz\p{L}*|umowy|powyżej|poniżej)(?!\p{L}))/u.test(text.slice(start, start + 40))) continue;
    const number = Number(match[1]);
    const last = sections.at(-1);
    if (last && (number < last.number || (number === last.number && !match[2]) || number > last.number + 10)) continue;
    sections.push({ label: `§ ${number}${match[2]}`, number, index: match.index, start });
  }
  if (sections.length >= 2) {
    return sections.flatMap((section, index) => {
      const body = text.slice(section.start, sections[index + 1]?.index);
      const items = numbered(body);
      if (items.length < 2) return [{ unit: section.label, text: flat(body) }];
      return items.map((item) => ({ unit: `${section.label} ust. ${item.number}`, text: flat(item.text) }));
    });
  }
  return numbered(text).map((item) => ({ unit: `pkt ${item.number}`, text: flat(item.text) }));
}

/** The points of a list running 1, 2, 3…: an amount or a year at the start of a line is no point. */
function numbered(text: string): Array<{ number: number; text: string }> {
  const heads: Array<{ number: number; index: number; start: number }> = [];
  for (const match of text.matchAll(/(?:^|\n)[ \t]*(\d{1,3})[ \t]*[.)]?(?!\d)(?=[ \t]*\p{Lu}|[ \t]*[„"(]|[ \t]+\p{Ll})/gu)) {
    if (Number(match[1]) === heads.length + 1) heads.push({ number: heads.length + 1, index: match.index, start: match.index + match[0].length });
  }
  return heads.map((head, index) => ({ number: head.number, text: text.slice(head.start, heads[index + 1]?.index) }));
}

// The inflected forms of a role: "Wykonawca" is Wykonawc-y/-ą/-ę, not "wykona" or "wykonanie", which the
// shortened stem also matched and gave a point to the wrong party (test 2026-12-22).
function mentioned(text: string, party: string): number {
  const base = /(?:ca|cy|ny)$/u.test(party) ? party.slice(0, -1) : /[^aeiouyąęó]$/u.test(party) ? party : stem(party);
  const match = new RegExp(`(?<![\\p{L}])${base}\\p{L}*`, "iu").exec(text);
  return match ? match.index : -1;
}

// A duty written in the future tense: "Wykonawca wykona remont", "Zamawiający przekaże projekt", "zapłaci".
const FUTURE_DUTY = /(?<![\p{L}])(?:wykona|przekaże|dostarczy|zapłaci|wyda|udostępni|zapewni|usunie|odbierze|dokona|przedłoży|przedstawi|ubezpieczy|zwróci|uiści|powiadomi|poinformuje|zrealizuje|rozpocznie|zakończy|ponosi|pokryje|naprawi|utrzyma)(?![\p{L}])/iu;

function node(unit: { unit: string; text: string }, parties: string[]): ContractNode {
  const text = unit.text;
  const kinds: ContractNode["kinds"] = [];
  const bound = new Set<string>();
  const favour = new Set<string>();
  const both = /(?:każd|żadn)\p{L}*\s+ze\s+stron|\bStron\p{L}*\s+(?:wspólnie|zgodnie|zobowiązuj)/iu.test(text);
  // The party before the first verb of obligation is the one bound.
  const verb = /zobowiąz\p{L}*|zapłac(?!ie(?![\p{L}]))\p{L}*|zapłaty|wypłac\p{L}*|odda\p{L}*|(?<![\p{L}])płaci\p{L}*|zachowa\p{L}*|zrzeka\p{L}*|oświadcza\p{L}*|ponosi|zwalnia\p{L}*|nie\s+może/iu.exec(text);
  const before = verb ? text.slice(0, verb.index) : text;
  // With no such verb ("Zamawiający przekaże Wykonawcy projekt") the party named first is the one acting.
  const subject = parties
    .map((party) => ({ party, at: mentioned(before, party) }))
    .filter((item) => item.at >= 0)
    .sort((left, right) => (verb ? right.at - left.at : left.at - right.at))[0]?.party;
  const other = (party: string) => parties.filter((item) => item !== party);
  if (both) bound.add(BOTH);
  else if (subject) bound.add(subject);
  if (/zrzeka\p{L}*\s+się|zrzec\p{L}*\s+się/iu.test(text)) kinds.push("ZRZECZENIE");
  if (/kar\p{L}*\s+(?:umown\p{L}*\s+)?(?:w\s+(?:kwocie|wysokości))|kar\p{L}*\s+umown\p{L}*\s+\d|zapłaty\s+kary/iu.test(text)) {
    kinds.push("KARA");
    if (both) favour.add(BOTH);
    else if (subject) for (const party of other(subject)) favour.add(party);
  }
  if (/z\s+zachowaniem\s+prawa\s+do\s+wynagrodzenia|wypłac\p{L}*|odpraw\p{L}*|ekwiwalent\p{L}*|należn\p{L}*\s+(?:pracownikowi|najemcy|zleceniobiorcy|wykonawcy)/iu.test(text)) {
    kinds.push("PRAWO");
    // "Pracodawca zwalnia Pracownika … z zachowaniem prawa do wynagrodzenia": in favour of the other.
    if (subject) for (const party of other(subject)) favour.add(party);
  }
  // "kaucję …, którą Wynajmujący zwróci": the return is the right of the party the returning one owes.
  const returned = /zwr[óo]c\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:kaucj|depozyt|zaliczk|zadat)\p{L}*|(?:kaucj|depozyt|zaliczk|zadat)\p{L}*[^.;]{0,60}?zwr[óo]c\p{L}*/iu.exec(text);
  if (returned && !kinds.includes("ZRZECZENIE")) {
    const verbAt = returned.index + returned[0].search(/zwr[óo]c/iu);
    const returning = parties
      .map((party) => ({ party, at: mentioned(text.slice(0, verbAt), party) }))
      .filter((item) => item.at >= 0)
      .sort((left, right) => right.at - left.at)[0]?.party;
    if (returning) {
      if (!kinds.includes("PRAWO")) kinds.push("PRAWO");
      for (const party of other(returning)) favour.add(party);
    }
  }
  if (/oświadcza\p{L}*/iu.test(text) && !kinds.length) kinds.push("OŚWIADCZENIE");
  if (/zobowiąz\p{L}*|zachowa\p{L}*\s+w\s+(?:ścisłej\s+)?tajemnicy|nie\s+może|do\s+nienaruszania|nienakłaniania|nierozpowszechniania/iu.test(text) && !kinds.includes("KARA")) kinds.push("OBOWIĄZEK");
  else if (subject && !kinds.length && FUTURE_DUTY.test(text)) kinds.push("OBOWIĄZEK");
  const references = unitReferences(unit);
  // "0,5% wynagrodzenia" is what a penalty is counted from, not what it sanctions.
  const about = kinds.includes("KARA") ? text.replace(/%\s*(?:(?:kwoty|wartości|łącznego|całkowitego|miesięcznego|umownego|ryczałtowego|należnego)\s+){0,3}(?:wynagrodzeni|czynsz|kaucj)\p{L}*/giu, "%") : text;
  const topics = TOPICS.filter(([, pattern]) => pattern.test(about)).map(([name]) => name);
  return { unit: unit.unit, text, bound: [...bound], favour: [...favour], kinds, references: [...new Set(references)].filter((item) => item !== unit.unit), topics };
}

/** The points of the agreement this one names; a provision of an act ("art. 484 § 2 k.c.") is none. */
function unitReferences(unit: { unit: string; text: string }): string[] {
  const list = "\\d{1,3}[a-z]?(?:\\s*(?:,|i|oraz|lub|[-–])\\s*\\d{1,3}[a-z]?(?![.,]?\\d))*";
  const numbers = (value: string) => value.match(/\d{1,3}[a-z]?/gu) ?? [];
  const own = /^(§ \d+[a-z]?)/u.exec(unit.unit)?.[1];
  const outside = (index: number) => !/\bart\.\s*\d+[^.;]{0,20}$/u.test(unit.text.slice(Math.max(0, index - 25), index));
  const found: string[] = [];
  const rest = unit.text.replace(new RegExp(`§§?\\s*(${list})(?:\\s*ust\\.\\s*(${list}))?`, "giu"), (whole: string, sections: string, paragraphs: string | undefined, index: number) => {
    if (outside(index)) {
      for (const section of numbers(sections)) {
        if (paragraphs) found.push(...numbers(paragraphs).map((paragraph) => `§ ${section} ust. ${paragraph}`));
        else found.push(`§ ${section}`);
      }
    }
    return " ".repeat(whole.length);
  });
  for (const match of rest.matchAll(new RegExp(`(zapis\\p{L}*\\s+(?:nr\\s*)?|ust\\.\\s*|pkt\\.?\\s*|punkt\\p{L}*\\s+)(${list})`, "giu"))) {
    if (!outside(match.index)) continue;
    // In an agreement with "§" a bare "ust. 1" is the same section's; "pkt" is an item within a paragraph.
    if (own) {
      if (/^ust/iu.test(match[1]!)) found.push(...numbers(match[2]!).map((paragraph) => `${own} ust. ${paragraph}`));
    } else found.push(...numbers(match[2]!).map((point) => `pkt ${point}`));
  }
  return found;
}

export function contractGraph(text: string): ContractGraph | null {
  const parties = contractParties(text);
  const units = contractUnits(text);
  if (units.length < 3 || parties.length < 2) return null;
  const nodes = units.map((unit) => node(unit, parties));
  const byUnit = new Map(nodes.map((item) => [item.unit, item]));
  const edges: ContractEdge[] = [];
  // "§ 1" of a section divided into paragraphs: its duties for a penalty, else its first paragraph; "§ 7 ust. 2"
  // of an undivided section: the section.
  const named = (reference: string, from: ContractNode): string[] => {
    if (byUnit.has(reference)) return [reference];
    const parts = nodes.filter((item) => item !== from && item.unit.startsWith(`${reference} ust. `));
    if (parts.length) {
      const duties = from.kinds.includes("KARA") ? parts.filter((item) => item.kinds.includes("OBOWIĄZEK")) : [];
      return (duties.length ? duties : parts.slice(0, 1)).map((item) => item.unit);
    }
    const section = reference.replace(/ ust\. .*$/u, "");
    return section !== reference && section !== from.unit && byUnit.has(section) ? [section] : [];
  };
  const holds = (item: ContractNode, party: string) => item.favour.includes(party) || item.favour.includes(BOTH);
  for (const [index, item] of nodes.entries()) {
    for (const target of new Set(item.references.flatMap((reference) => named(reference, item)))) edges.push({ from: item.unit, to: target, relation: item.kinds.includes("KARA") ? "SANKCJONUJE" : "ODSYŁA", note: "" });
    // "Za każde nieuprawnione naruszenie …" with no number: the nearest earlier point of the same
    // subject ("za opóźnienie w zapłacie czynszu" — the point on the rent), else the point before it.
    if (item.kinds.includes("KARA") && !item.references.length && index > 0) {
      const subject = (topic: string) => topic !== "termin" && topic !== "roszczenia" && topic !== "odpowiedzialność";
      const same = nodes
        .slice(0, index)
        .reverse()
        .find((target) => target.topics.some((topic) => subject(topic) && item.topics.includes(topic)));
      // Else the nearest earlier duty of the party the penalty binds; the point before only when it binds
      // that party (a penalty of the employee for being late sanctioned the employer's non-compete
      // compensation before it, test 2026-12-20).
      const penalised = item.bound.filter((party) => party !== BOTH);
      const binds = (target: ContractNode) => target.bound.includes(BOTH) || penalised.some((party) => target.bound.includes(party));
      const duty = same
        ? null
        : nodes
            .slice(0, index)
            .reverse()
            .find((target) => !target.kinds.includes("KARA") && binds(target) && target.kinds.includes("OBOWIĄZEK"));
      const before = nodes[index - 1]!;
      // "Za zwłokę w zakończeniu robót": the point that sets that term ("Termin zakończenia robót: …") is
      // sanctioned too, beside the duty itself (test 2026-12-22).
      const late = /(?:zwłok\p{L}*|opóźnieni\p{L}*)\s+w\s+(\p{L}{6,})/iu.exec(item.text)?.[1];
      const term = late ? nodes.slice(0, index).find((target) => target.topics.includes("termin") && target.text.toLocaleLowerCase("pl").includes(late.toLocaleLowerCase("pl").slice(0, 6))) : undefined;
      if (term && term !== same && term !== duty) edges.push({ from: item.unit, to: term.unit, relation: "SANKCJONUJE", note: "kara za przekroczenie tego terminu (do potwierdzenia)" });
      if (same) edges.push({ from: item.unit, to: same.unit, relation: "SANKCJONUJE", note: `kara bez odesłania — ten sam przedmiot (${same.topics.filter((topic) => subject(topic) && item.topics.includes(topic)).join(", ")}), do potwierdzenia` });
      else if (duty) edges.push({ from: item.unit, to: duty.unit, relation: "SANKCJONUJE", note: "kara bez odesłania — najbliższy obowiązek strony, którą kara obciąża (do potwierdzenia)" });
      else if (!penalised.length || binds(before)) edges.push({ from: item.unit, to: before.unit, relation: "SANKCJONUJE", note: "kara bez odesłania — dotyczy punktu poprzedzającego (do potwierdzenia)" });
    }
    if (item.kinds.includes("ZRZECZENIE")) {
      const waiving = item.bound.filter((party) => party !== BOTH);
      // A waiver of all claims cancels every right of that party; a waiver of one thing ("wynagrodzenia
      // za pracę w godzinach nadliczbowych") only a point on that thing (test 2026-12-20).
      const general = /zrzeka\p{L}*\s+się\s+(?:wszelkich|wszystkich|jakichkolwiek|ogółu)\b/iu.test(item.text);
      const object = /zrzeka\p{L}*\s+się\s+([^.;]{3,120})/iu.exec(item.text)?.[1] ?? "";
      const GENERIC = /^(?:roszcze|wynagrodz|świadcz|prawa|wobec|pracodaw|pracowni|wynajmuj|najemc|zleceni|strony|umowy|tytułu)/iu;
      const keys = [...object.matchAll(/\p{L}{6,}/gu)].map((match) => stem(match[0])).filter((key) => !GENERIC.test(key));
      const concerns = (target: ContractNode) => general || keys.length === 0 || keys.some((key) => target.text.toLocaleLowerCase("pl").includes(key));
      for (const party of waiving) {
        for (const target of nodes) {
          if (target === item || !holds(target, party) || !concerns(target)) continue;
          edges.push({
            from: item.unit,
            to: target.unit,
            relation: "ZNOSI PRAWO",
            note: `${party} zrzeka się roszczeń, a ${target.unit} daje tej stronie ${target.kinds.includes("KARA") ? "roszczenie o karę" : "świadczenie"}: sprzeczność albo zrzeczenie nie obejmuje roszczeń z tego dokumentu`
          });
        }
      }
    }
  }
  // Two points that cannot both apply: two amounts of one subject, or one forbids what the other allows.
  for (let left = 0; left < nodes.length; left += 1) {
    for (let right = left + 1; right < nodes.length; right += 1) {
      const a = nodes[left]!;
      const b = nodes[right]!;
      if (a.kinds.includes("KARA") || b.kinds.includes("KARA")) continue;
      const money = (item: ContractNode) => item.topics.filter((topic) => AMOUNT_TOPICS.has(topic));
      const [moneyA, moneyB] = [money(a), money(b)];
      const [sumA, sumB] = [amounts(a.text), amounts(b.text)];
      if (moneyA.length === 1 && moneyB.length === 1 && moneyA[0] === moneyB[0] && sumA.length === 1 && sumB.length === 1 && sumA[0] !== sumB[0]) {
        const shown = (value: number) => `${value.toLocaleString("pl-PL")} zł`;
        edges.push({ from: a.unit, to: b.unit, relation: "SPRZECZNOŚĆ", note: `${moneyA[0]}: ${shown(sumA[0]!)} i ${shown(sumB[0]!)} — która kwota wiąże` });
        continue;
      }
      const shared = a.topics.filter((topic) => b.topics.includes(topic) && topic !== "termin" && topic !== "roszczenia" && topic !== "odpowiedzialność");
      if (!shared.length) continue;
      const forbids = (item: ContractNode) => FORBIDS.test(item.text);
      const allows = (item: ContractNode) => ALLOWS.test(item.text.replace(FORBIDS, " "));
      if ((forbids(a) && allows(b) && !forbids(b)) || (forbids(b) && allows(a) && !forbids(a))) {
        edges.push({ from: a.unit, to: b.unit, relation: "SPRZECZNOŚĆ", note: `${shared.join(", ")}: jeden punkt zakazuje, drugi pozwala — wyjątek czy sprzeczność` });
      }
    }
  }
  // Two sanctions on points of the same subject: which applies, cumulation, moderation.
  const sanctioned = new Map<string, string[]>();
  for (const edge of edges) if (edge.relation === "SANKCJONUJE") sanctioned.set(edge.from, [...(sanctioned.get(edge.from) ?? []), edge.to]);
  const subjects = (sanction: string) => new Set((sanctioned.get(sanction) ?? []).flatMap((unit) => byUnit.get(unit)?.topics ?? []).filter((topic) => topic !== "termin" && topic !== "odpowiedzialność" && topic !== "roszczenia"));
  const sanctions = [...sanctioned.keys()];
  for (let left = 0; left < sanctions.length; left += 1) {
    for (let right = left + 1; right < sanctions.length; right += 1) {
      const shared = [...subjects(sanctions[left]!)].filter((topic) => subjects(sanctions[right]!).has(topic));
      if (shared.length) edges.push({ from: sanctions[left]!, to: sanctions[right]!, relation: "PODWÓJNA SANKCJA", note: `ten sam przedmiot (${shared.join(", ")}): która kara, czy kumulacja, miarkowanie` });
    }
  }
  // An obligation of one party sanctioned, the same party's counterpart's obligations not.
  const sanctionedUnits = new Set([...sanctioned.values()].flat());
  for (const party of parties) {
    const own = nodes.filter((item) => item.kinds.includes("OBOWIĄZEK") && item.bound.includes(party));
    const unsanctioned = own.filter((item) => !sanctionedUnits.has(item.unit));
    const others = nodes.filter((item) => item.kinds.includes("OBOWIĄZEK") && !item.bound.includes(party) && !item.bound.includes(BOTH) && sanctionedUnits.has(item.unit));
    if (unsanctioned.length && others.length) {
      edges.push({ from: unsanctioned.map((item) => item.unit).join(", "), to: others.map((item) => item.unit).join(", "), relation: "ASYMETRIA", note: `obowiązki: ${party} bez sankcji, druga strona z karą` });
    }
  }
  return { parties, nodes, edges, kind: contractKind(text, parties), year: contractYear(text) };
}

/** The graph as the model reads it: nodes, edges and each party's balance. */
export function contractGraphPrompt(graph: ContractGraph): string {
  const cell = (value: string) => value.replace(/\|/gu, "/");
  const lines = [
    "# GRAF RELACJI POSTANOWIEŃ (aplikacja — szkielet z brzmienia dokumentu, do potwierdzenia)",
    `Strony: ${graph.parties.join(", ")}. Szkielet wyprowadzony mechanicznie ze słów dokumentu: każdą krawędź potwierdź albo skoryguj w sekcji „Relacje między postanowieniami” (CAL-GATE); relacje, których słowa nie zdradzają (uzupełnienie, wyjątek, warunek), dodaj sam.`,
    "",
    "| Pkt | Wiąże | Na rzecz | Rodzaj | Przedmiot |",
    "|---|---|---|---|---|",
    ...graph.nodes.map((item) => `| ${item.unit} | ${item.bound.join(", ") || "—"} | ${item.favour.join(", ") || "—"} | ${item.kinds.join(", ") || "—"} | ${cell(item.topics.join(", ") || "—")} |`),
    "",
    "| Od | Relacja | Do | Uwaga |",
    "|---|---|---|---|",
    ...graph.edges.map((edge) => `| ${edge.from} | ${edge.relation} | ${edge.to} | ${cell(edge.note) || "—"} |`)
  ];
  for (const party of graph.parties) {
    const binds = graph.nodes.filter((item) => item.bound.includes(party) || item.bound.includes(BOTH)).map((item) => item.unit);
    const gives = graph.nodes.filter((item) => item.favour.includes(party) || item.favour.includes(BOTH)).map((item) => item.unit);
    lines.push(`Bilans — ${party}: obowiązki ${binds.join(", ") || "brak"}; prawa i roszczenia ${gives.join(", ") || "brak"}.`);
  }
  const flags = contractFlags(graph, graph.kind);
  if (graph.kind) lines.push("", `Rodzaj i strony umowy (z brzmienia, do potwierdzenia): ${SUBJECT_LABELS[graph.kind.subject]}${graph.kind.dwelling ? " lokalu mieszkalnego" : ""}; ${CONTRACT_TYPE_LABELS[graph.kind.type]}; moduł skilla: ${SUBJECT_MODULES[graph.kind.subject]}. ${contractRegime(graph.kind)} Przepisy właściwe: ${subjectProvisions(graph.kind).map((item) => `art. ${item.article}${item.unit ? ` ${item.unit}` : ""} ${ACT_NAMES[item.act]}`).join(", ")}.`);
  if (flags.length) {
    lines.push("", "Oznaczenia z brzmienia (do potwierdzenia albo odrzucenia w ocenie klauzul):");
    for (const flag of flags) {
      const basis = flag.basis?.map((item) => `art. ${item.article}${item.unit ? ` ${item.unit}` : ""} ${ACT_NAMES[item.act]}`).join(", ");
      const level = FLAG_LEVEL_LABELS[flag.level];
      const check = flag.check ? `; porównaj z ${flag.check.amount === "MINIMUM_WAGE" ? "minimalnym wynagrodzeniem" : "minimalną stawką godzinową"} na ${flag.check.year ?? "rok zawarcia"} z rozporządzenia Rady Ministrów (read_core_law_article)` : "";
      lines.push(`- ${flag.unit}: ${level} — ${flag.reason}${flag.instead ? `; zamiast: ${flag.instead}` : ""}${basis ? ` (${basis}; brzmienie z read_core_law_article)` : ""}${check}`);
    }
  }
  // The statutory rules of this kind of agreement: each term is checked against them, also where the words gave no mark.
  const catalogue = graph.kind ? statutoryCatalogue(graph.kind) : [];
  if (catalogue.length) {
    lines.push("", "Przepisy bezwzględnie obowiązujące dla tego rodzaju umowy (postanowienie gorsze zastępuje ustawa — sprawdź każde, także bez oznaczenia):");
    for (const rule of catalogue) lines.push(`- ${rule.topic}: ${rule.rule} (${rule.basis.map((item) => `art. ${item.article}${item.unit ? ` ${item.unit}` : ""} ${ACT_NAMES[item.act]}`).join(", ")})`);
  }
  return lines.join("\n");
}

// The assessment marks of each point (user 2026-12-20: "wyraźnie powinny być oznaczone klauzule
// niedozwolone i ryzykowne"). Read from the words, not a legal finding: a possibly unfair term is one
// of the patterns analizator-umow-v1 checks against its abusive-clauses module, and only in an agreement
// with a consumer not agreed individually; a risky point is one in a conflict of the graph or with an
// open sanction. The provisions are named by the model from ELI, never here.
// What kind of agreement it is decides the provisions its marks point to (user 2026-12-20: "jeśli umowa
// o pracę to inne podstawy, tak samo b2b ... umowa musi być dopasowana do właściwego typu"): an employment
// contract the Labour Code, a consumer's agreement art. 385¹–385³ KC, one between businesses or between
// private persons the general limits of the Civil Code; a lease of a dwelling also the tenants' act.
export type ContractType = "PRACA" | "KONSUMENCKA" | "B2B" | "PRYWATNA";
// The kind of the agreement's subject (user 2026-12-20: "to samo umowa dzierżawy, umowa konsorcjum itd."):
// each has the provisions that define it and its own rules, checked in the local ELI copies 2026-12-20.
export type ContractSubject =
  | "PRACA" | "NAJEM" | "DZIERZAWA" | "ZLECENIE" | "USLUGI" | "DZIELO" | "SPRZEDAZ" | "POZYCZKA"
  | "AGENCYJNA" | "KOMIS" | "UBEZPIECZENIE" | "SPOLKA_CYWILNA" | "KONSORCJUM" | "DOSTAWA" | "LEASING" | "UZYCZENIE"
  | "PORECZENIE" | "DAROWIZNA" | "DOZYWOCIE" | "PRZEWOZ" | "PRZECHOWANIE" | "SKLAD" | "ROBOTY_BUDOWLANE" | "NIENAZWANA";
// companies: parties that are legal persons (a company, a foundation) — no minimum hourly rate for them (art. 1 pkt 1b u.m.w.).
export type ContractKind = { type: ContractType; subject: ContractSubject; dwelling: boolean; businesses: string[]; companies: string[] };
const COMPANY = /sp\.\s*z\s*o\.\s*o\.|spółk\p{L}*\s+(?:akcyjn|komandytow|z\s+ograniczon)\p{L}*|S\.\s?A\.|fundacj\p{L}*|stowarzyszeni\p{L}*|\[PII:(?:FIRM|ORG|ORGANIZATION|COMPANY):/iu;
const BUSINESS = /sp\.\s*z\s*o\.\s*o\.|spółk\p{L}*|S\.\s?A\.|\bNIP\b|\bKRS\b|\bREGON\b|działalnoś\p{L}*\s+gospodarcz\p{L}*|przedsiębior\p{L}*|\bfirm\p{L}*/iu;

export function contractKind(text: string, parties: readonly string[]): ContractKind {
  // Each party's own definition: the words before its "zwaną dalej „X”", back to the previous party.
  const definitions = partyDefinitions(text);
  const businesses: string[] = [];
  const companies: string[] = [];
  let from = 0;
  for (const match of definitions) {
    const segment = text.slice(from, match.index);
    const name = parties.find((party) => party === match.name);
    if (name && BUSINESS.test(segment) && !businesses.includes(name)) businesses.push(name);
    if (name && COMPANY.test(segment) && !companies.includes(name)) companies.push(name);
    from = match.end;
  }
  const subject = contractSubject(text);
  const dwelling = /najm\p{L}*|najem|najemc\p{L}*/iu.test(text) && /lokal\p{L}*\s+mieszkaln\p{L}*|mieszkani\p{L}*|lokator\p{L}*/iu.test(text);
  const work = subject === "PRACA" || (parties.some((party) => /^Pracodawc/u.test(party)) && parties.some((party) => /^Pracownik/u.test(party)));
  const type: ContractType = work ? "PRACA" : businesses.length >= 2 ? "B2B" : businesses.length === 1 || /konsument\p{L}*/iu.test(text) ? "KONSUMENCKA" : "PRYWATNA";
  return { type, subject: work ? "PRACA" : subject, dwelling: dwelling && (subject === "NAJEM" || subject === "NIENAZWANA"), businesses, companies };
}

// The heading names the kind ("UMOWA DZIERŻAWY", "Umowa konsorcjum"); the first match in this order wins.
const SUBJECTS: Array<[ContractSubject, RegExp]> = [
  ["ROBOTY_BUDOWLANE", /umow\p{L}*\s+(?:podwykonawcz\p{L}*\s+)?o\s+(?:wykonanie\s+)?rob[oó]t\p{L}*\s+(?:budowlan|remontow|wykończeniow)\p{L}*|\bgeneraln\p{L}*\s+wykonawc\p{L}*/iu],
  ["PRACA", /umow\p{L}*\s+o\s+pracę/iu],
  ["LEASING", /umow\p{L}*\s+leasing\p{L}*|finansując\p{L}*[^.]{0,80}korzystając\p{L}*/iu],
  ["DOZYWOCIE", /umow\p{L}*\s+o\s+dożywoci\p{L}*|dożywotni\p{L}*\s+utrzymani\p{L}*/iu],
  ["DAROWIZNA", /umow\p{L}*\s+darowizny|darczyńc\p{L}*|obdarowan\p{L}*/iu],
  ["PORECZENIE", /umow\p{L}*\s+poręczeni\p{L}*|poręczyciel\p{L}*/iu],
  ["UZYCZENIE", /umow\p{L}*\s+użyczeni\p{L}*|użyczając\p{L}*|biorąc\p{L}*\s+do\s+używania/iu],
  ["DZIERZAWA", /umow\p{L}*\s+dzierżaw\p{L}*|wydzierżawiając\p{L}*|dzierżawc\p{L}*/iu],
  ["NAJEM", /umow\p{L}*\s+najmu|wynajmując\p{L}*|najemc\p{L}*/iu],
  ["KONSORCJUM", /konsorcj\p{L}*|lider\p{L}*\s+konsorcj\p{L}*/iu],
  ["SPOLKA_CYWILNA", /umow\p{L}*\s+spółki\s+cywilnej|wspólnicy\s+(?:zobowiązują|postanawiają)/iu],
  ["AGENCYJNA", /umow\p{L}*\s+agencyjn\p{L}*|\bagent\p{L}*/iu],
  ["KOMIS", /umow\p{L}*\s+komisu|komisant\p{L}*|komitent\p{L}*/iu],
  ["UBEZPIECZENIE", /umow\p{L}*\s+ubezpieczeni\p{L}*|ubezpieczyciel\p{L}*/iu],
  ["POZYCZKA", /umow\p{L}*\s+pożyczki|pożyczkodawc\p{L}*|pożyczkobiorc\p{L}*/iu],
  ["DOSTAWA", /umow\p{L}*\s+dostawy|\bdostawc\p{L}*[^.]{0,80}odbiorc\p{L}*/iu],
  ["PRZEWOZ", /umow\p{L}*\s+przewozu|przewoźnik\p{L}*/iu],
  ["SKLAD", /umow\p{L}*\s+składu|przedsiębiorc\p{L}*\s+składow\p{L}*/iu],
  ["PRZECHOWANIE", /umow\p{L}*\s+przechowania|przechowawc\p{L}*/iu],
  ["SPRZEDAZ", /umow\p{L}*\s+sprzedaży|sprzedając\p{L}*|kupując\p{L}*/iu],
  ["DZIELO", /umow\p{L}*\s+o\s+dzieło|przyjmując\p{L}*\s+zamówienie/iu],
  ["ZLECENIE", /umow\p{L}*\s+zleceni\p{L}*|zleceniobiorc\p{L}*|zleceniodawc\p{L}*/iu],
  ["USLUGI", /umow\p{L}*\s+o\s+świadczenie\s+usług|usługodawc\p{L}*|usługobiorc\p{L}*|umow\p{L}*\s+o\s+współpracy/iu]
];

export function contractSubject(text: string): ContractSubject {
  const head = text.slice(0, 600);
  for (const [subject, pattern] of SUBJECTS) if (pattern.test(head)) return subject;
  for (const [subject, pattern] of SUBJECTS) if (pattern.test(text)) return subject;
  return "NIENAZWANA";
}

export const SUBJECT_LABELS: Record<ContractSubject, string> = {
  PRACA: "umowa o pracę",
  NAJEM: "umowa najmu",
  DZIERZAWA: "umowa dzierżawy",
  ZLECENIE: "umowa zlecenia",
  USLUGI: "umowa o świadczenie usług",
  DZIELO: "umowa o dzieło",
  SPRZEDAZ: "umowa sprzedaży",
  POZYCZKA: "umowa pożyczki",
  AGENCYJNA: "umowa agencyjna",
  KOMIS: "umowa komisu",
  UBEZPIECZENIE: "umowa ubezpieczenia",
  SPOLKA_CYWILNA: "umowa spółki cywilnej",
  KONSORCJUM: "umowa konsorcjum",
  DOSTAWA: "umowa dostawy",
  LEASING: "umowa leasingu",
  UZYCZENIE: "umowa użyczenia",
  PORECZENIE: "umowa poręczenia",
  DAROWIZNA: "umowa darowizny",
  DOZYWOCIE: "umowa o dożywocie",
  PRZEWOZ: "umowa przewozu",
  PRZECHOWANIE: "umowa przechowania",
  SKLAD: "umowa składu",
  ROBOTY_BUDOWLANE: "umowa o roboty budowlane",
  NIENAZWANA: "umowa nienazwana"
};

// The module of analizator-umow-v1 for the kind (its SKILL.md routing table, 2026-12-20).
export const SUBJECT_MODULES: Record<ContractSubject, string> = {
  PRACA: "umowy o pracę (JUR:umowy-o-prace)",
  NAJEM: "J1 — najem",
  DZIERZAWA: "J22 — umowy nazwane KC",
  ZLECENIE: "J5 — umowy wykonawcze",
  USLUGI: "J5 — umowy wykonawcze",
  DZIELO: "J5 — umowy wykonawcze",
  SPRZEDAZ: "J22 — umowy nazwane KC (B2C: J8)",
  POZYCZKA: "J4 — finansowanie",
  AGENCYJNA: "J3 — dystrybucja",
  KOMIS: "J22 — umowy nazwane KC",
  UBEZPIECZENIE: "J10 — ubezpieczenia (B2C: J8)",
  SPOLKA_CYWILNA: "FA — dokumenty założycielskie",
  KONSORCJUM: "J6 — IT i konsorcjum (zamówienia publiczne: J7)",
  DOSTAWA: "J22 — umowy nazwane KC",
  LEASING: "J4 — finansowanie",
  UZYCZENIE: "J22 — umowy nazwane KC",
  PORECZENIE: "J22 — umowy nazwane KC",
  DAROWIZNA: "J22 — umowy nazwane KC",
  DOZYWOCIE: "J22 — umowy nazwane KC",
  PRZEWOZ: "J22 — umowy nazwane KC",
  PRZECHOWANIE: "J22 — umowy nazwane KC",
  SKLAD: "J22 — umowy nazwane KC",
  ROBOTY_BUDOWLANE: "G + G.3 — umowy B2B i podwykonawstwo budowlane",
  NIENAZWANA: "J0 — routing wielotypowy"
};

/** The provisions that define the kind: their wording goes with the agreement's marks. */
export function subjectProvisions(kind: ContractKind): FlagBasis[] {
  const byKind: Record<ContractSubject, FlagBasis[]> = {
    PRACA: [KP("22", "§ 1"), KP("22", "§ 1¹"), KP("18", "§ 2")],
    NAJEM: [KC("659", "§ 1"), KC("673", "§ 1"), KC("673", "§ 3")],
    DZIERZAWA: [KC("693", "§ 1"), KC("694"), KC("704")],
    ZLECENIE: [KC("734", "§ 1"), KC("746", "§ 1"), KC("746", "§ 3")],
    USLUGI: [KC("750"), KC("746", "§ 1"), KC("746", "§ 3")],
    DZIELO: [KC("627")],
    SPRZEDAZ: [KC("535")],
    POZYCZKA: [KC("720", "§ 1"), KC("720", "§ 2")],
    AGENCYJNA: [KC("758", "§ 1")],
    KOMIS: [KC("765")],
    UBEZPIECZENIE: [KC("805", "§ 1")],
    SPOLKA_CYWILNA: [KC("860", "§ 1"), KC("869", "§ 2")],
    KONSORCJUM: [KC("353¹"), KC("860", "§ 1")],
    DOSTAWA: [KC("605")],
    LEASING: [KC("709¹")],
    UZYCZENIE: [KC("710")],
    PORECZENIE: [KC("876", "§ 1"), KC("876", "§ 2")],
    DAROWIZNA: [KC("888", "§ 1")],
    DOZYWOCIE: [KC("908", "§ 1")],
    PRZEWOZ: [KC("774")],
    PRZECHOWANIE: [KC("835")],
    SKLAD: [KC("853", "§ 1")],
    ROBOTY_BUDOWLANE: [KC("647"), KC("647¹", "§ 1"), KC("658")],
    NIENAZWANA: [KC("353¹")]
  };
  return [...byKind[kind.subject], ...(kind.dwelling ? [{ act: "UOPL" as const, article: "6", unit: "ust. 4" }, { act: "UOPL" as const, article: "11", unit: "ust. 1" }] : [])];
}

const SUBJECT_NOTES: Partial<Record<ContractSubject, string>> = {
  DZIERZAWA: "Do dzierżawy stosuje się odpowiednio przepisy o najmie (art. 694 KC).",
  USLUGI: "Do usług nieuregulowanych innymi przepisami stosuje się odpowiednio przepisy o zleceniu (art. 750 KC).",
  KONSORCJUM: "Konsorcjum to umowa nienazwana (art. 353¹ KC); przy wspólnym celu gospodarczym i wkładach — do oceny jako spółka cywilna (art. 860 § 1 KC).",
  NIENAZWANA: "Rodzaju umowy nie rozpoznano z nagłówka: granice swobody umów (art. 353¹ KC).",
  PRACA: "Zatrudnienie w warunkach z art. 22 § 1 KP jest stosunkiem pracy bez względu na nazwę umowy (art. 22 § 1¹ KP)."
};

export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  PRACA: "umowa o pracę",
  KONSUMENCKA: "umowa z konsumentem (B2C)",
  B2B: "umowa między przedsiębiorcami (B2B)",
  PRYWATNA: "umowa między osobami prywatnymi"
};

// A provision a mark points to; its wording is read from the local ELI copy by the caller.
export type FlagAct = "KC" | "KP" | "UOPL" | "UMW" | "UPK";
export type FlagBasis = { act: FlagAct; article: string; unit?: string };
// ZASTAPIONE: the statute puts its own rule in place of the term (art. 18 § 2 KP, art. 7 u.p.k., art. 359 § 2² KC …).
export type FlagLevel = "ZASTAPIONE" | "MOZLIWA_NIEDOZWOLONA" | "MOZLIWA_NIEWAZNA" | "RYZYKOWNA";
export type ContractFlag = {
  unit: string;
  level: FlagLevel;
  reason: string;
  // The words of the point the mark was read from: the phrase searched in the UOKiK register.
  phrase?: string;
  basis?: FlagBasis[];
  // What applies in place of the term (a statutory rule).
  instead?: string;
  // An amount compared with the year's regulation by the caller (contract-statutory.ts).
  check?: StatutoryCheck;
};
export const FLAG_LEVEL_LABELS: Record<FlagLevel, string> = {
  ZASTAPIONE: "zastąpione przez ustawę",
  MOZLIWA_NIEDOZWOLONA: "możliwa klauzula niedozwolona",
  MOZLIWA_NIEWAZNA: "możliwie nieważne",
  RYZYKOWNA: "ryzykowna"
};
export const ACT_NAMES: Record<FlagAct, string> = { KC: "KC", KP: "KP", UOPL: "u.o.p.l.", UMW: "u.m.w.", UPK: "u.p.k." };

/** The rule of the agreement's type, shown with its marks. */
export function contractRegime(kind: ContractKind): string {
  const base: Record<ContractType, string> = {
    PRACA: "Umowa o pracę: postanowienia mniej korzystne dla pracownika niż przepisy prawa pracy są nieważne (art. 18 § 1–2 KP); art. 385¹–385³ KC nie mają zastosowania.",
    KONSUMENCKA:
      "Umowa z konsumentem: postanowienie nieuzgodnione indywidualnie, sprzeczne z dobrymi obyczajami i rażąco naruszające interesy konsumenta, nie wiąże go (art. 385¹ § 1 KC); katalog w art. 385³ KC działa „w razie wątpliwości”. Ocena z brzmienia, do potwierdzenia, czy postanowienie uzgodniono indywidualnie (art. 385¹ § 3–4 KC).",
    B2B: "Umowa między przedsiębiorcami: art. 385¹–385³ KC nie mają zastosowania, chyba że stroną jest osoba fizyczna, dla której umowa nie ma charakteru zawodowego (art. 385⁵ § 1 KC); granice: art. 353¹ i 58 KC, art. 473 § 2 KC, miarkowanie kary (art. 484 § 2 KC).",
    PRYWATNA: "Umowa między osobami prywatnymi: art. 385¹–385³ KC nie mają zastosowania (żadna strona nie jest przedsiębiorcą); granice: art. 353¹ i 58 KC, art. 473 § 2 KC, miarkowanie kary (art. 484 § 2 KC)."
  };
  const note = SUBJECT_NOTES[kind.subject];
  return [base[kind.type], note, kind.dwelling ? "Najem lokalu mieszkalnego: także ustawa o ochronie praw lokatorów (u.o.p.l.)." : ""].filter(Boolean).join(" ");
}

type Rule = { pattern: RegExp; reason: string; by: Partial<Record<ContractType, { level: FlagLevel; basis: FlagBasis[] }>> };
const KC = (article: string, unit?: string): FlagBasis => ({ act: "KC", article, ...(unit ? { unit } : {}) });
const KP = (article: string, unit?: string): FlagBasis => ({ act: "KP", article, ...(unit ? { unit } : {}) });
const CIVIL_LIMITS = (basis: FlagBasis[]) => ({ B2B: { level: "RYZYKOWNA" as const, basis }, PRYWATNA: { level: "RYZYKOWNA" as const, basis } });
// Units checked in the local ELI copies 2026-12-20: KC Dz.U. 2026 poz. 795, KP Dz.U. 2026 poz. 1245, u.o.p.l. Dz.U. 2023 poz. 725.
const RULES: Rule[] = [
  {
    pattern: /zrzeka\p{L}*\s+się\s+(?:wszelkich|wszystkich|jakichkolwiek)\s+(?:roszcze|zarzut)\p{L}*|zrzeka\p{L}*\s+się\s+(?:prawa\s+do\s+)?wynagrodzeni\p{L}*/iu,
    reason: "zrzeczenie się roszczeń albo zarzutów wobec drugiej strony",
    by: {
      PRACA: { level: "MOZLIWA_NIEWAZNA", basis: [KP("84"), KP("18", "§ 2")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385¹", "§ 1")] },
      ...CIVIL_LIMITS([KC("353¹"), KC("58", "§ 2")])
    }
  },
  {
    pattern: /(?:może|mogą|ma\s+prawo|uprawnion\p{L}*)[^.;]{0,60}(?:zmieni\p{L}*|zmian\p{L}*|podwyższ\p{L}*|podnie\p{L}*|określ\p{L}*)[^.;]{0,50}(?:czynsz\p{L}*|cen\p{L}*|wynagrodzeni\p{L}*|opłat\p{L}*)/iu,
    reason: "jednostronne określenie albo zmiana ceny po zawarciu umowy",
    by: {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 1")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 20")] },
      ...CIVIL_LIMITS([KC("353¹")])
    }
  },
  {
    // One party alone ends the contract when it wants (contract test 2026-12-21: a lender's "w każdym czasie bez
    // podania przyczyny"); a right of both parties is no such term.
    pattern: /^(?![^.;]*(?:każda\s+ze\s+stron|strony\s+mogą|obie\s+strony))[^.;]*(?:może|ma\s+prawo|uprawnion\p{L}*)[^.;]{0,40}wypowiedz?\p{L}*[^.;]{0,40}(?:w\s+każdym\s+czasie|bez\s+(?:podania\s+)?(?:przyczyn|ważn\p{L}*\s+przyczyn|zachowania\s+(?:okresu|terminu)))/iu,
    reason: "wypowiedzenie umowy przez jedną stronę w każdym czasie albo bez przyczyny",
    by: {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 1")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385¹", "§ 1"), KC("385³", "pkt 15")] },
      ...CIVIL_LIMITS([KC("353¹")])
    }
  },
  {
    pattern: /(?:może|mogą|ma\s+prawo|uprawnion\p{L}*)[^.;]{0,60}(?:zmieni\p{L}*|zmian\p{L}*)[^.;]{0,50}(?:umow\p{L}*|regulamin\p{L}*|warunk\p{L}*)/iu,
    reason: "jednostronna zmiana umowy",
    by: {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 1")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 10")] },
      ...CIVIL_LIMITS([KC("353¹")])
    }
  },
  {
    pattern: /nie\s+ponosi\s+(?:żadnej\s+)?odpowiedzialności|wyłącza\p{L}*\s+(?:się\s+)?(?:wszelką\s+)?odpowiedzialnoś\p{L}*|zwolnion\p{L}*\s+z\s+(?:wszelkiej\s+)?odpowiedzialności/iu,
    reason: "wyłączenie odpowiedzialności strony",
    by: {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 2")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 2"), KC("473", "§ 2")] },
      ...CIVIL_LIMITS([KC("473", "§ 2")])
    }
  },
  {
    pattern: /przepad\p{L}*|nie\s+podlega\s+zwrotowi|zatrzym\p{L}*\s+(?:całą\s+|całość\s+)?(?:kaucj|zadat|zaliczk)\p{L}*/iu,
    reason: "przepadek albo zatrzymanie świadczenia drugiej strony",
    by: {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 2")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 12"), KC("385³", "pkt 13")] },
      ...CIVIL_LIMITS([KC("353¹")])
    }
  },
  {
    pattern: /sąd\p{L}*\s+właściw\p{L}*[^.;]{0,60}siedzib\p{L}*/iu,
    reason: "sąd właściwy według siedziby jednej strony",
    by: { KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 23")] } }
  }
];
const CAP = /nie\s+więcej\s+niż|maksymaln\p{L}*|łącznie\s+nie\s+(?:może|przekroczy)|górn\p{L}*\s+(?:granic|limit)|do\s+wysokości/iu;
const TERMINATES = /(?<![\p{L}])(?<!nie\s)(?:może|mogą|ma\s+prawo|mają\s+prawo|uprawnion\p{L}*)[^.;]{0,40}wypowied\p{L}*/iu;

export function contractFlags(graph: Pick<ContractGraph, "nodes" | "edges"> & { year?: number | null }, kind: ContractKind = { type: "PRYWATNA", subject: "NIENAZWANA", dwelling: false, businesses: [], companies: [] }): ContractFlag[] {
  const flags: ContractFlag[] = [];
  const add = (flag: ContractFlag) => {
    if (!flags.some((item) => item.unit === flag.unit && item.level === flag.level && item.reason === flag.reason)) flags.push(flag);
  };
  const employee = (party: string) => /^Pracownik/u.test(party);
  for (const item of graph.nodes) {
    for (const rule of RULES) {
      const match = rule.pattern.exec(item.text);
      const applies = rule.by[kind.type];
      if (match && applies) add({ unit: item.unit, level: applies.level, reason: rule.reason, phrase: match[0], basis: applies.basis });
    }
    if (item.kinds.includes("KARA")) {
      if (kind.type === "PRACA" && item.bound.some(employee)) {
        add({ unit: item.unit, level: "RYZYKOWNA", reason: "kara pieniężna obciążająca pracownika poza karami porządkowymi", basis: [KP("108"), KP("18", "§ 2")] });
      } else if (/za\s+każd\p{L}*\s+(?:dzień|tydzień|miesiąc|naruszeni\p{L}*|przypad\p{L}*)/iu.test(item.text) && !CAP.test(item.text)) {
        add({
          unit: item.unit,
          level: "RYZYKOWNA",
          reason: "kara naliczana bez górnego limitu",
          basis: kind.type === "KONSUMENCKA" ? [KC("385³", "pkt 17"), KC("484", "§ 2")] : [KC("484", "§ 2")]
        });
      }
    }
    // A lease of a dwelling: the deposit is returned within a month of vacating the dwelling (art. 6 ust. 4 u.o.p.l.).
    if (kind.dwelling && /kaucj\p{L}*/iu.test(item.text) && (item.kinds.includes("ZRZECZENIE") || /(?:nie\s+podlega\s+zwrotowi|przepad|zatrzym)/iu.test(item.text) || /zwr[óo]c\p{L}*[^.;]{0,60}w\s+terminie\s+(?:[2-9]|\d{2,})\s+miesi/iu.test(item.text))) {
      const reason = item.kinds.includes("ZRZECZENIE")
        ? "zrzeczenie się zwrotu kaucji przez najemcę lokalu mieszkalnego"
        : /(?:nie\s+podlega\s+zwrotowi|przepad|zatrzym)/iu.test(item.text)
          ? "przepadek albo zatrzymanie kaucji najemcy lokalu mieszkalnego"
          : "termin zwrotu kaucji dłuższy niż miesiąc od opróżnienia lokalu";
      add({ unit: item.unit, level: "RYZYKOWNA", reason, basis: [{ act: "UOPL", article: "6", unit: "ust. 4" }] });
    }
  }
  for (const item of graph.nodes) {
    // A mandate or services: the right to terminate for important reasons cannot be waived in advance (art. 746 § 3 KC).
    if ((kind.subject === "ZLECENIE" || kind.subject === "USLUGI") && /(?<![\p{L}])nie\s+(?:może|mogą|ma\s+prawa)[^.;]{0,40}wypowied\p{L}*|zrzeka\p{L}*\s+się[^.;]{0,40}wypowiedz\p{L}*/iu.test(item.text)) {
      add({ unit: item.unit, level: "MOZLIWA_NIEWAZNA", reason: "wyłączenie wypowiedzenia zlecenia także z ważnych powodów", basis: [KC("746", "§ 3")] });
    }
    // A partnership: a partner may withdraw for important reasons, a contrary term is void (art. 869 § 2 KC).
    if (kind.subject === "SPOLKA_CYWILNA" && /(?<![\p{L}])nie\s+(?:może|mogą|ma\s+prawa)[^.;]{0,40}(?:wypowied\p{L}*|wystąpi\p{L}*)/iu.test(item.text)) {
      add({ unit: item.unit, level: "MOZLIWA_NIEWAZNA", reason: "wyłączenie wystąpienia wspólnika z ważnych powodów", basis: [KC("869", "§ 2")] });
    }
    // A civil contract on the terms of employment: under direction, in a place and time set by the other side.
    if (kind.subject !== "PRACA" && /pod\s+(?:jego\s+|bezpośrednim\s+)?kierownictw\p{L}*/iu.test(item.text) && /w\s+miejscu\s+i\s+(?:w\s+)?czasie|godzin\p{L}*\s+pracy/iu.test(item.text)) {
      add({ unit: item.unit, level: "RYZYKOWNA", reason: "cechy stosunku pracy w umowie cywilnoprawnej", basis: [KP("22", "§ 1¹"), KP("22", "§ 1²")] });
    }
  }
  // Termination: only one party may terminate; in a lease of a dwelling the owner only for statutory causes.
  const terminating = graph.nodes.filter((item) => TERMINATES.test(item.text));
  const holders = new Set(terminating.flatMap((item) => item.bound));
  if (terminating.length && !holders.has(BOTH) && holders.size === 1) {
    const [holder] = [...holders];
    const by: Partial<Record<ContractType, { level: FlagLevel; basis: FlagBasis[] }>> = {
      PRACA: { level: "RYZYKOWNA", basis: [KP("18", "§ 1")] },
      KONSUMENCKA: { level: "MOZLIWA_NIEDOZWOLONA", basis: [KC("385³", "pkt 14")] }
    };
    const applies = by[kind.type];
    if (applies) for (const item of terminating) add({ unit: item.unit, level: applies.level, reason: `prawo wypowiedzenia tylko dla jednej strony (${holder})`, basis: applies.basis });
  }
  if (kind.dwelling) {
    for (const item of terminating) {
      if (item.bound.includes(BOTH) || item.bound.some((party) => /^Wynajmując/u.test(party))) {
        add({ unit: item.unit, level: "RYZYKOWNA", reason: "wypowiedzenie przez wynajmującego lokalu mieszkalnego poza przyczynami ustawowymi", basis: [{ act: "UOPL", article: "11", unit: "ust. 1" }] });
      }
    }
  }
  for (const flag of statutoryFlags(graph.nodes, kind, graph.year ?? null)) add(flag);
  const units = (value: string) => value.split(/\s*,\s*/u).filter(Boolean);
  for (const edge of graph.edges) {
    if (edge.relation === "SPRZECZNOŚĆ") {
      for (const unit of [...units(edge.from), ...units(edge.to)]) add({ unit, level: "RYZYKOWNA", reason: `sprzeczność: ${edge.from} i ${edge.to}` });
    } else if (edge.relation === "ZNOSI PRAWO") {
      for (const unit of units(edge.from)) add({ unit, level: "RYZYKOWNA", reason: `znosi prawo z ${edge.to}` });
      for (const unit of units(edge.to)) add({ unit, level: "RYZYKOWNA", reason: `prawo znoszone przez ${edge.from}` });
    } else if (edge.relation === "PODWÓJNA SANKCJA") {
      for (const unit of [...units(edge.from), ...units(edge.to)]) add({ unit, level: "RYZYKOWNA", reason: `podwójna sankcja: ${edge.from} i ${edge.to}` });
    } else if (edge.relation === "ASYMETRIA") {
      for (const unit of units(edge.to)) add({ unit, level: "RYZYKOWNA", reason: `kara tylko po jednej stronie (bez sankcji: ${edge.from})` });
    }
  }
  return flags;
}

/** The wording of "§ 1" or "pkt 20" of an article's text (as the ELI copy holds it), null when absent. */
export function articleUnit(body: string, unit?: string): string | null {
  if (!unit) {
    const whole = body.replace(/\s+/gu, " ").replace(/^Art\.\s*[\d\s\[\]¹²³⁴⁵⁶⁷⁸⁹⁰a-z]*\.\s*/u, "").trim();
    return whole ? (whole.length > 700 ? `${whole.slice(0, 700)}…` : whole) : null;
  }
  const clause = /^ust\.\s*(\d+)$/u.exec(unit);
  if (clause) {
    const n = Number(clause[1]);
    // "w ust. 3." ending a paragraph is a reference, not the start of ust. 3 (legal-cite-pl #14).
    const free = "(?<!(?:^|[^\\p{L}])(?:[Aa]rt|[Uu]st|poz|[Pp]ar|pkt|lit)\\.)";
    const match = new RegExp(`(?:^|${free}\\s)${n}\\.\\s(.*?)(?=${free}\\s${n + 1}\\.\\s|$)`, "u").exec(body.replace(/\s+/gu, " "));
    return match ? `${n}. ${match[1]!.trim()}` : null;
  }
  const point = /^pkt\s+(\d+)$/u.exec(unit);
  const paragraph = /^§\s*(\d+)(?:\s*\[(\d+)\]|([¹²³⁴⁵⁶⁷⁸⁹⁰]+))?$/u.exec(unit);
  const flat = body.replace(/\s+/gu, " ");
  if (point) {
    const n = Number(point[1]);
    const match = new RegExp(`(?:^|[:;.]\\s)${n}\\)\\s(.*?)(?=[;.]\\s${n + 1}\\)\\s|$)`, "u").exec(flat);
    return match ? `${n}) ${match[1]!.trim().replace(/[;.]$/u, "")}` : null;
  }
  if (paragraph) {
    // The ELI copy writes "§ 1¹" as "§ 1 [1]"; the next paragraph mark ends the unit, "§ 2 [1] ." included
    // (art. 25 § 2 KP ran into § 2¹–§ 2³, art. 22 § 1¹ was not found, test 2026-12-20).
    const n = Number(paragraph[1]);
    const sup = paragraph[2] ?? (paragraph[3] ? [...paragraph[3]].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c)).join("") : "");
    const mark = sup ? `${n}(?:\\s*\\[${sup}\\]|${[...sup].map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]).join("")})` : `${n}`;
    const next = "\\s§\\s*\\d+(?:\\s*\\[\\d+\\]|[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?\\s?\\.\\s(?=\\p{Lu}|\\d+\\))";
    const match = new RegExp(`(?:^|\\s)§\\s*${mark}\\s?\\.\\s(.*?)(?=${next}|$)`, "u").exec(flat);
    return match ? `§ ${n}${sup ? [...sup].map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]).join("") : ""}. ${match[1]!.trim()}` : null;
  }
  return null;
}

/** For each point: the points it depends on (relations pointing to it) and those it affects. */
export function contractDependencies(graph: Pick<ContractGraph, "nodes" | "edges">): Map<string, { dependsOn: string[]; affects: string[] }> {
  const result = new Map(graph.nodes.map((item) => [item.unit, { dependsOn: [] as string[], affects: [] as string[] }]));
  const units = (value: string) => value.split(/\s*,\s*/u).filter(Boolean);
  for (const edge of graph.edges) {
    for (const from of units(edge.from)) {
      for (const to of units(edge.to)) {
        if (from === to) continue;
        const note = (other: string) => `${other} (${edge.relation.toLocaleLowerCase("pl")})`;
        const left = result.get(from);
        const right = result.get(to);
        if (left && !left.affects.includes(note(to))) left.affects.push(note(to));
        if (right && !right.dependsOn.includes(note(from))) right.dependsOn.push(note(from));
        // A contradiction binds both ways: each depends on how the other is read.
        if (edge.relation === "SPRZECZNOŚĆ") {
          if (left && !left.dependsOn.includes(note(to))) left.dependsOn.push(note(to));
          if (right && !right.affects.includes(note(from))) right.affects.push(note(from));
        }
      }
    }
  }
  return result;
}
