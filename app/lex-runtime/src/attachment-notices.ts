// Attachments that cannot be used are left out of the message with a notice instead of a refusal.
// Access and privacy failures (CASE_ACCESS_DENIED, SHAREABLE_PROTECTED_TEXT_REQUIRED) are not here: they still fail.

export type SkippedAttachment = { documentId: string; position: number; code: string };

export const SKIPPABLE_ATTACHMENT_ERRORS: ReadonlySet<string> = new Set([
  "DOCUMENT_NOT_REVIEWED",
  "UNKNOWN_LOCAL_DOCUMENT",
  "DOCUMENT_NOT_FINALIZED",
  "INVALID_DOCUMENT_CHUNK_SELECTION",
  "UNKNOWN_DOCUMENT_CHUNK"
]);

const REASONS: Record<string, string> = {
  DOCUMENT_NOT_REVIEWED: "nie przejrzano go przed wysłaniem do modelu poza komputerem (otwórz podgląd dokumentu i zatwierdź go)",
  UNKNOWN_LOCAL_DOCUMENT: "nie ma go już na tym komputerze (dodaj plik ponownie)",
  DOCUMENT_NOT_FINALIZED: "jego przetwarzanie nie zostało zakończone (poczekaj na koniec wczytywania)",
  INVALID_DOCUMENT_CHUNK_SELECTION: "wybrano nieprawidłowe fragmenty (wybierz je ponownie)",
  UNKNOWN_DOCUMENT_CHUNK: "wybranych fragmentów już w nim nie ma (wybierz je ponownie)"
};

export const ATTACHMENT_NOTICES = {
  skipped: (items: readonly SkippedAttachment[], total: number): string =>
    `Uwaga: odpowiadam bez ${items.length === 1 ? "jednego z załączonych dokumentów" : `${items.length} z ${total} załączonych dokumentów`}: ` +
    items.map((item) => `dokument nr ${item.position}: ${REASONS[item.code] ?? "nie udało się go wczytać"}`).join("; ") +
    ". Po usunięciu przyczyny wyślij wiadomość ponownie, jeśli treść tego dokumentu jest potrzebna.",
  manualTrimmed: (trimmed: { budgetTokens: number; neededTokens: number }): string =>
    `Uwaga: wybrane przez Ciebie dokumenty nie mieszczą się w oknie modelu w całości (potrzeba ok. ${trimmed.neededTokens} tokenów, ` +
    `miejsca jest ok. ${trimmed.budgetTokens}). Odpowiadam na podstawie ich początkowej części; to, co dotarło do modelu, widać pod odpowiedzią. ` +
    `Aby objąć resztę, wybierz mniej fragmentów albo zapytaj o dalszą część osobno.`,
  // The document to change was taken from the case's files: the user sees which one.
  editTargets: (names: readonly string[], others: number): string =>
    names.length === 1
      ? `Pismo do zmiany z akt sprawy: ${names[0]} (dołączono w całości).`
      : `Do prośby pasują z akt sprawy: ${names.join("; ")}${others ? ` i ${others} starszych` : ""} (dołączono w całości). Jeśli chodzi o inny dokument, podaj jego nazwę albo załącz go do wiadomości.`,
  editUnreviewed: (names: readonly string[]): string =>
    `Uwaga: nie mogę zmienić pisma z akt, bo nie zatwierdzono jeszcze jego podglądu: ${names.join("; ")}. Otwórz podgląd pliku, zatwierdź go i wyślij wiadomość ponownie.`,
  editUnread: (names: readonly string[], shown = 5): string =>
    `Uwaga: w aktach nie ma odczytanego pisma pasującego do prośby, a te pliki czekają na odczytanie lub zatwierdzenie: ${names.slice(0, shown).join("; ")}${names.length > shown ? ` (i ${names.length - shown} więcej)` : ""}. Jeśli chodzi o któryś z nich, zatwierdź go w aktach i wyślij wiadomość ponownie.`,
  overLimit: (limit: number, left: number, searched = 0): string =>
    `Uwaga: do jednej wiadomości można dołączyć w całości najwyżej ${limit} dokumentów. Pierwsze ${limit} dołączono w całości; ` +
    (searched > 0
      ? `z pozostałych (${left}) ${searched === left ? "wszystkie" : searched} z tej sprawy przeszukano i dołączono ich fragmenty najbliższe pytaniu` +
        (searched < left ? `, a ${left - searched} spoza tej sprawy pominięto` : "") +
        `. Jeśli potrzebna jest całość któregoś z nich, dołącz go w kolejnej wiadomości.`
      : `pominięto ${left === 1 ? "ostatni" : `${left} ostatnich`}. Pozostałe dołącz w kolejnej wiadomości albo dodaj je do akt sprawy, aby system sam wybrał potrzebne fragmenty.`)
} as const;
