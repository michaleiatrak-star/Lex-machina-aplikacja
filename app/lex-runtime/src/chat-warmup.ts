import { performance } from "node:perf_hooks";
import { resolveActModulesWithChecks } from "./act-map-resolver.js";
import { rankDomains, suggestDomainModules } from "./domain-module-map.js";
import { classifyDocument } from "./document-kind.js";
import { detectLegalReferences } from "./finalization-gate.js";
import { criminalMatter } from "./matter-signals.js";
import { detectHealthData } from "./privacy/health-data.js";
import type { LexSkillRegistry } from "./registry.js";
import { resolveAdditionalSkills } from "./skill-selection.js";
import { registryFlashRoutes } from "./turn-gate.js";
import { isDomainSkill } from "./jurisdiction.js";

// Measured 2026-11-04 (simulated model, HTTP path): the first legal question after start spent
// 2.5-4 s in the runtime before the model call - the act-map index of all MAPA-AKTOW.md files
// (2.3 s), the domain ranking and the criminal signals compiled on first use; the next turns
// 20-40 ms. Built here in the background right after start, the user's first question waits
// for none of it. Indexes rebuild themselves after a skill update (file stamps).
const SAMPLE =
  "Sąsiad zalał mi mieszkanie i nie chce zapłacić odszkodowania. Kolega pobił mnie na imprezie. " +
  "Wojewoda nie wydał decyzji o pobyt. Pracodawca wypowiedział umowę o pracę.";

// Texts of different kinds, one without Polish letters (it builds the accent map). The task table, the document
// kinds and the letters' schemas compiled their patterns on the first question: 1.3 s of it, the second and the
// third 0.3-0.7 s (measured 2026-12-23). Two rounds: a pattern becomes machine code on its second use.
const TASK_SAMPLES = [
  "Urząd wydał decyzję, a gmina podjęła uchwałę. Czy mogę wnieść odwołanie w terminie 14 dni?",
  "Napisz pozew o zaplate i ocen szanse, spolka nie zaplacila faktury.",
  "Pracodawca wypowiedział umowę o pracę z art. 52 KP. Jaki jest termin na wniesienie apelacji?"
];

/** Names the task of a message as a turn does (SafeSessionExecutor.executiveSkillFor). */
export type TaskNamer = { executiveSkillFor?(message: string): unknown };

function warmSteps(registry: LexSkillRegistry, sample: string, tasks?: TaskNamer): Array<() => unknown> {
  const domains = [...registry.skills.keys()].filter((name) => isDomainSkill(name)).sort();
  return [
    () => resolveActModulesWithChecks(registry, sample),
    () => rankDomains(registry, registryFlashRoutes(registry), sample),
    () => criminalMatter(sample),
    // A non-criminal text runs every pattern (the sample stops at "pobił"), and a second one lets
    // the engine compile them to machine code: before, the first non-criminal question waited
    // 0.4-0.5 s for that (measured 2026-12-19).
    () => ["Żona złożyła pozew o podział majątku.", "Urząd wydał decyzję, gmina podjęła uchwałę."].map((text) => criminalMatter(text)),
    // Every domain's act-map index, not only those the sample names.
    ...domains.map((name) => () => suggestDomainModules(registry, name, sample)),
    () => (domains[0] ? resolveAdditionalSkills(registry, sample, domains[0], true, []) : null),
    ...[...TASK_SAMPLES, ...TASK_SAMPLES].flatMap((text) => [
      () => classifyDocument({ text }),
      () => tasks?.executiveSkillFor?.(text),
      () => [detectHealthData(text), detectLegalReferences(text)]
    ])
  ];
}

function runStep(step: () => unknown): void {
  try {
    step();
  } catch {
    // A warm-up failure only leaves the work to the first question.
  }
}

export function warmChatPaths(registry: LexSkillRegistry, sample = SAMPLE, tasks?: TaskNamer): number {
  const started = performance.now();
  for (const step of warmSteps(registry, sample, tasks)) runStep(step);
  return Math.round(performance.now() - started);
}

/**
 * The same, one step at a time with the event loop free between them: a request of the window
 * that arrives during the warm-up (3.4 s in all) waits for one step, not for all of them.
 */
export async function warmChatPathsInSteps(registry: LexSkillRegistry, sample = SAMPLE, tasks?: TaskNamer): Promise<number> {
  const started = performance.now();
  for (const step of warmSteps(registry, sample, tasks)) {
    runStep(step);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return Math.round(performance.now() - started);
}
