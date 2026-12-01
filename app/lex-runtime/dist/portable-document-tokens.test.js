import { describe, expect, it } from "vitest";
import { deanonymizeModel } from "./deanonymize-file.js";
import { portableDocumentTokens } from "./portable-document-tokens.js";
const key = Buffer.alloc(32, 1);
const token = "[PII:CUSTOM:0001]";
const entry = { token, kind: "CUSTOM", value: "Fikcyjna wartość A", occurrences: 1 };
const source = portableDocumentTokens(key, "case_a", "doc_a", [entry]);
describe("portable document tokens", () => {
    it("keeps edited prose and a requested case without exposing the mapping", () => {
        const signed = source.bind(token);
        expect(signed).toMatch(/^\[PII:CUSTOM:0001~[0-9a-f]{32}\]$/);
        expect(signed).not.toContain(entry.value);
        expect(signed).not.toContain("case_a");
        expect(signed).not.toContain("doc_a");
        expect(source.signatures()[token]).toBe(signed.slice(signed.indexOf("~") + 1, -1));
        const edited = "Dodana treść: " + signed.replace("]", "|GEN]");
        expect(source.unbind(edited)).toBe("Dodana treść: [PII:CUSTOM:0001|GEN]");
    });
    it("rejects another case, document, meaning, and a rotated key even when placeholder IDs match", () => {
        const copied = source.bind(token);
        const others = [
            portableDocumentTokens(key, "case_b", "doc_a", [entry]),
            portableDocumentTokens(key, "case_a", "doc_b", [entry]),
            portableDocumentTokens(key, "case_a", "doc_a", [{ ...entry, value: "Fikcyjna wartość B" }]),
            portableDocumentTokens(Buffer.alloc(32, 2), "case_a", "doc_a", [entry])
        ];
        for (const other of others) {
            expect(() => other.unbind(copied)).toThrow("FILE_DEANONYMIZATION_SCOPE_MISMATCH");
        }
        expect(() => source.unbind(token)).toThrow("FILE_DEANONYMIZATION_SCOPE_MISSING");
        expect(() => source.unbind(copied + others[1].bind(token))).toThrow("FILE_DEANONYMIZATION_SCOPE_MISMATCH");
    });
    it("checks a token split by Word across two runs", () => {
        const copied = source.bind(token);
        const model = {
            kind: "document",
            blocks: [{
                    type: "paragraph",
                    runs: [
                        { text: copied.slice(0, 20), b: true, i: false, u: false },
                        { text: copied.slice(20), b: false, i: false, u: false }
                    ]
                }]
        };
        const result = deanonymizeModel(model, (text) => {
            expect(source.unbind(text)).toBe(token);
            return { text: entry.value, count: 1, unresolved: [] };
        });
        expect(result.count).toBe(1);
        expect(result.model).toMatchObject({ blocks: [{ runs: [{ text: entry.value, b: true }] }] });
    });
});
