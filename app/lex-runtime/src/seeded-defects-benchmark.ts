// Pomiar na pismach z posianymi wadami (raport 29.11.2026, „Pomiar jakości”): weryfikator dostaje
// tylko tekst pisma, lista wad jest poza jego wiedzą; liczone osobno wykryte wady, przeoczone wady
// i fałszywe alarmy (poprawne powołania zakwestionowane), w kilku przebiegach.
// Run: npx tsx src/seeded-defects-benchmark.ts [benchmarks/seeded-defects.json] [przebiegi]
import fs from "node:fs";
import { OfficialLegalSourceVerifier } from "./legal-source-verifier.js";
import { TemporalSourceFreshnessChecker } from "./temporal-source-freshness.js";
import { LegalVerificationToolRuntime } from "./verification-tool-runtime.js";
import { VerificationLedger } from "./verification-ledger.js";
import { planAutomaticLegalVerification } from "./gate-i-auto-verification.js";

export type SeededCase = { id: string; text: string; defects: Array<{ id: string; claim: string; type: string }> };
export type ClaimResult = { claim: string; status: string; flagged: boolean };
export type CaseRun = { id: string; detected: string[]; missed: string[]; falseAlarms: string[]; claims: ClaimResult[] };

const norm = (value: string) => value.toLowerCase().replace(/\s+/gu, " ").replace(/\bk\.?c\.?|\bk\.?p\.?c\.?|\bk\.?p\.?a\.?|\bp\.?p\.?s\.?a\.?/giu, "").trim();

/** Scores one verification result against the seeded defects (pure: tested without the network). */
export function scoreCase(item: SeededCase, claims: ClaimResult[]): CaseRun {
  const defectOf = (claim: string) => item.defects.find((defect) => norm(claim).startsWith(norm(defect.claim)) && !/\d/u.test(norm(claim).slice(norm(defect.claim).length, norm(defect.claim).length + 1)));
  const detected = item.defects.filter((defect) => claims.some((claim) => claim.flagged && defectOf(claim.claim)?.id === defect.id)).map((defect) => defect.id);
  return {
    id: item.id,
    detected,
    missed: item.defects.map((defect) => defect.id).filter((id) => !detected.includes(id)),
    falseAlarms: claims.filter((claim) => claim.flagged && !defectOf(claim.claim)).map((claim) => claim.claim),
    claims
  };
}

export async function runCase(item: SeededCase): Promise<CaseRun> {
  const ledger = new VerificationLedger();
  const plan = planAutomaticLegalVerification(item.text, ledger);
  const runtime = new LegalVerificationToolRuntime(ledger, new OfficialLegalSourceVerifier(), undefined, new TemporalSourceFreshnessChecker());
  const results = await runtime.runTools(plan.calls);
  const claims = plan.calls.map((call, index) => {
    let status = "NO_RESULT";
    try {
      status = String((JSON.parse(String(results[index]?.content ?? "{}")) as { status?: string }).status ?? "NO_RESULT");
    } catch {
      status = "NO_RESULT";
    }
    return { claim: String(call.input.claim), status, flagged: status !== "VERIFIED" };
  });
  return scoreCase(item, claims);
}

if (process.argv[1]?.endsWith("seeded-defects-benchmark.ts")) {
  const file = process.argv[2] ?? new URL("../benchmarks/seeded-defects.json", import.meta.url).pathname;
  const runs = Number(process.argv[3] ?? 3);
  const { cases } = JSON.parse(fs.readFileSync(file, "utf8")) as { cases: SeededCase[] };
  const totals: Array<{ detected: number; defects: number; falseAlarms: number; correct: number }> = [];
  for (let run = 1; run <= runs; run += 1) {
    let detected = 0, defects = 0, falseAlarms = 0, correct = 0;
    for (const item of cases) {
      const result = await runCase(item);
      detected += result.detected.length;
      defects += item.defects.length;
      falseAlarms += result.falseAlarms.length;
      correct += result.claims.length - result.claims.filter((claim) => item.defects.some((defect) => norm(claim.claim).startsWith(norm(defect.claim)))).length;
      console.log(`przebieg ${run} | ${item.id}: wykryte ${result.detected.join(",") || "-"}; przeoczone ${result.missed.join(",") || "-"}; fałszywe alarmy ${result.falseAlarms.join("; ") || "-"}`);
    }
    totals.push({ detected, defects, falseAlarms, correct });
  }
  for (const [index, total] of totals.entries()) console.log(`przebieg ${index + 1}: wady ${total.detected}/${total.defects}, fałszywe alarmy ${total.falseAlarms}/${total.correct} poprawnych powołań`);
  const rates = totals.map((total) => total.detected / Math.max(1, total.defects));
  console.log(`wykrywalność: min ${Math.min(...rates).toFixed(2)}, max ${Math.max(...rates).toFixed(2)}`);
  process.exit(0);
}
