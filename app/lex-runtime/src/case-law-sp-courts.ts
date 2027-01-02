import { SP_COURTS, SP_DIVISIONS } from "./case-law-sp-courts-data.js";

/** The court named by the first 8 digits of the portal's ruling identifier; null for a court not in the list. */
export const spCourtName = (id: string): string | null => SP_COURTS[id.slice(0, 8)] ?? null;
/** The division named by the identifier's next 7 digits: never read from the text, which names the lower court's division too. */
export const spDivisionName = (id: string): string | null => SP_DIVISIONS[id.slice(0, 15)] ?? null;
