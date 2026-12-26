import { describe, expect, it } from "vitest";
import { monthsProductKeys, writtenProductKeys } from "../src/amount-references.js";

describe("monthly sums a letter multiplies itself", () => {
  const FACTS = ["199Z", "2388Z"];
  it("takes the written multiplication and a period from month to month", () => {
    expect(monthsProductKeys("czyli 6 × 199,00 zł = 1 194,00 zł", FACTS)).toContain("1194Z");
    expect(monthsProductKeys("Opłaty za okres od stycznia do czerwca 2022 r. (1 194,00 zł)", FACTS)).toContain("1194Z");
    // Another price, and a result the multiplication does not give.
    expect(monthsProductKeys("czyli 6 × 299,00 zł = 1 794,00 zł", FACTS)).toEqual([]);
    expect(monthsProductKeys("czyli 6 × 199,00 zł = 1 294,00 zł", FACTS)).not.toContain("1294Z");
  });
  it("finds the products of a table anywhere in the letter", () => {
    expect(writtenProductKeys("| lipiec – grudzień 2021 r. | 6 × 199,00 zł = 1 194,00 zł |\n\nsześciu opłat, łącznie 1 194,00 zł", FACTS)).toEqual(["1194Z"]);
  });
});
