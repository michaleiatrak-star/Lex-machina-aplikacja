// The formal requirements of every letter: to a court, a prosecutor, a bailiff, an office, and an employer's notice. The skills hold the matrix (JUR:wymogi-formalne-pism § 2a), but
// nobody checked that a draft followed it: a counsel's entry into a case went out without the counsel's address and list
// number and without the minor's address (lawyer's report 2026-12-29). Read from the draft itself, no model round.
// Wording: k.p.c. art. 126 § 2-3 (Dz.U. 2026 poz. 468), art. 187 § 1, p.p.s.a. art. 46 § 2 (2026 poz. 143),
// k.p.k. art. 119 § 1 (2026 poz. 490 and 1600); appeals: k.p.c. art. 368, 394 § 3, 398⁴, 480³ § 2, 344 § 2, 477¹⁰, 767 § 3,
// 797, p.p.s.a. art. 57, 176, 194 § 3, k.p.k. art. 427; offices: k.p.a. art. 63 § 2-3 and 128 (2025 poz. 1691), Ordynacja
// podatkowa art. 168 § 2-3 and 222 (2026 poz. 622); k.p. art. 30 § 4-5 (2026 poz. 1245) - ELI, 2026-12-29.

export type Procedure = "KPC" | "PPSA" | "KPK" | "KPA" | "OP" | "KP";
/** INITIATING opens the case, ENTRY is the first letter of a party or its counsel in a pending one, LATER any further, OTHER goes to no court. */
export type LetterStage = "INITIATING" | "ENTRY" | "LATER" | "OTHER";
export type MissingDatum = { datum: string; basis: string };
export type LetterFormalities = { procedure: Procedure; stage: LetterStage; missing: MissingDatum[]; excess: string[] };

const COURT_LINE = /^(?:do\s+)?(?:prześwietn\p{L}*\s+)?(?:Sąd(?:u|em)?\s+(?:Rejonow|Okręgow|Apelacyjn|Najwyższ)|(?:Wojewódzki(?:ego)?|Naczeln(?:y|ego))\s+Sąd(?:u)?\s+Administracyjn|\[?Sąd\s+(?:do\s+ustalenia|do\s+sprawdzenia|właściwy)|(?:⬛\s*)?\[(?:UZUPEŁNIJ:?\s*)?(?:oznaczenie\s+)?sąd)/iu;
const PROSECUTOR_LINE = /^(?:do\s+)?(?:Prokuratur\p{L}*\s+(?:Rejonow|Okręgow|Regionaln|Krajow)|(?:Komend|Komisariat)\p{L}*\s+(?:\p{L}+\s+){0,2}Policji)/iu;
const BAILIFF_LINE = /^(?:do\s+)?Komornik\p{L}*\s+Sądow/iu;
const TAX_LINE = /^(?:do\s+)?(?:(?:Naczelnik\p{L}*\s+)?(?:\p{L}+\s+){0,3}Urz[ęą]d\p{L}*\s+(?:Celno-)?Skarbow|Dyrektor\p{L}*\s+Izby\s+Administracji\s+Skarbowej)/iu;
const OFFICE_LINE = /^(?:do\s+)?(?:Urz[ąę]d\p{L}*\s+\p{Lu}|Wójt|Burmistrz|Prezydent\p{L}*\s+(?:Miasta|m\.)|Starost|Wojewod|Marszał\p{L}+\s+Województwa|Samorządow\p{L}+\s+Kolegi|(?:Powiatow|Wojewódzk|Główn|Państwow)\p{L}+\s+(?:\p{L}+\s+){0,2}(?:Inspektor|Konserwator|Lekarz|Urz[ąę]d)|Minister|(?:Miejsk|Gminn|Powiatow)\p{L}+\s+(?:Ośrod|Centrum\s+Pomocy)|Zakład\p{L}*\s+Ubezpieczeń\s+Społecznych|Dyrektor\p{L}*\s+Oddziału\s+(?:ZUS|Zakładu\s+Ubezpieczeń)|Prezes\p{L}*\s+(?:Urzędu|Zakładu\s+Ubezpieczeń|Kasy\s+Rolniczego))/iu;
// Requests with their own, shorter list: no address or signature is asked for.
const OWN_RULES = /informacj\p{L}*\s+publiczn|(?<!\p{L})RODO(?!\p{L})|rozporządzeni\p{L}*\s+(?:\(UE\)\s+)?2016\/679/iu;
const FOREIGN = /(?<!\p{L})(?:Rwand|Kigali)/iu;
// Where the letter ends: the application's and the skills' notes under it.
export const AFTER_LETTER = /^(?:⚠️?\uFE0F?\s*Kontrola\s+aplikacji|⚖️|(?:CN|OŚ|WYJ|REM|SPP)-GATE|uwagi(?:\s+\p{L}+){0,3}\s*(?:\([^)]{1,60}\))?\s*:?$|dane\s+do\s+uzupełnienia|co\s+dalej|część\s+robocza|przed\s+(?:złożeniem|wysłaniem)|ślad\s+routingu|raport\s|weryfikacja\s*:?$|do\s+uzupełnienia)/iu;

const ROLE = "(?:Powód(?:ka)?|Pozwan[ya]|Wnioskodaw(?:ca|czyni|cy)|Uczestni(?:k|czka|cy|czki)(?:\\s+postępowania)?|Skarżąc[ya]|Małoletni[a]?|Wierzyciel(?:ka)?|Dłużni(?:k|czka)|Interwenient(?:ka)?(?:\\s+(?:uboczn|główn)\\p{L}*)?|Pokrzywdzon[ya]|Podejrzan[ya]|Oskarżon[ya]|Oskarżyciel(?:ka)?(?:\\s+\\p{L}+)?|Zawiadamiając[ya]|Zawiadomiciel|Organ(?:\\s+administracji)?|Strona\\s+skarżąca|Zainteresowan[ya]|Odwołując[ya](?:\\s+się)?|Ubezpieczon[ya]|Dziecko)";
const COUNSEL = "(?:adw\\.|adwokat(?:a|em)?(?!\\p{L})|r\\.\\s?pr\\.|radc(?:a|ę|y|ą)\\s+prawn\\p{L}+|rzeczni(?:k|ka|kiem)\\s+patentow\\p{L}+|pełnomocni(?:k|ka|czka|czkę|kiem)(?!\\p{L})(?:\\s+(?:procesow|z\\s+urzędu)\\p{L}*)?|obroń(?:ca|cę|cy|czyni)(?!\\p{L}))";
const GUARDIAN = "(?:przedstawiciel\\p{L}*\\s+ustawow\\p{L}+|matk[aięą](?!\\p{L})|ojc(?:a|iec|em)(?!\\p{L})|ojciec|rodzic\\p{L}*|opiekun\\p{L}*|kurator\\p{L}*)";
/** A label at the start of a line, or behind "reprezentowany przez" / "działający przez" anywhere in it. */
const MARK = new RegExp(
  `(?:^[ \\t(–-]*(?:\\d+[.)]\\s*)?(?<role>${ROLE})(?:\\s*(?:\\([^)\\n]{0,40}\\)|\\d))?(?=\\s*(?::|$|[-–,]|\\s\\p{Lu}|\\s\\[|\\s⬛)))|(?<represented>(?:reprezentowan\\p{L}*|zastępowan\\p{L}*|działając\\p{L}*)\\s+przez)|(?:^[ \\t(–-]*(?<counsel>${COUNSEL}))|(?:^[ \\t(–-]*(?<guardian>${GUARDIAN})\\s*(?:[^:\\n]{0,30}):)`,
  "gimu"
);

const FIELD = "(?:⬛|\\[(?!(?:LM)?PII:)[^\\]\\n]*";
export const ADDRESS = new RegExp(
  `(?<!\\d)\\d{2}-\\d{3}(?!\\d)|\\[(?:LM)?PII:(?:[A-Z]\\d+:)?ADDRESS|(?<!\\p{L})(?:ul|al|pl|os)\\.\\s*[\\p{Lu}\\d]|(?<!\\p{L})(?:zam(?:\\.|ieszka\\p{L}*)|adres)[^\\n]{0,40}(?:⬛|\\[)|${FIELD}(?:adres|zamieszkani|siedzib|ulica|kod\\s+poczt))`,
  "iu"
);
const SHARED_ADDRESS = /(?:adres\p{L}*\s+(?:j\.\s?w\.|jak\s+(?:wyżej|matk|ojc|przedstawiciel))|(?<!\p{L})(?:j\.\s?w\.|tamże)|pod\s+tym\s+samym\s+adresem|(?:wspólnie|wraz)\s+z\s+(?:matk|ojc|rodzic|przedstawiciel|opiekun)|zam\p{L}*\.?\s+(?:przy|z)\s+(?:matc|ojc|rodzic))/iu;
const IN_FILES = /adres[^.\n]{0,40}(?:w\s+aktach|znan\p{L}*\s+sądowi)/iu;
const IDENTIFIER = /(?<!\p{L})(?:PESEL|NIP|KRS|REGON)(?!\p{L})|numer\s+(?:w\s+(?:rejestrze|ewidencji)|wpisu\s+do\s+rejestru)/iu;
const PERSONAL_ID = /(?<!\p{L})PESEL(?!\p{L})/iu;
const LIST_NUMBER = /(?:\[(?:LM)?PII:(?:[A-Z]\d+:)?BAR_NUMBER|(?:nr|numer\p{L}*)\s+(?:wpisu|na\s+liście|legitymacji)|wpisan\p{L}*\s+na\s+list[ęy][^\n]{0,80}(?:\d|⬛|\[)|list[ayę]\s+(?:adwokat|radc|rzecznik)[^\n]{0,60}(?:\d|⬛|\[)|(?<!\p{L})[A-Z]{2,4}[-/](?:Adw|[A-Z]{1,2})[-/.]\d+|(?<!\p{L})[A-Z]{2}-\d{2,6}(?!\d))/iu;
const LICENSED = /(?<!\p{L})(?:adw\.|adwoka\p{L}*|r\.\s?pr\.|rad(?:c|ż)\p{L}*\s+prawn\p{L}*|rzeczni\p{L}*\s+patentow\p{L}*)/iu;
const ACTS_AS_COUNSEL = /(?:(?:działając|występując)\s+(?:\p{L}+\s+){0,3}(?:w\s+imieniu|jako\s+(?:pełnomocni|obroń))|pełnomocni\p{L}*\s+(?:powod|powód|pozwan|wnioskodaw|uczestni|skarżąc|małoletni|stron)|jako\s+(?:pełnomocni|obroń)|na\s+podstawie\s+(?:\p{L}+\s+)?(?:pełnomocnictw|upoważnieni))/iu;
const CASE_NUMBER = /(?:sygn\p{L}*\.?\s*(?:akt)?|(?<!\p{L})akt\s+spraw)\s*:?\s*(?:⬛|\[|[IVXLC\d]|\p{Lu})/iu;
const AMOUNT = /\d\s*(?:zł|PLN|EUR|euro)/iu;

const ACTS_FOR_SELF = /(?:działa\p{L}*|występuj\p{L}*|wnos\p{L}*)\s+(?:w\s+)?(?:imieniu\s+(?:własnym|swoim)|własnym\s+imieniu|swoim\s+imieniu|osobiście|bez\s+pełnomocnika|samodzielnie)/iu;
// The letters by which the other side of the claim answers it.
const ANSWER_TITLE = /(?:(?:sprzeciw|zarzuty)\s+od\s+nakazu|sprzeciw\s+od\s+wyroku\s+zaoczn|odpowied\p{L}*\s+na\s+(?:\p{L}+\s+)?(?:pozew|poz|wniosek))(?!\p{L}*\s+wzajemn)/iu;
const CLAIMANT = /^(?:powód|powod|wnioskodaw|wierzyciel)/iu;
const ENTRY_TITLE = /(?:zgłoszeni\p{L}*|zawiadomieni\p{L}*\s+o\s+(?:udzieleniu|ustanowieniu)|wstąpieni\p{L}*|przystąpieni\p{L}*|interwencj\p{L}*|(?:sprzeciw|zarzuty)\s+od\s+nakazu|sprzeciw\s+od\s+wyroku\s+zaoczn|odpowied\p{L}*\s+na\s+(?:\p{L}+\s+)?(?:pozew|poz|wniosek|skargę(?!\s+kasac|\s+apel)))/iu;
const LATER_TITLE = /(?:apelacj|zażaleni|skarg\p{L}*\s+kasacyjn|replik|przygotowawcz|dowodow|uzasadnieni|sprostowani|uzupełnieni|wypowiedzeni|cofnięci|odroczeni)/iu;
const CRIME_REPORT = /zawiadomieni\p{L}*\s+o\s+(?:\p{L}+\s+){0,4}(?:przestęp|popełnieni|wykroczeni)|wnios\p{L}*\s+o\s+ściganie|(?:prywatny|subsydiarny)\s+akt\s+oskarżenia/iu;

type Letter = { above: string; header: string; title: string; body: string; whole: string; court: string };

// "________" is a place to sign or to fill in, not two marks of bold.
export const plain = (line: string): string => line.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?)/u, "").replace(/\*\*|(?<!_)__(?!_)/gu, "").replace(/<br\s*\/?>|&nbsp;/giu, " ").replace(/^\s*\|\s*|\s*\|\s*$/gu, "").trim();
export function capitals(line: string): boolean {
  const letters = [...line.replace(/\[[^\]]*\]/gu, "")].filter((char) => /\p{L}/u.test(char));
  return letters.length >= 5 && line.length <= 200 && letters.filter((char) => char === char.toLocaleUpperCase("pl")).length / letters.length >= 0.85;
}
const TITLE_WORD = /^(?:pozew|wnios(?:ek|ki)(?!\p{L})|skarg|apelacj|zażaleni|odpowied|sprzeciw|zarzuty\s+(?:\p{L}+\s+)?od(?!\p{L})|zgłoszeni|zawiadomieni|pismo|przystąpieni|wstąpieni|interwencj|replik|akt\s+oskarżenia|prywatny|subsydiarny|upoważnieni|cofnięci|uzupełnieni|oświadczeni|odwołani|ponagleni|podanie|wyjaśnieni|zastrzeżeni)/iu;

/** The letter to a court, a prosecutor, a bailiff or an office in a text (an answer or a file): its header, title and body; null for any other text. */
function letterTo(text: string, addressee: (line: string) => boolean): Letter | null {
  const source = text.replace(/\r\n?/gu, "\n").split("\n");
  const lines = source.map(plain);
  for (let at = 0; at < lines.length; at += 1) {
    if (!/^[\p{Lu}⬛[]/u.test(lines[at]!) && !/^do\s*:?\s+\p{Lu}/u.test(lines[at]!)) continue;
    if (/[;,]$/u.test(lines[at]!) || lines[at]!.length > 160 || !addressee(lines[at]!.replace(/^(?:do|adresat)\s*:\s*/iu, ""))) continue;
    const titleAt = lines.findIndex((line, index) => index > at && index <= at + 60 && /^\p{Lu}/u.test(line) && TITLE_WORD.test(line) && (capitals(line) || (line.length <= 120 && !/[.;:]$/u.test(line.replace(/\sr\.$/u, "")))));
    if (titleAt < 0) continue;
    // The head of a letter is an addressee and data, not prose, a list or a table: an answer that explains the way is no letter.
    const raw = source.slice(at, titleAt);
    if (raw.some((line) => /^\s*(?:[-*•]\s|\||```)/u.test(line) || line.length > 220 || /\p{Ll}{3,}\.\s+\p{Lu}\p{Ll}+\s+\p{Ll}/u.test(line)) || /[→=|]|\s[–—-]\s\p{Ll}/u.test(source[at]!)) continue;
    const end = lines.findIndex((line, index) => index > titleAt && AFTER_LETTER.test(line));
    const last = end < 0 ? lines.length : end;
    // The court's own lines, with its address, up to a blank line or the first party.
    let from = at + 1;
    while (from < titleAt && lines[from] !== "" && !new RegExp(MARK.source, "iu").test(lines[from]!)) from += 1;
    // The sender's lines above the court: a counsel's letterhead stands there.
    const above = lines.slice(Math.max(0, at - 24), at).filter((line) => line.length <= 120);
    // The parties may stand above the court (a complaint: "Skarżący: …", then the court).
    const partiesAbove = new RegExp(`^[ \\t]*${ROLE}(?:\\s+postępowania)?\\s*:`, "imu").test(above.join("\n"));
    return {
      above: above.join("\n"),
      court: lines.slice(at, from).join("\n"),
      header: [...(partiesAbove ? above : []), ...lines.slice(from, titleAt)].join("\n"),
      title: lines.slice(titleAt, titleAt + 3).join(" "),
      body: lines.slice(titleAt + 1, last).join("\n"),
      whole: [...above, ...lines.slice(at, last)].join("\n")
    };
  }
  return null;
}

type Segment = { kind: "PARTY" | "GUARDIAN" | "COUNSEL"; label: string; text: string };

/** The parties, their guardians and counsel in the header, each with its own lines. */
function segments(header: string): Segment[] {
  const marks = [...header.matchAll(MARK)];
  const out: Segment[] = [];
  marks.forEach((mark, index) => {
    const text = header.slice(mark.index, marks[index + 1]?.index ?? header.length);
    const groups = mark.groups ?? {};
    let kind: Segment["kind"] = "PARTY";
    let label = (groups.role ?? "").trim();
    if (groups.counsel) kind = "COUNSEL";
    else if (groups.guardian) kind = "GUARDIAN";
    else if (groups.represented) {
      kind = new RegExp(COUNSEL, "iu").test(text.slice(0, 160)) ? "COUNSEL" : "GUARDIAN";
      // "reprezentowana przez:" alone on its line: the counsel or the guardian is the next mark.
      if (/przez\s*:?\s*$/iu.test(text)) return;
    }
    const previous = out.at(-1);
    // "Pełnomocnik:" over "adw. …", "Uczestniczka:" over "małoletnia …": one person, not two.
    if (previous && previous.kind === kind && (kind !== "PARTY" || /^małoletni|^dziecko/iu.test(label)) && previous.text.trim().length <= previous.label.length + 45 && !ADDRESS.test(previous.text)) {
      previous.text += text;
      return;
    }
    if (!label) label = kind === "COUNSEL" ? "pełnomocnik" : "przedstawiciel ustawowy";
    out.push({ kind, label, text });
  });
  return out;
}

/** Whether the counsel at `index` stands under the claimant, or is named as the claimant's, in the defendant's own letter. */
function opponentsCounsel(letter: Letter, parts: readonly Segment[], index: number): boolean {
  if (!ANSWER_TITLE.test(letter.title)) return false;
  const named = /pełnomocni\p{L}*\s+(powod|powód|pozwan|wnioskodaw|uczestni|wierzyciel|dłużni)/iu.exec(parts[index]!.text.slice(0, 160))?.[1];
  const party = named ?? parts.slice(0, index).reverse().find((part) => part.kind === "PARTY")?.label ?? "";
  return CLAIMANT.test(party.trim());
}

/** A place to sign, or a name standing alone, at the end of the letter or right above its attachments. */
export function signed(body: string): boolean {
  const lines = body.split("\n").filter((line) => line !== "");
  const attachments = lines.findIndex((line) => ATTACHMENT_LIST.test(line));
  const ends = [...lines.slice(-14), ...(attachments < 0 ? [] : lines.slice(Math.max(0, attachments - 14), attachments))];
  return ends.some((line) => /podpis|\.{5,}|…{2,}|_{4,}|⬛|\[[^\]]*(?:imię|nazwisk|PERSON)/iu.test(line) || /^(?:adw(?:\.|okat)|r\.\s?pr\.|radca)\s/iu.test(line) || (line.length <= 60 && /^(?:\p{Lu}[\p{L}-]+\s+){1,3}\p{Lu}[\p{L}-]+,?$/u.test(line)));
}
const ATTACHMENT_LIST = /^(?:\d+[.)]\s*)?(?:(?:wykaz|lista|spis)\s+)?załącznik\p{L}*(?:\s+do\s+[^:]{0,40})?\s*(?::|$|\d|\()|^w\s+załączeniu\s*:/imu;
const ATTACHED = /(?<!\p{L})(?:w\s+załączeniu|załączam|dołączam)(?!\p{L})|(?<!\p{L})zał(?:\.|ącznik\p{L}*)\s*(?:nr\s*)?\d/iu;
const EXTENT = /w\s+(?:całości|części)|w\s+zakresie|(?<!\p{L})(?:pkt|punk(?:t|cie|tu|tach|ty))\s*(?:\d|[IVX])/iu;
const CHANGE = /zmian|zmien|uchyl|umorz|uniewinn|stwierdz|oddaleni|odrzuceni|przyzna|dokonani/iu;
const ASKS = /wnosz|wnios|prosz|żąda|zwraca(?:m|my)\s+się|domaga|odwołuj|nie\s+zgadza|składa(?:m|my)|zaskarża/iu;
const challenged = (what: string): RegExp => new RegExp(`(?:${what})\\p{L}*[^\\n]{0,200}?(?:\\d|⬛|\\[)`, "iu");

export type Need = (given: boolean, datum: string, basis: string) => void;

/** What the law asks of the content of this kind of letter, read from its title. */
function contentOf(letter: Letter, procedure: Procedure, counselled: boolean, need: Need): void {
  const title = letter.title;
  const text = `${letter.header}\n${letter.title}\n${letter.body}`;
  const reasons = /uzasadni|ponieważ|albowiem|gdyż/iu.test(letter.body);
  const charges = /zarzu[tc]/iu.test(letter.body);
  const appeal = /^apelacj/iu.test(title);
  const complaint = /^zażaleni/iu.test(title);
  const cassation = /^(?:nadzwyczajna\s+)?skarg\p{L}*\s+kasacyjn/iu.test(title);
  if (procedure === "KPK") {
    if (!appeal && !complaint) return;
    need(challenged("wyrok|postanowieni|zarządzeni|rozstrzygnięci").test(text), "wskazanie zaskarżonego rozstrzygnięcia", "art. 427 § 1 k.p.k.");
    need(ASKS.test(letter.body) && CHANGE.test(letter.body), "czego domaga się odwołujący (zmiana, uchylenie)", "art. 427 § 1 k.p.k.");
    if (counselled) {
      need(charges, "zarzuty wobec rozstrzygnięcia", "art. 427 § 2 k.p.k.");
      need(reasons, "uzasadnienie", "art. 427 § 2 k.p.k.");
    }
    return;
  }
  if (procedure === "PPSA") {
    if (cassation) {
      need(challenged("wyrok|postanowieni|orzeczeni").test(text) && EXTENT.test(letter.body), "oznaczenie zaskarżonego orzeczenia i czy zaskarżono je w całości, czy w części", "art. 176 § 1 pkt 1 p.p.s.a.");
      need(/podstaw|narusz/iu.test(letter.body) && reasons, "podstawy kasacyjne i ich uzasadnienie", "art. 176 § 1 pkt 2 p.p.s.a.");
      need(CHANGE.test(letter.body), "wniosek o uchylenie lub zmianę orzeczenia z zakresem", "art. 176 § 1 pkt 3 p.p.s.a.");
      need(/rozpraw/iu.test(letter.body), "wniosek o rozpoznanie na rozprawie albo oświadczenie o zrzeczeniu się rozprawy", "art. 176 § 2 p.p.s.a.");
    } else if (complaint) {
      need(challenged("postanowieni|zarządzeni").test(text), "wskazanie zaskarżonego postanowienia", "art. 194 § 3 p.p.s.a.");
      need(CHANGE.test(letter.body), "wniosek o zmianę lub uchylenie postanowienia", "art. 194 § 3 p.p.s.a.");
      need(reasons, "zwięzłe uzasadnienie zażalenia", "art. 194 § 3 p.p.s.a.");
    } else if (/^skarg/iu.test(title) && !/wznowieni/iu.test(title)) {
      need(/bezczynnoś|przewlekł/iu.test(text) || challenged("decyzj|postanowieni|uchwał|zarządzeni|interpretacj|akt|czynnoś").test(text), "wskazanie zaskarżonej decyzji, aktu lub czynności", "art. 57 § 1 pkt 1 p.p.s.a.");
      need(/(?<!\p{L})organ|kolegi|dyrektor|wojewod|burmistrz|wójt|prezydent|starost|minister|inspektor|naczelnik|rad[ayę]\s|zarząd/iu.test(text), "oznaczenie organu, którego dotyczy skarga", "art. 57 § 1 pkt 2 p.p.s.a.");
      need(/narusz|interes\p{L}*\s+prawn/iu.test(letter.body), "określenie naruszenia prawa lub interesu prawnego", "art. 57 § 1 pkt 3 p.p.s.a.");
    }
    return;
  }
  if (procedure !== "KPC") return;
  if (appeal || cassation) {
    const basis = appeal ? "art. 368 § 1 pkt" : "art. 398⁴ § 1 pkt";
    need(challenged("wyrok|postanowieni|orzeczeni").test(text) && EXTENT.test(letter.body), "oznaczenie zaskarżonego orzeczenia i czy zaskarżono je w całości, czy w części", `${basis} 1 k.p.c.`);
    if (appeal) {
      need(charges, "zwięzłe przedstawienie zarzutów", `${basis} 2 k.p.c.`);
      need(reasons, "uzasadnienie zarzutów", `${basis} 3 k.p.c.`);
      need(CHANGE.test(letter.body), "wniosek o zmianę lub uchylenie wyroku z zakresem", `${basis} 5 k.p.c.`);
    } else {
      need(/podstaw|narusz/iu.test(letter.body) && reasons, "podstawy kasacyjne i ich uzasadnienie", `${basis} 2 k.p.c.`);
      need(CHANGE.test(letter.body), "wniosek o uchylenie lub uchylenie i zmianę orzeczenia z zakresem", `${basis} 3 k.p.c.`);
      need(/przyjęci\p{L}*[^.\n]{0,60}do\s+rozpoznania/iu.test(letter.body), "wniosek o przyjęcie skargi kasacyjnej do rozpoznania z uzasadnieniem", "art. 398⁴ § 2 k.p.c.");
    }
    if (/o\s+zapłat/iu.test(letter.whole)) need(/wartoś\p{L}*\s+przedmiotu\s+zaskarżenia|(?<!\p{L})w\.?p\.?z(?!\p{L})/iu.test(letter.whole), "wartość przedmiotu zaskarżenia", appeal ? "art. 368 § 2 k.p.c." : "art. 398⁴ § 3 k.p.c.");
  } else if (complaint) {
    need(challenged("postanowieni|zarządzeni").test(text), "wskazanie zaskarżonego postanowienia", "art. 394 § 3 k.p.c.");
    need(CHANGE.test(letter.body), "wniosek o zmianę lub uchylenie postanowienia", "art. 394 § 3 k.p.c.");
    need(reasons, "zwięzłe uzasadnienie zażalenia", "art. 394 § 3 k.p.c.");
  } else if (/^(?:sprzeciw|zarzuty)\s+od\s+nakazu/iu.test(title)) {
    need(EXTENT.test(letter.body), "wskazanie, czy nakaz jest zaskarżony w całości, czy w części", "art. 480³ § 2 k.p.c.");
  } else if (/^skarg\p{L}*\s+na\s+(?:\p{L}+\s+)?(?:czynnoś|zaniechani)/iu.test(title)) {
    need(challenged("czynnoś|zajęci|zaniecha|postanowieni|opis|licytacj").test(text), "określenie zaskarżonej lub zaniechanej czynności", "art. 767 § 3 k.p.c.");
    need(CHANGE.test(letter.body), "wniosek o zmianę, uchylenie lub dokonanie czynności", "art. 767 § 3 k.p.c.");
    need(reasons, "uzasadnienie wniosku", "art. 767 § 3 k.p.c.");
  } else if (/^odwołani/iu.test(title) && /ubezpiecz|(?<!\p{L})(?:ZUS|KRUS)(?!\p{L})|niepełnosprawnoś|organ\p{L}*\s+rentow/iu.test(letter.whole)) {
    need(challenged("decyzj|orzeczeni").test(text), "oznaczenie zaskarżonej decyzji lub orzeczenia", "art. 477¹⁰ § 1 k.p.c.");
    need((charges || /narusz|błędn|niesłuszn|nie\s+zgadza/iu.test(letter.body)) && ASKS.test(letter.body) && reasons, "zwięzłe zarzuty i wnioski z uzasadnieniem", "art. 477¹⁰ § 1 k.p.c.");
  } else if (/^wnios\p{L}*[^\n]{0,40}egzekucj/iu.test(title) && BAILIFF_LINE.test(letter.court)) {
    need(AMOUNT.test(letter.whole) || /wydani|opróżnieni|kwot[^\n]{0,40}(?:⬛|\[)|kontakt/iu.test(letter.body), "świadczenie, które ma być spełnione", "art. 797 § 1 k.p.c.");
    need(/tytuł\p{L}*\s+wykonawcz/iu.test(letter.body), "tytuł wykonawczy (dołączony do wniosku)", "art. 797 § 1 k.p.c.");
  }
}

/** A letter to an office: k.p.a., or the tax code before the tax authorities. */
function officeFormalities(text: string): LetterFormalities | null {
  const letter = letterTo(text, (line) => TAX_LINE.test(line) || OFFICE_LINE.test(line));
  if (!letter || FOREIGN.test(letter.court) || OWN_RULES.test(`${letter.title}\n${letter.body.slice(0, 600)}`)) return null;
  const missing: MissingDatum[] = [];
  const need = needIn(missing);
  const tax = TAX_LINE.test(letter.court) || /Ordynacj\p{L}*\s+podatkow/iu.test(letter.whole);
  const act = tax ? "Ordynacji podatkowej" : "k.p.a.";
  const sender = `${letter.above}\n${letter.header}\n${letter.body.slice(0, 400)}\n${letter.body.slice(-500)}`;
  need(ADDRESS.test(sender) || /AE:PL-/u.test(sender), "adres osoby, od której pochodzi pismo", tax ? "art. 168 § 2 Ordynacji podatkowej" : "art. 63 § 2 k.p.a.");
  need(ASKS.test(letter.body), "treść żądania", tax ? "art. 168 § 2 Ordynacji podatkowej" : "art. 63 § 2 k.p.a.");
  need(signed(letter.body), SIGNATURE, `${tax ? "art. 168 § 3" : "art. 63 § 3"} ${act}`);
  if (tax) need(IDENTIFIER.test(letter.whole) || /identyfikator\p{L}*\s+podatkow|paszport/iu.test(letter.whole), "identyfikator podatkowy (NIP albo PESEL)", "art. 168 § 2 Ordynacji podatkowej");
  if (/^odwołani/iu.test(letter.title)) {
    need(challenged("decyzj").test(`${letter.title}\n${letter.body}`), "wskazanie decyzji, od której wniesiono odwołanie", tax ? "art. 222 Ordynacji podatkowej" : "art. 128 k.p.a.");
    if (tax) {
      need(/zarzu[tc]/iu.test(letter.body), "zarzuty przeciw decyzji", "art. 222 Ordynacji podatkowej");
      need(CHANGE.test(letter.body), "istota i zakres żądania", "art. 222 Ordynacji podatkowej");
      need(/dow[oó]d/iu.test(letter.body), "dowody uzasadniające żądanie", "art. 222 Ordynacji podatkowej");
    }
  }
  return { procedure: tax ? "OP" : "KPA", stage: "OTHER", missing, excess: [] };
}

/** An employer's notice ending an employment contract. */
function noticeFormalities(text: string): LetterFormalities | null {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n").map(plain);
  const at = lines.findIndex((line) => line.length <= 120 && /^(?:oświadczenie\s+o\s+)?(?:wypowiedzeni|rozwiązani)\p{L}*\s+umowy\s+o\s+pracę/iu.test(line) && !/[.;]$/u.test(line));
  if (at < 0) return null;
  const end = lines.findIndex((line, index) => index > at && AFTER_LETTER.test(line));
  const body = lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
  // The employer addresses the employee; an employee's own notice has no such list.
  if (!/(?:[Rr]ozwiązuj|[Ww]ypowiada)\p{L}*[^\n]{0,200}?(?<!\p{L})Pan(?:u|i|em|ią)(?!\p{L})/u.test(body)) return null;
  const missing: MissingDatum[] = [];
  const need = needIn(missing);
  if (!/okres\p{L}*\s+próbn|tymczasow/iu.test(body)) need(/przyczyn|powod(?:em|u)|uzasadni|ponieważ/iu.test(body), "przyczyna wypowiedzenia lub rozwiązania umowy", "art. 30 § 4 k.p.");
  need(/sąd\p{L}*\s+(?:\p{L}+\s+)?(?:[^\n]{0,40}\s)?pracy/iu.test(body), "pouczenie o prawie odwołania do sądu pracy", "art. 30 § 5 k.p.");
  need(signed(body), SIGNATURE, "art. 30 § 3 k.p.");
  return { procedure: "KP", stage: "OTHER", missing, excess: [] };
}

export const SIGNATURE = "miejsce na podpis";
export const needIn = (missing: MissingDatum[]): Need => (given, datum, basis) => {
  if (!given && !missing.some((item) => item.datum === datum)) missing.push({ datum, basis });
};

function stageOf(letter: Letter, procedure: Procedure): LetterStage | null {
  const title = letter.title;
  const numbered = CASE_NUMBER.test(`${letter.court}\n${letter.header}\n${letter.title}\n${letter.body.slice(0, 600)}`);
  if (procedure === "KPK") return CRIME_REPORT.test(title) ? "INITIATING" : ENTRY_TITLE.test(title) || /upoważnieni\p{L}*\s+do\s+obrony/iu.test(title) ? "ENTRY" : "LATER";
  if (/^(?:projekt\s+)?pozew/iu.test(title)) return "INITIATING";
  if (ENTRY_TITLE.test(title)) return "ENTRY";
  if (LATER_TITLE.test(title.split(/\s{2,}|\n/u)[0]!.slice(0, 90))) return "LATER";
  if (/^skarg/iu.test(title) && procedure === "PPSA") return "INITIATING";
  if (BAILIFF_LINE.test(letter.court)) return /^wnios\p{L}*[^\n]{0,40}egzekucj/iu.test(title) ? "INITIATING" : "LATER";
  if (/^odwołani/iu.test(title)) return "INITIATING";
  if (/^(?:wnios|skarg)/iu.test(title)) return numbered ? "LATER" : "INITIATING";
  return numbered || /^pismo/iu.test(title) ? "LATER" : null;
}

/** What the law asks of this letter and the draft neither gives nor marks as a field to fill in. */
export function letterFormalities(text: string): LetterFormalities | null {
  const letter = letterTo(text, (line) => COURT_LINE.test(line) || PROSECUTOR_LINE.test(line) || BAILIFF_LINE.test(line));
  if (!letter) return officeFormalities(text) ?? noticeFormalities(text);
  if (FOREIGN.test(letter.court)) return null;
  const procedure: Procedure = /Administracyjn/iu.test(letter.court) ? "PPSA" : PROSECUTOR_LINE.test(letter.court) || /Karny/iu.test(letter.court) || /k\.\s?p\.\s?k\.|(?<!\p{L})KPK(?!\p{L})/u.test(letter.title) ? "KPK" : "KPC";
  const stage = stageOf(letter, procedure);
  if (!stage) return null;
  const missing: MissingDatum[] = [];
  const excess: string[] = [];
  const need = needIn(missing);
  const parts = segments(letter.header.trim() ? letter.header : letter.body.slice(0, 1_500));
  const parties = parts.filter((part) => part.kind === "PARTY");
  const name = (part: Segment) => part.label.toLocaleLowerCase("pl").replace(/\s+/gu, " ");

  // The counsel: named in the header, in the letterhead above it, or acting for the party in the body.
  const attachments = letter.body.slice(Math.max(0, letter.body.search(/^załącznik/imu)));
  // Only the author's own counsel: a defendant who answers the claim himself names the claimant's attorney too, and owes no
  // power of attorney for that one.
  const ownCounsel = parts.filter((part, index) => part.kind === "COUNSEL" && !opponentsCounsel(letter, parts, index));
  const opening = letter.body.slice(0, 1_200);
  const counselled = !ACTS_FOR_SELF.test(opening) && (ownCounsel.length > 0 || LICENSED.test(letter.above) || (ACTS_AS_COUNSEL.test(opening) && LICENSED.test(letter.whole)));
  const counselPart = [letter.above, ...ownCounsel.map((part) => part.text)].join("\n");
  const officeAddress = new RegExp(`(?:kancelari|adres\\p{L}*\\s+(?:pełnomocni|do\\s+doręczeń)|na\\s+adres)[^]{0,120}?(?:${ADDRESS.source})`, "iu");
  const licensed = LICENSED.test(`${counselPart}\n${letter.body.slice(0, 600)}\n${letter.body.slice(-500)}`);
  const firstOfCounsel = counselled && (stage !== "LATER" || /^załącznik[^]{0,600}pełnomocnictw/imu.test(attachments));

  // Every letter, the first and any further one.
  need(signed(letter.body), SIGNATURE, procedure === "KPK" ? "art. 119 § 1 pkt 4 k.p.k." : procedure === "PPSA" ? "art. 46 § 1 pkt 4 p.p.s.a." : "art. 126 § 1 pkt 6 k.p.c.");
  if (procedure !== "KPK") need(!ATTACHED.test(letter.body) || ATTACHMENT_LIST.test(letter.body), "wymienienie załączników", procedure === "PPSA" ? "art. 46 § 1 pkt 5 p.p.s.a." : "art. 126 § 1 pkt 7 k.p.c.");
  contentOf(letter, procedure, counselled, need);

  if (procedure === "KPK") {
    need(/\d{4}|⬛|\[[^\]]*dat/iu.test(`${letter.above}\n${letter.court}\n${letter.header}\n${letter.body.slice(-400)}`), "data pisma", "art. 119 § 1 pkt 4 k.p.k.");
    if (counselled && licensed) need(LIST_NUMBER.test(letter.whole), "numer wpisu obrońcy lub pełnomocnika na listę adwokatów albo radców prawnych", "art. 119 § 1 pkt 2a k.p.k.");
    need(ADDRESS.test(`${letter.above}\n${letter.header}\n${letter.body.slice(-500)}`) || officeAddress.test(letter.body), "adres wnoszącego pismo", "art. 119 § 1 pkt 2 k.p.k.");
    if (stage !== "INITIATING") need(CASE_NUMBER.test(letter.whole), "sygnatura sprawy, której dotyczy pismo", "art. 119 § 1 pkt 1 k.p.k.");
    if (stage !== "LATER") {
      need(/(?:tel(?:\.|efon)|\+48|\[(?:LM)?PII:(?:[A-Z]\d+:)?PHONE)/iu.test(letter.whole) && /(?:e-?mail|@|poczt\p{L}*\s+elektroniczn|\[(?:LM)?PII:(?:[A-Z]\d+:)?EMAIL)/iu.test(letter.whole), "numer telefonu i adres e-mail wnoszącego albo oświadczenie, że ich nie ma", "art. 119 § 1 pkt 2 k.p.k.");
    }
    return { procedure, stage, missing, excess };
  }

  const address = procedure === "PPSA" ? "art. 46 § 2 pkt 1 lit. a p.p.s.a." : "art. 126 § 2 pkt 1 k.p.c.";
  const othersAddress = procedure === "PPSA" ? address : "art. 126 § 2 pkt 1¹ k.p.c.";
  if (stage === "LATER") {
    need(parties.length > 0 || new RegExp(`(?<!\\p{L})(?:powod|powód|pozwan|wnioskodaw|uczestni|skarżąc|wierzyciel|dłużni|interwenient|odwołując|ubezpieczon|w\\s+imieniu)`, "iu").test(`${letter.header}\n${letter.title}\n${letter.body.slice(0, 1_500)}`), "imiona i nazwiska lub nazwy stron", procedure === "PPSA" ? "art. 46 § 1 pkt 1 p.p.s.a." : "art. 126 § 1 pkt 2 k.p.c.");
    need(CASE_NUMBER.test(letter.whole) || /(?<!\p{L})(?:Km|Kmp|Kms|GKm)\s*\d/u.test(letter.whole), "sygnatura akt", procedure === "PPSA" ? "art. 46 § 2 pkt 2 p.p.s.a." : "art. 126 § 2¹ k.p.c.");
  } else {
    // A press claim needs no home address of the defendant (Prawo prasowe art. 52).
    const press = /praw\p{L}*\s+prasow/iu.test(letter.whole);
    for (const party of parties) {
      if (/^organ/iu.test(party.label) || (press && /^pozwan/iu.test(party.label))) continue;
      need(ADDRESS.test(party.text) || SHARED_ADDRESS.test(party.text) || (stage === "ENTRY" && IN_FILES.test(letter.whole)), `adres: ${name(party)}${/^małoletni/iu.test(party.label) || !/(?<!\p{L})małoletnia?(?!\p{L})/iu.test(party.text) ? "" : " (osoba małoletnia)"}`, address);
    }
    if (!parties.length) {
      need(/(?:powód|powod|pozwan|wnioskodaw|uczestni|skarżąc|odwołując|ubezpieczon|wierzyciel)/iu.test(`${letter.header}\n${letter.body.slice(0, 800)}`), "oznaczenie stron z rolami", procedure === "PPSA" ? "art. 46 § 1 pkt 1 p.p.s.a." : "art. 126 § 1 pkt 2 k.p.c.");
      need(ADDRESS.test(letter.header) || ADDRESS.test(letter.body.slice(0, 1_500)), "adresy stron", address);
    }
    const guardians = parts.filter((part) => part.kind === "GUARDIAN");
    for (const guardian of guardians) {
      // A company's board signs for it; its address is the company's.
      if (/zarząd|prezes|wspólnik|prokurent|dyrektor|burmistrz|wójt|starost/iu.test(guardian.text)) continue;
      need(ADDRESS.test(guardian.text) || SHARED_ADDRESS.test(guardian.text), "adres przedstawiciela ustawowego", othersAddress);
    }
    if (/małoletni/iu.test(letter.header) && !guardians.length) {
      need(new RegExp(GUARDIAN, "iu").test(`${letter.header}\n${letter.body.slice(0, 1_500)}`), "przedstawiciel ustawowy osoby małoletniej z adresem", othersAddress);
    }
    if (counselled) {
      need(parts.some((part) => part.kind === "COUNSEL" && ADDRESS.test(part.text)) || (LICENSED.test(letter.above) && ADDRESS.test(letter.above)) || officeAddress.test(letter.whole), "adres pełnomocnika", othersAddress);
    }
    // Only the party that opens the case; before an administrative court, the party that files the letter.
    const claimants = stage === "INITIATING" ? parties.filter((party) => /^(?:powód|powod|wnioskodaw|skarżąc|strona\s+skarżąca)/iu.test(party.label)) : [];
    for (const party of claimants) {
      need(IDENTIFIER.test(party.text), `PESEL lub NIP albo numer KRS: ${name(party)}`, procedure === "PPSA" ? "art. 46 § 2 pkt 1 lit. b-c p.p.s.a." : "art. 126 § 2 pkt 2-3 k.p.c.");
    }
    // In a pending case the numbers belong to the party that opened it: a participant's PESEL is not asked for.
    if (stage === "ENTRY" && procedure === "KPC") {
      for (const party of parties) if (PERSONAL_ID.test(party.text) && !/^(?:powód|powod|wnioskodaw)/iu.test(party.label)) excess.push(`PESEL: ${name(party)}`);
    }
    if (stage === "INITIATING" && procedure === "PPSA") {
      for (const guardian of guardians) if (!/zarząd|prezes/iu.test(guardian.text)) need(PERSONAL_ID.test(guardian.text), "PESEL przedstawiciela ustawowego", "art. 46 § 2 pkt 1 lit. b p.p.s.a.");
    }
    const opening = `${letter.header}\n${letter.title}\n${letter.body.slice(0, 1_500)}`;
    if (!BAILIFF_LINE.test(letter.court) && !/^odwołani/iu.test(letter.title)) need(/przedmiot\p{L}*\s+(?:spor|spraw|zaskarżeni)|(?:pozew|wnios(?:ek|ku)|spraw[aęy]|sprawie|powództw\p{L}*|postępowani\p{L}*)[^.,;:\n]{0,60}?\s(?:o|w\s+przedmiocie)\s+\p{L}{4,}|skarg\p{L}*[^.,;:\n]{0,40}?\sna\s+\p{L}{4,}/iu.test(opening), procedure === "PPSA" ? "oznaczenie przedmiotu sprawy" : "oznaczenie przedmiotu sporu", procedure === "PPSA" ? "art. 46 § 2 pkt 1 lit. d p.p.s.a." : "art. 126 § 2 k.p.c.");
  }
  if (firstOfCounsel) {
    if (licensed && procedure === "KPC") need(LIST_NUMBER.test(letter.whole), "numer wpisu pełnomocnika na listę (adwokat, radca prawny, rzecznik patentowy)", "art. 126 § 3 k.p.c.");
    need(/pełnomocnictw|z\s+urzędu/iu.test(attachments) || /pełnomocnictw\p{L}*[^.\n]{0,40}(?:w\s+aktach|załącz|dołącz)|(?:załącz|dołącz)\p{L}*[^.\n]{0,40}pełnomocnictw|(?:pełnomocni|adwoka|radc)\p{L}*[^.\n]{0,30}z\s+urzędu/iu.test(letter.whole), "pełnomocnictwo w załącznikach", procedure === "PPSA" ? "art. 46 § 3 p.p.s.a." : "art. 126 § 3 i art. 89 § 1 k.p.c.");
  }
  if (procedure === "KPC" && /^(?:projekt\s+)?pozew/iu.test(letter.title)) {
    need(/mediacj|polubown|pozasądow|ugod|przedsądow/iu.test(letter.body), "informacja o próbie mediacji lub innego pozasądowego rozwiązania sporu albo przyczyny jej braku", "art. 187 § 1 pkt 3 k.p.c.");
    if (/zapłat|zasądzeni/iu.test(`${letter.title}\n${letter.body.slice(0, 2_000)}`)) need(/wymagaln/iu.test(letter.whole), "data wymagalności roszczenia", "art. 187 § 1 pkt 1¹ k.p.c.");
    else if (/(?:wydani|eksmisj|opróżnieni|przeniesieni\p{L}*\s+własności|uzgodnieni\p{L}*\s+treści|nieważnoś)/iu.test(letter.title) && !AMOUNT.test(letter.header)) need(/wartoś\p{L}*\s+przedmiotu|(?<!\p{L})WPS/iu.test(letter.whole), "wartość przedmiotu sporu", "art. 187 § 1 pkt 1 k.p.c.");
  }
  return { procedure, stage, missing, excess };
}

const STAGE: Record<LetterStage, string> = { INITIATING: "pierwsze pismo w sprawie", ENTRY: "pierwsze pismo strony lub pełnomocnika w sprawie", LATER: "pismo w toku sprawy", OTHER: "pismo poza sądem" };

/** One line for the letter's warnings: each missing element with its provision. A file has its own check of the signature block. */
export function letterFormalitiesWarning(text: string, options: { signature?: boolean } = {}): string | null {
  const check = letterFormalities(text);
  if (!check) return null;
  const missing = check.missing.filter((item) => options.signature !== false || item.datum !== SIGNATURE);
  if (!missing.length && !check.excess.length) return null;
  const parts: string[] = [];
  if (missing.length) parts.push(`wymogi formalne, których nie ma w piśmie${check.stage === "OTHER" ? "" : ` (${STAGE[check.stage]})`}: ${missing.map((item) => `${item.datum} (${item.basis})`).join("; ")}. Uzupełnij przed ${check.procedure === "KP" ? "wręczeniem" : "złożeniem: brak może skończyć się wezwaniem do uzupełnienia"}`);
  if (check.excess.length) parts.push(`dane niewymagane: ${[...new Set(check.excess)].join(", ")} (art. 126 § 2 pkt 2 k.p.c. mówi o powodzie); możesz je usunąć`);
  return parts.join(". ");
}

export const LETTER_FORMALITIES_RULE = [
  "# WYMOGI FORMALNE PISMA (kontrola aplikacji po napisaniu każdego pisma)",
  "Każdy element weź z materiałów; gdy go tam nie ma, wpisz ⬛ [UZUPEŁNIJ: nazwa danej] w miejscu, w którym ma stać. Nie pomijaj go milcząco i nie dodawaj danych, których przepis nie wymaga.",
  "- Każde pismo do sądu: sąd z wydziałem, strony z rolami i ich przedstawiciele, tytuł, wniosek, fakty z dowodami, miejsce na podpis, wykaz załączników. Dalsze pismo w toku sprawy: sygnatura akt.",
  "- Pierwsze pismo w sprawie albo pierwsze pismo strony lub pełnomocnika (pozew, wniosek, skarga, odpowiedź na pozew, sprzeciw, zgłoszenie pełnomocnika): adres każdej strony (także małoletniego i strony przeciwnej), przedstawiciela ustawowego i pełnomocnika; imiona jak w dokumentach; przedmiot sprawy („w sprawie o …”). Adwokat, radca prawny, rzecznik patentowy: numer wpisu na listę i adres w bloku stron, pod osobą, którą reprezentuje; stopka lub papier firmowy ich nie zastępuje. Pełnomocnictwo w załącznikach.",
  "- PESEL lub NIP albo KRS tylko strony, która wszczyna sprawę (przed sądem administracyjnym: strony wnoszącej pismo). W sprawie z urzędu nie wymagaj go od uczestnika.",
  "- Pozew: wartość przedmiotu sporu (gdy nie żąda się kwoty), data wymagalności, informacja o mediacji.",
  "- Środek zaskarżenia: oznaczenie orzeczenia (sąd, data, sygnatura), zakres (w całości czy w części), zarzuty, uzasadnienie, wniosek o zmianę lub uchylenie z zakresem, wartość przedmiotu zaskarżenia w sprawie majątkowej; skarga kasacyjna także wniosek o przyjęcie do rozpoznania (cywilna) albo o rozprawę lub zrzeczenie się jej (administracyjna).",
  "- Sprawa karna: data, adres wnoszącego, sygnatura, numer wpisu obrońcy lub pełnomocnika; w pierwszym piśmie telefon i e-mail albo oświadczenie, że ich nie ma.",
  "- Pismo do urzędu: kto pisze, jego adres, żądanie, podpis; do organu podatkowego także NIP albo PESEL, a w odwołaniu zarzuty, zakres żądania i dowody. PESEL w innym piśmie do urzędu tylko, gdy wymaga go przepis szczególny lub formularz.",
  "- Pismo do kontrahenta, wezwanie, oświadczenie: strony, adresat, treść, termin, podpis; formę i elementy bierz z ustawy lub umowy, danych sądowych (PESEL, numer wpisu, sygnatura) nie dodawaj. Wypowiedzenie umowy o pracę przez pracodawcę: forma pisemna, przyczyna i pouczenie o odwołaniu do sądu pracy."
].join("\n");
