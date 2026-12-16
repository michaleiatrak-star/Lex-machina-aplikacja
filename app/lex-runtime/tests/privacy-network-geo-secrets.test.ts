import { describe, expect, it } from "vitest";
import { detectIdentifiers } from "../src/privacy/identifiers.js";

const found = (text: string, kind: string) => detectIdentifiers(text).filter((span) => span.kind === kind).map((span) => span.value);

// IP/MAC addresses, GPS coordinates and secrets, the kinds Poufnik masks that we did not (2026-12-16).
describe("network addresses, coordinates and secrets", () => {
  it("masks IPv4, IPv6 and MAC addresses", () => {
    expect(found("Logowanie z adresu 192.168.1.20 oraz 83.12.204.7.", "NETWORK_ID")).toEqual(["192.168.1.20", "83.12.204.7"]);
    expect(found("IPv6 2001:db8::8a2e:370:7334 w logu", "NETWORK_ID")).toEqual(["2001:db8::8a2e:370:7334"]);
    expect(found("karta sieciowa 00:1A:2B:3C:4D:5E i 00-1a-2b-3c-4d-5f", "NETWORK_ID")).toEqual(["00:1A:2B:3C:4D:5E", "00-1a-2b-3c-4d-5f"]);
  });

  it("leaves dates, times, amounts and article numbers alone", () => {
    const text = "Dnia 12.03.2024 r. o 12:30:45 zapłacono 1.500,00 zł; art. 1.2 i § 3.4.5; wersja 256.1.1.1; sygn. akt I C 123/24.";
    expect(found(text, "NETWORK_ID")).toEqual([]);
    expect(found(text, "GEO_POSITION")).toEqual([]);
    expect(found(text, "SECRET")).toEqual([]);
  });

  it("masks GPS coordinates in decimal and degree notation, not short decimals", () => {
    expect(found("Zdjęcie wykonano w punkcie 50.06465, 19.94498.", "GEO_POSITION")).toEqual(["50.06465, 19.94498"]);
    expect(found("pozycja 50°03'53.0\"N 19°56'42.0\"E", "GEO_POSITION")).toHaveLength(1);
    expect(found("wartości 1.5, 2.5 oraz 3.25, 4.75", "GEO_POSITION")).toEqual([]);
    expect(found("punkt 95.12345, 19.94498", "GEO_POSITION")).toEqual([]);
  });

  it("masks API keys, tokens and passwords after their label", () => {
    expect(found("klucz sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345", "SECRET")).toHaveLength(1);
    expect(found("AWS AKIAIOSFODNN7EXAMPLE", "SECRET")).toEqual(["AKIAIOSFODNN7EXAMPLE"]);
    expect(found("api_key = Zq81kLmN0pQr7StUvWx", "SECRET")).toEqual(["Zq81kLmN0pQr7StUvWx"]);
    expect(found("Hasło: Kot123! do konta", "SECRET")).toEqual(["Kot123!"]);
    expect(found("Powód nie podał hasła ani tokenu.", "SECRET")).toEqual([]);
  });
});
