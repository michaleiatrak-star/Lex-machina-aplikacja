// The act itself in an announcement of its consolidated text (obwieszczenie): the announcement first quotes the
// amending acts' own articles under their numbers ("Art. 6. Obowiązki przewidziane w przepisach wprowadzonych niniejszą ustawą…").

/**
 * HTML ELI obwieszczenia t.j.: część obwieszczenia to bloki id="pass_N" z przytoczonymi
 * przepisami ustaw zmieniających (np. „Art. 5. Ustawa wchodzi w życie…” w KSH t.j. 2024/18),
 * które jako pierwsze wystąpienie numeru zastępowały artykuły aktu. Usuwa te bloki.
 */
export function withoutQuotedHtmlUnits(html: string): string {
  const open = /<div\b[^>]*\sid="pass_\d+"[^>]*>/giu;
  let out = "";
  let cursor = 0;
  for (let match = open.exec(html); match; match = open.exec(html)) {
    if (match.index < cursor) continue;
    const tags = /<\/?div\b[^>]*>/giu;
    tags.lastIndex = match.index;
    let depth = 0;
    let end = html.length;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = tag.index + tag[0].length;
        break;
      }
    }
    out += html.slice(cursor, match.index);
    cursor = end;
    open.lastIndex = end;
  }
  return out + html.slice(cursor);
}

/** Początek załącznika obwieszczenia t.j. (tekst ustawy); -1, gdy go nie ma. */
export function annexStart(text: string): number {
  const match = /(?:^|\n)[ \t]*Załącznik\s+do\s+obwieszczenia\b/u.exec(text);
  return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : -1;
}
