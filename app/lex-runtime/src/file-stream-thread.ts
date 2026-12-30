import fs from "node:fs";
import tls from "node:tls";
import { Worker } from "node:worker_threads";

export type StreamRequest = {
  url: string;
  headers: Record<string, string>;
  target: string;
  /** Where the stream begins; the bytes up to `held` are on the disk already and are passed over. */
  from: number;
  held: number;
  size: number;
  etag: string | null;
  silentMs: number;
  chunk: number;
};
export type StreamEnd = { bytes: number; etag: string | null; error: Error | null; changed: boolean };

/**
 * One long download in a thread of its own, written to the disk there. A server closes a connection
 * nobody reads from for about a minute (NSA's file, measured 2026-12-30: 75 s without reading ended in
 * "terminated (UND_ERR_SOCKET)"), and the runtime's thread stops for as long over a base of a million
 * rulings: the download then fell back to its last place it can be taken up from, again and again.
 */
const THREAD = `
const { parentPort, workerData: w } = require("node:worker_threads");
const fs = require("node:fs");
const tls = require("node:tls");
if (w.ca) tls.setDefaultCACertificates(w.ca);
const stop = new AbortController();
let asked = false;
parentPort.on("message", () => { asked = true; stop.abort(); });
(async () => {
  let bytes = w.held, etag = null, changed = false, error = null, silent, late = false, held = [], waiting = 0;
  const touch = () => { clearTimeout(silent); silent = setTimeout(() => { late = true; stop.abort(); }, w.silentMs); };
  const write = () => {
    if (!waiting) return;
    fs.appendFileSync(w.target, Buffer.concat(held));
    bytes += waiting; held = []; waiting = 0;
    parentPort.postMessage({ bytes });
  };
  try {
    touch();
    const reply = await fetch(w.url, { headers: { ...w.headers, range: "bytes=" + w.from + "-", "accept-encoding": "identity" }, signal: stop.signal });
    if (!reply.ok) throw new Error("HTTP_" + reply.status + " " + w.url.slice(0, 120));
    const range = /bytes (\\d+)-\\d+\\/(\\d+)/.exec(reply.headers.get("content-range") || "");
    etag = reply.headers.get("etag");
    if (!reply.body || reply.status !== 206 || !range || Number(range[1]) !== w.from) throw new Error("NSA_FILE_RANGE: serwer nie oddał żądanej części pliku");
    changed = Number(range[2]) !== w.size || Boolean(w.etag && etag && etag !== w.etag);
    if (!changed) {
      let pass = w.held - w.from;
      for await (const piece of reply.body) {
        touch();
        parentPort.postMessage({});
        const fresh = piece.subarray(Math.min(pass, piece.length));
        pass -= piece.length - fresh.length;
        if (!fresh.length) continue;
        held.push(Buffer.from(fresh)); waiting += fresh.length;
        if (waiting >= w.chunk) write();
      }
    }
  } catch (reason) {
    if (!asked) error = late ? { message: "serwer przestał wysyłać plik" } : { message: String((reason && reason.message) || reason), code: reason && reason.cause && reason.cause.code };
  }
  clearTimeout(silent);
  try { write(); } catch (reason) { error = { message: String(reason.message), code: reason.code }; }
  stop.abort();
  parentPort.postMessage({ end: { bytes, etag, changed, error } });
  parentPort.close();
})();
`;

/** Runs until the stream ends, breaks or `goOn` says no; `moved` hears of every written piece. */
export function streamInThread(request: StreamRequest, goOn: () => boolean, moved: (bytes: number | null) => void): Promise<StreamEnd> {
  return new Promise((resolve) => {
    const worker = new Worker(THREAD, { eval: true, execArgv: [], workerData: { ...request, ca: tls.getCACertificates("default") } });
    let end: StreamEnd | null = null;
    let failed: Error | null = null;
    let asked = false;
    const ask = () => {
      if (asked || goOn()) return;
      asked = true;
      worker.postMessage("stop");
    };
    const watch = setInterval(ask, 1_000);
    worker.on("message", (message: { bytes?: number; end?: Omit<StreamEnd, "error"> & { error: { message: string; code?: string } | null } }) => {
      if (message.end) {
        const { error, ...rest } = message.end;
        end = { ...rest, error: error ? new TypeError(error.message, error.code ? { cause: { code: error.code } } : undefined) : null };
      } else moved(message.bytes ?? null);
      ask();
    });
    worker.on("error", (error) => { failed = error instanceof Error ? error : new Error(String(error)); });
    worker.on("exit", () => {
      clearInterval(watch);
      resolve(end ?? { bytes: fs.existsSync(request.target) ? fs.statSync(request.target).size : 0, etag: null, changed: false, error: failed ?? new Error("FILE_STREAM_THREAD_ENDED") });
    });
  });
}
