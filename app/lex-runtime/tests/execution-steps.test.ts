import { describe, expect, it } from "vitest";
import { ExecutionSteps } from "../src/execution-steps.js";

describe("chat turn stages", () => {
  it("shows done, running and pending stages with what was done in each", () => {
    const steps = new ExecutionSteps();
    steps.report("PREPARE", "anonimizacja wiadomości");
    steps.report("ROUTING", "prawny-router-v3: wybór dziedziny");
    steps.report("MODEL", "model claude");
    // A skill the model reads while writing is listed under skills; the model stage stays current.
    steps.report("SKILLS", "dr-02-prawo-cywilne/SKILL.md");
    steps.report("SKILLS", "dr-02-prawo-cywilne/SKILL.md");
    const snapshot = steps.snapshot();
    expect(snapshot.current).toBe(4);
    expect(snapshot.total).toBe(6);
    expect(snapshot.phases.map((phase) => phase.status)).toEqual(["done", "done", "done", "active", "pending", "pending"]);
    expect(snapshot.phases[2]!.details).toEqual(["dr-02-prawo-cywilne/SKILL.md"]);
  });

  it("lists the KROK 1 mode under routing while the message is still being protected (D15)", () => {
    const steps = new ExecutionSteps();
    steps.report("PREPARE", "przygotowanie wiadomości");
    steps.report("ROUTING", "tryb PRAWNIK (sygnały)", { advance: false });
    steps.report("PREPARE", "anonimizacja wiadomości");
    const snapshot = steps.snapshot();
    expect(snapshot.current).toBe(1);
    expect(snapshot.phases.map((phase) => phase.status)).toEqual(["active", "pending", "pending", "pending", "pending", "pending"]);
    expect(snapshot.phases[1]!.details).toEqual(["tryb PRAWNIK (sygnały)"]);
  });

  it("shows protection running again when it follows routing (D15)", () => {
    const steps = new ExecutionSteps();
    steps.report("PREPARE", "przygotowanie wiadomości");
    steps.report("ROUTING", "model dobiera skille według routera v3");
    steps.report("PREPARE", "anonimizacja wiadomości");
    expect(steps.snapshot().phases.map((phase) => phase.status).slice(0, 2)).toEqual(["active", "pending"]);
    steps.report("SKILLS", "pisma-procesowe-v3/SKILL.md");
    expect(steps.snapshot().phases.map((phase) => phase.status).slice(0, 3)).toEqual(["done", "done", "active"]);
  });
});
