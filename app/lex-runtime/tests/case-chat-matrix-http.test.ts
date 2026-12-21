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

const DOC = `doc_${"f".repeat(24)}`;
const vault = new PseudonymizationVault();
const W = vault.getOrCreate("PERSON", "Marek Zieliński");
const A = vault.getOrCreate("PERSON", "Piotr Kamiński");
const COURT = `[STRONA 1 · DIGITAL]
PROTOKÓŁ ROZPRAWY
Sąd Rejonowy dla Krakowa-Śródmieścia w Krakowie, sygn. akt II K 120/26, dnia 12 marca 2026 r.
Oskarżony ${A} nie przyznał się do zarzutu.
Świadek ${W}, lat 45, kierowca, w stosunku do stron obcy, uprzedzony o odpowiedzialności karnej za składanie fałszywych zeznań, zeznał:
Zdarzenie widziałem około godziny 20:00. Oskarżony wybiegł ze sklepu z torbą i odjechał rowerem.`;
const PASTED = `Wklejam protokół jego przesłuchania z policji, porównaj z zeznaniem na rozprawie:

PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA
Komisariat Policji Kraków-Śródmieście, dnia 4 stycznia 2026 r.
Świadek Marek Zieliński, lat 45, kierowca, uprzedzony o odpowiedzialności karnej za składanie fałszywych zeznań, zeznał:
Zdarzenie widziałem około godziny 18:00. Sprawca wybiegł ze sklepu i odjechał samochodem marki Opel. Sprawcą był Piotr Kamiński, znam go z widzenia.
Odczytano. Podpisano.`;
const line = (item: object) => JSON.stringify(item);

it("a protocol pasted into a case chat joins the witness's fact matrix with the attached one", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-matrix-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, { sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }), kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 } });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS); registry.scan();
  const calls: string[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received: ProviderStreamParams) {
      const system = received.systemPrompt ?? "";
      const user = received.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      if (/Etap 1 budowy macierzy/u.test(system)) {
        calls.push("matrix1");
        const heads = [...user.matchAll(/^## (.+)$/gmu)].map((m) => m[1]);
        return { fullText: line({ temat: "ucieczka sprawcy", cechy: ["godzina", "czym odjechał"], dokumenty: heads }) };
      }
      if (/Etap 2 budowy macierzy|pokryci/u.test(system)) {
        calls.push("matrix2");
        return { fullText: (/18:00/u.test(user)
          ? [line({ temat: "ucieczka sprawcy", cecha: "godzina", wartosc: "około 18:00", cytat: "Zdarzenie widziałem około godziny 18:00" }), line({ temat: "ucieczka sprawcy", cecha: "czym odjechał", wartosc: "samochodem", cytat: "odjechał samochodem marki Opel" })]
          : [line({ temat: "ucieczka sprawcy", cecha: "godzina", wartosc: "około 20:00", cytat: "Zdarzenie widziałem około godziny 20:00" }), line({ temat: "ucieczka sprawcy", cecha: "czym odjechał", wartosc: "rowerem", cytat: "odjechał rowerem" })]).join("\n") };
      }
      calls.push("answer");
      return { fullText: "Świadek podał inną godzinę i inny pojazd." };
    }
  } as never);
  const NAMES = ["Marek Zieliński", "Marka Zielińskiego", "Piotr Kamiński"];
  const ner = { recognize: async (text: string) => NAMES.flatMap((name) => [...text.matchAll(new RegExp(name, "gu"))].map((m) => ({ start: m.index!, end: m.index! + name.length, kind: "PERSON" as const, value: name }))) };
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, undefined, ner as never);
  let caseKey = new PseudonymizationVault(vault.snapshot());
  const documentService = {
    resolveProtectedChunks: vi.fn(async () => ({ documentId: DOC, totalPages: 1, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: COURT }], totalChars: COURT.length })),
    sharedKeyState: vi.fn(async () => ({ snapshot: caseKey.snapshot(), members: new Set([DOC]) })),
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
    search: vi.fn(async ({ caseId }: { caseId: string }) => [{ caseId, documentId: DOC, chunkIndex: 1, pageStart: 1, pageEnd: 1, score: 1, text: COURT }]),
    listDocuments: vi.fn(async () => docs)
  };
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(createLexHttpApp({ registry, modelCatalog: { list: vi.fn(async () => []) }, authService: auth, caseFileStore: files, secureCaseUploadStore: new SecureCaseUploadStore({ rootDir: root }), caseAccessService: cases,
    contractWorkflowStore: workspace, processWorkflowStore: workspace, chronologyWorkflowStore: workspace, courtAnalysisWorkflowStore: workspace, orderedCaseWorkflowStore: workspace, caseMemoryStore: workspace, secureCaseArtifactStore: new SecureCaseArtifactStore({ rootDir: root }), sessionExecutor: executor, documentService, caseKnowledgeSearch } as never));
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "macierz", displayName: "Macierz", password: "Macierz e2e strong password 2026" });
  const authorization = `Bearer ${boot.body.sessionToken}`;
  const caseId = (await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Kradzież - sklep" })).body.caseId;
  const turn = async (text: string) => {
    const res = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
      query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${text}`, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
      knowledge: { caseId, includeCase: true, includeFirm: false, limit: 8 }, attachments: [{ caseId, documentId: DOC, chunkIndices: [1] }] });
    expect(res.status, JSON.stringify(res.body).slice(0, 600)).toBe(200);
    return (await request(app).get(`/api/cases/${caseId}/record`).set("Authorization", authorization).expect(200)).body;
  };
  await turn("Kto zeznawał na rozprawie?");
  const record = await turn(PASTED);
  if (process.env.OUT_DIR) fs.writeFileSync(path.join(process.env.OUT_DIR, "record.json"), JSON.stringify(record, null, 2));
  console.log("CALLS", calls.join(","));
  console.log("MATRICES", JSON.stringify(record.matrices).slice(0, 1500));
  expect(calls).toContain("matrix2");
  const matrix = record.matrices.find((item: any) => item.kind === "ZEZNANIA");
  expect(matrix).toBeTruthy();
  const hour = matrix.rows.find((row: any) => row.attribute === "godzina");
  expect(hour.differs).toBe(true);
  expect(hour.cells.map((cell: any) => cell.values.join()).sort()).toEqual(["około 18:00", "około 20:00"]);
  expect(hour.cells.map((cell: any) => cell.record).sort()).toEqual(["protokół przesłuchania / rozprawy (zeznania)", "protokół przesłuchania świadka (zeznania), tekst wklejony w czacie"]);
  auth.close();
}, 300_000);
