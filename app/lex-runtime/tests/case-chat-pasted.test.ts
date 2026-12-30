import { describe, expect, it } from "vitest";
import { onlyKnownPlaceholders, updateRegister } from "../src/case-register.js";
import { pastedCaseDocument, withPastedCaseFiles } from "../src/session-executor.js";
import { contractFlags, contractGraph } from "../src/contract-graph.js";

const PROTOCOL = `PROTOKÓŁ PRZESŁUCHANIA ŚWIADKA
Komenda Miejska Policji w Krakowie, dnia 4 stycznia 2026 r.
Świadek [PII:PERSON:0003], lat 52, sprzedawczyni, w stosunku do stron obca, uprzedzona o odpowiedzialności karnej za składanie fałszywych zeznań, zeznała:
W dniu 3 stycznia 2026 r. do sklepu wszedł [PII:PERSON:0002], którego znam z widzenia. Zabrał z kasy pieniądze w kwocie 1 850 zł. Policję wezwał [PII:PERSON:0001].`;

describe("text pasted in a case chat", () => {
  it("is a document when long and naming persons, a question is not", () => {
    const pasted = pastedCaseDocument(`Wklejam protokół:\n\n${PROTOCOL}`);
    expect(pasted?.documentId).toMatch(/^message:[0-9a-f]{16}$/u);
    expect(pasted?.label).toContain("tekst wklejony w czacie");
    // An order with its data is no document (live 2026-12-29: the letter cited the order itself).
    const order = `Przygotuj wezwanie do zapłaty 12 000 zł z umowy pożyczki z 10 marca 2024 r. Pożyczkodawca: [PII:PERSON:0001], ul. Lipowa 1. Pożyczkobiorca: [PII:PERSON:0002], ul. Długa 5. ${"Termin zapłaty 7 dni, odsetki ustawowe za opóźnienie. ".repeat(6)}`;
    expect(order.length).toBeGreaterThan(400);
    expect(pastedCaseDocument(order)).toBeNull();
    // The same order as the interface sends it, behind the chosen skills' header; a pasted document keeps its text without it.
    const header = '__LEX_SKILLS_V1__ {"auto":false,"manual":["pisma-proste-v2"],"caseType":["pisma-proste-v2"]}\n';
    expect(pastedCaseDocument(header + order)).toBeNull();
    expect(pastedCaseDocument(header + PROTOCOL)).toEqual(pastedCaseDocument(PROTOCOL));
    expect(pastedCaseDocument(`Przygotuj odpowiedź na to pismo:\n\n${PROTOCOL}`)).not.toBeNull();
    expect(pastedCaseDocument("Co zeznał [PII:PERSON:0001] o zdarzeniu z 3 stycznia?")).toBeNull();
  });

  it("keeps only the entries whose persons the case key knows when names cannot join it", () => {
    const register = updateRegister(null, [{ documentId: "message:1", label: "protokół", chunks: [{ index: 0, text: PROTOCOL }] }]);
    const known = new Set(["[PII:PERSON:0001]", "[PII:PERSON:0002]"]);
    const kept = onlyKnownPlaceholders(register, "message:1", (token) => known.has(token));
    expect(kept.participants.map((item) => item.symbol).sort()).toEqual(["[PII:PERSON:0001]", "[PII:PERSON:0002]"]);
    expect(JSON.stringify(kept)).not.toContain("[PII:PERSON:0003]");
    expect(kept.events.some((item) => item.text.includes("[PII:PERSON:0002]"))).toBe(true);
  });

  it("gives contract parties their defined role and flags one-sided termination and a waiver of defences", () => {
    const text = `UMOWA POŻYCZKI
zawarta w Krakowie dnia 10 grudnia 2025 r. pomiędzy:
[PII:PERSON:0002], zwany dalej „Pożyczkobiorcą”,
a [PII:PERSON:0005], zwana dalej „Pożyczkodawcą”.
1. Pożyczkodawca udziela Pożyczkobiorcy pożyczki w kwocie 5 000 zł.
2. Pożyczkobiorca zwróci pożyczkę do dnia 31 grudnia 2025 r.
3. Pożyczkobiorca zrzeka się wszelkich zarzutów wobec Pożyczkodawcy.
4. Pożyczkodawca może wypowiedzieć umowę w każdym czasie bez podania przyczyny.
5. Każda ze stron może wypowiedzieć umowę w każdym czasie.`;
    const roles = updateRegister(null, [{ documentId: "d", label: "umowa", chunks: [{ index: 0, text }] }]).participants.map((item) => [item.symbol, item.roles]);
    expect(roles).toEqual([["[PII:PERSON:0002]", ["pożyczkobiorca"]], ["[PII:PERSON:0005]", ["pożyczkodawca"]]]);
    const graph = contractGraph(text)!;
    const flags = contractFlags(graph, graph.kind);
    expect(flags.find((flag) => flag.unit === "pkt 3")?.reason).toContain("zarzutów");
    expect(flags.find((flag) => flag.unit === "pkt 4")?.basis?.map((basis) => basis.article)).toEqual(["353¹"]);
    expect(flags.some((flag) => flag.unit === "pkt 5")).toBe(false);
  });

  it("is listed, searched and read by the case file tools under the case key", async () => {
    const files = withPastedCaseFiles({
      caseId: "case_x",
      listDocuments: async () => [{ documentId: "doc_a", totalPages: 2, chunks: 2 }],
      search: async () => [],
      readChunks: async () => ({ totalPages: 2, chunks: [] }),
      sharedKey: () => false
    }, { list: async () => [{ documentId: "message:0123456789abcdef", label: "protokół", text: PROTOCOL }], write: async () => undefined });
    expect((await files.listDocuments()).map((item) => item.documentId)).toEqual(["doc_a", "message:0123456789abcdef"]);
    expect((await files.search("pieniądze z kasy", 5))[0]?.documentId).toBe("message:0123456789abcdef");
    expect((await files.readChunks("message:0123456789abcdef", [0])).chunks[0]?.text).toBe(PROTOCOL);
    expect(files.sharedKey("message:0123456789abcdef")).toBe(true);
    expect(files.sharedKey("doc_a")).toBe(false);
  });
});
