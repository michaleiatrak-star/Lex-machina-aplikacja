import {
  apiBase,
  authorizationHeaders,
  isDesktopShell,
  type AuxiliarySourceItem,
  type EvidenceItem,
  type AnswerCorrection,
  type DocumentCoverageEntry,
  type DocumentRegisterEntry,
  type MandatoryPathView
} from "../../api.js";

export type WorkspaceFolder = {
  folderId: string;
  parentId: string | null;
  name: string;
  createdAt: string;
  // Firm know-how: ticked in every conversation (the firm's choice).
  chatDefault?: boolean;
  // Firm library: what the folder holds (subfolders inherit it).
  purpose?: WorkspaceFolderPurpose;
};

export type WorkspaceFolderPurpose = "TEMPLATES" | "CASE_LAW" | "RULES";

export type WorkspaceItem = {
  kind: "UPLOAD" | "TEMPLATE" | "ARTIFACT";
  itemId: string;
  filename: string;
  mediaType: string;
  bytes: number;
  createdAt: string;
  archive: boolean;
};

export type WorkspaceDocumentCitation = {
  citationId: string;
  marker: string;
  label: string;
  caseId?: string;
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  contextText: string;
  quote?: string;
  highlightStart?: number;
  highlightEnd?: number;
  quoteFidelity?: "EXACT" | "NOT_FOUND" | "DIGEST_UNCHECKED";
};

// A document generated in a chat message: download, preview and deanonymization card.
export type GeneratedDocumentRef = {
  artifactId: string;
  filename: string;
  format: "docx" | "odt";
  tokenized: boolean;
  // Letter workflows: a draft after a cycle, the finished document at the end.
  stage?: "DRAFT" | "FINAL";
};

export type WorkspaceThreadMessage = {
  messageId: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: string;
  meta?: string;
  documentCitations?: WorkspaceDocumentCitation[];
  restorations?: RestorationMark[];
  generatedDocument?: GeneratedDocumentRef;
  widgets?: ChatWidget[];
  evidence?: EvidenceItem[];
  auxiliarySources?: AuxiliarySourceItem[];
  mandatoryPath?: MandatoryPathView;
  pipelineNext?: { skill: string; reason: string; choices?: Array<{ skill: string; kind: "DOCUMENT" | "ANALYSIS" | "CONTINUE"; reason: string; own?: true; steps?: { done: number; total: number; skipped: Array<{ checkpoint: string; reason?: string }>; open: string[] }; longDocumentId?: string; partial?: true }> };
  // The case workflow's steps after this answer: closed ones and the next (WorkflowSteps.tsx).
  workflowSteps?: { workflow: string; closed: string[]; notApplicable?: string[]; next: string | null; waiting?: true; optional?: string[] };
  documentCoverage?: DocumentCoverageEntry[];
  documentRegister?: DocumentRegisterEntry[];
  documentAnalysis?: boolean;
  // The answer is itself a letter: its .docx is made from it mechanically (no model turn).
  answerDocument?: { sessionId: string; contract?: boolean };
  corrections?: AnswerCorrection[];
};

// Widget shown with show_widget (skill corpus file or model code), rendered in an isolated frame.
export type ChatWidget = {
  title: string;
  kind: "html" | "jsx";
  code: string;
  source?: string;
};

/** A value put back into model output locally (never sent to the model). */
export type RestorationMark = {
  start: number;
  end: number;
  token: string;
  kind: string;
  case?: string;
  source: string;
  confidence: number;
  status: string;
  canonical?: string;
  gender?: "m1" | "f";
  caseMissing?: boolean;
  // A verb or role word next to the symbol disagrees with the key's gender or number.
  agreement?: string;
};

export type WorkspaceResponse = {
  caseId: string;
  caseKind: "MATTER" | "FIRM_KNOWLEDGE";
  caseDisplayName: string;
  folders: WorkspaceFolder[];
  itemLocations: Record<string, string | null>;
  items: WorkspaceItem[];
};

async function workspaceJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...authorizationHeaders(),
      ...init?.headers
    },
    cache: "no-store"
  });
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    try {
      const body = await response.json() as { error?: string };
      code = body.error || code;
    } catch {
      // Preserve the HTTP code for non-JSON failures.
    }
    throw new Error(code);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

export function getWorkspace(caseId: string): Promise<WorkspaceResponse> {
  return workspaceJson(`/api/cases/${caseId}/workspace`);
}

export function createWorkspaceFolder(
  caseId: string,
  name: string,
  parentId: string | null
): Promise<{ folder: WorkspaceFolder }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/folders`, {
    method: "POST",
    body: JSON.stringify({ name, parentId })
  });
}

export function setWorkspaceFolderChatDefault(
  caseId: string,
  folderId: string,
  chatDefault: boolean
): Promise<{ folder: WorkspaceFolder }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/folders/${folderId}/chat-default`, {
    method: "PATCH",
    body: JSON.stringify({ chatDefault })
  });
}

export function setWorkspaceFolderPurpose(
  caseId: string,
  folderId: string,
  purpose: WorkspaceFolderPurpose | null
): Promise<{ folder: WorkspaceFolder }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/folders/${folderId}/purpose`, {
    method: "PATCH",
    body: JSON.stringify({ purpose })
  });
}

/** The folder's purpose, or the nearest parent's. */
export function inheritedFolderPurpose(folders: readonly WorkspaceFolder[], folderId: string | null): WorkspaceFolderPurpose | null {
  const seen = new Set<string>();
  let current = folders.find((folder) => folder.folderId === folderId);
  while (current && !seen.has(current.folderId)) {
    if (current.purpose) return current.purpose;
    seen.add(current.folderId);
    current = folders.find((folder) => folder.folderId === current!.parentId);
  }
  return null;
}

export function deleteWorkspaceFolder(
  caseId: string,
  folderId: string
): Promise<void> {
  return workspaceJson(`/api/cases/${caseId}/workspace/folders/${folderId}`, {
    method: "DELETE"
  });
}

export function moveWorkspaceItem(
  caseId: string,
  itemId: string,
  folderId: string | null
): Promise<{ itemId: string; folderId: string | null }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify({ folderId })
  });
}

export function deleteWorkspaceItem(
  caseId: string,
  itemId: string
): Promise<void> {
  return workspaceJson(`/api/cases/${caseId}/workspace/items/${itemId}`, {
    method: "DELETE"
  });
}

export async function previewWorkspaceItem(
  caseId: string,
  itemId: string
): Promise<{ blob: Blob; mediaType: string }> {
  const response = await fetch(
    `${apiBase()}/api/cases/${caseId}/workspace/items/${itemId}/preview`,
    {
      cache: "no-store",
      headers: {
        ...authorizationHeaders()
      }
    }
  );
  if (!response.ok) {
    throw new Error(`WORKSPACE_PREVIEW_HTTP_${response.status}`);
  }
  return {
    blob: await response.blob(),
    mediaType: response.headers.get("content-type") || "application/octet-stream"
  };
}

/** The file itself (a browser has no "open in the system"); needs the access its preview needs. */
export async function downloadWorkspaceItem(caseId: string, itemId: string): Promise<Blob> {
  const response = await fetch(`${apiBase()}/api/cases/${caseId}/workspace/items/${itemId}/download`, {
    cache: "no-store",
    headers: authorizationHeaders()
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string; detail?: string } | null;
    throw new Error(body?.detail || body?.error || `HTTP_${response.status}`);
  }
  return await response.blob();
}

export async function openWorkspaceItemInSystem(
  caseId: string,
  itemId: string
): Promise<void> {
  if (!isDesktopShell()) {
    throw new Error("SYSTEM_OPEN_DESKTOP_ONLY");
  }
  const staged = await workspaceJson<{
    token: string;
    filename: string;
    expiresAt: string;
  }>(`/api/cases/${caseId}/workspace/items/${itemId}/open`, {
    method: "POST"
  });
  const internals = (
    window as Window & {
      __TAURI_INTERNALS__?: {
        invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
    }
  ).__TAURI_INTERNALS__;
  if (!internals?.invoke) throw new Error("TAURI_INVOKE_UNAVAILABLE");
  await internals.invoke("open_workspace_file", { token: staged.token });
}

export function getCaseThread(
  caseId: string
): Promise<{ caseId: string; messages: WorkspaceThreadMessage[] }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/thread`);
}

export function appendCaseThreadMessage(
  caseId: string,
  message: WorkspaceThreadMessage
): Promise<{ message: WorkspaceThreadMessage }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/thread/messages`, {
    method: "POST",
    body: JSON.stringify(message)
  });
}

export type EditableRun = { text: string; b: boolean; i: boolean; u: boolean };
export type EditableBlock =
  | { type: "heading"; level: number; runs: EditableRun[] }
  | { type: "paragraph"; runs: EditableRun[] }
  | { type: "list"; ordered: boolean; items: EditableRun[][] }
  | { type: "table"; rows: string[][] };
export type EditableDocument = { kind: "document"; blocks: EditableBlock[] };
export type EditableSheets = {
  kind: "sheet";
  sheets: Array<{ name: string; rows: string[][] }>;
  truncated: boolean;
  delimiter?: string;
};
export type EditableModel = EditableDocument | EditableSheets;
export type EditableFormat = "docx" | "odt" | "xlsx" | "csv" | "tsv" | "pdf";

export function getEditableItem(
  caseId: string,
  itemId: string
): Promise<{ filename: string; mediaType: string; model: EditableModel }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/items/${itemId}/editable`);
}

/** Renders an edited model to file bytes; the caller stores them as a new case file. */
export async function renderEditable(
  caseId: string,
  request: {
    format: EditableFormat;
    model: EditableModel;
    delimiter?: string;
    // DOCX: differences from this document as Word tracked changes (author: the signed-in user).
    trackChanges?: { baseline: EditableDocument };
    // DOCX: the edited file, whose layout stays and only the changed words are rewritten.
    sourceItemId?: string;
  }
): Promise<{ blob: Blob; layout: string[] }> {
  const response = await fetch(`${apiBase()}/api/cases/${caseId}/workspace/render`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...authorizationHeaders()
    },
    body: JSON.stringify(request)
  });
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    try {
      const body = await response.json() as { error?: string; detail?: string };
      code = body.detail || body.error || code;
    } catch {
      // Keep the HTTP code.
    }
    throw new Error(code);
  }
  const layout = /layout="([^"]*)"/u.exec(response.headers.get("content-disposition") ?? "")?.[1]?.split(" ") ?? [];
  return { blob: await response.blob(), layout };
}

export type PdfFormField = {
  name: string;
  type: "text" | "checkbox" | "radio" | "combo" | "list";
  value: string | boolean | null;
  options: string[];
  page: number;
  label: string;
  readOnly: boolean;
  maxLength?: number;
};

/** Fields of a PDF form in the case files (empty: not a form). */
export function getPdfFormFields(caseId: string, itemId: string): Promise<{ filename: string; fields: PdfFormField[] }> {
  return workspaceJson(`/api/cases/${caseId}/workspace/items/${itemId}/form`);
}

/** The form filled in as a new PDF (the caller stores it as a new case file). */
export async function fillPdfForm(
  caseId: string,
  itemId: string,
  request: { values: Record<string, string | boolean | null>; flatten: boolean }
): Promise<Blob> {
  const response = await fetch(`${apiBase()}/api/cases/${caseId}/workspace/items/${itemId}/form/fill`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...authorizationHeaders() },
    body: JSON.stringify(request)
  });
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    try {
      const body = (await response.json()) as { error?: string; detail?: string };
      code = body.detail || body.error || code;
    } catch {
      // Keep the HTTP code.
    }
    throw new Error(code);
  }
  return await response.blob();
}
