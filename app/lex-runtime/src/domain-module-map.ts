import fs from "node:fs";
import path from "node:path";
import { provisionsForDetection } from "./legal-act-abbreviations.js";
import { criminalMatter } from "./matter-signals.js";
import type { LexSkillRegistry } from "./registry.js";
import { activeJurisdiction, activeJurisdictionPack, corpusFile, domainSkillPrefix, gridCode, isDomainSkill } from "./jurisdiction.js";
import { learnedConfidenceOf, learnedDistribution, learnedDomainFirst } from "./domain-learned.js";

/**
 * prawo-polskie-v2: "DR-skill właściwy -> moduł aktu prawnego". The domain comes
 * from its "Routing błyskawiczny" table; the act module from the domain's
 * MAPA-AKTOW.md ("Akt / zakres | ... | Moduł | Status"). Both are suggestions the
 * application computes from the case text: the model still decides and says so
 * when the case points elsewhere.
 */

export type FlashRoute = { skill: string; phrases: string[] };
export type ActEntry = { scope: string; resources: string[] };

// Lowercase without diacritics: module names are ASCII ("zasilek-pogrzebowy").
export function fold(text: string): string {
  return text
    .toLocaleLowerCase("pl")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

const STOP = new Set([
  "ustawa", "ustawy", "ustawie", "akt", "aktu", "akty", "zakres", "przepisy", "przepisow", "przepis", "prawo", "prawa",
  "modul", "current", "state", "uzupelnienie", "pokrycia", "routing", "inne", "pozostale", "dzial", "rozdzial", "rozdzialy",
  "oraz", "albo", "przez", "jako", "dotyczy", "wlasciwe", "wlasciwy", "biezace", "aktualne", "brzmienie", "indeks", "calego",
  "framework", "rodzina", "modulow", "lub", "dla", "the", "and", "nowe", "nowy", "zmiany", "przyp", "jw",
  "czy", "sie", "po", "za", "mi", "jak", "nie", "do", "od", "na", "ze", "co", "to", "gdy", "kiedy", "jest", "oraz",
  // Function words of a question and of a map's label: they name no act ("odpowiada wobec powoda"
  // matched „Reklama wobec nieletnich”, live test 2026-12-17).
  "wobec", "wedlug", "zgodnie", "pomimo", "mimo", "wzgledu", "wzgledem", "zwiazku", "sprawie", "przypadku", "takze",
  "rowniez", "ktory", "ktora", "ktore", "ktorego", "ktorej", "jego", "tego", "tylko", "miedzy", "poprzez", "wraz", "ponad",
  "okolo", "bardzo", "moze", "mozna", "musi", "jaki", "jaka", "jakie", "jakim",
  // Any proceeding has acts and filings: "skarga na czynności komornika" loaded the trustee's acts (PrUp, 27 000
  // characters) and "złożyć" the guardianship module (live run 2026-12-27).
  "czynnosc", "czynnosci", "zlozyc", "zlozenie", "zlozenia",
  "kto", "kogo", "komu", "kim", "czym", "czego", "gdzie", "dlaczego", "ile",
  // The parties of every proceeding ("powoda", "z powodu choroby" matched the court physician's act).
  "powod", "powoda", "powodu", "powodem", "powodowi", "powodowie", "powodow", "pozwany", "pozwana", "pozwanego", "pozwanej",
  "pozwanemu", "pozwanym", "pozwani", "pozwanych"
]);

// Words of four letters and more, and abbreviations written in capitals (KP, ZUS, VAT),
// these marked "=" (they match whole).
function words(text: string): string[] {
  return [
    ...new Set(
      (text.match(/[\p{L}0-9]{2,}/gu) ?? [])
        .filter((word) => word.length >= 4 || /^[\p{Lu}]{2,}$/u.test(word))
        .map((word) => (/^[\p{Lu}0-9]{2,}$/u.test(word) && word.length <= 5 ? `=${fold(word)}` : fold(word)))
        .filter((word) => !STOP.has(word.replace(/^=/, "")) && !/^=?(?:\d{1,3}|(?:19|20)\d\d)$/.test(word) && !/^(?:prze|przy|przez|przed)$/.test(word))
    )
  ];
}

// Words of a flash-routing phrase: each word of three letters and more counts
// ("prawo właściwe", "sąd pracy"); only function words are dropped.
const FUNCTION_WORDS = new Set(["dla", "nie", "sie", "przez", "oraz", "albo", "lub", "the", "and", "jak", "czy", "pod", "nad", "bez"]);
function phraseWords(phrase: string): string[] {
  return [
    ...new Set(
      (phrase.match(/[\p{L}0-9]{2,}/gu) ?? [])
        .filter((word) => word.length >= 3 || /^[\p{Lu}0-9]{2,}$/u.test(word))
        .map((word) => (/^[\p{Lu}0-9]{2,}$/u.test(word) && word.length <= 5 ? `=${fold(word)}` : fold(word)))
        .filter((word) => !FUNCTION_WORDS.has(word))
    )
  ];
}

// Inflectional endings (folded, longest first): "danych" and "dane" share "dan".
const ENDINGS = ["owie", "ach", "ami", "ych", "ich", "ego", "emu", "owi", "ow", "om", "em", "ie", "ek", "a", "e", "i", "y", "u", "o"];

// An abbreviation (KP, ZUS, RODO) matches whole; a word by its stem without the
// ending, a long one shorter still ("przetwarzanie" -> "przetwarz").
function stemOf(word: string): string {
  if (word.startsWith("=")) return word;
  const ending = ENDINGS.find((end) => word.endsWith(end) && word.length - end.length >= 3);
  const base = ending ? word.slice(0, -ending.length) : word;
  if (base.length < 8) {
    if (!WHOLE_STEMS.has(base)) {
      WHOLE_STEMS.add(base);
      strictTests.delete(base);
    }
    return base;
  }
  const stem = base.slice(0, -2);
  const next = LETTER_CLASS(base[stem.length]!);
  let letters = CUT_NEXT.get(stem);
  if (!letters) CUT_NEXT.set(stem, (letters = new Set()));
  if (!letters.has(next)) {
    letters.add(next);
    strictTests.delete(stem);
  }
  return stem;
}

// A long word's stem is cut by two letters ("urzednik" -> "urzedn", matching "urzednicy",
// "urzednicze"); the cut stem goes on with a letter of the kind its word had there (a vowel, or a
// consonant: "komornik" and "komornicy" alternate k/c), or ends. Without that,
// "sprzeciw" -> "sprzec" matched "sprzecznosci" and a pleading about contradictions in testimony
// pointed to the GDPR objection module (live test 2026-11-19).
const CUT_NEXT = new Map<string, Set<string>>();
const LETTER_CLASS = (letter: string): string => (/[aeiouy]/u.test(letter) ? "v" : "c");
// Stems that are a whole word's base: no such restriction.
const WHOLE_STEMS = new Set<string>();

// A short stem is an ending away from its word, not the start of another one
// ("powi" of "powiat" is not "powierzenia").
// A stem's test for one token, built once ("=kp" whole, else its forms by prefix).
const stemTests = new Map<string, (token: string) => boolean>();
// The act maps' words, tested strictly: a cut stem goes on as its word did (see CUT_NEXT).
const strictTests = new Map<string, (token: string) => boolean>();

function stemTest(stem: string, strict = false): (token: string) => boolean {
  const cache = strict ? strictTests : stemTests;
  let test = cache.get(stem);
  if (!test) cache.set(stem, (test = buildStemTest(stem, strict)));
  return test;
}

// Act-map stems another word starts with ("reklam" of "reklama" is not "reklamacja": a consumer's
// complaint about a car got the module on advertising to minors, live test 2026-12-18).
const STEM_FALSE_FRIENDS: Record<string, RegExp> = { reklam: /^reklamac/u, reklama: /^reklamac/u };

function buildStemTest(stem: string, strict: boolean): (token: string) => boolean {
  const unlike = strict ? STEM_FALSE_FRIENDS[stem] : undefined;
  if (unlike) {
    const test = buildStemTest(`~${stem}`, strict);
    return (token) => !unlike.test(token) && test(token);
  }
  if (stem.startsWith("~")) stem = stem.slice(1);
  if (stem.startsWith("=")) {
    const whole = stem.slice(1);
    return (token) => token === whole;
  }
  const forms = alternations(stem);
  // A flash-routing phrase keeps the loose test ("zawiadomił" is "zawiadomienie o wszczęciu").
  const next = !strict || WHOLE_STEMS.has(stem) ? undefined : CUT_NEXT.get(stem);
  return (token) =>
    forms.some(
      (form) =>
        token.startsWith(form) &&
        (form.length > 4 || token.length <= form.length + (form.length <= 3 ? 3 : 6)) &&
        (!next || token.length === form.length || next.has(LETTER_CLASS(token[form.length]!)))
    );
}

function hit(stem: string, tokens: string[]): boolean {
  return tokens.some(stemTest(stem, true));
}

/**
 * The words of a phrase in one place of the text, not scattered over a story: "umowa o
 * pracę" is not "bez umowy ... kolega z pracy", "sąd pracy" is not "sądu ... po pracy"
 * (benchmark 2026-10-10, 1000 kazusów). Words may stand in any order, a few words apart.
 */
const phraseTests = new Map<string, Array<(token: string) => boolean>>();

function phraseHit(phrase: string, have: string[]): boolean {
  let tests = phraseTests.get(phrase);
  if (!tests) {
    tests = phraseWords(phrase).map((word) => {
      const test = stemTest(stemOf(word));
      const other = FALSE_FRIENDS[word];
      return other ? (token: string) => !other.test(token) && test(token) : test;
    });
    phraseTests.set(phrase, tests);
  }
  if (!tests.length) return false;
  // Cheap test first: most phrases have a word the text lacks.
  if (!tests.every((test) => have.some(test))) return false;
  if (tests.length === 1) return true;
  const positions = tests.map((test) => have.flatMap((token, index) => (test(token) ? [index] : [])));
  const span = 2 * tests.length + 2;
  return positions[0]!.some((anchor) => positions.slice(1).every((list) => list.some((index) => Math.abs(index - anchor) <= span)));
}

// Polish vowel alternation inside the stem, after folding: "urzędu"/"urząd" ("urzed"/"urzad"),
// "męża"/"mąż" ("mez"/"maz"). The stem's last vowel e <-> a, for stems of four letters and more.
function alternations(stem: string): string[] {
  const match = /^(.{2,}?)([ae])([^aeiouy]+)$/u.exec(stem);
  if (!match || stem.length < 4) return [stem];
  return [stem, `${match[1]}${match[2] === "e" ? "a" : "e"}${match[3]}`];
}

// What a module says it covers: its headings and its "Zakres:" paragraph.
function moduleHead(file: string | null): string {
  if (!file) return "";
  let head = "";
  try {
    // The act header of a converted module (lines "**Akt:** …" and the "Moduł wskazuje przepis…"
    // contract) says which act and amendments apply, not what the module is about: it does not
    // count toward the window of 2 500 characters that describes the module. Nor does the
    // "**Stan prawny na dzień:**" line (zgł. #172): it dates the check, it does not describe the subject.
    head = fs
      .readFileSync(file, "utf8")
      .slice(0, 12_000)
      .split("\n")
      .filter((line) => !/^\*\*(?:Akt|Inne akty|Brzmienie|Stan prawny na dzień):?\*\*|^\*\*Moduł wskazuje przepis/u.test(line))
      .join("\n")
      .slice(0, 2_500);
  } catch {
    return "";
  }
  const headings = head
    .split("\n")
    .filter((line) => /^#{1,3}\s/.test(line) && !/HARD GATE|ALERT|ZAKAZ|CZYTAJ|CHANGELOG|STATUS|FAZA 0/iu.test(line))
    .map((line) => line.replace(/^#+\s*/, "").replace(/\.md\b/g, ""));
  const scope = /\*\*Zakres:?\*\*:?\s*([\s\S]{0,400}?)(?:\n\s*\n|$)/u.exec(head)?.[1] ?? "";
  // "**Hasła spraw:** ..." — the words a client uses for this module's matters.
  const keywords = /\*\*Hasła spraw:?\*\*:?\s*([^\n]{0,600})/u.exec(head)?.[1] ?? "";
  return [...headings, scope.replace(/\(art[^)]*\)/g, " "), keywords].join(" ");
}

function tokens(text: string): string[] {
  return fold(provisionsForDetection(text)).match(/[a-z0-9]{2,}/g) ?? [];
}

export function parseFlashRouting(markdown: string): FlashRoute[] {
  const section = /## Routing błyskawiczny[\s\S]*?(?=\n## |$)/u.exec(markdown)?.[0] ?? "";
  const rows: FlashRoute[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const skill = /`([a-z]{2}-\d{2}-[^`]+)`/u.exec(cells[2] ?? "")?.[1];
    if (!skill) continue;
    rows.push({ skill: skill.toLowerCase(), phrases: cells[1]!.split(",").map((phrase) => phrase.trim()).filter(Boolean) });
  }
  return rows;
}

// Words a phrase word's stem or vowel alternation reaches but which are other words
// ("praca" -> "precedens", "prąd" -> "prędkość", "obywatelstwo" -> "obywatelskie").
// Found by matching every phrase word against the words of all routing corpora.
const FALSE_FRIENDS: Record<string, RegExp> = {
  praca: /^prec/, pracy: /^prec/, prace: /^prec/, czas: /^czes/, pies: /^pi(?:as|esz)/, plan: /^plen/, szef: /^szaf/,
  prad: /^pred/, pradu: /^pred/, powiat: /^powiet/, powiatowa: /^powiet/, dzial: /^dziel/,
  udzielenie: /^udzial/, obywatelstwo: /^obywatelsk/, przychod: /^przych(?:od[nz]|yl)/, przychodnia: /^przychod(?!n)/,
  powierzenie: /^powierzch/, referendum: /^referendar/, niedziele: /^niedzial/,
  niedzialanie: /^niedziel/, sprzeciw: /^sprzeczn/, wspolnik: /^wspoln(?!ik)/, wspolnota: /^wspoln(?!ot)/,
  aplikant: /^aplikac/, dyrektywa: /^dyrektor/, szkolenia: /^szkol(?!en)/, przeglad: /^przeglos/,
  orzeczenie: /^orzeczni/, orzeczenia: /^orzeczni/, uzytkowanie: /^uzytkowni/,
  // Common words of 20 000 most frequent Polish ones (FrequencyWords pl, OpenSubtitles 2018) that a
  // one-word phrase reached (test set 2026-12-19, tests/routing-common-words.test.ts).
  zachem: /^zach(?!em)/, zachowek: /^zachow(?!e?k)/, poslowie: /^posl(?:uch|ub|ug|uz|izg|anc|ac$|al$|ala|ale)/,
  chwilowka: /^chwilow(?!k)/, dlug: /^dlug(?:o(?!w)|a$|ie|iej|iego|im$|imi|ich)/, komisant: /^komisa(?:rz|ria)/,
  reklamacja: /^reklam(?!ac)/, servicer: /^servic(?!er)/, spadek: /^sp(?:edz|edy|ad[aln])/,
  nieletni: /^nielat/, nieletniego: /^nielat/, przelozony: /^przeloz(?!on)/, renta: /^rent(?:g|own)/,
  kierownik: /^kierownic(?:e|a|ach|ami)$/, zasilek: /^zasil(?!e?k)/, starostwo: /^starosc/, globe: /^global/,
  kamieniolom: /^kamien(?!iolom)/, las: /^(?:laska|laske|laski|lasko|laser|last)/, mysliwy: /^mysliwc/,
  odpady: /^odpad(?:a$|am|n|l|aj)/, wiata: /^wi(?:atr|etr|etnam)/, wycieczka: /^wyciac/, szkola: /^szkolen/,
  mica: /^mic[hk]/, sad: /^sadz(?!ie)|^sadie/, rezerwa: /^rezerw(?:ac|at)/, dyplomata: /^dyplom(?!at)/,
  strategia: /^strat(?!eg)/, prasa: /^pres/,
  // The same scan over the words of 28 codes and statutes (ELI t.j. texts, 2026-12-19).
  sejm: /^sejmik/, zwierze: /^zwierzch/, wypowiedzenie: /^wypowiedz(?:i|ia|iach|iami|iom)$/, podatek: /^podatnos/,
  referendarz: /^referenda(?!rz)/, konwencja: /^konwent/, transport: /^transpoz/, susza: /^susz(?:ar|on|en)/,
  narzedzia: /^narzad/, dziennikarz: /^dziennik(?!ar)/
};
// Acronyms that are also common words once folded ("JEDZ" / "jedź", "RIO" / "Rio"): only in capitals.
const CASED_ACRONYMS = new Set(["=jedz", "=rio"]);
/** Domains whose flash-routing phrases the text contains, best first. */
export function flashDomains(
  rows: FlashRoute[],
  text: string,
  generic: (stem: string) => boolean = () => false
): Array<{ skill: string; matched: string[]; weight: number }> {
  const have = tokens(text);
  const capitals = new Set((text.match(/\p{Lu}{2,5}/gu) ?? []).map((word) => `=${fold(word)}`));
  const cased = (phrase: string) => phraseWords(phrase).every((word) => !CASED_ACRONYMS.has(word) || capitals.has(word));
  return rows
    .map((row) => {
      const matched = row.phrases.filter((phrase) => phraseHit(phrase, have) && cased(phrase));
      // A phrase of two words ("umowa o pracę", "monitoring wizyjny") says more than
      // one word of it ("umowa"), which then does not count again.
      const sets = matched.map((phrase) => phraseWords(phrase).map(stemOf));
      const weight = sets
        .filter((set, index) => !sets.some((other, at) => at !== index && other.length > set.length && set.every((stem) => other.includes(stem))))
        // One word many domains' act maps use ("odszkodowanie", "umowa") weighs half.
        .reduce((sum, set) => sum + (set.length === 1 && generic(set[0]!) ? 0.5 : set.length), 0);
      return { skill: row.skill, matched, weight };
    })
    .filter((row) => row.matched.length > 0)
    .sort((a, b) => b.weight - a.weight);
}

export function parseActMap(markdown: string, skill: string): ActEntry[] {
  const entries: ActEntry[] = [];
  let moduleColumn = -1;
  // Another country's map names its acts in their own language; the words of a case are in its table of topics.
  const topics = /^### Tematy\n[\s\S]*?(?=^#|(?![\s\S]))/mu.exec(markdown)?.[0];
  for (const line of (topics ?? markdown).split("\n")) {
    if (!line.trim().startsWith("|")) {
      moduleColumn = -1;
      continue;
    }
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const header = cells.findIndex((cell) => /^Moduł/u.test(cell));
    if (header >= 0) {
      moduleColumn = header;
      continue;
    }
    if (moduleColumn < 0 || /^:?-+/.test(cells[0] ?? "")) continue;
    const cell = cells[moduleColumn] ?? "";
    const resources = [
      ...cell.matchAll(/`((?:[a-z]{2}-\d{2}-[a-z0-9-]+\/modules\/)?mod-[A-Za-z0-9._-]+?)(?:\.md)?`/g)
    ].map((match) => (isDomainSkill(match[1]!) ? `${match[1]}.md` : `${skill}/modules/${match[1]}.md`));
    if (resources.length) entries.push({ scope: cells[0]!.replace(/\*\*/g, ""), resources });
  }
  return entries;
}

// A module named without its domain ("mod-KPA-..." in DR-04's map lives in DR-05).
export function locate(registry: LexSkillRegistry, skill: string, resource: string): string | null {
  if (registry.resolveResource(skill, resource)) return resource;
  const name = path.basename(resource);
  for (const other of registry.skills.values()) {
    if (!isDomainSkill(other.name) || other.name === skill) continue;
    const candidate = `${other.name}/modules/${name}`;
    if (registry.resolveResource(other.name, candidate)) return candidate;
  }
  return null;
}

// Words of the request itself, not of its matter ("pełna analiza prawna sprawy: podstawy,
// ryzyka, rekomendacje"): in an act map they named DR-01 and DR-13 for any question.
// "Klient", "mocodawca": who the lawyer asks for, in any matter, not what it is about (live 2026-12-19:
// "Klient … 0,6 promila" picked the car-repair fraud module by "klient" in its text).
const REQUEST_STEMS = new Set(["prawn", "prawnej", "praw", "spraw", "podstaw", "analiz", "ryzyk", "rekomenda", "szans", "peln", "pelnej", "=pelna", "klient", "klien", "mocodaw", "pierwsz", "kwalifika", "=bez"]);

/** `own`: the stems of the act's scope and the module's name; the rest comes from its headings and keywords. */
type Indexed = { entry: ActEntry; stems: string[]; own: ReadonlySet<string> };
/** Znacznik zmiany pliku (mtime i rozmiar) dla cache czytanych map; "-" gdy brak pliku. */
export function fileStamp(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return "-";
  }
}

// Jeden wpis na mapę; klucz z mtime i rozmiaru, plik czytany tylko po zmianie.
const cache = new Map<string, { key: string; value: { index: Indexed[]; df: Map<string, number> } }>();

function actIndex(registry: LexSkillRegistry, skill: string): { index: Indexed[]; df: Map<string, number> } {
  const record = registry.get(skill);
  if (!record) return { index: [], df: new Map() };
  const file = path.join(record.directory, "MAPA-AKTOW.md");
  const key = fileStamp(file);
  const cached = cache.get(file);
  if (cached?.key === key) return cached.value;
  let body = "";
  try {
    body = fs.readFileSync(file, "utf8");
  } catch {
    return { index: [], df: new Map() };
  }
  const mapped = parseActMap(body, skill)
    .map((entry) => ({ ...entry, resources: entry.resources.map((resource) => locate(registry, skill, resource)).filter((resource): resource is string => resource !== null) }))
    .filter((entry) => entry.resources.length > 0);
  // Modules of the domain the act map does not list: indexed by their own headings
  // and "Zakres:", marked as such (they cannot be suggested otherwise).
  const listed = new Set(mapped.flatMap((entry) => entry.resources));
  let files: string[] = [];
  try {
    files = fs.readdirSync(path.join(record.directory, "modules")).filter((file) => /^mod-.*\.md$/.test(file));
  } catch {
    files = [];
  }
  const unlisted = files
    .map((file) => `${skill}/modules/${file}`)
    .filter((resource) => !listed.has(resource))
    .map((resource) => ({ scope: `poza MAPA-AKTOW: ${path.basename(resource, ".md").replace(/^mod-/, "")}`, resources: [resource] }));
  const index = [...mapped, ...unlisted]
    .map((entry) => {
      // What the module is about: the act or scope, and the module's own name.
      const names = entry.resources.map((resource) => path.basename(resource, ".md").replace(/^mod-/, "").replace(/-/g, " "));
      const heads = entry.resources.map((resource) => moduleHead(registry.resolveResource(resource.split("/")[0]!, resource)));
      return {
        entry,
        stems: [...new Set(words([entry.scope, ...names, ...heads].join(" ")).map(stemOf))].filter((stem) => !REQUEST_STEMS.has(stem)),
        own: new Set(words([entry.scope, ...names].join(" ")).map(stemOf))
      };
    });
  const df = new Map<string, number>();
  // A register counts once, as the one module it is: thirty rows of conventions made "karta" and "wykonanie" common
  // words of the domain, and its Charter and enforcement modules were not found (2026-12-31).
  const plain = withoutRegisters(index);
  for (const item of plain) for (const stem of item.stems) df.set(stem, (df.get(stem) ?? 0) + 1);
  const registers = new Map<string, Set<string>>();
  for (const item of index.filter((entry) => !plain.includes(entry))) {
    const key = item.entry.resources[0]!;
    registers.set(key, new Set([...(registers.get(key) ?? []), ...item.stems]));
  }
  for (const stems of registers.values()) for (const stem of stems) df.set(stem, (df.get(stem) ?? 0) + 1);
  const value = { index, df };
  cache.set(file, { key, value });
  return value;
}

// In how many domains' act maps a stem appears: a word of four domains and more is generic.
const GENERIC_DOMAINS = 4;
// A module listed for so many acts is a register of acts on every subject (the multilateral conventions: "Europejska Karta
// Samorządu Terytorialnego", labour, children, pensions): their titles make no word of another domain generic.
const REGISTER_ROWS = 10;
function withoutRegisters<T extends { entry: { resources: string[] } }>(index: T[]): T[] {
  const rows = new Map<string, number>();
  for (const { entry } of index) for (const resource of entry.resources) rows.set(resource, (rows.get(resource) ?? 0) + 1);
  return index.filter(({ entry }) => !entry.resources.every((resource) => rows.get(resource)! >= REGISTER_ROWS));
}
const spread = new Map<string, Map<string, number>>();
function domainSpread(registry: LexSkillRegistry): Map<string, number> {
  const domains = [...registry.skills.keys()].filter((name) => isDomainSkill(name)).sort();
  const key = `${registry.root}:${domains.join(",")}`;
  const cached = spread.get(key);
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const domain of domains) {
    for (const stem of new Set(withoutRegisters(actIndex(registry, domain).index).flatMap((item) => item.stems))) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  }
  spread.set(key, counts);
  return counts;
}

// How many different words of the question the matched stems stand for ("pozwol" and
// "pozwole" are one word; a three-letter stem counts for none).
// Words of every kind of proceedings ("wyrok", "apelacja", "rozprawa", "protokół"): they name no
// domain by an act map alone (live test 2026-11-27: "Przeanalizuj ten wyrok pod kątem apelacji" in a
// civil case was given the Petty Offences Code as its only domain).
const PROCEDURAL_STEM = /^=?(?:wyrok|apelac|apelu|rozpraw|protok|orzecz|postanowi|zazal|skarg|dowod|swiad|pozew|pozw(?!ol)|sad(?!z)|sedzi|uzasadn|instanc|odwola|wniosk|pism)/u;

function distinctWords(stems: string[], have: string[]): number {
  // Distinct words of the row, not forms of one word ("protokół" and "protokoły" are one word).
  // Stems of one word ("pozwol", "pozwole") count once: a stem that begins another is the same word.
  const words: string[] = [];
  for (const stem of stems.filter((item) => item.replace(/^=/, "").length >= 4 && hit(item, have) && !PROCEDURAL_STEM.test(item)).sort((a, b) => a.length - b.length)) {
    if (!words.some((word) => stem.startsWith(word))) words.push(stem);
  }
  return words.length;
}

export type DomainModule = { resource: string; why: string; score: number; matched: string[] };

// How much a matched word says of the matter: -log2 of the share of all act modules that use it. "wykona" (61%),
// "brak" (79%) and "ogranicz" (51%) say next to nothing; "weksl" (2%) and "małżonk" (8%) name the matter. The act
// maps alone cannot tell: in one domain's map "wykona" stands once. A question on an enforcement clause got the
// modules on legacies ("wykona"), hostile takeovers ("ogranicz", "brak") and restructuring ("działal")
// (LawBenchmark run, 2026-12-31).
/** Bits a module needs: one word used by a tenth of the modules, or several commoner ones. */
const ENOUGH_BITS = 3.3;
/** A word of the act's scope or the module's name, not only of its headings. */
const OWN_WORD_BITS = 2.6;
const moduleWords = new Map<string, { modules: number; words: Map<string, number[]>; shares: Map<string, number> }>();

/** Fewer modules than this (a small country pack, in the language of its acts) say nothing of how common a word is. */
const ENOUGH_MODULES = 200;
/** Share of all domains' act modules whose text has the stem's word, counted from the skills' own files. */
function moduleShare(registry: LexSkillRegistry, stem: string): number {
  const domains = [...registry.skills.values()].filter((skill) => isDomainSkill(skill.name));
  const key = `${registry.root}:${domains.map((skill) => skill.name).sort().join(",")}`;
  let known = moduleWords.get(key);
  if (!known) {
    const words = new Map<string, number[]>();
    let modules = 0;
    const files = new Set(
      domains.flatMap((skill) => actIndex(registry, skill.name).index.flatMap((item) => item.entry.resources))
    );
    for (const resource of files) {
      const file = registry.resolveResource(resource.split("/")[0]!, resource);
      if (!file) continue;
      let text = "";
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      for (const word of new Set(fold(text).match(/[a-z0-9]{2,}/g) ?? [])) {
        const at = words.get(word);
        if (at) at.push(modules);
        else words.set(word, [modules]);
      }
      modules += 1;
    }
    moduleWords.set(key, (known = { modules, words, shares: new Map() }));
  }
  let share = known.shares.get(stem);
  if (share === undefined) {
    const test = stemTest(stem, true);
    const found = new Set<number>();
    for (const [word, at] of known.words) if (test(word)) for (const index of at) found.add(index);
    known.shares.set(stem, (share = known.modules >= ENOUGH_MODULES ? found.size / known.modules : 0));
  }
  return share;
}

/** The matched words together say enough of the matter; forms of one word count once. */
function namesMatter(registry: LexSkillRegistry, matched: string[], own: ReadonlySet<string>, text: string): boolean {
  const bits = new Map<string, number>();
  for (const stem of matched) {
    // An acronym counts when the question writes it as one ("UODO", not "pola" against a heading's "POLA").
    if (stem.startsWith("=") && !own.has(stem) && !new RegExp(`(?<![\\p{L}\\d])${stem.slice(1).toUpperCase()}(?![\\p{L}\\d])`, "u").test(text)) continue;
    const word = stem.replace(/^=/u, "").slice(0, 5);
    bits.set(word, Math.max(bits.get(word) ?? 0, -Math.log2(Math.max(moduleShare(registry, stem), 0.001))));
  }
  const named = matched.some((stem) => own.has(stem)) ? OWN_WORD_BITS : 0;
  return [...bits.values()].reduce((sum, value) => sum + value, named) >= ENOUGH_BITS;
}

/** The domain's act modules the case text points to (rarer words weigh more). */
export function suggestDomainModules(
  registry: LexSkillRegistry,
  skill: string,
  text: string,
  limit = 3,
  /** Rows chosen by common words too: to tell the domain, never to load a module. */
  loose = false
): DomainModule[] {
  const { index, df } = actIndex(registry, skill);
  const have = tokens(text);
  const scored = index
    .map((item) => {
      const matched = item.stems.filter((stem) => hit(stem, have));
      const score = matched.reduce((sum, stem) => sum + 1 / (df.get(stem) ?? 1), 0);
      return { item, matched, score };
    })
    // A specific word (in at most two rows): a long one alone, a short stem only with another word.
    // Or two words of the same row ("kontrola" + "podatkowa"), each common alone.
    .filter(
      (row) =>
        ((row.score >= 0.5 && row.matched.some((stem) => (df.get(stem) ?? 1) <= 2 && (stem.length >= 5 || row.matched.length >= 2))) ||
          (row.score >= 0.25 && row.matched.filter((stem) => stem.length >= 5).length >= 2)) &&
        (loose || namesMatter(registry, row.matched, row.item.own, text))
    )
    // Equal weight: the row naming more words of the case wins ("odmowa karty pobytu dla
    // cudzoziemca": the foreigners act, three words, before KPA, two).
    .sort((a, b) => b.score - a.score || b.matched.length - a.matched.length);
  const result: DomainModule[] = [];
  for (const row of scored) {
    for (const resource of row.item.entry.resources) {
      if (result.length >= limit || result.some((item) => item.resource === resource)) continue;
      result.push({ resource, why: `MAPA-AKTOW: ${row.item.entry.scope.slice(0, 90)}`, score: Number(row.score.toFixed(2)), matched: row.matched });
    }
  }
  return result;
}

/**
 * The module a domain should bring first: the one its own signal names ("adwokat"
 * for the bar-law domain), not the one an incidental common word ranked first.
 */
export function signalModule(domain: { matched: string[]; modules: DomainModule[] }): DomainModule | undefined {
  return signalModules(domain)[0] ?? domain.modules[0];
}

/** The domain's modules its own signal names (no fallback): the ones worth reading for the model. */
export function signalModules(domain: { skill?: string; matched: string[]; modules: DomainModule[] }, registry?: LexSkillRegistry): DomainModule[] {
  const signal = tokens(domain.matched.join(" "));
  // A word of the signal common to many rows of the domain's act map ("skarga" in "skarga
  // konstytucyjna" and in the complaint on delay) names no module alone: two words, or one rare.
  const df = registry && domain.skill ? actIndex(registry, domain.skill).df : undefined;
  const enough = (stems: string[]) =>
    stems.length >= 2 || (stems.length === 1 && stems[0]!.replace(/^=/u, "").length >= 6 && (!df || (df.get(stems[0]!) ?? 1) <= 3));
  // Either way round: the module's stem in a signal word ("prac" in "pracodawca"), or both from one
  // root ("monitori" of the act map, "monitoruje" of the phrase: five letters in common).
  const shared = (stem: string, word: string) => {
    let length = 0;
    while (length < stem.length && length < word.length && stem[length] === word[length]) length++;
    return length >= 5;
  };
  const named = domain.modules
    .map((module) => ({ module, stems: (module.matched ?? []).filter((stem) => hit(stem, signal) || signal.some((word) => shared(stem.replace(/^=/u, ""), word))) }))
    .filter((item) => enough(item.stems));
  // A module named only by words a better-ranked one names with more besides ("przedawnienie roszczenia" of a loan: the
  // bills of exchange and personal rights rows mention it too) is listed, not read for the model (live 2026-12-29).
  const same = (stem: string, other: string) => stem.startsWith(other) || other.startsWith(stem);
  const covers = (more: string[], less: string[]) =>
    less.every((stem) => more.some((other) => same(stem, other))) && more.some((stem) => !less.some((other) => same(stem, other)));
  return named.filter((item, index) => !named.slice(0, index).some((better) => covers(better.stems, item.stems))).map((item) => item.module);
}

/**
 * The domains for this text: the flash-routing rows it names, else the domains
 * whose act maps it points to most (one specific act or scope).
 */
// A foreign element (another country, its court or law, "za granicą"): the matter
// always raises jurisdiction and the applicable law (DR-14), whatever else it is.
const FOREIGN_ELEMENT = new RegExp(
  "(?<![a-z])(?:" +
    [
      "za granic", "zagraniczn", "z zagranicy", "transgraniczn", "miedzynarodow", "panstw(?:a|ie|em|o|ach) trzeci", "konsul(?:a|em|owi|ie|at|atu|acie)?\\b", "azj(?:a|i|ii)\\b", "azjatyck",
      "niemc", "niemiec", "francj", "francusk", "we wloszech", "wloch(?:y|ow|ami)?\\b", "wlosk(?:i|a|ie|iego|iej|im)\\b(?! orzech| kapust| koper)", "hiszpan", "portugal", "irland", "norweg", "norwe", "holand", "niderland",
      "belgi", "austri", "szwajcar", "szwec", "szwedz", "danii\\b", "dunsk", "finlandi", "czech(?:y|ach|ami|om)?\\b", "czesk", "slowac", "wegr", "wegier",
      "litw", "lotw", "estoni", "ukrain", "bialorus", "rosj", "rosyjsk", "rumuni", "bulgar", "grecj", "greck", "chorwac",
      "wielkiej brytanii", "wielka brytani", "brytyjsk", "anglii\\b", "angli[ia]\\b", "szkocj", "stanach zjednoczonych", "usa\\b", "amerykansk",
      "kanad", "australi", "chin(?:y|ach|ami)?\\b", "chinsk", "japoni", "indii\\b", "indyjsk", "turcj", "tureck", "izrael",
      "strasburg", "luksemburg", "monachium", "berlin", "londyn", "paryz", "wiedni", "w pradze\\b", "wilni", "kijow"
    ].join("|") +
    ")",
  "u"
);

const CONFLICT_QUESTION =
  /(?<![a-z])(?:praw\w* (?:ktorego|jakiego) (?:kraju|panstwa)|(?:wedlug|wg|na podstawie) (?:jakiego|ktorego) prawa|jakie prawo (?:bedzie |jest |sie )?(?:stosowan|wlasciw|zastosowan)|prawo\w* wlasciw\w*|(?:ktory|jaki) sad (?:bedzie |jest )?wlasciw|przed (?:ktorym|jakim) sadem|w (?:ktorym|jakim) kraju|jurysdykcj\w*|uznani\w* (?:wyroku|orzeczeni|rozwodu)|wykonani\w* (?:jego |tego )?(?:w polsce|wyroku|orzeczeni)|europejsk\w* (?:postepowani\w* w sprawie drobnych|nakaz\w* zaplaty|poswiadczeni\w* spadkow)|uprowadz\w*|konwencj\w* haask\w*|ekstradyc\w*|wybor\w* prawa|arbitraz\w*|skarg\w* (?:do etpc|miedzynarodow)|odzyskac (?:corke|syna|dziecko)|dziecko? (?:wrocil|wrocila) do polski|corka wrocila|syn wrocil)/u;

// "Dania" (kraj) bez polskich znaków to też "dania" (potrawy): kraj tylko w formach
// jednoznacznych ("Danię", "Danią") albo wielką literą wewnątrz zdania.
const DENMARK_FORMS = /(?<![\p{L}])dani[ęą](?![\p{L}])/iu;
const DENMARK_NAME = /(?<=[\p{Ll}\d,;:]\s{1,3})Dania(?![\p{L}])/u;

// Someone staying abroad for a while ("bo on jest za granicą") is a fact of the story, not a
// foreign element of the matter (live test 2026-11-27: a construction case named DR-14).
const STAYS_ABROAD = /(?<![a-z])(?:jest|byl|byla|bylem|bylam|bedzie|przebywa\w*|wyjechal\w*) (?:wtedy |akurat |obecnie |teraz )?za granic\w*/gu;

export function foreignElement(text: string): boolean {
  return FOREIGN_ELEMENT.test(fold(text).replace(STAYS_ABROAD, " ")) || DENMARK_FORMS.test(text) || DENMARK_NAME.test(text);
}

export function rankDomains(
  registry: LexSkillRegistry,
  rows: FlashRoute[],
  text: string,
  limit = 2,
  semantic?: Record<string, number> | null,
  /** The question is in the language of another country's acts, which vote (national-rag/own-language.ts): the Polish classifier does not read it. */
  ownLanguage = false
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }> {
  const ranked = rankDomainsFirst(registry, rows, text, limit);
  return semantic ? withSemanticDomains(registry, rows, text, ranked, semantic, limit, ownLanguage) : ranked;
}

// Routing by meaning (semantic-routing.ts): where no strong phrase settles the domain, the classifier
// and the vote of the most similar training cases decide together, at equal weight; a domain the
// case adds by its kind (criminal, foreign element) stays. Never strong: the model confirms the
// domain and pulls its modules (at 0.9 the vote was right in 94-100%, the strong bar is 99.6%).
// Measured 2026-12-13: 100 matters in everyday words 53% -> 82% first, routing-10000 93.0% -> 92.8%
// first and 95.2% -> 95.8% in the first two, DR pack test 72.2% -> 78.9%.
function withSemanticDomains(
  registry: LexSkillRegistry,
  rows: FlashRoute[],
  text: string,
  ranked: Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }>,
  semantic: Record<string, number>,
  limit: number,
  ownLanguage: boolean
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }> {
  if (ranked[0]?.strong || !Object.keys(semantic).length) return ranked;
  const phrased = rankByPhrases(registry, rows, text, ownLanguage ? 4 : limit);
  // The classifier knows the Polish numbers ("dr-NN"): with a country that numbers its domains otherwise the vote decides alone.
  const distribution = !ownLanguage && classifierServes(registry) ? learnedDistribution(text, gridNamed(phrased)) : null;
  // A question in the language of another country's acts: the facade's phrases (by weight) stand in for the classifier.
  const weight = phrased.reduce((sum, row) => sum + row.weight, 0);
  const learned = distribution
    ? Object.fromEntries(Object.entries(distribution).map(([code, value]) => [`${domainSkillPrefix()}-${code.slice(3)}`, value]))
    : ownLanguage && weight > 0 ? Object.fromEntries(phrased.map((row) => [row.skill.slice(0, domainSkillPrefix().length + 3), row.weight / weight])) : null;
  const codes = new Set([...Object.keys(semantic), ...Object.keys(learned ?? {})]);
  const mixed = [...codes]
    .map((code) => [code, learned ? ((learned[code] ?? 0) + (semantic[code] ?? 0)) / 2 : semantic[code] ?? 0] as const)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  const subject = domainSubject(text);
  const chosen = mixed.flatMap(([code, confidence]) => {
    const skill = [...registry.skills.keys()].find((name) => name.startsWith(`${code}-`));
    if (!skill) return [];
    const own = ranked.find((row) => row.skill === skill);
    const label = `podobne sprawy (pewność ${Math.round(confidence * 100)}%)`;
    return [{ skill, matched: [label, ...(own?.matched ?? [])], modules: own?.modules ?? suggestDomainModules(registry, skill, subject), strong: false }];
  });
  const kinds = ranked.filter((row) => MARKER.test(row.matched[0] ?? "") && !chosen.some((other) => other.skill === row.skill));
  return [...chosen, ...kinds];
}

function rankDomainsFirst(
  registry: LexSkillRegistry,
  rows: FlashRoute[],
  text: string,
  limit: number
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }> {
  const ranked = rankDomainsOnce(registry, rows, text, limit);
  // A foreign element first: a domain named only by a word of the procedure ("przed którym
  // sądem") is the conflict question itself, not a second matter.
  if (!ranked[0] || gridCode(ranked[0].skill) !== "dr-14") return ranked;
  return ranked.filter((row, index) => {
    const words = PROCEDURE[gridCode(row.skill)];
    return index === 0 || !words || !row.matched.length || !row.matched.every((phrase) => words.has(phrase.toLocaleLowerCase("pl")));
  });
}

function rankDomainsOnce(
  registry: LexSkillRegistry,
  rows: FlashRoute[],
  text: string,
  limit: number
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }> {
  // A domain the case adds by its kind (criminal, foreign element) is one more, not one
  // instead of the matter's second domain ("monitoring w pracy" stays with "co grozi").
  const phrased = withLearnedDomain(registry, text, rankByPhrases(registry, rows, text, limit));
  const ranked = withForeignElement(registry, text, phrased, limit);
  const room = (list: Array<{ skill: string }>) => limit + (list.some((row) => !phrased.some((own) => own.skill === row.skill)) ? 1 : 0);
  // A criminal matter (the application already requires the qualifier): DR-03 first,
  // or second when another domain has a phrase of its own ("mandat posła" after a conviction)
  // unless DR-03 has a phrase of several words that weighs as much ("czynny żal" of a late VAT
  // return is a KKS institution; "przestępstwo" alone does not outweigh "mandat posła").
  const criminal = [...registry.skills.keys()].find((name) => name.startsWith(`${domainSkillPrefix()}-03-`));
  if (!criminal || !criminalMatter(text) || ranked[0]?.skill === criminal) return ranked.slice(0, room(ranked)).map(withStrength);
  const own = ranked.find((row) => row.skill === criminal);
  const marked = { ...(own ?? { skill: criminal, matched: [], modules: suggestDomainModules(registry, criminal, text), weight: 0 }) };
  marked.matched = ["sprawa karna (kwalifikator)", ...marked.matched];
  const others = ranked.filter((row) => row.skill !== criminal);
  const specific = (own?.weight ?? 0) >= (others[0]?.weight ?? 0) && (own?.matched ?? []).some((phrase) => phrase.trim().split(/\s+/u).length >= 2);
  const order = (others[0]?.weight ?? 0) >= 2 && !specific ? [others[0]!, marked, ...others.slice(1)] : [marked, ...others];
  return order.slice(0, room(order)).map(withStrength);
}

/** The phrases' own ranking, without the learned domain (the classifier's features, train-domain-classifier.ts). */
export function phraseDomains(registry: LexSkillRegistry, rows: FlashRoute[], text: string, limit = 2): Array<{ skill: string; weight: number }> {
  return rankByPhrases(registry, rows, text, limit);
}

// The learned domain (domain-learned.ts) first where the classifier is confident and the phrases put
// another first or none; the phrases' own domains follow. Strong (its act modules preloaded) only
// from 90% confidence; below that it is a hint and the model confirms the domain and pulls the
// modules itself (user 2026-12-11: on doubt the target model fetches what it needs).
const LEARNED_STRONG = 0.9;
// Below 0.3 the phrases' domain is a doubt. 0.5 marked as many again with no gain in precision
// (2026-12-11, r10000: preloaded 99.7% right at 61% of cases against 99.8% at 57%).
const LEARNED_DOUBT = 0.3;
const classifierServes = (registry: LexSkillRegistry): boolean => domainSkillPrefix() === "dr" || Boolean(activeJurisdiction(registry.root)?.sharedGrid);
const gridNamed = <T extends { skill: string }>(ranked: T[]): T[] => ranked.map((row) => ({ ...row, skill: gridCode(row.skill) + row.skill.slice(5) }));

function withLearnedDomain(
  registry: LexSkillRegistry,
  text: string,
  ranked: Array<{ skill: string; matched: string[]; modules: DomainModule[]; weight: number }>
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; weight: number; doubt?: boolean }> {
  if (!classifierServes(registry)) return ranked;
  const abroad = domainSkillPrefix() !== "dr";
  const named = gridNamed(ranked);
  const got = learnedDomainFirst(text, named);
  if (!got) {
    // The phrases' domain the classifier contradicts (below LEARNED_DOUBT) is a doubt: nothing
    // preloaded, the model confirms it. Not lower: each round the model then spends costs the
    // whole prompt again (2026-12-11: ~70 000 tokens per round of a criminal matter).
    const top = ranked[0];
    const confidence = top ? learnedConfidenceOf(text, named, gridCode(top.skill)) : null;
    if (top && confidence !== null && confidence < LEARNED_DOUBT) return [{ ...top, doubt: true }, ...ranked.slice(1)];
    // One phrase the classifier confirms at LEARNED_STRONG settles the domain like two phrases
    // (2026-12-11, r10000: settled 99.6% right at 71% of cases against 99.7% at 61%).
    if (!abroad && top && confidence !== null && confidence >= LEARNED_STRONG && top.weight < 2) return [{ ...top, weight: 2 }, ...ranked.slice(1)];
    return ranked;
  }
  const skill = [...registry.skills.keys()].find((name) => isDomainSkill(name) && gridCode(name) === got.code);
  if (!skill) return ranked;
  // Learned on Polish matters: for another country it names a domain, never settles it.
  const settles = !abroad && got.confidence >= LEARNED_STRONG;
  const own = ranked.find((row) => row.skill === skill);
  // The classifier learned "zamawiający" from public procurement: with only that word it does not settle DR-07.
  if (own && ranked[0] !== own && withoutPrivateOrder(own, text) !== own) return ranked;
  // The phrases' domain named the same thing more precisely ("skarga na czynność komornika"
  // over "komornik"): the longer phrase decides, not the classifier.
  const top = ranked[0];
  const lower = (phrase: string) => phrase.toLowerCase();
  if (
    own &&
    top &&
    own.matched.length > 0 &&
    own.matched.every((phrase) => top.matched.some((longer) => lower(longer) !== lower(phrase) && lower(longer).includes(lower(phrase))))
  )
    return ranked;
  const row = own ?? { skill, matched: [], modules: suggestDomainModules(registry, skill, domainSubject(text)), weight: 0 };
  const marked = {
    ...row,
    matched: [`klasyfikator dziedzin (pewność ${Math.round(got.confidence * 100)}%)`, ...row.matched],
    weight: Math.max(row.weight, ranked[0]?.weight ?? 0, settles ? 2 : 0),
    ...(settles ? {} : { doubt: true })
  };
  return [marked, ...ranked.filter((other) => other !== own)];
}

// A domain named by the kind of the case (criminal, foreign element) or by a phrase of two
// words and more; one word ("umowa", "sąd", "sąsiad") names a domain only possibly involved.
const MARKER = /^(?:sprawa karna \(kwalifikator\)|element zagraniczny)/u;
function withStrength({ weight, doubt, ...row }: { skill: string; matched: string[]; modules: DomainModule[]; weight: number; doubt?: boolean }) {
  return { ...row, strong: !doubt && (weight >= 2 || MARKER.test(row.matched[0] ?? "")) };
}

// DR-14 named for a foreign element of a legal matter: second after the matter's own
// domain. Alone only when its act map names a module of the case ("firma z Czech nie
// zapłaciła za dostawę"); a country alone ("wakacje w Grecji") names no matter.
function withForeignElement(
  registry: LexSkillRegistry,
  text: string,
  ranked: Array<{ skill: string; matched: string[]; modules: DomainModule[]; weight: number }>,
  limit: number
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; weight: number }> {
  const international = [...registry.skills.keys()].find((name) => isDomainSkill(name) && gridCode(name) === "dr-14");
  if (!international || !foreignElement(text)) return ranked;
  // The question is the conflict itself (which law, which court, a foreign judgment, a child
  // taken abroad): DR-14 first, the matter second (benchmark series 3, 2026-10-10).
  const conflict = CONFLICT_QUESTION.test(fold(text));
  if (!conflict && ranked.slice(0, limit).some((row) => row.skill === international)) return ranked;
  const own = ranked.find((row) => row.skill === international);
  const marked = { ...(own ?? { skill: international, matched: [], modules: suggestDomainModules(registry, international, text), weight: 0 }) };
  if (!own) marked.matched = ["element zagraniczny (jurysdykcja, prawo właściwe)", ...marked.matched];
  const others = ranked.filter((row) => row.skill !== international);
  if (others.length) return conflict ? [marked, ...others] : [others[0]!, marked, ...others.slice(1)];
  if (own) return ranked;
  return marked.modules.length ? [marked] : [];
}

// Words of the procedure, not of the matter: an administrative decision, a court, a judge,
// a lawyer, court fees. A building permit appealed to the WSA is DR-09 first, a child taken
// abroad heard by a judge is DR-14 first (benchmark 2026-10-10, 1000 kazusów: such words
// put DR-05 or DR-12 first in 61 full case descriptions).
const PROCEDURE: Record<string, Set<string>> = {
  "dr-05": new Set(
    [
      "KPA", "decyzja urzędu", "decyzja administracyjna", "SKO", "WSA", "NSA", "bezczynność", "przewlekłość", "Samorządowe kolegium odwoławcze",
      "postępowanie administracyjne", "interes prawny", "zaświadczenie", "ponaglenie", "organ administracji", "sąd administracyjny",
      "wojewódzki sąd administracyjny", "skarga kasacyjna", "skarga kasacyjna do NSA", "decyzja wojewody", "wojewoda odmówił", "odwołanie od decyzji",
      "decyzja ostateczna", "organ pierwszej instancji", "organ drugiej instancji", "urzędnik", "urząd nie odpowiada", "uchylenie decyzji",
      "przywrócenie terminu do wniesienia odwołania", "nie rozpatruje wniosku", "rozpatrzenie wniosku", "skarga do sądu administracyjnego",
      "odrzucenie skargi", "stwierdzenie nieważności decyzji", "wznowienie postępowania administracyjnego", "braki wniosku",
      "uzupełnienie braków wniosku", "wszczęcie postępowania administracyjnego", "zawiadomienie o wszczęciu postępowania", "skarga na bezczynność",
      "kara administracyjna", "administracyjna kara pieniężna", "starostwo", "oględziny", "decyzja o zwrocie"
    ].map((phrase) => phrase.toLocaleLowerCase("pl"))
  ),
  "dr-12": new Set(
    [
      "Sąd", "adwokat", "radca", "radca prawny", "sędzia", "pełnomocnik z urzędu", "adwokat z urzędu", "kancelaria adwokacka", "prezes sądu",
      "nie wyznaczył rozprawy", "wyznaczenie rozprawy", "biegły sądowy", "koszty zastępstwa procesowego", "koszty pozwu", "koszty sądowe",
      "opłata sądowa", "opłata od pozwu", "opłata od apelacji", "zwolnienie od kosztów sądowych", "referendarz", "mediacja", "mediator", "notariusz"
    ].map((phrase) => phrase.toLocaleLowerCase("pl"))
  ),
  // "Orzecznictwo SN w sprawie zachowku": the matter first, case-law research (DR-16) second.
  // Evidence motions are the conduct of the case, not its matter
  // (live test 2026-11-27: a construction works claim named DR-16 first).
  "dr-16": new Set(["orzecznictwo SN", "orzecznictwo Sądu Najwyższego", "wnioski dowodowe", "wniosek dowodowy"].map((phrase) => phrase.toLocaleLowerCase("pl")))
};

function substanceFirst<T extends { skill: string; matched: string[]; weight: number }>(ranked: T[]): T[] {
  const top = ranked[0];
  const words = top ? PROCEDURE[gridCode(top.skill)] : undefined;
  if (!top || !words || !top.matched.every((phrase) => words.has(phrase.toLocaleLowerCase("pl")))) return ranked;
  // A case-law search names its matter in one word ("zadośćuczynienie"); a procedure word needs two.
  const least = gridCode(top.skill) === "dr-16" ? 1 : Math.max(2, top.weight * 0.75);
  const matter = ranked.find((row) => row !== top && !PROCEDURE[gridCode(row.skill)] && row.weight >= least);
  if (!matter) return ranked;
  // DR-16 stays second and no stronger than the matter (the mechanical domain pick takes a strong one first).
  const second = gridCode(top.skill) === "dr-16" ? { ...top, weight: Math.min(top.weight, matter.weight) } : top;
  return [matter, second, ...ranked.filter((row) => row !== matter && row !== top)];
}

// The court or office a text names, where it is, and what the court did in the case are not the
// matter's subject (user 2026-11-19): "odpowiedź do sądu", "Sąd Okręgowy w Katowicach XI Wydział
// Pracy", "ul. …", "Sąd dopuścił dowód", "sąd wyznaczył rozprawę" name no domain. A complaint about
// the court ("sąd nie wyznaczył rozprawy od roku") stays: it is the matter.
const COURT_ADDRESSEE =
  /(?<![\p{L}])(?<!(?:prawo|prawa|prawem|dostęp|dostępu|dostępie)\s)(?:do|w|we|przed|dla|od)\s+s[aą]d(?:u|zie|em|ów)(?![\p{L}])(?!\s+(?:administracyjn|polubown|pracy|rodzinn|najwy[zż]sz|apelacyjn|okr[eę]gow|rejonow|gospodarcz|konstytucyjn|dyscyplinarn|karn)\p{L}*)|(?<![\p{L}])s[aą]dowi(?![\p{L}])/giu;
const COURT_NAME =
  /(?<![\p{L}])[sS][aą]d(?:u|zie|em|owi)?\s+(?:[rR]ejonow|[oO]kr[eę]gow|[aA]pelacyjn)\p{L}*(?:\s+(?:dla|w|we)\s+\p{Lu}[\p{L}-]*(?:\s+\p{Lu}[\p{L}-]*){0,3})?/gu;
const COURT_DIVISION = /(?<![\p{L}])(?:[IVXL]{1,5}\s+)?wydzia[lł]\p{L}*(?:\s+(?!\d)[\p{L}-]+|\s+i){0,6}/giu;
const STREET_ADDRESS = /(?<![\p{L}])(?:ul\.|ulica|al\.|aleja|pl\.|plac)\s+[^\n,;]{1,60}|\b\d{2}-\d{3}\s+\p{Lu}[\p{L}-]+/gu;
const COURT_ACTION =
  /(?<![\p{L}])s[aą]d(?![\p{L}])(?:\s+(?:I|II|pierwszej|drugiej)\s+instancji)?\s+(?:dopu[sś]ci|oddali|odrzuci|zas[aą]dzi|uwzgl[eę]dni|wezwa|postanowi|wyda|umorzy|zawiesi|przes[lł]ucha|zobowi[aą]za|wyznaczy|zarz[aą]dzi|przyzna|ustali|uzna|nakaza|skaza|uniewinni|zwr[oó]ci|pouczy|odroczy|zamkn[aą]|otworzy|odebra|przyj[aą]|stwierdzi|oceni)\p{L}*/giu;

// The caution a witness or a party gets in every hearing record ("pouczony o odpowiedzialności karnej z
// art. 233 k.k.") is procedure, not a criminal matter (live test 2026-11-27: a civil construction
// case loaded the module of crimes against justice and listed DR-03).
export const PERJURY_CAUTION =
  /pouczon\p{L}*\s+o\s+(?:treści\s+)?(?:odpowiedzialności\s+karnej|uprawnieniach)[^.\n]{0,80}?art\.?\s*233(?:\s*§\s*\d+)?\s*(?:k\.?\s?k\.?|KK|Kodeksu\s+karnego)/giu;

// Who wrote or decided a document is not its subject: the letterhead "Kancelaria Adwokacka", the
// signature "adwokat Jan Nowak", "Sędzia Anna Kowalska" in a judgment (live test 2026-12-17: a labour
// case's pleadings named the bar-law domain first). A matter about a lawyer ("skarga na adwokata",
// "przewinienie dyscyplinarne adwokata") names no person after the word and stays.
const LETTERHEAD = /(?<![\p{L}])kancelari\p{L}*\s+(?:adwokack|radc|prawn)\p{L}*(?:\s+prawn\p{L}*)?/giu;
const REPRESENTATIVE =
  /(?<![\p{L}])(?:[aA]dw\.|[rR]\.\s?pr\.|[aA]dwokat|ADWOKAT|[rR]adca\s+[pP]rawny|RADCA\s+PRAWNY|[aA]plikant\s+(?:adwokacki|radcowski)|[sS]ędzia|SĘDZIA|SSO|SSR|SSA|SSN)(?=[ \t]+(?:\p{Lu}|\[))(?:[ \t]+(?:\p{Lu}[\p{L}.-]*|\[[^\]\n]{1,40}\])){0,3}/gu;
/** A document's heading without its author and judges (letterhead, signatures): the matter stays. */
export function withoutAuthors(text: string): string {
  return text.replace(LETTERHEAD, " ").replace(REPRESENTATIVE, " ");
}

// "… zwaną „Zamawiającym”" names a party of an ordinary contract (works, software, a specific task), not a public
// contracting authority: a shop system ordered by a bakery was read with three modules of the procurement law
// (contract test 2026-12-27). Any sign of a procurement procedure keeps the words.
const ORDERING_PARTY = /zwan\p{L}*\s+(?:dalej\s+|w\s+dalszej\s+części\s+(?:umowy\s+)?)?[„"'*\s]*Zamawiając/iu;
const PUBLIC_PROCUREMENT =
  /(?<![\p{L}])(?:zamówie\p{L}*\s+publiczn|praw\p{L}*\s+zamówień|p\.?z\.?p\.?(?![\p{L}])|przetarg|SWZ|SIWZ|KIO(?![\p{L}])|Krajow\p{L}*\s+Izb\p{L}*\s+Odwoławcz|wadium|oferent|ofert|gmin|powiat|województw|skarb\p{L}*\s+państwa|jednostk\p{L}*\s+(?:samorządu|sektora)|fundusz\p{L}*\s+(?:europejsk|unijn))/iu;

export function domainSubject(text: string): string {
  const own = ORDERING_PARTY.test(text) && !PUBLIC_PROCUREMENT.test(text) ? text.replace(/(?<![\p{L}])(?:zamawiając|zamówie(?:ni|ń))\p{L}*/giu, " ") : text;
  return own
    .replace(PERJURY_CAUTION, " ")
    .replace(COURT_ACTION, " ")
    .replace(COURT_NAME, " ")
    .replace(COURT_DIVISION, " ")
    .replace(STREET_ADDRESS, " ")
    .replace(COURT_ADDRESSEE, " ");
}

// The bare word "sąd" names no domain; a phrase with it does ("sąd polubowny", "prezes sądu").
const withoutBareCourt = (rows: FlashRoute[]): FlashRoute[] =>
  rows.map((row) => ({ ...row, phrases: row.phrases.filter((phrase) => fold(phrase).trim() !== "sad") }));

// A phrase borrowed from the Polish facade weighs three quarters of the country's own one.
function ownPhrasesFirst<T extends { skill: string; matched: string[]; weight: number }>(row: T, rows: FlashRoute[]): T {
  if (domainSkillPrefix() === "dr" || !row.matched.length) return row;
  const own = new Set(rows.find((item) => item.skill === row.skill)?.phrases ?? []);
  const share = row.matched.filter((phrase) => own.has(phrase)).length / row.matched.length;
  return { ...row, weight: row.weight * (0.75 + 0.25 * share) };
}

let borrowed: { key: string; rows: FlashRoute[] } | null = null;
/**
 * The chosen country's flash routing with the phrases of the Polish facade for the same domains ("wójt", "poseł",
 * "warunki zabudowy"): the user asks in the same words whatever the law. The country's own rows decide where
 * a phrase stands in both, and its manifest moves the matters it keeps elsewhere (`siatka-inaczej`).
 */
export function withSharedPhrases(registry: LexSkillRegistry, rows: FlashRoute[]): FlashRoute[] {
  const provider = domainSkillPrefix() === "dr" ? null : activeJurisdiction(registry.root);
  if (!provider?.sharedGrid || !rows.length) return rows;
  const file = corpusFile(registry.root, "prawo-polskie-v2/SKILL.md");
  const key = `${provider.pack}:${fileStamp(file)}:${rows.length}:${rows.reduce((sum, row) => sum + row.phrases.length, 0)}`;
  if (borrowed?.key === key) return borrowed.rows;
  let polish: FlashRoute[] = [];
  try {
    polish = parseFlashRouting(fs.readFileSync(file, "utf8"));
  } catch {
    return rows;
  }
  const home = new Map<string, string>();
  for (const row of rows) for (const phrase of row.phrases) home.set(fold(phrase), gridCode(row.skill));
  for (const [number, phrases] of Object.entries(provider.gridExceptions ?? {})) for (const phrase of phrases) home.set(fold(phrase), `dr-${number}`);
  const extra = new Map<string, string[]>();
  for (const row of polish) {
    for (const phrase of row.phrases) {
      const code = home.get(fold(phrase)) ?? row.skill.slice(0, 5);
      extra.set(code, [...(extra.get(code) ?? []), phrase]);
    }
  }
  // One word in another form ("Policja", "policja", "police") is one phrase, not three.
  const form = (phrase: string) => phraseWords(phrase).map(stemOf).sort().join(" ");
  borrowed = {
    key,
    rows: rows.map((row) => {
      const known = new Set(row.phrases.map(form));
      return { ...row, phrases: [...row.phrases, ...(extra.get(gridCode(row.skill)) ?? []).filter((phrase) => !known.has(form(phrase)) && known.add(form(phrase)))] };
    })
  };
  return borrowed.rows;
}

function rankByPhrases(
  registry: LexSkillRegistry,
  rows: FlashRoute[],
  text: string,
  limit: number
): Array<{ skill: string; matched: string[]; modules: DomainModule[]; weight: number }> {
  // The court a letter goes to is its addressee, not its subject: "odpowiedź do sądu" in a labour case
  // named the courts-and-legal-professions domain by the one word "sąd" (live test 2026-11-19).
  const subject = domainSubject(text);
  const flash = substanceFirst(
    withoutBorrowedLabourWords(
      flashDomains(withoutBareCourt(withSharedPhrases(registry, rows)), subject, (stem) => domainSpread(registry).get(stem)! >= GENERIC_DOMAINS)
        .filter((row) => registry.get(row.skill))
        .map((row) => ownPhrasesFirst(row, rows))
        .map((row) => ({ ...row, modules: suggestDomainModules(registry, row.skill, subject) })),
      subject
    ).map((row) => withoutPrivateOrder(withoutClaimInterest(row, subject), subject)).sort((a, b) => b.weight - a.weight || (b.modules[0]?.score ?? 0) - (a.modules[0]?.score ?? 0))
  ).slice(0, limit);
  if (flash.length) return withoutSubsumedPhrases(flash);
  const have = tokens(subject);
  return [...registry.skills.values()]
    .filter((skill) => isDomainSkill(skill.name))
    .map((skill) => ({ skill: skill.name, modules: suggestDomainModules(registry, skill.name, subject, 3, true) }))
    // Without a flash-routing phrase: two words of one act-map row, not one shared word
    // ("odpowiedzi" is not a data subject request).
    .filter((row) => (row.modules[0]?.score ?? 0) >= 1 && distinctWords(row.modules[0]!.matched, have) >= 2)
    .sort((a, b) => b.modules[0]!.score - a.modules[0]!.score)
    // Without a flash-routing phrase a second domain is named only when its act map
    // fits nearly as well (one shared word is not a second matter).
    .filter((row, index, rows) => index === 0 || row.modules[0]!.score >= 0.75 * rows[0]!.modules[0]!.score)
    .slice(0, limit)
    .map((row) => ({ skill: row.skill, matched: [`mapa aktów: ${row.modules[0]!.why.replace(/^MAPA-AKTOW: /, "")}`], modules: row.modules, weight: 0 }))
    // Words together ("obowiązki informacyjne") tell the domain; only modules that name the matter are read.
    .map((row) => ({ ...row, modules: suggestDomainModules(registry, row.skill, subject) }));
}

// Words labour law shares with civil contracts: the remuneration of a contractor and its reduction
// for defects (art. 560 k.c.), a site manager, a notice. Without a word of employment they name
// labour law only possibly (live test 2026-11-27: a construction works case went to DR-04).
const SHARED_WITH_CIVIL = new Set(["wynagrodzenie", "potrącenie z wynagrodzenia", "potrącenia z wynagrodzenia", "potrącenie", "obniżenie wynagrodzenia", "kierownik", "wypowiedzenie", "umowa na czas określony", "umowa na czas nieokreślony", "kara umowna", "premia", "szef"]);
const EMPLOYMENT = /(?<![a-z])(?:pracodawc\w*|pracowni\w*|zatrudni\w*|umow\w* o prac\w*|stosun\w* pracy|zakla\w* pracy|kodeks\w* pracy|k\.p\.|zus\w*|etat\w*|urlop\w*|swiadectw\w* pracy|zwolni\w* (?:z pracy|dyscyplinar)\w*|zwolnieni\w* lekarsk\w*|mobbing\w*|nadgodzin\w*|sad\w* pracy|wydzial\w* pracy)/u;
function withoutBorrowedLabourWords<T extends { skill: string; matched: string[]; weight: number }>(ranked: T[], text: string): T[] {
  if (EMPLOYMENT.test(fold(text))) return ranked;
  const out = ranked.map((row) =>
    gridCode(row.skill) === "dr-04" && row.matched.every((phrase) => SHARED_WITH_CIVIL.has(phrase.toLocaleLowerCase("pl")))
      ? { ...row, weight: Math.min(row.weight, 1.5) }
      : row
  );
  return out;
}

// Statutory interest in a statement of claim or a judgment ("z odsetkami ustawowymi za opóźnienie")
// is part of the claim, not a calculation asked for: DR-16 (calculators) counts it only when the
// text asks to count (live test 2026-11-27: a construction claim's files named DR-16 first).
const CLAIM_INTEREST = new Set(["odsetki ustawowe", "odsetki", "wnioski dowodowe", "wniosek dowodowy"]);
const COUNT_ASKED = /(?<![a-z])(?:policz\w*|oblicz\w*|wylicz\w*|przelicz\w*|ile (?:wynios|bed|mam|wynos|to)\w*|kalkulator\w*|kwot\w* odsetek)/u;
function withoutClaimInterest<T extends { skill: string; matched: string[]; weight: number }>(row: T, text: string): T {
  if (gridCode(row.skill) !== "dr-16" || !row.matched.length || !row.matched.every((phrase) => CLAIM_INTEREST.has(phrase.toLocaleLowerCase("pl")))) return row;
  return COUNT_ASKED.test(fold(text)) ? row : { ...row, weight: Math.min(row.weight, 1.5) };
}

// "Zamawiający" and "zamówienie" name the parties of any contract for work, IT or supplies. Without a word of
// public procurement they are no matter of DR-07 (live test 2026-12-26: a private contract for a shop
// system loaded three procurement modules, 33 000 characters in every step).
const PRIVATE_ORDER = new Set(["zamawiający", "zamówienie", "zamówienia"]);
const PROCUREMENT_SIGN = /(?<![a-z])(?:pzp|swz|siwz|kio|przetarg\w*|wadi\w*|ofert\w* (?:najkorzystniejsz|przetargow)\w*|zamowie\w* (?:publiczn|sektorow|podprog|uzupelniajac|bagatel)\w*|publiczn\w* zamowie\w*|udzieleni\w* zamowieni\w*|zamawiajac\w* publiczn\w*|krajow\w* izb\w* odwolawcz\w*|gmin\w*|powiat\w*|wojewodztw\w*|starost\w*|urz(?:ad|ed)\w*|skarb\w* panstwa|szpital\w*|dotacj\w*|unijn\w*|wykluczen\w*|wykluczy\w*|odrzuc\w* ofert\w*|podprogow\w*)/u;
function withoutPrivateOrder<T extends { skill: string; matched: string[]; weight: number }>(row: T, text: string): T {
  if (gridCode(row.skill) !== "dr-07" || !row.matched.length || !row.matched.every((phrase) => PRIVATE_ORDER.has(phrase.toLocaleLowerCase("pl")))) return row;
  return PROCUREMENT_SIGN.test(fold(text)) ? row : { ...row, weight: Math.min(row.weight, 0.25) };
}

// A later domain's phrase that is part of a longer phrase of the first ("umowa na czas określony"
// inside "umowa najmu na czas określony") is the first domain's matter: it does not count for the
// later one (live test 2026-11-27: a lease named labour law strong and loaded its act module).
function withoutSubsumedPhrases<T extends { matched: string[]; weight: number }>(ranked: T[]): T[] {
  // "na czas nieokreślony" is the same notion as "na czas określony".
  const stems = (phrase: string) => phraseWords(phrase).map((word) => stemOf(word).replace(/^nie(?=\p{L}{4})/u, ""));
  const first = (ranked[0]?.matched ?? []).map(stems);
  return ranked.map((row, index) => {
    if (index === 0) return row;
    const subsumed = row.matched.filter((phrase) => {
      const own = stems(phrase);
      return own.length > 1 && first.some((other) => other.length > own.length && own.every((stem) => other.includes(stem)));
    });
    if (!subsumed.length) return row;
    const weight = Math.max(0, row.weight - subsumed.reduce((sum, phrase) => sum + phraseWords(phrase).length, 0));
    // What is left are single words ("wypowiedzenie", "wynagrodzenie"): a domain possibly involved.
    const phraseLeft = row.matched.some((phrase) => !subsumed.includes(phrase) && phraseWords(phrase).length > 1);
    return { ...row, weight: phraseLeft ? weight : Math.min(weight, 1.5) };
  });
}

export function domainHintPrompt(
  domains: Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong?: boolean }>,
  loaded: ReadonlySet<string> = new Set(),
  modelChooses = false
): string {
  // Several domains of one case: the ones its kind or a phrase of its own names are read
  // (or set aside in a sentence); one shared word only lets the model reach for a domain.
  const secondary = domains.slice(1);
  const required = secondary.filter((domain) => domain.strong === true).map((domain) => domain.skill);
  const possible = secondary.filter((domain) => domain.strong === false).map((domain) => domain.skill);
  return [
    `# DZIEDZINA I MODUŁ AKTU — WSKAZÓWKA APLIKACJI (${activeJurisdictionPack()}: routing błyskawiczny, MAPA-AKTOW dziedziny)`,
    ...domains.map(
      (domain) =>
        `- ${domain.skill}: sygnały ${domain.matched.map((phrase) => `„${phrase}”`).join(", ")}` +
        (domain.modules.length
          ? `; moduły aktu dla tej sprawy: ${domain.modules
              .map((module) => `${module.resource} (${module.why})${loaded.has(module.resource) ? " — wczytany przez aplikację poniżej, nie czytaj go ponownie" : ""}`)
              .join("; ")}`
          : "")
    ),
    `Ścieżka ${activeJurisdictionPack()}: SKILL.md właściwej dziedziny, potem moduł aktu prawnego z jej MAPA-AKTOW. Gdy treść sprawy wskazuje inną dziedzinę lub inny moduł, powiedz to wprost i wczytaj właściwy.`,
    ...(required.length && modelChooses
      ? [
          `Sprawa wielodziedzinowa (${required.join(", ")} obok ${domains[0]!.skill}): aplikacja nie wczytała modułów dziedzin wtórnych. Wczytaj moduł dziedziny wtórnej (z listy wyżej albo z indeksu jej SKILL.md) tylko, gdy to pytanie dotyczy jej części sprawy; inaczej pomiń ją jednym zdaniem.`
        ]
      : required.length
      ? [
          `Sprawa wielodziedzinowa: oprócz ${domains[0]!.skill} przeczytaj SKILL.md ${required.join(", ")} i moduł aktu dla ich części sprawy, zanim odpowiesz. Dziedzinę, która nie dotyczy tej sprawy, pomiń, mówiąc w jednym zdaniu dlaczego.`
        ]
      : []),
    ...(possible.length
      ? [`Dziedzina możliwa (jedno wspólne słowo): ${possible.join(", ")} — wczytaj ją tylko, gdy pytanie dotyczy jej części sprawy.`]
      : []),
    // Doubt about the domain itself: nothing preloaded, the model decides and pulls what it needs.
    ...(domains[0]!.strong === false
      ? [
          `Dziedzina niepewna: aplikacja nie wczytała modułów ${domains[0]!.skill}. Ustal dziedzinę z treści sprawy, wczytaj SKILL.md właściwej dziedziny i z jej indeksu modułów tylko moduły potrzebne do tej sprawy (pozostałe pomiń).`
        ]
      : [])
  ].join("\n");
}
