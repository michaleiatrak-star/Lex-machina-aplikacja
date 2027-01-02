/**
 * The two largest skills: what their own text tells the model to read at a step and the application did not send
 * (measured 2026-12-27 against the request of every step). A regulation, a resolution, a proxy or a privacy policy was
 * written without its generator and without its law; a pleading was planned without the admissibility gate and checked
 * without the modules of W3.4 that the skill reads "zawsze". All of it goes with the step, after the cached prefix.
 */
import type { ContractCheckpoint, ContractWorkflowMode } from "./contract-analysis-state.js";
import type { ProcessPleadingCheckpoint } from "./process-pleading-state.js";

type StepFile = { resource: string };

// ---------------------------------------------------------------------------------------------- analizator-umow-v1

export type ContractDocumentKind = "HR" | "PRIVACY" | "AI_POLICY" | "FOUNDING" | "RESOLUTION" | "PROXY" | "TERMS" | "NOTICE" | "CONTRACT";

// Of two at the same place the first listed: "umowa spółki" is a founding document, "regulamin pracy" a workplace one.
const KINDS: ReadonlyArray<[ContractDocumentKind, RegExp]> = [
  ["AI_POLICY", /(?<!\p{L})polityk\p{L}*\s+(?:\p{L}+\s+){0,3}(?:AI|SI|sztuczn\p{L}*\s+inteligencj\p{L}*)(?!\p{L})/iu],
  ["PRIVACY", /(?<!\p{L})(?:polityk\p{L}*\s+(?:prywatno|cookie|ochrony\s+danych)|klauzul\p{L}*\s+(?:informacyjn|rodo(?!\p{L}))|obowiąz\p{L}*\s+informacyjn)/iu],
  ["HR", /(?<!\p{L})(?:regulamin\p{L}*\s+(?:\p{L}+\s+)?(?:pracy|wynagradzani|premi|ZFŚS|zakładowego\s+funduszu|monitoringu)|ZFŚS)/iu],
  ["FOUNDING", /(?<!\p{L})(?:statut|umow\p{L}*\s+(?:założycielsk\p{L}*\s+)?spółki|akt\p{L}*\s+założycielsk|umow\p{L}*\s+(?:między\s+)?(?:wspólnik|akcjonariusz|założyciel)|founders|regulamin\p{L}*\s+(?:zarządu|rady\s+(?:nadzorcz|dyrektor)|walnego|zgromadzeni))/iu],
  ["RESOLUTION", /(?<!\p{L})(?:uchwał|protok[oó]ł\p{L}*\s+(?:z\s+)?(?:\p{L}+\s+)?(?:zgromadzeni|walnego|posiedzeni|zarządu))/iu],
  ["PROXY", /(?<!\p{L})(?:pełnomocnictw|prokur(?:a|ę|y|ent\p{L}*|ze)(?!\p{L}))/iu],
  ["TERMS", /(?<!\p{L})(?:regulamin|OWU(?!\p{L})|ogóln\p{L}*\s+warunk)/iu],
  ["NOTICE", /(?<!\p{L})wypowiedzeni/iu],
  ["CONTRACT", /(?<!\p{L})(?:umow|umów|kontrakt|porozumieni|ugod|aneks|NDA(?!\p{L}))/iu]
];
const WRITING_VERB = /(?<!\p{L})(?:napisz|przygotuj|sporządź|wygeneruj|opracuj|stwórz|zredaguj|przeredaguj|popraw|skoryguj|nanieś|uzupełnij|zaproponuj)\p{L}*/iu;

/** The document the user asks to write or correct: the first one named after the verb, else the first one named. */
export function contractDocumentKind(request: string): ContractDocumentKind | null {
  const first = (text: string): ContractDocumentKind | null => {
    let found: { kind: ContractDocumentKind; at: number } | null = null;
    for (const [kind, pattern] of KINDS) {
      const at = text.search(pattern);
      if (at >= 0 && (!found || at < found.at)) found = { kind, at };
    }
    return found?.kind ?? null;
  };
  const verb = WRITING_VERB.exec(request);
  return (verb ? first(request.slice(verb.index)) : null) ?? first(request);
}

const own = (file: string) => `analizator-umow-v1/${file}`;
const CORPORATE = own("workflows/generator-dokumentow-korporacyjnych.md");
const HR_PRIVACY = own("workflows/generator-dokumentow-hr-rodo.md");
const ESSENTIALS = "JUR:umowy-essentialia-regulaminy-i-korporacyjne";
// "GENEROWANIE DOKUMENTÓW — routing" of SKILL.md: the workflow and "essentialia z".
const GENERATORS: Readonly<Record<ContractDocumentKind, { workflow?: string; law: readonly StepFile[] }>> = {
  CONTRACT: { workflow: own("workflows/generator-umowy.md"), law: [] },
  TERMS: { workflow: own("workflows/generator-regulaminu.md"), law: [{ resource: ESSENTIALS }, { resource: "JUR:umowy-shared-abusive-clauses" }] },
  FOUNDING: { workflow: CORPORATE, law: [{ resource: "JUR:umowy-fa-founders-dokumenty-zalozycielskie" }] },
  RESOLUTION: { workflow: CORPORATE, law: [{ resource: ESSENTIALS }] },
  PROXY: { workflow: CORPORATE, law: [{ resource: ESSENTIALS }] },
  HR: { workflow: HR_PRIVACY, law: [{ resource: "JUR:umowy-j21-rodo-archiwizacja-regulaminy" }] },
  PRIVACY: { workflow: HR_PRIVACY, law: [{ resource: "JUR:umowy-j21-rodo-archiwizacja-regulaminy" }] },
  AI_POLICY: { workflow: HR_PRIVACY, law: [{ resource: own("references/generator/doktryna-uzupelnienie.md") }] },
  // A notice of termination has no generator in the skill.
  NOTICE: { law: [] }
};

const PASSAGE = /(?<!\p{L})(?:§\s*\d|paragraf|ust(?:ęp\p{L}*|\.)\s*\d|punkt\p{L}*|pkt|klauzul(?!\p{L}*\s+informacyjn)|zapis(?!\p{L}*\s+umow)|fragment|postanowieni)/iu;
const WHOLE = /(?<!\p{L})(?:(?:cał|pełn)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:umow|umów|tekst|kontrakt|porozumieni|dokument|regulamin|statut|polityk)|(?:popraw|skoryguj|korekt|zredaguj|przeredaguj)\p{L}*\s+(?:(?!fragment|klauzul|zapis|punkt|paragraf|postanowieni)\p{L}+\s+){0,2}(?:umow|umów|kontrakt|porozumieni|regulamin|statut|polityk))/iu;
const USER_CONTENT = /(?<!\p{L})(?:platform|marketplace|forum|treści\s+użytkowni|UGC|opini\p{L}*\s+użytkowni)/iu;
const TRIAGE = /(?<!\p{L})(?:(?:czy\s+)?(?:mogę|możemy|można|powin\p{L}*)\s+(?:\p{L}+\s+){0,2}podpisa|szybk\p{L}*\s+(?:rzut|ocen|przegląd)|triage)/iu;
const OPPONENT_VIEW = /(?<!\p{L})(?:ocen\p{L}*\s+drugiej\s+strony|(?:co|jak)\s+(?:\p{L}+\s+){0,3}(?:mo(?:że|gą|gł\p{L}*)\s+)?(?:zarzuc|podważ|zakwestion)|devil|adwokat\p{L}*\s+diabła|red\s+team|z\s+perspektywy\s+(?:drugiej\s+strony|kontrahent|przeciwnik))/iu;
// Ready terms of service read as their attackers will (workflows/atak-na-regulamin.md), not one opponent's view.
const TERMS_ATTACK = /(?<!\p{L})(?:(?:za)?atak\p{L}*|obron[iy]\p{L}*|UOKiK|urz[ąa]d\p{L}*\s+(?:ochrony\s+konkurencji|może|mógł)|przed\s+publikacj|polityk\p{L}*\s+prywatności)/iu;
const termsText = (request: string, document: string): boolean => contractDocumentKind(request) === "TERMS" || /^\s*(?:#+\s*|\*\*)?(?:regulamin|ogólne\s+warunki)(?!\p{L})/iu.test(document);
const CROSS_REFERENCES = /(?<!\p{L})(?:odesłani|odwołani\p{L}*\s+wewnętrzn|spójnoś)/iu;
// workflows/weryfikacja-spojnosci-odeslan.md: over 15 § or over 10 cross-references.
const manyReferences = (document: string): boolean => (document.match(/^\s*(?:\*\*|#+\s*)?§\s*\d+/gmu)?.length ?? 0) > 15 || (document.match(/(?<!^\s*)(?:w|z|o|na\s+podstawie|zgodnie\s+z)\s+§\s*\d/giu)?.length ?? 0) > 10;

/** The skill's workflows, rules of drafting and law for this step, the workflow first. */
export function contractWorkflowResources(mode: ContractWorkflowMode, checkpoint: ContractCheckpoint, request: string, document = ""): StepFile[] {
  if (mode === "ANALYSIS") {
    if (checkpoint === "AU-F0" && TRIAGE.test(request)) return [{ resource: own("workflows/triage-szybki.md") }];
    if (checkpoint === "AU-D")
      return [
        ...(termsText(request, document) && (TERMS_ATTACK.test(request) || OPPONENT_VIEW.test(request))
          ? [{ resource: own("workflows/atak-na-regulamin.md") }, { resource: "JUR:umowy-atak-na-regulamin-podstawy" }]
          : OPPONENT_VIEW.test(request)
            ? [{ resource: own("workflows/ocena-drugiej-strony.md") }]
            : []),
        ...(CROSS_REFERENCES.test(request) || manyReferences(document) ? [{ resource: own("workflows/weryfikacja-spojnosci-odeslan.md") }] : [])
      ];
    return [];
  }
  const kind = contractDocumentKind(request) ?? "CONTRACT";
  const generator = GENERATORS[kind];
  // The generator's first steps are the interview and the outline: the checkpoint before the text reads it too.
  if (checkpoint === "AU-GENCORE") return mode === "DRAFT" && generator.workflow ? [{ resource: generator.workflow }, ...generator.law] : [];
  if (checkpoint === "AU-HYBRID") return CROSS_REFERENCES.test(request) || manyReferences(document) ? [{ resource: own("workflows/weryfikacja-spojnosci-odeslan.md") }] : [];
  if (checkpoint !== "AU-GENBUILD" || !generator.workflow) return [];
  // A supplement is "TRYB 4" of the one-passage workflow.
  const workflow = mode === "DRAFT" ? generator.workflow : own(`workflows/${mode === "SUPPLEMENT" || (PASSAGE.test(request) && !WHOLE.test(request)) ? "popraw-fragment" : "korekta-umowy"}.md`);
  return [
    { resource: workflow },
    { resource: own("references/generator/style-format-generowania.md") },
    { resource: own("references/mod-shared-zlote-reguly.md") },
    ...(mode === "DRAFT" || workflow.endsWith("popraw-fragment.md") ? [{ resource: own("references/generator/boilerplate-strukturalne.md") }] : []),
    ...(kind === "CONTRACT" ? [{ resource: own("references/mod-shared-fallback-library.md") }] : []),
    ...(mode === "DRAFT" && (kind === "CONTRACT" || kind === "TERMS" || kind === "HR") ? [{ resource: "shared/MOD-DLUGIE-PISMO.md" }] : []),
    ...generator.law,
    ...(kind === "TERMS" && USER_CONTENT.test(`${request}\n${document}`) ? [{ resource: own("references/generator/doktryna-uzupelnienie.md") }] : [])
  ];
}

// "wczytuj AUTOMATYCZNIE gdy …": named without a path, so the module map read no line of it, or read it as one of the
// conditional modules that the budget cuts in a contract of many subjects.
const CONTRACT_AUTOMATIC: ReadonlyArray<{ resource: string; why: string; matter: RegExp }> = [
  {
    resource: "JUR:umowy-shared-orzecznictwo-umow",
    why: "kara umowna, odpowiedzialność, wypowiedzenie, siła wyższa, SLA, IP albo RODO",
    matter: /(?<!\p{L})(?:kar\p{L}*\s+umown|odpowiedzialnoś|wypowiedz|sił\p{L}*\s+wyższ|SLA(?!\p{L})|praw\p{L}*\s+autorsk|licencj|RODO(?!\p{L})|dan\p{L}*\s+osobow)/iu
  },
  { resource: own("references/mod-shared-economic.md"), why: "procent, kwota albo skutek finansowy w klauzuli", matter: /\d\s*%|\d\s*(?:zł|PLN|EUR|USD|euro)(?!\p{L})|(?<!\p{L})(?:procent|promil)/iu },
  {
    resource: "JUR:umowy-shared-abusive-clauses",
    why: "regulamin, OWU albo umowa z konsumentem",
    matter: /(?<!\p{L})(?:regulamin\p{L}*\s+(?:sklepu|serwisu|platformy|usług|świadczenia|aplikacji|internetow|promocji)|OWU(?!\p{L})|ogóln\p{L}*\s+warunk|konsument|B2C|SaaS|marketplace|e-commerce)/iu
  },
  { resource: own("references/mod-shared-missing-clause.md"), why: "pełny raport albo pytanie, czego brakuje", matter: /(?<!\p{L})(?:pełn\p{L}*\s+raport|czego\s+(?:\p{L}+\s+){0,2}brak|brakując\p{L}*\s+(?:klauzul|postanowie))/iu }
];

/** The modules a contract's words call for, required whatever the budget of the conditional ones. */
export function contractAutomaticModules(text: string): Array<{ resource: string; condition: string; heading: string; stage: null; always: false; why: string }> {
  return CONTRACT_AUTOMATIC.filter((item) => item.matter.test(text)).map((item) => ({
    resource: item.resource,
    condition: `OBOWIĄZKOWE gdy ${item.why}`,
    heading: "WCZYTUJ AUTOMATYCZNIE",
    stage: null,
    always: false as const,
    why: `warunek: ${item.why}`
  }));
}

// ---------------------------------------------------------------------------------------------- pisma-procesowe-v3

export type PleadingFacts = {
  /** The user's words. */
  request: string;
  /** The request and the head of the case documents. */
  text: string;
  /** Documents of the case. */
  documents: number;
  /** The opponent's pleading to answer is among them. */
  opponentPleading: boolean;
};
type PleadingItem = string | { resource: string; when: (facts: PleadingFacts) => boolean };

const module = (file: string) => `pisma-procesowe-v3/modules/${file}.md`;
const engine = (file: string) => `pisma-procesowe-v3/references/engines/${file}.md`;
const APPEAL = /(?<!\p{L})(?:apelacj|zażaleni|skarg\p{L}*\s+kasacyjn|kasacj)/iu;
const ANSWER = /(?<!\p{L})(?:odpowied\p{L}*\s+na\s+(?:\p{L}+\s+){0,2}(?:poz[we]|apelacj|skarg|pism|zażaleni|zarzut)|ripost|replik|sprzeciw\p{L}*\s+od|zarzut\p{L}*\s+od\s+nakazu)/iu;
const STATEMENT_OF_CLAIM = /(?<!\p{L})(?:poz[we]w?\p{L}*|powództw)/iu;
const ADMINISTRATIVE = /(?<!\p{L})(?:WSA|NSA|KPA|PPSA|SKO)(?!\p{L})|(?<!\p{L})(?:skarg\p{L}*\s+na\s+(?:decyzj|bezczynnoś|przewlekł|postanowieni)|odwołani\p{L}*\s+od\s+decyzj|sąd\p{L}*\s+administracyjn|organ\p{L}*\s+administracj)/iu;
const PROSECUTION = /(?<!\p{L})(?:prokurat|śledztw|dochodzeni|umorzeni\p{L}*\s+postępowani|subsydiarn)/iu;
const INSTITUTION = /(?<!\p{L})(?:rzecznik\p{L}*\s+(?:praw|finansow|małych)|prokurator\p{L}*\s+generaln|RPO(?!\p{L})|RPD(?!\p{L}))/iu;
const VARIANTS = /(?<!\p{L})(?:wariant|ewentualn|alternatywn|opcj|strategi)/iu;
const CONTRADICTIONS = /(?<!\p{L})sprzecznoś\p{L}*\s+(?:\p{L}+\s+){0,4}(?:pism|przeciwnik|stanowisk|twierdze)/iu;
const TIMING = /(?<!\p{L})(?:termin\p{L}*\s+rozpraw|najbliższ\p{L}*\s+rozpraw|przed\s+rozpraw|prekluzj|spóźnion)/iu;
const DOCTRINE = /(?<!\p{L})(?:komentarz\p{L}*\s+(?:do|pod)|literatur|doktryn|glos(?:a|y|ę|ie)(?!\p{L}))/iu;
const EXPERT = /(?<!\p{L})biegł(?:y|ego|emu|ym|ych|ymi)(?!\p{L})/iu;
const says = (pattern: RegExp) => (facts: PleadingFacts) => pattern.test(facts.request);
const answers = (facts: PleadingFacts) => facts.opponentPleading || ANSWER.test(facts.request);
const appealOfJudgment = (facts: PleadingFacts) => /(?<!\p{L})(?:apelacj|skarg\p{L}*\s+kasacyjn)/iu.test(facts.request) && !ANSWER.test(facts.request);

// MODUŁY-MAPA, "ENGINES SPECJALISTYCZNE": W1/W2 or W2.1. They came with W1 and not with the step that writes the text.
const WRITING_ENGINES: readonly PleadingItem[] = [
  engine("pleading-engine-v8"),
  { resource: engine("appellate-engine-v8"), when: says(APPEAL) },
  { resource: engine("rebuttal-drafting-engine-v9"), when: answers },
  { resource: engine("prosecution-complaint-engine-v8"), when: (facts) => APPEAL.test(facts.request) && PROSECUTION.test(facts.text) },
  { resource: engine("admin-pleading-engine-v8"), when: says(ADMINISTRATIVE) }
];

const PLEADING: Partial<Record<ProcessPleadingCheckpoint, readonly PleadingItem[]>> = {
  "CP-1a": [
    // W1.1: "Dopuszczalność przed meritum", "Zakres i statusy"; "Gdy brak danych".
    "shared/MOD-DOPUSZCZALNOSC-GATE.md",
    "shared/MOD-SLOWNIK-STATUSOW.md",
    "shared/INTAKE-GAP.md",
    { resource: "shared/MOD-WNIOSEK-INSTYTUCJONALNY.md", when: says(INSTITUTION) },
    ...WRITING_ENGINES,
    engine("theory-of-case-engine"),
    { resource: engine("opponent-pleading-attack-engine-v9"), when: answers },
    { resource: "pisma-procesowe-v3/references/checklists/opponent-pleading-audit-checklist-v9.md", when: answers },
    // "ENGINES V10": an appeal from an unfavourable judgment, or the opponent's contradictions as the argument.
    ...["contradiction-intelligence", "self-destructive-admissions", "timeline-conflict", "cross-pleading-consistency", "strategic-theory-collapse", "judicial-credibility-simulation"].map((name) => ({
      resource: engine(`${name}-engine-v10`),
      when: (facts: PleadingFacts) => appealOfJudgment(facts) || CONTRADICTIONS.test(facts.request)
    }))
  ],
  "CP-1b": [{ resource: "shared/MOD-WARIANTY-POZWU.md", when: says(VARIANTS) }],
  "CP-ATAK": [
    ...WRITING_ENGINES,
    "shared/MOD-DLUGIE-PISMO.md",
    { resource: module("MOD-DOWODY"), when: (facts) => facts.documents > 0 || /(?<!\p{L})dow[oó]d/iu.test(facts.request) },
    { resource: module("MOD-OBAL"), when: answers },
    { resource: module("MOD-ADMIN"), when: says(ADMINISTRATIVE) },
    { resource: module("MOD-DOKTRYNA"), when: says(DOCTRINE) },
    { resource: "shared/MOD-TIMING.md", when: says(TIMING) },
    { resource: "shared/MOD-INTRO.md", when: (facts) => STATEMENT_OF_CLAIM.test(facts.request) || appealOfJudgment(facts) },
    { resource: "pisma-procesowe-v3/references/templates/odpowiedz-na-pozew-expert-template.md", when: says(/(?<!\p{L})odpowied\p{L}*\s+na\s+(?:\p{L}+\s+)?poz[we]/iu) },
    { resource: "pisma-procesowe-v3/references/templates/pozew-expert-template.md", when: (facts) => STATEMENT_OF_CLAIM.test(facts.request) && !answers(facts) }
  ],
  // W3-WERYFIKACJA W3.2 (GRAD) and W3.4: "wczytaj zawsze przed blokami", blocks C, D, E, F, G, I, J.
  "CP-QUALITY": [
    "JUR:tryby-procesowe",
    "JUR:wymogi-formalne-pism",
    "JUR:braki-formalne",
    "shared/WARUNKI-SKUTECZNOSCI.md",
    "shared/RISK-ASSESSMENT.md",
    "shared/QUALITY-CHECK.md",
    "shared/MOD-KONCENTRACJA.md",
    "JUR:liczenie-terminow",
    "JUR:prekluzja-dowodowa",
    "shared/ROSZCZENIA.md",
    "shared/DOWODY-METODOLOGIA.md",
    "shared/ISAP-AUDIT-PROTOCOL.md",
    { resource: "shared/EXPERT-OPINION-AUDIT.md", when: (facts) => EXPERT.test(facts.text) },
    "JUR:orzecznictwo-hierarchia",
    "JUR:format-cytowania",
    "shared/FACT-SOURCE-LOCK.md",
    "shared/LEGAL-STATUS-LOCK.md",
    "shared/WERYFIKACJA-SLAD.md"
  ],
  // W3.6a: the court's simulation feeds the audit's category; W3.5: the formal validator with HYBRID-VALIDATION.
  "CP-AUDYT": [engine("court-simulation-engine"), "pisma-procesowe-v3/references/checklists/formal-validator.md"]
};

/**
 * How much of a step's files these may bring it to: a window of 200 000 tokens already holds the skill's prefix (about
 * 110 000), so there the last of them stay for the model to read; a larger window takes them all.
 */
export const extraFilesCeiling = (contextTokens: number | undefined): number => ((contextTokens ?? 200_000) > 250_000 ? Number.POSITIVE_INFINITY : 170_000);

/** The files the pleading skill reads at this checkpoint beside the ones it is named after. */
export function pleadingStepResources(checkpoint: ProcessPleadingCheckpoint, facts: PleadingFacts): string[] {
  return [...new Set((PLEADING[checkpoint] ?? []).flatMap((item) => (typeof item === "string" ? [item] : item.when(facts) ? [item.resource] : [])))];
}

/** Every resource named here, for the test that each exists. */
export function declaredLargeSkillResources(): Array<{ skill: string; resource: string }> {
  const contract = [
    ...Object.values(GENERATORS).flatMap((item) => [...(item.workflow ? [{ resource: item.workflow }] : []), ...item.law]),
    ...CONTRACT_AUTOMATIC.map((item) => ({ resource: item.resource })),
    ...(["DRAFT", "REDACTION"] as const).flatMap((mode) => contractWorkflowResources(mode, "AU-GENBUILD", "Popraw § 5 umowy platformy")),
    ...["triage-szybki", "ocena-drugiej-strony", "atak-na-regulamin", "weryfikacja-spojnosci-odeslan", "korekta-umowy"].map((name) => ({ resource: own(`workflows/${name}.md`) }))
  ];
  return [
    ...contract.map((item) => ({ skill: "analizator-umow-v1", ...item })),
    ...Object.values(PLEADING).flatMap((items) => items.map((item) => ({ skill: "pisma-procesowe-v3", resource: typeof item === "string" ? item : item.resource })))
  ];
}
