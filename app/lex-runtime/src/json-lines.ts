import { StringDecoder } from "node:string_decoder";

/**
 * JSON values one per line, cut only at "\n". node:readline also ends a line at U+2028 and U+2029, which JSON
 * leaves as they are inside a text: such a document of a package came in two broken halves and was lost
 * (EUREKA 239343, 2027-01-01).
 */
function cutter(): { push: (chunk: Buffer | string) => string[]; end: () => string[] } {
  const decoder = new StringDecoder("utf8");
  let held: string[] = [];
  return {
    push(chunk) {
      const text = typeof chunk === "string" ? chunk : decoder.write(chunk);
      const pieces = text.split("\n");
      held.push(pieces[0]!);
      if (pieces.length === 1) return [];
      const lines = [held.join(""), ...pieces.slice(1, -1)];
      held = [pieces.at(-1)!];
      return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
    },
    end() {
      const rest = held.join("") + decoder.end();
      held = [];
      return rest ? [rest] : [];
    }
  };
}

export async function* jsonLines(input: AsyncIterable<Buffer | string>): AsyncGenerator<string> {
  const lines = cutter();
  for await (const chunk of input) yield* lines.push(chunk);
  yield* lines.end();
}

/** The same for a program's output read as it comes; returns how to stop listening. */
export function onJsonLine(input: NodeJS.ReadableStream, handler: (line: string) => void): () => void {
  const lines = cutter();
  const data = (chunk: Buffer | string) => lines.push(chunk).forEach(handler);
  const end = () => lines.end().forEach(handler);
  input.on("data", data);
  input.once("end", end);
  return () => {
    input.off("data", data);
    input.off("end", end);
  };
}

/** A line of a package any reader takes whole, readline too: the two separators written as escapes. */
export const packageLine = (json: string): string => json.replace(/[\u2028\u2029]/gu, (sign) => (sign === "\u2028" ? "\\u2028" : "\\u2029"));
