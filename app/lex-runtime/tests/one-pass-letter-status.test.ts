import { describe, expect, it } from "vitest";
import { argumentSchemaGaps } from "../src/pleading-standard.js";
import { confirmedSteps, verified, type PleadingEvidence } from "../src/step-register.js";

// The objection of 2026-12-26 (invented parties): a complete letter stayed "SZKIC" for the application's own reasons.
const LETTER = `Sąd Rejonowy w Lesznie

SPRZECIW OD NAKAZU ZAPŁATY

Wnoszę o oddalenie powództwa w całości.

UZASADNIENIE

**I. Całe roszczenie jest przedawnione**

Opłaty były płatne w latach 2021–2022, a pozew wniesiono we wrześniu 2026 r. Powód może twierdzić, że termin biegnie od przelewu; zmiana wierzyciela tej daty nie zmienia.

Dowód: umowa o karnet (dołączona do pozwu).

Gdyby jednak Sąd nie uwzględnił zarzutu przedawnienia, powództwo podlega oddaleniu z innej przyczyny: powód nie wykazał nabycia wierzytelności.

Joanna Kalina`;
const NOTES = `\n\n## CZĘŚĆ ROBOCZA (nie składać do sądu)\n\n### Przyjęte założenia\n\n${"Pozwana ma wydruki obu wiadomości i może je złożyć razem z pismem. ".repeat(8)}`;

describe("a letter written in one answer", () => {
  it("is judged without the notes under it, a conditional ground closes the gap", () => {
    expect(argumentSchemaGaps(LETTER)).toEqual([]);
    expect(argumentSchemaGaps(LETTER + NOTES)).toEqual([]);
    expect(argumentSchemaGaps(LETTER.replace(/Gdyby jednak[^\n]*/u, "")).map((gap) => gap.element)).toEqual(["ZAMKNIĘCIE FURTKI"]);
    // Long facts of the letter itself still need their evidence.
    const unproven = LETTER.replace("Joanna Kalina", `**II. Zapłata**\n\n${"Zapłaciłam opłaty za trzy miesiące w terminie i w pełnej wysokości. ".repeat(6)}\n\nJoanna Kalina`);
    expect(argumentSchemaGaps(unproven).map((gap) => gap.element)).toContain("DOWÓD");
  });

  const evidence = (finalAudit?: PleadingEvidence["finalAudit"], checkpoints?: PleadingEvidence["checkpoints"]): PleadingEvidence => ({
    register: [], documentsDelivered: false, preW2: { schemaLeft: [], gapsLeft: [], requiredMissing: 0 }, gates: [], answer: LETTER,
    ...(finalAudit ? { finalAudit } : {}), ...(checkpoints ? { checkpoints } : {})
  });
  const hybrid = (item: PleadingEvidence) => confirmedSteps(item).find((step) => step.id === "ST-HYBRID")?.status;

  it("closes the final audit on three reviews with no critical defect and no empty field", () => {
    expect(verified(confirmedSteps(evidence({ reviewers: 3, verdict: "PEER-UWAGI", fields: 0 })))).toBe(true);
    expect(hybrid(evidence({ reviewers: 3, verdict: "PEER-STOP", fields: 0 }))).toBe("WARN");
    expect(hybrid(evidence({ reviewers: 3, verdict: "PEER-OK", fields: 2 }))).toBe("WARN");
    expect(hybrid(evidence({ reviewers: 2, verdict: "PEER-OK", fields: 0 }))).toBe("OPEN");
    expect(hybrid(evidence({ reviewers: 0, fields: 0 }))).toBe("OPEN");
    // Nothing known of an audit: no row that could never close.
    expect(hybrid(evidence())).toBeUndefined();
    // The pipeline keeps its own CP-AUDYT.
    expect(hybrid(evidence({ reviewers: 3, verdict: "PEER-OK", fields: 0 }, [{ checkpoint: "CP-AUDYT", status: "OPEN" }]))).toBe("OPEN");
  });
});
