import { activeCountry, lawBaseClosed } from "../jurisdiction.js";
import { RWANDA_SOURCE } from "./rwanda.js";
import type { OcrEngine } from "../document-ingestion.js";
import { NationalMeaning } from "./meaning.js";
import { NationalLawStore, type NationalOcr, type NationalSource } from "./store.js";

/** Countries with their own database of acts. Another country: its NationalSource here. */
const SOURCES: Readonly<Record<string, NationalSource>> = { RW: RWANDA_SOURCE };
const stores = new Map<string, NationalLawStore>();
let scanReader: NationalOcr | null = null;

/** The OCR of the application reads the scans among a country's documents; its boxes are pixels from the top of the page. */
export function setNationalOcr(engine: OcrEngine): void {
  scanReader = async (data, pages) => {
    const read = await engine.recognizePages(data, Array.from({ length: pages }, (_, index) => index + 1));
    return read.sort((a, b) => a.page - b.page).map((page) => {
      const lines = (page.lines ?? []).filter((line) => line.box && line.text.trim() && !line.stamp);
      const width = page.image?.width ?? Math.max(1, ...lines.map((line) => line.box![2]));
      const point = 595 / width;
      // Without places of the lines the page is one column in its reading order.
      if (!lines.length) return page.text.split("\n").filter((text) => text.trim()).map((text, index) => ({ text, x: 0, right: 500, y: -14 * index }));
      return lines.map((line) => ({ text: line.text, x: line.box![0] * point, right: line.box![2] * point, y: -((line.box![1] + line.box![3]) / 2) * point }));
    });
  };
  for (const store of stores.values()) store.ocr = scanReader;
}

/** The database of the chosen country, opened when that country is first used; none for Poland (its own core-law copy). */
export function nationalLawStore(country = activeCountry()): NationalLawStore | null {
  const source = SOURCES[country];
  if (!source || lawBaseClosed(country)) return null;
  let store = stores.get(country);
  if (!store) {
    stores.set(country, (store = new NationalLawStore(source)));
    store.ocr = scanReader;
    store.meaning = new NationalMeaning(store);
  }
  return store;
}

/** Downloads for the chosen country only; server mode keeps going with every country already used. */
export function followJurisdiction(everyCountry = false): void {
  const country = activeCountry();
  if (!everyCountry) for (const [code, store] of stores) if (code !== country) {
    store.stop();
    store.meaning?.stop();
  }
  const chosen = nationalLawStore(country);
  chosen?.start();
  chosen?.meaning?.start();
}

export function closeNationalLaw(): void {
  for (const store of stores.values()) store.close();
  stores.clear();
}

/** A store for a test, in place of the country's own. */
export function setNationalLawStore(country: string, store: NationalLawStore | null): void {
  if (store) stores.set(country, store);
  else stores.delete(country);
}
