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

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const SUS = `doc_${"a".repeat(24)}`;
const VIC = `doc_${"b".repeat(24)}`;
const AKT = `doc_${"c".repeat(24)}`;

const vault = new PseudonymizationVault();
const P1 = vault.getOrCreate("PERSON", "Adam Nowak");
const P2 = vault.getOrCreate("PERSON", "Jan Kowalski");
const P3 = vault.getOrCreate("PERSON", "Ewa Zielińska");

const TEXTS: Record<string, string> = {
  [SUS]: `[STRONA 1 · DIGITAL]
PROTOKÓŁ PRZESŁUCHANIA PODEJRZANEGO
Komenda Powiatowa Policji w Lublinie, dnia 5 maja 2026 r.
Podejrzany ${P1}, pouczony o prawach podejrzanego, wyjaśnia:
W dniu 3 maja 2026 r. około godziny 23:00 byłem w barze. To pokrzywdzony ${P2} pierwszy zamachnął się na mnie butelką. Barmanka ${P3} widziała całe zdarzenie.`,
  [VIC]: `[STRONA 1 · DIGITAL]
PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA (POKRZYWDZONEGO)
Komenda Powiatowa Policji w Lublinie, dnia 4 maja 2026 r.
Pokrzywdzony ${P2}, pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:
W dniu 3 maja 2026 r. około godziny 22:30 podejrzany ${P1} bez powodu uderzył mnie pięścią w twarz. Leczenie trwało 10 dni.`,
  [AKT]: `[STRONA 1 · DIGITAL]
Sąd Rejonowy Lublin-Zachód w Lublinie
IV Wydział Karny
Sygn. akt IV K 412/26
AKT OSKARŻENIA
Prokurator Prokuratury Rejonowej oskarża ${P1} o to, że w dniu 3 maja 2026 r. w Lublinie uderzył pięścią w twarz ${P2}, powodując naruszenie czynności narządu ciała na okres powyżej 7 dni, tj. o przestępstwo z art. 157 § 1 k.k. Wniesiono 12 czerwca 2026 r.`
};

const line = (item: object) => JSON.stringify(item);
const FACTS = {
  suspect: [
    line({ temat: "zdarzenie w barze", cecha: "godzina", wartosc: "około 23:00", cytat: "około godziny 23:00 byłem w barze" }),
    line({ temat: "zdarzenie w barze", cecha: "kto zaatakował pierwszy", wartosc: "pokrzywdzony", cytat: "pierwszy zamachnął się na mnie butelką" })
  ],
  akt: [
    line({ temat: "zdarzenie w barze", cecha: "przebieg", wartosc: "oskarżony uderzył pokrzywdzonego pięścią w twarz", cytat: "uderzył pięścią w twarz" }),
    line({ temat: "obrażenia pokrzywdzonego", cecha: "okres", wartosc: "powyżej 7 dni", cytat: "na okres powyżej 7 dni" })
  ],
  victim: [
    line({ temat: "obrażenia pokrzywdzonego", cecha: "okres", wartosc: "10 dni leczenia", cytat: "Leczenie trwało 10 dni" }),
    line({ temat: "zdarzenie w barze", cecha: "przebieg", wartosc: "podejrzany uderzył pięścią w twarz", cytat: "bez powodu uderzył mnie pięścią w twarz" }),
    line({ temat: "zdarzenie w barze", cecha: "godzina", wartosc: "około 22:30", cytat: "około godziny 22:30 podejrzany" }),
    line({ temat: "zdarzenie w barze", cecha: "kto zaatakował pierwszy", wartosc: "podejrzany", cytat: "bez powodu uderzył mnie pięścią w twarz" })
  ]
};

const CHRONO = `## Chronologia sprawy
| Data | Zdarzenie | Źródło |
|---|---|---|
| 3.05.2026 | Zdarzenie w barze (22:30 wg pokrzywdzonego, 23:00 wg podejrzanego) | protokoły |
| 4.05.2026 | Przesłuchanie pokrzywdzonego ${P2} | protokół |
| 5.05.2026 | Przesłuchanie podejrzanego ${P1} | protokół |
| 12.06.2026 | Wniesienie aktu oskarżenia, IV K 412/26 | akt oskarżenia |`;

// User 2026-12-20: in the case file a real case gets its parties, the court, the chronology and the fact
// matrix, from the documents and the turns of the case (the whole HTTP path, the model scripted).
it("akta sprawy: strony, sąd, chronologia i macierz po turach w sprawie", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-record-"));
  const authStore = new LocalAuthStore({ rootDir: root });
  const auth = new LocalAuthService(authStore, { sessionManager: new AuthSessionManager({ scheduleExpiryTimers: false }), kdf: { memoryKiB: 1024, iterations: 1, parallelism: 1, keyLength: 32, version: 1 } });
  const files = new LocalCaseFileStore({ rootDir: root });
  const cases = new LocalCaseAccessService(authStore, auth, files);
  const workspace = new EncryptedCaseWorkspaceStore({ rootDir: root });
  const registry = new LexSkillRegistry(CORPUS); registry.scan();
  const calls: string[] = [];
  const mode = { chrono: false };
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received: ProviderStreamParams) {
      const system = received.systemPrompt ?? "";
      const user = received.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      if (/Etap 1 budowy macierzy/u.test(system)) {
        calls.push("matrix1");
        const heads = [...user.matchAll(/^## (.+)$/gmu)].map((m) => m[1]);
        return { fullText: line({ temat: "zdarzenie w barze", cechy: ["godzina", "kto zaatakował pierwszy"], dokumenty: heads }) };
      }
      if (/Etap 2 budowy macierzy|KONTROLA POKRYCIA/u.test(system)) {
        calls.push("matrix2");
        return { fullText: (/AKT OSKARŻENIA|oskarża/u.test(user) ? FACTS.akt : /wyjaśnia/u.test(user) ? FACTS.suspect : FACTS.victim).join("\n") };
      }
      calls.push("answer");
      return { fullText: mode.chrono ? CHRONO : "Wersje pokrzywdzonego i podejrzanego różnią się co do godziny i tego, kto zaatakował pierwszy." };
    }
  } as never);
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
  const documentService = {
    resolveProtectedChunks: vi.fn(async (selection: { documentId: string }) => ({ documentId: selection.documentId, totalPages: 1, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: TEXTS[selection.documentId]! }], totalChars: TEXTS[selection.documentId]!.length })),
    sharedKeyState: vi.fn(async () => ({ snapshot: vault.snapshot(), members: new Set([SUS, VIC, AKT]) })),
    restoreDocument: vi.fn(async () => undefined),
    ingestPdf: vi.fn(), ingestImage: vi.fn(), review: vi.fn(), finalizeReview: vi.fn(), forget: vi.fn(() => false)
  };
  const docs = [SUS, VIC, AKT].map((documentId, i) => ({ documentId, label: ["Protokół przesłuchania podejrzanego", "Protokół przesłuchania pokrzywdzonego", "Akt oskarżenia"][i], totalPages: 1, chunks: 1, reviewed: true }));
  const caseKnowledgeSearch = {
    search: vi.fn(async ({ caseId }: { caseId: string }) => [SUS, VIC, AKT].map((documentId, i) => ({ caseId, documentId, chunkIndex: 1, pageStart: 1, pageEnd: 1, score: 1 / (i + 1), text: TEXTS[documentId]! }))),
    listDocuments: vi.fn(async () => docs)
  };
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(createLexHttpApp({ registry, modelCatalog: { list: vi.fn(async () => []) }, authService: auth, caseFileStore: files, secureCaseUploadStore: new SecureCaseUploadStore({ rootDir: root }), caseAccessService: cases,
    contractWorkflowStore: workspace, processWorkflowStore: workspace, chronologyWorkflowStore: workspace, courtAnalysisWorkflowStore: workspace, orderedCaseWorkflowStore: workspace, caseMemoryStore: workspace, secureCaseArtifactStore: new SecureCaseArtifactStore({ rootDir: root }), sessionExecutor: executor, documentService, caseKnowledgeSearch } as never));
  const boot = await request(app).post("/api/auth/bootstrap").send({ loginName: "akta", displayName: "Akta", password: "Akta e2e strong password 2026" });
  const authorization = `Bearer ${boot.body.sessionToken}`;
  const caseId = (await request(app).post("/api/cases").set("Authorization", authorization).send({ displayName: "Nowak - pobicie w barze" })).body.caseId;
  const attachments = [SUS, VIC, AKT].map((documentId) => ({ caseId, documentId, chunkIndices: [1] }));
  const turn = async (q: string) => {
    const res = await request(app).post("/api/sessions/execute").set("Authorization", authorization).send({
      query: `__LEX_SKILLS_V1__ {"auto":true,"manual":[],"caseType":"AUTO"}\n${q}`, provider: "openai", model: "account/openai/default", primarySkill: "AUTO", mode: "PRAWNIK",
      knowledge: { caseId, includeCase: true, includeFirm: false, limit: 8 }, attachments });
    expect(res.status, JSON.stringify(res.body).slice(0, 600)).toBe(200);
    return res;
  };
  await turn("Czym różnią się wersje pokrzywdzonego i podejrzanego co do przebiegu zdarzenia w barze?");
  mode.chrono = true;
  let res = await turn("Sporządź chronologię sprawy na podstawie akt.");
  expect(res.body.chronologyWorkflow.closedCheckpoints).toEqual(["DOCUMENT_INVENTORY_COMPLETE"]);
  // "kontynuuj" takes the chronology to its next step, as for a pleading or a contract.
  for (let i = 0; i < 6 && res.body.chronologyWorkflow?.stage !== "COMPLETE"; i++) {
    const before = res.body.chronologyWorkflow.closedCheckpoints.length;
    res = await turn("kontynuuj");
    expect(res.body.chronologyWorkflow?.closedCheckpoints.length).toBe(before + 1);
  }
  expect(res.body.chronologyWorkflow.stage).toBe("COMPLETE");
  expect(res.body.chronologySaved?.updatedAt).toEqual(expect.any(String));
  mode.chrono = false;
  // A pleading after it: the kept timeline carries no disclaimer whose acts a pleading would verify (422 before).
  await turn("Przygotuj wniosek dowodowy do sądu w imieniu pokrzywdzonego o przesłuchanie świadka Ewy Zielińskiej.");
  expect(calls).toContain("matrix1");

  const record = (await request(app).get(`/api/cases/${caseId}/record`).set("Authorization", authorization).expect(200)).body;
  if (process.env.OUT_DIR) fs.writeFileSync(path.join(process.env.OUT_DIR, "record.json"), JSON.stringify(record, null, 2));
  expect(record.court).toMatchObject({ name: "Sąd Rejonowy Lublin-Zachód w Lublinie", department: "IV Wydział Karny", signature: "IV K 412/26" });
  expect(record.parties.map((party: { name: string; roles: string[] }) => [party.name, party.roles])).toEqual(
    expect.arrayContaining([["Adam Nowak", ["podejrzany"]], ["Jan Kowalski", ["pokrzywdzony"]]])
  );
  expect(record.parties.map((party: { name: string }) => party.name)).toContain("Ewa Zielińska");
  expect(record.events.some((event: { date: string; text: string }) => event.date === "2026-05-03" && /22:30/u.test(event.text))).toBe(true);
  expect(record.chronology.text).toMatch(/^## Chronologia sprawy/u);
  expect(record.chronology.text).toContain("Przesłuchanie pokrzywdzonego Jan Kowalski");
  expect(record.chronology.text).not.toMatch(/LEXDOCREF|radcach prawnych|nie stanowi\s+porady|⚠️/u);
  const rows = record.matrices[0].rows as Array<{ topic: string; attribute: string; differs: boolean; cells: Array<{ record: string; values: string[] }> }>;
  expect(rows.find((row) => row.attribute === "godzina")).toMatchObject({ differs: true });
  expect(rows.find((row) => row.attribute === "kto zaatakował pierwszy")?.cells.map((cell) => cell.values[0])).toEqual(["pokrzywdzony", "podejrzany"]);
  expect(rows.find((row) => row.topic === "obrażenia pokrzywdzonego")).toMatchObject({ differs: true });
  auth.close();
}, 300_000);
