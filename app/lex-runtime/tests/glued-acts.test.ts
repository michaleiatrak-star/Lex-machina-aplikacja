import { describe, expect, it } from "vitest";
import { resolveActs } from "../src/act-identity.js";
import { provisionIndexEntries, unglue } from "../src/case-law-selection.js";

const REF = /(?<![\p{L}\d])art\.?\s*(\d+[a-z]{0,3})(?![\p{L}\d])(?:\s*(ust\.?|§)\s*(\d+[a-z]{0,3})(?![\p{L}\d]))?/giu;
const acts = (text: string) => {
  const spans = [...text.matchAll(REF)].map((match) => [match.index!, match.index! + match[0].length] as [number, number]);
  return resolveActs(text, spans).map((resolved) => `${resolved.act}/${resolved.source}`);
};

describe("sklejony tekst orzeczeń (Portal Orzeczeń Sądów Powszechnych)", () => {
  it("rozdziela przepis, kodeks i słowo, nie psując nazw kodeksów", () => {
    expect(unglue("na mocyart. 720 k.c.")).toBe("na mocy art. 720 k.c.");
    expect(unglue("art. 98 § 1w zw. zart. 140 kc")).toBe("art. 98 § 1 w zw. z art. 140 kc");
    expect(unglue("art.63§1kkna poczet")).toBe("art.63 §1 kk na poczet");
    expect(unglue("art. 253 kpcsą wzruszalne")).toBe("art. 253 kpc są wzruszalne");
    expect(unglue("art. 8 kpw związku z")).toBe("art. 8 kp w związku z");
    expect(unglue("art. 244 kkw zw z art. 64")).toBe("art. 244 kk w zw z art. 64");
    for (const kept of ["art. 98 kpc. Apelację", "art. 5 kpa oraz", "art. 1 kkw.", "art. 7 kks oraz", "art. 3 kp."]) expect(unglue(kept)).toBe(kept);
  });

  it("indeks przepisów widzi przepisy ze sklejonego tekstu i k.r.i o. jako kro", () => {
    const keys = provisionIndexEntries("Sąd orzekł na podstawieart. 58 k.r.i o. oraz art. 98 § 1w zw. zart. 140 kc.").map((entry) => `${entry.key.trim()}/${entry.act}`);
    expect(keys).toEqual(expect.arrayContaining(["58/kro", "98 par 1/kc", "140/kc"]));
  });
});

describe("akt przepisu bez nazwy w zdaniu omawiającym przepis", () => {
  it("bierze akt przepisu wcześniej w zdaniu, nie ostatni nazwany w tekście", () => {
    const text = "Wnioskodawca powołał ustawę o podatku dochodowym od osób fizycznych. Zgodnie z art. 41 ust. 1 ustawy o VAT stawka wynosi 22%, z zastrzeżeniem art. 83 i art. 119 ust. 7.";
    expect(acts(text).slice(-2)).toEqual(["uptu/sentence", "uptu/sentence"]);
  });

  it("ustępuje aktowi nazwanemu pomiędzy, aktowi po liście i ustawie zmieniającej", () => {
    expect(acts("Zasada ma oparcie w ustawie (art. 6 K.p.a.), ale przede wszystkim w Konstytucji RP (art. 7).").at(-1)).not.toBe("kpa/sentence");
    expect(acts("Sąd naruszył art. 141 § 4 p.p.s.a., dokonując ustaleń sprzecznych z art. 1, art. 2 i art. 3 umowy.").slice(1).every((value) => !value.endsWith("/sentence"))).toBe(true);
    expect(acts("Zgodnie z art. 1 pkt 40 ustawy z dnia 7 grudnia 2012 r. o zmianie ustawy o podatku od towarów i usług nie stosuje się do podatników, o których mowa w art. 96.").at(-1)).not.toMatch(/\/sentence$/u);
  });
});

// Cases checked by hand in CBOSA, SP and EUREKA samples (2026-12-09): the act each reference must get.
describe("akt przepisu: przypadki sprawdzone ręcznie", () => {
  const last = (text: string) => acts(text).at(-1);
  it("„ustawy” z kodeksem po nim to ten kodeks", () => {
    expect(acts("Skarżąca zarzuciła naruszenie przepisów określonych w art 6, art 7 i art 19 ustawy K.p.a. w zw. z art. 59 § 1").slice(0, 3)).toEqual(["kpa/list", "kpa/list", "kpa/named"]);
    expect(acts("naruszenie art. 233 § 1 ustawy k.p.c.")[0]).toBe("kpc/named");
  });
  it("„ustawy nowelizującej” to ustawa zmieniająca, nie zmieniana", () => {
    const text = "Zgodnie z art. 1 ustawy z dnia 5 marca 2010 r. o zmianie ustawy o gospodarce nieruchomościami oraz art. 145 ustawy o gospodarce nieruchomościami, w zw. z art. 10 pkt 2 w/w ustawy nowelizującej sprawa.";
    expect(acts(text)).toEqual(["ustawa o zmia usta o/named", "ustawa o gosp nier/named", "ustawa o zmia usta o/pointer"]);
    expect(last("Na podstawie art. 145 ustawy o gospodarce nieruchomościami oraz art. 10 ustawy zmieniającej.")).not.toBe("ustawa o gosp nier/pointer");
  });
  it("zdanie omawiające przepis: akt z jego początku", () => {
    expect(last("Zgodnie z art. 9 ust. 1 ustawy o podatku dochodowym od osób fizycznych opodatkowaniu podlegają wszelkiego rodzaju dochody, z wyjątkiem dochodów wymienionych w art. 21")).toBe("updof/sentence");
    expect(last("Jak stanowi art. 88 ust. 4 ustawy o VAT obniżenia kwoty nie stosuje się do podatników, którzy nie są zarejestrowani, zgodnie z art. 96")).toBe("uptu/sentence");
    expect(last("Zgodnie z art. 23 § 1 Kodeksu celnego wartością celną jest wartość transakcyjna, z uwzględnieniem art. 30")).toBe("kodeks celn/sentence");
  });
  it("sklejone SP: kodeks po przepisie", () => {
    expect(acts(unglue("na mocy art.63§1kkna poczet kary")).at(-1)).toBe("kk/named");
    expect(acts(unglue("na podstawie art. 805 § 1 kc w zw. z art. 822 kci363 kc.")).slice(0, 2)).toEqual(["kc/named", "kc/named"]);
  });
});

