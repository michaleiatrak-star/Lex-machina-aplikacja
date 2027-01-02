import { amendsDocument } from "./document-edit.js";
import { caseLawQuestion, offenceQuestion, statuteQuestion } from "./legal-question-kind.js";
import { parseFlashRouting, rankDomains } from "./domain-module-map.js";
import type { LexSkillRecord, LexSkillRegistry } from "./registry.js";
import { activeJurisdictionPack, domainSkillSource, isDomainSkill as isDomainSkillName } from "./jurisdiction.js";

export const SKILL_SELECTION_ENVELOPE_PREFIX = "__LEX_SKILLS_V1__";
// The router, shared and the chosen jurisdiction's facade (Polish law: prawo-polskie-v2) — never
// another country's facade, whose law would reach the turn.
export function mandatorySessionSkills(): string[] {
  // A country without a package has no facade (empty name): nothing stands in for it.
  return ["prawny-router-v3", "shared", activeJurisdictionPack()].filter(Boolean);
}

const STOP_WORDS = new Set([
  "albo", "bez", "byc", "czy", "dla", "gdzie", "jest", "jako",
  "ktora", "ktore", "ktory", "mam", "oraz", "przez", "sie", "tego", "ten",
  "tym", "wobec", "zeby", "and", "for", "from", "into", "that", "the",
  "this", "with"
]);

const EXECUTION_SKILL_NAME_OVERRIDES =
  new Set([
    "przesluchanie-swiadkow-v2-min90",
    "raport-klienta-v1"
  ]);

// The legal guide (type ux-guide) runs its LEGAL_GUIDE_V1 pipeline only when the user pins
// it in the mechanical mode; in AUTO it stays the conversational fallback and pins nothing.
const PINNED_WORKFLOW_SKILLS = new Set(["przewodnik-prawny-v2"]);

export type SkillSelectionEnvelope = {
  query: string;
  automatic: boolean;
  manualSkills: string[];
  /**
   * Allow-list of DR domains the router may use. Empty means "no restriction",
   * which is the historical behaviour and what an envelope without the field
   * produces. It is deliberately separate from manualSkills: domains selected
   * there would compete for the 16-name manual budget and the 12-name
   * additional-skill budget, and a full DR selection would push every
   * execution skill out of both.
   */
  domainAllowList: string[];
  domainRestrictionActive: boolean;
  executionAllowList: string[];
  executionRestrictionActive: boolean;
  modelRouted: boolean;
  workflowExecutionSkill:
    string | null;
};

export type ResolvedSkillSelection = {
  additionalSkills: string[];
  loadedSkills: string[];
  executionSkills: string[];
  workflowExecutionSkill: string | null;
  domainSkills: string[];
};

const USER_TURN_MARKER =
  "\n\nUżytkownik: ";

// The web UI sends earlier turns as "Użytkownik: ..."/"Asystent: ..."
// history; only the newest user turn carries the current intent.
export function latestUserTurn(
  query: string
): string {
  const index =
    query.lastIndexOf(
      USER_TURN_MARKER
    );
  return index >= 0
    ? query.slice(
        index +
          USER_TURN_MARKER.length
      )
    : query;
}

// The chat's header of chosen skills is no word of the user's: read with the first message, it turned a complaint
// about a laptop into a tax matter for the domains' classifier at every later turn (2026-12-30).
const withoutEnvelope = (query: string): string => query.replace(/^__LEX_SKILLS_V1__[^\n]*(?:\n(?!\n)|$)?/u, ""); // "\n\nAsystent:" after it (the case timeline) stays a turn of its own

// Everything the user wrote in the thread (and its summary), without the
// assistant's answers: the matter a follow-up ("a jaki termin?") belongs to.
export function threadUserText(
  query: string
): string {
  return withoutEnvelope(query)
    .split(/\n\n(?=Użytkownik: |Asystent: )/u)
    .filter((part) => part && !part.startsWith("Asystent: "))
    .map((part) => part.replace(/^Użytkownik: /u, ""))
    .join("\n");
}

// The text whose references are verified before the model starts: the user's words and the last answer
// of substance (the letter or analysis under work), not every earlier answer. Measured 2026-12-22 on a
// pleading of 18 turns: 87 references of superseded steps verified before the reviewers' remarks were
// put in; what the new answer cites is verified after it as before.
const SUBSTANTIAL_ANSWER = 1_000;
export function currentReferenceText(query: string): string {
  const answers = query
    .split(/\n\n(?=Użytkownik: |Asystent: )/u)
    .filter((part) => part.startsWith("Asystent: ") && part.length > SUBSTANTIAL_ANSWER);
  return [threadUserText(query), ...answers.slice(-1)].join("\n");
}

// The user's earlier turns, newest first (without the latest one): the request a short
// follow-up ("ok, robisz to.") continues.
export function earlierUserTurns(query: string): string[] {
  const parts = withoutEnvelope(query).split(/\n\n(?=Użytkownik: |Asystent: )/u);
  const users = parts.filter((part, index) => index === 0 && part ? !part.startsWith("Asystent: ") : part.startsWith("Użytkownik: ")).map((part) => part.replace(/^Użytkownik: /u, ""));
  return users.slice(0, -1).reverse();
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replaceAll("ł", "l");
}

function tokens(value: string): Set<string> {
  return new Set(
    normalize(value)
      .replace(/[^a-z0-9]+/g, " ")
      .split(/\s+/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 3 && !STOP_WORDS.has(item))
  );
}

function safeManualSkillNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => /^[a-z0-9][a-z0-9._-]{1,159}$/i.test(item))
    )
  ].slice(0, 16);
}

function safeExecutionAllowList(
  value: unknown
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return [
    ...new Set(
      value
        .filter(
          (item): item is string =>
            typeof item === "string"
        )
        .map(
          (item) =>
            item.trim()
        )
        .filter(
          (item) =>
            /^[a-z0-9][a-z0-9._-]{1,159}$/i.test(
              item
            )
        )
    )
  ].slice(0, 64);
}

function safeDomainAllowList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => new RegExp(`^${domainSkillSource()}-[a-z0-9-]{1,140}$`, "iu").test(item))
    )
  ].slice(0, 32);
}

/** The same request with the executive skill set by the router's table (a header without one is left as it is). */
export function withWorkflowSkill(rawQuery: string, skill: string): string {
  const firstBreak = rawQuery.indexOf("\n");
  const firstLine = firstBreak < 0 ? "" : rawQuery.slice(0, firstBreak).trim();
  if (!firstLine.startsWith(SKILL_SELECTION_ENVELOPE_PREFIX)) return rawQuery;
  try {
    const header = JSON.parse(firstLine.slice(SKILL_SELECTION_ENVELOPE_PREFIX.length)) as Record<string, unknown>;
    if (Array.isArray(header.execution)) header.execution = [skill, ...header.execution.filter((name) => name !== skill)];
    header.workflow = skill;
    return `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify(header)}${rawQuery.slice(firstBreak)}`;
  } catch {
    return rawQuery;
  }
}

export function parseSkillSelectionEnvelope(rawQuery: string): SkillSelectionEnvelope {
  const firstBreak = rawQuery.indexOf("\n");
  if (firstBreak < 0) {
    return {
      query: rawQuery,
      automatic: true,
      manualSkills: [],
      domainAllowList: [],
      domainRestrictionActive: false,
      executionAllowList: [],
      executionRestrictionActive: false,
      modelRouted: false,
      workflowExecutionSkill:
        null
    };
  }

  const firstLine = rawQuery.slice(0, firstBreak).trim();
  if (!firstLine.startsWith(SKILL_SELECTION_ENVELOPE_PREFIX)) {
    return {
      query: rawQuery,
      automatic: true,
      manualSkills: [],
      domainAllowList: [],
      domainRestrictionActive: false,
      executionAllowList: [],
      executionRestrictionActive: false,
      modelRouted: false,
      workflowExecutionSkill:
        null
    };
  }

  const encoded = firstLine.slice(SKILL_SELECTION_ENVELOPE_PREFIX.length).trim();
  try {
    const parsed = JSON.parse(encoded) as Record<string, unknown>;
    const domainRestrictionActive =
      Object.prototype.hasOwnProperty.call(
        parsed,
        "domains"
      ) &&
      Array.isArray(
        parsed.domains
      );
    const executionRestrictionActive =
      Object.prototype.hasOwnProperty.call(
        parsed,
        "execution"
      ) &&
      Array.isArray(
        parsed.execution
      );
    return {
      query: rawQuery.slice(firstBreak + 1).trimStart(),
      automatic: parsed.auto !== false,
      manualSkills: safeManualSkillNames(parsed.manual),
      domainAllowList:
        safeDomainAllowList(parsed.domains),
      domainRestrictionActive,
      executionAllowList:
        safeExecutionAllowList(
          parsed.execution
        ),
      executionRestrictionActive,
      modelRouted:
        parsed.modelRouted ===
          true,
      workflowExecutionSkill:
        typeof parsed.workflow ===
          "string" &&
        /^[a-z0-9][a-z0-9._-]{1,159}$/i.test(
          parsed.workflow
        )
          ? parsed.workflow
          : null
    };
  } catch {
    return {
      query: rawQuery,
      automatic: true,
      manualSkills: [],
      domainAllowList: [],
      domainRestrictionActive: false,
      executionAllowList: [],
      executionRestrictionActive: false,
      modelRouted: false,
      workflowExecutionSkill:
        null
    };
  }
}

type ExplicitExecutionRule = {
  skill: string;
  patterns: RegExp[];
};

const EXPLICIT_EXECUTION_RULES: readonly ExplicitExecutionRule[] = [
  {
    skill: "pisma-procesowe-v3",
    patterns: [
      /\bpozew\b/,
      /\bapelacj[a-z]*\b/,
      /\bzazalen[a-z]*\b/,
      /\bodpowiedz na pozew\b/,
      /\bpismo procesow[a-z]*\b/,
      /\bpismo wielowatk[a-z]*\b/,
      /\bpismo przygotowawcz[a-z]*\b/,
      /\bskarga kasacyjn[a-z]*\b/
    ]
  },
  {
    skill: "pisma-proste-v2",
    patterns: [
      /\bsprzeciw od nakazu\b/,
      /\bklauzul[a-z]* wykonalnosci\b/,
      /\bprzywrocen[a-z]* terminu\b/,
      /\bwglad do akt\b/,
      /\bwniosek o uzasadnienie\b/,
      /\bwezwanie do zaplaty\b/,
      /\bostateczne wezwanie\b/
    ]
  },
  {
    skill: "analizator-umow-v1",
    patterns: [
      // A contract as the object of the work (to analyse, check, draft, sign), not
      // a contract the matter is about ("umowa o pracę", "umowa międzynarodowa"):
      // the stateful contract workflow otherwise stops a plain question with
      // CONTRACT_STATE_REQUIRED (benchmark 2026-10-08, scenarios-5000).
      /^(?=.*\b(?:umow|kontrakt|ugod|testament)[a-z]*\b)(?!.*\bumow[a-z]* miedzynarodow)(?=.*\b(?:przeanaliz|analiz|sprawdz|ocen|przejrz|zweryfik|napisz|napisac|przygotuj|przygotowac|sporzadz|zredaguj|stworz|utworz|opracuj|negocj|podpis|zapis|postanowien|paragraf|aneks|wzor|projekt|zmien|popraw|klauzul|ryzyk)[a-z]*\b)/,
      /\bowu\b/,
      /\bregulamin[a-z]*\b/,
      /\bklauzul[a-z]*\b/
    ]
  },
  {
    skill: "chronologia-sprawy-v1",
    patterns: [
      /\bchronologi[a-z]*\b/,
      /\bos czasu\b/,
      /\btimeline\b/,
      /\bkolejnosc zdarzen\b/
    ]
  },
  {
    skill: "raport-klienta-v1",
    patterns: [
      /\braport klient[a-z]*\b/,
      /\braport dla klient[a-z]*\b/,
      /\bpodsumowani[a-z]* dla klient[a-z]*\b/,
      /\bstatus dla klient[a-z]*\b/
    ]
  },
  {
    skill: "raport-sytuacyjny-v2",
    patterns: [
      /\braport sytuacyjn[a-z]*\b/,
      /\bwidok sytuacji\b/,
      /\bstatus sprawy z ryzykami\b/
    ]
  },
  {
    skill: "analiza-sadowa-v6",
    patterns: [
      /\banaliza sadow[a-z]*\b/,
      /\bjakie mam szanse\b/,
      /\banaliza pozycji\b/,
      /\bpismo przeciwnika\b/,
      /\bwyrok[a-z]*\b/,
      /\bnakaz zaplaty\b/
    ]
  },
  {
    skill: "orzeczenia-sadowe-v2",
    patterns: [
      /\bznajdz wyrok\b/,
      // A named ruling the user asks about, not one they have to analyse (router [5]: "o czym
      // mówi wyrok SN … sygn. SDI 9/12" ran the court-analysis pipeline, live test 2026-11-15).
      /^(?![\s\S]*\b(?:przeanaliz|analiz|ocen|przejrz|zalacz|w zalacz|ponizej)[a-z]*\b)[\s\S]*\b(?:o czym (?:mowi|jest|traktuje|orzekl)|co (?:orzekl|rozstrzygnal|stwierdzil))[a-z]*\b[\s\S]*\b(?:wyrok|orzeczen|uchwal|postanowien|sad|sn)[a-z]*\b/,
      /^(?![\s\S]*\b(?:przeanaliz|analiz|ocen|przejrz|zalacz|w zalacz|ponizej)[a-z]*\b)[\s\S]*\b(?:wyrok|orzeczen|uchwal|postanowien)[a-z]*\b[\s\S]{0,120}\bsygn(?:atur[a-z]*|\.|\b)/,
      /\bprecedens[a-z]*\b/,
      /\blinia orzecznicz[a-z]*\b/,
      /\bweryfikacj[a-z]* sygnatur[a-z]*\b/
    ]
  },
  {
    skill: "analizator-dowodow-v3",
    patterns: [
      // "Oceń moje dowody" chose the evidence skill only through the AUTO router,
      // so the turn ran LEGAL_QUERY_V1 while "Oceń moje faktury" ran EVIDENCE_ANALYSIS_V1.
      // Only an assessment of evidence: "dowód z orzeczenia" in a citation request is a quote.
      /\b(?:ocen|analiz|przeanaliz|sprawdz|przejrz|zbadaj|zweryfikuj)[a-z]*(?: [a-z]+){0,2} dowod(?:y|ow|ami)?\b/,
      /\bmaterial[a-z]* dowodow[a-z]*\b/,
      /\bsil[a-z]* dowodow[a-z]*\b/,
      /\bmail[a-z]*\b/,
      /\bsms[a-z]*\b/,
      /\bnagran[a-z]*\b/,
      /\bfaktur[a-z]*\b/,
      /\btermin[a-z]* procesow[a-z]*\b/,
      /\bkoszt[a-z]* sadow[a-z]*\b/,
      /\boplat[a-z]* komornicz[a-z]*\b/
    ]
  },
  {
    skill: "przesluchanie-swiadkow-v2-min90",
    patterns: [
      /\bswiadek\b/,
      /\bswiadk[a-z]*\b/,
      /\bbiegly\b/,
      /\bpytani[a-z]* do swiadk[a-z]*\b/,
      /\bcross examination\b/
    ]
  },
  {
    skill: "analizator-przepisow-v2",
    patterns: [
      /\bart\.?\s*\d+/,
      /\bprzeslank[a-z]*\b/,
      /\bwykladni[a-z]*\b/,
      /\bczy mnie dotyczy\b/,
      /\bzweryfikuj[a-z]* (?:te |ten )?przepis[a-z]*\b/
    ]
  },
  {
    // Only when the user calls it (user 2026-12-13): named, not inferred from "co mam zrobić".
    skill: "przewodnik-prawny-v2",
    patterns: [/\bprzewodnik[a-z]*\b/]
  }
];

// A letter, reply or filing to draft (normalized text, no diacritics).
const DRAFT_VERB = "(?:przygotuj|napisz|sporzadz|zredaguj|opracuj|stworz|utworz|wygeneruj|zrob|przygotowac|napisac|sporzadzic|zredagowac|opracowac|stworzyc|wygenerowac|chce zlozyc|chcialbym zlozyc|chcialabym zlozyc)[a-z]*";
const DRAFT_OBJECT =
  "(?:pism[a-z]*|odpowiedz[a-z]*|odpowiedzi|wniosek|wniosku|wnioski? (?:dowodow[a-z]*|o [a-z]+)|skarg[a-z]*|odwolan[a-z]*|zazalen[a-z]*|apelacj[a-z]*|pozew|pozwu|sprzeciw[a-z]*|zarzut[a-z]*|stanowisk[a-z]*|replik[a-z]*|duplik[a-z]*|zastrzezen[a-z]*|uwag[a-z]*|oswiadczen[a-z]*|zawiadomien[a-z]*|prywatny akt oskarzenia|kasacj[a-z]*|zazalenie)";
const DRAFTING: readonly RegExp[] = [
  new RegExp(`\\b${DRAFT_VERB}(?: [a-z]+){0,3} ${DRAFT_OBJECT}\\b`),
  /\b(?:odpowiedz|pismo|stanowisko|replik[a-z]*) do sadu\b/
];

const PLEADING_QUESTION_START = /^(?:czy|jak[a-z]*|ile|kiedy|kto|komu|co|gdzie|dlaczego|czemu|czym|jaki[a-z]*|ktor[a-z]*|od kiedy|do kiedy|w jakim|na jakiej) /;

function explicitExecutionSkillHints(
  query: string,
  candidates: readonly LexSkillRecord[]
): string[] {
  const normalized = normalize(query)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const available = new Set(
    candidates
      .filter(isExecutionSkill)
      .map((skill) => skill.name)
  );

  const matched = EXPLICIT_EXECUTION_RULES
    .filter(
      (rule) =>
        available.has(rule.skill) &&
        rule.patterns.some((pattern) =>
          pattern.test(normalized)
        )
    )
    .map((rule) => rule.skill);

  // A question naming a pleading ("Jaki jest termin na apelację?", "Co powinno zawierać pismo
  // przygotowawcze?") is a legal question, not a request to draft one: the name alone does not start
  // the pleading pipeline (user 2026-11-21: work without a letter must not default to it).
  const drafting = DRAFTING.some((pattern) => pattern.test(normalized));
  const question = /\?\s*$/u.test(query.trim()) || PLEADING_QUESTION_START.test(normalized);
  let resolved = question && !drafting ? matched.filter((skill) => skill !== "pisma-procesowe-v3") : matched;
  // Every letter or reply the user asks to draft runs the pleading path (pisma-procesowe-v3, with its
  // validation before the file), unless it is one of the simple letters pisma-proste-v2 names, or a
  // contract (user 2026-11-19: "Przygotuj odpowiedź do sądu … protokół … sprzeczności" ran the
  // evidence analysis, wrote the letter outside the pleading path, then started over at its first step).
  if (
    available.has("pisma-procesowe-v3") &&
    !resolved.includes("pisma-procesowe-v3") &&
    !resolved.includes("pisma-proste-v2") &&
    !resolved.includes("analizator-umow-v1") &&
    DRAFTING.some((pattern) => pattern.test(normalized))
  ) {
    resolved = ["pisma-procesowe-v3", ...resolved];
  }
  if (
    resolved.includes("pisma-procesowe-v3") &&
    resolved.includes("pisma-proste-v2")
  ) {
    resolved = resolved.filter(
      (skill) => skill !== "pisma-proste-v2"
    );
  }

  // A question about case law or about the law without a document of its own (legal-question-kind.ts):
  // the case-law or the statute skill, not the court-analysis pipeline the word "wyrok" starts, nor the
  // evidence or witness skill a word ("faktur", "świadka") picks (probe 2026-11-26).
  if (!drafting && caseLawQuestion(query)) {
    resolved = ["orzeczenia-sadowe-v2", ...resolved.filter((skill) => !["orzeczenia-sadowe-v2", "analiza-sadowa-v6", "analizator-dowodow-v3", "przesluchanie-swiadkow-v2-min90", "pisma-procesowe-v3"].includes(skill))];
  } else if (!drafting && (statuteQuestion(query) || offenceQuestion(query)) && !resolved.some((skill) => skill.startsWith("pisma-") || skill === "analizator-umow-v1")) {
    resolved = ["analizator-przepisow-v2", ...resolved.filter((skill) => !["analizator-przepisow-v2", "analiza-sadowa-v6", "analizator-dowodow-v3", "przesluchanie-swiadkow-v2-min90"].includes(skill))];
  }
  // A specific case-law research request (find/verify judgment,
  // jurisprudential line) must control the workflow instead of the
  // broader court-analysis rule that can also match the word "wyrok".
  if (
    resolved.includes("orzeczenia-sadowe-v2")
  ) {
    resolved = [
      "orzeczenia-sadowe-v2",
      ...resolved.filter(
        (skill) =>
          skill !== "orzeczenia-sadowe-v2" &&
          skill !== "analiza-sadowa-v6"
      )
    ];
  }

  return resolved;
}

function scoreSkill(
  queryTokens: Set<string>,
  name: string,
  description: string
): number {
  const nameTokens = tokens(name.replace(/^[a-z]{2}-\d{2}-/u, ""));
  const descriptionTokens = tokens(description);
  let score = 0;

  for (const token of queryTokens) {
    // A generic reference to a case does not request a specific workflow.
    if (token !== "sprawy" && nameTokens.has(token)) score += 8;
    if (descriptionTokens.has(token)) score += 2;
  }

  return score;
}

// Libraries (shared, the jurisdiction's content packs such as prawo-polskie-moduly-v1): read through
// paths and JUR: keys, never chosen for a session by their name or description.
function isLibrarySkill(skill: LexSkillRecord): boolean {
  return (
    skill.name === "shared" ||
    (typeof skill.frontmatter.type === "string" && skill.frontmatter.type.toLowerCase() === "library")
  );
}

/** The registry's executive skills (the ones a turn's workflow can run under). */
export function executionSkillNames(registry: LexSkillRegistry): string[] {
  return [...registry.skills.values()].filter(isExecutionSkill).map((skill) => skill.name);
}

function isExecutionSkill(skill: LexSkillRecord): boolean {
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

function isDomainSkill(skill: LexSkillRecord): boolean {
  return isDomainSkillName(skill.name);
}

function descriptionOf(skill: LexSkillRecord): string {
  return typeof skill.frontmatter.description === "string"
    ? skill.frontmatter.description
    : "";
}

function rankSkills(
  skills: LexSkillRecord[],
  queryTokens: Set<string>
): Array<{ skill: LexSkillRecord; score: number }> {
  return skills
    .map((skill) => ({
      skill,
      score: scoreSkill(
        queryTokens,
        skill.name,
        descriptionOf(skill)
      )
    }))
    .sort((left, right) =>
      right.score - left.score ||
      left.skill.name.localeCompare(right.skill.name, "pl")
    );
}

function referencedExecutionSkills(
  registry: LexSkillRegistry,
  sourceNames: readonly string[],
  candidates: readonly LexSkillRecord[]
): string[] {
  const executionCandidates = candidates.filter(isExecutionSkill);
  const referenced: string[] = [];

  for (const sourceName of sourceNames) {
    const source = registry.get(sourceName);
    if (!source) continue;
    const declared = source.frontmatter.dependencies?.requires ?? [];

    for (const target of executionCandidates) {
      if (target.name === sourceName) continue;
      // Delegation must be an explicit dependency declaration. Merely
      // mentioning another skill in prose is not authority to activate it.
      if (
        declared.includes(
          target.name
        )
      ) {
        referenced.push(
          target.name
        );
      }
    }
  }

  return [...new Set(referenced)];
}

export function resolveAdditionalSkills(
  registry: LexSkillRegistry,
  query: string,
  primarySkill: string,
  automatic: boolean,
  manualSkills: readonly string[],
  domainAllowList: readonly string[] = [],
  domainRestrictionActive =
    domainAllowList.length > 0,
  executionAllowList: readonly string[] = [],
  executionRestrictionActive = false,
  workflowExecutionSkillOverride:
    string | null = null
): ResolvedSkillSelection {
  // An empty allow-list means every domain stays available, so an older
  // client that does not send the field keeps today's behaviour exactly.
  const allowedDomains =
    domainRestrictionActive
      ? new Set(domainAllowList)
      : null;
  const domainAllowed = (name: string): boolean =>
    allowedDomains === null ||
    name === primarySkill ||
    allowedDomains.has(name);
  const allowedExecution =
    executionRestrictionActive
      ? new Set(executionAllowList)
      : null;
  const executionAllowed = (
    name: string
  ): boolean =>
    allowedExecution === null ||
    allowedExecution.has(name);
  const core = new Set<string>([
    "prawny-router-v3",
    activeJurisdictionPack(),
    primarySkill
  ]);

  const manual = [
    ...new Set(manualSkills)
  ].filter((name) => {
    if (
      core.has(name) ||
      name === "shared"
    ) {
      return false;
    }
    const skill =
      registry.get(name);
    if (!skill) {
      return false;
    }
    return (
      !isExecutionSkill(skill) ||
      executionAllowed(name)
    );
  });

  const selected = new Set<string>(manual);
  const executionSkills = new Set<string>();
  let workflowExecutionSkill: string | null = null;
  const promoteWorkflowExecutionSkill = (name: string) => {
    if (name === "pisma-procesowe-v3") {
      workflowExecutionSkill = name;
      return;
    }
    if (
      workflowExecutionSkill !== "pisma-procesowe-v3" &&
      name === "pisma-proste-v2"
    ) {
      workflowExecutionSkill = name;
      return;
    }
    if (workflowExecutionSkill === null) {
      workflowExecutionSkill = name;
    }
  };
  const domainSkills = new Set<string>([primarySkill]);
  let usedFallbackExecution = false;

  for (const name of manual) {
    const skill = registry.get(name);
    if (!skill) continue;
    if (isExecutionSkill(skill) || (!automatic && PINNED_WORKFLOW_SKILLS.has(name))) {
      executionSkills.add(name);
      promoteWorkflowExecutionSkill(name);
    }
    if (isDomainSkill(skill) && domainAllowed(name)) {
      domainSkills.add(name);
    }
  }

  if (automatic) {
    // The user's own words only: an answer full of "źródło", "weryfikacja" and "Dz.U." added
    // audyt-systemu-v4 to a question on interest, and the changed set of skills rewrote the
    // cached instructions (live chat 2026-12-22).
    const queryTokens = tokens(threadUserText(query));
    // A stateful workflow is the current request's choice. Earlier turns,
    // above all the assistant's own replies, must not start one: a reply
    // about sources and dates would otherwise pin CHRONOLOGY_V1 on an
    // unrelated statute question.
    const currentTurn =
      latestUserTurn(query);
    const executionTokens =
      tokens(currentTurn);
    const candidates = [...registry.skills.values()]
      .filter(
        (skill) =>
          !core.has(skill.name) &&
          !isLibrarySkill(skill)
      );
    const executionCandidates =
      candidates.filter(
        (skill) =>
          isExecutionSkill(skill) &&
          executionAllowed(
            skill.name
          )
      );

    const rankedExecution = rankSkills(
      executionCandidates,
      executionTokens
    );
    const explicitExecution =
      explicitExecutionSkillHints(
        currentTurn,
        executionCandidates
      );

    for (const name of explicitExecution) {
      if (executionSkills.size >= 4) break;
      executionSkills.add(name);
      selected.add(name);
      promoteWorkflowExecutionSkill(name);
    }

    const matchingExecution =
      explicitExecution.length > 0
        ? []
        : rankedExecution
            .filter(
              (item) =>
                item.score >= 4 &&
                !executionSkills.has(
                  item.skill.name
                )
            )
            .slice(
              0,
              Math.max(
                0,
                4 -
                  executionSkills.size
              )
            );

    if (
      explicitExecution.length === 0 &&
      matchingExecution.length === 0 &&
      executionSkills.size === 0
    ) {
      // No executive skill named: none. przewodnik-prawny-v2, once the fallback here, only when the
      // user calls it (user 2026-12-13).
    } else {
      for (const item of matchingExecution) {
        executionSkills.add(item.skill.name);
        selected.add(item.skill.name);
        if (workflowExecutionSkill === null) {
          promoteWorkflowExecutionSkill(item.skill.name);
        }
      }
    }

    const delegatedExecution =
      usedFallbackExecution
        ? []
        : referencedExecutionSkills(
            registry,
            [
              ...executionSkills
            ],
            executionCandidates
          );
    for (const name of delegatedExecution) {
      if (executionSkills.size >= 6) break;
      executionSkills.add(name);
      selected.add(name);
    }

    // The domains of the chat's hint (prawo-polskie-v2: routing błyskawiczny, the
    // criminal qualifier, a foreign element); the skills' descriptions only when no
    // phrase names a domain, so a document and a chat answer of one case share them.
    const flashRows = parseFlashRouting(
      registry.get(activeJurisdictionPack())?.body ?? ""
    );
    // A correction of the letter adds no domain of its own: the message it corrects names it.
    const matterTurn = amendsDocument(currentTurn) ? earlierUserTurns(query).find((earlier, index, all) => index === all.length - 1 || !amendsDocument(earlier)) ?? currentTurn : currentTurn;
    const flashRanked = flashRows.length ? rankDomains(registry, flashRows, matterTurn) : [];
    // An instruction to an execution skill ("przygotuj plik, pozwu nie podpisuje pełnomocnik") shares words with rows
    // of the act maps (accounting, poaching): those name no second matter of the work (two suits, 2027-01-01).
    const flashDomains = flashRanked
      .filter((domain) => !executionSkills.size || domain.strong || !domain.matched.every((phrase) => phrase.startsWith("mapa aktów:")))
      .map((domain) => domain.skill);
    const rankedDomains = flashRanked.length
      ? flashDomains
          .filter((name) => name !== primarySkill && domainAllowed(name))
          .slice(0, 3)
      : rankSkills(
          candidates.filter(
            (skill) =>
              isDomainSkill(skill) &&
              domainAllowed(skill.name)
          ),
          queryTokens
        )
          .filter((item) => item.score >= 4)
          .slice(0, 3)
          .map((item) => item.skill.name);

    for (const name of rankedDomains) {
      domainSkills.add(name);
      selected.add(name);
    }

    const rankedAuxiliary = rankSkills(
      candidates.filter(
        (skill) =>
          !isExecutionSkill(skill) &&
          !isDomainSkill(skill)
      ),
      queryTokens
    )
      .filter((item) => item.score >= 4)
      .slice(0, 4);

    for (const item of rankedAuxiliary) {
      selected.add(item.skill.name);
    }
  }

  const additionalSkills = [...selected].slice(0, 12);
  const retained = new Set(additionalSkills);

  if (
    workflowExecutionSkillOverride &&
    executionSkills.has(
      workflowExecutionSkillOverride
    ) &&
    retained.has(
      workflowExecutionSkillOverride
    )
  ) {
    workflowExecutionSkill =
      workflowExecutionSkillOverride;
  }

  return {
    additionalSkills,
    loadedSkills: [
      "prawny-router-v3",
      "shared",
      activeJurisdictionPack(),
      primarySkill,
      ...additionalSkills
    ].filter(Boolean),
    executionSkills: [...executionSkills].filter((name) => retained.has(name)),
    workflowExecutionSkill:
      workflowExecutionSkill && retained.has(workflowExecutionSkill)
        ? workflowExecutionSkill
        : null,
    domainSkills: [...domainSkills].filter(
      (name) => name === primarySkill || retained.has(name)
    )
  };
}
