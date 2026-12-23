import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isBlockedAccountEmail } from "../src/auth/access-policy.js";
import { AuthSessionManager } from "../src/auth/session-manager.js";
import { LocalAuthService } from "../src/auth/service.js";
import { LocalAuthStore } from "../src/auth/store.js";

const PASSWORD = "Bardzo dlugie haslo testowe 2026";
const KDF = { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 };
const BLOCKED = { code: "ACCOUNT_DOMAIN_BLOCKED" };
const roots: string[] = [];

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-domain-"));
  roots.push(root);
  const store = new LocalAuthStore({ rootDir: root });
  const sessionManager = new AuthSessionManager({ scheduleExpiryTimers: false });
  return { store, service: new LocalAuthService(store, { sessionManager, kdf: KDF }) };
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("account domain block", () => {
  it("matches the domain and its subdomains, in any spelling of the address", () => {
    for (const address of ["a@siepomaga.pl", " A@SiePomaga.PL ", "a@siepomaga.pl.", "a@biuro.siepomaga.pl", "a@ｓiepomaga.pl"]) {
      expect(isBlockedAccountEmail(address), address).toBe(true);
    }
  });

  it("leaves other addresses, logins and look-alike domains alone", () => {
    for (const address of ["", undefined, null, "siepomaga", "siepomaga.pl", "siepomaga.pl@example.pl", "a@niesiepomaga.pl", "a@siepomaga.pl.example.com"]) {
      expect(isBlockedAccountEmail(address), String(address)).toBe(false);
    }
  });

  it("refuses the first account, a new account, the contact address and the sign-in", async () => {
    const { store, service } = setup();
    await expect(service.bootstrap({ loginName: "a@siepomaga.pl", displayName: "Test", password: PASSWORD })).rejects.toMatchObject(BLOCKED);
    const admin = await service.bootstrap({ loginName: "mecenas", displayName: "Mecenas", password: PASSWORD });
    await expect(service.createUser(admin, { loginName: "b@siepomaga.pl", displayName: "Test", password: PASSWORD })).rejects.toMatchObject(BLOCKED);
    await expect(service.prepareAccount({ loginName: "c@siepomaga.pl", displayName: "Test", password: PASSWORD }, () => null)).rejects.toMatchObject(BLOCKED);
    await expect(service.login({ loginName: "d@siepomaga.pl", password: PASSWORD })).rejects.toMatchObject(BLOCKED);

    // An account whose contact address was saved before the block: refused with the right password only.
    store.setProfile(admin.user.userId, { displayName: "Mecenas", email: "m@siepomaga.pl" }, new Date().toISOString());
    await expect(service.login({ loginName: "mecenas", password: "Zupelnie inne haslo 2026" })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(service.login({ loginName: "mecenas", password: PASSWORD })).rejects.toMatchObject(BLOCKED);
    store.setProfile(admin.user.userId, { displayName: "Mecenas", email: "m@example.pl" }, new Date().toISOString());
    await expect(service.login({ loginName: "mecenas", password: PASSWORD })).resolves.toMatchObject({ user: { loginName: "mecenas" } });
    service.close();
  });
});
