// Odczyt PDF t.j. dla serwera MCP skilli (isap_tekst): te same funkcje co RAG aplikacji.
export { joinLineItems, documentBodySize, SMALL_LINE_MARK } from "../src/pdf-text-extractor.js";
export { stripPdfPageHeaders, documentWords, repairDzuPdfEncoding, splitArticles, splitParagraphs, checkArticleExtraction } from "../src/core-law-index.js";
export { extractPageFootnotes, stripTrailingHeadings, articleFootnotes, articleWording, hasPendingWording } from "../src/core-law-footnotes.js";
export { normalizeArticleId } from "../src/source-anchor.js";
