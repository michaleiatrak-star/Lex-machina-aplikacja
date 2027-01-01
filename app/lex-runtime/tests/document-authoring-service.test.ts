import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  describe,
  expect,
  it
} from "vitest";
import {
  PseudonymizationVault
} from "../src/privacy/pseudonymizer.js";
import {
  EncryptedPrivacyVaultStore
} from "../src/privacy/vault-store.js";
import {
  SecureCaseArtifactStore
} from "../src/case-artifact-store.js";
import {
  DocumentGenerationStateStore
} from "../src/document-generation-state.js";
import {
  ExportGateBlockedError,
  LocalDocumentAuthoringService
} from "../src/document-authoring-service.js";

const roots:
  string[] = [];

function validationContext(
  documentId: string
) {
  return {
    schemaVersion: 1 as const,
    sourceSessionId:
      "session_authoring_test",
    primarySkill:
      "dr-02-prawo-cywilne-rodzinne-gospodarcze",
    provider:
      "openai" as const,
    model: "test",
    usedDocumentContext:
      true,
    verificationRecords: [],
    auditEvents: [
      {
        sequence: 1,
        timestamp:
          "2026-09-16T10:00:00.000Z",
        type:
          "session_started" as const,
        target:
          "session_authoring_test",
        status: "OK" as const
      },
      {
        sequence: 2,
        timestamp:
          "2026-09-16T10:00:01.000Z",
        type:
          "skill_read" as const,
        target:
          "prawny-router-v3",
        status: "OK" as const
      },
      {
        sequence: 3,
        timestamp:
          "2026-09-16T10:00:02.000Z",
        type:
          "skill_read" as const,
        target:
          "prawo-polskie-v2",
        status: "OK" as const
      },
      {
        sequence: 4,
        timestamp:
          "2026-09-16T10:00:03.000Z",
        type:
          "route" as const,
        target:
          "dr-02-prawo-cywilne-rodzinne-gospodarcze",
        status: "OK" as const
      },
      {
        sequence: 5,
        timestamp:
          "2026-09-16T10:00:04.000Z",
        type:
          "resource_read" as const,
        target:
          "local-document:" +
          documentId,
        status: "OK" as const
      },
      {
        sequence: 6,
        timestamp:
          "2026-09-16T10:00:05.000Z",
        type:
          "provider_start" as const,
        target: "openai",
        status: "OK" as const
      },
      {
        sequence: 7,
        timestamp:
          "2026-09-16T10:00:06.000Z",
        type:
          "provider_end" as const,
        target: "openai",
        status: "OK" as const
      },
      {
        sequence: 8,
        timestamp:
          "2026-09-16T10:00:07.000Z",
        type:
          "session_closed" as const,
        target:
          "session_authoring_test",
        status: "OK" as const
      }
    ]
  };
}

afterEach(() => {
  while (
    roots.length
  ) {
    fs.rmSync(
      roots.pop()!,
      {
        recursive: true,
        force: true
      }
    );
  }
});

function fixture() {
  const root =
    fs.mkdtempSync(
      path.join(
        os.tmpdir(),
        "lex-authoring-"
      )
    );
  roots.push(root);
  const caseId =
    "case_0123456789abcdef0123456789abcdef";
  const userId =
    "user_0123456789abcdef0123456789abcdef";
  const documentId =
    "doc_0123456789abcdef01234567";
  const caseDataKey =
    Buffer.alloc(
      32,
      7
    );
  fs.mkdirSync(
    path.join(
      root,
      "cases",
      caseId
    ),
    {
      recursive: true
    }
  );
  fs.writeFileSync(
    path.join(
      root,
      "cases",
      caseId,
      "case.json"
    ),
    JSON.stringify({
      caseId,
      caseKind:
        "MATTER",
      createdByUserId:
        userId,
      createdAt:
        "2026-09-16T10:00:00.000Z",
      updatedAt:
        "2026-09-16T10:00:00.000Z",
      keyVersion: 1
    })
  );
  const vaultStore =
    new EncryptedPrivacyVaultStore({
      rootDir: root
    });
  const artifacts =
    new SecureCaseArtifactStore({
      rootDir: root
    });
  const states =
    new DocumentGenerationStateStore({
      rootDir: root
    });
  const service =
    new LocalDocumentAuthoringService(
      vaultStore,
      artifacts,
      states
    );
  return {
    root,
    caseId,
    userId,
    documentId,
    caseDataKey,
    vaultStore,
    artifacts,
    states,
    service
  };
}

describe("document authoring lifecycle", () => {
  for (
    const format
    of ["docx", "odt"] as const
  ) {
    it(`persists tokenized ${format}, resolves after restart and creates clear final artifact`, async () => {
      const current =
        fixture();
      const vault =
        new PseudonymizationVault();
      vault.getOrCreate(
        "PERSON",
        "Jan Kowalski"
      );
      const generation =
        await current
          .vaultStore
          .saveDocumentVault({
            caseId:
              current.caseId,
            documentId:
              current.documentId,
            vault,
            caseDataKey:
              current.caseDataKey,
            keyVersion: 1
          });
      expect(generation)
        .toBe(1);

      const aliases =
        await current
          .service
          .aliasManifest({
            caseId:
              current.caseId,
            sourceDocumentIds: [
              current
                .documentId
            ],
            caseDataKey:
              current
                .caseDataKey,
            keyVersion: 1
          });
      expect(
        aliases.entries[0]
          ?.alias
      ).toBe(
        "[LMPII:D01:PERSON:0001]"
      );

      const tokenized =
        await current
          .service
          .createTokenized({
            caseId:
              current.caseId,
            createdByUserId:
              current.userId,
            format,
            sourceDocumentIds: [
              current
                .documentId
            ],
            caseDataKey:
              current
                .caseDataKey,
            keyVersion: 1,
            validationContext:
              validationContext(
                current.documentId
              ),
            ast: {
              schemaVersion:
                "1",
              documentType:
                "letter",
              locale: "pl-PL",
              styleProfile:
                "lex-classic-clean-v1",
              blocks: [{
                type:
                  "paragraph",
                content: [
                  {
                    type:
                      "text",
                    text:
                      "Klient: "
                  },
                  {
                    type:
                      "pii_ref",
                    alias:
                      "[LMPII:D01:PERSON:0001]"
                  }
                ]
              }, {
                // A verification marker left in the AST never reaches the file.
                type:
                  "paragraph",
                content: [{
                  type: "text",
                  text: "Strony ustalają, co następuje ✅ [VER: https://eli.gov.pl/, 2026-09-16]."
                }]
              }]
            }
          });

      expect(
        tokenized.artifact
          .sensitivity
      ).toBe(
        "PROTECTED"
      );
      expect(tokenized.text).toContain("Strony ustalają, co następuje.");
      expect(tokenized.text).not.toContain("[VER");
      expect(
        tokenized.text
      ).toContain(
        "[LMPII:D01:PERSON:0001]"
      );
      expect(
        tokenized
          .deanonymizationKeyBound
      ).toBe(true);

      const restartedState =
        new DocumentGenerationStateStore({
          rootDir:
            current.root
        });
      const target =
        await restartedState
          .resolve(
            current.caseId,
            tokenized
              .artifact
              .artifactId
          );
      expect(target)
        .toMatchObject({
          state:
            "TOKENIZED_VALIDATED",
          vaultGeneration: 1,
          caseKeyVersion: 1,
          artifactFormat:
            format,
          deanonymizationKeyBinding:
            expect.stringMatching(
              /^[a-f0-9]{64}$/
            )
        });

      const restartedService =
        new LocalDocumentAuthoringService(
          new EncryptedPrivacyVaultStore({
            rootDir:
              current.root
          }),
          new SecureCaseArtifactStore({
            rootDir:
              current.root
          }),
          restartedState
        );
      const final =
        await restartedService
          .deanonymizeConsumed({
            target: target!,
            createdByUserId:
              current.userId,
            caseDataKey:
              current
                .caseDataKey,
            keyVersion: 1
          });

      expect(
        final.artifact
          .sensitivity
      ).toBe(
        "CLEAR_PII"
      );
      expect(
        final.text
      ).toContain(
        "Jan Kowalski"
      );
      expect(
        final.text
      ).not.toContain(
        "LMPII"
      );
      expect(final.text).not.toContain("[VER");
      expect(
        final
          .deanonymizationBasis
      ).toBe(
        "PRIVACY_VAULT_KEY"
      );
      expect(
        final
          .keyBindingVerified
      ).toBe(true);
      expect(
        final.replacements
      ).toBeGreaterThan(0);
      expect(
        await restartedState
          .resolve(
            current.caseId,
            tokenized
              .artifact
              .artifactId
          )
      ).toBeNull();

      current
        .caseDataKey
        .fill(0);
    });
  }

  it("fails closed when the tokenized generation state is rebound to a different deanonymization key", async () => {
    const current =
      fixture();
    const vault =
      new PseudonymizationVault();
    vault.getOrCreate(
      "PERSON",
      "Anna Nowak"
    );
    await current
      .vaultStore
      .saveDocumentVault({
        caseId:
          current.caseId,
        documentId:
          current.documentId,
        vault,
        caseDataKey:
          current.caseDataKey,
        keyVersion: 1
      });

    const tokenized =
      await current
        .service
        .createTokenized({
          caseId:
            current.caseId,
          createdByUserId:
            current.userId,
          format: "docx",
          sourceDocumentIds: [
            current.documentId
          ],
          caseDataKey:
            current.caseDataKey,
          keyVersion: 1,
          validationContext:
            validationContext(
              current.documentId
            ),
          ast: {
            schemaVersion:
              "1",
            documentType:
              "letter",
            locale: "pl-PL",
            styleProfile:
              "lex-classic-clean-v1",
            blocks: [{
              type:
                "paragraph",
              content: [{
                type:
                  "pii_ref",
                alias:
                  "[LMPII:D01:PERSON:0001]"
              }]
            }]
          }
        });

    const target =
      await current.states
        .resolve(
          current.caseId,
          tokenized.artifact
            .artifactId
        );
    expect(target)
      .not.toBeNull();

    await expect(
      current.service
        .deanonymizeConsumed({
          target: {
            ...target!,
            deanonymizationKeyBinding:
              "f".repeat(64)
          },
          createdByUserId:
            current.userId,
          caseDataKey:
            current.caseDataKey,
          keyVersion: 1
        })
    ).rejects.toThrow(
      "GENERATION_DEANONYMIZATION_KEY_CHANGED"
    );

    current
      .caseDataKey
      .fill(0);
  });
});

describe("ready document with an unverified provision", () => {
  const ast = {
    schemaVersion: "1",
    documentType: "letter",
    locale: "pl-PL",
    styleProfile: "lex-classic-clean-v1",
    blocks: [{
      type: "paragraph",
      content: [{ type: "text", text: "Podstawą roszczenia jest art. 5 KC ⚠️ [NIEWERYFIKOWANE]." }]
    }]
  };

  it("names the blocking provisions and saves a draft only on the user's decision", async () => {
    const current = fixture();
    const args = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      ast,
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId)
    };
    const blocked = await current.service.createReady(args).catch((error: unknown) => error);
    expect(blocked).toBeInstanceOf(ExportGateBlockedError);
    expect(blocked).toMatchObject({
      reasons: ["UNVERIFIED_REFERENCE_REQUIRES_HUMAN_DECISION"],
      draftAvailable: true,
      references: [expect.objectContaining({ claim: "art. 5 KC", status: "UNVERIFIED_MARKED" })]
    });

    const draft = await current.service.createReady({ ...args, acceptUnverified: true });
    expect(draft.text).toContain("PROJEKT – NIE SKŁADAĆ BEZ WERYFIKACJI. Powołania niezweryfikowane w źródle: art. 5 KC.");
    expect(draft.text).toContain("Podstawą roszczenia jest art. 5 KC.");
    expect(draft.text).not.toContain("NIEWERYFIKOWANE]");
  });

  it("names the rates and sums without a source in the heading of the draft", async () => {
    const current = fixture();
    const args = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      ast: { ...ast, blocks: [{ type: "paragraph", content: [{ type: "text", text: "Odsetki według stopy 15,75% ⚠️ [NIEWERYFIKOWANE] wynoszą 46,60 zł ⚠️ [NIEWERYFIKOWANE]." }] }] },
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId)
    };
    await expect(current.service.createReady(args)).rejects.toBeInstanceOf(ExportGateBlockedError);
    const draft = await current.service.createReady({ ...args, acceptUnverified: true });
    expect(draft.text).toContain("Liczby bez potwierdzonego źródła: 15,75%; 46,60 zł.");
  });

  it("a provision without a marker or a record does not hold a draft the user accepted; an unknown judgment does", async () => {
    const current = fixture();
    const args = (text: string) => ({
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      ast: { ...ast, blocks: [{ type: "paragraph", content: [{ type: "text", text }] }] },
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId)
    });
    const bare = args("Podstawą roszczenia jest art. 5 KC.");
    await expect(current.service.createReady(bare)).rejects.toBeInstanceOf(ExportGateBlockedError);
    const draft = await current.service.createReady({ ...bare, acceptUnverified: true });
    expect(draft.text).toContain("Powołania niezweryfikowane w źródle: art. 5 KC.");
    expect(draft.text).not.toContain("NIEWERYFIKOWANE]");
    const judgment = args("Podstawą jest art. 5 KC i wyrok SN z 13 lutego 2026 r., sygn. akt II CSK 101/25.");
    await expect(current.service.createReady({ ...judgment, acceptUnverified: true })).rejects.toBeInstanceOf(ExportGateBlockedError);
  });

  it("a stored pleading's VER marker of another day and channel does not hold a verified provision, and does not stand for a missing record (X P 19/26)", async () => {
    const current = fixture();
    const record = { claim: "art. 5 KC", kind: "statute" as const, status: "VERIFIED" as const, sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.html", sourceTier: "R1" as const, fetchedAt: "2026-12-22T00:00:00Z", toolCallId: "fetch-today" };
    const args = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      ast: { ...ast, blocks: [{ type: "paragraph", content: [{ type: "text", text: "Podstawą roszczenia jest art. 5 KC ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=3, 2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)]." }] }] },
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: { ...validationContext(current.documentId), verificationRecords: [record] }
    };
    // Verified in this session: an old marker beside it makes the provision no less verified, no draft heading.
    const ready = await current.service.createReady(args);
    expect(ready.text).toContain("Podstawą roszczenia jest art. 5 KC");
    expect(ready.text).not.toContain("PROJEKT – NIE SKŁADAĆ");
    expect(ready.text).not.toContain("[VER:");
    // The same old marker with no record of the provision still holds the file.
    const unbacked = { ...args, validationContext: { ...args.validationContext, verificationRecords: [{ ...record, claim: "art. 6 KC" }] } };
    await expect(current.service.createReady(unbacked)).rejects.toBeInstanceOf(ExportGateBlockedError);
  });

  it("a signature from the case's materials written without its marker is a draft, not a block", async () => {
    const current = fixture();
    const args = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      ast: { ...ast, blocks: [{ type: "paragraph", content: [{ type: "text", text: "Sąd uniewinnił skarżącego wyrokiem z 13 lutego 2026 r., sygn. akt II W 101/25." }] }] },
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: { ...validationContext(current.documentId), caseReferences: ["II W 101/25"] }
    };
    const blocked = await current.service.createReady(args).catch((error: unknown) => error);
    expect(blocked).toMatchObject({ reasons: ["UNVERIFIED_REFERENCE_REQUIRES_HUMAN_DECISION"], draftAvailable: true });
    const draft = await current.service.createReady({ ...args, acceptUnverified: true });
    expect(draft.text).toContain("PROJEKT – NIE SKŁADAĆ BEZ WERYFIKACJI.");
    expect(draft.text).toContain("sygn. akt II W 101/25.");
    // The heading names unverified sources only, not the case's own signature.
    expect(draft.text).not.toMatch(/niezweryfikowane w źródle: [^\n]*VIII W 633\/25/u);
    // Without the case's materials naming it, the same signature still blocks outright.
    const unknown = await current.service.createReady({ ...args, validationContext: validationContext(current.documentId) }).catch((error: unknown) => error);
    expect(unknown).toMatchObject({ draftAvailable: false });
  });

  it("keeps the user's decision from the tokenized draft to the final file", async () => {
    const current = fixture();
    const vault = new PseudonymizationVault();
    vault.getOrCreate("PERSON", "Jan Kowalski");
    await current.vaultStore.saveDocumentVault({
      caseId: current.caseId,
      documentId: current.documentId,
      vault,
      caseDataKey: current.caseDataKey,
      keyVersion: 1
    });
    const common = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      sourceDocumentIds: [current.documentId],
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId),
      ast: {
        ...ast,
        blocks: [{
          type: "paragraph",
          content: [
            { type: "text", text: "Wzywam " },
            { type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]" },
            { type: "text", text: " na podstawie art. 5 KC ⚠️ [NIEWERYFIKOWANE]." }
          ]
        }]
      }
    };
    const finalize = async (tokenizedId: string) => {
      const target = await current.states.resolve(current.caseId, tokenizedId);
      return current.service.deanonymizeConsumed({
        target: target!,
        createdByUserId: current.userId,
        caseDataKey: current.caseDataKey,
        keyVersion: 1
      });
    };

    const plain = await current.service.createTokenized(common);
    const refused = await finalize(plain.artifact.artifactId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ExportGateBlockedError);
    expect(refused).toMatchObject({ draftAvailable: true, references: [expect.objectContaining({ claim: "art. 5 KC" })] });

    const accepted = await current.service.createTokenized({ ...common, acceptUnverified: true });
    const final = await finalize(accepted.artifact.artifactId);
    expect(final.text).toContain("Powołania niezweryfikowane w źródle: art. 5 KC.");
    expect(final.text).toContain("Jan Kowalski");
    expect(final.text).not.toContain("NIEWERYFIKOWANE]");
  });

  it("runs HYBRID-VAL before the tokenized .docx: open fields and an undecided court stay in the file as warnings", async () => {
    const current = fixture();
    const vault = new PseudonymizationVault();
    vault.getOrCreate("PERSON", "Jan Kowalski");
    await current.vaultStore.saveDocumentVault({
      caseId: current.caseId,
      documentId: current.documentId,
      vault,
      caseDataKey: current.caseDataKey,
      keyVersion: 1
    });
    const common = {
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx" as const,
      sourceDocumentIds: [current.documentId],
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId)
    };
    const paragraph = (text: string) => ({
      ...ast,
      blocks: [{ type: "paragraph", content: [{ type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]" }, { type: "text", text }] }]
    });
    // Fields to fill in stay in the file and are named to the user: no refusal.
    const open = await current.service.createTokenized({ ...common, ast: paragraph(" wzywa do zapłaty [UZUPEŁNIJ: kwota].") });
    expect(open.text).toContain("[UZUPEŁNIJ: kwota]");
    expect(open.warnings.join(" ")).toContain("[UZUPEŁNIJ: kwota]");
    // A first letter whose court the application could not decide: the file keeps the field, the user is told.
    const court = await current.service.createTokenized({
      ...common,
      ast: paragraph(" — pozew do [Sąd do ustalenia: SR Katowice-Wschód albo SR Katowice-Zachód, brak numeru budynku w ewidencji].")
    });
    expect(court.text).toContain("[Sąd do ustalenia:");
    expect(court.warnings.join(" ")).toMatch(/sąd nie jest ustalony/u);
    // The privacy tokens are what this file is for: not a HYBRID-VAL failure.
    const ok = await current.service.createTokenized({ ...common, ast: paragraph(" wzywa do zapłaty 100 zł.") });
    expect(ok.aliasesUsed).toContain("[LMPII:D01:PERSON:0001]");
  });

  it("accepts a privacy symbol written only in a grammatical case and restores it in the final file", async () => {
    const current = fixture();
    const vault = new PseudonymizationVault();
    vault.getOrCreate("PERSON", "Jan Kowalski");
    await current.vaultStore.saveDocumentVault({
      caseId: current.caseId,
      documentId: current.documentId,
      vault,
      caseDataKey: current.caseDataKey,
      keyVersion: 1
    });
    // "w imieniu spółki X", "przez Y": the file holds "[LMPII:D01:PERSON:0001|GEN]", never the bare symbol.
    const tokenized = await current.service.createTokenized({
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx",
      sourceDocumentIds: [current.documentId],
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId),
      ast: {
        ...ast,
        blocks: [{
          type: "paragraph",
          content: [
            { type: "text", text: "Wezwanie wystosowano w imieniu " },
            { type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]", case: "GEN" },
            { type: "text", text: "." }
          ]
        }]
      }
    });
    expect(tokenized.aliasesUsed).toEqual(["[LMPII:D01:PERSON:0001]"]);
    const target = await current.states.resolve(current.caseId, tokenized.artifact.artifactId);
    const final = await current.service.deanonymizeConsumed({
      target: target!,
      createdByUserId: current.userId,
      caseDataKey: current.caseDataKey,
      keyVersion: 1
    });
    expect(final.text).toContain("Kowalsk");
    expect(final.text).not.toContain("LMPII");
  });
});


describe("plik z odpowiedzi-pisma, mechanicznie (answer-document.ts)", () => {
  it("odpowiedź z pismem staje się gotowym .docx w stylu kancelarii, przez HYBRID-VAL i bramkę eksportu", async () => {
    const { answerLetterMarkup } = await import("../src/answer-document.js");
    const { letterMarkupAst } = await import("../src/letter-markup.js");
    const answer = [
      "Przygotowałem wersję dokumentu na podstawie poprzedniego wyniku.",
      "",
      "**ODPOWIEDŹ NA WEZWANIE DO ZAPŁATY**",
      "",
      "Jan Kowalski  ",
      "ul. Polna 1, 00-001 Warszawa",
      "",
      "Do:  ",
      "Kancelaria Przykładowa  ",
      "ul. Leśna 2, 00-002 Warszawa",
      "",
      "W odpowiedzi na pismo z 3 grudnia 2024 r. kwestionuję roszczenie co do zasady i wysokości.",
      "",
      "Wzywam zatem do:",
      "",
      "1. wycofania żądania zapłaty 60 000 zł;",
      "2. przedstawienia wyliczenia tej kwoty.",
      "",
      "Jan Kowalski",
      "",
      "### Status dokumentu",
      "",
      "- Nie dodano nowych wątków.",
      "",
      "⚖️ Ważna informacja: Niniejsza analiza ma charakter wyłącznie informacyjny."
    ].join("\n");
    const current = fixture();
    const ready = await current.service.createReady({
      caseId: current.caseId,
      createdByUserId: current.userId,
      format: "docx",
      ast: letterMarkupAst(answerLetterMarkup(answer)!, { documentType: "letter", styleProfile: "lex-office-tnr-v1" }),
      caseDataKey: current.caseDataKey,
      keyVersion: 1,
      validationContext: validationContext(current.documentId),
      filename: "LexMachina-pismo.docx"
    });
    expect(ready.format).toBe("docx");
    expect(ready.artifact.filename).toBe("LexMachina-pismo.docx");
    expect(ready.text).toContain("ODPOWIEDŹ NA WEZWANIE DO ZAPŁATY");
    expect(ready.text).toContain("Kancelaria Przykładowa");
    expect(ready.text).toContain("wycofania żądania zapłaty 60 000 zł;");
    expect(ready.text).not.toMatch(/Przygotowałem|Status dokumentu|Ważna informacja/u);
  });
});
