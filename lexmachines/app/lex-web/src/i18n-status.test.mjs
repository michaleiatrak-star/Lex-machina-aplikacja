import { expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStatus } from "../scripts/i18n-status.mjs";

it("status.json matches the code and catalogs (node scripts/i18n-status.mjs)", () => {
  const saved = fs.readFileSync(new URL("./locales/status.json", import.meta.url), "utf8");
  expect(saved).toBe(`${JSON.stringify(buildStatus(), null, 1)}\n`);
});


it("discovers nested components deterministically without changing ordinary component names", () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "lex-i18n-status-"));
  try {
    const fixtures = {
      "locales/areas.json": "[]",
      "locales/en.json": JSON.stringify({ "Zapisz zmiany": "Save changes" }),
      "i18n.ts": 'const LOCALES = [{ code: "pl", native: "Polski" }, { code: "en", native: "English" }];',
      "ui/PageHeader.tsx": 'export const PageHeader = () => <header>{t("Zapisz zmiany")}</header>;',
      "features/settings/SettingsWorkspace.tsx": 'export const SettingsWorkspace = () => <section>{t("Ustawienia")}</section>;',
      "features/cases/list/Panel.tsx": 'export const Panel = () => <section>{t("Lista spraw")}</section>;',
      "ui/Panel.tsx": 'export const Panel = () => <section>{t("Widok")}</section>;',
      "AuthApp.tsx": 'export const AuthApp = () => <main>Logowanie</main>;',
      "features/settings/SettingsWorkspace.test.tsx": 'const fixture = <div>Testowe dane</div>;'
    };
    for (const [file, content] of Object.entries(fixtures)) {
      fs.mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
      fs.writeFileSync(path.join(src, file), content);
    }

    const status = buildStatus(src);
    expect(status.components.map(({ component }) => component)).toEqual([
      "AuthApp", "PageHeader", "SettingsWorkspace", "features/cases/list/Panel", "ui/Panel"
    ]);
    expect(status.components.find(({ component }) => component === "PageHeader")).toMatchObject({
      translatable: 1,
      translated: { en: 1 },
      state: { pl: "całość", en: "całość" }
    });
    expect(buildStatus(src)).toEqual(status);
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
});
