import fs from "node:fs";
import path from "node:path";
import { parseFlashRouting, rankDomains, suggestDomainModules } from "../domain-module-map.js";
import { activeJurisdiction, corpusFile, isDomainSkill } from "../jurisdiction.js";
import { criminalMatter } from "../matter-signals.js";
import type { LexSkillRegistry } from "../registry.js";

/**
 * A question in Polish about a law whose texts are in another language: the country's modules describe its provisions in
 * Polish and name them ("[PP art. 31]"), so the words of the question lead to the articles.
 */
export type TopicProvision = { ref: string; unit: string; about: string; module: string };
/** `cited`: every provision the country's modules name ("ref|article"), whatever the language of the question. */
export type PolishTopics = ((question: string) => TopicProvision[]) & { cited?: () => Set<string> };

const stems = (text: string): Set<string> => new Set((text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ł/gu, "l").match(/[a-z]{3,}/gu) ?? [])
  .filter((word) => !/^(?:jak|jaki|jaka|jakie|kto|komu|kiedy|ile|ilu|czy|musi|musza|miec|trwa|nalezy|bez|gdy|po|dla|lub|oraz|przez|jest|sie|nie|moge|mozna|ktory|ktora|przy|pod|nad|rwand\w*|prawo|prawa|ustawa|ustawy|art)$/u.test(word)).map((word) => word.slice(0, word.length > 7 ? 6 : 5)));

type Line = { text: string; words: Set<string>; label: Set<string>; amount: boolean; heading: Set<string>; cited: Array<[abbreviation: string, unit: string]> };
type ModuleText = { lines: Line[]; acts: Map<string, string>; subject: Set<string> };
const held = new Map<string, ModuleText & { at: number }>();
/** The customs act is cited by section, from the tax authority's edition. */
const EACCMA = "rra:/fileadmin/user_upload/eac_cma__2004_updated.pdf";

function moduleLines(file: string): ModuleText {
  const at = fs.statSync(file).mtimeMs;
  const known = held.get(file);
  if (known?.at === at) return known;
  const text = fs.readFileSync(file, "utf8");
  const acts = new Map([...text.matchAll(/^\| (\p{Lu}[\p{L}\d-]{0,15}) \|.*\/view\/doc\/(\d+)\//gmu)].map((match) => [match[1]!, match[2]!]));
  const customs = /\*\*EACCMA\*\*/u.test(text);
  if (customs) acts.set("EACCMA", EACCMA);
  const lines: Line[] = [];
  let heading = new Set<string>();
  for (const line of text.split("\n")) {
    if (line.startsWith("#")) heading = stems(line);
    const cited = [...line.matchAll(/\[(\p{Lu}[\p{L}\d-]{0,15}) art\. (\d+(?: (?:bis|ter|quater))?)/gu)].map((match): [string, string] => [match[1]!, match[2]!]).filter(([abbreviation]) => acts.has(abbreviation));
    if (customs) cited.push(...[...line.matchAll(/\bsection (\d+)/gu)].map((match): [string, string] => ["EACCMA", match[1]!]));
    if (cited.length) lines.push({ text: line.replace(/^[|\s-]+|[|\s]+$/gu, "").replace(/\s*\|\s*/gu, " | "), words: stems(line), label: stems(/^\|([^|]+)\|/u.exec(line)?.[1] ?? ""), amount: /\d/u.test(line.replace(/\[[^\]]*\]|^\s*\d+\./gu, "")), heading, cited });
  }
  // Its title and the line of case words ("Hasła spraw").
  const read = { at, lines, acts, subject: stems(text.split("\n").filter((line) => /^# |^\*\*Hasła/u.test(line)).join(" ")) };
  held.set(file, read);
  return read;
}

/**
 * A criminal question: the country's qualifier (JUR:kwalifikator-karny) names the provisions to start from by the
 * client's own words ("ukradł z nożem" → armed robbery), so the act's article comes before the rows of other modules.
 */
function qualifierProvisions(registry: LexSkillRegistry, question: string, asked: Set<string>): TopicProvision[] {
  if (!criminalMatter(question) && !/\b(?:grozi|karaln\p{L}*|przestępstw\p{L}*|zarzut\p{L}*)(?!\p{L})/iu.test(question)) return [];
  const resource = registry.jurisdictionModules().get("JUR:kwalifikator-karny");
  const file = resource ? corpusFile(registry.root, resource) : "";
  if (!file || !fs.existsSync(file)) return [];
  const { acts } = moduleLines(file);
  const table = /^## SŁOWA KLIENTA[^\n]*\n([\s\S]*?)(?=^## )/mu.exec(fs.readFileSync(file, "utf8"))?.[1] ?? "";
  const rows = table.split("\n").filter((line) => /\[\p{Lu}[^\]]* art\. /u.test(line)).map((line) => {
    const [, said = "", start = ""] = line.split("|");
    // Words after a provision in the second cell ("noc, dom: [PK art. 167]") lead to that provision alone.
    const cited = [...start.matchAll(/([^[\]]*)\[(\p{Lu}[\p{L}\d-]{0,15}) art\. (\d+(?: (?:bis|ter|quater))?)\]/gu)].map((match) => ({ only: stems(match[1]!), abbreviation: match[2]!, unit: match[3]! }));
    return { said: said.trim(), words: stems(said), cited };
  });
  const rarity = (word: string) => Math.log(1 + rows.length / rows.filter((row) => row.words.has(word)).length);
  const scored = rows.map((row) => ({ row, score: [...asked].filter((word) => row.words.has(word)).reduce((sum, word) => sum + rarity(word), 0) })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score);
  const out: TopicProvision[] = [];
  for (const { row, score } of scored) {
    if (score < scored[0]!.score * 0.5) break;
    for (const { only, abbreviation, unit } of row.cited) {
      const ref = acts.get(abbreviation);
      if (!ref || (only.size && ![...only].some((word) => asked.has(word))) || out.some((item) => item.ref === ref && item.unit === unit)) continue;
      out.push({ ref, unit, about: `kwalifikator karny, słowa: ${row.said}`, module: path.basename(file) });
    }
  }
  return out.slice(0, 5);
}

/** Every module and country file of the chosen country's package. */
function countryFiles(registry: LexSkillRegistry, pack: string): string[] {
  const base = path.dirname(corpusFile(registry.root, `${pack}/SKILL.md`));
  const directories = [path.join(base, "krajowe"), ...[...registry.skills.values()].filter((skill) => isDomainSkill(skill.name)).map((skill) => path.join(skill.directory, "modules"))];
  return directories.flatMap((directory) => {
    try {
      return fs.readdirSync(directory).filter((name) => name.endsWith(".md")).map((name) => path.join(directory, name));
    } catch {
      return [];
    }
  });
}

export function polishTopics(registry: LexSkillRegistry): PolishTopics {
  const topics = (question: string): TopicProvision[] => {
    const provider = activeJurisdiction(registry.root);
    const asked = stems(question), howMany = /\bil[eu]\b/iu.test(question);
    if (!provider || !asked.size) return [];
    try {
      const rows = parseFlashRouting(fs.readFileSync(corpusFile(registry.root, `${provider.pack}/SKILL.md`), "utf8"));
      const files = new Set(rankDomains(registry, rows, question).flatMap(({ skill }) => suggestDomainModules(registry, skill, question).map((item) => corpusFile(registry.root, item.resource))));
      const rank = (read: Array<{ file: string } & ModuleText>, least: number): TopicProvision[] => {
        const all = read.flatMap((item) => item.lines);
        // A word on every other line says little about one of them.
        const weight = new Map([...asked].map((word) => [word, Math.log(1 + all.length / (1 + all.filter((line) => line.words.has(word)).length))]));
        const scored = read.flatMap(({ file, lines, acts, subject }) => lines.map((line) => {
          const own = [...asked].filter((word) => line.words.has(word)), under = [...asked].filter((word) => !line.words.has(word) && line.heading.has(word));
          return { file, line, acts, matched: own.length > 0 && own.length + under.length >= least, score: (own.reduce((sum, word) => sum + weight.get(word)!, 0) + under.reduce((sum, word) => sum + weight.get(word)! * 0.6, 0)) * (1 + [...asked].filter((word) => subject.has(word)).length / asked.size)
            // The row's whole title is in the question; a question "how many" and a line with a number.
            * (line.label.size && [...line.label].every((word) => asked.has(word)) ? 2.5 : 1) * (howMany && line.amount ? 1.5 : 1) };
        })).filter((item) => item.matched && item.score > 0).sort((a, b) => b.score - a.score);
        const found = new Map<string, TopicProvision>();
        for (const { file, line, acts, score } of scored) {
          if (score < scored[0]!.score * 0.5) break;
          for (const [abbreviation, unit] of line.cited.slice(0, 2)) {
            const ref = acts.get(abbreviation)!;
            if (!found.has(`${ref}|${unit}`)) found.set(`${ref}|${unit}`, { ref, unit, about: line.text.slice(0, 260), module: path.basename(file) });
          }
          if (found.size >= 6) break;
        }
        return [...found.values()];
      };
      const read = (list: Iterable<string>) => [...list].filter((file) => fs.existsSync(file)).map((file) => ({ file, ...moduleLines(file) }));
      const routed = rank(read(files), 1);
      // Every module and country file (time limits, remedies): a question the router sends elsewhere still reaches its
      // article. One common word ("dzień") in a module the router did not name is no match.
      const anywhere = rank(read(new Set([...files, ...countryFiles(registry, provider.pack)])), 2);
      const qualified = qualifierProvisions(registry, question, asked);
      // The qualifier's provisions lead a criminal question, but do not fill it: age, a time limit or custody share its
      // words ("odpowiada karnie", "areszt") and are answered elsewhere.
      const order = qualified.length
        ? [...qualified.slice(0, 2), ...anywhere.slice(0, 1), ...routed.slice(0, 1), ...qualified.slice(2), ...anywhere, ...routed]
        : [...routed.slice(0, 2), ...anywhere.slice(0, 2), ...routed, ...anywhere];
      const merged = new Map<string, TopicProvision>();
      for (const item of order) if (!merged.has(`${item.ref}|${item.unit}`)) merged.set(`${item.ref}|${item.unit}`, item);
      return [...merged.values()].slice(0, 6);
    } catch {
      return [];
    }
  };
  let cited: Set<string> | null = null;
  return Object.assign(topics, {
    cited: () => {
      const provider = activeJurisdiction(registry.root);
      return cited ??= new Set(provider ? countryFiles(registry, provider.pack).flatMap((file) => {
        const { lines, acts } = moduleLines(file);
        return lines.flatMap((line) => line.cited.map(([abbreviation, unit]) => `${acts.get(abbreviation)}|${unit}`));
      }) : []);
    }
  });
}
