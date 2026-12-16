import type { Express, Request, Response } from "express";
import { AuthError, type AuthService } from "../auth/service.js";
import { CaseLawDedupError, type CaseLawDedupService } from "../case-law-dedup.js";
import { LawDedupError, type LawDedupService } from "../law-dedup.js";

// Deduplikacja bazy RAG (Ustawienia → Konserwacja): inspekcja bez zmian, potem usunięcie wybranych
// kopii. Baza orzeczeń i kopie aktów prawnych są wspólne dla instalacji: tylko administrator.

type Actor = ReturnType<AuthService["authenticateAuthorization"]>;

function actorOf(req: Request, res: Response, authService: Pick<AuthService, "authenticateAuthorization">, adminOnly: boolean): Actor | null {
  try {
    const actor = authService.authenticateAuthorization(req.get("authorization"));
    if (adminOnly && actor.user.appRole !== "ADMIN") {
      res.status(403).json({ error: "AUTHORIZATION_DENIED" });
      return null;
    }
    return actor;
  } catch (error) {
    if (error instanceof AuthError) {
      res.status(error.httpStatus).json({ error: error.code });
      return null;
    }
    throw error;
  }
}

function failed(res: Response, error: unknown): void {
  if (error instanceof CaseLawDedupError || error instanceof LawDedupError || error instanceof AuthError) {
    res.status(error.httpStatus).json({ error: error.code });
    return;
  }
  console.error("DEDUP_FAILED", error);
  res.status(500).json({ error: "DEDUP_FAILED" });
}

const strings = (value: unknown, max: number): string[] | null =>
  Array.isArray(value) && value.length <= max && value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 300) ? (value as string[]) : null;

export function registerDedupRoutes(
  app: Express,
  dependencies: { authService: Pick<AuthService, "authenticateAuthorization">; caseLaw: CaseLawDedupService; law: LawDedupService }
): void {
  const { authService, caseLaw, law } = dependencies;

  app.get("/api/admin/dedup/case-law", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    res.json(caseLaw.status());
  });

  app.post("/api/admin/dedup/case-law/inspect", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    try {
      res.status(202).json({ job: caseLaw.start() });
    } catch (error) {
      failed(res, error);
    }
  });

  app.post("/api/admin/dedup/case-law/cancel", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    res.json({ job: caseLaw.cancel() });
  });

  app.post("/api/admin/dedup/case-law/apply", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    const reportId = typeof req.body?.reportId === "string" ? req.body.reportId : "";
    const ids = strings(req.body?.ids ?? [], 5_000);
    if (!reportId || !ids) {
      res.status(400).json({ error: "CASE_LAW_DEDUP_REQUEST_INVALID" });
      return;
    }
    try {
      res.json(caseLaw.apply({ reportId, ids, orphanVectors: req.body?.orphanVectors === true }));
    } catch (error) {
      failed(res, error);
    }
  });

  app.get("/api/admin/dedup/law", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    res.json(law.status());
  });

  app.post("/api/admin/dedup/law/inspect", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    try {
      res.status(202).json({ job: law.start() });
    } catch (error) {
      failed(res, error);
    }
  });

  app.post("/api/admin/dedup/law/cancel", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    res.json({ job: law.cancel() });
  });

  app.post("/api/admin/dedup/law/apply", (req, res) => {
    if (!actorOf(req, res, authService, true)) return;
    const reportId = typeof req.body?.reportId === "string" ? req.body.reportId : "";
    const refs = strings(req.body?.refs, 5_000);
    if (!reportId || !refs) {
      res.status(400).json({ error: "LAW_DEDUP_REQUEST_INVALID" });
      return;
    }
    try {
      res.json(law.apply({ reportId, refs }));
    } catch (error) {
      failed(res, error);
    }
  });
}
