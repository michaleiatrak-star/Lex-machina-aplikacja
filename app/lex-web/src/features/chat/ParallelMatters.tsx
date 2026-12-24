import { useCallback, useMemo, useRef, useState, type ComponentProps } from "react";
import { createDraftStore } from "./ConversationDraft";
import MatterChatApp from "./MatterChatApp.js";
import { createTurnQueue, firstMatter, heldElsewhere, matterStates, mayOpenBeside, openBeside, reportMatter, showMatter, type MatterStart, type TurnQueue } from "./parallel-matters";

/** What a matter window needs of the others. */
export type ParallelControl = {
  states: Map<string, "working" | "ready">;
  /** Another window holds the matter: it is shown instead. */
  show: (caseId: string) => boolean;
  mayOpenBeside: boolean;
  openBeside: (start: MatterStart) => void;
  report: (caseId: string, working: boolean) => void;
  turns: TurnQueue;
};

/**
 * Several matters at once: a matter that is being worked on keeps its own window (its state, steps and answer), out of
 * sight, while another is opened. The visible window comes first in the document, so what looks an element up by its
 * place finds the visible one.
 */
export default function ParallelMatters(props: Omit<ComponentProps<typeof MatterChatApp>, "visible" | "start" | "drafts" | "parallel">) {
  const [drafts] = useState(createDraftStore);
  const [turns] = useState(() => createTurnQueue());
  const [matters, setMatters] = useState(firstMatter);
  const next = useRef(2);
  const report = useCallback((key: string, caseId: string, working: boolean) => setMatters((state) => reportMatter(state, key, caseId, working)), []);
  const states = useMemo(() => matterStates(matters), [matters]);
  const windows = [...matters.windows].sort((a, b) => Number(b.key === matters.visible) - Number(a.key === matters.visible));
  return <>{windows.map(({ key, start }) => (
    <div key={key} style={{ display: key === matters.visible ? "contents" : "none" }}>
      <MatterChatApp
        {...props}
        visible={key === matters.visible}
        {...(start ? { start } : {})}
        drafts={drafts}
        parallel={{
          states,
          show: (caseId) => {
            const held = heldElsewhere(matters, caseId);
            if (held) setMatters((state) => showMatter(state, held.key));
            return Boolean(held);
          },
          mayOpenBeside: mayOpenBeside(matters),
          openBeside: (opened) => {
            const created = `m${next.current++}`;
            setMatters((state) => openBeside(state, opened, created));
          },
          turns,
          report: (caseId, working) => report(key, caseId, working)
        }}
      />
    </div>
  ))}</>;
}
