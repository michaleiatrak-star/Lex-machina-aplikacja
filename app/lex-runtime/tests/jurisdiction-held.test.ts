import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activeCountry, activeJurisdictionPack, configureJurisdiction, continueInJurisdiction, holdJurisdiction } from "../src/jurisdiction.js";
import { createProcessPleadingState, validateProcessPleadingState } from "../src/process-pleading-state.js";
import { startHttpToolServer } from "../src/providers/lex-tool-bridge.js";

const CASE = `case_${"a".repeat(32)}`;
let dir: string;
const choose = (pack: string, country: string) => fs.writeFileSync(path.join(dir, "jurisdiction.json"), JSON.stringify({ pack, country }));
const RW = ["prawo-rwandyjskie", "RW"] as const;
const PL = ["prawo-polskie-v2", "PL"] as const;
/** One request of the application: what it holds ends with it. */
const request = <T>(work: () => Promise<T>) => new AsyncLocalStorage<null>().run(null, async () => { await Promise.resolve(); return work(); });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-held-"));
  configureJurisdiction(dir);
  choose(...PL);
});
afterEach(() => {
  configureJurisdiction(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("work under way keeps its legal system (2026-12-25: the drafting step of a Polish claim read Rwandan law)", () => {
  it("a change in Settings during a request counts from the next one", async () => {
    await request(async () => {
      holdJurisdiction();
      choose(...RW);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect([activeJurisdictionPack(), activeCountry()]).toEqual([...PL]);
    });
    await request(async () => {
      holdJurisdiction();
      expect([activeJurisdictionPack(), activeCountry()]).toEqual([...RW]);
    });
  });

  it("the next message of the same pleading goes on in the pleading's country", async () => {
    const state = createProcessPleadingState(CASE);
    expect(state.jurisdiction).toEqual({ pack: PL[0], country: PL[1] });
    choose(...RW);
    await request(async () => {
      holdJurisdiction();
      expect(activeCountry()).toBe("RW");
      expect(continueInJurisdiction(state.jurisdiction)).toBe(true);
      expect([activeJurisdictionPack(), activeCountry()]).toEqual([...PL]);
    });
    expect(activeCountry()).toBe("RW");
  });

  it("a state written before the change has no country and stays valid", () => {
    const { jurisdiction: _omitted, ...older } = createProcessPleadingState(CASE);
    expect(validateProcessPleadingState(older).caseId).toBe(CASE);
    expect(() => validateProcessPleadingState({ ...older, jurisdiction: { pack: "../x", country: "PL" } })).toThrow("PROCESS_PLEADING_STATE_INVALID");
  });

  it("the model's tool calls run in the country of the turn that opened the bridge", async () => {
    const seen: string[] = [];
    const server = await request(async () => {
      holdJurisdiction();
      return startHttpToolServer([{ name: "x", description: "x" }], async (calls) => {
        seen.push(activeCountry());
        return calls.map((call) => ({ id: call.id, name: call.name, content: "ok" }) as never);
      });
    });
    choose(...RW);
    const access = server as unknown as { url: string; token: string; close: () => Promise<void> | void };
    await fetch(access.url, { method: "POST", headers: { authorization: `Bearer ${access.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x", arguments: {} } }) });
    await access.close();
    expect(seen).toEqual(["PL"]);
  });
});
