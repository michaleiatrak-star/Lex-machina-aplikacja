import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InfoTip } from "./InfoTip";

describe("InfoTip", () => {
  it("renders a separate named button that is closed by default", () => {
    const html = renderToStaticMarkup(<InfoTip>Wyjaśnienie.</InfoTip>);
    expect(html).toContain('<button');
    expect(html).toContain('aria-label="Więcej informacji"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Wyjaśnienie.");
  });
  it("accepts a contextual accessible name", () => {
    const html = renderToStaticMarkup(<InfoTip label="O statusie faktury">Wyjaśnienie.</InfoTip>);
    expect(html).toContain('aria-label="O statusie faktury"');
    expect(html).toContain('aria-hidden="true"');
  });
});
