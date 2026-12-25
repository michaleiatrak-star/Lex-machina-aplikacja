import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { SemanticIndex, type Embedder } from "../src/case-law-semantic.js";

// A stand-in model: one dimension per topic, so "dawność" and "przedawnienie" share a meaning.
const TOPICS: Array<RegExp> = [/przedawn|dawnoś|upływ czasu/iu, /budow|pozwoleni/iu, /alimen/iu];
const fake: Embedder = {
  async embed(texts) {
    return texts.map((text) => {
      const vector = new Float32Array(384);
      TOPICS.forEach((topic, index) => {
        if (topic.test(text)) vector[index] = 1;
      });
      vector[383] = 0.01;
      const norm = Math.hypot(...vector);
      return vector.map((value) => value / norm);
    });
  },
  close() {}
};

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-semantic-"));
  const db = new CaseLawDatabase(dir);
  const card = (id: string, signature: string) => ({ source: "SN" as const, sourceId: id, court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: [signature], date: "2020-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: `https://www.sn.pl/${id}`, modified: null });
  db.upsert(card("1", "I CSK 1/20"), "Dawność roszczeń majątkowych biegnie od dnia wymagalności.", []);
  db.upsert(card("2", "I CSK 2/20"), "Pozwolenie na budowę wydaje starosta.", []);
  db.upsert(card("3", "I CSK 3/20"), "Przedawnienie roszczenia o zapłatę ceny sprzedaży.", []);
  return { dir, db };
}

describe("search by meaning fused with search by words", () => {
  it("indexes the documents and finds one without the query's words", async () => {
    const { dir, db } = setup();
    const index = new SemanticIndex(dir, fake);
    expect(await index.indexNext(db)).toBe(3);
    expect(await index.indexNext(db)).toBe(0);
    const ids = await index.search("przedawnienie", 2);
    expect(ids.sort()).toEqual(["SN:1", "SN:3"]);
    // Words alone: only the ruling that says "przedawnienie".
    expect(db.search("przedawnienie", 5).map((card) => card.signatures[0])).toEqual(["I CSK 3/20"]);
    // Fused: the word hit first (both lists), then the one found by meaning; nothing unrelated.
    expect(db.searchHybrid("przedawnienie", 5, ids).map((card) => card.signatures[0])).toEqual(["I CSK 3/20", "I CSK 1/20"]);
    index.close();
    db.close();
  });

  it("a walk over documents already indexed lets the runtime answer in between (login after the start, 2026-12-25)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-semantic-"));
    const index = new SemanticIndex(dir, fake);
    const source = {
      *passages() {
        for (let item = 0; item < 500; item += 1) {
          const until = performance.now() + 2;
          while (performance.now() < until);
          yield { id: `SN:${String(item).padStart(4, "0")}`, passage: "starosta" };
        }
      }
    };
    await index.indexNext(source, 1_000);
    let answers = 0;
    const timer = setInterval(() => (answers += 1), 5);
    expect(await index.indexNext(source, 1_000)).toBe(0);
    clearInterval(timer);
    // A second of reading in one go would answer nothing.
    expect(answers).toBeGreaterThan(10);
    index.close();
  });

  it("without the search by meaning it is the search by words", () => {
    const { db } = setup();
    expect(db.searchHybrid("starosta", 5).map((card) => card.signatures[0])).toEqual(["I CSK 2/20"]);
    db.close();
  });

  it("cuts passages by code points and skips a document the model rejects", async () => {
    const { dir, db } = setup();
    const card = { source: "SN" as const, sourceId: "4", court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: ["I CSK 4/20"], date: "2020-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://www.sn.pl/4", modified: null };
    db.upsert(card, "\u{1F600}".repeat(3000), []);
    for (const item of db.passages()) expect(item.passage).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
    const picky: Embedder = {
      async embed(texts, kind) {
        if (texts.some((text) => text.includes("\u{1F600}"))) throw new Error("SEMANTIC_EMBED_FAILED:TypeError");
        return fake.embed(texts, kind);
      },
      close() {}
    };
    const index = new SemanticIndex(dir, picky);
    expect(await index.indexNext(db)).toBe(4);
    expect(index.skipped).toBe(1);
    expect(index.count()).toBe(3);
    // The rejected document does not keep the finished index walking every 20 s.
    expect(await index.indexNext(db)).toBe(1);
    expect(await index.indexNext({ count: () => db.count(), passages: () => { throw new Error("walked again"); } })).toBe(0);
    index.close();
    db.close();
  });

  // User 2026-12-03 ("czy RAG działa w czacie"): a finished index walked the whole database every
  // 20 s, and every portion of 32 new vectors made the next query reload the whole table.
  it("does not walk a finished index again until the database grows", async () => {
    const { dir, db } = setup();
    const index = new SemanticIndex(dir, fake);
    expect(await index.indexNext(db)).toBe(3);
    expect(await index.indexNext(db)).toBe(0);
    let walks = 0;
    const counted = { count: () => db.count(), passages: (after?: string) => { walks += 1; return db.passages(after); } };
    expect(await index.indexNext(counted)).toBe(0);
    expect(walks).toBe(0);
    db.upsert({ source: "SN", sourceId: "5", court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: ["I CSK 5/20"], date: "2020-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://www.sn.pl/5", modified: null }, "Alimenty na dziecko.", []);
    expect(await index.indexNext(counted)).toBe(1);
    expect(walks).toBe(1);
    index.close();
    db.close();
  });

  it("keeps the loaded vectors while indexing and scores them in int8 like float32", async () => {
    const { dir, db } = setup();
    const index = new SemanticIndex(dir, fake);
    await index.indexNext(db);
    expect((await index.search("przedawnienie", 5)).sort()).toEqual(["SN:1", "SN:3"]);
    db.upsert({ source: "SN", sourceId: "6", court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: ["I CSK 6/20"], date: "2020-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://www.sn.pl/6", modified: null }, "Upływ czasu niweczy roszczenie.", []);
    await index.indexNext(db);
    // Within the refresh interval the search keeps the vectors already loaded (no full reload).
    expect((await index.search("przedawnienie", 5)).sort()).toEqual(["SN:1", "SN:3"]);
    index.close();
    db.close();
  });
});

describe("semantic index scope (user 2026-12-14: base RAG, not vectors of every document)", () => {
  it("fills the facts of an older database in portions (counts, courts, list, base scope) and keeps the list on every write (user 2026-12-15: 10060 on reset)", async () => {
    const { dir, db } = setup();
    const common = { courtType: "COMMON", division: null, date: "2021-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null };
    for (let i = 0; i < 5; i += 1) db.upsert({ ...common, source: "CBOSA" as const, sourceId: `nsa${i}`, court: "Naczelny Sąd Administracyjny", signatures: [`II OSK ${i}/21`] }, "Pozwolenie na budowę.", []);
    db.upsert({ ...common, source: "CBOSA" as const, sourceId: "wsa1", court: "Wojewódzki Sąd Administracyjny w Opolu", signatures: ["II SA/Op 1/21"] }, "Pozwolenie na budowę domu.", []);
    db.close();
    // As a database made before the list: documents, no list, no mark.
    const raw = new DatabaseSync(path.join(dir, "case-law-orzeczenia.sqlite"));
    raw.exec("DELETE FROM doc_facts; DELETE FROM case_law_meta;");
    raw.close();
    const old = new CaseLawDatabase(dir);
    expect(old.factsReady()).toBe(false);
    // The old reads stand in meanwhile.
    expect(old.courts("CBOSA").map((row) => row.documents).sort()).toEqual([1, 5]);
    const rounds: number[] = [];
    while (old.backfillFacts(3)) rounds.push(old.semanticCount("BASE"));
    expect(rounds.length).toBeGreaterThan(1);
    expect(old.factsReady()).toBe(true);
    expect(old.courts("CBOSA")).toEqual([{ court: "Naczelny Sąd Administracyjny", documents: 5 }, { court: "Wojewódzki Sąd Administracyjny w Opolu", documents: 1 }]);
    expect(old.list("CBOSA", "Naczelny Sąd Administracyjny", 0, 2)).toMatchObject({ total: 5 });
    expect(old.list("CBOSA", null, 0, 10).cards).toHaveLength(6);
    expect(old.count("CBOSA")).toBe(6);
    expect(old.documentCounts()).toEqual({ CBOSA: 6, SN: 3 });
    // 3 SN + 5 NSA; the WSA ruling is not in the base scope.
    expect(old.semanticCount("BASE")).toBe(8);
    expect(old.semanticCount("FULL")).toBe(9);
    expect([...old.passages("", "BASE")].map((item) => item.id)).not.toContain("CBOSA:wsa1");
    // Kept on writes: a ruling moved out of NSA, a removed one, a reset source.
    old.upsert({ ...common, source: "CBOSA" as const, sourceId: "nsa0", court: "Wojewódzki Sąd Administracyjny w Opolu", signatures: ["II SA/Op 9/21"] }, "Inny sąd.", []);
    expect(old.semanticBaseIds().has("CBOSA:nsa0")).toBe(false);
    old.removeDocument("CBOSA:nsa1");
    expect(old.semanticCount("BASE")).toBe(6);
    old.resetSource("SN");
    expect(old.semanticCount("BASE")).toBe(3);
    old.close();
  });

  it("BASE indexes SN, TK and NSA only; switching from FULL drops the rest", async () => {
    const { dir, db } = setup();
    const common = { courtType: "COMMON", division: null, date: "2021-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null };
    db.upsert({ ...common, source: "SP" as const, sourceId: "sp1", court: "Sąd Rejonowy w Opolu", signatures: ["I C 1/21"] }, "Przedawnienie roszczenia z umowy sprzedaży.", []);
    db.upsert({ ...common, source: "CBOSA" as const, sourceId: "nsa1", court: "Naczelny Sąd Administracyjny", signatures: ["II OSK 1/21"] }, "Pozwolenie na budowę i jego wygaśnięcie.", []);
    db.upsert({ ...common, source: "CBOSA" as const, sourceId: "wsa1", court: "Wojewódzki Sąd Administracyjny w Opolu", signatures: ["II SA/Op 1/21"] }, "Pozwolenie na budowę domu.", []);
    expect(db.semanticCount("BASE")).toBe(4);
    expect(db.semanticCount("FULL")).toBe(6);

    const base = new SemanticIndex(dir, fake);
    expect(base.scope()).toBe("BASE");
    await base.indexNext(db, 100);
    expect(base.count()).toBe(4);

    base.setScope("FULL");
    await base.indexNext(db, 100);
    expect(base.count()).toBe(6);
    const ids = db.semanticBaseIds();
    expect(base.setScope("BASE", (id) => ids.has(id))).toBe(2);
    expect(base.count()).toBe(4);
    const found = await base.search("budowa", 5);
    expect(found).toContain("CBOSA:nsa1");
    expect(found).not.toContain("CBOSA:wsa1");
    base.close();
    db.close();
  });
});
