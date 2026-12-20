import {
  LegalSourceVerificationError,
  OfficialLegalSourceVerifier
} from "./legal-source-verifier.js";

const SOURCE_URL =
  "https://api.sejm.gov.pl/eli/acts/DU/1964/93/text.html";

async function fetchWithTimeout(
  input: string | URL,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    15_000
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

async function runAttempt() {
  const verifier = new OfficialLegalSourceVerifier(
    fetchWithTimeout
  );

  return verifier.verify({
    claim: "art. 5 KC",
    kind: "statute",
    url: SOURCE_URL,
    expectedTitle: "Kodeks cywilny",
    toolCallId: "g17-live-eli-art-5"
  });
}

function errorDetail(error: unknown): string {
  const parts: string[] = [];
  for (let current: unknown = error, depth = 0; current instanceof Error && depth < 4; current = current.cause, depth += 1) {
    parts.push(current.message);
  }
  return parts.join(" <- ").slice(0, 400);
}

let result: Awaited<ReturnType<typeof runAttempt>> | null = null;
let lastError: unknown = null;
let attempts = 0;

// A connection the source did not answer (GitHub runner -> eli.gov.pl timed out, run 50538969279)
// is tried again after a pause; 500 ms was too short for such a break.
const BACKOFF_MS = [5_000, 15_000, 30_000];
for (let attempt = 1; attempt <= BACKOFF_MS.length + 1; attempt += 1) {
  attempts = attempt;
  try {
    result = await runAttempt();
    if (result.matched === true && result.record.status === "VERIFIED") break;
  } catch (error) {
    lastError = error;
  }
  const wait = BACKOFF_MS[attempt - 1];
  if (wait !== undefined) await new Promise<void>((resolve) => setTimeout(resolve, wait));
}

// Every attempt failed only because the source did not serve the text (no answer, or an HTTP
// 404/408/429/5xx: api.sejm.gov.pl serves DU/1964/93 at some hours and not at others, run
// 50630308686 got 404 four times in 50 s), so no content was checked: a warning, not a block of
// the release (the verifier itself is covered offline); G17_STRICT=1 makes it a failure.
const SOURCE_UNAVAILABLE =
  /Connect Timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|UND_ERR_SOCKET|aborted|returned HTTP (?:404|408|429|5\d\d)\b/iu;
const networkOnly =
  !result &&
  lastError !== null &&
  SOURCE_UNAVAILABLE.test(errorDetail(lastError)) &&
  process.env.G17_STRICT !== "1";

const pass =
  result?.matched === true &&
  result.record.status === "VERIFIED" &&
  result.record.claim === "art. 5 KC" &&
  result.record.sourceUrl === SOURCE_URL &&
  result.record.sourceTier === "R1" &&
  result.record.verificationMethod === "web_fetch" &&
  Boolean(result.record.evidence);

process.stdout.write(
  JSON.stringify({
    gate: "G17_LIVE_OFFICIAL_SOURCE_PROBE",
    result: pass ? "PASS" : networkOnly ? "SOURCE_UNREACHABLE_WARNING" : "BLOCKED",
    source: SOURCE_URL,
    attempts,
    matched: result?.matched ?? false,
    verificationStatus: result?.record.status ?? null,
    sourceTier: result?.record.sourceTier ?? null,
    evidencePresent: Boolean(result?.record.evidence),
    ...(result?.record.status === "UNVERIFIED"
      ? {
          verificationEvidence:
            result.record.evidence
        }
      : {}),
    providerCredentialsRequired: false,
    modelProviderCallExecuted: false,
    ...(lastError && !result
      ? {
          error:
            lastError instanceof LegalSourceVerificationError
              ? lastError.code
              : lastError instanceof Error
                ? lastError.name
                : "UNKNOWN_ERROR",
          // What the fetch reported (HTTP status, refused connection, timeout): a block of
          // CI runner addresses by the source is told apart from a fault of the verifier.
          errorDetail: errorDetail(lastError)
        }
      : {})
  }, null, 2) + "\n"
);

if (!pass && networkOnly) {
  process.stdout.write(`::warning title=G17 live ELI::official source unreachable or not serving the text after ${attempts} attempts; content not checked\n`);
} else if (!pass) process.exitCode = 1;
