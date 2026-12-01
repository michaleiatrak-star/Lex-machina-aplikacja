import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettingsNavigation, SettingsSectionPicker } from "./SettingsNavigation";

const props = {
  sections: [
    ["Asystent AI", "assistant-connection", "Połączenie z asystentem"],
    ["Asystent AI", "models", "Modele i AI"]
  ] as const,
  activeSection: "assistant-connection" as const,
  onChange: () => {}
};

describe("nawigacja ustawień asystenta", () => {
  it.each([SettingsNavigation, SettingsSectionPicker])("skrywa wybór modelu także w menu mobilnym", (Navigation) => {
    const ordinary = renderToStaticMarkup(<Navigation {...props} />);
    expect(ordinary).toContain("Połączenie z asystentem");
    expect(ordinary).not.toContain("Modele i AI");
    const developer = renderToStaticMarkup(<Navigation {...props} developerMode />);
    expect(developer).toContain("Połączenie z asystentem");
    expect(developer).toContain("Modele i AI");
  });
});
