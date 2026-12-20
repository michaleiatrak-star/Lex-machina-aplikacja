import {
  PERSON_CASES,
  type PersonCase
} from "./privacy/person-morphology.js";

export type LegalDocumentType =
  | "pleading"
  | "contract"
  | "opinion"
  | "letter"
  | "report"
  | "other";

export type LegalStyleProfile =
  | "lex-classic-clean-v1"
  | "lex-light-legal-design-v1"
  | "lex-classic-tnr-v1"
  // A law office's letter: Times New Roman 12 throughout, title and sections in the text
  // size, margins 2.5/2/2/2 cm, party names and labels in bold (the office's templates).
  | "lex-office-tnr-v1";

// What a paragraph of a letter's header or closing is, for its layout: place and date on
// the right, a party's block, the addressee's block in the right half, the "Dotyczy:" line,
// the legal basis under the title.
export type LegalParagraphRole = "place_date" | "party" | "addressee" | "subject" | "basis";
export const PARAGRAPH_ROLES = new Set<LegalParagraphRole>(["place_date", "party", "addressee", "subject", "basis"]);

export type LegalInlineNode =
  | {
      type: "text";
      text: string;
      // Emphasis only (a party's name, a label such as "Dotyczy:", a title of an act); the text is unchanged.
      bold?: true;
      italic?: true;
    }
  | {
      type: "pii_ref";
      alias: string;
      // Person references: grammatical case of this occurrence.
      case?: PersonCase;
      // The emphasis of the text around it (a party's name in bold keeps it once resolved).
      bold?: true;
      italic?: true;
    }
  | {
      type: "xref";
      targetId: string;
      label: string;
    }
  | {
      // A footnote at this place: its number in the text, its content at the page's foot.
      type: "footnote";
      content: LegalInlineNode[];
    }
  | {
      // A proposed change shown as Word's tracked change (redline of a contract, edits to a
      // draft): inserted or deleted words; the reader accepts or rejects it in Word.
      type: "revision";
      kind: "insert" | "delete";
      content: LegalInlineNode[];
    }
  | {
      // A comment in the margin on the words of content (none: at this place).
      type: "comment";
      content: LegalInlineNode[];
      note: LegalInlineNode[];
    };

export type LegalTableCell = {
  blocks: LegalBlockNode[];
};

export type LegalBlockNode =
  | {
      id?: string;
      type: "heading";
      level: 1 | 2 | 3;
      content: LegalInlineNode[];
    }
  | {
      id?: string;
      type: "paragraph";
      role?: LegalParagraphRole;
      content: LegalInlineNode[];
    }
  | {
      id?: string;
      type: "quote";
      content: LegalInlineNode[];
    }
  | {
      id?: string;
      type: "list";
      ordered: boolean;
      // The first item's number when it is not 1 (points numbered through a whole letter).
      start?: number;
      items: LegalInlineNode[][];
      // Per item: 0 a point, 1 its sub-point (a), b) ... or 1), 2) with subStyle "number"), 2 a dash.
      levels?: number[];
      subStyle?: "number";
    }
  | {
      id?: string;
      type: "table";
      rows: LegalTableCell[][];
      // Header rows at the top (repeated on each page, bold, shaded).
      headerRows?: number;
    }
  | {
      id?: string;
      type: "signature";
      content: LegalInlineNode[];
    }
  | {
      type: "page_break";
    }
  | {
      // A table of contents of the document's sections (levels 2 and 3), updated by Word.
      type: "toc";
    };

export type LegalDocumentAst = {
  schemaVersion: "1";
  documentType:
    LegalDocumentType;
  locale: "pl-PL";
  styleProfile:
    LegalStyleProfile;
  title?: LegalInlineNode[];
  blocks: LegalBlockNode[];
};

export type GenerationAliasEntry = {
  alias: string;
  documentId: string;
  sourceToken: string;
  kind: string;
  // Persons only: grammatical gender for agreement, never the name.
  gender?: "m" | "f" | "unknown";
  // Several persons named together, or a firm named after a person.
  entity?: "group" | "organization";
  legalForm?: string;
};

export type LegalDocumentAstValidation = {
  ast: LegalDocumentAst;
  aliasesUsed: string[];
};

export const DOCUMENT_TYPES =
  new Set<LegalDocumentType>([
    "pleading",
    "contract",
    "opinion",
    "letter",
    "report",
    "other"
  ]);

export const STYLE_PROFILES =
  new Set<LegalStyleProfile>([
    "lex-classic-clean-v1",
    "lex-light-legal-design-v1",
    "lex-classic-tnr-v1",
    "lex-office-tnr-v1"
  ]);

const SOURCE_TOKEN_RE =
  /\[PII:[A-Z_]+:\d{4}\]/;
const GENERATION_ALIAS_RE =
  /^\[LMPII:D\d{2}:[A-Z_]+:\d{4}\]$/;
const TOKEN_LIKE_RE =
  /\[(?:LMPII|PII):[^\]]+\]/;

function recordOf(
  value: unknown,
  code: string
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error(code);
  }
  return value as
    Record<string, unknown>;
}

function safeText(
  value: unknown,
  max: number,
  code: string
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
      .test(value)
  ) {
    throw new Error(code);
  }
  if (
    TOKEN_LIKE_RE.test(value) ||
    SOURCE_TOKEN_RE.test(value)
  ) {
    throw new Error(
      "AST_TOKEN_IN_TEXT_NODE"
    );
  }
  return value;
}

// Inside a footnote, comment or tracked change: a nested change reads as accepted, a nested
// comment as its words, a nested footnote is dropped (Word cannot nest them; the file is
// still made, not refused).
function flattenNested(content: unknown[]): unknown[] {
  return content.flatMap((node) => {
    if (!node || typeof node !== "object") return [node];
    const record = node as Record<string, unknown>;
    const inner = Array.isArray(record.content) ? flattenNested(record.content) : [];
    if (record.type === "revision") return record.kind === "delete" ? [] : inner;
    if (record.type === "comment") return inner;
    if (record.type === "footnote") return [];
    return [node];
  });
}

function parseInline(
  value: unknown,
  aliases:
    Map<string, GenerationAliasEntry>,
  used: Set<string>,
  inFootnote = false
): LegalInlineNode {
  const record =
    recordOf(
      value,
      "AST_INLINE_INVALID"
    );
  if (record.type === "revision") {
    // Text, references and cross-references only; never inside a footnote, comment or revision.
    if ((record.kind !== "insert" && record.kind !== "delete") || !Array.isArray(record.content) || record.content.length === 0 || record.content.length > 200) {
      throw new Error("AST_REVISION_INVALID");
    }
    return {
      type: "revision",
      kind: record.kind,
      content: flattenNested(record.content).map((node) => parseInline(node, aliases, used, true))
    };
  }
  if (record.type === "comment") {
    const content = Array.isArray(record.content) ? record.content : [];
    if (content.length > 200 || !Array.isArray(record.note) || record.note.length === 0 || record.note.length > 200) {
      throw new Error("AST_COMMENT_INVALID");
    }
    return {
      type: "comment",
      content: flattenNested(content).map((node) => parseInline(node, aliases, used, true)),
      note: flattenNested(record.note).map((node) => parseInline(node, aliases, used, true))
    };
  }
  if (record.type === "footnote") {
    // No footnote inside a footnote; its content is text, references and cross-references.
    if (inFootnote || !Array.isArray(record.content) || record.content.length === 0 || record.content.length > 200) {
      throw new Error("AST_FOOTNOTE_INVALID");
    }
    const content = flattenNested(record.content);
    if (!content.length) throw new Error("AST_FOOTNOTE_INVALID");
    return {
      type: "footnote",
      content: content.map((node) => parseInline(node, aliases, used, true))
    };
  }
  if (
    record.type === "text"
  ) {
    return {
      type: "text",
      text: safeText(
        record.text,
        100_000,
        "AST_TEXT_INVALID"
      ),
      ...(record.bold === true ? { bold: true as const } : {}),
      ...(record.italic === true ? { italic: true as const } : {})
    };
  }
  if (
    record.type === "pii_ref"
  ) {
    const alias =
      typeof record.alias ===
        "string"
        ? record.alias
        : "";
    if (
      !GENERATION_ALIAS_RE
        .test(alias) ||
      !aliases.has(alias)
    ) {
      throw new Error(
        "AST_UNKNOWN_PII_ALIAS"
      );
    }
    used.add(alias);
    if (
      record.case !== undefined &&
      !(PERSON_CASES as readonly unknown[]).includes(
        record.case
      )
    ) {
      throw new Error(
        "AST_PII_CASE_INVALID"
      );
    }
    return {
      type: "pii_ref",
      alias,
      ...(record.case !== undefined
        ? { case: record.case as PersonCase }
        : {}),
      ...(record.bold === true ? { bold: true as const } : {}),
      ...(record.italic === true ? { italic: true as const } : {})
    };
  }
  if (
    record.type === "xref"
  ) {
    // A cross-reference the model wrote with a target the file cannot link ("zał. 1", a sentence, an
    // empty id) is kept as its words, not a refused file (user report 2026-11-17: AST_XREF_TARGET_INVALID
    // stopped "wygeneruj dokument" at the end of the pleading pipeline).
    const rawTarget = typeof record.targetId === "string" ? record.targetId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(rawTarget)) {
      const words = typeof record.label === "string" && record.label.trim() ? record.label : rawTarget;
      return {
        type: "text",
        text: safeText(words.slice(0, 500), 500, "AST_XREF_LABEL_INVALID")
      };
    }
    const targetId =
      safeText(
        record.targetId,
        120,
        "AST_XREF_TARGET_INVALID"
      );
    const label =
      safeText(
        record.label,
        500,
        "AST_XREF_LABEL_INVALID"
      );
    if (
      !/^[A-Za-z0-9_-]{1,120}$/
        .test(targetId)
    ) {
      throw new Error(
        "AST_XREF_TARGET_INVALID"
      );
    }
    return {
      type: "xref",
      targetId,
      label
    };
  }
  throw new Error(
    "AST_INLINE_TYPE_UNSUPPORTED"
  );
}

function parseInlineArray(
  value: unknown,
  aliases:
    Map<string, GenerationAliasEntry>,
  used: Set<string>
): LegalInlineNode[] {
  if (
    !Array.isArray(value) ||
    value.length > 2_000
  ) {
    throw new Error(
      "AST_INLINE_ARRAY_INVALID"
    );
  }
  return value.map(
    (item) =>
      parseInline(
        item,
        aliases,
        used
      )
  );
}

function parseBlock(
  value: unknown,
  aliases:
    Map<string, GenerationAliasEntry>,
  used: Set<string>,
  depth: number,
  ids: Set<string>
): LegalBlockNode {
  if (depth > 4) {
    throw new Error(
      "AST_DEPTH_LIMIT"
    );
  }
  const record =
    recordOf(
      value,
      "AST_BLOCK_INVALID"
    );
  const id =
    record.id === undefined
      ? undefined
      : safeText(
          record.id,
          120,
          "AST_ID_INVALID"
        );
  if (id) {
    if (
      !/^[A-Za-z0-9_-]{1,120}$/
        .test(id) ||
      ids.has(id)
    ) {
      throw new Error(
        "AST_ID_INVALID"
      );
    }
    ids.add(id);
  }

  if (
    record.type ===
      "page_break"
  ) {
    return {
      type:
        "page_break"
    };
  }
  if (record.type === "toc") {
    return { type: "toc" };
  }

  if (
    record.type === "heading"
  ) {
    if (
      record.level !== 1 &&
      record.level !== 2 &&
      record.level !== 3
    ) {
      throw new Error(
        "AST_HEADING_LEVEL_INVALID"
      );
    }
    return {
      ...(id ? { id } : {}),
      type: "heading",
      level: record.level,
      content:
        parseInlineArray(
          record.content,
          aliases,
          used
        )
    };
  }

  if (
    record.type ===
      "paragraph" ||
    record.type ===
      "quote" ||
    record.type ===
      "signature"
  ) {
    const role =
      record.type === "paragraph" && PARAGRAPH_ROLES.has(record.role as LegalParagraphRole)
        ? (record.role as LegalParagraphRole)
        : undefined;
    return {
      ...(id ? { id } : {}),
      type: record.type,
      ...(role ? { role } : {}),
      content:
        parseInlineArray(
          record.content,
          aliases,
          used
        )
    } as LegalBlockNode;
  }

  if (
    record.type === "list"
  ) {
    if (
      typeof record.ordered !==
        "boolean" ||
      !Array.isArray(
        record.items
      ) ||
      record.items.length > 500 ||
      (record.levels !== undefined &&
        (!Array.isArray(record.levels) ||
          record.levels.length !== record.items.length ||
          record.levels[0] !== 0 ||
          record.levels.some((level, index, all) => !(level === 0 || level === 1 || level === 2) || (index > 0 && (level as number) > (all[index - 1] as number) + 1)))) ||
      (record.subStyle !== undefined && record.subStyle !== "number") ||
      (record.start !== undefined &&
        (!Number.isInteger(record.start) ||
          (record.start as number) < 1 ||
          (record.start as number) > 9_999))
    ) {
      throw new Error(
        "AST_LIST_INVALID"
      );
    }
    return {
      ...(id ? { id } : {}),
      type: "list",
      ordered:
        record.ordered,
      ...(record.ordered && typeof record.start === "number" && record.start > 1
        ? { start: record.start }
        : {}),
      ...(Array.isArray(record.levels) && record.levels.some((level) => level !== 0)
        ? { levels: [...(record.levels as number[])], ...(record.subStyle === "number" ? { subStyle: "number" as const } : {}) }
        : {}),
      items:
        record.items.map(
          (item) =>
            parseInlineArray(
              item,
              aliases,
              used
            )
        )
    };
  }

  if (
    record.type === "table"
  ) {
    if (
      !Array.isArray(record.rows) ||
      record.rows.length > 300 ||
      (record.headerRows !== undefined && (!Number.isInteger(record.headerRows) || (record.headerRows as number) < 1 || (record.headerRows as number) >= record.rows.length))
    ) {
      throw new Error(
        "AST_TABLE_INVALID"
      );
    }
    const rows =
      record.rows.map(
        (row) => {
          if (
            !Array.isArray(row) ||
            row.length > 30
          ) {
            throw new Error(
              "AST_TABLE_INVALID"
            );
          }
          return row.map(
            (cell) => {
              const cellRecord =
                recordOf(
                  cell,
                  "AST_TABLE_CELL_INVALID"
                );
              if (
                !Array.isArray(
                  cellRecord.blocks
                ) ||
                cellRecord.blocks.length >
                  100
              ) {
                throw new Error(
                  "AST_TABLE_CELL_INVALID"
                );
              }
              return {
                blocks:
                  cellRecord.blocks
                    .map(
                      (block) =>
                        parseBlock(
                          block,
                          aliases,
                          used,
                          depth + 1,
                          ids
                        )
                    )
              };
            }
          );
        }
      );
    return {
      ...(id ? { id } : {}),
      type: "table",
      ...(typeof record.headerRows === "number" ? { headerRows: record.headerRows } : {}),
      rows
    };
  }

  throw new Error(
    "AST_BLOCK_TYPE_UNSUPPORTED"
  );
}

function allInlineNodes(
  ast: LegalDocumentAst
): LegalInlineNode[] {
  const result:
    LegalInlineNode[] = [];
  const visitBlock = (
    block:
      LegalBlockNode
  ): void => {
    if (
      block.type ===
        "paragraph" ||
      block.type ===
        "heading" ||
      block.type ===
        "quote" ||
      block.type ===
        "signature"
    ) {
      result.push(
        ...block.content
      );
    } else if (
      block.type === "list"
    ) {
      for (
        const item
        of block.items
      ) {
        result.push(
          ...item
        );
      }
    } else if (
      block.type === "table"
    ) {
      for (
        const row
        of block.rows
      ) {
        for (
          const cell
          of row
        ) {
          for (
            const child
            of cell.blocks
          ) {
            visitBlock(child);
          }
        }
      }
    }
  };
  if (ast.title) {
    result.push(
      ...ast.title
    );
  }
  for (
    const block
    of ast.blocks
  ) {
    visitBlock(block);
  }
  return result;
}

export function validateLegalDocumentAst(
  value: unknown,
  aliasEntries:
    GenerationAliasEntry[]
): LegalDocumentAstValidation {
  if (
    aliasEntries.length >
      20_000
  ) {
    throw new Error(
      "ALIAS_MANIFEST_LIMIT"
    );
  }
  const aliasMap =
    new Map<
      string,
      GenerationAliasEntry
    >();
  for (
    const entry
    of aliasEntries
  ) {
    if (
      !GENERATION_ALIAS_RE
        .test(entry.alias) ||
      !/^doc_[a-f0-9]{24}$/
        .test(
          entry.documentId
        ) ||
      !/^\[PII:[A-Z_]+:\d{4}\]$/
        .test(
          entry.sourceToken
        ) ||
      typeof entry.kind !==
        "string" ||
      aliasMap.has(
        entry.alias
      )
    ) {
      throw new Error(
        "ALIAS_MANIFEST_INVALID"
      );
    }
    aliasMap.set(
      entry.alias,
      entry
    );
  }

  const record =
    recordOf(
      value,
      "AST_INVALID"
    );
  if (
    record.schemaVersion !== "1" ||
    !DOCUMENT_TYPES.has(
      record.documentType as
        LegalDocumentType
    ) ||
    record.locale !== "pl-PL" ||
    !STYLE_PROFILES.has(
      record.styleProfile as
        LegalStyleProfile
    ) ||
    !Array.isArray(
      record.blocks
    ) ||
    record.blocks.length >
      5_000
  ) {
    throw new Error(
      "AST_HEADER_INVALID"
    );
  }

  const used =
    new Set<string>();
  const ids =
    new Set<string>();
  const ast:
    LegalDocumentAst = {
      schemaVersion: "1",
      documentType:
        record.documentType as
          LegalDocumentType,
      locale: "pl-PL",
      styleProfile:
        record.styleProfile as
          LegalStyleProfile,
      ...(record.title !==
      undefined
        ? {
            title:
              parseInlineArray(
                record.title,
                aliasMap,
                used
              )
          }
        : {}),
      blocks:
        record.blocks.map(
          (block) =>
            parseBlock(
              block,
              aliasMap,
              used,
              0,
              ids
            )
        )
    };

  const knownTargets =
    ids;
  for (
    const inline
    of allInlineNodes(ast)
  ) {
    if (
      inline.type === "xref" &&
      !knownTargets.has(
        inline.targetId
      )
    ) {
      throw new Error(
        "AST_XREF_TARGET_MISSING"
      );
    }
  }

  return {
    ast,
    aliasesUsed:
      [...used].sort()
  };
}

export function legalDocumentPlainText(
  ast:
    LegalDocumentAst
): string {
  // Footnotes: their number in the text, their content after the document (as in the file);
  // then the words a tracked change deletes and the comments, each on a line of its own.
  const notes: string[] = [];
  const deleted: string[] = [];
  const comments: string[] = [];
  const inlineText = (
    nodes:
      LegalInlineNode[]
  ): string =>
    nodes
      .map((node) => {
        if (node.type === "footnote") {
          notes.push(inlineText(node.content));
          return String(notes.length);
        }
        if (node.type === "revision") {
          if (node.kind === "insert") return inlineText(node.content);
          deleted.push(inlineText(node.content));
          return "";
        }
        if (node.type === "comment") {
          const anchored = inlineText(node.content);
          comments.push(inlineText(node.note));
          return anchored;
        }
        return node.type ===
          "text"
          ? node.text
          : node.type ===
              "pii_ref"
            ? node.case
              ? node.alias.slice(0, -1) + "|" + node.case + "]"
              : node.alias
            : node.label;
      })
      .join("");

  const output:
    string[] = [];
  if (ast.title) {
    output.push(
      inlineText(
        ast.title
      )
    );
  }
  const renderBlock = (
    block:
      LegalBlockNode
  ): void => {
    if (
      block.type ===
        "paragraph" ||
      block.type ===
        "heading" ||
      block.type ===
        "quote" ||
      block.type ===
        "signature"
    ) {
      output.push(
        inlineText(
          block.content
        )
      );
      return;
    }
    if (
      block.type === "list"
    ) {
      for (
        const item
        of block.items
      ) {
        output.push(
          inlineText(item)
        );
      }
      return;
    }
    if (
      block.type === "table"
    ) {
      for (
        const row
        of block.rows
      ) {
        const cells:
          string[] = [];
        for (
          const cell
          of row
        ) {
          const before =
            output.length;
          for (
            const child
            of cell.blocks
          ) {
            renderBlock(
              child
            );
          }
          cells.push(
            output
              .splice(
                before
              )
              .join(" ")
          );
        }
        output.push(
          cells.join(" | ")
        );
      }
    }
  };
  for (
    const block
    of ast.blocks
  ) {
    renderBlock(block);
  }
  output.push(...notes.map((note, index) => `${index + 1} ${note}`));
  output.push(...deleted.map((words) => `Usunięto: ${words}`));
  output.push(...comments.map((note) => `Komentarz: ${note}`));
  return output
    .filter(Boolean)
    .join("\n");
}
