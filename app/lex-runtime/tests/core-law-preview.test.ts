import { describe, expect, it } from "vitest";
import { PROVISION_ANCHOR, provisionPreview, provisionReference, unitRange } from "../src/core-law-preview.js";
import type { CoreActRecord } from "../src/core-law-index.js";
import { articleUnits } from "../src/core-law-search.js";

const ARTICLE_233 =
  "Art. 233. § 1. Kto, składając zeznanie mające służyć za dowód w postępowaniu sądowym, zeznaje nieprawdę lub zataja prawdę,\npodlega karze.\n§ 2. Warunkiem odpowiedzialności jest uprzedzenie zeznającego.\n§ 3. Nie podlega karze, kto nie wiedząc o prawie odmowy zeznania.";

const record: CoreActRecord = {
  eli: "DU/2025/383",
  title: "Kodeks karny",
  type: null,
  status: null,
  promulgation: null,
  textSource: "pdf",
  fetchedAt: "2026-10-01T08:00:00Z",
  sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf",
  articleOrder: ["233"],
  articles: { "233": ARTICLE_233 },
  articleAnchors: { "233": "page=54" },
  text: ARTICLE_233
};

const index = {
  currentRecord: (eli: string) => (eli === "DU/2025/383" ? record : null),
  resolve: (act: string) => (/kk/i.test(act) ? { eli: "DU/2025/383", consolidated: true, labels: [], domains: [], notes: [] } : null)
};

describe("provision preview from the local ELI copy", () => {
  it("reads the act, article and unit from the claim and the source URL", () => {
    expect(provisionReference("Art. 233 § 2 KK", "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf#page=54")).toEqual({
      act: "KK",
      eli: "DU/2025/383",
      article: "233",
      unit: "§ 2"
    });
    expect(provisionReference("art. 6 ust. 1 ustawy o VAT")).toMatchObject({ article: "6", unit: "ust. 1", act: "ustawy o VAT" });
    expect(provisionReference("II KK 1/24")).toBeNull();
  });

  it("marks and anchors the cited unit, and the whole article without a unit", () => {
    const range = unitRange(ARTICLE_233, "§ 2")!;
    expect(ARTICLE_233.slice(range.start, range.end)).toBe("§ 2. Warunkiem odpowiedzialności jest uprzedzenie zeznającego.\n");
    const preview = provisionPreview(index, "Art. 233 § 2 KK", "https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf#page=54")!;
    expect(preview.anchor).toBe(PROVISION_ANCHOR);
    expect(preview.html).toContain(`<mark id="${PROVISION_ANCHOR}">§ 2. Warunkiem`);
    expect(preview.html).toContain("text.pdf#page=54");
    expect(preview.unitFound).toBe(true);
    const whole = provisionPreview(index, "art. 233 KK")!;
    expect(whole.html).toContain(`<mark id="${PROVISION_ANCHOR}">Art. 233.`);
  });

  it("escapes the text and reports an article missing from the copy", () => {
    const html = provisionPreview(
      { ...index, currentRecord: () => ({ ...record, articles: { "233": "Art. 233. <script>x</script>" } }) },
      "art. 233 KK"
    )!.html;
    expect(html).not.toContain("<script>");
    expect(provisionPreview(index, "art. 999 KK")).toBeNull();
    expect(provisionPreview(index, "Art. 233 § 9 KK")!.unitFound).toBe(false);
  });
});

// legal-cite-pl #14 (2026-11-10): a paragraph ending in a reference ("… oraz art. 124.", "w ust. 3.")
// was cut before the number, and "ust. 3" found the "3." ending ust. 2.
describe("a paragraph ending in a reference", () => {
  const text = "Art. 5. 1. Wysokość… z zastrzeżeniem ust. 4. 2. Jeżeli… o którym mowa w ust. 3. 3. Wskaźnik otrzymuje się… o której mowa w art. 2 ust. 2 pkt 1. 4. Jeżeli w roku…";
  const cut = (unit: string) => {
    const range = unitRange(text, unit);
    return range ? text.slice(range.start, range.end).trim() : null;
  };
  it("keeps the reference in its paragraph and finds the paragraph itself", () => {
    expect(cut("ust. 2")).toBe("2. Jeżeli… o którym mowa w ust. 3.");
    expect(cut("ust. 3")).toBe("3. Wskaźnik otrzymuje się… o której mowa w art. 2 ust. 2 pkt 1.");
    expect(unitRange("Art. 86. 1. Podatek z zastrzeżeniem art. 120 oraz art. 124. 2. Kwotą…", "ust. 1")).not.toBeNull();
  });
  it("a line broken after a reference starts no paragraph", () => {
    const units = articleUnits("Art. 7.\n1. Stosuje się przepis w ust.\n3. Dalej tekst ustępu pierwszego.\n2. Drugi ustęp.");
    expect(units.map((unit) => unit.unit)).toEqual(["ust. 1", "ust. 2"]);
  });
});

describe("a superscript paragraph written as [n]", () => {
  const text = "Art. 25. § 1. Umowę zawiera się na okres próbny. § 2. Na okres próbny do 3 miesięcy, z zastrzeżeniem § 2 [1] – 2 [3] , w celu sprawdzenia. § 2 [1] . Strony mogą uzgodnić przedłużenie. § 3. Inne.";
  it("ends § 2 at § 2¹ and finds § 2¹", () => {
    const two = unitRange(text, "§ 2")!;
    expect(text.slice(two.start, two.end).trim()).toBe("§ 2. Na okres próbny do 3 miesięcy, z zastrzeżeniem § 2 [1] – 2 [3] , w celu sprawdzenia.");
    const sup = unitRange(text, "§ 2¹")!;
    expect(text.slice(sup.start, sup.end).trim()).toBe("§ 2 [1] . Strony mogą uzgodnić przedłużenie.");
    expect(provisionReference("art. 25 § 2¹ KP")?.unit).toBe("§ 2¹");
  });
});
