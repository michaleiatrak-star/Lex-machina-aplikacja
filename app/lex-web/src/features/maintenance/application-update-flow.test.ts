import { describe, expect, it, vi } from "vitest";
import { createApplicationUpdateFlow } from "./application-update-flow.js";

const receipt = { version: "0.2.16", receiptToken: "test-receipt" };

describe("application update", () => {
  it("shares one preparation and requires a separate restart with the verified receipt", async () => {
    let finish!: (result: typeof receipt) => void;
    const download = vi.fn(() => new Promise<typeof receipt>((resolve) => { finish = resolve; }));
    const install = vi.fn(async () => {});
    const flow = createApplicationUpdateFlow({ download, install });
    const promptPreparation = flow.prepare("0.2.16");
    await flow.prepare("0.2.16"); // The same click repeated or the settings entry point.
    await flow.restart(); // The receipt is still being prepared.
    expect(flow.getSnapshot()).toEqual({ phase: "preparing", version: "0.2.16" });
    expect(download).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();

    finish(receipt);
    await promptPreparation;
    await flow.prepare("0.2.17");
    expect(flow.getSnapshot()).toEqual({ phase: "ready", receipt });
    expect(download).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();

    await Promise.all([flow.restart(), flow.restart()]);
    expect(install).toHaveBeenCalledExactlyOnceWith(receipt);
    expect(flow.getSnapshot()).toEqual({ phase: "installing", receipt });
  });

  it("permits retry after a failed download or a receipt that can no longer be used", async () => {
    const download = vi.fn().mockRejectedValueOnce(new Error("NETWORK")).mockResolvedValue(receipt);
    const install = vi.fn().mockRejectedValueOnce("APPLICATION_UPDATE_RECEIPT_MISSING");
    const flow = createApplicationUpdateFlow({ download, install });
    await flow.prepare(receipt.version);
    expect(flow.getSnapshot()).toMatchObject({ phase: "idle", error: new Error("NETWORK") });

    await flow.prepare(receipt.version);
    await flow.restart();
    expect(flow.getSnapshot()).toEqual({ phase: "idle", error: "APPLICATION_UPDATE_RECEIPT_MISSING" });
    await flow.prepare(receipt.version);
    expect(flow.getSnapshot()).toEqual({ phase: "ready", receipt });
  });

  it("retains a verified receipt when launching the installer fails", async () => {
    const install = vi.fn().mockRejectedValueOnce(new Error("APPLICATION_UPDATE_RUNNER_START_FAILED"));
    const flow = createApplicationUpdateFlow({ download: async () => receipt, install });
    await flow.prepare(receipt.version);
    await flow.restart();
    expect(flow.getSnapshot()).toMatchObject({ phase: "ready", receipt });
    await flow.restart();
    expect(install).toHaveBeenCalledTimes(2);
  });
});
