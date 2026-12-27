import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");

// Server mode in a browser: "Otwórz w Wordzie" and "Otwórz w systemie" are desktop only, so every
// file has to be downloadable (user, 2026-12-27: a finished pleading had no "Pobierz").
describe("plik pisma w przeglądarce", () => {
  it("karta gotowego pisma z danymi ma „Pobierz”", () => {
    expect(read("./MatterChatApp.tsx")).toContain(
      "canDownload={canReadCaseOriginals || (canAnalyzeCase && protectedArtifactIds.has(message.generatedDocument.artifactId))}"
    );
    expect(read("./ChatDocumentCard.tsx")).toMatch(/props\.canReidentify\s*\? await downloadWorkspaceItem\(caseId, document\.artifactId\)\s*: await downloadGeneratedArtifact/u);
  });

  it("panel akt: poza aplikacją na komputerze „Pobierz” zamiast „Otwórz w systemie”, w obu listach", () => {
    expect(read("../cases/WorkspaceManager.tsx").match(/\) : canPreview\(item\) \? \([\s\S]{0,200}?void download\(item\)/gu)).toHaveLength(2);
  });

  it("plik z zapisanej odpowiedzi składa aplikacja, także bez połączonego modelu", () => {
    expect(read("./MatterChatApp.tsx")).toContain("(!model && !answer.answerDocument)");
  });
});
