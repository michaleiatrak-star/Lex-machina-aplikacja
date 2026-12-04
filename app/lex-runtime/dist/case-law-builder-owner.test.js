import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { otherCaseLawBuilder } from "./case-law-db.js";
describe("jedna kopia aplikacji buduje bazę orzeczeń", () => {
    it("żywy inny proces z świeżym wpisem: ta kopia czeka; po jego końcu przejmuje budowę", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-owner-"));
        expect(otherCaseLawBuilder(dir)).toBeNull();
        expect(JSON.parse(fs.readFileSync(path.join(dir, "builds.owner.json"), "utf8")).pid).toBe(process.pid);
        const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"]);
        fs.writeFileSync(path.join(dir, "builds.owner.json"), JSON.stringify({ pid: child.pid, at: Date.now() }));
        expect(otherCaseLawBuilder(dir)).toBe(child.pid);
        // A stale entry (the copy hung or the clock moved): taken over.
        expect(otherCaseLawBuilder(dir, Date.now() + 10 * 60_000)).toBeNull();
        fs.writeFileSync(path.join(dir, "builds.owner.json"), JSON.stringify({ pid: child.pid, at: Date.now() }));
        child.kill();
        await new Promise((resolve) => child.once("exit", resolve));
        expect(otherCaseLawBuilder(dir)).toBeNull();
    });
});
