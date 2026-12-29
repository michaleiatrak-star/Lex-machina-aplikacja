// One simulated case walked along every executive skill as the chat walks it: the real HTTP API, router,
// gates, executor and skills; only the model is simulated. "Kontynuuj." / "tak" are sent as
// lex-web workflow-auto-advance.ts sends them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SecureCaseArtifactStore } from "../src/case-artifact-store.js";
import { LocalCaseAccessService } from "../src/case-access.js";
import { LocalCaseFileStore } from "../src/case-file-store.js";
import { SecureCaseUploadStore } from "../src/case-secure-store.js";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { LocalAuthService } from "../src/auth/service.js";
import { AuthSessionManager } from "../src/auth/session-manager.js";
import { LocalAuthStore } from "../src/auth/store.js";
import { GuideSessionStateStore } from "../src/guide-session-state.js";
import { createLexHttpApp } from "../src/http/app.js";
import { registerWorkspaceRoutes } from "../src/http/workspace-routes.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { claudeCachedInput, claudeStableSystem } from "../src/providers/account-session.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const CIVIL = "dr-02-prawo-cywilne-rodzinne-gospodarcze";
const verification = (() => ({
  schemas: () => [],
  systemPromptAppendix: () => "",
  auditEvents: () => [],
  async runTools(calls: Array<{ id: string }>) {
    return calls.map((call) => ({ tool_use_id: call.id, content: "{}" }));
  }
})) as never;
type Body = Record<string, any>;
const prompts: string[] = [];
const steps: string[] = [];
const cachedParts: string[] = [];
// The first block of the message: the domain's skill and the map of resources.
const heads: string[] = [];
let app: express.Express;
let authorization = "";
let root = "";

// What each step's skill asks its message to hold (the *-checkpoint-contract.ts files).
const REPORTS: Record<string, string> = {
  SD_VER_COMPLETE: "SD-INW: D1 umowa pożyczki, D2 wezwanie. SD-VER: wszystkie D odczytane.",
  PASS_I_ISOLATION_CLEAN: "MAPA FAKTYCZNA: 12 marca umowa, 40 000 zł, termin zwrotu 3 września.",
  PASS_II_SOURCES_VERIFIED: "MACIERZ FAKT-NORMA: umowa D1 i zwrot pożyczki.",
  FIRST_VERIFICATION_COMPLETE: "WERYFIKACJA PIERWSZA W1-W4: korekty W4 brak.",
  FINAL_VERIFICATION_COMPLETE: "AUTOKOREKTA P1-P5 wykonana. WERYFIKACJA OSTATECZNA O1-O5 wykonana.",
  FINAL_GATE_APPROVED: "GATE: ZATWIERDZONE TAK",
  "AD-KROK0a-MODE": "MODE=A",
  "AD-KROK0b-SDVER": "SD-VER: mapa pokrycia pełna.",
  "AD-KROK0c-STINIT": "ST-INIT: rejestr kroków utworzony.",
  "AD-KROK1-INTAKE": "Format wyjścia: DASHBOARD",
  "AD-KROK2-ROUTER": "A1 dokument: TAK\nA2 strony: TAK\nD3: TAK\nD4: TAK",
  "AD-BLOKG-STRONY": "Jan Kowalski: rola procesowa Powód. Znaczenie: kluczowe.",
  "AD-BLOKJ-LAPSUSY": "Nie stwierdzono lapsusów.",
  "AD-BLOKH-DIS": "DIS01: wymagalność. Fakty bezsporne: umowa. Przepis wymaga weryfikacji w ELI.",
  "PRE-W1a-SD-VER": "SD-VER: kompletność skanowania pełna.",
  "PRE-W1a.4-RZ-SHOW": "D1 SPRAWDZONY, D2 SPRAWDZONY.",
  "W2-THESES-AND-MODEL": "Model: PEACE. T1: świadek widział przekazanie pieniędzy. Scoring W2: 8/10.",
  "CHECKPOINT-W2": "ŚWIADEK: Jan Nowak\nTYP: naoczny\nSCORING W2: 8\nMODEL: PEACE\nLUKI DOWODOWE: brak\nCHRONOLOGIA ZDARZEŃ: 12 marca",
  "W3-QUESTIONS": "BLOK A: skąd świadek zna strony. BLOK D: sprzeczności. MACIERZ FINALNA: dowód kontrolny D1. SCORING FINALNY: 9.",
  "CP-1a": "ET-2K: odsetki ZGŁASZAM. ET-4: wyeliminowane brak.",
  "CP-PRE-W2": "GATE-OK",
  "CP-ATAK": "RAPORT D: zarzut braku wezwania.",
  "CP-PEER": "PEER-OK\nRAPORT W3\nSTATUS PISMA: FINAL\nUWAGI REDAKCYJNE PRZED ZŁOŻENIEM: brak\nREJESTR KROKÓW: wszystkie kroki wykonane"
};
const WRITERS = new Set(["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"]);
// The steps that end with the question they are for; a real model writes it (CLI run 2026-12-22).
// The AUTO pleading asks for no approval.
let auto = false;
// A step's own answer in one test (null: the usual report).
let special: ((step: string) => string | null) | null = null;
const ASKING = new Set(["CP-1b", "CP-PEER", "CHECKPOINT-W2", "PROCESS_PLEADING_OFFER_PRESENTED"]);
const LETTER = (step: string) =>
  `=== PISMO ===\nKraków, 22 grudnia 2026 r.\n\nSąd Rejonowy dla Krakowa-Podgórza w Krakowie\n\nPowód: Jan Kowalski\nPozwny: Adam Nowak\n\nPOZEW O ZAPŁATĘ\n\nWnoszę o zasądzenie 40 000 zł. Pozwny nie zwrócił pożyczki. Wersja ${step}.\n\nJan Kowalski\n(podpis)\n=== KONIEC PISMA ===`;

// The steps the application asked for in one answer, when the test's model does them all.
let joining = false;
const joinedTurns: string[][] = [];

function answer(system: string): string {
  const step = /Active (?:AU )?checkpoint: ([\w.-]+?)\.(?:\s|$)/u.exec(system)?.[1] ?? "";
  const listed = joining ? /In this turn execute, in this order: ([^.]+)\./u.exec(system)?.[1]?.split(", ") : undefined;
  if (listed) {
    joinedTurns.push(listed);
    steps.push(...listed);
    return listed.map((item) => special?.(item) ?? [`## [${item}] Krok`, REPORTS[item] ?? `Krok ${item} wykonany: umowa z 12 marca, 40 000 zł.`, `✅ CHECKPOINT [${item}] — ZAMKNIĘTY`, ...(ASKING.has(item) && !auto ? ["Czy zatwierdzasz? [CZEKAM NA ODPOWIEDŹ]"] : [])].join("\n")).join("\n\n");
  }
  steps.push(step);
  if (!step) return special?.("") ?? "Pożyczkę należy zwrócić w umówionym terminie. Co chcesz zrobić dalej?";
  const own = special?.(step);
  if (own) return own;
  return [`✅ CHECKPOINT [${step}]`, REPORTS[step] ?? `Krok ${step} wykonany: umowa z 12 marca, 40 000 zł.`, ...(WRITERS.has(step) ? [LETTER(step)] : []), ...(ASKING.has(step) && !(auto && step.startsWith("CP-")) ? ["Czy zatwierdzasz? [CZEKAM NA ODPOWIEDŹ]"] : [])].join("\n");
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-simulated-case-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, {
    sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }),
    kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 }
  });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const uploads = new SecureCaseUploadStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS);
  registry.scan();
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "sim",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(params: ProviderStreamParams) {
      if (params.systemPrompt.startsWith("# LEX MACHINA — MODEL ROUTER AUTO")) return { fullText: JSON.stringify({ legal: true, primarySkill: CIVIL, domainSkills: [CIVIL], executionSkills: [], workflowExecutionSkill: null }) };
      const text = `${params.systemPrompt}\n${params.messages.map((message) => String(message.content)).join("\n")}`;
      // A quality check's correcting round on the letter is not a step of the pleading.
      if (String(params.messages.at(-1)?.content ?? "").startsWith("KONTROLA APLIKACJI")) return { fullText: '{"bylo": "brak", "ma_byc": "brak"}' };
      prompts.push(text);
      // What the Claude account reads from the provider's cache: the system prompt, only when it repeats exactly.
      const cached = claudeStableSystem(params);
      const input = claudeCachedInput(cached.params.systemPrompt, [], cached.stable);
      cachedParts.push(input.system ?? "");
      heads.push(input.args.length ? String(JSON.parse(input.stdin).message.content[0].text) : "");
      return { fullText: answer(text) };
    }
  } as never);
  app = express();
  app.use(express.json({ limit: "20mb" }));
  registerWorkspaceRoutes(app, {
    authService: auth,
    caseAccessService: cases,
    uploads,
    templates: { templatesDir: path.join(root, "templates"), listTemplates: async () => [], readTemplate: async () => { throw new Error("UNUSED"); } },
    privacyVaults: { deleteDocumentVault: async () => false },
    documentService: { forget: () => false },
    workspace,
    rootDir: root
  } as never);
  app.use(
    createLexHttpApp({
      registry,
      modelCatalog: { list: async () => [] },
      authService: auth,
      caseFileStore: files,
      secureCaseUploadStore: uploads,
      caseAccessService: cases,
      contractWorkflowStore: workspace,
      processWorkflowStore: workspace,
      chronologyWorkflowStore: workspace,
      courtAnalysisWorkflowStore: workspace,
      orderedCaseWorkflowStore: workspace,
      guideSessionStore: new GuideSessionStateStore(),
      secureCaseArtifactStore: new SecureCaseArtifactStore({ rootDir: root }),
      sessionExecutor: new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification, { recognize: async () => [] } as never)
    } as never)
  );
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "simulated", displayName: "Owner", password: "Simulated case strong password 2026" });
  authorization = `Bearer ${boot.body.sessionToken as string}`;
}, 60_000);

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
beforeEach(() => {
  auto = false;
  special = null;
  joining = false;
  joinedTurns.length = 0;
  prompts.length = 0;
  steps.length = 0;
  cachedParts.length = 0;
  heads.length = 0;
});

/** Every step of the workflow sent the same instructions, most of them: a part that changes with the step belongs after them. */
const expectOneCachedPart = () => {
  expect(new Set(cachedParts).size).toBe(1);
  expect(cachedParts[0]!.length).toBeGreaterThan(200_000);
};

const newCase = async () => String((await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Kowalski przeciwko Nowakowi" }).expect(201)).body.caseId);

/** A conversation as the chat sends it. */
function conversation(caseId: string | null, skill: string | null, pinned = true) {
  const turns: string[] = [];
  return async (message: string): Promise<Body> => {
    const history = turns.length ? `${turns.join("\n\n")}\n\nUżytkownik: ${message}` : message;
    const query = `__LEX_SKILLS_V1__ ${JSON.stringify(skill ? { auto: false, manual: pinned ? [CIVIL, skill] : [skill], caseType: [skill] } : { auto: true, manual: [], caseType: "AUTO" })}\n${history}`;
    const response = await request(app)
      .post("/api/sessions/execute")
      .set("Authorization", authorization)
      .send({ query, provider: "openai", model: "gpt-test", primarySkill: skill ? CIVIL : "AUTO", ...(skill ? {} : { auxiliaryText: message }), mode: "PRAWNIK", knowledge: { ...(caseId ? { caseId } : {}), includeCase: false, includeFirm: false, limit: 8 } });
    expect(response.status, `${message}: ${JSON.stringify(response.body).slice(0, 400)}`).toBe(200);
    turns.push(`${turns.length ? "" : ""}Użytkownik: ${message}`, `Asystent: ${String(response.body.answer ?? "")}`);
    return response.body as Body;
  };
}

/** What a failed expectation needs to show of a response. */
const brief = (body: Body) => JSON.stringify({ status: body.status, lane: body.workflowLane, workflow: body.workflow?.id, court: body.courtWorkflow, ordered: body.orderedCaseWorkflow, process: body.processWorkflow, answer: String(body.answer ?? "").slice(0, 500), prompts: steps.slice(-3) });

/** Sends "Kontynuuj." while the workflow goes on; returns the last answer and the steps closed. */
async function walk(send: (message: string) => Promise<Body>, first: string, flow: string, stop: (state: Body) => boolean = () => false): Promise<Body> {
  let body = await send(first);
  for (let turn = 0; turn < 30; turn += 1) {
    const state = body[flow] as Body | undefined;
    expect(state, `${flow}: ${brief(body)}`).toBeTruthy();
    if (!state!.nextCheckpoint || state!.awaitsDecision || stop(state!)) return body;
    const closed = state!.closedCheckpoints.length;
    body = await send("Kontynuuj.");
    expect(body[flow]?.closedCheckpoints.length, `${state!.nextCheckpoint}: ${brief(body)}`).toBeGreaterThan(closed);
  }
  throw new Error(`${flow}: no end`);
}

describe("symulowana sprawa: ścieżki skilli wykonawczych przez API", () => {
  it.each([
    ["analiza sądowa", "analiza-sadowa-v6", "Przeanalizuj akta sprawy o zapłatę 40 000 zł z umowy pożyczki.", "courtWorkflow"],
    ["ocena dowodów", "analizator-dowodow-v3", "Oceń dowody w sprawie: umowa, wezwanie, SMS.", "orderedCaseWorkflow"],
    ["chronologia", "chronologia-sprawy-v1", "Ułóż chronologię sprawy pożyczki.", "chronologyWorkflow"]
  ])("%s: od pierwszego do ostatniego kroku, każdy raz", async (_name, skill, first, flow) => {
    const body = await walk(conversation(await newCase(), skill), first, flow);
    expect(body[flow].nextCheckpoint).toBeNull();
    const run = steps.filter(Boolean);
    expect(new Set(run).size).toBe(run.length);
    expectOneCachedPart();
  }, 60_000);

  it.each(["ANALYSIS", "DRAFT", "REDACTION", "SUPPLEMENT"])("umowa w trybie %s: do końca, każdy krok raz", async (mode) => {
    const caseId = await newCase();
    await request(app).post(`/api/cases/${caseId}/workflow/contract-analysis/initialize`).set("Authorization", authorization).send({ mode }).expect(201);
    const first = { ANALYSIS: "Przeanalizuj umowę pożyczki.", DRAFT: "Przygotuj umowę pożyczki.", REDACTION: "Popraw § 5 umowy pożyczki.", SUPPLEMENT: "Przygotuj aneks do umowy pożyczki." }[mode]!;
    const body = await walk(conversation(caseId, "analizator-umow-v1"), first, "contractWorkflow");
    expect(body.contractWorkflow.nextCheckpoint).toBeNull();
    const run = steps.filter(Boolean);
    expect(new Set(run).size).toBe(run.length);
    expectOneCachedPart();
  }, 60_000);

  it("świadek: po pytaniach praca czeka; segregator na życzenie, próba bez zamówienia nie powstaje", async () => {
    const send = conversation(await newCase(), "przesluchanie-swiadkow-v2-min90");
    const theses = await walk(send, "Przygotuj przesłuchanie świadka Jana Nowaka.", "orderedCaseWorkflow");
    expect(theses.orderedCaseWorkflow).toMatchObject({ nextCheckpoint: "W3-QUESTIONS", awaitsDecision: true });
    const questions = await send("Zatwierdzam tezy.");
    expect(questions.orderedCaseWorkflow).toMatchObject({ awaitsDecision: true });
    expect(steps.at(-1)).toBe("W3-QUESTIONS");
    const binder = await send("Przygotuj segregator na rozprawę.");
    expect(steps.at(-1)).toBe("W5-BINDER");
    expect(binder.orderedCaseWorkflow).toMatchObject({ awaitsDecision: true, notApplicable: ["W4-REHEARSAL"] });
    // Another matter is answered; the preparation stays.
    const aside = await send("Jaki jest termin przedawnienia pożyczki?");
    expect(aside.orderedCaseWorkflow).toBeUndefined();
    const model = steps.length;
    const done = await send("Wystarczy.");
    expect(steps).toHaveLength(model);
    expect(done.orderedCaseWorkflow).toMatchObject({ nextCheckpoint: null });
    // The hearing is near: the rehearsal passed over before is prepared after all.
    await send("Jutro rozprawa.");
    expect(steps.at(-1)).toBe("W4-REHEARSAL");
    expect(steps).not.toContain("W6-LIVE-DIRECT");
  }, 60_000);

  it("świadek: kroki zamówione na początku powstają bez dodatkowego pytania", async () => {
    const send = conversation(await newCase(), "przesluchanie-swiadkow-v2-min90");
    await walk(send, "Przygotuj pytania do świadka Jana Nowaka i segregator na rozprawę.", "orderedCaseWorkflow");
    const questions = await send("Zatwierdzam tezy.");
    expect(questions.orderedCaseWorkflow.awaitsDecision).toBeUndefined();
    const binder = await send("Kontynuuj.");
    expect(steps.at(-1)).toBe("W5-BINDER");
    expect(binder.orderedCaseWorkflow.awaitsDecision).toBe(true);
    expectOneCachedPart();
  }, 60_000);

  it.each([["bez chronologii", ""], ["z chronologią", "\nCHRONOLOGIA: 12 marca umowa."]] as const)("świadek: tezy zatwierdzone %s, podsumowanie nie wraca drugi raz", async (_name, chronology) => {
    let asksAgain = true;
    special = (step) =>
      step === "W2-THESES-AND-MODEL" ? `✅ CHECKPOINT [${step}]\n${REPORTS[step]}${chronology}\nCzy zatwierdzasz tezy?\n[CZEKAM NA ODPOWIEDŹ]`
      : step === "CHECKPOINT-W2" ? asksAgain ? "# CHECKPOINT-W2: tezy zatwierdzone, potrzebne jeszcze trzy potwierdzenia\nPodaj sygnaturę i brzmienie tezy dowodowej.\n[CZEKAM NA ODPOWIEDŹ]" : `✅ CHECKPOINT [${step}]\n${REPORTS[step]}`
      : null;
    if (chronology) asksAgain = false;
    const send = conversation(await newCase(), "przesluchanie-swiadkow-v2-min90");
    const theses = await walk(send, "Przygotuj przesłuchanie świadka Jana Nowaka.", "orderedCaseWorkflow", (state) => state.awaitsDecision === true);
    expect(theses.orderedCaseWorkflow.nextCheckpoint, brief(theses)).toBe("CHECKPOINT-W2");
    const summary = await send("Zatwierdzam tezy.");
    expect(summary.orderedCaseWorkflow.nextCheckpoint, brief(summary)).toBe("W3-QUESTIONS");
    // The skill's approval covers the chronology: not seen with the theses, it is confirmed once.
    expect(summary.orderedCaseWorkflow.awaitsDecision, brief(summary)).toBe(chronology ? undefined : true);
    expect(prompts.some((prompt) => prompt.includes(chronology ? "Zamknij punkt bez pytania" : "poproś tylko o jej potwierdzenie"))).toBe(true);
    await send("Chronologia się zgadza, sprawa przed pozwem.");
    expect(steps.at(-1)).toBe("W3-QUESTIONS");
    expect(new Set(steps).size).toBe(steps.length);
  }, 60_000);

  async function pleading(mode: "AUTO" | "CHECKPOINT") {
    const caseId = await newCase();
    const post = (route: string, data: Body) => request(app).post(`/api/cases/${caseId}/workflow/process-pleading/${route}`).set("Authorization", authorization).send(data);
    await post("initialize", { mode }).expect(201);
    await post("accept-start", {}).expect(200);
    const draft = async () => (await request(app).get(`/api/cases/${caseId}/workflow/process-pleading/draft`).set("Authorization", authorization).expect(200)).body.draft;
    return { caseId, send: conversation(caseId, "pisma-procesowe-v3"), draft };
  }

  it.each(["AUTO", "CHECKPOINT"] as const)("pismo procesowe w trybie %s: do wersji końcowej, każdy krok raz", async (mode) => {
    auto = mode === "AUTO";
    // The chat's button at the steps the user decides (lex-web PLEADING_APPROVE_MESSAGE).
    const approve = "Zatwierdzam proponowaną strukturę i założenia robocze. Kontynuuj do pisma.";
    const { send, draft } = await pleading(mode);
    let body = await send("Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.");
    for (let turn = 0; turn < 40 && body.processWorkflow?.stage !== "FINAL"; turn += 1) {
      const pending = body.processWorkflow?.pendingCheckpoint;
      body = await send(["CP-1b", "CP-PEER"].includes(pending) ? approve : pending ? "tak" : "Kontynuuj.");
    }
    expect(body.processWorkflow?.stage, brief(body)).toBe("FINAL");
    const run = steps.filter(Boolean);
    expect(new Set(run).size).toBe(run.length);
    expectOneCachedPart();
    expect(run).not.toContain("CP-PD");
    expect((await draft()).latest.text).toContain("Wersja CP-PEER");
  }, 90_000);

  async function smallCase(files: number, first = "Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.") {
    const caseId = await newCase();
    for (let file = 0; file < files; file += 1) {
      await request(app).post(`/api/cases/${caseId}/files`).set("Authorization", authorization).set("Content-Type", "text/plain").set("X-Lex-Filename", `dowod-${file}.txt`).send(`Dowód ${file}: potwierdzenie wpłaty.`).expect(201);
    }
    const base = `/api/cases/${caseId}/workflow/process-pleading`;
    await request(app).post(`${base}/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" });
    await request(app).post(`${base}/accept-start`).set("Authorization", authorization).send({});
    const send = conversation(caseId, "pisma-procesowe-v3");
    const draft = async () => (await request(app).get(`${base}/draft`).set("Authorization", authorization).expect(200)).body.draft;
    return { send, draft, body: await send(first) };
  }

  it("mała sprawa: kroki informacyjne w jednej odpowiedzi, strategia czeka na użytkownika, każdy krok raz", async () => {
    joining = true;
    // The files are not sent with the message here, so their size is given (process-joined-steps.test.ts has the tiers).
    vi.stubEnv("LEX_PROCESS_AHEAD", "7");
    const { send, body: first } = await smallCase(6);
    expect(joinedTurns[0], brief(first)).toEqual(["CP-1a", "CP-1b"]);
    expect(first.processWorkflow.checkpoints["CP-1a"], brief(first)).toBe("CLOSED");
    expect(first.processWorkflow.pendingCheckpoint).toBe("CP-1b");
    let body = await send("Zatwierdzam proponowaną strukturę i założenia robocze. Kontynuuj do pisma.");
    expect(joinedTurns[1], brief(body)).toEqual(["CP-1c-skan", "CP-FSL-D", "CP-1c-macierz", "CP-1c-lancuch", "CP-1d-anomalie", "CP-1d", "CP-W1", "CP-PRE-W2"]);
    expect(body.processWorkflow.checkpoints["CP-PD"]).toBe("NA");
    expect(body.processWorkflow.pendingCheckpoint, brief(body)).toBe("CP-PRE-W2");
    for (let turn = 0; turn < 12 && body.processWorkflow?.stage !== "FINAL"; turn += 1) body = await send("tak");
    expect(body.processWorkflow?.stage, brief(body)).toBe("FINAL");
    expect(joinedTurns).toContainEqual(["CP-PODMIOT", "CP-QUALITY", "CP-AUDYT"]);
    expect(new Set(steps.filter(Boolean)).size).toBe(steps.filter(Boolean).length);
    vi.unstubAllEnvs();
  }, 90_000);

  it("krok, którego własna część nie zamyka, wykonuje się osobno w następnej wiadomości", async () => {
    joining = true;
    let broken = true;
    special = (step) => (step === "CP-FSL-D" && broken ? "## [CP-FSL-D] Krok\n○ CP-FSL-D OTWARTY: brak zestawienia" : null);
    const { send } = await smallCase(6);
    let body = await send("tak");
    expect(body.processWorkflow.pendingCheckpoint, brief(body)).toBe("CP-1c-skan");
    expect(body.processWorkflow.checkpoints["CP-FSL-D"]).toBe("OPEN");
    broken = false;
    body = await send("tak");
    expect(joinedTurns.at(-1)?.[0]).toBe("CP-FSL-D");
    expect(body.processWorkflow.checkpoints["CP-FSL-D"], brief(body)).toBe("CLOSED");
  }, 60_000);

  it.each([[12, "", 2], [16, "", 1], [6, " Pracuj krok po kroku.", 1]] as const)("%i plików%s: tyle kroków w odpowiedzi, ile pozwala wielkość sprawy i polecenie", async (files, order, expected) => {
    joining = true;
    const { send } = await smallCase(files, `Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.${order}`);
    joinedTurns.length = 0;
    await send("tak");
    if (expected === 1) await send("tak");
    expect(joinedTurns[0]?.length ?? 1).toBe(expected);
  }, 60_000);

  const STOP = "✅ CHECKPOINT [CP-PRE-W2]\nRAPORT PRE-W2\n⛔ GATE-STOP: numer KRS pozwanego w aktach różni się od rejestru.\nPRE-W2 GATE: Wykryto rozbieżność w danych podmiotowych. Proszę potwierdzić dane przed redakcją pisma.";
  it.each([
    ["CHECKPOINT", "CP-PRE-W2", STOP],
    ["CHECKPOINT", "CP-PRE-W2", `${STOP}\n[CZEKAM NA ODPOWIEDŹ]`],
    ["AUTO", "CP-PRE-W2", STOP],
    ["AUTO", "CP-PRE-W2", `${STOP}\n[CZEKAM NA ODPOWIEDŹ]`],
    ["CHECKPOINT", "CP-FSL-D", "⛔ CHECKPOINT [CP-FSL-D] — WSTRZYMANY\nPodaj datę doręczenia wezwania.\n[CZEKAM NA ODPOWIEDŹ]"],
    ["CHECKPOINT", "CP-QUALITY", "⏸ CHECKPOINT [CP-QUALITY] — OTWARTY (czeka na decyzję)\nKtóry wariant żądania przyjąć?"]
  ] as const)("pismo %s: %s zatrzymany na decyzję, jedno „tak” prowadzi dalej, krok nie wraca bez końca", async (mode, stopped, text) => {
    auto = mode === "AUTO";
    special = (step) => (step === stopped ? text : null);
    const { send } = await pleading(mode);
    let body = await send("Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.");
    for (let turn = 0; turn < 40 && body.processWorkflow?.stage !== "FINAL"; turn += 1) body = await send("tak");
    expect(body.processWorkflow?.stage, brief(body)).toBe("FINAL");
    // Stopped once for the user, then once with their answer.
    expect(steps.filter((step) => step === stopped)).toHaveLength(2);
    expect(prompts.filter((prompt) => prompt.includes(`Użytkownik odpowiedział już na zatrzymanie ${stopped}`)).length).toBeGreaterThan(0);
  }, 90_000);

  it("pismo: bramka PRE-W2 zatrzymuje się dalej, gdy użytkownik jeszcze nie odpowiedział", async () => {
    special = (step) => (step === "CP-PRE-W2" ? STOP : null);
    const { send } = await pleading("CHECKPOINT");
    let body = await send("Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.");
    for (let turn = 0; turn < 20 && !steps.includes("CP-PRE-W2"); turn += 1) body = await send("tak");
    expect(body.processWorkflow.checkpoints["CP-PRE-W2"], brief(body)).toBe("OPEN");
    expect(body.processWorkflow.pendingCheckpoint).toBeNull();
    // Data supplied instead of "tak": the step runs with it and may stop again.
    body = await send("Prawidłowy numer KRS pozwanego jest w odpisie, przyjmij numer z rejestru.");
    expect(steps.at(-1)).toBe("CP-PRE-W2");
  }, 60_000);

  it.each([[6, null], [16, false], [30, true]] as const)("pismo z %i plikami dowodów: plan partii i zgoda na plan według jednego progu", async (count, decision) => {
    const caseId = await newCase();
    for (let file = 0; file < count; file += 1) {
      await request(app).post(`/api/cases/${caseId}/files`).set("Authorization", authorization).set("Content-Type", "text/plain").set("X-Lex-Filename", `dowod-${file}.txt`).send(`Dowód ${file}: potwierdzenie wpłaty.`).expect(201);
    }
    const base = `/api/cases/${caseId}/workflow/process-pleading`;
    await request(app).post(`${base}/initialize`).set("Authorization", authorization).send({ mode: "CHECKPOINT" });
    await request(app).post(`${base}/accept-start`).set("Authorization", authorization).send({});
    const send = conversation(caseId, "pisma-procesowe-v3");
    let body = await send("Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.");
    for (let turn = 0; turn < 6 && !["CP-PD", "CP-FSL-D"].includes(body.processWorkflow?.pendingCheckpoint); turn += 1) body = await send("tak");
    expect(body.processWorkflow.pendingCheckpoint, brief(body)).toBe(decision === null ? "CP-FSL-D" : "CP-PD");
    if (decision !== null) expect(body.processWorkflow.awaitsDecision).toBe(decision);
  }, 60_000);

  it("kroki na życzenie zostają przy zapisanej odpowiedzi, błędny identyfikator jest odrzucany", async () => {
    const caseId = await newCase();
    const save = (messageId: string, optional: string[]) => request(app).post(`/api/cases/${caseId}/workspace/thread/messages`).set("Authorization", authorization)
      .send({ messageId, role: "assistant", content: "Pytania są gotowe.", createdAt: "2026-12-22T08:01:00.000Z", workflowSteps: { workflow: "Przygotowanie przesłuchania", closed: ["W3-QUESTIONS"], next: null, waiting: true, optional } });
    const saved = await save(`msg_${"a".repeat(32)}`, ["W4-REHEARSAL", "W5-BINDER"]);
    expect(JSON.stringify(saved.body)).toContain('"optional":["W4-REHEARSAL","W5-BINDER"]');
    expect((await save(`msg_${"b".repeat(32)}`, ["<b>"])).status).toBeGreaterThanOrEqual(400);
  });

  it("literówka w piśmie: poprawka w projekcie bez modelu i bez otwierania kroków", async () => {
    const { send, draft } = await pleading("CHECKPOINT");
    let body = await send("Przygotuj pozew o zapłatę 40 000 zł z umowy pożyczki.");
    for (let turn = 0; turn < 40 && body.processWorkflow?.pendingCheckpoint !== "CP-ATAK"; turn += 1) body = await send(body.processWorkflow?.pendingCheckpoint ? "tak" : "Kontynuuj.");
    const model = steps.length;
    const before = await draft();
    const fixed = await send("Popraw literówkę: zamiast „Pozwny” wpisz „Pozwany”.");
    expect(steps, brief(fixed)).toHaveLength(model);
    expect(fixed.processWorkflow).toMatchObject({ pendingCheckpoint: "CP-ATAK" });
    const after = await draft();
    expect(after.latest.text).toBe(before.latest.text.replaceAll("Pozwny", "Pozwany"));
    // A language remark that names no place waits for the next step that writes the letter.
    await send("Popraw błędy interpunkcyjne.");
    expect(steps).toHaveLength(model);
    await send("tak");
    expect(steps.slice(model)).toEqual(["CP-PODMIOT"]);
    expect(prompts.at(-1)).toContain("Popraw błędy interpunkcyjne.");
    expect(prompts.at(-1)).toContain("Pozwany nie zwrócił pożyczki");
    // A remark about the content still opens the draft's step.
    await send("Popraw uzasadnienie i dodaj zarzut przedawnienia.");
    expect(steps.at(-1)).toBe("CP-ATAK");
  }, 90_000);

  it("przewodnik: kolejność kroków ustala aplikacja", async () => {
    const send = conversation(null, "przewodnik-prawny-v2");
    const step = () => /Guide step: (\w+)\./u.exec(prompts.at(-1)!)?.[1];
    const seen: Array<string | undefined> = [];
    for (const message of ["Dostałem nakaz zapłaty z sądu i nie wiem, co robić.", "Czy to poważne?", "Odebrałem go 10 grudnia.", "Nie zgadzam się z kwotą.", "Napisz sprzeciw."]) {
      const body = await send(message);
      expect(body.workflow?.id).toBe("LEGAL_GUIDE_V1");
      seen.push(step());
    }
    expect(seen).toEqual(["G", "G", "B", "I", "D"]);
    // Another conversation of the same login starts anew.
    const other = conversation(null, "przewodnik-prawny-v2");
    await other("Sąsiad pożyczył ode mnie pieniądze i nie oddaje.");
    expect(step()).toBe("C");
    expect(prompts.at(-1)).toContain("PYTANIE 1");
    await other("Chcę odzyskać pieniądze.");
    expect(prompts.at(-1)).toContain("PYTANIE 2");
  }, 60_000);

  it.each([
    ["analizator-przepisow-v2", "Jakie są przesłanki zwrotu pożyczki z art. 723 Kodeksu cywilnego?", "STATUTE_ANALYSIS_V1"],
    ["orzeczenia-sadowe-v2", "Znajdź orzecznictwo o wymagalności zwrotu pożyczki.", "CASE_LAW_V1"],
    ["pisma-proste-v2", "Przygotuj wezwanie do zapłaty 40 000 zł z umowy pożyczki.", "SIMPLE_LETTER_V1"],
    ["raport-klienta-v1", "Przygotuj raport dla klienta w sprawie pożyczki.", "CLIENT_REPORT_V1"],
    ["raport-sytuacyjny-v2", "Przygotuj raport sytuacyjny sprawy pożyczki.", "SITUATION_REPORT_V1"]
  ])("%s: jeden etap, potem pogłębienie w tej samej ścieżce", async (skill, first, workflow) => {
    const send = conversation(await newCase(), skill);
    for (const message of [first, "Rozwiń drugi punkt.", "Kontynuuj."]) {
      const body = await send(message);
      expect(body.workflow?.id, brief(body)).toBe(workflow);
      expect(body.status, brief(body)).not.toBe("BLOCKED");
      expect(prompts.some((prompt) => prompt.includes(`SEMANTIC CONTRACT: ${skill}`))).toBe(true);
    }
  }, 60_000);

  // Live 2026-12-28: dates in the first question, acts named by the answer and a word of another domain in the
  // follow-up each made the next message write the whole prompt anew (about 200 thousand tokens).
  it.each(["raport-klienta-v1", "raport-sytuacyjny-v2", "analizator-przepisow-v2", "pisma-proste-v2", "orzeczenia-sadowe-v2"])("mały skill %s: dopytania czytają stałą część z pamięci podręcznej, bez obcych modułów", async (skill) => {
    special = () => "Pożyczka jest wymagalna (art. 720 KC, Dz.U. 2026 poz. 795; art. 278 KPC, Dz.U. 2026 poz. 468). Mediacja, przewóz i biegły nie mają tu znaczenia.";
    const send = conversation(null, skill);
    await send("Przygotuj opracowanie: umowa pożyczki 12 000 zł z 10 marca 2024 r., termin zwrotu 10 marca 2025 r., art. 720 KC.");
    await send("Jak liczyć ten termin, gdy wypowiedzenie doręczono 3 marca?");
    await send("Skróć to do najważniejszych punktów.");
    // A small check of the answer (its own short instructions) reads nothing of the prompt.
    const main = (parts: string[]) => parts.filter(Boolean);
    expect(main(cachedParts).length).toBeGreaterThanOrEqual(3);
    expect(new Set(main(cachedParts)).size).toBe(1);
    expect(new Set(main(heads)).size).toBe(1);
    expect(heads[0]!.length).toBeGreaterThan(20_000);
    for (const prompt of prompts) expect(prompt).not.toMatch(/## MODUŁ AKTU: \S*(?:CMR|arbitraz|biegli)/u);
  });

  it("dopytanie nazywające wprost inną dziedzinę zmienia ją; moduł przepisu z samej odpowiedzi zostaje przy dopytaniu", async () => {
    special = () => "Roszczenie opiera się na art. 415 KC (Dz.U. 2026 poz. 795).";
    // The domain the user picked stays; here the application settles it.
    const send = conversation(null, "raport-sytuacyjny-v2", false);
    await send("Sąsiad zniszczył mi ogrodzenie, przygotuj raport sytuacyjny.");
    prompts.length = 0;
    await send("Rozwiń część o ryzykach.");
    expect(prompts[0]).toContain("mod-KC-current-state-COV.md [PRZEPIS]");
    heads.length = 0;
    await send("A teraz inna sprawa: pracodawca wręczył mi wypowiedzenie umowy o pracę, czy mogę odwołać się do sądu pracy?");
    expect(heads[0]).toContain("# SKILL: dr-04-");
  });

  it("mały skill: sama zapowiedź odpowiedzi nie trafia do użytkownika", async () => {
    let calls = 0;
    special = () => (++calls === 1 ? "Sprawdziłem przepisy, więc teraz składam odpowiedź." : "Pożyczka jest wymagalna od 11 marca 2025 r. (art. 720 KC).");
    const body = await conversation(null, "analizator-przepisow-v2")("Przeanalizuj art. 720 KC.");
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(body.answer).toContain("wymagalna od 11 marca 2025");
    expect(body.answer).not.toContain("teraz składam odpowiedź");
  });

  it("AUTO: dopytania zostają w dziedzinie sprawy, a pytanie o wezwanie nie ładuje skilla pism", async () => {
    const send = conversation(null, null);
    const turn = async (message: string) => {
      prompts.length = 0;
      await send(message);
      return prompts[0]!;
    };
    const first = await turn("Pożyczyłem znajomemu 12 000 zł na podstawie pisemnej umowy. Nie oddał. Kiedy przedawni się moje roszczenie?");
    expect(first).toContain("mod-KC-cywilne-zobowiazania-odpowiedzialnosc");
    expect(first).not.toContain("## dr-02-prawo-cywilne-rodzinne-gospodarcze/modules/mod-prawo-wekslowe-czekowe.md");
    for (const question of ["A od kiedy mogę liczyć odsetki za opóźnienie?", "Czy wysłanie wezwania do zapłaty przerywa bieg przedawnienia?", "A co jeśli nie odbierze listu?"]) {
      const prompt = await turn(question);
      expect(prompt, question).not.toContain("ROUTING BŁYSKAWICZNY — PEŁNA TABELA (");
      expect(prompt, question).not.toContain("# SKILL WYKONAWCZY WG ROUTERA");
    }
    expect(await turn("Napisz wezwanie do zapłaty.")).toContain("# SKILL WYKONAWCZY WG ROUTERA: pisma-proste-v2");
    const labour = await turn("A teraz inna sprawa: pracodawca wręczył mi wypowiedzenie umowy o pracę, czy mogę odwołać się do sądu pracy?");
    expect(labour).toMatch(/dr-04-\S+\/modules\//u);
  }, 60_000);
});
