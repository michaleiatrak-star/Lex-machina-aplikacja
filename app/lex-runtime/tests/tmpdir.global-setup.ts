import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Tests make folders in os.tmpdir() and many never remove them: one full run left ~3000 folders
// (lex-sync, lex-rag, lex-train ~240 MB each) and filled the disk (2026-12-18). Each run gets its
// own TMPDIR, inherited by the workers, and removes it at the end.
export default function setup(): () => void {
  const base = os.tmpdir();
  const run = fs.mkdtempSync(path.join(base, "lex-vitest-"));
  process.env.TMPDIR = run;
  process.env.TMP = run;
  process.env.TEMP = run;
  return () => {
    process.env.TMPDIR = base;
    fs.rmSync(run, { recursive: true, force: true });
  };
}
