// Pages of ELI and MSZ scans read once by OCR and kept in the repository (core-law-ocr/): the copy
// of the acts shipped with the installer has their text without an OCR engine in the build. One file
// per PDF, named by its SHA-256, so a file replaced at the source is read again and nothing else is.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { OcrEngine, OcrPageResult } from "./document-ingestion.js";

// [text, x0, y0, x1, y1] or, for a stamp, with a sixth element 1.
type PreparedLine = [string, number, number, number, number] | [string, number, number, number, number, 1] | [string];
type PreparedFile = { pages: Record<string, PreparedLine[]> };

/** The build has no text of this page; the installed application reads it with its own OCR. */
export const NOT_PREPARED = "OCR_PAGE_NOT_PREPARED";

export class PreparedOcr implements OcrEngine {
  constructor(
    private readonly directory: string,
    // Reads the pages not kept yet (preparing a new scan); null: only the kept ones.
    private readonly engine: OcrEngine | null = null
  ) {}

  private fileOf(data: Uint8Array): string {
    return path.join(this.directory, `${createHash("sha256").update(data).digest("hex")}.json`);
  }

  holdsFile(sha256: string): boolean {
    if (this.engine) return true;
    return fs.existsSync(path.join(this.directory, `${sha256}.json`));
  }

  holdsPages(data: Uint8Array, pages: number[]): boolean {
    if (this.engine) return true;
    const file = this.fileOf(data);
    if (!fs.existsSync(file)) return false;
    const kept = JSON.parse(fs.readFileSync(file, "utf8")) as PreparedFile;
    return pages.every((page) => Boolean(kept.pages[page]));
  }

  async recognizePages(data: Uint8Array, pages: number[], onPage?: (done: number) => void): Promise<OcrPageResult[]> {
    const file = this.fileOf(data);
    const kept: PreparedFile = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as PreparedFile) : { pages: {} };
    const missing = pages.filter((page) => !kept.pages[page]);
    if (missing.length) {
      if (!this.engine) throw new Error(`${NOT_PREPARED}: ${missing.join(", ")}`);
      for (const result of await this.engine.recognizePages(data, missing)) {
        kept.pages[result.page] = result.lines?.length
          ? result.lines.map((line) => {
              const box = (line.box ?? []).map(Math.round);
              return [line.text, ...box, ...(box.length && line.stamp ? [1] : [])] as PreparedLine;
            })
          : result.text.split("\n").map((text) => [text] as PreparedLine);
      }
      fs.mkdirSync(this.directory, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(kept)}\n`);
      fs.renameSync(`${file}.tmp`, file);
    }
    onPage?.(pages.length);
    return pages.map((page) => {
      const lines = kept.pages[page]!;
      return {
        page,
        text: lines.map(([text]) => text).join("\n"),
        lines: lines.map((line) => ({
          text: line[0],
          ...(line.length > 1 ? { box: line.slice(1, 5) as [number, number, number, number] } : {}),
          ...(line.length > 5 ? { stamp: true } : {})
        })) as NonNullable<OcrPageResult["lines"]>
      };
    });
  }
}
