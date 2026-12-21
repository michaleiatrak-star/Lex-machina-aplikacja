import { describe, expect, it } from "vitest";
import { updateRegister, witnessLine, type RegisterParticipant } from "../src/case-register.js";

// What the documents say of a witness (user 2026-12-21): kind, who the person is, the tie to the
// parties and who calls the person.
const of = (participants: RegisterParticipant[], symbol: string) => participants.find((item) => item.symbol === symbol);
const notes = (item: RegisterParticipant | undefined, aspect: string) => (item?.witness ?? []).filter((note) => note.aspect === aspect).map((note) => note.text);

describe("a witness in a criminal hearing record", () => {
  const text = [
    "PROTOKÓŁ ROZPRAWY",
    "Sąd Rejonowy w Lublinie, dnia 4 maja 2026 r.",
    "Na wniosek obrońcy oskarżonego Sąd dopuścił dowód z zeznań świadka [PII:PERSON:0003].",
    "Świadek [PII:PERSON:0002], lat 34, kierowca, w stosunku do stron obcy, za fałszywe zeznania niekarany, pouczony o odpowiedzialności karnej za składanie fałszywych zeznań, zeznaje:",
    "Widziałem, jak oskarżony [PII:PERSON:0001] uderzył pokrzywdzonego pięścią. Oskarżonego znam z widzenia od dwóch lat.",
    "Świadek [PII:PERSON:0003], syn oskarżonego, pouczony o prawie odmowy zeznań oraz o odpowiedzialności karnej, zeznaje:",
    "Sam tego nie widziałem, ojciec mówił mi, że to pokrzywdzony zaczął.",
    "Świadek st. sierż. [PII:PERSON:0004], pouczony o odpowiedzialności karnej, zeznaje:",
    "Byłem na interwencji jako pierwszy, zobaczyłem leżącego pokrzywdzonego."
  ].join("\n");
  const register = updateRegister(null, [{ documentId: "d1", label: "protokół rozprawy", chunks: [{ index: 0, text }] }], "2026-12-21T00:00:00.000Z");
  const eye = of(register.participants, "[PII:PERSON:0002]");
  const son = of(register.participants, "[PII:PERSON:0003]");
  const officer = of(register.participants, "[PII:PERSON:0004]");

  it("reads the heading of a witness: age, job, tie, record and caution", () => {
    expect(notes(eye, "CECHA")).toEqual(expect.arrayContaining(["lat 34", "kierowca", "niekarany za fałszywe zeznania", "pouczony o odpowiedzialności za fałszywe zeznania"]));
    expect(notes(eye, "STOSUNEK")).toContain("obcy wobec stron");
    expect(notes(eye, "TYP")).toContain("naoczny");
    expect(notes(eye, "STOSUNEK")).toContain("zna z widzenia: oskarżony od dwóch lat");
  });
  it("tells kin of a party who may refuse to testify and a hearsay witness", () => {
    expect(notes(son, "STOSUNEK")).toContain("syn (oskarżony)");
    expect(notes(son, "TYP")).toEqual(expect.arrayContaining(["osoba bliska strony (prawo odmowy zeznań do sprawdzenia)", "ze słyszenia"]));
    expect(notes(son, "TYP")).not.toContain("naoczny");
    expect(notes(son, "CECHA")).toContain("pouczony o prawie odmowy zeznań");
    expect(notes(son, "POWOLUJE")).toEqual(["obrońca"]);
    // "syn oskarżonego": the accused is the father, not this witness.
    expect(son?.roles).toEqual(expect.arrayContaining(["świadek", "osoba bliska"]));
    expect(son?.roles).not.toContain("oskarżony");
  });
  it("marks an officer heard on his own actions", () => {
    expect(notes(officer, "TYP")).toEqual(expect.arrayContaining(["funkcjonariusz (czynności służbowe)", "naoczny"]));
  });
  it("gives the notes to the model in the participant's line", () => {
    expect(witnessLine(son?.witness)).toContain("powołuje: obrońca");
  });
  it("drops the notes of a chunk read again", () => {
    const again = updateRegister(register, [{ documentId: "d1", label: "protokół rozprawy", chunks: [{ index: 0, text: "Świadek [PII:PERSON:0002] nie stawił się." }] }]);
    expect(notes(of(again.participants, "[PII:PERSON:0002]"), "CECHA")).toEqual([]);
  });
});

describe("a witness named in a statement of claim and in the reply", () => {
  const claim = "Pozew o zapłatę. Wnoszę o przesłuchanie świadka [PII:PERSON:0005], sąsiada powoda, na okoliczność stanu lokalu.";
  const reply = "Odpowiedź na pozew. Pozwany wnosi o przesłuchanie świadka [PII:PERSON:0006] na okoliczność zwrotu kluczy. Dowód: zeznania świadka [PII:PERSON:0007].";
  const register = updateRegister(null, [
    { documentId: "p", label: "pozew", chunks: [{ index: 0, text: claim }] },
    { documentId: "o", label: "odpowiedź na pozew", chunks: [{ index: 0, text: reply }] }
  ]);
  it("tells who calls each witness", () => {
    expect(notes(of(register.participants, "[PII:PERSON:0005]"), "POWOLUJE")).toEqual(["powód (pozew)"]);
    expect(notes(of(register.participants, "[PII:PERSON:0005]"), "STOSUNEK")).toContain("sąsiad (powód)");
    expect(notes(of(register.participants, "[PII:PERSON:0006]"), "POWOLUJE")).toEqual(["pozwany"]);
    expect(notes(of(register.participants, "[PII:PERSON:0007]"), "POWOLUJE")).toEqual(["pozwany (odpowiedź na pozew)"]);
  });
  it("gives no witness notes to a person no document calls a witness", () => {
    const plain = updateRegister(null, [{ documentId: "x", label: "pismo", chunks: [{ index: 0, text: "Powód [PII:PERSON:0008], lat 40, zamieszkały w Lublinie, wnosi o zapłatę." }] }]);
    expect(of(plain.participants, "[PII:PERSON:0008]")?.witness).toBeUndefined();
  });
});
