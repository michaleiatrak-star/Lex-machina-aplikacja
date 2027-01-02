import type { Express } from "express";
import path from "node:path";
import type { AuthService } from "../auth/service.js";
import { backupErrorCode, BACKUP_EXTENSION, cancelRestore, listBackups, prepareRestore, type DataBackupService } from "../data-backup.js";
import { requireAdmin } from "./mcp-connector-routes.js";

/** Settings > the copy of the firm's data (administrator): where it goes, one now, and putting one back at the next start. */
export function registerBackupRoutes(app: Express, { authService, backup, root }: { authService: AuthService; backup: DataBackupService; root: string }): void {
  const text = (value: unknown, limit = 600): string => (typeof value === "string" ? value.slice(0, limit) : "");
  app.get("/api/backup", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    res.json(backup.status());
  });
  app.put("/api/backup", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    try {
      res.json(backup.configure({ folder: text(req.body?.folder), password: text(req.body?.password) || undefined, daily: req.body?.daily !== false, keep: Number(req.body?.keep) }));
    } catch (error) {
      res.status(400).json({ error: backupErrorCode(error) });
    }
  });
  app.post("/api/backup/run", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    try {
      res.json(await backup.run());
    } catch (error) {
      res.status(409).json({ error: backupErrorCode(error) });
    }
  });
  app.post("/api/backup/files", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const folder = text(req.body?.folder);
    res.json({ files: path.isAbsolute(folder) ? await listBackups(folder) : [] });
  });
  app.post("/api/backup/restore", async (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    const file = text(req.body?.file);
    try {
      if (!path.isAbsolute(file) || !file.endsWith(BACKUP_EXTENSION)) throw new Error("BACKUP_FILE_UNKNOWN");
      const prepared = await prepareRestore(root, file, text(req.body?.password));
      res.json({ ...prepared, status: backup.status() });
    } catch (error) {
      res.status(400).json({ error: backupErrorCode(error) });
    }
  });
  app.delete("/api/backup/restore", (req, res) => {
    if (!requireAdmin(req, res, authService)) return;
    cancelRestore(root);
    res.json(backup.status());
  });
}
