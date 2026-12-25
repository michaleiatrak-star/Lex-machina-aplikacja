import { describe, expect, it } from "vitest";
import { actIdentity, actQueryKey, actResolver, resolveActs, settledAct } from "../src/act-identity.js";
import { actKey as quoteActKey } from "../src/quote-source-check.js";
import { provisionIndexEntries, provisionReferences } from "../src/case-law-selection.js";

describe("a list gap of many connecting words", () => {
  it("is read at once (repeated \"w zw. z\" froze the server)", () => {
    const text = `art. 5 ${"w zw. z ".repeat(60)}! art. 6 KC`;
    const spans = [...text.matchAll(/art\. \d/gu)].map((match) => [match.index, match.index + match[0].length] as const);
    const started = performance.now();
    expect(resolveActs(text, spans)[1]!.act).toBe("kc");
    expect(performance.now() - started).toBeLessThan(1_000);
    const list = "art. 5 w zw. z art. 6 KC";
    expect(resolveActs(list, [[0, 6], [15, 21]])[0]).toEqual({ act: "kc", source: "list" });
  });
});

describe("actIdentity: one key for an act's abbreviation and name", () => {
  it.each([
    [" u.p.d.o.p.", "updop"],
    [" ustawy o podatku dochodowym od osób prawnych", "updop"],
    [" ust. 1 pkt 4 lit. a ustawy o CIT", "updop"],
    [" ustawy z dnia 11 marca 2004 r. o podatku od towarów i usług (Dz. U.", "uptu"],
    [" P.p.s.a.", "ppsa"],
    [" ustawy z dnia 30 sierpnia 2002 r. - Prawo o postępowaniu przed sądami administracyjnymi", "ppsa"],
    [" ustawy – Prawo o postępowaniu przed sądami administracyjnymi", "ppsa"],
    [" Ordynacji podatkowej poprzez", "op"],
    [" O.p.", "op"],
    [" k.c.", "kc"],
    [" kodeksu cywilnego", "kc"],
    [" i 2 k.p.c.", "kpc"],
    [" Konstytucji RP", "konstytucja"],
    [" Konwencji o ochronie praw człowieka i podstawowych wolności", "ekpc"],
    [" rozporządzenia Komisji (UE) nr 1408/2013", "rozporządzenie 1408/2013"],
    [" tej ustawy", "inna ustawa"],
    [" ustawy o kosztach sądowych w sprawach cywilnych", "ustawa o kosz sądo w"],
    [" Dz. U. z 2020 r.", null]
  ])("%s", (rest, key) => {
    expect(actIdentity(rest)).toBe(key);
  });

  it("does not take a following word for a code (fixes of both former keys)", () => {
    expect(actIdentity(" k.k. w zw. z art. 12 k.k.")).toBe("kk");
    expect(actIdentity(" k.p. a także")).toBe("kp");
    expect(actIdentity(" k.p.c.iart. 5")).toBe("kpc");
    // "kk w zw." with the space lost, as copies lose it; "k.k.w." keeps its dots or a word after it.
    expect(actIdentity(" kkw zw. zart. 58")).toBe("kk");
    expect(actIdentity(" kk w zw. z art. 286")).toBe("kk");
    expect(actIdentity(" k.k.w. w zw. z art. 1")).toBe("kkw");
    expect(actIdentity(" kkw. Skazany")).toBe("kkw");
    expect(actIdentity(" w zw. z art. 5")).toBeNull();
  });

  it("is the quote check's and the index's key", () => {
    expect(quoteActKey(" kodeksu postępowania karnego")).toBe("kpk");
    expect(actQueryKey("ustawa o podatku dochodowym od osób prawnych")).toBe("updop");
    expect(actQueryKey("u.p.d.o.p.")).toBe("updop");
    const entries = provisionIndexEntries("UZASADNIENIE\nSąd zastosował art. 16 ust. 1 pkt 4 ustawy o podatku dochodowym od osób prawnych oraz art. 15 ust. 1 u.p.d.o.p.");
    expect(entries.filter((entry) => entry.act === "updop").map((entry) => entry.key).sort()).toEqual(["15 ust 1 ", "16 ust 1 pkt 4 "]);
  });

  it("finds a provision of the act asked by its name when the ruling uses the abbreviation", () => {
    const text = "UZASADNIENIE\nNaczelny Sąd Administracyjny zważył, co następuje. Koszt spełnia przesłanki art. 15 ust. 1 u.p.d.o.p.";
    expect(provisionReferences(text, "art. 15 ust. 1", "Naczelny Sąd Administracyjny", "ustawa o podatku dochodowym od osób prawnych")).toHaveLength(1);
    expect(provisionReferences(text, "art. 15 ust. 1", "Naczelny Sąd Administracyjny", "ustawa o podatku od towarów i usług")).toHaveLength(0);
  });
});

describe("actIdentity: more acts and the forms copies use", () => {
  it.each([
    [" ustawy z dnia 14 czerwca 1960 r. – Kodeks postępowania administracyjnego", "kpa"],
    [" ustawy z 30 sierpnia 2002r. - Prawo o postępowaniu przed sądami administracyjnymi", "ppsa"],
    [" ustawy z dnia 29 sierpnia 1997 r. Ordynacja podatkowa", "op"],
    [" ustawy Kodeks cywilny", "kc"],
    [" ustawy z 5 lipca 2018r. zawiera", "ustawa z 2018-07-05"],
    [" lit. a) u.p.c.c.", "upcc"],
    [" § l, 2 i 4 w zw. z", null],
    [" k.w.", "kw"],
    [" k p a.", "kpa"],
    [" upea", "upea"],
    [" kpcpoprzez", "kpc"],
    [" kkwymierzono", "kk"],
    [" UoBiA", "uobia"],
    [" Dyrektywy 112", "dyrektywa 2006/112"],
    [" VI Dyrektywy", "dyrektywa 77/388"],
    [" dyrektywy Rady 2006/112/WE", "dyrektywa 2006/112"],
    [" Dyrektywy Horyzontalnej", "dyrektywa hory"],
    [" rozporządzenia nr 1307/2013", "rozporządzenie 1307/2013"],
    [" rozporządzenia Ministra Finansów z dnia 28 marca 2011 r. w sprawie", "rozporządzenie z 2011-03-28"],
    [" Konwencji o prawach dziecka", "konwencja o praw dzie"],
    [" Europejskiej Konwencji Praw Człowieka", "ekpc"],
    [" TWE", "twe"],
    [" Karty Nauczyciela", "kn"],
    [" ustawy o VAT", "uptu"],
    [" ww. ustawy o pdop", "updop"],
    [" cyt. ustawy emerytalnej", "ustawa emer"],
    [" powołanej ustawy – Prawo o postępowaniu przed sądami administracyjnymi", "ppsa"],
    [" ustawy zasadniczej", "konstytucja"],
    [" ustawy o ochronie przyrody stanowi", "ustawa o ochr przy"],
    [" tego aktu", "ten akt"],
    [" Rozporządzenia oraz", "to rozporządzenie"]
  ])("%s", (rest, key) => {
    expect(actIdentity(rest)).toBe(key);
  });
});

describe("resolveActs: the act of a reference from the whole text", () => {
  const resolve = (text: string) => {
    const spans = [...text.matchAll(/art\.\s*\d+[a-z]?(?:\s*(?:§|ust\.)\s*\d+)?/gu)].map((match) => [match.index!, match.index! + match[0].length] as const);
    return resolveActs(text, spans);
  };

  it("takes a list's act from its last item", () => {
    expect(resolve("naruszenie art. 7, art. 77 § 1 i art. 80 k.p.a.").map((item) => [item.act, item.source])).toEqual([["kpa", "list"], ["kpa", "list"], ["kpa", "named"]]);
    expect(resolve("art. 10 (zasada zaufania), art. 11 (zasada rozstrzygania wątpliwości) i art. 14 Prawa przedsiębiorców").map((item) => item.source)).toEqual(["list", "list", "named"]);
  });

  it("reads an alias the text defines", () => {
    const [, second] = resolve("ustawy z dnia 11 marca 2004 r. o podatku od towarów i usług (Dz. U. z 2023 r. poz. 1570; dalej: ustawa) art. 1. Zgodnie z art. 86 ust. 1 ustawy podatnik ma prawo.");
    expect(second).toEqual({ act: "uptu", source: "alias" });
  });

  it("takes the statute a pointing word refers to, before or after it", () => {
    const items = resolve("Zgodnie z art. 5 ustawy o ochronie praw lokatorów, a także art. 14 tej ustawy, oraz art. 6 k.c.");
    expect(items.map((item) => [item.act, item.source])).toEqual([["ustawa o ochr praw loka", "named"], ["ustawa o ochr praw loka", "pointer"], ["kc", "named"]]);
    expect(resolve("Skarga na art. 3 ustawy. Ustawa z dnia 21 czerwca 2001 r. o ochronie praw lokatorów stanowi").map((item) => item.act)).toEqual(["ustawa o ochr praw loka"]);
  });

  it("marks the act last named as context only, and none for a contract or a commentary", () => {
    const items = resolve("Na podstawie art. 15 ust. 1 u.p.d.o.p. koszt jest kosztem. Wyjątek przewiduje art. 16 ust. 1. Według § 4 i art. 5 umowy strony. Zob. komentarz do art. 7.");
    expect(items.map((item) => [item.act, item.source])).toEqual([["updop", "named"], ["updop", "context"], [null, null], [null, null]]);
    expect(settledAct(items[1]!)).toBeNull();
  });

  it("keeps one key for a statute whose title ran into the sentence", () => {
    const items = resolve("art. 85 ustawy o Służbie Więziennej oraz w art. 90 ustawy o Służbie Więziennej postanowiono");
    expect(new Set(items.map((item) => item.act))).toEqual(new Set(["ustawa o służ więz"]));
  });

  it("finds references by the caller's own pattern (actResolver)", () => {
    const text = "UZASADNIENIE\nSąd wskazał art. 15 ust. 1 i art. 16 u.p.d.o.p.";
    const lookup = actResolver(text, /art\.\s*\d+(?:\s*ust\.\s*\d+)?/giu);
    expect(settledAct(lookup("Sąd wskazał art. 15 ust. 1 i art. 16 u.p.d.o.p.", 12))).toBe("updop");
  });
});

describe("the act settled by the text is used by the index and the filter", () => {
  it("indexes a listed provision under the list's act", () => {
    const entries = provisionIndexEntries("UZASADNIENIE\nSąd zważył, że organ naruszył art. 7, art. 77 § 1 i art. 80 k.p.a.");
    expect(entries.filter((entry) => entry.act === "kpa").map((entry) => entry.key).sort()).toEqual(["7 ", "77 par 1 ", "80 "]);
  });

  it("does not index a context guess", () => {
    const entries = provisionIndexEntries("UZASADNIENIE\nSąd zważył, że art. 15 ust. 1 u.p.d.o.p. ma zastosowanie. Wyjątek przewiduje art. 16 ust. 1.");
    expect(entries.find((entry) => entry.key === "16 ust 1 ")?.act).toBeNull();
  });

  it("finds a provision of a list by the act asked", () => {
    const text = "UZASADNIENIE\nNaczelny Sąd Administracyjny zważył, co następuje. Organ naruszył art. 7, art. 77 § 1 i art. 80 k.p.a.";
    expect(provisionReferences(text, "art. 7", "Naczelny Sąd Administracyjny", "kodeks postępowania administracyjnego")).toHaveLength(1);
  });
});

describe("resolveActs: the act of a reference the text does not name at it", () => {
  const acts = (text: string): string[] => {
    const refs = [...text.matchAll(/[Aa]rt\.\s*\d+[a-z]{0,3}(?:\s*(?:ust\.|§)\s*\d+[a-z]{0,3})?(?:\s*pkt\s*\d+)?/gu)];
    return resolveActs(text, refs.map((match) => [match.index, match.index + match[0].length] as const)).map((act) => `${act.act}/${act.source}`);
  };

  it("takes a quoted provision's own act for the references inside the quote", () => {
    expect(acts("Zgodnie z art. 7 ust. 1 ustawy o VAT: „Przez dostawę towarów, dokonywaną przez podatnika na terytorium kraju w ramach jego działalności gospodarczej, o której mowa w art. 5 ust. 1 pkt 1, rozumie się przeniesienie prawa”."))
      .toEqual(["uptu/named", "uptu/sentence"]);
  });

  it("takes the act last cited for a statute's idiom, a list after it included", () => {
    expect(acts("Na mocy art. 41 ust. 1 ustawy o VAT, stawka wynosi 22%. Stawka dotyczy towarów, z zastrzeżeniem art. 83, art. 119 ust. 7 oraz art. 129 ust. 1."))
      .toEqual(["uptu/named", "uptu/sentence", "uptu/sentence", "uptu/sentence"]);
  });

  it("does not take it across another act named between", () => {
    expect(acts("Zgodnie z art. 41 ust. 1 ustawy o VAT stawka wynosi 22%. Kodeks cywilny stanowi o rzeczach. Rzeczy, o których mowa w art. 45, są przedmiotami."))
      .toEqual(["uptu/named", "kc/context"]);
  });

  it("takes the act a provision was cited with when it is cited again", () => {
    expect(acts("Zgodnie z art. 19 ust. 4 ustawy o podatku dochodowym od osób prawnych. W ocenie organu art. 19 ust. 4 ma zastosowanie."))
      .toEqual(["updop/named", "updop/sentence"]);
  });

  it("keys a tax treaty by the other state and points back to it, not to a contract", () => {
    expect(actIdentity(" umowy między Rządem Rzeczypospolitej Polskiej a Rządem Republiki Malty")).toBe("upo malt");
    expect(actIdentity(" umowy polsko-kanadyjskiej")).toBe("upo kana");
    expect(actIdentity(" Umowy z Cyprem")).toBe("upo cypr");
    expect(actIdentity(" umowy z Wnioskodawcą")).toBeNull();
    expect(acts("Zgodnie z art. 7 umowy między Polską a Maltą zyski podlegają. Zgodnie z art. 10 ust. 1 ww. Umowy dywidendy. Strony zawarły umowę najmu. Zgodnie z art. 3 umowy czynsz."))
      .toEqual(["upo malt/named", "upo malt/pointer", "null/null"]);
  });

  it("reads codes run into the next word or the number in copies", () => {
    expect(actIdentity(" kroi135 § 1 kro")).toBe("kro");
    expect(actIdentity(" Kcbieg przedawnienia")).toBe("kc");
    expect(actIdentity(" kw I uniewinnia")).toBe("kw");
    expect(acts("minimalne honorarium określone w art. 7091k.c.Omawiany przepis")).toEqual(["kc/named"]);
  });
});

describe("inferred acts: the forms and guards measured on CBOSA", () => {
  const acts = (text: string): string[] => {
    const refs = [...text.matchAll(/[Aa]rt\.\s*\d+[a-z]{0,3}(?:\s*(?:ust\.|§)\s*\d+[a-z]{0,3})?(?:\s*pkt\s*\d+)?/gu)];
    return resolveActs(text, refs.map((match) => [match.index, match.index + match[0].length] as const)).map((act) => `${act.act}/${act.source}`);
  };

  it.each([
    [" cyt. k.p.a.", "kpa"],
    [" cytowanej Ordynacji podatkowej", "op"],
    [" powołanego Kodeksu postępowania administracyjnego", "kpa"],
    [" Ordynacji, a także", "op"],
    [" Ordynacji wyborczej", null],
    [" P.w.", "praw wodn"],
    [" ustawy Prawo wodne", "praw wodn"],
    [" u.P.b.", "pb"],
    [" u.p.p.s.a.", "ppsa"],
    [" ab inito Karty Nauczyciela", "kn"],
    [" I Dyrektywy Rady z dnia 11 kwietnia 1967", "dyrektywa 67/227"],
    [" ustawy z dnia [...] r. o nabywaniu nieruchomości przez cudzoziemców", "ustawa o naby nier"],
    [" wspomnianego rozporządzenia z dnia 4 lutego 2014 r.", "rozporządzenie z 2014-02-04"],
    [" dyrektywy horyzontalnej", "dyrektywa hory"]
  ])("%s", (rest, key) => {
    expect(actIdentity(rest)).toBe(key);
  });

  it("does not infer an act for a provision the words right after it give to another act", () => {
    expect(acts("Zgodnie z art. 149 § 2 p.p.s.a. sąd orzeka o grzywnie. Organ naruszył art. 2 updr oraz art. 5 ustawy o VAT."))
      .toEqual(["ppsa/named", "ppsa/context", "uptu/named"]);
    expect(acts("Zgodnie z art. 90 § 1 K.k.s. zachodzi przesłanka do zastosowania art. 221 ust. 4 WKC. Dalej organ."))
      .toEqual(["kks/named", "kks/context"]);
  });

  it("takes for a bare \"ustawy\" the statute the ruling keeps naming, not the court's statute cited in passing", () => {
    const text = "Zgodnie z art. 2 ust. 4 ustawy - Prawo ochrony środowiska oraz art. 288 ust. 1 ustawy - Prawo ochrony środowiska, a także art. 281 ust. 1 ustawy - Prawo ochrony środowiska. "
      + "Sąd działa na podstawie art. 1 § 1 ustawy z dnia 25 lipca 2002 r. - Prawo o ustroju sądów administracyjnych. Zgodnie z art. 284 ust. 1 ustawy podmiot wnosi opłatę.";
    expect(acts(text).at(-1)).toBe("praw ochr środ/pointer");
  });
});
