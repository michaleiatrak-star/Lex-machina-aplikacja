import type {
  SecureCaseDocumentStore
} from "./case-document-store.js";

export type CaseKnowledgeHit = {
  caseId: string;
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  score: number;
  text: string;
};

export type CaseKnowledgeSearchOptions = {
  maxDocuments?: number;
  maxChunks?: number;
  maxQueryChars?: number;
};

const STOP_WORDS =
  new Set([
    "oraz",
    "jest",
    "dla",
    "nie",
    "się",
    "sie",
    "czy",
    "jak",
    "lub",
    "ale",
    "przez",
    "przy",
    "nad",
    "pod",
    "bez",
    "ten",
    "ta",
    "to",
    "te",
    "tych",
    "tym",
    "który",
    "ktory",
    "która",
    "ktora",
    "które",
    "ktore",
    "został",
    "zostal",
    "została",
    "zostala",
    "oraz",
    "wraz",
    "jako",
    "jego",
    "jej",
    "ich"
  ]);

function normalizedText(
  value: string
): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function terms(
  value: string
): string[] {
  return (
    normalizedText(value)
      .match(/[\p{L}\p{N}]+/gu) ??
    []
  ).filter(
    (term) =>
      term.length >= 3 &&
      !STOP_WORDS.has(term)
  );
}

function frequency(
  haystack: string[],
  needle: string
): number {
  let count = 0;
  for (const item of haystack) {
    if (item === needle) {
      count += 1;
    }
  }
  return count;
}

export class LocalCaseKnowledgeSearch {
  private readonly maxDocuments:
    number;
  private readonly maxChunks:
    number;
  private readonly maxQueryChars:
    number;

  constructor(
    private readonly documents:
      Pick<
        SecureCaseDocumentStore,
        | "listDocumentIds"
        | "loadProtected"
      >,
    options:
      CaseKnowledgeSearchOptions = {}
  ) {
    this.maxDocuments =
      options.maxDocuments ?? 500;
    this.maxChunks =
      options.maxChunks ?? 5_000;
    this.maxQueryChars =
      options.maxQueryChars ?? 500;
  }

  /** The case's documents: pages and chunk count (no text, no titles). */
  async listDocuments(args: {
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
    // For a model outside the computer: documents the user has not reviewed are left out.
    reviewedOnly?: boolean;
    shareableOnly?: boolean;
  }): Promise<Array<{ documentId: string; totalPages: number; chunks: number }>> {
    const documentIds = await this.documents.listDocumentIds(args.caseId);
    if (documentIds.length > this.maxDocuments) {
      throw new Error("KNOWLEDGE_DOCUMENT_LIMIT_EXCEEDED");
    }
    const result: Array<{ documentId: string; totalPages: number; chunks: number }> = [];
    for (const documentId of documentIds) {
      const document = await this.documents.loadProtected({ caseId: args.caseId, caseDataKey: args.caseDataKey, keyVersion: args.keyVersion, documentId });
      if (args.reviewedOnly && document.privacy?.reviewed === false) continue;
      if (args.shareableOnly && !(document.privacy?.reviewed === true && document.privacy.shareableMaskedText === true)) continue;
      result.push({ documentId, totalPages: document.totalPages, chunks: document.chunks.length });
    }
    return result;
  }

  async search(args: {
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
    query: string;
    limit?: number;
    // For a model outside the computer: documents the user has not reviewed are left out.
    reviewedOnly?: boolean;
    shareableOnly?: boolean;
    // Only these documents (firm know-how: the chosen files and folders, the firm's default folders).
    documentIds?: ReadonlySet<string>;
  }): Promise<
    CaseKnowledgeHit[]
  > {
    // A message with the conversation before it is longer than a search needs: its end (the
    // current question) is searched, not the whole thread refused (an HTTP 500 on a long thread).
    const whole =
      args.query.trim();
    const query =
      whole.length > this.maxQueryChars
        ? whole.slice(-this.maxQueryChars).replace(/^\S*\s+/u, "")
        : whole;
    if (
      query.length < 2
    ) {
      throw new Error(
        "INVALID_KNOWLEDGE_QUERY"
      );
    }

    const queryTerms =
      [...new Set(
        terms(query)
      )].slice(0, 32);
    if (
      queryTerms.length === 0
    ) {
      throw new Error(
        "INVALID_KNOWLEDGE_QUERY"
      );
    }

    const limit =
      args.limit ?? 8;
    if (
      !Number.isInteger(
        limit
      ) ||
      limit < 1 ||
      limit > 16
    ) {
      throw new Error(
        "INVALID_KNOWLEDGE_LIMIT"
      );
    }

    const documentIds =
      (await this.documents
        .listDocumentIds(
          args.caseId
        )).filter((documentId) => !args.documentIds || args.documentIds.has(documentId));
    if (
      documentIds.length >
        this.maxDocuments
    ) {
      throw new Error(
        "KNOWLEDGE_DOCUMENT_LIMIT_EXCEEDED"
      );
    }

    const normalizedQuery =
      normalizedText(query);
    const hits:
      CaseKnowledgeHit[] = [];
    let chunkCount = 0;

    for (
      const documentId
      of documentIds
    ) {
      const protectedDocument =
        await this.documents
          .loadProtected({
            caseId:
              args.caseId,
            documentId,
            caseDataKey:
              args.caseDataKey,
            keyVersion:
              args.keyVersion
          });
      if (args.reviewedOnly && protectedDocument.privacy?.reviewed === false) continue;
      if (args.shareableOnly && !(protectedDocument.privacy?.reviewed === true && protectedDocument.privacy.shareableMaskedText === true)) continue;

      chunkCount +=
        protectedDocument
          .chunks.length;
      if (
        chunkCount >
          this.maxChunks
      ) {
        throw new Error(
          "KNOWLEDGE_CHUNK_LIMIT_EXCEEDED"
        );
      }

      for (
        const chunk
        of protectedDocument
          .chunks
      ) {
        const chunkTerms =
          terms(chunk.text);
        if (
          chunkTerms.length === 0
        ) {
          continue;
        }

        let score = 0;
        let matchedTerms = 0;
        for (
          const queryTerm
          of queryTerms
        ) {
          const count =
            frequency(
              chunkTerms,
              queryTerm
            );
          if (count > 0) {
            matchedTerms += 1;
            score +=
              count * 1000 /
              (
                24 +
                chunkTerms.length
              );
          }
        }

        if (
          matchedTerms === 0
        ) {
          continue;
        }

        score +=
          matchedTerms * 2;

        if (
          normalizedQuery.length <=
            160 &&
          normalizedText(
            chunk.text
          ).includes(
            normalizedQuery
          )
        ) {
          score += 12;
        }

        hits.push({
          caseId:
            args.caseId,
          documentId,
          chunkIndex:
            chunk.index,
          pageStart:
            chunk.pageStart,
          pageEnd:
            chunk.pageEnd,
          score:
            Number(
              score.toFixed(6)
            ),
          text:
            chunk.text
        });
      }
    }

    return hits
      .sort((left, right) =>
        right.score -
          left.score ||
        left.documentId
          .localeCompare(
            right.documentId
          ) ||
        left.chunkIndex -
          right.chunkIndex
      )
      .slice(0, limit);
  }
}
