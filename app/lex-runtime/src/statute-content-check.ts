import { caretSuperscripts } from "./superscripts.js";
import { claimAt, statuteClaim, type CitedDocument } from "./case-content-grounding.js";
import { detectLegalReferences } from "./finalization-gate.js";
import { nationalRecord } from "./national-rag/references.js";
import { parseSemanticVerdicts, relevantExcerpt, type SemanticCheck, type SemanticVerdict } from "./case-semantic-check.js";
import type { VerificationRecord } from "./verification-ledger.js";

// Kontrola treści przepisów (2026-11-09, odpowiedź Bielika o porozumieniu rozwiązującym):
// aplikacja zweryfikowała art. 100 § 2 KP i postawiła ✅, a odpowiedź przypisała mu „zasadę
// proporcjonalności” — przepis istniał, teza nie. Weryfikacja ELI/RAG potwierdza istnienie
// i brzmienie; ta kontrola sprawdza, czy brzmienie mówi to, co odpowiedź o nim twierdzi.

export const STATUTE_JUDGE_BATCH = 4;
// A local model serves one request at a time (llama.cpp --parallel 1): its provisions go in one
// call, each further call is another prompt evaluation and another wait.
export const STATUTE_JUDGE_BATCH_LOCAL = 8;

/**
 * The judge of a provision's content only asks whether its wording carries the answer's claim:
 * no topic, criteria or thesis for a provision that agrees, which were most of the output
 * (2026-11-10: a verdict ran 150–250 tokens; on a local model a batch of four took minutes).
 * Reason, thesis and quote only where the claim is not carried.
 */
export const STATUTE_JUDGE_SYSTEM =
  "KONTROLA TREŚCI PRZEPISÓW. Jesteś kontrolerem, nie autorem odpowiedzi. Dla każdego przepisu oceń wyłącznie na podstawie jego podanego brzmienia, " +
  "czy to, co odpowiedź mówi o przepisie, z niego wynika: SUPPORTED — sens się zgadza (także parafraza); PARTIAL — część twierdzenia nie wynika albo pominięto zastrzeżenie, bez którego twierdzenie wprowadza w błąd w opisywanej sytuacji (nie: ogólnikowe „z zastrzeżeniem wyjątków”); " +
  "UNSUPPORTED — brzmienie mówi co innego albo nic o tym nie mówi. Różnica słów przy tym samym sensie to SUPPORTED. Nie korzystaj z wiedzy spoza podanego brzmienia. " +
  "Wniosku, który odpowiedź sama wprost oznacza jako wykładnię albo do sprawdzenia w orzecznictwie, nie oceniaj: nie przypisuje go brzmieniu; oceń pozostałe twierdzenia. " +
  "Nie oceniaj też zdań o tym, co orzekł lub napisał sąd (sygnatura, uchwała, cytat z uzasadnienia), ani o wersji aktu (Dz.U., data lub niezmienność brzmienia): to nie są twierdzenia o treści przepisu; gdy innych nie ma — SUPPORTED. " +
  "Tak samo fakty sprawy (daty, kwoty, strony, termin wyznaczony w piśmie): nie są twierdzeniem o przepisie. " +
  "Tak samo obliczona data końca terminu lub okresu i reguły samego liczenia (koniec miesiąca, przesunięcie z dnia wolnego): sprawdza je osobno aplikacja. " +
  // Live test 2026-12-23: "no" to a claim for a concealed defect, with art. 568 § 6 KC (concealment lifts
  // the time limit) read and quoted only as a partial mark; the wrong conclusion stayed.
  "Gdy podano PYTANIE UŻYTKOWNIKA i przy faktach z niego wyjątek albo inny paragraf z tego samego brzmienia prowadzi do odpowiedzi przeciwnej niż WNIOSEK ODPOWIEDZI (wyjątek pominięto albo podano tylko jako możliwość, choć jego przesłankę pytanie podaje jako fakt), daj PARTIAL, w quote podaj ten wyjątek i dodaj fact: dosłowny fragment PYTANIA (znak w znak), który podaje przesłankę wyjątku jako fakt, oraz should: \"TAK\" albo \"NIE\" — odpowiedź na pytanie przy tym fakcie według brzmienia. Gdy pytanie tej przesłanki nie podaje albo jej przeczy, pola fact nie dodawaj i samego pominięcia wyjątku nie zgłaszaj. " +
  "Zwróć wyłącznie JSON z pozycją dla każdego przepisu. Dla SUPPORTED tylko signature i claim. Dla PARTIAL i UNSUPPORTED dodaj thesis (jedno zdanie: co odpowiedź twierdzi o przepisie), " +
  "reason (jedno zdanie po polsku) i quote (dosłowny fragment brzmienia, 10–200 znaków, znak w znak): " +
  '{"verdicts":[{"signature":"…","claim":"SUPPORTED"},{"signature":"…","claim":"UNSUPPORTED","thesis":"…","reason":"…","quote":"…"}]}';

/**
 * The provisions of one batch mostly stand in the same passage: it was written out under each of them (three
 * recorded claims: 470 of 967 thousand characters were such copies). It stands once, under the first of them; the
 * others point to it. The pointer says what to judge: a bare "see above" lost the objection to a sentence that drew
 * more from art. 21 KPC than it says (0 of 10 repeats against 23 of 34 with the copies; with this wording 24 of 24).
 * The application's own marks stay in the passage: without them the same objection came in 29 of 36.
 */
export function statuteJudgePrompt(documents: CitedDocument[], question = "", answer = ""): string {
  const asked = question.trim() ? `PYTANIE UŻYTKOWNIKA (tylko dla oceny reverses):\n${question.trim().slice(0, 4_000)}\n\nWNIOSEK ODPOWIEDZI (jej początek, tylko dla oceny reverses):\n${answer.trim().slice(0, 400)}\n\n---\n\n` : "";
  const claims = documents.map((document) => document.claim.trim());
  return asked + documents
    .map((document, index) => {
      const first = claims.indexOf(claims[index]!);
      return [
        `PRZEPIS P${index + 1}: ${document.signature}`,
        `CO ODPOWIEDŹ MÓWI O NIM:\n${
          first === index
            ? claims[index]!
            : `(ten sam fragment odpowiedzi co przy P${first + 1}, w całości; oceń w nim każde zdanie, przy którym powołano ${document.signature}, razem z tym, co to zdanie wywodzi z przepisu)`
        }`,
        `BRZMIENIE (z ELI):\n${relevantExcerpt(document.text, "", document.claim)}`
      ].join("\n\n");
    })
    .join("\n\n---\n\n");
}

/**
 * The provision a verdict names by its place on the list ("P1", "P1: art. 5"): such a reply was dropped whole, an
 * objection in it too, and the provision kept its ✅ (6 of 152 recorded checks).
 */
function listedSignature(signature: string, documents: CitedDocument[]): string {
  const place = /^\s*(?:PRZEPIS\s+)?P(\d{1,2})(?![\p{L}\d])/iu.exec(signature);
  return (place && documents[Number(place[1]) - 1]?.signature) || signature;
}

/** Verdicts of the compact judge: an agreeing provision needs no quote; a problem keeps the quote check. */
export function parseStatuteVerdicts(output: string, documents: CitedDocument[], question = "", answer = ""): SemanticCheck {
  const json = /\{[\s\S]*\}/u.exec(output)?.[0];
  let raw: unknown;
  try {
    raw = json ? JSON.parse(json) : null;
  } catch {
    // A bracket too many at the end ("}]}]}", live run 2026-12-23) lost the whole judgement: item by item.
    raw = {
      verdicts: (json!.match(/\{[^{}]*\}/gu) ?? []).flatMap((item) => {
        try {
          return [JSON.parse(item)];
        } catch {
          return [];
        }
      })
    };
  }
  const items = (Array.isArray((raw as { verdicts?: unknown } | null)?.verdicts) ? (raw as { verdicts: Array<Record<string, unknown>> }).verdicts : [])
    .map((item) => ({ ...item, signature: listedSignature(String(item.signature ?? ""), documents) }) as Record<string, unknown>)
    // "The answer is the opposite", argued from an ordinary rule: the judge's own reasoning about the case,
    // not an exception left out. A right "yes" (art. 568 § 6 KC applied) was marked wrong with § 3 quoted (live test 2026-12-23).
    .map((item) => (item.claim === "PARTIAL" && String(item.should ?? "").trim() && !quotesException(item, documents) ? { signature: item.signature, claim: "SUPPORTED" } : item));
  // Problems go through the shared parser (quote must be in the wording); agreements are kept as they are.
  const problems = parseSemanticVerdicts(
    JSON.stringify({ verdicts: items.filter((item) => item.claim !== "SUPPORTED").map((item) => ({ ...item, topic: "MATCH" })) }),
    documents
  );
  const agreed = items
    .filter((item) => item.claim === "SUPPORTED")
    .flatMap((item) => {
      const document = documents.find((candidate) => comparable(candidate.signature) === comparable(String(item.signature ?? "")));
      return document ? [{ signature: document.signature, topic: "MATCH" as const, claim: "SUPPORTED" as const, reason: "", quote: "" }] : [];
    });
  const reversing = new Set(items.filter((item) => {
    // The exception's premise must stand in the question, word for word: not the judge's guess.
    const fact = comparable(String(item.fact ?? ""));
    const should = String(item.should ?? "").trim().toLocaleUpperCase("pl");
    const said = /^[\s*_#>-]*(tak|nie)(?![\p{L}])/iu.exec(answer)?.[1]?.toLocaleUpperCase("pl");
    return fact.length >= 5 && comparable(question).includes(fact) && !(said && said === should);
  }).map((item) => comparable(String(item.signature ?? ""))));
  for (const verdict of problems.verdicts) if (reversing.has(comparable(verdict.signature))) verdict.reverses = true;
  return { verdicts: [...agreed, ...problems.verdicts], rejected: problems.rejected };
}

// Words by which a provision takes back or limits its own rule.
const EXCEPTION = /chyba\s+że|z\s+wyjątkiem|wyjątkowo|jednak|nie\s+(?:wyłącza|stosuje|dotyczy|narusza|biegnie|rozpoczyna|może|można|jest|są|podlega|przysługuje|uchybia|traci|wygasa|obowiązuje|ulega)|(?:wyłącz|zawiesz|przeryw)\p{L}+/iu;

/** Whether the paragraph (§) of the wording that holds the quote is an exception. */
function quotesException(item: Record<string, unknown>, documents: CitedDocument[]): boolean {
  const quote = comparable(String(item.quote ?? ""));
  const document = documents.find((candidate) => comparable(candidate.signature) === comparable(String(item.signature ?? "")));
  const paragraph = document?.text.split(/(?=§\s*\d+\p{L}*\.\s)/u).find((part) => comparable(part).includes(quote));
  return EXCEPTION.test(paragraph ?? String(item.quote ?? ""));
}

const comparable = (value: string): string =>
  caretSuperscripts(value).normalize("NFKC").toLocaleLowerCase("pl").replace(/[.,;:()[\]{}]/g, " ").replace(/\s+/g, " ").trim();

export type StatuteItem = { document: CitedDocument; record: VerificationRecord };

/** Claims whose wording a source tool returned in the turn (already judged by the grounding check). */
export function claimsWithWording(sources: string[]): Set<string> {
  const claims = new Set<string>();
  for (const source of sources) {
    try {
      const record = JSON.parse(source) as { claim?: unknown; evidence?: unknown };
      if (typeof record.claim === "string" && typeof record.evidence === "string" && record.evidence.trim()) claims.add(comparable(record.claim));
    } catch {
      // not a verification record
    }
  }
  return claims;
}

const CODE = "KC|KPC|KK|KPK|KKW|KKS|KPA|KP|KRO|KSH|KW|KPW|PPSA";
const position = (url: string | undefined): string => /\/(DU|MP)\/(\d{4}\/\d+)(?!\d)/u.exec(url ?? "")?.slice(1).join("/") ?? "";
const journalOf = (record: VerificationRecord): string => {
  const [journal, year, number] = position(record.sourceUrl).split("/");
  return number ? `${journal === "MP" ? "M.P." : "Dz.U."} ${year} poz. ${number}` : "";
};
const codeOf = (claim: string): string => new RegExp(`\\s(${CODE})$`, "iu").exec(claim.trim())?.[1]?.toUpperCase() ?? "";
/** The act's name written in the record's claim ("art. 13 ust. 2 ustawy o kosztach sądowych …"). */
const nameOf = (claim: string): string => comparable(claim).replace(/^art\s+\S+(?:\s+(?:§|ust|pkt|lit|zd)\s+\S+)*\s*/u, "").replace(/^ustawy\s+/u, "");
/** One act: a code by its abbreviation (its two consolidated texts are one act), another by its place in the journal. */
const actOf = (record: VerificationRecord): string => codeOf(record.claim) || record.actDescriptor?.id || position(record.sourceUrl) || nameOf(record.claim);

/**
 * The record of the provision a line cites. An article number alone ("art. 5 u.p.n.o.") stands in many acts: 12 of
 * 13 objections of three recorded claims came from another act's article of the same number (art. 5 KC under a
 * sentence about payment terms), each with a paid correcting round. The act is taken from the words after the
 * reference, then from the marker on its line; when neither tells the acts read apart, the judge gets the wording of
 * each, by the act's name.
 */
function citedRecord(records: VerificationRecord[], reference: { claim: string; lineText: string; span?: string }): { record: VerificationRecord; text: string } | undefined {
  const read = (record: VerificationRecord | undefined) => (record ? { record, text: record.evidence! } : undefined);
  const cited = comparable(reference.claim);
  const written = reference.span ?? reference.claim;
  const code = codeOf(reference.claim);
  const unit = comparable(code ? reference.claim.trim().slice(0, -code.length) : reference.claim);
  const same = records.filter((record) => {
    const claim = comparable(record.claim);
    return claim === cited || (code ? claim === unit && !nameOf(record.claim) && actOf(record) === code : claim.startsWith(`${unit} `) && !/^(?:§|ust|pkt|lit|zd)\s/u.test(claim.slice(unit.length + 1)));
  });
  const acts = new Set(same.map(actOf));
  const at = reference.lineText.indexOf(written);
  const rest = at < 0 ? "" : reference.lineText.slice(at + written.length);
  // The words up to the next article, and the act closing an enumeration ("art. 21 i art. 126¹ § 3 KPC").
  const enumeration = /^(?:\s*(?:,|i|oraz|lub|albo|w\s+zw\.|w\s+związku\s+z|art\.|§|ust\.|pkt|lit\.|\d[\d\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰[\]]*))+/u.exec(rest)?.[0] ?? "";
  const after = rest.slice(enumeration.length, enumeration.length + 200).split(/(?<!\p{L})art\.\s*\d/iu)[0]!;
  const namedCode = code || (new RegExp(`^\\s*(${CODE})(?!\\p{L})`, "u").exec(after)?.[1] ?? "");
  const marked = new Set([...rest.matchAll(/\/(DU|MP)\/(\d{4}\/\d+)(?!\d)/gu)].map((match) => `${match[1]}/${match[2]}`));
  for (const match of rest.matchAll(/(Dz\.\s?U\.|M\.\s?P\.)\s*(?:z\s*)?(\d{4})\s*(?:r\.\s*)?poz\.\s*(\d+)/gu)) marked.add(`${match[1]!.startsWith("M") ? "MP" : "DU"}/${match[2]}/${match[3]}`);
  // A code only carried over from another line ("art. 5" after "art. 5 KC"): the marker beside the article decides.
  if (code && !codeOf(written)) {
    const elsewhere = records.filter((record) => marked.has(position(record.sourceUrl)) && actOf(record) !== code && new RegExp(`^${unit.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?! (?:§|ust|pkt|lit|zd) )(?: |$)`, "u").test(comparable(record.claim)));
    if (new Set(elsewhere.map(actOf)).size === 1) return read(elsewhere.at(-1));
  }
  if (namedCode) return read(same.filter((record) => actOf(record) === namedCode).at(-1));
  const named = comparable(after);
  const byName = same.filter((record) => {
    const name = nameOf(record.claim);
    return name.length > 8 && !codeOf(record.claim) && named.includes(name);
  });
  if (byName.length) return read(byName.at(-1));
  const byMarker = same.filter((record) => marked.has(position(record.sourceUrl)));
  if (new Set(byMarker.map(actOf)).size === 1) return read(byMarker.at(-1));
  if (acts.size > 1) {
    const last = [...acts].map((act) => same.filter((record) => actOf(record) === act).at(-1)!);
    return {
      record: last.at(-1)!,
      text: `(Artykuł o tym numerze odczytano w kilku aktach; oceniaj według brzmienia aktu, o którym mówi odpowiedź.)\n\n${last.map((record) => `[${record.actDescriptor?.title ?? (nameOf(record.claim) || journalOf(record))}] ${record.evidence!.trim()}`).join("\n\n")}`
    };
  }
  if (!acts.size) return undefined;
  // One act read, another one written next to the article ("art. 21 u.k.s.c." with only art. 21 KPC read).
  const only = same.at(-1)!;
  return codeOf(only.claim) && /^\s*(?:ustawy|rozporządzenia|\p{Lu}{2,}(?!\p{L})|(?:\p{Ll}{1,4}\.){2,})/u.test(after.replace(/^[\s*_]+/u, "")) ? undefined : read(only);
}

const articleOf = (claim: string): string => /^(?:art|§)\s+\S+/u.exec(comparable(claim))?.[0] ?? comparable(claim);
/** The answer speaks of the wording of an earlier date. */
const EARLIER_WORDING = /brzmieni\p{L}*\s+(?:obowiązując\p{L}*|sprzed|do\s+dnia|na\s+dzień|z\s+dnia|z\s+dat|przed)|przed\s+(?:zmian|nowelizacj)\p{L}*|obowiązując\p{L}*\s+(?:do|w\s+dni|w\s+dacie|w\s+chwili|na\s+dzień|przed)|(?:dawn|poprzedni|ówczesn)\p{L}*\s+brzmieni/iu;

/** Provisions the answer cites that the application verified with their wording, paired with the ledger record. */
export function statuteItems(answer: string, records: VerificationRecord[], skip: ReadonlySet<string> = new Set()): StatuteItem[] {
  const readable = records.filter(
    (record) => record.status === "VERIFIED" && typeof record.evidence === "string" && record.evidence.trim() && !skip.has(comparable(record.claim))
  );
  if (!readable.length) return [];
  // Another country's provisions carry the act's own number: matched by it, not by the first "art. 24" read.
  // The law in force decides about a provision read on two dates: check_case_law_currency reads it on the ruling's date
  // too, and art. 118 KC was judged by its text of 2005 (live 2026-12-27) - a right sentence refused, an outdated one
  // would have been confirmed. The earlier text is shown beside it only when the answer speaks of that wording.
  const polish = readable.filter((record) => !record.nationalActs);
  const articleKey = (record: VerificationRecord) => `${articleOf(record.claim)}\u0000${actOf(record)}`;
  const inForce = new Set(polish.filter((record) => !record.asOf).map(articleKey));
  const usable = polish.filter((record) => !record.asOf || !inForce.has(articleKey(record)));
  // The closing notes name acts of their own ("art. 6 ustawy o radcach prawnych"): judged as art. 6 KC (live test 2026-12-22).
  const footer = /\n(?:⚖️ \*\*Zastrzeżenie|⚠️ \*\*Przed podpisaniem)/u.exec(answer);
  const body = footer ? answer.slice(0, footer.index) : answer;
  const items: StatuteItem[] = [];
  const paragraphs = body.split(/\n\s*\n/u);
  const judged = new Set<string>();
  for (const reference of detectLegalReferences(body)) {
    if (reference.kind !== "statute" || /^article/iu.test(reference.claim)) continue;
    const cited = comparable(reference.claim);
    const found = citedRecord(usable, reference);
    if (!found) continue;
    const { record } = found;
    if (judged.has(`${cited}\u0000${actOf(record)}`)) continue;
    const claim = statuteClaim(paragraphs, reference.lineText, cited);
    if (claim === null) continue;
    const earlier = !record.asOf && EARLIER_WORDING.test(claim)
      ? polish.filter((item) => item.asOf && articleKey(item) === articleKey(record) && item.evidence !== record.evidence).at(-1)
      : undefined;
    const text = earlier ? `[Brzmienie obowiązujące]\n${found.text}\n\n[Brzmienie na ${earlier.asOf}]\n${earlier.evidence}` : found.text;
    judged.add(`${cited}\u0000${actOf(record)}`);
    // The same article of two acts ("art. 21" KPC and the act on court costs): each has its own verdict.
    const written = codeOf(reference.claim) && codeOf(reference.claim) !== actOf(record) && reference.span ? reference.span : reference.claim;
    const signature = items.some((item) => comparable(item.document.signature) === comparable(written)) ? `${written} (${journalOf(record) || record.claim})` : written;
    items.push({ record, document: { signature, kind: "statute", claim, text } });
  }
  const national = readable.filter((record) => record.nationalActs && record.kind === "statute");
  if (national.length) for (const reference of detectLegalReferences(body)) {
    const record = reference.kind === "statute" ? nationalRecord({ all: () => national }, reference) : undefined;
    if (!record || items.some((item) => item.record === record)) continue;
    items.push({ record, document: { signature: record.claim, kind: "statute", claim: claimAt(body, reference.line), text: record.evidence! } });
  }
  return items;
}

/** Only the claim matters for a provision: a provision cited as background may be off the question. */
export const statuteProblems = (check: SemanticCheck): SemanticVerdict[] =>
  check.verdicts.filter((verdict) => verdict.claim !== "SUPPORTED" && !(verdict.claim === "PARTIAL" && !verdict.reverses && OTHER_ACTS_ONLY.test(verdict.quote.trim())));
// "Przepisy szczególne mogą przewidywać inne terminy" left out of a right 14-day term (live test
// 2026-12-23): a reference to other acts, which says nothing against the thesis.
const OTHER_ACTS_ONLY = /^(?:§\s*\d+\p{L}*\.?\s*)?Przepisy\s+szczególne\s+mogą\s+(?:przewidywać|określać|stanowić)[^.]*\.?$/iu;

export function statuteCorrectionPrompt(problems: SemanticVerdict[]): string {
  return [
    "KONTROLA TREŚCI PRZEPISÓW (aplikacja, na podstawie brzmienia pobranego z ELI):",
    ...problems.map(
      (problem) =>
        `- ${problem.signature}: twierdzenie ${problem.claim === "UNSUPPORTED" ? "NIE WYNIKA z brzmienia przepisu" : "wynika z brzmienia tylko częściowo"}.${problem.reverses ? " POMINIĘTY WYJĄTEK ODWRACA ODPOWIEDŹ przy faktach z pytania: popraw wniosek, także w pierwszym zdaniu." : ""}${problem.thesis ? ` Teza odpowiedzi: „${problem.thesis}”.` : ""} ${problem.reason} Brzmienie przepisu: „${problem.quote}”`
    ),
    "Popraw odpowiedź: tezę, której przepis nie zawiera, usuń albo zastąp tym, co przepis rzeczywiście stanowi. Jeżeli tezę wspiera inny przepis, powołaj go z nazwą aktu — aplikacja zweryfikuje go w ELI. Nie przypisuj przepisowi treści z pamięci. Pozostałe części odpowiedzi zostaw bez zmian i podaj pełną poprawioną odpowiedź."
  ].join("\n");
}

/** The mark shown instead of ✅ when the correction round did not fix the claim. */
export function statuteContentWarning(problem: SemanticVerdict): string {
  const quote = problem.quote.replace(/\s+/g, " ").replace(/[[\]]/g, "").trim();
  return `⚠️ [PRZEPIS ODCZYTANY, TEZA ${problem.claim === "UNSUPPORTED" ? "NIEPOTWIERDZONA" : problem.reverses ? "POMIJA WYJĄTEK, KTÓRY ODWRACA WNIOSEK" : "POTWIERDZONA CZĘŚCIOWO"}: ${problem.reason.replace(/[[\]]/g, "")} Brzmienie: „${quote}”]`;
}

/**
 * After every gate: on a line with the warning, the provision's own ✅ marker becomes a plain
 * source mark — the provision and its wording were read (the link stays), the thesis was not
 * confirmed, so no ✅ stands next to it. Markers of other provisions on the line stay.
 */
export function demoteContradictedMarkers(text: string, contradicted: ReadonlyArray<{ warning: string; marker: string }>): string {
  if (!contradicted.length) return text;
  return text
    .split("\n")
    .map((line) => {
      let out = line;
      for (const item of contradicted) {
        if (!out.includes(item.warning) || !out.includes(item.marker)) continue;
        const inner = item.marker.replace(/^✅\s*\[VER:\s*/u, "").replace(/\]$/u, "");
        out = out.split(item.marker).join(`[ŹRÓDŁO BRZMIENIA: ${inner}]`);
      }
      return out;
    })
    .join("\n");
}

/**
 * The full note once, at the provision's first citation; the next ones only point to it (live test
 * 2026-12-22: the same 260 characters stood on 14 lines of one answer).
 */
export function shortenRepeatedStatuteWarnings(text: string, warnings: ReadonlyArray<{ claim: string; warning: string }>): string {
  let out = text;
  for (const item of warnings) {
    const at = out.indexOf(item.warning);
    if (at < 0) continue;
    const end = at + item.warning.length;
    const status = /TEZA (?:NIEPOTWIERDZONA|POTWIERDZONA CZĘŚCIOWO|POMIJA WYJĄTEK, KTÓRY ODWRACA WNIOSEK)/u.exec(item.warning)?.[0] ?? "TEZA NIEPOTWIERDZONA";
    out = out.slice(0, end) + out.slice(end).split(item.warning).join(`⚠️ [PRZEPIS ODCZYTANY, ${status}: uwaga wyżej, ${item.claim}]`);
  }
  return out;
}

/**
 * A letter for the court carries no note of the application (user, 2026-11-20: a warning on
 * art. 233 § 2 stood in the letter's text). When the answer holds a letter, each provision's
 * warning leaves its line (the provision keeps the plain source mark set by
 * demoteContradictedMarkers) and is listed after the answer, outside the letter; an answer
 * without a letter keeps the warning next to the provision.
 */
export function moveStatuteWarningsOutOfLetter(text: string, warnings: ReadonlyArray<{ claim: string; warning: string }>, hasLetter: boolean): string {
  if (!hasLetter || !warnings.length) return text;
  let out = text;
  const moved: string[] = [];
  for (const item of warnings) {
    if (!out.includes(item.warning)) continue;
    out = out.split(item.warning).join("").replace(/[ \t]+(?=\n|$)/gu, "");
    moved.push(`- ${item.claim}: ${item.warning}`);
  }
  if (!moved.length) return out;
  return `${out.trimEnd()}\n\nKontrola treści przepisów (poza pismem; popraw w piśmie przed złożeniem):\n${moved.join("\n")}`;
}
