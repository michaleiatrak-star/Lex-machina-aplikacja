import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { canonExamples, canonRulings, CANON_TOPICS, citationCounts, citedIn, thesisOf } from "../src/bielik-case-law-canon.js";
import { exampleKind } from "../src/bielik-learned.js";

function library() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-canon-"));
  const db = new DatabaseSync(path.join(dir, "case-law.sqlite"));
  db.exec(`CREATE TABLE documents (id TEXT PRIMARY KEY, source TEXT, card TEXT NOT NULL, text TEXT);
    CREATE TABLE signatures (signature TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (signature, id));
    CREATE TABLE links (id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT, PRIMARY KEY (id, kind, target));`);
  const add = (id: string, court: string, signature: string, kind: string, summary: string | null, text: string | null = null) => {
    db.prepare("INSERT INTO documents VALUES (?, 'X', ?, ?)").run(id, JSON.stringify({ court, signatures: [signature], date: "2020-01-15", kind, summary }), text);
    db.prepare("INSERT INTO signatures VALUES (?, ?)").run(signature.toUpperCase(), id);
  };
  const thesis = (n: number) => `Teza ${n}: roszczenie o zapłatę wynagrodzenia przedawnia się z upływem lat trzech, a bieg terminu rozpoczyna się od dnia wymagalności.`;
  add("often", "Sąd Apelacyjny w Warszawie", "I ACa 100/19", "wyrok", thesis(1));
  add("rare", "Sąd Okręgowy w Krakowie", "II C 5/19", "wyrok", thesis(2));
  add("czp", "Sąd Najwyższy", "III CZP 12/20", "uchwała", null, "UCHWAŁA Sąd Najwyższy w składzie ... podjął uchwałę: Termin przedawnienia roszczenia o zwrot nienależnego świadczenia wynosi sześć lat i biegnie od dnia wezwania do zwrotu. UZASADNIENIE Sąd Okręgowy ...");
  add("ops", "Naczelny Sąd Administracyjny", "I OPS 3/21", "uchwała", thesis(4));
  add("nothesis", "Sąd Rejonowy", "I C 9/19", "wyrok", null);
  for (let n = 0; n < 7; n += 1) db.prepare("INSERT INTO links VALUES (?, 'CITES_CASE', 'I ACA 100/19', NULL)").run(`c${n}`);
  for (let n = 0; n < 2; n += 1) db.prepare("INSERT INTO links VALUES (?, 'CITES_CASE', 'II C 5/19', NULL)").run(`c${n}`);
  for (let n = 0; n < 5; n += 1) db.prepare("INSERT INTO links VALUES (?, 'CITES_CASE', 'I C 9/19', NULL)").run(`c${n}`);
  db.close();
  return dir;
}

describe("The canon of rulings learned for good", () => {
  it("takes resolutions of SN/NSA and rulings cited at least 3 times; skips the rarely cited and those without a thesis", () => {
    const canon = canonRulings(library());
    expect(canon.map((item) => item.id).sort()).toEqual(["czp", "often", "ops"]);
    const czp = canon.find((item) => item.id === "czp")!;
    expect(czp.thesis).toMatch(/^Termin przedawnienia roszczenia o zwrot/u);
    expect(czp.why).toBe("uchwała Sądu Najwyższego");
    expect(canon[2]!.why).toBe("cytowane w 7 orzeczeniach z biblioteki");
    expect(canonRulings(library(), 2).map((item) => item.id)).not.toContain("often");
  });

  it("two examples per ruling, with the source and the caution; NSA as a CBOSA copy", () => {
    const examples = [...canonExamples(canonRulings(library()))];
    expect(examples).toHaveLength(6);
    expect(examples.every(([key]) => exampleKind(key) === "canon")).toBe(true);
    const nsa = examples.find(([key]) => key === "canon:ops")![1].messages[2]!.content;
    expect(nsa).toContain("sygn. I OPS 3/21");
    expect(nsa).toContain("lokalnej bazy orzeczeń sądów administracyjnych");
    const czp = examples.find(([key]) => key === "canon:czp#teza")![1];
    expect(czp.messages[1]!.content).toMatch(/^Które orzeczenie przyjęło, że termin przedawnienia/u);
    expect(czp.messages[2]!.content).toContain("Sąd Najwyższy z 2020-01-15, sygn. III CZP 12/20");
  });

  it("counts citations in the texts (the copies carry no links) and ranks by them", async () => {
    const dir = library();
    const db = new DatabaseSync(path.join(dir, "case-law.sqlite"));
    for (let n = 0; n < 4; n += 1) db.prepare("INSERT INTO documents VALUES (?, 'HF', ?, ?)").run(`t${n}`, JSON.stringify({ court: "Sąd Rejonowy", signatures: [`I C ${n + 50}/21`] }), `Jak przyjął Sąd Okręgowy w wyroku z dnia 1 marca 2019 r., II C 5/19, oraz Dz. U. Nr 12/2019 i sprawa I C ${n + 50}/21.`);
    db.close();
    const cache = path.join(dir, "cache", "citations.sqlite");
    await citationCounts(dir, cache);
    await citationCounts(dir, cache); // the second build reads nothing again
    const counts = new DatabaseSync(cache, { readOnly: true });
    expect(counts.prepare("SELECT n FROM cited WHERE target = 'II C 5/19'").get()).toEqual({ n: 4 });
    expect(counts.prepare("SELECT COUNT(*) AS n FROM cited WHERE target LIKE 'NR%' OR target LIKE 'I C 5_/21'").get()).toEqual({ n: 0 });
    counts.close();
    const canon = canonRulings(dir, 10, cache);
    expect(canon.find((item) => item.id === "rare")?.citedBy).toBe(4);
    expect(citedIn("sygn. akt III CZP 12/20 oraz V CSK 1/2019; art. 12/3", [])).toEqual(new Set(["III CZP 12/20", "V CSK 1/2019"]));
  });

  it("thesis: the summary, else the operative part of a resolution", () => {
    expect(thesisOf({ summary: null }, null)).toBeNull();
    expect(thesisOf({ summary: null }, "Sąd orzeka: " + "x".repeat(70) + " UZASADNIENIE y")).toBe("x".repeat(70));
  });
  it("adds the rulings of matters of great weight (Swiss franc loans and others) found in the library, resolutions first", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-canon-topic-"));
    const db = new DatabaseSync(path.join(dir, "case-law.sqlite"));
    db.exec(`CREATE TABLE documents (id TEXT PRIMARY KEY, source TEXT, card TEXT NOT NULL, text TEXT);
      CREATE TABLE signatures (signature TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (signature, id));
      CREATE TABLE links (id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT, PRIMARY KEY (id, kind, target));
      CREATE VIRTUAL TABLE documents_fts USING fts5(id UNINDEXED, signatures, keywords, summary, text, tokenize = "unicode61 remove_diacritics 2");`);
    const add = (id: string, court: string, signature: string, kind: string, keywords: string[], summary: string, date: string) => {
      db.prepare("INSERT INTO documents VALUES (?, 'X', ?, NULL)").run(id, JSON.stringify({ court, signatures: [signature], date, kind, keywords, summary }));
      db.prepare("INSERT INTO signatures VALUES (?, ?)").run(signature, id);
      db.prepare("INSERT INTO documents_fts (id, signatures, keywords, summary, text) VALUES (?, ?, ?, ?, '')").run(id, signature, keywords.join(" "), summary);
    };
    add("chf1", "Sąd Apelacyjny w Warszawie", "I ACa 7/23", "wyrok", ["kredyt indeksowany"], "Klauzula indeksacyjna do franka szwajcarskiego w umowie kredytu nie wiąże konsumenta, a umowa bez niej nie może być wykonywana.", "2023-04-01");
    add("chf2", "Sąd Najwyższy", "III CZP 99/23", "uchwała", ["kredyt"], "Bank może żądać zwrotu kwoty kredytu we frankach CHF wypłaconej konsumentowi po upadku umowy, a przedawnienie biegnie od jej upadku.", "2022-01-01");
    add("other", "Sąd Okręgowy w Łodzi", "II C 1/23", "wyrok", ["najem"], "Wynajmujący może żądać zapłaty czynszu za okres, w którym najemca korzystał z lokalu bez umowy w sposób niezgodny z przeznaczeniem.", "2023-01-01");
    add("text-only", "Sąd Rejonowy w Lublinie", "I C 3/23", "wyrok", ["odsetki"], "Odsetki za opóźnienie należą się od dnia wymagalności roszczenia, gdy dłużnik nie spełnił świadczenia w terminie wyznaczonym w wezwaniu.", "2023-02-01");
    db.prepare("UPDATE documents_fts SET text = 'frank CHF' WHERE id = 'text-only'").run();
    db.close();
    // Without the general canon the matter's rulings rank resolutions first.
    const franc = canonRulings(dir, 0, null, 5).filter((item) => item.why.includes(CANON_TOPICS[0]!.name));
    expect(franc.map((item) => item.id)).toEqual(["chf2", "chf1"]);
    expect(franc[0]!.why).toContain("uchwała Sądu Najwyższego");
    // With it, the resolution is already in the canon and not learned twice.
    const canon = canonRulings(dir, 1, null, 5);
    expect(canon.map((item) => item.id).sort()).toEqual(["chf1", "chf2"]);
    expect(canon.map((item) => item.id)).not.toContain("other");
    // A word in the full text alone does not make a ruling about the matter.
    expect(canon.map((item) => item.id)).not.toContain("text-only");
    expect(CANON_TOPICS.map((topic) => topic.name)).toEqual(expect.arrayContaining(["alimenty", "spadki i dziedziczenie", "zachowek", "rozwody, separacja i władza rodzicielska"]));
    expect(canonRulings(dir, 1, null, 0).every((item) => !item.why.startsWith("ważna sprawa"))).toBe(true);
  });
});
