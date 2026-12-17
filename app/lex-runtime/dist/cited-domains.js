import { resolveActModulesWithChecks } from "./act-map-resolver.js";
import { suggestDomainModules } from "./domain-module-map.js";
import { isDomainSkill } from "./jurisdiction.js";
const actMapOnly = (domain) => domain.matched.length > 0 && domain.matched.every((phrase) => phrase.startsWith("mapa aktów:"));
/**
 * The turn's domains in order: a provision the question cites by its article or Dz.U. number
 * ("art. 415 KC") names its domain outright and comes first; then the matter the documents' headings
 * state; then the question's other domains (one named only by a word of an act map, "rozprawa",
 * "protokół", does not stand beside a heading). Live test 2026-12-17: "art. 415 KC" in a case with a
 * disciplinary ruling went to DR-12 alone, 56k characters on the bar instead of the civil code.
 */
export function orderTurnDomains(registry, caseText, headingDomains, questionDomains) {
    const citedSkills = [
        ...new Set(resolveActModulesWithChecks(registry, caseText)
            .modules.filter((module) => module.rule !== "NAZWA" && isDomainSkill(module.skill))
            .map((module) => module.skill))
    ].slice(0, 2);
    const cited = citedSkills.map((skill) => {
        const known = questionDomains.find((domain) => domain.skill === skill) ?? headingDomains.find((domain) => domain.skill === skill);
        return {
            skill,
            matched: [...(known?.matched.filter((phrase) => !phrase.startsWith("mapa aktów:")) ?? []), "przepis powołany w pytaniu"],
            modules: known?.modules.length ? known.modules : suggestDomainModules(registry, skill, caseText),
            strong: true
        };
    });
    const isCited = (domain) => citedSkills.includes(domain.skill);
    return [
        ...cited,
        ...headingDomains.filter((domain) => !isCited(domain)),
        ...questionDomains.filter((domain) => !isCited(domain) && !headingDomains.some((other) => other.skill === domain.skill) && !(headingDomains.length && actMapOnly(domain)))
    ];
}
