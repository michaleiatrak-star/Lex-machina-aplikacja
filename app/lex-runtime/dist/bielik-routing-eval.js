import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export function routingCasesFile() {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/routing-training-cases.json");
}
/** The DR pack (tests/fixtures/build-dr-pack.py): 2 000 kazusów per DR module, all for training. */
export function routingPackFile() {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/routing-training-cases-dr.json");
}
/**
 * The foreign sample (1 000 tasks written apart from the corpora, 2026-12-11): only for evaluation,
 * never read by training. Its frames and wording differ from the holdout, which shares the corpus' style.
 */
export function routingForeignFile() {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/routing-foreign-cases.json");
}
export function readRoutingCases(file = routingCasesFile()) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.cases))
            return [];
        return parsed.cases.filter((item) => Boolean(item) && typeof item.id === "string" && typeof item.q === "string" && typeof item.legal === "boolean");
    }
    catch {
        return [];
    }
}
const code = (skill) => (skill ? /^dr-\d{2}/u.exec(skill)?.[0] ?? skill : null);
/** One case against one decision (null: the router failed). */
export function scoreRoutingCase(item, decision) {
    if (!decision)
        return { gate: false, primary: item.legal ? false : null, execution: item.legal && item.skill ? false : null };
    const gate = decision.legal === item.legal;
    if (!item.legal)
        return { gate, primary: null, execution: null };
    const accepted = new Set([item.dr, ...(item.alt ?? [])].filter(Boolean));
    const primary = decision.legal && accepted.has(code(decision.primarySkill) ?? "");
    const execution = item.skill ? decision.legal && decision.executionSkills.includes(item.skill) : null;
    return { gate, primary, execution };
}
/** Evenly spread over the holdout cases, so a small run still covers every kind. */
export function evaluationSample(cases, limit) {
    const holdout = cases.filter((item) => item.holdout);
    if (limit >= holdout.length)
        return holdout;
    const step = holdout.length / limit;
    return Array.from({ length: limit }, (_, index) => holdout[Math.floor(index * step)]);
}
export class BielikRoutingEvaluator {
    route;
    cases;
    state = { running: false, done: 0, total: 0, startedAt: null, finishedAt: null, error: null, result: null };
    cancelled = false;
    constructor(route, cases = (sample) => readRoutingCases(sample === "FOREIGN" ? routingForeignFile() : routingCasesFile())) {
        this.route = route;
        this.cases = cases;
    }
    status() {
        return { ...this.state, ...(this.state.result ? { result: { ...this.state.result, misses: [...this.state.result.misses] } } : {}) };
    }
    cancel() {
        this.cancelled = true;
    }
    /** Starts in the background; the result comes in status(). */
    start(model, limit, which = "HOLDOUT") {
        if (this.state.running)
            throw new Error("ROUTING_EVAL_ALREADY_RUNNING");
        const sample = evaluationSample(this.cases(which), Math.max(1, Math.min(limit, which === "FOREIGN" ? 1000 : 500)));
        if (!sample.length)
            throw new Error("ROUTING_EVAL_CASES_MISSING");
        this.cancelled = false;
        this.state = { running: true, done: 0, total: sample.length, startedAt: new Date().toISOString(), finishedAt: null, error: null, result: null, sample: which };
        void this.run(model, sample);
        return this.status();
    }
    async run(model, sample) {
        const result = {
            model,
            cases: 0,
            legalGate: { ok: 0, total: 0 },
            primaryDomain: { ok: 0, total: 0 },
            executionSkill: { ok: 0, total: 0 },
            failed: 0,
            msPerCase: 0,
            misses: []
        };
        const started = performance.now();
        try {
            for (const item of sample) {
                if (this.cancelled)
                    throw new Error("ROUTING_EVAL_CANCELLED");
                let decision = null;
                try {
                    decision = await this.route(item.q, model);
                }
                catch (error) {
                    result.failed += 1;
                    // The model not running or not installed fails every case alike: stop at once.
                    const message = error instanceof Error ? error.message : String(error);
                    if (/LOCAL_MODEL_(?:UNKNOWN|NOT_INSTALLED|RUNTIME_UNAVAILABLE|PROVISIONING)/u.test(message))
                        throw error;
                }
                const score = scoreRoutingCase(item, decision);
                result.cases += 1;
                result.legalGate.total += 1;
                if (score.gate)
                    result.legalGate.ok += 1;
                if (score.primary !== null) {
                    result.primaryDomain.total += 1;
                    if (score.primary)
                        result.primaryDomain.ok += 1;
                }
                if (score.execution !== null) {
                    result.executionSkill.total += 1;
                    if (score.execution)
                        result.executionSkill.ok += 1;
                }
                if ((!score.gate || score.primary === false || score.execution === false) && result.misses.length < 40) {
                    result.misses.push({
                        id: item.id,
                        expected: item.legal ? `${item.dr ?? "-"}${item.alt?.length ? `|${item.alt.join("|")}` : ""} ${item.skill ?? "-"}` : "nieprawne",
                        got: decision ? (decision.legal ? `${code(decision.primarySkill)} ${decision.executionSkills.join(",") || "-"}` : "nieprawne") : "błąd"
                    });
                }
                this.state = { ...this.state, done: result.cases, result: { ...result, msPerCase: Math.round((performance.now() - started) / result.cases) } };
            }
            result.msPerCase = Math.round((performance.now() - started) / Math.max(result.cases, 1));
            this.state = { ...this.state, running: false, finishedAt: new Date().toISOString(), result };
        }
        catch (error) {
            result.msPerCase = Math.round((performance.now() - started) / Math.max(result.cases, 1));
            this.state = {
                ...this.state,
                running: false,
                finishedAt: new Date().toISOString(),
                error: error instanceof Error ? error.message.slice(0, 200) : String(error),
                result
            };
        }
        return result;
    }
}
