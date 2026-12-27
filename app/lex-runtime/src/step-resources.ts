/**
 * What each executive path's SKILL.md tells the model to read and the application did not send (measured
 * 2026-12-27 against the request of every step: the evidence analysis got the same modules in all eleven
 * steps and none of the seventeen its router adds; the check of an attributed thesis, the report's final
 * validation, the causal graph never reached the model). As CHECKPOINT_RESOURCES for a pleading: a step gets
 * its own files after the cached prefix; what a path without steps always reads goes into the prefix.
 */
import fs from "node:fs";
import type { LexSkillRegistry } from "./registry.js";
import type { ChronologyCheckpoint } from "./chronology-state.js";
import type { GuideStep } from "./guide-session-state.js";
import { lawSection } from "./law-sections.js";
import { COURT_ANALYSIS_CHECKPOINTS, type CourtAnalysisCheckpoint } from "./court-analysis-state.js";
import { ORDERED_CASE_WORKFLOW_SEQUENCES, type OrderedCaseWorkflowId } from "./ordered-case-workflow-state.js";
import { PROCESS_PLEADING_CHECKPOINTS, type ProcessPleadingCheckpoint } from "./process-pleading-state.js";
import { moduleMap, triggeredModules } from "./skill-module-map.js";
import type { StepFindings } from "./workflow-findings.js";

export type StepFacts = {
  /** The user's words and the head of the case documents. */
  text: string;
  /** Documents of the case in this request. */
  documents: number;
  findings?: StepFindings | undefined;
};
type Item = string | { resource: string; when: (facts: StepFacts) => boolean };

// "Integracja z kancelaryjnym jądrem shared" of the skills: about a thousand characters each.
const INTEGRATION = [
  "shared/RISK-ASSESSMENT.md",
  "JUR:liczenie-terminow",
  "shared/DOWODY-METODOLOGIA.md",
  "JUR:prekluzja-dowodowa",
  "JUR:tryby-procesowe",
  "shared/STRATEGIA-PROCESOWA.md",
  "shared/QUALITY-CHECK.md"
] as const;

const said = (facts: StepFacts): string => [facts.text, ...Object.values(facts.findings ?? {}).map((item) => item?.text ?? "")].join("\n");
// chronologia-sprawy-v1 KROK A5a: damage, harm, effect, liability, or the question what follows from what.
const CAUSAL = /(?<!\p{L})(?:szkod|krzywd|odszkodowa|zadośćuczyni|odpowiedzialnoś|wypad(?:ek|k)|przyczyn|spowodowa|wskutek|skutek|co\s+z\s+czego|co\s+jeśli|graf)/iu;
const THREADS = /(?<![\p{L}\d])W2(?!\d)/u;
const MANY = 10;

const CHRONOLOGY: Partial<Record<ChronologyCheckpoint, readonly Item[]>> = {
  CHRONOLOGY_REPORT_COMPLETE: [{ resource: "shared/MOD-GRAF-PRZYCZYNOWY.md", when: (facts) => CAUSAL.test(facts.text) || THREADS.test(said(facts)) }]
};

const own = (file: string) => `analiza-sadowa-v6/references/${file}`;
const COURT: Partial<Record<CourtAnalysisCheckpoint, readonly Item[]>> = {
  PASS_I_ISOLATION_CLEAN: [{ resource: own("PRZEBIEG-1-ekstrakcja.md"), when: (facts) => facts.documents >= MANY }],
  PASS_II_SOURCES_VERIFIED: [own("orzecznictwo.md"), "JUR:analiza-koszty-terminy", { resource: own("PRZEBIEG-2-strukturalna.md"), when: (facts) => facts.documents >= MANY }],
  FIRST_VERIFICATION_COMPLETE: [
    own("engines/adversarial-litigation-analysis-v9.md"),
    own("engines/contradiction-case-analysis-v10.md"),
    { resource: own("PRZEBIEG-3-predykcja.md"), when: (facts) => facts.documents >= MANY }
  ],
  FINAL_REPORT_PRESENTED: [...INTEGRATION]
};

const witness = (file: string) => `przesluchanie-swiadkow-v2-min90/references/${file}`;
const V10 = ["contradiction-intelligence", "self-destructive-admissions", "timeline-conflict", "cross-pleading-consistency", "strategic-theory-collapse", "judicial-credibility-simulation"].map(
  (name) => `pisma-procesowe-v3/references/engines/${name}-engine-v10.md`
);
const evidence = (file: string) => `analizator-dowodow-v3/${file}`;

/** The router's answer (KROK 2) to one of its questions, or null when the report does not give it. */
export function routerAnswer(report: string, question: string): boolean | null {
  const at = new RegExp(`(?<![\\p{L}\\d])${question}(?![\\p{L}\\d])([^\\n]*(?:\\n(?!\\s*(?:[-*|]\\s*)*(?:\\*\\*)?[A-F]\\d)[^\\n]*)?)`, "gu");
  for (const match of report.matchAll(at)) {
    const answer = /(?<!\p{L})(TAK|NIE)(?!\p{L})/u.exec(match[1]!)?.[1];
    if (answer) return answer === "TAK";
  }
  return null;
}

// KROK 3: "Wczytaj moduły jeden po drugim w kolejności: MX → MD1 → MP0 → …".
const MODULE_ORDER = ["MX", "MD1", "MP0", "MP1", "MD2", "MD3a", "MD3b", "MD3c", "MP2", "MP3", "MD4", "MP4", "MP5", "MD5", "MP8", "MP10", "MP11", "MP12", "MP13", "MP6", "MD6", "MP7", "MD", "MP9"];

/** The modules the evidence router (KROK 2) puts on the list for KROK 3, in the skill's order. */
export function evidenceRouterModules(registry: LexSkillRegistry, facts: StepFacts): string[] {
  const report = facts.findings?.["AD-KROK2-ROUTER"]?.text ?? "";
  const entries = moduleMap(registry, "analizator-dowodow-v3").filter((entry) => entry.question && entry.code);
  const chosen = new Map<string, string>();
  for (const entry of entries) {
    const answer = routerAnswer(report, entry.question!);
    // No answer in the report: the case's own words decide, as before.
    if (answer ?? triggeredModules([entry], { text: facts.text }).length > 0) chosen.set(entry.code!, entry.resource);
  }
  const add = (code: string) => {
    const entry = entries.find((item) => item.code === code);
    if (entry) chosen.set(code, entry.resource);
  };
  // KROK 3 without a router's report and without a cue still assesses evidence (BLOK A).
  if (!chosen.size) for (const code of ["MD1", "MD2"]) add(code);
  // B2: two documents bring MD3c and MD3a KROK 0, whatever B4 says; the application counts them itself.
  if (facts.documents >= 2 || chosen.has("MD3c")) for (const code of ["MD3c", "MD3a"]) add(code);
  // D4: "wczytaj MX przed MP2".
  if (chosen.has("MP2")) add("MX");
  const place = (code: string) => (MODULE_ORDER.includes(code) ? MODULE_ORDER.indexOf(code) : MODULE_ORDER.length);
  return [...chosen].sort(([a], [b]) => place(a) - place(b)).map(([, resource]) => resource);
}

function evidenceExecution(registry: LexSkillRegistry, facts: StepFacts): string[] {
  const modules = evidenceRouterModules(registry, facts);
  const has = (code: string) => modules.some((resource) => new RegExp(`/${code}-|:dowody-${code.toLowerCase()}-`, "u").test(resource));
  // The law the modules moved out to the jurisdiction's package ("→ view JUR:dowody-…").
  const law = modules.flatMap((resource) => [...read(registry, "analizator-dowodow-v3", resource).matchAll(/view\s+(JUR:(?:dowody-|terminy-)[a-z0-9-]+)/gu)].map((match) => match[1]!))
    // A key of one section comes with its section alone (law-sections.ts).
    .filter((key) => lawSection(registry, key.slice(4)) === null);
  const opponent = has("MP5");
  return [
    ...modules,
    ...(opponent ? [evidence("references/engines/contradictory-evidence-engine-v10.md"), ...V10, "shared/MOD-ATAK-NA-DOWOD.md"] : []),
    ...(has("MD4") ? [evidence("templates/matryca-dowodowa.md")] : []),
    ...(has("MD6") || has("MP7") ? [evidence("templates/raport-koncowy.md")] : []),
    ...(/(?<!\p{L})świad(?:ek|k)/iu.test(facts.text) ? [evidence("templates/pytania-do-swiadka.md")] : []),
    ...(has("MP9") ? [evidence("checklists/kontrola-jakosci.md")] : []),
    ...(/(?<!\p{L})(?:pracodawc|pracowni[kc]|stosun\p{L}*\s+pracy|umow\p{L}*\s+o\s+pracę|mobbing|świadectw\p{L}*\s+pracy)/iu.test(facts.text) ? [evidence("checklists/sprawa-pracownicza.md")] : []),
    // BLOK-NEGACJA "ZAWSZE", KROK 3B "wykonywany PO zakończeniu KROK 3".
    "shared/MOD-NEGACJA-DOWODOW.md",
    "shared/MOD-PRIORYTETY-ASPEKTOW.md",
    "shared/MOD-MAPA-PRZEPISOW.md",
    "shared/MOD-SELEKCJA-DOWODOW.md",
    ...INTEGRATION,
    ...(facts.documents >= 5 || /proweniencj|świadkowie|z\s+jednego\s+systemu|skoordynowan|ten\s+sam\s+autor/iu.test(facts.text) ? ["shared/MOD-PROWENIENCJA-DOWODOW.md"] : []),
    ...(has("MP13") && CAUSAL.test(facts.text) ? ["shared/MOD-GRAF-PRZYCZYNOWY.md"] : []),
    ...law
  ];
}

const EVIDENCE: Record<string, readonly Item[] | undefined> = {
  "AD-BLOKG-STRONY": ["JUR:nazewnictwo-stron"],
  "AD-BLOKJ-LAPSUSY": [evidence("modules/MOD-LAPSUS-AUDYT.md"), "JUR:nazewnictwo-stron"]
};

const WITNESS: Record<string, readonly Item[] | undefined> = {
  "KROK-0-KONTEKST": [{ resource: "shared/MOD-KONTEKST-SESJI.md", when: (facts) => /kontekst\p{L}*\s+(?:sesji|sprawy)|KONTEKST-SESJI/iu.test(facts.text) }],
  "W2-THESES-AND-MODEL": ["shared/CLAIM-VALIDATION.md", witness("FACT-EVIDENCE-MAPPING.md"), witness("WITNESS-SCORING.md"), "shared/DOWODY-METODOLOGIA.md", "shared/STRATEGIA-PROCESOWA.md"],
  "W3-QUESTIONS": [witness("CROSS-EXAMINATION-GATE.md"), witness("FACT-EVIDENCE-MAPPING.md"), witness("WITNESS-SCORING.md")]
};

export type SteppedWorkflow =
  | { workflow: "EVIDENCE_ANALYSIS_V1" | "WITNESS_QUESTIONING_V1"; checkpoint: string }
  | { workflow: "COURT_ANALYSIS_V1"; checkpoint: CourtAnalysisCheckpoint }
  | { workflow: "CHRONOLOGY_V1"; checkpoint: ChronologyCheckpoint }
  | { workflow: "LEGAL_GUIDE_V1"; checkpoint: GuideStep };

/**
 * A step after the first one. The skill's later sections (lex:wczytaj-gdy KOLEJNA-TURA) come from the second turn of
 * the thread; a case continued in a new thread is at its step without any earlier turn, and got W3 without W3's rules.
 */
export function laterWorkflowStep(context: {
  courtWorkflowContext?: { checkpoint: CourtAnalysisCheckpoint } | undefined;
  orderedCaseWorkflowContext?: { workflowId: OrderedCaseWorkflowId; checkpoint: string } | undefined;
  processWorkflowContext?: { checkpoint: ProcessPleadingCheckpoint } | undefined;
}): boolean {
  const court = context.courtWorkflowContext;
  const ordered = context.orderedCaseWorkflowContext;
  return (
    (court !== undefined && COURT_ANALYSIS_CHECKPOINTS.indexOf(court.checkpoint) > 0) ||
    (context.processWorkflowContext !== undefined && PROCESS_PLEADING_CHECKPOINTS.indexOf(context.processWorkflowContext.checkpoint) > 0) ||
    (ordered !== undefined && ORDERED_CASE_WORKFLOW_SEQUENCES[ordered.workflowId].indexOf(ordered.checkpoint) > 0)
  );
}

/** The files the step's skill reads at this step (existing ones, each once). */
export function stepResources(registry: LexSkillRegistry, step: SteppedWorkflow, facts: StepFacts): string[] {
  const items: readonly Item[] =
    step.workflow === "EVIDENCE_ANALYSIS_V1"
      ? step.checkpoint === "AD-KROK3-WYKONANIE" ? evidenceExecution(registry, facts) : EVIDENCE[step.checkpoint] ?? []
      : step.workflow === "WITNESS_QUESTIONING_V1"
        ? WITNESS[step.checkpoint] ?? []
        : step.workflow === "COURT_ANALYSIS_V1"
          ? COURT[step.checkpoint as CourtAnalysisCheckpoint] ?? []
          : step.workflow === "LEGAL_GUIDE_V1"
            ? GUIDE[step.checkpoint as GuideStep] ?? []
          : CHRONOLOGY[step.checkpoint as ChronologyCheckpoint] ?? [];
  return [...new Set(items.flatMap((item) => (typeof item === "string" ? [item] : item.when(facts) ? [item.resource] : [])))];
}

/** A module the evidence analysis reads at KROK 3 only ("wczytujesz TYLKO moduły z tej listy"), so no other step carries it. */
export function readAtOwnStep(registry: LexSkillRegistry, resource: string): boolean {
  return (
    moduleMap(registry, "analizator-dowodow-v3").some((entry) => entry.question && entry.resource === resource) ||
    resource.startsWith("analizator-dowodow-v3/templates/") ||
    resource.startsWith("analizator-dowodow-v3/checklists/") ||
    resource === evidence("references/engines/contradictory-evidence-engine-v10.md")
  );
}

const guide = (file: string) => `przewodnik-prawny-v2/references/${file}`;
// The guide: "view …" of its steps; B and G open with the time limit ("PRZED podaniem jakiegokolwiek terminu").
const GUIDE: Partial<Record<GuideStep, readonly Item[]>> = {
  B: ["JUR:terminy-procesowe"],
  D: ["shared/INTAKE-GAP.md", { resource: "shared/FAKTY_v2.md", when: (facts) => facts.documents > 0 }, "shared/raport-sytuacyjny-integracja.md"],
  F: [guide("KROK-F.md")],
  G: ["JUR:terminy-procesowe"],
  M: [guide("KROK-M.md")]
};

// The paths without steps: what the skill always reads (the cached prefix) and what the case calls for.
const PATHS: Record<string, { always: readonly string[]; when: ReadonlyArray<{ resource: string; why: string; matter: RegExp }> }> = {
  "orzeczenia-sadowe-v2": {
    always: ["shared/WERYFIKACJA-SLAD.md", "orzeczenia-sadowe-v2/references/AKTUALNOSC-ORZECZEN.md", "JUR:orzecznictwo-hierarchia", ...INTEGRATION],
    when: [
      {
        resource: "orzeczenia-sadowe-v2/references/BAZY-URZEDOW-I-DYSCYPLINARNE.md",
        why: "decyzje organów i sądy dyscyplinarne",
        matter: /(?<![\p{L}])(?:KNF|UKE|RIO|KRRiT|URE|UODO|PUODO|RPO|ZUS|OIRP|ORA|WSD|NIL)(?!\p{L})|(?<!\p{L})(?:dyscyplinarn|rzecznik\p{L}*\s+(?:finansow|praw)|interpretacj\p{L}*\s+(?:indywidualn|podatkow|zus)|decyzj\p{L}*\s+(?:prezesa|organu))/iu
      },
      {
        resource: "orzeczenia-sadowe-v2/references/PORTALE-LOKALNE.md",
        why: "orzeczenie konkretnego sądu powszechnego",
        matter: /(?<!\p{L})s[ąa]d\p{L}*\s+(?:rejonow|okręgow|apelacyjn)|(?<!\p{L})(?:SR|SO|SA)\s+(?:w|we)\s+\p{Lu}/iu
      }
    ]
  },
  "analizator-przepisow-v2": { always: ["shared/WERYFIKACJA-SLAD.md", "shared/MCP-INTEGRACJA.md", ...INTEGRATION], when: [] },
  "raport-klienta-v1": {
    always: ["shared/RISK-ASSESSMENT.md", "JUR:liczenie-terminow", "shared/QUALITY-CHECK.md"],
    when: [
      {
        resource: "raport-klienta-v1/references/sekcje-biznesowe.md",
        why: "profil BIZ: klient biznesowy",
        matter: /(?<!\p{L})(?:BIZ(?!\p{L})|B2B|sp\.\s*z\s*o\.?\s*o|S\.A\.|spół(?:ka|ki|ce|kę|ką|ek)|firm(?:a|y|ie|ę|ą)(?!\p{L})|przedsiębior|biznes|zarząd|kontrahent|działalnoś\p{L}*\s+gospodarcz)/iu
      }
    ]
  },
  // M3 (KROK 6: a letter with an amount, a fee or a provision, so every letter) and, with it, the section on interest.
  "pisma-proste-v2": {
    always: ["pisma-proste-v2/references/M3-weryfikacja.md"],
    when: [
      {
        resource: "JUR:wymogi-formalne-pism",
        why: "zgłoszenie się pełnomocnika: wzór SPP każe czytać macierz art. 126 KPC",
        matter: /(?<!\p{L})(?:zgłos\p{L}*|wstąpi\p{L}*)\s+(?:si[ęe]\s+)?(?:do\s+sprawy\s+)?(?:jako\s+)?pełnomocni|zawiadomi\p{L}*\s+o\s+udzieleniu\s+pełnomocnictw/iu
      }
    ]
  },
  "raport-sytuacyjny-v2": { always: ["shared/HYBRID-VALIDATION.md", ...INTEGRATION], when: [] }
};

export function pathResources(skill: string): readonly string[] {
  return PATHS[skill]?.always ?? [];
}

/** The conditional files of a path without steps that this case calls for (entries as of the module map). */
export function pathModules(skill: string, text: string): Array<{ resource: string; condition: string; heading: string; stage: null; always: false; why: string }> {
  return (PATHS[skill]?.when ?? [])
    .filter((item) => item.matter.test(text))
    .map((item) => ({ resource: item.resource, condition: item.why, heading: "ŚCIEŻKA", stage: null, always: false as const, why: `warunek: ${item.why}` }));
}

/** Every resource named here, for the test that each exists. */
export function declaredStepResources(): Array<{ skill: string; resource: string }> {
  const of = (skill: string, table: Record<string, readonly Item[] | undefined>) =>
    Object.values(table).flatMap((items) => (items ?? []).map((item) => ({ skill, resource: typeof item === "string" ? item : item.resource })));
  return [
    ...of("analizator-dowodow-v3", EVIDENCE),
    ...V10.map((resource) => ({ skill: "analizator-dowodow-v3", resource })),
    ...of("przesluchanie-swiadkow-v2-min90", WITNESS),
    ...of("analiza-sadowa-v6", COURT),
    ...of("chronologia-sprawy-v1", CHRONOLOGY),
    ...of("przewodnik-prawny-v2", GUIDE),
    ...Object.entries(PATHS).flatMap(([skill, path]) => [...path.always, ...path.when.map((item) => item.resource)].map((resource) => ({ skill, resource })))
  ];
}

function read(registry: LexSkillRegistry, skill: string, resource: string): string {
  const file = registry.resolveResource(skill, resource);
  try {
    return file ? fs.readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

/** Loads the step's files up to the ceiling; one file under two keys once; the rest for the model to read. */
export function loadStepResources(
  registry: LexSkillRegistry,
  skill: string,
  resources: readonly string[],
  inContext: ReadonlySet<string>,
  ceiling: number
): { loaded: Array<{ resource: string; content: string }>; toRead: string[] } {
  const loaded: Array<{ resource: string; content: string }> = [];
  const toRead: string[] = [];
  const files = new Set([...inContext].map((resource) => registry.resolveResource(skill, resource)));
  let used = 0;
  for (const resource of resources) {
    const file = registry.resolveResource(skill, resource);
    if (!file || files.has(file)) continue;
    const content = read(registry, skill, resource);
    if (!content.trim()) continue;
    files.add(file);
    if (used + content.length > ceiling) {
      toRead.push(resource);
      continue;
    }
    used += content.length;
    loaded.push({ resource, content });
  }
  return { loaded, toRead };
}

export function stepResourcesPrompt(checkpoint: string, result: ReturnType<typeof loadStepResources>): string {
  return [
    ...(result.toRead.length ? [`# ZASOBY KROKU ${checkpoint} DO WCZYTANIA\n\nNie zmieściły się w oknie modelu; wczytaj je narzędziem korpusu przed pracą nad krokiem: ${result.toRead.join(", ")}.`] : []),
    ...result.loaded.map((item) => `# ZASÓB KROKU ${checkpoint}: ${item.resource}\n\n${item.content}`)
  ].join("\n\n");
}
