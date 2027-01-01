import { createHash } from "node:crypto";
import { rwandaColumn, rwandaColumned, rwandaLines, type rwandaPages } from "../eli/rwanda.js";
import { oneLine, type NationalHttp, type NationalRow, type NationalUnit } from "./store.js";

/**
 * Rwanda Revenue Authority: how the tax and customs law is applied. Public rulings and rules of the Commissioner General,
 * the EAC Customs Management Act, the Common External Tariff and the EAC Gazette (customs changes and remissions). The
 * laws and orders listed there are left out: they are on the gazette portal.
 */
export const RRA = "https://www.rra.gov.rw";
const PAGES = ["/en/laws-policies-and-rulings", "/en/customs-services/eac-customs-union", "/en/customs-services/eac-gazette", "/en/customs-services/other-protocol"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function plain(html: string): string {
  return oneLine(html.replace(/<[^>]+>/gu, " ").replace(/&nbsp;/gu, " ").replace(/&amp;/gu, "&").replace(/&(?:#0?39|rsquo|lsquo);/gu, "'").replace(/&(?:quot|ldquo|rdquo);/gu, '"').replace(/&[a-z]+;/gu, " "));
}

/** "03/10/2025", "15th April 2024", "June 2025", "2017 Version", from a title or a file's name. */
export function writtenDate(text: string): string {
  const value = text.replace(/_/gu, " ");
  const numeric = [...value.matchAll(/(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?!\d)/gu)][0];
  if (numeric) return `${numeric[3]}-${numeric[2]!.padStart(2, "0")}-${numeric[1]!.padStart(2, "0")}`;
  const word = /(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})/iu.exec(value);
  const american = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),\s*(\d{4})/iu.exec(value);
  if (american) return `${american[3]}-${String(MONTHS.indexOf(american[1]!.toLowerCase()) + 1).padStart(2, "0")}-${american[2]!.padStart(2, "0")}`;
  if (word) {
    // "No. 32 October 2025": the number of the issue, not a day.
    const day = word[1] && !/n[o0]\.?\s*$/iu.test(value.slice(0, word.index)) ? word[1] : "1";
    return `${word[3]}-${String(MONTHS.indexOf(word[2]!.toLowerCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  const year = /(?<!\d)(20[0-3]\d)(?!\d)/u.exec(value)?.[1];
  return year ? `${year}-01-01` : "";
}

function kindOf(name: string): string {
  if (/common external tariff/iu.test(name)) return "tariff";
  if (/customs management act/iu.test(name)) return "customs act";
  if (/\bgazette\b|\bvol\.?\s*at\b/iu.test(name)) return "eac gazette";
  if (/public ruling/iu.test(name)) return "public ruling";
  if (/commissioner|directives|guideline|service note/iu.test(name)) return "commissioner general rules";
  if (/rules? of origin|protocol|treaty/iu.test(name)) return "customs union";
  return "list";
}

export function guidanceRows(pages: string[]): NationalRow[] {
  const rows = new Map<string, NationalRow>();
  for (const page of pages) {
    for (const [, href, label] of page.matchAll(/<a[^>]*href="([^"#]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/giu)) {
      const address = new URL(href!, RRA);
      const file = decodeURIComponent(address.pathname.split("/").at(-1)!);
      const name = plain(label!);
      // Laws, orders and court cases: on amategeko.gov.rw, with their amendments.
      if (address.hostname !== "www.rra.gov.rw" || !name || /^(?:law|ministerial|presidential|prime\s+min\S*)\b/iu.test(name) || /^ruling\s+cas|taxpayers convicted/iu.test(name)) continue;
      // A part of the links is written with http; the site gives the same files over https.
      address.protocol = "https:";
      const ref = `rra:${address.pathname}`;
      const type = kindOf(`${name} ${/gazette|vol/iu.test(file) && !/ruling|directive|official/iu.test(name) ? "eac gazette" : ""}`);
      const titled = type === "eac gazette" && !/gazette/iu.test(name) ? `EAC Gazette ${name}` : name;
      const known = rows.get(ref);
      if (known) continue;
      rows.set(ref, { ref, file: address.pathname, section: "guidance", name: titled, date: type === "public ruling" ? writtenDate(file) : writtenDate(name) || writtenDate(file), category: "Rwanda Revenue Authority", type, caseNo: "", court: "", stage: "", kind: type, languages: "en", keywords: "", number: "", url: address.href });
    }
  }
  return [...rows.values()];
}

export async function readGuidanceList(http: NationalHttp): Promise<NationalRow[]> {
  const pages: string[] = [];
  for (const page of PAGES) pages.push(new TextDecoder().decode(await http.bytes(`${RRA}${page}`, "text/html")));
  const rows = guidanceRows(pages);
  if (rows.length < 50) throw new Error("NATIONAL_GUIDANCE_INCOMPLETE");
  return rows;
}

const CODE = /^(\d{4}(?:\.\d{2}(?:\.\d{2})?)?)\s+(.*)$/u;
// The rate closes the line ("85% or more by weight" earlier in it is a description).
const RATE = /\s((?:\d+(?:\.\d+)? ?%|SI|Free)(?: (?:or|to) .*)?)$/u;

/** The tariff by its codes: the eight-digit lines with their rate, under the text of the headings above them. */
export function tariffUnits(lines: string[]): NationalUnit[] {
  const units: NationalUnit[] = [];
  // Schedule 1 (all codes), Schedule 2 (the rates of the sensitive items, "SI" in the first), then tables of past changes.
  const starts = lines.flatMap((line, index) => (/^SCHEDULE 2$/iu.test(line) ? [index] : []));
  const sensitive = starts.at(-1) ?? lines.length;
  const changes = lines.findIndex((line, index) => index > sensitive && /^TABLE I\b/u.test(line));
  const end = changes < 0 ? lines.length : changes;
  let schedule = "Schedule 1", heading = "", group = "", open: { code: string; text: string } | null = null;
  const close = (): void => {
    if (!open) return;
    const { code, text } = open;
    open = null;
    if (/^\d{4}\.\d{2}\.\d{2}$/u.test(code)) units.push({ unit: code, heading: `${heading} ${text.replace(/^[-–\s]+/u, "")}`.replace(/\s+/gu, " ").trim().slice(0, 300), text: [`CET ${schedule}`, heading, group, `${code} ${text}`].filter(Boolean).join("\n") });
  };
  for (const [index, line] of lines.slice(0, end).entries()) {
    if (index === sensitive) {
      close();
      schedule = "Schedule 2 (sensitive items: this rate applies)";
      heading = group = "";
    }
    if (/COMMON EXTERNAL TARIFF|^SCHEDULE/u.test(line)) continue;
    const own = /^(\d{2}\.\d{2})\s+(?:(\d{4}\.\d{2}\.\d{2})\s+)?(.*)$/u.exec(line);
    if (own) {
      close();
      heading = `${own[1]} ${own[2] ? own[3]!.replace(RATE, "") : own[3]}`.trim();
      group = "";
      if (own[2]) open = { code: own[2], text: own[3]! };
      continue;
    }
    const coded = CODE.exec(line);
    if (coded && coded[1]!.includes(".")) {
      close();
      open = { code: coded[1]!, text: coded[2]! };
    } else if (/^-/u.test(line)) {
      close();
      group = line;
    } else if (open && line.length < 160 && !/^(?:Heading|H\.?S|No\.?|Code|Unit|Rate|Description|\d+$)/iu.test(line)) {
      // A wrapped description: before the unit and rate, or simply under them.
      const rate = RATE.exec(open.text);
      open.text = rate && !/^(?:or|USD|whichever|\$)/iu.test(line) ? `${open.text.slice(0, rate.index)} ${line}${rate[0]}` : `${open.text} ${line}`;
    } else if (heading && !open && line && line.length < 160 && !/^\d+$/u.test(line)) heading = `${heading} ${line}`.slice(0, 400);
  }
  close();
  for (let at = end; at < lines.length; at += 60) units.push({ unit: `changes ${(at - end) / 60 + 1}`, heading: "Changes of the tariff listed in this edition", text: lines.slice(at, at + 60).join("\n") });
  return units;
}

/** Sections of the EAC Customs Management Act ("135. (1) Where …"); a marginal title is mixed into the lines. */
export function customsActUnits(lines: string[]): NationalUnit[] {
  // The arrangement of sections in front gives the titles.
  const titles = new Map<string, string>();
  const starts: Array<{ unit: string; at: number }> = [];
  let next = 1;
  const body = lines.findIndex((line, index) => index > 40 && /(?:^|\s)1\.\s*\(1\)/u.test(line));
  for (const line of lines.slice(0, Math.max(body, 0))) {
    const title = /^(\d{1,3}[A-Z]?)\.\s+(\p{Lu}.{3,140})$/u.exec(line);
    if (title && !titles.has(title[1]!)) titles.set(title[1]!, title[2]!);
  }
  for (let index = Math.max(body, 0); index < lines.length && next <= 260; index += 1) {
    const found = /(?:^|\s)(\d{1,3})\.\s*(?:[—–-]?\s*\(1\)|\p{Lu})/u.exec(lines[index]!);
    const number = Number(found?.[1]);
    // In order, a missing one or two stepped over: a number inside a sentence is no section.
    if (found && number >= next && number <= next + 2) {
      starts.push({ unit: String(number), at: index });
      next = number + 1;
    }
  }
  return starts.map(({ unit, at }, index) => ({ unit, heading: titles.get(unit) ?? "", text: lines.slice(at, starts[index + 1]?.at ?? lines.length).join("\n").slice(0, 20_000) }));
}

export function guidanceUnits(pages: Awaited<ReturnType<typeof rwandaPages>>, type: string): Map<string, NationalUnit[]> {
  const units = new Map<string, NationalUnit[]>();
  const written = pages.filter((page) => page.length >= 5).length;
  if (!written || written < pages.length / 3) return units;
  // Rulings and rules are printed like the gazette, in three columns; the English one answers first.
  if (type !== "tariff" && type !== "customs act" && pages.filter(rwandaColumned).length >= written / 2) {
    for (const language of ["en", "rw", "fr"] as const) {
      units.set(language, pages.flatMap((page, index) => {
        const text = rwandaColumned(page) ? rwandaColumn([page], language) : rwandaLines(page).join("\n");
        return text.trim() ? [{ unit: `s. ${index + 1}`, heading: `page ${index + 1}`, text }] : [];
      }));
    }
    return units;
  }
  const lines = pages.map((page) => rwandaLines(page));
  const read = type === "tariff" ? tariffUnits(lines.flat()) : type === "customs act" ? customsActUnits(lines.flat()) : [];
  units.set("en", read.length > 100 ? read : lines.flatMap((page, index) => (page.join("").trim() ? [{ unit: `s. ${index + 1}`, heading: `page ${index + 1}`, text: page.join("\n") }] : [])));
  return units;
}

export async function readGuidance(url: string, http: NationalHttp): Promise<{ data: Uint8Array; sha256: string }> {
  const address = new URL(url);
  if (address.protocol !== "https:" || address.hostname !== "www.rra.gov.rw") throw new Error("NATIONAL_FILE_ADDRESS");
  const data = await http.bytes(address.href, "application/pdf", 180_000);
  return { data, sha256: createHash("sha256").update(data).digest("hex") };
}
