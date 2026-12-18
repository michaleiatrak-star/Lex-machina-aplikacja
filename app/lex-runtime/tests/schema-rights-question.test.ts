import { describe, expect, it } from "vitest";
import { asksAbout, draftingSchema } from "../src/skill-schema-catalog.js";

// Live test 2026-12-18: a consumer's question about a refused complaint went to the simple-letters
// skill (schema "reklamacja") instead of an analysis of the consumer's rights.
describe("pytanie o uprawnienia to analiza, nie pismo", () => {
  const entries = [{ code: "REK", label: "reklamacja", resources: ["x.md"], alternatives: [["reklamacja", "towaru"], ["reklamacja"]] }];
  const question = "Kupiłem używany samochód od przedsiębiorcy, ujawniła się wada ukryta, a sprzedawca odmawia reklamacji. Jakie mam uprawnienia?";

  it("„jakie mam uprawnienia” nie wybiera schematu pisma", () => {
    expect(asksAbout(question)).toBe(true);
    expect(draftingSchema(entries as never, question)).toBeNull();
    expect(asksAbout("Co mi przysługuje po odmowie reklamacji?")).toBe(true);
  });

  it("prośba o napisanie reklamacji nadal wybiera schemat", () => {
    expect(draftingSchema(entries as never, "Napisz reklamację towaru do sklepu.")?.code).toBe("REK");
  });
});
