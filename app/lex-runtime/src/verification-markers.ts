import type { LegalBlockNode, LegalDocumentAst, LegalInlineNode } from "./legal-document-ast.js";

/**
 * Verification markers are part of the chat answer, never of a document filed
 * with a court (shared/WERYFIKACJA-SLAD.md, STRIP-VER-GATE): ✅ [VER: …] with
 * its gradient (VER-FRAGMENT, VER-TREŚĆ), 🟠 [KALIBRACJA], 🔴 [BLOKADA],
 * 🔗 [KOTWICA-TEKSTOWA], 🟨 [KOTWICA-URZĘDOWA], 📚 [TREŚĆ], ⚠️ [NIEWERYFIKOWANE]
 * and the case-law markers, the plain source mark [ŹRÓDŁO BRZMIENIA] and the note
 * ⚠️ [PRZEPIS ODCZYTANY, TEZA …] (statute-content-check.ts). The provision stays, the marker goes; the trail
 * stays in the session's verification ledger.
 *
 * ⬛ [DO UZUPEŁNIENIA] is not a marker but a gap: HYBRID validation blocks it.
 */
const MARKER_BODY =
  "(?:VER(?:-FRAGMENT|-TREŚĆ)?|KALIBRACJA|BLOKADA|KOTWICA-TEKSTOWA|KOTWICA-URZĘDOWA|TREŚĆ|NIEWERYFIKOWANE|CASE-QUOTE|CASE-SUPPORT|ŹRÓDŁO BRZMIENIA|PRZEPIS ODCZYTANY[^:\\]\\r\\n]*)";
const MARKER_SOURCE =
  `(?:✅|🟢|🟡|🟠|🔴|🔗|🟨|📚|⚠️|⚠)?\\uFE0F?\\s*\\[${MARKER_BODY}(?::[^\\]\\r\\n]*)?\\]`;

export const VERIFICATION_MARKER = new RegExp(MARKER_SOURCE, "u");

/**
 * The link to a passage of the case, as the model writes it ("[[LEXDOC:message:0123456789abcdef:4]]", a document
 * pasted into the chat) or as the chat shows it ("[[LEXDOCREF:docref_2]]"): never a letter's own text. A file laid
 * out from the stored draft carried 119 of them, as only the second kind was taken away (test of 0.2.126).
 * Digits of its hash may have been masked as a number ("[PII:REGON:0001]").
 */
export const passageLinks = (): RegExp => /[ \t]?\[\[?LEXDOC(?:REF)?:(?:[^[\]\r\n]|\[PII:[^\]\r\n]{1,60}\]){1,200}\]\]?[¹²³⁴⁵⁶⁷⁸⁹⁰]*/gu;

/**
 * The placeholder a draft leaves for W3 ("⚠️[art. 642 k.c. — WERYFIKACJA W3]") when no correction resolved it: the
 * provision is the sentence's own text and stays, the technical mark goes; also one whose end a correction took away.
 * It stood in the file of six of twelve pleadings (live 2026-12-26). The unverified provision is named by the file's
 * draft header, as any other. A judgment still to be found ("[ORZECZENIE: … → WERYFIKACJA W3]") stays: it is a gap.
 */
const W3_PROVISION = /⚠\uFE0F?\s*\[\s*(art\.[^[\]\r\n]*?)(?:\s*(?:[–—-]|→)\s*WERYFIKACJA\s+W3[^\]\r\n]*\]|(?<cut>\))(?=[\s.,;]|$)(?![^[\]\r\n]*WERYFIKACJA\s+W3))/giu;
const TAKES_PROVISION = /(?:\(|(?:^|\s)(?:podstawie|podstawa prawna:|podstawą jest|zgodnie z|w zw\.? z|w związku z|z|w|i|oraz|lub|albo))\s*$/iu;

function openProvisions(text: string): string {
  return text.replace(W3_PROVISION, (_mark, provision: string, cut: string | undefined, at: number) => {
    const bare = TAKES_PROVISION.test(text.slice(Math.max(0, at - 40), at));
    return bare && !cut ? provision.trim() : bare ? `${provision.trim()})` : `(${provision.trim()})`;
  });
}

/** Text without verification markers and without the spaces they leave. */
export function stripVerificationMarkers(text: string): string {
  return openProvisions(text)
    // "art. 720 § 1 k.c. ✅ [VER: …]." ends the sentence with the abbreviation's own dot,
    // not with "k.c.." once the marker is gone.
    .replace(new RegExp(`\\.(?:[ \\t]*${MARKER_SOURCE})+[ \\t]*\\.`, "gu"), ".")
    .replace(new RegExp(`[ \\t]*${MARKER_SOURCE}`, "gu"), "")
    .replace(/[ \t]+([.,;:)\]])/gu, "$1")
    // The chat moved the marker to the line's end ("k.c.. ✅ [VER: …]"): one dot, not an ellipsis.
    .replace(/(\p{L})\.\.(?!\.)/gu, "$1.")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/[ \t]+$/gmu, "");
}

export function containsVerificationMarker(text: string): boolean {
  return VERIFICATION_MARKER.test(text);
}

function stripInline(nodes: LegalInlineNode[]): LegalInlineNode[] {
  const out: LegalInlineNode[] = [];
  for (const node of nodes) {
    if (node.type === "footnote" || node.type === "revision") {
      const content = stripInline(node.content);
      if (content.length) out.push({ ...node, content });
      continue;
    }
    if (node.type === "comment") {
      const note = stripInline(node.note);
      const content = stripInline(node.content);
      if (note.length) out.push({ ...node, content, note });
      else out.push(...content);
      continue;
    }
    if (node.type !== "text") {
      out.push(node);
      continue;
    }
    // The space before a bold or italic run belongs to the sentence ("zapłaty **10 000 zł**" was
    // filed as "zapłaty10 000 zł", live test 2026-12-23): only the node that ends the block loses it.
    const text = stripVerificationMarkers(node.text.replace(passageLinks(), "")) + (/[ \t]$/u.test(node.text) ? " " : "");
    if (text) out.push({ ...node, text });
  }
  // A marker between two nodes leaves "art. 5 KC ." across the boundary.
  for (let index = 1; index < out.length; index += 1) {
    const node = out[index]!;
    const previous = out[index - 1]!;
    if (node.type === "text" && previous.type === "text" && /^(?:[.,;:]|\s)/u.test(node.text)) {
      out[index - 1] = { ...previous, text: previous.text.replace(/[ \t]+$/u, "") };
    }
  }
  const last = out.at(-1);
  if (last?.type === "text") out[out.length - 1] = { ...last, text: last.text.replace(/[ \t]+$/u, "") };
  return out;
}

function stripBlock(block: LegalBlockNode): LegalBlockNode {
  switch (block.type) {
    case "heading":
    case "paragraph":
    case "quote":
    case "signature":
      return { ...block, content: stripInline(block.content) };
    case "list":
      return { ...block, items: block.items.map(stripInline) };
    case "table":
      return {
        ...block,
        rows: block.rows.map((row) => row.map((cell) => ({ ...cell, blocks: cell.blocks.map(stripBlock) })))
      };
    default:
      return block;
  }
}

/** The document a court receives: every verification marker removed from its text nodes. */
export function stripAstVerificationMarkers(ast: LegalDocumentAst): { ast: LegalDocumentAst; removed: number } {
  let removed = 0;
  const count = (nodes: LegalInlineNode[]) => {
    for (const node of nodes) {
      if (node.type === "text") removed += (node.text.match(new RegExp(MARKER_SOURCE, "gu"))?.length ?? 0) + (node.text.match(passageLinks())?.length ?? 0);
      else if (node.type === "footnote" || node.type === "revision") count(node.content);
      else if (node.type === "comment") { count(node.content); count(node.note); }
    }
  };
  const visit = (block: LegalBlockNode) => {
    if (block.type === "list") block.items.forEach(count);
    else if (block.type === "table") block.rows.forEach((row) => row.forEach((cell) => cell.blocks.forEach(visit)));
    else if ("content" in block) count(block.content);
  };
  if (ast.title) count(ast.title);
  ast.blocks.forEach(visit);
  if (removed === 0) return { ast, removed };
  return {
    ast: {
      ...ast,
      ...(ast.title ? { title: stripInline(ast.title) } : {}),
      blocks: ast.blocks.map(stripBlock)
    },
    removed
  };
}
