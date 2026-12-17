import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CompleteDocumentIngestor } from "../src/document-ingestion.js";
import { LocalPrivateDocumentService, type PublicDocumentIngestion } from "../src/document-service.js";
import { EncryptedPrivacyVaultStore } from "../src/privacy/vault-store.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { PERSON_CASES, type PersonEntity, type PersonMorphology } from "../src/privacy/person-morphology.js";

const CASE_ID = "case_0123456789abcdef0123456789abcdef";
const roots: string[] = [];
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

function documents() {
  const sources = new Map<string, unknown>();
  const protectedDocs = new Map<string, PublicDocumentIngestion>();
  return {
    async saveSource(args: { documentId: string; mediaType: string; source: unknown }) {
      sources.set(args.documentId, { mediaType: args.mediaType, source: args.source });
    },
    async loadSource(args: { documentId: string }) {
      return sources.get(args.documentId) as never;
    },
    async saveProtected(args: { documentId: string; ingestion: PublicDocumentIngestion }) {
      protectedDocs.set(args.documentId, structuredClone(args.ingestion));
    },
    async loadProtected(args: { documentId: string }) {
      return structuredClone(protectedDocs.get(args.documentId)) as never;
    }
  };
}

const entity = (canonical: string, status: PersonEntity["status"], gen: string): PersonEntity => ({
  canonical,
  gender: "m1",
  genderAlternatives: [],
  status,
  warnings: [],
  forms: Object.fromEntries(PERSON_CASES.map((c) => [c, { text: c === "GEN" ? gen : canonical, source: "rule", confidence: 0.8 }])) as PersonEntity["forms"]
});

describe("names stored before a morphology fix", () => {
  it("are read again once per case; a name still read as unsure stays as it was", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-person-refresh-"));
    roots.push(root);
    const key = randomBytes(32);
    const store = new EncryptedPrivacyVaultStore({ rootDir: root });
    // The reading at ingestion: the given name's genitive taken for the nominative.
    let fixed = false;
    const morphology: PersonMorphology = {
      async analyze(surfaces) {
        return surfaces.map((surface) =>
          surface.includes("Wiatrak")
            ? fixed
              ? entity("Michał Wiatrak", "ok", "Michała Wiatraka")
              : entity("Michała Wiatrak", "needs_review", "Michały Wiatraka")
            : entity(surface, "needs_review", surface)
        );
      }
    };
    const service = new LocalPrivateDocumentService(
      new CompleteDocumentIngestor({ async extract() { return { bytes: 1, pages: [] }; } }),
      { recognize: async () => [] },
      24_000,
      undefined,
      store,
      documents() as never,
      undefined,
      undefined,
      morphology
    );
    const security = { caseId: CASE_ID, caseDataKey: key, keyVersion: 1 };
    const text = "Powód Michała Wiatrak wezwał Jana Nowaka.";
    const mark = (name: string) => ({ page: 1, start: text.indexOf(name), end: text.indexOf(name) + name.length, action: "PSEUDONYMIZE" as const, kind: "PERSON" as const });
    const review = await service.review(Buffer.from(text), "text/plain", security);
    await service.finalizeReview(review.documentId, [mark("Michała Wiatrak"), mark("Jana Nowaka")], security);

    const tokenOf = async (canonicalStart: string) => {
      const vault = new PseudonymizationVault((await service.sharedKeyState(security))!.snapshot);
      const token = vault.tokenSurfaceList().find((item) => vault.entity(item.token)?.canonical.startsWith(canonicalStart))!.token;
      return { vault, token };
    };
    const before = await tokenOf("Michała");
    expect(before.vault.entity(before.token)!.canonical).toBe("Michała Wiatrak");

    fixed = true;
    expect(await service.refreshPersonForms(security)).toEqual([before.token]);
    const after = new PseudonymizationVault((await service.sharedKeyState(security))!.snapshot);
    expect(after.entity(before.token)).toMatchObject({ canonical: "Michał Wiatrak", status: "ok" });
    expect(after.restore(before.token, "GEN").text).toBe("Michała Wiatraka");
    const other = after.tokenSurfaceList().find((item) => item.token !== before.token && item.kind === "PERSON")!.token;
    expect(after.entity(other)).toMatchObject({ canonical: "Jana Nowaka", status: "needs_review" });
    // Once per case in a process.
    expect(await service.refreshPersonForms(security)).toEqual([]);
  });
});
