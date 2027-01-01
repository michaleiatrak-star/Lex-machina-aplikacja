import { ApiError, type UpdateStatusResponse } from "../../api.js";
import { t } from "../../i18n";

function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error);
}

export function friendlyError(error: unknown): string {
  const code = errorCode(error);

  if (/^(?:AUTHENTICATION_REQUIRED|SESSION_(?:IDLE_EXPIRED|OVERALL_EXPIRED|REVOKED))$/u.test(code)) {
    return t("Sesja wygasła albo usługa aplikacji została uruchomiona ponownie. Zaloguj się ponownie: dane zostaną wczytane od nowa.");
  }

  if (code.includes("DOCUMENT_COMPONENTS_IN_PROGRESS")) {
    return t("Poczekaj, aż narzędzia do dokumentów zakończą pracę. Gdy aktualizacja będzie gotowa, wybierz „Uruchom ponownie i zaktualizuj”.");
  }
  if (code.includes("APPLICATION_UPDATE_RESTART_UNAVAILABLE")) {
    return t("Nie można rozpocząć ponownego uruchomienia. Sprawdź, czy Twoje konto ma uprawnienia administratora w Lex Machina, i spróbuj ponownie.");
  }
  if (code.includes("APPLICATION_UPDATE_IN_PROGRESS")) {
    return t("Aktualizacja jest pobierana w innym oknie aplikacji. Poczekaj na zakończenie pobierania.");
  }
  if (code.includes("UPDATE_ASSET_CONNECTION_INTERRUPTED")) {
    return t("Połączenie zostało przerwane podczas pobierania. Sprawdź połączenie i spróbuj ponownie.");
  }
  if (/APPLICATION_UPDATE_(?:RECEIPT_|INSTALLER_(?:MISSING|READ_FAILED)|SHA256_MISMATCH)/u.test(code)) {
    return t("Przygotuj aktualizację ponownie, aby pobrać i sprawdzić pliki instalatora.");
  }

  if (code.includes("APPLICATION_UPDATE_PERMISSION_REQUIRED")) {
    return t("Lex Machina nie może zapisać zmian w folderze aplikacji. Zainstaluj aktualizację ze strony wydania.");
  }
  if (/APPLICATION_UPDATE_(?:PACKAGE|BUNDLE)_INVALID/u.test(code)) {
    return t("Pobrana aktualizacja nie przeszła sprawdzenia. Pobierz ją ponownie.");
  }
  if (code.includes("APPLICATION_UPDATE_RESTART_FAILED")) {
    return t("Nie udało się ponownie uruchomić Lex Machina. Otwórz aplikację z menu systemu.");
  }
  if (code.includes("APPLICATION_UPDATE_ALREADY_RUNNING")) {
    return t("Aktualizacja już trwa. Poczekaj na ponowne uruchomienie aplikacji.");
  }
  if (/UPDATE_ASSET_HASH|UPDATE_ASSET_SIZE|UPDATE_ASSET_RANGE/.test(code)) {
    return t("Pobrane pliki są niekompletne lub uszkodzone. Spróbuj pobrać aktualizację ponownie.");
  }
  if (/UPDATE_ASSET_DOWNLOAD|fetch failed|Failed to fetch|TimeoutError|AbortError/.test(code)) {
    return t("Pobieranie zostało przerwane. Sprawdź połączenie z internetem i spróbuj ponownie.");
  }
  // The update runner (PowerShell) ended at once: it never ran the update script.
  if (code.startsWith("APPLICATION_UPDATE_RUNNER_EXITED")) {
    const detail = code.split(":").slice(2).join(":").trim();
    return (
      t("Instalator aktualizacji nie mógł się uruchomić: Windows zatrzymał skrypt aktualizacji (najczęściej zasady wykonywania ") +
      t("skryptów PowerShell ustawione przez administratora albo program antywirusowy). Aplikacja pozostaje bez zmian. ") +
      t("Zainstaluj nową wersję instalatorem ze strony wydania; szczegóły: %LOCALAPPDATA%\\LexMachina\\update-runner-start.log") +
      (detail ? ` (${detail.slice(0, 300)})` : "")
    );
  }
  if (code === "SKILL_CHANNEL_SIGNED_POLICY_BLOCKED") {
    return t("Polityka bezpieczeństwa wymaga podpisanych skilli, a kanał repozytorium nie jest podpisany — odświeżenie z kanału jest zablokowane.");
  }
  // Wydanie bez instalatora dla tego systemu (z sumą SHA-256 GitHub), nie błąd podpisu.
  if (code === "APPLICATION_UPDATE_INSTALLER_NOT_VERIFIED") {
    return t("Najnowsze wydanie nie zawiera instalatora dla tego systemu (z sumą SHA-256) — aktualizacji nie można pobrać z poziomu programu.");
  }
  if (
    code.includes("SIGNER_POLICY_MISSING") ||
    code.includes("SIGNER_NOT_TRUSTED") ||
    code.includes("SIGNATURE_INVALID") ||
    code.includes("NOT_VERIFIED")
  ) {
    return t("Aktualizacja programu jest zablokowana przez politykę bezpieczeństwa: produkcyjny podpis Authenticode nie został jeszcze poprawnie skonfigurowany albo nie przeszedł weryfikacji.");
  }
  if (
    code.includes("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED") ||
    code.includes("APPLICATION_UPDATE_PLATFORM_UNSUPPORTED")
  ) {
    return t("Aplikację aktualizuje się instalatorem ze strony wydania: pobierz najnowszy instalator Lex Machina (Windows: Online-x64-Setup.exe, macOS: .pkg, Linux: .deb) i uruchom go (dane i ustawienia zostają).");
  }
  if (code === "APPLICATION_UPDATE_NOT_AVAILABLE") {
    return t("Brak nowszej wersji programu do pobrania.");
  }
  if (code === "SKILL_UPDATE_NOT_AVAILABLE") {
    return t("Brak nowszego pakietu skilli do zastosowania.");
  }
  return code;
}

export function applicationUpdateError(problem: unknown): string {
  const message = friendlyError(problem);
  return message === errorCode(problem)
    ? t("Nie udało się zaktualizować aplikacji. Spróbuj ponownie.")
    : message;
}

export function manualUpdateInstruction(userAgent: string): string {
  return /Mac OS X|Macintosh/i.test(userAgent)
    ? t("Otworzono stronę wydania w przeglądarce: pobierz plik .pkg dla macOS (Apple silicon) i uruchom go. Dane i ustawienia zostają.")
    : /Linux/i.test(userAgent)
    ? t("Otworzono stronę wydania w przeglądarce: pobierz plik .deb dla Linuksa i zainstaluj go. Dane i ustawienia zostają.")
    : t("Na stronie wydania pobierz instalator Online-x64-Setup.exe dla Windows i uruchom go. Dane i ustawienia zostają.");
}

/**
 * When the runtime requires a manual installation, offer the verified release page.
 */
export function manualUpdateReleaseUrl(
  error: unknown,
  status: Pick<UpdateStatusResponse, "releaseUrl"> | null
): string | null {
  const code = errorCode(error);
  const url = status?.releaseUrl;
  if (
    !/APPLICATION_UPDATE_(?:MANUAL_INSTALL_REQUIRED|PERMISSION_REQUIRED)/u.test(code) ||
    !url ||
    !/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/releases\/[^\s]*$/.test(url)
  ) {
    return null;
  }
  return url;
}

export async function openReleasePage(url: string): Promise<void> {
  const internals = (
    window as Window & {
      __TAURI_INTERNALS__?: {
        invoke?: (
          command: string,
          args?: Record<string, unknown>
        ) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (internals?.invoke) {
    await internals.invoke("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

