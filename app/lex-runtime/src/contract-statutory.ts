import type { ContractFlag, ContractKind, ContractNode, FlagBasis } from "./contract-graph.js";

// User 2026-12-20: "umowa jest zmieniana przez ustawę, np. wynagrodzenie, umowa o pracę … dla
// poszczególnych typów umów musisz zbudować taką bazę informacji". A term below a statutory minimum
// (or past a statutory maximum) does not bind as written: the statute applies in its place.
// Every unit below was read in the local ELI copies on 2026-12-20: KP Dz.U. 2026 poz. 1245, KC Dz.U. 2026
// poz. 795, u.m.w. Dz.U. 2024 poz. 1773, u.o.p.l. Dz.U. 2023 poz. 725, u.p.k. Dz.U. 2026 poz. 1244.
// Amounts that change each year (the minimum wage, the minimum hourly rate) are never written here:
// they are read from the Council of Ministers' regulation for the year in the local ELI copy.

/** An amount the caller compares with the regulation for the agreement's year. */
export type StatutoryCheck = { amount: "MINIMUM_WAGE" | "MINIMUM_HOURLY"; value: number; year: number | null };

type Detected = { reason: string; phrase: string; check?: Omit<StatutoryCheck, "year"> };
export type StatutoryRule = {
  id: string;
  /** The subject of the term ("wynagrodzenie", "urlop"). */
  topic: string;
  /** What the statute requires, in a line of the catalogue. */
  rule: string;
  basis: FlagBasis[];
  /** What applies in place of a term that falls short of the rule. */
  instead: string;
  /** ZASTAPIONE: the statute itself puts its rule in place of the term; RYZYKOWNA: it may, depending on facts. */
  level: "ZASTAPIONE" | "MOZLIWA_NIEWAZNA" | "RYZYKOWNA";
  applies: (kind: ContractKind) => boolean;
  detect?: (node: ContractNode, kind: ContractKind) => Detected | null;
};

const KC = (article: string, unit?: string): FlagBasis => ({ act: "KC", article, ...(unit ? { unit } : {}) });
const KP = (article: string, unit?: string): FlagBasis => ({ act: "KP", article, ...(unit ? { unit } : {}) });
const UMW = (article: string, unit?: string): FlagBasis => ({ act: "UMW", article, ...(unit ? { unit } : {}) });
const UPK = (article: string, unit?: string): FlagBasis => ({ act: "UPK", article, ...(unit ? { unit } : {}) });
const UOPL = (article: string, unit?: string): FlagBasis => ({ act: "UOPL", article, ...(unit ? { unit } : {}) });

/** "4 300 zł", "4.300,00 zł", "31,50 zł" → a number. */
export function amountOf(text: string): number | null {
  const cleaned = text.replace(/[\s\u00a0]/gu, "");
  const value = /,\d{1,2}$/u.test(cleaned) ? cleaned.replace(/\./gu, "").replace(",", ".") : cleaned.replace(/[.,](?=\d{3}(?:\D|$))/gu, "");
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
const AMOUNT = String.raw`(\d{1,3}(?:[\s\u00a0.]\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*(?:zł|PLN)`;
const civil = (kind: ContractKind) => kind.type !== "PRACA";
const DAYS = (count: number, unit: string) => (/^tydz|^tyg/iu.test(unit) ? count * 7 : /^mies/iu.test(unit) ? count * 30 : count);
const contractor = (kind: ContractKind) => kind.companies.some((party) => /^(?:Zleceniobiorc|Przyjmując|Usługodawc|Wykonawc)/u.test(party));

export const STATUTORY_RULES: StatutoryRule[] = [
  // ---- umowa o pracę: postanowienia mniej korzystne niż prawo pracy zastępuje przepis (art. 18 § 2 KP)
  {
    id: "praca-minimalne-wynagrodzenie",
    topic: "wynagrodzenie",
    rule: "wynagrodzenie przy pełnym wymiarze czasu pracy nie niższe niż minimalne wynagrodzenie na dany rok",
    basis: [UMW("6", "ust. 1"), KP("18", "§ 2")],
    instead: "minimalne wynagrodzenie za pracę na rok umowy (art. 6 ust. 1 u.m.w.); niższe postanowienie zastępuje przepis (art. 18 § 2 KP)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      if (/niepełn\p{L}*\s+wymiar|\d\s*\/\s*\d\s+etatu|pół\s+etatu|godzinow\p{L}*/iu.test(node.text)) return null;
      const match = new RegExp(String.raw`wynagrodzeni\p{L}*[^.;]{0,80}?${AMOUNT}`, "iu").exec(node.text);
      const value = match ? amountOf(match[1]!) : null;
      return value ? { reason: `wynagrodzenie ${match![1]} zł przy pełnym etacie`, phrase: match![0], check: { amount: "MINIMUM_WAGE", value } } : null;
    }
  },
  {
    id: "praca-urlop",
    topic: "urlop wypoczynkowy",
    rule: "urlop wypoczynkowy 20 dni, a po 10 latach zatrudnienia 26 dni",
    basis: [KP("154", "§ 1"), KP("18", "§ 2")],
    instead: "20 dni urlopu, a przy zatrudnieniu co najmniej 10 lat 26 dni (art. 154 § 1 KP; niepełny etat proporcjonalnie, § 2)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      const match = /urlop\p{L}*(?![^.;]{0,30}bezpłatn)[^.;]{0,60}?(\d{1,2})\s*dni/iu.exec(node.text);
      return match && Number(match[1]) < 20 ? { reason: `urlop ${match[1]} dni, mniej niż ustawowe 20`, phrase: match[0] } : null;
    }
  },
  {
    id: "praca-okres-wypowiedzenia",
    topic: "okres wypowiedzenia",
    rule: "okres wypowiedzenia 2 tygodnie, 1 miesiąc albo 3 miesiące zależnie od okresu zatrudnienia",
    basis: [KP("36", "§ 1"), KP("18", "§ 2")],
    instead: "ustawowy okres wypowiedzenia: 2 tygodnie (zatrudnienie krótsze niż 6 miesięcy), 1 miesiąc albo 3 miesiące (art. 36 § 1 KP)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      if (/próbn/iu.test(node.text)) return null;
      const match = /okres\p{L}*\s+wypowiedzenia[^.;]{0,40}?(\d{1,2})\s*(dni|dzień|tydzie\p{L}*|tygodni\p{L}*)/iu.exec(node.text);
      return match && DAYS(Number(match[1]), match[2]!) < 14 ? { reason: `okres wypowiedzenia ${match[1]} ${match[2]}, krótszy niż ustawowy`, phrase: match[0] } : null;
    }
  },
  {
    id: "praca-okres-probny",
    topic: "okres próbny",
    rule: "umowa na okres próbny najwyżej na 3 miesiące",
    basis: [KP("25", "§ 2")],
    instead: "okres próbny nie dłuższy niż 3 miesiące (art. 25 § 2 KP)",
    level: "RYZYKOWNA",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      const match = /okres\p{L}*\s+próbn\p{L}*[^.;]{0,40}?(\d{1,2})\s*miesi/iu.exec(node.text);
      return match && Number(match[1]) > 3 ? { reason: `okres próbny ${match[1]} miesięcy`, phrase: match[0] } : null;
    }
  },
  {
    id: "praca-czas-pracy",
    topic: "czas pracy",
    rule: "czas pracy do 8 godzin na dobę i przeciętnie 40 godzin tygodniowo, poza systemami z art. 135–138, 143 i 144 KP",
    basis: [KP("129", "§ 1")],
    instead: "8 godzin na dobę i przeciętnie 40 godzin tygodniowo, chyba że umowa wprowadza system czasu pracy dopuszczony przez KP (art. 129 § 1 KP)",
    level: "RYZYKOWNA",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      const day = /(\d{1,2})\s*godzin\p{L}*\s*(?:na\s+dobę|dziennie|dzienn\p{L}*)/iu.exec(node.text);
      if (day && Number(day[1]) > 8) return { reason: `${day[1]} godzin na dobę`, phrase: day[0] };
      const week = /(\d{2})\s*godzin\p{L}*\s*(?:tygodniowo|w\s+tygodniu|na\s+tydzień)/iu.exec(node.text);
      return week && Number(week[1]) > 40 ? { reason: `${week[1]} godzin tygodniowo`, phrase: week[0] } : null;
    }
  },
  {
    id: "praca-zakaz-konkurencji",
    topic: "zakaz konkurencji po ustaniu stosunku pracy",
    rule: "odszkodowanie za zakaz konkurencji po ustaniu stosunku pracy co najmniej 25% wynagrodzenia",
    basis: [KP("101²", "§ 3")],
    instead: "odszkodowanie co najmniej 25% wynagrodzenia otrzymanego przed ustaniem stosunku pracy za okres odpowiadający czasowi zakazu (art. 101² § 3 KP)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "PRACA",
    detect: (node) => {
      if (!/zakaz\p{L}*\s+konkurencji/iu.test(node.text) || !/po\s+(?:ustaniu|rozwiązaniu|zakończeniu|wygaśnięciu)/iu.test(node.text)) return null;
      const share = /(\d{1,2})\s*%/u.exec(node.text);
      if (share && Number(share[1]) < 25) return { reason: `odszkodowanie ${share[1]}% wynagrodzenia`, phrase: share[0] };
      return /odszkodowa/iu.test(node.text) ? null : { reason: "zakaz konkurencji po ustaniu stosunku pracy bez odszkodowania", phrase: "zakaz konkurencji" };
    }
  },
  // ---- zlecenie i usługi: minimalna stawka godzinowa dla osoby fizycznej (art. 8a u.m.w.)
  {
    id: "zlecenie-minimalna-stawka",
    topic: "stawka godzinowa",
    rule: "wynagrodzenie za każdą godzinę zlecenia lub usług nie niższe niż minimalna stawka godzinowa na dany rok (osoba fizyczna, art. 1 pkt 1b u.m.w.; wyjątki w art. 8d)",
    basis: [UMW("8a", "ust. 1"), UMW("8a", "ust. 2")],
    instead: "wynagrodzenie obliczone z minimalną stawką godzinową na rok umowy (art. 8a ust. 2 u.m.w.)",
    level: "ZASTAPIONE",
    applies: (kind) => (kind.subject === "ZLECENIE" || kind.subject === "USLUGI") && !contractor(kind),
    detect: (node) => {
      if (/wyłącznie\s+(?:wynagrodzenie\s+)?prowizyjn/iu.test(node.text)) return null;
      const match = new RegExp(String.raw`${AMOUNT}[^.;]{0,15}?(?:za|\/|na)\s*(?:każdą\s+|jedną\s+)?(?:godzin\p{L}*|h\b)`, "iu").exec(node.text);
      const value = match ? amountOf(match[1]!) : null;
      return value ? { reason: `stawka ${match![1]} zł za godzinę`, phrase: match![0], check: { amount: "MINIMUM_HOURLY", value } } : null;
    }
  },
  // ---- najem i dzierżawa
  {
    id: "najem-czas",
    topic: "czas trwania najmu",
    rule: "najem na ponad 10 lat (między przedsiębiorcami ponad 30 lat) po tym terminie poczytuje się za zawarty na czas nieoznaczony",
    basis: [KC("661", "§ 1"), KC("661", "§ 2")],
    instead: "po upływie 10 lat (między przedsiębiorcami 30 lat) najem trwa na czas nieoznaczony (art. 661 KC)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.subject === "NAJEM",
    detect: (node, kind) => {
      const match = /na\s+(?:okres|czas)(?:\s+oznaczony)?\s+(\d{1,3})\s+lat/iu.exec(node.text);
      const limit = kind.type === "B2B" ? 30 : 10;
      return match && Number(match[1]) > limit ? { reason: `najem na ${match[1]} lat, dłużej niż ${limit}`, phrase: match[0] } : null;
    }
  },
  {
    id: "dzierzawa-czas",
    topic: "czas trwania dzierżawy",
    rule: "dzierżawa na ponad 30 lat po tym terminie poczytuje się za zawartą na czas nieoznaczony",
    basis: [KC("695", "§ 1")],
    instead: "po upływie 30 lat dzierżawa trwa na czas nieoznaczony (art. 695 § 1 KC)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.subject === "DZIERZAWA",
    detect: (node) => {
      const match = /na\s+(?:okres|czas)(?:\s+oznaczony)?\s+(\d{1,3})\s+lat/iu.exec(node.text);
      return match && Number(match[1]) > 30 ? { reason: `dzierżawa na ${match[1]} lat`, phrase: match[0] } : null;
    }
  },
  {
    id: "lokal-kaucja-wysokosc",
    topic: "wysokość kaucji",
    rule: "kaucja najwyżej dwunastokrotność miesięcznego czynszu z dnia zawarcia umowy",
    basis: [UOPL("6", "ust. 1")],
    instead: "kaucja do dwunastokrotności miesięcznego czynszu (art. 6 ust. 1 u.o.p.l.); w nadwyżce postanowienie nieważne (art. 58 § 3 KC)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.dwelling
    // detected across points (the deposit and the rent stand apart): statutoryFlags
  },
  // ---- każda umowa cywilna
  {
    id: "kara-za-swiadczenie-pieniezne",
    topic: "kara umowna",
    rule: "kara umowna tylko za niewykonanie zobowiązania niepieniężnego; za opóźnienie w zapłacie należą się odsetki",
    basis: [KC("483", "§ 1"), KC("481", "§ 1")],
    instead: "odsetki za opóźnienie (art. 481 § 1 KC) zamiast kary",
    level: "MOZLIWA_NIEWAZNA",
    applies: civil,
    detect: (node) => {
      if (!node.kinds.includes("KARA")) return null;
      const match = /(?:opóźnieni\p{L}*|zwłok\p{L}*)\s+(?:w\s+)?(?:zapłac\p{L}*|zapłat\p{L}*|płatnoś\p{L}*|uiszczeni\p{L}*)|za\s+(?:opóźnienie|zwłokę)[^.;]{0,30}(?:czynsz\p{L}*|wynagrodzeni\p{L}*|cen\p{L}*|należnoś\p{L}*|rat\p{L}*)/iu.exec(node.text);
      return match ? { reason: "kara umowna za opóźnienie w zapłacie (zobowiązanie pieniężne)", phrase: match[0] } : null;
    }
  },
  {
    id: "przedawnienie",
    topic: "przedawnienie",
    rule: "terminów przedawnienia nie można skracać ani przedłużać umową",
    basis: [KC("119")],
    instead: "ustawowe terminy przedawnienia (art. 119 KC: umowne skrócenie lub przedłużenie nie wiąże)",
    level: "ZASTAPIONE",
    applies: civil,
    detect: (node) => {
      const match = /przedawni\p{L}*[^.;]{0,60}?(\d{1,2})\s*(lat|miesi\p{L}*|rok\p{L}*|dni)/iu.exec(node.text);
      return match ? { reason: `umowny termin przedawnienia: ${match[1]} ${match[2]}`, phrase: match[0] } : null;
    }
  },
  {
    id: "odsetki-maksymalne",
    topic: "odsetki",
    rule: "odsetki umowne nie wyższe niż dwukrotność odsetek ustawowych (za opóźnienie: dwukrotność ustawowych za opóźnienie); nadwyżka się nie należy",
    basis: [KC("359", "§ 2¹"), KC("359", "§ 2²"), KC("481", "§ 2¹"), KC("481", "§ 2²")],
    instead: "odsetki maksymalne w miejsce wyższych (art. 359 § 2² KC; za opóźnienie art. 481 § 2² KC); stawkę porównaj z obwieszczeniem Ministra Sprawiedliwości w Monitorze Polskim",
    level: "RYZYKOWNA",
    applies: (kind) => kind.type !== "PRACA",
    detect: (node) => {
      const match = /odset\p{L}*[^.;]{0,50}?(\d{1,3}(?:[,.]\d{1,2})?)\s*%/iu.exec(node.text);
      return match ? { reason: `odsetki ${match[1]}%: do porównania z odsetkami maksymalnymi`, phrase: match[0] } : null;
    }
  },
  // ---- umowa z konsumentem
  {
    id: "konsument-odstapienie",
    topic: "odstąpienie od umowy zawartej na odległość lub poza lokalem",
    rule: "konsument może odstąpić od umowy zawartej na odległość lub poza lokalem w 14 dni (przy nieumówionej wizycie lub wycieczce 30 dni)",
    basis: [UPK("27", "ust. 1"), UPK("27", "ust. 2"), UPK("7")],
    instead: "ustawowy termin odstąpienia: 14 dni, a przy nieumówionej wizycie lub wycieczce 30 dni (art. 27 u.p.k.); postanowienie mniej korzystne nieważne (art. 7 u.p.k.)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "KONSUMENCKA",
    detect: (node) => {
      const match = /odstąpi\p{L}*[^.;]{0,60}?(\d{1,2})\s*dni/iu.exec(node.text);
      return match && Number(match[1]) < 14 ? { reason: `odstąpienie w ${match[1]} dni`, phrase: match[0] } : null;
    }
  },
  {
    id: "konsument-rekojmia",
    topic: "rękojmia wobec konsumenta",
    rule: "wobec konsumenta rękojmię można ograniczyć lub wyłączyć tylko w przypadkach z przepisów szczególnych",
    basis: [KC("558", "§ 1"), UPK("7")],
    instead: "ustawowa odpowiedzialność sprzedawcy wobec konsumenta (art. 558 § 1 KC; art. 7 u.p.k.)",
    level: "ZASTAPIONE",
    applies: (kind) => kind.type === "KONSUMENCKA",
    detect: (node) => {
      const match = /(?:wyłącza\p{L}*|wyłączon\p{L}*|ogranicza\p{L}*)[^.;]{0,40}rękojmi\p{L}*|bez\s+rękojmi|rękojmi\p{L}*[^.;]{0,30}(?:wyłącz\p{L}*|nie\s+przysługuje)/iu.exec(node.text);
      return match ? { reason: "wyłączenie albo ograniczenie rękojmi wobec konsumenta", phrase: match[0] } : null;
    }
  }
];

/** The statutory rules of an agreement's kind: the catalogue the prompt and the case file show. */
export function statutoryCatalogue(kind: ContractKind): StatutoryRule[] {
  return STATUTORY_RULES.filter((rule) => rule.applies(kind));
}

/** The year the agreement was concluded ("zawarta … dnia 2 stycznia 2026 r."), else null. */
export function contractYear(text: string): number | null {
  const concluded = /zawart\p{L}*[^.]{0,80}?(\b20\d{2})\s*r?/iu.exec(text) ?? /\b(20\d{2})\s*r\./u.exec(text);
  return concluded ? Number(concluded[1]) : null;
}

export type StatutoryFlag = ContractFlag & { instead: string; check?: StatutoryCheck };

/** The terms of the agreement the statute replaces or may replace, with what applies instead. */
export function statutoryFlags(nodes: readonly ContractNode[], kind: ContractKind, year: number | null): StatutoryFlag[] {
  const flags: StatutoryFlag[] = [];
  const rules = statutoryCatalogue(kind);
  for (const node of nodes) {
    for (const rule of rules) {
      const found = rule.detect?.(node, kind);
      if (!found) continue;
      flags.push({
        unit: node.unit,
        level: rule.level,
        reason: found.reason,
        phrase: found.phrase,
        basis: rule.basis,
        instead: rule.instead,
        ...(found.check ? { check: { ...found.check, year } } : {})
      });
    }
  }
  // A deposit of a dwelling above twelve months' rent: the deposit and the rent stand in different points.
  const deposit = rules.find((rule) => rule.id === "lokal-kaucja-wysokosc");
  if (deposit) {
    const amountIn = (node: ContractNode) => {
      const match = new RegExp(AMOUNT, "u").exec(node.text);
      return match ? amountOf(match[1]!) : null;
    };
    const rentNode = nodes.find((node) => node.topics.includes("czynsz") && !node.kinds.includes("KARA") && amountIn(node));
    const rent = rentNode ? amountIn(rentNode) : null;
    for (const node of nodes) {
      if (!node.topics.includes("kaucja") || !rent) continue;
      const value = amountIn(node);
      if (value && value > rent * 12) {
        flags.push({ unit: node.unit, level: deposit.level, reason: `kaucja ${value} zł ponad dwunastokrotność czynszu ${rent} zł (${rentNode!.unit})`, basis: deposit.basis, instead: deposit.instead });
      }
    }
  }
  return flags;
}

/** The amounts of the regulation for the agreement's year, as the local ELI copy holds it. */
export type MinimumPay = { year: number; wage: number | null; hourly: number | null; source: string };

/** A check against the year's regulation: settled (kept or dropped) when its amount is known, else left open. */
export function settleStatutoryCheck(flag: StatutoryFlag, pay: MinimumPay | null): StatutoryFlag | null {
  if (!flag.check) return flag;
  const { amount, value, year } = flag.check;
  const threshold = pay && pay.year === year ? (amount === "MINIMUM_WAGE" ? pay.wage : pay.hourly) : null;
  const name = amount === "MINIMUM_WAGE" ? "minimalnym wynagrodzeniem" : "minimalną stawką godzinową";
  if (threshold === null) {
    return {
      ...flag,
      level: "RYZYKOWNA",
      reason: `${flag.reason}: do porównania z ${name} na ${year ?? "rok zawarcia umowy"} — rozporządzenia Rady Ministrów na ten rok nie ma w lokalnej kopii ELI`
    };
  }
  if (value >= threshold) return null;
  const label = amount === "MINIMUM_WAGE" ? "minimalne wynagrodzenie" : "minimalna stawka godzinowa";
  return { ...flag, reason: `${flag.reason}: mniej niż ${threshold.toLocaleString("pl-PL")} zł (${label} na ${year}, ${pay!.source})` };
}

/** "minimalne wynagrodzenie za pracę w wysokości 4 806 zł", "minimalną stawkę godzinową … w wysokości 31,40 zł". */
export function minimumPayFrom(text: string): { wage: number | null; hourly: number | null } {
  const flat = text.replace(/\s+/gu, " ");
  const wage = new RegExp(String.raw`minimalne\s+wynagrodzenie\s+za\s+pracę\s+w\s+wysokości\s+${AMOUNT}`, "iu").exec(flat);
  const hourly = new RegExp(String.raw`minimaln\p{L}*\s+stawk\p{L}*\s+godzinow\p{L}*\s+w\s+wysokości\s+${AMOUNT}`, "iu").exec(flat);
  return { wage: wage ? amountOf(wage[1]!) : null, hourly: hourly ? amountOf(hourly[1]!) : null };
}

/** The regulation "w sprawie wysokości minimalnego wynagrodzenia za pracę … w <year> r." by its title. */
export const MINIMUM_PAY_TITLE = /wysokości\s+minimalnego\s+wynagrodzenia\s+za\s+pracę[^]*?\bw\s+(20\d{2})\s*r/iu;
