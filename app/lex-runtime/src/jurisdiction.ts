import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { eliCapabilityNotice, eliCountry } from "./eli/eli-countries.js";

/**
 * Jurisdiction provider: the country whose law the application works with. Each country is a
 * package of the corpus with JURYSDYKCJA.md — the content keys (JUR:<key>) and the block
 * DOSTAWCA JURYSDYKCJI (language, currency, domain skills, MCP connectors and the providers of
 * the application's national components). Chosen in Settings ("Jurysdykcja"), Polish law by default.
 *
 * A component this application has no provider for in the chosen country is reported as missing
 * (degraded, named to the user and the model), never served by another country's component.
 */

export const DEFAULT_JURISDICTION_PACK = "prawo-polskie-v2";
/** The second part of the Polish package: its modules, read by the JUR: keys. */
const POLISH_MODULES = "prawo-polskie-moduly-v1";

/** Packages of other countries, apart from the shared corpus: jurysdykcje/<kraj>/<skill>/… (Rwanda: jurysdykcje/rwanda/rw-02-…). */
export const COUNTRY_PACKS = "jurysdykcje";

function directories(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(directory, entry.name));
  } catch {
    return [];
  }
}

/** Skill folders of the corpus: its own, then those of the country packages. */
export function corpusSkillDirectories(root: string): string[] {
  const own = directories(root).filter((directory) => path.basename(directory) !== COUNTRY_PACKS);
  return [...own, ...directories(path.join(root, COUNTRY_PACKS)).flatMap(directories)];
}

/** The file of a corpus path that opens with a skill's name ("rw-02-…/modules/x.md"), wherever that skill's folder lies. */
export function corpusFile(root: string, relative: string): string {
  const [first = "", ...rest] = relative.split("/");
  const direct = path.join(root, first);
  if (!first || first.startsWith(".") || fs.existsSync(direct)) return path.join(direct, ...rest);
  const folder = directories(path.join(root, COUNTRY_PACKS)).map((country) => path.join(country, first)).find((directory) => fs.existsSync(directory));
  return path.join(folder ?? direct, ...rest);
}

/** The corpus path of a file as skills name it: without jurysdykcje/<kraj>/. */
export function corpusRelative(root: string, file: string): string {
  const parts = path.relative(root, file).split(path.sep);
  return (parts[0] === COUNTRY_PACKS && parts.length > 2 ? parts.slice(2) : parts).join("/");
}

/** National components of the application, each served by a provider of one country. */
export const JURISDICTION_COMPONENTS = [
  "weryfikacja-przepisow",
  "orzecznictwo",
  "rejestry",
  "anonimizacja",
  "ocr",
  "semantyka",
  "sady"
] as const;
export type JurisdictionComponent = (typeof JURISDICTION_COMPONENTS)[number];

/** Providers implemented in this application (the code that serves the component). */
export const IMPLEMENTED_PROVIDERS: Readonly<Record<JurisdictionComponent, readonly string[]>> = {
  "weryfikacja-przepisow": ["pl-eli", "rw-amategeko"],
  orzecznictwo: ["pl-sady", "rw-amategeko"],
  rejestry: ["pl-krs-vat-ceidg"],
  anonimizacja: ["pl", "rw-nazwiska"],
  ocr: ["pl", "rw-skany"],
  semantyka: ["pl", "rw-moduly"],
  sady: ["pl", "rw-ustawa-30-2018"]
};

export const COMPONENT_LABELS: Readonly<Record<JurisdictionComponent, string>> = {
  "weryfikacja-przepisow": "weryfikacja przepisów",
  orzecznictwo: "orzecznictwo",
  rejestry: "rejestry podmiotów",
  anonimizacja: "anonimizacja (imiona, nazwiska, adresy, identyfikatory)",
  ocr: "OCR",
  semantyka: "reguły semantyczne",
  sady: "baza sądów"
};

export type JurisdictionProvider = {
  pack: string;
  country: string;
  name: string;
  language: string;
  currency: string;
  /** Map of the domain skills (dr-*) of this jurisdiction. */
  domains: string;
  /** Prefix of its domain skills: "dr" (dr-02-…) for Polish law, the country code (de-02-…) for another. */
  domainPrefix: string;
  /** The sixteen domains carry the Polish numbers: the routing rules and phrases of the user's language serve this law too. */
  sharedGrid?: boolean;
  /** Phrases this country keeps in another domain than Poland does: number -> phrases ("09" -> "MPZP"). */
  gridExceptions?: Record<string, string[]>;
  /** Directory of the MCP connectors (dist/lex-mcp.mjs, installer), corpus-relative. */
  connectors: string;
  connectorServers: string[];
  /** Key of the source hierarchy module. */
  sourceHierarchy: string;
  localModel: string | null;
  components: Record<JurisdictionComponent, string>;
};

export type JurisdictionStatus = {
  provider: JurisdictionProvider;
  supported: JurisdictionComponent[];
  missing: Array<{ component: JurisdictionComponent; provider: string }>;
};

let settingsFile: string | null = null;

export function configureJurisdiction(dir: string | null): void {
  settingsFile = dir ? path.join(dir, "jurisdiction.json") : null;
}

type JurisdictionSettings = { pack?: unknown; country?: unknown };

/** The legal system one piece of work was started in. */
export type HeldJurisdiction = { pack: string; country: string };

const held = new AsyncLocalStorage<{ value: HeldJurisdiction }>();

/**
 * Work under way keeps its legal system: Settings changed while a pleading was being written gave its next step
 * another country's modules (measured 2026-12-25: the drafting step read Rwandan law for a Polish claim).
 * Called at the start of a request; a change in Settings counts from the next one.
 */
export function holdJurisdiction(): void {
  held.enterWith({ value: { pack: activeJurisdictionPack(), country: activeCountry() } });
}

/** A pleading written in several messages goes on in the legal system it was started in. True when that differs from Settings. */
export function continueInJurisdiction(value: HeldJurisdiction | undefined): boolean {
  const current = held.getStore();
  if (!value || !current || (value.pack === current.value.pack && value.country === current.value.country)) return false;
  current.value = { pack: value.pack, country: value.country };
  return true;
}

/**
 * The mechanical lock of the other countries' law bases (user, 2026-12-25): the rulings database, the copy of the acts
 * and a country's own database answer only a request held in their country, whichever tool, gate or check asks.
 * Work outside a request (downloads, their status in Settings) is not held and goes on.
 */
export function lawBaseClosed(country: string): boolean {
  const current = held.getStore();
  if (!current) return false;
  return (process.env.LEX_JURISDICTION_COUNTRY?.trim() ? activeCountry() : current.value.country) !== country;
}

function savedSettings(): JurisdictionSettings {
  const current = held.getStore();
  if (current) return current.value;
  if (!settingsFile) return {};
  try {
    return JSON.parse(fs.readFileSync(settingsFile, "utf8")) as JurisdictionSettings;
  } catch {
    return {};
  }
}

function saveSettings(value: { pack: string; country: string }): void {
  if (!settingsFile) throw new Error("JURISDICTION_NOT_CONFIGURED");
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const temporary = `${settingsFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), "utf8");
  fs.renameSync(temporary, settingsFile);
}

/**
 * The chosen package: LEX_JURISDICTION_PACK (deployment), then Settings, then Polish law.
 * An empty string: the chosen country has no package (no facade, no domain skills of its own):
 * no other country's package stands in for it (user, 2026-11-08: "inne wtedy wyłączasz").
 */
export function activeJurisdictionPack(): string {
  const configured = process.env.LEX_JURISDICTION_PACK?.trim();
  if (configured) return configured;
  const value = savedSettings().pack;
  if (value === "") return "";
  if (typeof value === "string" && /^[a-z0-9-]+$/u.test(value)) return value;
  return DEFAULT_JURISDICTION_PACK;
}

/** The country whose legal system the application applies (ISO code; Settings; Polish law by default). */
export function activeCountry(): string {
  const configured = process.env.LEX_JURISDICTION_COUNTRY?.trim().toUpperCase();
  if (configured && /^[A-Z]{2}$/u.test(configured)) return configured;
  const saved = savedSettings().country;
  if (typeof saved === "string" && /^[A-Z]{2}$/u.test(saved)) return saved;
  return "PL";
}

export function setActiveJurisdictionPack(root: string, pack: string): JurisdictionProvider {
  const provider = readJurisdictionProvider(root, pack);
  if (!provider) throw new Error("JURISDICTION_UNKNOWN");
  saveSettings({ pack, country: provider.country });
  return provider;
}

/** The legal system of a country: its package when the corpus has one, otherwise none (no domain skills). */
export function setActiveCountry(root: string, country: string): JurisdictionProvider | null {
  if (!/^[A-Z]{2}$/u.test(country)) throw new Error("JURISDICTION_UNKNOWN");
  const provider = listJurisdictions(root).find((item) => item.country === country) ?? null;
  saveSettings({ pack: provider?.pack ?? "", country });
  return provider;
}

/**
 * A skill the chosen legal system offers: another country's facade package and domain skills
 * ("dr-02-…" are Polish law) are not offered; a country without a package has none of them.
 */
export function skillOfferedInJurisdiction(name: string, facades: ReadonlySet<string>, root: string | null = corpusRoot): boolean {
  const pack = activeJurisdictionPack();
  if (facades.has(name)) return name === pack;
  if (/^[a-z]{2}-\d{2}-/u.test(name)) return Boolean(pack) && name.startsWith(`${domainSkillPrefix(root)}-`);
  return true;
}

/**
 * Corpus folders of the legal systems that are switched off, as paths under the corpus: an account model that reads
 * the corpus with its own file tools gets them refused, so it works on the chosen country's modules alone.
 */
export function inactiveCorpusFolders(root: string): string[] {
  const facades = new Set(listJurisdictions(root).map((provider) => provider.pack));
  return corpusSkillDirectories(root)
    .filter((directory) => {
      const name = path.basename(directory);
      return !skillOfferedInJurisdiction(name, facades, root) || (name === POLISH_MODULES && activeJurisdictionPack() !== DEFAULT_JURISDICTION_PACK);
    })
    .map((directory) => path.relative(root, directory).split(path.sep).join("/"));
}

/**
 * The method that follows from the legal family. Civil law (default): the act and its unit are the source, case law
 * persuades. Common law: statute AND precedent; the reasoning goes through the binding judgments (ratio decidendi,
 * court hierarchy, distinguishing); a provision without the judgments that read it is half the answer. Mixed systems:
 * per field, as the register says. Nordic: the country's own act (no civil code), preparatory works and doctrine read
 * from the source, supreme-court practice as guidance without stare decisis.
 */
export function familyMethod(entry: ReturnType<typeof eliCountry>): string {
  if (!entry) return "";
  const caseLaw = entry.caseLaw ? ` Orzeczenia czytaj tym samym narzędziem (${entry.caseLaw.source}; ${entry.caseLaw.note.slice(0, 200)}).` : "";
  if (entry.family === "common-law") {
    return (
      " RODZINA PRAWA: COMMON LAW — metoda: shared/RODZINA-PRAWA-COMMON-LAW.md (CL-1…CL-7, wczytaj przed pierwszym powołaniem). Źródłami są ustawa i precedens. Dla każdej osi sporu ustal: (1) ustawę, jeśli jest, i jej brzmienie; " +
      "(2) orzeczenia wiążące według hierarchii sądów tej jurysdykcji (stare decisis) i ich ratio decidendi — odróżnij je od obiter dicta; " +
      "(3) czy stan faktyczny da się odróżnić (distinguishing); (4) orzeczenia innych jurysdykcji common law tylko jako perswazyjne. " +
      "Bramki metody (zakres normy, oś czasu, wykładnia) stosuj do ustawy i do ratio orzeczenia. Odpowiedź bez sprawdzonego orzecznictwa oznacz jako niepełną." +
      (entry.code === "US" ? " USA: prawo federalne i stanowe są odrębne — ustal stan, którego prawo stosujesz, zanim powołasz przepis lub orzeczenie." : "") +
      caseLaw
    );
  }
  if (entry.family === "nordyckie") {
    return (
      " RODZINA PRAWA: NORDYCKA — metoda: shared/RODZINA-PRAWA-NORDYCKIE.md (NR-1…NR-6, wczytaj przed pierwszym powołaniem). " +
      "(1) Ustal państwo i jego status (UE albo EOG/EFTA) — ustawa jednego państwa nordyckiego nie jest prawem drugiego, także przy ustawach wspólnych Norden; czytaj wersję państwa sprawy. " +
      "(2) Nie ma kodeksu cywilnego: znajdź właściwą ustawę dla osi sporu. " +
      "(3) Prace przygotowawcze i nauka są źródłami wykładni — powołuj je tylko po odczycie z urzędowego źródła w tej turze. " +
      "(4) Orzeczenia sądu najwyższego mają wagę wskazówki dla stosowania prawa, bez formalnego stare decisis: pisz „linia sądu najwyższego wskazuje”, nie „wiąże”." +
      caseLaw
    );
  }
  if (entry.family === "mieszane") {
    return ` RODZINA PRAWA: SYSTEM MIESZANY — dla dziedzin opartych na common law metoda shared/RODZINA-PRAWA-COMMON-LAW.md (CL-1…CL-7). ${entry.familyNote ?? "Ustal dla danej dziedziny, czy źródłem jest kodeks, czy precedens."} Dla dziedzin opartych na common law ustal też orzeczenia wiążące i ich ratio.${caseLaw}`;
  }
  return "";
}

/** The sentence for the model when the chosen country is not Poland: its law only, the rest off. */
export function foreignLegalSystemNotice(country: string): string | null {
  if (country === "PL") return null;
  const entry = eliCountry(country);
  const name = entry?.name ?? country;
  return (
    `System prawny wybrany w ustawieniach: ${name}. Stosuj wyłącznie prawo tego kraju (i prawo UE, jeśli kraj jest członkiem UE). ` +
    "Prawo polskie, polskie skille dziedzinowe (dr-*), polskie konektory, korpus polskich ustaw i weryfikacja w ELI/ISAP są wyłączone: nie powołuj polskich przepisów. " +
    "Skille metod (router, shared, analiza umów, pisma) stosuj jako metodę, a ich polskie przykłady zastąp prawem wybranego kraju. " +
    (activeJurisdictionPack() && country === activeCountry() ? "Klucze JUR: otwierają moduły tego kraju; „NIE DOTYCZY” w module znaczy, że instytucji tam nie ma: napisz to i nie szukaj polskiego przepisu. " : "") +
    `Brzmienie przepisów ustalaj narzędziem read_country_law (baza kraju, jeśli jest na liście narzędzi), a bez niego read_national_legislation ze źródła urzędowego (${entry?.portal ?? "portal urzędowy kraju"}; ${entry?.text?.note ? entry.text.note.slice(0, 220) : "odczyt do ustalenia"}). ` +
    "Przepis, którego nie odczytano, oznacz jako niezweryfikowany; nie podawaj brzmienia z pamięci." +
    familyMethod(entry) +
    " Prawo kanoniczne (Kodeks Prawa Kanonicznego, vatican.va) czytasz tym samym narzędziem niezależnie od kraju; wiąże tekst łaciński."
  );
}

function manifestFields(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const match of text.matchAll(/^\|\s*`([a-z][a-z0-9-]*)`\s*\|\s*`([^`]+)`\s*\|/gmu)) fields.set(match[1]!, match[2]!);
  return fields;
}

const providerCache = new Map<string, { mtimeMs: number; provider: JurisdictionProvider | null }>();

/** The provider block of a package's JURYSDYKCJA.md, or null when the package declares none. */
// "09: MPZP, warunki zabudowy; 12: notariat" of the manifest's `siatka-inaczej`.
function gridExceptions(text: string): Record<string, string[]> {
  return Object.fromEntries([...text.matchAll(/(\d{2}):\s*([^;]+)/gu)].map((match) => [match[1]!, match[2]!.split(",").map((item) => item.trim()).filter(Boolean)]));
}

export function readJurisdictionProvider(root: string, pack: string): JurisdictionProvider | null {
  if (!/^[a-z0-9-]+$/u.test(pack)) return null;
  const file = corpusFile(root, `${pack}/JURYSDYKCJA.md`);
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const cached = providerCache.get(file);
  if (cached?.mtimeMs === mtimeMs) return cached.provider;
  const provider = parseProvider(fs.readFileSync(file, "utf8"), pack);
  providerCache.set(file, { mtimeMs, provider });
  return provider;
}

function parseProvider(text: string, pack: string): JurisdictionProvider | null {
  const fields = manifestFields(text);
  const country = fields.get("kraj");
  if (!country) return null;
  const components = Object.fromEntries(
    JURISDICTION_COMPONENTS.map((component) => [component, fields.get(component) ?? ""])
  ) as Record<JurisdictionComponent, string>;
  return {
    pack,
    country,
    name: fields.get("nazwa") ?? pack,
    language: fields.get("jezyk") ?? "",
    currency: fields.get("waluta") ?? "",
    domains: fields.get("dziedziny") ?? "",
    domainPrefix: fields.get("prefiks-dziedzin") ?? "dr",
    ...(fields.get("siatka-dziedzin") === "dr" ? { sharedGrid: true, gridExceptions: gridExceptions(fields.get("siatka-inaczej") ?? "") } : {}),
    connectors: fields.get("konektory") ?? "",
    connectorServers: (fields.get("konektory-serwery") ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
    sourceHierarchy: fields.get("hierarchia-zrodel") ?? "",
    localModel: fields.get("model-lokalny") ?? null,
    components
  };
}

/** Every package of the corpus with a provider block: the entries of the "Jurysdykcja" list. */
export function listJurisdictions(root: string): JurisdictionProvider[] {
  return corpusSkillDirectories(root)
    .map((directory) => readJurisdictionProvider(root, path.basename(directory)))
    .filter((provider): provider is JurisdictionProvider => Boolean(provider))
    .sort((a, b) => (a.pack === DEFAULT_JURISDICTION_PACK ? -1 : b.pack === DEFAULT_JURISDICTION_PACK ? 1 : a.name.localeCompare(b.name)));
}

export function activeJurisdiction(root: string): JurisdictionProvider | null {
  return readJurisdictionProvider(root, activeJurisdictionPack());
}

/** Which national components the application serves for the provider and which it lacks. */
export function jurisdictionStatus(provider: JurisdictionProvider): JurisdictionStatus {
  const supported: JurisdictionComponent[] = [];
  const missing: JurisdictionStatus["missing"] = [];
  for (const component of JURISDICTION_COMPONENTS) {
    const id = provider.components[component];
    // A provider serves only its own country ("pl-…" for PL): another country's package never gets it.
    const ownCountry = id.split("-")[0] === provider.country.toLowerCase();
    if (id && ownCountry && IMPLEMENTED_PROVIDERS[component].includes(id)) supported.push(component);
    else missing.push({ component, provider: id || "brak" });
  }
  return { provider, supported, missing };
}

/** The sentence for the model and the answer when the chosen country lacks components (degraded). */
export function jurisdictionDegradedNotice(status: JurisdictionStatus): string | null {
  if (!status.missing.length) return null;
  // No provider reads the country's acts: what its ELI still gives (the official address).
  const eli = status.missing.some((item) => item.component === "weryfikacja-przepisow") ? eliCapabilityNotice(status.provider.country) : null;
  return (
    `Jurysdykcja ${status.provider.name}: aplikacja nie ma dostawcy dla: ` +
    status.missing.map((item) => COMPONENT_LABELS[item.component]).join(", ") +
    ". Te elementy nie są wykonywane automatycznie (TRYB ZDEGRADOWANY); nie zastępuj ich prawem innego kraju." +
    (eli ? ` ${eli}` : "")
  );
}

/** The MCP connector package (dist/lex-mcp.mjs) of the chosen jurisdiction. */
export function jurisdictionConnectorPackage(root: string): string | null {
  const provider = activeJurisdiction(root);
  return provider?.connectors ? path.join(corpusFile(root, provider.connectors), "dist", "lex-mcp.mjs") : null;
}

/** The routing map of the chosen jurisdiction's domain skills (field `dziedziny`), corpus-relative. */
export function jurisdictionDomainMap(root: string): string {
  return activeJurisdiction(root)?.domains || (activeJurisdictionPack() ? `${activeJurisdictionPack()}/ROUTING-MAP.md` : "");
}

// The corpus the registry scanned last: the domain prefix of the chosen jurisdiction is read there.
let corpusRoot: string | null = null;

export function registerJurisdictionCorpus(root: string): void {
  corpusRoot = root;
}

/** The corpus the registry scanned last (null before the first scan). */
export function jurisdictionCorpus(): string | null {
  return corpusRoot;
}

/** Prefix of the chosen jurisdiction's domain skills ("dr" for Polish law). */
export function domainSkillPrefix(root: string | null = corpusRoot): string {
  return (root ? activeJurisdiction(root)?.domainPrefix : null) || "dr";
}

/** A domain skill of the chosen jurisdiction ("dr-02-…" for Polish law); another country's is not. */
export function isDomainSkill(name: string | null | undefined, root: string | null = corpusRoot): boolean {
  return Boolean(name) && new RegExp(`^${domainSkillPrefix(root)}-\\d{2}-`, "u").test(name!);
}

/** The Polish number of a domain skill ("rw-14-…" -> "dr-14") when the country shares the grid; else its own code. */
export function gridCode(skill: string, root: string | null = corpusRoot): string {
  const code = skill.slice(0, 5);
  const provider = root && !code.startsWith("dr-") ? activeJurisdiction(root) : null;
  return provider?.sharedGrid && code.startsWith(`${provider.domainPrefix}-`) ? `dr-${code.slice(3)}` : code;
}

/** The domain-skill name pattern of the chosen jurisdiction, for patterns that embed it. */
export function domainSkillSource(root: string | null = corpusRoot): string {
  return `${domainSkillPrefix(root)}-\\d{2}`;
}

// Question about another state's law of a family (UP-5), while another jurisdiction is active.
const COMMON_LAW_MENTION = /\bcommon law\b|praw\p{L}*\s+(?:angielsk|brytyjsk|amerykańsk|irlandzk|kanadyjsk|australijsk|indyjsk|nowozelandzk|singapursk)|\b(?:Angli|Wielk\p{L}*\s+Brytani|Stan\p{L}*\s+Zjednoczon|USA|Irlandi|Kanad|Australi|Nowej?\s+Zelandi|Singapur|Hongkong)\p{L}*/iu;
const NORDIC_MENTION = /praw\p{L}*\s+(?:duńsk|szwedzk|norwesk|fińsk|islandzk|nordyck)|\b(?:Dani|Szwecj|Norwegi|Finlandi|Islandi|Wysp\p{L}*\s+Owczych)\p{L}*/iu;

/**
 * The legal-family method modules (shared/RODZINA-PRAWA-COMMON-LAW.md, -NORDYCKIE.md) are active only
 * in their own jurisdictions, or for a question about such a state's law (user 2026-11-15): elsewhere
 * they are neither loaded nor read.
 */
export function familyModuleActive(resource: string, query = "", country = activeCountry()): boolean {
  const name = resource.split("/").at(-1) ?? resource;
  const family = eliCountry(country)?.family;
  if (name === "RODZINA-PRAWA-COMMON-LAW.md") return family === "common-law" || family === "mieszane" || COMMON_LAW_MENTION.test(query);
  if (name === "RODZINA-PRAWA-NORDYCKIE.md") return family === "nordyckie" || NORDIC_MENTION.test(query);
  return true;
}
