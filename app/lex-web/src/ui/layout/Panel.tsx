import { createElement, type ComponentPropsWithRef } from "react";

type PanelTag = "article" | "section" | "div";
type PanelProps<Tag extends PanelTag> = ComponentPropsWithRef<Tag> & { as?: Tag };

export function Panel<Tag extends PanelTag = "section">({ as, className, ...props }: PanelProps<Tag>) {
  return createElement(as ?? "section", {
    ...props,
    className: className ? `lx-panel ${className}` : "lx-panel"
  });
}
