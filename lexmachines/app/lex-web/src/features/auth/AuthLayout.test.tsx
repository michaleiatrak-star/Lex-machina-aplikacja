import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuthLayout } from "./AuthLayout";

describe("AuthLayout", () => {
  it("preserves the named card and side brand on sign-in", () => {
    const html = renderToStaticMarkup(
      <AuthLayout sideBrand titleId="auth-title" title="Zaloguj się" titleAside={<span>Informacja</span>}>
        <form />
      </AuthLayout>
    );
    expect(html).toContain('<main class="auth-shell auth-workspace">');
    expect(html).toContain('<header class="auth-workspace-brand">');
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
