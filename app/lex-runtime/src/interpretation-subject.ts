// What a tax interpretation is about, read from its own text (after Leksio's warning that a
// bank's CIT is another question than its client's PIT): the tax, and who the applicant is.
// The tax comes from the interpretation's statements of its scope ("w zakresie podatku od
// towarów i usług", "stanowisko ... w podatku dochodowym od osób fizycznych"), never from the
// number's office code; the applicant from how the authority addresses it and how the facts
// describe it. Each finding carries the words it was read from.

export const TAX_CODES = ["VAT", "CIT", "PIT", "PCC", "SD", "AKCYZA", "OP", "LOKALNE", "GRY", "INNE"] as const;
export type Tax = (typeof TAX_CODES)[number];
export type Applicant = "osoba fizyczna" | "przedsiębiorca (osoba fizyczna)" | "spółka kapitałowa" | "spółka osobowa" | "spółka" | "JST" | "fundacja lub stowarzyszenie" | "bank lub instytucja finansowa" | "inny podmiot";
export type InterpretationSubject = {
  taxes: Tax[];
  applicant: Applicant | null;
  vatPayer: boolean | null;
  evidence: { tax: string | null; applicant: string | null };
};

const TAXES: Array<[Tax, RegExp]> = [
  ["VAT", /podatk\p{L}*\s+od\s+towarów\s+i\s+usług|(?<![\p{L}])VAT(?![\p{L}])/iu],
  ["CIT", /podatk\p{L}*\s+dochodow\p{L}*\s+od\s+osób\s+prawnych|(?<![\p{L}])CIT(?![\p{L}])/iu],
  ["PIT", /(?:zryczałtowan\p{L}*\s+)?podatk\p{L}*\s+dochodow\p{L}*\s+od\s+(?:niektórych\s+przychodów\s+osiąganych\s+przez\s+osoby\s+fizyczne|osób\s+fizycznych|przychodów\s+ewidencjonowanych)|(?<![\p{L}])PIT(?![\p{L}])/iu],
  ["PCC", /podatk\p{L}*\s+od\s+czynności\s+cywilnoprawnych/iu],
  ["SD", /podatk\p{L}*\s+od\s+spadków\s+i\s+darowizn/iu],
  ["AKCYZA", /podatk\p{L}*\s+akcyzow\p{L}*|(?<![\p{L}])akcyz\p{L}*/iu],
  ["LOKALNE", /podatk\p{L}*\s+od\s+(?:nieruchomości|środków\s+transportowych)|podatk\p{L}*\s+(?:rolny|rolnego|leśny|leśnego)|opłat\p{L}*\s+(?:miejscow|uzdrowiskow|targow)\p{L}*/iu],
  ["GRY", /podatk\p{L}*\s+od\s+gier/iu],
  ["OP", /(?<![\p{L}])Ordynacj\p{L}*\s+podatkow\p{L}*|(?<![\p{L}])Op\.?\s*\)/iu],
  ["INNE", /podatk\p{L}*\s+(?:tonażow|od\s+wydobycia|od\s+niektórych\s+instytucji\s+finansowych|od\s+sprzedaży\s+detalicznej|cukrow|od\s+przychodów\s+z\s+budynków|u\s+źródła)\p{L}*/iu]
];

// Where an interpretation states its own scope: its summary, the heading and the rating
// sentence, "Zakres wniosku": everything before the facts. The facts and the question may name
// other taxes the applicant pays ("Spółka jest podatnikiem podatku dochodowego od osób prawnych").
const FACTS_START = /Opis\s+(?:stan|zdarze)\p{L}*|(?:stan(?:u|ów)?\s+faktyczn\p{L}*|zdarze(?:nia|ń|nie)\s+przysz\p{L}*)\s*[:\n]|Opis\s+sprawy|Treść\s+wniosku\s+jest\s+następująca/iu;

const CITED_OR_STATUS = /(?:ustaw\p{L}*(?:\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.)?\s+(?:o\s*)?|podatnik\p{L}*\s+|cel(?:ów|ach)\s+|obowiązk\p{L}*\s+podatkow\p{L}*\s+w\s+)$/iu;

function taxesIn(text: string, strict = true): Array<{ tax: Tax; at: number }> {
  const found: Array<{ tax: Tax; at: number }> = [];
  for (const [tax, pattern] of TAXES) {
    // A cited act ("ustawy o podatku dochodowym ...") or a status ("jest podatnikiem podatku ...")
    // names a tax without making it the question.
    for (const match of text.matchAll(new RegExp(pattern.source, "giu"))) {
      const before = text.slice(Math.max(0, match.index - 80), match.index);
      if (strict && CITED_OR_STATUS.test(before)) continue;
      // A bare abbreviation on an invoice, a form or after the full name ("faktura VAT", "VAT-26", "(VAT)") is no subject.
      if (/^[A-Z]{3}$/u.test(match[0]) && (/(?:faktur\p{L}*|\(|dalej:?|zwan\p{L}*\s+dalej:?)\s*$/iu.test(before) || text[match.index + 3] === "-")) continue;
      found.push({ tax, at: match.index });
      break;
    }
  }
  // Every interpretation is issued under the Ordinance (art. 14b): OP and "INNE" go after a named
  // material tax, and "podatek u źródła" alone is a CIT or PIT matter.
  return ranked(found);
}

const rank = (tax: Tax) => (tax === "OP" ? 1 : tax === "INNE" ? 2 : 0);
function ranked(found: Array<{ tax: Tax; at: number }>): Array<{ tax: Tax; at: number }> {
  found.sort((a, b) => rank(a.tax) - rank(b.tax) || a.at - b.at);
  return found.filter((item) => item.tax !== "INNE" || found.length === 1);
}

const APPLICANTS: Array<[Applicant, RegExp]> = [
  ["JST", /(?<![\p{L}])(?:jest|będąc\p{L}*)\s+(?:gminą|powiatem|województwem|miastem\s+na\s+prawach\s+powiatu|jednostką\s+samorządu\s+terytorialnego)|(?<![\p{L}])(?:Gmina|Powiat|Miasto)\s+(?:jest|realizuje|jako)\s|jednostk\p{L}*\s+samorządu\s+terytorialnego\s+(?:jest|realizuje)/u],
  ["JST", /(?:Państw\p{L}*|Wnioskodaw\p{L}*)\s+(?:–\s+)?(?:Gmin|Powiat|Miast|Wojew[oó]dztw|Związ\p{L}*\s+Międzygminn)\p{L}*|^\s*(?:Gmina|Powiat|Miasto|Województwo|Związek\s+Międzygminny)\s+[(\p{Ll}`]/mu],
  ["bank lub instytucja finansowa", /(?:jest|będąc\p{L}*)\s+(?:bankiem|zakładem\s+ubezpieczeń|towarzystwem\s+funduszy|funduszem\s+inwestycyjnym|instytucją\s+finansową)/iu],
  ["fundacja lub stowarzyszenie", /(?:jest|będąc\p{L}*)\s+(?:fundacją|stowarzyszeniem|organizacją\s+pożytku\s+publicznego|kościeln\p{L}*\s+osob\p{L}*\s+prawn\p{L}*)/iu],
  ["spółka kapitałowa", /(?:jest|będąc\p{L}*|jako)\s+(?:spółką\s+z\s+ograniczoną\s+odpowiedzialnością|spółką\s+akcyjną|prostą\s+spółką\s+akcyjną|spółką\s+kapitałową)|Wnioskodaw\p{L}*\s+(?:–\s+)?(?:\S+\s+){0,4}(?:sp\.\s*z\s*o\.\s*o\.|S\.A\.)|Wnioskodaw\p{L}*\s+(?:–\s+)?(?:\S+\s+){0,4}(?:sp\.\s*z\s*o\.\s*o\.|S\.A\.)|(?:^|[.:]\s+)Spółka\s+z\s+ograniczoną\s+odpowiedzialnością\s+\((?:dalej|określan|zwan)/u],
  ["spółka", /(?:Wnioskodawc\p{L}*|Spółka)\s*\([^)]{0,40}\)\s+jest\s+(?:polskim\s+)?rezydentem\s+podatkowym|(?:^|[.:]\s+)Spółka\s+(?:jest|posiada|prowadzi|zawarła|zamierza|planuje|nabyła|świadczy|dokonuje|otrzymała|działa)\s/mu],
  ["spółka", /Wnioskodaw\p{L}*\s*\((?:dalej|zwan)[^)]{0,30}Spółk|\((?:dalej|zwan\p{L}*\s+dalej)[^)]{0,30}(?:Wnioskodaw\p{L}*[^)]{0,20}Spółk\p{L}*|Spółk\p{L}*[^)]{0,20}Wnioskodaw\p{L}*)[^)]{0,30}\)/u],
  ["spółka osobowa", /(?:jest|będąc\p{L}*)\s+(?:spółką\s+(?:jawną|komandytową|komandytowo-akcyjną|partnerską|cywilną))/iu],
  ["przedsiębiorca (osoba fizyczna)", /(?:prowadzi|prowadząc\p{L}*|prowadził\p{L}*)\s+(?:Pan(?:i)?\s+)?(?:jednoosobow\p{L}*\s+|indywidualn\p{L}*\s+)?działalnoś\p{L}*\s+gospodarcz\p{L}*|(?:jest|będąc\p{L}*)\s+przedsiębiorc\p{L}*\s+(?:wpisan|zarejestrowan)/iu],
  ["inny podmiot", /^\s*(?:Wnioskodawca\s*[-–]?\s*)?(?:…\s*)?(?:\(dalej\s+[„"]?)?(?:Nadleśnictw|Uczelni|Uniwersytet|Politechni|Szpital|Samodzieln\p{L}*\s+Publiczn|Instytut|Spółdzielni|Wspólnot\p{L}*\s+Mieszkaniow|Państwow\p{L}*\s+(?:Gospodarstw|Instytut|Jednostk))/mu],
  ["osoba fizyczna", /(?:jest|będąc\p{L}*)\s+osobą\s+fizyczną|nie\s+prowadzi\s+(?:i\s+nie\s+prowadził\p{L}*\s+)?działalnoś\p{L}*\s+gospodarcz|(?:zamieszkał\p{L}*|emeryt\p{L}*|rencist\p{L}*|pracownik\p{L}*\s+etatow)/iu]
];

const PARTNER = /(?:Wnioskodaw\p{L}*|Zainteresowan\p{L}*)\s+(?:jest|są|był\p{L}*)\s+(?:jedynym\s+)?(?:komplementariusz|wspólnik|udziałowc|akcjonariusz)\p{L}*/u;

const sentenceAt = (text: string, at: number): string => {
  const from = Math.max(0, text.lastIndexOf(".", at - 1) + 1);
  const end = text.indexOf(".", at);
  return text.slice(from, end < 0 ? Math.min(text.length, at + 200) : end + 1).replace(/\s+/gu, " ").trim().slice(0, 300);
};

export function interpretationSubject(text: string, rawSummary = ""): InterpretationSubject {
  // EUREKA cards keep the thesis as a JSON list with escaped line breaks.
  const summary = String(rawSummary ?? "").replace(/\\n/gu, " ").replace(/^\s*\[\s*"|"\s*\]\s*$/gu, "").replace(/"\s*,\s*"/gu, " ");
  const body = String(text ?? "").replace(/\r/gu, "");
  const head = `${summary}\n${body.slice(0, 4_000)}`;
  // The scope (summary, heading, rating, "Zakres wniosku") first; without a tax there, the first 4 000 characters.
  const factsAt = body.search(FACTS_START);
  const opening = body.slice(0, factsAt > 0 ? Math.min(factsAt, 3_000) : 1_500);
  // The summary names the provision asked about: its act there is the subject ("art. 23 ust. 1 pkt 47a ustawy o podatku dochodowym od osób fizycznych").
  const scope = `${summary}\n${opening}`;
  const fromSummary = summary ? taxesIn(summary, false) : [];
  let found = ranked([...fromSummary, ...taxesIn(opening).filter((item) => !fromSummary.some((known) => known.tax === item.tax)).map((item) => ({ ...item, at: item.at + summary.length + 1 }))]);
  let where = scope;
  // Without a tax in the scope, the head; then a cited act as the last resort.
  for (const strict of [true, false]) {
    if (found.length) break;
    where = strict ? head : body;
    found = taxesIn(where, strict);
  }
  const taxes: Tax[] = found.map((item) => item.tax);
  const evidence = found.length ? sentenceAt(where, found[0]!.at) : null;
  // The applicant: the facts (or the whole head) by what it is; the salutation as a fallback.
  const facts = body.slice(0, 12_000);
  let applicant: Applicant | null = null;
  let applicantEvidence: string | null = null;
  let first = Infinity;
  for (const [kind, pattern] of APPLICANTS) {
    // "(dalej: Spółka) prowadzi działalność gospodarczą" is a company running a business.
    let at = -1;
    for (const match of facts.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))) {
      if (kind === "przedsiębiorca (osoba fizyczna)" && /Spółk|Agencj/u.test(facts.slice(Math.max(0, match.index - 150), match.index))) continue;
      // "Wnioskodawca jest komplementariuszem spółki X (dalej: Spółka)": the company is not the applicant.
      if (kind.startsWith("spółka") && PARTNER.test(facts.slice(0, match.index))) continue;
      at = match.index;
      break;
    }
    if (at >= 0 && at < first) {
      first = at;
      applicant = kind;
      applicantEvidence = sentenceAt(facts, at);
    }
  }
  // "(dalej: Spółka)" names a company; its form, when the facts state it, makes it precise.
  if (applicant === "spółka") {
    for (const [kind, pattern] of APPLICANTS) {
      if ((kind === "spółka kapitałowa" || kind === "spółka osobowa") && pattern.test(facts)) {
        applicant = kind;
        break;
      }
    }
  }
  // The authority's salutation ("Szanowny Panie", "Szanowna Pani") or "Wnioskodawczyni" names a
  // single natural person whatever else the facts mention (a buying company, a partnership).
  const person = /Szanown\p{L}*\s+(?:Panie|Pani)(?![\p{L}])|(?<![\p{L}])(?:Wnioskodawczyni|(?:Jest|Był\p{L}*)\s+Pan(?:i)?|wpłyn\p{L}*\s+Pan(?:a|i)\s+wniosek)(?![\p{L}])|Wnioskodaw\p{L}*\s+(?:wraz\s+z|i\s+jego|i\s+jej)\s+(?:żon|męż|małżon)|Zainteresowan\p{L}*\s+będąc\p{L}*\s+stroną\s+postępowania:?\s*\*?\s*\p{Lu}\.\s*\p{Lu}\./u.exec(body.slice(0, 3_000));
  if (person) {
    if (applicant !== "przedsiębiorca (osoba fizyczna)") applicant = "osoba fizyczna";
    applicantEvidence = person[0];
  }
  // A natural person who runs a business is a business owner, not a consumer-type applicant.
  if (applicant === "osoba fizyczna" && /(?:prowadzi|prowadząc\p{L}*)\s+(?:Pan(?:i)?\s+)?(?:jednoosobow\p{L}*\s+)?działalnoś\p{L}*\s+gospodarcz/iu.test(facts) && !/nie\s+prowadzi\s+(?:i\s+nie\s+prowadził\p{L}*\s+)?działalnoś/iu.test(facts)) applicant = "przedsiębiorca (osoba fizyczna)";
  const vatPayer = /(?:jest|będąc\p{L}*|zarejestrowan\p{L}*\s+jako)\s+(?:czynnym\s+)?(?:zarejestrowanym\s+)?(?:czynn\p{L}*\s+)?podatnik\p{L}*\s+(?:podatku\s+)?(?:VAT|od\s+towarów)/iu.test(facts)
    ? true
    : /(?:nie\s+jest|nie\s+był\p{L}*)\s+(?:zarejestrowan\p{L}*\s+jako\s+)?(?:czynn\p{L}*\s+)?podatnik\p{L}*\s+(?:podatku\s+)?(?:VAT|od\s+towarów)|zwolnion\p{L}*\s+podmiotowo/iu.test(facts)
      ? false
      : null;
  return { taxes, applicant, vatPayer, evidence: { tax: evidence, applicant: applicantEvidence } };
}

/** Whether an interpretation matches the tax asked: unknown is no mismatch. */
export const taxMatches = (subject: InterpretationSubject, tax: Tax): boolean => !subject.taxes.length || subject.taxes.includes(tax);
