import { describe, expect, it } from "vitest";
import { IndependentReviewToolRuntime, MAX_REVIEW_ROUNDS, checkIsolation, newAuthorMarker, parseVerdict, reviewableDraft, reviewerInstructions, worseVerdict } from "./independent-review.js";
const draft = `${"Wnoszę o zasądzenie kwoty 12 000 zł wraz z odsetkami. ".repeat(10)}\n\nUzasadnienie: pozwany nie zapłacił faktury nr 1/2026.`;
function caseFiles() {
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
    const calls = [];
    return {
        calls,
        gateway: {
            stream: async (_provider, params) => {
                calls.push(params);
                return { fullText: answer };
            }
        }
    };
}
function runtime(marker, gateway) {
    return new IndependentReviewToolRuntime({
        gateway: gateway,
        provider: "anthropic",
        model: "claude-test",
        caseFiles: caseFiles(),
        aliasText: (_id, text) => text,
        marker,
        reviewerInstructions: { sedzia: "SĘDZIA.", red_team: "RED TEAM.", przeciwnik: "PRZECIWNIK." }
    });
}
describe("independent review (Gauntlet II.4, T16/T17)", () => {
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
        const body = JSON.parse(result.content);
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
            expect(call.messages[0].content).toContain("zapłaciłem 5 000 zł");
            expect(JSON.stringify(call)).not.toContain(marker);
        }
    });
    it("is NON_BLIND when the author's marker reaches the reviewer (T16)", async () => {
        const marker = newAuthorMarker();
        const fake = fakeGateway();
        const [result] = await runtime(marker, fake.gateway).runTools([
            { id: "t1", name: "independent_review", input: { draft: `${draft}\nZnacznik sesji autora: ${marker}` } }
        ]);
        const body = JSON.parse(result.content);
        expect(body.isolation).toBe("NON_BLIND");
        expect(body.isolationReasons).toContain("AUTHOR_MARKER_LEAKED");
    });
    it("starts a fresh call for each round and stops after the limit (T17, II.8)", async () => {
        const fake = fakeGateway("PEER-OK");
        const review = runtime(newAuthorMarker(), fake.gateway);
        const results = [];
        for (let round = 0; round <= MAX_REVIEW_ROUNDS; round += 1) {
            results.push(JSON.parse((await review.runTools([{ id: `t${round}`, name: "independent_review", input: { draft } }]))[0].content));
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
        const [judge, redTeam, opponent] = fake.calls.map((call) => call.messages[0].content);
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
                if (call === 2)
                    throw new Error("timeout");
                return { fullText: "Werdykt: PEER-STOP — zwrot pisma." };
            }
        };
        const body = JSON.parse((await runtime(newAuthorMarker(), gateway).runTools([{ id: "t1", name: "independent_review", input: { draft } }]))[0].content);
        expect(body).toMatchObject({ status: "PARTIAL", verdict: "PEER-STOP" });
        expect(body.reviews.red_team.status).toBe("FAILED");
        expect(body.note).toContain("red_team");
    });
    it("builds all three reviewers' instructions from the skills, adapted to a call without tools", () => {
        const { sedzia, red_team, przeciwnik } = reviewerInstructions((resource) => resource.endsWith("sedzia-referent.md")
            ? "---\nname: sedzia-referent\n---\nJesteś sędzią referentem."
            : resource.endsWith("red-team-strony.md")
                ? "---\nname: red-team-strony\n---\nPracujesz dla strony."
                : resource.endsWith("przeciwnik-procesowy.md")
                    ? "---\nname: przeciwnik-procesowy\n---\nJesteś pełnomocnikiem strony przeciwnej."
                    : "# MOD\n## 3. Role\nSR-1 PROFIL\n## 4. Raport\nformat\n## 5. Integracja\npipeline");
        expect(sedzia).toContain("Jesteś sędzią referentem.");
        expect(red_team).toContain("Pracujesz dla strony.");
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
