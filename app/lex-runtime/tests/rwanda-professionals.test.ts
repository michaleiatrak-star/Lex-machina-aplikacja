import { describe, expect, it } from "vitest";
import { bailiffRows, findProfessionals, notaries } from "../src/national-rag/rwanda-professionals.js";
import { RWANDA_TOOLS } from "../src/national-rag/rwanda-tools.js";
import type { NationalHttp } from "../src/national-rag/store.js";

const word = (text: string, x: number, y: number) => ({ text, x, right: x + 10, y });
const heading = [word("URUTONDE RW'ABAHESHA KUGEZA KU WA 20/11/2026", 200, 548), word("S/N", 53, 466), word("Amazina yose", 75, 466), word("Terefone", 200, 466), word("Imeri", 251, 466), word("Ikicaro cy’ibiro", 374, 466), word("Icyitonderwa", 591, 466)];

// Invented people: the lists' own data stay out of the repository.
describe("Rwanda's registers of notaries and bailiffs", () => {
  it("reads the bailiffs' table with cells below the number, a row over two pages and the restrictions", () => {
    const { people, asOf } = bailiffRows([
      [...heading, word("1", 52, 440), word("TESTOWY Jan", 75, 440), word("0780000001", 200, 440), word("jan@example.com", 251, 440), word("Musanze / Muhoza", 374, 431), word("Yarahiye Mutarama 2022", 591, 431),
        word("2", 52, 405), word("PRZYKLADOWA Ewa", 75, 405), word("Gasabo", 374, 405), word("Yarahiye Ukuboza 2017;", 591, 405)],
      [word("Ahagaritswe amezi 6; Ntashobora gukoresha IECMS", 591, 500), word("3", 52, 480), word("WZOROWY Piotr", 75, 480), word("Musanze", 374, 480), word("Yarahiye 30 Ukuboza 2025, Arakimenyereza", 591, 480)],
      [word("Arakimenyereza Umwuga", 83, 700)]
    ]);
    expect(asOf).toBe("2026-11-20");
    expect(people).toHaveLength(3);
    expect(people[0]).toMatchObject({ name: "TESTOWY Jan", phone: "0780000001", place: "Musanze / Muhoza", oath: "Mutarama 2022", restrictions: [] });
    expect(people[1]!.restrictions).toEqual([expect.stringContaining("ZAWIESZONY"), expect.stringContaining("IECMS")]);
    expect(people[2]!.restrictions).toEqual([expect.stringContaining("praktykant")]);
    expect(findProfessionals(people, { district: "musanze" }).map((item) => item.name)).toEqual(["TESTOWY Jan", "WZOROWY Piotr"]);
    expect(findProfessionals(people, { name: "ewa przykladowa" })).toHaveLength(1);
  });

  it("marks a sanctioned notary and leaves out what the public page does not show", () => {
    const people = notaries(
      [{ firstName: "TESTOWY", lastName: "Jan", phone: "780000001", district: "GASABO", sector: "Remera", dateOath: "2020-01-02T00:00:00.000Z", status: "Permanent", disabled: false }, { firstName: "UKARANY", lastName: "Adam", status: "Permanent", disabled: true }],
      [{ firstName: "UKARANY", lastName: "Adam", district: "Huye", disableReason: "Suspension", punishmentPeriodInMonths: 6, punishmentStartDate: "2026-10-01T00:00:00.000Z" }]
    );
    expect(people).toHaveLength(2);
    expect(people[0]).toEqual({ name: "TESTOWY Jan", phone: "780000001", email: "", place: "GASABO / Remera", oath: "2020-01-02", restrictions: [] });
    expect(findProfessionals(people, { name: "Adam" })[0]!.restrictions[0]).toContain("UKARANY, nie zlecaj: Suspension, od 2026-10-01, miesięcy: 6");
  });

  it("reads an advocate's entry from the Bar's search and lets nothing else of the answer through", async () => {
    const tool = RWANDA_TOOLS.find((item) => item.name === "country_professional")!;
    const asked: string[] = [];
    const rows = [
      { firstName: "Jan", lastName: "PRZYKLADOWY", regNumber: "001/T/2020", status: "ACTIVE", advocateType: "ADVOCATE", lawFirmName: "Firma Testowa", districtName: "Gasabo", nid: "TAJNE-1", dateOfBirth: "TAJNE-2", nextOfKinName: "TAJNE-3", phoneNumber: "TAJNE-4" },
      { firstName: "Jan", lastName: "PRZYKLADOWY", regNumber: "002/T/2021", status: "INACTIVE", advocateType: "INTERN", lawFirmName: "Ukryta", districtName: "Huye", publishInformation: false },
      { firstName: "Ewa", lastName: "PRZYKLADOWY", regNumber: "003/T/2022", status: "ACTIVE", advocateType: "ADVOCATE" }
    ];
    const http = { bytes: async () => new Uint8Array(), json: async (url: string) => { asked.push(url); return rows; } } as unknown as NationalHttp;
    const answer = await tool.run({ profession: "advocate", name: "Jan Przykladowy" }, http) as { status: string; people: Array<Record<string, unknown>> };
    expect(asked).toEqual(["https://api-rbamis.rwandabar.rw/api/advocates/external-search?q=przykladowy"]);
    expect(answer.people).toEqual([
      { name: "Jan PRZYKLADOWY", regNumber: "001/T/2020", status: "ACTIVE", lawFirm: "Firma Testowa", place: "Gasabo", restrictions: [] },
      { name: "Jan PRZYKLADOWY", regNumber: "002/T/2021", status: "INACTIVE", lawFirm: "", place: "", restrictions: [expect.stringContaining("INACTIVE"), "aplikant (Intern)"] }
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/TAJNE|Ukryta/u);
  });

  it("asks the user to open the Bar's search and follows the chamber's page only to its own file", async () => {
    const tool = RWANDA_TOOLS.find((item) => item.name === "country_professional")!;
    const http = { bytes: async () => new TextEncoder().encode('<a href="https://example.com/Urutonde.pdf">x</a>'), json: async (url: string) => { if (url.includes("rwandabar")) throw new Error("NATIONAL_SOURCE_503"); return []; } } as unknown as NationalHttp;
    expect(await tool.run({ profession: "advocate", name: "Jan Testowy" }, http)).toMatchObject({ status: "USER_OPENS", url: "https://rbamis.rwandabar.rw/external-search?q=Jan%20Testowy" });
    await expect(tool.run({ profession: "bailiff" }, http)).rejects.toThrow("COUNTRY_REGISTER_NOT_FOUND");
    await expect(tool.run({ profession: "notary" }, http)).rejects.toThrow("COUNTRY_REGISTER_UNREADABLE");
  });
});
