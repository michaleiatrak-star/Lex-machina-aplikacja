import { nfkcKeepingSuperscripts, htmlSuperscripts } from "./superscripts.js";
import { pageRenderer } from "./browser-render.js";
import { clearLawSourceSession, LAW_SOURCE_VERIFICATION_REQUIRED, lawSourceSessionHeaders, registerPageCheck } from "./eli/law-source-sessions.js";
import { requestWindowPage, WINDOW_READ_HOSTS, WINDOW_READ_WAIT_MS, windowPresent } from "./eli/law-source-window-pages.js";

// A bot check's own page answered with 200 (Cloudflare "Just a moment…", DataDome): small and with
// the check's markers. A page with a contact form's reCAPTCHA is not one.
const BOT_CHECK_PAGE = /<title>Just a moment\.\.\.<\/title>|cf-chl-|\/cdn-cgi\/challenge-platform\/|captcha-delivery\.com|Attention Required! \| Cloudflare/iu;
import { isBlockedHost } from "./blocked-jurisdictions.js";
import {
  createHash
} from "node:crypto";
import {
  lookup as dnsLookup
} from "node:dns/promises";
import https from "node:https";
import { decodeBody } from "./source-preview.js";
import {
  isIP
} from "node:net";
import {
  checkServerIdentity
} from "node:tls";

const DEFAULT_TIMEOUT_MS =
  12_000;
const DEFAULT_MAX_BYTES =
  1_500_000;
const DEFAULT_MAX_REDIRECTS =
  3;
const DEFAULT_MAX_TEXT_CHARS =
  250_000;

const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "application/json",
  "application/xml",
  "text/xml",
  // An opinion, a commentary or a court's PDF on a research page: text read locally.
  "application/pdf",
  // A bar's code of ethics or a disciplinary ruling published as a Word file (live case: the
  // KEA from ora-warszawa.com.pl was refused as .doc).
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text"
] as const;

const REDIRECT_STATUSES =
  new Set([
    301,
    302,
    303,
    307,
    308
  ]);

export type AuxiliaryDnsAddress = {
  address: string;
  family:
    | 4
    | 6;
};

export type AuxiliaryDnsResolver = (
  hostname: string
) => Promise<
  AuxiliaryDnsAddress[]
>;

export type AuxiliaryResolvedTarget = {
  url: URL;
  address: string;
  family:
    | 4
    | 6;
  // Further public addresses of the host, tried when a connection fails
  // (an IPv6 answer first on a machine without IPv6).
  fallbacks?: AuxiliaryDnsAddress[];
  // The session of the browser window in which the user passed the page's bot check.
  headers?: Record<string, string>;
};

export type AuxiliaryTransportResponse = {
  statusCode: number;
  contentType?: string;
  location?: string;
  body: Uint8Array;
};

export type AuxiliaryTransport = (
  target:
    AuxiliaryResolvedTarget,
  options: {
    timeoutMs: number;
    maxBytes: number;
  }
) => Promise<
  AuxiliaryTransportResponse
>;

export type AuxiliarySourceFetchResult = {
  requestedUrl: string;
  finalUrl: string;
  contentType: string;
  bytes: number;
  sha256: string;
  fetchedAt: string;
  text: string;
  publishedAt?: string;
  updatedAt?: string;
  redirectCount: number;
};

export class AuxiliarySourceFetchError
  extends Error {
  constructor(
    message: string,
    readonly code:
      | "AUX_SOURCE_URL_INVALID"
      | "AUX_SOURCE_HOST_FORBIDDEN"
      | "AUX_SOURCE_JURISDICTION_BLOCKED"
      | "AUX_SOURCE_DNS_FAILED"
      | "AUX_SOURCE_DNS_PRIVATE"
      | "AUX_SOURCE_REDIRECT_LIMIT"
      | "AUX_SOURCE_REDIRECT_INVALID"
      | "AUX_SOURCE_TIMEOUT"
      | "AUX_SOURCE_HTTP_FAILED"
      | "AUX_SOURCE_BROWSER_CHECK"
      | "AUX_SOURCE_TOO_LARGE"
      | "AUX_SOURCE_CONTENT_TYPE_UNSUPPORTED"
      | "AUX_SOURCE_EMPTY"
  ) {
    super(message);
    this.name =
      "AuxiliarySourceFetchError";
  }
}

function ipv4Octets(
  address: string
): number[] | null {
  const parts =
    address.split(".");
  if (
    parts.length !== 4
  ) {
    return null;
  }
  const octets =
    parts.map(
      (part) =>
        Number(part)
    );
  if (
    octets.some(
      (value) =>
        !Number.isInteger(
          value
        ) ||
        value < 0 ||
        value > 255
    )
  ) {
    return null;
  }
  return octets;
}

export function isPublicInternetAddress(
  address: string
): boolean {
  const family =
    isIP(address);

  if (family === 4) {
    const octets =
      ipv4Octets(
        address
      );
    if (!octets) {
      return false;
    }
    const [
      a = 0,
      b = 0,
      c = 0
    ] = octets;

    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (
        a === 100 &&
        b >= 64 &&
        b <= 127
      ) ||
      (
        a === 169 &&
        b === 254
      ) ||
      (
        a === 172 &&
        b >= 16 &&
        b <= 31
      ) ||
      (
        a === 192 &&
        b === 0 &&
        c === 0
      ) ||
      (
        a === 192 &&
        b === 168
      ) ||
      (
        a === 192 &&
        b === 0 &&
        c === 2
      ) ||
      (
        a === 198 &&
        (
          b === 18 ||
          b === 19
        )
      ) ||
      (
        a === 198 &&
        b === 51 &&
        c === 100
      ) ||
      (
        a === 203 &&
        b === 0 &&
        c === 113
      ) ||
      a >= 224
    ) {
      return false;
    }

    return true;
  }

  if (family === 6) {
    const lower =
      address.toLocaleLowerCase(
        "en"
      );

    // Conservative public IPv6 gate: currently routable global
    // unicast is within 2000::/3. This also excludes loopback,
    // unspecified, ULA, link-local, multicast and IPv4-mapped forms.
    if (
      !lower.startsWith("2") &&
      !lower.startsWith("3")
    ) {
      return false;
    }

    if (
      lower.startsWith(
        "2001:db8:"
      ) ||
      lower ===
        "2001:db8::"
    ) {
      return false;
    }

    return true;
  }

  return false;
}

function forbiddenHostname(
  hostname: string
): boolean {
  const lower =
    hostname
      .toLocaleLowerCase(
        "en"
      )
      .replace(/\.$/u, "");

  return (
    (
      lower.startsWith("[") &&
      lower.endsWith("]")
    ) ||
    lower === "localhost" ||
    lower.endsWith(
      ".localhost"
    ) ||
    lower.endsWith(
      ".local"
    ) ||
    lower.endsWith(
      ".internal"
    ) ||
    lower.endsWith(
      ".home"
    ) ||
    isIP(lower) !== 0
  );
}

export function parseAuxiliarySourceUrl(
  raw: string
): URL {
  let url: URL;
  try {
    url =
      new URL(raw);
  } catch {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source URL is invalid.",
      "AUX_SOURCE_URL_INVALID"
    );
  }

  if (
    raw.length >
      4096 ||
    /\[(?:LM)?PII:/iu.test(
      raw
    ) ||
    /\[(?:DOCUMENT|CASE KNOWLEDGE|FIRM KNOWLEDGE)\s/iu.test(
      raw
    )
  ) {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source URL contains protected context or exceeds the allowed length.",
      "AUX_SOURCE_URL_INVALID"
    );
  }

  if (
    url.protocol !==
      "https:" ||
    url.username ||
    url.password ||
    (
      url.port &&
      url.port !== "443"
    ) ||
    !url.hostname ||
    forbiddenHostname(
      url.hostname
    )
  ) {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source requires credential-free public HTTPS on port 443 and a DNS hostname.",
      "AUX_SOURCE_HOST_FORBIDDEN"
    );
  }
  if (isBlockedHost(url.hostname)) {
    throw new AuxiliarySourceFetchError(
      "Jurisdiction is outside Lex Machina (technical block).",
      "AUX_SOURCE_JURISDICTION_BLOCKED"
    );
  }

  return url;
}

async function defaultResolver(
  hostname: string
): Promise<
  AuxiliaryDnsAddress[]
> {
  try {
    const values =
      await dnsLookup(
        hostname,
        {
          all: true,
          verbatim: true
        }
      );

    return values
      .filter(
        (
          value
        ): value is {
          address: string;
          family: 4 | 6;
        } =>
          value.family ===
            4 ||
          value.family ===
            6
      )
      .map(
        (value) => ({
          address:
            value.address,
          family:
            value.family
        })
      );
  } catch {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source DNS lookup failed.",
      "AUX_SOURCE_DNS_FAILED"
    );
  }
}

export async function resolveAuxiliarySourceTarget(
  raw: string,
  resolver:
    AuxiliaryDnsResolver =
      defaultResolver
): Promise<
  AuxiliaryResolvedTarget
> {
  const url =
    parseAuxiliarySourceUrl(
      raw
    );

  let addresses:
    AuxiliaryDnsAddress[];
  try {
    addresses =
      await resolver(
        url.hostname
      );
  } catch (error) {
    if (
      error instanceof
        AuxiliarySourceFetchError
    ) {
      throw error;
    }
    throw new AuxiliarySourceFetchError(
      "Auxiliary source DNS lookup failed.",
      "AUX_SOURCE_DNS_FAILED"
    );
  }

  if (
    addresses.length === 0
  ) {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source DNS returned no addresses.",
      "AUX_SOURCE_DNS_FAILED"
    );
  }

  if (
    addresses.some(
      (entry) =>
        !isPublicInternetAddress(
          entry.address
        )
    )
  ) {
    throw new AuxiliarySourceFetchError(
      "Auxiliary source DNS resolved to a non-public address.",
      "AUX_SOURCE_DNS_PRIVATE"
    );
  }

  // Pin the selected public address into the actual HTTPS connection.
  // Re-resolution is performed for every redirect.
  const selected =
    addresses[0]!;

  return {
    url,
    address:
      selected.address,
    family:
      selected.family,
    ...(addresses.length > 1
      ? { fallbacks: addresses.slice(1) }
      : {})
  };
}

function headerString(
  value:
    | string
    | string[]
    | undefined
): string | undefined {
  if (
    Array.isArray(value)
  ) {
    return value[0];
  }
  return value;
}

const defaultTransport:
  AuxiliaryTransport =
    async (
      target,
      options
    ) =>
      await new Promise(
        (
          resolve,
          reject
        ) => {
          let settled =
            false;

          const fail = (
            error:
              unknown
          ) => {
            if (settled) {
              return;
            }
            settled = true;
            reject(error);
          };

          const request =
            https.request(
              {
                protocol:
                  "https:",
                hostname:
                  target.address,
                family:
                  target.family,
                port: 443,
                method: "GET",
                path:
                  target.url
                    .pathname +
                  target.url
                    .search,
                servername:
                  target.url
                    .hostname,
                rejectUnauthorized:
                  true,
                checkServerIdentity:
                  (
                    _hostname,
                    certificate
                  ) =>
                    checkServerIdentity(
                      target.url
                        .hostname,
                      certificate
                    ),
                headers: {
                  Host:
                    target.url
                      .hostname,
                  Accept:
                    "text/html,application/xhtml+xml,text/plain,application/json,application/xml,text/xml;q=0.9,*/*;q=0.1",
                  "Accept-Encoding":
                    "identity",
                  "User-Agent":
                    "Lex-Machina/0.1.7 AuxiliaryLegalResearch",
                  ...(target.headers?.cookie ? { Cookie: target.headers.cookie } : {}),
                  ...(target.headers?.["user-agent"] ? { "User-Agent": target.headers["user-agent"] } : {})
                }
              },
              (response) => {
                const chunks:
                  Buffer[] =
                  [];
                let bytes = 0;

                response.on(
                  "data",
                  (
                    chunk:
                      Buffer
                  ) => {
                    bytes +=
                      chunk.length;
                    if (
                      bytes >
                      options
                        .maxBytes
                    ) {
                      response.destroy();
                      request.destroy();
                      fail(
                        new AuxiliarySourceFetchError(
                          "Auxiliary source exceeded the response byte limit.",
                          "AUX_SOURCE_TOO_LARGE"
                        )
                      );
                      return;
                    }
                    chunks.push(
                      chunk
                    );
                  }
                );

                response.on(
                  "error",
                  fail
                );

                response.on(
                  "end",
                  () => {
                    if (settled) {
                      return;
                    }
                    settled =
                      true;
                    resolve({
                      statusCode:
                        response
                          .statusCode ??
                        0,
                      ...(headerString(
                        response
                          .headers[
                          "content-type"
                        ]
                      )
                        ? {
                            contentType:
                              headerString(
                                response
                                  .headers[
                                  "content-type"
                                ]
                              )!
                          }
                        : {}),
                      ...(headerString(
                        response
                          .headers
                          .location
                      )
                        ? {
                            location:
                              headerString(
                                response
                                  .headers
                                  .location
                              )!
                          }
                        : {}),
                      body:
                        Buffer.concat(
                          chunks
                        )
                    });
                  }
                );
              }
            );

          request.setTimeout(
            options.timeoutMs,
            () => {
              request.destroy();
              fail(
                new AuxiliarySourceFetchError(
                  "Auxiliary source request timed out.",
                  "AUX_SOURCE_TIMEOUT"
                )
              );
            }
          );
          // setTimeout above fires only on an idle socket: a server dripping bytes slowly kept
          // the turn waiting. The whole response gets the same deadline.
          const deadline = setTimeout(() => {
            request.destroy();
            fail(new AuxiliarySourceFetchError("Auxiliary source request exceeded its deadline.", "AUX_SOURCE_TIMEOUT"));
          }, options.timeoutMs);
          deadline.unref?.();
          request.on("close", () => clearTimeout(deadline));

          request.on(
            "error",
            (error) => {
              if (settled) {
                return;
              }
              fail(
                error instanceof
                  AuxiliarySourceFetchError
                  ? error
                  : new AuxiliarySourceFetchError(
                      "Auxiliary source HTTPS request failed.",
                      "AUX_SOURCE_HTTP_FAILED"
                    )
              );
            }
          );

          request.end();
        }
      );

function supportedContentType(
  value: string
): boolean {
  const normalized =
    value
      .split(";")[0]
      ?.trim()
      .toLocaleLowerCase(
        "en"
      ) ??
    "";

  return ALLOWED_CONTENT_TYPES
    .includes(
      normalized as
        (typeof ALLOWED_CONTENT_TYPES)[number]
    );
}

function decodeEntities(
  value: string
): string {
  return value
    .replace(
      /&nbsp;|&#160;/giu,
      " "
    )
    .replace(
      /&amp;/giu,
      "&"
    )
    .replace(
      /&lt;/giu,
      "<"
    )
    .replace(
      /&gt;/giu,
      ">"
    )
    .replace(
      /&quot;/giu,
      "\""
    )
    .replace(
      /&#39;|&apos;/giu,
      "'"
    );
}

function textFromBody(
  body: Uint8Array,
  contentType: string,
  maxChars: number
): string {
  const raw =
    decodeBody(Buffer.from(body), contentType);

  if (
    contentType
      .toLocaleLowerCase(
        "en"
      )
      .includes(
        "html"
      )
  ) {
    return nfkcKeepingSuperscripts(decodeEntities(
      htmlSuperscripts(raw)
        .replace(
          /<script\b[^>]*>[\s\S]*?<\/script>/giu,
          " "
        )
        .replace(
          /<style\b[^>]*>[\s\S]*?<\/style>/giu,
          " "
        )
        .replace(
          /<\s*(?:br\b[^>]*|\/?(?:p|div|li|tr|td|th|h[1-6]|section|article|main|header|footer)\b[^>]*)>/giu,
          "\n"
        )
        .replace(
          /<[^>]+>/gu,
          " "
        )
    ))
      .replace(
        /[ \t\f\v]+/gu,
        " "
      )
      .replace(
        / *\n */gu,
        "\n"
      )
      .replace(
        /\n{3,}/gu,
        "\n\n"
      )
      .trim()
      .slice(
        0,
        maxChars
      );
  }

  return raw
    .normalize(
      "NFKC"
    )
    .trim()
    .slice(
      0,
      maxChars
    );
}

function normalizedDate(
  value:
    string | undefined
): string | undefined {
  if (!value) {
    return undefined;
  }
  const candidate =
    value.trim();
  const parsed =
    new Date(candidate);
  if (
    Number.isNaN(
      parsed.getTime()
    )
  ) {
    return undefined;
  }
  return parsed
    .toISOString()
    .slice(0, 10);
}

function firstMatch(
  html: string,
  expressions:
    RegExp[]
): string | undefined {
  for (
    const expression
    of expressions
  ) {
    const match =
      expression.exec(
        html
      );
    const value =
      match?.[1];
    if (value) {
      return value;
    }
  }
  return undefined;
}

export function extractAuxiliarySourceDates(
  body: Uint8Array,
  contentType: string
): {
  publishedAt?: string;
  updatedAt?: string;
} {
  if (
    !contentType
      .toLocaleLowerCase(
        "en"
      )
      .includes(
        "html"
      )
  ) {
    return {};
  }

  const html =
    decodeBody(Buffer.from(body), contentType)
      .slice(
        0,
        500_000
      );

  const publishedAt =
    normalizedDate(
      firstMatch(
        html,
        [
          /<meta[^>]+(?:property|name)=["']article:published_time["'][^>]+content=["']([^"']+)["'][^>]*>/iu,
          /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']article:published_time["'][^>]*>/iu,
          /"datePublished"\s*:\s*"([^"]+)"/iu
        ]
      )
    );

  const updatedAt =
    normalizedDate(
      firstMatch(
        html,
        [
          /<meta[^>]+(?:property|name)=["']article:modified_time["'][^>]+content=["']([^"']+)["'][^>]*>/iu,
          /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']article:modified_time["'][^>]*>/iu,
          /"dateModified"\s*:\s*"([^"]+)"/iu
        ]
      )
    );

  return {
    ...(publishedAt
      ? {
          publishedAt
        }
      : {}),
    ...(updatedAt
      ? {
          updatedAt
        }
      : {})
  };
}

// A PDF research source as text, extracted locally (never sent anywhere); a scan without a
// text layer gives no text (AUX_SOURCE_EMPTY).
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const ODT_TYPE = "application/vnd.oasis.opendocument.text";

async function officeText(body: Uint8Array, contentType: string, maxChars: number): Promise<string> {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  try {
    if (type === DOCX_TYPE || type === ODT_TYPE) {
      const { LocalOfficeDocumentTextExtractor } = await import("./office-document-extractor.js");
      const text = await new LocalOfficeDocumentTextExtractor().extract(new Uint8Array(body), type);
      return nfkcKeepingSuperscripts(text).replace(/[ \t]+/g, " ").trim().slice(0, maxChars);
    }
    return legacyWordText(body).slice(0, maxChars);
  } catch {
    return "";
  }
}

/**
 * Text of a Word 97-2003 (.doc) file: its WordDocument stream keeps the text as UTF-16LE or as
 * 8-bit cp1250 runs. Runs of readable words are kept; the binary structure around them is not.
 * Auxiliary research text only (R3), never a verified source.
 */
export function legacyWordText(body: Uint8Array): string {
  const readable = /[\p{L}\p{N}§][\p{L}\p{N}\p{P}\p{Zs}§\r\n\t]{30,}/gu;
  const runs = (text: string) => [...text.matchAll(readable)].map((match) => match[0].replace(/\r/g, "\n").trim()).filter((run) => /\p{L}{3,}/u.test(run));
  const wide = runs(new TextDecoder("utf-16le").decode(body));
  const narrow = runs(new TextDecoder("windows-1250").decode(body));
  const letters = (items: string[]) => items.join("").replace(/[^\p{L}]/gu, "").length;
  return nfkcKeepingSuperscripts((letters(wide) >= letters(narrow) ? wide : narrow).join("\n")).trim();
}

async function pdfText(body: Uint8Array, maxChars: number): Promise<string> {
  try {
    const { LocalPdfTextExtractor } = await import("./pdf-text-extractor.js");
    const extracted = await new LocalPdfTextExtractor(undefined, { raised: true }).extract(new Uint8Array(body));
    return nfkcKeepingSuperscripts(extracted.text).replace(/[ \t]+/g, " ").trim().slice(0, maxChars);
  } catch {
    return "";
  }
}

// Read through the browser when the HTML gives less text than this (a JavaScript application's frame).
const RENDER_BELOW_CHARS = 600;
const RENDERED_MIN_CHARS = 200;
// What the browser shows instead of the page: a bot check, not the source's text.
const RENDERED_CHECK_PAGE = /nietypowy ruch|przepisać kod z obrazka|captcha|Just a moment|Verifying (?:you are human|your request)|Attention Required|access denied|dostęp zablokowany/iu;

export class SafeAuxiliarySourceFetcher {
  constructor(
    private readonly resolver:
      AuxiliaryDnsResolver =
        defaultResolver,
    private readonly transport:
      AuxiliaryTransport =
        defaultTransport,
    private readonly now:
      () => string =
        () =>
          new Date()
            .toISOString(),
    private readonly limits: {
      timeoutMs: number;
      maxBytes: number;
      maxRedirects: number;
      maxTextChars: number;
    } = {
      timeoutMs:
        DEFAULT_TIMEOUT_MS,
      maxBytes:
        DEFAULT_MAX_BYTES,
      maxRedirects:
        DEFAULT_MAX_REDIRECTS,
      maxTextChars:
        DEFAULT_MAX_TEXT_CHARS
    }
  ) {}

  // A refused or unreachable address moves to the host's next one; HTTP
  // statuses, limits and timeouts are answers and end the attempt.
  private async connect(
    target: AuxiliaryResolvedTarget
  ): Promise<AuxiliaryTransportResponse> {
    const { fallbacks = [], ...first } = target;
    const candidates = [first, ...fallbacks.map((entry) => ({ ...first, ...entry }))];
    for (let index = 0; ; index += 1) {
      try {
        return await this.transport(
          candidates[index]!,
          {
            timeoutMs:
              this.limits
                .timeoutMs,
            maxBytes:
              this.limits
                .maxBytes
          }
        );
      } catch (error) {
        const connectionFailed =
          error instanceof AuxiliarySourceFetchError &&
          error.code === "AUX_SOURCE_HTTP_FAILED";
        if (!connectionFailed || index + 1 >= candidates.length) {
          throw error;
        }
      }
    }
  }

  /**
   * The page as the server sends it; a page built by JavaScript (its HTML only a frame), an empty
   * one or one behind a bot check is read again through the browser on this computer (Chromium in
   * Docker next to the local SearXNG, browser-render.ts) when it runs. Public hosts only.
   */
  async fetch(
    rawUrl: string
  ): Promise<
    AuxiliarySourceFetchResult
  > {
    try {
      const direct = await this.fetchDirect(rawUrl);
      if (/html/iu.test(direct.contentType) && direct.text.length < RENDER_BELOW_CHARS) {
        const rendered = await this.viaBrowser(direct.finalUrl, direct.redirectCount).catch(() => null);
        if (rendered && rendered.text.length > direct.text.length) return rendered;
      }
      return direct;
    } catch (error) {
      if (error instanceof AuxiliarySourceFetchError && (error.code === "AUX_SOURCE_BROWSER_CHECK" || error.code === "AUX_SOURCE_EMPTY")) {
        const rendered = await this.viaBrowser(parseAuxiliarySourceUrl(rawUrl).toString(), 0).catch(() => null);
        if (rendered) return rendered;
      }
      throw error;
    }
  }

  private async viaBrowser(url: string, redirectCount: number): Promise<AuxiliarySourceFetchResult | null> {
    const renderer = pageRenderer();
    if (!renderer) return null;
    // The same rule as a direct read: only a public host, before and after the browser's redirects.
    await resolveAuxiliarySourceTarget(url, this.resolver);
    const page = await renderer.render(url);
    if (!page || page.text.length < RENDERED_MIN_CHARS || RENDERED_CHECK_PAGE.test(page.text.slice(0, 3000))) return null;
    const finalUrl = parseAuxiliarySourceUrl(page.finalUrl).toString();
    await resolveAuxiliarySourceTarget(finalUrl, this.resolver);
    const text = page.text.slice(0, this.limits.maxTextChars);
    const body = Buffer.from(text, "utf8");
    return {
      requestedUrl: url,
      finalUrl,
      contentType: "text/html",
      bytes: body.byteLength,
      sha256: createHash("sha256").update(body).digest("hex"),
      fetchedAt: this.now(),
      text,
      redirectCount
    };
  }

  private async fetchDirect(
    rawUrl: string
  ): Promise<
    AuxiliarySourceFetchResult
  > {
    const requested =
      parseAuxiliarySourceUrl(
        rawUrl
      )
        .toString();
    let current =
      requested;
    let redirectCount =
      0;

    while (true) {
      const resolved =
        await resolveAuxiliarySourceTarget(
          current,
          this.resolver
        );
      const session = lawSourceSessionHeaders(resolved.url.hostname);
      const target = session ? { ...resolved, headers: session } : resolved;
      let response =
        await this.connect(
          target
        );
      const isCheck = (answer: AuxiliaryTransportResponse) =>
        [401, 403, 429, 503].includes(answer.statusCode) ||
        (answer.statusCode >= 200 && answer.statusCode < 300 && answer.body.byteLength < 60_000 && BOT_CHECK_PAGE.test(new TextDecoder().decode(answer.body.subarray(0, 20_000))));
      // These sources refuse the server even with the window's cookies: the user's window reads the page.
      const windowHost = resolved.url.hostname.toLowerCase();
      if (isCheck(response) && WINDOW_READ_HOSTS.has(windowHost) && windowPresent(windowHost)) {
        const page = await requestWindowPage(windowHost, resolved.url.toString(), WINDOW_READ_WAIT_MS).catch(() => null);
        if (page) response = { statusCode: page.status, contentType: page.contentType, body: Buffer.from(page.body) };
      }
      // A bot check (Cloudflare, DataDome, a firewall) instead of the page: the user passes it in
      // the application's window; this page's host becomes a source with a check for this run.
      if (isCheck(response)) {
        if (session) clearLawSourceSession(resolved.url.hostname);
        registerPageCheck(current);
        throw new AuxiliarySourceFetchError(
          `${LAW_SOURCE_VERIFICATION_REQUIRED}:${resolved.url.hostname}`,
          "AUX_SOURCE_BROWSER_CHECK"
        );
      }

      if (
        REDIRECT_STATUSES.has(
          response.statusCode
        )
      ) {
        if (
          !response.location
        ) {
          throw new AuxiliarySourceFetchError(
            "Auxiliary source redirect is missing Location.",
            "AUX_SOURCE_REDIRECT_INVALID"
          );
        }
        if (
          redirectCount >=
          this.limits
            .maxRedirects
        ) {
          throw new AuxiliarySourceFetchError(
            "Auxiliary source exceeded the redirect limit.",
            "AUX_SOURCE_REDIRECT_LIMIT"
          );
        }

        let redirected:
          URL;
        try {
          redirected =
            new URL(
              response.location,
              target.url
            );
        } catch {
          throw new AuxiliarySourceFetchError(
            "Auxiliary source redirect URL is invalid.",
            "AUX_SOURCE_REDIRECT_INVALID"
          );
        }

        // A public page that redirects to its http address is read over https; the plain address is never opened.
        if (redirected.protocol === "http:" && redirected.port === "") redirected.protocol = "https:";
        try {
          current = parseAuxiliarySourceUrl(redirected.toString()).toString();
        } catch (error) {
          // The page sent us to an address that is not opened: the source is out of reach. The address asked for was
          // a proper one, so this is no policy refusal of the turn (a lease's step was held by it, live 2026-12-27).
          if (error instanceof AuxiliarySourceFetchError && error.code === "AUX_SOURCE_HOST_FORBIDDEN") {
            throw new AuxiliarySourceFetchError("Auxiliary source redirects to an address that is not opened.", "AUX_SOURCE_REDIRECT_INVALID");
          }
          throw error;
        }
        redirectCount +=
          1;
        continue;
      }

      if (
        response.statusCode <
          200 ||
        response.statusCode >=
          300
      ) {
        throw new AuxiliarySourceFetchError(
          "Auxiliary source returned HTTP " +
            response.statusCode +
            ".",
          "AUX_SOURCE_HTTP_FAILED"
        );
      }

      if (
        response.body
          .byteLength >
        this.limits.maxBytes
      ) {
        throw new AuxiliarySourceFetchError(
          "Auxiliary source exceeded the response byte limit.",
          "AUX_SOURCE_TOO_LARGE"
        );
      }

      const contentType =
        response
          .contentType
          ?.trim();
      if (
        !contentType ||
        !supportedContentType(
          contentType
        )
      ) {
        throw new AuxiliarySourceFetchError(
          "Auxiliary source content type is not allowed for research retrieval.",
          "AUX_SOURCE_CONTENT_TYPE_UNSUPPORTED"
        );
      }

      const text = /application\/pdf/iu.test(contentType)
        ? await pdfText(response.body, this.limits.maxTextChars)
        : /msword|wordprocessingml|opendocument\.text/iu.test(contentType)
          ? await officeText(response.body, contentType, this.limits.maxTextChars)
          : textFromBody(
            response.body,
            contentType,
            this.limits
              .maxTextChars
          );
      if (!text) {
        throw new AuxiliarySourceFetchError(
          "Auxiliary source returned no readable text.",
          "AUX_SOURCE_EMPTY"
        );
      }

      const dates =
        extractAuxiliarySourceDates(
          response.body,
          contentType
        );

      return {
        requestedUrl:
          requested,
        finalUrl:
          target.url
            .toString(),
        contentType,
        bytes:
          response.body
            .byteLength,
        sha256:
          createHash(
            "sha256"
          )
            .update(
              response.body
            )
            .digest(
              "hex"
            ),
        fetchedAt:
          this.now(),
        text,
        ...dates,
        redirectCount
      };
    }
  }
}
