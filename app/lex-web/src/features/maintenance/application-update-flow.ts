import type { ApplicationUpdateDownloadResponse } from "../../api.js";

type Receipt = Pick<ApplicationUpdateDownloadResponse, "version" | "receiptToken">;
export type ApplicationUpdateState =
  | { phase: "idle"; error?: unknown }
  | { phase: "preparing"; version: string }
  | { phase: "ready"; receipt: Receipt; error?: unknown }
  | { phase: "installing"; receipt: Receipt };

type Dependencies = {
  download: () => Promise<Receipt>;
  install: (receipt: Receipt) => Promise<void>;
};

export function createApplicationUpdateFlow({ download, install }: Dependencies) {
  let state: ApplicationUpdateState = { phase: "idle" };
  const listeners = new Set<() => void>();
  function publish(next: ApplicationUpdateState) {
    state = next;
    for (const listener of listeners) listener();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async prepare(version: string) {
      if (!version || state.phase !== "idle") return;
      publish({ phase: "preparing", version });
      try {
        publish({ phase: "ready", receipt: await download() });
      } catch (error) {
        publish({ phase: "idle", error });
      }
    },
    async restart() {
      if (state.phase !== "ready") return;
      const { receipt } = state;
      publish({ phase: "installing", receipt });
      try {
        // The native installer takes over and closes this window.
        await install(receipt);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const invalidPreparation = /APPLICATION_UPDATE_(?:RECEIPT_|(?:PACKAGE|BUNDLE)_INVALID|INSTALLER_(?:MISSING|READ_FAILED|NOT_VERIFIED)|SHA256_MISMATCH)/u.test(reason);
        publish(invalidPreparation ? { phase: "idle", error } : { phase: "ready", receipt, error });
      }
    }
  };
}
