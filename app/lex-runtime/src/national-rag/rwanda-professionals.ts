import { rwandaPages } from "../eli/rwanda.js";
import type { NationalHttp } from "./store.js";

/**
 * Who may act: private notaries from the Ministry of Justice's registry, professional bailiffs from the list of their
 * chamber (Professional Bailiffs Association, Law n° 12/2013). Read on demand and held in memory only: the lists carry
 * people's phone numbers and change every few months, so no copy goes to the disk or to the package.
 */
export const NOTARY_REGISTRY = "https://jrlos.gov.rw/notary-registry";
export const BAILIFF_PAGE = "https://www.pba-co.org/index.php?option=com_content&view=article&id=16&Itemid=126&lang=en";
const KEEP_MS = 12 * 3_600_000;

export type Professional = { name: string; phone: string; email: string; place: string; oath: string; restrictions: string[]; note?: string };
export type Register = { people: Professional[]; asOf: string | null; source: string };
type Word = { text: string; x: number; right: number; y: number };

const plain = (value: string): string => value.toLowerCase().normalize("NFKD").replace(/[\p{M}'’]/gu, "").replace(/[^a-z0-9]+/gu, " ").trim();
const clean = (value: string): string => value.replace(/\s+/gu, " ").trim();

type NotaryRow = { firstName?: string; lastName?: string; phone?: string; email?: string; dateOath?: string; district?: string; sector?: string; cell?: string; status?: string; disabled?: unknown };
type SanctionRow = { firstName?: string; lastName?: string; district?: string; sector?: string; disableReason?: string; punishmentPeriodInMonths?: unknown; punishmentStartDate?: string };

/** The columns the public page shows, no others; a sanctioned notary is on its separate list. */
export function notaries(rows: NotaryRow[], sanctioned: SanctionRow[]): Professional[] {
  const place = (row: { district?: string; sector?: string; cell?: string }) => [row.district, row.sector, row.cell].map((part) => clean(part ?? "")).filter(Boolean).join(" / ");
  const active = rows.filter((row) => (row.status === "Permanent" || row.status === "Intern") && (!row.disabled || row.disabled === "false"));
  return [
    ...active.map((row) => ({
      name: clean(`${row.firstName ?? ""} ${row.lastName ?? ""}`), phone: clean(row.phone ?? ""), email: clean(row.email ?? ""), place: place(row), oath: (row.dateOath ?? "").slice(0, 10),
      restrictions: row.status === "Intern" ? ["praktykant (Intern)"] : []
    })),
    ...sanctioned.map((row) => ({
      name: clean(`${row.firstName ?? ""} ${row.lastName ?? ""}`), phone: "", email: "", place: place(row), oath: "",
      restrictions: [`UKARANY, nie zlecaj: ${clean(row.disableReason ?? "") || "kara dyscyplinarna"}, od ${(row.punishmentStartDate ?? "").slice(0, 10) || "nieustalone"}, miesięcy: ${row.punishmentPeriodInMonths ?? "nieustalone"}`]
    }))
  ];
}

const RESTRICTIONS: Array<[RegExp, string]> = [
  [/hagarits?we/iu, "ZAWIESZONY, nie zlecaj"],
  [/asabiwe/iu, "wniosek izby o wydalenie z zawodu, nie zlecaj"],
  [/IECMS/u, "bez dostępu do systemu IECMS: nie poprowadzi egzekucji elektronicznej"],
  [/rakimeny/iu, "praktykant: nie licytuje nieruchomości (Law n° 12/2013, art. 35)"],
  [/nta myirondoro/iu, "nie podał izbie danych kontaktowych"]
];

/** The chamber's table: a row runs from its number to the next one; its cells may start a line or two lower. */
export function bailiffRows(pages: Word[][]): { people: Professional[]; asOf: string | null } {
  const words = pages.flat();
  const at = (heading: RegExp, usual: number) => (words.find((word) => heading.test(word.text))?.x ?? usual) - 6;
  const columns = [at(/^Amazina/u, 75), at(/^Telef/u, 200), at(/^Imeri/u, 251), at(/^Ikicaro/u, 374), at(/^Icyitonderwa/u, 591)];
  const rows: string[][] = [];
  for (const page of pages) {
    const numbers = page.filter((word) => word.x < columns[0]! && /^\d{1,4}\.?$/u.test(word.text.trim())).sort((a, b) => b.y - a.y);
    if (!numbers.length) continue;
    const heading = page.find((word) => /^Amazina/u.test(word.text))?.y ?? Infinity;
    const cells = page.filter((word) => word.x >= columns[0]! && word.y < heading - 2).sort((a, b) => b.y - a.y || a.x - b.x);
    const held = rows.at(-1);
    const own = numbers.map(() => ["", "", "", "", ""]);
    for (const word of cells) {
      const index = numbers.findLastIndex((number) => word.y <= number.y + 3);
      // Above the first number of a page: the end of the last row of the page before.
      const row = index < 0 ? held : own[index];
      const column = columns.findLastIndex((start) => word.x >= start);
      if (row) row[column] = `${row[column]} ${word.text}`;
    }
    rows.push(...own);
  }
  const people = rows.map((row) => row.map(clean)).filter((row) => row[0]).map(([name, phone, email, place, note]) => ({
    name: name!, phone: phone!, email: email!, place: place!, oath: clean(/Yarahiye\s*([^;,.]*\d{4})/u.exec(note!)?.[1] ?? ""),
    restrictions: RESTRICTIONS.filter(([pattern]) => pattern.test(note!)).map(([, meaning]) => meaning), ...(note ? { note } : {})
  }));
  const day = /KU WA\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(words.map((word) => word.text).join(" "));
  return { people, asOf: day ? `${day[3]}-${day[2]!.padStart(2, "0")}-${day[1]!.padStart(2, "0")}` : null };
}

const held = new Map<string, { at: number; register: Register }>();
export async function professionalRegister(profession: "notary" | "bailiff", http: NationalHttp, now = Date.now()): Promise<Register> {
  const known = held.get(profession);
  if (known && now - known.at < KEEP_MS) return known.register;
  let register: Register;
  if (profession === "notary") {
    const [rows, sanctioned] = await Promise.all([http.json<NotaryRow[]>(`${NOTARY_REGISTRY}/api/notaries`), http.json<SanctionRow[]>(`${NOTARY_REGISTRY}/api/disabled-notaries`)]);
    register = { people: notaries(rows, sanctioned), asOf: new Date(now).toISOString().slice(0, 10), source: `${NOTARY_REGISTRY}/index.html` };
  } else {
    // The file's name changes with every update; the chamber's page names the current one.
    const page = new TextDecoder().decode(await http.bytes(BAILIFF_PAGE, "text/html"));
    const href = /href="([^"]*Urutonde[^"]*\.pdf)"/iu.exec(page)?.[1];
    const file = href ? new URL(href.replace(/&amp;/gu, "&"), BAILIFF_PAGE) : null;
    if (!file || file.hostname !== "www.pba-co.org") throw new Error("COUNTRY_REGISTER_NOT_FOUND");
    register = { ...bailiffRows(await rwandaPages(await http.bytes(file.href, "application/pdf"))), source: file.href };
  }
  if (register.people.length < 50) throw new Error("COUNTRY_REGISTER_UNREADABLE");
  held.set(profession, { at: now, register });
  return register;
}

/** Those whose name has every word asked for and whose office is in the district; the unrestricted first. */
export function findProfessionals(people: Professional[], asked: { name?: string; district?: string }): Professional[] {
  const name = plain(asked.name ?? "").split(" ").filter(Boolean), place = plain(asked.district ?? "");
  return people
    .filter((person) => { const words = plain(person.name).split(" "); return name.every((word) => words.some((own) => own.startsWith(word))); })
    .filter((person) => !place || ` ${plain(person.place)} `.includes(` ${place} `))
    .sort((a, b) => a.restrictions.length - b.restrictions.length);
}

export const BAR_SEARCH = "https://rbamis.rwandabar.rw/external-search";
const BAR_API = "https://api-rbamis.rwandabar.rw/api/advocates/external-search";
type AdvocateRow = { firstName?: string | null; lastName?: string | null; regNumber?: string | null; status?: string | null; practicingStatus?: string | null; advocateType?: string | null; lawFirmName?: string | null; districtName?: string | null; publishInformation?: boolean | null };
export type Advocate = Professional & { regNumber: string; status: string; lawFirm: string };

/**
 * The Bar Association's own public search, by name. Its answer carries far more than the page shows (identity number,
 * date of birth, next of kin, 2026-12-30): only the fields named here are read, the rest never leaves this function.
 */
export async function advocates(name: string, http: NationalHttp): Promise<Advocate[]> {
  // The portal looks for one string in one field; the other words are checked here.
  const word = plain(name).split(" ").sort((a, b) => b.length - a.length)[0] ?? "";
  if (word.length < 3) return [];
  const rows = await http.json<AdvocateRow[]>(`${BAR_API}?q=${encodeURIComponent(word)}`);
  if (!Array.isArray(rows)) throw new Error("COUNTRY_REGISTER_UNREADABLE");
  const people = rows.map((row): Advocate => {
    const status = clean(row.status ?? ""), shown = row.publishInformation !== false;
    return {
      name: clean(`${row.firstName ?? ""} ${row.lastName ?? ""}`), phone: "", email: "", place: shown ? clean(row.districtName ?? "") : "", oath: "",
      regNumber: clean(row.regNumber ?? ""), status: [status, clean(row.practicingStatus ?? "")].filter(Boolean).join(" / "), lawFirm: shown ? clean(row.lawFirmName ?? "") : "",
      restrictions: [...(status === "ACTIVE" ? [] : [`status ${status || "nieustalony"}: nie zakładaj prawa do zastępstwa, potwierdź w izbie`]), ...(row.advocateType === "INTERN" ? ["aplikant (Intern)"] : [])]
    };
  });
  return findProfessionals(people, { name }) as Advocate[];
}
