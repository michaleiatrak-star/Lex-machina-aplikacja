import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { CaseLawDatabase, type CaseLawCard } from "../src/case-law-db.js";

const dirs: string[] = [];
const fresh = () => { const dir = mkdtempSync(join(tmpdir(), "chg-")); dirs.push(dir); return dir; };
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const card = (n: number) => ({
  source: "CBOSA", sourceId: `c-${n}`, signatures: [`II FSK ${n}/20`], date: `2021-0${n}-01`, court: "Naczelny Sąd Administracyjny", courtType: "", division: null, kind: "wyrok",
  url: `https://example.invalid/${n}`, judges: [], keywords: [], legalBases: [], summary: null, modified: null
}) as unknown as Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">;

describe("provision index: amended and repealed", () => {
  it("filters by change and counts it in the line", () => {
    const db = new CaseLawDatabase(fresh());
    db.upsert(card(1), "UZASADNIENIE\nNaczelny Sąd Administracyjny zważył, co następuje. Art. 9a ust. 7 u.p.d.o.p. został uchylony z dniem 1 stycznia 2019 r.", []);
    db.upsert(card(2), "UZASADNIENIE\nNaczelny Sąd Administracyjny zważył, co następuje. Zastosowanie ma art. 9a ust. 7 u.p.d.o.p. w brzmieniu obowiązującym do 31 grudnia 2018 r.", []);
    db.upsert(card(3), "UZASADNIENIE\nNaczelny Sąd Administracyjny zważył, co następuje. Organ zastosował art. 9a ust. 7 u.p.d.o.p.", []);
    expect(db.byProvision("9a ust 7 ", { changes: ["repealed"] }).map((row) => row.card.signatures[0])).toEqual(["II FSK 1/20"]);
    expect(db.byProvision("9a ust 7 ", { changes: ["amended"] }).map((row) => row.card.signatures[0])).toEqual(["II FSK 2/20"]);
    expect(db.provisionLine("9a ust 7 ").byChange).toEqual({ repealed: 1, amended: 1 });
    db.close();
  });

  it("migrates an index built before and indexes it again", () => {
    const dir = fresh();
    const old = new DatabaseSync(join(dir, "case-law.sqlite"));
    old.exec(`CREATE TABLE provisions (id TEXT NOT NULL, key TEXT NOT NULL, act TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, own INTEGER NOT NULL, PRIMARY KEY (key, act, id)) WITHOUT ROWID;
      CREATE TABLE provisions_done (id TEXT PRIMARY KEY) WITHOUT ROWID; INSERT INTO provisions_done (id) VALUES ('CBOSA:old');`);
    old.close();
    const db = new CaseLawDatabase(dir);
    db.upsert(card(1), "UZASADNIENIE\nArt. 9a ust. 7 u.p.d.o.p. został uchylony z dniem 1 stycznia 2019 r.", []);
    expect(db.byProvision("9a ust 7 ", { changes: ["repealed"] })).toHaveLength(1);
    expect(db.provisionsIndexed()).toBe(true);
    db.close();
    const again = new DatabaseSync(join(dir, "case-law.sqlite"));
    expect((again.prepare("SELECT COUNT(*) AS n FROM provisions_done WHERE id = 'CBOSA:old'").get() as { n: number }).n).toBe(0);
    again.close();
  });
});
