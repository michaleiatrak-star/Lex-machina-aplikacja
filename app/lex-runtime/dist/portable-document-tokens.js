import { createHmac, timingSafeEqual } from "node:crypto";
export const PORTABLE_DOCUMENT_TOKEN = /\[(PII:[A-Z_]+:\d{4})(?:~([^|\]\s]*))?(\|[A-Z]{2,4})?\]/g;
/** The suffix authenticates the token's case and document, and mapped value, independently of the requested grammatical case. */
export function portableDocumentTokens(caseDataKey, caseId, documentId, entries) {
    const byToken = new Map(entries.map((entry) => [entry.token, entry]));
    function signature(token) {
        const entry = byToken.get(`[${token}]`);
        if (!entry)
            return undefined;
        return createHmac("sha256", caseDataKey)
            .update(JSON.stringify([
            "lex-portable-document-token-v1", caseId, documentId, token,
            entry.kind, entry.value, entry.forms, entry.entity, entry.gender
        ]))
            .digest("hex")
            .slice(0, 32);
    }
    return {
        signatures() {
            return Object.fromEntries(entries.map(({ token }) => [token, signature(token.slice(1, -1))]));
        },
        bind(text) {
            return text.replace(PORTABLE_DOCUMENT_TOKEN, (original, token, existing, grammaticalCase) => {
                if (existing !== undefined)
                    return original;
                const tag = signature(token);
                if (!tag)
                    throw new Error("DOCX_ANONYMIZED_TOKEN_UNKNOWN");
                return `[${token}~${tag}${grammaticalCase ?? ""}]`;
            });
        },
        unbind(text) {
            return text.replace(PORTABLE_DOCUMENT_TOKEN, (_, token, tag, grammaticalCase) => {
                if (tag === undefined)
                    throw new Error("FILE_DEANONYMIZATION_SCOPE_MISSING");
                const expected = signature(token);
                if (!expected || !/^[0-9a-f]{32}$/.test(tag) || !timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) {
                    throw new Error("FILE_DEANONYMIZATION_SCOPE_MISMATCH");
                }
                return `[${token}${grammaticalCase ?? ""}]`;
            });
        }
    };
}
