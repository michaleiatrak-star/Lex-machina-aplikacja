import { createHmac, timingSafeEqual } from "node:crypto";

import type { PrivacyKeyEntry } from "./document-service.js";

export const PORTABLE_DOCUMENT_TOKEN = /\[(PII:[A-Z_]+:\d{4})(?:~([^|\]\s]*))?(\|[A-Z]{2,4})?\]/g;

/** The suffix authenticates the token's case and document, and mapped value, independently of the requested grammatical case. */
export function portableDocumentTokens(
  caseDataKey: Buffer,
  caseId: string,
  documentId: string,
  entries: readonly PrivacyKeyEntry[]
) {
  const byToken = new Map(entries.map((entry) => [entry.token, entry]));
  function signature(token: string): string | undefined {
    const entry = byToken.get(`[${token}]`);
    if (!entry) return undefined;
    return createHmac("sha256", caseDataKey)
      .update(JSON.stringify([
        "lex-portable-document-token-v1", caseId, documentId, token,
        entry.kind, entry.value, entry.forms, entry.entity, entry.gender
      ]))
      .digest("hex")
      .slice(0, 32);
  }

  return {
    signatures(): Record<string, string> {
      return Object.fromEntries(entries.map(({ token }) => [token, signature(token.slice(1, -1))!]));
    },
    bind(text: string): string {
      return text.replace(PORTABLE_DOCUMENT_TOKEN, (original, token: string, existing: string | undefined, grammaticalCase: string | undefined) => {
        if (existing !== undefined) return original;
        const tag = signature(token);
        if (!tag) throw new Error("DOCX_ANONYMIZED_TOKEN_UNKNOWN");
        return `[${token}~${tag}${grammaticalCase ?? ""}]`;
      });
    },
    /** Only the tokens this document's key authenticates; every other token is left as it is. */
    unbindMatching(text: string): string {
      return text.replace(PORTABLE_DOCUMENT_TOKEN, (original, token: string, tag: string | undefined, grammaticalCase: string | undefined) => {
        if (tag === undefined) return original;
        const expected = signature(token);
        if (!expected || !/^[0-9a-f]{32}$/.test(tag) || !timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) return original;
        return `[${token}${grammaticalCase ?? ""}]`;
      });
    },
    unbind(text: string): string {
      return text.replace(PORTABLE_DOCUMENT_TOKEN, (_, token: string, tag: string | undefined, grammaticalCase: string | undefined) => {
        if (tag === undefined) throw new Error("FILE_DEANONYMIZATION_SCOPE_MISSING");
        const expected = signature(token);
        if (!expected || !/^[0-9a-f]{32}$/.test(tag) || !timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) {
          throw new Error("FILE_DEANONYMIZATION_SCOPE_MISMATCH");
        }
        return `[${token}${grammaticalCase ?? ""}]`;
      });
    }
  };
}

type PortableKeys = readonly {
  tokens: { unbindMatching(text: string): string };
  restore: (text: string) => { text: string; count: number };
}[];

/**
 * A text with symbols of one or more case documents (a letter written outside the app): each
 * symbol is restored with the key that authenticates it. A symbol no key authenticates, and one
 * with no suffix at all, stays in the text as it was and is reported as unresolved.
 */
export function restoreWithPortableKeys(
  keys: PortableKeys
): (text: string) => { text: string; count: number; unresolved: string[] } {
  return (input: string) => {
    // A symbol without a suffix is shielded so that no key's restorer reads it as its own.
    const untagged = new RegExp(PORTABLE_DOCUMENT_TOKEN.source, "g");
    let text = input.replace(untagged, (original, token: string, tag: string | undefined, grammaticalCase: string | undefined) =>
      tag === undefined ? `[${token}~${grammaticalCase ?? ""}]` : original
    );
    let count = 0;
    for (const key of keys) {
      const restored = key.restore(key.tokens.unbindMatching(text));
      text = restored.text;
      count += restored.count;
    }
    text = text.replace(new RegExp(PORTABLE_DOCUMENT_TOKEN.source, "g"), (original, token: string, tag: string | undefined, grammaticalCase: string | undefined) =>
      tag === "" ? `[${token}${grammaticalCase ?? ""}]` : original
    );
    const unresolved = [...new Set([...text.matchAll(new RegExp(PORTABLE_DOCUMENT_TOKEN.source, "g"))].map((match) => match[0]))];
    return { text, count, unresolved };
  };
}
