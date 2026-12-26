import { describe, expect, it } from "vitest";
import { compactToolResults, ToolResultCompactor } from "./tool-result-compact.js";

const amendments = Array.from({ length: 4 }, (_, index) => ({ eli: `DU/2026/${830 + index}`, dzU: `Dz.U. 2026 poz. ${830 + index}`, from: "2026-07-08", status: "WESZLA_W_ZYCIE" }));
const item = (article: string, page: number, extra: Record<string, unknown> = {}) => ({
  claim: `art. ${article} KPC`,
  status: "VERIFIED",
  freshness: { currentEli: "DU/2026/468", amendments, ...extra },
  sourceLink: `https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf#page=${page}`,
  evidence: `Art. ${article}. Brzmienie.`,
  marker: `✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf#page=${page}, 2026-12-25]`
});

describe("tool results without repetitions", () => {
  it("gives the act's amendments once and keeps each article's wording, marker and own amending points", () => {
    const compactor = new ToolResultCompactor();
    const changes = [{ dzU: "Dz.U. 2026 poz. 1296", instruction: "w art. 30 dodaje się …" }];
    const body = JSON.parse(compactor.compact(JSON.stringify({ results: [item("17", 6), item("30", 7, { articleChanges: changes })] })));
    expect(body.results[0].freshness.amendments).toEqual(amendments);
    expect(body.results[1].freshness.amendments).toBe("Te same zmiany aktu DU/2026/468 co przy art. 17 KPC (4).");
    expect(body.results[1].freshness.articleChanges).toEqual(changes);
    expect(body.results[1].evidence).toBe("Art. 30. Brzmienie.");
    expect(body.results[1].marker).toContain("#page=7");
    expect(body.results[1].sourceLink).toBeUndefined();
    // The next call of the same conversation.
    expect(JSON.parse(compactor.compact(JSON.stringify(item("46", 9)))).freshness.amendments).toContain("co przy art. 17 KPC");
  });

  it("another list of amendments is given in full", () => {
    const compactor = new ToolResultCompactor();
    compactor.compact(JSON.stringify(item("17", 6)));
    const other = { ...item("5", 3), freshness: { currentEli: "DU/2026/795", amendments } };
    expect(JSON.parse(compactor.compact(JSON.stringify(other))).freshness.amendments).toEqual(amendments);
  });

  it("leaves other results as they are, and starts anew with every conversation", async () => {
    expect(new ToolResultCompactor().compact("[1, 2]")).toBe("[1, 2]");
    const text = JSON.stringify({ status: "FOUND", text: "Uzasadnienie …" });
    expect(new ToolResultCompactor().compact(text)).toBe(text);
    const run = async () => [{ tool_use_id: "a", content: JSON.stringify(item("17", 6)) }];
    for (let conversation = 0; conversation < 2; conversation += 1) {
      const [result] = await compactToolResults(run)([]);
      expect(JSON.parse(result!.content).freshness.amendments).toEqual(amendments);
    }
  });
});
