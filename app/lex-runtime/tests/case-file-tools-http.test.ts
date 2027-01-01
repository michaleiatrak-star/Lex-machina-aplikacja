import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLexHttpApp } from "../src/http/app.js";
import { registerWorkspaceRoutes } from "../src/http/workspace-routes.js";
import { SecureCaseUploadStore } from "../src/case-secure-store.js";
import { SecureCaseArtifactStore } from "../src/case-artifact-store.js";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { LexSkillRegistry } from "../src/registry.js";
import { LocalAuthStore } from "../src/auth/store.js";
import { LocalAuthService } from "../src/auth/service.js";
import { AuthSessionManager } from "../src/auth/session-manager.js";
import { LocalCaseFileStore } from "../src/case-file-store.js";
import { LocalCaseAccessService } from "../src/case-access.js";
import type { DocumentService, PrivacyKeyEntry } from "../src/document-service.js";
import { portableDocumentTokens } from "../src/portable-document-tokens.js";
import {
  SESSION_EXECUTION_INTERNAL,
  type SessionExecutionRequest,
  type SessionExecutionResponse
} from "../src/session-executor.js";
import { writeJurisdictionManifest } from "./jurisdiction-fixture.js";

const DR = "dr-02-prawo-cywilne-rodzinne-gospodarcze";
const OUTSIDE = "doc_bbbbbbbbbbbbbbbbbbbbbbbb";
const TEXT = "[STRONA 2 · DIGITAL]\nTermin zapłaty upłynął, [PII:PERSON:0001] nie zapłacił.";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function registry(): LexSkillRegistry {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-files-http-"));
  roots.push(root);
  for (const name of ["prawny-router-v3", "prawo-polskie-v2", DR]) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, "SKILL.md"), `---\nname: ${name}\nversion: "1.0"\ndescription: "test"\n---\n# ${name}\n`);
  }
  fs.mkdirSync(path.join(root, "shared"), { recursive: true });
  fs.writeFileSync(path.join(root, "shared", "PRAWO-HARDGATE.md"), "# hard gate\n");
  writeJurisdictionManifest(root);
  fs.writeFileSync(path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"), DR + "\n");
  const result = new LexSkillRegistry(root);
  result.scan();
  return result;
}

function fixture(shareable = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-files-http-data-"));
  roots.push(root);
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, {
    sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }),
    kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 }
  });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);

  const hit = { caseId: "", documentId: OUTSIDE, chunkIndex: 2, pageStart: 2, pageEnd: 2, score: 5, text: TEXT };
  const caseKnowledgeSearch = {
    search: vi.fn(async (args: { caseId: string; shareableOnly?: boolean }) =>
      args.shareableOnly ? [] : [{ ...hit, caseId: args.caseId }]),
    listDocuments: vi.fn(async () => [{ documentId: OUTSIDE, totalPages: 2, chunks: 2 }])
  };
  const restored = new Set<string>();
  const rawName = "Jan Kowalski";
  const token = "[PII:PERSON:0001]";
  const keyEntries: PrivacyKeyEntry[] = [{ kind: "PERSON", value: rawName, token, forms: [], occurrences: 1 }];
  const version = {
    documentId: OUTSIDE,
    totalPages: 1,
    chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: token }],
    highlighted: [{ index: 1, pageStart: 1, pageEnd: 1, text: rawName, marks: [] }],
    entries: keyEntries,
    modelKey: null
  };
  const uploads = new SecureCaseUploadStore({ rootDir: root });
  const artifacts = new SecureCaseArtifactStore({ rootDir: root });
  const documentService = {
    privacyKey: vi.fn(() => keyEntries),
    anonymizedVersion: vi.fn(() => version),
    protectedTextVersion: vi.fn(() => {
      if (!shareable) throw new Error("SHAREABLE_PROTECTED_TEXT_REQUIRED");
      return { ...version, highlighted: [], entries: [], reviewed: true };
    }),
    addProtection: vi.fn(async () => version),
    removeProtection: vi.fn(async () => version),
    updateKeyForms: vi.fn(async () => version),
    updateKeyGrammar: vi.fn(async () => version),
    editProtectedText: vi.fn(async () => version),
    markReviewed: vi.fn(async () => version),
    pageScan: vi.fn(async () => ({ data: Buffer.from(rawName), mediaType: "image/png" })),
    restoreText: vi.fn((documentId: string, text: string) => ({
      text: documentId === OUTSIDE ? text.replace(token, rawName) : text, count: 1, unresolved: []
    })),
    restoreDocument: vi.fn(async (args: { documentId: string }) => {
      restored.add(args.documentId);
      return { documentId: args.documentId };
    }),
    resolveProtectedChunks: vi.fn(async (selection: { documentId: string; chunkIndices: number[] }, options?: { protectedOnly?: boolean }) => {
      if (options?.protectedOnly && !shareable) throw new Error("SHAREABLE_PROTECTED_TEXT_REQUIRED");
      if (!restored.has(selection.documentId)) throw new Error("UNKNOWN_LOCAL_DOCUMENT");
      return { documentId: selection.documentId, totalPages: 2, totalChars: TEXT.length, chunks: [{ index: 2, pageStart: 2, pageEnd: 2, text: TEXT }] };
    }),
    deanonymize: vi.fn((documentId: string, token: string) => {
      if (!restored.has(documentId)) throw new Error("Unknown local document.");
      return token.startsWith("[PII:PERSON:0001") ? "Jan Kowalski" : token;
    })
  } as unknown as DocumentService;

  const received: SessionExecutionRequest[] = [];
  const execute = vi.fn(async (input: SessionExecutionRequest) => {
    received.push(input);
    let answer = "Brak dostępu do akt.";
    if (input.caseFiles) {
      await input.caseFiles.search("termin zapłaty", 4);
      const read = await input.caseFiles.readChunks(OUTSIDE, [2]);
      answer = read.chunks[0]!.text.includes("[PII:PERSON:0001]") ? "[LMPII:D01:PERSON:0001|NOM] nie zapłacił." : "?";
    }
    if (input.documentAttachments?.length) {
      answer = "[LMPII:D01:PERSON:0001|NOM] nie zapłacił.";
    }
    const result: SessionExecutionResponse = {
      sessionId: "session-case-files",
      status: "DRAFT_PRESENTABLE",
      provider: input.provider,
      model: input.model,
      primarySkill: input.primarySkill,
      answer,
      finalization: "PASS",
      blockedReferences: [],
      verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
      evidence: [],
      audit: { result: "PASS", eventCount: 0, closed: true },
      ...(input.query.includes("Przeanalizuj")
        ? { documentAnalysis: true as const, documentCoverage: [{ documentId: OUTSIDE, totalPages: 2, pages: [[1, 1]] as [number, number][], status: "PARTIAL" as const }] }
        : {})
    };
    Object.defineProperty(result, SESSION_EXECUTION_INTERNAL, {
      value: { verificationRecords: [], auditEvents: [], documentAliasDocumentIds: input.caseFiles || input.documentAttachments?.length ? [OUTSIDE] : [] },
      enumerable: false
    });
    return result;
  });

  const app = express();
  registerWorkspaceRoutes(app, {
    authService: auth,
    caseAccessService: cases,
    uploads,
    artifacts,
    templates: {
      templatesDir: path.join(root, "templates"),
      listTemplates: async () => [],
      readTemplate: async () => { throw new Error("UNUSED"); }
    },
    privacyVaults: { deleteDocumentVault: async () => false },
    documentService: { forget: () => false },
    workspace: new EncryptedCaseWorkspaceStore({ rootDir: root }),
    rootDir: root
  });
  app.use(createLexHttpApp({
    registry: registry(),
    modelCatalog: { list: vi.fn(async () => []) },
    authService: auth,
    caseFileStore: files,
    caseAccessService: cases,
    caseKnowledgeSearch,
    caseMemoryStore: new EncryptedCaseWorkspaceStore({ rootDir: root }),
    documentService,
    secureCaseUploadStore: uploads,
    sessionExecutor: { execute }
  }));
  return { root, app, auth, cases, uploads, artifacts, received, documentService, caseKnowledgeSearch, keyEntries };
}

async function bootstrap(app: ReturnType<typeof fixture>["app"]) {
  const owner = await request(app)
    .post("/api/auth/bootstrap")
    .send({ loginName: "case-files", displayName: "Owner", password: "Case files strong password 2026" })
    .expect(201);
  const authorization = `Bearer ${String(owner.body.sessionToken)}`;
  const created = await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Akta" }).expect(201);
  return { authorization, caseId: String(created.body.caseId) };
}

describe("case file tools over HTTP", () => {
  it("gives the model the matter's files only with case search on and restores names from the read document", async () => {
    const current = fixture();
    const { authorization, caseId } = await bootstrap(current.app);
    const send = (includeCase: boolean) =>
      request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send({
          query: "Czy dłużnik zapłacił w terminie według dokumentów sprawy?",
          provider: "openai",
          model: "gpt-test",
          primarySkill: DR,
          mode: "PRAWNIK",
          knowledge: { caseId, includeCase, includeFirm: false, limit: 8 }
        })
        .expect(200);

    const off = await send(false);
    expect(current.received[0]?.caseFiles).toBeUndefined();
    expect(off.body.answer).toBe("Brak dostępu do akt.");

    const on = await send(true);
    expect(current.received[1]?.caseFiles?.caseId).toBe(caseId);
    expect(current.documentService.restoreDocument).toHaveBeenCalledWith(
      expect.objectContaining({ caseId, documentId: OUTSIDE })
    );
    expect(on.body.answer).toBe("Jan Kowalski nie zapłacił.");
    expect(JSON.stringify(on.body)).not.toContain("caseFiles");
  });

  it("files added without anonymization turn it off for the whole case; one file with symbols turns it back on (user 2027-01-01)", async () => {
    const { app, auth, cases, uploads, documentService, received } = fixture();
    const { authorization, caseId } = await bootstrap(app);
    const actor = auth.authenticateAuthorization(authorization);
    const keyVersion = cases.openCase(actor, caseId).keyVersion;
    const privacy = new Map<string, { findings: number; clearText?: boolean } | Error>();
    const add = async (filename: string, state: { findings: number; clearText?: boolean } | Error) => {
      const upload = await cases.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
        uploads.saveUpload({ caseId, caseDataKey, keyVersion, mediaType: "text/plain", filename, data: Buffer.from(filename) }));
      privacy.set(`doc_${upload.sha256.slice(0, 24)}`, state);
    };
    vi.mocked(documentService.restoreDocument!).mockImplementation(async (args) => {
      const state = privacy.get(args.documentId);
      if (state instanceof Error) throw state;
      return { documentId: args.documentId, privacy: state } as never;
    });
    const send = async () => {
      await request(app).post("/api/sessions/execute").set("Authorization", authorization)
        .send({ query: "Jaki jest termin zapłaty?", provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } })
        .expect(200);
      return received.at(-1)!.clearText;
    };
    expect(await send()).toBeUndefined();
    await add("wyrok.txt", { findings: 0 });
    expect(await send()).toBeUndefined();
    await add("umowa.txt", { findings: 0, clearText: true });
    await add("nieprzetworzony.txt", Object.assign(new Error("brak"), { code: "ENOENT" }));
    expect(await send()).toBe(true);
    await add("zeznania.txt", { findings: 4 });
    expect(await send()).toBeUndefined();
    privacy.forEach((state, key) => { if (!(state instanceof Error) && state.findings) privacy.set(key, new Error("odczyt nieudany")); });
    expect(await send()).toBeUndefined();
  });

  it("attaches a half-read document to the workflow's next step when the chat no longer carries it", async () => {
    const current = fixture();
    const { authorization, caseId } = await bootstrap(current.app);
    const send = (query: string) =>
      request(current.app).post("/api/sessions/execute").set("Authorization", authorization)
        .send({ query, provider: "anthropic", model: "claude-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } })
        .expect(200);

    await send("Przeanalizuj dokumenty i przygotuj pismo.");
    expect(current.received[0]?.documentAttachments ?? []).toEqual([]);
    await send("Kontynuuj.");
    expect(current.received[1]?.documentAttachments).toEqual([expect.objectContaining({ documentId: OUTSIDE, sourceScope: "MANUAL", totalPages: 2 })]);
    expect(current.received[1]?.unreadPages).toEqual({ [OUTSIDE]: [[2, 2]] });
    // A question between the steps gets no files the user did not pick.
    await send("Jaki jest termin zapłaty?");
    expect(current.received[2]?.documentAttachments ?? []).toEqual([]);
  });

  it("keeps the files picked for the chat in the case, for each user apart, and not in clear text on the disk", async () => {
    const { app, auth, cases, root } = fixture();
    const { authorization, caseId } = await bootstrap(app);
    const url = `/api/cases/${caseId}/picked-documents`;
    const read = async (as: string) => (await request(app).get(url).set("Authorization", as).expect(200)).body.documentIds;
    expect(await read(authorization)).toEqual([]);
    await request(app).patch(url).set("Authorization", authorization).send({ documentIds: [OUTSIDE] }).expect(200);
    expect(await read(authorization)).toEqual([OUTSIDE]);

    const actor = auth.authenticateAuthorization(authorization);
    const join = async (role: "EDITOR" | "ANALYST" | null) => {
      const loginName = `user-${String(role).toLowerCase()}`;
      const password = "Fictional test account password!";
      const account = await request(app).post("/api/admin/users").set("Authorization", authorization).send({ loginName, displayName: loginName, password }).expect(201);
      if (role) await cases.grantAccess(actor, caseId, { userId: account.body.user.userId, role, canReidentify: false });
      return `Bearer ${(await request(app).post("/api/auth/login").send({ loginName, password }).expect(200)).body.sessionToken}`;
    };
    const editor = await join("EDITOR");
    expect(await read(editor)).toEqual([]);
    const stranger = await join(null);
    expect((await request(app).get(url).set("Authorization", stranger)).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).patch(url).set("Authorization", stranger).send({ documentIds: [] })).status).toBeGreaterThanOrEqual(403);
    await request(app).patch(url).set("Authorization", authorization).send({ documentIds: ["../x"] }).expect(400);

    const stored = fs.readdirSync(path.join(root, "cases", caseId), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    for (const entry of stored) expect(fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).not.toContain("pickedDocuments");
    // The other case findings can be cleared; unpicking all removes the entry.
    await request(app).patch(url).set("Authorization", authorization).send({ documentIds: [] }).expect(200);
    expect(await read(authorization)).toEqual([]);
  });

  it("protects the key and original content while an editor without reidentification can read a protected artifact", async () => {
    const { app, auth, cases, uploads, artifacts, documentService, keyEntries, received } = fixture();
    const { authorization, caseId } = await bootstrap(app);
    const actor = auth.authenticateAuthorization(authorization);
    const authorizations = await Promise.all([false, true].map(async (canReidentify) => {
      const loginName = canReidentify ? "authorized-editor" : "restricted-editor";
      const password = "Fictional test account password!";
      const account = await request(app).post("/api/admin/users").set("Authorization", authorization)
        .send({ loginName, displayName: loginName, password }).expect(201);
      await cases.grantAccess(actor, caseId, { userId: account.body.user.userId, role: "EDITOR", canReidentify });
      const login = await request(app).post("/api/auth/login").send({ loginName, password }).expect(200);
      return `Bearer ${login.body.sessionToken}`;
    }));
    const [restricted, authorized] = authorizations as [string, string];
    const keyVersion = cases.openCase(actor, caseId).keyVersion;
    const data = await cases.withCaseDataKey(actor, caseId, "WRITE", async (caseDataKey) => {
      const common = { caseId, caseDataKey, keyVersion, mediaType: "text/plain" };
      const upload = await uploads.saveUpload({ ...common, filename: "dokument.txt", data: Buffer.from("Jan Kowalski") });
      const boundToken = portableDocumentTokens(caseDataKey, caseId, OUTSIDE, keyEntries).bind("[PII:PERSON:0001]");
      const tokenized = await uploads.saveUpload({ ...common, filename: "tokeny.txt", data: Buffer.from(boundToken) });
      const protectedArtifact = await artifacts.saveArtifact({
        ...common, filename: "chroniony.txt", sensitivity: "PROTECTED", data: Buffer.from("[PII:PERSON:0001]")
      });
      const clearArtifact = await artifacts.saveArtifact({
        ...common, filename: "jawny.txt", sensitivity: "CLEAR_PII", data: Buffer.from("Jan Kowalski")
      });
      return { upload, tokenized, protectedArtifact, clearArtifact };
    });
    const casePath = `/api/cases/${caseId}`;
    const versionPath = `${casePath}/documents/${OUTSIDE}/anonymized`;
    const keyPath = `${casePath}/documents/${OUTSIDE}/privacy-key`;
    const restorePath = `${casePath}/files/${data.tokenized.uploadId}/deanonymize`;
    const previewPath = (id: string) => `${casePath}/workspace/items/${id}/preview`;

    for (const secret of [versionPath, keyPath, previewPath(data.upload.uploadId), previewPath(data.clearArtifact.artifactId)]) {
      const rejected = await request(app).get(secret).set("Authorization", restricted).expect(403);
      expect(rejected.body).toEqual({ error: "CASE_ACCESS_DENIED" });
    }
    for (const path of ["protect", "unprotect", "approve", "text", "forms", "grammar"]) {
      await request(app).post(`${versionPath}/${path}`).set("Authorization", restricted).send({}).expect(403);
    }
    await request(app).post(restorePath).set("Authorization", restricted).send({ documentId: OUTSIDE }).expect(403);
    const search = await request(app).post(`${casePath}/knowledge/search`).set("Authorization", restricted).send({ query: "Kowalski" }).expect(200);
    expect(search.body.hits).toEqual([]);
    expect(documentService.restoreDocument).not.toHaveBeenCalled();
    expect(documentService.restoreText).not.toHaveBeenCalled();

    for (const caller of [restricted, authorized]) {
      const safe = await request(app).get(previewPath(data.protectedArtifact.artifactId)).set("Authorization", caller).expect(200);
      expect(safe.text).toBe("[PII:PERSON:0001]");
    }
    const mapped = await request(app).get(versionPath).set("Authorization", authorized).expect(200);
    expect(mapped.body.entries[0].value).toBe("Jan Kowalski");
    const raw = await request(app).get(previewPath(data.upload.uploadId)).set("Authorization", authorized).expect(200);
    expect(raw.text).toBe("Jan Kowalski");
    const restored = await request(app).post(restorePath).set("Authorization", authorized).send({ documentId: OUTSIDE }).expect(201);
    expect(restored.body.restored).toBe(1);
    await request(app).get(previewPath(restored.body.upload.uploadId)).set("Authorization", restricted).expect(403);

    const session = await request(app).post("/api/sessions/execute").set("Authorization", restricted).send({
      query: "Czy dłużnik zapłacił w terminie według dokumentów sprawy?",
      provider: "openai",
      model: "gpt-test",
      primarySkill: DR,
      mode: "PRAWNIK",
      knowledge: { caseId, includeCase: true, includeFirm: false, limit: 8 }
    }).expect(200);
    expect(received.at(-1)?.caseFiles).toBeUndefined();
    expect(received.at(-1)?.restoreDocumentToken).toBeUndefined();
    expect(session.body.answer).not.toContain("Jan Kowalski");

    await cases.setCaseArchived(actor, caseId, true);
    await request(app).get(previewPath(data.upload.uploadId)).set("Authorization", authorization).expect(200);
    await request(app).post(restorePath).set("Authorization", authorization).send({ documentId: OUTSIDE }).expect(409);
  });


  it("uses approved firm material while denying document restoration from the independently restricted firm case", async () => {
    const { app, auth, cases, received, documentService } = fixture(true);
    const { authorization } = await bootstrap(app);
    const owner = auth.authenticateAuthorization(authorization);
    const firm = await cases.createCase(owner, "Publikacja firmowa", "FIRM_KNOWLEDGE");
    const loginName = "firm-editor";
    const password = "Fictional firm test password!";
    const account = await request(app).post("/api/admin/users").set("Authorization", authorization)
      .send({ loginName, displayName: loginName, password }).expect(201);
    await cases.grantAccess(owner, firm.caseId, { userId: account.body.user.userId, role: "EDITOR", canReidentify: false });
    const login = await request(app).post("/api/auth/login").send({ loginName, password }).expect(200);
    const editor = `Bearer ${login.body.sessionToken}`;
    const matter = await cases.createCase(auth.authenticateAuthorization(editor), "Własna sprawa");
    const url = `/api/cases/${firm.caseId}/documents/${OUTSIDE}/protected-text`;
    const safe = await request(app).get(url).set("Authorization", editor).expect(200);
    expect(safe.body.entries).toEqual([]);
    expect(safe.body.highlighted).toEqual([]);
    expect(JSON.stringify(safe.body)).not.toContain("Jan Kowalski");

    for (const knowledge of [{ caseId: matter.caseId, includeCase: false, includeFirm: false }, undefined]) {
      const session = await request(app).post("/api/sessions/execute").set("Authorization", editor).send({
        query: "Czy dłużnik zapłacił w terminie według dokumentu?",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        evidenceImages: "all",
        attachments: [{ kind: "document", caseId: firm.caseId, documentId: OUTSIDE, chunkIndices: [2] }],
        ...(knowledge ? { knowledge } : {})
      }).expect(200);
      expect(documentService.resolveProtectedChunks).toHaveBeenCalledWith(expect.objectContaining({ documentId: OUTSIDE }), {
        protectedOnly: true, remote: true
      });
      expect(received.at(-1)?.documentAttachments?.[0]).toMatchObject({ documentId: OUTSIDE, caseId: firm.caseId });
      expect(session.body.answer).toContain("[LMPII:D01:PERSON:0001|NOM]");
      expect(received.at(-1)?.restoreDocumentToken?.(OUTSIDE, "[PII:PERSON:0001]")).toBe("[PII:PERSON:0001]");
    }
    expect(documentService.deanonymize).not.toHaveBeenCalled();
  });

});
