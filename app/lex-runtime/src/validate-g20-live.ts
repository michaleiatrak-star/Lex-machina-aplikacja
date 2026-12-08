import {
  OfficialLegalSourceVerifier
} from "./legal-source-verifier.js";
import {
  LocalPdfTextExtractor
} from "./pdf-text-extractor.js";
import {
  TemporalSourceFreshnessChecker
} from "./temporal-source-freshness.js";
import {
  LegalVerificationToolRuntime
} from "./verification-tool-runtime.js";
import {
  VerificationLedger
} from "./verification-ledger.js";

const sourceUrl =
  "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf";

async function fetchWithTimeout(
  input: string | URL,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    25_000
  );

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

const verifier =
  new OfficialLegalSourceVerifier(
    fetchWithTimeout,
    undefined,
    new LocalPdfTextExtractor()
  );

let result:
  | Awaited<
      ReturnType<
        typeof verifier.verify
      >
    >
  | null = null;
let lastError: unknown = null;
let attempts = 0;

for (
  let attempt = 1;
  attempt <= 2;
  attempt += 1
) {
  attempts = attempt;
  try {
    result = await verifier.verify({
      claim: "art. 5 KC",
      kind: "statute",
      url: sourceUrl,
      expectedTitle:
        "Kodeks cywilny",
      toolCallId:
        "g20-live-pdf"
    });
    break;
  } catch (error) {
    lastError = error;
  }
}

const ledger =
  new VerificationLedger();
const runtime =
  new LegalVerificationToolRuntime(
    ledger,
    verifier,
    undefined,
    new TemporalSourceFreshnessChecker(
      fetchWithTimeout
    )
  );

const [kkToolResult] =
  await runtime.runTools([{
    id:
      "g20-live-kk-190a",
    name:
      "verify_legal_reference",
    input: {
      claim:
        "art. 190a KK",
      kind:
        "statute",
      act:
        "KK"
    }
  }]);

let kkPayload:
  Record<string, unknown> =
    {};
try {
  kkPayload =
    JSON.parse(
      kkToolResult?.content ??
        "{}"
    ) as
      Record<string, unknown>;
} catch {
  kkPayload = {};
}

const kkEvidence =
  typeof kkPayload.evidence ===
    "string"
    ? kkPayload.evidence
    : "";
const kkSourceUrl =
  typeof kkPayload.sourceUrl ===
    "string"
    ? kkPayload.sourceUrl
    : "";

// Co ELI odpowiada temu komputerowi (runner CI bywa odrzucany inaczej niż przeglądarka): bez treści aktu.
const eliHosts: Record<string, unknown> = {};
for (const host of ["https://api.sejm.gov.pl/eli", "https://eli.gov.pl/api"]) {
  try {
    const response = await fetchWithTimeout(`${host}/acts/DU/1997/553`, { headers: { Accept: "application/json" } });
    const body = await response.text();
    eliHosts[host] = { status: response.status, type: response.headers.get("content-type"), bytes: body.length, head: body.slice(0, 80).replace(/\s+/gu, " ") };
  } catch (error) {
    eliHosts[host] = { error: (error instanceof Error ? error.message : String(error)).slice(0, 120) };
  }
}

const pass =
  result?.matched === true &&
  result.record.status ===
    "VERIFIED" &&
  result.record.sourceUrl ===
    sourceUrl &&
  result.record.verificationMethod ===
    "web_fetch_pdf" &&
  result.record.sourceFormat ===
    "PDF" &&
  Boolean(result.record.evidence) &&
  kkPayload.status ===
    "VERIFIED" &&
  /\bArt\.?\s+190a\b/iu.test(
    kkEvidence
  ) &&
  // The in-force t.j. of KK per ELI (it changes: 2025/383 -> 2026/1342), not a fixed number.
  /^https:\/\/api\.sejm\.gov\.pl\/eli\/acts\/DU\/\d{4}\/\d+\/text\.(?:html|pdf)/u.test(
    kkSourceUrl
  );

process.stdout.write(
  JSON.stringify({
    gate:
      "G20_LIVE_OFFICIAL_PDF_PROBE",
    result:
      pass ? "PASS" : "BLOCKED",
    sourceUrl,
    attempts,
    matched:
      result?.matched ?? false,
    verificationStatus:
      result?.record.status ?? null,
    verificationMethod:
      result?.record
        .verificationMethod ?? null,
    sourceFormat:
      result?.record
        .sourceFormat ?? null,
    sourceTier:
      result?.record
        .sourceTier ?? null,
    evidencePresent:
      Boolean(result?.record.evidence),
    kk190a: {
      status:
        kkPayload.status ??
        null,
      sourceUrl:
        kkSourceUrl ||
        null,
      sourceFormat:
        kkPayload.sourceFormat ??
        null,
      evidencePresent:
        Boolean(
          kkEvidence
        ),
      exactArticlePresent:
        /\bArt\.?\s+190a\b/iu.test(
          kkEvidence
        ),
      // Przyczyna odmowy (np. ELI_HTTP_403 albo strona zapory), bez niej log CI nie mówi, co odpowiedziało ELI.
      ...(kkPayload.error !== undefined
        ? { error: kkPayload.error, substituteError: kkPayload.substituteError ?? null }
        : {})
    },
    eliHosts,
    modelProviderCallExecuted:
      false,
    ...(lastError && !result
      ? {
          error:
            lastError instanceof Error
              ? lastError.name
              : "UNKNOWN_ERROR"
        }
      : {})
  }, null, 2) + "\n"
);

if (!pass) {
  process.exitCode = 1;
}
