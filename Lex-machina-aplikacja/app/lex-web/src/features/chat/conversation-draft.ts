export type DraftEdit = string | ((current: string) => string);

export function updateConversationDraft(
  drafts: Map<string, string>,
  caseId: string,
  edit: DraftEdit
): Map<string, string> {
  const previous = drafts.get(caseId) ?? "";
  const next = typeof edit === "function" ? edit(previous) : edit;
  if (next === previous) return drafts;
  const updated = new Map(drafts);
  if (next) updated.set(caseId, next);
  else updated.delete(caseId);
  return updated;
}

/** Transfer a draft when a previously unassigned conversation acquires a case. */
export function moveUnassignedDraft(drafts: Map<string, string>, caseId: string): Map<string, string> {
  const unassigned = drafts.get("");
  if (!unassigned) return drafts;
  const existing = drafts.get(caseId);
  const next = existing && existing !== unassigned ? `${existing.trimEnd()}\n\n${unassigned}` : unassigned;
  if (next.length > 20_000) return drafts;
  return updateConversationDraft(updateConversationDraft(drafts, "", ""), caseId, next);
}
