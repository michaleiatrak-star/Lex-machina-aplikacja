import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { annotateCassation, cassationFindings, classifyCassation, operativePart } from "../src/case-law-cassation.js";
import { CaseLawDatabase } from "../src/case-law-db.js";

// The standard form of an NSA judgment in CBOSA (fixture: CBOSA is not reachable from the test machine).
const nsaText = (signature: string, decision: string) =>
  `Sygn. akt II OSK 1/24 WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ Dnia 5 marca 2025 r. Naczelny Sąd Administracyjny w składzie: ... po rozpoznaniu w dniu 5 marca 2025 r. na posiedzeniu niejawnym w Izbie Ogólnoadministracyjnej skargi kasacyjnej Wojewody od wyroku Wojewódzkiego Sądu Administracyjnego w Warszawie z dnia 12 maja 2023 r. sygn. akt ${signature} w sprawie ze skargi A. na decyzję Wojewody w przedmiocie pozwolenia na budowę ${decision} Uzasadnienie Wyrokiem z dnia 12 maja 2023 r. sąd pierwszej instancji uchylił decyzję.`;

function db() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-cassation-"));
  const database = new CaseLawDatabase(dir);
  const card = (id: string, signature: string, date: string) => ({ source: "CBOSA" as const, sourceId: id, court: "Naczelny Sąd Administracyjny", courtType: "ADMINISTRATIVE", division: null, signatures: [signature], date, kind: "Wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: `https://orzeczenia.nsa.gov.pl/doc/${id}`, modified: null });
  database.upsert(card("A1", "II OSK 1/24", "2025-03-05"), nsaText("IV SA/Wa 2145/22", "1. uchyla zaskarżony wyrok i przekazuje sprawę do ponownego rozpoznania Wojewódzkiemu Sądowi Administracyjnemu w Warszawie; 2. zasądza ..."), []);
  database.upsert(card("A2", "II OSK 2/24", "2025-04-01"), nsaText("VII SA/Wa 10/23", "oddala skargę kasacyjną."), []);
  // Cites the WSA judgment only as another ruling, not as the judgment under appeal.
  database.upsert(card("A3", "I OSK 3/24", "2025-05-01"), "Sygn. akt I OSK 3/24 WYROK ... oddala skargę kasacyjną. Uzasadnienie ... podobnie Wojewódzki Sąd Administracyjny w wyroku, który zapadł w sprawie VIII SA/Wa 5/22, uznał ...", []);
  return database;
}

describe("whether NSA set aside a WSA judgment", () => {
  it("reads the outcome from the NSA operative part", () => {
    expect(classifyCassation("uchyla zaskarżony wyrok i przekazuje sprawę do ponownego rozpoznania")).toBe("UCHYLONY");
    expect(classifyCassation("1. uchyla zaskarżony wyrok i zaskarżoną decyzję")).toBe("UCHYLONY");
    expect(classifyCassation("oddala skargę kasacyjną")).toBe("UTRZYMANY");
    // An order's infinitives and two complaints (CBOSA, 3000 NSA rulings: ~400 left undetermined before).
    expect(classifyCassation("postanawia: 1. oddalić skargę kasacyjną; 2. zasądzić")).toBe("UTRZYMANY");
    expect(classifyCassation("oddala obie skargi kasacyjne")).toBe("UTRZYMANY");
    expect(classifyCassation("postanawia uchylić zaskarżone postanowienie i przekazać sprawę")).toBe("UCHYLONY");
    expect(classifyCassation("uchyla zaskarżany wyrok")).toBe("UCHYLONY");
    expect(classifyCassation("postanawia umorzyć postępowanie kasacyjne")).toBe("UMORZONE");
    expect(classifyCassation("postanawia podjąć zawieszone postępowanie")).toBe("NIEUSTALONY");
    expect(classifyCassation("postanawia: odrzucić skargę kasacyjną")).toBe("NIEUSTALONY");
    expect(classifyCassation("odrzuca skargę kasacyjną")).toBe("SKARGA_ODRZUCONA");
    expect(operativePart(nsaText("IV SA/Wa 1/22", "oddala skargę kasacyjną."))).not.toContain("sąd pierwszej instancji uchylił");
  });

  it("finds the NSA judgment that names the WSA judgment under appeal", () => {
    const database = db();
    expect(cassationFindings(database, "IV SA/Wa 2145/22")).toMatchObject([{ outcome: "UCHYLONY", nsaSignature: "II OSK 1/24", nsaDate: "2025-03-05" }]);
    expect(cassationFindings(database, "VII SA/Wa 10/23")).toMatchObject([{ outcome: "UTRZYMANY" }]);
    // A mere citation is not a cassation of that judgment.
    expect(cassationFindings(database, "VIII SA/Wa 5/22")).toEqual([]);
    database.close();
  });

  it("annotates a case-law tool result naming the WSA judgment", () => {
    const database = db();
    const out = JSON.parse(annotateCassation(JSON.stringify({ status: "FOUND", result: { identyfikator: "IV SA/Wa 2145/22" } }), database));
    expect(out.kasacjaNSA[0]).toMatchObject({ wsaSignature: "IV SA/Wa 2145/22", outcome: "UCHYLONY", nsaSignature: "II OSK 1/24" });
    expect(out.kasacjaNSA[0].uwaga).toContain("UCHYLIŁ");
    // Nothing known: the result is left as it was.
    const plain = JSON.stringify({ status: "FOUND", result: { identyfikator: "III SA/Kr 9/21" } });
    expect(annotateCassation(plain, database)).toBe(plain);
    database.close();
  });
});
