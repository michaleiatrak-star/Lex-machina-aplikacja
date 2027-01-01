import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export type DocumentComponentsPhase = "unsupported" | "missing" | "ready" | "installing" | "restart" | "failed";

/** Runs only the bundled, fixed bootstrap; never accepts a command or path from a request. */
export class DocumentComponents {
  private phase: DocumentComponentsPhase | null = null;
  private readinessCache: { until: number; phase: DocumentComponentsPhase } | null = null;
  private activeDocumentRequests = 0;
  private appRestartReserved = false;
  private beforeStart: () => void = () => {};
  setBeforeStart(callback: () => void): void { this.beforeStart = callback; }
  private readonly codeRoot = process.env.LEX_RUNTIME_ROOT ?? "";
  private readonly componentsRoot = process.env.LEX_COMPONENTS_ROOT ?? this.codeRoot;
  private readonly progressPath = path.join(this.componentsRoot, "document-tools-progress.json");

  status(): { phase: DocumentComponentsPhase; progress?: string } {
    if (this.phase) return { phase: this.phase, ...(this.phase === "installing" ? this.progress() : {}) };
    if (!this.codeRoot || !this.componentsRoot || !["darwin", "linux", "win32"].includes(process.platform)) return { phase: "unsupported" };
    if (this.readinessCache && Date.now() < this.readinessCache.until) return { phase: this.readinessCache.phase };
    const full = this.readJson(path.join(this.componentsRoot, "component-lock.json"));
    const base = this.readJson(path.join(this.componentsRoot, "base-component-lock.json"));
    const manifest = this.readJson(path.join(this.codeRoot, "release-source.json"));
    const phase = componentReadiness(process.platform, full, base, manifest, this.modelsPresent());
    this.readinessCache = { phase, until: Date.now() + 1000 };
    return { phase };
  }

  beginDocumentRequest(allowMissing = false): (() => void) | null {
    const blocked = allowMissing ? ["installing", "restart"] : ["missing", "installing", "restart", "failed"];
    if (blocked.includes(this.status().phase)) return null;
    this.activeDocumentRequests += 1;
    let finished = false;
    return () => { if (!finished) { finished = true; this.activeDocumentRequests -= 1; } };
  }

  reserveAppRestart(): void {
    if (this.phase === "installing" || this.appRestartReserved) throw new Error("DOCUMENT_COMPONENTS_IN_PROGRESS");
    this.appRestartReserved = true;
  }
  releaseAppRestart(): void { this.appRestartReserved = false; }

  start(): void {
    if (this.appRestartReserved) throw new Error("APPLICATION_UPDATE_IN_PROGRESS");
    if (this.activeDocumentRequests > 0) throw new Error("DOCUMENT_COMPONENTS_IN_PROGRESS");
    const status = this.status().phase;
    if (status === "installing") throw new Error("DOCUMENT_COMPONENTS_IN_PROGRESS");
    if (status !== "missing" && status !== "failed") throw new Error("DOCUMENT_COMPONENTS_NOT_AVAILABLE");
    const bootstrap = path.join(this.codeRoot, "bootstrap");
    const windows = process.platform === "win32";
    const executable = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "/bin/bash";
    const args = windows
      ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(bootstrap, "bootstrap-run.ps1"), "-Script", path.join(bootstrap, "windows-online-bootstrap.ps1"), "-RuntimeRoot", this.codeRoot, "-DocumentToolsOnly", "-NoProgressWindow"]
      : [path.join(bootstrap, process.platform === "darwin" ? "macos-online-bootstrap.sh" : "linux-online-bootstrap.sh"), this.codeRoot, this.componentsRoot, "full"];
    this.phase = "installing";
    try {
      this.beforeStart();
      const child = spawn(executable, args, { windowsHide: true, stdio: "ignore", env: { ...process.env, LEX_BOOTSTRAP_PROGRESS_PATH: this.progressPath } });
      child.once("error", () => { this.phase = "failed"; });
      child.once("exit", (code) => {
        this.readinessCache = null;
        this.phase = null;
        const verified = code === 0 && this.status().phase === "ready";
        this.phase = verified ? "restart" : "failed";
      });
    } catch { this.phase = "failed"; }
  }

  private modelsPresent(): boolean {
    const root = path.join(this.componentsRoot, "models");
    const names = ["PP-LCNet_x1_0_doc_ori", "UVDoc", "PP-LCNet_x1_0_textline_ori", "PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"];
    if (!names.every((name) => ["inference.pdiparams", "inference.yml"].every((file) => fs.existsSync(path.join(root, "paddle", "official_models", name, file))))) return false;
    return ["tokenize", "ner", "pretrain"].every((kind) => {
      try { return fs.readdirSync(path.join(root, "stanza", "pl", kind)).some((name) => name.endsWith(".pt")); } catch { return false; }
    });
  }
  private readJson(file: string): Record<string, unknown> | null {
    try { return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>; } catch { return null; }
  }
  private progress(): { progress?: string } {
    const file = process.platform !== "win32" ? path.join(this.componentsRoot, "setup-progress.json") : this.progressPath;
    const data = this.readJson(file);
    const text = data?.detail ?? data?.message;
    return typeof text === "string" ? { progress: text.slice(0, 200) } : {};
  }
}

/** A base lock without a matching full lock needs document tools. Legacy full locks have no tier. */
export function componentReadiness(platform: string, full: Record<string, unknown> | null, base: Record<string, unknown> | null, manifest: Record<string, unknown> | null, modelsPresent = true): "missing" | "ready" {
  if (!modelsPresent) return "missing";
  if (platform !== "win32" && base && (!full || !manifest?.applicationVersion || full.applicationVersion !== manifest.applicationVersion || full.setupTier === "base")) return "missing";
  if (platform === "win32" && full?.documentToolsReady === false) return "missing";
  return "ready";
}

/** Routes that can start OCR or local identification of personal data. */
export function usesDocumentTools(method: string, requestPath: string): boolean {
  return method === "POST" && (
    /^\/api\/documents\/(?:ingest|review|[^/]+\/(?:detect|correct|finalize|pages\/[^/]+\/vision-read))$/.test(requestPath) ||
    /^\/api\/cases\/[^/]+\/files\/[^/]+\/(?:members\/[^/]+\/)?process$/.test(requestPath)
  );
}
