import { describe, expect, it } from "vitest";
import { ApiError } from "../../api.js";
import { documentProcessingFailureMessage } from "../../features/cases/WorkspaceManager.js";

describe("document processing failure message", () => {
  it("names the OCR cause and keeps the code", () => {
    const message = documentProcessingFailureMessage(
      new ApiError("STORED_FILE_PROCESSING_FAILED", 422, undefined, "OCR_ENGINE_FAILED")
    );
    expect(message).toContain("Lokalny OCR");
    expect(message).toContain("Wybierz „Ponów”");
    expect(message).toContain("Kod: OCR_ENGINE_FAILED");
  });

  it("explains a desktop proxy timeout", () => {
    expect(
      documentProcessingFailureMessage(
        new ApiError("DESKTOP_RUNTIME_PROXY_FAILED:READ", 502)
      )
    ).toContain("limicie czasu");
  });

  it("shows a next step with an unknown failure", () => {
    const message = documentProcessingFailureMessage(new ApiError("UNKNOWN_FAILURE", 500));
    expect(message).toContain("Odśwież listę i spróbuj ponownie");
    expect(message).toContain("UNKNOWN_FAILURE");
  });
});
