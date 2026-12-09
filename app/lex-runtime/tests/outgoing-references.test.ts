import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outgoingReferences, provisionIndexEntries, referenceChange } from "../src/case-law-selection.js";

type Ruling = { signature: string; court: string; text: string };
const rulings: Ruling[] = JSON.parse(readFileSync(new URL("./fixtures/court-roles/rulings.json", import.meta.url), "utf8"));
const nsa = rulings.find((ruling) => ruling.signature === "I FSK 230/14")!;

describe("outgoingReferences on a real NSA judgment (I FSK 230/14)", () => {
  const out = outgoingReferences(nsa.text, nsa.court, [nsa.signature]);

  it("names the acts with their full names and the abbreviations", () => {
    const acts = out.acts.map((item) => item.act);
    expect(acts).toContain("ustawy z dnia 29 sierpnia 1997 r. Ordynacja podatkowa");
    expect(acts).toContain("ustawy z dnia 30 sierpnia 2002 r. Prawo o postępowaniu przed sądami administracyjnymi");
    expect(acts).toContain("Kodeksu cywilnego");
  });

  it("gives each cited ruling its stance and leaves out the ruling itself", () => {
    const stance = Object.fromEntries(out.rulings.map((ruling) => [ruling.signature, ruling.stance]));
    expect(stance).toMatchObject({ "III SA/Wa 1043/13": "reviewed", "II FSK 2386/10": "departs", "II FSK 2557/10": "departs", "II FSK 1653/10": "follows" });
    expect(stance["I FSK 230/14"]).toBeUndefined();
    expect(out.attributed).toBe(true);
    expect(out.rulings.every((ruling) => ruling.sentence.includes(ruling.signature.split(" ")[0]!) || ruling.sentence.length > 0)).toBe(true);
  });

  it("marks the provisions of the court's own reasoning", () => {
    const own = out.provisions.filter((item) => item.own).map((item) => item.provision);
    expect(own).toContain("art. 183 § 1");
    expect(out.provisions.every((item) => /^art\. \d/u.test(item.provision) && item.sentence.length > 0)).toBe(true);
  });
});

describe("outgoingReferences rules", () => {
  const text = [
    "WYROK",
    "Naczelny Sąd Administracyjny po rozpoznaniu skargi kasacyjnej od wyroku Wojewódzkiego Sądu Administracyjnego w Warszawie z dnia 1 marca 2023 r. sygn. akt III SA/Wa 100/22 oddala skargę kasacyjną.",
    "UZASADNIENIE",
    "Skarżąca zarzuciła naruszenie art. 15 ust. 1 u.p.d.o.p., powołując wyrok NSA z dnia 5 maja 2020 r., II FSK 1/19.",
    "Naczelny Sąd Administracyjny zważył, co następuje.",
    "Skarga kasacyjna nie zasługuje na uwzględnienie. Sąd nie podziela poglądu wyrażonego w wyroku NSA z dnia 5 maja 2020 r., II FSK 1/19.",
    "Należy rozumieć art. 16 ust. 1 pkt 4 ustawy z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych tak, jak przyjął NSA w wyroku z dnia 2 lutego 2021 r., II FSK 2/20, który Sąd podziela.",
    "Art. 9a ust. 7 u.p.d.o.p. został uchylony z dniem 1 stycznia 2019 r."
  ].join("\n");
  const out = outgoingReferences(text, "Naczelny Sąd Administracyjny", ["II FSK 99/23"]);

  it("keeps the court's own sentence for a ruling a party also cites", () => {
    const departed = out.rulings.find((ruling) => ruling.signature === "II FSK 1/19")!;
    expect(departed).toMatchObject({ stance: "departs", own: true });
    expect(out.rulings.find((ruling) => ruling.signature === "II FSK 2/20")).toMatchObject({ stance: "follows", own: true });
    expect(out.rulings.find((ruling) => ruling.signature === "III SA/Wa 100/22")).toMatchObject({ stance: "reviewed" });
  });

  it("reads the kind and the repeal of a provision", () => {
    expect(out.provisions.find((item) => item.provision === "art. 16 ust. 1 pkt 4")).toMatchObject({ kind: "interprets", own: true, act: "ustawy z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych" });
    expect(out.provisions.find((item) => item.provision === "art. 9a ust. 7")).toMatchObject({ act: "u.p.d.o.p.", change: "repealed" });
    expect(out.provisions.find((item) => item.provision === "art. 15 ust. 1")).toMatchObject({ own: false });
  });
});

describe("referenceChange", () => {
  it.each([
    ["Przepis art. 15zzr został uchylony z dniem 16 maja 2020 r. na mocy art. 46 pkt 20 ustawy z dnia 14 maja 2020 r.", "repealed"],
    ["Na mocy tego orzeczenia art. 3 pkt 17 ustawy utracił moc obowiązującą z dniem 31 grudnia 2005 r.", "repealed"],
    ["Zastosowanie ma art. 37 K.p.a. w brzmieniu obowiązującym do dnia 31 maja 2017 r.", "amended"],
    ["Przepis art. 25 § 1 P.p.s.a. został zmieniony przez art. 1 pkt 7 ustawy z dnia 9 kwietnia 2015 r.", "amended"],
    ["Sąd uchylił zaskarżony wyrok na podstawie art. 185 § 1 p.p.s.a.", null],
    ["Z mocy ustawy czynności egzekucyjne zostały uchylone, co potwierdzało postanowienie wydane na podstawie art. 60 § 1 u.p.e.a.", null],
    ["Wniesienie sprzeciwu skutkuje utratą mocy orzeczenia referendarza, zgodnie z art. 259 § 1 p.p.s.a.", null]
  ])("%s", (sentence, expected) => {
    expect(referenceChange(sentence)).toBe(expected);
  });

  it("is kept in the provision index", () => {
    const entries = provisionIndexEntries("UZASADNIENIE\nArt. 9a ust. 7 u.p.d.o.p. został uchylony z dniem 1 stycznia 2019 r.");
    expect(entries.find((entry) => entry.key === "9a ust 7 ")).toMatchObject({ change: "repealed", act: "updop" });
  });
});
