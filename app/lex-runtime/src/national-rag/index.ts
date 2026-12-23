import { activeCountry } from "../jurisdiction.js";
import { RWANDA_SOURCE } from "./rwanda.js";
import { NationalLawStore, type NationalSource } from "./store.js";

/** Countries with their own database of acts. Another country: its NationalSource here. */
const SOURCES: Readonly<Record<string, NationalSource>> = { RW: RWANDA_SOURCE };
const stores = new Map<string, NationalLawStore>();

/** The database of the chosen country, opened when that country is first used; none for Poland (its own core-law copy). */
export function nationalLawStore(country = activeCountry()): NationalLawStore | null {
  const source = SOURCES[country];
  if (!source) return null;
  let store = stores.get(country);
  if (!store) stores.set(country, (store = new NationalLawStore(source)));
  return store;
}

/** Downloads for the chosen country only; server mode keeps going with every country already used. */
export function followJurisdiction(everyCountry = false): void {
  const country = activeCountry();
  if (!everyCountry) for (const [code, store] of stores) if (code !== country) store.stop();
  nationalLawStore(country)?.start();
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
