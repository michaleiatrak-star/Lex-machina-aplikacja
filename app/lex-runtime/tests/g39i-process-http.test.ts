import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
const PLEADING_CONTINUATION_TEXT = "Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem.";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { asksForOtherTask } from "../src/workflow-lane.js";
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import {
  createLexHttpApp,
  type LexHttpAppOptions
} from "../src/http/app.js";
import {
  registerWorkspaceRoutes
} from "../src/http/workspace-routes.js";
import {
  LexSkillRegistry
} from "../src/registry.js";
import {
  LocalAuthStore
} from "../src/auth/store.js";
import {
  LocalAuthService
} from "../src/auth/service.js";
import {
  AuthSessionManager
} from "../src/auth/session-manager.js";
import {
  LocalCaseFileStore
} from "../src/case-file-store.js";
import {
  LocalCaseAccessService
} from "../src/case-access.js";
import {
  SecureCaseUploadStore
} from "../src/case-secure-store.js";
import {
  EncryptedCaseWorkspaceStore
} from "../src/case-workspace-store.js";
import type {
  SessionExecutor
} from "../src/session-executor.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";

const roots: string[] = [];
const DR =
  "dr-02-prawo-cywilne-rodzinne-gospodarcze";

function writeFile(
  root: string,
  relative: string,
  content: string
): void {
  const target =
    path.join(
      root,
      ...relative.split("/")
    );
  fs.mkdirSync(
    path.dirname(target),
    { recursive: true }
  );
  fs.writeFileSync(
    target,
    content,
    "utf8"
  );
}

function workflowRegistry():
  LexSkillRegistry {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g39i-http-skills-"
      )
    );
  roots.push(root);

  writeFile(
    root,
    "prawo-polskie-v2/SKILL.md",
    [
      "---",
      "name: prawo-polskie-v2",
      'version: "test"',
      "---",
      "# fixture"
    ].join("\n")
  );
  writeFile(
    root,
    `${DR}/SKILL.md`,
    [
      "---",
      `name: ${DR}`,
      'version: "test"',
      "---",
      "# fixture"
    ].join("\n")
  );
  writeFile(
    root,
    "prawo-polskie-v2/ROUTING-MAP.md",
    `${DR}\n`
  );
  writeFile(
    root,
    "pisma-procesowe-v3/SKILL.md",
    [
      "---",
      "name: pisma-procesowe-v3",
      'version: "test"',
      "type: executive-pisma",
      "---",
      "# fixture"
    ].join("\n")
  );

  for (
    const relative
    of [
      "pisma-procesowe-v3/references/AUTOMAT-STANOW.md",
      "shared/CP-GATE.md",
      "shared/MOD-STEP-TRACKER.md",
      "pisma-procesowe-v3/references/SELF-CHECK-PISMA.md"
    ]
  ) {
    writeFile(
      root,
      relative,
      `fixture:${relative}\n`
    );
  }

  const registry =
    new LexSkillRegistry(root);
  expect(
    registry.scan()
  ).toEqual([]);
  return registry;
}

function fixture(documentService: Record<string, unknown> = {}) {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g39i-http-data-"
      )
    );
  roots.push(root);

  const authStore =
    new LocalAuthStore({
      rootDir: root
    });
  const auth =
    new LocalAuthService(
      authStore,
      {
        sessionManager:
          new AuthSessionManager({
            scheduleExpiryTimers:
              false
          }),
        kdf: {
          memoryKiB: 1024,
          iterations: 1,
          parallelism: 1,
          keyLength: 32,
          version: 1
        }
      }
    );
  const files =
    new LocalCaseFileStore({
      rootDir: root
    });
  const cases =
    new LocalCaseAccessService(
      authStore,
      auth,
      files
    );
  const uploads =
    new SecureCaseUploadStore({
      rootDir: root
    });
  const workspace =
    new EncryptedCaseWorkspaceStore({
      rootDir: root
    });

  // Test A stand-in: the synthetic corpus of this fixture has no router table.
  const pleadingRedactionFor = vi.fn((message: string) => /popraw mój pozew/iu.test(message));
  const execute =
    vi.fn<
      SessionExecutor["execute"]
    >(
      async (input) => ({
        sessionId:
          "session-g39i",
        status:
          "DRAFT_PRESENTABLE",
        provider:
          input.provider,
        model:
          input.model,
        primarySkill:
          input.primarySkill,
        answer:
          "draft",
        finalization:
          "PASS",
        blockedReferences: [],
        verification: {
          records: 0,
          verified: 0,
          supported: 0,
          unverified: 0
        },
        evidence: [],
        audit: {
          result: "PASS",
          eventCount: 1,
          closed: true
        },
        workflow: {
          id:
            "PROCESS_PLEADING_V1",
          result: "PASS",
          requiredResources: [],
          missingResources: []
        }
      })
    );

  const createReady = vi.fn(async (_args: { ast: { blocks: unknown[] } }) => ({
    artifact: { artifactId: "artifact_" + "b".repeat(32), filename: "pismo.docx" },
    format: "docx",
    sha256: "b".repeat(64)
  }));
  const generate = vi.fn(async (_request: { processRenderOnly?: { stage: string } }) => ({
    ast: { schemaVersion: "1", documentType: "pleading", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", blocks: [] as unknown[] },
    aliasesUsed: [],
    sessionId: "session-generate",
    validationContext: {}
  }));

  const artifactId =
    "artifact_" +
    "a".repeat(32);
  const readState =
    vi.fn(
      async (
        caseId: string,
        requestedArtifactId: string
      ) => ({
        schemaVersion: 1 as const,
        caseId,
        artifactId:
          requestedArtifactId,
        format:
          "docx" as const,
        state:
          "TOKENIZED_VALIDATED" as const,
        tokenizedSha256:
          "a".repeat(64),
        vaultGeneration: 1,
        caseKeyVersion: 1,
        workflowRequirement:
          "PROCESS_PLEADING_FINAL" as const,
        createdAt:
          "2026-09-18T00:00:00.000Z"
      })
    );

  const createIntent =
    vi.fn(
      async () => {
        throw new Error(
          "TEST_REAUTH_INTENT_SHOULD_NOT_BE_CREATED"
        );
      }
    );

  const reauthorizationManager =
    {
      createIntent,
      authorizeIntent:
        vi.fn(
          async () => {
            throw new Error(
              "TEST_REAUTHORIZATION_NOT_USED"
            );
          }
        ),
      consumeGrant:
        vi.fn(
          async () => {
            throw new Error(
              "TEST_REAUTHORIZATION_NOT_USED"
            );
          }
        )
    } as unknown as
      NonNullable<
        LexHttpAppOptions[
          "reauthorizationManager"
        ]
      >;

  const core =
    createLexHttpApp({
      registry:
        workflowRegistry(),
      modelCatalog: {
        list:
          vi.fn(
            async () => []
          )
      },
      authService: auth,
      caseFileStore: files,
      secureCaseUploadStore:
        uploads,
      caseAccessService:
        cases,
      processWorkflowStore:
        workspace,
      caseMemoryStore:
        workspace,
      documentGenerationState: {
        readState
      },
      reauthorizationManager,
      sessionExecutor: {
        execute,
        pleadingRedactionFor,
        // The model's route of a long answer (live CLI test 2026-12-16): a statute analysis.
        modelRouteFor: vi.fn(async () => ({ form: "PELNA" as const, skill: "analizator-przepisow-v2", pipeline: null }))
      },
      documentAstGenerator: { generate } as never,
      documentAuthoringService: { createReady } as never,
      documentService: { forget: vi.fn(() => false), ...documentService } as never
    });

  const app =
    express();
  app.use(
    express.json({
      limit: "2mb"
    })
  );

  const workspaceDependencies:
    Parameters<
      typeof registerWorkspaceRoutes
    >[1] = {
      authService: auth,
      caseAccessService:
        cases,
      uploads,
      templates: {
        templatesDir:
          path.join(
            root,
            "templates"
          ),
        listTemplates:
          vi.fn(
            async () => []
          ),
        readTemplate:
          vi.fn(
            async () => {
              throw new Error(
                "TEST_TEMPLATE_NOT_USED"
              );
            }
          )
      },
      privacyVaults: {
        deleteDocumentVault:
          vi.fn(
            async () => false
          )
      },
      documentService: {
        forget:
          vi.fn(
            () => false
          )
      },
      workspace,
      rootDir: root
    };

  registerWorkspaceRoutes(
    app,
    workspaceDependencies
  );
  app.use(core);

  return {
    root,
    app,
    auth,
    execute,
    generate,
    createReady,
    pleadingRedactionFor,
    artifactId,
    readState,
    createIntent,
    workspace
  };
}

afterEach(() => {
  for (
    const root
    of roots.splice(0)
  ) {
    fs.rmSync(
      root,
      {
        recursive: true,
        force: true
      }
    );
  }
});

describe(
  "G39I process workflow HTTP integration",
  () => {
    it(
      "suppresses provider calls before start acceptance and auto-resolves only objective N/A checkpoints",
      async () => {
        const current =
          fixture();

        const bootstrap =
          await request(
            current.app
          )
            .post(
              "/api/auth/bootstrap"
            )
            .send({
              loginName:
                "owner",
              displayName:
                "Owner",
              password:
                "G39I integration strong password 2026"
            })
            .expect(201);
        const token =
          String(
            bootstrap.body
              .sessionToken
          );
        const authorization =
          `Bearer ${token}`;

        const createdCase =
          await request(
            current.app
          )
            .post(
              "/api/cases"
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              displayName:
                "Workflow E2E"
            })
            .expect(201);
        const caseId =
          String(
            createdCase.body
              .caseId
          );

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/process-pleading/initialize`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({
            mode:
              "CHECKPOINT"
          })
          .expect(201);

        const sessionBody = {
          query:
            "Przygotuj pismo procesowe w tej sprawie.",
          provider:
            "openai",
          model:
            "gpt-test",
          primarySkill: DR,
          mode:
            "PRAWNIK",
          knowledge: {
            caseId,
            includeCase:
              false,
            includeFirm:
              false,
            limit: 8
          }
        };

        // "b" / "nie" to the start still refuses it, with no provider call.
        await request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send({ ...sessionBody, query: "Przygotuj pismo procesowe w tej sprawie.\n\nAsystent: Informacja przed startem.\n\nUżytkownik: b) Nie — zakończ" })
          .expect(409, { error: "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED" });
        expect(current.execute).not.toHaveBeenCalled();

        // The request for the pleading is the start's acceptance: CP-1a runs in the same turn
        // (before: 409 PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED and a click).
        const first =
          await request(
            current.app
          )
            .post(
              "/api/sessions/execute"
            )
            .set(
              "Authorization",
              authorization
            )
            .send(
              sessionBody
            )
            .expect(200);

        expect(
          current.execute
        ).toHaveBeenCalledTimes(
          1
        );
        expect(
          current.execute
            .mock.calls[0]?.[0]
            .processWorkflowContext
        ).toMatchObject({
          stage: "W1",
          checkpoint:
            "CP-1a",
          mode:
            "CHECKPOINT",
          // The case's checkpoint register goes with every checkpoint.
          register: expect.arrayContaining([
            expect.objectContaining({ checkpoint: "CP-1a", status: "OPEN" })
          ])
        });
        expect(
          first.body
            .processWorkflow
            .pendingCheckpoint
        ).toBe("CP-1a");
        expect(first.body.workflowLane).toMatchObject({ action: "STARTED", reason: "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED" });
        expect(String(first.body.answer)).toMatch(/^Twoja prośba o pismo rozpoczyna jego przygotowanie/);

        const confirmed =
          await request(
            current.app
          )
            .post(
              `/api/cases/${caseId}/workflow/process-pleading/confirm`
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              checkpoint:
                "CP-1a"
            })
            .expect(200);

        const afterCp1aRevision =
          Number(
            confirmed.body
              .state.revision
          );

        const cp1b =
          await request(
            current.app
          )
            .post(
              `/api/cases/${caseId}/workflow/process-pleading/not-applicable`
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              checkpoint:
                "CP-1b",
              expectedRevision:
                afterCp1aRevision,
              reason:
                "N/A — w tym teście brak drugiej ścieżki prawnej i anomalii podmiotowej."
            })
            .expect(200);

        expect(
          cp1b.body.state
            .checkpoints[
              "CP-1b"
            ]
        ).toBe("NA");

        const second =
          await request(
            current.app
          )
            .post(
              "/api/sessions/execute"
            )
            .set(
              "Authorization",
              authorization
            )
            .send(
              sessionBody
            )
            .expect(200);

        expect(
          current.execute
        ).toHaveBeenCalledTimes(
          2
        );
        expect(
          current.execute
            .mock.calls[1]?.[0]
            .processWorkflowContext
        ).toMatchObject({
          stage: "W1",
          checkpoint:
            "CP-FSL-D",
          mode:
            "CHECKPOINT",
          // The case's checkpoint register goes with every checkpoint.
          register: expect.arrayContaining([
            expect.objectContaining({ checkpoint: "CP-FSL-D", status: "OPEN" })
          ])
        });
        expect(
          second.body
            .processWorkflow
            .checkpoints[
              "CP-1c-skan"
            ]
        ).toBe("NA");
        expect(
          second.body
            .processWorkflow
            .checkpoints[
              "CP-PD"
            ]
        ).toBe("NA");
        expect(
          second.body
            .processWorkflow
            .pendingCheckpoint
        ).toBe(
          "CP-FSL-D"
        );

        const encrypted =
          fs.readFileSync(
            path.join(
              current.root,
              "cases",
              caseId,
              "secure",
              "workspace",
              "index.lmw1"
            ),
            "utf8"
          );
        expect(
          encrypted
        ).not.toContain(
          "CP-1c-skan"
        );
        expect(
          encrypted
        ).not.toContain(
          "CP-FSL-D"
        );
        expect(
          encrypted
        ).not.toContain(
          "PENDING_CONFIRMATION"
        );

        current.auth.close();
      }
    );

    it("AUTO stops at a checkpoint that asks the user and leaves it open", async () => {
      const current = fixture();
      const base = current.execute.getMockImplementation()!;
      current.execute.mockImplementation(async (input) => {
        const result = await base(input);
        return input.processWorkflowContext?.checkpoint === "CP-1b"
          ? { ...result, answer: "Podaj datę doręczenia nakazu.", waitingForUser: true }
          : result;
      });
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner-wait", displayName: "Owner Wait", password: "G39I wait strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const createdCase = await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "AUTO wait" }).expect(201);
      const caseId = String(createdCase.body.caseId);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const response = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send({
          query: "Przygotuj pismo procesowe w trybie automatycznym.",
          provider: "openai",
          model: "gpt-test",
          primarySkill: DR,
          mode: "PRAWNIK",
          knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
        })
        .expect(200);
      expect(current.execute.mock.calls.map((call) => call[0].processWorkflowContext?.checkpoint)).toEqual(["CP-1a", "CP-1b"]);
      expect(response.body.processAuto.stopped).toBe("WAITING_FOR_USER");
      expect(response.body.processAuto.steps).toHaveLength(1);
      expect(response.body.waitingForUser).toBe(true);
      expect(response.body.processWorkflow.checkpoints["CP-1a"]).toBe("CLOSED");
      expect(response.body.processWorkflow.checkpoints["CP-1b"]).not.toBe("CLOSED");
      expect(String(response.body.answer)).toContain("## CP-1a");
      expect(String(response.body.answer)).toContain("Podaj datę doręczenia nakazu.");
    });

    it("AUTO keeps a step left open after its corrections and tells the user what it lacks", async () => {
      const current = fixture();
      const base = current.execute.getMockImplementation()!;
      current.execute.mockImplementation(async (input) => {
        const result = await base(input);
        return input.processWorkflowContext?.checkpoint === "CP-1b"
          ? { ...result, answer: "Strategia: powództwo o zapłatę 48 000 zł.", workflow: { ...result.workflow!, result: "BLOCKED" as const } }
          : result;
      });
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner-open", displayName: "Owner Open", password: "G39I open strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const createdCase = await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "AUTO open" }).expect(201);
      const caseId = String(createdCase.body.caseId);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const response = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send({
          query: "Przygotuj pismo procesowe w trybie automatycznym.",
          provider: "openai",
          model: "gpt-test",
          primarySkill: DR,
          mode: "PRAWNIK",
          knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
        })
        .expect(200);
      expect(response.body.processAuto.stopped).toBe("NODE_BLOCKED");
      expect(response.body.processWorkflow.checkpoints["CP-1a"]).toBe("CLOSED");
      expect(response.body.processWorkflow.checkpoints["CP-1b"]).not.toBe("CLOSED");
      const answer = String(response.body.answer);
      expect(answer).toContain("## CP-1a");
      // Before: the open step's text was dropped after the closed one, with no word why.
      expect(answer).toContain("## CP-1b");
      expect(answer).toContain("Strategia: powództwo o zapłatę 48 000 zł.");
      expect(answer).toContain("Etap CP-1b nie został zamknięty");
      expect(answer).toContain("raport z etapu CP-1b");
      expect(answer).toContain("napisz „Kontynuuj”");
    });

    it(
      "runs at most four AUTO semantic checkpoints while preserving deterministic applicability and encrypted state",
      async () => {
        const current =
          fixture();

        const bootstrap =
          await request(
            current.app
          )
            .post(
              "/api/auth/bootstrap"
            )
            .send({
              loginName:
                "owner-auto",
              displayName:
                "Owner Auto",
              password:
                "G39I auto strong password 2026"
            })
            .expect(201);
        const authorization =
          `Bearer ${String(
            bootstrap.body
              .sessionToken
          )}`;

        const createdCase =
          await request(
            current.app
          )
            .post(
              "/api/cases"
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              displayName:
                "AUTO bounded E2E"
            })
            .expect(201);
        const caseId =
          String(
            createdCase.body
              .caseId
          );

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/process-pleading/initialize`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({
            mode:
              "AUTO"
          })
          .expect(201);

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/process-pleading/accept-start`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({})
          .expect(200);

        const response =
          await request(
            current.app
          )
            .post(
              "/api/sessions/execute"
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              query:
                "Przygotuj pismo procesowe w trybie automatycznym.",
              provider:
                "openai",
              model:
                "gpt-test",
              primarySkill:
                DR,
              mode:
                "PRAWNIK",
              knowledge: {
                caseId,
                includeCase:
                  false,
                includeFirm:
                  false,
                limit: 8
              }
            })
            .expect(200);

        expect(
          current.execute
        ).toHaveBeenCalledTimes(
          4
        );
        expect(
          current.execute.mock.calls.map(
            (call) =>
              call[0]
                .processWorkflowContext
                ?.checkpoint
          )
        ).toEqual([
          "CP-1a",
          "CP-1b",
          "CP-FSL-D",
          "CP-1c-lancuch"
        ]);

        expect(
          response.body
            .processAuto
            .limitReached
        ).toBe(true);
        expect(
          response.body
            .processAuto
            .stopped
        ).toBe(
          "LIMIT_REACHED"
        );
        expect(
          response.body
            .processAuto
            .steps
        ).toHaveLength(4);
        expect(
          response.body
            .processWorkflow
            .pendingCheckpoint
        ).toBeNull();
        expect(
          response.body
            .processWorkflow
            .checkpoints[
              "CP-1c-skan"
            ]
        ).toBe("NA");
        expect(
          response.body
            .processWorkflow
            .checkpoints[
              "CP-PD"
            ]
        ).toBe("NA");
        expect(
          response.body
            .processWorkflow
            .checkpoints[
              "CP-1c-macierz"
            ]
        ).toBe("NA");
        expect(
          response.body
            .processWorkflow
            .checkpoints[
              "CP-1d-anomalie"
            ]
        ).toBe("OPEN");
        expect(
          String(
            response.body.answer
          )
        ).toContain(
          "## CP-1a"
        );
        expect(
          String(
            response.body.answer
          )
        ).toContain(
          "## CP-1c-lancuch"
        );

        const encrypted =
          fs.readFileSync(
            path.join(
              current.root,
              "cases",
              caseId,
              "secure",
              "workspace",
              "index.lmw1"
            ),
            "utf8"
          );
        expect(encrypted)
          .not.toContain(
            "CP-1a"
          );
        expect(encrypted)
          .not.toContain(
            "CP-FSL-D"
          );
        expect(encrypted)
          .not.toContain(
            "PENDING_CONFIRMATION"
          );

        current.auth.close();
      }
    );

    it(
      "blocks deanonymization intent until the persisted process workflow is FINAL",
      async () => {
        const current =
          fixture();

        const bootstrap =
          await request(
            current.app
          )
            .post(
              "/api/auth/bootstrap"
            )
            .send({
              loginName:
                "owner-final",
              displayName:
                "Owner Final",
              password:
                "G39I final artifact strong password 2026"
            })
            .expect(201);
        const authorization =
          `Bearer ${String(
            bootstrap.body
              .sessionToken
          )}`;

        const createdCase =
          await request(
            current.app
          )
            .post(
              "/api/cases"
            )
            .set(
              "Authorization",
              authorization
            )
            .send({
              displayName:
                "Final gate E2E"
            })
            .expect(201);
        const caseId =
          String(
            createdCase.body
              .caseId
          );

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/process-pleading/initialize`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({
            mode:
              "CHECKPOINT"
          })
          .expect(201);

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/artifacts/${current.artifactId}/deanonymization-intent`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({})
          .expect(
            409,
            {
              error:
                "PROCESS_PLEADING_FINAL_REQUIRED"
            }
          );

        expect(
          current.readState
        ).toHaveBeenCalledWith(
          caseId,
          current.artifactId
        );
        expect(
          current.createIntent
        ).not.toHaveBeenCalled();

        const encrypted =
          fs.readFileSync(
            path.join(
              current.root,
              "cases",
              caseId,
              "secure",
              "workspace",
              "index.lmw1"
            ),
            "utf8"
          );
        expect(
          encrypted
        ).not.toContain(
          "PROCESS_PLEADING_V1"
        );
        expect(
          encrypted
        ).not.toContain(
          "CG_ACCEPTANCE"
        );

        current.auth.close();
      }
    );
    it("renders a pleading file only from the case's started pipeline", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I render strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const createdCase = await request(current.app)
        .post("/api/cases")
        .set("Authorization", authorization)
        .send({ displayName: "Render" })
        .expect(201);
      const caseId = String(createdCase.body.caseId);
      const body = {
        query: "Napisz pozew o zapłatę w pliku docx.",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        format: "docx",
        documentType: "pleading",
        styleProfile: "lex-classic-clean-v1",
        attachments: []
      };

      await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send(body)
        .expect(409, { error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
      expect(current.generate).not.toHaveBeenCalled();

      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "CHECKPOINT" })
        .expect(201);
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`)
        .set("Authorization", authorization)
        .send({})
        .expect(200);

      // D10 (X P 19/26 test, 2026-12-15): a reply to the step naming ".docx" is sent as a generic
      // document; while the pipeline runs it goes to the pipeline, not to a file written at once.
      await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send({ ...body, query: "Odpowiedzi do CP-1a: pismo przygotowawcze. Kontynuuj do HYBRID-VALIDATION i .docx.", documentType: "other" })
        .expect(409, { error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
      expect(current.generate).not.toHaveBeenCalled();

      // With a saved draft the same request gives a working file of it (not a refusal), said so.
      const storedDraft = vi.spyOn(current.workspace, "getProcessPleadingDraft").mockResolvedValue({
        schemaVersion: 1,
        caseId,
        revision: 1,
        versions: [{ version: 1, text: "Pismo przygotowawcze powoda.", source: "PIPELINE", stage: "W2", createdAt: "2026-12-17T00:00:00.000Z" }]
      });
      current.generate.mockResolvedValueOnce({
        ast: { schemaVersion: "1", documentType: "pleading", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", blocks: [{ type: "paragraph", text: "Pismo przygotowawcze powoda." }] },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      });
      const working = await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send({ ...body, query: "Przygotuj plik .docx.", documentType: "other" });
      expect(working.status, JSON.stringify(working.body)).toBe(201);
      expect(working.body.warnings[0]).toMatch(/^Plik roboczy \(NIEZWERYFIKOWANY\): pismo procesowe w tej sprawie jest na etapie /u);
      expect((current.generate.mock.calls[0]?.[0] as { sourceText?: { text: string } })?.sourceText?.text).toBe("Pismo przygotowawcze powoda.");
      current.generate.mockClear();
      current.generate.mockResolvedValueOnce({
        ast: { schemaVersion: "1", documentType: "pleading", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", blocks: [{ type: "paragraph", text: "Pismo przygotowawcze powoda." }] },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      });

      const rendered = await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send(body);
      expect(rendered.status).toBe(201);
      // The chat shows it as a draft: its data are restored only once the pipeline is FINAL.
      expect(rendered.body.processDocumentStatus).toBe("DRAFT");
      expect(current.generate.mock.calls[0]?.[0]?.processRenderOnly).toEqual({ stage: expect.any(String) });
      current.generate.mockClear();
      storedDraft.mockRestore();

      // The first step interrupted (the application closed, the model's limit) leaves a started
      // pipeline without a draft. The same request sent again goes to the pipeline: before, the
      // model wrote the whole pleading at once and every checkpoint stayed open (live, 2026-12-27).
      await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send({ ...body, query: "Napisz pozew o zapłatę i przygotuj gotowy plik Word." })
        .expect(409, { error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
      expect(current.generate).not.toHaveBeenCalled();
      current.auth.close();
    });
    it("renders a stored pleading under the case key, also with no attachment (X P 19/26: Unknown pseudonymization token)", async () => {
      const caseKey = new PseudonymizationVault();
      caseKey.getOrCreate("PERSON", "Jan Kowalski");
      const current = fixture({ sharedKeyState: vi.fn(async () => ({ snapshot: caseKey.snapshot(), members: new Set(["doc_0123456789abcdef01234567"]) })) });
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I render strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String((await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Klucz" }).expect(201)).body.caseId);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      vi.spyOn(current.workspace, "getProcessPleadingDraft").mockResolvedValue({
        schemaVersion: 1,
        caseId,
        revision: 1,
        versions: [{ version: 1, text: "Pismo przygotowawcze powoda [PII:PERSON:0001|GEN].", source: "PIPELINE", stage: "W2", createdAt: "2026-12-17T00:00:00.000Z" }]
      });
      current.generate.mockResolvedValueOnce({
        ast: { schemaVersion: "1", documentType: "pleading", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", blocks: [{ type: "paragraph", text: "Pismo przygotowawcze powoda." }] },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      });
      const working = await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send({ query: "Przygotuj plik .docx.", provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", format: "docx", documentType: "other", styleProfile: "lex-classic-clean-v1", attachments: [] });
      expect(working.status, JSON.stringify(working.body)).toBe(201);
      const seed = (current.generate.mock.calls[0]?.[0] as { privacySeed?: { tokens: unknown[] } })?.privacySeed;
      expect(seed?.tokens.length).toBe(1);

      // "Pobierz .docx" in an AUTO conversation: the text exists, so no model routes it (live 2026-12-25: the
      // download waited for a routing pass and failed on its answer). The domain is the thread's own.
      const memory = await current.workspace.getCaseMemory({ caseId, caseDataKey: Buffer.alloc(32), keyVersion: 1 }).catch(() => ({ schemaVersion: 1, memos: [] }));
      vi.spyOn(current.workspace, "getCaseMemory").mockResolvedValue({ ...memory, evidence: { schemaVersion: 1, updatedAt: "2026-12-25T00:00:00.000Z", provisions: [], skills: ["shared", DR, "pisma-procesowe-v3"], sources: [] } } as never);
      current.generate.mockClear();
      current.generate.mockResolvedValueOnce({
        ast: { schemaVersion: "1", documentType: "pleading", locale: "pl-PL", styleProfile: "lex-classic-clean-v1", blocks: [{ type: "paragraph", text: "Pismo przygotowawcze powoda." }] },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      });
      const automatic = await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/generate`)
        .set("Authorization", authorization)
        .send({ query: `__LEX_SKILLS_V1__ ${JSON.stringify({ auto: true, manual: [], caseType: "AUTO" })}\nUżytkownik: Napisz pozew.\n\nAsystent: Projekt gotowy.\n\nUżytkownik: Przygotuj plik .docx z pismem.`, provider: "openai", model: "gpt-test", primarySkill: "AUTO", mode: "PRAWNIK", format: "docx", documentType: "pleading", styleProfile: "lex-classic-clean-v1", attachments: [] });
      expect(automatic.status, JSON.stringify(automatic.body)).toBe(201);
      expect(current.generate.mock.calls[0]?.[0]).toMatchObject({ primarySkill: DR, sourceText: { text: "Pismo przygotowawcze powoda [PII:PERSON:0001|GEN]." } });
      current.auth.close();
    });

    it("renders the user's own corrected pleading (MOD-REDAKCJA) without the pipeline, only for a Test A conversation", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I redaction strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String((await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Redakcja" }).expect(201)).body.caseId);
      const conversation = (first: string) =>
        `Użytkownik: ${first}\n\nAsystent: RAPORT REDAKCJI\nPOZEW O ZAPŁATĘ ...\n\nUżytkownik: Przygotuj plik .docx z pismem z ostatniej odpowiedzi Asystenta.`;
      const body = (first: string, source?: string) => ({
        query: conversation(first),
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        format: "docx",
        documentType: "pleading",
        styleProfile: "lex-classic-clean-v1",
        attachments: [],
        ...(source ? { source } : {})
      });
      const generate = (payload: Record<string, unknown>) =>
        request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(payload);

      await generate(body("Popraw mój pozew, żeby był bardziej stanowczy.")).expect(409, { error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
      await generate(body("Napisz pozew o zapłatę 30 000 zł.", "REDACTION")).expect(409, { error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
      expect(current.generate).not.toHaveBeenCalled();

      const rendered = await generate(body("Popraw mój pozew, żeby był bardziej stanowczy.", "REDACTION"));
      expect(rendered.status).toBe(201);
      expect(current.generate.mock.calls[0]?.[0]?.processRenderOnly).toBeUndefined();
      // Test A is checked on the earlier messages, not on the file request itself.
      expect(current.pleadingRedactionFor).toHaveBeenLastCalledWith("Popraw mój pozew, żeby był bardziej stanowczy.");
      current.auth.close();
    });
    it("long pleading: written in rounds within one step, revised by changed sections, a cut block reported", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I long draft strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Long" }).expect(201)).body.caseId
      );
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);

      const section = (roman: string, title: string) =>
        [`${roman}. ${title}`, ...Array.from({ length: 80 }, (_, n) => `${n + 1}. Twierdzenie ${roman}-${n + 1}: powód wykonał roboty zgodnie z umową i odebrał protokół częściowy.`)].join("\n");
      const sections = [section("I", "ŻĄDANIA"), section("II", "UZASADNIENIE"), section("III", "DOWODY")];
      current.execute.mockImplementation(async (input) => {
        const checkpoint = input.processWorkflowContext?.checkpoint ?? "";
        const round = Number(/DALSZY CIĄG PISMA — runda (\d)/u.exec(input.query)?.[1] ?? 0);
        const answer =
          checkpoint === "CP-ATAK"
            ? ["Raport CP-ATAK.", "=== PISMO ===", sections[round]!, round < 2 ? "=== CIĄG DALSZY ===" : "=== KONIEC PISMA ===", ...(round === 2 ? ["Rejestr CP-ATAK."] : [])].join("\n")
            : checkpoint === "CP-PODMIOT"
              ? ["Raport CP-PODMIOT.", "=== ZMIANA SEKCJI: II. UZASADNIENIE ===", "II. UZASADNIENIE", "1. Twierdzenie poprawione w CP-PODMIOT.", "=== KONIEC ZMIANY ==="].join("\n")
              : checkpoint === "CP-QUALITY"
                ? ["Raport CP-QUALITY.", "=== PISMO ===", "I. ŻĄDANIA", "1. Twierdzenie ucięte w poło"].join("\n")
                : checkpoint === "CP-AUDYT" || checkpoint === "CP-PEER"
                  ? [`Raport ${checkpoint}.`, "=== BEZ ZMIAN W TEKŚCIE ===", ...(checkpoint === "CP-PEER" ? ["RAPORT W3", "STATUS PISMA: do decyzji", "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM", "REJESTR KROKÓW"] : [])].join("\n")
                  : `Raport ${checkpoint}.`;
        return {
          sessionId: "session-long",
          status: "DRAFT_PRESENTABLE",
          provider: input.provider,
          model: input.model,
          primarySkill: input.primarySkill,
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          workflow: { id: "PROCESS_PLEADING_V1", result: "PASS", requiredResources: [], missingResources: [] }
        };
      });
      const body = {
        query: "Przygotuj pismo procesowe w trybie automatycznym.",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
      };
      let stage = "";
      const answers: string[] = [];
      for (let turn = 0; turn < 8 && stage !== "FINAL"; turn += 1) {
        const response = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
        stage = response.body.processWorkflow.stage;
        answers.push(String(response.body.answer));
      }
      expect(stage).toBe("FINAL");

      const queries = current.execute.mock.calls.map((call) => call[0]);
      const rounds = queries.filter((input) => input.processWorkflowContext?.checkpoint === "CP-ATAK");
      expect(rounds).toHaveLength(3);
      expect(rounds[1]!.query).toContain("DALSZY CIĄG PISMA — runda 1");
      expect(rounds[2]!.query).toContain("I. ŻĄDANIA");
      // A revising step on the long draft is told to return its changes only.
      const podmiot = queries.find((input) => input.processWorkflowContext?.checkpoint === "CP-PODMIOT");
      expect(podmiot?.processWorkflowContext?.draft?.text.length).toBeGreaterThan(18_000);

      const stored = await request(current.app).get(`/api/cases/${caseId}/workflow/process-pleading/draft`).set("Authorization", authorization).expect(200);
      expect(stored.body.draft.versions.map((item: { checkpoint: string }) => item.checkpoint)).toEqual(["CP-ATAK", "CP-PODMIOT"]);
      const latest = String(stored.body.draft.latest.text);
      expect(latest).toContain("1. Twierdzenie poprawione w CP-PODMIOT.");
      expect(latest).not.toContain("Twierdzenie II-2:");
      expect(latest).toContain("Twierdzenie I-80:");
      expect(latest).toContain("Twierdzenie III-80:");
      expect(latest.match(/^I\. ŻĄDANIA$/gmu)).toHaveLength(1);
      expect(latest).not.toContain("ucięte");
      expect(answers.join("\n")).toContain("Projekt pisma nie został zaktualizowany (CP-QUALITY):** tekst pisma ucięty");
      current.auth.close();
    });

    it("keeps the pleading text between stages, passes it to the next step and takes the user's versions", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I draft strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Draft" }).expect(201)).body.caseId
      );
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "AUTO" })
        .expect(201);
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`)
        .set("Authorization", authorization)
        .send({})
        .expect(200);

      current.execute.mockImplementation(async (input) => {
        const checkpoint = input.processWorkflowContext?.checkpoint ?? "";
        const answer = ["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"].includes(checkpoint)
          ? [
              `Raport ${checkpoint}.`,
              "=== PISMO ===",
              `Sąd Rejonowy dla Krakowa. Pozew o zapłatę kwoty 10 000 zł wraz z odsetkami ustawowymi za opóźnienie. Wersja ${checkpoint}.`,
              "=== KONIEC PISMA ===",
              ...(checkpoint === "CP-PEER" ? ["RAPORT W3", "STATUS PISMA: do decyzji", "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM", "REJESTR KROKÓW"] : [])
            ].join("\n")
          : `Raport ${checkpoint}.`;
        return {
          sessionId: "session-draft",
          status: "DRAFT_PRESENTABLE",
          provider: input.provider,
          model: input.model,
          primarySkill: input.primarySkill,
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          workflow: { id: "PROCESS_PLEADING_V1", result: "PASS", requiredResources: [], missingResources: [] }
        };
      });
      const body = {
        query: "Przygotuj pismo procesowe w trybie automatycznym.",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
      };
      let stage = "";
      const written: Array<{ checkpoint: string } | undefined> = [];
      for (let round = 0; round < 8 && stage !== "FINAL"; round += 1) {
        const response = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
        stage = response.body.processWorkflow.stage;
        written.push(response.body.processWorkflow.draftWritten);
      }
      expect(stage).toBe("FINAL");
      // The turn that wrote a new version says so (the UI makes the file from it).
      expect(written.filter(Boolean).length).toBeGreaterThan(0);

      // A bare "tak" once every stage is closed: the application's reply, no model turn (X P 19/26);
      // a question still goes the general way.
      const pinned = `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}\n`;
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send({ ...body, query: `${pinned}${body.query}\n\nAsystent: Pismo gotowe.\n\nUżytkownik: tak` }).expect(200);
      expect(current.execute.mock.calls.at(-1)![0].courtesyReply).toContain("Nie uruchamiam nowej analizy");
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send({ ...body, query: `${pinned}${body.query}\n\nAsystent: Pismo gotowe.\n\nUżytkownik: Jaki jest termin na odpowiedź?` }).expect(200);
      expect(current.execute.mock.calls.at(-1)![0].courtesyReply).toBeUndefined();

      // Every W3 step worked on the text of the step before, not on the chat.
      const contexts = current.execute.mock.calls.map((call) => call[0].processWorkflowContext);
      const quality = contexts.find((context) => context?.checkpoint === "CP-QUALITY");
      expect(quality?.draft?.text).toContain("Wersja CP-PODMIOT");
      expect(contexts.find((context) => context?.checkpoint === "CP-ATAK")?.draft).toBeUndefined();

      const stored = await request(current.app)
        .get(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .expect(200);
      expect(stored.body.draft.latest.text).toContain("Wersja CP-PEER");
      expect(stored.body.draft.versions.map((item: { checkpoint: string }) => item.checkpoint)).toEqual([
        "CP-ATAK",
        "CP-PODMIOT",
        "CP-QUALITY",
        "CP-AUDYT",
        "CP-PEER"
      ]);

      // A draft file stays tokenized even once the pipeline is FINAL.
      current.readState.mockImplementationOnce(async (stateCaseId: string, artifactId: string) => ({
        schemaVersion: 1 as const,
        caseId: stateCaseId,
        artifactId,
        format: "docx" as const,
        state: "TOKENIZED_VALIDATED" as const,
        tokenizedSha256: "a".repeat(64),
        vaultGeneration: 1,
        caseKeyVersion: 1,
        workflowRequirement: "PROCESS_PLEADING_FINAL" as const,
        processDocumentStatus: "DRAFT" as const,
        createdAt: "2026-10-05T00:00:00.000Z"
      }) as never);
      await request(current.app)
        .post(`/api/cases/${caseId}/artifacts/${current.artifactId}/deanonymization-intent`)
        .set("Authorization", authorization)
        .send({})
        .expect(409, { error: "PROCESS_PLEADING_DRAFT_ARTIFACT" });

      // A minor correction keeps FINAL; a substantive one goes back to W2 (§7.2).
      const minor = await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .send({ text: "Sąd Rejonowy dla Krakowa-Śródmieścia. Pozew o zapłatę.", change: "MINOR", expectedRevision: stored.body.draft.revision })
        .expect(200);
      expect(minor.body.state.stage).toBe("FINAL");
      expect(minor.body.draft.latest).toMatchObject({ source: "USER", change: "MINOR" });

      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .send({ text: "Inny tekst", change: "MINOR", expectedRevision: stored.body.draft.revision })
        .expect(409, { error: "PROCESS_PLEADING_DRAFT_CONFLICT" });

      const substantive = await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .send({ text: "Pozew o zapłatę 20 000 zł (zmiana żądania).", change: "SUBSTANTIVE", expectedRevision: minor.body.draft.revision })
        .expect(200);
      expect(substantive.body.state).toMatchObject({ stage: "W2", documentStatus: "DRAFT" });
      expect(substantive.body.state.checkpoints).toMatchObject({
        "CP-ATAK": "OPEN",
        "CP-QUALITY": "OPEN",
        "CP-AUDYT": "OPEN",
        "CP-PEER": "OPEN",
        "CP-PODMIOT": "CLOSED"
      });

      // The file renders the stored version: passed to the generator, checked, marked as a draft.
      const docBody = {
        // The automatic file after a step names no pleading keyword; its type does.
        query: "Przygotuj plik .docx z pismem z ostatniej odpowiedzi Asystenta.",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        format: "docx",
        documentType: "pleading",
        styleProfile: "lex-classic-clean-v1",
        attachments: []
      };
      current.generate.mockImplementation(async () => ({
        ast: {
          schemaVersion: "1",
          documentType: "pleading",
          locale: "pl-PL",
          styleProfile: "lex-classic-clean-v1",
          blocks: [{ type: "paragraph", content: [{ type: "text", text: "Pozew o zapłatę 20 000 zł (zmiana żądania)." }] }]
        },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      }));
      await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(docBody).expect(201);
      expect((current.generate.mock.calls.at(-1)?.[0] as { sourceText?: { text: string } }).sourceText?.text).toBe(
        "Pozew o zapłatę 20 000 zł (zmiana żądania)."
      );
      expect(JSON.stringify(current.createReady.mock.calls.at(-1)?.[0].ast.blocks[0])).toContain("PROJEKT – NIE SKŁADAĆ");

      current.generate.mockImplementation(async () => ({
        ast: {
          schemaVersion: "1",
          documentType: "pleading",
          locale: "pl-PL",
          styleProfile: "lex-classic-clean-v1",
          blocks: [{ type: "paragraph", content: [{ type: "text", text: "Zupełnie inne pismo o rozwód." }] }]
        },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      }));
      const unfaithful = await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(docBody);
      expect(unfaithful.status).toBe(422);
      expect(unfaithful.body.error).toBe("DOCUMENT_PLEADING_FIDELITY_FAILED");

      // The next step starts from the user's version.
      current.execute.mockClear();
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toMatchObject({
        checkpoint: "CP-ATAK",
        draft: { source: "USER", text: "Pozew o zapłatę 20 000 zł (zmiana żądania)." }
      });

      // A retelling that adds a date the stored pleading does not have: the file is made from the
      // stored text mechanically instead of HTTP 422.
      const letter = [
        "⬛ [UZUPEŁNIJ: miejscowość], dnia 17 grudnia 2026 r.",
        "",
        "Sąd Rejonowy dla Krakowa-Śródmieścia",
        "I Wydział Cywilny",
        "ul. Przy Rondzie 7, 31-547 Kraków",
        "",
        "Sygn. akt: I C 1/26",
        "",
        "Powód: Jan Kowalski",
        "",
        "Pozwany: Adam Nowak",
        "",
        "PISMO PRZYGOTOWAWCZE POWODA",
        "",
        "Powód wnosi o zasądzenie 20 000 zł wraz z odsetkami od dnia 4 maja 2026 r.",
        "",
        "Jan Kowalski",
        "(podpis)"
      ].join("\n");
      const now = await request(current.app).get(`/api/cases/${caseId}/workflow/process-pleading/draft`).set("Authorization", authorization).expect(200);
      const lettered = await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .send({ text: letter, change: "MINOR", expectedRevision: now.body.draft.revision })
        .expect(200);
      expect(lettered.body.draft.latest.text).toBe(letter);
      current.generate.mockImplementation(async () => ({
        ast: {
          schemaVersion: "1",
          documentType: "pleading",
          locale: "pl-PL",
          styleProfile: "lex-classic-clean-v1",
          blocks: [
            { type: "paragraph", content: [{ type: "text", text: "Powód wnosi o zasądzenie 20 000 zł wraz z odsetkami od dnia 4 maja 2026 r. (por. wyrok SN z dnia 16 stycznia 2017 r.)." }] },
            { type: "paragraph", content: [{ type: "text", text: "Jan Kowalski" }] }
          ]
        },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      }));
      await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send({ ...docBody, filename: "LexMachina-pismo-procesowe-szkic" }).expect(201);
      expect((current.createReady.mock.calls.at(-1)?.[0] as { filename?: string } | undefined)?.filename).toBe("LexMachina-pismo-procesowe-szkic.docx");
      const filed = JSON.stringify(current.createReady.mock.calls.at(-1)?.[0].ast);
      expect(filed).toContain("Powód wnosi o zasądzenie 20 000 zł wraz z odsetkami od dnia 4 maja 2026 r.");
      expect(filed).not.toContain("16 stycznia 2017");
      expect(filed).toContain("PROJEKT – NIE SKŁADAĆ");

      // The parties the model saw as symbols come back as empty fields: the file keeps the stored names.
      current.generate.mockImplementation(async () => ({
        ast: {
          schemaVersion: "1",
          documentType: "pleading",
          locale: "pl-PL",
          styleProfile: "lex-classic-clean-v1",
          blocks: letter
            .replace("⬛ [UZUPEŁNIJ: miejscowość]", "[Miejscowość]")
            .replaceAll("Jan Kowalski", "[Imię i nazwisko powoda]")
            .replace("Adam Nowak", "[Imię i nazwisko pozwanego]")
            .split("\n")
            .filter(Boolean)
            .map((text) => ({ type: "paragraph", content: [{ type: "text", text }] }))
        },
        aliasesUsed: [],
        sessionId: "session-generate",
        validationContext: {}
      }));
      await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(docBody).expect(201);
      const kept = JSON.stringify(current.createReady.mock.calls.at(-1)?.[0].ast);
      expect(kept).toContain("Jan Kowalski");
      expect(kept).toContain("Adam Nowak");
      expect(kept).not.toContain("[Imię i nazwisko");
      current.auth.close();
    });

    it("takes the draft as it is over the reviewer's PEER-STOP without running CP-PEER again (option a)", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I draft strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Draft" }).expect(201)).body.caseId
      );
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      current.execute.mockImplementation(async (input) => {
        const checkpoint = input.processWorkflowContext?.checkpoint ?? "";
        const answer = ["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"].includes(checkpoint)
          ? [`Raport ${checkpoint}.`, "=== PISMO ===", `Sąd Rejonowy dla Krakowa. Pozew o zapłatę 10 000 zł. Wersja ${checkpoint}.`, "=== KONIEC PISMA ===", ...(checkpoint === "CP-PEER" ? ["RAPORT W3", "STATUS PISMA: do decyzji", "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM", "REJESTR KROKÓW"] : [])].join("\n")
          : `Raport ${checkpoint}.`;
        return {
          sessionId: "session-draft",
          status: "DRAFT_PRESENTABLE",
          provider: input.provider,
          model: input.model,
          primarySkill: input.primarySkill,
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          workflow: { id: "PROCESS_PLEADING_V1", result: "PASS", requiredResources: [], missingResources: [], ...(checkpoint === "CP-PEER" ? { peerVerdict: "PEER-STOP" } : {}) }
        };
      });
      const body = { query: "Przygotuj pismo procesowe w trybie automatycznym.", provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } };
      let peerWritten = false;
      for (let round = 0; round < 8 && !peerWritten; round += 1) {
        const response = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
        peerWritten = response.body.processWorkflow?.draftWritten?.checkpoint === "CP-PEER";
      }
      expect(peerWritten).toBe(true);
      const state = await request(current.app).get(`/api/cases/${caseId}/workflow/process-pleading`).set("Authorization", authorization).expect(200);
      expect(state.body.state).toMatchObject({ stage: "W3", pendingCheckpoint: null, documentStatus: "DRAFT" });
      expect(state.body.state.checkpoints["CP-PEER"]).toBe("OPEN");

      current.execute.mockClear();
      const accepted = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send({
          ...body,
          query:
            "Przygotuj pismo procesowe w trybie automatycznym.\n\nAsystent: Recenzent zatrzymał pismo (PEER-STOP). a) Akceptuję pismo jako DRAFT; b) podam fakty." +
            "\n\nUżytkownik: a) Akceptuję pismo jako DRAFT. Fakty, których nie podałem (zarządzenie sądu, karty akt, miejscowość, prawomocność postanowienia, świadek pozwanych), " +
            "zostaw w piśmie jako wyraźnie oznaczone miejsca do uzupełnienia. Przygotuj plik .docx z oznaczeniem PROJEKT, bez ponownej recenzji i bez kolejnych etapów."
        })
        .expect(200);
      expect(current.execute).not.toHaveBeenCalled();
      expect(accepted.body.answer).toContain("Projekt pisma przyjęty jako DRAFT");
      expect(accepted.body.processWorkflow).toMatchObject({ stage: "W3", documentStatus: "DRAFT", draftWritten: { checkpoint: "CP-PEER" } });
      expect(accepted.body.processWorkflow.checkpoints["CP-PEER"]).toBe("OPEN");
      current.auth.close();
    });

    it("collects what each gate established by stages and gives it to the later steps (long documents)", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I findings strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Findings" }).expect(201)).body.caseId
      );
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const FINDINGS: Record<string, string> = {
        "CP-1c-lancuch": "ŁAŃCUCH: dowód D3 (umowa, s. 4) potwierdza fakt F2 (termin zapłaty 10 dni).",
        "CP-1d-anomalie": "ANOMALIA A1: faktura nr 7 nosi datę wcześniejszą niż umowa.",
        "CP-PRE-W2": "GATE-OK: art. 455 KC zweryfikowany w ELI."
      };
      current.execute.mockImplementation(async (input) => {
        const checkpoint = input.processWorkflowContext?.checkpoint ?? "";
        const answer = ["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"].includes(checkpoint)
          ? [`Raport ${checkpoint}.`, "=== PISMO ===", `Pozew o zapłatę. Wersja ${checkpoint}.`, "=== KONIEC PISMA ===", ...(checkpoint === "CP-PEER" ? ["RAPORT W3", "STATUS PISMA: do decyzji", "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM", "REJESTR KROKÓW"] : [])].join("\n")
          : FINDINGS[checkpoint] ?? `Raport ${checkpoint}.`;
        return {
          sessionId: "session-findings",
          status: "DRAFT_PRESENTABLE",
          provider: input.provider,
          model: input.model,
          primarySkill: input.primarySkill,
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          workflow: { id: "PROCESS_PLEADING_V1", result: "PASS", requiredResources: [], missingResources: [] }
        };
      });
      const body = { query: "Przygotuj pismo procesowe w trybie automatycznym.", provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } };
      let stage = "";
      for (let round = 0; round < 20 && stage !== "FINAL"; round += 1) {
        stage = (await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200)).body.processWorkflow.stage;
      }
      expect(stage).toBe("FINAL");
      const contexts = current.execute.mock.calls.map((call) => call[0].processWorkflowContext);
      // A step gets the findings of the steps before it, never its own or later ones.
      const atak = contexts.find((context) => context?.checkpoint === "CP-ATAK");
      expect(atak?.findings?.["CP-1c-lancuch"]?.text).toBe(FINDINGS["CP-1c-lancuch"]);
      expect(atak?.findings?.["CP-PRE-W2"]?.text).toBe(FINDINGS["CP-PRE-W2"]);
      const peer = contexts.find((context) => context?.checkpoint === "CP-PEER");
      expect(peer?.findings?.["CP-1d-anomalie"]?.text).toBe(FINDINGS["CP-1d-anomalie"]);
      // A writing step keeps its report, not the pleading (the draft holds the pleading).
      expect(peer?.findings?.["CP-ATAK"]?.text).toBe("Raport CP-ATAK.");
      expect(contexts.find((context) => context?.checkpoint === "CP-1a")?.findings).toBeUndefined();
    });

    it("keeps the evidence inventory a step built and gives it to the later steps", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I evidence strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String((await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Evidence" }).expect(201)).body.caseId);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const inventory = {
        schemaVersion: 1 as const,
        builtAt: "2026-11-12T10:00:00.000Z",
        chunks: {},
        items: [{ id: "D1", documentId: "doc-1", chunk: 0, pages: "4", kind: "dokument prywatny", fact: "Umowę zawarto 1 marca 2024 r.", quote: "Strony zawarły umowę", quoteVerified: true, strength: "B" as const }],
        failed: []
      };
      current.execute.mockImplementation(async (input) => {
        const checkpoint = input.processWorkflowContext?.checkpoint ?? "";
        if (checkpoint === "CP-1c-lancuch") await input.processWorkflowContext!.saveEvidence!(inventory);
        const answer = ["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"].includes(checkpoint)
          ? [`Raport ${checkpoint}.`, "=== PISMO ===", `Pozew o zapłatę. Wersja ${checkpoint}.`, "=== KONIEC PISMA ===", ...(checkpoint === "CP-PEER" ? ["RAPORT W3", "STATUS PISMA: do decyzji", "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM", "REJESTR KROKÓW"] : [])].join("\n")
          : `Raport ${checkpoint}.`;
        return {
          sessionId: "session-evidence",
          status: "DRAFT_PRESENTABLE",
          provider: input.provider,
          model: input.model,
          primarySkill: input.primarySkill,
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          workflow: { id: "PROCESS_PLEADING_V1", result: "PASS", requiredResources: [], missingResources: [] }
        };
      });
      const body = { query: "Przygotuj pismo procesowe w trybie automatycznym.", provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } };
      let stage = "";
      for (let round = 0; round < 20 && stage !== "FINAL"; round += 1) {
        stage = (await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200)).body.processWorkflow.stage;
      }
      expect(stage).toBe("FINAL");
      const contexts = current.execute.mock.calls.map((call) => call[0].processWorkflowContext);
      expect(contexts.find((context) => context?.checkpoint === "CP-1c-lancuch")?.evidence).toBeUndefined();
      expect(contexts.find((context) => context?.checkpoint === "CP-ATAK")?.evidence?.items[0]?.fact).toBe("Umowę zawarto 1 marca 2024 r.");
      expect(contexts.find((context) => context?.checkpoint === "CP-PEER")?.evidence?.items).toHaveLength(1);
    });

    it("sends a step back with remarks and gives them to its next run", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner", displayName: "Owner", password: "G39I remarks strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Remarks" }).expect(201)).body.caseId
      );
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "CHECKPOINT" })
        .expect(201);
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`)
        .set("Authorization", authorization)
        .send({})
        .expect(200);
      const body = {
        query: "Przygotuj pismo procesowe w tej sprawie.",
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
      };
      const first = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
      const pending = first.body.processWorkflow.pendingCheckpoint;
      expect(pending).toBeTruthy();

      const revised = await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/revise`)
        .set("Authorization", authorization)
        .send({ checkpoint: pending, remarks: "Dodaj zarzut przedawnienia." })
        .expect(200);
      expect(revised.body.state.pendingCheckpoint).toBeNull();
      expect(revised.body.state.checkpoints[pending]).toBe("OPEN");

      current.execute.mockClear();
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(body).expect(200);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toMatchObject({
        checkpoint: pending,
        remarks: "Dodaj zarzut przedawnienia."
      });
      const draft = await request(current.app)
        .get(`/api/cases/${caseId}/workflow/process-pleading/draft`)
        .set("Authorization", authorization)
        .expect(200);
      expect(draft.body.draft?.remarks).toBeUndefined();
      current.auth.close();
    });

    it("moves the pipeline by typed replies as pisma-procesowe-v3 asks: \"a\", \"tak\", remarks; \"daj mi dokument\" confirms without skipping steps", async () => {
      const current = fixture();
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: "owner-chat", displayName: "Owner Chat", password: "G39I chat replies strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String(
        (await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Chat replies" }).expect(201)).body.caseId
      );
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/process-pleading/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "CHECKPOINT" })
        .expect(201);
      const envelope = `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}`;
      const send = (text: string) => ({
        query: `${envelope}\nPrzygotuj pismo procesowe w tej sprawie.\n\nAsystent: Raport etapu.\n\nUżytkownik: ${text}`,
        provider: "openai",
        model: "gpt-test",
        primarySkill: DR,
        mode: "PRAWNIK",
        knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
      });

      // "a" to INFORMACJA PRZED STARTEM: the start is accepted and CP-1a runs in the same turn.
      const accepted = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send("a")).expect(200);
      expect(current.execute.mock.calls.map((call) => call[0].processWorkflowContext?.checkpoint)).toEqual(["CP-1a"]);
      expect(accepted.body.processWorkflow.pendingCheckpoint).toBe("CP-1a");
      expect(String(accepted.body.answer)).toMatch(/^Twoja odpowiedź: start pisma zaakceptowany\./);

      // "tak" confirms CP-1a and runs the next checkpoint (CHECKPOINT mode stays).
      current.execute.mockClear();
      const confirmed = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send("tak")).expect(200);
      expect(confirmed.body.processWorkflow.checkpoints["CP-1a"]).toBe("CLOSED");
      expect(confirmed.body.processWorkflow.mode).toBe("CHECKPOINT");
      // The next step gets the panel's "Kontynuuj" with the reply quoted, not the bare "tak".
      expect(String(current.execute.mock.calls[0]?.[0].query)).toContain("Użytkownik: Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem. Odpowiedź użytkownika na poprzedni etap: «tak»");
      const second = confirmed.body.processWorkflow.pendingCheckpoint;
      expect(second).toBeTruthy();

      // A client sending only the message ("tak", no "Użytkownik:" history): the step is confirmed and the
      // next one runs with the panel's "Kontynuuj", not with the bare "tak".
      current.execute.mockClear();
      const bare = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization)
        .send({ ...send("tak"), query: `${envelope}\ntak` }).expect(200);
      expect(bare.body.processWorkflow.checkpoints[second]).toBe("CLOSED");
      expect(String(current.execute.mock.calls[0]?.[0].query)).toContain(`${PLEADING_CONTINUATION_TEXT} Odpowiedź użytkownika na poprzedni etap: «tak»`);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext?.checkpoint).toBeTruthy();
      const third = bare.body.processWorkflow.pendingCheckpoint;
      expect(third).toBeTruthy();

      // A reply that changes the result sends the step back and runs it again with the reply as remarks.
      current.execute.mockClear();
      const revised = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send("porzuć ścieżkę D")).expect(200);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toMatchObject({ checkpoint: third, remarks: "porzuć ścieżkę D" });
      expect(revised.body.processWorkflow.pendingCheckpoint).toBe(third);
      expect(String(revised.body.answer)).toContain(`etap ${third} wykonuję ponownie`);
      // A question is not an answer to the step: it is answered the general way (no step context,
      // no pleading skill pinned), the step still waits for confirmation and the answer says so.
      for (const text of ["Jaki jest termin na zażalenie?", "NIE"]) {
        current.execute.mockClear();
        const general = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send(text)).expect(200);
        expect(current.execute, text).toHaveBeenCalledTimes(1);
        const input = current.execute.mock.calls[0]![0];
        expect(input.processWorkflowContext, text).toBeUndefined();
        const envelope = JSON.parse(String(input.query).split("\n", 1)[0]!.slice(SKILL_SELECTION_ENVELOPE_PREFIX.length + 1));
        expect(envelope.manual, text).not.toContain("pisma-procesowe-v3");
        expect(envelope.workflow, text).toBeNull();
        expect(envelope.execution, text).not.toContain("pisma-procesowe-v3");
        expect(String(general.body.answer), text).toMatch(new RegExp(`^Etap ${third} pisma procesowego czeka na potwierdzenie`));
        expect(general.body.workflowLane, text).toEqual({ workflow: "PROCESS_PLEADING_V1", action: "GENERAL", reason: "PROCESS_PLEADING_CONFIRMATION_REQUIRED" });
        expect(general.body.processWorkflow, text).toBeUndefined();
        const kept = await request(current.app).get(`/api/cases/${caseId}/workflow/process-pleading`).set("Authorization", authorization).expect(200);
        expect(kept.body.state.pendingCheckpoint, text).toBe(third);
        expect(kept.body.state.checkpoints[third], text).toBe("PENDING_CONFIRMATION");
      }
      current.execute.mockClear();
      // "C" (an option of the report's choice) runs the step again on that choice.
      const chosen = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send("C")).expect(200);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toMatchObject({ checkpoint: third, remarks: "C" });
      expect(String(chosen.body.answer)).toContain("z Twoim wyborem «C»");

      // "ok trzymaj to i daj mi dokument": the step is confirmed like "ok", the next one runs and
      // waits (ZAKAZ-CP); the answer says the file comes after all steps (ZAKAZ-12).
      current.execute.mockClear();
      const finish = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(send("ok trzymaj to i daj mi dokument")).expect(200);
      expect(finish.body.processWorkflow.checkpoints[third]).toBe("CLOSED");
      expect(finish.body.processWorkflow.mode).toBe("CHECKPOINT");
      expect(current.execute).toHaveBeenCalledTimes(1);
      expect(finish.body.processWorkflow.pendingCheckpoint).toBeTruthy();
      expect(finish.body.processAuto).toBeUndefined();
      expect(String(finish.body.answer)).toContain(`etap ${third} potwierdzony`);
      expect(String(finish.body.answer)).toContain("plik .docx powstanie dopiero po zamknięciu wszystkich etapów");
      current.auth.close();
    });

    // workflow-lane.ts: the pipeline's order does not stop the message any more.
    async function owner(current: ReturnType<typeof fixture>, login: string) {
      const bootstrap = await request(current.app)
        .post("/api/auth/bootstrap")
        .send({ loginName: login, displayName: "Owner Lane", password: "G39I lane strong password 2026" })
        .expect(201);
      const authorization = `Bearer ${String(bootstrap.body.sessionToken)}`;
      const caseId = String((await request(current.app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Lane" }).expect(201)).body.caseId);
      return { authorization, caseId };
    }
    const turn = (caseId: string | null, query: string) => ({
      query,
      provider: "openai",
      model: "gpt-test",
      primarySkill: DR,
      mode: "PRAWNIK",
      knowledge: { ...(caseId ? { caseId } : {}), includeCase: false, includeFirm: false, limit: 8 }
    });
    const pleadingState = async (current: ReturnType<typeof fixture>, authorization: string, caseId: string) =>
      (await request(current.app).get(`/api/cases/${caseId}/workflow/process-pleading`).set("Authorization", authorization).expect(200)).body.state;

    it("starts the pipeline from the request for the pleading (no 409 PROCESS_PLEADING_STATE_REQUIRED) and says so", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-start");
      const started = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(turn(caseId, "Przygotuj pismo procesowe w tej sprawie.")).expect(200);
      expect(current.execute).toHaveBeenCalledTimes(1);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toMatchObject({ stage: "W1", checkpoint: "CP-1a", mode: "CHECKPOINT" });
      expect(started.body.workflowLane).toEqual({ workflow: "PROCESS_PLEADING_V1", action: "STARTED", reason: "PROCESS_PLEADING_STATE_REQUIRED", processMode: "CHECKPOINT" });
      expect(started.body.workflowNotices).toHaveLength(1);
      expect(String(started.body.answer)).toMatch(/^Rozpoczęto przygotowanie pisma procesowego etapami, z potwierdzaniem wyniku[^]*automatycznie[^]*\n\ndraft$/u);
      // The step's checkpoint is not skipped: it waits for the user's confirmation.
      expect(started.body.processWorkflow.pendingCheckpoint).toBe("CP-1a");
      const state = await pleadingState(current, authorization, caseId);
      expect(state).toMatchObject({ mode: "CHECKPOINT", startAccepted: true, stage: "W1", pendingCheckpoint: "CP-1a" });
      expect(state.checkpoints["CP-1a"]).toBe("PENDING_CONFIRMATION");
      current.auth.close();
    });

    it("starts the automatic mode when the request asks for it", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-auto");
      const started = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(turn(caseId, "Przygotuj pismo procesowe w tej sprawie automatycznie, bez potwierdzania etapów."))
        .expect(200);
      expect(started.body.workflowLane).toMatchObject({ action: "STARTED", processMode: "AUTO" });
      expect(String(started.body.answer)).toMatch(/^Rozpoczęto przygotowanie pisma procesowego etapami w trybie automatycznym/u);
      expect((await pleadingState(current, authorization, caseId)).mode).toBe("AUTO");
      current.auth.close();
    });

    it("answers a question before the start's acceptance the general way, the start still waiting", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-cg");
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" }).expect(201);
      const envelope = `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}`;
      const answered = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(turn(caseId, `${envelope}\nJaki jest termin na wniesienie odpowiedzi na pozew?`))
        .expect(200);
      expect(current.execute).toHaveBeenCalledTimes(1);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toBeUndefined();
      expect(String(current.execute.mock.calls[0]?.[0].query)).not.toMatch(/"(?:manual|execution|caseType)":\[[^\]]*pisma-procesowe-v3/u);
      expect(answered.body.workflowLane).toEqual({ workflow: "PROCESS_PLEADING_V1", action: "GENERAL", reason: "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED" });
      expect(String(answered.body.answer)).toMatch(/^Przygotowanie pisma procesowego w tej sprawie czeka na akceptację startu/u);
      expect(await pleadingState(current, authorization, caseId)).toMatchObject({ stage: "CG_ACCEPTANCE", startAccepted: false });
      current.auth.close();
    });

    it("answers a pleading request with no case the general way, with no state written", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-nocase");
      const answered = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(turn(null, "Przygotuj pismo procesowe.")).expect(200);
      expect(current.execute).toHaveBeenCalledTimes(1);
      expect(current.execute.mock.calls[0]?.[0].processWorkflowContext).toBeUndefined();
      expect(answered.body.workflowLane).toEqual({ workflow: "PROCESS_PLEADING_V1", action: "GENERAL", reason: "PROCESS_PLEADING_CASE_REQUIRED" });
      expect(String(answered.body.answer)).toMatch(/^Etap „Pismo procesowe” prowadzę tylko w jednej sprawie/u);
      expect(await pleadingState(current, authorization, caseId)).toBeNull();
      current.auth.close();
    });

    it("keeps refusing a case the user has no access to (no auto-start in someone else's case)", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-access");
      const password = "G39I other user strong password 2026";
      await request(current.app).post("/api/admin/users").set("Authorization", authorization).send({ loginName: "other-lane", displayName: "Other", password }).expect(201);
      const login = await request(current.app).post("/api/auth/login").send({ loginName: "other-lane", password }).expect(200);
      const refused = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", `Bearer ${String(login.body.sessionToken)}`)
        .send(turn(caseId, "Przygotuj pismo procesowe w tej sprawie."));
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.body.workflowLane).toBeUndefined();
      expect(current.execute).not.toHaveBeenCalled();
      expect(await pleadingState(current, authorization, caseId)).toBeNull();
      current.auth.close();
    });

    it("keeps a long answer to the step's questions in the pipeline: the next step runs with the answer quoted", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-lane-long");
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const auto = (text: string) => ({
        ...turn(caseId, `${SKILL_SELECTION_ENVELOPE_PREFIX} {"auto":true,"manual":[]}\n${text}`),
        primarySkill: "AUTO"
      });
      // CP-1a: its report asks questions A-F; the user confirms the step in the panel.
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(auto("Przygotuj odpowiedź na pozew w tej sprawie.")).expect(200);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/confirm`).set("Authorization", authorization).send({ checkpoint: "CP-1a" }).expect(200);
      const before = await pleadingState(current, authorization, caseId);
      expect(before.pendingCheckpoint).toBeNull();
      const next = before.checkpoints["CP-1a"] === "CLOSED" ? Object.entries(before.checkpoints).find(([, status]) => status === "OPEN")?.[0] : undefined;
      expect(next).toBeTruthy();

      const answer = [
        "Odpowiedzi do CP-1a:",
        "A. Wariant (b) — pozwany kwestionuje roszczenie co do zasady, nie tylko co do wysokości; umowa z 12 marca 2025 r. nie przewidywała kary umownej w tej wysokości.",
        "B. Faktura VAT nr 15/2025 nie została doręczona; mamy potwierdzenie z poczty, że przesyłka wróciła z adnotacją „zwrot – nie podjęto w terminie”.",
        "C. Świadek Jan Nowak był obecny przy odbiorze prac i potwierdzi usterki opisane w protokole z 3 kwietnia 2025 r.",
        "D. Potrącenie: zgłaszamy wierzytelność z tytułu kosztów usunięcia wad (8 400 zł) — oświadczenie wysłano 20 maja 2025 r.",
        "E. Zarzut przedawnienia odpada, roszczenie jest w terminie; nie podnosimy go.",
        "F. Wnosimy o przeprowadzenie dowodu z opinii biegłego z zakresu budownictwa na okoliczność wartości robót i istnienia wad.",
        "Przejdź dalej."
      ].join("\n");
      expect(answer.length).toBeGreaterThan(700);
      current.execute.mockClear();
      const thread = `Przygotuj odpowiedź na pozew w tej sprawie.\n\nAsystent: Raport CP-1a z pytaniami A–F.\n\nUżytkownik: ${answer}`;
      const response = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(auto(thread)).expect(200);
      expect(current.execute).toHaveBeenCalledTimes(1);
      const input = current.execute.mock.calls[0]![0];
      expect(input.processWorkflowContext).toMatchObject({ stage: "W1", checkpoint: next });
      expect(String(input.query)).toContain(`Odpowiedź użytkownika na poprzedni etap: «${answer}»`);
      expect(response.body.processWorkflow.pendingCheckpoint).toBe(next);
      expect(response.body.workflowLane).toBeUndefined();

      // A question of its own in the running pipeline is answered the general way, the next step not run.
      current.execute.mockClear();
      const aside = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(auto(`${thread}\n\nAsystent: Raport etapu.\n\nUżytkownik: Jaki jest termin na zażalenie?`));
      expect(aside.status).toBe(200);
      expect(current.execute.mock.calls[0]![0].processWorkflowContext).toBeUndefined();
      expect(aside.body.workflowLane?.action).toBe("GENERAL");
      current.auth.close();
    });
    it("P4–P6: „sprawdź … i dodaj do pisma” zostaje w piśmie, uwagi w trybie automatycznym cofają etap, a polecenia obowiązują dalej", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-p4-p6");
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const auto = (text: string) => ({
        ...turn(caseId, `${SKILL_SELECTION_ENVELOPE_PREFIX} {"auto":true,"manual":[]}\n${text}`),
        primarySkill: "AUTO"
      });
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(auto("Przygotuj odpowiedź na pozew w tej sprawie.")).expect(200);
      expect((await pleadingState(current, authorization, caseId)).pendingCheckpoint).toBe("CP-1a");

      // P4: before, "Sprawdź…" opened a task of its own and the result never reached the letter.
      // (A message naming case law needs orzeczenia-sadowe-v2, absent from this registry: the unit test covers it.)
      const command = "Sprawdź, czy roszczenie się przedawniło, i dodaj to do pisma";
      expect(asksForOtherTask(command)).toBe(true);
      const thread = `Przygotuj odpowiedź na pozew w tej sprawie.\n\nAsystent: Raport CP-1a. Napisz „tak”, aby przejść dalej.\n\nUżytkownik: ${command}`;
      current.execute.mockClear();
      const kept = await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(auto(thread)).expect(200);
      expect(current.execute).toHaveBeenCalledTimes(1);
      expect(current.execute.mock.calls[0]![0].processWorkflowContext).toMatchObject({ checkpoint: "CP-1a", remarks: command });
      expect(current.execute.mock.calls[0]![0].workflowInterjectionBlock).toBeUndefined();
      expect(kept.body.workflowLane?.action).not.toBe("GENERAL");

      // P6: the remarks bind the later steps through the case's register (also after the chat is trimmed).
      // The thread pinned to the pipeline (as the web client sends it), "tak" confirms CP-1a.
      const pinned = `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}`;
      current.execute.mockClear();
      await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send({ ...turn(caseId, `${pinned}\n${thread}\n\nAsystent: Raport CP-1a po poprawce. Napisz „tak”, aby przejść dalej.\n\nUżytkownik: tak`), primarySkill: DR })
        .expect(200);
      const later = current.execute.mock.calls[0]![0];
      expect(later.processWorkflowContext?.checkpoint).toBe("CP-1b");
      expect(String(later.query)).toContain("[Polecenia i korekty użytkownika");
      expect(String(later.query)).toContain(`do etapu CP-1a: ${command}`);
      current.auth.close();
    });

    it("P5: w trybie automatycznym uwagi wysyłają do poprawy ostatni zamknięty etap", async () => {
      const current = fixture();
      const { authorization, caseId } = await owner(current, "owner-p5");
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/initialize`).set("Authorization", authorization).send({ mode: "AUTO" }).expect(201);
      await request(current.app).post(`/api/cases/${caseId}/workflow/process-pleading/accept-start`).set("Authorization", authorization).send({}).expect(200);
      const auto = (text: string) => ({
        ...turn(caseId, `${SKILL_SELECTION_ENVELOPE_PREFIX} {"auto":true,"manual":[]}\n${text}`),
        primarySkill: "AUTO"
      });
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send(auto("Przygotuj odpowiedź na pozew w trybie automatycznym.")).expect(200);
      const before = await pleadingState(current, authorization, caseId);
      const order = Object.keys(before.checkpoints);
      const last = [...order].reverse().find((checkpoint) => before.checkpoints[checkpoint] === "CLOSED");
      expect(last).toBeTruthy();

      current.execute.mockClear();
      const response = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(auto("Przygotuj odpowiedź na pozew w trybie automatycznym.\n\nAsystent: Etapy wykonane.\n\nUżytkownik: Dodaj zarzut przedawnienia."))
        .expect(200);
      const first = current.execute.mock.calls[0]![0];
      expect(first.processWorkflowContext).toMatchObject({ checkpoint: last, remarks: "Dodaj zarzut przedawnienia." });
      expect(first.workflowInterjectionBlock).toBeUndefined();
      expect(String(response.body.answer)).toContain(`etap ${last} wykonuję ponownie z Twoimi uwagami`);
      current.auth.close();
    });
  }
);
