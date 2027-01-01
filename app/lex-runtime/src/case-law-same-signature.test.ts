import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CaseLawDatabase, setSharedCaseLawDatabase } from "./case-law-db.js";
import { caseTextPortion } from "./case-law-texts.js";

// "I ACa 1163/17" is a ruling of Kraków and another of Poznań: the report read the record of the first, which held its
// header alone, and said the ruling could not be confirmed (live court analysis 2027-01-01).
const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-same-")));
const add = (id: string, court: string, text: string) =>
  db.upsert({ source: "SP", sourceId: id, court, courtType: "COMMON", division: null, signatures: ["I ACa 901/17"], date: "2018-04-06", kind: "Wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: `https://orzeczenia.ms.gov.pl/details/$N/${id}`, modified: null }, text, []);
add("k", "Sąd Apelacyjny w Krakowie", "Nagłówek orzeczenia z Krakowa. ".repeat(10));
add("p", "Sąd Apelacyjny w Poznaniu", "Kara umowna należy się za opóźnienie. ".repeat(100));
setSharedCaseLawDatabase(db);
afterAll(() => setSharedCaseLawDatabase(null));
const read = (court?: string) => JSON.parse(caseTextPortion("I ACa 901/17", 0, court)) as Record<string, any>;

describe("one signature of two courts", () => {
  it("reads the ruling that has a text and names the other court", () => {
    expect(read()).toMatchObject({ status: "OK", court: "Sąd Apelacyjny w Poznaniu", sameSignatureElsewhere: [{ court: "Sąd Apelacyjny w Krakowie" }] });
  });

  it("reads the court asked for, in any case form, and says when it has none", () => {
    expect(read("Sądu Apelacyjnego w Krakowie").court).toBe("Sąd Apelacyjny w Krakowie");
    expect(read("Sąd Apelacyjny w Gdańsku")).toMatchObject({ status: "NOT_HELD", sameSignatureElsewhere: [{}, {}] });
  });
});
