import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, type CaseLawSource } from "../src/case-law-db.js";
import { SemanticIndex } from "../src/case-law-semantic.js";
import { CaseLawDedupService } from "../src/case-law-dedup.js";
import { caseLawWritesInProgress } from "../src/case-law-sync.js";
import { DocumentDedupService } from "../src/case-document-dedup.js";
import { registerDedupRoutes } from "../src/http/dedup-routes.js";
import { AuthError } from "../src/auth/service.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tmp = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const TEXT = "Naczelny Sąd Administracyjny po rozpoznaniu skargi kasacyjnej oddala skargę kasacyjną. Uzasadnienie: organ prawidłowo ustalił stan faktyczny sprawy i zastosował przepisy ustawy o podatku od towarów i usług, a zarzuty skargi nie zasługują na uwzględnienie.";

const card = (source: CaseLawSource, sourceId: string, origin?: string) => ({
  source, sourceId, court: "Naczelny Sąd Administracyjny", courtType: "ADMINISTRATIVE", division: null, signatures: ["I FSK 100/24"], date: "2025-01-10",
  kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null, ...(origin ? { origin } : {})
});

function vectorsOf(index: SemanticIndex): { prepare: (sql: string) => { run: (...args: unknown[]) => void } } {
  return (index as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).db;
}

function fixture(busy: string[] = []) {
  const dir = tmp("lex-dedup-");
  const db = new CaseLawDatabase(dir);
  // The official original (read from CBOSA) is stored last: the earliest copy must still not win.
  db.upsert(card("SP", "kopia", "hf:open/sp@1"), TEXT, [], "2025-02-01T00:00:00.000Z");
  db.upsert(card("PRAWMI", "wtorna"), TEXT, [], "2025-01-15T00:00:00.000Z");
  db.upsert(card("CBOSA", "oryginal"), TEXT, [], "2025-03-01T00:00:00.000Z");
  const index = new SemanticIndex(path.join(dir, "sem"), { embed: async () => [] } as never);
  for (const id of ["CBOSA:oryginal", "SP:kopia", "PRAWMI:wtorna", "SN:usuniety"]) vectorsOf(index).prepare("INSERT INTO vectors (id, vec) VALUES (?, ?)").run(id, new Uint8Array(4));
  const writing = [...busy];
  const service = new CaseLawDedupService({ database: () => db, semantic: () => index, busy: () => writing });
  return { db, index, service, writing };
}

async function inspected(service: CaseLawDedupService) {
  service.start();
  for (let i = 0; i < 200 && service.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const report = service.status().report;
  expect(report).not.toBeNull();
  return report!;
}

describe("deduplikacja bazy orzeczeń", () => {
  it("raport wskazuje oryginał urzędowy; zastosowanie nigdy go nie usuwa, kopia hf znika razem z wektorem", async () => {
    const { db, index, service } = fixture();
    const report = await inspected(service);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]!.original).toMatchObject({ id: "CBOSA:oryginal", class: "OFFICIAL" });
    expect(report.groups[0]!.copies.map((copy) => [copy.id, copy.class, copy.identical])).toEqual([
      ["SP:kopia", "COPY", true],
      ["PRAWMI:wtorna", "SECONDARY", true]
    ]);
    expect(report.orphanVectors).toBe(1);
    // Inspection changes nothing.
    expect(db.holdsDocument("SP:kopia")).toBe(true);

    const result = service.apply({ reportId: report.reportId, ids: ["CBOSA:oryginal", "SP:kopia"] });
    expect(result.results).toEqual([
      { id: "CBOSA:oryginal", status: "ORIGINAL_PROTECTED" },
      { id: "SP:kopia", status: "REMOVED" }
    ]);
    expect(result.vectorsRemoved).toBe(1);
    expect(db.holdsDocument("CBOSA:oryginal")).toBe(true);
    expect(db.holdsDocument("SP:kopia")).toBe(false);
    expect(db.holdsDocument("PRAWMI:wtorna")).toBe(true);
    expect(index.vectorIds("", 10)).toEqual(["CBOSA:oryginal", "PRAWMI:wtorna", "SN:usuniety"]);

    const orphans = service.apply({ reportId: report.reportId, ids: [], orphanVectors: true });
    expect(orphans.orphanVectorsRemoved).toBe(1);
    expect(index.vectorIds("", 10)).toEqual(["CBOSA:oryginal", "PRAWMI:wtorna"]);
    db.close();
    index.close();
  });

  it("odpowiada BUSY, gdy trwa pobieranie albo budowa, i niczego nie usuwa", async () => {
    const { db, index, service, writing } = fixture();
    const report = await inspected(service);
    writing.push("SP");
    expect(() => service.apply({ reportId: report.reportId, ids: ["SP:kopia"] })).toThrow("CASE_LAW_DEDUP_BUSY");
    expect(db.holdsDocument("SP:kopia")).toBe(true);
    expect(caseLawWritesInProgress()).toEqual([]);
    db.close();
    index.close();
  });

  it("odrzuca nieaktualny raport i kopię, której oryginał zniknął albo której treść się zmieniła", async () => {
    const { db, index, service } = fixture();
    const report = await inspected(service);
    expect(() => service.apply({ reportId: "dd_inny", ids: ["SP:kopia"] })).toThrow("CASE_LAW_DEDUP_REPORT_STALE");
    db.upsert(card("PRAWMI", "wtorna"), "Zupełnie inny dokument o innej treści, dotyczący podatku rolnego i wymiaru zobowiązania za rok 2019.", [], "2025-01-15T00:00:00.000Z");
    db.removeDocument("CBOSA:oryginal");
    const result = service.apply({ reportId: report.reportId, ids: ["SP:kopia", "PRAWMI:wtorna", "SN:obcy"] });
    expect(result.results).toEqual([
      { id: "SP:kopia", status: "ORIGINAL_MISSING" },
      { id: "PRAWMI:wtorna", status: "ORIGINAL_MISSING" },
      { id: "SN:obcy", status: "NOT_IN_REPORT" }
    ]);
    expect(db.holdsDocument("SP:kopia")).toBe(true);
    db.close();
    index.close();
  });

  it("kopia zmieniona po inspekcji nie jest usuwana", async () => {
    const { db, index, service } = fixture();
    const report = await inspected(service);
    db.upsert(card("PRAWMI", "wtorna"), "Zupełnie inny dokument o innej treści, dotyczący podatku rolnego i wymiaru zobowiązania za rok 2019.", [], "2025-01-15T00:00:00.000Z");
    expect(service.apply({ reportId: report.reportId, ids: ["PRAWMI:wtorna"] }).results).toEqual([{ id: "PRAWMI:wtorna", status: "NO_LONGER_SAME" }]);
    expect(db.holdsDocument("PRAWMI:wtorna")).toBe(true);
    db.close();
    index.close();
  });
});

// ── Dokumenty spraw i wiedza kancelarii.

const CASE_A = `case_${"a".repeat(32)}`;
const CASE_B = `case_${"b".repeat(32)}`;
const CASE_FOREIGN = `case_${"c".repeat(32)}`;
const FIRM = `case_${"d".repeat(32)}`;
const up = (n: number) => `upload_${String(n).repeat(32)}`;
const DOC_TEXT = "Umowa najmu lokalu użytkowego zawarta w Warszawie pomiędzy [OSOBA_1] jako wynajmującym a [OSOBA_2] jako najemcą. Czynsz wynosi 4000 zł miesięcznie i jest płatny do dziesiątego dnia miesiąca na rachunek wynajmującego.";

function documentsFixture(caseBRole: "WRITE" | "READ" = "READ") {
  const uploads = new Map<string, Array<{ uploadId: string; sha256: string; storedAt: string; filename: string }>>([
    [CASE_A, [
      { uploadId: up(1), sha256: "1".repeat(64), storedAt: "2026-01-01T00:00:00Z", filename: "umowa.pdf" },
      { uploadId: up(2), sha256: "1".repeat(64), storedAt: "2026-02-01T00:00:00Z", filename: "umowa (1).pdf" },
      { uploadId: up(3), sha256: "3".repeat(64), storedAt: "2026-03-01T00:00:00Z", filename: "umowa.docx" }
    ]],
    [CASE_B, [{ uploadId: up(4), sha256: "1".repeat(64), storedAt: "2026-04-01T00:00:00Z", filename: "umowa.pdf" }]],
    [FIRM, [
      { uploadId: up(6), sha256: "6".repeat(64), storedAt: "2026-05-01T00:00:00Z", filename: "wzor.pdf" },
      { uploadId: up(7), sha256: "1".repeat(64), storedAt: "2026-06-01T00:00:00Z", filename: "umowa-wzor.pdf" }
    ]],
    [CASE_FOREIGN, [{ uploadId: up(5), sha256: "1".repeat(64), storedAt: "2025-01-01T00:00:00Z", filename: "cudza.pdf" }]]
  ]);
  const texts: Record<string, string> = { ["1".repeat(24)]: DOC_TEXT, ["3".repeat(24)]: DOC_TEXT, ["6".repeat(24)]: "Wzór pozwu o zapłatę z uzasadnieniem i wnioskami dowodowymi, przygotowany dla spraw gospodarczych prowadzonych przez kancelarię w trybie upominawczym oraz zwykłym." };
  const roles: Record<string, "WRITE" | "READ"> = { [CASE_A]: "WRITE", [CASE_B]: caseBRole, [FIRM]: "WRITE" };
  const removed: string[] = [];
  const caseAccessService = {
    listCases: () => [CASE_A, CASE_B, FIRM].map((caseId) => ({ caseId, keyVersion: 1, caseKind: caseId === FIRM ? "FIRM_KNOWLEDGE" : "MATTER", displayName: caseId === FIRM ? undefined : `Sprawa ${caseId.slice(5, 6)}` })),
    assertAccess: (_context: unknown, caseId: string, capability: string) => {
      const role = roles[caseId];
      if (!role || (capability === "WRITE" && role !== "WRITE")) throw Object.assign(new Error("CASE_ACCESS_DENIED"), { httpStatus: 403 });
      return {};
    },
    withCaseDataKey: async (context: unknown, caseId: string, capability: string, fn: (key: Buffer) => unknown) => {
      caseAccessService.assertAccess(context, caseId, capability);
      return fn(Buffer.alloc(32));
    }
  };
  const service = new DocumentDedupService({
    caseAccessService: caseAccessService as never,
    uploads: {
      listUploads: async ({ caseId }: { caseId: string }) => (uploads.get(caseId) ?? []).map((item) => ({ ...item, caseId, mediaType: "application/pdf", bytes: 10, archive: false, extracted: [] })),
      readUploadPayload: async () => Buffer.from("x")
    } as never,
    protectedDocuments: {
      loadProtected: async ({ documentId }: { documentId: string }) => {
        const text = texts[documentId.replace(/^doc_/, "")];
        if (!text) throw new Error("ENOENT");
        return { chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text }] };
      }
    } as never,
    privacyVaults: { deleteDocumentVault: async () => true } as never,
    documentService: { forget: () => true } as never,
    workspace: {
      getCaseMemory: async () => ({ register: null }),
      saveCaseMemory: async () => undefined,
      forgetItem: async ({ caseId, itemId }: { caseId: string; itemId: string }) => {
        removed.push(itemId);
        uploads.set(caseId, (uploads.get(caseId) ?? []).filter((item) => item.uploadId !== itemId));
      }
    } as never,
    rootDir: tmp("lex-dedup-docs-")
  });
  return { service, uploads, removed };
}

const user = { user: { userId: "user_1", appRole: "USER" } } as never;

describe("deduplikacja dokumentów spraw", () => {
  it("grupuje ten sam plik i ten sam tekst w innym formacie, bez treści w raporcie i bez cudzych spraw", async () => {
    const { service } = documentsFixture();
    const report = await service.inspect(user);
    expect(report.groups).toHaveLength(1);
    const group = report.groups[0]!;
    expect(group.original).toMatchObject({ caseId: CASE_A, uploadId: up(1), canRemove: true });
    expect(group.copies.map((copy) => [copy.caseId, copy.uploadId, copy.method, copy.canRemove])).toEqual([
      [CASE_A, up(2), "SAME_FILE", true],
      [CASE_A, up(3), "SAME_TEXT", true],
      [CASE_B, up(4), "SAME_FILE", false],
      [FIRM, up(7), "SAME_FILE", true]
    ]);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("najmu");
    expect(serialized).not.toContain(CASE_FOREIGN);
    expect(report.cases).toBe(3);
  });

  it("usuwa wybrane kopie, nigdy oryginału; bez prawa zapisu i w cudzej sprawie odmawia", async () => {
    const { service, uploads, removed } = documentsFixture();
    const report = await service.inspect(user);
    const result = await service.apply(user, {
      reportId: report.reportId,
      items: [
        { caseId: CASE_A, uploadId: up(1) },
        { caseId: CASE_A, uploadId: up(2) },
        { caseId: CASE_A, uploadId: up(3) },
        { caseId: CASE_B, uploadId: up(4) },
        { caseId: CASE_FOREIGN, uploadId: up(5) }
      ]
    });
    expect(result.results.map((item) => item.status)).toEqual(["ORIGINAL_PROTECTED", "REMOVED", "REMOVED", "OTHER_MATTER", "NOT_IN_REPORT"]);
    expect(removed).toEqual([up(2), up(3)]);
    expect(uploads.get(CASE_A)!.map((item) => item.uploadId)).toEqual([up(1)]);
    expect(uploads.get(CASE_B)).toHaveLength(1);
    expect(uploads.get(CASE_FOREIGN)).toHaveLength(1);
  });

  it("akta innej sprawy zostają mimo prawa zapisu; kopia w wiedzy kancelarii jest usuwalna", async () => {
    const { service, uploads, removed } = documentsFixture("WRITE");
    const report = await service.inspect(user);
    const copyB = report.groups[0]!.copies.find((copy) => copy.caseId === CASE_B)!;
    expect(copyB.canRemove).toBe(false);
    const result = await service.apply(user, {
      reportId: report.reportId,
      items: [{ caseId: CASE_B, uploadId: up(4) }, { caseId: FIRM, uploadId: up(7) }]
    });
    expect(result.results.map((item) => item.status)).toEqual(["OTHER_MATTER", "REMOVED"]);
    expect(removed).toEqual([up(7)]);
    expect(uploads.get(CASE_B)).toHaveLength(1);
  });

  it("odrzuca nieaktualny raport i kopię, której oryginał już usunięto", async () => {
    const { service, uploads, removed } = documentsFixture();
    const report = await service.inspect(user);
    await expect(service.apply(user, { reportId: "ddoc_inny", items: [{ caseId: CASE_A, uploadId: up(2) }] })).rejects.toThrow("DOCUMENT_DEDUP_REPORT_STALE");
    uploads.set(CASE_A, uploads.get(CASE_A)!.filter((item) => item.uploadId !== up(1)));
    const result = await service.apply(user, { reportId: report.reportId, items: [{ caseId: CASE_A, uploadId: up(2) }] });
    expect(result.results[0]!.status).toBe("ORIGINAL_MISSING");
    expect(removed).toEqual([]);
  });
});

describe("trasy deduplikacji", () => {
  it("baza orzeczeń tylko dla administratora; dokumenty dla zalogowanego", async () => {
    const authService = {
      authenticateAuthorization(header: string | undefined) {
        if (header === "Bearer admin") return { user: { userId: "admin", appRole: "ADMIN" } };
        if (header === "Bearer user") return { user: { userId: "user_1", appRole: "USER" } };
        throw new AuthError("AUTHENTICATION_REQUIRED", 401);
      }
    };
    const { service: caseLaw, db, index } = fixture();
    const { service: documents } = documentsFixture();
    const app = express();
    app.use(express.json());
    registerDedupRoutes(app, { authService: authService as never, caseLaw, documents });
    expect((await request(app).get("/api/admin/dedup/case-law").set("Authorization", "Bearer user")).status).toBe(403);
    expect((await request(app).post("/api/admin/dedup/case-law/inspect").set("Authorization", "Bearer user")).status).toBe(403);
    expect((await request(app).post("/api/admin/dedup/case-law/inspect").set("Authorization", "Bearer admin")).status).toBe(202);
    for (let i = 0; i < 200 && caseLaw.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    const stale = await request(app).post("/api/admin/dedup/case-law/apply").set("Authorization", "Bearer admin").send({ reportId: "dd_x", ids: ["SP:kopia"] });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: "CASE_LAW_DEDUP_REPORT_STALE" });
    const inspectedDocs = await request(app).post("/api/dedup/documents/inspect").set("Authorization", "Bearer user");
    expect(inspectedDocs.status).toBe(200);
    expect((await request(app).get("/api/dedup/documents").set("Authorization", "Bearer user")).body.report.reportId).toBe(inspectedDocs.body.report.reportId);
    expect((await request(app).post("/api/dedup/documents/inspect")).status).toBe(401);
    db.close();
    index.close();
  });
});
