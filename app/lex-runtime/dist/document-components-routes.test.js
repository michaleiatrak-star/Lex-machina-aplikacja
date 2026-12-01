import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { registerMaintenanceRoutes } from "./http/maintenance-routes.js";
import { DocumentComponents } from "./document-components.js";
import { localOnlyRoute } from "./server-mode/routes.js";
describe("document component installation access", () => {
    it("reserves restart only for desktop admin and blocks component installation until release", async () => {
        const previous = process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN;
        process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN = "synthetic";
        try {
            const app = express();
            const service = new DocumentComponents();
            const authService = { authenticateAuthorization: (header) => ({ user: { appRole: header === "Bearer admin" ? "ADMIN" : "USER" } }) };
            registerMaintenanceRoutes(app, { authService, localModels: {}, maintenance: { applicationDownloadProgress: () => ({ phase: "idle" }) }, documentComponents: service });
            expect((await request(app).post("/api/document-components/reserve-app-restart").set("Authorization", "Bearer user")).status).toBe(403);
            expect((await request(app).post("/api/document-components/reserve-app-restart").set("Authorization", "Bearer admin")).status).toBe(204);
            expect((await request(app).post("/api/document-components/install").set("Authorization", "Bearer admin")).status).toBe(409);
            expect((await request(app).delete("/api/document-components/reserve-app-restart").set("Authorization", "Bearer admin")).status).toBe(204);
            expect((await request(app).post("/api/document-components/reserve-app-restart").set("Authorization", "Bearer admin")).status).toBe(204);
        }
        finally {
            if (previous === undefined)
                delete process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN;
            else
                process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN = previous;
        }
    });
    it("only lets an administrator start the bundled installer", async () => {
        const app = express();
        const start = vi.fn();
        const authService = { authenticateAuthorization: (header) => ({ user: { appRole: header === "Bearer admin" ? "ADMIN" : "USER" } }) };
        registerMaintenanceRoutes(app, { authService, localModels: {}, maintenance: { applicationDownloadProgress: () => ({ phase: "idle" }) }, documentComponents: { status: () => ({ phase: "missing" }), start } });
        expect((await request(app).post("/api/document-components/install").set("Authorization", "Bearer user")).status).toBe(403);
        expect(start).not.toHaveBeenCalled();
        expect((await request(app).post("/api/document-components/install").set("Authorization", "Bearer admin")).status).toBe(202);
        expect(start).toHaveBeenCalledOnce();
        expect(localOnlyRoute({ path: "/api/document-components/install", method: "POST" })).toBe(true);
    });
});
