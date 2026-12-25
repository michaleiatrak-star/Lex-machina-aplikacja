import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { parseRecognitionMemory, recognitionMemoryContent } from "../src/privacy/recognition-memory.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { noteRecognizerFailure } from "../src/privacy/gazetteer-ner.js";

const KEY = `1:${"a".repeat(64)}`;
const SPAN = { start: 8, end: 20, kind: "PERSON" as const, value: "Jan Kowalski" };
const caseId = `case_${"0a".repeat(16)}`;

describe("recognition kept with the case (live claim 2026-12-25: 318 s after a restart)", () => {
  it("is encrypted with the case key; another key, version or a broken file counts as none", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "rec-"));
    const store = new EncryptedCaseWorkspaceStore({ rootDir: root });
    const caseDataKey = randomBytes(32);
    const content = recognitionMemoryContent(new Map([[KEY, [SPAN]]]));
    expect(await store.getRecognitionMemory({ caseId, caseDataKey, keyVersion: 1 })).toBeNull();
    await store.saveRecognitionMemory({ caseId, caseDataKey, keyVersion: 1, content });
    const dir = path.join(root, "cases", caseId, "secure", "workspace");
    expect(readdirSync(dir)).toEqual(["recognition.lmr1"]);
    const file = path.join(dir, "recognition.lmr1");
    expect(readFileSync(file, "utf8")).not.toContain("Kowalski");
    expect(parseRecognitionMemory(await store.getRecognitionMemory({ caseId, caseDataKey, keyVersion: 1 })).get(KEY)).toEqual([SPAN]);
    expect(await store.getRecognitionMemory({ caseId, caseDataKey: randomBytes(32), keyVersion: 1 })).toBeNull();
    expect(await store.getRecognitionMemory({ caseId, caseDataKey, keyVersion: 2 })).toBeNull();
    writeFileSync(file, "{");
    expect(await store.getRecognitionMemory({ caseId, caseDataKey, keyVersion: 1 })).toBeNull();
  });

  it("findings of another version of the application are not used", () => {
    const other = JSON.stringify({ ...JSON.parse(recognitionMemoryContent(new Map([[KEY, [SPAN]]]))), version: "0.0.1" });
    expect(parseRecognitionMemory(other).size).toBe(0);
    expect(parseRecognitionMemory("null").size).toBe(0);
  });

  it("a new process reads a kept part from the case, and a part read with a failure is not kept", async () => {
    let calls = 0;
    let fail = false;
    const recognizer = {
      recognize: async (text: string) => {
        calls += 1;
        if (fail) noteRecognizerFailure();
        const start = text.indexOf("Jan Kowalski");
        return start < 0 ? [] : [{ ...SPAN, start, end: start + 12 }];
      }
    };
    type Inner = { chatRecognizerFor(model: string, kept?: { parts: ReturnType<typeof parseRecognitionMemory>; added: boolean }): { recognize(text: string): Promise<unknown> } };
    const start = () => new SafeSessionExecutor({ scan: () => [] } as never, {} as never, undefined, undefined, recognizer) as unknown as Inner;
    const text = "Powodem jest Jan Kowalski z Poznania.";
    const kept = { parts: parseRecognitionMemory(null), added: false };
    const first = await start().chatRecognizerFor("account/x", kept).recognize(text);
    expect(calls).toBe(1);
    expect(kept.added).toBe(true);
    const again = { parts: parseRecognitionMemory(recognitionMemoryContent(kept.parts)), added: false };
    expect(await start().chatRecognizerFor("account/x", again).recognize(text)).toEqual(first);
    expect(calls).toBe(1);
    expect(again.added).toBe(false);
    fail = true;
    await start().chatRecognizerFor("account/x", again).recognize(`${text} Pozwanym jest spółka.`);
    expect(calls).toBe(2);
    expect(again.added).toBe(false);
  });
});
