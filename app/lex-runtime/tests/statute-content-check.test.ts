import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoreActRecord, CoreActRef, CoreActSummary } from "../src/core-law-index.js";
import type { CoreLawVerificationIndex } from "../src/core-law-verification.js";
import { applyAutomaticVerificationMarkers } from "../src/gate-i-auto-verification.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { tidyMarkerLayout } from "../src/finalization-gate.js";
import { parseStatuteVerdicts, shortenRepeatedStatuteWarnings, statuteContentWarning, statuteCorrectionPrompt, statuteItems, statuteJudgePrompt, statuteProblems } from "../src/statute-content-check.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { LegalVerificationToolRuntime } from "../src/verification-tool-runtime.js";

// 2026-11-09: Bielik przypisał art. 100 § 2 KP „zasadę proporcjonalności”, a aplikacja postawiła ✅,
// bo przepis istniał. Teraz teza jest porównywana z brzmieniem: runda korekty, a gdy nie pomoże —
// ostrzeżenie zamiast ✅.

const NOW = Date.parse("2026-09-25T10:00:00.000Z");
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => vi.useRealTimers());

const KW_URL = "https://api.sejm.gov.pl/eli/acts/DU/2025/734/text.html";
const KW_ART_51 =
  "Art. 51. § 1. Kto krzykiem, hałasem, alarmem lub innym wybrykiem zakłóca spokój, porządek publiczny, spoczynek nocny albo wywołuje zgorszenie w miejscu publicznym, podlega karze aresztu, ograniczenia wolności albo grzywny.";
const QUOTE = "podlega karze aresztu, ograniczenia wolności albo grzywny";

function kwIndex(): CoreLawVerificationIndex {
  const ref: CoreActRef = { eli: "DU/2025/734", consolidated: true, labels: ["KW"], domains: ["dr-03-prawo-karne-wykroczenia-egzekucja"], notes: [] };
  const record: CoreActRecord = {
    eli: ref.eli,
    title: "Kodeks wykroczeń",
    type: "Ustawa",
    status: "obowiązujący",
    promulgation: "2025-06-02",
    textSource: "html",
    fetchedAt: "2026-09-20T08:00:00.000Z",
    sourceUrl: KW_URL,
    articleOrder: ["51"],
    articles: { "51": KW_ART_51 },
    text: ""
  };
  const summary: CoreActSummary = {
    eli: ref.eli,
    title: record.title,
    status: record.status,
    consolidated: true,
    labels: ref.labels,
    domains: ref.domains,
    textSource: "html",
    articleCount: 1,
    fetchedAt: record.fetchedAt,
    lastError: null,
    unavailable: null,
    relationsCheckedAt: null,
    currentEli: ref.eli,
    amendmentsAfter: [],
    pendingConsolidated: null,
    pendingAmendments: [],
    notYetInForce: [],
    origin: "MAP",
    addedAt: null,
    addedBy: null
  };
  return {
    resolve: (value) => (value.trim().toLocaleLowerCase("pl") === "kw" || value.trim() === ref.eli ? ref : null),
    summaries: () => [summary],
    summary: (eli) => (eli === ref.eli ? summary : null),
    currentRecord: (eli) => (eli === ref.eli ? record : null)
  };
}

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();

const WRONG = "Za zakłócanie spokoju art. 51 § 1 KW przewiduje karę dożywotniego pozbawienia wolności.";
const RIGHT = "Za zakłócanie spokoju art. 51 § 1 KW przewiduje karę aresztu, ograniczenia wolności albo grzywny.";

function verdict(claim: "SUPPORTED" | "UNSUPPORTED"): string {
  return JSON.stringify({
    verdicts: [
      {
        signature: "art. 51 § 1 KW",
        criteria: "kara za zakłócanie spokoju",
        thesis: claim === "SUPPORTED" ? "kara aresztu, ograniczenia wolności albo grzywny" : "kara dożywotniego pozbawienia wolności",
        topic: "MATCH",
        claim,
        reason: claim === "SUPPORTED" ? "Brzmienie przewiduje te kary." : "Przepis przewiduje areszt, ograniczenie wolności albo grzywnę, nie dożywocie.",
        quote: QUOTE
      }
    ]
  });
}

async function run(model: string, correction: string) {
  const calls: Array<"answer" | "judge" | "correction"> = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "statute",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(params: ProviderStreamParams) {
      const last = String(params.messages.at(-1)?.content ?? "");
      if (params.systemPrompt?.includes("OCENA ZGODNOŚCI") || params.systemPrompt?.startsWith("KONTROLA TREŚCI PRZEPISÓW")) {
        calls.push("judge");
        return { fullText: verdict(last.includes("dożywotniego") ? "UNSUPPORTED" : "SUPPORTED") };
      }
      if (last.includes("KONTROLA TREŚCI PRZEPISÓW")) {
        calls.push("correction");
        return { fullText: correction };
      }
      calls.push("answer");
      return { fullText: WRONG };
    }
  });
  const executor = new SafeSessionExecutor(
    registry,
    new ProviderGateway(providers),
    undefined,
    (ledger) => new LegalVerificationToolRuntime(ledger, undefined, undefined, null, undefined, undefined, kwIndex(), undefined, null, true)
  );
  const result = await executor.execute({
    query: "Jaka kara grozi za zakłócanie spokoju krzykiem w nocy?",
    provider: "openai",
    model,
    primarySkill: "dr-03-prawo-karne-wykroczenia-egzekucja",
    mode: "PRAWNIK"
  });
  return { result, calls };
}

describe("kontrola treści przepisów", () => {
  it("teza sprzeczna z brzmieniem na ścieżce prostej: bez rundy korekty, ostrzeżenie z brzmieniem przepisu", async () => {
    const { result, calls } = await run("local/bielik-11b-v3-q4km", RIGHT);
    const answer = result.answer ?? "";
    expect(calls).not.toContain("correction");
    expect(answer).toContain("⚠️ [PRZEPIS ODCZYTANY, TEZA NIEPOTWIERDZONA:");
    expect(answer).not.toMatch(/dożywotniego[^\n]*✅ \[VER:/u);
    expect(result.corrections?.some((item) => item.round === "STATUTE_CONTENT")).toBeFalsy();
  }, 60_000);

  it("korekta nie pomogła: zamiast ✅ ostrzeżenie z brzmieniem przepisu", async () => {
    const { result } = await run("local/bielik-11b-v3-q4km", WRONG);
    const answer = result.answer ?? "";
    expect(answer).toContain("dożywotniego");
    expect(answer).toContain("⚠️ [PRZEPIS ODCZYTANY, TEZA NIEPOTWIERDZONA:");
    expect(answer).toContain(`„${QUOTE}”`);
    expect(answer).not.toMatch(/dożywotniego[^\n]*✅ \[VER:/u);
  }, 60_000);
});

describe("pomocnicze", () => {
  it("statuteItems paruje powołanie z rekordem z brzmieniem; pomija już ocenione", () => {
    const ledger = new VerificationLedger();
    const runtime = new LegalVerificationToolRuntime(ledger, undefined, undefined, null, undefined, undefined, kwIndex(), undefined, null, true);
    return runtime.runTools([{ id: "c1", name: "verify_legal_reference", input: { claim: "art. 51 § 1 KW", kind: "statute", act: "KW" } }]).then(() => {
      const items = statuteItems(WRONG, ledger.all());
      expect(items.map((item) => item.record.claim)).toEqual(["art. 51 § 1 KW"]);
      expect(items[0]!.document.text).toContain("aresztu");
      expect(statuteItems(WRONG, ledger.all(), new Set(["art 51 § 1 kw"]))).toEqual([]);
      const warned = applyAutomaticVerificationMarkers(
        WRONG,
        ledger,
        undefined,
        new Map([["art. 51 § 1 KW", statuteContentWarning({ signature: "art. 51 § 1 KW", topic: "MATCH", claim: "UNSUPPORTED", reason: "Nie dożywocie.", quote: QUOTE })]])
      );
      expect(warned.text).toContain("⚠️ [PRZEPIS ODCZYTANY, TEZA NIEPOTWIERDZONA: Nie dożywocie.");
      expect(warned.text).not.toContain("✅");
    });
  });
});

describe("zwięzły sędzia przepisów", () => {
  it("zgodny przepis bez cytatu i uzasadnienia; niezgodny tylko z cytatem z brzmienia", async () => {
    const { parseStatuteVerdicts, statuteJudgePrompt } = await import("../src/statute-content-check.js");
    const documents = [
      { signature: "art. 51 § 1 KW", kind: "statute" as const, claim: WRONG, text: `Kto krzykiem, hałasem, alarmem lub innym wybrykiem zakłóca spokój, ${QUOTE}` },
      { signature: "art. 415 KC", kind: "statute" as const, claim: "Kto z winy swej wyrządził szkodę, obowiązany jest do jej naprawienia.", text: "Kto z winy swej wyrządził drugiemu szkodę, obowiązany jest do jej naprawienia." }
    ];
    expect(statuteJudgePrompt(documents)).toContain("PRZEPIS P2: art. 415 KC");
    const output = JSON.stringify({
      verdicts: [
        { signature: "art. 415 KC", claim: "SUPPORTED" },
        { signature: "art. 51 § 1 KW", claim: "UNSUPPORTED", thesis: "dożywocie", reason: "Brzmienie przewiduje inne kary.", quote: QUOTE },
        { signature: "art. 51 § 1 KW", claim: "PARTIAL", reason: "cytat spoza brzmienia", quote: "tego zdania nie ma w przepisie" }
      ]
    });
    const check = parseStatuteVerdicts(output, documents);
    expect(check.verdicts.map((item) => `${item.signature}:${item.claim}`)).toEqual(["art. 415 KC:SUPPORTED", "art. 51 § 1 KW:UNSUPPORTED"]);
    expect(check.rejected).toEqual(["art. 51 § 1 KW"]);
  });
});

describe("odpowiedź o art. 233, 234 i 238 KK (test na żywo 2026-12-22)", () => {
  const record = (claim: string, evidence: string) => ({ claim, kind: "statute", status: "VERIFIED", evidence }) as never;
  const records = [record("art. 233 KK", "Art. 233. § 1. Kto zeznaje nieprawdę …"), record("art. 238 KK", "Art. 238. Kto zawiadamia o przestępstwie … organ powołany do ścigania wiedząc, że przestępstwa nie popełniono …")];
  const answer = [
    "Art. 233 KK i art. 238 KK dotyczą innych czynności:\n- **art. 238** penalizuje zawiadomienie o przestępstwie, którego nie popełniono.",
    "## 1. Brzmienie i znamiona",
    "**art. 233 KK** ✅ [VER: https://x/a.pdf#page=55, 2026-12-22]\n- **Czynność:** składanie zeznania.",
    "**art. 238 KK**\n- **Czynność:** zawiadomienie organu powołanego do ścigania, „wiedząc, że przestępstwa nie popełniono”.",
    "**art. 233 KK a art. 238 KK**\n- Zbieg."
  ].join("\n\n");

  it("przepisy z zastrzeżenia aplikacji nie są oceniane jako przepisy odpowiedzi", () => {
    const kc = [record("art. 6 KC", "Ciężar udowodnienia faktu spoczywa na osobie, która z faktu tego wywodzi skutki prawne.")];
    const footer = "⚠️ **Przed podpisaniem i złożeniem do sądu/organu:** ten projekt wymaga lektury (art. 4 Prawa o adwokaturze /\nart. 6 ustawy o radcach prawnych — należyta staranność).";
    expect(statuteItems(`Pozew jest bezzasadny.\n\n---\n${footer}`, kc)).toEqual([]);
    expect(statuteItems(`Ciężar dowodu: art. 6 KC.\n\n${footer}`, kc)[0]!.document.claim).not.toContain("staranność");
  });

  it("kontroler dostaje sekcję przepisu, a nie tylko pierwszą wzmiankę", () => {
    const claimOf = (claim: string) => statuteItems(answer, records).find((item) => item.record.claim === claim)!.document.claim;
    expect(claimOf("art. 238 KK")).toContain("wiedząc, że przestępstwa nie popełniono");
    expect(claimOf("art. 238 KK")).not.toContain("- Zbieg.");
    expect(claimOf("art. 233 KK").split("składanie zeznania").length).toBe(2);
  });

  it("pełna uwaga stoi raz, dalej odesłanie; znacznik nie tworzy dodatkowej kolumny tabeli", () => {
    const warning = statuteContentWarning({ signature: "art. 238 KK", topic: "MATCH", claim: "PARTIAL", reason: "Pominięto zamiar.", quote: "wiedząc, że przestępstwa nie popełniono" });
    const source = "[ŹRÓDŁO BRZMIENIA: https://x/a.pdf#page=56, 2026-12-22]";
    const text = tidyMarkerLayout(shortenRepeatedStatuteWarnings(`Teza ${warning}\n\n| Kryterium | art. 238 KK | ${source} ${warning}\n|---|---|\n| Kara | do 2 lat |`, [{ claim: "art. 238 KK", warning }]));
    expect(text.split("Pominięto zamiar.").length).toBe(2);
    expect(text).toContain(`| Kryterium | art. 238 KK ${source} ⚠️ [PRZEPIS ODCZYTANY, TEZA POTWIERDZONA CZĘŚCIOWO: uwaga wyżej, art. 238 KK] |\n|---|---|`);
  });
});

describe("an exception left out that turns the answer round", () => {
  const document = { signature: "art. 568 § 1 KC", kind: "statute" as const, claim: "Nie: termin upłynął.", text: "§ 1. Sprzedawca odpowiada przez dwa lata od wydania. § 6. Upływ terminu nie wyłącza uprawnień, jeżeli sprzedawca wadę podstępnie zataił." };
  const verdict = (extra: object) => JSON.stringify({ verdicts: [{ signature: "art. 568 § 1 KC", claim: "PARTIAL", thesis: "Termin upłynął.", reason: "Pominięto § 6.", quote: "jeżeli sprzedawca wadę podstępnie zataił", ...extra }] });

  it("is marked apart from a partial claim, and the correction names the conclusion", () => {
    const [reversed] = statuteProblems(parseStatuteVerdicts(verdict({ fact: "wykryła zatajony licznik" }), [document], "Kupująca wykryła zatajony licznik. Czy może żądać obniżenia ceny?"));
    expect(reversed!.reverses).toBe(true);
    expect(statuteContentWarning(reversed!)).toContain("TEZA POMIJA WYJĄTEK, KTÓRY ODWRACA WNIOSEK");
    expect(statuteCorrectionPrompt([reversed!])).toContain("popraw wniosek, także w pierwszym zdaniu");
    const question = "Kupująca wykryła zatajony licznik. Czy może żądać obniżenia ceny?";
    const agrees = parseStatuteVerdicts(verdict({ fact: "zatajony licznik", should: "TAK" }), [document], question, "**Tak**, jeżeli zatajenie było podstępne.");
    expect(agrees.verdicts[0]!.reverses).toBeUndefined();
    const broken = parseStatuteVerdicts(`${verdict({ fact: "zatajony licznik", should: "TAK" })}]}`, [document], question, "Nie, co do zasady.");
    expect(broken.verdicts[0]!.reverses).toBe(true);
    const [invented] = statuteProblems(parseStatuteVerdicts(verdict({ fact: "sprzedawca zataił wadę" }), [document], "Sprzedawca o wadzie nie wiedział. Czy może żądać?"));
    expect(invented!.reverses).toBeUndefined();
    const [partial] = statuteProblems(parseStatuteVerdicts(verdict({}), [document]));
    expect(partial!.reverses).toBeUndefined();
    expect(statuteContentWarning(partial!)).toContain("POTWIERDZONA CZĘŚCIOWO");
  });

  // The live answer of 2026-12-23: a right "yes" by § 6, marked wrong with the ordinary rule of § 3 quoted.
  it("an ordinary rule quoted instead of an exception does not turn a right answer round", () => {
    const sale = { ...document, claim: "Podstępne zatajenie zmienia ocenę — art. 568 § 1 i § 6 KC.", text: "§ 1. Sprzedawca odpowiada, jeżeli wada zostanie stwierdzona przed upływem dwóch lat. § 3. W terminach określonych w § 2 kupujący może złożyć oświadczenie o obniżeniu ceny z powodu wady rzeczy sprzedanej. § 6. Upływ terminu do stwierdzenia wady nie wyłącza uprawnień, jeżeli sprzedawca wadę podstępnie zataił." };
    const check = parseStatuteVerdicts(verdict({ quote: "W terminach określonych w § 2 kupujący może złożyć oświadczenie o obniżeniu ceny", fact: "zatajony cofnięty licznik", should: "NIE" }), [sale], "Kupująca wykryła zatajony cofnięty licznik. Czy może jeszcze żądać obniżenia ceny?", "**Tak, może jeszcze żądać obniżenia ceny.**");
    expect(statuteProblems(check)).toEqual([]);
  });

  it("a reference to special provisions left out is no objection", () => {
    const appeal = { signature: "art. 129 § 2 KPA", kind: "statute" as const, claim: "Termin wynosi 14 dni.", text: "§ 2. Odwołanie wnosi się w terminie czternastu dni. § 3. Przepisy szczególne mogą przewidywać inne terminy do wniesienia odwołania." };
    const judged = (claim: string, quote: string) => statuteProblems(parseStatuteVerdicts(JSON.stringify({ verdicts: [{ signature: appeal.signature, claim, reason: "x", quote }] }), [appeal]));
    expect(judged("PARTIAL", "Przepisy szczególne mogą przewidywać inne terminy do wniesienia odwołania.")).toEqual([]);
    expect(judged("UNSUPPORTED", "Przepisy szczególne mogą przewidywać inne terminy do wniesienia odwołania.")).toHaveLength(1);
    expect(judged("PARTIAL", "Odwołanie wnosi się w terminie czternastu dni.")).toHaveLength(1);
  });

  it("the judge is given the question only when there is one", () => {
    expect(statuteJudgePrompt([document], "Czy może żądać obniżenia ceny?")).toContain("PYTANIE UŻYTKOWNIKA");
    expect(statuteJudgePrompt([document])).not.toContain("PYTANIE UŻYTKOWNIKA");
  });
});

describe("the act a bare article belongs to (recorded claims 2026-12-25)", () => {
  const read = (claim: string, position: string, evidence: string) => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, fetchedAt: "2026-12-25", evidence, sourceUrl: `https://api.sejm.gov.pl/eli/acts/DU/${position}/text.html` });
  const kc = read("art. 5 KC", "2026/795", "Art. 5. Nie można czynić ze swego prawa użytku, który by był sprzeczny z zasadami współżycia społecznego.");
  const uth = read("art. 5", "2023/1790", "Art. 5. Jeżeli strony przewidziały termin zapłaty dłuższy niż 30 dni, wierzyciel może żądać odsetek ustawowych.");
  const costs = read("art. 21 ustawy o kosztach sądowych w sprawach cywilnych", "2025/1228", "Art. 21. Końcówkę opłaty zaokrągla się w górę do pełnego złotego.");
  const kpc = read("art. 21 KPC", "2026/468", "Art. 21. Jeżeli powód dochodzi pozwem kilku roszczeń, zlicza się ich wartość.");
  const texts = (answer: string, records = [kc, uth, costs, kpc]) => statuteItems(answer, records).map((item) => item.document.text);

  it("comes from the marker, the act's name or the code closing an enumeration", () => {
    expect(texts("Odsetki należą się po 30 dniach (art. 5 u.p.n.o.) ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html#arti_5, 2026-12-25].")).toEqual([uth.evidence]);
    expect(texts("Opłatę zaokrągla się: art. 21 ustawy o kosztach sądowych w sprawach cywilnych.")).toEqual([costs.evidence]);
    expect(texts("Wartość sporu to suma roszczeń: ⚠️[art. 21 i art. 126¹ § 3 KPC — WERYFIKACJA W3].")).toEqual([kpc.evidence]);
  });

  it("two acts' articles of one number are judged each on its own wording", () => {
    const items = statuteItems("Kara jest nadużyciem prawa, art. 5 KC.\n\nOdsetki po 30 dniach, art. 5 ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html#arti_5, 2026-12-25].", [kc, uth]);
    expect(items.map((item) => item.document.text)).toEqual([kc.evidence, uth.evidence]);
    expect(new Set(items.map((item) => item.document.signature)).size).toBe(2);
  });

  it("undecided: the judge gets both wordings by the acts' names; another act than the one read: none", () => {
    const [both] = texts("Odsetki należą się po 30 dniach, art. 5.");
    expect(both).toContain(kc.evidence);
    expect(both).toContain(uth.evidence);
    expect(texts("Opłatę zaokrągla się, art. 21 ustawy o opłatach lokalnych.", [kpc])).toEqual([]);
  });
});

describe("the judge's request and reply (measured 2026-12-26)", () => {
  const passage = "Termin skraca się do 60 dni: art. 7 ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html#arti_7, 2026-12-25], a zamiast 90 dni stosuje się 60: art. 13.";
  const documents = ["art. 7", "art. 13"].map((signature) => ({ signature, kind: "statute" as const, claim: passage, text: `${signature}. Termin zapłaty nie może przekraczać 60 dni.` }));

  it("a passage of two provisions stands once, and the pointer says what to judge", () => {
    const prompt = statuteJudgePrompt(documents);
    expect(prompt.split("Termin skraca się do 60 dni").length).toBe(2);
    expect(prompt).toContain("co przy P1, w całości; oceń w nim każde zdanie, przy którym powołano art. 13");
  });

  it("a verdict given by the place on the list counts, an objection too", () => {
    const reply = '{"verdicts":[{"signature":"P1","claim":"SUPPORTED"},{"signature":"P2: art. 13","claim":"UNSUPPORTED","thesis":"t","reason":"r","quote":"Termin zapłaty nie może przekraczać 60 dni"}]}';
    expect(parseStatuteVerdicts(reply, documents).verdicts.map((item) => `${item.signature}:${item.claim}`)).toEqual(["art. 7:SUPPORTED", "art. 13:UNSUPPORTED"]);
  });
});

describe("a provision read on two dates (check_case_law_currency, 2026-12-27)", () => {
  const base = { kind: "statute" as const, status: "VERIFIED" as const, sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", fetchedAt: "2026-12-27T01:19:00.000Z" };
  const now = { ...base, claim: "art. 118 KC", evidence: "Art. 118. Jeżeli przepis szczególny nie stanowi inaczej, termin przedawnienia wynosi sześć lat, a dla roszczeń związanych z prowadzeniem działalności gospodarczej – trzy lata." };
  const then = { ...base, claim: "art. 118 KC", asOf: "2005-01-26", evidence: "Art. 118. W innych stosunkach termin przedawnienia wynosi lat dziesięć." };

  it("is judged by the law in force, whichever reading came last", () => {
    for (const records of [[now, then], [then, now]]) {
      const [item] = statuteItems("Roszczenie przedawnia się z upływem trzech lat (art. 118 KC).", records as never);
      expect(item!.document.text).toContain("sześć lat");
      expect(item!.document.text).not.toContain("lat dziesięć");
    }
  });

  it("keeps the earlier wording beside it when the answer speaks of it, and alone when nothing else was read", () => {
    const [both] = statuteItems("W brzmieniu obowiązującym do 8 lipca 2018 r. termin wynosił dziesięć lat (art. 118 KC).", [now, then] as never);
    expect(both!.document.text).toContain("[Brzmienie obowiązujące]");
    expect(both!.document.text).toContain("[Brzmienie na 2005-01-26]");
    expect(statuteItems("Termin wynosił dziesięć lat (art. 118 KC).", [then] as never)[0]!.document.text).toContain("lat dziesięć");
  });
});
