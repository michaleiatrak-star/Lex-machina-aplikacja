import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuthLayout } from "./AuthLayout";

describe("AuthLayout", () => {
  it("sign-in: the picture panel beside the card, as up to 0.2.16 (user 2026-12-02)", () => {
    const html = renderToStaticMarkup(
      <AuthLayout sideBrand titleId="auth-title" title="Zaloguj się" titleAside={<span>Informacja</span>}>
        <form />
      </AuthLayout>
    );
    expect(html).toContain('<main class="auth-shell"><div class="auth-login-layout"><section class="auth-visual" aria-hidden="true">');
    expect(html).toContain("Lokalny warsztat prawny");
    expect(html).toContain('<section class="auth-card" aria-labelledby="auth-title">');
    expect(html).toContain('<h1 id="auth-title">Zaloguj się<span>Informacja</span></h1>');
    expect(html).toContain("<form></form>");
  });

  it("supports the setup status card without adding an empty heading", () => {
    const html = renderToStaticMarkup(
      <AuthLayout cardClassName="setup-workspace-card" status>
        <p>Sprawdzam przygotowanie aplikacji…</p>
      </AuthLayout>
    );
    expect(html).toContain('<section class="auth-card setup-workspace-card" role="status">');
    expect(html).toContain("Lex Machina");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("aria-labelledby");
  });
});
