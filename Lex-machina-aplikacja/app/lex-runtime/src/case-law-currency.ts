/**
 * Whether a ruling still fits the law (user 2026-12-01: "odnośnie wyroków uwzględniaj zmiany prawa,
 * tak aby nie było rzeczy, które w sposób istotny wprowadziły zmiany wpływając na znaczenie wyroków").
 *
 * The test the courts apply: a ruling keeps its value ("zachowuje aktualność") when the provision it
 * construed has the same normative content in the state of law that matters now, also when a new act
 * repeats the old provision (TK, wyrok z 27.04.1999 r., P 7/98: "Treść tego przepisu odpowiada
 * postanowieniu art. 4 ust. 2 poprzednio obowiązującej ustawy [...], zachowuje więc aktualność
 * orzecznictwo"; checked in SAOS). It loses it when the matter was regulated anew: SN, wyrok z
 * 6.11.2013 r., IV CSK 120/13, relates the lower court's view that case law from before 1.01.2004,
 * when the provisions did not regulate limitation, "straciło aktualność" once a special limitation
 * period was introduced (checked in SAOS; the words are the lower court's). A change of wording alone
 * does not decide: an amendment may only clarify the old norm, and the systemic context may change
 * with the wording intact. So the application
 * compares the wording on the ruling's date with the wording on the date that matters for the matter
 * (the event date, intertemporal rules; today by default) and grades the difference; the legal
 * assessment of a changed wording stays with the lawyer, with both wordings and the amending acts.
 */

export type CurrencyGrade =
  | "SAME" // identical wording: the ruling keeps its value as to this provision
  | "EDITORIAL" // only references, numbering, punctuation or spelling changed
  | "SUBSTANTIVE" // the content changed: assess before relying on the ruling
  | "REPEALED" // the provision (or act) is not in force on the reference date
  | "UNKNOWN"; // a wording could not be established in ELI

// Text read from a PDF splits words at line ends ("świad-\nczenia") and around hyphens
// ("społeczno -gospodarczym"); the same word in the HTML is whole.
const dehyphenate = (value: string): string =>
  value
    .replace(/(\p{L})-[ \t]*\r?\n[ \t]*(\p{Ll})/gu, "$1$2")
    .replace(/(\p{L})[ \t]+-[ \t]*(\p{L})/gu, "$1-$2")
    .replace(/(\p{L})-[ \t]+(\p{Ll})/gu, "$1-$2");

const flat = (value: string): string =>
  dehyphenate(value.normalize("NFKC"))
    .replace(/\s+/gu, " ")
    .replace(/\s*([,.;:)])/gu, "$1")
    .replace(/\(\s*/gu, "(")
    .trim();

/** References to other units and publications: renumbering them is editorial. */
const REFERENCE = /\b(?:art\.|§|ust\.|pkt|lit\.|Dz\.\s?U\.|poz\.|nr)\s*[\dIVXLC]+[a-zż]*(?:\s*(?:i|oraz|lub|-|–)\s*[\dIVXLC]+[a-zż]*)*|\b\d{4}\s*r\./giu;
/** Words whose change alters a norm even when the rest is identical. */
const NORMATIVE = new Set([
  "nie", "może", "mogą", "musi", "muszą", "winien", "powinien", "powinna", "powinno", "powinni", "obowiązany", "obowiązana", "obowiązani",
  "zakazuje", "zabrania", "wyłącznie", "tylko", "jedynie", "chyba", "albo", "lub", "oraz", "i", "każdy", "żaden", "najmniej", "najwyżej",
  "mniej", "więcej", "dni", "dnia", "miesięcy", "miesiąca", "lat", "roku", "tygodni", "godzin", "zł", "złotych", "procent", "%"
]);

function words(value: string): string[] {
  return flat(value).toLowerCase().match(/[\p{L}\p{N}%]+/gu) ?? [];
}

function counts(list: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const word of list) out.set(word, (out.get(word) ?? 0) + 1);
  return out;
}

/** Words added and removed between two wordings (multiset difference). */
export function wordDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const a = counts(words(before)), b = counts(words(after));
  const added: string[] = [], removed: string[] = [];
  for (const [word, n] of b) for (let i = (a.get(word) ?? 0); i < n; i += 1) added.push(word);
  for (const [word, n] of a) for (let i = (b.get(word) ?? 0); i < n; i += 1) removed.push(word);
  return { added, removed };
}

/**
 * Grades the change of one provision's wording. Editorial only when, after removing references
 * to other units and publications, the words are the same and no normative word or number moved.
 */
export function gradeChange(before: string | null, after: string | null, repealedAfter = false): CurrencyGrade {
  if (repealedAfter) return "REPEALED";
  if (before === null || after === null) return "UNKNOWN";
  if (flat(before) === flat(after)) return "SAME";
  const stripped = (value: string) => value.replace(REFERENCE, " ");
  const { added, removed } = wordDiff(stripped(before), stripped(after));
  if (!added.length && !removed.length) return "EDITORIAL";
  const changed = [...added, ...removed];
  const normative = changed.some((word) => NORMATIVE.has(word) || /\d/u.test(word));
  // A few words of spelling or style ("winien" -> "powinien" is normative and caught above).
  if (!normative && changed.length <= 2) return "EDITORIAL";
  return "SUBSTANTIVE";
}

export type CurrencyItem = {
  provision: string;
  act: string;
  grade: CurrencyGrade;
  rulingDate: string;
  referenceDate: string;
  wordingAtRuling?: string;
  wordingNow?: string;
  diff?: { added: string[]; removed: string[] };
  amendments?: unknown;
  detail: string;
};

const DETAIL: Record<CurrencyGrade, string> = {
  SAME: "brzmienie na dzień orzeczenia i na dzień odniesienia jest takie samo: co do tej podstawy orzeczenie zachowuje aktualność (zmiana kontekstu systemowego, np. nowych przepisów powiązanych, nadal możliwa)",
  EDITORIAL: "zmieniły się tylko odesłania, numeracja albo pisownia: treść normy bez zmian, orzeczenie co do tej podstawy zachowuje aktualność; podaj obecne brzmienie",
  SUBSTANTIVE: "treść przepisu zmieniła się po orzeczeniu: przed powołaniem oceń, czy zmiana dotyczy kwestii rozstrzygniętej w orzeczeniu (porównaj oba brzmienia i akty zmieniające); jeśli tak, orzeczenie nie wyraża obecnego stanu prawnego, chyba że sprawa podlega dawnemu brzmieniu (przepisy intertemporalne)",
  REPEALED: "przepis nie obowiązuje na dzień odniesienia: orzeczenie dotyczy dawnego stanu prawnego; powołuj je tylko dla zdarzeń sprzed uchylenia albo gdy nowy przepis powtarza dawną normę (sprawdź jego brzmienie)",
  UNKNOWN: "nie ustalono brzmienia w ELI na jeden z dni: aktualności orzeczenia nie potwierdzono"
};

export function currencyDetail(grade: CurrencyGrade): string {
  return DETAIL[grade];
}

/** The overall verdict for a ruling: the worst grade among its provisions. */
export function overallCurrency(items: Array<{ grade: CurrencyGrade }>): CurrencyGrade {
  const order: CurrencyGrade[] = ["REPEALED", "SUBSTANTIVE", "UNKNOWN", "EDITORIAL", "SAME"];
  for (const grade of order) if (items.some((item) => item.grade === grade)) return grade;
  return "UNKNOWN";
}

export const CURRENCY_TOOL_NAME = "check_case_law_currency";

export const CURRENCY_TOOL_DESCRIPTION =
  "Check whether a ruling (judgment, resolution, decision) still fits the law before relying on it. " +
  "Pass the ruling's date and the provisions it applied or construed (from its reasoning: 'art. 5 k.c.', with the act). " +
  "The tool reads each provision in ELI on the ruling's date and on referenceDate (the event date that the matter turns on; omit for today) and grades the change: " +
  "SAME (identical: the ruling keeps its value as to this provision), EDITORIAL (references, numbering or spelling only), " +
  "SUBSTANTIVE (the content changed: compare both wordings and the amending acts and say whether the change touches the issue decided before citing the ruling as current law), " +
  "REPEALED (not in force on referenceDate: the ruling concerns the former law; cite it for events before the repeal, or when a new provision repeats the old norm, after checking that provision), UNKNOWN. " +
  "Standard (TK P 7/98): a ruling keeps its value when the norm it construed has the same content, also under a new act repeating it; it loses it when the matter was regulated anew. " +
  "Call it for every ruling you cite for a proposition of law when the ruling is older than the latest amendment of the provision, and always for rulings older than 2 years.";
