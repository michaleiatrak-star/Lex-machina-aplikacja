import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";

/**
 * The message box with twenty files covered the conversation (user 2026-12-29). It folds to one line
 * of facts, the text field and the buttons once a message is sent; a click unfolds it. Another case
 * starts unfolded, unless its answer is just being written.
 */
export function useComposerFold(caseId: string, executing: boolean) {
  const [folded, setFolded] = useState(executing);
  useEffect(() => {
    setFolded(executing);
    // Only the change of the case: the end of an answer leaves the box as it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);
  useEffect(() => {
    if (executing) setFolded(true);
  }, [executing]);
  return [folded, setFolded] as const;
}

export function ComposerFoldButton({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  const label = folded ? t("Rozwiń okienko wiadomości") : t("Zwiń okienko wiadomości");
  return (
    <Button variant="secondary" type="button" className="chat-composer-fold" aria-expanded={!folded} aria-label={label} title={label} onClick={onToggle}>
      {folded ? t("Rozwiń") : t("Zwiń")}
    </Button>
  );
}
