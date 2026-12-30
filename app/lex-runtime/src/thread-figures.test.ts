import { describe, expect, it } from "vitest";
import { figuresPrompt, figureUsable, mergeFigures, openFields, turnFigures, validFigures } from "./thread-figures.js";
import { mergeThreadEvidence, threadEvidencePrompt, validThreadEvidence } from "./thread-evidence.js";
import { amountKeysIn } from "./amount-references.js";

const AT = "2026-12-30T10:00:00Z";
const answer = "Odsetki [PII:PERSON:0001] wynoszą **193,48 zł**, stopa 9,25%.\nPożyczka 12 000 zł.\nKoszt opinii 777,00 zł ⚠️ [NIEWERYFIKOWANE].\nOpłata 55,10 zł bez znacznika.\nRachunek: ⬛ [UZUPEŁNIJ: numer rachunku]";
const turn = (at = AT) => turnFigures({
  answer, given: ["Pożyczyłam 12 000 zł na 7%."], at,
  confirmed: new Set(amountKeysIn("193,48 zł 9,25%")), originOf: (key) => (key === "9,25P" ? "M.P. 2026 poz. 367" : "obliczenie aplikacji")
});

describe("figures of a case kept with their check", () => {
  it("keeps given, confirmed and marked ones apart, without personal data", () => {
    const by = Object.fromEntries(turn().map((figure) => [figure.key, figure]));
    expect(by["12000Z"]!.status).toBe("GIVEN");
    expect(by["7P"]!.status).toBe("GIVEN");
    expect(by["193,48Z"]).toMatchObject({ status: "CONFIRMED", origin: "obliczenie aplikacji" });
    expect(by["193,48Z"]!.about).not.toContain("PII");
    expect(by["9,25P"]).toMatchObject({ status: "CONFIRMED", announced: true, origin: "M.P. 2026 poz. 367" });
    expect(by["777Z"]!.status).toBe("UNCONFIRMED");
    expect(by["55,10Z"]).toBeUndefined();
    expect(openFields(answer)).toEqual(["numer rachunku"]);
  });

  it("reuses what is confirmed, never what was marked, and an announced rate for a week only", () => {
    const usable = (now: string) => turn().filter((figure) => figureUsable(figure, new Date(now))).map((figure) => figure.key).sort();
    expect(usable("2026-12-31T10:00:00Z")).toEqual(["12000Z", "193,48Z", "7P", "9,25P"]);
    expect(usable("2027-01-15T10:00:00Z")).toEqual(["12000Z", "193,48Z", "7P"]);
  });

  it("does not renew the day of a check by repeating the figure, and a new check replaces a mark", () => {
    const repeated = turnFigures({ answer: "Stopa 9,25% i 777,00 zł.", given: [], at: "2027-01-03T10:00:00Z", confirmed: new Set(["9,25P", "777Z"]), originOf: () => undefined });
    const merged = mergeFigures(turn(), repeated);
    expect(merged.find((figure) => figure.key === "9,25P")).toMatchObject({ at: AT, origin: "M.P. 2026 poz. 367", announced: true });
    expect(merged.find((figure) => figure.key === "777Z")!.status).toBe("CONFIRMED");
    expect(mergeFigures(turn(), turnFigures({ answer: "12 000 zł ⚠️ [NIEWERYFIKOWANE]", given: [], at: AT, confirmed: new Set(), originOf: () => undefined })).find((figure) => figure.key === "12000Z")!.status).toBe("GIVEN");
  });

  it("goes through the case's memory and into the next prompt; fields stay until the next letter", () => {
    const first = mergeThreadEvidence(null, [], [], AT, { figures: turn(), openFields: ["numer rachunku"] });
    const stored = validThreadEvidence(JSON.parse(JSON.stringify(mergeThreadEvidence(first, [], [], AT, {}))))!;
    expect(stored.figures).toHaveLength(5);
    expect(stored.openFields).toEqual(["numer rachunku"]);
    const prompt = threadEvidencePrompt(stored, { reused: [], recheck: [] });
    expect(prompt).toContain("193,48 zł");
    expect(prompt).toContain("Pola pisma nadal puste: numer rachunku");
    expect(mergeThreadEvidence(stored, [], [], AT, { openFields: [] }).openFields).toBeUndefined();
    expect(validFigures([{ key: "1Z", value: "1 zł", status: "INNY", at: AT }])).toEqual([]);
    expect(figuresPrompt([], [])).toEqual([]);
  });
});
