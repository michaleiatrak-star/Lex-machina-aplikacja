import { describe, expect, it } from "vitest";
import { articleChanges, changeForUnit, changeReachesUnit, claimUnitPath } from "./amendment-instructions.js";
// Leksio's per-unit reading (plugin isap_tekst 6.144), user 2026-12-09.
const PART = "Art. 1. W ustawie z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych (Dz. U. z 2025 r. poz. 278) wprowadza się następujące zmiany: " +
    "1) w art. 15 ust. 1 wyrazy „przychodu” zastępuje się wyrazami „przychodów”; " +
    "2) w art. 16 w ust. 1: a) w pkt 4 lit. b i c otrzymują brzmienie: „b) nowe b, c) nowe c”, b) po pkt 11 dodaje się pkt 11a w brzmieniu: „11a) nowy punkt”; " +
    "3) w art. 17 uchyla się ust. 2. Art. 2. Ustawa wchodzi w życie z dniem 1 stycznia 2026 r.";
describe("nowele po t.j. per jednostka", () => {
    it("ścieżka jednostki z twierdzenia", () => {
        expect(claimUnitPath("art. 16 ust. 1 pkt 4 lit. b CIT")).toEqual([["ust", "1"], ["pkt", "4"], ["lit", "b"]]);
        expect(claimUnitPath("art. 415 § 2 KC")).toEqual([["par", "2"]]);
        expect(claimUnitPath("art. 16 CIT")).toEqual([]);
    });
    it("z punktu noweli zostają tylko litery sięgające jednostki", () => {
        const [change] = articleChanges(PART, "16");
        const pkt4 = changeForUnit(change, "16", claimUnitPath("art. 16 ust. 1 pkt 4 lit. c CIT"));
        expect(pkt4.instruction).toContain("w pkt 4 lit. b i c otrzymują brzmienie");
        expect(pkt4.instruction).not.toContain("11a");
        // "po pkt 11 dodaje się pkt 11a" does not change pkt 11.
        expect(changeForUnit(change, "16", claimUnitPath("art. 16 ust. 1 pkt 11 CIT"))).toBeNull();
        expect(changeForUnit(change, "16", claimUnitPath("art. 16 ust. 1 pkt 11a CIT")).instruction).toContain("11a");
        expect(changeForUnit(change, "16", claimUnitPath("art. 16 ust. 2 CIT"))).toBeNull();
        expect(changeForUnit(change, "16", [])).toBe(change);
    });
    it("bez liter: cały punkt albo nic; niejasność zostawia zmianę", () => {
        const [change] = articleChanges(PART, "17");
        expect(changeForUnit(change, "17", claimUnitPath("art. 17 ust. 2 CIT"))).toBe(change);
        expect(changeForUnit(change, "17", claimUnitPath("art. 17 ust. 1 CIT"))).toBeNull();
        expect(changeReachesUnit("w art. 17 i art. 18 ust. 3", "17", [["ust", "1"]])).toBeNull();
        expect(changeReachesUnit("w art. 17 ust. 2–4", "17", [["ust", "3"]])).toBe(true);
    });
});
