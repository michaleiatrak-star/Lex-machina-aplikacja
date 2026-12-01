import { TextInput, Button } from "../../ui/primitives/controls";
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";

/**
 * Edit in place (Atlassian inline edit pattern): the field with confirm (✓) and cancel (✕)
 * buttons beside it; Enter or leaving the field saves, Escape or ✕ cancels. An unchanged or empty
 * value is not saved. onSave resolves true when saved (the field closes), false to stay open.
 */
export function InlineEdit({
  value,
  label,
  placeholder,
  maxLength = 160,
  saveOnBlur = true,
  className,
  onSave,
  onCancel
}: {
  value: string;
  label: string;
  placeholder?: string;
  maxLength?: number;
  saveOnBlur?: boolean;
  className?: string;
  onSave: (next: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  async function confirm(): Promise<void> {
    if (saving.current || done.current) return;
    const next = draft.trim();
    if (!next || next === value.trim()) {
      done.current = true;
      onCancel();
      return;
    }
    saving.current = true;
    setBusy(true);
    const saved = await onSave(next).catch(() => false);
    saving.current = false;
    setBusy(false);
    if (saved) done.current = true;
    else if (!saveOnBlur) requestAnimationFrame(() => input.current?.focus());
  }

  function cancel(): void {
    done.current = true;
    onCancel();
  }

  return (
    <div
      ref={group}
      className={className ? `inline-edit ${className}` : "inline-edit"}
      onBlur={(event) => {
        // Leaving the whole group (not moving to ✓ or ✕) saves.
        if (saveOnBlur && !group.current?.contains(event.relatedTarget as Node | null)) void confirm();
      }}
    >
      <TextInput
        ref={input}
        autoFocus
        aria-label={label}
        value={draft}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void confirm();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
      />
      <Button variant="custom" type="button" className="inline-edit-confirm" aria-label={t("Zapisz")} title={t("Zapisz (Enter)")} disabled={busy || !draft.trim()} onClick={() => void confirm()}>
        ✓
      </Button>
      <Button variant="custom" type="button" className="inline-edit-cancel" aria-label={t("Anuluj")} title={t("Anuluj (Esc)")} disabled={busy} onClick={cancel}>
        ✕
      </Button>
    </div>
  );
}
