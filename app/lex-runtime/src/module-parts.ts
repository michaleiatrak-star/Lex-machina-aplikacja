// The part of a split module the case needs (user 2026-12-11): a large module is an index with a
// subfolder of parts ("kro-rodzinne/czesc-04-alimenty.md", "kwalifikator-karnomaterialny/part-02-…");
// the application read only the index and the model needed a second round for the part. The part
// is picked from its file name, its headings and the index's row pointing to it, matched against
// the case text with weights rare in the package; nothing is picked on a tie or a single word.
import fs from "node:fs";
import path from "node:path";
import type { LexSkillRegistry } from "./registry.js";

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/ł/gu, "l");

const STOP = new Set([
  "czesc", "part", "dodan", "napra", "modul", "kodek", "ustaw", "artyk", "przep", "spraw", "prawo", "prawa", "zakre", "inne", "oraz",
  "quick", "check", "blok", "drzew", "tabel", "schem", "wszys", "kateg", "grupa", "core", "intak", "refer", "strat", "pozos", "ogoln",
  // Words of the request, not of the case ("Klient prowadził…" tied the road part with the sanctions part).
  "klien", "mocod"
]);
// A word without its inflectional ending, then its first five letters ("białej", "biała" -> "bial").
const ENDINGS = ["ami", "ach", "ego", "emu", "ych", "ich", "owi", "ow", "om", "ej", "ym", "im", "a", "e", "i", "y", "u", "o"];
const stemOf = (word: string) => {
  const ending = ENDINGS.find((end) => word.endsWith(end) && word.length - end.length >= 4);
  return (ending ? word.slice(0, -ending.length) : word).slice(0, 5);
};
const stems = (text: string): string[] =>
  [...new Set((fold(text).match(/[a-z]{4,}/gu) ?? []).map(stemOf).filter((stem) => !STOP.has(stem)))];

type Part = { resource: string; stems: Set<string> };
type Package = { dir: string; parts: Part[]; idf: Map<string, number> };

const packages = new Map<string, Package | null>();

/** The package of parts an index module points to ("`kro-rodzinne/`"), read once per file. */
function packageOf(registry: LexSkillRegistry, skill: string, resource: string): Package | null {
  const key = `${skill}/${resource}`;
  if (packages.has(key)) return packages.get(key)!;
  let found: Package | null = null;
  try {
    const file = registry.resolveResource(skill, resource);
    const record = registry.get(skill);
    if (file && record && /^modules\/mod-[^/]+\.md$/u.test(resource)) {
      const text = fs.readFileSync(file, "utf8");
      const modules = path.join(record.directory, "modules");
      const dirs = [...new Set([...text.matchAll(/`(?:dr-\d\d\/modules\/)?([a-z0-9-]+)\/(?:[^`]*)`/gu)].map((match) => match[1]!))].filter((dir) =>
        fs.existsSync(path.join(modules, dir)) && fs.statSync(path.join(modules, dir)).isDirectory()
      );
      // An index names one package as its own ("PODZIELONA na 8 plików w podkatalogu `x/`"); a module
      // only citing another's part ("skarga pauliańska → `kc-zobowiazania/…`") is no index.
      const own = dirs.find((dir) => new RegExp(`(?:podkatalog\\w*|katalog\\w*|plik\\w* w)[^\\n]{0,40}\`${dir}/`, "u").test(text) || resource.toLowerCase().includes(dir.split("-")[0]!));
      if (own) {
        const rows = text.split("\n");
        const parts = fs
          .readdirSync(path.join(modules, own))
          .filter((name) => name.endsWith(".md"))
          .sort()
          .map((name) => {
            const body = fs.readFileSync(path.join(modules, own, name), "utf8");
            const headings = body.split("\n").filter((line) => /^#{1,3}\s/u.test(line)).join(" ");
            const stem = name.replace(/\.md$/u, "");
            const row = rows.filter((line) => line.includes(`${own}/${stem}`) || line.includes(`${own}/${name}`)).join(" ").replace(/`[^`]*`/gu, " ");
            return { resource: `modules/${own}/${name}`, stems: new Set(stems(`${stem.replace(/-/gu, " ")} ${headings} ${row}`)) };
          });
        const df = new Map<string, number>();
        for (const part of parts) for (const stem of part.stems) df.set(stem, (df.get(stem) ?? 0) + 1);
        const idf = new Map([...df].map(([stem, count]) => [stem, Math.log((parts.length + 1) / count)]));
        found = parts.length >= 2 ? { dir: own, parts, idf } : null;
      }
    }
  } catch {
    found = null;
  }
  packages.set(key, found);
  return found;
}

export type ModulePart = { resource: string; why: string };

/** The part of an index module the case text points to, or null (no package, a tie, too little). */
export function partFor(registry: LexSkillRegistry, skill: string, resource: string, caseText: string): ModulePart | null {
  if (process.env.LEX_DR_ON_DEMAND === "0") return null;
  const pack = packageOf(registry, skill, resource);
  if (!pack || !caseText.trim()) return null;
  const have = new Set(stems(caseText));
  const scored = pack.parts
    .map((part) => {
      const matched = [...part.stems].filter((stem) => have.has(stem) && (pack.idf.get(stem) ?? 0) > 0);
      return { part, matched, score: matched.reduce((sum, stem) => sum + pack.idf.get(stem)!, 0) };
    })
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  // Two words of the part, or one only this part has ("alimenty", "narkotyki"); clearly ahead of the next.
  const unique = best?.matched.some((stem) => pack.parts.filter((part) => part.stems.has(stem)).length === 1);
  if (!best || (best.matched.length < 2 && !unique) || best.score < 1.5 * (next?.score ?? 0) + 0.01) return null;
  return { resource: best.part.resource, why: `część pakietu ${pack.dir}: ${best.matched.slice(0, 4).join(", ")}` };
}

/** Modules with the part each index module's case needs right after it (no part: as they were). */
export function withParts<T extends { skill: string; resource: string; why: string }>(
  registry: LexSkillRegistry,
  modules: readonly T[],
  caseText: string
): T[] {
  const named = new Set(modules.map((module) => module.resource));
  return modules.flatMap((module) => {
    const part = partFor(registry, module.skill, module.resource, caseText);
    if (!part || named.has(part.resource)) return [module];
    named.add(part.resource);
    return [module, { ...module, resource: part.resource, why: part.why }];
  });
}
