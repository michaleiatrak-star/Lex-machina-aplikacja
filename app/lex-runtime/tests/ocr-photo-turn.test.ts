import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// paddle_worker.photo_pixels: a phone stores an upright photo lying down with the turn in EXIF.
const python = process.env.LEX_OCR_PYTHON ?? "python3";
const ready = spawnSync(python, ["-c", "import paddleocr, PIL, numpy, fitz"]).status === 0;
const ocrDir = path.resolve(import.meta.dirname, "../../ocr");

describe("OCR: obrót zdjęcia z telefonu", () => {
  it.skipIf(!ready)("zdjęcie z EXIF 6 trafia do odczytu pionowo, bez EXIF zostaje bez zmian", () => {
    const script = `
import io, sys
from PIL import Image
sys.path.insert(0, sys.argv[1])
import paddle_worker as w
def pixels(turn):
    im = Image.new("RGB", (200, 100), (255, 255, 255))
    im.paste((255, 0, 0), (0, 0, 40, 100))
    exif = Image.Exif()
    if turn: exif[274] = turn
    out = io.BytesIO(); im.save(out, format="JPEG", exif=exif, quality=95); out.seek(0)
    return w.photo_pixels(Image.open(out))
a, b = pixels(6), pixels(None)
print(a.shape[:2], a[5, 50, 1] < 60, a[150, 50, 1] > 200, b.shape[:2])
`;
    const run = spawnSync(python, ["-c", script, ocrDir], { encoding: "utf8" });
    expect(run.stdout.trim().split("\n").at(-1)).toBe("(200, 100) True True (100, 200)");
  }, 120_000);
});
