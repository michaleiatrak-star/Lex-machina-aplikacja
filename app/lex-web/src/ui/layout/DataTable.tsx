import type { ComponentPropsWithRef } from "react";
import "./data-table.css";

/** Shared register styling; callers retain the native table structure and column contracts. */
export function DataTable({
  className,
  ...props
}: ComponentPropsWithRef<"table">) {
  return (
    <table
      {...props}
      className={className ? `lx-data-table ${className}` : "lx-data-table"}
    />
  );
}
