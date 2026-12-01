import type { ReactNode } from "react";
import "./editor-workbench.css";

export function EditorWorkbenchHeader({ title, details, actions }: {
  title: string;
  details?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="editor-workbench-head">
      <div className="editor-workbench-heading">
        <h3>{title}</h3>
        {details ? <div className="editor-workbench-details">{details}</div> : null}
      </div>
      {actions ? <div className="editor-workbench-actions">{actions}</div> : null}
    </header>
  );
}
