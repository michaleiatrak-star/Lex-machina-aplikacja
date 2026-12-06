import type { ComponentPropsWithRef } from "react";
import "./disclosure.css";

/** Native disclosure: keeps details/summary semantics, refs and toggle events. */
export function Disclosure({ className, ...props }: ComponentPropsWithRef<"details">) {
  return <details {...props} className={className ? `${className} lx-disclosure` : "lx-disclosure"} />;
}

type DisclosureSummaryProps = ComponentPropsWithRef<"summary"> & { disabled?: boolean; variant?: "plain" | "control" };

export function DisclosureChevron({ open }: { open?: boolean }) {
  return <svg className="lx-disclosure-chevron" aria-hidden="true" focusable="false" data-open={open} width="14" height="14" viewBox="0 0 16 16" fill="none">
    <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

/** A native summary; disabled summaries remain identifiable but cannot toggle. */
export function DisclosureSummary({ className, variant = "control", children, disabled = false, onClick, onKeyDown, ...props }: DisclosureSummaryProps) {
  const classes = [className, "lx-disclosure-summary", variant === "control" && "lx-button lx-button--secondary lx-disclosure-control"].filter(Boolean).join(" ");
  return <summary {...props} className={classes}
    aria-disabled={disabled ? true : props["aria-disabled"]}
    onClick={disabled ? (event) => event.preventDefault() : onClick}
    onKeyDown={disabled ? (event) => { if (event.key === "Enter" || event.key === " ") event.preventDefault(); } : onKeyDown}>
    {children}
    {variant === "control" && <DisclosureChevron />}
  </summary>;
}
