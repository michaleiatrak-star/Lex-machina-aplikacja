import type { NormalizedToolCall, NormalizedToolResult, NormalizedToolSchema } from "../providers/types.js";
import type { VerificationLedger } from "../verification-ledger.js";
import { subjectOf } from "./meaning.js";
import { CANDIDATES, questionLanguage, type Candidate, type StatuteWords } from "./own-language.js";
import type { PolishTopics } from "./polish-topics.js";
import { actNumbers, countryCaseNumbers, namedActs } from "./references.js";
import type { NationalChange, NationalDoc, NationalLawStore, NationalUnit } from "./store.js";

/** The model's tools over the chosen country's database: acts, one article with what changed it, judgments on demand. */
const SEARCH = "search_country_law";
const READ = "read_country_law";
const JUDGMENTS = "search_country_judgments";
const RECENT = "recent_country_law";
export const NATIONAL_RAG_TOOLS = [SEARCH, READ, JUDGMENTS, RECENT];
const MAX_CHARS = 24_000;
const MAX_CHANGES = 8;
const FETCH_MS = 60_000;
// The provisions read for a question before the model starts; what is not held by then is left to the tools.
const JUDGMENTS_MS = 8_000;
/**
 * Words of a language no model here knows lead, its translation adds. Measured 2026-12-24 on 44 questions in Kinyarwanda,
 * the right article among the first 1/4/8: own words 25/34/35, translation at equal terms 17/34/37, this 25/37/40.
 */
const OWN_WORDS_WEIGHT = 5;
const PRELOAD_MS = 20_000;
/** Of an article shown for the choice: its heading and what it begins with. */
const CANDIDATE_CHARS = 130;

const string = (description: string) => ({ type: "string", description });
const tool = (name: string, description: string, required: string[], properties: Record<string, unknown>): NormalizedToolSchema => ({ type: "function", function: { name, description, parameters: { type: "object", additionalProperties: false, required, properties } } });

const VERBS: Record<NationalChange["kind"], string> = { AMENDS: "zmienia", REPEALS: "uchyla", REPEALS_PART: "uchyla w części" };
const CITED_WEIGHT = 1.3;
const OWN_WORDING = 1_500;
/** Of the list by meaning (meaning.ts) against one list by words. */
const MEANING_WEIGHT = 2;
type Wanted = { ref: string; unit: string; about: string };
/** Lists as one, by rank and the list's weight: an article several name goes first. */
function fused(lists: Array<[weight: number, list: Wanted[]]>): Wanted[] {
  const found = new Map<string, Wanted & { score: number }>();
  for (const [weight, list] of lists) list.forEach((item, rank) => {
    const key = `${item.ref}|${item.unit}`, known = found.get(key);
    found.set(key, { ...item, about: known?.about || item.about, score: (known?.score ?? 0) + weight / (rank + 5) });
  });
  return [...found.values()].sort((a, b) => b.score - a.score);
}
const said = (value: unknown): string => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

/** Article numbers as the model may write them: "Article 25", "art. 25", "25, 27-29", "s. 3". */
export function wantedUnits(value: string): Set<string> {
  const wanted = new Set<string>();
  for (const part of value.toLowerCase().replace(/\b(?:articles?|art|ingingo|paragraphs?|par|ust)\b\.?|§/gu, " ").split(/[,;]|\band\b|\bi\b|\boraz\b/u)) {
    const range = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/u.exec(part);
    if (range) for (let n = Number(range[1]); n <= Math.min(Number(range[2]), Number(range[1]) + 60); n++) wanted.add(String(n));
    else if (part.trim()) wanted.add(part.replace(/\s+/gu, " ").trim());
  }
  return wanted;
}
export const unitNumber = (unit: string): string => unit.toLowerCase().replace(/^(?:articles?|art|ingingo)\b\.?\s*/u, "").trim();

/** Rank of the source (JUR:hierarchia-zrodel): the official gazette's acts first; a court's judgment and an authority's own publication or copy second. */
export const sourceRank = (doc: Pick<NationalDoc, "section">): "R1" | "R2A" => (doc.section === "act" || doc.section === "repealed" ? "R1" : "R2A");

/** The provisions of an amending act that speak of this article. */
export function provisionsOn(units: NationalUnit[], article: string): NationalUnit[] {
  const about = new RegExp(`\\barticles?\\s+(?:\\d+\\p{L}*(?:\\s+(?:bis|ter|quater))?\\s*(?:,|and|to)\\s*)*${article.replace(/[^\p{L}\d ]/gu, "").replace(/ /gu, "\\s+")}(?!\\d|\\s*(?:bis|ter|quater)\\b)`, "iu");
  return units.filter((unit) => about.test(unit.heading) || about.test(unit.text.slice(0, 400)));
}

export class NationalRagToolRuntime {
  private readonly read: Array<{ claim: string; evidence: string }> = [];
  private readonly events: Array<{ tool: string; target: string; ok: boolean }> = [];
  private appendix: { language: string; provisions: Wanted[] } | null = null;
  /** The article chosen for the question: the judgments are looked for by its heading. */
  private leading: Wanted | null = null;

  constructor(
    private readonly store: NationalLawStore,
    private readonly offline = false,
    /** The turn's record of verified references, and the packages' abbreviations of an act by its document. */
    private readonly verified?: { ledger: VerificationLedger; abbreviations: Map<string, string[]> },
    /** Articles for a question in Polish, from the country's modules. */
    private readonly topics?: PolishTopics
  ) {}

  /** A provision or judgment read from the official portal: verified for this answer, with its address. */
  private record(doc: NationalDoc, unit: string, evidence: string): void {
    // A reading of a scan proves no wording.
    if (this.store.readByOcr(doc.id)) return;
    if (!this.verified || !evidence.trim()) return;
    const judgment = doc.section === "judgment" || doc.section === "report";
    if (judgment ? !doc.caseNo : doc.section === "guidance" && doc.type !== "customs act") return;
    this.verified.ledger.add({
      claim: judgment ? doc.caseNo : `art. ${unit} ${doc.name}`,
      kind: judgment ? "case" : "statute",
      status: "VERIFIED",
      sourceUrl: doc.url,
      sourceTier: sourceRank(doc),
      fetchedAt: this.store.fetchedAt(doc.id) ?? new Date().toISOString(),
      verificationMethod: "web_fetch",
      nationalActs: judgment ? [] : [...(doc.type === "customs act" ? ["EACCMA"] : []), doc.number.split("|")[0]!, ...(this.verified.abbreviations.get(doc.ref) ?? [])].filter(Boolean),
      ...(judgment ? { caseScope: "FULL_TEXT" as const, caseSignature: doc.caseNo } : {}),
      evidence
    });
  }

  handles(name: string): boolean {
    return NATIONAL_RAG_TOOLS.includes(name) || this.own(name) !== undefined;
  }
  private own(name: string) {
    return this.store.source.tools?.find((item) => item.name === name);
  }

  schemas(): NormalizedToolSchema[] {
    const { name, languages, language } = this.store.source;
    return [
      tool(SEARCH, `Search the wording of the acts in force of ${name} held locally from the official gazette portal. Query in the acts' language (${language}). Returns act, number, address, article and a snippet.`, ["query"], {
        query: string("Words of the provision, in the acts' language."),
        act: string("Optional: search inside one act (number, title or address).")
      }),
      tool(READ, `Read an act or a judgment of ${name}: one article, several ("25, 27-29") or a part of the text. An article comes with the later acts that changed or repealed it. A judgment (or a repealed act) not held yet is downloaded from the portal.`, ["document"], {
        document: string("Act number, title, case number, or the portal address from a search result."),
        unit: string("Article or paragraph numbers, e.g. '25' or '25, 27-29'. Without it: the table of contents (act) or the text from its beginning (judgment)."),
        from: { type: "integer", description: "Judgment or long act: continue from this position (field `next` of the previous answer)." },
        language: { type: "string", enum: languages }
      }),
      tool(JUDGMENTS, `Find judgments of the courts of ${name} on the official portal (case number, party, or words in the judgments' language). Read the one you rely on with ${READ}.`, ["query"], {
        query: string("Case number or key words.")
      }),
      tool(RECENT, `What changed lately in the law of ${name}: acts published on the official portal since a day, newest first, each with what it amends. Read the one that matters with ${READ}.`, ["since"], {
        since: string("YYYY-MM-DD."), topic: string(`Optional words of the title, in English or as in the title (${language}).`)
      }),
      ...(this.store.source.tools ?? []).map((item) => tool(item.name, item.description, item.required, item.properties))
    ];
  }

  systemPromptAppendix(): string {
    const { source } = this.store;
    const status = this.store.status();
    return [
      `# BAZA PRAWA KRAJU: ${source.name.toUpperCase()} (${source.portal})`,
      `Lokalnie: teksty ${status.actsWithText} z ${status.acts} obowiązujących aktów${status.actsWithText < status.acts ? " (reszta pobiera się w tle, a przy odczycie od razu)" : ""}; orzeczenia ${status.judgmentsWithText} z ${status.judgments}${status.judgmentsWithText < status.judgments ? " (brakujące pobierają się przy odczycie)" : ""}.`,
      `Brzmienie przepisu bierz z ${READ} (numeru artykułu nie znasz: ${SEARCH}), nigdy z pamięci. Orzeczenie: ${JUDGMENTS}, potem ${READ}; bez odczytu nie powołuj sygnatury ani tezy.`,
      ...(status.guidance ? [`Praktyka organów (${status.guidanceWithText} z ${status.guidance} tekstów): pole guidance wyniku ${SEARCH}, odczyt przez ${READ}. To stanowisko organu, nie przepis.`] : []),
      source.note
    ].join("\n");
  }

  /** The nearest articles; one the country's modules name goes before an unknown one with the same words. */
  private nearest(question: string, language: string) {
    const cited = this.topics?.cited?.();
    return this.store.nearest(question, language, 80)
      .map((item) => ({ ...item, score: item.score * (cited?.has(`${item.ref}|${item.unit}`) ? CITED_WEIGHT : 1) }))
      .sort((a, b) => b.score - a.score);
  }

  /**
   * The provisions the country's modules name for the question, read before the model answers — as Polish law's texts
   * come from the ELI copy. A small local model does not call the tools: without the text Mistral made two acts up
   * (live test 2026-12-24, "Ilu dyrektorów musi mieć spółka?").
   */
  async provisionsPrompt(question: string, limits: { articles: number; chars: number; article: number; small?: boolean }, words: StatuteWords | null = null, choose?: (candidates: Candidate[]) => Promise<number[]>): Promise<string | null> {
    if (!this.topics) return null;
    const { name, portal } = this.store.source;
    // Polish: the articles the modules name. A language of the acts: the articles nearest in it by words.
    const language = questionLanguage(question, this.store.source);
    const nearest = (text: string, lang: string): Wanted[] => this.nearest(text, lang).map((item) => ({ ref: item.ref, unit: item.unit, about: "" }));
    const english = this.store.source.language;
    const meaning = ((await this.store.meaning?.nearest(words ? `${words.terms} ${words.question}`.trim() : language === english ? question : "")) ?? []).map((item) => ({ ...item, about: "" }));
    const found = words
      ? fused([
          // Kinyarwanda and French find their own articles; the modules' choice for a question in Polish is the weaker half.
          language ? [language === english ? 1 : language === this.store.source.glossary?.language ? OWN_WORDS_WEIGHT : 2, nearest(question, language)] : [1, this.topics(question)],
          [1, nearest(words.question, english)],
          [MEANING_WEIGHT, meaning],
          ...(words.terms ? [[1, nearest(words.terms, english)], [1, nearest(`${words.terms} ${words.question}`, english)]] as Array<[number, Wanted[]]> : [])
        ])
      : language
        ? (meaning.length ? fused([[1, nearest(question, language)], [MEANING_WEIGHT, meaning]]) : nearest(question, language)).filter((item, index, all) => all.slice(0, index).filter((other) => other.ref === item.ref).length < 2) // at most two of one act
        : this.topics(question);
    const chosen = choose ? await this.chosen(found.slice(0, CANDIDATES), choose) : [];
    const wanted = [...chosen, ...found.filter((item) => !chosen.includes(item))].slice(0, limits.articles);
    this.leading = chosen[0] ?? null;
    this.appendix = limits.small && language === "rw" ? { language, provisions: wanted } : null;
    const blocks: string[] = [];
    let room = limits.chars, open = true;
    const work = (async () => {
      for (const item of wanted) {
        const doc = this.store.byRef(item.ref);
        if (!doc || room < 400 || !open) continue;
        const answer = await this.readDocument({ document: doc.url, unit: item.unit }).catch(() => null);
        const articles = (answer?.articles ?? []) as Array<{ unit: string; heading: string; text: string; changedLater?: Array<{ act: string; date?: string; text: string }> }>;
        for (const article of articles) {
          if (!open) return;
          const changes = (article.changedLater ?? []).map((change) => `ZMIENIONE przez ${change.act}${change.date ? `, ogłoszona ${change.date}` : ""} (obowiązuje to brzmienie; dla zdarzenia sprzed wejścia zmiany w życie: brzmienie wcześniejsze):\n${change.text}`).join("\n");
          const text = [changes, article.text].filter(Boolean).join("\nBrzmienie pierwotne:\n").replace(/[ \t]*\n[ \t]*/gu, "\n");
          const size = Math.min(limits.article, room);
          blocks.push(`[${doc.name}, ${doc.date}] ${doc.url} — art. ${unitNumber(article.unit)}\n${item.about ? `Co reguluje (moduł, nie brzmienie): ${item.about}\n` : ""}${text.length > size ? `${text.slice(0, size)} […] (całość: ${READ})` : text}`);
          room -= Math.min(text.length, size);
          this.events.push({ tool: READ, target: `${doc.url} art. ${unitNumber(article.unit)} (aplikacja)`, ok: true });
        }
      }
    })();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, PRELOAD_MS); })]).finally(() => clearTimeout(timer));
    open = false;
    return [
      `# PRZEPISY DLA TEGO PYTANIA (${name}, ${portal}; odczytała aplikacja)`,
      blocks.length
        ? `Odpowiedź opieraj na tych tekstach. Przy przepisie podaj artykuł, pełną nazwę aktu z numerem i adres. Nie podawaj innego aktu, numeru ani liczby z pamięci. Gdy teksty nie wystarczą: ${SEARCH}, ${READ}; gdy i to nie wystarczy, napisz, czego nie ustalono.`
        : `Aplikacja nie dobrała przepisu. Znajdź go ${SEARCH} i odczytaj ${READ}; bez odczytu nie podawaj aktu, numeru ani treści przepisu, napisz, że go nie ustalono.`,
      ...(this.appendix && blocks.length ? [`The question is in Kinyarwanda. Answer in English, in short sentences; the application adds the official Kinyarwanda wording of the article you cite.`] : []),
      ...blocks
    ].join("\n\n");
  }

  /** The articles the model picked from the found ones, by their heading and first words. */
  private async chosen(found: Wanted[], choose: (candidates: Candidate[]) => Promise<number[]>): Promise<Wanted[]> {
    const english = this.store.source.language, units = new Map<string, NationalUnit[]>();
    const candidates = found.map((item) => {
      const doc = this.store.byRef(item.ref);
      if (doc && !units.has(item.ref)) units.set(item.ref, this.store.units(doc.id, english));
      const unit = units.get(item.ref)?.find((other) => other.unit === item.unit);
      return { act: doc ? (subjectOf(doc.name) || doc.name).slice(0, 60) : item.ref, text: (unit?.text ?? `${item.unit} ${item.about}`).replace(/\s+/gu, " ").trim().slice(0, CANDIDATE_CHARS) };
    });
    return (await choose(candidates).catch(() => [])).flatMap((index) => found[index] ?? []);
  }

  /**
   * A small local model writes no Kinyarwanda (2026-12-24: 4 of 6 answers were made-up words, 3 of them with the right
   * article in hand). It answers in English and the official wording of the articles it names is added here, unchanged.
   */
  ownWording(answer: string): string | null {
    if (!this.appendix) return null;
    const { language, provisions } = this.appendix;
    const numbers = new Set(actNumbers(answer));
    const quotes = provisions.flatMap(({ ref, unit }) => {
      const doc = this.store.byRef(ref), article = unitNumber(unit);
      if (!doc || !actNumbers(`${doc.name} ${doc.number}`).some((number) => numbers.has(number)) || !new RegExp(`(?:articles?|art\\.?|ingingo ya)\\s*${article.replace(/[^\p{L}\d ]/gu, "")}(?!\\d)`, "iu").test(answer)) return [];
      const text = this.store.units(doc.id, language).find((item) => unitNumber(item.unit) === article)?.text.replace(/\s+/gu, " ").trim();
      return text ? [`> ${text.length > OWN_WORDING ? `${text.slice(0, OWN_WORDING)} […]` : text}\n> ${doc.url}`] : [];
    });
    return quotes.length ? `**Ikinyarwanda (Igazeti ya Leta):**\n\n${quotes.slice(0, 2).join("\n\n")}` : null;
  }

  /**
   * What Polish law gets from the portals by itself: judgments on the provisions of the question, and the state of the
   * cases and acts the client's files cite. A list to read from, no proof of a thesis.
   */
  async judgmentsPrompt(question: string, files: string): Promise<string | null> {
    const cited = [...new Set(countryCaseNumbers(files))].slice(0, 8).map((number) => {
      const doc = this.store.find(number, true).find((item) => this.store.source.caseKey(item.caseNo) === this.store.source.caseKey(number));
      return doc ? `- ${number}: ${doc.name}, ${doc.court}, ${doc.date}, ${doc.url}` : `- ${number}: brak na liście portalu (OUT_OF_SCOPE; nie dowodzi, że orzeczenia nie ma)`;
    });
    const unknown = this.unknownActs(files).slice(0, 8).map((number) => `- akt ${number}: brak na urzędowej liście aktów (sprawdź numer z autorem pisma)`);
    const language = questionLanguage(question, this.store.source);
    const first = this.leading ?? (language ? this.nearest(question, language)[0] : this.topics?.(question)[0]);
    const doc = first ? this.store.byRef(first.ref) : undefined;
    const heading = doc && first ? this.store.units(doc.id, this.store.source.language).find((unit) => unit.unit === first.unit)?.heading.replace(/^[^:]*:\s*/u, "") : "";
    let timer: NodeJS.Timeout | undefined;
    const found = heading && !this.offline
      ? await Promise.race([this.store.searchJudgments(heading, { limit: 4 }), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), JUDGMENTS_MS); })]).catch(() => null).finally(() => clearTimeout(timer))
      : null;
    const hits = (found?.hits ?? []).filter(({ doc: item }) => item.caseNo).map(({ doc: item, excerpt }) => `- ${item.caseNo}, ${item.court}, ${item.date}, ${item.url}${excerpt ? `\n  fragment z wyszukiwarki: ${excerpt.slice(0, 300)}` : ""}`);
    if (!cited.length && !unknown.length && !hits.length) return null;
    return [
      ...(cited.length || unknown.length ? ["# POWOŁANIA Z PLIKÓW KLIENTA (sprawdziła aplikacja na liście urzędowej)", ...cited, ...unknown] : []),
      ...(hits.length ? [`# ORZECZENIA DO SPRAWDZENIA (portal, hasło „${heading}”)`, `Nieodczytane: tezę i sygnaturę podaj dopiero po ${READ}; bez związku ze sprawą pomiń.`, ...hits] : [])
    ].join("\n");
  }

  /** Acts the answer names by a number the country's official list does not have: made up or misnumbered. */
  unknownActs(answer: string): string[] {
    if (!this.store.catalogueAt()) return [];
    return namedActs(answer).filter((number) => !this.store.find(number).some((doc) => actNumbers(`${doc.name} ${doc.number}`).includes(number)));
  }

  /** What was read, for the quote check of this turn. */
  readings(): Array<{ claim: string; evidence: string }> {
    return [...this.read];
  }
  auditEvents(): Array<{ tool: string; target: string; ok: boolean }> {
    return [...this.events];
  }

  async runTools(calls: NormalizedToolCall[]): Promise<NormalizedToolResult[]> {
    return Promise.all(calls.map(async (call) => {
      const target = said(call.input.document) || said(call.input.query) || call.name;
      try {
        const answer = call.name === SEARCH ? await this.search(call.input) : call.name === READ ? await this.readDocument(call.input) : call.name === JUDGMENTS ? await this.judgments(call.input) : call.name === RECENT ? await this.recent(call.input) : await this.own(call.name)!.run(call.input, this.store.http);
        this.events.push({ tool: call.name, target, ok: answer.status === "OK" });
        return { tool_use_id: call.id, content: JSON.stringify(answer) };
      } catch (error) {
        // A scan takes the OCR longer than one call waits; it goes on, and the next reading finds the text.
        const reading = this.store.reading();
        if (error instanceof Error && error.message === "NATIONAL_SOURCE_TIMEOUT" && reading) {
          this.events.push({ tool: call.name, target, ok: false });
          return { tool_use_id: call.id, content: JSON.stringify({ status: "READING", instruction: "Dokument jest jeszcze czytany (OCR skanu trwa kilka minut). Zajmij się resztą i odczytaj go ponownie; jeśli nadal nie będzie gotowy, podaj adres, oznacz treść jako niezweryfikowaną i poproś o powtórzenie pytania za kilka minut." }) };
        }
        this.events.push({ tool: call.name, target, ok: false });
        return { tool_use_id: call.id, content: JSON.stringify({ status: "ERROR", error: (error instanceof Error ? error.message : String(error)).slice(0, 200), instruction: "Źródło nie odpowiedziało. Napisz, czego nie sprawdzono; nie podawaj brzmienia z pamięci." }), is_error: true };
      }
    }));
  }

  private card(doc: NationalDoc): Record<string, unknown> {
    const law = doc.section === "act" || doc.section === "repealed";
    const changes = law ? this.store.changes(doc) : [];
    const ended = doc.section === "repealed" || changes.some((item) => item.kind === "REPEALS");
    return {
      title: doc.name, date: doc.date, url: doc.url,
      ...(this.store.readByOcr(doc.id) ? { scan: "Tekst odczytany przez OCR ze skanu: może zawierać błędy, numery i kwoty porównaj z oryginałem; bez statusu zweryfikowany." } : {}),
      ...(law ? { number: doc.number.split("|")[0] || undefined, type: doc.type, state: ended ? "UCHYLONY" : "OBOWIĄZUJE (wg portalu)" } : { ...(doc.section === "guidance" ? { kind: doc.kind, publisher: doc.category } : { caseNumber: doc.caseNo, court: doc.court, kind: doc.kind }) }),
      ...(changes.length ? { changedBy: changes.slice(0, MAX_CHANGES).map((item) => `${VERBS[item.kind]}: ${item.doc.name} (${item.doc.date}) ${item.doc.url}`) } : {})
    };
  }

  /** Waits for a list (first use) and a text, both with a limit: a slow portal is named, not waited for without end. */
  private async within<T>(work: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("NATIONAL_SOURCE_TIMEOUT")), FETCH_MS); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  private async listed(): Promise<void> {
    if (!this.store.catalogueAt() && !this.offline) await this.within(this.store.refreshCatalogue());
  }
  private async text(doc: NationalDoc): Promise<void> {
    if (doc.textStatus !== "TEXT" && !this.offline) await this.within(this.store.ensureText(doc.id, true));
  }

  private async recent(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const since = said(input.since);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(since) || Number.isNaN(Date.parse(since))) return { status: "ERROR", error: "COUNTRY_RECENT_INPUT" };
    await this.listed();
    const { total, acts } = this.store.recent(since, said(input.topic));
    const listed = this.store.catalogueAt()?.slice(0, 10) ?? null;
    return {
      status: total ? "OK" : "NOT_FOUND", total, listOf: listed,
      acts: acts.map((doc) => ({ title: doc.name, date: doc.date, number: doc.number.split("|")[0] || undefined, type: doc.type, url: doc.url, changes: this.store.changedBy(doc).map((item) => item.name) })),
      instruction: `Podaj, że lista portalu pochodzi z dnia ${listed ?? "nieustalonego"}; późniejszych aktów nie obejmuje. Data to dzień publikacji na portalu, nie wejścia w życie.${total > acts.length ? ` Pokazano ${acts.length} z ${total}: zawęź temat albo datę.` : ""}`
    };
  }

  private async search(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.listed();
    const query = said(input.query), act = said(input.act);
    const within = act ? this.store.find(act)[0] : undefined;
    if (act && !within) return { status: "NOT_FOUND", instruction: `Nie ma aktu „${act}” na liście. Szukaj bez pola act.` };
    if (within) await this.text(within);
    const lang = questionLanguage(query, this.store.source) ?? this.store.source.language;
    const hits = this.store.search(query, { limit: 12, lang, ...(within ? { doc: within.id, sections: [within.section] } : {}) });
    const titles = within ? [] : this.store.find(query).filter((doc) => doc.section !== "repealed").slice(0, 5);
    const guidance = within ? [] : this.store.search(query, { limit: 6, sections: ["guidance"] });
    const status = this.store.status();
    const provisions = within ? [] : (this.topics?.(query) ?? []).flatMap((item) => {
      const doc = this.store.byRef(item.ref);
      return doc ? [{ act: doc.name, number: doc.number.split("|")[0], url: doc.url, unit: item.unit, about: item.about }] : [];
    });
    return {
      status: hits.length || titles.length || guidance.length || provisions.length ? "OK" : "NOT_FOUND",
      ...(provisions.length ? { provisions, provisionsNote: `Przepisy wskazane przez moduły tego kraju dla pytania po polsku. Opis (about) to nie brzmienie: odczytaj każdy przez ${READ}, zanim go powołasz.` } : {}),
      hits: hits.map((hit) => ({ act: hit.doc.name, number: hit.doc.number.split("|")[0], url: hit.doc.url, unit: hit.unit, heading: hit.heading, snippet: hit.snippet })),
      ...(guidance.length ? { guidance: guidance.map((hit) => ({ document: hit.doc.name, kind: hit.doc.type, sourceRank: "RZĄD 2A", date: hit.doc.date, url: hit.doc.url, unit: hit.unit, heading: hit.heading, snippet: hit.snippet })) } : {}),
      ...(titles.length ? { actsByTitle: titles.map((doc) => ({ act: doc.name, date: doc.date, url: doc.url })) } : {}),
      textsHeld: `${status.actsWithText}/${status.acts}`,
      ...(hits.length || provisions.length ? {} : { instruction: `Brak trafień w pobranych tekstach. Użyj innych słów w języku aktów (${this.store.source.language}) albo odczytaj akt po tytule; to nie dowodzi braku przepisu.` })
    };
  }

  private async judgments(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.listed();
    const found = await this.store.searchJudgments(said(input.query), { offline: this.offline });
    return {
      status: found.hits.length ? "OK" : "NOT_FOUND",
      searched: found.portal ? "portal i lista lokalna" : "tylko lista lokalna (portal nie odpowiedział)",
      total: found.total,
      judgments: found.hits.map(({ doc, excerpt }) => ({ ...this.card(doc), excerpt })),
      ...(found.hits.length ? {} : { instruction: "Brak trafień nie dowodzi, że orzeczenia nie ma: poza zakresem portalu oznacz je jako OUT_OF_SCOPE." })
    };
  }

  private async readDocument(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.listed();
    const reference = said(input.document), unit = said(input.unit);
    // "RCOMAA 00007/2025/CA" is a case, "22/2018" an act: the kind the reference finds.
    const acts = this.store.find(reference), cases = acts.some((doc) => doc.section === "act") && this.store.source.actNumber(reference) ? [] : this.store.find(reference, true);
    const named = this.store.source.caseKey(reference) && cases.some((doc) => this.store.source.caseKey(doc.caseNo) === this.store.source.caseKey(reference));
    const found = named ? cases : acts.length ? acts : cases;
    if (!found.length) return { status: "NOT_FOUND", instruction: `Nie ma „${reference}” na liście portalu. Sprawdź numer (${SEARCH}, ${JUDGMENTS}); nie powołuj dokumentu, którego nie odczytano.` };
    const doc = found[0]!;
    const others = found.slice(1, 6).map((item) => ({ title: item.name, date: item.date, url: item.url }));
    await this.text(doc);
    const held = this.store.languagesHeld(doc.id);
    const language = [said(input.language), this.store.source.language, ...held].find((item) => held.includes(item));
    if (!language) return { status: "NO_TEXT", ...this.card(doc), instruction: "Dokument na portalu jest skanem, którego OCR nie odczytał (brak komponentu OCR albo słaby skan). Podaj adres i oznacz przepis jako niezweryfikowany." };
    const units = this.store.units(doc.id, language);
    const head = { status: "OK", ...this.card(doc), sourceRank: sourceRank(doc) === "R1" ? "RZĄD 1" : "RZĄD 2A", language, languagesHeld: held, readAt: this.store.fetchedAt(doc.id), ...(others.length ? { otherMatches: others } : {}) };
    const law = doc.section === "act" || doc.section === "repealed";
    if (unit) {
      const wanted = wantedUnits(unit);
      // A tariff heading ("1006", "1006.30") stands for all its lines.
      const chosen = units.filter((item) => wanted.has(unitNumber(item.unit)) || (doc.type === "tariff" && [...wanted].some((code) => /^\d{4}(?:\.\d{2})?$/u.test(code) && item.unit.startsWith(`${code}.`))));
      if (!chosen.length) return { ...head, status: "UNIT_NOT_FOUND", units: `${units[0]?.unit} – ${units.at(-1)?.unit}`, instruction: "Nie ma takiej jednostki w tekście. Sprawdź numer w spisie (odczyt bez pola unit)." };
      let room = MAX_CHARS;
      const out: unknown[] = [];
      for (const item of chosen) {
        if (room <= 0) break;
        const laterChanges = law ? await this.changesOf(doc, unitNumber(item.unit)) : [];
        this.read.push({ claim: `art. ${unitNumber(item.unit)} (${doc.name.slice(0, 120)})`, evidence: item.text }, ...laterChanges.map((change) => ({ claim: `${change.unit} (${change.act.slice(0, 120)})`, evidence: change.text })));
        this.record(doc, unitNumber(item.unit), [item.text, ...laterChanges.map((change) => change.text)].join("\n"));
        out.push({ unit: item.unit, heading: item.heading, text: item.text.slice(0, room), ...(laterChanges.length ? { changedLater: laterChanges, warning: "Obowiązuje brzmienie z najnowszej zmiany, nie z pola text." } : {}) });
        room -= item.text.length;
      }
      return { ...head, articles: out, ...(out.length < chosen.length ? { omitted: chosen.slice(out.length).map((item) => item.unit) } : {}) };
    }
    const from = Math.max(0, Math.trunc(Number(input.from) || 0));
    if (law && !from && units.length > 1) return { ...head, contents: units.map((item) => `${item.unit}${item.heading ? `: ${item.heading}` : ""}`).slice(0, 400), instruction: "To spis jednostek. Brzmienie: ten sam dokument z polem unit." };
    let room = MAX_CHARS, at = from;
    const parts: NationalUnit[] = [];
    for (; at < units.length && (room > 0 || !parts.length); at++) {
      parts.push({ ...units[at]!, text: units[at]!.text.slice(0, MAX_CHARS) });
      room -= units[at]!.text.length;
    }
    if (!law) this.record(doc, "", parts.map((item) => item.text).join("\n"));
    for (const item of parts) this.read.push({ claim: `${doc.caseNo || doc.name.slice(0, 120)} ${item.unit}`, evidence: item.text });
    return { ...head, paragraphs: parts, ...(at < units.length ? { next: at, left: units.length - at } : {}) };
  }

  private async changesOf(doc: NationalDoc, article: string): Promise<Array<{ act: string; date: string; url: string; unit: string; text: string }>> {
    const out: Array<{ act: string; date: string; url: string; unit: string; text: string }> = [];
    for (const { kind, doc: other } of this.store.changes(doc).slice(0, MAX_CHANGES)) {
      await this.text(other).catch(() => undefined);
      const language = this.store.source.language;
      for (const unit of provisionsOn(this.store.units(other.id, language), article)) {
        if (kind !== "AMENDS" && !/repeal/iu.test(unit.heading)) continue;
        this.record(other, unitNumber(unit.unit), unit.text);
        out.push({ act: other.name, date: other.date, url: other.url, unit: unit.unit, text: unit.text.slice(0, 6_000) });
      }
    }
    return out;
  }
}
