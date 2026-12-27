import { classifyDocument } from "./document-kind.js";
import { continuesPipeline, staysInProcess } from "./pleading-standard.js";
import { opinionAsked, simpleFormQuestion } from "./matter-complexity.js";
import { asksToDraft } from "./skill-schema-catalog.js";

/**
 * Routing of a message with the case's files (corpus tests/fixtures/routing-materials, 2026-12-10):
 * the form (a question answered plainly or work led by a skill), the executive skill and the
 * pipeline of a court pleading (staged, or the redaction of a finished one).
 */
export type MaterialsRoute = {
  form: "PROSTA" | "PELNA";
  skill: string | null;
  pipeline: "ETAPOWY" | "REDAKCJA" | null;
  /** Who changed the patterns' route of a live turn: the local model. */
  by?: "BIELIK";
};
export type MaterialsCase = {
  id: number;
  message: string;
  variant: string;
  /** A staged skill already running: "skill|etap" (the message answers its step or leaves it). */
  stage?: string;
  materials: Array<{ name: string; text: string }>;
  label: MaterialsRoute & { class: string };
  why: string;
};

const PLEADING_KINDS = new Set(["ODPOWIEDZ_NA_POZEW", "APELACJA", "ZAZALENIE", "SPRZECIW", "PISMO_PRZYGOTOWAWCZE", "ODPOWIEDZ_NA_SRODEK", "SKARGA"]);
const REDACTION_WORDS = /(?<![\p{L}])(?:skróć|skroc|popraw\p{L}*\s+(?:styl|redakc|język|jezyk)|redakcyjn\p{L}*|wygładź|wygladz|przeredaguj|uporządkuj\s+form|uporzadkuj\s+form|zwięzł|zwiezl|bardziej\s+(?:stanowcz|zwięzł|zwiezl))/iu;

// A drafting verb whose object is the court pleading itself ("przygotuj odpowiedź na pozew",
// "zróbmy apelację", "sporządź sprzeciw"), not an analysis of a delivered one ("zrób analizę pozwu").
const DRAFTS_PLEADING =
  /(?<![\p{L}])(?:napisz|napisać|napisac|przygotuj|przygotować|przygotowac|sporządź|sporzadz|zredaguj|opracuj|zrób|zrob|zróbmy|zrobmy|złóż|zloz(?!eni)|wnieś|wnies(?!ieni)|potrzebuję|potrzebuje|potrzebna|potrzebny)\p{L}*(?:\s+(?:mi|nam|teraz|proszę|prosze|dla\s+klienta|w\s+imieniu\s+\p{L}+))*\s+(?:odpowied\p{L}*\s+na\s+(?:pozew|apelacj\p{L}*|skarg\p{L}*)|apelacj\p{L}*|zażaleni\p{L}*|zazaleni\p{L}*|sprzeciw\p{L}*|pozew|pozwu|skarg\p{L}*\s+kasacyjn\p{L}*|skarg\p{L}*|kasacj\p{L}*|pism\p{L}*\s+(?:procesow|przygotowawcz)\p{L}*|replik\p{L}*|wnios\p{L}*\s+dowodow\p{L}*)(?![\p{L}])/iu;

/** The message asks for a court pleading to be drafted (its own object, not an analysis of one). */
export function draftsCourtPleading(message: string): boolean {
  return DRAFTS_PLEADING.test(message);
}

/**
 * A complaint of the simple catalogue (about a bailiff's act, to the data-protection authority): the
 * router gives it to pisma-proste-v2 and it is not staged as a pleading (live run 2026-12-27: the word
 * "skargę" alone started the pipeline). An objection to a payment order keeps the staged way, which
 * the routing corpus marks for it and whose letters were judged the best.
 */
export function simpleComplaint(message: string, decided: string | null | undefined): boolean {
  return decided === "pisma-proste-v2" && !/(?<![\p{L}])sprzeciw/iu.test(message);
}

/**
 * The application's pattern routing of one message with files, as the HTTP layer and the session
 * executor apply it (task routing of the router's table and the activation matrix, the simple form,
 * the pleading pipeline): `decide` is the task decision of the routing table for the materials.
 */
export function patternMaterialsRoute(
  message: string,
  materials: Array<{ text: string }>,
  decide: (message: string, materials: ReturnType<typeof classifyDocument>[]) => { primary: string } | null,
  stage?: string
): MaterialsRoute {
  // A staged skill running: the patterns keep it only for a continuation word ("tak", "kontynuuj",
  // "zatwierdzam …"); any other message is routed anew (the risk of losing the path, measured per stage).
  if (stage) {
    const skill = stage.split("|")[0]!;
    // The pleading and the contract analysis keep their process unless a new matter starts (app.ts).
    const stays = skill === "pisma-procesowe-v3" || skill === "analizator-umow-v1" ? staysInProcess(message) : continuesPipeline(message);
    if (stays) return { form: "PELNA", skill, pipeline: skill === "pisma-procesowe-v3" ? "ETAPOWY" : null };
  }
  const kinds = materials.map((item) => classifyDocument({ text: item.text }));
  const decided = decide(message, kinds)?.primary ?? null;
  if (decided === "pisma-procesowe-v3" && kinds.some((kind) => PLEADING_KINDS.has(kind.kind)) && REDACTION_WORDS.test(message)) {
    return { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "REDAKCJA" };
  }
  if (!simpleComplaint(message, decided) && draftsCourtPleading(message)) return { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "ETAPOWY" };
  if (decided && (opinionAsked(message) || simpleFormQuestion(message)) && !asksToDraft(message)) return { form: "PROSTA", skill: null, pipeline: null };
  if (!decided) return { form: "PROSTA", skill: null, pipeline: null };
  return { form: "PELNA", skill: decided, pipeline: decided === "pisma-procesowe-v3" ? "ETAPOWY" : null };
}

export function sameRoute(a: MaterialsRoute, b: MaterialsRoute): boolean {
  return a.form === b.form && a.skill === b.skill && (a.pipeline ?? null) === (b.pipeline ?? null);
}
