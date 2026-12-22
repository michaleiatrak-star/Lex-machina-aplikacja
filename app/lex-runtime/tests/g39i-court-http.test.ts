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
import { COURT_ANALYSIS_CHECKPOINTS, completeCourtAnalysisCheckpoint, createCourtAnalysisState } from "../src/court-analysis-state.js";

const roots: string[] = [];
const DR =
  "dr-02-prawo-cywilne-rodzinne-gospodarcze";

function writeFile(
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
        "lex-g39i-court-skills-"
      )
    );
  roots.push(root);

  for (
    const [
      name,
      type
    ] of [
      [
        "prawo-polskie-v2",
        "domain-router"
      ],
      [DR, "domain"],
      [
        "analiza-sadowa-v6",
        "executive-analiza"
      ]
    ] as const
  ) {
    writeFile(
      root,
      `${name}/SKILL.md`,
      [
        "---",
        `name: ${name}`,
        'version: "test"',
        `type: ${type}`,
        'description: "analiza pozycji sprawy sądowej jakie mam szanse dowody"',
        "---",
        "# fixture"
      ].join("\n")
    );
  }

  writeFile(
    root,
    "prawo-polskie-v2/ROUTING-MAP.md",
    `${DR}\n`
  );

  for (
    const relative of [
      "shared/MOD-SKAN-DOWODOW-KOMPLETNY.md",
      "JUR:weryfikacja-przepisow-kanon",
      "analiza-sadowa-v6/references/WERYFIKACJA-DOWODOW.md"
    ]
  ) {
    writeFile(
      root,
      relative,
      `fixture:${relative}\n`
    );
  }

  const current =
    new LexSkillRegistry(root);
  expect(current.scan())
    .toEqual([]);
  return current;
}

function fixture(
  blocked = false,
  routedSkill: string | null = null,
  // The router's own skill (modelRouteFor answers only when it changes the route).
  patternSkill: string | null = null
) {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-g39i-court-data-"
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
            "session-g39i-court",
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
                  "court-stage-result"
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
                : 3,
            closed: true
          },
          workflow: {
            id:
              "COURT_ANALYSIS_V1",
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
                      "session-g39i-court",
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
                  {
                    sequence: 3,
                    timestamp:
                      "2026-09-18T07:00:02.000Z",
                    type:
                      "session_closed",
                    target:
                      "session-g39i-court",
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
      courtAnalysisWorkflowStore:
        workspace,
      secureCaseArtifactStore:
        artifacts,
      sessionExecutor: {
        execute,
        ...(routedSkill ? { modelRouteFor: vi.fn(async () => ({ form: "PELNA" as const, skill: routedSkill, pipeline: null })) } : {}),
        ...(patternSkill ? { modelRouteFor: vi.fn(async () => null), executiveSkillFor: vi.fn(() => patternSkill), executiveSkillsWithMaterials: vi.fn(() => [patternSkill]) } : {})
      }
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
    execute
  };
}

async function bootstrapCase(
  current: ReturnType<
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
          `court-${suffix}`,
        displayName:
          "Court Owner",
        password:
          `G39I court ${suffix} strong password 2026`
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
      .post(
        "/api/cases"
      )
      .set(
        "Authorization",
        authorization
      )
      .send({
        displayName:
          "Court analysis E2E"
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
  "G39I court analysis HTTP integration",
  () => {
    it(
      "auto-initializes encrypted state and advances exactly one audited checkpoint",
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
                "Jakie mam szanse w tej sprawie? Przeprowadź analizę sądową.",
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
          1
        );
        expect(
          current.execute
            .mock.calls[0]?.[0]
            .courtWorkflowContext
        ).toEqual({
          stage:
            "EVIDENCE_SCAN",
          checkpoint:
            "SD_VER_COMPLETE"
        });
        // The message that starts the workflow is its request, not an interjection between steps.
        expect(current.execute.mock.calls[0]?.[0].workflowInterjectionBlock).toBeUndefined();
        expect(
          response.body
            .courtWorkflow
            .revision
        ).toBe(2);
        expect(
          response.body
            .courtWorkflow
            .stage
        ).toBe(
          "PASS_I_FACTS"
        );
        expect(
          response.body
            .courtWorkflow
            .nextCheckpoint
        ).toBe(
          "PASS_I_ISOLATION_CLEAN"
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
            "COURT_ANALYSIS_V1"
          );
        expect(encrypted)
          .not.toContain(
            "SD_VER_COMPLETE"
          );
        expect(encrypted)
          .not.toContain(
            "PASS_I_FACTS"
          );

        const state =
          await request(
            current.app
          )
            .get(
              `/api/cases/${caseId}/workflow/court-analysis`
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
            "COURT_ANALYSIS_V1",
          checkpoint:
            "SD_VER_COMPLETE",
          audit: {
            result: "PASS",
            closed: true
          }
        });

        current.auth.close();
      }
    );

    it(
      "does not advance persisted state when the semantic node is blocked",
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
                "Jakie mam szanse? Analiza pozycji sądowej.",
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
          response.body.status
        ).toBe("BLOCKED");
        expect(
          response.body
            .courtWorkflow
            .revision
        ).toBe(1);
        expect(
          response.body
            .courtWorkflow
            .stage
        ).toBe(
          "EVIDENCE_SCAN"
        );
        expect(
          response.body
            .courtWorkflow
            .nextCheckpoint
        ).toBe(
          "SD_VER_COMPLETE"
        );

        const state =
          await request(
            current.app
          )
            .get(
              `/api/cases/${caseId}/workflow/court-analysis`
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
        expect(
          state.body.state
            .closedCheckpoints
        ).toEqual([]);

        current.auth.close();
      }
    );

    it("gives each step the results of the earlier ones and stops for the user when the skill's gate says NIE", async () => {
      const current = fixture();
      const { authorization, caseId } = await bootstrapCase(current, "findings");
      const answers = current.execute.getMockImplementation()!;
      let gate = "GATE: RAPORT KOŃCOWY ZATWIERDZONY: NIE — nie odczytano dokumentu D3";
      current.execute.mockImplementation(async (input) => {
        const result = await answers(input);
        const checkpoint = input.courtWorkflowContext?.checkpoint;
        result.answer = checkpoint === "FINAL_GATE_APPROVED" ? gate : `wynik kroku ${checkpoint}`;
        return result;
      });
      const step = async (query: string) =>
        request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send({ query, provider: "openai", model: "gpt-test", primarySkill: DR, mode: "PRAWNIK", knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 } })
          .expect(200);
      let response = await step("Jakie mam szanse w tej sprawie? Przeprowadź analizę sądową.");
      for (let turn = 0; turn < 12 && response.body.courtWorkflow?.nextCheckpoint !== "FINAL_REPORT_PRESENTED"; turn += 1) {
        expect(response.body.courtWorkflow.awaitsDecision).toBeUndefined();
        response = await step("Kontynuuj.");
      }
      const context = current.execute.mock.calls.at(-1)![0].courtWorkflowContext!;
      expect(context.checkpoint).toBe("FINAL_GATE_APPROVED");
      expect(context.findings?.PASS_I_ISOLATION_CLEAN?.text).toBe("wynik kroku PASS_I_ISOLATION_CLEAN");
      expect(response.body.courtWorkflow.awaitsDecision).toBe(true);
      gate = "";
      current.auth.close();
    }, 60_000);

    it("answers a message to a finished court analysis the general way, with the reset offered", async () => {
      const current = fixture();
      const { authorization, caseId } = await bootstrapCase(current, "complete");
      const complete = COURT_ANALYSIS_CHECKPOINTS.reduce(
        (state, checkpoint) => completeCourtAnalysisCheckpoint(state, checkpoint, ["artifact://artifact_" + "0".repeat(32)]),
        createCourtAnalysisState(caseId)
      );
      expect(complete.stage).toBe("COMPLETE");
      const spy = vi.spyOn(EncryptedCaseWorkspaceStore.prototype, "getCourtAnalysisState").mockResolvedValue(complete);
      try {
        const response = await request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send({
            query: "Jakie mam szanse w tej sprawie? Przeprowadź analizę sądową.",
            provider: "openai",
            model: "gpt-test",
            primarySkill: DR,
            mode: "PRAWNIK",
            knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
          })
          .expect(200);
        expect(current.execute).toHaveBeenCalledTimes(1);
        const input = current.execute.mock.calls[0]![0];
        expect(input.courtWorkflowContext).toBeUndefined();
        expect(String(input.query)).not.toMatch(/"(?:manual|execution)":\[[^\]]*analiza-sadowa-v6/u);
        expect(response.body.workflowLane).toEqual({
          workflow: "COURT_ANALYSIS_V1",
          action: "GENERAL",
          reason: "COURT_ANALYSIS_ALREADY_COMPLETE",
          reset: { kind: "court-analysis" }
        });
        expect(String(response.body.answer)).toMatch(/^Etap „Analiza sądowa” w tej sprawie jest zakończony\./u);
        expect(response.body.courtWorkflow).toBeUndefined();
      } finally {
        spy.mockRestore();
        current.auth.close();
      }
    });

    it("starts the court analysis with its steps when the router gives its skill for a task in the case", async () => {
      const current = fixture(false, "analiza-sadowa-v6");
      const { authorization, caseId } = await bootstrapCase(current, "routed");
      const send = (query: string) =>
        request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send({
            query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${query}`,
            provider: "openai",
            model: "gpt-test",
            primarySkill: "AUTO",
            mode: "PRAWNIK",
            knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
          })
          .expect(200);
      const started = await send("Przeprowadź analizę sądową tej sprawy: pozew o karę umowną i odpowiedź na pozew.");
      expect(current.execute.mock.calls[0]?.[0].courtWorkflowContext?.checkpoint).toBe("SD_VER_COMPLETE");
      expect(started.body.courtWorkflow.nextCheckpoint).toBe("PASS_I_ISOLATION_CLEAN");
      // A question routed to the same skill is answered without starting anything.
      current.execute.mockClear();
      const other = fixture(false, "analiza-sadowa-v6");
      const second = await bootstrapCase(other, "question");
      await request(other.app).post("/api/sessions/execute").set("Authorization", second.authorization).send({
        query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nCzy pozwany słusznie domaga się miarkowania kary?`,
        provider: "openai", model: "gpt-test", primarySkill: "AUTO", mode: "PRAWNIK",
        knowledge: { caseId: second.caseId, includeCase: false, includeFirm: false, limit: 8 }
      }).expect(200);
      expect(other.execute.mock.calls[0]?.[0].courtWorkflowContext).toBeUndefined();
      current.auth.close();
      other.auth.close();
    });

    it("starts and goes on by \"ok\" when the router's patterns give the skill and the learned route changes nothing", async () => {
      const current = fixture(false, null, "analiza-sadowa-v6");
      const { authorization, caseId } = await bootstrapCase(current, "patterns");
      const send = (query: string) =>
        request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send({
          query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${query}`,
          provider: "openai", model: "gpt-test", primarySkill: "AUTO", mode: "PRAWNIK",
          knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
        }).expect(200);
      const first = "Przeprowadź analizę sądową tej sprawy: roszczenie o karę umowną i jej miarkowanie.";
      await send(first);
      expect(current.execute.mock.calls[0]?.[0].courtWorkflowContext?.checkpoint).toBe("SD_VER_COMPLETE");
      await send(`Użytkownik: ${first}\n\nAsystent: Etap wykonany.\n\nUżytkownik: ok`);
      expect(current.execute.mock.calls[1]?.[0].conversationalOnly).toBeUndefined();
      expect(current.execute.mock.calls[1]?.[0].courtWorkflowContext?.checkpoint).toBe("PASS_I_ISOLATION_CLEAN");
      // The session gets "Kontynuuj", or the engine's own small-talk gate answers "Przyjąłem" for the step.
      expect(current.execute.mock.calls[1]?.[0].query).toMatch(/Użytkownik: Kontynuuj$/u);
      current.auth.close();
      // "ok" with nothing under way stays a short acknowledgement.
      const idle = fixture(false, null, "analiza-sadowa-v6");
      const other = await bootstrapCase(idle, "idle");
      await request(idle.app).post("/api/sessions/execute").set("Authorization", other.authorization).send({
        query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nok`,
        provider: "openai", model: "gpt-test", primarySkill: "AUTO", mode: "PRAWNIK",
        knowledge: { caseId: other.caseId, includeCase: false, includeFirm: false, limit: 8 }
      }).expect(200);
      expect(idle.execute.mock.calls[0]?.[0].conversationalOnly).toBe(true);
      idle.auth.close();
    });

    it("the work named in the message starts it, though the subject's words give another skill (live test 2026-12-22)", async () => {
      const current = fixture(false, null, "analizator-umow-v1");
      const { authorization, caseId } = await bootstrapCase(current, "named");
      await request(current.app).post("/api/sessions/execute").set("Authorization", authorization).send({
        query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\nPrzeprowadź analizę sądową tej sprawy: roszczenie o karę umowną i jej miarkowanie.`,
        provider: "openai", model: "gpt-test", primarySkill: "AUTO", mode: "PRAWNIK",
        knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
      }).expect(200);
      expect(current.execute.mock.calls[0]?.[0].courtWorkflowContext?.checkpoint).toBe("SD_VER_COMPLETE");
      current.auth.close();
    });

    it("a later message continues the court analysis the case has started, a correction about a witness too", async () => {
      const current = fixture();
      const { authorization, caseId } = await bootstrapCase(current, "continue");
      const send = (query: string) =>
        request(current.app)
          .post("/api/sessions/execute")
          .set("Authorization", authorization)
          .send({
            query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${query}`,
            provider: "openai",
            model: "gpt-test",
            primarySkill: "AUTO",
            mode: "PRAWNIK",
            knowledge: { caseId, includeCase: false, includeFirm: false, limit: 8 }
          })
          .expect(200);
      const first = "Jakie mam szanse w tej sprawie? Przeprowadź analizę sądową.";
      await send(first);
      const history = `Użytkownik: ${first}\n\nAsystent: court-stage-result`;
      const next = await send(`${history}\n\nUżytkownik: Kontynuuj.`);
      expect(current.execute.mock.calls[1]?.[0].courtWorkflowContext?.checkpoint).toBe("PASS_I_ISOLATION_CLEAN");
      expect(next.body.courtWorkflow.nextCheckpoint).toBe("PASS_II_SOURCES_VERIFIED");
      // A correction of the closed fact map: Przejście I runs again with it, the reset said first.
      const corrected = await send(`${history}\n\nUżytkownik: Kontynuuj.\n\nAsystent: court-stage-result\n\nUżytkownik: Pominąłeś świadka Jana Kowalskiego w mapie faktów, uwzględnij go.`);
      const third = current.execute.mock.calls[2]?.[0];
      expect(third?.courtWorkflowContext?.checkpoint).toBe("PASS_I_ISOLATION_CLEAN");
      expect(third?.orderedCaseWorkflowContext).toBeUndefined();
      expect(third?.workflowRevisionBlock).toMatch(/KROK „Przejście I: mapa faktów” ŚCIEŻKI „Analiza sądowa” WYKONYWANY PONOWNIE[\s\S]*Jana Kowalskiego/u);
      expect(third?.workflowInterjectionBlock).toBeUndefined();
      expect(corrected.body.workflowRevision).toMatchObject({ checkpoint: "PASS_I_ISOLATION_CLEAN", basis: "NAMED" });
      expect(String(corrected.body.answer)).toMatch(/^Poprawka: krok „Przejście I: mapa faktów” wykonuję ponownie/u);
      expect(corrected.body.courtWorkflow.nextCheckpoint).toBe("PASS_II_SOURCES_VERIFIED");
      // A changed amount opens the analysis again from the fact map (no acknowledgement only).
      await send(`${history}\n\nUżytkownik: Chodziło o 15 000 zł, nie 1 500 zł.`);
      expect(current.execute.mock.calls[3]?.[0].courtWorkflowContext?.checkpoint).toBe("PASS_I_ISOLATION_CLEAN");
      expect(current.execute.mock.calls[3]?.[0].factCorrection).toBeUndefined();
      current.auth.close();
    });
  }
);
