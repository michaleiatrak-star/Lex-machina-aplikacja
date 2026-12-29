import { documentFormalitiesWarning } from "./document-formalities.js";
import { letterFormalitiesWarning } from "./letter-formalities.js";
import { activeCountry } from "./jurisdiction.js";
import type { LegalDocumentAst } from "./legal-document-ast.js";

// Not a field: an alias of the anonymizer, a document reference, an editorial "[...]" or "[sic]", a verification marker.
const FIELD = /\[(?!(?:LM)?PII:|LEXDOC(?:REF)?:|[Ss][Ii][Cc]\]|(?:\.\.\.|\u2026)\]|(?:VER(?:-FRAGMENT|-TREŚĆ)?|KALIBRACJA|BLOKADA|KOTWICA-TEKSTOWA|KOTWICA-URZĘDOWA|TREŚĆ|NIEWERYFIKOWANE|CASE-QUOTE|CASE-SUPPORT|ŹRÓDŁO BRZMIENIA|PRZEPIS ODCZYTANY[^:\]\r\n]*)(?::[^\]\r\n]*)?\])[^\[\]\r\n]{1,48}\]/gu;
// Longer fields the drafting rules use: "[UZUPEŁNIJ: …]", the court the application could not decide.
const LONG_FIELD = /\[(?:UZUPEŁNIJ|Sąd do ustalenia|SĄD DO SPRAWDZENIA)\b[^\[\]\r\n]{0,240}\]/giu;
const COURT_FIELD = /\[(?:Sąd do ustalenia|SĄD DO SPRAWDZENIA)\b/iu;
// Documents filed or sent under someone's name end with a signature.
const SIGNED_TYPES = new Set(["pleading", "letter", "contract"]);

/** How many fields to fill in a text has ("[Kwota]", "[UZUPEŁNIJ: …]"), without markers and aliases. */
export function countFields(text: string): number {
  return (text.match(LONG_FIELD) ?? []).length + (text.replace(LONG_FIELD, "").match(FIELD) ?? []).length;
}

/**
 * What the user should check before using the file - never a reason to
 * refuse it: fields left in square brackets ([Kwota], [Miejscowość, data]),
 * a missing title, a missing signature block.
 */
export function documentCompletenessWarnings(ast: LegalDocumentAst, text: string): string[] {
  const warnings: string[] = [];
  if (COURT_FIELD.test(text)) {
    warnings.push("sąd nie jest ustalony: podaj pełny adres strony, według którego ustala się właściwość (z numerem budynku), albo wpisz sąd");
  }
  const fields = [...new Set([...(text.match(LONG_FIELD) ?? []), ...(text.match(FIELD) ?? [])])].filter((field) => !COURT_FIELD.test(field));
  const blanks = (text.match(/⬛+/gu) ?? []).length;
  if (blanks) warnings.push(`puste pola ⬛ do wypełnienia: ${blanks}`);
  if (fields.length) {
    warnings.push(`pola do uzupełnienia: ${fields.slice(0, 10).join(", ")}${fields.length > 10 ? ` i ${fields.length - 10} innych` : ""}`);
  }
  const titled = Boolean(ast.title?.length) || ast.blocks.some((block) => block.type === "heading" && block.level === 1);
  if (!titled) warnings.push("brak tytułu pisma");
  // The parties of a contract sign on their lines ("Zamawiający: ………"), side by side in a table, or before its attachments.
  const contractLines =
    ast.documentType === "contract" &&
    (/(?:…|\.{3}|_){4,}/u.test(text) || ast.blocks.some((block) => block.type === "table" && /…{6,}|_{6,}|\.{10,}/u.test(JSON.stringify(block))));
  if (SIGNED_TYPES.has(ast.documentType) && !contractLines && !ast.blocks.some((block) => block.type === "signature")) {
    warnings.push("brak bloku podpisu");
  }
  const options = { signature: false };
  const formalities = activeCountry() !== "PL" ? null : ((ast.documentType === "contract" ? null : letterFormalitiesWarning(text, options)) ?? documentFormalitiesWarning(text, options));
  if (formalities) warnings.push(formalities);
  return warnings;
}
