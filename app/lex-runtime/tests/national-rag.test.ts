import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FinalizationGate } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { compactLocalPrompt } from "../src/local-prompt.js";
import { rankDomains } from "../src/domain-module-map.js";
import { configureJurisdiction, registerJurisdictionCorpus } from "../src/jurisdiction.js";
import { closeNationalLaw, followJurisdiction, nationalLawStore, setNationalLawStore } from "../src/national-rag/index.js";
import { actKeys, changedByTitle, repealedByProvision, RWANDA_SOURCE, rwandaCaseKey } from "../src/national-rag/rwanda.js";
import { chooseProvisions, questionLanguage, statuteWords, statuteRouting } from "../src/national-rag/own-language.js";
import { countryAbbreviations } from "../src/national-rag/references.js";
import { NationalLawStore, type NationalRow, type NationalSource, type NationalUnit } from "../src/national-rag/store.js";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { caseLawPackageManifest, CaseLawDatabase } from "../src/case-law-db.js";
import { PublishedBases } from "../src/case-law-published.js";
import { NationalRagToolRuntime, sourceRank, wantedUnits } from "../src/national-rag/tool-runtime.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

const row = (ref: string, patch: Partial<NationalRow>): NationalRow => ({ ref, file: "1", section: "act", name: "", date: "2018-09-06", category: "", type: "Ordinary Law", caseNo: "", court: "", stage: "", kind: "", languages: "en", keywords: "", number: "", url: `https://www.amategeko.gov.rw/view/doc/${ref}/1`, ...patch });
const LABOUR = row("4554", { name: "LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", number: "66/2018|2018-08-30" });
const AMENDING = row("4377", { name: "LAW N° 027/2023 OF 18/05/2023 AMENDING THE LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA", date: "2023-05-30", number: "27/2023|2023-05-18", amends: ["66/2018|2018-08-30"] });
const JUDGMENT = row("6735", { section: "judgment", name: "MITIMITUJE v. BANK OF KIGALI Ltd", caseNo: "RSOCAA 0010/12/CS", court: "Supreme Court", type: "" });
const TEXTS: Record<string, NationalUnit[]> = {
  "4554": [{ unit: "25", heading: "Article 25: Compensation notice", text: "Article 25: Compensation notice\nTermination without notice is compensated." }, { unit: "56", heading: "Article 56: Maternity leave", text: "Article 56: Maternity leave\nTwelve weeks." }],
  "4377": [{ unit: "2", heading: "Article 2: Maternity leave", text: "Article 2: Maternity leave\nArticle 56 of Law n° 66/2018 is amended as follows: “Fourteen weeks.”" }, { unit: "3", heading: "Article 3: Entry", text: "This Law comes into force on the date of its publication." }],
  "6735": [{ unit: "1", heading: "[1]", text: "[1] The Bank dismissed the employee." }]
};

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const roots: string[] = [];
function store(rows = [LABOUR, AMENDING, JUDGMENT], text?: NationalSource["text"]) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-national-"));
  roots.push(directory);
  const read = vi.fn(text ?? (async (doc) => ({ sha256: "x", units: new Map([["en", TEXTS[doc.ref] ?? []]]), links: [] })));
  const source: NationalSource = { ...RWANDA_SOURCE, catalogue: async () => rows, text: read, searchJudgments: async () => ({ total: 1, hits: [{ ref: "6735", excerpt: "unfair dismissal" }] }) };
  return { law: new NationalLawStore(source, directory, (() => Promise.reject(new Error("no network"))) as never, 1), read };
}
const call = async (runtime: NationalRagToolRuntime, name: string, input: Record<string, unknown>) => JSON.parse((await runtime.runTools([{ id: "1", name, input }]))[0]!.content) as Record<string, any>;

afterEach(() => {
  delete process.env.LEX_JURISDICTION_COUNTRY;
  delete process.env.LEX_JURISDICTION_PACK;
  delete process.env.LEX_NATIONAL_LAW_DIR;
  configureJurisdiction(null);
  closeNationalLaw();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("Rwanda: numbers, amendments and repeals read from the texts", () => {
  it("levels the spellings of an act's and a case's number", () => {
    expect(actKeys("Law n° 007/2023 of 22/01/2024")[0]?.key).toBe("7/2023|2024-01-22");
    expect(rwandaCaseKey("RCOMAA 00007/2025/CA")).toBe(rwandaCaseKey("RCOMAA0007/25/CA"));
  });
  it("knows the act a title amends, not one it only mentions", () => {
    expect(changedByTitle(AMENDING.name)).toEqual(["66/2018|2018-08-30"]);
    expect(changedByTitle("Law n° 47/2001 of 18/12/2001 as amended to date")).toEqual([]);
  });
  it("tells an act's repeal from the repeal of its article", () => {
    expect(repealedByProvision("Law n° 13/2009 of 27/05/2009 regulating labour and Article 5 of Law n° 10/2005 of 28/07/2005 are repealed.")).toEqual({ whole: ["13/2009|2009-05-27"], part: ["10/2005|2005-07-28"] });
  });
});

describe("a country's own database", () => {
  it("gives the article with the wording of its later change", async () => {
    const { law } = store();
    const runtime = new NationalRagToolRuntime(law);
    const answer = await call(runtime, "read_country_law", { document: "66/2018", unit: "art. 56" });
    expect(answer.status).toBe("OK");
    expect(answer.articles[0].changedLater).toEqual([expect.objectContaining({ unit: "2", text: expect.stringContaining("Fourteen weeks") })]);
    expect((await call(runtime, "read_country_law", { document: "66/2018", unit: "25" })).articles[0].changedLater).toBeUndefined();
    expect(runtime.readings().map((item) => item.evidence)).toContainEqual(expect.stringContaining("Fourteen weeks"));
    law.close();
  });

  it("lists what was published since a day, with what it amends", async () => {
    const { law } = store();
    await law.refreshCatalogue();
    const runtime = new NationalRagToolRuntime(law);
    const recent = await call(runtime, "recent_country_law", { since: "2023-01-01", topic: "labour" });
    expect(recent.acts).toEqual([expect.objectContaining({ number: "27/2023", date: "2023-05-30", changes: [expect.stringContaining("66/2018")] })]);
    expect((await call(runtime, "recent_country_law", { since: "2023-06-01" })).status).toBe("NOT_FOUND");
    expect((await call(runtime, "recent_country_law", { since: "2023" })).status).toBe("ERROR");
    law.close();
  });

  // Live test 2026-12-24: Mistral called no tool and named two laws that do not exist.
  it("reads the question's provisions before the model answers and knows an act that is on no list", async () => {
    const { law } = store();
    await law.refreshCatalogue();
    const runtime = new NationalRagToolRuntime(law, false, undefined, () => [{ ref: "4554", unit: "56", about: "urlop macierzyński", module: "m.md" }]);
    const prompt = (await runtime.provisionsPrompt("Ile trwa urlop macierzyński?", { articles: 4, chars: 6_000, article: 2_000 }))!;
    expect(prompt.indexOf("Fourteen weeks")).toBeGreaterThan(0);
    expect(prompt.indexOf("Fourteen weeks")).toBeLessThan(prompt.indexOf("Twelve weeks"));
    expect(runtime.readings().length).toBeGreaterThan(0);
    expect(compactLocalPrompt(`# ZASADY\nx\n\n${prompt}`)).toContain("Twelve weeks");
    expect(runtime.unknownActs("Ustawa nr 56/2020 o spółkach; Law n° 066/2018 of 30/08/2018; sprawa RSOCAA 0010/12/CS")).toEqual(["56/2020"]);
    const none = new NationalRagToolRuntime(law, false, undefined, () => []);
    expect(await none.provisionsPrompt("Dzień dobry", { articles: 4, chars: 6_000, article: 2_000 })).toContain("nie dobrała przepisu");
    law.close();
  });

  // User 2026-12-24: "zbadaj dodanie kinyarwanda". The acts are held in the three languages, so they route the question.
  it("routes a question in Kinyarwanda by the acts and reads its provision before the answer", async () => {
    const units = new Map<string, NationalUnit[]>([
      ["en", TEXTS["4554"]!],
      ["rw", [{ unit: "25", heading: "Ingingo ya 25: Impozamarira", text: "Gusesa amasezerano nta nteguza." }, { unit: "56", heading: "Ingingo ya 56: Ikiruhuko cyo kubyara", text: "Umugore ahabwa ikiruhuko cyo kubyara cy'ibyumweru cumi na bibiri." }]]
    ]);
    const { law } = store([LABOUR], async () => ({ sha256: "x", units, links: [] }));
    await law.refreshCatalogue();
    await law.ensureText(law.find("66/2018")[0]!.id);
    const question = "Ikiruhuko cyo kubyara kimara igihe kingana iki?";
    expect(["How long is maternity leave?", "Quelle est la durée du congé de maternité ?", question, "Ile trwa urlop macierzyński?", "Kodeks"].map((text) => questionLanguage(text, RWANDA_SOURCE))).toEqual(["en", "fr", "rw", null, null]);
    registerJurisdictionCorpus(CORPUS);
    process.env.LEX_JURISDICTION_COUNTRY = "RW";
    process.env.LEX_JURISDICTION_PACK = "prawo-rwandyjskie";
    const domains = statuteRouting(law, question)!.domains;
    expect(Object.entries(domains).sort((a, b) => b[1] - a[1])[0]![0]).toBe("rw-04");
    expect(statuteRouting(law, "Ile trwa urlop macierzyński?")).toBeNull();
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    expect(rankDomains(registry, [], question, 2, domains, true)[0]!.skill).toMatch(/^rw-04-/u);
    const runtime = new NationalRagToolRuntime(law, true, undefined, () => []);
    expect(await runtime.provisionsPrompt(question, { articles: 2, chars: 6_000, article: 2_000 })).toContain("Twelve weeks");
    expect((await call(runtime, "search_country_law", { query: question })).hits[0].unit).toBe("56");
    law.close();
  });

  // 2026-12-24: the right article was in hand for 18 of 28 questions in Polish, with the question also in English for more.
  it("adds the articles nearest to the question in the acts' language and the official Kinyarwanda wording", async () => {
    const units = new Map<string, NationalUnit[]>([
      ["en", TEXTS["4554"]!],
      ["rw", [{ unit: "25", heading: "Ingingo ya 25: Impozamarira", text: "Gusesa amasezerano nta nteguza." }, { unit: "56", heading: "Ingingo ya 56: Ikiruhuko cyo kubyara", text: "Umugore ahabwa ikiruhuko cyo kubyara cy'ibyumweru cumi na bibiri." }]]
    ]);
    const { law } = store([LABOUR], async () => ({ sha256: "x", units, links: [] }));
    await law.refreshCatalogue();
    await law.ensureText(law.find("66/2018")[0]!.id);
    const runtime = new NationalRagToolRuntime(law, true, undefined, () => [{ ref: "4554", unit: "25", about: "odprawa", module: "m.md" }]);
    const limits = { articles: 4, chars: 6_000, article: 2_000, small: true };
    expect(await runtime.provisionsPrompt("Ile tygodni ma matka?", limits)).not.toContain("Twelve weeks");
    expect(runtime.ownWording("Article 56 of Law n° 66/2018")).toBeNull();
    expect(await runtime.provisionsPrompt("Ile tygodni ma matka?", limits, { question: "How long is maternity leave?", terms: "maternity" })).toContain("Twelve weeks");
    expect(await runtime.provisionsPrompt("Ikiruhuko cyo kubyara kimara igihe kingana iki?", limits, { question: "How long is maternity leave?", terms: "maternity" })).toContain("Answer in English");
    expect(runtime.ownWording("Twelve weeks (Law n° 66/2018, Article 56).")).toContain("> Umugore ahabwa ikiruhuko cyo kubyara");
    expect(runtime.ownWording("Twelve weeks (Law n° 66/2018, Article 5).")).toBeNull();
    law.close();
  });

  it("asks the model for the question and the statute's words once and goes on without them", async () => {
    const asked: string[] = [];
    const gateway = (reply: () => string) => ({ stream: async (_provider: string, request: { messages: Array<{ content: string }> }) => { asked.push(request.messages[0]!.content); return { fullText: reply() }; } }) as unknown as ProviderGateway;
    const target = { provider: "openai" as const, model: "local/x" };
    expect(await statuteWords(gateway(() => "Line 1: How long is maternity leave?\nLine 2: maternity, childbirth"), target, "Ile trwa urlop macierzyński?", RWANDA_SOURCE)).toEqual({ question: "How long is maternity leave?", terms: "maternity, childbirth" });
    expect(await statuteWords(gateway(() => "How long?"), target, "Ile?", RWANDA_SOURCE)).toEqual({ question: "How long?", terms: "" });
    expect(await statuteWords(gateway(() => { throw new Error("down"); }), target, "Ile trwa urlop?", RWANDA_SOURCE)).toBeNull();
    expect(asked).toHaveLength(3);
  });

  it("lets the model choose among the found articles, by numbers only, and keeps the search's order without it", async () => {
    const gateway = (reply: string) => ({ stream: async () => ({ fullText: reply }) }) as unknown as ProviderGateway;
    const target = { provider: "openai" as const, model: "x" };
    const list = [{ act: "labour", text: "Article 25" }, { act: "labour", text: "Article 56" }, { act: "tax", text: "Article 3" }];
    const pick = (reply: string) => chooseProvisions(gateway(reply), target, "Ile trwa urlop?", null, list);
    expect(await pick("2, 1, 2, 9")).toEqual([1, 0]);
    expect(await pick("0")).toEqual([]);
    expect(await pick("Article 2 of Law 66/2018")).toEqual([]);
    expect(await chooseProvisions({ stream: async () => { throw new Error("down"); } } as unknown as ProviderGateway, target, "Ile?", null, list)).toEqual([]);

    const { law } = store();
    await law.refreshCatalogue();
    await law.ensureText(law.find("66/2018")[0]!.id);
    const named = () => ["25", "56"].map((unit) => ({ ref: "4554", unit, about: "", module: "m.md" }));
    const limits = { articles: 1, chars: 5_000, article: 2_000 };
    const seen: Array<{ act: string; text: string }> = [];
    const runtime = new NationalRagToolRuntime(law, true, undefined, named);
    const prompt = (await runtime.provisionsPrompt("Ile trwa urlop macierzyński?", limits, null, async (candidates) => { seen.push(...candidates); return [1]; }))!;
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ act: "regulating labour in rwanda", text: "Article 56: Maternity leave Twelve weeks." });
    expect(prompt).toContain("— art. 56");
    expect(prompt).not.toContain("— art. 25");
    const failed = (await new NationalRagToolRuntime(law, true, undefined, named).provisionsPrompt("Ile trwa urlop macierzyński?", limits, null, async () => { throw new Error("down"); }))!;
    expect(failed).toContain("— art. 25");
    law.close();
  });

  it("gives the judgments on the question's provision and checks the citations of the client's files", async () => {
    const { law } = store();
    await law.refreshCatalogue();
    await law.ensureText(law.find("66/2018")[0]!.id);
    const runtime = new NationalRagToolRuntime(law, false, undefined, () => [{ ref: "4554", unit: "25", about: "odprawa", module: "m.md" }]);
    const prompt = (await runtime.judgmentsPrompt("Zwolnienie bez wypowiedzenia", "Powołuję RSOCAA 0010/12/CS i RSOCAA 0099/19/CS oraz Law n° 999/2020."))!;
    expect(prompt).toContain("RSOCAA 0010/12/CS: MITIMITUJE");
    expect(prompt).toContain("RSOCAA 0099/19/CS: brak na liście portalu");
    expect(prompt).toContain("akt 999/2020: brak");
    expect(prompt).toMatch(/hasło „Compensation notice”[\s\S]*Nieodczytane[\s\S]*unfair dismissal/u);
    expect(runtime.readings()).toEqual([]);
    law.close();
  });

  it("searches the held texts and fetches a judgment only when it is read", async () => {
    const { law, read } = store();
    const runtime = new NationalRagToolRuntime(law);
    await law.refreshCatalogue();
    await law.ensureText(law.find("66/2018")[0]!.id);
    expect((await call(runtime, "search_country_law", { query: "compensation without notice" })).hits[0].unit).toBe("25");
    expect((await call(runtime, "search_country_judgments", { query: "unfair dismissal" })).judgments[0].caseNumber).toBe("RSOCAA 0010/12/CS");
    expect(read).toHaveBeenCalledTimes(1);
    expect((await call(runtime, "read_country_law", { document: "RSOCAA 0010/12/CS" })).paragraphs[0].text).toContain("dismissed");
    expect(read).toHaveBeenCalledTimes(2);
    law.close();
  });

  it("names what it could not read", async () => {
    const { law } = store([LABOUR], async () => { throw new Error("NATIONAL_SOURCE_503"); });
    const runtime = new NationalRagToolRuntime(law);
    expect((await call(runtime, "read_country_law", { document: "66/2018", unit: "25" })).error).toBe("NATIONAL_SOURCE_503");
    expect((await call(runtime, "read_country_law", { document: "999/2030" })).status).toBe("NOT_FOUND");
    law.close();
  });

  it("a new list keeps the texts and a replaced file is read again", async () => {
    const rows = [LABOUR];
    const { law, read } = store(rows);
    await law.refreshCatalogue();
    const id = law.find("66/2018")[0]!.id;
    await law.ensureText(id);
    rows.splice(0, 1, AMENDING, { ...LABOUR, file: "2" });
    await law.refreshCatalogue(true);
    expect(law.find("66/2018")[0]!.id).toBe(id);
    expect(law.units(id, "en")).toHaveLength(2);
    await law.ensureText(id);
    expect(read).toHaveBeenCalledTimes(2);
    law.close();
  });

  it("reads again the acts an earlier reading left without their wording, and only those", async () => {
    const empty = new Map([["en", ["1", "2", "3"].map((unit) => ({ unit, heading: `Article ${unit}: Title`, text: `Article ${unit}: Title` }))]]);
    const { law, read } = store([LABOUR, AMENDING], async (doc) => ({ sha256: "x", units: doc.ref === "4377" ? empty : new Map([["en", [{ unit: "1", heading: "Article 1: Scope", text: `Article 1: Scope\n${"This Law governs labour relations in Rwanda. ".repeat(4)}` }]]]), links: [] }));
    await law.refreshCatalogue();
    for (const ref of ["4554", "4377"]) await law.ensureText(law.byRef(ref)!.id);
    law.close();
    const again = new NationalLawStore({ ...RWANDA_SOURCE, reader: 9, text: read }, roots.at(-1)!, (() => Promise.reject(new Error("no network"))) as never, 1);
    for (const ref of ["4554", "4377"]) await again.ensureText(again.byRef(ref)!.id);
    expect(read.mock.calls.map(([doc]) => doc.ref)).toEqual(["4554", "4377", "4377"]);
    again.close();
  });

  it("downloads the whole country in the background: acts first, then judgments and repealed acts", async () => {
    const { law } = store();
    law.start();
    await vi.waitFor(() => expect(law.status().judgmentsWithText).toBe(1));
    expect(law.status().done).toBe(law.status().listed);
    const { actsWithText, acts, judgmentsWithText, judgments, repealedWithText, repealed } = law.status();
    expect([actsWithText, judgmentsWithText, repealedWithText]).toEqual([acts, judgments, repealed]);
    expect(judgments).toBeGreaterThan(0);
    law.close();
  });

  it("reads the scans by OCR last, each one once", async () => {
    const { law, read } = store([LABOUR, JUDGMENT], async (doc, _http, ocr) => {
      if (doc.ref === "6735") return { sha256: "x", units: new Map([["en", TEXTS["6735"]!]]), links: [] };
      const tried = ocr ? await ocr(new Uint8Array(), 1).then(() => true) : false;
      return { sha256: "x", units: new Map(), links: [], ocr: tried };
    });
    law.ocr = async () => [];
    law.start();
    await vi.waitFor(() => expect(read.mock.calls.length).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(read.mock.calls.map(([doc, , ocr]) => [doc.ref, Boolean(ocr)])).toEqual([["4554", false], ["6735", false], ["4554", true]]);
    law.close();
  });

  it("reads article lists and ranges", () => {
    expect([...wantedUnits("art. 25, 27-29 and 31 bis")]).toEqual(["25", "27", "28", "29", "31 bis"]);
  });
});

describe("a reference is verified by the reading it names", () => {
  it.each([
    ["art. 56 ustawy nr 66/2018", true],
    ["Article: art. 56 PP mówi o urlopie", true],
    ["art. 56 Law n° 66/2018 of 30/08/2018", true],
    ["art. 2 ustawy nr 027/2023", true],
    ["art. 56 ustawy nr 22/2018", false],
    ["art. 56 KPC", false],
    ["art. 57 ustawy nr 66/2018", false],
    ["W sprawie RSOCAA 00010/2012/CS sąd uznał", true],
    ["W sprawie RSOCAA 0011/12/CS sąd uznał", false]
  ])("%s: %s", async (line, verified) => {
    const { law } = store();
    const ledger = new VerificationLedger();
    const runtime = new NationalRagToolRuntime(law, false, { ledger, abbreviations: new Map([["4554", ["PP"]]]) });
    await call(runtime, "read_country_law", { document: "66/2018", unit: "56" });
    await call(runtime, "read_country_law", { document: "RSOCAA 0010/12/CS" });
    const { findings } = new FinalizationGate().evaluate(line, ledger);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.record?.status === "VERIFIED").toBe(verified);
    law.close();
  });
  it("knows the abbreviations of the packages", () => {
    process.env.LEX_JURISDICTION_PACK = "prawo-rwandyjskie";
    expect(countryAbbreviations(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana")).get("4554")).toContain("PP");
  });
});

describe("the rank of a source", () => {
  it("puts the gazette's acts first, judgments and an authority's own publications second", () => {
    expect((["act", "repealed", "judgment", "report", "guidance"] as const).map((section) => sourceRank({ section }))).toEqual(["R1", "R1", "R2A", "R2A", "R2A"]);
  });
});

describe("the jurisdiction chosen in Settings", () => {
  it("starts the chosen country's database and stops it for Poland", () => {
    const { law } = store([]);
    setNationalLawStore("RW", law);
    process.env.LEX_JURISDICTION_COUNTRY = "RW";
    followJurisdiction();
    expect(nationalLawStore()).toBe(law);
    expect(law.status().running).toBe(true);
    process.env.LEX_JURISDICTION_COUNTRY = "PL";
    followJurisdiction();
    expect(nationalLawStore()).toBeNull();
    expect(law.status().running).toBe(false);
  });

  it.each([["RW", "prawo-rwandyjskie"], ["PL", "prawo-polskie-v2"], ["DE", ""]])("%s: the model gets that country's tools only", async (country, pack) => {
    process.env.LEX_JURISDICTION_COUNTRY = country;
    if (pack) process.env.LEX_JURISDICTION_PACK = pack;
    else {
      // A country of the list without a package, chosen in Settings.
      const settings = fs.mkdtempSync(path.join(os.tmpdir(), "lex-jur-"));
      roots.push(settings);
      fs.writeFileSync(path.join(settings, "jurisdiction.json"), JSON.stringify({ pack: "", country }));
      configureJurisdiction(settings);
    }
    setNationalLawStore("RW", store().law);
    const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    let read = "";
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "country",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        // The question put in the acts' language, before the turn itself.
        if (/^You (?:prepare a search|translate a question)/u.test(received.systemPrompt ?? "")) return { fullText: "How long is maternity leave?\nmaternity leave" };
        calls.push(received);
        if (calls.length === 1 && country === "RW") read = (await received.runTools!([{ id: "a", name: "read_country_law", input: { document: "66/2018", unit: "56" } }]))[0]!.content;
        return { fullText: "Urlop macierzyński trwa 14 tygodni (art. 56 ustawy nr 66/2018 w brzmieniu ustawy nr 027/2023)." };
      }
    });
    const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: "Ile trwa urlop macierzyński?", provider: "openai", model: "account/openai/default", primarySkill: `${country === "RW" ? "rw" : "dr"}-04`, modelSelectsSkills: true, mode: "LAIK"
    } as never);
    const names = (calls[0]!.tools ?? []).map((tool) => tool.function.name);
    const prompt = JSON.stringify(calls[0]);
    if (country === "RW") {
      expect(names).toEqual(expect.arrayContaining(["search_country_law", "read_country_law", "search_country_judgments"]));
      expect(names.filter((name) => /core_law|verify_|court_for_address/u.test(name))).toEqual([]);
      expect(prompt).toContain("BAZA PRAWA KRAJU: RWANDA");
      expect(read).toContain("Fourteen weeks");
      expect(result.answer).toContain("✅ [VER: https://www.amategeko.gov.rw/view/doc/4554/1");
      expect(result.answer).not.toMatch(/NIEWERYFIKOWANE|adwokaturze/u);
    } else {
      expect(names.some((name) => name.endsWith("country_law"))).toBe(false);
      expect(result.answer).toContain("NIEWERYFIKOWANE");
      expect(prompt).not.toContain("BAZA PRAWA KRAJU");
    }
  }, 60_000);
});

describe("the ready base of a country", () => {
  const filled = async () => {
    const { law } = store();
    await law.refreshCatalogue();
    for (const ref of ["4554", "4377", "6735"]) await law.ensureText(law.byRef(ref)!.id);
    return law;
  };
  const entries = (law: NationalLawStore) => [...law.exportLines(["act", "judgment"])].map((line) => (JSON.parse(line) as { national: any }).national);

  it("goes whole into an empty store, and mends one without a text, with a text cut short or of an older file", async () => {
    const source = await filled();
    const packed = entries(source);
    expect(packed.map((item) => [item.ref, item.read.units.en.length])).toEqual([["4377", 2], ["4554", 2], ["6735", 1]]);
    const { law: empty } = store();
    expect(packed.map((item) => empty.importEntry(item))).toEqual(["imported", "imported", "imported"]);
    expect(entries(empty)).toEqual(packed);
    expect(empty.search("maternity leave").map((hit) => hit.doc.ref)).toEqual(source.search("maternity leave").map((hit) => hit.doc.ref));
    expect(empty.changes(empty.byRef("4554")!).map(({ kind, doc }) => [kind, doc.ref])).toEqual([["AMENDS", "4377"]]);
    // The portal's list read afterwards keeps the texts.
    await empty.refreshCatalogue();
    expect(empty.count(["act"])).toBe(2);
    expect(packed.map((item) => empty.importEntry(item))).toEqual(["skipped", "skipped", "skipped"]);

    const { law: poor } = store(undefined, async (doc) => doc.ref === "4377" ? Promise.reject(new Error("NATIONAL_SOURCE_503")) : { sha256: "y", units: new Map(doc.ref === "4554" ? [["en", [{ unit: "25", heading: "", text: "Article 25" }]]] : []), links: [] });
    await poor.refreshCatalogue();
    for (const ref of ["4554", "4377", "6735"]) await poor.ensureText(poor.byRef(ref)!.id).catch(() => undefined);
    expect(packed.map((item) => poor.importEntry(item))).toEqual(["repaired", "repaired", "repaired"]);
    expect(entries(poor).map((item) => item.read.units)).toEqual(packed.map((item) => item.read.units));
    expect(poor.importEntry({ ...packed[0], file: "0", read: { ...packed[0].read, file: "0", units: { en: [{ unit: "1", heading: "", text: "x".repeat(900) }] } } })).toBe("skipped");
    // A file the portal replaced after the list held here was read.
    expect(poor.importEntry({ ...packed[0], file: "2", read: { ...packed[0].read, file: "2", fetchedAt: "2999-01-01T00:00:00.000Z" } })).toBe("repaired");
    expect(poor.byRef("4377")?.file).toBe("2");
  });

  it("refuses an entry of another country, of a strange address or language", async () => {
    const [packed] = entries(await filled());
    const { law } = store();
    for (const change of [{ country: "KE" }, { url: "https://example.com/view/doc/1/1" }, { section: "x" }, { read: { ...packed.read, units: { sw: packed.read.units.en } } }, { read: { ...packed.read, units: {} } }]) expect(law.importEntry({ ...packed, ...change })).toBe("invalid");
    expect(law.importEntry(null)).toBe("invalid");
  });

  it("is taken from GitHub for the chosen country, beside the Polish ones", async () => {
    const data = gzipSync([caseLawPackageManifest({}), ...(await filled()).exportLines(["act"])].join("\n") + "\n");
    const { law } = store();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-national-"));
    roots.push(directory);
    const db = new CaseLawDatabase(directory);
    const fetcher = (async (url: string) => url.includes("api.github.com") ? new Response("b".repeat(40))
      : url.endsWith("/rwanda/akty/opis.json") ? Response.json({ dokumentow: 2, pliki: [{ plik: "akty.lexcl.gz", bajtow: data.length, sha256: createHash("sha256").update(data).digest("hex") }] })
      : url.endsWith("/rwanda/akty/akty.lexcl.gz") ? new Response(new Uint8Array(data)) : new Response("", { status: 404 })) as never;
    const bases = new PublishedBases({ database: () => db, national: () => law, fetcher, freeBytes: () => null, busyMs: 1 });
    expect((await bases.packages()).map((item) => [item.source, item.documents])).toEqual([["RW-AKTY", 2]]);
    bases.take(["RW-AKTY"]);
    await bases.settled();
    expect(bases.status()["RW-AKTY"]).toMatchObject({ state: "DONE", imported: 2, invalid: 0, label: "Rwanda — akty obowiązujące" });
    expect([bases.held("RW-AKTY"), bases.taken((await bases.packages())[0]!)]).toEqual([2, true]);
    db.close();
  });
});
