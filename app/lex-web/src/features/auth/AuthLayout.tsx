import { useId, type ReactNode } from "react";
import { WorkspaceGuide } from "../help/WorkspaceGuide";
import { t } from "../../i18n";
import { AuthBrand } from "./AuthBrand";

type AuthLayoutProps = {
  title?: ReactNode;
  titleId?: string;
  titleAside?: ReactNode;
  eyebrow?: ReactNode;
  /** The sign-in screen: the picture panel beside the card, as up to 0.2.16 (user 2026-12-02). */
  sideBrand?: boolean;
  cardClassName?: string;
  status?: boolean;
  children?: ReactNode;
};

/** The picture panel of the sign-in screen (decorative: hidden from screen readers). */
function AuthVisual() {
  return (
    <section className="auth-visual" aria-hidden="true">
      <div className="auth-visual-copy">
        <span className="auth-visual-kicker">LEX MACHINA</span>
        <h2>{t("Od akt do zweryfikowanej odpowiedzi.")}</h2>
        <p>{t("Dokumenty, źródła prawa i kontrolowany proces analizy w jednym lokalnym środowisku.")}</p>
      </div>
      <div className="auth-visual-art">
        <div className="auth-document auth-document-back">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="auth-document auth-document-front">
          <div className="auth-document-head">
            <span>{t("AKTA · ŹRÓDŁA")}</span>
            <strong>✓</strong>
          </div>
          <i />
          <i />
          <i className="short" />
          <div className="auth-citation-row">
            <span>ELI</span>
            <span>SN</span>
            <span>SAOS</span>
          </div>
        </div>
        <div className="auth-verification-path">
          <span />
          <span />
          <span />
        </div>
      </div>
      <div className="auth-visual-foot">
        <span>{t("lokalna usługa aplikacji")}</span>
        <span>{t("szyfrowane akta")}</span>
        <span>{t("weryfikacja źródeł")}</span>
      </div>
    </section>
  );
}

export function AuthLayout({
  title, titleId, titleAside, eyebrow, sideBrand = false, cardClassName, status, children
}: AuthLayoutProps) {
  const generatedTitleId = useId();
  const headingId = titleId ?? generatedTitleId;
  const card = (
    <section
      className={["auth-card", cardClassName].filter(Boolean).join(" ")}
      aria-labelledby={title ? headingId : undefined}
      role={status ? "status" : undefined}
    >
      <AuthBrand subtitle={sideBrand} />
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : sideBrand ? <p className="eyebrow">{t("Bezpieczny dostęp")}</p> : null}
      {title && <h1 id={headingId}>{title}{titleAside}</h1>}
      {children}
      {!status && <WorkspaceGuide surface="auth" />}
    </section>
  );

  return (
    <main className="auth-shell">
      {sideBrand ? (
        <div className="auth-login-layout">
          <AuthVisual />
          {card}
        </div>
      ) : card}
    </main>
  );
}
