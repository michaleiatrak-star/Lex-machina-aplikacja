import { classifyDocument } from "./document-kind.js";
import { continuesPipeline, staysInProcess } from "./pleading-standard.js";
import { opinionAsked, simpleFormQuestion } from "./matter-complexity.js";
import { asksToDraft } from "./skill-schema-catalog.js";
const PLEADING_KINDS = new Set(["ODPOWIEDZ_NA_POZEW", "APELACJA", "ZAZALENIE", "SPRZECIW", "PISMO_PRZYGOTOWAWCZE", "ODPOWIEDZ_NA_SRODEK", "SKARGA"]);
const REDACTION_WORDS = /(?<![\p{L}])(?:skróć|skroc|popraw\p{L}*\s+(?:styl|redakc|język|jezyk)|redakcyjn\p{L}*|wygładź|wygladz|przeredaguj|uporządkuj\s+form|uporzadkuj\s+form|zwięzł|zwiezl|bardziej\s+(?:stanowcz|zwięzł|zwiezl))/iu;
// A drafting verb whose object is the court pleading itself ("przygotuj odpowiedź na pozew",
// "zróbmy apelację", "sporządź sprzeciw"), not an analysis of a delivered one ("zrób analizę pozwu").
const DRAFTS_PLEADING = /(?<![\p{L}])(?:napisz|napisać|napisac|przygotuj|przygotować|przygotowac|sporządź|sporzadz|zredaguj|opracuj|zrób|zrob|zróbmy|zrobmy|złóż|zloz|wnieś|wnies|potrzebuję|potrzebuje|potrzebna|potrzebny)\p{L}*(?:\s+(?:mi|nam|teraz|proszę|prosze|dla\s+klienta|w\s+imieniu\s+\p{L}+))*\s+(?:odpowied\p{L}*\s+na\s+(?:pozew|apelacj\p{L}*|skarg\p{L}*)|apelacj\p{L}*|zażaleni\p{L}*|zazaleni\p{L}*|sprzeciw\p{L}*|pozew|pozwu|skarg\p{L}*\s+kasacyjn\p{L}*|skarg\p{L}*|kasacj\p{L}*|pism\p{L}*\s+(?:procesow|przygotowawcz)\p{L}*|replik\p{L}*|wnios\p{L}*\s+dowodow\p{L}*)(?![\p{L}])/iu;
/** The message asks for a court pleading to be drafted (its own object, not an analysis of one). */
export function draftsCourtPleading(message) {
    return DRAFTS_PLEADING.test(message);
}
/**
 * The application's pattern routing of one message with files, as the HTTP layer and the session
 * executor apply it (task routing of the router's table and the activation matrix, the simple form,
 * the pleading pipeline): `decide` is the task decision of the routing table for the materials.
 */
export function patternMaterialsRoute(message, materials, decide, stage) {
    // A staged skill running: the patterns keep it only for a continuation word ("tak", "kontynuuj",
    // "zatwierdzam …"); any other message is routed anew (the risk of losing the path, measured per stage).
    if (stage) {
        const skill = stage.split("|")[0];
        // The pleading and the contract analysis keep their process unless a new matter starts (app.ts).
        const stays = skill === "pisma-procesowe-v3" || skill === "analizator-umow-v1" ? staysInProcess(message) : continuesPipeline(message);
        if (stays)
            return { form: "PELNA", skill, pipeline: skill === "pisma-procesowe-v3" ? "ETAPOWY" : null };
    }
    const kinds = materials.map((item) => classifyDocument({ text: item.text }));
    const decided = decide(message, kinds)?.primary ?? null;
    if (decided === "pisma-procesowe-v3" && kinds.some((kind) => PLEADING_KINDS.has(kind.kind)) && REDACTION_WORDS.test(message)) {
        return { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "REDAKCJA" };
    }
    if (draftsCourtPleading(message))
        return { form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "ETAPOWY" };
    if (decided && (opinionAsked(message) || simpleFormQuestion(message)) && !asksToDraft(message))
        return { form: "PROSTA", skill: null, pipeline: null };
    if (!decided)
        return { form: "PROSTA", skill: null, pipeline: null };
    return { form: "PELNA", skill: decided, pipeline: decided === "pisma-procesowe-v3" ? "ETAPOWY" : null };
}
export function sameRoute(a, b) {
    return a.form === b.form && a.skill === b.skill && (a.pipeline ?? null) === (b.pipeline ?? null);
}
