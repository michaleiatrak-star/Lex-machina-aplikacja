import { PageHeader } from "../../ui/layout/PageHeader";
import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";

export function appendChatSuggestion(
  current: string,
  suggestion: string,
): string {
  const draft = current.trimEnd();
  if (!draft) return suggestion;
  if (draft.split("\n\n").includes(suggestion)) return current;
  const next = `${draft}\n\n${suggestion}`;
  return next.length <= 20_000 ? next : current;
}

export function CaseChatWelcome({
  individual,
  readOnly,
  onSuggest,
}: {
  individual: boolean;
  readOnly: boolean;
  onSuggest: (text: string) => void;
}) {
  return (
    <div className="chat-welcome case-chat-welcome">
      <PageHeader
        as="h2"
        variant="plain"
        className="case-chat-welcome-heading"
        title={
          individual
            ? t("W czym mogę pomóc?")
            : t("Zacznij od tego, czego potrzebujesz.")
        }
        description={
          readOnly
            ? t("Sprawa archiwalna jest tylko do odczytu.")
            : individual
              ? t("Opisz swoją sytuację lub dodaj dokument.")
              : t("Opisz zadanie lub dodaj dokument do sprawy.")
        }
      >
        {!readOnly ? (
          <div
            className="case-chat-suggestions"
            role="group"
            aria-label={t("Pomysły na pierwszą wiadomość")}
          >
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                onSuggest(
                  individual
                    ? t("Chcę zrozumieć zapisy umowy.")
                    : t("Przygotuj podsumowanie dokumentów tej sprawy."),
                )
              }
            >
              {individual ? t("Zrozumieć umowę") : t("Podsumowanie")}
            </Button>
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                onSuggest(
                  individual
                    ? t("Chcę przygotować krótkie pismo.")
                    : t("Pomóż mi przygotować projekt pisma."),
                )
              }
            >
              {individual ? t("Przygotować pismo") : t("Projekt pisma")}
            </Button>
          </div>
        ) : null}
      </PageHeader>
    </div>
  );
}
