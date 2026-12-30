import { describe, expect, it } from "vitest";
import { completesDocument, deliveredEditSkill, genericEdit } from "../src/document-edit.js";
import { conversationDocument, editInstructions, editTargets, hasGaps, wantsStoredDocument, type EditCandidate } from "../src/edit-target.js";
import { omittedAnchors } from "../src/draft-regression.js";
import { classifyDocument } from "../src/document-kind.js";

const file = (id: string, filename: string, text: string, at = "2026-12-01", source: EditCandidate["source"] = "FILE"): EditCandidate => ({ id, source, filename, at, kind: classifyDocument({ text }) });
const pozew = file("p", "pozew.docx", "POZEW\no zapłatę\nWnoszę o zasądzenie od pozwanego kwoty 12 000 zł.");
const wezwanie = file("w", "wezwanie.docx", "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam Pana do zapłaty kwoty 12 000 zł w terminie 7 dni.");
const umowa = file("u", "umowa.docx", "UMOWA NAJMU\nzawarta w Krakowie pomiędzy stronami\n§ 1. Przedmiot umowy.");
const wyrok = file("o", "wyrok.pdf", "Sygn. akt I C 1/26\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ");
const all = [pozew, wezwanie, umowa, wyrok];
const ids = (message: string, list = all) => editTargets(message, list).targets.map((item) => item.id);

const COMPLETE = ["Uzupełnij dane", "Uzupełnij braki", "uzupelnij braki", "Uzupełnij braki formalne", "Uzupełnij brakujące dane", "Uzupełnić dane", "Proszę uzupełnić braki", "Uzupełnij wszystkie puste pola", "Wypełnij brakujące pola", "Uzupełnij dane: PESEL 44051401359", "Uzupełnij braki formalne w tym piśmie"];

describe("prośba o uzupełnienie bez nazwy pisma", () => {
  it("jest zmianą dokumentu", () => {
    expect(COMPLETE.filter((message) => !completesDocument(message) || !genericEdit(message) || !wantsStoredDocument(message))).toEqual([]);
  });
  it("braki czegoś innego i pytania nią nie są", () => {
    for (const message of ["Uzupełnij braki dowodowe", "Uzupełnij braki w analizie", "Uzupełnij dane w moim profilu", "Jak uzupełnić braki formalne pozwu?", "Jaki jest termin na uzupełnienie braków?", "Czy muszę uzupełnić dane?"]) expect(completesDocument(message), message).toBe(false);
  });
});

describe("pismo z akt, o które chodzi", () => {
  it("rodzaj nazwany w wiadomości", () => {
    expect(ids("Popraw pozew")).toEqual(["p"]);
    expect(ids("Uzupełnij braki w wezwaniu")).toEqual(["w"]);
    expect(ids("Dodaj do umowy klauzulę poufności")).toEqual(["u"]);
    expect(ids("Popraw wezwanie.docx")).toEqual(["w"]);
  });
  it("nazwany rodzaj, którego w aktach nie ma, nie daje innego pisma", () => {
    expect(ids("Popraw apelację")).toEqual([]);
  });
  it("bez rodzaju: jedyne pismo, a przy kilku wszystkie pasujące; orzeczenie nigdy", () => {
    expect(ids("Uzupełnij dane", [pozew, wyrok])).toEqual(["p"]);
    expect(ids("Uzupełnij braki").sort()).toEqual(["p", "u", "w"]);
    expect(ids("Uzupełnij dane", [wyrok])).toEqual([]);
  });
  it("„uzupełnij” wybiera pismo z pustymi miejscami", () => {
    expect(ids("Uzupełnij dane", [{ ...pozew, gaps: true }, umowa, wezwanie])).toEqual(["p"]);
    expect(ids("Uzupełnij umowę", [{ ...pozew, gaps: true }, umowa])).toEqual(["u"]);
    for (const text of ["PESEL: ……………", "zawarta dnia ____________", "[UZUPEŁNIJ: adres]", "Termin: ⬛"]) expect(hasGaps(text), text).toBe(true);
    for (const text of ["Zapłata do 7 dni...", "……………………", "…………………… (podpis)", "i tak dalej…"]) expect(hasGaps(text), text).toBe(false);
  });
  it("z plików aplikacji najnowsza wersja, a „z akt” oznacza dodane pliki", () => {
    const old = file("g1", "Pozew.docx", "POZEW\no zapłatę", "2026-12-02", "GENERATED");
    const last = file("g2", "Pozew (2).docx", "POZEW\no zapłatę", "2026-12-03", "GENERATED");
    expect(ids("Popraw pozew", [old, last])).toEqual(["g2"]);
    expect(ids("Popraw pozew z akt", [old, last, pozew])).toEqual(["p"]);
    expect(ids("Uzupełnij wygenerowany pozew", [old, last, pozew])).toEqual(["g2"]);
  });
  it("pytania i zwykłe prośby nie dołączają niczego", () => {
    for (const message of ["Jak poprawić pozew?", "Napisz pozew", "Przeanalizuj umowę", "Zmień kodeks pracy", "Dziękuję"]) expect(ids(message), message).toEqual([]);
  });
});

describe("dostarczone pismo do zmiany", () => {
  const kinds = (...items: EditCandidate[]) => items.map((item) => item.kind);
  it("idzie do skilla tego pisma", () => {
    expect(deliveredEditSkill("Uzupełnij dane", kinds(pozew))).toBe("pisma-procesowe-v3");
    expect(deliveredEditSkill("Uzupełnij braki", kinds(wezwanie))).toBe("pisma-proste-v2");
    expect(deliveredEditSkill("Uzupełnij braki", kinds(umowa))).toBe("analizator-umow-v1");
    expect(deliveredEditSkill("Zmień kwotę na 15 000 zł", kinds(pozew, umowa))).toBe("pisma-procesowe-v3");
    expect(deliveredEditSkill("Oceń szanse", kinds(pozew))).toBeNull();
    expect(deliveredEditSkill("Uzupełnij dane", kinds(wyrok))).toBeNull();
  });
  it("wezwanie sądu do uzupełnienia braków: odpowiedź na nie", () => {
    expect(deliveredEditSkill("Uzupełnij braki", [{ kind: "WEZWANIE_SADU_BRAKI", category: "ORZECZENIE" }, pozew.kind])).toBe("pisma-proste-v2");
  });
  it("instrukcja: całość, dane z akt, brak danych jako pole", () => {
    const text = editInstructions({ targets: 1, completing: true });
    expect(text).toContain("Zwróć cały dokument");
    expect(text).toContain("w aktach sprawy");
    expect(text).toContain("[UZUPEŁNIJ: co]");
    expect(editInstructions({ targets: 2, completing: false })).toContain("zapytaj");
  });
});

describe("poprawiona wersja a pierwotne pismo", () => {
  const before = "Na podstawie art. 720 k.c. wnoszę o 12 000 zł z odsetkami od dnia 11 marca 2025 r. Umowa z dnia 10 marca 2024 r.";
  it("zmieniona kwota nie jest utratą", () => {
    expect(omittedAnchors(before, before.replace("12 000", "15 000"))).toEqual([]);
  });
  it("pominięta data i przepis są nazwane", () => {
    const lost = omittedAnchors(before, "Wnoszę o 12 000 zł z odsetkami od dnia 11 marca 2025 r.").map((item) => item.kind);
    expect(lost).toEqual(expect.arrayContaining(["DATA", "PRZEPIS"]));
  });
});

describe("pismo z rozmowy", () => {
  const letter = "Kraków, dnia 3 stycznia 2026 r.\n\nJan Testowy\n\nWEZWANIE DO ZAPŁATY\n\nWzywam do zapłaty kwoty 700 zł w terminie 7 dni.\n\nJan Testowy";
  it("ostatnie napisane przez asystenta", () => {
    const thread = `Użytkownik: Napisz wezwanie\n\nAsystent: ${letter}\n\nUżytkownik: Uzupełnij dane`;
    expect(classifyDocument({ text: conversationDocument(thread)! }).kind).toBe("WEZWANIE");
    expect(conversationDocument("Użytkownik: Jaki jest termin?\n\nAsystent: Dwa tygodnie.\n\nUżytkownik: Uzupełnij dane")).toBeNull();
  });
});
