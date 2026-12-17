import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseLawDatabase, type CaseLawSource } from "../src/case-law-db.js";
import { SemanticIndex } from "../src/case-law-semantic.js";
import { CaseLawDedupService } from "../src/case-law-dedup.js";
import { caseLawWritesInProgress } from "../src/case-law-sync.js";
import { LawDedupService } from "../src/law-dedup.js";
import { CoreLawIndex } from "../src/core-law-index.js";
import { OfficialTextStore } from "../src/official-text-store.js";
import { CaseLawRepository } from "../src/case-law-store.js";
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

  it("pobierane źródło wstrzymuje tylko swoje kopie; budowa w innym procesie wstrzymuje wszystko", async () => {
    const { db, index, service, writing } = fixture();
    const report = await inspected(service);
    writing.push("SP");
    expect(service.apply({ reportId: report.reportId, ids: ["SP:kopia"] }).results).toEqual([{ id: "SP:kopia", status: "SOURCE_BUSY" }]);
    expect(db.holdsDocument("SP:kopia")).toBe(true);
    // Another source downloading: this copy goes.
    writing.splice(0, writing.length, "KNF");
    expect(service.apply({ reportId: report.reportId, ids: ["PRAWMI:wtorna"] }).results).toEqual([{ id: "PRAWMI:wtorna", status: "REMOVED" }]);
    // The original's source downloading holds its copies too; cleaning the vectors waits for the end.
    writing.splice(0, writing.length, "CBOSA");
    expect(service.apply({ reportId: report.reportId, ids: ["SP:kopia"] }).results).toEqual([{ id: "SP:kopia", status: "SOURCE_BUSY" }]);
    expect(() => service.apply({ reportId: report.reportId, ids: [], orphanVectors: true })).toThrow("CASE_LAW_DEDUP_BUSY");
    writing.splice(0, writing.length, "proces 4242");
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

describe("wyszukiwanie powtórzonych sygnatur porcjami", () => {
  it("porcje dowolnej wielkości dają te same klucze co odczyt całości", () => {
    const db = new CaseLawDatabase(tmp("lex-dedup-pages-"));
    const sigs = ["I FSK 1/24", "I FSK 2/24", "I FSK 3/24", "II CSK 9/23"];
    let n = 0;
    for (const [sig, copies, date] of [[0, 3, "2025-01-10"], [1, 1, "2025-01-10"], [2, 2, "2025-02-01"], [3, 5, "2024-05-05"], [2, 1, "2025-03-03"]] as const) {
      for (let i = 0; i < copies; i++) db.upsert({ ...card("SP", `d${n++}`), signatures: [sigs[sig]!], date }, TEXT, [], "2025-01-01T00:00:00.000Z");
    }
    const file = (db as unknown as { files: () => Array<{ duplicateKeyPage: (after: string, rows: number) => { keys: Array<{ signature: string; date: string }>; next: string | null } }> }).files()[0]!;
    const whole = db.duplicateKeys().map((k) => `${k.signature}|${k.date}`).sort();
    expect(whole).toHaveLength(3);
    for (const rows of [1, 2, 3, 4, 7, 100]) {
      const keys: string[] = [];
      for (let page = file.duplicateKeyPage("", rows), guard = 0; guard < 100; page = file.duplicateKeyPage(page.next!, rows), guard++) {
        keys.push(...page.keys.map((k) => `${k.signature}|${k.date}`));
        if (page.next === null) break;
      }
      expect([...new Set(keys)].sort(), `rows=${rows}`).toEqual(whole);
    }
    db.close();
  });

  it("start inspekcji odpowiada od razu, zanim zacznie się odczyt bazy", async () => {
    const { db, index, service } = fixture();
    const spy = vi.spyOn(db, "duplicateKeysInSlices");
    service.start();
    expect(spy).not.toHaveBeenCalled();
    for (let i = 0; i < 200 && service.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(spy).toHaveBeenCalled();
    expect(service.status().report).not.toBeNull();
    db.close();
    index.close();
  });
});

describe("deduplikacja obejmuje wszystkie pliki bazy", () => {
  it("interpretacje i prawo miejscowe są sprawdzane jak orzeczenia", async () => {
    const dir = tmp("lex-dedup-groups-");
    const db = new CaseLawDatabase(dir);
    const interpretation = (sourceId: string, origin?: string) => ({ ...card("EUREKA", sourceId, origin), court: "Dyrektor KIS", signatures: ["0114-KDIP1-2.4012.1.2025"], kind: "interpretacja indywidualna" });
    db.upsert(interpretation("urz"), TEXT, [], "2025-03-01T00:00:00.000Z");
    db.upsert(interpretation("hf", "hf:open/eureka@1"), TEXT, [], "2025-02-01T00:00:00.000Z");
    const local = (sourceId: string, origin?: string) => ({ ...card("DZU", sourceId, origin), court: "Wojewoda", signatures: ["DZ.U.WOJ.2025.1"], kind: "uchwała" });
    db.upsert(local("urz"), TEXT, [], "2025-03-01T00:00:00.000Z");
    db.upsert(local("hf", "hf:open/dzu@1"), TEXT, [], "2025-02-01T00:00:00.000Z");
    expect(fs.readdirSync(dir).filter((name) => name.endsWith(".sqlite")).sort()).toEqual(["case-law-interpretacje.sqlite", "case-law-prawo-miejscowe.sqlite", "case-law.sqlite"]);
    const service = new CaseLawDedupService({ database: () => db, semantic: () => null, busy: () => [] });
    const report = await inspected(service);
    expect(report.groups.map((group) => [group.original.id, group.copies.map((copy) => copy.id)])).toEqual([
      ["EUREKA:urz", ["EUREKA:hf"]],
      ["DZU:urz", ["DZU:hf"]]
    ]);
    db.close();
  });
});

// ── Akty prawne: kopia prawa podstawowego, teksty urzędowe spoza ELI, repozytorium orzeczeń.

const ACT = "Art. 1. Ustawa reguluje zasady prowadzenia działalności gospodarczej na terytorium Rzeczypospolitej Polskiej. Art. 2. Działalnością gospodarczą jest zorganizowana działalność zarobkowa wykonywana we własnym imieniu i w sposób ciągły.";
const RULING = "Sąd Najwyższy w sprawie z powództwa banku przeciwko konsumentowi o zapłatę uchylił zaskarżony wyrok i przekazał sprawę do ponownego rozpoznania, wskazując na abuzywność klauzul waloryzacyjnych umowy.";

function lawFixture() {
  const coreDir = tmp("lex-dedup-core-");
  const record = (eli: string, text: string) => fs.writeFileSync(path.join(coreDir, `${eli.replace(/\//g, "_")}.json`), JSON.stringify({ eli, title: "Prawo przedsiębiorców", textSource: "html", extraction: 5, fetchedAt: `2026-0${eli.endsWith("221") ? 1 : 6}-01T00:00:00Z`, articleOrder: ["1", "2"], articles: {}, text, sourceUrl: "x", type: null, status: null, promulgation: null }));
  // DU/2018/646: the map number, replaced by the t.j. DU/2025/221 (served); DU/2024/236: an amendment after it.
  record("DU/2018/646", ACT);
  record("DU/2025/221", ACT);
  record("DU/2024/236", ACT);
  record("DU/2019/10", "Art. 1. Zupełnie inny akt o ochronie zwierząt. Art. 2. Przepisy ogólne i definicje pojęć używanych w ustawie.");
  record("DU/2023/5", ACT);
  fs.writeFileSync(path.join(coreDir, "index.json"), JSON.stringify({
    blockedUntil: null,
    acts: {
      "DU/2018/646": { title: "Prawo przedsiębiorców", status: null, textSource: "html", articleCount: 2, fetchedAt: "x", lastError: null, currentEli: "DU/2025/221", amendmentsAfter: [{ eli: "DU/2024/236", title: null, promulgation: null }] },
      // An older file with another text: not a copy.
      "DU/2019/10": { title: "Inny", status: null, textSource: "html", articleCount: 2, fetchedAt: "x", lastError: null, currentEli: "DU/2023/5" }
    }
  }));
  const corpus = tmp("lex-dedup-corpus-");
  const core = new CoreLawIndex(coreDir, (async () => { throw new Error("offline"); }) as never);
  core.load(corpus, null);

  const officialDir = tmp("lex-dedup-official-");
  const official = new OfficialTextStore(officialDir);
  const text = (key: string, fetchedAt: string, sha256: string) => fs.writeFileSync(path.join(officialDir, `${key}.json`), JSON.stringify({ key, name: `Kodeks ${key}`, issuer: "NRA", url: "u", version: "v", unit: "§", fetchedAt, checkedAt: fetchedAt, sha256, units: {}, text: ACT }));
  text("KEA", "2026-05-01T00:00:00Z", "s1");
  text("KEA_stary", "2026-01-01T00:00:00Z", "s1");

  const repository = new CaseLawRepository(tmp("lex-dedup-repo-"));
  repository.setLibraryEnabled(true);
  repository.put({ cardUrl: "https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=A1", signature: "II CSKP 1/26", text: RULING }, "sprawa-1");
  const service = new LawDedupService({ coreLaw: () => core, officialTexts: () => official, repository: () => repository, sourceKeys: () => new Set(["KEA"]) });
  return { service, core, coreDir, official, repository };
}

async function lawInspected(service: LawDedupService) {
  service.start();
  for (let i = 0; i < 200 && service.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  return service.status().report!;
}

describe("deduplikacja aktów prawnych", () => {
  it("oryginał (tekst podawany, źródło, biblioteka) zostaje; kopie są usuwane po ponownym sprawdzeniu", async () => {
    const { service, coreDir, official, repository } = lawFixture();
    const report = await lawInspected(service);
    expect(report.groups.map((group) => [group.kind, group.original.ref, group.copies.map((copy) => copy.ref)])).toEqual([
      ["CORE_LAW", "core:DU/2025/221", ["core:DU/2018/646"]],
      ["OFFICIAL_TEXT", "official:KEA", ["official:KEA_stary"]],
      ["CASE_LAW_CACHE", "library:https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=A1", ["cache:https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=A1"]]
    ]);
    const card = "https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=A1";
    const result = service.apply({ reportId: report.reportId, refs: ["core:DU/2025/221", "core:DU/2018/646", "official:KEA", "official:KEA_stary", `cache:${card}`, "core:DU/2024/236"] });
    expect(result.results.map((item) => item.status)).toEqual(["ORIGINAL_PROTECTED", "REMOVED", "ORIGINAL_PROTECTED", "REMOVED", "REMOVED", "NOT_IN_REPORT"]);
    expect(fs.existsSync(path.join(coreDir, "DU_2018_646.json"))).toBe(false);
    for (const kept of ["DU_2025_221.json", "DU_2024_236.json", "DU_2019_10.json", "DU_2023_5.json"]) expect(fs.existsSync(path.join(coreDir, kept))).toBe(true);
    expect(official.get("KEA")).not.toBeNull();
    expect(official.get("KEA_stary")).toBeNull();
    expect(repository.library.get(card)).not.toBeNull();
    expect(repository.downloaded.get(card)).toBeNull();
    // The copy kept in the case is never touched.
    expect(repository.forCase("sprawa-1")?.get(card)).not.toBeNull();
  });

  it("odrzuca nieaktualny raport i kopię, której oryginał zniknął; przy pobieraniu kopii prawa odpowiada BUSY", async () => {
    const { service, core, coreDir, repository } = lawFixture();
    const report = await lawInspected(service);
    expect(() => service.apply({ reportId: "dl_inny", refs: ["core:DU/2018/646"] })).toThrow("LAW_DEDUP_REPORT_STALE");
    const refreshing = vi.spyOn(core, "isRefreshing").mockReturnValue(true);
    expect(() => service.apply({ reportId: report.reportId, refs: ["core:DU/2018/646"] })).toThrow("LAW_DEDUP_BUSY");
    refreshing.mockRestore();
    fs.rmSync(path.join(coreDir, "DU_2025_221.json"));
    repository.setLibraryEnabled(false);
    const card = "https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=A1";
    expect(service.apply({ reportId: report.reportId, refs: ["core:DU/2018/646", `cache:${card}`] }).results.map((item) => item.status)).toEqual(["ORIGINAL_MISSING", "ORIGINAL_MISSING"]);
    expect(fs.existsSync(path.join(coreDir, "DU_2018_646.json"))).toBe(true);
    expect(repository.downloaded.get(card)).not.toBeNull();
  });
});

describe("trasy deduplikacji", () => {
  it("tylko administrator", async () => {
    const authService = {
      authenticateAuthorization(header: string | undefined) {
        if (header === "Bearer admin") return { user: { userId: "admin", appRole: "ADMIN" } };
        if (header === "Bearer user") return { user: { userId: "user_1", appRole: "USER" } };
        throw new AuthError("AUTHENTICATION_REQUIRED", 401);
      }
    };
    const { service: caseLaw, db, index } = fixture();
    const { service: law } = lawFixture();
    const app = express();
    app.use(express.json());
    registerDedupRoutes(app, { authService: authService as never, caseLaw, law });
    for (const route of ["/api/admin/dedup/case-law", "/api/admin/dedup/law"]) {
      expect((await request(app).get(route).set("Authorization", "Bearer user")).status).toBe(403);
      expect((await request(app).post(`${route}/inspect`).set("Authorization", "Bearer user")).status).toBe(403);
      expect((await request(app).post(`${route}/inspect`)).status).toBe(401);
    }
    expect((await request(app).post("/api/admin/dedup/case-law/inspect").set("Authorization", "Bearer admin")).status).toBe(202);
    for (let i = 0; i < 200 && caseLaw.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    const stale = await request(app).post("/api/admin/dedup/case-law/apply").set("Authorization", "Bearer admin").send({ reportId: "dd_x", ids: ["SP:kopia"] });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: "CASE_LAW_DEDUP_REPORT_STALE" });
    expect((await request(app).post("/api/admin/dedup/law/inspect").set("Authorization", "Bearer admin")).status).toBe(202);
    for (let i = 0; i < 200 && law.status().job; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    const applied = await request(app).post("/api/admin/dedup/law/apply").set("Authorization", "Bearer admin").send({ reportId: law.status().report!.reportId, refs: ["official:KEA_stary"] });
    expect(applied.body.results).toEqual([{ ref: "official:KEA_stary", status: "REMOVED" }]);
    expect((await request(app).get("/api/dedup/documents").set("Authorization", "Bearer user")).status).toBe(404);
    db.close();
    index.close();
  });
});
