import { Panel } from "../../ui/layout/Panel";
import { PageHeader } from "../../ui/layout/PageHeader";
import { useState } from "react";
import { Button } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { currentLocale, LOCALES, saveLocale, t } from "../../i18n";
import { TranslationStatus } from "./TranslationStatus";
import { CHAT_TEXT_SIZES, THEMES, type ChatTextSize, type Theme } from "./text-size";

type AppearanceSettingsProps = {
  textSize: ChatTextSize;
  theme: Theme;
  onSave: (textSize: ChatTextSize, theme: Theme) => void;
};

export function AppearanceSettings({ textSize, theme, onSave }: AppearanceSettingsProps) {
  const [draftSize, setDraftSize] = useState(textSize);
  const [draftTheme, setDraftTheme] = useState(theme);
  const [language, setLanguage] = useState(currentLocale);
  const [saved, setSaved] = useState(false);
  const languageChanged = language !== currentLocale();
  const dirty = draftSize !== textSize || draftTheme !== theme || languageChanged;

  return (
    <Panel as="article" className="settings-appearance">
      <PageHeader
        as="h2"
        variant="plain"
        title={t("Wygląd i czytelność")}
        description={t("Dostosuj wielkość tekstu i wygląd aplikacji.")}
      />
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!dirty) return;
        onSave(draftSize, draftTheme);
        setSaved(true);
        if (languageChanged) {
          saveLocale(language);
          globalThis.location?.reload();
        }
      }}>
        <ChoiceSelect
          label={t("Rozmiar tekstu rozmowy")}
          value={draftSize}
          options={CHAT_TEXT_SIZES.map(({ size, label }) => ({ value: size, label: t(label) }))}
          onValueChange={(value) => setDraftSize(value as ChatTextSize)}
        />
        <ChoiceSelect
          label={t("Motyw kolorów")}
          value={draftTheme}
          options={THEMES.map(({ theme: value, label }) => ({ value, label: t(label) }))}
          onValueChange={(value) => setDraftTheme(value as Theme)}
        />
        <ChoiceSelect
          label={t("Język interfejsu i odpowiedzi")}
          value={language}
          options={LOCALES.map(({ code, native, polish }) => ({ value: code, label: code === "pl" ? native : `${native} (${polish})` }))}
          onValueChange={setLanguage}
        />
        <TranslationStatus />
        <div className="settings-form-actions">
          <Button type="submit" variant="primary" disabled={!dirty}>{t("Zapisz zmiany")}</Button>
          <small className="field-help" role="status">
            {languageChanged ? t("Zmiana języka odświeży aplikację.") : saved && !dirty ? t("Zastosowano zmiany.") : t("Ustawienia wyglądu zostają w tej przeglądarce.")}
          </small>
        </div>
      </form>
    </Panel>
  );
}
