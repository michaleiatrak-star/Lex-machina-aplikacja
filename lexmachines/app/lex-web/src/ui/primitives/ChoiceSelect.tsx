import { useId } from "react";
import { Select } from "@base-ui/react/select";
import "./choice-select.css";

interface ChoiceSelectProps {
  label: string;
  hideLabel?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  disabled?: boolean;
  className?: string;
}

export function ChoiceSelect({ label, hideLabel, options, value, onValueChange, disabled, className }: ChoiceSelectProps) {
  const id = useId();
  return <div className={["lx-choice", className].filter(Boolean).join(" ")}>
    <span id={id} className={hideLabel ? "sr-only" : "lx-choice-label"}>{label}</span>
    <Select.Root<string> items={options} value={value} disabled={disabled}
      onValueChange={next => { if (next !== null) onValueChange(next); }}>
      <Select.Trigger aria-labelledby={id} title={options.find(option => option.value === value)?.label} className="lx-choice-trigger">
        <Select.Value className="lx-choice-value" />
        <Select.Icon className="lx-choice-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m6 9 6 6 6-6"/></svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner sideOffset={4} align="start" alignItemWithTrigger={false} collisionPadding={8} className="lx-choice-position">
          <Select.Popup className="lx-choice-popup">
            <Select.List>
              {options.map(option => <Select.Item key={option.value} value={option.value} className="lx-choice-option">
                <Select.ItemText className="lx-choice-option-text">{option.label}</Select.ItemText>
                <Select.ItemIndicator className="lx-choice-indicator" aria-hidden="true">✓</Select.ItemIndicator>
              </Select.Item>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  </div>;
}
