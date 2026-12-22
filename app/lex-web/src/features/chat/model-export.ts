/**
 * An anonymized document prepared for a model outside Lex Machina: the
 * legend and the placeholder key first, then the text with page markers.
 * Only symbols - no names, addresses or other values leave with it.
 */
export function modelExportText(input: {
  filename: string;
  modelKey: string | null;
  totalPages: number;
  portableTokenSignatures?: Readonly<Record<string, string>>;
  chunks: ReadonlyArray<{ pageStart: number; pageEnd: number; text: string }>;
}): string {
  const pages = (chunk: { pageStart: number; pageEnd: number }) =>
    chunk.pageStart === chunk.pageEnd
      ? `=== STRONA ${chunk.pageStart}/${input.totalPages} ===`
      : `=== STRONY ${chunk.pageStart}-${chunk.pageEnd}/${input.totalPages} ===`;
  const exportText = [
    ...(input.modelKey
      ? [input.modelKey]
      : [
          "# LEGENDA",
          "Dokument nie zawiera symboli osób ani adresów; pozostałe symbole przepisuj bez zmian."
        ]),
    "",
    "# ODPOWIEDŹ",
    ...(input.portableTokenSignatures ? ["Zachowaj pełny symbol wraz z kodem po znaku ~. Przypadek gramatyczny (np. |GEN) wpisuj po kodzie, tuż przed końcowym nawiasem."] : []),
    "Odpowiadaj wyłącznie symbolami zgodnie z legendą i kluczem powyżej. Odpowiedź wklej potem w Lex Machina („Deanonimizuj plik” przy tym dokumencie) - dane wrócą lokalnie w formach, które wskażesz przypadkami.",
    "",
    input.portableTokenSignatures ? "# DOKUMENT (zanonimizowany)" : `# DOKUMENT (zanonimizowany): ${input.filename}`,
    ...input.chunks.flatMap((chunk) => ["", pages(chunk), chunk.text])
  ].join("\n");
  return exportText.replace(/\[(PII:[A-Z_]+:\d{4})(\\?\|[A-Z]{2,4})?\]/g, (original, token, grammaticalCase) => {
    const signature = input.portableTokenSignatures?.[`[${token}]`];
    return signature ? `[${token}~${signature}${(grammaticalCase ?? "").replace("\\", "")}]` : original;
  });
}

export function modelExportFilename(filename: string): string {
  return `${filename.replace(/\.[^.]+$/, "")}-dla-modelu.txt`;
}
