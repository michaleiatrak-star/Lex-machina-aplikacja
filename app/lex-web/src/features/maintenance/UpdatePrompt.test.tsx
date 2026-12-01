import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createApplicationUpdateFlow, type ApplicationUpdateState } from "./application-update-flow.js";
import { useApplicationUpdate } from "./ApplicationUpdateProvider.js";

vi.mock("./ApplicationUpdateProvider.js", () => ({ useApplicationUpdate: vi.fn() }));

const receipt = { version: "0.1.47", receiptToken: "test-receipt" };
const flow = createApplicationUpdateFlow({ download: async () => receipt, install: async () => {} });

function showUpdateState(state: ApplicationUpdateState) {
  vi.mocked(useApplicationUpdate).mockReturnValue({
    state,
    flow,
    receipt: "receipt" in state ? state.receipt : null,
    progress: { phase: "downloading", received: 1_048_576, total: 2_097_152 },
    busy: state.phase === "preparing" || state.phase === "installing"
  });
}

vi.mock("./update-prompt.js", async (original) => ({
  ...(await original<typeof import("./update-prompt.js")>()),
  updateStore: () => null,
  startupUpdate: () => ({ version: "0.1.47", releaseUrl: "https://github.com/michaleiatrak-star/Lex-machina-aplikacja/releases/tag/v0.1.47", detectedAt: "2026-10-24T08:00:00.000Z" })
}));

describe("UpdatePrompt", () => {
  it("pyta wprost o aktualizację do wykrytej wersji", async () => {
    const { UpdatePrompt } = await import("./UpdatePrompt.js");
    showUpdateState({ phase: "idle" });
    const html = renderToStaticMarkup(<UpdatePrompt />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Dostępna jest nowa wersja Lex Machina");
    expect(html).toContain("0.1.47");
    expect(html).toContain("Przygotuj aktualizację");
    expect(html).not.toContain("Uruchom ponownie i zaktualizuj");
    expect(html).toContain("Później");
    expect(html).toContain("Pomiń tę wersję");
  });

  it("moves preparation into a nonmodal progress bar", async () => {
    const { UpdatePrompt } = await import("./UpdatePrompt.js");
    showUpdateState({ phase: "preparing", version: receipt.version });
    const html = renderToStaticMarkup(<UpdatePrompt />);
    expect(html).toContain("<aside");
    expect(html).toContain("<progress");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("Pracuj dalej");
    expect(html).not.toContain("Pokaż aktualizację");
  });

  it("offers restart directly in the bar and in settings after preparation", async () => {
    const { UpdatePrompt } = await import("./UpdatePrompt.js");
    const { ApplicationUpdateControls } = await import("./ApplicationUpdateControls.js");
    showUpdateState({ phase: "ready", receipt });
    const prompt = renderToStaticMarkup(<UpdatePrompt />);
    expect(prompt).toContain("<aside");
    expect(prompt).toContain("Uruchom ponownie i zaktualizuj");
    expect(prompt).not.toContain("Pokaż aktualizację");
    const settings = renderToStaticMarkup(<ApplicationUpdateControls availableVersion={receipt.version} />);
    expect(settings).toContain("Uruchom ponownie i zaktualizuj");
    expect(settings).not.toContain("Przygotuj aktualizację");
  });

  it("keeps the installer failure visible in the bar", async () => {
    const { UpdatePrompt } = await import("./UpdatePrompt.js");
    showUpdateState({ phase: "ready", receipt, error: "UNEXPECTED_INSTALLER_FAILURE" });
    const html = renderToStaticMarkup(<UpdatePrompt />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Nie udało się zaktualizować aplikacji");
    expect(html).toContain("Uruchom ponownie i zaktualizuj");
  });

  it("reports the installed version without a dialog or acknowledgement button", async () => {
    const { UpdateInstalledNotice } = await import("./UpdatePrompt.js");
    const html = renderToStaticMarkup(<UpdateInstalledNotice message="Zaktualizowano Lex Machina do wersji 0.1.47." />);
    expect(html).toContain('role="status"');
    expect(html).toContain("0.1.47");
    expect(html).not.toContain("<button");
    expect(html).not.toContain('role="dialog"');
  });
});

describe("nieudana poprzednia próba aktualizacji", () => {
  it("podaje przyczynę dla tej samej wersji, a dla innej nic", async () => {
    const { failedUpdateMessage } = await import("./update-prompt.js");
    const attempt = { state: "REJECTED" as const, targetVersion: "0.1.52", lastError: "UPDATE_INSTALLER_PRODUCT_VERSION_MISMATCH:expected=0.1.52 actual=0.1.51", at: null };
    expect(failedUpdateMessage(attempt, "0.1.52")).toContain("pobrany instalator ma inną wersję niż zapowiedziana");
    expect(failedUpdateMessage(attempt, "0.1.53")).toBeNull();
    expect(failedUpdateMessage({ ...attempt, state: "ROLLED_BACK", lastError: "UPDATE_POSTCHECK_FAILED:1" }, "0.1.52")).toContain("przywrócono poprzednią wersję");
  });
});

describe("aktualizacja od razu po wydaniu", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) };
  };
  const available = (version: string) => ({ status: "AVAILABLE", currentVersion: "0.1.55", checkedAt: "2026-11-03T12:00:00.000Z", latestVersion: version }) as never;

  it("nowsza wersja znaleziona w trakcie pracy jest proponowana od razu, nie przy następnym starcie", async () => {
    const { updateOfferAfterCheck } = await import("./update-prompt.js");
    expect(updateOfferAfterCheck(memory(), available("0.1.56"), null, "0.1.55")?.version).toBe("0.1.56");
    expect(updateOfferAfterCheck(null, available("0.1.56"), null, "0.1.55")?.version).toBe("0.1.56");
  });

  it("„Później” i „Pomiń tę wersję” są uszanowane; ta sama lub starsza wersja nie jest proponowana", async () => {
    const { updateOfferAfterCheck, skipUpdateVersion } = await import("./update-prompt.js");
    expect(updateOfferAfterCheck(memory(), available("0.1.56"), "0.1.56", "0.1.55")).toBeNull();
    const store = memory();
    skipUpdateVersion(store, "0.1.56");
    expect(updateOfferAfterCheck(store, available("0.1.56"), null, "0.1.55")).toBeNull();
    expect(updateOfferAfterCheck(store, available("0.1.57"), null, "0.1.55")?.version).toBe("0.1.57");
    expect(updateOfferAfterCheck(memory(), available("0.1.55"), null, "0.1.55")).toBeNull();
  });
});
