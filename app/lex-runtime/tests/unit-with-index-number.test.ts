import { describe, expect, it } from "vitest";
import { claimedUnitState } from "../src/legal-source-verifier.js";

// The stored copy of the KPC (Dz.U. 2026 poz. 468) as the PDF reading gives it.
const COPY =
  "Art. 193. § 1. Zmiana powództwa jest dopuszczalna, jeżeli nie wpływa na właściwość sądu.\n§ 2. Jeżeli w myśl przepisu poprzedzającego zmiana nie jest dopuszczalna.\n§ 2 [1] . Z wyjątkiem spraw o roszczenia alimentacyjne zmiana powództwa może być dokonana jedynie w piśmie procesowym.\n§ 3. Jeżeli powód występuje z nowym roszczeniem.\n§ 4. (uchylony)";

describe("a paragraph with an index number in a stored copy", () => {
  it("is found however the claim writes it", () => {
    for (const claim of ["art. 193 § 2¹ KPC", "art. 193 § 2^1 KPC", "art. 193 § 2[1] KPC"]) expect(claimedUnitState(claim, COPY, []).state, claim).toBe("IN_FORCE");
    expect(claimedUnitState("art. 193 § 2 KPC", COPY, []).state).toBe("IN_FORCE");
  });
  it("a paragraph the article does not have is still missing, a repealed one repealed", () => {
    expect(claimedUnitState("art. 193 § 2² KPC", COPY, []).state).toBe("MISSING");
    expect(claimedUnitState("art. 193 § 21 KPC", COPY, []).state).toBe("MISSING");
    expect(claimedUnitState("art. 193 § 4 KPC", COPY, []).state).toBe("REPEALED");
    expect(claimedUnitState("art. 193 § 4 KPC", COPY.replace("§ 4.", "§ 3 [1] . (uchylony)\n§ 4."), []).state).toBe("REPEALED");
  });
});
