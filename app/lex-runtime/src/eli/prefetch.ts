// Reads ahead the acts of a list, a few at once: the copy asks for one act after another, and a treaty's file has
// up to 30 MB (2100 treaties and statutes without a consolidated text took over three hours one by one, 2026-12-31).
// Every answer is given once and only from memory; a failed read ahead is asked again by the copy itself.
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Held = { status: number; type: string; body: ArrayBuffer };

const ACT = /^(.*\/acts\/((?:DU|MP)\/\d{4}\/\d+))(\/.*)?$/u;

export function prefetchingFetch(fetcher: Fetch, elis: string[], ahead = 10, timeoutMs = 120_000): Fetch {
  const place = new Map(elis.map((eli, index) => [eli, index]));
  const held = new Map<string, Promise<Held | null>>();
  let next = 0;
  const read = (url: string): Promise<Held | null> => {
    const answer = (async () => {
      const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) return null;
      return { status: response.status, type: response.headers.get("content-type") ?? "", body: await response.arrayBuffer() };
    })().catch(() => null);
    held.set(url, answer);
    return answer;
  };
  const start = async (base: string): Promise<void> => {
    const meta = await read(base);
    if (!meta) return;
    try {
      const act = JSON.parse(new TextDecoder().decode(meta.body)) as { type?: string; textHTML?: boolean; textPDF?: boolean };
      // A statute's links (what amended it, its consolidated text) are asked right after its text.
      if (act.type === "Ustawa") void read(`${base}/references`);
      if (act.textHTML === true) void read(`${base}/text.html`);
      // The PDF is asked for when the HTML has no articles: read ahead only where there is no HTML.
      else if (act.textPDF === true) void read(`${base}/text.pdf`);
    } catch {
      // Not the answer expected: the copy reads it itself.
    }
  };
  return async (url, init) => {
    const act = ACT.exec(url);
    const at = act ? place.get(act[2]!) : undefined;
    if (act && at !== undefined) {
      // What was read ahead for acts already passed is not kept.
      for (const key of held.keys()) if ((place.get(ACT.exec(key)![2]!) ?? 0) < at) held.delete(key);
      for (next = Math.max(next, at + 1); next <= at + ahead && next < elis.length; next += 1) void start(url.slice(0, url.indexOf(act[2]!)) + elis[next]!);
      const ready = held.get(url);
      if (ready) {
        held.delete(url);
        const answer = await ready;
        if (answer) return new Response(answer.body, { status: answer.status, headers: { "content-type": answer.type } });
      }
    }
    return fetcher(url, init);
  };
}
