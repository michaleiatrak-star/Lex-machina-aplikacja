import type { ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { t } from "../../i18n";
import "./info-tip.css";

/** An optional, non-modal explanation next to a heading or field. */
export function InfoTip({ children, label = t("Więcej informacji") }: { children: ReactNode; label?: string }) {
  return <Popover.Root>
    <Popover.Trigger className="lm-info-tip-trigger" aria-label={label} onClick={(event) => event.stopPropagation()}>
      <span aria-hidden="true">i</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="lm-info-tip-positioner" side="top" align="center" sideOffset={8} collisionPadding={8}>
        <Popover.Popup className="lm-info-tip-popup" aria-label={label} initialFocus={false}>
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
