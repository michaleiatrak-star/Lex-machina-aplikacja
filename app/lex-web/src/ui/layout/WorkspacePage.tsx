import type { ComponentPropsWithoutRef } from "react";

type WorkspacePageProps = ComponentPropsWithoutRef<"section"> & { as?: "section" | "div" | "article" };

export function WorkspacePage({ as: Element = "section", className, ...props }: WorkspacePageProps) {
  return <Element {...props} className={className ? `lx-workspace-page ${className}` : "lx-workspace-page"} />;
}
