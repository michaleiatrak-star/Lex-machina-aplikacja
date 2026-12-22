import { describe, expect, it, vi } from "vitest";
import {
  PdfTextExtractionError,
  type PdfTextExtractor
} from "../src/pdf-text-extractor.js";
import {
  LegalSourceVerificationError,
  OfficialLegalSourceVerifier,
  configurePdfTextCache
} from "../src/legal-source-verifier.js";

describe("OfficialLegalSourceVerifier", () => {
  it("verifies an article only when official content matches both act title and article", async () => {
    const fetcher = vi.fn(async (_input, init) => {
      expect(init?.redirect).toBe("error");
      return new Response(
        "<html><head><title>Kodeks cywilny</title></head>" +
        "<body><h2>Art. 5.</h2><p>Treść przepisu.</p></body></html>",
        {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        }
      );
    });

    const verifier = new OfficialLegalSourceVerifier(
      fetcher,
      () => "2026-09-15T18:00:00.000Z"
    );

    const result = await verifier.verify({
      claim: "art. 5 KC",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html",
      expectedTitle: "Kodeks cywilny",
      toolCallId: "tool-1"
    });

    expect(result.matched).toBe(true);
    expect(result.record).toMatchObject({
      claim: "art. 5 KC",
      status: "VERIFIED",
      sourceTier: "R1",
      sourceUrl:
        "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html",
      toolCallId: "tool-1",
      verificationMethod: "web_fetch"
    });
    expect(result.record.evidence).toContain("Art. 5.");
    expect(result.record.evidence).toContain("Treść przepisu.");
  });

  it("keeps a matched NSA/WSA judgment as a snapshot and never promotes it to VERIFIED", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          "<html><title>Wyrok Naczelnego Sądu Administracyjnego</title><body>" +
          "<p>Sygn. akt II FSK 123/20</p><p>Uzasadnienie.</p></body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" }
          }
        ),
      () => "2026-09-23T12:00:00.000Z"
    );

    const result = await verifier.verify({
      claim: "II FSK 123/20",
      kind: "case",
      url: "https://orzeczenia.nsa.gov.pl/doc/ABCDEF1234",
      expectedTitle: "Wyrok Naczelnego Sądu Administracyjnego",
      toolCallId: "tool-nsa"
    });

    expect(result.matched).toBe(true);
    expect(result.record.status).toBe("UNVERIFIED");
    expect(result.record.verificationCeiling).toBe("SNAPSHOT_NO_PROMOTION");
    expect(result.record.evidence).toContain("NSA/WSA SNAPSHOT");
  });

  it("extracts only the requested article section from the official text", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          "<html><title>Kodeks karny</title><body>" +
          "<h2>Art. 275.</h2><p>Poprzedni.</p>" +
          "<h2>Art. 276.</h2><p>Kto niszczy, uszkadza, czyni bezużytecznym, ukrywa lub usuwa dokument.</p>" +
          "<h2>Art. 277.</h2><p>Następny.</p>" +
          "</body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html" }
          }
        ),
      () => "2026-09-21T15:00:00.000Z"
    );

    const result = await verifier.verify({
      claim: "art. 276 KK",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1997/553/text.html",
      expectedTitle: "Kodeks karny",
      toolCallId: "tool-art-276"
    });

    expect(result.matched).toBe(true);
    expect(result.record.evidence).toContain("Art. 276.");
    expect(result.record.evidence).toContain("Kto niszczy");
    expect(result.record.evidence).not.toContain("Art. 277.");
  });

  it("does not verify a statute article from a mere cross-reference", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          "<html><title>Kodeks karny</title><body>" +
          "<h2>Art. 10.</h2><p>Stosuje się odpowiednio art. 276.</p>" +
          "</body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html" }
          }
        )
    );

    const result = await verifier.verify({
      claim: "art. 276 KK",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1997/553/text.html",
      expectedTitle: "Kodeks karny",
      toolCallId: "tool-cross-ref"
    });

    expect(result.matched).toBe(false);
    expect(result.record.status).toBe("UNVERIFIED");
  });

  it("rejects a wrong act even when the same article number exists", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          "<html><head><title>Inna ustawa</title></head>" +
          "<body><h2>Art. 5.</h2></body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html" }
          }
        ),
      () => "2026-09-15T18:00:00.000Z"
    );

    const result = await verifier.verify({
      claim: "art. 5 KC",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html",
      expectedTitle: "Kodeks cywilny",
      toolCallId: "tool-title"
    });

    expect(result.matched).toBe(false);
    expect(result.record).toMatchObject({
      status: "UNVERIFIED",
      evidence:
        "Official source was fetched, but the expected act title was not found."
    });
  });

  it("records UNVERIFIED when the official response lacks the requested article", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          "<html><title>Kodeks cywilny</title><body>Art. 6. Inna treść.</body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html" }
          }
        ),
      () => "2026-09-15T18:00:00.000Z"
    );

    const result = await verifier.verify({
      claim: "art. 5 KC",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html",
      expectedTitle: "Kodeks cywilny",
      toolCallId: "tool-2"
    });

    expect(result.matched).toBe(false);
    expect(result.record.status).toBe("UNVERIFIED");
  });

  it("rejects non-official and non-HTTPS sources", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () => new Response("Art. 5.", { status: 200 })
    );

    await expect(
      verifier.verify({
        claim: "art. 5 KC",
        kind: "statute",
        url: "https://example.com/kodeks",
        expectedTitle: "Kodeks cywilny",
        toolCallId: "tool-3"
      })
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_OFFICIAL"
    } satisfies Partial<LegalSourceVerificationError>);

    await expect(
      verifier.verify({
        claim: "art. 5 KC",
        kind: "statute",
        url: "http://eli.gov.pl/eli/DU/1964/93",
        expectedTitle: "Kodeks cywilny",
        toolCallId: "tool-4"
      })
    ).rejects.toMatchObject({
      code: "INVALID_SOURCE_URL"
    } satisfies Partial<LegalSourceVerificationError>);
  });

  it("reads the PDF of a Dz.U. act whose ELI page is empty, its spaced heading and dash included", async () => {
    const read: string[] = [];
    const verifier = new OfficialLegalSourceVerifier(
      async (input) => {
        read.push(String(input));
        return String(input).endsWith(".pdf")
          ? new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } })
          : new Response("", { status: 200, headers: { "content-type": "text/html;charset=utf-8" } });
      },
      () => "2026-12-22T16:00:00.000Z",
      { extract: async (data) => ({ text: "US T AW A\nz dnia 9 października 2026 r.\no zmianie ustawy – Prawo o ruchu drogowym oraz niektórych innych ustaw 1 )", pages: 1, bytes: data.byteLength }) }
    );
    const verify = (expectedTitle: string) =>
      verifier.verify({ claim: "Dz.U. 2026 poz. 9466", kind: "journal", url: "https://api.sejm.gov.pl/eli/acts/DU/2026/9466/text.html", expectedTitle, toolCallId: "journal-pdf" });
    const result = await verify("Ustawa z dnia 9 października 2026 r. o zmianie ustawy - Prawo o ruchu drogowym oraz niektórych innych ustaw");
    expect(result.record).toMatchObject({ status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/9466/text.pdf" });
    expect(read.map((url) => url.slice(-4))).toEqual(["html", ".pdf"]);
    expect((await verify("Ustawa z dnia 9 października 2026 r. o cudzoziemcach")).matched).toBe(false);
  });

  it("verifies an official PDF only after local text extraction", async () => {
    const extractor: PdfTextExtractor = {
      async extract(data) {
        expect(data.byteLength).toBeGreaterThan(0);
        return {
          text:
            "Kodeks cywilny\nArt. 5. Treść przepisu.",
          pages: 2,
          bytes: data.byteLength
        };
      }
    };

    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          new Uint8Array([37, 80, 68, 70]),
          {
            status: 200,
            headers: {
              "content-type": "application/pdf"
            }
          }
        ),
      () => "2026-09-15T18:00:00.000Z",
      extractor
    );

    const result = await verifier.verify({
      claim: "art. 5 KC",
      kind: "statute",
      url:
        "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf",
      expectedTitle: "Kodeks cywilny",
      toolCallId: "tool-pdf-1"
    });

    expect(result.matched).toBe(true);
    expect(result.record).toMatchObject({
      status: "VERIFIED",
      verificationMethod: "web_fetch_pdf",
      sourceFormat: "PDF",
      sourceUrl:
        "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf"
    });
  });

  it("fails closed when official PDF text extraction fails", async () => {
    const extractor: PdfTextExtractor = {
      async extract() {
        throw new PdfTextExtractionError(
          "No text.",
          "PDF_NO_TEXT"
        );
      }
    };

    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response(
          new Uint8Array([37, 80, 68, 70]),
          {
            status: 200,
            headers: {
              "content-type": "application/pdf"
            }
          }
        ),
      () => "2026-09-15T18:00:00.000Z",
      extractor
    );

    await expect(
      verifier.verify({
        claim: "art. 5 KC",
        kind: "statute",
        url:
          "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf",
        expectedTitle: "Kodeks cywilny",
        toolCallId: "tool-pdf-2"
      })
    ).rejects.toMatchObject({
      code: "PDF_EXTRACTION_FAILED"
    } satisfies Partial<LegalSourceVerificationError>);
  });

  it("still rejects unsupported non-text non-PDF content", async () => {
    const verifier = new OfficialLegalSourceVerifier(
      async () =>
        new Response("binary", {
          status: 200,
          headers: {
            "content-type":
              "application/octet-stream"
          }
        })
    );

    await expect(
      verifier.verify({
        claim: "art. 5 KC",
        kind: "statute",
        url:
          "https://api.sejm.gov.pl/eli/acts/DU/1964/93/content.bin",
        expectedTitle: "Kodeks cywilny",
        toolCallId: "tool-binary"
      })
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_SOURCE_CONTENT"
    } satisfies Partial<LegalSourceVerificationError>);
  });
});
describe("OfficialLegalSourceVerifier: superscript units and a hung source", () => {
  const html =
    "<html><head><title>Kodeks cywilny</title></head><body>" +
    "<p>Art. 11.</p><p>Treść artykułu jedenastego.</p>" +
    "<p>Art. 11<sup>1</sup>.</p><p>Treść artykułu jedenaście z indeksem.</p>" +
    "<p>Art. 12.</p><p>Treść dwunastego.</p></body></html>";
  const verifier = new OfficialLegalSourceVerifier(
    async () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    () => "2026-10-14T08:00:00.000Z"
  );
  const verify = (claim: string) =>
    verifier.verify({ claim, kind: "statute", url: "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html", expectedTitle: "Kodeks cywilny", toolCallId: "tool-sup" });

  it("verifies art. 11¹ against its own text, never against Art. 11", async () => {
    for (const claim of ["art. 11¹ KC", "art. 11^1 KC"]) {
      const result = await verify(claim);
      expect(result.matched, claim).toBe(true);
      expect(result.record.evidence, claim).toContain("jedenaście z indeksem");
      expect(result.record.evidence, claim).not.toContain("jedenastego");
    }
    const plain = await verify("art. 11 KC");
    expect(plain.record.evidence).toContain("jedenastego");
    expect(plain.record.evidence).not.toContain("z indeksem");
  });

  it("reads a PDF superscript (\"Art. 449 [1] .\") as its own unit", async () => {
    const pdf = new OfficialLegalSourceVerifier(
      async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } }),
      () => "2026-10-14T08:00:00.000Z",
      {
        async extract(data) {
          return {
            text: "Kodeks cywilny\nArt. 449. Roszczenia nie mogą być zbyte.\nArt. 449 [1] . § 1. Kto wytwarza produkt niebezpieczny, odpowiada za szkodę.\nArt. 449 [2] . Producent odpowiada.",
            pages: 1,
            bytes: data.byteLength
          };
        }
      }
    );
    const result = await pdf.verify({ claim: "art. 449¹ KC", kind: "statute", url: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", expectedTitle: "Kodeks cywilny", toolCallId: "tool-pdf-sup" });
    expect(result.matched).toBe(true);
    expect(result.record.evidence).toContain("produkt niebezpieczny");
    expect(result.record.evidence).not.toContain("nie mogą być zbyte");
  });

  it("reads an ELI PDF once: the next provision of the same act comes from the kept text", async () => {
    const fetcher = vi.fn(async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } }));
    const extract = vi.fn(async (data: Uint8Array) => ({ text: "Kodeks cywilny\nArt. 5. Pierwszy.\nArt. 6. Drugi.", pages: 1, bytes: data.byteLength }));
    const verifier = new OfficialLegalSourceVerifier(fetcher, () => "2026-11-24T08:00:00.000Z", { extract });
    const url = "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf";
    const first = await verifier.verify({ claim: "art. 5 KC", kind: "statute", url, expectedTitle: "Kodeks cywilny", toolCallId: "t1" });
    const second = await verifier.verify({ claim: "art. 6 KC", kind: "statute", url, expectedTitle: "Kodeks cywilny", toolCallId: "t2" });
    expect(first.record.status).toBe("VERIFIED");
    expect(second.record.status).toBe("VERIFIED");
    expect(second.record.evidence).toContain("Drugi.");
    expect(second.record.verificationMethod).toBe("web_fetch_pdf");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  // User 2026-12-03: "raz pobrany dokument z sieci używaj dalej" — also after a restart.
  it("keeps an ELI PDF's text on disk: a new verifier (restart) neither downloads nor converts it", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    configurePdfTextCache(mkdtempSync(join(tmpdir(), "lex-eli-pdf-")));
    try {
      const fetcher = vi.fn(async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200, headers: { "content-type": "application/pdf" } }));
      const extract = vi.fn(async (data: Uint8Array) => ({ text: "Kodeks cywilny\nArt. 5. Pierwszy.\nArt. 6. Drugi.", pages: 1, bytes: data.byteLength }));
      const url = "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf";
      await new OfficialLegalSourceVerifier(fetcher, () => "2026-12-03T08:00:00.000Z", { extract }).verify({ claim: "art. 5 KC", kind: "statute", url, expectedTitle: "Kodeks cywilny", toolCallId: "t1" });
      const again = await new OfficialLegalSourceVerifier(fetcher, () => "2026-12-03T09:00:00.000Z", { extract }).verify({ claim: "art. 6 KC", kind: "statute", url, expectedTitle: "Kodeks cywilny", toolCallId: "t2" });
      expect(again.record.status).toBe("VERIFIED");
      expect(again.record.evidence).toContain("Drugi.");
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(extract).toHaveBeenCalledTimes(1);
    } finally {
      configurePdfTextCache(null);
    }
  });

  it("bounds the official fetch with a timeout signal", async () => {
    const fetcher = vi.fn(async (_input: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    });
    await new OfficialLegalSourceVerifier(fetcher, () => "2026-10-14T08:00:00.000Z").verify({
      claim: "art. 12 KC",
      kind: "statute",
      url: "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html",
      expectedTitle: "Kodeks cywilny",
      toolCallId: "tool-timeout"
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
