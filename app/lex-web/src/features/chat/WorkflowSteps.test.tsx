import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SessionExecutionResponse } from "../../api.js";
import { repeatStepMessage, WorkflowSteps, workflowSteps } from "./WorkflowSteps.js";

const court = (extra: object) => ({ courtWorkflow: { closedCheckpoints: ["SD_VER_COMPLETE"], nextCheckpoint: "PASS_I_ISOLATION_CLEAN", ...extra } }) as unknown as SessionExecutionResponse;
const html = (result: SessionExecutionResponse, disabled = false) => renderToStaticMarkup(<WorkflowSteps steps={workflowSteps(result)!} disabled={disabled} onSend={() => undefined} />);

describe("klikalne kroki pracy", () => {
  it("wykonany krok można powtórzyć, następny wykonać, a dalszych lista nie oferuje", () => {
    const page = html(court({}));
    expect(page.match(/<li/gu)).toHaveLength(2);
    expect(page.match(/<button/gu)).toHaveLength(2);
    expect(page).toContain("Wykonaj ponownie");
    expect(page).not.toMatch(/SD_VER_COMPLETE|PASS_I/u);
  });

  it("krok pisma czekający na decyzję nie ma przycisku, a trwająca praca blokuje przyciski", () => {
    const pleading = { processWorkflow: { mode: "CHECKPOINT", stage: "W1", pendingCheckpoint: "CP-1b", checkpoints: { "CP-1a": "CLOSED", "CP-1b": "PENDING_CONFIRMATION", "CP-W1": "OPEN" } } } as unknown as SessionExecutionResponse;
    expect(html(pleading).match(/<button/gu)).toHaveLength(1);
    expect(html(pleading)).toContain("czeka na decyzję");
    expect(html(court({}), true).match(/ disabled=""/gu)).toHaveLength(2);
  });

  it("odpowiedź bez kroków nie ma listy; wiadomość powtórzenia niesie kod kroku", () => {
    expect(workflowSteps({} as SessionExecutionResponse)).toBeNull();
    expect(repeatStepMessage("PASS_I_ISOLATION_CLEAN")).toMatch(/^Wykonaj ponownie krok „.+” \(PASS_I_ISOLATION_CLEAN\)\.$/u);
  });
});
