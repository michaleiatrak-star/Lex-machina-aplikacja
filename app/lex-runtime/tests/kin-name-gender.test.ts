import { describe, expect, it } from "vitest";
import { roleGender } from "../src/privacy/pseudonymizer.js";

// Live claim 2027-01-01: the claimant's wife, named only by her first name, became a man in the list of witnesses.
describe("płeć osoby po wyrazie pokrewieństwa z zaimkiem", () => {
  it("imię po „mną żona”, „jego córka” jest imieniem tej kobiety", () => {
    expect(roleGender("[notatka: „opiekowała się mną żona Bronisława, nic jej nie płaciłem”]", "Bronisława")).toBe("f");
    expect(roleGender("Zeznawała jego córka Czesława.", "Czesława")).toBe("f");
    expect(roleGender("Pomagał mi syn Aleksander.", "Aleksander")).toBe("m1");
  });
  it("bez zaimka imię może być cudzym dopełniaczem, więc nie rozstrzyga", () => {
    expect(roleGender("W sklepie była żona Bronisława.", "Bronisława")).toBeUndefined();
    expect(roleGender("Zeznawała matka Jana.", "Jana")).toBeUndefined();
    expect(roleGender("Córka Jana i Marii.", "Jana")).toBeUndefined();
  });
});
