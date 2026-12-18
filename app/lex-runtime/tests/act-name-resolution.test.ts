import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CoreLawIndex } from "../src/core-law-index.js";
import { describeEliAct, namesTitle } from "../src/eli-act-descriptor.js";

const roots: string[] = [];
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

function index(): CoreLawIndex {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-act-names-"));
  roots.push(root);
  fs.mkdirSync(path.join(root, "dr-06-podatki"));
  // The rows of the DR-06 map (2026-12-18): the PIT act's own rows and a VAT row that mentions PIT.
  fs.writeFileSync(
    path.join(root, "dr-06-podatki", "MAPA-AKTOW.md"),
    [
      "| Ustawa o PIT | Dz.U. 2026 poz. 592 t.j. | x | ✅ |",
      "| PIT — o podatku dochodowym od osób fizycznych | Dz.U. 2026 poz. 592 t.j. | x | ✅ |",
      "| Ustawa o VAT | Dz.U. 2026 poz. 1263 t.j. | x | ✅ |",
      "| Ustawa VAT art. 86a (samochody 50%/100%) + ustawa PIT art. 12 ust. 2a-2c | Dz.U. 2026 poz. 1263 t.j. | x | ✅ |"
    ].join("\n")
  );
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "lex-act-store-"));
  roots.push(store);
  const offline = (async () => {
    throw new Error("offline");
  }) as never;
  const built = new CoreLawIndex(store, offline);
  built.load(root);
  return built;
}

describe("nazwa aktu w powołaniu", () => {
  it.each([
    ["PIT", "DU/2026/592"],
    ["ustawy o PIT", "DU/2026/592"],
    ["ustawa o PIT", "DU/2026/592"],
    ["VAT", "DU/2026/1263"],
    ["ustawy o VAT", "DU/2026/1263"]
  ])("%s -> %s (skrót otwierający etykietę wygrywa ze wzmianką w wierszu innego aktu)", (act, eli) => {
    expect(index().resolve(act)?.eli).toBe(eli);
  });
});

describe("numer Dz.U. obok nazwy aktu", () => {
  it("słowa nazwy muszą wskazywać tytuł aktu spod tej pozycji", () => {
    expect(namesTitle("ustawy o podatku dochodowym od osób fizycznych (Dz.U. 2026 poz. 1511)", "o Państwowym Instytucie Medycznym Ministerstwa Spraw Wewnętrznych i Administracji")).toBe(false);
    expect(namesTitle("ustawy o podatku dochodowym od osób fizycznych (Dz.U. 2026 poz. 592)", "o podatku dochodowym od osób fizycznych")).toBe(true);
    expect(namesTitle("Dz.U. 2026 poz. 592", "o podatku dochodowym od osób fizycznych")).toBe(true);
  });

  it("nie opisuje aktu z cudzej pozycji Dz.U. (fałszywe VERIFIED w źródle innego aktu)", async () => {
    const requested: string[] = [];
    const fetcher = async (url: string) => {
      requested.push(url);
      const body = url.endsWith("/references")
        ? { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/2019/1500" } }] }
        : { title: "Ustawa z dnia 1 marca 2019 r. o Państwowym Instytucie Medycznym Ministerstwa Spraw Wewnętrznych i Administracji" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const described = await describeEliAct({
      act: "ustawy o podatku dochodowym od osób fizycznych",
      claim: "art. 21 ust. 1 pkt 131 ustawy o podatku dochodowym od osób fizycznych (Dz.U. 2026 poz. 1511)",
      index: null,
      fetcher,
      today: "2026-12-18"
    });
    expect(described).toBeNull();
    expect(requested.some((url) => url.includes("DU/2026/1511"))).toBe(true);
  });

  it("opisuje akt, gdy pozycja Dz.U. jest jego", async () => {
    const fetcher = async (url: string) => {
      const body = url.endsWith("/references")
        ? { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1991/350" } }] }
        : { title: "Ustawa z dnia 26 lipca 1991 r. o podatku dochodowym od osób fizycznych" };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const described = await describeEliAct({
      act: "ustawy o podatku dochodowym od osób fizycznych",
      claim: "art. 21 ust. 1 pkt 131 ustawy o podatku dochodowym od osób fizycznych (Dz.U. 2026 poz. 592)",
      index: null,
      fetcher,
      today: "2026-12-18"
    });
    expect(described?.title).toBe("o podatku dochodowym od osób fizycznych");
    expect(described?.baseEli).toBe("DU/1991/350");
  });
});
