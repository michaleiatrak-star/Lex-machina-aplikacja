import { resolveActModulesWithChecks } from "./act-map-resolver.js";
import type { LexSkillRegistry } from "./registry.js";
import { laterTurn } from "./skill-sections.js";
import { earlierUserTurns } from "./skill-selection.js";

/**
 * The act modules of this turn: what the question (and the recognised documents' labels) names.
 * A follow-up naming no act ("a przedawnienie?") continues the thread's last act: the newest of
 * the three earlier user turns that names one, not the whole history (old topics stay out).
 */
export function resolveTurnActModules(registry: LexSkillRegistry, caseText: string, query: string): ReturnType<typeof resolveActModulesWithChecks> {
  const latest = resolveActModulesWithChecks(registry, caseText);
  if (latest.modules.length || !laterTurn(query)) return latest;
  for (const turn of earlierUserTurns(query).slice(0, 3)) {
    const earlier = resolveActModulesWithChecks(registry, turn);
    if (earlier.modules.length) return earlier;
  }
  return latest;
}
