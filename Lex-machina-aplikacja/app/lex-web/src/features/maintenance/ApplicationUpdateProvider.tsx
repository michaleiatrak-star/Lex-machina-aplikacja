import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { useApplicationDownloadProgress } from "./ApplicationDownloadProgress.js";
import { downloadApplicationUpdate, installStagedApplicationUpdate, type ApplicationDownloadProgress } from "../../api.js";
import { createApplicationUpdateFlow } from "./application-update-flow.js";
import { clearUpdateHandoff, rememberUpdateHandoff, updateStore } from "./update-prompt.js";

const UpdateFlowContext = createContext<{ flow: ReturnType<typeof createApplicationUpdateFlow>; progress: ApplicationDownloadProgress } | null>(null);

export function ApplicationUpdateProvider({ children }: { children: ReactNode }) {
  const [flow] = useState(() => createApplicationUpdateFlow({
    download: downloadApplicationUpdate,
    async install(receipt) {
      const store = updateStore();
      rememberUpdateHandoff(store, receipt.version);
      try {
        await installStagedApplicationUpdate(receipt.receiptToken);
      } catch (problem) {
        clearUpdateHandoff(store);
        throw problem;
      }
    }
  }));
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const progress = useApplicationDownloadProgress(state.phase === "preparing");
  return <UpdateFlowContext.Provider value={{ flow, progress }}>{children}</UpdateFlowContext.Provider>;
}

export function useApplicationUpdate() {
  const context = useContext(UpdateFlowContext);
  if (!context) throw new Error("ApplicationUpdateProvider is required");
  const { flow, progress } = context;
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const busy = state.phase === "preparing" || state.phase === "installing";
  const receipt = state.phase === "ready" || state.phase === "installing" ? state.receipt : null;
  return { flow, state, busy, receipt, progress };
}
