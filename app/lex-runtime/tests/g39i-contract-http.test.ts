import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from "vitest";
import {
  createLexHttpApp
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
import {
  SESSION_EXECUTION_INTERNAL,
  type SessionExecutionResponse,
  type SessionExecutor
} from "../src/session-executor.js";
import {
  SecureCaseArtifactStore
} from "../src/case-artifact-store.js";
import { FIXTURE_JURISDICTION, writeJurisdictionManifest } from "./jurisdiction-fixture.js";

const roots: string[] = [];
const DR =
  "dr-02-prawo-cywilne-rodzinne-gospodarcze";

function writeFixture(
  root: string,
  relative: string,
  content: string
): void {
  // JUR:<key>: the module the jurisdiction manifest addresses (as prawo-polskie-v2 in the corpus).
  if (relative.startsWith("JUR:")) {
    writeJurisdictionManifest(root);
    relative = FIXTURE_JURISDICTION[relative]!;
  }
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

function registry():
  LexSkillRegistry {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g39i-contract-skills-"
      )
    );
  roots.push(root);

  for (
    const [name, type, description]
    of [
      [
        "prawo-polskie-v2",
        "domain-router",
        "routing polskiego prawa"
      ],
      [
        DR,
        "domain",
        "cywilne gospodarcze"
      ],
      [
        "analizator-umow-v1",
        "executive-umowy",
        "analiza redakcja przygotowanie umowy kontraktu"
      ]
    ] as const
  ) {
    writeFixture(
      root,
      `${name}/SKILL.md`,
      [
        "---",
        `name: ${name}`,
        'version: "test"',
        `type: ${type}`,
        `description: "${description}"`,
        "---",
        "# fixture"
      ].join("\n")
    );
  }

  writeFixture(
    root,
    "prawo-polskie-v2/ROUTING-MAP.md",
    `${DR}\n`
  );

  for (
    const relative
    of [
      "shared/UNIVERSAL-RUNTIME-ADAPTER.md",
      "JUR:weryfikacja-przepisow-kanon",
      "shared/SELF-CHECK-ANTY-FASADA.md",
      "shared/MOD-STEP-TRACKER.md"
    ]
  ) {
    writeFixture(
      root,
      relative,
      `fixture:${relative}\n`
    );
  }

  const result =
    new LexSkillRegistry(root);
  expect(result.scan())
    .toEqual([]);
  return result;
}

function fixture(
  blocked = false,
  // A tool call refused on the way, the step itself passing (it ended in HTTP 500 before);
  // a string names the refused target (a privacy refusal still holds the step).
  refusedStep: boolean | string = false
) {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g39i-contract-data-"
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
  const artifacts =
    new SecureCaseArtifactStore({
      rootDir: root
    });

  const execute =
    vi.fn<
      SessionExecutor["execute"]
    >(
      async (input) => {
        const result:
          SessionExecutionResponse = {
          sessionId:
            "session-g39i-contract",
          status:
            blocked
              ? "BLOCKED"
              : "DRAFT_PRESENTABLE",
          provider:
            input.provider,
          model:
            input.model,
          primarySkill:
            input.primarySkill,
          ...(!blocked
            ? {
                answer:
                  "contract-step-result"
              }
            : {}),
          finalization:
            blocked
              ? "BLOCKED"
              : "PASS",
          blockedReferences: [],
          verification: {
            records: 0,
            verified: 0,
            supported: 0,
            unverified: 0
          },
          evidence: [],
          audit: {
            result:
              blocked
                ? "BLOCKED"
                : "PASS",
            eventCount:
              blocked
                ? 1
                : refusedStep
                  ? 4
                  : 3,
            closed: true
          },
          workflow: {
            id:
              "CONTRACT_ANALYSIS_V1",
            result:
              blocked
                ? "BLOCKED"
                : "PASS",
            requiredResources: [],
            missingResources: []
          }
        };

        if (!blocked) {
          Object.defineProperty(
            result,
            SESSION_EXECUTION_INTERNAL,
            {
              value: {
                verificationRecords: [],
                auditEvents: [
                  {
                    sequence: 1,
                    timestamp:
                      "2026-09-18T07:00:00.000Z",
                    type:
                      "session_started",
                    target:
                      "session-g39i-contract",
                    status: "OK"
                  },
                  {
                    sequence: 2,
                    timestamp:
                      "2026-09-18T07:00:01.000Z",
                    type: "gate",
                    target:
                      "G39H_WORKFLOW_FINALIZATION",
                    status: "OK"
                  },
                  ...(refusedStep
                    ? [
                        {
                          sequence: 3,
                          timestamp: "2026-09-18T07:00:01.500Z",
                          type: "tool_decision",
                          target: typeof refusedStep === "string" ? refusedStep : "read_legal_resource:analizator-umow-v1/references/brak.md",
                          status: "BLOCKED"
                        }
                      ]
                    : []),
                  {
                    sequence: refusedStep ? 4 : 3,
                    timestamp:
                      "2026-09-18T07:00:02.000Z",
                    type:
                      "session_closed",
                    target:
                      "session-g39i-contract",
                    status: "OK"
                  }
                ]
              },
              enumerable: false
            }
          );
        }

        return result;
      }
    );

  const generate = vi.fn();
  const core =
    createLexHttpApp({
      registry: registry(),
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
      contractWorkflowStore:
        workspace,
      secureCaseArtifactStore:
        artifacts,
      sessionExecutor: {
        execute
      },
      documentAstGenerator: { generate } as never,
      documentAuthoringService: { createReady: vi.fn() } as never,
      documentService: { forget: vi.fn(() => false) } as never
    });

  const app = express();
  app.use(
    express.json({
      limit: "2mb"
    })
  );
  registerWorkspaceRoutes(
    app,
    {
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
    }
  );
  app.use(core);

  return {
    root,
    app,
    auth,
    execute,
    generate
  };
}

async function bootstrapCase(
  current:
    ReturnType<
      typeof fixture
    >,
  suffix: string
) {
  const bootstrap =
    await request(
      current.app
    )
      .post(
        "/api/auth/bootstrap"
      )
      .send({
        loginName:
          `contract-${suffix}`,
        displayName:
          "Contract Owner",
        password:
          `G39I contract ${suffix} strong password 2026`
      })
      .expect(201);

  const authorization =
    `Bearer ${String(
      bootstrap.body
        .sessionToken
    )}`;

  const created =
    await request(
      current.app
    )
      .post("/api/cases")
      .set(
        "Authorization",
        authorization
      )
      .send({
        displayName:
          "Contract analysis E2E"
      })
      .expect(201);

  return {
    authorization,
    caseId:
      String(
        created.body.caseId
      )
  };
}

function sessionBody(
  caseId: string
) {
  return {
    query:
      "Przygotuj projekt umowy i wykonaj analizę kontraktową.",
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
      includeCase: false,
      includeFirm: false,
      limit: 8
    }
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
  "G39I contract-analysis HTTP integration",
  () => {
    it(
      "sets the mode the request means itself and runs the first step (no 409 CONTRACT_STATE_REQUIRED)",
      async () => {
        const current =
          fixture();
        const {
          authorization,
          caseId
        } =
          await bootstrapCase(
            current,
            "missing"
          );

        const response = await request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send(sessionBody(caseId))
          .expect(200);

        // "… i wykonaj analizę kontraktową": the analysis (the chat's own rule, contract-mode.ts).
        expect(current.execute).toHaveBeenCalledTimes(1);
        expect(current.execute.mock.calls[0]?.[0].contractWorkflowContext).toMatchObject({ mode: "ANALYSIS", checkpoint: "AU-F0" });
        expect(response.body.workflowLane).toEqual({ workflow: "CONTRACT_ANALYSIS_V1", action: "STARTED", reason: "CONTRACT_STATE_REQUIRED", contractMode: "ANALYSIS" });
        expect(String(response.body.answer)).toMatch(/^Ustawiono tryb pracy z umową dla tej sprawy: „Analiza umowy”/u);
        const state = await request(current.app)
          .get(`/api/cases/${caseId}/workflow/contract-analysis`)
          .set("Authorization", authorization)
          .expect(200);
        expect(state.body.state.mode).toBe("ANALYSIS");

        current.auth.close();
      }
    );

    it(
      "sends a contract file request to the chat pipeline instead of the engine's 422",
      async () => {
        const current = fixture();
        const { authorization, caseId } = await bootstrapCase(current, "file");
        // Before: the file path ran CONTRACT_ANALYSIS_V1 without its state and the engine
        // answered HTTP 422 "Persisted contract-analysis context is required.".
        await request(current.app)
          .post(`/api/cases/${caseId}/artifacts/generate`)
          .set("Authorization", authorization)
          .send({
            ...sessionBody(caseId),
            query: "Przygotuj projekt umowy i wykonaj analizę kontraktową w pliku docx.",
            format: "docx",
            documentType: "contract",
            styleProfile: "lex-classic-clean-v1",
            attachments: []
          })
          .expect(409, { error: "WORKFLOW_PIPELINE_REQUIRED", workflow: "CONTRACT_ANALYSIS_V1" });
        expect(current.generate).not.toHaveBeenCalled();
        expect(current.execute).not.toHaveBeenCalled();
        current.auth.close();
      }
    );

    it("exports a drafted contract only after AU-HYBRID and AU-STRIP are closed", async () => {
      const current = fixture();
      const { authorization, caseId } = await bootstrapCase(current, "export");
      const original = EncryptedCaseWorkspaceStore.prototype.getContractAnalysisState;
      let closed: string[] = ["AU-F0", "AU-GAP", "AU-POV", "AU-ROUTE", "AU-GENCORE", "AU-GENBUILD", "AU-GENSHARED", "AU-HYBRID"];
      const spy = vi
        .spyOn(EncryptedCaseWorkspaceStore.prototype, "getContractAnalysisState")
        .mockImplementation(async function (this: EncryptedCaseWorkspaceStore, args) {
          const state = await original.call(this, args);
          const now = "2026-10-13T08:00:00.000Z";
          return {
            ...(state ?? { schemaVersion: 1 as const, workflowId: "CONTRACT_ANALYSIS_V1" as const, caseId, revision: 9, history: [], createdAt: now, updatedAt: now }),
            mode: "DRAFT" as const,
            stage: "FINALIZATION" as const,
            closedCheckpoints: closed as never
          };
        });
      const body = {
        ...sessionBody(caseId),
        query: "Użytkownik: Przygotuj projekt umowy najmu.\n\nAsystent: UMOWA NAJMU ...\n\nUżytkownik: Przygotuj plik .docx z umową z ostatniej odpowiedzi Asystenta.",
        format: "docx",
        documentType: "contract",
        styleProfile: "lex-classic-clean-v1",
        attachments: []
      };
      try {
        // AU-STRIP (verification markers out of the document) still open: no file.
        await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(body).expect(409);
        expect(current.generate).not.toHaveBeenCalled();
        closed = [...closed, "AU-STRIP"];
        const exported = await request(current.app).post(`/api/cases/${caseId}/artifacts/generate`).set("Authorization", authorization).send(body);
        expect(exported.status).not.toBe(409);
        expect(current.generate).toHaveBeenCalledTimes(1);
        // The engine runs no AU checkpoint for the file (before: HTTP 422, no persisted context).
        expect(current.generate.mock.calls[0]![0]).toMatchObject({ contractRenderOnly: true });
      } finally {
        spy.mockRestore();
        current.auth.close();
      }
    });

    it(
      "advances exactly AU-F0 after a fully passing semantic node",
      async () => {
        const current =
          fixture();
        const {
          authorization,
          caseId
        } =
          await bootstrapCase(
            current,
            "pass"
          );

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/contract-analysis/initialize`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({
            mode: "DRAFT"
          })
          .expect(201);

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
            .send(
              sessionBody(caseId)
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
            .contractWorkflowContext
        ).toEqual({
          mode: "DRAFT",
          stage: "INTAKE",
          checkpoint: "AU-F0",
          // A small contract is written in one answer (joinsContractSteps).
          checkpoints: [
            "AU-F0", "AU-GAP", "AU-POV", "AU-ROUTE", "AU-GENCORE", "AU-GENBUILD",
            "AU-GENSHARED", "AU-HYBRID", "AU-POST", "AU-STRIP", "AU-DISC"
          ]
        });

        expect(
          response.body
            .contractWorkflow
        ).toMatchObject({
          revision: 2,
          mode: "DRAFT",
          stage: "INTAKE",
          nextCheckpoint:
            "AU-GAP",
          closedCheckpoints: [
            "AU-F0"
          ]
        });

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
            "CONTRACT_ANALYSIS_V1"
          );
        expect(encrypted)
          .not.toContain("AU-F0");
        expect(encrypted)
          .not.toContain("DRAFT");

        const state =
          await request(
            current.app
          )
            .get(
              `/api/cases/${caseId}/workflow/contract-analysis`
            )
            .set(
              "Authorization",
              authorization
            )
            .expect(200);
        const auditRef =
          String(
            state.body.state
              .history.at(-1)
              .auditRefs[0]
          );
        expect(auditRef)
          .toMatch(
            /^artifact:\/\/artifact_[a-f0-9]{32}$/
          );
        const auditId =
          auditRef.slice(
            "artifact://".length
          );
        const audit =
          await request(
            current.app
          )
            .get(
              `/api/cases/${caseId}/workflow-audits/${auditId}`
            )
            .set(
              "Authorization",
              authorization
            )
            .expect(200);
        expect(
          audit.body.audit
        ).toMatchObject({
          caseId,
          workflowId:
            "CONTRACT_ANALYSIS_V1",
          checkpoint:
            "AU-F0",
          audit: {
            result: "PASS",
            closed: true
          }
        });

        current.auth.close();
      }
    );

    it(
      "does not advance persisted AU state when the semantic node is blocked",
      async () => {
        const current =
          fixture(true);
        const {
          authorization,
          caseId
        } =
          await bootstrapCase(
            current,
            "blocked"
          );

        await request(
          current.app
        )
          .post(
            `/api/cases/${caseId}/workflow/contract-analysis/initialize`
          )
          .set(
            "Authorization",
            authorization
          )
          .send({
            mode: "ANALYSIS"
          })
          .expect(201);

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
            .send(
              sessionBody(caseId)
            )
            .expect(200);

        expect(
          response.body.status
        ).toBe("BLOCKED");
        expect(
          response.body
            .contractWorkflow
        ).toMatchObject({
          revision: 1,
          mode: "ANALYSIS",
          stage: "INTAKE",
          nextCheckpoint:
            "AU-F0",
          closedCheckpoints: []
        });

        const state =
          await request(
            current.app
          )
            .get(
              `/api/cases/${caseId}/workflow/contract-analysis`
            )
            .set(
              "Authorization",
              authorization
            )
            .expect(200);
        expect(
          state.body.state
            .revision
        ).toBe(1);

        current.auth.close();
      }
    );

    it("closes the checkpoint as a draft over a refused non-privacy step, with the warning at the head (was: held open)", async () => {
      const current = fixture(false, true);
      const { authorization, caseId } = await bootstrapCase(current, "refused");
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/contract-analysis/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "ANALYSIS" })
        .expect(201);
      const response = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(sessionBody(caseId))
        .expect(200);
      expect(response.body.status).toBe("DRAFT_PRESENTABLE");
      expect(response.body.checkpointHeld).toBeUndefined();
      expect(response.body.workflowNotices).toEqual([expect.stringMatching(/^Etapy: zebranie informacji – Moduł F: raport końcowy \(„Analiza umowy”\) zamknięto jako wersje robocze, z ostrzeżeniem: nie wczytano materiału brak\.md/)]);
      expect(response.body.answer).toMatch(/zamknięto jako wersje robocze[\s\S]*\n\ncontract-step-result$/);
      expect(response.body.contractWorkflow.revision).toBeGreaterThan(1);
      expect(response.body.contractWorkflow.closedCheckpoints).toContain("AU-F0");
      current.auth.close();
    });

    it("keeps the checkpoint open over a privacy refusal (an external source refused by policy)", async () => {
      const current = fixture(false, "federated-legal:saos");
      const { authorization, caseId } = await bootstrapCase(current, "privacy");
      await request(current.app)
        .post(`/api/cases/${caseId}/workflow/contract-analysis/initialize`)
        .set("Authorization", authorization)
        .send({ mode: "ANALYSIS" })
        .expect(201);
      const response = await request(current.app)
        .post("/api/sessions/execute")
        .set("Authorization", authorization)
        .send(sessionBody(caseId))
        .expect(200);
      expect(response.body.answer).toBe("contract-step-result");
      expect(response.body.checkpointHeld).toEqual({ reason: "BLOCKED_STEP", steps: ["federated-legal:saos"] });
      expect(response.body.contractWorkflow).toMatchObject({ revision: 1, nextCheckpoint: "AU-F0", closedCheckpoints: [] });
      current.auth.close();
    });
  }
);
