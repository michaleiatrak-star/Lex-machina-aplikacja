import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MandatoryPathView } from "../../api.js";
import { latestPath, pagesSentLabel, pathLayerRows, PathStepRegister } from "./PathStepRegister.js";

const path: MandatoryPathView = {
  source: "PROFIL-PELNY.md",
  profile: "PELNY",
  complete: false,
  degraded: false,
  missing: ["W-2"],
  steps: [
    { layer: "ROUTER", id: "R-1", label: "Router", requirement: "CORE", status: "MET", evidence: "" },
    { layer: "SKILL", id: "S-1", label: "pisma-procesowe-v3", requirement: "CORE", status: "MET", evidence: "" },
    { layer: "SKILL", id: "S-2", label: "dr-03", requirement: "CORE", status: "MISSING", evidence: "" },
    { layer: "VERIFICATION", id: "W-1", label: "ELI", requirement: "TRIGGERED", status: "MISSING", evidence: "" },
    { layer: "HARD_GATE", id: "H-1", label: "Termin", requirement: "TRIGGERED", status: "NOT_TRIGGERED", evidence: "" }
  ]
};

describe("rejestr kroków ścieżki obok plików", () => {
  it("oznacza warstwę jako wykonaną, częściową albo niewykonaną", () => {
    expect(pathLayerRows(path).map((row) => [row.layer, row.state, `${row.met}/${row.counted}`])).toEqual([
      ["ROUTER", "DONE", "1/1"],
      ["SKILL", "PARTIAL", "1/2"],
      ["VERIFICATION", "NOT_DONE", "0/1"]
    ]);
    const html = renderToStaticMarkup(<PathStepRegister path={path} />);
    expect(html).toContain("2 z 4");
    expect(html).toContain("częściowo");
    expect(html).toContain("brak: dr-03");
  });

  it("bierze ścieżkę najnowszej odpowiedzi i nic nie pokazuje bez niej", () => {
    expect(latestPath([{ mandatoryPath: path }, {}])).toBe(path);
    expect(renderToStaticMarkup(<PathStepRegister path={latestPath([{}])} />)).toBe("");
  });

  it("podaje liczbę stron wysłanych do modelu tylko dla pliku niewysłanego w całości", () => {
    expect(pagesSentLabel({ status: "PARTIAL", totalPages: 40, pagesSent: 12 })).toBe("do modelu 12 z 40 str.");
    expect(pagesSentLabel({ status: "FULL", totalPages: 40, pagesSent: 40 })).toBeNull();
    expect(pagesSentLabel({ status: "OMITTED", totalPages: 5, pagesSent: 0 })).toBe("do modelu 0 z 5 str.");
    expect(pagesSentLabel({ status: "PARTIAL" })).toBeNull();
  });
});
