import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaseLawLibrarySection, filterCaseLaw } from "./CaseLawLibrarySection";

describe("case law library page", () => {
  it("shows the catalog inline without a modal or a second open action", () => {
    const html = renderToStaticMarkup(createElement(CaseLawLibrarySection, { inline: true }));
    expect(html).toContain('role="region"');
    expect(html).toContain('case-law-inline-body');
    expect(html).not.toContain('aria-modal="true"');
    expect(html).not.toContain('matter-compact-actions');
    expect(html).toContain('type="checkbox"');
  });
  it("preserves the compact settings entry point", () => {
    const html = renderToStaticMarkup(createElement(CaseLawLibrarySection));
    expect(html).toContain('matter-compact-actions');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('hidden=""');
  });
  it("filters by court and dates while keeping the requested order", () => {
    const entries = [
      { chars: 100, sha256: "test", cardUrl: "one", court: "SN", date: "2026-10-10", fetchedAt: "2026-11-01" },
      { chars: 100, sha256: "test", cardUrl: "two", court: "NSA", date: "2026-10-11", fetchedAt: "2026-11-02" },
      { chars: 100, sha256: "test", cardUrl: "three", court: "SN", date: "2026-10-12", fetchedAt: "2026-11-03" }
    ];
    const result = filterCaseLaw(entries, { court: "SN", sort: "date-desc", range: { from: "2026-10-01", to: "2026-10-31" }, field: "date" });
    expect(result.map((entry) => entry.cardUrl)).toEqual(["three", "one"]);
    expect(entries.map((entry) => entry.cardUrl)).toEqual(["one", "two", "three"]);
  });
});
