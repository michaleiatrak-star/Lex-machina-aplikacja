import { describe, expect, it } from "vitest";

import { portableDocumentTokens, restoreWithPortableKeys } from "../src/portable-document-tokens.js";
import type { PrivacyKeyEntry } from "../src/document-service.js";

const key = Buffer.alloc(32, 7);
const CASE = "case_" + "a".repeat(32);
const entry = (token: string, value: string) => ({ token, kind: "PERSON", value } as unknown as PrivacyKeyEntry);
const docs = {
  doc_a: [entry("[PII:PERSON:0001]", "Jan Kowalski")],
  doc_b: [entry("[PII:PERSON:0001]", "Anna Nowak"), entry("[PII:ADDRESS:0002]", "ul. Polna 1")]
} as const;
const tokens = (id: keyof typeof docs) => portableDocumentTokens(key, CASE, id, docs[id]);
// A vault: [PII:X:NNNN] or [PII:X:NNNN|CASE] of one document.
const restore = (id: string, text: string) => {
  let count = 0;
  const values = docs[id as keyof typeof docs];
  const out = text.replace(/\[(PII:[A-Z_]+:\d{4})(?:\|[A-Z]{2,4})?\]/g, (original, token: string) => {
    const hit = values.find((item) => item.token === `[${token}]`);
    if (!hit) return original;
    count += 1;
    return hit.value;
  });
  return { text: out, count };
};
const keys = (...ids: (keyof typeof docs)[]) => ids.map((documentId) => ({ tokens: tokens(documentId), restore: (text: string) => restore(documentId, text) }));

describe("restoreWithPortableKeys (a letter written outside the app)", () => {
  it("restores each symbol with the document key that authenticates it, also with the same number in two documents", () => {
    const text = tokens("doc_a").bind("Powód [PII:PERSON:0001|NOM]") + " i " + tokens("doc_b").bind("pozwana [PII:PERSON:0001|NOM], [PII:ADDRESS:0002|LOC]");
    const result = restoreWithPortableKeys(keys("doc_b", "doc_a"))(text);
    expect(result.text).toBe("Powód Jan Kowalski i pozwana Anna Nowak, ul. Polna 1");
    expect(result.count).toBe(3);
    expect(result.unresolved).toEqual([]);
  });

  it("keeps a damaged or unsuffixed symbol unchanged and reports it instead of rejecting the file", () => {
    const good = tokens("doc_a").bind("[PII:PERSON:0001|GEN]");
    const damaged = good.replace(/~([0-9a-f])/, (_, digit: string) => "~" + (digit === "0" ? "1" : "0"));
    const result = restoreWithPortableKeys(keys("doc_a", "doc_b"))(`${good} ${damaged} [PII:PERSON:0001|NOM]`);
    expect(result.text).toBe(`Jan Kowalski ${damaged} [PII:PERSON:0001|NOM]`);
    expect(result.count).toBe(1);
    expect(result.unresolved).toEqual([damaged, "[PII:PERSON:0001|NOM]"]);
  });
});
