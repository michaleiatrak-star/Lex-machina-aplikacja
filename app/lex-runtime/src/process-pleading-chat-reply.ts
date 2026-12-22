import { assistantAnswers } from "./conversation-turns.js";
import {
  acceptProcessPleadingStart,
  confirmProcessCheckpoint,
  nextRequiredProcessCheckpoint,
  PROCESS_PLEADING_CHECKPOINTS,
  reopenProcessPleadingDraft,
  reopenProcessPleadingFrom,
  requestProcessCheckpointRevision,
  validateProcessPleadingState,
  type ProcessPleadingCheckpoint,
  type ProcessPleadingState
} from "./process-pleading-state.js";
import { languageRemark } from "./pleading-text-edit.js";
import { writesPleading } from "./process-pleading-draft.js";
import { NON_BLOCKING_QUESTION } from "./workflow-wait.js";

// Replies typed in the chat that move the pleading pipeline as pisma-procesowe-v3 asks for them
// (AUTOMAT-STANOW, PROTOKÓŁ CHECKPOINT: 'Odpowiedz: "tak" / "ok" / lub uwagi'): "a" / "tak" to
// "INFORMACJA PRZED STARTEM", "tak" / "ok" to a checkpoint, remarks ("modyfikuj / porzuć ścieżkę
// X") — the step runs again with them. "Daj mi dokument" confirms the step like "ok" but does not
// skip the rest: ZAKAZ-CP (a message after every checkpoint, even after "rób wszystko
// automatycznie") and ZAKAZ-12 (.docx only after all checkpoints) stay; the answer says so.
// "Kontynuuj" / "dalej" confirm the step too (CP-GATE §3C, AUTOMAT-STANOW REGUŁA-KONTYNUACJA): the
// application answered them with "napisz tak" and moved nothing.
export type PleadingChatReply = "ACCEPT" | "FINISH" | "REVISE";

const FINISH =
  /(?<![\p{L}])(?:daj(?:cie)?\s+(?:mi\s+)?(?:gotow\p{L}*\s+)?(?:dokument|plik|pismo|docx)|(?:przygotuj|wygeneruj|zrób|zrob|napisz)\s+(?:od\s+razu|teraz|już|gotow\p{L}*)\s+(?:dokument|plik|pismo|docx|\.docx)|dokończ\p{L}*|do\s+końca|bez\s+(?:zatrzymywania|zatrzymań|przystanków|potwierdz\p{L}*|pytania|pytań)|resztę\s+(?:etapów\s+|kroków\s+)?(?:automatycznie|w\s+jednym|naraz|od\s+razu))(?![\p{L}])/iu;
const ACCEPT =
  /^(?:a\)?|ad\s*a|tak|ok|okej|okay|dobrze|zgoda|jasne|akceptuj\p{L}*|zatwierdzam|potwierdzam|zatwierdź|trzymaj\s+to|ok\s+trzymaj\s+to|kontynuuj(?:my)?|dalej|(?:proszę\s+)?(?:zamknij|zamykamy)(?:\s+(?:ten\s+)?(?:krok|etap|punkt))?(?:\s+i\s+(?:rób|idź|idziemy|jedziemy|przejdź|kontynuuj)(?:\s+dalej)?)?)(?:[\s,.!:;—–-]+(?:tak|ok|akceptuj\p{L}*|zatwierdzam|potwierdzam|wczytaj\s+checklist\p{L}*(?:\s+i\s+rozpocznij)?|rozpocznij|zaczynaj|proszę|trzymaj\s+to))*[\s.!]*$/iu;
// "Tak, przejdź do następnego etapu", "przejdź dalej", "kontynuuj": the step confirmed (live CLI test
// 2026-12-17: the chat answered such a reply with "napisz „tak”, aby przejść dalej" and moved nothing).
// A change asked for is checked before (CHANGE, REVISE).
// The chat's button at a step the user decides (lex-web PLEADING_APPROVE_MESSAGE), and the same said in other
// words: "Zatwierdzam proponowaną strukturę i założenia robocze." Not read as an approval, it was taken for
// facts added to the step and the step ran again (simulated case 2026-12-22).
const APPROVES_PROPOSAL =
  /^(?:zatwierdzam|akceptuj(?:ę|emy))\s+(?:(?:proponowan|przedstawion|zaproponowan|tę|ten|t)\p{L}*\s+)?(?:struktur|założe|tez|propozycj|strategi|plan|projekt|pism|recenzj|wynik)\p{L}*(?:\s+(?:i\s+)?(?:pisma|partii|robocz\p{L}*|założe\p{L}*|struktur\p{L}*|strategi\p{L}*))*[\s.!,]*(?:(?:i\s+)?(?:kontynuuj|przejdź|idź)(?:\s+(?:dalej|do\s+(?:pisma|następnego\s+(?:etapu|kroku))))?)?[\s.!]*$/iu;
const MOVE_ON =
  /^(?:(?:tak|ok|okej|dobrze|zgoda|zatwierdzam|potwierdzam|akceptuj\p{L}*)[\s,.!:;—–-]+(?:proszę\s+)?(?:przejdź|przechodzimy|przejdźmy|idź|idziemy|możemy\s+(?:przejść|iść)|kontynuuj\p{L}*|dalej)|(?:proszę\s+)?(?:przejdź|przechodzimy|przejdźmy|idź|idziemy|możemy\s+(?:przejść|iść)))(?:\s+(?:dalej|do\s+(?:następnego|kolejnego)\s+(?:etapu|kroku)|z\s+(?:pismem|pracą)|pismo|pracę))?[\s.!]*$/iu;
// A reply that changes the result is not a confirmation ("nie", "popraw", "porzuć ścieżkę D");
// with what to change (REVISE) it sends the step back with remarks.
// Deepening ("pogłęb analizę kary umownej", "rozwiń", "doprecyzuj") and a change of facts ("korekta:
// umowę zawarto 5 maja") are remarks to the step too (user 2026-12-21: they went to a general answer and
// the step stayed as it was).
const REVISE =
  /(?<![\p{L}])(?:uwagi|popraw\p{L}*|zmie[nń]\p{L}*|modyfik\p{L}*|porzu\p{L}*|usuń|dodaj|uzupełnij\p{L}*|pogłęb\p{L}*|rozwi[nń]\p{L}*|doprecyzuj|uszczegółów\p{L}*|rozszerz|uwzględnij|weź\s+pod\s+uwagę|korekt\p{L}*|sprostow\p{L}*|pomyłk\p{L}*|pomylił\p{L}*|błędnie)(?![\p{L}])/iu;
const CHANGE = /(?<![\p{L}])(?:nie|popraw\p{L}*|zmie[nń]\p{L}*|modyfik\p{L}*|porzu\p{L}*|usuń|dodaj|uzupełnij\p{L}*|wstrzymaj|zatrzymaj|stop)(?![\p{L}])/iu;

// An option other than a) of the report's choice ("b", "C", "B) Nie — zakończ…"), or a refusal
// with its reason ("Nie, wolę ścieżkę D"): the step runs again on it, as the skill's model
// answers it. A bare "nie" says nothing to run on: the app asks what to change.
const CHOICE = /^[b-f](?:\)|[.:,—–-]|\s|$)/iu;
const REFUSAL_WITH_REASON = /^nie(?![\p{L}])[\s,.:;—–-]+\p{L}[^]*\p{L}{3}/iu;

/** A bare "nie" to the pipeline's question: not small talk; the step's gate asks what to change. */
export function bareRefusal(message: string): boolean {
  return /^nie(?![\p{L}])[\s.!]*$/iu.test(message.trim());
}

// "a) Akceptuję pismo jako DRAFT …", "przyjmuję projekt jako szkic": the draft taken as it is. Over a
// reviewer's PEER-STOP the review is not run again for it (live CLI test 2026-12-17: the 330-character
// option a) went unrecognised and CP-PEER ran again, 878 s).
const DRAFT_ACCEPTED =
  /(?<![\p{L}])(?:akceptuj\p{L}*|przyjmuj\p{L}*|zatwierdzam|biorę)\s+(?:(?:to|ten|tę|projekt|pismo|wersj\p{L}*|obecn\p{L}*|bieżąc\p{L}*|(?:v|nr\s*)?\d{1,3})\s+){0,4}jako\s+(?:DRAFT|projekt\p{L}*|szkic\p{L}*|wersj\p{L}*\s+robocz\p{L}*)(?![\p{L}])/iu;
const OPTION_A_LIMIT = 2_000;

/** The text of the last "a) …" option an answer offered (its frame's box characters left out). */
function offeredOptionA(answer: string): string {
  const at = [...answer.matchAll(/^[\s│|>*_-]*a\)\s/gmu)].at(-1);
  return at ? answer.slice(at.index, at.index + 400).split(/^[\s│|>*_-]*b\)\s/mu)[0]!.replace(/[│|\s]+/gu, " ").trim() : "";
}

export function acceptsDraftAsIs(message: string, previousAnswer = ""): boolean {
  const text = /^\s*a\s*[).:]?\s*$/iu.test(message) ? offeredOptionA(previousAnswer) : message.trim();
  return text.length <= OPTION_A_LIMIT && DRAFT_ACCEPTED.test(text) && !/\?\s*$/u.test(text);
}

export function pleadingChatReply(message: string): PleadingChatReply | null {
  const text = message.trim();
  // The chat's button for option a) sends its whole text, which may be long and name what stays
  // open ("faktów, których nie podałem"): an acceptance, not a change.
  if (text.length <= OPTION_A_LIMIT && /^a\)\s/iu.test(text) && /(?<![\p{L}])(?:tak|akceptuj\p{L}*|zatwierdzam|potwierdzam)(?![\p{L}])/iu.test(text)) return "ACCEPT";
  if (!text || text.length > 300) return null;
  if (CHOICE.test(text) || REFUSAL_WITH_REASON.test(text)) return "REVISE";
  const finish = FINISH.test(text);
  const withoutFinish = text.replace(FINISH, " ");
  if (REVISE.test(withoutFinish) && !/\?\s*$/u.test(text)) return "REVISE";
  if (CHANGE.test(withoutFinish)) return null;
  if (finish) return "FINISH";
  return ACCEPT.test(text) || MOVE_ON.test(text) || APPROVES_PROPOSAL.test(text) ? "ACCEPT" : null;
}

// A statement of facts at a pending step ("Pozwany zapłacił 3 000 zł 1 lipca.") supplements the step:
// not the chat's own continuation, no question (user 2026-12-21: it went to a general answer).
function statesFacts(message: string): boolean {
  const text = message.trim();
  return text.length >= 25 && !/\?\s*$/u.test(text) && !/^\s*(?:kontynuuj|dosyłam|przejdź|dokończ)(?![\p{L}])/iu.test(text);
}

// "tak. K. 229: brak danych" to a frame that asked "Pytanie (bez blokady): …": the step is confirmed and
// the answer goes on with the next step (the reply is quoted to it); before, the step ran again for it
// (live replica test 2026-12-22). Without the thread's history (a client sending only the message) "tak" is
// what the user said. A reservation ("tak, ale …") still sends the step back.
const CONFIRMED_WITH_ANSWER = /^(?:tak|ok|okej|okay|dobrze|zgoda|zatwierdzam|potwierdzam|akceptuj\p{L}*)[\s]*[,.!:;—–-]+\s*\p{L}/iu;
const RESERVATION = /(?<![\p{L}])(?:ale|jednak|jednakże|najpierw|zanim|pod\s+warunkiem|z\s+wyjątkiem|oprócz|wstrzymaj|zatrzymaj|stop)(?![\p{L}])/iu;

// "Zatwierdzam CP-1b, idziemy obroną warstwową zgodnie z rekomendacją.": the pending step approved by name (or
// "krok", "etap", "rekomendację"), what follows goes on to the next step. It was taken for facts added to the
// step, which ran again and asked for the approval a second time (live pleading 2026-12-22).
const NAMED_APPROVAL = /^(?:(?:tak|ok|dobrze)[\s,.!–-]+)?(?:zatwierdzam|akceptuj(?:ę|emy)|potwierdzam)\s+(?:(CP-[\p{L}\d]+(?:-[\p{L}\d]+)*)|(?:(?:ten|tę|ta|całą|twoją|pana|pani)\s+)?(?:krok|etap|rekomendacj\p{L}*|obron\p{L}*))(?![\p{L}\d])/iu;
const OTHER_CHOICE = /(?<![\p{L}])(?:zamiast|inn(?:ą|y|e|ego)|wol(?:ę|imy)|bez)(?![\p{L}])/iu;

function approvesNamedStep(message: string, pending: ProcessPleadingCheckpoint | null | undefined): boolean {
  const text = message.trim();
  const match = NAMED_APPROVAL.exec(text);
  if (!match || !pending || text.length > 300 || /\?\s*$/u.test(text)) return false;
  if (match[1] && match[1].toLocaleLowerCase("pl") !== pending.toLocaleLowerCase("pl")) return false;
  return !RESERVATION.test(text) && !CHANGE.test(text) && !REVISE.test(text) && !OTHER_CHOICE.test(text);
}

function confirmsWithAnswer(message: string, previousAnswer: string, pending?: ProcessPleadingCheckpoint | null): boolean {
  const text = message.trim();
  if (approvesNamedStep(text, pending)) return true;
  return CONFIRMED_WITH_ANSWER.test(text) && !RESERVATION.test(text) && !/\?\s*$/u.test(text) && (!previousAnswer.trim() || NON_BLOCKING_QUESTION.test(previousAnswer.slice(-3_500)));
}

export type PleadingChatReplyResult = {
  state: ProcessPleadingState;
  note: string | null;
  // The step sent back with the reply as its remarks (stored with the draft for its next run).
  revision?: { checkpoint: ProcessPleadingCheckpoint; remarks: string };
};

// pisma-procesowe-v3 §7.2: a change of facts after the draft runs the attack on the draft and W3
// again. The user asks for it ("ponów atak"), or confirms the step whose frame proposes it
// ("➡️ Kontynuować (ponowienie CP-ATAK → W3.1)?" + "tak"); before, the app went on to W3.
const REOPEN_REQUEST =
  /(?<![\p{L}])(?:ponów|powtórz|wróć\s+do|otwórz\s+ponownie)\p{L}*\s+(?:etap\s+)?(?:CP-ATAK|atak\p{L}*|ATAK-NA-DRAFT)/iu;
const REOPEN_PROPOSED =
  /(?:ponowi\p{L}*|powtórz\p{L}*|ponown\p{L}*)\s+(?:\p{L}+\s+){0,2}(?:\[?CP-ATAK|ATAK-NA-DRAFT)|(?:CP-ATAK|ATAK-NA-DRAFT)\]?\s*\(?\s*do\s+ponowienia/iu;

// The previous answer asked the user (a step waiting for facts or a decision): the reply answers it.
function askedTheUser(previousAnswer: string): boolean {
  const tail = previousAnswer.trim().slice(-600);
  return tail.includes("[CZEKAM NA ODPOWIEDŹ]") || /\?\s*(?:\*\*)?\s*$/u.test(tail);
}

/** The first open step after the attack on the draft that writes the letter's text. */
export function nextTextStep(state: ProcessPleadingState): ProcessPleadingCheckpoint | null {
  return PROCESS_PLEADING_CHECKPOINTS.find((checkpoint) => checkpoint !== "CP-ATAK" && writesPleading(checkpoint) && state.checkpoints[checkpoint] === "OPEN") ?? null;
}

export function reopensDraft(message: string): boolean {
  return REOPEN_REQUEST.test(message);
}

/** The assistant's last answer in the web's history ("Asystent: …"), or "". */
export function lastAssistantTurn(query: string): string {
  return assistantAnswers(query).at(-1) ?? "";
}

/** The state after the reply, and a line for the answer saying what the reply did. */
export function applyPleadingChatReply(
  input: ProcessPleadingState,
  message: string,
  at = new Date().toISOString(),
  previousAnswer = "",
  // The message answers the step (answersPleadingStep): a long answer to the step's questions
  // ("1. … 2. … Przejdź dalej") sends the step back with it as remarks (live CLI test 2026-12-20:
  // over 300 characters it went the general way, "Ta odpowiedź nie zmienia etapów pisma").
  answersStep = false
): PleadingChatReplyResult {
  let state = validateProcessPleadingState(input);
  const short = pleadingChatReply(message);
  const reply: PleadingChatReply | null =
    short ?? (answersStep && confirmsWithAnswer(message, previousAnswer, state.pendingCheckpoint) && state.pendingCheckpoint && state.mode === "CHECKPOINT" ? "ACCEPT" : null) ??
    (answersStep && (message.trim().length > 300 || statesFacts(message)) && state.pendingCheckpoint && state.mode === "CHECKPOINT" ? "REVISE" : null);
  const attackDone = state.checkpoints["CP-ATAK"] === "CLOSED" || state.checkpoints["CP-ATAK"] === "NA";
  // The proposal is the frame's own prompt: the last lines of the previous answer.
  const proposed = reply === "ACCEPT" && REOPEN_PROPOSED.test(previousAnswer.slice(-1500));
  if (attackDone && ["W3", "FINAL"].includes(state.stage) && (REOPEN_REQUEST.test(message) || proposed)) {
    const done: string[] = [];
    if (proposed && state.pendingCheckpoint && state.mode === "CHECKPOINT") {
      done.push(`etap ${state.pendingCheckpoint} potwierdzony`);
      state = confirmProcessCheckpoint(state, state.pendingCheckpoint, at);
    }
    state = reopenProcessPleadingDraft(state, `ponowienie ataku na projekt po zmianie faktów (§7.2): ${message.trim().slice(0, 200)}`, at);
    done.push("projekt wraca do W2: CP-ATAK, CP-QUALITY, CP-AUDYT i CP-PEER wykonuję ponownie (pisma-procesowe-v3 §7.2)");
    return { state, note: `Twoja odpowiedź: ${done.join("; ")}.` };
  }
  if (!reply || state.stage === "FINAL") return { state, note: null };
  // A language remark opens no closed step: the next step that writes the text gets it.
  if (reply === "REVISE" && !state.pendingCheckpoint && languageRemark(message)) {
    const next = nextTextStep(state);
    if (next && next === nextRequiredProcessCheckpoint(state)) return { state, note: `Twoja odpowiedź: poprawki językowe wprowadzam w etapie ${next}; zamkniętych etapów nie otwieram.`, revision: { checkpoint: next, remarks: message.trim() } };
  }
  const done: string[] = [];
  // Only an answer to the question the pipeline asked moves it: "INFORMACJA PRZED STARTEM" (a/b)
  // or a step waiting for confirmation. "Przygotuj pismo" at the start is the request itself.
  if (reply === "REVISE") {
    // AUTO (comparison with the chat 2026-12-21): no step waits for confirmation, so remarks went on to
    // the next step and the step they are about was never run again. Remarks to the work shown (not an
    // answer to a question the step asked, not a choice) send the last closed step back with them; the
    // steps after it open again, as a confirmation-mode step sent back does with its remarks.
    if (state.mode === "AUTO" && short === "REVISE" && !CHOICE.test(message.trim()) && !askedTheUser(previousAnswer)) {
      const last = [...PROCESS_PLEADING_CHECKPOINTS].reverse().find((checkpoint) => state.checkpoints[checkpoint] === "CLOSED");
      if (!last) return { state, note: null };
      const reopened = PROCESS_PLEADING_CHECKPOINTS.filter(
        (checkpoint) => PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint) > PROCESS_PLEADING_CHECKPOINTS.indexOf(last) && state.checkpoints[checkpoint] === "CLOSED"
      );
      return {
        state: reopenProcessPleadingFrom(state, last, `uwagi użytkownika w trybie automatycznym: ${message.trim().slice(0, 200)}`, at),
        note: `Twoja odpowiedź: etap ${last} wykonuję ponownie z Twoimi uwagami${reopened.length ? `; etapy po nim (${reopened.join(", ")}) zostały otwarte ponownie` : ""}.`,
        revision: { checkpoint: last, remarks: message.trim() }
      };
    }
    if (!state.pendingCheckpoint || state.mode !== "CHECKPOINT") return { state, note: null };
    const checkpoint = state.pendingCheckpoint;
    return {
      state: requestProcessCheckpointRevision(state, checkpoint, at),
      note: `Twoja odpowiedź: etap ${checkpoint} wykonuję ponownie ${CHOICE.test(message.trim()) ? `z Twoim wyborem «${message.trim().slice(0, 80)}»` : short ? "z Twoimi uwagami" : "z Twoimi odpowiedziami na jego pytania"}.`,
      revision: { checkpoint, remarks: message.trim() }
    };
  }
  if (state.stage === "CG_ACCEPTANCE") {
    if (reply !== "ACCEPT") return { state, note: null };
    state = acceptProcessPleadingStart(state, at);
    done.push("start pisma zaakceptowany");
  }
  else if (state.pendingCheckpoint && state.mode === "CHECKPOINT") {
    const checkpoint = state.pendingCheckpoint;
    state = confirmProcessCheckpoint(state, checkpoint, at);
    done.push(`etap ${checkpoint} potwierdzony${short ? "" : ", Twoją odpowiedź uwzględniam w kolejnym etapie"}`);
  } else return { state, note: null };
  if (reply === "FINISH" && state.stage !== "FINAL") {
    const open = (Object.entries(state.checkpoints) as [ProcessPleadingCheckpoint, string][])
      .filter(([, status]) => status === "OPEN")
      .map(([checkpoint]) => checkpoint);
    done.push(
      `plik .docx powstanie dopiero po zamknięciu wszystkich etapów z Twoim potwierdzeniem (pisma-procesowe-v3: ZAKAZ-CP, ZAKAZ-12)` +
        (open.length ? `; zostało ${open.length}: ${open.join(", ")}` : "") +
        `; projekt pisma po etapie W2 możesz pobrać wcześniej jako DRAFT — NIEZWERYFIKOWANY (INFORMACJA WARUNKOWA)`
    );
  }
  if (!done.length) return { state, note: null };
  return { state, note: `Twoja odpowiedź: ${done.join("; ")}.` };
}

// The panel's "Kontynuuj" message: the turn that runs the pipeline's next or open step.
export const PLEADING_CONTINUATION = "Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem.";
const USER_TURN = "\n\nUżytkownik: ";

/**
 * A short reply in a pleading thread ("tak", "c", "B) …") runs the step as the panel's
 * "Kontynuuj" does, with the reply quoted: alone, the model took "tak" for the whole task and
 * ran no step (G39H: AUTOMAT-STANOW / SELF-CHECK-PISMA not read, workflow BLOCKED).
 */
export function pleadingContinuationQuery(query: string, reply: string): string {
  const turn = `${PLEADING_CONTINUATION} Odpowiedź użytkownika na poprzedni etap: «${reply.trim()}»`;
  const at = query.lastIndexOf(USER_TURN);
  if (at >= 0) return query.slice(0, at + USER_TURN.length) + turn;
  const envelope = /^__LEX_SKILLS_V1__ [^\n]*\n/u.exec(query)?.[0] ?? "";
  return envelope + turn;
}
