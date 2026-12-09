import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { paragraphs, rulingParts, rulingSections } from "../src/case-law-selection.js";
import { boundaryLine, courtLevel, courtName, passageRoles } from "../src/court-roles.js";

// One attribution for the semantic judge (sentences) and read_case_law_text (paragraphs),
// measured on real rulings labelled by hand: NSA, WSA, SA and SO; civil, criminal, labour,
// administrative. Copies of public rulings (art. 4 pkt 2 pr. aut.); the SP texts are the
// open copy's, with its glued words ("oskarżonegoD. K. (1)zarzuciła").
type Gold = { boundary: number; paragraphs: Record<string, string[]>; recalled: number[]; sentences: Array<[string, string[]]> };
type Ruling = { signature: string; court: string; text: string; gold: Gold };
const rulings: Ruling[] = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/court-roles/rulings.json"), "utf8"));

const SECTION: Record<string, string> = { own_reasoning: "own", lower_court: "lower", party_arguments: "party", unattributed: "none" };
const sentenceRole = (role: string): string =>
  role === "OCENA ORGANU ORZEKAJĄCEGO" ? "own" : role === "OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI" ? "lower" : role === "STANOWISKO STRONY" ? "party" : "none";

function score(): { boundaries: number; paragraphs: number; recalled: number; sentences: number; misses: string[] } {
  const out = { boundaries: 0, paragraphs: 0, recalled: 0, sentences: 0, misses: [] as string[] };
  for (const ruling of rulings) {
    const sections = rulingSections(ruling.text, ruling.court);
    if (sections.boundaryParagraph === ruling.gold.boundary) out.boundaries += 1;
    else out.misses.push(`${ruling.signature}: boundary ${sections.boundaryParagraph}`);
    const all = paragraphs(sections.reasoning ?? "");
    for (const [number, want] of Object.entries(ruling.gold.paragraphs)) {
      const paragraph = all[Number(number) - 1]!;
      const got = Object.keys(SECTION).find((key) => (sections[key as keyof typeof sections] as string | null)?.split("\n").includes(paragraph));
      if (got && want.includes(SECTION[got]!)) out.paragraphs += 1;
      else out.misses.push(`${ruling.signature} ¶${number}: ${got}`);
    }
    for (const number of ruling.gold.recalled) {
      if (sections.recalled?.split("\n").includes(all[number - 1]!)) out.recalled += 1;
      else out.misses.push(`${ruling.signature} ¶${number}: not recalled`);
    }
    const roles = passageRoles(ruling.text, ruling.court);
    for (const [phrase, want] of ruling.gold.sentences) {
      const hit = roles.find((item) => item.text.replace(/\s+/gu, " ").includes(phrase));
      if (hit && want.includes(sentenceRole(hit.role))) out.sentences += 1;
      else out.misses.push(`${ruling.signature} "${phrase}": ${hit?.role}`);
    }
  }
  return out;
}

describe("merged attribution on labelled rulings", () => {
  const totals = {
    paragraphs: rulings.reduce((sum, ruling) => sum + Object.keys(ruling.gold.paragraphs).length, 0),
    recalled: rulings.reduce((sum, ruling) => sum + ruling.gold.recalled.length, 0),
    sentences: rulings.reduce((sum, ruling) => sum + ruling.gold.sentences.length, 0)
  };

  it("beats both former mechanisms on every measure", () => {
    // Before the merge (2026-12-09): Leksio's boundary found 2 of 9, its paragraphs 32 of 85
    // right, no recalled passages; the semantic check's sentences 14 of 23 right.
    const result = score();
    expect(totals).toEqual({ paragraphs: 85, recalled: 3, sentences: 23 });
    expect(result.boundaries, result.misses.join("\n")).toBe(rulings.length);
    // The one miss of each: the copy's glued "oskarżonegoD. K. (1)zarzuciła" (spaced, it is found below).
    expect(result.paragraphs, result.misses.join("\n")).toBeGreaterThanOrEqual(84);
    expect(result.recalled, result.misses.join("\n")).toBe(3);
    expect(result.sentences, result.misses.join("\n")).toBeGreaterThanOrEqual(22);
  });
});

describe("boundary of the court's own considerations", () => {
  const at = (court: string, line: string): number => boundaryLine(["UZASADNIENIE", "Stan sprawy.", line], court, courtLevel(court));

  it.each([
    ["Wojewódzki Sąd Administracyjny w Krakowie", "Wojewódzki Sąd Administracyjny w Krakowie zważył, co następuje:"],
    ["Wojewódzki Sąd Administracyjny w Szczecinie", "Wojewódzki Sąd Administracyjny z w a ż y ł, co następuje:"],
    ["Wojewódzki Sąd Administracyjny w Lublinie", "Mając powyższe na uwadze, zważono, co następuje:"],
    ["Wojewódzki Sąd Administracyjny w Krakowie", "Mając na uwadze powyższe zważyć należało co następuje:"],
    ["Wojewódzki Sąd Administracyjny w Krakowie", "Zdaniem orzekającego wniosek nie zasługuje na uwzględnienie."],
    ["Naczelny Sąd Administracyjny", "4.Naczelny Sąd Administracyjny zważył, co następuje:"],
    ["Naczelny Sąd Administracyjny", "Skarga kasacyjna organu nie ma uzasadnionych podstaw."],
    ["Sąd Apelacyjny w Krakowie", "Rozpoznając sprawę w granicach zaskarżenia sąd apelacyjny zważył, co następuje."],
    ["Sąd Apelacyjny w Krakowie", "SĄD APELACYJNY ZWAŻYŁ CO NASTĘPUJE."],
    ["Sąd Apelacyjny w Warszawie", "Wszystkie apelacje są zasadne w tym znaczeniu, że kwestionują ustalenia."],
    ["Sąd Okręgowy w Toruniu", "Sąd Okręgowy zważył, co następuje:"],
    ["Sąd Apelacyjnywe Wrocławiu", "Sąd Apelacyjny zważył:"]
  ])("%s: %s", (court, line) => {
    expect(at(court, line)).toBe(2);
  });

  it.each([
    // A court below the deciding one, a bare "Sąd zważył, że" in the account of the judgment under appeal.
    ["Sąd Apelacyjny w Krakowie", "Sąd Okręgowy zważył, że powództwo jest zasadne."],
    ["Sąd Apelacyjny w Krakowie", "Sąd zważył, że powód nie udowodnił roszczenia."],
    ["Naczelny Sąd Administracyjny", "W ocenie Wojewódzkiego Sądu Administracyjnego skarga była zasadna."]
  ])("not a boundary in %s: %s", (court, line) => {
    expect(at(court, line)).toBe(-1);
  });

  it("reads the court's name and level, a copy's glued seat too", () => {
    expect(courtName("Sąd Apelacyjnywe Wrocławiu")).toBe("Sąd Apelacyjny");
    expect(courtName("Wojewódzki Sąd Administracyjny w Gliwicach")).toBe("Wojewódzki Sąd Administracyjny");
    expect([courtLevel("Naczelny Sąd Administracyjny"), courtLevel("Sąd Apelacyjny w Lublinie"), courtLevel("Sąd Okręgowy w Legnicy"), courtLevel("Sąd Rejonowy w Golubiu-Dobrzyniu")]).toEqual([4, 3, 2, 1]);
  });
});

describe("sentence roles with the boundary", () => {
  const WSA = [
    "Sentencja", "Oddala skargę.", "UZASADNIENIE",
    "Decyzją z dnia 3 marca 2020 r. Samorządowe Kolegium Odwoławcze utrzymało w mocy decyzję organu pierwszej instancji.",
    "Zdaniem organu wnioskodawca nie spełnia przesłanek świadczenia.",
    "Organ uznał, że stanowisko skarżącego jest nieprawidłowe.",
    "Wnosząc o uchylenie decyzji skarżący zarzucili jej:",
    "- naruszenie art. 7 k.p.a.",
    "Wojewódzki Sąd Administracyjny w Łodzi zważył, co następuje:",
    "Skarga nie zasługuje na uwzględnienie.",
    "Zarzuty skarżących – jak słusznie oceniły to organy – nie mają istotnego wpływu na wynik sprawy.",
    "Skarżący w skardze podnosi, że organ pominął dowody. Zarzut ten jest chybiony."
  ].join("\n");
  const roles = passageRoles(WSA, "Wojewódzki Sąd Administracyjny w Łodzi");
  const role = (start: string): string | undefined => roles.find((item) => item.text.startsWith(start))?.role;

  it("keeps the operative part before the reasoning", () => {
    expect(role("Oddala skargę")).toBe("ROZSTRZYGNIĘCIE");
  });

  it("gives the reviewed organ's view to the organ, not to the court", () => {
    expect(role("Decyzją z dnia 3 marca")).toBe("OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI");
    expect(role("Zdaniem organu")).toBe("OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI");
    // Before the boundary even an organ's verdict on a party's stance is the organ's.
    expect(role("Organ uznał")).toBe("OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI");
  });

  it("reads a party's pleading as the party's and the court's answer as the court's", () => {
    expect(role("Wnosząc o uchylenie")).toBe("STANOWISKO STRONY");
    expect(role("- naruszenie art. 7")).toBe("STANOWISKO STRONY");
    expect(role("Skarga nie zasługuje")).toBe("OCENA ORGANU ORZEKAJĄCEGO");
    // A sentence naming the parties' grounds is the court's when the court assesses them.
    expect(role("Zarzuty skarżących")).toBe("OCENA ORGANU ORZEKAJĄCEGO");
    expect(role("Skarżący w skardze podnosi")).toBe("STANOWISKO STRONY");
    expect(role("Zarzut ten jest chybiony")).toBe("OCENA ORGANU ORZEKAJĄCEGO");
  });

  it("reads an appeal's grounds by its subject", () => {
    expect(passageRoles("Apelacja obrońcy oskarżonego D. K. (1) zarzuciła wyrokowi błąd w ustaleniach faktycznych.")[0]!.role).toBe("STANOWISKO STRONY");
  });

  it("holds a structured reasoning's section headings (NSA)", () => {
    const text = [
      "UZASADNIENIE", "1. Wyrok Sądu pierwszej instancji", "1.1. Zaskarżonym wyrokiem Wojewódzki Sąd Administracyjny uchylił decyzję.",
      "Tym samym Sąd podzielił stanowisko strony.", "2. Skarga kasacyjna", "2.1. Zdaniem organu stanowisko Sądu jest błędne.",
      "3. Naczelny Sąd Administracyjny zważył, co następuje:", "Skarga kasacyjna nie ma uzasadnionych podstaw."
    ].join("\n");
    const found = passageRoles(text, "Naczelny Sąd Administracyjny");
    const of = (start: string) => found.find((item) => item.text.startsWith(start))?.role;
    expect(of("Zaskarżonym wyrokiem")).toBe("OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI");
    // The lower court endorsing a party is the lower court's view, not the deciding court's.
    expect(of("Tym samym Sąd podzielił")).toBe("OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI");
    // The organ that brought the cassation appeal is a party to it.
    expect(of("Zdaniem organu")).toBe("STANOWISKO STRONY");
    expect(of("Skarga kasacyjna nie ma")).toBe("OCENA ORGANU ORZEKAJĄCEGO");
  });
});

describe("paragraphs by author", () => {
  it("lists the recalled views inside the court's own considerations", () => {
    const text = ["Oddala apelację.", "UZASADNIENIE", "Sąd Rejonowy oddalił powództwo.", "Apelację wniósł powód.", "Sąd Okręgowy zważył, co następuje:", "Apelacja była zasadna.", "Sąd I instancji, oddalając żądania powoda, uznał, że nie udowodnił on roszczenia.", "Z taką oceną zgodzić się nie można."].join("\n");
    const sections = rulingSections(text, "Sąd Okręgowy w Legnicy");
    expect(sections.lower_court).toBe("Sąd Rejonowy oddalił powództwo.");
    expect(sections.party_arguments).toBe("Apelację wniósł powód.");
    expect(sections.own_reasoning?.split("\n")).toHaveLength(4);
    expect(sections.recalled).toBe("Sąd I instancji, oddalając żądania powoda, uznał, że nie udowodnił on roszczenia.");
    expect(rulingParts(text).operative).toBe("Oddala apelację.");
  });
});
