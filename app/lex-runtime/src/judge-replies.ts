/**
 * The judges' replies within one answer. After a correcting round the checks run again on the whole
 * text, though it changes a sentence or two: the same provisions with the same claims went to the
 * model a second time (claim 2026-12-25: six of seven inputs the same, 10 s and 43 thousand tokens).
 * Only a reply with verdicts is kept; an error or a reply without them is asked for again.
 */
export function judgeReplies(ask: (system: string, content: string) => Promise<string>): (system: string, content: string) => Promise<string> {
  const kept = new Map<string, string>();
  return async (system, content) => {
    const key = `${system}\u0000${content}`;
    const known = kept.get(key);
    if (known !== undefined) return known;
    const reply = await ask(system, content);
    if (/"verdicts"\s*:\s*\[\s*\{/u.test(reply)) kept.set(key, reply);
    return reply;
  };
}
