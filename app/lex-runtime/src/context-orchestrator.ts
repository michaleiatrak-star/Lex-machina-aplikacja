import type {
  SessionDocumentAttachment
} from "./session-executor.js";

export type ContextBudgetReport = {
  strategy: "MODEL_CONTEXT_WINDOW" | "LEGACY_CHAR_CAP";
  modelContextTokens?: number;
  reservedOutputTokens?: number;
  reservedSystemTokens?: number;
  documentBudgetTokens?: number;
  tokenEstimation:
    | "CONSERVATIVE_CHAR_HEURISTIC"
    | "CALIBRATED_LOCAL_TOKENIZER";
  charsPerTokenEstimate: number;
  estimatedDocumentTokens: number;
  // Instruction text sent to the model in this turn (system prompt), by section.
  instructionChars?: number;
  // The instructions were fitted to the model's window: their size before (characters).
  instructionsTrimmedFrom?: number;
  instructionSections?: Array<{ label: string; chars: number }>;
  selectedChunks: number;
  compressedChunks: number;
  backlinkedChunks: number;
  compressionSavedTokens: number;
  omittedChunks: number;
  selectedDocuments: number;
  omittedDocuments: number;
  // What reached the model, per document (shown to the user after sending).
  documents?: DocumentDelivery[];
  // The user's own documents did not fit the window: whole parts were sent in order up to the
  // budget, the rest left out (told to the user, never silent).
  manualTrimmed?: { budgetTokens: number; neededTokens: number; omittedChunks: number };
};

export type DocumentDelivery = {
  documentId: string;
  title?: string;
  sourceScope?: SessionDocumentAttachment["sourceScope"];
  chunks: number;
  fullChunks: number;
  digestChunks: number;
  status: "FULL" | "PARTIAL" | "DIGEST" | "OMITTED";
  // Pages of the document and the pages whose full text reached the model (a digest is no page sent).
  totalPages?: number;
  pagesSent?: number;
};

const pageSet = (chunks: SessionDocumentAttachment["chunks"]) => {
  const pages = new Set<number>();
  for (const chunk of chunks) {
    const start = Number(chunk.pageStart);
    const end = Number(chunk.pageEnd ?? chunk.pageStart);
    if (!Number.isFinite(start) || start < 1) continue;
    for (let page = start; page <= Math.min(Math.max(start, end), start + 2_000); page += 1) pages.add(page);
  }
  return pages;
};

/** User-selected documents do not fit the model window; nothing is truncated. */
export class ContextBudgetError extends Error {
  constructor(
    code: string,
    readonly details: { budgetTokens: number; neededTokens: number; documents: number }
  ) {
    super(code);
  }
}

function delivery(
  attachment: SessionDocumentAttachment,
  sent: SessionDocumentAttachment["chunks"]
): DocumentDelivery {
  const digestChunks = sent.filter((chunk) => chunk.representation === "EXTRACTIVE_DIGEST").length;
  const fullChunks = sent.length - digestChunks;
  const chunks = attachment.chunks.length;
  return {
    documentId: attachment.documentId,
    ...(attachment.title ? { title: attachment.title } : {}),
    ...(attachment.sourceScope ? { sourceScope: attachment.sourceScope } : {}),
    chunks,
    fullChunks,
    digestChunks,
    ...(() => {
      const total = pageSet(attachment.chunks).size;
      return total ? { totalPages: total, pagesSent: pageSet(sent.filter((chunk) => chunk.representation !== "EXTRACTIVE_DIGEST")).size } : {};
    })(),
    status:
      sent.length === 0
        ? "OMITTED"
        : fullChunks === chunks
          ? "FULL"
          : digestChunks > 0 && fullChunks === 0 && sent.length === chunks
            ? "DIGEST"
            : "PARTIAL"
  };
}

export type OrchestratedDocumentContext = {
  attachments: SessionDocumentAttachment[];
  citationSources: SessionDocumentAttachment[];
  report: ContextBudgetReport;
};

// Documents in one message; the context window decides how much of them fits.
export const MAX_DOCUMENT_ATTACHMENTS = 20;
// Documents in one model context: the whole ones plus retrieved passages of further picked files.
export const MAX_CONTEXT_DOCUMENTS = 64;
// A local model gets fewer: long prompts make it slow and unreliable.
export const LOCAL_MAX_DOCUMENT_ATTACHMENTS = 4;
// Hosted APIs do not report their window; a conservative one per provider.
export const HOSTED_CONTEXT_TOKENS: Record<string, number> = {
  // Fallback when the model list names no window (2026-12-19): Claude 4.6+/5.x 1M, GPT-6 in
  // Codex at least 272k, Grok 4.5+ 500k, Gemini 3 1M, DeepSeek V4 1M.
  anthropic: 1_000_000,
  openai: 272_000,
  xai: 500_000,
  google: 1_048_576,
  deepseek: 1_000_000
};
const LEGACY_CHAR_CAP = 160_000;
const MIN_CONTEXT_WINDOW = 8_192;
// Hosted models read up to 1M tokens (Claude 4.6+ and 5.x, Gemini); the window is used, not capped at 256k.
const MAX_CONTEXT_WINDOW = 2_097_152;
const DIGEST_MIN_TOKENS = 96;
const DIGEST_MAX_TOKENS = 1_024;
const DIGEST_SEPARATOR = "\n[…]\n";

const QUERY_STOP_WORDS =
  new Set([
    "oraz",
    "jest",
    "dla",
    "nie",
    "sie",
    "czy",
    "jak",
    "lub",
    "ale",
    "przez",
    "przy",
    "ten",
    "ta",
    "to",
    "te",
    "tych",
    "tym",
    "ktory",
    "ktora",
    "ktore",
    "jako",
    "jego",
    "jej",
    "ich"
  ]);

function estimateTokens(
  text: string,
  charsPerToken: number
): number {
  return Math.max(
    1,
    Math.ceil(
      text.length /
        charsPerToken
    )
  );
}
function normalizedText(
  value: string
): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

function queryTerms(
  value: string
): string[] {
  return [
    ...new Set(
      (
        normalizedText(value)
          .match(/[\p{L}\p{N}]+/gu) ??
        []
      ).filter(
        (term) =>
          term.length >= 3 &&
          !QUERY_STOP_WORDS.has(
            term
          )
      )
      // A stem, so that inflected forms match ("zgłaszana", "zgłaszać"; "nękanie", "nękania").
      .map((term) => (term.length >= 6 ? term.slice(0, Math.max(5, term.length - 3)) : term))
    )
  ].slice(0, 48);
}

/**
 * How much a chunk speaks of the case's issue and the question: the distinct terms it holds,
 * a rare term (in few chunks) weighing more than a common one.
 */
function relevanceScores(texts: readonly string[], query: string): number[] {
  const terms = queryTerms(query);
  if (!terms.length) return texts.map(() => 0);
  const normalized = texts.map((text) => normalizedText(text));
  const frequency = terms.map((term) => normalized.filter((text) => text.includes(term)).length);
  return normalized.map((text) => terms.reduce((sum, term, index) => sum + (text.includes(term) ? 1 / Math.max(1, frequency[index]!) : 0), 0));
}

function extractiveDigest(
  text: string,
  query: string,
  maxTokens: number,
  charsPerToken: number
): string | null {
  if (
    maxTokens <
      DIGEST_MIN_TOKENS
  ) {
    return null;
  }

  const maxChars =
    Math.max(
      1,
      Math.floor(
        maxTokens *
          charsPerToken
      )
    );
  const terms =
    queryTerms(query);
  const candidates:
    Array<{
      index: number;
      text: string;
      score: number;
    }> = [];

  const pattern =
    /[^\n.!?]+(?:[.!?]+|(?=\n)|$)/gu;
  let match:
    RegExpExecArray | null;
  let sequence = 0;
  while (
    (
      match =
        pattern.exec(text)
    ) !== null
  ) {
    const exact =
      match[0]
        ?.trim();
    if (!exact) {
      continue;
    }
    const normalized =
      normalizedText(exact);
    let score = 0;
    for (
      const term of terms
    ) {
      let cursor = 0;
      while (
        (
          cursor =
            normalized.indexOf(
              term,
              cursor
            )
        ) >= 0
      ) {
        score += 1;
        cursor +=
          term.length;
      }
    }
    candidates.push({
      index:
        sequence,
      text:
        exact,
      score
    });
    sequence += 1;
  }

  if (
    candidates.length === 0
  ) {
    const fallback =
      text
        .slice(
          0,
          maxChars
        )
        .trim();
    return fallback ||
      null;
  }

  const ranked =
    [...candidates]
      .sort(
        (left, right) =>
          right.score -
            left.score ||
          left.index -
            right.index
      );

  const chosen:
    typeof candidates = [];
  let usedChars = 0;
  for (
    const candidate
    of ranked
  ) {
    const separatorChars =
      chosen.length > 0
        ? DIGEST_SEPARATOR
            .length
        : 0;
    const remaining =
      maxChars -
      usedChars -
      separatorChars;
    if (
      remaining <= 0
    ) {
      break;
    }

    const excerpt =
      candidate.text.length <=
        remaining
        ? candidate.text
        : candidate.text
            .slice(
              0,
              remaining
            )
            .trimEnd();
    if (!excerpt) {
      continue;
    }
    chosen.push({
      ...candidate,
      text:
        excerpt
    });
    usedChars +=
      separatorChars +
      excerpt.length;
    if (
      usedChars >=
        maxChars
    ) {
      break;
    }
  }

  return chosen
    .sort(
      (left, right) =>
        left.index -
        right.index
    )
    .map(
      (candidate) =>
        candidate.text
    )
    .join(
      DIGEST_SEPARATOR
    ) || null;
}

function metadataTokens(
  attachment: SessionDocumentAttachment,
  chunk: SessionDocumentAttachment["chunks"][number],
  charsPerToken: number
): number {
  const scope =
    attachment.sourceScope ?? "MANUAL";
  const representation =
    chunk.representation ===
      "EXTRACTIVE_DIGEST"
      ? " EXTRACTIVE_DIGEST BACKLINK ORIGINAL_CHUNK"
      : "";
  return estimateTokens(
    `[${scope} ${attachment.documentId} CHUNK ${chunk.index} PAGES ${chunk.pageStart}-${chunk.pageEnd}${representation}]`,
    charsPerToken
  ) + 8;
}

function chunkTokens(
  attachment: SessionDocumentAttachment,
  chunk: SessionDocumentAttachment["chunks"][number],
  charsPerToken: number
): number {
  return estimateTokens(
    chunk.text,
    charsPerToken
  ) +
    metadataTokens(
      attachment,
      chunk,
      charsPerToken
    );
}

function cloneWithChunks(
  attachment: SessionDocumentAttachment,
  chunks: SessionDocumentAttachment["chunks"]
): SessionDocumentAttachment {
  return {
    ...attachment,
    chunks: chunks.map((chunk) => ({
      ...chunk
    }))
  };
}

function sourcePriority(
  attachment: SessionDocumentAttachment
): number {
  const scope = attachment.sourceScope;
  if (attachment.selectedByUser || scope === "MANUAL" || scope === undefined) {
    return 0;
  }
  if (scope === "CASE_KNOWLEDGE") {
    return 1;
  }
  return 2;
}

export function orchestrateDocumentContext(args: {
  attachments: readonly SessionDocumentAttachment[];
  query: string;
  /**
   * The case's issue in words (case-issue.ts: the clause of the rule in dispute, the kind of
   * decision challenged, their usual vocabulary). When the files exceed the budget, the chunks
   * that speak of it are kept whole first and digests keep its sentences (live case: the end of a
   * long hearing record, "każda taka sytuacja będzie zgłaszana do odpowiednich organów", was cut).
   */
  focus?: string;
  /**
   * Pages to send first, by document (document-coverage.ts, pagesToReadFirst): the ones the user names or
   * an analysis in stages has not read yet. Without it an attached file went from its first page to the
   * budget every turn, so "read pages 12-20" got pages 1-11 again (2026-12-22).
   */
  priorityPages?: ReadonlyMap<string, readonly (readonly [number, number])[]>;
  systemPrompt?: string;
  modelContextTokens?: number;
  tokenCharsPerToken?: number;
}): OrchestratedDocumentContext {
  const attachments =
    args.attachments.map((attachment) =>
      cloneWithChunks(
        attachment,
        attachment.chunks
      )
    );

  if (
    args.tokenCharsPerToken !==
      undefined &&
    (
      !Number.isFinite(
        args.tokenCharsPerToken
      ) ||
      args.tokenCharsPerToken <
        1 ||
      args.tokenCharsPerToken >
        3
    )
  ) {
    throw new Error(
      "TOKENIZER_CALIBRATION_INVALID"
    );
  }
  const charsPerTokenEstimate =
    args.tokenCharsPerToken ??
    3;
  const tokenEstimation =
    args.tokenCharsPerToken !==
      undefined
      ? "CALIBRATED_LOCAL_TOKENIZER" as const
      : "CONSERVATIVE_CHAR_HEURISTIC" as const;

  // Whole documents are limited where they are picked (MAX_DOCUMENT_ATTACHMENTS); passages of
  // the picked files over that limit come as retrieved ones (at most the knowledge limit) on top.
  if (attachments.length > MAX_CONTEXT_DOCUMENTS) {
    throw new Error(
      "TOO_MANY_DOCUMENT_ATTACHMENTS"
    );
  }

  if (attachments.length === 0) {
    return {
      attachments: [],
      citationSources: [],
      report: {
        strategy:
          args.modelContextTokens
            ? "MODEL_CONTEXT_WINDOW"
            : "LEGACY_CHAR_CAP",
        ...(args.modelContextTokens
          ? {
              modelContextTokens:
                args.modelContextTokens
            }
          : {}),
        tokenEstimation,
        charsPerTokenEstimate,
        estimatedDocumentTokens: 0,
        selectedChunks: 0,
        compressedChunks: 0,
        backlinkedChunks: 0,
        compressionSavedTokens: 0,
        omittedChunks: 0,
        selectedDocuments: 0,
        omittedDocuments: 0
      }
    };
  }

  const modelContextTokens =
    args.modelContextTokens;
  if (
    modelContextTokens === undefined
  ) {
    let totalChars = 0;
    for (const attachment of attachments) {
      for (const chunk of attachment.chunks) {
        totalChars += chunk.text.length;
      }
    }
    if (totalChars > LEGACY_CHAR_CAP) {
      throw new Error(
        "DOCUMENT_ATTACHMENT_CONTEXT_TOO_LARGE"
      );
    }
    return {
      attachments,
      citationSources:
        attachments.map(
          (attachment) =>
            cloneWithChunks(
              attachment,
              attachment.chunks
            )
        ),
      report: {
        strategy: "LEGACY_CHAR_CAP",
        tokenEstimation,
        charsPerTokenEstimate,
        estimatedDocumentTokens:
          attachments.reduce(
            (sum, attachment) =>
              sum +
              attachment.chunks.reduce(
                (chunkSum, chunk) =>
                  chunkSum +
                  chunkTokens(
                    attachment,
                    chunk,
                    charsPerTokenEstimate
                  ),
                0
              ),
            0
          ),
        selectedChunks:
          attachments.reduce(
            (sum, attachment) =>
              sum +
              attachment.chunks.length,
            0
          ),
        compressedChunks: 0,
        backlinkedChunks: 0,
        compressionSavedTokens: 0,
        omittedChunks: 0,
        selectedDocuments:
          attachments.length,
        omittedDocuments: 0,
        documents: attachments.map((attachment) => delivery(attachment, attachment.chunks))
      }
    };
  }

  if (
    !Number.isInteger(modelContextTokens) ||
    modelContextTokens <
      MIN_CONTEXT_WINDOW ||
    modelContextTokens >
      MAX_CONTEXT_WINDOW
  ) {
    throw new Error(
      "MODEL_CONTEXT_WINDOW_INVALID"
    );
  }

  const outputReserve =
    Math.min(
      16_384,
      Math.max(
        4_096,
        Math.floor(
          modelContextTokens * 0.12
        )
      )
    );
  // The query carries the conversation history (up to ~100k tokens for Claude), so it
  // is reserved in full on top of the capped system-prompt reserve; otherwise a long
  // conversation plus documents would overflow the window.
  const queryReserve =
    estimateTokens(
      args.query,
      charsPerTokenEstimate
    );
  const systemReserve =
    args.systemPrompt === undefined
      ? Math.min(
          48_000,
          Math.max(
            12_000,
            Math.floor(
              modelContextTokens * 0.3
            )
          )
        ) +
        Math.max(
          0,
          queryReserve - 8_192
        )
      : Math.max(
          4_096,
          Math.min(
            48_000,
            estimateTokens(
              args.systemPrompt,
              charsPerTokenEstimate
            ) +
              2_048
          ) +
            queryReserve
        );
  const safetyReserve =
    Math.max(
      2_048,
      Math.floor(
        modelContextTokens * 0.04
      )
    );
  const documentBudget =
    modelContextTokens -
    outputReserve -
    systemReserve -
    safetyReserve;

  if (documentBudget < 4_096) {
    throw new Error(
      "MODEL_CONTEXT_BUDGET_TOO_SMALL"
    );
  }

  const manual = attachments
    .filter(
      (attachment) =>
        sourcePriority(
          attachment
        ) === 0
    );
  const knowledge = attachments
    .filter(
      (attachment) =>
        sourcePriority(
          attachment
        ) > 0
    )
    .sort(
      (left, right) =>
        sourcePriority(
          left
        ) -
        sourcePriority(
          right
        )
    );

  let used = 0;
  const selected:
    SessionDocumentAttachment[] = [];
  let selectedChunks = 0;
  let compressedChunks = 0;
  let backlinkedChunks = 0;
  let compressionSavedTokens = 0;
  let omittedChunks = 0;
  const selectedChunkKeys =
    new Set<string>();
  const omittedDocumentIds =
    new Set<string>();

  // User-selected/manual evidence is never silently truncated: whole parts in order up to the
  // budget, the rest left out and reported (manualTrimmed), not a refused message.
  let manualTrimmed: ContextBudgetReport["manualTrimmed"];
  const manualCost = (item: SessionDocumentAttachment): number =>
    item.chunks.reduce((sum, chunk) => sum + chunkTokens(item, chunk, charsPerTokenEstimate), 0);
  const manualNeeded = manual.reduce((sum, item) => sum + manualCost(item), 0);
  const first = (documentId: string, chunk: SessionDocumentAttachment["chunks"][number]): boolean =>
    (args.priorityPages?.get(documentId) ?? []).some(([start, end]) => chunk.pageStart <= end && chunk.pageEnd >= start);
  const manualTaken = new Set<SessionDocumentAttachment["chunks"][number]>();
  for (const attachment of manual) {
    for (const chunk of attachment.chunks) {
      if (!first(attachment.documentId, chunk)) continue;
      const cost = chunkTokens(attachment, chunk, charsPerTokenEstimate);
      if (used + cost > documentBudget) continue;
      used += cost;
      manualTaken.add(chunk);
    }
  }
  for (const attachment of manual) {
    const sent: SessionDocumentAttachment["chunks"] = [];
    for (const chunk of attachment.chunks) {
      if (manualTaken.has(chunk)) {
        sent.push(chunk);
        selectedChunkKeys.add(`${attachment.documentId}:${chunk.index}`);
        continue;
      }
      const cost = chunkTokens(attachment, chunk, charsPerTokenEstimate);
      if (used + cost > documentBudget) {
        omittedChunks += 1;
        manualTrimmed = { budgetTokens: documentBudget, neededTokens: manualNeeded, omittedChunks: (manualTrimmed?.omittedChunks ?? 0) + 1 };
        continue;
      }
      used += cost;
      sent.push(chunk);
      selectedChunkKeys.add(`${attachment.documentId}:${chunk.index}`);
    }
    if (!sent.length) {
      omittedDocumentIds.add(attachment.documentId);
      continue;
    }
    selectedChunks += sent.length;
    selected.push(cloneWithChunks(attachment, sent));
  }

  // Retrieved knowledge fills only the remaining budget. When it all fits, every chunk goes whole
  // in the file's order. When it does not, the chunks that speak most of the issue and the
  // question are taken whole first, the rest as digests of their most relevant sentences, the
  // remainder omitted (the model reads them with the case-file tools); the order of the file is
  // kept in what is sent.
  // The latest message first: only the first words count (queryTerms), and in a long thread those were the
  // envelope's and the oldest messages', so the present question chose no page (2026-12-22).
  const turnAt = args.query.lastIndexOf("Użytkownik: ");
  const digestQuery = [args.focus, turnAt > 0 ? args.query.slice(turnAt + "Użytkownik: ".length).slice(0, 2_000) : "", args.query].filter(Boolean).join("\n");
  const entries = knowledge.flatMap((attachment, documentIndex) =>
    attachment.chunks.map((chunk, chunkIndex) => ({ attachment, chunk, documentIndex, chunkIndex, cost: chunkTokens(attachment, chunk, charsPerTokenEstimate) }))
  );
  const knowledgeCost = entries.reduce((sum, entry) => sum + entry.cost, 0);
  const ranked =
    used + knowledgeCost <= documentBudget
      ? entries
      : (() => {
          const scores = relevanceScores(entries.map((entry) => entry.chunk.text), digestQuery);
          // Ties keep the file's order (sources by priority, then pages).
          return entries.map((entry, index) => ({ entry, score: scores[index]!, first: first(entry.attachment.documentId, entry.chunk) })).sort((a, b) => Number(b.first) - Number(a.first) || b.score - a.score || a.entry.documentIndex - b.entry.documentIndex || a.entry.chunkIndex - b.entry.chunkIndex).map((item) => item.entry);
        })();
  const decided = new Map<SessionDocumentAttachment["chunks"][number], SessionDocumentAttachment["chunks"][number]>();
  for (const { attachment, chunk, cost } of ranked) {
    if (used + cost <= documentBudget) {
      used += cost;
      decided.set(chunk, { ...chunk, representation: "FULL" });
      selectedChunks += 1;
      selectedChunkKeys.add(`${attachment.documentId}:${chunk.index}`);
      continue;
    }
    const remaining = documentBudget - used;
    const digestBudget = Math.min(
      DIGEST_MAX_TOKENS,
      Math.max(0, remaining - metadataTokens(attachment, { ...chunk, text: "", representation: "EXTRACTIVE_DIGEST", originalChars: chunk.text.length }, charsPerTokenEstimate))
    );
    const digestText = extractiveDigest(chunk.text, digestQuery, digestBudget, charsPerTokenEstimate);
    if (digestText) {
      const digestChunk = { ...chunk, text: digestText, representation: "EXTRACTIVE_DIGEST" as const, originalChars: chunk.text.length };
      const digestCost = chunkTokens(attachment, digestChunk, charsPerTokenEstimate);
      if (used + digestCost <= documentBudget) {
        used += digestCost;
        decided.set(chunk, digestChunk);
        selectedChunks += 1;
        compressedChunks += 1;
        backlinkedChunks += 1;
        compressionSavedTokens += Math.max(0, cost - digestCost);
        selectedChunkKeys.add(`${attachment.documentId}:${chunk.index}`);
        continue;
      }
    }
    omittedChunks += 1;
    omittedDocumentIds.add(attachment.documentId);
  }
  for (const attachment of knowledge) {
    const chunks = attachment.chunks.flatMap((chunk) => {
      const sent = decided.get(chunk);
      return sent ? [sent] : [];
    });
    if (chunks.length > 0) selected.push(cloneWithChunks(attachment, chunks));
  }

  const allChunks =
    attachments.reduce(
      (sum, attachment) =>
        sum +
        attachment.chunks.length,
      0
    );
  omittedChunks +=
    Math.max(
      0,
      allChunks -
      selectedChunks -
      omittedChunks
    );

  const selectedIds =
    new Set(
      selected.map(
        (attachment) =>
          attachment.documentId
      )
    );
  for (const attachment of attachments) {
    if (
      !selectedIds.has(
        attachment.documentId
      )
    ) {
      omittedDocumentIds.add(
        attachment.documentId
      );
    }
  }

  const citationSources =
    attachments
      .map(
        (attachment) =>
          cloneWithChunks(
            attachment,
            attachment.chunks
              .filter(
                (chunk) =>
                  selectedChunkKeys
                    .has(
                      `${attachment.documentId}:${chunk.index}`
                    )
              )
              .map(
                (chunk) => ({
                  ...chunk,
                  representation:
                    "FULL" as const
                })
              )
          )
      )
      .filter(
        (attachment) =>
          attachment.chunks
            .length > 0
      );

  return {
    attachments: selected,
    citationSources,
    report: {
      strategy:
        "MODEL_CONTEXT_WINDOW",
      modelContextTokens,
      reservedOutputTokens:
        outputReserve,
      reservedSystemTokens:
        systemReserve +
        safetyReserve,
      documentBudgetTokens:
        documentBudget,
      tokenEstimation,
      charsPerTokenEstimate,
      estimatedDocumentTokens:
        used,
      selectedChunks,
      compressedChunks,
      backlinkedChunks,
      compressionSavedTokens,
      omittedChunks,
      selectedDocuments:
        selectedIds.size,
      omittedDocuments:
        omittedDocumentIds.size,
      ...(manualTrimmed ? { manualTrimmed } : {}),
      documents: attachments.map((attachment) =>
        delivery(
          attachment,
          selected.find((item) => item.documentId === attachment.documentId)?.chunks ?? []
        )
      )
    }
  };
}

export type DocumentFitEstimate = {
  modelContextTokens: number;
  budgetTokens: number;
  neededTokens: number;
  fits: boolean;
  documents: Array<{ documentId: string; title?: string; tokens: number }>;
};

/**
 * Whether documents picked for a message fit the model before it is sent.
 * Same token estimate as sending; the system prompt is not known yet, so
 * its reserve is taken at the upper end.
 */
export function estimateDocumentFit(args: {
  attachments: readonly SessionDocumentAttachment[];
  modelContextTokens: number;
  tokenCharsPerToken?: number;
}): DocumentFitEstimate {
  const charsPerToken = args.tokenCharsPerToken ?? 3;
  const window = Math.min(MAX_CONTEXT_WINDOW, Math.max(MIN_CONTEXT_WINDOW, args.modelContextTokens));
  const outputReserve = Math.min(16_384, Math.max(4_096, Math.floor(window * 0.12)));
  const systemReserve = Math.min(48_000, Math.max(12_000, Math.floor(window * 0.35)));
  const safetyReserve = Math.max(2_048, Math.floor(window * 0.04));
  const budgetTokens = Math.max(0, window - outputReserve - systemReserve - safetyReserve);
  const documents = args.attachments.map((attachment) => ({
    documentId: attachment.documentId,
    ...(attachment.title ? { title: attachment.title } : {}),
    tokens: attachment.chunks.reduce((sum, chunk) => sum + chunkTokens(attachment, chunk, charsPerToken), 0)
  }));
  const neededTokens = documents.reduce((sum, document) => sum + document.tokens, 0);
  return { modelContextTokens: window, budgetTokens, neededTokens, fits: neededTokens <= budgetTokens, documents };
}

/** Pages as ranges: [1,2,3,7] -> "1–3, 7". */
function pageRanges(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let at = 0; at < sorted.length; at += 1) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end += 1;
    out.push(sorted[at] === sorted[end] ? String(sorted[at]) : `${sorted[at]}–${sorted[end]}`);
    at = end;
  }
  return out.join(", ");
}

/**
 * What of each long document reached the model, by pages, and how to read the rest (user,
 * 2026-11-12: long documents like long rulings; for a local model the reading adapted to its
 * window): a hosted model reads further with its document tool, a local one answers from the
 * pages it got and names the pages it did not read.
 */
export function documentCoveragePrompt(
  original: readonly SessionDocumentAttachment[],
  sent: readonly SessionDocumentAttachment[],
  options: { local: boolean; readTool: string | null; inventoryDocuments?: ReadonlySet<string>; priorityPages?: ReadonlyMap<string, readonly (readonly [number, number])[]> }
): string | null {
  const lines: string[] = [];
  original.forEach((document, index) => {
    const delivered = sent.find((item) => item.documentId === document.documentId);
    const pagesOf = (chunks: SessionDocumentAttachment["chunks"]) => chunks.flatMap((chunk) => Array.from({ length: Math.max(1, chunk.pageEnd - chunk.pageStart + 1) }, (_, offset) => chunk.pageStart + offset));
    const all = pagesOf(document.chunks);
    const full = pagesOf((delivered?.chunks ?? []).filter((chunk) => chunk.representation !== "EXTRACTIVE_DIGEST"));
    const digest = pagesOf((delivered?.chunks ?? []).filter((chunk) => chunk.representation === "EXTRACTIVE_DIGEST"));
    const missing = all.filter((page) => !full.includes(page) && !digest.includes(page));
    if (!digest.length && !missing.length) return;
    const name = document.title ? `„${document.title}”` : `dokument ${index + 1}`;
    lines.push(
      `- ${name} (${all.length ? `${Math.max(...all)} s.` : "?"}): w całości s. ${full.length ? pageRanges(full) : "—"}` +
        (digest.length ? `; streszczenie wyciągowe s. ${pageRanges(digest)}` : "") +
        (missing.length ? `; NIEPRZEKAZANE s. ${pageRanges(missing)}` : "") +
        (options.priorityPages?.has(document.documentId) && full.some((page) => options.priorityPages!.get(document.documentId)!.some(([start, end]) => page >= start && page <= end))
          ? `; DOSŁANE TERAZ s. ${pageRanges(full.filter((page) => options.priorityPages!.get(document.documentId)!.some(([start, end]) => page >= start && page <= end)))} — nowe strony: uzupełnij o nie wcześniejsze ustalenia i wskaż, co zmieniają`
          : "") +
        (options.inventoryDocuments?.has(document.documentId) ? " — CAŁY dokument przeczytany przez aplikację do INWENTARZA DOWODÓW" : "")
    );
  });
  // Every document delivered whole: said plainly (V P 3/26: two hearing records in the context
  // in full, the answer told the user they had been read "partly").
  if (!lines.length) {
    return original.length
      ? `STAN ODCZYTU DOKUMENTÓW: wszystkie dokumenty (${original.length}) są w kontekście w całości, każda strona. Podając użytkownikowi stan odczytu, pisz „odczytane w całości”; nie pisz, że odczytano je częściowo albo tylko we fragmentach. Wskazania aplikacji (fragmenty, macierze, cele) są wyborem z tych pełnych tekstów, nie ich zastępstwem.`
      : null;
  }
  // Evidence inventory (evidence-inventory.ts): the application read every page, the model relies on its items.
  const inventory = options.inventoryDocuments?.size
    ? "Strony nieprzekazane albo streszczone dokumentów oznaczonych jako przeczytane do INWENTARZA DOWODÓW są ODCZYTANE: aplikacja przeczytała je w całości, a ich fakty z cytatami sprawdzonymi w dokumencie są w INWENTARZU DOWODÓW (pozycje D1, D2 …). Opieraj na tych pozycjach ustalenia i powołuj je ze źródłem; nie nazywaj tych dokumentów nieodczytanymi. "
    : "";
  const how = inventory + (options.readTool
    ? `Strony nieprzekazane albo tylko streszczone doczytaj narzędziem ${options.readTool} (porcjami), zanim oprzesz na nich ustalenie; cytuj wyłącznie z odczytanego tekstu.`
    : options.local
      ? "Odpowiadaj wyłącznie na podstawie stron przekazanych w całości. Jeśli odpowiedź zależy od stron nieprzekazanych albo tylko streszczonych, napisz wprost, których stron nie przeczytano, i zaproponuj odczyt następnej porcji (np. „przeczytaj s. 12–20”); nie uzupełniaj ich treści z domysłu."
      : "Strony nieprzekazane albo tylko streszczone nie są odczytane: nie opieraj na nich ustaleń; wskaż je użytkownikowi.");
  // Data in stages: what the window left out comes in the next turn (the chat sends it by itself).
  const stages = lines.some((line) => /NIEPRZEKAZANE/u.test(line))
    ? "DANE W ETAPACH: to, co się nie zmieściło w oknie modelu, aplikacja dośle w kolejnym etapie (następna tura, automatycznie). Opracuj teraz przekazane strony; ustalenia, które zależą od stron nieprzekazanych, oznacz jako „do uzupełnienia po dosłaniu s. …”, nie jako ustalone."
    : "";
  return ["# ZAKRES DOKUMENTÓW PRZEKAZANYCH MODELOWI (ustalone przez aplikację)", "Dobrane według pytania i okna modelu.", ...lines, how, stages].filter(Boolean).join("\n");
}
