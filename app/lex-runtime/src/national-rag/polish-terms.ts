/**
 * Polish legal terms in the words of the statutes of Rwanda. A small local model translated "gwałt" as genocide, "pensja"
 * as pension and "wznowienie" as appeal (2026-12-24), and the search went to another matter. The key is the beginning of
 * a word, or of several in a row, without diacritics ("$": the whole word); the longer key wins where it stands.
 */
const TERMS: ReadonlyArray<[polish: string, english: string]> = [
  // labour
  ["okres wypowiedzeni", "notice period"], ["wypowiedzeni", "notice of termination"], ["wypowiada umow", "termination of contract"], ["zwolni", "dismissal"], ["zwolnien z podat", "tax exemption"], ["zwolnien od podat", "tax exemption"], ["dyscyplinar", "gross misconduct"],
  ["odpraw", "terminal benefits"], ["okres prob", "probation period"], ["umow o prace", "employment contract"], ["pracodawc", "employer"], ["pracowni", "employee"], ["pensj", "salary"], ["wynagrodzen", "remuneration / salary"], ["wyplat", "payment of salary"],
  ["nadgodzin", "overtime"], ["godzin nadliczbow", "overtime"], ["czas pracy", "working hours"], ["urlop macierzynsk", "maternity leave"], ["urlop ojcowsk", "paternity leave"], ["urlop wypoczynk", "annual leave"], ["urlop", "leave"], ["zwolnienie lekarsk", "sick leave"],
  ["wypad przy prac", "occupational accident"], ["zwiaz zawodow", "trade union"], ["uklad zbiorow", "collective agreement"], ["inspe prac", "labour inspector"], ["strajk", "strike"], ["mobbing", "harassment"], ["emerytur", "pension"], ["urzedni", "public servant"], ["sluzb cywiln", "public service"],
  // civil procedure
  ["pozew", "claim / statement of claim"], ["pozw", "claim / defendant"], ["odpowied na pozew", "defence submissions / statement of defence"], ["pozwan", "defendant"], ["powodk", "plaintiff"], ["powoda$", "plaintiff"], ["powodowi$", "plaintiff"], ["jakich powod", "grounds"], ["jakich przyczyn", "grounds"], ["apelacj", "appeal"], ["zazaleni", "appeal"], ["kasacj", "second appeal"], ["skarg o wznowieni", "application for review"],
  ["wznowieni", "application for review"], ["wyrok zaoczn", "judgment by default"], ["sprzeciw od wyroku zaoczn", "opposition"], ["sprzeciw", "opposition"], ["zabezpieczeni", "provisional measures"], ["egzekucj", "execution"], ["komorni", "court bailiff"], ["tytul wykonawcz", "enforcement order"],
  ["drobn roszczen", "small claims"], ["koszt sadow", "court fees"], ["oplat sadow", "court fees"], ["wlasciwosc sad", "jurisdiction of courts"], ["sad wlasciw", "competent court"], ["wlasciw sad", "competent court"], ["biegl", "expert"], ["swiadk", "witness"], ["swiadek", "witness"], ["swiadczen", "benefits"], ["dowod", "evidence"], ["ciezar dowod", "burden of proof"], ["mediacj", "mediation"],
  ["sad polubown", "arbitral tribunal"], ["wyrok sad polubown", "arbitral award"], ["arbitraz", "arbitration"], ["uchyl", "setting aside / annulment"], ["przedawni", "prescription"], ["termin", "time limit"], ["wyrok", "judgment"], ["postanowieni", "court order"], ["doreczeni", "service of documents"], ["skarg", "complaint"],
  // criminal
  ["gwalt", "rape"], ["zgwalc", "rape"], ["molestowan", "sexual harassment"], ["pedofil", "child defilement"], ["kradziez z wlaman", "theft / breaking"], ["kradziez", "theft"], ["ukrad", "theft"], ["rozboj", "theft with violence / robbery"], ["zabojstw", "murder"], ["nieumyslne spowodowanie smierc", "unintentional / homicide"], ["pobici", "assault or battery"], ["uszkodzeni cial", "bodily injury"],
  ["oszust", "fraud"], ["przywlaszczen", "breach of trust / embezzlement"], ["podrobi", "forgery"], ["falszow", "forgery"], ["falszerstw", "forgery"], ["lapow", "corruption"], ["korupcj", "corruption"], ["bigami", "bigamy"], ["cudzoloz", "adultery"], ["znecan", "harassment / cruel treatment"], ["zniewag", "insult"], ["znieslawi", "defamation"], ["grozb", "threats"],
  ["pranie pieniedz", "money laundering"], ["narkoty", "narcotic drugs"], ["handel ludz", "human trafficking"], ["ludobojstw", "genocide"], ["aborcj", "abortion"], ["porwani", "kidnapping"], ["usilowan", "attempt"], ["obron konieczn", "self-defence"], ["recydyw", "recidivism"], ["zawieszeni", "suspension of penalty"], ["pozbawieni wolnosci", "imprisonment"], ["wiezieni", "imprisonment"],
  ["grzywn", "fine"], ["tymczasow aresztowan", "provisional detention"], ["areszt", "provisional detention"], ["zatrzymani", "arrest"], ["kaucj", "bail"], ["poreczen", "bail"], ["oskarzon", "accused"], ["podejrzan", "suspect"], ["pokrzywdzon", "victim"], ["prokurator", "public prosecutor"], ["uniewinni", "acquittal"], ["nieletni", "minor"], ["warunkow zwolnien", "conditional release"], ["zatarci", "rehabilitation"], ["majatek ktorego pochodzeni", "illicit enrichment"], ["nieujawnion majat", "illicit enrichment"], ["nie da wyjasni", "illicit enrichment"],
  // family, succession, land
  ["rozwod", "divorce"], ["separacj", "separation"], ["malzen", "marriage"], ["malzon", "spouse"], ["zareczyn", "engagement"], ["wspolnot majatkow", "community of property"], ["rozdzielnosc majatkow", "separation of property"], ["ustroj majatkow", "matrimonial regime"], ["alimen", "maintenance / alimony"], ["wladz rodziciel", "parental authority"], ["ojcostw", "paternity"], ["ojciec", "father / paternity"], ["ojcu$", "father / paternity"], ["jakiego wiek", "age"], ["ilu lat$", "minimum age"], ["slub", "marriage"],
  ["przysposobi", "adoption"], ["adopcj", "adoption"], ["opiekun", "guardian"], ["ubezwlasnowoln", "incapacity"], ["pelnoletn", "age of majority"], ["nazwisk", "name"], ["spad", "succession / inheritance"], ["testament", "will"], ["zachow", "reserved portion"], ["dziedzicz", "succession"], ["darowizn", "donation"], ["grunt", "land"], ["dzialk", "plot of land"], ["dzierzaw", "lease"], ["wywlaszcz", "expropriation"], ["sluzebnosc", "easement"], ["hipotek", "mortgage"], ["ksieg wieczyst", "land register"], ["cudzoziem", "foreigner"],
  // obligations, companies, tax, public law
  ["umow najmu$", "lease contract"], ["najem", "lease"], ["najmu$", "lease"], ["umow", "contract"], ["wad oswiadczen", "consent"], ["podstep", "fraud / misrepresentation"], ["wprowadz w blad", "misrepresentation"], ["odszkodowan", "damages / compensation"], ["zadoscuczyni", "moral damages"], ["odsetk", "interest"], ["kar umown", "damages"], ["rekojmi", "warranty"], ["gwarancj", "guarantee period / warranty"], ["poreczyciel", "surety"], ["zastaw", "pledge / security interest"], ["dluzni", "debtor"], ["wierzyciel", "creditor"],
  ["spolk", "company"], ["spolek$", "company"], ["spolce$", "company"], ["wspolni", "shareholder"], ["udzialow", "shareholder"], ["zarzad$", "board of directors"], ["zarzadu$", "board of directors"], ["upadlosc", "insolvency / bankruptcy"], ["likwidacj", "liquidation"], ["restrukturyzacj", "reorganisation"], ["znak towar", "trademark"], ["patent", "patent"], ["praw autorsk", "copyright"], ["konsument", "consumer"], ["konkurencj", "competition"], ["podat dochodow", "income tax"], ["podat od wartosc dodan", "value added tax"], ["vat", "value added tax"], ["podat", "tax"], ["clo$", "customs duty"], ["cla$", "customs duty"], ["celn", "customs"], ["akcyz", "excise duty"], ["zamowien publiczn", "public procurement"], ["przetarg", "tender"],
  ["dan osobow", "personal data"], ["naruszeni ochron dan", "personal data breach"], ["administrator dan", "data controller"], ["decyzj administracyjn", "administrative decision"], ["odwolani", "appeal"], ["bezczynnosc", "failure to respond"], ["konstytucj", "Constitution"], ["obywatelstw", "nationality"], ["zezwoleni na prac", "work permit"], ["wiza$", "visa"], ["wize$", "visa"], ["wizy$", "visa"], ["prawo jazd", "driving licence"], ["ubezpieczen", "insurance"], ["komitet abunzi", "mediation committee / Abunzi"], ["adwokat", "advocate"], ["notariusz", "notary"]
];

/**
 * Everyday English words the statutes of Rwanda do not use, or hardly, and the ones they do ("civil servant" stands in a
 * handful of texts, "public servant" in hundreds; counted in the acts held 2026-12-24). Keys as above.
 */
const EVERYDAY: ReadonlyArray<[everyday: string, statute: string]> = [
  ["civil servant", "public servant"], ["government employee", "public servant"], ["government worker", "public servant"], ["boss", "employer"], ["sacked$", "dismissal"], ["fired$", "dismissal"], ["laid off$", "dismissal"],
  ["landlord", "lessor"], ["jail", "imprisonment"], ["pretrial detention", "provisional detention"], ["stole$", "theft"], ["stolen$", "theft"], ["steal", "theft"], ["bribe", "corruption"], ["slander", "defamation"], ["fake", "forgery"], ["drunk$", "drunkenness / influence of alcohol"],
  ["inherit", "succession"], ["prenup", "matrimonial regime"], ["child support", "maintenance"], ["warranty", "guarantee period / warranty"], ["guarantee$", "guarantee period / security"]
];

const plain = (text: string): string => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ł/gu, "l");
const patterns = (terms: ReadonlyArray<[string, string]>) => terms.map(([polish, english]) => ({ english, words: polish.split(" ").length, pattern: new RegExp(`(?<![a-z])${polish.split(" ").map((word) => word.endsWith("$") ? `${word.slice(0, -1)}(?![a-z])` : `${word}[a-z]*`).join("\\s+(?:(?:od|z|w|o|na|sie|przy)\\s+)?")}`, "gu") }))
  .sort((a, b) => b.words - a.words || b.pattern.source.length - a.pattern.source.length);
const POLISH = patterns(TERMS), ENGLISH = patterns(EVERYDAY);

/** "gwalt = rape", for the terms of a question in Polish, in its order. */
export const polishGlossary = (question: string): string[] => glossaryBy(POLISH, question);
/** "civil servant = public servant", for the everyday words of a question in English. */
export const everydayEnglish = (question: string): string[] => glossaryBy(ENGLISH, question);
function glossaryBy(from: typeof POLISH, question: string): string[] {
  let text = plain(question);
  const found: Array<{ at: number; line: string }> = [];
  for (const { english, pattern } of from) {
    text = text.replace(pattern, (words, at: number) => {
      found.push({ at, line: `${words} = ${english}` });
      return " ".repeat(words.length);
    });
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map(({ line }) => line))].slice(0, 20);
}
export const polishTermList = (): string[] => TERMS.flatMap(([, english]) => english.split(" / "));

/**
 * The statute's own terms go to the search as well, not only to the translator. Measured 2026-12-24 on 44 questions in
 * Polish with a local 12B model, the right article among the first 1/4/8/14: without 21/30/32/34, with 25/34/38/41.
 */
export const withGlossary = (words: { question: string; terms: string } | null, glossary: readonly string[]): { question: string; terms: string } | null =>
  words && glossary.length ? { ...words, terms: [...glossary.map((line) => line.slice(line.indexOf(" = ") + 3).split(" / ")[0]!), words.terms].filter(Boolean).join(", ") } : words;
