import { Children, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { t } from "../../i18n";
import "./info-tip.css";

/** An optional, non-modal explanation next to a heading or field. */
export function InfoTip({ children, label }: { children: ReactNode; label?: string }) {
  const text = Children.toArray(children).filter((child) => typeof child === "string").join(" ").trim();
  const firstSentence = text.split(/(?<=[.!?])\s+/, 1)[0].trim();
  const name = label ?? (firstSentence || t("Więcej informacji"));
  return <Popover.Root>
    <Popover.Trigger className="lm-info-tip-trigger" aria-label={name} onClick={(event) => event.stopPropagation()}>
      <span aria-hidden="true">?</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="lm-info-tip-positioner" side="top" align="center" sideOffset={8} collisionPadding={8}>
        <Popover.Popup className="lm-info-tip-popup" aria-label={name} initialFocus={false}>
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
