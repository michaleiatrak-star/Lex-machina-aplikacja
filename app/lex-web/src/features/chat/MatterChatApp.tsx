import { CaseRename } from "../cases/CaseRename";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Panel } from "../../ui/layout/Panel";
import { SettingsWorkspace } from "../settings/SettingsWorkspace";
import { PageHeader } from "../../ui/layout/PageHeader";
import { WorkspaceGuide } from "../help/WorkspaceGuide";
import { guideSignal } from "../help/guide-catalog";
import { WorkspaceHelp } from "../help/WorkspaceHelp";
import { WorkspaceFrame, WorkspaceToolbar } from "../../app/WorkspaceFrame";
import { currentLocale, t, N_ } from "../../i18n";
import { LibraryDocumentsPanel } from "../library/LibraryDocumentsPanel";
import { FirmKnowledgePicker, type FirmKnowledgeSelection } from "../library/FirmKnowledgePicker.js";
import { LEX_MACHINA_BRAND_ICON } from "../../ui/primitives/brand-icon.js";
import { CaseCourtCard } from "../cases/CaseCourtCard.js";
import { WokandaRegisterPanel } from "../calendar/WokandaRegisterPanel.js";
import {
  AccountConnectProgress,
  type AccountConnectPhase
} from "../auth/AccountConnectProgress.js";
import { casesNewestFirst } from "../cases/case-calendar.js";
import type { JurisdictionSettings } from "../../api";
import { AppearanceSettings } from "../settings/AppearanceSettings";
import { CaseRecordsHeader } from "../cases/CaseRecordsHeader";
import { ChatFileDecisions } from "./ChatFileDecisions";
import { LegalGuideTutorial } from "./LegalGuideTutorial";
import { applyChatTextSize, readChatTextSize, readTheme, saveChatTextSize, saveTheme, type ChatTextSize, type Theme } from "../settings/text-size";
import { ReplyChoices } from "./ReplyChoices";
import {
  canWriteCase,
  caseScheduleKindLabel,
  caseScheduleStartLabel
} from "../cases/case-calendar.js";
import { CalendarPanel } from "../calendar/CalendarPanel.js";
import { McpSearchPanel } from "../library/McpSearchPanel.js";
import { InvoicesPanel } from "../invoices/InvoicesPanel.js";
import { InfoTip } from "../../ui/feedback/InfoTip.js";
import {
  CASE_FILE_REFRESH_MS,
  CASE_FILE_RETRY_DELAYS_MS,
  caseFileListView,
  caseFileStatusText,
  type CaseFileListLoad
} from "../cases/case-file-list.js";
import { downloadBlob } from "../../app/services/download-file.js";
import { ChatDocumentCard } from "./ChatDocumentCard.js";
import { ChatWidgetCard } from "./ChatWidgetCard.js";
import { CaseContactsCard } from "../cases/CaseContactsCard.js";
import { ProvisionPreview } from "../library/ProvisionPreview.js";
import { CaseLawPreview, attributedSentence, caseLawDocument, caseLawReferences, isCaseLawSource } from "../library/CaseLawPreview.js";
import { MandatoryPathDetails } from "./MandatoryPathDetails.js";
import { AnswerScopeField, loadScopeChoice, pleadingEstimate, saveScopeChoice, type ScopeChoice } from "./AnswerScopeField.js";
import { ComposerFoldButton, useComposerFold } from "./ComposerFold.js";
import { hasNewFile, ReadyFiles, readyFiles } from "./ReadyFiles.js";
import { latestPath, pagesSentLabel, PathStepRegister } from "./PathStepRegister.js";

import { PipelineChoices } from "./PipelineChoices";
import { WorkflowSteps, workflowSteps } from "./WorkflowSteps";
export { PipelineChoices, documentChoiceLabel, pipelineChoiceMessage, stepSummaryText } from "./PipelineChoices";
import { CaseMemoryCard } from "../cases/CaseMemoryCard.js";
import { CaseRecordCard } from "../cases/CaseRecordCard.js";
import { CompactSettingRow } from "../settings/CompactSettingRow";
import { CaseDocumentPreview } from "../documents/CaseDocumentPreview";
import { Button, Checkbox, SelectField, TextArea, TextInput, NativeInput } from "../../ui/primitives/controls";
import { appendChatSuggestion, CaseChatWelcome } from "./CaseChatWelcome";
import type { DraftEdit } from "./conversation-draft";
import { createDraftStore, DraftTextArea, useHasDraft, type DraftStore } from "./ConversationDraft";
import { CaseUsageNote } from "./CaseUsageNote";
import type { ParallelControl } from "./ParallelMatters";
import type { MatterStart } from "./parallel-matters";
import { readFilesPanelOpen, saveFilesPanelOpen } from "../settings/text-size.js";
import { CASE_FILE_CATEGORIES, caseFileCategory } from "../cases/case-file-categories.js";
import { caseFileListing, type CaseFileSort } from "../cases/case-file-listing.js";
import DesktopNavigation from "../../app/DesktopNavigation";
import { CaseListPage } from "../cases/CaseListPage";
import { ViewErrorBoundary } from "../../app/ViewErrorBoundary";
import { UsagePanel } from "../settings/UsagePanel";
import { CollapsibleCaseSection } from "../cases/CollapsibleCaseSection.js";
import { HomeDashboard, type HomeConversationDraft } from "../home/HomeDashboard.js";
import { loadModelEffort, saveModelEffort, type ModelEffort } from "../../model-effort";
import { DeadlineCalculatorCard } from "../../DeadlineCalculatorCard.js";
import {
  loadLastUsedModel,
  saveLastUsedModel,
  shouldAutoStartLocalModel, loadProviderChannels, saveProviderChannels } from "./last-used-model.js";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode
} from "react";
import { CaseCollaborationPanel } from "../cases/CaseCollaborationPanel.js";
import { DocumentCitationContent } from "../documents/DocumentCitationContent.js";
import type { SourceClaim } from "./SourceLinkedText.js";
import { documentFailure, privacyConfirmFailure } from "../documents/document-errors.js";
import { closePreview, type QueuedPreview } from "../documents/preview-queue.js";
import { DocumentPrivacyPanel } from "../privacy/DocumentPrivacyPanel.js";
import { PrivacyPreview, type PrivacyPreviewRequest } from "../privacy/PrivacyPreview.js";
import { CaseLawLibrarySection } from "../library/CaseLawLibrarySection";
import { FirmKnowledgePanel } from "../library/FirmKnowledgePanel.js";
import { FirmFilePicker } from "../documents/FirmFilePicker.js";
import { pickKey, type FilePick } from "../documents/file-pick-tree.js";
import { WorkspaceManager } from "../cases/WorkspaceManager.js";
import { ProcessPleadingWorkflowPanel } from "../documents/ProcessPleadingWorkflowPanel.js";
import {
  ApiError,
  getSkills,
  addCaseScheduleEvent,
  archiveCase,
  cancelExecution,
  clearClaudeOAuthToken,
  clearProviderApiKey,
  createCase,
  createDeanonymizationIntent,
  deleteCase,
  deleteCaseScheduleEvent,
  downloadGeneratedArtifact,
  downloadSensitiveArtifact,
  executeSession,
  checkDocumentFit,
  getFirmKnowledgeWorkspace,
  getSessionProgress,
  getAccountModels,
  finalizeDeanonymization,
  generateLegalDocument,
  getHealth,
  getLocalModels,
  getWebSearchSettings,
  getModels,
  getProviderAccountStatus,
  getProviderStatus,
  getRoutes,
  getJurisdiction,
  isDesktopShell,
  finalizeDocument as finalizeCaseDocument,
  getVisionOcrStatus,
  keepAllDirectives,
  listCaseArtifacts,
  type CaseArtifact,
  getPickedDocuments,
  listCaseFiles,
  savePickedDocuments,
  processStoredCaseFile,
  resolveCaseLaw,
  type ProcessingProgress,
  uploadCaseFile,
  listCaseSchedule,
  listCases,
  loginProviderAccount,
  logoutProviderAccount,
  setGoogleAccountClient,
  uninstallProviderAccountClient,
  startProviderAccountProvision,
  getProviderAccountProvision,
  provisionLocalModel,
  repairLocalModel,
  reauthorizeDeanonymization,
  previewDeanonymization,
  saveNameForm,
  renameCase,
  titleCaseFromQuestion,
  setClaudeOAuthToken,
  setProviderApiKey,
  startLocalModel,
  unarchiveCase,
  type AuthenticatedUser,
  type CaseListItem,
  type GeneratedDocumentResponse,
  type CaseScheduleEvent,
  type CaseScheduleKind,
  type DocumentAttachmentSelection,
  type DocumentDelivery,
  type DocumentFitResponse,
  type ExecutionStepsSnapshot,
  type EvidenceItem,
  type ModelDescriptor,
  type ProviderAccountSessionStatus,
  type GoogleAccountClient,
  type ProviderId,
  type SessionExecutionResponse,
  type DeanonymizationPreview,
  type StoredUploadResponse,
  type LegalDocumentFormat,
  type LocalModelsResponse,
  initializeContractAnalysisWorkflow,
  initializeProcessPleadingWorkflow,
  acceptProcessPleadingWorkflowStart,
  resetCaseWorkflow,
  getProcessPleadingWorkflow,
  type ContractAnalysisMode,
  reportUserActivity
} from "../../api.js";
import { conversationTitle, isDefaultCaseName } from "./conversation-title.js";
import { modelAvailable } from "./model-availability.js";
import { markWebSearchPromptShown, requestWebSearchSetup, shouldPromptWebSearch, webSearchPromptShown } from "../settings/web-search-setup-prompt.js";
import { declinesProcessStart, laneRecovery, workflowRecovery, type WorkflowRecovery } from "./workflow-recovery.js";
import { pickedIdsOf, restoredPicks } from "./picked-documents.js";
import { CoverageLine, RegisterLine, UnfinishedAnalysis, finishAnalysisMessage, unfinishedDocuments } from "../documents/document-coverage-view.js";
import { CorrectionsDetails } from "./answer-corrections-view.js";
import { CONTRACT_MODES, automaticContractMode, suggestedContractMode } from "./contract-mode.js";


import {
  DOCUMENT_FILE_ACCEPT,
  MAX_DOCUMENT_DROP_QUEUE,
  consumeDocumentDropFile,
  documentDropSummary,
  documentStepLabel,
  createDocumentDropQueueState,
  describeDocumentFile,
  enqueueDocumentDropFiles
} from "../documents/document-drop-queue.js";
import {
  createDocumentStagingState,
  setStagedDocumentMode,
  stageDocuments,
  skipStagedDocument,
  takeStagedDocuments,
  updateStagedDocument
} from "../documents/document-staging.js";
import {
  DOCUMENT_PROCESSING_MODES,
  directImageType,
  processingModesFor,
  processingModeKeepsClearText,
  processingModeOptions,
  type DocumentProcessingMode
} from "../documents/document-processing-mode.js";
import {
  AUTO_CASE_TYPE,
  DETERMINISTIC_ACTIONS,
  DETERMINISTIC_ACTION_META_PREFIX,
  buildSkillSelectionEnvelope,
  choosePrimaryRoute,
  deterministicActionFromMeta,
  deterministicActionMeta,
  labelForSkill,
  setAllowedDomainSkills,
  setCaseTypeExecutionSkills,
  skillsForDeterministicAction,
  workModeForAction,
  type ChatWorkMode,
  type DeterministicActionId,
  type PublicSkillDescriptor
} from "./chat-routing.js";
import {
  useCaseThread,
  type CaseChatMessage
} from "./case-thread.js";
import {
  LOCAL_CONVERSATION_CHARS,
  conversationBudgetChars,
  conversationForProvider
} from "./conversation-context.js";
import {
  accountModelChoices,
  accountModelIdForPrimarySource,
  canExecutePrimaryModel,
  firstStepsAccess,
  isAccountPrimarySource,
  modelsForPrimarySource,
  runtimeProviderForPrimarySource,
  shouldLoadPrimaryModelCatalog,
  type PrimaryModelSource,
  type AccountPrimaryModelSource,
  PROVIDER_GROUPS,
  preferredSourceForGroup,
  providerGroupOf,
  sourceForGroup,
  type ProviderGroup
} from "./primary-model-policy.js";
import type {
  WorkspaceDocumentCitation
} from "../../app/services/workspace-client.js";
import { RestorationReview } from "../privacy/RestorationReview.js";
import {
  DeanonymizationReview,
  applyAliasCorrection
} from "../privacy/DeanonymizationReview.js";
import {
  applyRestorationCorrection,
  shiftMarks,
  unresolvedPlaceholders,
  validMarks
} from "../privacy/restoration-review.js";
import "./chat.css";
import { SettingsNavigation } from "../settings/SettingsNavigation.js";
import "../../app/styles/workspace.css";
import "../../app/styles/application-workspace.css";
import "./case-conversation.css";
import "./matter-thread-view.css";
import { progressLabel, progressPercent, trackProgress } from "./processing-progress.js";
import { SnVerification } from "../library/SnVerification.js";
import { LawSourceVerification } from "../library/LawSourceVerification.js";
import { AUTO_ADVANCE_MAX_STEPS, autoAdvanceDecision, closedStepsKey, autoAdvanceNote, pleadingDecision, PLEADING_APPROVE_MESSAGE, storedPleadingDecision, storedPleadingNote, workflowProgress, type PleadingDecision } from "./workflow-auto-advance.js";
import { actionMetaMessage, switchAction, switchMessage, switchTitle, type SkillSwitchOffer } from "./skill-switch-offer.js";
import {
  DeveloperModeContext,
  loadDeveloperMode,
  plainErrorMessage,
  plainMeta,
  saveDeveloperMode,
  visibleContent,
  limitRenewal
} from "../settings/developer-mode.js";
import { LiveElapsed, LiveTurnDetails, createLiveTurnStore, followRuntime } from "./LiveTurn.js";
import { PleadingDecisionBar } from "../../PleadingDecisionBar.js";

const caseDestinations = [
  ["documents", N_("Dokumenty")],
  ["people", N_("Kontakty i terminy")],
  ["court", N_("Sąd i sygnatura")],
  ["record", N_("Ustalenia sprawy")],
  ["memory", N_("Pamięć sprawy")],
  ["manage", N_("Ustawienia sprawy")]
] as const;
type CaseSection = (typeof caseDestinations)[number][0];

type TabId =
  | "help"
  | "home"
  | "cases"
  | "calendar"
  | "chat"
  | "case"
  | "firm"
  | "search"
  | "invoices"
  | "settings";

export type SettingsSection =
  | "models"
  | "assistant-connection"
  | "users"
  | "case-access"
  | "groups"
  | "security"
  | "mcp"
  | "invoices"
  | "skills"
  | "maintenance"
  | "server"
  | "account"
  | "display"
  | "usage"
  | "courts";

export type SettingsRequest = {
  section: SettingsSection;
  nonce: number;
};

type SettingsPanels = {
  localAi?: ReactNode;
  integrations?: ReactNode;
  users?: ReactNode;
  caseAccess?: (onRenamed: (item: CaseListItem) => void) => ReactNode;
  groups?: ReactNode;
  security?: ReactNode;
  mcp?: ReactNode;
  invoices?: ReactNode;
  maintenance?: ReactNode;
  server?: ReactNode;
  account?: ReactNode;
};

export type ExtendedExecution = SessionExecutionResponse & {
  documentCitations?: WorkspaceDocumentCitation[];
  loadedSkills?: string[];
  executionSkills?: string[];
  domainSkills?: string[];
};

type ExecutionDiagnostic = {
  friendly: string;
  code: string;
  status?: number;
  reason?: string;
  description?: string;
  stage?: string;
  trace?: ApiError["trace"];
};

const WELCOME: CaseChatMessage = {
  id: "welcome",
  role: "system",
  content:
    t("Ten wątek jest przypisany do jednej sprawy. Opisz zadanie, a Lex Machina dobierze potrzebne dziedziny prawa i współpracujące skille wykonawcze.")
};

const WELCOME_INDIVIDUAL: CaseChatMessage = {
  id: "welcome",
  role: "system",
  content:
    t("Opisz swoją sprawę albo zadaj pytanie prawne. Możesz dołączyć pismo lub zdjęcie dokumentu. Rozmowa dostanie nazwę od Twojego pierwszego pytania.")
};

const PROVIDERS: Array<{
  id: ProviderId;
  label: string;
  apiKeyUrl: string;
  accountClientLabel: string;
}> = [
  {
    id: "openai",
    label: "OpenAI",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    accountClientLabel: t("Codex CLI")
  },
  {
    id: "anthropic",
    label: "Anthropic / Claude",
    apiKeyUrl: "https://platform.claude.com/settings/keys",
    accountClientLabel: t("Claude Code")
  },
  {
    id: "xai",
    label: "xAI / Grok",
    apiKeyUrl: "https://console.x.ai/",
    accountClientLabel: t("Grok Build")
  },
  {
    id: "google",
    label: "Google / Gemini",
    apiKeyUrl: "https://aistudio.google.com/apikey",
    accountClientLabel: t("Antigravity CLI albo Gemini CLI")
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    apiKeyUrl: "https://platform.deepseek.com/api_keys",
    accountClientLabel: t("brak klienta konta")
  }
];

// Runtime error codes from provisioning the pinned account client.
export function provisionFailureText(error: string): string {
  if (error.startsWith("ACCOUNT_SESSION_CLI_PROVISIONER_NOT_AVAILABLE")) {
    return t("Nie można pobrać klienta: brak npm w pakiecie aplikacji. Przełącz źródło na API albo zgłoś błąd.");
  }
  if (error.startsWith("ACCOUNT_SESSION_COMMAND_TIMEOUT")) {
    return t("Pobieranie klienta przekroczyło 10 minut (wolne łącze lub serwer npm). Spróbuj ponownie.");
  }
  if (error.startsWith("ACCOUNT_SESSION_CLI_PROVISION_FAILED")) {
    // ACCOUNT_SESSION_CLI_PROVISION_FAILED:<provider>:<exit code>:<npm error lines>
    const detail = error.split(":").slice(3).join(":").trim();
    const cause = /ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|proxy|certificate|CERT_/i.test(detail)
      ? t("brak połączenia z serwerem npm (sieć, proxy lub certyfikat)")
      : /not recognized|is not recognized|ENOENT/i.test(detail)
        ? "brak wymaganego programu podczas instalacji"
        : /EPERM|EACCES|EBUSY/i.test(detail)
          ? t("brak dostępu do plików (program antywirusowy lub otwarty plik)")
          : t("błąd instalacji npm");
    return t("Pobieranie klienta nie powiodło się: {cause}.{value}", { cause: cause, value: detail ? ` Szczegóły: ${detail}` : "" });
  }
  return t("Nie udało się przygotować klienta: {value}.", { value: error || t("nieznany błąd") });
}

// Kolejność w selektorze: modele główne (konto/API) u góry, lokalna AI na dole.
const PRIMARY_MODEL_SOURCES: Array<{
  id: PrimaryModelSource;
  label: string;
}> = [
  {
    id: "openai-account",
    label: "ChatGPT · konto"
  },
  {
    id: "openai",
    label: "OpenAI · API"
  },
  {
    id: "anthropic-account",
    label: "Claude · konto / OAuth"
  },
  {
    id: "anthropic",
    label: "Anthropic · API"
  },
  {
    id: "xai-account",
    label: "Grok · konto"
  },
  {
    id: "xai",
    label: "xAI · API"
  },
  {
    id: "google-account",
    // Konto prywatne przez Antigravity CLI (także bezpłatne), Code Assist i firmowe przez Gemini CLI.
    label: N_("Gemini · konto Google")
  },
  {
    id: "google",
    label: "Google Gemini · API"
  },
  {
    id: "local",
    label: t("Lokalne")
  }
];

const ACCOUNT_MODEL_LABELS: Record<
  ProviderId,
  string
> = {
  openai:
    "ChatGPT / Codex · model konta",
  anthropic:
    "Claude Code · model konta",
  xai:
    "Grok · model konta",
  google:
    "Konto Google · model konta",
  deepseek:
    "DeepSeek · tylko klucz API"
};

// The case summary button's message (the server adds the template and keeps the answer).
// Kept in Polish: the runtime recognises the request by this prefix (case-overview.ts).
const CASE_OVERVIEW_REQUEST =
  ("Utwórz podsumowanie sprawy (metryka, dokumenty, podmioty, oś czasu, finanse, fakty kluczowe, czynniki krytyczne, spory i braki, synteza) na podstawie dokumentów sprawy.");

const MANDATORY_SKILLS = ["prawny-router-v3", "shared"] as const;
const SWITCHER_CASES = 8;
// Drag data of a case document moved from the files panel to the message box.
const CASE_DOCUMENT_DRAG = "application/x-lex-case-document";
// Work kinds kept together by their area, the areas in the order they first appear.
function groupedByFirstAppearance<T extends { group: string }>(items: readonly T[]): T[] {
  const order = [...new Set(items.map((item) => item.group))];
  return [...items].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
}

// How long "Konto połączone." stays after the account connects.
const ACCOUNT_CONNECTED_NOTICE_MS = 4000;
const KNOWN_EXECUTION_SKILLS = new Set([
  "analiza-sadowa-v6",
  "analizator-dowodow-v3",
  "analizator-przepisow-v2",
  "analizator-umow-v1",
  "chronologia-sprawy-v1",
  "orzeczenia-sadowe-v2",
  "pisma-procesowe-v3",
  "pisma-proste-v2",
  "przesluchanie-swiadkow-v2-min90",
  "przewodnik-prawny-v2",
  "raport-klienta-v1",
  "raport-sytuacyjny-v2"
]);

const FALLBACK_EXECUTION_SKILLS: PublicSkillDescriptor[] = [
  {
    name: "analiza-sadowa-v6",
    category: "execution",
    description: N_("Analiza sądowa i procesowa akt sprawy.")
  },
  {
    name: "analizator-dowodow-v3",
    category: "execution",
    description: N_("Analiza materiału dowodowego, luk i ryzyk.")
  },
  {
    name: "analizator-przepisow-v2",
    category: "execution",
    description: N_("Analiza i zestawienie przepisów istotnych dla sprawy.")
  },
  {
    name: "analizator-umow-v1",
    category: "execution",
    description: N_("Analiza postanowień umowy, obowiązków i ryzyk.")
  },
  {
    name: "chronologia-sprawy-v1",
    category: "execution",
    description: N_("Chronologia zdarzeń, terminów i zależności czasowych.")
  },
  {
    name: "orzeczenia-sadowe-v2",
    category: "execution",
    description: N_("Praca z orzecznictwem i tezami judykatury.")
  },
  {
    name: "pisma-procesowe-v3",
    category: "execution",
    description: N_("Przygotowanie pisma procesowego etapami, z punktami kontrolnymi.")
  },
  {
    name: "pisma-proste-v2",
    category: "execution",
    description: N_("Przygotowanie prostego pisma prawnego lub procesowego.")
  },
  {
    name: "przesluchanie-swiadkow-v2-min90",
    category: "execution",
    description: N_("Plan przesłuchania świadków i zestaw pytań.")
  },
  {
    name: "przewodnik-prawny-v2",
    category: "execution",
    description: N_("Przewodnik po dalszych krokach i ścieżkach działania.")
  },
  {
    name: "raport-klienta-v1",
    category: "execution",
    description: N_("Raport dla klienta.")
  },
  {
    name: "raport-sytuacyjny-v2",
    category: "execution",
    description: N_("Raport sytuacyjny sprawy, ryzyk i kolejnych działań.")
  }
];

function mergeSkillCatalog(
  ...catalogs: readonly PublicSkillDescriptor[][]
): PublicSkillDescriptor[] {
  const byName = new Map<string, PublicSkillDescriptor>();
  for (const catalog of catalogs) {
    for (const skill of catalog) {
      const existing = byName.get(skill.name);
      byName.set(
        skill.name,
        existing
          ? {
              ...existing,
              ...skill,
              category:
                skill.category ??
                existing.category
            }
          : skill
      );
    }
  }
  return [...byName.values()];
}

function messageId(): string {
  const random = globalThis.crypto?.randomUUID?.().replaceAll("-", "") ??
    `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`
      .replace(/[^a-f0-9]/g, "")
      .padEnd(32, "0")
      .slice(0, 32);
  return `message_${random}`;
}

type DirectDocumentRequest = {
  format: "docx" | "odt";
  documentType:
    | "pleading"
    | "contract"
    | "opinion"
    | "letter"
    | "report"
    | "other";
};

// Letter skills end with a file on their own, without being asked:
// - a simple letter (mechanical workflow or chosen by the router in AUTO): a draft
//   after each cycle, the finished document when every gate passed;
// - a process pleading: a draft (marked PROJEKT – NIE SKŁADAĆ) when W2 wrote the
//   draft, and the finished document at FINAL.
// Other workflows produce no file on their own.
/**
 * An answer that is itself a letter: a place-and-date line or an addressee, and a closing
 * (a signature, "Z poważaniem") or fields to fill in. Questions alone are no letter.
 */
export function looksLikeLetter(answer: string): boolean {
  // The chat's Markdown ("**[Miejscowość], [data]**", "### Odpowiedź", "_[podpis]_") is not
  // the letter's text: without it the date line and the signature were not seen.
  const body = (answer.split(/⚖️|\bWażna informacja:/u)[0] ?? "")
    .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?)/gmu, "")
    .replace(/(\*\*|__)(.+?)\1/gu, "$2")
    .replace(/(?<![\p{L}\p{N}*_])[*_](?![\s*_])([^*_\n]+?)(?<![\s*_])[*_](?![\p{L}\p{N}*_])/gu, "$1");
  const heading = /(?:^|\n)\s*(?:\[[^\]\n]{1,40}\]|\p{Lu}[\p{L}-]+(?:\s+\p{Lu}[\p{L}-]+)?)\s*,\s*(?:dnia\s+)?(?:\[[^\]\n]{1,20}\]|\d{1,2}[.\s])/u.test(body) ||
    /(?:^|\n)\s*(?:Adresat|Do|Odbiorca)\s*:/u.test(body);
  const closing = /\[podpis\]|(?:^|\n)\s*(?:Z\s+poważaniem|Z\s+wyrazami\s+szacunku)\b|(?:^|\n)\s*\.{5,}\s*(?:\n|$)|⬛|\[UZUPEŁNIJ/iu.test(body);
  return heading && closing && body.replace(/\s+/gu, " ").length > 400;
}

export function letterDocumentPlan(
  result: Pick<
    ExtendedExecution,
    "status" | "answer" | "workflow" | "processWorkflow" | "finalization" | "gateI" | "verification" | "taskSkill" | "waitingForUser" | "skillSwitch" | "taskMode" | "contractWorkflow" | "longDocument" | "answerDocument" | "processAuto"
  >
): { documentType: "letter" | "pleading" | "contract"; stage: "DRAFT" | "FINAL"; source?: "REDACTION" | "ANSWER"; answerSessionId?: string; longDocumentId?: string } | null {
  if (result.status !== "DRAFT_PRESENTABLE" || !result.answer) return null;
  // W3's last step (CP-PEER) wrote a version and the pleading stays a draft (PEER-STOP, the
  // reviewer's questions, INFORMACJA WARUNKOWA "a) akceptuję jako DRAFT"): that version is the
  // draft's file, even though the answer asks. Before, no file followed CP-PEER at all.
  if (
    result.processWorkflow?.draftWritten?.checkpoint === "CP-PEER" &&
    result.processWorkflow.stage === "W3" &&
    result.processWorkflow.documentStatus !== "FINAL"
  ) {
    return { documentType: "pleading", stage: "DRAFT" };
  }
  // Questions to the user or an offer to switch the letter skill: no letter yet.
  if (result.waitingForUser || result.skillSwitch) return null;
  // A long letter in parts: no file of one part; one file of all the parts once each passed.
  // A contract's file waits for its pipeline (AU-HYBRID, AU-STRIP): "Generuj dokument".
  if (result.longDocument) {
    if (!result.longDocument.complete || !result.longDocument.id || result.taskSkill === "analizator-umow-v1") return null;
    return {
      documentType: longDocumentType(result.taskSkill),
      stage: result.finalization === "PASS" && result.gateI?.result !== "BLOCKED" && result.verification.unverified === 0 ? "FINAL" : "DRAFT",
      longDocumentId: result.longDocument.id
    };
  }
  // analizator-umow-v1: the contract drafted or corrected in its pipeline becomes a file in the
  // turn that closed AU-STRIP (after AU-HYBRID); the server checks the same state.
  const contract = result.contractWorkflow;
  // The answer holds the contract itself (its last step's clean text, or a small one written in one answer): its file is
  // made from that text, with no model turn that writes the whole contract once more (0.45 USD for the routing alone).
  const contractFile = result.answerDocument?.letter || result.answerDocument?.contract ? { source: "ANSWER" as const, answerSessionId: result.answerDocument.sessionId } : {};
  if (
    contract && contract.mode && contract.mode !== "ANALYSIS" && contract.closedCheckpoints?.includes("AU-HYBRID") &&
    (contract.closedCheckpoints.at(-1) === "AU-STRIP" || (contract.nextCheckpoint === null && result.answerDocument?.contract && !result.answerDocument.contractEdits))
  ) {
    return { documentType: "contract", stage: "FINAL", ...contractFile };
  }
  // The contract's last reading changed its text: the file is made again, with the changes in it.
  if (contract && result.answerDocument?.contractEdits) {
    return { documentType: "contract", stage: "FINAL", source: "ANSWER", answerSessionId: result.answerDocument.sessionId };
  }
  // MOD-REDAKCJA: the corrected pleading as a file ("jako artefakt/plik"); a draft while
  // fields are missing (⬛) or suggestions wait for a decision.
  if (result.taskMode === "REDACTION") {
    const ready =
      result.finalization === "PASS" &&
      result.gateI?.result !== "BLOCKED" &&
      result.verification.unverified === 0 &&
      !/⬛|WYMAGA DECYZJI/u.test(result.answer);
    return { documentType: "pleading", stage: ready ? "FINAL" : "DRAFT", source: "REDACTION" };
  }
  if (result.processWorkflow || result.workflow?.id === "PROCESS_PLEADING_V1") {
    // STOP 3 (W3 closed): the final file. STOP 2 (W2 closed, the turn ended at the stage
    // boundary): the draft's file, whichever W2 step wrote the last version (in AUTO a later
    // step of the same turn used to hide CP-ATAK, so no file was made).
    if (result.processWorkflow?.documentStatus === "FINAL") return { documentType: "pleading", stage: "FINAL" };
    const workflow = result.processWorkflow;
    const w2Closed =
      workflow?.checkpoints?.["CP-ATAK"] === "CLOSED" &&
      workflow.stage === "W3" &&
      workflow.checkpoints["CP-QUALITY"] !== "CLOSED";
    return workflow?.draftWritten?.checkpoint === "CP-ATAK" || (w2Closed && (result.processAuto?.stopped === "STAGE_STOP" || Boolean(workflow?.draftWritten)))
      ? { documentType: "pleading", stage: "DRAFT" }
      : null;
  }
  if (result.workflow?.id === "SIMPLE_LETTER_V1" || result.taskSkill === "pisma-proste-v2") {
    // The server kept the answer as a letter (its title, body and signer read): the file is
    // made from that text mechanically, with no model turn writing it again.
    if (result.answerDocument) {
      const ready = result.verification.unverified === 0 && result.gateI?.result !== "BLOCKED" && !/⬛|\[UZUPEŁNIJ/u.test(result.answer);
      return { documentType: "letter", stage: ready ? "FINAL" : "DRAFT", source: "ANSWER", answerSessionId: result.answerDocument.sessionId };
    }
    // Questions about missing data are no letter yet: no file from them.
    if (!looksLikeLetter(result.answer)) return null;
    return {
      documentType: "letter",
      stage:
        result.finalization === "PASS" &&
        result.gateI?.result !== "BLOCKED" &&
        result.verification.unverified === 0
          ? "FINAL"
          : "DRAFT"
    };
  }
  return null;
}

/** The document type of a long letter's file, by the skill that wrote it. */
export function longDocumentType(skill: string | undefined): "letter" | "pleading" | "contract" {
  return skill === "pisma-procesowe-v3" ? "pleading" : skill === "analizator-umow-v1" ? "contract" : "letter";
}

/** AUTO chose the process pleading skill, but its pipeline (and its file) has not started. */
export function pleadingPipelineNeeded(
  result: Pick<ExtendedExecution, "status" | "taskSkill" | "processWorkflow" | "taskMode">
): boolean {
  // A corrected pleading (Test A, MOD-REDAKCJA) needs no W1–W3 pipeline.
  return result.status === "DRAFT_PRESENTABLE" && result.taskSkill === "pisma-procesowe-v3" && !result.processWorkflow && result.taskMode !== "REDACTION";
}

// Word boundaries for Polish text: JavaScript's \b sees only ASCII letters, so
// "umowę" or "dokumentu" never matched a \b-delimited pattern.
// Patterns and message are compared without Polish letters: a message typed as
// "sporzadz zgloszenie" is the same request as "sporządź zgłoszenie".
function withoutPolishLetters(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/gu, "l").replace(/Ł/gu, "L");
}

function polishWords(alternatives: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\d])(?:${withoutPolishLetters(alternatives)})(?![\\p{L}\\d])`, "u");
}

// A contract asked to be written ("napisz umowę") is a document request too: the server sends
// it back to the contract workflow (WORKFLOW_PIPELINE_REQUIRED), which makes its file.
const DOCUMENT_NOUN = polishWords(
  "umow[aeyę]|umową|umowie|umowami|umowach|umowom|umów|aneks\\p{L}*|pism\\p{L}*|piśmie|dokument\\p{L}*|dokumencie|plik\\p{L}*|wezwani\\p{L}*|pozew|pozw\\p{L}*|wnios\\p{L}*|apelacj\\p{L}*|sprzeciw\\p{L}*|zażaleni\\p{L}*|opini\\p{L}*|raport\\p{L}*|oświadczeni\\p{L}*|reklamacj\\p{L}*|pełnomocnictw\\p{L}*|wz[oó]r\\p{L}*|" +
    // Other letters and acts one writes: "zawiadomienie o przestępstwie", "skarga do WSA",
    // "odwołanie od decyzji", "petycja", "zgłoszenie", "wypowiedzenie", "procedura", "regulamin".
    "zawiadomieni\\p{L}*|skarg\\p{L}*|odwołani\\p{L}*|protest\\p{L}*|petycj\\p{L}*|zgłoszeni\\p{L}*|wypowiedzeni\\p{L}*|upoważnieni\\p{L}*|procedur\\p{L}*|polityk\\p{L}*|regulamin\\p{L}*|uchwał\\p{L}*|kwestionariusz\\p{L}*|ankiet\\p{L}*|korekt\\p{L}*|żądani\\p{L}*|zarzut\\p{L}*|wyjaśnieni\\p{L}*|powiadomieni\\p{L}*|czynn\\p{L}*\\s+żal\\p{L}*"
);
const GENERATION_VERB = polishWords(
  "wygeneruj|przygotuj|stwórz|utwórz|sporządź|napisz|daj|opracuj|zapisz|wyeksportuj|eksportuj|zrób|przerób|zamień|przekształć"
);
// "Proszę o odwołanie, docx", "Potrzebuję pozwu o zapłatę, w docx" (test 500: went to the chat
// as a question): asking for a letter in a named file format is asking to write it. Without
// the format "proszę o wyjaśnienie" stays a question.
const REQUEST_VERB = polishWords("proszę\\s+o|poproszę|potrzebuję|potrzebny\\s+mi|potrzebna\\s+mi|potrzebne\\s+mi");
// "Proszę o napisanie umowy", "poproszę o sporządzenie wezwania", "proszę o dokument", "proszę o
// pismo do ZUS": asking for the writing of a named document, or for the document itself, is
// a request to write it, with or without a file format.
const REQUESTED_WRITING = new RegExp(
  withoutPolishLetters(
    // "Potrzebuję do pisma", "potrzebne na rozprawę": a preposition before the document names
    // what the answer is for, not the document asked for (live C08-004).
    /(?<![\p{L}])(?:proszę|poproszę|potrzebuję)(?:\s+(?!(?:do|na|dla|w|we|przy|pod|z|ze)\s)\p{L}+)?\s+(?:o\s+)?(?:(?:napisanie|sporządzenie|przygotowanie|wygenerowanie|opracowanie|zredagowanie|stworzenie|utworzenie)(?![\p{L}])|umow(?:a|y|e|ie|ami|ach|om)(?![\p{L}])|(?:pism|dokument|aneks|wezwani|wnios|apelacj|sprzeciw|odwołani|zażaleni|wypowiedzeni|reklamacj|pełnomocnictw|oświadczeni|skarg|zawiadomieni|regulamin|wzor|wzór)\p{L}*|(?:umów|pozew|pozwu|pozwem)(?![\p{L}]))/u.source
  ),
  "u"
);
// A file named as the result: "do pobrania", "w postaci dokumentu", "jako plik".
const FILE_RESULT = new RegExp(
  withoutPolishLetters(
    /(?<![\p{L}])(?:do\s+(?:pobrania|ściągnięcia|zapisania|wydruku)|(?:w\s+(?:postaci|formie|formacie)|jako)\s+(?:pliku|plik|dokumentu|dokument)(?![\p{L}]))/u.source
  ),
  "u"
);
// Reading a document is not writing one: analysis or verification of a file
// goes to the chat unless a file is named as the result.
const READING_INTENT = polishWords(
  "przeanalizuj|analiz\\p{L}*|zweryfikuj|weryfik\\p{L}*|sprawdź|sprawdz|oceń|ocen\\p{L}*|porównaj|wskaż|zinterpretuj|wyjaśnij|streść|podsumuj|przejrzyj|co\\s+(?:jest|zawiera|wynika)"
);
// "procedura weryfikacji kontrahentów", "polityka oceny ryzyka": the reading word
// names what the document governs, it is not a request to read something.
const GOVERNED_ACTIVITY = new RegExp(
  `(?<![\\p{L}\\d])(${withoutPolishLetters("procedur\\p{L}*|polityk\\p{L}*|regulamin\\p{L}*|instrukcj\\p{L}*")})\\s+\\p{L}+`,
  "gu"
);

// "Popraw", "przebuduj", "dodaj akapit", "przygotuj poprawioną wersję", "napisz dodatkową klauzulę do…"
// (compared without Polish letters). The runtime's document-edit.ts names the skill.
const EDIT_REQUEST =
  /(?<![\p{L}])(?:popraw(?!n)|skoryguj|zmien|przebuduj|przeredaguj|zredaguj|przerob|przepisz|przeformul|dodaj|dopisz|doloz|wstaw|uzupelnij|usun|skresl|wykresl|skroc|rozbuduj|rozwin|rozszerz|zaktualizuj|dostosuj|napraw|uprosc|zlagodz|zaostrz|doprecyzuj|zastap)\p{L}*|(?<![\p{L}])(?:zrob|przygotuj|napisz|zaproponuj|wprowadz|nanies|prosze\s+o|poprosze\s+o|potrzebuje)\s+(?:(?:mi|nam)\s+)?(?:\p{L}+\s+)?(?:korekt|redakcj|przebudow|poprawk|popraw(?:ion|en)\p{L}*\s+wersj|akapit|fragment|ustep|paragraf|punkt|klauzul)/u;
const FORMAT_CHANGE = /(?<![\p{L}])(?:przerob|zamien|przeksztalc)\p{L}*\s+(?:\p{L}+\s+){0,3}(?:na|w|do)\s+(?:dokument|plik|docx?|odt|pdf|word)/u;

export function editsDocument(input: string): boolean {
  const text = withoutPolishLetters(input.toLocaleLowerCase("pl"));
  return EDIT_REQUEST.test(text) && !FORMAT_CHANGE.test(text);
}

/**
 * A request for the file of the letter just written ("ok daj mi pismo", "wygeneruj to w docx"),
 * not for a new letter: short, or pointing back at it, with no new subject of its own.
 */
export function refersToLastAnswer(input: string): boolean {
  const words = withoutPolishLetters(input.toLocaleLowerCase("pl")).match(/\p{L}+/gu) ?? [];
  if (words.some((word) => /^(?:nowe|nowy|inne|inny|kolejne|drugie)$/u.test(word))) return false;
  const pointer = (word: string): boolean => /^(?:to|tego|ten|te|tym|powyzsz\p{L}*|ostatni\p{L}*|gotow\p{L}*|przygotowan\p{L}*|wyzej)$/u.test(word);
  const own = words.filter((word) => !GENERIC_FILE_WORDS.has(word) && !pointer(word));
  // "Napisz pozew o zapłatę … i przygotuj gotowy plik Word": a letter to be written; "gotowy" says how it is to be handed
  // over (stand-in run 2026-12-25: the analysis of the contract came back as the finished letter).
  const write = words.findIndex((word) => /^(?:napisz|sporzadz|opracuj|zredaguj|uloz)(?:cie)?$/u.test(word));
  if (write >= 0 && words.slice(write + 1, write + 4).some((word) => own.includes(word))) return false;
  if (words.some((word) => pointer(word) && !/^(?:gotow|przygotowan)/u.test(word))) return true;
  if (words.some(pointer) && own.length <= 3) return true;
  return words.length > 0 && words.every((word) => GENERIC_FILE_WORDS.has(word));
}

// Words of a bare request for a file, naming nothing new ("ok daj mi pismo w docx").
const GENERIC_FILE_WORDS = new Set([
  "ok", "okej", "dobrze", "tak", "prosze", "teraz", "juz", "a", "i", "mi", "mnie", "nam", "w", "we", "jako", "z", "do", "pobrania",
  "daj", "dawaj", "wygeneruj", "generuj", "przygotuj", "zrob", "stworz", "utworz", "zapisz", "pobierz", "wyeksportuj", "eksportuj",
  "pismo", "pisma", "plik", "pliku", "dokument", "dokumentu", "docx", "doc", "word", "wordzie", "worda", "formie", "formacie", "wersji", "wersje",
  // "wygeneruj odpowiedź w postaci dokumentu docx", "analizę jako plik": the answer itself.
  "odpowiedz", "odpowiedzi", "postaci", "analiza", "analize", "analizy", "opinia", "opinie", "opinii", "raport", "jej", "ja"
]);

export type DirectImageItem = { id: string; name: string; mediaType: "image/png" | "image/jpeg"; data: string };
export const MAX_DIRECT_IMAGES = 4;
export const MAX_DIRECT_IMAGE_BYTES = 5 * 1024 * 1024;

export { directImageType };

function readDirectImage(file: File): Promise<DirectImageItem> {
  const mediaType = directImageType(file);
  return new Promise((resolve, reject) => {
    if (!mediaType) {
      reject(new Error("NOT_AN_IMAGE"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("READ_FAILED"));
    reader.onload = () => {
      const data = String(reader.result ?? "").replace(/^data:[^,]*,/u, "");
      resolve({ id: `${file.name}-${file.size}-${file.lastModified}`, name: file.name, mediaType, data });
    };
    reader.readAsDataURL(file);
  });
}

/** The composer's images after a message carried `sent`: the ones added meanwhile stay. */
export function withoutSentImages<T extends { id: string }>(current: T[], sent: T[]): T[] {
  const ids = new Set(sent.map((image) => image.id));
  return current.filter((image) => !ids.has(image.id));
}

/**
 * Why a file added in the chat holds the message back, by its own state (live C11-012: one
 * sentence naming three possible causes left the user guessing which one it was).
 */
export function pendingFileMessage(
  name: string | undefined,
  status: "PROCESSING" | "PENDING" | "SAVING" | "FAILED",
  error?: string
): string {
  const file = name ? `Plik ${name}` : t("Dodany plik");
  if (status === "FAILED") {
    return t("{file} nie został odczytany{value}. Kliknij „Pomiń ten plik” albo dodaj go ponownie, a potem wyślij wiadomość.", { file: file, value: error ? `: ${error}` : "" });
  }
  if (status === "PROCESSING" || status === "SAVING") {
    return t("{file} jest jeszcze przetwarzany. Poczekaj na koniec albo kliknij „Pomiń ten plik”, a potem wyślij wiadomość.", { file: file });
  }
  return t("{file} czeka na Twoją decyzję (przetworzenie albo zapis bez przetwarzania). Wybierz ją albo kliknij „Pomiń ten plik”, a potem wyślij wiadomość.", { file: file });
}

/** Files added to the chat that still wait for the anonymisation choice: a message sent now would go without them. */
export function undecidedFilesMessage(names: readonly string[]): string {
  return `${t("Dodane pliki: zdecyduj o anonimizacji")}: ${names.join(", ")}. ${t("Odczyt (OCR tylko dla skanów) trwa w tle; plik trafi do rozmowy po Twoim wyborze.")}`;
}

/** What the files added in the chat hold a message back for right now; "" when nothing does. */
export function heldMessageReason(
  dropped: ReadonlyArray<{ name: string }>,
  staged: ReadonlyArray<{ file?: { name: string }; status?: "PROCESSING" | "PENDING" | "SAVING" | "FAILED"; error?: string }>,
  undecided: readonly string[]
): string {
  if (dropped.length > 0) return pendingFileMessage(dropped[0]?.name, "PROCESSING");
  if (staged.length > 0) return pendingFileMessage(staged[0]?.file?.name, staged[0]?.status ?? "PENDING", staged[0]?.error);
  return undecided.length > 0 ? undecidedFilesMessage(undecided) : "";
}

export function directDocumentRequest(
  input: string
): DirectDocumentRequest | null {
  const normalized =
    withoutPolishLetters(
      input
        .normalize("NFKC")
        .toLocaleLowerCase("pl")
    );

  const explicitFormat =
    polishWords("odt").test(normalized)
      ? "odt" as const
      // "plik doc", "w Wordzie", "worda": the same .docx request.
      : polishWords("docx?|word(?:a|zie|owy|owym|ze)?").test(normalized)
        ? "docx" as const
        : null;

  const fileResult = FILE_RESULT.test(normalized);
  const drafting =
    DOCUMENT_NOUN.test(normalized) &&
    (GENERATION_VERB.test(normalized) || REQUESTED_WRITING.test(normalized) || ((explicitFormat !== null || fileResult) && REQUEST_VERB.test(normalized))) &&
    !READING_INTENT.test(normalized.replace(GOVERNED_ACTIVITY, "$1"));

  if (!explicitFormat && !fileResult && !drafting) {
    return null;
  }
  // "Jak zrobić tabelkę w Wordzie?" names the format but asks how to do something.
  if (explicitFormat && !fileResult && !drafting && !GENERATION_VERB.test(normalized)) {
    return null;
  }
  // "Sprawdź, co jest w pliku" names a file but asks to read it.
  if (!explicitFormat && !drafting && !GENERATION_VERB.test(normalized) && READING_INTENT.test(normalized)) {
    return null;
  }

  const documentType =
    polishWords("pozew|pozw\\p{L}*|apelacj\\p{L}*|sprzeciw\\p{L}*|zażaleni\\p{L}*|pism\\p{L}*\\s+procesow\\p{L}*|odpowied\\p{L}*\\s+na\\s+pozew|skarg\\p{L}*\\s+kasacyjn\\p{L}*")
      .test(normalized)
      ? "pleading" as const
      // A letter about a contract ("wypowiedzenie umowy najmu", "odstąpienie od umowy") is a letter.
      : /(?<!\p{L})(?:(wypowiedzeni|odstapieni|wezwani|reklamacj|oswiadczeni|pelnomocnictw)|umow|aneks|porozumieni)\p{L}*/u.exec(withoutPolishLetters(normalized))?.[1]
        ? "letter" as const
      : polishWords("umow\\p{L}*|umów").test(normalized)
        ? "contract" as const
        : polishWords("opini\\p{L}*").test(normalized)
          ? "opinion" as const
          : polishWords("raport\\p{L}*").test(normalized)
            ? "report" as const
            : polishWords("wezwani\\p{L}*|reklamacj\\p{L}*|oświadczeni\\p{L}*|pełnomocnictw\\p{L}*|list\\p{L}*|zawiadomieni\\p{L}*|petycj\\p{L}*|zgłoszeni\\p{L}*|wypowiedzeni\\p{L}*|upoważnieni\\p{L}*").test(normalized)
              ? "letter" as const
              : "other" as const;

  // Correcting, changing or extending a letter, a pleading or an agreement is its skill's work in
  // the chat; the corrected document's file follows it. Only a change of format is a file at once.
  if (editsDocument(normalized) && !(documentType === "opinion" || documentType === "report" || (documentType === "other" && (explicitFormat || fileResult)))) {
    return null;
  }

  return {
    format:
      explicitFormat ??
      "docx",
    documentType
  };
}

function upsertAttachment<T extends DocumentAttachmentSelection>(
  current: T[],
  selection: T
): T[] {
  const existing = current.findIndex(
    (item) =>
      item.caseId === selection.caseId &&
      item.documentId === selection.documentId
  );
  if (existing >= 0) {
    return current.map((item, index) =>
      index === existing ? selection : item
    );
  }
  // The limit is checked where files are picked, with a message; never drop one silently.
  return [...current, selection];
}

function isExecutionSkill(skill: PublicSkillDescriptor): boolean {
  return (
    skill.category === "execution" ||
    skill.type?.toLowerCase().startsWith("executive-") === true ||
    KNOWN_EXECUTION_SKILLS.has(skill.name)
  );
}

function visibleMessageMeta(
  meta?: string,
  developer = true
): string {
  if (!meta) return "";
  if (!developer) return plainMeta(meta);
  return meta
    .split(/\s*[|;]\s*/)
    .filter(
      (item) =>
        !item.startsWith(
          DETERMINISTIC_ACTION_META_PREFIX
        )
    )
    .join(" · ")
    .trim();
}

export function localModelFailureMessage(
  reason?: string
): string {
  switch (reason) {
    case "LOCAL_MODEL_SERVER_UNREACHABLE":
      return t("Profil lokalnego modelu przeszedł przygotowanie, ale serwer llama.cpp przestał odpowiadać przed lub w trakcie generowania. Program uruchomi go ponownie przy następnej wiadomości. Kod: LOCAL_MODEL_SERVER_UNREACHABLE");
    case "LOCAL_MODEL_REQUEST_REJECTED":
      return t("Połączenie z lokalnym serwerem działało, ale llama.cpp odrzucił żądanie inferencji. Kod: LOCAL_MODEL_REQUEST_REJECTED");
    case "LOCAL_MODEL_SERVER_ERROR":
      return t("Połączenie z lokalnym serwerem działało, ale llama.cpp zwrócił błąd podczas generowania. Kod: LOCAL_MODEL_SERVER_ERROR");
    case "LOCAL_MODEL_CONTEXT_OVERFLOW":
      return t("Lokalny model działa, ale żądanie przekroczyło dostępny kontekst. Zmniejsz zakres rozmowy lub kontekst załączników. Kod: LOCAL_MODEL_CONTEXT_OVERFLOW");
    case "LOCAL_MODEL_RESOURCE_EXHAUSTED":
      return t("Lokalny model został uruchomiony, ale zabrakło pamięci RAM/VRAM podczas inferencji. Zmniejsz kontekst albo wybierz profil CPU/mniejszy model. Kod: LOCAL_MODEL_RESOURCE_EXHAUSTED");
    case "LOCAL_MODEL_EMPTY_ANSWER":
      return t("Lokalny model zakończył generowanie bez treści odpowiedzi, także przy drugiej próbie. To nie jest awaria serwera llama.cpp. Zadaj pytanie ponownie, krócej, albo wybierz inny model. Kod: LOCAL_MODEL_EMPTY_ANSWER");
    case "LOCAL_MODEL_RESPONSE_TIMEOUT":
      return t("Lokalny model nie zwrócił odpowiedzi w limicie czasu. Komputer może być obciążony; spróbuj ponownie albo zmniejsz kontekst. Kod: LOCAL_MODEL_RESPONSE_TIMEOUT");
    case "LOCAL_MODEL_INFERENCE_FAILED":
      return t("Połączenie z lokalnym llama.cpp zostało wcześniej potwierdzone testem połączenia, ale sama generacja odpowiedzi nie zakończyła się poprawnie. Kod: LOCAL_MODEL_INFERENCE_FAILED");
    default:
      return t("Lokalny model nie mógł wykonać odpowiedzi.{value}", { value: reason ? ` Kod: ${reason}` : "" });
  }
}

/** Account or API key for the chosen provider (Settings > Models); DeepSeek: API key only, with the data warning. */
export function ProviderChannelFieldset(props: {
  provider: PrimaryModelSource;
  serverMode: boolean;
  providerAccounts: Record<ProviderId, ProviderAccountSessionStatus | undefined>;
  providerConfiguration: Record<ProviderId, boolean | undefined>;
  onChoose: (group: ProviderId, channel: "account" | "api") => void;
  onGoogleClient?: (client: GoogleAccountClient) => void;
  googleClientBusy?: boolean;
}) {
  const { provider, serverMode, providerAccounts, providerConfiguration, onChoose, onGoogleClient, googleClientBusy } = props;
  const group = providerGroupOf(provider) as ProviderId;
  return (
    <fieldset className="chat-settings-channel">
      <legend>{t("Połączenie")}</legend>
      {(serverMode || group === "deepseek" ? (["api"] as const) : (["account", "api"] as const)).map((channel) => {
        const account = providerAccounts[group];
        const apiReady = providerConfiguration[group];
        const status =
          channel === "account"
            ? account?.authenticated
              ? "połączone"
              : account?.installed === false
                ? "brak klienta"
                : account
                  ? "niezalogowane"
                  : "sprawdzanie"
            : apiReady === true
              ? "klucz zapisany"
              : apiReady === false
                ? "brak klucza"
                : "sprawdzanie";
        return (
          <label key={channel} className="chat-settings-channel-option">
            <NativeInput
              type="radio"
              name="provider-channel"
              checked={(channel === "account") === isAccountPrimarySource(provider)}
              onChange={() => onChoose(group, channel)}
            />
            {channel === "account" ? "Konto (logowanie, OAuth)" : t("Klucz API")} · {status}
          </label>
        );
      })}
      {group === "google" && !serverMode && isAccountPrimarySource(provider) && onGoogleClient ? (
        <fieldset className="chat-settings-channel">
          <legend>{t("Klient konta Google")}</legend>
          {(
            [
              ["antigravity", N_("Antigravity CLI — konto prywatne (bezpłatne, AI Plus, AI Pro, Ultra)")],
              ["gemini-cli", N_("Gemini CLI — Gemini Code Assist lub konto firmowe")]
            ] as const
          ).map(([client, label]) => (
            <label key={client} className="chat-settings-channel-option">
              <NativeInput
                type="radio"
                name="google-account-client"
                disabled={googleClientBusy === true}
                checked={(providerAccounts.google?.accountClient ?? "antigravity") === client}
                onChange={() => onGoogleClient(client)}
              />
              {t(label)}
            </label>
          ))}
          {(providerAccounts.google?.accountClient ?? "antigravity") === "antigravity" ? (
            <p className="chat-inline-warning">
              {t("Na kontach prywatnych Google może używać rozmów z Antigravity do ulepszania swoich modeli i dawać je do przeglądu pracownikom. Przed pracą na danych klientów wyłącz to w kliencie: „/config” → „Enable Telemetry”. Lex Machina nie zużywa dodatkowych środków AI (AI credits) z Twojego konta.")}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {group === "deepseek" ? (
        <p className="chat-inline-warning">
          {t("DeepSeek przetwarza i przechowuje dane w Chińskiej Republice Ludowej i według swojej polityki prywatności może używać ich do trenowania modeli (sprzeciw zgłasza się osobno). Nie wysyłaj danych objętych tajemnicą zawodową ani danych osobowych klientów bez podstawy prawnej przekazania do państwa trzeciego (rozdział V RODO).")}
        </p>
      ) : null}
    </fieldset>
  );
}

export function providerFailureMessage(
  provider: PrimaryModelSource,
  reason?: string,
  description?: string
): string {
  const name =
    provider.startsWith("anthropic")
      ? "Claude"
      : provider.startsWith("xai")
        ? t("Grok")
        : provider.startsWith("google")
          ? "Gemini"
          : provider === "deepseek"
            ? "DeepSeek"
            : "ChatGPT/Codex";
  const client =
    provider.startsWith("anthropic")
      ? t("Claude Code")
      : provider.startsWith("xai")
        ? t("Grok Build")
        : provider.startsWith("google")
          ? t("klient konta Google")
          : provider === "deepseek"
            ? "DeepSeek API"
            : t("Codex");
  const renewal = reason === "ACCOUNT_SESSION_CAPACITY" && description ? limitRenewal(description) : null;
  const base = (() => {
    switch (reason) {
      case "ACCOUNT_SESSION_SANDBOX_MISSING":
        return t("Grok nie może się uruchomić: brakuje programu bubblewrap, w którym na Linuksie pracuje odizolowany od plików. Zainstaluj pakiet bubblewrap (np. „sudo apt install bubblewrap”) i odśwież stan połączenia.");
      case "ACCOUNT_SESSION_PLAN_UNSUPPORTED":
        return provider.startsWith("google")
          ? t("Google nie obsługuje już Gemini CLI na kontach prywatnych (bezpłatnych i Google One): od 18 czerwca 2026 r. służy do tego Antigravity CLI. Wybierz „Antigravity CLI” jako klienta konta Google (Ustawienia → Modele i AI) albo użyj „Google Gemini · API” z kluczem z Google AI Studio.")
          : t("{name} odrzuca plan Twojego konta dla klienta {client}; ponowne logowanie nie pomoże. Użyj połączenia przez klucz API albo konta z planem obsługującym ten klient.", { name: name, client: client });
      case "ACCOUNT_SESSION_MODEL_UNSUPPORTED":
        return t("{name} odrzucił model domyślny dla tej sesji. Zaktualizuj aplikację i ponów połączenie konta.", { name: name });
      case "ACCOUNT_SESSION_AUTH_EXPIRED":
      case "ACCOUNT_SESSION_NOT_SUBSCRIPTION_AUTH":
        return t("Sesja {name} wygasła albo została odrzucona. Otwórz Ustawienia → Modele i AI i ponownie połącz konto.", { name: name });
      case "ACCOUNT_SESSION_CAPACITY":
        if (renewal) return t("Limit konta {name} jest wyczerpany. Odnowienie: {time}. Do tego czasu wybierz inny model albo połączenie przez klucz API.", { name: name, time: renewal });
        return t("{name} odrzuca wykonanie z powodu limitu zapytań lub dostępności konta (Lex Machina ponowiła je już po odczekaniu). Pytanie prawne to kilka uruchomień modelu (odczyt skilli, weryfikacja przepisów), więc limit konta wyczerpuje się szybciej niż w zwykłej rozmowie. Odczekaj kilka minut albo wybierz inny model lub połączenie przez klucz API.", { name: name });
      case "ACCOUNT_SESSION_PROMPT_REJECTED":
        return t("{name} odrzucił bieżące żądanie po stronie usługi.", { name: name });
      case "ACCOUNT_SESSION_CLI_INCOMPATIBLE":
        return t("Klient {client} jest niezgodny z kontraktem Lex Machina. Lex Machina używa przypiętej wersji prywatnego klienta; ponów połączenie konta.", { client: client });
      case "ACCOUNT_SESSION_CLI_SPAWN_FAILED":
        return t("Nie udało się uruchomić klienta {client}. Ponów połączenie konta w Ustawieniach, aby Lex Machina przygotowała przypiętą wersję klienta.", { client: client });
      case "ACCOUNT_SESSION_CLI_STALLED":
        return t("Klient {client} nie rozpoczął pracy w ciągu 120 s (brak żadnej odpowiedzi procesu).", { client: client });
      case "ACCOUNT_SESSION_COMMAND_TIMEOUT":
        return t("Klient {client} przekroczył limit czasu wykonania.", { client: client });
      case "ACCOUNT_SESSION_EMPTY_RESPONSE":
        return t("{name} zakończył wykonanie bez treści odpowiedzi{value}. Zwykle oznacza to, że model zużył limit odpowiedzi na rozumowanie nad długim kontekstem; „reasoning_out” w szczegółach pokazuje, ile. Ponów wiadomość albo zawęź pytanie lub kontekst sprawy.", { name: name, value: provider.startsWith("anthropic") ? "" : t(" także po jednym ponowieniu z prośbą o tekst") });
      case "ACCOUNT_SESSION_CLI_FAILED":
        return t("Klient {client} zakończył wykonanie błędem.", { client: client });
      default:
        return t("{name} odrzucił lub przerwał wykonanie.", { name: name });
    }
  })();
  const code =
    reason
      ? ` Kod: ${reason}.`
      : "";
  const detail =
    description?.trim()
      ? t(" Szczegóły: {value}", { value: description.trim().slice(0, 600) })
      : "";
  return `${base}${code}${detail}`;
}

export function newExecutionId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return Array.from(
    { length: 32 },
    () => Math.floor(Math.random() * 16).toString(16)
  ).join("");
}

/**
 * Polls the runtime for the live draft of a running execution. Returns a
 * stop function; the draft is cleared when polling stops.
 */
export const DRAFT_POLL_MS = 250;

export function startDraftPolling(
  executionId: string,
  onDraft: (text: string) => void,
  // The runtime's progress route is local and cheap; a second between polls showed the
  // model's text up to a second after it arrived.
  intervalMs = DRAFT_POLL_MS,
  fetchProgress: typeof getSessionProgress = getSessionProgress,
  onSteps?: (steps: ExecutionStepsSnapshot | null) => void,
  // The connection to the model is lost: seconds to the next attempt; null when it works.
  onReconnect?: (seconds: number | null) => void
): () => void {
  let stopped = false;
  let inFlight = false;
  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    void fetchProgress(executionId)
      .then((progress) => {
        if (!stopped && progress?.text) {
          onDraft(progress.text);
        }
        if (!stopped && progress) onReconnect?.(progress.connection?.retryInSeconds ?? null);
        // Only a progress of the expected shape reaches the view (a malformed one blanked the window).
        if (!stopped && progress?.steps && Array.isArray(progress.steps.phases)) {
          onSteps?.(progress.steps);
        }
      })
      .catch(() => {
        // A missed poll is harmless; the final answer still arrives.
      })
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
    onDraft("");
    onSteps?.(null);
    onReconnect?.(null);
  };
}

async function openExternalUrl(url: string): Promise<void> {
  if (isDesktopShell()) {
    const internals = (
      window as Window & {
        __TAURI_INTERNALS__?: {
          invoke?: (
            command: string,
            args?: Record<string, unknown>
          ) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    if (!internals?.invoke) {
      throw new Error("TAURI_INVOKE_UNAVAILABLE");
    }
    await internals.invoke("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

// A conversational answer loads no legal skills; the routing label would
// suggest a legal domain that was never used.
export function routingMeta(
  execution: Pick<
    ExtendedExecution,
    "primarySkill" | "loadedSkills"
  >,
  route: string
): string {
  return execution.loadedSkills?.length === 0
    ? "rozmowa bez skilli prawnych"
    : `routing: ${labelForSkill(execution.primarySkill || route)}`;
}

// Przyczyna blokady wprost: stan, bramki i zdarzenia BLOCKED z kodem.
export function blockedReasonText(
  execution: Pick<
    ExtendedExecution,
    "status" | "answer" | "audit" | "workflow" | "gateI" | "finalization"
  > & { blockedReferences?: ExtendedExecution["blockedReferences"] }
): string {
  const references = (execution.blockedReferences ?? []).slice(0, 12);
  const lines = [
    `status=${execution.status}; finalization=${execution.finalization}; audit=${execution.audit?.result ?? "?"}; answer=${execution.answer ? "present" : "missing"}` +
      (execution.workflow ? `; workflow=${execution.workflow.id}:${execution.workflow.result}` : "") +
      (execution.gateI ? `; gateI=${execution.gateI.result}` : ""),
    ...(execution.audit?.missing?.length ? [`audit.missing: ${execution.audit.missing.join(", ")}`] : []),
    ...(execution.audit?.violations?.length ? [`audit.violations: ${execution.audit.violations.join(", ")}`] : []),
    ...(execution.workflow?.missingResources.length
      ? [`workflow.missingResources: ${execution.workflow.missingResources.join(", ")}`]
      : []),
    ...(references.length
      ? [t("odwołania zablokowane przez G8: {value}", { value: references.map((item) => `${item.claim} (${item.status}, wiersz ${item.line})`).join("; ") })]
      : []),
    ...(execution.audit?.blockedEvents ?? []).map((event) => `blokada: ${event}`)
  ];
  return `\n\nPrzyczyna:\n${lines.map((line) => `- ${line}`).join("\n")}`;
}

export function executionMessage(
  execution: ExtendedExecution,
  route: string
): CaseChatMessage {
  if (
    execution.status === "DRAFT_PRESENTABLE" &&
    execution.answer
  ) {
    const skillMeta = execution.executionSkills?.length
      ? ` · skille: ${execution.executionSkills.map(labelForSkill).join(", ")}`
      : "";
    const domainMeta = execution.domainSkills?.length
      ? ` · domeny: ${execution.domainSkills.map(labelForSkill).join(", ")}`
      : "";
    const contextMeta =
      execution.context?.modelContextTokens
        ? t(" · model {value} tok. · dokumenty ~{value2} tok.{value3}", { value: execution.context.modelContextTokens.toLocaleString(currentLocale()), value2: execution.context.estimatedDocumentTokens.toLocaleString(currentLocale()), value3: execution.context.omittedChunks > 0 ? ` · pominięte chunki: ${execution.context.omittedChunks}` : "" })
        : execution.context
          ? ` · dokumenty ~${execution.context.estimatedDocumentTokens.toLocaleString(currentLocale())} tok.`
          : "";
    // Instruction text of the turn (measure for moving skill procedure into the app).
    const instructionMeta = execution.context?.instructionChars
      ? ` · instrukcje ~${Math.round(execution.context.instructionChars / (execution.context.charsPerTokenEstimate || 3.5)).toLocaleString(currentLocale())} tok.` +
        (execution.context.instructionsTrimmedFrom
          ? t(" (dopasowane do okna modelu z ~{from} tok.; pominięte moduły model doczytuje sam)", {
              from: Math.round(execution.context.instructionsTrimmedFrom / (execution.context.charsPerTokenEstimate || 3.5)).toLocaleString(currentLocale())
            })
          : "")
      : "";
    const citationMeta =
      execution.documentCitationFreshness
        ? t(" · cytaty odświeżone: {checked}", { checked: execution.documentCitationFreshness.checked })
        : "";
    const workflowMeta =
      execution.processAuto
        ? t(" · AUTO: {count}/{maxSteps} kroków · {stopped}", { count: execution.processAuto.steps.length, maxSteps: execution.processAuto.maxSteps, stopped: execution.processAuto.stopped })
        : execution.processWorkflow
          ? ` · proces: ${execution.processWorkflow.stage}${execution.processWorkflow.pendingCheckpoint ? ` · czeka: ${execution.processWorkflow.pendingCheckpoint}` : ""}`
          : execution.courtWorkflow
            ? t(" · analiza sądowa: {stage}{value}", { stage: execution.courtWorkflow.stage, value: execution.courtWorkflow.nextCheckpoint ? ` · następny: ${execution.courtWorkflow.nextCheckpoint}` : "" })
            : "";
    const modelRoutingMeta = ` · model: ${execution.model}`;
    const verificationDegraded =
      !execution.emptyAnswer &&
      (execution.finalization !== "PASS" ||
      execution.gateI?.result === "BLOCKED");
    const verificationWarning =
      verificationDegraded
        ? t("⚠️ Weryfikacja źródeł lub śladu Gate I nie jest kompletna. Odpowiedź jest prezentowana roboczo i może wymagać potwierdzenia w źródłach.\n\n")
        : "";
    // The chronology was kept as the case's timeline: said under the answer.
    const timelineNote = execution.chronologySaved
      ? t("\n\n_Oś czasu zapisana w pamięci sprawy: kolejne prace w tej sprawie (także w nowym wątku) z niej korzystają._")
      : "";
    // The step passed but a tool call was refused on the way: its checkpoint stays open.
    const heldNotice = execution.checkpointHeld
      ? `${checkpointHeldNotice(execution.checkpointHeld.steps)}\n\n`
      : "";

    return {
      id: messageId(),
      role: "assistant",
      content:
        verificationWarning +
        heldNotice +
        execution.answer +
        timelineNote,
      evidence: execution.evidence,
      ...(execution.mandatoryPath ? { mandatoryPath: execution.mandatoryPath } : {}),
      ...(execution.pipelineNext ? { pipelineNext: execution.pipelineNext } : {}),
      ...(workflowSteps(execution) ? { workflowSteps: workflowSteps(execution)! } : {}),
      ...(execution.answerDocument ? { answerDocument: execution.answerDocument } : {}),
      ...(execution.documentCoverage?.length
        ? { documentCoverage: execution.documentCoverage, ...(execution.documentAnalysis ? { documentAnalysis: true } : {}) }
        : {}),
      ...(execution.documentRegister?.length ? { documentRegister: execution.documentRegister } : {}),
      ...(execution.corrections?.length ? { corrections: execution.corrections } : {}),
      ...(execution.auxiliarySources?.length
        ? {
            auxiliarySources:
              execution.auxiliarySources
          }
        : {}),
      documentCitations: execution.documentCitations,
      ...(execution.widgets?.length ? { widgets: execution.widgets } : {}),
      ...(execution.sourceVerification ? { sourceVerification: execution.sourceVerification } : {}),
      ...(execution.restorations?.length
        ? {
            restorations:
              shiftMarks(
                execution.restorations,
                verificationWarning.length + heldNotice.length
              )
          }
        : {}),
      meta:
        routingMeta(
          execution,
          route
        ) +
        skillMeta +
        domainMeta +
        contextMeta +
        instructionMeta +
        citationMeta +
        workflowMeta +
        modelRoutingMeta +
        (execution.modeDecision ? ` · tryb ${execution.modeDecision.mode}` : "") +
        (execution.firmTemplateApplied
          ? t(" · wzór kancelarii: {filename} (domyślny: {kind})", { filename: execution.firmTemplateApplied.filename, kind: execution.firmTemplateApplied.kind })
          : "") +
        (execution.mandatoryPath
          ? t(" · ścieżka {value} {count}/{count2}", { value: execution.mandatoryPath.profile === "PELNY" ? "PEŁNA" : "LEKKA", count: execution.mandatoryPath.steps.filter((step) => step.status === "MET").length, count2: execution.mandatoryPath.steps.filter((step) => step.status === "MET" || step.status === "MISSING").length })
          : "") +
        ` · VERIFIED ${execution.verification.verified}` +
        ` · SUPPORTED ${execution.verification.supported}` +
        (verificationDegraded
          ? t(" · WERYFIKACJA NIEPEŁNA · UNVERIFIED {unverified}", { unverified: execution.verification.unverified })
          : "")
    };
  }

  return {
    id: messageId(),
    role: "system",
    content:
      // An empty answer is not a blocked one: the model wrote nothing (inspection 0.2.0).
      execution.status === "DRAFT_PRESENTABLE"
        ? t("Model zwrócił pustą odpowiedź. Wyślij wiadomość ponownie albo wybierz inny model.")
        : t("Nie udało się pokazać odpowiedzi z powodu blokady wykonania lub wymaganego procesu. Sama niepełna weryfikacja źródeł nie blokuje już odpowiedzi.") +
          blockedReasonText(execution),
    evidence: execution.evidence,
    ...(execution.auxiliarySources?.length
      ? {
          auxiliarySources:
            execution.auxiliarySources
        }
      : {}),
    meta:
      `routing: ${labelForSkill(execution.primarySkill || route)}` +
      ` · finalization ${execution.finalization}` +
      ` · UNVERIFIED ${execution.verification.unverified}`
  };
}

// Adres ze znacznika VER → weryfikowany przepis (z kotwicą strony, jak w znaczniku).
const sourcesOfEvidence = new WeakMap<EvidenceItem[], SourceClaim[]>();

// One list per evidence: a new one on every drawing made the message's text be read again.
function verifiedSources(evidence: EvidenceItem[]): SourceClaim[] {
  const known = sourcesOfEvidence.get(evidence);
  if (known) return known;
  const sources = evidence.flatMap((item) => {
    const urls = [item.sourceAnchorUrl, item.sourceUrl].filter((url): url is string => Boolean(url));
    return [...new Set(urls)].map((url) => ({ claim: item.claim, url }));
  });
  sourcesOfEvidence.set(evidence, sources);
  return sources;
}

/** The provider refused the account's login, as a reason of the gateway or a raw client failure. */
export function accountLoginExpired(code: string, reason?: string): boolean {
  return [reason ?? "", code].some((value) => /^ACCOUNT_SESSION_(?:AUTH_EXPIRED|NOT_AUTHENTICATED)(?::|$)/.test(value));
}

// Login failures in words; an unknown code is shown with its identifier for support.
function accountLoginFailureText(code: string): string {
  switch (code) {
    case "ACCOUNT_SESSION_SUBSCRIPTION_LOGIN_REQUIRED":
      return t("Claude Code nie potwierdził aktywnego logowania do subskrypcji Claude. Program używa wyłącznie sesji Claude.ai/Pro/Max i nie przełącza tego kanału na rozliczane API.");
    case "ACCOUNT_SESSION_CLI_NOT_INSTALLED":
      return t("Nie udało się przygotować oficjalnego klienta tego dostawcy. Spróbuj ponownie albo przełącz źródło na API.");
    case "ACCOUNT_SESSION_LOGIN_FAILED":
      return t("Klient dostawcy nie potwierdził logowania (okno zamknięte przed końcem albo upłynął czas). Kliknij „Połącz konto” i dokończ logowanie w oknie klienta.");
    case "ACCOUNT_SESSION_CLI_INCOMPATIBLE":
      return t("Zainstalowana wersja klienta dostawcy nie jest obsługiwana. Usuń ją albo przełącz źródło na API.");
    case "ACCOUNT_SESSION_AUTH_EXPIRED":
      return t("Sesja klienta dostawcy wygasła. Zaloguj się ponownie.");
    default:
      return t("Logowanie nie powiodło się (kod: {code}).", { code: code });
  }
}

const EXPORT_REFERENCE_STATUS: Record<string, string> = {
  UNVERIFIED_MARKED: t("niezweryfikowany w źródle"),
  UNVERIFIED_NOT_MARKED: "niezweryfikowany",
  MISSING_LEDGER_RECORD: "bez weryfikacji",
  MISSING_VERIFICATION_MARKER: t("niespójny ślad weryfikacji"),
  VERIFICATION_MARKER_MISMATCH: t("niespójny ślad weryfikacji")
};

/** What to check in a generated file before using it (empty when nothing). */
// Files of the open case picked for one message (over the whole-file limit they are searched).
const MAX_PICKED_CASE_FILES = 200;

export function documentWarningsText(warnings: string[] | undefined): string {
  return warnings?.length ? t(" Sprawdź przed użyciem: {value}.", { value: warnings.join("; ") }) : "";
}

// Whether the firm's letterhead (header, footer, page setup of its DOCX template) is in the file.
export function letterheadText(letterhead: GeneratedDocumentResponse["letterhead"]): string {
  if (!letterhead) return "";
  return letterhead.applied
    ? t(" Pismo wstawione do wzoru kancelarii (nagłówek: {headers}, stopka: {footers}, grafiki: {images}; marginesy ze wzoru).", { headers: letterhead.headers, footers: letterhead.footers, images: letterhead.images }) +
        (letterhead.layout === "model"
          ? t(" Treść ułożył model w stylach wzoru.")
          : letterhead.layoutError
            ? t(" Układu od modelu nie udało się użyć, treść ułożyła aplikacja.")
            : "")
    : t(" Wzoru kancelarii nie wstawiono do pliku ({reason}); plik ma układ Lex.", { reason: letterhead.reason });
}

/** A workflow step whose checkpoint was not closed: which refused steps, and what to do. */
export function checkpointHeldNotice(steps: string[]): string {
  return t("Etap pozostaje otwarty: w tej odpowiedzi zatrzymano krok ze względu na ochronę danych (prywatność albo dostęp do źródła: {value}). Odpowiedź poniżej jest robocza; napisz „kontynuuj”, aby powtórzyć etap.", { value: steps.join("; ") });
}

// HYBRID-VAL (document-generation-validation.ts) before the .docx, in words.
const HYBRID_REASON: Record<string, string> = {
  EMPTY_DOCUMENT: t("dokument jest pusty"),
  OPEN_PLACEHOLDER: t("zostały niewypełnione pola ([UZUPEŁNIJ] lub ⬛)"),
  DRAFT_UNVERIFIED: "dokument ma oznaczenie DRAFT — NIEWERYFIKOWANY",
  PRIVACY_TOKEN_REMAINS: t("zostały symbole anonimizacji"),
  CONTROL_CHARACTER: t("tekst zawiera znaki sterujące"),
  SOURCE_SESSION_BLOCKED_EVENT: t("w rozmowie, z której powstaje dokument, był zablokowany krok"),
  SOURCE_DOCUMENT_AUDIT_MISSING: t("brak śladu odczytu dokumentu źródłowego sprawy")
};

/**
 * "Pobierz .docx" under an answer: the case keeps one letter, the last. Under an older one the button answered
 * "the letter breaks off before its end" beside the finished file's own card (live pleading 2026-12-27).
 */
export function offersAnswerFile(messages: ReadonlyArray<Pick<CaseChatMessage, "id" | "answerDocument" | "generatedDocument">>, id: string): boolean {
  const at = messages.findIndex((item) => item.id === id);
  return at >= 0 && Boolean(messages[at]!.answerDocument) && !messages.slice(at + 1).some((item) => item.answerDocument || item.generatedDocument);
}

/** A refused export in words: which provisions or judgments stopped the file. */
export function exportBlockedMessage(error: unknown): string | null {
  // A letter the model's answer cut short: no file of a shortened letter.
  if (error instanceof ApiError && /^(?:LETTER_MARKUP_TRUNCATED|DOCUMENT_OUTPUT_TRUNCATED)$/.test(error.code)) {
    return t("Plik nie został zapisany: pismo urywa się przed końcem (odpowiedź modelu ucięta na limicie długości). Projekt pisma zostaje zapisany bez zmian: kliknij ponownie „Generuj projekt” albo „Pobierz szkic (.docx)” w panelu pisma — aplikacja przeniesie wtedy tekst w krótszych częściach.");
  }
  if (error instanceof ApiError && /^(?:READY|FINAL|TOKENIZED)_DOCUMENT_HYBRID_BLOCKED:/.test(error.code)) {
    const reasons = error.code.split(":")[1]!.split(",").filter(Boolean);
    return t("Dokument nie został zapisany: walidacja HYBRID-VAL przed plikiem wykazała, że {value}. Popraw treść w rozmowie i wygeneruj dokument ponownie.", { value: reasons
      .map((reason) => HYBRID_REASON[reason] ?? reason)
      .join("; ") });
  }
  if (error instanceof ApiError && /^TOKENIZED_DOCUMENT_VALIDATION_FAILED/.test(error.code)) {
    const reason = error.code.split(":").slice(1).join(":");
    return t("Plik nie został zapisany: {value}. Spróbuj ponownie; jeśli się powtórzy, zgłoś kod: {code}.", { value: reason === "EMPTY_DOCUMENT"
        ? t("z odpowiedzi nie powstała treść pisma (sama odpowiedź nie zawiera pisma: najpierw poproś o jego treść)")
        : reason === "RENDERED_TEXT_MISMATCH"
          ? t("tekst zapisanego pliku różni się od przygotowanej treści (kontrola zgodności pliku)")
          : reason.startsWith("ALIAS_MISSING")
            ? t("w pliku zabrakło symboli danych osobowych z dokumentów sprawy (kontrola anonimizacji)")
            : t("kontrola zgodności pliku nie przeszła"), code: error.code });
  }
  // G99 FILE CHECK (T33): the file built from the stored draft lost or changed its figures.
  if (error instanceof ApiError && error.code === "DOCUMENT_FILE_CHECK_FAILED") {
    const findings = (error.reason ?? "")
      .split(";")
      .filter(Boolean)
      .map((entry) => {
        const [code, value = ""] = entry.split("=");
        const [given, computed] = value.split("/");
        switch (code) {
          case "P1":
            return t("kwota {value} z projektu nie występuje w pliku", { value });
          case "P2":
            return t("kwota {value} w pliku, której nie ma w projekcie", { value });
          case "P3":
            return t("data {value} różni się między projektem a plikiem", { value });
          case "P4":
            return t("rachunek z wynikiem {given} się nie zgadza (powinno być {computed})", { given: given ?? "", computed: computed ?? "" });
          case "P5":
            return t("liczba załączników: w projekcie {draft}, w pliku {file}", { draft: given ?? "", file: computed ?? "" });
          case "P6":
            return t("numeracja załączników w pliku: {value}", { value });
          case "P7":
            return t("odwołanie do załącznika nr {value}, którego nie ma w spisie", { value });
          case "P8":
            return t("załącznik z projektu nie występuje w pliku: {value}", { value });
          default:
            return entry;
        }
      });
    return t("Plik nie został zapisany: nie zgadza się z zapisanym projektem pisma ({value}). Wygeneruj dokument ponownie; plik ma przenieść kwoty, daty i załączniki projektu bez zmian.", { value: findings.join("; ") });
  }
  if (!(error instanceof ApiError) || !/^(?:READY|FINAL)_DOCUMENT_EXPORT_GATE_BLOCKED/.test(error.code)) return null;
  // A document the session presented as a draft over warnings of its checks: saved as a draft on request.
  if (/:DRAFT_WARNINGS_REQUIRE_HUMAN_DECISION$/.test(error.code)) {
    return t("Pismo nie zostało zapisane jako gotowe: kontrola treści zgłosiła ostrzeżenia (np. nie wszystkie materiały wczytane albo nie wszystkie części pisma).") +
      (error.draftAvailable ? t(" Możesz zapisać je jako projekt z tymi ostrzeżeniami w nagłówku.") : t(" Popraw treść w rozmowie i wygeneruj dokument ponownie."));
  }
  const references = error.references ?? [];
  const listed = references
    .slice(0, 12)
    .map((reference) => t("{claim} ({value})", { claim: reference.claim, value: EXPORT_REFERENCE_STATUS[reference.status] ?? t("orzeczenie: cytat lub teza niepotwierdzone") }));
  const more = references.length > listed.length ? t(" i {count} innych", { count: references.length - listed.length }) : "";
  return listed.length
    ? t("Pismo nie zostało zapisane: powołania bez potwierdzenia w źródle: {value}{more}.", { value: listed.join("; "), more: more }) +
        (error.draftAvailable ? t(" Możesz zapisać je jako projekt z tymi powołaniami wskazanymi w nagłówku.") : t(" Popraw lub usuń te powołania i spróbuj ponownie."))
    : t("Pismo nie zostało zapisane: bramka eksportu ({code}).", { code: error.code });
}

export default function MatterChatApp({
  user,
  serverMode = false,
  settingsPanels,
  settingsRequest,
  onLock,
  onLogout,
  visible = true,
  start,
  drafts: sharedDrafts,
  parallel
}: {
  /** Several matters at once (ParallelMatters.tsx): whether this window is the one on the screen. */
  visible?: boolean;
  start?: MatterStart;
  drafts?: DraftStore;
  parallel?: ParallelControl;
  user: AuthenticatedUser;
  serverMode?: boolean;
  settingsPanels?: SettingsPanels;
  settingsRequest?: SettingsRequest | null;
  onLock?: () => void;
  onLogout?: () => void;
}) {
  // Tryb serwerowy: kanał API (bez kont przez klienta CLI); model lokalny tylko wtedy, gdy
  // serwer go ma (llama.cpp na serwerze albo LEX_LOCAL_LLM_ENDPOINT). null: jeszcze nie wiadomo.
  const [serverLocalModel, setServerLocalModel] = useState<boolean | null>(null);
  useEffect(() => {
    if (!serverMode) return;
    let cancelled = false;
    getLocalModels()
      .then((response) => {
        if (!cancelled) setServerLocalModel(response.models.some((item) => item.installed));
      })
      .catch(() => {
        if (!cancelled) setServerLocalModel(false);
      });
    return () => {
      cancelled = true;
    };
  }, [serverMode]);
  const providerGroups = serverMode && serverLocalModel !== true
    ? PROVIDER_GROUPS.filter((item) => item.id !== "local")
    : PROVIDER_GROUPS;
  const individual = user.accountKind === "INDIVIDUAL";
  const initialTab = individual || start ? "chat" : "home";
  const helpOrigin = useRef<TabId>(initialTab);
  const [activeTab, setActiveTab] = useState<TabId>(initialTab);
  const [contextCollapsed, setContextCollapsed] = useState(false);
  const [desktopNavigation, setDesktopNavigation] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 901px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 901px)");
    const update = () => setDesktopNavigation(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  // Okno aplikacji nie przewija się jako całość: przewijają się panele. Element wychodzący poza okno
  // albo scrollIntoView przesuwały cały dokument i aplikacja chowała się za ramką okna (2026-12-08).
  useEffect(() => {
    const pin = () => {
      if ((window.scrollX || window.scrollY) && window.matchMedia("(min-width: 901px)").matches) window.scrollTo(0, 0);
    };
    pin();
    window.addEventListener("scroll", pin, { passive: true });
    window.addEventListener("resize", pin);
    return () => {
      window.removeEventListener("scroll", pin);
      window.removeEventListener("resize", pin);
    };
  }, []);
  const lastTab = useRef(activeTab);
  useEffect(() => {
    if (activeTab !== lastTab.current) {
      lastTab.current = activeTab;
      document.querySelector(".lex-workspace > .chat-main")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    }
  }, [activeTab]);
  const [caseSection, setCaseSection] = useState<CaseSection>("documents");
  const [librarySection, setLibrarySection] = useState<"documents" | "knowledge" | "files" | "case-law">("documents");
  // Bumped when events change anywhere, so the home screen, the calendar and
  // the case schedule show the same data.
  const [scheduleRefresh, setScheduleRefresh] = useState(0);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>(user.appRole === "ADMIN" ? "assistant-connection" : "security");
  // Developer mode: journal, skills, gates, codes and traces; off for a lawyer's view.
  // Tryb dewelopera tylko dla administratora; konto użytkownika zawsze w widoku dla prawnika.
  const developerAllowed = user.appRole === "ADMIN";
  const [developerModeStored, setDeveloperModeState] = useState(() => loadDeveloperMode(user.userId));
  const developerMode = developerAllowed && developerModeStored;
  useEffect(() => {
    setDeveloperModeState(loadDeveloperMode(user.userId));
  }, [user.userId]);
  function setDeveloperMode(enabled: boolean): void {
    setDeveloperModeState(enabled);
    saveDeveloperMode(user.userId, enabled);
  }
  const [runtimeState, setRuntimeState] = useState<"loading" | "ready" | "offline" | "failed">("loading");
  const runtimeOnline = runtimeState === "ready";
  const [runtimeError, setRuntimeError] = useState("");
  const [assistantCheckBusy, setAssistantCheckBusy] = useState(false);
  const [assistantCheckError, setAssistantCheckError] = useState("");

  const [cases, setCases] = useState<CaseListItem[]>([]);
  const [caseId, setCaseId] = useState(start?.caseId ?? "");
  const creatingCase = useRef(false);
  const sendingMessage = useRef(false);
  const caseTarget = useRef(start?.caseId ?? "");
  const caseListRevision = useRef(0);
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState("");
  const [caseSchedule, setCaseSchedule] =
    useState<CaseScheduleEvent[]>([]);
  const [caseScheduleLoading, setCaseScheduleLoading] =
    useState(false);
  const [caseScheduleBusy, setCaseScheduleBusy] =
    useState(false);
  const [caseScheduleError, setCaseScheduleError] =
    useState("");
  const [scheduleKind, setScheduleKind] =
    useState<CaseScheduleKind>("CLIENT_MEETING");
  const [scheduleTitle, setScheduleTitle] =
    useState("");
  const [scheduleStartsAt, setScheduleStartsAt] =
    useState("");
  const [scheduleLocation, setScheduleLocation] =
    useState("");
  const [scheduleNotes, setScheduleNotes] =
    useState("");
  const [deletePhrase, setDeletePhrase] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [workspaceRefresh, setWorkspaceRefresh] = useState(0);
  const [memoryRefresh, setMemoryRefresh] = useState(0);
  // Evidence item whose provision preview is open ("<messageId>:<index>").
  const [provisionPreview, setProvisionPreview] = useState<string | null>(null);
  // Current names of documents made by a model (renamed in the case files or
  // in the chat card); the thread keeps the name given at generation.
  const [artifacts, setArtifacts] = useState<CaseArtifact[]>([]);
  const knownArtifacts = useRef<{ caseId: string; ids: ReadonlySet<string> } | null>(null);
  const [artifactNames, setArtifactNames] =
    useState<Record<string, string>>({});
  const [guidePleadingArtifact, setGuidePleadingArtifact] = useState<{ caseId: string; artifactId: string } | null>(null);
  const [protectedArtifactIds, setProtectedArtifactIds] = useState<ReadonlySet<string>>(new Set());
  const [caseFiles, setCaseFiles] =
    useState<StoredUploadResponse[]>([]);
  const [pickerAnonymizing, setPickerAnonymizing] = useState<string | null>(null);
  // The side panel's list: search by name and order (by kind keeps the case's file types).
  const [caseFileQuery, setCaseFileQuery] = useState("");
  const [caseFileSort, setCaseFileSort] = useState<CaseFileSort>("kind");
  useEffect(() => setCaseFileQuery(""), [caseId]);
  // Load state of the list (failed is unknown, not empty), manual/automatic reloads,
  // automatic retries done since the last success, and processing errors per upload.
  const [caseFilesLoad, setCaseFilesLoad] = useState<CaseFileListLoad | null>(null);
  const [caseFilesReload, setCaseFilesReload] = useState(0);
  const [caseFilesRetries, setCaseFilesRetries] = useState(0);
  const [caseFileErrors, setCaseFileErrors] = useState<Record<string, string>>({});
  // A processed document waiting for the user's confirmation in its preview.
  const [privacyPreviews, setPrivacyPreviews] = useState<
    Array<QueuedPreview<PrivacyPreviewRequest, Awaited<ReturnType<typeof finalizeCaseDocument>>>>
  >([]);
  const privacyPreview = privacyPreviews[0] ?? null;
  function endPrivacyPreview(documentId: string, result: Awaited<ReturnType<typeof finalizeCaseDocument>> | null): void {
    closePreview(privacyPreviews, documentId, result);
    // Previews queued while this one was being saved stay in the queue.
    setPrivacyPreviews((current) => closePreview(current, documentId, result));
  }
  const [privacyPreviewBusy, setPrivacyPreviewBusy] = useState(false);
  // A failed confirmation keeps the preview open with the user's marks and says why.
  const [privacyPreviewError, setPrivacyPreviewError] = useState("");
  // Every document is finalized after its preview; null when the user cancels it.
  function previewThenFinalize(
    targetCase: string,
    review: Awaited<ReturnType<typeof processStoredCaseFile>>,
    fileName: string,
    keepClear: boolean
  ): Promise<Awaited<ReturnType<typeof finalizeCaseDocument>> | null> {
    return new Promise((resolve) =>
      setPrivacyPreviews((current) => [...current, { request: { caseId: targetCase, review, fileName, keepClear }, resolve }])
    );
  }
  // Stage and page of documents processed from the chat (staged file id or upload id).
  const [documentProgress, setDocumentProgress] = useState<Record<string, ProcessingProgress>>({});
  // Runs one document request with its progress shown under `key`.
  async function withDocumentProgress<T>(key: string, targetCase: string, run: (progressId: string) => Promise<T>): Promise<T> {
    const tracker = trackProgress(targetCase, (progress) => setDocumentProgress((current) => ({ ...current, [key]: progress })));
    try {
      return await run(tracker.progressId);
    } finally {
      tracker.stop();
      setDocumentProgress((current) => {
        const { [key]: _done, ...rest } = current;
        return rest;
      });
    }
  }
  const [caseFilePickerOpen, setCaseFilePickerOpen] =
    useState(readFilesPanelOpen);
  const [pickerTab, setPickerTab] = useState<"case" | "firm">("case");
  const [showFilesWithoutCase, setShowFilesWithoutCase] = useState(false);
  const filesPanelVisible = caseFilePickerOpen && (Boolean(caseId) || showFilesWithoutCase);
  const [previewedFile, setPreviewedFile] = useState<StoredUploadResponse | null>(null);
  const [pendingReviewCaseId, setPendingReviewCaseId] = useState<string | null>(null);
  const currentCaseAccess = cases.find((item) => item.caseId === caseId);
  // The same rule as in the runtime (privacy/clear-text.ts): every client file in clear, none with symbols.
  const caseWithoutAnonymization =
    caseFiles.some((file) => file.processing?.clearText === true) && !caseFiles.some((file) => file.processing?.anonymized === true);
  const canReadCaseOriginals = currentCaseAccess?.canReidentify === true;
  const canAnalyzeCase = Boolean(currentCaseAccess && ["OWNER", "EDITOR", "ANALYST"].includes(currentCaseAccess.role));
  function canReadUploadText(file: StoredUploadResponse) {
    return canReadCaseOriginals || (canAnalyzeCase && file.processing?.shareableMaskedText === true);
  }
  const filePreview = previewedFile?.caseId === caseId && canReadUploadText(previewedFile) ? previewedFile : null;
  useEffect(() => setPreviewedFile(null), [caseId]);
  const isReadingCaseDocument = Boolean(filePreview?.processing);
  useEffect(() => {
    // The page is shared by the windows of all matters at work: only the one on the screen marks it.
    if (!visible) return;
    document.body.classList.toggle("lex-side-open", filesPanelVisible && activeTab === "chat" && !isReadingCaseDocument);
    return () => document.body.classList.remove("lex-side-open");
  }, [visible, filesPanelVisible, activeTab, isReadingCaseDocument]);
  const [generatedDocumentMessage, setGeneratedDocumentMessage] =
    useState("");
  const [pendingFinalDocument, setPendingFinalDocument] =
    useState<{
      caseId: string;
      artifactId: string;
      format: LegalDocumentFormat;
    } | null>(null);
  const [finalDocumentBusy, setFinalDocumentBusy] =
    useState(false);
  const [finalReview, setFinalReview] =
    useState<{
      grantId: string;
      preview: DeanonymizationPreview;
      overrides: Record<string, string>;
    } | null>(null);
  // A review belongs to one generated document.
  useEffect(() => {
    setFinalReview(null);
  }, [pendingFinalDocument?.artifactId]);

  // The source and model the user last worked with become the default.
  const [rememberedModel] = useState(() => loadLastUsedModel(user.userId));
  const [provider, setProvider] =
    useState<PrimaryModelSource>(rememberedModel?.provider ?? "local");
  // The connection (account or API key) the user chose per provider, remembered on this device.
  const [providerChannels, setProviderChannels] = useState<Partial<Record<ProviderGroup, "account" | "api">>>(() =>
    loadProviderChannels(user.userId)
  );
  function rememberChannel(group: ProviderGroup, channel: "account" | "api"): void {
    setProviderChannels((current) => {
      const next = { ...current, [group]: channel };
      saveProviderChannels(user.userId, next);
      return next;
    });
  }
  function sourceOfGroup(group: ProviderGroup): PrimaryModelSource {
    if (serverMode && group === "local" && serverLocalModel === true) return "local";
    if (serverMode) return runtimeProviderForPrimarySource(group === "local" ? "openai" : sourceForGroup(group, "api"));
    if (group === "local") return "local";
    return preferredSourceForGroup(group, providerChannels[group], {
      accountConnected: providerAccounts[group]?.authenticated === true,
      apiConfigured: providerConfiguration[group] === true
    });
  }
  // Tryb serwerowy: źródło konta (CLI) albo lokalne bez modelu na serwerze przechodzi na kanał API dostawcy.
  useEffect(() => {
    if (serverMode && ((provider === "local" && serverLocalModel === false) || isAccountPrimarySource(provider))) {
      setProvider(runtimeProviderForPrimarySource(provider));
    }
  }, [serverMode, provider, serverLocalModel]);
  const [providerConfiguration, setProviderConfiguration] = useState<
    Record<ProviderId, boolean | undefined>
  >({ openai: undefined, anthropic: undefined, xai: undefined, google: undefined, deepseek: undefined });
  const [providerAccounts, setProviderAccounts] = useState<
    Record<
      ProviderId,
      ProviderAccountSessionStatus | undefined
    >
  >({
    openai: undefined,
    anthropic: undefined,
    xai: undefined,
    google: undefined,
    deepseek: undefined
  });
  const [providerAccountBusy, setProviderAccountBusy] =
    useState(false);
  // Offer setup in context, so async startup checks never navigate away from the current work.
  const [localModelInstalled, setLocalModelInstalled] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (serverMode) return;
    let cancelled = false;
    getLocalModels()
      .then((result) => { if (!cancelled) setLocalModelInstalled(result.models.some((item) => item.installed)); })
      .catch(() => { if (!cancelled) setLocalModelInstalled(false); });
    return () => { cancelled = true; };
  }, [serverMode]);
  const [offerWebSearchSetup, setOfferWebSearchSetup] = useState(false);
  const hasModel = modelAvailable(providerConfiguration, providerAccounts, localModelInstalled);
  useEffect(() => {
    let active = true;
    if (!hasModel || user.appRole !== "ADMIN" || webSearchPromptShown(user.userId)) return;
    void getWebSearchSettings().then((settings) => {
      if (active) setOfferWebSearchSetup(shouldPromptWebSearch({ admin: true, serverMode, modelAvailable: true, alreadyShown: false, settings }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [hasModel, serverMode, user.appRole, user.userId]);

  function dismissWebSearchSetup(): void {
    setOfferWebSearchSetup(false);
    markWebSearchPromptShown(user.userId);
  }

  const [localStartBusy, setLocalStartBusy] =
    useState(false);
  const [localStartMessage, setLocalStartMessage] =
    useState("");
  const [accountConnectPhase, setAccountConnectPhase] =
    useState<AccountConnectPhase | null>(null);
  // "Konto połączone." is a moment, not a fixture: the step list stayed over every view
  // after the first connection (user report 2026-11-06).
  useEffect(() => {
    if (accountConnectPhase?.kind !== "done") return;
    const timer = window.setTimeout(() => setAccountConnectPhase((current) => (current?.kind === "done" ? null : current)), ACCOUNT_CONNECTED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [accountConnectPhase]);
  const [providerAccountMessage, setProviderAccountMessage] =
    useState("");
  const [claudeOAuthToken, setClaudeOAuthTokenInput] =
    useState("");
  const [claudeOAuthBusy, setClaudeOAuthBusy] =
    useState(false);
  const [claudeOAuthMessage, setClaudeOAuthMessage] =
    useState("");
  const [providerApiKey, setProviderApiKeyInput] = useState("");
  const [providerKeyBusy, setProviderKeyBusy] = useState(false);
  const [providerKeyMessage, setProviderKeyMessage] = useState("");
  const [models, setModels] = useState<ModelDescriptor[]>([]);
  const [model, setModel] = useState(rememberedModel?.model ?? "");
  // A provider chosen in the settings is remembered at once, not only with the first message sent:
  // a reload kept "Asystent nie jest gotowy" with the local default (X P 19/26 test, 2026-12-15).
  const providerChosen = useRef(false);
  useEffect(() => {
    if (!providerChosen.current) {
      providerChosen.current = true;
      return;
    }
    // The account or API model is picked asynchronously after the source changes; an empty
    // model is not saved, so the save waits for it (D9, X P 19/26 test, 2026-12-15).
    saveLastUsedModel(user.userId, { provider, model });
  }, [provider, model]);
  const localAutoStartTried = useRef(false);
  const [modelError, setModelError] = useState("");
  // The chosen model disappeared from its source and another one was picked: said, not silent.
  const [modelNotice, setModelNotice] = useState("");
  const [
    modelCatalogLoading,
    setModelCatalogLoading
  ] = useState(false);
  const [
    localModelsRefreshToken,
    setLocalModelsRefreshToken
  ] = useState(0);
  const [
    localRuntimeStatus,
    setLocalRuntimeStatus
  ] = useState<
    LocalModelsResponse["runtime"] | null
  >(null);

  const [routes, setRoutes] = useState<string[]>([]);
  // The legal system chosen in Settings: its national package (if any) is the third core skill.
  const [jurisdiction, setJurisdictionView] = useState<JurisdictionSettings | null>(null);
  const [skills, setSkills] = useState<PublicSkillDescriptor[]>(
    FALLBACK_EXECUTION_SKILLS
  );
  // null = every optional execution skill is selected. This mirrors the DR
  // domain selector and makes newly discovered execution skills selected by
  // default without a second initialization race.
  const [manualSkills, setManualSkills] =
    useState<string[] | null>(null);
  const [
    deterministicAction,
    setDeterministicAction
  ] = useState<DeterministicActionId | "">("");
  const [
    workMode,
    setWorkMode
  ] = useState<ChatWorkMode>("AUTO");
  // Account kind (user request 2026-11-06): an individual user has the chat in the automatic
  // mode only, conversations named from the question instead of cases, no firm tools.
  // Set by the administrator (Ustawienia > Użytkownicy), at creation or later.
  useEffect(() => {
    if (!individual) return;
    if (workMode !== "AUTO") setWorkMode("AUTO");
    if (deterministicAction) setDeterministicAction("");
  }, [individual, workMode, deterministicAction]);
  const [caseTypeSkills, setCaseTypeSkills] = useState<string[]>([]);
  // null = every DR module is selected. Kept as null rather than a filled list
  // so the default sends no restriction at all and routing stays unchanged
  // until the user actually narrows it.
  const [allowedDomains, setAllowedDomains] =
    useState<string[] | null>(null);
  const [automaticSkills, setAutomaticSkills] = useState(true);
  const [skillFilter, setSkillFilter] = useState("");

  const [drafts] = useState(() => sharedDrafts ?? createDraftStore());
  const hasDraft = useHasDraft(drafts, caseId);
  function setQuery(edit: DraftEdit, targetCaseId = caseId): void {
    drafts.edit(targetCaseId, edit);
  }
  const [homeConversationDraft, setHomeConversationDraft] = useState<HomeConversationDraft>({ task: "", caseId: "", topic: "" });
  const [chatTextSize, setChatTextSize] = useState<ChatTextSize>(() => readChatTextSize());
  const [theme, setTheme] = useState<Theme>(() => readTheme());
  useEffect(() => applyChatTextSize(chatTextSize), [chatTextSize]);
  const [pendingFirstMessage, setPendingFirstMessage] = useState<{caseId: string; text: string} | null>(start?.firstMessage ? { caseId: start.caseId, text: start.firstMessage } : null);
  const [executing, setExecuting] = useState(false);
  const [composerFolded, setComposerFolded] = useComposerFold(caseId, executing);
  // A running answer or automatic pleading steps keep the session open: the window locked after
  // 15 minutes without mouse or keys in the middle of the X P 19/26 pipeline, when the step's
  // connection dropped (D13, 2026-12-16). Only while work runs; idle locking applies after it.
  useEffect(() => {
    if (!executing) return;
    void reportUserActivity();
    const timer = window.setInterval(() => void reportUserActivity(), 60_000);
    return () => window.clearInterval(timer);
  }, [executing]);
  // The case whose answer is being generated: the thread list stays on it
  // until the answer lands (a late message must not reach another case).
  const [executingCaseId, setExecutingCaseId] = useState<string | null>(null);
  const [executionError, setExecutionError] = useState("");
  // CONTRACT_STATE_REQUIRED: the message waits for the contract mode; resent after it is chosen.
  const [contractModeRequest, setContractModeRequest] = useState<{
    caseId: string; text: string; messageId: string; suggested: ContractAnalysisMode;
    // The runtime set this mode itself (workflow-lane.ts): another one replaces it and the message goes again.
    setByServer?: boolean;
  } | null>(null);
  const [contractModeBusy, setContractModeBusy] = useState(false);
  const [contractRetry, setContractRetry] = useState<{ text: string; messageId: string; switchTo?: { action: DeterministicActionId; label: string } } | null>(null);
  // A message stopped by an expired login: sent again, with its options, once the user has signed in.
  const [loginRetry, setLoginRetry] = useState<{ caseId: string; text: string; messageId: string; options: Parameters<typeof executeMessage>[1] } | null>(null);
  // Checkpoint workflows: the next step the chat sends by itself, the closed steps per
  // case (progress check) and the user's "Zatrzymaj".
  const [autoNext, setAutoNext] = useState<{ caseId: string; text: string; meta: string; step: number } | null>(null);
  // A message written while automatic steps run (user 2026-12-21): it waits for the running step and goes
  // before the next one as an interjection (the server gives it to the step as an element of its own).
  const [queuedInterjection, setQueuedInterjection] = useState<{ caseId: string; text: string } | null>(null);
  const workflowClosedRef = useRef<Record<string, number>>({});
  // Pages still unread per case while the chat sends documents in stages.
  const pagesLeftRef = useRef<Record<string, number>>({});
  const autoStopRef = useRef(false);
  // Export refused for unverified references only: the user may save a draft naming them.
  const [unverifiedDraftRequest, setUnverifiedDraftRequest] = useState<{
    caseId: string; text: string; messageId: string;
  } | null>(null);
  const [unverifiedDraftRetry, setUnverifiedDraftRetry] = useState<{ text: string; messageId: string } | null>(null);
  // A case workflow stopped the message (pleading pipeline not started, workflow finished):
  // the message waits for the user's choice and is resent through contractRetry.
  // Escalation / reduction between the letter skills offered by the runtime, and a switch being sent.
  const [skillSwitchOffer, setSkillSwitchOffer] = useState<{ caseId: string; offer: SkillSwitchOffer } | null>(null);
  // A court pleading's step waiting for the user's decision: approve and go on to the file, or change.
  const [pleadingDecisionOffer, setPleadingDecisionOffer] = useState<({ caseId: string } & PleadingDecision) | null>(null);
  const [pendingSkillSwitch, setPendingSkillSwitch] = useState<{ caseId: string; action: DeterministicActionId; text: string; label: string } | null>(null);
  const [workflowRecoveryRequest, setWorkflowRecoveryRequest] = useState<{
    caseId: string; text: string; messageId: string; recovery: WorkflowRecovery;
    // The failed message switched the thread's letter skill: the retry switches again.
    switchTo?: { action: DeterministicActionId; label: string };
  } | null>(null);
  const [workflowRecoveryBusy, setWorkflowRecoveryBusy] = useState(false);
  const [executionDiagnostic, setExecutionDiagnostic] =
    useState<ExecutionDiagnostic | null>(null);
  const [executionStage, setExecutionStage] =
    useState(t("Przygotowanie sesji"));
  // The working message's live values are kept outside this component (LiveTurn.tsx).
  const [liveTurn] = useState(createLiveTurnStore);
  const [processWorkflowVisible, setProcessWorkflowVisible] =
    useState(false);
  const [processWorkflowRefresh, setProcessWorkflowRefresh] =
    useState(0);
  const {
    messages,
    setMessages,
    updateMessage,
    loading: threadLoading,
    ready: threadReady,
    loadError: threadLoadError,
    retryLoad: retryThreadLoad,
    isCurrentCase: isCurrentThreadCase,
    error: threadError
  } = useCaseThread(caseId, user.accountKind === "INDIVIDUAL" ? WELCOME_INDIVIDUAL : WELCOME);

  const [pickedDocuments, setDocumentAttachments] = useState<
    Array<DocumentAttachmentSelection & { shareableMaskedText?: boolean }>
  >([]);
  // The case whose saved picks are already back, and the list last saved for it.
  const [picksRestored, setPicksRestored] = useState<{ caseId: string; saved: string } | null>(null);
  const picksSaving = useRef<Promise<unknown>>(Promise.resolve());
  const [firmKnowledgeWorkspace, setFirmKnowledgeWorkspace] =
    useState<CaseListItem | null>(null);
  const canReadFirmOriginals = firmKnowledgeWorkspace?.canReidentify === true;
  const firmCanAnalyze = Boolean(firmKnowledgeWorkspace && ["OWNER", "EDITOR", "ANALYST"].includes(firmKnowledgeWorkspace.role));
  const documentAttachments = useMemo(
    () => pickedDocuments.filter((item) =>
      (item.caseId === caseId && (canReadCaseOriginals || (canAnalyzeCase && item.shareableMaskedText))) ||
      (item.caseId === firmKnowledgeWorkspace?.caseId && (canReadFirmOriginals || (firmCanAnalyze && item.shareableMaskedText)))
    ).map(({ caseId: sourceCaseId, documentId, chunkIndices }) => ({ caseId: sourceCaseId, documentId, chunkIndices })),
    [pickedDocuments, caseId, canReadCaseOriginals, canAnalyzeCase, canReadFirmOriginals, firmCanAnalyze, firmKnowledgeWorkspace?.caseId]
  );
  // Firm templates (DOCX/ODT) picked for the message, sent as text.
  const [firmTemplateIds, setFirmTemplateIds] = useState<string[]>([]);
  const [pickerNotice, setPickerNotice] = useState("");
  const [firmPickerReload, setFirmPickerReload] = useState(0);
  const [documentFit, setDocumentFit] = useState<DocumentFitResponse | null>(null);
  // What reached the model with the last message.
  const [lastDelivery, setLastDelivery] = useState<{ documents: DocumentDelivery[]; names: Record<string, string> } | null>(null);
  // Wiedza w sesji: all on by default (user request 2026-11-09); an option that is unavailable
  // (no case, an archived case, no firm library) shows unticked and is not sent.
  const [includeCaseKnowledge, setIncludeCaseKnowledge] = useState(true);
  const [includeFirmKnowledge, setIncludeFirmKnowledge] = useState(true);
  // Photos go to image-capable models as evidence; pages with text too (personal data masked).
  const [imagesWithText, setImagesWithText] = useState(true);
  // Claude through the account: the reasoning effort for this user (medium by default).
  const [modelEffort, setModelEffortState] = useState<ModelEffort>(() => loadModelEffort(user.userId));
  const [answerScope, setAnswerScopeState] = useState<ScopeChoice>(() => loadScopeChoice(user.userId));
  function setAnswerScope(choice: ScopeChoice): void {
    setAnswerScopeState(choice);
    saveScopeChoice(user.userId, choice);
  }
  function setModelEffort(effort: ModelEffort): void {
    setModelEffortState(effort);
    saveModelEffort(user.userId, effort);
  }
  // Firm know-how picked for this conversation (FirmKnowledgePicker); the firm's default folders count anyway.
  const [firmSelection, setFirmSelection] = useState<FirmKnowledgeSelection>({ folderIds: [], itemIds: [] });
  // Scans and photos the user chose to send to the model as they are (no OCR, no masking).
  const [directImages, setDirectImages] = useState<DirectImageItem[]>([]);
  // Added files wait for a per-file decision; nothing starts OCR on its own.
  const [documentStaging, setDocumentStaging] = useState(
    createDocumentStagingState
  );
  // Mode of each file handed to the privacy review (anonymization modes).
  const reviewModes = useRef(new WeakMap<File, DocumentProcessingMode>());
  // Files added in the conversation: stored and read in the background at once; the choice about
  // anonymization stays with the user, next to the message box (user 2026-11-17).
  const [chatAddedFiles, setChatAddedFiles] = useState<Array<{ caseId: string; uploadId: string; filename: string }>>([]);
  const filesToDecide = chatAddedFiles.filter(
    (entry) => canReadCaseOriginals && entry.caseId === caseId && !caseFiles.find((file) => file.uploadId === entry.uploadId)?.processing
  );
  const [documentDropQueue, setDocumentDropQueue] = useState(
    createDocumentDropQueueState
  );
  // The notice that a file holds the message back follows the files: it stayed under a file already
  // marked as ready (user report 2026-12-29). Another error shown meanwhile is left alone.
  const heldNotice = useRef("");
  const heldNow = heldMessageReason(documentDropQueue.files, documentStaging.items, filesToDecide.map((file) => file.filename));
  useEffect(() => {
    const shown = heldNotice.current;
    if (!shown || shown === heldNow) return;
    heldNotice.current = heldNow;
    setExecutionError((current) => (current === shown ? heldNow : current));
  }, [heldNow]);
  const [dropActive, setDropActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  // The model's text so far in the running turn: kept when the turn fails or is interrupted.
  const lastDraftRef = useRef("");
  // The execution id of the turn running now ("Zatrzymaj" stops it on the server).
  const runningExecutionRef = useRef<string | null>(null);
  const [runningExecution, setRunningExecution] = useState<string | null>(null);
  const [stopRequested, setStopRequested] = useState(false);
  /** The wait for a turn while other matters work (parallel-matters.ts). */
  const waitingTurnRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const activeCaseIdRef =
    useRef(caseId);

  const matterCases = useMemo(
    () => cases.filter((item) => item.caseKind === "MATTER"),
    [cases]
  );
  // Individual: the conversations, newest first; only the chat and the settings are tabs.
  const conversations = useMemo(
    () => matterCases.filter((item) => !item.archivedAt).sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))),
    [matterCases]
  );
  useEffect(() => {
    if (individual && activeTab !== "chat" && activeTab !== "settings" && activeTab !== "help") setActiveTab("chat");
  }, [individual, activeTab]);
  // Sidebar case switcher: the current case, a search and the most recently changed cases.
  const [switcherQuery, setSwitcherQuery] = useState("");
  const switcherCases = useMemo(() => {
    const query = switcherQuery.trim().toLocaleLowerCase("pl");
    // Only the name and the pencil per row (user 2026-11-18); archived cases are in Sprawy > Archiwalne.
    return casesNewestFirst(matterCases)
      .filter((item) => !item.archivedAt || item.caseId === caseId)
      .filter((item) => !query || `${item.displayName ?? ""} ${item.caseId}`.toLocaleLowerCase("pl").includes(query))
      .slice(0, SWITCHER_CASES);
  }, [matterCases, switcherQuery, caseId]);
  const selectedCase = useMemo(
    () => matterCases.find((item) => item.caseId === caseId),
    [matterCases, caseId]
  );
  const runtimeProvider =
    runtimeProviderForPrimarySource(provider);
  const localModelSelected =
    provider === "local" || model.startsWith("local/");
  // History sent with each message: sized to the model window, small for local models.
  const conversationChars =
    localModelSelected
      ? LOCAL_CONVERSATION_CHARS
      : conversationBudgetChars(runtimeProvider, model, models.find((item) => item.id === model)?.contextWindow);
  // Files per message sent whole: 20 for a hosted model, 4 for a local one (server decides).
  const documentLimit =
    documentFit?.limit ?? (localModelSelected ? 4 : 20);
  const selectedFileCount =
    documentAttachments.length + firmTemplateIds.length;
  const firmCaseId = firmKnowledgeWorkspace?.caseId;
  const selectedFirmKeys = useMemo(
    () =>
      new Set([
        ...firmTemplateIds,
        ...documentAttachments
          .filter((attachment) => attachment.caseId === firmCaseId)
          .map((attachment) => attachment.documentId)
      ]),
    [firmTemplateIds, documentAttachments, firmCaseId]
  );

  /** Adds or removes picked files; over the limit only what fits is added, with a message. */
  function pickFiles(picks: FilePick[], select: boolean, pickCaseId: string): void {
    if (!select) {
      const keys = new Set(picks.map(pickKey));
      setDocumentAttachments((current) =>
        current.filter((attachment) => !(attachment.caseId === pickCaseId && keys.has(attachment.documentId)))
      );
      setFirmTemplateIds((current) => current.filter((id) => !keys.has(id)));
      setPickerNotice("");
      return;
    }
    const chosen = new Set([...firmTemplateIds, ...documentAttachments.map((attachment) => attachment.documentId)]);
    const canReadOriginals = pickCaseId === firmCaseId ? canReadFirmOriginals : !caseId || canReadCaseOriginals;
    const canAnalyzeSource = pickCaseId === firmCaseId ? firmCanAnalyze : canAnalyzeCase;
    const chosenPicks = picks.map((pick) => {
      if (pick.kind === "template" || pickCaseId !== caseId) return pick;
      const shareableMaskedText = caseFiles.some((file) =>
        file.processing?.documentId === pick.documentId && file.processing.shareableMaskedText
      );
      return { ...pick, shareableMaskedText };
    });
    const fresh = chosenPicks.filter((pick) =>
      (pick.kind === "template" || canReadOriginals || (canAnalyzeSource && pick.shareableMaskedText)) &&
      !chosen.has(pickKey(pick))
    );
    // Files of the open case over the limit are still taken: the server sends the first ones whole
    // and searches the rest (only those files, only this case) for the passages nearest the question.
    const searchedOverLimit = Boolean(caseId) && pickCaseId === caseId && canReadCaseOriginals;
    const cap = searchedOverLimit ? MAX_PICKED_CASE_FILES : documentLimit;
    const taken = fresh.slice(0, Math.max(0, cap - selectedFileCount));
    if (taken.some((pick) => pick.kind === "document") && pickCaseId === caseId) guideSignal("file-attached");
    setPickerNotice(
      taken.length < fresh.length
        ? t("Limit {documentLimit} plików w jednej wiadomości", { documentLimit: cap }) +
            (localModelSelected && !searchedOverLimit ? t(" dla modelu lokalnego") : "") +
            t(": dodano {count} z {count2}. Odznacz inne pliki albo wyślij pozostałe w kolejnej wiadomości.", { count: taken.length, count2: fresh.length })
        : searchedOverLimit && selectedFileCount + taken.length > documentLimit
          ? t("Ponad {documentLimit} plików: pierwsze {documentLimit} trafią do modelu w całości, a z pozostałych system wybierze fragmenty najbliższe pytaniu (wyszukiwanie tylko w tych plikach tej sprawy).", { documentLimit })
          : ""
    );
    const documents = taken.flatMap((pick) => (pick.kind === "document" ? [pick] : []));
    const templates = taken.flatMap((pick) => (pick.kind === "template" ? [pick.templateId] : []));
    if (documents.length) {
      setDocumentAttachments((current) =>
        documents.reduce(
          (list, pick) =>
            upsertAttachment(list, { caseId: pickCaseId, documentId: pick.documentId, chunkIndices: pick.chunkIndices, ...(pick.shareableMaskedText ? { shareableMaskedText: true } : {}) }),
          current
        )
      );
    }
    if (templates.length) setFirmTemplateIds((current) => [...current, ...templates]);
  }

  const [firmFileNames, setFirmFileNames] = useState<Record<string, string>>({});
  const addMenuRef = useRef<HTMLDetailsElement>(null);
  // A menu next to the message box ("+", "Zadanie") closes on a click elsewhere or Esc.
  useEffect(() => {
    const close = (event: Event) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>("details.chat-menu[open]")) {
        if (event instanceof KeyboardEvent ? event.key === "Escape" : !menu.contains(event.target as Node)) menu.open = false;
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  // The list of case or firm files with their functions (status, anonymization, selection).
  function openCaseDocument(file: StoredUploadResponse): void {
    if (!canReadUploadText(file) || file.caseId !== caseId || !file.processing) return;
    setPickerNotice("");
    setPreviewedFile(file);
    setActiveTab("chat");
  }

  function changeFilesPanelOpen(open: boolean): void {
    setCaseFilePickerOpen(open);
    saveFilesPanelOpen(open);
  }

  function openFilePicker(tab: "case" | "firm"): void {
    setPreviewedFile(null);
    if (addMenuRef.current) addMenuRef.current.open = false;
    setPickerTab(tab);
    setShowFilesWithoutCase(!caseId);
    changeFilesPanelOpen(true);
    setFirmPickerReload((value) => value + 1);
    // Files added in the case view since the list was read.
    if (caseId) {
      setCaseFilesRetries(0);
      setCaseFilesReload((value) => value + 1);
    }
  }

  function fileLabel(documentId: string, title?: string): string {
    return (
      title ??
      caseFiles.find((file) => file.processing?.documentId === documentId)?.filename ??
      firmFileNames[documentId] ??
      "plik"
    );
  }

  // The firm library is known to the chat without visiting the Kancelaria tab.
  useEffect(() => {
    if (firmKnowledgeWorkspace) return;
    let cancelled = false;
    getFirmKnowledgeWorkspace()
      .then((result) => {
        if (!cancelled && result.workspace) setFirmKnowledgeWorkspace(result.workspace);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [firmKnowledgeWorkspace]);

  // Does the pick fit the chosen model? Checked on the server with the same count as sending.
  useEffect(() => {
    if (!model || selectedFileCount === 0) {
      setDocumentFit(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkDocumentFit({
        provider: runtimeProvider,
        model,
        attachments: documentAttachments,
        firmTemplates: firmTemplateIds
      })
        .then((result) => {
          if (!cancelled) setDocumentFit(result);
        })
        .catch(() => {
          if (!cancelled) setDocumentFit(null);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [model, runtimeProvider, documentAttachments, firmTemplateIds, selectedFileCount]);
  const providerDefinition =
    PROVIDERS.find(
      (item) =>
        item.id ===
        runtimeProvider
    );
  const providerConfigured =
    providerConfiguration[runtimeProvider];
  const accountSession =
    providerAccounts[runtimeProvider];
  const accountAuthenticated =
    isAccountPrimarySource(provider) &&
    accountSession?.authenticated === true;
  const selectedModel = models.find((item) => item.id === model);
  const localModelReady =
    provider === "local" &&
    localRuntimeStatus?.state ===
      "READY" &&
    localRuntimeStatus
      .activeModelId === model;
  const localModelStarting =
    provider === "local" &&
    (
      localRuntimeStatus?.state ===
        "STARTING" ||
      localRuntimeStatus?.state ===
        "PROVISIONING"
    );
  const executionSkills = useMemo(
    () => skills
      .filter(isExecutionSkill)
      .sort((a, b) =>
        labelForSkill(a.name).localeCompare(labelForSkill(b.name), "pl")
      ),
    [skills]
  );
  const domainSelection = allowedDomains ?? routes;
  const conversationIsNew = useMemo(
    () =>
      messages.every(
        (message) => message.role === "system"
      ),
    [messages]
  );
  const availableActions = useMemo(
    () =>
      groupedByFirstAppearance(DETERMINISTIC_ACTIONS.filter(
        (action) =>
          action.skills.every(
            (name) =>
              skills.some(
                (skill) =>
                  skill.name === name
              )
          )
      )),
    [skills]
  );
  const selectedDeterministicAction =
    useMemo(
      () =>
        DETERMINISTIC_ACTIONS.find(
          (action) =>
            action.id ===
            deterministicAction
        ) ?? null,
      [deterministicAction]
    );
  const selectableExecutionSkills = useMemo(
    () =>
      executionSkills.filter(
        (item) =>
          !MANDATORY_SKILLS.includes(
            item.name as (typeof MANDATORY_SKILLS)[number]
          ) &&
          item.name !== "prawo-polskie-v2" &&
          item.name !== jurisdiction?.active
      ),
    [executionSkills, jurisdiction]
  );
  const manualSkillSelection = useMemo(
    () =>
      manualSkills ??
      selectableExecutionSkills.map(
        (item) => item.name
      ),
    [
      manualSkills,
      selectableExecutionSkills
    ]
  );
  const filteredSkills = useMemo(() => {
    const needle = skillFilter.trim().toLowerCase();
    return selectableExecutionSkills.filter(
      (item) =>
        !needle ||
        item.name.toLowerCase().includes(needle) ||
        item.description?.toLowerCase().includes(needle)
    );
  }, [
    selectableExecutionSkills,
    skillFilter
  ]);
  useEffect(() => {
    setCaseTypeExecutionSkills(caseTypeSkills);
    return () => setCaseTypeExecutionSkills([]);
  }, [caseTypeSkills]);

  useEffect(() => {
    setDeterministicAction("");
    setWorkMode("AUTO");
    setCaseTypeSkills([]);
    setManualSkills(null);
    setAllowedDomains(null);
    setAutomaticSkills(true);
  }, [caseId]);

  useEffect(() => {
    if (threadLoading) {
      return;
    }
    const actionMessage =
      actionMetaMessage(messages);
    if (!actionMessage) {
      return;
    }
    const restored =
      deterministicActionFromMeta(
        actionMessage.meta
      );
    setDeterministicAction(
      restored
    );
    setWorkMode(
      workModeForAction(
        restored
      )
    );
    setCaseTypeSkills(
      skillsForDeterministicAction(
        restored
      )
    );
    setAutomaticSkills(
      restored === ""
    );
  }, [
    messages,
    threadLoading
  ]);

  useEffect(() => {
    const restricted =
      allowedDomains !== null &&
      allowedDomains.length < routes.length;
    setAllowedDomainSkills(
      restricted ? allowedDomains : []
    );
    return () => setAllowedDomainSkills([]);
  }, [allowedDomains, routes.length]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      getHealth(),
      getRoutes(),
      getProviderStatus(),
      serverMode ? Promise.resolve({ providers: [] }) : getProviderAccountStatus()
    ])
      .then(([
        health,
        routeList,
        providerStatus,
        accountStatus
      ]) => {
        if (cancelled) return;
        setRuntimeState(health.status === "ok" && health.localOnly === true ? "ready" : "offline");
        setRoutes(routeList.primarySkills);
        setProviderConfiguration(
          Object.fromEntries(
            providerStatus.providers.map((item) => [item.provider, item.configured])
          ) as Record<ProviderId, boolean>
        );
        setProviderAccounts(
          Object.fromEntries(
            accountStatus.providers.map(
              (item) => [
                item.provider,
                item
              ]
            )
          ) as Record<
            ProviderId,
            ProviderAccountSessionStatus
          >
        );
      })
      .catch((error) => {
        if (cancelled) return;
        setRuntimeState("failed");
        setRuntimeError(error instanceof Error ? error.message : String(error));
      });

    // The case register is usable while model providers are slow or unavailable.
    const initialCaseListRevision = ++caseListRevision.current;
    void listCases().then(({ cases }) => {
      if (cancelled || initialCaseListRevision !== caseListRevision.current) return;
      setCases(cases);
    }).catch((error) => {
      if (!cancelled) setCaseError(error instanceof Error ? error.message : String(error));
    });

    void getSkills()
      .then((payload) => {
        if (
          !cancelled &&
          Array.isArray(payload.skills)
        ) {
          setSkills((current) =>
            mergeSkillCatalog(
              FALLBACK_EXECUTION_SKILLS,
              current,
              payload.skills
            )
          );
        }
      })
      .catch(() => {
        // The built-in execution catalog stays visible even when the runtime
        // skill registry is temporarily unavailable.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Another legal system chosen in Settings: the national package and its domain skills change at
  // once — the catalog and routes are read again (replaced, not merged: the previous jurisdiction's
  // skills leave the list) and a manual selection keeps only skills the new catalog offers.
  useEffect(() => {
    const readJurisdiction = (): void => {
      void getJurisdiction().then(setJurisdictionView).catch(() => undefined);
    };
    readJurisdiction();
    window.addEventListener("lex:jurisdiction-changed", readJurisdiction);
    return () => window.removeEventListener("lex:jurisdiction-changed", readJurisdiction);
  }, []);

  useEffect(() => {
    const reload = (): void => {
      void Promise.all([getSkills(), getRoutes()])
        .then(([payload, routeList]) => {
          const catalog = mergeSkillCatalog(
            FALLBACK_EXECUTION_SKILLS,
            Array.isArray(payload.skills) ? payload.skills : [],
            routeList.primarySkills.map((name) => ({ name, category: "domain" as const }))
          );
          setSkills(catalog);
          setRoutes(routeList.primarySkills);
          const offered = new Set(catalog.map((item) => item.name));
          setManualSkills((current) => (current === null ? null : current.filter((name) => offered.has(name))));
        })
        .catch(() => undefined);
    };
    window.addEventListener("lex:jurisdiction-changed", reload);
    return () => window.removeEventListener("lex:jurisdiction-changed", reload);
  }, []);

  useEffect(() => {
    if (routes.length === 0) {
      return;
    }
    setSkills((current) =>
      mergeSkillCatalog(
        FALLBACK_EXECUTION_SKILLS,
        current,
        routes.map((name) => ({
          name,
          category: "domain"
        }))
      )
    );
  }, [routes]);

  useEffect(() => {
    const refreshLocalModels = () => {
      setLocalModelsRefreshToken(
        (value) => value + 1
      );
    };
    window.addEventListener(
      "lex-local-models-changed",
      refreshLocalModels
    );
    return () => {
      window.removeEventListener(
        "lex-local-models-changed",
        refreshLocalModels
      );
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setModels([]);
    // Keep the user's explicit model choice while the catalog refreshes.
    // Execution is disabled by modelCatalogLoading, so there is no need to
    // blank the selection and accidentally fall back to the first model.
    setModelError("");
    setModelCatalogLoading(true);

    if (
      isAccountPrimarySource(
        provider
      )
    ) {
      const accountModelId =
        accountModelIdForPrimarySource(
          provider
        );
      if (accountModelId) {
        const authenticated =
          accountSession
            ?.authenticated === true;
        const choices =
          accountModelChoices(
            provider,
            ACCOUNT_MODEL_LABELS[
              runtimeProvider
            ]
          );
        // The provider's newest models replace the seed once the runtime has read them.
        void getAccountModels(runtimeProvider)
          .then((listed) => {
            if (cancelled || !listed.models.length) return;
            const dynamic = accountModelChoices(provider, ACCOUNT_MODEL_LABELS[runtimeProvider], listed.models);
            setModels(dynamic.map((choice) => ({
              provider: runtimeProvider,
              id: choice.id,
              displayName: choice.label,
              selectable: authenticated,
              ownedBy: "account-session",
              capabilities: ["account-session", "lex-runtime-tools"]
            })));
          })
          .catch(() => {
            // The seed stays: the list could not be read.
          });
        setModels(
          choices.map((choice) => ({
            provider:
              runtimeProvider,
            id: choice.id,
            displayName:
              choice.label,
            selectable:
              authenticated,
            ownedBy:
              "account-session",
            capabilities: [
              "account-session",
              "lex-runtime-tools"
            ]
          }))
        );
        // Keep the chosen account model while the source stays the same.
        setModel((current) =>
          choices.some(
            (choice) =>
              choice.id === current
          )
            ? current
            : accountModelId
        );
        if (
          accountSession &&
          !accountSession.installed
        ) {
          setModelError(
            "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
          );
        } else if (
          !authenticated
        ) {
          setModelError(
            "ACCOUNT_SESSION_NOT_AUTHENTICATED"
          );
        }
      }
      setModelCatalogLoading(false);
      return () => {
        cancelled = true;
      };
    }

    if (
      !shouldLoadPrimaryModelCatalog(
        provider,
        providerConfigured
      )
    ) {
      if (
        providerConfigured === false &&
        provider !== "local"
      ) {
        setModelError("PROVIDER_NOT_CONFIGURED");
      }
      setModelCatalogLoading(false);
      return () => {
        cancelled = true;
      };
    }
    const loadModels =
      provider === "local"
        ? getLocalModels().then(
            (response) => {
              if (!cancelled) {
                setLocalRuntimeStatus(
                  response.runtime
                );
              }
              return {
              models:
                response.models
                  .filter(
                    (item) =>
                      item.installed
                  )
                  .map<ModelDescriptor>(
                    (item) => ({
                      provider:
                        "openai",
                      id:
                        item.id,
                      displayName:
                        `Lokalny · ${item.displayName}`,
                      selectable:
                        true,
                      contextWindow:
                        item.configuredContextWindow ??
                        item.contextWindow,
                      nativeContextWindow:
                        item.nativeContextWindow,
                      contextMode:
                        item.contextMode,
                      ownedBy:
                        "local",
                      inputModalities:
                        ["text"],
                      outputModalities:
                        ["text"],
                      capabilities: [
                        "local-only",
                        "offline-inference",
                        item.configuredContextWindow !==
                          undefined
                          ? "qualified-profile"
                          : "installed-profile-recovery"
                      ]
                    })
                  )
              };
            }
          )
        : getModels(
            runtimeProvider
          );

    void loadModels
      .then((response) => {
        if (cancelled) return;
        const sourceModels =
          modelsForPrimarySource(
            provider,
            response.models
          );
        setModels(sourceModels);
        setModel((current) => {
          if (sourceModels.some((item) => item.id === current && item.selectable)) return current;
          const next = sourceModels.find((item) => item.selectable);
          if (current && next) {
            queueMicrotask(() =>
              setModelNotice(t("Poprzednio wybrany model jest niedostępny w tym źródle. Wybrano: {displayName}.", { displayName: next.displayName }))
            );
          }
          return next?.id ?? "";
        });
        setModelCatalogLoading(false);
      })
      .catch((error) => {
        if (!cancelled) {
          setModelError(error instanceof Error ? error.message : String(error));
          setModelCatalogLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    provider,
    providerConfigured,
    runtimeProvider,
    accountSession,
    localModelsRefreshToken
  ]);

  // A different case: its files, attachments and drafts start empty. Only the case id: the
  // name arrives later (a case created by the first file, a rename) and must not drop the
  // files just anonymized and attached.
  useEffect(() => {
    setDocumentDropQueue(createDocumentDropQueueState());
    setDocumentAttachments([]);
    setPicksRestored(null);
    setFirmTemplateIds([]);
    setDirectImages([]);
    setLastDelivery(null);
    setPickerNotice("");
    setIncludeCaseKnowledge(true);
    setFirmSelection({ folderIds: [], itemIds: [] });
    setCaseScheduleError("");
    setScheduleTitle("");
    setScheduleStartsAt("");
    setScheduleLocation("");
    setScheduleNotes("");
    setDeletePhrase("");
    setDeletePassword("");
    setPendingFinalDocument(null);
    setProcessWorkflowVisible(false);
    setProcessWorkflowRefresh((value) => value + 1);
  }, [caseId]);

  // A conversation opened again whose last notice sends the user to the pleading panel ("Uruchom go
  // poniżej") shows that panel: without it the notice led nowhere (X P 19/26 test, 2026-12-15).
  useEffect(() => {
    const last = messages.at(-1);
    if (!last || last.role === "user" || processWorkflowVisible) return;
    const pointsToPanel = [
      t("Pismo procesowe powstaje w procesie etapowym sprawy (etapy, HYBRID-VAL przed plikiem .docx). Uruchom go poniżej — wiadomość zostanie wysłana ponownie."),
      t("Proces przygotowania pisma procesowego czeka na Twoją akceptację startu. Zaakceptuj go poniżej — wiadomość zostanie wysłana ponownie."),
      t("Pismo czeka na potwierdzenie bieżącego etapu: napisz „tak” albo co poprawić, albo użyj przycisku w panelu pisma. Plik powstaje po zamknięciu wszystkich etapów."),
      t("Pismo procesowe tej sprawy ma już wersję końcową (FINAL). Możesz rozpocząć nowe pismo poniżej — wiadomość zostanie wysłana ponownie.")
    ].some((notice) => last.content.startsWith(notice));
    if (pointsToPanel) setProcessWorkflowVisible(true);
  }, [messages, processWorkflowVisible]);

  useEffect(() => {
    let cancelled = false;
    setCaseScheduleError("");
    if (!caseId) {
      setCaseSchedule([]);
      setCaseScheduleLoading(false);
      return;
    }

    setCaseScheduleLoading(true);
    void listCaseSchedule(
      caseId
    )
      .then((result) => {
        if (!cancelled) {
          setCaseSchedule(
            result.events
          );
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setCaseSchedule([]);
          setCaseScheduleError(
            error instanceof Error
              ? error.message
              : String(error)
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCaseScheduleLoading(
            false
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [caseId, scheduleRefresh]);

  useEffect(() => {
    activeCaseIdRef.current =
      caseId;
  }, [caseId]);

  useEffect(() => {
    let cancelled = false;
    setProtectedArtifactIds(new Set());
    // Another case never shows the files of the one before it.
    if (knownArtifacts.current?.caseId !== caseId) setArtifacts([]);
    if (!caseId) {
      setArtifactNames({});
      setArtifacts([]);
      return;
    }
    void listCaseArtifacts(caseId)
      .then((list) => {
        if (!cancelled) {
          // A new file opens the docked side panel; a narrow window has no room beside the chat.
          if (hasNewFile(knownArtifacts.current, caseId, list) && window.matchMedia("(min-width: 1280px)").matches) {
            setPickerTab("case");
            setCaseFilePickerOpen(true);
          }
          knownArtifacts.current = { caseId, ids: new Set(list.map((item) => item.artifactId)) };
          setArtifacts(list);
          setArtifactNames(
            Object.fromEntries(list.map((item) => [item.artifactId, item.filename]))
          );
          setProtectedArtifactIds(new Set(list.filter((item) => item.sensitivity === "PROTECTED").map((item) => item.artifactId)));
        }
      })
      .catch(() => {
        if (!cancelled) setArtifactNames({});
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, workspaceRefresh]);

  const rememberArtifactName = (artifactId: string, filename: string) => {
    setArtifactNames((current) => ({ ...current, [artifactId]: filename }));
    setArtifacts((current) => current.map((item) => (item.artifactId === artifactId ? { ...item, filename } : item)));
  };

  useEffect(() => {
    setPickerTab("case");
    setShowFilesWithoutCase(false);
  }, [caseId]);

  // A different case starts with an unknown list: no files, no retries, no file errors.
  useEffect(() => {
    setCaseFiles([]);
    setCaseFilesRetries(0);
    setCaseFileErrors({});
    setCaseFilesLoad(caseId ? { caseId, status: "loading" } : null);
  }, [caseId]);

  useEffect(() => {
    let cancelled = false;
    if (!caseId) return;
    // A reload of a loaded list keeps it on screen; only an unknown list shows "loading".
    setCaseFilesLoad((current) =>
      current?.caseId === caseId && current.status === "loaded"
        ? current
        : { caseId, status: "loading", error: current?.caseId === caseId ? current.error : undefined }
    );
    void listCaseFiles(caseId)
      .then((result) => {
        if (cancelled) return;
        setCaseFiles(result.uploads);
        setCaseFilesLoad({ caseId, status: "loaded" });
        setCaseFilesRetries(0);
      })
      .catch((error) => {
        if (cancelled) return;
        setCaseFilesLoad({ caseId, status: "failed", error: error instanceof Error ? error.message : String(error) });
      });

    return () => {
      cancelled = true;
    };
  }, [caseId, workspaceRefresh, caseFilesReload]);

  // The files picked for this case's chat come back with the case (kept in its encrypted data), once its
  // list of files is known; until then nothing is saved, so an empty start does not erase them.
  useEffect(() => {
    if (!caseId || caseFilesLoad?.caseId !== caseId || caseFilesLoad.status !== "loaded" || picksRestored?.caseId === caseId) return;
    let cancelled = false;
    void getPickedDocuments(caseId)
      .then(({ documentIds }) => {
        if (cancelled) return;
        setDocumentAttachments((current) => restoredPicks(current, documentIds, caseId, caseFiles, canReadUploadText));
        setPicksRestored({ caseId, saved: documentIds.join() });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [caseId, caseFilesLoad, picksRestored?.caseId]);

  useEffect(() => {
    if (!caseId || picksRestored?.caseId !== caseId || !canWriteCase(selectedCase)) return;
    const ids = pickedIdsOf(pickedDocuments, caseId);
    if (ids.join() === picksRestored.saved) return;
    setPicksRestored({ caseId, saved: ids.join() });
    // One after another: the last choice is the one kept.
    picksSaving.current = picksSaving.current.then(() => savePickedDocuments(caseId, ids)).catch(() => undefined);
  }, [pickedDocuments, picksRestored, caseId, selectedCase]);

  // A failed load retries on its own while the picker is open (2 s, 5 s, 10 s), then waits for the button.
  const caseFilesRetrying =
    caseFilePickerOpen && caseFilesLoad?.status === "failed" && caseFilesRetries < CASE_FILE_RETRY_DELAYS_MS.length;
  useEffect(() => {
    if (!caseFilesRetrying) return;
    const timer = window.setTimeout(() => {
      setCaseFilesRetries((value) => value + 1);
      setCaseFilesReload((value) => value + 1);
    }, CASE_FILE_RETRY_DELAYS_MS[caseFilesRetries]);
    return () => window.clearTimeout(timer);
  }, [caseFilesRetrying, caseFilesRetries, caseFilesLoad]);

  // While a file is still being added, read or anonymized, the open picker refreshes the list,
  // and once more when that ends, so a newly processed file shows up and can be selected.
  const caseFilesProcessing =
    pickerAnonymizing !== null ||
    documentDropQueue.files.length > 0 ||
    documentStaging.items.some((item) => item.status === "SAVING") ||
    Object.keys(documentProgress).length > 0;
  const caseFilesWasProcessing = useRef(false);
  useEffect(() => {
    const ended = caseFilesWasProcessing.current && !caseFilesProcessing;
    caseFilesWasProcessing.current = caseFilesProcessing;
    if (!caseFilePickerOpen || !caseId) return;
    if (ended) setCaseFilesReload((value) => value + 1);
    if (!caseFilesProcessing) return;
    const timer = window.setInterval(() => setCaseFilesReload((value) => value + 1), CASE_FILE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [caseFilePickerOpen, caseFilesProcessing, caseId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, executing]);

  // Files dropped: the reading and the decision about them are shown at once, not below the chat.
  const documentFlowRef = useRef<HTMLElement | null>(null);
  const documentFlowShown = documentDropQueue.total > 0;
  useEffect(() => {
    if (documentFlowShown) documentFlowRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [documentFlowShown]);

  const currentCaseAccessAvailable = !individual && Boolean(caseId);
  const accountSettingsGroup = t("Konto");
  const aiSettingsGroup = t("Asystent AI");
  const firmSettingsGroup = t(individual ? "Administracja" : "Kancelaria");
  const integrationSettingsGroup = t("Źródła i integracje");
  const settingsEntries: Array<readonly [group: string, section: SettingsSection, label: string, visible?: boolean]> = [
    [accountSettingsGroup, "security", t("Profil i bezpieczeństwo"), Boolean(settingsPanels?.security)],
    [accountSettingsGroup, "display", t("Wygląd i czytelność")],
    [accountSettingsGroup, "usage", t("Zużycie")],
    [accountSettingsGroup, "account", t("Plan i klucze API"), Boolean(settingsPanels?.account)],
    [aiSettingsGroup, "assistant-connection", t("Połączenie z asystentem"), developerAllowed],
    [aiSettingsGroup, "models", t("Modele i AI"), developerMode],
    [aiSettingsGroup, "skills", t("Skille i routing"), developerMode],
    [firmSettingsGroup, "users", t(developerAllowed ? "Użytkownicy" : "Uprawnienia do sprawy"), developerAllowed ? Boolean(settingsPanels?.users) : currentCaseAccessAvailable],
    [firmSettingsGroup, "case-access", t("Dostęp do spraw"), developerAllowed && Boolean(settingsPanels?.caseAccess)],
    [firmSettingsGroup, "groups", t("Grupy"), developerAllowed && Boolean(settingsPanels?.groups)],
    [firmSettingsGroup, "server", t("Tryb serwerowy"), Boolean(settingsPanels?.server)],
    [individual ? t("Rozliczenia") : firmSettingsGroup, "invoices", t("Faktury i KSeF"), Boolean(settingsPanels?.invoices)],
    [integrationSettingsGroup, "mcp", t("Integracje i konektory"), Boolean(settingsPanels?.integrations || settingsPanels?.mcp)],
    [integrationSettingsGroup, "courts", t("Wokandy sądów"), developerMode],
    [t("Aplikacja"), "maintenance", t("Aplikacja i utrzymanie"), developerAllowed]
  ];
  const visibleSettingsSections = settingsEntries
    .filter(([, , , visible]) => visible !== false)
    .map(([group, section, label]) => [group, section, label] as const);
  const availableSettingsSection = (section: SettingsSection): SettingsSection => {
    if (visibleSettingsSections.some(([, id]) => id === section)) return section;
    if (section === "models" && developerAllowed) return "assistant-connection";
    return visibleSettingsSections.find(([, id]) => id === "security")?.[1] ?? "display";
  };
  const currentSettingsSection = availableSettingsSection(settingsSection);
  const editingModel = developerMode && currentSettingsSection === "models";
  function openAssistantConnection(): void {
    setSettingsSection(serverMode && settingsPanels?.server ? "server" : "assistant-connection");
    setActiveTab("settings");
  }
  const adminSections = visibleSettingsSections.filter(([, section]) =>
    developerAllowed && (section === "users" || section === "case-access" || section === "groups")
  );
  const personalSettingsSections = visibleSettingsSections.filter((entry) => !adminSections.includes(entry));
  const adminSectionSelected = adminSections.some(([, section]) => section === currentSettingsSection);
  const adminActive = activeTab === "settings" && adminSectionSelected;
  const openInvoiceSettings = () => {
    setSettingsSection("invoices");
    setActiveTab("settings");
  };

  useEffect(() => {
    if (!settingsRequest) return;
    setActiveTab("settings");
    setSettingsSection(availableSettingsSection(settingsRequest.section));
  }, [settingsRequest?.nonce, settingsRequest?.section]);

  useEffect(() => {
    if (settingsSection !== currentSettingsSection) setSettingsSection(currentSettingsSection);
  }, [settingsSection, currentSettingsSection]);

  useEffect(() => {
    if (!executing) return;
    return followRuntime(liveTurn);
  }, [executing, liveTurn]);

  // The first message of a new case waits for the files dropped with it (read, anonymized,
  // confirmed): sent before them it reached the model alone ("nie mam żadnego materiału",
  // user report 2026-11-06) and the guard in executeMessage then dropped it.
  const firstMessageFilesPending = documentDropQueue.files.length > 0 || documentStaging.items.length > 0;
  useEffect(() => {
    if (
      pendingFirstMessage?.caseId === caseId &&
      !caseBusy &&
      canWriteCase(selectedCase) &&
      threadReady &&
      !executing &&
      !firstMessageFilesPending
    ) {
      const pending = pendingFirstMessage;
      setPendingFirstMessage(null);
      if (pending.text === drafts.get(caseId).trim()) void executeMessage(pending.text, { fromComposer: true });
    }
  }, [pendingFirstMessage, caseId, caseBusy, selectedCase, threadReady, executing, firstMessageFilesPending, hasDraft]);

  // A thread opened again while its pleading waits for the decision: the approval button comes back.
  useEffect(() => {
    if (!caseId || !threadReady || executing || !canWriteCase(selectedCase)) return;
    if (!storedPleadingNote(messages)) return;
    let current = true;
    void getProcessPleadingWorkflow(caseId)
      .then(({ state }) => {
        const decision = current ? storedPleadingDecision(state, messages) : null;
        if (decision) setPleadingDecisionOffer((offer) => offer?.caseId === caseId ? offer : { caseId, ...decision });
      })
      .catch(() => undefined);
    return () => { current = false; };
    // Once per opened thread: "Chcę coś zmienić" closes the bar for good.
  }, [caseId, threadReady, selectedCase?.caseId]);

  // The switch is sent once the thread's action shows the new skill (fresh routing state).
  useEffect(() => {
    if (!pendingSkillSwitch || executing || !threadReady || deterministicAction !== pendingSkillSwitch.action) return;
    const pending = pendingSkillSwitch;
    setPendingSkillSwitch(null);
    if (pending.caseId !== caseId) return;
    void executeMessage(pending.text, { switchTo: { action: pending.action, label: pending.label } });
  }, [pendingSkillSwitch, deterministicAction, caseId, threadReady, executing]);

  async function acceptSkillSwitch(): Promise<void> {
    const current = skillSwitchOffer;
    if (!current || current.caseId !== caseId) return;
    setSkillSwitchOffer(null);
    const action = switchAction(current.offer);
    // Reduction at the start of the pleading pipeline: its state (per case) would be
    // resumed by the next pleading thread, so it starts again.
    if (current.offer.direction === "REDUCTION") {
      try {
        await resetCaseWorkflow(current.caseId, { kind: "process-pleading" });
        setProcessWorkflowRefresh((value) => value + 1);
      } catch (error) {
        setExecutionError(t("Nie udało się zamknąć procesu pisma procesowego: ") + (error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error)));
        return;
      }
    }
    const label = DETERMINISTIC_ACTIONS.find((item) => item.id === action)?.label ?? action;
    selectDeterministicAction(action);
    setPendingSkillSwitch({ caseId: current.caseId, action, text: switchMessage(current.offer), label });
  }

  const matterWorking = (id: string): boolean => id === executingCaseId || parallel?.states.get(id) === "working";
  /** This window is at work: another matter is opened beside it, not in its place. */
  const working = executing || Boolean(autoNext || contractRetry || loginRetry || pendingSkillSwitch || unverifiedDraftRetry || queuedInterjection);
  const navigationBlocked = caseBusy || (executing && !parallel?.mayOpenBeside);
  const reportWindow = parallel?.report;
  const reportRef = useRef(reportWindow);
  reportRef.current = reportWindow;
  useEffect(() => reportRef.current?.(caseId, working), [caseId, working]);
  // Matters added or renamed in another window meanwhile.
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (visible && !wasVisible.current) void refreshCases().catch(() => undefined);
    wasVisible.current = visible;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  /** A matter made while this one is at work: opened beside it, its first message sent there. */
  async function createCaseBeside(name: string, task = ""): Promise<void> {
    if (!parallel?.mayOpenBeside || creatingCase.current) return;
    creatingCase.current = true;
    setCaseError("");
    try {
      const created = await createCase(name.trim());
      if (task) drafts.edit(created.caseId, task);
      parallel.openBeside({ caseId: created.caseId, ...(task ? { firstMessage: task.trim() } : {}) });
    } catch (error) {
      setCaseError(error instanceof Error ? error.message : String(error));
    } finally {
      creatingCase.current = false;
    }
  }

  /** A new conversation (individual account): no case until the first question names it. */
  function startNewConversation(): void {
    if (executing && !caseBusy && parallel?.mayOpenBeside) {
      parallel.openBeside({ caseId: "" });
      return;
    }
    if (caseBusy || creatingCase.current || executing || sendingMessage.current) return;
    setPendingFirstMessage(null);
    setDocumentStaging(createDocumentStagingState());
    setExecutionError("");
    setGeneratedDocumentMessage("");
    setPendingFinalDocument(null);
    setPreviewedFile(null);
    setDocumentAttachments([]);
    setFirmTemplateIds([]);
    setDirectImages([]);
    if (individual) setQuery("", "");
    caseTarget.current = "";
    setCaseId("");
    setActiveTab("chat");
  }

  function switchToCase(
    nextCaseId: string
  ): void {
    if (!caseBusy && !creatingCase.current && nextCaseId !== caseId) {
      if (parallel?.show(nextCaseId)) return;
      if ((working || sendingMessage.current) && parallel?.mayOpenBeside && matterCases.some((item) => item.caseId === nextCaseId)) {
        parallel.openBeside({ caseId: nextCaseId });
        return;
      }
    }
    if (
      caseBusy ||
      creatingCase.current ||
      executing ||
      sendingMessage.current ||
      !matterCases.some((item) => item.caseId === nextCaseId) ||
      nextCaseId === caseId
    ) {
      return;
    }
    setPendingFirstMessage(null);
    setCaseSection("documents");
    // Files waiting for a decision were added for the case being left.
    setDocumentStaging(createDocumentStagingState());
    setExecutionError("");
    setGeneratedDocumentMessage("");
    setPendingFinalDocument(null);
    setPreviewedFile(null);
    setDocumentAttachments([]);
    setFirmTemplateIds([]);
    caseTarget.current = nextCaseId;
    setCaseId(nextCaseId);
    setActiveTab("chat");
  }

  async function refreshCases(): Promise<void> {
    const revision = ++caseListRevision.current;
    const { cases: updated } = await listCases();
    if (revision !== caseListRevision.current) return;
    setCases(updated);
    if (caseTarget.current && !updated.some((item) => item.caseId === caseTarget.current)) {
      caseTarget.current = "";
      setCaseId("");
    }
  }

  async function createLocalCase(displayName: string): Promise<string> {
    creatingCase.current = true;
    setCaseBusy(true);
    setCaseError("");
    try {
      const created = await createCase(displayName.trim());
      ++caseListRevision.current;
      const createdItem: CaseListItem = {
        ...created,
        updatedAt: created.updatedAt ?? created.createdAt,
        createdByUserId: created.createdByUserId ?? user.userId,
        keyVersion: created.keyVersion ?? 1,
        role: created.role ?? "OWNER",
        canReidentify: created.canReidentify ?? true
      };
      setCases((current) => [...current.filter((item) => item.caseId !== created.caseId), createdItem]);
      if (!caseTarget.current) drafts.moveUnassigned(created.caseId);
      setPendingFirstMessage(null);
      setCaseSection("documents");
      setDocumentStaging(createDocumentStagingState());
      setExecutionError("");
      setGeneratedDocumentMessage("");
      setPreviewedFile(null);
      caseTarget.current = created.caseId;
      setCaseId(created.caseId);
      setActiveTab("chat");
      return created.caseId;
    } catch (error) {
      setCaseError(error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      creatingCase.current = false;
      setCaseBusy(false);
    }
  }

  function startNewCase(): void {
    if (executing && !caseBusy) {
      void createCaseBeside(t("Nowa sprawa"));
      return;
    }
    if (caseBusy || creatingCase.current || executing || sendingMessage.current) return;
    void createLocalCase(t("Nowa sprawa")).catch(() => undefined);
  }

  async function acceptFiles(files: readonly File[] | FileList): Promise<void> {
    const incoming = Array.from(files);
    if (incoming.length === 0) return;
    if (caseBusy || creatingCase.current || sendingMessage.current) return;
    if (!canWriteCase(selectedCase) && (!individual || caseId)) {
      setExecutionError(t("Wybierz sprawę z prawem do edycji lub utwórz nową przed dodaniem plików."));
      return;
    }
    try {
      const target = caseId || await createLocalCase(t("Nowa sprawa"));
      // Documents go to the case files at once and are read there automatically (text files and
      // PDFs with a text layer without OCR, scans with OCR); only a photo waits for the choice
      // between reading it and sending it to the model as an image (user 2026-11-17).
      const canReadOriginals = !caseId || canReadCaseOriginals;
      const images = incoming.filter((file) => canReadOriginals && directImageType(file));
      const documents = incoming.filter((file) => (!canReadOriginals || !directImageType(file)) && file.size > 0);
      if (images.length) setDocumentStaging((current) => stageDocuments(current, images));
      if (documents.length) {
        if (canReadOriginals) {
          setPickerNotice(t("Dodaję {count} plik(ów) do akt sprawy; odczyt rusza sam (OCR tylko dla skanów).", { count: documents.length }));
        }
        const failed: string[] = [];
        for (const file of documents) {
          try {
            const stored = await uploadCaseFile(target, file);
            setChatAddedFiles((current) => [...current, { caseId: target, uploadId: stored.uploadId, filename: file.name }]);
          } catch (error) {
            failed.push(`„${file.name}”: ${documentFailure(error).message}`);
          }
        }
        setWorkspaceRefresh((value) => value + 1);
        setPickerNotice(
          failed.length
            ? t("Nie dodano: {value}", { value: failed.join("; ") })
            : canReadOriginals
              ? t("Dodano {count} plik(ów) do akt sprawy; odczyt trwa w tle (OCR tylko dla skanów). Zdecyduj o anonimizacji nad polem wiadomości.", { count: documents.length })
              : t("Dodano pliki do akt sprawy ({count}).", { count: documents.length })
        );
      }
      if (activeTab !== "chat" && activeTab !== "case") setActiveTab(images.length ? "chat" : "case");
    } catch {
      setExecutionError(
        t("Nie udało się utworzyć aktywnej sprawy dla dodawanych plików.")
      );
    }
  }

  function processStagedDocuments(ids?: string[]): void {
    const chosen = documentStaging.items.filter(
      (item) => item.status !== "SAVING" && (!ids || ids.includes(item.id))
    );
    // Images the user chose to send as they are: no OCR, they go with the next message.
    const direct = chosen.filter((item) => item.mode === "IMAGE_DIRECT");
    if (direct.length) void sendStagedImagesToModel(direct.map((item) => item.id));
    const pending = chosen.filter((item) => item.mode !== "IMAGE_DIRECT");
    if (!pending.length) return;
    const clear = pending.filter((item) => processingModeKeepsClearText(item.mode));
    if (
      clear.length > 0 &&
      !window.confirm(
        t("{value}: bez anonimizacji - wybrane do czatu trafią do modelu z danymi osobowymi w jawnej postaci. Kontynuować?", { value: clear.map((item) => `„${item.file.name}”`).join(", ") }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie.")
      )
    ) {
      return;
    }
    // Anonymization modes: the per-file privacy review (with AI when chosen).
    const review = pending.filter((item) => !processingModeKeepsClearText(item.mode));
    if (review.length > 0) {
      const taken = takeStagedDocuments(documentStaging, review.map((item) => item.id));
      for (const item of taken.items) reviewModes.current.set(item.file, item.mode);
      setDocumentStaging(taken.state);
      setDocumentDropQueue((current) =>
        enqueueDocumentDropFiles(current, taken.files)
      );
    }
    void processStagedClearTexts(clear);
  }

  // OCR only, several files: all read one after another (the vision model needs the memory
  // and one at a time), then the preview of each.
  async function processStagedClearTexts(items: Array<{ id: string; file: File; mode: DocumentProcessingMode }>): Promise<void> {
    if (items.some((item) => processingModeOptions(item.mode)?.ocrFix)) {
      const vision = await getVisionOcrStatus().catch(() => null);
      if (!vision?.installed || !vision.engineInstalled) {
        setExecutionError(t("„Tylko odczyt z korektą AI” wymaga modelu wizyjnego: w panelu lokalnej AI użyj „Pobierz model wizyjny”."));
        return;
      }
    }
    const reads: Array<{ id: string; file: File; mode: DocumentProcessingMode; read: Promise<Awaited<ReturnType<typeof processStoredCaseFile>> | null> }> = [];
    let chain: Promise<unknown> = Promise.resolve();
    for (const item of items) {
      const read = chain.then(() => readStagedClearText(item.id, item.file, item.mode));
      reads.push({ ...item, read });
      chain = read;
    }
    for (const item of reads) {
      const review = await item.read;
      if (review) await confirmStagedClearText(item.id, item.file, review);
    }
  }

  // OCR only (optionally with the vision model's OCR correction): stored in the case and read;
  // null when it failed (the staged item shows why).
  async function readStagedClearText(
    id: string,
    file: File,
    mode: DocumentProcessingMode
  ): Promise<Awaited<ReturnType<typeof processStoredCaseFile>> | null> {
    const targetCase = caseId;
    setDocumentStaging((current) =>
      updateStagedDocument(current, id, { status: "SAVING" })
    );
    try {
      const stored = await uploadCaseFile(targetCase, file);
      return await withDocumentProgress(id, targetCase, (progressId) =>
        processStoredCaseFile(targetCase, stored.uploadId, undefined, progressId, { ...processingModeOptions(mode), detect: false })
      );
    } catch (error) {
      setDocumentStaging((current) =>
        updateStagedDocument(current, id, { status: "FAILED", error: documentFailure(error).message })
      );
      return null;
    }
  }

  // The preview of a read file, then finalized without anonymization and attached to the message.
  async function confirmStagedClearText(
    id: string,
    file: File,
    review: Awaited<ReturnType<typeof processStoredCaseFile>>
  ): Promise<void> {
    if (skippedStaged.current.has(id)) return;
    const targetCase = caseId;
    const finalized = await previewThenFinalize(targetCase, review, file.name, true);
    if (skippedStaged.current.has(id)) return;
    if (!finalized) {
      setDocumentStaging((current) => updateStagedDocument(current, id, { status: "PENDING" }));
      return;
    }
    pickFiles(
      [{ kind: "document", documentId: finalized.documentId, chunkIndices: finalized.chunks.map((chunk) => chunk.index) }],
      true,
      targetCase
    );
    setDocumentStaging((current) =>
      takeStagedDocuments(
        updateStagedDocument(current, id, { status: "PENDING" }),
        [id]
      ).state
    );
    setWorkspaceRefresh((value) => value + 1);
  }

  // A decision from its official card saved in the case's files (local RAG).
  async function saveCaseLawToCase(file: File): Promise<DocumentAttachmentSelection> {
    const targetCase = caseId;
    // The same decision already in the case files is reused, not stored twice.
    const existing = caseFiles.find((item) => item.filename === file.name && item.processing?.documentId);
    if (existing?.processing) {
      return { caseId: targetCase, documentId: existing.processing.documentId, chunkIndices: existing.processing.chunkIndices };
    }
    const stored = await uploadCaseFile(targetCase, file);
    const review = await processStoredCaseFile(targetCase, stored.uploadId);
    // A published, court-anonymized decision from the official database: confirmed without a preview.
    const result = await finalizeCaseDocument(targetCase, review.documentId, keepAllDirectives(review), undefined, true, true);
    setWorkspaceRefresh((value) => value + 1);
    return { caseId: targetCase, documentId: result.documentId, chunkIndices: result.chunks.map((chunk) => chunk.index) };
  }

  // Decisions the user points to (card, or a blob:/old PDF link of sn.pl with
  // the signature): taken from the official database, stored in the case
  // files and attached to this message. A blob: address cannot be read by
  // anyone outside the browser tab that made it.
  async function attachUserCaseLaw(text: string): Promise<DocumentAttachmentSelection[]> {
    const references = caseLawReferences(text);
    if (!references.length || !caseId || !canReadCaseOriginals) return [];
    const attached: DocumentAttachmentSelection[] = [];
    const notes: string[] = [];
    for (const reference of references) {
      if (reference.kind === "BLOB_WITHOUT_SIGNATURE") {
        notes.push(
          t("Link blob: istnieje tylko w karcie przeglądarki, w której otwarto orzeczenie - aplikacja nie ma do niego dostępu. ") +
            t("Podaj sygnaturę (np. II CSKP 89/26) albo adres karty z paska przeglądarki (…?orzeczenie=…), a orzeczenie zostanie pobrane z sn.pl i dodane do akt; ") +
            t("możesz też zapisać PDF (Ctrl+S) i przeciągnąć go do czatu.")
        );
        continue;
      }
      setPickerNotice(t("Pobieram orzeczenie {value} i dodaję do akt sprawy…", { value: reference.kind === "SIGNATURE" ? reference.signature : t("z karty") }));
      try {
        const copy = await resolveCaseLaw({
          ...(reference.kind === "CARD" ? { cardUrl: reference.cardUrl } : { signature: reference.signature, cardUrl: reference.link }),
          caseId
        });
        const attachment = await saveCaseLawToCase(caseLawDocument(copy));
        attached.push(attachment);
        notes.push(t("Dodano do akt: {value} (karta: {cardUrl}).", { value: [copy.court, copy.signature].filter(Boolean).join(" "), cardUrl: copy.cardUrl }));
      } catch (error) {
        const code = error instanceof Error ? error.message : String(error);
        notes.push(t("Nie udało się pobrać orzeczenia ({code}). Model sprawdzi je narzędziem weryfikacji.", { code: code }));
      }
    }
    if (attached.length) pickFiles(attached.map((item) => ({ kind: "document" as const, documentId: item.documentId, chunkIndices: item.chunkIndices })), true, caseId);
    setPickerNotice(notes.join(" "));
    return attached;
  }

  async function saveStagedDocuments(ids?: string[]): Promise<void> {
    const targetCase = caseId;
    const items = documentStaging.items.filter(
      (item) => item.status !== "SAVING" && (!ids || ids.includes(item.id))
    );
    for (const item of items) {
      setDocumentStaging((current) =>
        updateStagedDocument(current, item.id, { status: "SAVING" })
      );
      try {
        await uploadCaseFile(targetCase, item.file);
        setDocumentStaging((current) =>
          takeStagedDocuments(
            updateStagedDocument(current, item.id, { status: "PENDING" }),
            [item.id]
          ).state
        );
        setWorkspaceRefresh((value) => value + 1);
      } catch (error) {
        setDocumentStaging((current) =>
          updateStagedDocument(current, item.id, {
            status: "FAILED",
            error: documentFailure(error).message
          })
        );
      }
    }
  }

  // Skipped while being read: the reading ends in the background, nothing is shown or attached.
  const skippedStaged = useRef(new Set<string>());
  function skipStaged(id: string): void {
    skippedStaged.current.add(id);
    setDocumentStaging((current) => skipStagedDocument(current, id));
  }

  function removeStagedDocuments(ids?: string[]): void {
    setDocumentStaging((current) => takeStagedDocuments(current, ids).state);
  }

  // The images go with the next message as they are; the files are not saved or read by OCR.
  async function sendStagedImagesToModel(ids: string[]): Promise<void> {
    const targetCaseId = caseId;
    if (!targetCaseId || !canWriteCase(selectedCase)) return;
    const items = documentStaging.items.filter((entry) => ids.includes(entry.id) && directImageType(entry.file));
    if (directImages.length + items.length > MAX_DIRECT_IMAGES || items.some((item) => item.file.size > MAX_DIRECT_IMAGE_BYTES)) {
      setExecutionError(t("Do jednej wiadomości można dołączyć najwyżej {value} obrazy, każdy do 5 MB.", { value: MAX_DIRECT_IMAGES }));
      return;
    }
    for (const item of items) {
      try {
        const image = await readDirectImage(item.file);
        if (caseTarget.current !== targetCaseId) return;
        setDirectImages((current) => [...current, image]);
        removeStagedDocuments([item.id]);
      } catch {
        setExecutionError(t("Nie udało się odczytać pliku {name}.", { name: item.file.name }));
      }
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    dragDepth.current = 0;
    setDropActive(false);
    // A case document dragged from the files panel: attached to the message, nothing uploaded.
    const dragged = event.dataTransfer.getData(CASE_DOCUMENT_DRAG);
    if (dragged) {
      try {
        const pick = JSON.parse(dragged) as { documentId: string; chunkIndices: number[] };
        if (caseId) pickFiles([{ kind: "document", documentId: pick.documentId, chunkIndices: pick.chunkIndices }], true, caseId);
      } catch {
        // not a document of this application
      }
      return;
    }
    void acceptFiles(event.dataTransfer.files);
  }

  function toggleManualSkill(name: string): void {
    if (
      MANDATORY_SKILLS.includes(
        name as (typeof MANDATORY_SKILLS)[number]
      )
    ) return;
    setManualSkills((current) => {
      const selected =
        current ??
        selectableExecutionSkills.map(
          (item) => item.name
        );
      return selected.includes(name)
        ? selected.filter(
            (item) => item !== name
          )
        : [
            ...selected,
            name
          ];
    });
  }

  function selectAllManualSkills(): void {
    setManualSkills(null);
  }

  function clearManualSkills(): void {
    setManualSkills([]);
  }

  function selectAllDomainSkills(): void {
    setAllowedDomains(null);
  }

  function clearDomainSkills(): void {
    setAllowedDomains([]);
  }

  function selectAllSkills(): void {
    selectAllDomainSkills();
    selectAllManualSkills();
  }

  function clearAllSkills(): void {
    clearDomainSkills();
    clearManualSkills();
  }

  function toggleDomainSkill(name: string): void {
    setAllowedDomains((current) => {
      const selected = current ?? routes;
      return selected.includes(name)
        ? selected.filter((item) => item !== name)
        : [...selected, name];
    });
  }

  function selectDeterministicAction(
    actionId:
      DeterministicActionId | ""
  ): void {
    const mappedSkills =
      skillsForDeterministicAction(
        actionId
      );
    setDeterministicAction(
      actionId
    );
    if (actionId) {
      setWorkMode("MECHANICAL");
    }
    setCaseTypeSkills(
      mappedSkills
    );
    // Keep the non-React routing bridge in sync immediately. This prevents a
    // click+send race on the first turn before useEffect has a chance to run.
    setCaseTypeExecutionSkills(
      mappedSkills
    );
    // No action = full router-controlled AUTO. A selected action pins the
    // execution pipeline programmatically; the router still selects DR domains.
    setAutomaticSkills(
      actionId === ""
    );
  }

  async function refreshProviderStatus(): Promise<void> {
    const result = await getProviderStatus();
    setProviderConfiguration(
      Object.fromEntries(
        result.providers.map((item) => [item.provider, item.configured])
      ) as Record<ProviderId, boolean>
    );
  }

  async function checkAssistantConnection(): Promise<void> {
    if (assistantCheckBusy) return;
    setAssistantCheckBusy(true);
    setAssistantCheckError("");
    try {
      const [health] = await Promise.all([
        getHealth(),
        refreshProviderStatus(),
        serverMode ? Promise.resolve() : refreshProviderAccountStatus()
      ]);
      const ready = health.status === "ok" && health.localOnly === true;
      setRuntimeState(ready ? "ready" : "offline");
      if (ready) setRuntimeError("");
      setLocalModelsRefreshToken((value) => value + 1);
    } catch {
      setAssistantCheckError(t("Nie udało się sprawdzić połączenia. Spróbuj ponownie."));
    } finally {
      setAssistantCheckBusy(false);
    }
  }

  async function refreshProviderAccountStatus(): Promise<Record<ProviderId, ProviderAccountSessionStatus>> {
    const result =
      await getProviderAccountStatus();
    const accounts = Object.fromEntries(
      result.providers.map(
        (item) => [
          item.provider,
          item
        ]
      )
    ) as Record<
      ProviderId,
      ProviderAccountSessionStatus
    >;
    setProviderAccounts(accounts);
    return accounts;
  }

  async function disconnectProviderAccount(): Promise<void> {
    if (!isAccountPrimarySource(provider) || user.appRole !== "ADMIN" || providerAccountBusy) return;
    setProviderAccountBusy(true);
    try {
      await logoutProviderAccount(runtimeProvider);
      setProviderAccountMessage(t("Wylogowano konto w kliencie dostawcy."));
    } catch {
      setProviderAccountMessage(
        t("Nie udało się wylogować: sesja nadal jest aktywna (np. token ze środowiska albo klient bez polecenia wylogowania). Wyloguj w oficjalnym kliencie dostawcy.")
      );
    } finally {
      await refreshProviderAccountStatus().catch(() => undefined);
      setProviderAccountBusy(false);
    }
  }

  async function uninstallProviderAccount(): Promise<void> {
    if (!isAccountPrimarySource(provider) || user.appRole !== "ADMIN" || providerAccountBusy) return;
    const label = providerDefinition?.accountClientLabel ?? "klienta";
    if (
      !window.confirm(
        t("Odinstalować {label} pobranego przez Lex Machina? Logowanie u dostawcy pozostaje; aby je usunąć, najpierw kliknij „Wyloguj”.", { label: label })
      )
    ) {
      return;
    }
    setProviderAccountBusy(true);
    try {
      const result = await uninstallProviderAccountClient(runtimeProvider);
      setProviderAccountMessage(
        result.status.installed
          ? t("Usunięto klienta Lex Machina, ale nadal działa inny klient ({command}) spoza katalogu Lex Machina — odinstaluj go w systemie.", { command: result.status.command })
          : t("Klient odinstalowany. „Połącz konto” pobierze go ponownie.")
      );
    } catch (error) {
      setProviderAccountMessage(
        error instanceof Error && error.message.includes("ACCOUNT_CLIENT_UNINSTALL_BUSY")
          ? t("Trwa pobieranie klienta — odinstaluj po jego zakończeniu.")
          : t("Nie udało się odinstalować klienta (plik może być używany). Zamknij okna klienta i spróbuj ponownie.")
      );
    } finally {
      await refreshProviderAccountStatus().catch(() => undefined);
      setProviderAccountBusy(false);
    }
  }

  function switchAccountToApi(): void {
    setProvider(
      runtimeProvider
    );
    setProviderApiKeyInput("");
    setProviderKeyMessage("");
    setProviderAccountMessage(
      t("Przełączono na kanał API. Wklej klucz dostawcy; w aplikacji desktopowej możesz zapisać go w systemowym magazynie poświadczeń.")
    );
    setActiveTab("settings");
    setSettingsSection(developerMode ? "models" : "assistant-connection");
  }

  async function connectProviderAccount(): Promise<boolean> {
    if (
      !isAccountPrimarySource(
        provider
      ) ||
      user.appRole !== "ADMIN" ||
      providerAccountBusy
    ) {
      return false;
    }
    setProviderAccountBusy(true);
    setAccountConnectPhase(null);
    try {
      // Lex's own pinned client is downloaded whenever it is missing, also when a
      // system-wide CLI exists (it remains the runtime's fallback).
      if (
        accountSession?.installed === false ||
        accountSession?.managedClientInstalled === false
      ) {
        setProviderAccountMessage("");
        let progress =
          await startProviderAccountProvision(
            runtimeProvider
          );
        setAccountConnectPhase({ kind: "provision", progress });
        while (
          progress.stage !== "READY" &&
          progress.stage !== "FAILED"
        ) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          progress =
            await getProviderAccountProvision(
              runtimeProvider
            );
          setAccountConnectPhase({ kind: "provision", progress });
        }
        if (progress.stage === "FAILED") {
          setAccountConnectPhase({
            kind: "failed",
            message: provisionFailureText(progress.error ?? "")
          });
          return false;
        }
        if (progress.status) {
          const provisioned = progress.status;
          setProviderAccounts(
            (current) => ({
              ...current,
              [runtimeProvider]:
                provisioned
            })
          );
          if (provisioned.authenticated) {
            setAccountConnectPhase({ kind: "done" });
            return true;
          }
        }
      }
      setAccountConnectPhase({ kind: "login" });
      setProviderAccountMessage(
        isDesktopShell()
          ? t("Otwieram widoczne okno oficjalnego logowania dostawcy. Dokończ logowanie w tym oknie lub w uruchomionej przez nie przeglądarce…")
          : "Otwieram oficjalne logowanie dostawcy…"
      );
      const status =
        await loginProviderAccount(
          runtimeProvider
        );
      setProviderAccounts(
        (current) => ({
          ...current,
          [runtimeProvider]:
            status
        })
      );
      setAccountConnectPhase(
        status.authenticated
          ? { kind: "done" }
          : null
      );
      setProviderAccountMessage(
        status.authenticated
          ? t("Konto połączone. Każda wiadomość idzie w nowej sesji klienta; historię sprawy dołącza Lex Machina.")
          : t("Logowanie zakończone, ale klient nie potwierdził aktywnej sesji.")
      );
      return status.authenticated;
    } catch (error) {
      const code =
        error instanceof ApiError
          ? error.code
          : error instanceof Error
            ? error.message
            : String(error);
      setAccountConnectPhase(null);
      // The login may still complete in the client's own window after the call failed:
      // a session that is active now is not reported as a failure.
      const refreshed = await refreshProviderAccountStatus().catch(() => null);
      setProviderAccountMessage(
        refreshed?.[runtimeProvider]?.authenticated
          ? t("Konto połączone (logowanie dokończone w oknie klienta dostawcy).")
          : accountLoginFailureText(code)
      );
      return false;
    } finally {
      setProviderAccountBusy(false);
    }
  }

  async function saveClaudeOAuthToken(): Promise<void> {
    if (
      provider !==
        "anthropic-account" ||
      user.appRole !==
        "ADMIN" ||
      !claudeOAuthToken.trim()
    ) {
      return;
    }
    setClaudeOAuthBusy(true);
    setClaudeOAuthMessage("");
    try {
      await setClaudeOAuthToken(
        claudeOAuthToken,
        isDesktopShell()
          ? "OS_KEYRING"
          : "PROCESS_MEMORY"
      );
      setClaudeOAuthTokenInput("");
      await refreshProviderAccountStatus();
      setClaudeOAuthMessage(
        isDesktopShell()
          ? t("Token OAuth Claude zapisano w systemowym magazynie poświadczeń.")
          : t("Token OAuth Claude jest aktywny w pamięci procesu.")
      );
    } catch (error) {
      setClaudeOAuthMessage(
        error instanceof Error
          ? error.message
          : String(error)
      );
    } finally {
      setClaudeOAuthBusy(false);
    }
  }

  async function removeClaudeOAuthToken(): Promise<void> {
    if (
      user.appRole !==
        "ADMIN"
    ) {
      return;
    }
    setClaudeOAuthBusy(true);
    setClaudeOAuthMessage("");
    try {
      await clearClaudeOAuthToken();
      await refreshProviderAccountStatus();
      setClaudeOAuthMessage(
        t("Token OAuth Claude został usunięty.")
      );
    } catch (error) {
      setClaudeOAuthMessage(
        error instanceof Error
          ? error.message
          : String(error)
      );
    } finally {
      setClaudeOAuthBusy(false);
    }
  }

  async function saveApiKey(): Promise<void> {
    if (
      provider === "local" ||
      isAccountPrimarySource(
        provider
      ) ||
      user.appRole !== "ADMIN" ||
      !providerApiKey.trim()
    ) return;
    setProviderKeyBusy(true);
    setProviderKeyMessage("");
    try {
      await setProviderApiKey(
        provider,
        providerApiKey,
        isDesktopShell() ? "OS_KEYRING" : "PROCESS_MEMORY"
      );
      setProviderApiKeyInput("");
      await refreshProviderStatus();
      setProviderKeyMessage(
        isDesktopShell()
          ? t("Klucz zapisano w systemowym magazynie poświadczeń.")
          : t("Klucz jest aktywny w pamięci procesu.")
      );
    } catch (error) {
      setProviderKeyMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderKeyBusy(false);
    }
  }

  async function removeApiKey(): Promise<void> {
    if (
      provider === "local" ||
      isAccountPrimarySource(
        provider
      ) ||
      user.appRole !== "ADMIN"
    ) return;
    setProviderKeyBusy(true);
    try {
      await clearProviderApiKey(provider);
      await refreshProviderStatus();
      setProviderKeyMessage(t("Klucz został usunięty."));
    } catch (error) {
      setProviderKeyMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderKeyBusy(false);
    }
  }

  async function prepareLocalPrimaryModel():
    Promise<string | null> {
    if (
      provider !== "local" ||
      !model.startsWith("local/")
    ) {
      return null;
    }

    const codeOf = (
      error: unknown
    ): string =>
      error instanceof ApiError
        ? error.code
        : error instanceof Error
          ? error.message
          : String(error);

    try {
      const started =
        await startLocalModel(
          model
        );
      setLocalRuntimeStatus(
        started.runtime
      );
      setModelError("");
      return null;
    } catch (initialError) {
      if (
        user.appRole !==
          "ADMIN"
      ) {
        return (
          "Lokalny model wymaga naprawy profilu. " +
          t("Poproś administratora aplikacji o uruchomienie naprawy lokalnej AI. ") +
          `Kod: ${codeOf(initialError)}`
        );
      }

      setModelError(
        t("Przygotowuję i weryfikuję lokalny model…")
      );

      try {
        let snapshot =
          await getLocalModels();
        let local =
          snapshot.models.find(
            (item) =>
              item.id === model
          );
        if (!local) {
          throw new Error(
            "LOCAL_MODEL_NOT_FOUND"
          );
        }

        const preferredContext =
          local
            .configuredContextWindow ??
          local.contextWindow;

        if (
          snapshot.runtime
            .configured &&
          snapshot.runtime
            .selectedModelId ===
            model
        ) {
          try {
            await repairLocalModel();
          } catch {
            await provisionLocalModel(
              model,
              preferredContext
            );
          }
        } else {
          await provisionLocalModel(
            model,
            preferredContext
          );
        }

        try {
          const started =
            await startLocalModel(
              model
            );
          setLocalRuntimeStatus(
            started.runtime
          );
        } catch (startError) {
          snapshot =
            await getLocalModels();
          local =
            snapshot.models.find(
              (item) =>
                item.id === model
            );
          if (!local) {
            throw startError;
          }

          const activeContext =
            local
              .configuredContextWindow ??
            local.contextWindow;
          const fallbackContext =
            local
              .minimumContextWindow;

          if (
            fallbackContext >=
              activeContext
          ) {
            throw startError;
          }

          // 128k remains the preferred default. This fallback is used only
          // after the qualified profile cannot start on the current machine.
          await provisionLocalModel(
            model,
            fallbackContext
          );
          const started =
            await startLocalModel(
              model
            );
          setLocalRuntimeStatus(
            started.runtime
          );
        }

        setLocalModelsRefreshToken(
          (value) => value + 1
        );
        setModelError("");
        return null;
      } catch (recoveryError) {
        const code =
          codeOf(
            recoveryError
          );
        setModelError(code);
        return (
          t("Nie udało się uruchomić lokalnego modelu nawet po automatycznej naprawie profilu. ") +
          `Kod: ${code}`
        );
      }
    }
  }

  async function startSelectedLocalModel():
    Promise<void> {
    if (
      provider !== "local" ||
      !model.startsWith("local/") ||
      localStartBusy ||
      executing
    ) {
      return;
    }
    setLocalStartBusy(true);
    setLocalStartMessage(
      "Uruchamiam lokalny model…"
    );
    try {
      const failure =
        await prepareLocalPrimaryModel();
      if (failure) {
        setLocalStartMessage(
          failure
        );
        return;
      }
      const snapshot =
        await getLocalModels();
      setLocalRuntimeStatus(
        snapshot.runtime
      );
      setLocalStartMessage(
        snapshot.runtime.state ===
            "READY" &&
          snapshot.runtime
            .activeModelId === model
          ? t("Lokalny model działa.")
          : t("Usługa aplikacji odpowiedziała, ale model nie osiągnął stanu READY.")
      );
    } catch (error) {
      setLocalStartMessage(
        error instanceof Error
          ? error.message
          : String(error)
      );
    } finally {
      setLocalStartBusy(false);
    }
  }

  // The last used model was local: start it on entry, once per session.
  useEffect(() => {
    if (
      localAutoStartTried.current ||
      !runtimeOnline ||
      modelCatalogLoading ||
      !models.some((item) => item.id === model && item.selectable) ||
      !shouldAutoStartLocalModel({
        remembered: rememberedModel,
        provider,
        model,
        runtimeState: localRuntimeStatus?.state,
        activeModelId: localRuntimeStatus?.activeModelId
      })
    ) {
      return;
    }
    localAutoStartTried.current = true;
    void startSelectedLocalModel();
  });

  async function chooseContractMode(mode: ContractAnalysisMode): Promise<void> {
    const pending = contractModeRequest;
    if (!pending || contractModeBusy) return;
    setContractModeBusy(true);
    try {
      if (pending.setByServer) {
        // The mode the server chose stays: nothing to do.
        if (mode === pending.suggested) {
          setContractModeRequest(null);
          return;
        }
        await resetCaseWorkflow(pending.caseId, { kind: "contract-analysis" });
      }
      try {
        await initializeContractAnalysisWorkflow(pending.caseId, mode);
      } catch (error) {
        // Initialized meanwhile (another window): the message can go.
        if (!(error instanceof ApiError && error.code === "CONTRACT_STATE_EXISTS")) throw error;
      }
      setContractModeRequest(null);
      setExecutionError("");
      setExecutionDiagnostic(null);
      // The failed message leaves the thread and is sent again (no duplicate).
      setMessages((current) => current.filter((message) => message.id !== pending.messageId));
      setContractRetry({ text: pending.text, messageId: pending.messageId });
    } catch (error) {
      setExecutionError(
        t("Nie udało się ustawić trybu analizy umowy: ") +
          (error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error))
      );
    } finally {
      setContractModeBusy(false);
    }
  }

  async function recoverWorkflow(mode?: "CHECKPOINT" | "AUTO"): Promise<void> {
    const pending = workflowRecoveryRequest;
    if (!pending || workflowRecoveryBusy) return;
    setWorkflowRecoveryBusy(true);
    try {
      const { recovery } = pending;
      if (recovery.kind === "process-start") {
        if (!recovery.acceptOnly) {
          try {
            await initializeProcessPleadingWorkflow(pending.caseId, mode ?? "CHECKPOINT");
          } catch (error) {
            if (!(error instanceof ApiError && error.code === "PROCESS_PLEADING_STATE_EXISTS")) throw error;
          }
        }
        try {
          await acceptProcessPleadingWorkflowStart(pending.caseId);
        } catch (error) {
          // The case's pipeline is already started: continue in it, as with an
          // existing state, instead of offering a start that fails every time.
          if (!(error instanceof ApiError && error.code === "PROCESS_PLEADING_START_TRANSITION_INVALID")) throw error;
        }
        setProcessWorkflowRefresh((value) => value + 1);
      } else {
        await resetCaseWorkflow(pending.caseId, recovery.workflow);
        if (recovery.workflow.kind === "process-pleading") setProcessWorkflowRefresh((value) => value + 1);
      }
      setWorkflowRecoveryRequest(null);
      setExecutionError("");
      setExecutionDiagnostic(null);
      setMessages((current) => current.filter((message) => message.id !== pending.messageId));
      setContractRetry({ text: pending.text, messageId: pending.messageId, ...(pending.switchTo ? { switchTo: pending.switchTo } : {}) });
    } catch (error) {
      setExecutionError(
        t("Nie udało się przygotować etapu sprawy: ") +
          (error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error))
      );
    } finally {
      setWorkflowRecoveryBusy(false);
    }
  }

  useEffect(() => {
    if (executing) return;
    if (queuedInterjection) {
      setQueuedInterjection(null);
      if (queuedInterjection.caseId !== caseId) return;
      // The chain goes on with it: the next step's own message first (the server finds the step and a
      // long letter's part by it), the interjection after it as its own element. A stopped chain: alone.
      const chained = autoNext && !autoStopRef.current && autoNext.caseId === caseId ? autoNext : null;
      setAutoNext(null);
      void executeMessage(
        chained ? `${chained.text}\n\nWtrącenie: ${queuedInterjection.text}` : queuedInterjection.text,
        chained ? { autoStep: chained.step, autoMeta: `${chained.meta} · ${t("z wtrąceniem użytkownika")}` } : {}
      );
      return;
    }
    if (!autoNext) return;
    if (autoStopRef.current || autoNext.caseId !== caseId) {
      setAutoNext(null);
      return;
    }
    const next = autoNext;
    setAutoNext(null);
    void executeMessage(next.text, { autoStep: next.step, autoMeta: next.meta });
    // executeMessage reads the current thread state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNext, executing, caseId, queuedInterjection]);

  useEffect(() => {
    if (!contractRetry || executing) return;
    if (messages.some((message) => message.id === contractRetry.messageId)) return;
    const { text, switchTo } = contractRetry;
    setContractRetry(null);
    // A retried switch: the removal restored the previous action; select the new one again.
    if (switchTo && caseId) {
      selectDeterministicAction(switchTo.action);
      setPendingSkillSwitch({ caseId, action: switchTo.action, text, label: switchTo.label });
      return;
    }
    void executeMessage(text);
    // executeMessage reads the current thread state; the effect waits for the removal above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractRetry, messages, executing]);

  useEffect(() => {
    if (!loginRetry || executing) return;
    if (loginRetry.caseId !== caseId) {
      setLoginRetry(null);
      return;
    }
    if (messages.some((message) => message.id === loginRetry.messageId)) return;
    // The list of models is read again after a login; without a model the message would be dropped.
    if (!model || !threadReady || !runtimeOnline) return;
    const { text, options } = loginRetry;
    setLoginRetry(null);
    void executeMessage(text, options);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginRetry, messages, executing, caseId, model, threadReady, runtimeOnline]);

  useEffect(() => {
    if (!unverifiedDraftRetry || executing) return;
    if (messages.some((message) => message.id === unverifiedDraftRetry.messageId)) return;
    const { text } = unverifiedDraftRetry;
    setUnverifiedDraftRetry(null);
    void executeMessage(text, { acceptUnverified: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unverifiedDraftRetry, messages, executing]);

  function saveUnverifiedDraft(): void {
    const pending = unverifiedDraftRequest;
    if (!pending) return;
    setUnverifiedDraftRequest(null);
    setExecutionError("");
    setExecutionDiagnostic(null);
    setMessages((current) => current.filter((message) => message.id !== pending.messageId));
    setUnverifiedDraftRetry({ text: pending.text, messageId: pending.messageId });
  }

  // A letter, a pleading or a contract of an answer as a .docx (HYBRID-VAL on the server): after a
  // workflow's turn, and from an answer that is itself a ready letter ("Generuj dokument").
  // A file made from the chat shows the stages of the work like an answer does.
  async function generateWithSteps(
    ...[targetCaseId, input]: [string, Parameters<typeof generateLegalDocument>[1]]
  ): ReturnType<typeof generateLegalDocument> {
    const executionId = newExecutionId();
    const stopPolling = startDraftPolling(
      executionId,
      () => undefined,
      DRAFT_POLL_MS,
      getSessionProgress,
      (steps) => liveTurn.update({ steps }),
      (reconnectIn) => liveTurn.update({ reconnectIn })
    );
    // The file is the last step of the turn: "Zatrzymaj" reaches it too.
    runningExecutionRef.current = executionId;
    setRunningExecution(executionId);
    setStopRequested(false);
    try {
      return await generateLegalDocument(targetCaseId, input, executionId);
    } finally {
      stopPolling();
      runningExecutionRef.current = null;
      setRunningExecution(null);
      setStopRequested(false);
    }
  }

  async function createLetterFile({
    executionCaseId,
    context,
    plan,
    route,
    attachments,
    download = false
  }: {
    executionCaseId: string;
    context: CaseChatMessage[];
    plan: NonNullable<ReturnType<typeof letterDocumentPlan>>;
    route: string;
    attachments: DocumentAttachmentSelection[];
    // "Pobierz .docx": the file is saved at once, not only shown in the thread.
    download?: boolean;
  }): Promise<void> {
    const letterWorkflow = plan.documentType;
    const stage = plan.stage;
    setExecutionStage(
      stage === "FINAL"
        ? t("Tworzenie gotowego dokumentu")
        : t("Tworzenie szkicu dokumentu")
    );
    try {
      const generated =
        await generateWithSteps(
          executionCaseId,
          {
            query:
              buildSkillSelectionEnvelope(
                conversationForProvider(
                  context,
                  // Kept in Polish: a message the runtime and the model read as an instruction.
                  letterWorkflow === "contract"
                    ? "Przygotuj plik .docx z umową z ostatniej odpowiedzi Asystenta. Zachowaj treść umowy bez zmian merytorycznych; pomiń sekcje techniczne (rejestr kroków, HYBRID-VALIDATION, ślad weryfikacji, uwagi dla prawnika)."
                    : "Przygotuj plik .docx z pismem z ostatniej odpowiedzi Asystenta. Zachowaj treść pisma bez zmian merytorycznych; pomiń sekcje techniczne (routing, weryfikacja, HYBRID-VALIDATION, raport redakcji, uwagi dla prawnika).",
                  conversationChars
                ),
                automaticSkills,
                [],
                manualSkills === null
                  ? null
                  : manualSkillSelection
              ),
            provider: runtimeProvider,
            model,
            primarySkill: route,
            mode: "PRAWNIK",
            format: "docx",
            documentType: letterWorkflow,
            // A letter or pleading in the office's style (Times New Roman 12, party names in bold).
            styleProfile: letterWorkflow === "contract" ? "lex-classic-clean-v1" : "lex-office-tnr-v1",
            attachments,
            ...(firmTemplateIds.length > 0
              ? { firmTemplates: firmTemplateIds }
              : {}),
            ...(plan.source ? { source: plan.source } : {}),
            ...(plan.answerSessionId ? { answerSessionId: plan.answerSessionId } : {}),
            ...(plan.longDocumentId ? { longDocumentId: plan.longDocumentId } : {}),
            filename:
              (plan.source === "REDACTION"
                ? "LexMachina-pismo-poprawione"
                : letterWorkflow === "contract"
                ? "LexMachina-umowa"
                : letterWorkflow === "pleading"
                ? "LexMachina-pismo-procesowe"
                : "LexMachina-pismo") +
              (stage === "DRAFT" ? "-szkic" : "") +
              ".docx"
          }
        );
      if (
        activeCaseIdRef.current ===
          executionCaseId
      ) {
        setMessages((current) => [
          ...current,
          {
            id: messageId(),
            role: "assistant",
            content:
              (stage === "FINAL"
                ? t("Gotowy dokument jest poniżej: pobierz, obejrzyj i edytuj albo otwórz w edytorze.")
                : t("Szkic pisma jako plik .docx jest poniżej. Po zakończeniu kolejnych etapów powstanie wersja gotowa.")) +
              documentWarningsText(generated.warnings) + letterheadText(generated.letterhead),
            meta: "dokument: " + generated.artifact.filename,
            generatedDocument: {
              artifactId: generated.artifact.artifactId,
              filename: generated.artifact.filename,
              format: generated.format,
              tokenized: generated.readyForDownload !== true,
              stage
            }
          }
        ]);
        setWorkspaceRefresh((value) => value + 1);
      }
      // A file with personal-data symbols gets its copy with the data restored at once, with the
      // signed-in session's grant (as the chat shows them); the file with symbols stays as it is.
      if (generated.readyForDownload !== true && canReadCaseOriginals && canWriteCase(selectedCase)) {
        try {
          const intent = await createDeanonymizationIntent(executionCaseId, generated.artifact.artifactId);
          const authorized = await reauthorizeDeanonymization(intent.intent.intentId);
          const restoredName = generated.artifact.filename.replace(/\.(docx|odt|pdf)$/iu, " (z danymi).$1");
          const final = await finalizeDeanonymization(authorized.grant.grantId, restoredName, {});
          const toCheck = (final.restorations ?? []).filter((item) => item.status !== "ok").length;
          if (activeCaseIdRef.current === executionCaseId) {
            setMessages((current) => [
              ...current,
              {
                id: messageId(),
                role: "system",
                content:
                  t("Wersja z przywróconymi danymi „{filename}” jest w aktach sprawy ({replacements} podstawień).", { filename: final.artifact.filename, replacements: final.replacements }) +
                  (toCheck ? t(" Formy do sprawdzenia: {toCheck} — użyj „Deanonimizuj” z podglądem na karcie pliku.", { toCheck }) : "")
              }
            ]);
            setWorkspaceRefresh((value) => value + 1);
          }
        } catch {
          // The file with symbols stays; "Deanonimizuj" on its card restores the data by hand.
        }
      }
      if (download) {
        const blob = await downloadGeneratedArtifact(executionCaseId, generated.artifact.artifactId);
        await downloadBlob(blob, generated.artifact.filename);
      }
    } catch (documentError) {
      // The answer itself stays; only the file is missing.
      if (
        activeCaseIdRef.current ===
          executionCaseId
      ) {
        setMessages((current) => [
          ...current,
          {
            id: messageId(),
            role: "system",
            content:
              documentError instanceof ApiError && documentError.code === "EXECUTION_CANCELLED"
                ? t("Tworzenie pliku zatrzymane. Odpowiedź zostaje w rozmowie.")
                : exportBlockedMessage(documentError) ??
              t("Nie udało się utworzyć pliku pisma: ") +
              (documentError instanceof ApiError
                ? [documentError.code, documentError.reason].filter(Boolean).join(" · ")
                : documentError instanceof Error
                  ? documentError.message
                  : String(documentError)) +
              t(". Możesz poprosić: „wygeneruj to w pliku docx”.")
          }
        ]);
      }
    }
  }

  // "Generuj dokument" under an answer that is itself a letter: its file at once, from that
  // answer (fields to fill in stay marked), with no new session that would ask again.
  // An answer the server kept as a letter (answerDocument): the file is made from its text
  // mechanically (no model turn); otherwise the model lays out the letter of the answer.
  async function fileFromAnswer(answer: CaseChatMessage, download = false): Promise<void> {
    // The application lays out a kept answer by itself: its file needs no connected model.
    if (executing || !caseId || (!model && !answer.answerDocument)) return;
    const index = messages.findIndex((item) => item.id === answer.id);
    const context = index >= 0 ? messages.slice(0, index + 1) : [...messages];
    setExecuting(true);
    try {
      await createLetterFile({
        executionCaseId: caseId,
        context,
        plan: {
          documentType: "letter",
          stage: /⬛|\[UZUPEŁNIJ|\[(?:podpis|data|Miejscowość)\]|\[NIEWERYFIKOWANE/iu.test(answer.content) ? "DRAFT" : "FINAL",
          ...(answer.answerDocument ? { source: "ANSWER" as const, answerSessionId: answer.answerDocument.sessionId } : {})
        },
        route: automaticSkills ? "AUTO" : choosePrimaryRoute(answer.content, routes, skills, []) ?? "AUTO",
        attachments: documentAttachments,
        download
      });
    } finally {
      setExecuting(false);
      setExecutionStage("");
    }
  }

  // "Generuj dokument" of a long letter: one file of its parts kept in the case (the server
  // checks each was accepted), not of the chat.
  async function fileFromLongDocument(answer: CaseChatMessage, longDocumentId: string): Promise<void> {
    if (executing || !caseId || !model) return;
    const index = messages.findIndex((item) => item.id === answer.id);
    const skill = answer.pipelineNext?.choices?.find((choice) => choice.longDocumentId === longDocumentId)?.skill;
    setExecuting(true);
    try {
      await createLetterFile({
        executionCaseId: caseId,
        context: index >= 0 ? messages.slice(0, index + 1) : [...messages],
        plan: { documentType: longDocumentType(skill), stage: "DRAFT", longDocumentId },
        route: automaticSkills ? "AUTO" : choosePrimaryRoute(answer.content, routes, skills, []) ?? "AUTO",
        attachments: documentAttachments
      });
    } finally {
      setExecuting(false);
      setExecutionStage("");
    }
  }

  async function executeMessage(
    plain: string,
    options: { acceptUnverified?: boolean; autoStep?: number; autoMeta?: string; fromComposer?: boolean; finalPleadingExport?: boolean; afterLogin?: boolean; switchTo?: { action: DeterministicActionId; label: string } } = {}
  ): Promise<void> {
    if (sendingMessage.current || creatingCase.current || caseBusy || caseTarget.current !== caseId) return;
    sendingMessage.current = true;
    try {
      await executeCaseMessage(plain, options);
    } finally {
      sendingMessage.current = false;
    }
  }

  async function executeCaseMessage(
    plain: string,
    options: { acceptUnverified?: boolean; autoStep?: number; autoMeta?: string; fromComposer?: boolean; finalPleadingExport?: boolean; afterLogin?: boolean; switchTo?: { action: DeterministicActionId; label: string } } = {}
  ): Promise<void> {
    const trimmed =
      plain.trim();
    if (
      executing ||
      !trimmed ||
      !caseId ||
      !threadReady ||
      !isCurrentThreadCase() ||
      !canWriteCase(selectedCase) ||
      !runtimeOnline ||
      !model
    ) return;
    // Plik w kolejce (przetwarzany, czeka na decyzję albo z błędem odczytu) nie trafiłby do
    // wiadomości: model odpowiadałby bez niego ("nie widzę wyroku"). Najpierw decyzja o pliku.
    // The same for a file of the case added from the chat and not yet chosen: the model answered that there was no
    // document (live test 2026-12-26). "Później" under the file lets the message go without it.
    const held = heldMessageReason(
      documentDropQueue.files,
      documentStaging.items,
      options.fromComposer ? filesToDecide.map((file) => file.filename) : []
    );
    if (held) {
      heldNotice.current = held;
      setExecutionError(held);
      return;
    }
    saveLastUsedModel(user.userId, { provider, model });
    const userCaseLaw = await attachUserCaseLaw(trimmed);
    if (!isCurrentThreadCase() || caseTarget.current !== caseId) return;
    const sendAttachments = userCaseLaw.reduce((list, item) => upsertAttachment(list, item), documentAttachments);

    if (
      conversationIsNew &&
      workMode === "MECHANICAL" &&
      !deterministicAction
    ) {
      setExecutionError(
        t("Tryb mechaniczny: wybierz skill wykonawczy albo przełącz na tryb automatyczny.")
      );
      return;
    }

    const route =
      automaticSkills
        ? "AUTO"
        : choosePrimaryRoute(
            trimmed,
            routes,
            skills,
            []
          );
    if (!route) {
      setExecutionError(
        t("Nie udało się wybrać dziedziny głównej dla tej wiadomości.")
      );
      return;
    }

    const priorMessages =
      messages;
    const userMessage:
      CaseChatMessage = {
        id: messageId(),
        role: "user",
        content: trimmed,
        ...(options.autoMeta
          ? { meta: options.autoMeta }
          : conversationIsNew
            ? {
                meta:
                  deterministicActionMeta(
                    deterministicAction
                  )
              }
            : options.switchTo
              ? { meta: t("{action} | Przełączono na: {label}", { action: deterministicActionMeta(options.switchTo.action), label: options.switchTo.label }) }
              : {})
      };
    // A message the user sends starts a new chain of automatic steps.
    if (options.autoStep === undefined) autoStopRef.current = false;

    // Optimistic UI: move the message into the thread immediately. Provider
    // login/model startup/repair happens only after the user sees what was sent.
    setMessages((current) => [
      ...current,
      userMessage
    ]);
    const executionCaseId =
      caseId;
    const automaticName =
      conversationIsNew && selectedCase
        ? nameCaseFromQuestion(selectedCase, trimmed)
        : null;

    setQuery((current) => current.trim() === trimmed ? "" : current);
    setExecuting(true);
    setExecutingCaseId(executionCaseId);
    setExecutionStage(
      t("Przygotowanie sesji")
    );
    setExecutionError("");
    setExecutionDiagnostic(null);
    setGeneratedDocumentMessage("");
    // A new message supersedes a pending choice for an earlier one.
    setContractModeRequest(null);
    setWorkflowRecoveryRequest(null);

    let failedBeforeSending = false;
    let endTurn: (() => void) | undefined;
    try {
      // Three matters at work already: this message waits for its turn; "Zatrzymaj" gives it back.
      if (parallel) {
        const wait = new AbortController();
        if (parallel.turns.full()) {
          setExecutionStage(t("Czeka na swoją kolej: pracują już trzy inne sprawy"));
          waitingTurnRef.current = wait;
          setRunningExecution("waiting");
        }
        try {
          endTurn = await parallel.turns.take(wait.signal);
        } catch (error) {
          failedBeforeSending = true;
          throw error;
        } finally {
          waitingTurnRef.current = null;
          setRunningExecution(null);
        }
      }
      // "daj mi pismo", "wygeneruj to w docx" after an answer that is itself a letter: the file of
      // that answer, mechanically, not a new letter the model would write again.
      const lastAnswer = [...priorMessages].reverse().find((item) => item.role === "assistant");
      if (directDocumentRequest(trimmed) && caseId && lastAnswer?.answerDocument && refersToLastAnswer(trimmed)) {
        await createLetterFile({
          executionCaseId,
          context: priorMessages,
          plan: {
            documentType: "letter",
            stage: /⬛|\[UZUPEŁNIJ|\[NIEWERYFIKOWANE/u.test(lastAnswer.content) ? "DRAFT" : "FINAL",
            source: "ANSWER",
            answerSessionId: lastAnswer.answerDocument.sessionId
          },
          route,
          attachments: sendAttachments
        });
        return;
      }
      let readyAccount =
        accountAuthenticated;
      if (
        isAccountPrimarySource(
          provider
        ) &&
        !readyAccount
      ) {
        setExecutionStage(
          t("Łączenie konta modelu")
        );
        const connected =
          await connectProviderAccount();
        if (!connected) {
          throw new Error(
            accountSession?.installed ===
              false
              ? "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
              : user.appRole === "ADMIN"
                ? "ACCOUNT_SESSION_LOGIN_NOT_CONFIRMED"
                : "ACCOUNT_SESSION_LOGIN_ADMIN_REQUIRED"
          );
        }
        readyAccount = true;
      }

      if (
        !canExecutePrimaryModel(
          providerConfigured,
          model,
          readyAccount
        )
      ) {
        throw new Error(
          "PRIMARY_MODEL_NOT_READY"
        );
      }

      setExecutionStage(
        provider === "local"
          ? t("Przygotowanie modelu lokalnego")
          : t("Sprawdzanie gotowości modelu")
      );
      const localPreparationError =
        await prepareLocalPrimaryModel();
      if (localPreparationError) {
        failedBeforeSending = true;
        throw new Error(
          localPreparationError
        );
      }

      // The first message never makes a file: there is no document yet and no data for one. Its
      // skill answers in the chat, asks for what is missing, and its file follows.
      const documentRequest =
        options.finalPleadingExport ||
        priorMessages.some((item) => item.role === "assistant")
          ? directDocumentRequest(trimmed)
          : null;
      if (
        documentRequest &&
        caseId
      ) {
        setExecutionStage(
          t("Tworzenie dokumentu i weryfikacja źródeł")
        );
        // A pleading not yet written by the case's pipeline goes to that pipeline
        // (the chat below) instead of a file without HYBRID-VAL.
        const generated =
          await generateWithSteps(
            executionCaseId,
            {
              query:
                buildSkillSelectionEnvelope(
                  conversationForProvider(
                    priorMessages,
                    trimmed,
                    conversationChars
                  ),
                  automaticSkills,
                  [],
                  manualSkills === null
                    ? null
                    : manualSkillSelection
                ),
              provider:
                runtimeProvider,
              model,
              primarySkill:
                route,
              mode:
                "PRAWNIK",
              format:
                documentRequest
                  .format,
              documentType:
                documentRequest
                  .documentType,
              styleProfile:
                "lex-classic-clean-v1",
              attachments:
                sendAttachments,
              ...(firmTemplateIds.length > 0
                ? { firmTemplates: firmTemplateIds }
                : {}),
              ...(options.acceptUnverified ? { acceptUnverified: true } : {}),
              filename:
                (
                  documentRequest.documentType ===
                    "letter"
                    ? "LexMachina-pismo"
                    : documentRequest.documentType ===
                        "pleading"
                      ? "LexMachina-pismo-procesowe"
                      : documentRequest.documentType ===
                          "contract"
                        ? "LexMachina-umowa"
                        : documentRequest.documentType ===
                            "opinion"
                          ? "LexMachina-opinia"
                          : documentRequest.documentType ===
                              "report"
                            ? "LexMachina-raport"
                            : "LexMachina-dokument"
                ) +
                "." +
                documentRequest.format
            }
          ).catch((error: unknown) => {
            // The server's router decides that the letter is a court pleading ("odwołanie" from a
            // ZUS decision goes to the labour court), whatever kind the words of the request named:
            // the chat below offers the pleading pipeline. Before, a request typed "other" got
            // "Nie udało się wykonać tego etapu pracy" (test 500, C03-016).
            if (
              error instanceof ApiError &&
              error.code === "PROCESS_PLEADING_PIPELINE_REQUIRED"
            ) {
              return null;
            }
            // A contract, chronology, court analysis and the other workflows with saved
            // checkpoints write their document in the chat pipeline (mode first).
            if (error instanceof ApiError && (error.code === "WORKFLOW_PIPELINE_REQUIRED" || error.code === "DOCUMENT_CONVERSATION_REQUIRED")) {
              return null;
            }
            throw error;
          });
        if (generated) {
          // The document with the case's data at once (no password): the file is saved now
          // (a one-time ticket); the card keeps the placeholder version for the preview,
          // the editor and another restoration.
          let savedFinal: string | null = null;
          if (generated.deanonymized && generated.downloadTicket) {
            const blob = await downloadSensitiveArtifact(generated.downloadTicket.ticketId);
            savedFinal = (await downloadBlob(blob, generated.artifact.filename, { oneTime: true })) || generated.artifact.filename;
          }
          const downloadedFinal =
            generated
              .readyForDownload ===
              true && !generated.deanonymized;

          // A pleading still in its pipeline: "ready, use Deanonimizuj" was refused by the server.
          const pleadingDraft = generated.processDocumentStatus === "DRAFT";
          // The document is shown in the chat as a card (download, preview, open in
          // Word, machine deanonymization) instead of being saved without asking.
          const generatedDocument = generated.deanonymized
            ? {
                artifactId: generated.deanonymized.tokenizedArtifactId,
                filename: generated.artifact.filename,
                format: generated.format,
                tokenized: true
              }
            : {
                artifactId: generated.artifact.artifactId,
                filename: generated.artifact.filename,
                format: generated.format,
                tokenized: !downloadedFinal,
                ...(pleadingDraft ? { stage: "DRAFT" as const } : {})
              };
          const toCheck = (generated.deanonymized?.restorations ?? []).filter((item) => item.status !== "ok").length;

          if (
            activeCaseIdRef.current ===
              executionCaseId
          ) {
            if (options.finalPleadingExport) {
              setGuidePleadingArtifact({ caseId: executionCaseId, artifactId: generatedDocument.artifactId });
              if (savedFinal) guideSignal("pleading-file-downloaded");
            }
            setPendingFinalDocument(null);
            setMessages(
              (
                current
              ) => [
                ...current,
                {
                  id:
                    messageId(),
                  role:
                    "assistant",
                  content:
                    (savedFinal
                      ? "Dokument " +
                        documentRequest.format.toUpperCase() +
                        t(" z danymi osobowymi zapisano: ") +
                        savedFinal +
                        "." +
                        (toCheck ? t(" Formy do sprawdzenia: {toCheck} - użyj podglądu w karcie.", { toCheck: toCheck }) : "") +
                        t(" Karta poniżej: wersja z symbolami (podgląd, edycja, ponowne przywrócenie danych).")
                      : pleadingDraft
                      ? t("Szkic pisma jako plik .docx jest poniżej. Po zakończeniu kolejnych etapów powstanie wersja gotowa.")
                      : downloadedFinal
                      ? "Gotowy dokument " +
                        documentRequest.format.toUpperCase() +
                        t(" jest poniżej: pobierz go, obejrzyj podgląd albo otwórz w edytorze.")
                      : "Dokument " +
                        documentRequest.format.toUpperCase() +
                        t(" jest gotowy w wersji z symbolami danych osobowych. Użyj „Deanonimizuj”, aby Lex Machina maszynowo przywróciła dane z klucza sprawy.")) +
                    documentWarningsText(generated.warnings) + letterheadText(generated.letterhead),
                  meta:
                    "dokument: " +
                    generated
                      .artifact
                      .filename,
                  generatedDocument
                }
              ]
            );
            setGeneratedDocumentMessage("");
            setWorkspaceRefresh(
              (value) =>
                value + 1
            );
          }
          return;
        }
      }

      setExecutionStage(
        selectedFileCount > 0
          ? t("Wysyłanie {selectedFileCount} {value} do modelu · analiza prawna i weryfikacja źródeł", { selectedFileCount: selectedFileCount, value: selectedFileCount === 1 ? "pliku" : "plików" })
          : developerMode ? t("Analiza prawna, routing i weryfikacja źródeł") : t("Analiza prawna i weryfikacja źródeł")
      );
      setLastDelivery(null);
      const executionId =
        newExecutionId();
      runningExecutionRef.current = executionId;
      setRunningExecution(executionId);
      setStopRequested(false);
      lastDraftRef.current = "";
      const stopDraftPolling =
        startDraftPolling(
          executionId,
          (text) => {
            if (text) lastDraftRef.current = text;
            liveTurn.update({ draft: text });
          },
          DRAFT_POLL_MS,
          getSessionProgress,
          (steps) => liveTurn.update({ steps }),
          (reconnectIn) => liveTurn.update({ reconnectIn })
        );
      // The images go with this message only. They leave the composer once the message was
      // executed: a turn refused first (live C02-004: the pleading pipeline had to be started,
      // the message is sent again) keeps them for the retry instead of losing the scan.
      const sentImages = directImages;
      const result = await executeSession({
        query: buildSkillSelectionEnvelope(
          conversationForProvider(
            priorMessages,
            trimmed,
            conversationChars
          ),
          automaticSkills,
          [],
          manualSkills === null
            ? null
            : manualSkillSelection
        ),
        provider: runtimeProvider,
        model,
        auxiliaryText:
          trimmed,
        primarySkill: route,
        mode: "PRAWNIK",
        effort: modelEffort,
        ...(answerScope === "AUTO" ? {} : { answerScope }),
        ...(sendAttachments.length > 0
          ? {
              attachments: sendAttachments,
              evidenceImages: imagesWithText ? "all" as const : "photos" as const
            }
          : {}),
        ...(sentImages.length > 0
          ? { directImages: sentImages.map(({ name, mediaType, data }) => ({ name, mediaType, data })) }
          : {}),
        ...(firmTemplateIds.length > 0
          ? { firmTemplates: firmTemplateIds }
          : {}),
        knowledge: {
          caseId,
          includeCase: includeCaseKnowledge && canReadCaseOriginals && !selectedCase?.archivedAt,
          includeFirm: includeFirmKnowledge && canReadFirmOriginals,
          firmSelection,
          limit: 8
        }
      }, executionId).finally(
        stopDraftPolling
      ) as ExtendedExecution;
      if (result.status !== "BLOCKED" && activeCaseIdRef.current === executionCaseId) guideSignal("message-accepted");
      if (sentImages.length) setDirectImages((current) => withoutSentImages(current, sentImages));
      // Not with a local model: another prompt would push the conversation out of its memory.
      if (automaticName && provider !== "local" && result.status !== "BLOCKED") {
        void automaticName
          .then((currentName) => currentName === null ? null : titleCaseFromQuestion(executionCaseId, { question: trimmed, currentName, provider: runtimeProvider, model }))
          .then((titled) => { if (titled?.renamed) updateRenamedMatter(titled.renamed); })
          .catch(() => undefined);
      }
      // The answer updated the matter's memory (provisions, summary).
      setMemoryRefresh((value) => value + 1);

      setExecutionStage(
        t("Finalizacja odpowiedzi")
      );
      if (result.context?.documents?.length) {
        setLastDelivery({
          documents: result.context.documents,
          names: Object.fromEntries(
            result.context.documents.map((document) => [
              document.documentId,
              fileLabel(document.documentId, document.title)
            ])
          )
        });
      }
      if (result.processWorkflow || result.workflowLane?.workflow === "PROCESS_PLEADING_V1") {
        setProcessWorkflowVisible(true);
        setProcessWorkflowRefresh(
          (value) => value + 1
        );
      }
      const answerMessage =
        executionMessage(
          result,
          route
        );
      if (
        activeCaseIdRef.current ===
          executionCaseId
      ) {
        setMessages((current) => [
          ...current,
          answerMessage
        ]);
        setSkillSwitchOffer(result.skillSwitch ? { caseId: executionCaseId, offer: result.skillSwitch } : null);
      }

      // Checkpoint workflows go on by themselves; the thread names the next step.
      const autoProgress = workflowProgress(result);
      const closedKey = closedStepsKey(executionCaseId, autoProgress);
      const autoDecision = autoAdvanceDecision(
        result,
        workflowClosedRef.current[closedKey] ?? null,
        options.autoStep ?? 0,
        options.autoMeta
      );
      if (autoProgress) workflowClosedRef.current[closedKey] = autoProgress.closed;
      const autoNote = autoAdvanceNote(result, autoDecision, !developerMode);
      const decisionStep = !autoDecision.advance && autoDecision.reason === "WAITING_FOR_USER" ? pleadingDecision(result) : null;
      setPleadingDecisionOffer(decisionStep && canWriteCase(selectedCase) ? { caseId: executionCaseId, ...decisionStep } : null);
      if (autoNote && activeCaseIdRef.current === executionCaseId) {
        setMessages((current) => [...current, { id: messageId(), role: "system", content: autoNote }]);
      }
      if (autoDecision.advance && !autoStopRef.current && activeCaseIdRef.current === executionCaseId) {
        setAutoNext({ caseId: executionCaseId, text: autoDecision.message, meta: autoDecision.meta, step: (options.autoStep ?? 0) + 1 });
      }
      // Data in stages: the pages the model's window left out this turn are sent in the next turn by
      // the chat itself (user, 2026-11-17: "rozdzielana informacją o dosłaniu w kolejnym etapie"),
      // while each turn reads more of them; it stops when a turn read nothing new.
      if (!autoDecision.advance && !autoStopRef.current && activeCaseIdRef.current === executionCaseId && answerMessage.documentAnalysis) {
        const left = unfinishedDocuments([...priorMessages, answerMessage]);
        const leftPages = left.reduce((sum, item) => sum + item.missing.reduce((pages, [start, end]) => pages + end - start + 1, 0), 0);
        const before = pagesLeftRef.current[executionCaseId];
        const step = (options.autoStep ?? 0) + 1;
        if (left.length && step <= AUTO_ADVANCE_MAX_STEPS && (before === undefined || leftPages < before)) {
          pagesLeftRef.current[executionCaseId] = leftPages;
          const first = left[0]!;
          setMessages((current) => [
            ...current,
            { id: messageId(), role: "system", content: t("Dane w etapach: zostało {pages} stron do przeczytania; dosyłam kolejną porcję automatycznie.", { pages: leftPages }) }
          ]);
          setAutoNext({
            caseId: executionCaseId,
            text: finishAnalysisMessage(fileLabel(first.documentId, first.title), first),
            meta: `automatycznie · dosłanie stron · ${fileLabel(first.documentId, first.title)}`,
            step
          });
        } else {
          delete pagesLeftRef.current[executionCaseId];
        }
      }

      // Letter workflows end with a file, like a document artifact: after each
      // completed cycle a draft .docx, and the finished document at the end
      // (simple letter: all gates passed; process pleading: FINAL status).
      // AUTO answered a court pleading without its pipeline: the pipeline (which makes
      // the file itself) is offered at once, continuing this request.
      // The runtime answered without the case's finished workflow (workflow-lane.ts): its reset is
      // offered under the answer, and the message goes again in the new stage.
      const answeredRecovery = laneRecovery(result.workflowLane);
      if (answeredRecovery && canWriteCase(selectedCase)) {
        setWorkflowRecoveryRequest({ caseId: executionCaseId, text: trimmed, messageId: `lane-${userMessage.id}`, recovery: answeredRecovery });
      }
      // The runtime set the contract mode from the request: another mode can be chosen.
      if (result.workflowLane?.action === "STARTED" && result.workflowLane.contractMode && canWriteCase(selectedCase)) {
        setContractModeRequest({ caseId: executionCaseId, text: trimmed, messageId: `mode-${userMessage.id}`, suggested: result.workflowLane.contractMode, setByServer: true });
      }
      if (!result.workflowLane && pleadingPipelineNeeded(result) && canWriteCase(selectedCase)) {
        setWorkflowRecoveryRequest({
          caseId: executionCaseId,
          // Kept in Polish: a message the runtime and the model read as an instruction.
          text: "Rozpocznij proces przygotowania pisma procesowego dla tej sprawy zgodnie z moją wcześniejszą prośbą.",
          messageId: `pipeline-${userMessage.id}`,
          recovery: { kind: "process-start", acceptOnly: false }
        });
      }
      const letterPlan = letterDocumentPlan(result);
      if (letterPlan && canWriteCase(selectedCase)) {
        await createLetterFile({
          executionCaseId,
          context: [...priorMessages, { id: messageId(), role: "user", content: trimmed }, answerMessage],
          plan: letterPlan,
          route,
          attachments: sendAttachments
        });
      }
    } catch (error) {
      const code =
        error instanceof ApiError
          ? error.code
          : error instanceof Error
            ? error.message
            : String(error);
      const loginExpired = isAccountPrimarySource(provider) && accountLoginExpired(code, error instanceof ApiError ? error.reason : undefined);
      const reason = loginExpired
        ? "ACCOUNT_SESSION_AUTH_EXPIRED"
        : error instanceof ApiError
          ? error.reason
          : undefined;
      // The provider refused the login: sign in first, then the same message goes again by itself, once
      // (user 2026-12-24). A saved OAuth token would still be used after a login, so it has to be replaced.
      if (loginExpired && !options.afterLogin && user.appRole === "ADMIN" && !accountSession?.oauthTokenConfigured) {
        setExecutionStage(t("Logowanie wygasło: zaloguj się w otwartym oknie, a wiadomość wyślemy ponownie"));
        if ((await connectProviderAccount()) && activeCaseIdRef.current === executionCaseId) {
          lastDraftRef.current = "";
          setMessages((current) => current.filter((message) => message.id !== userMessage.id));
          setLoginRetry({ caseId: executionCaseId, text: trimmed, messageId: userMessage.id, options: { ...options, afterLogin: true } });
          return;
        }
      }
      // A plain analysis request sets the analysis mode itself and goes again.
      const automaticMode = code === "CONTRACT_STATE_REQUIRED" ? automaticContractMode(trimmed) : null;
      let contractModeSet = false;
      if (automaticMode) {
        try {
          await initializeContractAnalysisWorkflow(executionCaseId, automaticMode);
          contractModeSet = true;
        } catch (initError) {
          contractModeSet = initError instanceof ApiError && initError.code === "CONTRACT_STATE_EXISTS";
        }
      }
      if (contractModeSet) {
        setMessages((current) => current.filter((message) => message.id !== userMessage.id));
        setContractRetry({ text: trimmed, messageId: userMessage.id });
        setGeneratedDocumentMessage(t("Ustawiono tryb „Analiza umowy” dla tej sprawy; wiadomość wysłana ponownie."));
        return;
      }
      if (code === "CONTRACT_STATE_REQUIRED") {
        setContractModeRequest({
          caseId: executionCaseId,
          text: trimmed,
          messageId: userMessage.id,
          suggested: suggestedContractMode(trimmed)
        });
      }
      if (error instanceof ApiError && error.draftAvailable && exportBlockedMessage(error)) {
        setUnverifiedDraftRequest({ caseId: executionCaseId, text: trimmed, messageId: userMessage.id });
      }
      const startDeclined = declinesProcessStart(code, trimmed);
      const recovery = startDeclined ? null : workflowRecovery(code, reason);
      if (recovery) {
        setWorkflowRecoveryRequest({
          caseId: executionCaseId,
          text: trimmed,
          messageId: userMessage.id,
          recovery,
          ...(options.switchTo ? { switchTo: options.switchTo } : {})
        });
      }
      if (
        code.startsWith(
          "PROCESS_PLEADING_"
        )
      ) {
        setProcessWorkflowVisible(true);
        setProcessWorkflowRefresh(
          (value) => value + 1
        );
      }
      const friendly =
        code === "EXECUTION_CANCELLED"
          ? t("Odpowiedź zatrzymana.")
          : exportBlockedMessage(error) ??
        (loginExpired
          ? providerFailureMessage(provider, reason, undefined)
        : code ===
          "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
          ? t("Tryb konta wymaga oficjalnego klienta dostawcy zainstalowanego osobno. Otwórz Ustawienia → Modele i AI, zainstaluj klienta albo przełącz źródło na API.")
        : code ===
            "ACCOUNT_SESSION_LOGIN_NOT_CONFIRMED"
          ? t("Nie udało się potwierdzić logowania do wybranego konta. Zakończ oficjalne logowanie w widocznym terminalu lub przeglądarce i spróbuj ponownie.")
        : code ===
            "ACCOUNT_SESSION_LOGIN_ADMIN_REQUIRED"
          ? t("Wybrane konto dostawcy nie jest zalogowane. Połączenie konta wymaga administratora aplikacji.")
        : code ===
            "PRIMARY_MODEL_NOT_READY"
          ? t("Wybrany model nie jest jeszcze gotowy do użycia.")
        : code === "PROVIDER_NOT_CONFIGURED"
          ? t("Brak lokalnego klucza API dla wybranego dostawcy.")
          : code === "CHAT_PRIVACY_GATE_FAILED"
            ? t("Lokalna pseudonimizacja nie mogła się wykonać, więc zapytanie zostało zatrzymane przed wysłaniem do modelu. Sprawdź lokalną usługę prywatności w panelu Utrzymanie.")
          : code === "LOCAL_MODEL_EXECUTION_FAILED"
            ? localModelFailureMessage(
                reason
              ) +
              (reason === "LOCAL_MODEL_INFERENCE_FAILED" &&
              error instanceof ApiError &&
              error.description
                ? t(" Szczegóły: {value}", { value: error.description.slice(0, 300) })
                : "")
          : code === "PROVIDER_EXECUTION_FAILED"
            ? provider === "local"
              ? localModelFailureMessage(
                  reason
                )
              : providerFailureMessage(
                  provider,
                  reason,
                  error instanceof ApiError
                    ? error.description
                    : undefined
                )
          : code ===
              "AUTO_ROUTING_FAILED"
            ? reason === "AUTO_ROUTING_NO_DOMAIN_CANDIDATES"
              ? t("Automatyczny wybór dziedziny nie ma z czego wybierać: w ustawieniach wyłączono wszystkie dziedziny prawa. Włącz co najmniej jedną dziedzinę albo wybierz ją ręcznie i wyślij wiadomość ponownie.")
              : t("Automatyczny wybór dziedziny prawa nie powiódł się. Wybierz dziedzinę ręcznie i wyślij wiadomość ponownie.")
          : code === "WORKFLOW_AUDIT_UNAVAILABLE"
            ? t("Zapis śladu kontroli etapu jest teraz niedostępny. Wyślij wiadomość ponownie za chwilę albo uruchom aplikację ponownie.")
          : code === "DOCUMENT_CITATION_SOURCE_CHANGED" || code === "DOCUMENT_CITATION_SOURCE_UNAVAILABLE"
            ? t("Nie udało się potwierdzić, że cytowane fragmenty dokumentów sprawy są aktualne (dokument zmieniony albo niedostępny). Sprawdź dokument w aktach sprawy i wyślij wiadomość ponownie.")
          : /_STATE_CONFLICT$/.test(code)
            ? t("W tym czasie zmieniono stan tej pracy (np. w innym oknie). Wyślij wiadomość ponownie.")
          : code ===
              "LEGAL_WORKFLOW_EXECUTION_FAILED"
            ? reason === "CRIMINAL_QUALIFIER"
                ? t("Odpowiedź w sprawie karnej wymaga zastosowania kwalifikatora karnomaterialnego, a model go nie zastosował. Zadaj pytanie ponownie.")
            : reason
              ? t("Proces prawny zatrzymał wykonanie na etapie: {reason}.", { reason })
              : t("Proces prawny zatrzymał wykonanie.")
            : code === "DOCUMENT_NOT_REVIEWED"
              ? t("Dokument nie jest zatwierdzony po podglądzie. Otwórz go w aktach sprawy („Podgląd i zatwierdzenie”), sprawdź i zatwierdź - wtedy trafi do modelu.")
            : code === "DOCUMENT_ATTACHMENT_RESOLUTION_FAILED"
              ? t("Nie udało się bezpiecznie dołączyć wybranych fragmentów dokumentu.")
              : code === "CONTRACT_STATE_REQUIRED"
                ? t("Analiza umowy wymaga jednorazowego wyboru trybu dla tej sprawy. Wybierz go poniżej — wiadomość zostanie wysłana ponownie.")
              : code === "CONTRACT_CASE_REQUIRED"
                ? t("Analiza umowy musi być powiązana z jedną aktywną sprawą (dołącz plik ze sprawy).")
              : code === "CONTRACT_ALREADY_COMPLETE"
                ? t("Analiza umowy w tej sprawie została już zakończona. Możesz rozpocząć nowy etap poniżej — wiadomość zostanie wysłana ponownie.")
              : code === "PROCESS_PLEADING_STATE_REQUIRED"
                ? t("Pismo procesowe powstaje w procesie etapowym sprawy (etapy, HYBRID-VAL przed plikiem .docx). Uruchom go poniżej — wiadomość zostanie wysłana ponownie.")
                : startDeclined
                  ? t("Pisma nie rozpoczynam — tak brzmi Twoja odpowiedź. Napisz, jakie masz wątpliwości albo czego brakuje; start zaakceptujesz odpowiedzią „a” albo „tak”.")
                : code === "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED"
                  ? t("Proces przygotowania pisma procesowego czeka na Twoją akceptację startu. Zaakceptuj go poniżej — wiadomość zostanie wysłana ponownie.")
                  : code === "PROCESS_PLEADING_CONFIRMATION_REQUIRED"
                    ? t("Pismo czeka na potwierdzenie bieżącego etapu: napisz „tak” albo co poprawić, albo użyj przycisku w panelu pisma. Plik powstaje po zamknięciu wszystkich etapów.")
                    : code === "PROCESS_PLEADING_CASE_REQUIRED"
                      ? t("Pismo procesowe musi być powiązane z aktywną sprawą.")
                      : code === "PROCESS_PLEADING_ALREADY_FINAL"
                        ? t("Pismo procesowe tej sprawy ma już wersję końcową (FINAL). Możesz rozpocząć nowe pismo poniżej — wiadomość zostanie wysłana ponownie.")
                        : code.startsWith("PROCESS_PLEADING_")
                          ? t("Proces przygotowania pisma procesowego zatrzymał wykonanie: {code}", { code })
                          : code === "COURT_ANALYSIS_CASE_REQUIRED"
                            ? t("Analiza sądowa musi być powiązana z aktywną sprawą.")
                            : code === "COURT_ANALYSIS_ALREADY_COMPLETE"
                              ? t("Analiza sądowa tej sprawy została już zakończona. Możesz rozpocząć nową poniżej — wiadomość zostanie wysłana ponownie.")
                              : code.startsWith("COURT_ANALYSIS_")
                                ? t("Proces analizy sądowej zatrzymał wykonanie: {code}", { code })
                              : code === "CHRONOLOGY_CASE_REQUIRED"
                                ? t("Chronologia musi być powiązana z jedną aktywną sprawą.")
                              : code === "CHRONOLOGY_ALREADY_COMPLETE"
                                ? t("Chronologia tej sprawy jest już zakończona. Możesz rozpocząć nową poniżej — wiadomość zostanie wysłana ponownie.")
                              : code.startsWith("CHRONOLOGY_")
                                ? t("Proces chronologii sprawy zatrzymał wykonanie: {code}", { code })
                              : code === "ORDERED_WORKFLOW_ALREADY_COMPLETE"
                                ? t("Ten etap pracy ze sprawą (analiza dowodów lub przesłuchanie) jest już zakończony. Możesz rozpocząć nowy poniżej — wiadomość zostanie wysłana ponownie.")
                              : code === "ORDERED_WORKFLOW_CASE_REQUIRED"
                                ? t("Analiza dowodów musi być powiązana z jedną aktywną sprawą (dołącz pliki ze sprawy).")
                              : code.startsWith("ORDERED_WORKFLOW_")
                                ? t("Proces sprawy zatrzymał wykonanie: {code}", { code })
                                : code.startsWith(
                                    // Kept in Polish: the runtime's error text.
                                    "Nie udało się uruchomić lokalnego modelu"
                                  ) ||
                                  code.startsWith(
                                    "Lokalny model wymaga naprawy profilu"
                                  )
                                  ? code
                                  : `Nie udało się wykonać sesji: ${code}`);
      if (options.fromComposer && failedBeforeSending && activeCaseIdRef.current === executionCaseId) {
        setQuery((current) => current || plain);
        setMessages((current) => current.filter((message) => message.id !== userMessage.id));
      }
      // A stop the user asked for is no error to show in red.
      if (code !== "EXECUTION_CANCELLED") setExecutionError(friendly);
      setExecutionDiagnostic({
        friendly,
        code,
        ...(error instanceof ApiError
          ? {
              status:
                error.status,
              ...(error.reason
                ? {
                    reason:
                      error.reason
                  }
                : {}),
              ...(error.description
                ? {
                    description:
                      error.description
                  }
                : {}),
              ...(error.stage
                ? {
                    stage:
                      error.stage
                  }
                : {}),
              ...(error.trace
                ? {
                    trace:
                      error.trace
                  }
                : {})
            }
          : {
              description:
                error instanceof Error
                  ? `${error.name}: ${error.message}`
                  : String(error)
            })
      });
      // What the model had written before the failure or the interruption stays in the chat as
      // a working draft (user, 2026-11-17: the text was lost on an interruption).
      const keptDraft = lastDraftRef.current.trim();
      lastDraftRef.current = "";
      setMessages((current) => [
        ...current,
        ...(keptDraft
          ? [
              {
                id: messageId(),
                role: "assistant" as const,
                content: `${t("Tura przerwana przed zakończeniem: poniżej tekst, który model zdążył napisać (roboczy, bez kontroli końcowej).")}\n\n${keptDraft}`
              }
            ]
          : []),
        {
          id: messageId(),
          role: "system",
          content:
            friendly,
          plainContent: plainErrorMessage(code, friendly, reason)
        }
      ]);
    } finally {
      endTurn?.();
      runningExecutionRef.current = null;
      setRunningExecution(null);
      setStopRequested(false);
      // Restore the persistent DR bridge after a zero-selection turn.
      if (
        allowedDomains !== null &&
        allowedDomains.length === 0
      ) {
        setAllowedDomainSkills([]);
      }
      setExecuting(false);
      setExecutingCaseId(null);
    }
  }

  // Step 1: the session's grant -> restored text with every value marked.
  async function reviewPendingDocument(): Promise<void> {
    if (
      !canReadCaseOriginals ||
      !pendingFinalDocument ||
      finalDocumentBusy
    ) {
      return;
    }
    setFinalDocumentBusy(true);
    setExecutionError("");
    try {
      const intent = await createDeanonymizationIntent(
        pendingFinalDocument.caseId,
        pendingFinalDocument.artifactId
      );
      // The signed-in session's grant: no second password (the chat shows the data too).
      const authorized = await reauthorizeDeanonymization(
        intent.intent.intentId
      );
      const preview = await previewDeanonymization(
        authorized.grant.grantId
      );
      setFinalReview({
        grantId: authorized.grant.grantId,
        preview,
        overrides: {}
      });
    } catch (error) {
      setExecutionError(
        error instanceof Error
          ? t("Nie udało się przygotować podglądu przywróconych danych: ") + error.message
          : t("Nie udało się przygotować podglądu przywróconych danych.")
      );
    } finally {
      setFinalDocumentBusy(false);
    }
  }

  // Step 2: the reviewed (and corrected) values go into the one-time final file.
  async function finalizePendingDocument(): Promise<void> {
    if (!pendingFinalDocument || !finalReview || finalDocumentBusy) {
      return;
    }
    setFinalDocumentBusy(true);
    setExecutionError("");
    try {
      const final = await finalizeDeanonymization(
        finalReview.grantId,
        "LexMachina-final." + pendingFinalDocument.format,
        finalReview.overrides
      );
      if (!final.downloadTicket) {
        throw new Error("SENSITIVE_DOWNLOAD_TICKET_MISSING");
      }
      const blob = await downloadSensitiveArtifact(
        final.downloadTicket.ticketId
      );
      const savedPath = await downloadBlob(blob, final.artifact.filename, { oneTime: true });
      const corrected = Object.keys(finalReview.overrides).length;
      setPendingFinalDocument(null);
      setFinalReview(null);
      setGeneratedDocumentMessage(
        (savedPath
          ? t("Finalny dokument z przywróconymi danymi został zapisany: {savedPath}.", { savedPath: savedPath })
          : t("Finalny dokument z przywróconymi danymi został utworzony i pobrany.")) +
          (corrected > 0 ? t(" Ręczne poprawki: {corrected}.", { corrected: corrected }) : "")
      );
      setWorkspaceRefresh((value) => value + 1);
    } catch (error) {
      setExecutionError(
        error instanceof Error
          ? t("Nie udało się przywrócić danych do finalnego dokumentu: ") +
            error.message +
            (/REAUTH_GRANT_(EXPIRED|ALREADY_USED)/.test(error.message)
              ? t(". Podaj hasło ponownie.")
              : "")
          : t("Nie udało się przywrócić danych do finalnego dokumentu.")
      );
      if (error instanceof Error && /REAUTH_GRANT_(EXPIRED|ALREADY_USED)/.test(error.message)) {
        setFinalReview(null);
      }
    } finally {
      setFinalDocumentBusy(false);
    }
  }

  async function sendMessage(): Promise<void> {
    if (!canSend) return;
    const plain = drafts.get(caseId).trim();
    if (creatingCase.current || sendingMessage.current || caseTarget.current !== caseId) return;
    // No case chosen: the message makes one, named after it, and goes to it at once.
    if (!caseId) {
      try {
        const createdCaseId = await createLocalCase(questionTitle(plain));
        setPendingFirstMessage({ caseId: createdCaseId, text: plain });
      } catch {
        // The unchanged draft can be sent again. The case error explains the failure.
      }
      return;
    }
    await executeMessage(plain, { fromComposer: true });
  }

  function updateRenamedMatter(renamed: CaseListItem): void {
    setCases((current) => current.map((item) => item.caseId === renamed.caseId
      ? { ...item, displayName: renamed.displayName, updatedAt: renamed.updatedAt }
      : item));
    setScheduleRefresh((count) => count + 1);
    setWorkspaceRefresh((count) => count + 1);
  }

  function questionTitle(question: string): string {
    return conversationTitle(question, individual ? t("Nowa rozmowa") : t("Nowa sprawa"));
  }

  // The case takes its name from the first question: its first words at once, the model's title
  // after the answer. A name the user gave stays.
  async function nameCaseFromQuestion(target: CaseListItem, question: string): Promise<string | null> {
    if (target.role !== "OWNER") return null;
    const title = questionTitle(question);
    if (target.displayName === title) return title;
    if (!isDefaultCaseName(target.displayName, [t("Nowa sprawa"), t("Nowa rozmowa")])) return null;
    try {
      updateRenamedMatter(await renameCase(target.caseId, title));
      return title;
    } catch {
      return null;
    }
  }

  async function renameMatter(caseId: string, name: string): Promise<void> {
    updateRenamedMatter(await renameCase(caseId, name));
  }

  async function saveCaseScheduleEvent(): Promise<void> {
    if (
      !selectedCase ||
      !canWriteCase(
        selectedCase
      ) ||
      !scheduleTitle.trim() ||
      !scheduleStartsAt ||
      caseScheduleBusy
    ) {
      return;
    }

    setCaseScheduleBusy(true);
    setCaseScheduleError("");
    try {
      const created =
        await addCaseScheduleEvent(
          selectedCase.caseId,
          {
            kind:
              scheduleKind,
            title:
              scheduleTitle.trim(),
            startsAt:
              scheduleStartsAt,
            ...(scheduleLocation
              .trim()
              ? {
                  location:
                    scheduleLocation
                      .trim()
                }
              : {}),
            ...(scheduleNotes
              .trim()
              ? {
                  notes:
                    scheduleNotes
                      .trim()
                }
              : {})
          }
        );
      setCaseSchedule(
        (current) =>
          [...current, created]
            .sort(
              (
                left,
                right
              ) =>
                left.startsAt
                  .localeCompare(
                    right.startsAt
                  ) ||
                left.createdAt
                  .localeCompare(
                    right.createdAt
                  )
            )
      );
      setScheduleTitle("");
      setScheduleLocation("");
      setScheduleNotes("");
    } catch (error) {
      setCaseScheduleError(
        error instanceof Error
          ? error.message
          : String(error)
      );
    } finally {
      setCaseScheduleBusy(false);
    }
  }

  async function removeCaseScheduleEvent(
    eventId: string
  ): Promise<void> {
    if (
      !selectedCase ||
      !canWriteCase(
        selectedCase
      ) ||
      caseScheduleBusy
    ) {
      return;
    }

    setCaseScheduleBusy(true);
    setCaseScheduleError("");
    try {
      await deleteCaseScheduleEvent(
        selectedCase.caseId,
        eventId
      );
      setCaseSchedule(
        (current) =>
          current.filter(
            (event) =>
              event.eventId !==
                eventId
          )
      );
    } catch (error) {
      setCaseScheduleError(
        error instanceof Error
          ? error.message
          : String(error)
      );
    } finally {
      setCaseScheduleBusy(false);
    }
  }

  async function toggleArchive(): Promise<void> {
    if (!selectedCase) return;
    setCaseBusy(true);
    setCaseError("");
    try {
      if (selectedCase.archivedAt) {
        await unarchiveCase(selectedCase.caseId);
      } else {
        await archiveCase(selectedCase.caseId);
      }
      await refreshCases();
    } catch (error) {
      setCaseError(error instanceof Error ? error.message : String(error));
    } finally {
      setCaseBusy(false);
    }
  }

  async function permanentlyDeleteCase(): Promise<void> {
    if (
      !selectedCase ||
      deletePhrase !== "USUŃ" ||
      !deletePassword
    ) return;
    setCaseBusy(true);
    setCaseError("");
    try {
      await deleteCase(selectedCase.caseId, deletePassword);
      setDeletePhrase("");
      setDeletePassword("");
      await refreshCases();
    } catch (error) {
      setCaseError(error instanceof Error ? error.message : String(error));
    } finally {
      setCaseBusy(false);
    }
  }

  const accountCanLoginInline =
    isAccountPrimarySource(
      provider
    ) &&
    user.appRole === "ADMIN" &&
    accountSession?.installed !== false;

  const assistantCanSend = !modelCatalogLoading && Boolean(model) &&
    (canExecutePrimaryModel(providerConfigured, model, accountAuthenticated) || accountCanLoginInline);
  // Nothing remembered on this device (new browser profile, cleared storage) and the local default
  // cannot answer: a connected account or a configured API key is taken instead of blocking the
  // chat with "Asystent nie jest gotowy" (D14, X P 19/26 test, 2026-12-16).
  const fallbackSourceTried = useRef(false);
  useEffect(() => {
    if (fallbackSourceTried.current || rememberedModel || provider !== "local") return;
    if (runtimeState === "loading" || modelCatalogLoading || assistantCanSend) return;
    const ready = (["anthropic", "openai", "google", "xai"] as const).find((group) =>
      providerAccounts[group]?.authenticated === true || providerConfiguration[group] === true);
    if (!ready) return;
    fallbackSourceTried.current = true;
    setProvider(sourceOfGroup(ready));
  }, [rememberedModel, provider, runtimeState, modelCatalogLoading, assistantCanSend, providerAccounts, providerConfiguration]);
  const onboardingAccess = firstStepsAccess({
    loading: runtimeState === "loading" || modelCatalogLoading,
    runtimeOnline, source: provider, modelId: model,
    modelSelectable: selectedModel?.selectable === true && (provider === "local" || selectedModel.provider === runtimeProvider),
    providerConfigured, accountAuthenticated, localModelReady,
  });
  // Known once every source has answered: an installed local model that has not started yet is an assistant too.
  const noAssistant = runtimeOnline && !hasModel && Object.values(providerAccounts).some(Boolean) && localModelInstalled !== undefined && Object.values(providerConfiguration).every((value) => value !== undefined)
    ? true : hasModel ? false : undefined;
  function chooseOnboardingAccount(source: AccountPrimaryModelSource): void {
    rememberChannel(providerGroupOf(source), "account");
    setProvider(source);
    setProviderApiKeyInput("");
    setProviderKeyMessage("");
    setProviderAccountMessage("");
    setAccountConnectPhase(null);
  }
  const assistantUnavailable = runtimeState !== "loading" && (!runtimeOnline || !modelCatalogLoading && !assistantCanSend);
  const assistantSetupNotice = assistantUnavailable || noAssistant ? (
    <aside className="workspace-setup-note" aria-label={t("Połączenie z asystentem")}>
      <span role="status">{assistantCheckError || (!runtimeOnline
        ? t("Brak połączenia z usługą aplikacji. Sprawdź połączenie ponownie.")
        : developerAllowed
          ? t("Nie połączono gotowego asystenta AI. Połącz konto lub skonfiguruj inny model, aby otrzymywać odpowiedzi.")
          : t("Asystent nie jest gotowy do rozmowy. Poproś administratora o skonfigurowanie połączenia."))}</span>
      {developerAllowed && runtimeOnline ? (
        <Button variant="primary" onClick={() => serverMode ? openAssistantConnection() : document.dispatchEvent(new Event("lex-guide-connect-ai"))}>{serverMode ? t("Ustawienia połączenia") : t("Połącz konto AI")}</Button>
      ) : null}
      <Button data-help-target="assistant-unavailable" variant="secondary" disabled={assistantCheckBusy} onClick={() => void checkAssistantConnection()}>
        {assistantCheckBusy ? t("Sprawdzam połączenie…") : t("Sprawdź połączenie ponownie")}
      </Button>
    </aside>
  ) : null;
  const canSend =
    runtimeOnline &&
    assistantCanSend &&
    hasDraft &&
    threadReady &&
    !executing &&
    !caseBusy &&
    (!caseId || canWriteCase(selectedCase)) &&
    !pendingFirstMessage;
  // While automatic steps run, a written message waits for the running step (one at a time).
  const autoStepsRunning = executing && (messages.at(-1)?.meta ?? "").startsWith("automatycznie") && !autoStopRef.current;
  const canQueueInterjection =
    autoStepsRunning && hasDraft && !queuedInterjection && Boolean(caseId) && canWriteCase(selectedCase);
  function queueInterjection(): void {
    if (!canQueueInterjection || !caseId) return;
    setQueuedInterjection({ caseId, text: drafts.get(caseId).trim() });
    setQuery("");
    setMessages((current) => [
      ...current,
      {
        id: messageId(),
        role: "system",
        content: t("Wtrącenie czeka na koniec bieżącego kroku: pójdzie z następnym krokiem jako jego osobny element, a sprawa zapamięta je dla dalszych kroków.")
      }
    ]);
  }
  // Picked files over the limit or the model window are not a refusal: the server sends what fits
  // (whole parts, in order) and says at the head of the answer what was left out.

  // A stored file of the case processed for the conversation: anonymized (preview) or, after a
  // confirmation, in clear; then attached to the next message.
  function processCaseFileForChat(item: { uploadId: string; filename: string }, keepClear: boolean, confirmed = false): Promise<void> {
    if (!canReadCaseOriginals) return Promise.resolve();
    if (keepClear && !confirmed && !window.confirm(t("„{filename}” trafi do modelu bez anonimizacji, z danymi osobowymi w jawnej postaci. Kontynuować?", { filename: item.filename }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie."))) return Promise.resolve();
    setPickerAnonymizing(item.uploadId);
    setCaseFileErrors(({ [item.uploadId]: _cleared, ...rest }) => rest);
    // Without anonymization only the text is read: no personal-data recognizer runs.
    return withDocumentProgress(item.uploadId, caseId, (progressId) =>
      processStoredCaseFile(caseId, item.uploadId, undefined, progressId, keepClear ? { detect: false } : undefined)
    )
      .then((review) => previewThenFinalize(caseId, review, item.filename, keepClear))
      .then((result) => {
        if (!result) return;
        pickFiles([{ kind: "document", documentId: result.documentId, chunkIndices: result.chunks.map((chunk) => chunk.index) }], true, caseId);
        setChatAddedFiles((current) => current.filter((entry) => entry.uploadId !== item.uploadId));
        setWorkspaceRefresh((value) => value + 1);
      })
      .catch((error) => setCaseFileErrors((current) => ({ ...current, [item.uploadId]: documentFailure(error).message })))
      .finally(() => setPickerAnonymizing(null));
  }

  // All files waiting in the conversation, one after another: each still opens its own preview
  // for approval, but the user no longer clicks file by file (user 2026-12-14: "w czacie nie ma
  // możliwości przetworzenia całości"). One at a time, so the case vault is written in order.
  async function processAllCaseFilesForChat(items: readonly { uploadId: string; filename: string }[], keepClear: boolean): Promise<void> {
    if (!items.length) return;
    if (keepClear && !window.confirm(t("{count} plików trafi do modelu bez anonimizacji, z danymi osobowymi w jawnej postaci. Kontynuować?", { count: items.length }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie."))) return;
    for (const item of items) await processCaseFileForChat(item, keepClear, true);
  }

  // Files waiting for a decision (images: read them or send as an image): shown where the user
  // works - above the message box in the conversation, above the documents in the case files -
  // not at the top of the page, where it went unseen (user 2026-11-17).
  const renderStagingPanel = () =>
    documentStaging.items.length > 0 && (canReadCaseOriginals || !caseId) ? (

          <section className="chat-card-stack chat-document-flow" aria-label={t("Pliki do decyzji")}>
            <Panel as="article">
              <p className="eyebrow">{t("Dodane pliki")}</p>
              <h2>
                {documentStaging.items.length} {t("do decyzji")}
                <InfoTip>
                  {t("OCR nie startuje sam: wybierz sposób dla każdego pliku. AI oznacza model lokalny, tylko do plików. Plik zapisany bez przetwarzania przetworzysz później w zakładce Sprawa.")}
                </InfoTip>
              </h2>
              {documentStaging.rejected > 0 ? (
                <p className="chat-inline-error">
                  {t("Pominięto")} {documentStaging.rejected} {t("plików (puste albo ponad limit")} {MAX_DOCUMENT_DROP_QUEUE}).
                </p>
              ) : null}
              <ul className="chat-file-list">
                {documentStaging.items.map((item) => (
                  <li key={item.id}>
                    <strong>{item.file.name}</strong>
                    <small>
                      {describeDocumentFile(item.file)}
                      {item.status === "SAVING"
                        ? documentProgress[item.id]
                          ? ` · ${progressLabel(documentProgress[item.id]!)}`
                          : t(" · zapisuję i przetwarzam…")
                        : ""}
                      {item.status === "FAILED" ? t(" · nie zapisano: {value}", { value: item.error ?? t("spróbuj ponownie") }) : ""}
                    </small>
                    <span className="chat-file-actions">
                      <SelectField
                        aria-label={t("Sposób przetwarzania: {name}", { name: item.file.name })}
                        value={item.mode}
                        disabled={item.status === "SAVING"}
                        title={processingModesFor(item.file).find((entry) => entry.mode === item.mode)?.title}
                        onChange={(event) =>
                          setDocumentStaging((current) =>
                            setStagedDocumentMode(current, item.id, event.target.value as DocumentProcessingMode)
                          )
                        }
                      >
                        {processingModesFor(item.file).map((entry) => (
                          <option key={entry.mode} value={entry.mode} title={entry.title}>
                            {t(entry.label)}
                          </option>
                        ))}
                      </SelectField>
                      <Button
                        type="button"
                        disabled={item.status === "SAVING" || !caseId}
                        onClick={() => processStagedDocuments([item.id])}
                      >
                        {t("Przetwórz")}
                      </Button>
                      <Button
                        type="button"
                        disabled={item.status === "SAVING" || !caseId}
                        onClick={() => void saveStagedDocuments([item.id])}
                      >
                        {t("Zapisz bez przetwarzania")}
                      </Button>
                      <Button type="button" onClick={() => skipStaged(item.id)}>
                        {item.status === "SAVING" ? t("Pomiń ten plik") : t("Usuń")}
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              {documentStaging.items.length > 1 ? (
                <span className="chat-file-actions">
                  <Button type="button" onClick={() => processStagedDocuments()}>
                    {t("Przetwórz wszystkie (wybrane sposoby)")}
                  </Button>
                  <Button
                    type="button"
                    disabled={!caseId}
                    onClick={() => void saveStagedDocuments()}
                  >
                    {t("Zapisz wszystkie bez przetwarzania")}
                  </Button>
                </span>
              ) : null}
            </Panel>
          </section>
    ) : null;

  const caseSectionNavigation = <nav className="case-section-links" aria-label={t("Sekcje sprawy")}>
    {caseDestinations.map(([id, label]) => <Button key={id} type="button" aria-current={caseSection === id ? "page" : undefined} onClick={() => setCaseSection(id)}>{t(label)}</Button>)}
  </nav>;
  const librarySectionNavigation = <nav className="library-section-links" aria-label={t("Sekcje biblioteki")}>
    <Button type="button" aria-current={librarySection === "documents" ? "page" : undefined} onClick={() => setLibrarySection("documents")}>{t("Dokumenty kancelarii")}</Button>
    <Button type="button" aria-current={librarySection === "knowledge" ? "page" : undefined} onClick={() => setLibrarySection("knowledge")}>{t("Wiedza kancelarii")}</Button>
    {firmKnowledgeWorkspace && <Button type="button" aria-current={librarySection === "files" ? "page" : undefined} onClick={() => setLibrarySection("files")}>{t("Pliki i wzory")}</Button>}
    {(isDesktopShell() || user.appRole === "ADMIN") && <Button type="button" aria-current={librarySection === "case-law" ? "page" : undefined} onClick={() => setLibrarySection("case-law")}>{t("Orzeczenia")}</Button>}
  </nav>;
  const showSectionNavigationInSidebar = desktopNavigation && !contextCollapsed;

  return (
    <DeveloperModeContext.Provider value={developerMode}>
    <div className="chat-app-shell matter-chat-app lex-workspace" data-view={activeTab} data-context-collapsed={contextCollapsed || activeTab === "help" || undefined}>
      {privacyPreview && canReadCaseOriginals ? (
        <div className="privacy-preview-overlay" role="dialog" aria-modal="true">
          {/* One preview per document: without the key two files confirmed one after another kept the
              first file's text and decisions on screen while the second was confirmed (user report 2026-11-06). */}
          <PrivacyPreview
            key={privacyPreview.request.review.documentId}
            {...privacyPreview.request}
            busy={privacyPreviewBusy}
            confirmError={privacyPreviewError}
            onSendPageImage={(image) =>
              setDirectImages((current) =>
                current.length >= MAX_DIRECT_IMAGES ? current : [...current, { id: crypto.randomUUID(), ...image }]
              )
            }
            onCancel={() => {
              setPrivacyPreviewError("");
              endPrivacyPreview(privacyPreview.request.review.documentId, null);
            }}
            onConfirm={(directives) => {
              setPrivacyPreviewBusy(true);
              setPrivacyPreviewError("");
              void finalizeCaseDocument(privacyPreview.request.caseId, privacyPreview.request.review.documentId, directives, undefined, true)
                .then((result) => {
                  guideSignal("privacy-saved");
                  endPrivacyPreview(privacyPreview.request.review.documentId, result);
                })
                .catch((failure) => setPrivacyPreviewError(privacyConfirmFailure(failure)))
                .finally(() => setPrivacyPreviewBusy(false));
            }}
          />
        </div>
      ) : null}
      <WorkspaceToolbar
        key={user.userId}
        section={activeTab}
        caseId={caseId}
        canReturnToCase={(id) => Boolean(id) && !navigationBlocked && cases.some((item) => item.caseId === id)}
        onNavigate={(tab, targetCaseId) => {
          if (targetCaseId && targetCaseId !== caseId) switchToCase(targetCaseId);
          if (tab === "help") helpOrigin.current = activeTab;
          setActiveTab(tab);
        }}
        caseName={selectedCase?.displayName}
        help={!visible ? null : <WorkspaceGuide key={user.userId} surface={activeTab} account={user.userId} professional={!individual}
          firstSteps={{
            professional: !individual,
            busy: caseBusy || executing,
            currentName: canWriteCase(selectedCase) ? selectedCase?.displayName : undefined,
            access: onboardingAccess,
            openConnection: developerAllowed && !serverMode ? openAssistantConnection : undefined,
            chooseAccount: developerAllowed && !serverMode ? chooseOnboardingAccount : undefined,
            noAssistant,
            googleClient: providerAccounts.google?.accountClient ?? "antigravity",
            selectedAccount: isAccountPrimarySource(provider) ? provider : undefined,
            accountAuthenticated,
            accountBusy: providerAccountBusy,
            connectAccount: developerAllowed && !serverMode && isAccountPrimarySource(provider) ? () => { void connectProviderAccount(); } : undefined,
            accountStatus: <><AccountConnectProgress phase={accountConnectPhase} clientLabel={providerDefinition?.accountClientLabel ?? "klient"} />
              {providerAccountMessage && <p role="status">{providerAccountMessage}</p>}</>,
            checkConnection: () => { void checkAssistantConnection(); },
            connectionBusy: assistantCheckBusy,
            runtimeOnline,
            connectionError: assistantCheckError,
            create: async (name) => {
              if (caseBusy || creatingCase.current || executing || sendingMessage.current) throw new Error("CASE_BUSY");
              return createLocalCase(name);
            },
            openChat: () => setActiveTab("chat"),
          }}
          openPleading={activeTab === "chat" && !individual && selectedCase && canWriteCase(selectedCase)
            ? () => setProcessWorkflowVisible(true) : undefined} />}
        settingsTitle={adminActive ? "Administracja" : "Ustawienia"}
        collapsed={contextCollapsed}
        onToggleSidebar={() => setContextCollapsed(!contextCollapsed)}
        filesOpen={caseFilePickerOpen}
        onToggleFiles={activeTab === "chat" && caseId && !filePreview ? () => {
          if (caseFilePickerOpen) changeFilesPanelOpen(false);
          else openFilePicker("case");
        } : undefined}
      />
      <DesktopNavigation
        sectionContext={showSectionNavigationInSidebar ? activeTab === "case" ? caseSectionNavigation : activeTab === "firm" ? librarySectionNavigation : undefined : undefined}
        onInvoiceSettings={settingsPanels?.invoices ? openInvoiceSettings : undefined}
        admin={adminSections.length > 0}
        adminActive={adminActive}
        onOpenAdmin={() => {
          setSettingsSection("users");
          setActiveTab("settings");
        }}
        onOpenSettings={() => {
          if (adminSectionSelected) setSettingsSection(availableSettingsSection("security"));
          setActiveTab("settings");
        }}
        adminContext={
          <SettingsNavigation
            developerMode={developerMode}
            activeSection={currentSettingsSection}
            onChange={setSettingsSection}
            sections={adminSections}
            showGroupHeadings={false}
          />
        }
        settingsContext={
          <SettingsNavigation
            developerMode={developerMode}
            activeSection={currentSettingsSection}
            onChange={setSettingsSection}
            sections={personalSettingsSections}
          />
        }
        activeTab={activeTab}
        onNavigate={(tab) => {
          if (tab === "help" && activeTab !== "help") helpOrigin.current = activeTab;
          setActiveTab(tab);
        }}
        individual={individual}
        navigationBusy={navigationBlocked}
        accountName={user.displayName}
        caseSearch={individual ? undefined : switcherQuery}
        onCaseSearchChange={individual ? undefined : setSwitcherQuery}
        onNewConversation={startNewConversation}
        brandIcon={LEX_MACHINA_BRAND_ICON}
        pendingDocuments={documentDropQueue.files.length + documentStaging.items.length}
        context={individual ? (
          <div className="conversation-list">
            <div className="matter-thread-heading">
              <strong>{t("Rozmowy")}</strong>
              <Button type="button" disabled={navigationBlocked} onClick={startNewConversation}>
                {t("+ Nowa rozmowa")}
              </Button>
            </div>
            <ul aria-label={t("Rozmowy")}>
              {conversations.map((item) => (
                <li key={item.caseId}>
                  <Button variant="custom"
                    type="button"
                    className={item.caseId === caseId ? "conversation-item selected" : "conversation-item"}
                    aria-current={item.caseId === caseId ? "true" : undefined}
                    disabled={caseBusy || (navigationBlocked && !parallel?.states.has(item.caseId))}
                    onClick={() => { switchToCase(item.caseId); setActiveTab("chat"); }}
                  >
                    {matterWorking(item.caseId) ? (
                      <span className="matter-thread-spinner" role="status" aria-label={t("Trwa przygotowanie odpowiedzi")} />
                    ) : null}
                    {item.displayName || "Rozmowa"}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
        <div className="case-switcher">
          <div className="matter-thread-heading">
            <strong>{t("Sprawy")}</strong>
            <Button
              type="button"
              disabled={navigationBlocked}
              onClick={startNewCase}
            >
              {t("+ Nowa sprawa")}
            </Button>
          </div>
          {/* One list of cases in the sidebar, always visible (Patron-style; the dropdown and a
              second "recent cases" list showed the same cases twice, user 2026-11-17). */}
          {matterCases.length > 0 ? (
            <div
              id="case-switcher-panel"
              className="case-switcher-panel"
              role="group"
              aria-label={t("Sprawy")}
            >
              {switcherQuery.trim() ? <small className="case-switcher-caption">{t("Wyniki ({count})", { count: String(switcherCases.length) })}</small> : null}
              <div className="matter-thread-items">
                {switcherCases.map((item) => (
                  <CaseRename
                    key={item.caseId}
                    name={item.displayName}
                    disabled={caseBusy || executing}
                    editorClassName="matter-thread-rename"
                    onFocusFallback={() => document.getElementById("lex-sidebar-case-search")?.focus()}
                    onRename={item.role === "OWNER" ? (name) => renameMatter(item.caseId, name) : undefined}
                  >
                    {(renameTrigger) => (
                      <div className="matter-thread-row">
                        <Button variant="custom"
                          type="button"
                          disabled={caseBusy || (navigationBlocked && !parallel?.states.has(item.caseId))}
                          title={navigationBlocked && executing ? `${item.displayName || t("Sprawa bez nazwy")} — ${t("Trwa przygotowanie odpowiedzi — sprawę zmienisz po jej zakończeniu")}` : item.displayName || t("Sprawa bez nazwy")}
                          aria-busy={matterWorking(item.caseId)}
                          className={[
                            "matter-thread",
                            item.caseId === caseId ? "active" : "",
                            matterWorking(item.caseId) ? "thinking" : ""
                          ].filter(Boolean).join(" ")}
                          onClick={() => {
                            switchToCase(item.caseId);
                            setActiveTab("chat");
                          }}
                        >
                          <strong>
                            {matterWorking(item.caseId) ? (
                              <span className="matter-thread-spinner" role="status" aria-label={t("Trwa przygotowanie odpowiedzi")} />
                            ) : null}
                            {item.displayName || "Sprawa bez nazwy"}
                          </strong>
                          {parallel?.states.get(item.caseId) === "ready" ? <small className="matter-thread-ready">{t("Gotowe — otwórz")}</small> : null}
                        </Button>
                        {renameTrigger}
                      </div>
                    )}
                  </CaseRename>
                ))}
              </div>
              {switcherCases.length === 0 ? <small className="case-switcher-caption">{t("Brak pasujących spraw.")}</small> : null}
              {matterCases.length > SWITCHER_CASES ? (
              <Button variant="custom"
                type="button"
                className="case-switcher-all"
                onClick={() => {
                  setActiveTab("cases");
                }}
              >
                {t("Wszystkie sprawy (")}{matterCases.length}) →
              </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        )}
        status={developerMode || runtimeState === "offline" || runtimeState === "failed" ? (
          <>
            <div className="chat-sidebar-card">
              <div className="chat-status-line" role="status">
                <span className={runtimeOnline ? "chat-dot online" : runtimeState === "loading" ? "chat-dot" : "chat-dot offline"} />
                <strong>{t({
                  loading: N_("Wczytywanie danych…"),
                  ready: N_("Usługa aplikacji działa"),
                  offline: N_("Usługa aplikacji niedostępna"),
                  failed: N_("Nie udało się wczytać danych aplikacji.")
                }[runtimeState])}</strong>
              </div>
            </div>
            {developerMode && (
              <div className="chat-sidebar-foot">
                <span>{t("prawny-router-v3 ✓")}</span>
                <span>{t("shared ✓")}</span>
                <span>{selectedDeterministicAction?.label ?? AUTO_CASE_TYPE}</span>
              </div>
            )}
          </>
        ) : undefined}
        account={(
          <div className="chat-account-card">
          <div className="chat-account-identity">
            <strong>
              {user.displayName}
            </strong>
            <small>
              @{user.loginName} · {user.appRole === "ADMIN" ? t("Administrator") : t("Użytkownik")}
            </small>
          </div>
          <Button
            type="button"
            onClick={() => {
              setActiveTab("settings");
              // The account's own settings; "Ustawienia" of the whole app is in the menu above.
              setSettingsSection("security");
            }}
          >
            {t("Moje konto")}
          </Button>
          <div className="chat-account-actions">
            <Button
              type="button"
              onClick={onLock}
              disabled={!onLock}
            >
              {t("Zablokuj")}
            </Button>
            <Button
              type="button"
              onClick={onLogout}
              disabled={!onLogout}
            >
              {t("Wyloguj")}
            </Button>
          </div>
        </div>
        )}
      />

      <WorkspaceFrame section={activeTab} caseName={selectedCase?.displayName} libraryDocuments={librarySection === "documents"}>
        {activeTab === "help" && <WorkspaceHelp professional={!individual} onBack={() => {
          setActiveTab(helpOrigin.current);
          requestAnimationFrame(() => document.getElementById("workspace-help-trigger")?.focus());
        }} />}
        <NativeInput
          ref={fileInputRef}
          hidden
          type="file"
          multiple
          accept={DOCUMENT_FILE_ACCEPT}
          onChange={(event) => {
            if (event.target.files) void acceptFiles(event.target.files);
            event.currentTarget.value = "";
          }}
        />

        {Array.from(
          new Set(
            [runtimeError, caseError, threadError]
              .filter(Boolean)
          )
        ).map((error) => (
          <div key={error} className="chat-alert chat-alert-error">
            {error === "CASE_ACCESS_DENIED"
              ? t("Nie udało się otworzyć tej sprawy w bieżącej sesji. Wybierz inną sprawę albo utwórz nową.")
              : error}
          </div>
        ))}


        {activeTab === "chat" && canReadCaseOriginals && caseId && pendingReviewCaseId === caseId ? (
          <div className="chat-card-stack case-document-review-notice" role="status">
            <span>{t("Dokument czeka na przegląd ochrony danych w aktach sprawy.")}</span>
            <Button type="button" onClick={() => { setCaseSection("documents"); setActiveTab("case"); }}>
              {t("Przejdź do przeglądu")}
            </Button>
          </div>
        ) : null}

        {documentDropQueue.total > 0 && canReadCaseOriginals ? (
          <section ref={documentFlowRef} className="chat-card-stack chat-document-flow" aria-label={t("Odczyt plików i ochrona danych")}>
            <Panel as="article">
              <p className="eyebrow">
                {t("Dodawanie plików")}
                <InfoTip>
                  {t("Pliki są odczytywane na tym komputerze, po jednym. Przed zapisem w aktach decydujesz, które dane osobowe ukryć.")}
                </InfoTip>
              </p>
              <h2 aria-live="polite">{documentDropSummary(documentDropQueue)}</h2>
              {documentDropQueue.rejected > 0 ? (
                <p className="chat-inline-error">
                  {t("Nie dodano plików:")} {documentDropQueue.rejected} {t("(puste albo ponad limit")} {MAX_DOCUMENT_DROP_QUEUE} {t("w kolejce).")}
                </p>
              ) : null}
              <ul className="chat-file-list">
                {documentDropQueue.files.slice(0, 12).map((file, index) => (
                  <li key={`${file.name}-${file.lastModified}-${index}`}>
                    <strong>{file.name}</strong>
                    <small>
                      {index === 0 ? documentStepLabel(file) : t("Oczekuje")} · {describeDocumentFile(file)}
                    </small>
                  </li>
                ))}
              </ul>
              <small>{t("limit kolejki")} {MAX_DOCUMENT_DROP_QUEUE}</small>
            </Panel>

            <DocumentPrivacyPanel
              caseId={caseId}
              canInstallDocumentComponents={!serverMode && user.appRole === "ADMIN"}
              incomingFile={documentDropQueue.files[0] ?? null}
              queuedFiles={documentDropQueue.files}
              processingOptionsFor={(file) => {
                const mode = reviewModes.current.get(file);
                return mode ? processingModeOptions(mode) : undefined;
              }}
              onIncomingFileConsumed={(outcome) => {
                if (caseId !== activeCaseIdRef.current) return;
                setDocumentDropQueue((current) => consumeDocumentDropFile(current, outcome));
              }}
              onCaseFilesChange={() =>
                setWorkspaceRefresh((value) => value + 1)
              }
              onAttachmentSelectionChange={(selection) => {
                if (!selection || selection.caseId !== activeCaseIdRef.current) return;
                setDocumentAttachments((current) => upsertAttachment(current, selection));
              }}
            />
          </section>
        ) : null}

        {activeTab === "chat" ? (
          <div className={isReadingCaseDocument ? "case-conversation-frame matter-thread-view is-reading" : "case-conversation-frame matter-thread-view"}
            onDragEnter={(event) => {
              if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes(CASE_DOCUMENT_DRAG)) {
                event.preventDefault();
                dragDepth.current += 1;
                setDropActive(true);
              }
            }}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes(CASE_DOCUMENT_DRAG)) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                setDropActive(true);
              }
            }}
            onDragLeave={() => {
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (dragDepth.current === 0) setDropActive(false);
            }}
            onDrop={handleDrop}
          >
            <section className="case-conversation-pane" aria-label={filePreview ? t("Rozmowa obok dokumentu") : t("Rozmowa")}>
              {assistantSetupNotice}
              {offerWebSearchSetup && individual && (
                <aside className="workspace-setup-note">
                  <span>{t("Możesz włączyć wyszukiwanie źródeł w internecie.")}</span>
                  <Button type="button" onClick={() => {
                    dismissWebSearchSetup();
                    setSettingsSection("mcp");
                    setActiveTab("settings");
                    requestWebSearchSetup();
                  }}>{t("Ustawienia wyszukiwania")}</Button>
                  <Button variant="link" type="button" onClick={dismissWebSearchSetup}>{t("Pomiń")}</Button>
                </aside>
              )}
              {caseId ? (
                <div className="matter-thread-toolbar">
                  <Button
                    variant="ghost"
                    aria-pressed={caseFilePickerOpen && !filePreview}
                    onClick={() => {
                      if (caseFilePickerOpen && !filePreview) changeFilesPanelOpen(false);
                      else openFilePicker("case");
                    }}
                  >
                    {t("Dokumenty sprawy")}
                  </Button>
                </div>
              ) : null}
          {developerMode ? (
          <Disclosure className="chat-model-disclosure">
            <DisclosureSummary>{t("Model rozmowy")}<span>{selectedModel?.displayName || t("Wybierz model")}</span></DisclosureSummary>
            <section
            className="chat-model-dock"
            aria-label={t("Aktywny model rozmowy")}
          >
            <div className="chat-model-dock-status">
              <span
                className={
                  provider === "local"
                    ? localModelReady
                      ? "chat-dot online"
                      : localModelStarting
                        ? "chat-dot starting"
                        : "chat-dot offline"
                    : runtimeOnline
                      ? "chat-dot online"
                      : "chat-dot offline"
                }
              />
              <div>
                <strong>
                  {selectedModel?.displayName ??
                    (provider === "local"
                      ? "Model lokalny"
                      : "Wybierz model")}
                </strong>
                <small>
                  {provider === "local"
                    ? localModelReady
                      ? t("lokalny model · działa")
                      : localModelStarting
                        ? "lokalny model · uruchamianie"
                        : localRuntimeStatus
                          ? "lokalny model · zatrzymany"
                          : "lokalny model · sprawdzanie stanu"
                    : PRIMARY_MODEL_SOURCES.find(
                        (item) =>
                          item.id ===
                          provider
                      )?.label ??
                      provider}
                </small>
                {modelNotice ? (
                  <small className="chat-model-dock-notice" role="status">
                    {modelNotice}{" "}
                    <Button variant="link" type="button" onClick={() => setModelNotice("")}>
                      OK
                    </Button>
                  </small>
                ) : null}
              </div>
            </div>
            <div className="chat-model-dock-controls">
              <ChoiceSelect
                label={t("Dostawca modelu głównego")}
                 hideLabel
                 value={providerGroupOf(provider)}
                 disabled={executing}
                 options={providerGroups.map((item) => ({ value: item.id, label: t(item.label) }))}
                 onValueChange={(value) => {
                   setProvider(sourceOfGroup(value as ProviderGroup));
                   localAutoStartTried.current = true;
                   setProviderApiKeyInput("");
                   setProviderKeyMessage("");
                   setProviderAccountMessage("");
                   setLocalStartMessage("");
                 }}
              />
              <SelectField
                aria-label={t("Model główny")}
                value={model}
                disabled={
                  executing ||
                  modelCatalogLoading ||
                  models.length === 0
                }
                onChange={(event) => {
                  setModel(
                    event.target.value
                  );
                  saveLastUsedModel(user.userId, { provider, model: event.target.value });
                  setLocalStartMessage("");
                }}
              >
                {modelCatalogLoading ? (
                  <option value="">
                    {t("Odświeżam modele…")}
                  </option>
                ) : models.length === 0 ? (
                  <option value="">
                    {provider === "local"
                      ? t("Brak zainstalowanego modelu")
                      : t("Brak modeli")}
                  </option>
                ) : null}
                {models.map((item) => (
                  <option
                    key={item.id}
                    value={item.id}
                    disabled={
                      !item.selectable
                    }
                  >
                    {item.displayName}
                  </option>
                ))}
              </SelectField>
              {provider === "local" ? (
                <Button variant="primary"
                  type="button"
                  className="chat-model-start"
                  disabled={
                    executing ||
                    localStartBusy ||
                    localModelReady ||
                    !model.startsWith(
                      "local/"
                    )
                  }
                  onClick={() =>
                    void startSelectedLocalModel()
                  }
                >
                  {localStartBusy ||
                  localModelStarting
                    ? "Uruchamianie…"
                    : localModelReady
                      ? t("Model uruchomiony")
                      : t("Uruchom lokalny model")}
                </Button>
              ) : isAccountPrimarySource(
                  provider
                ) &&
                !accountAuthenticated ? (
                <Button variant="secondary"
                  type="button"
                  disabled={
                    executing ||
                    providerAccountBusy ||
                    user.appRole !==
                      "ADMIN"
                  }
                  onClick={() =>
                    void connectProviderAccount()
                  }
                >
                  {providerAccountBusy
                    ? accountConnectPhase?.kind === "provision"
                      ? "Pobieranie klienta…"
                      : "Logowanie…"
                    : t("Połącz konto")}
                </Button>
              ) : null}
              <Button variant="secondary"
                type="button"
                onClick={() => {
                  setActiveTab(
                    "settings"
                  );
                  setSettingsSection(
                    "models"
                  );
                }}
              >
                {t("Zarządzaj modelami")}
              </Button>
            </div>
            {isAccountPrimarySource(provider) ? (
              <AccountConnectProgress
                phase={accountConnectPhase}
                clientLabel={providerDefinition?.accountClientLabel ?? "klient"}
              />
            ) : null}
            {localStartMessage ? (
              <small
                className={
                  localStartMessage ===
                  t("Lokalny model działa.")
                    ? "chat-model-dock-message ready"
                    : "chat-model-dock-message"
                }
              >
                {localStartMessage}
              </small>
            ) : null}
          </section>
          </Disclosure>
          ) : null}
          <section
            className={[
              "chat-panel",
              dropActive && "chat-drop-active",
              individual && !threadLoading && !executing && messages.length === 1 && messages[0]?.id === "welcome" && "is-individual-empty"
            ].filter(Boolean).join(" ")}
          >
            {/* The whole conversation window takes the dropped files (user 2026-11-17), not only the message box. */}
            {dropActive ? (
              <div className="chat-drop-overlay chat-drop-overlay-window">
                {t("Upuść pliki, aby dodać je do tej sprawy")}
              </div>
            ) : null}
            <ProcessPleadingWorkflowPanel
              caseId={caseId}
              forceVisible={processWorkflowVisible}
              refreshToken={processWorkflowRefresh}
              canWrite={Boolean(
                selectedCase &&
                !selectedCase.archivedAt &&
                canWriteCase(selectedCase)
              )}
              busy={executing || caseBusy}
              onContinue={() => {
                void executeMessage(
                  // Kept in Polish: a message the runtime and the model read as an instruction.
                  "Kontynuuj pipeline pisma procesowego zgodnie z aktywnym checkpointem."
                );
              }}
              onStartAccepted={() => {
                // The notice promised that the request is sent again once the pleading starts; after
                // the conversation is opened again only the panel is left to keep that promise
                // (X P 19/26 test, 2026-12-15).
                const index = messages.length - 1;
                const notice = messages[index];
                const request = messages[index - 1];
                if (notice && notice.role !== "user" && request?.role === "user" && request.content.trim()) {
                  void executeMessage(request.content);
                }
              }}
              onDownloadDraft={(final) => {
                setGuidePleadingArtifact(null);
                void executeMessage(
                  // Kept in Polish: a message the runtime and the model read as an instruction.
                  "Przygotuj plik docx: pismo procesowe z zapisanego projektu sprawy.",
                  { finalPleadingExport: final }
                );
              }}
            />
            {conversationIsNew && !individual ? (
              <section
                className="chat-pipeline-picker"
                aria-label={t("Tryb pracy dla nowej rozmowy")}
              >
                <div>
                  <h3>
                    {developerMode
                      ? workMode === "AUTO" ? t("Automatyczny — prawny router") : selectedDeterministicAction?.label ?? t("Mechaniczny — wybierz skill wykonawczy")
                      : workMode === "MECHANICAL" && selectedDeterministicAction ? t(selectedDeterministicAction.label) : t("Tryb pracy")}
                    <InfoTip>
                      {!developerMode
                        ? workMode === "AUTO"
                          ? t("Opisz, czego potrzebujesz. Aplikacja dobierze sposób pracy do Twojej wiadomości.")
                          : t("Wybierz zadanie, na przykład analizę umowy. Aplikacja poprowadzi Cię przez kolejne kroki. Po pierwszej wiadomości wybór obowiązuje w tej rozmowie.")
                        : workMode === "AUTO"
                        ? t("Program dobiera dziedziny prawa, skille i moduły z treści wiadomości. Pytania bez kwestii prawnej nie ładują skilli prawnych.")
                        : t("Wybrany skill uruchamia stały proces; program nadal dobiera dziedzinę prawa. Po pierwszej wiadomości wybór zostaje przypięty do wątku.")}
                    </InfoTip>
                  </h3>
                </div>
                <div
                  className="chat-work-mode"
                  role="radiogroup"
                  aria-label={t("Tryb pracy")}
                >
                  <Button variant="secondary"
                    type="button"
                    role="radio"
                    aria-checked={workMode === "AUTO"}
                    className={
                      workMode === "AUTO"
                        ? "chat-pipeline-option selected"
                        : "chat-pipeline-option"
                    }
                    title={developerMode ? t("Program sam dobiera skille i moduły.") : t("Aplikacja sama dobiera sposób pracy.")}
                    onClick={() => {
                      selectDeterministicAction("");
                      setWorkMode("AUTO");
                    }}
                  >
                    <strong>{t("Automatyczny")}</strong>
                    <small>{developerMode ? t("Program sam dobiera skille i moduły.") : t("Aplikacja sama dobiera sposób pracy.")}</small>
                  </Button>
                  <Button variant="secondary"
                    type="button"
                    role="radio"
                    aria-checked={workMode === "MECHANICAL"}
                    disabled={availableActions.length === 0}
                    className={
                      workMode === "MECHANICAL"
                        ? "chat-pipeline-option selected"
                        : "chat-pipeline-option"
                    }
                    title={t(t("Wybierasz zadanie, na przykład przygotowanie pisma lub analizę umowy."))}
                    onClick={() => setWorkMode("MECHANICAL")}
                  >
                    <strong>{developerMode ? t("Mechaniczny") : t("Według etapów")}</strong>
                    <small>
                      {availableActions.length > 0
                        ? developerMode
                          ? t("Ty wybierasz skill wykonawczy i jego proces.")
                          : t("Wybierasz zadanie, na przykład przygotowanie pisma lub analizę umowy.")
                        : developerMode
                          ? t("Brak skilli wykonawczych w korpusie.")
                          : t("Brak dostępnych rodzajów pracy.")}
                    </small>
                  </Button>
                </div>
                {workMode === "MECHANICAL" ? (
                  <div className="chat-pipeline-options">
                    {/* Grouped by area of work (as Patron's workflow list by practice): heading, then its kinds. */}
                    {availableActions.map((action, position) => {
                      const heading = position === 0 || availableActions[position - 1]!.group !== action.group ? action.group : null;
                      const checked =
                        deterministicAction ===
                        action.id;
                      return (
                        <Fragment key={action.id}>
                        {heading ? <p className="chat-pipeline-group">{t(heading)}</p> : null}
                        <Button variant="secondary"
                          type="button"
                          className={
                            checked
                              ? "chat-pipeline-option selected"
                              : "chat-pipeline-option"
                          }
                          aria-pressed={checked}
                          onClick={() =>
                            selectDeterministicAction(
                              action.id
                            )
                          }
                        >
                          <strong>
                            {t(action.label)}
                          </strong>
                          <small>
                            {t(action.description)}
                          </small>
                        </Button>
                        </Fragment>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            ) : null}

            <ViewErrorBoundary area={t("rozmowa")}>
            <div className="chat-message-list" aria-live="polite">
              {threadLoading ? (
                <article className="chat-message chat-message-system">
                  {t("Ładowanie zaszyfrowanego wątku sprawy…")}
                </article>
              ) : null}
              {threadLoadError ? (
                <article className="chat-message chat-message-system" role="alert">
                  <p>{t("Nie udało się wczytać rozmowy.")}</p>
                  <small>{threadLoadError}</small>
                  <Button variant="secondary" type="button" onClick={retryThreadLoad}>{t("Spróbuj ponownie")}</Button>
                </article>
              ) : null}
              {messages.map((message, _index, all) => message.id === "welcome" && message.role === "system" ? (
                <CaseChatWelcome
                  key={message.id}
                  individual={individual}
                  readOnly={Boolean(selectedCase?.archivedAt)}
                  onSuggest={(text) => {
                    setQuery((current) => appendChatSuggestion(current, text));
                    composerInputRef.current?.focus();
                  }}
                />
              ) : (
                <article
                  key={message.id}
                  className={`chat-message chat-message-${message.role}`}
                >
                  <div className="chat-message-role">
                    {message.role === "user"
                      ? "Ty"
                      : message.role === "assistant"
                        ? "Lex Machina"
                        : "System"}
                  </div>
                  <DocumentCitationContent
                    documentAccess={(sourceCaseId, documentId) => {
                      if (sourceCaseId === caseId) {
                        if (canReadCaseOriginals) return "original";
                        if (canAnalyzeCase && caseFiles.some((file) =>
                          file.processing?.documentId === documentId && file.processing.shareableMaskedText
                        )) return "protected";
                      }
                      if (sourceCaseId === firmCaseId && canReadFirmOriginals) return "original";
                      return null;
                    }}
                    content={visibleContent(message, developerMode)}
                    citations={message.documentCitations}
                    onOpenUrl={openExternalUrl}
                    {...(selectedCase?.caseId ? { caseId: selectedCase.caseId } : {})}
                    {...(message.evidence?.length ? { sources: verifiedSources(message.evidence) } : {})}
                    markdown={message.role === "assistant"}
                    {...(!selectedCase?.archivedAt
                      ? {
                          onAskAbout: (text: string) => {
                            setQuery((current) => (current.trim() ? `${current.trimEnd()}\n\n${text}` : text));
                            document.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus();
                          }
                        }
                      : {})}
                  />
                  {canReadCaseOriginals && message.role === "assistant" &&
                  (message.restorations?.length ||
                    unresolvedPlaceholders(message.content).length) ? (
                    <RestorationReview
                      key={`${message.id}-${message.content.length}`}
                      content={message.content}
                      marks={validMarks(message.content, message.restorations)}
                      unresolved={unresolvedPlaceholders(message.content)}
                      readOnly={!canWriteCase(selectedCase)}
                      onCorrect={async (index, text, remember) => {
                        const marks = validMarks(message.content, message.restorations);
                        const mark = marks[index];
                        if (remember && mark?.canonical && mark.gender && mark.case) {
                          await saveNameForm({
                            canonical: mark.canonical,
                            gender: mark.gender,
                            case: mark.case,
                            text: text.trim()
                          });
                        }
                        const corrected = applyRestorationCorrection(
                          message.content,
                          marks,
                          index,
                          text
                        );
                        await updateMessage({
                          ...message,
                          content: corrected.content,
                          restorations: corrected.marks
                        });
                      }}
                    />
                  ) : null}
                  {message.widgets?.map((widget, index) => (
                    <ChatWidgetCard
                      key={`${message.id}-widget-${index}`}
                      widget={widget}
                      onPrompt={(text) => {
                        // Widget w trakcie odpowiedzi: tekst czeka w polu wiadomości.
                        if (executing || caseBusy || !caseId) {
                          setQuery(text);
                          return;
                        }
                        void executeMessage(text);
                      }}
                    />
                  ))}
                  {message.role === "assistant" && message.answerDocument && offersAnswerFile(messages, message.id) && caseId && canWriteCase(selectedCase) ? (
                    <div className="chat-pipeline-next" role="note">
                      <Button variant="primary" type="button" disabled={executing} onClick={() => void fileFromAnswer(message, true)}>
                        {t("Pobierz .docx")}
                      </Button>
                      <InfoTip>
                        {developerMode
                          ? t("Plik .docx z pisma powyżej, w formacie kancelaryjnym (Times New Roman 12, strony, tytuł, podpis): powstaje mechanicznie z tekstu tej odpowiedzi, bez ponownej pracy modelu. Przed zapisem przechodzi HYBRID-VAL i bramkę eksportu (przepisy z rejestru weryfikacji tej odpowiedzi); znaczniki weryfikacji nie trafiają do pliku.")
                          : t("Plik .docx z pisma powyżej, w formacie kancelaryjnym (Times New Roman 12, strony, tytuł, podpis): powstaje z tekstu tej odpowiedzi, bez ponownej pracy modelu. Przed zapisem przechodzi kontrolę powołanych przepisów; znaczniki weryfikacji nie trafiają do pliku.")}
                      </InfoTip>
                    </div>
                  ) : null}
                  {message.generatedDocument && caseId ? (
                    <ChatDocumentCard
                      key={`${caseId}:${canReadCaseOriginals}`}
                      caseId={caseId}
                      document={message.generatedDocument}
                      canReidentify={canReadCaseOriginals}
                      canPreview={canReadCaseOriginals || protectedArtifactIds.has(message.generatedDocument.artifactId)}
                      guideDownload={guidePleadingArtifact?.caseId === caseId && guidePleadingArtifact.artifactId === message.generatedDocument.artifactId}
                      canDownload={canReadCaseOriginals || (canAnalyzeCase && protectedArtifactIds.has(message.generatedDocument.artifactId))}
                      canWrite={canWriteCase(selectedCase)}
                      filename={artifactNames[message.generatedDocument.artifactId]}
                      onRenamed={rememberArtifactName}
                    />
                  ) : null}
                  {visibleMessageMeta(message.meta, developerMode) ? (
                    <small className="chat-message-meta">
                      {visibleMessageMeta(message.meta, developerMode)}
                    </small>
                  ) : null}
                  {message.evidence?.length ? (
                    <Disclosure className="chat-evidence">
                      <DisclosureSummary>{t("Źródła i weryfikacja (")}{message.evidence.length})</DisclosureSummary>
                      <ul>
                        {message.evidence.map((item: EvidenceItem, index: number) => (
                          <li key={`${item.claim}-${index}`}>
                            <span className="chat-evidence-meta">
                              <b>{item.status}</b>
                              <span>· {item.kind}</span>
                              {item.sourceTier ? (
                                <span className={`chat-source-tier chat-source-tier-${item.sourceTier.toLocaleLowerCase("en")}`}>
                                  {item.sourceTier}
                                </span>
                              ) : null}
                              {item.role === "gate" ? (
                                developerMode ? (
                                  <span className="chat-evidence-gate" title={t("Przepis sprawdzony przez model tylko na potrzeby bramek (np. sąsiednie artykuły w WYJ-GATE), nie jest podstawą odpowiedzi")}>
                                    {t("pomocniczy — bramka")}
                                  </span>
                                ) : (
                                  <span className="chat-evidence-gate" title={t("Przepis sprawdzony pomocniczo, nie jest podstawą odpowiedzi")}>
                                    {t("pomocniczy")}
                                  </span>
                                )
                              ) : null}
                            </span>
                            <strong>{item.claim}</strong>
                            {item.sourceUrl ? (
                              <a
                                className="source-inline-link"
                                href={item.sourceAnchorUrl ?? item.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(event) => {
                                  event.preventDefault();
                                  void openExternalUrl(item.sourceAnchorUrl ?? item.sourceUrl!);
                                }}
                              >
                                {t("Otwórz źródło w przeglądarce ↗")}
                              </a>
                            ) : null}
                            {item.kind === "statute" ? (
                              <>
                                <Button variant="secondary"
                                  type="button"
                                  className="chat-provision-preview-toggle"
                                  onClick={() => {
                                    const key = `${message.id}:${index}`;
                                    setProvisionPreview((current) => (current === key ? null : key));
                                  }}
                                >
                                  {provisionPreview === `${message.id}:${index}` ? t("Zwiń podgląd") : t("Podgląd z zaznaczeniem")}
                                </Button>
                                {provisionPreview === `${message.id}:${index}` ? (
                                  <ProvisionPreview claim={item.claim} {...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {})} />
                                ) : null}
                              </>
                            ) : item.sourceUrl && (item.kind === "case" || isCaseLawSource(item.sourceUrl)) ? (
                              <>
                                <Button variant="secondary"
                                  type="button"
                                  className="chat-provision-preview-toggle"
                                  onClick={() => {
                                    const key = `${message.id}:${index}`;
                                    setProvisionPreview((current) => (current === key ? null : key));
                                  }}
                                >
                                  {provisionPreview === `${message.id}:${index}` ? t("Zwiń pełny tekst") : t("Pełny tekst z zaznaczeniem")}
                                </Button>
                                {provisionPreview === `${message.id}:${index}` ? (
                                  <CaseLawPreview
                                    sourceUrl={item.sourceUrl}
                                    {...(item.passage ? { passage: item.passage } : {})}
                                    {...(item.caseSignature ? { signature: item.caseSignature } : {})}
                                    {...(attributedSentence(message.content, item.caseSignature) ? { attributed: attributedSentence(message.content, item.caseSignature)! } : {})}
                                    onSaveToCase={saveCaseLawToCase}
                                    caseId={caseId}
                                  />
                                ) : null}
                              </>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  ) : null}
                  {developerMode && message.mandatoryPath ? <MandatoryPathDetails path={message.mandatoryPath} /> : null}
                  {developerMode && message.corrections?.length ? <CorrectionsDetails corrections={message.corrections} /> : null}
                  {message.documentRegister?.length ? <RegisterLine entries={message.documentRegister} /> : null}
                  {message.documentCoverage?.length ? (
                    <CoverageLine entries={message.documentCoverage} label={(entry) => fileLabel(entry.documentId, entry.title)} />
                  ) : null}
                  {message.role === "assistant" && message.id === [...all].reverse().find((item) => item.role === "assistant")?.id && !selectedCase?.archivedAt ? (
                    <ReplyChoices
                      answer={message.content}
                      disabled={executing}
                      onSend={(text) => void executeMessage(text)}
                      onDraft={(text) => {
                        setQuery(text);
                        document.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus();
                      }}
                    />
                  ) : null}
                  {message.workflowSteps && message.id === [...all].reverse().find((item) => item.workflowSteps)?.id && !selectedCase?.archivedAt ? (
                    <WorkflowSteps steps={message.workflowSteps} disabled={executing || !canWriteCase(selectedCase)} onSend={(text) => void executeMessage(text)} />
                  ) : null}
                  {message.pipelineNext ? (
                    <PipelineChoices
                      developer={developerMode}
                      next={message.pipelineNext}
                      auto={workMode === "AUTO"}
                      disabled={executing}
                      onChoose={(text) => void executeMessage(text)}
                      onDocument={
                        message.role === "assistant" && (message.answerDocument || looksLikeLetter(message.content)) && canWriteCase(selectedCase)
                          ? () => void fileFromAnswer(message)
                          : undefined
                      }
                      onLongDocument={canWriteCase(selectedCase) ? (longDocumentId) => void fileFromLongDocument(message, longDocumentId) : undefined}
                    />
                  ) : null}
                  {message.sourceVerification?.source === "law" ? (
                    <LawSourceVerification
                      verification={message.sourceVerification}
                      autoStart={message.id === messages.at(-1)?.id}
                      onVerified={() => {
                        const index = messages.findIndex((item) => item.id === message.id);
                        const question = messages.slice(0, index).reverse().find((item) => item.role === "user")?.content;
                        if (question && !executing) void executeMessage(question);
                      }}
                    />
                  ) : message.sourceVerification ? (
                    <SnVerification
                      verification={{ url: message.sourceVerification.url }}
                      autoStart={message.id === messages.at(-1)?.id}
                      onVerified={() => {
                        const index = messages.findIndex((item) => item.id === message.id);
                        const question = messages.slice(0, index).reverse().find((item) => item.role === "user")?.content;
                        if (question && !executing) void executeMessage(question);
                      }}
                    />
                  ) : null}
                  {message.auxiliarySources?.length ? (
                    <Disclosure className="chat-auxiliary-sources">
                      <DisclosureSummary>
                        {t("Źródła pomocnicze R2B/R3 (")}{message.auxiliarySources.length})
                      </DisclosureSummary>
                      <p className="chat-auxiliary-intro">
                        {t("Materiały pomocnicze nie tworzą znacznika VERIFIED ani samodzielnej podstawy prawnej.")}
                      </p>
                      <ul>
                        {message.auxiliarySources.map((item, index) => (
                          <li
                            key={`${item.sourceUrl}-${item.claim ?? ""}-${index}`}
                            className={item.conflict ? "conflict" : ""}
                          >
                            <div className="chat-auxiliary-source-head">
                              <span className={`chat-source-tier chat-source-tier-${item.sourceTier.toLocaleLowerCase("en")}`}>
                                {item.sourceTier}
                              </span>
                              <strong>
                                {item.claim || t("Materiał pomocniczy")}
                              </strong>
                            </div>
                            <small>
                              {t("Kontrola krzyżowa:")} {
                                item.crossCheckStatus === "CONFIRMED_R1_R2A"
                                  ? t("potwierdzony w {value}", { value: item.crossCheckTier ?? "R1/2A" })
                                  : item.crossCheckStatus === "CONFLICT"
                                    ? t("konflikt ze źródłem wyższego rzędu")
                                    : item.crossCheckStatus === "UNAVAILABLE"
                                      ? "niedostępny"
                                      : "wymagany / oczekuje"
                              }
                            </small>
                            {item.staleOrUndatedWarning ? (
                              <small className="chat-source-warning">
                                {t("Uwaga: brak aktualnej daty albo materiał starszy niż 24 miesiące.")}
                              </small>
                            ) : null}
                            {item.conflict ? (
                              <small className="chat-source-warning">
                                {t("Uwaga: nie buduj wniosku na tym materiale; pierwszeństwo ma R1/2A.")}
                              </small>
                            ) : null}
                            <div className="chat-auxiliary-source-links">
                              <a
                                className="source-inline-link"
                                href={item.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(event) => {
                                  event.preventDefault();
                                  void openExternalUrl(item.sourceUrl);
                                }}
                              >
                                {t("Otwórz źródło pomocnicze ↗")}
                              </a>
                              {isCaseLawSource(item.sourceUrl) ? (
                                <Button variant="secondary"
                                  type="button"
                                  className="chat-provision-preview-toggle"
                                  onClick={() => {
                                    const key = `${message.id}:aux:${index}`;
                                    setProvisionPreview((current) => (current === key ? null : key));
                                  }}
                                >
                                  {provisionPreview === `${message.id}:aux:${index}` ? t("Zwiń pełny tekst") : t("Pełny tekst z zaznaczeniem")}
                                </Button>
                              ) : null}
                              {item.crossCheckUrl ? (
                                <a
                                  className="source-inline-link"
                                  href={item.crossCheckUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(event) => {
                                    event.preventDefault();
                                    void openExternalUrl(item.crossCheckUrl!);
                                  }}
                                >
                                  {t("Otwórz kontrolę krzyżową")} {item.crossCheckTier ?? "R1/2A"} ↗
                                </a>
                              ) : null}
                            </div>
                            {provisionPreview === `${message.id}:aux:${index}` ? (
                              <CaseLawPreview
                                sourceUrl={item.sourceUrl}
                                {...(item.claim ? { signature: item.claim } : {})}
                                {...(attributedSentence(message.content, item.claim) ? { attributed: attributedSentence(message.content, item.claim)! } : {})}
                                onSaveToCase={saveCaseLawToCase}
                                caseId={caseId}
                              />
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  ) : null}
                </article>
              ))}
              {executing ? (
                <article
                  className="chat-message chat-message-assistant chat-thinking chat-working-status"
                  role="status"
                  aria-live="polite"
                >
                  <div className="chat-message-role">
                    Lex Machina
                  </div>
                  <div className="chat-working-head">
                    <span
                      className="chat-working-spinner"
                      aria-hidden="true"
                    />
                    <strong>{t("Pracuję")}</strong>
                    <span>
                      <LiveElapsed store={liveTurn} />
                    </span>
                  </div>
                  <div className="chat-message-content">
                    {executionStage}
                  </div>
                  {(messages.at(-1)?.meta ?? "").startsWith("automatycznie") && !autoStopRef.current ? (
                    <Button variant="link"
                      type="button"
                      onClick={() => {
                        autoStopRef.current = true;
                        setAutoNext(null);
                        setGeneratedDocumentMessage(t("Automatyczne kroki zatrzymane po bieżącym kroku. Napisz „Kontynuuj”, aby iść dalej."));
                      }}
                    >
                      {t("Zatrzymaj automatyczne kroki")}
                    </Button>
                  ) : null}
                  <LiveTurnDetails store={liveTurn} developerMode={developerMode} />
                </article>
              ) : null}
              <div ref={chatEndRef} />
            </div>
            </ViewErrorBoundary>

            {renderStagingPanel()}
            <ChatFileDecisions
              waiting={filesToDecide}
              documentProgress={documentProgress}
              caseFileErrors={caseFileErrors}
              pickerAnonymizing={pickerAnonymizing}
              onProcess={(file, keepClear) => void processCaseFileForChat(file, keepClear)}
              onProcessAll={(files, keepClear) => void processAllCaseFilesForChat(files, keepClear)}
              onPostpone={(uploadId) => setChatAddedFiles((current) => current.filter((entry) => entry.uploadId !== uploadId))}
            />
            <div className={composerFolded ? "chat-composer is-folded" : "chat-composer"}>
              <ComposerFoldButton folded={composerFolded} onToggle={() => setComposerFolded((current) => !current)} />
              <div className="chat-composer-meta">
                {individual && !selectedCase?.displayName ? (
                  <span>{t("Rozmowa")}: {t("nazwa z pierwszego pytania")}</span>
                ) : null}
                {!individual && (selectedDeterministicAction || developerMode) ? (
                  <span>
                    {t("Działanie:")} {selectedDeterministicAction
                      ? selectedDeterministicAction.label
                      : "AUTO · prawny router"}
                  </span>
                ) : null}
                {selectedFileCount > 0 ? <span>{t("Załączniki:")} {selectedFileCount}</span> : null}
                {caseId ? <CaseUsageNote caseId={caseId} provider={runtimeProvider} working={executing} /> : null}
                {directImages.map((image) => (
                  <span key={image.id} className="chat-direct-image" title={t("Wysyłany w oryginale: bez OCR i bez anonimizacji")}>
                    {t("Obraz do modelu:")} {image.name}{" "}
                    <Button variant="secondary"
                      type="button"
                      aria-label={t("Usuń obraz {name}", { name: image.name })}
                      onClick={() => setDirectImages((current) => current.filter((entry) => entry.id !== image.id))}
                    >
                      ×
                    </Button>
                  </span>
                ))}
                {caseWithoutAnonymization ? (
                  <span className="chat-clear-text-warning" title={t("Wszystkie pliki tej sprawy dodano jako tekst jawny, więc wiadomości, ustalenia i projekty pism też idą do modelu bez zakrywania danych. Dodanie pliku z anonimizacją włącza ją z powrotem.")}>{t("Anonimizacja wyłączona w tej sprawie")}</span>
                ) : null}
                {firmTemplateIds.length > 0 ||
                documentAttachments.some((attachment) =>
                  caseFiles.some(
                    (file) =>
                      file.processing?.documentId === attachment.documentId &&
                      file.processing.anonymized === false
                  )
                ) && !caseWithoutAnonymization ? (
                  <span className="chat-clear-text-warning">{t("Uwaga: część załączników to tekst jawny")}</span>
                ) : null}
              </div>
              <PathStepRegister path={latestPath(messages)} />
              {documentAttachments.length + firmTemplateIds.length > 0 ? (
                <ul className="chat-attachment-chips" aria-label={t("Pliki w tej wiadomości")}>
                  {documentAttachments.map((attachment) => (
                    <li key={`${attachment.caseId}:${attachment.documentId}`}>
                      <Button variant="secondary" type="button" className="chat-chip-name" title={t("Pokaż pliki i ich funkcje")} onClick={() => openFilePicker(attachment.caseId === firmCaseId ? "firm" : "case")}>
                        {fileLabel(attachment.documentId)}
                      </Button>
                      {(() => {
                        const pages = pagesSentLabel(lastDelivery?.documents.find((document) => document.documentId === attachment.documentId));
                        return pages ? <small className="chat-chip-pages" title={t("Ostatnia wiadomość: tyle stron tego pliku trafiło do modelu w pełnym brzmieniu")}>{pages}</small> : null;
                      })()}
                      <Button variant="secondary"
                        type="button"
                        className="chat-chip-remove"
                        aria-label={t("Odłącz {documentId}", { documentId: fileLabel(attachment.documentId) })}
                        onClick={() => pickFiles([{ kind: "document", documentId: attachment.documentId, chunkIndices: attachment.chunkIndices }], false, attachment.caseId)}
                      >
                        ×
                      </Button>
                    </li>
                  ))}
                  {firmTemplateIds.map((id) => (
                    <li key={`template:${id}`}>
                      <Button variant="secondary" type="button" className="chat-chip-name" title={t("Wzór kancelarii")} onClick={() => openFilePicker("firm")}>
                        {firmFileNames[id] ?? t("wzór kancelarii")}
                      </Button>
                      <Button variant="secondary"
                        type="button"
                        className="chat-chip-remove"
                        aria-label={t("Odłącz {value}", { value: firmFileNames[id] ?? t("wzór kancelarii") })}
                        onClick={() => setFirmTemplateIds((current) => current.filter((item) => item !== id))}
                      >
                        ×
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {workMode === "MECHANICAL" && selectedDeterministicAction && conversationIsNew ? (
                <p className="field-help chat-action-result">
                  <strong>{selectedDeterministicAction.question}</strong> {t("Wynik:")} {selectedDeterministicAction.result}
                </p>
              ) : null}
              {workMode === "MECHANICAL" && selectedDeterministicAction?.id === "LEGAL_GUIDE" && conversationIsNew ? <LegalGuideTutorial /> : null}
              <UnfinishedAnalysis
                items={unfinishedDocuments(messages)}
                label={(item) => fileLabel(item.documentId, item.title)}
                disabled={executing || Boolean(selectedCase?.archivedAt)}
                onFinish={(text) => void executeMessage(text)}
              />
              {lastDelivery ? (
                <div className="chat-delivery" role="status">
                  <strong>
                    {t("Do modelu trafiło w całości:")}{" "}
                    {lastDelivery.documents.filter((document) => document.status === "FULL").length} z{" "}
                    {lastDelivery.documents.length} {t("plików")}
                    {lastDelivery.documents.some((document) => document.status !== "FULL")
                      ? t(" - reszta skrócona lub pominięta (brak miejsca w oknie modelu)")
                      : ""}
                  </strong>
                  <Disclosure>
                    <DisclosureSummary>{t("Szczegóły wysyłki")}</DisclosureSummary>
                    <ul>
                      {lastDelivery.documents.map((document) => (
                        <li key={document.documentId} className={`chat-delivery-${document.status.toLowerCase()}`}>
                          <span>{lastDelivery.names[document.documentId]}</span>
                          <small>
                            {document.sourceScope === "FIRM_TEMPLATE"
                              ? t("wzór kancelarii · ")
                              : document.sourceScope === "FIRM_KNOWLEDGE"
                                ? "kancelaria · "
                                : document.sourceScope === "CASE_KNOWLEDGE"
                                  ? t("wyszukane w sprawie · ")
                                  : ""}
                            {pagesSentLabel(document) ? `${pagesSentLabel(document)} · ` : ""}
                            {document.status === "FULL"
                              ? t("w całości ({chunks} {value})", { chunks: document.chunks, value: document.chunks === 1 ? "fragment" : "fragmentów" })
                              : document.status === "PARTIAL"
                                ? t("częściowo: {digestChunks} z {chunks} fragmentów", { digestChunks: document.fullChunks + document.digestChunks, chunks: document.chunks })
                                : document.status === "DIGEST"
                                  ? t("tylko streszczenie fragmentów")
                                  : t("pominięty - brak miejsca w oknie modelu")}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </Disclosure>
                  <Button variant="secondary" type="button" onClick={() => setLastDelivery(null)}>
                    {t("Ukryj")}
                  </Button>
                </div>
              ) : null}
              <DraftTextArea variant="custom"
                store={drafts}
                caseId={caseId}
                ref={composerInputRef}
                maxLength={20_000}
                disabled={Boolean(caseId && !canWriteCase(selectedCase))}
                placeholder={
                  selectedCase && !canWriteCase(selectedCase)
                    ? t("Sprawa jest tylko do odczytu.")
                    : workMode === "MECHANICAL" && selectedDeterministicAction
                      ? selectedDeterministicAction.question
                      : t("Opisz swoją sprawę albo zadaj pytanie…")
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    if (canSend) void sendMessage();
                    else if (canQueueInterjection) queueInterjection();
                  }
                }}
              />
              {!individual && !caseId ? (
                <div className="chat-composer-actions">
                  <SelectField
                    aria-label={t("Wybierz sprawę")}
                    value=""
                    disabled={caseBusy}
                    onChange={(event) => {
                      const targetId = event.target.value;
                      if (!targetId || caseBusy || creatingCase.current || executing || sendingMessage.current) return;
                      switchToCase(targetId);
                      drafts.moveUnassigned(targetId);
                    }}
                  >
                    <option value="">{t("Nowa sprawa (nazwa z pytania)")}</option>
                    {matterCases.filter(canWriteCase).map((item) => (
                      <option key={item.caseId} value={item.caseId}>{item.displayName || t("Sprawa bez nazwy")}</option>
                    ))}
                  </SelectField>
                </div>
              ) : null}
              <div className="chat-composer-actions">
                <Disclosure ref={addMenuRef} className="chat-menu chat-add-menu">
                  <DisclosureSummary variant="plain" aria-label={t("Dodaj pliki do wiadomości")} title={t("Wybierz, skąd dodać dokument")} data-help-text={t("Wybierz, skąd dodać dokument")}>+</DisclosureSummary>
                  <div className="chat-menu-panel" role="menu" aria-label={t("Dodaj")}>
                    <Button variant="secondary"
                      type="button"
                      role="menuitem"
                      disabled={Boolean(selectedCase?.archivedAt)}
                      data-help-text={t("Wybierz plik z komputera. Trafi do akt sprawy i do wiadomości.")}
                      onClick={() => {
                        if (addMenuRef.current) addMenuRef.current.open = false;
                        fileInputRef.current?.click();
                      }}
                    >
                      <strong>{t("Pliki z komputera")}</strong>
                      <small>{t("Trafią do akt tej sprawy i do wiadomości.")}</small>
                    </Button>
                    <Button variant="secondary" type="button" role="menuitem" data-help-target="case-files" data-help-text={t("Wybierz zapisane pliki z akt do tej wiadomości.")} onClick={() => openFilePicker("case")}>
                      <strong>{t("Dokumenty sprawy")}</strong>
                      <small>{t("Wybierz pliki z akt do tej wiadomości.")}</small>
                    </Button>
                    <Button variant="secondary" type="button" role="menuitem" data-help-text={firmCaseId ? t("Wybierz wspólny materiał kancelarii do tej wiadomości.") : t("Biblioteka kancelarii nie jest jeszcze utworzona.")} disabled={!firmCaseId} onClick={() => openFilePicker("firm")}>
                      <strong>{t("Wzory i wiedza kancelarii")}</strong>
                      <small>{firmCaseId ? t("Wzory pism i know-how kancelarii.") : t("Biblioteka kancelarii nie jest jeszcze utworzona.")}</small>
                    </Button>
                  </div>
                </Disclosure>
                {developerMode ? (
                  <Button variant="secondary"
                    type="button"
                    onClick={() => {
                      setSettingsSection("skills");
                      setActiveTab("settings");
                    }}
                  >
                    {t("⚙ Skille")}
                  </Button>
                ) : null}
                <AnswerScopeField value={answerScope} onChange={setAnswerScope} provider={runtimeProvider} model={model} working={executing} />
                <span className="chat-composer-spacer" />
                {/* A running answer can be stopped (a turn may take minutes); what the model wrote
                    so far stays in the chat as a working draft. */}
                {executing && runningExecution ? (
                  <Button variant="secondary"
                    type="button"
                    disabled={stopRequested}
                    onClick={() => {
                      // One button ends the whole work: the automatic steps too, not only the one running now.
                      autoStopRef.current = true;
                      setAutoNext(null);
                      waitingTurnRef.current?.abort();
                      const running = runningExecutionRef.current;
                      if (!running) return;
                      setStopRequested(true);
                      void cancelExecution(running).catch(() => setStopRequested(false));
                    }}
                  >
                    {stopRequested ? t("Zatrzymywanie…") : t("Zatrzymaj")}
                  </Button>
                ) : null}
                <Button variant="primary"
                  type="button"
                  disabled={!canSend && !canQueueInterjection}
                  data-help-target="send"
                  data-help-text={t("Wyślij pytanie i wybrane załączniki do asystenta.")}
                  onClick={() => (canSend ? void sendMessage() : queueInterjection())}
                >
                  {canQueueInterjection ? t("Wtrąć przed następnym krokiem") : queuedInterjection ? t("Wtrącenie czeka…") : pendingFirstMessage && firstMessageFilesPending ? t("Czeka na pliki…") : executing || pendingFirstMessage ? "Wysyłanie…" : t("Wyślij")}
                </Button>
              </div>
              {filesPanelVisible ? (
                <div className="chat-case-file-picker" hidden={Boolean(filePreview)} aria-label={t("Pliki do dołączenia")}>
                  <div className="chat-file-picker-tabs" role="tablist">
                    <Button variant="secondary"
                      type="button"
                      role="tab"
                      aria-selected={pickerTab === "case"}
                      onClick={() => setPickerTab("case")}
                    >
                      {t("Dokumenty sprawy (")}{documentAttachments.filter((attachment) => attachment.caseId !== firmCaseId).length})
                    </Button>
                    <Button variant="secondary"
                      type="button"
                      role="tab"
                      aria-selected={pickerTab === "firm"}
                      disabled={!firmCaseId}
                      title={firmCaseId ? undefined : t("Biblioteka kancelarii nie jest jeszcze utworzona (zakładka Kancelaria)")}
                      onClick={() => setPickerTab("firm")}
                    >
                      {t("Wzory i know-how kancelarii (")}{selectedFirmKeys.size})
                    </Button>
                    <span className="chat-file-picker-count">
                      {selectedFileCount > documentLimit
                        ? t("{documentLimit} plików w całości + {count} przeszukiwanych", { documentLimit, count: selectedFileCount - documentLimit })
                        : <>{selectedFileCount} z {documentLimit} {t("plików")}</>}
                    </span>
                    <Button variant="secondary" type="button" title={t("Schowaj panel plików")} onClick={() => changeFilesPanelOpen(false)}>
                      {t("Ukryj")}
                    </Button>
                  </div>
                  {pickerNotice ? <p className="chat-inline-error" role="status">{pickerNotice}</p> : null}
                  {caseId && (canReadCaseOriginals || canAnalyzeCase) ? (
                    <ReadyFiles key={`ready:${caseId}`} caseId={caseId} files={readyFiles(artifacts, messages, canReadCaseOriginals)} canReadOriginals={canReadCaseOriginals} />
                  ) : null}
                  {documentFit?.estimate ? (
                    <div
                      className={`chat-file-fit ${documentFit.estimate.fits ? "" : "chat-file-fit-over"}`}
                      role="status"
                    >
                      <div className="chat-file-fit-bar">
                        <span
                          style={{
                            width: `${Math.min(100, Math.round((documentFit.estimate.neededTokens / Math.max(1, documentFit.estimate.budgetTokens)) * 100))}%`
                          }}
                        />
                      </div>
                      <small>
                        {t("Okno modelu na dokumenty: ~")}{Math.round(documentFit.estimate.neededTokens / 1000)} {t("tys. z")}{" "}
                        {Math.round(documentFit.estimate.budgetTokens / 1000)} {t("tys. tokenów")}
                        {documentFit.estimate.fits
                          ? ""
                          : t(" - za dużo; największe: {value}. Wyślę początkową część, a w odpowiedzi wskażę, co pominięto; aby objąć całość, odznacz część plików.", { value: [...documentFit.estimate.documents]
                              .sort((left, right) => right.tokens - left.tokens)
                              .slice(0, 3)
                              .map((document) => `${fileLabel(document.documentId, document.title)} (~${Math.round(document.tokens / 1000)} tys.)`)
                              .join(", ") })}
                      </small>
                    </div>
                  ) : null}
                  {pickerTab === "firm" && firmCaseId ? (
                    <FirmFilePicker
                      key={`${firmCaseId}:${canReadFirmOriginals}`}
                      firmCaseId={firmCaseId}
                      canReadOriginals={canReadFirmOriginals}
                      selected={selectedFirmKeys}
                      reloadToken={firmPickerReload}
                      onChange={(picks, select) => pickFiles(picks, select, firmCaseId)}
                      onNames={setFirmFileNames}
                    />
                  ) : (
                  <>
                  <div className="chat-case-file-picker-head">
                    <strong>
                      {t("Dokumenty sprawy")}
                      <InfoTip>
                        {t("Zaznaczone pliki idą z wiadomością, z numerami stron. Plik zanonimizowany trafia do modelu tylko w wersji z symbolami, plik bez anonimizacji jako tekst jawny.")}
                      </InfoTip>
                    </strong>
                    <Button variant="secondary"
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t("Dodaj pliki do sprawy")}
                    </Button>
                  </div>
                  {!canReadCaseOriginals && caseId ? <small>{t("Wersje źródłowe wymagają uprawnienia do danych oryginalnych.")}</small> : null}
                  {(() => {
                    const view = caseFileListView(caseFilesLoad, caseId, caseFiles.length, caseFilesRetrying);
                    if (view.kind === "failed") {
                      return (
                        <p className="chat-inline-error" role="alert">
                          {view.text}{" "}
                          <Button variant="secondary"
                            type="button"
                            disabled={caseFilesLoad?.status === "loading"}
                            onClick={() => {
                              setCaseFilesRetries(0);
                              setCaseFilesReload((value) => value + 1);
                            }}
                          >
                            {t("Spróbuj ponownie")}
                          </Button>
                        </p>
                      );
                    }
                    if (view.kind === "loading") return <small role="status">{view.text}</small>;
                    if (view.kind === "empty") return <small>{view.text}</small>;
                    return null;
                  })()}
                  {caseFiles.length > 1 ? (
                    <div className="chat-case-file-filters">
                      <TextInput
                        type="search"
                        value={caseFileQuery}
                        placeholder={t("Szukaj w plikach sprawy")}
                        aria-label={t("Szukaj w plikach sprawy")}
                        onChange={(event) => setCaseFileQuery(event.target.value)}
                      />
                      <ChoiceSelect
                        label={t("Kolejność plików")}
                         hideLabel
                         value={caseFileSort}
                         options={[
                           { value: "kind", label: t("Według rodzaju") },
                           { value: "name", label: t("Nazwa A-Z") },
                           { value: "newest", label: t("Najnowsze") },
                           { value: "oldest", label: t("Najstarsze") }
                         ]}
                         onValueChange={(value) => setCaseFileSort(value as CaseFileSort)}
                      />
                      <small role="status">
                        {caseFileQuery.trim()
                          ? t("Pokazano {shown} z {all}", { shown: String(caseFileListing(caseFiles, caseFileQuery, caseFileSort).length), all: String(caseFiles.length) })
                          : t("Plików: {count}", { count: String(caseFiles.length) })}
                      </small>
                    </div>
                  ) : null}
                  {(() => {
                    // Bulk selection of the files shown (after the search): ready ones only; the limit
                    // of files per message is kept by pickFiles (user 2026-12-15: "masowe zaznaczanie plików").
                    if (caseFiles.length < 2) return null;
                    const shown = caseFileListing(caseFiles, caseFileQuery, caseFileSort);
                    const picks = shown
                      .filter((item) => canReadUploadText(item) && item.processing && item.processing.chunkIndices.length > 0)
                      .map((item) => ({ kind: "document" as const, documentId: item.processing!.documentId, chunkIndices: item.processing!.chunkIndices }));
                    const picked = picks.filter((pick) => documentAttachments.some((attachment) => attachment.documentId === pick.documentId));
                    if (!picks.length) return null;
                    return (
                      <div className="chat-case-file-bulk">
                        <Button variant="secondary"
                          type="button"
                          disabled={picked.length === picks.length}
                          onClick={() => pickFiles(picks, true, caseId)}
                        >
                          {caseFileQuery.trim()
                            ? t("Zaznacz wyszukane gotowe ({count})", { count: String(picks.length) })
                            : t("Zaznacz wszystkie gotowe ({count})", { count: String(picks.length) })}
                        </Button>
                        <Button variant="secondary"
                          type="button"
                          disabled={picked.length === 0}
                          onClick={() => pickFiles(picked, false, caseId)}
                        >
                          {t("Odznacz wszystkie ({count})", { count: String(picked.length) })}
                        </Button>
                      </div>
                    );
                  })()}
                  {caseFiles.length > 0 && caseFileQuery.trim() && caseFileListing(caseFiles, caseFileQuery, caseFileSort).length === 0 ? (
                    <small>{t("Żaden plik sprawy nie pasuje do wyszukiwania.")}</small>
                  ) : null}
                  {caseFiles.length === 0 ? null : (
                    <ul className="chat-case-file-picker-list">
                      {/* Grouped by kind of file, as in the case files (types kept, not flattened). */}
                      {caseFileListing(caseFiles, caseFileQuery, caseFileSort)
                        .map(
                        (item, position, sorted) => {
                          const category = caseFileCategory({ kind: "", filename: item.filename, mediaType: item.mediaType, archive: item.archive });
                          const firstOfKind = caseFileSort === "kind" && (position === 0 || caseFileCategory({ kind: "", filename: sorted[position - 1]!.filename, mediaType: sorted[position - 1]!.mediaType, archive: sorted[position - 1]!.archive }) !== category);
                          const ready =
                            Boolean(
                              canReadUploadText(item) && item.processing &&
                              item.processing.chunkIndices.length > 0
                            );
                          const selected =
                            Boolean(
                              item.processing &&
                              documentAttachments.some(
                                (attachment) =>
                                  attachment.documentId ===
                                    item.processing!.documentId
                              )
                            );
                          return (
                            <Fragment key={item.uploadId}>
                            {firstOfKind ? (
                              <li className="chat-case-file-group" aria-hidden="true">
                                {t(CASE_FILE_CATEGORIES.find((entry) => entry.category === category)?.label ?? "Inne")}
                              </li>
                            ) : null}
                            <li
                              draggable={ready}
                              title={ready ? t("Przeciągnij do pola wiadomości, aby dołączyć") : undefined}
                              onDragStart={(event) => {
                                const processing = item.processing;
                                if (!ready || !processing) return;
                                event.dataTransfer.setData(CASE_DOCUMENT_DRAG, JSON.stringify({ documentId: processing.documentId, chunkIndices: processing.chunkIndices }));
                                event.dataTransfer.effectAllowed = "copy";
                              }}
                            >
                              <label>
                                <Checkbox
                                  disabled={
                                    !ready
                                  }
                                  checked={
                                    selected
                                  }
                                  onChange={(event) => {
                                    const processing = item.processing;
                                    if (!processing) return;
                                    pickFiles(
                                      [{ kind: "document", documentId: processing.documentId, chunkIndices: processing.chunkIndices }],
                                      event.target.checked,
                                      caseId
                                    );
                                  }}
                                />
                                <span>
                                  <strong>
                                    {item.filename}
                                  </strong>
                                  <small
                                    className={
                                      caseFileErrors[item.uploadId] && pickerAnonymizing !== item.uploadId
                                        ? "chat-source-warning"
                                        : undefined
                                    }
                                  >
                                    {caseFileStatusText(item, {
                                      busy: pickerAnonymizing === item.uploadId,
                                      progress: documentProgress[item.uploadId],
                                      error: caseFileErrors[item.uploadId],
                                      reviewing: privacyPreviews.some((entry) => entry.request.caseId === caseId && entry.request.fileName === item.filename)
                                    })}
                                  </small>
                                </span>
                              </label>
                              {canReadCaseOriginals && !item.processing && canWriteCase(selectedCase) ? (
                                <>
                                <Button variant="secondary"
                                  type="button"
                                  disabled={pickerAnonymizing !== null}
                                  onClick={() => {
                                    setPickerAnonymizing(item.uploadId);
                                    setCaseFileErrors(({ [item.uploadId]: _cleared, ...rest }) => rest);
                                    void withDocumentProgress(item.uploadId, caseId, (progressId) =>
                                      processStoredCaseFile(caseId, item.uploadId, undefined, progressId)
                                    )
                                      .then((review) => previewThenFinalize(caseId, review, item.filename, false))
                                      .then((result) => {
                                        if (!result) return;
                                        pickFiles(
                                          [{ kind: "document", documentId: result.documentId, chunkIndices: result.chunks.map((chunk) => chunk.index) }],
                                          true,
                                          caseId
                                        );
                                        setWorkspaceRefresh((value) => value + 1);
                                      })
                                      .catch((error) =>
                                        setCaseFileErrors((current) => ({
                                          ...current,
                                          [item.uploadId]: error instanceof Error ? error.message : String(error)
                                        }))
                                      )
                                      .finally(() => setPickerAnonymizing(null));
                                  }}
                                >
                                  {pickerAnonymizing === item.uploadId ? "Przetwarzam…" : t("Anonimizuj i zaznacz")}
                                </Button>
                                <Button variant="secondary"
                                  type="button"
                                  disabled={pickerAnonymizing !== null}
                                  title={t("Tylko odczyt tekstu, bez anonimizacji - plik trafi do modelu z jawnymi danymi")}
                                  onClick={() => {
                                    if (
                                      !window.confirm(
                                        t("„{filename}” trafi do modelu bez anonimizacji, z danymi osobowymi w jawnej postaci. Kontynuować?", { filename: item.filename }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie.")
                                      )
                                    ) {
                                      return;
                                    }
                                    setPickerAnonymizing(item.uploadId);
                                    setCaseFileErrors(({ [item.uploadId]: _cleared, ...rest }) => rest);
                                    void withDocumentProgress(item.uploadId, caseId, (progressId) =>
                                      processStoredCaseFile(caseId, item.uploadId, undefined, progressId, { detect: false })
                                    )
                                      .then((review) => previewThenFinalize(caseId, review, item.filename, true))
                                      .then((result) => {
                                        if (!result) return;
                                        pickFiles(
                                          [{ kind: "document", documentId: result.documentId, chunkIndices: result.chunks.map((chunk) => chunk.index) }],
                                          true,
                                          caseId
                                        );
                                        setWorkspaceRefresh((value) => value + 1);
                                      })
                                      .catch((error) =>
                                        setCaseFileErrors((current) => ({
                                          ...current,
                                          [item.uploadId]: error instanceof Error ? error.message : String(error)
                                        }))
                                      )
                                      .finally(() => setPickerAnonymizing(null));
                                  }}
                                >
                                  {t("Tylko odczyt i zaznacz")}
                                </Button>
                                </>
                              ) : null}
                              {ready ? (
                                <Button variant="link"
                                  type="button"
                                  onClick={() => openCaseDocument(item)}
                                >
                                  {t("Podgląd")}
                                </Button>
                              ) : null}
                            </li>
                            </Fragment>
                          );
                        }
                      )}
                    </ul>
                  )}
                  </>
                  )}
                </div>
              ) : null}
              {pendingFinalDocument && canReadCaseOriginals ? (
                <div className="chat-final-document">
                  <div>
                    <strong>
                      {t("Finalny dokument z przywróconymi danymi")}
                      <InfoTip label={t("Jak przywracane są dane w dokumencie?")}>{t("Każdy dokument ma własny klucz do przywracania danych. To samo oznaczenie może odpowiadać innym danym w dwóch różnych plikach.")}</InfoTip>
                    </strong>
                  </div>
                  {finalReview ? (
                    <DeanonymizationReview
                      preview={finalReview.preview}
                      busy={finalDocumentBusy}
                      onCorrect={async (restoration, text, remember) => {
                        if (
                          remember &&
                          restoration.canonical &&
                          restoration.gender &&
                          restoration.case
                        ) {
                          await saveNameForm({
                            canonical: restoration.canonical,
                            gender: restoration.gender,
                            case: restoration.case,
                            text: text.trim()
                          });
                        }
                        setFinalReview((current) =>
                          current
                            ? {
                                ...current,
                                preview: applyAliasCorrection(
                                  current.preview,
                                  restoration.alias,
                                  text
                                ),
                                overrides: {
                                  ...current.overrides,
                                  [restoration.alias]: text.trim()
                                }
                              }
                            : current
                        );
                      }}
                      onConfirm={() => void finalizePendingDocument()}
                      onCancel={() => setFinalReview(null)}
                    />
                  ) : (
                  <>
                  <div className="chat-form-row compact">
                    <Button variant="primary"
                      type="button"
                      disabled={finalDocumentBusy}
                      onClick={() =>
                        void reviewPendingDocument()
                      }
                    >
                      {finalDocumentBusy
                        ? "Przywracam dane…"
                        : t("Przywróć dane i sprawdź przed zapisem")}
                    </Button>
                    <Button variant="secondary"
                      type="button"
                      disabled={finalDocumentBusy}
                      onClick={async () => {
                        try {
                          const blob =
                            await downloadGeneratedArtifact(
                              pendingFinalDocument.caseId,
                              pendingFinalDocument.artifactId
                            );
                          const savedPath = await downloadBlob(
                            blob,
                            "LexMachina-tokenized." +
                              pendingFinalDocument.format
                          );
                          if (savedPath) {
                            setGeneratedDocumentMessage(`Wersja tokenizowana zapisana: ${savedPath}`);
                          } else if (savedPath === false) {
                            setGeneratedDocumentMessage(t("Anulowano zapis."));
                          }
                        } catch (error) {
                          setExecutionError(
                            error instanceof Error
                              ? error.message
                              : String(error)
                          );
                        }
                      }}
                    >
                      {t("Pobierz wersję z oznaczeniami zamiast danych")}
                    </Button>
                  </div>
                  </>
                  )}
                </div>
              ) : null}
              {generatedDocumentMessage ? (
                <p className="chat-inline-success">
                  {generatedDocumentMessage}
                </p>
              ) : null}
              {contractModeRequest && contractModeRequest.caseId === caseId ? (
                <div className="chat-contract-mode" role="group" aria-label={t("Tryb analizy umowy")}>
                  <strong>
                    {contractModeRequest.setByServer ? t("Tryb pracy z umową ustawiono według Twojej prośby. Zmienić go?") : t("Wybierz tryb pracy z umową")}
                    <InfoTip>
                      {contractModeRequest.setByServer
                        ? t("Inny tryb zastąpi ustawiony, a wiadomość zostanie wysłana ponownie. Wybór ustawionego trybu tylko zamyka tę propozycję.")
                        : t("Tryb ustawia się raz dla sprawy. Po wyborze wiadomość zostanie wysłana ponownie.")}
                    </InfoTip>
                  </strong>
                  <div className="chat-contract-mode-options">
                    {CONTRACT_MODES.map((option) => (
                      <Button variant={option.mode === contractModeRequest.suggested ? "primary" : "secondary"}
                        key={option.mode}
                        type="button"
                        disabled={contractModeBusy}
                        onClick={() => void chooseContractMode(option.mode)}
                        title={option.hint}
                      >
                        {t(option.label)}
                        {option.mode === contractModeRequest.suggested ? (contractModeRequest.setByServer ? t(" (ustawiony)") : t(" (sugerowany)")) : ""}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
              {unverifiedDraftRequest && unverifiedDraftRequest.caseId === caseId ? (
                <div className="chat-contract-mode" role="group" aria-label={t("Projekt z niezweryfikowanymi powołaniami")}>
                  <strong>
                    {t("Zapisać pismo jako projekt?")}
                    <InfoTip label={t("Co się stanie po potwierdzeniu?")}>{t("Aplikacja zapisze Twoją decyzję w historii tej sesji i ponownie wyśle wiadomość.")}</InfoTip>
                  </strong>
                  <div className="chat-contract-mode-options">
                    <Button variant="primary" type="button" disabled={executing} onClick={saveUnverifiedDraft}>
                      {t("Zapisz jako projekt")}
                    </Button>
                    <Button variant="secondary" type="button" onClick={() => setUnverifiedDraftRequest(null)}>
                      {t("Nie zapisuj")}
                    </Button>
                  </div>
                  <small>{t("Plik dostanie osobną pierwszą stronę „PROJEKT – NIE SKŁADAĆ BEZ WERYFIKACJI” z listą niezweryfikowanych powołań.")}</small>
                </div>
              ) : null}
              {pleadingDecisionOffer && pleadingDecisionOffer.caseId === caseId && !executing ? (
                <PleadingDecisionBar
                  decision={pleadingDecisionOffer}
                  developer={developerMode}
                  onApprove={() => {
                    const step = pleadingDecisionOffer.checkpoint;
                    setPleadingDecisionOffer(null);
                    void executeMessage(PLEADING_APPROVE_MESSAGE, { autoStep: 0, autoMeta: `zatwierdzenie · ${step}` });
                  }}
                  onChange={() => {
                    setPleadingDecisionOffer(null);
                    document.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus();
                  }}
                />
              ) : null}
              {skillSwitchOffer && skillSwitchOffer.caseId === caseId && !executing ? (
                <div className="chat-contract-mode" role="group" aria-label={t("Zmiana rodzaju pisma")}>
                  <strong>
                    {switchTitle(skillSwitchOffer.offer)}
                    <InfoTip>
                      {skillSwitchOffer.offer.direction === "ESCALATION"
                        ? developerMode
                          ? t("Pismo procesowe powstaje etapami (W1-W3); przed startem aplikacja poprosi o akceptację. Rozmowa zostaje w wątku.")
                          : t("Pismo procesowe powstaje etapami; przed startem aplikacja poprosi o akceptację. Rozmowa zostaje w wątku.")
                        : developerMode
                          ? t("Proces przygotowania pisma procesowego tej sprawy zostanie zamknięty; rozmowa zostaje w wątku.")
                          : t("Rozpoczęte pismo procesowe tej sprawy zostanie zamknięte; rozmowa zostaje w wątku.")}
                    </InfoTip>
                  </strong>
                  {skillSwitchOffer.offer.reason ? <small>{skillSwitchOffer.offer.reason}</small> : null}
                  <div className="chat-contract-mode-options">
                    <Button variant="primary" type="button" onClick={() => void acceptSkillSwitch()}>
                      {skillSwitchOffer.offer.direction === "ESCALATION" ? t("Przełącz na pismo procesowe") : t("Przełącz na pismo proste")}
                    </Button>
                    <Button variant="secondary" type="button" onClick={() => setSkillSwitchOffer(null)}>
                      {t("Zostań przy obecnym")}
                    </Button>
                  </div>
                </div>
              ) : null}
              {workflowRecoveryRequest && workflowRecoveryRequest.caseId === caseId ? (
                <div className="chat-contract-mode" role="group" aria-label={t("Etap sprawy")}>
                  {workflowRecoveryRequest.recovery.kind === "process-start" ? (
                    <>
                      <strong>
                        {developerMode ? t("Uruchomić proces przygotowania pisma procesowego?") : t("Przygotować pismo procesowe etapami?")}
                        <InfoTip>
                          {developerMode
                            ? t("Etapy: W1 rama, W2 projekt, W3 weryfikacja. Plik .docx powstaje sam (szkic po W2, gotowe pismo po W3); dokumenty sprawy i materiały kancelarii są dostępne w każdym etapie.")
                            : t("Etapy: rama, projekt, weryfikacja. Plik .docx powstaje sam (szkic po projekcie, gotowe pismo po weryfikacji); dokumenty sprawy i materiały kancelarii są dostępne w każdym etapie.")}
                        </InfoTip>
                      </strong>
                      <small>{pleadingEstimate(runtimeProvider)}</small>
                      <div className="chat-contract-mode-options">
                        {workflowRecoveryRequest.recovery.acceptOnly ? (
                          <Button variant="primary"
                            type="button"
                            disabled={workflowRecoveryBusy}
                            onClick={() => void recoverWorkflow()}
                          >
                            {t("Akceptuję start")}
                          </Button>
                        ) : (
                          <>
                            <Button variant="primary"
                              type="button"
                              disabled={workflowRecoveryBusy}
                              onClick={() => void recoverWorkflow("CHECKPOINT")}
                              title={t("po każdym etapie potwierdzasz wynik")}
                            >
                              {t("Z potwierdzaniem etapów")}
                            </Button>
                            <Button variant="secondary"
                              type="button"
                              disabled={workflowRecoveryBusy}
                              onClick={() => void recoverWorkflow("AUTO")}
                              title={developerMode ? t("etapy przechodzą bez pytania; HYBRID-VAL przed plikiem nadal obowiązuje") : t("etapy przechodzą bez pytania; kontrola końcowa przed plikiem nadal obowiązuje")}
                            >
                              {t("Automatycznie")}
                            </Button>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <strong>
                        {t(workflowRecoveryRequest.recovery.title)}
                        <InfoTip>{t("Dotychczasowy przebieg zostaje w historii czatu; wiadomość zostanie wysłana ponownie.")}</InfoTip>
                      </strong>
                      <div className="chat-contract-mode-options">
                        <Button variant="primary"
                          type="button"
                          disabled={workflowRecoveryBusy}
                          onClick={() => void recoverWorkflow()}
                        >
                          {t("Rozpocznij nowy etap")}
                        </Button>
                        <Button variant="secondary"
                          type="button"
                          disabled={workflowRecoveryBusy}
                          onClick={() => setWorkflowRecoveryRequest(null)}
                        >
                          {t("Anuluj")}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
              {executionError ? (
                <div className="chat-error-diagnostic">
                  <p className="chat-inline-error">
                    {developerMode || !executionDiagnostic
                      ? executionError
                      : plainErrorMessage(executionDiagnostic.code, executionError, executionDiagnostic.reason)}
                  </p>
                  {developerMode && executionDiagnostic ? (
                    <Disclosure>
                      <DisclosureSummary>
                        {t("Pełne informacje diagnostyczne")}
                      </DisclosureSummary>
                      <dl>
                        <div>
                          <dt>{t("Kod")}</dt>
                          <dd>
                            <code>
                              {executionDiagnostic.code}
                            </code>
                          </dd>
                        </div>
                        {executionDiagnostic.status !== undefined ? (
                          <div>
                            <dt>HTTP</dt>
                            <dd>
                              {executionDiagnostic.status}
                            </dd>
                          </div>
                        ) : null}
                        {executionDiagnostic.stage ? (
                          <div>
                            <dt>{t("Etap")}</dt>
                            <dd>
                              <code>
                                {executionDiagnostic.stage}
                              </code>
                            </dd>
                          </div>
                        ) : null}
                        {executionDiagnostic.reason ? (
                          <div>
                            <dt>{t("Powód")}</dt>
                            <dd>
                              <code>
                                {executionDiagnostic.reason}
                              </code>
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      {executionDiagnostic.description ? (
                        <pre>
                          {t(executionDiagnostic.description)}
                        </pre>
                      ) : null}
                      {executionDiagnostic.trace &&
                      executionDiagnostic.trace.length > 0 ? (
                        <ol className="chat-error-trace">
                          {executionDiagnostic.trace.map(
                            (event, index) => (
                              <li
                                key={
                                  String(
                                    event.sequence ??
                                      index
                                  ) +
                                  ":" +
                                  String(
                                    event.target ??
                                      ""
                                  )
                                }
                              >
                                <code>
                                  {event.sequence ??
                                    index + 1}
                                  {" · "}
                                  {event.type ??
                                    "event"}
                                  {" · "}
                                  {event.target ??
                                    "unknown"}
                                  {" · "}
                                  {event.status ??
                                    "?"}
                                </code>
                                {event.detail ? (
                                  <span>
                                    {event.detail}
                                  </span>
                                ) : null}
                              </li>
                            )
                          )}
                        </ol>
                      ) : null}
                    </Disclosure>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
            </section>
            {filePreview?.processing ? (
              <CaseDocumentPreview
                key={`${caseId}:${canReadCaseOriginals}`}
                caseId={caseId}
                protectedOnly={!canReadCaseOriginals}
                documentId={filePreview.processing.documentId}
                title={filePreview.filename}
                file={filePreview}
                caseFiles={caseFiles}
                onSelect={openCaseDocument}
                clearText={filePreview.processing.anonymized === false}
                onBack={() => openFilePicker("case")}
                onClose={() => {
                  setPreviewedFile(null);
                }}
                attached={documentAttachments.some((attachment) =>
                  attachment.caseId === caseId && attachment.documentId === filePreview.processing?.documentId
                )}
                onAttach={filePreview.processing.chunkIndices.length > 0 ? () => {
                  const processing = filePreview.processing!;
                  const attached = documentAttachments.some((attachment) =>
                    attachment.caseId === caseId && attachment.documentId === processing.documentId
                  );
                  pickFiles([{ kind: "document", documentId: processing.documentId, chunkIndices: processing.chunkIndices }], !attached, caseId);
                } : undefined}
                attachmentNotice={pickerNotice}
              />
            ) : null}
          </div>
        ) : null}

        {activeTab === "home" ? (
          <HomeDashboard
            user={user}
            cases={cases}
            onOpenAllCases={() => setActiveTab("cases")}
            assistantSetup={assistantSetupNotice}
            modelLabel={
              selectedModel?.displayName ??
              (model ? model : "")
            }
            modelStatus={
              (PRIMARY_MODEL_SOURCES.find((item) => item.id === provider)?.label ?? provider) +
              (provider === "local"
                ? localModelReady
                  ? t(" · działa")
                  : localModelStarting || localStartBusy
                    ? " · uruchamianie"
                    : localRuntimeStatus
                      ? " · zatrzymany"
                      : " · sprawdzanie stanu"
                : "")
            }
            conversationDraft={homeConversationDraft}
            onConversationDraftChange={setHomeConversationDraft}
            navigationBusy={navigationBlocked}
            onStartConversation={async ({ task, caseId: submittedCaseId, topic }) => {
              if (executing && !caseBusy && parallel?.mayOpenBeside && task.trim()) {
                if (submittedCaseId) {
                  if (submittedCaseId === caseId || !canWriteCase(matterCases.find((item) => item.caseId === submittedCaseId))) return;
                  drafts.edit(submittedCaseId, (current) => (current.trim() && current !== task ? `${current.trimEnd()}\n\n${task}` : task));
                  switchToCase(submittedCaseId);
                } else {
                  await createCaseBeside(topic.trim() || questionTitle(task), task);
                }
                setHomeConversationDraft({ task: "", caseId: "", topic: "" });
                return;
              }
              if (caseBusy || creatingCase.current || executing || sendingMessage.current || !task.trim()) return;
              let targetCaseId = submittedCaseId;
              if (targetCaseId) {
                if (!canWriteCase(matterCases.find((item) => item.caseId === targetCaseId))) return;
                const current = drafts.get(targetCaseId).trimEnd();
                if (current && current !== task && current.length + 2 + task.length > 20_000) {
                  setCaseError(t("Szkice są za długie, aby je połączyć. Skróć wiadomość lub otwórz szkic w sprawie."));
                  return;
                }
                switchToCase(targetCaseId);
                setActiveTab("chat");
              } else {
                try {
                  targetCaseId = await createLocalCase(topic.trim() || questionTitle(task));
                } catch {
                  return;
                }
              }
              setQuery((current) => current.trim() && current !== task ? `${current.trimEnd()}

${task}` : task, targetCaseId);
              // A new case: the message is sent at once (a draft stays when the assistant is not ready).
              if (!submittedCaseId) setPendingFirstMessage({ caseId: targetCaseId, text: task.trim() });
              setHomeConversationDraft((current) =>
                current.task === task && current.topic === topic && current.caseId === submittedCaseId
                  ? { task: "", caseId: "", topic: "" }
                  : current
              );
              requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".chat-composer textarea")?.focus());
            }}
            onOpenSearchSettings={() => {
              dismissWebSearchSetup();
              setSettingsSection("mcp");
              setActiveTab("settings");
              requestWebSearchSetup();
            }}
            onDismissSearchSetup={offerWebSearchSetup ? dismissWebSearchSetup : undefined}
            refreshToken={scheduleRefresh}
            onOpenCase={(nextCaseId) => {
              if (caseBusy) return;
              switchToCase(nextCaseId);
              setActiveTab("chat");
            }}
            onOpenCalendar={() => setActiveTab("calendar")}
            onOpenInvoices={() => setActiveTab("invoices")}
            onOpenFirm={() => setActiveTab("firm")}
            onOpenModels={developerMode ? () => {
              setActiveTab("settings");
              setSettingsSection("models");
            } : undefined}
            onNewCase={startNewCase}
            onRenameCase={renameMatter}
          />
        ) : null}

        {activeTab === "cases" ? (
          <CaseListPage
            cases={cases}
            currentCaseId={caseId}
            navigationBusy={navigationBlocked}
            onOwnershipTransferred={() => refreshCases()}
            onOpenCase={(nextCaseId) => {
              if (caseBusy) return;
              switchToCase(nextCaseId);
              setActiveTab("chat");
            }}
            onNewCase={startNewCase}
            onRenameCase={renameMatter}
            onArchive={async (ids, archive) => {
              if (archive && ids.some((id) => matterWorking(id))) throw new Error(t("Ta sprawa jeszcze pracuje. Zatrzymaj ją albo poczekaj na wynik."));
              for (const id of ids) await (archive ? archiveCase(id) : unarchiveCase(id));
              await refreshCases();
            }}
          />
        ) : null}

        {activeTab === "search" ? (
          <McpSearchPanel />
        ) : null}

        {activeTab === "invoices" ? (
          <InvoicesPanel
            developerMode={developerMode}
            onOpenSettings={openInvoiceSettings}
          />
        ) : null}

        {activeTab === "calendar" ? (
          <CalendarPanel
            cases={cases}
            refreshToken={scheduleRefresh}
            onOpenCase={(nextCaseId) => {
              if (caseBusy) return;
              switchToCase(nextCaseId);
              setCaseSection("people");
              setActiveTab("case");
            }}
            onChanged={() => setScheduleRefresh((value) => value + 1)}
          />
        ) : null}

        {/* Kept mounted while another tab is open: the case files' processing queue (OCR,
            detection, saving) lives in WorkspaceManager and stopped when the tab was left. */}
          <section className="chat-card-stack case-records-view" hidden={activeTab !== "case"}>
            <CaseRecordsHeader
              selectedCase={selectedCase}
              individual={individual}
              caseBusy={caseBusy}
              onRenameCase={renameMatter}
              onOpenChat={() => setActiveTab("chat")}
            />

            {!showSectionNavigationInSidebar ? caseSectionNavigation : null}
            <div className="case-section-body" hidden={caseSection !== "documents"}>
            {activeTab === "case" ? renderStagingPanel() : null}
            {selectedCase ? (
              <div
                className="chat-file-drop-zone"
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "copy";
                }}
                onDrop={handleDrop}
              >
              <WorkspaceManager
                canInstallDocumentComponents={isDesktopShell() && !serverMode && user.appRole === "ADMIN"}
                caseId={caseId}
                title={`Dokumenty sprawy — ${selectedCase.displayName || "Sprawa bez nazwy"}`}
                canWrite={canWriteCase(selectedCase)}
                canReidentify={selectedCase.canReidentify === true}
                refreshToken={workspaceRefresh}
                onArtifactRenamed={rememberArtifactName}
                onReadDocument={canReadCaseOriginals || canAnalyzeCase ? openCaseDocument : undefined}
                onPendingReviewChange={setPendingReviewCaseId}
                compactHeading
              />
              </div>
            ) : null}

            </div>

            <div className="case-section-body" hidden={caseSection !== "people"}>
            <CollapsibleCaseSection
              eyebrow={N_("Terminarz sprawy")}
              title={t("Spotkania, posiedzenia i terminy")}
              count={caseSchedule.length}
              loading={caseScheduleLoading}
              error={caseScheduleError}
              resetKey={selectedCase?.caseId ?? null}
              addLabel={N_("Dodaj termin")}
              hint={N_("Terminy są przypisane do bieżącej sprawy i przechowywane w jej zaszyfrowanych danych. OWNER i EDITOR mogą dopisywać oraz usuwać wpisy.")}
              addForm={
                <div className="matter-schedule-form">
                  <div className="chat-form-row">
                    <ChoiceSelect
                      label={t("Rodzaj terminu")}
                       hideLabel
                       value={scheduleKind}
                       disabled={!canWriteCase(selectedCase) || caseScheduleBusy}
                       options={[
                         { value: "CLIENT_MEETING", label: t("Spotkanie z klientem") },
                         { value: "COURT_HEARING", label: t("Posiedzenie sądu") },
                         { value: "DEADLINE", label: t("Termin") },
                         { value: "OTHER", label: t("Inne") }
                       ]}
                       onValueChange={(value) => setScheduleKind(value as CaseScheduleKind)}
                    />
                    <TextInput
                      type="datetime-local"
                      aria-label={t("Data i godzina terminu")}
                      value={scheduleStartsAt}
                      disabled={
                        !canWriteCase(
                          selectedCase
                        ) ||
                        caseScheduleBusy
                      }
                      onChange={(event) =>
                        setScheduleStartsAt(
                          event.target.value
                        )
                      }
                    />
                  </div>

                  <TextInput
                    value={scheduleTitle}
                    maxLength={180}
                    disabled={
                      !canWriteCase(
                        selectedCase
                      ) ||
                      caseScheduleBusy
                    }
                    placeholder={t("Opis, np. rozprawa apelacyjna")}
                    onChange={(event) =>
                      setScheduleTitle(
                        event.target.value
                      )
                    }
                  />

                  <div className="chat-form-row">
                    <TextInput
                      value={scheduleLocation}
                      maxLength={180}
                      disabled={
                        !canWriteCase(
                          selectedCase
                        ) ||
                        caseScheduleBusy
                      }
                      placeholder={t("Miejsce / sala / adres (opcjonalnie)")}
                      onChange={(event) =>
                        setScheduleLocation(
                          event.target.value
                        )
                      }
                    />
                    <Button variant="primary"
                      type="button"
                      disabled={
                        !canWriteCase(
                          selectedCase
                        ) ||
                        caseScheduleBusy ||
                        !scheduleTitle.trim() ||
                        !scheduleStartsAt
                      }
                      onClick={() =>
                        void saveCaseScheduleEvent()
                      }
                    >
                      {t("Dodaj termin")}
                    </Button>
                  </div>

                  <TextArea
                    value={scheduleNotes}
                    maxLength={2000}
                    disabled={
                      !canWriteCase(
                        selectedCase
                      ) ||
                      caseScheduleBusy
                    }
                    placeholder={t("Notatka do terminu (opcjonalnie)")}
                    onChange={(event) =>
                      setScheduleNotes(
                        event.target.value
                      )
                    }
                  />
                </div>
              }
            >
              {caseSchedule.map(
                (event) => (
                  <div
                    className="matter-schedule-item"
                    key={event.eventId}
                  >
                    <div className="matter-schedule-item-main">
                      <span className="matter-schedule-kind">
                        {caseScheduleKindLabel(
                          event.kind
                        )}
                      </span>
                      <strong>
                        {event.title}
                      </strong>
                      <small>
                        {caseScheduleStartLabel(
                          event.startsAt
                        )}
                        {event.location
                          ? " · " +
                            event.location
                          : ""}
                      </small>
                      {event.notes ? (
                        <p>
                          {event.notes}
                        </p>
                      ) : null}
                    </div>
                    <Button variant="custom"
                      type="button"
                      className="workspace-delete"
                      disabled={
                        !canWriteCase(
                          selectedCase
                        ) ||
                        caseScheduleBusy
                      }
                      onClick={() =>
                        void removeCaseScheduleEvent(
                          event.eventId
                        )
                      }
                    >
                      {t("Usuń")}
                    </Button>
                  </div>
                )
              )}
            </CollapsibleCaseSection>

            <DeadlineCalculatorCard
              caseId={selectedCase?.caseId ?? null}
              canWrite={canWriteCase(selectedCase)}
              onAdded={(created) =>
                setCaseSchedule((current) =>
                  [...current, created].sort((left, right) => left.startsAt.localeCompare(right.startsAt) || left.createdAt.localeCompare(right.createdAt))
                )
              }
            />

            <CaseContactsCard
              caseId={selectedCase?.caseId ?? null}
              canWrite={canWriteCase(selectedCase)}
            />

            </div>

            <div className="case-section-body" hidden={caseSection !== "documents"}>
            {/* With a case, its file manager below is the one place files are added and dropped. */}
            {!selectedCase ? (
            <Panel as="article"
              className="matter-compact-row chat-file-drop-card"
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }}
              onDrop={handleDrop}
            >
              <span className="matter-compact-heading">
                <strong>{t("Dokumenty sprawy")}</strong>
                <span className="matter-compact-count">{t("przeciągnij pliki tutaj")}</span>
                <InfoTip>
                  {t("Pliki trafiają do zaszyfrowanego magazynu sprawy. OCR i decyzja o danych osobowych odbywają się w czacie, plik po pliku.")}
                </InfoTip>
              </span>
              <span className="matter-compact-actions">
                <Button
                  type="button"
                  disabled={false}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {t("+ Dodaj pliki")}
                </Button>
              </span>
            </Panel>
            ) : null}

            </div>

            <div className="case-section-body" hidden={caseSection !== "court"}>
            {selectedCase ? (
              <CaseCourtCard
                key={`court-${caseId}`}
                caseId={caseId}
                canWrite={canWriteCase(selectedCase)}
                onScheduleChanged={() => setScheduleRefresh((count) => count + 1)}
              />
            ) : null}

            </div>

            <div className="case-section-body" hidden={caseSection !== "record"}>
            {selectedCase && caseSection === "record" ? (
              <CaseRecordCard caseId={caseId} refreshToken={memoryRefresh} />
            ) : null}

            </div>

            <div className="case-section-body" hidden={caseSection !== "memory"}>
            {selectedCase ? (
              <CaseMemoryCard
                caseId={caseId}
                canWrite={canWriteCase(selectedCase)}
                refreshToken={memoryRefresh}
                onRequestOverview={() => {
                  if (!executing) void executeMessage(CASE_OVERVIEW_REQUEST);
                }}
              />
            ) : null}

            </div>

            <div className="case-section-body" hidden={caseSection !== "manage"}>
            <CompactSettingRow
              title={t("Co model dostaje w rozmowie")}
              summary={t("włączone: {on} z 3", {
                on: [includeCaseKnowledge && canReadCaseOriginals && !selectedCase?.archivedAt, includeFirmKnowledge && canReadFirmOriginals, imagesWithText].filter(Boolean).length
              })}
            >
              <div className="session-knowledge">
                <label className="session-knowledge-option">
                  <Checkbox
                    checked={includeCaseKnowledge && canReadCaseOriginals && !selectedCase?.archivedAt}
                    disabled={!canReadCaseOriginals || Boolean(selectedCase?.archivedAt)}
                    onChange={(event) => setIncludeCaseKnowledge(event.target.checked)}
                  />
                  <span>
                    <strong>{t("Dokumenty tej sprawy")}</strong>
                    <small>
                      {!selectedCase
                        ? t("Niedostępne: wybierz sprawę.")
                        : selectedCase.archivedAt
                          ? t("Niedostępne: sprawa jest zarchiwizowana.")
                          : !canReadCaseOriginals
                            ? t("Wersje źródłowe wymagają uprawnienia do danych oryginalnych.")
                            : t("Fragmenty akt pasujące do pytania trafiają do kontekstu. Model w chmurze może też sam czytać całe akta (tekst po pseudonimizacji).")}
                    </small>
                  </span>
                </label>
                <label className="session-knowledge-option">
                  <Checkbox
                    checked={includeFirmKnowledge && canReadFirmOriginals}
                    disabled={!canReadFirmOriginals}
                    onChange={(event) => setIncludeFirmKnowledge(event.target.checked)}
                  />
                  <span>
                    <strong>{t("Know-how kancelarii")}</strong>
                    <small>
                      {firmKnowledgeWorkspace
                        ? canReadFirmOriginals
                          ? t("Tylko pliki i foldery wybrane poniżej oraz foldery, które kancelaria oznaczyła jako domyślne w rozmowie — nie cała baza.")
                          : t("Wersje źródłowe wymagają uprawnienia do danych oryginalnych.")
                        : t("Niedostępne: kancelaria nie ma jeszcze bazy know-how — dodaj materiały w module Wzory i wiedza.")}
                    </small>
                  </span>
                </label>
                {firmKnowledgeWorkspace && canReadFirmOriginals && includeFirmKnowledge ? (
                  <FirmKnowledgePicker
                    firmCaseId={firmKnowledgeWorkspace.caseId}
                    selection={firmSelection}
                    onChange={setFirmSelection}
                    disabled={false}
                  />
                ) : null}
                <label className="session-knowledge-option">
                  <Checkbox
                    checked={imagesWithText}
                    onChange={(event) => setImagesWithText(event.target.checked)}
                  />
                  <span>
                    <strong>{t("Obrazy stron z tekstem")}</strong>
                    <small>
                      {t("Model w chmurze dostaje też obraz strony (dane osobowe zamaskowane) — pomaga przy tabelach, pieczęciach i odręcznych dopiskach. Zdjęcia bez tekstu idą jako obraz zawsze; modele lokalne czytają tylko tekst.")}
                    </small>
                  </span>
                </label>
              </div>
            </CompactSettingRow>

            <CompactSettingRow
              title={t("Wysiłek modelu")}
              summary={modelEffort === "low" ? t("niski") : modelEffort === "high" ? t("wysoki") : t("średni")}
            >
              <div className="session-knowledge" role="radiogroup" aria-label={t("Wysiłek modelu")}>
                {([
                  ["low", t("Niski"), t("Najszybciej: krótkie pytania i proste pisma.")],
                  ["medium", t("Średni (zalecany)"), t("Zwykła praca nad sprawą: analiza akt i pisma.")],
                  ["high", t("Wysoki"), t("Najdokładniej, ale wolniej i z większym zużyciem limitu konta: złożone sprawy.")]
                ] as Array<[ModelEffort, string, string]>).map(([value, label, hint]) => (
                  <label key={value} className="session-knowledge-option">
                    <NativeInput type="radio" name="model-effort" checked={modelEffort === value} onChange={() => setModelEffort(value)} />
                    <span>
                      <strong>{label}</strong>
                      <small>{hint}</small>
                    </span>
                  </label>
                ))}
                <small>{t("Dotyczy Claude przez konto; inne modele ustawiają rozumowanie same.")}</small>
              </div>
            </CompactSettingRow>

            {selectedCase ? (
              <Panel as="article">
                <p className="eyebrow">{t("Cykl życia")}</p>
                <h2>{t("Zarządzanie sprawą")}</h2>
                <p>{t("ID katalogu:")} <code>{selectedCase.caseId}</code></p>
                <Button
                  type="button"
                  disabled={caseBusy}
                  onClick={() => void toggleArchive()}
                >
                  {selectedCase.archivedAt ? t("Przywróć z archiwum") : t("Archiwizuj sprawę")}
                </Button>

                {selectedCase.role === "OWNER" && user.appRole === "ADMIN" ? (
                  <Disclosure className="matter-danger-zone">
                    <DisclosureSummary>{t("Trwałe usunięcie sprawy")}</DisclosureSummary>
                    <p>{t("Wpisz USUŃ i podaj aktualne hasło.")}</p>
                    <div className="chat-form-row">
                      <TextInput
                        value={deletePhrase}
                        placeholder={t("Wpisz USUŃ")}
                        onChange={(event) => setDeletePhrase(event.target.value)}
                      />
                      <TextInput
                        type="password"
                        value={deletePassword}
                        autoComplete="current-password"
                        placeholder={t("Aktualne hasło")}
                        onChange={(event) => setDeletePassword(event.target.value)}
                      />
                      <Button variant="custom"
                        type="button"
                        className="workspace-delete"
                        disabled={
                          caseBusy ||
                          deletePhrase !== "USUŃ" ||
                          !deletePassword
                        }
                        onClick={() => void permanentlyDeleteCase()}
                      >
                        {t("Usuń sprawę trwale")}
                      </Button>
                    </div>
                  </Disclosure>
                ) : null}
              </Panel>
            ) : null}
            </div>
          </section>

        {activeTab === "firm" ? (
          <section className="chat-card-stack library-workspace">
            {!showSectionNavigationInSidebar ? librarySectionNavigation : null}
            {librarySection === "documents" ? <LibraryDocumentsPanel
              key={`${firmKnowledgeWorkspace?.caseId ?? ""}:${firmKnowledgeWorkspace?.canReidentify === true}`}
              workspace={firmKnowledgeWorkspace}
              user={user}
              currentCase={selectedCase}
              onWorkspaceChange={setFirmKnowledgeWorkspace}
              onManage={() => setLibrarySection("files")}
              onUse={(pick, name) => {
                if (!firmKnowledgeWorkspace || !selectedCase || caseBusy || executing) return;
                setFirmFileNames((names) => ({ ...names, [pickKey(pick)]: name }));
                pickFiles([pick], true, firmKnowledgeWorkspace.caseId);
                setActiveTab("chat");
              }}
            /> : null}
            <div hidden={librarySection !== "knowledge" && !(librarySection === "files" && !firmKnowledgeWorkspace)}>
            <FirmKnowledgePanel
              user={user}
              currentCase={selectedCase}
              onUseHit={(selection) =>
                setDocumentAttachments((current) => upsertAttachment(current, selection))
              }
              onWorkspaceChange={setFirmKnowledgeWorkspace}
            />
            </div>
            {firmKnowledgeWorkspace ? (
              <div hidden={librarySection !== "files"}><WorkspaceManager
                canInstallDocumentComponents={isDesktopShell() && !serverMode && user.appRole === "ADMIN"}
                caseId={firmKnowledgeWorkspace.caseId}
                title={t("Know-how i wzory kancelarii")}
                canReidentify={firmKnowledgeWorkspace.canReidentify === true}
                canWrite={
                  user.appRole === "ADMIN" &&
                  !firmKnowledgeWorkspace.archivedAt
                }
                refreshToken={workspaceRefresh}
              /></div>
            ) : null}
            {librarySection === "case-law" && (isDesktopShell() || user.appRole === "ADMIN") && (
              <CaseLawLibrarySection inline admin={user.appRole === "ADMIN"} />
            )}
          </section>
        ) : null}

        {activeTab === "settings" ? (
          <SettingsWorkspace
            administration={adminActive}
            developerMode={developerMode}
            activeSection={currentSettingsSection}
            onChange={setSettingsSection}
            sections={adminActive ? adminSections : personalSettingsSections}
          >
              {editingModel || currentSettingsSection === "assistant-connection" ? (
                <div className="chat-settings-grid">
            <Panel as="article" className="chat-settings-primary">
              <div data-first-steps-settings />
              <PageHeader
                as="h2"
                variant="plain"
                eyebrow={editingModel ? t("Model główny") : undefined}
                title={editingModel
                  ? selectedModel?.displayName ?? (provider === "local" ? t("Lokalny model główny") : t("Wybierz źródło i model"))
                  : t("Ustawienia połączenia")}
              />
              <div className="chat-settings-field-grid">
              <ChoiceSelect
                label={t("Dostawca")}
                 value={providerGroupOf(provider)}
                 options={providerGroups.map((item) => ({ value: item.id, label: t(item.label) }))}
                 onValueChange={(value) => {
                   setProvider(sourceOfGroup(value as ProviderGroup));
                   setProviderApiKeyInput("");
                   setProviderKeyMessage("");
                   setProviderAccountMessage("");
                 }}
              />
              {provider !== "local" ? (
                <ProviderChannelFieldset
                  provider={provider}
                  serverMode={serverMode}
                  providerAccounts={providerAccounts}
                  providerConfiguration={providerConfiguration}
                  onChoose={(group, channel) => {
                    rememberChannel(group, channel);
                    setProvider(sourceForGroup(group, channel));
                    setProviderApiKeyInput("");
                    setProviderKeyMessage("");
                    setProviderAccountMessage("");
                  }}
                  googleClientBusy={providerAccountBusy}
                  {...(user.appRole === "ADMIN"
                    ? {
                        onGoogleClient: (client: GoogleAccountClient) => {
                          setProviderAccountBusy(true);
                          setGoogleAccountClient(client)
                            .then(({ status }) => setProviderAccounts((current) => ({ ...current, google: status })))
                            .catch(() => setProviderAccountMessage(t("Nie udało się zmienić klienta konta Google.")))
                            .finally(() => setProviderAccountBusy(false));
                        }
                      }
                    : {})}
                />
              ) : null}
              {editingModel ? (
              <label>
                {t("Model")}
                <SelectField
                  value={model}
                  disabled={
                    modelCatalogLoading ||
                    models.length === 0
                  }
                  onChange={(event) => {
                    setModel(
                      event.target.value
                    );
                    saveLastUsedModel(user.userId, { provider, model: event.target.value });
                  }}
                >
                  {modelCatalogLoading ? (
                    <option value="">
                      {t("Odświeżam listę modeli…")}
                    </option>
                  ) : models.length === 0 ? (
                    <option value="">
                      {provider === "local"
                        ? t("Brak zainstalowanych modeli lokalnych")
                        : t("Brak dostępnych modeli")}
                    </option>
                  ) : null}
                  {models.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      disabled={!item.selectable}
                    >
                      {item.displayName}
                      {!item.selectable
                        ? isAccountPrimarySource(provider)
                          ? " · wymaga logowania"
                          : t(" · nieobsługiwany")
                        : ""}
                    </option>
                  ))}
                </SelectField>
              </label>
              ) : null}
              </div>
              {provider === "local" ? (
                <div className="chat-settings-status-row">
                  <span className="chat-settings-status ready">
                    {modelCatalogLoading
                      ? t("Odświeżam lokalny katalog…")
                      : `Wykryto modeli lokalnych: ${models.length}`}
                  </span>
                </div>
              ) : isAccountPrimarySource(provider) ? (
                <div className="chat-settings-status-row">
                  <span
                    className={
                      accountAuthenticated
                        ? "chat-settings-status ready"
                        : "chat-settings-status"
                    }
                  >
                    {accountAuthenticated
                      ? t("Konto połączone")
                      : t("Konto wymaga połączenia")}
                  </span>
                </div>
              ) : (
                <div className="chat-settings-status-row">
                  <span
                    className={
                      providerConfigured
                        ? "chat-settings-status ready"
                        : "chat-settings-status"
                    }
                  >
                    {providerConfigured
                      ? t("Klucz API aktywny")
                      : t("Brak aktywnego klucza API")}
                  </span>
                </div>
              )}
              {modelError ? (
                <p className="chat-inline-error">
                  {modelError === "PROVIDER_NOT_CONFIGURED"
                    ? t("Najpierw dodaj klucz API dla tego dostawcy.")
                    : modelError === "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
                      ? t("Nie znaleziono oficjalnego klienta tego dostawcy. Zainstaluj go z instrukcji poniżej albo wybierz kanał API.")
                      : modelError === "ACCOUNT_SESSION_NOT_AUTHENTICATED"
                        ? t("Najpierw połącz konto użytkownika.")
                        : modelError}
                </p>
              ) : null}
              {editingModel && selectedModel?.contextWindow ? (
                <small>
                  {t("Aktywne okno kontekstu:")} {selectedModel.contextWindow.toLocaleString(currentLocale())} {t("tokenów")}
                  {selectedModel.nativeContextWindow
                    ? ` · natywne: ${selectedModel.nativeContextWindow.toLocaleString(currentLocale())}`
                    : ""}
                  {selectedModel.contextMode === "YARN_EXTENDED"
                    ? " · rozszerzone YaRN"
                    : ""}
                </small>
              ) : null}
              {providerDefinition &&
              provider !== "local" &&
              !model.startsWith("local/") &&
              !isAccountPrimarySource(provider) ? (
                <Button variant="custom"
                  type="button"
                  className="chat-link-action"
                  onClick={() => void openExternalUrl(providerDefinition.apiKeyUrl)}
                >
                  {model
                    ? t("Klucz API dla {label} — otwórz w przeglądarce ↗", { label: providerDefinition.label })
                    : t("Utwórz / pobierz klucz {label} — otwórz w przeglądarce ↗", { label: providerDefinition.label })}
                </Button>
              ) : null}
            </Panel>

            <Panel as="article" className="chat-settings-auth">
              <p className="eyebrow">
                {provider === "local"
                  ? t("Lokalne AI")
                  : isAccountPrimarySource(provider)
                    ? t("Konto użytkownika")
                    : t("Klucz API")}
              </p>
              <h2>
                {provider === "local"
                  ? t("Konfiguracja lokalna")
                  : isAccountPrimarySource(provider)
                    ? t("Połączenie z kontem")
                    : t("Konfiguracja API")}
                {provider === "local" ? (
                  <InfoTip>{t("Modele lokalne działają przez llama.cpp, bez klucza API i bez logowania do konta.")}</InfoTip>
                ) : isAccountPrimarySource(provider) ? (
                  <InfoTip>
                    {t("Lex Machina otwiera okno terminala z oficjalnym klientem")}
                    {runtimeProvider === "openai"
                      ? " Codex CLI"
                      : runtimeProvider === "anthropic"
                        ? " Claude Code"
                        : runtimeProvider === "google"
                          ? providerAccounts.google?.accountClient === "gemini-cli"
                            ? t(" Gemini CLI (po zalogowaniu kontem Google wpisz /quit)")
                            : " Antigravity CLI"
                          : " Grok Build"}
                    {t(", który prowadzi logowanie w przeglądarce. Token OAuth zostaje w kliencie i nie trafia do Lex Machina.")}
                  </InfoTip>
                ) : null}
              </h2>
              {provider === "local" ? (
                <>
                  <div className="chat-local-inventory">
                    <strong>
                      {modelCatalogLoading
                        ? t("Odświeżam lokalny katalog…")
                        : `Zainstalowane modele: ${models.length}`}
                    </strong>
                    {editingModel && models.length > 0 ? (
                      <div className="chat-model-chip-list">
                        {models.map((item) => (
                          <span key={item.id} className="chat-model-chip">
                            {item.displayName}
                          </span>
                        ))}
                      </div>
                    ) : models.length === 0 ? (
                      <small>{t("Brak zainstalowanego modelu lokalnego. Po instalacji aplikacja wykryje go automatycznie.")}</small>
                    ) : null}
                    <Button
                      type="button"
                      disabled={modelCatalogLoading}
                      onClick={() =>
                        setLocalModelsRefreshToken(
                          (value) => value + 1
                        )
                      }
                    >
                      {modelCatalogLoading
                        ? "Odświeżanie…"
                        : t("Odśwież modele lokalne")}
                    </Button>
                  </div>
                </>
              ) : isAccountPrimarySource(provider) ? (
                <>
                  {runtimeProvider === "anthropic" ? (
                    <>
                      <small>
                        {accountSession?.oauthTokenConfigured
                          ? "OAuth setup-token: skonfigurowany"
                          : t("Token OAuth (claude setup-token): nie ustawiono")}
                        <InfoTip>
                          {t("Token z")} <code>{t("claude setup-token")}</code> {t("Lex Machina przekaże do Claude Code jako")}
                          <code> CLAUDE_CODE_OAUTH_TOKEN</code>{t("; w aplikacji desktopowej trafia do systemowego magazynu poświadczeń. W środowisku zarządzanym działa też")} <code>CLAUDE_CODE_OAUTH_REFRESH_TOKEN</code> z
                          <code> CLAUDE_CODE_OAUTH_SCOPES</code>.
                        </InfoTip>
                      </small>
                      {user.appRole === "ADMIN" ? (
                        <>
                          <TextInput
                            type="password"
                            autoComplete="off"
                            value={claudeOAuthToken}
                            placeholder={t("Wklej token z: claude setup-token")}
                            onChange={(event) =>
                              setClaudeOAuthTokenInput(
                                event.target.value
                              )
                            }
                          />
                          <div className="chat-form-row compact">
                            <Button variant="primary"
                              type="button"
                              disabled={
                                claudeOAuthBusy ||
                                !claudeOAuthToken.trim()
                              }
                              onClick={() =>
                                void saveClaudeOAuthToken()
                              }
                            >
                              {claudeOAuthBusy
                                ? "Zapisywanie…"
                                : isDesktopShell()
                                  ? t("Zapisz token w systemie")
                                  : t("Użyj tokenu w sesji")}
                            </Button>
                            <Button
                              type="button"
                              disabled={claudeOAuthBusy}
                              onClick={() =>
                                void removeClaudeOAuthToken()
                              }
                            >
                              {t("Usuń token OAuth")}
                            </Button>
                          </div>
                          {claudeOAuthMessage ? (
                            <small>
                              {claudeOAuthMessage}
                            </small>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  ) : null}
                  <small>
                    {t("Bez instalowania klienta CLI: wybierz kanał API.")}
                  </small>
                  <p
                    className={`chat-provider-account-status ${
                      !accountSession
                        ? "checking"
                        : !accountSession.installed
                          ? "missing"
                          : accountSession.authenticated
                            ? "connected"
                            : "pending"
                    }`}
                    role="status"
                  >
                    <span aria-hidden="true" className="chat-provider-account-dot" />
                    {accountSession
                      ? accountSession.installed
                        ? accountSession.authenticated
                          ? t("Połączone · {command}", { command: accountSession.command })
                          : `Klient zainstalowany, brak aktywnej sesji · ${accountSession.command}`
                        : `Brak klienta · ${accountSession.command}`
                      : t("Sprawdzanie klienta i sesji…")}
                  </p>
                  {accountSession && !accountSession.installed && accountSession.installHint ? (
                    <small className="chat-account-note">{accountSession.installHint}</small>
                  ) : null}
                  {accountSession?.problem === "SANDBOX_MISSING" ? (
                    <small className="chat-account-note">
                      {t("Grok nie może się uruchomić: brakuje programu bubblewrap, w którym na Linuksie pracuje odizolowany od plików. Zainstaluj pakiet bubblewrap (np. „sudo apt install bubblewrap”) i odśwież stan połączenia.")}
                    </small>
                  ) : null}
                  {user.appRole === "ADMIN" ? (
                    <div className="chat-form-row compact chat-provider-account-actions">
                      {/* The runtime provisions the pinned client (Codex, Claude Code,
                          Gemini CLI, Grok Build) on "Połącz konto". Once connected the
                          status above says so; no disabled "Połączone" button. */}
                      {!accountSession?.authenticated || providerAccountBusy ? (
                        <Button variant="primary"
                          type="button"
                          disabled={providerAccountBusy}
                          onClick={() => void connectProviderAccount()}
                        >
                          {providerAccountBusy
                            ? accountConnectPhase?.kind === "provision"
                              ? "Pobieranie klienta…"
                              : "Logowanie…"
                            : t("Połącz konto")}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        disabled={providerAccountBusy}
                        onClick={() => {
                          setProviderAccountMessage("");
                          void refreshProviderAccountStatus();
                        }}
                      >
                        {t("Sprawdź ponownie")}
                      </Button>
                      {accountSession?.authenticated ? (
                        <Button
                          type="button"
                          disabled={providerAccountBusy}
                          onClick={() => void disconnectProviderAccount()}
                        >
                          {t("Wyloguj")}
                        </Button>
                      ) : null}
                      {accountSession?.managedClientInstalled ? (
                        <Button
                          type="button"
                          disabled={providerAccountBusy}
                          onClick={() => void uninstallProviderAccount()}
                        >
                          {t("Odinstaluj klienta")}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        disabled={providerAccountBusy}
                        onClick={switchAccountToApi}
                      >
                        {t("Przejdź na API")}
                      </Button>
                    </div>
                  ) : (
                    <p>
                      {t("Konto dostawcy może połączyć administrator aplikacji.")}
                    </p>
                  )}
                  {accountSession?.authenticated ? (
                    <small className="chat-account-note">
                      {t("Aby zmienić konto, kliknij „Wyloguj”, a potem „Połącz konto”.")}
                    </small>
                  ) : null}
                  <AccountConnectProgress
                    phase={accountConnectPhase}
                    clientLabel={providerDefinition?.accountClientLabel ?? "klient"}
                  />
                  {providerAccountMessage ? (
                    <small className="chat-account-note">{providerAccountMessage}</small>
                  ) : null}
                </>
              ) : serverMode ? (
                <p>{t("W trybie serwerowym klucze API dla wszystkich kont ustawia administrator w zakładce „Tryb serwerowy”.")}</p>
              ) : user.appRole === "ADMIN" ? (
                <>
                  {runtimeProvider === "anthropic" ? (
                    <p className="chat-inline-warning">
                      {t("Ten kanał używa klucza Anthropic API. Dla Claude Code/OAuth zaznacz wyżej „Połączenie: Konto (logowanie, OAuth)”.")}
                    </p>
                  ) : null}
                  <TextInput
                    type="password"
                    autoComplete="off"
                    value={providerApiKey}
                    placeholder={t("Wklej klucz API")}
                    onChange={(event) => setProviderApiKeyInput(event.target.value)}
                  />
                  <div className="chat-form-row compact">
                    <Button variant="primary"
                      type="button"
                      disabled={providerKeyBusy || !providerApiKey.trim()}
                      onClick={() => void saveApiKey()}
                    >
                      {isDesktopShell() ? t("Zapisz klucz i połącz") : t("Połącz na czas sesji")}
                    </Button>
                    <Button
                      type="button"
                      disabled={providerKeyBusy}
                      onClick={() => void removeApiKey()}
                    >
                      {t("Usuń klucz")}
                    </Button>
                  </div>
                  {providerKeyMessage ? <small>{providerKeyMessage}</small> : null}
                </>
              ) : (
                <p>{t("Klucz API może zmieniać administrator aplikacji.")}</p>
              )}
            </Panel>
                {settingsPanels?.localAi ? (
                  <div className="chat-settings-embedded-wide">
                    {settingsPanels.localAi}
                  </div>
                ) : null}
                </div>
              ) : currentSettingsSection === "groups" ? (
                settingsPanels?.groups
              ) : currentSettingsSection === "users" && developerAllowed ? (
                settingsPanels?.users
              ) : currentSettingsSection === "case-access" || currentSettingsSection === "users" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.caseAccess?.(updateRenamedMatter)}
                  {currentCaseAccessAvailable ? (
                    <Panel as="article" className="chat-settings-case-access">
                      <p className="eyebrow">
                        {t("Bieżąca sprawa")}
                      </p>
                      <h2>
                        {t("Uprawnienia do sprawy")}
                        <InfoTip label={t("Gdzie obowiązuje rola w sprawie?")}>{t("Rola przyznana tutaj określa, co dana osoba może robić w tej sprawie. Jej dostęp do innych spraw pozostaje bez zmian.")}</InfoTip>
                      </h2>
                      <CaseCollaborationPanel
                        caseId={caseId}
                        caseRole={
                          selectedCase?.role
                        }
                      />
                    </Panel>
                  ) : null}
                </div>
              ) : currentSettingsSection === "display" ? (
                <AppearanceSettings
                  textSize={chatTextSize}
                  theme={theme}
                  onSave={(size, nextTheme) => {
                    setChatTextSize(size);
                    saveChatTextSize(size);
                    setTheme(nextTheme);
                    saveTheme(nextTheme);
                  }}
                />
              ) : currentSettingsSection === "usage" ? (
                <div className="chat-settings-section-stack">
                  <UsagePanel />
                </div>
              ) : currentSettingsSection === "security" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.security}
                </div>
              ) : currentSettingsSection === "mcp" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.integrations}
                  {user.appRole === "ADMIN"
                    ? settingsPanels?.mcp
                    : (
                      <Panel as="article">
                        <p className="eyebrow">
                          {t("Konektory MCP")}
                        </p>
                        <p>
                          {t("Instalacją konektorów MCP i kluczem CEIDG zarządza administrator aplikacji.")}
                        </p>
                      </Panel>
                    )}
                </div>
              ) : currentSettingsSection === "server" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.server}
                </div>
              ) : currentSettingsSection === "account" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.account}
                </div>
              ) : currentSettingsSection === "invoices" ? (
                <div className="chat-settings-section-stack">
                  {settingsPanels?.invoices}
                </div>
              ) : currentSettingsSection === "courts" && developerMode ? (
                <WokandaRegisterPanel admin={user.appRole === "ADMIN"} />
              ) : currentSettingsSection === "skills" && developerMode ? (
                <section className="chat-card-stack">
            <Panel as="article">
              <p className="eyebrow">{t("Sterowanie wykonaniem")}</p>
              <h2>
                {selectedDeterministicAction
                  ? selectedDeterministicAction.label
                  : "AUTO · prawny-router-v3"}
                <InfoTip>
                  {t("Tryb pracy wybierasz nad polem pierwszej wiadomości; bez wyboru program sam dobiera dziedziny prawa i skille. Po pierwszej wiadomości tryb jest przypięty do wątku.")}
                </InfoTip>
              </h2>
              <div className="chat-model-select-row">
                <Button
                  type="button"
                  disabled={
                    domainSelection.length === routes.length &&
                    manualSkillSelection.length ===
                      selectableExecutionSkills.length
                  }
                  onClick={
                    selectAllSkills
                  }
                >
                  {t("Zaznacz wszystkie skille")}
                </Button>
                <Button
                  type="button"
                  disabled={
                    domainSelection.length === 0 &&
                    manualSkillSelection.length === 0
                  }
                  onClick={
                    clearAllSkills
                  }
                >
                  {t("Odznacz wszystkie opcjonalne")}
                </Button>
              </div>
            </Panel>

            <Panel as="article">
              <p className="eyebrow">{t("Obowiązkowy rdzeń")}</p>
              <div className="chat-mandatory-grid">
                <div>
                  <strong>{t("✓ prawny-router-v3")}</strong>
                  <small>{t("zawsze aktywny")}</small>
                </div>
                <div>
                  <strong>{t("✓ shared")}</strong>
                  <small>{t("zawsze aktywny")}</small>
                </div>
                {jurisdiction ? (
                  jurisdiction.active ? (
                    <div>
                      <strong>✓ {jurisdiction.active}</strong>
                      <small>
                        {t("zawsze aktywny dla zapytań prawnych: {country}", {
                          country: jurisdiction.countries.find((entry) => entry.code === jurisdiction.country)?.name ?? jurisdiction.country
                        })}
                      </small>
                    </div>
                  ) : (
                    <div>
                      <strong>{t("Brak pakietu prawa krajowego")}</strong>
                      <small>
                        {t("{country}: działają skille metod, bez dziedzin prawa tego kraju", {
                          country: jurisdiction.countries.find((entry) => entry.code === jurisdiction.country)?.name ?? jurisdiction.country
                        })}
                      </small>
                    </div>
                  )
                ) : null}
              </div>
            </Panel>

            <Panel as="article">
              <div className="chat-card-heading">
                <div>
                  <p className="eyebrow">{t("Dziedziny prawa")}</p>
                  <h2>
                    {domainSelection.length === routes.length
                      ? t("Wszystkie dziedziny prawa ({count})", { count: routes.length })
                      : t("{selected} z {count} dziedzin prawa", { selected: domainSelection.length, count: routes.length })}
                    <InfoTip>{t("Odznaczenie ogranicza dziedziny, z których program korzysta w tej rozmowie. Pełny zestaw nie nakłada ograniczeń.")}</InfoTip>
                  </h2>
                </div>
                <div className="chat-model-select-row">
                  <Button
                    type="button"
                    disabled={
                      domainSelection.length ===
                      routes.length
                    }
                    onClick={
                      selectAllDomainSkills
                    }
                  >
                    {t("Zaznacz wszystkie")}
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      domainSelection.length === 0
                    }
                    onClick={
                      clearDomainSkills
                    }
                  >
                    {t("Odznacz wszystkie")}
                  </Button>
                </div>
              </div>
              <div className="chat-skill-grid">
                {routes.map((name) => {
                  const checked =
                    domainSelection.includes(name);
                  return (
                    <label
                      key={name}
                      className={checked ? "chat-skill-card selected" : "chat-skill-card"}
                    >
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleDomainSkill(name)}
                      />
                      <span>
                        <strong>{labelForSkill(name)}</strong>
                        <small>{t("dziedzina prawa")}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </Panel>

            <Panel as="article">
              <div className="chat-card-heading">
                <div>
                  <p className="eyebrow">{t("Skille wykonawcze")}</p>
                  <h2>
                    {t("Dodatkowe skille wykonawcze ·")} {manualSkillSelection.length} z {selectableExecutionSkills.length} {t("zaznaczonych")}
                    <InfoTip>{t("Domyślnie zaznaczone są wszystkie. Dziedziny prawa wybierasz w sekcji powyżej.")}</InfoTip>
                  </h2>
                </div>
                <div className="chat-model-select-row">
                  <Button
                    type="button"
                    disabled={
                      manualSkillSelection.length ===
                      selectableExecutionSkills.length
                    }
                    onClick={
                      selectAllManualSkills
                    }
                  >
                    {t("Zaznacz wszystkie")}
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      manualSkillSelection.length === 0
                    }
                    onClick={
                      clearManualSkills
                    }
                  >
                    {t("Odznacz wszystkie")}
                  </Button>
                  <TextInput
                    className="chat-search"
                    value={skillFilter}
                    placeholder={t("Filtruj skille…")}
                    onChange={(event) =>
                      setSkillFilter(
                        event.target.value
                      )
                    }
                  />
                </div>
              </div>
              <div className="chat-skill-grid">
                {filteredSkills.map((skill) => {
                  const checked =
                    manualSkillSelection.includes(
                      skill.name
                    );
                  return (
                    <label
                      key={skill.name}
                      className={checked ? "chat-skill-card selected" : "chat-skill-card"}
                    >
                      <Checkbox
                        checked={checked}
                        onChange={() => toggleManualSkill(skill.name)}
                      />
                      <span>
                        <strong>{labelForSkill(skill.name)}</strong>
                        <small>{skill.description ? t(skill.description) : skill.type || "skill"}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </Panel>
          </section>
              ) : (
                <div className="chat-settings-section-stack">
                  <Panel as="article" className="developer-mode-card">
                    <p className="eyebrow">{t("Widok odpowiedzi")}</p>
                    <h2>{t("Informacje techniczne")}</h2>
                    <label className="developer-mode-toggle">
                      <Checkbox
                        checked={developerMode}
                        onChange={(event) => setDeveloperMode(event.target.checked)}
                      />
                      <span>
                        <strong>{t("Tryb dewelopera")}</strong>
                        <small>
                          {t("Pokazuje dziennik wykonania, skille i moduły użyte w odpowiedzi, bramki, kody błędów i inne informacje techniczne. Wyłączony: widok dla prawnika.")}
                        </small>
                      </span>
                    </label>
                  </Panel>
                  {settingsPanels?.maintenance}
                </div>
              )}
          </SettingsWorkspace>
        ) : null}
      </WorkspaceFrame>
    </div>
    </DeveloperModeContext.Provider>
  );
}
