import { describe, expect, it } from "vitest";
import { friendlyError, manualUpdateInstruction, manualUpdateReleaseUrl } from "./MaintenancePanel.js";
import { applicationUpdateError } from "./application-update-messages.js";
import { currentLocale, loadLocale } from "../../i18n";
import { ApiError, type UpdateStatusResponse } from "../../api.js";

const status: UpdateStatusResponse = {
  currentVersion: "0.1.41",
  status: "AVAILABLE",
  checkedAt: "2026-10-10T00:00:00Z",
  latestVersion: "0.1.42",
  releaseUrl: "https://github.com/michaleiatrak-star/Lex-machina-aplikacja/releases/tag/v0.1.42"
};

describe("manualUpdateReleaseUrl (macOS: update by opening the new .pkg)", () => {
  it("opens the discovered release page when the runtime asks for a manual install", () => {
    const error = new ApiError("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED", 409);
    expect(manualUpdateReleaseUrl(error, status)).toBe(status.releaseUrl);
  });

  it("does nothing for other errors or without a release page", () => {
    expect(manualUpdateReleaseUrl(new ApiError("APPLICATION_UPDATE_NOT_AVAILABLE", 409), status)).toBeNull();
    expect(
      manualUpdateReleaseUrl(new ApiError("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED", 409), {
        ...status,
        releaseUrl: undefined
      })
    ).toBeNull();
    expect(manualUpdateReleaseUrl(new ApiError("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED", 409), null)).toBeNull();
  });

  it("offers manual installation if the app folder cannot be updated", () => {
    expect(manualUpdateReleaseUrl("APPLICATION_UPDATE_PERMISSION_REQUIRED", status)).toBe(status.releaseUrl);
  });

  it("accepts only an https GitHub release page", () => {
    const error = new ApiError("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED", 409);
    for (const releaseUrl of [
      "http://github.com/owner/repo/releases/tag/v1",
      "https://github.com.evil.example/owner/repo/releases/tag/v1",
      "https://github.com/owner/repo/archive/v1.zip",
      "javascript:alert(1)"
    ]) {
      expect(manualUpdateReleaseUrl(error, { ...status, releaseUrl })).toBeNull();
    }
  });
});

describe("manualUpdateInstruction", () => {
  it("names the installer of the user's system", () => {
    expect(manualUpdateInstruction("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toContain(".pkg");
    const windows = manualUpdateInstruction("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/141.0");
    expect(windows).toContain("Online-x64-Setup.exe");
    expect(windows).not.toMatch(/SmartScreen|Uruchom mimo to/u);
  });
});

describe("MaintenancePanel friendlyError", () => {
  it("brak instalatora w wydaniu nie jest opisywany jako błąd Authenticode", () => {
    const text = friendlyError(new Error("APPLICATION_UPDATE_INSTALLER_NOT_VERIFIED"));
    expect(text).toContain("nie zawiera instalatora");
    expect(text).not.toContain("Authenticode");
  });

  it("błędy podpisu nadal wskazują politykę Authenticode", () => {
    expect(friendlyError(new Error("APPLICATION_UPDATE_SIGNER_NOT_TRUSTED"))).toContain("Authenticode");
  });

  it("blokada kanału skilli przez politykę podpisu ma własny komunikat", () => {
    expect(friendlyError(new Error("SKILL_CHANNEL_SIGNED_POLICY_BLOCKED"))).toContain("podpisanych skilli");
  });
});

describe("application update messages", () => {
  it("explains an interrupted connection and another window's download", () => {
    expect(applicationUpdateError(new ApiError("UPDATE_ASSET_CONNECTION_INTERRUPTED", 502))).toContain("Połączenie zostało przerwane");
    expect(applicationUpdateError(new ApiError("APPLICATION_UPDATE_IN_PROGRESS", 409))).toContain("innym oknie");
  });

  it("explains which action resolves each restart blocker in Polish and English", async () => {
    const previousLocale = currentLocale();
    try {
      await loadLocale("pl");
      expect(applicationUpdateError("DOCUMENT_COMPONENTS_IN_PROGRESS")).toContain("„Uruchom ponownie i zaktualizuj”");
      expect(applicationUpdateError("APPLICATION_UPDATE_RESTART_UNAVAILABLE")).toContain("uprawnienia administratora");
      await loadLocale("en");
      expect(applicationUpdateError("DOCUMENT_COMPONENTS_IN_PROGRESS")).toBe("Wait for the document tools to finish. When the update is ready, choose Restart and update.");
      expect(applicationUpdateError("APPLICATION_UPDATE_RESTART_UNAVAILABLE")).toBe("The restart could not be started. Check that your account has administrator permissions in Lex Machina and try again.");
    } finally {
      await loadLocale(previousLocale);
    }
  });

  it("uses a plain message for unfamiliar installer errors", () => {
    expect(applicationUpdateError("RAW_NATIVE_UPDATE_ERROR")).not.toContain("RAW_NATIVE_UPDATE_ERROR");
  });
});

describe("koniec sesji w ustawieniach (2026-12-20)", () => {
  it("AUTHENTICATION_REQUIRED i wygaśnięcie sesji to komunikat o ponownym logowaniu, nie kod", () => {
    for (const code of ["AUTHENTICATION_REQUIRED", "SESSION_IDLE_EXPIRED", "SESSION_OVERALL_EXPIRED", "SESSION_REVOKED"]) {
      const text = friendlyError(new ApiError(code, 401));
      expect(text).not.toContain(code);
      expect(text).toContain("Zaloguj się ponownie");
    }
  });

  it("ponowne zalogowanie powiadamia zachowaną aplikację, by wczytała dane od nowa", async () => {
    const { notifyAuthRestored, onAuthRestored } = await import("../../api.js");
    const had = "window" in globalThis;
    if (!had) (globalThis as { window?: unknown }).window = new EventTarget();
    let calls = 0;
    const stop = onAuthRestored(() => {
      calls += 1;
    });
    notifyAuthRestored();
    stop();
    notifyAuthRestored();
    if (!had) delete (globalThis as { window?: unknown }).window;
    expect(calls).toBe(1);
  });
});
