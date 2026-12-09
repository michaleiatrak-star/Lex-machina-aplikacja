import type { CaseLawCard, CaseLawDatabase } from "./case-law-db.js";

/**
 * Whether NSA set aside a WSA judgment (raport 29.11.2026: "sprawdzenie sygnatury WSA zwracało
 * »znaleziono« bez słowa o uchyleniu"). The WSA page does not say it; the NSA judgment does: it names
 * the judgment under appeal ("od wyroku Wojewódzkiego Sądu Administracyjnego w … z dnia …, sygn. akt
 * IV SA/Wa 2145/22") and its operative part says what happened to it. The application reads the NSA
 * rulings held in the local database (CBOSA, downloaded in full) for the WSA signature.
 */

export type CassationOutcome =
  | "UCHYLONY" // NSA set the WSA judgment aside (and referred back, or decided the complaint itself)
  | "UTRZYMANY" // the cassation complaint dismissed: the WSA judgment stands
  | "SKARGA_ODRZUCONA" // the cassation complaint rejected: the WSA judgment stands
  | "UMORZONE" // the cassation proceedings discontinued
  | "NIEUSTALONY"; // an NSA ruling names the judgment, its outcome not read

export type CassationFinding = {
  wsaSignature: string;
  outcome: CassationOutcome;
  nsaSignature: string;
  nsaDate: string | null;
  operativePart: string;
  url: string | null;
};

/** WSA signatures: "IV SA/Wa 2145/22", "II SAB/Kr 12/21", "I SA/Gl 1/24". */
export const WSA_SIGNATURE = /\b[IVX]{1,4}\s+SA(?:B)?\/[A-Z][a-ząćęłńóśźż]{0,2}\s+\d{1,5}\/\d{2}\b/gu;
const NSA_SIGNATURE = /\b[IVX]{1,4}\s+(?:OSK|FSK|GSK|OPS|FPS|GPS|OZ|FZ|GZ)\s+\d{1,5}\/\d{2}\b/u;

const squeeze = (value: string): string => value.normalize("NFKC").replace(/\s+/gu, " ").trim();

/** The operative part: from the court's decision word to the reasoning. */
export function operativePart(text: string): string {
  const flat = squeeze(text);
  const start = flat.search(/\b(?:orzeka|postanawia|oddala|uchyla|odrzuca|umarza)\b/iu);
  if (start < 0) return "";
  const rest = flat.slice(start);
  const end = rest.search(/\bUzasadnienie\b|\bU Z A S A D N I E N I E\b/u);
  return (end > 0 ? rest.slice(0, end) : rest).slice(0, 1_200);
}

/** The outcome for the judgment under appeal, read from the NSA operative part. */
// A judgment's verbs ("oddala skargę kasacyjną") and an order's ("postanawia: 1. oddalić skargę
// kasacyjną", "umorzyć postępowanie kasacyjne", "uchylić zaskarżone postanowienie"), one complaint or two.
export function classifyCassation(operative: string): CassationOutcome {
  const text = operative.toLowerCase().replace(/\s+/gu, " ");
  if (/uchyl(?:a|ić) zaskarż(?:on|an)(?:y|e) (?:w całości |w części )?(?:wyrok|postanowienie)/u.test(text)) return "UCHYLONY";
  if (/oddal(?:a|ić) (?:obie )?skarg(?:ę|i) kasacyjn(?:ą|e)/u.test(text)) return "UTRZYMANY";
  // "postanawia odrzucić skargę kasacyjną" is also a WSA's own order (art. 178 p.p.s.a.): not NSA's.
  if (/odrzuca (?:obie )?skarg(?:ę|i) kasacyjn(?:ą|e)/u.test(text)) return "SKARGA_ODRZUCONA";
  if (/umarz(?:a)? postępowanie (?:kasacyjne|przed naczelnym sądem)|umorzyć postępowanie (?:kasacyjne|przed naczelnym sądem)/u.test(text)) return "UMORZONE";
  return "NIEUSTALONY";
}

/** The NSA rulings in the database that name this WSA judgment, most decisive first. */
export function cassationFindings(db: Pick<CaseLawDatabase, "withPhrase">, wsaSignature: string): CassationFinding[] {
  const signature = squeeze(wsaSignature);
  const findings: CassationFinding[] = [];
  for (const { card, text } of db.withPhrase(signature, ["CBOSA"], 30)) {
    const nsa = card.signatures.find((value) => NSA_SIGNATURE.test(value));
    if (!nsa || !text) continue;
    // The NSA ruling must name the signature as the judgment under appeal, not merely cite it.
    const flat = squeeze(text);
    const at = flat.indexOf(signature);
    if (at < 0 || !/(?:od|na)\s+(?:wyrok|postanowieni)/iu.test(flat.slice(Math.max(0, at - 400), at))) continue;
    const operative = operativePart(text);
    findings.push({ wsaSignature: signature, outcome: classifyCassation(operative), nsaSignature: nsa, nsaDate: card.date, operativePart: operative, url: card.url });
  }
  const rank: Record<CassationOutcome, number> = { UCHYLONY: 0, UTRZYMANY: 1, SKARGA_ODRZUCONA: 2, UMORZONE: 3, NIEUSTALONY: 4 };
  return findings.sort((a, b) => rank[a.outcome] - rank[b.outcome] || String(b.nsaDate).localeCompare(String(a.nsaDate)));
}

const NOTE: Record<CassationOutcome, string> = {
  UCHYLONY: "NSA UCHYLIŁ ten wyrok WSA: nie powołuj go jako wyrazu prawa ani jako prawomocnego rozstrzygnięcia; podaj wyrok NSA",
  UTRZYMANY: "NSA oddalił skargę kasacyjną: wyrok WSA jest prawomocny (podaj też wyrok NSA)",
  SKARGA_ODRZUCONA: "NSA odrzucił skargę kasacyjną: wyrok WSA stał się prawomocny",
  UMORZONE: "NSA umorzył postępowanie kasacyjne: sprawdź, czy wyrok WSA jest prawomocny",
  NIEUSTALONY: "w bazie jest orzeczenie NSA w sprawie tej skargi kasacyjnej, jego wyniku nie odczytano: przeczytaj sentencję przed powołaniem wyroku WSA"
};

/**
 * Adds what NSA did with each WSA judgment named in a case-law tool result. No finding is not proof
 * that no cassation complaint was lodged: the local database may not hold the NSA ruling.
 */
export function annotateCassation(content: string, db: Pick<CaseLawDatabase, "withPhrase"> | null): string {
  if (!db || !/SA(?:B)?\//u.test(content)) return content;
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return content;
  }
  const signatures = [...new Set([...content.matchAll(WSA_SIGNATURE)].map((match) => squeeze(match[0])))].slice(0, 12);
  const found = signatures.flatMap((signature) => cassationFindings(db, signature).slice(0, 1));
  if (!found.length) return content;
  return JSON.stringify({
    ...payload,
    kasacjaNSA: found.map((item) => ({ ...item, uwaga: NOTE[item.outcome] })),
    kasacjaNSAuwaga:
      "Wyroki WSA sprawdzone w lokalnej bazie orzeczeń NSA (CBOSA): kasacjaNSA mówi, co NSA zrobił z wyrokiem. Wyrok uchylony przez NSA nie jest prawomocnym rozstrzygnięciem ani aktualnym poglądem; powołaj wyrok NSA. Brak wpisu nie dowodzi braku skargi kasacyjnej."
  });
}

export type { CaseLawCard };
