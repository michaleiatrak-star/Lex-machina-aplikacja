import http from "node:http";
import https from "node:https";

/**
 * An answer whose headers hold a character HTTP does not allow: fetch refuses the whole answer,
 * browsers read it (Portal Orzeczeń, user 2026-12-29: "Response does not match the HTTP/1.1
 * protocol (Invalid header value char)" ended the check of the base).
 */
export function malformedHeader(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
  return /HPE_INVALID_HEADER_TOKEN|Invalid header value char/u.test(`${cause?.code ?? ""} ${cause?.message ?? ""} ${error instanceof Error ? error.message : ""}`);
}

/** One GET read with the lenient header parser; the certificate is checked as always. */
export function lenientGet(url: string, headers: HeadersInit | undefined, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https:") ? https : http;
    const request = client.get(url, { headers: { ...Object.fromEntries(new Headers(headers)), "accept-encoding": "identity" }, insecureHTTPParser: true, signal }, (reply) => {
      const chunks: Buffer[] = [];
      reply.on("data", (chunk: Buffer) => chunks.push(chunk));
      reply.on("error", reject);
      reply.on("end", () => {
        const kept = new Headers();
        for (let index = 0; index + 1 < reply.rawHeaders.length; index += 2) {
          try {
            kept.append(reply.rawHeaders[index]!, reply.rawHeaders[index + 1]!.replace(/[^\t\x20-\x7e\x80-\xff]/gu, ""));
          } catch {
            // A header no program can hold: the page is read without it.
          }
        }
        const status = reply.statusCode ?? 502;
        try {
          resolve(new Response([204, 205, 304].includes(status) ? null : new Uint8Array(Buffer.concat(chunks)), { status, headers: kept }));
        } catch (error) {
          reject(error as Error);
        }
      });
    });
    request.on("error", reject);
  });
}
