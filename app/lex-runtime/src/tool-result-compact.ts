import type { NormalizedToolCall, NormalizedToolResult } from "./providers/types.js";

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// A shorter repetition costs less than the words pointing to its first copy.
const WORTH = 160;

/**
 * What the model reads from a provision check, without its repetitions. A verification of several articles of one act
 * gives every article the act's whole list of amendments, the same instruction and the address that stands in its
 * marker again; over one recorded claim that was 115 of 1 432 thousand characters of results, read again with every
 * further step. The first copy stays; a later one names the provision it stands at. The wording, the marker, the
 * amending points of the article (articleChanges) and every status stay at each provision.
 *
 * Only for what goes to the model: the application's own checks read the full results before this. One instance per
 * conversation with the model, as a reference needs its first copy there.
 */
export class ToolResultCompactor {
  private readonly amendments = new Map<string, string>();

  compact(content: string): string {
    if (!content.startsWith("{") || !content.includes('"marker"')) return content;
    let body: unknown;
    try {
      body = JSON.parse(content);
    } catch {
      return content;
    }
    if (!isObject(body)) return content;
    const list = Array.isArray(body.results) ? body.results.filter(isObject) : [];
    const items = list.length ? list : [body];
    const instructions = new Map<string, string>();
    if (typeof body.instruction === "string" && list.length) instructions.set(body.instruction, "początku tego wyniku");
    for (const item of items) {
      const claim = typeof item.claim === "string" ? item.claim : "";
      if (!claim) continue;
      if (typeof item.sourceLink === "string" && typeof item.marker === "string" && item.marker.includes(`${item.sourceLink},`)) delete item.sourceLink;
      if (list.length) for (const field of ["instruction", "amendmentInstruction"]) {
        const text = item[field];
        if (typeof text !== "string" || text.length < WORTH) continue;
        const first = instructions.get(text);
        if (first) item[field] = `Jak przy ${first}.`;
        else instructions.set(text, claim);
      }
      const freshness = isObject(item.freshness) ? item.freshness : null;
      if (!freshness || !Array.isArray(freshness.amendments)) continue;
      const act = typeof freshness.currentEli === "string" ? freshness.currentEli : "";
      const key = JSON.stringify([act, freshness.amendments]);
      if (key.length < WORTH) continue;
      const first = this.amendments.get(key);
      if (first) freshness.amendments = `Te same zmiany aktu ${act} co przy ${first} (${freshness.amendments.length}).`;
      else this.amendments.set(key, claim);
    }
    return JSON.stringify(body);
  }
}

/** The tools of one conversation with the model, their provision results compacted. */
export function compactToolResults(
  run: (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]>
): (calls: NormalizedToolCall[]) => Promise<NormalizedToolResult[]> {
  const compactor = new ToolResultCompactor();
  return async (calls) => (await run(calls)).map((result) => ({ ...result, content: compactor.compact(result.content) }));
}
