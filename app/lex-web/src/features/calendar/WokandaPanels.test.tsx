import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WokandaBulkVerification } from "./WokandaBulkVerification";
import { WokandaRegisterPanel } from "./WokandaRegisterPanel";

describe("Wokanda settings panels", () => {
  it("renders the register in the current page", () => {
    const html = renderToStaticMarkup(<WokandaRegisterPanel admin />);
    expect(html).toContain('aria-label="Wokandy sądów powszechnych"');
    expect(html).toContain("Sprawdź wszystkie ponownie");
    expect(html).not.toContain('role="dialog"');
  });

  it("keeps the bulk verification summary in the page", () => {
    const html = renderToStaticMarkup(
      <WokandaBulkVerification courts={[]} onClose={() => {}} onRoundDone={() => {}} />
    );
    expect(html).toContain("Weryfikacja zakończona");
    expect(html).toContain("Zamknij");
    expect(html).not.toContain('aria-modal="true"');
    expect(html).not.toContain('role="dialog"');
  });
});
