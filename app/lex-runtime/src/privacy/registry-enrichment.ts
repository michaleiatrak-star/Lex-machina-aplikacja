import { firmFragments } from "./firm-names.js";
import { detectIdentifiers, validNip } from "./identifiers.js";

// Firm data from public registers for pseudonymization ([FIRMA], REGULY-ANONIMIZACJI).
// A NIP or KRS number in the text is looked up once in the VAT white list (name, address,
// representatives, proxies, partners), in KRS (name, legal form, seat address) and, for a
// NIP outside KRS, in CEIDG when its key is set (business name, owner, address); every
// form of those found in the text is protected with the firm's token. Lookups fail open:
// an unreachable register leaves the local detection as it was.

export type RegistryForm = {
  text: string;
  kind: "PERSON" | "ADDRESS" | "IBAN" | "KRS" | "REGON";
  // A firm's own name: one organization token, the legal form stays in the text.
  organization?: { legalForm?: string };
  // A person known only by the register's mask ("J******** P***"): matched as a pattern
  // (initials and word lengths), shown for the user to confirm.
  pattern?: string;
  uncertain?: string;
};

export interface RegistryFormsProvider {
  forms(text: string): Promise<RegistryForm[]>;
}

export type RegistryCall = (request: {
  source: string;
  tool: string;
  arguments: Record<string, unknown>;
}) => Promise<{ ok: boolean; result: unknown }>;

export type RegistryLookupEvent = {
  source: "wl" | "krs" | "ceidg";
  status: "FOUND" | "NOT_FOUND" | "ERROR" | "TIMEOUT";
  forms: number;
};

type Row = Record<string, unknown>;

const LEGAL_FORM_TAIL =
  /[\s,]*(?:spółka\s+z\s+ograniczoną\s+odpowiedzialnością(?:\s+spółka\s+komandytowa)?|spółka\s+(?:akcyjna|komandytowa|komandytowo-akcyjna|jawna|partnerska|cywilna)|sp\.\s?z\s?o\.\s?o\.(?:\s?sp\.\s?k\.)?|s\.\s?a\.|sp\.\s?k\.(?:\s?a\.)?|sp\.\s?j\.|sp\.\s?p\.|s\.\s?c\.)\s*(?:w\s+(?:likwidacji|upadłości|restrukturyzacji))?\s*$/iu;
// Words that alone are no firm name ("ZAKŁAD", "POLSKA" left after stripping the form).
const TOO_GENERIC = new Set([
  "polska", "polski", "firma", "spółka", "zakład", "przedsiębiorstwo", "usługi", "handel", "transport", "grupa", "group",
  "centrum", "biuro", "serwis", "service", "invest", "development", "holding", "consulting", "trade", "budownictwo"
]);
const STREET_PREFIX = /^(?:ul\.?|ulica|al\.?|aleja|aleje|pl\.?|plac|os\.?|osiedle|rondo)\s+/iu;
const ROMAN = /^[IVXLC]+$/u;
const LOWER_WORDS = new Set(["i", "z", "w", "na", "do", "od", "dla", "pod", "nad", "przy", "oraz"]);

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** "JANA PAWŁA II" -> "Jana Pawła II", "SKŁODOWSKIEJ-CURIE" -> "Skłodowskiej-Curie". */
export function titleCase(value: string): string {
  return value
    .toLocaleLowerCase("pl")
    .split(/(\s+)/u)
    .map((word, index) => {
      if (/^\s+$/u.test(word) || !word) return word;
      const upper = word.toLocaleUpperCase("pl");
      if (ROMAN.test(upper.replace(/[.,]$/u, ""))) return upper;
      // A house number keeps its letter: "7A/12".
      if (/^\d/u.test(word)) return upper;
      if (index > 0 && LOWER_WORDS.has(word)) return word;
      return word.replace(/(^|[-'’„"(])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase("pl"));
    })
    .join("");
}

function spellings(value: string): string[] {
  return [...new Set([value, value.toLocaleUpperCase("pl"), titleCase(value)])];
}

/** The firm's own name without its legal form, in the spellings a pleading uses. */
export function firmNameForms(name: string): RegistryForm[] {
  const clean = name.replace(/[„”"«»]/gu, "").replace(/\s+/gu, " ").trim();
  const legal = LEGAL_FORM_TAIL.exec(clean);
  const core = (legal ? clean.slice(0, legal.index) : clean).replace(/[\s,]+$/u, "");
  const legalForm = legal ? legal[0].replace(/^[\s,]+/u, "") : undefined;
  if (core.length < 3 || TOO_GENERIC.has(core.toLocaleLowerCase("pl"))) return [];
  if (!/\s/u.test(core) && core.length < 4) return [];
  // The whole name, then its parts of two or more words (one element: "Park" of "Lumen Park
  // Global" is the firm's, never a person's).
  return [core, ...firmFragments(titleCase(core))]
    .flatMap(spellings)
    .filter((form, index, all) => all.indexOf(form) === index)
    .map((form) => ({ text: form, kind: "PERSON", organization: legalForm ? { legalForm } : {} }));
}

/** A natural person from the register: "Jan Kowalski", "KOWALSKI Jan" and the capitals. */
export function personForms(first: string | undefined, last: string | undefined): RegistryForm[] {
  if (!last) return [];
  const surname = titleCase(last);
  const given = first ? titleCase(first) : undefined;
  if (!given) return [];
  const forms = [`${given} ${surname}`, `${surname} ${given}`, `${surname.toLocaleUpperCase("pl")} ${given}`];
  return [...new Set(forms.flatMap(spellings))].map((form) => ({ text: form, kind: "PERSON" }));
}

/** "UL. DŁUGA 5/3, 25-001 KIELCE" -> street with number (with and without its type) and code with town. */
export function addressForms(address: string | undefined): RegistryForm[] {
  if (!address) return [];
  const forms: string[] = [];
  // "UL. DŁUGA 5, 25-001 KIELCE" (white list) and "ul. Długa 5/3 25-001 Kielce" (CEIDG).
  const parts = address.split(",").flatMap((item) => item.split(/\s+(?=\d{2}-\d{3}\s)/u));
  for (const part of parts.map((item) => item.trim()).filter(Boolean)) {
    const postal = /^(\d{2}-\d{3})\s+(.+)$/u.exec(part);
    if (postal) {
      forms.push(`${postal[1]} ${titleCase(postal[2]!)}`, `${postal[1]} ${postal[2]!.toLocaleUpperCase("pl")}`);
      continue;
    }
    if (!/\d/u.test(part)) continue;
    const street = titleCase(part);
    const bare = street.replace(STREET_PREFIX, "");
    // A street name before the house number ("Kolorowa 12", "Długa 5/3", "Polna 7A"), not a bare number.
    if (bare.replace(/\s*\d+\p{L}?(?:\s*\/\s*\d+\p{L}?)?$/u, "").trim().length < 3) continue;
    forms.push(street, bare, part, part.replace(STREET_PREFIX, ""), part.toLocaleUpperCase("pl"), part.toLocaleUpperCase("pl").replace(STREET_PREFIX, ""));
    // A street named after a person, written in a letter by the surname only: the register
    // has "JÓZEFA NOWAKOWSKIEGO 15", the letter "ul. Nowakowskiego 15".
    const named = /^((?:\p{L}+[\s.-]+)+)(\p{L}{4,})\s+(\d+\p{L}?(?:\s*\/\s*\d+\p{L}?)?)$/u.exec(bare);
    if (named && !ROMAN.test(named[2]!.toLocaleUpperCase("pl"))) {
      const short = `${named[2]} ${named[3]}`;
      forms.push(short, short.toLocaleUpperCase("pl"));
    }
  }
  return [...new Set(forms)].map((form) => ({ text: form, kind: "ADDRESS" }));
}

export function whiteListForms(reply: unknown): RegistryForm[] {
  const row = reply && typeof reply === "object" ? (reply as Row) : {};
  if (row.status !== "FOUND" || !row.result || typeof row.result !== "object") return [];
  const result = row.result as Row;
  const persons = Array.isArray(result.osoby) ? (result.osoby as Row[]) : [];
  const name = text(result.tytul_lub_nazwa);
  // The firm's accounts on the list: the one in a letter is the firm's, also as OCR misread it.
  const accounts = (Array.isArray(result.rachunki) ? result.rachunki : [])
    .filter((value): value is string => typeof value === "string" && /^\d{26}$/u.test(value))
    .map((value): RegistryForm => ({
      text: value.replace(/^(\d{2})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})$/u, "$1 $2 $3 $4 $5 $6 $7"),
      kind: "IBAN",
      uncertain: `rachunek z białej listy VAT${name ? `: ${name}` : ""}`
    }));
  // The firm's KRS and REGON: found also without their label, and a REGON one digit off
  // after its label is the same firm's (a typo in the document or an OCR misreading).
  const numbers = (["krs", "regon"] as const)
    .map((key) => ({ key, value: text(result[key])?.replace(/\D/gu, "") }))
    .filter((item): item is { key: "krs" | "regon"; value: string } => Boolean(item.value && /^\d{9,14}$/u.test(item.value)))
    .map(({ key, value }): RegistryForm => ({
      text: value,
      kind: key === "krs" ? "KRS" : "REGON",
      uncertain: `${key.toUpperCase()} z białej listy VAT${name ? `: ${name}` : ""}: ${value}`
    }));
  return [
    ...accounts,
    ...numbers,
    ...firmNameForms(text(result.tytul_lub_nazwa) ?? ""),
    ...addressForms(text(result.adres)),
    ...addressForms(text(result.adres_zamieszkania)),
    ...persons.flatMap((person) =>
      text(person.nazwa_firmy) ? firmNameForms(text(person.nazwa_firmy)!) : personForms(text(person.imie), text(person.nazwisko))
    )
  ];
}

export function krsForms(reply: unknown): RegistryForm[] {
  const row = reply && typeof reply === "object" ? (reply as Row) : {};
  if (row.status !== "FOUND" || !row.result || typeof row.result !== "object") return [];
  const result = row.result as Row;
  return [...firmNameForms(text(result.tytul_lub_nazwa) ?? ""), ...addressForms(text(result.adres))];
}

// Case endings a masked name may take in a sentence ("Juneyounga Parka", "Wiśniewskiego").
const NAME_ENDINGS = "(?:a|owi|em|iem|u|ie|ą|ej|y|i|ę|ego|emu|m)?";
const MASK = /^\p{Lu}\*+(?:\s+\p{Lu}\*+)+$/u;

function maskWord(word: string): string {
  const rest = word.length - 1;
  return `${word[0]!}(?:\\p{Ll}{${rest}}${NAME_ENDINGS}|\\p{Lu}{${rest}})`;
}

/**
 * Members of the board, proxies and the supervisory board from KRS. The public extract
 * masks their names ("J******** P***"); the first letter and the length of every word are
 * enough to find "Juneyoung Park" in a letter signed by him, in either order.
 */
export function krsPersonForms(reply: unknown): RegistryForm[] {
  const row = reply && typeof reply === "object" ? (reply as Row) : {};
  if (row.status !== "FOUND" || !row.result || typeof row.result !== "object") return [];
  const representation = (row.result as Row).reprezentacja;
  if (!representation || typeof representation !== "object") return [];
  const groups = ["sklad", "prokurenci", "organ_nadzoru"].flatMap((key) => {
    const value = (representation as Row)[key];
    return Array.isArray(value) ? value : [];
  });
  const masks = new Set<string>();
  for (const item of groups) {
    const mask = typeof item === "string" ? item : item && typeof item === "object" ? text((item as Row).osoba_maska) : undefined;
    if (mask && MASK.test(mask.trim())) masks.add(mask.trim().replace(/\s+/gu, " "));
  }
  const forms: RegistryForm[] = [];
  for (const mask of masks) {
    const words = mask.split(" ");
    // Short masks ("J* K**") fit too many words; every word at least three letters.
    if (words.some((word) => word.length < 3)) continue;
    const surname = words[words.length - 1]!;
    const given = words.slice(0, -1);
    const orders = [[...given, surname], [surname, ...given], ...(given.length > 1 ? [[given[0]!, surname], [surname, given[0]!]] : [])];
    for (const order of orders) {
      // A short pattern ("S*** P***") fits ordinary words ("Spis Prac"): at least ten letters.
      if (order.join("").length < 10) continue;
      forms.push({
        text: order.join(" "),
        kind: "PERSON",
        pattern: order.map(maskWord).join("\\s+"),
        uncertain: `osoba z KRS (${mask}) - potwierdź, że to ona`
      });
    }
  }
  return forms;
}

/** A sole trader in CEIDG: business name, owner and business address. */
export function ceidgForms(reply: unknown): RegistryForm[] {
  const row = reply && typeof reply === "object" ? (reply as Row) : {};
  if (row.status !== "FOUND" || !row.result || typeof row.result !== "object") return [];
  const result = row.result as Row;
  const owner = text(result.wlasciciel)?.split(/\s+/u) ?? [];
  return [
    ...firmNameForms(text(result.tytul_lub_nazwa) ?? ""),
    ...(owner.length >= 2 ? personForms(owner.slice(0, -1).join(" "), owner.at(-1)) : []),
    ...addressForms(text(result.adres_dzialalnosci))
  ];
}

/** Identifiers in the text to look up: NIP (VAT white list, then CEIDG) and KRS numbers. */
export function registryKeys(value: string): Array<{ source: "nip" | "krs"; id: string }> {
  const keys = new Map<string, { source: "nip" | "krs"; id: string }>();
  for (const span of detectIdentifiers(value)) {
    if (span.kind === "NIP") {
      const id = span.value.replace(/\D/gu, "");
      // A number with a wrong check digit is masked but not asked about: no register has it.
      if (validNip(id)) keys.set(`nip:${id}`, { source: "nip", id });
    } else if (span.kind === "KRS") {
      // "KRS 0000 297714": the register's tool takes digits only.
      const id = span.value.replace(/\D/gu, "");
      keys.set(`krs:${id}`, { source: "krs", id });
    }
  }
  // A NIP after its label as OCR damaged it ("634–30–21–499", "634-3O-21-499", "NIP634 30 21 499"):
  // asked only when the digits, with letters read for digits, pass the checksum.
  for (const match of value.matchAll(/\bN[I1lí]P\s*(?:nr\.?\s*)?:?\s*((?:PL\s?)?[\dOoIl|][\dOoIl|  –—-]{8,16}[\dOoIl|])/gu)) {
    const id = match[1]!.replace(/^PL\s?/u, "").replace(/[Oo]/gu, "0").replace(/[Il|]/gu, "1").replace(/\D/gu, "").slice(0, 10);
    if (id.length === 10 && validNip(id)) keys.set(`nip:${id}`, { source: "nip", id });
  }
  return [...keys.values()];
}

type Answer = { status: RegistryLookupEvent["status"] | "UNAVAILABLE"; row: Row };
type Entry = { pending: Promise<RegistryForm[]>; expires: number };

/**
 * What a register said about a firm, beyond the forms that protect it: whether it exists and
 * is not struck off, its legal form, its VAT status and accounts, the date of the extract. The
 * analysis uses it as a checked fact (PODMIOT-GATE, KROK 0D), shown under the same tokens as the
 * documents; before, these lookups served the anonymization only (comparison with the chat,
 * 2026-11-06: "the app did not verify KRS").
 */
export type RegistryFacts = {
  nip?: string;
  krs?: string;
  name?: string;
  register?: string;
  registerStatus?: string;
  legalForm?: string;
  // Town of the registered seat (KRS, dział 1).
  seat?: string;
  extractDate?: string;
  vatStatus?: string;
  vatRegistered?: string;
  vatStruckOff?: string;
  accounts?: string[];
  checkedAt: string;
  sources: string[];
};

// A connector not installed (no CEIDG key) is asked again after this time: the key may be added in the settings.
const UNAVAILABLE_TTL_MS = 10 * 60_000;

export class RegistryEnrichment implements RegistryFormsProvider {
  private readonly cache = new Map<string, Entry>();
  // The latest lookups (no identifiers): which register answered and how many forms it gave.
  readonly events: RegistryLookupEvent[] = [];
  // The register facts of the numbers looked up, by NIP and by KRS.
  private readonly factsById = new Map<string, RegistryFacts>();

  constructor(
    private readonly call: RegistryCall,
    private readonly options: { timeoutMs?: number; maxLookups?: number; cacheSize?: number; now?: () => number } = {}
  ) {}

  async forms(value: string): Promise<RegistryForm[]> {
    const keys = registryKeys(value).slice(0, this.options.maxLookups ?? 12);
    const found = await Promise.all(keys.map((key) => this.within(this.lookup(key.source, key.id), key.source)));
    const unique = new Map<string, RegistryForm>();
    for (const form of found.flat()) if (!unique.has(`${form.kind}\u0000${form.text}`)) unique.set(`${form.kind}\u0000${form.text}`, form);
    return [...unique.values()];
  }

  /** Register facts of the firms whose NIP or KRS is among these values (as written in the documents). */
  facts(values: Iterable<string>): RegistryFacts[] {
    const found = new Set<RegistryFacts>();
    for (const value of values) {
      const digits = value.replace(/\D/gu, "");
      const facts = this.factsById.get(digits) ?? this.factsById.get(digits.padStart(10, "0"));
      if (facts) found.add(facts);
    }
    return [...found];
  }

  private remember(source: string, row: Row): void {
    const result = row.result && typeof row.result === "object" ? (row.result as Row) : null;
    if (row.status !== "FOUND" || !result) return;
    const nip = text(result.nip)?.replace(/\D/gu, "");
    const krs = text(result.krs)?.replace(/\D/gu, "") ?? (/KRS\s*(\d{10})/u.exec(text(result.identyfikator) ?? "")?.[1]);
    const known = (nip && this.factsById.get(nip)) || (krs && this.factsById.get(krs)) || { checkedAt: new Date(this.now()).toISOString().slice(0, 10), sources: [] };
    const next: RegistryFacts = {
      ...known,
      ...(nip ? { nip } : {}),
      ...(krs ? { krs } : {}),
      ...(text(result.tytul_lub_nazwa) ? { name: text(result.tytul_lub_nazwa)! } : {}),
      sources: [...new Set([...known.sources, source])]
    };
    if (source === "krs") {
      if (text(result.rejestr)) next.register = text(result.rejestr)!;
      if (text(result.status_rejestru)) next.registerStatus = text(result.status_rejestru)!;
      if (text(result.forma_prawna)) next.legalForm = text(result.forma_prawna)!;
      if (text(result.siedziba)) next.seat = text(result.siedziba)!;
      if (text(result.stan_z_dnia)) next.extractDate = text(result.stan_z_dnia)!;
    }
    if (source === "wl") {
      if (text(result.status_vat)) next.vatStatus = text(result.status_vat)!;
      if (text(result.data_rejestracji_vat)) next.vatRegistered = text(result.data_rejestracji_vat)!;
      if (text(result.data_wykreslenia)) next.vatStruckOff = text(result.data_wykreslenia)!;
      if (Array.isArray(result.rachunki)) next.accounts = (result.rachunki as unknown[]).filter((item): item is string => typeof item === "string");
    }
    if (nip) this.factsById.set(nip, next);
    if (krs) this.factsById.set(krs, next);
    if (this.factsById.size > 400) this.factsById.delete(this.factsById.keys().next().value!);
  }

  private record(event: RegistryLookupEvent): void {
    this.events.push(event);
    if (this.events.length > 100) this.events.shift();
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  // A slow register (CEIDG answers in 20-40 s) does not hold the text: it goes on without the
  // forms, and the answer, kept in the cache, protects the next text with the same number.
  private async within(pending: Promise<RegistryForm[]>, source: "nip" | "krs"): Promise<RegistryForm[]> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"TIMEOUT">((resolve) => {
      timer = setTimeout(() => resolve("TIMEOUT"), this.options.timeoutMs ?? 6000);
    });
    try {
      const result = await Promise.race([pending, timeout]);
      if (result !== "TIMEOUT") return result;
      this.record({ source: source === "nip" ? "wl" : "krs", status: "TIMEOUT", forms: 0 });
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private lookup(source: "nip" | "krs", id: string): Promise<RegistryForm[]> {
    const key = `${source}:${id}`;
    const cached = this.cache.get(key);
    if (cached && cached.expires > this.now()) return cached.pending;
    const entry: Entry = { pending: Promise.resolve([]), expires: Number.POSITIVE_INFINITY };
    entry.pending = this.resolve(source, id).then(
      ({ forms, retry }) => {
        if (retry === 0) this.cache.delete(key);
        else entry.expires = this.now() + retry;
        return forms;
      },
      () => {
        this.cache.delete(key);
        return [];
      }
    );
    this.cache.delete(key);
    this.cache.set(key, entry);
    if (this.cache.size > (this.options.cacheSize ?? 500)) this.cache.delete(this.cache.keys().next().value!);
    return entry.pending;
  }

  /** Forms of one number and how long they hold (0: ask again next time). */
  private async resolve(source: "nip" | "krs", id: string): Promise<{ forms: RegistryForm[]; retry: number }> {
    if (source === "krs") {
      const krs = await this.ask("krs", "krs_lookup", { numerKrs: id });
      this.remember("krs", krs.row);
      const forms = [...krsForms(krs.row), ...(await this.board(id))];
      this.record({ source: "krs", status: krs.status === "UNAVAILABLE" ? "ERROR" : krs.status, forms: forms.length });
      return { forms, retry: this.retryAfter([krs]) };
    }
    const list = await this.ask("wl", "wl_sprawdz_nip", { nip: id });
    this.remember("wl", list.row);
    const listForms = whiteListForms(list.row);
    this.record({ source: "wl", status: list.status === "UNAVAILABLE" ? "ERROR" : list.status, forms: listForms.length });
    // A company in KRS is fully described by the white list; a sole trader (or a NIP the
    // list does not know) is also asked in CEIDG for the owner and the business address.
    const result = list.row.result && typeof list.row.result === "object" ? (list.row.result as Row) : {};
    // A company: its people from the white list; only when the list names none (usual for a
    // sp. z o.o.), the board from KRS, whose public extract masks the names.
    if (list.status === "FOUND" && text(result.krs)) {
      const listed = listForms.some((form) => form.kind === "PERSON" && !form.organization);
      return { forms: listed ? listForms : [...listForms, ...(await this.board(text(result.krs)!))], retry: Number.POSITIVE_INFINITY };
    }
    const ceidg = await this.ask("ceidg", "ceidg_szukaj_firmy", { nip: id });
    const ceidgFound = ceidgForms(ceidg.row);
    if (ceidg.status !== "UNAVAILABLE") this.record({ source: "ceidg", status: ceidg.status, forms: ceidgFound.length });
    return { forms: [...listForms, ...ceidgFound], retry: this.retryAfter([list, ceidg]) };
  }

  private retryAfter(answers: Answer[]): number {
    if (answers.some((answer) => answer.status === "ERROR")) return 0;
    if (answers.some((answer) => answer.status === "UNAVAILABLE")) return UNAVAILABLE_TTL_MS;
    return Number.POSITIVE_INFINITY;
  }

  private async board(id: string): Promise<RegistryForm[]> {
    const answer = await this.ask("krs", "krs_reprezentacja", { numerKrs: id });
    return answer.status === "FOUND" ? krsPersonForms(answer.row) : [];
  }

  private async ask(source: string, tool: string, args: Record<string, unknown>): Promise<Answer> {
    try {
      const reply = await this.call({ source, tool, arguments: args });
      const row = reply.result && typeof reply.result === "object" ? (reply.result as Row) : {};
      if (!reply.ok) return { status: "UNAVAILABLE", row };
      return { status: row.status === "FOUND" ? "FOUND" : row.status === "NOT_FOUND" ? "NOT_FOUND" : "ERROR", row };
    } catch {
      return { status: "ERROR", row: {} };
    }
  }
}

/** Off with LEX_REGISTRY_ENRICHMENT=off (no register lookups from pseudonymization). */
export function registryEnrichmentFor(
  runtime: { direct(request: { source: string; tool?: string; arguments?: Record<string, unknown> }): Promise<{ ok: boolean; result: unknown }> } | undefined
): RegistryEnrichment | undefined {
  if (!runtime || /^(off|0|false)$/i.test(process.env.LEX_REGISTRY_ENRICHMENT?.trim() ?? "")) return undefined;
  return new RegistryEnrichment((request) => runtime.direct(request));
}

/** The facts as the analysis reads them, in plain text (the caller protects it like any text). */
export function registryFactsText(facts: RegistryFacts[]): string {
  if (!facts.length) return "";
  const lines = [
    "# PODMIOTY W REJESTRACH (aplikacja — odczyt z rejestrów, sprawdzone)",
    "Dane pobrane przez aplikację z KRS i z białej listy VAT dla numerów z materiałów: traktuj jako sprawdzone (KROK 0D: ⬛ → ✅ dla tych pól, ze źródłem i datą). Reprezentacja i pełnomocnictwa: krs_reprezentacja.",
  ];
  for (const item of facts) {
    const parts = [
      item.name ? `${item.name}` : "podmiot",
      item.krs ? `KRS ${item.krs}` : "",
      item.nip ? `NIP ${item.nip}` : "",
      item.legalForm ? `forma: ${item.legalForm.toLocaleLowerCase("pl")}` : "",
      item.seat ? `siedziba: ${titleCase(item.seat)}` : "",
      item.registerStatus ? `KRS: ${item.registerStatus}${item.extractDate ? ` (odpis aktualny, stan z ${item.extractDate})` : ""}` : "",
      item.vatStatus ? `VAT: ${item.vatStatus}${item.vatRegistered ? ` od ${item.vatRegistered}` : ""}${item.vatStruckOff ? `, wykreślony ${item.vatStruckOff}` : ""}` : "",
      item.accounts?.length ? `rachunki na białej liście: ${item.accounts.join(", ")}` : ""
    ].filter(Boolean);
    lines.push(`- ${parts.join("; ")} — źródła: ${item.sources.map((source) => (source === "krs" ? "KRS (api-krs.ms.gov.pl)" : "biała lista VAT (wl-api.mf.gov.pl)")).join(", ")}, odczyt ${item.checkedAt}.`);
  }
  lines.push("Rachunek podany w piśmie, którego nie ma na białej liście, wskaż wprost (płatność na rachunek spoza wykazu).");
  return lines.join("\n");
}

/** The check digit a NIP should have, or null when no digit fits (the number cannot exist). */
function nipCheckDigit(value: string): number | null {
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = weights.reduce((total, weight, index) => total + weight * Number(value[index]), 0) % 11;
  return sum === 10 ? null : sum;
}

/** A word of a name, folded for comparison ("Logistyka" = "LOGISTYKA", "Ł" = "L"). */
function fold(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/giu, "l").toLocaleLowerCase("pl");
}

/** "TUiR WARTA" of "Towarzystwo Ubezpieczeń i Reasekuracji WARTA": the first words by their initials, the rest whole. */
function abbreviatedName(folded: string, name: string): boolean {
  const words = fold(name).split(/\s+/u);
  for (let count = 2; count < words.length; count += 1) {
    const short = [words.slice(0, count).map((word) => word[0]).join(""), words.slice(0, count).filter((word) => word.length > 1).map((word) => word[0]).join("")];
    if (short.some((initials) => initials.length > 1 && ` ${folded.replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${initials} ${words.slice(count).join(" ")} `))) return true;
  }
  return false;
}

/**
 * The document's party data checked against the register, computed by the application (not
 * left to the model): a NIP after its label with a wrong check digit, and for each KRS number
 * of the material whose extract was read, whether the paragraph naming it gives the register's
 * name, seat and NIP. A mismatch means the comparycja names another firm or a wrong number:
 * the parties must be corrected from current extracts before signature.
 */
export function registryConsistencyText(material: string, facts: RegistryFacts[]): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const match of material.matchAll(/\bNIP\s*(?:nr\.?\s*)?:?\s*((?:PL\s?)?\d{3}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}|(?:PL\s?)?\d{3}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{3})(?!\d)/gu)) {
    const nip = match[1]!.replace(/\D/gu, "");
    if (nip.length !== 10 || seen.has(nip) || validNip(nip)) continue;
    seen.add(nip);
    const expected = nipCheckDigit(nip);
    lines.push(`- NIP ${nip}: błędna cyfra kontrolna (${expected === null ? "żadna cyfra kontrolna nie pasuje" : `wyliczona ${expected}, w numerze ${nip[9]}`}) — taki NIP nie istnieje; podmiotu nie da się sprawdzić w białej liście VAT po tym numerze.`);
  }
  const paragraphs = material.split(/\n\s*\n|\n(?=\s*(?:a|oraz|i)\s*\n)/u);
  for (const item of facts) {
    if (!item.krs) continue;
    const krsDigits = item.krs.replace(/^0+/u, "");
    const paragraph = paragraphs.find((part) => part.replace(/\D+/gu, " ").split(" ").some((number) => number.length >= 7 && number.replace(/^0+/u, "") === krsDigits));
    if (!paragraph) continue;
    // Quotation marks and line breaks inside a firm's name are no other name („TUiR „WARTA” S.A.”).
    const folded = fold(paragraph.replace(/[„”"«»]/gu, "").replace(/\s+/gu, " "));
    // A symbol left in the paragraph may stand for the name: nothing to compare it with.
    const hidden = /\[(?:LMPII:D\d{2}|PII):(?:PERSON|FIRM|ORG|ORGANIZATION|COMPANY|INSTITUTION):\d{4}/u.test(paragraph);
    const issues: string[] = [];
    const name = item.name ? firmNameForms(item.name)[0]?.text : undefined;
    const named = !name || folded.includes(fold(name)) || abbreviatedName(folded, name);
    if (!named && !hidden) issues.push(`nazwa w KRS: „${item.name}” — dokument podaje inną nazwę`);
    if (item.seat && !folded.includes(fold(item.seat).slice(0, Math.max(4, fold(item.seat).length - 2)))) issues.push(`siedziba w KRS: ${titleCase(item.seat)} — dokument podaje inną`);
    const documentNips = [...paragraph.matchAll(/\bNIP\s*(?:nr\.?\s*)?:?\s*((?:PL\s?)?[\d\s-]{10,16}\d)/gu)].map((found) => found[1]!.replace(/\D/gu, "").slice(-10));
    if (item.nip && documentNips.length && !documentNips.includes(item.nip)) issues.push(`NIP w KRS: ${item.nip} — dokument podaje ${documentNips.join(", ")}`);
    lines.push(issues.length
      ? `- KRS ${item.krs}: NIEZGODNE z dokumentem: ${issues.join("; ")}.`
      : `- KRS ${item.krs}: zgodne z dokumentem (${named ? "nazwa" : "nazwy nie porównano: w dokumencie jest symbol"}${item.seat ? ", siedziba" : ""}${item.nip && documentNips.length ? ", NIP" : ""}).`);
  }
  if (!lines.length) return "";
  return [
    "# ZGODNOŚĆ DANYCH STRON Z REJESTRAMI (aplikacja — porównanie wykonane przed analizą)",
    "Wynik jest ustaleniem (KROK 0D / AU-POV): przy NIEZGODNE napisz wprost, który numer należy do jakiego podmiotu w rejestrze, i wskaż korektę komparycji przed podpisem. Nazwa i siedziba spółki z rejestru to dane podmiotu, nie dane osobowe: podawaj je (symbolem firmy, gdy go masz).",
    ...lines
  ].join("\n");
}
