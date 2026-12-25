import type { ProviderId } from "./providers/types.js";
import type { ProviderGateway } from "./providers/gateway.js";

/**
 * The Word file laid out by the model (Settings: "Plik Word składa: model"), as the chat's docx skill does
 * with a template: its styles, and word/document.xml written anew. The model writes the paragraphs' XML with
 * numbers where the text goes; the application puts the text in and restores the data. So the model reads no
 * word of the letter (legal_document_worker.py masks both the letter and the template's sample), cannot change
 * one, and does not write the letter a second time.
 */
export type DocxLayoutOutline = {
  documentType: string;
  styles: Array<Record<string, unknown>>;
  sample: Array<Record<string, unknown>>;
  units: Array<Record<string, unknown> & { n: number }>;
};

/** Null: the application lays the file out. problem: why the file rendered from the last answer was refused. */
export type DocxLayoutComposer = (outline: DocxLayoutOutline, previous?: { xml: string; problem: string }) => Promise<string | null>;

const SYSTEM = [
  "Składasz plik Word (.docx) według wzoru kancelarii: rozpakowany wzór zachowuje style, nagłówek i stopkę, a Ty piszesz od nowa treść word/document.xml.",
  "Dostajesz: STYLE wzoru, PRÓBKĘ akapitów wzoru w kolejności i CZĘŚCI dokumentu do ułożenia. Litery w tekstach są zamienione na x, cyfry na 0: liczy się rola i kształt akapitu.",
  "",
  "Odpowiadasz wyłącznie elementami <w:p> w kolejności dokumentu, bez komentarza i bez bloku kodu. Zasady:",
  "1. W miejscu treści wpisujesz numer części: <w:p><w:pPr><w:pStyle w:val=\"ID\"/></w:pPr><w:r><w:t>{{P1}}</w:t></w:r></w:p>. Własnego tekstu nie piszesz.",
  "2. Każda część występuje dokładnie raz, w kolejności numerów. Kolejne części o tym samym układzie zapisujesz jednym akapitem z zakresem: {{P7-12}}.",
  "3. w:pStyle tylko z podanych STYLÓW (pole id). Formatowanie bezpośrednie dodajesz tam, gdzie ma je odpowiedni akapit PRÓBKI, a styl go nie daje.",
  "4. Dozwolone w w:pPr: pStyle, keepNext, keepLines, pageBreakBefore, spacing, ind, jc. Dozwolone w w:rPr: rFonts, b, i, caps, smallCaps, color, sz, szCs, u.",
  "5. Lista, tabela, spis treści i podział strony (type: list, table, toc, page_break) to jedna część każda: numery, punktory i komórki wstawia aplikacja.",
  "6. Pusty akapit <w:p/> tylko tam, gdzie wzór oddziela nim części.",
  "7. Tytuł, miejscowość i data, adresat, strony, nagłówki, treść i podpis mają wyglądać tak, jak ich odpowiedniki we wzorze. Nagłówek nie zostaje sam na dole strony (keepNext), podpis się nie rozdziela (keepLines)."
].join("\n");

export function docxLayoutPrompt(outline: DocxLayoutOutline, previous?: { xml: string; problem: string }): string {
  const lines = (items: unknown[]) => items.map((item) => JSON.stringify(item)).join("\n");
  return [
    `RODZAJ DOKUMENTU: ${outline.documentType}`,
    `STYLE WZORU:\n${lines(outline.styles)}`,
    `PRÓBKA WZORU:\n${lines(outline.sample)}`,
    `CZĘŚCI DOKUMENTU (P1–P${outline.units.length}):\n${lines(outline.units)}`,
    ...(previous ? [`POPRZEDNIA ODPOWIEDŹ:\n${previous.xml}`, `ODRZUCONA: ${previous.problem}\nOddaj cały układ jeszcze raz, poprawiony.`] : [])
  ].join("\n\n");
}

/** The paragraphs of an answer, without a code fence or words around them. */
export function docxLayoutXml(answer: string): string | null {
  const start = answer.search(/<w:(?:document|body|p)[\s>/]/u);
  const end = Math.max(answer.lastIndexOf("</w:p>") + 6, answer.lastIndexOf("<w:p/>") + 6, answer.lastIndexOf("</w:body>") + 9);
  return start >= 0 && end > start ? answer.slice(start, end) : null;
}

export function modelDocxLayout(gateway: Pick<ProviderGateway, "stream">, target: { provider: ProviderId; model: string }, timeoutMs = 180_000): DocxLayoutComposer {
  return async (outline, previous) => {
    const response = await gateway.stream(target.provider, {
      model: target.model,
      systemPrompt: SYSTEM,
      messages: [{ role: "user", content: docxLayoutPrompt(outline, previous) }],
      reasoning: "none",
      accountContinuity: "none",
      abortSignal: AbortSignal.timeout(timeoutMs)
    });
    return docxLayoutXml(response.fullText);
  };
}
