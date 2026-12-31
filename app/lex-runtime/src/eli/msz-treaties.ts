// Internetowa Baza Traktatowa of the Ministry of Foreign Affairs: scans of the treaties whose text
// ELI does not publish (it stood in an annex to the number: CMR DU/1962/238, COTIF DU/1985/158).
// The treaty is found by its signing date (from the ELI title) and taken only when the base gives the
// same Dz.U. publication. The ministry calls the base informative, so the copy says where it is from.

export const MSZ_TREATIES = "https://traktaty.msz.gov.pl";
export const MSZ_NOTICE =
  "Tekst ze skanu w Internetowej Bazie Traktatowej MSZ (ELI go nie publikuje), odczytany OCR: baza ma charakter informacyjny, wiąże ogłoszenie w Dz.U.; przed cytowaniem porównaj ze skanem i sprawdź w ELI sprostowania przekładu.";

// Rodzaje umów: wielostronne i dwustronne obowiązujące, potem wygasłe.
const KINDS = [2, 1, 5, 4] as const;
const MAX_REQUESTS = 8;
const TIMEOUT_MS = 60_000;
const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];

export type MszTreatyFile = { url: string; languages: number };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Dates of an ELI title as the base's form writes them (dd-mm-yyyy), in the title's order. */
export function signingDates(title: string): string[] {
  const dates = [...title.matchAll(/(\d{1,2})\s+(\p{L}+)\s+(\d{4})/gu)].flatMap((match) => {
    const month = MONTHS.indexOf(match[2]!.toLocaleLowerCase("pl")) + 1;
    return month ? [`${match[1]!.padStart(2, "0")}-${String(month).padStart(2, "0")}-${match[3]}`] : [];
  });
  return [...new Set(dates)];
}

// The base's own date can differ from the title in ELI: the Covenants of DU/1977/167 and 169 are "dnia 19 grudnia 1966 r."
// there and 16-12-1966 in the base, so the exact day found neither. The Dz.U. publication still decides which one it is.
/** Raised when the base is asked in a new way: a copy that found nothing the old way is asked again. */
export const MSZ_SEARCH = 2;
const DAYS_AROUND = 7;
function daysFrom(date: string, days: number): string {
  const [day, month, year] = date.split("-").map(Number);
  const moved = new Date(Date.UTC(year!, month! - 1, day! + days));
  return `${String(moved.getUTCDate()).padStart(2, "0")}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}-${moved.getUTCFullYear()}`;
}

/** The Polish file of the entry published under this ELI number ("1962/49/238" or "2019/1487"). */
export function mszTreatyFile(html: string, eli: string): MszTreatyFile | null {
  const [, year, position] = /^DU\/(\d{4})\/(\d+)$/u.exec(eli) ?? [];
  if (!year) return null;
  for (const entry of html.split("Tytuł umowy:").slice(1)) {
    const published = /Publikacja umowy:[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>/u.exec(entry)?.[1] ?? "";
    if (![...published.matchAll(/(\d{4})\/(?:\d+\/)?(\d+)/gu)].some((match) => match[1] === year && Number(match[2]) === Number(position))) continue;
    for (const file of entry.matchAll(/<td[^>]*>((?:(?!<\/td>)[\s\S])*)<\/td>\s*<td[^>]*>\s*<b>\s*<a[^>]*?iddok=(\d+)/gu)) {
      const label = file[1]!.replace(/<[^>]+>/gu, " ").toLocaleLowerCase("pl");
      if (!label.includes("polski")) continue;
      return { url: `${MSZ_TREATIES}/getFile.php?action=getfile;0&iddok=${file[2]}`, languages: Math.max(1, label.match(/\p{L}+(?:ski|cki)\b/gu)?.length ?? 1) };
    }
  }
  return null;
}

/** Asks the base for the week around one signing date at a time; one request for a usual treaty, never more than MAX_REQUESTS. */
export async function findMszTreaty(fetcher: Fetch, act: { eli: string; title: string }, pause: () => Promise<void> = async () => undefined): Promise<MszTreatyFile | null> {
  let left = MAX_REQUESTS;
  for (const kind of KINDS) {
    for (const date of signingDates(act.title)) {
      if (left <= 0) return null;
      if (left < MAX_REQUESTS) await pause();
      left -= 1;
      const response = await fetcher(`${MSZ_TREATIES}/umowa-${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "LexMachina-core-law-index/1.0" },
        body: new URLSearchParams({ tytulUmowy: "", dataPR: "", dataOD: daysFrom(date, -DAYS_AROUND), dataDO: daysFrom(date, DAYS_AROUND), dataPRppp: "", dataODppp: "", dataDOppp: "", button: "SZUKAJ" }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (!response.ok) throw new Error(`MSZ_HTTP_${response.status}`);
      const html = await response.text();
      // A page of the site's protection instead of the form: the base does not want this request.
      if (!html.includes("tytulUmowy")) throw new Error("MSZ_REFUSED");
      const file = mszTreatyFile(html, act.eli);
      if (file) return file;
    }
  }
  return null;
}
