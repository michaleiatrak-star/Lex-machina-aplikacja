import type { AnswerCorrection, DocumentCoverageEntry, DocumentRegisterEntry } from "../../api.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from "react";
import type {
  AuxiliarySourceItem,
  EvidenceItem,
  MandatoryPathView
} from "../../api.js";
import {
  appendCaseThreadMessage,
  getCaseThread,
  type ChatWidget,
  type GeneratedDocumentRef,
  type RestorationMark,
  type WorkspaceDocumentCitation,
  type WorkspaceThreadMessage
} from "../../app/services/workspace-client.js";

export type CaseChatMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  evidence?: EvidenceItem[];
  mandatoryPath?: MandatoryPathView;
  pipelineNext?: { skill: string; reason: string; choices?: Array<{ skill: string; kind: "DOCUMENT" | "ANALYSIS" | "CONTINUE"; reason: string; own?: true; steps?: { done: number; total: number; skipped: Array<{ checkpoint: string; reason?: string }>; open: string[] }; longDocumentId?: string }> };
  // The case workflow's steps after this answer: closed ones and the next (WorkflowSteps.tsx).
  workflowSteps?: { workflow: string; closed: string[]; notApplicable?: string[]; next: string | null; waiting?: true; optional?: string[] };
  documentCoverage?: DocumentCoverageEntry[];
  documentRegister?: DocumentRegisterEntry[];
  documentAnalysis?: boolean;
  corrections?: AnswerCorrection[];
  auxiliarySources?:
    AuxiliarySourceItem[];
  meta?: string;
  documentCitations?: WorkspaceDocumentCitation[];
  restorations?: RestorationMark[];
  generatedDocument?: GeneratedDocumentRef;
  // The answer is itself a letter kept in the case: "Pobierz .docx" makes its file mechanically.
  answerDocument?: { sessionId: string; contract?: boolean };
  widgets?: ChatWidget[];
  // Ramka weryfikacji sn.pl (tylko bieżąca odpowiedź; nie jest zapisywana w wątku).
  sourceVerification?: import("../../api.js").SourceVerification;
  // The same text for a lawyer when developer mode is off (an error without its codes; not stored).
  plainContent?: string;
};

function persistedMessageId(id: string): string {
  if (/^message_[a-f0-9]{16,64}$/.test(id)) return id;
  const random = globalThis.crypto?.randomUUID?.().replaceAll("-", "") ??
    `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`
      .replace(/[^a-f0-9]/g, "")
      .padEnd(32, "0")
      .slice(0, 32);
  return `message_${random}`;
}

function fromStored(message: WorkspaceThreadMessage): CaseChatMessage {
  return {
    id: message.messageId,
    role: message.role,
    content: message.content,
    ...(message.meta ? { meta: message.meta } : {}),
    ...(message.documentCitations?.length
      ? { documentCitations: message.documentCitations }
      : {}),
    ...(message.restorations?.length
      ? { restorations: message.restorations }
      : {}),
    ...(message.generatedDocument
      ? { generatedDocument: message.generatedDocument }
      : {}),
    ...(message.widgets?.length ? { widgets: message.widgets } : {}),
    ...(message.evidence?.length ? { evidence: message.evidence } : {}),
    ...(message.auxiliarySources?.length ? { auxiliarySources: message.auxiliarySources } : {}),
    ...(message.mandatoryPath ? { mandatoryPath: message.mandatoryPath } : {}),
    ...(message.pipelineNext ? { pipelineNext: message.pipelineNext } : {}),
    ...(message.workflowSteps ? { workflowSteps: message.workflowSteps } : {}),
    ...(message.documentCoverage?.length ? { documentCoverage: message.documentCoverage } : {}),
    ...(message.documentRegister?.length ? { documentRegister: message.documentRegister } : {}),
    ...(message.documentAnalysis ? { documentAnalysis: true } : {}),
    ...(message.answerDocument ? { answerDocument: message.answerDocument } : {}),
    ...(message.corrections?.length ? { corrections: message.corrections } : {})
  };
}

function toStored(message: CaseChatMessage): WorkspaceThreadMessage {
  return {
    messageId: persistedMessageId(message.id),
    role: message.role,
    content: message.content,
    createdAt: new Date().toISOString(),
    ...(message.meta ? { meta: message.meta } : {}),
    ...(message.documentCitations?.length
      ? { documentCitations: message.documentCitations }
      : {}),
    ...(message.restorations?.length
      ? { restorations: message.restorations }
      : {}),
    ...(message.generatedDocument
      ? { generatedDocument: message.generatedDocument }
      : {}),
    ...(message.widgets?.length ? { widgets: message.widgets } : {}),
    ...(message.evidence?.length ? { evidence: message.evidence } : {}),
    ...(message.auxiliarySources?.length ? { auxiliarySources: message.auxiliarySources } : {}),
    ...(message.mandatoryPath ? { mandatoryPath: message.mandatoryPath } : {}),
    ...(message.pipelineNext ? { pipelineNext: message.pipelineNext } : {}),
    ...(message.workflowSteps ? { workflowSteps: message.workflowSteps } : {}),
    ...(message.documentCoverage?.length ? { documentCoverage: message.documentCoverage } : {}),
    ...(message.documentRegister?.length ? { documentRegister: message.documentRegister } : {}),
    ...(message.documentAnalysis ? { documentAnalysis: true } : {}),
    ...(message.answerDocument ? { answerDocument: message.answerDocument } : {}),
    ...(message.corrections?.length ? { corrections: message.corrections } : {})
  };
}

const NO_MESSAGES: CaseChatMessage[] = [];

export function useCaseThread(
  caseId: string,
  welcome: CaseChatMessage
): {
  messages: CaseChatMessage[];
  setMessages: Dispatch<SetStateAction<CaseChatMessage[]>>;
  // Replaces a stored message in place (e.g. a corrected restored name).
  updateMessage: (message: CaseChatMessage) => Promise<void>;
  loading: boolean;
  ready: boolean;
  loadError: string;
  retryLoad: () => void;
  isCurrentCase: () => boolean;
  loadedCaseId: string;
  error: string;
} {
  const [messages, setLocalMessages] = useState<CaseChatMessage[]>([welcome]);
  const [loadedCaseId, setLoadedCaseId] = useState("");
  const [error, setError] = useState("");
  const [failedLoad, setFailedLoad] = useState<{ caseId: string; message: string } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const caseRef = useRef(caseId);
  const messagesRef = useRef<CaseChatMessage[]>([welcome]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useLayoutEffect(() => {
    caseRef.current = caseId;
  }, [caseId]);

  useEffect(() => {
    let cancelled = false;
    setError("");
    setLoadedCaseId("");
    setFailedLoad(null);
    if (!caseId) {
      setLocalMessages([welcome]);
      messagesRef.current = [welcome];
      return;
    }
    void getCaseThread(caseId)
      .then((result) => {
        if (cancelled || caseRef.current !== caseId) return;
        if (result.caseId !== caseId) throw new Error("CASE_THREAD_SCOPE_MISMATCH");
        const loaded = result.messages.map(fromStored);
        const hydrated = loaded.length > 0 ? loaded : [welcome];
        messagesRef.current = hydrated;
        setLocalMessages(hydrated);
        setLoadedCaseId(caseId);
      })
      .catch((failure) => {
        if (!cancelled && caseRef.current === caseId) {
          setFailedLoad({ caseId, message: failure instanceof Error ? failure.message : String(failure) });
          messagesRef.current = [welcome];
          setLocalMessages([welcome]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, loadAttempt, welcome.id, welcome.content]);

  const isCurrentCase = useCallback(() => caseRef.current === caseId, [caseId]);
  const ready = !caseId || loadedCaseId === caseId;
  const loadError = !ready && failedLoad?.caseId === caseId ? failedLoad.message : "";
  const retryLoad = useCallback(() => {
    if (!loadError || !isCurrentCase()) return;
    setFailedLoad(null);
    setLoadAttempt((attempt) => attempt + 1);
  }, [isCurrentCase, loadError]);

  const setMessages: Dispatch<SetStateAction<CaseChatMessage[]>> = useCallback(
    (value) => {
      if (!isCurrentCase() || !ready) return;
      const previous = messagesRef.current;
      const next = typeof value === "function"
        ? value(previous)
        : value;
      messagesRef.current = next;
      setLocalMessages(next);

      if (!caseId || loadedCaseId !== caseId) return;
      const previousIds = new Set(previous.map((item) => item.id));
      const added = next.filter(
        (item) => !previousIds.has(item.id) && item.content.trim()
      );
      for (const item of added) {
        const stored = toStored(item);
        void appendCaseThreadMessage(caseId, stored)
          .catch((failure) => {
            if (isCurrentCase()) setError(failure instanceof Error ? failure.message : String(failure));
          });
      }
    },
    [caseId, isCurrentCase, loadedCaseId, ready]
  );

  const updateMessage = useCallback(
    async (message: CaseChatMessage) => {
      if (!isCurrentCase() || !ready) return;
      const next = messagesRef.current.map((item) =>
        item.id === message.id ? message : item
      );
      messagesRef.current = next;
      setLocalMessages(next);
      if (!caseId || loadedCaseId !== caseId || !/^message_[a-f0-9]{16,64}$/.test(message.id)) return;
      await appendCaseThreadMessage(caseId, toStored(message));
    },
    [caseId, isCurrentCase, loadedCaseId, ready]
  );

  return {
    messages: loadedCaseId === caseId ? messages : caseId ? NO_MESSAGES : [welcome],
    setMessages,
    updateMessage,
    loading: !ready && !loadError,
    ready,
    loadError,
    retryLoad,
    isCurrentCase,
    loadedCaseId,
    error: ready ? error : ""
  };
}
