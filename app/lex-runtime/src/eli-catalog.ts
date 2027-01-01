// Catalogue of every Polish act in force with a consolidated text (user, 2026-11-13: "RAG
// wszystkich obowiązujących aktów z ELI — teksty jednolite i nowelizacje, rozporządzenia, z
// monitorowaniem stanu raz na dzień, praca na lokalnej kopii"). Built from the ELI API: every
// in-force announcement of a consolidated text (Obwieszczenie … w sprawie ogłoszenia jednolitego
// tekstu), its base act, the newest t.j. per base act and the amendments after it. The core-law
// index (core-law-index.ts) takes these acts as its own and downloads, checks daily and reads
// them like the acts of the DR maps. The build resumes after an interruption: what was read is
// kept in the catalogue file after every batch.
import fs from "node:fs";
import path from "node:path";
import { withEliMirror } from "./eli/eli-mirror.js";

export const ELI_CATALOG_API = "https://api.sejm.gov.pl/eli";
export const CATALOG_REFRESH_MS = 24 * 60 * 60 * 1000;
// A new amendment to an unchanged t.j.: every act's amendments are read again at least this often.
export const AMENDMENTS_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

type RefAct = { ELI?: string; promulgation?: string; announcementDate?: string };

/**
 * Amendments after a consolidated text, by the skills' monitoring rule (check_nowelizacje.py,
 * F-153): "Akty zmieniające" of the base act published after the earlier of the t.j.'s legal
 * status date and its publication — a change published between them is not in the text.
 * United (F-155) with ELI's own "Nowelizacje po tekście jednolitym" — a relation of the t.j.'s
 * /references, not of the base act (the catalogue read it from the base act before: always empty).
 */
export function amendmentsAfterTj(
  tj: { legalStatusDate?: string; promulgation?: string; announcementDate?: string } | null,
  baseReferences: Record<string, unknown> | null,
  tjReferences: Record<string, unknown> | null = null
): Array<{ eli: string; date: string | null }> {
  const found = new Map<string, string | null>();
  for (const item of (tjReferences?.["Nowelizacje po tekście jednolitym"] as unknown[] | undefined) ?? []) {
    const wrapper = (item && typeof item === "object" ? item : {}) as { act?: RefAct; date?: string; id?: string };
    const eli = eliId(wrapper.act?.ELI ?? wrapper.id);
    if (eli) found.set(eli, wrapper.date ?? null);
  }
  const marks = [tj?.legalStatusDate, tj?.promulgation, tj?.announcementDate].filter((value): value is string => Boolean(value));
  const threshold = marks.sort()[0];
  for (const item of (baseReferences?.["Akty zmieniające"] as unknown[] | undefined) ?? []) {
    const wrapper = (item && typeof item === "object" ? item : {}) as { act?: RefAct; date?: string };
    const act = wrapper.act ?? (wrapper as RefAct);
    const eli = eliId(act.ELI);
    const published = act.promulgation || act.announcementDate || "";
    // ">=": a t.j. "z uwzględnieniem zmian z przepisów ogłoszonych przed dniem X" leaves out a change
    // published on X (jamarpl21/prawo-pl-eli, api.md: k.p.c. DU/2026/468); one day too many is checked
    // against the text, one too few is a missed amendment.
    if (eli && threshold && published && published >= threshold) found.set(eli, wrapper.date ?? found.get(eli) ?? null);
  }
  return [...found.entries()].map(([eli, date]) => ({ eli, date })).sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.eli.localeCompare(b.eli));
}

export type CatalogAct = {
  // Base act ("DU/2001/1371") and its newest in-force consolidated text ("DU/2025/1490").
  eli: string;
  tj: string;
  tjDate: string | null;
  title: string;
  type: string;
  inForce: boolean;
  // Amendments published after the t.j. (not in its text): ELI and the date the change applies.
  amendmentsAfter: string[];
  amendments?: Array<{ eli: string; date: string | null }>;
  // Last check of the amendments (rechecked in parts every AMENDMENTS_RECHECK_MS).
  amendmentsCheckedAt?: string | null;
  // DR modules: from the skills' act maps when the act is there, otherwise from the title.
  domains: string[];
  domainSource: "MAP" | "TITLE";
};

export type EliCatalog = {
  schemaVersion: 1;
  builtAt: string | null;
  // Notices read (ELI of the announcement -> base acts and date); resumable.
  notices: Record<string, { date: string | null; base: string[] }>;
  acts: Record<string, CatalogAct>;
  complete: boolean;
  // Acts in force without a consolidated text: treaties, and statutes and decrees that regulate on their own.
  plain?: Record<string, PlainAct>;
  plainReadAt?: string | null;
};

export type PlainAct = { title: string; type: string };

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

// The catalogue took only acts with an announcement of a consolidated text. A treaty never has one and many statutes
// were never consolidated: 29 of 1667 treaties in force were held, not the Convention on the Rights of the Child
// (user, 2026-12-31).
export const TREATY_TYPES = ["Umowa międzynarodowa", "Konwencja", "Protokół", "Porozumienie", "Traktat", "Układ", "Statut"] as const;
const PLAIN_TYPES = [...TREATY_TYPES, "Ustawa", "Dekret"] as const;
// Statutes with nothing of their own to read: they change, repeal, ratify or close a budget year.
export const NO_OWN_RULES = /(?:^|\s)(?:o\s+zmianie|zmieniając\p{L}*|o\s+uchyleniu|uchylając\p{L}*|o\s+ratyfikacji|w\s+(?:sprawie|przedmiocie)\s+ratyfikacji|o\s+upoważnieniu\s+do\s+ratyfikacji|o\s+wyrażeniu\s+zgody|o\s+wypowiedzeniu|o\s+prowizor\p{L}*|o\s+zamknięci\p{L}*\s+rachunk\p{L}*)(?![\p{L}])/iu;

export function isPlainAct(act: { title: string; type: string }): boolean {
  if ((TREATY_TYPES as readonly string[]).includes(act.type)) return true;
  if (!["Ustawa", "Dekret"].includes(act.type)) return false;
  if (/^Ustawa\s+budżetowa|budżetow\p{L}*\s+na\s+(?:rok|lata)|budżecie\s+państwa\s+na/iu.test(act.title)) return false;
  const subject = act.title.replace(/\s+/gu, " ").replace(/^.{0,60}?\d{4}(?:\s*r\.?)?\s+/u, "");
  // "o zmianie" opens the title of an amending act; further on it is one part of a statute's own subject.
  return !NO_OWN_RULES.test(` ${subject.split(" ").slice(0, 6).join(" ")}`);
}

const DR = {
  "01": "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
  "02": "dr-02-prawo-cywilne-rodzinne-gospodarcze",
  "03": "dr-03-prawo-karne-wykroczenia-egzekucja",
  "04": "dr-04-prawo-pracy-zus-swiadczenia",
  "05": "dr-05-prawo-administracyjne-sadowoadministracyjne",
  "06": "dr-06-podatki-finanse-publiczne-aml",
  "07": "dr-07-zamowienia-publiczne-fundusze-ue",
  "08": "dr-08-samorzad-terytorialny-prawo-lokalne",
  "09": "dr-09-budownictwo-srodowisko-energia-transport",
  "10": "dr-10-zdrowie-farmacja-zywnosc-rolnictwo",
  "11": "dr-11-cyfrowe-cyber-ai-dane-ip",
  "12": "dr-12-sadownictwo-prokuratura-zawody-prawnicze",
  "13": "dr-13-sluzby-bezpieczenstwo-informacje-niejawne",
  "14": "dr-14-prawo-ue-miedzynarodowe-prawa-czlowieka",
  "15": "dr-15-compliance-iso-governance-audyt"
} as const;

// The issuing minister and the subject in the title -> DR (a heuristic, named as such: domainSource TITLE).
const TITLE_RULES: Array<[RegExp, keyof typeof DR]> = [
  [/podat|akcyz|cło|celn|ordynacj\p{L}* podatk|finans\p{L}* publiczn|budżet|rachunkow|Ministra Finansów|przeciwdziałani\p{L}* praniu|bankow|kredyt|ubezpieczeń gospodarcz|kapitałow|giełd/iu, "06"],
  [/zamówie\p{L}* publiczn|koncesj\p{L}* na roboty|partnerstwie publiczno|funduszy europejsk|polityki spójności/iu, "07"],
  [/samorząd|gmin|powiat|województw|wojewod|metropolitaln|referendum lokaln/iu, "08"],
  [/budowl|planowani\p{L}* przestrzenn|środowisk|odpad|energ|klimat|wod\p{L}* |transport|drog|kolej|lotnic|morsk|żegl|geodez|górnicz|gazow|paliw|Ministra Infrastruktury|Ministra Klimatu|Ministra Rozwoju i Technologii|nieruchomości|mieszkan|lasach|łowiec/iu, "09"],
  [/zdrow|lecznicz|farmac|lekar|pielęgniar|pacjent|szpital|żywnoś|weteryn|rolni|nasien|zwierząt|roślin|Ministra Zdrowia|Ministra Rolnictwa|sanitar|epidem|narkoman|alkohol/iu, "10"],
  [/danych osobowych|cyberbezpiecz|telekomunik|elektroniczn|informatyz|cyfryzac|sztucznej inteligencji|prawie autorskim|własności przemysłowej|Ministra Cyfryzacji|zaufania|podpis\p{L}* elektron/iu, "11"],
  [/sądów|sąd\p{L}* powszechn|Sądzie Najwyższym|prokurat|adwokat|radc|notari|komornik|kurator|Krajowej Radzie Sądownictwa|kosztach sądowych|Ministra Sprawiedliwości/iu, "12"],
  [/Policj|wojsk|obron|żołnierz|służb\p{L}* (?:specjaln|celno|więzien)|Straży (?:Granicznej|Pożarnej)|informacji niejawnych|bezpieczeństw\p{L}* (?:państwa|wewnętrzn)|Agencji Bezpieczeństwa|broni|amunicj|Ministra Spraw Wewnętrznych|Ministra Obrony|ochronie ludności|zarządzani\p{L}* kryzysow/iu, "13"],
  [/umow\p{L}* międzynarodow|ratyfik|Unii Europejskiej|Konwencj/iu, "14"],
  [/sygnalist|biegłych rewidentach|audyt|nadzorze publicznym|normalizac|akredytac/iu, "15"],
  [/pracy|zatrudnieni|emerytur|rent\p{L}* |ubezpieczeń społecznych|zasiłk|świadcze\p{L}* (?:rodzin|socjaln)|pomocy społecznej|niepełnosprawn|Ministra Rodziny|związk\p{L}* zawodow|bezrobot/iu, "04"],
  [/karn|wykrocze|przestęp|więziennictw|egzekuc|probacj/iu, "03"],
  [/cywiln|rodzin\p{L}* i opiekuńcz|spół|upadłości|restrukturyzac|ksiąg\p{L}* wieczyst|własności lokali|spółdziel|fundacj|stowarzysz|gospodarcz|przedsiębiorc|konsument|spadk/iu, "02"],
  [/postępowani\p{L}* administracyjn|sądów administracyjnych|cudzoziem|ewidencji ludności|dowod\p{L}* osobist|stanu cywilnego|oświat|szkoln|nauk\p{L}* |szkolnictw|kultur|zabytk|sport|mediów|radiofonii|petycj|dostępie do informacji publicznej|Ministra Edukacji|Ministra Nauki/iu, "05"],
  [/Konstytucj|Trybunale Konstytucyjnym|Sejm|Senat|Prezydent|Rad\p{L}* Ministrów|wybor|Kodeks wyborczy|Rzecznik\p{L}* Praw Obywatelskich|Najwyższej Izbie Kontroli|ogłaszaniu aktów normatywnych/iu, "01"]
];

/** DR modules of an act by its title (the minister issuing it and its subject). */
export function domainsByTitle(title: string): string[] {
  const hits: string[] = [];
  for (const [pattern, dr] of TITLE_RULES) if (pattern.test(title) && !hits.includes(DR[dr])) hits.push(DR[dr]);
  return hits.slice(0, 2).length ? hits.slice(0, 2) : [DR["05"]];
}

export function emptyCatalog(): EliCatalog {
  return { schemaVersion: 1, builtAt: null, notices: {}, acts: {}, complete: false };
}

export function catalogFile(directory: string): string {
  return path.join(directory, "eli-catalog.json");
}

export function loadCatalog(directory: string): EliCatalog {
  try {
    const value = JSON.parse(fs.readFileSync(catalogFile(directory), "utf8")) as EliCatalog;
    return value?.schemaVersion === 1 ? value : emptyCatalog();
  } catch {
    return emptyCatalog();
  }
}

function saveCatalog(directory: string, catalog: EliCatalog): void {
  fs.mkdirSync(directory, { recursive: true });
  const target = catalogFile(directory);
  fs.writeFileSync(`${target}.tmp`, JSON.stringify(catalog));
  fs.renameSync(`${target}.tmp`, target);
}

const eliId = (value: unknown): string | null => {
  const id = typeof value === "string" ? value : (value as { id?: unknown } | null)?.id;
  return typeof id === "string" && /^[A-Z]{2}\/\d{4}\/\d+$/u.test(id) ? id : null;
};

/**
 * Builds or refreshes the catalogue: the list of in-force announcements (a few requests), the
 * details of announcements not read yet, then the base acts not read yet or whose newest t.j.
 * changed. Saved after every batch: an interrupted build continues where it stopped.
 */
export async function refreshEliCatalog(args: {
  directory: string;
  fetcher?: Fetch;
  // ELI -> DR modules of the skills' act maps (core-law-index refs).
  mapDomains?: (eli: string) => string[];
  gapMs?: number;
  batch?: number;
  now?: () => number;
  onProgress?: (stage: string, done: number, total: number) => void;
  // Stop after this many requests (a long build goes in parts between the index's ticks).
  maxRequests?: number;
  // Acts with an unchanged t.j. whose amendments are read again in this run, at most (ELI's list of changes covers the others).
  maxRechecks?: number;
}): Promise<{ catalog: EliCatalog; requests: number; complete: boolean }> {
  const fetcher = args.fetcher ?? (globalThis.fetch.bind(globalThis) as unknown as Fetch);
  const gap = args.gapMs ?? 750;
  const batch = args.batch ?? 25;
  const now = args.now ?? Date.now;
  const limit = args.maxRequests ?? Infinity;
  const catalog = loadCatalog(args.directory);
  let requests = 0;
  const get = async (url: string): Promise<unknown> => {
    if (requests >= limit) throw new Error("ELI_CATALOG_REQUEST_LIMIT");
    requests += 1;
    if (gap) await new Promise((resolve) => setTimeout(resolve, gap));
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await withEliMirror(fetcher as never)(url, { signal: AbortSignal.timeout(60_000) });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`ELI_HTTP_${response.status}`);
        return await response.json();
      } catch (error) {
        if (attempt >= 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      }
    }
  };
  const readAmendments = async (eli: string, tj: string) =>
    amendmentsAfterTj(
      (await get(`${ELI_CATALOG_API}/acts/${tj}`)) as Record<string, string> | null,
      (await get(`${ELI_CATALOG_API}/acts/${eli}/references`)) as Record<string, unknown> | null,
      (await get(`${ELI_CATALOG_API}/acts/${tj}/references`)) as Record<string, unknown> | null
    );
  try {
    // 1. Every in-force announcement of a consolidated text (Dz.U.).
    const listed: Array<{ ELI: string; announcementDate?: string }> = [];
    for (let offset = 0; ; offset += 500) {
      const page = (await get(`${ELI_CATALOG_API}/acts/search?publisher=DU&title=jednolitego&type=Obwieszczenie&inForce=1&limit=500&offset=${offset}`)) as { items?: Array<{ ELI: string; announcementDate?: string }> } | null;
      const items = page?.items ?? [];
      listed.push(...items);
      if (items.length < 500) break;
    }
    const inForce = new Set(listed.map((item) => item.ELI));
    for (const eli of Object.keys(catalog.notices)) if (!inForce.has(eli)) delete catalog.notices[eli];
    // 2. Base acts of the announcements not read yet.
    const unread = listed.filter((item) => !catalog.notices[item.ELI]);
    for (let index = 0; index < unread.length; index += 1) {
      const item = unread[index]!;
      const detail = (await get(`${ELI_CATALOG_API}/acts/${item.ELI}`)) as { announcementDate?: string; references?: Record<string, unknown[]> } | null;
      catalog.notices[item.ELI] = {
        date: item.announcementDate ?? detail?.announcementDate ?? null,
        base: (detail?.references?.["Tekst jednolity dla aktu"] ?? []).map(eliId).filter((eli): eli is string => Boolean(eli))
      };
      if ((index + 1) % batch === 0) {
        saveCatalog(args.directory, catalog);
        args.onProgress?.("obwieszczenia", index + 1, unread.length);
      }
    }
    saveCatalog(args.directory, catalog);
    // 3. The newest t.j. per base act; base acts not read yet or with a newer t.j.
    const newest = new Map<string, { tj: string; date: string | null }>();
    for (const [tj, notice] of Object.entries(catalog.notices)) {
      for (const base of notice.base) {
        const current = newest.get(base);
        if (!current || String(notice.date) > String(current.date)) newest.set(base, { tj, date: notice.date });
      }
    }
    for (const eli of Object.keys(catalog.acts)) if (!newest.has(eli)) delete catalog.acts[eli];
    const due = [...newest.entries()].filter(([eli, latest]) => catalog.acts[eli]?.tj !== latest.tj);
    for (let index = 0; index < due.length; index += 1) {
      const [eli, latest] = due[index]!;
      const detail = (await get(`${ELI_CATALOG_API}/acts/${eli}`)) as { title?: string; type?: string; inForce?: string; references?: Record<string, unknown[]> } | null;
      const title = detail?.title ?? "";
      const amendments = await readAmendments(eli, latest.tj);
      const fromMap = [...new Set([...(args.mapDomains?.(eli) ?? []), ...(args.mapDomains?.(latest.tj) ?? [])])];
      catalog.acts[eli] = {
        eli,
        tj: latest.tj,
        tjDate: latest.date,
        title,
        type: detail?.type ?? "",
        inForce: detail?.inForce === "IN_FORCE",
        amendmentsAfter: amendments.map((item) => item.eli),
        amendments,
        amendmentsCheckedAt: new Date(now()).toISOString(),
        domains: fromMap.length ? fromMap : domainsByTitle(title),
        domainSource: fromMap.length ? "MAP" : "TITLE"
      };
      if ((index + 1) % batch === 0) {
        saveCatalog(args.directory, catalog);
        args.onProgress?.("akty", index + 1, due.length);
      }
    }
    saveCatalog(args.directory, catalog);
    // 3a. The acts in force without a consolidated text: the lists alone (some 25 requests), once a day.
    if (!catalog.plainReadAt || now() - Date.parse(catalog.plainReadAt) >= CATALOG_REFRESH_MS) {
      const plain: Record<string, PlainAct> = {};
      for (const type of PLAIN_TYPES) {
        for (let offset = 0; ; offset += 500) {
          const page = (await get(`${ELI_CATALOG_API}/acts/search?publisher=DU&type=${encodeURIComponent(type)}&inForce=1&limit=500&offset=${offset}`)) as { items?: Array<{ ELI: string; title?: string; type?: string }> } | null;
          const items = page?.items ?? [];
          for (const item of items) {
            const act = { title: item.title ?? "", type: item.type ?? type };
            if (eliId(item.ELI) && isPlainAct(act)) plain[item.ELI] = act;
          }
          if (items.length < 500) break;
        }
      }
      // An empty answer is no news of 2000 acts repealed: the list held stays.
      if (Object.keys(plain).length || !catalog.plain) catalog.plain = plain;
      catalog.plainReadAt = new Date(now()).toISOString();
      saveCatalog(args.directory, catalog);
    }
    // 4. Amendments to an unchanged t.j.: the oldest checks first, within this run's request budget
    // (three requests an act); the rest continue at the next run.
    const stale = Object.values(catalog.acts)
      .filter((act) => !act.amendmentsCheckedAt || now() - Date.parse(act.amendmentsCheckedAt) >= AMENDMENTS_RECHECK_MS)
      .sort((a, b) => String(a.amendmentsCheckedAt ?? "").localeCompare(String(b.amendmentsCheckedAt ?? "")));
    for (let index = 0; index < Math.min(stale.length, args.maxRechecks ?? Infinity) && requests + 3 <= limit; index += 1) {
      const act = stale[index]!;
      const amendments = await readAmendments(act.eli, act.tj);
      act.amendments = amendments;
      act.amendmentsAfter = amendments.map((item) => item.eli);
      act.amendmentsCheckedAt = new Date(now()).toISOString();
      if ((index + 1) % batch === 0) {
        saveCatalog(args.directory, catalog);
        args.onProgress?.("nowelizacje", index + 1, stale.length);
      }
    }
    catalog.complete = true;
    catalog.builtAt = new Date(now()).toISOString();
  } catch (error) {
    if (!(error instanceof Error && error.message === "ELI_CATALOG_REQUEST_LIMIT")) {
      catalog.complete = false;
      saveCatalog(args.directory, catalog);
      throw error;
    }
    catalog.complete = false;
  }
  saveCatalog(args.directory, catalog);
  return { catalog, requests, complete: catalog.complete };
}

/**
 * Two regulations of one minister on one subject, both "in force" in ELI: the older one is superseded
 * (ELI does not record that a regulation issued under a former statute lapsed; 2026-12-22: the 2010 one on
 * educating children abroad, t.j. 2014/454, beside the 2019 one, t.j. 2023/2387). The same rule as
 * drop_superseded in the skills repository's scripts/mapy_tj.py.
 */
export function supersededRegulations(catalog: EliCatalog): Set<string> {
  const order = (eli: string): number => {
    const [, year, position] = eli.split("/");
    return Number(year) * 100_000 + Number(position);
  };
  const newest = new Map<string, string>();
  const superseded = new Set<string>();
  for (const act of Object.values(catalog.acts)) {
    if (!act.inForce) continue;
    const match = /^(Rozporządzenie .+?) z dnia .+? r\. (w sprawie .+)$/u.exec(act.title.replace(/\s+/gu, " ").trim());
    if (!match) continue;
    const key = `${match[1]}|${match[2]}`;
    const other = newest.get(key);
    if (other) superseded.add(order(other) < order(act.eli) ? other : act.eli);
    if (!other || order(other) < order(act.eli)) newest.set(key, act.eli);
  }
  return superseded;
}

/** The catalogue's acts in force, as the core-law index takes them (the t.j. is the text to keep). */
export function catalogRefs(catalog: EliCatalog): Array<{ eli: string; tj: string; title: string; domains: string[]; amendmentsAfter: string[] }> {
  const superseded = supersededRegulations(catalog);
  return Object.values(catalog.acts)
    .filter((act) => act.inForce && !superseded.has(act.eli))
    .map((act) => ({ eli: act.eli, tj: act.tj, title: act.title, domains: act.domains, amendmentsAfter: act.amendmentsAfter }));
}

/** The acts in force without a consolidated text: their own text is the one to keep. */
export function plainRefs(catalog: EliCatalog): Array<{ eli: string; title: string; treaty: boolean; domains: string[] }> {
  const consolidated = new Set(Object.values(catalog.acts).flatMap((act) => [act.eli, act.tj]));
  return Object.entries(catalog.plain ?? {})
    .filter(([eli]) => !consolidated.has(eli))
    .map(([eli, act]) => {
      const treaty = (TREATY_TYPES as readonly string[]).includes(act.type);
      return { eli, title: act.title, treaty, domains: treaty ? [DR["14"]] : domainsByTitle(act.title) };
    });
}

export function catalogDue(catalog: EliCatalog, now = Date.now()): boolean {
  return !catalog.complete || !catalog.builtAt || !catalog.plainReadAt || now - Date.parse(catalog.builtAt) >= CATALOG_REFRESH_MS;
}
