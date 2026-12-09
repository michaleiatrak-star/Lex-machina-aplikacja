import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { saveToPath, validateSaveAsPath } from "./download-save.js";
const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function root() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-save-as-"));
    roots.push(dir);
    return dir;
}
describe("Zapisz jako: the path from the native dialog", () => {
    it("writes the chosen file and replaces one the dialog confirmed", async () => {
        const target = path.join(root(), "lex-nieprawidlowosci.jsonl");
        fs.writeFileSync(target, "old");
        await expect(saveToPath(target, Buffer.from("{}\n"))).resolves.toEqual({ path: target, filename: "lex-nieprawidlowosci.jsonl" });
        expect(fs.readFileSync(target, "utf8")).toBe("{}\n");
    });
    it("refuses a relative path, a missing folder, a folder and another file type", async () => {
        const dir = root();
        await expect(validateSaveAsPath("pismo.docx")).rejects.toThrow("DOWNLOAD_TARGET_INVALID");
        await expect(validateSaveAsPath(path.join(dir, "brak", "pismo.docx"))).rejects.toThrow("DOWNLOAD_TARGET_FOLDER_MISSING");
        fs.mkdirSync(path.join(dir, "x.pdf"));
        await expect(validateSaveAsPath(path.join(dir, "x.pdf"))).rejects.toThrow("DOWNLOAD_TARGET_INVALID");
        await expect(validateSaveAsPath(path.join(dir, "x.exe"))).rejects.toThrow("DOWNLOAD_FILE_TYPE_NOT_ALLOWED");
        await expect(validateSaveAsPath(path.join(dir, "orzeczenia.lexcl.gz"))).resolves.toBe(path.join(dir, "orzeczenia.lexcl.gz"));
    });
});
