import { modelRoute, readRoutingSettings, routingCorpus, sampleEvenly, routingHistory, saveRoutingScore, saveRoutingSettings, scoreRouting } from "../model-routing.js";
import { builtInCaseLawDbDir, defaultCaseLawDbDir } from "../case-law-db.js";
import { builtInCoreLawDir, defaultCoreLawDir } from "../core-law-index.js";
import { BielikTrainer, baseFamily, builtInTrainingRoot, trainingRoot, bielikVersion, checkTraining, trainingScope, readTrainingSettings, saveTrainingSettings } from "../bielik-training.js";
import { readRoutingCases, routingForeignFile } from "../bielik-routing-eval.js";
import { bielikRoutingModel, skillRouter } from "../skill-routing-settings.js";
import { cancelRagMove, directorySize, isRagKind, keptRagCopy, listRagDirectories, readRagLocation, removeOldRagCopy, requestRagLocation } from "../rag-location.js";
import { probeLawSourceSession } from "../eli/law-source-sessions.js";
import { confirmCheckWindow, openCheckWindowWithReason } from "../eli/checked-source-fetcher.js";
import { CHECKED_SOURCES } from "../case-law-sync.js";
import { probeWokandaSession, recheckWokandaCourts, wokandaCourtsView, wokandaRegister, wokandaSessionDomains } from "../courts/wokanda.js";
import { ChatTurnJournal } from "../chat-turn-journal.js";
import { AuthError } from "../auth/service.js";
import { builtInLocalAiRoot, localAppDataRoot } from "../local-model-runtime.js";
import { skillChannelFrom } from "../skill-channel.js";
function authenticated(req, authService) {
    return authService.authenticateAuthorization(req.get("authorization"));
}
function requireAdmin(req, res, authService) {
    try {
        const actor = authenticated(req, authService);
        if (actor.user.appRole !== "ADMIN") {
            res.status(403).json({
                error: "AUTHORIZATION_DENIED"
            });
            return null;
        }
        return actor;
    }
    catch (error) {
        if (error instanceof AuthError) {
            res.status(error.httpStatus).json({
                error: error.code,
                ...(error.retryAfter
                    ? { retryAfter: error.retryAfter }
                    : {})
            });
            return null;
        }
        throw error;
    }
}
function sendMaintenanceError(res, error) {
    const code = error instanceof Error
        ? error.message.split(":", 1)[0]
        : "MAINTENANCE_FAILED";
    const status = code.includes("IN_PROGRESS")
        ? 409
        : code.includes("NOT_AVAILABLE") ||
            code.includes("UNSUPPORTED") ||
            code.includes("INVALID")
            ? 409
            : code.includes("UNKNOWN")
                ? 404
                : code.includes("MISSING") ||
                    code.startsWith("SKILL_CHANNEL_") ||
                    code.includes("NOT_VERIFIED") ||
                    code.includes("VALIDATION") ||
                    code.includes("PROVISIONING_FAILED")
                    ? 503
                    : 500;
    res.status(status).json({ error: code });
}
export function registerMaintenanceRoutes(app, dependencies) {
    const { authService, localModels, maintenance, skillAutoUpdate, anomalyJournal, transcriptionModel, ocrAcceleration, transcriptionAcceleration } = dependencies;
    // Where the local RAG lives (case-law database, ELI copy), and the training folder and the local AI
    // models: a move runs at the next start.
    const placeOf = (kind) => kind === "caseLaw" ? { current: defaultCaseLawDbDir(), builtIn: builtInCaseLawDbDir() }
        : kind === "coreLaw" ? { current: defaultCoreLawDir(), builtIn: builtInCoreLawDir() }
            : kind === "training" ? { current: trainingRoot(), builtIn: builtInTrainingRoot() }
                : { current: localAppDataRoot(), builtIn: builtInLocalAiRoot() };
    app.get("/api/rag-location", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const state = readRagLocation();
        const describe = (kind, current, builtIn) => ({
            kind, path: current, builtIn, custom: current !== builtIn, ...directorySize(current),
            pending: (state.pending ?? []).find((move) => move.kind === kind) ?? null,
            kept: keptRagCopy(kind)
        });
        res.json({
            caseLaw: describe("caseLaw", defaultCaseLawDbDir(), builtInCaseLawDbDir()),
            coreLaw: describe("coreLaw", defaultCoreLawDir(), builtInCoreLawDir()),
            training: describe("training", placeOf("training").current, placeOf("training").builtIn),
            localAi: describe("localAi", placeOf("localAi").current, placeOf("localAi").builtIn),
            lastResult: state.lastResult ?? null
        });
    });
    app.put("/api/rag-location", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const body = (req.body ?? {});
        const kind = isRagKind(body.kind) ? body.kind : null;
        const mode = body.mode === "move" || body.mode === "copy" || body.mode === "use" ? body.mode : null;
        if (!kind || !mode || typeof body.target !== "string") {
            res.status(400).json({ error: "RAG_LOCATION_INVALID_REQUEST" });
            return;
        }
        try {
            // Not while training runs: its files are open and being written.
            if (kind === "training" && trainer.running())
                throw new Error("RAG_LOCATION_TRAINING_RUNNING");
            requestRagLocation(kind, placeOf(kind).current, body.target, mode);
            res.json({ ok: true, restartRequired: true });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // Choosing the new place: the directories on this computer (the server's, in server mode).
    app.post("/api/rag-location/browse", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const dir = typeof req.body?.path === "string" ? req.body.path.slice(0, 1024) : null;
        res.json(listRagDirectories(dir));
    });
    // The old directory after a copy: checked against the place in use, then deleted.
    app.post("/api/rag-location/remove-old", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const kind = isRagKind(req.body?.kind) ? req.body.kind : null;
        if (!kind) {
            res.status(400).json({ error: "RAG_LOCATION_INVALID_REQUEST" });
            return;
        }
        try {
            res.json({ ok: true, removed: await removeOldRagCopy(kind, placeOf(kind).current) });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.delete("/api/rag-location/pending/:kind", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const kind = isRagKind(req.params.kind) ? req.params.kind : null;
        if (!kind) {
            res.status(400).json({ error: "RAG_LOCATION_INVALID_REQUEST" });
            return;
        }
        cancelRagMove(kind);
        res.json({ ok: true });
    });
    // Developer mode: Bielik trained on the local RAG, exported as a GGUF for a future release.
    const trainer = new BielikTrainer(() => ({
        coreLawDir: defaultCoreLawDir(),
        caseLawDir: defaultCaseLawDbDir(),
        ...(dependencies.routingTrainingExamples ? { routingExamples: dependencies.routingTrainingExamples } : {})
    }));
    // The application's own temporary leftovers (a killed run, transcription, login): removed a minute after start.
    setTimeout(() => trainer.sweepOwnTemporary(), 60_000).unref();
    // The Bielik versions that can be trained: v3.0 and every newer one installed (its GGUF names the
    // repository of its full weights, which the preparation downloads).
    const trainableBielikVersions = () => {
        const versions = new Set(["3.0"]);
        for (const model of localModels.listModels()) {
            const match = /^local\/bielik-11b-v(\d{1,2})(?:\.(\d{1,2}))?-(?:q4km|q5km|q80|q8)$/u.exec(model.id);
            if (match && model.installed)
                versions.add(`${Number(match[1])}.${Number(match[2] ?? 0)}`);
        }
        return [...versions].sort((a, b) => {
            const [am, an] = a.split(".").map(Number);
            const [bm, bn] = b.split(".").map(Number);
            return am - bm || an - bn;
        });
    };
    // The version trained when none was chosen: the newest installed (v3.2 is the base since 2026-12-11).
    const savedBielikVersion = (saved, installed = trainableBielikVersions()) => {
        const chosen = saved.bielikVersion ? bielikVersion(saved) : null;
        return chosen && installed.includes(chosen) ? chosen : installed[installed.length - 1] ?? "3.0";
    };
    const trainingSettings = (body) => {
        const input = (body ?? {});
        const saved = readTrainingSettings();
        const text = (value, fallback) => (typeof value === "string" ? value.trim() : fallback);
        const number = (value, fallback, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
        return {
            baseModelDir: text(input.baseModelDir, saved.baseModelDir),
            llamaCppDir: text(input.llamaCppDir, saved.llamaCppDir),
            epochs: number(input.epochs, saved.epochs, 0.1, 10),
            learningRate: number(input.learningRate, saved.learningRate, 1e-6, 1e-2),
            loraRank: Math.round(number(input.loraRank, saved.loraRank, 4, 128)),
            quantization: input.quantization === "Q5_K_M" || input.quantization === "Q8_0" || input.quantization === "Q4_K_M" ? input.quantization : saved.quantization,
            // One choice of what is trained: the scope, else the two switches older panels send.
            scope: typeof input.scope === "string" && input.scope
                ? trainingScope({ scope: input.scope })
                : typeof input.rag === "boolean" || typeof input.routing === "boolean"
                    ? trainingScope({ rag: typeof input.rag === "boolean" ? input.rag : saved.rag, routing: typeof input.routing === "boolean" ? input.routing : saved.routing })
                    : trainingScope(saved),
            baseFamily: input.baseFamily === "MISTRAL" || input.baseFamily === "BIELIK" ? input.baseFamily : baseFamily(saved),
            trainingMode: input.trainingMode === "REBUILD" || input.trainingMode === "NEW_ONLY" ? input.trainingMode : saved.trainingMode ?? "NEW_ONLY",
            // Automatic forgetting of what is no longer true (bielik-training.ts forgettingDue): on unless turned off.
            forgetting: input.forgetting === "OFF" || input.forgetting === "AUTO" ? input.forgetting : saved.forgetting ?? "AUTO",
            // Learning to use the RAG: on the acts (default), on all its data, or off.
            ragUse: input.ragUse === "OFF" || input.ragUse === "ACTS" || input.ragUse === "ALL" ? input.ragUse : saved.ragUse ?? "ALL",
            // How much of the set one run learns (bielik-training.ts DATASET_SIZES), and the router's catalog.
            datasetSize: input.datasetSize === "FAST" || input.datasetSize === "MEDIUM" || input.datasetSize === "FULL" ? input.datasetSize : saved.datasetSize ?? "FULL",
            routingCatalog: input.routingCatalog === "SHORT" || input.routingCatalog === "FULL" ? input.routingCatalog : saved.routingCatalog ?? "FULL",
            // How the law is learned (bielik-training.ts LawKnowledge): the core acts with the RAG, or every act's wording.
            lawKnowledge: input.lawKnowledge === "ALL_WORDING" || input.lawKnowledge === "CORE_RAFT" ? input.lawKnowledge : saved.lawKnowledge ?? "CORE_RAFT",
            // Only a version installed here (or v3.0); otherwise the one saved, still installed, or the newest.
            bielikVersion: (() => {
                const installed = trainableBielikVersions();
                const kept = savedBielikVersion(saved, installed);
                const wanted = typeof input.bielikVersion === "string" ? input.bielikVersion : kept;
                return installed.includes(wanted) ? wanted : kept;
            })()
        };
    };
    // The local model's measure runs in the background (400 calls take tens of minutes; one request was
    // cut by the proxy and the panel showed nothing, user 2026-12-15): progress and result in GET.
    let routingJob = null;
    // Routing spraw: the patterns or the local model (Bielik), and its measure on the labeled corpus.
    app.get("/api/developer/routing", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json({ settings: readRoutingSettings(), model: dependencies.localModels.configuredModelId(), corpus: { train: routingCorpus("train").length, test: routingCorpus("test").length }, history: routingHistory(), job: routingJob });
    });
    app.put("/api/developer/routing", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const mode = req.body?.mode === "BIELIK" ? "BIELIK" : "PATTERNS";
        saveRoutingSettings({ mode });
        res.json({ settings: readRoutingSettings() });
    });
    // Scoring of a router on the corpus' test part: the patterns, or the installed local model
    // (Bielik or Mistral: switch the model in Lokalna AI and measure again to compare versions).
    app.post("/api/developer/routing/benchmark", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        // The whole test part (1 000) for the patterns; the local model 400 by default (a call per case).
        const limit = Math.max(1, Math.min(Number(req.body?.limit) || (req.body?.router === "PATTERNS" ? 1000 : 400), 1000));
        const cases = sampleEvenly(routingCorpus("test"), limit);
        if (req.body?.router === "PATTERNS") {
            const patterns = dependencies.patternRoute;
            if (!patterns) {
                res.status(503).json({ error: "ROUTING_PATTERNS_UNAVAILABLE" });
                return;
            }
            try {
                // One case that throws is counted unanswered with its error (it showed only "nie powiódł się").
                const score = await scoreRouting("PATTERNS", null, async (item) => {
                    try {
                        return { route: patterns(item.message, item.materials, item.stage) };
                    }
                    catch (error) {
                        return { route: null, error: `ROUTING_PATTERNS_ERROR: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) };
                    }
                }, cases);
                saveRoutingScore(score);
                res.json(score);
            }
            catch (error) {
                res.status(500).json({ error: "ROUTING_BENCHMARK_FAILED", description: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
            }
            return;
        }
        const gateway = dependencies.routingGateway;
        const model = dependencies.localModels.configuredModelId();
        if (!gateway || !model) {
            res.status(409).json({ error: "ROUTING_LOCAL_MODEL_MISSING" });
            return;
        }
        if (routingJob?.running) {
            res.status(409).json({ error: "ROUTING_BENCHMARK_RUNNING", job: routingJob });
            return;
        }
        const job = { router: "LOCAL", model, running: true, done: 0, total: cases.length, startedAt: new Date().toISOString(), finishedAt: null, error: null, result: null };
        routingJob = job;
        void scoreRouting("LOCAL", model, (item) => modelRoute(gateway, item.message, item.materials, { settings: { mode: "BIELIK" }, model, ...(item.stage ? { stage: item.stage } : {}) }), cases, (done) => { job.done = done; })
            .then((score) => {
            saveRoutingScore(score);
            job.result = score;
        })
            .catch((error) => {
            job.error = `ROUTING_BENCHMARK_FAILED: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300);
        })
            .finally(() => {
            job.running = false;
            job.finishedAt = new Date().toISOString();
        });
        res.status(202).json({ job });
    });
    // The local model of the application (llama.cpp) on the same card takes several GB of its memory:
    // training then spills into RAM and slows down many times. It is stopped when training starts or
    // resumes; started again by the user during training, the panel says so (gpuShared).
    const freeGpuForTraining = async () => {
        if (localModels.status().state !== "STOPPED")
            await localModels.stop();
    };
    const trainingStatus = () => {
        const status = trainer.status();
        return { ...status, gpuShared: status.phase === "TRAINING" && localModels.status().state !== "STOPPED" };
    };
    app.get("/api/developer/bielik-training", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const saved = readTrainingSettings();
        const versions = trainableBielikVersions();
        res.json({ settings: { ...saved, bielikVersion: savedBielikVersion(saved, versions) }, status: trainingStatus(), preparation: trainer.preparation(), bielikVersions: versions, trainingRoot: trainingRoot(), localAiRoot: localAppDataRoot() });
    });
    app.post("/api/developer/bielik-training/check", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const settings = trainingSettings(req.body);
        const check = await checkTraining(settings);
        // The missing paths are filled in with the defaults and kept.
        saveTrainingSettings({ ...settings, ...check.settings });
        res.json(check);
    });
    app.post("/api/developer/bielik-training/prepare", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const settings = trainingSettings(req.body);
        const token = typeof req.body?.hfToken === "string" ? req.body.hfToken.trim() : "";
        try {
            const check = await trainer.prepare(settings, /^hf_[A-Za-z0-9]{20,}$/u.test(token) ? token : null);
            saveTrainingSettings({ ...settings, ...check.settings });
            res.status(202).json({ check, preparation: trainer.preparation() });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // The saved Hugging Face token: removed on request (user 2026-12-12: the token is kept once accepted).
    app.post("/api/developer/bielik-training/hf-token/forget", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json({ hfTokenStored: trainer.forgetHfToken() });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // The downloaded base weights: listed with their size, removed one by one (user 2026-12-11).
    app.get("/api/developer/bielik-training/weights", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json({ weights: trainer.weights() });
    });
    // Old training runs: what removing them frees, and the removal (user 2026-12-11).
    app.get("/api/developer/bielik-training/old-runs", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json(trainer.oldRuns());
    });
    app.post("/api/developer/bielik-training/old-runs/remove", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json({ removed: trainer.removeOldRuns(), left: trainer.oldRuns() });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // Temporary data left behind (user 2026-12-19): what was found, and its removal.
    app.get("/api/developer/bielik-training/temporary", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json(trainer.temporary());
    });
    app.post("/api/developer/bielik-training/temporary/remove", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json({ removed: trainer.removeTemporaryData(), left: trainer.temporary() });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-training/weights/remove", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const id = typeof req.body?.id === "string" ? req.body.id : "";
        try {
            res.json({ weights: trainer.removeWeights(id) });
        }
        catch (error) {
            const code = error instanceof Error ? error.message : String(error);
            res.status(code === "TRAIN_WEIGHTS_NOT_FOUND" ? 404 : 409).json({ error: code });
        }
    });
    app.post("/api/developer/bielik-training/prepare/cancel", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        trainer.cancelPreparation();
        res.json(trainer.preparation());
    });
    app.post("/api/developer/bielik-training/start", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const settings = trainingSettings(req.body);
        saveTrainingSettings(settings);
        try {
            await freeGpuForTraining();
            await trainer.start(settings);
            res.status(202).json(trainingStatus());
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // An interrupted run (cancelled, failed, the application closed) continues from its last stage.
    app.post("/api/developer/bielik-training/resume", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            await freeGpuForTraining();
            await trainer.resume();
            res.status(202).json(trainingStatus());
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-training/cancel", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        trainer.cancel();
        res.json(trainer.status());
    });
    app.post("/api/developer/bielik-training/export", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const body = (req.body ?? {});
        try {
            res.json(await trainer.export(typeof body.targetDir === "string" ? body.targetDir.trim() : "", typeof body.publishUrl === "string" && body.publishUrl.trim() ? body.publishUrl.trim() : null));
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // What the model learned, carried to another computer or kept aside (bielik-knowledge.ts).
    app.post("/api/developer/bielik-training/knowledge/export", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const body = (req.body ?? {});
        try {
            res.json(await trainer.exportKnowledge(typeof body.targetDir === "string" ? body.targetDir.trim() : "", body.withModel === true));
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-training/knowledge/inspect", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const source = req.body?.source;
        try {
            res.json({ manifest: trainer.inspectKnowledge(typeof source === "string" ? source.trim() : "") });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-training/knowledge/import", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const body = (req.body ?? {});
        try {
            const imported = await trainer.importKnowledge(typeof body.source === "string" ? body.source.trim() : "", body.replace === true);
            // The package's finished model: installed as a local model when asked (no training needed to use it).
            let installed = null;
            let installError = null;
            if (imported.model && body.installModel === true) {
                try {
                    installed = await localModels.installTrainedBielik(imported.model);
                }
                catch (error) {
                    installError = error instanceof Error ? error.message : String(error);
                }
            }
            res.json({ imported, installed, installError, status: trainingStatus() });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-training/install-local", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json({ model: await localModels.installTrainedBielik(trainer.trainedModel()) });
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    // Bielik routing matters and skills: measured on the labelled cases kept out of training.
    app.get("/api/developer/bielik-routing", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const cases = readRoutingCases();
        res.json({
            router: skillRouter(),
            model: bielikRoutingModel(),
            cases: { total: cases.length, holdout: cases.filter((item) => item.holdout).length, foreign: readRoutingCases(routingForeignFile()).length },
            evaluation: dependencies.routingEvaluator?.status() ?? null
        });
    });
    app.post("/api/developer/bielik-routing/evaluate", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!dependencies.routingEvaluator) {
            res.status(503).json({ error: "ROUTING_EVAL_UNAVAILABLE" });
            return;
        }
        const body = (req.body ?? {});
        const limit = typeof body.limit === "number" && Number.isInteger(body.limit) ? body.limit : 60;
        const sample = body.sample === "FOREIGN" ? "FOREIGN" : "HOLDOUT";
        const model = typeof body.model === "string" && /^local\/bielik-11b-v[\d.]+-[a-z0-9]+$/u.test(body.model) ? body.model : bielikRoutingModel();
        try {
            res.status(202).json(dependencies.routingEvaluator.start(model, limit, sample));
        }
        catch (error) {
            res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
        }
    });
    app.post("/api/developer/bielik-routing/cancel", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        dependencies.routingEvaluator?.cancel();
        res.json(dependencies.routingEvaluator?.status() ?? null);
    });
    app.get("/api/document-components", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json(dependencies.documentComponents?.status() ?? { phase: "unsupported" });
    });
    app.post("/api/document-components/reserve-app-restart", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN || !dependencies.documentComponents) {
            res.status(403).json({ error: "DOCUMENT_COMPONENTS_NOT_AVAILABLE" });
            return;
        }
        try {
            dependencies.documentComponents.reserveAppRestart();
            res.status(204).end();
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.delete("/api/document-components/reserve-app-restart", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN || !dependencies.documentComponents) {
            res.status(403).json({ error: "DOCUMENT_COMPONENTS_NOT_AVAILABLE" });
            return;
        }
        dependencies.documentComponents.releaseAppRestart();
        res.status(204).end();
    });
    app.post("/api/document-components/install", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!dependencies.documentComponents) {
            res.status(409).json({ error: "DOCUMENT_COMPONENTS_NOT_AVAILABLE" });
            return;
        }
        if (["checking", "downloading"].includes(maintenance.applicationDownloadProgress().phase)) {
            res.status(409).json({ error: "APPLICATION_UPDATE_IN_PROGRESS" });
            return;
        }
        try {
            dependencies.documentComponents.start();
            res.status(202).json(dependencies.documentComponents.status());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    // Times of the chat turns on this computer by path and stage (chat-turn-journal.ts): no text.
    app.get("/api/diagnostics/chat-turns", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json(new ChatTurnJournal().summary());
    });
    // Wokandy of the common courts (courts/wokanda.ts): the register with each court's status as
    // this computer last saw it; re-checked on the administrator's request (one page per court).
    app.get("/api/courts/wokanda", (req, res) => {
        try {
            authenticated(req, authService);
            // "sesja": the court's verification window was passed and its session is kept (never the cookies).
            const kept = new Set(wokandaSessionDomains());
            res.json({ checkedAt: wokandaRegister().sprawdzono, courts: wokandaCourtsView().map((court) => (kept.has(court.domena) ? { ...court, sesja: true } : court)) });
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({ error: error.code });
                return;
            }
            throw error;
        }
    });
    app.post("/api/courts/wokanda/recheck", async (req, res) => {
        const names = Array.isArray(req.body?.courts) ? req.body.courts.filter((name) => typeof name === "string").slice(0, 400) : null;
        // One court after the user's own verification in its window: any signed-in user; more: administrator.
        if (names?.length === 1) {
            try {
                authenticated(req, authService);
            }
            catch (error) {
                if (error instanceof AuthError) {
                    res.status(error.httpStatus).json({ error: error.code });
                    return;
                }
                throw error;
            }
        }
        else if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json({ courts: await recheckWokandaCourts(names && names.length ? names : null, dependencies.wokandaFetch) });
        }
        catch (error) {
            res.status(500).json({ error: "WOKANDA_RECHECK_FAILED", detail: error instanceof Error ? error.message.slice(0, 200) : "" });
        }
    });
    // A court's browser verification passed by the user in the court's window (as for sn.pl): the
    // window's cookies probed against the court's wokanda; kept for this user's checks when the
    // portal answers. Cookies are neither returned nor logged.
    app.post("/api/courts/wokanda/session/probe", async (req, res) => {
        try {
            authenticated(req, authService);
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({ error: error.code });
                return;
            }
            throw error;
        }
        const domain = typeof req.body?.domain === "string" ? req.body.domain : "";
        const cookie = typeof req.body?.cookie === "string" ? req.body.cookie : "";
        const userAgent = typeof req.body?.userAgent === "string" ? req.body.userAgent : "";
        try {
            const pageUrl = typeof req.body?.pageUrl === "string" ? req.body.pageUrl.slice(0, 2048) : undefined;
            res.json(await probeWokandaSession(domain, cookie, userAgent, dependencies.wokandaFetch, pageUrl));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : "WOKANDA_SESSION_INVALID" });
        }
    });
    // A law source behind a bot check (law-source-sessions.ts): the check passed by the user in the
    // source's window of the application; its cookies probed against the source and kept when it answers.
    app.post("/api/law-sources/session/probe", async (req, res) => {
        try {
            authenticated(req, authService);
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({ error: error.code });
                return;
            }
            throw error;
        }
        const host = typeof req.body?.host === "string" ? req.body.host : "";
        const cookie = typeof req.body?.cookie === "string" ? req.body.cookie : "";
        const userAgent = typeof req.body?.userAgent === "string" ? req.body.userAgent : "";
        try {
            res.json(await probeLawSourceSession(host, cookie, userAgent, undefined, req.body?.keep === true));
        }
        catch (error) {
            res.status(400).json({ error: error instanceof Error ? error.message : "LAW_SOURCE_SESSION_INVALID" });
        }
    });
    // RPO, Rzecznik Finansowy (Imperva): the window of the system browser on the source, opened for the
    // user to pass its check, and the user's "Gotowe" that takes its session and closes it (as sn.pl).
    const checkWindowSource = (req, res) => {
        try {
            authenticated(req, authService);
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({ error: error.code });
                return null;
            }
            throw error;
        }
        const source = typeof req.body?.source === "string" ? CHECKED_SOURCES[req.body.source] : undefined;
        if (!source)
            res.status(400).json({ error: "LAW_SOURCE_UNKNOWN" });
        return source ?? null;
    };
    app.post("/api/law-sources/check-window/open", async (req, res) => {
        const source = checkWindowSource(req, res);
        if (source)
            res.json(await openCheckWindowWithReason(source));
    });
    app.post("/api/law-sources/check-window/confirm", async (req, res) => {
        const source = checkWindowSource(req, res);
        if (source)
            res.json(await confirmCheckWindow(source.host));
    });
    // OCR on the graphics card (see ocr/ocr-acceleration.ts): downloaded and measured on request.
    if (ocrAcceleration) {
        app.get("/api/local-models/ocr-acceleration", (req, res) => {
            try {
                authenticated(req, authService);
                res.json(ocrAcceleration.status());
            }
            catch (error) {
                if (error instanceof AuthError) {
                    res.status(error.httpStatus).json({ error: error.code });
                    return;
                }
                throw error;
            }
        });
        app.post("/api/local-models/ocr-acceleration/install", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                void ocrAcceleration.start();
                res.status(202).json(ocrAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
        app.post("/api/local-models/ocr-acceleration/measure", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                void ocrAcceleration.measure();
                res.status(202).json(ocrAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
        app.post("/api/local-models/ocr-acceleration/remove", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                ocrAcceleration.remove();
                res.json(ocrAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
    }
    // Transcription on an NVIDIA card (see transcription-acceleration.ts): set up by the app itself;
    // the buttons are for an administrator (developer mode).
    if (transcriptionAcceleration) {
        app.get("/api/local-models/transcription-acceleration", (req, res) => {
            try {
                authenticated(req, authService);
                res.json(transcriptionAcceleration.status());
            }
            catch (error) {
                if (error instanceof AuthError) {
                    res.status(error.httpStatus).json({ error: error.code });
                    return;
                }
                throw error;
            }
        });
        app.post("/api/local-models/transcription-acceleration/install", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                void transcriptionAcceleration.start();
                res.status(202).json(transcriptionAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
        app.post("/api/local-models/transcription-acceleration/measure", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                void transcriptionAcceleration.measure();
                res.status(202).json(transcriptionAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
        app.post("/api/local-models/transcription-acceleration/remove", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                transcriptionAcceleration.remove();
                res.json(transcriptionAcceleration.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
    }
    // Speech-to-text model for recordings (see transcription.ts): downloaded on request.
    if (transcriptionModel) {
        app.get("/api/local-models/transcription", (req, res) => {
            try {
                authenticated(req, authService);
                res.json(transcriptionModel.status());
            }
            catch (error) {
                if (error instanceof AuthError) {
                    res.status(error.httpStatus).json({ error: error.code });
                    return;
                }
                throw error;
            }
        });
        app.post("/api/local-models/transcription/install", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                void transcriptionModel.start();
                res.status(202).json(transcriptionModel.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
        // How many people speak in recordings: 0 = estimated, 2-12 = known (a hearing: 3), more accurate.
        app.post("/api/local-models/transcription/speakers", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            const count = Number(req.body?.count);
            if (!Number.isInteger(count) || count < 0 || count > 12 || count === 1) {
                res.status(400).json({ error: "TRANSCRIPTION_SPEAKERS_INVALID" });
                return;
            }
            transcriptionModel.setSpeakerCount(count);
            res.json(transcriptionModel.status());
        });
        app.post("/api/local-models/transcription/remove", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            try {
                transcriptionModel.remove();
                res.json(transcriptionModel.status());
            }
            catch (error) {
                sendMaintenanceError(res, error);
            }
        });
    }
    if (anomalyJournal) {
        const query = (value) => typeof value === "string" && value.trim() ? value.trim() : undefined;
        app.get("/api/diagnostics/anomalies", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            const severity = query(req.query.severity);
            const area = query(req.query.area);
            const since = query(req.query.since);
            const limit = Number(query(req.query.limit) ?? 200);
            res.json({
                file: anomalyJournal.file,
                summary: anomalyJournal.summary(since),
                entries: anomalyJournal.list({
                    limit: Number.isFinite(limit) ? limit : 200,
                    ...(severity === "WARN" || severity === "ERROR" ? { severity: severity } : {}),
                    ...(area ? { area: area } : {}),
                    ...(since ? { since } : {})
                })
            });
        });
        app.get("/api/diagnostics/anomalies/export", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
            res.setHeader("Content-Disposition", 'attachment; filename="lex-nieprawidlowosci.jsonl"');
            res.send(anomalyJournal.exportJsonl());
        });
        app.delete("/api/diagnostics/anomalies", (req, res) => {
            if (!requireAdmin(req, res, authService))
                return;
            anomalyJournal.clear();
            res.status(204).end();
        });
    }
    app.get("/api/local-models", (req, res) => {
        try {
            authenticated(req, authService);
            res.json({
                provider: "local",
                models: localModels.listModels(),
                runtime: localModels.status()
            });
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({
                    error: error.code
                });
                return;
            }
            throw error;
        }
    });
    // Vision model for OCR: reads doubtful lines of scans again (see ocr-vision.ts).
    app.get("/api/local-models/vision-ocr", (req, res) => {
        try {
            authenticated(req, authService);
            res.json(localModels.visionOcrStatus());
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({ error: error.code });
                return;
            }
            throw error;
        }
    });
    app.post("/api/local-models/vision-ocr/install", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            localModels.installVisionOcr();
            res.status(202).json(localModels.visionOcrStatus());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/vision-ocr/remove", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            localModels.removeVisionOcr();
            res.json(localModels.visionOcrStatus());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/provision", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const modelId = typeof req.body?.modelId === "string"
                ? req.body.modelId.trim()
                : "";
            const contextTokens = Number(req.body?.contextTokens);
            if (!modelId) {
                res.status(400).json({ error: "LOCAL_MODEL_ID_REQUIRED" });
                return;
            }
            if (!Number.isInteger(contextTokens)) {
                res.status(400).json({ error: "LOCAL_MODEL_CONTEXT_INVALID" });
                return;
            }
            const runtimeBefore = localModels.status();
            const rawBackend = typeof req.body
                ?.backendPreference ===
                "string"
                ? req.body
                    .backendPreference
                    .trim()
                : "";
            const backendPreference = (rawBackend ||
                runtimeBefore
                    .hardware
                    .backendSelectionMode ||
                runtimeBefore
                    .backendPolicy
                    .default);
            if (!runtimeBefore
                .backendPolicy
                .allowed
                .includes(backendPreference)) {
                res.status(400).json({
                    error: "LOCAL_MODEL_BACKEND_INVALID"
                });
                return;
            }
            const sameModel = localModels
                .configuredModelId() ===
                modelId;
            const sameBackendMode = runtimeBefore
                .hardware
                .backendSelectionMode ===
                backendPreference;
            const provisioned = sameModel &&
                sameBackendMode
                ? await localModels
                    .reconfigureContext(modelId, contextTokens)
                : await localModels
                    .provision(modelId, contextTokens, undefined, backendPreference);
            res.json({
                ...provisioned,
                runtime: localModels.status()
            });
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/repair", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const repaired = localModels
                .requiresModelPackRepair()
                ? await (async () => {
                    const installed = localModels
                        .installedModelUpdateIdentity();
                    if (!installed) {
                        throw new Error("MODEL_PACK_REPAIR_MODEL_NOT_INSTALLED");
                    }
                    const target = await maintenance
                        .verifiedModelPackTarget(installed.modelId);
                    return await localModels
                        .applyVerifiedModelPack({
                        target,
                        contextTokens: installed
                            .contextTokens,
                        force: true
                    });
                })()
                : await localModels
                    .repair();
            res.json({
                ...repaired,
                runtime: localModels.status()
            });
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/remove", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const modelId = typeof req.body?.modelId === "string"
                ? req.body.modelId.trim()
                : "";
            if (!modelId) {
                res.status(400).json({
                    error: "LOCAL_MODEL_ID_REQUIRED"
                });
                return;
            }
            const removed = await localModels.remove(modelId);
            res.json({
                ...removed,
                runtime: localModels.status()
            });
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/start", async (req, res) => {
        try {
            authenticated(req, authService);
            const modelId = typeof req.body?.modelId === "string"
                ? req.body.modelId
                : "";
            const model = await localModels.ensureRunning(modelId);
            res.json({
                model,
                runtime: localModels.status()
            });
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({
                    error: error.code
                });
                return;
            }
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/stop", async (req, res) => {
        try {
            authenticated(req, authService);
            await localModels.stop();
            res.json({
                runtime: localModels.status()
            });
        }
        catch (error) {
            if (error instanceof AuthError) {
                res.status(error.httpStatus).json({
                    error: error.code
                });
                return;
            }
            sendMaintenanceError(res, error);
        }
    });
    // Newer Bielik versions from the publisher's repository (Hugging Face, speakleash): found here,
    // installed by /api/local-models/provision with their id, next to the installed one.
    app.post("/api/local-models/bielik/check", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json(await localModels.checkBielikInstances());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.get("/api/local-models/update/status", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const requestedModelId = typeof req.query.modelId === "string"
                ? req.query.modelId.trim()
                : "";
            const installed = localModels.installedModelUpdateIdentity(requestedModelId || undefined);
            res.json(await maintenance.modelPackStatus(installed
                ? {
                    modelId: installed.modelId,
                    sha256: installed.sha256,
                    ...(installed.packVersion
                        ? {
                            packVersion: installed.packVersion
                        }
                        : {})
                }
                : null));
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/local-models/update/apply", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const requestedModelId = typeof req.body?.modelId ===
                "string"
                ? req.body.modelId.trim()
                : "";
            const installed = localModels.installedModelUpdateIdentity(requestedModelId || undefined);
            if (!installed) {
                throw new Error("MODEL_PACK_UPDATE_MODEL_NOT_INSTALLED");
            }
            const runtimeBefore = localModels.status();
            const requestedContext = Number(req.body?.contextTokens);
            const contextTokens = Number.isInteger(requestedContext)
                ? requestedContext
                : installed.contextTokens;
            const rawBackend = typeof req.body?.backendPreference ===
                "string"
                ? req.body.backendPreference.trim()
                : "";
            const backendPreference = (rawBackend ||
                runtimeBefore.hardware
                    .backendSelectionMode ||
                runtimeBefore.backendPolicy
                    .default);
            if (!runtimeBefore.backendPolicy.allowed
                .includes(backendPreference)) {
                res.status(400).json({
                    error: "LOCAL_MODEL_BACKEND_INVALID"
                });
                return;
            }
            const target = await maintenance
                .verifiedModelPackTarget(installed.modelId);
            const result = await localModels
                .applyVerifiedModelPack({
                target,
                contextTokens,
                backendPreference
            });
            res.json({
                ...result,
                runtime: localModels.status(),
                update: await maintenance
                    .modelPackStatus({
                    modelId: installed.modelId,
                    sha256: result.receipt
                        .modelSha256,
                    packVersion: result.receipt
                        .packVersion
                })
            });
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.get("/api/skills/update/status", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            res.json(await maintenance.skillStatus());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    // Skille z repozytorium Lex Machina: kanał rozwojowy (stabilny wycofany; "stable" = rozwojowy).
    app.get("/api/skills/channel/status", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const channel = skillChannelFrom(req.query.channel ?? "development");
        if (!channel) {
            res.status(400).json({ error: "SKILL_CHANNEL_INVALID" });
            return;
        }
        try {
            res.json(await maintenance.skillChannelStatus(channel));
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/skills/channel/refresh", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        const channel = skillChannelFrom(req.body?.channel ?? "development");
        if (!channel) {
            res.status(400).json({ error: "SKILL_CHANNEL_INVALID" });
            return;
        }
        try {
            const work = () => maintenance.refreshSkillsFromChannel(channel);
            const result = skillAutoUpdate ? await skillAutoUpdate.exclusive(work) : await work();
            skillAutoUpdate?.markInstalledManually();
            res.json(result);
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    app.post("/api/skills/update/apply", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        try {
            const work = () => maintenance.applySkillUpdate();
            const result = skillAutoUpdate ? await skillAutoUpdate.exclusive(work) : await work();
            skillAutoUpdate?.markInstalledManually();
            res.json(result);
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
    // Automatyczna aktualizacja skilli: stan, włączenie/wyłączenie, sprawdzenie teraz.
    app.get("/api/skills/auto-update", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!skillAutoUpdate) {
            res.status(404).json({ error: "SKILL_AUTO_UPDATE_UNAVAILABLE" });
            return;
        }
        res.json(skillAutoUpdate.state());
    });
    app.put("/api/skills/auto-update", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!skillAutoUpdate) {
            res.status(404).json({ error: "SKILL_AUTO_UPDATE_UNAVAILABLE" });
            return;
        }
        const enabled = req.body?.enabled;
        if (typeof enabled !== "boolean") {
            res.status(400).json({ error: "SKILL_AUTO_UPDATE_ENABLED_INVALID" });
            return;
        }
        res.json(skillAutoUpdate.setEnabled(enabled));
    });
    app.post("/api/skills/auto-update/run", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (!skillAutoUpdate) {
            res.status(404).json({ error: "SKILL_AUTO_UPDATE_UNAVAILABLE" });
            return;
        }
        await skillAutoUpdate.runOnce();
        res.json(skillAutoUpdate.state());
    });
    app.get("/api/update/progress", (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        res.json(maintenance.applicationDownloadProgress());
    });
    app.post("/api/update/download", async (req, res) => {
        if (!requireAdmin(req, res, authService))
            return;
        if (dependencies.documentComponents?.status().phase === "installing") {
            res.status(409).json({ error: "DOCUMENT_COMPONENTS_IN_PROGRESS" });
            return;
        }
        try {
            res.json(await maintenance.downloadApplicationUpdate());
        }
        catch (error) {
            sendMaintenanceError(res, error);
        }
    });
}
