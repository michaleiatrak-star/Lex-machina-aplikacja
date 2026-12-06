import { describe, expect, it, vi } from "vitest";
import { DocumentComponents, componentReadiness, usesDocumentTools } from "./document-components.js";
describe("on-demand document components", () => {
    it("holds the update restart reservation until it is released", () => {
        const components = new DocumentComponents();
        components.reserveAppRestart();
        expect(() => components.reserveAppRestart()).toThrow("DOCUMENT_COMPONENTS_IN_PROGRESS");
        expect(() => components.start()).toThrow("APPLICATION_UPDATE_IN_PROGRESS");
        components.releaseAppRestart();
        expect(() => components.reserveAppRestart()).not.toThrow();
    });
    it("guards upload review, archive processing and OCR without blocking document reads", () => {
        expect(usesDocumentTools("POST", "/api/documents/review")).toBe(true);
        expect(usesDocumentTools("POST", "/api/cases/c1/files/u1/process")).toBe(true);
        expect(usesDocumentTools("POST", "/api/cases/c1/files/u1/members/m1/process")).toBe(true);
        expect(usesDocumentTools("GET", "/api/cases/c1/files/u1")).toBe(false);
    });
    it("requires a full matching macOS installation after a light installation", () => {
        const base = { applicationVersion: "1" }, manifest = { applicationVersion: "1" };
        expect(componentReadiness("darwin", null, base, manifest)).toBe("missing");
        expect(componentReadiness("darwin", { applicationVersion: "0" }, base, manifest)).toBe("missing");
        expect(componentReadiness("darwin", { applicationVersion: "1", setupTier: "full" }, base, manifest)).toBe("ready");
        expect(componentReadiness("darwin", { applicationVersion: "1" }, base, manifest)).toBe("ready");
    });
    it("honours the Windows marker and existing full installs", () => {
        expect(componentReadiness("win32", { documentToolsReady: false }, null, null)).toBe("missing");
        expect(componentReadiness("win32", { documentToolsReady: true }, null, null)).toBe("ready");
        expect(componentReadiness("win32", {}, null, null)).toBe("ready");
        expect(componentReadiness("win32", {}, null, null, false)).toBe("missing");
    });
});
it.skipIf(process.platform !== "darwin")("runs the fixed local installer once and waits for its verified result", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const root = mkdtempSync(path.join(tmpdir(), "lex-document-components-"));
    const oldCode = process.env.LEX_RUNTIME_ROOT, oldComponents = process.env.LEX_COMPONENTS_ROOT;
    try {
        process.env.LEX_RUNTIME_ROOT = root;
        process.env.LEX_COMPONENTS_ROOT = root;
        mkdirSync(path.join(root, "bootstrap"));
        writeFileSync(path.join(root, "release-source.json"), JSON.stringify({ applicationVersion: "1" }));
        writeFileSync(path.join(root, "base-component-lock.json"), JSON.stringify({ applicationVersion: "1" }));
        writeFileSync(path.join(root, "bootstrap/macos-online-bootstrap.sh"), `#!/bin/bash\nset -e\nsleep 0.15\nfor name in PP-LCNet_x1_0_doc_ori UVDoc PP-LCNet_x1_0_textline_ori PP-OCRv6_medium_det PP-OCRv6_medium_rec; do mkdir -p "$2/models/paddle/official_models/$name"; touch "$2/models/paddle/official_models/$name/inference.pdiparams" "$2/models/paddle/official_models/$name/inference.yml"; done\nfor name in tokenize ner pretrain; do mkdir -p "$2/models/stanza/pl/$name"; touch "$2/models/stanza/pl/$name/model.pt"; done\nprintf '{"applicationVersion":"1","setupTier":"full"}' > "$2/component-lock.json"\n`);
        const components = new DocumentComponents();
        expect(components.status().phase).toBe("missing");
        expect(components.beginDocumentRequest()).toBeNull();
        components.start();
        expect(components.status().phase).toBe("installing");
        expect(() => components.start()).toThrow("DOCUMENT_COMPONENTS_IN_PROGRESS");
        expect(() => components.reserveAppRestart()).toThrow("DOCUMENT_COMPONENTS_IN_PROGRESS");
        await vi.waitFor(() => expect(components.status().phase).toBe("restart"), { timeout: 4000 });
        expect(components.beginDocumentRequest()).toBeNull();
    }
    finally {
        if (oldCode === undefined)
            delete process.env.LEX_RUNTIME_ROOT;
        else
            process.env.LEX_RUNTIME_ROOT = oldCode;
        if (oldComponents === undefined)
            delete process.env.LEX_COMPONENTS_ROOT;
        else
            process.env.LEX_COMPONENTS_ROOT = oldComponents;
        rmSync(root, { recursive: true, force: true });
    }
});
