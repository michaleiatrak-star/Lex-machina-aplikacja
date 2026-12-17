import { describe, expect, it } from "vitest";
import { withFileExtension } from "../src/http/app.js";

describe("a generated file's name", () => {
  it("gets its format's extension when the request left it out (a file without one could not be downloaded)", () => {
    expect(withFileExtension("LexMachina-pismo-procesowe-szkic", "docx")).toBe("LexMachina-pismo-procesowe-szkic.docx");
    expect(withFileExtension("LexMachina-pismo", "odt")).toBe("LexMachina-pismo.odt");
    expect(withFileExtension("LexMachina-pismo.docx", "docx")).toBe("LexMachina-pismo.docx");
  });
});
