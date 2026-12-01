import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Disclosure, DisclosureSummary } from "./Disclosure";

describe("Disclosure", () => {
  it("keeps native markup, classes and the requested initial state", () => {
    const ref = createRef<HTMLDetailsElement>();
    const html = renderToStaticMarkup(<Disclosure ref={ref} className="existing" open onToggle={() => {}}><DisclosureSummary className="heading">Szczegóły</DisclosureSummary><p>Treść</p></Disclosure>);
    expect(html).toContain('class="existing lx-disclosure"');
    expect(html).toContain('class="heading lx-disclosure-summary lx-button lx-button--secondary lx-disclosure-control"');
    expect(html).toContain('<details');
    expect(html).toContain('open=""');
    expect(html).toContain('<summary');
    expect(html).toContain('class="lx-disclosure-chevron" aria-hidden="true"');
  });
  it("leaves an icon-only menu trigger with its own icon", () => {
    const html = renderToStaticMarkup(<Disclosure><DisclosureSummary variant="plain" aria-label="Dodaj">+</DisclosureSummary></Disclosure>);
    expect(html).toContain('aria-label="Dodaj"');
    expect(html).not.toContain("lx-disclosure-chevron");
  });
  it("marks a disabled summary without removing its accessible text", () => {
    const html = renderToStaticMarkup(<Disclosure><DisclosureSummary disabled>Opcje</DisclosureSummary></Disclosure>);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('Opcje');
  });
});
