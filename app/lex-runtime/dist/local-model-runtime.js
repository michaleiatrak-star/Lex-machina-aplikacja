import { chosenRagDir } from "./rag-location.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { provisionLocalAiMacos } from "./local-ai-provision-macos.js";
import { writeNativeAgentMacos } from "./llama-native-macos.js";
import { BIELIK_BASE_ID, bielikVersionOfId, compareBielik, discoverBielikInstances, validBielikInstance, BIELIK_TRAINED_SOURCE, TRAINED_URL, TRAINED_MISTRAL_VERSION, trainedBielikVersion } from "./bielik-instances.js";
import { compareVersions, CURRENT_APPLICATION_VERSION } from "./update-discovery.js";
import { installedVisionModel, installVisionModel, visionModelFromManifest } from "./ocr-vision.js";
const PROGRESS_PREFIX = "LEX_LOCAL_AI_PROGRESS:";
export function parseLocalAiProgressLine(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(PROGRESS_PREFIX)) {
        return null;
    }
    let value;
    try {
        value = JSON.parse(trimmed.slice(PROGRESS_PREFIX.length));
    }
    catch {
        return null;
    }
    if (!value ||
        typeof value !== "object" ||
        Array.isArray(value)) {
        return null;
    }
    const record = value;
    const phase = record.phase;
    const label = record.label;
    const bytesDownloaded = record.bytesDownloaded;
    const bytesTotal = record.bytesTotal;
    const percent = record.percent;
    if (![
        "DOWNLOAD",
        "CACHE_HIT",
        "VERIFIED"
    ].includes(String(phase)) ||
        typeof label !== "string" ||
        label.length < 1 ||
        label.length > 200 ||
        typeof bytesDownloaded !==
            "number" ||
        !Number.isSafeInteger(bytesDownloaded) ||
        bytesDownloaded < 0 ||
        !(bytesTotal === null ||
            (typeof bytesTotal ===
                "number" &&
                Number.isSafeInteger(bytesTotal) &&
                bytesTotal >= 0)) ||
        !(percent === null ||
            (typeof percent ===
                "number" &&
                Number.isInteger(percent) &&
                percent >= 0 &&
                percent <= 100))) {
        return null;
    }
    if (bytesTotal !== null &&
        bytesDownloaded >
            bytesTotal) {
        return null;
    }
    return {
        phase: phase,
        label,
        bytesDownloaded,
        bytesTotal,
        percent,
        updatedAt: new Date().toISOString()
    };
}
const LEGACY_MODEL_ALIASES = {
    "local/bielik-11b-v3-q4km-64k-yarn": "local/bielik-11b-v3-q4km"
};
// The first is the default for a new installation: Bielik 11B v3.2 (base model since 2026-12-11);
// v3.0 stays for the installations that use it.
const FALLBACK_MODELS = [
    {
        id: "local/bielik-11b-v3.2-q4km",
        displayName: "Bielik 11B v3.2 Instruct Q4_K_M",
        sourceModel: "speakleash/Bielik-11B-v3.2-Instruct",
        filename: "Bielik-11B-v3.2-Instruct.Q4_K_M.gguf",
        sha256: "",
        quantization: "Q4_K_M",
        nativeContext: 32_768,
        minimumContext: 32_000,
        maximumRuntimeContext: 200_000,
        license: "Apache-2.0"
    },
    {
        id: "local/mistral-nemo-12b-q4km",
        displayName: "Mistral NeMo 12B Instruct Q4_K_M",
        sourceModel: "mistralai/Mistral-Nemo-Instruct-2407",
        filename: "Mistral-Nemo-Instruct-2407-Q4_K_M.gguf",
        sha256: "",
        quantization: "Q4_K_M",
        nativeContext: 131_072,
        minimumContext: 32_000,
        maximumRuntimeContext: 200_000,
        license: "Apache-2.0"
    },
    {
        id: "local/bielik-11b-v3-q4km",
        displayName: "Bielik 11B v3 Instruct Q4_K_M",
        sourceModel: "speakleash/Bielik-11B-v3.0-Instruct",
        filename: "Bielik-11B-v3.0-Instruct.Q4_K_M.gguf",
        sha256: "",
        quantization: "Q4_K_M",
        nativeContext: 32_768,
        minimumContext: 32_000,
        maximumRuntimeContext: 200_000,
        license: "Apache-2.0"
    }
];
/** The default folder of the local AI, before the user moves it. */
export function builtInLocalAiRoot() {
    const local = process.env.LOCALAPPDATA?.trim();
    if (local)
        return path.resolve(local, "LexMachina", "local-ai");
    return path.resolve(os.homedir(), ".lex-machina", "local-ai");
}
/** The folder of the local AI: LEX_LOCAL_LLM_ROOT, else the one chosen in Settings, else the default. */
export function localAppDataRoot() {
    const configured = process.env.LEX_LOCAL_LLM_ROOT?.trim();
    if (configured)
        return path.resolve(configured);
    const chosen = chosenRagDir("localAi");
    if (chosen)
        return chosen;
    const local = process.env.LOCALAPPDATA?.trim();
    if (local)
        return path.resolve(local, "LexMachina", "local-ai");
    return path.resolve(os.homedir(), ".lex-machina", "local-ai");
}
// install-local-llm.ps1 keeps a verified copy of every downloaded model here
// (-CacheRoot is not passed by the runtime): removing a model removes it too.
function localModelDownloadCache() {
    const configured = process.env.LEX_LOCAL_LLM_CACHE_ROOT?.trim();
    if (configured)
        return path.resolve(configured);
    const local = process.env.LOCALAPPDATA?.trim();
    return local ? path.resolve(local, "LexMachina", "bootstrap-cache", "local-llm") : null;
}
function packagedRuntimeRoot() {
    const configured = process.env.LEX_RUNTIME_ROOT?.trim();
    if (configured)
        return path.resolve(configured);
    return path.resolve(process.cwd(), "..");
}
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    }
    catch {
        return null;
    }
}
function finiteInteger(value) {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
}
function isBackendId(value) {
    return (value ===
        "CPU_X64_PORTABLE" ||
        value === "VULKAN_X64" ||
        value === "METAL_ARM64");
}
function isBackendPreference(value) {
    return (value === "AUTO" ||
        isBackendId(value));
}
function configBackend(config) {
    if (!config)
        return null;
    return isBackendId(config.engine.backend)
        ? config.engine.backend
        : "CPU_X64_PORTABLE";
}
function configSelectionMode(config) {
    if (!config)
        return null;
    return isBackendPreference(config.engine.selectionMode)
        ? config.engine.selectionMode
        : configBackend(config);
}
/** macOS on Apple Silicon: the llama.cpp Metal build. */
function macMetal() {
    return process.platform === "darwin" && process.arch === "arm64";
}
/** Installation of a local model: Windows (install-local-llm.ps1) and Apple Silicon (in the runtime). */
function localProvisioningSupported() {
    return process.platform === "win32" || macMetal();
}
function usableAcceleratorName(name) {
    return ![
        "microsoft basic display",
        "remote display",
        "indirect display",
        "virtual display"
    ].some((needle) => name
        .toLocaleLowerCase("en")
        .includes(needle));
}
async function sha256OfFile(file) {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file))
        hash.update(chunk);
    return hash.digest("hex");
}
function normalizeModelId(id) {
    return LEGACY_MODEL_ALIASES[id] ?? id;
}
export function externalLocalEndpoint(env = process.env) {
    const raw = env.LEX_LOCAL_LLM_ENDPOINT?.trim();
    const model = env.LEX_LOCAL_LLM_ENDPOINT_MODEL?.trim();
    if (!raw || !model)
        return null;
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new Error("LOCAL_MODEL_ENDPOINT_INVALID");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:")
        throw new Error("LOCAL_MODEL_ENDPOINT_INVALID");
    const context = Number(env.LEX_LOCAL_LLM_ENDPOINT_CONTEXT ?? "");
    return {
        endpoint: url.toString().replace(/\/+$/u, "").replace(/(?<!\/v1)$/u, "/v1"),
        modelId: normalizeModelId(model),
        contextTokens: Number.isInteger(context) && context > 0 ? context : null
    };
}
const NATIVE_AGENT_ENV_KEYS = [
    "LLAMA_ARG_AGENT",
    "LLAMA_ARG_MCP_SERVERS_CONFIG",
    "LLAMA_ARG_UI_CONFIG_FILE"
];
export function lexNativeLocalAgentEnabled(env = process.env) {
    return /^(?:1|true|yes)$/i.test(env.LEX_LOCAL_LLAMA_NATIVE_AGENT?.trim() ?? "");
}
/**
 * The llama-server owned by Lex Machina is driven by Lex's own prompt and
 * LEX_TOOL_CALLS_JSON protocol. The native agent mode (server-side MCP tool
 * loops) and the web-grounded chat templates belong to the standalone
 * start-llama-native-agent.ps1 launcher: applied to Lex requests they prepend
 * a tool-forcing policy, run server-side tool loops and reject non-alternating
 * roles, so Lex never receives a response (LOCAL_MODEL_RESPONSE_TIMEOUT).
 *
 * configure-llama-native-web.ps1 also persists LLAMA_ARG_* as user-level
 * environment variables, so they are stripped here unless explicitly enabled
 * with LEX_LOCAL_LLAMA_NATIVE_AGENT=1 (and all assets exist).
 */
export function buildOptionalLocalLaunchSpec(rootDir, modelId, baseArgs, baseEnv = process.env) {
    const canonical = normalizeModelId(modelId);
    const args = [...baseArgs];
    const env = { ...baseEnv };
    for (const key of NATIVE_AGENT_ENV_KEYS) {
        delete env[key];
    }
    if (!lexNativeLocalAgentEnabled(baseEnv)) {
        return { args, env };
    }
    const mcpConfigPath = path.join(rootDir, "mcp-servers.json");
    const uiConfigPath = path.join(rootDir, "llama-ui-config.json");
    if (fs.existsSync(mcpConfigPath) &&
        fs.existsSync(uiConfigPath)) {
        env.LLAMA_ARG_AGENT = "true";
        env.LLAMA_ARG_CORS_ORIGINS =
            "localhost";
        env.LLAMA_ARG_MCP_SERVERS_CONFIG =
            mcpConfigPath;
        env.LLAMA_ARG_UI_CONFIG_FILE =
            uiConfigPath;
    }
    const groundedTemplatePath = canonical ===
        "local/mistral-nemo-12b-q4km"
        ? path.join(rootDir, "mistral-nemo-web-grounded.jinja")
        : canonical ===
            "local/bielik-11b-v3-q4km"
            ? path.join(rootDir, "bielik-web-grounded.jinja")
            : null;
    if (groundedTemplatePath &&
        fs.existsSync(groundedTemplatePath)) {
        args.push("--chat-template-file", groundedTemplatePath, "--temp", "0.3");
    }
    return { args, env };
}
export function localModelListContainsAlias(payload, expectedModelId) {
    if (!payload ||
        typeof payload !==
            "object" ||
        Array.isArray(payload)) {
        return false;
    }
    const data = payload.data;
    if (!Array.isArray(data)) {
        return false;
    }
    const expected = normalizeModelId(expectedModelId);
    return data.some((item) => Boolean(item &&
        typeof item ===
            "object" &&
        !Array.isArray(item) &&
        typeof item.id ===
            "string" &&
        normalizeModelId(String(item.id)) === expected));
}
export class LocalModelRuntime {
    rootDir;
    runtimeRoot;
    host = "127.0.0.1";
    port;
    // A server the runtime only connects to (externalLocalEndpoint), read once at start.
    external = externalLocalEndpoint();
    child = null;
    activeModelId = null;
    startup = null;
    provisioning = null;
    provisioningProgress = null;
    hardwareCache = null;
    constructor(options) {
        this.rootDir = path.resolve(options?.rootDir ?? localAppDataRoot());
        this.runtimeRoot = path.resolve(options?.runtimeRoot ?? packagedRuntimeRoot());
        this.port = options?.port ?? Number(process.env.LEX_LOCAL_LLM_PORT ?? 4318);
        if (!Number.isInteger(this.port) || this.port < 1024 || this.port > 65535) {
            throw new Error("LOCAL_MODEL_PORT_INVALID");
        }
        this.recoverInterruptedProvision();
        this.recoverInterruptedInactiveModelUpdate();
    }
    visionInstall = {
        state: "IDLE",
        progress: null
    };
    /** Folder of the vision model that reads doubtful OCR lines (model, projector, vision.json). */
    visionModelDir() {
        return path.join(this.rootDir, "vision");
    }
    /** models.localVision of the release manifest, the source of the files and their SHA-256. */
    visionModelSpec() {
        return visionModelFromManifest(readJson(this.manifestPath()));
    }
    /** The llama.cpp engine and the vision model, when both are installed. */
    visionOcr() {
        const config = this.readConfig();
        if (!config || !fs.existsSync(config.engine.executable))
            return null;
        const model = installedVisionModel(this.visionModelDir(), this.visionModelSpec());
        return model ? { executable: config.engine.executable, model, gpuOffload: config.engine.gpuOffload === true } : null;
    }
    visionOcrStatus() {
        const config = this.readConfig();
        const spec = this.visionModelSpec();
        return {
            available: spec !== null,
            modelId: spec?.id ?? null,
            label: spec?.displayName ?? "Model wizyjny OCR",
            license: spec?.license ?? null,
            bytes: spec ? spec.bytes + spec.projector.bytes : 0,
            installed: installedVisionModel(this.visionModelDir(), spec) !== null,
            engineInstalled: Boolean(config && fs.existsSync(config.engine.executable)),
            state: this.visionInstall.state,
            progress: this.visionInstall.progress ? { ...this.visionInstall.progress } : null,
            ...(this.visionInstall.error ? { error: this.visionInstall.error } : {})
        };
    }
    /**
     * Starts the installation; the status reports the progress. On Windows the packaged
     * install-local-vision.ps1 downloads and verifies the files like install-local-llm.ps1
     * (same verified cache); elsewhere the runtime downloads them itself.
     */
    installVisionOcr() {
        if (this.visionInstall.state === "DOWNLOADING")
            throw new Error("VISION_MODEL_INSTALL_IN_PROGRESS");
        const spec = this.visionModelSpec();
        if (!spec)
            throw new Error("VISION_MODEL_NOT_IN_MANIFEST");
        const progress = (phase, label, done = 0, total = null) => ({
            phase,
            label,
            bytesDownloaded: done,
            bytesTotal: total,
            percent: total ? Math.min(100, Math.floor((done / total) * 100)) : null,
            updatedAt: new Date().toISOString()
        });
        this.visionInstall = { state: "DOWNLOADING", progress: progress("STARTING", spec.displayName) };
        const task = process.platform === "win32"
            ? this.runVisionInstaller(spec)
            : installVisionModel(this.visionModelDir(), spec, (file) => {
                this.visionInstall.progress = progress(file.received === file.total ? "VERIFIED" : "DOWNLOAD", `vision:${file.file}`, file.received, file.total);
            });
        void task.then(() => {
            this.visionInstall = { state: "IDLE", progress: null };
        }, (error) => {
            this.visionInstall = {
                state: "FAILED",
                progress: null,
                error: (error instanceof Error ? error.message : String(error)).slice(0, 2000)
            };
        });
    }
    visionInstallerPath() {
        return path.join(this.runtimeRoot, "bootstrap", "install-local-vision.ps1");
    }
    async runVisionInstaller(spec) {
        const script = this.visionInstallerPath();
        if (!fs.existsSync(script))
            throw new Error("LOCAL_VISION_INSTALLER_MISSING");
        const powershell = process.env.SystemRoot
            ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
            : "powershell.exe";
        const args = [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            "-RuntimeRoot",
            this.runtimeRoot,
            "-ManifestPath",
            this.manifestPath(),
            "-ModelId",
            spec.id,
            "-LocalAiRoot",
            this.rootDir
        ];
        await new Promise((resolve, reject) => {
            const child = spawn(powershell, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
            let output = "";
            let buffer = "";
            const consume = (line) => {
                const progress = parseLocalAiProgressLine(line);
                if (progress)
                    this.visionInstall.progress = progress;
            };
            const timeout = setTimeout(() => {
                child.kill();
                reject(new Error("LOCAL_VISION_INSTALL_TIMEOUT"));
            }, 2 * 60 * 60_000);
            child.stdout?.setEncoding("utf8");
            child.stderr?.setEncoding("utf8");
            child.stdout?.on("data", (chunk) => {
                output = `${output}${chunk}`.slice(-16_000);
                buffer += chunk;
                let newline = buffer.indexOf("\n");
                while (newline >= 0) {
                    consume(buffer.slice(0, newline).replace(/\r$/, ""));
                    buffer = buffer.slice(newline + 1);
                    newline = buffer.indexOf("\n");
                }
            });
            child.stderr?.on("data", (chunk) => {
                output = `${output}${chunk}`.slice(-16_000);
            });
            child.once("error", (error) => {
                clearTimeout(timeout);
                reject(error);
            });
            child.once("exit", (code) => {
                clearTimeout(timeout);
                if (buffer.trim())
                    consume(buffer);
                if (code === 0)
                    resolve();
                else
                    reject(new Error(`LOCAL_VISION_INSTALL_FAILED:${code ?? "signal"}:${output}`));
            });
        });
    }
    /** Removes the model and its verified download copies. */
    removeVisionOcr() {
        if (this.visionInstall.state === "DOWNLOADING")
            throw new Error("VISION_MODEL_INSTALL_IN_PROGRESS");
        const spec = this.visionModelSpec();
        fs.rmSync(this.visionModelDir(), { recursive: true, force: true });
        const cache = localModelDownloadCache();
        if (cache && spec) {
            for (const file of [spec.filename, spec.projector.filename]) {
                fs.rmSync(path.join(cache, file), { force: true });
                fs.rmSync(path.join(cache, `${file}.part`), { force: true });
            }
        }
        this.visionInstall = { state: "IDLE", progress: null };
    }
    listModels() {
        const configured = this.readConfig();
        return this.models().map((model) => this.publicDescriptor(model, configured));
    }
    configuredModelId() {
        if (this.external)
            return this.external.modelId;
        const config = this.readConfig();
        return config
            ? normalizeModelId(config.model.id)
            : null;
    }
    qualificationForModel(modelId) {
        const canonical = normalizeModelId(modelId);
        const active = this.readConfig();
        if (active &&
            normalizeModelId(active.model.id) === canonical) {
            const current = this.readQualification();
            if (current &&
                normalizeModelId(current.modelId) === canonical) {
                return current;
            }
        }
        return this.readProfileQualification(canonical);
    }
    requiresModelPackRepair() {
        const config = this.readConfig();
        if (!config)
            return false;
        const canonical = normalizeModelId(config.model.id);
        const trusted = this.modelSpec(canonical);
        if (!trusted ||
            !trusted.sha256 ||
            !/^[a-f0-9]{64}$/i.test(trusted.sha256)) {
            return false;
        }
        return (config.model.sha256
            .toLowerCase() !==
            trusted.sha256
                .toLowerCase());
    }
    installedModelUpdateIdentity(requestedModelId) {
        const config = this.readConfig();
        const modelId = requestedModelId
            ? normalizeModelId(requestedModelId)
            : config
                ? normalizeModelId(config.model.id)
                : null;
        if (!modelId) {
            return null;
        }
        const spec = this.modelSpec(modelId);
        if (!spec) {
            return null;
        }
        const modelPath = path.join(this.rootDir, "models", spec.filename);
        if (!fs.existsSync(modelPath)) {
            return null;
        }
        const active = Boolean(config &&
            normalizeModelId(config.model.id) === modelId);
        const receipt = this.readModelPackReceipt(modelId);
        let sha256 = null;
        let contextTokens = Math.max(spec.minimumContext ??
            this.contextPolicy()
                .minimum, this.contextPolicy()
            .default);
        if (active && config) {
            if (!/^[a-f0-9]{64}$/i.test(config.model.sha256)) {
                throw new Error("LOCAL_MODEL_CONFIG_HASH_INVALID");
            }
            sha256 =
                config.model.sha256
                    .toLowerCase();
            contextTokens =
                config.context
                    .requestedTokens;
            if (receipt &&
                receipt.modelSha256
                    .toLowerCase() !==
                    sha256) {
                throw new Error("MODEL_PACK_RECEIPT_STATE_MISMATCH");
            }
        }
        else if (receipt) {
            sha256 =
                receipt.modelSha256
                    .toLowerCase();
        }
        else if (spec.sha256 &&
            /^[a-f0-9]{64}$/i.test(spec.sha256)) {
            // Legacy/on-demand installs are pinned by the application release
            // manifest even before they receive an independent model-pack receipt.
            sha256 =
                spec.sha256
                    .toLowerCase();
        }
        if (!sha256) {
            return null;
        }
        return {
            modelId,
            sha256,
            contextTokens,
            active,
            ...(receipt
                ? {
                    packVersion: receipt.packVersion,
                    signerKeyId: receipt.signerKeyId
                }
                : {})
        };
    }
    hardwareProfile() {
        const now = Date.now();
        if (this.hardwareCache &&
            this.hardwareCache.expiresAt >
                now) {
            return {
                ...this.hardwareCache.value,
                accelerators: this.hardwareCache.value
                    .accelerators.map((item) => ({
                    ...item
                }))
            };
        }
        const cpus = os.cpus();
        const accelerators = [];
        if (process.platform ===
            "win32") {
            const powershell = process.env.SystemRoot
                ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
                : "powershell.exe";
            const command = [
                "$ErrorActionPreference='SilentlyContinue'",
                "$items=@(Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion)",
                "$items | ConvertTo-Json -Compress"
            ].join("; ");
            const result = spawnSync(powershell, [
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                command
            ], {
                encoding: "utf8",
                windowsHide: true,
                timeout: 5_000
            });
            if (result.status === 0 &&
                result.stdout.trim()) {
                try {
                    const parsed = JSON.parse(result.stdout.trim());
                    const items = Array.isArray(parsed)
                        ? parsed
                        : [parsed];
                    for (const value of items.slice(0, 8)) {
                        if (!value ||
                            typeof value !==
                                "object" ||
                            Array.isArray(value)) {
                            continue;
                        }
                        const record = value;
                        if (typeof record.Name !==
                            "string" ||
                            !record.Name.trim()) {
                            continue;
                        }
                        accelerators.push({
                            name: record.Name
                                .trim()
                                .slice(0, 200),
                            ...(typeof record.DriverVersion ===
                                "string" &&
                                record.DriverVersion.trim()
                                ? {
                                    driverVersion: record.DriverVersion
                                        .trim()
                                        .slice(0, 100)
                                }
                                : {})
                        });
                    }
                }
                catch {
                    // Accelerator discovery is informational only.
                }
            }
        }
        // Apple Silicon: the GPU shares the memory and llama.cpp reaches it through Metal.
        if (macMetal())
            accelerators.push({ name: "Apple GPU (Metal)" });
        const config = this.readConfig();
        const qualification = this.readQualification();
        const configuredBackend = configBackend(config);
        const selectionMode = configSelectionMode(config);
        const gpuCandidateDetected = accelerators.some((item) => usableAcceleratorName(item.name));
        const gpuOffloadEnabled = Boolean(config &&
            (configuredBackend === "VULKAN_X64" || configuredBackend === "METAL_ARM64") &&
            config.engine.gpuOffload ===
                true &&
            qualification &&
            normalizeModelId(qualification.modelId) ===
                normalizeModelId(config.model.id) &&
            qualification
                .contextTokens ===
                config.context
                    .requestedTokens &&
            (qualification.backend ??
                configuredBackend) ===
                configuredBackend);
        const value = {
            platform: process.platform,
            arch: process.arch,
            totalMemoryBytes: os.totalmem(),
            logicalCpuCount: cpus.length,
            cpuModel: cpus[0]?.model?.trim() ||
                null,
            accelerators,
            packagedBackend: this.manifest()
                .runtime
                ?.llamaCpp
                ?.backend ??
                "UNKNOWN",
            configuredBackend,
            backendSelectionMode: selectionMode,
            gpuCandidateDetected,
            gpuOffloadEnabled,
            gpuFailure: config?.engine.gpuFailure ?? null,
            detectedAt: new Date().toISOString()
        };
        this.hardwareCache = {
            value,
            expiresAt: now + 60_000
        };
        return {
            ...value,
            accelerators: value.accelerators.map((item) => ({
                ...item
            }))
        };
    }
    backendSelectionPolicy() {
        const raw = this.manifest()
            .localAi
            ?.backendSelection;
        const allowed = Array.isArray(raw?.allowed)
            ? raw.allowed
                .filter(isBackendPreference)
            : [
                "AUTO",
                "VULKAN_X64",
                "CPU_X64_PORTABLE"
            ];
        const unique = [
            ...new Set(allowed)
        ];
        const defaultBackend = isBackendPreference(raw?.default) &&
            unique.includes(raw.default)
            ? raw.default
            : "AUTO";
        return {
            allowed: unique.length > 0
                ? unique
                : [
                    "AUTO",
                    "CPU_X64_PORTABLE"
                ],
            default: defaultBackend
        };
    }
    resolveBackend(preference) {
        const policy = this.backendSelectionPolicy();
        if (!policy.allowed.includes(preference)) {
            throw new Error("LOCAL_MODEL_BACKEND_NOT_ALLOWED:" +
                preference);
        }
        if (preference !== "AUTO") {
            return preference;
        }
        if (macMetal() && policy.allowed.includes("METAL_ARM64"))
            return "METAL_ARM64";
        return this
            .hardwareProfile()
            .gpuCandidateDetected &&
            policy.allowed.includes("VULKAN_X64")
            ? "VULKAN_X64"
            : "CPU_X64_PORTABLE";
    }
    contextPolicy() {
        const policy = this.manifest().localAi?.contextSelection;
        const minimum = finiteInteger(policy?.minimum) ? policy.minimum : 32_000;
        const maximum = finiteInteger(policy?.maximum) ? policy.maximum : 200_000;
        const step = finiteInteger(policy?.step) ? policy.step : 1_000;
        const recommendedProfiles = Array.isArray(policy?.recommendedProfiles)
            ? policy.recommendedProfiles.filter(finiteInteger)
            : [32_000, 64_000, 96_000, 128_000, 160_000, 200_000];
        const fallbackDefault = minimum;
        const defaultContext = finiteInteger(policy?.default)
            ? Math.min(maximum, Math.max(minimum, policy.default))
            : fallbackDefault;
        return {
            minimum,
            maximum,
            step,
            recommendedProfiles,
            default: defaultContext
        };
    }
    status() {
        if (this.external)
            return this.externalStatus(this.external);
        const config = this.readConfig();
        const enginePresent = Boolean(config && fs.existsSync(config.engine.executable));
        const modelsPresent = Object.fromEntries(this.models().map((model) => [
            model.id,
            fs.existsSync(path.join(this.rootDir, "models", model.filename))
        ]));
        const selectedModelId = config ? normalizeModelId(config.model.id) : null;
        const selectedPresent = selectedModelId
            ? Boolean(modelsPresent[selectedModelId])
            : false;
        const configured = Boolean(config && enginePresent && selectedPresent);
        return {
            configured,
            provisioning: Boolean(this.provisioning),
            configPath: this.configPath(),
            enginePresent,
            modelsPresent,
            selectedModelId,
            configuredContextTokens: config?.context.requestedTokens ?? null,
            activeModelId: this.activeModelId,
            state: this.provisioning
                ? "PROVISIONING"
                : this.startup
                    ? "STARTING"
                    : this.child && this.activeModelId
                        ? "READY"
                        : "STOPPED",
            endpoint: `http://${this.host}:${this.port}/v1`,
            contextPolicy: this.contextPolicy(),
            backendPolicy: this.backendSelectionPolicy(),
            qualification: this.readQualification(),
            progress: this.provisioningProgress
                ? { ...this.provisioningProgress }
                : null,
            hardware: this.hardwareProfile()
        };
    }
    async provision(modelId, contextTokens, sourceOverride, backendPreference = "AUTO") {
        if (this.external)
            throw new Error("LOCAL_MODEL_ENDPOINT_EXTERNAL");
        if (!localProvisioningSupported()) {
            throw new Error("LOCAL_MODEL_PROVISIONING_PLATFORM_UNSUPPORTED");
        }
        if (this.provisioning) {
            throw new Error("LOCAL_MODEL_PROVISIONING_IN_PROGRESS");
        }
        const canonical = normalizeModelId(modelId);
        const model = sourceOverride?.model ??
            this.modelSpec(canonical);
        if (!model ||
            normalizeModelId(model.id) !==
                canonical) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        this.validateContext(model, contextTokens);
        if (!isBackendPreference(backendPreference)) {
            throw new Error("LOCAL_MODEL_BACKEND_INVALID");
        }
        const selectedBackend = this.resolveBackend(backendPreference);
        // A newer Bielik is not in the release manifest: the provisioner gets one naming it.
        const instance = sourceOverride ? null : validBielikInstance(model);
        if (instance) {
            const manifestPath = this.stageInstanceManifest(instance);
            try {
                return await this.provision(modelId, contextTokens, { model, manifestPath }, backendPreference);
            }
            finally {
                fs.rmSync(manifestPath, { force: true });
            }
        }
        await this.stop();
        this.recoverInterruptedProvision();
        fs.mkdirSync(this.rootDir, { recursive: true });
        const configPath = this.configPath();
        const previousConfigObject = this.readConfig();
        const previousQualificationObject = this.readQualification();
        if (previousConfigObject &&
            normalizeModelId(previousConfigObject
                .model.id) !== canonical &&
            previousQualificationObject &&
            normalizeModelId(previousQualificationObject
                .modelId) ===
                normalizeModelId(previousConfigObject
                    .model.id) &&
            previousQualificationObject
                .contextTokens ===
                previousConfigObject
                    .context
                    .requestedTokens) {
            this.writeModelProfile(previousConfigObject, previousQualificationObject);
        }
        const previousConfig = fs.existsSync(configPath)
            ? fs.readFileSync(configPath)
            : null;
        const qualificationPath = this.qualificationPath();
        const previousQualification = fs.existsSync(qualificationPath)
            ? fs.readFileSync(qualificationPath)
            : null;
        const modelPackReceiptPath = this.modelPackReceiptPathForFilename(model.filename);
        const previousModelPackReceipt = fs.existsSync(modelPackReceiptPath)
            ? fs.readFileSync(modelPackReceiptPath)
            : null;
        const targetModelPath = path.join(this.rootDir, "models", model.filename);
        const rollbackModelPath = `${targetModelPath}.lex-rollback`;
        const previousTargetExisted = fs.existsSync(targetModelPath);
        const previousTargetWasActive = Boolean(previousConfigObject &&
            path.resolve(previousConfigObject
                .model.path) ===
                path.resolve(targetModelPath) &&
            fs.existsSync(targetModelPath));
        this.writeProvisionTransaction({
            schemaVersion: 1,
            modelFilename: model.filename,
            hadPreviousModel: previousTargetExisted,
            hadPreviousConfig: previousConfig !== null,
            hadPreviousQualification: previousQualification !==
                null,
            hadPreviousModelPackReceipt: previousModelPackReceipt !==
                null,
            startedAt: new Date().toISOString()
        }, previousConfig, previousQualification, previousModelPackReceipt);
        if (previousTargetWasActive) {
            fs.rmSync(rollbackModelPath, { force: true });
            fs.renameSync(targetModelPath, rollbackModelPath);
        }
        const restoreModelFile = () => {
            if (previousTargetWasActive &&
                fs.existsSync(rollbackModelPath)) {
                fs.rmSync(targetModelPath, { force: true });
                fs.renameSync(rollbackModelPath, targetModelPath);
            }
        };
        const commitModelFile = () => {
            fs.rmSync(rollbackModelPath, { force: true });
        };
        const restorePreviousConfig = () => {
            if (previousConfig) {
                fs.writeFileSync(configPath, previousConfig);
            }
            else {
                fs.rmSync(configPath, { force: true });
            }
            this.hardwareCache = null;
        };
        this.provisioningProgress = {
            phase: "STARTING",
            label: canonical,
            bytesDownloaded: 0,
            bytesTotal: null,
            percent: null,
            updatedAt: new Date().toISOString()
        };
        const task = this.runProvisioner(canonical, contextTokens, sourceOverride?.manifestPath, selectedBackend, backendPreference);
        this.provisioning = task;
        try {
            await task;
            this.hardwareCache = null;
            let config = this.readConfig();
            if (!config || normalizeModelId(config.model.id) !== canonical) {
                throw new Error("LOCAL_MODEL_PROVISIONING_CONFIG_MISSING");
            }
            this.assertConfiguredComponents(config);
            this.provisioningProgress = {
                phase: "VALIDATING_RUNTIME",
                label: canonical,
                bytesDownloaded: this.provisioningProgress
                    ?.bytesDownloaded ?? 0,
                bytesTotal: this.provisioningProgress
                    ?.bytesTotal ?? null,
                percent: 100,
                updatedAt: new Date().toISOString()
            };
            try {
                const startupStartedAt = Date.now();
                config =
                    await this
                        .ensureRunningWithAutoFallback(canonical, config);
                const tokenizerCalibration = await this
                    .calibrateTokenizer();
                const qualification = {
                    schemaVersion: 1,
                    result: "PASS",
                    modelId: canonical,
                    contextTokens: config.context.requestedTokens,
                    contextMode: config.context.mode,
                    engine: "llama.cpp",
                    backend: configBackend(config) ??
                        "CPU_X64_PORTABLE",
                    startupMs: Math.max(0, Date.now() -
                        startupStartedAt),
                    tokenizerCalibration,
                    validatedAt: new Date().toISOString()
                };
                this.writeQualification(qualification);
                this.provisioningProgress = {
                    phase: "READY",
                    label: canonical,
                    bytesDownloaded: this.provisioningProgress
                        ?.bytesDownloaded ?? 0,
                    bytesTotal: this.provisioningProgress
                        ?.bytesTotal ?? null,
                    percent: 100,
                    updatedAt: new Date().toISOString()
                };
            }
            catch (error) {
                restorePreviousConfig();
                const detail = error instanceof Error
                    ? error.message
                    : String(error);
                throw new Error(`LOCAL_MODEL_RESOURCE_VALIDATION_FAILED:${detail}`);
            }
            finally {
                await this.stop();
            }
            if (sourceOverride?.beforeCommit) {
                await sourceOverride
                    .beforeCommit();
            }
            this.writeModelProfile(config, this.readQualification());
            commitModelFile();
            this.clearProvisionTransaction(model.filename);
            return {
                model: this.publicDescriptor(model, config),
                contextTokens: config.context.requestedTokens,
                configPath
            };
        }
        catch (error) {
            restoreModelFile();
            restorePreviousConfig();
            if (previousQualification) {
                fs.writeFileSync(qualificationPath, previousQualification);
            }
            else {
                fs.rmSync(qualificationPath, { force: true });
            }
            if (previousModelPackReceipt) {
                fs.writeFileSync(modelPackReceiptPath, previousModelPackReceipt);
            }
            else {
                fs.rmSync(modelPackReceiptPath, { force: true });
            }
            this.clearProvisionTransaction(model.filename);
            this.provisioningProgress = {
                phase: "FAILED",
                label: canonical,
                bytesDownloaded: this.provisioningProgress
                    ?.bytesDownloaded ?? 0,
                bytesTotal: this.provisioningProgress
                    ?.bytesTotal ?? null,
                percent: this.provisioningProgress
                    ?.percent ?? null,
                updatedAt: new Date().toISOString()
            };
            throw error;
        }
        finally {
            this.provisioning = null;
        }
    }
    async reconfigureContext(modelId, contextTokens) {
        if (this.provisioning) {
            throw new Error("LOCAL_MODEL_PROVISIONING_IN_PROGRESS");
        }
        const config = this.readConfig();
        if (!config) {
            throw new Error("LOCAL_MODEL_NOT_CONFIGURED");
        }
        const canonical = normalizeModelId(modelId);
        if (normalizeModelId(config.model.id) !== canonical) {
            throw new Error("LOCAL_MODEL_RECONFIGURE_MODEL_MISMATCH");
        }
        const model = this.modelSpec(canonical);
        if (!model) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        this.validateContext(model, contextTokens);
        this.assertConfiguredComponents(config);
        await this.stop();
        const configPath = this.configPath();
        const previousConfig = fs.readFileSync(configPath);
        const updated = {
            ...config,
            configuredAt: new Date()
                .toISOString(),
            context: {
                requestedTokens: contextTokens,
                mode: contextTokens >
                    config.model
                        .nativeContext
                    ? "YARN_EXTENDED"
                    : "NATIVE_OR_REDUCED",
                extendedBeyondNative: contextTokens >
                    config.model
                        .nativeContext,
                ropeScale: Math.max(1, contextTokens /
                    config.model
                        .nativeContext)
            }
        };
        this.writeConfig(updated);
        this.provisioningProgress = {
            phase: "VALIDATING_RUNTIME",
            label: canonical,
            bytesDownloaded: 0,
            bytesTotal: 0,
            percent: 100,
            updatedAt: new Date().toISOString()
        };
        try {
            const startedAt = Date.now();
            const validatedConfig = await this
                .ensureRunningWithAutoFallback(canonical, updated);
            const tokenizerCalibration = await this
                .calibrateTokenizer();
            const qualification = {
                schemaVersion: 1,
                result: "PASS",
                modelId: canonical,
                contextTokens,
                contextMode: validatedConfig
                    .context.mode,
                engine: "llama.cpp",
                backend: configBackend(validatedConfig) ??
                    "CPU_X64_PORTABLE",
                startupMs: Math.max(0, Date.now() -
                    startedAt),
                tokenizerCalibration,
                validatedAt: new Date()
                    .toISOString()
            };
            this.writeQualification(qualification);
            this.writeModelProfile(validatedConfig, qualification);
            this.provisioningProgress = {
                phase: "READY",
                label: canonical,
                bytesDownloaded: 0,
                bytesTotal: 0,
                percent: 100,
                updatedAt: new Date().toISOString()
            };
            return {
                model: this.publicDescriptor(model, this.readConfig() ??
                    updated),
                contextTokens,
                configPath
            };
        }
        catch (error) {
            fs.writeFileSync(configPath, previousConfig);
            this.hardwareCache = null;
            this.provisioningProgress = {
                phase: "FAILED",
                label: canonical,
                bytesDownloaded: 0,
                bytesTotal: 0,
                percent: null,
                updatedAt: new Date().toISOString()
            };
            const detail = error instanceof Error
                ? error.message
                : String(error);
            throw new Error(`LOCAL_MODEL_CONTEXT_RECONFIGURATION_FAILED:${detail}`);
        }
        finally {
            await this.stop();
        }
    }
    async applyVerifiedModelPack(args) {
        const entry = args.target.model;
        const canonical = normalizeModelId(entry.id);
        const installed = this.installedModelUpdateIdentity(canonical);
        if (!installed ||
            installed.modelId !==
                canonical) {
            throw new Error("MODEL_PACK_UPDATE_MODEL_NOT_INSTALLED");
        }
        if (installed.packVersion) {
            const versionComparison = compareVersions(args.target.packVersion, installed.packVersion);
            if (versionComparison < 0) {
                throw new Error("MODEL_PACK_UPDATE_ROLLBACK_BLOCKED");
            }
            if (versionComparison === 0 &&
                installed.sha256 !==
                    entry.sha256
                        .toLowerCase()) {
                throw new Error("MODEL_PACK_UPDATE_VERSION_HASH_CONFLICT");
            }
        }
        if (!args.force &&
            installed.sha256 ===
                entry.sha256
                    .toLowerCase()) {
            throw new Error("MODEL_PACK_UPDATE_NOT_AVAILABLE");
        }
        const trustedModel = this.modelSpec(canonical);
        if (!trustedModel) {
            throw new Error("MODEL_PACK_UPDATE_MODEL_UNKNOWN");
        }
        if (trustedModel.filename !==
            entry.filename ||
            trustedModel.quantization !==
                entry.quantization ||
            trustedModel.nativeContext !==
                entry.nativeContext ||
            (trustedModel.minimumContext ??
                this.contextPolicy()
                    .minimum) !==
                entry.minimumContext ||
            (trustedModel
                .maximumRuntimeContext ??
                trustedModel
                    .nativeContext) !==
                entry.maximumRuntimeContext ||
            (trustedModel.license ??
                "") !== entry.license) {
            throw new Error("MODEL_PACK_UPDATE_METADATA_CHANGE_REQUIRES_APP_UPDATE");
        }
        this.validateContext(trustedModel, args.contextTokens);
        const rawManifest = JSON.parse(fs.readFileSync(this.manifestPath(), "utf8"));
        const rawModels = (rawManifest.models &&
            typeof rawManifest.models ===
                "object" &&
            !Array.isArray(rawManifest.models))
            ? rawManifest.models
            : null;
        const localLlm = Array.isArray(rawModels?.localLlm)
            ? rawModels.localLlm
            : [];
        const trustedRaw = localLlm.find((value) => value.id === canonical);
        if (!trustedRaw) {
            throw new Error("MODEL_PACK_UPDATE_TRUSTED_MODEL_MISSING");
        }
        const stagingRoot = path.join(this.rootDir, "staging");
        fs.mkdirSync(stagingRoot, { recursive: true });
        const nonce = `${Date.now()}-${process.pid}`;
        const manifestPath = path.join(stagingRoot, `model-pack-${nonce}.json`);
        const stagedManifest = {
            ...rawManifest,
            models: {
                ...rawModels,
                localLlm: [
                    {
                        ...trustedRaw,
                        url: entry.url,
                        sha256: entry.sha256
                            .toLowerCase()
                    }
                ]
            }
        };
        fs.writeFileSync(manifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`, {
            encoding: "utf8",
            flag: "wx"
        });
        let committedReceipt = null;
        const existingConfig = this.readConfig();
        const preserveActiveConfiguration = Boolean(existingConfig &&
            normalizeModelId(existingConfig.model.id) !== canonical);
        const backendPreference = args.backendPreference ??
            configSelectionMode(existingConfig) ??
            "AUTO";
        if (preserveActiveConfiguration) {
            this.beginInactiveModelUpdate(canonical);
        }
        try {
            const result = await this.provision(canonical, args.contextTokens, {
                model: trustedModel,
                manifestPath,
                beforeCommit: () => {
                    const config = this.readConfig();
                    if (!config ||
                        config.model.sha256
                            .toLowerCase() !==
                            entry.sha256
                                .toLowerCase()) {
                        throw new Error("MODEL_PACK_UPDATE_CONFIG_HASH_MISMATCH");
                    }
                    const receipt = {
                        schemaVersion: 1,
                        kind: "LEX_MACHINA_MODEL_PACK_INSTALL",
                        packVersion: args.target
                            .packVersion,
                        signerKeyId: args.target
                            .signerKeyId,
                        indexSha256: args.target
                            .indexSha256,
                        modelId: canonical,
                        modelSha256: entry.sha256
                            .toLowerCase(),
                        installedAt: new Date()
                            .toISOString()
                    };
                    this.writeModelPackReceipt(receipt);
                    committedReceipt =
                        receipt;
                }
            }, backendPreference);
            if (!committedReceipt) {
                throw new Error("MODEL_PACK_UPDATE_RECEIPT_MISSING");
            }
            if (preserveActiveConfiguration) {
                this.restoreInactiveModelUpdate();
            }
            return {
                ...result,
                model: this.publicDescriptor(trustedModel, this.readConfig()),
                receipt: committedReceipt
            };
        }
        catch (error) {
            if (preserveActiveConfiguration &&
                fs.existsSync(this.inactiveModelUpdateTransactionPath())) {
                this.restoreInactiveModelUpdate();
            }
            throw error;
        }
        finally {
            fs.rmSync(manifestPath, { force: true });
        }
    }
    async repair() {
        const config = this.readConfig();
        if (!config) {
            throw new Error("LOCAL_MODEL_NOT_CONFIGURED");
        }
        return await this.provision(normalizeModelId(config.model.id), config.context.requestedTokens, undefined, configSelectionMode(config) ?? "AUTO");
    }
    async remove(modelId) {
        if (this.provisioning) {
            throw new Error("LOCAL_MODEL_PROVISIONING_IN_PROGRESS");
        }
        const canonical = normalizeModelId(modelId);
        const model = this.modelSpec(canonical);
        if (!model) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        if (path.basename(model.filename) !== model.filename ||
            model.filename.includes("..")) {
            throw new Error("LOCAL_MODEL_FILENAME_INVALID");
        }
        await this.stop();
        const target = path.join(this.rootDir, "models", model.filename);
        // The model file, its unfinished downloads and the installer's verified
        // download cache: "Usuń model" frees the disk, not only the active copy.
        const cache = localModelDownloadCache();
        const files = [
            target,
            `${target}.part`,
            `${target}.tmp`,
            ...(cache ? [path.join(cache, model.filename), path.join(cache, `${model.filename}.part`)] : [])
        ];
        for (const file of files) {
            // A llama-server that has not exited yet still holds the file on Windows.
            fs.rmSync(file, { force: true, maxRetries: 10, retryDelay: 300 });
        }
        const left = files.filter((file) => fs.existsSync(file));
        if (left.length) {
            throw new Error(`LOCAL_MODEL_REMOVE_FAILED:${left.map((file) => path.basename(file)).join(",")}`);
        }
        const config = this.readConfig();
        const configRemoved = Boolean(config &&
            normalizeModelId(config.model.id) === canonical);
        if (configRemoved) {
            fs.rmSync(this.configPath(), { force: true });
        }
        fs.rmSync(this.modelPackReceiptPathForFilename(model.filename), { force: true });
        const legacyReceipt = this.readLegacyModelPackReceipt();
        if (legacyReceipt &&
            normalizeModelId(legacyReceipt.modelId) === canonical) {
            fs.rmSync(this.legacyModelPackReceiptPath(), { force: true });
        }
        const qualification = this.readQualification();
        if (qualification?.modelId ===
            canonical) {
            fs.rmSync(this.qualificationPath(), { force: true });
        }
        fs.rmSync(this.profileConfigPath(canonical), { force: true });
        fs.rmSync(this.profileQualificationPath(canonical), { force: true });
        return {
            removedModelId: canonical,
            configRemoved
        };
    }
    async ensureRunning(id) {
        const canonical = normalizeModelId(id);
        const spec = this.modelSpec(canonical);
        if (!spec)
            throw new Error("LOCAL_MODEL_UNKNOWN");
        if (this.external) {
            // The server serves one model; another one is not this machine's to start.
            if (canonical !== this.external.modelId)
                throw new Error(`LOCAL_MODEL_ENDPOINT_SERVES_OTHER:${this.external.modelId}`);
            return this.publicDescriptor(spec, null);
        }
        let config = this.readConfig();
        if (!config ||
            normalizeModelId(config.model.id) !== canonical) {
            const profile = this.readProfileConfig(canonical);
            if (!profile) {
                const targetModelPath = path.join(this.rootDir, "models", spec.filename);
                if (!localProvisioningSupported() ||
                    !fs.existsSync(targetModelPath)) {
                    throw new Error(`LOCAL_MODEL_PROFILE_NOT_CONFIGURED:${canonical}`);
                }
                const policy = this.contextPolicy();
                const minimum = Math.max(policy.minimum, spec.minimumContext ??
                    policy.minimum);
                const maximum = Math.min(policy.maximum, spec.maximumRuntimeContext ??
                    spec.nativeContext);
                const recoveryContext = Math.min(maximum, Math.max(minimum, policy.default));
                const backendPreference = configSelectionMode(config) ?? "AUTO";
                await this.provision(canonical, recoveryContext, undefined, backendPreference);
                config =
                    this.readConfig();
                if (!config ||
                    normalizeModelId(config.model.id) !== canonical) {
                    throw new Error(`LOCAL_MODEL_PROFILE_RECOVERY_FAILED:${canonical}`);
                }
            }
            const recoveredProfile = this.readProfileConfig(canonical);
            const qualification = this.readProfileQualification(canonical);
            const activeProfile = recoveredProfile ??
                profile;
            if (!activeProfile ||
                !qualification ||
                qualification
                    .contextTokens !==
                    activeProfile.context
                        .requestedTokens) {
                throw new Error(`LOCAL_MODEL_PROFILE_NOT_QUALIFIED:${canonical}`);
            }
            await this.stop();
            this.writeConfig(activeProfile);
            this.writeQualification(qualification);
            config = activeProfile;
        }
        if (this.child &&
            this.activeModelId === canonical &&
            !this.startup &&
            await this.isHealthy() &&
            await this.isServingModel(canonical)) {
            return this.publicDescriptor(spec, config);
        }
        if (this.startup && this.activeModelId === canonical) {
            await this.startup;
            return this.publicDescriptor(spec, config);
        }
        const gpuRetry = this.gpuRetryConfig(config);
        if (gpuRetry) {
            await this.stop();
            this.activeModelId = canonical;
            this.startup = this.launch(gpuRetry);
            try {
                await this.startup;
                this.writeConfig(gpuRetry);
                const qualification = this.readQualification();
                if (qualification && normalizeModelId(qualification.modelId) === canonical) {
                    this.writeQualification({ ...qualification, backend: "VULKAN_X64" });
                }
                return this.publicDescriptor(spec, gpuRetry);
            }
            catch (error) {
                await this.stop();
                config = {
                    ...config,
                    engine: {
                        ...config.engine,
                        gpuExecutable: gpuRetry.engine.executable,
                        gpuFailure: {
                            at: new Date().toISOString(),
                            error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
                            appVersion: CURRENT_APPLICATION_VERSION
                        },
                        gpuRetriedVersion: CURRENT_APPLICATION_VERSION
                    }
                };
                this.writeConfig(config);
            }
            finally {
                this.startup = null;
            }
        }
        await this.stop();
        this.assertConfiguredComponents(config);
        this.activeModelId = canonical;
        this.startup = this.launch(config);
        try {
            await this.startup;
            return this.publicDescriptor(spec, config);
        }
        catch (error) {
            await this.stop();
            throw error;
        }
        finally {
            this.startup = null;
        }
    }
    // Chat answers on the local model (shared) and the vision step that stops it (exclusive).
    // Before, the vision step of a document read in the background stopped the model in the
    // middle of a chat answer, and a chat message started it again under the vision model.
    generations = 0;
    exclusive = false;
    lockWaiters = [];
    wakeLockWaiters() {
        for (const wake of this.lockWaiters.splice(0))
            wake();
    }
    /** One chat answer on the local model: waits while the vision step holds the model. */
    async withGeneration(fn) {
        while (this.exclusive)
            await new Promise((resolve) => this.lockWaiters.push(resolve));
        this.generations += 1;
        this.lastUsedAt = Date.now();
        try {
            return await fn();
        }
        finally {
            this.generations -= 1;
            this.lastUsedAt = Date.now();
            this.wakeLockWaiters();
        }
    }
    // The memory of the model (on the card about 10-11 GB of 12 for Bielik with 32k context) is
    // given back when it is not used: before, a model once started stayed loaded until the app
    // closed, and OCR on the card ran in what was left. It starts again on the next answer.
    lastUsedAt = Date.now();
    /** Whether the model is loaded and has not answered for at least `idleMs`. */
    idleFor(idleMs, now = Date.now()) {
        return this.child !== null && !this.startup && this.generations === 0 && !this.exclusive && now - this.lastUsedAt >= idleMs;
    }
    /** Stops a loaded model that has been idle for `idleMs` (memory for OCR, other programs). */
    async releaseIfIdle(idleMs, reason) {
        if (this.external || !this.idleFor(idleMs))
            return false;
        process.stderr.write(`LOCAL_MODEL_RELEASED:${reason}:idle=${Math.round((Date.now() - this.lastUsedAt) / 1000)}s\n`);
        await this.stop();
        return true;
    }
    /** Whether the model is in memory now (for the OCR statistics). */
    get resident() {
        return this.child !== null;
    }
    /**
     * The vision step: waits for running chat answers, holds new ones back until it ends. An
     * answer still running after `maxWaitMs` (a tool of that answer may be reading this very
     * document) gives `fallback()` instead: no deadlock, the step is skipped.
     */
    async withExclusiveModel(fn, fallback, maxWaitMs = 120_000) {
        while (this.exclusive)
            await new Promise((resolve) => this.lockWaiters.push(resolve));
        this.exclusive = true;
        try {
            const deadline = Date.now() + maxWaitMs;
            while (this.generations > 0) {
                const left = deadline - Date.now();
                if (left <= 0)
                    return fallback();
                await new Promise((resolve) => {
                    const timer = setTimeout(resolve, left);
                    this.lockWaiters.push(() => {
                        clearTimeout(timer);
                        resolve();
                    });
                });
            }
            return await fn();
        }
        finally {
            this.exclusive = false;
            this.wakeLockWaiters();
        }
    }
    async stop() {
        if (this.external)
            return;
        const child = this.child;
        this.child = null;
        this.startup = null;
        this.activeModelId = null;
        if (!child || child.killed)
            return;
        child.kill();
        await new Promise((resolve) => {
            const timeout = setTimeout(resolve, 2_000);
            child.once("exit", () => {
                clearTimeout(timeout);
                resolve();
            });
        });
    }
    manifestPath() {
        return path.join(this.runtimeRoot, "release-source.json");
    }
    provisionerPath() {
        return path.join(this.runtimeRoot, "bootstrap", "install-local-llm.ps1");
    }
    configPath() {
        return path.join(this.rootDir, "config.json");
    }
    provisionTransactionPath() {
        return path.join(this.rootDir, "provision-transaction.json");
    }
    inactiveModelUpdateTransactionPath() {
        return path.join(this.rootDir, "inactive-model-update-transaction.json");
    }
    inactiveModelUpdateConfigBackupPath() {
        return `${this.configPath()}.inactive-update-backup`;
    }
    inactiveModelUpdateQualificationBackupPath() {
        return `${this.qualificationPath()}.inactive-update-backup`;
    }
    beginInactiveModelUpdate(targetModelId) {
        const marker = this.inactiveModelUpdateTransactionPath();
        const configBackup = this.inactiveModelUpdateConfigBackupPath();
        const qualificationBackup = this.inactiveModelUpdateQualificationBackupPath();
        fs.rmSync(marker, { force: true });
        fs.rmSync(configBackup, { force: true });
        fs.rmSync(qualificationBackup, { force: true });
        const hadPreviousConfig = fs.existsSync(this.configPath());
        const hadPreviousQualification = fs.existsSync(this.qualificationPath());
        if (hadPreviousConfig) {
            fs.copyFileSync(this.configPath(), configBackup);
        }
        if (hadPreviousQualification) {
            fs.copyFileSync(this.qualificationPath(), qualificationBackup);
        }
        const transaction = {
            schemaVersion: 1,
            targetModelId: normalizeModelId(targetModelId),
            hadPreviousConfig,
            hadPreviousQualification,
            startedAt: new Date().toISOString()
        };
        const temporary = `${marker}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify(transaction, null, 2)}\n`, {
            encoding: "utf8",
            flag: "wx"
        });
        fs.renameSync(temporary, marker);
    }
    restoreInactiveModelUpdate() {
        const marker = this.inactiveModelUpdateTransactionPath();
        if (!fs.existsSync(marker)) {
            return;
        }
        let transaction;
        try {
            transaction =
                JSON.parse(fs.readFileSync(marker, "utf8"));
        }
        catch {
            throw new Error("INACTIVE_MODEL_UPDATE_MARKER_INVALID");
        }
        if (transaction.schemaVersion !== 1 ||
            typeof transaction.targetModelId !==
                "string" ||
            !transaction.targetModelId.startsWith("local/") ||
            typeof transaction.hadPreviousConfig !==
                "boolean" ||
            typeof transaction.hadPreviousQualification !==
                "boolean" ||
            typeof transaction.startedAt !==
                "string" ||
            Number.isNaN(Date.parse(transaction.startedAt))) {
            throw new Error("INACTIVE_MODEL_UPDATE_MARKER_INVALID");
        }
        const configBackup = this.inactiveModelUpdateConfigBackupPath();
        const qualificationBackup = this.inactiveModelUpdateQualificationBackupPath();
        if (transaction.hadPreviousConfig) {
            if (!fs.existsSync(configBackup)) {
                throw new Error("INACTIVE_MODEL_UPDATE_CONFIG_BACKUP_MISSING");
            }
            fs.copyFileSync(configBackup, this.configPath());
        }
        else {
            fs.rmSync(this.configPath(), { force: true });
        }
        if (transaction.hadPreviousQualification) {
            if (!fs.existsSync(qualificationBackup)) {
                throw new Error("INACTIVE_MODEL_UPDATE_QUALIFICATION_BACKUP_MISSING");
            }
            fs.copyFileSync(qualificationBackup, this.qualificationPath());
        }
        else {
            fs.rmSync(this.qualificationPath(), { force: true });
        }
        fs.rmSync(configBackup, { force: true });
        fs.rmSync(qualificationBackup, { force: true });
        fs.rmSync(marker, { force: true });
        this.hardwareCache = null;
    }
    recoverInterruptedInactiveModelUpdate() {
        const marker = this.inactiveModelUpdateTransactionPath();
        if (!fs.existsSync(marker)) {
            return;
        }
        try {
            this.restoreInactiveModelUpdate();
        }
        catch (error) {
            const detail = error instanceof Error
                ? error.message
                : String(error);
            throw new Error(`INACTIVE_MODEL_UPDATE_RECOVERY_FAILED:${detail}`);
        }
    }
    configRollbackPath() {
        return `${this.configPath()}.lex-rollback`;
    }
    qualificationRollbackPath() {
        return `${this.qualificationPath()}.lex-rollback`;
    }
    modelPackReceiptRollbackPath(modelFilename) {
        return `${this.modelPackReceiptPathForFilename(modelFilename)}.lex-rollback`;
    }
    writeProvisionTransaction(transaction, previousConfig, previousQualification, previousModelPackReceipt) {
        fs.mkdirSync(this.rootDir, { recursive: true });
        const configBackup = this.configRollbackPath();
        const qualificationBackup = this.qualificationRollbackPath();
        const modelPackReceiptBackup = this.modelPackReceiptRollbackPath(transaction.modelFilename);
        const marker = this.provisionTransactionPath();
        fs.rmSync(configBackup, { force: true });
        fs.rmSync(qualificationBackup, { force: true });
        fs.rmSync(modelPackReceiptBackup, { force: true });
        fs.rmSync(marker, { force: true });
        if (previousConfig) {
            fs.writeFileSync(configBackup, previousConfig, { flag: "wx" });
        }
        if (previousQualification) {
            fs.writeFileSync(qualificationBackup, previousQualification, { flag: "wx" });
        }
        if (previousModelPackReceipt) {
            fs.writeFileSync(modelPackReceiptBackup, previousModelPackReceipt, { flag: "wx" });
        }
        const temporary = `${marker}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify(transaction, null, 2)}\n`, {
            encoding: "utf8",
            flag: "wx"
        });
        fs.renameSync(temporary, marker);
    }
    clearProvisionTransaction(modelFilename) {
        fs.rmSync(this.configRollbackPath(), { force: true });
        fs.rmSync(this.qualificationRollbackPath(), { force: true });
        fs.rmSync(this.modelPackReceiptRollbackPath(modelFilename), { force: true });
        fs.rmSync(this.provisionTransactionPath(), { force: true });
    }
    recoverInterruptedProvision() {
        const marker = this.provisionTransactionPath();
        if (!fs.existsSync(marker)) {
            return;
        }
        let transaction;
        try {
            transaction =
                JSON.parse(fs.readFileSync(marker, "utf8"));
        }
        catch {
            throw new Error("LOCAL_MODEL_RECOVERY_MARKER_INVALID");
        }
        if (transaction.schemaVersion !== 1 ||
            typeof transaction.modelFilename !==
                "string" ||
            transaction.modelFilename !==
                path.basename(transaction.modelFilename) ||
            !/^[A-Za-z0-9._-]+\.gguf$/i.test(transaction.modelFilename) ||
            typeof transaction.hadPreviousModel !==
                "boolean" ||
            typeof transaction.hadPreviousConfig !==
                "boolean" ||
            typeof transaction.hadPreviousQualification !==
                "boolean" ||
            typeof transaction.hadPreviousModelPackReceipt !==
                "boolean") {
            throw new Error("LOCAL_MODEL_RECOVERY_MARKER_INVALID");
        }
        const target = path.join(this.rootDir, "models", transaction.modelFilename);
        const rollback = `${target}.lex-rollback`;
        const configBackup = this.configRollbackPath();
        const qualificationBackup = this.qualificationRollbackPath();
        const modelPackReceiptBackup = this.modelPackReceiptRollbackPath(transaction.modelFilename);
        try {
            if (transaction.hadPreviousModel) {
                if (fs.existsSync(rollback)) {
                    fs.rmSync(target, { force: true });
                    fs.renameSync(rollback, target);
                }
                else if (!fs.existsSync(target)) {
                    throw new Error("LOCAL_MODEL_RECOVERY_MODEL_BACKUP_MISSING");
                }
            }
            else {
                fs.rmSync(target, { force: true });
                fs.rmSync(rollback, { force: true });
            }
            if (transaction.hadPreviousConfig) {
                if (!fs.existsSync(configBackup)) {
                    throw new Error("LOCAL_MODEL_RECOVERY_CONFIG_BACKUP_MISSING");
                }
                fs.copyFileSync(configBackup, this.configPath());
            }
            else {
                fs.rmSync(this.configPath(), { force: true });
            }
            if (transaction.hadPreviousQualification) {
                if (!fs.existsSync(qualificationBackup)) {
                    throw new Error("LOCAL_MODEL_RECOVERY_QUALIFICATION_BACKUP_MISSING");
                }
                fs.copyFileSync(qualificationBackup, this.qualificationPath());
            }
            else {
                fs.rmSync(this.qualificationPath(), { force: true });
            }
            if (transaction.hadPreviousModelPackReceipt) {
                if (!fs.existsSync(modelPackReceiptBackup)) {
                    throw new Error("LOCAL_MODEL_RECOVERY_MODEL_PACK_RECEIPT_BACKUP_MISSING");
                }
                fs.copyFileSync(modelPackReceiptBackup, this.modelPackReceiptPathForFilename(transaction.modelFilename));
            }
            else {
                fs.rmSync(this.modelPackReceiptPathForFilename(transaction.modelFilename), { force: true });
            }
            this.clearProvisionTransaction(transaction.modelFilename);
        }
        catch (error) {
            const detail = error instanceof Error
                ? error.message
                : String(error);
            throw new Error(`LOCAL_MODEL_RECOVERY_FAILED:${detail}`);
        }
    }
    legacyModelPackReceiptPath() {
        return path.join(this.rootDir, "model-pack-install.json");
    }
    modelPackReceiptPathForFilename(modelFilename) {
        if (modelFilename !==
            path.basename(modelFilename) ||
            !/^[A-Za-z0-9._-]+\.gguf$/i.test(modelFilename)) {
            throw new Error("MODEL_PACK_RECEIPT_FILENAME_INVALID");
        }
        return path.join(this.rootDir, "models", `${modelFilename}.model-pack.json`);
    }
    modelPackReceiptPathForModel(modelId) {
        const model = this.modelSpec(normalizeModelId(modelId));
        if (!model) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        return this
            .modelPackReceiptPathForFilename(model.filename);
    }
    parseModelPackReceipt(target) {
        if (!fs.existsSync(target)) {
            return null;
        }
        const receipt = readJson(target);
        if (!receipt ||
            receipt.schemaVersion !== 1 ||
            receipt.kind !==
                "LEX_MACHINA_MODEL_PACK_INSTALL" ||
            typeof receipt.packVersion !==
                "string" ||
            !/^\d+\.\d+\.\d+$/.test(receipt.packVersion) ||
            typeof receipt.signerKeyId !==
                "string" ||
            !/^[A-Za-z0-9._-]{3,96}$/.test(receipt.signerKeyId) ||
            typeof receipt.indexSha256 !==
                "string" ||
            !/^[a-f0-9]{64}$/i.test(receipt.indexSha256) ||
            typeof receipt.modelId !==
                "string" ||
            receipt.modelId.length < 3 ||
            receipt.modelId.length > 160 ||
            typeof receipt.modelSha256 !==
                "string" ||
            !/^[a-f0-9]{64}$/i.test(receipt.modelSha256) ||
            typeof receipt.installedAt !==
                "string" ||
            Number.isNaN(Date.parse(receipt.installedAt))) {
            throw new Error("MODEL_PACK_RECEIPT_INVALID");
        }
        return {
            ...receipt,
            modelId: normalizeModelId(receipt.modelId),
            indexSha256: receipt.indexSha256
                .toLowerCase(),
            modelSha256: receipt.modelSha256
                .toLowerCase()
        };
    }
    readLegacyModelPackReceipt() {
        return this.parseModelPackReceipt(this.legacyModelPackReceiptPath());
    }
    readModelPackReceipt(modelId) {
        const canonical = normalizeModelId(modelId);
        const current = this.parseModelPackReceipt(this.modelPackReceiptPathForModel(canonical));
        if (current) {
            if (normalizeModelId(current.modelId) !== canonical) {
                throw new Error("MODEL_PACK_RECEIPT_STATE_MISMATCH");
            }
            return current;
        }
        const legacy = this.readLegacyModelPackReceipt();
        if (legacy &&
            normalizeModelId(legacy.modelId) === canonical) {
            return legacy;
        }
        return null;
    }
    writeModelPackReceipt(receipt) {
        const target = this.modelPackReceiptPathForModel(receipt.modelId);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const temporary = `${target}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify(receipt, null, 2)}\n`, {
            encoding: "utf8",
            flag: "w"
        });
        fs.renameSync(temporary, target);
        const legacy = this.readLegacyModelPackReceipt();
        if (legacy &&
            normalizeModelId(legacy.modelId) ===
                normalizeModelId(receipt.modelId)) {
            fs.rmSync(this.legacyModelPackReceiptPath(), { force: true });
        }
    }
    qualificationPath() {
        return path.join(this.rootDir, "context-qualification.json");
    }
    readQualification() {
        const receipt = readJson(this.qualificationPath());
        if (!receipt ||
            receipt.schemaVersion !== 1 ||
            receipt.result !== "PASS" ||
            typeof receipt.modelId !== "string" ||
            !finiteInteger(receipt.contextTokens) ||
            ![
                "NATIVE_OR_REDUCED",
                "YARN_EXTENDED"
            ].includes(receipt.contextMode) ||
            receipt.engine !==
                "llama.cpp" ||
            (receipt.backend !==
                undefined &&
                !isBackendId(receipt.backend)) ||
            !Number.isFinite(receipt.startupMs) ||
            receipt.startupMs < 0 ||
            (!receipt.tokenizerCalibration ||
                (receipt
                    .tokenizerCalibration
                    .endpoint !==
                    "/tokenize" ||
                    !finiteInteger(receipt
                        .tokenizerCalibration
                        .sampleCount) ||
                    receipt
                        .tokenizerCalibration
                        .sampleCount < 1 ||
                    !Number.isFinite(receipt
                        .tokenizerCalibration
                        .observedMinCharsPerToken) ||
                    receipt
                        .tokenizerCalibration
                        .observedMinCharsPerToken <= 0 ||
                    !Number.isFinite(receipt
                        .tokenizerCalibration
                        .conservativeCharsPerToken) ||
                    receipt
                        .tokenizerCalibration
                        .conservativeCharsPerToken < 1 ||
                    receipt
                        .tokenizerCalibration
                        .conservativeCharsPerToken > 3 ||
                    typeof receipt
                        .tokenizerCalibration
                        .calibratedAt !==
                        "string" ||
                    Number.isNaN(Date.parse(receipt
                        .tokenizerCalibration
                        .calibratedAt)))) ||
            typeof receipt.validatedAt !==
                "string" ||
            Number.isNaN(Date.parse(receipt.validatedAt))) {
            return null;
        }
        return {
            ...receipt,
            modelId: normalizeModelId(receipt.modelId)
        };
    }
    writeQualification(receipt) {
        fs.mkdirSync(this.rootDir, { recursive: true });
        const target = this.qualificationPath();
        const temporary = `${target}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
        fs.renameSync(temporary, target);
        this.hardwareCache = null;
    }
    profilesRoot() {
        return path.join(this.rootDir, "profiles");
    }
    profileConfigPath(modelId) {
        const model = this.modelSpec(normalizeModelId(modelId));
        if (!model) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        return path.join(this.profilesRoot(), `${model.filename}.config.json`);
    }
    profileQualificationPath(modelId) {
        const model = this.modelSpec(normalizeModelId(modelId));
        if (!model) {
            throw new Error("LOCAL_MODEL_UNKNOWN");
        }
        return path.join(this.profilesRoot(), `${model.filename}.qualification.json`);
    }
    readProfileConfig(modelId) {
        const canonical = normalizeModelId(modelId);
        const config = readJson(this.profileConfigPath(canonical));
        if (!config ||
            config.schemaVersion !== 1 ||
            typeof config.model?.id !==
                "string" ||
            normalizeModelId(config.model.id) !== canonical ||
            typeof config.model?.path !==
                "string" ||
            !fs.existsSync(config.model.path) ||
            !finiteInteger(config.context
                ?.requestedTokens) ||
            !finiteInteger(config.model
                ?.nativeContext) ||
            typeof config.engine
                ?.executable !==
                "string") {
            return null;
        }
        return config;
    }
    readProfileQualification(modelId) {
        const canonical = normalizeModelId(modelId);
        const value = readJson(this.profileQualificationPath(canonical));
        if (!value ||
            value.schemaVersion !== 1 ||
            value.result !== "PASS" ||
            typeof value.modelId !==
                "string" ||
            normalizeModelId(value.modelId) !== canonical ||
            !finiteInteger(value.contextTokens) ||
            ![
                "NATIVE_OR_REDUCED",
                "YARN_EXTENDED"
            ].includes(value.contextMode) ||
            value.engine !==
                "llama.cpp" ||
            typeof value.validatedAt !==
                "string" ||
            Number.isNaN(Date.parse(value.validatedAt))) {
            return null;
        }
        return value;
    }
    writeModelProfile(config, qualification) {
        const canonical = normalizeModelId(config.model.id);
        fs.mkdirSync(this.profilesRoot(), { recursive: true });
        const configTarget = this.profileConfigPath(canonical);
        const configTemporary = `${configTarget}.tmp`;
        fs.writeFileSync(configTemporary, `${JSON.stringify(config, null, 2)}\n`, "utf8");
        fs.renameSync(configTemporary, configTarget);
        const qualificationTarget = this.profileQualificationPath(canonical);
        if (qualification) {
            const qualificationTemporary = `${qualificationTarget}.tmp`;
            fs.writeFileSync(qualificationTemporary, `${JSON.stringify(qualification, null, 2)}\n`, "utf8");
            fs.renameSync(qualificationTemporary, qualificationTarget);
        }
    }
    manifest() {
        return readJson(this.manifestPath()) ?? {};
    }
    releaseModels() {
        const models = this.manifest().models?.localLlm;
        return Array.isArray(models) && models.length > 0
            ? models
            : FALLBACK_MODELS;
    }
    models() {
        const release = this.releaseModels();
        const known = new Set(release.map((item) => normalizeModelId(item.id)));
        return [...release, ...this.bielikInstances().filter((item) => !known.has(item.id))];
    }
    bielikInstancesPath() {
        return path.join(this.rootDir, "model-instances.json");
    }
    /** Newer Bielik versions found earlier (model-instances.json); an entry not as checked is dropped. */
    bielikInstances() {
        const saved = readJson(this.bielikInstancesPath());
        if (saved?.schemaVersion !== 1 || !Array.isArray(saved.models))
            return [];
        return saved.models.map(validBielikInstance).filter((item) => item !== null);
    }
    /**
     * Asks the publisher's repositories for Bielik versions newer than the release's and keeps them
     * as installable models. Nothing is downloaded here; installing one is "provision" of its id.
     */
    async checkBielikInstances(fetchImpl) {
        if (this.external)
            throw new Error("LOCAL_MODEL_ENDPOINT_EXTERNAL");
        const base = this.releaseModels().find((item) => normalizeModelId(item.id) === BIELIK_BASE_ID);
        if (!base)
            throw new Error("BIELIK_BASE_MODEL_MISSING");
        // Newer than the newest Bielik the release ships (v3.2), not only than v3.0.
        const shipped = this.releaseModels()
            .map((item) => bielikVersionOfId(normalizeModelId(item.id)))
            .filter((version) => version !== null)
            .sort((a, b) => compareBielik(b, a))[0];
        const discovery = await discoverBielikInstances({
            ...(fetchImpl ? { fetchImpl } : {}),
            ...(shipped ? { newerThan: shipped } : {}),
            quantization: base.quantization,
            base: { minimumContext: base.minimumContext, maximumRuntimeContext: base.maximumRuntimeContext }
        });
        // Versions already kept stay (an install may depend on them); a found one replaces its old entry.
        const found = new Map(discovery.instances.map((item) => [item.id, item]));
        const kept = this.bielikInstances().filter((item) => !found.has(item.id));
        const models = [...kept, ...discovery.instances].sort((a, b) => compareBielik(bielikVersionOfId(b.id) ?? [0, 0], bielikVersionOfId(a.id) ?? [0, 0]));
        this.writeBielikInstances(models);
        const config = this.readConfig();
        return {
            ...discovery,
            models: models.map((item) => this.publicDescriptor(item, config))
        };
    }
    writeBielikInstances(models) {
        fs.mkdirSync(this.rootDir, { recursive: true });
        const file = this.bielikInstancesPath();
        const temporary = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, models }, null, 2)}\n`, "utf8");
        fs.renameSync(temporary, file);
    }
    /**
     * A Bielik trained here (developer training) as a local model: its GGUF copied into models/ and
     * checked by hash, kept in model-instances.json. Started like any model (its profile on first use).
     */
    async installTrainedBielik(args) {
        if (this.external)
            throw new Error("LOCAL_MODEL_ENDPOINT_EXTERNAL");
        if (this.provisioning)
            throw new Error("LOCAL_MODEL_PROVISIONING_IN_PROGRESS");
        const sha256 = args.sha256.toLowerCase();
        const sizeBytes = fs.statSync(args.ggufPath).size;
        const mistral = args.id.startsWith("local/mistral-nemo-12b-lex-");
        const version = mistral ? TRAINED_MISTRAL_VERSION : trainedBielikVersion(args.id) ?? "3.0";
        // The context of the version trained: its installed instance, else the release's Bielik.
        const base = this.bielikInstances().find((item) => item.instanceSource !== BIELIK_TRAINED_SOURCE && item.version === version) ??
            this.releaseModels().find((item) => normalizeModelId(item.id) === BIELIK_BASE_ID);
        const entry = validBielikInstance({
            id: args.id,
            displayName: args.displayName,
            sourceModel: mistral ? "mistralai/Mistral-Nemo-Instruct-2407" : `speakleash/Bielik-11B-v${version}-Instruct`,
            filename: args.filename,
            sha256,
            url: `${TRAINED_URL}/${args.filename}`,
            quantization: args.quantization,
            nativeContext: mistral ? 131_072 : base?.nativeContext ?? 32_768,
            ...(!mistral && base?.minimumContext ? { minimumContext: base.minimumContext } : {}),
            ...(!mistral && base?.maximumRuntimeContext ? { maximumRuntimeContext: base.maximumRuntimeContext } : {}),
            license: "apache-2.0",
            instanceSource: BIELIK_TRAINED_SOURCE,
            repository: "lex-machina/trained",
            revision: sha256.slice(0, 40),
            sizeBytes,
            version
        });
        if (!entry)
            throw new Error("LOCAL_MODEL_TRAINED_ENTRY_INVALID");
        const target = path.join(this.rootDir, "models", entry.filename);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const temporary = `${target}.tmp`;
        await fs.promises.copyFile(args.ggufPath, temporary);
        if ((await sha256OfFile(temporary)) !== sha256) {
            fs.rmSync(temporary, { force: true });
            throw new Error("LOCAL_MODEL_TRAINED_HASH_MISMATCH");
        }
        fs.renameSync(temporary, target);
        this.writeBielikInstances([...this.bielikInstances().filter((item) => item.id !== entry.id), entry]);
        return this.publicDescriptor(entry, this.readConfig());
    }
    /**
     * The Bielik to use where a setting names the release's Bielik (domain fallback): the active
     * Bielik if one is configured, else the newest installed one, else the id as given.
     */
    bielikFamilyMember(id) {
        const canonical = normalizeModelId(id);
        if (!bielikVersionOfId(canonical))
            return canonical;
        const active = this.readConfig()?.model.id;
        if (active && bielikVersionOfId(normalizeModelId(active)))
            return normalizeModelId(active);
        const installed = this.models()
            .filter((item) => bielikVersionOfId(normalizeModelId(item.id)))
            .filter((item) => fs.existsSync(path.join(this.rootDir, "models", item.filename)))
            .sort((a, b) => compareBielik(bielikVersionOfId(normalizeModelId(b.id)), bielikVersionOfId(normalizeModelId(a.id))));
        return installed[0] ? normalizeModelId(installed[0].id) : canonical;
    }
    /** A release manifest whose only local model is the instance, for the provisioner. */
    stageInstanceManifest(instance) {
        const raw = readJson(this.manifestPath());
        if (!raw)
            throw new Error("LOCAL_MODEL_RELEASE_MANIFEST_MISSING");
        const models = raw.models && typeof raw.models === "object" && !Array.isArray(raw.models) ? raw.models : {};
        const stagingRoot = path.join(this.rootDir, "staging");
        fs.mkdirSync(stagingRoot, { recursive: true });
        const manifestPath = path.join(stagingRoot, `model-instance-${Date.now()}-${process.pid}.json`);
        const entry = {
            id: instance.id,
            displayName: instance.displayName,
            sourceModel: instance.sourceModel,
            filename: instance.filename,
            url: instance.url,
            sha256: instance.sha256,
            quantization: instance.quantization,
            nativeContext: instance.nativeContext,
            ...(instance.minimumContext ? { minimumContext: instance.minimumContext } : {}),
            ...(instance.maximumRuntimeContext ? { maximumRuntimeContext: instance.maximumRuntimeContext } : {}),
            license: instance.license
        };
        fs.writeFileSync(manifestPath, `${JSON.stringify({ ...raw, models: { ...models, localLlm: [entry] } }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
        return manifestPath;
    }
    modelSpec(id) {
        return this.models().find((item) => normalizeModelId(item.id) === id);
    }
    readConfig() {
        const config = readJson(this.configPath());
        if (!config || config.schemaVersion !== 1)
            return null;
        if (!finiteInteger(config.context?.requestedTokens))
            return null;
        if (!finiteInteger(config.model?.nativeContext))
            return null;
        if (typeof config.model?.id !== "string")
            return null;
        if (typeof config.model?.path !== "string")
            return null;
        if (typeof config.engine?.executable !== "string")
            return null;
        if (config.engine.backend !==
            undefined &&
            !isBackendId(config.engine.backend)) {
            return null;
        }
        if (config.engine.selectionMode !==
            undefined &&
            !isBackendPreference(config.engine
                .selectionMode)) {
            return null;
        }
        if (config.engine.gpuOffload !==
            undefined &&
            typeof config.engine
                .gpuOffload !==
                "boolean") {
            return null;
        }
        if (config.engine.fallbackBackend !==
            undefined &&
            config.engine.fallbackBackend !==
                null &&
            !isBackendId(config.engine
                .fallbackBackend)) {
            return null;
        }
        if (config.engine
            .fallbackExecutable !==
            undefined &&
            config.engine
                .fallbackExecutable !==
                null &&
            typeof config.engine
                .fallbackExecutable !==
                "string") {
            return null;
        }
        return config;
    }
    writeConfig(config) {
        const target = this.configPath();
        const temporary = target + ".tmp";
        fs.mkdirSync(this.rootDir, { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(config, null, 2) + "\n", "utf8");
        fs.renameSync(temporary, target);
        this.hardwareCache = null;
    }
    cpuFallbackConfig(config, error) {
        if (config.engine
            .selectionMode !==
            "AUTO" ||
            configBackend(config) !==
                "VULKAN_X64" ||
            config.engine
                .fallbackBackend !==
                "CPU_X64_PORTABLE" ||
            typeof config.engine
                .fallbackExecutable !==
                "string" ||
            !config.engine
                .fallbackExecutable ||
            !fs.existsSync(config.engine
                .fallbackExecutable)) {
            return null;
        }
        return {
            ...config,
            configuredAt: new Date()
                .toISOString(),
            engine: {
                ...config.engine,
                backend: "CPU_X64_PORTABLE",
                gpuOffload: false,
                executable: config.engine
                    .fallbackExecutable,
                gpuExecutable: config.engine.executable,
                gpuFailure: {
                    at: new Date().toISOString(),
                    error: (error instanceof Error ? error.message : String(error ?? "UNKNOWN")).slice(0, 300),
                    appVersion: CURRENT_APPLICATION_VERSION
                },
                gpuRetriedVersion: CURRENT_APPLICATION_VERSION
            }
        };
    }
    /**
     * AUTO on the processor with a graphics card present: the card's engine once more per
     * application version. A start on the card that once failed (driver, card busy, an older
     * engine) used to leave the model, and the vision OCR that shares its engine, on the processor
     * for good, with no reason kept.
     */
    gpuRetryConfig(config, gpuDetected = () => this.hardwareProfile().gpuCandidateDetected) {
        if (process.env.LEX_LOCAL_GPU_RETRY === "off")
            return null;
        if (config.engine.selectionMode !== "AUTO" || configBackend(config) !== "CPU_X64_PORTABLE")
            return null;
        if (config.engine.gpuRetriedVersion === CURRENT_APPLICATION_VERSION)
            return null;
        const cpuExecutable = config.engine.executable;
        const gpuExecutable = config.engine.gpuExecutable ??
            cpuExecutable.replace(/([\\/])CPU_X64_PORTABLE([\\/])(llama-server(?:\.exe)?)$/u, "$1VULKAN_X64$2$3");
        if (!gpuExecutable || gpuExecutable === cpuExecutable || !fs.existsSync(gpuExecutable) || !fs.existsSync(cpuExecutable))
            return null;
        if (!gpuDetected())
            return null;
        return {
            ...config,
            configuredAt: new Date().toISOString(),
            engine: {
                ...config.engine,
                backend: "VULKAN_X64",
                gpuOffload: true,
                executable: gpuExecutable,
                fallbackBackend: "CPU_X64_PORTABLE",
                fallbackExecutable: cpuExecutable,
                gpuExecutable: null,
                gpuFailure: null,
                gpuRetriedVersion: CURRENT_APPLICATION_VERSION
            }
        };
    }
    async ensureRunningWithAutoFallback(modelId, config) {
        try {
            await this.ensureRunning(modelId);
            return config;
        }
        catch (error) {
            const fallback = this.cpuFallbackConfig(config, error);
            if (!fallback) {
                throw error;
            }
            await this.stop();
            this.writeConfig(fallback);
            await this.ensureRunning(modelId);
            return fallback;
        }
    }
    publicDescriptor(model, config) {
        const canonical = normalizeModelId(model.id);
        const instance = validBielikInstance(model);
        const selected = config && normalizeModelId(config.model.id) === canonical
            ? config
            : null;
        const savedProfile = this.readProfileConfig(canonical);
        const savedQualification = this.readProfileQualification(canonical);
        const profile = selected ??
            (savedProfile &&
                savedQualification &&
                savedQualification
                    .contextTokens ===
                    savedProfile.context
                        .requestedTokens
                ? savedProfile
                : null);
        const contextPolicy = this.contextPolicy();
        const minimum = model.minimumContext ??
            contextPolicy.minimum;
        const maximum = model.maximumRuntimeContext ??
            model.nativeContext;
        const externalContext = this.external?.modelId === canonical ? this.external.contextTokens : null;
        const contextWindow = externalContext ??
            profile?.context.requestedTokens ??
            Math.min(maximum, Math.max(minimum, contextPolicy.default));
        return {
            provider: "local",
            id: canonical,
            displayName: model.displayName,
            selectable: true,
            contextWindow,
            nativeContextWindow: model.nativeContext,
            minimumContextWindow: minimum,
            maximumContextWindow: maximum,
            ...(profile ? { configuredContextWindow: profile.context.requestedTokens } : {}),
            contextMode: profile?.context.mode ?? (contextWindow > model.nativeContext ? "YARN_EXTENDED" : "NATIVE_OR_REDUCED"),
            quantization: model.quantization,
            license: model.license ?? "UNKNOWN",
            source: model.sourceModel ?? model.id,
            localOnly: true,
            installed: this.external
                ? this.external.modelId === canonical
                : fs.existsSync(path.join(this.rootDir, "models", model.filename)),
            ...(instance
                ? { instance: { origin: instance.instanceSource, repository: instance.repository, revision: instance.revision, sizeBytes: instance.sizeBytes } }
                : {})
        };
    }
    externalStatus(external) {
        const spec = this.modelSpec(external.modelId);
        const contextTokens = external.contextTokens ?? (spec ? this.publicDescriptor(spec, null).contextWindow : null);
        return {
            configured: Boolean(spec),
            provisioning: false,
            configPath: this.configPath(),
            enginePresent: true,
            modelsPresent: Object.fromEntries(this.models().map((model) => [model.id, normalizeModelId(model.id) === external.modelId])),
            selectedModelId: external.modelId,
            configuredContextTokens: contextTokens,
            activeModelId: external.modelId,
            // Reachability is the request's: a refused connection is LOCAL_MODEL_SERVER_UNREACHABLE.
            state: "READY",
            endpoint: external.endpoint,
            contextPolicy: this.contextPolicy(),
            backendPolicy: this.backendSelectionPolicy(),
            qualification: null,
            progress: null,
            hardware: this.hardwareProfile()
        };
    }
    validateContext(model, contextTokens) {
        if (!finiteInteger(contextTokens)) {
            throw new Error("LOCAL_MODEL_CONTEXT_INVALID");
        }
        const policy = this.contextPolicy();
        const minimum = Math.max(policy.minimum, model.minimumContext ??
            policy.minimum);
        const maximum = Math.min(policy.maximum, model.maximumRuntimeContext ??
            model.nativeContext);
        if (contextTokens < minimum || contextTokens > maximum) {
            throw new Error(`LOCAL_MODEL_CONTEXT_UNSUPPORTED:${contextTokens}:${minimum}:${maximum}`);
        }
        if ((contextTokens - policy.minimum) % policy.step !== 0) {
            throw new Error(`LOCAL_MODEL_CONTEXT_STEP_INVALID:${policy.step}`);
        }
    }
    async runProvisioner(modelId, contextTokens, manifestOverride, backend, backendMode) {
        const script = this.provisionerPath();
        const manifest = manifestOverride
            ? path.resolve(manifestOverride)
            : this.manifestPath();
        if (macMetal()) {
            if (!fs.existsSync(manifest))
                throw new Error("LOCAL_MODEL_RELEASE_MANIFEST_MISSING");
            if (backend !== "METAL_ARM64")
                throw new Error(`LOCAL_MODEL_BACKEND_NOT_ALLOWED:${backend}`);
            await provisionLocalAiMacos({
                manifestPath: manifest,
                localRoot: this.rootDir,
                modelId,
                contextTokens,
                backendMode,
                onProgress: (progress) => {
                    this.provisioningProgress = { ...progress, updatedAt: new Date().toISOString() };
                }
            });
            // The standalone llama.cpp server with tools (start-llama-native-agent.sh), as on Windows;
            // the application does not need it, so a missing piece is reported, not fatal.
            try {
                const paddle = process.env.LEX_PADDLE_MODEL_DIR?.trim();
                const python = process.env.LEX_OCR_PYTHON?.trim();
                if (!paddle || !python)
                    throw new Error("LLAMA_NATIVE_COMPONENTS_UNKNOWN");
                writeNativeAgentMacos({
                    runtimeRoot: this.runtimeRoot,
                    localRoot: this.rootDir,
                    python,
                    node: process.execPath,
                    modelsRoot: path.resolve(paddle, "..", "..")
                });
            }
            catch (error) {
                process.stderr.write(`LLAMA_NATIVE_AGENT_NOT_CONFIGURED:${error instanceof Error ? error.message : String(error)}\n`);
            }
            return;
        }
        if (!fs.existsSync(script)) {
            throw new Error("LOCAL_MODEL_PROVISIONER_MISSING");
        }
        if (!fs.existsSync(manifest)) {
            throw new Error("LOCAL_MODEL_RELEASE_MANIFEST_MISSING");
        }
        const powershell = process.env.SystemRoot
            ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
            : "powershell.exe";
        const args = [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            script,
            "-RuntimeRoot",
            this.runtimeRoot,
            "-ManifestPath",
            manifest,
            "-ModelId",
            modelId,
            "-ContextTokens",
            String(contextTokens),
            "-Backend",
            backend,
            "-BackendMode",
            backendMode,
            "-LocalAiRoot",
            this.rootDir
        ];
        await new Promise((resolve, reject) => {
            const child = spawn(powershell, args, {
                windowsHide: true,
                stdio: ["ignore", "pipe", "pipe"]
            });
            let stdout = "";
            let stderr = "";
            let stdoutLineBuffer = "";
            const consumeStdoutLine = (line) => {
                const progress = parseLocalAiProgressLine(line);
                if (progress) {
                    this.provisioningProgress =
                        progress;
                }
            };
            const timeout = setTimeout(() => {
                child.kill();
                reject(new Error("LOCAL_MODEL_PROVISIONING_TIMEOUT"));
            }, 2 * 60 * 60_000);
            child.stdout?.setEncoding("utf8");
            child.stderr?.setEncoding("utf8");
            child.stdout?.on("data", (chunk) => {
                const text = chunk.toString();
                stdout =
                    `${stdout}${text}`
                        .slice(-16_000);
                stdoutLineBuffer +=
                    text;
                let newline = stdoutLineBuffer
                    .indexOf("\n");
                while (newline >= 0) {
                    const line = stdoutLineBuffer
                        .slice(0, newline)
                        .replace(/\r$/, "");
                    stdoutLineBuffer =
                        stdoutLineBuffer.slice(newline + 1);
                    consumeStdoutLine(line);
                    newline =
                        stdoutLineBuffer
                            .indexOf("\n");
                }
            });
            child.stderr?.on("data", (chunk) => {
                stderr = `${stderr}${chunk.toString()}`.slice(-16_000);
            });
            child.once("error", (error) => {
                clearTimeout(timeout);
                reject(error);
            });
            child.once("exit", (code) => {
                clearTimeout(timeout);
                if (stdoutLineBuffer.trim()) {
                    consumeStdoutLine(stdoutLineBuffer);
                }
                if (code === 0)
                    resolve();
                else
                    reject(new Error(`LOCAL_MODEL_PROVISIONING_FAILED:${code ?? "signal"}:${stderr || stdout}`));
            });
        });
    }
    assertConfiguredComponents(config) {
        if (!fs.existsSync(config.engine.executable)) {
            throw new Error("LOCAL_MODEL_ENGINE_MISSING");
        }
        if (config.engine.selectionMode ===
            "AUTO" &&
            configBackend(config) ===
                "VULKAN_X64" &&
            (config.engine.fallbackBackend !==
                "CPU_X64_PORTABLE" ||
                typeof config.engine
                    .fallbackExecutable !==
                    "string" ||
                !fs.existsSync(config.engine
                    .fallbackExecutable))) {
            throw new Error("LOCAL_MODEL_CPU_FALLBACK_MISSING");
        }
        if (!fs.existsSync(config.model.path)) {
            throw new Error(`LOCAL_MODEL_FILE_MISSING:${config.model.id}`);
        }
    }
    async launch(config) {
        const canonical = normalizeModelId(config.model.id);
        const args = [
            "--model",
            config.model.path,
            "--alias",
            canonical,
            "--host",
            this.host,
            "--port",
            String(this.port),
            "--ctx-size",
            String(config.context.requestedTokens),
            "--parallel",
            "1",
            "--jinja",
            "--flash-attn",
            "auto",
            "--cache-type-k",
            "q8_0",
            "--cache-type-v",
            "q8_0"
        ];
        if ((configBackend(config) === "VULKAN_X64" || configBackend(config) === "METAL_ARM64") &&
            config.engine.gpuOffload ===
                true) {
            args.push("--n-gpu-layers", "999");
        }
        if (config.context.extendedBeyondNative) {
            args.push("--rope-scaling", "yarn", "--rope-scale", String(config.context.ropeScale), "--yarn-orig-ctx", String(config.model.nativeContext));
        }
        const launchSpec = buildOptionalLocalLaunchSpec(this.rootDir, canonical, args, process.env);
        const child = spawn(config.engine.executable, launchSpec.args, {
            cwd: this.rootDir,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
            env: launchSpec.env
        });
        this.child = child;
        let stderrTail = "";
        child.stderr?.setEncoding("utf8");
        child.stderr?.on("data", (chunk) => {
            stderrTail = `${stderrTail}${chunk.toString()}`.slice(-8_000);
        });
        const exited = new Promise((_resolve, reject) => {
            child.once("error", reject);
            child.once("exit", (code) => {
                reject(new Error(`LOCAL_MODEL_SERVER_EXIT:${code ?? "signal"}:${stderrTail.slice(-1200)}`));
            });
        });
        const deadline = Date.now() + 180_000;
        while (Date.now() < deadline) {
            if (await this.isHealthy() &&
                await this.isServingModel(canonical)) {
                await this.probeChatCompletion(config.model.id);
                return;
            }
            await Promise.race([
                new Promise((resolve) => setTimeout(resolve, 500)),
                exited
            ]);
        }
        throw new Error("LOCAL_MODEL_START_TIMEOUT");
    }
    async probeChatCompletion(modelId) {
        let response;
        try {
            response =
                await fetch(`http://${this.host}:${this.port}/v1/chat/completions`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Accept: "application/json"
                    },
                    body: JSON.stringify({
                        model: normalizeModelId(modelId),
                        messages: [
                            {
                                role: "user",
                                content: "Odpowiedz wyłącznie: OK"
                            }
                        ],
                        max_tokens: 8,
                        stream: false
                    }),
                    signal: AbortSignal.timeout(90_000)
                });
        }
        catch (error) {
            throw new Error(`LOCAL_MODEL_GENERATION_PROBE_FAILED:NETWORK:${error instanceof Error
                ? error.message
                : String(error)}`);
        }
        if (!response.ok) {
            const detail = await response.text()
                .catch(() => "");
            throw new Error(`LOCAL_MODEL_GENERATION_PROBE_FAILED:HTTP_${response.status}:${detail
                .replace(/[\r\n]+/g, " ")
                .slice(-600)}`);
        }
        let payload;
        try {
            payload =
                await response.json();
        }
        catch {
            throw new Error("LOCAL_MODEL_GENERATION_PROBE_FAILED:INVALID_JSON");
        }
        if (payload.error) {
            throw new Error(`LOCAL_MODEL_GENERATION_PROBE_FAILED:MODEL_ERROR:${typeof payload.error
                .message === "string"
                ? payload.error.message
                : "unknown"}`);
        }
        const content = payload.choices?.[0]
            ?.message?.content;
        if (typeof content !==
            "string" ||
            !content.trim()) {
            throw new Error("LOCAL_MODEL_GENERATION_PROBE_FAILED:EMPTY_RESPONSE");
        }
    }
    async calibrateTokenizer() {
        const samples = [
            "Powód wnosi o zasądzenie kwoty 12 345,67 zł wraz z odsetkami ustawowymi za opóźnienie od dnia 18 września 2026 r.",
            "§ 4. Wykonawca zobowiązuje się wykonać przedmiot umowy w terminie 14 dni od doręczenia kompletnej dokumentacji.",
            "Sygn. III CZP 25/11; art. 6 KC; faktura VAT nr FV/09/2026; termin płatności: 30 dni."
        ];
        const ratios = [];
        for (const sample of samples) {
            let response;
            try {
                response =
                    await fetch(`http://${this.host}:${this.port}/tokenize`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            Accept: "application/json"
                        },
                        body: JSON.stringify({
                            content: sample,
                            add_special: false,
                            parse_special: true,
                            with_pieces: false
                        }),
                        signal: AbortSignal.timeout(2_500)
                    });
            }
            catch (error) {
                throw new Error(`LOCAL_TOKENIZER_CALIBRATION_FAILED:NETWORK:${error instanceof Error
                    ? error.message
                    : String(error)}`);
            }
            if (!response.ok) {
                throw new Error(`LOCAL_TOKENIZER_CALIBRATION_FAILED:HTTP_${response.status}`);
            }
            let payload;
            try {
                payload =
                    await response.json();
            }
            catch {
                throw new Error("LOCAL_TOKENIZER_CALIBRATION_FAILED:INVALID_JSON");
            }
            if (!Array.isArray(payload.tokens) ||
                payload.tokens.length <
                    1 ||
                payload.tokens.length >
                    sample.length * 4) {
                throw new Error("LOCAL_TOKENIZER_CALIBRATION_FAILED:TOKENS_INVALID");
            }
            const ratio = sample.length /
                payload.tokens.length;
            if (!Number.isFinite(ratio) ||
                ratio < 0.5 ||
                ratio > 16) {
                throw new Error("LOCAL_TOKENIZER_CALIBRATION_FAILED:RATIO_INVALID");
            }
            ratios.push(ratio);
        }
        if (ratios.length !==
            samples.length) {
            throw new Error("LOCAL_TOKENIZER_CALIBRATION_FAILED:INCOMPLETE");
        }
        const observedMin = Math.min(...ratios);
        const conservative = Math.max(1, Math.min(3, observedMin * 0.9));
        return {
            endpoint: "/tokenize",
            sampleCount: samples.length,
            observedMinCharsPerToken: Number(observedMin.toFixed(4)),
            conservativeCharsPerToken: Number(conservative.toFixed(4)),
            calibratedAt: new Date().toISOString()
        };
    }
    async isServingModel(expectedModelId) {
        try {
            const response = await fetch(`http://${this.host}:${this.port}/v1/models`, {
                headers: {
                    Accept: "application/json"
                },
                signal: AbortSignal.timeout(1_500)
            });
            if (!response.ok) {
                return false;
            }
            return localModelListContainsAlias(await response.json(), expectedModelId);
        }
        catch {
            return false;
        }
    }
    async isHealthy() {
        try {
            const response = await fetch(`http://${this.host}:${this.port}/health`, {
                signal: AbortSignal.timeout(1_500)
            });
            return response.ok;
        }
        catch {
            return false;
        }
    }
}
