import { SelectField, Button } from "../../ui/primitives/controls";
import { Fragment, useLayoutEffect } from "react";
import { t } from "../../i18n";
import type { SettingsSection } from "../chat/MatterChatApp.js";
import "./settings-workspace.css";

type SettingsNavigationProps = {
  sections: ReadonlyArray<readonly [group: string, section: SettingsSection, label: string]>;
  activeSection: SettingsSection;
  showGroupHeadings?: boolean;
  developerMode?: boolean;
  onChange: (section: SettingsSection) => void;
};

export function SettingsNavigation({ sections, activeSection, onChange, showGroupHeadings = true, developerMode = false }: SettingsNavigationProps) {
  const accessibleLabel = t("Sekcje ustawień");
  const visibleSections = sections.filter(([, section]) => developerMode || section !== "models");
  return (
    <nav className={showGroupHeadings ? "settings-workspace-navigation" : "settings-workspace-navigation settings-admin-nav"} aria-label={accessibleLabel}>
      <div className="chat-settings-nav">
        {visibleSections.map(([group, section, label], index) => (
          <Fragment key={section}>
            {showGroupHeadings && visibleSections[index - 1]?.[0] !== group && (
              <small className="chat-settings-nav-group">{group}</small>
            )}
            <Button variant="custom"
              type="button"
              aria-current={activeSection === section ? "page" : undefined}
              onClick={() => onChange(section)}
            >
              {label}
            </Button>
          </Fragment>
        ))}
      </div>
    </nav>
  );
}

export function SettingsSectionPicker({ sections, activeSection, onChange, developerMode = false }: SettingsNavigationProps) {
  const accessibleLabel = t("Sekcje ustawień");
  const visibleSections = sections.filter(([, section]) => developerMode || section !== "models");
  const selected = visibleSections.some(([, section]) => section === activeSection);

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [activeSection]);

  return (
    <label className="settings-workspace-section-picker">
      <span>{accessibleLabel}</span>
      <SelectField
        value={selected ? activeSection : ""}
        onChange={(event) => {
          const option = visibleSections.find(([, section]) => section === event.target.value);
          if (option) onChange(option[1]);
        }}
      >
        {!selected && <option value="" disabled>{accessibleLabel}</option>}
        {visibleSections.map(([, section, label]) => (
          <option key={section} value={section}>{label}</option>
        ))}
      </SelectField>
    </label>
  );
}
