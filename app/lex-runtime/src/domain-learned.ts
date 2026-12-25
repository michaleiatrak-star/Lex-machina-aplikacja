// Learned domain choice (2026-12-11): a linear classifier over the words of the matter and the act
// maps' own ranking, trained on the DR pack (2 000 kazusów per module, build-dr-pack.py) and the
// hand-labelled cases. The phrases of prawo-polskie-v2 stay the first opinion; the classifier puts
// another domain first only where it is confident (DOMAIN_CLASSIFIER thresholds, chosen on cases it
// never learned from). No model call, well under a millisecond.
import { DOMAIN_CLASSIFIER } from "./domain-classifier-weights.js";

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

export type DomainModel = LearnedWeights & {
  /** Confidence needed to put another domain before the phrases' first one. */
  minConfidence?: number;
  /** Confidence needed against a strong first domain (a phrase of two words and more). */
  minConfidenceStrong?: number;
  /** Confidence needed to name a domain where the phrases named none. */
  minConfidenceEmpty?: number;
};

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/ł/gu, "l");

const stem = (word: string) => word.slice(0, 5);

export type RuleDomain = { skill: string; weight: number };

/** Features of one matter: word stems of 3+ letters, their pairs and the phrases' ranking. */
export function domainFeatures(text: string, rule: readonly RuleDomain[]): string[] {
  const stems = (fold(text).match(/[a-z0-9]+/gu) ?? []).filter((word) => word.length >= 3).map(stem);
  const out = new Set<string>(["bias"]);
  stems.forEach((value, index) => {
    out.add(`w:${value}`);
    if (index > 0) out.add(`b:${stems[index - 1]}_${value}`);
  });
  const [first, second] = rule;
  if (!first) out.add("r:none");
  else {
    out.add(`r1:${first.skill.slice(0, 5)}`);
    out.add(`r1w:${first.skill.slice(0, 5)}:${first.weight >= 2 ? "s" : "w"}`);
  }
  if (second) out.add(`r2:${second.skill.slice(0, 5)}`);
  return [...out];
}

export type LearnedDomain = { code: string; confidence: number };

/** The classifier's domain (its code "dr-NN") and confidence; null when no classifier ships. */
export function learnedDomain(text: string, rule: readonly RuleDomain[], model: DomainModel = DOMAIN_CLASSIFIER): LearnedDomain | null {
  if (!model.classes.length) return null;
  const probabilities = scoreClasses(model, domainFeatures(text, rule));
  let best = 0;
  probabilities.forEach((value, index) => {
    if (value > probabilities[best]!) best = index;
  });
  return { code: model.classes[best]!, confidence: probabilities[best]! };
}

/** The classifier's probability of every domain ("dr-NN"); null when no classifier ships. */
export function learnedDistribution(text: string, rule: readonly RuleDomain[], model: DomainModel = DOMAIN_CLASSIFIER): Record<string, number> | null {
  if (!model.classes.length) return null;
  const probabilities = scoreClasses(model, domainFeatures(text, rule));
  return Object.fromEntries(model.classes.map((code, index) => [code, probabilities[index]!]));
}

/** The classifier's probability of one domain ("dr-NN"); null when no classifier ships. */
export function learnedConfidenceOf(text: string, rule: readonly RuleDomain[], code: string, model: DomainModel = DOMAIN_CLASSIFIER): number | null {
  if (!model.classes.length) return null;
  const at = model.classes.indexOf(code);
  return at < 0 ? null : scoreClasses(model, domainFeatures(text, rule))[at]!;
}

/**
 * Whether the classifier's domain goes first: it differs from the phrases' first, and its confidence
 * reaches the threshold for that case (no domain named, a weak one, a strong one).
 */
export function learnedDomainFirst(text: string, rule: readonly RuleDomain[], model: DomainModel = DOMAIN_CLASSIFIER): LearnedDomain | null {
  const got = learnedDomain(text, rule, model);
  if (!got) return null;
  const first = rule[0];
  // No phrase names a domain: the domain fallback model and the answering model decide, not the
  // classifier (a court's address or a date alone must not name a domain; 2026-12-11).
  if (!first) return null;
  if (first.skill.startsWith(`${got.code}-`)) return null;
  const minimum = first.weight >= 2
      ? model.minConfidenceStrong ?? 1.01
      : model.minConfidence ?? 1.01;
  return got.confidence >= minimum ? got : null;
}
