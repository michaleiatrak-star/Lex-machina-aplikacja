import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { courtOfSignature } from "../src/court-of-signature.js";
import { courtOfRulingSignature } from "../src/court-roles.js";
import { signatureKey } from "../src/signature-key.js";

// Real signatures and interpretation numbers from the CBOSA, SP and EUREKA databases, with the
// shapes courtOfSignature did not know (seats with Polish letters, NSA before 2004, SOKiK).
const SAMPLE: Record<"CBOSA" | "SP" | "EUREKA", string[]> = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/court-roles/signatures.json"), "utf8"));

// The five keys merged into signatureKey, as they were.
const FORMER = {
  database: (value: string) => value.normalize("NFKC").replace(/\s+/gu, " ").replace(/\s*\/\s*/gu, "/").trim().toLocaleUpperCase("pl"),
  stripped: (value: string) => value.replace(/^sygn\.?\s*(?:akt\s*)?:?\s*/iu, "").replace(/\./g, "").replace(/\s+/g, " ").trim().toLocaleUpperCase("pl")
};

describe("one signature key", () => {
  const all = [...SAMPLE.CBOSA, ...SAMPLE.SP, ...SAMPLE.EUREKA];

  it("keeps the keys a database already stores", () => {
    const changed = all.filter((signature) => signatureKey(signature) !== FORMER.database(signature));
    expect(changed).toEqual([]);
  });

  it("reads a signature as written in an answer", () => {
    for (const signature of all) {
      expect(signatureKey(`sygn. akt ${signature}.`)).toBe(signatureKey(signature));
      expect(signatureKey(` Sygn.: ${signature.replace(/\//u, " / ")} `)).toBe(signatureKey(signature.replace(/\s*\/\s*/u, "/")));
    }
  });

  it("tells court signatures apart exactly as the dot-stripping keys did", () => {
    const courts = [...SAMPLE.CBOSA, ...SAMPLE.SP];
    for (const a of courts) for (const b of courts) expect(signatureKey(a) === signatureKey(b)).toBe(FORMER.stripped(a) === FORMER.stripped(b));
  });

  it("keeps the dots of an interpretation number", () => {
    expect(signatureKey("0114-KDIP4-2.4012.597.2024.2.MC")).toBe("0114-KDIP4-2.4012.597.2024.2.MC");
    expect(signatureKey("0114-KDIP4-2.4012.597.2024.2.MC")).not.toBe(signatureKey("0114-KDIP4-24.012.597.2024.2.MC"));
    // The dot-stripping keys made these two one.
    expect(FORMER.stripped("0114-KDIP4-2.4012.597.2024.2.MC")).toBe(FORMER.stripped("0114-KDIP4-24.012.597.2024.2.MC"));
  });
});

describe("court of a signature on real data", () => {
  it("knows every CBOSA and SP signature of the sample", () => {
    expect(SAMPLE.CBOSA.filter((signature) => courtOfSignature(signature) !== "NSA_WSA")).toEqual([]);
    expect(SAMPLE.SP.filter((signature) => courtOfSignature(signature) !== "POWSZECHNY")).toEqual([]);
  });

  it.each([
    ["I SA/Łd 312/11", "NSA_WSA"], ["II SAB/Łd 214/17", "NSA_WSA"], ["I SO/Wa 89/17", "NSA_WSA"], ["IV SA 2027/02", "NSA_WSA"],
    ["XVII AmC 45/03", "POWSZECHNY"], ["II AKzw 170/05", "POWSZECHNY"], ["I S 7/07", "POWSZECHNY"], ["III Ko-o 477/08", "POWSZECHNY"],
    ["II CSKP 89/26", "SN"], ["SK 3/20", "TK"], ["S 3/20", "TK"]
  ])("%s is %s", (signature, court) => {
    expect(courtOfSignature(signature)).toBe(court);
  });

  it("names the deciding court for the attribution's level", () => {
    expect(["I FSK 230/14", "II SA/Wa 1550/07", "I ACa 198/13", "VIII Ca 216/13", "III CZP 25/11", "I C 12/20"].map(courtOfRulingSignature)).toEqual([
      "Naczelny Sąd Administracyjny", "Wojewódzki Sąd Administracyjny", "Sąd Apelacyjny", "Sąd Okręgowy", "Sąd Najwyższy", ""
    ]);
  });
});
