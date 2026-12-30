import { describe, expect, it } from "vitest";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

// The act of an article is the one named right after it: "art. 6 … RODO" on a line that also
// has "art. 415 KC" was verified as art. 6 KC and got KC's ✅ next to the RODO provision.
describe("akt powołanego artykułu w automatycznej weryfikacji", () => {
  it("akt UE do weryfikacji UE, akt nazwany słownie bez cudzego skrótu z wiersza", () => {
    const text = "Podstawą jest art. 6 ust. 1 lit. f RODO, a także art. 5 AI Act oraz art. 10 ust. 2 dyrektywy 2008/48/WE i art. 415 KC, art. 4 ustawy o VAT.";
    const calls = planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);
    // Powołanie z ustępem (test 500: "art. 6 ust. 4 ustawy o ..." wykrywane jako samo "art. 6"):
    // weryfikator UE sprawdza też ustęp (claimedUnitState).
    expect(calls).toEqual([
      ["art. 6 ust. 1", "32016R0679"],
      ["art. 5", "32024R1689"],
      ["art. 10 ust. 2", "32008L0048"],
      ["art. 415 KC", "KC"],
      // An act in words goes by its title (verify_legal_reference resolves it or denies it).
      ["art. 4 ustawy o VAT", "ustawy o VAT"]
    ]);
  });

  it("litera po punkcie nie odcina aktu od przepisu", () => {
    const calls = (text: string) => planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);
    expect(calls("Malowanie: art. 6b ust. 2 pkt 9 lit. a ustawy o ochronie praw lokatorów.")).toEqual([["art. 6b ust. 2 pkt 9 ustawy o ochronie praw lokatorów", "ustawy o ochronie praw lokatorów"]]);
    expect(calls("Zob. art. 6b ust. 2 pkt 9 lit. a i b ustawy o ochronie praw lokatorów.")).toHaveLength(1);
  });

  it("artykuł bez aktu w wierszu z jednym skrótem nadal dostaje ten skrót", () => {
    const calls = planAutomaticLegalVerification("Zgodnie z art. 415 i art. 361 KC sprawca odpowiada.", new VerificationLedger()).calls.map((call) => call.input.act);
    expect(calls).toEqual(["KC", "KC"]);
  });

  it("artykuł bez aktu nie przejmuje skrótu innego artykułu z dalszej części wiersza (C12-018)", () => {
    const plan = (text: string) =>
      planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);
    expect(plan("Zapis jest sprzeczny z art. 6 ust. 4 i nie wiąże (art. 58 § 1 i § 3 k.c.).")).toEqual([["art. 58 § 1 KC", "KC"]]);
    // Akt przed artykułem w tym samym wierszu nadal się liczy.
    expect(plan("Według KC art. 58 § 1 dotyczy nieważności.").map(([, act]) => act)).toEqual(["KC"]);
  });
});

describe("akt zamykający wyliczenie artykułów (test umowy na żywo 2026-12-03)", () => {
  const plan = (text: string) =>
    planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);

  it("art. 6a i art. 6b ustawy o … to ta ustawa dla obu, nie KC z tego samego wiersza", () => {
    expect(plan("Wynajmującego obciążają naprawy (art. 6a i art. 6b ustawy o ochronie praw lokatorów), a klauzula narusza art. 385¹ § 1 KC.")).toEqual([
      ["art. 6a ustawy o ochronie praw lokatorów", "ustawy o ochronie praw lokatorów"],
      ["art. 6b ustawy o ochronie praw lokatorów", "ustawy o ochronie praw lokatorów"],
      ["art. 385^1 § 1 KC", "KC"]
    ]);
    // With units: art. 11 exists in KC too, so a wrong act was "verified" there before.
    expect(plan("Zob. art. 8a ust. 1, art. 11 ust. 2 ustawy o ochronie praw lokatorów oraz art. 673 § 3 KC.").map(([, act]) => act)).toEqual([
      "ustawy o ochronie praw lokatorów",
      "ustawy o ochronie praw lokatorów",
      "KC"
    ]);
  });

  it("skrót aktu z mapy (OchrLok, PrBud) i u.o.p.l. to ten akt, nie KC z wiersza (test umowy 2026-12-04)", () => {
    expect(plan("Podwyżka wymaga art. 8a ust. 1 OchrLok, a kara narusza art. 483 § 1 KC.")).toEqual([
      ["art. 8a ust. 1", "OchrLok"],
      ["art. 483 § 1 KC", "KC"]
    ]);
    expect(plan("Zob. art. 48 PrBud oraz art. 6 ust. 4 u.o.p.l. i art. 58 KC.").map(([, act]) => act)).toEqual(["PrBud", "ustawy o ochronie praw lokatorów", "KC"]);
  });

  it("wyliczenie zamknięte skrótem nadal daje ten skrót", () => {
    expect(plan("Zgodnie z art. 415 i art. 361 KC sprawca odpowiada.").map(([, act]) => act)).toEqual(["KC", "KC"]);
  });
});

describe("akt przepisu z ustaw już odczytanych w rozmowie (user 2026-12-04)", () => {
  const verified = (claim: string, eli: string) => ({
    claim, kind: "statute" as const, status: "VERIFIED" as const, currentEli: eli,
    sourceUrl: `https://api.sejm.gov.pl/eli/acts/${eli}/text.html`, fetchedAt: "2026-12-04T08:00:00.000Z"
  });

  it("goły artykuł odczytany w rozmowie w jednym akcie to ten akt, nie KC z wiersza", () => {
    const ledger = new VerificationLedger();
    ledger.add(verified("art. 8a ust. 1 ustawy o ochronie praw lokatorów", "DU/2023/725"));
    const calls = planAutomaticLegalVerification("Termin wynika z art. 8a ust. 2, a kara z art. 483 § 1 KC.", ledger).calls.map((call) => [call.input.claim, call.input.act]);
    expect(calls).toEqual([
      ["art. 8a ust. 2", "DU/2023/725"],
      ["art. 483 § 1 KC", "KC"]
    ]);
  });

  it("ten sam numer odczytany w dwóch aktach nie wskazuje żadnego", () => {
    const ledger = new VerificationLedger();
    ledger.add(verified("art. 6 ust. 1 ustawy o ochronie praw lokatorów", "DU/2023/725"));
    ledger.add(verified("art. 6 KC", "DU/2026/795"));
    const plan = planAutomaticLegalVerification("Zob. art. 6 ust. 4, a kara z art. 483 § 1 KC.", ledger);
    expect(plan.calls.map((call) => call.input.claim)).toEqual(["art. 483 § 1 KC"]);
  });
});

describe("bramka końcowa: akt UE po artykule nie dostaje skrótu polskiego aktu z odpowiedzi", async () => {
  const { detectLegalReferences } = await import("../src/finalization-gate.js");
  it("art. 5 AI Act zostaje bez KC; art. 481 § 1 dostaje jedyny akt odpowiedzi", () => {
    const claims = detectLegalReferences("Szkoda: art. 415 KC.\n\nZakazane praktyki określa art. 5 AI Act.\n\nOdsetki: art. 481 § 1.")
      .filter((reference) => reference.kind === "statute")
      .map((reference) => reference.claim);
    expect(claims).toEqual(["art. 415 KC", "art. 5", "art. 481 § 1 KC"]);
  });
});

// Citation parsing as linkers read it (eyecite, LexNLP, ELI linkers): the whole unit chain, the act
// set before its articles, an explicit anaphor, document markers and quotation marks between.
describe("akt powołania według składni cytatu", () => {
  const acts = (text: string) => planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [String(call.input.claim), String(call.input.act)]);

  it("dalsze jednostki tego samego powołania przed aktem: zd., „i 2”, „i pkt 2”, same numery artykułów", () => {
    const act = (text: string) => acts(text)[0]?.[1];
    expect(act("Wniosek na podstawie art. 327 § 1 zd. 2 KPK.")).toBe("KPK");
    expect(act("Obraza art. 307 § 1 i 2 KPK.")).toBe("KPK");
    expect(act("Oś (art. 17 § 1 pkt 1 i pkt 2 KPK):")).toBe("KPK");
    expect(act("Art. 91, 90 i 93 Prawa o adwokaturze odczytano w ELI.")).toMatch(/^Prawa o adwokaturze/u);
  });

  it("łańcuch „w zw. z” zamknięty aktem: akt obu artykułów", () => {
    expect(acts("Obrazę art. 17 § 1 pkt 2 w zw. z art. 17 § 1 pkt 1 KPK.").map(([, act]) => act)).toEqual(["KPK", "KPK"]);
  });

  it("akt przed artykułami: „OchrLok (art. 6, …)”, „(u.o.p.l., art. 6, …)”, „Dz.U. … poz. …, art. 4”", () => {
    expect(acts("WYJ-GATE: OchrLok (art. 6, 8a, 10, 11), stan na 1.03.2026")[0]).toEqual(["art. 6", "OchrLok"]);
    expect(acts("**WYJ-GATE** (u.o.p.l., art. 6, 11, 19f)")[0]?.[1]).toMatch(/ochronie praw lokatorów/u);
    expect(acts("- S4: Dz.U. 2026 poz. 1290, art. 4 (opisany wyżej).").find(([claim]) => claim === "art. 4")).toEqual(["art. 4", "DU/2026/1290"]);
    // Words before the act: not the act set before the article ("Reżim: KC i KPC, art. 6" names two).
    expect(acts("Reżim: KC i KPC, art. 6 ustala kaucję.").find(([claim]) => /^art\. 6/u.test(claim ?? ""))).toBeUndefined();
  });

  it("wyraźna anafora „tej ustawy”: ostatni akt nazwany wcześniej w wierszu", () => {
    expect(acts("Art. 415 KC oraz art. 6a ustawy o ochronie praw lokatorów i art. 10 tej ustawy.").at(-1)).toEqual(["art. 10 ustawy o ochronie praw lokatorów", "ustawy o ochronie praw lokatorów"]);
  });

  it("znacznik dokumentu, przypis, cudzysłów i OCR „$” między artykułem a aktem", () => {
    expect(acts("Art. 481 § 2 [[LEXDOCREF:docref_4]]¹ KC stanowi: „Maksymalna wysokość odsetek”.")[0]?.[1]).toBe("KC");
    expect(acts("znamiona czynu określonego w art. 190a”[[LEXDOCREF:docref_6]] Kodeksu karnego.")[0]?.[1]).toBe("KK");
    expect(acts("znamiona czynu z „art. 190a $ 1 Kodeksu karnego” [OCR: „$” = „§”];")[0]?.[1]).toBe("KK");
  });

  it("akt wpisany w powołaniu wygrywa z aktem pożyczonym z wiersza", () => {
    expect(acts("Art. 415 KC. Przebudować § 9 ust. 1 na tryby z art. 8a, 10 i 11 OchrLok.").find(([claim]) => /^art\. 8a/u.test(claim ?? ""))?.[1]).toBe("OchrLok");
  });
});
