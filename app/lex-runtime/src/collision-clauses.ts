/**
 * Collision clauses between acts (lex specialis), read from the text of the acts themselves.
 *
 * User 2026-12-21: "zobacz czy mamy powiązania ustaw w postaci lex specialis i czy nasz system i
 * Piotrowski to wykryją". Neither did: reading art. 556 k.c. (rękojmia) showed nothing, while
 * art. 43a ust. 1 u.p.k. excludes "przepisów księgi trzeciej tytułu XI działu II" k.c. for consumer
 * sales. The exclusion sits in the special act, so it is found only by an index over all acts.
 *
 * Three kinds, each from one sentence of an article:
 * - WYLACZENIE: "nie stosuje się przepisów [zakres] [akt]" - the source act excludes the target scope;
 * - POSILKOWE: "w sprawach nieuregulowanych ... stosuje się (odpowiednio) przepisy [akt]" - the source
 *   act is lex specialis, the target act applies only where it is silent;
 * - ODREBNE: "odrębne przepisy", "przepisy szczególne" with no act named - the article itself yields
 *   to special provisions that must be found;
 * - ODESLANIE: an exclusion of the source's own provision in cases defined by the other act
 *   ("Przepisu ust. 1 nie stosuje się w przypadkach określonych w art. 40 Kodeksu pracy").
 * A clause is a pointer for the model to read both provisions, never a ruling on which one applies.
 */
import { normalizeArticleId } from "./source-anchor.js";

export type CollisionKind = "WYLACZENIE" | "POSILKOWE" | "ODREBNE" | "ODESLANIE";

export interface CollisionScope {
  /** Structural units, outermost first: [["księga","3"],["tytuł","XI"],["dział","II"]]. */
  units: Array<[string, string]>;
  /** Articles named in the clause ("art. 556-576" gives the range ends). */
  articles: string[];
  ranges: Array<[string, string]>;
}

export interface CollisionClause {
  kind: CollisionKind;
  sourceEli: string;
  sourceTitle: string | null;
  sourceArticle: string;
  /** The act named in the clause, as written ("Kodeks cywilny", "ustawy z dnia ... o ..."). */
  targetName: string | null;
  /** Dz.U. address written next to the name, as ELI ("DU/2026/795"). */
  targetAddress: string | null;
  /** Resolved act of the index (map ELI), when the name or address is known. */
  targetEli: string | null;
  scope: CollisionScope | null;
  fragment: string;
}

const ORDINALS: Array<[RegExp, string]> = [
  [/^pierwsz/u, "1"], [/^drug/u, "2"], [/^trzec/u, "3"], [/^czwart/u, "4"], [/^piąt/u, "5"],
  [/^szóst/u, "6"], [/^siódm/u, "7"], [/^ósm/u, "8"], [/^dziewiąt/u, "9"], [/^dziesiąt/u, "10"],
  [/^jedenast/u, "11"], [/^dwunast/u, "12"], [/^trzynast/u, "13"], [/^czternast/u, "14"], [/^piętnast/u, "15"],
  [/^szesnast/u, "16"], [/^siedemnast/u, "17"], [/^osiemnast/u, "18"], [/^dziewiętnast/u, "19"], [/^dwudziest/u, "20"]
];
const ordinal = (word: string): string => {
  const w = word.toLocaleLowerCase("pl");
  return ORDINALS.find(([re]) => re.test(w))?.[1] ?? w;
};
const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
/** "XI", "11", "jedenasty", "jedenastego" -> "11"; a superscript kept as "^1" ("XVII [1]" -> "17^1"). */
export const unitNumber = (raw: string): string => {
  const sup = /\[\s*(\d+)\s*\]/u.exec(raw)?.[1];
  const base = raw.replace(/\s*\[\s*\d+\s*\]/u, "").replace(/\s+/gu, "");
  let value: string;
  if (/^[IVXLC]+$/u.test(base)) {
    value = String([...base].reduce((sum, ch, i, all) => (ROMAN[ch]! < (ROMAN[all[i + 1]!] ?? 0) ? sum - ROMAN[ch]! : sum + ROMAN[ch]!), 0));
  } else if (/^\p{L}+$/u.test(base) && !/^[A-Z]$/u.test(base)) {
    value = ordinal(base);
  } else value = base.toUpperCase();
  return sup ? `${value}^${sup}` : value;
};

/** Heading path of every article: księga, tytuł, dział, rozdział, oddział. */
export function structureOf(text: string): Map<string, Array<[string, string]>> {
  const out = new Map<string, Array<[string, string]>>();
  const levels = ["księga", "tytuł", "dział", "rozdział", "oddział"];
  const current: Record<string, string | undefined> = {};
  const heading = /^(KSIĘGA|Księga|TYTUŁ|Tytuł|DZIAŁ|Dział|ROZDZIAŁ|Rozdział|ODDZIAŁ|Oddział)\s+([IVXLC]+(?:\s*\[\s*\d+\s*\])?|\d+[a-z]?(?:\s*\[\s*\d+\s*\])?|\p{L}+)\s*$/u;
  const article = /^Art\.\s*(\d+[a-z]{0,4})\s*(?:\[\s*(\d+)\s*\]\s*([a-z]{0,4}))?\s*\./u;
  for (const line of text.split(/\r?\n/u)) {
    const t = line.trim();
    const h = heading.exec(t);
    if (h) {
      const level = h[1]!.toLocaleLowerCase("pl");
      const index = levels.indexOf(level);
      current[level] = level === "księga" ? ordinal(h[2]!) : unitNumber(h[2]!);
      for (const lower of levels.slice(index + 1)) current[lower] = undefined;
      continue;
    }
    const a = article.exec(t);
    if (a) {
      const id = normalizeArticleId(a[2] ? `${a[1]}[${a[2]}]${a[3] ?? ""}` : a[1]!);
      if (out.has(id)) continue; // first print wins (later ones are annexes or quoted text)
      out.set(id, levels.filter((level) => current[level]).map((level) => [level, current[level]!] as [string, string]));
    }
  }
  return out;
}

const CODE_GENITIVE: Array<[RegExp, string]> = [
  [/^postępowania cywilnego$/u, "postępowania cywilnego"],
  [/^postępowania administracyjnego$/u, "postępowania administracyjnego"],
  [/^postępowania karnego$/u, "postępowania karnego"],
  [/^karnego skarbowego$/u, "karny skarbowy"],
  [/^karnego wykonawczego$/u, "karny wykonawczy"],
  [/^karnego$/u, "karny"],
  [/^cywilnego$/u, "cywilny"],
  [/^pracy$/u, "pracy"],
  [/^rodzinnego i opiekuńczego$/u, "rodzinny i opiekuńczy"],
  [/^spółek handlowych$/u, "spółek handlowych"],
  [/^wykroczeń$/u, "wykroczeń"],
  [/^morskiego$/u, "morski"],
  [/^wyborczego$/u, "wyborczy"],
  [/^postępowania w sprawach o wykroczenia$/u, "postępowania w sprawach o wykroczenia"]
];
const CODE_RE = /(?<!\p{L})Kodeks(?:u|ie|em)?\s+(postępowania cywilnego|postępowania administracyjnego|postępowania karnego|postępowania w sprawach o wykroczenia|karnego skarbowego|karnego wykonawczego|karnego|cywilnego|cywilny|pracy|rodzinnego i opiekuńczego|spółek handlowych|wykroczeń|morskiego|wyborczego|karny|morski|wyborczy)(?!\p{L})/u;
const FULL_ACT_RE = /ustawy\s+z\s+dnia\s+(\d{1,2}\s+\p{L}+\s+\d{4})\s*r\.\s*(?:[–-]\s*)?((?:(?!\(Dz\.|\s+oraz\s|\s+i\s+ustawy\s|[,;:]\s).)+?)\s*(?:\((Dz\.\s*U\.[^)]*)\)|(?=[,;:.]|\s+oraz\s|$))/u;
const ADDRESS_RE = /Dz\.\s*U\.\s*(?:z\s*)?(\d{4})\s*r\.\s*(?:Nr\s*\d+\s*,\s*)?poz\.\s*(\d+)/u;

/** "Kodeks cywilny" for code names; the subject for other acts ("o prawach konsumenta"). */
export function actNameKey(name: string): string {
  const n = name.replace(/\s+/gu, " ").trim().replace(/[.,;]+$/u, "");
  const code = CODE_RE.exec(n);
  if (code) {
    const tail = code[1]!;
    const nominative = CODE_GENITIVE.find(([re]) => re.test(tail))?.[1] ?? tail;
    return `kodeks ${nominative}`.toLocaleLowerCase("pl");
  }
  return n.replace(/^[–-]\s*/u, "").toLocaleLowerCase("pl");
}

interface NamedAct { name: string; key: string; dateKey: string | null; address: string | null; at: number }

function namedActs(sentence: string): NamedAct[] {
  const out: NamedAct[] = [];
  const full = new RegExp(FULL_ACT_RE.source, "gu");
  for (const m of sentence.matchAll(full)) {
    const address = m[3] ? ADDRESS_RE.exec(m[3]) : null;
    out.push({ name: `ustawa z dnia ${m[1]} r. ${m[2]!.trim()}`, key: actNameKey(m[2]!), dateKey: m[1]!.toLocaleLowerCase("pl"),
      address: address ? `DU/${address[1]}/${address[2]}` : null, at: m.index! });
  }
  const code = new RegExp(CODE_RE.source, "gu");
  for (const m of sentence.matchAll(code)) {
    // "zwanej dalej „Kodeksem pracy”" defines a short name, it is not a reference.
    if (/zwan\p{L}*\s+dalej\s*[„"]?\s*$/u.test(sentence.slice(Math.max(0, m.index! - 25), m.index!))) continue;
    if (out.some((x) => m.index! >= x.at && m.index! < x.at + x.name.length + 40)) continue;
    out.push({ name: m[0], key: actNameKey(m[0]), dateKey: null, address: null, at: m.index! });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Scope written between "przepisów"/"przepisy" and the act name. */
export function scopeOf(text: string): CollisionScope | null {
  const units: Array<[string, string]> = [];
  const book = /(?<!\p{L})księgi\s+(\p{L}+)/u.exec(text);
  if (book) units.push(["księga", ordinal(book[1]!)]);
  for (const [level, re] of [["tytuł", /tytułu\s+([IVXLC]+(?:\s*\[\s*\d+\s*\])?)/u], ["dział", /(?<!\p{L})działu\s+([IVXLC]+(?!\p{L})|\d+[a-z]?|\p{Ll}+)/u],
    ["rozdział", /rozdziału\s+([IVXLC]+(?!\p{L})|\d+[a-z]?|\p{Ll}+)/u], ["oddział", /oddziału\s+(\d+[a-z]?)/u]] as const) {
    const m = re.exec(text);
    if (m) units.push([level, unitNumber(m[1]!)]);
  }
  const articles: string[] = [];
  const ranges: Array<[string, string]> = [];
  // PDF text prints superscripts as a separate number: "art. 720 2 –720 5" = art. 720²–720⁵.
  text = text.replace(/(?<!\d)(\d+)\s(\d{1,2})\s*([–-])\s*\1\s(\d{1,2})(?!\d)/gu, "$1[$2]$3$1[$4]");
  for (const m of text.matchAll(/art\.\s*(\d+[a-z]{0,4}(?:\s*\[\s*\d+\s*\][a-z]{0,4}|[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?)(?:\s*[–-]\s*(\d+[a-z]{0,4}(?:\s*\[\s*\d+\s*\][a-z]{0,4}|[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?))?/gu)) {
    const from = normalizeArticleId(m[1]!.replace(/\s+/gu, ""));
    if (m[2]) ranges.push([from, normalizeArticleId(m[2].replace(/\s+/gu, ""))]);
    else articles.push(from);
  }
  return units.length || articles.length || ranges.length ? { units, articles, ranges } : null;
}

const sentences = (text: string): string[] =>
  text.replace(/\s+/gu, " ")
    // Abbreviations ("Dz. U.", "art. 5", "z 2026 r. poz.") are no sentence end.
    .split(/(?<![(\s](?:Dz|U|art|ust|poz|pkt|lit|nr|Nr|r|zm|t\.j|tj|ze zm|tzw|m\.in|np|ww|pn|ozn)\.)(?<=[.;:])\s+(?=(?:\d+[a-z]?\.\s|§\s*\d+|\d+\)|[A-ZĄĆĘŁŃÓŚŹŻ]))/u)
    .filter((s) => s.length > 10);

// JS \b is ASCII-only even with /u ("się\b" never matches): letter lookarounds instead.
const EXCLUSION = /(?<!\p{L})nie\s+stosuje\s+się(?!\p{L})|(?<!\p{L})stosowania\s+przepisów(?!\p{L})[^.]{0,80}(?<!\p{L})wyłącza/u;
const SUPPLEMENT = /(?<!\p{L})(?:nieuregulowan|nieunormowan|nieobjęt|nieokreślon)\p{L}*(?!\p{L})[^.]{0,240}?(?<!\p{L})stosuje\s+się(?!\p{L})|(?<!\p{L})stosuje\s+się(?!\p{L})[^.]{0,200}?(?<!\p{L})(?:w zakresie|w sprawach)\s+(?:nieuregulowan|nieunormowan)\p{L}*/u;
const OPEN_SPECIAL = /(?<!\p{L})odrębn\p{L}*\s+przepis|(?<!\p{L})przepis\p{L}*\s+(?:szczególn|odrębn)|(?<!\p{L})ustaw\p{L}*\s+szczególn|(?<!\p{L})odrębn\p{L}*\s+ustaw/u;
const SELF = /(?<!\p{L})(?:niniejsz\p{L}*|tej|tego)\s+(?:ustaw\p{L}*|kodeksu|rozporządzenia|działu|rozdziału|tytułu)(?!\p{L})/u;

/** Clauses of one article. `self` is the source act's own name key, to skip self-references. */
export function clausesOfArticle(args: { eli: string; title: string | null; article: string; text: string; selfKey?: string | null }): CollisionClause[] {
  const out: CollisionClause[] = [];
  for (const sentence of sentences(args.text)) {
    const exclusion = EXCLUSION.test(sentence);
    const supplement = SUPPLEMENT.test(sentence);
    const acts = namedActs(sentence).filter((act) => act.key !== args.selfKey && !/^kodeks\s*$/u.test(act.key));
    const fragment = sentence.slice(0, 600);
    if ((exclusion || supplement) && acts.length) {
      const kind: CollisionKind = supplement && !exclusion ? "POSILKOWE" : "WYLACZENIE";
      const verb = (kind === "WYLACZENIE" ? EXCLUSION : SUPPLEMENT).exec(sentence)!;
      const verbAt = verb.index;
      const verbEnd = verb.index + verb[0].length;
      // The act must belong to the clause: right after the verb ("nie stosuje się przepisów ... Kodeksu"),
      // or before it in the same clause ("Przepisów ... Kodeksu ... nie stosuje się"), not elsewhere in the sentence.
      const near = acts.filter((act) =>
        (act.at >= verbAt && act.at - verbEnd <= 220 && !/;/u.test(sentence.slice(verbEnd, act.at))) ||
        (act.at < verbAt && verbAt - act.at <= 260 && !/[;]/u.test(sentence.slice(act.at, verbAt)) &&
          /przepis/iu.test(sentence.slice(Math.max(0, act.at - 200), act.at))));
      for (const act of near) {
        // Scope: from the last "przepis" before the act name up to the name.
        const before = sentence.slice(0, act.at);
        const from = Math.max(before.lastIndexOf("przepis"), 0);
        const reference = /(?:określon\p{L}*|o\s+któr\p{L}*\s+mowa|wymienion\p{L}*|w\s+rozumieniu)\s+w\s+(?:art\.[^,;:]{0,40})?$/u.test(before.slice(-90));
        out.push({ kind: reference ? "ODESLANIE" : kind, sourceEli: args.eli, sourceTitle: args.title, sourceArticle: args.article, targetName: act.name,
          targetAddress: act.address, targetEli: null, scope: scopeOf(before.slice(from)), fragment });
      }
      continue;
    }
    if (OPEN_SPECIAL.test(sentence) && !SELF.test(sentence.match(OPEN_SPECIAL)?.[0] ?? "")) {
      out.push({ kind: "ODREBNE", sourceEli: args.eli, sourceTitle: args.title, sourceArticle: args.article, targetName: null,
        targetAddress: null, targetEli: null, scope: null, fragment });
    }
  }
  return out;
}

const articleKey = (id: string): number => {
  const m = /^(\d+)([¹²³⁴⁵⁶⁷⁸⁹⁰]*)([a-z]*)$/u.exec(id);
  if (!m) return Number.NaN;
  const sup = [...m[2]!].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(c)).join("");
  return Number(m[1]) + (sup ? Number(sup) / 1000 : 0) + (m[3] ? (m[3].charCodeAt(0) - 96) / 100000 : 0);
};

/** Does the clause scope cover the article (path = its heading path in the target act)? */
export function scopeCovers(scope: CollisionScope | null, article: string, path: Array<[string, string]> | undefined): boolean {
  if (!scope) return true; // whole act
  if (scope.articles.includes(article)) return true;
  const key = articleKey(article);
  if (scope.ranges.some(([a, b]) => key >= articleKey(a) && key <= articleKey(b))) return true;
  if (!scope.units.length || !path) return false;
  return scope.units.every(([level, n]) => path.some(([l, m]) => l === level && m === n));
}

export interface CollisionRecord {
  eli: string;
  title: string | null;
  articleOrder: string[];
  articles: Record<string, string>;
  text?: string | null;
}

/** Key of an act title: "ustawy z dnia 30 maja 2014 r. o prawach konsumenta" -> date and subject. */
export function titleKeys(title: string): { code: string | null; dated: string | null; subject: string | null } {
  const t = title.replace(/\s+/gu, " ").trim().replace(/\.$/u, "");
  // Title of a t.j.: "... w sprawie ogłoszenia jednolitego tekstu ustawy o prawach konsumenta" (no date).
  const subject = /(?:tekstu\s+ustawy|^ustawa\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.)\s*(?:[–-]\s*)?(.+)$/iu.exec(t);
  const code = /[–-]\s*(Kodeks\s+[\p{L} ]+?)\s*$/u.exec(t) ?? /^(Kodeks\s+[\p{L} ]+?)\s*$/u.exec(t);
  const dated = /ustaw[ay]\s+z\s+dnia\s+(\d{1,2}\s+\p{L}+\s+\d{4})\s*r\.\s*(?:[–-]\s*)?(.+)$/iu.exec(t);
  return {
    code: code ? actNameKey(code[1]!) : null,
    dated: dated ? `${dated[1]!.toLocaleLowerCase("pl")}|${actNameKey(dated[2]!)}` : null,
    subject: subject ? actNameKey(subject[1]!) : null
  };
}

export interface CollisionHit extends CollisionClause { covers: "artykuł" | "jednostka" | "cały akt" }

/**
 * Names and addresses of acts -> ELI of the act's current text (the key of the copy). Built from titles
 * alone (no text read): `acts` are current ELI and title; `aliases` maps every ELI an act is known by
 * (map ELI, older t.j.) to its current ELI, so a clause citing an older t.j. address still finds the act.
 */
export class ActResolver {
  private readonly byCode = new Map<string, string>();
  private readonly byDated = new Map<string, string>();
  // A subject alone ("o prawach konsumenta") names an act only when one act of the copy has it.
  private readonly bySubject = new Map<string, string | null>();
  private readonly selfKeys = new Map<string, string | null>();

  constructor(acts: Array<{ eli: string; title: string | null }>, private readonly aliases: Map<string, string>) {
    for (const { eli, title } of acts) {
      const keys = titleKeys(title ?? "");
      if (keys.code && !this.byCode.has(keys.code)) this.byCode.set(keys.code, eli);
      if (keys.dated && !this.byDated.has(keys.dated)) this.byDated.set(keys.dated, eli);
      if (keys.subject) this.bySubject.set(keys.subject, this.bySubject.has(keys.subject) && this.bySubject.get(keys.subject) !== eli ? null : eli);
      this.selfKeys.set(eli, keys.code ?? keys.subject ?? (keys.dated ? keys.dated.split("|")[1]! : null));
    }
  }

  selfKey(eli: string): string | null { return this.selfKeys.get(eli) ?? null; }

  resolve(name: string, address: string | null): string | null {
    const named = namedActs(name)[0];
    return (
      (address ? this.aliases.get(address) : undefined) ??
      (named?.dateKey ? this.byDated.get(`${named.dateKey}|${named.key}`) : undefined) ??
      this.byCode.get(actNameKey(name)) ??
      (named && !/^kodeks /u.test(named.key) ? this.bySubject.get(named.key) ?? undefined : undefined) ??
      null
    );
  }
}

/** Clauses of every article of one act (keyed by its current ELI), targets resolved. */
export function clausesOfAct(eli: string, record: CollisionRecord, resolver: ActResolver): CollisionClause[] {
  const out: CollisionClause[] = [];
  const selfKey = resolver.selfKey(eli) ?? titleKeys(record.title ?? "").code;
  for (const article of record.articleOrder) {
    for (const clause of clausesOfArticle({ eli, title: record.title, article, text: record.articles[article] ?? "", selfKey })) {
      if (clause.targetName) {
        clause.targetEli = resolver.resolve(clause.targetName, clause.targetAddress);
        if (clause.targetEli === eli) continue;
      }
      out.push(clause);
    }
  }
  return out;
}

export class CollisionIndex {
  private readonly incoming = new Map<string, CollisionClause[]>();

  /** bySource: current ELI of an act -> its clauses (from clausesOfAct). */
  constructor(private readonly bySource: Map<string, CollisionClause[]>) {
    for (const clauses of bySource.values()) {
      for (const clause of clauses) {
        if (!clause.targetEli) continue;
        const list = this.incoming.get(clause.targetEli) ?? [];
        list.push(clause);
        this.incoming.set(clause.targetEli, list);
      }
    }
  }

  /**
   * Clauses written in the article itself, and clauses of other acts that reach it. `path` is the
   * article's heading path in the act (structureOf of its text), for clauses scoped by units.
   */
  forArticle(eli: string, article: string, path?: Array<[string, string]>, limit = 12): { own: CollisionClause[]; incoming: CollisionHit[]; wholeActCount: number } {
    const own = (this.bySource.get(eli) ?? []).filter((clause) => clause.sourceArticle === article);
    const specific: CollisionHit[] = [];
    const whole: CollisionHit[] = [];
    for (const clause of this.incoming.get(eli) ?? []) {
      if (!clause.scope) { whole.push({ ...clause, covers: "cały akt" }); continue; }
      if (!scopeCovers(clause.scope, article, path)) continue;
      const direct = clause.scope.articles.includes(article) || clause.scope.ranges.length > 0 && !clause.scope.units.length;
      specific.push({ ...clause, covers: direct ? "artykuł" : "jednostka" });
    }
    // Exclusions first: they change the answer; whole-act clauses are many (each act citing the code).
    const order = (c: CollisionHit) => (c.kind === "WYLACZENIE" ? 0 : c.kind === "POSILKOWE" ? 1 : 2);
    specific.sort((a, b) => order(a) - order(b));
    whole.sort((a, b) => order(a) - order(b));
    return { own, incoming: [...specific, ...whole.slice(0, Math.max(0, Math.min(5, limit - specific.length)))].slice(0, limit), wholeActCount: whole.length };
  }

  /** Clauses written in one act (keyed by its current ELI). */
  clausesOf(eli: string): readonly CollisionClause[] {
    return this.bySource.get(eli) ?? [];
  }

  stats(): { acts: number; clauses: number; resolved: number } {
    let clauses = 0;
    let resolved = 0;
    for (const list of this.bySource.values()) {
      clauses += list.length;
      resolved += list.filter((c) => c.targetEli).length;
    }
    return { acts: this.bySource.size, clauses, resolved };
  }
}

/** Stored next to the copy (collisions.json): clauses per act with the text they were read from. */
export interface CollisionFile {
  version: 1;
  acts: Record<string, { fetchedAt: string; clauses: CollisionClause[] }>;
}
export const COLLISION_FILE_VERSION = 1;
