// Stawki, terminy, kary i sankcje podane liczbowo (PRAWO-HARDGATE, ZASADA ABSOLUTNA):
// wartość jest potwierdzona tylko wtedy, gdy występuje w brzmieniu przepisu
// zweryfikowanego w tym samym wierszu; inaczej dostaje ⚠️ [NIEWERYFIKOWANE].

// Wiersz mówi o normie (termin, kara, stawka), a nie o faktach sprawy.
const NORMATIVE_CONTEXT =
  /zagrożon|podlega\s|ustawow|w\s+terminie|termin\p{L}*\s+(?:na|do|wynosi|\d)|stawk|grzywn|pozbawienia\s+wolności|ograniczenia\s+wolności|przedawni|odsetk|opłat\p{L}*\s+(?:stał|stosunkow|podstawow|sądow|kancelaryjn)|wpis\p{L}*\s+(?:stał|stosunkow)|sankcj|kar\p{L}*\s+(?:umown|pieniężn|porządkow)/iu;

// "odsetek" (the genitive plural "odsetk" does not match), an exchange rate and what is counted from it
// (small claim 2026-12-25: 4,1839 and 292,87 zł from memory passed every gate).
const RATE_CONTEXT = /(?<![\p{L}])(?:odsetek(?![\p{L}])|kurs\p{L}*\s+(?:średni\p{L}*\s+)?(?:euro|walut\p{L}*|dolar\p{L}*|frank\p{L}*|NBP|EUR|USD|CHF)|średni\p{L}*\s+kurs|rekompensat\p{L}*)/iu;

const AMOUNT =
  /(?<![\p{L}\d,.])(?:(?:do|od)\s+lat\s+\d{1,2}|\d{1,3}(?:[  ]\d{3})+(?:,\d+)?\s*(?:zł|złotych|PLN)|\d+(?:,\d+)?\s*(?:zł|złotych|PLN|%|proc\.?|procent\p{L}*)|\d{1,4}\s*(?:dni|dnia|tygodni\p{L}*|tydzień|miesięcy|miesiąca|miesiące|lat|lata|roku))(?![\p{L}\d])/giu;

// "0,00 zł" as what is left to pay (a settlement table, live sp2-s1) is a balance no source carries; a rate or a fee of 0 zł still is a norm.
const ZERO_BALANCE = /^0(?:,0+)?\s*(?:zł|złotych|PLN)$/iu;
const FREE_OF_CHARGE = /(?<![\p{L}])(?:opłat|stawk|wpis|podat|grzywn)/iu;

export type AmountMatch = { text: string; start: number; end: number; key: string };

function unitOf(text: string): string {
  if (/lat|lata|roku/iu.test(text)) return "Y";
  if (/miesi/iu.test(text)) return "M";
  if (/tydz|tygod/iu.test(text)) return "W";
  if (/dni|dnia/iu.test(text)) return "D";
  if (/%|proc/iu.test(text)) return "P";
  return "Z";
}

function keyOf(text: string): string {
  const years = /(?:do|od)\s+lat\s+(\d{1,2})/iu.exec(text);
  const number = years ? years[1]! : (/\d+(?:[  ]\d{3})*(?:,\d+)?/u.exec(text)?.[0] ?? "");
  // "48 600,00 zł" in an invoice and "48 600 zł" in the answer are one value (live C09-062).
  return `${number.replace(/[\s\u00a0\u202f]/gu, "").replace(/,0+$/u, "")}${unitOf(text)}`;
}

// Własne żądanie strony ("Wzywam do zapłaty ... w terminie 7 dni", "wnoszę o zasądzenie kwoty
// 12 000 zł wraz z odsetkami", "wyznaczam termin 14 dni"): wartość ustala strona, nie przepis.
// Also the polite forms of a letter ("Proszę o zwrot kaucji w terminie 7 dni", "Oczekuję…",
// "Zwracam się o…") and a time counted from this letter, which no statute does (live C12-018:
// the letter to the landlord was not exported, "7 dni" unverified).
const OWN_DEMAND =
  /(?<![\p{L}])(?:proszę\s+o|prosimy\s+o|oczekuję|oczekujemy|zwracam\s+się\s+(?:z\s+prośbą\s+)?o|od\s+(?:dnia\s+)?(?:otrzymania|doręczenia)\s+(?:niniejszego\s+|tego\s+)?(?:pisma|wezwania)|wzywam\p{L}*|wzywamy|wyznaczam\p{L}*|żądam\p{L}*|domagam\s+się|domagamy\s+się|proponuj\p{L}*|proponowan\p{L}*\s*:|oferuj\p{L}*|zobowiązuję\s+się|wnosz\p{L}*\s+o\s+(?:zasądzenie|zapłatę|nakazanie|orzeczenie\s+nakazem)|wnosimy\s+o\s+(?:zasądzenie|zapłatę)|wnosi\s+o\s+(?:zasądzenie|zapłatę)|domaga\s+się|żąda\s+(?:zapłaty|zasądzenia|kwoty))(?![\p{L}])/iu;

/** Wartości liczbowe norm w wierszu; pusty wynik, gdy wiersz nie mówi o normie. */
export function amountMatches(lineText: string): AmountMatch[] {
  if (!(NORMATIVE_CONTEXT.test(lineText) || RATE_CONTEXT.test(lineText)) || OWN_DEMAND.test(lineText)) return [];
  const amounts = statedAmounts(lineText).filter((amount) => !ZERO_BALANCE.test(amount.text) || FREE_OF_CHARGE.test(lineText));
  // An exchange rate without its currency ("Kurs euro z 31.03.2025: 4,1839"): unmarked in a step's report, it passed
  // for a rate read from a source in the next step.
  const rates = /(?<![\p{L}])kurs\p{L}*/iu.test(lineText)
    ? [...lineText.matchAll(/(?<![\d,.])\d{1,2},\d{4}(?![\d,]|\.\d)/gu)]
        .map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length, key: `${match[0]}Z` }))
        .filter((rate) => !amounts.some((amount) => amount.start <= rate.start && amount.end >= rate.end))
    : [];
  return rates.length ? [...amounts, ...rates].sort((a, b) => a.start - b.start) : amounts;
}

/** Every number with a unit in the line, whatever the line is about. */
export function statedAmounts(lineText: string): AmountMatch[] {
  AMOUNT.lastIndex = 0;
  return [...lineText.matchAll(AMOUNT)].map((match) => ({
    text: match[0],
    start: match.index!,
    end: match.index! + match[0].length,
    key: keyOf(match[0])
  }));
}

// Ustawy piszą okresy słownie ("trzech lat", "w terminie tygodnia").
const NUMERALS: Array<[string, number]> = [
  ["jednego|jeden|jedna|jednej", 1],
  ["dwóch|dwa|dwie|dwu", 2],
  ["trzech|trzy", 3],
  ["czterech|cztery", 4],
  ["pięciu|pięć", 5],
  ["sześciu|sześć", 6],
  ["siedmiu|siedem", 7],
  ["ośmiu|osiem", 8],
  ["dziewięciu|dziewięć", 9],
  ["dziesięciu|dziesięć", 10],
  ["dwunastu|dwanaście", 12],
  ["czternastu|czternaście", 14],
  ["piętnastu|piętnaście", 15],
  ["dwudziestu|dwadzieścia", 20],
  ["trzydziestu|trzydzieści", 30],
  ["sześćdziesięciu|sześćdziesiąt", 60],
  ["dziewięćdziesięciu|dziewięćdziesiąt", 90]
];
const PERIOD = "(?=\\s+(?:dni|dnia|tygodni\\p{L}*|tydzień|miesięcy|miesiąca|miesiące|lat|lata|roku)(?![\\p{L}]))";

// A sum in words before "złotych" ("przewyższa sto tysięcy złotych", art. 17 KPC; "pięciuset złotych"): the threshold an
// answer writes in digits was marked "not verified" beside the ✅ of the provision that states it (chronology of 2026-12-31).
const SUM_WORDS: Array<[RegExp, number]> = ([
  ["jeden|jednego", 1], ["dwa|dwóch|dwu", 2], ["trzy|trzech", 3], ["cztery|czterech", 4], ["pięć|pięciu", 5], ["sześć|sześciu", 6], ["siedem|siedmiu", 7],
  ["osiem|ośmiu", 8], ["dziewięć|dziewięciu", 9], ["dziesięć|dziesięciu", 10], ["jedenaście|jedenastu", 11], ["dwanaście|dwunastu", 12], ["trzynaście|trzynastu", 13],
  ["czternaście|czternastu", 14], ["piętnaście|piętnastu", 15], ["szesnaście|szesnastu", 16], ["siedemnaście|siedemnastu", 17], ["osiemnaście|osiemnastu", 18],
  ["dziewiętnaście|dziewiętnastu", 19], ["dwadzieścia|dwudziestu", 20], ["trzydzieści|trzydziestu", 30], ["czterdzieści|czterdziestu", 40],
  ["pięćdziesiąt|pięćdziesięciu", 50], ["sześćdziesiąt|sześćdziesięciu", 60], ["siedemdziesiąt|siedemdziesięciu", 70], ["osiemdziesiąt|osiemdziesięciu", 80],
  ["dziewięćdziesiąt|dziewięćdziesięciu", 90], ["sto|stu", 100], ["dwieście|dwustu", 200], ["trzysta|trzystu", 300], ["czterysta|czterystu", 400],
  ["pięćset|pięciuset", 500], ["sześćset|sześciuset", 600], ["siedemset|siedmiuset", 700], ["osiemset|ośmiuset", 800], ["dziewięćset|dziewięciuset", 900]
] as Array<[string, number]>).map(([words, value]) => [new RegExp(`^(?:${words})$`, "iu"), value]);

function sumOfWords(words: string[]): number | null {
  let total = 0;
  let part = 0;
  for (const word of words) {
    const scale = /^tysi(?:ąc|ące|ąca|ęcy)$/iu.test(word) ? 1_000 : /^milion(?:y|ów|a)?$/iu.test(word) ? 1_000_000 : 0;
    if (scale) {
      total += (part || 1) * scale;
      part = 0;
      continue;
    }
    const value = SUM_WORDS.find(([pattern]) => pattern.test(word))?.[1];
    if (value === undefined) return null;
    part += value;
  }
  return total + part;
}

/** "sto tysięcy złotych" as "100000 złotych"; only the numerals standing right before the currency. */
function sumsInDigits(text: string): string {
  return text.replace(/(?<![\p{L}\d])((?:\p{L}+\s+){1,8})(?=złotych(?!\p{L}))/giu, (whole: string, before: string) => {
    const words = before.trim().split(/\s+/u);
    for (let from = 0; from < words.length; from += 1) {
      const sum = sumOfWords(words.slice(from));
      if (sum) return `${[...words.slice(0, from), String(sum)].join(" ")} `;
    }
    return whole;
  });
}

export function digitsForWords(text: string): string {
  let result = sumsInDigits(text).replace(
    /(w\s+terminie|w\s+ciągu|po\s+upływie|przed\s+upływem|okres\p{L}*)\s+(tygodnia|miesiąca|roku)(?![\p{L}])/giu,
    "$1 1 $2"
  );
  for (const [words, value] of NUMERALS) {
    result = result.replace(new RegExp(`(?<![\\p{L}])(?:${words})${PERIOD}`, "giu"), String(value));
  }
  // "do lat trzech" -> "do lat 3"
  for (const [words, value] of NUMERALS) {
    result = result.replace(new RegExp(`((?:do|od)\\s+lat\\s+)(?:${words})(?![\\p{L}])`, "giu"), `$1${value}`);
    // The codes also put the number last: "z upływem lat dwóch od dnia oddania dzieła" (art. 646 KC).
    result = result.replace(new RegExp(`(?<!(?<![\\p{L}])(?:do|od)\\s+)(?<![\\p{L}])(lat|miesięcy|dni|tygodni)\\s+(?:${words})(?![\\p{L}])(?!\\s+(?:dni|lat|miesi|tygod))`, "giu"), `${value} $1`);
  }
  return result;
}

/** Czy brzmienie przepisu zawiera tę wartość (ta sama liczba i jednostka). */
export function evidenceHasAmount(evidence: string, key: string): boolean {
  const text = digitsForWords(evidence.normalize("NFKC"));
  AMOUNT.lastIndex = 0;
  return [...text.matchAll(AMOUNT)].some((match) => keyOf(match[0]) === key);
}

/** Znacznik ⚠️ tuż za podanymi końcami fragmentów (wartość, sygnatura) należy do nich. */
export function markerSpansAfter(lineText: string, ends: number[]): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (const end of ends) {
    // Also "⚠️ [NIEWERYFIKOWANE: z materiałów sprawy]" and 🟨 after a signature (live):
    // read as the next article's marker, it was dropped when that article was verified.
    const marker = /^\s{0,2}(?:⚠️?\s*\[NIEWERYFIKOWANE(?::[^\]\r\n]*)?\]|🟨\s*\[KOTWICA-URZĘDOWA(?::[^\]\r\n]*)?\])/u.exec(lineText.slice(end));
    if (marker) spans.push({ start: end + marker[0].search(/[⚠🟨]/u), end: end + marker[0].length });
  }
  return spans;
}

/** Znacznik ⚠️ wstawiony tuż za wartością należy do niej, nie do przepisu w wierszu. */
export function amountMarkerSpans(lineText: string): Array<{ start: number; end: number }> {
  return markerSpansAfter(lineText, amountMatches(lineText).map((amount) => amount.end));
}

/**
 * Klucze wartości podanych jako fakty sprawy (wiadomości użytkownika, akta). Pytanie o normę
 * ("czy termin na sprzeciw to 14 dni?") nie jest faktem: tę wartość weryfikuje się w przepisie.
 */
// A sum in a spreadsheet or a table without its currency ("48600", "48 600,00", "48600.00"):
// the case's own figure. Not a year, not an identifier (at most 9 digits).
const BARE_MONEY = /(?<![\p{L}\d,.\/-])(\d{1,3}(?:[   ]\d{3})+|\d{4,9})(?:[,.](\d{2}))?(?![\p{L}\d\/-]|[,.]\d)/gu;
const DATE = /(?<!\d)(?:(\d{1,2})[./-](\d{1,2})[./-](\d{4})|(\d{4})-(\d{2})-(\d{2}))(?!\d)/gu;
// Periods a statute commonly sets: a span between the case's dates equal to one of them is not
// taken as a fact (it may be the statutory term the answer names).
const STATUTORY_PERIOD_DAYS = new Set([3, 7, 14, 21, 30, 60, 90, 120, 180, 365]);
const STATUTORY_PERIOD_MONTHS = new Set([6, 12, 18, 24, 36]);
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTHS = ["stycz", "lut", "mar", "kwie", "maj", "czerw", "lip", "sierp", "wrze", "paździer", "listopad", "grud"];
const WORDED_DATE = /(?<!\d)(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)\s+(\d{4})/giu;

const DAY_AND_MONTH = /(?<![\d.,–—-])(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)(?![\p{L}]|\s+\d{4})/giu;

/** "30 czerwca 2025 r." as 30.06.2025: agreements and pleadings write their dates in words (test 2026-12-22). */
function numericDates(text: string): string {
  return text.replace(WORDED_DATE, (_match, day: string, month: string, year: string) => `${day}.${MONTHS.findIndex((stem) => month.toLocaleLowerCase("pl").startsWith(stem)) + 1}.${year}`);
}

/**
 * Days between two dates written on the line itself ("| wezwanie 01.10 → odsetki 15.10 | 14 dni |"): its own
 * arithmetic, also when a statute has a term of the same length. Dates without a year count within one year.
 */
export function daysBetweenOnLine(lineText: string, today?: string): string[] {
  // "od 16 maja do 16 czerwca 2025 r.": the first date takes its year from the line.
  const written = numericDates(lineText).replace(DAY_AND_MONTH, (_match, day: string, month: string) => `${day}.${MONTHS.findIndex((stem) => month.toLocaleLowerCase("pl").startsWith(stem)) + 1}`);
  const dates = [...written.matchAll(/(?<![\d.,§])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?![\d]|\.\d)/gu)].slice(0, 8);
  const year = Number(dates.find((match) => match[3])?.[3] ?? 2025);
  const days = dates
    .filter((match) => Number(match[2]) >= 1 && Number(match[2]) <= 12 && Number(match[1]) >= 1 && Number(match[1]) <= 31)
    .map((match) => Date.UTC(Number(match[3] ?? year), Number(match[2]) - 1, Number(match[1])));
  const keys = new Set<string>();
  days.forEach((from, index) => days.slice(index + 1).forEach((to) => {
    const between = Math.round(Math.abs(to - from) / DAY_MS);
    // Both ends counted too: 1 July to 26 September is 88 days of delay.
    if (between > 0) for (const count of [between, between + 1]) keys.add(`${count}D`);
  }));
  // "przed 14 kwietnia 2027 r., czyli w ciągu 104 dni": counted from today to a date written with its year.
  const now = today ? Date.parse(`${today}T00:00:00Z`) : NaN;
  if (Number.isFinite(now) && dates.length <= 2) {
    for (const match of dates.filter((date) => date[3])) {
      const between = Math.round(Math.abs(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])) - now) / DAY_MS);
      if (between > 31) for (const count of [between - 1, between, between + 1]) keys.add(`${count}D`);
    }
  }
  // "miał 21 dni (10–31 marca)": both ends in one month.
  for (const range of lineText.matchAll(/(?<![\d.,])(\d{1,2})\s*[–—-]\s*(\d{1,2})\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)(?![\p{L}])/giu)) {
    const between = Number(range[2]) - Number(range[1]);
    if (between > 0 && Number(range[2]) <= 31) for (const count of [between, between + 1]) keys.add(`${count}D`);
  }
  // "rok ma 365 dni", "(13,75% rocznie, rok 365 dni)": the calendar, not a statutory period.
  const year365 = /(?<![\p{L}])rok\p{L}*\s+(?:(?:ma|liczy|to|=|po)\s+)?(36[56])\s+dni/iu.exec(lineText);
  if (year365) keys.add(`${year365[1]}D`);
  // "sierpień 2026 (bez dnia) | do 31 dni": the length of the month the line names (CLI test 2026-12-22).
  if (/(?<![\p{L}])(?:stycz|mar(?:zec|ca|cu)|maj|lip|sierp|paźdz|grud)\p{L}*\s+\d{4}/iu.test(lineText)) keys.add("31D");
  return [...keys];
}

/**
 * One sum of the line as a percentage of another ("500 zł dziennie od 40 000 zł to 1,25% dziennie, ok. 456%
 * rocznie"): the line's own arithmetic. Only sums written on the same line; a rate read nowhere stays marked.
 */
export function ratioKeysOnLine(lineText: string): string[] {
  AMOUNT.lastIndex = 0;
  const sums = [...new Set([...lineText.matchAll(AMOUNT)].map((match) => keyOf(match[0])).filter((key) => key.endsWith("Z")).map((key) => Number(key.slice(0, -1).replace(",", "."))))].filter((value) => value > 0).slice(0, 6);
  const keys = new Set<string>();
  // A daily or monthly rate of the line over a year ("0,5% dziennie (182,5% rocznie)").
  if (/roczn/iu.test(lineText)) {
    for (const match of lineText.matchAll(/(\d+(?:,\d+)?)\s*%\s*(dziennie|za\s+(?:każdy\s+)?dzień|miesięcznie)/giu)) {
      const yearly = Math.round(Number(match[1]!.replace(",", ".")) * (/^mies/iu.test(match[2]!) ? 12 : 365) * 100) / 100;
      keys.add(`${String(yearly).replace(".", ",")}P`);
      // "około 182% rocznie" from 182,5%.
      if (yearly >= 10) for (const whole of [Math.floor(yearly), Math.ceil(yearly)]) if (Math.abs(whole - yearly) <= 0.5) keys.add(`${whole}P`);
    }
  }
  // The base a share of which the line's sum is ("próg 3%: 600 zł, gdy wskaźnik jest niższy niż 20 000 zł").
  const shares = [...lineText.matchAll(/(?<![\d,.])(\d{1,2}(?:,\d+)?)\s*(?:%|proc)/giu)].map((match) => Number(match[1]!.replace(",", "."))).filter((value) => value > 0);
  for (const part of sums) for (const share of shares) keys.add(moneyKey(Math.round((part * 10_000) / share)));
  for (const part of sums) for (const whole of sums) {
    // Also over 100% ("6 000 zł (250% czynszu 2 400 zł)"), but not a factor the line multiplies by ("142 000 zł × 124%").
    if (part === whole || (part > whole && /[×x*]\s*\d+(?:,\d+)?\s*%/iu.test(lineText))) continue;
    const share = (part / whole) * 100;
    for (const value of /dzie[nń]/iu.test(lineText) ? [share, share * 365] : [share]) {
      const exact = Math.round(value * 100) / 100;
      keys.add(`${String(exact).replace(".", ",")}P`);
      if (value >= 10) keys.add(`${Math.round(value)}P`);
    }
  }
  return [...keys];
}

function dateOf(match: RegExpMatchArray): number | null {
  const [day, month, year] = match[3] ? [match[1], match[2], match[3]] : [match[6], match[5], match[4]];
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) return null;
  const value = Date.UTC(Number(year), Number(month) - 1, Number(day));
  return Number.isFinite(value) ? value : null;
}

/**
 * The case's own values (the user's messages, the case's documents): amounts with their unit,
 * figures of a table without it, and the days between the case's dates (and today), such as
 * the days an invoice is overdue (live C09-062: "84 dni", "48 600 zł" from faktury.xlsx).
 */
// A period written as an adjective in a contract ("z zachowaniem 7-dniowego terminu", "3-miesięczny
// okres wypowiedzenia"): the same value as "7 dni" (live test 2026-11-27, a lease marked "7 dni" ⚠️).
const ADJECTIVE_PERIOD = /(?<![\p{L}\d])(\d{1,4})\s*-?\s*(dniow|tygodniow|miesięczn|miesieczn|letn|roczn)\p{L}*/giu;
const ADJECTIVE_UNIT: Record<string, string> = { dniow: "D", tygodniow: "W", miesięczn: "M", miesieczn: "M", letn: "Y", roczn: "Y" };

const MULTIPLES: Record<string, number> = { dwu: 2, trzy: 3, cztero: 4, pięcio: 5, sześcio: 6, siedmio: 7, ośmio: 8, dziewięcio: 9, dziesięcio: 10, dwunasto: 12, piętnasto: 15, dwudziesto: 20, trzydziesto: 30 };
const MULTIPLE = new RegExp(`(?<![\\p{L}])(${Object.keys(MULTIPLES).join("|")})krotn\\p{L}*`, "giu");

// A sum said as in speech, the way parties write it in messages ("oddałem ci już 15 tysięcy", "20 tys.",
// "1,5 mln", "piętnaście tysięcy"): the answer writes "15 000 zł" and the value was marked as an unread
// provision, on every path of the simulated case (CLI test 2026-12-22).
const WORDED_THOUSANDS: Record<string, number> = { dwa: 2, trzy: 3, cztery: 4, pięć: 5, sześć: 6, siedem: 7, osiem: 8, dziewięć: 9, dziesięć: 10, jedenaście: 11, dwanaście: 12, trzynaście: 13, czternaście: 14, piętnaście: 15, szesnaście: 16, siedemnaście: 17, osiemnaście: 18, dziewiętnaście: 19, dwadzieścia: 20, trzydzieści: 30, czterdzieści: 40, pięćdziesiąt: 50, sześćdziesiąt: 60, siedemdziesiąt: 70, osiemdziesiąt: 80, dziewięćdziesiąt: 90, sto: 100, dwieście: 200, trzysta: 300 };
const TENS = "dwadzieścia|trzydzieści|czterdzieści|pięćdziesiąt|sześćdziesiąt|siedemdziesiąt|osiemdziesiąt|dziewięćdziesiąt";
const ROUND_SUM = new RegExp(`(?<![\\p{L}\\d,.])(?:(\\d{1,4}(?:[,.]\\d{1,3})?)|(?:(${TENS})\\s+)?(${Object.keys(WORDED_THOUSANDS).join("|")}))\\s*(tysi[ąę]c\\p{L}*|tys|mln|milion\\p{L}*)(?![\\p{L}])(?!\\.?\\s*(?:osób|sztuk|szt|km|egz|stron|m2|m²|mieszk))`, "giu");

function roundSums(sentence: string): number[] {
  return [...sentence.matchAll(ROUND_SUM)].map((match) => {
    const count = match[1] ? Number(match[1].replace(",", ".")) : (match[2] ? WORDED_THOUSANDS[match[2].toLocaleLowerCase("pl")]! : 0) + WORDED_THOUSANDS[match[3]!.toLocaleLowerCase("pl")]!;
    return Math.round(count * (/^t/iu.test(match[4]!) ? 1_000 : 1_000_000));
  }).filter((value) => value > 0);
}

export function amountKeysIn(text: string, today: Date = new Date()): string[] {
  const keys = new Set<string>();
  // "48 m², czynsz 2 400 zł miesięcznie": the rent of a square metre a month and a year is the case's arithmetic.
  const areas = [...new Set([...text.matchAll(/(?<![\d,.])(\d{1,4}(?:[,.]\d{1,2})?)\s*(?:m²|m2|mkw|m\s*kw)/giu)].map((match) => Number(match[1]!.replace(",", "."))))].filter((area) => area > 0).slice(0, 5);
  for (const sentence of text.split(/(?<=[.?!])\s+|\n+/u)) {
    if (/\?\s*$/u.test(sentence) && NORMATIVE_CONTEXT.test(sentence)) continue;
    for (const value of roundSums(sentence)) keys.add(`${value}Z`);
    AMOUNT.lastIndex = 0;
    for (const match of sentence.matchAll(AMOUNT)) keys.add(keyOf(match[0]));
    for (const match of sentence.matchAll(ADJECTIVE_PERIOD)) keys.add(`${match[1]}${ADJECTIVE_UNIT[match[2]!.toLocaleLowerCase("pl")]}`);
    // "do dwunastokrotności czynszu": a multiple the contract states.
    for (const match of sentence.matchAll(MULTIPLE)) {
      const value = MULTIPLES[match[1]!.toLocaleLowerCase("pl")];
      if (value) keys.add(`${value}X`);
    }
    // "6 000 zł brutto miesięcznie, … nie zapłacił za wrzesień i październik": two or three monthly sums of
    // the case are its arithmetic, wherever the answer states them (live report 2026-12-30: "12 000 zł ⚠️").
    for (const match of sentence.matchAll(/(?<![\d,.])(\d{1,3}(?:[   ]\d{3})+|\d+)(,\d{2})?\s*(?:zł|złotych|PLN)(?:\s+(?:brutto|netto))?\s*(?:miesięcznie|(?:na|za)\s+miesiąc|\/\s*m-?(?:c|ies))/giu)) {
      const monthly = Math.round(Number(`${match[1]!.replace(/\s/gu, "")}${(match[2] ?? "").replace(",", ".")}`) * 100);
      for (let months = 2; months <= 12; months += 1) if (monthly > 0) keys.add(moneyKey(monthly * months));
      for (const area of areas) if (monthly > 0) for (const months of [1, 12]) keys.add(moneyKey(Math.round((monthly * months) / area)));
    }
    if (!NORMATIVE_CONTEXT.test(sentence)) {
      for (const match of sentence.replace(DATE, " ").matchAll(BARE_MONEY)) {
        const whole = Number(match[1]!.replace(/[\s  ]/gu, ""));
        if (whole >= 1900 && whole <= 2100 && !match[2]) continue;
        keys.add(`${whole}${match[2] && !/^0+$/u.test(match[2]) ? `,${match[2]}` : ""}Z`);
      }
    }
  }
  const dates = [...new Set([...numericDates(text).matchAll(DATE)].map(dateOf).filter((value): value is number => value !== null))].slice(0, 40);
  dates.push(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  for (let i = 0; i < dates.length; i += 1) {
    for (let j = i + 1; j < dates.length; j += 1) {
      const days = Math.round(Math.abs(dates[i]! - dates[j]!) / DAY_MS);
      if (days > 0 && !STATUTORY_PERIOD_DAYS.has(days)) keys.add(`${days}D`);
      // Whole months between them ("9 miesięcy 10 dni do dziś").
      const [from, to] = [new Date(Math.min(dates[i]!, dates[j]!)), new Date(Math.max(dates[i]!, dates[j]!))];
      const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() - (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
      if (months > 3 && !STATUTORY_PERIOD_MONTHS.has(months)) keys.add(`${months}M`);
    }
  }
  return [...keys];
}

/**
 * A case amount times the case's own rate or count ("50% czynszu dziennie to 1 600 zł", "kaucja
 * 12 × 3 200 zł = 38 400 zł"): arithmetic on the case's facts, not a statutory value (live test
 * 2026-11-27: a lease analysis marked these ⚠️ and held the turn).
 */
export function factProductKeys(keys: Iterable<string>): string[] {
  const all = [...new Set(keys)];
  const money = all.filter((key) => /^\d+(?:,\d+)?Z$/u.test(key)).map((key) => Number(key.slice(0, -1).replace(",", "."))).slice(0, 40);
  const rates = all.filter((key) => /^\d+(?:,\d+)?P$/u.test(key)).map((key) => Number(key.slice(0, -1).replace(",", ".")) / 100);
  const counts = all.filter((key) => /^\d{1,3}[DWMYX]$/u.test(key)).map((key) => Number(key.slice(0, -1))).filter((value) => value > 1 && value <= 365);
  const out = new Set<string>();
  const add = (value: number) => {
    const cents = Math.round(value * 100);
    if (cents > 0) out.add(cents % 100 === 0 ? `${cents / 100}Z` : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z`);
  };
  for (const amount of money) {
    for (const rate of rates) add(amount * rate);
    for (const count of counts) add(amount * count);
  }
  return [...out];
}

const MONTH_NAMES = /(?<![\p{L}])(stycz\p{L}*|lut(?:y|ego|ym|emu)|mar(?:zec|ca|cu|cem)|kwie[ct]\p{L}*|maj(?:a|u|em)?|czerw(?:iec|ca|cu|cem)|lip(?:iec|ca|cu|cem)|sierp\p{L}*|wrze[sś]\p{L}*|paździer\p{L}*|listopad\p{L}*|grud\p{L}*)(?![\p{L}])(\s*[–—-]\s*(?=\p{L}))?/giu;
const MONTH_STEMS = ["stycz", "lut", "mar", "kwie", "maj", "czerw", "lip", "sierp", "wrze", "paździer", "listopad", "grud"];

const caseSums = (facts: readonly string[]) =>
  [...new Set(facts.filter((key) => /^\d+(?:,\d+)?Z$/u.test(key)).map((key) => Number(key.slice(0, -1).replace(",", "."))))].slice(0, 40);
const centsKey = (cents: number) => (cents % 100 === 0 ? `${cents / 100}Z` : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z`);

/** Sums of the case multiplied in writing ("6 × 199,00 zł = 1 194,00 zł"): the lawyer checks them at a glance. */
export function writtenProductKeys(text: string, facts: readonly string[]): string[] {
  const money = caseSums(facts);
  return [...text.replace(/[\u00a0\u202f]/gu, " ").matchAll(/(?<![\d,.])(\d{1,3})\s*[×x*]\s*(\d{1,3}(?: \d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*zł/gu)].flatMap((match) => {
    const amount = Number(match[2]!.replace(/ /gu, "").replace(",", "."));
    return money.includes(amount) ? [centsKey(Math.round(amount * Number(match[1]) * 100))] : [];
  });
}

/**
 * A monthly sum of the case times the months the sentence names ("opłaty za październik, listopad i grudzień 2021 r.
 * (597,00 zł)", "lipiec–wrzesień 2021 r."): 3 × 199 zł, marked ⚠️ in an objection of 2026-12-26.
 */
export function monthsProductKeys(lineText: string, facts: readonly string[]): string[] {
  const money = caseSums(facts);
  const out = new Set<string>(writtenProductKeys(lineText, facts));
  const add = (cents: number) => out.add(centsKey(cents));
  for (const part of lineText.replace(/(?<![\p{L}])od\s+(\p{L}+)\s+do\s+(?=\p{L})/gu, "$1–").split(/[;|]|\.\s+(?=\p{Lu})/u)) {
    // Months of dates ("5 lipca, 6 sierpnia") count too: a payment of each month.
    const names = [...part.matchAll(MONTH_NAMES)].map((match) => ({ month: MONTH_STEMS.findIndex((stem) => match[1]!.toLocaleLowerCase("pl").startsWith(stem)), range: Boolean(match[2]) }));
    const months = new Set<number>();
    names.forEach(({ month, range }, index) => {
      const to = range ? names[index + 1]?.month : undefined;
      for (let at = month; ; at = (at + 1) % 12) { months.add(at); if (to === undefined || at === to || months.size >= 12) break; }
    });
    if (months.size < 2) continue;
    for (const amount of money) {
      add(Math.round(amount * months.size * 100));
    }
  }
  return [...out];
}

/**
 * A daily sum of the case times the days the line names ("30 dni to 6 000 zł" at 200 zł a day, "w 8. dniu już
 * 1 600 zł"), and those days with it (a lease, live 2026-12-30).
 */
export function daysProductKeys(lineText: string, facts: readonly string[]): string[] {
  const money = new Set(caseSums(facts).map((sum) => Math.round(sum * 100)));
  const stated = new Set(statedAmounts(lineText).map((amount) => amount.key));
  return [...lineText.matchAll(/(?<![\d,.])(\d{1,3})(?:\.\s*(?:dniu|dzień|dnia)|\s+dni(?:ach)?)(?![\p{L}])/gu)].flatMap((match) => {
    const count = Number(match[1]);
    const products = count < 2 ? [] : [...money].map((sum) => centsKey(sum * count)).filter((key) => stated.has(key));
    return products.length ? [...products, `${count}D`] : [];
  });
}

/** The days between any two full dates of the text ("21.12.2026" and "14.12.2026": "7D"), at most a year apart. */
export function daysBetweenDates(text: string): Set<string> {
  const written = numericDates(text);
  const days = [...new Set([...written.matchAll(/(?<![\d.,§])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/gu)]
    .filter((match) => Number(match[2]) >= 1 && Number(match[2]) <= 12 && Number(match[1]) >= 1 && Number(match[1]) <= 31)
    .map((match) => Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))))].slice(0, 200);
  const keys = new Set<string>();
  days.forEach((from, index) => days.slice(index + 1).forEach((to) => {
    const between = Math.round(Math.abs(to - from) / DAY_MS);
    if (between <= 366) keys.add(`${between}D`);
  }));
  return keys;
}

/** Whole months between two dates the text itself gives: "minęło ponad 20 miesięcy" is their arithmetic, not a statutory term. */
export function elapsedMonths(text: string): Set<string> {
  const written = numericDates(text);
  const dates = [...new Set([...written.matchAll(/(?<![\d.,§])(\d{1,2})\.\s?(\d{1,2})\.?\s?(\d{4})(?!\d)/gu)].map((match) => `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}`))].sort().slice(0, 60);
  const keys = new Set<string>();
  dates.forEach((from, index) => dates.slice(index + 1).forEach((to) => {
    const [y1, m1, d1] = from.split("-").map(Number) as [number, number, number];
    const [y2, m2, d2] = to.split("-").map(Number) as [number, number, number];
    const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
    if (months > 0) keys.add(`${months}M`);
    // "około 22 miesiące" for 21 months and 25 days: for "około", "prawie", "blisko" only.
    if ((d2 - d1 + 31) % 31 >= 15) keys.add(`~${months + 1}M`);
  }));
  return keys;
}

/**
 * Interest the line counts itself: a sum of the case × a rate read in the case or in its announcement × the days
 * between the line's dates / 365 ("182 040 zł × 8,75% za 32 dni = 1 396,47 zł"). Exact to one grosz.
 */
export function interestKeysOnLine(lineText: string, facts: readonly string[]): string[] {
  const numbers = (unit: string) => [...new Set(facts.filter((key) => key.endsWith(unit) && /^\d+(?:,\d+)?.$/u.test(key)).map((key) => Number(key.slice(0, -1).replace(",", "."))))];
  const days = daysBetweenOnLine(lineText).map((key) => Number(key.slice(0, -1)));
  // "dalej ok. 1,14 zł dziennie": one day's interest (live report 2026-12-29).
  if (/(?<![\p{L}])(?:dziennie|za\s+(?:każdy\s+)?(?:kolejny\s+)?dzień)(?![\p{L}])/iu.test(lineText)) days.push(1);
  const out = new Set<string>();
  const add = (cents: number) => out.add(cents % 100 === 0 ? `${cents / 100}Z` : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z`);
  // "14 dni × 15,75% + 14 dni × 15,25%": the periods of a changed rate, each rounded on its own.
  const steps = [...lineText.matchAll(/(\d{1,4})\s+dni\s*[×x*]\s*(\d{1,2}(?:,\d+)?)\s*%/giu)].map((match) => ({ count: Number(match[1]), rate: Number(match[2]!.replace(",", ".")) }));
  if (steps.length > 1 && steps.every((step) => numbers("P").includes(step.rate))) {
    for (const sum of numbers("Z").filter((value) => value >= 100).slice(0, 40)) add(steps.reduce((total, step) => total + Math.round((sum * step.rate * step.count) / 365), 0));
  }
  for (const sum of numbers("Z").filter((value) => value >= 100).slice(0, 40)) for (const rate of numbers("P").slice(0, 40)) for (const count of days) {
    add(Math.round((sum * rate * count) / 365));
  }
  return [...out];
}

/**
 * A quarter of a fee written on the same line, rounded up to a full złoty ("z opłatą 188 zł zamiast 750 zł"), when
 * the rule of the quarter (art. 19 ust. 2 u.k.s.c.) and the full fee were both read: arithmetic on read provisions
 * (small claim 2026-12-25: 188 zł marked as unread above its own calculation).
 */
export function quarterFeeKeysOnLine(lineText: string, evidence: readonly string[]): string[] {
  if (!/(?<![\p{L}])opłat/iu.test(lineText) || !evidence.some((text) => /czwart[ąa]\s+część\s+opłaty/iu.test(text))) return [];
  return statedAmounts(lineText)
    .filter((amount) => amount.key.endsWith("Z") && evidence.some((text) => evidenceHasAmount(text, amount.key)))
    .map((amount) => `${Math.ceil(Math.round(Number(amount.key.slice(0, -1).replace(",", ".")) * 25) / 100)}Z`);
}

const moneyOf = (key: string): number | null => (/^\d+(?:,\d+)?Z$/u.test(key) ? Math.round(Number(key.slice(0, -1).replace(",", ".")) * 100) : null);
const moneyKey = (cents: number): string => (cents % 100 === 0 ? `${cents / 100}Z` : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z`);

/** A sum rounded up to a full złoty ("14 789,47 zł, po zaokrągleniu 14 790 zł", art. 21 u.k.s.c. and the value of a dispute). */
export function roundedUp(key: string): string | null {
  const cents = moneyOf(key);
  return cents === null || cents % 100 === 0 ? null : moneyKey(Math.ceil(cents / 100) * 100);
}

/** The sums `key` was worked out from, when the line says how ("X: reszta ceny pomniejszona o Y", "powiększona o Y"). */
export function differenceNamed(lineText: string, key: string): string[] {
  const result = moneyOf(key);
  if (result === null) return [];
  return [...lineText.matchAll(/(?<![\p{L}])(pomniejszon\p{L}*|obniżon\p{L}*|powiększon\p{L}*)\s+o\s+([^;|]{0,40}?zł)/giu)].flatMap(([, how, part]) =>
    statedAmounts(part!).flatMap((amount) => {
      const other = moneyOf(amount.key);
      const from = other === null ? 0 : /^powięk/iu.test(how!) ? result - other : result + other;
      return from > 0 && other !== result ? [moneyKey(from)] : [];
    })
  );
}

/** Totals of a sum the document calculated itself with one or two of the case's sums (price left + interest + compensation). */
export function totalsWithKeys(calculated: Iterable<string>, facts: Iterable<string>): string[] {
  const numbers = (keys: Iterable<string>, limit: number) => [...new Set([...keys].map(moneyOf).filter((cents): cents is number => cents !== null && cents > 0))].slice(0, limit);
  const [own, given] = [numbers(calculated, 20), numbers(facts, 40)];
  const totals = new Set<string>();
  own.forEach((sum, index) => {
    const others = [...own.slice(index + 1), ...given];
    others.forEach((first, at) => {
      totals.add(moneyKey(sum + first));
      for (const second of others.slice(at + 1)) totals.add(moneyKey(sum + first + second));
    });
  });
  return [...totals];
}

/**
 * Totals the answer itself adds up, exact and built on a known sum: "Razem" under a column of amounts, and
 * "174 660 − 60 000 − 41 440 = 73 220" with one operand at most the case does not give. The same total in the demand
 * at the top was marked as unconfirmed (live claim 2026-12-31).
 */
export function shownTotalKeys(lines: readonly string[], known: (key: string) => boolean): string[] {
  const totals: string[] = [];
  let columns: Array<Array<string | null>> = [];
  for (const line of lines) {
    if (!/^\s*\|/u.test(line)) {
      columns = [];
    } else {
      const cells = line.trim().replace(/^\||\|$/gu, "").split("|");
      const sums = cells.map((cell) => {
        const money = statedAmounts(cell).filter((amount) => amount.key.endsWith("Z"));
        return money.length === 1 ? money[0]!.key : null;
      });
      if (/^[\s*_]*(?:razem|łącznie|suma|ogółem)(?![\p{L}])/iu.test(cells[0] ?? "")) {
        sums.forEach((total, column) => {
          const added = columns.flatMap((row) => row[column] ?? []);
          const cents = added.reduce((sum, key) => sum + (moneyOf(key) ?? 0), 0);
          if (total && added.length > 1 && cents === moneyOf(total) && added.some(known)) totals.push(total);
        });
      }
      columns.push(sums);
      // "Razem: 25 645,95 zł przy terminie 90 dni albo 27 810,48 zł przy terminie 60 dni" under the table: the rows from
      // one period on. To the grosz only, a round sum may be a coincidence.
      sums.forEach((last, column) => {
        if (!last) return;
        let cents = moneyOf(last) ?? 0;
        let based = known(last);
        for (let row = columns.length - 2; row >= 0; row -= 1) {
          const key = columns[row]![column];
          if (!key) continue;
          cents += moneyOf(key) ?? 0;
          based ||= known(key);
          if (based && cents % 100 !== 0) totals.push(moneyKey(cents));
        }
      });
    }
    for (const [written] of line.matchAll(/(?<![\d,.])\d{1,3}(?:[ \u00a0\u202f]?\d{3})*(?:,\d{2})?(?:\s*zł)?(?:\s+[−–+-]\s+\d{1,3}(?:[ \u00a0\u202f]?\d{3})*(?:,\d{2})?(?:\s*zł)?)+(?![\d,.]*\d)/gu)) {
      const operands = [...written.matchAll(/([−–+-])?\s*(\d[\d\s,]*\d|\d)/gu)].map(([, sign, number]) => ({ sign: sign && sign !== "+" ? -1 : 1, key: `${number!.replace(/\s/gu, "").replace(/,0+$/u, "")}Z` }));
      const cents = operands.reduce((sum, { sign, key }) => sum + sign * (moneyOf(key) ?? 0), 0);
      if (cents > 0 && operands.length > 2 && operands.filter(({ key }) => !known(key)).length < 2) totals.push(moneyKey(cents));
    }
  }
  return totals;
}

/** Sums of two or three of the case's own money amounts ("łącznie 71 810 zł") and what is left of one after another ("saldo 70 000 zł"): its own figures too. */
export function factSumKeys(keys: Iterable<string>): string[] {
  const values = [...new Set([...keys].filter((key) => /^\d+(?:,\d+)?Z$/u.test(key)).map((key) => Number(key.slice(0, -1).replace(",", "."))))].slice(0, 40);
  const sums = new Set<string>();
  const add = (value: number) => {
    const cents = Math.round(value * 100);
    sums.add(cents % 100 === 0 ? `${cents / 100}Z` : `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}Z`);
  };
  for (let i = 0; i < values.length; i += 1) {
    for (let j = i + 1; j < values.length; j += 1) {
      add(values[i]! + values[j]!);
      if (values[i] !== values[j]) add(Math.abs(values[i]! - values[j]!));
      for (let k = j + 1; k < values.length; k += 1) add(values[i]! + values[j]! + values[k]!);
    }
  }
  return [...sums];
}
