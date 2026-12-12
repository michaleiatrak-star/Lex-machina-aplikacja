import fs from "node:fs";
import path from "node:path";

/**
 * Who routes an AUTO turn (Settings, user 2026-12-10): "session" — the chat's model picks the domain
 * and skills itself (default); "bielik" — the local Bielik makes the routing pass (domain, secondary
 * domains, execution skills, workflow) on the pseudonymized question, and the chat's model answers
 * with that selection. Bielik not installed or failing: the turn falls back to "session" and says so.
 */
export type SkillRouter = "session" | "bielik";
export const SKILL_ROUTERS: readonly SkillRouter[] = ["session", "bielik"];

let settingsFile: string | null = null;

export function configureSkillRouting(dir: string | null): void {
  settingsFile = dir ? path.join(dir, "skill-routing.json") : null;
}

// A Bielik named by the user (e.g. one trained for routing); null: the installed Bielik (newest).
// The local router: a Bielik, or a Mistral NeMo (the release's or one trained by the application).
const BIELIK_ID = /^local\/(?:bielik-11b-v[\d.]+|mistral-nemo-12b)(?:-lex(?:-ks)?-\d{8}(?:-\d{6})?)?-[a-z0-9]+$/u;

function read(): { router: SkillRouter; model: string | null } {
  if (!settingsFile) return { router: "session", model: null };
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as { router?: unknown; model?: unknown };
    return {
      router: SKILL_ROUTERS.includes(value.router as SkillRouter) ? (value.router as SkillRouter) : "session",
      model: typeof value.model === "string" && BIELIK_ID.test(value.model) ? value.model : null
    };
  } catch {
    return { router: "session", model: null };
  }
}

export function skillRouter(): SkillRouter {
  return read().router;
}

export function skillRouterModel(): string | null {
  return read().model;
}

export function validBielikRouterModel(model: unknown): model is string {
  return typeof model === "string" && BIELIK_ID.test(model);
}

export function setSkillRouter(router: SkillRouter, model: string | null = read().model): void {
  if (!settingsFile) throw new Error("SKILL_ROUTING_NOT_CONFIGURED");
  if (!SKILL_ROUTERS.includes(router)) throw new Error("SKILL_ROUTING_INVALID");
  if (model !== null && !BIELIK_ID.test(model)) throw new Error("SKILL_ROUTING_MODEL_INVALID");
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  const temporary = `${settingsFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ router, model }), "utf8");
  fs.renameSync(temporary, settingsFile);
}

// The Bielik that routes: the installed newer version when there is one (local-model-runtime).
let bielikResolver: (() => string) | null = null;

export function setBielikRoutingResolver(resolver: (() => string) | null): void {
  bielikResolver = resolver;
}

export function bielikRoutingModel(): string {
  const chosen = skillRouterModel();
  if (chosen) return chosen;
  try {
    return bielikResolver?.() ?? "local/bielik-11b-v3.2-q4km";
  } catch {
    return "local/bielik-11b-v3.2-q4km";
  }
}
