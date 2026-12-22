import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderAdapter, ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor, SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";
import type { StoredMatrix } from "../src/fact-matrix.js";
import { factMatrixPrompt, factRows, matrixRecall, unreadPassages } from "../src/fact-matrix.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { writeJurisdictionManifest } from "./jurisdiction-fixture.js";

// User 2026-12-20: a matrix built for a pleading serves the later questions of the case as a map of
// the files; the model reads each passage again before it relies on it; one protocol gets a matrix.
const DR = "dr-03-prawo-karne-wykroczenia-egzekucja";
const CASE = "case_0123456789abcdef0123456789abcdef";
const SUS = "doc_aaaaaaaaaaaaaaaaaaaaaaaa";
const VIC = "doc_bbbbbbbbbbbbbbbbbbbbbbbb";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function registry(): LexSkillRegistry {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-matrix-recall-"));
  roots.push(root);
  for (const name of ["prawny-router-v3", "prawo-polskie-v2", DR]) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, "SKILL.md"), `---\nname: ${name}\nversion: "1.0"\ndescription: "test"\n---\n# ${name}\n`);
  }
  fs.mkdirSync(path.join(root, "shared"), { recursive: true });
  fs.writeFileSync(path.join(root, "shared", "PRAWO-HARDGATE.md"), "# hard gate\n");
  writeJurisdictionManifest(root);
  fs.mkdirSync(path.join(root, "prawny-router-v3", "references"), { recursive: true });
  fs.writeFileSync(path.join(root, "prawny-router-v3", "references", "KROK0A-anonimizer.md"), "# anon\n");
  fs.writeFileSync(path.join(root, "prawny-router-v3", "references", "KROK1-detekcja.md"), "# detect\n");
  fs.writeFileSync(path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"), DR + "\n");
  const result = new LexSkillRegistry(root);
  result.scan();
  return result;
}

const SUSPECT = `[STRONA 1 · DIGITAL]
PROTOKÓŁ PRZESŁUCHANIA PODEJRZANEGO
Komenda Powiatowa Policji, dnia 5 maja 2026 r.
Podejrzany [PII:PERSON:0001], pouczony o prawach podejrzanego, wyjaśnia:
W dniu 3 maja 2026 r. około godziny 23:00 byłem w barze. To pokrzywdzony [PII:PERSON:0002] pierwszy zamachnął się na mnie butelką.`;
const VICTIM = `[STRONA 1 · DIGITAL]
PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA (POKRZYWDZONEGO)
Komenda Powiatowa Policji, dnia 4 maja 2026 r.
Pokrzywdzony [PII:PERSON:0002], pouczony o odpowiedzialności karnej za fałszywe zeznania, zeznaje:
W dniu 3 maja 2026 r. około godziny 22:30 podejrzany [PII:PERSON:0001] bez powodu uderzył mnie pięścią w twarz.`;

const line = (item: object) => JSON.stringify(item);
const FACTS: Record<string, string[]> = {
  suspect: [
    line({ temat: "zdarzenie w barze", cecha: "godzina", wartosc: "około 23:00", cytat: "około godziny 23:00 byłem w barze" }),
    line({ temat: "zdarzenie w barze", cecha: "kto zaatakował pierwszy", wartosc: "pokrzywdzony", cytat: "pierwszy zamachnął się na mnie butelką" })
  ],
  victim: [
    line({ temat: "zdarzenie w barze", cecha: "godzina", wartosc: "około 22:30", cytat: "około godziny 22:30 podejrzany" }),
    line({ temat: "zdarzenie w barze", cecha: "kto zaatakował pierwszy", wartosc: "podejrzany", cytat: "bez powodu uderzył mnie pięścią w twarz" })
  ]
};

function setup(readOnAnswer: boolean) {
  const prompts: string[] = [];
  const adapter: ProviderAdapter = {
    id: "openai",
    label: "scripted",
    capabilities: { streaming: true, tools: true, reasoning: false, modelDiscovery: false },
    async stream(received: ProviderStreamParams) {
      const system = received.systemPrompt ?? "";
      const user = received.messages.map((message) => (typeof message.content === "string" ? message.content : "")).join("\n");
      if (/Etap 1 budowy macierzy/u.test(system)) {
        const heads = [...user.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
        return { fullText: line({ temat: "zdarzenie w barze", cechy: ["godzina", "kto zaatakował pierwszy"], dokumenty: heads }) };
      }
      if (/Etap 2 budowy macierzy|pokryci/u.test(system)) return { fullText: (/wyjaśnia/u.test(user) ? FACTS.suspect : FACTS.victim)!.join("\n") };
      prompts.push(system);
      if (readOnAnswer && /Fragmenty do doczytania/u.test(system)) {
        await received.runTools?.([{ id: "r", name: "read_case_file", input: { documentId: VIC, chunks: [1] } }]);
        await received.runTools?.([{ id: "s", name: "read_case_file", input: { documentId: SUS, chunks: [1] } }]);
      }
      return { fullText: "Gotowe." };
    }
  };
  const providers = new ProviderRegistry();
  providers.register(adapter);
  const executor = new SafeSessionExecutor(registry(), new ProviderGateway(providers));
  const seed = new PseudonymizationVault();
  seed.getOrCreate("PERSON", "Osoba Pierwsza");
  seed.getOrCreate("PERSON", "Osoba Druga");
  const matrices: Record<string, { at: string; value: unknown }> = {};
  const caseFiles = {
    caseId: CASE,
    listDocuments: async () => [{ documentId: SUS, totalPages: 1, chunks: 1 }, { documentId: VIC, totalPages: 1, chunks: 1 }],
    search: async () => [],
    readChunks: async (documentId: string) => ({ totalPages: 1, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text: documentId === SUS ? SUSPECT : VICTIM }] }),
    sharedKey: () => true
  };
  const attach = (documents: Array<[string, string]>) =>
    documents.map(([documentId, text]) => ({ documentId, caseId: CASE, sourceScope: "CASE_KNOWLEDGE" as const, sharedKey: true, chunks: [{ index: 1, pageStart: 1, pageEnd: 1, text }] }));
  const run = async (query: string, documents: Array<[string, string]>, totalPages?: number) => {
    const before = prompts.length;
    const result = await executor.execute({
      privacySeed: seed.snapshot(),
      query,
      ...(documents.length ? { documentAttachments: attach(documents).map((item) => ({ ...item, ...(totalPages ? { totalPages } : {}) })) } : {}),
      caseFiles,
      caseMatrixStore: {
        read: async (key: string) => matrices[key]?.value ?? null,
        write: async (key: string, value: unknown) => {
          matrices[key] = { at: new Date().toISOString(), value };
        },
        list: async () => Object.entries(matrices).map(([key, entry]) => ({ key, ...entry }))
      },
      provider: "openai",
      model: "test",
      primarySkill: DR,
      mode: "PRAWNIK"
    });
    const events = result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? [];
    return { prompt: prompts.slice(before).at(-1) ?? "", events };
  };
  return { run, matrices };
}

const PLEADING = "Przygotuj wniosek dowodowy do sądu w imieniu pokrzywdzonego na podstawie protokołów.";

describe("the case's fact matrix in later turns", () => {
  it("gives a later question the rows it is about and checks that the passages were read again", async () => {
    const { run, matrices } = setup(true);
    await run(PLEADING, [[SUS, SUSPECT], [VIC, VICTIM]]);
    expect(Object.keys(matrices).some((key) => key.startsWith("documents:"))).toBe(true);
    const { prompt, events } = await run("Kto według pokrzywdzonego zaatakował pierwszy i o której godzinie?", []);
    expect(prompt).toContain("# MACIERZ FAKTÓW SPRAWY Z AKT");
    expect(prompt).toMatch(/kto zaatakował pierwszy · RÓŻNE/u);
    expect(prompt).toContain(`Fragmenty do doczytania: `);
    expect(prompt).toContain(`${VIC}:1`);
    expect(events.find((event) => event.target === "MATRIX_RECALL")).toMatchObject({ status: "OK", detail: { passages: 2, read: 2 } });
  });

  it("marks the turn when the model relied on the matrix without reading the passages", async () => {
    const { run } = setup(false);
    await run(PLEADING, [[SUS, SUSPECT], [VIC, VICTIM]]);
    const { events } = await run("Kto zaatakował pierwszy według pokrzywdzonego?", []);
    expect(events.find((event) => event.target === "MATRIX_RECALL")).toMatchObject({ status: "DEGRADED", detail: { read: 0 } });
  });

  it("asks for no read when the passages are in the context, and gives nothing for an unrelated question", async () => {
    const { run } = setup(false);
    await run(PLEADING, [[SUS, SUSPECT], [VIC, VICTIM]]);
    const inContext = await run("Kto zaatakował pierwszy?", [[SUS, SUSPECT], [VIC, VICTIM]]);
    expect(inContext.prompt).toContain("# MACIERZ FAKTÓW SPRAWY Z AKT");
    expect(inContext.prompt).not.toContain("Fragmenty do doczytania");
    expect(inContext.events.some((event) => event.target === "MATRIX_RECALL")).toBe(false);
    const unrelated = await run("Jakie są koszty sądowe apelacji?", []);
    expect(unrelated.prompt).not.toContain("# MACIERZ FAKTÓW SPRAWY Z AKT");
  });

  it("builds a matrix for a pleading on one hearing protocol", async () => {
    const { run, matrices } = setup(false);
    const { prompt, events } = await run(PLEADING, [[VIC, VICTIM]]);
    expect(events.find((event) => event.target === "DOCUMENT_FACT_MATRIX")?.status).toBe("OK");
    expect(prompt).toContain("# MACIERZ FAKTÓW Z DOKUMENTÓW SPRAWY");
    expect(Object.keys(matrices).length).toBe(1);
  });
});

describe("the agreement's graph of provisions in later turns", () => {
  const POINTS = [
    "§ 1 Wynajmujący oddaje Najemcy lokal użytkowy do używania.",
    "§ 2 Najemca zapłaci czynsz 5000 zł miesięcznie do 10. dnia miesiąca.",
    "§ 3 Najemca zapłaci karę umowną 500 zł za każdy dzień opóźnienia w zwrocie lokalu.",
    "§ 4 Wynajmujący może wypowiedzieć umowę z zachowaniem terminu 3 miesięcy.",
    "§ 5 Najemca wpłaci kaucję 10 000 zł, którą Wynajmujący zwróci po zwrocie lokalu."
  ];
  const LEASE = `UMOWA NAJMU\nzawarta w dniu 5 maja 2025 r. pomiędzy A, zwanym dalej „Wynajmującym”, a B, zwanym dalej „Najemcą”.\n${POINTS.join("\n")}`;
  const nodes = (value: unknown) => (value as { nodes: unknown[] } | undefined)?.nodes.length ?? 0;

  it("a part of the agreement does not replace the whole one's graph, and a turn without it gets the kept graph", async () => {
    const { run, matrices } = setup(false);
    await run("Przeanalizuj umowę najmu.", [[SUS, LEASE]]);
    const key = `contract:${SUS}`;
    const whole = nodes(matrices[key]?.value);
    expect(whole).toBe(5);
    const next = await run("Oceń karę umowną z § 3 umowy.", []);
    expect(next.prompt).toContain("# GRAF RELACJI POSTANOWIEŃ Z AKT SPRAWY");
    expect(next.prompt).toContain("Umowy nie ma w kontekście tej tury");
    const unrelated = await run("Jakie są koszty sądowe apelacji?", []);
    expect(unrelated.prompt).not.toContain("# GRAF RELACJI POSTANOWIEŃ");
    // Two of the three pages only.
    const partial = await run("Przeanalizuj umowę najmu.", [[SUS, LEASE.split("\n").slice(0, 5).join("\n")]], 3);
    expect(nodes(matrices[key]?.value)).toBe(whole);
    expect(partial.prompt).toContain("| § 5 |");
  });
});

describe("matrixRecall", () => {
  const stored: StoredMatrix[] = [
    {
      key: "documents:x",
      at: "2026-12-20T10:00:00Z",
      value: {
        facts: [
          { topic: "wypowiedzenie", attribute: "data", value: "15 maja 2025", record: "D01", quote: "W dniu 15 maja 2025 r.", documentId: "doc-1", chunkIndex: 2 },
          { topic: "wynagrodzenie", attribute: "kwota", value: "6 400 zł", record: "D01", quote: "w kwocie 6 400 zł", documentId: "doc-1", chunkIndex: 3 }
        ]
      }
    }
  ];

  it("picks the rows of the question and, without the read tool, says the fact was not checked again", () => {
    const recall = matrixRecall(stored, "Kiedy wręczono wypowiedzenie?", { readTool: null })!;
    expect(recall.rows).toBe(1);
    expect(recall.prompt).toContain("wypowiedzenie / data");
    expect(recall.prompt).not.toContain("wynagrodzenie");
    expect(recall.prompt).toContain("nie sprawdzono go ponownie");
    expect(unreadPassages(recall.passages, [{ documentId: "doc-1", chunks: [{ index: 2 }] }])).toEqual([]);
  });
});

describe("a difference within one document (test 2026-12-20, case 3)", () => {
  const fact = (attribute: string, value: string, quote: string) => ({ topic: "napad", attribute, value, quote, record: "D01", documentId: "doc_a", chunkIndex: 1 });
  const rows = factRows([
    fact("godzina", "około 21:00", "około godziny 21:00"),
    fact("godzina", "około 23:00", "około godziny 23:00"),
    fact("kto zabrał telefon", "[PII:PERSON:0003]", "a [PII:PERSON:0003] zabrał mi telefon"),
    fact("kto zabrał telefon", "[PII:PERSON:0002]", "Telefon zabrał mi [PII:PERSON:0002]"),
    fact("przebieg", "trzymał za ręce", "trzymał mnie za ręce"),
    fact("przebieg", "zabrał telefon i portfel", "zabrał mi telefon i portfel")
  ] as never);
  const row = (attribute: string) => rows.find((item) => item.attribute === attribute)!;

  it("marks two values of one attribute in the same document, the hour and a person included", () => {
    expect(row("godzina")).toMatchObject({ differs: true, inRecord: true });
    expect(row("kto zabrał telefon")).toMatchObject({ differs: true, inRecord: true });
    expect(factMatrixPrompt("", rows, 0, "documents")).toContain("godzina · RÓŻNE (w tym samym dokumencie)");
  });

  it("takes parts of one account for no difference", () => {
    expect(row("przebieg").differs).toBe(false);
  });
});
