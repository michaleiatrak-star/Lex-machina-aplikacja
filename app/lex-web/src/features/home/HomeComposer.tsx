import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import type { CaseListItem } from "../../api";
import { canWriteCase } from "../cases/case-calendar";
import { t } from "../../i18n";
import { Button, SelectField, TextArea, TextInput } from "../../ui/primitives/controls";

export type HomeConversationDraft = { task: string; caseId: string; topic: string };

export function HomeComposer({ cases, draft, navigationBusy, onDraftChange, onStart }: {
  cases: readonly CaseListItem[];
  draft: HomeConversationDraft;
  navigationBusy: boolean;
  onDraftChange: (draft: HomeConversationDraft) => void;
  onStart: (draft: HomeConversationDraft) => void;
}) {
  const writableMatters = cases.filter(canWriteCase);
  const targetCase = writableMatters.find((item) => item.caseId === draft.caseId);
  const targetCaseId = targetCase?.caseId ?? "";
  const canStart = !navigationBusy && Boolean(draft.task.trim() && (targetCaseId || (!draft.caseId && draft.topic.trim())));

  return (
    <form className="lex-home-composer" onSubmit={(event) => {
      event.preventDefault();
      if (!canStart) return;
      onStart({ ...draft, caseId: targetCaseId });
    }}>
      <TextArea variant="custom"
        aria-label={t("Nad czym dziś pracujemy?")}
        placeholder={t("Nad czym dziś pracujemy?")}
        value={draft.task}
        maxLength={20_000}
        rows={2}
        onChange={(event) => onDraftChange({ ...draft, task: event.target.value })}
      />
      <div className="lex-home-composer-foot">
        <Disclosure className="lex-home-composer-context">
          <DisclosureSummary>{targetCase?.displayName || draft.topic.trim() || t("Wybierz sprawę lub wpisz temat nowej")}</DisclosureSummary>
          <div className="lex-home-composer-row">
            <label>
              {t("Sprawa")}
              <SelectField
                value={targetCaseId}
                onChange={(event) => onDraftChange({ ...draft, caseId: event.target.value, topic: "" })}
              >
                <option value="">{t("Nowa sprawa")}</option>
                {writableMatters.map((item) => (
                  <option key={item.caseId} value={item.caseId}>{item.displayName || t("Sprawa bez nazwy")}</option>
                ))}
              </SelectField>
            </label>
            {!targetCaseId ? (
              <label>
                {t("Temat nowej sprawy")}
                <TextInput
                  value={draft.topic}
                  maxLength={180}
                  onChange={(event) => onDraftChange({ ...draft, caseId: "", topic: event.target.value })}
                />
              </label>
            ) : null}
          </div>
        </Disclosure>
        <Button type="submit" variant="primary" disabled={!canStart}>
          {t("Rozpocznij rozmowę")}
        </Button>
      </div>
    </form>
  );
}
