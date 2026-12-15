import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { routingStateDir } from "../src/model-routing.js";

// User 2026-12-15: training moved to a folder at D:'s root; the routing benchmark failed with
// "EPERM: operation not permitted, mkdir 'D:\\'" (its scores went beside the training folder).
describe("where the routing settings and scores are kept", () => {
  const withTraining = (dir: string) => {
    const local = fs.mkdtempSync(path.join(os.tmpdir(), "lex-rs-"));
    fs.mkdirSync(path.join(local, "LexMachina"), { recursive: true });
    fs.writeFileSync(path.join(local, "LexMachina", "rag-location.json"), JSON.stringify({ trainingDir: dir }));
    return { LOCALAPPDATA: local } as NodeJS.ProcessEnv;
  };

  it("beside the training folder, inside it when that folder sits at a drive's root", () => {
    const nested = path.join(os.tmpdir(), "LexMachina", "bielik-training");
    expect(routingStateDir(withTraining(nested))).toBe(path.dirname(nested));
    const atRoot = path.join(path.parse(os.tmpdir()).root, "bielik");
    expect(routingStateDir(withTraining(atRoot))).toBe(atRoot);
  });
});
