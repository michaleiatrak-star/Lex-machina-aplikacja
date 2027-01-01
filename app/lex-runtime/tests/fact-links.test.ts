import { describe, expect, it } from "vitest";
import { completionRequest, conflictStated, linkRequest, linksPrompt, parseLinks, undescribed, unlinkedFacts, unusedClaimFacts } from "../src/fact-links.js";
import { fullDocumentMatrix, recordFacts, stagedFactMatrix, type DescribedFact } from "../src/fact-matrix.js";
import { factsToSettle, unsettledFacts } from "../src/facts-to-settle.js";

const fact = (value: string, record: string, topic = "wypadek", attribute = "data"): DescribedFact => ({ topic, attribute, value, quote: value, record, documentId: record.slice(0, 3), chunkIndex: 0 }) as DescribedFact;
const facts = [
  fact("12 maja 2024 r.", "D01 — notatka"),
  fact("11 maja 2024 r.", "D02 — decyzja", "ochrona ubezpieczeniowa", "data zdarzenia w decyzji"),
  fact("od 12 maja 2024 r. do 20 maja 2024 r.", "D03 — karta leczenia", "leczenie", "pobyt w szpitalu"),
  fact("rachunek za ortezę 780,00 zł", "D04 — rachunki", "koszty", "orteza"),
  fact("powód nosi okulary", "D03 — karta leczenia", "leczenie", "wzrok")
];
const reply = [
  '{"rodzaj": "SPRZECZNOŚĆ", "okolicznosc": "data wypadku", "fakty": [1, 2], "skutek": "omyłka w decyzji"}',
  '{"rodzaj": "ŻĄDANIE", "zadanie": "Zadośćuczynienie za krzywdę", "za": [1, 3], "przeciw": [], "klucz": [3, 5], "ocenne": true}',
  '{"rodzaj": "ŻĄDANIE", "zadanie": "Zwrot kosztu ortezy", "za": [4], "przeciw": [], "klucz": [4]}',
  '{"rodzaj": "ŻĄDANIE", "zadanie": "zmyślone", "za": [99], "przeciw": []}'
].join("\n");
const links = parseLinks(reply, facts.length);

describe("every fact of the files is described, linked and used", () => {
  const units = [{ documentId: "D01", chunkIndex: 0, heading: "D01 — pismo", text: "Dostawa odbyła się 4 marca 2026 r. w magazynie przy ul. Prostej. Kierownik nie sprawdził stanu szyb w oknach." }];

  it("a sentence no fact quotes is found and asked for, a described one is not", () => {
    const some = recordFacts('{"temat":"dostawa","cecha":"data","wartosc":"4 marca","cytat":"Dostawa odbyła się 4 marca 2026 r. w magazynie"}', "D01 — pismo", units).facts;
    const open = undescribed(units, some);
    expect(open.map((item) => item.text)).toEqual(["Kierownik nie sprawdził stanu szyb w oknach."]);
    expect(completionRequest("D01 — pismo", open, []).user).toContain("Kierownik nie sprawdził");
    expect(completionRequest("D01 — pismo", open, []).system).toContain("PRZYZNANIE");
    expect(completionRequest("D01 — pismo", open, [], "witness").system).not.toContain("PRZYZNANIE");
  });

  it("the links keep only numbers of the list; the key facts come from the supporting ones", () => {
    expect(linkRequest(facts, "pozew").user).toContain("780,00 zł");
    expect(links.conflicts).toHaveLength(1);
    expect(links.claims.map((item) => [item.claim, item.supports, item.key, item.assessed])).toEqual([["Zadośćuczynienie za krzywdę", [0, 2], [2], true], ["Zwrot kosztu ortezy", [3], [3], undefined]]);
    expect(unlinkedFacts(facts, links).map((index) => facts[index]!.value)).toEqual(["powód nosi okulary"]);
    const prompt = linksPrompt(facts, links, undescribed(units, []));
    expect(prompt).toContain("powód nosi okulary");
    expect(prompt).toContain("Kierownik nie sprawdził");
  });

  it("two versions under different topics are one contradiction; a date repeated without the year states it", () => {
    const items = factsToSettle(facts, links.conflicts);
    expect(items.filter((item) => item.conflict)).toHaveLength(1);
    expect(unsettledFacts("Wypadek nastąpił 12 maja 2024 r.", items)).toHaveLength(1);
    expect(unsettledFacts("Decyzja błędnie podaje datę 11 maja 2024 r. Datę 12 maja potwierdza notatka.", items)).toHaveLength(0);
    expect(conflictStated("Wypadek nastąpił 12 maja 2024 r.\n\nDecyzję wydano 11 czerwca 2024 r.", items.find((item) => item.conflict)!.conflict!.versions.map((item) => item.value))).toBe(false);
  });

  it("a stay in hospital told only among the events does not justify the assessed amount; a bill may stand anywhere", () => {
    const events = "## 1. Zdarzenie\n\nPowód przebywał w szpitalu od 12 do 20 maja 2024 r. Za ortezę zapłacił 780,00 zł.";
    const amount = (reason: string) => `${events}\n\n## 2. Zadośćuczynienie\n\n${reason} ${"Krzywda powoda jest znaczna i trwała. ".repeat(12)}`;
    expect(unusedClaimFacts(amount("Powód odczuwał ból."), facts, links).map((item) => [item.claim, item.facts.length])).toEqual([["Zadośćuczynienie za krzywdę", 1]]);
    expect(unusedClaimFacts(amount("Powód spędził w szpitalu czas od 12 do 20 maja 2024 r."), facts, links)).toEqual([]);
    expect(unusedClaimFacts("", facts, undefined)).toEqual([]);
  });

  it("the reading goes back for what it left out and the links follow", async () => {
    const asked: string[] = [];
    const result = await fullDocumentMatrix([{ record: "D01 — pismo", documentId: "D01", chunks: [{ index: 0, text: units[0]!.text }] }], "pozew", async (system) => {
      asked.push(/UZUPEŁNIENIE/u.test(system) ? "uzupełnienie" : /SPRZECZNOŚĆ —/u.test(system) ? "powiązania" : "odczyt");
      const text = /UZUPEŁNIENIE/u.test(system)
        ? '{"temat":"dostawa","cecha":"kontrola","wartosc":"stan szyb niesprawdzony","cytat":"Kierownik nie sprawdził stanu szyb w oknach"}'
        : /SPRZECZNOŚĆ —/u.test(system)
          ? '{"rodzaj": "ŻĄDANIE", "zadanie": "Naprawa szyb", "za": [1, 2], "przeciw": [], "klucz": [2]}'
          : asked.length === 1 ? '{"temat":"dostawa","cechy":["data"],"protokoly":["D01 — pismo"]}' : '{"temat":"dostawa","cecha":"data","wartosc":"4 marca","cytat":"Dostawa odbyła się 4 marca 2026 r. w magazynie"}';
      return { text, failure: "" };
    });
    expect(asked).toEqual(["odczyt", "odczyt", "uzupełnienie", "powiązania"]);
    expect(result.facts).toHaveLength(2);
    expect(result.open).toEqual([]);
    expect(result.links?.claims[0]?.key).toEqual([1]);
  });

  it("no record of a witness is left out, however many there are and whatever the topic list named", async () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ documentId: `D${index}`, chunkIndex: 0, heading: `protokół ${index}`, text: `Świadek widział pojazd numer ${index + 1} na placu.` }));
    const result = await stagedFactMatrix(many, "", "witness", async (system, user) => {
      const at = /protokół (\d+)\n/u.exec(user.slice(user.lastIndexOf("## ")))?.[1];
      return { failure: "", text: /Etap 1/u.test(system) ? `{"temat":"pojazdy","cechy":["numer"],"protokoly":["protokół 0","protokół 1"]}` : `{"temat":"pojazdy","cecha":"numer","wartosc":"pojazd ${Number(at) + 1}","cytat":"widział pojazd numer ${Number(at) + 1} na placu"}` };
    });
    expect(result.topics).not.toHaveLength(0);
    expect(new Set(result.facts.map((item) => item.record)).size).toBe(14);
  });
});
