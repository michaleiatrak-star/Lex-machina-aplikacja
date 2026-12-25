import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SESSION_EXECUTION_INTERNAL, SafeSessionExecutor } from "../src/session-executor.js";

// Small claim of 2026-12-25 (invented parties) through a whole turn, the model scripted.
const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();

const RULING = "Tak też wyrok Sądu Okręgowego w Poznaniu z dnia 14 marca 2019 r., sygn. akt XV Ca 98711/18.";
const CLAIM = `Gniezno, dnia 25 grudnia 2026 r.

Sąd Rejonowy Poznań-Stare Miasto w Poznaniu

Wartość przedmiotu sporu: 14 743 zł

POZEW O ZAPŁATĘ

Wnoszę o zasądzenie od pozwanej na rzecz powoda 14 450,00 zł oraz 292,87 zł tytułem rekompensaty.

UZASADNIENIE

Pozwana kupiła krzesła za 18 450,00 zł i zapłaciła 4 000,00 zł, do zapłaty pozostało 14 450,00 zł. ${RULING}

Rekompensata wynosi 70 × 4,1839 zł = 292,87 zł.

Dowód: faktura (załącznik nr 1).

Tadeusz Wrzos

KONIEC PISMA`;

async function run(edits: string, form = "") {
  const calls: ProviderStreamParams[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "small claim",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received) {
      calls.push(received);
      const last = JSON.stringify(received.messages.at(-1));
      if (last.includes("KONTROLA ORZECZEŃ")) return { fullText: edits };
      if (last.includes("schemat budowy argumentu")) return { fullText: form };
      return { fullText: CLAIM };
    }
  });
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
  const result = await executor.execute({
    query: "Napisz pozew o zapłatę: sprzedaliśmy krzesła za 18 450,00 zł, pozwana zapłaciła 4 000,00 zł. Bez pytań.",
    provider: "openai",
    model: "account/openai/default",
    primarySkill: "pisma-procesowe-v3",
    modelSelectsSkills: true,
    mode: "PRAWNIK"
  } as never);
  const events = result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? [];
  const letter = (result.answer ?? "").split("KONIEC PISMA")[0]!;
  return { result, calls, events, letter };
}

describe("a letter with elements from the model's memory, a whole turn", () => {
  it("takes the ruling out by a point edit and puts fields in place of the rate and its sums", async () => {
    const { letter, calls, events, result } = await run(JSON.stringify({ bylo: ` ${RULING}`, ma_byc: "" }));
    const round = calls.find((call) => JSON.stringify(call.messages.at(-1)).includes("KONTROLA ORZECZEŃ"));
    expect(JSON.stringify(round?.messages.at(-1))).toContain("XV Ca 98711/18");
    expect(letter).toContain("POZEW O ZAPŁATĘ");
    expect(letter).not.toContain("98711");
    expect(letter).not.toMatch(/4,1839|292,87|14 743/u);
    expect(letter).toContain("[Kurs waluty ze źródła]");
    expect(letter).toContain("18 450,00 zł");
    expect(letter).toContain("14 450,00 zł");
    expect(result.answer).toContain("pola zamiast liczb bez źródła");
    expect(events.find((event) => event.target === "UNSOURCED_FIGURES")?.status).toBe("DEGRADED");
  }, 60_000);

  it("adds a missing element of the argument by a point edit, the rest of the letter as written", async () => {
    const proof = "Dowód: faktura (załącznik nr 1).";
    const added = "Pozwana może podnieść, że nie otrzymała faktury; przeczy temu jej wpłata 4 000,00 zł. Nawet gdyby Sąd uznał inaczej, cena jest należna za wydany towar.";
    const { letter, events } = await run(
      JSON.stringify({ bylo: ` ${RULING}`, ma_byc: "" }),
      JSON.stringify({ bylo: proof, ma_byc: `${proof}\n\n${added}` })
    );
    expect(events.find((event) => event.target === "PLEADING_STRENGTH_ROUND")?.detail).toMatchObject({ form: "point-edits", schema: ["ANTYCYPACJA", "ZAMKNIĘCIE FURTKI"] });
    expect(events.find((event) => event.target === "ANSWER_STRENGTH")?.detail).toMatchObject({ corrected: true });
    expect(letter).toContain("Pozwana może podnieść");
    expect(letter).toContain("do zapłaty pozostało 14 450,00 zł");
    expect(letter).not.toContain("98711");
  }, 60_000);

  it("a model that keeps the ruling leaves it marked, never confirmed", async () => {
    const { letter, events } = await run("");
    expect(letter).toContain("98711");
    expect(letter).toMatch(/98711\/18[^\n]*NIEWERYFIKOWANE|98711\/18[^\n]*niepotwierdzon/iu);
    expect(events.find((event) => event.target === "CITATION_IDENTITY")?.status).toBe("DEGRADED");
  }, 60_000);
});
