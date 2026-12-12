import type {
  ProviderId
} from "./providers/types.js";
import {
  ProviderGateway
} from "./providers/gateway.js";
import type {
  LexSkillRecord,
  LexSkillRegistry
} from "./registry.js";
import {
  assessMatterComplexity,
  type MatterComplexity
} from "./matter-complexity.js";
import {
  isLocalLightweightConversation,
  latestUserTurn
} from "./execution-engine.js";
import {
  mandatorySessionSkills,
  SKILL_SELECTION_ENVELOPE_PREFIX,
  parseSkillSelectionEnvelope
} from "./skill-selection.js";
import { activeJurisdictionPack, isDomainSkill, jurisdictionDomainMap } from "./jurisdiction.js";

export type ModelAutoRoutingDecision = {
  // false: the message has no legal matter (greeting, test, general
  // non-legal question). Legal skills, modules and gates are then not loaded.
  legal: boolean;
  primarySkill: string;
  domainSkills: string[];
  executionSkills: string[];
  workflowExecutionSkill:
    string | null;
};

export type ModelAutoRoutingResult = {
  decision:
    ModelAutoRoutingDecision;
  query: string;
};

const EXECUTION_SKILL_NAME_OVERRIDES =
  new Set([
    "przesluchanie-swiadkow-v2-min90",
    "raport-klienta-v1"
  ]);

function isExecutionSkill(
  skill: LexSkillRecord
): boolean {
  return (
    EXECUTION_SKILL_NAME_OVERRIDES.has(
      skill.name
    ) ||
    (
      typeof skill.frontmatter.type ===
        "string" &&
      skill.frontmatter.type
        .toLowerCase()
        .startsWith(
          "executive-"
        )
    )
  );
}

function description(
  skill: LexSkillRecord
): string {
  return typeof skill
    .frontmatter.description ===
      "string"
    ? skill.frontmatter
        .description.trim()
    : "";
}

function parseObject(
  value: string
): Record<string, unknown> | null {
  const trimmed =
    value.trim();
  const start =
    trimmed.indexOf("{");
  const end =
    trimmed.lastIndexOf("}");
  if (
    start < 0 ||
    end <= start
  ) {
    return null;
  }
  try {
    const parsed =
      JSON.parse(
        trimmed.slice(
          start,
          end + 1
        )
      );
    return parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? parsed as
          Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function stringArray(
  value: unknown
): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  if (
    value.some(
      (item) =>
        typeof item !==
          "string"
    )
  ) {
    return null;
  }
  return [
    ...new Set(
      value.map(
        (item) =>
          String(item)
            .trim()
      )
    )
  ].filter(Boolean);
}

function allowedDomains(
  registry: LexSkillRegistry,
  allowList: readonly string[],
  restrictionActive: boolean
): string[] {
  const all =
    [...registry.skills.values()]
      .filter(
        (skill) =>
          isDomainSkill(skill.name)
      )
      .map(
        (skill) =>
          skill.name
      )
      .sort(
        (a, b) =>
          a.localeCompare(
            b,
            "pl"
          )
      );

  // An explicitly empty DR selection means "model chooses the one required
  // primary domain, but may not add optional secondary domains".
  if (
    restrictionActive &&
    allowList.length > 0
  ) {
    const allowed =
      new Set(allowList);
    return all.filter(
      (name) =>
        allowed.has(name)
    );
  }
  return all;
}

function allowedExecutionSkills(
  registry: LexSkillRegistry,
  allowList: readonly string[],
  restrictionActive: boolean
): LexSkillRecord[] {
  const allowed =
    new Set(allowList);
  return [
    ...registry.skills.values()
  ]
    .filter(
      (skill) =>
        isExecutionSkill(
          skill
        ) &&
        !mandatorySessionSkills().includes(skill.name) &&
        (
          !restrictionActive ||
          allowed.has(
            skill.name
          )
        )
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(
          b.name,
          "pl"
        )
    );
}

function validateDecision(
  value: string,
  domainCandidates:
    readonly string[],
  executionCandidates:
    readonly string[],
  primaryOnlyDomains:
    boolean
): ModelAutoRoutingDecision | null {
  const parsed =
    parseObject(value);
  if (!parsed) {
    return null;
  }
  if (
    parsed.legal === false
  ) {
    return {
      legal: false,
      primarySkill:
        domainCandidates[0] ?? "",
      domainSkills:
        domainCandidates[0]
          ? [domainCandidates[0]]
          : [],
      executionSkills: [],
      workflowExecutionSkill:
        null
    };
  }
  const primarySkill =
    typeof parsed
      .primarySkill ===
        "string"
      ? parsed
          .primarySkill
          .trim()
      : "";
  const domainSkills =
    stringArray(
      parsed.domainSkills
    );
  const executionSkills =
    stringArray(
      parsed.executionSkills
    );
  const workflow =
    parsed
      .workflowExecutionSkill ===
        null
      ? null
      : typeof parsed
          .workflowExecutionSkill ===
            "string"
        ? parsed
            .workflowExecutionSkill
            .trim()
        : undefined;

  const domainSet =
    new Set(
      domainCandidates
    );
  const executionSet =
    new Set(
      executionCandidates
    );

  if (
    !primarySkill ||
    !domainSet.has(
      primarySkill
    ) ||
    !domainSkills ||
    !executionSkills ||
    workflow === undefined ||
    domainSkills.length > 3 ||
    executionSkills.length > 6 ||
    domainSkills.some(
      (name) =>
        !domainSet.has(name)
    ) ||
    executionSkills.some(
      (name) =>
        !executionSet.has(
          name
        )
    ) ||
    (
      workflow !== null &&
      !executionSkills.includes(
        workflow
      )
    )
  ) {
    return null;
  }

  const normalizedDomains = [
    primarySkill,
    ...domainSkills.filter(
      (name) =>
        name !== primarySkill
    )
  ];

  if (
    primaryOnlyDomains &&
    normalizedDomains.length > 1
  ) {
    return null;
  }

  return {
    legal: true,
    primarySkill,
    domainSkills:
      normalizedDomains,
    executionSkills,
    workflowExecutionSkill:
      workflow
  };
}

const LOCAL_CATALOG_DESCRIPTION_CHARS = 220;
// A short legal question on a local model is answered in the quick lane
// (domain + provisions), so the router only has to name the domain.
const LOCAL_QUICK_CATALOG_DESCRIPTION_CHARS = 140;
// A Bielik trained on the short catalog (bielik-training.ts, routingCatalog SHORT) routes from the names
// alone, as it learned: ~2 500 characters of prompt in place of ~6 800 (user 2026-12-12: the catalog was
// ~97% of each routing example and most of the training time). Its model id carries this marker.
export const SHORT_CATALOG_MODEL_MARKER = "-lex-ks-";

/** A local model trained on the short catalog (names only): it is routed with the same catalog. */
export function shortCatalogModel(model: string): boolean {
  return model.startsWith("local/") && model.includes(SHORT_CATALOG_MODEL_MARKER);
}
// Zawieszony dostawca nie blokuje tury na czas domyślnego limitu undici (ok. 300 s);
// model lokalny na CPU czyta katalog i mapę routingu dłużej.
const ROUTING_TIMEOUT_MS = 60_000;

// ROUTING-MAP.md (~24k znaków) czytana z dysku tylko po zmianie (mtime i rozmiar).
const routingMapCache = new Map<string, { stamp: string; text: string }>();

async function routingMapText(
  file: string
): Promise<string> {
  const fsp =
    await import(
      "node:fs/promises"
    );
  const stat =
    await fsp.stat(file);
  const stamp =
    `${stat.mtimeMs}:${stat.size}`;
  const cached =
    routingMapCache.get(file);
  if (cached?.stamp === stamp) {
    return cached.text;
  }
  const text =
    await fsp.readFile(
      file,
      "utf8"
    );
  routingMapCache.set(
    file,
    { stamp, text }
  );
  return text;
}
const LOCAL_ROUTING_TIMEOUT_MS = 180_000;

function catalogLine(
  skill: LexSkillRecord,
  maxDescriptionChars?: number
): string {
  const text =
    description(skill) ||
    "(brak opisu)";
  // 0: the name alone (the short catalog of a trained Bielik).
  if (maxDescriptionChars === 0) return skill.name;
  return [
    skill.name,
    maxDescriptionChars &&
    text.length > maxDescriptionChars
      ? text.slice(0, maxDescriptionChars) + "…"
      : text
  ].join(" :: ");
}

/** The router's instructions: the same text routes a turn and teaches Bielik (bielik-training). */
export function routerSystemPrompt(args: {
  primaryOnlyDomains: boolean;
  quickLocal: boolean;
  domainCatalog: readonly string[];
  executionCatalog: readonly string[];
  mapText: string;
}): string {
  const { primaryOnlyDomains, quickLocal, domainCatalog, executionCatalog, mapText } = args;
return [
    "# LEX MACHINA — MODEL ROUTER AUTO",
    "Jesteś wyłącznie semantycznym routerem. Nie odpowiadaj na pytanie użytkownika.",
    "W trybie AUTO to TY dobierasz właściwą domenę prawa i skille na podstawie całej rozmowy. Runtime nie używa regexów ani scoringu słów do wyboru.",
    "Wybieraj wyłącznie nazwy z katalogu poniżej. Nie wybieraj skilla tylko dlatego, że jest dostępny.",
    "primarySkill: dokładnie jedna główna domena DR.",
    primaryOnlyDomains
      ? "domainSkills: tylko primarySkill; użytkownik wyłączył wszystkie opcjonalne domeny wtórne."
      : "domainSkills: primarySkill oraz tylko rzeczywiście potrzebne domeny wtórne; maksymalnie 3.",
    "executionSkills: tylko skille rzeczywiście potrzebne do wykonania bieżącego zadania; maksymalnie 6; może być [].",
    "workflowExecutionSkill: jeden z executionSkills, jeśli bieżące zadanie wymaga konkretnego workflow; w przeciwnym razie null.",
    "legal: false TYLKO gdy wiadomość nie zawiera żadnej kwestii prawnej (powitanie, test, podziękowanie, pytanie ogólne niezwiązane z prawem). Wtedy zwróć wyłącznie {\"legal\":false}. Wtedy Lex Machina nie ładuje skilli prawnych.",
    "legal: true dla każdej sprawy lub pytania z elementem prawnym, także pośrednim (fakty sprawy, pismo, umowa, termin, przepis, urząd, sąd, dokumenty). W razie wątpliwości legal: true.",
    "Dla krótkiej komendy konwersacyjnej bez zadania prawnego executionSkills powinno być [].",
    quickLocal
      ? "To krótkie pytanie prawne: wybierz tylko domenę DR; executionSkills zawsze [] i workflowExecutionSkill null."
      : "Dla pytania o konkretny przepis wybierz właściwą domenę kodeksu i analizator przepisu, jeśli jest dostępny.",
    "Zwróć TYLKO jeden obiekt JSON bez markdownu i bez komentarza:",
    '{"legal":true,"primarySkill":"dr-...","domainSkills":["dr-..."],"executionSkills":[],"workflowExecutionSkill":null}',
    'albo dla wiadomości bez kwestii prawnej: {"legal":false}',
    "",
    "# DOZWOLONE DOMENY",
    ...domainCatalog.map(
      (line) =>
        "- " + line
    ),
    "",
    "# DOZWOLONE SKILLE WYKONAWCZE",
    ...(
      executionCatalog.length
        ? executionCatalog.map(
            (line) =>
              "- " + line
          )
        : ["- (brak)"]
    ),
    ...(mapText
      ? [
          "",
          "# CENTRALNA MAPA ROUTINGU",
          mapText.slice(
            0,
            24_000
          )
        ]
      : [])
  ].join("\n");
}

/** A labelled routing case (tests/fixtures/cases-*.json, storage/routing-training-cases.json). */
export type RoutingTrainingCase = {
  id: string;
  q: string;
  legal: boolean;
  dr: string | null;
  dr2?: string | null;
  skill: string | null;
  holdout?: boolean;
};

/**
 * Chat examples teaching the local router: the compact local catalog (as a local model routes)
 * and the JSON decision the case expects. Cases naming a skill or domain the registry lacks are left out.
 */
export function routingTrainingExamples(
  registry: LexSkillRegistry,
  cases: readonly RoutingTrainingCase[],
  options: { shortCatalog?: boolean } = {}
): Array<[string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }]> {
  const domains = allowedDomains(registry, [], false);
  const executions = allowedExecutionSkills(registry, [], false);
  // As resolve() routes with a local model: a short (SIMPLE) question gets the quick catalog and no
  // execution skills, any other the full local catalog.
  const prompt = (quickLocal: boolean) => {
    const limit = options.shortCatalog ? 0 : quickLocal ? LOCAL_QUICK_CATALOG_DESCRIPTION_CHARS : LOCAL_CATALOG_DESCRIPTION_CHARS;
    return routerSystemPrompt({
      primaryOnlyDomains: false,
      quickLocal,
      domainCatalog: domains.map((name) => {
        const skill = registry.get(name);
        return skill ? catalogLine(skill, limit) : name;
      }),
      executionCatalog: quickLocal ? [] : executions.map((skill) => catalogLine(skill, limit)),
      mapText: ""
    });
  };
  const prompts = { quick: prompt(true), full: prompt(false) };
  const domainName = (code: string | null | undefined) => (code ? domains.find((name) => name.startsWith(`${code}-`)) ?? null : null);
  const executionNames = new Set(executions.map((skill) => skill.name));
  const out: Array<[string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }]> = [];
  for (const item of cases) {
    const quickLocal = assessMatterComplexity({ query: item.q }).level === "SIMPLE";
    const skill = quickLocal ? null : item.skill;
    let answer: string;
    if (!item.legal) {
      answer = JSON.stringify({ legal: false });
    } else {
      const primary = domainName(item.dr);
      const second = item.dr2 ? domainName(item.dr2) : null;
      if (!primary || (item.dr2 && !second) || (skill && !executionNames.has(skill))) continue;
      answer = JSON.stringify({
        legal: true,
        primarySkill: primary,
        domainSkills: second && second !== primary ? [primary, second] : [primary],
        executionSkills: skill ? [skill] : [],
        workflowExecutionSkill: skill ?? null
      });
    }
    out.push([
      `routing:${item.id}`,
      {
        messages: [
          { role: "system", content: quickLocal ? prompts.quick : prompts.full },
          { role: "user", content: item.q },
          { role: "assistant", content: answer }
        ]
      }
    ]);
  }
  return out;
}

export class ModelAutoRouter {
  constructor(
    private readonly registry:
      LexSkillRegistry,
    private readonly providers:
      ProviderGateway
  ) {}

  async resolve(args: {
    query: string;
    provider: ProviderId;
    model: string;
    matterComplexity?: MatterComplexity;
  }): Promise<
    ModelAutoRoutingResult
  > {
    const envelope =
      parseSkillSelectionEnvelope(
        args.query
      );
    if (
      !envelope.automatic
    ) {
      throw new Error(
        "AUTO_ROUTING_NOT_REQUESTED"
      );
    }

    const domains =
      allowedDomains(
        this.registry,
        envelope.domainAllowList,
        envelope
          .domainRestrictionActive
      );
    const executions =
      allowedExecutionSkills(
        this.registry,
        envelope.executionAllowList,
        envelope
          .executionRestrictionActive
      );

    if (
      domains.length === 0
    ) {
      throw new Error(
        "AUTO_ROUTING_NO_DOMAIN_CANDIDATES"
      );
    }

    const primaryOnlyDomains =
      envelope
        .domainRestrictionActive &&
      envelope
        .domainAllowList
        .length === 0;

    // Local models run on the user's CPU/GPU: a trivial chat command must not
    // pay for a semantic routing pass at all.
    if (
      isLocalLightweightConversation(
        args.model,
        envelope.query,
        false
      )
    ) {
      return {
        decision: {
          legal: false,
          primarySkill:
            domains[0]!,
          domainSkills: [
            domains[0]!
          ],
          executionSkills: [],
          workflowExecutionSkill:
            null
        },
        query:
          SKILL_SELECTION_ENVELOPE_PREFIX +
          " " +
          JSON.stringify({
            auto: false,
            manual: [],
            modelRouted: true,
            workflow: null
          }) +
          "\n" +
          envelope.query
      };
    }

    // The central routing map alone is ~24k characters (~8k tokens); a local
    // 11-12B model spends minutes just reading it before the first token.
    // Local models route from the compact catalog below instead.
    const localModel =
      args.model.startsWith(
        "local/"
      );

    const routingMap =
      localModel || !activeJurisdictionPack()
        ? null
        : this.registry
        .resolveResource(
          activeJurisdictionPack(),
          jurisdictionDomainMap(this.registry.root)
        );
    const mapText =
      routingMap
        ? await routingMapText(
            routingMap
          )
        : "";

    const quickLocal =
      localModel &&
      (
        args.matterComplexity ??
        assessMatterComplexity({ query: envelope.query })
      ).level === "SIMPLE";
    const catalogLimit =
      shortCatalogModel(args.model)
        ? 0
        : quickLocal
        ? LOCAL_QUICK_CATALOG_DESCRIPTION_CHARS
        : localModel
          ? LOCAL_CATALOG_DESCRIPTION_CHARS
          : undefined;
    const domainCatalog =
      domains.map(
        (name) => {
          const skill =
            this.registry.get(
              name
            );
          return skill
            ? catalogLine(skill, catalogLimit)
            : name;
        }
      );
    const executionCatalog =
      (quickLocal ? [] : executions).map(
        (skill) =>
          catalogLine(skill, catalogLimit)
      );
    const executionNames =
      executions.map(
        (skill) =>
          skill.name
      );

    const systemPrompt = routerSystemPrompt({
      primaryOnlyDomains,
      quickLocal,
      domainCatalog,
      executionCatalog,
      mapText
    });

    const routeOnce =
      async (
        repair:
          string | null
      ): Promise<string> => {
        const response =
          await this.providers
            .stream(
              args.provider,
              {
                model:
                  args.model,
                systemPrompt:
                  repair
                    ? systemPrompt +
                      "\n\n# NAPRAWA FORMATU\nPoprzedni wynik był nieprawidłowy: " +
                      repair +
                      "\nZwróć ponownie wyłącznie poprawny JSON z nazwami z katalogu."
                    : systemPrompt,
                messages: [
                  {
                    role: "user",
                    content:
                      envelope
                        .query
                  }
                ],
                reasoning:
                  "none",
                // Self-contained routing call: never resume or record an account
                // thread; a shared thread made the main answer copy this JSON.
                accountContinuity:
                  "none",
                // The decision is one short JSON object.
                ...(localModel
                  ? { localMaxOutputTokens: 256 }
                  : {}),
                abortSignal:
                  AbortSignal.timeout(
                    localModel
                      ? LOCAL_ROUTING_TIMEOUT_MS
                      : ROUTING_TIMEOUT_MS
                  )
              }
            );
        return response
          .fullText
          .trim();
      };

    let raw =
      await routeOnce(
        null
      );
    let decision =
      validateDecision(
        raw,
        domains,
        executionNames,
        primaryOnlyDomains
      );

    if (!decision) {
      raw =
        await routeOnce(
          raw.slice(
            0,
            2_000
          )
        );
      decision =
        validateDecision(
          raw,
          domains,
          executionNames,
          primaryOnlyDomains
        );
    }

    if (!decision) {
      throw new Error(
        "AUTO_ROUTING_INVALID_MODEL_OUTPUT"
      );
    }

    const manual = [
      ...decision
        .executionSkills,
      ...decision
        .domainSkills
        .filter(
          (name) =>
            name !==
              decision!
                .primarySkill
        )
    ];

    const resolvedEnvelope = {
      auto: false,
      manual,
      modelRouted: true,
      workflow:
        decision
          .workflowExecutionSkill
    };

    return {
      decision,
      query:
        SKILL_SELECTION_ENVELOPE_PREFIX +
        " " +
        JSON.stringify(
          resolvedEnvelope
        ) +
        "\n" +
        envelope.query
    };
  }
}
