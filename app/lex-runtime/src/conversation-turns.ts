// The web sends the conversation as "Użytkownik: …" / "Asystent: …" turns, and the application puts the case
// memory before the latest user turn as one more "Asystent:" turn (case-chronology.ts queryWithChronology).
// That turn is no answer: read as one, it hid the question the user was replying to, so a step waiting for
// the user or an offered option was not recognised in a case with any memory (live run 2026-12-22).

export const CASE_MEMORY_TURN = "[Pamięć sprawy dołączona przez aplikację]";
const TURN_BOUNDARY = /\n\n(?=(?:Użytkownik|Asystent): )/u;
const ASSISTANT = "Asystent: ";

/** The assistant's answers in the conversation, oldest first, without the application's memory turn. */
export function assistantAnswers(query: string): string[] {
  return query
    .split(TURN_BOUNDARY)
    .filter((turn) => turn.startsWith(ASSISTANT) && !turn.startsWith(ASSISTANT + CASE_MEMORY_TURN))
    .map((turn) => turn.slice(ASSISTANT.length));
}
