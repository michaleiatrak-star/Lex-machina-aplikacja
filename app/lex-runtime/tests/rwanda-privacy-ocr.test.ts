import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { nationalLawStore, setNationalLawStore, setNationalOcr } from "../src/national-rag/index.js";
import { documentUnits, RWANDA_SOURCE } from "../src/national-rag/rwanda.js";
import { guidanceRows, guidanceUnits } from "../src/national-rag/rwanda-guidance.js";
import { NationalLawStore } from "../src/national-rag/store.js";
import { NationalRagToolRuntime } from "../src/national-rag/tool-runtime.js";
import { detectRwandanData } from "../src/privacy/rwandan-persons.js";

const found = (text: string, country = "RW") => detectRwandanData(text, country).map((span) => `${span.kind}:${span.value}`);

describe("documents of Rwanda: people and numbers", () => {
  it("finds surnames with the given names beside them, in both languages", () => {
    expect(found("Nsengiyumva Fulgence sued before the Commercial Court (Ntezilyayo, P.J.). MUKANDORI K. Alphonsine paid.")).toEqual(["PERSON:Nsengiyumva Fulgence", "PERSON:Ntezilyayo", "PERSON:MUKANDORI K. Alphonsine"]);
    expect(found("Urukiko Rwisumbuye rwa Nyarugenge rwemeje ko Sebera Edouard atsinzwe.")).toEqual(["PERSON:Sebera Edouard"]);
    expect(found("Counsel John Smith appeared.\nHAKIZIMANA v. SMITH\n")).toEqual(["PERSON:John Smith", "PERSON:HAKIZIMANA", "PERSON:SMITH"]);
  });
  it("leaves places, courts and words of the law readable", () => {
    expect(found("The Primary Court of Nyamata in Bugesera District, Kimironko Sector, Kigali City, Republic of Rwanda. Article 5: Court fees. Me. The State.")).toEqual([]);
    expect(found("ICYEMEZO CY’URUKIKO: Urukiko rw’Ubujurire rutegetse ko ikirego gifite ishingiro.")).toEqual([]);
  });
  it("finds the numbers, and works for Rwanda only", () => {
    const text = "ID 1 1985 8 0012345 1 23, TIN: 101234567, tel. 0788 123 456, +250 788 123 456, UPI 1/02/05/03/1234, passport no PC123456, born on 12/03/1985.";
    expect(found(text)).toEqual(["ID_CARD:1 1985 8 0012345 1 23", "NIP:101234567", "PHONE:0788 123 456", "PHONE:+250 788 123 456", "LAND_REGISTRY:1/02/05/03/1234", "PASSPORT:PC123456", "BIRTH_DATE:12/03/1985"]);
    expect(found(text, "PL")).toEqual([]);
    expect(found("Law n° 22/2018 of 29/04/2018, FRW 20,000,000, RCOMAA 00007/2025/CA")).toEqual([]);
  });
});

describe("a scan among the documents", () => {
  it("in three columns is read by language", () => {
    const row = (y: number, rw: string, en: string, fr: string) => [rw, en, fr].map((text, column) => ({ text, x: 50 + column * 170, right: 200 + column * 170, y: -y }));
    const page = [["Ingingo ya 5", "Article 5", "Article 5"], ["Igipimo", "Allowable", "Seuil"], ["ngenderwaho", "threshold", "autorise"], ["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"], ["j", "k", "l"]].flatMap(([rw, en, fr], index) => row(index * 14, rw!, en!, fr!));
    const units = guidanceUnits([page], "public ruling");
    expect([...units.keys()]).toEqual(["en", "rw", "fr"]);
    expect(units.get("en")![0]!.text).toMatch(/^Article 5\nAllowable\nthreshold\nb/u);
    expect([...guidanceUnits([page.map((word) => ({ ...word, x: 50, right: 500 }))], "public ruling").keys()]).toEqual(["en"]);
  });
  it("is read by the application's OCR when opened, and is marked as such", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-national-"));
    const [row] = guidanceRows(['<a href="/fileadmin/user_upload/HOTELS.pdf">Public ruling of the Commissioner General on Article 18</a>']);
    let asked = 0;
    const store = new NationalLawStore({
      ...RWANDA_SOURCE,
      catalogue: async () => [row!],
      text: async (_doc, _http, ocr) => {
        const pages = ocr ? await ocr(new Uint8Array(), 1) : null;
        return { sha256: "x", links: [], ocr: pages !== null, units: pages ? documentUnits(pages, { section: "guidance", languages: "en" }) : new Map() };
      }
    }, directory, (async () => { throw new Error("offline"); }) as never, 1);
    setNationalLawStore("RW", store);
    setNationalOcr({ recognizePages: async () => {
      asked += 1;
      const line = (text: string, top: number, left = 100) => ({ text, box: [left, top, left + 400, top + 30] as [number, number, number, number] });
      return [{ page: 1, text: "", image: { jpeg: "", width: 1818, height: 2572, unread: [] }, lines: [line("on the line", 100, 620), line("Second words", 100), line("PUBLIC RULING", 40), line("Meals of staff", 200), line("are deductible", 260), line("Kigali", 320)] }];
    } });
    expect(nationalLawStore("RW")!.ocr).not.toBeNull();
    await store.refreshCatalogue(true);
    const doc = store.find(row!.name)[0]!;
    await store.ensureText(doc.id);
    expect([asked, store.doc(doc.id)!.textStatus]).toEqual([0, "SCAN"]);
    const answer = JSON.parse((await new NationalRagToolRuntime(store).runTools([{ id: "1", name: "read_country_law", input: { document: row!.name, unit: "s. 1" } }]))[0]!.content) as Record<string, any>;
    expect(answer.scan).toContain("OCR");
    expect(answer.articles[0].text).toBe("PUBLIC RULING\nSecond words on the line\nMeals of staff\nare deductible\nKigali");
    setNationalLawStore("RW", null);
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
});
