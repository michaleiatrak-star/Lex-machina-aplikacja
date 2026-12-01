import { useId, type ReactNode } from "react";
import { AuthBrand } from "./AuthBrand";

type AuthLayoutProps = {
  title?: ReactNode;
  titleId?: string;
  titleAside?: ReactNode;
  eyebrow?: ReactNode;
  sideBrand?: boolean;
  cardClassName?: string;
  status?: boolean;
  children?: ReactNode;
};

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
      {!sideBrand && <AuthBrand />}
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      {title && <h1 id={headingId}>{title}{titleAside}</h1>}
      {children}
    </section>
  );

  return (
    <main className="auth-shell auth-workspace">
      {sideBrand ? (
        <div className="auth-workspace-frame">
          <header className="auth-workspace-brand"><AuthBrand /></header>
          {card}
        </div>
      ) : card}
    </main>
  );
}
