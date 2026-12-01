import { useId, type ComponentProps, type ReactNode } from "react";
import { t } from "../../i18n";
import { SettingsSectionPicker } from "./SettingsNavigation";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";

type SettingsWorkspaceProps = Pick<
  ComponentProps<typeof SettingsSectionPicker>,
  "developerMode" | "sections" | "activeSection" | "onChange"
> & {
  administration: boolean;
  children: ReactNode;
};

export function SettingsWorkspace({ administration, children, ...picker }: SettingsWorkspaceProps) {
  const titleId = useId();
  return (
    <WorkspacePage className="settings-workspace" data-section={picker.activeSection} aria-labelledby={titleId}>
      <h1 className="sr-only" id={titleId}>{t(administration ? "Administracja" : "Ustawienia")}</h1>
      <SettingsSectionPicker {...picker} />
      <div className="chat-settings-content">{children}</div>
    </WorkspacePage>
  );
}
