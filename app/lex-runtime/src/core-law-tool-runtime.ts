import { actText, withSuperscripts } from "./superscripts.js";
import type { CollisionIndex } from "./collision-clauses.js";
import { articleUnits, searchStems } from "./core-law-search.js";
import { officialTextStore } from "./official-text-store.js";
import type {
  NormalizedToolCall,
  NormalizedToolResult,
  NormalizedToolSchema
} from "./providers/types.js";
import {
  coreLawEliCaution,
  fromMszBase,
  normalizeForSearch,
  type ActHistory,
  type CoreActRef,
  type CoreLawIndex
} from "./core-law-index.js";
import { MSZ_NOTICE } from "./eli/msz-treaties.js";
import {
  CoreLawActLookupError,
  lookupCoreLawAct,
  parseLegalActReference,
  type EliFetch
} from "./core-law-act-lookup.js";
import { articleWording } from "./core-law-footnotes.js";
import { anchoredUrl, normalizeArticleId } from "./source-anchor.js";
import { todayWarsaw } from "./warsaw-date.js";
import { entryProvision, lawHistory, namesUnit, type HistoricalVersion, type LawHistory } from "./law-history.js";

const LIST_TOOL = "list_core_law_acts";
const SEARCH_TOOL = "search_core_law";
const READ_TOOL = "read_core_law_article";
const HISTORY_TOOL = "core_law_act_history";

const ON_DATE = {
  type: "string",
  description: "Day of a past event, YYYY-MM-DD: the law as it was that day, repealed acts and earlier consolidated texts included. Leave out for the law in force today."
};

const MAX_ARTICLE_CHARS = 20_000;
const MAX_SEARCH_HITS = 12;
const SNIPPET_CHARS = 320;

export type CoreLawAuditEvent = {
  tool: string;
  target: string;
  decision: "ALLOW" | "BLOCK";
  detail?: Record<string, unknown>;
};

const SCHEMAS: NormalizedToolSchema[] = [
  {
    type: "function",
    function: {
      name: LIST_TOOL,
      description:
        "List the Polish acts held locally from the official ELI text (acts named in the Lex domain act maps, acts added after verification and acts added by users), with ELI, title, status, article count, origin and whether the copy is current (eliCaution: verify the act in ELI before relying on the copy).",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: {
            type: "string",
            description: "Optional title/abbreviation filter, e.g. KSH, VAT, zamówień publicznych."
          },
          domain: {
            type: "string",
            description: "Optional DR skill name filter, e.g. dr-03-prawo-karne-wykroczenia-egzekucja."
          }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: SEARCH_TOOL,
      description:
        "Search the wording of the locally held core acts and of the official texts outside ELI held locally (codes of professional ethics, councils' resolutions). Returns act ELI (or the text's source and version), unit and a snippet.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            description: "Words that must occur in the article, e.g. 'zachowek uprawniony'."
          },
          act: {
            type: "string",
            description: "Optional act: ELI (DU/2025/383), 'Dz.U. 2025 poz. 383' or abbreviation (KK, KC, KSH)."
          },
          date: ON_DATE
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: READ_TOOL,
      description:
        "Read the exact wording of one article of a core act from the locally held official ELI text. An act missing from the copy, given by ELI or Dz.U./M.P. reference, is fetched from Sejm ELI first. The copy is checked in ELI for a newer consolidated text before use.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["act", "article"],
        properties: {
          act: {
            type: "string",
            description: "ELI (DU/2025/383), 'Dz.U. 2025 poz. 383' or abbreviation/title (KK, KC, KSH, Kodeks spółek handlowych)."
          },
          article: {
            type: "string",
            description: "Article number, e.g. 148, 991, 17a, 11¹ (superscript as ¹ or [1]). In a regulation the unit is the paragraph: '§ 5' (or '5'), and an annex: 'załącznik' or 'załącznik nr 2'."
          },
          date: ON_DATE
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: HISTORY_TOOL,
      description:
        "History of a Polish act in ELI from its promulgation: every amending act with the day it took effect, every consolidated text (t.j.), and the acts that repealed it (a successor often under another name). With a date (an event of past years): which t.j. and amendments were in force that day, which came later and must not be applied, and whether the act was already repealed. Use it for the state of the law on the day of the event; the wording of that day: read_core_law_article with the same date.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["act"],
        properties: {
          act: {
            type: "string",
            description: "ELI (DU/2025/383), 'Dz.U. 2025 poz. 383' or abbreviation/title (KK, KC, KSH)."
          },
          date: {
            type: "string",
            description: "Optional day of the event, YYYY-MM-DD."
          }
        }
      }
    }
  }
];

/** What was in force on a day, from an act's ELI history (exported for tests). */
export function stateOnDate(history: ActHistory, repealedBy: ActHistory["repealedBy"], date: string) {
  const day = (value: string | null) => (value ?? "").slice(0, 10);
  const consolidated = history.consolidated.filter((item) => item.promulgation && day(item.promulgation) <= date).at(-1) ?? null;
  const since = consolidated ? day(consolidated.promulgation) : "";
  const inForce = (item: ActHistory["amendments"][number]) => Boolean(item.date) && day(item.date) <= date;
  return {
    date,
    consolidatedText: consolidated,
    // In force that day and not yet in the t.j. above (published after it).
    amendmentsSinceConsolidatedText: history.amendments.filter((item) => inForce(item) && day(item.promulgation ?? item.date) > since),
    // Took effect after that day: the wording they gave did not apply to the event.
    laterAmendments: history.amendments.filter((item) => !inForce(item)),
    repealed: repealedBy.filter((item) => item.date && day(item.date) <= date),
    repealedLater: repealedBy.filter((item) => !item.date || day(item.date) > date)
  };
}

/** The part of an article around the first query term it contains. */
export function articleSnippet(body: string, query: string, chars = SNIPPET_CHARS): string {
  const normalized = normalizeForSearch(body);
  const term = searchStems(query).find((stem) => normalized.includes(stem));
  const at = term ? Math.max(0, normalized.indexOf(term) - 80) : 0;
  return body.slice(at, at + chars).replace(/\s+/g, " ");
}

const RAG_MAX_CHARS = 3_600;
const RAG_ARTICLE_CHARS = 1_100;
const RAG_MIN_SCORE = 4;

/**
 * Top core law articles for a question, as a prompt block. Placeholders are
 * ignored; nothing is returned for small talk or when nothing matches well.
 */
// Długi artykuł: nagłówek i trafiony ustęp zamiast pierwszych 1100 znaków,
// w których trafionego ustępu często nie ma.
function excerpt(body: string, unit: string | undefined): string {
  const units = unit ? articleUnits(body) : [];
  const match = units.find((item) => item.unit === unit);
  if (!match) return body.slice(0, RAG_ARTICLE_CHARS) + " […]";
  const text = match.text.length > RAG_ARTICLE_CHARS ? match.text.slice(0, RAG_ARTICLE_CHARS) + " […]" : match.text;
  return text.replace(/\n/, "\n[…]\n");
}

export function coreLawRetrievalPrompt(
  index: Pick<CoreLawIndex, "search" | "currentRecord"> & Partial<Pick<CoreLawIndex, "summaries">>,
  query: string
): string | null {
  // The date of each text and why it may not be current: the model says it.
  // Keyed by the text served too: a hit carries the ELI of the newer t.j.
  const summaries = new Map((index.summaries?.() ?? []).flatMap((act) => [[act.currentEli, act], [act.eli, act]] as const));
  const clean = query.replace(/\[(?:PII|LMPII):[^\]]+\]/g, " ");
  if (clean.replace(/\s+/g, " ").trim().length < 12) return null;
  const blocks: string[] = [];
  let used = 0;
  for (const hit of index.search(clean, { limit: 6 })) {
    if (hit.score < RAG_MIN_SCORE) break;
    const record = index.currentRecord(hit.eli);
    const body = record?.articles[hit.article];
    if (!body) continue;
    const text = actText(body.length > RAG_ARTICLE_CHARS ? excerpt(body, hit.unit) : body, record?.footnotes, record?.articles);
    const summary = summaries.get(hit.eli);
    const caution = summary ? coreLawEliCaution(summary) : null;
    const dated = record?.fetchedAt ? `tekst z ELI z dnia ${record.fetchedAt.slice(0, 10)}` : "data tekstu nieznana";
    const block = `[${hit.eli}] ${hit.title} — art. ${hit.article}${hit.unit ? `, trafienie: ${hit.unit}` : ""} (${dated}${caution ? `; UWAGA: ${caution} — brzmienie sprawdź w ELI przed powołaniem` : ""})\n${text}`;
    if (used + block.length > RAG_MAX_CHARS) break;
    blocks.push(block);
    used += block.length;
  }
  if (blocks.length === 0) return null;
  return [
    "# LOKALNE TEKSTY USTAW (dobrane automatycznie z kopii ELI)",
    "Poniższe artykuły pochodzą z lokalnej kopii tekstów jednolitych aktów z map DR. Cytuj je z ELI i numerem artykułu, nigdy z pamięci. Przy przepisie podaj datę tekstu, a przy dopisku UWAGA nie przedstawiaj brzmienia jako aktualnego bez sprawdzenia w ELI. Jeśli nie wystarczą, użyj search_core_law / read_core_law_article; brak artykułu tutaj nie oznacza braku przepisu.",
    ...blocks
  ].join("\n\n");
}

// An article the question cites, quoted whole up to this size (a code's long article in excerpt).
const CITED_ARTICLE_CHARS = 6_000;
const CITED_MAX_ARTICLES = 4;

export type CitedArticle = { act: string; article: string };

/**
 * The articles a question cites, as an act the core law copy resolves and an article number:
 * "art. 286 KK" (codes, also "artykule 286 kodeksu karnego"), else "art. 23" with the act
 * the act maps resolved for the question (its Dz.U. basis). Mechanical, no model.
 */
export function citedArticles(
  text: string,
  actBases: readonly string[],
  normalize: (value: string) => string
): CitedArticle[] {
  const cites: CitedArticle[] = [];
  const add = (act: string, article: string) => {
    if (cites.length < CITED_MAX_ARTICLES && !cites.some((cite) => cite.act === act && cite.article === article)) cites.push({ act, article });
  };
  const provisions = normalize(text);
  // "art. 55^1 KP"; a list with one code: "art. 148 i 286 KK", "art. 415, 445 i 448 KC".
  const number = "\\d+[a-z]*(?:\\^\\d+[a-z]*)?";
  const coded = new RegExp(
    // Units with their dots ("ust. 1 pkt 2", "lit. a") stay inside the citation.
    `\\bart\\.?\\s*(${number}(?:\\s*(?:,|i|oraz)\\s*(?:art\\.?\\s*)?${number})*)(?=[\\s,§])(?:[^.;]|\\b(?:ust|lit|pkt|zd|par)\\.)*?\\s(KK|KW|KC|KP|KPC|KPK|KPA|KRO|KSH|KKS|KKW|KPW|OP|PPSA)\\b`,
    "gu"
  );
  for (const match of provisions.matchAll(coded)) {
    for (const article of match[1]!.split(/\s*(?:,|\bi\b|\boraz\b)\s*/u).filter(Boolean)) add(match[2]!, article.replace(/^art\.?\s*/u, ""));
  }
  if (cites.length) return cites;
  // The map's basis cell: its first Dz.U. is the consolidated text (amendments follow it).
  const journal = actBases.map((item) => /Dz\.\s?U\.\s*(?:z\s*)?(\d{4})\s*(?:r\.)?\s*,?\s*poz\.\s*(\d+)/u.exec(item)).find(Boolean);
  if (!journal) return cites;
  const basis = `Dz.U. ${journal[1]} poz. ${journal[2]}`;
  for (const match of provisions.matchAll(new RegExp(`\\bart\\.?\\s*(${number})(?![\\p{L}\\d^])`, "gu"))) add(basis, match[1]!);
  return cites;
}

/** The cited articles' wording from the core law copy, in the prompt before the model answers. */
export function citedArticlesPrompt(
  index: Pick<CoreLawIndex, "resolve" | "currentRecord"> & Partial<Pick<CoreLawIndex, "summaries">>,
  cites: readonly CitedArticle[],
  // A local model's small context: shorter excerpts.
  articleChars = CITED_ARTICLE_CHARS
): string | null {
  const summaries = new Map((index.summaries?.() ?? []).flatMap((act) => [[act.currentEli, act], [act.eli, act]] as const));
  const blocks: string[] = [];
  const missing: string[] = [];
  for (const cite of cites) {
    const ref = index.resolve(cite.act);
    const record = ref ? index.currentRecord(ref.eli) : null;
    const id = normalizeArticleId(cite.article);
    const body = record?.articles[id];
    if (!ref || !record || !body) {
      missing.push(`art. ${cite.article} (${cite.act})`);
      continue;
    }
    const summary = summaries.get(record.eli) ?? summaries.get(ref.eli);
    const caution = summary ? coreLawEliCaution(summary) : null;
    const dated = record.fetchedAt ? `tekst z ELI z dnia ${record.fetchedAt.slice(0, 10)}` : "data tekstu nieznana";
    const text = actText(body, record.footnotes, record.articles).length > articleChars ? `${actText(body, record.footnotes, record.articles).slice(0, articleChars)} […] (dalsza część: read_core_law_article)` : actText(body, record.footnotes, record.articles);
    blocks.push(`[${record.eli}] ${record.title} — art. ${id} (${dated}${caution ? `; UWAGA: ${caution} — brzmienie potwierdź w ELI przed powołaniem` : ""})\n${text}`);
  }
  if (blocks.length === 0 && missing.length === 0) return null;
  return [
    "# BRZMIENIE PRZEPISÓW WSKAZANYCH W PYTANIU (lokalna kopia ELI; aplikacja)",
    "Aplikacja odczytała te artykuły po numerze z lokalnej kopii tekstów jednolitych ELI, zanim zacząłeś. Analizę opieraj na tym brzmieniu; cytuj je z ELI, numerem artykułu i datą tekstu, nigdy z pamięci. Brzmienie na inną datę (historyczne, po nowelizacji) ustal w ELI.",
    ...blocks,
    ...(missing.length ? [`Brak w lokalnej kopii: ${missing.join("; ")} — odczytaj read_core_law_article (pobierze akt z ELI) albo verify_legal_reference.`] : [])
  ].join("\n\n");
}

export class CoreLawToolRuntime {
  private readonly events: CoreLawAuditEvent[] = [];

  constructor(
    private readonly index: CoreLawIndex,
    // Sejm ELI dla aktów, których brak w kopii.
    private readonly fetcher: EliFetch = globalThis.fetch.bind(globalThis)
  ) {}

  schemas(): NormalizedToolSchema[] {
    return SCHEMAS;
  }

  handles(name: string): boolean {
    return name === LIST_TOOL || name === SEARCH_TOOL || name === READ_TOOL || name === HISTORY_TOOL;
  }

  // Without counts of the acts: they change whenever an act is added or checked in ELI in the background,
  // and this text stands in the cached prefix, so each step of a matter was written to the provider's
  // cache anew (claim of 2026-12-24: 400-500 thousand tokens in each of nine steps).
  systemPromptAppendix(): string {
    return [
      "# RDZEŃ PRAWA (TEKSTY Z ELI)",
      "Lokalnie dostępne są oficjalne teksty aktów z map dziedzinowych DR i prawo-polskie, aktów dołączonych po weryfikacji w ELI i aktów dodanych przez użytkowników; listę podaje list_core_law_acts.",
      "Kopia części aktów nie jest aktualnym brzmieniem (eliCaution w list_core_law_acts): ich przepisy potwierdzaj verify_legal_reference w ELI.",
      "Dosłowne brzmienie przepisu bierz z read_core_law_article (albo search_core_law, gdy nie znasz numeru artykułu); nigdy nie cytuj przepisu z pamięci.",
      "Zdarzenie z przeszłości: read_core_law_article i search_core_law z polem date (RRRR-MM-DD) czytają prawo obowiązujące tamtego dnia, także akty dziś uchylone i dawne teksty jednolite. Bez daty dostajesz tylko prawo obowiązujące dziś.",
      "Wynik podaje ELI, status aktu i datę pobrania. Jeśli mapa lub status wskazuje nowelizacje po tekście jednolitym, potwierdź aktualne brzmienie verify_legal_reference przed przedstawieniem go jako obowiązującego."
    ].join("\n");
  }

  auditEvents(): CoreLawAuditEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  async runTools(calls: NormalizedToolCall[]): Promise<NormalizedToolResult[]> {
    const results: NormalizedToolResult[] = [];
    for (const call of calls) results.push(await this.runTool(call));
    return results;
  }

  private async runTool(call: NormalizedToolCall): Promise<NormalizedToolResult> {
    try {
      return { tool_use_id: call.id, content: await this.execute(call) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.events.push({
        tool: call.name,
        target: String(call.input.act ?? call.input.query ?? "core-law"),
        decision: "BLOCK",
        detail: { error: message }
      });
      return {
        tool_use_id: call.id,
        content: JSON.stringify({ status: "BLOCKED", error: message })
      };
    }
  }

  /**
   * Akt z kopii; gdy go brak, a podano ELI albo Dz.U./M.P., sprawdzenie w Sejm ELI
   * i pobranie do kopii. Tekst, który jeszcze się pobiera, zwraca wynik DOWNLOADING.
   */
  /**
   * Lex specialis around the article (collision-clauses.ts): clauses of other acts that exclude or
   * modify it, and its own clauses yielding to special provisions. User 2026-12-21: reading art. 556
   * k.c. said nothing of art. 43a u.p.k., which excludes it for consumer sales.
   */
  private collisionsFor(eli: string, article: string): Record<string, unknown> {
    let found: ReturnType<CollisionIndex["forArticle"]>;
    try {
      found = this.index.collisions().forArticle(eli, article, this.index.articlePath(eli, article), 10);
    } catch {
      return {};
    }
    if (!found.own.length && !found.incoming.length) return {};
    const kind = { WYLACZENIE: "wyłączenie", POSILKOWE: "stosowanie posiłkowe", ODREBNE: "przepisy odrębne", ODESLANIE: "odesłanie" } as const;
    const shortTitle = (title: string | null) =>
      (title ?? "").replace(/^.*?jednolitego tekstu\s+/u, "").replace(/\s+/gu, " ").trim().slice(0, 140) || null;
    return {
      lexSpecialis: {
        inArticle: found.own.slice(0, 6).map((clause) => ({
          kind: kind[clause.kind], act: clause.targetName, eli: clause.targetEli, fragment: clause.fragment.slice(0, 400)
        })),
        fromOtherActs: found.incoming.map((clause) => ({
          kind: kind[clause.kind], act: shortTitle(clause.sourceTitle), eli: clause.sourceEli, article: clause.sourceArticle,
          reaches: clause.covers, fragment: clause.fragment.slice(0, 400)
        })),
        wholeActClauses: found.wholeActCount,
        instruction:
          "Klauzule kolizyjne odczytane z tekstów aktów kopii (lex specialis). fromOtherActs: przepisy innych ustaw, które ten artykuł wyłączają, stosują posiłkowo albo do niego odsyłają; przed zastosowaniem artykułu przeczytaj je (read_core_law_article z ich eli i article) i ustal, czy stan faktyczny mieści się w ich zakresie (wyłączenie zmienia odpowiedź). inArticle z rodzajem „przepisy odrębne”: artykuł ustępuje przepisom szczególnym, ustal, czy takie są. wholeActClauses: ile klauzul innych aktów dotyczy całego aktu (pokazano najwyżej kilka). To wskazówki z tekstu, nie rozstrzygnięcie; brak wpisu nie dowodzi braku przepisu szczególnego."
      }
    };
  }

  private async resolveAct(value: unknown): Promise<{ ref: CoreActRef } | { result: string }> {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error("CORE_LAW_ACT_REQUIRED");
    }
    const ref = this.index.resolve(value);
    if (ref) return { ref };
    if (!parseLegalActReference(value)) throw new Error("CORE_LAW_ACT_NOT_IN_MAPS");

    let added: { eli: string; added: boolean; ready: boolean };
    try {
      added = await this.index.addMissingAct(await lookupCoreLawAct(value, this.fetcher));
    } catch (error) {
      throw new Error(error instanceof CoreLawActLookupError ? error.code : "CORE_LAW_ACT_SOURCE_UNAVAILABLE");
    }
    this.events.push({
      tool: "core_law_fetch_missing",
      target: added.eli,
      decision: "ALLOW",
      detail: { added: added.added, ready: added.ready }
    });
    const fetched = this.index.ref(added.eli);
    if (added.ready && fetched) return { ref: fetched };
    return {
      result: JSON.stringify({
        status: "DOWNLOADING",
        eli: added.eli,
        sourceUrl: `https://api.sejm.gov.pl/eli/acts/${added.eli}`,
        instruction:
          "Akt nie był w lokalnej kopii; został sprawdzony w Sejm ELI i jego tekst jednolity jest pobierany do kopii. Do tego czasu potwierdź przepis verify_legal_reference w ELI; nie cytuj go z pamięci."
      })
    };
  }

  /** ELI goes on calling a regulation in force after the act it was issued under was repealed (DU/2018/287). */
  private async basisGone(eli: string, record: { type?: string | null; title: string }): Promise<Record<string, unknown>> {
    const history = lawHistory();
    if (!history || !/^(?:Rozporządzenie|Zarządzenie|Uchwała)/iu.test(record.type ?? record.title)) return {};
    let timer: NodeJS.Timeout | undefined;
    const gone = await Promise.race([history.basisGone(eli).catch(() => []), new Promise<[]>((done) => { timer = setTimeout(() => done([]), 8_000); })]);
    clearTimeout(timer);
    return gone.length ? { enablingActsRepealed: gone, enablingNotice: "Ustawa upoważniająca już nie obowiązuje; akt wykonawczy traci wtedy moc, chyba że przepis przejściowy utrzymał go na czas określony. Nie przedstawiaj go jako obowiązującego bez sprawdzenia przepisów przejściowych ustawy uchylającej." } : {};
  }

  private pastDate(value: unknown): string | null {
    const date = String(value ?? "").trim();
    if (!date) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || Number.isNaN(Date.parse(date))) throw new Error("CORE_LAW_DATE_INVALID");
    return date < todayWarsaw(Date.now()) ? date : null;
  }

  /** The act's text that applied on a day: by its number, else by its name (the code of 1969 for "KK" in 1990). */
  private async onDate(history: LawHistory, act: unknown, date: string): Promise<HistoricalVersion> {
    if (typeof act !== "string" || !act.trim()) throw new Error("CORE_LAW_ACT_REQUIRED");
    const reference = parseLegalActReference(act);
    const known = this.index.resolve(act);
    const eli = known?.eli ?? (reference ? /DU\/\d{4}\/\d+/u.exec(act)?.[0] ?? /(\d{4})\D{0,20}?poz\.?\s*(\d+)/iu.exec(act)?.slice(1, 3).join("/").replace(/^/u, "DU/") : undefined);
    const version = eli ? await history.version(eli, date) : null;
    if (version && (version.state === "IN_FORCE" || reference)) return version;
    const named = await history.named(act, date);
    if (named) return named;
    if (version) return version;
    throw new Error("CORE_LAW_ACT_NOT_FOUND_ON_DATE");
  }

  private async readOnDate(history: LawHistory, act: unknown, article: string, date: string): Promise<string> {
    const version = await this.onDate(history, act, date);
    if (version.state === "NOT_YET")
      return JSON.stringify({ status: "NOT_IN_FORCE_ON_DATE", date, eli: version.base, entryIntoForce: version.entry, instruction: "Tego dnia akt jeszcze nie był ogłoszony. Ustal akt, który regulował sprawę wcześniej (search_core_law z tą datą), i nie stosuj późniejszego." });
    if (!(await history.ensure(version.text))) throw new Error("CORE_LAW_TEXT_ON_DATE_UNAVAILABLE");
    const record = history.record(version.text)!;
    const unit = record.articles[article] === undefined && record.articles[`§${article.replace(/^§/u, "")}`] !== undefined ? `§${article.replace(/^§/u, "")}` : article;
    const day = version.state === "REPEALED" ? version.end! : date;
    const wording = history.wording(record, unit, day);
    const path = [version.text, version.base].map((id) => this.index.articlePath?.(id, unit)).find((found) => found?.length);
    const { changes, unread } = await history.changesOf(version, unit, path);
    const ruled = await history.rulingsOn(version, unit);
    this.events.push({ tool: "core_law_on_date", target: `${version.text}@${date}:art.${unit}`, decision: "ALLOW" });
    // An article added by an amendment after the text is found in that amendment only.
    if (!wording && !changes.length) throw new Error("CORE_LAW_ARTICLE_NOT_FOUND_ON_DATE");
    const scan = record.textSource === "pdf" || record.textSource === "ocr";
    const announced = Boolean(version.entry && version.entry > date);
    // Provisions of the act with a day of their own: kept only when the article asked for is named among them, or the act was not in force yet.
    const final = entryProvision(record) ?? (version.base === version.text ? null : ((base) => (base ? entryProvision(base) : null))(history.record(version.base)));
    const ownTerm = final && (announced || namesUnit(final, unit)) ? final : null;
    const wider = changes.some((item) => item.places.some((place) => place.wider));
    const staged = changes.some((item) => item.entryProvision);
    return JSON.stringify({
      status: announced ? "ANNOUNCED_NOT_IN_FORCE_ON_DATE" : version.state === "REPEALED" ? "REPEALED_ON_DATE" : "OK_ON_DATE",
      date,
      eli: version.text,
      baseEli: version.base,
      title: record.title,
      textAsOf: version.textAsOf,
      actInForceFrom: version.entry,
      actRepealedFrom: version.end,
      ...(ownTerm ? { actEntryProvision: ownTerm } : {}),
      ...(version.basisRepealed.length ? { enablingActsRepealed: version.basisRepealed } : {}),
      ...(version.repealedBy.length ? { repealedBy: version.repealedBy } : {}),
      sourceUrl: record.sourceUrl,
      article: unit,
      text: wording ? actText(wording.text, record.footnotes, record.articles).slice(0, MAX_ARTICLE_CHARS) : null,
      amendmentsSinceText: version.amendmentsSince.length,
      changesToArticle: changes.map((item) => ({ eli: item.eli, title: item.title, inForceFrom: item.date, places: item.places.slice(0, 3), ...(item.entryProvision ? { entryProvision: item.entryProvision } : {}) })),
      ...(ruled.rulings.length ? { tribunalRulingsSinceText: ruled.rulings } : {}),
      ...(ruled.unread.length ? { tribunalRulingsNotRead: ruled.unread } : {}),
      ...(unread.length ? { amendmentsNotRead: unread } : {}),
      laterAmendments: version.laterAmendments,
      ...(wording?.unresolved ? { wordingNotice: "Tekst drukuje kilka brzmień jednostki, a dat nie da się odczytać z odnośnika: ustal właściwe brzmienie w ELI." } : {}),
      ...(scan ? { notice: "Nieurzędowy odczyt PDF z Dziennika Ustaw; w starych numerach zdarzają się błędy liter. Przy cytowaniu porównaj z PDF (sourceUrl)." } : {}),
      instruction: [
        version.state === "REPEALED" ? `Akt nie obowiązywał już ${date} (uchylony od ${version.end}); podane jest jego ostatnie brzmienie. Stosuj je tylko wtedy, gdy przepis przejściowy tak stanowi.` : `Prawo z dnia ${date}, nie dzisiejsze. Przy powołaniu podaj Dz.U. tego tekstu i zaznacz, że chodzi o brzmienie z dnia zdarzenia.`,
        "changesToArticle: zmiany, które weszły w życie po tym tekście, a przed tym dniem; nanieś je na text (brzmienie zmiany czytaj read_core_law_article z eli ustawy zmieniającej i tą datą). Pusta lista: w odczytanych nowelizacjach z tego okresu nie ma zmiany tego artykułu.",
        ...(announced ? [`Tego dnia akt był ogłoszony, ale jeszcze nie obowiązywał (wejście w życie ${version.entry}), chyba że actEntryProvision daje temu artykułowi wcześniejszy termin. Ustal akt obowiązujący tego dnia.`] : []),
        ...(ownTerm && !announced ? ["actEntryProvision: ten artykuł ma własny termin wejścia w życie; sprawdź, czy tego dnia już obowiązywał."] : []),
        ...(wider ? ["places z wider=true: zmiana całego rozdziału, działu albo wyrazów w całej ustawie, bez wymieniania artykułów; ustal, czy ten artykuł do niej należy (wtedy np. uchylenie rozdziału uchyla i jego)."] : []),
        ...(staged ? ["entryProvision: ustawa zmieniająca ma kilka terminów, a inForceFrom to tylko jeden z nich; datę tej zmiany ustal z entryProvision i numeru punktu w places."] : []),
        ...(changes.some((item) => !item.date) ? ["inForceFrom=null: ELI nie podaje daty tej zmiany; ustal ją z ustawy zmieniającej, zanim podasz brzmienie jako pewne."] : []),
        ...(ruled.rulings.length ? ["tribunalRulingsSinceText: orzeczenia TK wymieniające ten artykuł, ogłoszone po tym tekście; sprawdź w sentencji, czy i od kiedy przepis traci moc (odroczenie)."] : []),
        ...(version.basisRepealed.length ? ["enablingActsRepealed: ustawa upoważniająca już nie obowiązywała; akt wykonawczy traci wtedy moc, chyba że przepis przejściowy utrzymał go na czas określony. Status „obowiązujący” w ELI tego nie rozstrzyga."] : []),
        ...(unread.length ? ["amendmentsNotRead: tych nowelizacji nie sprawdzono, zrób to, zanim uznasz brzmienie za pewne."] : [])
      ].join(" ")
    });
  }

  private async searchOnDate(history: LawHistory, query: string, act: unknown, date: string): Promise<string> {
    const version = act ? await this.onDate(history, act, date) : null;
    if (version && version.state !== "NOT_YET") await history.ensure(version.text).catch(() => false);
    const past = history.search(query, date, { ...(version ? { base: version.base } : {}), limit: MAX_SEARCH_HITS })
      .map((hit) => ({ eli: hit.eli, title: hit.title, article: hit.article, validFrom: hit.validFrom, validTo: hit.validTo, snippet: withSuperscripts(articleSnippet(hit.text, query)) }));
    // Texts in force today that were the ones to read on that day already.
    let present: typeof past = [];
    if (!version) {
      await this.index.prepareSearch?.();
      present = this.index.search(query, { limit: MAX_SEARCH_HITS }).flatMap((hit) => {
        const record = this.index.currentRecord(hit.eli);
        if (!record?.promulgation || record.promulgation.slice(0, 10) > date) return [];
        return [{ eli: hit.eli, title: hit.title, article: hit.article, validFrom: record.promulgation.slice(0, 10), validTo: null, snippet: withSuperscripts(articleSnippet(record.articles[hit.article] ?? "", query)) }];
      });
    }
    const hits = [...present, ...past].slice(0, MAX_SEARCH_HITS * 2);
    const state = history.status();
    this.events.push({ tool: "core_law_on_date", target: `search@${date}`, decision: "ALLOW", detail: { hits: hits.length } });
    return JSON.stringify({
      status: hits.length ? "OK_ON_DATE" : "NO_HITS",
      date,
      hits,
      heldTexts: state.statutes.held + state.regulations.held,
      instruction: `Trafienia z prawa obowiązującego ${date}. Brzmienie z tego dnia, z późniejszymi zmianami artykułu: read_core_law_article z eli, article i date.${state.statutes.held < state.statutes.wanted ? " Baza historyczna nie jest jeszcze kompletna: brak trafienia nie dowodzi braku przepisu; akt znany z nazwy odczytaj read_core_law_article z datą, zostanie pobrany z ELI." : ""}`
    });
  }

  private async execute(call: NormalizedToolCall): Promise<string> {
    if (call.name === LIST_TOOL) {
      const query =
        typeof call.input.query === "string"
          ? normalizeForSearch(call.input.query.trim())
          : "";
      const domain =
        typeof call.input.domain === "string" ? call.input.domain.trim() : "";
      const acts = this.index
        .summaries()
        .filter((act) => !domain || act.domains.includes(domain))
        .filter(
          (act) =>
            !query ||
            [act.eli, act.title ?? "", ...act.labels].some((name) =>
              normalizeForSearch(name).includes(query)
            )
        )
        .slice(0, 80)
        .map((act) => ({
          eli: act.eli,
          title: act.title,
          labels: act.labels.slice(0, 3),
          status: act.status,
          consolidatedText: act.consolidated,
          articles: act.articleCount,
          fetchedAt: act.fetchedAt,
          available: act.articleCount > 0 || act.textSource !== null,
          origin: act.origin,
          eliCaution: coreLawEliCaution(act)
        }));
      this.events.push({
        tool: call.name,
        target: "core-law",
        decision: "ALLOW",
        detail: { returned: acts.length }
      });
      return JSON.stringify({ status: "OK", acts });
    }

    if (call.name === HISTORY_TOOL) {
      const resolved = await this.resolveAct(call.input.act);
      if ("result" in resolved) return resolved.result;
      const { ref } = resolved;
      const known = this.index.history(ref.eli);
      const date = String(call.input.date ?? "").trim();
      if (date && !/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new Error("CORE_LAW_DATE_INVALID");
      this.events.push({ tool: call.name, target: `${ref.eli}${date ? `@${date}` : ""}`, decision: "ALLOW" });
      if (!known?.history) {
        return JSON.stringify({
          status: "NO_HISTORY",
          eli: ref.eli,
          notice: "Historii zmian tego aktu nie pobrano jeszcze z ELI (Ustawienia: sprawdzenie aktów). Stan prawny na dzień zdarzenia sprawdź w ELI (relacje aktu), nie z pamięci."
        });
      }
      return JSON.stringify({
        status: "OK",
        eli: ref.eli,
        title: known.title,
        currentEli: known.currentEli,
        checkedAt: known.history.checkedAt,
        consolidatedTexts: known.history.consolidated,
        amendments: known.history.amendments,
        repealedBy: known.repealedBy,
        ...(date
          ? {
              onDate: stateOnDate(known.history, known.repealedBy, date),
              instruction:
                "Na dzień zdarzenia stosuj brzmienie z tekstu jednolitego onDate.consolidatedText z uwzględnieniem onDate.amendmentsSinceConsolidatedText; zmian z laterAmendments nie stosuj (weszły później, chyba że ich przepisy przejściowe stanowią inaczej). Brzmienie tamtej wersji: read_core_law_article z tą datą, nie z pamięci."
            }
          : {})
      });
    }

    if (call.name === READ_TOOL) {
      let article = normalizeArticleId(String(call.input.article ?? "").trim());
      if (!article) throw new Error("CORE_LAW_ARTICLE_REQUIRED");
      const date = this.pastDate(call.input.date);
      if (date) {
        const history = lawHistory();
        if (!history) throw new Error("CORE_LAW_HISTORY_UNAVAILABLE");
        return this.readOnDate(history, call.input.act, article, date);
      }
      const resolved = await this.resolveAct(call.input.act);
      if ("result" in resolved) return resolved.result;
      const { ref } = resolved;
      // Kopia to pamięć podręczna ELI: przed użyciem sprawdzenie, czy w ELI nie ma nowszej wersji.
      const liveCheck = await this.index.confirmCurrent(ref.eli);
      const record = this.index.currentRecord(ref.eli);
      if (!record) throw new Error("CORE_LAW_TEXT_NOT_YET_DOWNLOADED");
      // A regulation's unit is the paragraph: "5" read as "§ 5" there (and "§ 5" as given).
      if (record.articles[article] === undefined && record.paragraphUnits && record.articles[`§${article.replace(/^§/u, "")}`] !== undefined) article = `§${article.replace(/^§/u, "")}`;
      if (record.articles[article] === undefined) throw new Error("CORE_LAW_ARTICLE_NOT_FOUND");
      // Jednostka drukowana w dwóch brzmieniach: podawane jest obowiązujące dziś (data z odnośnika).
      const wording =
        record.footnotes && record.markedArticles?.[article]
          ? articleWording(record.markedArticles[article]!, record.footnotes, todayWarsaw(Date.now()))
          : null;
      const text = actText(wording && !wording.unresolved ? wording.text : record.articles[article]!, wording?.unresolved ? undefined : record.footnotes, record.articles);
      const summary = this.index.summary(ref.eli);
      const amendmentsAfter = summary?.amendmentsAfter ?? [];
      const rulings = (this.index.history(ref.eli)?.history?.rulings ?? []).filter((item) => item.promulgation && record.promulgation && item.promulgation > record.promulgation);
      const pendingUpdate = Boolean(
        summary?.pendingConsolidated || (summary?.pendingAmendments.length ?? 0) > 0
      );
      this.events.push({
        tool: call.name,
        target: `${ref.eli}:art.${article}`,
        decision: "ALLOW"
      });
      return JSON.stringify({
        status: "OK",
        eli: record.eli,
        title: record.title,
        actStatus: record.status,
        promulgation: record.promulgation,
        fetchedAt: record.fetchedAt,
        sourceUrl: record.sourceUrl,
        sourceAnchorUrl: anchoredUrl(record.sourceUrl, record.articleAnchors?.[article]) ?? record.sourceUrl,
        consolidatedText: ref.consolidated,
        liveCheck: {
          state: liveCheck.state,
          checkedAt: liveCheck.checkedAt,
          ...(liveCheck.state === "UNREACHABLE"
            ? {
                notice: `ELI niedostępne (${liveCheck.error ?? "brak odpowiedzi"}); brzmienie z lokalnej kopii z dnia ${record.fetchedAt.slice(0, 10)}. Podaj to użytkownikowi przy przepisie.`
              }
            : {})
        },
        ...(record.eli !== ref.eli
          ? {
              mapEli: ref.eli,
              newerConsolidatedText:
                `Mapa wskazuje ${ref.eli}; ELI ma nowszy tekst jednolity ${record.eli} i to jego brzmienie jest podane.`
            }
          : {}),
        amendmentsAfter,
        article,
        ...(record.paragraphUnits
          ? article.startsWith("§")
            ? { unit: "paragraf", citation: `§ ${article.slice(1)}` }
            : { unit: "załącznik", citation: article.replace(/^załącznik(?:nr(.+))?$/u, (_, number: string | undefined) => (number ? `załącznik nr ${number}` : "załącznik")) }
          : {}),
        ...(await this.basisGone(ref.eli, record)),
        ...this.collisionsFor(record.eli, article),
        text: text.slice(0, MAX_ARTICLE_CHARS),
        truncated: text.length > MAX_ARTICLE_CHARS,
        // Skąd tekst: urzędowy HTML ELI albo nieurzędowy odczyt urzędowego PDF (suma pliku, odczyt).
        provenance: {
          textSource: record.textSource,
          official: record.textSource === "html",
          ...(record.pdfSha256 ? { pdfSha256: record.pdfSha256, extractor: record.extractor } : {}),
          ...(record.htmlCheck
            ? {
                officialHtmlCheck: record.htmlCheck.confirmed.includes(article)
                  ? `Brzmienie identyczne co do słowa z urzędowym HTML starszego t.j. ${record.htmlCheck.eli}.`
                  : `Brak potwierdzenia w urzędowym HTML starszego t.j. ${record.htmlCheck.eli} (artykuł zmieniony później albo różnica odczytu PDF).`
              }
            : {}),
          ...(fromMszBase(record) ? { notice: MSZ_NOTICE, scan: record.sourceUrl } : record.textSource === "pdf" || record.textSource === "ocr"
            ? { notice: "Nieurzędowy odczyt urzędowego PDF tekstu jednolitego (ELI nie publikuje HTML); przy cytowaniu wskazuj Dz.U. i link do PDF." }
            : {})
        },
        ...(record.articleNotes?.[article]?.length && record.footnotes
          ? { footnotes: record.articleNotes[article]!.map((number) => ({ number, text: record.footnotes![number] ?? "" })) }
          : {}),
        ...(wording?.pending.length
          ? { pendingWordings: wording.pending.map((item) => ({ ...item, text: actText(item.text, record.footnotes, record.articles) })), wordingNotice: "Tekst jednolity drukuje także brzmienie wchodzące w życie później (pendingWordings); podane jest brzmienie obowiązujące dziś." }
          : {}),
        ...(wording?.unresolved
          ? { wordingNotice: "Tekst jednolity drukuje kilka brzmień jednostki, a daty wejścia w życie nie da się odczytać z odnośnika: podany tekst zawiera wszystkie brzmienia, nie przedstawiaj go jako jednego obowiązującego." }
          : {}),
        mapNotes: ref.notes,
        ...(rulings.length
          ? { tribunalRulingsAfter: rulings.map(({ eli, title, promulgation }) => ({ eli, title, published: promulgation })), rulingsNotice: "Orzeczenia TK o tym akcie ogłoszone po tym tekście jednolitym, nieujęte w jego brzmieniu: sprawdź, czy dotyczą tego artykułu i od kiedy przepis traci moc." }
          : {}),
        ...((this.index.history(ref.eli)?.repealedBy.length ?? 0) > 0
          ? {
              repealedBy: this.index.history(ref.eli)!.repealedBy,
              repealNotice: "Akt uchylony w ELI (repealedBy): to brzmienie nie obowiązuje od daty uchylenia; dla zdarzeń późniejszych stosuj akt uchylający (często pod inną nazwą) i jego przepisy przejściowe."
            }
          : {}),
        ...(pendingUpdate
          ? {
              pendingUpdate: {
                consolidated: summary?.pendingConsolidated ?? null,
                amendments: summary?.pendingAmendments ?? []
              }
            }
          : {}),
        warning: pendingUpdate
          ? "W ELI jest nowszy tekst jednolity albo nowelizacja, jeszcze niezastosowane w lokalnej kopii (pendingUpdate). Brzmienie może być nieaktualne: potwierdź je verify_legal_reference przed przedstawieniem jako obowiązujące."
          : amendmentsAfter.length > 0
            ? `Po tym tekście jednolitym ogłoszono ${amendmentsAfter.length} nowelizację/nowelizacje (amendmentsAfter). Sprawdź, czy zmieniają ten artykuł (read_core_law_article z ELI nowelizacji albo verify_legal_reference), zanim przedstawisz brzmienie jako obowiązujące.`
            : "Brzmienie z najnowszego pobranego tekstu jednolitego. Jeśli mapNotes lub actStatus wskazują zmiany, potwierdź brzmienie verify_legal_reference przed przedstawieniem go jako obowiązującego."
      });
    }

    if (call.name === SEARCH_TOOL) {
      const query = String(call.input.query ?? "").trim();
      if (!query) throw new Error("CORE_LAW_QUERY_REQUIRED");
      const date = this.pastDate(call.input.date);
      if (date) {
        const history = lawHistory();
        if (!history) throw new Error("CORE_LAW_HISTORY_UNAVAILABLE");
        return this.searchOnDate(history, query, call.input.act, date);
      }
      let act: CoreActRef | undefined;
      if (call.input.act !== undefined && call.input.act !== "") {
        const resolved = await this.resolveAct(call.input.act);
        if ("result" in resolved) return resolved.result;
        act = resolved.ref;
      }
      await this.index.prepareSearch?.();
      const hits = this.index
        .search(query, { ...(act ? { eli: act.eli } : {}), limit: MAX_SEARCH_HITS })
        .map((hit) => {
          const body = this.index.currentRecord(hit.eli)?.articles[hit.article] ?? "";
          const unit = hit.unit ? articleUnits(body).find((item) => item.unit === hit.unit) : undefined;
          return {
            eli: hit.eli,
            title: hit.title,
            article: hit.article,
            ...(hit.unit ? { unit: hit.unit } : {}),
            snippet: withSuperscripts(articleSnippet(unit?.text ?? body, query))
          };
        });
      // Official texts outside ELI held locally (codes of ethics, councils' resolutions): the same
      // local search, with their source and version (official-text-store.ts).
      const official = act ? [] : officialTextStore().search(query, MAX_SEARCH_HITS).map((hit) => {
        const copy = officialTextStore().get(hit.key);
        return { act: hit.name, source: copy?.url ?? null, version: copy?.version ?? null, fetchedAt: copy?.fetchedAt ?? null, unit: `${copy?.unit ?? "§"} ${hit.unit}`, snippet: articleSnippet(hit.text, query) };
      });
      this.events.push({
        tool: call.name,
        target: "core-law",
        decision: "ALLOW",
        detail: { hits: hits.length, officialTexts: official.length }
      });
      return JSON.stringify({
        status: hits.length + official.length > 0 ? "OK" : "NO_HITS",
        hits,
        ...(official.length ? { officialTexts: official } : {})
      });
    }

    throw new Error("UNKNOWN_CORE_LAW_TOOL");
  }
}
