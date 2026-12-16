import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The OCR worker registers the HEIC opener (pillow-heif), so Pillow reads an iPhone photo.
const python = process.env.LEX_OCR_PYTHON ?? process.env.LEX_NER_PYTHON ?? "python3";
const worker = path.resolve(__dirname, "../../ocr/paddle_worker.py");
let heif = false;
try {
  execFileSync(python, ["-c", "import pillow_heif"], { stdio: "ignore" });
  heif = true;
} catch {
  heif = false;
}

describe.runIf(heif)("HEIC in the OCR worker", () => {
  it("opens a HEIC photo with the worker's opener block, and not without it", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lex-heic-")), "photo.heic");
    execFileSync(python, ["-c", "import sys\nfrom pillow_heif import register_heif_opener\nregister_heif_opener()\nfrom PIL import Image\nImage.new('RGB', (64, 32), 'white').save(sys.argv[1])", file]);
    const source = fs.readFileSync(worker, "utf8");
    const block = /^try:[^\n]*HEIC[\s\S]*?^ {4}pass$/mu.exec(source)?.[0];
    expect(block).toBeTruthy();
    const open = (prefix: string) =>
      execFileSync(python, ["-c", `import sys\nfrom PIL import Image\n${prefix}\ntry:\n    print(Image.open(sys.argv[1]).size)\nexcept Exception:\n    print("UNREADABLE")`, file], { encoding: "utf-8" }).trim();
    expect(open("")).toBe("UNREADABLE");
    expect(open(block!)).toBe("(64, 32)");
  });
});
