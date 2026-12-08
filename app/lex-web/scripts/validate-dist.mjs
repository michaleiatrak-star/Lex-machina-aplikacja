import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.cwd(), "dist");

function collect(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? collect(target) : [target];
  });
}

if (!fs.existsSync(root)) {
  throw new Error("dist/ does not exist; run npm run build first.");
}

const files = collect(root).filter((file) =>
  /\.(?:js|css|html|json|map)$/.test(file)
);
const content = files.map((file) => fs.readFileSync(file, "utf8")).join("\n");

const forbidden = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "XAI_API_KEY",
  "PRAWO-HARDGATE.md",
  "# SKILL:",
  "BEGIN PRIVATE KEY",
  "sessionStorage",
  "indexedDB"
];

const required = [
  "127.0.0.1:4317",
  "/api/sessions/execute",
  "/api/providers",
  "/api/documents/review",
  "/api/documents/",
  "/api/cases",
  "/workspace/thread",
  "/workspace/folders",
  "/preview",
  "/open",
  "/api/auth/status",
  "/api/auth/login",
  "/api/auth/bootstrap",
  "/api/auth/lock",
  "/api/auth/logout",
  "/api/auth/recover",
  "/api/auth/recovery-code",
  "/api/auth/password",
  "Utwórz konto właściciela",
  "Zaloguj się",
  "Zablokuj",
  "Wyloguj",
  "Hasło i bezpieczeństwo",
  "Odzyskaj konto kodem odzyskiwania",
  "Zapisz nowy kod odzyskiwania",
  "Wygeneruj nowy kod odzyskiwania",
  "Zmień hasło",
  "1 wątek = 1 sprawa",
  "Sprawy",
  "+ Nowa sprawa",
  "Nazwa sprawy",
  "sygnatura nie jest wymagana",
  "ID katalogu:",
  "Tryb pracy",
  "Automatyczny — prawny router",
  "Mechaniczny — wybierz skill wykonawczy",
  "prawny-router-v3",
  "Dodatkowe skille wykonawcze",
  "Dziedziny prawa",
  "shared",
  "Archiwizuj sprawę",
  "Przywróć z archiwum",
  "Trwałe usunięcie sprawy",
  "Wpisz USUŃ",
  "Usuń sprawę trwale",
  "Archiwalna (tylko odczyt)",
  "przeciągnij pliki tutaj",
  "Otwórz eksplorator",
  "Struktura katalogów",
  "Główny katalog",
  "+ Folder",
  "Podgląd",
  "Otwórz w systemie",
  "Usuń",
  "Foldery to szyfrowana struktura sprawy",
  "Know-how i wzory kancelarii",
  "Know-how kancelarii",
  "Dodaj wiedzę / dokument",
  "OCR automatyczny i anonimizacja per plik",
  "Strony skanowane i zdjęcia przechodzą lokalny OCR",
  // Jeden przepływ (propozycja automatyczna, podgląd z decyzjami, zatwierdzenie pliku)
  // zamiast trybów "Przejrzyj ręcznie" / "Anonimizuj automatycznie" / "Pozostaw bez anonimizacji".
  "Niezatwierdzone",
  "Automatyczna anonimizacja / pseudonimizacja",
  "Wykrywanie automatyczne + Twoje decyzje w podglądzie",
  "Bez anonimizacji (tekst jawny)",
  "Zatwierdź plik",
  "Pliki do ponownego zatwierdzenia",
  "Wykryte automatycznie",
  "Moje decyzje w podglądzie",
  "Końcowa decyzja dla pliku",
  "Zatwierdź decyzje dla",
  "Mapy reidentyfikacji są osobne dla każdego pliku",
  "Fragmenty do analizy AI",
  "Cytowany fragment dokumentu",
  "Przejdź do cytowanego fragmentu",
  "Dokładny cytat zaznaczony w źródle",
  "nie cytuje go dosłownie",
  "DRAFT_PRESENTABLE",
  "Źródła i weryfikacja",
  "VERIFIED",
  "SUPPORTED",
  "Otwórz źródło w przeglądarce",
  "Modele i AI",
  "Wykryto modeli lokalnych:",
  "Odśwież modele lokalne",
  "Zminimalizuj do ikony",
  "Przeciągnij panel",
  "otwórz w przeglądarce",
  "Konfiguracja lokalna"
];

// localStorage: dopuszczony wyłącznie dla niesekretnych wyborów per użytkownik: ostatni model
// (lex.lastUsedModel.<userId>, src/features/chat/last-used-model.ts) i tryb dewelopera
// (lex.developerMode.<userId>, src/features/settings/developer-mode.ts) oraz wykryta/pominięta wersja
// aktualizacji (lex.update.detected, lex.update.skipped, src/features/maintenance/update-prompt.ts) i rozmiar tekstu
// rozmowy (lex.chatTextSize, src/features/settings/text-size.ts). Każdy inny plik źródłowy
// z localStorage albo bundle bez tych kluczy blokuje bramkę.
// Język interfejsu (lex.language, src/i18n.ts): wybór na tym komputerze, bez danych sprawy.
// web-search-setup-prompt.ts: the one-time "set up the web search" flag per user (0.1.83), no secret.
// model-effort.ts: the reasoning effort chosen per user (lex.modelEffort.<userId>), no secret, no case data.
// WorkspaceGuide.tsx: per-account "first steps guide seen" flag (lex-first-steps-v1:<account>), no secret, no case data.
const LOCAL_STORAGE_ALLOWED_SOURCES = new Set(["last-used-model.ts", "developer-mode.ts", "update-prompt.ts", "text-size.ts", "i18n.ts", "web-search-setup-prompt.ts", "model-effort.ts", "WorkspaceGuide.tsx"]);
const sourceRoot = path.resolve(process.cwd(), "src");
const localStorageSources = collect(sourceRoot)
  .filter((file) => /\.(?:ts|tsx)$/.test(file) && !/\.test\.(?:ts|tsx|mjs)$/.test(file))
  .filter((file) => fs.readFileSync(file, "utf8").includes("localStorage"))
  .map((file) => path.basename(file));
const localStorageViolation =
  localStorageSources.some((file) => !LOCAL_STORAGE_ALLOWED_SOURCES.has(file)) ||
  (content.includes("localStorage") && !content.includes("lex.lastUsedModel."));

const exposed = [
  ...forbidden.filter((token) => content.includes(token)),
  ...(localStorageViolation ? ["localStorage"] : [])
];
const missing = required.filter((token) => !content.includes(token));
const pass = exposed.length === 0 && missing.length === 0;

process.stdout.write(JSON.stringify({
  gate: "G14_MATTER_CHAT_WORKSPACE_DOCUMENT_DEEP_LINK_UI",
  result: pass ? "PASS" : "BLOCKED",
  bundleFiles: files.length,
  forbiddenTokensFound: exposed,
  localStorageSources,
  requiredExecutionMarkersMissing: missing,
  localApiReferencePresent: content.includes("127.0.0.1:4317"),
  sessionExecutionEndpointPresent: content.includes("/api/sessions/execute"),
  oneThreadOneCasePresent:
    content.includes("1 wątek = 1 sprawa") &&
    content.includes("/workspace/thread"),
  multiSkillRoutingPresent:
    content.includes("Tryb pracy") &&
    content.includes("Automatyczny — prawny router") &&
    content.includes("Mechaniczny — wybierz skill wykonawczy") &&
    content.includes("Dodatkowe skille wykonawcze") &&
    content.includes("Dziedziny prawa"),
  workspaceLifecyclePresent:
    content.includes("Struktura katalogów") &&
    content.includes("Otwórz w systemie") &&
    content.includes("+ Folder"),
  automaticOcrPerFilePrivacyPresent:
    content.includes("OCR automatyczny i anonimizacja per plik") &&
    content.includes("Zatwierdź plik") &&
    content.includes("Automatyczna anonimizacja / pseudonimizacja") &&
    content.includes("Mapy reidentyfikacji są osobne dla każdego pliku"),
  multiFilePrivacyBatchPreviewPresent:
    content.includes("Pliki do ponownego zatwierdzenia") &&
    content.includes("Wykryte automatycznie") &&
    content.includes("Moje decyzje w podglądzie") &&
    content.includes("Końcowa decyzja dla pliku") &&
    content.includes("Zatwierdź decyzje dla"),
  documentDeepLinksPresent:
    content.includes("Cytowany fragment dokumentu") &&
    content.includes("Dokładny cytat zaznaczony w źródle"),
  browserLinksPresent:
    content.includes("Otwórz źródło w przeglądarce") &&
    content.includes("otwórz w przeglądarce"),
  caseLifecyclePresent:
    content.includes("Archiwizuj sprawę") &&
    content.includes("Usuń sprawę trwale"),
  verificationUiPresent:
    content.includes("Źródła i weryfikacja") &&
    content.includes("VERIFIED") &&
    content.includes("SUPPORTED")
}, null, 2) + "\n");

if (!pass) process.exitCode = 1;