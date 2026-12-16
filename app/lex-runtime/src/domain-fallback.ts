import fs from "node:fs";
import path from "node:path";
import type { ProviderGateway } from "./providers/gateway.js";
import type { ProviderId } from "./providers/types.js";
import type { LexSkillRegistry } from "./registry.js";
import type { SemanticExample } from "./semantic-routing.js";
import { domainSkillSource, isDomainSkill } from "./jurisdiction.js";

/**
 * Domain fallback (Settings, off by default): when no flash-routing phrase and no act
 * map names a domain, one short model call names one or two DR from their descriptions.
 * Measured 2026-10-09 on questions the rules left without a domain or with one of a
 * single word. No domain: the right one first — Bielik 11B v3 68%, Gemini flash-lite
 * 61%, Mistral NeMo 12B 48% (in the model's two: 73%, 94%, 68%). A word-named domain:
 * the rules are better (88-93% vs 55-78%), so the model is asked only when they named none.
 */
export type DomainFallbackChoice = "off" | "session" | "local/bielik-11b-v3-q4km" | "local/mistral-nemo-12b-q4km";
export const DOMAIN_FALLBACK_CHOICES: readonly DomainFallbackChoice[] = ["off", "session", "local/bielik-11b-v3-q4km", "local/mistral-nemo-12b-q4km"];

export type DomainFallbackTarget = { provider: ProviderId; model: string };

let settingsFile: string | null = null;

export function configureDomainFallback(dir: string | null): void {
  settingsFile = dir ? path.join(dir, "domain-fallback.json") : null;
}

export function domainFallbackChoice(): DomainFallbackChoice {
  if (!settingsFile) return "off";
  try {
    const value = (JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { choice?: unknown }).choice;
    return DOMAIN_FALLBACK_CHOICES.includes(value as DomainFallbackChoice) ? (value as DomainFallbackChoice) : "off";
  } catch {
    return "off";
  }
}

export function setDomainFallbackChoice(choice: DomainFallbackChoice): void {
  if (!settingsFile) throw new Error("DOMAIN_FALLBACK_NOT_CONFIGURED");
  if (!DOMAIN_FALLBACK_CHOICES.includes(choice)) throw new Error("DOMAIN_FALLBACK_INVALID");
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const temporary = `${settingsFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ choice }), "utf8");
  fs.renameSync(temporary, settingsFile);
}

// "Bielik" names the family: the installed newer version (v3.1, v3.2, ...) serves it when there is one.
let localResolver: ((id: string) => string) | null = null;

export function setDomainFallbackLocalResolver(resolver: ((id: string) => string) | null): void {
  localResolver = resolver;
}

/** The model of the choice: the turn's own model, or a local one (served as openai "local/…"). */
export function domainFallbackTarget(choice: DomainFallbackChoice, turn: DomainFallbackTarget): DomainFallbackTarget | null {
  if (choice === "off") return null;
  if (choice === "session") return turn;
  let model: string = choice;
  try {
    model = localResolver?.(choice) ?? choice;
  } catch {
    model = choice;
  }
  return { provider: "openai", model };
}

function catalog(registry: LexSkillRegistry): Array<{ skill: string; line: string }> {
  return [...registry.skills.values()]
    .filter((skill) => isDomainSkill(skill.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((skill) => {
      const description = typeof skill.frontmatter.description === "string" ? skill.frontmatter.description : skill.name;
      return { skill: skill.name, line: `${skill.name.slice(0, 5)}: ${description.slice(0, 220)}` };
    });
}

export function domainFallbackPrompt(registry: LexSkillRegistry): string {
  return [
    "Jesteś routerem dziedzin prawa polskiego. Dziedziny:",
    ...catalog(registry).map((item) => item.line),
    "",
    "Dla pytania użytkownika wskaż dziedzinę główną i ewentualnie jedną dodatkową, gdy sprawa naprawdę dotyczy dwóch. " +
      'Odpowiedz wyłącznie JSON: {"dr":["dr-NN"]} albo {"dr":["dr-NN","dr-NN"]}; {"dr":[]} gdy pytanie nie jest prawne.'
  ].join("\n");
}

/** "dr-NN" codes of the answer (JSON or not), at most two, as the registry's skill names. */
export function parseFallbackDomains(registry: LexSkillRegistry, answer: string): string[] {
  const names = catalog(registry).map((item) => item.skill);
  return [...new Set(answer.match(new RegExp(domainSkillSource(), "gu")) ?? [])]
    .map((code) => names.find((name) => name.startsWith(`${code}-`)))
    .filter((name): name is string => Boolean(name))
    .slice(0, 2);
}

/**
 * One short call; any failure (timeout, refusal, a local model not running) gives no
 * domain and never stops the turn. The text is the pseudonymized question.
 */
export async function fallbackDomains(
  gateway: ProviderGateway,
  registry: LexSkillRegistry,
  target: DomainFallbackTarget,
  text: string,
  timeoutMs = target.model.startsWith("local/") ? 60_000 : 20_000
): Promise<{ domains: string[]; error: string | null }> {
  try {
    const response = await gateway.stream(target.provider, {
      model: target.model,
      systemPrompt: domainFallbackPrompt(registry),
      messages: [{ role: "user", content: text.slice(0, 2_000) }],
      reasoning: "none",
      accountContinuity: "none",
      localMaxOutputTokens: 40,
      abortSignal: AbortSignal.timeout(timeoutMs)
    });
    return { domains: parseFallbackDomains(registry, response.fullText), error: null };
  } catch (error) {
    return { domains: [], error: error instanceof Error ? error.message.slice(0, 120) : "FALLBACK_FAILED" };
  }
}

/**
 * Borderline matters (2026-12-15): when the vote by meaning names no clear first domain (its two best
 * within BORDERLINE_MARGIN), the same model chooses among the candidates, reading their descriptions
 * and the acts each domain holds (MAPA-AKTOW). Measured blind on 657 test questions, 190 of them
 * borderline: the router 66.8% on those (83.4% overall), a model with the descriptions 79.5% (87.1%),
 * with the act maps 85.3% (88.7%; dr-16 60% -> 78%, the weakest). The maps travel with the
 * jurisdiction's own domains, so no module moves between domains.
 */
export const BORDERLINE_MARGIN = 0.2;

/**
 * Up to three candidates when the vote is borderline or names another first domain than the rules,
 * else null. The second trigger (2026-12-15, same 657 questions): with a clear vote the rules and the
 * vote disagreed on 50, the router right on 58% of them, the right domain among the first two on 92%;
 * where they agree (417) the router is right on 94% and is left alone. Trusting the vote over the
 * rules instead gains nothing (82.2-83.4% against 83.4%): each is right about as often.
 */
export function borderlineCandidates(vote: Record<string, number>, ranked: readonly string[]): string[] | null {
  const best = Object.entries(vote).sort((a, b) => b[1] - a[1]);
  if (!best.length) return null;
  const borderline = best[0]![1] - (best[1]?.[1] ?? 0) < BORDERLINE_MARGIN;
  const disagree = ranked.length > 0 && ranked[0]!.slice(0, 5) !== best[0]![0];
  if (!borderline && !disagree) return null;
  const codes = [...new Set([...ranked.map((name) => name.slice(0, 5)), ...best.map(([code]) => code)])].slice(0, 3);
  return codes.length > 1 ? codes : null;
}

function actMapLine(registry: LexSkillRegistry, skill: string): string {
  const directory = registry.get(skill)?.directory;
  if (!directory) return "";
  try {
    const rows = fs.readFileSync(path.join(directory, "MAPA-AKTOW.md"), "utf8").split("\n")
      .filter((line) => line.startsWith("|") && !/^\|\s*-/.test(line))
      .map((line) => line.split("|")[1]?.trim() ?? "")
      .filter((cell) => cell && !/^(?:akt|akt \/ narzędzie)$/iu.test(cell));
    return rows.join("; ").slice(0, 2_500);
  } catch {
    return "";
  }
}

/** Labelled questions shown to the arbiter: the nearest ones of the candidates, each cut short. */
export const ARBITER_EXAMPLES = 6;
const ARBITER_EXAMPLE_CHARS = 300;

export function arbiterPrompt(registry: LexSkillRegistry, candidates: readonly string[], examples: readonly SemanticExample[] = []): string {
  const rows = catalog(registry).filter((item) => candidates.includes(item.skill.slice(0, 5)));
  const shown = examples.filter((example) => candidates.includes(example.domain)).slice(0, ARBITER_EXAMPLES);
  return [
    "Jesteś routerem dziedzin prawa. Sprawa leży na granicy dziedzin. Kandydaci (opis, a pod nim akty i moduły, które dziedzina obsługuje):",
    ...rows.flatMap((item) => [item.line, `  akty: ${actMapLine(registry, item.skill) || "-"}`]),
    "",
    ...(shown.length
      ? [
          "Najbardziej podobne sprawy z oznaczonego zbioru i ich dziedziny (wzór rozstrzygania granicy, nie dowód co do tej sprawy):",
          ...shown.map((example) => `- [${example.domain}] ${example.text.replace(/\s+/g, " ").slice(0, ARBITER_EXAMPLE_CHARS)}`),
          ""
        ]
      : []),
    "Wybierz dziedzinę, która ma moduł właściwy dla sprawy; gdy temat występuje w aktach jednej z nich, wybierz ją. " +
      'Odpowiedz wyłącznie JSON: {"dr":["dr-NN"]} albo {"dr":["dr-NN","dr-NN"]} (pierwsza główna), tylko spośród kandydatów.'
  ].join("\n");
}

/** One short call choosing among the candidates; any failure keeps the router's choice. */
export async function arbitrateDomains(
  gateway: ProviderGateway,
  registry: LexSkillRegistry,
  target: DomainFallbackTarget,
  text: string,
  candidates: readonly string[],
  examples: readonly SemanticExample[] = [],
  timeoutMs = target.model.startsWith("local/") ? 60_000 : 20_000
): Promise<{ domains: string[]; error: string | null }> {
  try {
    const response = await gateway.stream(target.provider, {
      model: target.model,
      systemPrompt: arbiterPrompt(registry, candidates, examples),
      messages: [{ role: "user", content: text.slice(0, 2_000) }],
      reasoning: "none",
      accountContinuity: "none",
      localMaxOutputTokens: 40,
      abortSignal: AbortSignal.timeout(timeoutMs)
    });
    return { domains: parseFallbackDomains(registry, response.fullText).filter((name) => candidates.includes(name.slice(0, 5))), error: null };
  } catch (error) {
    return { domains: [], error: error instanceof Error ? error.message.slice(0, 120) : "ARBITER_FAILED" };
  }
}
