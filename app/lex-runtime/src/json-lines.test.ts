import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { jsonLines, packageLine } from "./json-lines.js";

describe("JSON read line by line (EUREKA 239343, 2027-01-01)", () => {
  const item = { card: { sourceId: "1" }, text: "Uzasadnienie\u2028wniosku\u2029zażółć" };
  const read = async (chunks: Array<Buffer | string>) => {
    const lines: string[] = [];
    for await (const line of jsonLines(Readable.from(chunks))) lines.push(line);
    return lines;
  };

  it("a text with Unicode line separators stays one line, whatever the cuts between chunks", async () => {
    const bytes = Buffer.from(`${JSON.stringify(item)}\r\n${JSON.stringify(item)}`);
    for (const size of [1, 7, 4096]) {
      const chunks = Array.from({ length: Math.ceil(bytes.length / size) }, (_, n) => bytes.subarray(n * size, (n + 1) * size));
      expect((await read(chunks)).map((line) => JSON.parse(line) as unknown)).toEqual([item, item]);
    }
  });

  it("a written line has no separators of its own, so earlier versions read it whole", () => {
    const line = packageLine(JSON.stringify(item));
    expect(/[\u2028\u2029]/u.test(line)).toBe(false);
    expect(JSON.parse(line)).toEqual(item);
  });
});
