import { describe, expect, it } from "vitest";
import { detectForeignAddresses } from "../src/privacy/foreign-addresses.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

const found = (text: string) => detectForeignAddresses(text).map((span) => span.value);

// Postal addresses of other countries stayed in clear and "rue de Rivoli" became a person (2026-12-16).
describe("foreign postal addresses", () => {
  it("masks the street, postal code and locality, not the country", () => {
    expect(found("Pozwany, zamieszkały: Hauptstraße 5, 10115 Berlin, Niemcy.")).toEqual(["Hauptstraße 5, 10115 Berlin"]);
    expect(found("Powódka, zam. 12 rue de Rivoli, 75001 Paris.")).toEqual(["12 rue de Rivoli, 75001 Paris"]);
    expect(found("Świadek, bytem Na Příkopě 15, 110 00 Praha 1.")).toEqual(["Na Příkopě 15, 110 00 Praha 1"]);
    expect(found("Adres do doręczeń: Via Roma 12, 00184 Roma, Włochy.")).toEqual(["Via Roma 12, 00184 Roma"]);
    expect(found("Pozwany zamieszkały w 1010 Wien, Stephansplatz 1.")).toEqual(["1010 Wien, Stephansplatz 1"]);
    expect(found("Adres: Keizersgracht 123, 1015 CJ Amsterdam.")).toEqual(["Keizersgracht 123, 1015 CJ Amsterdam"]);
    expect(found("Rua Augusta 100, 1100-053 Lisboa, Portugalia")).toEqual(["Rua Augusta 100, 1100-053 Lisboa"]);
  });

  it("leaves article numbers, years, amounts and Polish addresses alone", () => {
    const text =
      "Zgodnie z art. 1010 Kodeksu cywilnego; w 2024 Berlin ogłosił; kwota 15000 Euro; w dniu 12.03.2024 Kraków; " +
      "od 2019 Wiedeń; Sąd Okręgowy w Katowicach, ul. Andrzeja 16/18, 40-061 Katowice; sygn. II CSK 123/45.";
    expect(found(text)).toEqual([]);
  });

  it("gives the address one token in the pseudonymised text", async () => {
    const out = await new LocalPolishPseudonymizer(new PseudonymizationVault()).pseudonymize("Adres do doręczeń: Via Roma 12, 00184 Roma, Włochy.");
    expect(out.text).toBe("Adres do doręczeń: [PII:ADDRESS:0001], Włochy.");
  });
});
