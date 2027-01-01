import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setEuLawCopyDir, amendmentNamesArticle, euAct, euApplicationRule, euArticle, verifyEuArticle } from "../src/eu-law-verifier.js";

describe("akt UE z powołania", () => {
  it.each([
    ["RODO", "32016R0679"],
    ["art. 6 GDPR", "32016R0679"],
    ["AI Act", "32024R1689"],
    ["rozporządzenie (UE) 2016/679", "32016R0679"],
    ["dyrektywy 2008/48/WE", "32008L0048"],
    ["rozporządzenia (WE) nr 593/2008", "32008R0593"],
    ["rozporządzenie (UE) nr 1215/2012", "32012R1215"],
    ["dyrektywa 93/13/EWG", "31993L0013"],
    ["32022R2065", "32022R2065"],
    ["art. 19 ust. 1 TUE", "12016M"],
    ["art. 107 TFUE", "12016E"],
    ["Traktatu o funkcjonowaniu Unii Europejskiej", "12016E"],
    ["Traktat o Unii Europejskiej", "12016M"],
    ["art. 47 Karty praw podstawowych", "12016P"]
  ])("%s -> %s", (reference, celex) => {
    expect(euAct(reference)?.celex).toBe(celex);
  });

  it("akty polskie zostają przy ELI", () => {
    for (const reference of ["KC", "statuetka", "TUE-12", "karta praw pacjenta",  "Kodeks pracy", "ustawa o ochronie danych osobowych", "Dz.U. 2026 poz. 1245", "rozporządzenie Ministra Finansów z dnia 1 marca 2026 r."]) {
      expect(euAct(reference)).toBeNull();
    }
  });
});

const NEW = '<div class="eli-subdivision" id="art_6"><p class="oj-ti-art">Artykuł 6</p><div class="eli-title"><p class="oj-sti-art">Zgodność</p></div><div><p class="oj-normal">1.   Przetwarzanie jest zgodne z prawem.</p></div><div><p class="oj-normal">2.   Państwa członkowskie mogą.</p></div></div><div class="eli-subdivision" id="art_7"><p class="oj-ti-art">Artykuł 7</p></div>';
const OLD = '<p class="title-article-norm">Artykuł 25</p><p class="norm">1.  Jeżeli strony uzgodniły…</p><p class="title-article-norm">Artykuł 26</p><p class="norm">Inny.</p>';
const LAST = '<div class="eli-subdivision" id="art_113"><p class="title-article-norm">Artykuł 113</p><p>Wejście w życie i rozpoczęcie stosowania</p><p>Niniejsze rozporządzenie stosuje się od dnia 2 sierpnia 2026 r. Jednak rozdziały I i II stosuje się od dnia 2 lutego 2025 r.</p></div>';

describe("artykuł z tekstu Cellar", () => {
  it("nowy układ (eli-subdivision) i starszy (tytuł artykułu)", () => {
    expect(euArticle(NEW, "6")).toMatch(/Artykuł 6\nZgodność\n1\. Przetwarzanie/u);
    expect(euArticle(NEW, "6")).not.toContain("Artykuł 7");
    expect(euArticle(OLD, "25")).toMatch(/Artykuł 25\n1\. Jeżeli strony/u);
    expect(euArticle(OLD, "25")).not.toContain("Inny");
    expect(euArticle(OLD, "27")).toBeNull();
  });

  it("reguła stosowania etapami z ostatniego artykułu", () => {
    expect(euApplicationRule(NEW + LAST)).toMatch(/stosuje się od dnia 2 lutego 2025/u);
    expect(euApplicationRule(NEW)).toBeNull();
  });
});

function cellar(options: { inForce: string; versions: string[]; text: string }) {
  return async (input: string, init?: RequestInit): Promise<Response> => {
    if (input.includes("sparql")) {
      const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
      const bindings = query.includes("STRSTARTS")
        ? options.versions.map((c) => ({ c: { value: c } }))
        : [{ inforce: { value: options.inForce }, title: { value: "Rozporządzenie" }, ...(options.inForce === "false" ? { end: { value: "2018-05-24" } } : {}) }];
      return new Response(JSON.stringify({ results: { bindings } }), { headers: { "content-type": "application/json" } });
    }
    return new Response(options.text, { headers: { "content-type": "application/xhtml+xml" } });
  };
}

describe("weryfikacja artykułu UE", () => {
  const base = { act: { celex: "32016R0679", name: "RODO" }, toolCallId: "t", today: "2026-10-16", now: "2026-10-16T10:00:00.000Z" };

  it("najnowsza wersja skonsolidowana do dziś; jednostka sprawdzona", async () => {
    const fetcher = cellar({ inForce: "true", versions: ["02016R0679-20160504", "02016R0679-20991231"], text: NEW });
    const ok = await verifyEuArticle({ ...base, fetcher, claim: "art. 6 ust. 2 RODO" });
    expect(ok.record.status).toBe("VERIFIED");
    expect(ok.version).toBe("02016R0679-20160504");
    // The act's state was checked with it: without the day of the check every such answer read as not fully verified.
    expect(ok.record).toMatchObject({ temporalMode: "CURRENT", temporalFreshnessStatus: "CURRENT", freshnessCheckedAt: base.now });
    expect(ok.laterVersions).toEqual(["02016R0679-20991231"]);
    expect(ok.record.sourceUrl).toBe("https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:02016R0679-20160504");
    expect((await verifyEuArticle({ ...base, fetcher, claim: "art. 6 ust. 9 RODO" })).record.status).toBe("UNVERIFIED");
    expect((await verifyEuArticle({ ...base, fetcher, claim: "art. 99 RODO" })).record.evidence).toMatch(/nie ma artykułu 99/u);
  });

  it("akt uchylony: bez VER", async () => {
    const result = await verifyEuArticle({ ...base, act: { celex: "31995L0046", name: "95/46" }, fetcher: cellar({ inForce: "false", versions: [], text: NEW }), claim: "art. 6 dyrektywy 95/46/WE" });
    expect(result.record.status).toBe("UNVERIFIED");
    expect(result.record.evidence).toMatch(/koniec obowiązywania 2018-05-24/u);
  });
});

// LawBenchmark run, 2026-12-31: 02016L0943-20160615 is listed in Cellar without a text (404), the act as published has one.
describe("wersja skonsolidowana bez tekstu", () => {
  const args = { act: { celex: "32016L0943", name: "dyrektywa (UE) 2016/943" }, toolCallId: "t", today: "2026-12-31", now: "2026-12-31T10:00:00.000Z", claim: "art. 6 dyrektywy 2016/943" };
  const without = (missing: string[], versions: string[]) => {
    const live = cellar({ inForce: "true", versions, text: NEW });
    return async (input: string, init?: RequestInit): Promise<Response> =>
      missing.some((celex) => input.endsWith(celex)) ? new Response("", { status: 404 }) : live(input, init);
  };
  it("czyta tekst pierwotny i mówi, której wersji brakuje", async () => {
    const result = await verifyEuArticle({ ...args, fetcher: without(["02016L0943-20160615"], ["02016L0943-20160615"]) });
    expect(result.record.status).toBe("VERIFIED");
    expect(result.version).toBe("32016L0943");
    expect(result.record.sourceUrl).toMatch(/CELEX:32016L0943$/u);
    expect(result.record.evidence).toMatch(/nie ma tekstu wersji 02016L0943-20160615/u);
  });
  it("przy kilku wersjach bierze najnowszą, która ma tekst", async () => {
    const result = await verifyEuArticle({ ...args, fetcher: without(["02016L0943-20200101"], ["02016L0943-20160615", "02016L0943-20200101"]) });
    expect(result.version).toBe("02016L0943-20160615");
  });
  it("brak każdego tekstu to nadal brak źródła", async () => {
    await expect(verifyEuArticle({ ...args, fetcher: without(["32016L9999", "02016L9999-20160615"], ["02016L9999-20160615"]), act: { celex: "32016L9999", name: "x" } })).rejects.toThrow("CELLAR_TEXT_HTTP_404");
  });
});

describe("długi artykuł UE", () => {
  const long = `<div class="eli-subdivision" id="art_3"><p class="oj-ti-art">Artykuł 3</p><p>Na użytek rozporządzenia:</p>${Array.from({ length: 68 }, (_, i) => `<p>${i + 1})</p><p>„pojęcie ${i + 1}” oznacza ${"opis ".repeat(60)}koniec ${i + 1};</p>`).join("")}</div>`;
  const args = { act: { celex: "32024R1689", name: "AI Act" }, toolCallId: "t", today: "2026-12-31", now: "2026-12-31T10:00:00.000Z", fetcher: cellar({ inForce: "true", versions: [], text: long }) };
  it.each([1, 45, 60, 68])("pkt %i jest w całości w materiale dla modelu", async (point) => {
    const { record } = await verifyEuArticle({ ...args, claim: `art. 3 pkt ${point} AI Act` });
    expect(record.status).toBe("VERIFIED");
    expect(record.evidence).toContain(`„pojęcie ${point}” oznacza`);
    expect(record.evidence).toContain(`koniec ${point};`);
    expect(record.evidence!.length).toBeLessThanOrEqual(12_000);
  });
  it("punkt, którego nie ma, nie przechodzi", async () => {
    expect((await verifyEuArticle({ ...args, claim: "art. 3 pkt 99 AI Act" })).record.status).toBe("UNVERIFIED");
  });
});

describe("traktaty UE", () => {
  const page = '<p>7.6.2016</p><p>Dziennik Urzędowy</p><p>Artykuł 107</p><p>(dawny artykuł 87 TWE)</p><p>1.   Wszelka pomoc przyznawana przez Państwo…</p><p>2.   Zgodna z rynkiem jest…</p>';
  const args = { act: euAct("TFUE")!, toolCallId: "t", today: "2026-12-31", now: "2026-12-31T10:00:00.000Z" };
  const fetcher = (year = "2016") => async (input: string): Promise<Response> =>
    input.includes("sparql")
      ? new Response(JSON.stringify({ results: { bindings: [{ c: { value: `1${year}E/TXT` } }] } }), { headers: { "content-type": "application/json" } })
      : input.endsWith(`1${year}E107`)
        ? new Response(page, { headers: { "content-type": "application/xhtml+xml" } })
        : new Response("", { status: 404 });
  it("czyta artykuł z najnowszej wersji skonsolidowanej", async () => {
    const result = await verifyEuArticle({ ...args, fetcher: fetcher(), claim: "art. 107 ust. 1 TFUE" });
    expect(result.record.status).toBe("VERIFIED");
    expect(result.version).toBe("12016E107");
    expect(result.record.evidence).toContain("Wszelka pomoc");
    expect((await verifyEuArticle({ ...args, fetcher: fetcher("2030"), claim: "art. 107 TFUE" })).version).toBe("12030E107");
  });
  it("brak jednostki albo artykułu: bez VER", async () => {
    expect((await verifyEuArticle({ ...args, fetcher: fetcher(), claim: "art. 107 ust. 9 TFUE" })).record.status).toBe("UNVERIFIED");
    expect((await verifyEuArticle({ ...args, fetcher: fetcher(), claim: "art. 999 TFUE" })).record.status).toBe("UNVERIFIED");
  });
});

// User 2026-12-03 (compare connectors with GitHub): a consolidated version holds only the amendments in
// force on its date. CRR 02013R0575-20260626 does not hold 32026R1221 (in force 2027-01-01), measured live.
describe("zmiany po wersji skonsolidowanej", () => {
  const AMENDS_6 = '<p class="oj-normal">Artykuł 1</p><p>W rozporządzeniu (UE) 2016/679 w art. 6 ust. 2 otrzymuje brzmienie: „2. Inne.”</p>';
  const AMENDS_9 = '<p class="oj-normal">Artykuł 1</p><p>W rozporządzeniu (UE) 2016/679 w art. 9 dodaje się ust. 5.</p>';
  function withAmendments(amendments: Array<{ celex: string; adopted: string; inForce?: string }>, texts: Record<string, string>) {
    return async (input: string, init?: RequestInit): Promise<Response> => {
      if (input.includes("sparql")) {
        const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
        const bindings = query.includes("resource_legal_amends_resource_legal")
          ? amendments.map((a) => ({ cx: { value: a.celex }, adopted: { value: a.adopted }, ...(a.inForce ? { inforce: { value: a.inForce } } : {}) }))
          : query.includes("STRSTARTS")
            ? [{ c: { value: "02016R0679-20160504" } }]
            : [{ inforce: { value: "true" }, title: { value: "RODO" } }];
        return new Response(JSON.stringify({ results: { bindings } }), { headers: { "content-type": "application/json" } });
      }
      const celex = Object.keys(texts).find((key) => input.endsWith(key));
      return new Response(celex ? texts[celex] : NEW, { headers: { "content-type": "application/xhtml+xml" } });
    };
  }
  const args = { act: { celex: "32016R0679", name: "RODO" }, toolCallId: "t", today: "2026-12-03", now: "2026-12-03T10:00:00.000Z", claim: "art. 6 ust. 2 RODO" };

  it("a change in force that names the article: not verified, with the amending act", async () => {
    const result = await verifyEuArticle({ ...args, fetcher: withAmendments([{ celex: "32026R9001", adopted: "2026-03-01", inForce: "2026-04-01" }], { "32026R9001": AMENDS_6 }) });
    expect(result.record.status).toBe("UNVERIFIED");
    expect(result.record.evidence).toMatch(/32026R9001 \(w życie 2026-04-01\), który wymienia art\. 6/u);
  });

  it("a change in force elsewhere and a pending one: verified, both named", async () => {
    const result = await verifyEuArticle({ ...args, fetcher: withAmendments([
      { celex: "32026R9002", adopted: "2026-03-01", inForce: "2026-04-01" },
      { celex: "32026R9003", adopted: "2026-06-04", inForce: "2027-01-01" }
    ], { "32026R9002": AMENDS_9 }) });
    expect(result.record.status).toBe("VERIFIED");
    expect(result.record.evidence).toMatch(/32026R9002 \(w życie 2026-04-01\); ich tekst nie wymienia art\. 6/u);
    expect(result.record.evidence).toMatch(/wchodzące w życie później: 32026R9003 \(w życie 2027-01-01\)/u);
    expect(result.amendmentsAfter).toHaveLength(2);
  });

  it("a pending change that names the article: its passage and date are given", async () => {
    const { record } = await verifyEuArticle({ ...args, fetcher: withAmendments([{ celex: "32026R9005", adopted: "2026-06-04", inForce: "2027-01-01" }], { "32026R9005": AMENDS_6 }) });
    expect(record.status).toBe("VERIFIED");
    expect(record.evidence).toMatch(/wymienia art\. 6;[^\]]*32026R9005 \(w życie 2027-01-01\): „[^”]*art\. 6 ust\. 2 otrzymuje brzmienie/u);
    const other = await verifyEuArticle({ ...args, fetcher: withAmendments([{ celex: "32026R9004", adopted: "2026-06-04", inForce: "2027-01-01" }], { "32026R9004": AMENDS_9 }) });
    expect(other.record.evidence).toMatch(/32026R9004 \(w życie 2027-01-01\); ich tekst nie wymienia art\. 6/u);
  });

  it("an act not in force yet says from when", async () => {
    const act = (start: string) => verifyEuArticle({ ...args, fetcher: async (input: string, init?: RequestInit): Promise<Response> => {
      if (!input.includes("sparql")) return new Response(NEW, { headers: { "content-type": "application/xhtml+xml" } });
      const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
      const bindings = query.includes("MIN(STR(?s))") ? [{ title: { value: "RODO" }, start: { value: start } }] : [];
      return new Response(JSON.stringify({ results: { bindings } }), { headers: { "content-type": "application/json" } });
    } });
    expect((await act("2027-01-18")).record.evidence).toMatch(/wchodzi w życie dopiero 2027-01-18: dziś jeszcze nie obowiązuje/u);
    expect((await act("2016-05-24")).record.evidence).not.toMatch(/jeszcze nie obowiązuje/u);
  });

  it("names an article in a list or a range", () => {
    expect(amendmentNamesArticle("<p>w art. 4, 6 i 28 wprowadza się</p>", "28")).toBe(true);
    expect(amendmentNamesArticle("<p>art. 12–22 otrzymują brzmienie</p>", "15")).toBe(true);
    expect(amendmentNamesArticle("<p>art. 12–22 otrzymują brzmienie</p>", "28")).toBe(false);
    expect(amendmentNamesArticle("<p>w art. 9 ust. 1 i 28 lit. a</p>", "28")).toBe(false);
  });

  it("names an article only by its own number", () => {
    expect(amendmentNamesArticle(AMENDS_6, "6")).toBe(true);
    expect(amendmentNamesArticle('<p>w art. 61 dodaje się</p>', "6")).toBe(false);
    expect(amendmentNamesArticle('<p>w art. 6a dodaje się</p>', "6")).toBe(false);
    expect(amendmentNamesArticle('<p>w art. 6a dodaje się</p>', "6a")).toBe(true);
  });
});

describe("Cellar: protocol, manifestation and end of validity (jamarpl21/prawo-pl-eli)", () => {
  it("raises each redirect to HTTPS and accepts the html manifestation", async () => {
    const asked: Array<{ url: string; accept: string }> = [];
    const fetcher = async (input: string, init?: RequestInit): Promise<Response> => {
      if (input.includes("sparql")) {
        const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
        const bindings = query.includes("STRSTARTS") ? [] : [{ inforce: { value: "true" }, title: { value: "Dyrektywa" } }];
        return new Response(JSON.stringify({ results: { bindings } }), { headers: { "content-type": "application/json" } });
      }
      asked.push({ url: input, accept: String((init?.headers as Record<string, string>).Accept) });
      if (!input.includes("DOC_1")) return new Response(null, { status: 303, headers: { location: "http://publications.europa.eu/resource/cellar/x.0001/DOC_1" } });
      return new Response(NEW, { headers: { "content-type": "text/html" } });
    };
    const result = await verifyEuArticle({ fetcher, claim: "art. 6 dyrektywy 95/46/WE", act: { celex: "31995L0046", name: "95/46/WE" }, toolCallId: "t", today: "2026-10-16", now: "2026-10-16T10:00:00.000Z" });
    expect(asked.every((item) => item.url.startsWith("https://"))).toBe(true);
    expect(asked[0]!.accept).toMatch(/text\/html/u);
    expect(result.record.evidence).toMatch(/Przetwarzanie/u);
  });

  it("asks for the latest end-of-validity (a part lapsing is not the act's end)", async () => {
    let query = "";
    const fetcher = async (input: string, init?: RequestInit): Promise<Response> => {
      query ||= new URLSearchParams(String(init?.body)).get("query") ?? "";
      return new Response(JSON.stringify({ results: { bindings: [] } }), { headers: { "content-type": "application/json" } });
    };
    await verifyEuArticle({ fetcher, claim: "art. 1 rozporządzenia 470/2009", act: { celex: "32009R0470", name: "MRL" }, toolCallId: "t", today: "2026-10-16", now: "2026-10-16T10:00:00.000Z" }).catch(() => null);
    expect(query).toContain("MAX(STR(?e))");
  });
});

// Measured 2026-12-25: Cellar keeps 32008L0048 in force (in-force = 1, end 9999-12-31) although 32023L2225
// repeals it from 2026-11-20; 31987R2658 carries a "repeal" of 1994 and consolidated versions of 2026.
describe("akt uchylony, który EUR-Lex oznacza jako obowiązujący", () => {
  const verify = (repeal: { celex: string; from?: string } | "ERROR", version: string, today = "2026-12-25") => verifyEuArticle({
    act: { celex: "32016R0679", name: "akt" }, toolCallId: "t", today, now: `${today}T10:00:00.000Z`, claim: "art. 6 ust. 2 RODO",
    fetcher: async (input: string, init?: RequestInit): Promise<Response> => {
      if (!input.includes("sparql")) return new Response(NEW, { headers: { "content-type": "application/xhtml+xml" } });
      const query = new URLSearchParams(String(init?.body)).get("query") ?? "";
      if (query.includes("resource_legal_repeals_resource_legal") && repeal === "ERROR") return new Response("", { status: 503 });
      const bindings = query.includes("resource_legal_repeals_resource_legal") && repeal !== "ERROR"
        ? [{ cx: { value: repeal.celex }, ...(repeal.from ? { from: { value: repeal.from } } : {}) }]
        : query.includes("resource_legal_amends_resource_legal") ? []
          : query.includes("STRSTARTS") ? [{ c: { value: version } }]
            : [{ inforce: { value: "1" }, end: { value: "9999-12-31" }, title: { value: "Akt" } }];
      return new Response(JSON.stringify({ results: { bindings } }), { headers: { "content-type": "application/json" } });
    }
  });

  it("a repeal in effect: not verified, with the repealing act and the text", async () => {
    const { record } = await verify({ celex: "32023L2225", from: "2026-11-20" }, "02016R0679-20160504");
    expect(record.status).toBe("UNVERIFIED");
    expect(record.evidence).toMatch(/uchylony przez 32023L2225 od 2026-11-20/u);
    expect(record.evidence).toMatch(/przepisy przejściowe/u);
    expect(record.evidence).toMatch(/Artykuł 6/u);
  });

  it("a repeal ahead is named; a later consolidated version shows the act alive; no answer is said", async () => {
    const ahead = await verify({ celex: "32026L2649", from: "2028-12-24" }, "02016R0679-20160504");
    expect(ahead.record.status).toBe("VERIFIED");
    expect(ahead.record.evidence).toContain("[Akt zostanie uchylony: 32026L2649 od 2028-12-24.]");
    const alive = await verify({ celex: "31992R2913", from: "1994-01-01" }, "02016R0679-20160504");
    expect(alive.record.status).toBe("VERIFIED");
    expect(alive.record.evidence).not.toContain("31992R2913");
    const silent = await verify("ERROR", "02016R0679-20160504");
    expect(silent.record.status).toBe("VERIFIED");
    expect(silent.record.evidence).toContain("Nie sprawdzono, czy akt uchylono");
  });
});

describe("trwała kopia prawa UE", () => {
  it("tekst wersji pobierany raz; gdy Cellar nie odpowiada, weryfikacja z zapisu z datą sprawdzenia", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-eu-"));
    setEuLawCopyDir(dir);
    try {
      const args = { act: { celex: "32019R1111", name: "akt próbny" }, claim: "art. 6 ust. 1", toolCallId: "t", today: "2026-10-16", now: "2026-10-16T10:00:00.000Z" };
      const live = cellar({ inForce: "true", versions: ["02019R1111-20200101"], text: NEW });
      const first = await verifyEuArticle({ ...args, fetcher: live });
      expect(first.record.status).toBe("VERIFIED");
      expect(first.record.evidence).not.toContain("teraz nie odpowiada");
      expect(fs.existsSync(path.join(dir, "02019R1111-20200101.html"))).toBe(true);
      const down = async (): Promise<Response> => { throw new Error("offline"); };
      const later = await verifyEuArticle({ ...args, fetcher: down });
      expect(later.record.status).toBe("VERIFIED");
      expect(later.record.evidence).toContain(`sprawdzono ostatnio ${new Date().toISOString().slice(0, 10)}`);
      // A change Cellar reports is not hidden by the copy.
      const repealed = await verifyEuArticle({ ...args, fetcher: cellar({ inForce: "false", versions: [], text: NEW }) });
      expect(repealed.record.status).toBe("UNVERIFIED");
      // An act never read stays unknown when Cellar is down.
      await expect(verifyEuArticle({ ...args, act: { celex: "32019R2222", name: "inny" }, fetcher: down })).rejects.toThrow("offline");
    } finally {
      setEuLawCopyDir(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
