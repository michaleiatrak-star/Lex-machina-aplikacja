import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderAdapter, ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor, SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";
import { reviewableDraft, reviewReportSection } from "../src/independent-review.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

// User 2026-12-20: the reviewers as in the chat. At W3.7 (CP-PEER) the three isolated reviewers run
// even when the author does not call them, and a chat without a case gets them with its documents.
const DR = "dr-03-prawo-karne-wykroczenia-egzekucja";
const DOC = "doc_bbbbbbbbbbbbbbbbbbbbbbbb";
const corpus = new LexSkillRegistry(CORPUS);
corpus.scan();
const verification = (() => ({ schemas: () => [], systemPromptAppendix: () => "", auditEvents: () => [], async runTools(calls: Array<{ id: string }>) { return calls.map((call) => ({ tool_use_id: call.id, content: "{}" })); } })) as never;

const DRAFT = `WNIOSEK DOWODOWY\n${"Wnoszę o dopuszczenie dowodu z przesłuchania świadka na okoliczność przebiegu zdarzenia w barze w dniu 3 maja 2026 r. ".repeat(4)}`;
// The model closes with the disclaimer: the application's section goes before it, or it was cut off with it
// (live pleading 2026-12-22).
const CLOSING = "---\n⚖️ **Zastrzeżenie:** Niniejsza analiza ma charakter informacyjny. Nie stanowi\nporady prawnej ani opinii prawnej w rozumieniu art. 4 ust. 1 ustawy z dnia 26 maja 1982 r.\n– Prawo o adwokaturze ani art. 6 ust. 1 ustawy z dnia 6 lipca 1982 r. o radcach prawnych.";
const VICTIM = "PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA (POKRZYWDZONEGO)\nPokrzywdzony zeznaje: W dniu 3 maja 2026 r. podejrzany uderzył mnie pięścią w twarz.";

describe("independent review at W3.7", () => {
  it("runs the three reviewers when the author did not, and puts their reports in the answer", async () => {
    const reviewers: string[] = [];
    const answerTools: string[] = [];
    const adapter: ProviderAdapter = {
      id: "openai",
      label: "peer",
      capabilities: { streaming: true, tools: true, reasoning: false, modelDiscovery: false },
      async stream(received: ProviderStreamParams) {
        const system = received.systemPrompt ?? "";
        if (/WARUNKI TEJ RECENZJI/u.test(system)) {
          reviewers.push(system.slice(0, 200));
          return { fullText: `Raport recenzenta ${reviewers.length}.\nPEER-${reviewers.length === 3 ? "UWAGI" : "OK"}` };
        }
        answerTools.push(...(received.tools ?? []).map((tool) => tool.function.name));
        return { fullText: "RAPORT W3\nSTATUS PISMA: ⚠️ DRAFT — NIEZWERYFIKOWANY\nREJESTR KROKÓW: W3.7 wykonany\n\n" + CLOSING };
      }
    };
    const providers = new ProviderRegistry();
    providers.register(adapter);
    const executor = new SafeSessionExecutor(corpus, new ProviderGateway(providers), undefined, verification);
    const result = await executor.execute({
      query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}\nWykonaj recenzję końcową pisma.`,
      documentAttachments: [{ documentId: DOC, sourceScope: "CHAT_UPLOAD", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: VICTIM }] }],
      processWorkflowContext: { stage: "W3", checkpoint: "CP-PEER", mode: "AUTO", draft: { version: 1, source: "PIPELINE", stage: "W3", text: DRAFT } },
      provider: "openai",
      model: "account/openai/default",
      primarySkill: DR,
      mode: "PRAWNIK"
    } as never);
    const events = result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? [];
    expect(answerTools).toContain("independent_review");
    expect(reviewers).toHaveLength(3);
    expect(new Set(reviewers).size).toBe(3);
    expect(events.find((event) => event.target === "PEER_REVIEW_BY_APPLICATION")?.status).toBe("OK");
    expect(events.filter((event) => event.target === "INDEPENDENT_REVIEW")).toHaveLength(3);
    expect(result.answer ?? "").toContain("RECENZJA NIEZALEŻNA");
    expect(result.answer ?? "").toContain("Werdykt łączny: PEER-UWAGI");
  }, 120_000);

  it.each(["W2", "W3"] as const)("a %s step's pleading gets the application's check of its form and quotes", async (stage) => {
    const pleading = DRAFT.replace("WNIOSEK DOWODOWY", "WNIOSEK DOWODOWY\n\nPokrzywdzony zeznał: „podejrzany uderzył mnie pięścią w twarz”.");
    const adapter: ProviderAdapter = {
      id: "openai",
      label: "check",
      capabilities: { streaming: true, tools: true, reasoning: false, modelDiscovery: false },
      async stream() {
        return { fullText: `Krok wykonany.\n\n=== PISMO ===\n${pleading}\n=== KONIEC PISMA ===\n\nSTATUS PISMA: ⚠️ DRAFT\n\n${CLOSING}` };
      }
    };
    const providers = new ProviderRegistry();
    providers.register(adapter);
    const executor = new SafeSessionExecutor(corpus, new ProviderGateway(providers), undefined, verification);
    const result = await executor.execute({
      query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: ["pisma-procesowe-v3"], caseType: ["pisma-procesowe-v3"] })}\nKontynuuj pismo.`,
      documentAttachments: [{ documentId: DOC, sourceScope: "CHAT_UPLOAD", chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: VICTIM }] }],
      processWorkflowContext: { stage, checkpoint: stage === "W2" ? "CP-ATAK" : "CP-AUDYT", mode: "AUTO", draft: { version: 1, source: "PIPELINE", stage, text: DRAFT } },
      provider: "openai",
      model: "account/openai/default",
      primarySkill: DR,
      mode: "PRAWNIK"
    } as never);
    expect(result.answer ?? "").toContain("## KONTROLA FORMY I CYTATÓW (uruchomiona przez aplikację)");
    expect(result.answer ?? "").toContain("Cytaty porównane z aktami: 1, nieznalezione w aktach: 0.");
  }, 120_000);

  it("formats a failed role without letting the author stand in for it", () => {
    const section = reviewReportSection(JSON.stringify({ verdict: "UNKNOWN", isolation: "BLIND", reviews: { sedzia: { status: "OK", verdict: "PEER-OK", review: "ok" }, red_team: { status: "FAILED", error: "timeout" } } }));
    expect(section).toContain("### Sędzia referent — PEER-OK");
    expect(section).toContain("Red team strony — nie powiodła się (timeout)");
  });

  it("says the remarks are not in the letter yet; the reviewers get it without the application's marks", () => {
    const section = (verdict: string) => reviewReportSection(JSON.stringify({ verdict, isolation: "BLIND", reviews: { sedzia: { status: "OK", verdict, review: "ok" } } }));
    expect(section("PEER-UWAGI")).toContain("Wprowadź uwagi recenzentów");
    expect(section("PEER-OK")).not.toContain("Wprowadź uwagi recenzentów");
    expect(reviewableDraft("Odsetki od 25 kwietnia [[LEXDOCREF:docref_4]] (art. 481 § 1 k.c. ✅ [VER: https://x.pl/a.pdf#page=4, 2026-11-19, ŹRÓDŁO: RAG]).").text)
      .toBe("Odsetki od 25 kwietnia (art. 481 § 1 k.c.).");
  });
});
