import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { actOfPublication, basisIndexEntries, expandBasis, publicationKey } from "../src/case-law-selection.js";

const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-basis-")));
const card = (source: "CBOSA" | "SP", sourceId: string, legalBases: string[]) => ({
  source, sourceId, court: source === "CBOSA" ? "NSA" : "Sąd Okręgowy w Poznaniu", courtType: "X", division: null, signatures: [`S ${sourceId}`], date: "2024-01-01",
  kind: "wyrok", judges: [], keywords: [], legalBases, summary: null, url: null, modified: null
});

describe("links from the bases' own metadata (user 2026-12-09)", () => {
  it("lists of articles, units and letters", () => {
    expect(expandBasis("art. 141 par 4, 145 par 1 pkt 1 lit c i a")).toBe("art. 141 § 4, art. 145 § 1 pkt 1 lit. c, art. 145 § 1 pkt 1 lit. a");
    expect(expandBasis("art. 444 par. 1 i 2 kc")).toBe("art. 444 § 1, art. 444 § 2 kc");
    expect(expandBasis("art. 210 - 212 kc")).toBe("art. 210, art. 212 kc");
    expect(publicationKey("Dz.U. 2002 nr 153 poz 1270 art. 58")).toBe("dz.u. 2002 poz. 1270");
  });

  it("SP bases: the act named in the basis", () => {
    const entries = basisIndexEntries(["art. 43 kro", "art. 444 par. 1 i 2 kc", "art 70 ustawy z dn. 17.12. 1998r. o emeryturach i rentach z FUS"], null);
    expect(entries.map((entry) => `${entry.key}|${entry.act}`)).toEqual(["43 |kro", "444 par 1 |kc", "444 par 2 |kc", expect.stringMatching(/^70 \|ustawa o emer/u)]);
    expect(entries.every((entry) => entry.own && entry.kind === "applies")).toBe(true);
  });

  it("CBOSA bases: the publication is the act the ruling's text names with it, else an ELI-checked code", () => {
    const text = "Sąd zważył, że stosownie do ustawy z dnia 14 czerwca 1960 r. Kodeks postępowania administracyjnego (Dz. U. z 2018 r. poz. 2096) organ...";
    expect(actOfPublication(text, "2018", "2096")).toBe("kpa");
    expect(basisIndexEntries(["Dz.U. 2018 poz 2096 art. 7, art. 77 par. 1"], text).map((entry) => `${entry.key}|${entry.act}`)).toEqual(["7 |kpa", "77 par 1 |kpa"]);
    expect(basisIndexEntries(["Dz.U. 2002 nr 153 poz 1270 art. 151"], "Skarga oddalona.").map((entry) => entry.act)).toEqual(["ppsa"]);
    expect(basisIndexEntries(["Dz.U. 2011 nr 177 poz 1054 art. 86 ust. 1"], "Skarga oddalona.").map((entry) => entry.act)).toEqual(["dz.u. 2011 poz. 1054"]);
  });

  it("the database links a ruling by its bases and learns a publication from other rulings' texts", () => {
    const db = database();
    const named = "Organ naruszył przepisy ustawy z dnia 11 marca 2004 r. o podatku od towarów i usług (Dz. U. z 2011 r. Nr 177, poz. 1054 ze zm.).";
    db.upsert(card("CBOSA", "A", ["Dz.U. 2011 nr 177 poz 1054 art. 86 ust. 1"]), named, []);
    db.upsert(card("CBOSA", "B", ["Dz.U. 2011 nr 177 poz 1054 art. 88"]), named, []);
    // C's text does not name the act: two rulings' texts say what the publication is.
    db.upsert(card("CBOSA", "C", ["Dz.U. 2011 nr 177 poz 1054 art. 90 ust. 1"]), "Skarga kasacyjna nie zasługiwała na uwzględnienie.", []);
    expect(db.publicationAct("dz.u. 2011 poz. 1054")).toBe("uptu");
    expect(db.byProvision("90 ust 1 ", { act: "uptu" }).map((row) => row.card.sourceId)).toEqual(["C"]);
    db.upsert(card("SP", "D", ["art. 415 kc"]), "Powód domagał się odszkodowania.", []);
    expect(db.byProvision("415 ", { act: "kc", own: true }).map((row) => row.card.sourceId)).toEqual(["D"]);
  });
});
