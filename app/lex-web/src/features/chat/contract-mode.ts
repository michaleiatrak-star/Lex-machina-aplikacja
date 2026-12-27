import type { ContractAnalysisMode } from "../../api.js";

export const CONTRACT_MODES: Array<{ mode: ContractAnalysisMode; label: string; hint: string }> = [
  { mode: "ANALYSIS", label: "Analiza umowy", hint: "ocena zapisów, ryzyk i stron" },
  { mode: "REDACTION", label: "Redakcja", hint: "poprawki istniejącej umowy" },
  { mode: "DRAFT", label: "Nowy projekt", hint: "projekt umowy od podstaw" },
  { mode: "SUPPLEMENT", label: "Uzupełnienie / aneks", hint: "dopisanie postanowień" }
];

// The mode a request most likely means; the user still confirms it with one click.
// analizator-umow-v1 modes: TRYB 1 ANALIZA (also "is it correct / lawful"), TRYB 2 REDAKCJA
// (corrections of an existing document), TRYB 3 DRAFT (a new document), TRYB 4 UZUPEŁNIENIE.
// "poprawność", "poprawny" ask whether the document is correct: analysis, not redaction.
const ANALYSIS_VERB = /(?<![\p{L}])(?:przeanalizuj|analiz\p{L}*|oceń|ocen\p{L}*|sprawdź|sprawdz|zweryfikuj|weryfik\p{L}*|poprawnoś\p{L}*|poprawnos\p{L}*|poprawn[yaeio]\p{L}*|zgodn\p{L}*\s+z\s+prawem|spójnoś\p{L}*|wskaż|ryzyk\p{L}*|wadliw\p{L}*|abuzywn\p{L}*|czy\s+(?:mogę|moge|warto)\s+podpisać|korzystn\p{L}*)/iu;
const DRAFT_VERB = /(?<![\p{L}])(?:napisz|przygotuj|sporządź|stwórz|opracuj|wygeneruj|utwórz|sformułuj|dodaj|dopisz)/iu;

const ASSESSMENT = /(?<![\p{L}])(?:przeanalizuj|analiz\p{L}*|oceń|ocen\p{L}*|sprawdź|zweryfikuj|opini\p{L}*|przegląd\p{L}*)(?![\p{L}])/iu;
const SUPPLEMENT_REQUEST =
  /(?<![\p{L}])(?:dodaj|dołóż|wprowadź|wstaw)\s+(?:do\s+(?:\p{L}+\s+){0,2}(?:umow|kontrakt|regulamin|porozumieni)\p{L}*\s+)(?!zmian|popraw)\p{L}|(?<![\p{L}])(?:potrzebuj\p{L}*|chc[ęe]|chciał\p{L}*|zrób|potrzebn\p{L}*)\s+(?:\p{L}+\s+){0,2}aneks\p{L}*|(?<![\p{L}])(?:napisz|przygotuj|sporządź|zrób|potrzebuj\p{L}*|chc[ęe])\s+(?:\p{L}+\s+){0,2}porozumieni\p{L}*\s+(?:zmieniając|w\s+sprawie\s+zmian)\p{L}*/iu;
const CHANGE_REQUEST =
  /(?<![\p{L}])(?:zmień|usuń|skróć|skreśl|wykreśl|nanieś|przerób|uprość|złagodź|zaostrz|zamień|zastąp|(?:wprowadź|zaproponuj|zaznacz|nanieś)\s+(?:\p{L}+\s+){0,2}(?:zmian|popraw)\p{L}*|(?:proszę\s+o|chc[ęe])\s+(?:zmian[ęy]|zmienić|usunąć|usunięcie|skrócić|skrócenie|wprowadzenie\s+(?:zmian|popraw)\p{L}*)|tryb\p{L}*\s+śledzenia)(?![\p{L}])/iu;
// "Zrób NDA", "Potrzebuję umowy najmu", "Chcę wzór ugody"; not "chcę podpisać umowę", "potrzebuję wypowiedzenia umowy".
const DRAFT_REQUEST =
  /(?<![\p{L}])(?:zrób|daj|potrzebuj\p{L}*|potrzebn\p{L}*|chc[ęe]|chciał\p{L}*|napisz|przygotuj|sporządź|stwórz|opracuj|wygeneruj|utwórz)\s+(?:(?!\p{L}+ć(?!\p{L})|(?:pomoc|wypowiedz|rozwiąz|odstąp|porad|informacj|wyjaśn)\p{L}*|do(?!\p{L}))\p{L}+\s+){0,3}(?:umow\p{L}*|umów|ugod\p{L}*|NDA|testament\p{L}*|wzór|wzoru|kontrakt\p{L}*|regulamin\p{L}*|pełnomocnictw\p{L}*|list\p{L}*\s+intencyjn\p{L}*)(?![\p{L}])/iu;

export function suggestedContractMode(text: string): ContractAnalysisMode {
  // An annex or a clause to add: only when it is asked for, not when an existing annex is assessed.
  // "Dodaj do tej umowy karę umowną", "Potrzebuję aneksu", "porozumienie zmieniające" (2026-12-22: read as analysis).
  if (SUPPLEMENT_REQUEST.test(text)) return "SUPPLEMENT";
  // "NIP i KRS uzupełnimy sami" says who fills the fields of a new contract; it asks for no supplement.
  if (/(?<![\p{L}])(?:uzupełni(?:j|ć|eni|on)\p{L}*|dopisz\p{L}*|dodaj\s+(?:\p{L}+\s+)?(?:klauzul|postanowie|zapis)\p{L}*)/iu.test(text) ||
      (/(?<![\p{L}])aneks\p{L}*/iu.test(text) && DRAFT_VERB.test(text))) return "SUPPLEMENT";
  if (/(?<![\p{L}])(?:zredaguj|przeredaguj|popraw(?!n)\p{L}*|redakcj\p{L}*|przeformułuj|skoryguj|korekt\p{L}*|napraw\p{L}*|dostosuj)/iu.test(text)) return "REDACTION";
  // "Zmień § 5", "Usuń karę umowną", "Zaproponuj zmiany do umowy", "Zaznacz zmiany w trybie śledzenia"; an assessment
  // asked for ("Przeanalizuj i zaproponuj zmiany") and a question ("co zmienić?") stay an analysis.
  if (CHANGE_REQUEST.test(text) && !ASSESSMENT.test(text)) return "REDACTION";
  // "Wygeneruj profesjonalne pismo dotyczące powierzenia rekrutacji", "Przygotuj umowę najmu", "Napisz politykę prywatności": a new document.
  if (/(?<![\p{L}])(?:napisz|przygotuj|sporządź|stwórz|opracuj|wygeneruj|utwórz|sformułuj|projekt\p{L}*)\s+(?:\p{L}+\s+){0,3}(?:umow|umów|porozumieni|kontrakt|regulamin|pism|dokument|polityk|uchwał|statut|protokoł|protokół|klauzul\p{L}*\s+informacyjn)\p{L}*/iu.test(text) && !/(?<![\p{L}])(?:przeanalizuj|analiz\p{L}*|oceń|sprawdź)/iu.test(text)) return "DRAFT";
  if (DRAFT_REQUEST.test(text) && !ASSESSMENT.test(text)) return "DRAFT";
  return "ANALYSIS";
}

// An unambiguous request to analyse or check a document (no drafting, editing or supplementing):
// the mode is set without asking. Anything else waits for the user's choice.
// A question about a document one received ("W załączniku wezwanie do zapłaty, które dostałem.
// Co mi grozi?", C12-002): it asks for an assessment, not a new or edited document.
const QUESTION_ABOUT_DOCUMENT = /(?<![\p{L}])(?:dostał\p{L}*|otrzymał\p{L}*|przyszł\p{L}*|co\s+mi\s+grozi|czy\s+(?:muszę|musze|mogę|moge|powinien\p{L}*|należy|to\s+jest|jest\s+zasadn\p{L}*)|zasadn\p{L}*|konsekwencj\p{L}*)/iu;

export function automaticContractMode(text: string): ContractAnalysisMode | null {
  if (suggestedContractMode(text) !== "ANALYSIS") return null;
  return (ANALYSIS_VERB.test(text) || QUESTION_ABOUT_DOCUMENT.test(text)) &&
    !/(?<![\p{L}])(?:napisz|sporządź|stwórz|zredaguj|przeredaguj|popraw(?!n)|dopisz|aneks\p{L}*\s+(?:do|dla))/iu.test(text)
    ? "ANALYSIS"
    : null;
}
