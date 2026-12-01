import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChoiceSelect } from "./ChoiceSelect";

const options = [{ value: "", label: "Wszystkie osoby" }, { value: "1", label: "Anna Kowalska · @anna" }];

describe("ChoiceSelect", () => {
  it("associates its label and shows the selected option, including an empty-string value", () => {
    const html = renderToStaticMarkup(<ChoiceSelect label="Osoba z dostępem" value="" options={options} onValueChange={() => {}} />);
    expect(html).toContain("Osoba z dostępem");
    expect(html).toContain("Wszystkie osoby");
    expect(html).toMatch(/aria-labelledby="[^"]+"/u);
    expect(html).toContain('title="Wszystkie osoby"');
  });
  it("keeps a hidden label and disables the trigger when requested", () => {
    const html = renderToStaticMarkup(<ChoiceSelect hideLabel label="Osoba" value="1" options={options} disabled onValueChange={() => {}} />);
    expect(html).toContain('class="sr-only"');
    expect(html).toContain('disabled=""');
    expect(html).toContain("Anna Kowalska · @anna");
  });
});
