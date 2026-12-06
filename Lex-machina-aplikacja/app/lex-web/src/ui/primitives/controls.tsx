import { Tooltip } from "@base-ui/react/tooltip";
import { Button as BaseButton } from "@base-ui/react/button";
import type { ComponentPropsWithRef } from "react";

type ButtonVariant =
  "primary" | "secondary" | "ghost" | "danger" | "link" | "custom";
type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  "data-help-text"?: string;
};

export function Button({
  variant = "secondary",
  className,
  "data-help-text": helpText,
  ...props
}: ButtonProps) {
  const button = (
    <BaseButton
      data-help-text={helpText}
      type="button"
      {...props}
      className={
        variant === "custom"
          ? className
          : withClass(`lx-button lx-button--${variant}`, className)
      }
    />
  );
  if (!helpText || props.disabled) return button;
  return <Tooltip.Root>
    <Tooltip.Trigger render={button} delay={350} />
    <Tooltip.Portal>
      <Tooltip.Positioner className="lm-info-tip-positioner" sideOffset={8} collisionPadding={8}>
        <Tooltip.Popup className="lm-info-tip-popup">{helpText}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>;
}

// File, radio, range and other specialized inputs retain their native semantics.
export function NativeInput(props: ComponentPropsWithRef<"input">) {
  return <input {...props} />;
}

type FieldVariant = "standard" | "custom";
type TextInputProps = ComponentPropsWithRef<"input"> & {
  variant?: FieldVariant;
};
type SelectFieldProps = ComponentPropsWithRef<"select"> & {
  variant?: FieldVariant;
};
type TextAreaProps = ComponentPropsWithRef<"textarea"> & {
  variant?: FieldVariant;
};

const NATIVE_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "file",
  "range",
  "color",
  "hidden",
  "button",
  "submit",
  "reset",
  "image",
]);

/** Inline editors may opt out of field chrome; non-text inputs never receive it. */
export function TextInput({
  variant = "standard",
  className,
  type,
  ...props
}: TextInputProps) {
  const standard =
    variant === "standard" &&
    !NATIVE_INPUT_TYPES.has((type ?? "text").toLowerCase());
  return (
    <input
      {...props}
      type={type}
      className={standard ? withClass("lx-input", className) : className}
    />
  );
}

export function SelectField({
  variant = "standard",
  className,
  ...props
}: SelectFieldProps) {
  return (
    <select
      {...props}
      className={
        variant === "custom" ? className : withClass("lx-select", className)
      }
    />
  );
}

export function TextArea({
  variant = "standard",
  className,
  ...props
}: TextAreaProps) {
  return (
    <textarea
      {...props}
      className={
        variant === "custom" ? className : withClass("lx-textarea", className)
      }
    />
  );
}

export function Checkbox({
  className,
  ...props
}: Omit<ComponentPropsWithRef<"input">, "type">) {
  return (
    <input
      {...props}
      type="checkbox"
      className={withClass("lx-checkbox", className)}
    />
  );
}

function withClass(base: string, className?: string): string {
  return className ? `${base} ${className}` : base;
}
