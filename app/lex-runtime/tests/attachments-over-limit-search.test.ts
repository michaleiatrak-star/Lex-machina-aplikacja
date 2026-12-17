import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { createLexHttpApp } from "../src/http/app.js";
import { LexSkillRegistry } from "../src/registry.js";
import { LocalAuthStore } from "../src/auth/store.js";
import { LocalAuthService } from "../src/auth/service.js";
import { AuthSessionManager } from "../src/auth/session-manager.js";
import { LocalCaseFileStore } from "../src/case-file-store.js";
import { LocalCaseAccessService } from "../src/case-access.js";
import { SecureCaseUploadStore } from "../src/case-secure-store.js";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { SecureCaseArtifactStore } from "../src/case-artifact-store.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const DOC = `doc_${"a".repeat(24)}`;
const PART = (index: number) => `Fragment ${index} pisma ZNACZNIK${index}: pozwany zaprzecza twierdzeniom powoda co do terminu wypowiedzenia.`;

const DOCS = Array.from({ length: 22 }, (_, index) => `doc_${index.toString(16).padStart(24, "0")}`);

// Over the 20 files sent whole, the case's picked files are searched among themselves (this case only).
it("pliki sprawy ponad limit są przeszukiwane tylko wśród siebie, w tej sprawie", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-overflow-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, { sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }), kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 } });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS); registry.scan();
  const prompts: string[] = [];
  const providers = new ProviderRegistry();
  providers.register({ id: "openai", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false }, async stream(input: unknown) { prompts.push(JSON.stringify(input)); return { fullText: "Odpowiedź." }; } } as never);
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
  const documentService = {
    resolveProtectedChunks: vi.fn(async (selection: { documentId: string }) => ({ documentId: selection.documentId, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: PART(1) }], totalChars: PART(1).length })),
    ingestPdf: vi.fn(), ingestImage: vi.fn(), review: vi.fn(), finalizeReview: vi.fn(), forget: vi.fn(() => false)
  };
  const caseKnowledgeSearch = {
    search: vi.fn(async ({ caseId, documentIds }: { caseId: string; documentIds?: ReadonlySet<string> }) =>
      [...(documentIds ?? [])].map((documentId, index) => ({ caseId, documentId, chunkIndex: 2, pageStart: 2, pageEnd: 2, score: 1 / (index + 1), text: `PONADLIMIT ${documentId}: z dokumentów wynika, że pozwany zaprzecza terminowi wypowiedzenia.` }))),
    listDocuments: vi.fn(async () => [])
  };
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(createLexHttpApp({ registry, modelCatalog: { list: vi.fn(async () => []) }, authService: auth, caseFileStore: files, secureCaseUploadStore: new SecureCaseUploadStore({ rootDir: root }), caseAccessService: cases,
    contractWorkflowStore: workspace, processWorkflowStore: workspace, chronologyWorkflowStore: workspace, courtAnalysisWorkflowStore: workspace, orderedCaseWorkflowStore: workspace, secureCaseArtifactStore: new SecureCaseArtifactStore({ rootDir: root }), sessionExecutor: executor, documentService, caseKnowledgeSearch } as never));
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "overflow", displayName: "Overflow", password: "Overflow document strong password 2026" });
  const authorization = `Bearer ${boot.body.sessionToken}`;
  const caseId = (await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Sprawa" })).body.caseId;
  const res = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
    query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nCo wynika z dokumentów?`, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
    knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }, attachments: DOCS.map((documentId) => ({ caseId, documentId, chunkIndices: [1] })) });
  expect(res.status, JSON.stringify(res.body).slice(0, 400)).toBe(200);
  expect(documentService.resolveProtectedChunks).toHaveBeenCalledTimes(20);
  expect(caseKnowledgeSearch.search).toHaveBeenCalledTimes(1);
  const call = caseKnowledgeSearch.search.mock.calls[0]![0];
  expect(call.caseId).toBe(caseId);
  expect([...(call.documentIds ?? [])]).toEqual(DOCS.slice(20));
  expect(prompts.join("\n")).toContain(`PONADLIMIT ${DOCS[21]}`);
  expect(res.body.answer).toMatch(/wszystkie z tej sprawy przeszukano/u);
  auth.close();
  fs.rmSync(root, { recursive: true, force: true });
}, 120_000);
