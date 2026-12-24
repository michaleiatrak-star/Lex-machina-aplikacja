import { describe, expect, it } from "vitest";
import { limitRenewal, plainErrorMessage } from "../settings/developer-mode.js";

import { providerFailureMessage } from "./MatterChatApp.js";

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

  it("a wait of days is a date, not a few minutes", () => {
    const quota = "ACCOUNT_SESSION_CAPACITY:google:1:Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 167h46m26s.";
    expect(limitRenewal(quota, new Date(2026, 11, 22, 12, 0).getTime())).toBe("29.12.2026, 11:46");
    expect(limitRenewal("Rate limited")).toBeNull();
    const shown = providerFailureMessage("google-account" as never, "ACCOUNT_SESSION_CAPACITY", quota);
    expect(shown).toMatch(/^Limit konta Gemini jest wyczerpany\. Odnowienie: \d{2}\.\d{2}\.\d{4}/u);
    expect(providerFailureMessage("google-account" as never, "ACCOUNT_SESSION_CAPACITY", "Rate limited")).toContain("Odczekaj kilka minut");
  });

  it("a rolling window of the free Grok plan is not a few minutes", () => {
    const free = "ACCOUNT_SESSION_CAPACITY:xai:1:API error (status 429 Too Many Requests): subscription:free-usage-exhausted: You've used all the included free usage for model grok-4.7 for now. Usage resets over a rolling 24-hour window — tokens (actual/limit): 672058/600000.";
    expect(providerFailureMessage("xai-account" as never, "ACCOUNT_SESSION_CAPACITY", free)).toMatch(/^Limit konta Grok jest wyczerpany\. Odnowienie: stopniowo, w ciągu 24 godzin\./u);
    expect(plainErrorMessage("PROVIDER_EXECUTION_FAILED", free, "ACCOUNT_SESSION_CAPACITY")).not.toContain("kilka minut");
  });
});
