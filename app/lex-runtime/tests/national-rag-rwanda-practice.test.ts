import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RWANDA_SOURCE } from "../src/national-rag/rwanda.js";
import { rwandaCourts } from "../src/national-rag/rwanda-courts.js";
import { nearEid, rwandaDeadline, rwandaHolidays } from "../src/national-rag/rwanda-deadlines.js";
import { customsActUnits, guidanceRows, tariffUnits, writtenDate } from "../src/national-rag/rwanda-guidance.js";
import { NationalLawStore, type NationalRow } from "../src/national-rag/store.js";
import { NationalRagToolRuntime } from "../src/national-rag/tool-runtime.js";

const link = (file: string, name: string) => `<a href="/fileadmin/user_upload/${file}" target="_blank">${name}</a>`;
const PAGE = [
  link("COMMON_EXTERNAL_TARIFF__Updated_June_2025.pdf", "COMMON EXTERNAL TARIFF, updated June 2025"), link("eac_cet_2017.pdf", "COMMON EXTERNAL TARIFF 2017 Version"),
  link("HOTELS.pdf", "Public ruling of the Commissioner General on Articles 18&nbsp;and 24 of Law N°027/2022 of 20/10/2022"),
  link("VAT.pdf", "Law N° 049/2023 of 05/09/2023 Establishing Value Added Tax"), link("case.pdf", "Ruling Case RCOMAA 0012/15/CS"),
  link("eac_cma__2004_updated.pdf", "East African Community Customs Management Act 2004"), link("EAC_Vol._AT_1_NO._32_OCTOBER_2025.pdf", "EAC Gazette Vol. AT 1 N0. 32 October 2025")
].join("\n");

describe("Rwanda Revenue Authority: practice", () => {
  it("lists rulings, the tariff and the EAC Gazette, not the laws and cases of the gazette portal", () => {
    const rows = guidanceRows([PAGE]);
    expect(rows.map((row) => [row.type, row.date])).toEqual([["tariff", "2025-06-01"], ["tariff", "2017-01-01"], ["public ruling", ""], ["customs act", "2004-01-01"], ["eac gazette", "2025-10-01"]]);
    expect(writtenDate("Directives of March 25, 2024")).toBe("2024-03-25");
    // A link written with http is read over https.
    const [gazette] = guidanceRows(['<a href="http://www.rra.gov.rw/fileadmin/user_upload/eac_gazette_30th_june_2017.pdf">EAC Gazette 30th June 2017</a>']);
    expect(RWANDA_SOURCE.reference(gazette!.url)).toBe(gazette!.ref);
  });

  const TARIFF = ["SCHEDULE 1", "10.06 Rice.", "1006.30.00 - Semi-milled rice, whether or not polished or kg SI", "glazed", "87.03 Motor cars.", "--- Of a cylinder capacity exceeding 1,500 cc:", "8703.23.90 --- Other u 25%", "51.09 1", "5109.10.00 - Containing 85% or more by weight of wool kg 10%", "SCHEDULE 2", "10.06 Rice.", "1006.30.00 - Semi-milled rice 75% or $345/MT", "whichever is higher", "TABLE I", "1. 8703.23.90 split"];
  it("reads the tariff by its codes; a sensitive item has its rate in Schedule 2", () => {
    const units = tariffUnits(TARIFF);
    const rice = units.filter((unit) => unit.unit === "1006.30.00").map((unit) => unit.text);
    expect(rice[0]).toMatch(/Schedule 1[\s\S]*glazed SI$/u);
    expect(rice[1]).toMatch(/Schedule 2[\s\S]*75% or \$345\/MT whichever is higher$/u);
    expect(units.find((unit) => unit.unit === "8703.23.90")!.text).toMatch(/1,500 cc[\s\S]*25%$/u);
    expect(units.find((unit) => unit.unit === "5109.10.00")!.text).toMatch(/85% or more by weight of wool kg 10%$/u);
    expect(units.at(-1)).toMatchObject({ unit: "changes 1", text: expect.stringContaining("split") });
  });
  it("reads the sections of the customs act in their order", () => {
    const lines = [...Array(41).fill("x"), "2. Interpretation.", "1. (1) This Act may be cited", "see section 90. (1) of", "2. (1) In this Act", "3. (1) There is"];
    expect(customsActUnits(lines).map((unit) => unit.unit)).toEqual(["1", "2", "3"]);
  });
});

describe("Rwanda: time limits and courts", () => {
  it("skips weekends and holidays in civil procedure, and gives the day as the Court of Appeal counted", () => {
    // RCOMAA 00007/2025/CA: pronounced on Friday 20.12.2024, three working days.
    expect(rwandaDeadline({ start: "2024-12-20", count: 3, unit: "days", procedure: "civil" })).toMatchObject({ lastDay: "2024-12-27", careful: "2024-12-24" });
    expect(rwandaDeadline({ start: "2026-12-18", count: 5, unit: "days", procedure: "criminal" })).toMatchObject({ lastDay: "2026-12-23" });
    expect(rwandaDeadline({ start: "2025-03-10", count: 1, unit: "months", procedure: "civil" }).lastDay).toBe("2025-04-09");
    expect(rwandaDeadline({ start: "2026-04-02", count: 1, unit: "days", procedure: "criminal" }).lastDay).toBe("2026-04-08");
  });
  it("moves a weekend holiday to the next working day, not the Memorial Day; an Eid is only a warning", () => {
    expect(rwandaHolidays(2027).get("2027-12-27")).toBe("Christmas Day (art. 28)");
    expect(rwandaHolidays(2024).has("2024-04-08")).toBe(false);
    expect(nearEid("2025-03-30")).toBe("Eid al-Fitr");
    expect(nearEid("2025-05-15")).toBeNull();
  });
  it("finds the courts of a sector, all of them where the name repeats", () => {
    expect(rwandaCourts({ sector: "Umurenge wa Kimironko" })).toEqual([{ primaryCourt: "Primary Court of Gasabo", seatDistrict: "Gasabo", sector: "Kimironko", intermediateCourt: "Intermediate Court of Gasabo" }]);
    expect(rwandaCourts({ sector: "Remera" }).length).toBeGreaterThan(1);
    expect(rwandaCourts({ sector: "Warszawa" })).toEqual([]);
  });
});

describe("the practice in the country's tools", () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  it("a law's number inside a ruling's title is the ruling; a heading gives its lines; a failed list keeps the old one", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-national-"));
    roots.push(directory);
    const guidance = guidanceRows([PAGE]);
    const act: NationalRow = { ...guidance[0]!, ref: "4317", section: "act", name: "LAW Nº 027/2022 OF 20/10/2022 ESTABLISHING TAXES ON INCOME", type: "Ordinary Law", number: "27/2022|2022-10-20", url: "https://www.amategeko.gov.rw/view/doc/4317/1" };
    let rows = [act, ...guidance];
    const law = new NationalLawStore({ ...RWANDA_SOURCE, catalogue: async () => rows, text: async (doc) => ({ sha256: "x", links: [], units: new Map([["en", doc.type === "tariff" ? [{ unit: "1006.30.00", heading: "Rice", text: "rice 75%" }, { unit: "1006.40.00", heading: "Broken rice", text: "rice 75%" }] : [{ unit: "1", heading: "", text: "text" }]]]) }) },
      directory, (async () => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('[{"date":"2026-12-01","rate":1478.27}]').buffer })) as never, 1);
    const runtime = new NationalRagToolRuntime(law);
    const call = async (name: string, input: Record<string, unknown>) => JSON.parse((await runtime.runTools([{ id: "1", name, input }]))[0]!.content) as Record<string, any>;
    expect((await call("read_country_law", { document: guidance[2]!.name })).kind).toBe("public ruling");
    expect((await call("read_country_law", { document: "EACCMA", unit: "1" })).kind).toBe("customs act");
    expect((await call("read_country_law", { document: "COMMON EXTERNAL TARIFF, updated June 2025", unit: "1006" })).articles).toHaveLength(2);
    const older = law.find(guidance[1]!.url)[0]!;
    await law.ensureText(older.id);
    expect(new Set((await call("search_country_law", { query: "broken rice" })).guidance.map((hit: { date: string }) => hit.date))).toEqual(new Set(["2025-06-01"]));
    expect((await call("country_exchange_rate", { currency: "USD" })).rwf).toBe(1478.27);
    rows = [act];
    await law.refreshCatalogue(true);
    expect(law.status().guidance).toBe(5);
    law.close();
  });
});
