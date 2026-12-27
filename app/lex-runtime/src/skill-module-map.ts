import fs from "node:fs";
import path from "node:path";
import type { LexSkillRegistry } from "./registry.js";
import { RESTORED_LIMIT, draftingSchema, matchSchema, parseSchemaCatalog, type SchemaEntry } from "./skill-schema-catalog.js";

/**
 * Module maps of a skill read from its SKILL.md (sections such as "Moduły PRIMARY —
 * wczytaj na podstawie typu umowy", "W2.1 — Moduły do wczytania przed redakcją",
 * "KIEDY WCZYTAĆ REFERENCES/"): each entry is a module with the condition written
 * next to it and, when the section belongs to a stage (W1/W2/W3), that stage.
 * The application loads the entries that apply to this turn instead of leaving
 * the conditional modules to the model.
 */
export type ModuleEntry = {
  resource: string;
  condition: string;
  heading: string;
  stage: string | null;
  always: boolean;
  // A schema table row names the letter in several words („sankcji kredytu darmowego”):
  // two of them must be in the case, one common word („kredytu”) is not that letter.
  minHits?: number;
  // An entry of a diagnostic tree: its question ("B3") and the module's code there ("MD3b").
  question?: string;
  code?: string;
};

const MAP_HEADING = /MODUŁ|MODUL|WCZYT|REFERENCES|LAZY|MAPA/iu;
// A path of another skill: an executive skill (…-v3, …-min90) or a domain skill (dr-02-…); national
// law by key (JUR:<key>, resolved through the active jurisdiction's manifest) or a module of the
// jurisdiction package (<pakiet>/krajowe/…, how domain skills name it).
const RESOURCE = /(?:shared|references|modules|assets|templates)\/[A-Za-z0-9._\-/]+?\.md\b|(?:[a-z0-9-]+-v\d+(?:-min90)?|[a-z]{2}-\d{2}-[a-z0-9-]+)\/(?:references|modules)\/[A-Za-z0-9._\-/]+?\.md\b|[a-z0-9-]+-v\d+\/krajowe\/[A-Za-z0-9._\-/]+?\.md\b|JUR:[a-z0-9-]+/g;
const STAGE = /\b(W[1-6])(?:\.\d+[a-z]?)?\b/u;
const STOP = new Set(["umowa", "umowy", "każdy", "każda", "wczytaj", "moduł", "ścieżka", "sprawa", "sprawy", "gdy", "przed", "pismo", "pisma", "zawsze", "obowiązkowe",
  // Words of any letter's description („Oświadczenie o skorzystaniu z …”): never the case alone.
  "oświadczenie", "oświadczenia", "skorzystaniu", "skorzystanie"]);

const cache = new Map<string, ModuleEntry[]>();

// "references/X.md" belongs to the skill; "shared/…", "…-v3/…" and "dr-02-…/…" (any domain skill) are kept whole.
function corpusPath(skill: string, raw: string): string {
  return raw.startsWith("JUR:") || raw.startsWith("shared/") || raw.startsWith(`${skill}/`) || /^(?:[a-z0-9-]+-v\d+(?:-min90)?|[a-z]{2}-\d{2}-[a-z0-9-]+)\//u.test(raw) ? raw : `${skill}/${raw}`;
}

export function moduleMap(registry: LexSkillRegistry, skill: string): ModuleEntry[] {
  const record = registry.get(skill);
  if (!record) return [];
  let body: string;
  try {
    body = fs.readFileSync(record.skillFile, "utf8");
  } catch {
    return [];
  }
  const key = `${record.skillFile}:${body.length}`;
  if (cache.has(key)) return cache.get(key)!;
  const entries: ModuleEntry[] = [];
  let heading = "";
  let inMap = false;
  let mapLevel = 0;
  const lines = body.split("\n");
  for (const [index, line] of lines.entries()) {
    const title = /^(#{1,5})\s+(.*)$/.exec(line);
    if (title) {
      const level = title[1]!.length;
      if (inMap && level <= mapLevel && !MAP_HEADING.test(title[2]!)) inMap = false;
      if (MAP_HEADING.test(title[2]!)) {
        inMap = true;
        mapLevel = level;
      }
      heading = title[2]!.trim();
      continue;
    }
    if (!inMap || FORBIDS.test(line)) continue;
    for (const match of line.matchAll(RESOURCE)) {
      const raw = match[0];
      const resource = corpusPath(skill, raw);
      if (!registry.resolveResource(skill, resource)) continue;
      // Condition: the table's first cell, or the text around the path (and the
      // indented continuation lines of a code block entry).
      const cells = line.split("|").map((cell) => cell.trim()).filter(Boolean);
      // A "when" column ("ZAWSZE przy...", "Gdy pismo...") belongs to the condition too.
      const when = cells.slice(1).filter((cell) => !cell.includes(raw) && /^(?:\*\*)?(?:ZAWSZE|zawsze|OBOWIĄZKOW|Gdy|gdy|Kiedy|Przy|Jeśli|jeśli)/u.test(cell));
      let condition = cells.length >= 3 ? [cells[0]!, ...when].join(" ") : line.replace(raw, " ").replace(/`|view|\*\*/g, " ");
      for (let next = index + 1; next < lines.length && /^\s{20,}\S/.test(lines[next]!) && !RESOURCE.test(lines[next]!); next += 1) {
        condition += ` ${lines[next]!.trim()}`;
      }
      RESOURCE.lastIndex = 0;
      condition = condition.replace(/\s+/g, " ").replace(/[()]/g, " ").trim();
      const stage = STAGE.exec(heading)?.[1] ?? null;
      // "zawsze" / "OBOWIĄZKOWE" ("ZAWSZE przy każdym piśmie" too); "OBOWIĄZKOWE gdy ..." stays conditional.
      entries.push({ resource, condition, heading, stage, always: /\bzawsze\b|ZAWSZE|OBOWIĄZKOW/iu.test(condition) && !/\bgdy\b/iu.test(condition) });
    }
  }
  entries.push(
    ...decisionTreeEntries(registry, skill, record.directory, lines),
    ...loadInstructions(registry, skill, lines, entries),
    ...stageModuleNames(registry, skill, lines)
  );
  // One entry per module, stage and condition: a module several rows name ("Umowa B2B", "Umowa
  // podwykonawcza budowlana", "Pseudosamozatrudnienie" -> one key) applies on any of them, not only on
  // the first row's words; triggeredModules keeps one per module. "zawsze" anywhere makes it always.
  const unique = entries
    .filter((entry, position) => entries.findIndex((other) => other.resource === entry.resource && other.stage === entry.stage && other.condition === entry.condition) === position)
    .map((entry) => ({ ...entry, always: entries.some((other) => other.resource === entry.resource && other.stage === entry.stage && other.always) }));
  cache.set(key, unique);
  return unique;
}

// Module codes of the skill's files ("MD1-klasyfikacja.md" -> MD1, "MX-dziedziny.md" -> MX).
// A module whose text is national law sits in the jurisdiction's package under a key (MD3b, MX, MP10-MP12 of the
// evidence analysis: its router named them and none was ever mapped, 2026-12-27).
function moduleCodes(registry: LexSkillRegistry, directory: string, skill: string): Map<string, string> {
  const codes = new Map<string, string>();
  for (const folder of ["modules", "references"]) {
    let files: string[] = [];
    try {
      files = fs.readdirSync(path.join(directory, folder));
    } catch {
      continue;
    }
    for (const file of files) {
      const code = /^(M[A-Z]{0,2}\d{0,2}[a-z]?)-/u.exec(file)?.[1];
      if (code && file.endsWith(".md") && !codes.has(code)) codes.set(code, `${skill}/${folder}/${file}`);
    }
  }
  for (const [key, target] of registry.jurisdictionModules()) {
    const code = target.includes(`/${skill}/modules/`) ? /\/(M[A-Z]{0,2}\d{0,2}[a-z]?)-[^/]*\.md$/u.exec(target)?.[1] : undefined;
    if (code && !codes.has(code)) codes.set(code, key);
  }
  return codes;
}

/**
 * A diagnostic tree ("A1. <question>?  TAK -> dodaj: MD1, MD2"): each code the
 * answer adds is a module whose condition is the question.
 */
function decisionTreeEntries(registry: LexSkillRegistry, skill: string, directory: string, lines: string[]): ModuleEntry[] {
  const codes = moduleCodes(registry, directory, skill);
  if (!codes.size) return [];
  const entries: ModuleEntry[] = [];
  let heading = "";
  let question: string[] = [];
  let id = "";
  for (const line of lines) {
    const title = /^#{1,5}\s+(.*)$/.exec(line);
    if (title) {
      heading = title[1]!.trim();
      question = [];
      continue;
    }
    const item = /^\s*([A-Z]\d+[a-z]?)\.\s+(.*)$/u.exec(line);
    if (item) {
      id = item[1]!;
      question = [item[2]!];
    } else if (question.length && !/TAK\s*→/u.test(line) && line.trim()) question.push(line.trim());
    const adds = /TAK\s*→\s*(?:dodaj|wczytaj)\s*:?\s*([^·(\n]*)/u.exec(line);
    if (!adds || !question.length) continue;
    for (const code of adds[1]!.match(/\bM[A-Z]{0,2}\d{0,2}[a-z]?\b/gu) ?? []) {
      const resource = codes.get(code);
      if (!resource || !registry.resolveResource(skill, resource)) continue;
      entries.push({ resource, condition: question.join(" ").replace(/\s+/g, " ").trim(), heading, stage: null, always: false, question: id, code });
    }
  }
  return entries;
}

// "→ wczytaj references/jezyk-klienta.md" outside the map sections: the line (and
// the one before it, for an arrow line) is the condition.
function loadInstructions(registry: LexSkillRegistry, skill: string, lines: string[], known: ModuleEntry[]): ModuleEntry[] {
  const entries: ModuleEntry[] = [];
  let heading = "";
  let skip = false;
  for (const [index, line] of lines.entries()) {
    const title = /^#{1,5}\s+(.*)$/.exec(line);
    if (title) {
      heading = title[1]!.trim();
      skip = /ADAPTER|CHANGELOG|PORTABILITY|HISTORIA/iu.test(heading);
      continue;
    }
    if (skip || !/\b(?:wczytaj|view)\b/iu.test(line)) continue;
    for (const match of line.matchAll(RESOURCE)) {
      const raw = match[0];
      const resource = corpusPath(skill, raw);
      if (!registry.resolveResource(skill, resource)) continue;
      // An arrow line belongs to the paragraph above it ("ZLE_WIADOMOSCI — gdy: ...").
      const above: string[] = [];
      for (let back = index - 1; /^\s*→/u.test(line) && back >= 0 && above.length < 6; back -= 1) {
        const previous = lines[back]!;
        if (!previous.trim() || /^\s*→/u.test(previous) || /^#/.test(previous)) break;
        above.unshift(previous.trim());
      }
      // A table row ("| SPM — Oświadczenie SKD | `references/…` | Oświadczenie o … — UWAGA: …
      // jeśli sprawa wymaga pozwu o zapłatę …"): its name and the first clause of the
      // description; the remarks after " — " are instructions, not the case they apply to.
      const row = line.trim().startsWith("|")
        ? line
            .split("|")
            .map((cell) => cell.replace(RESOURCE, " ").replace(/`/g, " ").trim())
            .filter(Boolean)
            .map((cell, position) => (position === 0 ? cell : cell.split(/\s+[—–]\s+/u)[0]!))
            .join(" ")
        : null;
      RESOURCE.lastIndex = 0;
      const condition = (row !== null ? [row] : [...above, line])
        .join(" ")
        .replace(RESOURCE, " ")
        .replace(/`|view|wczytaj|\*\*|→/giu, " ")
        .replace(/\s+/g, " ")
        .trim();
      RESOURCE.lastIndex = 0;
      if (known.some((entry) => entry.resource === resource) && !/\bzawsze\b|ZAWSZE/u.test(condition)) continue;
      entries.push({
        resource,
        condition,
        heading,
        stage: STAGE.exec(heading)?.[1] ?? null,
        always: /\bzawsze\b|ZAWSZE/u.test(condition) && !/\bgdy\b/iu.test(condition),
        ...(row !== null ? { minHits: 2 } : {})
      });
    }
    RESOURCE.lastIndex = 0;
  }
  return entries;
}

// A line that forbids reading a module or says another module calls it ("Nie wywołuj
// MOD-WARIANTY-POZWU samodzielnie", "NADRZĘDNY wobec X — wywołuje go wewnętrznie"): the mention
// is no order to read it (live case 2026-11-22: 8,3 tys. znaków read in every W1).
const FORBIDS = /(?<![\p{L}])(?:nie\s+(?:wywołuj|wczytuj|czytaj|ładuj|otwieraj|stosuj)\p{L}*|wywołuje\s+go\s+wewnętrznie|nadrzędn\p{L}*\s+wobec)(?![\p{L}])/iu;

/**
 * Shared modules named without a path inside a pipeline stage ("### W1.2b —
 * MOD-STRATEGIA-WYBOR (obligatoryjna ...)", "W1.6 (MOD-RED-TEAM-WLASNY)"): steps of
 * that stage, required in it unless the line makes them conditional.
 */
function stageModuleNames(registry: LexSkillRegistry, skill: string, lines: string[]): ModuleEntry[] {
  const entries: ModuleEntry[] = [];
  let heading = "";
  let stage: string | null = null;
  let skip = false;
  const forbidden = new Set<string>();
  for (const line of lines) {
    const title = /^#{1,5}\s+(.*)$/.exec(line);
    if (title) {
      heading = title[1]!.trim();
      stage = STAGE.exec(heading)?.[1] ?? null;
      skip = /ADAPTER|CHANGELOG|PORTABILITY|HISTORIA ZMIAN/iu.test(heading);
    }
    if (!stage || skip) continue;
    if (FORBIDS.test(line)) {
      for (const match of line.matchAll(/(?<![\w/-])(MOD-[A-Z0-9]+(?:-[A-Z0-9]+)*)(?![\w.-])/gu)) forbidden.add(`${stage}|shared/${match[1]}.md`);
      continue;
    }
    for (const match of line.matchAll(/(?<![\w/-])(MOD-[A-Z0-9]+(?:-[A-Z0-9]+)*)(?![\w.-])/gu)) {
      const resource = `shared/${match[1]}.md`;
      if (!registry.resolveResource(skill, resource)) continue;
      const conditional = /\b(?:gdy|jeśli|jeżeli|opcjonaln\p{L}*)\b/iu.test(line);
      entries.push({
        resource,
        condition: line.replace(/[#`*]/g, " ").replace(/\s+/g, " ").trim(),
        heading,
        stage,
        always: !conditional
      });
    }
  }
  return entries.filter((entry) => !forbidden.has(`${entry.stage}|${entry.resource}`));
}

// Abbreviations of codes and institutions name the law, not the type of the matter ("art. 385¹ KC").
const NOT_A_TYPE = new Set(["KC", "KPC", "KP", "KK", "KPK", "KSH", "KRO", "KPA", "UE", "PL", "RP", "TK", "SN", "NSA", "WSA", "ELI", "ISAP"]);

// A type's acronym ("SPA", "SHA", "NDA", "B2B", "SaaS"): too short for a stem, matched whole, letter case kept.
function acronyms(text: string): RegExp[][] {
  return [...new Set(text.match(/(?<![\p{L}\d])(?:[A-Z][A-Z0-9]{1,4}|SaaS)(?![\p{L}\d])/gu) ?? [])]
    .filter((word) => !NOT_A_TYPE.has(word))
    .map((word) => [new RegExp(`(?<![\\p{L}\\d])${word}(?![\\p{L}\\d])`, "u")]);
}

// One group of variants per condition word ("najem" -> "naj", "najm"), and per acronym.
function stems(text: string): RegExp[][] {
  return [...acronyms(text), ...wordStems(text)];
}

function wordStems(text: string): RegExp[][] {
  return [...new Set(text.toLocaleLowerCase("pl").match(/\p{L}{5,}/gu) ?? [])]
    .filter((word) => !STOP.has(word))
    .map((word) => {
      // Long words lose more of their ending ("monitoringu" -> "monitor": monitorować).
      const base = word.slice(0, word.length >= 10 ? Math.max(5, word.length - 4) : Math.max(4, word.length - 2));
      // "najem" -> "najm" (najmu), "pozew" -> "pozw" (pozwu)
      const dropped = /e[a-ząćęłńóśźż]$/u.test(word) ? word.slice(0, -2) + word.slice(-1) : null;
      return [base, ...(dropped && dropped.length >= 4 ? [dropped] : [])].map(
        (stem) => new RegExp(`(?<![\\p{L}])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "iu")
      );
    });
}

const REPLY = /(?<!\p{L})(?:odpowied\p{L}*\s+na\s+(?:\p{L}+\s+){0,2}(?:poz[we]|apelacj|skarg|sprzeciw|pism|zażaleni|wnios|zarzut)|ripost|replik|sprzeciw|przeciwnik|zarzut\p{L}*\s+od\s+nakazu)/iu;
const APPEAL = /(?<!\p{L})(?:apelacj|zażaleni|odwoła|sprzeciw|skarg|zaskarż|zarzut\p{L}*\s+od\s+nakazu)/iu;
// The kind of matter a module is for. Its line in the map is met by common words too ("obowiązkowy", "ocena",
// "pismo", "roszczenia"): a claim for payment read the modules on a child's good, on appeals, on complaints to the
// prosecutor and on a reply to the opponent's letter (measured 2026-12-25).
const MATTER_OF: Array<[RegExp, RegExp]> = [
  [/engines\/appellate-engine|zazalenie-adresat-gate/u, APPEAL],
  [/engines\/prosecution-complaint-engine/u, /(?<!\p{L})(?:prokurat|śledztw|dochodzeni|policj|podejrzan|oskarż|przestęp)/iu],
  [/MOD-DOBRO-DZIECKA/u, /(?<!\p{L})(?:dzieck|dzieci|małoletni|nieletni|alimen|rodzic|syn(?:a|em|owi)?(?!\p{L})|cór(?:k|c)|opiek\p{L}*\s+nad)/iu],
  [/engines\/(?:rebuttal-drafting|opponent-pleading-attack)-engine|MOD-OBAL\.md/u, REPLY],
  [/MOD-PISMO-W-TOKU/u, /(?<!\p{L})(?:rozpraw|posiedzeni|zezna|świad(?:ek|k)|przesłucha|w\s+toku|sygn)/iu],
  // Modules of the contract skill, met by any contract's "umowa", "system", "klauzule", "terminy": a corrected software
  // contract was read with the employment, AI-code, AI Act and court-deadline modules (180 000 characters, 2026-12-27).
  [/umowy-umowy-o-prace/u, /(?<!\p{L})(?:umow\p{L}*\s+o\s+prac|umow\p{L}*\s+pracownicz|pracodawc|zatrudni|samozatrudni|etat(?!\p{L}*zow)|stosun\p{L}*\s+prac|kodeks\p{L}*\s+pracy)/iu],
  // 42 000 characters for any contract with a clause on personal data, before the module on that clause (2026-12-27).
  [/umowy-j21-rodo-archiwizacja/u, /(?<!\p{L})(?:polityk\p{L}*\s+(?:prywatno|ochrony\s+danych)|klauzul\p{L}*\s+informacyjn|regulamin\p{L}*\s+(?:\p{L}+\s+)?(?:pracy|wynagradz|premi|monitoring)|ZFŚS|rejestr\p{L}*\s+czynności|RCP(?!\p{L})|RCO(?!\p{L})|IOD(?!\p{L})|inspektor\p{L}*\s+ochrony|naruszeni\p{L}*\s+(?:ochrony\s+)?danych|retencj|archiwiz|upoważnieni\p{L}*\s+do\s+przetwarzani|monitoring)/iu],
  [/umowy-zakaz-konkurencji/u, /(?<!\p{L})(?:niekonkur|konkuren[ct])/iu],
  [/umowy-fa-founders/u, /(?<!\p{L})(?:founder|założyciel|wspólni[kc]|statut|udziałow|akcjonari|umow\p{L}*\s+spółki|startup)/iu],
  [/umowy-j9a-kod-ai|mod-shared-ai-act/u, /(?<!\p{L})(?:AI|SI|GenAI|LLM)(?!\p{L})|(?<!\p{L})(?:sztuczn\p{L}*\s+inteligencj|uczeni\p{L}*\s+maszynow|chatbot|algorytm|model\p{L}*\s+językow|copilot|vibe\s?cod|asystent\p{L}*\s+kodu)/iu],
  // The step "read the schema from the table" names two resources for two letters only: a request to the tax office and a
  // demand for payment were read with the module of consumer credit (2026-12-27).
  [/mod-ustawa-kredyt-konsumencki-SKD|SPM-skd-oswiadczenie/u, /(?<!\p{L})(?:SKD(?!\p{L})|sankcj\p{L}*\s+kredyt|kredyt\p{L}*\s+(?:darmow|konsumen)|pożyczk\p{L}*\s+konsumen)/iu],
  [/SPE-ostateczne/u, /(?<!\p{L})(?:ostateczn\p{L}*\s+(?:\p{L}+\s+)?wezwani|wezwani\p{L}*\s+ostateczn)/iu],
  [/pisma-pracodawca-rzeczywisty/u, /(?<!\p{L})(?:pracodawc|pracowni[kc]|zatrudni|umow\p{L}*\s+o\s+pracę|wynagrodzeni\p{L}*\s+za\s+pracę)/iu]
];

/** False for a module of another kind of matter than the case's text speaks of. */
function matterFits(resource: string, text: string): boolean {
  return MATTER_OF.every(([module, matter]) => !module.test(resource) || matter.test(text));
}

// The other way round: the map's line shares too few words with such a case, so the module it is written for was not read
// (a claim for a child's maintenance, a letter after a hearing with testimony).
const MATTER_CALLS: Array<[RegExp, RegExp]> = [
  [/MOD-DOBRO-DZIECKA/u, /(?<!\p{L})(?:małoletni|alimen|władz\p{L}*\s+rodziciel|kontakt\p{L}*\s+z\s+(?:dzie|syn|cór))/iu],
  [/MOD-PISMO-W-TOKU/u, /(?<!\p{L})(?:po\s+(?:\p{L}+\s+)?rozpraw|zezna)/iu],
  // A letter to a court that costs a fee: its row says "gdy pismo wymaga opłaty", which no request does (2026-12-27).
  [/pisma-proste-m6-oplaty/u, /(?<!\p{L})(?:zarzut\p{L}*\s+od\s+nakazu|klauzul\p{L}*\s+wykonalno|(?:wnios\p{L}*\s+o|udziel\p{L}*)\s+(?:udzieleni\p{L}*\s+)?(?:zabezpieczeni|uzasadnieni)|zwolnieni\p{L}*\s+od\s+(?:opłat|koszt)|skarg\p{L}*\s+na\s+(?:\p{L}+\s+)?(?:czynnoś|zaniechani|komornik|bezczynno)|sprzeciw\p{L}*\s+od\s+wyroku\s+zaoczn)/iu]
];

/** Entries that apply: the stage (if any) and "always", or a condition the case text meets. */
export function triggeredModules(entries: ModuleEntry[], args: { text: string; stage?: string | null }): Array<ModuleEntry & { why: string }> {
  const result: Array<ModuleEntry & { why: string }> = [];
  for (const entry of entries) {
    if (entry.stage && entry.stage !== args.stage) continue;
    if (entry.always) {
      result.push({ ...entry, why: entry.stage ? `etap ${entry.stage}: zawsze` : "zawsze" });
      continue;
    }
    if (!matterFits(entry.resource, args.text)) continue;
    if (MATTER_CALLS.some(([module, matter]) => module.test(entry.resource) && matter.test(args.text))) {
      result.push({ ...entry, why: "rodzaj sprawy" });
      continue;
    }
    // A long condition needs two of its words in the case text, a short one one.
    // "gdy <trigger> — <explanation>": the trigger clause alone decides.
    const trigger = /\bgdy:?\s+([^—–;(]+)/iu.exec(entry.condition)?.[1];
    const conditionStems = stems(trigger ?? entry.condition);
    const hits = conditionStems.filter((variants) => variants.some((stem) => stem.test(args.text))).length;
    const needed = entry.minHits ? Math.min(entry.minHits, conditionStems.length) : !trigger && conditionStems.length >= 5 ? 2 : 1;
    // A trigger listing situations as „a / b / c” („≥2 podmioty / różne KRS na umowach /
    // zmiana nazwy pracodawcy”) is met by one situation, not by one common word („umowach”).
    const alternatives = trigger && !entry.minHits ? trigger.split(/\s\/\s/u).map(stems).filter((group) => group.length) : [];
    if (alternatives.length > 1) {
      const met = alternatives.some(
        (group) => group.filter((variants) => variants.some((stem) => stem.test(args.text))).length >= Math.min(2, group.length)
      );
      if (met) result.push({ ...entry, why: `warunek: ${entry.condition.slice(0, 80)}` });
      continue;
    }
    // A type's acronym of the condition in the case ("SaaS", "SPA") names the type by itself.
    const acronymHit = acronyms(trigger ?? entry.condition).some((variants) => variants.some((stem) => stem.test(args.text)));
    if ((hits >= needed || acronymHit) && hits > 0) result.push({ ...entry, why: `warunek: ${entry.condition.slice(0, 80)}` });
  }
  return result.filter((entry, position) => result.findIndex((other) => other.resource === entry.resource) === position);
}

const catalogCache = new Map<string, SchemaEntry[]>();

/** The skill's schema catalogue ("SCHEMATY PISM"), empty when it has none. */
export function schemaCatalog(registry: LexSkillRegistry, skill: string): SchemaEntry[] {
  const record = registry.get(skill);
  if (!record) return [];
  let body: string;
  try {
    body = fs.readFileSync(record.skillFile, "utf8");
  } catch {
    return [];
  }
  const key = `${record.skillFile}:${body.length}`;
  if (!catalogCache.has(key)) {
    catalogCache.set(
      key,
      parseSchemaCatalog(body, skill).map((entry) => ({
        ...entry,
        resources: entry.resources.filter((resource) => registry.resolveResource(skill, resource))
      }))
    );
  }
  return catalogCache.get(key)!;
}

/** The modules this turn needs: the one schema the request names, then the module map's. */
// The table of procedural deadlines (80 000 characters) belongs to a dispute, not to a contract being written or corrected.
const COURT_MATTER = /(?<!\p{L})(?:poz(?:ew|wu|wem)|nakaz\p{L}*\s+zapłat|wyrok|apelac|zażaleni|sprzeciw\p{L}*\s+od|skarg|decyzj\p{L}*\s+administracyjn|postępowani\p{L}*\s+(?:sądow|administracyjn|egzekucyjn)|termin\p{L}*\s+(?:zawit|procesow))/iu;

export function skillModules(
  registry: LexSkillRegistry,
  skill: string,
  args: { text: string; stage?: string | null }
): Array<ModuleEntry & { why: string }> {
  const schema = draftingSchema(schemaCatalog(registry, skill), args.text);
  // A request to restore a time limit goes with the act that was late (art. 169 § 3 KPC): both schemas are read.
  const late = schema && RESTORED_LIMIT.test(args.text) ? matchSchema(schemaCatalog(registry, skill), args.text.replace(RESTORED_LIMIT, " ")) : null;
  const fromSchema = [schema, late].flatMap((entry) => (entry?.resources ?? []).map((resource) => ({
    resource,
    condition: entry!.label,
    heading: "SCHEMATY",
    stage: null,
    always: false,
    why: entry!.why
  }))).filter((entry, position, all) => all.findIndex((other) => other.resource === entry.resource) === position);
  // A letter to the other party costs no court fee and has no procedural limit; its documents name both ("spór rozstrzyga sąd").
  const toOtherParty = skill === "pisma-proste-v2" && /^(?:SPE|SPE-O|SPN|SPO|SPO-R|SPO-N|SPR|SPM)$/u.test(schema?.code ?? "");
  const rest = triggeredModules(moduleMap(registry, skill), args).filter((entry) => !(toOtherParty && /pisma-proste-m6-oplaty|JUR:(?:oplaty-sadowe|terminy-procesowe|wzory-urzedowe)/u.test(entry.resource)) && (skill !== "analizator-umow-v1" || !/terminy-procesowe/u.test(entry.resource) || COURT_MATTER.test(args.text)) && !fromSchema.some((item) => item.resource === entry.resource));
  return [...fromSchema, ...rest];
}

export const MODULE_BUDGET_CHARS = 40_000;

/**
 * The conditional modules' share of the model's window (task 02): 20% of it in characters; a local
 * model keeps the fixed budget (long prompts make it slow), and no model gets less than that.
 */
export function windowModuleBudget(model: string, contextTokens?: number, charsPerToken?: number): number {
  if (model.startsWith("local/")) return MODULE_BUDGET_CHARS;
  return Math.max(MODULE_BUDGET_CHARS, Math.floor((contextTokens ?? 200_000) * (charsPerToken ?? 3.5) * 0.2));
}

/**
 * A module the skill makes mandatory goes to the model whatever the budget (user 2026-12-27: the claim was
 * drafted without MOD-BUDOWA-ARGUMENTU, cut by it). The only bound is the model itself: half of its window,
 * the rest being for the files and the answer; a local model keeps the caller's budget.
 */
export function requiredCeiling(model: string, contextTokens?: number, charsPerToken?: number): number | undefined {
  if (model.startsWith("local/")) return undefined;
  return Math.floor((contextTokens ?? 200_000) * (charsPerToken ?? 3.5) * 0.5);
}

/** "zawsze", or "OBOWIĄZKOWE gdy …" whose condition the case meets. */
export const isRequiredModule = (module: { always: boolean; condition: string }): boolean => module.always || /OBOWIĄZKOW/iu.test(module.condition);

/** The length of a module's file, 0 when the skill has none. */
export function moduleChars(registry: LexSkillRegistry, skill: string, resource: string): number {
  const file = registry.resolveResource(skill, resource);
  try {
    return file ? fs.readFileSync(file, "utf8").length : 0;
  } catch {
    return 0;
  }
}

/**
 * Loads the triggered modules: the mandatory ones first and up to `ceiling`, the conditional ones in what the
 * mandatory ones leave of the budget; the rest the model reads itself.
 */
export function loadModules(
  registry: LexSkillRegistry,
  skill: string,
  modules: Array<ModuleEntry & { why: string }>,
  inContext: ReadonlySet<string>,
  budget = MODULE_BUDGET_CHARS,
  ceiling = budget
): { loaded: Array<{ resource: string; why: string; content: string }>; toRead: Array<{ resource: string; why: string }> } {
  const loaded: Array<{ resource: string; why: string; content: string }> = [];
  const toRead: Array<{ resource: string; why: string }> = [];
  let used = 0;
  for (const module of [...modules.filter(isRequiredModule), ...modules.filter((item) => !isRequiredModule(item))]) {
    if (inContext.has(module.resource)) continue;
    const file = registry.resolveResource(skill, module.resource);
    let content = "";
    try {
      content = file ? fs.readFileSync(file, "utf8") : "";
    } catch {
      content = "";
    }
    if (!content.trim()) continue;
    if (used + content.length > (isRequiredModule(module) ? Math.max(budget, ceiling) : budget)) {
      toRead.push({ resource: module.resource, why: module.why });
      continue;
    }
    used += content.length;
    loaded.push({ resource: module.resource, why: module.why, content });
  }
  return { loaded, toRead };
}

export function modulesPrompt(
  skill: string,
  result: ReturnType<typeof loadModules>,
  heading = `# MODUŁY SKILLA ${skill} WYZWOLONE W TEJ SPRAWIE (aplikacja, z mapy modułów w SKILL.md)`
): string {
  return [
    heading,
    ...result.loaded.map((item) => `- ${item.resource} — ${item.why} (wczytany poniżej)`),
    ...result.toRead.map((item) => `- ${item.resource} — ${item.why} (wczytaj sam narzędziem korpusu; aplikacja to sprawdza)`),
    "Pozostałe moduły z mapy wczytuj, gdy ich warunek pojawi się w toku pracy.",
    ...result.loaded.map((item) => `## MODUŁ: ${item.resource}\n\n${item.content}`)
  ].join("\n\n");
}
