import type { ReactNode } from "react";

interface PageHeaderProps {
  title: ReactNode;
  titleId?: string;
  headingClassName?: string;
  titleAside?: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  as?: "h1" | "h2";
  variant?: "plain" | "divided";
}

export function PageHeader({
  title, titleId, headingClassName, titleAside, eyebrow, description, children, className,
  as: Heading = "h1", variant = "divided",
}: PageHeaderProps) {
  return (
    <header className={["lx-page-header", className].filter(Boolean).join(" ")} data-variant={variant}>
      <div className="lx-page-heading">
        {eyebrow && <div className="lx-page-eyebrow">{eyebrow}</div>}
        <div className="lx-page-title">
          <Heading id={titleId} className={headingClassName}>{title}</Heading>
          {titleAside}
        </div>
        {description && <div className="lx-page-description">{description}</div>}
      </div>
      {children}
    </header>
  );
}
