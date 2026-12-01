import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaseRename } from "./CaseRename";

describe("case rename action", () => {
  it("renders the named pencil action and native disabled state", () => {
    const html = renderToStaticMarkup(
      <CaseRename name="Sprawa testowa" disabled onRename={async () => undefined}>
        {(trigger) => <div>{trigger}</div>}
      </CaseRename>
    );
    expect(html).toContain('aria-label="Zmień nazwę sprawy Sprawa testowa"');
    expect(html).toContain('disabled=""');
  });

  it("leaves the heading without a rename action when permission is absent", () => {
    const html = renderToStaticMarkup(
      <CaseRename name="Sprawa testowa">{(trigger) => <h1>Sprawa testowa{trigger}</h1>}</CaseRename>
    );
    expect(html).toBe("<h1>Sprawa testowa</h1>");
  });
});
