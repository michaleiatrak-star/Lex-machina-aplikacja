import { describe, expect, it } from "vitest";
import {
  hasStoredDocumentSignature,
  storedDocumentMediaType
} from "../src/stored-document-source.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("stored document processing media", () => {
  it("accepts office documents, sheets and text next to PDF and images", () => {
    for (const type of [
      DOCX,
      "application/vnd.oasis.opendocument.text",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel.sheet.macroenabled.12",
      "text/csv",
      "text/tab-separated-values",
      "text/plain",
      "text/markdown",
      "application/pdf",
      "image/png"
    ]) {
      expect(storedDocumentMediaType(type)).toBe(type);
    }
    expect(storedDocumentMediaType("text/plain; charset=utf-8")).toBe("text/plain");
    // Word 97-2003 (.doc): read from the compound file (0.1.100); its header is checked.
    expect(storedDocumentMediaType("application/msword")).toBe("application/msword");
    expect(hasStoredDocumentSignature(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), "application/msword")).toBe(true);
    expect(hasStoredDocumentSignature(Buffer.from("PK\u0003\u0004rest"), "application/msword")).toBe(false);
    expect(storedDocumentMediaType("application/vnd.ms-powerpoint")).toBeNull();
  });

  it("checks the ZIP signature of office files and rejects binary text", () => {
    expect(hasStoredDocumentSignature(Buffer.from("PK\u0003\u0004rest"), DOCX)).toBe(true);
    expect(hasStoredDocumentSignature(Buffer.from("%PDF-1.7"), DOCX)).toBe(false);
    expect(hasStoredDocumentSignature(Buffer.from("Zażółć;10\n"), "text/csv")).toBe(true);
    expect(hasStoredDocumentSignature(Buffer.from([0x41, 0x00, 0x42]), "text/plain")).toBe(false);
  });
});

describe("HEIC photos (iPhone)", () => {
  const header = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`, "ascii"), Buffer.alloc(12)]);

  it("is a stored image type, checked by its ftyp box", () => {
    expect(storedDocumentMediaType("image/heic")).toBe("image/heic");
    expect(hasStoredDocumentSignature(header("heic"), "image/heic")).toBe(true);
    expect(hasStoredDocumentSignature(header("mif1"), "image/heic")).toBe(true);
    // An MP4 has an ftyp box too, with another brand.
    expect(hasStoredDocumentSignature(header("isom"), "image/heic")).toBe(false);
    expect(hasStoredDocumentSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "image/heic")).toBe(false);
  });
});
