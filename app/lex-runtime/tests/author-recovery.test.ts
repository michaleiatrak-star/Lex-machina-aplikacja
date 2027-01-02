import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createECDH } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { authorKeyFrom, seal } from "../src/auth/author-recovery.js";
import { LocalAuthService } from "../src/auth/service.js";
import { LocalAuthStore } from "../src/auth/store.js";

type Tool = {
  create(password: string): Promise<{ publicKey: string; file: string }>;
  open(file: string, password: string): Promise<unknown>;
  check(request: string): Promise<string>;
  answer(own: unknown, request: string): Promise<string>;
};
// The page the author really opens, its own script.
const page = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../tools/reset-hasla.html"), "utf8");
new Function(/<script>([\s\S]*)<\/script>/u.exec(page)![1]!)();
const tool = (globalThis as unknown as { lexResetTool: Tool }).lexResetTool;

const PASSWORD = "haslo-do-pliku-klucza";
const kdf = { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 };
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

async function setup(withKey = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-author-recovery-"));
  roots.push(root);
  const made = await tool.create(PASSWORD);
  const store = new LocalAuthStore({ rootDir: root });
  let now = Date.parse("2027-01-02T10:00:00Z");
  const service = new LocalAuthService(store, { kdf, clock: { now: () => now }, authorKey: withKey ? authorKeyFrom(made.publicKey) : null });
  const first = await service.bootstrap({ loginName: "anna", displayName: "Anna", password: "pierwsze-haslo" });
  return { store, service, first, made, later: (ms: number) => { now += ms; } };
}

const masterKey = async (service: LocalAuthService, sessionId: string) => service.withSessionUserMasterKey(sessionId, (key) => key.toString("hex"));

describe("password reset with the author's help", () => {
  it("sets a new password over the same key; the answer works once and only for its request", async () => {
    const { service, first, made, store } = await setup();
    const before = await masterKey(service, first.session.sessionId);
    const asked = service.requestAuthorRecovery("anna");
    expect(await tool.check(asked.request)).toBe(asked.check);
    expect(service.requestAuthorRecovery("anna").request).toBe(asked.request);
    const answer = await tool.answer(await tool.open(made.file, PASSWORD), asked.request);
    // Not a credential: it signs nobody in.
    await expect(service.login({ loginName: "anna", password: answer })).rejects.toThrow();
    await expect(service.recoverAccount({ loginName: "anna", recoveryCode: answer, newPassword: "drugie-haslo-1" })).rejects.toThrow();
    const done = await service.recoverWithAuthor({ loginName: "anna", answer, newPassword: "drugie-haslo-1" });
    expect(await masterKey(service, done.session.sessionId)).toBe(before);
    expect(done.recoveryCode).toMatch(/^LMR1_/u);
    await expect(service.login({ loginName: "anna", password: "pierwsze-haslo" })).rejects.toThrow();
    await service.login({ loginName: "anna", password: "drugie-haslo-1" });
    await expect(service.recoverWithAuthor({ loginName: "anna", answer, newPassword: "trzecie-haslo-1" })).rejects.toThrow("AUTHOR_RECOVERY_REQUEST_EXPIRED");
    service.requestAuthorRecovery("anna");
    await expect(service.recoverWithAuthor({ loginName: "anna", answer, newPassword: "trzecie-haslo-1" })).rejects.toThrow("INVALID_RECOVERY_CREDENTIALS");
    store.close();
  }, 30_000);

  it("the author never sees the user's key in the request", async () => {
    const { service, first, store } = await setup();
    const key = Buffer.from(await masterKey(service, first.session.sessionId), "hex");
    const row = JSON.parse(store.getAuthorRecovery(first.user.userId)!.envelope!) as Record<string, string>;
    const body = Buffer.from(service.requestAuthorRecovery("anna").request.slice(6), "base64url");
    for (const part of ["localSecret", "ciphertext"]) expect(body.includes(Buffer.from(row[part]!, "base64url"))).toBe(false);
    expect(body.includes(key)).toBe(false);
    store.close();
  }, 30_000);

  it("a late answer, a forged one and a switched-off account change nothing", async () => {
    const { service, first, made, store, later } = await setup();
    const asked = service.requestAuthorRecovery("anna");
    const requestKey = Buffer.from(asked.request.slice(6), "base64url").subarray(8, 73);
    const forged = "LMRO1-" + seal(requestKey, Buffer.alloc(32, 7), "lex-author-answer-v1").toString("base64url");
    await expect(service.recoverWithAuthor({ loginName: "anna", answer: forged, newPassword: "drugie-haslo-1" })).rejects.toThrow("INVALID_RECOVERY_CREDENTIALS");
    const answer = await tool.answer(await tool.open(made.file, PASSWORD), asked.request);
    later(73 * 3_600_000);
    await expect(service.recoverWithAuthor({ loginName: "anna", answer, newPassword: "drugie-haslo-1" })).rejects.toThrow("AUTHOR_RECOVERY_REQUEST_EXPIRED");
    const signed = await service.login({ loginName: "anna", password: "pierwsze-haslo" });
    const actor = service.authenticateAuthorization(`Bearer ${signed.sessionToken}`);
    expect(await service.setAuthorRecovery(actor, false)).toEqual({ available: true, enabled: false });
    await service.login({ loginName: "anna", password: "pierwsze-haslo" });
    expect(() => service.requestAuthorRecovery("anna")).toThrow("AUTHOR_RECOVERY_UNAVAILABLE");
    expect(() => service.requestAuthorRecovery("nikt")).toThrow("AUTHOR_RECOVERY_UNAVAILABLE");
    expect(first.user.userId).toBe(signed.user.userId);
    store.close();
  }, 30_000);

  it("a build without the author's key has no such reset", async () => {
    const { service, first, store } = await setup(false);
    expect(service.status()).not.toHaveProperty("authorRecovery");
    expect(service.authorRecoveryStatus(first.user.userId)).toEqual({ available: false, enabled: false });
    expect(() => service.requestAuthorRecovery("anna")).toThrow("AUTHOR_RECOVERY_UNAVAILABLE");
    store.close();
  }, 30_000);

  it("the author's tool refuses a wrong password and a request for another key", async () => {
    const { service, made, store } = await setup();
    await expect(tool.open(made.file, "inne-haslo-do-pliku")).rejects.toThrow("Nieprawidłowe hasło");
    const other = await tool.create(PASSWORD);
    await expect(tool.answer(await tool.open(other.file, PASSWORD), service.requestAuthorRecovery("anna").request)).rejects.toThrow("innego klucza");
    store.close();
  }, 30_000);

  it("only a point on the curve is a key", () => {
    const own = createECDH("prime256v1");
    expect(authorKeyFrom(own.generateKeys().toString("base64url"))?.keyId).toMatch(/^[0-9a-f]{16}$/u);
    expect(authorKeyFrom(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url"))).toBeNull();
    expect(authorKeyFrom("")).toBeNull();
  });
});
