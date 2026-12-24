import fs from "node:fs";
import path from "node:path";
import type { ProviderGateway } from "./providers/gateway.js";
import type { ProviderId } from "./providers/types.js";
import type { LexSkillRegistry } from "./registry.js";
import { activeCountry, domainSkillPrefix, domainSkillSource, isDomainSkill } from "./jurisdiction.js";

/**
 * Domain fallback and arbiter (Settings; the conversation's own model by default since 2026-12-24, with
 * the arbiter below 83.4% -> 94.6% on routing-dr-50.json): when no flash-routing phrase and no act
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
  let saved: string;
  try {
    saved = fs.readFileSync(settingsFile, "utf8");
  } catch (error) {
    // Never set by the user: the default. An unreadable file may hold "off", so no extra call is made.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "session" : "off";
  }
  try {
    const value = (JSON.parse(saved) as { choice?: unknown }).choice;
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
    `Jesteś routerem dziedzin prawa${domainSkillPrefix() === "dr" ? " polskiego" : ` wybranego kraju (${activeCountry()})`}. Dziedziny:`,
    ...catalog(registry).map((item) => item.line),
    "",
    "Dla pytania użytkownika wskaż dziedzinę główną i ewentualnie jedną dodatkową, gdy sprawa naprawdę dotyczy dwóch. " +
      `Odpowiedz wyłącznie JSON: {"dr":["${domainSkillPrefix()}-NN"]} albo {"dr":["${domainSkillPrefix()}-NN","${domainSkillPrefix()}-NN"]}; {"dr":[]} gdy pytanie nie jest prawne.`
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
 * jurisdiction's own domains, so no module moves between domains. 2026-12-16 (routing-dr-50.json,
 * arbiter with all domains and the rules): margin 0.2 asks in 299 of 800, 94.6%; 0.3 asks in 372,
 * 95.5% (9 corrected, 2 broken); 0.4 asks in 439, 96.1%. That measurement asked also where a
 * strong phrase agreed with the vote; the application does not (session-executor.ts). Its gate asks in
 * 26% of routing-10000 and 35% of routing-dr-50 (2026-12-24), not in 9% of turns as noted before.
 */
export const BORDERLINE_MARGIN = 0.3;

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

/**
 * Rules for the pairs of Polish domains the router and the arbiter confuse (R1-R10). Measured blind
 * 2026-12-16 on the same 240 questions: candidates with act maps 87.1%, the same plus these rules and
 * a choice outside the candidates 90.4% (borderline 86.8% -> 91.1%). The gain is the choice outside:
 * the right domain was not among the router's three in 18 of 187 borderline questions, and the arbiter
 * that may only pick a candidate lost all of them (now 13 of 18 right). Confirmed on a new test written
 * without the rules (tests/fixtures/routing-dr-50.json, 800 questions): router alone 84.1%, with the
 * candidates-only arbiter 93.1%, with this prompt 94.6% (asked 299: 91.6% -> 95.7%; weakest dr-16 86%).
 */
export const PL_DOMAIN_BOUNDARIES = [
  "R1. Rozstrzyga akt, który reguluje sporny stosunek prawny, nie branża ani temat. Umowa (sprzedaż, usługa, dzieło, najem, leasing, dostawa) i szkoda z niej w dowolnej branży to dr-02, chyba że roszczenie wynika z ustawy sektorowej, a nie z umowy.",
  "R2. Stosunek pracy, wynagrodzenie, wypowiedzenie, mobbing, świadczenia ZUS i KRUS to dr-04, także gdy pracodawcą jest szpital, szkoła, urząd czy spółka energetyczna.",
  "R3. Pozwolenie, decyzja albo obowiązek z ustawy sektorowej (prawo budowlane, ochrona środowiska, odpady, prawo wodne, energetyka, drogi, transport, planowanie przestrzenne, warunki zabudowy) to dr-09, także gdy pytanie dotyczy odwołania lub skargi do WSA na taką decyzję. dr-05, gdy istotą jest sama procedura ogólna (KPA, bezczynność, przewlekłość, doręczenia), cudzoziemcy albo egzekucja administracyjna.",
  "R4. dr-08, gdy przedmiotem jest gmina, powiat lub województwo jako organ: ważność uchwały rady, nadzór wojewody, skarga na uchwałę, ustrój JST, radni, sołectwa. Plan miejscowy lub warunki zabudowy konkretnej nieruchomości to dr-09.",
  "R5. Podatkowe skutki czynności cywilnej to dr-06, gdy pytanie dotyczy podatku; spór o ważność lub wykonanie czynności to dr-02.",
  "R6. Udzielenie lub wykonanie zamówienia publicznego (PZP, KIO, kary w umowie w sprawie zamówienia publicznego) i zwrot dotacji unijnej to dr-07.",
  "R7. Traktat, umowa międzynarodowa, prawo UE, TSUE, EKPC i skarga do ETPC to dr-14. Konstytucja RP, organy konstytucyjne, TK, skarga konstytucyjna, źródła prawa krajowego to dr-01.",
  "R8. Ustrój sądów i prokuratury, status i odpowiedzialność dyscyplinarna sędziów, adwokatów, radców, notariuszy i komorników jako zawodu to dr-12; czynność komornika w konkretnej egzekucji to dr-03.",
  "R9. Pytanie o samą instytucję lub czynność procesową (pismo, powództwo wzajemne, ugoda sądowa, strategia, ocena dowodu, wyszukanie orzecznictwa) bez sporu materialnego do rozstrzygnięcia to dr-16; gdy sprawa ma dziedzinę materialną, wybierz ją.",
  "R10. Drugą dziedzinę podaj tylko wtedy, gdy sprawa naprawdę wymaga dwóch modułów (np. umowa i jej podatek)."
];

/**
 * The arbiter reads the candidates first, then the other domains (a local model gets their acts
 * shortened), the boundary rules of the Polish corpus, and may name a domain outside the candidates.
 */
export function arbiterPrompt(registry: LexSkillRegistry, candidates: readonly string[], local = false): string {
  const all = catalog(registry);
  const first = all.filter((item) => candidates.includes(item.skill.slice(0, 5)));
  const rest = all.filter((item) => !candidates.includes(item.skill.slice(0, 5)));
  const polish = all.every((item) => item.skill.startsWith("dr-"));
  return [
    "Jesteś routerem dziedzin prawa. Sprawa leży na granicy dziedzin. Kandydaci wskazani przez router (opis, a pod nim akty i moduły, które dziedzina obsługuje):",
    ...first.flatMap((item) => [item.line, `  akty: ${actMapLine(registry, item.skill) || "-"}`]),
    "",
    "Pozostałe dziedziny:",
    ...rest.flatMap((item) => [item.line, `  akty: ${actMapLine(registry, item.skill).slice(0, local ? 400 : 2_500) || "-"}`]),
    ...(polish ? ["", "Reguły rozstrzygania par granicznych:", ...PL_DOMAIN_BOUNDARIES] : []),
    "",
    "Wybierz dziedzinę, która ma moduł właściwy dla sprawy; gdy temat występuje w aktach jednej z nich, wybierz ją. " +
      "Preferuj kandydatów, ale gdy opis i akty jasno wskazują inną dziedzinę, wybierz ją. " +
      `Odpowiedz wyłącznie JSON: {"dr":["${domainSkillPrefix()}-NN"]} albo {"dr":["${domainSkillPrefix()}-NN","${domainSkillPrefix()}-NN"]} (pierwsza główna).`
  ].join("\n");
}

/** One short call choosing a domain, the candidates first; any failure keeps the router's choice. */
export async function arbitrateDomains(
  gateway: ProviderGateway,
  registry: LexSkillRegistry,
  target: DomainFallbackTarget,
  text: string,
  candidates: readonly string[],
  timeoutMs = target.model.startsWith("local/") ? 60_000 : 20_000
): Promise<{ domains: string[]; error: string | null }> {
  try {
    const response = await gateway.stream(target.provider, {
      model: target.model,
      systemPrompt: arbiterPrompt(registry, candidates, target.model.startsWith("local/")),
      messages: [{ role: "user", content: text.slice(0, 2_000) }],
      reasoning: "none",
      accountContinuity: "none",
      localMaxOutputTokens: 40,
      abortSignal: AbortSignal.timeout(timeoutMs)
    });
    return { domains: parseFallbackDomains(registry, response.fullText), error: null };
  } catch (error) {
    return { domains: [], error: error instanceof Error ? error.message.slice(0, 120) : "ARBITER_FAILED" };
  }
}
