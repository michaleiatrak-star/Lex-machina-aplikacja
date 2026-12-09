import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadBlob, saveFilter, savedMessage } from "./download-file.js";

const original = Object.getOwnPropertyDescriptor(globalThis, "window");

function desktop(picked: string | null) {
  const invoke = vi.fn(async () => picked);
  Object.defineProperty(globalThis, "window", { value: { __TAURI_INTERNALS__: { invoke } }, configurable: true });
  return invoke;
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "window", original);
  else delete (globalThis as { window?: unknown }).window;
  vi.restoreAllMocks();
});

describe("export: place chosen like the place of an import (desktop)", () => {
  it("asks where, then the runtime writes to the chosen path", async () => {
    const invoke = desktop("D:\\Sprawy\\Faktura.pdf");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ path: "D:\\Sprawy\\Faktura.pdf", filename: "Faktura.pdf" }), { status: 200 })
    );
    await expect(downloadBlob(new Blob([new Uint8Array([37, 80])]), "Faktura.pdf")).resolves.toBe("D:\\Sprawy\\Faktura.pdf");
    expect(invoke).toHaveBeenCalledWith("choose_save_path", { filename: "Faktura.pdf", filterName: "PDF", extensions: ["pdf"] });
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/downloads\/save-as$/);
    expect((fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>)["X-Lex-Target-Path"]).toBe(encodeURIComponent("D:\\Sprawy\\Faktura.pdf"));
  });

  it("cancelled: nothing saved; a one-time file still goes to Downloads", async () => {
    desktop(null);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ path: "C:\\Users\\a\\Downloads\\pismo.docx", filename: "pismo.docx" }), { status: 200 })
    );
    await expect(downloadBlob(new Blob(["x"]), "lex-nieprawidlowosci.jsonl")).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(downloadBlob(new Blob(["x"]), "pismo.docx", { oneTime: true })).resolves.toBe("C:\\Users\\a\\Downloads\\pismo.docx");
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/api\/downloads\/save$/);
  });

  it("messages and filters", () => {
    expect(savedMessage(false, "x")).toBe("Anulowano zapis.");
    expect(savedMessage(null, "Pobrano")).toBe("Pobrano");
    expect(savedMessage("D:\\a.txt", "x")).toBe("Zapisano: D:\\a.txt");
    expect(saveFilter("orzeczenia.lexcl.gz", "Paczka")).toEqual({ name: "Paczka", extensions: ["gz"] });
    expect(saveFilter("bez-rozszerzenia")).toBeUndefined();
  });
});
