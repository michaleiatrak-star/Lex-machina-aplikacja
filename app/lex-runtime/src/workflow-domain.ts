import { learnedDistribution } from "./domain-learned.js";
import { rankDomains, type FlashRoute } from "./domain-module-map.js";
import type { LexSkillRegistry } from "./registry.js";

const ACT_MAP_ONLY = /^mapa aktów:/u;
const PROCEDURAL = /^\w+-16-/u;

/**
 * The matter's domain of a workflow, the same in all its steps. The chat's guess (words shared with the skills'
 * descriptions) made administrative and tax law the domains of a suit over a road accident, and each step that then
 * guessed another one sent the case's instructions anew (two suits, 2027-01-01).
 * The question's own strong phrase first; then the domain the documents' headings state, and where they state several
 * (an employer's certificate, a criminal judgment and a contract among the annexes of one suit) the one the question
 * itself is most like. DR-16 tells the kind of the work, not its matter: never before another domain.
 */
export function workflowMatterDomain(registry: LexSkillRegistry, routes: FlashRoute[], question: string, headings: string): string | undefined {
  const named = (text: string) => (text.trim() ? rankDomains(registry, routes, text, 3).filter((domain) => !PROCEDURAL.test(domain.skill)) : []);
  const ofQuestion = named(question);
  const strong = ofQuestion.find((domain) => domain.strong);
  if (strong) return strong.skill;
  const stated = named(headings).filter((domain) => domain.strong);
  if (stated.length > 1) {
    const votes = learnedDistribution(question, []) ?? {};
    const vote = (skill: string) => votes[skill.replace(/^[a-z]+(-\d{2})-.*$/u, "dr$1")] ?? 0;
    // Equal votes keep the headings' own order.
    return [...stated].sort((a, b) => vote(b.skill) - vote(a.skill))[0]!.skill;
  }
  return stated[0]?.skill ?? ofQuestion.find((domain) => !ACT_MAP_ONLY.test(domain.matched[0] ?? ""))?.skill;
}
