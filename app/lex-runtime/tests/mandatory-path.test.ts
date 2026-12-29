import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import type { VerificationLedger } from "../src/verification-ledger.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import {
  evaluateMandatoryPath,
  foreignJurisdiction,
  loadMandatoryPathModel,
  pathProfile,
  messageTriggeredResources,
  preloadForTurn,
  type TurnFacts
} from "../src/mandatory-path.js";
import { detectQueryMode, parseModeSignals } from "../src/query-mode.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const read = (resource: string) => {
  try {
    return fs.readFileSync(path.join(CORPUS, resource), "utf8");
  } catch {
    return null;
  }
};
const model = loadMandatoryPathModel(read);
const signals = parseModeSignals(read("prawny-router-v3/references/KROK1-detekcja.md")!);

describe("LAIK / PRAWNIK at the entry (KROK 1 signals)", () => {
  it("decides from the content of the question", () => {
    expect(detectQueryMode("Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.", signals, null)).toMatchObject({ mode: "PRAWNIK", decision: "PRAWNIK" });
    expect(detectQueryMode("Proszę o analizę art. 415 KC", signals, null).mode).toBe("PRAWNIK");
    expect(detectQueryMode("Dostałem pismo z sądu i nie rozumiem, co mam zrobić", signals, null)).toMatchObject({ mode: "LAIK", decision: "LAIK" });
    expect(detectQueryMode("Sąsiad uszkodził mi samochód, należy mi się odszkodowanie?", signals, null).mode).toBe("LAIK");
    expect(detectQueryMode("Napisz pozew", signals, null).decision).toBe("NIEROZSTRZYGNIETY");
    expect(detectQueryMode("Napisz pozew", signals, "PRAWNIK")).toMatchObject({ mode: "PRAWNIK", decision: "POPRZEDNI" });
    expect(detectQueryMode("b", signals, "PRAWNIK")).toMatchObject({ mode: "LAIK", decision: "ODPOWIEDZ_NA_PYTANIE" });
    // "SA" is a court, "sa" in a sentence is not.
    expect(detectQueryMode("czy oni sa winni szkody", signals, null).mode).toBe("LAIK");
  });
});

describe("mandatory path model from the corpus", () => {
  it("reads the core R-1…R-5, the trigger table and the router's mandatory gates with their steps", () => {
    expect(model.core.map((item) => item.id)).toEqual(["R-1", "R-2", "R-3", "R-4", "R-5"]);
    expect(model.triggered.some((row) => row.resources.includes("shared/MOD-WYJATEK-GATE.md"))).toBe(true);
    const gates = Object.fromEntries(model.full.filter((item) => item.block).map((item) => [item.block, item.steps]));
    expect(gates["CN-GATE"]).toEqual(expect.arrayContaining(["CN-1", "CN-2", "CN-3"]));
    expect(gates["WYJ-GATE"]).toEqual(["S1", "S2", "S3", "S4"]);
    expect(gates["REM-GATE"]).toEqual(expect.arrayContaining(["REM-1", "REM-4"]));
    expect(model.full.find((item) => item.resource === "shared/MOD-WEJSCIE-DOKUMENTU.md")?.whenDocuments).toBe(true);
  });

  it("uses the full profile for a typical professional or criminal matter and the light one otherwise", () => {
    expect(pathProfile({ mode: "PRAWNIK", simple: false, criminal: false, documentGeneration: false })).toBe("PELNY");
    expect(pathProfile({ mode: "PRAWNIK", simple: true, criminal: false, documentGeneration: false })).toBe("LEKKI");
    expect(pathProfile({ mode: "LAIK", simple: false, criminal: false, documentGeneration: false })).toBe("LEKKI");
    expect(pathProfile({ mode: "LAIK", simple: true, criminal: true, documentGeneration: false })).toBe("PELNY");
    expect(pathProfile({ mode: "LAIK", simple: true, criminal: false, documentGeneration: false, verification: true })).toBe("PELNY");
    const base = { query: "art. 415 KC", legal: true, criminal: false, documents: false, documentsTruncated: false, documentGeneration: false, foreignJurisdiction: false };
    const full = preloadForTurn(model, { ...base, profile: "PELNY" });
    expect(full).toEqual(expect.arrayContaining(["shared/MOD-CN-GATE.md", "shared/MOD-REM-GATE.md", "shared/MOD-WYJATEK-GATE.md", "prawny-router-v3/references/SELF-CHECK.md"]));
    expect(full).not.toContain("shared/MOD-WEJSCIE-DOKUMENTU.md");
    const light = preloadForTurn(model, { ...base, profile: "LEKKI" });
    expect(light).toContain("prawny-router-v3/references/SELF-CHECK.md");
    expect(light).not.toContain("shared/MOD-CN-GATE.md");
    // Artykuł zapisany bez spacji albo pełnym słowem też uruchamia bramkę wyjątków.
    for (const query of ["art.415 KC", "artykułem 415 KC"]) {
      expect(preloadForTurn(model, { ...base, query, profile: "PELNY" })).toContain("shared/MOD-WYJATEK-GATE.md");
    }
  });

  function facts(answer: string, overrides: Partial<TurnFacts> = {}): TurnFacts {
    return {
      profile: "PELNY",
      contextResources: new Set([
        "prawny-router-v3/SKILL.md",
        "JUR:weryfikacja-przepisow-kanon",
        "prawny-router-v3/references/KROK0A-anonimizer.md",
        "prawny-router-v3/references/KROK1-detekcja.md",
        ...preloadForTurn(model, { profile: "PELNY", query: "art. 233 KK", legal: true, criminal: true, documents: false, documentsTruncated: false, documentGeneration: false, foreignJurisdiction: false })
      ]),
      query: "Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.",
      answer,
      legal: true,
      criminal: true,
      documents: false,
      documentsTruncated: false,
      documentGeneration: false,
      foreignJurisdiction: false,
      federationTools: true,
      records: [{ claim: "art. 233 KK", kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf", fetchedAt: "2026-10-03T10:00:00Z", verificationMethod: "web_fetch_pdf" }],
      events: [
        { type: "gate", target: "G39I_CHAT_PRIVACY", status: "OK", detail: { pseudonymized: 0 } },
        { type: "skill_read", target: "dr-03-prawo-karne-wykroczenia-egzekucja", status: "OK" }
      ],
      loadedSkills: ["dr-03-prawo-karne-wykroczenia-egzekucja"],
      primarySkill: "dr-03-prawo-karne-wykroczenia-egzekucja",
      finalization: "PASS",
      ...overrides
    };
  }

  it("says the router was executed, not read, when the runtime routed mechanically", () => {
    const contextResources = new Set(facts("Odpowiedź.").contextResources);
    contextResources.delete("prawny-router-v3/SKILL.md");
    const routed = evaluateMandatoryPath(
      model,
      facts("Odpowiedź.", {
        contextResources,
        executedByApp: new Map([["prawny-router-v3/SKILL.md", "routing wykonany przez aplikację (model ma kontrakt semantyczny routera)"]])
      })
    ).steps.find((item) => item.id.startsWith("R-1"));
    expect(routed).toMatchObject({ status: "MET", by: "APLIKACJA" });
    expect(routed?.evidence).toContain("routing wykonany przez aplikację");
    const unrouted = evaluateMandatoryPath(model, facts("Odpowiedź.", { contextResources })).steps.find((item) => item.id.startsWith("R-1"));
    expect(unrouted?.status).toBe("MISSING");
  });

  it("names a verification marker the model wrote without a record (VER BEZ POKRYCIA)", () => {
    const step = (removed: number) =>
      evaluateMandatoryPath(
        model,
        facts("Odpowiedź.", {
          events: [
            { type: "gate", target: "G39I_CHAT_PRIVACY", status: "OK", detail: { pseudonymized: 0 } },
            { type: "gate", target: "G39I_AUTO_POST_DRAFT_VERIFICATION", status: "OK", detail: { removedUnbackedMarkers: removed } }
          ]
        })
      ).steps.find((item) => item.id === "VER-BEZ-POKRYCIA");
    expect(step(2)).toMatchObject({ status: "MISSING", by: "MODEL" });
    expect(step(2)?.evidence).toContain("VER BEZ POKRYCIA: 2");
    expect(step(0)).toMatchObject({ status: "MET" });
  });

  it("shows whether an act module of the read domain was read (not blocking)", () => {
    const step = (events: TurnFacts["events"]) =>
      evaluateMandatoryPath(model, facts("Odpowiedź.", { events })).steps.find((item) => item.id === "MODUŁ-AKTU:dr-03-prawo-karne-wykroczenia-egzekucja");
    const base: TurnFacts["events"] = [
      { type: "skill_read", target: "dr-03-prawo-karne-wykroczenia-egzekucja", status: "OK" },
      { type: "gate", target: "DOMAIN_HINT", status: "OK", detail: { detail: "dr-03-prawo-karne-wykroczenia-egzekucja:dr-03-prawo-karne-wykroczenia-egzekucja/modules/mod-KK-kodeks-karny.md" } }
    ];
    expect(step(base)).toMatchObject({ status: "MISSING", requirement: "TRIGGERED" });
    expect(step(base)?.evidence).toContain("mod-KK-kodeks-karny.md");
    expect(step([...base, { type: "resource_read", target: "dr-03-prawo-karne-wykroczenia-egzekucja/modules/mod-KK-kodeks-karny.md", status: "OK" }])).toMatchObject({ status: "MET" });
  });

  it("runs UP-6 in the light profile as the short UP-6-L: no CN/REM module read or block asked (PROFIL-LEKKI 1.4)", () => {
    expect(model.triggered.some((row) => row.resources.includes("shared/MOD-CN-GATE.md") || row.resources.includes("shared/MOD-REM-GATE.md"))).toBe(false);
    const report = evaluateMandatoryPath(model, facts("Art. 415 KC — odpowiedzialność deliktowa.", { profile: "LEKKI", criminal: false }));
    const ids = report.steps.map((step) => step.id);
    expect(ids.some((id) => /CN-GATE|REM-GATE/.test(id))).toBe(false);
    expect(read("prawny-router-v3/references/PROFIL-LEKKI.md")).toContain("### UP-6-L");
  });

  it("marks gate blocks and their steps missing when the answer does not show them", () => {
    const report = evaluateMandatoryPath(model, facts("Art. 233 KK — fałszywe zeznanie. ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf#page=54, 2026-10-03]"));
    const byId = Object.fromEntries(report.steps.map((step) => [step.id, step]));
    expect(byId["R-5"]).toMatchObject({ status: "MET", by: "APLIKACJA" });
    expect(byId["KROK-0A-WYKONANIE"]).toMatchObject({ status: "MET", by: "APLIKACJA" });
    expect(byId["CN-GATE-BLOK"]!.status).toBe("MISSING");
    expect(byId["REM-GATE-BLOK"]!.status).toBe("MISSING");
    expect(byId["VER-GRAIN"]).toMatchObject({ status: "MET", by: "APLIKACJA" });
    expect(byId["VER-GRAIN"]!.evidence).toContain("kotwica");
    expect(byId["G8"]!.status).toBe("MET");
    expect(report.complete).toBe(false);
  });

  it("counts the closing disclaimer the application adds (live test 2026-12-18)", () => {
    const disclaimer = "⚖️ **Zastrzeżenie:** Niniejsza analiza ma charakter informacyjny. Nie stanowi\nporady prawnej ani opinii prawnej w rozumieniu art. 4 ust. 1 ustawy z dnia 26 maja 1982 r.\n– Prawo o adwokaturze ani art. 6 ust. 1 ustawy z dnia 6 lipca 1982 r. o radcach prawnych.";
    const answer = `Art. 233 KK — fałszywe zeznanie. ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf#page=54, 2026-10-03]\n\n---\n${disclaimer}`;
    const step = evaluateMandatoryPath(model, facts(answer, { contextResources: new Set(["prawny-router-v3/SKILL.md"]), profile: "LEKKI" })).steps.find((item) => item.id === "DISCLAIMER");
    expect(step).toMatchObject({ status: "MET", by: "APLIKACJA" });
  });

  it("accepts the gate blocks with every step named in the module", () => {
    const answer = [
      "CN-GATE: CN-1 jednostka, CN-2 zakres podmiotowy, CN-3 zakres czasowy.",
      "WYJ-GATE: S1, S2, S3, S4 — brak wyjątków.",
      "Art. 233 KK — fałszywe zeznanie. ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf#page=54, 2026-10-03]",
      "REM-GATE: REM-0, REM-1, REM-2, REM-3, REM-4.",
      "To ogólna informacja prawna, nie indywidualna porada prawna."
    ].join("\n");
    const byId = Object.fromEntries(evaluateMandatoryPath(model, facts(answer)).steps.map((step) => [step.id, step.status]));
    expect(byId["CN-GATE-BLOK"]).toBe("MET");
    expect(byId["WYJ-GATE-BLOK"]).toBe("MET");
    expect(byId["REM-GATE-BLOK"]).toBe("MET");
  });

  it("does not ask a list of decisions found for CN-GATE and REM-GATE blocks", () => {
    // Czat 2026-10-09: „wyszukaj wyrok SN” w sprawie karnej (profil PEŁNY) kończył się
    // TRYBEM ZDEGRADOWANYM za brak bloków bram, które dotyczą rozstrzygnięcia i analizy.
    const answer = [
      "Znalazłem w bazie SN wyrok z 12.03.2024 r., sygn. II KK 123/23 (karta: https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=abc).",
      "To ogólna informacja prawna, nie indywidualna porada prawna."
    ].join("\n");
    const ids = evaluateMandatoryPath(model, facts(answer)).steps.map((step) => step.id);
    expect(ids).not.toContain("CN-GATE-BLOK");
    expect(ids).not.toContain("REM-GATE-BLOK");
  });

  it("flags a description of querying a source with no call behind it", () => {
    const report = evaluateMandatoryPath(model, facts("📡 Odpytałem bazę SAOS i sprawdziłem w ISAP brzmienie art. 233 KK.", { records: [] }));
    const claims = report.steps.find((step) => step.id === "DEKLARACJE-WYKONANIA")!;
    expect(claims.status).toBe("MISSING");
    expect(claims.evidence).toContain("SAOS");
  });
});

describe("mandatory path in a session", () => {
  it("loads the router's mandatory gates for a criminal matter, states the model and returns the register", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    let params: ProviderStreamParams | undefined;
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "path",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        params = received;
        calls.push(received);
        return { fullText: "Art. 233 KK — fałszywe zeznanie.\n\nTo ogólna informacja prawna, nie indywidualna porada prawna." };
      }
    });
    // The question's "233 kk" is verified before the answer.
    const verified: string[] = [];
    const verification = (ledger: VerificationLedger) =>
      ({
        schemas: () => [],
        systemPromptAppendix: () => "",
        auditEvents: () => [],
        async runTools(calls: Array<{ id: string; input: Record<string, unknown> }>) {
          return calls.map((call) => {
            const claim = String(call.input.claim);
            verified.push(claim);
            ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf", fetchedAt: "2026-10-03T10:00:00Z", verificationMethod: "web_fetch_pdf" });
            return { tool_use_id: call.id, content: JSON.stringify({ status: "VERIFIED", claim }) };
          });
        }
      }) as never;
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification);
    const decision = detectQueryMode("Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.", signals, null);
    const result = await executor.execute({
      query: "Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-03-prawo-karne-wykroczenia-egzekucja",
      mode: decision.mode,
      modeDecision: decision
    });
    expect(params?.systemPrompt).toContain("# MANDATORY PATH RESOURCE: shared/MOD-CN-GATE.md");
    expect(params?.systemPrompt).toContain("PROFIL PEŁNY");
    expect(params?.systemPrompt).toContain("identyfikator modelu w aplikacji: account/openai/default");
    expect(params?.systemPrompt).toContain("Tryb: PRAWNIK");
    expect(result.mandatoryPath).toMatchObject({ profile: "PELNY" });
    expect(result.mandatoryPath!.steps.find((step) => step.id === "PELNY:MOD-CN-GATE")).toMatchObject({ status: "MET", by: "APLIKACJA" });
    // Jeden wiersz na plik: zasób PEŁNEGO profilu nie wraca jako wyzwalacz, router nie wraca jako skill.
    const files = result.mandatoryPath!.steps
      .filter((step) => step.layer === "ROUTER" && !step.id.endsWith("-BLOK") && step.id !== "KROK-0A-WYKONANIE")
      .map((step) => step.label.split(" — ")[0]!.replace(/^R-\d /, ""));
    expect(files.length).toBe(new Set(files).size);
    expect(result.mandatoryPath!.steps.some((step) => step.id === "MOD-CN-GATE")).toBe(false);
    expect(result.mandatoryPath!.steps.some((step) => step.id === "SKILL:prawny-router-v3")).toBe(false);
    expect(result.modeDecision?.mode).toBe("PRAWNIK");
    expect(verified).toEqual(expect.arrayContaining(["art. 233 KK", "art. 234 KK", "art. 238 KK"]));
    // PEŁNY without visible gate blocks on a simple path (a question about provisions): no
    // correcting round (user 2026-11-21), the missing blocks named in the answer and a warning.
    expect(calls).toHaveLength(1);
    expect(result.answer).toMatch(/ŚCIEŻKA OBOWIĄZKOWA — w odpowiedzi brak: [^\]]*CN-GATE/u);
    expect(result.answer).toMatch(/^⚠️ Uwaga: nie wszystkie kroki kontroli zostały wykonane/u);
    expect(result.mandatoryPath!.degraded).toBe(true);
    // KROK 7 and KROK 3A by the application.
    expect(result.answer).toMatch(/Zastrzeżenie[\s\S]*nie stanowi\s+porady prawnej[\s\S]*$/iu);
    expect(result.mandatoryPath!.routingTrace).toContain("TRYB: PRAWNIK");
    expect(result.mandatoryPath!.steps.find((step) => step.id === "DISCLAIMER-OSTATNI")).toMatchObject({ by: "APLIKACJA" });
  }, 60_000);
});

describe("router category [11]", () => {
  it("verifying someone else's material is never the light profile", async () => {
    const { ProviderGateway, ProviderRegistry } = await import("../src/providers/gateway.js");
    const { LexSkillRegistry } = await import("../src/registry.js");
    const { SafeSessionExecutor } = await import("../src/session-executor.js");
    const pathModule = await import("node:path");
    const registry = new LexSkillRegistry(pathModule.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    registry.scan();
    const prompts: string[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "k11",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        prompts.push(received.systemPrompt ?? "");
        return { fullText: "Analiza." };
      }
    });
    await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: "Sprawdź tę opinię, czy te przepisy się zgadzają?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK"
    });
    expect(prompts[0]).toContain("ŚCIEŻKA OBOWIĄZKOWA — PROFIL PEŁNY");
  }, 60_000);
});


describe("UP-5: foreign jurisdiction from the question", () => {
  it.each([
    "Jak wygląda rozwód według prawa niemieckiego?",
    "Czy wyrok sądu angielskiego będzie uznany w Polsce?",
    "Które prawo właściwe dla umowy sprzedaży z kontrahentem z Czech?",
    "Wykładnia art. 31 konwencji wiedeńskiej o prawie traktatów",
    "Czy umowa międzynarodowa wymaga ratyfikacji za zgodą wyrażoną w ustawie?",
    "Jurysdykcja w sprawie rozporządzenia Bruksela I bis",
    "Orzecznictwo sądów niemieckich w sprawach pracowniczych",
    "Łotewskie prawo spółek a polska spółka córka"
  ])("%s", (query) => {
    expect(foreignJurisdiction(query)).toBe(true);
  });

  it.each([
    "Sąsiad uszkodził mi samochód, należy mi się odszkodowanie?",
    "Art. 415 KC — odpowiedzialność deliktowa",
    "Pozwany mieszka w Niemczech, czy mogę go pozwać w Polsce?",
    "Termin na apelację od wyroku sądu rejonowego"
  ])("%s", (query) => {
    expect(foreignJurisdiction(query)).toBe(false);
  });
});

describe("evidence completeness scan (MOD-SKAN) only when the material itself is worked on", () => {
  const base = { legal: true, criminal: false, documents: true, documentsTruncated: false, documentGeneration: false, foreignJurisdiction: false };
  const SKAN = "shared/MOD-SKAN-DOWODOW-KOMPLETNY.md";
  it("a question on a norm with the case's documents: no scan module", () => {
    for (const profile of ["PELNY", "LEKKI"] as const) {
      expect(preloadForTurn(model, { ...base, profile, query: "Czy pozwana odpowiada wobec powoda na podstawie art. 415 KC?" })).not.toContain(SKAN);
    }
  });
  it("material work, cut files or a document to make: the scan module", () => {
    expect(preloadForTurn(model, { ...base, profile: "PELNY", query: "Czy zachowanie pełnomocnika opisane w aktach jest przewinieniem?" })).toContain(SKAN);
    expect(preloadForTurn(model, { ...base, profile: "LEKKI", query: "Oceń dowody przeciwnika" })).toContain(SKAN);
    expect(preloadForTurn(model, { ...base, profile: "PELNY", query: "art. 415 KC", documentsTruncated: true })).toContain(SKAN);
    expect(preloadForTurn(model, { ...base, profile: "PELNY", query: "art. 415 KC", documentGeneration: true })).toContain(SKAN);
    expect(preloadForTurn(model, { ...base, documents: false, profile: "PELNY", query: "Oceń dowody" })).not.toContain(SKAN);
    // What one message brings in and the next one not stays out of the cached head (2026-12-29).
    const dated = preloadForTurn(model, { ...base, documents: false, profile: "PELNY", query: "Umowa z 10 marca 2024 r., termin zwrotu 10 marca 2025 r., art. 720 KC" });
    const plain = preloadForTurn(model, { ...base, documents: false, profile: "PELNY", query: "Skróć raport" });
    const scoped = messageTriggeredResources(model);
    expect(dated.length).toBeGreaterThan(plain.length);
    expect(dated.filter((resource) => !scoped.has(resource))).toEqual(plain.filter((resource) => !scoped.has(resource)));
  });
});
