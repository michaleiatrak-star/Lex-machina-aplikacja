import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthSessionManager } from "../src/auth/session-manager.js";
import { LocalAuthService } from "../src/auth/service.js";
import { LocalAuthStore } from "../src/auth/store.js";
import { LocalCaseAccessService } from "../src/case-access.js";
import { SecureCaseArtifactStore } from "../src/case-artifact-store.js";
import { LocalCaseFileStore } from "../src/case-file-store.js";
import { SecureCaseUploadStore } from "../src/case-secure-store.js";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { registerWorkspaceRoutes } from "../src/http/workspace-routes.js";

const roots: string[] = [];
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

const PASSWORD = "Fikcyjne haslo do testu 2026!";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// A finished pleading holds the case's data (CLEAR_PII): in a browser it could be previewed but not
// downloaded, because the card offered only files with symbols (user, 2026-12-27).
describe("a file of the case downloaded in a browser", () => {
  it("whole, under its Polish name, with the access its preview needs", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-item-download-"));
    roots.push(root);
    const store = new LocalAuthStore({ rootDir: root });
    const auth = new LocalAuthService(store, {
      sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }),
      kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 }
    });
    const cases = new LocalCaseAccessService(store, auth, new LocalCaseFileStore({ rootDir: root }));
    const artifacts = new SecureCaseArtifactStore({ rootDir: root });
    const app = express();
    app.use(express.json());
    registerWorkspaceRoutes(app, {
      authService: auth,
      caseAccessService: cases,
      uploads: new SecureCaseUploadStore({ rootDir: root }),
      artifacts,
      templates: { templatesDir: path.join(root, "templates"), listTemplates: async () => [], readTemplate: vi.fn() } as never,
      privacyVaults: { deleteDocumentVault: async () => false } as never,
      documentService: { forget: () => false },
      workspace: new EncryptedCaseWorkspaceStore({ rootDir: root }),
      rootDir: root
    });

    const signIn = async (loginName: string) => `Bearer ${(await auth.login({ loginName, password: PASSWORD })).sessionToken}`;
    await auth.bootstrap({ loginName: "admin", displayName: "Admin", password: PASSWORD });
    const ownerToken = await signIn("admin");
    const owner = auth.authenticateAuthorization(ownerToken);
    const { caseId } = await cases.createCase(owner, "Sprawa testowa");
    const analyst = await auth.createUser(owner, { loginName: "analityk", displayName: "Analityk", password: PASSWORD });
    await cases.grantAccess(owner, caseId, { userId: analyst.userId, role: "ANALYST", canReidentify: false });
    const outsider = await auth.createUser(owner, { loginName: "obcy", displayName: "Obcy", password: PASSWORD });
    expect(outsider.userId).toBeTruthy();

    const save = (sensitivity: "PROTECTED" | "CLEAR_PII", filename: string, data: Buffer) =>
      cases.withCaseDataKey(owner, caseId, "WRITE", (caseDataKey) =>
        artifacts.saveArtifact({ caseId, filename, mediaType: DOCX, data, caseDataKey, keyVersion: 1, sensitivity })
      );
    const clear = await save("CLEAR_PII", "Pozew o zapłatę.docx", Buffer.from("PK-pismo-z-danymi"));
    const symbols = await save("PROTECTED", "Pozew z symbolami.docx", Buffer.from("PK-pismo-z-symbolami"));

    const get = (token: string, itemId: string) =>
      request(app).get(`/api/cases/${caseId}/workspace/items/${itemId}/download`).set("Authorization", token)
        .buffer(true).parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => done(null, Buffer.concat(chunks)));
        });

    const mine = await get(ownerToken, clear.artifactId);
    expect(mine.status).toBe(200);
    expect(String(mine.body)).toBe("PK-pismo-z-danymi");
    expect(mine.headers["content-disposition"]).toBe(
      `attachment; filename="Pozew o zap_at_.docx"; filename*=UTF-8''${encodeURIComponent("Pozew o zapłatę.docx")}`
    );
    expect(mine.headers["cache-control"]).toBe("no-store");

    const analystToken = await signIn("analityk");
    expect((await get(analystToken, clear.artifactId)).status).toBe(403);
    expect(String((await get(analystToken, symbols.artifactId)).body)).toBe("PK-pismo-z-symbolami");
    for (const item of [clear, symbols]) expect((await get(await signIn("obcy"), item.artifactId)).status).toBeGreaterThanOrEqual(400);
    expect((await get("Bearer zly", clear.artifactId)).status).toBe(401);
    auth.close();
  });
});
