import { afterEach, describe, expect, it } from "vitest";
import { detectLegalReferences, setArticleOracle } from "../src/finalization-gate.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

// A stand-in for the local copy: which act holds which article.
const held: Record<string, { eli: string; articles: string[] }> = {
  KC: { eli: "DU/2026/795", articles: ["483", "385¹", "6", "11"] },
  KPK: { eli: "DU/2026/490", articles: ["306"] },
  "ustawy o ochronie praw lokatorów": { eli: "DU/2023/725", articles: ["6", "6a", "11"] },
  "Prawa o adwokaturze": { eli: "DU/2024/1564", articles: ["95n"] }
};
const oracle = (act: string, claim: string) => {
  const entry = held[act] ?? Object.values(held).find((item) => item.eli === act);
  const number = /art\.\s*(\d+[a-z]*)/iu.exec(claim)?.[1];
  return entry && number ? { eli: entry.eli, has: entry.articles.includes(number) } : null;
};

afterEach(() => setArticleOracle(null));

// Live contract tests 2026-12-03/04 ("art. 6a" read as KC) and a disciplinary case ("art. 95n" as KPK).
describe("akt artykułu sprawdzany w kopii aktów", () => {
  it("pożyczony akt bez tego artykułu ustępuje jedynemu aktowi z odpowiedzi, który go ma", () => {
    setArticleOracle(oracle);
    const text = "Naprawy obciążają wynajmującego zgodnie z ustawy o ochronie praw lokatorów.\nKara narusza art. 483 KC, a naprawy reguluje art. 6a ust. 3.";
    const claims = detectLegalReferences(text).filter((reference) => reference.kind === "statute").map((reference) => reference.claim);
    expect(claims).toEqual(["art. 483 KC", "art. 6a ust. 3 DU/2023/725"]);
    const calls = planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);
    expect(calls).toContainEqual(["art. 6a ust. 3 DU/2023/725", "DU/2023/725"]);
  });

  it("akt, który ma artykuł, nie jest zmieniany; kilku kandydatów — bez zmiany", () => {
    setArticleOracle(oracle);
    // art. 11 is in KC and in the tenants' act: KC (borrowed, has it) stays.
    expect(detectLegalReferences("Zob. Prawa o adwokaturze i ustawy o ochronie praw lokatorów.\nart. 483 KC oraz art. 11.").filter((r) => r.kind === "statute").map((r) => r.claim)).toEqual(["art. 483 KC", "art. 11 KC"]);
  });

  it("bez kopii aktów artykuł z ustępem nie dostaje kodeksu, artykuł bez ustępu tak", () => {
    expect(detectLegalReferences("Kara narusza art. 483 KC, a naprawy reguluje art. 6a ust. 3.").filter((r) => r.kind === "statute").map((r) => r.claim)).toEqual(["art. 483 KC", "art. 6a ust. 3"]);
    expect(detectLegalReferences("Kara narusza art. 483 KC, a naprawy reguluje art. 662.").filter((r) => r.kind === "statute").map((r) => r.claim)).toEqual(["art. 483 KC", "art. 662 KC"]);
  });
});
