import type { Express, Request, Response } from "express";
import { AuthError, type AuthService } from "../auth/service.js";
import type { CoreLawIndex } from "../core-law-index.js";
import { isHistoryMode, lawHistory } from "../law-history.js";
import { provisionPreview } from "../core-law-preview.js";
import { CoreLawActLookupError, lookupCoreLawAct, type EliFetch } from "../core-law-act-lookup.js";

// Settings → Aktualizacje: state of the local copy of law (RAG) and its
// updates. Reading is open to every user; checking and applying updates and
// switching automatic updates change the shared copy, so they are ADMIN-only.

const ELI_PATTERN = /^(DU|MP)\/\d{4}\/\d{1,6}$/;

function actor(req: Request, res: Response, authService: AuthService, admin: boolean): string | null {
  try {
    const context = authService.authenticateAuthorization(req.get("authorization"));
    if (admin && context.user.appRole !== "ADMIN") {
      res.status(403).json({ error: "AUTHORIZATION_DENIED" });
      return null;
    }
    return context.user.loginName;
  } catch (error) {
    if (error instanceof AuthError) {
      res.status(error.httpStatus).json({ error: error.code });
      return null;
    }
    throw error;
  }
}

function background(task: Promise<void>): void {
  void task.catch((error) => {
    process.stderr.write(
      `LEX_CORE_LAW_UPDATE_FAILED:${error instanceof Error ? error.message : String(error)}\n`
    );
  });
}

export function registerCoreLawRoutes(
  app: Express,
  dependencies: {
    authService: AuthService;
    index: CoreLawIndex;
    fetcher?: EliFetch;
  }
): void {
  const { authService, index } = dependencies;
  const fetcher = dependencies.fetcher ?? globalThis.fetch.bind(globalThis);

  const status = () => ({ ...index.status(), history: lawHistory()?.status() ?? null });

  function reference(req: Request, res: Response): string | null {
    const value: unknown = req.body?.reference;
    if (typeof value !== "string" || !value.trim() || value.length > 500) {
      res.status(400).json({ error: "CORE_LAW_ACT_REFERENCE_INVALID" });
      return null;
    }
    return value;
  }

  function lookupFailed(res: Response, error: unknown): void {
    if (error instanceof CoreLawActLookupError) {
      res.status(error.httpStatus).json({ error: error.code });
      return;
    }
    throw error;
  }

  // Podgląd przepisu z lokalnej kopii ELI: cały artykuł, cytowana jednostka zaznaczona z kotwicą.
  app.post("/api/core-law/provision-preview", (req, res) => {
    if (!actor(req, res, authService, false)) return;
    const claim = typeof req.body?.claim === "string" ? req.body.claim.trim() : "";
    const sourceUrl = typeof req.body?.sourceUrl === "string" ? req.body.sourceUrl.trim() : undefined;
    if (!claim || claim.length > 300 || (sourceUrl && sourceUrl.length > 1000)) {
      res.status(400).json({ error: "PROVISION_PREVIEW_INVALID" });
      return;
    }
    const preview = provisionPreview(index, claim, sourceUrl);
    if (!preview) {
      res.status(404).json({ error: "PROVISION_NOT_IN_LOCAL_COPY" });
      return;
    }
    res.json(preview);
  });

  app.get("/api/core-law/status", (req, res) => {
    if (actor(req, res, authService, false) === null) return;
    res.json(status());
  });

  app.post("/api/core-law/check", (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    background(index.checkNow());
    res.status(202).json(status());
  });

  app.post("/api/core-law/apply", (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    const raw: unknown = req.body?.elis;
    if (
      raw !== undefined &&
      (!Array.isArray(raw) ||
        raw.length > 500 ||
        !raw.every((eli) => typeof eli === "string" && ELI_PATTERN.test(eli)))
    ) {
      res.status(400).json({ error: "CORE_LAW_APPLY_INVALID" });
      return;
    }
    background(index.applyUpdates(raw as string[] | undefined));
    res.status(202).json(status());
  });

  app.put("/api/core-law/settings", (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    if (typeof req.body?.autoApply !== "boolean") {
      res.status(400).json({ error: "CORE_LAW_SETTINGS_INVALID" });
      return;
    }
    index.setAutoApply(req.body.autoApply);
    res.json(status());
  });

  // The law of past years: how much of it is downloaded in the background.
  app.put("/api/core-law/history", (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    const mode: unknown = req.body?.mode;
    const history = lawHistory();
    if (!isHistoryMode(mode) || !history) {
      res.status(history ? 400 : 503).json({ error: history ? "CORE_LAW_SETTINGS_INVALID" : "CORE_LAW_HISTORY_UNAVAILABLE" });
      return;
    }
    history.setMode(mode);
    res.json(status());
  });

  // Additional acts (ISAP address, ELI or Dz.U./M.P. reference): always
  // checked in Sejm ELI; the newest consolidated text goes into the copy.
  app.post("/api/core-law/acts/lookup", async (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    const value = reference(req, res);
    if (value === null) return;
    try {
      const act = await lookupCoreLawAct(value, fetcher);
      res.json({ act, presentAs: index.present([act.currentEli, act.baseEli, act.inputEli]) });
    } catch (error) {
      lookupFailed(res, error);
    }
  });

  app.post("/api/core-law/acts", async (req, res) => {
    const login = actor(req, res, authService, true);
    if (login === null) return;
    const value = reference(req, res);
    if (value === null) return;
    try {
      const act = await lookupCoreLawAct(value, fetcher);
      const result = index.addUserAct(act, login);
      if (!result.added) {
        res.status(409).json({ error: "CORE_LAW_ACT_ALREADY_PRESENT", eli: result.eli });
        return;
      }
      res.status(201).json({ act, status: status() });
    } catch (error) {
      lookupFailed(res, error);
    }
  });

  app.post("/api/core-law/acts/remove", (req, res) => {
    if (actor(req, res, authService, true) === null) return;
    const eli: unknown = req.body?.eli;
    if (typeof eli !== "string" || !ELI_PATTERN.test(eli)) {
      res.status(400).json({ error: "CORE_LAW_ACT_REFERENCE_INVALID" });
      return;
    }
    if (!index.removeUserAct(eli)) {
      res.status(404).json({ error: "CORE_LAW_USER_ACT_NOT_FOUND" });
      return;
    }
    res.json(status());
  });
}
