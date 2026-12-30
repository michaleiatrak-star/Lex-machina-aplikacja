import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CoreLawIndex } from "../src/core-law-index.js";
import { NOT_PREPARED, PreparedOcr } from "../src/prepared-ocr.js";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "prepared-ocr-"));
const PDF = new Uint8Array([37, 80, 68, 70]);

describe("scan pages read once and kept", () => {
  it("reads only the pages not kept yet and gives the kept ones without an engine", async () => {
    const kept = dir();
    const read: number[][] = [];
    const engine = {
      recognizePages: async (_data: Uint8Array, pages: number[]) => {
        read.push(pages);
        return pages.map((page) => ({ page, text: `s ${page}`, lines: [
          { text: `Artykuł ${page}`, score: 0.98, box: [10.4, 20.6, 300, 40] as [number, number, number, number] },
          { text: "PIECZĘĆ", score: 0.5, box: [1, 2, 3, 4] as [number, number, number, number], stamp: true }
        ] }));
      }
    };
    await new PreparedOcr(kept, engine as never).recognizePages(PDF, [1]);
    await new PreparedOcr(kept, engine as never).recognizePages(PDF, [1, 2]);
    expect(read).toEqual([[1], [2]]);
    const [first, second] = await new PreparedOcr(kept).recognizePages(PDF, [2, 1]);
    expect(first).toMatchObject({ page: 2, text: "Artykuł 2\nPIECZĘĆ", lines: [{ text: "Artykuł 2", box: [10, 21, 300, 40] }, { stamp: true }] });
    expect(second!.page).toBe(1);
    // Another file, or a page nobody read: said so, never empty text.
    await expect(new PreparedOcr(kept).recognizePages(PDF, [3])).rejects.toThrow(NOT_PREPARED);
    await expect(new PreparedOcr(kept).recognizePages(new Uint8Array([1]), [1])).rejects.toThrow(NOT_PREPARED);
  });

  it("gives the index of the build the scan's articles, marked as read by OCR", async () => {
    const kept = dir();
    fs.writeFileSync(path.join(kept, `${createHash("sha256").update(PDF).digest("hex")}.json`), JSON.stringify({ pages: {
      1: [["Artykuł 1", 0, 0, 90, 10], ["Strony ustanawiają stosunki.", 0, 12, 90, 20]],
      2: [["Artykuł 2", 0, 0, 90, 10], ["Stosunki ustają za zgodą.", 0, 12, 90, 20]]
    } }));
    const pdf = { extract: async () => ({ text: "", pages: 2, bytes: 4, pageTexts: ["", ""] }) };
    const fetcher = async (url: string) =>
      url.endsWith("/text.pdf") ? new Response(PDF) : url.endsWith("/references") ? Response.json({}) : Response.json({ title: "Obwieszczenie dawne", status: "obowiązujący", textPDF: true });
    const index = new CoreLawIndex(dir(), fetcher as never, pdf as never, () => Date.parse("2026-12-30T10:00:00Z"), 0, new PreparedOcr(kept));
    index.load(dir());
    index.addUserAct({ currentEli: "DU/1965/900", baseEli: "DU/1965/900", title: "Umowa" }, "admin");
    for (let i = 0; i < 200 && !index.record("DU/1965/900"); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    const record = index.record("DU/1965/900")!;
    expect(record).toMatchObject({ textSource: "ocr", articleOrder: ["1", "2"], ocrPages: [1, 2] });
    expect(record.articles["2"]).toContain("ustają za zgodą");
  });
});
