import { describe, expect, it, vi } from "vitest";
import { caseLinkProblem, courtOfSignature, misroutedSignature, signaturesIn } from "../src/court-of-signature.js";
import { SupremeCourtCaseVerifier, setSnRepositoryRetryDelays } from "../src/case-law-verifier.js";
setSnRepositoryRetryDelays([0, 0]);
import { VerificationLedger } from "../src/verification-ledger.js";
import { LegalVerificationToolRuntime } from "../src/verification-tool-runtime.js";

describe("the court of a signature", () => {
  it("reads the court from the repertory, case-sensitively for common courts", () => {
    expect(courtOfSignature("II CSKP 89/26")).toBe("SN");
    expect(courtOfSignature("III CZP 25/11")).toBe("SN");
    expect(courtOfSignature("II Cz 12/20")).toBe("POWSZECHNY");
    expect(courtOfSignature("V ACa 12/2024")).toBe("POWSZECHNY");
    expect(courtOfSignature("II AKa 7/21")).toBe("POWSZECHNY");
    expect(courtOfSignature("II OSK 1234/22")).toBe("NSA_WSA");
    expect(courtOfSignature("I SA/Wa 123/20")).toBe("NSA_WSA");
    expect(courtOfSignature("KIO 512/25")).toBe("KIO");
    expect(courtOfSignature("SK 3/20")).toBe("TK");
    expect(courtOfSignature("art. 45 ust. 1")).toBeNull();
    expect(signaturesIn("wyrok SN z 8.07.2026, sygn. II CSKP 89/26, oraz I SA/Wa 123/20").map((item) => item.court)).toEqual(["SN", "NSA_WSA"]);
  });

  it("redirects a signature searched where its court does not publish", () => {
    expect(misroutedSignature("cbosa", "II CSKP 89/26")).toMatchObject({ status: "OUT_OF_SCOPE", reason: "SIGNATURE_OF_OTHER_COURT", court: "Sąd Najwyższy" });
    expect(misroutedSignature("CBOSA", "sankcja kredytu darmowego II CSKP 89/26")?.useInstead).toContain("verify_case_reference");
    expect(misroutedSignature("cbosa", "II OSK 1234/22")).toBeNull();
    expect(misroutedSignature("cbosa", "sankcja kredytu darmowego")).toBeNull();
    expect(misroutedSignature("saos", "II OSK 1234/22")?.useInstead).toContain("CBOSA");
    expect(misroutedSignature("saos", "V ACa 12/2024")).toBeNull();
    expect(misroutedSignature("kio", "{\"sygnatura\":\"II CSKP 89/26\"}")?.court).toBe("Sąd Najwyższy");
    expect(misroutedSignature("sp", "I C 100/15")).toBeNull();
    expect(misroutedSignature("sp", "II CSKP 89/26")?.useInstead).toContain("verify_case_reference");
    expect(misroutedSignature("cbosa", "I C 100/15")?.useInstead).toContain("sp_sprawdz_sygnature");
    expect(misroutedSignature("tk", "K 33/07")).toBeNull();
    expect(misroutedSignature("cbosa", "SK 3/20")?.useInstead).toContain("tk_sprawdz_sygnature");
  });

  it("recognizes links that are not sources and keeps the signature of an old SN PDF", () => {
    expect(caseLinkProblem("blob:https://www.sn.pl/aeff2f6a-34cd-4771-8941-6b7ea9295466")).toEqual({ kind: "BLOB" });
    expect(caseLinkProblem("https://www.sn.pl/sites/orzecznictwo/Orzeczenia3/II%20CSKP%2089-26.pdf")).toEqual({ kind: "SN_LEGACY_PDF", signature: "II CSKP 89/26" });
    expect(caseLinkProblem("https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ZuUySp8Bw1HnVDW6c5lg")).toBeNull();
  });
});

describe("case tools follow the court of the signature", () => {
  it("search_case_law does not search an SN signature in CBOSA", async () => {
    const runtime = new LegalVerificationToolRuntime(new VerificationLedger());
    const [result] = await runtime.runTools([{ id: "s1", name: "search_case_law", input: { query: "II CSKP 89/26", source: "CBOSA" } }]);
    expect(JSON.parse(result!.content)).toMatchObject({ status: "OUT_OF_SCOPE", reason: "SIGNATURE_OF_OTHER_COURT", court: "Sąd Najwyższy", candidates: [] });
  });

  it("verify_case_reference refuses a blob: link and redirects a non-SN signature", async () => {
    const runtime = new LegalVerificationToolRuntime(new VerificationLedger());
    const [blob, other] = await runtime.runTools([
      { id: "v1", name: "verify_case_reference", input: { claim: "wyrok SN", courtFamily: "SN", card_url: "blob:https://www.sn.pl/aeff2f6a-34cd-4771-8941-6b7ea9295466" } },
      { id: "v2", name: "verify_case_reference", input: { claim: "sygn. I SA/Wa 123/20", signature: "I SA/Wa 123/20", courtFamily: "SN" } }
    ]);
    expect(JSON.parse(blob!.content)).toMatchObject({ status: "OUT_OF_SCOPE", reason: "TEMPORARY_BLOB_LINK" });
    expect(JSON.parse(other!.content)).toMatchObject({ status: "OUT_OF_SCOPE", reason: "SIGNATURE_OF_OTHER_COURT", court: "NSA/WSA" });
  });

  it("reads the signature from an SN card given without one", async () => {
    const html = "<html><body><p>WYROK</p><p>Sygn. akt II CSKP 89/26</p><p>Sąd Najwyższy w składzie…</p></body></html>";
    const fetcher = vi.fn(async (input: string | URL) => {
      expect(String(input)).toContain("id=ZuUySp8Bw1HnVDW6c5lg");
      return new Response(JSON.stringify({ data: [{ success: true, data: { raw: Buffer.from(html, "utf8").toString("base64") } }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    });
    const resolved = await new SupremeCourtCaseVerifier(fetcher).signatureFromCard("https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ZuUySp8Bw1HnVDW6c5lg");
    expect(resolved).toEqual({ signature: "II CSKP 89/26", cardUrl: "https://sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ZuUySp8Bw1HnVDW6c5lg" });
  });
});

describe("sn.pl search form", () => {
  it("search_case_law source=SN sends every form field like the widget and keeps only matching hits", async () => {
    const { CaseLawSearchService } = await import("../src/case-law-search.js");
    const seen: string[] = [];
    const fetcher = async (input: string | URL) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ data: [{ data: [
        { id: "AbCdEf123456ghIJ", sygnatura_sprawy: "II CSKP 89/26", data_wydania: "2026-07-08", forma_orzeczenia: "wyrok SN" },
        { id: "XyZxYz987654abCD", sygnatura_sprawy: "II CSKP 12/26", data_wydania: "2026-09-01", forma_orzeczenia: "wyrok SN" }
      ] }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const result = await new CaseLawSearchService(fetcher).search({
      source: "SN",
      query: "sankcja kredytu darmowego",
      sn: { forma_orzeczenia: "wyrok SN", data_wydania_od: "2026-07-01", data_wydania_do: "2026-07-31", izba: "Izba Cywilna" }
    });
    // The SN repository first, with the same filters (no proxy fields); an answer not in its shape
    // (here sn.pl's envelope) sends the search to sn.pl's proxy.
    const repository = new URL(seen[0]!);
    expect(repository.origin + repository.pathname).toBe("https://repozytorium2.sn.pl/api/v1/orzeczenia");
    expect(Object.fromEntries(repository.searchParams)).toMatchObject({ tresc: "sankcja kredytu darmowego", forma_orzeczenia: "wyrok SN", izba: "Izba Cywilna" });
    expect(repository.searchParams.has("q")).toBe(false);
    const url = new URL(seen[1]!);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      task: "searchOrzeczenia", q: "sankcja kredytu darmowego", tresc: "sankcja kredytu darmowego",
      forma_orzeczenia: "wyrok SN", data_wydania_od: "2026-07-01", data_wydania_do: "2026-07-31", izba: "Izba Cywilna"
    });
    expect(result.status).toBe("FOUND");
    expect(result.candidates).toEqual([expect.objectContaining({ caseNumbers: ["II CSKP 89/26"], sourceUrl: "https://sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=AbCdEf123456ghIJ" })]);
  });

  it("the SN repository answers without sn.pl's check: hits, signature with its spaces, text from its file (2026-12-08)", async () => {
    const { supremeCourtSearch, supremeCourtFullTextHtml, supremeCourtRepositoryUrl } = await import("../src/case-law-verifier.js");
    const seen: string[] = [];
    const fetcher = async (input: string | URL) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith("/plik/html")) return new Response("<html><head><title>I CSK 2491/26</title></head><body><div>Sąd Najwyższy w Izbie Cywilnej w składzie: SSN Marcin Łochowski odmawia przyjęcia skargi kasacyjnej do rozpoznania</div></body></html>", { status: 200, headers: { "content-type": "text/html; x-version=1" } });
      return new Response(JSON.stringify({ liczba_wynikow: 1, liczba_stron: 1, strona_wyniki: [{ sygnatura_sprawy: "I CSK 2491/26", data_wydania: "2026-10-21", forma_orzeczenia: "postanowienie SN", id: "XcnwZqEB_7V9HWa_ch6c" }] }), { status: 200, headers: { "content-type": "application/json; charset=utf-8; x-version=1" } });
    };
    expect(new URL(supremeCourtRepositoryUrl({ sygnatura: "I  CSK 2491/26" })!).searchParams.get("sygnatura")).toBe("I CSK 2491/26");
    // A filter the repository was not checked for goes to sn.pl (an unknown filter is ignored there).
    expect(supremeCourtRepositoryUrl({ nieznany: "x" } as never)).toBeNull();
    const hits = await supremeCourtSearch({ sygnatura: "I CSK 2491/26" }, fetcher);
    expect(hits).toEqual([expect.objectContaining({ id: "XcnwZqEB_7V9HWa_ch6c", signature: "I CSK 2491/26", date: "2026-10-21", cardUrl: "https://sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=XcnwZqEB_7V9HWa_ch6c" })]);
    const html = await supremeCourtFullTextHtml(hits[0]!.cardUrl, fetcher);
    expect(html).toMatch(/odmawia przyjęcia skargi kasacyjnej/u);
    expect(seen.every((url) => url.startsWith("https://repozytorium2.sn.pl/"))).toBe(true);
    const { snChamber } = await import("../src/case-law-sync.js");
    expect(snChamber(html)).toBe("Izba Cywilna");
    expect(snChamber("<p>Sąd Najwyższy w Izbie Kontroli Nadzwyczajnej i Spraw Publicznych w składzie:</p>")).toBe("Izba Kontroli Nadzwyczajnej i Spraw Publicznych");
    expect(snChamber("<p>Sąd Najwyższy w Izbie Karnej w składzie:</p>")).toBe("Izba Karna");
  });

  it("the tool accepts SN fields without a phrase", async () => {
    const runtime = new LegalVerificationToolRuntime(new VerificationLedger());
    const [result] = await runtime.runTools([{ id: "s2", name: "search_case_law", input: { source: "SN", signature: "I SA/Wa 123/20" } }]);
    expect(JSON.parse(result!.content)).toMatchObject({ reason: "SIGNATURE_OF_OTHER_COURT", court: "NSA/WSA" });
  });

  it.each(["III CK 124/05", "II CKN 28/97", "III CRN 12/95", "II CR 5/80", "IV KKN 88/00", "I PKN 40/98", "II UKN 11/99"])("dawna sygnatura SN: %s", (signature) => {
    expect(courtOfSignature(signature)).toBe("SN");
  });
  it("bez wydziału „CR 12/24” to numer pisma, a „I Ca 5/20” zostaje w sądzie powszechnym", () => {
    expect(courtOfSignature("CR 12/24")).toBeNull();
    expect(courtOfSignature("I Ca 5/20")).toBe("POWSZECHNY");
  });
});
