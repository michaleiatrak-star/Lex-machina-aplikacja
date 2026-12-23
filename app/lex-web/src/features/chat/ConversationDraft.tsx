// The unsent message of each conversation, outside the chat view's state: with 200 messages
// a letter typed redrew the whole conversation (51 ms of script, 88 ms to the screen, 2026-12-23).
// Only the message field follows every letter; the view follows whether there is any text.
import { useSyncExternalStore, type ComponentProps } from "react";
import { TextArea } from "../../ui/primitives/controls";
import { moveUnassignedDraft, updateConversationDraft, type DraftEdit } from "./conversation-draft";

export type DraftStore = {
  get: (caseId: string) => string;
  edit: (caseId: string, edit: DraftEdit) => void;
  moveUnassigned: (caseId: string) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createDraftStore(): DraftStore {
  let drafts: Map<string, string> = new Map();
  const listeners = new Set<() => void>();
  const set = (next: Map<string, string>) => {
    if (next === drafts) return;
    drafts = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (caseId) => drafts.get(caseId) ?? "",
    edit: (caseId, edit) => set(updateConversationDraft(drafts, caseId, edit)),
    moveUnassigned: (caseId) => set(moveUnassignedDraft(drafts, caseId)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }
  };
}

export function useHasDraft(store: DraftStore, caseId: string): boolean {
  return useSyncExternalStore(store.subscribe, () => Boolean(store.get(caseId).trim()), () => false);
}

export function DraftTextArea({ store, caseId, ...field }: { store: DraftStore; caseId: string } & Omit<ComponentProps<typeof TextArea>, "value" | "onChange">) {
  const text = useSyncExternalStore(store.subscribe, () => store.get(caseId), () => "");
  return <TextArea {...field} value={text} onChange={(event) => store.edit(caseId, event.target.value)} />;
}
