import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaseLawServerStatus } from "../../api.js";
import { CaseLawPackage } from "./CaseLawPackage";

const shown = (server: Partial<CaseLawServerStatus>) =>
  renderToStaticMarkup(<CaseLawPackage server={{ active: false, sources: [], notBulk: [], ...server }} library={0} onServer={() => undefined} onImported={() => undefined} />);

describe("paczka bazy", () => {
  it("prawo uchylone jest osobną pozycją obok źródeł orzeczeń i wchodzi do sumy", () => {
    const view = shown({ repealedLaw: 16002, sources: [{ source: "TK", label: "Trybunał Konstytucyjny", documents: 3, progress: "", running: false, lastRun: null }] });
    expect(view).toContain("Prawo uchylone (akty) <small>(16002)</small>");
    expect(view).toContain("Wszystkie źródła (2, dokumentów: 16005)");
  });
  it("sama baza prawa uchylonego daje się wyeksportować; bez niej pozycji nie ma", () => {
    expect(shown({ repealedLaw: 5 })).not.toContain("Baza jest pusta");
    expect(shown({ repealedLaw: 0 })).not.toContain("Prawo uchylone (akty)");
  });
});
