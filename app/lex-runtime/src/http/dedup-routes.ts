import type { Express, Request, Response } from "express";
import { AuthError, type AuthService } from "../auth/service.js";
import { CaseAccessError } from "../case-access.js";
import { CaseLawDedupError, type CaseLawDedupService } from "../case-law-dedup.js";
import { DocumentDedupError, type DocumentDedupService } from "../case-document-dedup.js";

// Deduplikacja (Ustawienia → Konserwacja): inspekcja bez zmian, potem usunięcie wybranych kopii.
// Baza orzeczeń jest wspólna: tylko administrator. Dokumenty spraw: każdy użytkownik w swoich sprawach.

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
  if (error instanceof CaseLawDedupError || error instanceof DocumentDedupError || error instanceof CaseAccessError || error instanceof AuthError) {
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
  dependencies: { authService: Pick<AuthService, "authenticateAuthorization">; caseLaw: CaseLawDedupService; documents: DocumentDedupService }
): void {
  const { authService, caseLaw, documents } = dependencies;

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

  app.get("/api/dedup/documents", (req, res) => {
    const actor = actorOf(req, res, authService, false);
    if (!actor) return;
    res.json({ report: documents.latest(actor) });
  });

  app.post("/api/dedup/documents/inspect", async (req, res) => {
    const actor = actorOf(req, res, authService, false);
    if (!actor) return;
    try {
      res.json({ report: await documents.inspect(actor) });
    } catch (error) {
      failed(res, error);
    }
  });

  app.post("/api/dedup/documents/apply", async (req, res) => {
    const actor = actorOf(req, res, authService, false);
    if (!actor) return;
    const reportId = typeof req.body?.reportId === "string" ? req.body.reportId : "";
    const raw: unknown = req.body?.items;
    const items = Array.isArray(raw) && raw.length <= 500
      ? raw.filter((item): item is { caseId: string; uploadId: string } => typeof item?.caseId === "string" && typeof item?.uploadId === "string")
      : null;
    if (!reportId || !items || items.length !== (raw as unknown[]).length) {
      res.status(400).json({ error: "DOCUMENT_DEDUP_REQUEST_INVALID" });
      return;
    }
    try {
      res.json(await documents.apply(actor, { reportId, items: items.map((item) => ({ caseId: item.caseId, uploadId: item.uploadId })) }));
    } catch (error) {
      failed(res, error);
    }
  });
}
