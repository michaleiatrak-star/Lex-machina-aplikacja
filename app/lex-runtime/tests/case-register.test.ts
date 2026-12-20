import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { chunkEntries, registerBlock, updateRegister, validCaseRegister, withoutDocument, type RegisterDocument } from "../src/case-register.js";
import { EncryptedCaseWorkspaceStore } from "../src/case-workspace-store.js";
import { classifyDocument } from "../src/document-kind.js";

// User 2026-11-27 ("zrób 1-3"): participants, events and facts of the case gathered from its documents
// turn by turn, kept with the case, given to ordinary questions. Synthetic documents in the form the
// model sees them (the case's shared placeholders).
const pozew: RegisterDocument = {
  documentId: "doc_pozew",
  label: "pozew",
  chunks: [{
    index: 1,
    text: "Sąd Rejonowy w Łodzi, I Wydział Cywilny\nPowód: [PII:FIRM:0001] sp. z o.o.\nPozwany: [PII:PERSON:0002]\nPOZEW O ZAPŁATĘ\nWnoszę o zasądzenie od pozwanego kwoty 48 000 zł z odsetkami od dnia 15 marca 2025 r. W dniu 10 stycznia 2025 r. strony zawarły umowę o roboty budowlane. Roboty odebrano protokołem z dnia 28 lutego 2025 r. bez zastrzeżeń. Dowody: umowa z 10.01.2025, protokół z 28.02.2025, faktura z 01.03.2025."
  }]
};
const protokol: RegisterDocument = {
  documentId: "doc_protokol",
  label: "protokół rozprawy",
  chunks: [{
    index: 1,
    text: "PROTOKÓŁ ROZPRAWY z dnia 12 września 2025 r.\nŚwiadek [PII:PERSON:0001], lat 45, kierownik budowy, pouczony o odpowiedzialności karnej z art. 233 k.k., zeznał:\nByłem kierownikiem budowy na ul. Przykładowej. Pęknięcia zobaczyłem chyba w kwietniu.\nNa pytanie pełnomocnika powoda: Pan [PII:PERSON:0002] był na budowie w lutym dwa razy."
  }]
};
const wyrok: RegisterDocument = {
  documentId: "doc_wyrok",
  label: "wyrok",
  chunks: [{
    index: 1,
    text: "po rozpoznaniu sprawy z powództwa [PII:FIRM:0001] sp. z o.o. przeciwko [PII:PERSON:0002] o zapłatę. Pozwany podniósł, że wylewki mają wady i że obniżył wynagrodzenie o 30 000 zł. Sąd ustalił, że roboty wykonano w styczniu i lutym 2025 r. przy niskich temperaturach. Zeznania świadka Sąd uznał za wiarygodne."
  }]
};

describe("the case register", () => {
  const register = updateRegister(null, [pozew, protokol, wyrok], "2026-11-27T10:00:00.000Z");

  it("gives each person and entity the role the document gives it, not the role of a word nearby", () => {
    const roles = (symbol: string) => register.participants.find((item) => item.symbol === symbol)?.roles ?? [];
    expect(roles("[PII:FIRM:0001]")).toEqual(["powód"]);
    expect(roles("[PII:PERSON:0002]")).toEqual(["pozwany"]);
    expect(roles("[PII:PERSON:0001]")).toEqual(expect.arrayContaining(["świadek", "kierownik budowy"]));
    expect(roles("[PII:PERSON:0001]")).not.toContain("powód");
  });

  it("keeps the events in date order, one per sentence, and leaves out a list of the evidence's dates", () => {
    expect(register.events.map((item) => item.date)).toEqual([...register.events.map((item) => item.date)].sort());
    expect(register.events.some((item) => item.date === "2025-01-10" && /zawarły umowę/u.test(item.text))).toBe(true);
    expect(register.events.some((item) => /^Dowody:/u.test(item.text))).toBe(false);
  });

  it("tells a party's claim, the court's finding and a witness's testimony apart", () => {
    const kind = (pattern: RegExp) => register.facts.find((item) => pattern.test(item.text));
    expect(kind(/obniżył wynagrodzenie/u)).toMatchObject({ kind: "TWIERDZENIE", speaker: "pozwany" });
    expect(kind(/Sąd ustalił/u)).toMatchObject({ kind: "USTALENIE", speaker: "sąd" });
    expect(kind(/Sąd uznał za wiarygodne/u)).toMatchObject({ kind: "USTALENIE", speaker: "sąd" });
    expect(kind(/Pęknięcia zobaczyłem/u)).toMatchObject({ kind: "ZEZNANIE", speaker: "świadek" });
    expect(kind(/48 000 zł/u)).toMatchObject({ kind: "TWIERDZENIE", speaker: "powód" });
  });

  it("replaces what a chunk gave when it is read again, and forgets a removed document", () => {
    const reread = updateRegister(register, [{ ...wyrok, chunks: [{ index: 1, text: "Sąd zważył, że odbiór nie wyłącza rękojmi." }] }]);
    expect(reread.facts.some((item) => /niskich temperaturach/u.test(item.text))).toBe(false);
    expect(reread.facts.some((item) => /nie wyłącza rękojmi/u.test(item.text))).toBe(true);
    const removed = withoutDocument(reread, "doc_protokol");
    expect(removed.participants.some((item) => item.symbol === "[PII:PERSON:0001]")).toBe(false);
    expect(removed.facts.some((item) => item.documentId === "doc_protokol")).toBe(false);
  });

  it("gives the question the facts it is about, with their document, within the budget", () => {
    const block = registerBlock(register, "Czy pozwany skutecznie obniżył wynagrodzenie z powodu wad?")!;
    expect(block).toContain("## Uczestnicy");
    expect(block).toMatch(/\[twierdzenie — pozwany\] Pozwany podniósł, że wylewki mają wady[^\n]*\[wyrok\]/u);
    expect(registerBlock(register, "pytanie", 400)!.length).toBeLessThanOrEqual(400);
  });

  it("stores no names: only the case's placeholders", () => {
    expect(chunkEntries(pozew, { index: 2, text: "Pozwany: [LMPII:D01:PERSON:0003] i [PII:PERSON:0004]" }).participants.map((item) => item.symbol)).toEqual(["[PII:PERSON:0004]"]);
    expect(validCaseRegister(register)).not.toBeNull();
    expect(validCaseRegister({ ...register, participants: [{ symbol: "Jan Kowalski", kind: "OSOBA", roles: [], sources: [] }] })).toBeNull();
  });
});

describe("the register in the encrypted case memory", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("is saved, read back and removed, and is not stored in plain text", async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-register-"));
    roots.push(rootDir);
    const store = new EncryptedCaseWorkspaceStore({ rootDir });
    const args = { caseId: "case_" + "c".repeat(32), caseDataKey: randomBytes(32), keyVersion: 1 };
    const register = updateRegister(null, [pozew, wyrok]);
    await store.saveCaseMemory({ ...args, register });
    expect((await store.getCaseMemory(args)).register?.facts.length).toBe(register.facts.length);
    const onDisk = fs.readdirSync(rootDir, { recursive: true }).map((name) => String(name)).filter((name) => fs.statSync(path.join(rootDir, name)).isFile());
    for (const file of onDisk) expect(fs.readFileSync(path.join(rootDir, file), "utf8")).not.toContain("obniżył wynagrodzenie");
    await store.saveCaseMemory({ ...args, register: null });
    expect((await store.getCaseMemory(args)).register).toBeUndefined();
  });
});

// User 2026-12-20: in a criminal case the suspect's explanations are no testimony; the victim
// testifies; a witness named by the sentence ("Świadkiem był barman [PII]") is a witness; what a
// person knows only from someone else, or does not remember, stays visible.
describe("hearing protocols: explanations, testimony, roles named by the sentence", () => {
  const suspect = `PROTOKÓŁ PRZESŁUCHANIA PODEJRZANEGO
Podejrzany [PII:PERSON:0001], pouczony o prawach podejrzanego, wyjaśnia:
W dniu 3 maja 2026 r. około godziny 23:00 byłem w barze. Pokrzywdzony pierwszy zamachnął się na mnie butelką.
Świadkiem był barman [PII:PERSON:0003].`;
  const victim = `PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA (POKRZYWDZONEGO)
Pokrzywdzony [PII:PERSON:0002], pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:
W dniu 3 maja 2026 r. podejrzany uderzył mnie pięścią w twarz. Kolega mówił mi, że podejrzany wcześniej groził innym gościom. Nie pamiętam, czy barman to widział.`;
  const register = updateRegister(null, [
    { documentId: "doc-s", label: "protokół", chunks: [{ index: 0, text: suspect }] },
    { documentId: "doc-v", label: "protokół", chunks: [{ index: 0, text: victim }] }
  ]);

  it("gives the suspect's statements as explanations and the victim's as testimony", () => {
    const of = (documentId: string) => register.facts.filter((fact) => fact.documentId === documentId);
    expect(of("doc-s").length).toBeGreaterThan(0);
    expect(of("doc-s").every((fact) => fact.kind === "WYJASNIENIA" && /^podejrzany \[PII:PERSON:\d{4}\]$/u.test(fact.speaker))).toBe(true);
    expect(of("doc-v").every((fact) => fact.kind === "ZEZNANIE" && fact.speaker.startsWith("pokrzywdzony"))).toBe(true);
    expect(of("doc-v").map((fact) => fact.speaker.replace(/ \[PII:PERSON:\d{4}\]/u, ""))).toEqual(expect.arrayContaining(["pokrzywdzony (ze słyszenia)", "pokrzywdzony (nie pamięta / nie wie)"]));
    expect(registerBlock(register, "kto zaatakował")).toMatch(/\[wyjaśnienia — podejrzany \[PII:PERSON:\d{4}\]\]/u);
  });

  it("takes the witness role from the sentence", () => {
    expect(register.participants.find((item) => item.symbol === "[PII:PERSON:0003]")?.roles).toContain("świadek");
  });

  it("labels the protocol by who is heard", () => {
    expect(classifyDocument({ text: suspect }).label).toMatch(/podejrzanego \(wyjaśnienia\)/u);
  });
});

describe("hearing records in the register (test 2026-12-20)", () => {
  const victim: RegisterDocument = {
    documentId: "doc_vic",
    label: "protokół przesłuchania pokrzywdzonego (zeznania)",
    chunks: [{
      index: 1,
      text: "PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA (POKRZYWDZONEGO)\nKomenda Powiatowa Policji w Lublinie, dnia 4 maja 2026 r.\nPokrzywdzony [PII:PERSON:0002], pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:\nW dniu 3 maja 2026 r. około godziny 22:30 podejrzany [PII:PERSON:0001] bez powodu uderzył mnie pięścią w twarz. Barmanka [PII:PERSON:0003] widziała całe zdarzenie, a [PII:PERSON:0004] nie widział niczego."
    }]
  };
  const entries = chunkEntries(victim, victim.chunks[0]!);

  it("keeps the account, not the caution heading", () => {
    expect(entries.facts[0]).toMatchObject({ kind: "ZEZNANIE", speaker: "pokrzywdzony [PII:PERSON:0002]", text: expect.stringContaining("uderzył mnie pięścią w twarz") });
    expect(entries.facts.some((fact) => /pouczony/u.test(fact.text))).toBe(false);
  });

  it("takes no place and date line of the record for an event", () => {
    expect(entries.events.map((event) => event.date)).toEqual(["2026-05-03"]);
  });

  it("gives a person who saw it the role of a witness, not one who did not", () => {
    const roles = new Map(entries.participants.map((item) => [item.symbol, item.roles]));
    expect(roles.get("[PII:PERSON:0003]")).toEqual(["świadek"]);
    expect(roles.get("[PII:PERSON:0004]")).toEqual([]);
    expect(roles.get("[PII:PERSON:0002]")).toEqual(["pokrzywdzony"]);
  });
});

describe("a hearing of several witnesses (test 2026-12-20, case 2)", () => {
  const hearing: RegisterDocument = {
    documentId: "doc_hearing",
    label: "protokół rozprawy",
    chunks: [{
      index: 1,
      text: "PROTOKÓŁ ROZPRAWY\nŚwiadek [PII:PERSON:0002], kierownik budowy, pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:\nByłem przy odbiorze 20 marca 2026 r. i pozwany nie zgłaszał żadnych uwag.\nŚwiadek [PII:PERSON:0003], pouczona o odpowiedzialności karnej za fałszywe zeznania, zeznaje:\nWidziałam pęknięcia tynków już przy odbiorze."
    }]
  };
  const entries = chunkEntries(hearing, hearing.chunks[0]!);

  it("gives each statement to the witness who said it", () => {
    expect(entries.facts.map((fact) => [fact.speaker, fact.text.slice(0, 12)])).toEqual([
      ["świadek [PII:PERSON:0002]", "Byłem przy o"],
      ["świadek [PII:PERSON:0003]", "Widziałam pę"]
    ]);
  });

  it("gives a site manager no second role of a manager", () => {
    expect(entries.participants.find((item) => item.symbol === "[PII:PERSON:0002]")?.roles).toEqual(["świadek", "kierownik budowy"]);
  });
});

describe("offenders, an officer and an unnamed offender who fled (test 2026-12-20, case 3)", () => {
  const protocol: RegisterDocument = {
    documentId: "doc_rob",
    label: "protokół przesłuchania pokrzywdzonego (zeznania)",
    chunks: [{
      index: 1,
      text: "Przesłuchanie przeprowadził st. sierż. [PII:PERSON:0004] z Komisariatu Policji.\nPokrzywdzony [PII:PERSON:0001], pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:\nSprawcami byli [PII:PERSON:0002] i [PII:PERSON:0003], których znam z widzenia. Był z nimi jeszcze trzeci mężczyzna, którego nie znam; uciekł w stronę Plant, zanim przyjechała policja."
    }]
  };
  const register = updateRegister(null, [protocol], "2026-12-20T10:00:00.000Z");
  const roles = new Map(register.participants.map((item) => [item.symbol, item.roles]));

  it("gives each offender of a list the role, and the officer his", () => {
    expect(roles.get("[PII:PERSON:0002]")).toEqual(["sprawca"]);
    expect(roles.get("[PII:PERSON:0003]")).toEqual(["sprawca"]);
    expect(roles.get("[PII:PERSON:0004]")).toEqual(["funkcjonariusz"]);
  });

  it("keeps the unnamed offender who fled, kept and given to a turn in words", () => {
    expect(roles.get("[NN:0001]")).toEqual(["sprawca", "zbiegł"]);
    expect(validCaseRegister(JSON.parse(JSON.stringify(register)))).not.toBeNull();
    expect(registerBlock(register, "kto był sprawcą")).toContain("- nieustalona osoba (osoba): sprawca, zbiegł");
  });

  it("takes nobody unnamed from a civil letter", () => {
    const letter: RegisterDocument = { documentId: "doc_civ", label: "pozew", chunks: [{ index: 1, text: "Powód nie odpowiada wobec nieustalonych osób trzecich za szkody w lokalu." }] };
    expect(updateRegister(null, [letter]).participants).toEqual([]);
  });
});

describe("the parties of an agreement (test 2026-12-20, contract)", () => {
  const lease: RegisterDocument = {
    documentId: "doc_umowa",
    label: "umowa",
    chunks: [{
      index: 1,
      text: "UMOWA NAJMU LOKALU MIESZKALNEGO\nzawarta w Krakowie dnia 2 stycznia 2026 r. pomiędzy:\n[PII:FIRM:0001] z siedzibą w Krakowie, KRS 0000123456, NIP 6761234567, zwaną dalej „Wynajmującym”,\na [PII:PERSON:0001], zwanym dalej „Najemcą”.\n1. Wynajmujący oddaje Najemcy do używania lokal mieszkalny."
    }]
  };
  it("a party defined after its registry data gets the role of its definition, and only its own", () => {
    const roles = new Map(chunkEntries(lease, lease.chunks[0]!).participants.map((item) => [item.symbol, item.roles]));
    expect(roles.get("[PII:FIRM:0001]")).toEqual(["wynajmujący"]);
    expect(roles.get("[PII:PERSON:0001]")).toEqual(["najemca"]);
  });
});
