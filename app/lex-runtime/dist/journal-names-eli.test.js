import { describe, expect, it } from "vitest";
import { journalNamesEli } from "./verification-tool-runtime.js";
describe("journalNamesEli", () => {
    it("matches the act's own Dz.U. position", () => {
        expect(journalNamesEli("Dz.U. 2026 poz. 507", "DU/2026/507")).toBe(true);
        expect(journalNamesEli("Dz. U. z 2026 r. poz. 1046", "DU/2026/1046")).toBe(true);
    });
    it("rejects another position, year or missing ELI", () => {
        expect(journalNamesEli("Dz.U. 2026 poz. 508", "DU/2026/507")).toBe(false);
        expect(journalNamesEli("Dz.U. 2025 poz. 507", "DU/2026/507")).toBe(false);
        expect(journalNamesEli("Dz.U. 2026 poz. 507", undefined)).toBe(false);
    });
});
