import { describe, expect, it } from "vitest";
import { joinProvisionResults, provisionCalls, LegalVerificationToolRuntime } from "../src/verification-tool-runtime.js";
import { sourcedArticlesFromToolResult } from "../src/quick-legal-question.js";

const NAME = "verify_legal_reference";

describe("several provisions of one act in one verification call", () => {
  it("splits the call into single checks, each naming its act", () => {
    const parts = provisionCalls({ id: "c1", name: NAME, input: { kind: "statute", act: "KC", asOf: "2025-01-20", claims: ["art. 58", "art. 65 § 2 KC", "art. 353¹", "art. 58"] } })!;
    expect(parts.map((part) => part.input)).toEqual([
      { kind: "statute", act: "KC", asOf: "2025-01-20", claim: "art. 58 KC" },
      { kind: "statute", act: "KC", asOf: "2025-01-20", claim: "art. 65 § 2 KC" },
      { kind: "statute", act: "KC", asOf: "2025-01-20", claim: "art. 353¹ KC" }
    ]);
    expect(new Set(parts.map((part) => part.id)).size).toBe(3);
  });

  it("keeps the claim of an act given by its title and leaves an ordinary call alone", () => {
    const title = "ustawa z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";
    expect(provisionCalls({ id: "c", name: NAME, input: { kind: "statute", act: title, claims: ["art. 7 ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych"] } })!.map((part) => part.input.claim))
      .toEqual(["art. 7 ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych"]);
    expect(provisionCalls({ id: "c", name: NAME, input: { claim: "art. 5 KC", kind: "statute", act: "KC" } })).toBeNull();
    expect(provisionCalls({ id: "c", name: NAME, input: { claim: "art. 5 KC", kind: "statute", act: "KC", claims: [] } })!.map((part) => part.input.claim)).toEqual(["art. 5 KC"]);
  });

  it("says once what the checks share and keeps each status, wording and marker", () => {
    const one = (claim: string, status: string) => JSON.stringify({ claim, status, act: { eli: "DU/2026/795" }, evidence: `tekst ${claim}`, marker: `m ${claim}`, instruction: "i" });
    const joined = JSON.parse(joinProvisionResults([one("art. 58 KC", "VERIFIED"), one("art. 59 KC", "VERIFIED")])) as { act: unknown; instruction: string; results: Array<Record<string, unknown>> };
    expect(joined.act).toEqual({ eli: "DU/2026/795" });
    expect(joined.instruction).toBe("i");
    expect(joined.results).toEqual([
      { claim: "art. 58 KC", status: "VERIFIED", evidence: "tekst art. 58 KC", marker: "m art. 58 KC" },
      { claim: "art. 59 KC", status: "VERIFIED", evidence: "tekst art. 59 KC", marker: "m art. 59 KC" }
    ]);
    const mixed = JSON.parse(joinProvisionResults([one("art. 58 KC", "VERIFIED"), JSON.stringify({ status: "DENIED", error: "X" })])) as { act?: unknown; results: unknown[] };
    expect(mixed.act).toBeUndefined();
    expect(mixed.results).toHaveLength(2);
  });

  it("answers every call of the round under its own id and asks each provision once", async () => {
    const asked: string[] = [];
    const runtime = Object.create(LegalVerificationToolRuntime.prototype) as LegalVerificationToolRuntime;
    Object.assign(runtime, {
      answered: new Map(),
      timedFresh: async (call: { id: string; input: { claim: string } }) => {
        asked.push(call.input.claim);
        return [{ tool_use_id: call.id, content: JSON.stringify({ claim: call.input.claim, status: "VERIFIED" }) }];
      }
    });
    const results = await runtime.runTools([
      { id: "a", name: NAME, input: { kind: "statute", act: "KC", claims: ["art. 58", "art. 65 § 2"] } },
      { id: "b", name: NAME, input: { kind: "statute", act: "KC", claim: "art. 58 KC" } }
    ]);
    expect(results.map((result) => result.tool_use_id)).toEqual(["a", "b"]);
    expect(asked.sort()).toEqual(["art. 58 KC", "art. 65 § 2 KC"]);
    expect(sourcedArticlesFromToolResult(NAME, results[0]!.content)).toEqual(["58", "65"]);
    expect(JSON.parse(results[1]!.content).claim).toBe("art. 58 KC");
  });
});
