import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Button,
  Checkbox,
  NativeInput,
  SelectField,
  TextArea,
  TextInput,
} from "./controls";

describe("shared controls and specialized editor fields", () => {
  it("applies shared field chrome to normal text fields", () => {
    expect(
      renderToStaticMarkup(
        <TextInput
          className="search"
          type="search"
          aria-label="Find"
          defaultValue="term"
        />,
      ),
    ).toContain('class="lx-input search"');
    expect(renderToStaticMarkup(<TextArea rows={6} />)).toContain(
      'class="lx-textarea"',
    );
    expect(
      renderToStaticMarkup(
        <SelectField>
          <option value="one">One</option>
        </SelectField>,
      ),
    ).toContain('class="lx-select"');
  });
  it("keeps specialized inputs native even if called through TextInput", () => {
    for (const type of [
      "radio",
      "checkbox",
      "file",
      "range",
      "color",
      "hidden",
    ] as const) {
      const html = renderToStaticMarkup(
        <TextInput type={type} className="special" aria-label={type} />,
      );
      expect(html).toContain(`type="${type}"`);
      expect(html).toContain('class="special"');
      expect(html).not.toContain("lx-input");
    }
    expect(
      renderToStaticMarkup(
        <NativeInput type="radio" name="channel" defaultChecked />,
      ),
    ).toContain('checked=""');
    expect(renderToStaticMarkup(<Checkbox defaultChecked />)).toContain(
      'type="checkbox"',
    );
  });
  it("opts out of field dimensions without losing editing and form attributes", () => {
    const input = renderToStaticMarkup(
      <TextInput
        variant="custom"
        className="sheet-cell"
        aria-label="A1"
        defaultValue="42"
        readOnly
      />,
    );
    expect(input).toContain('class="sheet-cell"');
    expect(input).toContain('value="42"');
    expect(input).toContain('readOnly=""');
    expect(input).not.toContain("lx-input");
    const textarea = renderToStaticMarkup(
      <TextArea
        variant="custom"
        className="text-editor-area"
        rows={26}
        defaultValue="Document"
      />,
    );
    expect(textarea).toContain('rows="26"');
    expect(textarea).toContain('class="text-editor-area"');
    expect(textarea).not.toContain("lx-textarea");
    expect(textarea).not.toContain("variant=");
    expect(
      renderToStaticMarkup(
        <SelectField variant="custom" className="editor-format" />,
      ),
    ).not.toContain("lx-select");
  });
  it("keeps authored button layouts and primary variants distinct", () => {
    expect(
      renderToStaticMarkup(
        <Button variant="custom" className="sheet-tab">
          Sheet
        </Button>,
      ),
    ).toContain('class="sheet-tab"');
    expect(
      renderToStaticMarkup(<Button variant="custom">Tool</Button>),
    ).not.toContain("lx-button");
    expect(
      renderToStaticMarkup(<Button variant="primary">Save</Button>),
    ).toContain("lx-button--primary");
  });
});
