import { amendsDocument } from "./document-edit.js";
import { resolveActModulesWithChecks } from "./act-map-resolver.js";
import { suggestDomainModules, type DomainModule } from "./domain-module-map.js";
import { isDomainSkill } from "./jurisdiction.js";
import type { LexSkillRegistry } from "./registry.js";

type RankedDomain = { skill: string; matched: string[]; modules: DomainModule[]; strong: boolean };

const actMapOnly = (domain: { matched: string[] }) => domain.matched.length > 0 && domain.matched.every((phrase) => phrase.startsWith("mapa aktów:"));

/**
 * A simple letter's documents: the domain they state first is the matter's; a further one comes from a circumstance
 * (the hospital the late party lay in, a sister abroad, the benefit that was seized) and brought modules of medical
 * and private international law into a request to restore a deadline (live letter 2026-12-27). Criminal law stays: it adds the qualifier.
 */
export function letterHeadingDomains(headingDomains: RankedDomain[]): RankedDomain[] {
  return headingDomains.filter((domain, index) => index === 0 || /^\w+-03-/u.test(domain.skill));
}

/**
 * The turn's domains in order: a provision the question cites by its article or Dz.U. number
 * ("art. 415 KC") names its domain outright and comes first; then the matter the documents' headings
 * state; then the question's other domains (one named only by a word of an act map, "rozprawa",
 * "protokół", does not stand beside a heading). Live test 2026-12-17: "art. 415 KC" in a case with a
 * disciplinary ruling went to DR-12 alone, 56k characters on the bar instead of the civil code.
 */
export function orderTurnDomains(registry: LexSkillRegistry, caseText: string, headingDomains: RankedDomain[], questionDomains: RankedDomain[]): RankedDomain[] {
  const citations = resolveActModulesWithChecks(registry, caseText).modules.filter((module) => module.rule !== "NAZWA" && isDomainSkill(module.skill));
  const citedSkills = [...new Set(citations.map((module) => module.skill))].slice(0, 2);
  const cited: RankedDomain[] = citedSkills.map((skill) => {
    const known = questionDomains.find((domain) => domain.skill === skill) ?? headingDomains.find((domain) => domain.skill === skill);
    return {
      skill,
      matched: [...(known?.matched.filter((phrase) => !phrase.startsWith("mapa aktów:")) ?? []), "przepis powołany w pytaniu"],
      // The cited provision's own module (art. 415 KC: the civil code), not one the question's
      // other words suggest; those only when the citation names no module of the domain.
      modules: (() => {
        const own = citations.filter((module) => module.skill === skill).map((module) => ({ resource: module.resource, why: module.why, score: 1, matched: [] as string[] }));
        return own.length ? own : known?.modules.length ? known.modules : suggestDomainModules(registry, skill, caseText);
      })(),
      strong: true
    };
  });
  const isCited = (domain: { skill: string }) => citedSkills.includes(domain.skill);
  // A domain the question's own phrase names strongly ("umowa o pracę", "wypowiedzenie") is what is
  // asked; the documents' headings name the case around it (live test 2026-12-17: a dismissal question
  // in a case whose pleadings head a civil claim went to DR-02 first).
  // The question's own ranking stays (a weak first domain the classifier put first is not passed over
  // by a strong second one: a building-permit refusal "z powodu planu miejscowego" is DR-09, live 2026-12-18).
  const asked = questionDomains[0]?.strong && !actMapOnly(questionDomains[0]) ? questionDomains.filter((domain) => !isCited(domain) && !actMapOnly(domain)) : [];
  const isAsked = (domain: { skill: string }) => asked.some((other) => other.skill === domain.skill);
  return [
    ...cited,
    ...asked,
    ...headingDomains.filter((domain) => !isCited(domain) && !isAsked(domain)),
    ...questionDomains.filter(
      (domain) => !isCited(domain) && !isAsked(domain) && !headingDomains.some((other) => other.skill === domain.skill) && !(headingDomains.length && actMapOnly(domain))
    )
  ];
}

/**
 * The domain a thread is in: each message keeps the one before unless it cites an act or names another domain outright;
 * a correction or completion of the letter ("Uzupełnij dane: umowa o pracę z 3 marca") never changes it.
 */
export function threadDomain(
  latestFirst: string[],
  read: { cited: (text: string) => string | undefined; matter: (text: string, strongOnly: boolean) => string | undefined }
): string | undefined {
  return latestFirst.reduceRight<string | undefined>((kept, text) => (amendsDocument(text) ? kept : undefined) ?? read.cited(text) ?? read.matter(text, true) ?? kept ?? read.matter(text, false), undefined);
}
