import { describe, expect, it, vi } from "vitest";
import {
  SupremeCourtCaseVerifier,
  isSupremeCourtSignature,
  setSnRepositoryRetryDelays,
  supremeCourtFullTextHtml,
  supremeCourtSearch
} from "../src/case-law-verifier.js";

describe("SN repository: a passing failure is asked again before sn.pl (user 2026-12-08)", () => {
  it("503 and a dropped connection, then the answer: sn.pl is never asked", async () => {
    setSnRepositoryRetryDelays([0, 0]);
    const asked: string[] = [];
    let searches = 0;
    let texts = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(new URL(url).hostname);
      if (url.includes("/plik/html")) {
        texts += 1;
        if (texts === 1) throw new TypeError("fetch failed");
        return new Response("<html><body>" + "Sąd Najwyższy w Izbie Cywilnej w składzie ".repeat(3) + "</body></html>", { headers: { "content-type": "text/html" } });
      }
      searches += 1;
      if (searches === 1) return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ liczba_wynikow: 1, liczba_stron: 1, strona_wyniki: [{ id: "ABC1", sygnatura_sprawy: "I CSK 1/16" }] }), { headers: { "content-type": "application/json" } });
    });
    const hits = await supremeCourtSearch({ data_wydania_od: "2016-03-01", data_wydania_do: "2016-03-31", strona: 1 }, fetcher as never);
    expect(hits.map((hit) => hit.signature)).toEqual(["I CSK 1/16"]);
    const html = await supremeCourtFullTextHtml(hits[0]!.cardUrl, fetcher as never);
    expect(html).toContain("Izbie Cywilnej");
    expect(asked.every((host) => host === "repozytorium2.sn.pl")).toBe(true);
    setSnRepositoryRetryDelays([2_000, 10_000]);
  });
});

function json(value: unknown): Response {
  return new Response(
    JSON.stringify(value),
    {
      status: 200,
      headers: {
        "content-type": "application/json"
      }
    }
  );
}

function fullText(
  signature: string
): Response {
  const html =
    "<html><body>Sąd Najwyższy " +
    signature +
    " pełny tekst orzeczenia</body></html>";

  return json({
    data: [{
      success: true,
      data: {
        raw: Buffer
          .from(html, "utf8")
          .toString("base64")
      }
    }]
  });
}

describe("SupremeCourtCaseVerifier", () => {
  it("filters near-matches and verifies the exact SN full text", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(
      async (input: string | URL) => {
        const url = String(input);
        calls.push(url);

        if (
          url.includes(
            "task=searchOrzeczenia"
          )
        ) {
          return json({
            data: [{
              data: [
                {
                  id: "near-1",
                  sygnatura_sprawy:
                    "II CZP 25/11"
                },
                {
                  id: "exact-1",
                  sygnatura_sprawy:
                    "III CZP 25/11",
                  data_wydania:
                    "2011-10-18",
                  forma_orzeczenia:
                    "uchwała"
                }
              ]
            }]
          });
        }

        expect(url).toContain(
          "task=OrzeczeniePlikHtml"
        );
        expect(url).toContain(
          "id=exact-1"
        );
        return fullText(
          "III CZP 25/11"
        );
      }
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher,
        () =>
          "2026-09-15T22:30:00.000Z"
      ).verify({
        claim:
          "sygn. III CZP 25/11",
        signature:
          "III  C.Z.P.  25/11",
        toolCallId:
          "case-tool-1"
      });

    expect(result.status).toBe(
      "FOUND"
    );
    expect(result.rejectedNearMatches)
      .toEqual(["II CZP 25/11"]);
    expect(result.record).toMatchObject({
      claim:
        "sygn. III CZP 25/11",
      kind: "case",
      status: "VERIFIED",
      sourceTier: "R1",
      verificationMethod:
        "web_fetch",
      sourceFormat: "TEXT",
      caseScope: "FULL_TEXT",
      caseSignature:
        "III CZP 25/11"
    });
    expect(result.judgment).toMatchObject({
      signature:
        "III CZP 25/11",
      date: "2011-10-18",
      form: "uchwała",
      contentScope: "FULL_TEXT"
    });
    expect(calls).toHaveLength(2);
  });

  it("accepts the current extra nested sn.pl search wrapper without relaxing record identity", async () => {
    const fetcher = vi.fn(
      async (input: string | URL) => {
        const url = String(input);

        if (
          url.includes(
            "task=searchOrzeczenia"
          )
        ) {
          return json({
            success: true,
            data: [{
              success: true,
              data: {
                data: [{
                  id: "nested-1",
                  sygnatura_sprawy:
                    "II CSK 101/20",
                  data_wydania:
                    "2021-03-18",
                  forma_orzeczenia:
                    "postanowienie"
                }]
              }
            }]
          });
        }

        return fullText(
          "II CSK 101/20"
        );
      }
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. II CSK 101/20",
        signature:
          "II CSK 101/20",
        toolCallId:
          "case-tool-nested"
      });

    expect(result).toMatchObject({
      status: "FOUND",
      normalizedSignature:
        "II CSK 101/20",
      judgment: {
        id: "nested-1",
        date: "2021-03-18",
        contentScope: "FULL_TEXT"
      }
    });
    expect(fetcher).toHaveBeenCalledTimes(
      2
    );
  });

  it("accepts sn.pl wrappers seen in 2026-09: list as PHP object, single record, unknown collection key", async () => {
    const record = {
      id: "wrapped-1",
      sygnatura_sprawy: "II CSK 101/20",
      data_wydania: "2021-03-18",
      forma_orzeczenia: "postanowienie"
    };
    const envelope = (inner: unknown) => ({
      success: true,
      message: null,
      messages: null,
      data: [{ success: true, message: null, messages: null, data: inner }]
    });
    for (const inner of [
      { "0": record },
      record,
      { lista: [record], liczba: 1 }
    ]) {
      const fetcher = vi.fn(async (input: string | URL) =>
        String(input).includes("task=searchOrzeczenia")
          ? json(envelope(inner))
          : fullText("II CSK 101/20")
      );
      const result = await new SupremeCourtCaseVerifier(fetcher).verify({
        claim: "sygn. II CSK 101/20",
        signature: "II CSK 101/20",
        toolCallId: "case-tool-wrapped"
      });
      expect(result).toMatchObject({
        status: "FOUND",
        judgment: { id: "wrapped-1", contentScope: "FULL_TEXT" }
      });
    }
  });

  it("still fails closed for a nested SN shape without recognizable judgment records", async () => {
    const fetcher = vi.fn(
      async () =>
        json({
          success: true,
          data: [{
            success: true,
            data: {
              data: [{
                unexpected:
                  "schema"
              }]
            }
          }]
        })
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. II CSK 101/20",
        signature:
          "II CSK 101/20",
        toolCallId:
          "case-tool-drift"
      });

    expect(result).toMatchObject({
      status: "OUT_OF_SCOPE",
      reason:
        "SN_SEARCH_SCHEMA_DRIFT"
    });
    expect(fetcher).toHaveBeenCalledTimes(
      1
    );
  });

  it("reports an sn.pl snproxy error envelope as an upstream error, not schema drift", async () => {
    const fetcher = vi.fn(
      async () =>
        json({
          success: true,
          message: null,
          messages: null,
          data: [{
            success: true,
            message: null,
            messages: null,
            data: {
              error: "fixture: upstream unavailable",
              debug: null
            }
          }]
        })
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. II CSK 101/20",
        signature:
          "II CSK 101/20",
        toolCallId:
          "case-tool-upstream"
      });

    expect(result).toMatchObject({
      status: "OUT_OF_SCOPE",
      reason:
        "SN_UPSTREAM_ERROR"
    });
    expect(fetcher).toHaveBeenCalledTimes(
      1
    );
  });

  it("verifies an exact quote against the already verified official SN full text", async () => {
    const quote =
      "pełny tekst orzeczenia zawiera tę dokładną wypowiedź";

    const fetcher = vi.fn(
      async (input: string | URL) => {
        const url = String(input);

        if (
          url.includes(
            "task=searchOrzeczenia"
          )
        ) {
          return json({
            data: [{
              data: [{
                id: "quote-1",
                sygnatura_sprawy:
                  "III CZP 25/11",
                data_wydania:
                  "2011-10-18"
              }]
            }]
          });
        }

        const html =
          "<html><body>Sąd Najwyższy " +
          "III CZP 25/11 " +
          quote +
          "</body></html>";

        return json({
          data: [{
            data: {
              raw: Buffer
                .from(
                  html,
                  "utf8"
                )
                .toString(
                  "base64"
                )
            }
          }]
        });
      }
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher,
        () =>
          "2026-09-15T22:30:00.000Z"
      ).verifyExactQuote({
        caseClaim:
          "sygn. III CZP 25/11",
        signature:
          "III CZP 25/11",
        quote,
        toolCallId:
          "case-quote-1"
      });

    expect(result.status).toBe(
      "VERIFIED"
    );
    expect(result.evidenceHash)
      .toMatch(
        /^[a-f0-9]{20}$/u
      );
    expect(result.quoteRecord)
      .toMatchObject({
        claim: quote,
        kind: "case",
        status: "VERIFIED",
        caseScope:
          "EXACT_QUOTE",
        caseSignature:
          "III CZP 25/11"
      });
  });

  it("does not verify a quote absent from the official judgment text", async () => {
    const fetcher = vi.fn(
      async (input: string | URL) => {
        const url = String(input);

        if (
          url.includes(
            "task=searchOrzeczenia"
          )
        ) {
          return json({
            data: [{
              data: [{
                id: "quote-2",
                sygnatura_sprawy:
                  "III CZP 25/11"
              }]
            }]
          });
        }

        return fullText(
          "III CZP 25/11"
        );
      }
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verifyExactQuote({
        caseClaim:
          "sygn. III CZP 25/11",
        signature:
          "III CZP 25/11",
        quote:
          "To zdanie nie występuje w oficjalnym tekście orzeczenia.",
        toolCallId:
          "case-quote-2"
      });

    expect(result).toMatchObject({
      status:
        "QUOTE_NOT_FOUND",
      reason:
        "EXACT_QUOTE_NOT_FOUND_IN_OFFICIAL_TEXT"
    });
    expect(result.quoteRecord)
      .toBeUndefined();
  });

  it("returns NOT_FOUND when only a near-match is returned", async () => {
    const fetcher = vi.fn(
      async () =>
        json({
          data: [{
            data: [{
              id: "near",
              sygnatura_sprawy:
                "II NSNc 10/24"
            }]
          }]
        })
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. I NSNc 10/24",
        signature:
          "I NSNc 10/24",
        toolCallId:
          "case-tool-2"
      });

    expect(result).toMatchObject({
      status: "NOT_FOUND",
      rejectedNearMatches: [
        "II NSNc 10/24"
      ]
    });
    expect(fetcher).toHaveBeenCalledTimes(
      1
    );
  });

  it("returns AMBIGUOUS for multiple exact records instead of choosing one", async () => {
    const fetcher = vi.fn(
      async () =>
        json({
          data: [{
            data: [
              {
                id: "1",
                sygnatura_sprawy:
                  "III CZP 42/22"
              },
              {
                id: "2",
                sygnatura_sprawy:
                  "III CZP 42/22"
              }
            ]
          }]
        })
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. III CZP 42/22",
        signature:
          "III CZP 42/22",
        toolCallId:
          "case-tool-3"
      });

    expect(result).toMatchObject({
      status: "AMBIGUOUS",
      reason:
        "MULTIPLE_EXACT_SN_RECORDS"
    });
    expect(fetcher).toHaveBeenCalledTimes(
      1
    );
  });

  it("rejects non-SN repertories before network access", async () => {
    const fetcher = vi.fn();

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. I C 100/15",
        signature:
          "I C 100/15",
        toolCallId:
          "case-tool-4"
      });

    expect(result).toMatchObject({
      status: "OUT_OF_SCOPE",
      reason:
        "INVALID_OR_NON_SN_SIGNATURE"
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("nie szuka na sn.pl sygnatur sądów powszechnych podobnych do repertoriów SN (II Cz, III Ko)", async () => {
    expect(isSupremeCourtSignature("II Cz 123/20")).toBe(false);
    expect(isSupremeCourtSignature("III Ko 5/21")).toBe(false);
    expect(isSupremeCourtSignature("III CZ 12/20")).toBe(true);
    const fetcher = vi.fn();
    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim: "sygn. II Cz 123/20",
        signature: "II Cz 123/20",
        toolCallId: "case-tool-cz"
      });
    expect(result).toMatchObject({
      status: "OUT_OF_SCOPE",
      reason: "INVALID_OR_NON_SN_SIGNATURE"
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fails closed when official full text does not contain the exact signature", async () => {
    const fetcher = vi.fn(
      async (input: string | URL) => {
        const url = String(input);
        if (
          url.includes(
            "task=searchOrzeczenia"
          )
        ) {
          return json({
            data: [{
              data: [{
                id: "bad-text",
                sygnatura_sprawy:
                  "III CZP 25/11"
              }]
            }]
          });
        }
        return fullText(
          "II CZP 25/11"
        );
      }
    );

    const result =
      await new SupremeCourtCaseVerifier(
        fetcher
      ).verify({
        claim:
          "sygn. III CZP 25/11",
        signature:
          "III CZP 25/11",
        toolCallId:
          "case-tool-5"
      });

    expect(result).toMatchObject({
      status: "OUT_OF_SCOPE",
      reason:
        "SN_FULL_TEXT_IDENTITY_MISMATCH"
    });
  });
});

// User 2026-12-03: "raz pobrany dokument z sieci używaj dalej przy kolejnych jego wywołaniach".
// The SN text downloaded once was kept only with the library switched on (off by default) and
// verify() never read it, so each later check went to sn.pl, the source most often blocked.
describe("an SN decision downloaded once", () => {
  it("is verified again from its copy, without sn.pl, also with the library off", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { configureCaseLawStore, caseLawRepository } = await import("../src/case-law-store.js");
    configureCaseLawStore(mkdtempSync(join(tmpdir(), "lex-sn-copy-")));
    try {
      expect(caseLawRepository()?.libraryEnabled()).toBe(false);
      let calls = 0;
      const online = vi.fn(async (input: string | URL) => {
        calls += 1;
        return String(input).includes("task=searchOrzeczenia")
          ? json({ data: [{ data: [{ id: "77", sygnatura_sprawy: "III CZP 7/21", data_wydania: "2021-05-07", forma_orzeczenia: "uchwała" }] }] })
          : fullText("III CZP 7/21");
      });
      const first = await new SupremeCourtCaseVerifier(online as never).verify({ signature: "III CZP 7/21", claim: "uchwała SN III CZP 7/21", toolCallId: "t1" } as never);
      expect(first.status).toBe("FOUND");
      expect(calls).toBe(2);
      const blocked = vi.fn(async () => new Response("<html>_Incapsula_Resource</html>", { status: 403 }));
      const second = await new SupremeCourtCaseVerifier(blocked as never).verify({ signature: "III CZP 7/21", claim: "uchwała SN III CZP 7/21", toolCallId: "t2" } as never);
      expect(second.status).toBe("FOUND");
      expect(blocked).not.toHaveBeenCalled();
      expect(second.record?.sourceUrl).toBe(first.record?.sourceUrl);
      expect(second.record?.evidence).toMatch(/kopia w aplikacji/u);
      // Another signature still goes to sn.pl.
      expect((await new SupremeCourtCaseVerifier(blocked as never).verify({ signature: "III CZP 8/21", claim: "uchwała SN III CZP 8/21", toolCallId: "t3" } as never)).status).not.toBe("FOUND");
    } finally {
      configureCaseLawStore(null);
    }
  });
});
