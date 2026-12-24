import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("./MatterChatApp.tsx", import.meta.url), "utf8");
const thread = readFileSync(new URL("./case-thread.ts", import.meta.url), "utf8");

describe("sending from the case chat during a case switch", () => {
  it("gates click, Enter, direct execution and queued sends on hydration", () => {
    expect(app).toMatch(/const canSend =[\s\S]*?\bthreadReady\b[\s\S]*?;/u);
    // Between steps of a running path the send button stays on for an interjection (queued).
    expect(app).toContain("disabled={!canSend && !canQueueInterjection}");
    expect(app).toContain("onClick={() => (canSend ? void sendMessage() : queueInterjection())}");
    expect(app).toContain("if (canSend) void sendMessage();");
    expect(app).toMatch(/async function sendMessage\(\): Promise<void> \{\s*if \(!canSend\) return;/u);
    expect(app).toMatch(/async function executeMessage\([\s\S]*?!threadReady \|\|\s*!isCurrentThreadCase\(\)/u);
    expect(app).toMatch(/pendingFirstMessage\?\.caseId === caseId &&[\s\S]*?threadReady &&/u);
    expect(app).toContain("executing || !threadReady || deterministicAction !== pendingSkillSwitch.action");
  });

  it("binds each model request to a writable selected case", () => {
    expect(app).toContain("(!caseId || canWriteCase(selectedCase))");
    // No case chosen: one message makes the case and is sent to it, in an office account too.
    expect(app).toMatch(/if \(!caseId\) \{\s*try \{\s*const createdCaseId = await createLocalCase\(questionTitle\(plain\)\)/u);
    expect(app).toContain("setPendingFirstMessage({ caseId: createdCaseId, text: plain })");
    expect(app).toMatch(/async function executeCaseMessage\([\s\S]*?!caseId \|\|[\s\S]*?!canWriteCase\(selectedCase\)/u);
    expect(app).toContain("if (!isCurrentThreadCase() || caseTarget.current !== caseId) return;");
    expect(app).toMatch(/await executeSession\([\s\S]*?knowledge: \{\s*caseId,/u);
  });

  it("ignores unrelated responses and keeps retry independent of the composer draft", () => {
    expect(thread).toContain("if (cancelled || caseRef.current !== caseId) return;");
    expect(thread).toContain("if (result.caseId !== caseId) throw");
    expect(thread).toContain("const ready = !caseId || loadedCaseId === caseId;");
    expect(thread).toContain("loadedCaseId === caseId ? messages : caseId ? NO_MESSAGES : [welcome]");
    expect(thread).toContain("loading: !ready && !loadError");
    expect(app).toContain("onClick={retryThreadLoad}");
  });
});
