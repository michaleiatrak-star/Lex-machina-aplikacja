import { htmlSuperscripts, raisedPiece } from "./superscripts.js";
/** Readable text of an official decision page (HTML), shared by verification, preview and the local store. */

export function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d{1,6});/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/gi, "&");
}

/** Readable text of a decision page: paragraphs kept, markup and scripts dropped. */
export function documentText(html: string): string {
  return decodeEntities(
    htmlSuperscripts(html)
      .replace(/<(script|style|head|title|nav|header|footer|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|table|section|article|blockquote)\s*>/gi, "\n")
      .replace(/<(p|div|li|h[1-6]|tr|blockquote)\b[^>]*>/gi, "\n")
      .replace(/<\/t[dh]\s*>/gi, " \t ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The SN publishes a ruling as pages of lines placed by left/top, written in another order than they
 * stand on the page: the thesis of III CZP 63/12 read "Przepis art. odpowiedzialności położonego
 * niżej kondygnacji. 433 k.c. nie ma zastosowania…", so its exact quote was never found (10 rulings
 * against their PDF, 2026-12-22: 80-96% of the wording in order before, 98-100% after). The lines go
 * back to their places; a word split between spans is one word.
 */
export function snLinesInOrder(html: string): string {
  const placed = /<div class=["']txt["'] style=["']position:\s*absolute;\s*left:\s*(-?[\d.]+)px;\s*top:\s*(-?[\d.]+)px;?["']>([\s\S]*?)<\/div>/giu;
  return html
    .split(/(?=<div class=["']pg["'])/iu)
    .map((page) => {
      const parts = [...page.matchAll(placed)]
        .map((match) => ({ left: Number(match[1]), top: Number(match[2]), text: match[3]!.replace(/<[^>]+>/gu, "") }))
        .sort((a, b) => a.top - b.top);
      if (!parts.length) return page;
      const lines: Array<{ top: number; parts: typeof parts }> = [];
      for (const part of parts) {
        const last = lines.at(-1);
        // A superscript stands a few pixels above its line.
        if (last && part.top - last.top <= 5) last.parts.push(part);
        else lines.push({ top: part.top, parts: [part] });
      }
      const ordered = lines.map((line) => `<p>${line.parts.sort((a, b) => a.left - b.left).reduce((text, part, index, all) => {
        const above = raisedPiece(text, part.text, [all[index - 1], all[index + 1]].some((other) => other !== undefined && other.top > part.top), all[index + 1]?.text);
        return above ? text.trimEnd() + above : text ? `${text} ${part.text}` : part.text;
      }, "")}</p>`).join("");
      // The page's own tags stay around the lines ("</body>" ends the last page).
      return page.replace(placed, "").replace(/^(<div class=["']pg["'][^>]*>)?/iu, (tag) => `${tag}${ordered}`);
    })
    .join("");
}
