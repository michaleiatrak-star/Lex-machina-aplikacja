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
import type { ProviderStreamParams } from "../src/providers/types.js";
import { SecureCaseArtifactStore } from "../src/case-artifact-store.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { CoreLawIndex } from "../src/core-law-index.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

const DOC = `doc_${"e".repeat(24)}`;
const vault = new PseudonymizationVault();
const W = vault.getOrCreate("PERSON", "Marek Zieliński");
const A = vault.getOrCreate("PERSON", "Piotr Kamiński");
const TEXT = `[STRONA 1 · DIGITAL]
PROTOKÓŁ ROZPRAWY
Sąd Rejonowy w Krakowie, sygn. akt II K 120/26, dnia 12 marca 2026 r.
Oskarżony ${A} nie przyznał się do zarzutu.
Świadek ${W}, lat 45, kierowca, w stosunku do stron obcy, uprzedzony o odpowiedzialności karnej za składanie fałszywych zeznań, zeznał:
W dniu 3 stycznia 2026 r. widziałem, jak oskarżony wybiegał ze sklepu przy ul. Długiej 5 z torbą. Sprzedawczyni krzyczała, że zabrał pieniądze z kasy, około 2 000 zł.`;

const PASTED = `Wklejam protokół przesłuchania z postępowania przygotowawczego:

PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA
Komenda Miejska Policji w Krakowie, dnia 4 stycznia 2026 r.
Świadek Anna Wiśniewska, lat 52, sprzedawczyni, w stosunku do stron obca, uprzedzona o odpowiedzialności karnej za składanie fałszywych zeznań, zeznała:
W dniu 3 stycznia 2026 r. około godziny 18:00 do sklepu wszedł Piotr Kamiński, którego znam z widzenia. Podszedł do kasy, odepchnął mnie i zabrał z kasy pieniądze w kwocie 1 850 zł. Wybiegł ze sklepu. Na zewnątrz czekał na niego Tomasz Nowicki w samochodzie marki Opel. Policję wezwał Marek Zieliński, który stał przy wejściu.
Odczytano. Podpisano.`;

const CONTRACT = `Sprawdź też tę umowę, którą oskarżony zawarł:

UMOWA POŻYCZKI
zawarta w Krakowie dnia 10 grudnia 2025 r. pomiędzy:
Piotr Kamiński, zwany dalej „Pożyczkobiorcą”,
a Barbara Lis, zwana dalej „Pożyczkodawcą”.
1. Pożyczkodawca udziela Pożyczkobiorcy pożyczki w kwocie 5 000 zł.
2. Pożyczkobiorca zwróci pożyczkę do dnia 31 grudnia 2025 r.
3. Za opóźnienie w zwrocie pożyczki Pożyczkobiorca zapłaci karę umowną 100 zł za każdy dzień opóźnienia.
4. Pożyczkobiorca zrzeka się wszelkich zarzutów wobec Pożyczkodawcy.
5. Pożyczkodawca może wypowiedzieć umowę w każdym czasie bez podania przyczyny.`;

it("case chat fills the case file: attached and pasted protocol, pasted contract, names joined to the case key", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-czat-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, { sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }), kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 } });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS); registry.scan();
  const core = new CoreLawIndex(fs.mkdtempSync(path.join(os.tmpdir(), "lex-core-czat-")), (async () => { throw new Error("NO_NETWORK"); }) as never);
  core.load(CORPUS, path.resolve(__dirname, "../../../core-law-seed"));
  const seen: string[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(params: ProviderStreamParams) { seen.push(JSON.stringify(params.messages)); return { fullText: "Odpowiedź robocza." }; }
  } as never);
  const NAMES = ["Anna Wiśniewska", "Annę Wiśniewską", "Tomasz Nowicki", "Tomaszu Nowickim", "Barbara Lis", "Piotr Kamiński", "Marek Zieliński"];
  const ner = { recognize: async (text: string) => NAMES.flatMap((name) => [...text.matchAll(new RegExp(name, "gu"))].map((m) => ({ start: m.index!, end: m.index! + name.length, kind: "PERSON" as const, value: name }))) };
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, undefined, ner as never, undefined, core);
  let caseKey = new PseudonymizationVault(vault.snapshot());
  const members = new Set([DOC]);
  const documentService = {
    resolveProtectedChunks: vi.fn(async () => ({ documentId: DOC, totalPages: 1, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: TEXT }], totalChars: TEXT.length })),
    sharedKeyState: vi.fn(async () => ({ snapshot: caseKey.snapshot(), members })),
    extendSharedKey: vi.fn(async (_args: unknown, entries: Array<{ token: string; kind: never; value: string; entity?: never }>) => {
      const next = new PseudonymizationVault(caseKey.snapshot());
      const mapping = new Map(entries.map((entry) => [entry.token, next.getOrCreate(entry.kind, entry.value, entry.entity)]));
      caseKey = next;
      return mapping;
    }),
    restoreDocument: vi.fn(async () => undefined),
    ingestPdf: vi.fn(), ingestImage: vi.fn(), review: vi.fn(), finalizeReview: vi.fn(), forget: vi.fn(() => false)
  };
  const docs = [{ documentId: DOC, label: "Protokół rozprawy", totalPages: 1, chunks: 1, reviewed: true }];
  const caseKnowledgeSearch = {
    search: vi.fn(async ({ caseId }: { caseId: string }) => [{ caseId, documentId: DOC, chunkIndex: 1, pageStart: 1, pageEnd: 1, score: 1, text: TEXT }]),
    listDocuments: vi.fn(async () => docs)
  };
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(createLexHttpApp({ registry, modelCatalog: { list: vi.fn(async () => []) }, authService: auth, caseFileStore: files, secureCaseUploadStore: new SecureCaseUploadStore({ rootDir: root }), caseAccessService: cases,
    contractWorkflowStore: workspace, processWorkflowStore: workspace, chronologyWorkflowStore: workspace, courtAnalysisWorkflowStore: workspace, orderedCaseWorkflowStore: workspace, caseMemoryStore: workspace, secureCaseArtifactStore: new SecureCaseArtifactStore({ rootDir: root }), sessionExecutor: executor, documentService, caseKnowledgeSearch } as never));
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "czat", displayName: "Czat", password: "Czat e2e strong password 2026" });
  const authorization = `Bearer ${boot.body.sessionToken}`;
  const caseId = (await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Kradzież - Długa 5" })).body.caseId;
  const turn = async (text: string, attach: boolean) => {
    const res = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
      query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${text}`, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
      knowledge: { caseId, includeCase: true, includeFirm: false, limit: 8 }, attachments: attach ? [{ caseId, documentId: DOC, chunkIndices: [1] }] : [] });
    expect(res.status, JSON.stringify(res.body).slice(0, 600)).toBe(200);
    return (await request(app).get(`/api/cases/${caseId}/record`).set("Authorization", authorization).expect(200)).body;
  };
  const names = (record: any) => record.parties.map((item: any) => item.name);
  const t1 = await turn("Kto jest kim w tej sprawie?", true);
  expect(names(t1).sort()).toEqual(["Marek Zieliński", "Piotr Kamiński"]);
  expect(t1.parties.find((item: any) => item.name === "Marek Zieliński").witness.relation).toEqual(["obcy wobec stron"]);
  const t2 = await turn(PASTED, false);
  const anna = t2.parties.find((item: any) => item.name === "Anna Wiśniewska");
  expect(anna.roles).toContain("świadek");
  expect(anna.witness.traits).toContain("lat 52");
  expect(anna.witness.statements.some((item: any) => item.text.includes("1 850 zł"))).toBe(true);
  expect(t2.parties.find((item: any) => item.name === "Marek Zieliński").witness.statements.some((item: any) => item.text.includes("1 850 zł"))).toBe(false);
  expect(names(t2)).toContain("Tomasz Nowicki");
  expect(t2.events.some((item: any) => item.date === "2026-01-03" && item.source.label.includes("tekst wklejony w czacie"))).toBe(true);
  expect(t2.facts.some((item: any) => item.text.includes("1 850 zł"))).toBe(true);
  const t3 = await turn(CONTRACT, false);
  expect(t3.contracts).toHaveLength(1);
  expect(t3.contracts[0].label).toBe("umowa wklejona w czacie");
  expect(t3.parties.find((item: any) => item.name === "Barbara Lis").roles).toEqual(["pożyczkodawca"]);
  expect(t3.parties.find((item: any) => item.name === "Piotr Kamiński").roles).toEqual(expect.arrayContaining(["oskarżony", "pożyczkobiorca"]));
  const key = caseKey.snapshot().tokens.map((token) => token.value);
  expect(key).toEqual(expect.arrayContaining(["Anna Wiśniewska", "Tomasz Nowicki", "Barbara Lis"]));
  // A later message with no attachment: the case key's symbol for the same person, no new one.
  await turn("Co zeznała Anna Wiśniewska o Tomaszu Nowickim?", false);
  expect(caseKey.snapshot().tokens).toHaveLength(key.length);
  const annaToken = caseKey.snapshot().tokens.find((token) => token.value === "Anna Wiśniewska")!.token;
  expect(seen.at(-1)).toContain(annaToken.slice(0, -1));
  auth.close();
}, 300_000);
