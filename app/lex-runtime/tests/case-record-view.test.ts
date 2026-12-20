import { describe, expect, it } from "vitest";
import { caseRecordView } from "../src/case-record-view.js";
import { updateRegister } from "../src/case-register.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

describe("case findings for the case file preview", () => {
  const register = {
    schemaVersion: 1 as const,
    updatedAt: "2026-12-11T10:00:00.000Z",
    documents: { doc_a: { label: "D01 Pozew", chunks: [0] } },
    participants: [{ symbol: "[PII:PERSON:0001]", kind: "OSOBA" as const, roles: ["powód"], sources: [{ documentId: "doc_a", chunkIndex: 0 }] }],
    events: [{ documentId: "doc_a", chunkIndex: 0, date: "2026-03-02", text: "[PII:PERSON:0001] wezwał do zapłaty 48 000 zł." }],
    facts: [{ documentId: "doc_a", chunkIndex: 0, kind: "KWOTA" as const, speaker: "[PII:PERSON:0001]", text: "Żąda zapłaty 48 000 zł." }]
  };
  const matrix = {
    facts: [
      { topic: "wezwanie", attribute: "data", value: "2 marca", record: "Protokół 1", quote: "w marcu wezwał", documentId: "doc_a", chunkIndex: 0 },
      { topic: "wezwanie", attribute: "data", value: "kwiecień", record: "Protokół 2", quote: "w kwietniu wezwał", documentId: "doc_b", chunkIndex: 0 }
    ],
    failures: []
  };
  const memory = {
    register,
    factMatrices: { "witness:m:abc": { at: "2026-12-11T11:00:00.000Z", value: matrix } },
    chronology: { text: "2026-03-02 — wezwanie przez [PII:PERSON:0001]", updatedAt: "2026-12-11T09:00:00.000Z" },
    court: { nazwa: "Sąd Rejonowy w Lublinie", wydzial: "I Wydział Cywilny", sygnatura: "I C 12/26", zrodlo: "AKTA" as const, at: "2026-12-11T08:00:00.000Z" }
  };

  it("keeps the symbols for an account that may not re-identify", () => {
    const view = caseRecordView(memory, (_id, text) => text, false);
    expect(view.reidentified).toBe(false);
    expect(view.parties).toEqual([{ name: "[PII:PERSON:0001]", kind: "OSOBA", roles: ["powód"], sources: [{ documentId: "doc_a", label: "D01 Pozew" }] }]);
    expect(view.court).toEqual({ name: "Sąd Rejonowy w Lublinie", department: "I Wydział Cywilny", signature: "I C 12/26", source: "AKTA" });
    expect(view.events[0]).toMatchObject({ date: "2026-03-02", source: { label: "D01 Pozew" } });
    expect(view.facts[0]).toMatchObject({ kind: "KWOTA", text: "Żąda zapłaty 48 000 zł." });
    expect(view.matrices).toHaveLength(1);
    expect(view.matrices[0]!.kind).toBe("ZEZNANIA");
    expect(view.matrices[0]!.rows[0]).toMatchObject({ topic: "wezwanie", attribute: "data", differs: true });
    expect(view.matrices[0]!.rows[0]!.cells.map((cell) => cell.values[0])).toEqual(["2 marca", "kwiecień"]);
  });

  it("puts the names back by the case's shared key", () => {
    const snapshot = {
      counters: { PERSON: 1 },
      tokens: [{ token: "[PII:PERSON:0001]", kind: "PERSON" as const, value: "Jan Kowalski", createdAt: "2026-12-11T08:00:00.000Z" }]
    };
    const shared = new PseudonymizationVault(snapshot as never);
    const view = caseRecordView(memory, (_id, text) => shared.deanonymize(text), true);
    expect(view.parties[0]!.name).toBe("Jan Kowalski");
    expect(view.events[0]!.text).toBe("Jan Kowalski wezwał do zapłaty 48 000 zł.");
    expect(view.chronology!.text).toContain("Jan Kowalski");
  });

  it("an empty case memory gives empty lists", () => {
    const view = caseRecordView({}, (_id, text) => text, false);
    expect(view).toMatchObject({ updatedAt: null, court: null, parties: [], facts: [], events: [], chronology: null, matrices: [], contracts: [] });
    expect(updateRegister(null, []).participants).toEqual([]);
  });

  // User 2026-12-20: an agreement's dependency matrix kept with the case is shown apart from the fact matrices.
  it("shows the dependency matrix of an agreement, the names put back", () => {
    const graph = {
      kind: "CONTRACT_GRAPH",
      documentId: "doc_u",
      label: "umowa",
      parties: ["Wynajmujący", "Najemca"],
      nodes: [
        { unit: "pkt 2", text: "Czynsz wynosi 2 500 zł, płaci [PII:PERSON:0001].", bound: [], favour: [], kinds: [], references: [], topics: ["czynsz"] },
        { unit: "pkt 7", text: "Czynsz najmu wynosi 3 000 zł.", bound: [], favour: [], kinds: [], references: [], topics: ["czynsz"] }
      ],
      edges: [{ from: "pkt 2", to: "pkt 7", relation: "SPRZECZNOŚĆ", note: "czynsz: 2500 zł i 3000 zł — która kwota wiąże" }]
    };
    const view = caseRecordView(
      { factMatrices: { ...memory.factMatrices, "contract:doc_u": { at: "2026-12-20T10:00:00.000Z", value: graph } } },
      (_id, text) => text.replace("[PII:PERSON:0001]", "Tomasz Lewandowski"),
      true
    );
    expect(view.matrices).toHaveLength(1);
    expect(view.contracts).toEqual([
      expect.objectContaining({ documentId: "doc_u", label: "umowa", parties: ["Wynajmujący", "Najemca"], relations: [{ from: "pkt 2", relation: "SPRZECZNOŚĆ", to: "pkt 7", note: "czynsz: 2500 zł i 3000 zł — która kwota wiąże" }] })
    ]);
    expect(view.contracts[0]!.points[0]!.text).toBe("Czynsz wynosi 2 500 zł, płaci Tomasz Lewandowski.");
    // Each point's dependencies, the contradiction marked as risky, and the kind read from the stored graph.
    expect(view.contracts[0]!.points[0]).toMatchObject({ dependsOn: ["pkt 7 (sprzeczność)"], affects: ["pkt 7 (sprzeczność)"] });
    expect(view.contracts[0]!.points[1]!.flags).toEqual([expect.objectContaining({ level: "RYZYKOWNA" })]);
  });
  it("a stored kind and the wording of its provisions are shown", () => {
    const graph = {
      kind: "CONTRACT_GRAPH",
      documentId: "doc_k",
      label: "umowa",
      parties: ["Sprzedawca", "Kupujący"],
      nodes: [{ unit: "pkt 1", text: "Kupujący zrzeka się roszczeń.", bound: ["Kupujący"], favour: [], kinds: ["ZRZECZENIE"], references: [], topics: [] }],
      edges: [],
      contractKind: { type: "KONSUMENCKA", subject: "SPRZEDAZ", dwelling: false, businesses: ["Sprzedawca"], subjectLabel: "sprzedaż", typeLabel: "konsumencka", module: "J8", regime: "art. 385¹ KC", provisions: [{ act: "KC", article: "535", wording: "Przez umowę sprzedaży...", source: "DU/2026/795, kopia ELI z 2026-11-19" }] },
      flags: [{ unit: "pkt 1", level: "MOZLIWA_NIEDOZWOLONA", reason: "zrzeczenie", basis: [{ act: "KC", article: "385¹", unit: "§ 1", wording: "Postanowienia...", source: "kopia" }], register: [{ signature: "XVII AmC 1/10", date: "2010-01-01", text: "klauzula", url: "" }] }]
    };
    const view = caseRecordView({ factMatrices: { "contract:doc_k": { at: "2026-12-20T10:00:00.000Z", value: graph } } }, (_id, text) => text, true);
    const contract = view.contracts[0]!;
    expect(contract.kind).toMatchObject({ module: expect.stringContaining("J8") });
    expect(contract.kind!.provisions[0]).toMatchObject({ wording: "Przez umowę sprzedaży..." });
    expect(contract.points[0]!.flags![0]).toMatchObject({ level: "MOZLIWA_NIEDOZWOLONA", register: [expect.objectContaining({ signature: "XVII AmC 1/10" })] });
    expect(contract.points[0]!.flags![0]!.basis[0]!.citation).toContain("385¹");
  });
});
