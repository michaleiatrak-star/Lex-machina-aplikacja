/**
 * The law of past years read from ELI into one file, so that a computer downloads a ready base instead of asking ELI
 * for hours. The data packages repository runs it daily: it starts from the previous file and reads only what ELI
 * changed since and what is still missing; the application then does the same for its own copy.
 *
 *   node dist/law-history-build.js <directory> [--max-minutes 60] [--lanes 4]
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { HISTORY_PACK, LawHistory } from "./law-history.js";

const args = process.argv.slice(2);
const directory = path.resolve(args[0] ?? "law-history");
const option = (name: string, fallback: number): number => {
  const at = args.indexOf(`--${name}`);
  const value = at < 0 ? Number.NaN : Number(args[at + 1]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

fs.mkdirSync(directory, { recursive: true });
const pack = path.join(directory, HISTORY_PACK);
const base = path.join(directory, "law-history.sqlite");
if (fs.existsSync(pack) && !fs.existsSync(base)) {
  await pipeline(fs.createReadStream(pack), createGunzip(), fs.createWriteStream(base));
}
const history = new LawHistory(directory);
const before = history.status();
const report = setInterval(() => console.log("LAW_HISTORY", JSON.stringify(history.status())), 300_000);
// Without ELI's list of what changed the run would end as if nothing had: three attempts, then it fails.
for (let attempt = 1; ; attempt += 1) {
  try {
    await history.refreshListing();
    break;
  } catch (error) {
    if (attempt === 3) throw error;
    await new Promise((resolve) => setTimeout(resolve, attempt * 60_000));
  }
}
const read = await history.readAll(Date.now() + option("max-minutes", 60) * 60_000, option("lanes", 4));
clearInterval(report);
const after = history.status();
history.close();
console.log("LAW_HISTORY_BUILT", JSON.stringify({ changesFromEli: history.asked, read, before: before.statutes, after: after.statutes, scans: after.scans, failed: after.failed }));
if (!after.statutes.held) process.exit(1);
if (!read.read && !read.changed && fs.existsSync(pack)) {
  // The previous file stays as it is: nobody downloads the same law again.
  console.log("LAW_HISTORY_UNCHANGED");
  process.exit(0);
}
await pipeline(fs.createReadStream(base), createGzip({ level: 6 }), fs.createWriteStream(`${pack}.tmp`));
fs.renameSync(`${pack}.tmp`, pack);
console.log("LAW_HISTORY_PACK", fs.statSync(pack).size, "of", fs.statSync(base).size);
