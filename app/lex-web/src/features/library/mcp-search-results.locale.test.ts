import { afterEach, expect, it } from "vitest";
import { registerCatalog, setLocale } from "../../i18n";
import { readSearchResult, recordPreviewHtml } from "./mcp-search-results";
import english from "../../locales/en.json";

afterEach(() => setLocale("pl"));
it("localizes authored result labels while retaining original source content", () => {
  registerCatalog("en", english);
  setLocale("en");
  const page = readSearchResult("isap_tekst", {}, { result: { tytul_lub_nazwa: "Kodeks cywilny", data_wydania: "1964-04-23", status_obowiazywania: "obowiazuje", tresc_artykulu: "Treść przepisu w oryginale." } }, []);
  expect(page.document?.title).toBe("Kodeks cywilny");
  expect(page.document?.meta).toContain("issued: 1964-04-23");
  expect(page.document?.meta).toContain("in force");
  expect(page.document?.sections).toContainEqual({ label: "Article text", text: "Treść przepisu w oryginale." });
  const html = recordPreviewHtml("Nazwa źródłowa", "Polska baza", { aktywny: false }, "2026-11-22T12:00:00Z");
  expect(html).toContain("Record from an official source:");
  expect(html).toContain("retrieved 2026-11-22 12:00:00");
  expect(html).toContain("Polska baza");
  expect(html).toContain("<td>no</td>");
});
