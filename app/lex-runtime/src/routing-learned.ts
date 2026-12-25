// Learned programmatic routing (2026-12-11): a linear classifier over the words of the request, the
// kinds of the delivered files, the running stage and the patterns' own decision. Trained on the
// 100 000 labeled cases (train-routing-classifier.ts), no model call, well under a millisecond. The
// patterns stay the first opinion; the classifier corrects them where the training data shows they
// are wrong (an infinitive frame "Czy możesz przeanalizować…", a new verb, extra files).
import { classifyDocument } from "./document-kind.js";
import type { MaterialsRoute } from "./routing-materials.js";
import { ROUTING_CLASSIFIER } from "./routing-classifier-weights.js";

/** The classes: the 13 base routes and KONTYNUACJA (the running stage's skill goes on). */
export const LEARNED_CLASSES = [
  "PISMO", "REDAKCJA", "PROSTE", "ANALIZA", "UMOWA", "DOWODY", "SWIADEK", "ORZECZNICTWO", "PRZEPISY",
  "CHRONOLOGIA", "RAPORT_KLIENTA", "RAPORT_SYT", "PYTANIE", "KONTYNUACJA"
] as const;
export type LearnedClass = (typeof LEARNED_CLASSES)[number];

const ROUTE: Record<Exclude<LearnedClass, "KONTYNUACJA">, MaterialsRoute> = {
  PISMO: { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "ETAPOWY" },
  REDAKCJA: { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "REDAKCJA" },
  PROSTE: { form: "PELNA", skill: "pisma-proste-v2", pipeline: null },
  ANALIZA: { form: "PELNA", skill: "analiza-sadowa-v6", pipeline: null },
  UMOWA: { form: "PELNA", skill: "analizator-umow-v1", pipeline: null },
  DOWODY: { form: "PELNA", skill: "analizator-dowodow-v3", pipeline: null },
  SWIADEK: { form: "PELNA", skill: "przesluchanie-swiadkow-v2-min90", pipeline: null },
  ORZECZNICTWO: { form: "PELNA", skill: "orzeczenia-sadowe-v2", pipeline: null },
  PRZEPISY: { form: "PELNA", skill: "analizator-przepisow-v2", pipeline: null },
  CHRONOLOGIA: { form: "PELNA", skill: "chronologia-sprawy-v1", pipeline: null },
  RAPORT_KLIENTA: { form: "PELNA", skill: "raport-klienta-v1", pipeline: null },
  RAPORT_SYT: { form: "PELNA", skill: "raport-sytuacyjny-v2", pipeline: null },
  PYTANIE: { form: "PROSTA", skill: null, pipeline: null }
};

/** The corpus label as a learned class: "ETAP:x" is the stage going on, "ZMIANA:X" the new route X. */
export function learnedClassOf(label: string): LearnedClass {
  if (label.startsWith("ETAP:")) return "KONTYNUACJA";
  const base = label.startsWith("ZMIANA:") ? label.slice(7) : label;
  return base as LearnedClass;
}

/** The route of a class; KONTYNUACJA keeps the stage's skill (the pleading in its staged pipeline). */
export function routeOfClass(klass: LearnedClass, stage?: string): MaterialsRoute | null {
  if (klass !== "KONTYNUACJA") return ROUTE[klass];
  const skill = stage?.split("|")[0];
  if (!skill) return null;
  return { form: "PELNA", skill, pipeline: skill === "pisma-procesowe-v3" ? "ETAPOWY" : null };
}

/** The patterns' route as a class (a feature of the classifier). */
export function classOfRoute(route: MaterialsRoute, stage?: string): LearnedClass {
  if (stage && route.skill === stage.split("|")[0]) return "KONTYNUACJA";
  if (route.form === "PROSTA" || !route.skill) return "PYTANIE";
  if (route.skill === "pisma-procesowe-v3") return route.pipeline === "REDAKCJA" ? "REDAKCJA" : "PISMO";
  const found = (Object.entries(ROUTE) as Array<[LearnedClass, MaterialsRoute]>).find(([, value]) => value.skill === route.skill);
  return found ? found[0] : "PYTANIE";
}

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/ł/gu, "l");

// Five letters keep the root of most Polish verbs and nouns in any form ("przygotuj", "przygotować";
// "oceń", "ocenić"; "umowę", "umowy").
const stem = (word: string) => word.slice(0, 5);

/**
 * The features of one turn: word stems and their pairs, the question mark, the kinds of the files,
 * the stage and the patterns' class. Shared by training and routing, so the two never differ.
 */
export function routingFeatures(message: string, fileKinds: readonly string[], stage: string | undefined, patterns: LearnedClass): string[] {
  const words = fold(message).match(/[a-z0-9]+/gu) ?? [];
  const stems = words.map(stem);
  const out = new Set<string>(["bias", `p:${patterns}`]);
  stems.forEach((value, index) => {
    out.add(`w:${value}`);
    if (index > 0) out.add(`b:${stems[index - 1]}_${value}`);
    if (stage) out.add(`sw:${value}`);
  });
  if (/\?\s*\S{0,40}$/u.test(message.trim())) out.add("q");
  out.add(`n:${Math.min(words.length, 12) >> 2}`);
  if (!fileKinds.length) out.add("nofiles");
  for (const kind of fileKinds) out.add(`k:${kind}`);
  if (stage) {
    out.add("stage");
    out.add(`st:${stage.split("|")[0]}`);
    out.add(`sp:${patterns}`);
  }
  return [...out];
}

export type LearnedWeights = { classes: string[]; weights: Record<string, Array<[number, number]>> };

/** Class scores turned into probabilities. */
export function scoreClasses(model: LearnedWeights, features: readonly string[]): number[] {
  const scores = new Array<number>(model.classes.length).fill(0);
  for (const feature of features) for (const [index, weight] of model.weights[feature] ?? []) scores[index]! += weight;
  const top = Math.max(...scores);
  const exp = scores.map((value) => Math.exp(value - top));
  const sum = exp.reduce((total, value) => total + value, 0);
  return exp.map((value) => value / sum);
}

/** Share of the message's words the classifier knows (stems of 3+ letters with weights). */
export function knownWordShare(message: string, model: LearnedWeights = ROUTING_CLASSIFIER): number {
  const words = (fold(message).match(/[a-z0-9]+/gu) ?? []).filter((word) => word.length > 2);
  if (!words.length) return 1;
  return words.filter((word) => model.weights[`w:${stem(word)}`]).length / words.length;
}

// What the classifier learned from: short requests with files or in a running stage, short
// questions and requests without files (at most 25 words). A long description of a matter (a
// kazus) is outside it: on the case series it changed the patterns' route mostly for the worse
// (2026-12-11: 18 better, 208 worse on cases-1000), so the patterns decide there alone.
export const LEARNED_MAX_WORDS = 25;
export const LEARNED_MIN_KNOWN_SHARE = 0.6;
export function withinLearnedScope(message: string, hasFiles: boolean, stage: string | undefined, model: LearnedWeights = ROUTING_CLASSIFIER): boolean {
  const words = message.trim().split(/\s+/u).filter(Boolean).length;
  if (words > LEARNED_MAX_WORDS) return false;
  return Boolean(stage) || hasFiles || knownWordShare(message, model) >= LEARNED_MIN_KNOWN_SHARE;
}

export type LearnedDecision = { route: MaterialsRoute; klass: LearnedClass; confidence: number; patterns: LearnedClass; changed: boolean };

/** Below this confidence the patterns' route stands (chosen on the training corpus' own control part). */
export const LEARNED_MIN_CONFIDENCE = ROUTING_CLASSIFIER.minConfidence ?? 0.5;

/**
 * The learned route of one turn, given the patterns' route. Null when no classifier ships or the
 * turn is outside what it learned from (withinLearnedScope).
 */
export function learnedRoute(
  message: string,
  materials: ReadonlyArray<{ text: string }>,
  patterns: MaterialsRoute,
  stage?: string,
  model: LearnedWeights & { minConfidence?: number } = ROUTING_CLASSIFIER
): LearnedDecision | null {
  if (!model.classes.length) return null;
  if (!withinLearnedScope(message, materials.length > 0, stage, model)) return null;
  const kinds = materials.map((item) => classifyDocument({ text: item.text }).kind);
  const patternClass = classOfRoute(patterns, stage);
  const probabilities = scoreClasses(model, routingFeatures(message, kinds, stage, patternClass));
  let best = 0;
  probabilities.forEach((value, index) => {
    if (value > probabilities[best]!) best = index;
  });
  const klass = model.classes[best] as LearnedClass;
  const confidence = probabilities[best]!;
  const minimum = model.minConfidence ?? 0.5;
  // A letter of the pisma-proste-v2 catalogue the patterns chose ("zarzuty od nakazu", one defence)
  // is not raised to a full pleading: the catalogue decides its escalation (reply-evidence-http).
  // No files, no stage: a skill the patterns chose is not turned into a plain answer (a kazus asking
  // "czy warto…", "sprawdź, czy…" is the analysis; cases-s3: 9 of 12 changes worse without this).
  const toAnswer = klass === "PYTANIE" && patternClass !== "PYTANIE" && materials.length === 0 && !stage;
  // "Dodaj do pisma wniosek o przesłuchanie świadka": the motion is the work, not the questioning it asks for.
  const motionOnly = klass === "SWIADEK" && /wnios(?:ek|ku|kiem|ki)(?!\p{L})|do pisma(?!\p{L})/iu.test(message);
  if (klass === patternClass || confidence < minimum || toAnswer || motionOnly || (patternClass === "PROSTE" && klass === "PISMO")) return { route: patterns, klass: patternClass, confidence, patterns: patternClass, changed: false };
  const route = routeOfClass(klass, stage);
  if (!route) return { route: patterns, klass: patternClass, confidence, patterns: patternClass, changed: false };
  return { route, klass, confidence, patterns: patternClass, changed: true };
}
