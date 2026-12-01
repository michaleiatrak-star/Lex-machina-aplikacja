import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocale } from "../../i18n";
import { findWorkspaceHelpTopics, WorkspaceHelp, workspaceHelpProblemTemplate } from "./WorkspaceHelp";

afterEach(() => loadLocale("pl"));

describe("workspace help", () => {
  it("limits case and office topics to professional use", () => {
    const professional = findWorkspaceHelpTopics(true, "");
    const individual = findWorkspaceHelpTopics(false, "");
    expect(professional.map(({ id }) => id)).toContain("case-files");
    expect(professional.map(({ id }) => id)).toContain("access");
    expect(individual.map(({ id }) => id)).not.toContain("case-files");
    expect(individual.map(({ id }) => id)).not.toContain("access");
    expect(individual.find(({ id }) => id === "new-chat")?.answer).toContain("Nowa rozmowa");
    expect(professional.find(({ id }) => id === "new-chat")?.answer).toContain("Rozpocznij rozmowę");
  });

  it("finds all words in titles and answers without needing Polish accents", () => {
    expect(findWorkspaceHelpTopics(false, "  HASLO OCR ")).toEqual([]);
    expect(findWorkspaceHelpTopics(false, "nieczytelny skan").map(({ id }) => id)).toEqual(["scan"]);
    expect(findWorkspaceHelpTopics(false, " HASLO odzyskiwania ").map(({ id }) => id)).toEqual(["password"]);
    expect(findWorkspaceHelpTopics(false, "uprawnienia sprawy")).toEqual([]);
  });

  it("exposes search and a local copy action", () => {
    const html = renderToStaticMarkup(<WorkspaceHelp professional={false} onBack={() => {}} />);
    expect(html).toContain('type="search"');
    expect(html).toContain("<details");
    expect(html).toContain("Skopiuj formularz opisu");
    expect(html).not.toContain("Gdzie są akta i terminy sprawy?");
    expect(workspaceHelpProblemTemplate()).toBe([
      "Co próbuję zrobić?",
      "Co zrobiłem krok po kroku?",
      "Co miało się wydarzyć?",
      "Co się wydarzyło?",
      "System operacyjny i wersja aplikacji:"
    ].join("\n\n") + "\n");
  });

  it("searches translated topics in the active language", async () => {
    await loadLocale("en");
    expect(findWorkspaceHelpTopics(false, "forgot password").map(({ id }) => id)).toEqual(["password"]);
  });
});
