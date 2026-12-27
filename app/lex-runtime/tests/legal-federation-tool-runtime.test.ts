import {
  describe,
  expect,
  it
} from "vitest";
import {
  FEDERATED_LEGAL_TOOL_NAMES,
  LegalFederationToolRuntime,
  annotateFederatedLegalContent
} from "../src/legal-federation-tool-runtime.js";

describe(
  "LegalFederationToolRuntime",
  () => {
    it(
      "exposes the legal federation broker and local source assessor",
      () => {
        const runtime =
          new LegalFederationToolRuntime();
        const names =
          runtime.schemas().map(
            (schema) =>
              schema.function.name
          );

        expect(names).toEqual([
          "list_federated_legal_sources",
          "search_federated_legal_sources",
          "get_federated_legal_document",
          "call_federated_legal_source",
          "assess_legal_source",
          "fetch_auxiliary_legal_source",
          "web_search",
          "federated_legal_coverage",
          "read_national_legislation"
        ]);
        // browse_page is offered only with a browser configured (model-browser.ts).
        expect(
          [...FEDERATED_LEGAL_TOOL_NAMES]
        ).toEqual([...names, "browse_page"]);

        const search =
          runtime.schemas().find(
            (schema) =>
              schema.function.name ===
              "search_federated_legal_sources"
          );
        const params =
          search?.function
            .parameters as
            Record<string, unknown>;
        const properties =
          params["properties"] as
            Record<string, unknown>;
        const source =
          properties["source"] as {
            enum?: string[];
          };
        expect(
          source.enum
        ).toEqual([
          "isap",
          "eurlex",
          "saos",
          "cbosa",
          "sn",
          "sp",
          "tk",
          "kio",
          "etpcz",
          "krs",
          "wl",
          "ceidg",
          "nbp",
          "eureka",
          "sudop",
          "uodo",
          "umowy"
        ]);
      }
    );

    it(
      "serves coverage locally so federation fallback policy works without starting an upstream process",
      async () => {
        const runtime =
          new LegalFederationToolRuntime();
        const [result] =
          await runtime.runTools([
            {
              id:
                "coverage-1",
              name:
                "federated_legal_coverage",
              input: {}
            }
          ]);
        expect(result).toBeDefined();

        const payload =
          JSON.parse(
            result!.content
          ) as {
            status: string;
            connectorPackage: string;
            sources: Array<{
              source: string;
              fallback: string;
              sourcePolicy: {
                sourceTier: string;
                provenance: string;
                verificationAuthority: string;
                verificationEligible: boolean;
                crossCheckRequired: boolean;
              };
            }>;
            policy: {
              verificationAuthority: string;
              emptySearch: string;
              privacy: string;
              sourceTierCoverage: {
                tier1: string;
                tier2A: string;
                tier2B: string;
                tier3: string;
              };
            };
          };

        expect(
          payload.status
        ).toBe("OK");
        expect(
          payload.connectorPackage
        ).toContain(
          "lex-mcp.mjs"
        );
        expect(
          payload.sources
        ).toHaveLength(17);
        expect(
          payload.sources.map(
            (source) =>
              source.source
          )
        ).toContain(
          "eureka"
        );
        expect(
          payload.sources.map(
            (source) =>
              source.source
          )
        ).toContain(
          "kio"
        );
        expect(
          payload.policy
            .verificationAuthority
        ).toBe(
          "LEX_NATIVE_ONLY"
        );
        expect(
          payload.policy
            .emptySearch
        ).toBe(
          "OUT_OF_SCOPE_UNTIL_FALLBACK_CHECKED"
        );
        expect(
          payload.policy
            .privacy
        ).toContain(
          "NO_CASE_FACTS"
        );
        expect(
          payload.policy
            .sourceTierCoverage
            .tier2B
        ).toBe(
          "SAFE_AUXILIARY_HTTPS_RETRIEVER_AND_RUNTIME_HARD_GATE_IMPLEMENTED"
        );
        expect(
          payload.policy
            .sourceTierCoverage
            .tier3
        ).toContain(
          "SAFE_AUXILIARY_HTTPS_RETRIEVER_AND_RUNTIME_HARD_GATE_IMPLEMENTED"
        );
        expect(
          payload.sources.find(
            (source) =>
              source.source ===
              "isap"
          )?.sourcePolicy
        ).toMatchObject({
          sourceTier: "R1",
          verificationAuthority:
            "LEX_NATIVE_ONLY",
          verificationEligible:
            false
        });
        expect(
          payload.sources.find(
            (source) =>
              source.source ===
              "cbosa"
          )?.sourcePolicy
        ).toMatchObject({
          sourceTier: "R2A",
          crossCheckRequired:
            true
        });
      }
    );

    it(
      "classifies auxiliary URLs locally but leaves higher-tier cross-check attestation to the session ledger",
      async () => {
        const runtime =
          new LegalFederationToolRuntime();

        const [known] =
          await runtime.runTools([
            {
              id:
                "assess-known",
              name:
                "assess_legal_source",
              input: {
                claim:
                  "art. 5 KC",
                url:
                  "https://prawo.pl/prawo/example"
              }
            }
          ]);

        expect(
          JSON.parse(
            known?.content ??
              "{}"
          )
        ).toMatchObject({
          classification:
            "KNOWN_DOMAIN",
          candidate: {
            claim:
              "art. 5 KC",
            tier:
              "R2B",
            crossCheckStatus:
              "PENDING"
          },
          assessment: {
            higherTierCrossCheckSatisfied:
              false,
            canBeSoleLegalBasis:
              false,
            canCreateVerifiedMarker:
              false
          }
        });

        const [unknown] =
          await runtime.runTools([
            {
              id:
                "assess-unknown",
              name:
                "assess_legal_source",
              input: {
                url:
                  "https://nowy-blog-prawny.example/post"
              }
            }
          ]);

        expect(
          JSON.parse(
            unknown?.content ??
              "{}"
          )
        ).toMatchObject({
          classification:
            "CONSERVATIVE_R3",
          candidate: {
            tier: "R3",
            crossCheckStatus:
              "PENDING"
          },
          assessment: {
            requiresHigherTierCrossCheck:
              true,
            canCreateVerifiedMarker:
              false
          }
        });

        const assessSchema =
          runtime.schemas().find(
            (schema) =>
              schema.function.name ===
              "assess_legal_source"
          );
        const params =
          assessSchema?.function
            .parameters as {
              properties?: Record<
                string,
                unknown
              >;
            };

        expect(
          params.properties
        ).not.toHaveProperty(
          "crossCheckStatus"
        );
        expect(
          params.properties
        ).not.toHaveProperty(
          "crossCheckUrl"
        );
      }
    );

    it(
      "fetches an R2B page through the safe auxiliary retriever without upgrading it to verified evidence",
      async () => {
        const runtime =
          new LegalFederationToolRuntime({
            async fetch(
              url: string
            ) {
              expect(url).toBe(
                "https://prawo.pl/prawo/example"
              );
              return {
                requestedUrl:
                  url,
                finalUrl:
                  url,
                contentType:
                  "text/html; charset=utf-8",
                bytes: 321,
                sha256:
                  "a".repeat(64),
                fetchedAt:
                  "2026-09-22T07:30:00.000Z",
                text:
                  "Komentarz pomocniczy do art. 5 KC.",
                publishedAt:
                  "2026-08-01",
                updatedAt:
                  "2026-09-20",
                redirectCount: 0
              };
            }
          });

        const [result] =
          await runtime.runTools([
            {
              id:
                "fetch-aux-1",
              name:
                "fetch_auxiliary_legal_source",
              input: {
                url:
                  "https://prawo.pl/prawo/example",
                claim:
                  "art. 5 KC"
              }
            }
          ]);

        expect(
          JSON.parse(
            result?.content ??
              "{}"
          )
        ).toMatchObject({
          status: "OK",
          classification:
            "KNOWN_DOMAIN",
          candidate: {
            claim:
              "art. 5 KC",
            tier: "R2B",
            crossCheckStatus:
              "PENDING",
            provenance: {
              accessMode:
                "DIRECT_LIVE",
              updatedAt:
                "2026-09-20"
            }
          },
          assessment: {
            auxiliaryOnly:
              true,
            canBeSoleLegalBasis:
              false,
            canCreateVerifiedMarker:
              false,
            higherTierCrossCheckSatisfied:
              false
          },
          retrieval: {
            sha256:
              "a".repeat(64),
            text:
              "Komentarz pomocniczy do art. 5 KC.",
            textTruncated:
              false
          }
        });
      }
    );

    it(
      "refuses to use the auxiliary retriever for known R1/R2A URLs or protected case tokens",
      async () => {
        const runtime =
          new LegalFederationToolRuntime({
            async fetch() {
              throw new Error(
                "NETWORK_SHOULD_NOT_RUN"
              );
            }
          });

        const [official] =
          await runtime.runTools([
            {
              id:
                "fetch-official",
              name:
                "fetch_auxiliary_legal_source",
              input: {
                url:
                  "https://eli.gov.pl/eli/DU/2026/1"
              }
            }
          ]);
        expect(
          JSON.parse(
            official?.content ??
              "{}"
          )
        ).toMatchObject({
          status:
            "POLICY_BLOCKED",
          error:
            "AUX_SOURCE_REQUIRES_R2B_R3"
        });

        const [protectedInput] =
          await runtime.runTools([
            {
              id:
                "fetch-protected",
              name:
                "fetch_auxiliary_legal_source",
              input: {
                url:
                  "https://prawo.pl/example",
                claim:
                  "[PII:PERSON:0001]"
              }
            }
          ]);
        expect(
          JSON.parse(
            protectedInput
              ?.content ??
              "{}"
          )
        ).toMatchObject({
          status:
            "POLICY_BLOCKED",
          error:
            "AUX_SOURCE_CASE_DATA_FORBIDDEN"
        });
      }
    );

    it(
      "annotates federated payloads with immutable Lex source policy metadata",
      () => {
        const objectPayload =
          JSON.parse(
            annotateFederatedLegalContent(
              "isap",
              JSON.stringify({
                status: "OK",
                items: [
                  {
                    id: "DU/2026/1"
                  }
                ]
              })
            )
          ) as {
            status: string;
            _lexSourcePolicy: {
              sourceTier: string;
              verificationAuthority: string;
              verificationEligible: boolean;
            };
          };

        expect(
          objectPayload.status
        ).toBe("OK");
        expect(
          objectPayload
            ._lexSourcePolicy
        ).toMatchObject({
          sourceTier: "R1",
          verificationAuthority:
            "LEX_NATIVE_ONLY",
          verificationEligible:
            false
        });

        const arrayPayload =
          JSON.parse(
            annotateFederatedLegalContent(
              "unknown-source",
              JSON.stringify([
                {
                  id: "x"
                }
              ])
            )
          ) as {
            results: unknown[];
            _lexSourcePolicy: {
              sourceTier: string;
              crossCheckRequired: boolean;
            };
          };

        expect(
          arrayPayload.results
        ).toHaveLength(1);
        expect(
          arrayPayload
            ._lexSourcePolicy
        ).toMatchObject({
          sourceTier: "R3",
          crossCheckRequired:
            true
        });
      }
    );
  }
);

describe("personal data never leaves for an external source", () => {
  it("refuses a PESEL in the arguments as a policy block the model must correct", async () => {
    const runtime = new LegalFederationToolRuntime();
    const events: Parameters<LegalFederationToolRuntime["runTools"]>[1] = [];
    const [result] = await runtime.runTools(
      [{ id: "s-1", name: "search_federated_legal_sources", input: { source: "saos", query: "pozwany 44051401359 zadośćuczynienie" } }],
      events
    );
    const payload = JSON.parse(result!.content) as { status: string; error: string; instruction: string };
    expect(payload.status).toBe("POLICY_BLOCKED");
    expect(payload.error).toBe("FEDERATED_PERSONAL_DATA_FORBIDDEN:PESEL");
    expect(payload.instruction).toContain("Zadaj zapytanie ogólne");
    expect(events.at(-1)).toMatchObject({ decision: "BLOCK", outcome: "POLICY_BLOCKED" });
  });
});

describe("portions of long documents", () => {
  it("says which characters the model saw and where the rest starts", async () => {
    const { portionNote, annotateFederatedLegalContent } = await import("../src/legal-federation-tool-runtime.js");
    const middle = { status: "FOUND", result: { tresc: "x".repeat(20_000), tresc_offset: 20_000, tresc_dlugosc: 65_000 } };
    expect(portionNote(middle)).toBe(
      "Treść porcjowana: znaki 20000–40000 z 65000. Znaków 0–20000 nie ma w tej porcji. Brakuje znaków 40000–65000: dobierz je wywołaniem get_federated_legal_document z offset=40000 (albo isap_tekst z artykul/szukaj). Nie cytuj ani nie streszczaj fragmentów, których nie widziałeś."
    );
    expect(portionNote({ result: { tresc: "krótki", tresc_offset: 0, tresc_dlugosc: 6 } })).toBeNull();
    expect(JSON.parse(annotateFederatedLegalContent("isap", JSON.stringify(middle)))._lexPorcja).toContain("offset=40000");
  });
});

describe("a ruling served in portions is passed on by offset and kept whole", () => {
  const whole = Array.from({ length: 4_500 }, (_, index) => `zdanie-${index}`).join(" ");
  const serve = (offset: number) => JSON.stringify({
    status: "FOUND",
    result: { sygnatura: "IX AGa 999/21", docId: "doc-1", tresc: whole.slice(offset, offset + 20_000), tresc_offset: offset, tresc_dlugosc: whole.length }
  });

  it("sends the offset to the court portals and fetches the rest only once", async () => {
    const runtime = new LegalFederationToolRuntime();
    const asked: number[] = [];
    (runtime as unknown as { client: unknown }).client = {
      installed: () => ["sp"],
      call: async (tool: string, args: { offset?: number }) => {
        expect(tool).toBe("sp_pobierz");
        asked.push(args.offset ?? 0);
        return serve(args.offset ?? 0);
      }
    };
    const read = async (input: Record<string, unknown>) =>
      JSON.parse((await runtime.runTools([{ id: "s", name: "get_federated_legal_document", input: { source: "sp", documentId: "doc-1", ...input } }], []))[0]!.content) as Record<string, any>;
    const first = await read({});
    expect(first.result.tresc_offset).toBe(0);
    expect(first._lexCalosc).toContain('signature="IX AGa 999/21"');
    expect(asked).toEqual([0, 20_000, 40_000]);
    const second = await read({ offset: 20_000 });
    expect(second.result.tresc_offset).toBe(20_000);
    expect(second.result.tresc).not.toBe(first.result.tresc);
    expect(asked).toEqual([0, 20_000, 40_000, 20_000]);
    const { caseTextSelection } = await import("../src/case-law-texts.js");
    const found = caseTextSelection("IX AGa 999/21", { find: ["zdanie-4321"] })!;
    expect(found).toContain("zdanie-4321");
    expect(found).toContain("doc-1");
    expect(found.length).toBeLessThan(6_000);
  });

  it("keeps nothing when a portion is missing: a partial text is never passed off as the ruling", async () => {
    const { keepWholeRuling } = await import("../src/legal-federation-tool-runtime.js");
    const other = serve(0).replaceAll("999/21", "998/21");
    expect(await keepWholeRuling("sp", other, async () => JSON.stringify({ status: "ERROR" }))).toBeNull();
    const { heldDocument } = await import("../src/case-law-texts.js");
    expect(heldDocument("IX AGa 998/21")).toBeNull();
  });
});

describe("search and get keys reach the native tool that takes them", () => {
  it("routes identifiers to lookups and phrases to search", async () => {
    const { NATIVE_SEARCH, NATIVE_GET } = await import("../src/legal-federation-tool-runtime.js");
    // Live 2026-10-14: an act's CELEX went to eurlex_tsue as a phrase (NOT_FOUND "[object Object]").
    expect(NATIVE_SEARCH.eurlex({ query: "32016R0679" })).toEqual({ tool: "eurlex_lookup", args: { celex: "32016R0679" } });
    expect(NATIVE_SEARCH.eurlex({ query: "C-131/12" }).args).toMatchObject({ sygnatura: "C-131/12" });
    expect(NATIVE_SEARCH.eurlex({ query: "ECLI:EU:C:2014:317" }).args).toMatchObject({ ecli: "ECLI:EU:C:2014:317" });
    expect(NATIVE_SEARCH.eurlex({ query: "62012CJ0131" }).args).toMatchObject({ celex: "62012CJ0131" });
    expect(NATIVE_SEARCH.eurlex({ query: "ochrona danych" }).args).toMatchObject({ fraza: "ochrona danych" });
    // A journal citation is an ELI read, not a title search (NOT_FOUND before).
    expect(NATIVE_SEARCH.isap({ query: "Dz.U. 1964 nr 16 poz. 93" }).args).toEqual({ eli: "DU/1964/93" });
    expect(NATIVE_SEARCH.isap({ query: "Dz. U. z 2023 r. poz. 1610" }).args).toEqual({ eli: "DU/2023/1610" });
    expect(NATIVE_SEARCH.isap({ query: "M.P. 2020 poz. 12" }).args).toEqual({ eli: "MP/2020/12" });
    expect(NATIVE_SEARCH.isap({ query: "kodeks cywilny" }).args).toEqual({ query: "kodeks cywilny" });
    // A case number in SAOS is checked as a signature (as a phrase it matched unrelated rulings).
    expect(NATIVE_SEARCH.saos({ query: "II PK 291/09" }).args).toMatchObject({ sygnatura: "II PK 291/09" });
    expect(NATIVE_SEARCH.saos({ query: "przedawnienie roszczeń" }).args).toMatchObject({ fraza: "przedawnienie roszczeń" });
    // kio_pobierz takes only the numeric id; a signature is checked (input validation error before).
    expect(NATIVE_GET.kio("KIO 1000/23")).toEqual({ tool: "kio_sprawdz_sygnature", args: { sygnatura: "KIO 1000/23" } });
    expect(NATIVE_GET.kio("12345")).toEqual({ tool: "kio_pobierz", args: { id: "12345" } });
  });
});

describe("Centralny Rejestr Umów: zapytanie federacyjne", () => {
  it("NIP i REGON szukają strony umowy, reszta przedmiotu", async () => {
    const { NATIVE_SEARCH, NATIVE_GET } = await import("../src/legal-federation-tool-runtime.js");
    expect(NATIVE_SEARCH.umowy({ query: "896-000-54-08" } as never)).toMatchObject({ tool: "umowy_szukaj", args: { nip: "8960005408", rola: "dowolna" } });
    expect(NATIVE_SEARCH.umowy({ query: "000001301" } as never)).toMatchObject({ tool: "umowy_szukaj", args: { regon: "000001301" } });
    expect(NATIVE_SEARCH.umowy({ query: "sprzątanie biur" } as never)).toMatchObject({ tool: "umowy_szukaj", args: { fraza: "sprzątanie biur" } });
    expect(NATIVE_GET.umowy("a1b2c3d4-0000-4000-8000-000000000001")).toEqual({ tool: "umowy_pobierz", args: { id: "a1b2c3d4-0000-4000-8000-000000000001" } });
  });
});
