// The step of the legal guide (przewodnik-prawny-v2) in this turn, worked out from the conversation by the
// application. The state stood at FAZA0 for good (no client moved it), so only the model kept the order of the
// steps (audit 2026-12-22). Each message of the user moves it by the skill's own routing (FAZA 0), every move
// through the allowed transitions; a deadline (KROK G) comes before the content of a ruling (KROK B).
import { asksToDraft } from "./skill-schema-catalog.js";
import {
  applyGuideTransition,
  createGuideSessionState,
  type GuideAudience,
  type GuideSessionState,
  type GuideStep,
  type GuideTransition
} from "./guide-session-state.js";
import { userTurns } from "./witness-optional-steps.js";

const has = (source: string) => new RegExp(`(?<![\\p{L}])(?:${source})(?![\\p{L}])`, "iu");
const RULING = "nakaz\\p{L}*|wyrok\\p{L}*|decyzj\\p{L}*|postanowieni\\p{L}*|(?:pism\\p{L}*|wezwani\\p{L}*)\\s+(?:z|od)\\s+(?:sądu|urzędu|komornika|prokuratury|policji|zus|skarbow\\p{L}*)|wypowiedzeni\\p{L}*";
const GOT = "dosta\\p{L}*|otrzyma\\p{L}*|przysz\\p{L}*|przyszed\\p{L}*|doręcz\\p{L}*|odebra\\p{L}*|wyda\\p{L}*|mam";
const RECEIVED_RULING = has(`(?:${GOT})\\s+(?:\\S+\\s+){0,5}?(?:${RULING})|(?:${RULING})\\s+(?:\\S+\\s+){0,5}?(?:${GOT})`);
const MENU = has("co\\s+(?:możesz|potrafisz|umiesz)(?:\\s+(?:dla\\s+mnie\\s+)?zrobić)?|jakie\\s+masz\\s+(?:narzędzia|możliwości|funkcje)|jak\\s+(?:to|ten\\s+system|ta\\s+aplikacja)\\s+działa|jak\\s+działa\\s+(?:analizator|przewodnik)|menu");
const QA = has("mam\\s+(?:\\p{L}+\\s+)?pytani\\p{L}*|chcę\\s+się\\s+dowiedzieć|zadam\\s+(?:ci\\s+)?pytani\\p{L}*|jak\\s+mogę|a\\s+co\\s+jeśli|jeszcze\\s+jedno");
const CHECK_LETTER = has("(?:sprawdź|zweryfikuj|oceń|przejrzyj)\\s+(?:proszę\\s+)?(?:(?:to|moje|ten|mój|tę|moją)\\s+){1,2}(?:pism\\p{L}*|poz(?:ew|wu)|wnios\\p{L}*|odwołani\\p{L}*|apelacj\\p{L}*|sprzeciw\\p{L}*)");
const MEANING = has("co\\s+(?:to\\s+)?(?:znaczy|oznacza)|co\\s+to\\s+(?:jest|są)|wyjaśnij\\s+(?:mi\\s+)?(?:pojęci\\p{L}*|termin|słow\\p{L}*|co)");
const WRITE = has("(?:chcę|muszę|trzeba|pomóż(?:\\s+mi)?)\\s+(?:\\p{L}+\\s+){0,2}?napisać|(?:napisz|przygotuj|sporządź)\\s+(?:\\p{L}+\\s+){0,3}?(?:pism\\p{L}*|poz(?:ew|wu)|wezwani\\p{L}*|odwołani\\p{L}*|sprzeciw\\p{L}*|wnios\\p{L}*|apelacj\\p{L}*|reklamacj\\p{L}*|skarg\\p{L}*)|zrób\\s+pismo");
const LOOK_AT_DOCUMENT = has("(?:przeanalizuj|sprawdź|oceń|przejrzyj|zobacz)\\s+(?:\\p{L}+\\s+){0,3}?(?:umow\\p{L}*|dokument\\p{L}*|regulamin\\p{L}*|załącznik\\p{L}*|dowod\\p{L}*)|czy\\s+(?:mogę|powinn\\p{L}*|warto)\\s+(?:to\\s+|ją\\s+)?podpisać|niezgodn\\p{L}*\\s+z\\s+prawem|uprzywilejowan\\p{L}*");
const DATE =
  /(?<!\d)\d{1,2}[.\/-]\d{1,2}(?:[.\/-]\d{2,4})?(?!\d)|\d{4}-\d{2}-\d{2}|(?<!\d)\d{1,2}\s+(?:stycz|lut|mar|kwie|maj|czerw|lip|sierp|wrze|paźdz|listop|grud)\p{L}*|(?<![\p{L}])(?:dzisiaj|dziś|wczoraj|przedwczoraj|(?:\d+|dwa|trzy|kilka|parę)\s+dni\s+temu|(?:tydzień|miesiąc)\s+temu|w\s+(?:zeszłym|ubiegłym)\s+tygodniu|w\s+(?:poniedziałek|wtorek|środę|czwartek|piątek|sobotę|niedzielę))(?![\p{L}])/iu;
const DATE_UNKNOWN = has("nie\\s+(?:wiem|pamiętam|mam\\s+(?:koperty|daty))");
const RAW_ON = has("surow\\p{L}*\\s+analiz\\p{L}*|bez\\s+interpretacji|nie\\s+interpretuj|same\\s+(?:źródła|cytaty)|sam(?:a)?\\s+(?:to\\s+)?ocenię|tylko\\s+tez\\p{L}*\\s+z\\s+lokalizacją|nie\\s+chcę\\s+twojej\\s+oceny|tryb\\s+ekstrakcji");
const RAW_OFF = has("wróć\\s+do\\s+(?:normalnego|zwykłego|pełn\\p{L}*)\\s*(?:trybu|analizy)?|oceń\\s+to\\s+teraz");
const GO_ON = /^\s*(?:kontynuuj|dalej|ok(?:ej)?|dobrze|jasne)[\s.!]*$/iu;
// The guide's answer that holds the finished letter (KROK D.4).
const LETTER_WRITTEN = /\(podpis\)|\[podpis\]|z\s+poważaniem|oto\s+gotowe\s+pismo/iu;

/** Where the message leads by FAZA 0 of the skill, or null when it only answers or tells more. */
function route(message: string, documents: boolean): GuideStep | null {
  if (MENU.test(message)) return "M";
  if (CHECK_LETTER.test(message)) return "F";
  if (WRITE.test(message) || (asksToDraft(message) && !/\?\s*$/u.test(message))) return "D";
  if (RECEIVED_RULING.test(message)) return "B";
  if (LOOK_AT_DOCUMENT.test(message) && (documents || /umow|dokument|regulamin|podpisać/iu.test(message))) return "A";
  if (MEANING.test(message)) return "E";
  if (QA.test(message)) return "Q";
  return null;
}

function apply(state: GuideSessionState, ...transitions: GuideTransition[]): GuideSessionState {
  return transitions.reduce((current, transition) => applyGuideTransition(current, transition, current.updatedAt), state);
}

function goTo(state: GuideSessionState, step: GuideStep): GuideSessionState {
  if (step === "M") return apply(state, { type: "SET_INTERACTION_MODE", mode: "MENU" });
  if (step === "Q") return apply(state, { type: "SET_INTERACTION_MODE", mode: "QA" });
  let next = state.interactionMode === "PROWADZENIE" ? state : apply(state, { type: "SET_INTERACTION_MODE", mode: "PROWADZENIE" });
  if (next.step === step) return next;
  try {
    return apply(next, { type: "MOVE_STEP", step });
  } catch {
    // Another kind of work after this one goes through the options (KROK I), as every step of the skill ends with them.
    next = apply(next, { type: "MOVE_STEP", step: "I" });
    return apply(next, { type: "MOVE_STEP", step });
  }
}

// "nie wiem" answers the question about the date only once it was asked; "nie wiem, co robić" does not.
const knowsDate = (message: string, asked: boolean) => DATE.test(message) || (asked && DATE_UNKNOWN.test(message));

/** One message of the user; `aside`: a question put into the diagnostic questions, answered without moving on. */
function advance(input: GuideSessionState, message: string, answerBefore: string, documents: boolean): { state: GuideSessionState; aside: boolean } {
  let state = input;
  if (RAW_OFF.test(message)) state = apply(state, { type: "SET_RAW_ANALYSIS", enabled: false });
  else if (RAW_ON.test(message)) state = apply(state, { type: "SET_RAW_ANALYSIS", enabled: true });
  if (GO_ON.test(message) && state.step !== "H") return { state, aside: false };
  const to = route(message, documents);
  const question = /\?\s*$/u.test(message.trim());

  if (to === "B" && state.step !== "B" && state.step !== "G") {
    state = goTo(state, "B");
    return { state: knowsDate(message, false) ? state : goTo(state, "G"), aside: false };
  }
  switch (state.step) {
    case "FAZA0":
    case "I":
      if (to && to !== "B") {
        state = goTo(state, to);
        // The user has said what they want to know of the document: the analysis itself.
        return { state: to === "A" && LOOK_AT_DOCUMENT.test(message) ? goTo(state, "H") : state, aside: false };
      }
      if (documents && state.step === "FAZA0") return { state: goTo(state, "A"), aside: false };
      if (state.step === "FAZA0" && question) return { state: goTo(state, "Q"), aside: false };
      // A case told in the user's own words.
      if (state.step === "FAZA0" && message.trim().length >= 25) return { state: goTo(state, "C"), aside: false };
      return { state, aside: question };
    case "C":
      if (to === "D") return { state: goTo(state, "D"), aside: false };
      if (question) return { state, aside: true };
      if (to && to !== "B" && to !== "Q") return { state: goTo(state, to), aside: false };
      return { state: state.guidedQuestionIndex < 3 ? apply(state, { type: "ADVANCE_GUIDED_QUESTION" }) : goTo(state, "I"), aside: false };
    case "G":
      // The deadline first: nothing else goes on before the date of delivery (or "nie wiem").
      return knowsDate(message, true) ? { state: goTo(state, "B"), aside: false } : { state, aside: question || Boolean(to && to !== "B") };
    case "A":
      return { state: to && !["A", "B", "Q"].includes(to) ? goTo(state, to) : goTo(state, "H"), aside: false };
    case "D":
      if (to && !["D", "B", "Q"].includes(to)) return { state: goTo(state, to), aside: false };
      if (LETTER_WRITTEN.test(answerBefore) && !/(?<![\p{L}])(?:popraw|zmień|dodaj|usuń|dopisz|uzupełnij)/iu.test(message)) return { state: goTo(state, "I"), aside: question };
      return { state, aside: question };
    case "M":
    case "Q":
      return { state: to && to !== "B" ? goTo(state, to) : state, aside: false };
    default:
      // B, E, F, H: the step's answer is given; the next message chooses among its options.
      return { state: to && to !== "B" ? goTo(goTo(state, "I"), to) : goTo(state, "I"), aside: question };
  }
}

const TRIMMED = /^\[Wcześniejsza część rozmowy pominięta/u;

export type GuideTurn = { state: GuideSessionState; aside: boolean; instruction: string };

/**
 * The guide's state for this turn. Worked out anew from the whole conversation, so two conversations of one
 * login and a restart do not mix; `from` (a trimmed conversation, a state set through the API) is moved by the
 * last message alone.
 */
export function guideTurn(args: { sessionId: string; audience: GuideAudience; query: string; documents: boolean; stored?: GuideSessionState | null; storedSetByUser?: boolean }): GuideTurn {
  const turns = userTurns(args.query);
  const answers = args.query.split(/\n\n(?=(?:Użytkownik|Asystent): )/u).filter((turn) => turn.startsWith("Asystent: "));
  const pending = args.stored?.pendingIrreversibleAction ?? null;
  const continueStored = Boolean(args.stored && (args.storedSetByUser || TRIMMED.test(args.query)));
  let state = continueStored ? { ...args.stored!, pendingIrreversibleAction: null } : createGuideSessionState(args.sessionId, args.audience);
  let aside = false;
  const moving = continueStored ? turns.slice(-1) : turns;
  const skipped = turns.length - moving.length;
  moving.forEach((message, index) => {
    ({ state, aside } = advance(state, message, answers[skipped + index - 1] ?? "", args.documents));
  });
  state = { ...state, audience: args.audience, pendingIrreversibleAction: pending, revision: (args.stored?.revision ?? 0) + 1 };
  return { state, aside, instruction: instruction(state, aside, turns.length > 1) };
}

const DIAGNOSTIC = ["PYTANIE 1: co chcesz osiągnąć", "PYTANIE 2: kto jest drugą stroną", "PYTANIE 3: czy próbowano już rozwiązać sprawę bez sądu i co się stało"];

function instruction(state: GuideSessionState, aside: boolean, ongoing: boolean): string {
  const step = ((): string => {
    switch (state.step) {
      case "FAZA0":
        return ongoing ? "FAZA 0 trwa: dopytaj jednym pytaniem o to, czego brakuje, aby wybrać krok; nie powtarzaj pytań już zadanych." : "FAZA 0: poproś jednym pytaniem, aby użytkownik opowiedział, co się stało i co chce osiągnąć.";
      case "A":
        return "KROK A.1: zapytaj, co użytkownika najbardziej niepokoi w dokumencie (jedno pytanie z wariantami). Analiza dopiero po odpowiedzi.";
      case "B":
        return "KROK B: data doręczenia padła w rozmowie (albo użytkownik jej nie zna). NAJPIERW termin zawity (KROK G: do kiedy, ile dni zostało; przy nieznanej dacie: jak ją ustalić i najostrożniejszy termin), dopiero potem B.2: co ten dokument oznacza.";
      case "C":
        return state.guidedQuestionIndex < 3
          ? `KROK C.1: zadaj wyłącznie ${DIAGNOSTIC[state.guidedQuestionIndex]}. Jeżeli odpowiedź na nie już padła w rozmowie, przejdź do następnego pytania, a gdy znane są wszystkie trzy, do C.2.`
          : "KROK C.2: trzy pytania mają odpowiedzi. Przedstaw mapę sytuacji i opcje od najłatwiejszej (najpierw ścieżka bez sądu, C.3). Nie zadawaj kolejnych pytań diagnostycznych.";
      case "D":
        return "KROK D: pismo. Oceń złożoność (D.1), zbieraj brakujące dane po jednym (D.2), sprawdź fakty (D.3), dopiero potem napisz pismo z instrukcją złożenia (D.4).";
      case "E":
        return "KROK E: wyjaśnij pojęcie w formacie skilla i zakończ opcjami (KROK I).";
      case "F":
        return "KROK F: walidacja pisma użytkownika według references/KROK-F.md, wynik językiem KROKU H, na końcu opcje (KROK I).";
      case "G":
        return "KROK G przed treścią dokumentu: zapytaj WYŁĄCZNIE o datę doręczenia (stempel, potwierdzenie odbioru) i powiedz, dlaczego jest pilna. Treści dokumentu jeszcze nie analizuj.";
      case "H":
        return "Analiza dokumentu (A.2) z wynikiem przełożonym według KROKU H, na końcu opcje (KROK I).";
      case "I":
        return "KROK I: podsumuj sytuację i przedstaw opcje z konsekwencjami; niczego nie analizuj od nowa.";
      case "M":
        return "KROK M: menu możliwości według references/KROK-M.md.";
      case "Q":
        return "KROK Q: odpowiedz na pytanie w formacie Q.2, po trzech pytaniach zaproponuj działanie (Q.4).";
    }
  })();
  return [
    `Krok tej odpowiedzi ustala aplikacja: ${step}`,
    ...(aside ? ["Użytkownik wtrącił pytanie albo prośbę: odpowiedz na nie krótko, potem wróć do tego samego kroku."] : []),
    "Nie wykonuj kroków, które następują po nim, i nie zaczynaj rozmowy od nowa."
  ].join(" ");
}
