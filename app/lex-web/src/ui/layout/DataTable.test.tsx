import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataTable } from "./DataTable";

describe("register DataTable", () => {
  it("preserves native table semantics, sortable headings and column widths", () => {
    const html = renderToStaticMarkup(
      <DataTable
        className="case-list-table"
        aria-labelledby="cases-heading"
        aria-busy={true}
      >
        <caption>Cases</caption>
        <colgroup>
          <col style={{ width: "60%" }} />
          <col style={{ width: "40%" }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" aria-sort="ascending">
              <button type="button">Name</button>
            </th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          <tr className="selected">
            <th scope="row">Case A</th>
            <td>Open</td>
          </tr>
        </tbody>
      </DataTable>,
    );
    expect(html).toContain(
      '<table aria-labelledby="cases-heading" aria-busy="true" class="lx-data-table case-list-table">',
    );
    expect(html).toContain("<caption>Cases</caption>");
    expect(html).toContain('<col style="width:60%"/>');
    expect(html).toContain('scope="col" aria-sort="ascending"');
    expect(html).toContain('<tr class="selected"><th scope="row">Case A</th>');
    expect(html).not.toContain("<div");
  });
  it("keeps empty rows and merged cells under caller control", () => {
    const html = renderToStaticMarkup(
      <DataTable aria-label="Files">
        <tbody>
          <tr>
            <td colSpan={4} role="status">
              No files
            </td>
          </tr>
        </tbody>
      </DataTable>,
    );
    expect(html).toContain('colSpan="4" role="status"');
    expect(html).toContain('aria-label="Files"');
    expect(html.match(/<tr>/g)).toHaveLength(1);
  });
});
