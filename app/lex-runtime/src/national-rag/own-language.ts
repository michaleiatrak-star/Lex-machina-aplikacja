import fs from "node:fs";
import path from "node:path";
import { activeJurisdiction, corpusFile, jurisdictionCorpus } from "../jurisdiction.js";
import type { SemanticRouting } from "../semantic-routing.js";
import type { NationalLawStore, NationalSource } from "./store.js";

/**
 * A question in a language of the country's own acts (Rwanda: English, French, Kinyarwanda). The Polish routing model,
 * phrases and classifier do not read it; the acts themselves do: the articles nearest by words, in the same language,
 * vote for the domains whose modules cite their act. Measured 2026-12-24 on 43 questions in each language, right domain
 * first: English 31 -> 38, French 13 -> 34, Kinyarwanda 1 -> 29; in the first two 40, 36, 36 (multilingual-e5-small on the
 * Polish cases, first: 33, 33, 5; LaBSE, which knows Kinyarwanda, reads those Polish cases no better).
 */
const POLISH = new Set("i w z ze do na nie się jest czy jak jaka jaki jakie ile kto kiedy od po za przez dla lub oraz ma mam może mogę moja mój mnie mi co gdzie był była są po przed".split(" "));

const words = (text: string): string[] => text.toLowerCase().normalize("NFKC").match(/\p{L}+/gu) ?? [];

/** The language of the acts the question is written in; null for Polish or when its words do not tell. */
export function questionLanguage(text: string, source: Pick<NationalSource, "functionWords" | "wordForms">): string | null {
  const asked = words(text);
  const polish = asked.filter((word) => POLISH.has(word) || /[ąćęłńśźż]/u.test(word)).length;
  const [best, second] = Object.entries(source.functionWords ?? {})
    .map(([language, list]) => ({ language, score: asked.filter((word) => list.includes(word) || source.wordForms?.[language]?.test(word)).length }))
    .sort((a, b) => b.score - a.score);
  return best && best.score > Math.max(polish, second?.score ?? 0) ? best.language : null;
}

const held = new Map<string, { at: number; domains: Map<string, Map<string, number>> }>();
const HOLD_MS = 5 * 60_000;

/** Act (its ref) -> the domains whose modules cite it, by share of the citations. */
function domainsOfActs(store: NationalLawStore): Map<string, Map<string, number>> {
  const root = jurisdictionCorpus();
  const provider = root ? activeJurisdiction(root) : null;
  if (!root || !provider) return new Map();
  const key = `${root}\n${provider.pack}`;
  const known = held.get(key);
  if (known && Date.now() - known.at < HOLD_MS) return known.domains;
  const domains = new Map<string, Map<string, number>>();
  // The country's domain skills lie beside its pack.
  const country = path.dirname(corpusFile(root, `${provider.pack}/SKILL.md`));
  for (const skill of fs.readdirSync(path.dirname(country)).filter((name) => new RegExp(`^${provider.domainPrefix}-\\d\\d-`, "u").test(name))) {
    const modules = path.join(path.dirname(country), skill, "modules");
    if (!fs.existsSync(modules)) continue;
    const code = skill.slice(0, provider.domainPrefix.length + 3);
    for (const file of fs.readdirSync(modules, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".md"))) {
      for (const [address] of fs.readFileSync(path.join(modules, file), "utf8").matchAll(/https?:\/\/[^\s|)<>`]+/gu)) {
        const ref = store.source.reference(address);
        if (!ref) continue;
        const counts = domains.get(ref) ?? new Map<string, number>();
        domains.set(ref, counts.set(code, (counts.get(code) ?? 0) + 1));
      }
    }
  }
  for (const counts of domains.values()) {
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
    for (const [code, value] of counts) counts.set(code, value / total);
  }
  held.set(key, { at: Date.now(), domains });
  return domains;
}

const NEAREST = 30, SHARPNESS = 0.35;

/** The vote of the country's own acts for a question in their language; null for a Polish one or without hits. */
export function statuteRouting(store: NationalLawStore | null, question: string): SemanticRouting | null {
  const language = store ? questionLanguage(question, store.source) : null;
  if (!store || !language) return null;
  try {
    const nearest = store.nearest(question, language, NEAREST);
    const domains = domainsOfActs(store);
    const votes = new Map<string, number>();
    let total = 0;
    for (const { ref, score } of nearest) {
      const weight = Math.exp((score - nearest[0]!.score) * SHARPNESS);
      for (const [code, share] of domains.get(ref) ?? []) {
        votes.set(code, (votes.get(code) ?? 0) + weight * share);
        total += weight * share;
      }
    }
    return total ? { domains: Object.fromEntries([...votes].map(([code, value]) => [code, value / total])) } : null;
  } catch {
    return null;
  }
}
