import { describe, expect, it } from "vitest";
import type { CaseFileAccess } from "./case-file-tool-runtime.js";
import {
  IndependentReviewToolRuntime,
  MAX_REVIEW_ROUNDS,
  checkIsolation,
  lastReviewVerdict,
  newAuthorMarker,
  parseVerdict,
  reviewableDraft,
  reviewerInstructions,
  worseVerdict
} from "./independent-review.js";

const draft = `${"Wnoszę o zasądzenie kwoty 12 000 zł wraz z odsetkami. ".repeat(10)}\n\nUzasadnienie: pozwany nie zapłacił faktury nr 1/2026.`;

function caseFiles(): CaseFileAccess {
  return {
    caseId: "case-1",
    listDocuments: async () => [
      { documentId: "doc_aaaaaaaaaaaaaaaaaaaaaaaa", totalPages: 2, chunks: 1 },
      { documentId: "doc_bbbbbbbbbbbbbbbbbbbbbbbb", totalPages: 1, chunks: 1 }
    ],
    search: async () => [],
    readChunks: async (documentId) => ({
      totalPages: 1,
      chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: documentId.startsWith("doc_a") ? "Faktura nr 1/2026 na 12 000 zł." : "Pismo pozwanego: zapłaciłem 5 000 zł przelewem." }]
    }),
    sharedKey: () => true
  };
}

function fakeGateway(answer = "| ATAK-1 | ISTOTNA | ... |\nPEER-UWAGI — brak dowodu doręczenia wezwania.") {
  const calls: Array<{ systemPrompt?: string; messages: Array<{ role: string; content: string }>; accountContinuity?: string }> = [];
  return {
    calls,
    gateway: {
      stream: async (_provider: unknown, params: { systemPrompt?: string; messages: Array<{ role: string; content: string }>; accountContinuity?: string }) => {
        calls.push(params);
        return { fullText: answer } as never;
      }
    }
  };
}

function runtime(marker: string, gateway: ReturnType<typeof fakeGateway>["gateway"]) {
  return new IndependentReviewToolRuntime({
    gateway: gateway as never,
    provider: "anthropic",
    model: "claude-test",
    caseFiles: caseFiles(),
    aliasText: (_id, text) => text,
    marker,
    reviewerInstructions: { sedzia: "SĘDZIA.", red_team: "RED TEAM.", przeciwnik: "PRZECIWNIK." }
  });
}

describe("independent review (Gauntlet II.4, T16/T17)", () => {
  it("runs the three roles side by side and reports them in the fixed order", async () => {
    let started = 0;
    let release = () => {};
    const all = new Promise<void>((resolve) => (release = resolve));
    const gateway = {
      stream: async (_provider: unknown, params: { systemPrompt?: string }) => {
        started += 1;
        if (started === 3) release();
        await all; // One after another this would never resolve.
        if (params.systemPrompt?.startsWith("SĘDZIA")) await new Promise((resolve) => setTimeout(resolve, 20));
        return { fullText: "PEER-UWAGI" } as never;
      }
    };
    const review = runtime(newAuthorMarker(), gateway as never);
    const [result] = await review.runTools([{ id: "t1", name: "independent_review", input: { draft } }]);
    expect(Object.keys(JSON.parse(result!.content).reviews)).toEqual(["sedzia", "red_team", "przeciwnik"]);
    expect(review.auditEvents().map((event) => event.role)).toEqual(["sedzia", "red_team", "przeciwnik"]);
  });

  it("reports the worst verdict of the last round, not the last reviewer's", () => {
    const event = (round: number, verdict: "PEER-OK" | "PEER-UWAGI" | "PEER-STOP") => ({ round, verdict });
    expect(lastReviewVerdict([])).toBeUndefined();
    expect(lastReviewVerdict([event(1, "PEER-STOP"), event(1, "PEER-UWAGI"), event(1, "PEER-OK")])).toBe("PEER-STOP");
    expect(lastReviewVerdict([event(1, "PEER-STOP"), event(2, "PEER-UWAGI"), event(2, "PEER-OK")])).toBe("PEER-UWAGI");
  });

  it("cuts the working part of the draft", () => {
    const { text, cutWorkingPart } = reviewableDraft(`${draft}\n\n## CZĘŚĆ ROBOCZA\nNasza najmocniejsza teza to...`);
    expect(cutWorkingPart).toBe(true);
    expect(text).not.toContain("najmocniejsza");
  });

  it("is BLIND: three isolated roles, one fresh message each, no account continuity, the author's marker absent, all documents read by the app", async () => {
    const marker = newAuthorMarker();
    const fake = fakeGateway();
    const review = runtime(marker, fake.gateway);
    expect(review.systemPromptAppendix()).toContain(marker);
    const [result] = await review.runTools([{ id: "t1", name: "independent_review", input: { draft } }]);
    const body = JSON.parse(result!.content);
    expect(body).toMatchObject({ status: "OK", isolation: "BLIND", verdict: "PEER-UWAGI", documentsSeen: 2 });
    expect(body.reviews.sedzia.verdict).toBe("PEER-UWAGI");
    expect(body.reviews.red_team.verdict).toBe("PEER-UWAGI");
    expect(body.reviews.przeciwnik.verdict).toBe("PEER-UWAGI");
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls.map((call) => call.systemPrompt)).toEqual(["SĘDZIA.", "RED TEAM.", "PRZECIWNIK."]);
    for (const call of fake.calls) {
      expect(call.messages).toHaveLength(1);
      expect(call.accountContinuity).toBe("none");
      // The opponent's document reaches each reviewer although the author never selected it.
      expect(call.messages[0]!.content).toContain("zapłaciłem 5 000 zł");
      expect(JSON.stringify(call)).not.toContain(marker);
    }
  });

  it("is NON_BLIND when the author's marker reaches the reviewer (T16)", async () => {
    const marker = newAuthorMarker();
    const fake = fakeGateway();
    const [result] = await runtime(marker, fake.gateway).runTools([
      { id: "t1", name: "independent_review", input: { draft: `${draft}\nZnacznik sesji autora: ${marker}` } }
    ]);
    const body = JSON.parse(result!.content);
    expect(body.isolation).toBe("NON_BLIND");
    expect(body.isolationReasons).toContain("AUTHOR_MARKER_LEAKED");
  });

  it("starts a fresh call for each round and stops after the limit (T17, II.8)", async () => {
    const fake = fakeGateway("PEER-OK");
    const review = runtime(newAuthorMarker(), fake.gateway);
    const results = [];
    for (let round = 0; round <= MAX_REVIEW_ROUNDS; round += 1) {
      results.push(JSON.parse((await review.runTools([{ id: `t${round}`, name: "independent_review", input: { draft } }]))[0]!.content));
    }
    expect(fake.calls).toHaveLength(MAX_REVIEW_ROUNDS * 3);
    expect(fake.calls.every((call) => call.messages.length === 1)).toBe(true);
    expect(results.at(-1)).toMatchObject({ status: "BLOCKED", error: "MAX_REVIEW_ROUNDS" });
  });

  it("flags passed history and parses verdicts", () => {
    expect(checkIsolation({ systemPrompt: "x", messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }, "M").reasons).toContain("HISTORY_PASSED");
    expect(parseVerdict("Werdykt: **PEER-STOP** — termin")).toBe("PEER-STOP");
    expect(parseVerdict("brak")).toBe("UNKNOWN");
    // The verdict line comes last; the scale quoted earlier in the report does not count.
    expect(parseVerdict("Skala: PEER-OK / PEER-UWAGI / PEER-STOP\nWerdykt: PEER-UWAGI")).toBe("PEER-UWAGI");
    expect(worseVerdict(["PEER-OK", "PEER-UWAGI"])).toBe("PEER-UWAGI");
    expect(worseVerdict(["PEER-STOP", "PEER-OK"])).toBe("PEER-STOP");
    expect(worseVerdict(["PEER-OK", "UNKNOWN"])).toBe("UNKNOWN");
  });

  it("gives the user's decisions to the red team only, and the verified citations to every role (F-245 R-4, R-7)", async () => {
    const fake = fakeGateway();
    await runtime(newAuthorMarker(), fake.gateway).runTools([
      { id: "t1", name: "independent_review", input: { draft, verified: "art. 6 k.c. — ELI", decisions: "Wątek X zostaje; limit 11 stron." } }
    ]);
    const [judge, redTeam, opponent] = fake.calls.map((call) => call.messages[0]!.content);
    expect(judge).toContain("art. 6 k.c. — ELI");
    expect(redTeam).toContain("art. 6 k.c. — ELI");
    expect(opponent).toContain("art. 6 k.c. — ELI");
    expect(judge).not.toContain("limit 11 stron");
    expect(opponent).not.toContain("limit 11 stron");
    expect(redTeam).toContain("limit 11 stron");
  });

  it("reports the worse verdict and a partial result when one role fails", async () => {
    let call = 0;
    const gateway = {
      stream: async () => {
        call += 1;
        if (call === 2) throw new Error("timeout");
        return { fullText: "Werdykt: PEER-STOP — zwrot pisma." } as never;
      }
    };
    const body = JSON.parse((await runtime(newAuthorMarker(), gateway as never).runTools([{ id: "t1", name: "independent_review", input: { draft } }]))[0]!.content);
    expect(body).toMatchObject({ status: "PARTIAL", verdict: "PEER-STOP" });
    expect(body.reviews.red_team.status).toBe("FAILED");
    expect(body.note).toContain("red_team");
  });

  it("builds all three reviewers' instructions from the skills, adapted to a call without tools", () => {
    const { sedzia, red_team, przeciwnik } = reviewerInstructions((resource) =>
      resource.endsWith("sedzia-referent.md")
        ? "---\nname: sedzia-referent\n---\nJesteś sędzią referentem."
        : resource.endsWith("red-team-strony.md")
          ? "---\nname: red-team-strony\n---\nPracujesz dla strony."
          : resource.endsWith("przeciwnik-procesowy.md")
            ? "---\nname: przeciwnik-procesowy\n---\nJesteś pełnomocnikiem strony przeciwnej."
            : resource === "JUR:pisma-zadania-uboczne"
              ? "Lista: rekompensata"
              : "# MOD\n## 3. Role\nSR-1 PROFIL\n## 4. Raport\nformat\n## 5. Integracja\npipeline"
    );
    expect(sedzia).toContain("Jesteś sędzią referentem.");
    expect(red_team).toContain("Pracujesz dla strony.");
    // The list of accessory claims goes to the two who judge the demands, not to the opponent.
    expect([sedzia, red_team, przeciwnik].map((text) => text.includes("Lista: rekompensata"))).toEqual([true, true, false]);
    expect(przeciwnik).toContain("Jesteś pełnomocnikiem strony przeciwnej.");
    expect(przeciwnik).toContain("ZGODNE / NADINTERPRETACJA / BRAK ŹRÓDŁA");
    for (const text of [sedzia, red_team, przeciwnik]) {
      expect(text).toContain("R-8");
      expect(text).toContain("R-9");
      expect(text).toContain("R-12");
      expect(text).toContain("R-14");
      expect(text).toContain("R-16");
      expect(text).toContain("SR-1 PROFIL");
      expect(text).not.toContain("pipeline");
      expect(text).not.toContain("name: ");
      expect(text).toContain("DO SPRAWDZENIA W ELI");
      expect(text).toContain("nie znaleziono w przekazanym materiale");
    }
    expect(sedzia).toContain("R-6");
    expect(red_team).toContain("R-7");
  });
});

describe("reviewers' research tools (user 2026-12-20)", () => {
  it("gives each reviewer the case files, the acts and fetching, records what it called, never the review tool itself", async () => {
    const { CaseFileToolRuntime } = await import("./case-file-tool-runtime.js");
    const files = new CaseFileToolRuntime(caseFiles(), { inContext: new Map(), prefixFor: () => "D01", namespace: (text) => text, markPages: (text) => text });
    const acts = {
      schemas: () => [
        { type: "function" as const, function: { name: "read_core_law_article", description: "art.", parameters: {} } },
        { type: "function" as const, function: { name: "independent_review", description: "x", parameters: {} } }
      ],
      runTools: async (calls: Array<{ id: string }>) => calls.map((call) => ({ tool_use_id: call.id, content: "Art. 217. § 1. Kto uderza człowieka..." }))
    };
    const seen: Array<{ tools: Array<{ function: { name: string } }> | undefined; systemPrompt: string | undefined; results: string[] }> = [];
    const gateway = {
      stream: async (_provider: unknown, params: { systemPrompt?: string; tools?: Array<{ function: { name: string } }>; runTools?: (calls: Array<{ id: string; name: string; input: Record<string, unknown> }>) => Promise<Array<{ content: string }>> }) => {
        const results = params.runTools
          ? (await params.runTools([
              { id: "r1", name: "read_case_file", input: { documentId: "doc_bbbbbbbbbbbbbbbbbbbbbbbb", chunks: [1] } },
              { id: "r2", name: "read_core_law_article", input: { act: "KK", article: "217" } }
            ])).map((result) => result.content)
          : [];
        seen.push({ tools: params.tools, systemPrompt: params.systemPrompt, results });
        return { fullText: "Sprawdzone read_core_law_article.\nPEER-OK" } as never;
      }
    };
    const review = new IndependentReviewToolRuntime({
      gateway: gateway as never,
      provider: "anthropic",
      model: "claude-test",
      caseFiles: caseFiles(),
      aliasText: (_id, text) => text,
      marker: newAuthorMarker(),
      reviewerInstructions: { sedzia: "SĘDZIA.", red_team: "RED TEAM.", przeciwnik: "PRZECIWNIK." },
      researchTools: [files, acts]
    });
    const [result] = await review.runTools([{ id: "t1", name: "independent_review", input: { draft } }]);
    const body = JSON.parse(result!.content);
    expect(body).toMatchObject({ status: "OK", isolation: "BLIND", verdict: "PEER-OK" });
    expect(seen).toHaveLength(3);
    for (const call of seen) {
      const names = call.tools!.map((tool) => tool.function.name);
      expect(names).toEqual(expect.arrayContaining(["list_case_files", "search_case_files", "read_case_file", "read_core_law_article"]));
      expect(names).not.toContain("independent_review");
      expect(call.systemPrompt).toContain("# NARZĘDZIA RECENZENTA");
      expect(call.systemPrompt).toContain("read_core_law_article");
      // Only tools that exist are named: no fetching tool was given.
      expect(call.systemPrompt).not.toContain("verify_legal_reference");
      expect(call.results[0]).toContain("zapłaciłem 5 000 zł");
      expect(call.results[1]).toContain("Art. 217");
    }
    expect(body.reviews.sedzia.toolCalls).toEqual(["read_case_file", "read_core_law_article"]);
    expect(review.auditEvents().every((event) => event.toolCalls?.length === 2)).toBe(true);
  });

  it("reviews from the message alone when the provider has no tool calling", async () => {
    const calls: Array<{ tools?: unknown; systemPrompt?: string }> = [];
    const gateway = {
      stream: async (_provider: unknown, params: { tools?: unknown; systemPrompt?: string }) => {
        calls.push(params);
        if (params.tools) throw Object.assign(new Error("Provider x does not support tool calling."), { code: "TOOLS_UNSUPPORTED" });
        return { fullText: "PEER-UWAGI" } as never;
      }
    };
    const review = new IndependentReviewToolRuntime({
      gateway: gateway as never,
      provider: "anthropic",
      model: "claude-test",
      caseFiles: caseFiles(),
      aliasText: (_id, text) => text,
      marker: newAuthorMarker(),
      reviewerInstructions: { sedzia: "SĘDZIA.", red_team: "RED TEAM.", przeciwnik: "PRZECIWNIK." },
      researchTools: [{ schemas: () => [{ type: "function", function: { name: "search_core_law", description: "", parameters: {} } }], runTools: async () => [] }]
    });
    const [result] = await review.runTools([{ id: "t1", name: "independent_review", input: { draft } }]);
    expect(JSON.parse(result!.content)).toMatchObject({ status: "OK", verdict: "PEER-UWAGI" });
    expect(calls.filter((call) => !call.tools).map((call) => call.systemPrompt)).toEqual(["SĘDZIA.", "RED TEAM.", "PRZECIWNIK."]);
  });
});
