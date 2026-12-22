import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Tests that route a question through the whole skills package take 2-5 s; next to other work the
    // default 5 s failed them without a fault.
    testTimeout: 20_000,
    // Node's crypto.argon2 (auth) needs Node >= 24.7: on an older Node ~85 tests fail with an
    // Argon2 error that looks like a regression. Stop once with the reason instead.
    globalSetup: ["./tests/node-version.global-setup.ts", "./tests/tmpdir.global-setup.ts"],
    // Testy z tokenem desktop nie zajmują portu strony (4317); testy strony ustawiają go same.
    env: { LEX_BROWSER_PORT: "0" }
  }
});
