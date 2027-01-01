// Builds the core-law copy shipped with the installers: every act the act maps of the bundled
// corpus name (the RAG of Polish law), read from the Sejm ELI API by the application's own
// CoreLawIndex, newer consolidated texts and amendments after them included. An existing seed
// directory is updated, not rebuilt: only what ELI changed since is read again.
//
//   node dist/core-law-seed-build.js <corpus> <seed-dir> [--max-minutes N] [--full-catalog]
//     [--ocr-pages <dir>] [--ocr-read] [--only DU/1962/238,...]
//
// Scans take their pages from --ocr-pages (core-law-ocr/ in the repository). A new scan is added once,
// on a computer with the OCR engine (LEX_OCR_PYTHON): the same command with --ocr-read and --only.
// Exit code 0 also when some acts have no text in ELI (scans not read yet): the installed
// application reads those itself with its local OCR.
import fs from "node:fs";
import path from "node:path";
import { CoreLawIndex, extractCoreActs, isRepealedStatus, needsAnchorUpgrade } from "./core-law-index.js";
import { refreshEliCatalog } from "./eli-catalog.js";
import { prefetchingFetch } from "./eli/prefetch.js";
import { LocalPaddleOcrEngine } from "./ocr/paddle-ocr-engine.js";
import { NOT_PREPARED, PreparedOcr } from "./prepared-ocr.js";
import type { OcrEngine } from "./document-ingestion.js";

export type SeedReport = {
  acts: number;
  withText: number;
  // Text held but not split into "Art." units (regulations with paragraphs, treaties): searched as a whole.
  withoutArticles: string[];
  missing: Array<{ eli: string; reason: string }>;
  newerConsolidated: Array<{ eli: string; currentEli: string }>;
  minutes: number;
};

// Every release asked ELI about each act held again once its week had passed: all 2700 fell due on one day and the
// release waited three hours (0.2.138). The previous release's copy is taken over, ELI's list of changes names what to
// read again, and the full check goes round the copy in parts; the installed application makes its own every week.
const PERIODIC_MINUTES = 10;
const RECHECKS = 100;

export async function buildCoreLawSeed(corpus: string, seedDir: string, maxMinutes = 120, fullCatalog = false, options: { ocr?: OcrEngine | null; only?: string[] } = {}): Promise<SeedReport> {
  // fullCatalog: every Polish act in force with a consolidated text (eli-catalog.ts: the in-force
  // t.j. announcements, their base acts, the newest t.j. and the amendments after it), not only
  // the acts the act maps name. The installed application keeps checking them daily.
  process.env.LEX_ELI_FULL_CATALOG = fullCatalog ? "1" : "0";
  const started = Date.now();
  // One pass over all acts took over three hours, past the limit checked between passes only: the job was cut and the
  // release went out without any copy (0.2.137). The limit now holds inside a pass.
  const until = started + maxMinutes * 60_000;
  fs.mkdirSync(seedDir, { recursive: true });
  if (fullCatalog) {
    const mapDomains = new Map(extractCoreActs(path.resolve(corpus)).map((ref) => [ref.eli, ref.domains]));
    // A first build: at most a third of the time, so that the texts are read in this run. Later ones only add what is
    // new; the amendments of the acts held come with ELI's list of changes (core-law-index.ts).
    let budget = Math.round(maxMinutes * 20);
    for (let part = 0; part < 50 && budget > 0 && Date.now() < until; part += 1) {
      const result = await refreshEliCatalog({ directory: path.resolve(seedDir), mapDomains: (eli) => mapDomains.get(eli) ?? [], maxRequests: budget, maxRechecks: RECHECKS }).catch(() => null);
      budget -= result?.requests ?? 0;
      if (result && (result.complete || result.requests > 0)) break;
      await new Promise((resolve) => setTimeout(resolve, 30_000));
    }
  }
  let fetcher = globalThis.fetch.bind(globalThis) as (url: string, init?: RequestInit) => Promise<Response>;
  const index = new CoreLawIndex(path.resolve(seedDir), ((url: string, init?: RequestInit) => fetcher(url, init)) as never, undefined, undefined, undefined, options.ocr ?? null);
  index.load(path.resolve(corpus));
  // Read ahead what the pass reads: acts not held and, after a change of the reading rules, acts held that are read again.
  const acts = index.summaries().map((act) => ({ eli: act.eli, held: index.record(act.currentEli ?? act.eli) }));
  const ahead = [...acts.filter((act) => !act.held).map((act) => act.eli), ...acts.flatMap((act) => (act.held && needsAnchorUpgrade(act.held) ? [act.held.eli] : []))];
  fetcher = prefetchingFetch(fetcher as never, [...new Set(ahead)]) as never;
  // A scan whose pages are not in --ocr-pages is asked once more with this version's code (its pages, a
  // transcription or a consolidated text may be known now), further passes cannot get it, the installed
  // application reads it with its local OCR. Only acts ELI may still give are retried.
  const scanOnly = (act: { lastError: string | null }) => /^PDF w ELI jest skanem/u.test(act.lastError ?? "") || (act.lastError ?? "").includes(NOT_PREPARED);
  const wanted = (act: { eli: string }) => !options.only?.length || options.only.includes(act.eli);
  const missing = () => index.summaries().filter((act) => wanted(act) && !act.fetchedAt && !act.unavailable && !scanOnly(act) && !isRepealedStatus(act.status));
  // A run stops after a few failures in a row (ELI busy): it is resumed after a pause.
  for (let pass = 0; pass < (fullCatalog ? 30 : 6) && Date.now() - started < maxMinutes * 60_000; pass += 1) {
    const left = missing().map((act) => act.eli);
    if (pass > 0 && left.length === 0) break;
    await index.refresh(pass === 0 ? (options.only?.length ? { force: true, only: options.only, until } : { allUpgrades: true, until, periodicUntil: Math.min(until, Date.now() + PERIODIC_MINUTES * 60_000), skipRepealed: true }) : { force: true, only: left, until, skipRepealed: true });
    const scans = pass === 0 ? index.summaries().filter((act) => wanted(act) && scanOnly(act)).map((act) => act.eli) : [];
    if (scans.length) await index.refresh({ force: true, only: scans, until });
    if (missing().length === 0 || Date.now() >= until) break;
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
  // Collision clauses between the acts (lex specialis), kept as collisions.json: the installed copy
  // then reads only acts that changed since, not all of them at the first article read.
  index.collisions();
  const summaries = index.summaries();
  // An act held as another map row's newer t.j. (its own row has no state) is held.
  const held = (act: (typeof summaries)[number]) => Boolean(act.fetchedAt) || index.record(act.currentEli) !== null || index.record(act.eli) !== null;
  return {
    acts: summaries.length,
    withText: summaries.filter(held).length,
    withoutArticles: summaries.filter((act) => held(act) && act.fetchedAt && act.articleCount === 0).map((act) => act.eli),
    missing: summaries
      .filter((act) => !held(act))
      .map((act) => ({ eli: act.eli, reason: act.unavailable ?? act.lastError ?? (isRepealedStatus(act.status) ? `nie obowiązuje (${act.status}): program pobiera go sam` : null) ?? "brak tekstu w ELI" })),
    newerConsolidated: summaries.filter((act) => act.currentEli !== act.eli).map((act) => ({ eli: act.eli, currentEli: act.currentEli })),
    minutes: Math.round((Date.now() - started) / 60_000)
  };
}

/** OpenVINO with the released models when the machine has them (LEX_OCR_ONNX_DIR): same text, read faster. */
function buildOcr(): LocalPaddleOcrEngine {
  const { LEX_OCR_ONNX_DIR: models, LEX_OCR_OV_DIR: runtime } = process.env;
  return new LocalPaddleOcrEngine(models && runtime ? { persistent: true, workers: 1, acceleration: () => ({ env: { LEX_OCR_ACCEL: "openvino", LEX_OCR_ONNX_DIR: models, LEX_OCR_OV_DIR: runtime }, maxWorkers: 1 }) } : {});
}

const invoked = process.argv[1] && path.resolve(process.argv[1]).replace(/\.(ts|js)$/u, "") === path.resolve(new URL(import.meta.url).pathname).replace(/\.(ts|js)$/u, "");
if (invoked) {
  const [corpus, seedDir] = process.argv.slice(2);
  const maxAt = process.argv.indexOf("--max-minutes");
  const maxMinutes = maxAt > 0 ? Number(process.argv[maxAt + 1]) : 120;
  const fullCatalog = process.argv.includes("--full-catalog");
  if (!corpus || !seedDir) {
    process.stderr.write("usage: core-law-seed-build <corpus> <seed-dir> [--max-minutes N]\n");
    process.exit(2);
  }
  const value = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] ?? null : null);
  const ocrPages = value("--ocr-pages");
  const report = await buildCoreLawSeed(corpus, seedDir, maxMinutes, fullCatalog, {
    ocr: ocrPages ? new PreparedOcr(path.resolve(ocrPages), process.argv.includes("--ocr-read") ? buildOcr() : null) : null,
    only: value("--only")?.split(",") ?? []
  });
  fs.writeFileSync(path.join(seedDir, "seed-report.json"), JSON.stringify({ builtAt: new Date().toISOString(), ...report }, null, 1));
  process.stdout.write(`CORE_LAW_SEED acts=${report.acts} withText=${report.withText} withoutArticles=${report.withoutArticles.length} missing=${report.missing.length} newerTj=${report.newerConsolidated.length} minutes=${report.minutes}\n`, () => process.exit(0));
}
