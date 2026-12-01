import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Panel } from "./Panel";

describe("Panel", () => {
  it("renders a section by default and forwards accessibility and visibility props", () => {
    const html = renderToStaticMarkup(
      <Panel aria-labelledby="panel-title" className="calendar-detail" tabIndex={-1} hidden>
        <h2 id="panel-title">Szczegóły dnia</h2>
      </Panel>
    );

    expect(html).toContain('<section aria-labelledby="panel-title" tabindex="-1" hidden="" class="lx-panel calendar-detail">');
    expect(html).toContain('<h2 id="panel-title">Szczegóły dnia</h2></section>');
  });

  it("preserves a caller's host element and accepts a ref for that tag", () => {
    const scrollRef = createRef<HTMLDivElement>();

    expect(renderToStaticMarkup(<Panel as="article" id="invoice">Faktura</Panel>))
      .toBe('<article id="invoice" class="lx-panel">Faktura</article>');
    expect(renderToStaticMarkup(<Panel as="div" ref={scrollRef} role="status">Trwa odczyt</Panel>))
      .toBe('<div role="status" class="lx-panel">Trwa odczyt</div>');
  });
});
