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
import { EncryptedPrivacyVaultStore } from "../src/privacy/vault-store.js";
import { DocumentGenerationStateStore } from "../src/document-generation-state.js";
import { LocalDocumentAuthoringService } from "../src/document-authoring-service.js";
import { LegalDocumentAstGenerator } from "../src/legal-document-ast-generator.js";
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
// The first message of a case (user, 2026-12-24): a contract goes to its pipeline without a routing
// pass, a file made from the chat reports its stages, and the case takes its name from the question.
const DOCS: Record<string, string> = {};
const AUTO = '__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nUżytkownik: ';
it("serves the first message of a case", async () => {
  let answer: (req: any) => Promise<{ fullText: string }> = async () => ({ fullText: "Pytania do umowy: 1. Kto jest wykonawcą?" });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-first-message-http-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, { sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }), kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 } });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS); registry.scan();
  const providers = new ProviderRegistry();
  const prompts: string[] = [];
  providers.register({ id: "openai", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false }, async stream(req: any) {
    prompts.push(req.systemPrompt + JSON.stringify(req.messages));
    return await answer(req);
  } } as never);
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
  const documentService = {
    resolveProtectedChunks: vi.fn(async (selection: any) => { const name = Object.keys(DOCS)[parseInt(selection.documentId.slice(4), 16)]!; return { documentId: selection.documentId, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: DOCS[name]! }], totalChars: DOCS[name]!.length }; }),
    ingestPdf: vi.fn(), ingestImage: vi.fn(), review: vi.fn(), finalizeReview: vi.fn(), forget: vi.fn(() => false)
  };
  const artifacts = new SecureCaseArtifactStore({ rootDir: root });
  const states = new DocumentGenerationStateStore({ rootDir: root });
  const vaults = new EncryptedPrivacyVaultStore({ rootDir: root });
  const app = express();
  app.use(express.json({ limit: "4mb" }));
  app.use(createLexHttpApp({ registry, modelCatalog: { list: vi.fn(async () => []) }, authService: auth, caseFileStore: files, secureCaseUploadStore: new SecureCaseUploadStore({ rootDir: root }), caseAccessService: cases, caseKnowledgeSearch: { search: vi.fn(async () => []), workspace: vi.fn(async () => null), firmContext: vi.fn(async () => []) },
    contractWorkflowStore: workspace, processWorkflowStore: workspace, chronologyWorkflowStore: workspace, courtAnalysisWorkflowStore: workspace, orderedCaseWorkflowStore: workspace, secureCaseArtifactStore: artifacts, sessionExecutor: executor, documentService,
    documentAstGenerator: new LegalDocumentAstGenerator(executor), documentAuthoringService: new LocalDocumentAuthoringService(vaults, artifacts, states), documentGenerationState: states, privacyVaultStore: vaults } as never));
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "generation-http", displayName: "Generation", password: "Generation over HTTP strong password 2026" });
  const authorization = `Bearer ${boot.body.sessionToken}`;
  const create = async (displayName: string): Promise<string> => (await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName })).body.caseId;
  const generate = (caseId: string, q: string, documentType: string, executionId: string) =>
    request(app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).set("X-Lex-Execution-Id", executionId).send({
      query: AUTO + q, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
      format: "docx", documentType, styleProfile: "lex-classic-clean-v1", attachments: [], filename: "LexMachina-umowa.docx" });
  try {
    const caseId = await create("Nowa sprawa");
    const contract = await generate(caseId, "Napisz umowę o wykonanie strony internetowej z freelancerem", "contract", "a".repeat(32));
    expect(contract.status, JSON.stringify(contract.body)).toBe(409);
    expect(contract.body).toMatchObject({ error: "WORKFLOW_PIPELINE_REQUIRED", workflow: "CONTRACT_ANALYSIS_V1" });
    expect(prompts).toHaveLength(0);
    // A payment order is asked for with a statement of claim: the pleading's stages, also without the routing pass.
    const order = await generate(caseId, "Przygotuj dokumenty do nakazu zapłaty przeciwko kontrahentowi", "other", "c".repeat(32));
    expect([order.status, order.body.error]).toEqual([409, "PROCESS_PLEADING_PIPELINE_REQUIRED"]);
    expect(prompts).toHaveLength(0);
    // The chat then opens the contract skill's drafting (analizator-umow-v1), not a general answer.
    for (const ask of ["Popraw to pismo", "Popraw wezwanie do zapłaty", "Skróć reklamację"]) {
      const editCase = await create("Nowa sprawa");
      const turn = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
        query: AUTO + ask, auxiliaryText: ask, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
        knowledge: { caseId: editCase, includeCase: true, includeFirm: false, limit: 8 } });
      expect([ask, turn.status, turn.body.taskSkill], JSON.stringify(turn.body).slice(0, 300)).toEqual([ask, 200, "pisma-proste-v2"]);
    }
    for (const [ask, lane] of [["Napisz umowę o wykonanie strony internetowej z freelancerem", true], ["Przygotuj pełnomocnictwo do sprzedaży mieszkania", false]] as const) {
      const chatCase = await create("Nowa sprawa");
      const turn = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
        query: AUTO + ask, auxiliaryText: ask, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
        knowledge: { caseId: chatCase, includeCase: true, includeFirm: false, limit: 8 } });
      expect(turn.status, JSON.stringify(turn.body).slice(0, 300)).toBe(200);
      if (!lane) expect(turn.body.taskSkill).toBe("analizator-umow-v1");
      else expect(turn.body.workflowLane).toMatchObject({ workflow: "CONTRACT_ANALYSIS_V1", action: "STARTED", contractMode: "DRAFT" });
    }
    prompts.length = 0;

    // The stages can be polled while the model writes the file.
    const executionId = "b".repeat(32);
    const seen: any[] = [];
    answer = async (req) => {
      seen.push((await request(app).get(`/api/sessions/progress/${executionId}`).set("Authorization", authorization)).body);
      if (/# DOZWOLONE DOMENY/u.test(req.systemPrompt)) {
        const dr = "dr-02-prawo-cywilne-rodzinne-gospodarcze";
        return { fullText: JSON.stringify({ legal: true, primarySkill: dr, domainSkills: [dr], executionSkills: [], workflowExecutionSkill: null }) };
      }
      return { fullText: JSON.stringify({ schemaVersion: "1", locale: "pl-PL", documentType: "opinion", styleProfile: "lex-classic-clean-v1", blocks: [{ type: "heading", level: 1, content: [{ type: "text", text: "OPINIA PRAWNA" }] }, { type: "paragraph", content: [{ type: "text", text: "Opinia dotyczy roszczenia z umowy sprzedaży." }] }] }) };
    };
    // No file from a first message, whatever document it names; no model turn is spent on it.
    for (const ask of ["Napisz wezwanie do zapłaty", "Przygotuj opinię prawną o przedawnieniu w pliku docx", "Popraw to pismo", "Przygotuj dokument", "Napisz list do sąsiada"]) {
      const refused = await generate(caseId, ask, "other", "d".repeat(32));
      expect([ask, refused.status, refused.body.error]).toEqual([ask, 409, "DOCUMENT_CONVERSATION_REQUIRED"]);
    }
    expect(prompts).toHaveLength(0);
    const opinion = await generate(caseId, "co z przedawnieniem?\n\nAsystent: Roszczenie przedawnia się z upływem trzech lat.\n\nUżytkownik: Przygotuj opinię prawną o przedawnieniu roszczenia w pliku docx.", "opinion", executionId);
    expect(opinion.status, JSON.stringify(opinion.body).slice(0, 400)).toBe(201);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((item) => Array.isArray(item.steps?.phases))).toBe(true);
    expect(seen.at(-1).steps.phases.find((phase: any) => phase.key === "MODEL").status).toBe("active");

    const title = (id: string, currentName: string) =>
      request(app).post(`/api/cases/${id}/title`).set("Authorization", authorization).send({ question: "Sąsiad jan.kowalski@example.com zalewa mi łazienkę, co robić?", currentName, provider: "openai", model: "account/openai/default" });
    prompts.length = 0;
    answer = async () => ({ fullText: "„Zalanie łazienki przez sąsiada.”\n" });
    const titled = await title(caseId, "Nowa sprawa");
    expect(titled.body.renamed).toMatchObject({ caseId, displayName: "Zalanie łazienki przez sąsiada" });
    expect(prompts.join("\n")).not.toContain("jan.kowalski@example.com");
    // A name the user gave (before the request or while the model wrote) stays; no title is no change.
    prompts.length = 0;
    expect((await title(caseId, "Nowa sprawa")).body.renamed).toBeNull();
    expect(prompts).toHaveLength(0);
    const other = await create("Nowa sprawa");
    answer = async () => {
      await request(app).patch(`/api/cases/${other}`).set("Authorization", authorization).send({ displayName: "Kowalski przeciwko Nowakowi" });
      return { fullText: "Zalanie łazienki" };
    };
    expect((await title(other, "Nowa sprawa")).body.renamed).toBeNull();
    const third = await create("Nowa sprawa");
    answer = async () => ({ fullText: "Odpowiedzialność sąsiada wynika z art. 415 KC. ".repeat(5) });
    expect((await title(third, "Nowa sprawa")).body.renamed).toBeNull();
    expect((await request(app).post(`/api/cases/${third}/title`).set("Authorization", authorization).send({ question: "" })).status).toBe(400);
  } finally {
    auth.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 300_000);
