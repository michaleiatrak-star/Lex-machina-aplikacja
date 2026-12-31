import { citedSuperscripts } from "./superscripts.js";
import { signatureKey } from "./signature-key.js";
import { decisionDatesInEvidence, heldDecisions, type KnownDecision } from "./citation-identity.js";
import type { LegalActDescriptor } from "./legal-act-resolver.js";
import { compactActAbbreviations } from "./legal-act-abbreviations.js";
import {
  assertVerificationTierPolicy,
  type LegalSourceCrossCheckStatus,
  type LegalSourceProvenance,
  type LegalSourceTier
} from "./legal-source-policy.js";

export type VerificationKind =
  | "statute"
  | "journal"
  | "case"
  | "deadline"
  | "amount"
  | "interpretation";

export type VerificationStatus =
  | "VERIFIED"
  | "SUPPORTED"
  | "UNVERIFIED";

export type VerificationMethod =
  | "web_fetch"
  | "web_fetch_pdf"
  | "web_search"
  | "mcp_call"
  | "provider_tool"
  | "file_read";

// Najstarsze sprawdzenie aktualności t.j. w ELI, które jeszcze potwierdza brzmienie
// obowiązujące (relacje ELI są odświeżane raz dziennie).
export const FRESHNESS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type VerificationRecord = {
  claim: string;
  kind: VerificationKind;
  status: VerificationStatus;
  sourceUrl?: string;
  // sourceUrl z kotwicą do jednostki redakcyjnej (#page=N w PDF, id jednostki w HTML ELI).
  sourceAnchorUrl?: string;
  sourceTier?: LegalSourceTier;
  sourceProvenance?: LegalSourceProvenance;
  crossCheckStatus?: LegalSourceCrossCheckStatus;
  crossCheckUrl?: string;
  crossCheckTier?: "R1" | "R2A";
  fetchedAt: string;
  toolCallId?: string;
  verificationMethod?: VerificationMethod;
  temporalMode?: "CURRENT" | "HISTORICAL";
  temporalFreshnessStatus?: "CURRENT" | "HISTORICAL";
  freshnessCheckedAt?: string;
  currentEli?: string;
  // Amending acts in force after the consolidated text whose changes of this article the evidence
  // carries ("w brzmieniu nadanym ustawą … (Dz.U. 2026 poz. 1290)" names a source of this reading).
  amendedBy?: string[];
  asOf?: string;
  sourceFormat?: "TEXT" | "PDF";
  caseScope?:
    | "FULL_TEXT"
    | "EXACT_QUOTE"
    | "PROPOSITION_SUPPORT";
  caseSignature?: string;
  evidenceHash?: string;
  supportQuoteHash?: string;
  supportQuote?: string;
  evidence?: string;
  // Wordings the consolidated text prints for later (from its footnotes), with their dates.
  pendingWording?: Array<{ from: string | null; text: string }>;
  // NSA/WSA (CBOSA) material is kept as a dated snapshot and never promoted
  // to VERIFIED/SUPPORTED.
  verificationCeiling?: "SNAPSHOT_NO_PROMOTION";
  // A reading from a chosen country's database (national-rag): the act's number and the packages' abbreviations of it.
  nationalActs?: string[];
  // Źródło zastępcze przy BRAKU-AKTU w RZĘDZIE 1 (kanon E-3/E-4): RZĄD 2A daje VERIFIED,
  // RZĄD 2B najwyżej 🟨 KOTWICA URZĘDOWA (officialAnchor, status UNVERIFIED).
  substituteFor?: "R1";
  // Also a provision read in an official scan, the only published text of its act (no substituteFor).
  officialAnchor?: true;
  // Akt, którego aktualny t.j. sprawdzono (pamięć dowodowa wątku sprawdza go ponownie w ELI).
  actDescriptor?: LegalActDescriptor;
  // Interpretacja (EUREKA): status aktualności w dniu sprawdzenia, np. "Aktualna".
  interpretationStatus?: string;
  // Brzmienie z lokalnej kopii t.j. pobranej z ELI (RAG aplikacji), aktualność sprawdzona w ELI.
  retrieval?: "RAG";
};

function normalizeClaim(value: string): string {
  // Superscripts first: NFKC would turn "101²" into "1012".
  return compactActAbbreviations(citedSuperscripts(value)).normalize("NFKC")
    .toLocaleLowerCase("pl")
    .replace(/[.,;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// The Dz.U. position of a source text (".../eli/acts/DU/2026/1372/text.pdf" -> [2026, 1372]).
function journalPosition(url: string | undefined): [number, number] | null {
  const match = /\/DU\/(\d{4})\/(\d+)\b/u.exec(url ?? "");
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/**
 * A term of the provision put in the sentence's own case („oznaczone okoliczności” for "oznaczonych okoliczności",
 * live 2026-12-25: art. 473 § 1 KC read in ELI was shown as unverified): the same words in the same order, only
 * their endings differ. At most four words and no number, so a changed content is never one.
 */
export function inflectedPhrase(quote: string, evidence: string): boolean {
  const words = (value: string) => value.normalize("NFKC").toLocaleLowerCase("pl").match(/[\p{L}\p{N}]+/gu) ?? [];
  const wanted = words(quote);
  if (!wanted.length || wanted.length > 4 || /\p{N}/u.test(quote) || wanted.every((word) => word.length < 5)) return false;
  const sameWord = (left: string, right: string) => {
    if (left === right) return true;
    let shared = 0;
    while (shared < left.length && left[shared] === right[shared]) shared += 1;
    return shared >= 4 && left.length - shared <= 3 && right.length - shared <= 3;
  };
  const text = words(evidence);
  return text.some((_word, at) => wanted.every((word, offset) => text[at + offset] !== undefined && sameWord(word, text[at + offset]!)));
}

/**
 * A provision read in an older consolidated text after it was verified in a newer one
 * (live B02-P01: art. 119 KW verified in t.j. 2026/1372, then read in the superseded
 * t.j. 2023/2119, which prints the old and the new wording): the newer text's verification
 * stands; the older text's doubt is about a past state, not today's wording.
 */
export const QUOTE_NOT_IN_UNIT = "Podany cytat nie występuje w tej jednostce redakcyjnej tekstu jednolitego ELI.";
// The quote has words or numbers the provision does not have: it contradicts the text.
export const QUOTE_CONTRADICTS_UNIT = "Podany cytat nie występuje w tej jednostce redakcyjnej tekstu jednolitego ELI (inne słowa lub liczby niż w przepisie).";

function newerVerifiedSource(records: VerificationRecord[]): VerificationRecord | undefined {
  const last = records.at(-1);
  if (!last || last.status === "VERIFIED") return undefined;
  const lastPosition = journalPosition(last.sourceUrl);
  if (!lastPosition) return undefined;
  // A later call with a paraphrased quote ("od 2 do 15 lat" for "od lat 2 do 15", art. 280 § 1 KK,
  // user report 2026-11-11: the same words and numbers in another order) failed only on the quote:
  // the provision read from the same text stays verified. A quote with other words or numbers
  // (QUOTE_CONTRADICTS_UNIT, "od 2 do 12 lat") still wins over the earlier verification.
  const quoteOnly = last.evidence === QUOTE_NOT_IN_UNIT;
  return [...records].reverse().find((record) => {
    if (record.status !== "VERIFIED") return false;
    const position = journalPosition(record.sourceUrl);
    if (!position) return false;
    if (quoteOnly && position[0] === lastPosition[0] && position[1] === lastPosition[1]) return true;
    return position[0] > lastPosition[0] || (position[0] === lastPosition[0] && position[1] > lastPosition[1]);
  });
}

export class VerificationLedger {
  private readonly records = new Map<string, VerificationRecord[]>();

  add(record: VerificationRecord): void {
    if (!record.claim.trim()) {
      throw new Error("Verification claim cannot be empty.");
    }

    assertVerificationTierPolicy({
      status:
        record.status,
      ...(record.sourceTier
        ? {
            sourceTier:
              record.sourceTier
          }
        : {})
    });

    if (
      record.crossCheckStatus ===
        "CONFIRMED_R1_R2A" &&
      (
        !record.crossCheckUrl?.trim() ||
        (
          record.crossCheckTier !==
            "R1" &&
          record.crossCheckTier !==
            "R2A"
        )
      )
    ) {
      throw new Error(
        "Confirmed higher-tier cross-check requires R1/R2A tier and source URL."
      );
    }
    if (
      (record.status === "VERIFIED" ||
        record.status === "SUPPORTED") &&
      !record.sourceUrl?.trim()
    ) {
      throw new Error(
        "Verified/supported claims require a source URL."
      );
    }

    if (
      record.status === "SUPPORTED" &&
      (
        record.caseScope !==
          "PROPOSITION_SUPPORT" ||
        !record.caseSignature?.trim() ||
        !record.evidenceHash?.trim() ||
        !record.supportQuoteHash?.trim() ||
        !record.supportQuote?.trim()
      )
    ) {
      throw new Error(
        "Supported propositions require case signature, support quote and evidence hashes."
      );
    }

    const key = normalizeClaim(record.claim);
    const current = this.records.get(key) ?? [];
    current.push({ ...record });
    this.records.set(key, current);
  }

  find(claim: string): VerificationRecord[] {
    return [...(this.records.get(normalizeClaim(claim)) ?? [])];
  }

  latest(claim: string): VerificationRecord | undefined {
    const records = this.find(claim);
    if (records.length) return newerVerifiedSource(records) ?? records.at(-1);
    // "art. 187 § 1 pkt 3 KPC" without its own record: the verified paragraph's text holds its points.
    const paragraph = claim.replace(/\s+pkt\s*\d+[a-z]*/iu, "");
    if (paragraph === claim) return undefined;
    const parent = this.find(paragraph).at(-1);
    return parent?.status === "VERIFIED" ? parent : undefined;
  }

  all(): VerificationRecord[] {
    return [...this.records.values()].flatMap((records) => records);
  }

  // Signatures of the user's own proceeding (header of the case's documents, the user's
  // messages): the case file number, not a judgment cited as authority.
  private readonly caseFiles = new Set<string>();

  addCaseFileNumber(signature: string): void {
    const key = caseFileKey(signature);
    if (key) this.caseFiles.add(key);
  }

  caseFileNumbers(): string[] {
    return [...this.caseFiles];
  }

  // Signatures the case's materials or the user's messages name (a related or another
  // proceeding, often absent from the judgment databases): shown marked, never blocking.
  private readonly caseReferenceKeys = new Set<string>();

  addCaseReference(signature: string): void {
    const key = caseFileKey(signature);
    if (key) this.caseReferenceKeys.add(key);
  }

  caseReferences(): string[] {
    return [...this.caseReferenceKeys];
  }

  // Signatures found only as leads (SAOS, a web search, a legal portal): shown ⚠️ [NIEWERYFIKOWANE],
  // never "z materiałów sprawy", which names what the user or the case's files gave (live test
  // 2026-11-15: "SDI 7/12 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy]" from a web search hit).
  private readonly leadCaseKeys = new Set<string>();

  addLeadCase(signature: string): void {
    const key = caseFileKey(signature);
    if (key) {
      this.leadCaseKeys.add(key);
      this.caseReferenceKeys.add(key);
    }
  }

  leadCases(): string[] {
    return [...this.leadCaseKeys].filter((key) => !this.materialKeys.has(key));
  }

  // Signatures the user's words or the case's files name (registered with addMaterialCase).
  private readonly materialKeys = new Set<string>();

  addMaterialCase(signature: string): void {
    const key = caseFileKey(signature);
    if (key) {
      this.materialKeys.add(key);
      this.caseReferenceKeys.add(key);
    }
  }

  // Signatures an official database returned in this turn (search hits, fetched documents).
  private readonly retrievedCaseKeys = new Set<string>();

  addRetrievedCase(signature: string): void {
    const key = caseFileKey(signature);
    if (key) this.retrievedCaseKeys.add(key);
  }

  retrievedCases(): string[] {
    return [...this.retrievedCaseKeys];
  }

  // Days of the rulings under a signature, as a source gave them (citation-identity.ts): a real
  // signature written with another date is not a verified ruling.
  private readonly caseDates = new Map<string, KnownDecision[]>();

  addCaseDate(signature: string, decision: KnownDecision): void {
    const key = caseFileKey(signature);
    const held = this.caseDates.get(key) ?? [];
    if (key && !held.some((item) => item.date === decision.date)) this.caseDates.set(key, [...held, decision]);
  }

  knownDecisions(signature: string): KnownDecision[] {
    const key = signatureKey(signature);
    return [
      ...(this.caseDates.get(caseFileKey(signature)) ?? []),
      ...this.all()
        .filter((record) => record.kind === "case" && record.status === "VERIFIED" && (record.caseScope ?? "FULL_TEXT") === "FULL_TEXT" && record.caseSignature && signatureKey(record.caseSignature) === key)
        .flatMap((record) => decisionDatesInEvidence(record.evidence)),
      ...heldDecisions(signature)
    ];
  }

  /** The dates given by a source, for the file written later from this conversation. */
  sourcedCaseDates(): Array<{ signature: string } & KnownDecision> {
    return [...this.caseDates.entries()].flatMap(([signature, decisions]) => decisions.map((item) => ({ signature, ...item })));
  }

  // Values the case itself states (the user's messages, the case's documents): a fact of the
  // matter ("pozew o 48 000 zł"), not a statutory rate or term to verify.
  private readonly factAmounts = new Set<string>();

  private readonly amountOrigins = new Map<string, string>();

  /** `origin`: the announcement or calculation it comes from, kept in the case's memory (thread-figures.ts). */
  addFactAmount(key: string, origin?: string): void {
    if (!key) return;
    this.factAmounts.add(key);
    if (origin) this.amountOrigins.set(key, origin);
  }

  amountOrigin(key: string): string | undefined {
    return this.amountOrigins.get(key);
  }

  factAmountKeys(): string[] {
    return [...this.factAmounts];
  }
}

export const caseFileKey = signatureKey;