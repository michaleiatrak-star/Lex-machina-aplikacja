import { afterEach, describe, expect, it } from "vitest";
import { fieldLabel, toolLabel, MCP_FIELD_LABELS, MCP_TOOL_LABELS } from "./mcp-search-labels";
import { registerCatalog, setLocale, t } from "../../i18n";
import { INTEGRITY_TEXT } from "./McpSearchPanel";
import english from "../../locales/en.json";

afterEach(() => setLocale("pl"));

describe("search UI labels in the selected language", () => {
  it("translates after modules have loaded, including help and options", () => {
    registerCatalog("en", english);
    setLocale("en");
    expect(toolLabel("isap_lookup").label).toBe("Find legislation (title or ELI)");
    expect(toolLabel("isap_lookup").help).toContain("consolidated text");
    expect(fieldLabel("fraza").label).toBe("Keyword or text passage");
    expect(fieldLabel("fraza").placeholder).toBe("e.g. compensation for non-pecuniary damage");
    expect(fieldLabel("courtType").options?.SUPREME).toBe("Supreme Court");
    expect(t(INTEGRITY_TEXT.MATCH)).toBe("up to date (matches the legal instructions)");
    setLocale("pl");
    expect(toolLabel("isap_lookup").label).toBe("Znajdź akt prawny (tytuł lub ELI)");
    expect(fieldLabel("courtType").options?.SUPREME).toBe("Sąd Najwyższy");
  });
  it("covers every authored tool and field label without translating external descriptions", () => {
    const catalog: Record<string, string> = english;
    for (const item of Object.values(MCP_TOOL_LABELS)) {
      expect(catalog[item.label], item.label).toBeTruthy();
      expect(catalog[item.help], item.help).toBeTruthy();
    }
    for (const item of Object.values(MCP_FIELD_LABELS)) {
      expect(catalog[item.label], item.label).toBeTruthy();
      if (item.help) expect(catalog[item.help], item.help).toBeTruthy();
      for (const label of Object.values(item.options ?? {})) {
        if (!/^\d+$/.test(label)) expect(catalog[label], label).toBeTruthy();
      }
    }
    setLocale("en");
    expect(toolLabel("external_tool", "Oryginalny opis źródła")).toEqual({ label: "external_tool", help: "Oryginalny opis źródła" });
  });
});
