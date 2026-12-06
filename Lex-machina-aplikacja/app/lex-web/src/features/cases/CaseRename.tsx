import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";
import { InlineEdit } from "../documents/InlineEdit";

export function PencilIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d="M11.3 1.7a1 1 0 0 1 1.4 0l1.6 1.6a1 1 0 0 1 0 1.4L5.6 13.4 2 14l.6-3.6 8.7-8.7z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>;
}

export function CaseRename({ name, onRename, disabled, buttonText, editorClassName, onFocusFallback, children }: {
  name?: string;
  onRename?: (name: string) => Promise<unknown>;
  disabled?: boolean;
  buttonText?: string;
  editorClassName?: string;
  onFocusFallback?: () => void;
  children: (trigger: ReactNode) => ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);

  useLayoutEffect(() => {
    if (!editing && restore.current) {
      restore.current = false;
      trigger.current?.focus();
    }
  }, [editing]);

  function close() {
    restore.current = true;
    setEditing(false);
    if (onFocusFallback) requestAnimationFrame(() => {
      if (!trigger.current && document.activeElement === document.body) onFocusFallback();
    });
  }

  if (editing && onRename) return <>
    <InlineEdit
      className={editorClassName}
      value={name ?? ""}
      label={t("Nowa nazwa sprawy")}
      saveOnBlur={false}
      onCancel={close}
      onSave={async (next) => {
        setError("");
        try {
          await onRename(next);
          close();
          return true;
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
          return false;
        }
      }}
    />
    {error ? <small className="matter-thread-rename-error" role="alert">{error}</small> : null}
  </>;

  return children(onRename ? <Button
    ref={trigger}
    type="button"
    variant={buttonText ? "secondary" : "ghost"}
    className={buttonText ? undefined : "case-rename-trigger"}
    title={t("Zmień nazwę sprawy")}
    aria-label={t("Zmień nazwę sprawy {value}", { value: name || t("bez nazwy") })}
    disabled={disabled}
    onClick={() => { setError(""); setEditing(true); }}
  >
    <PencilIcon />{buttonText}
  </Button> : null);
}
