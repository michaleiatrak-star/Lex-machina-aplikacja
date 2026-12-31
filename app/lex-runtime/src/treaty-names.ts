// International agreements by the names lawyers use for them ("art. 31 KWPT", "art. 79 ust. 1 CISG", "art. 33
// Konwencji wiedeńskiej o prawie traktatów", "Statutu Rzymskiego"). Their official titles hold other words, so a title
// search named nothing or another agreement ("Konwencji o prawach dziecka" found the European convention on the
// exercise of children's rights), and every treaty provision of an answer stood as unverified although its text is in
// the base (own case set 2026-12-31: 19 to 46 marks in an answer on international law).
//
// Each address was read in ELI (2026-12-31). Left out on purpose, so they stay unverified instead of verified in a
// wrong text: names several agreements share ("Konwencja wiedeńska", "Konwencja haska", "Konwencja genewska"), the UN
// Charter (one promulgation with the ICJ Statute, two numberings), agreements whose promulgated text was later replaced
// (COTIF 1980, the European Patent Convention of 1973).

export type TreatyName = {
  eli: string;
  /** The short name an answer's marker carries. */
  name: string;
  /** Abbreviations, compared as written (capital letters). */
  short: string[];
  /** The name in words from its first word, any case ending. */
  words: RegExp;
  /** The last article whose number is still the promulgated one, when a later protocol renumbered the rest. */
  upTo?: number;
};

const CONVENTION = String.raw`konwencj\p{L}*\s+`;
const UN = String.raw`(?:(?:narodów\s+zjednoczonych|nz|onz)\s+)?`;
// "artykułów KPM o …", "projektu artykułów Komisji Prawa Międzynarodowego o …", "Projekt KPM o …"
const ILC = String.raw`(?:(?:projekt\p{L}*\s+)?artykuł\p{L}*|projekt\p{L}*)\s+(?:(?:KPM|komisji\s+prawa\s+międzynarodowego)\s+)?`;
const pattern = (source: string): RegExp => new RegExp(`^(?:${source})(?![\\p{L}\\d])`, "iu");

export const TREATIES: readonly TreatyName[] = [
  { eli: "DU/1990/439", name: "KWPT", short: ["KWPT", "VCLT"], words: pattern(`${CONVENTION}wiedeńsk\\p{L}*\\s+o\\s+praw\\p{L}*\\s+traktatów`) },
  { eli: "DU/1965/232", name: "Konwencji wiedeńskiej o stosunkach dyplomatycznych", short: ["KWSD", "VCDR"], words: pattern(`${CONVENTION}wiedeńsk\\p{L}*\\s+o\\s+stosunkach\\s+dyplomatycznych`) },
  { eli: "DU/1982/98", name: "Konwencji wiedeńskiej o stosunkach konsularnych", short: ["KWSK", "VCCR"], words: pattern(`${CONVENTION}wiedeńsk\\p{L}*\\s+o\\s+stosunkach\\s+konsularnych`) },
  { eli: "DU/1997/286", name: "CISG", short: ["CISG"], words: pattern(`${CONVENTION}(?:wiedeńsk\\p{L}*\\s+)?${UN}o\\s+(?:umowach\\s+)?międzynarodowej\\s+sprzedaży\\s+towarów`) },
  { eli: "DU/2003/708", name: "Statutu Rzymskiego", short: [], words: pattern(`(?:rzymsk\\p{L}*\\s+statut\\p{L}*|statut\\p{L}*\\s+rzymsk\\p{L}*)(?:\\s+(?:MTK|międzynarodowego\\s+trybunału\\s+karnego))?|statut\\p{L}*\\s+(?:MTK|międzynarodowego\\s+trybunału\\s+karnego)`) },
  { eli: "DU/1991/526", name: "Konwencji o prawach dziecka", short: ["KPD"], words: pattern(`${CONVENTION}${UN}o\\s+prawach\\s+dziecka`) },
  { eli: "DU/1977/167", name: "MPPOiP", short: ["MPPOiP"], words: pattern(`międzynarodow\\p{L}*\\s+pakt\\p{L}*\\s+praw\\s+obywatelskich(?:\\s+i\\s+politycznych)?`) },
  { eli: "DU/1977/169", name: "MPPGSiK", short: ["MPPGSiK"], words: pattern(`międzynarodow\\p{L}*\\s+pakt\\p{L}*\\s+praw\\s+gospodarczych(?:,\\s+społecznych\\s+i\\s+kulturalnych)?`) },
  // Protocol No. 11 gave the articles from 19 on other numbers than the text promulgated in 1993 has.
  { eli: "DU/1993/284", name: "EKPC", short: ["EKPC", "EKPCz"], upTo: 18, words: pattern(`(?:europejsk\\p{L}*\\s+)?${CONVENTION}(?:o\\s+ochronie\\s+praw\\s+człowieka(?:\\s+i\\s+podstawowych\\s+wolności)?|praw\\s+człowieka)`) },
  { eli: "DU/2012/1169", name: "Konwencji o prawach osób niepełnosprawnych", short: ["KPON", "CRPD"], words: pattern(`${CONVENTION}${UN}o\\s+prawach\\s+osób\\s+(?:z\\s+niepełnosprawnościami|niepełnosprawnych)`) },
  { eli: "DU/1991/515", name: "Konwencji dotyczącej statusu uchodźców", short: [], words: pattern(`${CONVENTION}(?:genewsk\\p{L}*\\s+)?(?:z\\s+1951\\s*r?\\.?\\s+)?(?:dotycząc\\p{L}*|o)\\s+status\\p{L}*\\s+uchodźców`) },
  { eli: "DU/1962/41", name: "Konwencji nowojorskiej z 1958 r.", short: [], words: pattern(`${CONVENTION}nowojorsk\\p{L}*(?:\\s+z\\s+(?:dnia\\s+10\\s+czerwca\\s+)?1958(?:\\s+r\\.)?|\\s+o\\s+uznawaniu(?:\\s+i\\s+wykonywaniu)?(?:\\s+zagranicznych)?\\s+orzeczeń\\s+arbitrażowych)|${CONVENTION}o\\s+uznawaniu\\s+i\\s+wykonywaniu\\s+zagranicznych\\s+orzeczeń\\s+arbitrażowych`) },
  { eli: "DU/2002/543", name: "Konwencji o prawie morza", short: ["UNCLOS"], words: pattern(`${CONVENTION}${UN}o\\s+prawie\\s+morza`) },
  { eli: "DU/1968/82", name: "Układu o przestrzeni kosmicznej", short: [], words: pattern(`(?:układ|traktat)\\p{L}*\\s+(?:o\\s+przestrzeni\\s+kosmicznej|o\\s+zasadach\\s+działalności\\s+państw\\s+w\\s+zakresie\\s+badań\\s+i\\s+użytkowania\\s+przestrzeni\\s+kosmicznej)(?:\\s+z\\s+1967(?:\\s+r\\.)?)?`) },
  { eli: "DU/1973/154", name: "Konwencji o odpowiedzialności za szkody wyrządzone przez obiekty kosmiczne", short: [], words: pattern(`${CONVENTION}o\\s+(?:międzynarodowej\\s+)?odpowiedzialności\\s+(?:międzynarodowej\\s+)?za\\s+szkody\\s+wyrządzone\\s+przez\\s+obiekty\\s+kosmiczne`) },
  { eli: "DU/1979/22", name: "Konwencji o rejestracji obiektów wypuszczonych w przestrzeń kosmiczną", short: [], words: pattern(`${CONVENTION}o\\s+rejestracji\\s+obiektów\\s+(?:kosmicznych|wypuszczonych\\s+w\\s+przestrzeń\\s+kosmiczną)`) },
  { eli: "DU/2002/1532", name: "Konwencji o różnorodności biologicznej", short: ["CBD"], words: pattern(`${CONVENTION}${UN}o\\s+różnorodności\\s+biologicznej`) },
  { eli: "DU/1991/112", name: "CITES", short: ["CITES"], words: pattern(`${CONVENTION}(?:waszyngtońsk\\p{L}*|o\\s+międzynarodowym\\s+handlu\\s+dzikimi\\s+zwierzętami\\s+i\\s+roślinami)`) },
  { eli: "DU/2003/706", name: "Konwencji z Aarhus", short: [], words: pattern(`${CONVENTION}(?:z\\s+aarhus|aarhusk\\p{L}*)`) },
  { eli: "DU/1990/474", name: "Konwencji berneńskiej o ochronie dzieł literackich i artystycznych", short: [], words: pattern(`${CONVENTION}berneńsk\\p{L}*\\s+o\\s+ochronie\\s+dzieł`) },
  { eli: "DU/1975/51", name: "Konwencji paryskiej o ochronie własności przemysłowej", short: [], words: pattern(`${CONVENTION}(?:związkow\\p{L}*\\s+)?parysk\\p{L}*\\s+o\\s+ochronie\\s+własności\\s+przemysłowej`) },
  { eli: "DU/1996/238", name: "Ramowej konwencji ONZ w sprawie zmian klimatu", short: ["UNFCCC"], words: pattern(`ramow\\p{L}*\\s+${CONVENTION}${UN}(?:w\\s+sprawie|o)\\s+zmian(?:ach)?\\s+klimatu|${CONVENTION}klimatyczn\\p{L}*`) },
  { eli: "DU/2017/36", name: "Porozumienia paryskiego", short: [], words: pattern("porozumieni\\p{L}*\\s+parysk\\p{L}*") },
  { eli: "DU/2005/1684", name: "Protokołu z Kioto", short: [], words: pattern("protok[oó]ł\\p{L}*\\s+z\\s+kioto") },
  { eli: "DU/1995/528", name: "Konwencji haskiej o cywilnych aspektach uprowadzenia dziecka", short: [], words: pattern(`${CONVENTION}(?:haski\\p{L}*\\s+)?(?:z\\s+1980\\s*r?\\.?\\s+)?(?:dotycząc\\p{L}*\\s+cywilnych\\s+aspektów|o\\s+cywilnych\\s+aspektach|w\\s+sprawie|o)\\s*uprowadze\\p{L}*\\s+dzi(?:ecka|eci)`) },
  { eli: "DU/1962/238", name: "Konwencji CMR", short: ["CMR"], words: pattern(`${CONVENTION}(?:CMR|o\\s+umowie\\s+międzynarodowego\\s+przewozu\\s+drogowego\\s+towarów)`) },
  { eli: "DU/2007/235", name: "Konwencji montrealskiej", short: [], words: pattern(`${CONVENTION}montrealsk\\p{L}*`) },
  { eli: "DU/2015/961", name: "Konwencji stambulskiej", short: [], words: pattern(`${CONVENTION}(?:stambulsk\\p{L}*|(?:rady\\s+europy\\s+)?o\\s+zapobieganiu\\s+i\\s+zwalczaniu\\s+przemocy\\s+wobec\\s+kobiet)`) },
  { eli: "DU/1989/378", name: "Konwencji ONZ w sprawie zakazu stosowania tortur", short: [], words: pattern(`${CONVENTION}${UN}(?:w\\s+sprawie\\s+zakazu\\s+stosowania\\s+tortur|przeciwko\\s+torturom)`) },
  { eli: "DU/1952/9", name: "Konwencji w sprawie zapobiegania i karania zbrodni ludobójstwa", short: [], words: pattern(`${CONVENTION}(?:w\\s+sprawie|o)\\s+zapobiegani\\p{L}*\\s+i\\s+karani\\p{L}*\\s+zbrodni\\s+ludobójstwa`) },
  { eli: "DU/1999/67", name: "Europejskiej Karty Społecznej", short: ["EKS"], words: pattern("europejsk\\p{L}*\\s+kart\\p{L}*\\s+społeczn\\p{L}*") },
  { eli: "DU/2015/728", name: "Konwencji o cyberprzestępczości", short: [], words: pattern(`${CONVENTION}(?:budapeszteńsk\\p{L}*|(?:rady\\s+europy\\s+)?o\\s+cyberprzestępczości)`) },
  { eli: "DU/2007/563", name: "Konwencji ONZ przeciwko korupcji", short: ["UNCAC"], words: pattern(`${CONVENTION}(?:narodów\\s+zjednoczonych|onz)\\s+przeciwko\\s+korupcji`) },
  { eli: "DU/2003/25", name: "Konwencji nr 108 Rady Europy", short: [], words: pattern(`${CONVENTION}(?:nr\\s+)?108(?:\\s+rady\\s+europy)?`) },
  { eli: "DU/1994/607", name: "Europejskiej Karty Samorządu Lokalnego", short: ["EKSL"], words: pattern("europejsk\\p{L}*\\s+kart\\p{L}*\\s+samorządu\\s+(?:terytorialnego|lokalnego)") },
  { eli: "DU/2005/938", name: "Konwencji haskiej o apostille", short: [], words: pattern(`${CONVENTION}(?:haski\\p{L}*\\s+)?(?:o\\s+apostille|znosząc\\p{L}*\\s+wymóg\\s+legalizacji)`) },
  { eli: "DU/1969/187", name: "Konwencji w sprawie likwidacji wszelkich form dyskryminacji rasowej", short: ["CERD", "ICERD"], words: pattern(`(?:międzynarodow\\p{L}*\\s+)?${CONVENTION}(?:w\\s+sprawie|o)\\s+likwidacji\\s+wszelkich\\s+form\\s+dyskryminacji\\s+rasowej`) },
  { eli: "DU/1982/71", name: "Konwencji w sprawie likwidacji wszelkich form dyskryminacji kobiet", short: ["CEDAW"], words: pattern(`${CONVENTION}(?:w\\s+sprawie|o)\\s+likwidacji\\s+wszelkich\\s+form\\s+dyskryminacji\\s+kobiet`) },
  { eli: "DU/1999/1110", name: "Konwencji z Espoo", short: [], words: pattern(`${CONVENTION}z\\s+espoo`) },
  { eli: "DU/1978/24", name: "Konwencji ramsarskiej", short: [], words: pattern(`${CONVENTION}ramsarsk\\p{L}*`) },
  { eli: "DU/1995/88", name: "Konwencji bazylejskiej", short: [], words: pattern(`${CONVENTION}bazylejsk\\p{L}*`) },
  { eli: "DU/2000/970", name: "Traktatu Północnoatlantyckiego", short: [], words: pattern("traktat\\p{L}*\\s+(?:północnoatlantycki\\p{L}*|waszyngtońsk\\p{L}*)") },
  { eli: "DU/1974/106", name: "Konwencji UNESCO z 1970 r.", short: [], words: pattern(`${CONVENTION}unesco\\s+z\\s+1970(?:\\s+r\\.)?|${CONVENTION}dotycząc\\p{L}*\\s+środków\\s+zmierzających\\s+do\\s+zakazu\\s+i\\s+zapobiegani\\p{L}*\\s+nielegalnemu\\s+przywozowi`) },
  // Texts of the UN that no journal of laws promulgates (un-text-verifier.ts), read at the UN's or the Court's own page.
  { eli: "UN/ARSIWA", name: "ARSIWA", short: ["ARSIWA"], words: pattern(`${ILC}o\\s+odpowiedzialności\\s+(?:międzynarodowej\\s+)?państw`) },
  { eli: "UN/ARIO", name: "ARIO", short: ["ARIO", "DARIO"], words: pattern(`${ILC}o\\s+odpowiedzialności\\s+(?:międzynarodowej\\s+)?organizacji\\s+międzynarodowych`) },
  { eli: "UN/ADP", name: "artykułów KPM o ochronie dyplomatycznej", short: [], words: pattern(`${ILC}o\\s+ochronie\\s+dyplomatycznej`) },
  { eli: "UN/PREVENTION", name: "artykułów KPM o zapobieganiu szkodom transgranicznym", short: [], words: pattern(`${ILC}o\\s+zapobieganiu\\s+(?:szkod\\p{L}*\\s+transgraniczn\\p{L}*|transgraniczn\\p{L}*\\s+szkod\\p{L}*)`) },
  { eli: "UN/UNDRIP", name: "UNDRIP", short: ["UNDRIP"], words: pattern(`deklaracj\\p{L}*\\s+${UN}(?:o|w\\s+sprawie)\\s+praw\\p{L}*\\s+ludów\\s+(?:tubylczych|rdzennych)`) },
  { eli: "UN/ICJ-STATUTE", name: "Statutu MTS", short: [], words: pattern("statut\\p{L}*\\s+(?:MTS|międzynarodowego\\s+trybunału\\s+sprawiedliwości)") }
];

const SHORT = new Map(TREATIES.flatMap((treaty) => treaty.short.map((name) => [name, treaty] as const)));
/** The UN Charter is promulgated with the Statute of the International Court of Justice: one address, two numberings. */
const TWO_NUMBERINGS = /^kart\p{L}*\s+(?:NZ|ONZ|narodów\s+zjednoczonych)(?![\p{L}\d])/iu;

/** The agreement named at the very start of `text` with the words that name it; null when none is. */
export function treatyAt(text: string): { treaty: TreatyName; written: string } | null {
  const lead = /^\s*/u.exec(text)![0].length;
  const own = text.slice(lead);
  const word = /^\p{L}+(?![\p{L}\d])/u.exec(own)?.[0];
  const known = word ? SHORT.get(word) : undefined;
  if (known) return { treaty: known, written: text.slice(0, lead + word!.length) };
  // Cheap test first: this runs after every article of an answer.
  if (!/^(?:artykuł|projekt|deklaracj|konwencj|statut|rzymsk|międzynarodow|europejsk|ramow|układ|traktat|porozumieni|protok)/iu.test(own)) return null;
  for (const treaty of TREATIES) {
    const found = treaty.words.exec(own);
    if (found) return { treaty, written: text.slice(0, lead + found[0].length) };
  }
  return null;
}

const TREATY_ELIS = new Set(TREATIES.map((treaty) => treaty.eli));
export const isTreatyEli = (eli: string): boolean => TREATY_ELIS.has(eli);

/** The ELI address of the agreement a name stands for ("KWPT", "Konwencja o prawach dziecka"). */
export function treatyByName(name: string): TreatyName | null {
  return treatyAt(name.trim())?.treaty ?? null;
}

/** Whether the name covers agreements whose articles cannot be told apart in the promulgated text. */
export function treatyWithTwoNumberings(name: string): boolean {
  return TWO_NUMBERINGS.test(name.trim());
}

const RENUMBERED = new Map(TREATIES.filter((treaty) => treaty.upTo).map((treaty) => [treaty.eli, treaty.upTo!] as const));

/** Whether the promulgated text of this act still numbers the article as it is cited today. */
export function treatyArticleKept(eli: string, claim: string): boolean {
  const upTo = RENUMBERED.get(eli);
  if (!upTo) return true;
  const number = Number(/art(?:ykuł\p{L}*|\.)\s*(\d+)/iu.exec(claim)?.[1] ?? NaN);
  return Number.isFinite(number) && number <= upTo;
}

/** What to say with the text of an agreement whose later articles a protocol replaced; null for any other act. */
export function replacedTreatyText(eli: string): string | null {
  const upTo = RENUMBERED.get(eli);
  return upTo
    ? `tekst ogłoszony w 1993 r.: Protokół nr 11 (Dz.U. 1998 nr 147 poz. 962) zastąpił przepisy od art. ${upTo + 1}, dziś mają one inną numerację i treść (np. warunki skargi to art. 34 i 35); z tej kopii korzystaj tylko z art. 1–${upTo}`
    : null;
}

/**
 * The agreement cited by the words after an article, also one closing the enumeration ("art. 31 i art. 32 KWPT"),
 * after the rest of its own units ("lit. c", "ust. 1 i 2").
 */
export function treatyAfter(after: string): TreatyName | null {
  for (const segment of after.split(NEXT_ARTICLE)) {
    const own = segment.replace(MARK, "").replace(REST_OF_UNIT, "");
    if (/^\s*(?:,|i|oraz|lub|albo|a także|w\s+zw\.?\s+z|w\s+związku\s+z|[–-])?\s*$/u.test(own)) continue;
    return treatyAt(own)?.treaty ?? null;
  }
  return null;
}

const NEXT_ARTICLE = /(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d+[\p{L}]?(?:[\^⁰¹²³⁴⁵⁶⁷⁸⁹]+\d*)?/iu;
const MARK = /^\s*(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]/u;
const REST_OF_UNIT = /^(?:\s*(?:,|i|oraz|lub|albo|[–-])?\s*(?:(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?![\p{L}\d])|\d+[a-z]?(?![\p{L}\d.])))*/u;

/**
 * An abbreviation set before what it stands for: "„SR” oznacza …", "SR – …", "SR = …", "SR: …", "| SR | …" (a table read
 * from the screen has tabs). A dash needs a space on each side, a colon one after it.
 */
export const ABBREVIATION_FIRST =
  /(?<![\p{L}\d./-])[„"“*_]*(\p{Lu}[\p{L}]{0,6}\p{Lu}\d?)[”"“*_]*(?:\s+(?:oznacza|to)\s+|\s+[–—-]\s+|\s*=\s*|:\s+|[ ]*[|\t][ ]*)[„"“*_]*(?=[\p{L}])/gu;

/**
 * Abbreviations a text gives an agreement itself: "Statut Rzymski (SR)", "Układ o przestrzeni kosmicznej z 1967 r.
 * (dalej: OST)", "Konwencja o prawie morza, dalej: KPM", and the other way round, in a sentence, a list or a table of
 * abbreviations: "„SR” oznacza Statut Rzymski", "OST – Układ o przestrzeni kosmicznej", "| RA | Umowa o ratowaniu … |"
 * (an answer on international criminal law cited 38 articles of "SR", none of them read; own case set 2026-12-31). One
 * given to two agreements names neither.
 */
export function definedTreatyAbbreviations(text: string): Map<string, TreatyName> {
  const found = new Map<string, Set<TreatyName>>();
  for (const start of text.matchAll(/(?<![\p{L}])(?:projekt|artykułó|deklaracj|konwencj|statut|rzymsk|międzynarodow|europejsk|ramow|układ|traktat|porozumieni|protok)/giu)) {
    const named = treatyAt(text.slice(start.index, start.index + 260));
    if (!named) continue;
    const rest = text.slice(start.index + named.written.length, start.index + named.written.length + 160);
    const short = /^[^().;:|\n]{0,90}?\s*(?:\((?:[^()\n]{0,60}[;,]\s*)?(?:dalej\s*(?:jako|zwan\p{L}*)?\s*[:–-]?\s*)?|,?\s*[–-]?\s*dalej\s*(?:jako|zwan\p{L}*)?\s*[:–-]?\s*)[„"“]?(\p{Lu}{2,8})(?![\p{L}\d])/u.exec(rest)?.[1];
    if (short) found.set(short, (found.get(short) ?? new Set()).add(named.treaty));
  }
  for (const start of text.matchAll(ABBREVIATION_FIRST)) {
    const named = treatyAt(text.slice(start.index + start[0].length, start.index + start[0].length + 260));
    if (named) found.set(start[1]!, (found.get(start[1]!) ?? new Set()).add(named.treaty));
  }
  return new Map([...found].filter(([, treaties]) => treaties.size === 1).map(([short, treaties]) => [short, [...treaties][0]!]));
}
