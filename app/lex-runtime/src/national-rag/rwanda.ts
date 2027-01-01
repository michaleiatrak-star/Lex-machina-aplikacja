import { createHash } from "node:crypto";
import { judgmentParagraphs } from "../eli/readers.js";
import { rwandaArticles, rwandaColumn, rwandaLines, rwandaPageCount, rwandaPages, type RwandaLanguage } from "../eli/rwanda.js";
import { readGuidance, readGuidanceList, guidanceUnits } from "./rwanda-guidance.js";
import { RWANDA_TOOLS } from "./rwanda-tools.js";
import { oneLine, type NationalLink, type NationalRow, type NationalSection, type NationalSource, type NationalUnit } from "./store.js";

/**
 * Rwanda: every act and judgment of amategeko.gov.rw (Official Gazette). The portal has no consolidated texts, so the
 * links between acts are read from their titles and repealing provisions.
 */
const API = "https://apis.amategeko.gov.rw/v1/site";
const FILES_HOST = "files.amategeko.gov.rw";
const SECTIONS: Array<[string, NationalSection]> = [["1.1", "act"], ["1.2", "repealed"], ["2.1", "judgment"], ["2.2.1", "report"]];
const PAGE = 100;
type Row = Record<string, unknown>;

/** Numbers of acts in a text, "22/2018|2018-04-29" (leading zeros, spaces and the "bis" spelling levelled). */
export function actKeys(text: string): Array<{ key: string; at: number }> {
  return [...text.matchAll(/(\d{1,4})\s*(bis|ter|quater)?\s*\/\s*((?:[\dA-Z.]+\s*\/\s*)*[\dA-Z.]+)\s+(?:of|du|ryo\s+ku\s+wa)\s+(\d{1,2})(?:st|nd|rd|th)?\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/giu)].map((match) => ({
    key: `${Number(match[1])}${(match[2] ?? "").toLowerCase()}/${match[3]!.replace(/\s/gu, "").toUpperCase()}|${match[6]}-${match[5]!.padStart(2, "0")}-${match[4]!.padStart(2, "0")}`,
    at: match.index
  }));
}

const CHANGING = /\b(amend|modif|complement|supplement|repeal|abrogat)\p{L}*/iu;

/** The acts a title says this act changes: "Law … AMENDING LAW N° 29/2017 OF 29/06/2017 …". */
export function changedByTitle(title: string): string[] {
  const at = CHANGING.exec(title)?.index;
  if (at === undefined) return [];
  // "as amended to date" describes the act itself, not what it does.
  if (/\bas\s+$/iu.test(title.slice(0, at))) return [];
  return [...new Set(actKeys(title).filter((item) => item.at > at).map((item) => item.key))];
}

/** The acts a repealing provision ends; a repealed article or chapter of an act is not the act's repeal. */
export function repealedByProvision(text: string): { whole: string[]; part: string[] } {
  const whole = new Set<string>(), part = new Set<string>();
  for (const sentence of text.replace(/\s+/gu, " ").split(/(?<=[.;])\s+(?=\p{Lu}|\d+[°º)])/u)) {
    if (!/\brepeal|\babrogat/iu.test(text)) break;
    let from = 0;
    for (const { key, at } of actKeys(sentence)) {
      (/\b(?:articles?|paragraphs?|chapters?|sections?|items?|annex\p{L}*)\b[^;]*$/iu.test(sentence.slice(from, at)) ? part : whole).add(key);
      from = at;
    }
  }
  for (const key of whole) part.delete(key);
  return { whole: [...whole], part: [...part] };
}

/** "RCOMAA 00007/2025/CA" and "RCOMAA0007/25/CA" are one case: letters, number and year. */
export function rwandaCaseKey(value: string): string {
  const match = /([A-Z][A-Z./\s]*?)\s*[.:]?\s*0*(\d+)\s*\/\s*(?:\d{2})?(\d{2})\b/iu.exec(value.replace(/\s+/gu, " "));
  return match ? `${match[1]!.toUpperCase().replace(/[^A-Z]/gu, "")}${match[2]}/${match[3]}` : value.toUpperCase().replace(/\s/gu, "");
}

function row(source: Row, section: NationalSection): NationalRow {
  const name = oneLine(source.document_name), caseNo = oneLine(source.document_case_no);
  const law = section === "act" || section === "repealed";
  const own = law ? actKeys(name)[0] ?? actKeys(caseNo)[0] : undefined;
  const changes = law ? changedByTitle(name) : [];
  const number = !law ? "" : own && !changes.includes(own.key) ? own.key : actKeys(caseNo)[0]?.key ?? "";
  return {
    ref: String(source.document_id), file: String(source.file_id), section, name, date: oneLine(source.document_date).slice(0, 10),
    category: oneLine(source.document_category_name), type: oneLine(source.document_sub_category_name), caseNo, court: oneLine(source.document_collection_name),
    stage: oneLine(source.document_relations_name), kind: oneLine(source.document_decisions_types_name), languages: oneLine(source.file_languages).replace(/\s/gu, ""),
    keywords: oneLine(source.document_keywords).replace(/^,\s*/u, ""), number, url: `https://www.amategeko.gov.rw/view/doc/${source.document_id}/${source.file_id}`,
    amends: changes.filter((target) => target !== number)
  };
}

export const RWANDA_SOURCE: NationalSource = {
  changing: /AMEND|MODIFY|COMPLEMENT|REPEAL/iu,
  country: "RW",
  reader: 2,
  name: "Rwanda",
  portal: "amategeko.gov.rw",
  language: "en",
  languages: ["en", "rw", "fr"],
  published: { folder: "rwanda", parts: [
    { source: "RW-AKTY", folder: "akty", label: "Rwanda — akty obowiązujące", sections: ["act"] },
    { source: "RW-WYTYCZNE", folder: "wytyczne", label: "Rwanda — interpretacje podatkowe, taryfa i prawo celne", sections: ["guidance"] },
    { source: "RW-ORZECZENIA", folder: "orzeczenia", label: "Rwanda — orzeczenia i zbiory orzeczeń", sections: ["judgment", "report"] },
    { source: "RW-UCHYLONE", folder: "uchylone", label: "Rwanda — akty uchylone", sections: ["repealed"] }
  ] },
  // The act types a question needs first.
  typeOrder: ["constitution", "organic law", "ordinary law", "customs act", "tariff", "public ruling", "commissioner general rules", "customs union", "presidential order", "prime minister order", "ministerial order", "regulations", "international", "list", "eac gazette"],
  weights: { constitution: 1.3, "organic law": 1.3, "ordinary law": 1.3, international: 0.8 },
  stopWords: "the a an of in on for to and or is are be by with from at as it its this that which what who how can may shall must under rwanda rwandan law laws article do does i my".split(" "),
  functionWords: {
    en: "the a an my is are was were of in on to for do does did how what who when can i me and or by from be been has have had not our we us it its with out up into as at this that much long an under which should will get someone many rwanda rwandan".split(" "),
    fr: "le la les un une des de du d l à au aux et ou en est sont a mon ma mes me m je ne n pas pour par sur dans avec comment quel quelle quels quelles qui quand puis il t elle faut combien on qu que peut notre été vers entre rwanda rwandais rwandaise".split(" "),
    rw: "ni na mu ku y ya wa ba bya cya rya by cy n mw iyo cyo ryo no nk nta nte iki ute ate bate bute rute dute gute bite ihe iyihe izihe ibihe ikihe ubuhe nde angahe cyangwa kandi kugira ngo ryari igihe kingana wanjye yanjye bwanjye umuntu ndashaka mbese ese muri kuri uwo hagati ashobora rwanda ingahe kangahe iki ikihe".split(" ")
  },
  // The noun classes of Kinyarwanda (umuntu, abana, urubanza, ubutaka, ikirego, amasezerano).
  wordForms: { rw: /^(?:umu|aba|uru|ubu|uku|iki|ibi|ama|imi|n[dk]e|uwa|kwi|guk)\p{L}{2,}/u },
  // Words of a question, which the acts do not have.
  glossary: { language: "rw", questionWords: {
    ingahe: "how many", angahe: "how many", kangahe: "how much", kingana: "how long / how much", zingana: "how much", bingana: "how much", ikihe: "which", irihe: "which", iyihe: "which", izihe: "which", ibihe: "which",
    ryari: "when", nde: "who", niba: "whether", ese: "is it so that", mbese: "is it so that", iki: "what", gute: "how", ute: "how", mu: "in", iyo: "if / when", kimara: "lasts", rimara: "lasts", umaze: "who has completed",
    uwibye: "who stole / theft", yibye: "stole / theft", bibye: "stole / theft", nshobora: "can I", ndashaka: "I want", wanjye: "my", yanjye: "my", bwanjye: "my", rwanda: "Rwanda"
  } },
  note: "Portal nie ma tekstów jednolitych: brzmienie artykułu składa się z ustawy i jej zmian (pole changedBy). Przy rozbieżności wersji rozstrzyga język, w którym akt uchwalono. Szukaj po angielsku. Interpretacje podatkowe (public rulings, rules Commissioner General), EACCMA i taryfa celna EAC (CET: stawka po kodzie HS, np. unit \"1006.30\") są w tej samej bazie; pozycja „SI” ma stawkę w Schedule 2, a zmiany po wydaniu taryfy i zwolnienia są w EAC Gazette.",
  tools: RWANDA_TOOLS,

  async catalogue(http) {
    const rows: NationalRow[] = [];
    for (const [code, section] of SECTIONS) {
      const found = new Map<string, NationalRow>();
      let total = 1;
      for (let start = 0; start < total; start += PAGE) {
        const page = await http.json<{ data: { recordsFiltered: number; data: Array<{ _source?: Row }> } }>(`${API}/documents/search?language=en&search=&start=${start}&length=${PAGE}&section=${code}`);
        total = page.data.recordsFiltered;
        for (const { _source: source } of page.data.data) if (source?.document_id) found.set(String(source.document_id), row(source, section));
        if (!page.data.data.length) break;
      }
      // A cut-short answer never empties the list held here.
      if (found.size < total * 0.9) throw new Error("NATIONAL_CATALOGUE_INCOMPLETE");
      rows.push(...found.values());
    }
    // The tax authority's site failing does not keep the laws from being listed.
    rows.push(...await readGuidanceList(http).catch(() => []));
    return rows;
  },

  async text(doc, http, ocr) {
    const scanned = async (data: Uint8Array): Promise<Pages | null> => (ocr ? await ocr(data, await rwandaPageCount(data)).catch(() => null) : null);
    if (doc.section === "guidance") {
      const { data, sha256 } = await readGuidance(doc.url, http);
      const units = guidanceUnits(await rwandaPages(data), doc.type);
      const read = units.size ? null : await scanned(data);
      return { sha256, units: read ? guidanceUnits(read, doc.type) : units, links: [], ocr: read !== null };
    }
    const { data: found } = await http.json<{ data: { file_url?: string } | Array<{ file_url?: string }> }>(`${API}/documents-files/${doc.file}`);
    const address = new URL((Array.isArray(found) ? found[0] : found)?.file_url ?? "");
    if (address.protocol !== "https:" || address.hostname !== FILES_HOST) throw new Error("NATIONAL_FILE_ADDRESS");
    const data = await http.bytes(address.href, "application/pdf", 180_000);
    const sha256 = createHash("sha256").update(data).digest("hex");
    let units = documentUnits(await rwandaPages(data), doc);
    const read = units.size ? null : await scanned(data);
    if (read) units = documentUnits(read, doc);
    const links: NationalLink[] = [];
    if (doc.section === "act" || doc.section === "repealed") {
      for (const item of units.get("en") ?? []) {
        if (!/repeal/iu.test(item.heading)) continue;
        const { whole, part } = repealedByProvision(item.text);
        links.push(...whole.map((key) => ({ key, kind: "REPEALS" as const })), ...part.map((key) => ({ key, kind: "REPEALS_PART" as const })));
      }
    }
    return { sha256, units, links, ocr: read !== null };
  },

  reference: (value) => /^https:\/\/www\.rra\.gov\.rw(\/\S+\.pdf)$/iu.exec(value)?.[1]?.replace(/^/u, "rra:") ??
    // The act itself, not the law that put it into force.
    (/^(?:the\s+)?(?:EACCMA|(?:EAC|East African Community)\s+Customs Management Act(?:,?\s*2004)?)$/iu.test(value.trim()) ? "rra:/fileadmin/user_upload/eac_cma__2004_updated.pdf" : undefined) ??
    /\/view\/(?:toc\/)?doc\/(\d+)/u.exec(value)?.[1] ?? /^(?:RW\/)?(\d{2,6})$/u.exec(value)?.[1] ?? null,
  actNumber(value) {
    const full = actKeys(value)[0]?.key;
    if (full) return { full };
    const short = /(\d{1,4})\s*(bis|ter)?\s*\/\s*([\dA-Z./]*\d{2,4})\b/iu.exec(value);
    return short ? { prefix: `${Number(short[1])}${(short[2] ?? "").toLowerCase()}/${short[3]!.toUpperCase()}|` } : null;
  },
  caseKey: (value) => (/\d+\/\d{2}/u.test(value) ? rwandaCaseKey(value) : null),

  async searchJudgments(query, limit, http) {
    const { data } = await http.json<{ data: { recordsFiltered: number; data: Array<{ _source?: Row; highlight?: { file_text?: string[] } }> } }>(
      `${API}/documents/search?${new URLSearchParams({ start: "0", length: String(limit), language: "en", search: query.slice(0, 200), section: "2.1" })}`);
    return {
      total: data.recordsFiltered,
      hits: data.data.map(({ _source: source, highlight }) => ({ ref: String(source?.document_id), excerpt: (highlight?.file_text ?? []).slice(0, 2).join(" … ").replace(/<\/?mark>/gu, "").replace(/\s+/gu, " ").slice(0, 500) }))
    };
  }
};

type Pages = Awaited<ReturnType<typeof rwandaPages>>;

/** Units by language: articles of an act, paragraphs of a judgment, else pages. No text layer: nothing. */
export function documentUnits(pages: Pages, doc: Pick<NationalRow, "section" | "languages">): Map<string, NationalUnit[]> {
  const units = new Map<string, NationalUnit[]>();
  const written = pages.filter((page) => page.length >= 5).length;
  if (!written || written < pages.length / 3) return units;
  const plain = pages.map((page) => rwandaLines(page).join("\n"));
  // A spoilt text layer (columns and headings run into one another: "of this LawArticle 53: Repealing"): read as a scan.
  if (doc.section !== "judgment" && doc.section !== "report" && [...plain.join("\n").matchAll(/[\p{L})](?:Article|Ingingo ya) \d+ ?:/gu)].length >= 5) return units;
  const byPage = (): NationalUnit[] => plain.flatMap((body, index) => (body.trim() ? [{ unit: `s. ${index + 1}`, heading: `page ${index + 1}`, text: body }] : []));
  if (doc.section !== "act" && doc.section !== "repealed") {
    const paragraphs = judgmentParagraphs(plain.join("\n").replace(/^\[(\d+)\]/gmu, "$1."));
    const read = paragraphs.reduce((sum, item) => sum + item.text.length, 0);
    // Numbered paragraphs only when they hold the judgment, not a list inside it.
    units.set("en", read > plain.join("").length * 0.5 ? paragraphs.map(({ unit, heading, text: body }) => ({ unit, heading: heading ?? "", text: body })) : byPage());
    return units;
  }
  const languages = doc.languages.split(",").filter((item): item is RwandaLanguage => item === "en" || item === "rw" || item === "fr");
  if (languages.length > 1) {
    for (const language of ["en", "rw", "fr"] as const) {
      const column = rwandaColumn(pages, language);
      const articles = rwandaArticles(column, language);
      // A few cross-references at the head of a line are not the articles of a treaty printed without them.
      const holds = articles.reduce((sum, item) => sum + item.text.length, 0) >= column.length * 0.2;
      if (articles.length && holds) units.set(language, articles.map(({ unit, heading, text: body }) => ({ unit, heading: heading ?? "", text: body })));
    }
  }
  if (!units.has("en")) {
    const articles = rwandaArticles(plain.join("\n"), "en");
    const read = articles.reduce((sum, item) => sum + item.text.length, 0);
    units.set("en", articles.length > 1 && read > plain.join("").length * 0.5 ? articles.map(({ unit, heading, text: body }) => ({ unit, heading: heading ?? "", text: body })) : byPage());
  }
  return units;
}
