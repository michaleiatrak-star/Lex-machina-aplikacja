import { describe, expect, it } from "vitest";
import { plainErrorMessage } from "../settings/developer-mode.js";

describe("plan limit of the model account", () => {
  it("says when the limit renews", () => {
    const text = plainErrorMessage("PROVIDER_EXECUTION_FAILED", "ACCOUNT_SESSION_CAPACITY:anthropic:1:You've hit your 5-hour limit · resets 12:30am (UTC)", "ACCOUNT_SESSION_CAPACITY");
    expect(text).toBe("Konto dostawcy osiągnęło limit. Ponów wiadomość po jego odnowieniu (12:30am (UTC)).");
    expect(plainErrorMessage("PROVIDER_EXECUTION_FAILED", "Rate limited", "ACCOUNT_SESSION_CAPACITY")).toContain("Odczekaj kilka minut");
  });

  it("the file's generation with the account's own code says the same", () => {
    const code = "ACCOUNT_SESSION_CAPACITY:anthropic:1:You've hit your 5-hour limit · resets 3pm (UTC)";
    expect(plainErrorMessage(code, code)).toBe("Konto dostawcy osiągnęło limit. Ponów wiadomość po jego odnowieniu (3pm (UTC)).");
  });
});
