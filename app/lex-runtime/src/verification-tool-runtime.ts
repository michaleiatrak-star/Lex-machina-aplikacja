import { SUPERSCRIPT_RULE, withSuperscripts } from "./superscripts.js";
import { amountKeysIn, statedAmounts } from "./amount-references.js";
import { answerMaintenanceCall, MAINTENANCE_TOOL_NAME, MAINTENANCE_TOOL_SCHEMA, maintenanceError } from "./maintenance-amounts.js";
import { countPercentages, PERCENT_TOOL_NAME, PERCENT_TOOL_SCHEMA, PercentInputError, unsourcedPercentages, type PercentItem } from "./percent-amounts.js";
import { answerInterestCall, INTEREST_TOOL_NAME, INTEREST_TOOL_SCHEMA, InterestOutOfScope, referenceRates } from "./statutory-interest.js";
import { MonitorPolski, figureKind, interestKind, monitorEli } from "./monitor-polski.js";
import { annotateCassation } from "./case-law-cassation.js";
import { semanticIds } from "./case-law-semantic.js";
import { CURRENCY_TOOL_DESCRIPTION, CURRENCY_TOOL_NAME, currencyDetail, gradeChange, overallCurrency, wordDiff, type CurrencyItem } from "./case-law-currency.js";
import { todayWarsaw } from "./warsaw-date.js";
import { isOutage, markOutage, outageResult, recentOutage } from "./source-outage.js";
import { saosCovers, saosText, type SaosFetch, type SaosText } from "./courts/saos-text.js";
import { caseLawForProvision, caseTextExcerpt, caseTextPortion, caseTextSelection, holdCaseLawText } from "./case-law-texts.js";
import { MAX_EVIDENCE_CHARS } from "./legal-source-verifier.js";
import { caseLawRepository } from "./case-law-store.js";
import { sharedCaseLawDatabase } from "./case-law-db.js";
import { COPY_NOTE } from "./case-law-copies.js";
import { caseLinkProblem, misroutedSignature, signatureRedirect } from "./court-of-signature.js";
import {
  SupremeCourtCaseVerifier,
  propositionEvidenceHash,
  supremeCourtSearchUrl
} from "./case-law-verifier.js";
import {
  CASE_LAW_SEARCH_HOSTS,
  CaseLawSearchService,
  caseLawSearchEntryUrl,
  type CaseLawSearchRequest,
  type CaseLawSearchSource,
  BY_MEANING_NOTE
} from "./case-law-search.js";
import {
  DeterministicLegalActResolver,
  LegalActResolutionError,
  type LegalActDescriptor
} from "./legal-act-resolver.js";
import {
  ToolBroker,
  ToolPolicy,
  type ToolAuditEvent
} from "./tool-broker.js";
import {
  OFFICIAL_LEGAL_SOURCE_HOSTS,
  OfficialLegalSourceVerifier
} from "./legal-source-verifier.js";
import type {
  NormalizedToolCall,
  NormalizedToolResult,
  NormalizedToolSchema
} from "./providers/types.js";
import {
  TemporalSourceFreshnessChecker,
  type TemporalFreshnessResult
} from "./temporal-source-freshness.js";
import {
  resolveActByTitle,
  verifyFromCoreLaw,
  type CoreLawTemporalDetails,
  type CoreLawVerificationIndex
} from "./core-law-verification.js";
import { canonicalInterpretationSignature, verifyInterpretation } from "./interpretation-verifier.js";
import { SubstituteSourceError, verifySubstituteSources, type ConsolidatedIdentity, type SubstituteOutcome } from "./substitute-source.js";
import type { CoreLawUseCheck } from "./core-law-index.js";
import { describeEliAct } from "./eli-act-descriptor.js";
import { euAct, verifyEuArticle } from "./eu-law-verifier.js";
import { unText, verifyUnArticle, type UnText } from "./un-text-verifier.js";
import { treatyByName } from "./treaty-names.js";
import { TAX_CODES, type Tax } from "./interpretation-subject.js";
import {
  scanAnchorMarker,
  verificationMarker,
  verificationSourceLink
} from "./source-anchor.js";
import {
  inflectedPhrase,
  VerificationLedger,
  type VerificationKind,
  type VerificationRecord
} from "./verification-ledger.js";

const TOOL_NAME = "verify_legal_reference";

/** Whether a Dz.U. reference ("Dz.U. 2026 poz. 507", "Dz. U. z 2026 r. poz. 507") names this ELI (DU/2026/507). */
export function journalNamesEli(claim: string, eli: string | undefined): boolean {
  const address = /^DU\/(\d{4})\/(\d+)$/u.exec(eli ?? "");
  if (!address) return false;
  const year = /\b((?:19|20)\d{2})\b/u.exec(claim)?.[1];
  const position = /\bpoz\.?\s*(\d+)\b/iu.exec(claim)?.[1];
  return year === address[1] && position === address[2];
}

/**
 * "art. 58" asked with act=KC is "art. 58 KC", "art. 6 ust. 1" with act="ustawa o ochronie praw lokatorów" is that
 * act's: the record names its act, as the answer does. A record without one confirmed "art. 6 ust. 1 ustawy o radcach
 * prawnych" with the wording of the act on tenants (live demand 2026-12-29). Another form of the act is left as given.
 */
export function claimOfAct(claim: string, act: string): string {
  if (!/^(?:art\.|§)[^\p{Lu}]*$/u.test(claim) || /(?<![\p{L}])(?:ustaw|kodeks|praw|rozporz)/iu.test(claim)) return claim;
  if (/^[\p{L}-]{2,14}$/u.test(act)) return `${claim} ${act}`;
  const genitive = act
    .replace(/^ustawa(?=\s)/iu, "ustawy")
    .replace(/^prawo(?=\s)/iu, "Prawa")
    .replace(/^rozporządzenie(?=\s)/iu, "rozporządzenia");
  return /^(?:ustawy|prawa|rozporządzenia)\s/iu.test(genitive) ? `${claim} ${genitive}` : claim;
}

/**
 * The act asked for by its address ("DU/2023/1790", "Dz.U. 2023 poz. 1790"), under its registered title: "ustawa o
 * przeciwdziałaniu …". Recorded as bare "art. 4", it put ✅ at art. 4 of the GDPR (corrected contract, live run 2027-01-01).
 * A code or a "Prawo …" title is left to its abbreviation.
 */
export function actNameOfTitle(title: string): string | null {
  const consolidated = /jednolitego\s+tekstu\s+((?:ustawy|rozporządzenia)\s.+)$/iu.exec(title)?.[1];
  const name = (consolidated ?? title)
    .replace(/^\s*Ustawa(?=\s)/iu, "ustawy")
    .replace(/^\s*Rozporządzenie(?=\s)/iu, "rozporządzenia")
    .replace(/\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s+r\.(?=\s)/u, "")
    .replace(/\s*\((?:t\.\s*j\.|tekst\s+jedn)[^)]*\)\s*$/iu, "")
    .trim();
  return /^(?:ustawy\s+o\s|rozporządzenia\s.*w\s+sprawie\s)/u.test(name) ? name : null;
}

/** The single checks behind a call that names several provisions of one act; null for an ordinary call. */
export function provisionCalls(call: NormalizedToolCall): NormalizedToolCall[] | null {
  if (call.name !== TOOL_NAME || !Array.isArray(call.input.claims)) return null;
  const act = typeof call.input.act === "string" ? call.input.act.trim() : "";
  const { claims, claim, quote, ...shared } = call.input;
  const named = [...(typeof claim === "string" ? [claim] : []), ...(claims as unknown[])]
    .filter((item): item is string => typeof item === "string" && item.trim() !== "")
    .map((item) => item.trim());
  const full = [...new Set(named.map((item) => claimOfAct(item, act)))].slice(0, 30);
  if (!full.length) return null;
  return full.map((item, index) => ({
    id: `${call.id}-${index + 1}`,
    name: call.name,
    input: { ...shared, claim: item, ...(typeof quote === "string" && item === full[0] && typeof claim === "string" ? { quote } : {}) }
  }));
}

/** One result for them: what is the same in every check (the act, its freshness, the instruction) once. */
export function joinProvisionResults(contents: string[]): string {
  const items = contents.map((content) => {
    try {
      return JSON.parse(content) as Record<string, unknown>;
    } catch {
      return { status: "ERROR", raw: content } as Record<string, unknown>;
    }
  });
  if (items.length === 1) return contents[0]!;
  const common: Record<string, unknown> = {};
  for (const field of ["act", "freshness", "sourceUrl", "sourceFormat", "fetchedAt", "instruction", "sourceNotice"]) {
    const value = items[0]?.[field];
    if (value === undefined || !items.every((item) => JSON.stringify(item[field]) === JSON.stringify(value))) continue;
    common[field] = value;
    for (const item of items) delete item[field];
  }
  return JSON.stringify({ ...common, results: items });
}

const OFFLINE_NOTE =
  "Tryb offline: źródła zewnętrzne wyłączone. Przepis, którego nie potwierdza lokalna kopia ELI, oznacz ⚠️ [NIEWERYFIKOWANE]; orzeczenia tylko z biblioteki na dysku (search_case_law_library), inne jako do sprawdzenia.";
function temporalDenialPayload(details: CoreLawTemporalDetails): Record<string, unknown> {
  return {
    amendments: details.amendments.map((item) => ({
      eli: item.eli,
      title: item.title,
      ...(item.from ? { inForceFrom: item.from } : {}),
      ...(item.promulgation ? { promulgation: item.promulgation } : {})
    })),
    ...(details.transitionalProvisions.length ? { transitionalProvisions: details.transitionalProvisions } : {}),
    ...(details.articleChanges?.length
      ? { articleChanges: details.articleChanges.slice(0, 8).map((change) => ({ eli: change.eli, kind: change.kind, instruction: change.instruction.slice(0, 2_000) })) }
      : {}),
    instruction:
      "The local consolidated text does not give this provision's wording in force: the listed amendments change it (or their impact is unknown). Name the amendment (Dz.U.) and its date; do not present the consolidated-text wording as current. articleChanges are the amendment's own points for this article (new wording, units changed, repeal): state the wording from them. transitionalProvisions are the amendment's own rules for matters begun before it: apply them from this text, not from memory. Mark the provision ⚠️ [NIEWERYFIKOWANE] unless verified in ELI."
  };
}

const OFFLINE_VERIFICATION_APPENDIX =
  "TRYB OFFLINE (ustawienie administratora): aplikacja nie łączy się ze źródłami zewnętrznymi. verify_legal_reference sprawdza przepis wyłącznie w lokalnej kopii ELI (data kopii w wyniku); search_case_law_library przeszukuje orzeczenia zapisane na dysku. Nie powołuj orzeczeń ani interpretacji spoza biblioteki jako zweryfikowanych i nie podawaj brzmienia przepisu, którego kopia nie zawiera.";

/** Wynik z lokalnej kopii ELI, gdy samo ELI nie odpowiada: data kopii i wyraźna informacja. */
function withEliOutageNotice(
  payload: Record<string, unknown>,
  cause: string
): Record<string, unknown> {
  const copyDate =
    typeof payload.fetchedAt === "string" ? payload.fetchedAt.slice(0, 10) : null;
  return {
    ...payload,
    sourceNotice: {
      eliUnavailable: true,
      cause,
      localCopyDate: copyDate
    },
    instruction:
      "ELI (the official source) is unavailable right now (" +
      cause +
      "). This result comes from the local ELI copy (RAG) dated " +
      (copyDate ?? "unknown") +
      ", not from a live ELI check. State this explicitly to the user next to the reference (e.g. \"zweryfikowano na lokalnej kopii ELI z dnia …, ELI niedostępne\"). " +
      String(payload.instruction ?? "")
  };
}
const INTERPRETATION_TOOL_NAME = "verify_interpretation";

const INTERPRETATION_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: INTERPRETATION_TOOL_NAME,
    description:
      "Verify a Polish tax interpretation (individual or general, KIS/MF) by its exact signature in EUREKA (eureka.mf.gov.pl, RZĄD 2A). " +
      "Call before citing any interpretation signature. VERIFIED confirms the document exists under exactly this signature and returns its thesis, date and EUREKA status (current or not); " +
      "never supply a URL. An interpretation is not a source of law: the provision it applies is still verified with verify_legal_reference.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["signature"],
      properties: {
        signature: {
          type: "string",
          description: "Exact signature, e.g. 0114-KDIP1-2.4012.345.2024.1.RD, IPPP1/4512-123/15-2/AW or DD10.8201.1.2020."
        },
        quote: {
          type: "string",
          description: "Optional exact wording you intend to quote from the interpretation; a mismatch makes it UNVERIFIED."
        }
      }
    }
  }
};

const CURRENCY_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CURRENCY_TOOL_NAME,
    description: CURRENCY_TOOL_DESCRIPTION,
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["rulingDate", "provisions"],
      properties: {
        signature: { type: "string", description: "The ruling's signature, for the record (e.g. III CZP 6/24)." },
        rulingDate: { type: "string", description: "Date of the ruling, YYYY-MM-DD." },
        referenceDate: { type: "string", description: "Date the matter turns on (event date, YYYY-MM-DD); omit for today." },
        provisions: {
          type: "array",
          maxItems: 8,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["claim", "act"],
            properties: {
              claim: { type: "string", description: "The provision, e.g. 'art. 5 k.c.' or 'art. 145 § 1 pkt 1 lit. a p.p.s.a.'" },
              act: { type: "string", description: "The act: title, Dz.U. reference or ELI." }
            }
          }
        }
      }
    }
  }
};

const CASE_SEARCH_TOOL_NAME =
  "search_case_law";
const CASE_LIBRARY_TOOL_NAME = "search_case_law_library";
const CASE_TOOL_NAME = "verify_case_reference";
const CASE_QUOTE_TOOL_NAME =
  "verify_case_quote";
const CASE_PROPOSITION_TOOL_NAME =
  "verify_case_proposition";

const TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: TOOL_NAME,
    description:
      "Verify one Polish statutory or Journal of Laws reference. " +
      "Provide the exact citation and the legal act identity/alias only. " +
      "The runtime resolves and freshness-checks the official source; never supply or invent transport URLs. " +
      "Only status VERIFIED permits copying the returned marker onto the same line as the exact citation. " +
      "Case-law signatures are not verified by this tool. " +
      "Verify every provision the answer needs in the same response, not one provision per round: one call per ACT, all its provisions together in claims (e.g. act=KC, claims=[\"art. 58\", \"art. 65 § 2\", \"art. 353¹\"]), the calls for different acts side by side. claim is for a single provision.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "act"],
      properties: {
        claims: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 30,
          description:
            "Several provisions of this one act, checked in one call and each returned with its own status, wording and marker. With act = an abbreviation (KC) the article alone is enough (\"art. 58\"); otherwise write each as it will appear in the answer. Same asOf for all; quote goes with claim only."
        },
        claim: {
          type: "string",
          description:
            "Exact legal reference that will appear in the answer, e.g. art. 5 KC."
        },
        kind: {
          type: "string",
          enum: ["statute", "journal"]
        },
        act: {
          type: "string",
          description:
            "Legal act identity or alias, e.g. KC, KPC, KPK, KK, KW, a Dz.U. reference (Dz.U. 2025 poz. 734), an ELI (DU/2025/734), an item of Monitor Polski (M.P. 2025 poz. 602) or the full act title (also of an act outside the DR act maps). Rates of statutory interest: kind=journal, act = \"odsetki ustawowe za opóźnienie w transakcjach handlowych\", \"odsetki ustawowe za opóźnienie\" or \"odsetki ustawowe\", asOf = the first day of interest; one call returns every announced rate since that day. Sums announced quarterly or yearly (limits of a pensioner's income: \"kwoty graniczne przychodu\", for a whole year \"roczne kwoty graniczne przychodu\"; \"najniższa emerytura i maksymalne zmniejszenia\"; \"ograniczenie rocznej podstawy wymiaru składek\"; \"przeciętne wynagrodzenie w kwartale\"; \"minimalne wynagrodzenie\"; \"waloryzacja emerytur i rent\"): kind=journal, act = that name, asOf = the day that matters."
        },
        asOf: {
          type: "string",
          description:
            "Optional historical legal-state date in YYYY-MM-DD. Use only when the user asks for a past legal state. Omit for current law."
        },
        quote: {
          type: "string",
          description:
            "Optional exact wording you intend to quote from the provision. It is checked against the official ELI text; a mismatch makes the reference UNVERIFIED."
        },
        substituteSourceUrls: {
          type: "array",
          items: { type: "string" },
          maxItems: 3,
          description:
            "Only after a result with `substitute` (RZĄD 1 / Sejm ELI unavailable): https URLs of the same article. E-3: one RZĄD 2A source (LEX/Legalis, official databases) gives ✅ [VER]. E-4: two independent RZĄD 2B portals (e.g. arslege.pl, lexlege.pl) showing the t.j. Dz.U. number give at most 🟨 [KOTWICA-URZĘDOWA] (K-1…K-4). RZĄD 3 is refused."
        }
      }
    }
  }
};

const SUBSTITUTE_HINT =
  "BRAK-AKTU w RZĘDZIE 1: Sejm ELI is unavailable and the local ELI copy cannot confirm this provision. Per E-3/E-4 (JUR:hierarchia-zrodel) call verify_legal_reference again with substituteSourceUrls: first a RZĄD 2A source (LEX/Legalis or an official database) -> ✅ [VER]; if none, two independent RZĄD 2B portals -> at most 🟨 [KOTWICA-URZĘDOWA] + 📚 [TREŚĆ: …] (K-1…K-4). Otherwise ⚠️ [NIEWERYFIKOWANE]. RZĄD 3 never confirms a provision.";


const CASE_LIBRARY_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_LIBRARY_TOOL_NAME,
    description:
      "Search the user's local case-law library (decisions downloaded earlier from official sources, catalogued by court, signature and date; enabled in Settings). " +
      "Returns entries with the decision's card (source link) and a passage. Before citing as verified, run verify_case_reference (SN) or the court's own check.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["query"],
      properties: {
        query: { type: "string", description: "Signature (e.g. II CSKP 89/26), court or a phrase from the text." },
        limit: { type: "integer", minimum: 1, maximum: 10 }
      }
    }
  }
};

const SN_FORMS = [
  "wyrok SN", "wyrok SN SD", "wyrok siedmiu sędziów SN", "wyrok siedmiu sędziów SN SD", "postanowienie SN", "postanowienie SN SD",
  "postanowienie siedmiu sędziów SN", "postanowienie całej Izby SN", "uchwała SN", "uchwała SN SD", "uchwała siedmiu sędziów SN",
  "uchwała siedmiu sędziów SN zasada prawna", "uchwała siedmiu sędziów SN SD", "uchwała całej izby SN", "uchwała całej Izby SN zasada prawna",
  "uchwała połączonych izb SN", "uchwała połączonych Izb SN zasada prawna", "uchwała pełnego składu SN", "uchwała pełnego składu SN zasada prawna",
  "orzeczenie", "zarządzenie", "wyciąg z protokołu", "opinia"
];
const SN_CHAMBERS = [
  "Izba Cywilna", "Izba Karna", "Izba Odpowiedzialności Zawodowej", "Izba Pracy i Ubezpieczeń Społecznych",
  "Izba Pracy, Ubezpieczeń Społecznych i Spraw Publicznych", "Izba Wojskowa", "Izba Administracyjna, Pracy i Ubezpieczeń Społecznych",
  "Izba Kontroli Nadzwyczajnej i Spraw Publicznych", "Izba Dyscyplinarna"
];

const SAOS_COURT_TYPES = ["SUPREME", "COMMON", "ADMINISTRATIVE", "CONSTITUTIONAL_TRIBUNAL", "NATIONAL_APPEAL_CHAMBER"];
const SAOS_JUDGMENT_TYPES = ["SENTENCE", "DECISION", "RESOLUTION", "REASONS", "REGULATION"];

const CASE_SEARCH_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_SEARCH_TOOL_NAME,
    description:
      "Search Polish case-law candidates. source=SN: the official sn.pl search form (text of the decision and its reasons, signature, form, date range, chamber, panel, judges); hits carry the decision's card. " +
      "source=CBOSA for NSA/WSA. SAOS is an academic aggregator (lowest rank) with partial coverage: common courts current, SN only to 2016, TK to 2015, KIO to 2018, no NSA/WSA; use it for older rulings and common courts, as a citator, and as the fallback when the court's official source fails. " +
      "A known signature goes straight to the official registry (verify_case_reference / CBOSA / court portal), not here and not to web search. For recent rulings (SN after 2016, TK after 2015, KIO after 2018, or the last 2-3 years) run web_search with an abstract legal phrase (never case data) to find signatures in secondary sources, in parallel with source=SN or source=CBOSA. " +
      "source=BAZA searches the server's database of official sources downloaded in full (court portal, CBOSA, SN, TK, KIO, UODO, EUREKA, disciplinary courts of the bars and the medical chamber, WSD, URE, RPO, KNF, UKE, RIO, KRRiT, Rzecznik Finansowy, ZUS written interpretations, Sejm prints); its hits carry the official card and their full text is read with read_case_law_text (by signature). It is the only way to the decisions of disciplinary courts, NIL, URE, RPO, KNF, UKE, RIO, KRRiT and Rzecznik Finansowy. " +
      "This is discovery only: returned candidates are NOT verified for citation. After selecting a candidate, run the applicable verification workflow before citing it.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["source"],
      properties: {
        query: {
          type: "string",
          description: "Full-text legal phrase (SN: searched in the decision and its reasons). May be empty for SN when other fields are given. Do not fabricate a case signature."
        },
        source: { type: "string", enum: ["SN", "SAOS", "CBOSA", "BAZA"] },
        bases: {
          type: "array",
          items: { type: "string", enum: ["SP", "CBOSA", "SN", "TK", "KIO", "UODO", "EUREKA", "WSD", "OSD", "NIL", "URE", "RPO", "SEJM", "KNF", "UKE", "RIO", "KRRIT", "RF", "UOKIK", "ZUS", "DZU", "PRAWMI"] },
          description: "BAZA only: which official databases to search (OSD = disciplinary courts of the bars of attorneys and legal advisers, WSD = Wyższy Sąd Dyscyplinarny adwokatury, NIL = medical courts, URE/RPO/UODO/UKE/KRRIT = decisions and statements of these authorities, KNF = penalty lists and positions of KNF/UKNF, RIO = resolutions of regional audit chambers and their national council, RF = positions of Rzecznik Finansowy, UOKIK = the register of unfair contract clauses (rejestr klauzul niedozwolonych) and decisions of the President of UOKiK, ZUS = written interpretations of ZUS (social insurance contributions), DZU = local law and supervisory decisions from the 16 voivodeship official journals, EUREKA = tax interpretations, SEJM = parliamentary prints, PRAWMI = rulings stored by earlier versions as a base of their own; PrawMi rulings are now held inside SN, CBOSA and SP, marked origin SECONDARY, only where no official source holds the ruling: not an official publication, confirm in the official base before citing). All when omitted."
        },
        limit: { type: "integer", minimum: 1, maximum: 10 },
        signature: { type: "string", description: "SN only: case signature, e.g. II CSKP 89/26." },
        form: { type: "string", enum: SN_FORMS, description: "SN only: form of the decision." },
        dateOn: { type: "string", description: "SN only: issued on YYYY-MM-DD." },
        dateFrom: { type: "string", description: "SN and BAZA: issued from YYYY-MM-DD." },
        dateTo: { type: "string", description: "SN and BAZA: issued until YYYY-MM-DD." },
        kind: { type: "string", description: "BAZA only: form of the decision as the card names it, e.g. wyrok, postanowienie, uchwała, interpretacja indywidualna." },
        excludeWords: { type: "array", maxItems: 10, items: { type: "string" }, description: "BAZA only: words the document must not contain (e.g. a neighbouring issue)." },
        sort: { type: "string", enum: ["relevance", "newest"], description: "BAZA only: newest first instead of relevance." },
        offset: { type: "integer", minimum: 0, maximum: 5000, description: "BAZA only: the next page; pass nextOffset of the previous result with the same query and filters." },
        tax: { type: "string", enum: [...TAX_CODES], description: "BAZA only: tax interpretations (EUREKA) about this tax only, read from each interpretation's own text (rating sentence, scope); one that names no tax is kept. Each EUREKA hit carries tax and applicant (osoba fizyczna, przedsiębiorca, spółka, JST ...): match both to the question before relying on it." },
        chamber: { type: "string", enum: SN_CHAMBERS, description: "SN only: chamber (Izba SN)." },
        panel: { type: "string", description: "SN only: panel, e.g. Skład 7-osobowy." },
        judge: { type: "string", description: "SN only: judge on the panel (surname)." },
        presiding: { type: "string", description: "SN only: presiding judge." },
        rapporteur: { type: "string", description: "SN only: judge rapporteur." },
        reasonsAuthor: { type: "string", description: "SN only: author of the reasons." },
        courtType: { type: "string", enum: SAOS_COURT_TYPES, description: "SAOS only: court type (SUPREME = Sąd Najwyższy)." },
        judgmentType: { type: "string", enum: SAOS_JUDGMENT_TYPES, description: "SAOS only: SENTENCE = wyrok, DECISION = postanowienie, RESOLUTION = uchwała." }
      }
    }
  }
};


const CASE_TEXT_TOOL_NAME = "read_case_law_text";
const CASE_TEXT_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_TEXT_TOOL_NAME,
    description:
      "Read further portions of a ruling whose text the application fetched in this session (SN after verify_case_reference, SAOS, the WSD portal or a hit of search_case_law source=BAZA), " +
      "when the excerpt you got is shortened ('[… doczytaj read_case_law_text z offset=N …]'). Returns about 15 000 characters from offset and nextOffset. " +
      "Or read by parts: section (operative, reasoning, dissent; the reasoning by author at an explicit boundary such as 'Sąd Najwyższy zważył': own_reasoning = the deciding court, lower_court = the reviewed organ or lower court, party_arguments, unattributed, recalled = paragraphs of own_reasoning that recall a party's or lower body's view), " +
      "paragraphs ('12-20,35') and find (literal phrases with neighbouring paragraphs; excerpts with gapBefore), or scope=true for the operative part and the limits of review the court states (an interpretation: its verdict and question). Cite the court's holding only from own_reasoning and an authority's view only from authority_reasoning.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["signature"],
      properties: {
        signature: { type: "string", description: "Signature as in the excerpt, e.g. SDI 9/12." },
        court: { type: "string", description: "The court whose ruling is meant, e.g. Sąd Apelacyjny w Poznaniu: courts number their cases separately, so one signature may belong to several." },
        offset: { type: "number", description: "Character offset to read from (0 = the beginning)." },
        section: { type: "string", enum: ["operative", "reasoning", "dissent", "own_reasoning", "lower_court", "party_arguments", "unattributed", "recalled", "facts", "question", "applicant_position", "authority_reasoning", "whole"], description: "Only this section. Rulings: operative … recalled. Interpretations (EUREKA, ZUS): facts, question, applicant_position (the applicant's view), authority_reasoning (the authority's assessment)." },
        paragraphs: { type: "string", description: "Paragraph ranges of the section, e.g. 12-20,35." },
        find: { type: "array", maxItems: 8, items: { type: "string" }, description: "Literal phrases; returns the paragraphs with a hit and their neighbours, e.g. [\"art. 16 ust. 1\", \"odwet\"]." },
        findMode: { type: "string", enum: ["exact", "normalized"], description: "normalized ignores spacing, quotes, hyphens, line-end hyphenation and punctuation." },
        context: { type: "number", description: "Neighbouring paragraphs around a hit (0-5, default 1)." },
        scope: { type: "boolean", description: "The operative part and the limits of review stated in the court's own reasoning. For an interpretation: its rating, question and subject (tax, applicant, VAT payer) with the words each is read from." },
        references: { type: "boolean", description: "What the text names: provisions (with act, kind of reference, amended/repealed), acts, and rulings (with stance: reviewed, follows, departs, cites), each with its sentence and whether it is the court's own text." }
      }
    }
  }
};

const CASE_PROVISION_TOOL_NAME = "case_law_for_provision";
const CASE_PROVISION_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_PROVISION_TOOL_NAME,
    description:
      "Rulings of the server's database of official sources that name a provision (e.g. art. 16 ust. 1 pkt 4), newest first, each with the kind of reference read from its sentence " +
      "(questions, interprets, applies, cites), whether it is in the deciding court's own reasoning and the outcome (granted, dismissed, partly), with opposing=true when both outcomes or a departing view appear; line=true adds counts by kind, year and court and the most cited (whether a view is settled). Works offline. Give act (its name or abbreviation as rulings write it, e.g. 'u.p.d.o.p.', 'k.c.') to exclude the same article of other acts.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["provision"],
      properties: {
        provision: { type: "string", description: "art. N [ust. N | § N] [pkt N] [lit. x]" },
        act: { type: "string", description: "Name or abbreviation of the act that the sentence naming the provision must contain." },
        kinds: { type: "array", items: { type: "string", enum: ["questions", "interprets", "applies", "cites"] }, description: "Only these kinds of reference." },
        changes: { type: "array", items: { type: "string", enum: ["amended", "repealed"] }, description: "Only rulings whose sentence says the provision was amended (w brzmieniu nadanym, znowelizowany) or repealed (uchylony, utracił moc)." },
        outcomes: { type: "array", items: { type: "string", enum: ["granted", "dismissed", "partly"] }, description: "Only rulings with this outcome of the operative part, e.g. [\"granted\"] then [\"dismissed\"] to find both lines (opposing positions)." },
        sources: { type: "array", items: { type: "string" }, description: "Databases, e.g. [\"CBOSA\", \"SN\", \"SP\", \"EUREKA\"]." },
        from: { type: "string", description: "Decisions from this date (YYYY-MM-DD)." },
        to: { type: "string", description: "Decisions until this date (YYYY-MM-DD)." },
        limit: { type: "number", description: "Most rulings (1-20, default 10)." },
        line: { type: "boolean", description: "Also the line of decisions from the index: how many name it (in the court's own text), by kind, year and court, and the most cited." }
      }
    }
  }
};

const CASE_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_TOOL_NAME,
    description:
      "Verify a Sąd Najwyższy case signature against the official sn.pl database. " +
      "Provide the exact output claim, raw signature and courtFamily=SN; with only a card link from the user, pass card_url and leave signature empty. " +
      "Never invent a source URL. The cited source is the returned card (sn.pl ?orzeczenie=ID), never a PDF or blob: address. VERIFIED confirms official existence and full-text identity, not an arbitrary paraphrased thesis.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [
        "claim",
        "courtFamily"
      ],
      properties: {
        claim: {
          type: "string",
          description:
            "Exact case citation as it will appear in the answer, e.g. sygn. III CZP 25/11."
        },
        signature: {
          type: "string",
          description:
            "Raw Sąd Najwyższy signature, e.g. III CZP 25/11 (may be empty when card_url is given)."
        },
        courtFamily: {
          type: "string",
          enum: ["SN"]
        },
        card_url: {
          type: "string",
          description:
            "Optional: the decision's card on sn.pl (https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ID or the bare ID) when the user gave it or one signature has several decisions."
        },
        find: {
          type: "array",
          maxItems: 8,
          items: { type: "string" },
          description:
            "Literal phrases or word stems of the question (e.g. [\"art. 723\", \"wymagaln\"]). For a long ruling the paragraphs with them come back in this same result (passages), so no separate read_case_law_text is needed. Give them whenever you verify a ruling to use its reasoning."
        }
      }
    }
  }
};

const CASE_QUOTE_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_QUOTE_TOOL_NAME,
    description:
      "Verify an exact quotation against the official full text of a Sąd Najwyższy judgment. " +
      "Use only for verbatim quotations. Provide the exact case citation, signature, quote and courtFamily=SN. " +
      "Never supply a source URL. Paraphrases are not VERIFIED by this tool.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [
        "caseClaim",
        "signature",
        "quote",
        "courtFamily"
      ],
      properties: {
        caseClaim: {
          type: "string",
          description:
            "Exact case citation as it will appear in the answer, e.g. sygn. II CSK 101/20."
        },
        signature: {
          type: "string",
          description:
            "Raw Sąd Najwyższy signature."
        },
        quote: {
          type: "string",
          description:
            "Exact verbatim quotation that will appear in the answer. Do not paraphrase."
        },
        courtFamily: {
          type: "string",
          enum: ["SN"]
        }
      }
    }
  }
};

const CASE_PROPOSITION_TOOL_SCHEMA: NormalizedToolSchema = {
  type: "function",
  function: {
    name: CASE_PROPOSITION_TOOL_NAME,
    description:
      "Link one paraphrased proposition to one exact quotation from the official full text of a Sąd Najwyższy judgment. " +
      "This returns status SUPPORTED, not VERIFIED: the runtime verifies the case and support quote, but does not independently decide semantic entailment. " +
      "Provide the exact output proposition, exact supportQuote, case citation, signature and courtFamily=SN. Never supply a source URL.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [
        "caseClaim",
        "signature",
        "proposition",
        "supportQuote",
        "courtFamily"
      ],
      properties: {
        caseClaim: {
          type: "string",
          description:
            "Exact case citation as it will appear in the answer."
        },
        signature: {
          type: "string",
          description:
            "Raw Sąd Najwyższy signature."
        },
        proposition: {
          type: "string",
          description:
            "Exact paraphrased proposition that will appear in the answer. It will be evidence-linked, not semantically VERIFIED."
        },
        supportQuote: {
          type: "string",
          description:
            "Exact verbatim passage from the judgment that will be shown with the proposition."
        },
        courtFamily: {
          type: "string",
          enum: ["SN"]
        }
      }
    }
  }
};


function publicCasePropositionToolResult(
  caseRecord: VerificationRecord,
  quoteRecord: VerificationRecord,
  supportRecord: VerificationRecord
): string {
  if (
    caseRecord.status !== "VERIFIED" ||
    quoteRecord.status !== "VERIFIED" ||
    quoteRecord.caseScope !== "EXACT_QUOTE" ||
    supportRecord.status !== "SUPPORTED" ||
    supportRecord.caseScope !== "PROPOSITION_SUPPORT" ||
    !supportRecord.evidenceHash ||
    !supportRecord.supportQuoteHash
  ) {
    throw new Error(
      "CASE_PROPOSITION_SUPPORT_INVALID"
    );
  }

  const source =
    supportRecord.sourceUrl ??
    quoteRecord.sourceUrl ??
    caseRecord.sourceUrl ??
    "sn.pl";
  const date =
    supportRecord.fetchedAt.slice(0, 10);

  return JSON.stringify({
    status: "SUPPORTED",
    semanticVerification: false,
    courtFamily: "SN",
    caseClaim: caseRecord.claim,
    signature:
      supportRecord.caseSignature ?? null,
    proposition:
      supportRecord.claim,
    supportQuote:
      supportRecord.supportQuote ?? null,
    sourceUrl: source,
    fetchedAt:
      supportRecord.fetchedAt,
    caseMarker:
      "✅ [VER: " +
      source +
      ", " +
      date +
      "]",
    quoteMarker:
      "✅ [CASE-QUOTE:" +
      supportRecord.supportQuoteHash +
      "]",
    supportMarker:
      "🔗 [CASE-SUPPORT:" +
      supportRecord.evidenceHash +
      "]",
    evidenceHash:
      supportRecord.evidenceHash,
    supportQuoteHash:
      supportRecord.supportQuoteHash,
    instruction:
      "This proposition is evidence-linked, not semantically VERIFIED. Keep the proposition text unchanged. " +
      "Show the exact supportQuote, exact case citation, caseMarker, quoteMarker and supportMarker on the SAME LINE. " +
      "Do not replace SUPPORTED with VERIFIED and do not omit the supporting quotation."
  });
}

function publicCaseQuoteToolResult(
  caseRecord: VerificationRecord,
  quoteRecord: VerificationRecord,
  evidenceHash: string
): string {
  if (
    caseRecord.status !== "VERIFIED" ||
    quoteRecord.status !== "VERIFIED" ||
    quoteRecord.caseScope !== "EXACT_QUOTE"
  ) {
    throw new Error(
      "CASE_QUOTE_RECORD_NOT_VERIFIED"
    );
  }

  const source =
    quoteRecord.sourceUrl ??
    caseRecord.sourceUrl ??
    "sn.pl";
  const date =
    quoteRecord.fetchedAt
      .slice(0, 10);
  const caseMarker =
    "✅ [VER: " +
    source +
    ", " +
    date +
    "]";
  const quoteMarker =
    "✅ [CASE-QUOTE:" +
    evidenceHash +
    "]";

  return JSON.stringify({
    status: "VERIFIED",
    courtFamily: "SN",
    caseClaim:
      caseRecord.claim,
    signature:
      quoteRecord.caseSignature ??
      null,
    quote:
      quoteRecord.claim,
    sourceUrl:
      source,
    fetchedAt:
      quoteRecord.fetchedAt,
    caseMarker,
    quoteMarker,
    evidenceHash,
    instruction:
      "Use the quotation verbatim. Put the exact quotation, exact case citation, caseMarker and quoteMarker on the SAME LINE. " +
      "Do not edit the quotation and do not use this result to verify a paraphrase."
  });
}

// The official text with a verified SN signature: whole when short, else its beginning with the
// rest named for read_case_law_text (case-law-texts.ts).
function caseTextForModel(signature: string, source: string, text: string): { text: string; textTruncated: boolean; textChars: number } {
  holdCaseLawText(signature, source, text);
  const excerpt = caseTextExcerpt(text, []);
  return { text: excerpt.text, textTruncated: excerpt.truncated, textChars: excerpt.chars };
}

const PASSAGES_MAX = 8_000;

/**
 * The paragraphs of a long verified ruling with the phrases asked for, in the same result: only the ruling's
 * beginning came back, so every ruling cost one more round of the whole context (live 2026-12-29: 13 rounds).
 */
export function withPassages(content: string, find: unknown): string {
  if (!Array.isArray(find) || !find.some((phrase) => typeof phrase === "string" && phrase.trim())) return content;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return content;
  }
  if (parsed.status !== "VERIFIED" || parsed.textTruncated !== true || typeof parsed.signature !== "string") return content;
  const read = (context: number) => caseTextSelection(parsed.signature as string, { find: find.map(String), findMode: "normalized", context });
  // Several rulings are verified side by side: a frequent phrase must not bring the whole text of each.
  const near = read(1);
  const selected = near && near.length > PASSAGES_MAX ? read(0) : near;
  if (!selected) return content;
  return JSON.stringify({
    ...parsed,
    passages: selected.length > PASSAGES_MAX
      ? { status: "TOO_MANY", instruction: "The phrases occur too often in this ruling: call read_case_law_text with a rarer phrase in find." }
      : JSON.parse(selected)
  });
}

function publicCaseToolResult(
  record: VerificationRecord,
  judgment: {
    signature: string;
    date?: string;
    form?: string;
    contentScope: "FULL_TEXT";
    normalizedFullText?: string;
    text?: string;
  }
): string {
  if (record.status !== "VERIFIED") {
    throw new Error(
      "CASE_VERIFICATION_RECORD_NOT_VERIFIED"
    );
  }

  const marker =
    "✅ [VER: " +
    (record.sourceUrl ?? "sn.pl") +
    ", " +
    record.fetchedAt.slice(0, 10) +
    "]";

  return JSON.stringify({
    claim: record.claim,
    status: record.status,
    courtFamily: "SN",
    signature: judgment.signature,
    date: judgment.date ?? null,
    form: judgment.form ?? null,
    contentScope:
      judgment.contentScope,
    sourceUrl:
      record.sourceUrl ?? null,
    fetchedAt: record.fetchedAt,
    marker,
    // The official text itself (2026-11-12: the model got the metadata only and wrote
    // "the fragment holds no content" for SDI 9/12, verified on sn.pl with the user's session).
    // As written, not the comparison form: "ART 723 KC" in capitals went into the answer as a verbatim quote and
    // cost more tokens (live 2026-12-29).
    ...(judgment.text ?? judgment.normalizedFullText ? caseTextForModel(judgment.signature, record.sourceUrl ?? "sn.pl", (judgment.text ?? judgment.normalizedFullText)!) : {}),
    instruction:
      "The signature/metadata and official full-text identity are verified; `text` is the official text of the judgment. " +
      "Copy the marker onto the same line as the exact signature. State the holding only from `text`; " +
      "for a verbatim quotation call verify_case_quote with the exact sentence from `text`."
  });
}

function isVerifiedRecord(
  record: VerificationRecord | undefined
): record is VerificationRecord & {
  status: "VERIFIED";
} {
  return record?.status === "VERIFIED";
}

function kind(value: unknown): VerificationKind | null {
  return value === "statute" || value === "journal"
    ? value
    : null;
}

// The amendments after the consolidated text by name and date, so the model can cite them
// (a count told it nothing): entered into force, or still pending with the date.
function amendmentList(freshness: TemporalFreshnessResult): Array<Record<string, string>> {
  const decisions = new Map((freshness.amendmentApplicability ?? []).map((decision) => [decision.eli, decision]));
  return freshness.amendmentsAfter.slice(0, 12).map((amendment) => {
    const decision = decisions.get(amendment.eli);
    return {
      eli: amendment.eli,
      dzU: amendment.displayAddress,
      ...(decision?.effectiveFrom ?? amendment.relationDate ? { from: (decision?.effectiveFrom ?? amendment.relationDate)! } : {}),
      status:
        decision?.status === "FUTURE" || freshness.notYetForArticle?.includes(amendment.eli)
          ? "OCZEKUJE"
          : decision?.status === "EFFECTIVE"
            ? "WESZLA_W_ZYCIE"
            : "DATA_NIEUSTALONA",
      ...(decision?.stages?.length ? { stages: decision.stages.map((stage) => `${stage.date}: ${stage.units}`.slice(0, 200)).join("; ") } : {})
    };
  });
}

// The amendments' own points for the article, with the Dz.U. address the model cites.
function articleChangeList(freshness: TemporalFreshnessResult): Array<Record<string, string>> {
  const addresses = new Map(freshness.amendmentsAfter.map((amendment) => [amendment.eli, amendment.displayAddress]));
  return (freshness.articleChanges ?? []).slice(0, 8).map((change) => ({
    eli: change.eli,
    ...(addresses.get(change.eli) ? { dzU: addresses.get(change.eli)! } : {}),
    ...(change.from ? { from: change.from } : {}),
    kind: change.kind === "REPEALED" ? "UCHYLENIE" : change.kind === "REPLACED" ? "NOWE_BRZMIENIE" : "ZMIANA_JEDNOSTEK",
    instruction: change.instruction.slice(0, 2_000)
  }));
}

function publicToolResult(
  record: {
    claim: string;
    status: "VERIFIED" | "UNVERIFIED";
    sourceUrl?: string;
    sourceAnchorUrl?: string;
    fetchedAt: string;
    temporalMode?: "CURRENT" | "HISTORICAL";
    asOf?: string;
    sourceFormat?: "TEXT" | "PDF";
    evidence?: string;
    pendingWording?: Array<{ from: string | null; text: string }>;
  },
  act: LegalActDescriptor,
  freshness?: TemporalFreshnessResult
): string {
  const marker =
    record.status === "VERIFIED"
      ? verificationMarker({
          ...record,
          sourceUrl:
            record.sourceUrl ?? "official-source"
        })
      : "⚠️ [NIEWERYFIKOWANE]";

  return JSON.stringify({
    claim: record.claim,
    status: record.status,
    act: {
      id: act.id,
      title: act.title,
      eli: act.eli,
      baseEli: act.baseEli,
      sourceKind: act.sourceKind,
      registryAsOf: act.registryAsOf
    },
    freshness: freshness
      ? {
          status: freshness.status,
          mode: freshness.mode,
          checkedAt: freshness.checkedAt,
          requestedAsOf: freshness.requestedAsOf ?? null,
          currentEli: freshness.currentEli ?? null,
          amendmentsAfter: freshness.amendmentsAfter.length,
          amendments: amendmentList(freshness),
          ...(freshness.pendingWordingAmendments?.length ? { pendingWordingAmendments: freshness.pendingWordingAmendments } : {}),
          ...(freshness.articleChanges?.length ? { articleChanges: articleChangeList(freshness) } : {}),
          ...(freshness.unitUnchangedBy?.length ? { unitUnchangedBy: freshness.unitUnchangedBy } : {}),
          ...(freshness.transitionalProvisions?.length ? { transitionalProvisions: freshness.transitionalProvisions } : {})
        }
      : null,
    ...(freshness?.articleChanges?.length && record.status === "VERIFIED"
      ? {
          amendmentInstruction: freshness.unitUnchangedBy?.length
            ? "Amendments in force after the consolidated text change this article, but none of their points reaches the unit the claim names (freshness.unitUnchangedBy; read from their own text). That unit reads as the consolidated text gives it: quote it from there, and say that the amendments named change other units of the article. Apply their transitionalProvisions only where they name this unit."
            : (record.evidence ?? "").includes("[Zmiany artykułu wprowadzone po tekście jednolitym")
            ? "The consolidated text predates amendments in force that change this article (freshness.articleChanges, from the amending acts' own text). The evidence is the consolidated wording followed by the amending points, which the application could not apply word for word: the article now reads as those points say. Quote a changed unit only from the point's quoted new wording, never the consolidated wording of that unit. Cite the provision 'w brzmieniu nadanym ustawą z … (Dz.U. … poz. …)' naming that amendment, and apply its transitionalProvisions to matters begun before the change."
            : "The consolidated text predates amendments in force that change this article (freshness.articleChanges, from the amending acts' own text). The evidence is the wording after them. Cite the provision 'w brzmieniu nadanym ustawą z … (Dz.U. … poz. …)' naming that amendment, quote only the amended wording, and apply its transitionalProvisions to matters begun before the change."
        }
      : {}),
    sourceUrl: record.sourceUrl ?? null,
    sourceLink: verificationSourceLink(record) ?? null,
    sourceFormat: record.sourceFormat ?? null,
    evidence: record.evidence ?? null,
    ...(record.pendingWording?.length
      ? {
          // Printed in the consolidated text, not yet in force: told to the user with its date.
          pendingWording: record.pendingWording.map((item) => ({ from: item.from, text: item.text.slice(0, 1_500) })),
          pendingInstruction:
            "The evidence is the wording in force today. pendingWording enters into force later: when it matters (deadlines, contracts, a later event), state its date and new wording separately; never present it as in force."
        }
      : {}),
    fetchedAt: record.fetchedAt,
    marker,
    instruction:
      record.status === "VERIFIED"
        ? "Copy the marker verbatim onto the same line as this exact legal reference, at every mention." + " When the user asks for the wording of a statute provision, use the returned evidence as the official provision text and do not reconstruct it from model memory."
        : "Do not present this reference as verified; if it must be mentioned, use the unverified marker."
  });
}

// Status źródła (✅/⚠️) to wynik sprawdzenia brzmienia w źródle; ocena, czy przepis
// ma zastosowanie do faktów, jest osobną informacją i nie zmienia znacznika.
export const STATUS_CONSISTENCY_INSTRUCTION =
  "The marker states only whether the provision text was verified at the official source (the link points to the provision itself where possible). It never expresses whether the provision applies to the facts: write that separately (e.g. 'Ocena zastosowania: ...') and never replace or add ⚠️ [NIEWERYFIKOWANE] because the application is uncertain. A provision keeps ONE status from the start to the end of the answer, summaries and tables included: repeat the same ✅ [VER: ...] marker wherever it is mentioned again.";

// Every article names its act (test 2026-12-04: of the provisions without the right act after the
// application's own resolution, about 39 of 47 were a bare article, "Art. 1" meaning the act of the
// sentence before, or an act given by its date alone). No Dz.U. address from memory: in test 500 only
// 48% of the addresses models wrote were the text actually read; the application adds the address of
// the text it read (addVerifiedJournalAddresses).
export const ACT_NAMING_INSTRUCTION =
  "- Name the act right after EVERY article you cite, in every sentence, table cell and list item: its abbreviation (KC, KPC, KPK, KK, KP, KPA, KSH, KRO) or the act map's abbreviation (e.g. OchrLok, PrBud), or its title in words (\"art. 8 ust. 1 Prawa o adwokaturze\"). Never a bare \"art. 2\", never an act given only by its date (\"ustawy z dnia 26 maja 1982 r.\" needs its title), never \"ustawy zmieniającej\" without naming it; \"tej ustawy\" only in the same sentence right after the act was named. In an enumeration of one act's articles name the act once, after the last one (\"art. 6, 6a i 8a OchrLok\"). Do not write a Dz.U. year/position from memory: the application adds the address of the text it read.";

export const LEGAL_VERIFICATION_SYSTEM_APPENDIX = [
  "RUNTIME LEGAL-SOURCE VERIFICATION:",
  "- Before emitting any statutory citation (art. or Dz.U.), call verify_legal_reference.",
  SUPERSCRIPT_RULE,
  "- Plan the provisions first, then verify them all in one response: one verify_legal_reference call per act with all its provisions in claims, the calls for different acts issued together (parallel tool use), with search_case_files in the same response when the files are needed. Each extra round resends the whole context.",
  "- Pass only claim + kind + legal act identity/alias. Never invent or supply an official-source URL.",  "- The runtime resolves the canonical official source and checks temporal freshness before reading the citation.",
  "- For current law omit asOf. A citation is verified only when the freshness check is CURRENT and the verification tool returns status=VERIFIED.",
  "- If the user explicitly asks for a past legal state, or the matter turns on an event in the past (PRAWO-HARDGATE KROK 4: the wording in force on the event date), pass asOf=YYYY-MM-DD for the provisions that decide it: chosen per provision (each event its own date), never for provisions that govern the step being taken now (procedure, form, time limits of the document being written), which are checked in their current wording unless the jurisdiction's transitional provisions say otherwise. The application also re-checks provisions verified in their current wording on event dates found in the question and reports a different wording in the mandatory-path register. Historical verification is allowed only when ELI proves the act was in force on that date and the selected historical consolidated text covers that date without intervening amendments.",
  "- Amendments, vacatio legis, staged entry into force: freshness.amendments lists the amending acts after the consolidated text (Dz.U., date, WESZLA_W_ZYCIE / OCZEKUJE / DATA_NIEUSTALONA, staged dates); cite them by Dz.U. and date, never as a bare count. The evidence is the wording in force on the checked date (chosen by the consolidated text's footnotes); pendingWording is a wording printed for later: state its entry date and do not present it as in force. transitionalProvisions are the amending act's own transitional rules (matters begun before the change): apply them from that text, not from memory.",
  "- EU law (a regulation or directive: RODO/GDPR, AI Act, DSA, DMA, NIS2, DORA, a number such as 'rozporządzenie (UE) 2016/679' or 'dyrektywa 2008/48/WE', or a CELEX) goes to verify_legal_reference too, act = the EU act: the article comes from Cellar/EUR-Lex in its consolidated version applicable today, with the act's in-force status; applicationRule = the act's staged application (say from which date the article applies). eurlex_lookup gives metadata only, never article text.",
  "- For VERIFIED results, copy the returned marker verbatim onto the SAME LINE as the exact citation.",
  ...(process.env.LEX_ACT_NAMING_RULE === "0" ? [] : [ACT_NAMING_INSTRUCTION]),
  "- " + STATUS_CONSISTENCY_INSTRUCTION,
  "- Every act, KC/KPC/KPK/KK included, is verified at the source (Sejm ELI: current consolidated text and amendments after it); an act outside the DR act maps is found by its Dz.U. reference or an unambiguous title and then added to the local copy. The local official ELI copy (RAG) answers when ELI has confirmed that it holds the current consolidated text with no amendment pending, and when ELI itself fails; in the second case the result carries sourceNotice.eliUnavailable and you must say so explicitly next to the reference. Local models (Bielik, Mistral) check the local copy first. The act may be named by its full or inflected title, Dz.U. reference or ELI; what decides is whether the provision exists in the consolidated text and whether your optional quote matches it.",
  "- Source canon E-1…E-5 (JUR:hierarchia-zrodel): RZĄD 1 (Sejm ELI) first. Only when verify_legal_reference returns `substitute` (BRAK-AKTU in RZĄD 1), pass substituteSourceUrls: E-3 one RZĄD 2A source (LEX/Legalis, official databases) -> ✅ [VER]; E-4 two independent RZĄD 2B portals with the t.j. number -> at most 🟨 [KOTWICA-URZĘDOWA] + 📚 [TREŚĆ: …]; otherwise ⚠️ [NIEWERYFIKOWANE]. RZĄD 3 is auxiliary only. The status hierarchy is closed (✅ > 🟨 > ⚠️ > ⬛): never create another label. Copy the returned marker verbatim and state that RZĄD 1 was unavailable (K-4).",
  "- Never invent a verification marker, source URL, or tool result.",
  "- For UNVERIFIED/DENIED results, do not represent the citation as verified.",
  "- For case-law discovery, call search_case_law. Search SAOS and CBOSA as separate sources when both are relevant.",
  "- Case-law discovery policy: (a) signature known -> look it up by repertory in the official registry (verify_case_reference / CBOSA / court portal); no web search, no SAOS. " +
    "(b) Topic search for recent rulings (SN after 2016, TK after 2015, KIO after 2018, or rulings of the last 2-3 years) -> web_search (when available) with an abstract legal phrase, never case data, to find signatures in secondary sources, in parallel with the official full-text search (search_case_law source=SN / source=CBOSA) using the topic in its legal terms and the provision (e.g. 'zorganizowana grupa przestępcza', 'art. 258 k.k.'), then a second phrasing if the first gives nothing usable. SAOS does not hold these rulings. " +
    "(c) Older rulings or common courts -> search_case_law source=SAOS plus web_search; SAOS also serves as a citator. " +
    "(d) Every topic search covers the courts that decide such cases, not only the top court: in labour, civil, family and commercial matters search the common courts (the court portal, federated source sp, and search_case_law source=SAOS, courtType=COMMON) alongside SN; the appellate courts' lines are leads with full text. A source that refuses (captcha, HTTP 403, timeout) never ends the search: go on with the next source and say which one failed. " +
    "Secondary sources (web pages, commentaries, news) give only the signature: the thesis and any quote come only from the verified official text. Every signature found on the web or in SAOS is checked with verify_case_reference before it is cited; a web snippet is never a source.",
  "- Form of the decision: when the user asks for a judgment (wyrok), pass form=wyrok (SN) or judgmentType=SENTENCE (SAOS) and never present a postanowienie or uchwała as a wyrok; if only another form exists, say so plainly.",
  "- search_case_law returns candidates only and never creates a VERIFIED ledger record. Never cite a discovered signature as verified without the applicable verification step.",
  "- NSA/WSA (CBOSA) material is a dated SNAPSHOT: present it as a snapshot and never promote it to VERIFIED. A CBOSA search with no hits is OUT_OF_SCOPE, never evidence that no judgment exists.",
  "- SAOS is a discovery source; CBOSA discovery is direct NSA/WSA retrieval but remains DISCOVERY until the candidate is verified under the case-law rules.",
  "- Before citing a tax interpretation (KIS/MF signature, e.g. 0114-KDIP1-2.4012.345.2024.1.RD), call verify_interpretation and copy the returned marker onto the SAME LINE as the signature. Say whether it is an interpretation of an authority (not binding on a court, 📋) or a court ruling (⚖️); an interpretation EUREKA does not list as current is never presented as the authority's current position. Without VERIFIED: ⚠️ [NIEWERYFIKOWANE] or omit the signature.",
  "- Before emitting a case signature (sygn.), call verify_case_reference.",
  "- The first supported courtFamily is SN. Pass claim + signature + courtFamily; pass card_url only when the user gave a card link or ID. Never invent an sn.pl URL.",
  "- SN source = the decision's card (https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ID) returned by verify_case_reference: cite it, never a PDF/text address. A blob: link is a temporary copy in one browser tab; the old /sites/orzecznictwo/Orzeczenia… PDF directory no longer serves decisions. Neither proves anything; no hit there is not evidence that a decision is unpublished.",
  "- Look a signature up where its court publishes: SN repertories (CSK, CSKP, CZP, KK, UK…) → verify_case_reference; NSA/WSA (OSK, FSK, GSK, SA/xx) → CBOSA; KIO → kio; common courts (C, Ca, ACa, K, AKa, P, U…) → orzeczenia.ms.gov.pl (court portal; SAOS as fallback); TK (K, P, SK, U) → ipo.trybunal.gov.pl. Never search an SN signature in CBOSA. A misrouted call returns SIGNATURE_OF_OTHER_COURT with the right tool.",
  "- Decisions of disciplinary courts (bars of attorneys and legal advisers, WSD, medical courts NIL), of URE, RPO, UODO, UKE and KRRiT, KNF penalty lists and positions, RIO resolutions, Rzecznik Finansowy positions, ZUS written interpretations, tax interpretations (EUREKA) and Sejm prints: search_case_law source=BAZA (optionally bases=[...]); read the full text with read_case_law_text. No hit there means the database does not hold it, not that the decision does not exist.",
  "- With the case-law library enabled, search_case_law_library finds decisions downloaded earlier (by signature, court or phrase); cite their card.",
  "- SAOS is an academic aggregator (lowest rank, coverage: common courts current, SN only to 2016, TK to 2015, KIO to 2018, no NSA/WSA): to confirm a ruling use the court's official source first; SAOS only when the official server fails, or as the permanent link when the official portal gives none (SN has its card, so not for SN).",
  "- VERIFIED case output confirms exact official signature/metadata and full-text identity. It does not authorize an invented thesis or quote.",
  "- Before citing a ruling as current law (a proposition of law, not a fact of the case), call check_case_law_currency with its date and the provisions it applied when the ruling is older than 2 years or the provision was amended after it. Report SUBSTANTIVE and REPEALED next to the ruling, never silently: a ruling on a provision whose content changed does not state the law in force, unless the matter is governed by the former wording (intertemporal rules).",
  "- For a verbatim quotation attributed to SN, call verify_case_quote. Copy the exact quote plus both returned markers onto the SAME LINE as the exact case citation.",
  "- For a paraphrased proposition attributed to SN, call verify_case_proposition with the exact proposition plus an exact supporting quotation.",
  "- verify_case_proposition returns SUPPORTED, never VERIFIED. SUPPORTED means the proposition is transparently linked to official evidence; semantic entailment is not independently decided by the runtime.",
  "- For SUPPORTED propositions, keep the exact proposition and supportQuote unchanged and put them with the case citation, case marker, CASE-QUOTE marker and CASE-SUPPORT marker on the SAME LINE."
].join("\n");

// search_case_law source=SN: tool fields → the sn.pl search form fields.
function snSearchFilters(input: Record<string, unknown>): Record<string, string> {
  const text = (value: unknown, max = 200) => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : "");
  const date = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : "");
  const on = date(input.dateOn);
  const fields: Record<string, string> = {
    sygnatura: text(input.signature, 40),
    forma_orzeczenia: SN_FORMS.includes(text(input.form)) ? text(input.form) : "",
    data_wydania_od: on || date(input.dateFrom),
    data_wydania_do: on || date(input.dateTo),
    izba: SN_CHAMBERS.includes(text(input.chamber)) ? text(input.chamber) : "",
    sklad_sedziowski: text(input.panel, 60),
    sedzia_w_skladzie: text(input.judge, 80),
    przewodniczacy: text(input.presiding, 80),
    sprawozdawca: text(input.rapporteur, 80),
    autor_uzasadnienia: text(input.reasonsAuthor, 80)
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
}

// search_case_law source=BAZA: the filters of the local database, applied in its query.
function localSearchFilters(input: Record<string, unknown>): { from?: string; to?: string; kind?: string; exclude?: string[]; newest?: boolean; offset?: number; tax?: Tax } {
  const date = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim()) ? value.trim() : "");
  const on = date(input.dateOn);
  const from = on || date(input.dateFrom);
  const to = on || date(input.dateTo);
  const kind = typeof input.kind === "string" && input.kind.trim().length >= 3 ? input.kind.trim().slice(0, 60) : "";
  const exclude = Array.isArray(input.excludeWords) ? input.excludeWords.map(String).map((word) => word.trim()).filter((word) => word.length >= 2 && word.length <= 40).slice(0, 10) : [];
  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(kind ? { kind } : {}),
    ...(exclude.length ? { exclude } : {}),
    ...(input.sort === "newest" ? { newest: true } : {}),
    ...(typeof input.offset === "number" && Number.isFinite(input.offset) && input.offset > 0 ? { offset: Math.min(5_000, Math.floor(input.offset)) } : {}),
    ...(typeof input.tax === "string" && (TAX_CODES as readonly string[]).includes(input.tax) ? { tax: input.tax as Tax } : {})
  };
}

// search_case_law source=SAOS: court type and form of the decision.
function saosSearchFilters(input: Record<string, unknown>): { courtType?: string; judgmentType?: string } {
  const courtType = typeof input.courtType === "string" && SAOS_COURT_TYPES.includes(input.courtType) ? input.courtType : undefined;
  const judgmentType = typeof input.judgmentType === "string" && SAOS_JUDGMENT_TYPES.includes(input.judgmentType) ? input.judgmentType : undefined;
  return { ...(courtType ? { courtType } : {}), ...(judgmentType ? { judgmentType } : {}) };
}

export function searchCaseLawLibraryForTest(input: Record<string, unknown>): string {
  return searchCaseLawLibrary(input);
}

function searchCaseLawLibrary(input: Record<string, unknown>, byMeaning: readonly string[] = []): string {
  const repository = caseLawRepository();
  const query = typeof input.query === "string" ? input.query.trim().slice(0, 200) : "";
  const limit = typeof input.limit === "number" ? Math.min(10, Math.max(1, Math.trunc(input.limit))) : 5;
  // The server's database of official sources (case-law-sync.ts) is searched with the library:
  // it is local too, so it answers offline as well.
  const database = sharedCaseLawDatabase();
  const stored = database && query.length >= 2
    ? (byMeaning.length ? database.searchHybrid(query, limit * 3, byMeaning) : database.search(query, limit * 3)).filter((card) => card.source !== "SAOS" && card.url).slice(0, limit).map((card) => ({
        cardUrl: card.url!, database: card.source, court: card.court, signature: card.signatures[0] ?? "", date: card.date, form: card.kind,
        ...(card.match === "by_meaning" ? { match: "BY_MEANING" } : {}),
        ...(card.origin ? { origin: "COPY" } : {})
      }))
    : [];
  if (!repository?.libraryEnabled()) {
    if (stored.length) {
      return JSON.stringify({ status: "FOUND", query, entries: stored, instruction: `Decisions from the server's database of official sources; the card (cardUrl) is the source to cite; read the text with read_case_law_text (signature). Verify before citing as VERIFIED.${stored.some((entry) => entry.match) ? ` ${BY_MEANING_NOTE}` : ""}${stored.some((entry) => entry.origin) ? ` ${COPY_NOTE}` : ""}` });
    }
    return JSON.stringify({ status: "DISABLED", instruction: "The case-law library is off (Settings). Use search_case_law or verify_case_reference." });
  }
  if (query.length < 2) return JSON.stringify({ status: "INVALID_QUERY" });
  const library = repository.catalog(query, limit).map(({ sha256: _sha, ...entry }) => entry);
  const seen = new Set(library.map((entry) => entry.cardUrl));
  const entries = [...library, ...stored.filter((entry) => !seen.has(entry.cardUrl))].slice(0, limit * 2);
  return JSON.stringify({
    status: entries.length ? "FOUND" : "NOT_FOUND",
    query,
    entries,
    instruction: `Local copies of official decisions (library and the server's database); the card (cardUrl) is the source to cite; text of a database entry: read_case_law_text (signature). Verify before citing as VERIFIED.${entries.some((entry) => "match" in entry) ? ` ${BY_MEANING_NOTE}` : ""}${entries.some((entry) => "origin" in entry) ? ` ${COPY_NOTE}` : ""}`
  });
}

// Copies of SN decisions downloaded from sn.pl in this run of the application (the case-law
// library keeps them across runs only when it is on, Settings; off by default).
type StoredSnCopy = { signature: string; cardUrl: string; fetchedAt: string; text: string; date?: string; form?: string };
const SN_COPIES = new Map<string, StoredSnCopy>();
const snKey = (signature: string): string => signature.normalize("NFKC").replace(/\./g, "").replace(/\s+/g, " ").trim().toLocaleUpperCase("pl");

export function rememberSupremeCourtCopy(copy: StoredSnCopy): void {
  if (copy.cardUrl && copy.text) SN_COPIES.set(snKey(copy.signature), copy);
}

/** The copy of an SN decision the application downloaded from sn.pl before: this run first, then the library. */
export function storedSupremeCourtCopy(signature: string): StoredSnCopy | null {
  const inMemory = SN_COPIES.get(snKey(signature));
  if (inMemory) return inMemory;
  const repository = caseLawRepository();
  if (!repository?.libraryEnabled()) return null;
  for (const entry of repository.catalog(signature, 5)) {
    if (entry.court !== "SN" || !entry.signature || snKey(entry.signature) !== snKey(signature)) continue;
    const stored = repository.get(entry.cardUrl);
    if (stored?.text) return { signature: entry.signature, cardUrl: entry.cardUrl, fetchedAt: stored.fetchedAt, text: stored.text, ...(stored.date ? { date: stored.date } : {}), ...(stored.form ? { form: stored.form } : {}) };
  }
  return null;
}

// sn.pl (Imperva) stopped the request until a person passes its check: the chat shows
// the user the sn.pl verification window and repeats the question afterwards.
export function snVerificationNeeded(reason: string | undefined): boolean {
  return /^SN_[A-Z_]*(?:HTTP_403|BOT_PROTECTION)$/.test(reason ?? "");
}
const SN_VERIFICATION_INSTRUCTION =
  "SN_WERYFIKACJA_WYMAGANA: sn.pl requires a person to pass its check (captcha). The application shows the user the sn.pl verification window and repeats the question once it is passed. " +
  "Say so in one sentence; never say SN has no such decision and never conclude that the ruling does not exist. " +
  "Meanwhile use web_search (abstract legal phrase, never case data) for leads to signatures in secondary sources; search source=SAOS only for SN rulings issued before 2017 (SAOS holds SN decisions only up to 2016). " +
  "Do not stop at SN: search the common courts in SAOS too (source=SAOS, courtType=COMMON; appellate and regional courts, current, full text), the same topic in its legal terms and the provision; a common court's ruling is cited as such (court, date, signature), never as SN. " +
  "Mark every such hit as an unverified candidate; the thesis and quotes come only from the verified sn.pl text.";

const COUNTED_BY_APP = "obliczenie aplikacji";

export class LegalVerificationToolRuntime {
  // Pobieranie źródła zastępczego (testy podstawiają własne).
  substituteFetcher: typeof fetch | null = null;

  private readonly broker: ToolBroker;
  private readonly resolverAudit: ToolAuditEvent[] = [];

  constructor(
    private readonly ledger: VerificationLedger,
    private readonly verifier =
      new OfficialLegalSourceVerifier(),
    private readonly resolver =
      new DeterministicLegalActResolver(),
    private readonly freshnessChecker:
      TemporalSourceFreshnessChecker | null = null,
    private readonly caseVerifier =
      new SupremeCourtCaseVerifier(),
    private readonly caseLawSearch =
      new CaseLawSearchService(),
    private readonly coreLaw:
      CoreLawVerificationIndex | null = null,
    private readonly eliFetch: (
      url: string,
      init?: RequestInit
    ) => Promise<Response> =
      globalThis.fetch.bind(globalThis),
    // Każdy akt zweryfikowany w źródle: brak w lokalnej kopii -> dołączany do kopii
    // i RAG; starszy t.j. w kopii niż w ELI -> pobranie nowego (adopt nic nie robi,
    // gdy kopia jest zgodna).
    private readonly adoptAct:
      | ((act: LegalActDescriptor) => void)
      | null = null,
    // Model lokalny (Bielik, Mistral): lokalna kopia ELI (RAG) pierwsza.
    private readonly localModel = false,
    // Tryb offline modelu lokalnego: tylko lokalna kopia ELI i biblioteka orzeczeń na dysku;
    // żadnego zapytania do ELI, EUR-Lex, SN, SAOS, CBOSA ani EUREKA.
    private readonly offline = false
  ) {
    this.broker = new ToolBroker(
      new ToolPolicy({
        allowNetwork: true,
        allowedNetworkHosts: [
          ...OFFICIAL_LEGAL_SOURCE_HOSTS,
          ...CASE_LAW_SEARCH_HOSTS
        ]
      })
    );

    this.broker.register({
      name: CASE_SEARCH_TOOL_NAME,
      capability: "network",
      execute: async (input) => {
        const query =
          typeof input.query === "string"
            ? input.query.trim()
            : "";
        const source =
          typeof input.source === "string"
            ? input.source.trim()
            : "";
        const limit =
          typeof input.limit === "number"
            ? input.limit
            : undefined;

        const sn =
          source === "SN" && input.sn && typeof input.sn === "object" ? (input.sn as Record<string, string>) : {};
        if (
          (!query && !(source === "SN" && Object.keys(sn).length)) ||
          (
            source !== "SAOS" &&
            source !== "CBOSA" &&
            source !== "SN" &&
            source !== "BAZA"
          )
        ) {
          throw new Error(
            "INVALID_CASE_SEARCH_INPUT"
          );
        }

        // A signature of another court: where to look instead of a misleading "no hits".
        const misrouted = misroutedSignature(source, [query, sn.sygnatura ?? ""].join(" "));
        if (misrouted) {
          return JSON.stringify({ source, query, candidates: [], ...misrouted, verificationStatus: "DISCOVERY_ONLY" });
        }

        const result =
          await this.caseLawSearch.search({
            query,
            ...(Object.keys(sn).length ? { sn } : {}),
            ...(source === "SAOS" ? { saos: saosSearchFilters(input) } : {}),
            ...(source === "BAZA" && Array.isArray(input.bases) ? { bases: input.bases.map(String) } : {}),
            ...(source === "BAZA" && input.local && typeof input.local === "object" ? { local: input.local as NonNullable<CaseLawSearchRequest["local"]> } : {}),
            source:
              source as CaseLawSearchSource,
            ...(limit !== undefined
              ? { limit }
              : {})
          });

        return JSON.stringify({
          ...result,
          verificationStatus:
            "DISCOVERY_ONLY",
          instruction:
            snVerificationNeeded(result.reason)
              ? SN_VERIFICATION_INSTRUCTION
              : "Do not cite a candidate as verified. Run the applicable case verification workflow first."
        });
      }
    });

    this.broker.register({
      name: CASE_PROPOSITION_TOOL_NAME,
      capability: "network",
      execute: async (input) => {
        const caseClaim =
          typeof input.caseClaim === "string"
            ? input.caseClaim.trim()
            : "";
        const signature =
          typeof input.signature === "string"
            ? input.signature.trim()
            : "";
        const proposition =
          typeof input.proposition === "string"
            ? input.proposition.trim()
            : "";
        const supportQuote =
          typeof input.supportQuote === "string"
            ? input.supportQuote.trim()
            : "";
        const toolCallId =
          typeof input.toolCallId === "string"
            ? input.toolCallId
            : "";

        if (
          !caseClaim ||
          !signature ||
          !proposition ||
          !supportQuote ||
          !toolCallId
        ) {
          throw new Error(
            "INVALID_CASE_PROPOSITION_INPUT"
          );
        }

        const quoteResult =
          await this.caseVerifier
            .verifyExactQuote({
              caseClaim,
              signature,
              quote:
                supportQuote,
              toolCallId
            });

        const caseRecord =
          quoteResult.caseResult.record;
        const quoteRecord =
          quoteResult.quoteRecord;

        if (
          quoteResult.status !== "VERIFIED" ||
          !quoteResult.evidenceHash ||
          !isVerifiedRecord(caseRecord) ||
          !isVerifiedRecord(quoteRecord)
        ) {
          return JSON.stringify({
            status:
              "UNVERIFIED",
            error:
              quoteResult.reason ?? null,
            normalizedSignature:
              quoteResult.normalizedSignature
          });
        }

        const evidenceHash =
          propositionEvidenceHash(
            quoteResult.normalizedSignature,
            proposition,
            supportQuote
          );

        const supportSource =
          quoteRecord.sourceUrl ??
          caseRecord.sourceUrl;

        if (!supportSource) {
          throw new Error(
            "CASE_PROPOSITION_SOURCE_MISSING"
          );
        }

        const supportRecord:
          VerificationRecord = {
            claim: proposition,
            kind: "case",
            status: "SUPPORTED",
            sourceUrl:
              supportSource,
            ...(quoteRecord.sourceTier
              ? {
                  sourceTier:
                    quoteRecord.sourceTier
                }
              : {}),
            fetchedAt:
              quoteRecord.fetchedAt,
            toolCallId,
            verificationMethod:
              "web_fetch",
            sourceFormat: "TEXT",
            caseScope:
              "PROPOSITION_SUPPORT",
            caseSignature:
              quoteResult.normalizedSignature,
            evidenceHash,
            supportQuoteHash:
              quoteResult.evidenceHash,
            supportQuote,
            evidence:
              "Evidence-linked proposition; semantic entailment not independently verified."
          };

        this.ledger.add(
          caseRecord
        );
        this.ledger.add(
          quoteRecord
        );
        this.ledger.add(
          supportRecord
        );

        return publicCasePropositionToolResult(
          caseRecord,
          quoteRecord,
          supportRecord
        );
      }
    });

    this.broker.register({
      name: CASE_QUOTE_TOOL_NAME,
      capability: "network",
      execute: async (input) => {
        const caseClaim =
          typeof input.caseClaim === "string"
            ? input.caseClaim.trim()
            : "";
        const signature =
          typeof input.signature === "string"
            ? input.signature.trim()
            : "";
        const quote =
          typeof input.quote === "string"
            ? input.quote.trim()
            : "";
        const toolCallId =
          typeof input.toolCallId === "string"
            ? input.toolCallId
            : "";

        if (
          !caseClaim ||
          !signature ||
          !quote ||
          !toolCallId
        ) {
          throw new Error(
            "INVALID_CASE_QUOTE_INPUT"
          );
        }

        const result =
          await this.caseVerifier
            .verifyExactQuote({
              caseClaim,
              signature,
              quote,
              toolCallId
            });

        const caseRecord =
          result.caseResult.record;
        const quoteRecord =
          result.quoteRecord;

        if (
          result.status !== "VERIFIED" ||
          !result.evidenceHash ||
          !isVerifiedRecord(caseRecord) ||
          !isVerifiedRecord(quoteRecord)
        ) {
          return JSON.stringify({
            status: result.status,
            error:
              result.reason ?? null,
            normalizedSignature:
              result.normalizedSignature
          });
        }

        this.ledger.add(
          caseRecord
        );
        this.ledger.add(
          quoteRecord
        );

        return publicCaseQuoteToolResult(
          caseRecord,
          quoteRecord,
          result.evidenceHash
        );
      }
    });

    this.broker.register({
      name: CASE_TOOL_NAME,
      capability: "network",
      execute: async (input) => {
        const claim =
          typeof input.claim === "string"
            ? input.claim.trim()
            : "";
        let signature =
          typeof input.signature === "string"
            ? input.signature.trim()
            : "";
        const toolCallId =
          typeof input.toolCallId === "string"
            ? input.toolCallId
            : "";
        let cardUrl =
          typeof input.card_url === "string" && input.card_url.trim() ? input.card_url.trim() : undefined;

        if (!claim || (!signature && !cardUrl) || !toolCallId) {
          throw new Error(
            "INVALID_CASE_VERIFICATION_INPUT"
          );
        }

        // Links that are not sources: a blob: address lives in one browser tab;
        // the old sn.pl PDF directory no longer serves decisions (its name keeps the signature).
        const linkProblem = cardUrl ? caseLinkProblem(cardUrl) : null;
        if (linkProblem) {
          cardUrl = undefined;
          if (!signature && linkProblem.signature) signature = linkProblem.signature;
          if (!signature) {
            return JSON.stringify({
              status: "OUT_OF_SCOPE",
              reason: linkProblem.kind === "BLOB" ? "TEMPORARY_BLOB_LINK" : "SN_LEGACY_PDF_LINK",
              instruction:
                linkProblem.kind === "BLOB"
                  ? "A blob: link is a copy in the user's browser tab that no one else can open. Pass the signature from the conversation (the decision is then taken from sn.pl), or ask the user for the signature, the card link (https://www.sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=ID) or the saved PDF; never cite a blob: link."
                  : "The old sn.pl PDF directory is not a source. Ask for the signature or the card link; never cite this address."
            });
          }
        }
        // A card without a signature: the signature is read from the card's official text.
        if (!signature && cardUrl) {
          const fromCard = await this.caseVerifier.signatureFromCard(cardUrl).catch(() => null);
          if (!fromCard) {
            return JSON.stringify({
              status: "OUT_OF_SCOPE",
              reason: "SN_CARD_UNREADABLE",
              instruction: "The card did not return a readable SN decision. Ask for the signature; do not cite the card as verified."
            });
          }
          signature = fromCard.signature;
          cardUrl = fromCard.cardUrl;
        }
        const otherCourt = signatureRedirect(signature);
        if (otherCourt && otherCourt.court !== "Sąd Najwyższy") {
          return JSON.stringify({
            status: "OUT_OF_SCOPE",
            reason: "SIGNATURE_OF_OTHER_COURT",
            signature,
            ...otherCourt,
            instruction: `${signature} is not an SN signature. Use ${otherCourt.useInstead}.`
          });
        }

        const result =
          await this.caseVerifier.verify({
            claim,
            signature,
            toolCallId,
            ...(cardUrl ? { cardUrl } : {})
          });

        if (
          result.status !== "FOUND" ||
          !isVerifiedRecord(result.record) ||
          !result.judgment
        ) {
          // sn.pl asks for its human check again: the copy downloaded from sn.pl earlier (this run
          // of the application, or the case-law library) is the same official text (user, 2026-11-12:
          // "aplikacja powinna korzystać z bloba zapisanej kopii orzeczenia z SN").
          const stored = snVerificationNeeded(result.reason) ? storedSupremeCourtCopy(result.normalizedSignature ?? signature) : null;
          if (stored) {
            const record: VerificationRecord = {
              claim,
              kind: "case",
              status: "VERIFIED",
              sourceUrl: stored.cardUrl,
              sourceTier: "R1",
              fetchedAt: stored.fetchedAt,
              toolCallId,
              verificationMethod: "web_fetch",
              sourceFormat: "TEXT",
              caseScope: "FULL_TEXT",
              caseSignature: stored.signature,
              evidence: ["Sąd Najwyższy", stored.signature, stored.date, stored.form, "kopia z sn.pl zapisana w aplikacji"].filter(Boolean).join(" · ")
            };
            this.ledger.add(record);
            return publicCaseToolResult(record, { signature: stored.signature, ...(stored.date ? { date: stored.date } : {}), ...(stored.form ? { form: stored.form } : {}), contentScope: "FULL_TEXT", normalizedFullText: stored.text });
          }
          // Without that check SAOS still holds the text of SN rulings up to 2016: a reviewer named
          // III CZP 63/12, got "not confirmed" and the argument never reached the letter.
          const copy = snVerificationNeeded(result.reason) ? await this.saosCopy(result.normalizedSignature ?? signature) : null;
          if (copy) {
            holdCaseLawText(copy.signature, "SAOS", copy.text);
            const { text, truncated, chars } = caseTextExcerpt(copy.text, []);
            return JSON.stringify({
              status: "OUT_OF_SCOPE",
              error: result.reason,
              normalizedSignature: copy.signature,
              saosCopy: { url: copy.url, court: copy.court, date: copy.date, text, truncated, chars },
              marker: "⚠️ [NIEWERYFIKOWANE]",
              instruction:
                "SN_WERYFIKACJA_WYMAGANA: sn.pl requires a person to pass its check, so this is not ✅. The ruling exists and its text was read from SAOS (academic aggregator): judge from it whether it supports or defeats the argument, " +
                "present the thesis as read in SAOS (give the url) with the marker on the same line, and ask the user to confirm it on sn.pl before filing. Never write that the ruling was not found or could not be read. More text: read_case_law_text."
            });
          }
          return JSON.stringify({
            status: result.status,
            error:
              result.reason ?? null,
            normalizedSignature:
              result.normalizedSignature,
            rejectedNearMatches:
              result.rejectedNearMatches,
            ...(snVerificationNeeded(result.reason) ? { instruction: SN_VERIFICATION_INSTRUCTION } : {})
          });
        }

        this.ledger.add(
          result.record
        );
        rememberSupremeCourtCopy({
          signature: result.judgment.signature,
          cardUrl: result.record.sourceUrl ?? "",
          fetchedAt: result.record.fetchedAt,
          text: result.judgment.text ?? result.judgment.normalizedFullText,
          ...(result.judgment.date ? { date: result.judgment.date } : {}),
          ...(result.judgment.form ? { form: result.judgment.form } : {})
        });

        return publicCaseToolResult(
          result.record,
          result.judgment
        );
      }
    });

    this.broker.register({
      name: TOOL_NAME,
      capability: "network",
      execute: async (input) => {
        const claim =
          typeof input.claim === "string"
            ? input.claim.trim()
            : "";
        const verificationKind = kind(input.kind);
        const url =
          typeof input.url === "string"
            ? input.url.trim()
            : "";
        const expectedTitle =
          typeof input.expectedTitle === "string"
            ? input.expectedTitle.trim()
            : "";
        const toolCallId =
          typeof input.toolCallId === "string"
            ? input.toolCallId
            : "";
        const act = input.resolvedAct as
          | LegalActDescriptor
          | undefined;
        const freshness = input.freshness as
          | TemporalFreshnessResult
          | undefined;
        const temporalMode =
          input.temporalMode === "HISTORICAL"
            ? "HISTORICAL"
            : "CURRENT";
        const asOf =
          typeof input.asOf === "string"
            ? input.asOf
            : undefined;

        if (
          !claim ||
          !verificationKind ||
          !url ||
          !expectedTitle ||
          !toolCallId ||
          !act
        ) {
          throw new Error("INVALID_VERIFICATION_INPUT");
        }

        const result = await this.verifier.verify({
          claim,
          kind: verificationKind,
          url,
          expectedTitle,
          toolCallId,
          ...(freshness?.pendingWordingAmendments?.length ? { requireFootnoteWording: true } : {}),
          ...(freshness?.articleChanges?.length && temporalMode === "CURRENT" ? { articleChanges: freshness.articleChanges } : {}),
          ...(temporalMode === "HISTORICAL" && asOf ? { asOf } : {})
        });

        if (
          result.record.status ===
          "SUPPORTED"
        ) {
          throw new Error(
            "STATUTE_VERIFIER_RETURNED_SUPPORTED"
          );
        }

        // The quote the model (or the automatic check) gives must be in the provision's ELI
        // text; the article's number alone is no proof of its wording. A cut evidence (a very
        // long article) cannot disprove a quote.
        const quote = typeof input.quote === "string" ? input.quote.trim() : "";
        // Text read from a PDF splits words at line ends ("udowodnio-\nne") and spaces hyphens
        // ("społeczno -gospodarczym"); a correct quote must not fail on that (seeded-defect
        // measurement 2026-12-01: art. 5 KC and art. 107 § 3 KPA quoted correctly were rejected).
        const comparableText = (value: string) =>
          withSuperscripts(value)
            .normalize("NFKC")
            .replace(/\u00ad/gu, "")
            .replace(/(\p{L})-[ \t]*\r?\n[ \t]*(\p{Ll})/gu, "$1$2")
            .replace(/(\p{L})\s*-\s*(\p{L})/gu, "$1-$2")
            .toLocaleLowerCase("pl")
            .replace(/[„”"«»]/gu, "")
            .replace(/\s+/gu, " ")
            .trim();
        const quoteMismatch =
          result.record.status === "VERIFIED" &&
          quote.length > 0 &&
          typeof result.record.evidence === "string" &&
          result.record.evidence.length < MAX_EVIDENCE_CHARS - 500 &&
          !comparableText(result.record.evidence).includes(comparableText(quote)) &&
          !inflectedPhrase(quote, result.record.evidence);
        const statutoryStatus:
          "VERIFIED" | "UNVERIFIED" =
          quoteMismatch ? "UNVERIFIED" : result.record.status;

        const acceptedFreshnessStatus:
          | "CURRENT"
          | "HISTORICAL"
          | undefined =
          freshness?.status ===
            "CURRENT" ||
          freshness?.status ===
            "HISTORICAL"
            ? freshness.status
            : result.record
                .sourceFormat ===
                "PDF" &&
              freshness?.status ===
                "CURRENT_TEXT_REQUIRES_PDF"
              ? "CURRENT"
              : result.record
                    .sourceFormat ===
                    "PDF" &&
                  freshness?.status ===
                    "HISTORICAL_TEXT_REQUIRES_PDF"
                ? "HISTORICAL"
                : undefined;

        const statutoryRecord:
          VerificationRecord = {
            ...result.record,
            status:
              statutoryStatus,
            temporalMode,
            ...(freshness &&
            acceptedFreshnessStatus
              ? {
                  temporalFreshnessStatus:
                    acceptedFreshnessStatus,
                  freshnessCheckedAt:
                    freshness.checkedAt,
                  ...(freshness.currentEli
                    ? {
                        currentEli:
                          freshness.currentEli
                      }
                    : {}),
                  ...(freshness.articleChanges?.length ? { amendedBy: [...new Set(freshness.articleChanges.map((change) => change.eli))] } : {})
                }
              : {}),
            ...(asOf ? { asOf } : {}),
            actDescriptor: { ...act }
          };

        this.ledger.add(
          statutoryRecord
        );

        return publicToolResult(
          {
            claim:
              statutoryRecord.claim,
            status:
              statutoryStatus,
            ...(statutoryRecord.sourceUrl
              ? {
                  sourceUrl:
                    statutoryRecord.sourceUrl
                }
              : {}),
            // The ledger's marker carries the page anchor (#page=N); the marker the model copies
            // must be the same, or the finalizer removes it as unbacked.
            ...(statutoryRecord.sourceAnchorUrl ? { sourceAnchorUrl: statutoryRecord.sourceAnchorUrl } : {}),
            fetchedAt:
              statutoryRecord.fetchedAt,
            temporalMode,
            ...(asOf ? { asOf } : {}),
            ...(statutoryRecord.sourceFormat
              ? {
                  sourceFormat:
                    statutoryRecord.sourceFormat
                }
              : {}),
            ...(statutoryRecord.evidence
              ? {
                  evidence:
                    statutoryRecord.evidence
                }
              : {}),
            ...(statutoryRecord.pendingWording?.length
              ? { pendingWording: statutoryRecord.pendingWording }
              : {})
          },
          act,
          freshness
        );
      }
    });
  }

  /**
   * check_case_law_currency: each provision read in ELI on the ruling's date and on the reference
   * date (verify_legal_reference with asOf), the change graded (case-law-currency.ts).
   */
  private async checkCaseLawCurrency(call: NormalizedToolCall): Promise<string> {
    const day = /^\d{4}-\d{2}-\d{2}$/u;
    const input = call.input as { signature?: unknown; rulingDate?: unknown; referenceDate?: unknown; provisions?: unknown };
    const rulingDate = typeof input.rulingDate === "string" && day.test(input.rulingDate) ? input.rulingDate : null;
    const today = new Date().toISOString().slice(0, 10);
    const referenceDate = typeof input.referenceDate === "string" && day.test(input.referenceDate) ? input.referenceDate : today;
    const provisions = Array.isArray(input.provisions)
      ? input.provisions
          .filter((item): item is { claim: string; act: string } => typeof (item as { claim?: unknown })?.claim === "string" && typeof (item as { act?: unknown })?.act === "string")
          .slice(0, 8)
      : [];
    if (!rulingDate || !provisions.length) return JSON.stringify({ status: "DENIED", error: "INVALID_CURRENCY_INPUT" });
    if (rulingDate > referenceDate) return JSON.stringify({ status: "DENIED", error: "RULING_AFTER_REFERENCE_DATE" });
    const calls = provisions.flatMap((item, index) => [
      { id: `${call.id}-then-${index}`, name: TOOL_NAME, input: { claim: item.claim, kind: "statute", act: item.act, asOf: rulingDate } },
      { id: `${call.id}-now-${index}`, name: TOOL_NAME, input: { claim: item.claim, kind: "statute", act: item.act, ...(referenceDate === today ? {} : { asOf: referenceDate }) } }
    ]);
    const results = await this.runTools(calls);
    const read = (id: string) => {
      try {
        return JSON.parse(results.find((result) => result.tool_use_id === id)?.content ?? "{}") as { status?: string; evidence?: string; error?: string; freshness?: { amendments?: unknown } };
      } catch {
        return {};
      }
    };
    const repealedText = (evidence: string) => /^\s*(?:Art\.?\s*\S+\s*\.?|§\s*\S+\.?|\d+[a-z]*\.)?\s*\((?:uchylon|skreślon|pominięt)/iu.test(evidence);
    const notInForce = (payload: { status?: string; error?: string }) => payload.status !== "VERIFIED" && /NOT_IN_FORCE|REPEAL|UCHYL|EXPIRED|nie obowiązuje/iu.test(payload.error ?? "");
    const items: CurrencyItem[] = provisions.map((item, index) => {
      const then = read(`${call.id}-then-${index}`), now = read(`${call.id}-now-${index}`);
      const before = then.status === "VERIFIED" && then.evidence ? then.evidence : null;
      const after = now.status === "VERIFIED" && now.evidence ? now.evidence : null;
      const repealed = (after !== null && repealedText(after)) || notInForce(now);
      const grade = gradeChange(before, after, repealed && before !== null && !repealedText(before));
      return {
        provision: item.claim,
        act: item.act,
        grade,
        rulingDate,
        referenceDate,
        ...(before ? { wordingAtRuling: before.slice(0, 2_000) } : {}),
        ...(after ? { wordingNow: after.slice(0, 2_000) } : {}),
        ...(grade === "SUBSTANTIVE" || grade === "EDITORIAL" ? { diff: wordDiff(before!, after!) } : {}),
        ...(now.freshness?.amendments ? { amendments: now.freshness.amendments } : {}),
        detail:
          grade === "UNKNOWN"
            ? `${currencyDetail(grade)} (${!before ? `na ${rulingDate}: ${then.error ?? then.status ?? "brak wyniku"}` : `na ${referenceDate}: ${now.error ?? now.status ?? "brak wyniku"}`})`
            : currencyDetail(grade)
      };
    });
    const overall = overallCurrency(items);
    return JSON.stringify({
      status: overall === "UNKNOWN" ? "UNVERIFIED" : "CHECKED",
      ...(typeof input.signature === "string" ? { signature: input.signature } : {}),
      rulingDate,
      referenceDate,
      overall,
      items,
      instruction:
        "Report the result next to the ruling: SAME/EDITORIAL - the ruling keeps its value as to these provisions; SUBSTANTIVE - say what changed (diff, amendments) and whether it touches the issue the ruling decided, and do not present the ruling as current law unless it does not; " +
        "REPEALED - the ruling concerns the former law (use it only for events before the change, or if a new provision repeats the norm, which you then check); UNKNOWN - currency not confirmed, say so. " +
        "Also check rulings of the Constitutional Tribunal on these provisions when the matter turns on them (art. 190 Konstytucji)."
    });
  }

  schemas(): NormalizedToolSchema[] {
    if (this.offline) return [TOOL_SCHEMA, CASE_LIBRARY_TOOL_SCHEMA, CASE_TEXT_TOOL_SCHEMA, CASE_PROVISION_TOOL_SCHEMA, INTEREST_TOOL_SCHEMA, PERCENT_TOOL_SCHEMA, MAINTENANCE_TOOL_SCHEMA];
    return [
      TOOL_SCHEMA,
      INTERPRETATION_TOOL_SCHEMA,
      CASE_SEARCH_TOOL_SCHEMA,
      CASE_LIBRARY_TOOL_SCHEMA,
      CASE_TOOL_SCHEMA,
      CASE_QUOTE_TOOL_SCHEMA,
      CASE_PROPOSITION_TOOL_SCHEMA,
      CASE_TEXT_TOOL_SCHEMA,
      CASE_PROVISION_TOOL_SCHEMA,
      CURRENCY_TOOL_SCHEMA,
      INTEREST_TOOL_SCHEMA,
      PERCENT_TOOL_SCHEMA,
      MAINTENANCE_TOOL_SCHEMA
    ];
  }

  systemPromptAppendix(): string {
    return this.offline ? `${LEGAL_VERIFICATION_SYSTEM_APPENDIX}\n\n${OFFLINE_VERIFICATION_APPENDIX}` : LEGAL_VERIFICATION_SYSTEM_APPENDIX;
  }

  isOffline(): boolean {
    return this.offline;
  }

  private async verifyEu(toolCallId: string, claim: string, act: NonNullable<ReturnType<typeof euAct>>): Promise<string> {
    try {
      const now = new Date().toISOString();
      const result = await verifyEuArticle({ fetcher: this.eliFetch, claim, act, toolCallId, today: todayWarsaw(), now });
      this.ledger.add(result.record);
      this.resolverAudit.push({
        sequence: this.resolverAudit.length + 1,
        tool: TOOL_NAME,
        capability: "network",
        decision: result.record.status === "VERIFIED" ? "ALLOW" : "DENY",
        reason: `EU_ACT:${act.celex}:${result.version}`
      });
      const marker = result.record.status === "VERIFIED" ? verificationMarker(result.record) : "⚠️ [NIEWERYFIKOWANE]";
      return JSON.stringify({
        claim,
        status: result.record.status,
        act: { celex: act.celex, title: act.name, version: result.version },
        sourceUrl: result.record.sourceUrl ?? null,
        evidence: result.record.evidence ?? null,
        ...(result.applicationRule
          ? {
              applicationRule: result.applicationRule,
              applicationInstruction:
                "The act applies in stages (its own entry-into-force article above): say from which date the cited article applies; never present it as applicable before that date."
            }
          : {}),
        ...(result.laterVersions.length ? { laterConsolidatedVersions: result.laterVersions } : {}),
        ...(result.amendmentsAfter?.length ? { amendmentsAfterVersion: result.amendmentsAfter } : {}),
        fetchedAt: result.record.fetchedAt,
        marker,
        instruction:
          result.record.status === "VERIFIED"
            ? "Copy the marker verbatim onto the same line as this exact EU-law reference. " + STATUS_CONSISTENCY_INSTRUCTION + " Quote the article only from the returned evidence."
            : "Do not present this reference as verified; if it must be mentioned, use the unverified marker."
      });
    } catch (error) {
      // Cellar unreachable: an outage, not a finding about the act.
      return JSON.stringify({
        status: "DENIED",
        error: "EU_SOURCE_UNAVAILABLE",
        detail: (error instanceof Error ? error.message : String(error)).slice(0, 200),
        instruction: "Cellar/EUR-Lex could not be read now: put ⚠️ [NIEWERYFIKOWANE] next to the reference and say the source was unavailable."
      });
    }
  }

  /** A text of the UN no journal of laws promulgates (ARSIWA, UNDRIP, the ICJ Statute): read at its own page. */
  private async verifyUn(toolCallId: string, claim: string, item: UnText): Promise<string> {
    const audit = (decision: "ALLOW" | "DENY", reason: string) =>
      this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: TOOL_NAME, capability: "network", decision, reason });
    try {
      const record = await verifyUnArticle({ fetcher: this.eliFetch, claim, item, toolCallId, now: new Date().toISOString() });
      this.ledger.add(record);
      const verified = record.status === "VERIFIED";
      audit(verified ? "ALLOW" : "DENY", `UN_TEXT:${item.key}`);
      return JSON.stringify({
        claim,
        status: record.status,
        act: { title: item.title },
        sourceUrl: item.url,
        evidence: record.evidence,
        marker: verified ? verificationMarker(record) : "⚠️ [NIEWERYFIKOWANE]",
        instruction: verified
          ? "Copy the marker verbatim onto the same line as this exact reference. " + STATUS_CONSISTENCY_INSTRUCTION + " The text is English: give its sense in Polish or call a quotation your own translation. Say whether it binds (a declaration or the ILC's articles are no treaty)."
          : "Do not present this reference as verified; if it must be mentioned, use the unverified marker."
      });
    } catch (error) {
      audit("DENY", `UN_TEXT_UNAVAILABLE:${item.key}`);
      return JSON.stringify({
        status: "DENIED",
        error: "UN_SOURCE_UNAVAILABLE",
        detail: (error instanceof Error ? error.message : String(error)).slice(0, 200),
        instruction: "The UN text could not be read now: put ⚠️ [NIEWERYFIKOWANE] next to the reference and say the source was unavailable."
      });
    }
  }

  /** Interest counted by the application; every sum of the result is a sourced figure of this turn. */
  private async countInterestCall(call: NormalizedToolCall): Promise<string> {
    const audit = (decision: "ALLOW" | "DENY", reason: string) =>
      this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: INTEREST_TOOL_NAME, capability: "read", decision, reason });
    try {
      const { content } = await answerInterestCall(call.input, this.offline ? null : (this.eliFetch as typeof fetch), todayWarsaw());
      const text = JSON.stringify(content);
      for (const key of amountKeysIn(text)) this.ledger.addFactAmount(key, COUNTED_BY_APP);
      audit("ALLOW", "INTEREST_COUNTED");
      return text;
    } catch (error) {
      const outOfScope = error instanceof InterestOutOfScope;
      audit("DENY", outOfScope ? "INTEREST_OUT_OF_SCOPE" : "INTEREST_RATES_UNAVAILABLE");
      return JSON.stringify({
        status: outOfScope ? "OUT_OF_SCOPE" : "UNAVAILABLE",
        error: outOfScope ? error.message : "INTEREST_RATES_UNAVAILABLE",
        instruction: "Give no sum of interest of your own: write from which day and at which statutory rate it is due, and say why it is not counted."
      });
    }
  }

  /** Maintenance counted by the application: arrears with interest, or a split of the costs. */
  private async countMaintenanceCall(call: NormalizedToolCall): Promise<string> {
    try {
      const text = JSON.stringify(await answerMaintenanceCall(call.input, () => referenceRates(this.offline ? null : (this.eliFetch as typeof fetch)), todayWarsaw()));
      for (const key of amountKeysIn(text)) this.ledger.addFactAmount(key, COUNTED_BY_APP);
      return text;
    } catch (error) {
      const reason = maintenanceError(error);
      return JSON.stringify({ status: reason ? "INVALID_INPUT" : "UNAVAILABLE", error: reason ?? "MAINTENANCE_NOT_COUNTED", instruction: "Correct the input and call again, or ask for what is missing; give no sum of your own." });
    }
  }

  /** Percentages counted by the application; sourced figures only when every percentage was read in this turn. */
  private countPercentCall(call: NormalizedToolCall): string {
    try {
      const items = (Array.isArray(call.input.items) ? call.input.items : []) as PercentItem[];
      const result = countPercentages(items, call.input.round === "ZLOTY" ? "ZLOTY" : "GROSZ");
      const evidence = this.ledger.all().filter((record) => record.status === "VERIFIED").map((record) => record.evidence ?? "");
      const unsourced = unsourcedPercentages(items, evidence, this.ledger.factAmountKeys());
      if (!unsourced.length) for (const key of amountKeysIn(JSON.stringify(result))) this.ledger.addFactAmount(key, COUNTED_BY_APP);
      return JSON.stringify({
        status: unsourced.length ? "RATE_UNCONFIRMED" : "COUNTED", ...result,
        ...(unsourced.length ? { unconfirmed: unsourced, instruction: "No provision or announcement read in this turn states these percentages or limits: verify the one that sets them (verify_legal_reference) and call this again, or leave the sums out." } : {})
      });
    } catch (error) {
      return JSON.stringify({ status: "INVALID_INPUT", error: error instanceof PercentInputError ? error.message : "items" });
    }
  }

  /** An item of Monitor Polski, or the announced rates of statutory interest from the day asOf; null for another act. */
  private async verifyMonitor(call: NormalizedToolCall, act: string, asOf?: string): Promise<string | null> {
    const claim = typeof call.input.claim === "string" ? call.input.claim : "";
    const eli = monitorEli(act) ?? (act ? null : monitorEli(claim));
    const rates = eli ? null : interestKind(act);
    const figure = eli || rates ? null : figureKind(act);
    if (!eli && !rates && !figure) return null;
    const audit = (decision: "ALLOW" | "DENY", reason: string) =>
      this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: TOOL_NAME, capability: "network", decision, reason });
    try {
      const monitor = new MonitorPolski(this.eliFetch);
      const { items, earlier } = eli ? { items: [await monitor.read(eli)], earlier: false } : figure ? { items: await monitor.figures(figure, asOf ?? todayWarsaw()), earlier: false } : await monitor.interest(rates!, asOf ?? todayWarsaw());
      const fetchedAt = new Date().toISOString();
      const entries = items.map((item) => {
        const record: VerificationRecord = {
          claim: item.reference, kind: "journal", status: "VERIFIED", sourceUrl: item.sourceUrl, sourceTier: "R1", fetchedAt,
          toolCallId: call.id, verificationMethod: "web_fetch_pdf", sourceFormat: "PDF", evidence: item.text
        };
        this.ledger.add(record);
        // A rate read here is a sourced figure wherever the answer uses it.
        for (const amount of statedAmounts(item.text)) if (amount.key.endsWith("P") || (figure && amount.key.endsWith("Z"))) this.ledger.addFactAmount(amount.key, item.reference);
        return { claim: item.reference, title: item.title, evidence: item.text, marker: verificationMarker(record) };
      });
      audit(entries.length ? "ALLOW" : "DENY", `MONITOR_POLSKI:${eli ?? rates ?? figure!.query}`);
      return JSON.stringify({
        status: entries.length ? "VERIFIED" : "NOT_FOUND",
        entries,
        ...(earlier ? { incomplete: "Not every announcement since that day is here: say which period has no confirmed rate." } : {}),
        instruction:
          "Each evidence is the announcement's own text: take the sum or rate and the day it applies from only from it, and copy its marker onto the line that cites this item." +
          (figure ? " Use the one in force on the day that matters (an announcement may start to apply later); count with count_percentages." : "") +
          (rates ? " The announcements run from the one in force on asOf to the newest; a rate applies until the next one changes it." : "")
      });
    } catch (error) {
      const missing = error instanceof Error && error.message === "ELI_HTTP_404";
      audit("DENY", missing ? "MONITOR_POLSKI_NOT_FOUND" : "ELI_UNAVAILABLE:MONITOR_POLSKI");
      return JSON.stringify({
        status: "DENIED",
        error: missing ? "MONITOR_POLSKI_ITEM_NOT_FOUND" : "ELI_UNAVAILABLE",
        instruction: "Give no figure of this announcement from memory; if the reference must be mentioned, put ⚠️ [NIEWERYFIKOWANE] next to it."
      });
    }
  }

  private async describeUnregisteredAct(
    act: string,
    claim: string
  ): Promise<{ act?: LegalActDescriptor; outage?: string }> {
    try {
      const described = await describeEliAct({
        act,
        claim,
        index: this.coreLaw,
        fetcher: this.eliFetch,
        today: todayWarsaw()
      });
      return described ? { act: described } : {};
    } catch (error) {
      // Awaria ELI (sieć, 5xx, 429, 403), a nie brak aktu.
      return {
        outage:
          "ELI_UNAVAILABLE:" +
          (error instanceof Error ? error.message : String(error))
      };
    }
  }

  /**
   * Model w chmurze: lokalna kopia ELI (RAG) tylko przy awarii samego ELI, z wyraźną
   * informacją w wyniku; odmowa kopii zostaje odmową. Model lokalny próbował kopii już
   * wcześniej, więc tu tylko odmowa z przyczyną.
   */
  private async eliOutageFallback(
    call: NormalizedToolCall,
    actInput: string,
    asOf: string,
    cause: string,
    localCopy: string | undefined
  ): Promise<string> {
    let denied = localCopy;
    let localResult: Record<string, unknown> | null = null;
    if (!this.localModel && this.coreLaw) {
      const local = this.verifyWithCoreLaw(call, actInput, asOf);
      if (!local.denied) {
        localResult = withEliOutageNotice(JSON.parse(local.content) as Record<string, unknown>, cause);
        if (localResult.status === "VERIFIED") return JSON.stringify(localResult);
      } else {
        denied = local.denied;
      }
    }
    // BRAK-AKTU w RZĘDZIE 1 (ELI nie działa, kopia nie potwierdza): źródła zastępcze
    // wskazane przez model wg kanonu E-3/E-4.
    const substitute = Array.isArray(call.input.substituteSourceUrls)
      ? call.input.substituteSourceUrls.filter((item): item is string => typeof item === "string")
      : [];
    if (substitute.length > 0 && !asOf) {
      return this.verifyWithSubstitute(call, actInput, substitute, cause);
    }
    if (localResult) {
      return JSON.stringify({ ...localResult, substitute: SUBSTITUTE_HINT });
    }
    return JSON.stringify({
      status: "DENIED",
      error: cause,
      ...(denied ? { localCopy: denied } : {}),
      ...(asOf ? {} : { substitute: SUBSTITUTE_HINT })
    });
  }

  private async verifyWithSubstitute(
    call: NormalizedToolCall,
    actInput: string,
    urls: string[],
    cause: string
  ): Promise<string> {
    const claim = typeof call.input.claim === "string" ? call.input.claim.trim() : "";
    const verificationKind = kind(call.input.kind);
    const quote = typeof call.input.quote === "string" ? call.input.quote.trim() : "";
    if (!claim || !verificationKind) {
      return JSON.stringify({ status: "DENIED", error: "INVALID_VERIFICATION_INPUT" });
    }
    let outcome: SubstituteOutcome;
    try {
      outcome = await verifySubstituteSources({
        urls,
        claim,
        kind: verificationKind,
        ...(quote ? { quote } : {}),
        identity: this.consolidatedIdentity(actInput),
        r1Cause: cause,
        toolCallId: call.id,
        ...(this.substituteFetcher ? { fetcher: this.substituteFetcher } : {})
      });
    } catch (error) {
      const code = error instanceof SubstituteSourceError ? error.code : "SUBSTITUTE_FAILED";
      this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: TOOL_NAME, capability: "read", decision: "DENY", reason: code });
      return JSON.stringify({ status: "DENIED", error: cause, substituteError: code });
    }
    this.ledger.add(outcome.record);
    this.resolverAudit.push({
      sequence: this.resolverAudit.length + 1,
      tool: TOOL_NAME,
      capability: "read",
      decision: outcome.status === "NIEWERYFIKOWANE" ? "DENY" : "ALLOW",
      reason: `SUBSTITUTE_${outcome.status}`
    });
    return JSON.stringify({
      claim: outcome.record.claim,
      status: outcome.record.status,
      sourceStatus: outcome.status,
      sourceTier: outcome.record.sourceTier ?? null,
      substituteFor: "R1",
      r1Unavailable: cause,
      sourceUrl: outcome.record.sourceUrl ?? null,
      evidence: outcome.record.evidence ?? null,
      fetchedAt: outcome.record.fetchedAt,
      marker: outcome.marker,
      ...(outcome.reasons.length ? { reasons: outcome.reasons } : {}),
      instruction:
        "Copy the marker verbatim onto the line with the citation. K-4: say explicitly that RZĄD 1 (Sejm ELI) was unavailable and why (" +
        cause +
        "). " +
        (outcome.status === "VER"
          ? "Confirmed in a RZĄD 2A source (E-3)."
          : outcome.status === "KOTWICA"
            ? "🟨 KOTWICA URZĘDOWA is not ✅: present the wording as read from RZĄD 2B; in a pleading it needs closure (HYBRID-VALIDATION)."
            : "Not confirmed: present the provision as ⚠️ [NIEWERYFIKOWANE]; never quote it from memory.")
    });
  }

  // K-1: numer aktualnego t.j. z indeksu RZĘDU 1 zapisanego w kopii ELI.
  private consolidatedIdentity(actInput: string): ConsolidatedIdentity | null {
    const index = this.coreLaw;
    if (!index) return null;
    const eli = index.resolve(actInput)?.eli ?? resolveActByTitle(index, actInput);
    const summary = eli ? index.summary(eli) : null;
    const current = summary?.consolidated ? (summary.currentEli ?? summary.eli) : null;
    const match = current ? /^DU\/(\d{4})\/(\d+)$/.exec(current) : null;
    return match ? { year: match[1]!, position: match[2]! } : null;
  }


  /**
   * Model lokalny: przed użyciem kopii sprawdzenie w ELI, czy nie ma nowszego t.j. albo
   * nowych nowelizacji (CoreLawIndex.confirmCurrent). Znaleziona zmiana -> kopia odmawia
   * (TEMPORAL_UPDATE_PENDING) i weryfikacja idzie do ELI; ELI niedostępne -> kopia z informacją.
   */
  private async checkCopyInEli(actInput: string): Promise<CoreLawUseCheck | undefined> {
    const index = this.coreLaw;
    if (!index?.confirmCurrent) return undefined;
    const eli = index.resolve(actInput)?.eli ?? resolveActByTitle(index, actInput);
    if (!eli) return undefined;
    try {
      return await index.confirmCurrent(eli);
    } catch (error) {
      return {
        state: "UNREACHABLE",
        checkedAt: null,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  private verifyWithCoreLaw(
    call: NormalizedToolCall,
    actInput: string,
    asOf: string,
    liveCheck?: CoreLawUseCheck
  ): { content: string; denied?: string } {
    const claim =
      typeof call.input.claim === "string"
        ? call.input.claim.trim()
        : "";
    const quote =
      typeof call.input.quote === "string"
        ? call.input.quote.trim()
        : "";
    const verificationKind = kind(call.input.kind);
    if (!claim || !verificationKind || !this.coreLaw) {
      return {
        content: JSON.stringify({ status: "DENIED", error: "INVALID_VERIFICATION_INPUT" }),
        denied: "INVALID_VERIFICATION_INPUT"
      };
    }
    const outcome = verifyFromCoreLaw({
      index: this.coreLaw,
      claim,
      kind: verificationKind,
      act: actInput,
      ...(quote ? { quote } : {}),
      ...(asOf ? { asOf } : {}),
      toolCallId: call.id
    });
    this.resolverAudit.push({
      sequence: this.resolverAudit.length + 1,
      tool: TOOL_NAME,
      capability: "read",
      decision: outcome.decision === "DENY" ? "DENY" : "ALLOW",
      reason:
        outcome.decision === "DENY"
          ? outcome.reason
          : "CORE_LAW_LOCAL_ELI_COPY"
    });
    if (outcome.decision === "DENY") {
      return {
        content: JSON.stringify({
          status: "DENIED",
          error: outcome.reason,
          localCopy: outcome.reason,
          ...(outcome.temporal ? temporalDenialPayload(outcome.temporal) : {})
        }),
        denied: outcome.reason
      };
    }

    const { record, act } = outcome;
    this.ledger.add(record);
    const verified = record.status === "VERIFIED";
    const payload = {
      claim: record.claim,
      status: record.status,
      act: {
        eli: act.eli,
        currentEli: act.currentEli,
        title: act.title,
        resolvedBy: act.resolvedBy,
        sourceKind: "local_eli_copy"
      },
      freshness: {
        textFetchedAt: record.fetchedAt,
        relationsCheckedAt: act.relationsCheckedAt,
        amendmentsAfter: act.amendmentsChecked.length,
        ...(act.amendmentsChecked.length ? { amendmentsNotTouchingProvision: act.amendmentsChecked } : {}),
        ...(liveCheck ? { liveCheck: liveCheck.state } : {})
      },
      sourceUrl: record.sourceUrl ?? null,
      sourceLink: verificationSourceLink(record) ?? null,
      sourceFormat: record.sourceFormat ?? null,
      evidence: record.evidence ?? null,
      fetchedAt: record.fetchedAt,
      marker: verified
        ? verificationMarker(record)
        : scanAnchorMarker(record) ?? "⚠️ [NIEWERYFIKOWANE]",
      instruction: scanAnchorMarker(record)
        ? "The act is published only as a scan, read by machine: the application marks this reference itself. Rely on the sense of the returned text; quote it only with that reservation."
        : verified
        ? "Copy the marker verbatim onto the same line as this exact legal reference, at every mention." + " Use the returned evidence (official ELI consolidated text as of the copy date) as the provision wording; never reconstruct it from memory."
        : "Do not present this reference as verified; if it must be mentioned, use the unverified marker."
    };
    return {
      content: JSON.stringify(
        liveCheck?.state === "UNREACHABLE"
          ? withEliOutageNotice(payload, `ELI_UNAVAILABLE:${liveCheck.error ?? "USE_CHECK_FAILED"}`)
          : payload
      )
    };
  }

  // Pobieranie SAOS (testy podstawiają własne).
  saosFetcher: SaosFetch | null = null;

  private async saosCopy(signature: string): Promise<Extract<SaosText, { status: "FOUND" }> | null> {
    if (!saosCovers(signature, "SN")) return null;
    const found = await (this.saosFetcher ? saosText(signature, this.saosFetcher) : saosText(signature));
    return found.status === "FOUND" ? found : null;
  }

  // Pobieranie EUREKA (testy podstawiają własne).
  interpretationFetcher: typeof fetch | null = null;

  private async verifyInterpretationCall(call: NormalizedToolCall): Promise<string> {
    const signature = typeof call.input.signature === "string" ? call.input.signature.trim() : "";
    const quote = typeof call.input.quote === "string" ? call.input.quote : undefined;
    const audit = (decision: "ALLOW" | "DENY", reason?: string) =>
      this.resolverAudit.push({
        sequence: this.resolverAudit.length + 1,
        tool: INTERPRETATION_TOOL_NAME,
        capability: "network",
        decision,
        ...(reason ? { reason } : {})
      });
    if (!signature) {
      audit("DENY", "INVALID_INTERPRETATION_INPUT");
      return JSON.stringify({ status: "DENIED", error: "INVALID_INTERPRETATION_INPUT" });
    }
    const outcome = await verifyInterpretation({
      signature,
      ...(quote ? { quote } : {}),
      toolCallId: call.id,
      ...(this.interpretationFetcher ? { fetcher: this.interpretationFetcher } : {})
    });
    const claim = canonicalInterpretationSignature(signature);
    if (outcome.status !== "VERIFIED" || !outcome.record) {
      audit("DENY", outcome.reason ?? outcome.status);
      // Brak potwierdzenia też trafia do rejestru: G8 wymaga wtedy ⚠️ przy sygnaturze.
      this.ledger.add({
        claim,
        kind: "interpretation",
        status: "UNVERIFIED",
        fetchedAt: new Date().toISOString(),
        toolCallId: call.id,
        ...(outcome.eurekaStatus ? { interpretationStatus: outcome.eurekaStatus } : {})
      });
      return JSON.stringify({
        // An outage stays an outage: not remembered for the turn, so a retry asks EUREKA again.
        status: outcome.status,
        error: outcome.reason ?? null,
        marker: "⚠️ [NIEWERYFIKOWANE]",
        instruction:
          outcome.status === "NOT_FOUND"
            ? "EUREKA has no document under exactly this signature (EUREKA does not hold every ruling; no hit is not proof it does not exist). Do not cite it as verified."
            : outcome.status === "SOURCE_UNAVAILABLE"
            ? "EUREKA is temporarily unavailable: you may retry once; otherwise put ⚠️ [NIEWERYFIKOWANE] next to the signature and say the source could not be read now (not that the interpretation does not exist)."
            : "Do not present this interpretation as verified; if it must be mentioned, put ⚠️ [NIEWERYFIKOWANE] next to the signature."
      });
    }
    audit("ALLOW");
    this.ledger.add(outcome.record);
    return JSON.stringify({
      status: "VERIFIED",
      signature: claim,
      sourceUrl: outcome.record.sourceUrl,
      issuedAt: outcome.issuedAt ?? null,
      thesis: outcome.thesis ?? null,
      eurekaStatus: outcome.eurekaStatus,
      current: outcome.current,
      evidence: outcome.record.evidence,
      marker: verificationMarker(outcome.record),
      instruction: outcome.current
        ? "Copy the marker verbatim onto the SAME LINE as the signature. It is an interpretation of an authority (📋, binding only on its addressee), not a source of law."
        : `EUREKA status: ${outcome.eurekaStatus}. The interpretation is NOT current: never present it as the authority's current position; copy the marker verbatim (it states the status).`
    });
  }

  auditEvents(): readonly ToolAuditEvent[] {
    return [
      ...this.resolverAudit.map((event) => ({ ...event })),
      ...this.broker.audit.map((event) => ({ ...event }))
    ].map((event, index) => ({
      ...event,
      sequence: index + 1
    }));
  }

  // One turn: the same call with the same input asks the source once.
  private readonly answered = new Map<string, string>();

  /** One call; with LEX_TOOL_TIMES=1 its time goes to stderr (tool, source, ms; never the query). */
  private async timedFresh(call: NormalizedToolCall): Promise<NormalizedToolResult[]> {
    // A source that just did not answer is not asked again for a few minutes (source-outage.ts).
    const source = call.name === CASE_SEARCH_TOOL_NAME && typeof call.input.source === "string" ? call.input.source : null;
    const down = source ? recentOutage(source) : 0;
    if (source && down) return [{ tool_use_id: call.id, content: outageResult(source, down) }];
    const started = performance.now();
    const results = await this.runFresh([call]);
    if (process.env.LEX_TOOL_TIMES === "1") {
      process.stderr.write(`TOOL_TIME:${call.name}:${source ?? "-"}:${Math.round(performance.now() - started)}\n`);
    }
    const content = results[0]?.content ?? "";
    if (source && content.length < 4000 && /"status"\s*:\s*"(?:ERROR|TIMEOUT|UNAVAILABLE|SOURCE_UNAVAILABLE|OUT_OF_SCOPE)"/u.test(content) && isOutage(content)) markOutage(source);
    return results;
  }

  /** The provisions of one act named together (claims) are checked one by one, side by side, and answered in one result. */
  async runTools(calls: NormalizedToolCall[]): Promise<NormalizedToolResult[]> {
    const parts = calls.map((call) => provisionCalls(call));
    if (parts.every((part) => !part)) return this.runEach(calls);
    const single = await this.runEach(calls.flatMap((call, index) => parts[index] ?? [call]));
    const byId = new Map(single.map((result) => [result.tool_use_id, result.content] as const));
    return calls.map((call, index) => ({
      tool_use_id: call.id,
      content: parts[index] ? joinProvisionResults(parts[index]!.map((part) => byId.get(part.id) ?? "")) : byId.get(call.id) ?? ""
    }));
  }

  private async runEach(
    calls: NormalizedToolCall[]
  ): Promise<NormalizedToolResult[]> {
    const key = (call: NormalizedToolCall) => `${call.name}:${stableJson(call.input)}`;
    const fresh = calls.filter((call, index) => !this.answered.has(key(call)) && calls.findIndex((other) => key(other) === key(call)) === index);
    // The calls of one model step run side by side (each its own source requests); before,
    // one after another: 3 provisions took 34–48 s.
    const ran = new Map((await runConcurrently(fresh, VERIFICATION_CONCURRENCY, (call) => this.timedFresh(call))).flat().map((result) => [result.tool_use_id, result.content] as const));
    const now = new Map<string, string>();
    const caseLawTools = new Set([CASE_SEARCH_TOOL_NAME, CASE_LIBRARY_TOOL_NAME, CASE_TEXT_TOOL_NAME, CASE_TOOL_NAME, CASE_PROVISION_TOOL_NAME]);
    for (const call of fresh) {
      const raw = ran.get(call.id) ?? "";
      // A WSA judgment found anywhere carries what NSA did with it (local CBOSA database).
      const content = caseLawTools.has(call.name) ? annotateCassation(raw, sharedCaseLawDatabase()) : raw;
      now.set(key(call), content);
      // A failure (source down, timeout, refusal) is not remembered: a retry asks again.
      // OUT_OF_SCOPE from a source that did not answer (sn.pl 403 before the session is set,
      // CBOSA 503, a transport error) is an outage too, not an answer about the signature.
      const outage =
        /"status"\s*:\s*"(?:ERROR|DENIED|BLOCKED|TIMEOUT|UNAVAILABLE|SOURCE_UNAVAILABLE|RATE_UNCONFIRMED)"/.test(content) ||
        /"reason"\s*:\s*"[^"]*(?:HTTP_(?:403|429|5\d\d)|TRANSPORT|BOT_PROTECTION|TIMEOUT|FETCH_FAILED)/.test(content);
      if (!outage) this.answered.set(key(call), content);
    }
    return calls.map((call) => ({ tool_use_id: call.id, content: now.get(key(call)) ?? this.answered.get(key(call)) ?? "" }));
  }

  private async runFresh(
    calls: NormalizedToolCall[]
  ): Promise<NormalizedToolResult[]> {
    const results: NormalizedToolResult[] = [];

    for (const call of calls) {
      if (call.name === INTEREST_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: await this.countInterestCall(call) });
        continue;
      }
      if (call.name === MAINTENANCE_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: await this.countMaintenanceCall(call) });
        continue;
      }
      if (call.name === PERCENT_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: this.countPercentCall(call) });
        continue;
      }
      if (this.offline && call.name !== CASE_LIBRARY_TOOL_NAME && call.name !== TOOL_NAME && call.name !== CASE_TEXT_TOOL_NAME && call.name !== CASE_PROVISION_TOOL_NAME) {
        this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: call.name, capability: "network", decision: "DENY", reason: "OFFLINE_MODE" });
        results.push({ tool_use_id: call.id, content: JSON.stringify({ status: "OUT_OF_SCOPE", error: "OFFLINE_MODE", note: OFFLINE_NOTE }) });
        continue;
      }
      if (call.name === CASE_LIBRARY_TOOL_NAME) {
        const libraryQuery = typeof call.input.query === "string" ? call.input.query.trim().slice(0, 200) : "";
        results.push({ tool_use_id: call.id, content: searchCaseLawLibrary(call.input, libraryQuery.length >= 2 ? await semanticIds(libraryQuery) : []) });
        continue;
      }
      if (call.name === INTERPRETATION_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: await this.verifyInterpretationCall(call) });
        continue;
      }
      if (call.name === CURRENCY_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: await this.checkCaseLawCurrency(call) });
        continue;
      }
      if (
        call.name ===
        CASE_SEARCH_TOOL_NAME
      ) {
        const query =
          typeof call.input.query === "string"
            ? call.input.query.trim()
            : "";
        const source =
          typeof call.input.source === "string"
            ? call.input.source.trim()
            : "";
        const limit =
          typeof call.input.limit === "number"
            ? call.input.limit
            : undefined;

        const snFilters = source === "SN" ? snSearchFilters(call.input) : {};
        if (
          (!query && !(source === "SN" && Object.keys(snFilters).length)) ||
          (
            source !== "SAOS" &&
            source !== "CBOSA" &&
            source !== "SN" &&
            source !== "BAZA"
          )
        ) {
          this.resolverAudit.push({
            sequence:
              this.resolverAudit.length + 1,
            tool:
              CASE_SEARCH_TOOL_NAME,
            capability: "network",
            decision: "DENY",
            reason:
              "INVALID_CASE_SEARCH_INPUT"
          });
          results.push({
            tool_use_id: call.id,
            content:
              JSON.stringify({
                status:
                  "OUT_OF_SCOPE",
                error:
                  "INVALID_CASE_SEARCH_INPUT"
              })
          });
          continue;
        }

        const typedSource =
          source as CaseLawSearchSource;
        const result =
          await this.broker.execute({
            name:
              CASE_SEARCH_TOOL_NAME,
            input: {
              query,
              source:
                typedSource,
              ...(limit !== undefined
                ? { limit }
                : {}),
              ...(Object.keys(snFilters).length ? { sn: snFilters } : {}),
              ...(source === "BAZA" && Array.isArray(call.input.bases) ? { bases: call.input.bases } : {}),
              ...(source === "BAZA" ? { local: localSearchFilters(call.input) } : {}),
              ...(source === "SAOS" ? { courtType: call.input.courtType, judgmentType: call.input.judgmentType } : {}),
              url:
                caseLawSearchEntryUrl(
                  typedSource
                )
            }
          });

        results.push({
          tool_use_id: call.id,
          content: result.ok
            ? String(
                result.output ?? ""
              )
            : JSON.stringify({
                status:
                  "OUT_OF_SCOPE",
                error:
                  result.error ??
                  "CASE_SEARCH_TOOL_FAILED"
              })
        });
        continue;
      }

      if (
        call.name ===
        CASE_PROPOSITION_TOOL_NAME
      ) {
        const signature =
          typeof call.input.signature === "string"
            ? call.input.signature.trim()
            : "";
        const courtFamily =
          typeof call.input.courtFamily === "string"
            ? call.input.courtFamily.trim()
            : "";

        if (courtFamily !== "SN") {
          this.resolverAudit.push({
            sequence:
              this.resolverAudit.length + 1,
            tool:
              CASE_PROPOSITION_TOOL_NAME,
            capability: "network",
            decision: "DENY",
            reason:
              "UNSUPPORTED_COURT_FAMILY"
          });
          results.push({
            tool_use_id: call.id,
            content:
              JSON.stringify({
                status: "OUT_OF_SCOPE",
                error:
                  "UNSUPPORTED_COURT_FAMILY"
              })
          });
          continue;
        }

        const result =
          await this.broker.execute({
            name:
              CASE_PROPOSITION_TOOL_NAME,
            input: {
              caseClaim:
                call.input.caseClaim,
              signature,
              proposition:
                call.input.proposition,
              supportQuote:
                call.input.supportQuote,
              toolCallId:
                call.id,
              url:
                supremeCourtSearchUrl(
                  signature
                )
            }
          });

        results.push({
          tool_use_id: call.id,
          content: result.ok
            ? String(
                result.output ?? ""
              )
            : JSON.stringify({
                status:
                  "OUT_OF_SCOPE",
                error:
                  result.error ??
                  "CASE_PROPOSITION_TOOL_FAILED"
              })
        });
        continue;
      }

      if (
        call.name ===
        CASE_QUOTE_TOOL_NAME
      ) {
        const signature =
          typeof call.input.signature === "string"
            ? call.input.signature.trim()
            : "";
        const courtFamily =
          typeof call.input.courtFamily === "string"
            ? call.input.courtFamily.trim()
            : "";

        if (courtFamily !== "SN") {
          this.resolverAudit.push({
            sequence:
              this.resolverAudit.length + 1,
            tool: CASE_QUOTE_TOOL_NAME,
            capability: "network",
            decision: "DENY",
            reason:
              "UNSUPPORTED_COURT_FAMILY"
          });
          results.push({
            tool_use_id: call.id,
            content: JSON.stringify({
              status: "OUT_OF_SCOPE",
              error:
                "UNSUPPORTED_COURT_FAMILY"
            })
          });
          continue;
        }

        const result =
          await this.broker.execute({
            name:
              CASE_QUOTE_TOOL_NAME,
            input: {
              caseClaim:
                call.input.caseClaim,
              signature,
              quote:
                call.input.quote,
              toolCallId:
                call.id,
              url:
                supremeCourtSearchUrl(
                  signature
                )
            }
          });

        results.push({
          tool_use_id: call.id,
          content: result.ok
            ? String(
                result.output ?? ""
              )
            : JSON.stringify({
                status: "OUT_OF_SCOPE",
                error:
                  result.error ??
                  "CASE_QUOTE_TOOL_FAILED"
              })
        });
        continue;
      }

      if (call.name === CASE_TEXT_TOOL_NAME) {
        const signature = String(call.input.signature ?? "");
        const court = typeof call.input.court === "string" && call.input.court.trim() ? call.input.court.trim() : undefined;
        const selection = caseTextSelection(signature, {
          ...(court ? { court } : {}),
          ...(typeof call.input.section === "string" ? { section: call.input.section } : {}),
          ...(typeof call.input.paragraphs === "string" ? { paragraphs: call.input.paragraphs } : {}),
          ...(Array.isArray(call.input.find) ? { find: call.input.find.map(String) } : {}),
          ...(typeof call.input.findMode === "string" ? { findMode: call.input.findMode } : {}),
          ...(typeof call.input.context === "number" ? { context: call.input.context } : {}),
          ...(call.input.scope === true ? { scope: true } : {}),
          ...(call.input.references === true ? { references: true } : {})
        });
        results.push({ tool_use_id: call.id, content: selection ?? caseTextPortion(signature, Number(call.input.offset ?? 0), court) });
        continue;
      }
      if (call.name === CASE_PROVISION_TOOL_NAME) {
        results.push({ tool_use_id: call.id, content: caseLawForProvision(call.input) });
        continue;
      }
      if (call.name === CASE_TOOL_NAME) {
        const signature =
          typeof call.input.signature === "string"
            ? call.input.signature.trim()
            : "";
        const courtFamily =
          typeof call.input.courtFamily === "string"
            ? call.input.courtFamily.trim()
            : "";

        if (courtFamily !== "SN") {
          this.resolverAudit.push({
            sequence:
              this.resolverAudit.length + 1,
            tool: CASE_TOOL_NAME,
            capability: "network",
            decision: "DENY",
            reason:
              "UNSUPPORTED_COURT_FAMILY"
          });
          results.push({
            tool_use_id: call.id,
            content: JSON.stringify({
              status: "OUT_OF_SCOPE",
              error:
                "UNSUPPORTED_COURT_FAMILY"
            })
          });
          continue;
        }

        const result =
          await this.broker.execute({
            name: CASE_TOOL_NAME,
            input: {
              claim: call.input.claim,
              signature,
              ...(typeof call.input.card_url === "string" ? { card_url: call.input.card_url } : {}),
              toolCallId: call.id,
              url:
                supremeCourtSearchUrl(
                  signature
                )
            }
          });

        results.push({
          tool_use_id: call.id,
          content: result.ok
            ? withPassages(String(result.output ?? ""), call.input.find)
            : JSON.stringify({
                status: "OUT_OF_SCOPE",
                error:
                  result.error ??
                  "CASE_TOOL_FAILED"
              })
        });
        continue;
      }

      const actInput =
        typeof call.input.act === "string"
          ? call.input.act.trim()
          : "";
      if (typeof call.input.claim === "string" && actInput) call.input.claim = claimOfAct(call.input.claim.trim(), actInput);
      if (typeof call.input.claim === "string" && /^(?:DU|MP)\/\d{4}\/\d+$|\bpoz\.?\s*\d/iu.test(actInput)) {
        const eli = this.coreLaw?.resolve(actInput)?.eli;
        const title = eli ? this.coreLaw?.summary(eli)?.title : undefined;
        const named = title ? actNameOfTitle(title) : null;
        if (named) call.input.claim = claimOfAct(call.input.claim, named);
      }
      // asOf today or later (a letter's or regulation's effective date) is no past state: the
      // current wording, whose changes not yet in force the check reports (pendingWording).
      // Before, such a call was DENIED (AS_OF_MUST_BE_A_PAST_ISO_DATE) and the provision stayed
      // unverified, blocking the answer.
      const requestedAsOf =
        typeof call.input.asOf === "string"
          ? call.input.asOf.trim()
          : "";
      const asOf = /^\d{4}-\d{2}-\d{2}$/u.test(requestedAsOf) && requestedAsOf >= todayWarsaw() ? "" : requestedAsOf;

      // EU law (RODO, AI Act, a regulation or directive by number or CELEX): the article from
      // Cellar/EUR-Lex, in its consolidated version applicable today, the act's in-force status.
      // Tryb offline: wyłącznie lokalna kopia ELI, bez sprawdzenia w ELI i bez pobierania aktu.
      if (this.offline) {
        const local = this.coreLaw ? this.verifyWithCoreLaw(call, actInput, asOf, undefined) : { denied: "CORE_LAW_UNAVAILABLE", content: "" };
        if (!local.denied) {
          results.push({ tool_use_id: call.id, content: local.content });
        } else {
          this.resolverAudit.push({ sequence: this.resolverAudit.length + 1, tool: TOOL_NAME, capability: "read", decision: "DENY", reason: `OFFLINE_MODE:${local.denied}` });
          // The copy's own reasons in time (amendments, their dates, transitional provisions) go
          // with the denial: offline they are the only source the model has for the change.
          let temporal: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(local.content || "{}") as Record<string, unknown>;
            if (parsed.amendments) temporal = { amendments: parsed.amendments, transitionalProvisions: parsed.transitionalProvisions, instruction: parsed.instruction };
          } catch {
            // no details
          }
          results.push({ tool_use_id: call.id, content: JSON.stringify({ status: "DENIED", error: "OFFLINE_MODE", localCopy: local.denied, note: OFFLINE_NOTE, ...temporal }) });
        }
        continue;
      }
      const un = unText(treatyByName(actInput)?.eli ?? actInput);
      if (un && typeof call.input.claim === "string") {
        results.push({ tool_use_id: call.id, content: await this.verifyUn(call.id, call.input.claim, un) });
        continue;
      }
      const eu = euAct(actInput || (typeof call.input.claim === "string" ? call.input.claim : ""));
      if (eu && typeof call.input.claim === "string" && !asOf) {
        results.push({ tool_use_id: call.id, content: await this.verifyEu(call.id, call.input.claim, eu) });
        continue;
      }

      const monitor = await this.verifyMonitor(call, actInput, asOf);
      if (monitor) {
        results.push({ tool_use_id: call.id, content: monitor });
        continue;
      }

      // Modele lokalne (Bielik, Mistral): najpierw lokalna kopia ELI (RAG), także KC/KPC/KK/KPK.
      // Gdy kopia nie może odpowiedzieć, próba w źródle i dołączenie aktu do kopii.
      // Modele w chmurze: kopia, gdy ELI potwierdziło (metadane aktu, raz na dobę), że to
      // obowiązujący t.j. bez oczekujących zmian, albo gdy ELI nie odpowiada; reguły kopii
      // (nowelizacje po t.j. nie dotykają przepisu, nie OCR, bez vacatio legis) jak dotąd.
      // Każda inna sytuacja: pobranie z ELI. Pomiar 2026-10-22: 11–16 s na przepis z PDF ELI.
      let localCopy: string | undefined;
      if (this.localModel && this.coreLaw) {
        const liveCheck = asOf ? undefined : await this.checkCopyInEli(actInput);
        const local = this.verifyWithCoreLaw(call, actInput, asOf, liveCheck);
        if (!local.denied) {
          results.push({ tool_use_id: call.id, content: local.content });
          continue;
        }
        localCopy = local.denied;
      } else if (this.coreLaw && !asOf && process.env.LEX_CLOUD_LOCAL_COPY?.trim() !== "0") {
        const liveCheck = await this.checkCopyInEli(actInput);
        // ELI nie odpowiada: pobranie przepisu z ELI też się nie uda (a trwa 11–16 s), więc kopia
        // sprawdzona w ELI w ciągu FRESHNESS_MAX_AGE_MS, z informacją o niedostępności ELI.
        if (liveCheck?.state === "CURRENT" || liveCheck?.state === "UNREACHABLE") {
          const local = this.verifyWithCoreLaw(call, actInput, asOf, liveCheck);
          if (!local.denied) {
            results.push({ tool_use_id: call.id, content: local.content });
            continue;
          }
        }
      }
      const deny = (error: string, extra: Record<string, unknown> = {}) =>
        JSON.stringify({
          status: "DENIED",
          error,
          ...extra,
          ...(localCopy ? { localCopy } : {})
        });

      let resolvedAct: LegalActDescriptor | undefined;
      try {
        resolvedAct = this.resolver.resolve(actInput);
      } catch (error) {
        const reason =
          error instanceof LegalActResolutionError
            ? error.code
            : "LEGAL_ACT_RESOLUTION_FAILED";

        // Akty spoza rejestru: w źródle (Sejm ELI) z kontrolą aktualności, tak jak KC/KPC/KK/KPK.
        if (
          reason === "UNKNOWN_LEGAL_ACT" &&
          this.freshnessChecker
        ) {
          const described =
            await this.describeUnregisteredAct(
              actInput,
              typeof call.input.claim === "string"
                ? call.input.claim
                : ""
            );
          if (described.outage) {
            results.push({
              tool_use_id: call.id,
              content: await this.eliOutageFallback(
                call,
                actInput,
                asOf,
                described.outage,
                localCopy
              )
            });
            continue;
          }
          resolvedAct = described.act;
        }

        if (!resolvedAct) {
          this.resolverAudit.push({
            sequence: this.resolverAudit.length + 1,
            tool: TOOL_NAME,
            capability: "network",
            decision: "DENY",
            reason
          });
          results.push({
            tool_use_id: call.id,
            content: deny(reason)
          });
          continue;
        }
      }

      let freshness:
        | TemporalFreshnessResult
        | undefined;

      if (this.freshnessChecker) {
        freshness =
          await this.freshnessChecker.check(
            resolvedAct,
            {
              ...(asOf
                ? { asOf }
                : {}),
              ...(typeof call.input.claim ===
                "string"
                ? {
                    claim:
                      call.input.claim
                  }
                : {})
            }
          );

        const directTextStatus =
          freshness.status === "CURRENT" ||
          freshness.status === "HISTORICAL";
        const pdfTextStatus =
          freshness.status ===
            "CURRENT_TEXT_REQUIRES_PDF" ||
          freshness.status ===
            "HISTORICAL_TEXT_REQUIRES_PDF";
        // A Dz.U. reference of the act itself (an amending act: "Dz.U. 2026 poz. 507") says where the
        // act was published, not its wording in force: an act without a consolidated text of its own
        // is confirmed from its published text (live 2026-12-19: every turn citing an amendment's
        // Dz.U. ended BLOCKED on NO_CURRENT_CONSOLIDATED_TEXT).
        const journalOfTheActItself =
          call.input.kind === "journal" &&
          // Nor does its being published depend on whether it was in force on the day asked about.
          (freshness.status === "NO_CURRENT_CONSOLIDATED_TEXT" || freshness.status === "ACT_NOT_IN_FORCE_AT_DATE") &&
          typeof call.input.claim === "string" &&
          journalNamesEli(call.input.claim, resolvedAct.eli);
        const temporalStatusPermitsVerification =
          directTextStatus ||
          journalOfTheActItself ||
          (
            pdfTextStatus &&
            this.verifier.supportsPdf()
          );

        if (
          !temporalStatusPermitsVerification &&
          freshness.status === "SOURCE_METADATA_UNAVAILABLE"
        ) {
          results.push({
            tool_use_id: call.id,
            content: await this.eliOutageFallback(
              call,
              actInput,
              asOf,
              "ELI_UNAVAILABLE:TEMPORAL_SOURCE_METADATA_UNAVAILABLE",
              localCopy
            )
          });
          continue;
        }

        if (!temporalStatusPermitsVerification) {
          const reason =
            "TEMPORAL_" + freshness.status;
          if (process.env.LEX_MODEL_CALL_LOG === "1") {
            console.error(`TEMPORAL_DENY:${JSON.stringify({ claim: call.input.claim, act: call.input.act, asOf: asOf ?? null, resolved: resolvedAct.eli ?? null, status: freshness.status, reason: freshness.reason ?? null })}`);
          }

          this.resolverAudit.push({
            sequence:
              this.resolverAudit.length + 1,
            tool: TOOL_NAME,
            capability: "network",
            decision: "DENY",
            // The precise cause in the trail (an amendment touches the article, its impact
            // is unknown, a newer t.j.), so a blocked file says which.
            reason: freshness.reason ? `${reason}:${freshness.reason}` : reason
          });
          results.push({
            tool_use_id: call.id,
            content: JSON.stringify({
              status: "DENIED",
              error: reason,
              ...(localCopy ? { localCopy } : {}),
              freshness: {
                status: freshness.status,
                checkedAt:
                  freshness.checkedAt,
                currentEli:
                  freshness.currentEli ??
                  null,
                amendmentsAfter:
                  freshness.amendmentsAfter
                    .length,
                amendments: amendmentList(freshness),
                ...(freshness.articleChanges?.length ? { articleChanges: articleChangeList(freshness) } : {}),
                ...(freshness.unitUnchangedBy?.length ? { unitUnchangedBy: freshness.unitUnchangedBy } : {}),
          ...(freshness.unitUnchangedBy?.length ? { unitUnchangedBy: freshness.unitUnchangedBy } : {}),
                ...(freshness.transitionalProvisions?.length
                  ? {
                      // From the amending act itself: the rule for
                      // matters begun before the change, to apply instead of a memory of it.
                      transitionalProvisions: freshness.transitionalProvisions
                    }
                  : {}),
                reason:
                  freshness.reason ?? null
              }
            })
          });
          continue;
        }
      }

      const sourceUrl =
        freshness?.sourceUrl ??
        resolvedAct.sourceUrl;

      const result = await this.broker.execute({
        name: call.name,
        input: {
          claim: call.input.claim,
          kind: call.input.kind,
          toolCallId: call.id,
          url: sourceUrl,
          expectedTitle: resolvedAct.title,
          resolvedAct,
          ...(typeof call.input.quote === "string" && call.input.quote.trim() ? { quote: call.input.quote } : {}),
          ...(freshness
            ? { freshness }
            : {}),
          ...(freshness?.mode === "HISTORICAL"
            ? {
                temporalMode: "HISTORICAL",
                ...(freshness.requestedAsOf
                  ? {
                      asOf:
                        freshness.requestedAsOf
                    }
                  : {})
              }
            : {
                temporalMode: "CURRENT"
              })
        }
      });

      // Tekstu nie dało się pobrać z ELI (sieć, 5xx, 429, 403): awaria źródła, nie wynik.
      if (
        !result.ok &&
        /could not be fetched|returned HTTP (?!404\b)\d{3}|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|aborted|timeout/i.test(
          result.error ?? ""
        )
      ) {
        results.push({
          tool_use_id: call.id,
          content: await this.eliOutageFallback(
            call,
            actInput,
            asOf,
            "ELI_UNAVAILABLE:SOURCE_FETCH_FAILED",
            localCopy
          )
        });
        continue;
      }

      if (
        result.ok &&
        this.adoptAct
      ) {
        try {
          if (
            (JSON.parse(String(result.output ?? "")) as { status?: unknown })
              .status === "VERIFIED"
          ) {
            this.adoptAct({
              ...resolvedAct,
              eli:
                freshness?.currentEli ??
                resolvedAct.eli
            });
          }
        } catch {
          // Wynik bez JSON: nic do dołączenia.
        }
      }


      results.push({
        tool_use_id: call.id,
        content: result.ok
          ? String(result.output ?? "")
          : deny(result.error ?? "TOOL_FAILED")
      });
    }

    return results;
  }
}

export type LegalVerificationToolFactory = (
  ledger: VerificationLedger,
  context?: { localModel: boolean; offline?: boolean }
) => LegalVerificationToolRuntime;

/** JSON with sorted keys: the same input written in another key order is the same call. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((name) => `${JSON.stringify(name)}:${stableJson((value as Record<string, unknown>)[name])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const VERIFICATION_CONCURRENCY = 4;

/** Results in the order of the items, at most `limit` running at a time. */
async function runConcurrently<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      // With every answer from the kept copy nothing waits for the network: let the server's other requests in
      // between the provisions (they waited 6,7 s, 2026-12-22).
      await new Promise<void>((resolve) => setImmediate(resolve));
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
