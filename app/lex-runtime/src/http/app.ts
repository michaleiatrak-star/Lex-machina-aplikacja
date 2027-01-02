import { anchorRestorations, joinRestorations } from "../privacy/restoration-anchor.js";
import { countFields } from "../document-completeness.js";
import { ATTACHMENT_NOTICES, SKIPPABLE_ATTACHMENT_ERRORS, type SkippedAttachment } from "../attachment-notices.js";
import { withoutRepeatedLegislativeNotes } from "../sejm-pending-acts.js";
import { caseRecordView } from "../case-record-view.js";
import { PseudonymizationVault, nominativeAddressBlocks } from "../privacy/pseudonymizer.js";
import { bielikRoutingModel, skillRouter } from "../skill-routing-settings.js";
import { joinStepCitations, withSingleStepFooter } from "../document-citations.js";
import { readLetterLogo, readLetterSender, readLetterSignature } from "../letter-sender.js";
import { parseAnswerScope, scopeEstimates } from "../answer-scope.js";
import { usageOwner, usageSummary, caseUsage, usageCase } from "../usage-log.js";
import { executionAbort } from "../providers/gateway.js";
import { connectionListener, type ConnectionWait } from "../providers/reconnect.js";
import { accountLimit } from "../providers/account-limit.js";
import { claimFeeNotices, feeRates } from "../claim-fee.js";
import { parseFirmKnowledgeSelection, type FirmKnowledgeSelection } from "../firm-knowledge-scope.js";
import { astLines, compareFileWithDraft, draftLines, fileCheckReason, sumNotices } from "../file-consistency.js";
import { enterAnswerLanguage, parseAnswerLanguage } from "../providers/answer-language.js";
import { classifyLocalInferenceFailure } from "../providers/ai-sdk-adapter.js";
import { encryptedKind, passwordFromHeader, type DocumentDecryptor } from "../document-decryption.js";
import { RECORDING_MEDIA_TYPES } from "../transcription.js";
import { lastFailedApplicationUpdate } from "../application-update-journal.js";
import { parseDirectImages } from "../direct-images.js";
import { SN_PROXY_PREFIX } from "./sn-proxy.js";
import { browserSameOrigin } from "./browser-access.js";
import type { LegalStyleProfile } from "../legal-document-ast.js";
import { answerDocumentMarkup, answerValidationContext } from "../answer-document.js";
import { classifyDocument } from "../document-kind.js";
import { completesDocument } from "../document-edit.js";
import { conversationDocument, editTargets, hasGaps, pointsAtFiles, wantsStoredDocument, type EditCandidate } from "../edit-target.js";
import { contractEditsNotice, withContractEdits } from "../contract-final-edits.js";
import { withSectionBeforeDisclaimer } from "../legal-disclaimer.js";
import { auditKeepsAnswer } from "../document-generation-validation.js";
import { letterMarkupAst } from "../letter-markup.js";
import { caseLawRepository } from "../case-law-store.js";
import { WAIT_FOR_USER_MARKER } from "../workflow-wait.js";
import { aheadSectionVerdict, asksForStepApproval, blockedStepMissing, checkpointBlockedNotice, checkpointSections, evaluateCheckpointOutput, finalGateRefused, stepStoppedForUser, processStepDone, processStepWroteDraft } from "../process-checkpoint-contract.js";
import { asksForSingleSteps, closePendingStep, joinedCheckpoints, joinedStepsAhead, splitJoinedAnswer, type JoinedStep } from "../process-joined-steps.js";
import { CHECKPOINT_STAGE, PROCESS_PLEADING_CHECKPOINTS, nextRequiredProcessCheckpoint, type ProcessPleadingCheckpoint as AheadCheckpoint } from "../process-pleading-state.js";
import type { EvidencePolicy } from "../document-evidence.js";
import { asksAbout, asksToDraft } from "../skill-schema-catalog.js";
import { draftsCourtPleading, simpleComplaint } from "../routing-materials.js";
import {
  PERSON_CASES,
  type NameFormCorrection,
  type PersonCase,
  type PersonMorphology
} from "../privacy/person-morphology.js";
import type { PiiKind } from "../privacy/pseudonymizer.js";
import { FORMAT_MEDIA_TYPE, LocalOfficeEditor, editableMediaType } from "../office-edit.js";
import { anonymizeDocx, anonymizeOffice, OFFICE_ANONYMIZED_TYPES, officeAnonymizedKind } from "../docx-anonymize.js";
import { deanonymizeModel } from "../deanonymize-file.js";
import { portableDocumentTokens, restoreWithPortableKeys } from "../portable-document-tokens.js";
import { decodePlainText } from "../document-service.js";
import {
  ProcessingProgressRegistry,
  progressIdFrom
} from "../processing-progress.js";
import { createHash, randomUUID } from "node:crypto";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response
} from "express";
import helmet from "helmet";
import { saveToDownloads, saveToPath } from "../download-save.js";
import fs from "node:fs";
import { LexSkillRegistry } from "../registry.js";
import { latestUserTurn } from "../execution-engine.js";
import { type PleadingChatReplyResult, acceptsDraftAsIs, applyPleadingChatReply, bareRefusal, lastAssistantTurn, nextTextStep, reopensDraft, pleadingChatReply, pleadingContinuationQuery, PLEADING_CONTINUATION } from "../process-pleading-chat-reply.js";
import { threadUserText } from "../skill-selection.js";
import {
  appendDraftVersion,
  emptyProcessPleadingDraft,
  withDraftRemarks,
  latestDraftVersion,
  PLEADING_CONTINUATIONS_MAX,
  PLEADING_END,
  PLEADING_START,
  pleadingContinuationPrompt,
  pleadingStepText,
  withCheckpointFinding,
  withEvidenceInventory,
  withoutDraftRemarks,
  writesPleading
} from "../process-pleading-draft.js";

// The citations that blocked a part of a long letter, as the corrections its rewrite needs.
function blockedPartProblems(references: ReadonlyArray<{ claim: string; status: string }>): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const reference of references) {
    if (seen.has(reference.claim)) continue;
    seen.add(reference.claim);
    problems.push(
      reference.status === "CONFLICTING_STATUS"
        ? `${reference.claim}: sprzeczne oznaczenia weryfikacji`
        : `${reference.claim}: niezweryfikowany w ELI (sprawdź, czy to właściwy akt, np. u.p.k. zamiast KC; zweryfikuj albo usuń powołanie)`
    );
    if (problems.length >= 12) break;
  }
  return problems.length ? problems : ["część zablokowana przez bramki weryfikacji: napisz ją ponownie z powołaniami zweryfikowanymi w ELI"];
}

// A writing step whose pleading text was not kept (cut, unfinished, a change to no section).
function pleadingDraftNotice(checkpoint: string, problems: readonly string[]): string {
  return `**Projekt pisma nie został zaktualizowany (${checkpoint}):** ${problems.join("; ")}. Zapisana pozostaje poprzednia wersja; powtórz krok albo popraw projekt.`;
}

// A message that only moves a document pipeline on (its subject is earlier in the thread).
const PIPELINE_CONTINUATION =
  /(?<![\p{L}])(?:kontynuuj\p{L}*|dalej|następn\p{L}*\s+etap|kolejn\p{L}*\s+etap|zatwierdzam|akceptuj\p{L}*|potwierdzam|popraw\p{L}*|uzupełnij\p{L}*|pipeline\p{L}*|checkpoint\p{L}*)(?![\p{L}])/iu;
import { lostAnchors, lostAnchorsNotice } from "../draft-regression.js";
import {
  DynamicModelCatalog,
  type ModelDescriptor
} from "../providers/model-catalog.js";
import {
  MissingProviderCredentialError,
  providerConfigurationStatus,
  type ProviderCredentialResolver,
  type ProviderCredentialManager
} from "../providers/credentials.js";
import {
  ProviderGatewayError
} from "../providers/gateway.js";
import { accountPolicyResponse } from "../server-mode/service.js";
import { anthropicAccountModels } from "../providers/account-session.js";
import { accountModelList } from "../providers/model-families.js";
import type { ProviderId } from "../providers/types.js";
import type {
  AccountSessionManager
} from "../providers/account-session.js";
import type {
  UpdateDiscovery
} from "../update-discovery.js";
import {
  frameHeld,
  mechanicalTurn,
  SESSION_EXECUTION_INTERNAL,
  type SessionDocumentAttachment,
  type SessionExecutor,
  type SessionExecutionRequest,
  type SessionExecutionResponse
} from "../session-executor.js";
import type { CaseFileAccess } from "../case-file-tool-runtime.js";
import { mergeThreadEvidence, type ThreadEvidence } from "../thread-evidence.js";
import { caseMaterialSignatures } from "../finalization-gate.js";
import { realValueHashes } from "../privacy/example-data.js";
import { anonymizationOff, type FilePrivacyState } from "../privacy/clear-text.js";
import { defaultTemplateFor, draftingTarget, validTemplateRole, type GenerationDocumentType } from "../template-roles.js";
import { detectQueryMode, parseModeSignals, type ModeSignals } from "../query-mode.js";
import {
  MAX_SUMMARY_CHARS,
  SUMMARY_CHUNK_CHARS,
  droppedMessageCount,
  queryWithSummary,
  summaryForDroppedHistory
} from "../thread-summary.js";
import type {
  DocumentChunkSelection,
  DocumentSecurityContext,
  DocumentService,
  KeyGrammar,
  ResolvedDocumentAttachment,
  PagePrivacyDirective,
  SupportedDocumentMediaType
} from "../document-service.js";
import { RoutingCatalog } from "./routing-catalog.js";
import {
  decodeUploadFilename,
  type LocalCaseFileStore
} from "../case-file-store.js";
import {
  AuthError,
  type AuthService
} from "../auth/service.js";
import {
  SupportError,
  type LocalSupportService,
  type SupportSessionView
} from "../support-service.js";
import type {
  AuthenticatedContext,
  CaseRole
} from "../auth/types.js";
import { publicFirstPassword } from "../auth/types.js";
import {
  parseGuideTransition,
  type GuideSessionStateStore
} from "../guide-session-state.js";
import {
  CaseAccessError,
  type LocalCaseAccessService
} from "../case-access.js";
import {
  ReauthorizationError,
  type DeanonymizationReauthorizationManager
} from "../auth/reauthorization.js";
import {
  ExportGateBlockedError,
  draftCover,
  type LocalDocumentAuthoringService
} from "../document-authoring-service.js";
import {
  DocumentAstSessionBlockedError,
  type LegalDocumentAstGenerator
} from "../legal-document-ast-generator.js";
import type {
  LocalTemplateProfileService
} from "../template-profile-service.js";
import type {
  LocalCaseKnowledgeSearch
} from "../case-knowledge-search.js";
import type {
  LocalSharedTemplateStore
} from "../shared-template-store.js";
import { DOCX_MEDIA_TYPE } from "../shared-template-store.js";
import { ExecutionSteps, type ExecutionPhase, type ExecutionStepReporter } from "../execution-steps.js";
import {
  ContextBudgetError,
  estimateDocumentFit,
  HOSTED_CONTEXT_TOKENS,
  LOCAL_MAX_DOCUMENT_ATTACHMENTS,
  MAX_DOCUMENT_ATTACHMENTS
} from "../context-orchestrator.js";
import {
  MAX_FIRM_TEMPLATES,
  templateChunks,
  templateText
} from "../firm-template-text.js";
import type {
  SecureCaseUploadStore
} from "../case-secure-store.js";
import type {
  SecureCaseArtifactStore
} from "../case-artifact-store.js";
import type {
  SensitiveDownloadTicketManager
} from "../sensitive-download-ticket.js";
import type {
  StoredUpload
} from "../case-file-store.js";
import {
  assertStoredDocumentSignature,
  storedDocumentMediaType
} from "../stored-document-source.js";
import { validPickedIds } from "../case-workspace-store.js";
import type {
  EncryptedCaseWorkspaceStore,
  WorkspaceFolderPurpose
} from "../case-workspace-store.js";
import type {
  DocumentGenerationStateStore
} from "../document-generation-state.js";
import {
  executionSkillNames,
  parseSkillSelectionEnvelope,
  withWorkflowSkill,
  resolveAdditionalSkills,
  SKILL_SELECTION_ENVELOPE_PREFIX
} from "../skill-selection.js";
import {
  answersPleadingStep,
  bareAcknowledgment,
  asksForOtherTask,
  mentionsTheLetter,
  namedStagedSkill,
  ordersStagedSkill,
  intoTheLetter,
  asksForAutomaticSteps,
  declinesPleadingStart,
  generalLaneQuery,
  LANE_NOTICES,
  STATEFUL_WORKFLOW_SKILLS,
  WORKFLOW_NAMES,
  withNotices,
  type WorkflowLane,
  type WorkflowLaneId
} from "../workflow-lane.js";
import { blockedAuditSteps, holdingAuditSteps, saveAfterAnswerFailure, STEP_NOTICES, workflowStepVerdict, type WorkflowStepVerdict } from "../workflow-step-close.js";
import { CONTRACT_MODE_LABELS, suggestedContractMode } from "../contract-mode.js";
import { isBareGoAhead, isTrivialChatCommand } from "../execution-engine.js";
import { isFactCorrection, isNonLegalMessage, registryFlashRoutes, standsAlone } from "../turn-gate.js";
import {
  assessMatterComplexity,
  describeMatterComplexity
} from "../matter-complexity.js";
import {
  createDeterministicWorkflowPlan
} from "../deterministic-workflow.js";
import type {
  ProcessPleadingCheckpoint,
  ProcessPleadingStage,
  ProcessPleadingState
} from "../process-pleading-state.js";
import { acceptProcessPleadingStart, createProcessPleadingState } from "../process-pleading-state.js";
import {
  completeProcessExecution,
  processCheckpointRegister,
  requireProcessExecutionPermit,
  type ProcessExecutionPermit
} from "../process-pleading-execution-gate.js";
import {
  PROCESS_AUTO_MAX_STEPS,
  runBoundedProcessAutoSequence
} from "../process-pleading-auto-runner.js";
import {
  applyDeterministicProcessApplicability,
  BATCH_PLAN_DECISION_FILES,
  evidenceInventoryFromUploads,
  type ProcessEvidenceInventory
} from "../process-pleading-applicability.js";
import {
  createCourtAnalysisState,
  nextCourtAnalysisCheckpoint,
  type CourtAnalysisState
} from "../court-analysis-state.js";
import {
  completeCourtAnalysisExecution,
  requireCourtAnalysisExecutionPermit,
  type CourtAnalysisExecutionPermit
} from "../court-analysis-execution-gate.js";
import {
  createChronologyState,
  nextChronologyCheckpoint,
  requireChronologyTemporalGate,
  type ChronologyState
} from "../chronology-state.js";
import {
  completeChronologyExecution,
  requireChronologyExecutionPermit,
  type ChronologyExecutionPermit
} from "../chronology-execution-gate.js";
import {
  chronologyTemporalGateRequired
} from "../chronology-date-trigger.js";
import {
  contractCheckpointsClosedByAnswer,
  joinsContractSteps,
  createContractAnalysisState,
  nextContractCheckpoint,
  type ContractAnalysisState
} from "../contract-analysis-state.js";
import {
  completeContractExecution,
  requireContractExecutionPermit,
  type ContractExecutionPermit
} from "../contract-analysis-execution-gate.js";
import type { GoogleRecoveryController } from "../google/recovery-controller.js";
import type { GoogleWorkspaceController } from "../google/workspace-controller.js";
import type { MicrosoftController } from "../microsoft/controller.js";
import { shareWithGroup, UserGroupError, type UserGroupStore } from "../user-groups.js";
import { registerMicrosoftPublicRoutes, registerMicrosoftRoutes } from "../microsoft/http-routes.js";
import {
  registerGoogleAuthenticatedRoutes,
  registerGooglePublicRoutes,
  registerGoogleWorkspaceRoutes
} from "../google/http-routes.js";
import { chronologyBlock, chronologyFromAnswer, chronologyText, keepsEarlierTimeline, queryWithChronology } from "../case-chronology.js";
import { analysisMatricesBlock, analysisMatricesFromAnswer } from "../analysis-matrices.js";
import { interjectionBlock, interjectionLabel, splitMarkedInterjection, workflowInterjection, type WorkflowInterjection } from "../workflow-interjection.js";
import { stepName, reopenedSteps, revisionBlock, revisionLabel, revisionNotice, workflowRevision, type RevisionWorkflow, type WorkflowRevision } from "../workflow-revision.js";
import { reopenCourtAnalysisFrom, withCourtFinding, type CourtAnalysisCheckpoint as RevisedCourtCheckpoint } from "../court-analysis-state.js";
import { reopenChronologyFrom, withChronologyFinding, type ChronologyCheckpoint as RevisedChronologyCheckpoint } from "../chronology-state.js";
import { reopenContractFrom, type ContractCheckpoint as RevisedContractCheckpoint } from "../contract-analysis-state.js";
import { optionalWitnessTurn, requestedWitnessSteps, userTurns, witnessApproval, witnessStepsRemaining } from "../witness-optional-steps.js";
import { guideTurn } from "../guide-turn.js";
import { languageRemark, replaceInDraft } from "../pleading-text-edit.js";
import { orderedCheckpointGaps, orderedStepNotApplicable } from "../ordered-checkpoint-contract.js";
import { markOrderedCaseCheckpointNotApplicable, reopenOrderedCaseFrom, WITNESS_STEPS_WITH_EVIDENCE } from "../ordered-case-workflow-state.js";
import { reopenProcessPleadingFrom } from "../process-pleading-state.js";

// The ordered case workflows a later message continues, with their executive skills.
const ORDERED_CONTINUATION_SKILLS: ReadonlyArray<readonly [OrderedCaseWorkflowId, string]> = [
  ["EVIDENCE_ANALYSIS_V1", "analizator-dowodow-v3"],
  ["WITNESS_QUESTIONING_V1", "przesluchanie-swiadkow-v2-min90"]
];
const ROUTED_WORKFLOW_SKILLS: ReadonlySet<string> = new Set(["analiza-sadowa-v6", "chronologia-sprawy-v1", ...ORDERED_CONTINUATION_SKILLS.map(([, skill]) => skill)]);
import { overviewBlock, overviewFromAnswer, overviewRequested, queryWithOverviewTemplate } from "../case-overview.js";
import { isStepMessage } from "../fact-matrix.js";
import { missingPages } from "../document-coverage.js";
import { MAX_WORK_LABEL, caseWorkBlock, caseWorkLine, recordCaseWork, turnIssues, unfinishedDocumentSelections, type CaseWorkItem } from "../case-work.js";
import { addresseeCourt, courtOfCaseDocuments, type CaseCourt } from "../courts/case-court.js";
import { courtByName } from "../courts/court-base.js";
import { checkWokanda, defaultFetchText, effectiveWokandaCourt, parseCommonSignature, type FetchText } from "../courts/wokanda.js";
import { checkPart, continuationBlock, isComplete, joinParts, latestUserMessage, namesDocumentPart, nextPart, parsePart, presentPart, requestedPart, withPart, type LongDocumentState } from "../long-document.js";
import { isoDates } from "../supervised-content.js";
import {
  buildWorkflowAuditArtifact,
  isStatefulWorkflowAuditId,
  parseWorkflowAuditArtifact,
  type StatefulWorkflowAuditId
} from "../workflow-audit-artifact.js";
import {
  completeOrderedCaseExecution,
  withOrderedFinding,
  createOrderedCaseWorkflowState,
  nextOrderedCaseCheckpoint,
  requireOrderedCaseExecutionPermit,
  type OrderedCaseExecutionPermit,
  type OrderedCaseWorkflowId,
  type OrderedCaseWorkflowState
} from "../ordered-case-workflow-state.js";
import { activeJurisdictionPack, continueInJurisdiction, holdJurisdiction, isDomainSkill } from "../jurisdiction.js";
import { continuesPipeline, staysInProcess, isCourtPleading } from "../pleading-standard.js";

// A local model's share of the case memory (register, overview, timeline) and the thread text
// it summarizes in one call: its window is 32k tokens and every character costs time on a CPU.
const LOCAL_CASE_MEMORY_CHARS = 4_000;
const LOCAL_SUMMARY_CHUNK_CHARS = 20_000;

const PROVIDERS = new Set<ProviderId>([
  "openai",
  "anthropic",
  "xai",
  "google",
  "deepseek"
]);

// Recognizer codes behind CHAT_PRIVACY_GATE_FAILED ("Powód" in the chat diagnostics).
function privacyGateReason(error: unknown): { reason?: string } {
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" && reason ? { reason } : {};
}

function isProviderId(value: string): value is ProviderId {
  return PROVIDERS.has(value as ProviderId);
}

const DOCUMENT_MEDIA_TYPES =
  new Set<SupportedDocumentMediaType>([
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/tiff",
    "image/heic",
    "text/plain",
    "text/markdown",
    "text/csv",
    "text/tab-separated-values",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel.sheet.macroenabled.12",
    // E-mail and RTF: read as text by the office worker.
    "message/rfc822",
    "application/rtf",
    "application/msword",
    // Recordings: the local speech-to-text model writes the text (transcription.ts).
    ...(Object.keys(RECORDING_MEDIA_TYPES) as SupportedDocumentMediaType[])
  ]);

type ImageDocumentMediaType =
  Parameters<
    DocumentService[
      "ingestImage"
    ]
  >[1];

function isImageDocumentMediaType(
  value:
    SupportedDocumentMediaType
): value is
  ImageDocumentMediaType {
  return [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/tiff",
    "image/heic"
  ].includes(value);
}

async function ingestDocumentMedia(
  service:
    DocumentService,
  data:
    Uint8Array,
  mediaType:
    SupportedDocumentMediaType,
  security?:
    Parameters<
      DocumentService[
        "review"
      ]
    >[2]
) {
  if (
    mediaType ===
      "application/pdf"
  ) {
    return await service
      .ingestPdf(
        data,
        security
      );
  }
  if (
    isImageDocumentMediaType(
      mediaType
    )
  ) {
    return await service
      .ingestImage(
        data,
        mediaType,
        security
      );
  }
  const review =
    await service.review(
      data,
      mediaType,
      security
    );
  return await service
    .finalizeReview(
      review.documentId,
      [],
      security
    );
}

function requestDocumentMediaType(
  req: Request
): SupportedDocumentMediaType | null {
  const raw = req.get("content-type")
    ?.split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  return raw &&
    DOCUMENT_MEDIA_TYPES.has(
      raw as SupportedDocumentMediaType
    )
    ? raw as SupportedDocumentMediaType
    : null;
}

const PRIVACY_KINDS = new Set([
  "PESEL",
  "NIP",
  "REGON",
  "IBAN",
  "EMAIL",
  "PHONE",
  "PERSON",
  "ADDRESS",
  "ID_CARD",
  "PASSPORT",
  "KRS",
  "LAND_REGISTRY",
  "BIRTH_DATE",
  "VEHICLE_PLATE",
  "VIN",
  "POLICY_NUMBER",
  "BAR_NUMBER",
  "PAYMENT_CARD",
  "NETWORK_ID",
  "GEO_POSITION",
  "SECRET",
  "CUSTOM",
  // The user's mark of a firm name (a firm token, see ManualPrivacyDirective).
  "FIRM"
] as const);

function parsePrivacyDirectives(
  value: unknown
): PagePrivacyDirective[] | null {
  if (!Array.isArray(value)) return null;

  const directives: PagePrivacyDirective[] = [];
  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      return null;
    }
    const record = item as Record<string, unknown>;
    const action = record.action;
    if (
      !Number.isInteger(record.page) ||
      !Number.isInteger(record.start) ||
      !Number.isInteger(record.end) ||
      !["PSEUDONYMIZE", "KEEP", "LABEL"]
        .includes(String(action))
    ) {
      return null;
    }

    const rawKind =
      typeof record.kind === "string"
        ? record.kind
        : undefined;
    if (
      rawKind !== undefined &&
      !PRIVACY_KINDS.has(
        rawKind as
          typeof PRIVACY_KINDS extends Set<infer T>
            ? T
            : never
      )
    ) {
      return null;
    }

    const kind = rawKind as
      | NonNullable<PagePrivacyDirective["kind"]>
      | undefined;

    directives.push({
      page: Number(record.page),
      start: Number(record.start),
      end: Number(record.end),
      action: action as PagePrivacyDirective["action"],
      ...(kind !== undefined
        ? { kind }
        : {}),
      ...(typeof record.label === "string"
        ? { label: record.label }
        : {})
    });
  }
  return directives;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "::1" ||
        url.hostname === "[::1]"
      )
    );
  } catch {
    return false;
  }
}

/**
 * Server mode behind the firm's reverse proxy: the public address of the web
 * application (LEX_ALLOWED_ORIGINS, exact origins separated by commas).
 * Unset (the desktop): only loopback origins, as before.
 */
export function allowedPublicOrigin(origin: string): boolean {
  const allowed = process.env.LEX_ALLOWED_ORIGINS?.split(",").map((item) => item.trim()).filter(Boolean) ?? [];
  return allowed.includes(origin);
}

function loopbackOriginGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const origin = req.get("origin");
  // The sandboxed sn.pl verification window (sn-proxy.ts) has an opaque origin ("null"); its
  // requests carry only the window's ticket, never the user's login.
  const snWindow = origin === "null" && req.path.startsWith(`${SN_PROXY_PREFIX}/s/`);
  if (!origin || snWindow || isLoopbackOrigin(origin) || allowedPublicOrigin(origin) || browserSameOrigin(req)) {
    next();
    return;
  }

  res.status(403).json({
    error: "ORIGIN_NOT_ALLOWED"
  });
}

export type LexHttpAppOptions = {
  registry: LexSkillRegistry;
  // Receives word forms the user corrected in a restored answer or document.
  personMorphology?: Pick<PersonMorphology, "saveCorrection">;
  modelCatalog:
    Pick<DynamicModelCatalog, "list"> &
    Partial<
      Pick<
        DynamicModelCatalog,
        | "localContextWindow"
        | "localTokenCharsPerToken"
        | "hostedContextWindow"
        | "rememberWindows"
      >
    >;
  credentialResolver?: ProviderCredentialResolver;
  credentialManager?: ProviderCredentialManager;
  accountSessions?: Pick<
    AccountSessionManager,
    | "statusAll"
    | "login"
    | "logout"
    | "setAnthropicOAuthToken"
    | "clearAnthropicOAuthToken"
  > &
    Partial<Pick<AccountSessionManager, "startProvision" | "provisionProgress" | "uninstall" | "googleClient" | "setGoogleClient" | "antigravityModels">>;
  updateDiscovery?: UpdateDiscovery;
  sessionExecutor?: SessionExecutor;
  guideSessionStore?: Pick<
    GuideSessionStateStore,
    | "get"
    | "initialize"
    | "transition"
    | "revoke"
    | "adopt"
    | "setByUser"
  >;
  processWorkflowStore?: Pick<
    EncryptedCaseWorkspaceStore,
    | "getProcessPleadingState"
    | "saveProcessPleadingState"
  > &
    Partial<Pick<EncryptedCaseWorkspaceStore, "getProcessPleadingDraft" | "saveProcessPleadingDraft">>;
  courtAnalysisWorkflowStore?: Pick<
    EncryptedCaseWorkspaceStore,
    | "getCourtAnalysisState"
    | "saveCourtAnalysisState"
  >;
  chronologyWorkflowStore?: Pick<
    EncryptedCaseWorkspaceStore,
    | "getChronologyState"
    | "saveChronologyState"
  >;
  contractWorkflowStore?: Pick<
    EncryptedCaseWorkspaceStore,
    | "getContractAnalysisState"
    | "saveContractAnalysisState"
  >;
  // Firm know-how in a conversation: the documents of the picked files and folders and of the
  // firm's default folders (firm-knowledge-scope.ts); absent = the firm library is not searched.
  firmKnowledgeScope?: (args: { caseId: string; caseDataKey: Buffer; keyVersion: number; selection: FirmKnowledgeSelection }) => Promise<Set<string>>;
  firmDocumentPurposes?: (args: { caseId: string; caseDataKey: Buffer; keyVersion: number }) => Promise<Map<string, WorkspaceFolderPurpose>>;
  // Pamięć sprawy (dowody z poprzednich odpowiedzi, streszczenie wątku).
  caseMemoryStore?: Pick<EncryptedCaseWorkspaceStore, "getCaseMemory" | "saveCaseMemory"> & Partial<Pick<EncryptedCaseWorkspaceStore, "getRecognitionMemory" | "saveRecognitionMemory">>;
  // Tests: the court sites of the wokanda check (courts/wokanda.ts).
  wokandaFetch?: FetchText;
  orderedCaseWorkflowStore?: Pick<
    EncryptedCaseWorkspaceStore,
    | "getOrderedCaseWorkflowState"
    | "saveOrderedCaseWorkflowState"
  >;
  documentGenerationState?: Pick<
    DocumentGenerationStateStore,
    "readState"
  >;
  documentService?: DocumentService;
  // Password-protected PDF/DOCX/XLSX opened with the password the user typed.
  documentDecryptor?: DocumentDecryptor;
  caseFileStore?:
    Pick<
      LocalCaseFileStore,
      | "createCase"
      | "saveUpload"
      | "assertCase"
    > &
    Partial<
      Pick<
        LocalCaseFileStore,
        "listUploads"
      >
    >;
  secureCaseUploadStore?: Pick<
    SecureCaseUploadStore,
    | "saveUpload"
    | "listUploads"
    | "readUploadPayload"
    | "readExtractedPayload"
  >;
  authService?: AuthService;
  googleRecovery?: GoogleRecoveryController;
  googleWorkspace?: GoogleWorkspaceController;
  // Named groups of users to share a case with at once (user-groups.ts).
  userGroups?: UserGroupStore;
  // OneDrive and SharePoint (Microsoft Graph), read-only.
  microsoft?: MicrosoftController;
  supportService?: Pick<
    LocalSupportService,
    | "status"
    | "issueChallenge"
    | "activate"
    | "authenticateAuthorization"
    | "assertCapability"
    | "recordOperation"
    | "deactivateAuthorization"
  >;
  sharedTemplateStore?: Pick<
    LocalSharedTemplateStore,
    | "saveTemplate"
    | "listTemplates"
  > &
    Partial<Pick<LocalSharedTemplateStore, "readTemplate" | "setRole">>;
  // Reads firm templates (DOCX/ODT) as text for the model.
  officeEditor?: Pick<LocalOfficeEditor, "read">;
  caseKnowledgeSearch?: Pick<
    LocalCaseKnowledgeSearch,
    "search"
  > &
    Partial<Pick<LocalCaseKnowledgeSearch, "listDocuments">>;
  documentAuthoringService?: Pick<
    LocalDocumentAuthoringService,
    | "aliasManifest"
    | "createTokenized"
    | "createReady"
    | "deanonymizeConsumed"
  > &
    Partial<
      Pick<
        LocalDocumentAuthoringService,
        "previewDeanonymization"
      >
    >;
  documentAstGenerator?: Pick<
    LegalDocumentAstGenerator,
    "generate"
  >;
  templateProfileService?: Pick<
    LocalTemplateProfileService,
    "resolve"
  >;
  reauthorizationManager?: Pick<
    DeanonymizationReauthorizationManager,
    | "createIntent"
    | "authorizeIntent"
    | "consumeGrant"
  > &
    Partial<
      Pick<
        DeanonymizationReauthorizationManager,
        "previewGrant" | "authorizeIntentInSession"
      >
    >;
  sensitiveDownloadTickets?: Pick<
    SensitiveDownloadTicketManager,
    | "issue"
    | "consume"
  >;
  secureCaseArtifactStore?: Pick<
    SecureCaseArtifactStore,
    | "saveArtifact"
    | "listArtifacts"
    | "readArtifact"
    | "deleteArtifact"
  >;
  caseAccessService?: Pick<
    LocalCaseAccessService,
    | "createCase"
    | "createFirmKnowledgeWorkspace"
    | "getFirmKnowledgeWorkspace"
    | "listCases"
    | "openCase"
    | "renameCase"
    | "setCaseArchived"
    | "deleteCase"
    | "listLegacyCases"
    | "importLegacyCase"
    | "assertAccess"
    | "listAccess"
    | "listAccessCandidates"
    | "grantAccess"
    | "transferOwnership"
    | "revokeAccess"
    | "rotateCaseKey"
    | "withCaseDataKey"
  > &
    Partial<Pick<LocalCaseAccessService,
      "listAccessOverview" | "withCaseDataKeyForRead" | "listCaseTeamAssignments" | "setCaseTeamAssignment" | "listCaseFilterPeople"
    >>;
  caseScheduleService?: Pick<
    LocalCaseAccessService,
    | "listCaseSchedule"
    | "addCaseScheduleEvent"
    | "deleteCaseScheduleEvent"
    | "listUpcomingEvents"
    | "listCaseContacts"
    | "addCaseContact"
    | "deleteCaseContact"
  > &
    Partial<Pick<LocalCaseAccessService, "updateCaseScheduleEvent">>;
};


// An analysis checkpoint of a contract (AU-F0…AU-F) stands when the answer stopped only on
// citations it marked ⚠️ [NIEWERYFIKOWANE] or on a verified wording whose check is older than
// the freshness limit: the analysis is a draft, the open verifications go to the next turn
// (contract test 2026-11-08: 17 marked citations held every checkpoint and "Kontynuuj" redid
// the whole analysis). The finalization gates (AU-HYBRID…AU-DISC) and the .docx still need PASS.
const CONTRACT_DRAFT_CHECKS = new Set(["CITATION_LEDGER", "LEGAL_CITATIONS", "FINALIZATION", "TEMPORAL_FRESHNESS"]);
const CONTRACT_FINAL_CHECKPOINTS = new Set(["AU-HYBRID", "AU-STRIP", "AU-POST", "AU-DISC", "AU-GENCORE", "AU-GENBUILD", "AU-GENSHARED"]);

/** The message with its skill envelope's workflow set (an envelope added when there is none). */
export function withEnvelopeWorkflow(query: string, workflow: string): string {
  const prefix = `${SKILL_SELECTION_ENVELOPE_PREFIX} `;
  if (query.startsWith(prefix)) {
    const end = query.indexOf("\n");
    const head = query.slice(prefix.length, end < 0 ? undefined : end);
    try {
      const parsed = JSON.parse(head) as Record<string, unknown>;
      // The engine takes the workflow only for a skill the turn selects: the skill goes to "manual" too.
      const manual = Array.isArray(parsed.manual) ? [...new Set([...(parsed.manual as unknown[]).filter((item): item is string => typeof item === "string"), workflow])] : [workflow];
      return `${prefix}${JSON.stringify({ ...parsed, manual, workflow })}${end < 0 ? "" : query.slice(end)}`;
    } catch {
      return query;
    }
  }
  return `${prefix}${JSON.stringify({ auto: true, manual: [workflow], workflow })}\n${query}`;
}

/**
 * A workflow step that stopped only on citations it marked unverified (a source down, a wording not
 * confirmed): it closes with the warnings in the answer instead of holding the workflow (user
 * 2026-11-27: "zamiast blocked daj ostrzeżenia przy takich awariach, blokady musimy ograniczyć").
 */
export function markedDraftTurn(result: { finalization?: unknown; gateI?: { checks?: Array<{ id: string; result: string }> }; blockedReferences?: Array<{ status: string }>; workflow?: { markedDraftOnly?: boolean } }): boolean {
  if (result.finalization !== "DEGRADED") return false;
  const checks = result.gateI?.checks ?? [];
  if (!checks.length || !checks.every((check) => check.result === "PASS" || CONTRACT_DRAFT_CHECKS.has(check.id))) return false;
  return result.workflow?.markedDraftOnly === true || (result.blockedReferences ?? []).every((reference) => reference.status === "UNVERIFIED_MARKED");
}

export function contractDraftStepDone(
  result: { finalization?: unknown; gateI?: { checks?: Array<{ id: string; result: string }> }; blockedReferences?: Array<{ status: string }>; workflow?: { markedDraftOnly?: boolean } },
  checkpoints: readonly string[]
): boolean {
  if (result.finalization !== "DEGRADED") return false;
  if (!checkpoints.length) return false;
  const checks = result.gateI?.checks ?? [];
  if (!checks.length || !checks.every((check) => check.result === "PASS" || CONTRACT_DRAFT_CHECKS.has(check.id))) return false;
  // A final step (AU-HYBRID, AU-STRIP, …) closes with warnings only when the workflow itself says it
  // stopped on marked citations alone: live test 2026-11-27 (Sonnet) held AU-HYBRID for good, each
  // "Kontynuuj." 200 s with no step closed, while ELI answered 503. The .docx keeps its own check:
  // the generator verifies the references in ELI again and asks the user (ZAKAZ-14, acceptUnverified).
  if (checkpoints.some((checkpoint) => CONTRACT_FINAL_CHECKPOINTS.has(checkpoint))) return result.workflow?.markedDraftOnly === true;
  // The workflow stopped only on marked citations (as a pleading's working step, processStepDone):
  // one provision marked ✅ in one place and ⚠️ in another (STATUS_CONTRADICTS_LEDGER, shown with the
  // warning to take the cautious mark) kept AU-F0 open for good (live test 2026-11-26).
  if (result.workflow?.markedDraftOnly === true) return true;
  return (result.blockedReferences ?? []).every((reference) => reference.status === "UNVERIFIED_MARKED");
}

// The workflow's own gates, red for a draft that stopped only on marked citations.
const DRAFT_WORKFLOW_GATES = /^G39[HI]_/u;

/** The refused steps that hold a contract checkpoint (the workflow gates not, for a marked draft). */
export function contractStepBlocks(result: SessionExecutionResponse, draftDone: boolean): string[] {
  const steps = blockedAuditSteps(result);
  return draftDone ? steps.filter((step) => !DRAFT_WORKFLOW_GATES.test(step)) : steps;
}

export { blockedAuditSteps, holdingAuditSteps } from "../workflow-step-close.js";

/** The model's answer came back empty (once more after a retry for a local model). */
export function emptyModelAnswer(error: unknown): boolean {
  if (error instanceof Error && error.name === "LexExecutionError") return /^Provider returned an empty\b/u.test(error.message);
  const cause = error instanceof ProviderGatewayError && error.causeValue instanceof Error ? error.causeValue.message : error instanceof Error ? error.message : "";
  return /^LOCAL_MODEL_EMPTY_ANSWER\b/u.test(cause);
}

/**
 * An empty model answer is a turn to repeat, not a failure page (before: HTTP 422/503): the chat
 * shows a short notice with what to do. Nothing was verified, so nothing is closed or saved.
 */
export function emptyAnswerResponse(request: SessionExecutionRequest, notices: readonly string[]): SessionExecutionResponse {
  const local = request.model.startsWith("local/");
  const notice = local
    ? "Pusta odpowiedź: model lokalny nie zwrócił treści. Wyślij wiadomość ponownie; jeśli to się powtórzy, skróć pytanie albo odłącz część dokumentów, albo wybierz model w chmurze."
    : "Pusta odpowiedź: model nie zwrócił treści. Wyślij wiadomość ponownie; jeśli to się powtórzy, wybierz inny model.";
  return {
    sessionId: `empty-${randomUUID()}`,
    status: "DRAFT_PRESENTABLE",
    provider: request.provider,
    model: request.model,
    primarySkill: request.primarySkill,
    answer: withNotices(notice, notices),
    ...(notices.length ? { workflowNotices: [...notices] } : {}),
    emptyAnswer: true,
    finalization: "DEGRADED",
    blockedReferences: [],
    verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
    evidence: [],
    audit: { result: "PASS", eventCount: 0, closed: true }
  };
}

/**
 * The pleading's draft accepted as it is over the reviewer's PEER-STOP ("a) Akceptuję pismo jako
 * DRAFT …"): the answer and the draft's file, no model turn (before: CP-PEER ran again, 878 s).
 */
export function draftAcceptedResponse(
  request: SessionExecutionRequest,
  accepted: { caseId: string; state: ProcessPleadingState; version: number },
  notices: readonly string[]
): SessionExecutionResponse {
  const { state } = accepted;
  const answer =
    `Projekt pisma przyjęty jako DRAFT (wersja ${accepted.version}). Niezależnej recenzji nie uruchamiam ponownie: ` +
    "recenzent zatrzymał pismo (PEER-STOP), więc plik ma oznaczenie „PROJEKT – NIE SKŁADAĆ”. Pobierz go przyciskiem pliku pod tą odpowiedzią. " +
    "Miejsca oznaczone ⬛ uzupełnij przed złożeniem. Gdy podasz brakujące fakty w czacie, recenzja zostanie powtórzona przed wersją do złożenia.";
  return {
    sessionId: `draft-accepted-${randomUUID()}`,
    status: "DRAFT_PRESENTABLE",
    provider: request.provider,
    model: request.model,
    primarySkill: request.primarySkill,
    answer: withNotices(answer, notices),
    ...(notices.length ? { workflowNotices: [...notices] } : {}),
    finalization: "DEGRADED",
    blockedReferences: [],
    verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
    evidence: [],
    audit: { result: "PASS", eventCount: 0, closed: true },
    processWorkflow: {
      caseId: accepted.caseId,
      draftWritten: { version: accepted.version, checkpoint: "CP-PEER" },
      mode: state.mode,
      revision: state.revision,
      stage: state.stage,
      documentStatus: state.documentStatus,
      pendingCheckpoint: state.pendingCheckpoint,
      checkpoints: { ...state.checkpoints }
    }
  };
}

/** "Wystarczy" after the witness questions: the preparation ends with no model turn. */
function witnessFinishedResponse(request: SessionExecutionRequest, state: OrderedCaseWorkflowState, notices: readonly string[]): SessionExecutionResponse {
  return {
    sessionId: `witness-finished-${randomUUID()}`,
    status: "DRAFT_PRESENTABLE",
    provider: request.provider,
    model: request.model,
    primarySkill: request.primarySkill,
    answer: withNotices("Przygotowanie przesłuchania zakończone. Próbę przesłuchania, segregator na rozprawę albo wsparcie na sali przygotuję, gdy o nie poprosisz.", notices),
    finalization: "PASS",
    blockedReferences: [],
    verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
    evidence: [],
    audit: { result: "PASS", eventCount: 0, closed: true },
    orderedCaseWorkflow: {
      workflowId: state.workflowId,
      caseId: state.caseId,
      revision: state.revision,
      status: state.status,
      nextCheckpoint: nextOrderedCaseCheckpoint(state),
      closedCheckpoints: [...state.closedCheckpoints],
      notApplicable: state.history.filter((event) => event.outcome === "NA").map((event) => event.checkpoint)
    }
  };
}

/** The user's language remark handled in the saved draft (pleading-text-edit.ts): no model turn, no step opened again. */
export function draftEditedResponse(
  request: SessionExecutionRequest,
  edited: { caseId: string; state: ProcessPleadingState; answer: string; draftWritten: { version: number; checkpoint: ProcessPleadingCheckpoint } | null }
): SessionExecutionResponse {
  const response = draftAcceptedResponse(request, { caseId: edited.caseId, state: edited.state, version: edited.draftWritten?.version ?? 0 }, []);
  const { draftWritten: _draft, ...workflow } = response.processWorkflow!;
  return {
    ...response,
    sessionId: `draft-edited-${randomUUID()}`,
    answer: edited.answer,
    finalization: "PASS",
    processWorkflow: { ...workflow, ...(edited.draftWritten ? { draftWritten: edited.draftWritten } : {}) }
  };
}

/** The engine refused a workflow skill for a turn without its saved state (G39H/G39I binding). */
export function missingWorkflowState(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === "LexExecutionError" &&
    /_STATE_BINDING$/u.test(String((error as Error & { target?: unknown }).target ?? "")) &&
    /context is required/u.test(error.message)
  );
}

// The automatic choice of domain and skills failed (the model's routing answer unreadable): the
// legal guide takes the message, which names the matter and the next skill itself.
const ROUTING_FALLBACK_SKILL = "przewodnik-prawny-v2";
const ROUTING_FALLBACK_NOTICE =
  "Uwaga: automatyczny wybór dziedziny prawa nie powiódł się, więc odpowiada przewodnik prawny (ogólne rozpoznanie sprawy i wskazanie dalszej ścieżki). Jeśli wiesz, jakiej dziedziny dotyczy pytanie, wybierz ją ręcznie w wyborze dziedziny i wyślij wiadomość ponownie.";

async function persistWorkflowAuditArtifact(
  args: {
    store: Pick<
      SecureCaseArtifactStore,
      | "saveArtifact"
      | "deleteArtifact"
    >;
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
    createdByUserId: string;
    workflowId:
      StatefulWorkflowAuditId;
    checkpoint: string;
    result:
      SessionExecutionResponse;
    // The step's verdict (workflow-step-close.ts): a draft records the real results.
    verdict?: WorkflowStepVerdict;
  }
): Promise<{
  artifactId: string;
  auditRef: string;
  sha256: string;
  bytes: number;
}> {
  const payload =
    buildWorkflowAuditArtifact({
      caseId:
        args.caseId,
      workflowId:
        args.workflowId,
      checkpoint:
        args.checkpoint,
      result:
        args.result,
      // Closed as a marked draft (markedDraftTurn) or over warnings: the artifact records the real results.
      draftStep: markedDraftTurn(args.result) || args.verdict?.draft === true,
      ...(args.verdict?.warnings.length ? { draftReason: "STEP_WARNINGS" as const } : {})
    });

  try {
    const artifact =
      await args.store
        .saveArtifact({
          caseId:
            args.caseId,
          filename:
            [
              "workflow-audit",
              args.workflowId
                .toLowerCase(),
              args.checkpoint
                .toLowerCase(),
              args.result
                .sessionId
            ].join("-") +
            ".json",
          mediaType:
            "application/vnd.lexmachina.workflow-audit+json",
          data:
            payload,
          caseDataKey:
            args.caseDataKey,
          keyVersion:
            args.keyVersion,
          sensitivity:
            "PROTECTED",
          createdByUserId:
            args.createdByUserId
        });

    return {
      artifactId:
        artifact.artifactId,
      auditRef:
        "artifact://" +
        artifact.artifactId,
      sha256:
        artifact.sha256,
      bytes:
        artifact.bytes
    };
  } finally {
    payload.fill(0);
  }
}


/**
 * Ostatni handler błędów: klient dostaje tylko kod w JSON, a nie domyślną stronę Express
 * ze stosem wywołań i ścieżkami bezwzględnymi (NODE_ENV nie jest ustawiane). Szczegóły
 * zostają w logu serwera.
 */
export function jsonErrorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  const status =
    typeof (error as { status?: unknown })?.status === "number"
      ? (error as { status: number }).status
      : typeof (error as { statusCode?: unknown })?.statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
  const clientError = status >= 400 && status < 500;
  if (!clientError) {
    console.error("HTTP_UNHANDLED_ERROR", error);
  }
  if (res.headersSent) {
    next(error);
    return;
  }
  const type = (error as { type?: unknown })?.type;
  res.status(clientError ? status : 500).json({
    error: !clientError
      ? "INTERNAL_ERROR"
      : type === "entity.too.large"
        ? "REQUEST_BODY_TOO_LARGE"
        : type === "entity.parse.failed"
          ? "INVALID_JSON_BODY"
          : "BAD_REQUEST"
  });
}

function safeDiagnosticText(
  value: unknown
): string {
  const raw =
    value instanceof Error
      ? `${value.name}: ${value.message}`
      : String(value);
  return raw
    .replace(
      /Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,
      "Bearer [REDACTED]"
    )
    .replace(
      /\bsk-[A-Za-z0-9_-]{8,}\b/g,
      "sk-[REDACTED]"
    )
    .replace(
      /(api[_-]?key\s*[:=]\s*)[^\s,;]+/gi,
      "$1[REDACTED]"
    )
    .slice(0, 2000);
}

function sendReauthorizationError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof
      ReauthorizationError)
  ) {
    return false;
  }
  const status =
    error.code ===
      "REAUTH_INTENT_NOT_FOUND" ||
    error.code ===
      "REAUTH_GRANT_NOT_FOUND"
      ? 404
      : error.code ===
          "REAUTH_SESSION_MISMATCH"
        ? 403
        : 409;
  res.status(status).json({
    error: error.code
  });
  return true;
}

function sendProcessWorkflowError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof Error) ||
    !error.message.startsWith(
      "PROCESS_PLEADING_"
    )
  ) {
    return false;
  }

  res.status(409).json({
    error:
      error.message
        .split(":", 1)[0]
  });
  return true;
}

function sendCourtWorkflowError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof Error) ||
    !error.message.startsWith(
      "COURT_ANALYSIS_"
    )
  ) {
    return false;
  }

  res.status(409).json({
    error:
      error.message
        .split(":", 1)[0]
  });
  return true;
}

function sendChronologyWorkflowError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof Error) ||
    !error.message.startsWith(
      "CHRONOLOGY_"
    )
  ) {
    return false;
  }

  res.status(409).json({
    error:
      error.message
        .split(":", 1)[0]
  });
  return true;
}

function sendContractWorkflowError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof Error) ||
    !error.message.startsWith(
      "CONTRACT_"
    )
  ) {
    return false;
  }

  res.status(409).json({
    error:
      error.message
        .split(":", 1)[0]
  });
  return true;
}

const PLEADING_FIDELITY_MIN = 0.8;

// Share of the stored pleading's words (4+ letters, outside personal-data symbols)
// that the generated document carries.
export function pleadingFidelity(source: string, ast: unknown): number {
  const words = (text: string) =>
    (text
      .replace(/\[[^\]\n]{0,80}\]/g, " ")
      .toLocaleLowerCase("pl")
      .match(/\p{L}{4,}/gu) ?? []);
  const collected: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") return;
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (key === "text" && typeof item === "string") collected.push(item);
        else visit(item);
      }
    }
  };
  visit(ast);
  const expected = words(source);
  if (!expected.length) return 1;
  const present = new Map<string, number>();
  for (const word of words(collected.join(" "))) present.set(word, (present.get(word) ?? 0) + 1);
  let found = 0;
  for (const word of expected) {
    const count = present.get(word) ?? 0;
    if (count > 0) {
      found += 1;
      present.set(word, count - 1);
    }
  }
  return found / expected.length;
}

function sendOrderedWorkflowError(
  res: Response,
  error: unknown
): boolean {
  if (!(error instanceof Error) || !error.message.startsWith("ORDERED_WORKFLOW_")) {
    return false;
  }
  const [code, workflowId] = error.message.split(":", 2);
  res.status(error.message.startsWith("ORDERED_WORKFLOW_STATE_SERVICE") ? 503 : 409).json({
    error: code,
    ...(workflowId ? { reason: workflowId } : {})
  });
  return true;
}

function sendSupportError(
  res: Response,
  error: unknown
): boolean {
  if (!(error instanceof SupportError)) {
    return false;
  }
  res.status(error.httpStatus).json({
    error: error.code
  });
  return true;
}

function sendAuthError(
  res: Response,
  error: unknown
): boolean {
  if (!(error instanceof AuthError)) {
    return false;
  }
  res.status(error.httpStatus).json({
    error: error.code,
    ...(error.retryAfter
      ? { retryAfter: error.retryAfter }
      : {})
  });
  return true;
}

// Server mode: a model call refused by the account's plan or the global limit (see server-mode/service.ts).
export function sendAccountPolicyError(
  res: Response,
  error: unknown
): boolean {
  if (!(error instanceof ProviderGatewayError) || error.code !== "ACCOUNT_POLICY") {
    return false;
  }
  const refusal = accountPolicyResponse(error.message);
  res.status(refusal.status).json(refusal.body);
  return true;
}

/** The references behind a refused export, for the user (not only reason codes). */
function exportBlockedDetails(error: unknown): Record<string, unknown> {
  return error instanceof ExportGateBlockedError
    ? { reasons: error.reasons, references: error.references, draftAvailable: error.draftAvailable }
    : {};
}

function sendCaseAccessError(
  res: Response,
  error: unknown
): boolean {
  if (
    !(error instanceof
      CaseAccessError)
  ) {
    return false;
  }
  res.status(
    error.httpStatus
  ).json({
    error: error.code
  });
  return true;
}

// A file from a long letter is converted piece by piece for many minutes (a local model: much
// longer); the desktop proxy drops a request silent for 1200 s. Asked with `keepAlive: true`,
// the response starts as 200 after DEFERRED_RESPONSE_AFTER_MS and sends a space every
// DEFERRED_RESPONSE_INTERVAL_MS (JSON allows leading whitespace); its JSON carries the real
// status as `deferredStatus`, which the client reads like the HTTP status.
const DEFERRED_RESPONSE_AFTER_MS = 20_000;
const DEFERRED_RESPONSE_INTERVAL_MS = 20_000;

/**
 * The client asked for a kept-alive response (`X-Lex-Keep-Alive: 1`, or `keepAlive: true` in a
 * JSON body): OCR with the vision model, the local model's (Bielik) check of personal data
 * and a chat answer from a local model can each run longer than the proxy waits in silence.
 */
export function keepAliveRequested(req: Request): boolean {
  if (req.get("x-lex-keep-alive") === "1") return true;
  const body: unknown = req.body;
  return Boolean(body && typeof body === "object" && !Buffer.isBuffer(body) && (body as { keepAlive?: unknown }).keepAlive === true);
}

export function keepResponseAlive(
  res: Response,
  timing: { afterMs: number; intervalMs: number } = { afterMs: DEFERRED_RESPONSE_AFTER_MS, intervalMs: DEFERRED_RESPONSE_INTERVAL_MS }
): void {
  let started = false;
  let status = 200;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => clearTimeout(timer);
  const originalStatus = res.status.bind(res);
  const originalJson = res.json.bind(res);
  const beat = () => {
    if (res.writableEnded || res.destroyed) return;
    if (!started) {
      if (res.headersSent) return;
      started = true;
      originalStatus(200);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.flushHeaders();
    }
    res.write(" ");
    timer = setTimeout(beat, timing.intervalMs);
  };
  timer = setTimeout(beat, timing.afterMs);
  res.once("close", stop);
  res.status = ((code: number) => {
    if (started) {
      status = code;
      return res;
    }
    return originalStatus(code);
  }) as Response["status"];
  res.json = ((body: unknown) => {
    stop();
    if (!started) return originalJson(body);
    const payload = body && typeof body === "object" && !Array.isArray(body) ? { ...(body as Record<string, unknown>), deferredStatus: status } : { body, deferredStatus: status };
    res.end(JSON.stringify(payload));
    return res;
  }) as Response["json"];
}

const EXECUTION_ID_PATTERN =
  /^[A-Za-z0-9-]{16,64}$/;
const EXECUTION_DRAFT_TTL_MS =
  15 * 60_000;
const EXECUTION_DRAFT_MAX_ENTRIES = 64;
const EXECUTION_DRAFT_MAX_CHARS = 200_000;
// While a request is still running, refresh the idle deadline this often.
const IN_FLIGHT_ACTIVITY_INTERVAL_MS = 60_000;

/**
 * Żądanie zmieniające stan (nie GET, nie blokada) przedłuża sesję; trwające żądanie
 * (długa odpowiedź lokalnego modelu, OCR, render) podtrzymuje ją, dopóki się nie skończy.
 * Raz na żądanie: trasy rejestrowane w server.ts przed coreApp też tu trafiają.
 */
function trackSessionActivity(
  authService: Pick<AuthService, "touchSession">,
  req: Request,
  res: Response,
  sessionId: string
): void {
  if (
    req.method === "GET" ||
    req.path === "/auth/lock" ||
    res.locals.lexSessionActivity === true
  ) {
    return;
  }
  res.locals.lexSessionActivity = true;
  authService.touchSession(sessionId);
  const keepAlive = setInterval(
    () => authService.touchSession(sessionId),
    IN_FLIGHT_ACTIVITY_INTERVAL_MS
  );
  keepAlive.unref();
  const stop = () => clearInterval(keepAlive);
  res.once("finish", stop);
  res.once("close", stop);
}

/**
 * Aktywność sesji dla tras zarejestrowanych poza createLexHttpApp (workspace, faktury,
 * MCP, akty podstawowe...): uwierzytelniają się same, ale nie przedłużały sesji.
 * Brak lub błąd sesji nie jest tu obsługiwany: odpowiada sama trasa.
 */
export function sessionActivityMiddleware(
  authService: Pick<AuthService, "authenticateAuthorization" | "touchSession">
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    if (req.method !== "GET" && req.get("authorization")) {
      try {
        const context = authService.authenticateAuthorization(req.get("authorization"));
        trackSessionActivity(authService, req, res, context.session.sessionId);
      } catch {
        // Trasa sama odpowie błędem uwierzytelnienia.
      }
    }
    next();
  };
}

// The chat sends up to 600 000 characters of the conversation (lex-web MAX_CONVERSATION_CHARS), then its own markers.
export const MAX_SESSION_QUERY_CHARS = 640_000;

function responseAuthContext(
  res: Response
): AuthenticatedContext {
  const context =
    res.locals.lexAuth as
      | AuthenticatedContext
      | undefined;
  if (!context) {
    throw new Error(
      "AUTH_CONTEXT_MISSING"
    );
  }
  return context;
}

function responseSupportContext(
  res: Response
): SupportSessionView {
  const context =
    res.locals.lexSupport as
      | SupportSessionView
      | undefined;
  if (!context) {
    throw new Error(
      "SUPPORT_CONTEXT_MISSING"
    );
  }
  return context;
}

function publicSkill(skill: {
  name: string;
  frontmatter: Record<string, unknown>;
}): Record<string, unknown> {
  const fm = skill.frontmatter;
  return {
    name: skill.name,
    ...(typeof fm.version === "string" ? { version: fm.version } : {}),
    ...(typeof fm.type === "string" ? { type: fm.type } : {}),
    ...(typeof fm.status === "string" ? { status: fm.status } : {}),
    ...(typeof fm.description === "string"
      ? { description: fm.description }
      : {}),
    category: isDomainSkill(skill.name)
      ? "domain"
      : "execution"
  };
}

function sanitizeModels(models: ModelDescriptor[]): ModelDescriptor[] {
  return models.map((model) => ({ ...model }));
}

// Picked files in one message: up to the limit whole, the rest of the case's files searched.
const MAX_PICKED_DOCUMENTS = 200;

function parseDocumentAttachments(
  value: unknown,
  max = MAX_DOCUMENT_ATTACHMENTS
): Array<
  DocumentChunkSelection & {
    caseId?: string;
  }
> | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) {
    return null;
  }

  const selections: Array<
    DocumentChunkSelection & {
      caseId?: string;
    }
  > = [];
  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item)
    ) {
      return null;
    }
    const record = item as Record<string, unknown>;
    const caseId =
      typeof record.caseId === "string"
        ? record.caseId.trim()
        : "";
    const documentId =
      typeof record.documentId === "string"
        ? record.documentId.trim()
        : "";
    const chunkIndices =
      Array.isArray(record.chunkIndices)
        ? record.chunkIndices
        : null;

    if (
      (
        caseId &&
        !/^case_[a-f0-9]{32}$/.test(caseId)
      ) ||
      !/^doc_[a-f0-9]{24}$/.test(documentId) ||
      !chunkIndices ||
      chunkIndices.length < 1 ||
      chunkIndices.length > 32 ||
      chunkIndices.some(
        (index) =>
          !Number.isInteger(index) ||
          Number(index) < 1
      )
    ) {
      return null;
    }

    selections.push({
      ...(caseId
        ? { caseId }
        : {}),
      documentId,
      chunkIndices:
        [...new Set(
          chunkIndices.map(Number)
        )]
    });
  }

  return selections;
}

function isFirmScope(scope: SessionDocumentAttachment["sourceScope"]): boolean {
  return scope === "FIRM_KNOWLEDGE" || scope === "FIRM_TEMPLATE";
}

/** Firm templates (DOCX/ODT from the firm workspace) sent with a message. */
/**
 * Page images a chat message sends as evidence: photos by default, pages
 * with text too when the user ticks it ("all"), none when switched off.
 * Local models read text only, so they get no images.
 */
function evidencePolicyFor(value: unknown, model: string): EvidencePolicy | undefined {
  if (model.startsWith("local/") || value === false || value === "none") return undefined;
  return value === "all" ? "all" : "photos";
}

function parseFirmTemplates(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > MAX_FIRM_TEMPLATES ||
    value.some((item) => typeof item !== "string" || !/^template_[a-f0-9]{32}$/.test(item))
  ) {
    return null;
  }
  return [...new Set(value as string[])];
}

type SessionKnowledgeRequest = {
  caseId?: string;
  includeCase: boolean;
  includeFirm: boolean;
  limit: number;
  // Firm know-how: the files and folders picked in the conversation (firm-knowledge-scope.ts).
  firmSelection: FirmKnowledgeSelection;
};

function parseSessionKnowledgeRequest(
  value: unknown
): SessionKnowledgeRequest | null {
  if (value === undefined) {
    return {
      includeCase: false,
      includeFirm: false,
      limit: 8,
      firmSelection: { folderIds: [], itemIds: [] }
    };
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const record =
    value as
      Record<string, unknown>;
  const caseId =
    typeof record.caseId ===
      "string"
      ? record.caseId.trim()
      : undefined;
  const includeCase =
    record.includeCase ===
      true;
  const includeFirm =
    record.includeFirm ===
      true;
  const limit =
    record.limit ===
      undefined
      ? 8
      : Number(
          record.limit
        );

  const firmSelection = parseFirmKnowledgeSelection(record.firmSelection);
  if (
    !firmSelection ||
    (
      caseId !== undefined &&
      !/^case_[a-f0-9]{32}$/
        .test(caseId)
    ) ||
    (
      includeCase &&
      !caseId
    ) ||
    !Number.isInteger(
      limit
    ) ||
    limit < 1 ||
    limit > 12
  ) {
    return null;
  }

  return {
    ...(caseId
      ? { caseId }
      : {}),
    includeCase,
    includeFirm,
    limit,
    firmSelection
  };
}

async function assertDocumentWorkflowFinalizationAllowed(
  options: Pick<
    LexHttpAppOptions,
    | "documentGenerationState"
    | "processWorkflowStore"
  >,
  args: {
    caseId: string;
    artifactId: string;
    caseDataKey: Buffer;
    keyVersion: number;
  }
): Promise<void> {
  if (!options.documentGenerationState) {
    throw new Error(
      "DOCUMENT_GENERATION_STATE_SERVICE_UNAVAILABLE"
    );
  }
  const generation =
    await options
      .documentGenerationState
      .readState(
        args.caseId,
        args.artifactId
      );
  if (!generation) {
    throw new Error(
      "GENERATION_STATE_MISSING"
    );
  }
  if (
    generation.workflowRequirement !==
      "PROCESS_PLEADING_FINAL"
  ) {
    return;
  }
  if (!options.processWorkflowStore) {
    throw new Error(
      "PROCESS_PLEADING_STATE_SERVICE_UNAVAILABLE"
    );
  }
  const processState =
    await options
      .processWorkflowStore
      .getProcessPleadingState({
        caseId: args.caseId,
        caseDataKey:
          args.caseDataKey,
        keyVersion:
          args.keyVersion
      });
  if (generation.processDocumentStatus === "DRAFT") {
    throw new Error("PROCESS_PLEADING_DRAFT_ARTIFACT");
  }
  if (
    !processState ||
    processState.stage !== "FINAL" ||
    processState.documentStatus !==
      "FINAL" ||
    processState.pendingCheckpoint !==
      null
  ) {
    throw new Error(
      "PROCESS_PLEADING_FINAL_REQUIRED"
    );
  }
}

/** "LexMachina-pismo" -> "LexMachina-pismo.docx": a file without its format's extension could not be downloaded. */
export function withFileExtension(filename: string, format: unknown): string {
  const ext = format === "odt" ? "odt" : "docx";
  return /\.(?:docx|odt)$/iu.test(filename) ? filename : `${filename}.${ext}`;
}

// CP-PEER kept open over the reviewer's PEER-STOP (W3.7): what the user can do next.
const PEER_STOP_NOTICE =
  "⚠️ Niezależny recenzent zatrzymał pismo (PEER-STOP). Pismo pozostaje projektem (DRAFT): możesz pobrać plik roboczy z poprawkami recenzenta. Gdy uzupełnisz brakujące fakty albo usuniesz przyczynę zatrzymania, odpowiedz w czacie — recenzja zostanie powtórzona przed wersją do złożenia.";

/**
 * Legal gate for chat: a trivial command without attachments is answered in
 * the conversational lane. The work mode's pinned workflow, the router, case
 * retrieval and legal skills are not used for it.
 */
export function applyTrivialChatGate(
  registry: LexSkillRegistry,
  request: SessionExecutionRequest,
  attachmentCount: number
): boolean {
  const envelope =
    parseSkillSelectionEnvelope(request.query);
  if (
    attachmentCount > 0 ||
    !isTrivialChatCommand(envelope.query)
  ) {
    return false;
  }
  const domain =
    isDomainSkill(request.primarySkill) &&
    registry.get(request.primarySkill)
      ? request.primarySkill
      : [...registry.skills.keys()]
          .filter((name) => isDomainSkill(name))
          .sort()[0];
  if (!domain) return false;
  request.primarySkill = domain;
  request.query =
    SKILL_SELECTION_ENVELOPE_PREFIX +
    " " +
    JSON.stringify({ auto: false, manual: [], workflow: null }) +
    "\n" +
    envelope.query;
  request.conversationalOnly = true;
  delete request.modelSelectsSkills;
  return true;
}

/**
 * A correction of a fact in a running matter (turn-gate.ts isFactCorrection): acknowledged in
 * the conversational lane with the recent conversation, the workflow step not run again; the
 * correction goes into the case's work register. Documents of the matter may be attached
 * (the client sends them with every message); the acknowledgement does not read them.
 */
export function applyFactCorrectionGate(registry: LexSkillRegistry, request: SessionExecutionRequest): boolean {
  const envelope = parseSkillSelectionEnvelope(request.query);
  if (envelope.manualSkills.length > 0 || !isFactCorrection(envelope.query)) return false;
  const domain =
    isDomainSkill(request.primarySkill) && registry.get(request.primarySkill)
      ? request.primarySkill
      : [...registry.skills.keys()].filter((name) => isDomainSkill(name)).sort()[0];
  if (!domain) return false;
  request.primarySkill = domain;
  request.query = SKILL_SELECTION_ENVELOPE_PREFIX + " " + JSON.stringify({ auto: false, manual: [], workflow: null }) + "\n" + envelope.query;
  request.conversationalOnly = true;
  request.factCorrection = true;
  delete request.modelSelectsSkills;
  return true;
}

/**
 * Legal gate for chat, beyond trivial commands: a general request with no legal signal
 * ("jak upiec sernik", "napisz funkcję w Pythonie") in AUTO, without documents, case
 * material, a chosen skill or a pinned workflow, is answered in the conversational
 * lane like a trivial one (turn-gate.ts; doubt stays legal). Every provider: an API
 * model no longer reads the router and the mandatory path for it, a local model no
 * longer pays for a routing pass.
 */
export function applyNonLegalChatGate(
  registry: LexSkillRegistry,
  request: SessionExecutionRequest,
  attachmentCount: number,
  caseMaterial: boolean
): boolean {
  const envelope = parseSkillSelectionEnvelope(request.query);
  // In a case's chat (its files on by default) a general request standing on its own ("policz",
  // "przetłumacz na angielski: …") is still a conversation; one about the files stays legal
  // (user 2026-11-27: non-legal questions must not start the legal path).
  if (
    attachmentCount > 0 ||
    (caseMaterial && !standsAlone(latestUserTurn(envelope.query))) ||
    request.primarySkill !== "AUTO" ||
    !envelope.automatic ||
    envelope.manualSkills.length > 0 ||
    envelope.workflowExecutionSkill !== null ||
    !isNonLegalMessage(envelope.query, registryFlashRoutes(registry))
  ) {
    return false;
  }
  const domain = [...registry.skills.keys()].filter((name) => isDomainSkill(name)).sort()[0];
  if (!domain) return false;
  request.primarySkill = domain;
  request.query =
    SKILL_SELECTION_ENVELOPE_PREFIX +
    " " +
    JSON.stringify({ auto: false, manual: [], workflow: null }) +
    "\n" +
    envelope.query;
  request.conversationalOnly = true;
  delete request.modelSelectsSkills;
  return true;
}

/** People speaking in a recording asked for at processing: 0 (estimated) or 2-12; else none. */
export function transcriptSpeakers(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && (value === 0 || (value >= 2 && value <= 12)) ? value : undefined;
}

/**
 * X-Lex-Processing on a raw document upload: "local-ai" (the local model also
 * checks personal data) and "ocr-fix" (the local model corrects OCR errors),
 * comma separated; absent = plain OCR and rules-based anonymization.
 */
export function documentProcessingOptions(
  header: string | undefined
): { localAi?: true; ocrFix?: true; detect?: false; background?: true } {
  const flags = new Set(
    (header ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
  );
  return {
    ...(flags.has("local-ai") ? { localAi: true as const } : {}),
    ...(flags.has("ocr-fix") ? { ocrFix: true as const } : {}),
    // "ocr-only": read the document now, detect personal data later (POST .../detect).
    ...(flags.has("ocr-only") ? { detect: false as const } : {}),
    // "background": a file added to the case, read before the user's decision; it yields to
    // the user's own document work (see document-work.ts).
    ...(flags.has("background") ? { background: true as const } : {})
  };
}

// Workflows the engine runs only with their persisted state (G39I state binding).
// A file of what the conversation already holds ("przygotuj z tego plik", "z ostatniej odpowiedzi").
const EARLIER_TEXT = /(?<![\p{L}])(?:(?:ostatni|poprzedni|powyższ|rozmow)\p{L}*|to|tego|tę|tą|ją|je|go)(?![\p{L}])/iu;

const CHAT_PIPELINE_WORKFLOWS: ReadonlySet<string> = new Set([
  "LEGAL_GUIDE_V1",
  "COURT_ANALYSIS_V1",
  "CHRONOLOGY_V1",
  "CONTRACT_ANALYSIS_V1",
  "EVIDENCE_ANALYSIS_V1",
  "WITNESS_QUESTIONING_V1"
]);

function previewSessionWorkflow(
  registry: LexSkillRegistry,
  request: SessionExecutionRequest
) {
  const envelope =
    parseSkillSelectionEnvelope(
      request.query
    );
  const effectiveQuery =
    envelope.query.trim();
  if (!effectiveQuery) {
    throw new Error(
      "EMPTY_QUERY_AFTER_SKILL_ENVELOPE"
    );
  }
  const selection =
    resolveAdditionalSkills(
      registry,
      effectiveQuery,
      request.primarySkill,
      envelope.automatic,
      envelope.manualSkills,
      envelope.domainAllowList,
      envelope.domainRestrictionActive,
      envelope.executionAllowList,
      envelope.executionRestrictionActive,
      envelope.workflowExecutionSkill
    );
  return createDeterministicWorkflowPlan(
    registry,
    selection.workflowExecutionSkill
  );
}

function parseSessionRequest(
  body: unknown
): SessionExecutionRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }

  const value = body as Record<string, unknown>;
  const query =
    typeof value.query === "string"
      ? value.query.trim()
      : "";
  const provider =
    typeof value.provider === "string"
      ? value.provider
      : "";
  const model =
    typeof value.model === "string"
      ? value.model.trim()
      : "";
  const primarySkill =
    typeof value.primarySkill === "string"
      ? value.primarySkill.trim()
      : "";
  const mode =
    value.mode === "LAIK" || value.mode === "PRAWNIK"
      ? value.mode
      : "PRAWNIK";
  const auxiliaryText =
    typeof value.auxiliaryText ===
      "string"
      ? value.auxiliaryText
          .normalize("NFKC")
          .trim()
      : "";

  const directImages = parseDirectImages(value.directImages);
  if (
    directImages === null ||
    query.length < 1 ||
    // Conversation history is sized to the model window by the client (Claude up to
    // ~300k characters); the envelope adds a little.
    query.length > MAX_SESSION_QUERY_CHARS ||
    !isProviderId(provider) ||
    model.length < 1 ||
    model.length > 256 ||
    primarySkill.length < 1 ||
    primarySkill.length > 160 ||
    auxiliaryText.length > 12_000
  ) {
    return null;
  }

  return {
    query,
    provider,
    model,
    primarySkill,
    mode,
    ...(auxiliaryText
      ? { auxiliaryText }
      : {}),
    ...(directImages.length ? { directImages } : {})
  };
}

// Returns the values restored from the documents' vaults (real data).
function restoreSessionDocumentAliases(
  result: SessionExecutionResponse,
  documentService:
    DocumentService | undefined,
  canRestore: (documentId: string) => boolean = () => true
): string[] {
  const restored: string[] = [];
  if (
    !documentService
      ?.deanonymize
  ) {
    return restored;
  }

  const documentIds =
    result[
      SESSION_EXECUTION_INTERNAL
    ]?.documentAliasDocumentIds ??
    [];
  if (
    documentIds.length === 0
  ) {
    return restored;
  }

  const restoreText = (
    text: string
  ): string =>
    nominativeAddressBlocks(text).replace(
      /\[LMPII:D(\d{2}):([A-Z_]+):(\d{4})(?:\\?\|([A-Z]{2,4}))?\]/g,
      (
        token,
        documentNumber,
        kind,
        sequence,
        requestedCase?: string
      ) => {
        const index =
          Number(
            documentNumber
          ) - 1;
        const documentId =
          documentIds[index];
        if (!documentId || !canRestore(documentId)) {
          return token;
        }
        // The case a model asked for travels with the token to the local vault.
        const sourceToken =
          requestedCase
            ? `[PII:${kind}:${sequence}|${requestedCase}]`
            : `[PII:${kind}:${sequence}]`;
        try {
          const value = documentService
            .deanonymize!(
              documentId,
              sourceToken
            );
          if (value !== token) restored.push(value);
          return value;
        } catch {
          // Keep the opaque alias when the matching local vault is unavailable.
          // Never guess or substitute PII from another document.
          return token;
        }
      }
    );

  if (
    typeof result.answer ===
      "string"
  ) {
    result.answer =
      restoreText(
        result.answer
      );
  }

  if (
    result.processAuto
  ) {
    for (
      const step
      of result.processAuto.steps
    ) {
      if (
        typeof step.answer ===
          "string"
      ) {
        step.answer =
          restoreText(
            step.answer
          );
      }
    }
  }

  if (
    result.reportBlueprint
  ) {
    const visit = (
      value: unknown
    ): unknown => {
      if (
        typeof value ===
          "string"
      ) {
        return restoreText(
          value
        );
      }
      if (
        Array.isArray(value)
      ) {
        return value.map(
          visit
        );
      }
      if (
        value &&
        typeof value ===
          "object"
      ) {
        return Object.fromEntries(
          Object.entries(
            value as
              Record<
                string,
                unknown
              >
          ).map(
            ([key, item]) => [
              key,
              visit(item)
            ]
          )
        );
      }
      return value;
    };
    result.reportBlueprint =
      visit(
        result.reportBlueprint
      ) as
        typeof result.reportBlueprint;
  }
  return restored;
}

const CITATION_SOURCE_GONE = new Set(["UNKNOWN_LOCAL_DOCUMENT", "DOCUMENT_NOT_FINALIZED", "INVALID_DOCUMENT_CHUNK_SELECTION", "UNKNOWN_DOCUMENT_CHUNK"]);

async function refreshDocumentCitations(args: {
  result: SessionExecutionResponse;
  documentService: DocumentService;
  caseAccessService?: Pick<
    LocalCaseAccessService,
    "assertAccess" | "openCase" | "withCaseDataKey"
  >;
  actor?: AuthenticatedContext;
}): Promise<number> {
  const citations =
    args.result.documentCitations ?? [];
  if (citations.length === 0) {
    return 0;
  }

  for (const citation of citations) {
    // The text of the user's own message (session-executor.ts): not a file, it cannot have changed.
    if (citation.documentId.startsWith("message:")) continue;
    let protectedOnly = false;
    if (
      citation.caseId &&
      args.caseAccessService &&
      args.documentService.restoreDocument
    ) {
      if (!args.actor) {
        throw new Error(
          "DOCUMENT_CITATION_REFRESH_AUTH_REQUIRED"
        );
      }
      args.caseAccessService.assertAccess(
        args.actor,
        citation.caseId,
        "ANALYZE"
      );
      const caseView =
        args.caseAccessService.openCase(
          args.actor,
          citation.caseId
        );
      protectedOnly = !caseView.canReidentify;
      if (protectedOnly && !args.documentService.protectedTextVersion) throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
      await args.caseAccessService
        .withCaseDataKey(
          args.actor,
          citation.caseId,
          "ANALYZE",
          (caseDataKey) =>
            args.documentService
              .restoreDocument!({
                caseId:
                  citation.caseId!,
                documentId:
                  citation.documentId,
                caseDataKey,
                keyVersion:
                  caseView.keyVersion
              })
        );
    }

    // A file removed while the answer was being written costs the citation, never the answer.
    const refreshed = await args.documentService
      .resolveProtectedChunks({ documentId: citation.documentId, chunkIndices: [citation.chunkIndex] }, { protectedOnly })
      .catch((error: unknown) => {
        throw error instanceof Error && CITATION_SOURCE_GONE.has(error.message) ? new Error("DOCUMENT_CITATION_SOURCE_UNAVAILABLE") : error;
      });
    const chunk =
      refreshed.chunks.find(
        (item) =>
          item.index ===
            citation.chunkIndex
      );
    if (!chunk) {
      throw new Error(
        "DOCUMENT_CITATION_SOURCE_UNAVAILABLE"
      );
    }
    if (
      chunk.pageStart !==
        citation.pageStart ||
      chunk.pageEnd !==
        citation.pageEnd ||
      chunk.text !==
        citation.contextText
    ) {
      throw new Error(
        "DOCUMENT_CITATION_SOURCE_CHANGED"
      );
    }
  }

  return citations.length;
}

/**
 * After an answer: the provisions it verified and the skills it read join the
 * matter's evidence memory. A caller without write access, or a failed write,
 * leaves the memory as it was; the answer is not affected.
 */
async function rememberThreadEvidence(args: {
  store: Pick<EncryptedCaseWorkspaceStore, "saveCaseMemory">;
  caseAccessService: Pick<LocalCaseAccessService, "openCase" | "withCaseDataKey">;
  actor: AuthenticatedContext;
  caseId: string;
  previous: ThreadEvidence | null;
  result: SessionExecutionResponse;
  realValues?: string[];
}): Promise<void> {
  const records = args.result[SESSION_EXECUTION_INTERNAL]?.verificationRecords ?? [];
  const skills = args.result.loadedSkills ?? [];
  if (records.length === 0 && skills.length === 0 && !args.result[SESSION_EXECUTION_INTERNAL]?.lookups?.length && !args.result[SESSION_EXECUTION_INTERNAL]?.figures?.length && !args.result.mandatoryPath && !args.result.modeDecision && !args.realValues?.length) return;
  try {
    const caseView = args.caseAccessService.openCase(args.actor, args.caseId);
    await args.caseAccessService.withCaseDataKey(args.actor, args.caseId, "WRITE", (caseDataKey) =>
      args.store.saveCaseMemory({
        caseId: args.caseId,
        caseDataKey,
        keyVersion: caseView.keyVersion,
        evidence: mergeThreadEvidence(args.previous, records, skills, new Date().toISOString(), {
          ...(args.result.modeDecision && args.result.modeDecision.decision !== "NIEROZSTRZYGNIETY"
            ? { mode: args.result.modeDecision.mode }
            : {}),
          ...(args.result.mandatoryPath ? { path: args.result.mandatoryPath } : {}),
          realValueHashes: realValueHashes(args.realValues ?? []),
          caseReferences: args.result[SESSION_EXECUTION_INTERNAL]?.caseReferences ?? [],
          lookups: args.result[SESSION_EXECUTION_INTERNAL]?.lookups ?? [],
          figures: args.result[SESSION_EXECUTION_INTERNAL]?.figures ?? [],
          ...(args.result[SESSION_EXECUTION_INTERNAL]?.openFields ? { openFields: args.result[SESSION_EXECUTION_INTERNAL]!.openFields! } : {})
        })
      })
    );
  } catch (error) {
    process.stderr.write(`CASE_MEMORY_NOT_SAVED:${error instanceof Error ? error.message : String(error)}\n`);
  }
}

// KROK 1 signal table of the current corpus (re-read after a skill update).
let modeSignalsCache: { root: string; signals: ModeSignals | null } | null = null;
function modeSignals(registry: LexSkillRegistry): ModeSignals | null {
  if (modeSignalsCache?.root === registry.root) return modeSignalsCache.signals;
  let signals: ModeSignals | null = null;
  try {
    const file = registry.resolveResource("prawny-router-v3", "references/KROK1-detekcja.md");
    signals = file ? parseModeSignals(fs.readFileSync(file, "utf8")) : null;
  } catch {
    signals = null;
  }
  modeSignalsCache = { root: registry.root, signals };
  return signals;
}

/** The matter's files for the case file tools, on the caller's case access. */
// The case's files searched for a signature the answer names (session-executor
// registerCaseFileSignatures): no tool for the model, so also for a local model and the file.
function createCaseSignatureSearch(args: {
  caseId: string;
  actor: AuthenticatedContext;
  caseAccessService: Pick<LocalCaseAccessService, "openCase" | "withCaseDataKey">;
  caseKnowledgeSearch: Pick<LocalCaseKnowledgeSearch, "search">;
}): Pick<CaseFileAccess, "search"> {
  return {
    search: async (query, limit) => {
      const caseView = args.caseAccessService.openCase(args.actor, args.caseId);
      if (!caseView.canReidentify) return [];
      return await args.caseAccessService.withCaseDataKey(args.actor, args.caseId, "ANALYZE", (caseDataKey) =>
        args.caseKnowledgeSearch.search({ caseId: args.caseId, caseDataKey, keyVersion: caseView.keyVersion, query, limit, reviewedOnly: true })
      );
    }
  };
}

function createCaseFileAccess(args: {
  caseId: string;
  actor: AuthenticatedContext;
  caseAccessService: Pick<LocalCaseAccessService, "openCase" | "withCaseDataKey">;
  caseKnowledgeSearch: Pick<LocalCaseKnowledgeSearch, "search" | "listDocuments">;
  documentService: DocumentService;
  // Documents on the shared key the chat uses in this turn.
  sharedMembers: Set<string> | null;
  onDocumentLoaded: (documentId: string) => void;
}): CaseFileAccess {
  const withKey = async <T>(work: (caseDataKey: Buffer, keyVersion: number) => Promise<T>): Promise<T> => {
    const caseView = args.caseAccessService.openCase(args.actor, args.caseId);
    if (!caseView.canReidentify) throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
    return await args.caseAccessService.withCaseDataKey(args.actor, args.caseId, "ANALYZE", (caseDataKey) =>
      work(caseDataKey, caseView.keyVersion)
    );
  };
  // Restored locally once per turn: its key turns the document's aliases in
  // the answer back into names.
  const restored = new Set<string>();
  const restore = async (documentId: string, caseDataKey: Buffer, keyVersion: number): Promise<void> => {
    if (restored.has(documentId)) return;
    await args.documentService.restoreDocument!({ caseId: args.caseId, documentId, caseDataKey, keyVersion });
    restored.add(documentId);
    args.onDocumentLoaded(documentId);
  };
  return {
    caseId: args.caseId,
    listDocuments: () =>
      withKey((caseDataKey, keyVersion) =>
        args.caseKnowledgeSearch.listDocuments({ caseId: args.caseId, caseDataKey, keyVersion, reviewedOnly: true })
      ),
    withheldCount: () =>
      withKey(async (caseDataKey, keyVersion) => {
        const all = await args.caseKnowledgeSearch.listDocuments({ caseId: args.caseId, caseDataKey, keyVersion });
        const reviewed = await args.caseKnowledgeSearch.listDocuments({ caseId: args.caseId, caseDataKey, keyVersion, reviewedOnly: true });
        return Math.max(0, all.length - reviewed.length);
      }),
    search: (query, limit) =>
      withKey(async (caseDataKey, keyVersion) => {
        const hits = await args.caseKnowledgeSearch.search({ caseId: args.caseId, caseDataKey, keyVersion, query, limit, reviewedOnly: true });
        // Snippets carry the documents' symbols too.
        for (const documentId of new Set(hits.map((hit) => hit.documentId))) {
          await restore(documentId, caseDataKey, keyVersion);
        }
        return hits;
      }),
    readChunks: async (documentId, chunkIndices) => {
      await withKey((caseDataKey, keyVersion) => restore(documentId, caseDataKey, keyVersion));
      const resolved = await args.documentService.resolveProtectedChunks({ documentId, chunkIndices }, { remote: true });
      return {
        totalPages: resolved.totalPages ?? 0,
        chunks: resolved.chunks.map((chunk) => ({
          index: chunk.index,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          text: chunk.text
        }))
      };
    },
    sharedKey: (documentId) => args.sharedMembers?.has(documentId) ?? false
  };
}

export function createLexHttpApp(options: LexHttpAppOptions): Express {
  const app = express();
  const routing = new RoutingCatalog(options.registry);

  // Resolves primarySkill "AUTO" for a session request. Returns false when an
  // error response has already been sent.
  async function resolveAutoPrimarySkill(
    request: SessionExecutionRequest,
    res: Response,
    attachmentCount: number,
    {
      allowModelSelection,
      allowConversational,
      onRoutingFallback
    }: {
      allowModelSelection: boolean;
      allowConversational: boolean;
      // The chat: a routing answer the model got wrong falls back to the legal guide with this note
      // (before: HTTP 422 AUTO_ROUTING_FAILED). Without it the refusal stays.
      onRoutingFallback?: (notice: string) => void;
    }
  ): Promise<boolean> {
      // AUTO with an account or API model: the model picks the skills itself
      // (router-v3 first, enforced by the corpus tools) instead of a separate
      // routing pass. Local models keep the compact routing pass.
      const autoEnvelope =
        request.primarySkill === "AUTO"
          ? parseSkillSelectionEnvelope(
              request.query
            )
          : null;
      // Settings "Routing spraw: Bielik": the local Bielik makes the routing pass (domain, skills,
      // workflow) on the question as typed (it runs on this computer) and the chat's model answers with
      // that selection, pseudonymized on its own way out.
      // Bielik missing or failing: the chat's model routes as without the setting.
      if (
        autoEnvelope?.automatic &&
        skillRouter() === "bielik" &&
        !request.model.startsWith("local/") &&
        options.sessionExecutor?.resolveAutoRouting
      ) {
        const routingModel = bielikRoutingModel();
        try {
          const routed = await options.sessionExecutor.resolveAutoRouting(request, { provider: "openai", model: routingModel });
          request.primarySkill = routed.decision.primarySkill;
          request.query = routed.query;
          if (routed.decision.legal === false && attachmentCount === 0 && allowConversational) {
            request.conversationalOnly = true;
          }
          process.stderr.write(`BIELIK_ROUTING:${routingModel}:${routed.decision.primarySkill}:${routed.decision.executionSkills.join(",") || "-"}\n`);
          return true;
        } catch (error) {
          if (error instanceof Error && error.message === "CHAT_PRIVACY_GATE_FAILED") {
            res.status(503).json({ error: "CHAT_PRIVACY_GATE_FAILED", ...privacyGateReason(error) });
            return false;
          }
          const cause = error instanceof ProviderGatewayError && error.causeValue instanceof Error ? error.causeValue.message : error instanceof Error ? error.message : String(error);
          process.stderr.write(`BIELIK_ROUTING_FALLBACK:${routingModel}:${cause.split(":", 1)[0]?.slice(0, 80) ?? ""}\n`);
        }
      }
      const modelSelectsSkills =
        allowModelSelection &&
        autoEnvelope !== null &&
        autoEnvelope.automatic &&
        autoEnvelope.manualSkills.length === 0 &&
        autoEnvelope.workflowExecutionSkill === null &&
        !request.model.startsWith("local/");
      if (modelSelectsSkills) {
        const placeholder =
          [...options.registry.skills.keys()]
            .filter((name) =>
              isDomainSkill(name) &&
              (
                !autoEnvelope.domainRestrictionActive ||
                autoEnvelope.domainAllowList.includes(name)
              )
            )
            .sort()[0];
        if (!placeholder) {
          res.status(422).json({
            error:
              "AUTO_ROUTING_FAILED",
            reason:
              "AUTO_ROUTING_NO_DOMAIN_CANDIDATES"
          });
          return false;
        }
        request.primarySkill =
          placeholder;
        request.modelSelectsSkills =
          true;
      }

      if (
        request.primarySkill ===
          "AUTO"
      ) {
        const resolveAutoRouting =
          options.sessionExecutor
            ?.resolveAutoRouting
            ?.bind(
              options.sessionExecutor
            );
        if (!resolveAutoRouting) {
          res.status(503).json({
            error:
              "AUTO_ROUTING_UNAVAILABLE"
          });
          return false;
        }
        try {
          const routed =
            await resolveAutoRouting(
              request
            );
          request.primarySkill =
            routed.decision
              .primarySkill;
          request.query =
            routed.query;
          if (
            routed.decision.legal ===
              false &&
            attachmentCount === 0 &&
            allowConversational
          ) {
            request.conversationalOnly =
              true;
          }
        } catch (error) {
          if (sendAccountPolicyError(res, error)) {
            return false;
          }
          if (
            error instanceof Error &&
            error.message ===
              "CHAT_PRIVACY_GATE_FAILED"
          ) {
            res.status(503).json({
              error:
                "CHAT_PRIVACY_GATE_FAILED",
              ...privacyGateReason(error)
            });
            return false;
          }

          const localFailureMessage =
            request.model.startsWith(
              "local/"
            )
              ? (
                  error instanceof
                    ProviderGatewayError &&
                  error.causeValue instanceof
                    Error
                    ? error.causeValue
                        .message
                    : error instanceof Error
                      ? error.message
                      : ""
                )
              : "";
          const parsedLocalReason =
            localFailureMessage
              .split(
                ":",
                1
              )[0] ?? "";
          if (
            request.model.startsWith(
              "local/"
            ) &&
            /^LOCAL_MODEL_[A-Z0-9_]+$/.test(
              parsedLocalReason
            )
          ) {
            res.status(503).json({
              error:
                "LOCAL_MODEL_EXECUTION_FAILED",
              reason:
                parsedLocalReason
            });
            return false;
          }

          if (
            error instanceof
              ProviderGatewayError
          ) {
            const rawReason =
              error.causeValue instanceof
                Error
                ? error.causeValue
                    .message
                : "";
            const parsedReason =
              rawReason.split(
                ":",
                1
              )[0] ?? "";
            res.status(502).json({
              error:
                "PROVIDER_EXECUTION_FAILED",
              provider:
                error.provider,
              reason:
                /^[A-Z0-9_]+$/.test(
                  parsedReason
                )
                  ? parsedReason
                  : "PROVIDER_UNCODED_FAILURE",
              ...(rawReason
                ? {
                    description:
                      safeDiagnosticText(
                        rawReason
                      )
                  }
                : {})
            });
            return false;
          }

          const reason =
            error instanceof Error &&
            /^AUTO_ROUTING_[A-Z0-9_]+$/.test(
              error.message
            )
              ? error.message
              : "AUTO_ROUTING_FAILED";
          // The guide is pinned in the envelope; the route stays a domain skill (route validation).
          const fallbackDomain = [...options.registry.skills.keys()].filter((name) => isDomainSkill(name)).sort()[0];
          if (onRoutingFallback && fallbackDomain && options.registry.skills.has(ROUTING_FALLBACK_SKILL)) {
            console.error("AUTO_ROUTING_FALLBACK", reason);
            request.primarySkill = fallbackDomain;
            request.query = withEnvelopeWorkflow(request.query, ROUTING_FALLBACK_SKILL);
            onRoutingFallback(ROUTING_FALLBACK_NOTICE);
            return true;
          }
          res.status(422).json({
            error:
              "AUTO_ROUTING_FAILED",
            reason
          });
          return false;
        }
      }
    return true;
  }

  const processingProgress =
    new ProcessingProgressRegistry();
  const documentCaseIds =
    new Map<string, string>();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(loopbackOriginGuard);
  // A long conversation (query up to MAX_SESSION_QUERY_CHARS, Polish UTF-8) fits.
  const json2mb = express.json({ limit: "2mb" });
  // A message with images sent as they are (direct-images.ts, up to 4 x ~5 MB) has its own limit.
  app.use((req, res, next) => (req.path === "/api/sessions/execute" ? next() : json2mb(req, res, next)));

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "lex-machina-runtime",
      localOnly: true
    });
  });

  app.get(
    "/api/auth/status",
    (_req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      res.json(
        options.authService.status()
      );
    }
  );

  app.post(
    "/api/auth/bootstrap-managed",
    async (req, res) => {
      if (
        !process.env
          .LEX_DESKTOP_BOOTSTRAP_TOKEN
          ?.trim()
      ) {
        res.status(403).json({
          error:
            "DESKTOP_BOOTSTRAP_REQUIRED"
        });
        return;
      }
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";
      try {
        const result =
          await options.authService
            .bootstrap({
              loginName:
                "local-admin",
              displayName:
                "Administrator lokalny",
              password,
              passwordSetupPending:
                true
            });
        res.status(201).json(result);
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "AUTH_BOOTSTRAP_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/auth/bootstrap",
    async (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const loginName =
        typeof req.body?.loginName ===
          "string"
          ? req.body.loginName
          : "";
      const displayName =
        typeof req.body?.displayName ===
          "string"
          ? req.body.displayName
          : "";
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";

      try {
        const result =
          await options.authService
            .bootstrap({
              loginName,
              displayName,
              password
            });
        res.status(201).json(result);
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "AUTH_BOOTSTRAP_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/auth/login",
    async (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const loginName =
        typeof req.body?.loginName ===
          "string"
          ? req.body.loginName
          : "";
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";

      const startedAt = performance.now();
      try {
        res.json(
          await options.authService
            .login({
              loginName,
              password
            })
        );
      } catch (error) {
        // In the runtime log (never the password): a failure that is not a wrong password.
        if (!(error instanceof AuthError) || error.code !== "INVALID_CREDENTIALS") {
          process.stderr.write(
            `AUTH_LOGIN_FAILED:${error instanceof AuthError ? error.code : error instanceof Error ? `${error.name}:${error.message}`.slice(0, 300) : "unknown"}\n`
          );
        }
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "AUTH_LOGIN_FAILED"
          });
        }
      } finally {
        const ms = Math.round(performance.now() - startedAt);
        if (ms >= 3_000) process.stderr.write(`AUTH_LOGIN_SLOW:${ms}ms\n`);
      }
    }
  );

  app.post(
    "/api/auth/recover",
    async (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const loginName =
        typeof req.body?.loginName ===
          "string"
          ? req.body.loginName
          : "";
      const recoveryCode =
        typeof req.body?.recoveryCode ===
          "string"
          ? req.body.recoveryCode
          : "";
      const newPassword =
        typeof req.body?.newPassword ===
          "string"
          ? req.body.newPassword
          : "";

      try {
        res.json(
          await options.authService
            .recoverAccount({
              loginName,
              recoveryCode,
              newPassword
            })
        );
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "AUTH_RECOVERY_FAILED"
          });
        }
      }
    }
  );

  // Assisted reset (auth/author-recovery.ts): the text for the author, then the answer with a new password.
  app.post("/api/auth/author-recovery/request", (req, res) => {
    try {
      if (!options.authService) throw new Error("AUTH_SERVICE_UNAVAILABLE");
      res.json(options.authService.requestAuthorRecovery(String(req.body?.loginName ?? "")));
    } catch (error) {
      if (!sendAuthError(res, error)) res.status(500).json({ error: "AUTH_RECOVERY_FAILED" });
    }
  });
  app.post("/api/auth/author-recovery/reset", async (req, res) => {
    try {
      if (!options.authService) throw new Error("AUTH_SERVICE_UNAVAILABLE");
      res.json(await options.authService.recoverWithAuthor({
        loginName: String(req.body?.loginName ?? ""),
        answer: String(req.body?.answer ?? ""),
        newPassword: String(req.body?.newPassword ?? "")
      }));
    } catch (error) {
      if (!sendAuthError(res, error)) res.status(500).json({ error: "AUTH_RECOVERY_FAILED" });
    }
  });

  app.post(
    "/api/auth/logout",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      options.authService
        .logoutAuthorization(
          req.get("authorization")
        );
      res.status(204).end();
    }
  );

  if (options.supportService) {
    app.use(
      "/api/support",
      (req, res, next) => {
        try {
          res.locals.lexSupport =
            options.supportService!
              .authenticateAuthorization(
                req.get(
                  "x-lex-service-authorization"
                )
              );
          next();
        } catch (error) {
          if (
            !sendSupportError(
              res,
              error
            )
          ) {
            res.status(401).json({
              error:
                "SUPPORT_SESSION_REQUIRED"
            });
          }
        }
      }
    );

    app.get(
      "/api/support/me",
      (_req, res) => {
        res.json({
          session:
            responseSupportContext(res)
        });
      }
    );

    app.get(
      "/api/support/diagnostics",
      (_req, res) => {
        const session =
          responseSupportContext(res);
        try {
          options.supportService!
            .assertCapability(
              session,
              "DIAGNOSTICS"
            );
          options.supportService!
            .recordOperation(
              session,
              "diagnostics_read"
            );
          res.json({
            service:
              "lex-machina-runtime",
            localOnly: true,
            role: "SERVICE",
            installationId:
              session.installationId,
            expiresAt:
              session.expiresAt
          });
        } catch (error) {
          if (
            !sendSupportError(
              res,
              error
            )
          ) {
            res.status(500).json({
              error:
                "SUPPORT_DIAGNOSTICS_FAILED"
            });
          }
        }
      }
    );

    app.post(
      "/api/support/logout",
      (req, res) => {
        options.supportService!
          .deactivateAuthorization(
            req.get(
              "x-lex-service-authorization"
            )
          );
        res.status(204).end();
      }
    );
  }

  if (options.microsoft) {
    registerMicrosoftPublicRoutes(app, options.microsoft);
  }

  if (options.googleRecovery) {
    registerGooglePublicRoutes(
      app,
      options.googleRecovery,
      options.googleWorkspace
    );
  }

  if (options.authService) {
    app.use(
      "/api",
      (req, res, next) => {
        try {
          const context =
            options.authService!
              .authenticateAuthorization(
                req.get(
                  "authorization"
                )
              );
          res.locals.lexAuth =
            context;
          // One-time password from the administrator, or the publicly known first one (admin / admin): only the password change (and leaving) until it is done.
          if (
            (context.user.passwordChangeRequired === true || publicFirstPassword(context.user)) &&
            !/^\/auth\/(?:me|password|logout|lock|activity)$/u.test(req.path)
          ) {
            res.status(403).json({ error: "PASSWORD_CHANGE_REQUIRED" });
            return;
          }

          trackSessionActivity(
            options.authService!,
            req,
            res,
            context.session.sessionId
          );
          next();
        } catch (error) {
          if (
            !sendAuthError(
              res,
              error
            )
          ) {
            res.status(401).json({
              error:
                "AUTHENTICATION_REQUIRED"
            });
          }
        }
      }
    );

    app.get(
      "/api/auth/me",
      (_req, res) => {
        res.json(
          responseAuthContext(res)
        );
      }
    );

    app.get(
      "/api/guide/state",
      (_req, res) => {
        if (
          !options.guideSessionStore
        ) {
          res.status(503).json({
            error:
              "GUIDE_SESSION_STATE_UNAVAILABLE"
          });
          return;
        }
        const actor =
          responseAuthContext(res);
        res.json({
          state:
            options.guideSessionStore
              .get(
                actor.session
                  .sessionId
              )
        });
      }
    );

    app.post(
      "/api/guide/initialize",
      (req, res) => {
        if (
          !options.guideSessionStore
        ) {
          res.status(503).json({
            error:
              "GUIDE_SESSION_STATE_UNAVAILABLE"
          });
          return;
        }
        const actor =
          responseAuthContext(res);
        const audience =
          req.body?.audience ===
            "LAIK" ||
          req.body?.audience ===
            "PRAWNIK"
            ? req.body.audience
            : null;
        if (!audience) {
          res.status(400).json({
            error:
              "GUIDE_AUDIENCE_INVALID"
          });
          return;
        }
        res.json({
          state:
            options.guideSessionStore
              .initialize(
                actor.session
                  .sessionId,
                audience
              )
        });
      }
    );

    app.post(
      "/api/guide/transition",
      (req, res) => {
        if (
          !options.guideSessionStore
        ) {
          res.status(503).json({
            error:
              "GUIDE_SESSION_STATE_UNAVAILABLE"
          });
          return;
        }
        const expectedRevision =
          Number(
            req.body
              ?.expectedRevision
          );
        const transition =
          parseGuideTransition(
            req.body?.transition
          );
        if (
          !Number.isSafeInteger(
            expectedRevision
          ) ||
          expectedRevision < 1 ||
          !transition
        ) {
          res.status(400).json({
            error:
              "GUIDE_TRANSITION_REQUEST_INVALID"
          });
          return;
        }

        try {
          const actor =
            responseAuthContext(res);
          res.json({
            state:
              options.guideSessionStore
                .transition({
                  sessionId:
                    actor.session
                      .sessionId,
                  expectedRevision,
                  transition
                })
          });
        } catch (error) {
          const code =
            error instanceof Error
              ? error.message
              : "GUIDE_TRANSITION_FAILED";
          res.status(
            code ===
              "GUIDE_SESSION_STATE_CONFLICT" ||
            code ===
              "GUIDE_IRREVERSIBLE_ACTION_PENDING"
              ? 409
              : code.includes(
                    "INVALID"
                  ) ||
                  code.includes(
                    "TRANSITION"
                  ) ||
                  code.includes(
                    "MISMATCH"
                  ) ||
                  code.includes(
                    "CONFIRMATION_REQUIRED"
                  )
                ? 422
                : code ===
                    "GUIDE_SESSION_STATE_NOT_FOUND"
                  ? 404
                  : 500
          ).json({
            error: code
          });
        }
      }
    );

    // User input in the window (typing, reading with scroll/mouse) counts as
    // activity; the authentication middleware above already refreshed the
    // idle deadline for this non-GET request.
    app.post(
      "/api/auth/activity",
      (_req, res) => {
        res.status(204).end();
      }
    );

    // "Zapisz formę": the user corrected how a restored name inflects.
    app.post(
      "/api/privacy/name-forms",
      async (req, res) => {
        const body = req.body as Partial<NameFormCorrection> | undefined;
        if (!options.personMorphology?.saveCorrection) {
          res.status(503).json({ error: "PERSON_MORPHOLOGY_UNAVAILABLE" });
          return;
        }
        try {
          await options.personMorphology.saveCorrection({
            canonical: String(body?.canonical ?? ""),
            gender: body?.gender === "f" ? "f" : "m1",
            case: String(body?.case ?? "") as NameFormCorrection["case"],
            text: String(body?.text ?? "")
          });
          res.status(204).end();
        } catch (error) {
          const code = error instanceof Error ? error.message : "NAME_FORM_INVALID";
          res.status(code.startsWith("NAME_FORM_") ? 400 : 500).json({ error: code.startsWith("NAME_FORM_") ? code : "NAME_FORM_SAVE_FAILED" });
        }
      }
    );

    app.post(
      "/api/auth/lock",
      (_req, res) => {
        const context =
          responseAuthContext(res);
        options.authService!
          .lockSession(
            context.session
              .sessionId
          );
        res.status(204).end();
      }
    );

    if (options.googleRecovery) {
      registerGoogleAuthenticatedRoutes(
        app,
        options.googleRecovery,
        responseAuthContext
      );
    }

    if (
      options.googleWorkspace &&
      options.caseAccessService &&
      options.secureCaseUploadStore
    ) {
      const access = options.caseAccessService;
      const store = options.secureCaseUploadStore;
      registerGoogleWorkspaceRoutes(
        app,
        options.googleWorkspace,
        responseAuthContext,
        async (context, caseId, files) => {
          access.assertAccess(context, caseId, "WRITE");
          const caseView = access.openCase(context, caseId);
          return await access.withCaseDataKey(
            context,
            caseId,
            "WRITE",
            async (caseDataKey) => {
              const stored: StoredUpload[] = [];
              for (const file of files) {
                stored.push(
                  await store.saveUpload({
                    caseId,
                    filename: file.filename,
                    mediaType: file.mediaType,
                    data: file.data,
                    caseDataKey,
                    keyVersion: caseView.keyVersion
                  })
                );
              }
              return stored;
            }
          );
        },
        sendCaseAccessError
      );
    }

    if (
      options.microsoft &&
      options.caseAccessService &&
      options.secureCaseUploadStore
    ) {
      const access = options.caseAccessService;
      const store = options.secureCaseUploadStore;
      registerMicrosoftRoutes(
        app,
        options.microsoft,
        responseAuthContext,
        async (context, caseId, files) => {
          access.assertAccess(context, caseId, "WRITE");
          const caseView = access.openCase(context, caseId);
          return await access.withCaseDataKey(
            context,
            caseId,
            "WRITE",
            async (caseDataKey) => {
              const stored: StoredUpload[] = [];
              for (const file of files) {
                stored.push(
                  await store.saveUpload({
                    caseId,
                    filename: file.filename,
                    mediaType: file.mediaType,
                    data: file.data,
                    caseDataKey,
                    keyVersion: caseView.keyVersion
                  })
                );
              }
              return stored;
            }
          );
        },
        sendCaseAccessError
      );
    }

    app.get("/api/auth/author-recovery", (_req, res) => {
      res.json(options.authService!.authorRecoveryStatus(responseAuthContext(res).user.userId));
    });
    app.put("/api/auth/author-recovery", async (req, res) => {
      try {
        res.json(await options.authService!.setAuthorRecovery(responseAuthContext(res), req.body?.enabled === true));
      } catch (error) {
        if (!sendAuthError(res, error)) res.status(500).json({ error: "AUTH_RECOVERY_FAILED" });
      }
    });
    app.post(
      "/api/auth/recovery-code",
      async (req, res) => {
        const password =
          typeof req.body?.password ===
            "string"
            ? req.body.password
            : "";
        try {
          res.status(201).json(
            await options
              .authService!
              .createRecoveryCode(
                responseAuthContext(
                  res
                ),
                { password }
              )
          );
        } catch (error) {
          if (
            !sendAuthError(
              res,
              error
            )
          ) {
            res.status(500).json({
              error:
                "RECOVERY_CODE_CREATE_FAILED"
            });
          }
        }
      }
    );

    app.post(
      "/api/auth/password",
      async (req, res) => {
        const currentPassword =
          typeof req.body
            ?.currentPassword ===
            "string"
            ? req.body
                .currentPassword
            : "";
        const newPassword =
          typeof req.body?.newPassword ===
            "string"
            ? req.body.newPassword
            : "";
        try {
          res.json(
            await options
              .authService!
              .changePassword(
                responseAuthContext(
                  res
                ),
                {
                  currentPassword,
                  newPassword
                }
              )
          );
        } catch (error) {
          if (
            !sendAuthError(
              res,
              error
            )
          ) {
            res.status(500).json({
              error:
                "PASSWORD_CHANGE_FAILED"
            });
          }
        }
      }
    );
  }

  app.get(
    "/api/admin/support/status",
    (_req, res) => {
      if (!options.supportService) {
        res.status(503).json({
          error:
            "SUPPORT_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const actor =
        responseAuthContext(res);
      if (
        actor.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "SUPPORT_ADMIN_REQUIRED"
        });
        return;
      }
      res.json(
        options.supportService
          .status()
      );
    }
  );

  app.post(
    "/api/admin/support/challenge",
    (_req, res) => {
      if (!options.supportService) {
        res.status(503).json({
          error:
            "SUPPORT_SERVICE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.status(201).json(
          options.supportService
            .issueChallenge(
              responseAuthContext(
                res
              )
            )
        );
      } catch (error) {
        if (
          !sendSupportError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "SUPPORT_CHALLENGE_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/admin/support/activate",
    (req, res) => {
      if (!options.supportService) {
        res.status(503).json({
          error:
            "SUPPORT_SERVICE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.status(201).json(
          options.supportService
            .activate(
              responseAuthContext(
                res
              ),
              req.body
            )
        );
      } catch (error) {
        if (
          !sendSupportError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "SUPPORT_ACTIVATION_FAILED"
          });
        }
      }
    }
  );

  app.get(
    "/api/admin/users",
    (_req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          users:
            options.authService
              .listUsers(
                responseAuthContext(
                  res
                )
              )
        });
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "USER_LIST_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/admin/users",
    async (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const loginName =
        typeof req.body?.loginName ===
          "string"
          ? req.body.loginName
          : "";
      const displayName =
        typeof req.body?.displayName ===
          "string"
          ? req.body.displayName
          : "";
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";
      try {
        const user =
          await options.authService
            .createUser(
              responseAuthContext(res),
              {
                loginName,
                displayName,
                password,
                ...(req.body?.accountKind === "INDIVIDUAL" ? { accountKind: "INDIVIDUAL" as const } : {})
              }
            );
        res.status(201).json({
          user
        });
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "USER_CREATE_FAILED"
          });
        }
      }
    }
  );

  app.patch(
    "/api/admin/users/:userId/status",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const userId =
        String(
          req.params.userId ?? ""
        ).trim();
      const status =
        req.body?.status ===
          "ACTIVE" ||
        req.body?.status ===
          "DISABLED"
          ? req.body.status
          : null;
      if (!status) {
        res.status(400).json({
          error:
            "INVALID_USER_REQUEST"
        });
        return;
      }
      try {
        const user =
          options.authService
            .setUserStatus(
              responseAuthContext(
                res
              ),
              userId,
              status
            );
        res.json({ user });
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "USER_STATUS_UPDATE_FAILED"
          });
        }
      }
    }
  );

  // Account kind, set by the administrator (INDIVIDUAL: chat only).
  app.patch(
    "/api/admin/users/:userId/account-kind",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({ error: "AUTH_SERVICE_UNAVAILABLE" });
        return;
      }
      const accountKind = req.body?.accountKind === "INDIVIDUAL" || req.body?.accountKind === "PROFESSIONAL" ? req.body.accountKind : null;
      if (!accountKind) {
        res.status(400).json({ error: "INVALID_USER_REQUEST" });
        return;
      }
      try {
        const user = options.authService.setAccountKind(responseAuthContext(res), String(req.params.userId ?? "").trim(), accountKind);
        res.json({ user });
      } catch (error) {
        if (!sendAuthError(res, error)) res.status(500).json({ error: "USER_UPDATE_FAILED" });
      }
    }
  );

  // Account dialog: name and contact e-mail.
  app.patch(
    "/api/admin/users/:userId/profile",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({ error: "AUTH_SERVICE_UNAVAILABLE" });
        return;
      }
      try {
        const user = options.authService.setProfile(responseAuthContext(res), String(req.params.userId ?? "").trim(), {
          ...(req.body?.displayName !== undefined ? { displayName: req.body.displayName } : {}),
          ...(req.body?.email !== undefined ? { email: req.body.email } : {})
        });
        res.json({ user });
      } catch (error) {
        if (!sendAuthError(res, error)) res.status(500).json({ error: "USER_UPDATE_FAILED" });
      }
    }
  );

  // The signed-in account's own display name.
  app.patch(
    "/api/auth/me/profile",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({ error: "AUTH_SERVICE_UNAVAILABLE" });
        return;
      }
      try {
        const user = options.authService.setOwnDisplayName(responseAuthContext(res), req.body?.displayName);
        res.json({ user });
      } catch (error) {
        if (!sendAuthError(res, error)) res.status(500).json({ error: "USER_UPDATE_FAILED" });
      }
    }
  );

  // Role (ADMIN / USER), set by another administrator; the account's sessions end.
  app.patch(
    "/api/admin/users/:userId/role",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({ error: "AUTH_SERVICE_UNAVAILABLE" });
        return;
      }
      const appRole = req.body?.appRole === "ADMIN" || req.body?.appRole === "USER" ? req.body.appRole : null;
      if (!appRole) {
        res.status(400).json({ error: "INVALID_USER_REQUEST" });
        return;
      }
      try {
        const user = options.authService.setAppRole(responseAuthContext(res), String(req.params.userId ?? "").trim(), appRole);
        res.json({ user });
      } catch (error) {
        if (!sendAuthError(res, error)) res.status(500).json({ error: "USER_UPDATE_FAILED" });
      }
    }
  );

  app.delete(
    "/api/admin/users/:userId",
    (req, res) => {
      if (!options.authService) {
        res.status(503).json({
          error:
            "AUTH_SERVICE_UNAVAILABLE"
        });
        return;
      }
      const userId =
        String(
          req.params.userId ?? ""
        ).trim();
      try {
        res.json(
          options.authService
            .deleteUser(
              responseAuthContext(
                res
              ),
              userId
            )
        );
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "USER_DELETE_FAILED"
          });
        }
      }
    }
  );

  app.get(
    "/api/shared/templates",
    async (_req, res) => {
      if (
        !options.sharedTemplateStore
      ) {
        res.status(503).json({
          error:
            "SHARED_TEMPLATE_STORE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          templates:
            await options
              .sharedTemplateStore
              .listTemplates()
        });
      } catch {
        res.status(500).json({
          error:
            "SHARED_TEMPLATE_LIST_FAILED"
        });
      }
    }
  );

  // The firm sets what a template is for and its default per document kind.
  app.put(
    "/api/shared/templates/:sharedTemplateId/role",
    express.json({ limit: "4kb" }),
    async (req, res) => {
      if (!options.sharedTemplateStore) {
        res.status(503).json({ error: "SHARED_TEMPLATE_STORE_UNAVAILABLE" });
        return;
      }
      if (responseAuthContext(res).user.appRole !== "ADMIN") {
        res.status(403).json({ error: "AUTHORIZATION_DENIED" });
        return;
      }
      const role = req.body?.role === null ? null : validTemplateRole(req.body?.role);
      if (role === null && req.body?.role !== null) {
        res.status(400).json({ error: "TEMPLATE_ROLE_INVALID" });
        return;
      }
      try {
        if (!options.sharedTemplateStore.setRole) throw new Error("TEMPLATE_ROLES_UNAVAILABLE");
        await options.sharedTemplateStore.setRole(String(req.params.sharedTemplateId ?? ""), role);
        res.json({ templates: await options.sharedTemplateStore.listTemplates() });
      } catch {
        res.status(404).json({ error: "SHARED_TEMPLATE_NOT_FOUND" });
      }
    }
  );

  const sharedTemplateBody =
    express.raw({
      type: () => true,
      limit: "64mb"
    });

  // Desktop: save a generated document in the user's Downloads folder (the WebView
  // does not perform <a download> of blob URLs). Authenticated like every /api route.
  app.post(
    "/api/downloads/save",
    sharedTemplateBody,
    async (req, res) => {
      if (!res.locals.lexAuth) {
        res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
        return;
      }
      if (
        !Buffer.isBuffer(req.body) ||
        req.body.byteLength === 0
      ) {
        res.status(400).json({ error: "DOWNLOAD_BODY_REQUIRED" });
        return;
      }
      let filename: string;
      try {
        filename = decodeURIComponent(String(req.get("X-Lex-Filename") ?? ""));
      } catch {
        res.status(400).json({ error: "DOWNLOAD_FILENAME_INVALID" });
        return;
      }
      try {
        res.json(await saveToDownloads(filename, req.body));
      } catch (error) {
        const code = error instanceof Error ? error.message : "DOWNLOAD_SAVE_FAILED";
        res.status(code === "DOWNLOAD_FILE_TYPE_NOT_ALLOWED" ? 400 : 500).json({
          error: /^DOWNLOAD_[A-Z_]+$/.test(code) ? code : "DOWNLOAD_SAVE_FAILED"
        });
      }
    }
  );

  // Desktop "Zapisz jako": the path chosen in the native dialog (X-Lex-Target-Path).
  app.post(
    "/api/downloads/save-as",
    sharedTemplateBody,
    async (req, res) => {
      if (!res.locals.lexAuth) {
        res.status(401).json({ error: "AUTHENTICATION_REQUIRED" });
        return;
      }
      if (!process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN?.trim()) {
        res.status(403).json({ error: "DOWNLOAD_SAVE_AS_DESKTOP_ONLY" });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
        res.status(400).json({ error: "DOWNLOAD_BODY_REQUIRED" });
        return;
      }
      let target: string;
      try {
        target = decodeURIComponent(String(req.get("X-Lex-Target-Path") ?? ""));
      } catch {
        res.status(400).json({ error: "DOWNLOAD_TARGET_INVALID" });
        return;
      }
      try {
        res.json(await saveToPath(target, req.body));
      } catch (error) {
        const code = error instanceof Error ? error.message : "DOWNLOAD_SAVE_FAILED";
        res.status(/^DOWNLOAD_(TARGET|FILE_TYPE)/.test(code) ? 400 : 500).json({
          error: /^DOWNLOAD_[A-Z_]+$/.test(code) ? code : "DOWNLOAD_SAVE_FAILED"
        });
      }
    }
  );

  app.post(
    "/api/shared/templates",
    sharedTemplateBody,
    async (req, res) => {
      if (
        !options.sharedTemplateStore
      ) {
        res.status(503).json({
          error:
            "SHARED_TEMPLATE_STORE_UNAVAILABLE"
        });
        return;
      }
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (
        !Buffer.isBuffer(req.body) ||
        req.body.byteLength === 0
      ) {
        res.status(400).json({
          error:
            "TEMPLATE_BODY_REQUIRED"
        });
        return;
      }

      const mediaType =
        req.get("content-type")
          ?.split(";", 1)[0]
          ?.trim()
          .toLowerCase() ||
        "application/octet-stream";
      const filename =
        decodeUploadFilename(
          req.get("x-lex-filename")
        );

      try {
        const stored =
          await options
            .sharedTemplateStore
            .saveTemplate({
              filename,
              mediaType,
              data:
                new Uint8Array(
                  req.body
                ),
              createdByUserId:
                context.user.userId
            });
        res.status(201).json(
          stored
        );
      } catch (error) {
        if (
          error instanceof Error &&
          error.message ===
            "UNSUPPORTED_TEMPLATE_MEDIA_TYPE"
        ) {
          res.status(415).json({
            error:
              "UNSUPPORTED_TEMPLATE_MEDIA_TYPE"
          });
          return;
        }
        res.status(422).json({
          error:
            "SHARED_TEMPLATE_STORE_FAILED"
        });
      }
    }
  );

  app.get(
    "/api/firm-knowledge",
    (_req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        const workspace =
          options.caseAccessService
            .getFirmKnowledgeWorkspace(
              responseAuthContext(
                res
              )
            );
        res.json({
          workspace
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "FIRM_KNOWLEDGE_STATUS_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/firm-knowledge",
    async (_req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        const workspace =
          await options
            .caseAccessService
            .createFirmKnowledgeWorkspace(
              responseAuthContext(
                res
              )
            );
        res.status(201).json({
          workspace
        });
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          ) &&
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "FIRM_KNOWLEDGE_CREATE_FAILED"
          });
        }
      }
    }
  );

  app.get(
    "/api/cases",
    (_req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        const cases =
          options.caseAccessService
            .listCases(
              responseAuthContext(res)
            );
        res.json({
          cases
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_LIST_FAILED"
          });
        }
      }
    }
  );

  app.get("/api/cases/people-filter", (_req, res) => {
    const service = options.caseAccessService;
    if (!service?.listCaseFilterPeople) {
      res.status(503).json({ error: "CASE_ACCESS_UNAVAILABLE" });
      return;
    }
    try {
      const people = service.listCaseFilterPeople(responseAuthContext(res));
      res.set("Cache-Control", "no-store");
      res.json({ people });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_LIST_FAILED" });
    }
  });

  app.get(
    "/api/cases/legacy",
    async (_req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          cases:
            await options
              .caseAccessService
              .listLegacyCases(
                responseAuthContext(
                  res
                )
              )
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "LEGACY_CASE_LIST_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/import-legacy",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        const imported =
          await options
            .caseAccessService
            .importLegacyCase(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              )
            );
        res.status(201).json(
          imported
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "LEGACY_CASE_IMPORT_FAILED"
          });
        }
      }
    }
  );

  app.get(
    "/api/cases/:caseId",
    (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          options.caseAccessService
            .openCase(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              )
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_OPEN_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases",
    async (req, res) => {
      if (!options.caseFileStore) {
        res.status(503).json({
          error:
            "CASE_STORAGE_UNAVAILABLE"
        });
        return;
      }

      const displayName =
        typeof req.body?.displayName ===
          "string"
          ? req.body.displayName
          : undefined;

      try {
        const created =
          options.caseAccessService
            ? await options
                .caseAccessService
                .createCase(
                  responseAuthContext(
                    res
                  ),
                  displayName
                )
            : await options
                .caseFileStore
                .createCase(
                  displayName
                );
        res.status(201).json(
          created
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_CREATE_FAILED"
          });
        }
      }
    }
  );

  app.patch(
    "/api/cases/:caseId",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      const displayName =
        typeof req.body
          ?.displayName ===
          "string"
          ? req.body
              .displayName
          : "";
      try {
        res.json(
          await options
            .caseAccessService
            .renameCase(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              displayName
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_RENAME_FAILED"
          });
        }
      }
    }
  );

  // Every client file of the case was added "without anonymization": its conversation, steps and
  // drafts go as written too (privacy/clear-text.ts). Unreadable state: the anonymization stays on.
  const caseWithoutAnonymization = async (context: AuthenticatedContext, caseId: string): Promise<boolean> => {
    const access = options.caseAccessService;
    const store = options.secureCaseUploadStore;
    const restore = options.documentService?.restoreDocument?.bind(options.documentService);
    if (!access || !store || !restore) return false;
    try {
      const keyVersion = access.openCase(context, caseId).keyVersion;
      const read = async (caseDataKey: Buffer): Promise<boolean> => {
        const files = (await store.listUploads({ caseId, caseDataKey, keyVersion })).filter((item) => !item.archive);
        const states = await Promise.all(
          files.map((item) =>
            restore({ caseId, documentId: `doc_${item.sha256.slice(0, 24)}`, caseDataKey, keyVersion })
              .then((document): FilePrivacyState | null => document.privacy ?? { findings: 1 })
              // Never processed: it holds no choice. Any other failure counts as a file with symbols.
              .catch((error: unknown) => ((error as { code?: string } | null)?.code === "ENOENT" ? null : { findings: 1 }))
          )
        );
        return anonymizationOff(states.filter((state) => state !== null));
      };
      return access.withCaseDataKeyForRead
        ? await access.withCaseDataKeyForRead(context, caseId, read)
        : await access.withCaseDataKey(context, caseId, "READ", read);
    } catch (error) {
      console.error("CASE_PRIVACY_STATE_FAILED", error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  // The case's name from its first question, written by the model after the first answer. Only a
  // name nobody chose is replaced: the client sends the automatic one it saw (currentName).
  app.post("/api/cases/:caseId/title", async (req, res) => {
    const service = options.caseAccessService;
    const titleThread = options.sessionExecutor?.titleThread?.bind(options.sessionExecutor);
    if (!service || !titleThread) {
      res.status(503).json({ error: "CASE_TITLE_UNAVAILABLE" });
      return;
    }
    const { question, currentName, provider, model } = (req.body ?? {}) as Record<string, unknown>;
    if (
      typeof question !== "string" || !question.trim() || typeof currentName !== "string" ||
      typeof provider !== "string" || !isProviderId(provider) || typeof model !== "string" || !model.trim()
    ) {
      res.status(400).json({ error: "CASE_TITLE_INVALID" });
      return;
    }
    try {
      const actor = responseAuthContext(res);
      const caseId = String(req.params.caseId ?? "");
      const unchanged = () => {
        const current = service.openCase(actor, caseId);
        return current.role === "OWNER" && (current.displayName ?? "") === currentName;
      };
      const title = unchanged() ? await titleThread({ provider, model, question, ...((await caseWithoutAnonymization(actor, caseId)) ? { clearText: true } : {}) }) : null;
      res.json({ renamed: title && unchanged() ? await service.renameCase(actor, caseId, title) : null });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(502).json({ error: "CASE_TITLE_FAILED" });
    }
  });

  // Pamięć sprawy: streszczenie starszej części wątku (do poprawy) i pamięć dowodowa (podgląd).
  const withCaseMemory = async <T>(
    res: Response,
    caseId: string,
    action: "ANALYZE" | "WRITE",
    work: (key: { caseId: string; caseDataKey: Buffer; keyVersion: number }) => Promise<T>
  ): Promise<T> => {
    const actor = responseAuthContext(res);
    const caseView = options.caseAccessService!.openCase(actor, caseId);
    return await options.caseAccessService!.withCaseDataKey(actor, caseId, action, (caseDataKey) =>
      work({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
    );
  };

  // The case's findings for the case file preview (case-record-view.ts): parties, facts, events,
  // chronology, fact matrices and the court, from the case memory. Names come back only for an
  // account that may re-identify the case, by the case's shared key; otherwise the symbols stay.
  app.get("/api/cases/:caseId/record", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      const caseId = String(req.params.caseId ?? "");
      const canReidentify = options.caseAccessService.openCase(responseAuthContext(res), caseId).canReidentify === true;
      const { memory, vault } = await withCaseMemory(res, caseId, "ANALYZE", async (key) => {
        const memory = await options.caseMemoryStore!.getCaseMemory(key);
        let vault: PseudonymizationVault | null = null;
        if (canReidentify && options.documentService?.sharedKeyState) {
          try {
            const shared = await options.documentService.sharedKeyState(key);
            if (shared) vault = new PseudonymizationVault(shared.snapshot);
          } catch {
            vault = null;
          }
        }
        return { memory, vault };
      });
      const restore = (_documentId: string, text: string) => {
        if (!vault) return text;
        try {
          return vault.deanonymize(text);
        } catch {
          return text;
        }
      };
      res.json(caseRecordView(memory, restore, vault !== null));
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_RECORD_READ_FAILED" });
    }
  });

  app.get("/api/cases/:caseId/memory", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      const memory = await withCaseMemory(res, String(req.params.caseId ?? ""), "ANALYZE", (key) =>
        options.caseMemoryStore!.getCaseMemory(key)
      );
      res.json({
        summary: memory.summary ?? null,
        chronology: memory.chronology ? { text: chronologyText(memory.chronology.text), updatedAt: memory.chronology.updatedAt, source: memory.chronology.source } : null,
        overview: memory.overview ? { text: memory.overview.text, updatedAt: memory.overview.updatedAt } : null,
        work: (memory.work ?? []).map((item) => ({ ...item, line: caseWorkLine(item) })),
        evidence: memory.evidence
          ? {
              updatedAt: memory.evidence.updatedAt,
              provisions: memory.evidence.provisions.map((record) => ({
                claim: record.claim,
                status: record.status,
                sourceUrl: record.sourceAnchorUrl ?? record.sourceUrl ?? null,
                consolidatedText: record.currentEli ?? null,
                fetchedAt: record.fetchedAt,
                freshnessCheckedAt: record.freshnessCheckedAt ?? null
              })),
              sources: memory.evidence.sources,
              figures: (memory.evidence.figures ?? []).map(({ value, status, at, origin, about }) => ({ value, status, at, origin: origin ?? null, about: about ?? null })),
              openFields: memory.evidence.openFields ?? [],
              skills: memory.evidence.skills
            }
          : null
      });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_READ_FAILED" });
    }
  });

  // The court and signature of a case (courts/case-court.ts), set by the user: documents do not
  // replace it. The court must be one of the common courts of the court base.
  // The case list (Sprawy): each listed case's court signature and number of files, read with the
  // same access check as the case's own court card; a case the account cannot open gets nulls.
  app.post("/api/cases/overview", async (req, res) => {
    const ids: string[] = Array.isArray(req.body?.caseIds)
      ? [...new Set<string>(req.body.caseIds.filter((id: unknown): id is string => typeof id === "string" && /^case_[a-f0-9]{32}$/u.test(id)))].slice(0, 100)
      : [];
    const service = options.caseAccessService;
    const cases = await Promise.all(ids.map(async (caseId) => {
      const summary: {
        caseId: string;
        signature: string | null;
        court: string | null;
        files: number | null;
        team?: {
          owner: string | null;
          people: Array<{ name: string; role: string }>;
          sharedCount: number;
        };
      } = { caseId, signature: null, court: null, files: null };
      if (!service) return summary;

      // Reuse the access panel's MANAGE check before reading any participant metadata.
      try {
        const access = service.listAccess(responseAuthContext(res), caseId);
        const shared = access.filter((entry) => entry.role !== "OWNER");
        summary.team = {
          owner: access.find((entry) => entry.role === "OWNER")?.user.displayName ?? null,
          people: shared.slice(0, 2).map((entry) => ({ name: entry.user.displayName, role: entry.role })),
          sharedCount: shared.length
        };
      } catch {
        // Team details are optional and independent of permission to read the case.
      }

      if (!options.caseMemoryStore) return summary;
      try {
        const memory = await withCaseMemory(res, caseId, "ANALYZE", (key) => options.caseMemoryStore!.getCaseMemory(key));
        // Secure files must be counted with the same data key as the case file list.
        if (options.secureCaseUploadStore) {
          const context = responseAuthContext(res);
          const caseView = service.openCase(context, caseId);
          const list = (caseDataKey: Buffer) => options.secureCaseUploadStore!.listUploads({ caseId, caseDataKey, keyVersion: caseView.keyVersion });
          summary.files = (service.withCaseDataKeyForRead ? await service.withCaseDataKeyForRead(context, caseId, list) : await service.withCaseDataKey(context, caseId, "READ", list)).length;
        } else if (options.caseFileStore?.listUploads) {
          summary.files = (await options.caseFileStore.listUploads(caseId)).length;
        }
        summary.signature = memory.court?.sygnatura ?? null;
        summary.court = memory.court?.nazwa ?? null;
      } catch {
        // Inaccessible case data is represented by nulls.
      }
      return summary;
    }));
    res.set("Cache-Control", "no-store");
    res.json({ cases });
  });

  app.get("/api/cases/:caseId/court", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      const memory = await withCaseMemory(res, String(req.params.caseId ?? ""), "ANALYZE", (key) => options.caseMemoryStore!.getCaseMemory(key));
      const court = memory.court ?? null;
      res.json({ court, wokanda: court ? effectiveWokandaCourt(court.nazwa) : null });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_READ_FAILED" });
    }
  });

  app.patch("/api/cases/:caseId/court", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body.nazwa === "string" ? body.nazwa.trim() : "";
    const known = name ? courtByName(name) : null;
    const wydzial = typeof body.wydzial === "string" ? body.wydzial.trim().slice(0, 120) : "";
    const sygnatura = typeof body.sygnatura === "string" ? body.sygnatura.replace(/\s+/gu, " ").trim() : "";
    if (name && !known) {
      res.status(400).json({ error: "CASE_COURT_UNKNOWN" });
      return;
    }
    if (sygnatura && (sygnatura.length > 40 || !parseCommonSignature(sygnatura))) {
      res.status(400).json({ error: "CASE_SIGNATURE_INVALID" });
      return;
    }
    try {
      const court: CaseCourt | null = known
        ? { nazwa: known.nazwa, ...(wydzial ? { wydzial } : {}), ...(sygnatura ? { sygnatura } : {}), zrodlo: "UZYTKOWNIK", at: new Date().toISOString() }
        : null;
      await withCaseMemory(res, String(req.params.caseId ?? ""), "WRITE", (key) => options.caseMemoryStore!.saveCaseMemory({ ...key, court }));
      res.json({ court, wokanda: court ? effectiveWokandaCourt(court.nazwa) : null });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_WRITE_FAILED" });
    }
  });

  // The case's hearings on its court's wokanda, on the user's request (courts/wokanda.ts): one
  // search by the signature and the details of each hearing; never in the background.
  app.post("/api/cases/:caseId/wokanda", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      const memory = await withCaseMemory(res, String(req.params.caseId ?? ""), "ANALYZE", (key) => options.caseMemoryStore!.getCaseMemory(key));
      const court = memory.court;
      if (!court?.sygnatura) {
        res.status(409).json({ error: court ? "CASE_SIGNATURE_MISSING" : "CASE_COURT_MISSING" });
        return;
      }
      res.json(await checkWokanda(court.nazwa, court.sygnatura, options.wokandaFetch ?? defaultFetchText, () => new Date(), (name) => effectiveWokandaCourt(name)));
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "WOKANDA_CHECK_FAILED" });
    }
  });

  app.patch("/api/cases/:caseId/memory/summary", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > MAX_SUMMARY_CHARS) {
      res.status(400).json({ error: "CASE_SUMMARY_INVALID", maxChars: MAX_SUMMARY_CHARS });
      return;
    }
    try {
      const summary = await withCaseMemory(res, String(req.params.caseId ?? ""), "WRITE", async (key) => {
        const current = (await options.caseMemoryStore!.getCaseMemory(key)).summary;
        if (!current) return null;
        const next = { ...current, text, updatedAt: new Date().toISOString(), editedByUser: true as const };
        await options.caseMemoryStore!.saveCaseMemory({ ...key, summary: next });
        return next;
      });
      if (!summary) {
        res.status(404).json({ error: "CASE_SUMMARY_NOT_FOUND" });
        return;
      }
      res.json({ summary });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_WRITE_FAILED" });
    }
  });

  // The files picked for the case's chat, per user, in the encrypted case data: opening the case again or
  // restarting the application left the next message without them (user, 2026-12-28).
  app.get("/api/cases/:caseId/picked-documents", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      const memory = await withCaseMemory(res, String(req.params.caseId ?? ""), "ANALYZE", (key) => options.caseMemoryStore!.getCaseMemory(key));
      res.json({ documentIds: memory.pickedDocuments?.[responseAuthContext(res).user.userId]?.documentIds ?? [] });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_READ_FAILED" });
    }
  });

  app.patch("/api/cases/:caseId/picked-documents", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    const documentIds = validPickedIds(req.body?.documentIds);
    if (!documentIds) {
      res.status(400).json({ error: "INVALID_PICKED_DOCUMENTS" });
      return;
    }
    try {
      const { userId } = responseAuthContext(res).user;
      await withCaseMemory(res, String(req.params.caseId ?? ""), "WRITE", (key) => options.caseMemoryStore!.saveCaseMemory({ ...key, pickedDocuments: { userId, documentIds } }));
      res.json({ documentIds });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_WRITE_FAILED" });
    }
  });

  app.delete("/api/cases/:caseId/memory", async (req, res) => {
    if (!options.caseMemoryStore || !options.caseAccessService) {
      res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
      return;
    }
    try {
      await withCaseMemory(res, String(req.params.caseId ?? ""), "WRITE", (key) =>
        options.caseMemoryStore!.saveCaseMemory({ ...key, evidence: null, summary: null, chronology: null, overview: null, work: null, answerDocument: null, analysisMatrices: null })
      );
      res.json({ cleared: true });
    } catch (error) {
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "CASE_MEMORY_WRITE_FAILED" });
    }
  });

  app.get(
    "/api/cases/:caseId/schedule",
    async (req, res) => {
      if (
        !options.caseScheduleService
      ) {
        res.status(503).json({
          error:
            "CASE_SCHEDULE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          events:
            await options
              .caseScheduleService
              .listCaseSchedule(
                responseAuthContext(
                  res
                ),
                String(
                  req.params.caseId ??
                    ""
                )
              )
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_SCHEDULE_LIST_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/schedule",
    async (req, res) => {
      if (
        !options.caseScheduleService
      ) {
        res.status(503).json({
          error:
            "CASE_SCHEDULE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.status(201).json(
          await options
            .caseScheduleService
            .addCaseScheduleEvent(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                  ""
              ),
              {
                kind:
                  req.body?.kind,
                title:
                  req.body?.title,
                startsAt:
                  req.body?.startsAt,
                location:
                  req.body?.location,
                notes:
                  req.body?.notes
              }
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_SCHEDULE_CREATE_FAILED"
          });
        }
      }
    }
  );

  app.delete(
    "/api/cases/:caseId/schedule/:eventId",
    async (req, res) => {
      if (
        !options.caseScheduleService
      ) {
        res.status(503).json({
          error:
            "CASE_SCHEDULE_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          await options
            .caseScheduleService
            .deleteCaseScheduleEvent(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                  ""
              ),
              String(
                req.params.eventId ??
                  ""
              )
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_SCHEDULE_DELETE_FAILED"
          });
        }
      }
    }
  );

  const scheduleRoute =
    (
      failure: string,
      handler: (
        service: NonNullable<LexHttpAppOptions["caseScheduleService"]>,
        req: Request,
        res: Response
      ) => Promise<void>
    ) =>
    async (req: Request, res: Response) => {
      if (!options.caseScheduleService) {
        res.status(503).json({ error: "CASE_SCHEDULE_UNAVAILABLE" });
        return;
      }
      try {
        await handler(options.caseScheduleService, req, res);
      } catch (error) {
        if (!sendCaseAccessError(res, error)) {
          res.status(500).json({ error: failure });
        }
      }
    };

  // Edit in place from the calendar (an older runtime without the method answers 503).
  app.patch(
    "/api/cases/:caseId/schedule/:eventId",
    scheduleRoute("CASE_SCHEDULE_UPDATE_FAILED", async (service, req, res) => {
      if (!service.updateCaseScheduleEvent) {
        res.status(503).json({ error: "CASE_SCHEDULE_UNAVAILABLE" });
        return;
      }
      res.json(
        await service.updateCaseScheduleEvent(
          responseAuthContext(res),
          String(req.params.caseId ?? ""),
          String(req.params.eventId ?? ""),
          {
            kind: req.body?.kind,
            title: req.body?.title,
            startsAt: req.body?.startsAt,
            location: req.body?.location,
            notes: req.body?.notes
          }
        )
      );
    })
  );

  // Home screen and calendar: events of all the user's active cases.
  app.get(
    "/api/schedule/upcoming",
    scheduleRoute("CASE_SCHEDULE_LIST_FAILED", async (service, req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        events: await service.listUpcomingEvents(responseAuthContext(res), {
          ...(Number.isFinite(limit) ? { limit } : {}),
          ...(typeof req.query.from === "string" ? { from: req.query.from } : {}),
          ...(typeof req.query.until === "string" ? { until: req.query.until } : {})
        })
      });
    })
  );

  app.get(
    "/api/cases/:caseId/contacts",
    scheduleRoute("CASE_CONTACT_LIST_FAILED", async (service, req, res) => {
      res.json({
        contacts: await service.listCaseContacts(
          responseAuthContext(res),
          String(req.params.caseId ?? "")
        )
      });
    })
  );

  app.post(
    "/api/cases/:caseId/contacts",
    scheduleRoute("CASE_CONTACT_CREATE_FAILED", async (service, req, res) => {
      res.status(201).json(
        await service.addCaseContact(
          responseAuthContext(res),
          String(req.params.caseId ?? ""),
          {
            kind: req.body?.kind,
            name: req.body?.name,
            role: req.body?.role,
            phone: req.body?.phone,
            email: req.body?.email,
            address: req.body?.address,
            notes: req.body?.notes
          }
        )
      );
    })
  );

  app.delete(
    "/api/cases/:caseId/contacts/:contactId",
    scheduleRoute("CASE_CONTACT_DELETE_FAILED", async (service, req, res) => {
      res.json(
        await service.deleteCaseContact(
          responseAuthContext(res),
          String(req.params.caseId ?? ""),
          String(req.params.contactId ?? "")
        )
      );
    })
  );

  app.post(
    "/api/cases/:caseId/archive",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          await options
            .caseAccessService
            .setCaseArchived(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              true
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_ARCHIVE_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/unarchive",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          await options
            .caseAccessService
            .setCaseArchived(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              false
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_UNARCHIVE_FAILED"
          });
        }
      }
    }
  );

  app.delete(
    "/api/cases/:caseId",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";
      try {
        const deleted =
          await options
            .caseAccessService
            .deleteCase(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              password
            );
        // The case's copies of decisions go with it (the library keeps its own).
        caseLawRepository()?.removeCase(String(req.params.caseId ?? ""));
        res.json(deleted);
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          ) &&
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_DELETE_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/knowledge/search",
    async (req, res) => {
      if (
        !options.caseAccessService ||
        !options.caseKnowledgeSearch
      ) {
        res.status(503).json({
          error:
            "CASE_KNOWLEDGE_UNAVAILABLE"
        });
        return;
      }

      const caseId =
        String(
          req.params.caseId ?? ""
        ).trim();
      const query =
        typeof req.body?.query ===
          "string"
          ? req.body.query.trim()
          : "";
      const limit =
        req.body?.limit ===
          undefined
          ? 8
          : Number(
              req.body.limit
            );

      if (
        !/^case_[a-f0-9]{32}$/
          .test(caseId) ||
        query.length < 2 ||
        query.length > 500 ||
        !Number.isInteger(
          limit
        ) ||
        limit < 1 ||
        limit > 16
      ) {
        res.status(400).json({
          error:
            "INVALID_KNOWLEDGE_QUERY"
        });
        return;
      }

      try {
        const context =
          responseAuthContext(
            res
          );
        const caseView =
          options.caseAccessService
            .openCase(
              context,
              caseId
            );
        const hits =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              caseId,
              "READ",
              async (
                caseDataKey
              ) =>
                await options
                  .caseKnowledgeSearch!
                  .search({
                    caseId,
                    caseDataKey,
                    keyVersion:
                      caseView
                        .keyVersion,
                    query,
                    limit,
                    shareableOnly: !caseView.canReidentify
                  })
            );
        res.json({
          caseId,
          caseKind:
            caseView.caseKind,
          hits: hits.map(
            (hit) => ({
              documentId:
                hit.documentId,
              chunkIndex:
                hit.chunkIndex,
              pageStart:
                hit.pageStart,
              pageEnd:
                hit.pageEnd,
              score:
                hit.score,
              text:
                hit.text
            })
          )
        });
      } catch (error) {
        if (
          sendCaseAccessError(
            res,
            error
          )
        ) {
          return;
        }
        if (
          error instanceof Error &&
          [
            "INVALID_KNOWLEDGE_QUERY",
            "INVALID_KNOWLEDGE_LIMIT"
          ].includes(
            error.message
          )
        ) {
          res.status(400).json({
            error:
              error.message
          });
          return;
        }
        res.status(422).json({
          error:
            "CASE_KNOWLEDGE_SEARCH_FAILED"
        });
      }
    }
  );

  app.get(
    "/api/admin/case-access",
    (_req, res) => {
      const service = options.caseAccessService;
      if (!service?.listAccessOverview) {
        res.status(503).json({ error: "CASE_ACCESS_UNAVAILABLE" });
        return;
      }
      try {
        res.json({
          cases: service.listAccessOverview(responseAuthContext(res))
        });
      } catch (error) {
        if (!sendCaseAccessError(res, error)) {
          res.status(500).json({ error: "CASE_ACCESS_OVERVIEW_FAILED" });
        }
      }
    }
  );

  app.get(
    "/api/cases/:caseId/access-candidates",
    (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          users:
            options.caseAccessService
              .listAccessCandidates(
                responseAuthContext(
                  res
                ),
                String(
                  req.params.caseId ??
                    ""
                )
              )
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_ACCESS_CANDIDATES_FAILED"
          });
        }
      }
    }
  );

  if (options.userGroups && options.caseAccessService) {
    const groups = options.userGroups;
    const access = options.caseAccessService;
    const groupError = (res: Response, error: unknown): void => {
      if (error instanceof UserGroupError) {
        res.status(error.httpStatus).json({ error: error.code });
        return;
      }
      if (!sendCaseAccessError(res, error)) res.status(500).json({ error: "USER_GROUP_FAILED" });
    };
    const admin = (res: Response): boolean => {
      if (responseAuthContext(res).user.appRole === "ADMIN") return true;
      res.status(403).json({ error: "AUTHORIZATION_DENIED" });
      return false;
    };
    // A group ID can outlive its directory entry. Only current groups appear in the active list.
    if (access.listCaseTeamAssignments && access.setCaseTeamAssignment) {
      app.get("/api/case-team-assignments", async (_req, res) => {
        try {
          const context = responseAuthContext(res);
          const teams = (await groups.list()).map(({ groupId, name }) => ({ groupId, name }));
          const currentGroupIds = new Set(teams.map((team) => team.groupId));
          const assignments = access.listCaseTeamAssignments!(context)
            .filter(({ groupId }) => currentGroupIds.has(groupId));
          res.set("Cache-Control", "no-store");
          res.json({ teams, assignments });
        } catch (error) {
          groupError(res, error);
        }
      });

      const changeAssignment = (assigned: boolean) => async (req: Request, res: Response) => {
        try {
          const context = responseAuthContext(res);
          const caseId = String(req.params.caseId ?? "");
          const groupId = String(req.params.groupId ?? "");
          access.assertAccess(context, caseId, "MANAGE");
          if (assigned) await groups.get(groupId);
          access.setCaseTeamAssignment!(context, caseId, groupId, assigned);
          res.json({ assigned });
        } catch (error) {
          groupError(res, error);
        }
      };
      app.put("/api/cases/:caseId/team-assignments/:groupId", changeAssignment(true));
      app.delete("/api/cases/:caseId/team-assignments/:groupId", changeAssignment(false));
    }

    // Every signed-in user sees the groups (to share a case); only an administrator changes them.
    app.get("/api/user-groups", async (_req, res) => {
      try {
        responseAuthContext(res);
        res.json({ groups: await groups.list() });
      } catch (error) {
        groupError(res, error);
      }
    });
    app.post("/api/user-groups", async (req, res) => {
      if (!admin(res)) return;
      try {
        res.status(201).json(await groups.create({ name: req.body?.name, memberUserIds: req.body?.memberUserIds }));
      } catch (error) {
        groupError(res, error);
      }
    });
    app.patch("/api/user-groups/:groupId", async (req, res) => {
      if (!admin(res)) return;
      try {
        res.json(
          await groups.update(String(req.params.groupId ?? ""), {
            ...(req.body?.name !== undefined ? { name: req.body.name } : {}),
            ...(req.body?.memberUserIds !== undefined ? { memberUserIds: req.body.memberUserIds } : {})
          })
        );
      } catch (error) {
        groupError(res, error);
      }
    });
    app.delete("/api/user-groups/:groupId", async (req, res) => {
      if (!admin(res)) return;
      try {
        await groups.remove(String(req.params.groupId ?? ""));
        res.json({ deleted: true });
      } catch (error) {
        groupError(res, error);
      }
    });
    // The case shared with each member of a group (the case owner's or manager's own grant).
    app.post("/api/cases/:caseId/access/group", async (req, res) => {
      const role = typeof req.body?.role === "string" ? req.body.role : "";
      if (!["EDITOR", "ANALYST", "VIEWER"].includes(role) || typeof req.body?.canReidentify !== "boolean" || typeof req.body?.groupId !== "string") {
        res.status(400).json({ error: "INVALID_CASE_ACCESS_REQUEST" });
        return;
      }
      try {
        const context = responseAuthContext(res);
        const caseId = String(req.params.caseId ?? "");
        const group = await groups.get(req.body.groupId);
        const current = new Set(access.listAccess(context, caseId).map((entry) => entry.user.userId));
        res.json(
          await shareWithGroup({
            group,
            actorUserId: context.user.userId,
            hasAccess: (userId) => current.has(userId),
            grant: (userId) =>
              access.grantAccess(context, caseId, { userId, role: role as "EDITOR" | "ANALYST" | "VIEWER", canReidentify: req.body.canReidentify })
          })
        );
      } catch (error) {
        groupError(res, error);
      }
    });
  }

  app.get(
    "/api/cases/:caseId/access",
    (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          access:
            options.caseAccessService
              .listAccess(
                responseAuthContext(
                  res
                ),
                String(
                  req.params.caseId ??
                  ""
                )
              )
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_ACCESS_LIST_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/access",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      const role =
        typeof req.body?.role ===
          "string"
          ? req.body.role
          : "";
      if (
        ![
          "EDITOR",
          "ANALYST",
          "VIEWER"
        ].includes(role) ||
        typeof req.body
          ?.canReidentify !==
          "boolean" ||
        typeof req.body?.userId !==
          "string"
      ) {
        res.status(400).json({
          error:
            "INVALID_CASE_ACCESS_REQUEST"
        });
        return;
      }
      try {
        const granted =
          await options
            .caseAccessService
            .grantAccess(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              {
                userId:
                  req.body.userId,
                role:
                  role as Exclude<
                    CaseRole,
                    "OWNER"
                  >,
                canReidentify:
                  req.body
                    .canReidentify
              }
            );
        res.status(201).json(
          granted
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_ACCESS_GRANT_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/transfer-owner",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      const userId =
        typeof req.body?.userId ===
          "string"
          ? req.body.userId
          : "";
      const password =
        typeof req.body?.password ===
          "string"
          ? req.body.password
          : "";
      try {
        res.json(
          await options
            .caseAccessService
            .transferOwnership(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                  ""
              ),
              {
                userId,
                password
              }
            )
        );
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          ) &&
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_OWNER_TRANSFER_FAILED"
          });
        }
      }
    }
  );

  app.delete(
    "/api/cases/:caseId/access/:userId",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          await options
            .caseAccessService
            .revokeAccess(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              ),
              String(
                req.params.userId ??
                ""
              )
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_ACCESS_REVOKE_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/rotate-key",
    async (req, res) => {
      if (
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "CASE_ACCESS_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json(
          await options
            .caseAccessService
            .rotateCaseKey(
              responseAuthContext(
                res
              ),
              String(
                req.params.caseId ??
                ""
              )
            )
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_KEY_ROTATE_FAILED"
          });
        }
      }
    }
  );

  const caseUploadBody = express.raw({
    type: () => true,
    limit: "512mb"
  });

  app.get(
    "/api/cases/:caseId/files",
    async (req, res) => {
      if (
        !options.caseFileStore ||
        !options.caseFileStore
          .listUploads
      ) {
        res.status(503).json({
          error:
            "CASE_STORAGE_UNAVAILABLE"
        });
        return;
      }
      const caseId =
        String(
          req.params.caseId ??
          ""
        ).trim();
      try {
        options.caseAccessService
          ?.assertAccess(
            responseAuthContext(
              res
            ),
            caseId,
            "READ"
          );
        let uploads:
          StoredUpload[];
        if (
          options
            .secureCaseUploadStore &&
          options.caseAccessService
        ) {
          const context =
            responseAuthContext(
              res
            );
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );
          // Not behind the case's operation lock: the list answers while a file is processed.
          const service = options.caseAccessService;
          const withKey = <T,>(callback: (caseDataKey: Buffer) => Promise<T>) =>
            service.withCaseDataKeyForRead
              ? service.withCaseDataKeyForRead(context, caseId, callback)
              : service.withCaseDataKey(context, caseId, "READ", callback);
          uploads =
            await withKey(
                async (
                  caseDataKey: Buffer
                ) =>
                  await options
                    .secureCaseUploadStore!
                    .listUploads({
                      caseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    })
              );
        } else {
          uploads =
            await options
              .caseFileStore
              .listUploads!(
                caseId
              );
        }
        let enrichedUploads:
          Array<
            StoredUpload & {
              processing?: {
                documentId: string;
                complete: true;
                totalPages: number;
                digitalPages: number;
                ocrPages: number;
                blankPages: number;
                chunkIndices: number[];
                // false: OCR/text only, sent in clear (no anonymization key).
                anonymized: boolean;
                // Every page in clear by the user's choice (privacy/clear-text.ts).
                clearText?: boolean;
                // On the case's shared key (one symbol per entity in the case).
                sharedKey: boolean;
                shareableMaskedText?: boolean;
                // false: not confirmed after a preview; never sent to a model outside the computer.
                reviewed?: boolean;
              };
            }
          > =
          uploads.map(
            (item) => ({
              ...item
            })
          );

        if (
          options.documentService
            ?.restoreDocument &&
          options.caseAccessService
        ) {
          const context =
            responseAuthContext(
              res
            );
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );

          const readService = options.caseAccessService;
          enrichedUploads =
            await (readService.withCaseDataKeyForRead
              ? readService.withCaseDataKeyForRead.bind(readService)
              : (ctx: AuthenticatedContext, id: string, callback: (caseDataKey: Buffer) => Promise<typeof uploads>) =>
                  readService.withCaseDataKey(ctx, id, "READ", callback))(
                context,
                caseId,
                async (
                  caseDataKey: Buffer
                ) =>
                  await Promise.all(
                    uploads.map(
                      async (
                        item
                      ) => {
                        if (
                          item.archive
                        ) {
                          return {
                            ...item
                          };
                        }

                        const documentId =
                          "doc_" +
                          item.sha256
                            .slice(
                              0,
                              24
                            );
                        try {
                          const restored =
                            await options
                              .documentService!
                              .restoreDocument!({
                                caseId,
                                documentId,
                                caseDataKey,
                                keyVersion:
                                  caseView
                                    .keyVersion
                              });
                          return {
                            ...item,
                            processing: {
                              documentId:
                                restored
                                  .documentId,
                              complete:
                                true as const,
                              totalPages:
                                restored
                                  .totalPages,
                              digitalPages:
                                restored
                                  .digitalPages,
                              ocrPages:
                                restored
                                  .ocrPages,
                              blankPages:
                                restored
                                  .blankPages,
                              chunkIndices:
                                restored
                                  .chunks
                                  .slice(0, 32)
                                  .map(
                                    (chunk) =>
                                      chunk.index
                                  ),
                              anonymized:
                                restored.privacy.findings > 0,
                              ...(restored.privacy.clearText === true ? { clearText: true } : {}),
                              sharedKey:
                                options.documentService!.usesSharedKey?.(restored.documentId) ?? false,
                              ...(restored.privacy.reviewed === true && restored.privacy.shareableMaskedText === true
                                ? { shareableMaskedText: true } : {}),
                              ...(restored.privacy.reviewed === false ? { reviewed: false } : {})
                            }
                          };
                        } catch {
                          return {
                            ...item
                          };
                        }
                      }
                    )
                  )
              );
        }

        res.json({
          caseId,
          uploads:
            enrichedUploads
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error:
              "CASE_FILE_LIST_FAILED"
          });
        }
      }
    }
  );

  // A file read before the user's decision, outside the case lock (see document-work.ts).
  async function reviewInBackground(
    context: ReturnType<typeof responseAuthContext>,
    caseId: string,
    file: { data: Uint8Array; mediaType: SupportedDocumentMediaType },
    req: Request
  ) {
    const access = options.caseAccessService!;
    const onProgress = processingProgress.reporter(caseId, progressIdFrom(req.get("x-lex-progress")));
    try {
      return await options.documentService!.review(file.data, file.mediaType, {
        caseId,
        ...(onProgress ? { onProgress } : {}),
        ...(req.body?.localAi === true ? { localAi: true } : {}),
        ...(typeof req.body?.ocrFix === "boolean" ? { ocrFix: req.body.ocrFix } : {}),
        ...(req.body?.detect === false ? { detect: false } : {}),
        ...(transcriptSpeakers(req.body?.speakers) !== undefined ? { speakers: transcriptSpeakers(req.body?.speakers)! } : {}),
        background: true,
        storeUnderLock: (save) =>
          access.withCaseDataKey(context, caseId, "WRITE", async (caseDataKey) =>
            save({ caseDataKey, keyVersion: access.openCase(context, caseId).keyVersion })
          )
      });
    } finally {
      file.data.fill(0);
    }
  }

  async function processStoredCaseFile(
    req: Request,
    res: Response,
    fileId?: string
  ): Promise<void> {
    if (keepAliveRequested(req)) keepResponseAlive(res);
    if (
      !options.documentService ||
      !options.caseAccessService ||
      !options.secureCaseUploadStore
    ) {
      res.status(503).json({
        error:
          "STORED_FILE_PROCESSING_UNAVAILABLE"
      });
      return;
    }

    const caseId =
      String(
        req.params.caseId ?? ""
      ).trim();
    const uploadId =
      String(
        req.params.uploadId ?? ""
      ).trim();
    const memberId =
      fileId?.trim();

    if (
      !/^case_[a-f0-9]{32}$/
        .test(caseId) ||
      !/^upload_[a-f0-9]{32}$/
        .test(uploadId) ||
      (
        memberId !== undefined &&
        !/^file_[a-f0-9]{32}$/
          .test(memberId)
      )
    ) {
      res.status(400).json({
        error:
          "INVALID_STORED_FILE_REQUEST"
      });
      return;
    }

    try {
      const context =
        responseAuthContext(res);
      options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
      options.caseAccessService
        .assertAccess(
          context,
          caseId,
          "WRITE"
        );
      const caseView =
        options.caseAccessService
          .openCase(
            context,
            caseId
          );
      // Background OCR: only reading the stored file and saving the read take the case lock;
      // the OCR itself runs outside it, so the user's work in the case does not wait for it.
      const background = req.body?.background === true;
      let deferred: { data: Uint8Array; mediaType: SupportedDocumentMediaType } | undefined;

      const locked =
        await options
          .caseAccessService
          .withCaseDataKey(
            context,
            caseId,
            "WRITE",
            async (caseDataKey) => {
              let data: Buffer;
              let mediaType:
                SupportedDocumentMediaType;
              let sourceFileId:
                string | undefined;

              if (memberId) {
                const restored =
                  await options
                    .secureCaseUploadStore!
                    .readExtractedPayload({
                      caseId,
                      uploadId,
                      fileId:
                        memberId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion,
                      maxBytes:
                        512 *
                        1024 *
                        1024
                    });
                if (
                  !restored
                    .manifest
                    .processable
                ) {
                  restored.data.fill(0);
                  throw new Error(
                    "STORED_FILE_NOT_PROCESSABLE"
                  );
                }
                const resolved =
                  storedDocumentMediaType(
                    restored
                      .manifest
                      .mediaType
                  );
                if (!resolved) {
                  restored.data.fill(0);
                  throw new Error(
                    "STORED_FILE_MEDIA_UNSUPPORTED"
                  );
                }
                data =
                  restored.data;
                mediaType =
                  resolved;
                sourceFileId =
                  restored
                    .manifest
                    .fileId;
              } else {
                const uploads =
                  await options
                    .secureCaseUploadStore!
                    .listUploads({
                      caseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    });
                const upload =
                  uploads.find(
                    (item) =>
                      item.uploadId ===
                        uploadId
                  );
                if (!upload) {
                  throw new Error(
                    "STORED_UPLOAD_NOT_FOUND"
                  );
                }
                if (upload.archive) {
                  throw new Error(
                    "STORED_ARCHIVE_MEMBER_REQUIRED"
                  );
                }
                const resolved =
                  storedDocumentMediaType(
                    upload.mediaType
                  );
                if (!resolved) {
                  throw new Error(
                    "STORED_FILE_MEDIA_UNSUPPORTED"
                  );
                }
                data =
                  await options
                    .secureCaseUploadStore!
                    .readUploadPayload({
                      caseId,
                      uploadId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion,
                      maxBytes:
                        512 *
                        1024 *
                        1024
                    });
                const digest =
                  createHash(
                    "sha256"
                  )
                    .update(data)
                    .digest("hex");
                if (
                  data.byteLength !==
                    upload.bytes ||
                  digest !==
                    upload.sha256
                ) {
                  data.fill(0);
                  throw new Error(
                    "STORED_UPLOAD_INTEGRITY_FAILED"
                  );
                }
                mediaType =
                  resolved;
              }

              try {
                assertStoredDocumentSignature(
                  data,
                  mediaType
                );
                if (background) {
                  deferred = { data: new Uint8Array(data), mediaType };
                  return null;
                }
                const onProgress =
                  processingProgress.reporter(
                    caseId,
                    progressIdFrom(req.get("x-lex-progress"))
                  );
                return await options
                  .documentService!
                  .review(
                    data,
                    mediaType,
                    {
                      caseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion,
                      ...(onProgress ? { onProgress } : {}),
                      ...(req.body?.localAi === true ? { localAi: true } : {}),
                      ...(typeof req.body?.ocrFix === "boolean" ? { ocrFix: req.body.ocrFix } : {}),
                      // OCR only now; personal data later (POST /api/documents/:id/detect).
                      ...(req.body?.detect === false ? { detect: false } : {}),
                      ...(transcriptSpeakers(req.body?.speakers) !== undefined ? { speakers: transcriptSpeakers(req.body?.speakers)! } : {})
                    }
                  );
              } finally {
                data.fill(0);
              }
            }
          );
      const result = locked ?? (await reviewInBackground(context, caseId, deferred!, req));

      documentCaseIds.set(
        result.documentId,
        caseId
      );
      res.status(201).json({
        ...result,
        caseId,
        uploadId,
        ...(memberId
          ? {
              fileId:
                memberId
            }
          : {})
      });
    } catch (error) {
      if (
        sendCaseAccessError(
          res,
          error
        )
      ) {
        return;
      }
      const code =
        error instanceof Error
          ? error.message
          : "";
      if (
        code ===
          "STORED_UPLOAD_NOT_FOUND" ||
        code ===
          "INVALID_FILE_ID" ||
        code ===
          "ENOENT"
      ) {
        res.status(404).json({
          error:
            "STORED_FILE_NOT_FOUND"
        });
        return;
      }
      if (
        code ===
          "STORED_FILE_MEDIA_UNSUPPORTED" ||
        code ===
          "STORED_FILE_NOT_PROCESSABLE" ||
        code ===
          "STORED_ARCHIVE_MEMBER_REQUIRED"
      ) {
        res.status(415).json({
          error: code
        });
        return;
      }
      if (
        code ===
          "STORED_DOCUMENT_SIGNATURE_MISMATCH" ||
        code ===
          "STORED_UPLOAD_INTEGRITY_FAILED" ||
        code ===
          "EXTRACTED_PAYLOAD_INTEGRITY_FAILED"
      ) {
        res.status(422).json({
          error:
            "STORED_FILE_VALIDATION_FAILED"
        });
        return;
      }
      // A coded cause (never document content) so the UI can tell an OCR
      // failure from a privacy/NER or extraction failure.
      const errorCode =
        error instanceof Error &&
        typeof (error as { code?: unknown }).code === "string"
          ? String((error as { code?: unknown }).code)
          : "";
      const errorName =
        error instanceof Error && /^[A-Za-z]{3,60}$/.test(error.name) && error.name !== "Error"
          ? error.name.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()
          : "";
      const reason =
        /^[A-Z][A-Z0-9_]{2,80}$/.test(errorCode)
          ? errorCode
          : /^[A-Z][A-Z0-9_]{2,80}(?=$|:)/.exec(code)?.[0] ??
            (errorName ? `INTERNAL_${errorName}` : undefined);
      // Code and error type only: the message may quote document content.
      console.error(
        `STORED_FILE_PROCESSING_FAILED:${reason ?? "UNKNOWN"}`
      );
      res.status(422).json({
        error:
          "STORED_FILE_PROCESSING_FAILED",
        ...(reason
          ? {
              reason
            }
          : {})
      });
    }
  }

  // The anonymized version of a case document with its key; edits change
  // both at once (add a value to the anonymization, take one out, correct
  // case forms). Local only - nothing here goes to a model.
  async function withRestoredDocument(
    req: Request,
    res: Response,
    access: "ANALYZE" | "WRITE",
    action: (args: {
      caseId: string;
      documentId: string;
      security: DocumentSecurityContext;
    }) => Promise<ReturnType<NonNullable<DocumentService["anonymizedVersion"]>>>,
    readProtectedOnly = false
  ): Promise<void> {
    const caseId = String(req.params.caseId ?? "").trim();
    const documentId = String(req.params.documentId ?? "").trim();
    const service = options.documentService;
    if (
      !service?.restoreDocument ||
      !service.anonymizedVersion ||
      !service.addProtection ||
      !service.removeProtection ||
      !service.updateKeyForms ||
      !options.caseAccessService
    ) {
      res.status(503).json({ error: "ANONYMIZED_VERSION_UNAVAILABLE" });
      return;
    }
    if (!/^case_[a-f0-9]{32}$/.test(caseId) || !/^doc_[a-f0-9]{24}$/.test(documentId)) {
      res.status(400).json({ error: "INVALID_ANONYMIZED_VERSION_REQUEST" });
      return;
    }
    try {
      const context = responseAuthContext(res);
      options.caseAccessService.assertAccess(context, caseId, access);
      if (!readProtectedOnly) options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
      const caseView = options.caseAccessService.openCase(context, caseId);
      const result = await options.caseAccessService.withCaseDataKey(
        context,
        caseId,
        readProtectedOnly ? access : "REIDENTIFY",
        async (caseDataKey) => {
          await service.restoreDocument!({ caseId, documentId, caseDataKey, keyVersion: caseView.keyVersion });
          const version = await action({
            caseId,
            documentId,
            security: { caseId, caseDataKey, keyVersion: caseView.keyVersion }
          });
          if (readProtectedOnly) return version;
          const tokens = portableDocumentTokens(caseDataKey, caseId, documentId, version.entries);
          return { ...version, portableTokenSignatures: tokens.signatures() };
        }
      );
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
    } catch (error) {
      if (sendCaseAccessError(res, error)) return;
      const code = error instanceof Error ? error.message : "";
      if (code === "ENOENT" || code.endsWith("NOT_FOUND") || code === "UNKNOWN_LOCAL_DOCUMENT") {
        res.status(404).json({ error: code === "ENOENT" ? "DOCUMENT_NOT_FOUND" : code });
        return;
      }
      if (code === "SHAREABLE_PROTECTED_TEXT_REQUIRED") {
        res.status(403).json({ error: code });
        return;
      }
      if (code.startsWith("PRIVACY_EDIT_") || code.startsWith("PRIVACY_KEY_")) {
        res.status(422).json({ error: code });
        return;
      }
      console.error(`ANONYMIZED_VERSION_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
      res.status(500).json({ error: "ANONYMIZED_VERSION_FAILED" });
    }
  }

  const EDITABLE_PII_KINDS = new Set<string>([
    "PERSON", "ADDRESS", "PESEL", "NIP", "REGON", "IBAN", "EMAIL", "PHONE", "ID_CARD",
    "PASSPORT", "BIRTH_DATE", "LAND_REGISTRY", "KRS", "VEHICLE_PLATE", "VIN", "POLICY_NUMBER", "BAR_NUMBER", "PAYMENT_CARD", "NETWORK_ID", "GEO_POSITION", "SECRET", "CUSTOM"
  ]);

  app.get("/api/cases/:caseId/documents/:documentId/anonymized", (req, res) =>
    withRestoredDocument(req, res, "ANALYZE", async ({ documentId }) =>
      options.documentService!.anonymizedVersion!(documentId)
    )
  );

  app.get("/api/cases/:caseId/documents/:documentId/protected-text", (req, res) =>
    withRestoredDocument(req, res, "ANALYZE", async ({ documentId }) => {
      if (!options.documentService!.protectedTextVersion) throw new Error("SHAREABLE_PROTECTED_TEXT_REQUIRED");
      return options.documentService!.protectedTextVersion(documentId);
    }, true)
  );

  app.post("/api/cases/:caseId/documents/:documentId/anonymized/protect", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      const text = typeof req.body?.text === "string" ? req.body.text : "";
      const kind = String(req.body?.kind ?? "");
      if (!EDITABLE_PII_KINDS.has(kind)) throw new Error("PRIVACY_EDIT_KIND_INVALID");
      return await options.documentService!
        .addProtection!(documentId, text, kind as PiiKind, security);
    })
  );

  // The user's confirmation after the preview of the anonymized version.
  app.post("/api/cases/:caseId/documents/:documentId/anonymized/approve", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      if (!options.documentService!.markReviewed) throw new Error("ANONYMIZED_VERSION_UNAVAILABLE");
      return await options.documentService!.markReviewed(documentId, security);
    })
  );

  app.post("/api/cases/:caseId/documents/:documentId/join-shared-key", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      if (!options.documentService!.joinSharedKey) throw new Error("SHARED_KEY_UNAVAILABLE");
      return await options.documentService!.joinSharedKey(documentId, security);
    })
  );

  // The user's correction of one fragment of the anonymized version (symbols must stay the key's).
  app.post("/api/cases/:caseId/documents/:documentId/anonymized/text", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      if (!options.documentService!.editProtectedText) throw new Error("ANONYMIZED_VERSION_UNAVAILABLE");
      const chunkIndex = Number(req.body?.chunkIndex);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0) throw new Error("PRIVACY_EDIT_CHUNK_NOT_FOUND");
      return await options.documentService!.editProtectedText(
        documentId,
        chunkIndex,
        typeof req.body?.text === "string" ? req.body.text : "",
        security
      );
    })
  );

  app.post("/api/cases/:caseId/documents/:documentId/anonymized/unprotect", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) =>
      await options.documentService!
        .removeProtection!(documentId, String(req.body?.token ?? ""), security)
    )
  );

  app.post("/api/cases/:caseId/documents/:documentId/anonymized/forms", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      const raw = req.body?.forms;
      if (!raw || typeof raw !== "object") throw new Error("PRIVACY_EDIT_TEXT_INVALID");
      const forms: Partial<Record<PersonCase, string>> = {};
      for (const personCase of PERSON_CASES) {
        const value = (raw as Record<string, unknown>)[personCase];
        if (typeof value === "string") forms[personCase] = value;
      }
      return await options.documentService!
        .updateKeyForms!(documentId, String(req.body?.token ?? ""), forms, security);
    })
  );

  // What a person token is: a man, a woman, several persons, a firm.
  app.post("/api/cases/:caseId/documents/:documentId/anonymized/grammar", (req, res) =>
    withRestoredDocument(req, res, "WRITE", async ({ documentId, security }) => {
      const grammar = String(req.body?.grammar ?? "");
      if (!["m", "f", "group-m", "group-f", "organization"].includes(grammar)) throw new Error("PRIVACY_EDIT_GRAMMAR_INVALID");
      if (!options.documentService!.updateKeyGrammar) throw new Error("PRIVACY_EDIT_GRAMMAR_UNAVAILABLE");
      return await options.documentService!.updateKeyGrammar(
        documentId,
        String(req.body?.token ?? ""),
        grammar as KeyGrammar,
        security
      );
    })
  );

  // A file with placeholders (e.g. an answer from an external model) with the
  // values of one case document's key put back, saved as a new case file.
  app.post(
    "/api/cases/:caseId/files/:uploadId/deanonymize",
    async (req, res) => {
      const caseId = String(req.params.caseId ?? "").trim();
      const uploadId = String(req.params.uploadId ?? "").trim();
      // One key (documentId) or several (documentIds): a letter written outside the app (e.g. in
      // Claude) can carry symbols of several case documents; each symbol is restored with the key
      // that authenticates it (user 2026-12-15).
      const documentIds = [
        ...new Set(
          (Array.isArray(req.body?.documentIds) ? req.body.documentIds : [req.body?.documentId])
            .map((value: unknown) => String(value ?? "").trim())
        )
      ] as string[];
      const service = options.documentService;
      if (!service?.restoreDocument || !service.restoreText || !service.privacyKey || !options.caseAccessService || !options.secureCaseUploadStore) {
        res.status(503).json({ error: "FILE_DEANONYMIZATION_UNAVAILABLE" });
        return;
      }
      if (
        !/^case_[a-f0-9]{32}$/.test(caseId) ||
        !/^upload_[a-f0-9]{32}$/.test(uploadId) ||
        documentIds.length === 0 ||
        documentIds.length > 200 ||
        !documentIds.every((id) => /^doc_[a-f0-9]{24}$/.test(id))
      ) {
        res.status(400).json({ error: "INVALID_FILE_DEANONYMIZATION_REQUEST" });
        return;
      }
      try {
        const context = responseAuthContext(res);
        options.caseAccessService.assertAccess(context, caseId, "WRITE");
        options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
        const caseView = options.caseAccessService.openCase(context, caseId);
        const result = await options.caseAccessService.withCaseDataKey(
          context,
          caseId,
          "WRITE",
          async (caseDataKey) => {
            const store = options.secureCaseUploadStore!;
            const keyVersion = caseView.keyVersion;
            const upload = (await store.listUploads({ caseId, caseDataKey, keyVersion })).find(
              (item) => item.uploadId === uploadId
            );
            if (!upload) throw new Error("STORED_UPLOAD_NOT_FOUND");
            const mediaType = upload.mediaType.split(";")[0]!.trim().toLowerCase();
            const keys: Parameters<typeof restoreWithPortableKeys>[0][number][] = [];
            for (const documentId of documentIds) {
              await service.restoreDocument!({ caseId, documentId, caseDataKey, keyVersion });
              keys.push({
                tokens: portableDocumentTokens(caseDataKey, caseId, documentId, service.privacyKey!(documentId, true)),
                restore: (text) => service.restoreText!(documentId, text)
              });
              // A document joined to the case key: symbols written with its key from before still restore.
              const former = await service.formerPrivacyKey?.(documentId, { caseId, caseDataKey, keyVersion });
              if (former) keys.push({ tokens: portableDocumentTokens(caseDataKey, caseId, documentId, former.entries), restore: former.restore });
            }
            const currentRestorer = () => restoreWithPortableKeys(keys);
            const data = await store.readUploadPayload({
              caseId,
              uploadId,
              caseDataKey,
              keyVersion,
              maxBytes: 64 * 1024 * 1024
            });
            let output: Uint8Array;
            let count: number;
            let unresolved: string[];
            try {
              const editable = editableMediaType(mediaType, upload.filename);
              if (editable && editable !== "text/csv" && editable !== "text/tab-separated-values") {
                const editor = new LocalOfficeEditor();
                const model = await editor.read(data, editable);
                const restored = deanonymizeModel(model, currentRestorer());
                const format =
                  editable.includes("opendocument") ? "odt" : editable.includes("wordprocessing") ? "docx" : "xlsx";
                output = await editor.write(format, restored.model);
                ({ count, unresolved } = restored);
              } else if (/^text\//.test(mediaType) || /\.(txt|md|markdown|csv|tsv)$/i.test(upload.filename)) {
                const restored = currentRestorer()(decodePlainText(data));
                output = Buffer.from(restored.text, "utf8");
                ({ count, unresolved } = restored);
              } else {
                throw new Error("FILE_DEANONYMIZATION_MEDIA_UNSUPPORTED");
              }
            } finally {
              data.fill(0);
            }
            if (count === 0 && unresolved.length === 0) throw new Error("FILE_DEANONYMIZATION_NO_PLACEHOLDERS");
            if (count === 0) {
              throw new Error(
                unresolved.some((token) => token.includes("~"))
                  ? "FILE_DEANONYMIZATION_SCOPE_MISMATCH"
                  : "FILE_DEANONYMIZATION_SCOPE_MISSING"
              );
            }
            const dot = upload.filename.lastIndexOf(".");
            const filename =
              (dot > 0 ? upload.filename.slice(0, dot) : upload.filename) +
              " (deanonimizowany)" +
              (dot > 0 ? upload.filename.slice(dot) : "");
            const outputType =
              mediaType === "text/markdown" || mediaType === "text/csv" || mediaType === "text/tab-separated-values"
                ? mediaType
                : /^text\//.test(mediaType)
                  ? "text/plain"
                  : upload.mediaType.includes("macroenabled")
                    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    : mediaType;
            const stored = await store.saveUpload({
              caseId,
              filename: outputType !== mediaType && /\.xlsm$/i.test(filename) ? filename.replace(/\.xlsm$/i, ".xlsx") : filename,
              mediaType: outputType,
              data: output,
              caseDataKey,
              keyVersion
            });
            return { upload: stored, restored: count, unresolved };
          }
        );
        res.status(201).json(result);
      } catch (error) {
        if (sendCaseAccessError(res, error)) return;
        const code = error instanceof Error ? error.message : "";
        if (code === "ENOENT" || code.endsWith("NOT_FOUND") || code === "UNKNOWN_LOCAL_DOCUMENT") {
          res.status(404).json({ error: code === "ENOENT" ? "DOCUMENT_NOT_FOUND" : code });
          return;
        }
        if (code.startsWith("FILE_DEANONYMIZATION_") || code.startsWith("OFFICE_EDIT_")) {
          res.status(422).json({ error: /^[A-Z_]+/.exec(code)![0] });
          return;
        }
        console.error(`FILE_DEANONYMIZATION_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
        res.status(500).json({ error: "FILE_DEANONYMIZATION_FAILED" });
      }
    }
  );

  // The anonymized version of an office file in its own format (user 2026-12-15: .doc, .docx,
  // Excel and LibreOffice): .docx with formatting, footnotes, comments, headers and footers kept,
  // .odt/.xlsx/.xlsm with each value replaced in every part, .doc as a .docx of the anonymized
  // text (docx-anonymize.ts). Downloaded, not stored in the case.
  app.post("/api/cases/:caseId/files/:uploadId/anonymized-docx", async (req, res) => {
    const caseId = String(req.params.caseId ?? "").trim();
    const uploadId = String(req.params.uploadId ?? "").trim();
    const documentId = String(req.body?.documentId ?? "").trim();
    const service = options.documentService;
    if (!service?.restoreDocument || !service.anonymizedDocxPlan || !service.privacyKey || !options.caseAccessService || !options.secureCaseUploadStore) {
      res.status(503).json({ error: "DOCX_ANONYMIZED_UNAVAILABLE" });
      return;
    }
    if (!/^case_[a-f0-9]{32}$/.test(caseId) || !/^upload_[a-f0-9]{32}$/.test(uploadId) || !/^doc_[a-f0-9]{24}$/.test(documentId)) {
      res.status(400).json({ error: "INVALID_DOCX_ANONYMIZED_REQUEST" });
      return;
    }
    try {
      const context = responseAuthContext(res);
      options.caseAccessService.assertAccess(context, caseId, "ANALYZE");
      options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
      const caseView = options.caseAccessService.openCase(context, caseId);
      const result = await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", async (caseDataKey) => {
        const store = options.secureCaseUploadStore!;
        const keyVersion = caseView.keyVersion;
        const upload = (await store.listUploads({ caseId, caseDataKey, keyVersion })).find((item) => item.uploadId === uploadId);
        if (!upload) throw new Error("STORED_UPLOAD_NOT_FOUND");
        const kind = officeAnonymizedKind(upload.mediaType, upload.filename);
        if (!kind) throw new Error("DOCX_ANONYMIZED_MEDIA_UNSUPPORTED");
        await service.restoreDocument!({ caseId, documentId, caseDataKey, keyVersion });
        const tokens = portableDocumentTokens(caseDataKey, caseId, documentId, service.privacyKey!(documentId, true));
        const dot = upload.filename.lastIndexOf(".");
        const stem = dot > 0 ? upload.filename.slice(0, dot) : upload.filename;
        // A .doc (Word 97-2003) cannot be rewritten safely: its anonymized text is saved as a .docx.
        const outputKind = kind === "doc" ? "docx" : kind;
        const named = (output: { data: Buffer; warnings: string[] }) => ({
          filename: `${stem} (zanonimizowany).${outputKind}`,
          mediaType: OFFICE_ANONYMIZED_TYPES[outputKind],
          data: output.data.toString("base64"),
          warnings: output.warnings
        });
        if (kind !== "docx") {
          if (!service.anonymizedOfficePlan) throw new Error("DOCX_ANONYMIZED_UNAVAILABLE");
          const plan = service.anonymizedOfficePlan(documentId);
          if (kind === "doc") {
            if (plan.expected === null) throw new Error("DOCX_ANONYMIZED_UNSUPPORTED");
            return named(await anonymizeOffice(OFFICE_ANONYMIZED_TYPES.doc, { expected: tokens.bind(plan.expected) }));
          }
          const data = await store.readUploadPayload({ caseId, uploadId, caseDataKey, keyVersion, maxBytes: 64 * 1024 * 1024 });
          try {
            return named(await anonymizeOffice(OFFICE_ANONYMIZED_TYPES[kind], {
              data: Buffer.from(data).toString("base64"),
              values: plan.values.map(([value, token]): [string, string] => [value, tokens.bind(token)])
            }));
          } finally {
            data.fill(0);
          }
        }
        const plan = service.anonymizedDocxPlan!(documentId);
        const portablePlan = {
          ...plan,
          expected: tokens.bind(plan.expected),
          replacements: plan.replacements.map(([start, end, text]): [number, number, string] => [start, end, tokens.bind(text)]),
          values: plan.values.map(([value, token]): [string, string] => [value, tokens.bind(token)])
        };
        const data = await store.readUploadPayload({ caseId, uploadId, caseDataKey, keyVersion, maxBytes: 64 * 1024 * 1024 });
        try {
          return named(await anonymizeDocx(data, portablePlan));
        } finally {
          data.fill(0);
        }
      });
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
    } catch (error) {
      if (sendCaseAccessError(res, error)) return;
      const code = error instanceof Error ? error.message : "";
      if (code === "ENOENT" || code.endsWith("NOT_FOUND") || code === "UNKNOWN_LOCAL_DOCUMENT") {
        res.status(404).json({ error: code === "ENOENT" ? "DOCUMENT_NOT_FOUND" : code });
        return;
      }
      if (code.startsWith("DOCX_ANONYMIZED_") || code.startsWith("OFFICE_ANONYMIZED_") || code.startsWith("OFFICE_DOCUMENT_")) {
        res.status(422).json({ error: /^[A-Z_]+/.exec(code)![0] });
        return;
      }
      console.error(`DOCX_ANONYMIZED_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
      res.status(500).json({ error: "DOCX_ANONYMIZED_FAILED" });
    }
  });

  // Stage and page counts of a running OCR/anonymization request.
  app.get(
    "/api/cases/:caseId/progress/:progressId",
    (req, res) => {
      const caseId = String(req.params.caseId ?? "").trim();
      const progressId = progressIdFrom(req.params.progressId);
      if (!options.caseAccessService || !/^case_[a-f0-9]{32}$/.test(caseId) || !progressId) {
        res.status(400).json({ error: "INVALID_PROGRESS_REQUEST" });
        return;
      }
      try {
        options.caseAccessService.assertAccess(responseAuthContext(res), caseId, "ANALYZE");
      } catch (error) {
        if (!sendCaseAccessError(res, error)) res.status(403).json({ error: "CASE_ACCESS_DENIED" });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.json({ progress: processingProgress.get(caseId, progressId) ?? null });
    }
  );

  // The anonymization key of one processed case document, for the user on
  // this computer only (never part of a model request).
  app.get(
    "/api/cases/:caseId/documents/:documentId/privacy-key",
    async (req, res) => {
      const caseId = String(req.params.caseId ?? "").trim();
      const documentId = String(req.params.documentId ?? "").trim();
      if (
        !options.documentService?.restoreDocument ||
        !options.documentService.privacyKey ||
        !options.caseAccessService
      ) {
        res.status(503).json({ error: "PRIVACY_KEY_UNAVAILABLE" });
        return;
      }
      if (!/^case_[a-f0-9]{32}$/.test(caseId) || !/^doc_[a-f0-9]{24}$/.test(documentId)) {
        res.status(400).json({ error: "INVALID_PRIVACY_KEY_REQUEST" });
        return;
      }
      try {
        const context = responseAuthContext(res);
        options.caseAccessService.assertAccess(context, caseId, "ANALYZE");
        options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
        const caseView = options.caseAccessService.openCase(context, caseId);
        await options.caseAccessService.withCaseDataKey(
          context,
          caseId,
          "ANALYZE",
          (caseDataKey) =>
            options.documentService!.restoreDocument!({
              caseId,
              documentId,
              caseDataKey,
              keyVersion: caseView.keyVersion
            })
        );
        res.setHeader("Cache-Control", "no-store");
        res.json({
          documentId,
          entries: options.documentService.privacyKey(documentId)
        });
      } catch (error) {
        if (sendCaseAccessError(res, error)) return;
        const code = error instanceof Error ? error.message : "";
        if (code === "ENOENT" || code.includes("NOT_FOUND") || code === "UNKNOWN_LOCAL_DOCUMENT") {
          res.status(404).json({ error: "PRIVACY_KEY_NOT_FOUND" });
          return;
        }
        console.error(`PRIVACY_KEY_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
        res.status(500).json({ error: "PRIVACY_KEY_FAILED" });
      }
    }
  );

  app.post(
    "/api/cases/:caseId/files/:uploadId/process",
    async (req, res) => {
      await processStoredCaseFile(
        req,
        res
      );
    }
  );

  app.post(
    "/api/cases/:caseId/files/:uploadId/members/:fileId/process",
    async (req, res) => {
      await processStoredCaseFile(
        req,
        res,
        String(
          req.params.fileId ?? ""
        )
      );
    }
  );

  app.get(
    "/api/cases/:caseId/templates",
    async (req, res) => {
      if (
        !options.caseAccessService ||
        !options.sharedTemplateStore
      ) {
        res.status(503).json({
          error:
            "CASE_TEMPLATE_LIBRARY_UNAVAILABLE"
        });
        return;
      }
      const caseId =
        String(
          req.params.caseId ??
          ""
        ).trim();
      try {
        options.caseAccessService
          .assertAccess(
            responseAuthContext(
              res
            ),
            caseId,
            "READ"
          );
        res.json({
          caseId,
          scope: "FIRM_SHARED",
          templates:
            await options
              .sharedTemplateStore
              .listTemplates()
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "CASE_TEMPLATE_LIST_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/files",
    caseUploadBody,
    async (req, res) => {
      if (!options.caseFileStore) {
        res.status(503).json({
          error:
            "CASE_STORAGE_UNAVAILABLE"
        });
        return;
      }
      if (
        !Buffer.isBuffer(req.body) ||
        req.body.byteLength === 0
      ) {
        res.status(400).json({
          error:
            "FILE_BODY_REQUIRED"
        });
        return;
      }

      const caseId =
        String(req.params.caseId ?? "")
          .trim();
      const mediaType =
        req.get("content-type")
          ?.split(";", 1)[0]
          ?.trim()
          .toLowerCase() ||
        "application/octet-stream";
      const filename =
        decodeUploadFilename(
          req.get("x-lex-filename")
        );

      try {
        let stored:
          StoredUpload;
        if (
          options.caseAccessService
        ) {
          const context =
            responseAuthContext(
              res
            );
          options.caseAccessService
            .assertAccess(
              context,
              caseId,
              "WRITE"
            );
          if (
            options
              .secureCaseUploadStore
          ) {
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );
          stored =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "WRITE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .secureCaseUploadStore!
                    .saveUpload({
                      caseId,
                      filename,
                      mediaType,
                      data:
                        new Uint8Array(
                          req.body
                        ),
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    })
              );
          } else {
            stored =
              await options
                .caseFileStore
                .saveUpload({
                  caseId,
                  filename,
                  mediaType,
                  data:
                    new Uint8Array(
                      req.body
                    ),
                  extractArchive: true
                });
          }
        } else {
          stored =
            await options
              .caseFileStore
              .saveUpload({
                caseId,
                filename,
                mediaType,
                data:
                  new Uint8Array(
                    req.body
                  ),
                extractArchive: true
              });
        }
        res.status(201).json(
          stored
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error:
              "CASE_FILE_STORE_FAILED"
          });
        }
      }
    }
  );

  app.get("/api/skills", (_req, res) => {
    const skills = [...options.registry.skills.values()]
      .map((skill) =>
        publicSkill({
          name: skill.name,
          frontmatter: skill.frontmatter
        })
      )
      .sort((a, b) =>
        String(a.name).localeCompare(String(b.name), "pl")
      );

    res.json({
      count: skills.length,
      skills
    });
  });

  app.get("/api/routes", (_req, res) => {
    res.json({
      jurisdiction: "PL",
      primarySkills: routing.listDrSkills()
    });
  });

  app.post("/api/routes/validate", (req, res) => {
    const primarySkill =
      typeof req.body?.primarySkill === "string"
        ? req.body.primarySkill.trim()
        : "";

    if (!primarySkill) {
      res.status(400).json({
        error: "PRIMARY_SKILL_REQUIRED"
      });
      return;
    }

    const result = routing.validate(primarySkill);
    res.status(result.valid ? 200 : 422).json(result);
  });

  app.put(
    "/api/admin/providers/:provider/credential",
    (req, res) => {
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (!options.credentialManager) {
        res.status(503).json({
          error:
            "PROVIDER_CREDENTIAL_MANAGER_UNAVAILABLE"
        });
        return;
      }
      const provider =
        String(
          req.params.provider ?? ""
        ).trim();
      if (!isProviderId(provider)) {
        res.status(404).json({
          error:
            "UNKNOWN_PROVIDER"
        });
        return;
      }
      const apiKey =
        typeof req.body?.apiKey ===
          "string"
          ? req.body.apiKey
          : "";
      try {
        options.credentialManager
          .setApiKey(
            provider,
            apiKey
          );
        res.json({
          provider,
          configured: true,
          storage:
            "PROCESS_MEMORY"
        });
      } catch {
        res.status(400).json({
          error:
            "INVALID_PROVIDER_API_KEY"
        });
      }
    }
  );

  app.delete(
    "/api/admin/providers/:provider/credential",
    (req, res) => {
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (!options.credentialManager) {
        res.status(503).json({
          error:
            "PROVIDER_CREDENTIAL_MANAGER_UNAVAILABLE"
        });
        return;
      }
      const provider =
        String(
          req.params.provider ?? ""
        ).trim();
      if (!isProviderId(provider)) {
        res.status(404).json({
          error:
            "UNKNOWN_PROVIDER"
        });
        return;
      }
      options.credentialManager
        .clearApiKey(provider);
      res.json({
        provider,
        cleared: true,
        storage:
          "PROCESS_MEMORY"
      });
    }
  );

  app.get(
    "/api/update/status",
    async (_req, res) => {
      if (!options.updateDiscovery) {
        res.status(503).json({
          error:
            "UPDATE_DISCOVERY_UNAVAILABLE"
        });
        return;
      }
      try {
        const status = await options.updateDiscovery.check();
        const lastAttempt = lastFailedApplicationUpdate();
        res.json(lastAttempt ? { ...status, lastAttempt } : status);
      } catch {
        res.status(503).json({
          error:
            "UPDATE_DISCOVERY_UNAVAILABLE"
        });
      }
    }
  );

  // DeepSeek has no subscription client: no account login, client download or account models.
  app.use(["/api/provider-accounts/deepseek", "/api/models/deepseek/account"], (_req, res) => {
    res.status(400).json({ error: "PROVIDER_ACCOUNT_UNSUPPORTED" });
  });

  app.get(
    "/api/provider-accounts",
    async (_req, res) => {
      if (!options.accountSessions) {
        res.status(503).json({
          error:
            "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE"
        });
        return;
      }
      try {
        res.json({
          providers:
            await options
              .accountSessions
              .statusAll()
        });
      } catch {
        res.status(503).json({
          error:
            "PROVIDER_ACCOUNT_STATUS_FAILED"
        });
      }
    }
  );

  app.put(
    "/api/admin/provider-accounts/anthropic/oauth-token",
    (req, res) => {
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (!options.accountSessions) {
        res.status(503).json({
          error:
            "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE"
        });
        return;
      }
      const token =
        typeof req.body?.token ===
          "string"
          ? req.body.token
          : "";
      try {
        options.accountSessions
          .setAnthropicOAuthToken(
            token
          );
        res.json({
          provider: "anthropic",
          configured: true,
          storage:
            "PROCESS_MEMORY"
        });
      } catch {
        res.status(400).json({
          error:
            "INVALID_CLAUDE_OAUTH_TOKEN"
        });
      }
    }
  );

  app.delete(
    "/api/admin/provider-accounts/anthropic/oauth-token",
    (req, res) => {
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (!options.accountSessions) {
        res.status(503).json({
          error:
            "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE"
        });
        return;
      }
      options.accountSessions
        .clearAnthropicOAuthToken();
      res.json({
        provider: "anthropic",
        cleared: true,
        storage:
          "PROCESS_MEMORY"
      });
    }
  );

  app.post(
    "/api/provider-accounts/:provider/login",
    async (req, res) => {
      const context =
        responseAuthContext(res);
      if (
        context.user.appRole !==
          "ADMIN"
      ) {
        res.status(403).json({
          error:
            "AUTHORIZATION_DENIED"
        });
        return;
      }
      if (!options.accountSessions) {
        res.status(503).json({
          error:
            "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE"
        });
        return;
      }
      const provider =
        String(
          req.params.provider ?? ""
        ).trim();
      if (!isProviderId(provider)) {
        res.status(404).json({
          error:
            "UNKNOWN_PROVIDER"
        });
        return;
      }
      try {
        res.json(
          await options
            .accountSessions
            .login(provider)
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "";
        const code =
          message.startsWith(
            "ACCOUNT_SESSION_CLI_NOT_INSTALLED:"
          )
            ? "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
            : message.startsWith(
                "ACCOUNT_SESSION_NOT_SUBSCRIPTION_AUTH:"
              )
              ? "ACCOUNT_SESSION_SUBSCRIPTION_LOGIN_REQUIRED"
              : "ACCOUNT_SESSION_LOGIN_FAILED";
        res.status(
          code ===
            "ACCOUNT_SESSION_CLI_NOT_INSTALLED"
            ? 503
            : 422
        ).json({
          error: code,
          provider
        });
      }
    }
  );

  // The Google account's client: Antigravity CLI (personal accounts) or Gemini CLI (Code Assist,
  // organisation accounts). Registered before the /:provider routes.
  app.get("/api/provider-accounts/google/client", async (_req, res) => {
    if (!options.accountSessions?.googleClient) {
      res.status(503).json({ error: "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE" });
      return;
    }
    res.json({ client: await options.accountSessions.googleClient() });
  });

  app.put("/api/provider-accounts/google/client", async (req, res) => {
    const context = responseAuthContext(res);
    if (context.user.appRole !== "ADMIN") {
      res.status(403).json({ error: "AUTHORIZATION_DENIED" });
      return;
    }
    if (!options.accountSessions?.setGoogleClient) {
      res.status(503).json({ error: "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE" });
      return;
    }
    const client = (req.body as { client?: unknown } | undefined)?.client;
    if (client !== "antigravity" && client !== "gemini-cli") {
      res.status(400).json({ error: "GOOGLE_ACCOUNT_CLIENT_INVALID" });
      return;
    }
    res.json({ client, status: await options.accountSessions.setGoogleClient(client) });
  });

  app.post(
    "/api/provider-accounts/:provider/logout",
    async (req, res) => {
      const context = responseAuthContext(res);
      if (context.user.appRole !== "ADMIN") {
        res.status(403).json({ error: "AUTHORIZATION_DENIED" });
        return;
      }
      if (!options.accountSessions) {
        res.status(503).json({ error: "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE" });
        return;
      }
      const provider = String(req.params.provider ?? "").trim();
      if (!isProviderId(provider)) {
        res.status(404).json({ error: "UNKNOWN_PROVIDER" });
        return;
      }
      try {
        res.json(await options.accountSessions.logout(provider));
      } catch {
        res.status(422).json({ error: "ACCOUNT_SESSION_LOGOUT_FAILED", provider });
      }
    }
  );

  // Downloads the pinned account client (first Gemini CLI / Grok Build
  // install takes minutes) as a background job; the UI polls its stage.
  const provisionRoute = (
    action: "start" | "progress"
  ) =>
    (req: express.Request, res: express.Response) => {
      const context = responseAuthContext(res);
      if (context.user.appRole !== "ADMIN") {
        res.status(403).json({ error: "AUTHORIZATION_DENIED" });
        return;
      }
      const sessions = options.accountSessions;
      if (!sessions?.startProvision || !sessions.provisionProgress) {
        res.status(503).json({ error: "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE" });
        return;
      }
      const provider = String(req.params.provider ?? "").trim();
      if (!isProviderId(provider)) {
        res.status(404).json({ error: "UNKNOWN_PROVIDER" });
        return;
      }
      res.json(
        action === "start"
          ? sessions.startProvision(provider)
          : sessions.provisionProgress(provider)
      );
    };
  // Removes the client Lex downloaded (not the provider login, not a system CLI).
  app.post(
    "/api/provider-accounts/:provider/uninstall",
    async (req, res) => {
      const context = responseAuthContext(res);
      if (context.user.appRole !== "ADMIN") {
        res.status(403).json({ error: "AUTHORIZATION_DENIED" });
        return;
      }
      const sessions = options.accountSessions;
      if (!sessions?.uninstall) {
        res.status(503).json({ error: "PROVIDER_ACCOUNT_SESSION_UNAVAILABLE" });
        return;
      }
      const provider = String(req.params.provider ?? "").trim();
      if (!isProviderId(provider)) {
        res.status(404).json({ error: "UNKNOWN_PROVIDER" });
        return;
      }
      try {
        res.json(await sessions.uninstall(provider));
      } catch (error) {
        const busy =
          error instanceof Error &&
          error.message.startsWith("ACCOUNT_CLIENT_UNINSTALL_BUSY:");
        res.status(busy ? 409 : 422).json({
          error: busy
            ? "ACCOUNT_CLIENT_UNINSTALL_BUSY"
            : "ACCOUNT_CLIENT_UNINSTALL_FAILED",
          provider
        });
      }
    }
  );

  app.post("/api/provider-accounts/:provider/provision", provisionRoute("start"));
  app.get("/api/provider-accounts/:provider/provision", provisionRoute("progress"));

  app.get("/api/providers", async (_req, res) => {
    if (!options.credentialResolver) {
      res.status(503).json({
        error:
          "PROVIDER_CONFIGURATION_STATUS_UNAVAILABLE"
      });
      return;
    }

    const providers =
      await providerConfigurationStatus(
        options.credentialResolver
      );

    res.json({
      providers
    });
  });

  // The account session's models: the provider's list (API key, or the Claude account's token)
  // reduced to the two newest of each main line; the seed when no list is read.
  app.get("/api/models/:provider/account", async (req, res) => {
    const provider = String(req.params.provider ?? "");
    if (!isProviderId(provider)) {
      res.status(404).json({ error: "UNKNOWN_PROVIDER" });
      return;
    }
    // The Grok account client (ACP) takes no model choice: its account runs the client's model only.
    if (provider === "xai") {
      res.json({ provider, models: [], source: "CLIENT_DEFAULT" });
      return;
    }
    // Antigravity: the account's own model list (`agy models`), its slugs as they are.
    if (provider === "google" && (await options.accountSessions?.googleClient?.()) === "antigravity") {
      const models = await options.accountSessions?.antigravityModels?.().catch(() => null);
      res.json({ provider, models: models ?? [], source: models?.length ? "PROVIDER" : "CLIENT_DEFAULT" });
      return;
    }
    let listed: ModelDescriptor[] | null = null;
    try {
      listed = await options.modelCatalog.list(provider);
    } catch {
      listed = null;
    }
    if (!listed?.length && provider === "anthropic") {
      const account = await anthropicAccountModels();
      if (account?.length) {
        options.modelCatalog.rememberWindows?.(provider, account);
        listed = account.map((model) => ({ provider, id: model.id, displayName: model.displayName, selectable: true, ...(model.createdAt ? { createdAt: model.createdAt } : {}), ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}) }));
      }
    }
    res.json({ provider, models: accountModelList(provider, listed), source: listed?.length ? "PROVIDER" : "SEED" });
  });

  app.get("/api/models/:provider", async (req, res) => {
    const provider = String(req.params.provider ?? "");
    if (!isProviderId(provider)) {
      res.status(404).json({
        error: "UNKNOWN_PROVIDER"
      });
      return;
    }

    try {
      const models = await options.modelCatalog.list(provider);
      res.json({
        provider,
        models: sanitizeModels(models)
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith(
          "PROCESS_PLEADING_"
        )
      ) {
        const code =
          error.message.split(
            ":",
            1
          )[0]!;
        res.status(
          code ===
            "PROCESS_PLEADING_CASE_REQUIRED"
            ? 422
            : 409
        ).json({
          error: code,
          ...(error.message.includes(":")
            ? {
                detail:
                  error.message.slice(
                    error.message.indexOf(
                      ":"
                    ) + 1
                  )
              }
            : {})
        });
        return;
      }

      if (error instanceof MissingProviderCredentialError) {
        res.status(503).json({
          error: "PROVIDER_NOT_CONFIGURED",
          provider
        });
        return;
      }

      res.status(502).json({
        error: "PROVIDER_MODEL_DISCOVERY_FAILED",
        provider
      });
    }
  });

  const documentBody = express.raw({
    type: [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/tiff",
      "image/heic",
      "text/plain",
      "text/markdown",
      "text/csv",
      "text/tab-separated-values",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.oasis.opendocument.text",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel.sheet.macroenabled.12",
      "message/rfc822",
      "application/rtf",
      "application/msword",
      ...Object.keys(RECORDING_MEDIA_TYPES)
    ],
    // A recording too: the body is held in memory, so the same bound as a scan (an hour of
    // audio is about 60 MB; a long video above it is refused with 413).
    limit: "512mb"
  });

  app.post(
    "/api/documents/ingest",
    documentBody,
    async (req, res) => {
      if (!options.documentService) {
        res.status(503).json({
          error: "DOCUMENT_INGESTION_UNAVAILABLE"
        });
        return;
      }

      const mediaType =
        requestDocumentMediaType(req);
      if (!mediaType) {
        res.status(415).json({
          error: "UNSUPPORTED_DOCUMENT_MEDIA_TYPE"
        });
        return;
      }

      if (
        !Buffer.isBuffer(req.body) ||
        req.body.byteLength === 0
      ) {
        res.status(400).json({
          error: "DOCUMENT_BODY_REQUIRED"
        });
        return;
      }

      try {
        const data = new Uint8Array(req.body);
        let stored:
          StoredUpload | undefined;
        let caseId:
          string | undefined;

        if (options.caseFileStore) {
          caseId =
            req.get("x-lex-case-id")
              ?.trim();
          if (!caseId) {
            res.status(400).json({
              error: "CASE_ID_REQUIRED"
            });
            return;
          }
          const filename =
            decodeUploadFilename(
              req.get(
                "x-lex-filename"
              )
            );
          if (
            options.caseAccessService
          ) {
            const context =
              responseAuthContext(
                res
              );
            options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
            options.caseAccessService
              .assertAccess(
                context,
                caseId,
                "WRITE"
              );
            if (
              options
                .secureCaseUploadStore
            ) {
            const securedCaseId =
              caseId;
            const caseView =
              options.caseAccessService
                .openCase(
                  context,
                  securedCaseId
                );
            stored =
              await options
                .caseAccessService
                .withCaseDataKey(
                  context,
                  securedCaseId,
                  "WRITE",
                  async (
                    caseDataKey
                  ) =>
                    await options
                      .secureCaseUploadStore!
                      .saveUpload({
                        caseId:
                          securedCaseId,
                        filename,
                        mediaType,
                        data,
                        caseDataKey,
                        keyVersion:
                          caseView.keyVersion
                      })
                );
            } else {
              stored =
                await options
                  .caseFileStore
                  .saveUpload({
                    caseId,
                    filename,
                    mediaType,
                    data,
                    extractArchive:
                      false
                  });
            }
          } else {
            stored =
              await options
                .caseFileStore
                .saveUpload({
                  caseId,
                  filename,
                  mediaType,
                  data,
                  extractArchive:
                    false
                });
          }
        }

        let result;
        if (
          caseId &&
          options.caseAccessService
        ) {
          const context =
            responseAuthContext(
              res
            );
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );
          result =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "WRITE",
                async (
                  caseDataKey
                ) =>
                  await ingestDocumentMedia(
                    options
                      .documentService!,
                    data,
                    mediaType,
                    {
                      caseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    }
                  )
              );
        } else {
          result =
            await ingestDocumentMedia(
              options
                .documentService,
              data,
              mediaType
            );
        }
        if (stored) {
          documentCaseIds.set(
            result.documentId,
            stored.caseId
          );
        }
        res.status(201).json({
          ...result,
          ...(stored
            ? {
                caseId: stored.caseId,
                uploadId: stored.uploadId
              }
            : {})
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error: "DOCUMENT_INGESTION_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/documents/review",
    documentBody,
    async (req, res) => {
      if (keepAliveRequested(req)) keepResponseAlive(res);
      if (!options.documentService) {
        res.status(503).json({
          error: "DOCUMENT_INGESTION_UNAVAILABLE"
        });
        return;
      }

      const mediaType =
        requestDocumentMediaType(req);
      if (!mediaType) {
        res.status(415).json({
          error: "UNSUPPORTED_DOCUMENT_MEDIA_TYPE"
        });
        return;
      }
      if (
        !Buffer.isBuffer(req.body) ||
        req.body.byteLength === 0
      ) {
        res.status(400).json({
          error: "DOCUMENT_BODY_REQUIRED"
        });
        return;
      }

      try {
        let data =
          new Uint8Array(req.body);
        // A password-protected PDF or DOCX/XLSX: opened here with the password the user typed
        // (X-Lex-Document-Password, this request only); without it the user is asked for one.
        const encrypted = options.documentDecryptor ? encryptedKind(data, mediaType) : null;
        if (encrypted && options.documentDecryptor) {
          const password = passwordFromHeader(req.get("x-lex-document-password"));
          try {
            data = await options.documentDecryptor.decrypt(data, encrypted, password ?? "") as Uint8Array<ArrayBuffer>;
          } catch (error) {
            const code = error instanceof Error ? error.message : String(error);
            if (!code.startsWith("DOCUMENT_NOT_ENCRYPTED")) {
              res.status(422).json({
                error: code.startsWith("DOCUMENT_PASSWORD_INVALID")
                  ? password ? "DOCUMENT_PASSWORD_INVALID" : "DOCUMENT_PASSWORD_REQUIRED"
                  : code.split(":", 1)[0]
              });
              return;
            }
          }
        }
        let stored:
          StoredUpload | undefined;
        let caseId:
          string | undefined;

        if (options.caseFileStore) {
          caseId =
            req.get("x-lex-case-id")
              ?.trim();
          if (!caseId) {
            res.status(400).json({
              error: "CASE_ID_REQUIRED"
            });
            return;
          }
          const filename =
            decodeUploadFilename(
              req.get(
                "x-lex-filename"
              )
            );
          if (
            options.caseAccessService
          ) {
            const context =
              responseAuthContext(
                res
              );
            options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
            options.caseAccessService
              .assertAccess(
                context,
                caseId,
                "WRITE"
              );
            if (
              options
                .secureCaseUploadStore
            ) {
            const securedCaseId =
              caseId;
            const caseView =
              options.caseAccessService
                .openCase(
                  context,
                  securedCaseId
                );
            stored =
              await options
                .caseAccessService
                .withCaseDataKey(
                  context,
                  securedCaseId,
                  "WRITE",
                  async (
                    caseDataKey
                  ) =>
                    await options
                      .secureCaseUploadStore!
                      .saveUpload({
                        caseId:
                          securedCaseId,
                        filename,
                        mediaType,
                        data,
                        caseDataKey,
                        keyVersion:
                          caseView.keyVersion
                      })
                );
            } else {
              stored =
                await options
                  .caseFileStore
                  .saveUpload({
                    caseId,
                    filename,
                    mediaType,
                    data,
                    extractArchive:
                      false
                  });
            }
          } else {
            stored =
              await options
                .caseFileStore
                .saveUpload({
                  caseId,
                  filename,
                  mediaType,
                  data,
                  extractArchive:
                    false
                });
          }
        }

        let result:
          Awaited<
            ReturnType<
              NonNullable<
                LexHttpAppOptions[
                  "documentService"
                ]
              >["review"]
            >
          >;
        const processing = documentProcessingOptions(req.get("x-lex-processing"));
        if (
          caseId &&
          options.caseAccessService &&
          processing.background
        ) {
          // Read ahead of the user's work: the OCR outside the case lock (see document-work.ts).
          const context = responseAuthContext(res);
          const access = options.caseAccessService;
          const progressId = progressIdFrom(req.get("x-lex-progress"));
          const backgroundCaseId = caseId;
          result = await options.documentService.review(data, mediaType, {
            caseId: backgroundCaseId,
            ...processing,
            ...(progressId ? { onProgress: processingProgress.reporter(backgroundCaseId, progressId)! } : {}),
            storeUnderLock: (save) =>
              access.withCaseDataKey(context, backgroundCaseId, "WRITE", async (caseDataKey) =>
                save({ caseDataKey, keyVersion: access.openCase(context, backgroundCaseId).keyVersion })
              )
          });
        } else if (
          caseId &&
          options.caseAccessService
        ) {
          const context =
            responseAuthContext(
              res
            );
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );
          result =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "WRITE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .documentService!
                    .review(
                      data,
                      mediaType,
                      {
                        caseId,
                        caseDataKey,
                        keyVersion:
                          caseView.keyVersion,
                        ...documentProcessingOptions(
                          req.get("x-lex-processing")
                        ),
                        // Stage and page while the chat's document is processed.
                        ...(progressIdFrom(req.get("x-lex-progress"))
                          ? { onProgress: processingProgress.reporter(caseId, progressIdFrom(req.get("x-lex-progress")))! }
                          : {})
                      }
                    )
              );
        } else {
          result =
            await options
              .documentService
              .review(
                data,
                mediaType,
                caseId
                  ? { caseId }
                  : undefined
              );
        }
        if (stored) {
          documentCaseIds.set(
            result.documentId,
            stored.caseId
          );
        }
        res.status(201).json({
          ...result,
          ...(stored
            ? {
                caseId: stored.caseId,
                uploadId: stored.uploadId
              }
            : {})
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error: "DOCUMENT_REVIEW_FAILED",
            description:
              safeDiagnosticText(
                error
              )
          });
        }
      }
    }
  );

  // The scan of a page next to its text in the preview: the user's own file, local only.
  app.get("/api/documents/:documentId/pages/:page/scan", async (req, res) => {
    const documentService = options.documentService;
    if (!documentService?.pageScan) {
      res.status(503).json({ error: "DOCUMENT_INGESTION_UNAVAILABLE" });
      return;
    }
    const documentId = String(req.params.documentId ?? "").trim();
    const page = Number(req.params.page);
    const requestedCaseId = typeof req.query.caseId === "string" ? req.query.caseId.trim() : "";
    if (
      !/^doc_[a-f0-9]{24}$/.test(documentId) ||
      !Number.isInteger(page) ||
      page < 1 ||
      (requestedCaseId && !/^case_[a-f0-9]{32}$/.test(requestedCaseId))
    ) {
      res.status(400).json({ error: "INVALID_DOCUMENT_PAGE_SCAN" });
      return;
    }
    try {
      let scan;
      if (options.caseAccessService) {
        const caseId = requestedCaseId || documentCaseIds.get(documentId);
        if (!caseId) throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
        const context = responseAuthContext(res);
        options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
        options.caseAccessService.assertAccess(context, caseId, "ANALYZE");
        const caseView = options.caseAccessService.openCase(context, caseId);
        scan = await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", async (caseDataKey) =>
          await documentService.pageScan!(documentId, page, { caseId, caseDataKey, keyVersion: caseView.keyVersion })
        );
      } else {
        scan = await documentService.pageScan(documentId, page);
      }
      res.setHeader("Cache-Control", "no-store");
      if (!scan) {
        res.status(404).json({ error: "DOCUMENT_PAGE_SCAN_UNAVAILABLE" });
        return;
      }
      res.json(scan);
    } catch (error) {
      if (!sendCaseAccessError(res, error)) {
        const code = error instanceof Error ? error.message : "";
        if (/^(UNKNOWN_LOCAL_DOCUMENT|INVALID_DOCUMENT_PAGE|ENOENT)$/.test(code)) {
          res.status(404).json({ error: code === "ENOENT" ? "DOCUMENT_NOT_FOUND" : code });
          return;
        }
        res.status(422).json({ error: code === "DOCUMENT_VAULT_CONTEXT_REQUIRED" ? code : "DOCUMENT_PAGE_SCAN_FAILED" });
      }
    }
  });

  // Task 06: a low-certainty page read again by the local vision model; the text is a proposal
  // the user saves through the page edit, nothing leaves the computer.
  app.post("/api/documents/:documentId/pages/:page/vision-read", async (req, res) => {
    if (keepAliveRequested(req)) keepResponseAlive(res);
    const documentService = options.documentService;
    if (!documentService?.visionReadPage) {
      res.status(503).json({ error: "VISION_MODEL_UNAVAILABLE" });
      return;
    }
    const documentId = String(req.params.documentId ?? "").trim();
    const page = Number(req.params.page);
    const requestedCaseId = typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
    if (!/^doc_[a-f0-9]{24}$/.test(documentId) || !Number.isInteger(page) || page < 1 || (requestedCaseId && !/^case_[a-f0-9]{32}$/.test(requestedCaseId))) {
      res.status(400).json({ error: "INVALID_DOCUMENT_PAGE" });
      return;
    }
    try {
      let result;
      if (options.caseAccessService) {
        const caseId = requestedCaseId || documentCaseIds.get(documentId);
        if (!caseId) throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
        const context = responseAuthContext(res);
        options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
        options.caseAccessService.assertAccess(context, caseId, "ANALYZE");
        const caseView = options.caseAccessService.openCase(context, caseId);
        result = await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", async (caseDataKey) =>
          await documentService.visionReadPage!(documentId, page, { caseId, caseDataKey, keyVersion: caseView.keyVersion })
        );
      } else {
        result = await documentService.visionReadPage(documentId, page);
      }
      res.json(result);
    } catch (error) {
      if (!sendCaseAccessError(res, error)) {
        const code = error instanceof Error ? error.message.split(":")[0]! : "";
        if (/^(UNKNOWN_LOCAL_DOCUMENT|INVALID_DOCUMENT_PAGE|DOCUMENT_PAGE_SCAN_UNAVAILABLE)$/.test(code)) {
          res.status(404).json({ error: code });
          return;
        }
        res.status(code.startsWith("VISION_MODEL_") ? 503 : 422).json({ error: code.startsWith("VISION_MODEL_") || code === "DOCUMENT_VAULT_CONTEXT_REQUIRED" ? code : "VISION_READ_FAILED" });
      }
    }
  });

  app.post(
    "/api/documents/:documentId/pages/:page/text",
    async (req, res) => {
      // Waits for the document work before it (one at a time, see document-work.ts).
      if (keepAliveRequested(req)) keepResponseAlive(res);
      const documentService = options.documentService;
      if (!documentService?.editPage) {
        res.status(503).json({ error: "DOCUMENT_INGESTION_UNAVAILABLE" });
        return;
      }
      const documentId = String(req.params.documentId ?? "").trim();
      const page = Number(req.params.page);
      const requestedCaseId = typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
      const text = req.body?.text;
      if (
        !/^doc_[a-f0-9]{24}$/.test(documentId) ||
        !Number.isInteger(page) ||
        page < 1 ||
        typeof text !== "string" ||
        (requestedCaseId && !/^case_[a-f0-9]{32}$/.test(requestedCaseId))
      ) {
        res.status(400).json({ error: "INVALID_DOCUMENT_PAGE_EDIT" });
        return;
      }
      try {
        let result;
        if (options.caseAccessService) {
          const caseId = requestedCaseId || documentCaseIds.get(documentId);
          if (!caseId) throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
          const context = responseAuthContext(res);
          options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
          const caseView = options.caseAccessService.openCase(context, caseId);
          result = await options.caseAccessService.withCaseDataKey(
            context,
            caseId,
            "WRITE",
            async (caseDataKey) =>
              await documentService.editPage!(documentId, page, text, {
                caseId,
                caseDataKey,
                keyVersion: caseView.keyVersion
              })
          );
        } else {
          result = await documentService.editPage(documentId, page, text);
        }
        res.json(result);
      } catch (error) {
        if (!sendCaseAccessError(res, error)) {
          const code = error instanceof Error ? error.message : "";
          res.status(422).json({
            error: /^(UNKNOWN_LOCAL_DOCUMENT|INVALID_DOCUMENT_PAGE|DOCUMENT_PAGE_TEXT_TOO_LONG|DOCUMENT_VAULT_CONTEXT_REQUIRED)$/.test(code)
              ? code
              : "DOCUMENT_PAGE_EDIT_FAILED"
          });
        }
      }
    }
  );

  // The user's choice after a background read: the vision model reads the doubtful OCR lines
  // again (only for a document read with line images and not corrected yet).
  app.post("/api/documents/:documentId/correct", async (req, res) => {
    if (keepAliveRequested(req)) keepResponseAlive(res);
    const documentId = String(req.params.documentId ?? "").trim();
    const caseId = typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
    const service = options.documentService;
    if (!service?.correct || !options.caseAccessService) {
      res.status(503).json({ error: "DOCUMENT_INGESTION_UNAVAILABLE" });
      return;
    }
    if (!/^doc_[a-f0-9]{24}$/.test(documentId) || !/^case_[a-f0-9]{32}$/.test(caseId)) {
      res.status(400).json({ error: "INVALID_DOCUMENT_PRIVACY_REQUEST" });
      return;
    }
    try {
      const context = responseAuthContext(res);
      options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
      const caseView = options.caseAccessService.openCase(context, caseId);
      const progressId = progressIdFrom(req.get("x-lex-progress"));
      const result = await options.caseAccessService.withCaseDataKey(context, caseId, "WRITE", async (caseDataKey) =>
        service.correct!(documentId, {
          caseId,
          caseDataKey,
          keyVersion: caseView.keyVersion,
          ...(progressId ? { onProgress: processingProgress.reporter(caseId, progressId)! } : {})
        })
      );
      res.json(result);
    } catch (error) {
      if (sendCaseAccessError(res, error)) return;
      const code = error instanceof Error ? error.message : "";
      if (code === "UNKNOWN_LOCAL_DOCUMENT") {
        res.status(404).json({ error: code });
        return;
      }
      console.error(`DOCUMENT_CORRECT_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
      res.status(500).json({ error: "DOCUMENT_CORRECT_FAILED" });
    }
  });

  // The second step after "ocr-only": personal data of a document already read (the text model,
  // with "local-ai", is started only now, after the OCR of every file).
  app.post("/api/documents/:documentId/detect", async (req, res) => {
    if (keepAliveRequested(req)) keepResponseAlive(res);
    const documentId = String(req.params.documentId ?? "").trim();
    const caseId = typeof req.body?.caseId === "string" ? req.body.caseId.trim() : "";
    const service = options.documentService;
    if (!service?.detect || !options.caseAccessService) {
      res.status(503).json({ error: "DOCUMENT_INGESTION_UNAVAILABLE" });
      return;
    }
    if (!/^doc_[a-f0-9]{24}$/.test(documentId) || !/^case_[a-f0-9]{32}$/.test(caseId)) {
      res.status(400).json({ error: "INVALID_DOCUMENT_PRIVACY_REQUEST" });
      return;
    }
    try {
      const context = responseAuthContext(res);
      options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
      const caseView = options.caseAccessService.openCase(context, caseId);
      const progressId = progressIdFrom(req.get("x-lex-progress"));
      const result = await options.caseAccessService.withCaseDataKey(context, caseId, "WRITE", async (caseDataKey) =>
        service.detect!(documentId, {
          caseId,
          caseDataKey,
          keyVersion: caseView.keyVersion,
          ...documentProcessingOptions(req.get("x-lex-processing")),
          ...(progressId ? { onProgress: processingProgress.reporter(caseId, progressId)! } : {})
        })
      );
      res.json(result);
    } catch (error) {
      if (sendCaseAccessError(res, error)) return;
      const code = error instanceof Error ? error.message : "";
      if (code === "UNKNOWN_LOCAL_DOCUMENT") {
        res.status(404).json({ error: code });
        return;
      }
      if (code.startsWith("LOCAL_PRIVACY_MODEL") || code.startsWith("PRIVACY_RECOGNIZER")) {
        res.status(503).json({ error: code.split(":", 1)[0] });
        return;
      }
      console.error(`DOCUMENT_DETECT_FAILED:${/^[A-Z][A-Z0-9_]{2,80}/.exec(code)?.[0] ?? "UNKNOWN"}`);
      res.status(500).json({ error: "DOCUMENT_DETECT_FAILED" });
    }
  });

  app.post(
    "/api/documents/:documentId/finalize",
    async (req, res) => {
      if (keepAliveRequested(req)) keepResponseAlive(res);
      if (!options.documentService) {
        res.status(503).json({
          error: "DOCUMENT_INGESTION_UNAVAILABLE"
        });
        return;
      }

      const documentId =
        String(req.params.documentId ?? "")
          .trim();
      const requestedCaseId =
        typeof req.body?.caseId ===
          "string"
          ? req.body.caseId.trim()
          : "";
      const directives =
        parsePrivacyDirectives(
          req.body?.directives
        );
      // Confirmed in the preview; a document without it never goes to a model outside the computer.
      const reviewed = req.body?.reviewed === true;
      const publicSource = req.body?.publicSource === true;
      if (
        !/^doc_[a-f0-9]{24}$/.test(
          documentId
        ) ||
        (
          requestedCaseId &&
          !/^case_[a-f0-9]{32}$/.test(
            requestedCaseId
          )
        ) ||
        directives === null
      ) {
        res.status(400).json({
          error: "INVALID_DOCUMENT_PRIVACY_REQUEST"
        });
        return;
      }

      try {
        let result;
        if (
          options.caseAccessService
        ) {
          const caseId =
            requestedCaseId ||
            documentCaseIds.get(
              documentId
            );
          if (!caseId) {
            throw new CaseAccessError(
              "CASE_ACCESS_DENIED",
              403
            );
          }
          const context =
            responseAuthContext(
              res
            );
          options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                caseId
              );
          result =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "WRITE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .documentService!
                    .finalizeReview(
                      documentId,
                      directives,
                      {
                        caseId,
                        caseDataKey,
                        keyVersion:
                          caseView.keyVersion,
                        ...(progressIdFrom(req.get("x-lex-progress"))
                          ? {
                              onProgress: processingProgress.reporter(
                                caseId,
                                progressIdFrom(req.get("x-lex-progress"))
                              )!
                            }
                          : {})
                      },
                      reviewed,
                      publicSource
                    )
              );
        } else {
          result =
            await options
              .documentService
              .finalizeReview(
                documentId,
                directives,
                undefined,
                reviewed,
                publicSource
              );
        }
        res.json(result);
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          // The coded cause only (e.g. OVERLAPPING_PRIVACY_DIRECTIVES), never document text.
          const reason = error instanceof Error ? /^[A-Z][A-Z0-9_]{2,80}(?=$|:)/.exec(error.message)?.[0] : undefined;
          res.status(422).json({
            error: "DOCUMENT_PRIVACY_FINALIZATION_FAILED",
            ...(reason ? { reason } : {})
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/authoring/aliases",
    async (req, res) => {
      if (
        !options.caseAccessService ||
        !options.documentAuthoringService
      ) {
        res.status(503).json({
          error:
            "DOCUMENT_AUTHORING_UNAVAILABLE"
        });
        return;
      }
      const caseId =
        String(
          req.params.caseId ??
            ""
        );
      const sourceDocumentIds =
        Array.isArray(
          req.body?.sourceDocumentIds
        )
          ? req.body.sourceDocumentIds
              .filter(
                (
                  value:
                    unknown
                ) =>
                  typeof value ===
                    "string"
              )
          : null;
      if (
        !sourceDocumentIds ||
        sourceDocumentIds.length <
          1 ||
        sourceDocumentIds.length >
          99
      ) {
        res.status(400).json({
          error:
            "INVALID_AUTHORING_REQUEST"
        });
        return;
      }

      try {
        const context =
          responseAuthContext(res);
        const view =
          options.caseAccessService
            .openCase(
              context,
              caseId
            );
        const aliases =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              caseId,
              "ANALYZE",
              async (
                caseDataKey
              ) =>
                await options
                  .documentAuthoringService!
                  .aliasManifest({
                    caseId,
                    sourceDocumentIds,
                    caseDataKey,
                    keyVersion:
                      view.keyVersion
                  })
            );
        res.json(aliases);
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error:
              error instanceof
                Error
                ? error.message
                : "DOCUMENT_AUTHORING_ALIAS_FAILED"
          });
        }
      }
    }
  );

  // Live drafts and stages of running executions, polled by the UI so the answer appears
  // while it is generated. Owner-bound, in memory only, short-lived.
  const executionDrafts =
    new Map<string, {
      owner: string;
      text: string;
      updatedAt: number;
      steps: ExecutionSteps;
      // The connection to the model is lost and the call waits to be repeated.
      connection?: ConnectionWait | null;
    }>();

  // The account and the case of the work, for its usage (Ustawienia > Zużycie, the case's conversation).
  const usageAccount = (res: Response): string => (options.authService ? responseAuthContext(res).user.userId : "local");
  const metered = (req: Request, res: Response, next: NextFunction): void => {
    const caseId = String(req.params.caseId ?? (req.body as { knowledge?: { caseId?: unknown } } | undefined)?.knowledge?.caseId ?? "");
    usageOwner.run(usageAccount(res), () => usageCase.run(caseId, () => next()));
  };

  // "Zatrzymaj" reaches the work of an execution id: an answer and a file made from it.
  const executionStops = new Map<string, { owner: string; controller: AbortController }>();
  const stoppable = (req: Request, res: Response, next: NextFunction): void => {
    const executionId = String(req.get("x-lex-execution-id") ?? "");
    if (!EXECUTION_ID_PATTERN.test(executionId)) {
      next();
      return;
    }
    const controller = new AbortController();
    executionStops.set(executionId, { owner: draftOwner(res), controller });
    res.on("close", () => executionStops.delete(executionId));
    const owner = draftOwner(res);
    const onConnection = (connection: ConnectionWait | null): void => {
      const entry = executionDrafts.get(executionId);
      if (entry?.owner !== owner) return;
      entry.connection = connection;
      entry.updatedAt = Date.now();
    };
    executionAbort.run(controller.signal, () => connectionListener.run(onConnection, () => next()));
  };

  app.post(
    "/api/cases/:caseId/artifacts/generate",
    metered,
    stoppable,
    async (req, res) => {
      if (keepAliveRequested(req)) keepResponseAlive(res);
      // A generated file goes into the case's work register: later turns know it exists.
      const sendJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        const generated = body as { artifact?: { artifactId?: unknown; filename?: unknown }; warnings?: unknown[] } | null;
        const artifactId = generated?.artifact?.artifactId;
        const filename = generated?.artifact?.filename;
        if (typeof artifactId === "string" && typeof filename === "string" && options.caseMemoryStore && options.caseAccessService) {
          const actor = responseAuthContext(res);
          const caseId = String(req.params.caseId);
          void (async () => {
            const caseView = options.caseAccessService!.openCase(actor, caseId);
            await options.caseAccessService!.withCaseDataKey(actor, caseId, "WRITE", async (caseDataKey) => {
              const key = { caseId, caseDataKey, keyVersion: caseView.keyVersion };
              const current = await options.caseMemoryStore!.getCaseMemory(key);
              await options.caseMemoryStore!.saveCaseMemory({
                ...key,
                work: recordCaseWork(current.work ?? [], { now: new Date().toISOString(), files: [{ artifactId, filename, draft: /PROJEKT|draft/iu.test(filename) }] })
              });
            });
          })().catch((error: unknown) => process.stderr.write(`CASE_WORK_FILE_NOT_SAVED:${error instanceof Error ? error.message : String(error)}\n`));
        }
        return sendJson(body);
      }) as typeof res.json;
      if (
        !options.caseAccessService ||
        !options.documentAuthoringService ||
        !options.documentAstGenerator ||
        !options.documentService
      ) {
        res.status(503).json({
          error:
            "DOCUMENT_GENERATION_UNAVAILABLE"
        });
        return;
      }

      const caseId =
        String(
          req.params.caseId ??
            ""
        );
      // The file of a kept answer is laid out by the application: it works with no connected model
      // (a server account before its provider's key, user 2026-12-27).
      const withoutModel = req.body?.source === "ANSWER" && !String(req.body?.model ?? "").trim();
      const sessionRequest =
        parseSessionRequest(
          withoutModel ? { ...req.body, model: "none" } : req.body
        );
      const attachments =
        parseDocumentAttachments(
          req.body?.attachments
        );
      const firmTemplates =
        parseFirmTemplates(
          req.body?.firmTemplates
        );
      // No template picked: the firm's default for the requested document
      // (its layout for the model, its styles for the file).
      const generationTemplate =
        sessionRequest && firmTemplates && firmTemplates.length === 0
          ? await firmDefaultTemplate(
              res,
              sessionRequest.query,
              ["pleading", "contract", "opinion", "letter", "report", "other"].includes(String(req.body?.documentType))
                ? (req.body.documentType as GenerationDocumentType)
                : undefined
            )
          : null;
      if (generationTemplate) firmTemplates!.push(generationTemplate.templateId);
      // Firm templates and firm files may shape the document; they are not
      // case sources, so they get no aliases.
      const firmCaseId =
        firmTemplates?.length ||
        attachments?.some((selection) => selection.caseId && selection.caseId !== caseId)
          ? options.caseAccessService
              ?.getFirmKnowledgeWorkspace(responseAuthContext(res))
              ?.caseId
          : undefined;
      const format =
        req.body?.format;
      const documentType =
        req.body?.documentType;
      const styleProfile =
        req.body?.styleProfile;
      const templateId =
        typeof req.body
          ?.templateId ===
          "string"
          ? req.body
              .templateId
              .trim()
          : generationTemplate?.templateId;
      const requestedStyleValid =
        [
          "lex-classic-clean-v1",
          "lex-light-legal-design-v1",
          "lex-classic-tnr-v1",
          "lex-office-tnr-v1"
        ].includes(
          String(
            styleProfile
          )
        );

      if (
        !sessionRequest ||
        attachments === null ||
        (
          format !== "docx" &&
          format !== "odt"
        ) ||
        ![
          "pleading",
          "contract",
          "opinion",
          "letter",
          "report",
          "other"
        ].includes(
          String(
            documentType
          )
        ) ||
        (
          !templateId &&
          !requestedStyleValid
        ) ||
        (
          templateId !==
            undefined &&
          !/^template_[a-f0-9]{32}$/
            .test(
              templateId
            )
        ) ||
        firmTemplates === null ||
        attachments.length + firmTemplates.length > MAX_DOCUMENT_ATTACHMENTS ||
        attachments.some(
          (selection) =>
            Boolean(
              selection.caseId
            ) &&
            selection.caseId !==
              caseId &&
            selection.caseId !==
              firmCaseId
        )
      ) {
        res.status(400).json({
          error:
            "INVALID_DOCUMENT_GENERATION_REQUEST"
        });
        return;
      }

      const reportStep = trackExecution(req, res);
      reportStep?.("PREPARE", "przygotowanie dokumentu");

      // A new contract, chronology or court analysis is written in its own pipeline in the chat:
      // the router's table says so without a model, so the request goes there at once and not
      // after a routing pass of the model (user report 2026-12-24: over 200 s of "Tworzenie
      // dokumentu"). In a conversation the file may render earlier work, decided below.
      const chatQuery = parseSkillSelectionEnvelope(sessionRequest.query);
      const askedDocument = latestUserTurn(chatQuery.query);
      const newDocument =
        chatQuery.automatic &&
        chatQuery.manualSkills.length === 0 &&
        attachments.length === 0 &&
        firmTemplates.length === 0 &&
        !templateId &&
        !req.body?.source &&
        !req.body?.longDocumentId &&
        !EARLIER_TEXT.test(askedDocument);
      const documentSkill = newDocument ? options.sessionExecutor?.executiveSkillFor?.(askedDocument) ?? null : null;
      // The first message of a conversation never renders a file: there is no document yet and no
      // data for one (user, 2026-12-24). Its skill works in the chat, asks for what is missing and
      // its file follows. The case's saved pleading is the exception: its text exists.
      let savedPleading = false;
      const firstMessage =
        sessionRequest.query.trimStart().startsWith(SKILL_SELECTION_ENVELOPE_PREFIX) &&
        !templateId &&
        !req.body?.source &&
        !req.body?.longDocumentId &&
        !/(?:^|\n\n)Asystent: /u.test(chatQuery.query);
      if (documentSkill && !/(?:^|\n\n)Asystent: /u.test(chatQuery.query)) {
        const workflow = createDeterministicWorkflowPlan(options.registry, documentSkill).id;
        if (CHAT_PIPELINE_WORKFLOWS.has(workflow)) {
          res.status(409).json({ error: "WORKFLOW_PIPELINE_REQUIRED", workflow });
          return;
        }
        // A pleading of a case without one started: its stages begin in the chat as well.
        if (workflow === "PROCESS_PLEADING_V1") {
          const store = options.processWorkflowStore;
          const actor = responseAuthContext(res);
          const started = store && options.caseAccessService
            ? await options.caseAccessService.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
                store.getProcessPleadingState({ caseId, caseDataKey, keyVersion: options.caseAccessService!.openCase(actor, caseId).keyVersion })
              )
            : null;
          if (!started) {
            res.status(409).json({ error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
            return;
          }
          savedPleading = true;
        }
      }
      if (firstMessage && !savedPleading) {
        res.status(409).json({ error: "DOCUMENT_CONVERSATION_REQUIRED" });
        return;
      }

      // A file of a text the case already holds (an answer, a saved pleading, a letter written in parts)
      // needs no model: the thread's own domain, not a routing pass over the whole conversation (live
      // 2026-12-25: the download of a finished pleading waited for the model and failed on its answer).
      if (sessionRequest.primarySkill === "AUTO" && (chatQuery.automatic || req.body?.source === "ANSWER") && options.caseMemoryStore && options.caseAccessService) {
        const actor = responseAuthContext(res);
        const known = await (async () => {
          const view = options.caseAccessService!.openCase(actor, caseId);
          return await options.caseAccessService!.withCaseDataKey(actor, caseId, "ANALYZE", async (caseDataKey) => {
            const key = { caseId, caseDataKey, keyVersion: view.keyVersion };
            const pleading = (documentType === "pleading" || (documentType === "other" && !documentSkill)) && !req.body?.source && options.processWorkflowStore?.getProcessPleadingDraft
              ? ((await options.processWorkflowStore.getProcessPleadingDraft(key))?.versions.length ?? 0) > 0
              : false;
            if (!pleading && req.body?.source !== "ANSWER" && !req.body?.longDocumentId) return null;
            const memory = await options.caseMemoryStore!.getCaseMemory(key);
            // A thread with no register of skills: the kept answer names the domain it was written in.
            const answerSkill = req.body?.source === "ANSWER" ? memory.answerDocument?.validationContext.primarySkill : undefined;
            const domain = [answerSkill ?? "", ...(memory.evidence?.skills ?? [])].filter((name) => isDomainSkill(name) && options.registry.skills.has(name)).at(-1);
            return domain ? { domain, pleading } : null;
          });
        })().catch(() => null);
        if (known) {
          sessionRequest.primarySkill = known.domain;
          if (known.pleading && !documentSkill) sessionRequest.query = withWorkflowSkill(sessionRequest.query, "pisma-procesowe-v3");
        }
      }

      // A document request in AUTO mode is routed like a chat turn. The
      // document pipeline (workflow, HYBRID-VAL before the file) needs its
      // domain and workflow before it starts, so it keeps the routing pass.
      if (
        !(await resolveAutoPrimarySkill(
          sessionRequest,
          res,
          attachments.length,
          {
            allowModelSelection: false,
            allowConversational: false
          }
        ))
      ) {
        return;
      }

      // The document is written by the skill the router's table names for it, also when the model's
      // routing pass named none: without one the file was written past the skill's steps.
      if (documentSkill) sessionRequest.query = withWorkflowSkill(sessionRequest.query, documentSkill);

      const route =
        routing.validate(
          sessionRequest
            .primarySkill
        );
      if (!route.valid) {
        res.status(422).json({
          error:
            "INVALID_ROUTE",
          reason:
            route.reason
        });
        return;
      }

      try {
        const context =
          responseAuthContext(
            res
          );
        const caseView =
          options
            .caseAccessService
            .openCase(
              context,
              caseId
            );

        const resolvedAttachments:
          SessionDocumentAttachment[] =
          [];
        const firmSelections = attachments.filter(
          (selection) => firmCaseId !== undefined && selection.caseId === firmCaseId && firmCaseId !== caseId
        );
        for (
          const selection
          of attachments
        ) {
          if (firmSelections.includes(selection)) continue;
          options
            .caseAccessService
            .assertAccess(
              context,
              caseId,
              "ANALYZE"
            );

          options.caseAccessService.assertAccess(context, caseId, "REIDENTIFY");

          if (
            options
              .documentService
              .restoreDocument
          ) {
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "ANALYZE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .documentService!
                    .restoreDocument!({
                      caseId,
                      documentId:
                        selection
                          .documentId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion
                    })
              );
          }

          const resolved =
            await options
              .documentService
              .resolveProtectedChunks({
                documentId:
                  selection
                    .documentId,
                chunkIndices:
                  selection
                    .chunkIndices
              }, { remote: true });
          resolvedAttachments.push({
            caseId,
            documentId:
              resolved
                .documentId,
            sourceScope:
              "MANUAL",
            ...(resolved.grammar
              ? { grammar: resolved.grammar }
              : {}),
            ...(resolved.totalPages
              ? { totalPages: resolved.totalPages }
              : {}),
            chunks:
              resolved.chunks.map(
                (chunk) => ({
                  ...chunk
                })
              )
          });
        }

        const sourceDocumentIds =
          [
            ...new Set(
              resolvedAttachments
                .map(
                  (item) =>
                    item.documentId
                )
            )
          ];

        // Documents on the case's shared key: raw tokens in the context and
        // one alias per person (D00); the instruction is pseudonymized with
        // the same key. A file without attachments ("Generuj projekt" of a stored
        // pleading) uses it too, as the case's chat does: the stored draft keeps the
        // case key's symbols, and a fresh key knew none of them (X P 19/26:
        // "Unknown pseudonymization token" after 21 minutes, no file).
        const sharedGeneration =
          (sourceDocumentIds.length > 0 || caseView.canReidentify) && options.documentService.sharedKeyState
            ? await options.caseAccessService.withCaseDataKey(
                context,
                caseId,
                "ANALYZE",
                (caseDataKey) =>
                  options.documentService!.sharedKeyState!({
                    caseId,
                    caseDataKey,
                    keyVersion: caseView.keyVersion
                  })
              )
            : null;
        if (sharedGeneration) {
          for (const attachment of resolvedAttachments) {
            if (sharedGeneration.members.has(attachment.documentId)) attachment.sharedKey = true;
          }
        }

        const aliases =
          sourceDocumentIds.length > 0
            ? await options
                .caseAccessService
                .withCaseDataKey(
                  context,
                  caseId,
                  "ANALYZE",
                  async (
                    caseDataKey
                  ) =>
                    await options
                      .documentAuthoringService!
                      .aliasManifest({
                        caseId,
                        sourceDocumentIds,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      })
                )
            : {
                schemaVersion: 1 as const,
                entries: []
              };

        // Appended after the case sources so their alias prefixes (D01…) stay the same.
        if (firmSelections.length > 0 || firmTemplates.length > 0) {
          const firmMaterial = await resolveSelectedAttachments(res, firmSelections, firmTemplates, firmCaseId);
          if (!firmMaterial) return;
          resolvedAttachments.push(...firmMaterial);
        }

        let effectiveStyleProfile =
          styleProfile as LegalStyleProfile;
        let templateProfile:
          | Awaited<
              ReturnType<
                NonNullable<
                  typeof options.templateProfileService
                >["resolve"]
              >
            >
          | undefined;

        if (templateId) {
          if (
            !options
              .templateProfileService
          ) {
            res.status(503).json({
              error:
                "TEMPLATE_PROFILE_SERVICE_UNAVAILABLE"
            });
            return;
          }
          templateProfile =
            await options
              .templateProfileService
              .resolve(
                templateId
              );
          effectiveStyleProfile =
            templateProfile
              .styleProfile;
        }
        // The firm's DOCX template frames the file: its letterhead (headers, footers with
        // their images, page setup) around the generated body (legal_document_worker).
        let letterheadTemplate: Buffer | undefined;
        const letterSender = readLetterSender(context.user.userId);
        // No template chosen for the letter: the firm file set as the letterhead in Settings.
        const letterheadId = templateId ?? (letterSender.templateId || undefined);
        if (letterheadId && format === "docx" && options.sharedTemplateStore?.readTemplate) {
          const template = await options.sharedTemplateStore.readTemplate(letterheadId).catch(() => null);
          if (!template) {
            // A letterhead file removed from the firm's templates: the sender's own letterhead.
          } else
          if (template.manifest.mediaType === DOCX_MEDIA_TYPE) letterheadTemplate = template.data;
          else template.data.fill(0);
        }
        // Settings: the account's model lays the file out in the template's styles; a local model never does.
        const composeLayout =
          letterheadTemplate && letterSender.docxComposer === "model" && !withoutModel && !sessionRequest.model.startsWith("local/")
            ? options.sessionExecutor?.docxLayoutComposer?.(sessionRequest.provider, sessionRequest.model)
            : undefined;
        // The letterhead's sender (Settings) and the case's signature (its card): always in the file
        // (user, 2026-11-20), added at rendering, never sent to a model.
        const letterLogo = readLetterLogo(context.user.userId);
        const letterSignature = readLetterSignature(context.user.userId);
        const caseSignature = options.caseMemoryStore
          ? await options.caseAccessService
              .withCaseDataKey(context, caseId, "ANALYZE", (caseDataKey) =>
                options.caseMemoryStore!.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
              )
              .then((memory) => memory.court?.sygnatura ?? "")
              .catch(() => "")
          : "";
        const letterhead = {
          ...(letterSender.name ? { sender: { name: letterSender.name, address: letterSender.address, contact: letterSender.contact } } : {}),
          ...(caseSignature ? { caseSignature } : {}),
          ...(letterLogo ? { logo: letterLogo } : {}),
          ...(letterSignature ? { signatureImage: letterSignature } : {})
        };

        // "Generuj dokument" under an answer that is itself a letter: its file from that text,
        // mechanically (answer-document.ts), with no model turn that would write it again. The
        // answer's session is the source: HYBRID-VAL and the export gate run on its trail.
        if (req.body?.source === "ANSWER") {
          if (!options.caseMemoryStore || !options.documentAuthoringService) {
            res.status(503).json({ error: "CASE_MEMORY_UNAVAILABLE" });
            return;
          }
          const stored = (
            await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", (caseDataKey) =>
              options.caseMemoryStore!.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
            )
          ).answerDocument;
          const wanted = typeof req.body?.answerSessionId === "string" ? req.body.answerSessionId : null;
          if (!stored || (wanted && stored.sessionId !== wanted)) {
            res.status(409).json({ error: "ANSWER_DOCUMENT_MISSING" });
            return;
          }
          const answerMarkup = answerDocumentMarkup(stored.text);
          if (!answerMarkup) {
            res.status(409).json({ error: "ANSWER_DOCUMENT_MISSING" });
            return;
          }
          // An analysis answer is an opinion; its draft names what stayed unverified.
          const ast = letterMarkupAst(answerMarkup.markup, {
            documentType: answerMarkup.contract ? "contract" : !answerMarkup.letter ? "opinion" : documentType === "pleading" || documentType === "contract" ? documentType : "letter",
            styleProfile: effectiveStyleProfile
          });
          const ready = await options.caseAccessService.withCaseDataKey(context, caseId, "WRITE", (caseDataKey) =>
            options.documentAuthoringService!.createReady({
              // Draft by default: only unverified references -> a file headed „PROJEKT – NIE SKŁADAĆ BEZ
              // WERYFIKACJI” naming them; acceptUnverified: false asks the user first.
              ...(req.body?.acceptUnverified === false ? {} : { acceptUnverified: true }),
              caseId,
              createdByUserId: context.user.userId,
              format,
              ast,
              caseDataKey,
              keyVersion: caseView.keyVersion,
              validationContext: stored.validationContext,
              ...(letterheadTemplate ? { template: letterheadTemplate } : {}),
                      ...(composeLayout ? { composeLayout } : {}),
              letterhead,
              ...(typeof req.body?.filename === "string" ? { filename: withFileExtension(req.body.filename, format) } : {})
            })
          );
          res.status(201).json({
            ...(generationTemplate ? { firmTemplateApplied: generationTemplate } : {}),
            ...(ready.letterhead ? { letterhead: ready.letterhead } : {}),
            sessionId: stored.sessionId,
            artifact: ready.artifact,
            format: ready.format,
            sha256: ready.sha256,
            warnings: ready.warnings,
            aliasesUsed: [],
            readyForDownload: true,
            mechanical: true,
            ...(templateProfile ? { templateProfile } : {})
          });
          return;
        }

        // A pleading (pisma-procesowe-v3) is written by the case's process pipeline
        // (checkpoints, HYBRID-VAL before the file); the file only renders the text
        // that pipeline produced. Without a started pipeline there is no such text.
        // Said with the file (warnings) instead of refusing it.
        const fileNotices: string[] = [];
        let processRenderOnly: { stage: ProcessPleadingStage } | undefined;
        let processDocumentStatus: "DRAFT" | "FINAL" | undefined;
        let pleadingSource: { version: number; text: string } | undefined;
        // A contract drafted in its pipeline (AU-HYBRID, AU-STRIP closed): the file runs no AU step.
        let contractRenderOnly = false;
        // The pleading's own file after a pipeline step ("Przygotuj plik .docx z pismem...")
        // names no pleading keyword; its document type does.
        // pisma-procesowe-v3 Test A (MOD-REDAKCJA): the user's own pleading corrected in the
        // chat. Its file renders that corrected text without the W1–W3 pipeline (the redaction
        // ran its own HYBRID-VALIDATION, G3); the user's earlier messages must still be Test A.
        const earlierUserTurns = parseSkillSelectionEnvelope(sessionRequest.query)
          .query.split(/\n\n(?=Użytkownik: |Asystent: )/u)
          .filter((part) => part.startsWith("Użytkownik: "))
          .slice(0, -1)
          .map((part) => part.replace(/^Użytkownik: /u, ""));
        const redactionFile =
          req.body?.source === "REDACTION" &&
          earlierUserTurns.length > 0 &&
          (options.sessionExecutor?.pleadingRedactionFor?.(earlierUserTurns.join("\n")) === true ||
            // "Uzupełnij braki" names no pleading: it was one by the file that came with the message.
            earlierUserTurns.some((turn) => options.sessionExecutor?.pleadingRedactionFor?.(turn, [{ chunks: [{ text: "POZEW" }] }]) === true));
        // A long letter written in parts in the chat (long-document.ts): the file renders the
        // joined parts, each checked against the plan; the export gate and HYBRID-VAL still run.
        const longDocumentId = typeof req.body?.longDocumentId === "string" ? req.body.longDocumentId : null;
        const longDocumentState =
          longDocumentId && options.caseMemoryStore
            ? (await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", (caseDataKey) =>
                options.caseMemoryStore!.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
              )).longDocument ?? null
            : null;
        // Not every part written (or the last one failed its check): a working file of the parts
        // that passed, the missing ones named; without any part there is nothing to render.
        if (longDocumentId && (!longDocumentState || longDocumentState.id !== longDocumentId || longDocumentState.parts.length === 0)) {
          res.status(409).json({ error: "LONG_DOCUMENT_INCOMPLETE" });
          return;
        }
        const longDocumentSource = longDocumentId ? longDocumentState : null;
        if (longDocumentSource && (!isComplete(longDocumentSource) || longDocumentSource.failed)) {
          const written = new Set(longDocumentSource.parts.map((part) => part.k));
          const missing = longDocumentSource.plan.czesci.map((part) => part.czesc).filter((k) => !written.has(k));
          fileNotices.push(
            `Plik roboczy (NIEZWERYFIKOWANY): długie pismo „${longDocumentSource.plan.tytul}” ma gotowe ${written.size} z ${longDocumentSource.plan.czesci.length} części` +
              (missing.length ? `; brak części: ${missing.join(", ")}` : "") +
              (longDocumentSource.failed ? `; część ${longDocumentSource.failed.k} nie przeszła kontroli` : "") +
              ". Plik zawiera tylko gotowe części; pełny plik da dokończenie pisma w czacie („Kontynuuj”)."
          );
        }
        // A file asked for in the words of a reply ("... i .docx") while the case's pleading
        // pipeline runs: the request typed "other" went past the pipeline and the model wrote the
        // whole pleading at once, with the checkpoints still open (D10, X P 19/26 test, 2026-12-15).
        // Before FINAL the reply goes to the pipeline; at FINAL the file renders its pleading.
        const casePleadingRunning =
          !redactionFile &&
          !longDocumentSource &&
          (documentType === "other" || documentType === "letter" || documentType === undefined) &&
          options.processWorkflowStore
            ? await options.caseAccessService
                .withCaseDataKey(context, caseId, "ANALYZE", (caseDataKey) =>
                  options.processWorkflowStore!.getProcessPleadingState({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
                )
                .catch(() => null)
            : null;
        // Before FINAL: the file renders the pipeline's saved draft as a working draft (a notice
        // says the stages are not finished); without a saved draft there is no text to render.
        const pleadingBeforeFinal = Boolean(casePleadingRunning && casePleadingRunning.stage !== "FINAL");
        if (
          !redactionFile &&
          !longDocumentSource &&
          (documentType === "pleading" ||
          casePleadingRunning ||
          previewSessionWorkflow(options.registry, sessionRequest).id === "PROCESS_PLEADING_V1")
        ) {
          const store = options.processWorkflowStore;
          const stored = store
            ? await options.caseAccessService.withCaseDataKey(
                context,
                caseId,
                "ANALYZE",
                async (caseDataKey) => ({
                  state: await store.getProcessPleadingState({ caseId, caseDataKey, keyVersion: caseView.keyVersion }),
                  draft: store.getProcessPleadingDraft
                    ? await store.getProcessPleadingDraft({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
                    : null
                })
              )
            : null;
          const processState = stored?.state ?? null;
          if (!processState || processState.stage === "CG_ACCEPTANCE") {
            res.status(409).json({ error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
            return;
          }
          // The file renders the stored pleading (newest version), not the chat.
          const latest = latestDraftVersion(stored?.draft);
          // Also for a file asked for as a pleading: a pipeline started and interrupted before its
          // first draft let the model write the whole pleading at once, past every checkpoint.
          if (processState.stage !== "FINAL" && !latest) {
            res.status(409).json({ error: "PROCESS_PLEADING_PIPELINE_REQUIRED" });
            return;
          }
          processRenderOnly = { stage: processState.stage };
          processDocumentStatus = processState.documentStatus;
          if (latest) pleadingSource = { version: latest.version, text: latest.text };
          if (pleadingBeforeFinal) {
            fileNotices.push(
              `Plik roboczy (NIEZWERYFIKOWANY): pismo procesowe w tej sprawie jest na etapie ${processState.stage}, przed kontrolą końcową. ` +
                `Plik zawiera zapisany projekt, wersja ${latest!.version}; wersję do złożenia da dokończenie etapów pisma w czacie.`
            );
          }
        } else {
          // A workflow with persisted checkpoints (contract, chronology, court analysis,
          // evidence, witness questioning, guide) produces its document in its own pipeline
          // in the chat, after the mode is chosen; a one-shot file has no such state, and the
          // engine refused it with HTTP 422 ("Persisted contract-analysis context is required").
          const statefulWorkflow = previewSessionWorkflow(options.registry, sessionRequest).id;
          // analizator-umow-v1: a contract drafted, corrected or supplemented in its pipeline is
          // exported once AU-HYBRID (HYBRID-VALIDATION) and AU-STRIP (markers removed) are closed.
          // Before, such a contract could never become a file.
          const contractExportReady =
            statefulWorkflow === "CONTRACT_ANALYSIS_V1" && options.contractWorkflowStore
              ? await options.caseAccessService.withCaseDataKey(context, caseId, "ANALYZE", async (caseDataKey) => {
                  const state = await options.contractWorkflowStore!.getContractAnalysisState({ caseId, caseDataKey, keyVersion: caseView.keyVersion });
                  return Boolean(state && state.mode !== "ANALYSIS" && state.closedCheckpoints.includes("AU-HYBRID") && state.closedCheckpoints.includes("AU-STRIP"));
                })
              : false;
          if (CHAT_PIPELINE_WORKFLOWS.has(statefulWorkflow) && !contractExportReady) {
            res.status(409).json({ error: "WORKFLOW_PIPELINE_REQUIRED", workflow: statefulWorkflow });
            return;
          }
          contractRenderOnly = contractExportReady;
        }

        // The thread's evidence memory, as in the chat: provisions verified in the conversation are
        // checked again in ELI and the case's signatures stay "z materiałów sprawy". Without it the
        // file's session started from an empty register and blocked them.
        const threadEvidence = options.caseMemoryStore
          ? await options.caseAccessService
              .withCaseDataKey(context, caseId, "ANALYZE", (caseDataKey) =>
                options.caseMemoryStore!.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
              )
              .then((memory) => memory.evidence ?? null)
              .catch(() => null)
          : null;
        // The stored pleading names its signatures from the case's materials with their marker:
        // those count as such in the file too (a thread remembered before the memory kept them).
        const sourceCaseReferences = pleadingSource ? caseMaterialSignatures(pleadingSource.text) : [];
        const fileEvidence: ThreadEvidence | null = sourceCaseReferences.length
          ? {
              ...(threadEvidence ?? { schemaVersion: 1 as const, updatedAt: new Date().toISOString(), provisions: [], skills: [], sources: [] }),
              caseReferences: [...new Set([...(threadEvidence?.caseReferences ?? []), ...sourceCaseReferences])]
            }
          : threadEvidence;
        const generated =
          await options
            .documentAstGenerator
            .generate({
              ...(reportStep ? { onStep: reportStep } : {}),
              ...(fileEvidence ? { threadEvidence: fileEvidence } : {}),
              ...(options.caseAccessService && options.caseKnowledgeSearch
                ? {
                    caseSignatureSearch: createCaseSignatureSearch({
                      caseId,
                      actor: context,
                      caseAccessService: options.caseAccessService,
                      caseKnowledgeSearch: options.caseKnowledgeSearch as Pick<LocalCaseKnowledgeSearch, "search">
                    })
                  }
                : {}),
              ...(processRenderOnly ? { processRenderOnly } : {}),
              ...(contractRenderOnly ? { contractRenderOnly: true } : {}),
              ...(longDocumentSource
                ? {
                    sourceText: {
                      label: longDocumentSource.parts.length < longDocumentSource.plan.czesci.length
                        ? `długie pismo „${longDocumentSource.plan.tytul}”: gotowe ${longDocumentSource.parts.length} z ${longDocumentSource.plan.czesci.length} części (plik roboczy)`
                        : `długie pismo „${longDocumentSource.plan.tytul}” z ${longDocumentSource.plan.czesci.length} części`,
                      text: joinParts(longDocumentSource)
                    }
                  }
                : pleadingSource
                ? {
                    sourceText: {
                      label: `zapisany projekt pisma, wersja ${pleadingSource.version}${processDocumentStatus === "FINAL" ? " (FINAL)" : ""}`,
                      text: pleadingSource.text
                    }
                  }
                : {}),
              ...(sharedGeneration && (sharedGeneration.members.size > 0 || sharedGeneration.snapshot.tokens.length > 0)
                ? { privacySeed: sharedGeneration.snapshot }
                : {}),
              ...((await caseWithoutAnonymization(context, caseId)) ? { clearText: true } : {}),
              ...(req.body?.acceptUnverified === false ? {} : { acceptUnverified: true }),
              query:
                sessionRequest
                  .query,
              provider:
                sessionRequest
                  .provider,
              model:
                sessionRequest
                  .model,
              primarySkill:
                sessionRequest
                  .primarySkill,
              mode:
                sessionRequest
                  .mode,
              documentType:
                documentType as
                  | "pleading"
                  | "contract"
                  | "opinion"
                  | "letter"
                  | "report"
                  | "other",
              styleProfile:
                effectiveStyleProfile,
              attachments:
                resolvedAttachments,
              aliases
            });

        if (pleadingSource) {
          // The model's rendering differs from the stored pleading (a retelling: dates of rulings
          // added, an attachment rewritten; live run 2026-12-17, DOCUMENT_FILE_CHECK_FAILED twice):
          // the file is made from the stored text mechanically, as a letter of a chat answer is.
          const rendered = draftLines(pleadingSource.text);
          // Names and addresses the model saw as symbols came back as empty fields ("[Imię i nazwisko
          // powoda]", live replica 2026-12-22): the stored letter names them, so the file must too.
          const storedFields = countFields(rendered.map((line) => line.text).join("\n"));
          const emptied = (ast: unknown) => countFields(astLines(ast).map((line) => line.text).join("\n")) > storedFields;
          const emptiedFields = emptied(generated.ast);
          const sessionFidelity = pleadingFidelity(pleadingSource.text, generated.ast);
          const differences = compareFileWithDraft(rendered, astLines(generated.ast));
          if (emptiedFields || sessionFidelity < PLEADING_FIDELITY_MIN || differences.length) {
            // Why the session's file gave way to the stored text (codes only, no words of the letter).
            if (process.env.LEX_DEBUG_DRAFT === "1") console.warn("PLEADING_FILE_MECHANICAL_VALUES", JSON.stringify(differences));
            console.warn("PLEADING_FILE_MECHANICAL_REASON", `emptied=${emptiedFields} fidelity=${sessionFidelity.toFixed(3)} differences=${[...new Set(differences.map((item) => item.code))].join(",")}`);
            const markup = answerDocumentMarkup(pleadingSource.text);
            const mechanical = markup?.letter ? letterMarkupAst(markup.markup, { documentType: "pleading", styleProfile: effectiveStyleProfile, sourceText: { text: pleadingSource.text } }) : null;
            if (mechanical && !compareFileWithDraft(rendered, astLines(mechanical)).length) {
              console.warn("PLEADING_FILE_MECHANICAL", `version=${pleadingSource.version}`);
              generated.ast = mechanical;
              generated.aliasesUsed = [];
            }
          }
          if (emptied(generated.ast)) {
            fileNotices.push("W pliku są puste pola tam, gdzie zapisany projekt ma dane (np. imiona, nazwy, adresy): porównaj plik z projektem w czacie i uzupełnij je.");
          }
          // The file must carry the stored text, not a retelling of it.
          const fidelity = pleadingFidelity(pleadingSource.text, generated.ast);
          if (fidelity < PLEADING_FIDELITY_MIN) {
            res.status(422).json({
              error: "DOCUMENT_PLEADING_FIDELITY_FAILED",
              reason: `zgodność z zapisanym projektem ${Math.round(fidelity * 100)}% (wymagane ${Math.round(PLEADING_FIDELITY_MIN * 100)}%)`
            });
            return;
          }
        }
        const fileSource = longDocumentSource ? joinParts(longDocumentSource) : pleadingSource?.text;
        if (fileSource !== undefined) {
          // G99 FILE CHECK (T33): the amounts, dates, sums and attachments of the stored text.
          const findings = compareFileWithDraft(draftLines(fileSource), astLines(generated.ast));
          if (findings.length) {
            res.status(422).json({ error: "DOCUMENT_FILE_CHECK_FAILED", reason: fileCheckReason(findings) });
            return;
          }
        }
        fileNotices.push(...sumNotices(astLines(generated.ast).map((line) => line.text).join("\n")));
        fileNotices.push(...claimFeeNotices(astLines(generated.ast).map((line) => line.text), feeRates(options.registry.root), new Date().toISOString().slice(0, 10)));
        if (processDocumentStatus === "DRAFT") {
          // pisma-procesowe-v3 CP-GATE: a draft file is marked as not for filing.
          (generated.ast as { blocks: unknown[] }).blocks.unshift(
            ...draftCover(`PROJEKT – NIE SKŁADAĆ${pleadingSource ? ` (wersja robocza ${pleadingSource.version})` : ""}`)
          );
        }

        // Stopped while the file was prepared: nothing is saved in the case.
        if (executionAbort.getStore()?.aborted) throw new Error("EXECUTION_CANCELLED");

        if (
          sourceDocumentIds.length ===
            0
        ) {
          const ready =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "WRITE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .documentAuthoringService!
                    .createReady({
                      ...(req.body?.acceptUnverified === false ? {} : { acceptUnverified: true }),
                      caseId,
                      createdByUserId:
                        context.user
                          .userId,
                      format,
                      ast:
                        generated.ast,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      validationContext:
                        generated
                          .validationContext,
                      ...(letterheadTemplate ? { template: letterheadTemplate } : {}),
                      ...(composeLayout ? { composeLayout } : {}),
              letterhead,
                      ...(typeof req.body?.filename === "string" ? { filename: withFileExtension(req.body.filename, format) } : {})
                    })
              );
          res.status(201).json({
            ...(generationTemplate ? { firmTemplateApplied: generationTemplate } : {}),
            ...(ready.letterhead ? { letterhead: ready.letterhead } : {}),
            sessionId:
              generated
                .sessionId,
            artifact:
              ready.artifact,
            format:
              ready.format,
            sha256:
              ready.sha256,
            warnings:
              [...fileNotices, ...(ready.warnings ?? [])],
            aliasesUsed: [],
            readyForDownload:
              true,
            ...(processDocumentStatus ? { processDocumentStatus } : {}),
            ...(templateProfile
              ? {
                  templateProfile
                }
              : {})
          });
          return;
        }

        const tokenized =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              caseId,
              "WRITE",
              async (
                caseDataKey
              ) =>
                await options
                  .documentAuthoringService!
                  .createTokenized({
                    ...(processDocumentStatus ? { processDocumentStatus } : {}),
                    ...(req.body?.acceptUnverified === false ? {} : { acceptUnverified: true }),
                    caseId,
                    createdByUserId:
                      context.user
                        .userId,
                    format,
                    ast:
                      generated.ast,
                    sourceDocumentIds,
                    caseDataKey,
                    keyVersion:
                      caseView
                        .keyVersion,
                    validationContext:
                      generated
                        .validationContext,
                    ...(letterheadTemplate ? { template: letterheadTemplate } : {}),
                      ...(composeLayout ? { composeLayout } : {}),
              letterhead,
                    ...(typeof req.body?.filename === "string" ? { filename: withFileExtension(req.body.filename, format) } : {})
                  })
            );

        // The user's own document comes back with the case's data at once, as the chat's answers
        // do (no second password): the signed-in session's grant, the same restoration as
        // /api/deanonymization/finalize. A role without REIDENTIFY, a pleading still in its
        // pipeline or any failure: the placeholder version as before.
        if (req.body?.deanonymize !== false && options.reauthorizationManager?.authorizeIntentInSession) {
          try {
            const manager = options.reauthorizationManager;
            const intent = await manager.createIntent(context, caseId, tokenized.artifact.artifactId);
            const { grant } = await manager.authorizeIntentInSession!(context, intent.intentId);
            const target = await manager.consumeGrant(context, grant.grantId);
            const final = await options.caseAccessService.withCaseDataKey(context, caseId, "REIDENTIFY", async (caseDataKey) => {
              await assertDocumentWorkflowFinalizationAllowed(options, {
                caseId,
                artifactId: target.artifactId,
                caseDataKey,
                keyVersion: target.caseKeyVersion
              });
              return await options.documentAuthoringService!.deanonymizeConsumed({
                target,
                createdByUserId: context.user.userId,
                caseDataKey,
                keyVersion: target.caseKeyVersion,
                ...(typeof req.body?.filename === "string" ? { filename: withFileExtension(req.body.filename, format) } : {})
              });
            });
            // The file with the data is downloaded once, by a ticket (CLEAR_PII, as after /finalize).
            const downloadTicket = options.sensitiveDownloadTickets?.issue(context, {
              caseId,
              artifactId: final.artifact.artifactId,
              finalSha256: final.sha256
            });
            res.status(201).json({
              ...(generationTemplate ? { firmTemplateApplied: generationTemplate } : {}),
              ...(tokenized.letterhead ? { letterhead: tokenized.letterhead } : {}),
              sessionId: generated.sessionId,
              artifact: final.artifact,
              format: final.format,
              sha256: final.sha256,
              aliasesUsed: tokenized.aliasesUsed,
              readyForDownload: true,
              deanonymized: {
                tokenizedArtifactId: tokenized.artifact.artifactId,
                replacements: final.replacements,
                ...(final.restorations ? { restorations: final.restorations } : {})
              },
              warnings: [...fileNotices, ...(tokenized.warnings ?? [])],
              ...(templateProfile ? { templateProfile } : {}),
              ...(downloadTicket ? { downloadTicket } : {})
            });
            return;
          } catch (error) {
            // The blocking references (provision numbers and signatures, no case text) say why.
            const blocked = error instanceof ExportGateBlockedError
              ? error.references.map((reference) => `${reference.status}:${reference.claim}`).slice(0, 12).join("; ")
              : "";
            console.error("DIRECT_DEANONYMIZATION_SKIPPED", error instanceof Error ? error.message : String(error), blocked);
          }
        }

        res.status(201).json({
            ...(generationTemplate ? { firmTemplateApplied: generationTemplate } : {}),
            ...(tokenized.letterhead ? { letterhead: tokenized.letterhead } : {}),
          sessionId:
            generated
              .sessionId,
          artifact:
            tokenized
              .artifact,
          format:
            tokenized
              .format,
          tokenizedSha256:
            tokenized
              .tokenizedSha256,
          vaultGeneration:
            tokenized
              .vaultGeneration,
          aliasesUsed:
            tokenized
              .aliasesUsed,
          deanonymizationKeyBound:
            tokenized
              .deanonymizationKeyBound,
          readyForDownload:
            false,
          ...(processDocumentStatus ? { processDocumentStatus } : {}),
          warnings:
            [...fileNotices, ...(tokenized.warnings ?? [])],
          ...(templateProfile
            ? {
                templateProfile
              }
            : {})
        });
      } catch (error) {
        if (executionAbort.getStore()?.aborted) {
          res.status(409).json({ error: "EXECUTION_CANCELLED" });
          return;
        }
        if (
          !sendCaseAccessError(
            res,
            error
          ) &&
          !(error instanceof
            MissingProviderCredentialError)
        ) {
          res.status(422).json({
            error:
              error instanceof
                Error
                ? error.message
                : "DOCUMENT_GENERATION_FAILED",
            ...exportBlockedDetails(error),
            ...(error instanceof
              DocumentAstSessionBlockedError
              ? {
                  stage:
                    error.stage,
                  reason:
                    error.reason,
                  description:
                    error.description
                }
              : {})
          });
          return;
        }
        if (
          error instanceof
            MissingProviderCredentialError
        ) {
          res.status(503).json({
            error:
              "PROVIDER_NOT_CONFIGURED",
            provider:
              error.provider
          });
        }
      }
    }
  );

  app.get(
    "/api/cases/:caseId/artifacts/:artifactId/download",
    async (req, res) => {
      if (
        !options.caseAccessService ||
        !options.secureCaseArtifactStore
      ) {
        res.status(503).json({
          error:
            "ARTIFACT_DOWNLOAD_UNAVAILABLE"
        });
        return;
      }

      try {
        const context =
          responseAuthContext(res);
        const caseId =
          String(
            req.params.caseId ??
              ""
          );
        const artifactId =
          String(
            req.params.artifactId ??
              ""
          );

        const view =
          options.caseAccessService
            .openCase(
              context,
              caseId
            );
        options
          .caseAccessService
          .assertAccess(
            context,
            caseId,
            "READ"
          );

        const result =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              caseId,
              "ANALYZE",
              async (
                caseDataKey
              ) => {
                const artifacts =
                  await options
                    .secureCaseArtifactStore!
                    .listArtifacts({
                      caseId,
                      caseDataKey,
                      keyVersion:
                        view.keyVersion
                    });
                const artifact =
                  artifacts.find(
                    (item) =>
                      item.artifactId ===
                        artifactId
                  );

                if (
                  !artifact ||
                  artifact.sensitivity !==
                    "PROTECTED" ||
                  (
                    !artifact.filename
                      .toLowerCase()
                      .endsWith(".docx") &&
                    !artifact.filename
                      .toLowerCase()
                      .endsWith(".odt")
                  )
                ) {
                  throw new Error(
                    "GENERATED_ARTIFACT_NOT_DOWNLOADABLE"
                  );
                }

                const data =
                  await options
                    .secureCaseArtifactStore!
                    .readArtifact({
                      caseId,
                      artifactId,
                      caseDataKey,
                      keyVersion:
                        view.keyVersion,
                      maxBytes:
                        64 *
                        1024 *
                        1024
                    });

                return {
                  artifact,
                  data
                };
              }
            );

        res.setHeader(
          "Content-Type",
          result.artifact.mediaType
        );
        res.setHeader(
          "Content-Length",
          String(
            result.data.byteLength
          )
        );
        res.setHeader(
          "Content-Disposition",
          // Non-Latin-1 names (Polish letters) would fail in setHeader.
          `attachment; filename="${result.artifact.filename.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(result.artifact.filename)}`
        );
        res.status(200).send(
          result.data
        );
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error:
              error instanceof Error
                ? error.message
                : "ARTIFACT_DOWNLOAD_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/cases/:caseId/artifacts/:artifactId/deanonymization-intent",
    async (req, res) => {
      if (
        !options.reauthorizationManager ||
        !options.caseAccessService ||
        !options.documentGenerationState
      ) {
        res.status(503).json({
          error:
            "DEANONYMIZATION_UNAVAILABLE"
        });
        return;
      }
      try {
        const context =
          responseAuthContext(res);
        const caseId =
          String(
            req.params.caseId ??
              ""
          );
        const artifactId =
          String(
            req.params
              .artifactId ??
              ""
          );
        const caseView =
          options.caseAccessService
            .openCase(
              context,
              caseId
            );
        await options
          .caseAccessService
          .withCaseDataKey(
            context,
            caseId,
            "ANALYZE",
            async (
              caseDataKey
            ) =>
              await assertDocumentWorkflowFinalizationAllowed(
                options,
                {
                  caseId,
                  artifactId,
                  caseDataKey,
                  keyVersion:
                    caseView.keyVersion
                }
              )
          );
        const intent =
          await options
            .reauthorizationManager
            .createIntent(
              context,
              caseId,
              artifactId
            );
        res.status(201).json({
          intent: {
            intentId:
              intent.intentId,
            caseId:
              intent.caseId,
            artifactId:
              intent.artifactId,
            artifactFormat:
              intent
                .artifactFormat,
            expiresAt:
              intent.expiresAt,
            status:
              intent.status
          }
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          ) &&
          !sendReauthorizationError(
            res,
            error
          ) &&
          !sendProcessWorkflowError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "DEANONYMIZATION_INTENT_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/deanonymization/reauthorize",
    async (req, res) => {
      if (
        !options.reauthorizationManager
      ) {
        res.status(503).json({
          error:
            "DEANONYMIZATION_UNAVAILABLE"
        });
        return;
      }
      if (
        typeof req.body
          ?.intentId !==
          "string" ||
        (req.body?.password !== undefined && typeof req.body?.password !== "string")
      ) {
        res.status(400).json({
          error:
            "INVALID_REAUTHORIZATION_REQUEST"
        });
        return;
      }
      try {
        // Without a password: the signed-in session's grant (the chat restores the case's data
        // in its answers the same way); a password still re-authenticates when given.
        const manager = options.reauthorizationManager;
        const context = responseAuthContext(res);
        const result: { grant: Awaited<ReturnType<typeof manager.authorizeIntent>>["grant"]; session?: unknown } =
          typeof req.body.password === "string" && req.body.password !== ""
            ? await manager.authorizeIntent(context, req.body.intentId, req.body.password)
            : manager.authorizeIntentInSession
              ? await manager.authorizeIntentInSession(context, req.body.intentId)
              : await manager.authorizeIntent(context, req.body.intentId, "");
        res.json({
          grant: {
            grantId:
              result.grant
                .grantId,
            intentId:
              result.grant
                .intentId,
            caseId:
              result.grant
                .caseId,
            artifactId:
              result.grant
                .artifactId,
            artifactFormat:
              result.grant
                .artifactFormat,
            expiresAt:
              result.grant
                .expiresAt
          },
          ...(result.session ? { session: result.session } : {})
        });
      } catch (error) {
        if (
          !sendAuthError(
            res,
            error
          ) &&
          !sendCaseAccessError(
            res,
            error
          ) &&
          !sendReauthorizationError(
            res,
            error
          ) &&
          !sendProcessWorkflowError(
            res,
            error
          )
        ) {
          res.status(500).json({
            error:
              "DEANONYMIZATION_REAUTH_FAILED"
          });
        }
      }
    }
  );

  // Review step: restored values with their source, before the one-time
  // final document is written. Needs the same fresh password grant.
  app.post(
    "/api/deanonymization/preview",
    async (req, res) => {
      if (
        !options.reauthorizationManager?.previewGrant ||
        !options.documentAuthoringService?.previewDeanonymization ||
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "DEANONYMIZATION_UNAVAILABLE"
        });
        return;
      }
      if (typeof req.body?.grantId !== "string") {
        res.status(400).json({
          error:
            "INVALID_DEANONYMIZATION_REQUEST"
        });
        return;
      }
      try {
        const context =
          responseAuthContext(res);
        const target =
          await options.reauthorizationManager.previewGrant(
            context,
            req.body.grantId
          );
        const preview =
          await options.caseAccessService.withCaseDataKey(
            context,
            target.caseId,
            "REIDENTIFY",
            (caseDataKey) =>
              options.documentAuthoringService!.previewDeanonymization!({
                target,
                caseDataKey,
                keyVersion:
                  target.caseKeyVersion
              })
          );
        res.setHeader("Cache-Control", "no-store");
        res.json(preview);
      } catch (error) {
        if (
          !sendCaseAccessError(res, error) &&
          !sendReauthorizationError(res, error)
        ) {
          res.status(422).json({
            error:
              error instanceof Error
                ? error.message
                : "DEANONYMIZATION_PREVIEW_FAILED"
          });
        }
      }
    }
  );

  app.post(
    "/api/deanonymization/finalize",
    async (req, res) => {
      if (
        !options.reauthorizationManager ||
        !options.documentAuthoringService ||
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "DEANONYMIZATION_UNAVAILABLE"
        });
        return;
      }
      if (
        typeof req.body
          ?.grantId !==
          "string"
      ) {
        res.status(400).json({
          error:
            "INVALID_DEANONYMIZATION_REQUEST"
        });
        return;
      }

      const rawOverrides =
        req.body?.overrides;
      if (
        rawOverrides !== undefined &&
        (
          !rawOverrides ||
          typeof rawOverrides !== "object" ||
          Array.isArray(rawOverrides) ||
          Object.keys(rawOverrides).length > 500 ||
          Object.values(rawOverrides).some(
            (value) => typeof value !== "string"
          )
        )
      ) {
        res.status(400).json({
          error:
            "INVALID_DEANONYMIZATION_REQUEST"
        });
        return;
      }
      const overrides =
        rawOverrides as
          | Record<string, string>
          | undefined;

      try {
        const context =
          responseAuthContext(res);
        // Consume before CDK unwrap / vault access.
        const target =
          await options
            .reauthorizationManager
            .consumeGrant(
              context,
              req.body.grantId
            );
        const final =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              target.caseId,
              "REIDENTIFY",
              async (
                caseDataKey
              ) => {
                await assertDocumentWorkflowFinalizationAllowed(
                  options,
                  {
                    caseId:
                      target.caseId,
                    artifactId:
                      target.artifactId,
                    caseDataKey,
                    keyVersion:
                      target
                        .caseKeyVersion
                  }
                );
                return await options
                  .documentAuthoringService!
                  .deanonymizeConsumed({
                    target,
                    createdByUserId:
                      context.user
                        .userId,
                    caseDataKey,
                    keyVersion:
                      target
                        .caseKeyVersion,
                    ...(typeof req.body?.filename === "string"
                      ? { filename: withFileExtension(req.body.filename, /\.odt$/iu.test(String((target as { filename?: unknown }).filename ?? "")) ? "odt" : "docx") }
                      : {}),
                    ...(overrides
                      ? { overrides }
                      : {})
                  });
              }
            );
        const downloadTicket =
          options
            .sensitiveDownloadTickets
            ?.issue(
              context,
              {
                caseId:
                  target.caseId,
                artifactId:
                  final.artifact
                    .artifactId,
                finalSha256:
                  final.sha256
              }
            );
        res.status(201).json({
          artifact:
            final.artifact,
          format:
            final.format,
          sha256:
            final.sha256,
          replacements:
            final.replacements,
          deanonymizationBasis:
            final
              .deanonymizationBasis,
          ...(final.restorations
            ? { restorations: final.restorations }
            : {}),
          keyBindingVerified:
            final
              .keyBindingVerified,
          ...(downloadTicket
            ? {
                downloadTicket
              }
            : {})
        });
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          ) &&
          !sendReauthorizationError(
            res,
            error
          ) &&
          !sendProcessWorkflowError(
            res,
            error
          )
        ) {
          res.status(422).json({
            error:
              error instanceof
                Error
                ? error.message
                : "DEANONYMIZATION_FINALIZE_FAILED",
            ...exportBlockedDetails(error)
          });
        }
      }
    }
  );

  app.get(
    "/api/sensitive-download/:ticketId",
    async (req, res) => {
      if (
        !options.sensitiveDownloadTickets ||
        !options.secureCaseArtifactStore ||
        !options.caseAccessService
      ) {
        res.status(503).json({
          error:
            "SENSITIVE_DOWNLOAD_UNAVAILABLE"
        });
        return;
      }

      try {
        const context =
          responseAuthContext(res);
        // Consume before CDK unwrap / artifact decryption.
        const ticket =
          options
            .sensitiveDownloadTickets
            .consume(
              context,
              String(
                req.params
                  .ticketId ??
                  ""
              )
            );
        const payload =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              ticket.caseId,
              "REIDENTIFY",
              async (
                caseDataKey
              ) => {
                const view =
                  options
                    .caseAccessService!
                    .openCase(
                      context,
                      ticket
                        .caseId
                    );
                const artifacts =
                  await options
                    .secureCaseArtifactStore!
                    .listArtifacts({
                      caseId:
                        ticket.caseId,
                      caseDataKey,
                      keyVersion:
                        view
                          .keyVersion
                    });
                const artifact =
                  artifacts.find(
                    (item) =>
                      item.artifactId ===
                        ticket
                          .artifactId
                  );
                if (
                  !artifact ||
                  artifact.sensitivity !==
                    "CLEAR_PII" ||
                  artifact.sha256 !==
                    ticket.finalSha256
                ) {
                  throw new Error(
                    "FINAL_ARTIFACT_NOT_DOWNLOADABLE"
                  );
                }
                const data =
                  await options
                    .secureCaseArtifactStore!
                    .readArtifact({
                      caseId:
                        ticket.caseId,
                      artifactId:
                        ticket
                          .artifactId,
                      caseDataKey,
                      keyVersion:
                        view
                          .keyVersion,
                      maxBytes:
                        64 *
                        1024 *
                        1024
                    });
                const sha =
                  createHash(
                    "sha256"
                  )
                    .update(data)
                    .digest("hex");
                if (
                  sha !==
                    ticket
                      .finalSha256
                ) {
                  data.fill(0);
                  throw new Error(
                    "FINAL_ARTIFACT_HASH_MISMATCH"
                  );
                }
                return {
                  artifact,
                  data
                };
              }
            );

        res.setHeader(
          "Content-Type",
          payload.artifact
            .mediaType
        );
        res.setHeader(
          "Content-Disposition",
          `attachment; filename*=UTF-8''${encodeURIComponent(
            payload.artifact
              .filename
          )}`
        );
        res.setHeader(
          "Cache-Control",
          "no-store"
        );
        res.setHeader(
          "X-Content-Type-Options",
          "nosniff"
        );
        // Bufor zerujemy dopiero po zamknięciu odpowiedzi: przy dużym pliku gniazdo czyta
        // go jeszcze po powrocie z send(), a bilet jest już zużyty (nie ma ponowienia).
        const sent = payload.data;
        res.once("close", () => sent.fill(0));
        res.send(sent);
      } catch (error) {
        if (
          !sendCaseAccessError(
            res,
            error
          )
        ) {
          const message =
            error instanceof
              Error
              ? error.message
              : "SENSITIVE_DOWNLOAD_FAILED";
          const status =
            message.includes(
              "TICKET"
            )
              ? 409
              : 422;
          res.status(status)
            .json({
              error:
                message
            });
        }
      }
    }
  );

  app.get(
    "/api/cases/:caseId/workflow-audits/:artifactId",
    async (req, res) => {
      if (
        !options.caseAccessService ||
        !options
          .secureCaseArtifactStore
      ) {
        res.status(503).json({
          error:
            "WORKFLOW_AUDIT_UNAVAILABLE"
        });
        return;
      }

      const caseId =
        String(
          req.params.caseId ??
            ""
        );
      const artifactId =
        String(
          req.params
            .artifactId ??
            ""
        );
      if (
        !/^case_[a-f0-9]{32}$/.test(
          caseId
        ) ||
        !/^artifact_[a-f0-9]{32}$/.test(
          artifactId
        )
      ) {
        res.status(400).json({
          error:
            "WORKFLOW_AUDIT_ID_INVALID"
        });
        return;
      }

      try {
        const context =
          responseAuthContext(res);
        const view =
          options
            .caseAccessService
            .openCase(
              context,
              caseId
            );

        const result =
          await options
            .caseAccessService
            .withCaseDataKey(
              context,
              caseId,
              "ANALYZE",
              async (
                caseDataKey
              ) => {
                const artifacts =
                  await options
                    .secureCaseArtifactStore!
                    .listArtifacts({
                      caseId,
                      caseDataKey,
                      keyVersion:
                        view.keyVersion
                    });
                const artifact =
                  artifacts.find(
                    (item) =>
                      item.artifactId ===
                        artifactId &&
                      item.sensitivity ===
                        "PROTECTED" &&
                      item.mediaType ===
                        "application/vnd.lexmachina.workflow-audit+json"
                  );
                if (!artifact) {
                  throw new Error(
                    "WORKFLOW_AUDIT_NOT_FOUND"
                  );
                }

                const data =
                  await options
                    .secureCaseArtifactStore!
                    .readArtifact({
                      caseId,
                      artifactId,
                      caseDataKey,
                      keyVersion:
                        view.keyVersion,
                      maxBytes:
                        2 *
                        1024 *
                        1024
                    });
                try {
                  const digest =
                    createHash(
                      "sha256"
                    )
                      .update(data)
                      .digest(
                        "hex"
                      );
                  if (
                    digest !==
                    artifact.sha256
                  ) {
                    throw new Error(
                      "WORKFLOW_AUDIT_HASH_MISMATCH"
                    );
                  }
                  const audit =
                    parseWorkflowAuditArtifact(
                      data
                    );
                  if (
                    audit.caseId !==
                      caseId
                  ) {
                    throw new Error(
                      "WORKFLOW_AUDIT_CASE_MISMATCH"
                    );
                  }
                  return {
                    artifactId,
                    sha256:
                      artifact.sha256,
                    createdAt:
                      artifact.createdAt,
                    audit
                  };
                } finally {
                  data.fill(0);
                }
              }
            );

        res.setHeader(
          "Cache-Control",
          "no-store"
        );
        res.json(result);
      } catch (error) {
        if (
          sendCaseAccessError(
            res,
            error
          )
        ) {
          return;
        }

        const message =
          error instanceof Error
            ? error.message
            : "WORKFLOW_AUDIT_READ_FAILED";
        const status =
          message ===
            "WORKFLOW_AUDIT_NOT_FOUND"
            ? 404
            : message ===
                "WORKFLOW_AUDIT_HASH_MISMATCH" ||
              message ===
                "WORKFLOW_AUDIT_CASE_MISMATCH" ||
              message ===
                "WORKFLOW_AUDIT_ARTIFACT_INVALID" ||
              message ===
                "WORKFLOW_AUDIT_ARTIFACT_SIZE_INVALID"
              ? 409
              : 422;
        res.status(status).json({
          error: message
        });
      }
    }
  );

  const draftOwner = (
    res: Response
  ): string =>
    options.authService
      ? responseAuthContext(res)
          .session.sessionId
      : "local";
  const pruneExecutionDrafts = () => {
    const now = Date.now();
    for (const [id, entry] of executionDrafts) {
      if (now - entry.updatedAt > EXECUTION_DRAFT_TTL_MS) {
        executionDrafts.delete(id);
      }
    }
    while (executionDrafts.size > EXECUTION_DRAFT_MAX_ENTRIES) {
      const oldest =
        executionDrafts.keys().next().value;
      if (oldest === undefined) break;
      executionDrafts.delete(oldest);
    }
  };

  // The stages of a request that names its execution id (a chat turn, a file made from the chat):
  // kept until the response ends.
  const trackExecution = (req: Request, res: Response): ExecutionStepReporter | undefined => {
    const executionId = String(req.get("x-lex-execution-id") ?? "");
    if (!EXECUTION_ID_PATTERN.test(executionId)) return undefined;
    const owner = draftOwner(res);
    pruneExecutionDrafts();
    executionDrafts.set(executionId, { owner, text: "", updatedAt: Date.now(), steps: new ExecutionSteps() });
    res.on("finish", () => executionDrafts.delete(executionId));
    return (phase, detail, options) => {
      const entry = executionDrafts.get(executionId);
      if (entry && entry.owner === owner) {
        entry.steps.report(phase, detail, options);
        entry.updatedAt = Date.now();
      }
    };
  };

  app.get(
    "/api/sessions/progress/:executionId",
    (req, res) => {
      const entry =
        executionDrafts.get(
          String(req.params.executionId ?? "")
        );
      if (
        !entry ||
        entry.owner !== draftOwner(res)
      ) {
        res.status(404).json({
          error:
            "EXECUTION_PROGRESS_NOT_FOUND"
        });
        return;
      }
      res.set("Cache-Control", "no-store");
      res.json({
        text: entry.text,
        updatedAt:
          new Date(entry.updatedAt).toISOString(),
        steps: entry.steps.snapshot(),
        ...(entry.connection
          ? { connection: { attempt: entry.connection.attempt, retryInSeconds: Math.max(0, Math.ceil((entry.connection.retryAt - Date.now()) / 1000)) } }
          : {})
      });
    }
  );

  // Documents the user picked for a message (case files, firm files, firm
  // templates), resolved with access checks. Used to send them and to
  // estimate whether they fit the model before sending. Null: response sent.
  const templateTextCache = new Map<string, ReturnType<typeof templateChunks>>();
  // The purposes of the firm library's documents (by folder), for files picked in a conversation.
  const firmPurposesOf = async (res: express.Response, firmCaseId: string): Promise<Map<string, WorkspaceFolderPurpose>> => {
    if (!options.firmDocumentPurposes || !options.caseAccessService) return new Map();
    try {
      const context = responseAuthContext(res);
      const view = options.caseAccessService.openCase(context, firmCaseId);
      return await options.caseAccessService.withCaseDataKey(context, firmCaseId, "ANALYZE", async (caseDataKey) =>
        await options.firmDocumentPurposes!({ caseId: firmCaseId, caseDataKey, keyVersion: view.keyVersion })
      );
    } catch {
      return new Map();
    }
  };
  const resolveSelectedAttachments = async (
    res: express.Response,
    attachments: Array<DocumentChunkSelection & { caseId?: string }>,
    firmTemplates: string[],
    firmCaseId: string | undefined,
    evidence?: EvidencePolicy,
    // A model outside the computer: documents the user has not reviewed are refused.
    remote = true,
    // Given: a document that cannot be attached (not reviewed, gone, bad parts) is left out and
    // listed here instead of failing the whole message; access and privacy errors still fail it.
    skipped?: SkippedAttachment[]
  ): Promise<SessionDocumentAttachment[] | null> => {
    const picked: SessionDocumentAttachment[] = [];
    const skippable = (error: unknown, documentId: string, position: number): boolean => {
      if (!skipped || !(error instanceof Error) || !SKIPPABLE_ATTACHMENT_ERRORS.has(error.message)) return false;
      skipped.push({ documentId, position, code: error.message });
      return true;
    };
    if (attachments.length > 0) {
      if (!options.documentService) {
        res.status(503).json({
          error:
            "DOCUMENT_ATTACHMENT_SERVICE_UNAVAILABLE"
        });
        return null;
      }

      if (
        options.caseAccessService
      ) {
        const context =
          responseAuthContext(res);
        for (
          const [position, selection]
          of attachments.entries()
        ) {
          const caseId =
            selection.caseId ||
            documentCaseIds.get(
              selection.documentId
            );
          if (!caseId) {
            throw new CaseAccessError(
              "CASE_ACCESS_DENIED",
              403
            );
          }
          options.caseAccessService
            .assertAccess(
              context,
              caseId,
              "ANALYZE"
            );

          const caseView = options.caseAccessService.openCase(context, caseId);
          const protectedOnly = !caseView.canReidentify;
          if (protectedOnly && !options.documentService.protectedTextVersion) {
            throw new CaseAccessError("CASE_ACCESS_DENIED", 403);
          }

          let resolved: ResolvedDocumentAttachment;
          try {
          if (
            options
              .documentService
              .restoreDocument
          ) {
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                caseId,
                "ANALYZE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .documentService!
                    .restoreDocument!({
                      caseId,
                      documentId:
                        selection
                          .documentId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion
                    })
              );
          }

          resolved =
            await options
              .documentService!
              .resolveProtectedChunks({
                documentId:
                  selection
                    .documentId,
                chunkIndices:
                  selection
                    .chunkIndices
              }, { remote, protectedOnly, ...(!protectedOnly && evidence ? { images: evidence } : {}) });
          } catch (error) {
            if (skippable(error, selection.documentId, position + 1)) continue;
            throw error;
          }
          const pickedPurpose = caseId === firmCaseId ? (await firmPurposesOf(res, caseId)).get(resolved.documentId) : undefined;
          picked.push({
            caseId,
            documentId:
              resolved.documentId,
            sourceScope:
              caseId === firmCaseId
                ? pickedPurpose === "TEMPLATES"
                  ? "FIRM_TEMPLATE"
                  : "FIRM_KNOWLEDGE"
                : "MANUAL",
            ...(pickedPurpose && pickedPurpose !== "TEMPLATES" ? { firmPurpose: pickedPurpose } : {}),
            selectedByUser: true,
            ...(resolved.grammar
              ? { grammar: resolved.grammar }
              : {}),
            ...(resolved.totalPages
              ? { totalPages: resolved.totalPages }
              : {}),
            ...(resolved.images ? { images: resolved.images } : {}),
            chunks:
              resolved.chunks.map(
                (chunk) => ({
                  ...chunk
                })
              )
          });
        }
      } else {
        const resolved = (
          await Promise.all(
            attachments.map(
              (selection, position) =>
                options
                  .documentService!
                  .resolveProtectedChunks({
                    documentId:
                      selection
                        .documentId,
                    chunkIndices:
                      selection
                        .chunkIndices
                  }, { remote, ...(evidence ? { images: evidence } : {}) })
                  .catch((error: unknown) => {
                    if (skippable(error, selection.documentId, position + 1)) return null;
                    throw error;
                  })
            )
          )
        ).filter((item): item is ResolvedDocumentAttachment => item !== null);
        picked.push(
          ...resolved.map(
            (attachment) => ({
              documentId:
                attachment.documentId,
              sourceScope:
                "MANUAL" as const,
              selectedByUser: true,
              ...(attachment.grammar
                ? { grammar: attachment.grammar }
                : {}),
              ...(attachment.totalPages
                ? { totalPages: attachment.totalPages }
                : {}),
              ...(attachment.images ? { images: attachment.images } : {}),
              chunks:
                attachment.chunks.map(
                  (chunk) => ({
                    ...chunk
                  })
                )
            })
          )
        );
      }
    }

    if (firmTemplates.length > 0) {
      if (
        !firmCaseId ||
        !options.caseAccessService ||
        !options.sharedTemplateStore?.readTemplate ||
        !options.officeEditor
      ) {
        res.status(503).json({
          error: "FIRM_TEMPLATES_UNAVAILABLE"
        });
        return null;
      }
      options.caseAccessService.assertAccess(
        responseAuthContext(res),
        firmCaseId,
        "READ"
      );
      for (const templateId of firmTemplates) {
        const template =
          await options.sharedTemplateStore.readTemplate(templateId);
        try {
          // Text of a template is read once per file version (checked while picking, then sent).
          const cacheKey = `${templateId}:${template.manifest.sha256}`;
          let chunks = templateTextCache.get(cacheKey);
          if (!chunks) {
            const model = await options.officeEditor.read(
              new Uint8Array(template.data),
              template.manifest.mediaType
            );
            chunks = templateChunks(templateText(model));
            templateTextCache.set(cacheKey, chunks);
            if (templateTextCache.size > 32) {
              templateTextCache.delete(templateTextCache.keys().next().value!);
            }
          }
          picked.push({
            caseId: firmCaseId,
            documentId: templateId,
            title: template.manifest.filename,
            sourceScope: "FIRM_TEMPLATE",
            selectedByUser: true,
            chunks: chunks.map((chunk) => ({ ...chunk }))
          });
        } finally {
          template.data.fill(0);
        }
      }
    }

    return picked;
  };

  // The pleading text kept between the pipeline's stages: what the next step works on.
  // The newest version of the pleading, once CP-PEER wrote one (the reviewed draft), or null.
  async function reviewedDraftVersion(actor: AuthenticatedContext, caseId: string, keyVersion: number): Promise<number | null> {
    const store = options.processWorkflowStore;
    if (!store?.getProcessPleadingDraft || !options.caseAccessService) return null;
    const draft = await options.caseAccessService.withCaseDataKey(actor, caseId, "READ", (caseDataKey) =>
      store.getProcessPleadingDraft!({ caseId, caseDataKey, keyVersion })
    );
    if (!draft?.versions.some((version) => version.checkpoint === "CP-PEER")) return null;
    return latestDraftVersion(draft)?.version ?? null;
  }

  async function pleadingDraftContext(
    actor: AuthenticatedContext,
    caseId: string,
    keyVersion: number,
    checkpoint: ProcessPleadingCheckpoint
  ): Promise<Pick<NonNullable<SessionExecutionRequest["processWorkflowContext"]>, "draft" | "remarks" | "findings" | "evidence" | "saveEvidence">> {
    const store = options.processWorkflowStore;
    if (!store?.getProcessPleadingDraft || !options.caseAccessService) return {};
    const draft = await options.caseAccessService.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
      store.getProcessPleadingDraft!({ caseId, caseDataKey, keyVersion })
    );
    const latest = latestDraftVersion(draft);
    return {
      ...(latest ? { draft: { version: latest.version, source: latest.source, stage: latest.stage, text: latest.text } } : {}),
      ...(draft?.remarks && draft.remarks.checkpoint === checkpoint ? { remarks: draft.remarks.text } : {}),
      ...(draft?.findings && Object.keys(draft.findings).length ? { findings: draft.findings } : {}),
      ...(draft?.evidence ? { evidence: draft.evidence } : {}),
      // A rebuilt evidence inventory is kept at once (it costs model calls), whether the step passes or not.
      saveEvidence: async (evidence) => {
        await options.caseAccessService!.withCaseDataKey(actor, caseId, "WRITE", async (caseDataKey) => {
          const current = await store.getProcessPleadingDraft!({ caseId, caseDataKey, keyVersion });
          const next = withEvidenceInventory(current ?? emptyProcessPleadingDraft(caseId), evidence);
          await store.saveProcessPleadingDraft!({ caseId, caseDataKey, keyVersion, draft: next, expectedRevision: current?.revision ?? 0 });
        });
      }
    };
  }

  // After a passing step: the pleading block of the answer becomes the next version and
  // the remarks to this step are used up. A failure here never fails the answered turn.
  async function recordPleadingStep(
    actor: AuthenticatedContext,
    caseId: string,
    keyVersion: number,
    checkpoint: ProcessPleadingCheckpoint,
    stage: ProcessPleadingStage,
    answer: string,
    problems: string[] = [],
    notices: string[] = []
  ): Promise<{ version: number; checkpoint: ProcessPleadingCheckpoint } | null> {
    const store = options.processWorkflowStore;
    if (!store?.getProcessPleadingDraft || !store.saveProcessPleadingDraft || !options.caseAccessService) return null;
    try {
      return await options.caseAccessService.withCaseDataKey(actor, caseId, "WRITE", async (caseDataKey) => {
        const current = await store.getProcessPleadingDraft!({ caseId, caseDataKey, keyVersion });
        let next = current ?? emptyProcessPleadingDraft(caseId);
        const before = latestDraftVersion(next)?.version ?? 0;
        // The whole text, or a long draft's changed sections applied to it; a cut block or an
        // unfinished one is said, not kept silently as the previous version.
        const step = writesPleading(checkpoint) ? pleadingStepText(answer, latestDraftVersion(next)?.text ?? null) : null;
        if (step?.kind === "PROBLEM") problems.push(step.problem);
        if (step?.kind === "FULL" && step.missed?.length) notices.push(`**Części poprawek nie naniesiono na projekt pisma:** ${step.missed.join("; ")}. Pozostałe zmiany tego kroku są w nowej wersji.`);
        if (step?.kind === "PARTIAL") problems.push(`pismo niedokończone po ${PLEADING_CONTINUATIONS_MAX} rundach dalszego ciągu: nowa wersja nie została zapisana`);
        const text = step?.kind === "FULL" ? step.text : null;
        const previous = latestDraftVersion(next);
        if (text) next = appendDraftVersion(next, { text, source: "PIPELINE", stage, checkpoint });
        // RT-5: what the new version lost against the previous one is said with it.
        const written = latestDraftVersion(next);
        if (previous && written && written.version > previous.version) {
          const lost = lostAnchors(previous.text, written.text);
          if (lost.length) notices.push(lostAnchorsNotice(written.version, lost));
        }
        // Every passed step keeps what it established for the later stages (fact map, evidence
        // matrix, anomalies, verification), apart from the pleading text itself.
        next = withCheckpointFinding(next, checkpoint, stage, answer);
        if (next.remarks?.checkpoint === checkpoint) next = withoutDraftRemarks(next);
        if (next.revision === (current?.revision ?? 0)) return null;
        await store.saveProcessPleadingDraft!({
          caseId,
          caseDataKey,
          keyVersion,
          draft: next,
          expectedRevision: current?.revision ?? 0
        });
        const version = latestDraftVersion(next)?.version ?? 0;
        return version > before ? { version, checkpoint } : null;
      });
    } catch {
      // The step stays committed; the draft keeps its previous version.
      return null;
    }
  }

  // A pleading over one answer (its block ends with "=== CIĄG DALSZY ==="): the rest asked for
  // in the same step, each round through the same gates; the answer then holds the whole block.
  async function completePleadingAnswer(
    request: SessionExecutionRequest,
    result: SessionExecutionResponse
  ): Promise<SessionExecutionResponse> {
    if (!result.answer || !request.processWorkflowContext || !writesPleading(request.processWorkflowContext.checkpoint)) return result;
    const first = pleadingStepText(result.answer, null);
    if (first.kind !== "PARTIAL") return result;
    let written = first.text;
    let tail = "";
    for (let round = 1; round <= PLEADING_CONTINUATIONS_MAX; round += 1) {
      request.onStep?.("PREPARE", `pismo: dalszy ciąg, runda ${round}`);
      const next = await options.sessionExecutor!.execute({ ...request, query: `${request.query}\n\n${pleadingContinuationPrompt(written, round)}` });
      if (next.status !== "DRAFT_PRESENTABLE" || !next.answer) break;
      const piece = pleadingStepText(next.answer, null);
      if (piece.kind !== "PARTIAL" && piece.kind !== "FULL") break;
      written = `${written}\n\n${piece.text}`;
      if (piece.kind === "FULL") {
        tail = next.answer.slice(next.answer.lastIndexOf(PLEADING_END) + PLEADING_END.length).trim();
        const start = result.answer.lastIndexOf(PLEADING_START);
        // In place: the result's internal validation record stays with it.
        result.answer = `${result.answer.slice(0, start)}${PLEADING_START}\n${written}\n${PLEADING_END}${tail ? `\n\n${tail}` : ""}`;
        return result;
      }
    }
    return result;
  }

  function hasFirmWorkspace(res: Response): boolean {
    try {
      return Boolean(options.caseAccessService?.getFirmKnowledgeWorkspace(responseAuthContext(res)));
    } catch {
      return false;
    }
  }

  // The document the thread is drafting: named in this message, or - for a stage of a
  // pipeline ("kontynuuj", "zatwierdzam", "popraw") - in an earlier message of the thread.
  function draftingKind(query: string, documentType?: GenerationDocumentType) {
    const text = parseSkillSelectionEnvelope(query).query;
    const latest = latestUserTurn(text);
    return (
      draftingTarget(latest, documentType) ??
      (latest.length < 300 && PIPELINE_CONTINUATION.test(latest) ? draftingTarget(threadUserText(text)) : null)
    );
  }

  // The firm's default template for the document the message asks to draft (none
  // picked by the user): used as a firm template and, for a file, as its style.
  async function firmDefaultTemplate(
    res: Response,
    query: string,
    documentType?: GenerationDocumentType
  ): Promise<{ templateId: string; filename: string; kind: string } | null> {
    if (!options.sharedTemplateStore || !options.caseAccessService) return null;
    const kind = draftingKind(query, documentType);
    if (!kind) return null;
    try {
      const firm = options.caseAccessService.getFirmKnowledgeWorkspace(responseAuthContext(res));
      if (!firm) return null;
      options.caseAccessService.assertAccess(responseAuthContext(res), firm.caseId, "READ");
      const template = defaultTemplateFor(await options.sharedTemplateStore.listTemplates(), kind);
      return template ? { templateId: template.templateId, filename: template.filename, kind } : null;
    } catch {
      return null;
    }
  }

  // Checked while the user picks files: do they fit the chosen model?
  app.post("/api/sessions/document-fit", async (req, res) => {
    const attachments = parseDocumentAttachments(req.body?.attachments, MAX_PICKED_DOCUMENTS);
    const firmTemplates = parseFirmTemplates(req.body?.firmTemplates);
    const model = typeof req.body?.model === "string" ? req.body.model.trim() : "";
    const provider = typeof req.body?.provider === "string" ? req.body.provider : "";
    if (attachments === null || firmTemplates === null || !model || model.length > 200) {
      res.status(400).json({ error: "INVALID_DOCUMENT_FIT_REQUEST" });
      return;
    }
    const localWindow = options.modelCatalog.localContextWindow?.(model);
    const limit = localWindow !== undefined ? LOCAL_MAX_DOCUMENT_ATTACHMENTS : MAX_DOCUMENT_ATTACHMENTS;
    const count = attachments.length + firmTemplates.length;
    if (count === 0 || count > limit) {
      res.json({ limit, local: localWindow !== undefined, count, estimate: null });
      return;
    }
    try {
      const firmCaseId = options.caseAccessService
        ?.getFirmKnowledgeWorkspace(responseAuthContext(res))
        ?.caseId;
      // Only an estimate of the context: nothing is sent.
      const picked = await resolveSelectedAttachments(res, attachments, firmTemplates, firmCaseId, undefined, false);
      if (!picked) return;
      const charsPerToken = localWindow !== undefined
        ? options.modelCatalog.localTokenCharsPerToken?.(model)
        : undefined;
      res.json({
        limit,
        local: localWindow !== undefined,
        count,
        estimate: estimateDocumentFit({
          attachments: picked,
          modelContextTokens: localWindow ?? options.modelCatalog.hostedContextWindow?.(provider, model) ?? HOSTED_CONTEXT_TOKENS[provider] ?? 128_000,
          ...(charsPerToken ? { tokenCharsPerToken: charsPerToken } : {})
        })
      });
    } catch (error) {
      if (!sendAuthError(res, error) && !sendCaseAccessError(res, error)) {
        res.status(422).json({ error: "DOCUMENT_FIT_FAILED" });
      }
    }
  });

  // "Zatrzymaj": the running turn of an execution id, stopped by its owner only.
  app.post("/api/sessions/cancel/:executionId", (req, res) => {
    const entry = executionStops.get(String(req.params.executionId ?? ""));
    if (!entry || entry.owner !== draftOwner(res)) {
      res.status(404).json({ error: "EXECUTION_NOT_FOUND" });
      return;
    }
    entry.controller.abort();
    res.json({ cancelled: true });
  });
  app.get("/api/usage/me", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ months: usageSummary(usageAccount(res)) });
  });
  app.get("/api/usage/case/:caseId", (req, res) => {
    res.set("Cache-Control", "no-store");
    const limit = req.query.provider === "anthropic" ? accountLimit("anthropic") : null;
    res.json({ ...caseUsage(usageAccount(res), String(req.params.caseId ?? "")), ...(limit ? { limit } : {}) });
  });
  // What a short answer and a full analysis usually take on this account and model (its own last answers).
  app.get("/api/usage/estimate", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(scopeEstimates(usageAccount(res), String(req.query.provider ?? ""), String(req.query.model ?? "")));
  });
  app.post("/api/sessions/execute", express.json({ limit: "32mb" }), metered, stoppable, async (req, res) => {
    // The interface language: every model call of this request answers in it.
    enterAnswerLanguage(parseAnswerLanguage(req.get("X-Lex-Language")));
    holdJurisdiction();
    if (keepAliveRequested(req)) keepResponseAlive(res);
    if (!options.sessionExecutor) {
      res.status(503).json({
        error: "SESSION_EXECUTION_UNAVAILABLE"
      });
      return;
    }

    const request = parseSessionRequest(req.body);
    const attachments =
      parseDocumentAttachments(
        req.body?.attachments,
        MAX_PICKED_DOCUMENTS
      );
    const knowledge =
      parseSessionKnowledgeRequest(
        req.body?.knowledge
      );
    const firmTemplates =
      parseFirmTemplates(
        req.body?.firmTemplates
      );
    if (
      !request ||
      attachments === null ||
      knowledge === null ||
      firmTemplates === null
    ) {
      res.status(400).json({
        error: "INVALID_SESSION_REQUEST"
      });
      return;
    }
    // An interjection the chat queued during a running step goes after its step message: the step is
    // routed by its own words, the interjection becomes its own element of the step (workflow-interjection.ts).
    const markedInterjection = knowledge.caseId ? splitMarkedInterjection(request.query) : null;
    if (markedInterjection) request.query = markedInterjection.query;
    // What the server did instead of refusing (a fallback, a step closed as a draft, a step not
    // saved): at the head of the answer and in workflowNotices (workflow-lane.ts, workflow-step-close.ts).
    const workflowNotices: string[] = [];
    const localModel =
      options.modelCatalog.localContextWindow?.(request.model) !== undefined;
    const documentLimit = localModel
      ? LOCAL_MAX_DOCUMENT_ATTACHMENTS
      : MAX_DOCUMENT_ATTACHMENTS;
    // "Napisz umowę najmu" without a picked template: the firm's default for umowa.
    const appliedTemplate =
      firmTemplates.length === 0 && !localModel ? await firmDefaultTemplate(res, request.query) : null;
    if (appliedTemplate) firmTemplates.push(appliedTemplate.templateId);
    // Drafting a document: the firm's rules and know-how are part of the material
    // (a hosted model; the user's selection of firm files still applies).
    if (
      !localModel &&
      !knowledge.includeFirm &&
      options.caseKnowledgeSearch &&
      draftingKind(request.query) &&
      hasFirmWorkspace(res)
    ) {
      knowledge.includeFirm = true;
    }
    // Over the limit: the first documents go whole; the rest of this case's files are searched
    // (only those files, only this case) for the passages nearest the question; the others are
    // left out. Said at the head of the answer, not a refusal.
    const overflowCaseDocuments = new Set<string>();
    // The case search reads clear text: only for a user who may see it (as the case search below).
    const searchableOverflow = (): boolean => {
      if (!options.caseKnowledgeSearch || !options.caseAccessService || !knowledge.caseId) return false;
      try {
        return options.caseAccessService.openCase(responseAuthContext(res), knowledge.caseId).canReidentify;
      } catch {
        return false;
      }
    };
    if (attachments.length + firmTemplates.length > documentLimit) {
      const left = attachments.length + firmTemplates.length - documentLimit;
      firmTemplates.splice(documentLimit);
      const overflow = attachments.splice(Math.max(0, documentLimit - firmTemplates.length));
      for (const selection of overflow) {
        const owner = selection.caseId || documentCaseIds.get(selection.documentId);
        if (knowledge.caseId && owner === knowledge.caseId && searchableOverflow()) overflowCaseDocuments.add(selection.documentId);
      }
      workflowNotices.push(ATTACHMENT_NOTICES.overLimit(documentLimit, left, overflowCaseDocuments.size));
    }
    const skippedAttachments: SkippedAttachment[] = [];

    if (
      knowledge.caseId
    ) {
      request.accountSessionKey =
        knowledge.caseId;
      if (await caseWithoutAnonymization(responseAuthContext(res), knowledge.caseId)) request.clearText = true;
    }

    // Document aliases restored locally (the live draft, the court of a party's address).
    if (options.documentService?.deanonymize) {
      const documentService = options.documentService;
      request.restoreDocumentToken = (documentId, sourceToken) =>
        documentService.deanonymize!(documentId, sourceToken);
    }
    const executionId =
      String(
        req.get("x-lex-execution-id") ?? ""
      );
    const reportProgress = trackExecution(req, res);
    if (reportProgress) {
      const owner =
        draftOwner(res);
      request.onStep = reportProgress;
      request.onStep("PREPARE", "przygotowanie wiadomości");
      request.onDraft = (text) => {
        const entry =
          executionDrafts.get(
            executionId
          );
        if (entry && entry.owner === owner) {
          entry.text =
            text.slice(-EXECUTION_DRAFT_MAX_CHARS);
          entry.updatedAt = Date.now();
        }
      };
    }

    // Server mode: the admin's live view of turns gets the stage and the skill only.
    const observeTurn = res.locals.lexTurnObserver as ((phase: ExecutionPhase, skill: string) => void) | undefined;
    if (observeTurn) {
      const reportStep = request.onStep;
      request.onStep = (phase, detail, options) => {
        if (options?.advance !== false) observeTurn(phase, request.primarySkill);
        reportStep?.(phase, detail, options);
      };
    }

    // A correction of a closed step of the case's workflow ("pominąłeś świadka w mapie faktów",
    // "wróć do Przejścia I", "chodziło o 15 000 zł"): the step it names (else the step establishing
    // the facts, else the last closed one) and every later one open again before the turn (CP-GATE
    // §7.2), the workflow is pinned to the turn and the step runs with the command as its own element.
    // Before: the next step went on, and a changed fact was only acknowledged (turn-gate.ts).
    let pleadingEdit: Parameters<typeof draftEditedResponse>[1] | null = null;
    // A language remark to the letter ("zamiast „pozwny” wpisz „pozwany”"): a replacement it names is made in the
    // saved draft at once (the user's minor version, workspace-routes.ts); at a CP-ATAK waiting for its
    // confirmation other remarks are kept for the next step that writes the text, the attack is not run again.
    const editPleadingLanguage = async (key: { caseId: string; caseDataKey: Buffer; keyVersion: number }, state: ProcessPleadingState, message: string): Promise<boolean> => {
      const store = options.processWorkflowStore;
      if (!store?.getProcessPleadingDraft || !store.saveProcessPleadingDraft || !["W2", "W3", "FINAL"].includes(state.stage) || !languageRemark(message)) return false;
      const draft = await store.getProcessPleadingDraft(key);
      const latest = latestDraftVersion(draft);
      if (!draft || !latest) return false;
      const replaced = replaceInDraft(latest.text, message);
      if (replaced) {
        const next = appendDraftVersion(draft, { text: replaced.text, source: "USER", stage: state.stage, change: "MINOR" });
        await store.saveProcessPleadingDraft({ ...key, draft: next, expectedRevision: draft.revision });
        const version = latestDraftVersion(next)!.version;
        const made = replaced.made.map(({ from, to, count }) => `„${from}” → „${to}”${count > 1 ? ` (wystąpienia: ${count})` : ""}`).join("; ");
        pleadingEdit = {
          caseId: key.caseId,
          state,
          answer: `Poprawiłem w projekcie pisma: ${made}. Zapisałem wersję ${version}. To poprawka językowa, więc wykonane kroki pozostają zamknięte. Praca idzie dalej od bieżącego kroku.`,
          draftWritten: { version, checkpoint: draft.versions.map((item) => item.checkpoint).filter(Boolean).at(-1) ?? "CP-ATAK" }
        };
        return true;
      }
      const next = state.pendingCheckpoint === "CP-ATAK" ? nextTextStep(state) : null;
      if (!next) return false;
      const kept = draft.remarks?.checkpoint === next ? `${draft.remarks!.text}\n${message.trim()}` : message.trim();
      await store.saveProcessPleadingDraft({ ...key, draft: withDraftRemarks(draft, next, kept), expectedRevision: draft.revision });
      pleadingEdit = {
        caseId: key.caseId,
        state,
        answer: `Zapisałem uwagę językową. Wprowadzi ją następny krok („${stepName(next) ?? next}”), a przegląd projektu nie zaczyna się od nowa.`,
        draftWritten: null
      };
      return true;
    };
    const reviseCaseWorkflow = async (
      caseId: string,
      message: string
    ): Promise<{ workflow: RevisionWorkflow; revision: WorkflowRevision; reopened: string[] } | null> => {
      const access = options.caseAccessService;
      if (!access || !message.trim()) return null;
      try {
        const actor = responseAuthContext(res);
        const view = access.openCase(actor, caseId);
        return await access.withCaseDataKey(actor, caseId, "WRITE", async (caseDataKey) => {
          const key = { caseId, caseDataKey, keyVersion: view.keyVersion };
          type Found = { workflow: RevisionWorkflow; closed: string[]; updatedAt: string; pending: string | null; reopen: (revision: WorkflowRevision) => Promise<unknown> };
          const found: Found[] = [];
          const court = await options.courtAnalysisWorkflowStore?.getCourtAnalysisState(key);
          if (court) found.push({ workflow: "COURT_ANALYSIS_V1", closed: court.closedCheckpoints, updatedAt: court.updatedAt, pending: null, reopen: (r) => options.courtAnalysisWorkflowStore!.saveCourtAnalysisState({ ...key, state: reopenCourtAnalysisFrom(court, r.checkpoint as RevisedCourtCheckpoint), expectedRevision: court.revision }) });
          const chronology = await options.chronologyWorkflowStore?.getChronologyState(key);
          if (chronology) found.push({ workflow: "CHRONOLOGY_V1", closed: chronology.closedCheckpoints, updatedAt: chronology.updatedAt, pending: null, reopen: (r) => options.chronologyWorkflowStore!.saveChronologyState({ ...key, state: reopenChronologyFrom(chronology, r.checkpoint as RevisedChronologyCheckpoint), expectedRevision: chronology.revision }) });
          const contract = await options.contractWorkflowStore?.getContractAnalysisState(key);
          if (contract) found.push({ workflow: "CONTRACT_ANALYSIS_V1", closed: contract.closedCheckpoints, updatedAt: contract.updatedAt, pending: null, reopen: (r) => options.contractWorkflowStore!.saveContractAnalysisState({ ...key, state: reopenContractFrom(contract, r.checkpoint as RevisedContractCheckpoint), expectedRevision: contract.revision }) });
          for (const workflowId of ["EVIDENCE_ANALYSIS_V1", "WITNESS_QUESTIONING_V1"] as const) {
            const ordered = await options.orderedCaseWorkflowStore?.getOrderedCaseWorkflowState({ ...key, workflowId });
            if (ordered) found.push({ workflow: workflowId, closed: ordered.closedCheckpoints, updatedAt: ordered.updatedAt, pending: null, reopen: (r) => options.orderedCaseWorkflowStore!.saveOrderedCaseWorkflowState({ ...key, workflowId, state: reopenOrderedCaseFrom(ordered, r.checkpoint), expectedRevision: ordered.revision }) });
          }
          const process = await options.processWorkflowStore?.getProcessPleadingState(key);
          if (process && process.stage !== "CG_ACCEPTANCE") {
            const closed = PROCESS_PLEADING_CHECKPOINTS.filter((checkpoint) => process.checkpoints[checkpoint] === "CLOSED" || process.checkpoints[checkpoint] === "PENDING_CONFIRMATION");
            found.push({ workflow: "PROCESS_PLEADING_V1", closed, updatedAt: process.updatedAt, pending: process.pendingCheckpoint, reopen: (r) => options.processWorkflowStore!.saveProcessPleadingState({ ...key, state: reopenProcessPleadingFrom(process, r.checkpoint as AheadCheckpoint, `poprawka użytkownika: ${r.text}`), expectedRevision: process.revision }) });
          }
          // The workflow the case worked on last.
          const latest = found.filter((item) => item.closed.length > 0).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
          if (!latest) return null;
          if (process && latest.workflow === "PROCESS_PLEADING_V1" && (await editPleadingLanguage(key, process, message))) return null;
          const revision = workflowRevision(latest.workflow, message, latest.closed);
          if (!revision) return null;
          // The step waiting for its confirmation is revised by the pleading's own reply (pleadingChatReply);
          // only an earlier step named by the command opens the pleading again from there.
          if (latest.pending && (revision.basis !== "NAMED" || revision.checkpoint === latest.pending)) return null;
          const reopened = reopenedSteps(latest.workflow, revision, latest.closed);
          await latest.reopen(revision);
          // The command is kept with the reopened steps at once: a turn that fails after this left the steps
          // open and the command lost, so the next "Kontynuuj" ran them without it.
          if (options.caseMemoryStore) {
            const memory = await options.caseMemoryStore.getCaseMemory(key);
            await options.caseMemoryStore.saveCaseMemory({
              ...key,
              work: recordCaseWork(memory.work ?? [], { now: new Date().toISOString(), interjections: [revisionLabel(revision, WORKFLOW_NAMES[latest.workflow], reopened)] })
            });
          }
          return { workflow: latest.workflow, revision, reopened };
        });
      } catch (error) {
        console.error("WORKFLOW_REVISION_FAILED", (error as Error).message);
        return null;
      }
    };
    const caseWorkflowUnderWay = async (caseId: string): Promise<"PLEADING" | "OTHER" | null> => {
      const access = options.caseAccessService;
      if (!access) return null;
      try {
        const actor = responseAuthContext(res);
        const view = access.openCase(actor, caseId);
        return await access.withCaseDataKey(actor, caseId, "READ", async (caseDataKey) => {
          const key = { caseId, caseDataKey, keyVersion: view.keyVersion };
          const pleading = await options.processWorkflowStore?.getProcessPleadingState(key);
          if (pleading && pleading.stage !== "FINAL") return "PLEADING";
          const running = (state: { stage?: string; status?: string; closedCheckpoints: readonly string[] } | null | undefined): boolean =>
            Boolean(state && state.stage !== "COMPLETE" && state.status !== "COMPLETE" && state.closedCheckpoints.length > 0);
          if (running(await options.courtAnalysisWorkflowStore?.getCourtAnalysisState(key))) return "OTHER";
          if (running(await options.chronologyWorkflowStore?.getChronologyState(key))) return "OTHER";
          if (running(await options.contractWorkflowStore?.getContractAnalysisState(key))) return "OTHER";
          for (const [workflowId] of ORDERED_CONTINUATION_SKILLS) {
            const ordered = await options.orderedCaseWorkflowStore?.getOrderedCaseWorkflowState({ ...key, workflowId });
            // "ok" to the ready witness questions orders none of the optional steps.
            if (running(ordered) && !witnessStepsRemaining(ordered!).length) return "OTHER";
          }
          return null;
        });
      } catch {
        return null;
      }
    };
    const attachDocumentToEdit = async (caseId: string, message: string): Promise<void> => {
      const access = options.caseAccessService;
      const search = options.caseKnowledgeSearch as Pick<LocalCaseKnowledgeSearch, "listDocuments"> | undefined;
      if (!access || !search?.listDocuments) return;
      try {
        const actor = responseAuthContext(res);
        const view = access.openCase(actor, caseId);
        if (!view.canReidentify) return;
        await access.withCaseDataKey(actor, caseId, "ANALYZE", async (caseDataKey) => {
          const key = { caseId, caseDataKey, keyVersion: view.keyVersion };
          const uploads = (await options.secureCaseUploadStore?.listUploads(key).catch(() => [])) ?? [];
          // A document's id is the hash of its file: the file's name and date from the uploads.
          const files = new Map<string, { filename: string; at: string }>(uploads.flatMap((upload) =>
            [{ sha256: upload.sha256, filename: upload.filename }, ...upload.extracted.map((entry) => ({ sha256: entry.sha256, filename: entry.relativePath.split("/").at(-1)! }))].map((file) => [`doc_${file.sha256.slice(0, 24)}`, { filename: file.filename, at: upload.storedAt }] as const)
          ));
          const documents = await search.listDocuments({ ...key, headChars: 24_000 });
          const reviewed = localModel ? null : new Set((await search.listDocuments({ ...key, reviewedOnly: true })).map((item) => item.documentId));
          const candidates: EditCandidate[] = documents.filter((item) => item.head).map((item) => ({
            id: item.documentId,
            source: "FILE",
            filename: files.get(item.documentId)?.filename ?? item.documentId,
            at: files.get(item.documentId)?.at ?? "",
            gaps: hasGaps(item.head!),
            kind: classifyDocument({ text: item.head! })
          }));
          // Files the application made in this case, with their data restored; read as a pasted text is.
          const generated = new Map<string, string>();
          if (options.officeEditor && options.secureCaseArtifactStore) {
            const made = (await options.secureCaseArtifactStore.listArtifacts(key).catch(() => []))
              .filter((item) => item.sensitivity === "CLEAR_PII" && /\.(?:docx|odt)$/iu.test(item.filename) && item.bytes <= 8 * 1024 * 1024)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 6);
            for (const item of made) {
              const data = await options.secureCaseArtifactStore.readArtifact({ ...key, artifactId: item.artifactId, maxBytes: 8 * 1024 * 1024 });
              try {
                const text = templateText(await options.officeEditor.read(data, item.mediaType)).trim();
                if (!text) continue;
                generated.set(item.artifactId, text);
                candidates.push({ id: item.artifactId, source: "GENERATED", filename: item.filename, at: item.createdAt, gaps: hasGaps(text), kind: classifyDocument({ text: text.slice(0, 12_000) }) });
              } catch (error) {
                console.error("EDIT_TARGET_READ_FAILED", error instanceof Error ? error.message : String(error));
              } finally {
                data.fill(0);
              }
            }
          }
          const { targets, others } = editTargets(message, candidates);
          const usable = targets.filter((item) => item.source === "GENERATED" || !reviewed || reviewed.has(item.id)).slice(0, localModel ? 1 : targets.length);
          const waiting = targets.filter((item) => item.source === "FILE" && reviewed && !reviewed.has(item.id));
          if (waiting.length) workflowNotices.push(ATTACHMENT_NOTICES.editUnreviewed(waiting.map((item) => item.filename)));
          if (!usable.length) {
            // The file may be one whose reading the user has not finished: no document of it yet.
            const read = new Set(documents.map((document) => document.documentId));
            const unread = uploads.filter((upload) => !upload.archive && !read.has(`doc_${upload.sha256.slice(0, 24)}`)).map((upload) => upload.filename);
            if (!waiting.length && unread.length) workflowNotices.push(ATTACHMENT_NOTICES.editUnread(unread));
            return;
          }
          for (const item of usable) {
            const chunks = documents.find((document) => document.documentId === item.id)?.chunks ?? 0;
            if (item.source === "FILE") attachments.push({ caseId, documentId: item.id, chunkIndices: Array.from({ length: Math.min(32, chunks) }, (_, at) => at + 1) });
            else request.query = `${request.query}\n\nPISMO DO ZMIANY (plik przygotowany wcześniej w tej sprawie):\n\n${generated.get(item.id)!}`;
          }
          const made = usable.filter((item) => item.source === "GENERATED").map((item) => item.kind);
          if (made.length) {
            request.auxiliaryText ??= message;
            request.editedDocuments = made;
          }
          workflowNotices.push(ATTACHMENT_NOTICES.editTargets(usable.map((item) => item.filename), others));
          request.onStep?.("PREPARE", `pismo do zmiany z akt sprawy (${usable.length})`);
        });
      } catch (error) {
        // The message goes on without it: the case tools can still read the file.
        console.error("EDIT_TARGET_FAILED", error instanceof Error ? error.message : String(error));
      }
    };
    const revisionAhead = knowledge.caseId ? await reviseCaseWorkflow(knowledge.caseId, latestUserMessage(parseSkillSelectionEnvelope(request.query).query)) : null;
    if (pleadingEdit) {
      res.json(draftEditedResponse(request, pleadingEdit));
      return;
    }
    if (revisionAhead) request.onStep?.("PREPARE", `poprawka użytkownika: krok „${revisionAhead.revision.label}” wykonywany ponownie`);
    // "Popraw pozew", "uzupełnij braki" with no file sent and no letter in the conversation: the document
    // of the case it means goes whole, as if the user had attached it (edit-target.ts). A letter whose
    // workflow is under way is changed there.
    {
      const thread = parseSkillSelectionEnvelope(request.query).query;
      const editMessage = request.auxiliaryText ?? latestUserMessage(thread);
      const inConversation = () => conversationDocument(thread) !== null;
      if (
        attachments.length === 0 && knowledge.caseId && knowledge.includeCase && !revisionAhead && editMessage.length < 1_500 && wantsStoredDocument(editMessage) &&
        (pointsAtFiles(editMessage) || (!inConversation() && (await caseWorkflowUnderWay(knowledge.caseId)) === null))
      ) await attachDocumentToEdit(knowledge.caseId, editMessage);
    }
    // A part of a long letter asked for in a case ("Popraw część 3 z 3."): legal work of that
    // letter, never the conversational lane (the router read the short message as non-legal).
    const partRequest =
      Boolean(knowledge.caseId) && namesDocumentPart(latestUserMessage(parseSkillSelectionEnvelope(request.query).query));
    // "a" / "tak" / "ok" / "daj mi dokument" in a thread pinned to the pleading pipeline answers its
    // question (start, a step's checkpoint box), not small talk: the step's answer ends with the
    // checkpoint frame, so the trivial gate would not see the assistant's question.
    const pleadingReply =
      Boolean(knowledge.caseId) &&
      parseSkillSelectionEnvelope(request.query).manualSkills.includes("pisma-procesowe-v3") &&
      (pleadingChatReply(latestUserMessage(parseSkillSelectionEnvelope(request.query).query)) !== null ||
        bareRefusal(latestUserMessage(parseSkillSelectionEnvelope(request.query).query)) ||
        reopensDraft(latestUserMessage(parseSkillSelectionEnvelope(request.query).query)));
    // "ok" / "dobrze" in a case with a workflow under way is its "Kontynuuj", not small talk: the trivial
    // gate came first and the step never ran (live test 2026-12-22).
    const goAheadTo =
      knowledge.caseId && isBareGoAhead(latestUserMessage(parseSkillSelectionEnvelope(request.query).query)) ? await caseWorkflowUnderWay(knowledge.caseId) : null;
    const stepGoAhead = goAheadTo !== null;
    // From here on the message is "Kontynuuj": the engine and the session have their own small-talk
    // gates, which closed the step with "Przyjąłem" instead of its work (live test 2026-12-22).
    // A pleading's step reads the reply itself ("tak" confirms the checkpoint and is quoted to the next step).
    if (goAheadTo === "OTHER") {
      const said = latestUserMessage(parseSkillSelectionEnvelope(request.query).query).trim();
      const at = request.query.lastIndexOf(said);
      request.query = `${request.query.slice(0, at)}Kontynuuj${request.query.slice(at + said.length)}`;
      if (request.auxiliaryText !== undefined && request.auxiliaryText.trim() === said) request.auxiliaryText = "Kontynuuj";
    }
    const trivialChat =
      !partRequest &&
      !stepGoAhead &&
      !pleadingReply &&
      !revisionAhead &&
      (applyTrivialChatGate(
        options.registry,
        request,
        attachments.length + firmTemplates.length
      ) ||
      applyFactCorrectionGate(options.registry, request) ||
      applyNonLegalChatGate(
        options.registry,
        request,
        attachments.length + firmTemplates.length,
        Boolean(knowledge.caseId && knowledge.includeCase)
      ));
    // Entry gate: how much of the legal system this message needs.
    const entryEnvelope =
      parseSkillSelectionEnvelope(request.query);
    const complexity =
      assessMatterComplexity({
        query: entryEnvelope.query,
        attachmentCount:
          attachments.length + firmTemplates.length,
        workflowPinned:
          !trivialChat &&
          (
            entryEnvelope.workflowExecutionSkill !== null ||
            entryEnvelope.manualSkills.length > 0
          )
      });
    request.matterComplexity = complexity;
    const localSimple =
      complexity.level === "SIMPLE" &&
      request.model.startsWith("local/");
    if (trivialChat || localSimple) {
      // No case passages for a greeting; for a simple question on a local
      // model they would cost minutes of prompt reading (selected files
      // still make the matter STANDARD).
      knowledge.includeCase = false;
      knowledge.includeFirm = false;
    }
    request.onStep?.(
      "PREPARE",
      `ocena sprawy: ${describeMatterComplexity(complexity)}`
    );
    request.onStep?.(
      "ROUTING",
      trivialChat
        ? "krótkie polecenie lub pytanie bez kwestii prawnej: bez skilli prawnych i workflow"
        : request.primarySkill === "AUTO"
          ? "prawny-router-v3: wybór dziedziny"
          : `wybrany skill ${request.primarySkill}`
    );
    if (
      !trivialChat &&
      !(await resolveAutoPrimarySkill(
        request,
        res,
        attachments.length,
        {
          allowModelSelection: true,
          allowConversational: !partRequest,
          onRoutingFallback: (notice) => workflowNotices.push(notice)
        }
      ))
    ) {
      return;
    }

    const route = routing.validate(request.primarySkill);
    if (!route.valid) {
      res.status(422).json({
        error: "INVALID_ROUTE",
        reason: route.reason
      });
      return;
    }

    if (options.authService) {
      const actor =
        responseAuthContext(res);

      // The guide pinned in the chat's envelope (the route is a DR then) as the only
      // executive skill runs LEGAL_GUIDE_V1 too and needs its session state (E2E: 422).
      const pinnedExecutive = parseSkillSelectionEnvelope(request.query).manualSkills.filter(
        (name) => !isDomainSkill(name) && name !== "prawny-router-v3" && name !== activeJurisdictionPack() && name !== "shared"
      );
      if (
        request.primarySkill ===
          "przewodnik-prawny-v2" ||
        (pinnedExecutive.length === 1 && pinnedExecutive[0] === "przewodnik-prawny-v2")
      ) {
        if (
          !options.guideSessionStore
        ) {
          res.status(503).json({
            error:
              "GUIDE_SESSION_STATE_UNAVAILABLE"
          });
          return;
        }
        const guideSessionId = actor.session.sessionId;
        const turn = guideTurn({
          sessionId: guideSessionId,
          audience: request.mode,
          query: parseSkillSelectionEnvelope(request.query).query,
          documents: attachments.length > 0,
          stored: options.guideSessionStore.get(guideSessionId),
          storedSetByUser: options.guideSessionStore.setByUser(guideSessionId)
        });
        const guide = options.guideSessionStore.adopt(turn.state);
        request.guideContext = {
          revision:
            guide.revision,
          audience:
            guide.audience,
          interactionMode:
            guide
              .interactionMode,
          rawAnalysis:
            guide.rawAnalysis,
          step: guide.step,
          instruction: turn.instruction,
          guidedQuestionIndex:
            guide
              .guidedQuestionIndex,
          pendingIrreversibleAction:
            guide
              .pendingIrreversibleAction
              ? {
                  ...guide
                    .pendingIrreversibleAction
                }
              : null
        };
      }
    }

    try {
      const caseAllowsReidentification = (): boolean =>
        !options.caseAccessService || !knowledge.caseId ||
        options.caseAccessService.openCase(responseAuthContext(res), knowledge.caseId).canReidentify;
      if (!caseAllowsReidentification()) {
        knowledge.includeCase = false;
        delete request.restoreDocumentToken;
      }
      const sessionAttachments:
        SessionDocumentAttachment[] = [];
      // The firm workspace: its documents are firm material, not case files.
      const firmCaseId =
        attachments.length > 0 || firmTemplates.length > 0
          ? options.caseAccessService
              ?.getFirmKnowledgeWorkspace(responseAuthContext(res))
              ?.caseId
          : undefined;

      const selectedAttachments =
        await resolveSelectedAttachments(
          res,
          attachments,
          firmTemplates,
          firmCaseId,
          evidencePolicyFor(req.body?.evidenceImages, request.model),
          !localModel,
          skippedAttachments
        );
      if (!selectedAttachments) return;
      if (skippedAttachments.length) workflowNotices.push(ATTACHMENT_NOTICES.skipped(skippedAttachments, attachments.length));
      sessionAttachments.push(...selectedAttachments);
      const caseFileDocuments = new Set<string>();
      const canRestoreDocument = (documentId: string): boolean => {
        if (!options.caseAccessService) return true;
        if (!caseAllowsReidentification()) return false;
        const sources = sessionAttachments.filter((item) => item.documentId === documentId);
        if (!sources.length) return caseFileDocuments.has(documentId);
        return sources.every((item) => item.caseId &&
          options.caseAccessService!.openCase(responseAuthContext(res), item.caseId).canReidentify);
      };
      const restoreToken = request.restoreDocumentToken;
      if (restoreToken) request.restoreDocumentToken = (documentId, token) =>
        canRestoreDocument(documentId) ? restoreToken(documentId, token) : token;

      if (
        knowledge.includeCase ||
        knowledge.includeFirm ||
        overflowCaseDocuments.size > 0
      ) {
        if (
          !options.caseAccessService ||
          !options.caseKnowledgeSearch
        ) {
          res.status(503).json({
            error:
              "CASE_KNOWLEDGE_UNAVAILABLE"
          });
          return;
        }

        const context =
          responseAuthContext(res);
        const knowledgeSources:
          Array<{
            caseId: string;
            sourceScope:
              | "CASE_KNOWLEDGE"
              | "FIRM_KNOWLEDGE";
            documentIds?: ReadonlySet<string>;
            // The firm's rules: their best passages go first, whatever the question's wording.
            priority?: boolean;
          }> = [];
        let firmPurposeMap = new Map<string, WorkspaceFolderPurpose>();

        if (
          knowledge.includeCase &&
          knowledge.caseId
        ) {
          knowledgeSources.push({
            caseId:
              knowledge.caseId,
            sourceScope:
              "CASE_KNOWLEDGE"
          });
        } else if (overflowCaseDocuments.size > 0 && knowledge.caseId) {
          // The picked files over the limit: searched among themselves, in this case only.
          knowledgeSources.push({ caseId: knowledge.caseId, sourceScope: "CASE_KNOWLEDGE", documentIds: overflowCaseDocuments });
        }

        if (
          knowledge.includeFirm
        ) {
          const firm =
            options.caseAccessService
              .getFirmKnowledgeWorkspace(
                context
              );
          if (!firm) {
            throw new CaseAccessError(
              "CASE_ACCESS_DENIED",
              403
            );
          }
          // Only the picked files and folders and the firm's default folders, never the whole library.
          const firmView = options.caseAccessService.openCase(context, firm.caseId);
          const firmDocuments = options.firmKnowledgeScope
            ? await options.caseAccessService.withCaseDataKey(context, firm.caseId, "ANALYZE", async (caseDataKey) =>
                await options.firmKnowledgeScope!({ caseId: firm.caseId, caseDataKey, keyVersion: firmView.keyVersion, selection: knowledge.firmSelection })
              )
            : new Set<string>();
          const firmPurposes: Map<string, WorkspaceFolderPurpose> = options.firmDocumentPurposes
            ? await options.caseAccessService.withCaseDataKey(context, firm.caseId, "ANALYZE", async (caseDataKey) =>
                await options.firmDocumentPurposes!({ caseId: firm.caseId, caseDataKey, keyVersion: firmView.keyVersion })
              )
            : new Map<string, WorkspaceFolderPurpose>();
          firmPurposeMap = firmPurposes;
          // Templates are filled in, never searched as knowledge; the firm's rules get their own
          // search so they reach every conversation whatever the question's wording.
          const searched = new Set([...firmDocuments].filter((documentId) => !firmPurposes.has(documentId) || firmPurposes.get(documentId) === "CASE_LAW"));
          const rules = new Set([...firmDocuments].filter((documentId) => firmPurposes.get(documentId) === "RULES"));
          request.onStep?.("PREPARE", `know-how kancelarii: ${firmDocuments.size} dokumentów z wybranych i domyślnych folderów`);
          if (rules.size > 0) {
            knowledgeSources.push({ caseId: firm.caseId, sourceScope: "FIRM_KNOWLEDGE", documentIds: rules, priority: true });
          }
          if (searched.size > 0) {
            knowledgeSources.push({
              caseId:
                firm.caseId,
              sourceScope:
                "FIRM_KNOWLEDGE",
              documentIds: searched
            });
          }
        }

        const ranked:
          Array<{
            caseId: string;
            sourceScope:
              | "CASE_KNOWLEDGE"
              | "FIRM_KNOWLEDGE";
            documentId: string;
            chunkIndex: number;
            pageStart: number;
            pageEnd: number;
            score: number;
            text: string;
            priority?: boolean;
          }> = [];

        for (
          const source
          of knowledgeSources
        ) {
          const caseView =
            options.caseAccessService
              .openCase(
                context,
                source.caseId
              );
          if (!caseView.canReidentify) continue;
          const hits =
            await options
              .caseAccessService
              .withCaseDataKey(
                context,
                source.caseId,
                "ANALYZE",
                async (
                  caseDataKey
                ) =>
                  await options
                    .caseKnowledgeSearch!
                    .search({
                      caseId:
                        source.caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      query:
                        request.query,
                      limit:
                        knowledge.limit,
                      reviewedOnly: !localModel,
                      ...(source.documentIds ? { documentIds: source.documentIds } : {})
                    })
              );
          ranked.push(
            ...(source.priority ? hits.slice(0, 2) : hits).map(
              (hit) => ({
                ...hit,
                sourceScope:
                  source.sourceScope,
                ...(source.priority ? { priority: true } : {})
              })
            )
          );
        }

        ranked.sort(
          (left, right) =>
            Number(Boolean(right.priority)) - Number(Boolean(left.priority)) ||
            right.score -
              left.score ||
            left.caseId
              .localeCompare(
                right.caseId
              ) ||
            left.documentId
              .localeCompare(
                right.documentId
              ) ||
            left.chunkIndex -
              right.chunkIndex
        );

        const selected =
          ranked.slice(
            0,
            knowledge.limit
          );
        const grouped =
          new Map<
            string,
            SessionDocumentAttachment
          >();
        const overflowGroups = new Set<string>();

        for (
          const hit
          of selected
        ) {
          const key =
            [
              hit.sourceScope,
              hit.caseId,
              hit.documentId
            ].join(":");
          // A document the message already carries (picked by the user) is not attached a second
          // time: a retrieved passage it lacks joins it (the register read each file twice).
          const carried = sessionAttachments.find(
            (item) => item.documentId === hit.documentId && (item.caseId ?? "") === hit.caseId
          );
          if (carried) {
            if (!carried.chunks.some((chunk) => chunk.index === hit.chunkIndex)) {
              carried.chunks.push({ index: hit.chunkIndex, pageStart: hit.pageStart, pageEnd: hit.pageEnd, text: hit.text });
              carried.chunks.sort((left, right) => left.index - right.index);
            }
            continue;
          }
          // A picked file over the limit (searched among the picked ones) is the user's own choice:
          // not held to the cap on retrieved documents; the passages are still capped (knowledge.limit).
          const pickedOverflow = hit.sourceScope === "CASE_KNOWLEDGE" && overflowCaseDocuments.has(hit.documentId);
          let attachment =
            grouped.get(key);
          if (!attachment) {
            if (
              !pickedOverflow &&
              sessionAttachments.length +
                [...grouped.keys()].filter((item) => !overflowGroups.has(item)).length >=
              4
            ) {
              continue;
            }
            if (pickedOverflow) overflowGroups.add(key);
            const firmPurpose = hit.sourceScope === "FIRM_KNOWLEDGE" ? firmPurposeMap.get(hit.documentId) : undefined;
            attachment = {
              caseId:
                hit.caseId,
              documentId:
                hit.documentId,
              sourceScope:
                hit.sourceScope,
              ...(firmPurpose ? { firmPurpose } : {}),
              chunks: []
            };
            grouped.set(
              key,
              attachment
            );
          }
          attachment.chunks.push({
            index:
              hit.chunkIndex,
            pageStart:
              hit.pageStart,
            pageEnd:
              hit.pageEnd,
            text:
              hit.text
          });
        }

        // Retrieved passages fill what the selected documents leave free.
        sessionAttachments.push(
          ...[...grouped.entries()]
            .filter(([key]) => !overflowGroups.has(key))
            .map(([, attachment]) => attachment)
            .slice(0, Math.max(0, documentLimit - sessionAttachments.length)),
          ...[...grouped.entries()].filter(([key]) => overflowGroups.has(key)).map(([, attachment]) => attachment)
        );
      }

      // A workflow's step continues on the documents its analysis has not read to the end, also when the
      // chat no longer carries them (the case opened again, the application restarted): without them the
      // step only had the file tool, and a pleading went on from half-read files (user, 2026-12-28).
      if (!localModel && knowledge.caseId && options.caseMemoryStore && options.caseAccessService && options.caseKnowledgeSearch && isStepMessage(latestUserMessage(request.query))) {
        try {
          const stepCaseId = knowledge.caseId;
          const caseView = options.caseAccessService.openCase(responseAuthContext(res), stepCaseId);
          const unfinished = await options.caseAccessService.withCaseDataKey(responseAuthContext(res), stepCaseId, "ANALYZE", async (caseDataKey) => {
            const key = { caseId: stepCaseId, caseDataKey, keyVersion: caseView.keyVersion };
            const work = (await options.caseMemoryStore!.getCaseMemory(key)).work ?? [];
            if (!work.some((item) => item.kind === "DOCUMENT_ANALYSIS" && item.status === "OPEN")) return [];
            return unfinishedDocumentSelections(work, await (options.caseKnowledgeSearch as Pick<LocalCaseKnowledgeSearch, "listDocuments">).listDocuments({ ...key, reviewedOnly: true }), new Set(attachments.map((item) => item.documentId)));
          });
          const room = Math.max(0, documentLimit - attachments.length - firmTemplates.length);
          const added = unfinished.length && room
            ? await resolveSelectedAttachments(res, unfinished.slice(0, room).map((item) => ({ ...item, caseId: stepCaseId })), [], firmCaseId, evidencePolicyFor(req.body?.evidenceImages, request.model), true, [])
            : [];
          if (!added) return;
          for (const document of added) {
            // Passages of it found by the search give way to the whole document.
            const passages = sessionAttachments.findIndex((item) => item.documentId === document.documentId);
            if (passages >= 0) sessionAttachments.splice(passages, 1);
            sessionAttachments.push(document);
          }
        } catch (error) {
          console.error("UNFINISHED_DOCUMENTS_ATTACH_FAILED", error instanceof Error ? error.message : String(error));
        }
      }

      // Documents of one case on its shared key: the message is pseudonymized
      // with the same key, so a person has one symbol in the message and in
      // every attached document.
      let sharedMembers: Set<string> | null = null;
      const attachmentCases = [
        ...new Set(
          sessionAttachments
            .map((attachment) => attachment.caseId)
            .filter((value): value is string => Boolean(value) && value !== firmCaseId)
        )
      ];
      // A message of a case's chat with no attachment uses the case key too: the case file keeps its
      // names under that key, and a fresh one would give the same symbols to other persons.
      const keyCaseId = attachmentCases.length === 1 ? attachmentCases[0]! : attachmentCases.length === 0 && knowledge.caseId ? knowledge.caseId : null;
      if (
        keyCaseId &&
        caseAllowsReidentification() &&
        options.caseAccessService &&
        options.documentService?.sharedKeyState
      ) {
        const sharedCaseId = keyCaseId;
        const context = responseAuthContext(res);
        const caseView = options.caseAccessService.openCase(context, sharedCaseId);
        const shared = caseView.canReidentify ? await options.caseAccessService.withCaseDataKey(
          context,
          sharedCaseId,
          "ANALYZE",
          async (caseDataKey) => {
            // Names stored before a morphology fix are read again first (once per case).
            await options.documentService!.refreshPersonForms?.({ caseId: sharedCaseId, caseDataKey, keyVersion: caseView.keyVersion })
              .then((changed) => { if (changed.length) console.warn("PERSON_FORMS_REFRESHED", `case=${sharedCaseId}`, `count=${changed.length}`); })
              .catch((error: unknown) => console.error("PERSON_FORMS_REFRESH_FAILED", error instanceof Error ? error.message : String(error)));
            return await options.documentService!.sharedKeyState!({
              caseId: sharedCaseId,
              caseDataKey,
              keyVersion: caseView.keyVersion
            });
          }
        ) : null;
        // A case key with no document yet still holds the names of the case's chat (extendSharedKey).
        if (shared && (shared.members.size > 0 || shared.snapshot.tokens.length > 0)) {
          request.privacySeed = shared.snapshot;
          sharedMembers = shared.members;
          for (const attachment of sessionAttachments) {
            if (attachment.caseId === sharedCaseId && shared.members.has(attachment.documentId)) {
              attachment.sharedKey = true;
            }
          }
        }
      }

      if (
        sessionAttachments.length >
          0
      ) {
        request.documentAttachments =
          sessionAttachments;
      }

      let longDocument: LongDocumentState | null = null;
      let askedLongPart: number | null = null;
      // The court of the case (courts/case-court.ts): from its memory, else from its documents.
      let caseCourt: CaseCourt | null = null;
      // A long letter in parts (any model, also a short "kontynuuj"): the part asked for, with the
      // plan, the last numbers and the end of the previous part from the case's record.
      if (knowledge.caseId && options.caseMemoryStore && options.caseAccessService) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          const memory = await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "ANALYZE", (caseDataKey) =>
            options.caseMemoryStore!.getCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion })
          );
          longDocument = memory.longDocument ?? null;
          caseCourt = memory.court ?? null;
          const askedPart = longDocument && (!isComplete(longDocument) || longDocument.failed) ? requestedPart(latestUserMessage(request.query), longDocument) : null;
          askedLongPart = askedPart;
          if (longDocument && askedPart) {
            request.query = `${request.query}\n\n${continuationBlock(longDocument, askedPart, longDocument.failed?.k === askedPart ? longDocument.failed.problems : [], { local: localModel })}`;
            request.onStep?.("PREPARE", `długie pismo: część ${askedPart} z ${longDocument.plan.czesci.length}`);
          }
        } catch (error) {
          console.error("CASE_MEMORY_LONG_DOCUMENT_READ_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      // The reasoning effort chosen in the case card (Claude through the account).
      const answerScope = parseAnswerScope(req.body?.answerScope);
      if (answerScope) request.answerScope = answerScope;
      if (req.body?.effort === "low" || req.body?.effort === "medium" || req.body?.effort === "high") request.effort = req.body.effort;
      // The case's fact matrices (task 12.3): read from and written to its encrypted memory, so the
      // next question in the case does not build them again (after a restart or six hours).
      if (knowledge.caseId && options.caseMemoryStore && options.caseAccessService) {
        const caseId = knowledge.caseId;
        const memoryStore = options.caseMemoryStore;
        const access = options.caseAccessService;
        const actor = responseAuthContext(res);
        request.caseMatrixStore = {
          read: async (key) => {
            const caseView = access.openCase(actor, caseId);
            const memory = await access.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
              memoryStore.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
            );
            return memory.factMatrices?.[key]?.value ?? null;
          },
          list: async () => {
            const caseView = access.openCase(actor, caseId);
            const memory = await access.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
              memoryStore.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
            );
            return Object.entries(memory.factMatrices ?? {}).map(([key, entry]) => ({ key, at: entry.at, value: entry.value }));
          },
          write: async (key, value) => {
            const caseView = access.openCase(actor, caseId);
            await access.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
              memoryStore.saveCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion, factMatrix: { key, value } })
            );
          }
        };
        if (options.documentService?.extendSharedKey) {
          const documents = options.documentService;
          request.caseKeyExtend = async (entries) => {
            const caseView = access.openCase(actor, caseId);
            if (!caseView.canReidentify) return new Map();
            return await access.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
              documents.extendSharedKey!({ caseId, caseDataKey, keyVersion: caseView.keyVersion }, entries)
            );
          };
        }
        if (memoryStore.getRecognitionMemory && memoryStore.saveRecognitionMemory) {
          request.recognitionStore = {
            read: async () => {
              const caseView = access.openCase(actor, caseId);
              return await access.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
                memoryStore.getRecognitionMemory!({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
              );
            },
            write: async (content) => {
              const caseView = access.openCase(actor, caseId);
              await access.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
                memoryStore.saveRecognitionMemory!({ caseId, caseDataKey, keyVersion: caseView.keyVersion, content })
              );
            }
          };
        }
        request.casePastedStore = {
          list: async () => {
            const caseView = access.openCase(actor, caseId);
            const memory = await access.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
              memoryStore.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
            );
            return Object.entries(memory.pastedDocuments ?? {}).map(([documentId, item]) => ({ documentId, label: item.label, text: item.text }));
          },
          write: async (document) => {
            const caseView = access.openCase(actor, caseId);
            await access.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
              memoryStore.saveCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion, pastedDocument: document })
            );
          }
        };
        request.caseRegisterStore = {
          read: async () => {
            const caseView = access.openCase(actor, caseId);
            const memory = await access.withCaseDataKey(actor, caseId, "ANALYZE", (caseDataKey) =>
              memoryStore.getCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion })
            );
            return memory.register ?? null;
          },
          write: async (register) => {
            const caseView = access.openCase(actor, caseId);
            await access.withCaseDataKey(actor, caseId, "WRITE", (caseDataKey) =>
              memoryStore.saveCaseMemory({ caseId, caseDataKey, keyVersion: caseView.keyVersion, register })
            );
          }
        };
      }
      // A case's documents name its court (a court's letter, a judgment): found once and kept,
      // the documents of this turn first, then the case's files by a court's head and signature.
      if (knowledge.caseId && options.caseMemoryStore && options.caseAccessService && caseCourt?.zrodlo !== "AKTA" && caseCourt?.zrodlo !== "UZYTKOWNIK") {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          const texts = sessionAttachments
            .filter((attachment) => attachment.caseId === knowledge.caseId)
            .map((attachment) => ({ documentId: attachment.documentId, text: attachment.chunks[0]?.text ?? "" }));
          if (options.caseKnowledgeSearch) {
            const hits = await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "ANALYZE", (caseDataKey) =>
              options.caseKnowledgeSearch!.search({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion, query: "Sąd Rejonowy Sąd Okręgowy Wydział Sygn. akt", limit: 6 })
            );
            texts.push(...hits.map((hit) => ({ documentId: hit.documentId, text: hit.text })));
          }
          const fromFiles = courtOfCaseDocuments(texts);
          if (fromFiles) {
            const found: CaseCourt = { ...fromFiles, zrodlo: "AKTA", at: new Date().toISOString() };
            await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
              options.caseMemoryStore!.saveCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion, court: found })
            );
            caseCourt = found;
          }
        } catch (error) {
          console.error("CASE_COURT_READ_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      if (caseCourt) request.caseCourt = caseCourt;

      // Evidence memory of the matter's thread (checked in ELI by the executor). A local model
      // gets it too, with the register and the summary shortened: without them it knew nothing
      // of the earlier work past its 28k-character window.
      let threadEvidence: ThreadEvidence | null = null;
      let caseWork: CaseWorkItem[] = [];
      // The user asked for the case summary (button): the template goes with the request, the
      // answer is kept in the case memory.
      const overviewAsked = overviewRequested(request.query);
      if (overviewAsked) request.query = queryWithOverviewTemplate(request.query);
      if (knowledge.caseId && !trivialChat && options.caseMemoryStore && options.caseAccessService) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          const memory = await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "ANALYZE", (caseDataKey) =>
            options.caseMemoryStore!.getCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion })
          );
          threadEvidence = memory.evidence ?? null;
          if (threadEvidence) request.threadEvidence = threadEvidence;
          caseWork = memory.work ?? [];
          // Pages an analysis has not read yet go first in the workflow's next step: a long file sent from its
          // first page every step left its end unread to the last one.
          if (isStepMessage(latestUserMessage(request.query))) {
            const unread = caseWork.flatMap((item) =>
              item.kind === "DOCUMENT_ANALYSIS" && item.status === "OPEN" && item.documentId && item.totalPages
                ? [[item.documentId, missingPages(item.totalPages, item.pages ?? [])] as const]
                : []
            );
            if (unread.length) request.unreadPages = Object.fromEntries(unread);
          }
          // References left unverified earlier: the executor verifies them before the answer.
          const openClaims = caseWork
            .filter((item) => item.kind === "OPEN_ISSUE" && item.status === "OPEN" && item.label.startsWith("do weryfikacji w źródle: "))
            .map((item) => item.label.slice("do weryfikacji w źródle: ".length));
          if (openClaims.length) request.openIssueClaims = openClaims.slice(0, 12);
          // What the case already has: the register of work done and open, and the timeline
          // of its chronology (a part of the larger work). Later turns use them, not redo them.
          const timeline = memory.chronology ? chronologyBlock(memory.chronology, request.query) : null;
          const overview = memory.overview && !overviewAsked ? overviewBlock(memory.overview, request.query) : null;
          // The dates the model got with the timeline: the executor checks the answer uses them
          // (an API model keeps nothing between calls; the application gives and supervises it).
          if (memory.chronology) request.caseTimelineDates = [...isoDates(memory.chronology.text)].slice(0, 500);
          const register = caseWorkBlock(caseWork);
          // The court analysis's matrices kept in the case file: the later passes, the report and the
          // pleading work from them also after the conversation is trimmed.
          const matrices = analysisMatricesBlock(memory.analysisMatrices, request.query);
          if (timeline || register || overview || matrices) {
            const block = [register, overview, matrices, timeline].filter(Boolean).join("\n\n");
            request.query = queryWithChronology(
              request.query,
              localModel && block.length > LOCAL_CASE_MEMORY_CHARS
                ? `${block.slice(0, LOCAL_CASE_MEMORY_CHARS)}\n[…dalsza część pamięci sprawy pominięta (model lokalny)]`
                : block
            );
            request.onStep?.(
              "PREPARE",
              [register ? `rejestr prac sprawy (${caseWork.length})` : "", matrices ? "macierze analizy z akt sprawy" : "", timeline ? `oś czasu z ${memory.chronology!.updatedAt.slice(0, 10)}` : ""].filter(Boolean).join(", ")
            );
          }
          // Messages the client left out for the window: replaced with their summary.
          const dropped = droppedMessageCount(request.query);
          if (dropped && options.sessionExecutor.summarizeThread) {
            try {
              request.onStep?.("PREPARE", `streszczenie wcześniejszej części rozmowy (${dropped} wiadomości)`);
              const summarize = options.sessionExecutor.summarizeThread.bind(options.sessionExecutor);
              const result = await summaryForDroppedHistory({
                thread: memory.threadMessages,
                dropped,
                stored: memory.summary ?? null,
                chunkChars: localModel ? LOCAL_SUMMARY_CHUNK_CHARS : SUMMARY_CHUNK_CHARS[request.provider] ?? 120_000,
                now: new Date().toISOString(),
                summarize: (previousSummary, messages) =>
                  summarize({
                    provider: request.provider,
                    model: request.model,
                    ...(request.privacySeed ? { privacySeed: request.privacySeed } : {}),
                    ...(request.clearText ? { clearText: true } : {}),
                    ...(previousSummary ? { previousSummary } : {}),
                    messages,
                    ...(threadEvidence ? { threadEvidence } : {})
                  })
              });
              if (result) {
                if (result.generated) {
                  await options.caseAccessService
                    .withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
                      options.caseMemoryStore!.saveCaseMemory({
                        caseId: knowledge.caseId!,
                        caseDataKey,
                        keyVersion: caseView.keyVersion,
                        summary: result.summary
                      })
                    )
                    .catch((error: unknown) =>
                      process.stderr.write(`CASE_SUMMARY_NOT_SAVED:${error instanceof Error ? error.message : String(error)}\n`)
                    );
                }
                request.query = queryWithSummary(request.query, result.summary);
              }
            } catch (error) {
              // The answer goes on with the client's note instead of the summary.
              if (error instanceof CaseAccessError) throw error;
              process.stderr.write(`CASE_SUMMARY_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
            }
          }
        } catch (error) {
          if (error instanceof CaseAccessError) throw error;
          process.stderr.write(`CASE_MEMORY_NOT_READ:${error instanceof Error ? error.message : String(error)}\n`);
        }
      }

      // LAIK / PRAWNIK from the content of the question, at the entry (KROK 1 signals);
      // an ambiguous question keeps the matter's earlier mode.
      if (!trivialChat) {
        const signals = modeSignals(options.registry);
        if (signals) {
          const decision = detectQueryMode(
            request.auxiliaryText ?? latestUserTurn(request.query),
            signals,
            threadEvidence?.mode ?? null,
            // Without an account (internal runs, G15) the KROK 1 detection applies as before.
            ((auth) => (auth && auth.user.accountKind !== "INDIVIDUAL" ? "PROFESSIONAL" : "INDIVIDUAL"))(res.locals.lexAuth as AuthenticatedContext | undefined)
          );
          request.mode = decision.mode;
          request.modeDecision = decision;
          request.onStep?.("ROUTING", `tryb ${decision.mode} (${decision.decision.toLowerCase().replaceAll("_", " ")})`, { advance: false });
        }
      }

      // The excerpts above are cut to the window; with case search on, the
      // model reaches the rest of the matter's files through tools.
      if (
        knowledge.includeCase &&
        knowledge.caseId &&
        !localModel &&
        options.caseAccessService &&
        options.caseKnowledgeSearch?.listDocuments &&
        options.documentService?.restoreDocument
      ) {
        request.caseFiles = createCaseFileAccess({
          caseId: knowledge.caseId,
          actor: responseAuthContext(res),
          caseAccessService: options.caseAccessService,
          caseKnowledgeSearch: options.caseKnowledgeSearch as Pick<LocalCaseKnowledgeSearch, "search" | "listDocuments">,
          documentService: options.documentService,
          onDocumentLoaded: (documentId) => caseFileDocuments.add(documentId),
          sharedMembers:
            attachmentCases.length === 1 && attachmentCases[0] === knowledge.caseId ? sharedMembers : null
        });
      }

      if (knowledge.includeCase && knowledge.caseId && options.caseAccessService && options.caseKnowledgeSearch) {
        request.caseSignatureSearch = createCaseSignatureSearch({
          caseId: knowledge.caseId,
          actor: responseAuthContext(res),
          caseAccessService: options.caseAccessService,
          caseKnowledgeSearch: options.caseKnowledgeSearch as Pick<LocalCaseKnowledgeSearch, "search">
        });
      }

      const localContextWindow =
        options.modelCatalog
          .localContextWindow?.(
            request.model
          );
      // The window is known for every turn: the instructions fit it even without documents (instruction-budget.ts).
      if (!localContextWindow) {
        request.modelContextTokens =
          options.modelCatalog.hostedContextWindow?.(request.provider, request.model) ?? HOSTED_CONTEXT_TOKENS[request.provider] ?? 128_000;
      }
      if (localContextWindow) {
        request.modelContextTokens =
          localContextWindow;
        const localTokenCharsPerToken =
          options.modelCatalog
            .localTokenCharsPerToken?.(
              request.model
            );
        if (
          localTokenCharsPerToken
        ) {
          request.tokenCharsPerToken =
            localTokenCharsPerToken;
        }
      }

      // AUTO with an API or account model and no delivered material: a stateful
      // workflow (chronology, court, contract, pleading, report) starts only when
      // the router gives the message that executive skill. A single word ("wyrok",
      // "umowa", "klienta", "rekomendacje") used to start one against the router's
      // decision, take the turn off model-selected skills and stop plain questions
      // with *_STATE_REQUIRED (benchmark 2026-10-08, scenarios-5000).
      const keywordPlan =
        previewSessionWorkflow(
          options.registry,
          request
        );
      // In a case with its files on, too: a question with nothing attached is the router's task, not a
      // match of its words with the skills' descriptions (live 2026-12-19: "Kontrahent nie zapłacił
      // faktury … jak dochodzić zapłaty" in a case -> the evidence skill's step 0, no answer).
      const routerExecutive =
        request.modelSelectsSkills &&
        sessionAttachments.length === 0 &&
        options.sessionExecutor?.executiveSkillFor
          ? options.sessionExecutor.executiveSkillFor(
              request.auxiliaryText ?? latestUserTurn(parseSkillSelectionEnvelope(request.query).query)
            )
          : undefined;
      // pisma-procesowe-v3 Test A: editing the form of a pleading the user pasted is
      // MOD-REDAKCJA (the executor preloads it), not a new pipeline W1–W3 with its state.
      // With a file attached the router is not asked (routerExecutive), so Test A is checked
      // on the message and the attached document itself.
      const pleadingRedactionAsked =
        keywordPlan.id === "PROCESS_PLEADING_V1" &&
        (routerExecutive === "pisma-procesowe-v3" || (request.modelSelectsSkills && sessionAttachments.length > 0)) &&
        options.sessionExecutor?.pleadingRedactionFor?.(
          request.auxiliaryText ?? latestUserTurn(parseSkillSelectionEnvelope(request.query).query),
          sessionAttachments
        ) === true;
      // With delivered files the router decides from the message and the files' kinds: a
      // question about a delivered pleading ("dostałem pozew, co mam zrobić?") is not the
      // pleading pipeline that one word ("pozew") would start (409 *_STATE_REQUIRED).
      const materialSkills =
        request.modelSelectsSkills &&
        sessionAttachments.length > 0 &&
        options.sessionExecutor?.executiveSkillsWithMaterials
          ? options.sessionExecutor.executiveSkillsWithMaterials(
              request.auxiliaryText ?? latestUserTurn(parseSkillSelectionEnvelope(request.query).query),
              sessionAttachments
            )
          : [];
      const turnMessage =
        request.auxiliaryText ?? latestUserTurn(parseSkillSelectionEnvelope(request.query).query);
      // A question about a kind of clause ("czy kara umowna 50% jest ważna?") with no contract
      // delivered or in the case is a legal question, not the contract pipeline (409).
      const contractQuestion =
        keywordPlan.id === "CONTRACT_ANALYSIS_V1" &&
        sessionAttachments.length === 0 &&
        !(knowledge.caseId && knowledge.includeCase) &&
        !asksToDraft(turnMessage) &&
        // "Przeanalizuj umowę" under the contract skill the user chose is its work: it asks for the contract.
        (/\?\s*$/u.test(turnMessage.trim()) || (asksAbout(turnMessage) && !(knowledge.caseId && mechanicalTurn(request))));
      // A pleading to a court or an authority asked for in a matter: the router puts
      // pisma-procesowe-v3 first (task-routing.ts pleadingFirst) and the turn runs its pipeline,
      // whatever skill the keywords picked (live case: "Przygotuj podważenie postanowienia"
      // ran LEGAL_QUERY_V1 under analiza-sadowa-v6). Without a matter the pipeline has no state
      // (PROCESS_PLEADING_CASE_REQUIRED), so the chat answers under the skill as before.
      const pleadingCase =
        Boolean(knowledge.caseId) ||
        new Set(sessionAttachments.filter((attachment) => !isFirmScope(attachment.sourceScope)).map((attachment) => attachment.caseId).filter(Boolean)).size === 1;
      // A continuation of the pleading the case has started goes on in its pipeline, whatever
      // the attached files' kinds suggest (XI P 27/26, 2026-11-25: after the AUTO batch limit
      // "Kontynuuj." went to analizator-dowodow-v3 and the model wrote the letter outside it).
      let pleadingContinued = false;
      // Also when the keywords chose the pleading itself: a long answer to the step's questions
      // ("Odpowiedzi do CP-1a: A. … Przejdź dalej.") left the pipeline through the model's route
      // or Test A, and the model wrote the whole pleading at once (live CLI test 2026-12-16).
      if (
        pleadingCase &&
        staysInProcess(turnMessage) &&
        // A task of its own ("Przeprowadź analizę sądową…", "Zbuduj chronologię…") takes its own
        // workflow, not the pleading's next step (live CLI test 2026-12-17). "Sprawdź … i dodaj do
        // pisma" is the pleading's: its result goes into the letter (comparison with the chat 2026-12-21).
        (!asksForOtherTask(turnMessage) || intoTheLetter(turnMessage)) &&
        options.caseAccessService &&
        options.processWorkflowStore &&
        options.registry.get("pisma-procesowe-v3")
      ) {
        const continuedCaseId =
          knowledge.caseId ??
          [...new Set(sessionAttachments.filter((attachment) => !isFirmScope(attachment.sourceScope)).map((attachment) => attachment.caseId).filter(Boolean))][0];
        if (continuedCaseId) {
          try {
            const actor = responseAuthContext(res);
            const view = options.caseAccessService.openCase(actor, continuedCaseId);
            const started = await options.caseAccessService.withCaseDataKey(actor, continuedCaseId, "READ", (caseDataKey) =>
              options.processWorkflowStore!.getProcessPleadingState({ caseId: continuedCaseId, caseDataKey, keyVersion: view.keyVersion })
            );
            // The start's acceptance too: "tak" to the offer starts the pipeline (it went the general path).
            pleadingContinued = Boolean(started && started.stage !== "FINAL");
            if (pleadingContinued) continueInJurisdiction(started!.jurisdiction);
          } catch {
            pleadingContinued = false;
          }
        }
      }
      // pisma-procesowe-v3 Test A does not apply to a reply within the case's running pipeline.
      // A correction of the pleading's closed step (reviseCaseWorkflow above) goes on in its pipeline.
      if (revisionAhead) pleadingContinued = revisionAhead.workflow === "PROCESS_PLEADING_V1";
      const pleadingRedaction = pleadingRedactionAsked && !pleadingContinued;
      const pleadingRouted =
        keywordPlan.id !== "PROCESS_PLEADING_V1" &&
        !pleadingRedaction &&
        pleadingCase &&
        Boolean(options.registry.get("pisma-procesowe-v3")) &&
        ((materialSkills[0] ?? routerExecutive) === "pisma-procesowe-v3" ||
          // The pleading is the matrix's next stage after the analysis of a delivered pozew, and the
          // message asks for the pleading itself (test 2026-12-10: "Przygotuj odpowiedź na pozew"
          // with the case files went the general path, wrote the whole draft at once and skipped the
          // staged pipeline with its checkpoints).
          (materialSkills.includes("pisma-procesowe-v3") && draftsCourtPleading(turnMessage))) &&
        isCourtPleading(turnMessage);
      // The same for a contract analysis the case has started (live test 2026-11-26: "Kontynuuj."
      // after the first AU step went to LEGAL_QUERY_V1 and the whole analysis ran again, 350 s,
      // while the contract workflow stayed at its first checkpoint).
      let contractContinued = false;
      if (
        !pleadingContinued &&
        keywordPlan.id !== "CONTRACT_ANALYSIS_V1" &&
        pleadingCase &&
        staysInProcess(turnMessage) &&
        options.caseAccessService &&
        options.contractWorkflowStore &&
        options.registry.get("analizator-umow-v1")
      ) {
        const continuedCaseId =
          knowledge.caseId ??
          [...new Set(sessionAttachments.filter((attachment) => !isFirmScope(attachment.sourceScope)).map((attachment) => attachment.caseId).filter(Boolean))][0];
        if (continuedCaseId) {
          try {
            const actor = responseAuthContext(res);
            const view = options.caseAccessService.openCase(actor, continuedCaseId);
            const started = await options.caseAccessService.withCaseDataKey(actor, continuedCaseId, "READ", (caseDataKey) =>
              options.contractWorkflowStore!.getContractAnalysisState({ caseId: continuedCaseId, caseDataKey, keyVersion: view.keyVersion })
            );
            contractContinued = Boolean(started && started.stage !== "COMPLETE");
          } catch {
            contractContinued = false;
          }
        }
      }
      // The same for a chronology the case has started (test 2026-12-20: "kontynuuj" after its
      // first step went to the general path, the step stayed open and its timeline never reached
      // the case file; only typing the request again six times closed it).
      let chronologyContinued = false;
      if (
        !pleadingContinued &&
        !contractContinued &&
        keywordPlan.id !== "CHRONOLOGY_V1" &&
        pleadingCase &&
        staysInProcess(turnMessage) &&
        !asksForOtherTask(turnMessage) &&
        options.caseAccessService &&
        options.chronologyWorkflowStore &&
        options.registry.get("chronologia-sprawy-v1")
      ) {
        const continuedCaseId =
          knowledge.caseId ??
          [...new Set(sessionAttachments.filter((attachment) => !isFirmScope(attachment.sourceScope)).map((attachment) => attachment.caseId).filter(Boolean))][0];
        if (continuedCaseId) {
          try {
            const actor = responseAuthContext(res);
            const view = options.caseAccessService.openCase(actor, continuedCaseId);
            const started = await options.caseAccessService.withCaseDataKey(actor, continuedCaseId, "READ", (caseDataKey) =>
              options.chronologyWorkflowStore!.getChronologyState({ caseId: continuedCaseId, caseDataKey, keyVersion: view.keyVersion })
            );
            chronologyContinued = Boolean(started && started.stage !== "COMPLETE" && started.closedCheckpoints.length > 0);
          } catch {
            chronologyContinued = false;
          }
        }
      }
      // The same for a court analysis and the ordered workflows (evidence, witness questioning) the
      // case has started (check 2026-12-21: "Kontynuuj." after the court analysis' first step went the
      // general way, and a correction about a witness started the witness questioning instead).
      let courtContinued = false;
      let orderedContinued: { workflowId: OrderedCaseWorkflowId; skill: string } | null = null;
      if (
        !pleadingContinued &&
        !contractContinued &&
        !chronologyContinued &&
        pleadingCase &&
        staysInProcess(turnMessage) &&
        !asksForOtherTask(turnMessage) &&
        options.caseAccessService
      ) {
        const continuedCaseId =
          knowledge.caseId ??
          [...new Set(sessionAttachments.filter((attachment) => !isFirmScope(attachment.sourceScope)).map((attachment) => attachment.caseId).filter(Boolean))][0];
        if (continuedCaseId) {
          try {
            const actor = responseAuthContext(res);
            const view = options.caseAccessService.openCase(actor, continuedCaseId);
            const running = (state: { stage?: string; status?: string; closedCheckpoints: readonly string[] } | null): boolean =>
              Boolean(state && state.stage !== "COMPLETE" && state.status !== "COMPLETE" && state.closedCheckpoints.length > 0);
            if (keywordPlan.id !== "COURT_ANALYSIS_V1" && options.courtAnalysisWorkflowStore && options.registry.get("analiza-sadowa-v6")) {
              const started = await options.caseAccessService.withCaseDataKey(actor, continuedCaseId, "READ", (caseDataKey) =>
                options.courtAnalysisWorkflowStore!.getCourtAnalysisState({ caseId: continuedCaseId, caseDataKey, keyVersion: view.keyVersion })
              );
              courtContinued = running(started);
            }
            if (!courtContinued && options.orderedCaseWorkflowStore) {
              for (const [workflowId, skill] of ORDERED_CONTINUATION_SKILLS) {
                if (keywordPlan.id === workflowId || !options.registry.get(skill)) continue;
                const started = await options.caseAccessService.withCaseDataKey(actor, continuedCaseId, "READ", (caseDataKey) =>
                  options.orderedCaseWorkflowStore!.getOrderedCaseWorkflowState({ caseId: continuedCaseId, workflowId, caseDataKey, keyVersion: view.keyVersion })
                );
                // Ready witness questions hold only what the message orders, continues or ends.
                if (running(started) && optionalWitnessTurn(started!, parseSkillSelectionEnvelope(request.query).query).kind !== "ASIDE") {
                  orderedContinued = { workflowId, skill };
                  break;
                }
              }
            }
          } catch {
            courtContinued = false;
            orderedContinued = null;
          }
        }
      }
      // "Przygotuj segregator na rozprawę" after the questions: an optional step of the witness preparation.
      if (!orderedContinued && knowledge.caseId && options.caseAccessService && options.orderedCaseWorkflowStore && options.registry.get("przesluchanie-swiadkow-v2-min90") && requestedWitnessSteps(turnMessage).length) {
        const optionalCaseId = knowledge.caseId;
        try {
          const actor = responseAuthContext(res);
          const view = options.caseAccessService.openCase(actor, optionalCaseId);
          const prepared = await options.caseAccessService.withCaseDataKey(actor, optionalCaseId, "READ", (caseDataKey) =>
            options.orderedCaseWorkflowStore!.getOrderedCaseWorkflowState({ caseId: optionalCaseId, workflowId: "WITNESS_QUESTIONING_V1", caseDataKey, keyVersion: view.keyVersion })
          );
          if (prepared?.closedCheckpoints.includes("W3-QUESTIONS")) {
            orderedContinued = { workflowId: "WITNESS_QUESTIONING_V1", skill: "przesluchanie-swiadkow-v2-min90" };
            pleadingContinued = contractContinued = chronologyContinued = courtContinued = false;
          }
        } catch {
          // The message goes its ordinary way.
        }
      }
      // A correction of a closed step pins its workflow, whatever the message's words suggest.
      if (revisionAhead) {
        contractContinued = revisionAhead.workflow === "CONTRACT_ANALYSIS_V1";
        chronologyContinued = revisionAhead.workflow === "CHRONOLOGY_V1";
        courtContinued = revisionAhead.workflow === "COURT_ANALYSIS_V1";
        const ordered = ORDERED_CONTINUATION_SKILLS.find(([workflowId]) => workflowId === revisionAhead.workflow);
        orderedContinued = ordered ? { workflowId: ordered[0], skill: ordered[1] } : null;
      }
      if (courtContinued) request.query = withEnvelopeWorkflow(request.query, "analiza-sadowa-v6");
      if (orderedContinued) request.query = withEnvelopeWorkflow(request.query, orderedContinued.skill);
      if (chronologyContinued) request.query = withEnvelopeWorkflow(request.query, "chronologia-sprawy-v1");
      // The engine picks its workflow from the message's envelope: a continued contract analysis
      // pins it there too, or the engine ran the general workflow with the contract state bound
      // (422 G39I_CONTRACT_STATE_BINDING, live test 2026-11-26).
      if (contractContinued) request.query = withEnvelopeWorkflow(request.query, "analizator-umow-v1");
      // The same for the pleading: "tak" to the step was planned by the engine as another workflow
      // with the pleading state bound (422 G39H_PROCESS_STATE_BINDING, D12, X P 19/26 test, 2026-12-15).
      if (pleadingContinued) request.query = withEnvelopeWorkflow(request.query, "pisma-procesowe-v3");
      // The message asks for a court pleading and the keywords chose its pipeline: the delivered
      // pozew's classification (analiza-sadowa-v6) does not take it to the general path (test
      // 2026-12-10, IX GC 1187/26: "Przygotuj odpowiedź na pozew" wrote the whole draft at once,
      // with no staged pipeline and no checkpoints).
      // Routing by the local model (Settings → Routing spraw: Bielik): its route of the turn decides
      // the pleading pipeline here and the executive skill in the session; without an answer the
      // patterns below decide as before.
      const routedByModel =
        request.modelSelectsSkills && !pleadingContinued && !contractContinued && !chronologyContinued && !courtContinued && !orderedContinued && options.sessionExecutor?.modelRouteFor
          ? await options.sessionExecutor.modelRouteFor(turnMessage, sessionAttachments).catch(() => null)
          : null;
      request.modelRoute = routedByModel;
      // The router gives a staged workflow's own skill (court analysis, chronology, evidence analysis,
      // witness questioning) for a task in an open case: its workflow starts with its steps (live test
      // 2026-12-22: "Przeprowadź analizę sądową tej sprawy" ran the skill's "Wiadomość 1 z 7" as a
      // general turn, without the steps' state, so "kontynuuj" and interjections had no step to go to).
      // modelRouteFor answers only when it changes the patterns' route, so without it the router's own
      // skill counts, for a task the message itself orders ("Przeprowadź…", "Zbuduj…"): the kind of the
      // attached files alone starts no staged work.
      const nothingContinued = !pleadingContinued && !contractContinued && !chronologyContinued && !courtContinued && !orderedContinued;
      const routedStagedSkill = routedByModel
        ? routedByModel.form === "PELNA" ? routedByModel.skill : null
        // "Przygotuj wniosek dowodowy … o przesłuchanie świadka": the letter ordered, not its subject, is the work.
        : nothingContinued && request.modelSelectsSkills && !pleadingRouted && !draftsCourtPleading(turnMessage) && asksForOtherTask(turnMessage)
          ? [namedStagedSkill(turnMessage) ?? materialSkills[0] ?? routerExecutive].find((skill) => skill !== undefined && (namedStagedSkill(turnMessage) === skill || routerExecutive === skill || options.sessionExecutor?.executiveSkillsWithMaterials?.(turnMessage, [])[0] === skill)) ?? null
          : null;
      const routedWorkflowSkill =
        routedStagedSkill &&
        ROUTED_WORKFLOW_SKILLS.has(routedStagedSkill) &&
        knowledge.caseId &&
        !/\?\s*$/u.test(turnMessage.trim()) &&
        options.registry.get(routedStagedSkill)
          ? routedStagedSkill
          : null;
      if (routedWorkflowSkill) request.query = withEnvelopeWorkflow(request.query, routedWorkflowSkill);
      const pleadingRequested =
        routedByModel
          ? routedByModel.skill === "pisma-procesowe-v3" && routedByModel.pipeline === "ETAPOWY" && pleadingCase && Boolean(options.registry.get("pisma-procesowe-v3"))
          : keywordPlan.id === "PROCESS_PLEADING_V1" && !pleadingRedaction && pleadingCase && draftsCourtPleading(turnMessage) &&
            !simpleComplaint(turnMessage, materialSkills[0] ?? routerExecutive);
      const previewPlan = pleadingRequested
        ? createDeterministicWorkflowPlan(options.registry, "pisma-procesowe-v3")
        : routedWorkflowSkill
          ? createDeterministicWorkflowPlan(options.registry, routedWorkflowSkill)
        : routedByModel && !pleadingContinued && !contractContinued && !chronologyContinued && !courtContinued && !orderedContinued
          ? createDeterministicWorkflowPlan(options.registry, null)
        : pleadingRouted || pleadingContinued
        ? createDeterministicWorkflowPlan(options.registry, "pisma-procesowe-v3")
        : contractContinued
        ? createDeterministicWorkflowPlan(options.registry, "analizator-umow-v1")
        : chronologyContinued
        ? createDeterministicWorkflowPlan(options.registry, "chronologia-sprawy-v1")
        : courtContinued
        ? createDeterministicWorkflowPlan(options.registry, "analiza-sadowa-v6")
        : orderedContinued
        ? createDeterministicWorkflowPlan(options.registry, orderedContinued.skill)
        : contractQuestion ||
        pleadingRedaction ||
        (routerExecutive !== undefined &&
          routerExecutive !== keywordPlan.executionSkill) ||
        (materialSkills.length > 0 &&
          (!materialSkills.includes(keywordPlan.executionSkill!) ||
            // The keyword's skill is only the router's next stage ("pozew przeciwko mnie jest
            // bezpodstawny" + the delivered pozew: analysis, then a pleading): without a request
            // to draft, the turn is the analysis, not the pleading pipeline (409).
            (materialSkills[0] !== keywordPlan.executionSkill &&
              !asksToDraft(turnMessage))))
          ? createDeterministicWorkflowPlan(options.registry, null)
          : keywordPlan;
      // How many evidence files the case has, when the count is known (the N/A of a step that needs them).
      let pleadingEvidenceFiles: number | undefined;
      // The step the user's "tak" answers after it stopped for them: it runs once more and closes (CheckpointCaseFacts.answered).
      let pleadingAnswered: ProcessPleadingCheckpoint | null = null;
      const pleadingFacts = (checkpoint: ProcessPleadingCheckpoint) => ({
        ...(pleadingEvidenceFiles !== undefined ? { evidenceFiles: pleadingEvidenceFiles } : {}),
        ...(pleadingAnswered === checkpoint ? { answered: true } : {})
      });
      let processContext:
        | {
            caseId: string;
            permit: ProcessExecutionPermit;
            state: ProcessPleadingState;
          }
        | null = null;
      // Steps joined in one answer, by the size of the case (process-joined-steps.ts); a local model does one.
      const stepsAhead = (): number =>
        request.model.startsWith("local/") || asksForSingleSteps(parseSkillSelectionEnvelope(request.query).query)
          ? 0
          : joinedStepsAhead({
              files: pleadingEvidenceFiles,
              attached: (request.documentAttachments ?? []).length,
              chars: (request.documentAttachments ?? []).reduce((sum, attachment) => sum + attachment.chunks.reduce((total, chunk) => total + chunk.text.length, 0), 0)
            });
      let joinedSteps: ProcessPleadingCheckpoint[] = [];
      // What the user's chat reply did to the pleading pipeline (accepted start, confirmed step, AUTO).
      let pleadingReplyNote: string | null = null;
      // Remarks the pleading's step was sent back with (confirmation mode, or the last closed step in AUTO).
      let pleadingRemarks: { checkpoint: string; remarks: string } | null = null;
      let pleadingDraftWritten: { version: number; checkpoint: ProcessPleadingCheckpoint } | null = null;
      let draftAccepted: { caseId: string; state: ProcessPleadingState; version: number } | null = null;
      // A case workflow's order does not stop the message (workflow-lane.ts): what the server did
      // instead goes at the head of the answer, and the general way of the turn is recorded.
      let workflowLane: WorkflowLane | null = null;
      const toGeneralLane = (lane: Omit<WorkflowLane, "action">, notice: string | null): void => {
        request.query = generalLaneQuery(request.query, executionSkillNames(options.registry));
        workflowLane = { ...lane, action: "GENERAL" };
        if (notice) workflowNotices.push(notice);
      };
      const manualSkillPinned = (skill: string) => parseSkillSelectionEnvelope(request.query).manualSkills.includes(skill);
      const laneTurnText = latestUserTurn(parseSkillSelectionEnvelope(request.query).query);
      // The message asks for the pleading itself: starting its pipeline is what it asks for
      // (pisma-procesowe-v3 INFORMACJA PRZED STARTEM accepted by the request).
      // A question about the pleading ("Jaki jest termin na odpowiedź na pozew?") is no such request.
      const pleadingAskedByText =
        (pleadingRequested ||
          pleadingRouted ||
          isCourtPleading(laneTurnText) ||
          draftsCourtPleading(laneTurnText) ||
          asksToDraft(laneTurnText)) &&
        !asksAbout(laneTurnText);
      const pleadingPinned = parseSkillSelectionEnvelope(request.query).manualSkills.includes("pisma-procesowe-v3") && !asksAbout(laneTurnText);

      pleadingLane: if (
        previewPlan.id ===
          "PROCESS_PLEADING_V1"
      ) {
        if (
          !options.caseAccessService ||
          !options.processWorkflowStore
        ) {
          toGeneralLane(
            { workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_STATE_SERVICE_UNAVAILABLE" },
            LANE_NOTICES.serviceUnavailable(WORKFLOW_NAMES.PROCESS_PLEADING_V1)
          );
          break pleadingLane;
        }

        const nonFirmCaseIds =
          new Set(
            sessionAttachments
              .filter(
                (attachment) =>
                  !isFirmScope(attachment.sourceScope)
              )
              .map(
                (attachment) =>
                  attachment.caseId
              )
              .filter(
                (caseId):
                  caseId is string =>
                    Boolean(caseId)
              )
          );
        const processCaseId =
          knowledge.caseId ??
          (
            nonFirmCaseIds.size === 1
              ? [
                  ...nonFirmCaseIds
                ][0]
              : undefined
          );
        if (!processCaseId) {
          toGeneralLane(
            { workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_CASE_REQUIRED" },
            LANE_NOTICES.caseRequired(WORKFLOW_NAMES.PROCESS_PLEADING_V1)
          );
          break pleadingLane;
        }

        const actor =
          responseAuthContext(res);
        options.caseAccessService
          .assertAccess(
            actor,
            processCaseId,
            "WRITE"
          );
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              processCaseId
            );
        const state =
          await options
            .caseAccessService
            .withCaseDataKey(
              actor,
              processCaseId,
              "WRITE",
              async (
                caseDataKey
              ) => {
                let current =
                  await options
                    .processWorkflowStore!
                    .getProcessPleadingState({
                      caseId:
                        processCaseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    });
                if (!current) {
                  // A request for the pleading starts its pipeline here (before: 409
                  // PROCESS_PLEADING_STATE_REQUIRED and a click). Any other message is answered
                  // without starting it.
                  if (!pleadingAskedByText && !pleadingPinned) {
                    return null;
                  }
                  const mode = asksForAutomaticSteps(laneTurnText) ? "AUTO" : "CHECKPOINT";
                  current = await options.processWorkflowStore!.saveProcessPleadingState({
                    caseId: processCaseId,
                    caseDataKey,
                    keyVersion: caseView.keyVersion,
                    state: acceptProcessPleadingStart(createProcessPleadingState(processCaseId, mode))
                  });
                  workflowLane = { workflow: "PROCESS_PLEADING_V1", action: "STARTED", reason: "PROCESS_PLEADING_STATE_REQUIRED", processMode: mode };
                  workflowNotices.push(LANE_NOTICES.pleadingStarted(mode));
                }

                let inventory:
                  ProcessEvidenceInventory = {
                    fileCount: null,
                    complete: false,
                    source:
                      "UNAVAILABLE"
                  };

                if (
                  options
                    .secureCaseUploadStore
                ) {
                  const uploads =
                    await options
                      .secureCaseUploadStore
                      .listUploads({
                        caseId:
                          processCaseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  inventory =
                    evidenceInventoryFromUploads(
                      uploads,
                      "ENCRYPTED_CASE_UPLOADS"
                    );
                } else if (
                  options
                    .caseFileStore
                    ?.listUploads
                ) {
                  const uploads =
                    await options
                      .caseFileStore
                      .listUploads(
                        processCaseId
                      );
                  inventory =
                    evidenceInventoryFromUploads(
                      uploads,
                      "LEGACY_CASE_UPLOADS"
                    );
                }

                if (inventory.complete && inventory.fileCount !== null) pleadingEvidenceFiles = inventory.fileCount;
                const applicability =
                  applyDeterministicProcessApplicability(
                    current,
                    inventory
                  );
                // A typed reply moves the pipeline as in the chat with the skill: "a"/"tak"
                // accepts the start or the pending step, "daj mi dokument" also runs the rest in AUTO.
                // A correction of a closed step reopened the pleading before the turn (reviseCaseWorkflow).
                const reply = revisionAhead?.workflow === "PROCESS_PLEADING_V1" ? { state: applicability.state, note: null } as PleadingChatReplyResult : applyPleadingChatReply(
                  applicability.state,
                  latestUserTurn(parseSkillSelectionEnvelope(request.query).query),
                  undefined,
                  lastAssistantTurn(parseSkillSelectionEnvelope(request.query).query),
                  answersPleadingStep(laneTurnText)
                );
                pleadingReplyNote = reply.note;
                // The request for the pleading accepts its start ("b" / "nie" still refuses it).
                let next = reply.state;
                if (next.stage === "CG_ACCEPTANCE" && pleadingAskedByText && !declinesPleadingStart(laneTurnText)) {
                  next = acceptProcessPleadingStart(next);
                  workflowLane = { workflow: "PROCESS_PLEADING_V1", action: "STARTED", reason: "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED", processMode: next.mode };
                  workflowNotices.push(LANE_NOTICES.pleadingStartAccepted);
                }
                // The steps after the one just confirmed whose condition does not hold (batching, the matrix with
                // no files) are not run either; checked only before the reply, each took a model turn.
                if (next !== applicability.state && !next.pendingCheckpoint && next.stage !== "CG_ACCEPTANCE" && next.stage !== "FINAL") {
                  next = applyDeterministicProcessApplicability(next, inventory).state;
                }
                // "porzuć ścieżkę D" as an answer to the step: its remarks for the step's next run.
                if (reply.revision) {
                  pleadingRemarks = reply.revision;
                  const store = options.processWorkflowStore!;
                  if (!store.getProcessPleadingDraft || !store.saveProcessPleadingDraft) {
                    throw new Error("PROCESS_PLEADING_DRAFT_STORE_UNAVAILABLE");
                  }
                  const draft = await store.getProcessPleadingDraft({ caseId: processCaseId, caseDataKey, keyVersion: caseView.keyVersion });
                  await store.saveProcessPleadingDraft({
                    caseId: processCaseId,
                    caseDataKey,
                    keyVersion: caseView.keyVersion,
                    draft: withDraftRemarks(draft ?? emptyProcessPleadingDraft(processCaseId), reply.revision.checkpoint, reply.revision.remarks),
                    expectedRevision: draft?.revision ?? 0
                  });
                }

                if (
                  next
                    .revision ===
                  current.revision
                ) {
                  return current;
                }

                return await options
                  .processWorkflowStore!
                  .saveProcessPleadingState({
                    caseId:
                      processCaseId,
                    caseDataKey,
                    keyVersion:
                      caseView
                        .keyVersion,
                    state:
                      next,
                    expectedRevision:
                      current.revision
                  });
              }
            );
        // The pipeline's order does not stop the message: it is answered the general way, the
        // pipeline as it was, and the answer says what the pipeline waits for.
        if (!state) {
          toGeneralLane({ workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_STATE_REQUIRED" }, LANE_NOTICES.pleadingNotRequested);
          break pleadingLane;
        }
        // The draft accepted as it is over the reviewer's PEER-STOP (CP-PEER kept open): its file, no step run again.
        if (state.stage === "W3" && !state.pendingCheckpoint && state.checkpoints["CP-PEER"] === "OPEN" && acceptsDraftAsIs(laneTurnText, lastAssistantTurn(parseSkillSelectionEnvelope(request.query).query))) {
          const version = await reviewedDraftVersion(actor, processCaseId, caseView.keyVersion);
          if (version !== null) {
            draftAccepted = { caseId: processCaseId, state, version };
            break pleadingLane;
          }
        }
        // "b" / "nie" to the start: refused as before (the chat says the pleading is not started).
        if (state.stage === "CG_ACCEPTANCE" && !declinesPleadingStart(laneTurnText)) {
          toGeneralLane({ workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED" }, LANE_NOTICES.pleadingStartPending);
          break pleadingLane;
        }
        if (state.stage !== "CG_ACCEPTANCE" && state.pendingCheckpoint) {
          toGeneralLane(
            { workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_CONFIRMATION_REQUIRED" },
            LANE_NOTICES.pleadingConfirmationPending(state.pendingCheckpoint)
          );
          break pleadingLane;
        }
        // "tak" to the final review closed the pleading in this turn: its final file, no model turn about it
        // (before: a general answer without the pleading's state, so the chat made no file).
        if (state.stage === "FINAL" && pleadingReplyNote) {
          res.json(
            draftEditedResponse(request, {
              caseId: processCaseId,
              state,
              answer: `${pleadingReplyNote}\n\nPismo ma wersję końcową. Przygotowuję plik do pobrania.`,
              draftWritten: null
            })
          );
          return;
        }
        if (state.stage === "FINAL") {
          toGeneralLane(
            { workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_ALREADY_FINAL", reset: { kind: "process-pleading" } },
            LANE_NOTICES.pleadingFinal(state.documentStatus)
          );
          if (bareAcknowledgment(laneTurnText)) request.courtesyReply = `${LANE_NOTICES.courtesyReply}\n\n${WAIT_FOR_USER_MARKER}`;
          break pleadingLane;
        }
        // A question of its own in the running pipeline ("Jaki jest termin na zażalenie?") does not
        // run the next step with it as the step's answer: the general way, the pipeline as it was.
        // A request for the pleading, a reply to the step (any length) and "kontynuuj" run the step.
        // A task of its own ("Przygotuj raport sytuacyjny") is no request for the running pleading.
        if (!pleadingReplyNote && !workflowLane && revisionAhead?.workflow !== "PROCESS_PLEADING_V1" && (!pleadingAskedByText || (asksForOtherTask(laneTurnText) && !intoTheLetter(laneTurnText))) && !answersPleadingStep(laneTurnText)) {
          toGeneralLane(
            { workflow: "PROCESS_PLEADING_V1", reason: "PROCESS_PLEADING_QUESTION_ASIDE" },
            LANE_NOTICES.pleadingInProgress(nextRequiredProcessCheckpoint(state) ?? state.stage)
          );
          break pleadingLane;
        }
        const permit =
          requireProcessExecutionPermit(
            state
          );
        // A short reply to the step ("tak", "c", "B) …"): the step runs as from the panel's
        // "Kontynuuj", with the reply quoted for the model.
        // The thread's first message (the request itself, no "Użytkownik:" history) stays as is.
        const replyText = latestUserTurn(parseSkillSelectionEnvelope(request.query).query).trim();
        const previousAnswer = lastAssistantTurn(parseSkillSelectionEnvelope(request.query).query);
        if (
          !pleadingReplyNote &&
          ["ACCEPT", "FINISH"].includes(pleadingChatReply(replyText) ?? (replyText.startsWith(PLEADING_CONTINUATION) ? "ACCEPT" : "")) &&
          (stepStoppedForUser(permit.checkpoint, previousAnswer) || frameHeld(previousAnswer, permit.checkpoint))
        ) pleadingAnswered = permit.checkpoint;
        // Any length: a long answer to the step's questions is still the step's reply (live CLI
        // test 2026-12-16: a 900-character answer to CP-1a went as a new request).
        // A reply that moved the pipeline ("tak" confirmed the step) is the step's reply also without
        // the thread's history (a client sending only the message, live CLI test 2026-12-21: "tak" alone
        // confirmed CP-1a, the model saw "tak" and ran no CP-1b).
        if ((request.query.includes("\n\nUżytkownik: ") || pleadingReplyNote) && replyText && replyText.length <= 20_000 && !replyText.startsWith(PLEADING_CONTINUATION)) {
          request.query = pleadingContinuationQuery(request.query, replyText);
          request.auxiliaryText = `${PLEADING_CONTINUATION} Odpowiedź użytkownika na poprzedni etap: «${replyText}»`;
        }
        joinedSteps = permit.mode === "CHECKPOINT" ? joinedCheckpoints(permit.checkpoint, state!, stepsAhead(), pleadingEvidenceFiles) : [];
        request.processWorkflowContext = {
          ...(joinedSteps.length ? { ahead: joinedSteps } : {}),
          stage: permit.stage,
          checkpoint:
            permit.checkpoint,
          mode: permit.mode,
          register: processCheckpointRegister(state!),
          ...pleadingFacts(permit.checkpoint),
          ...(await pleadingDraftContext(actor, processCaseId, caseView.keyVersion, permit.checkpoint))
        };
        processContext = {
          caseId:
            processCaseId,
          permit,
          state: state!
        };
      }

      let courtContext:
        | {
            caseId: string;
            permit:
              CourtAnalysisExecutionPermit;
            state:
              CourtAnalysisState;
          }
        | null = null;

      courtLane: if (
        previewPlan.id ===
          "COURT_ANALYSIS_V1"
      ) {
        if (
          !options.caseAccessService ||
          !options
            .courtAnalysisWorkflowStore
        ) {
          toGeneralLane(
            { workflow: "COURT_ANALYSIS_V1", reason: "COURT_ANALYSIS_STATE_SERVICE_UNAVAILABLE" },
            LANE_NOTICES.serviceUnavailable(WORKFLOW_NAMES.COURT_ANALYSIS_V1)
          );
          break courtLane;
        }

        const nonFirmCaseIds =
          new Set(
            sessionAttachments
              .filter(
                (attachment) =>
                  !isFirmScope(attachment.sourceScope)
              )
              .map(
                (attachment) =>
                  attachment.caseId
              )
              .filter(
                (
                  caseId
                ): caseId is string =>
                  Boolean(caseId)
              )
          );
        const courtCaseId =
          knowledge.caseId ??
          (
            nonFirmCaseIds.size === 1
              ? [
                  ...nonFirmCaseIds
                ][0]
              : undefined
          );
        if (!courtCaseId) {
          toGeneralLane(
            { workflow: "COURT_ANALYSIS_V1", reason: "COURT_ANALYSIS_CASE_REQUIRED" },
            // The keywords alone chose it ("Dostałem nakaz zapłaty z sądu…"): the general answer is what was asked for.
            ordersStagedSkill(laneTurnText, "analiza-sadowa-v6") || manualSkillPinned("analiza-sadowa-v6")
              ? LANE_NOTICES.caseRequired(WORKFLOW_NAMES.COURT_ANALYSIS_V1)
              : null
          );
          break courtLane;
        }

        const actor =
          responseAuthContext(res);
        options.caseAccessService
          .assertAccess(
            actor,
            courtCaseId,
            "WRITE"
          );
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              courtCaseId
            );
        const state =
          await options
            .caseAccessService
            .withCaseDataKey(
              actor,
              courtCaseId,
              "WRITE",
              async (
                caseDataKey
              ) => {
                const current =
                  await options
                    .courtAnalysisWorkflowStore!
                    .getCourtAnalysisState({
                      caseId:
                        courtCaseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    });
                if (current) {
                  return current;
                }
                return await options
                  .courtAnalysisWorkflowStore!
                  .saveCourtAnalysisState({
                    caseId:
                      courtCaseId,
                    caseDataKey,
                    keyVersion:
                      caseView
                        .keyVersion,
                    state:
                      createCourtAnalysisState(
                        courtCaseId
                      )
                  });
              }
            );

        if (state.stage === "COMPLETE") {
          toGeneralLane(
            { workflow: "COURT_ANALYSIS_V1", reason: "COURT_ANALYSIS_ALREADY_COMPLETE", reset: { kind: "court-analysis" } },
            LANE_NOTICES.workflowComplete(WORKFLOW_NAMES.COURT_ANALYSIS_V1)
          );
          break courtLane;
        }
        const permit =
          requireCourtAnalysisExecutionPermit(
            state
          );
        request.courtWorkflowContext = {
          stage:
            permit.stage,
          checkpoint:
            permit.checkpoint,
          ...(state.findings ? { findings: state.findings } : {})
        };
        courtContext = {
          caseId:
            courtCaseId,
          permit,
          state
        };
      }

      let chronologyContext:
        | {
            caseId: string;
            permit:
              ChronologyExecutionPermit;
            state:
              ChronologyState;
          }
        | null = null;

      chronologyLane: if (
        previewPlan.id ===
          "CHRONOLOGY_V1"
      ) {
        if (
          !options.caseAccessService ||
          !options
            .chronologyWorkflowStore
        ) {
          toGeneralLane(
            { workflow: "CHRONOLOGY_V1", reason: "CHRONOLOGY_STATE_SERVICE_UNAVAILABLE" },
            LANE_NOTICES.serviceUnavailable(WORKFLOW_NAMES.CHRONOLOGY_V1)
          );
          break chronologyLane;
        }

        const nonFirmCaseIds =
          new Set(
            sessionAttachments
              .filter(
                (attachment) =>
                  !isFirmScope(attachment.sourceScope)
              )
              .map(
                (attachment) =>
                  attachment.caseId
              )
              .filter(
                (
                  caseId
                ): caseId is string =>
                  Boolean(caseId)
              )
          );
        const chronologyCaseId =
          knowledge.caseId ??
          (
            nonFirmCaseIds.size === 1
              ? [
                  ...nonFirmCaseIds
                ][0]
              : undefined
          );
        if (!chronologyCaseId) {
          toGeneralLane(
            { workflow: "CHRONOLOGY_V1", reason: "CHRONOLOGY_CASE_REQUIRED" },
            LANE_NOTICES.caseRequired(WORKFLOW_NAMES.CHRONOLOGY_V1)
          );
          break chronologyLane;
        }

        const actor =
          responseAuthContext(res);
        options.caseAccessService
          .assertAccess(
            actor,
            chronologyCaseId,
            "WRITE"
          );
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              chronologyCaseId
            );

        const temporalRequired =
          chronologyTemporalGateRequired([
            request.query,
            ...sessionAttachments.flatMap(
              (attachment) =>
                attachment.chunks.map(
                  (chunk) =>
                    chunk.text
                )
            )
          ]);

        const state =
          await options
            .caseAccessService
            .withCaseDataKey(
              actor,
              chronologyCaseId,
              "WRITE",
              async (
                caseDataKey
              ) => {
                let current =
                  await options
                    .chronologyWorkflowStore!
                    .getChronologyState({
                      caseId:
                        chronologyCaseId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    });

                if (!current) {
                  current =
                    await options
                      .chronologyWorkflowStore!
                      .saveChronologyState({
                        caseId:
                          chronologyCaseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state:
                          createChronologyState(
                            chronologyCaseId
                          )
                      });
                }

                if (
                  temporalRequired &&
                  current.stage !== "COMPLETE" &&
                  !current
                    .temporalGateRequired
                ) {
                  const next =
                    requireChronologyTemporalGate(
                      current,
                      true
                    );
                  current =
                    await options
                      .chronologyWorkflowStore!
                      .saveChronologyState({
                        caseId:
                          chronologyCaseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state: next,
                        expectedRevision:
                          current.revision
                      });
                }
                return current;
              }
            );

        if (state.stage === "COMPLETE") {
          toGeneralLane(
            { workflow: "CHRONOLOGY_V1", reason: "CHRONOLOGY_ALREADY_COMPLETE", reset: { kind: "chronology" } },
            LANE_NOTICES.workflowComplete(WORKFLOW_NAMES.CHRONOLOGY_V1)
          );
          break chronologyLane;
        }
        const permit =
          requireChronologyExecutionPermit(
            state
          );
        request.chronologyWorkflowContext = {
          stage:
            permit.stage,
          checkpoint:
            permit.checkpoint,
          temporalGateRequired:
            state
              .temporalGateRequired,
          ...(state.findings ? { findings: state.findings } : {})
        };
        chronologyContext = {
          caseId:
            chronologyCaseId,
          permit,
          state
        };
      }

      let contractContext:
        | {
            caseId: string;
            permit:
              ContractExecutionPermit;
            state:
              ContractAnalysisState;
          }
        | null = null;

      contractLane: if (
        previewPlan.id ===
          "CONTRACT_ANALYSIS_V1"
      ) {
        if (
          !options.caseAccessService ||
          !options
            .contractWorkflowStore
        ) {
          toGeneralLane(
            { workflow: "CONTRACT_ANALYSIS_V1", reason: "CONTRACT_STATE_SERVICE_UNAVAILABLE" },
            LANE_NOTICES.serviceUnavailable(WORKFLOW_NAMES.CONTRACT_ANALYSIS_V1)
          );
          break contractLane;
        }

        const nonFirmCaseIds =
          new Set(
            sessionAttachments
              .filter(
                (attachment) =>
                  !isFirmScope(attachment.sourceScope)
              )
              .map(
                (attachment) =>
                  attachment.caseId
              )
              .filter(
                (
                  caseId
                ): caseId is string =>
                  Boolean(caseId)
              )
          );
        const contractCaseId =
          knowledge.caseId ??
          (
            nonFirmCaseIds.size === 1
              ? [
                  ...nonFirmCaseIds
                ][0]
              : undefined
          );
        if (!contractCaseId) {
          toGeneralLane(
            { workflow: "CONTRACT_ANALYSIS_V1", reason: "CONTRACT_CASE_REQUIRED" },
            LANE_NOTICES.caseRequired(WORKFLOW_NAMES.CONTRACT_ANALYSIS_V1)
          );
          break contractLane;
        }

        const actor =
          responseAuthContext(res);
        options.caseAccessService
          .assertAccess(
            actor,
            contractCaseId,
            "WRITE"
          );
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              contractCaseId
            );

        const state =
          await options
            .caseAccessService
            .withCaseDataKey(
              actor,
              contractCaseId,
              "WRITE",
              async (
                caseDataKey
              ) => {
                const current =
                  await options
                    .contractWorkflowStore!
                    .getContractAnalysisState({
                      caseId:
                        contractCaseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion
                    });
                if (current) return current;
                // The mode the request means (the chat's own rule, contract-mode.ts) is set here
                // (before: 409 CONTRACT_STATE_REQUIRED and a choice); the answer names it.
                const mode = suggestedContractMode(laneTurnText);
                const created = await options.contractWorkflowStore!.saveContractAnalysisState({
                  caseId: contractCaseId,
                  caseDataKey,
                  keyVersion: caseView.keyVersion,
                  state: createContractAnalysisState(contractCaseId, mode)
                });
                workflowLane = { workflow: "CONTRACT_ANALYSIS_V1", action: "STARTED", reason: "CONTRACT_STATE_REQUIRED", contractMode: mode };
                workflowNotices.push(LANE_NOTICES.contractModeSet(CONTRACT_MODE_LABELS[mode]));
                return created;
              }
            );
        if (state.stage === "COMPLETE") {
          toGeneralLane(
            { workflow: "CONTRACT_ANALYSIS_V1", reason: "CONTRACT_ALREADY_COMPLETE", reset: { kind: "contract-analysis" } },
            LANE_NOTICES.workflowComplete(WORKFLOW_NAMES.CONTRACT_ANALYSIS_V1)
          );
          break contractLane;
        }

        const permit =
          requireContractExecutionPermit(
            state,
            // A small contract: all its open steps in one answer (joinsContractSteps); a local model does one.
            !request.model.startsWith("local/") &&
              !asksForSingleSteps(parseSkillSelectionEnvelope(request.query).query) &&
              joinsContractSteps({
                files: (request.documentAttachments ?? []).length,
                chars: (request.documentAttachments ?? []).reduce((sum, attachment) => sum + attachment.chunks.reduce((total, chunk) => total + chunk.text.length, 0), 0)
              })
          );
        request.contractWorkflowContext = {
          mode:
            permit.mode,
          stage:
            permit.stage,
          checkpoint:
            permit.checkpoint,
          checkpoints:
            permit.checkpoints
        };
        contractContext = {
          caseId:
            contractCaseId,
          permit,
          state
        };
      }

      let orderedCaseContext:
        | {
            caseId: string;
            permit:
              OrderedCaseExecutionPermit;
            state:
              OrderedCaseWorkflowState;
          }
        | null = null;

      orderedLane: if (
        previewPlan.id ===
          "EVIDENCE_ANALYSIS_V1" ||
        previewPlan.id ===
          "WITNESS_QUESTIONING_V1"
      ) {
        const workflowId =
          previewPlan.id as
            OrderedCaseWorkflowId;
        if (
          !options.caseAccessService ||
          !options
            .orderedCaseWorkflowStore
        ) {
          toGeneralLane(
            { workflow: workflowId, reason: "ORDERED_WORKFLOW_STATE_SERVICE_UNAVAILABLE" },
            LANE_NOTICES.serviceUnavailable(WORKFLOW_NAMES[workflowId])
          );
          break orderedLane;
        }

        const nonFirmCaseIds =
          new Set(
            sessionAttachments
              .filter(
                (attachment) =>
                  !isFirmScope(attachment.sourceScope)
              )
              .map(
                (attachment) =>
                  attachment.caseId
              )
              .filter(
                (
                  caseId
                ): caseId is string =>
                  Boolean(caseId)
              )
          );
        const orderedCaseId =
          knowledge.caseId ??
          (
            nonFirmCaseIds.size === 1
              ? [
                  ...nonFirmCaseIds
                ][0]
              : undefined
          );
        if (!orderedCaseId) {
          toGeneralLane(
            { workflow: workflowId, reason: "ORDERED_WORKFLOW_CASE_REQUIRED" },
            LANE_NOTICES.caseRequired(WORKFLOW_NAMES[workflowId])
          );
          break orderedLane;
        }

        const actor =
          responseAuthContext(res);
        options.caseAccessService
          .assertAccess(
            actor,
            orderedCaseId,
            "WRITE"
          );
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              orderedCaseId
            );

        let state =
          await options
            .caseAccessService
            .withCaseDataKey(
              actor,
              orderedCaseId,
              "WRITE",
              async (
                caseDataKey
              ) => {
                let current =
                  await options
                    .orderedCaseWorkflowStore!
                    .getOrderedCaseWorkflowState({
                      caseId:
                        orderedCaseId,
                      workflowId,
                      caseDataKey,
                      keyVersion:
                        caseView.keyVersion
                    });
                if (!current) {
                  current =
                    await options
                      .orderedCaseWorkflowStore!
                      .saveOrderedCaseWorkflowState({
                        caseId:
                          orderedCaseId,
                        workflowId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state:
                          createOrderedCaseWorkflowState(
                            workflowId,
                            orderedCaseId
                          )
                      });
                }
                return current;
              }
            );

        // The rehearsal, the binder and the courtroom support are prepared on the user's word (SKILL.md, W4-W6
        // "na żądanie"), in any order; the ones passed over are closed as not ordered.
        if (workflowId === "WITNESS_QUESTIONING_V1" && !revisionAhead) {
          const optional = optionalWitnessTurn(state, parseSkillSelectionEnvelope(request.query).query);
          if (optional.kind === "RUN" || optional.kind === "FINISH") {
            const prior = state;
            if (optional.state !== prior) {
              state = await options.caseAccessService.withCaseDataKey(actor, orderedCaseId, "WRITE", (caseDataKey) =>
                options.orderedCaseWorkflowStore!.saveOrderedCaseWorkflowState({ caseId: orderedCaseId, workflowId, caseDataKey, keyVersion: caseView.keyVersion, state: optional.state, expectedRevision: prior.revision })
              );
            }
          }
          if (optional.kind === "FINISH") {
            res.json(witnessFinishedResponse(request, state, workflowNotices));
            return;
          }
          if (optional.kind === "ASIDE") {
            toGeneralLane(
              { workflow: workflowId, reason: "ORDERED_WORKFLOW_ALREADY_COMPLETE", reset: { kind: "ordered", workflowId } },
              LANE_NOTICES.witnessQuestionsReady
            );
            break orderedLane;
          }
        }
        if (state.status === "COMPLETE") {
          toGeneralLane(
            { workflow: workflowId, reason: "ORDERED_WORKFLOW_ALREADY_COMPLETE", reset: { kind: "ordered", workflowId } },
            LANE_NOTICES.workflowComplete(WORKFLOW_NAMES[workflowId])
          );
          break orderedLane;
        }
        let permit: ReturnType<typeof requireOrderedCaseExecutionPermit>;
        try {
          permit = requireOrderedCaseExecutionPermit(state);
        } catch (error) {
          // The client needs the workflow to offer its reset.
          if (error instanceof Error && error.message.startsWith("ORDERED_WORKFLOW_")) {
            throw new Error(`${error.message.split(":", 1)[0]}:${workflowId}`);
          }
          throw error;
        }
        // The witness procedure starts from the evidence analysis of the case (SKILL.md, ŹRÓDŁO 1 "bieżąca
        // sesja"): its assessment was asked for a second time (probe 2026-12-22).
        const evidenceAssessment =
          workflowId === "WITNESS_QUESTIONING_V1" && WITNESS_STEPS_WITH_EVIDENCE.has(permit.checkpoint)
            ? await options.caseAccessService
                .withCaseDataKey(actor, orderedCaseId, "WRITE", (caseDataKey) =>
                  options.orderedCaseWorkflowStore!.getOrderedCaseWorkflowState({ caseId: orderedCaseId, workflowId: "EVIDENCE_ANALYSIS_V1", caseDataKey, keyVersion: caseView.keyVersion })
                )
                .then((evidence) => evidence?.findings?.["AD-KROK3-WYKONANIE"]?.text ?? null)
                .catch(() => null)
            : null;
        const approval = permit.checkpoint === "CHECKPOINT-W2" ? witnessApproval(parseSkillSelectionEnvelope(request.query).query) : null;
        request
          .orderedCaseWorkflowContext = {
            workflowId,
            checkpoint:
              permit.checkpoint,
            revision:
              permit.revision,
            ...(approval ? { approved: approval } : {}),
            ...(state.findings ? { findings: state.findings } : {}),
            ...(evidenceAssessment ? { carried: [{ title: "ocena dowodów (AD-KROK3-WYKONANIE)", text: evidenceAssessment }] } : {})
          };
        orderedCaseContext = {
          caseId:
            orderedCaseId,
          permit,
          state
        };
      }

      if (
        processContext?.permit.mode ===
          "AUTO" &&
        options.caseAccessService &&
        options.processWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              processContext.caseId
            );

        const refreshCitations =
          async (
            result:
              SessionExecutionResponse
          ) => {
            if (
              !result.documentCitations ||
              result.documentCitations
                .length === 0
            ) {
              return;
            }
            if (!options.documentService) {
              throw new Error(
                "DOCUMENT_CITATION_SOURCE_UNAVAILABLE"
              );
            }
            const checked =
              await refreshDocumentCitations({
                result,
                documentService:
                  options.documentService,
                caseAccessService:
                  options.caseAccessService!,
                actor
              });
            result.documentCitationFreshness = {
              result: "PASS",
              checked
            };
          };

        // AUTO, stage W1: one model call does the active checkpoint and the next open one (one: three in
        // one answer shortened the reports, live run 2026-11-21),
        // each with its own report; the later ones close from their sections without another call
        // (2026-11-21: 16 checkpoints, each a model call of 4-5 minutes). A section that does not pass
        // the checkpoint's contract runs as its own turn, as before.
        const aheadSections = new Map<AheadCheckpoint, { result: SessionExecutionResponse; text: string; waiting: boolean }>();
        // Steps left in this request (PROCESS_AUTO_MAX_STEPS): work ahead beyond them would be thrown away.
        let autoStepsRun = 0;
        // A step answered but not saved (citations not confirmed, a state conflict): named in the answer.
        let autoSaveFailed: string | null = null;
        const autoAhead = stepsAhead();
        const aheadOf = (checkpoint: AheadCheckpoint, state: ProcessPleadingState): AheadCheckpoint[] =>
          joinedCheckpoints(checkpoint, state, Math.min(autoAhead, PROCESS_AUTO_MAX_STEPS - autoStepsRun - 1), pleadingEvidenceFiles);
        const auto =
          await runBoundedProcessAutoSequence<
            SessionExecutionResponse
          >({
            initialState:
              processContext.state,
            prepareState:
              async (expected) =>
                await options
                  .caseAccessService!
                  .withCaseDataKey(
                    actor,
                    processContext!
                      .caseId,
                    "WRITE",
                    async (
                      caseDataKey
                    ) => {
                      const current =
                        await options
                          .processWorkflowStore!
                          .getProcessPleadingState({
                            caseId:
                              processContext!
                                .caseId,
                            caseDataKey,
                            keyVersion:
                              caseView
                                .keyVersion
                          });
                      if (
                        !current ||
                        current.revision !==
                          expected.revision
                      ) {
                        throw new Error(
                          "PROCESS_PLEADING_STATE_CONFLICT"
                        );
                      }

                      let inventory:
                        ProcessEvidenceInventory = {
                          fileCount:
                            null,
                          complete:
                            false,
                          source:
                            "UNAVAILABLE"
                        };

                      if (
                        options
                          .secureCaseUploadStore
                      ) {
                        const uploads =
                          await options
                            .secureCaseUploadStore
                            .listUploads({
                              caseId:
                                processContext!
                                  .caseId,
                              caseDataKey,
                              keyVersion:
                                caseView
                                  .keyVersion
                            });
                        inventory =
                          evidenceInventoryFromUploads(
                            uploads,
                            "ENCRYPTED_CASE_UPLOADS"
                          );
                      } else if (
                        options
                          .caseFileStore
                          ?.listUploads
                      ) {
                        const uploads =
                          await options
                            .caseFileStore
                            .listUploads(
                              processContext!
                                .caseId
                            );
                        inventory =
                          evidenceInventoryFromUploads(
                            uploads,
                            "LEGACY_CASE_UPLOADS"
                          );
                      }

                      if (inventory.complete && inventory.fileCount !== null) pleadingEvidenceFiles = inventory.fileCount;
                      const applicability =
                        applyDeterministicProcessApplicability(
                          current,
                          inventory
                        );
                      if (
                        applicability.state
                          .revision ===
                        current.revision
                      ) {
                        return current;
                      }
                      return await options
                        .processWorkflowStore!
                        .saveProcessPleadingState({
                          caseId:
                            processContext!
                              .caseId,
                          caseDataKey,
                          keyVersion:
                            caseView
                              .keyVersion,
                          state:
                            applicability
                              .state,
                          expectedRevision:
                            current.revision
                        });
                    }
                  ),
            execute:
              async (
                permit,
                current
              ) => {
                const prepared = aheadSections.get(permit.checkpoint);
                aheadSections.delete(permit.checkpoint);
                autoStepsRun += 1;
                const ahead = prepared ? [] : aheadOf(permit.checkpoint, current);
                const nodeRequest:
                  SessionExecutionRequest = {
                    ...request,
                    processWorkflowContext: {
                      stage:
                        permit.stage,
                      checkpoint:
                        permit.checkpoint,
                      mode:
                        permit.mode,
                      register: processCheckpointRegister(current),
                      ...pleadingFacts(permit.checkpoint),
                      ...(await pleadingDraftContext(actor, processContext!.caseId, caseView.keyVersion, permit.checkpoint)),
                      ...(ahead.length ? { ahead } : {})
                    }
                  };
                // A checkpoint done ahead in the previous call: its section, checked by its own contract.
                // A section that asks the user: this checkpoint waits, as its own turn would have.
                if (prepared?.waiting) {
                  return { result: { ...prepared.result, answer: prepared.text, waitingForUser: true }, commit: true, waitingForUser: true, notApplicable: null };
                }
                const verdict = prepared ? aheadSectionVerdict(permit.checkpoint, prepared.text, pleadingFacts(permit.checkpoint)) : null;
                const usePrepared = Boolean(prepared && verdict?.closed);
                const nodeResult = usePrepared
                  ? { ...prepared!.result, answer: prepared!.text, waitingForUser: false }
                  : await completePleadingAnswer(
                      nodeRequest,
                      await options
                        .sessionExecutor!
                        .execute(
                          nodeRequest
                        )
                    );
                if (!usePrepared && ahead.length && typeof nodeResult.answer === "string") {
                  const sections = checkpointSections(nodeResult.answer, [permit.checkpoint, ...ahead]);
                  const asks = (text: string) => text.includes(WAIT_FOR_USER_MARKER);
                  // The question to the user belongs to the section that asks it (2026-11-21: CP-1b asked
                  // for the strategy and CP-1a, closed in the same answer, stayed open).
                  if (sections.size > 1 && !asks(sections.get(permit.checkpoint)!)) {
                    nodeResult.answer = sections.get(permit.checkpoint)!;
                    nodeResult.waitingForUser = false;
                    for (const next of ahead) {
                      const text = sections.get(next);
                      if (!text) break;
                      aheadSections.set(next, { result: nodeResult, text, waiting: asks(text) });
                      if (asks(text)) break;
                    }
                  }
                }
                let citationsFresh = true;
                try {
                  await refreshCitations(
                    nodeResult
                  );
                } catch (error) {
                  // The answer stays; the step is not saved over citations not confirmed (before: HTTP 409).
                  const code = saveAfterAnswerFailure(error);
                  if (!code?.startsWith("DOCUMENT_CITATION_SOURCE_")) throw error;
                  autoSaveFailed = code;
                  citationsFresh = false;
                }
                const commit =
                  citationsFresh &&
                  nodeResult.status ===
                    "DRAFT_PRESENTABLE" &&
                  nodeResult.workflow
                    ?.id ===
                    "PROCESS_PLEADING_V1" &&
                  processStepDone(nodeResult.workflow, permit.checkpoint);
                if (commit || (citationsFresh && nodeResult.status === "DRAFT_PRESENTABLE" && nodeResult.workflow?.id === "PROCESS_PLEADING_V1" && processStepWroteDraft(nodeResult.workflow, permit.checkpoint, nodeResult.finalization))) {
                  const draftProblems: string[] = [];
                  const draftNotices: string[] = [];
                  pleadingDraftWritten = (await recordPleadingStep(
                    actor,
                    processContext!.caseId,
                    caseView.keyVersion,
                    permit.checkpoint,
                    permit.stage,
                    nodeResult.answer ?? "",
                    draftProblems,
                    draftNotices
                  )) ?? pleadingDraftWritten;
                  if (draftProblems.length) nodeResult.answer = `${nodeResult.answer ?? ""}\n\n${pleadingDraftNotice(permit.checkpoint, draftProblems)}`;
                  for (const notice of draftNotices) nodeResult.answer = `${nodeResult.answer ?? ""}\n\n${notice}`;
                }
                return {
                  result:
                    nodeResult,
                  commit,
                  waitingForUser: nodeResult.waitingForUser === true && !(pleadingAnswered === permit.checkpoint && asksForStepApproval(permit.mode, permit.checkpoint, nodeResult.answer ?? "", pleadingFacts(permit.checkpoint))),
                  notApplicable: commit ? evaluateCheckpointOutput(permit.checkpoint, nodeResult.answer ?? "", pleadingFacts(permit.checkpoint)).notApplicable : null
                };
              },
            persist:
              async (
                previous,
                next
              ) =>
                await options
                  .caseAccessService!
                  .withCaseDataKey(
                    actor,
                    processContext!
                      .caseId,
                    "WRITE",
                    async (
                      caseDataKey
                    ) => {
                      const current =
                        await options
                          .processWorkflowStore!
                          .getProcessPleadingState({
                            caseId:
                              processContext!
                                .caseId,
                            caseDataKey,
                            keyVersion:
                              caseView
                                .keyVersion
                          });
                      if (
                        !current ||
                        current.revision !==
                          previous.revision
                      ) {
                        throw new Error(
                          "PROCESS_PLEADING_STATE_CONFLICT"
                        );
                      }
                      return await options
                        .processWorkflowStore!
                        .saveProcessPleadingState({
                          caseId:
                            processContext!
                              .caseId,
                          caseDataKey,
                          keyVersion:
                            caseView
                              .keyVersion,
                          state:
                            next,
                          expectedRevision:
                            previous
                              .revision
                        });
                    }
                  )
          });

        const lastSuccessful =
          auto.steps.at(-1)
            ?.result;
        const response =
          auto.blockedResult ??
          auto.waitingResult ??
          lastSuccessful;
        if (!response) {
          throw new Error(
            "PROCESS_PLEADING_AUTO_RESULT_MISSING"
          );
        }

        const answeredSteps = auto.steps.filter(
          (step) => typeof step.result.answer === "string" && step.result.answer.trim()
        );
        const waitingAnswer =
          auto.waitingResult?.answer?.trim() && answeredSteps.length > 0 && !answeredSteps.some((step) => step.result === auto.waitingResult)
            ? auto.waitingResult
            : null;
        // The step that stayed open: its text is kept (before: dropped after the closed steps) with what it lacks.
        const blockedAnswer = auto.stopped === "NODE_BLOCKED" ? auto.blockedResult?.answer?.trim() : undefined;
        const blockedCheckpoint = auto.stopped === "NODE_BLOCKED" ? nextRequiredProcessCheckpoint(auto.state) : null;
        autoSaveFailed = auto.saveFailed ?? autoSaveFailed;
        if (autoSaveFailed) workflowNotices.push(STEP_NOTICES.notSaved(WORKFLOW_NAMES.PROCESS_PLEADING_V1, autoSaveFailed));
        const blockedNotice =
          !autoSaveFailed && blockedCheckpoint && auto.blockedResult?.status === "DRAFT_PRESENTABLE"
            ? checkpointBlockedNotice(blockedCheckpoint, blockedStepMissing(blockedCheckpoint, blockedAnswer ?? ""))
            : null;
        const blockedJoined = (blockedNotice || autoSaveFailed) && blockedAnswer && answeredSteps.length > 0 ? auto.blockedResult! : null;
        // One numbering of the links over all the steps, with every step's citations.
        const joinedCitations = joinStepCitations([
          ...answeredSteps.map((step) => ({ text: step.result.answer!.trim(), citations: step.result.documentCitations ?? [] })),
          ...(waitingAnswer ? [{ text: waitingAnswer.answer!.trim(), citations: waitingAnswer.documentCitations ?? [] }] : []),
          ...(blockedJoined ? [{ text: blockedAnswer!, citations: blockedJoined.documentCitations ?? [] }] : [])
        ]);
        // The register and the disclaimers once, after the last step, not after each.
        const stepParts = withSingleStepFooter(joinedCitations.texts);
        const successfulAnswers = answeredSteps.map((step, index) =>
          [`## ${step.permit.checkpoint}`, stepParts.bodies[index]!].join("\n\n")
        );

        // Usage of the whole sequence, not of its last step (live run 2026-11-21: five checkpoints
        // reported as one model call with no cache reads).
        const stepUsages = [...auto.steps.map((step) => step.result.usage), ...(auto.waitingResult && !auto.steps.some((step) => step.result === auto.waitingResult) ? [auto.waitingResult.usage] : []), ...(auto.blockedResult ? [auto.blockedResult.usage] : [])].filter(
          (usage): usage is NonNullable<typeof usage> => Boolean(usage)
        );
        if (stepUsages.length > 1 && response.usage) {
          const total = { ...response.usage };
          for (const key of Object.keys(total) as Array<keyof typeof total>) {
            if (typeof total[key] === "number") (total as Record<string, number>)[key] = stepUsages.reduce((sum, usage) => sum + (Number((usage as Record<string, unknown>)[key]) || 0), 0);
          }
          response.usage = total;
        }
        // The checkpoint that asked the user closes the answer: its questions are last.
        if (waitingAnswer) {
          successfulAnswers.push(`## ${auto.state.pendingCheckpoint ?? "PYTANIA"}\n\n${stepParts.bodies.at(-1)!}`);
        }
        if ((blockedNotice || blockedJoined) && successfulAnswers.length > 0) {
          successfulAnswers.push([`## ${blockedCheckpoint}`, ...(blockedJoined ? [stepParts.bodies.at(-1)!] : []), ...(blockedNotice ? [blockedNotice] : [])].join("\n\n"));
        }
        if (stepParts.footer && successfulAnswers.length > 0) successfulAnswers.push(stepParts.footer);
        if (
          response.status ===
            "DRAFT_PRESENTABLE" &&
          successfulAnswers.length > 0
        ) {
          response.answer = withoutRepeatedLegislativeNotes(
            successfulAnswers.join(
              "\n\n---\n\n"
            )
          );
          if (joinedCitations.citations.length > 0) response.documentCitations = joinedCitations.citations;
          const joinedMarks = joinRestorations(
            [...answeredSteps.map((step) => step.result), ...(waitingAnswer ? [waitingAnswer] : []), ...(blockedJoined ? [blockedJoined] : [])].map((part) => ({
              text: part.answer ?? "",
              marks: part.restorations ?? []
            }))
          );
          if (joinedMarks.length > 0) response.restorations = joinedMarks;
        }

        if (blockedNotice && successfulAnswers.length === 0) response.answer = `${response.answer ?? ""}\n\n${blockedNotice}`.trimStart();

        // Task 10B: who read which module in every AUTO step, not only in the last one.
        response.audit = {
          ...response.audit,
          readsBySteps: auto.steps.map((step) => ({ checkpoint: step.permit.checkpoint, reads: step.result.audit?.reads ?? [] }))
        };
        response.processAuto = {
          maxSteps:
            PROCESS_AUTO_MAX_STEPS,
          stopped:
            auto.stopped,
          limitReached:
            auto.limitReached,
          steps:
            auto.steps.map(
              (step) => ({
                stage:
                  step.permit.stage,
                checkpoint:
                  step.permit
                    .checkpoint,
                revisionAfter:
                  step.revisionAfter,
                status:
                  step.result.status,
                ...(typeof step
                  .result.answer ===
                    "string"
                  ? {
                      answer:
                        step.result
                          .answer
                    }
                  : {})
              })
            )
        };
        if (pleadingReplyNote) response.answer = `${pleadingReplyNote}\n\n${response.answer ?? ""}`.trimEnd();
        const trimmedManual = response.context?.manualTrimmed;
        if (trimmedManual) workflowNotices.push(ATTACHMENT_NOTICES.manualTrimmed(trimmedManual));
        if (workflowNotices.length) {
          response.answer = withNotices(response.answer, workflowNotices);
          response.workflowNotices = [...workflowNotices];
        }
        if (response.restorations) response.restorations = anchorRestorations(response.answer ?? "", response.restorations);
        if (workflowLane) response.workflowLane = workflowLane;
        response.processWorkflow = {
          caseId:
            processContext.caseId,
          ...(pleadingDraftWritten ? { draftWritten: pleadingDraftWritten } : {}),
          ...(auto.state.pendingCheckpoint === "CP-PD" && pleadingEvidenceFiles !== undefined ? { awaitsDecision: pleadingEvidenceFiles >= BATCH_PLAN_DECISION_FILES } : {}),
          mode:
            auto.state.mode,
          revision:
            auto.state.revision,
          stage:
            auto.state.stage,
          documentStatus:
            auto.state
              .documentStatus,
          pendingCheckpoint:
            auto.state
              .pendingCheckpoint,
          checkpoints: {
            ...auto.state
              .checkpoints
          }
        };

        if (caseAllowsReidentification()) restoreSessionDocumentAliases(response, options.documentService, canRestoreDocument);
        res.json(response);
        return;
      }

      // A workflow skill chosen for a turn that has none of its state (the engine's state binding,
      // "Persisted … context is required"): the message is answered the general way with a note
      // (before: HTTP 422). The engine refuses before any model call, so nothing is lost.
      if (draftAccepted) {
        console.error("PLEADING_DRAFT_ACCEPTED", draftAccepted.caseId, draftAccepted.version);
        res.json(draftAcceptedResponse(request, draftAccepted, workflowNotices));
        return;
      }
      // A message put between the running workflow's steps (supplementary information, an additional
      // instruction): the step gets it as an element of its own and the case's work register keeps it.
      const runningLane: WorkflowLaneId | null = request.orderedCaseWorkflowContext
        ? null
        : request.contractWorkflowContext
          ? "CONTRACT_ANALYSIS_V1"
          : request.chronologyWorkflowContext
            ? "CHRONOLOGY_V1"
            : request.courtWorkflowContext
              ? "COURT_ANALYSIS_V1"
              : request.processWorkflowContext
                ? "PROCESS_PLEADING_V1"
                : null;
      const runningCheckpoint =
        request.orderedCaseWorkflowContext?.checkpoint ??
        request.contractWorkflowContext?.checkpoint ??
        request.chronologyWorkflowContext?.checkpoint ??
        request.courtWorkflowContext?.checkpoint ??
        request.processWorkflowContext?.checkpoint ??
        null;
      // A chain without a workflow of the case (a long letter in parts): the interjection goes with the query.
      const runningName = runningLane ? WORKFLOW_NAMES[runningLane] : request.orderedCaseWorkflowContext ? "ścieżka sprawy" : markedInterjection ? "bieżące zadanie" : null;
      const workflowStep = Boolean(runningLane || request.orderedCaseWorkflowContext);
      // Only between the steps: the message that starts the workflow (nothing closed yet) is its request.
      const closedBefore =
        courtContext?.state.closedCheckpoints.length ??
        contractContext?.state.closedCheckpoints.length ??
        chronologyContext?.state.closedCheckpoints.length ??
        orderedCaseContext?.state.closedCheckpoints.length ??
        (processContext ? Object.values(processContext.state.checkpoints).filter((status) => status === "CLOSED").length : 0);
      // A correction of a closed step (reviseCaseWorkflow): the reopened step runs with the command,
      // which is no interjection besides.
      const revisionRuns = Boolean(revisionAhead) && (runningLane ?? request.orderedCaseWorkflowContext?.workflowId ?? null) === revisionAhead?.workflow;
      if (revisionAhead && revisionRuns) {
        request.workflowRevisionBlock = revisionBlock(revisionAhead.revision, WORKFLOW_NAMES[revisionAhead.workflow], revisionAhead.reopened);
      }
      const interjection: WorkflowInterjection | null =
        // Remarks the pleading's step runs again with (UWAGI UŻYTKOWNIKA DO KROKU) are no interjection besides.
        !revisionRuns && !((pleadingRemarks as unknown) && runningLane === "PROCESS_PLEADING_V1") && runningName && knowledge.caseId && (!workflowStep || closedBefore > 0)
          ? workflowInterjection(turnMessage, parseSkillSelectionEnvelope(request.query).query, runningCheckpoint ? String(runningCheckpoint) : null, markedInterjection?.text ?? null)
          : null;
      if (interjection && runningName) {
        if (workflowStep) request.workflowInterjectionBlock = interjectionBlock(interjection, runningName);
        else request.query = `${request.query}\n\n${interjectionBlock(interjection, runningName)}`;
        request.onStep?.("PREPARE", `wtrącenie użytkownika (${{ INFORMACJA: "informacja", POLECENIE: "polecenie", PYTANIE: "pytanie", KOREKTA: "zmiana faktów" }[interjection.kind]}) między krokami`);
      }
      // A question or a task beside the pleading's pipeline that speaks of the letter gets its newest text:
      // the general way had only the files and asked the user to paste it (live replica 2026-12-22).
      if (!processContext && !contractContext && knowledge.caseId && !trivialChat && !draftAccepted && mentionsTheLetter(laneTurnText)) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService?.openCase(actor, knowledge.caseId);
          const { draft } = caseView ? await pleadingDraftContext(actor, knowledge.caseId, caseView.keyVersion, "CP-PEER") : {};
          if (draft) {
            const text = localModel && draft.text.length > LOCAL_CASE_MEMORY_CHARS ? `${draft.text.slice(0, LOCAL_CASE_MEMORY_CHARS)}\n[…dalsza część projektu pominięta (model lokalny)]` : draft.text;
            request.query = queryWithChronology(
              request.query,
              `# PROJEKT PISMA ZAPISANY W SPRAWIE — wersja ${draft.version} (stan roboczy; nie jest dokumentem z akt ani dowodem)\nJeżeli pytanie dotyczy pisma, odpowiadaj na podstawie tego tekstu; nie proś o jego wklejenie.\n${text}`
            );
            request.onStep?.("PREPARE", `projekt pisma ze sprawy (wersja ${draft.version})`);
          }
        } catch (error) {
          console.error("PLEADING_DRAFT_ASIDE_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      let executed: SessionExecutionResponse;
      try {
        executed = await options.sessionExecutor.execute(request);
      } catch (error) {
        if (!missingWorkflowState(error)) throw error;
        console.error("STATE_BINDING_GENERAL_LANE", (error as Error & { target?: string }).target);
        request.query = generalLaneQuery(request.query, executionSkillNames(options.registry));
        if (STATEFUL_WORKFLOW_SKILLS.has(request.primarySkill)) {
          const general = [...options.registry.skills.keys()].filter((name) => isDomainSkill(name)).sort()[0];
          if (!general) throw error;
          request.primarySkill = general;
          if (!request.model.startsWith("local/")) request.modelSelectsSkills = true;
        }
        delete request.guideContext;
        workflowNotices.push(LANE_NOTICES.withoutWorkflowState);
        executed = await options.sessionExecutor.execute(request);
      }
      const result = await completePleadingAnswer(request, executed);

      // Citations that could not be confirmed against the case's documents after the answer: the
      // answer is shown with a notice and no workflow step is saved over them (before: HTTP 409).
      let citationsUnsaved: string | null = null;
      if (
        result.documentCitations &&
        result.documentCitations.length > 0
      ) try {
        if (!options.documentService) {
          throw new Error(
            "DOCUMENT_CITATION_SOURCE_UNAVAILABLE"
          );
        }
        const actor =
          options.caseAccessService
            ? responseAuthContext(res)
            : undefined;
        const checked =
          await refreshDocumentCitations({
            result,
            documentService:
              options.documentService,
            ...(options.caseAccessService
              ? {
                  caseAccessService:
                    options.caseAccessService
                }
              : {}),
            ...(actor
              ? { actor }
              : {})
          });
        result.documentCitationFreshness = {
          result: "PASS",
          checked
        };
      } catch (error) {
        const code = saveAfterAnswerFailure(error);
        if (!code?.startsWith("DOCUMENT_CITATION_SOURCE_")) throw error;
        citationsUnsaved = code;
        // The quoted passages are not shown as the document's text: it changed or is not there.
        result.documentCitations = [];
        const lane = orderedCaseContext?.permit.workflowId ?? (contractContext ? "CONTRACT_ANALYSIS_V1" : chronologyContext ? "CHRONOLOGY_V1" : courtContext ? "COURT_ANALYSIS_V1" : processContext ? "PROCESS_PLEADING_V1" : null);
        workflowNotices.push(
          lane
            ? STEP_NOTICES.notSaved(WORKFLOW_NAMES[lane as WorkflowLaneId], code)
            : "Uwaga: nie udało się potwierdzić, że cytowane fragmenty dokumentów sprawy są aktualne (dokument zmieniony albo niedostępny). Sprawdź cytaty przed użyciem odpowiedzi."
        );
      }

      if (
        orderedCaseContext &&
        options.caseAccessService &&
        options
          .orderedCaseWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              orderedCaseContext.caseId
            );

        let state =
          orderedCaseContext.state;
        // The theses' step may ask for it already: then its approval opens the summary, not the theses again.
        // CHECKPOINT-W2 asks for the approval of the theses by itself: complete, it waits as done (awaitsDecision);
        // left open, the approval ran the summary once more (CLI test 2026-12-22). Approved before this turn, it closes also
        // when the model asks again: its questions are answered on the way to the questions, the summary is not written anew.
        const asksApproval =
          result.waitingForUser === true &&
          ["W2-THESES-AND-MODEL", "CHECKPOINT-W2"].includes(orderedCaseContext.permit.checkpoint) &&
          (request.orderedCaseWorkflowContext?.approved !== undefined || orderedCheckpointGaps(orderedCaseContext.permit.workflowId, orderedCaseContext.permit.checkpoint, result.answer ?? "").length === 0);
        const verdict = workflowStepVerdict(asksApproval ? { ...result, waitingForUser: false } : result, orderedCaseContext.permit.workflowId, citationsUnsaved === null && (markedDraftTurn(result) || (result.finalization === "PASS" && result.audit.result === "PASS" && result.workflow?.result === "PASS")) && contractStepBlocks(result, markedDraftTurn(result)).length === 0);
        const stepName = WORKFLOW_NAMES[orderedCaseContext.permit.workflowId as WorkflowLaneId];
        if (citationsUnsaved === null && !verdict.close && verdict.openReason) workflowNotices.push(STEP_NOTICES.citationsBlocked(stepName, orderedCaseContext.permit.checkpoint));
        if (citationsUnsaved === null && verdict.close) {
          try {
          if (
            !options
              .secureCaseArtifactStore
          ) {
            throw new Error(
              "WORKFLOW_AUDIT_STORE_UNAVAILABLE"
            );
          }

          state =
            await options
              .caseAccessService
              .withCaseDataKey(
                actor,
                orderedCaseContext.caseId,
                "WRITE",
                async (
                  caseDataKey
                ) => {
                  const current =
                    await options
                      .orderedCaseWorkflowStore!
                      .getOrderedCaseWorkflowState({
                        caseId:
                          orderedCaseContext!
                            .caseId,
                        workflowId:
                          orderedCaseContext!
                            .permit
                            .workflowId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  if (!current) {
                    throw new Error(
                      "ORDERED_WORKFLOW_STATE_CONFLICT"
                    );
                  }

                  const auditArtifact =
                    await persistWorkflowAuditArtifact({
                      store:
                        options
                          .secureCaseArtifactStore!,
                      caseId:
                        orderedCaseContext!
                          .caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      createdByUserId:
                        actor.user
                          .userId,
                      workflowId:
                        orderedCaseContext!
                          .permit
                          .workflowId,
                      checkpoint:
                        orderedCaseContext!
                          .permit
                          .checkpoint,
                      result,
                      verdict
                    });

                  try {
                    // The step's answer is kept for the later steps (task 03.4).
                    const notApplicable = orderedStepNotApplicable(orderedCaseContext!.permit.checkpoint, result.answer ?? "", current.findings);
                    const next = withOrderedFinding(
                      notApplicable
                        ? markOrderedCaseCheckpointNotApplicable(current, orderedCaseContext!.permit, notApplicable, [auditArtifact.auditRef])
                        : completeOrderedCaseExecution(current, orderedCaseContext!.permit, [auditArtifact.auditRef]),
                      orderedCaseContext!.permit.checkpoint,
                      typeof result.answer === "string" ? result.answer : ""
                    );
                    return await options
                      .orderedCaseWorkflowStore!
                      .saveOrderedCaseWorkflowState({
                        caseId:
                          orderedCaseContext!
                            .caseId,
                        workflowId:
                          orderedCaseContext!
                            .permit
                            .workflowId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state: next,
                        expectedRevision:
                          current.revision
                      });
                  } catch (error) {
                    await options
                      .secureCaseArtifactStore!
                      .deleteArtifact({
                        caseId:
                          orderedCaseContext!
                            .caseId,
                        artifactId:
                          auditArtifact
                            .artifactId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                    throw error;
                  }
                }
              );
            if (verdict.warnings.length) workflowNotices.push(STEP_NOTICES.closedAsDraft(stepName, orderedCaseContext.permit.checkpoint, verdict.warnings));
          } catch (error) {
            const code = saveAfterAnswerFailure(error);
            if (!code) throw error;
            console.error("WORKFLOW_STEP_NOT_SAVED", code);
            workflowNotices.push(STEP_NOTICES.notSaved(stepName, code));
          }
        }

        const remaining = witnessStepsRemaining(state);
        const witnessOffer = remaining.length > 0 && !userTurns(parseSkillSelectionEnvelope(request.query).query).some((turn) => requestedWitnessSteps(turn).some((step) => remaining.includes(step)));
        const notOrdered = state.history.filter((event) => event.outcome === "NA").map((event) => event.checkpoint);
        result.orderedCaseWorkflow = {
          // SKILL.md, CHECKPOINT-W2: "system CZEKA", the questions come after the user's remarks.
          // W4-W6 only when ordered: the offer after the questions (and after each of them) waits for the user.
          ...((orderedCaseContext.permit.checkpoint === "CHECKPOINT-W2" && nextOrderedCaseCheckpoint(state) === "W3-QUESTIONS" && (asksApproval || request.orderedCaseWorkflowContext?.approved !== "ALL")) || (asksApproval && orderedCaseContext.permit.checkpoint === "W2-THESES-AND-MODEL") || witnessOffer ? { awaitsDecision: true } : {}),
          ...(notOrdered.length ? { notApplicable: notOrdered } : {}),
          workflowId:
            state.workflowId,
          caseId:
            state.caseId,
          revision:
            state.revision,
          status:
            state.status,
          nextCheckpoint:
            nextOrderedCaseCheckpoint(
              state
            ),
          closedCheckpoints: [
            ...state
              .closedCheckpoints
          ]
        };
      }

      if (
        contractContext &&
        options.caseAccessService &&
        options
          .contractWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              contractContext.caseId
            );

        let state =
          contractContext.state;
        if (result.workflow?.id === "CONTRACT_ANALYSIS_V1" && result.status === "DRAFT_PRESENTABLE") {
          process.stderr.write(
            `CONTRACT_CHECKPOINT_CHECK:${JSON.stringify({ checkpoints: contractContext.permit.checkpoints, finalization: result.finalization, audit: result.audit.result, closed: result.audit.closed, workflow: result.workflow.result, marked: result.workflow.markedDraftOnly ?? null, draftDone: contractDraftStepDone(result, contractContext.permit.checkpoints), waiting: result.waitingForUser ?? null, blockedSteps: blockedAuditSteps(result), blockedChecks: (result.gateI?.checks ?? []).filter((check) => check.result !== "PASS").map((check) => `${check.id}:${check.detail ?? ""}`) })}\n`
          );
        }
        const verdict = workflowStepVerdict(result, "CONTRACT_ANALYSIS_V1", citationsUnsaved === null && (contractDraftStepDone(result, contractContext.permit.checkpoints) || (result.finalization === "PASS" && result.audit.result === "PASS" && result.workflow?.result === "PASS")) && contractStepBlocks(result, contractDraftStepDone(result, contractContext.permit.checkpoints)).length === 0);
        const stepName = WORKFLOW_NAMES.CONTRACT_ANALYSIS_V1;
        if (citationsUnsaved === null && !verdict.close && verdict.openReason) workflowNotices.push(STEP_NOTICES.citationsBlocked(stepName, contractContext.permit.checkpoints));
        if (citationsUnsaved === null && verdict.close) {
          try {
          if (
            !options
              .secureCaseArtifactStore
          ) {
            throw new Error(
              "WORKFLOW_AUDIT_STORE_UNAVAILABLE"
            );
          }

          state =
            await options
              .caseAccessService
              .withCaseDataKey(
                actor,
                contractContext.caseId,
                "WRITE",
                async (
                  caseDataKey
                ) => {
                  const current =
                    await options
                      .contractWorkflowStore!
                      .getContractAnalysisState({
                        caseId:
                          contractContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  if (!current) {
                    throw new Error(
                      "CONTRACT_STATE_CONFLICT"
                    );
                  }

                  const auditArtifact =
                    await persistWorkflowAuditArtifact({
                      store:
                        options
                          .secureCaseArtifactStore!,
                      caseId:
                        contractContext!
                          .caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      createdByUserId:
                        actor.user
                          .userId,
                      workflowId:
                        "CONTRACT_ANALYSIS_V1",
                      checkpoint:
                        contractContext!
                          .permit
                          .checkpoint,
                      result,
                      verdict
                    });

                  try {
                    const next =
                      completeContractExecution(
                        current,
                        contractContext!
                          .permit,
                        [
                          auditArtifact
                            .auditRef
                        ],
                        // Every checkpoint of the turn the answer's trace closes.
                        contractCheckpointsClosedByAnswer(
                          typeof result.answer === "string" ? result.answer : "",
                          contractContext!.permit.checkpoints
                        )
                      );
                    return await options
                      .contractWorkflowStore!
                      .saveContractAnalysisState({
                        caseId:
                          contractContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state: next,
                        expectedRevision:
                          current.revision
                      });
                  } catch (error) {
                    await options
                      .secureCaseArtifactStore!
                      .deleteArtifact({
                        caseId:
                          contractContext!
                            .caseId,
                        artifactId:
                          auditArtifact
                            .artifactId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                    throw error;
                  }
                }
              );
            if (verdict.warnings.length) workflowNotices.push(STEP_NOTICES.closedAsDraft(stepName, contractContext.permit.checkpoints, verdict.warnings));
          } catch (error) {
            const code = saveAfterAnswerFailure(error);
            if (!code) throw error;
            console.error("WORKFLOW_STEP_NOT_SAVED", code);
            workflowNotices.push(STEP_NOTICES.notSaved(stepName, code));
          }
        }

        result.contractWorkflow = {
          caseId:
            contractContext.caseId,
          revision:
            state.revision,
          mode:
            state.mode,
          stage:
            state.stage,
          nextCheckpoint:
            nextContractCheckpoint(
              state
            ),
          closedCheckpoints: [
            ...state
              .closedCheckpoints
          ]
        };
      }

      if (
        chronologyContext &&
        options.caseAccessService &&
        options
          .chronologyWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              chronologyContext.caseId
            );

        let state =
          chronologyContext.state;
        const verdict = workflowStepVerdict(result, "CHRONOLOGY_V1", citationsUnsaved === null && (markedDraftTurn(result) || (result.finalization === "PASS" && result.audit.result === "PASS" && result.workflow?.result === "PASS")) && contractStepBlocks(result, markedDraftTurn(result)).length === 0);
        const stepName = WORKFLOW_NAMES.CHRONOLOGY_V1;
        if (citationsUnsaved === null && !verdict.close && verdict.openReason) workflowNotices.push(STEP_NOTICES.citationsBlocked(stepName, chronologyContext.permit.checkpoint));
        if (citationsUnsaved === null && verdict.close) {
          try {
          if (
            !options
              .secureCaseArtifactStore
          ) {
            throw new Error(
              "WORKFLOW_AUDIT_STORE_UNAVAILABLE"
            );
          }

          state =
            await options
              .caseAccessService
              .withCaseDataKey(
                actor,
                chronologyContext.caseId,
                "WRITE",
                async (
                  caseDataKey
                ) => {
                  const current =
                    await options
                      .chronologyWorkflowStore!
                      .getChronologyState({
                        caseId:
                          chronologyContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  if (!current) {
                    throw new Error(
                      "CHRONOLOGY_STATE_CONFLICT"
                    );
                  }

                  const auditArtifact =
                    await persistWorkflowAuditArtifact({
                      store:
                        options
                          .secureCaseArtifactStore!,
                      caseId:
                        chronologyContext!
                          .caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      createdByUserId:
                        actor.user
                          .userId,
                      workflowId:
                        "CHRONOLOGY_V1",
                      checkpoint:
                        chronologyContext!
                          .permit
                          .checkpoint,
                      result,
                      verdict
                    });

                  try {
                    const next = withChronologyFinding(
                      completeChronologyExecution(current, chronologyContext!.permit, [auditArtifact.auditRef]),
                      chronologyContext!.permit.checkpoint,
                      result.answer ?? ""
                    );
                    return await options
                      .chronologyWorkflowStore!
                      .saveChronologyState({
                        caseId:
                          chronologyContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state: next,
                        expectedRevision:
                          current.revision
                      });
                  } catch (error) {
                    await options
                      .secureCaseArtifactStore!
                      .deleteArtifact({
                        caseId:
                          chronologyContext!
                            .caseId,
                        artifactId:
                          auditArtifact
                            .artifactId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                    throw error;
                  }
                }
              );
            if (verdict.warnings.length) workflowNotices.push(STEP_NOTICES.closedAsDraft(stepName, chronologyContext.permit.checkpoint, verdict.warnings));
          } catch (error) {
            const code = saveAfterAnswerFailure(error);
            if (!code) throw error;
            console.error("WORKFLOW_STEP_NOT_SAVED", code);
            workflowNotices.push(STEP_NOTICES.notSaved(stepName, code));
          }
        }

        result.chronologyWorkflow = {
          caseId:
            chronologyContext.caseId,
          revision:
            state.revision,
          stage:
            state.stage,
          temporalGateRequired:
            state
              .temporalGateRequired,
          nextCheckpoint:
            nextChronologyCheckpoint(
              state
            ),
          closedCheckpoints: [
            ...state
              .closedCheckpoints
          ]
        };
      }

      if (
        courtContext &&
        options.caseAccessService &&
        options
          .courtAnalysisWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              courtContext.caseId
            );

        let state =
          courtContext.state;
        // The last step is a question by itself ("Czy wygenerować dokument procesowy?"): asked, it is done. Left
        // open, the analysis never ended and "Kontynuuj" offered the pleading again (CLI test 2026-12-22).
        const offered = courtContext.permit.checkpoint === "PROCESS_PLEADING_OFFER_PRESENTED" && result.waitingForUser === true;
        const verdict = workflowStepVerdict(offered ? { ...result, waitingForUser: false } : result, "COURT_ANALYSIS_V1", citationsUnsaved === null && (markedDraftTurn(result) || (result.finalization === "PASS" && result.audit.result === "PASS" && result.workflow?.result === "PASS")) && contractStepBlocks(result, markedDraftTurn(result)).length === 0);
        const stepName = WORKFLOW_NAMES.COURT_ANALYSIS_V1;
        if (citationsUnsaved === null && !verdict.close && verdict.openReason) workflowNotices.push(STEP_NOTICES.citationsBlocked(stepName, courtContext.permit.checkpoint));
        if (citationsUnsaved === null && verdict.close) {
          try {
          if (
            !options
              .secureCaseArtifactStore
          ) {
            throw new Error(
              "WORKFLOW_AUDIT_STORE_UNAVAILABLE"
            );
          }

          state =
            await options
              .caseAccessService
              .withCaseDataKey(
                actor,
                courtContext.caseId,
                "WRITE",
                async (
                  caseDataKey
                ) => {
                  const current =
                    await options
                      .courtAnalysisWorkflowStore!
                      .getCourtAnalysisState({
                        caseId:
                          courtContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  if (!current) {
                    throw new Error(
                      "COURT_ANALYSIS_STATE_CONFLICT"
                    );
                  }

                  const auditArtifact =
                    await persistWorkflowAuditArtifact({
                      store:
                        options
                          .secureCaseArtifactStore!,
                      caseId:
                        courtContext!
                          .caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      createdByUserId:
                        actor.user
                          .userId,
                      workflowId:
                        "COURT_ANALYSIS_V1",
                      checkpoint:
                        courtContext!
                          .permit
                          .checkpoint,
                      result,
                      verdict
                    });

                  try {
                    const next = withCourtFinding(
                      completeCourtAnalysisExecution(current, courtContext!.permit, [auditArtifact.auditRef]),
                      courtContext!.permit.checkpoint,
                      result.answer ?? ""
                    );
                    return await options
                      .courtAnalysisWorkflowStore!
                      .saveCourtAnalysisState({
                        caseId:
                          courtContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion,
                        state: next,
                        expectedRevision:
                          current.revision
                      });
                  } catch (error) {
                    await options
                      .secureCaseArtifactStore!
                      .deleteArtifact({
                        caseId:
                          courtContext!
                            .caseId,
                        artifactId:
                          auditArtifact
                            .artifactId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                    throw error;
                  }
                }
              );
            if (verdict.warnings.length) workflowNotices.push(STEP_NOTICES.closedAsDraft(stepName, courtContext.permit.checkpoint, verdict.warnings));
          } catch (error) {
            const code = saveAfterAnswerFailure(error);
            if (!code) throw error;
            console.error("WORKFLOW_STEP_NOT_SAVED", code);
            workflowNotices.push(STEP_NOTICES.notSaved(stepName, code));
          }
        }

        // "GATE: RAPORT KOŃCOWY ZATWIERDZONY: NIE": no block (the step closes as a draft), but the report is not
        // started behind the user's back; the gate's list of gaps goes with it.
        const gateRefused = courtContext.permit.checkpoint === "FINAL_GATE_APPROVED" && state.stage === "FINAL_REPORT" && finalGateRefused(result.answer ?? "");
        if (gateRefused) workflowNotices.push(STEP_NOTICES.gateRefused);
        result.courtWorkflow = {
          ...(gateRefused ? { awaitsDecision: true } : {}),
          caseId:
            courtContext.caseId,
          revision:
            state.revision,
          stage:
            state.stage,
          nextCheckpoint:
            nextCourtAnalysisCheckpoint(
              state
            ),
          closedCheckpoints: [
            ...state
              .closedCheckpoints
          ]
        };
      }

      if (
        processContext &&
        options.caseAccessService &&
        options.processWorkflowStore
      ) {
        const actor =
          responseAuthContext(res);
        const caseView =
          options.caseAccessService
            .openCase(
              actor,
              processContext.caseId
            );

        let state =
          processContext.state;
        let stepSaveFailed = citationsUnsaved !== null;
        // One answer that did several steps: each is closed from its own part and kept as its own finding.
        const joined = splitJoinedAnswer({
          answer: result.answer ?? "",
          checkpoint: processContext.permit.checkpoint,
          ahead: joinedSteps,
          mode: processContext.permit.mode,
          factsOf: pleadingFacts
        });
        const ownAnswer = joined?.own ?? result.answer ?? "";
        let joinedClosed: JoinedStep[] = [];
        if (
          !stepSaveFailed &&
          result.status ===
            "DRAFT_PRESENTABLE" &&
          result.workflow?.id ===
            "PROCESS_PLEADING_V1" &&
          processStepDone(result.workflow, processContext.permit.checkpoint) &&
          // A checkpoint that asked the user stays open until the reply, except for the approval of its result.
          (result.waitingForUser !== true ||
            joined !== null ||
            asksForStepApproval(processContext.state.mode, processContext.permit.checkpoint, result.answer ?? "", pleadingFacts(processContext.permit.checkpoint)))
        ) try {
          state =
            await options
              .caseAccessService
              .withCaseDataKey(
                actor,
                processContext.caseId,
                "WRITE",
                async (
                  caseDataKey
                ) => {
                  const current =
                    await options
                      .processWorkflowStore!
                      .getProcessPleadingState({
                        caseId:
                          processContext!
                            .caseId,
                        caseDataKey,
                        keyVersion:
                          caseView
                            .keyVersion
                      });
                  if (!current) {
                    throw new Error(
                      "PROCESS_PLEADING_STATE_CONFLICT"
                    );
                  }
                  let next =
                    completeProcessExecution(
                      current,
                      processContext!
                        .permit,
                      evaluateCheckpointOutput(processContext!.permit.checkpoint, ownAnswer, pleadingFacts(processContext!.permit.checkpoint)).notApplicable
                    );
                  // The informational steps before the last one need no confirmation of their own (CP-GATE §3C).
                  const closedAhead: JoinedStep[] = [];
                  for (const step of joined?.closed ?? []) {
                    const open = closePendingStep(next, pleadingEvidenceFiles);
                    if (!["W1", "PRE_W2", "W3"].includes(open.stage) || nextRequiredProcessCheckpoint(open) !== step.checkpoint) break;
                    next = completeProcessExecution(open, requireProcessExecutionPermit(open), step.notApplicable);
                    closedAhead.push(step);
                  }
                  joinedClosed = closedAhead;
                  return await options
                    .processWorkflowStore!
                    .saveProcessPleadingState({
                      caseId:
                        processContext!
                          .caseId,
                      caseDataKey,
                      keyVersion:
                        caseView
                          .keyVersion,
                      state: next,
                      expectedRevision:
                        current.revision
                    });
                }
              );
        } catch (error) {
          // Saved after the answer: a conflict shows the answer with a notice (before: HTTP 409).
          const code = saveAfterAnswerFailure(error);
          if (!code) throw error;
          console.error("WORKFLOW_STEP_NOT_SAVED", code);
          stepSaveFailed = true;
          workflowNotices.push(STEP_NOTICES.notSaved(WORKFLOW_NAMES.PROCESS_PLEADING_V1, code));
        }

        if (
          !stepSaveFailed &&
          result.status === "DRAFT_PRESENTABLE" &&
          result.workflow?.id === "PROCESS_PLEADING_V1" &&
          processStepWroteDraft(result.workflow, processContext.permit.checkpoint, result.finalization)
        ) {
          const draftProblems: string[] = [];
          const draftNotices: string[] = [];
          pleadingDraftWritten =
            (await recordPleadingStep(
              actor,
              processContext.caseId,
              caseView.keyVersion,
              processContext.permit.checkpoint,
              processContext.permit.stage,
              ownAnswer,
              draftProblems,
              draftNotices
            )) ?? pleadingDraftWritten;
          for (const step of joinedClosed) {
            await recordPleadingStep(actor, processContext.caseId, caseView.keyVersion, step.checkpoint, CHECKPOINT_STAGE[step.checkpoint], step.text, draftProblems, draftNotices);
          }
          if (draftProblems.length) result.answer = `${result.answer ?? ""}\n\n${pleadingDraftNotice(processContext.permit.checkpoint, draftProblems)}`;
          for (const notice of draftNotices) result.answer = `${result.answer ?? ""}\n\n${notice}`;
        }

        // The step stayed open (the contract after its correction rounds): the user is told what is missing.
        if (
          result.status === "DRAFT_PRESENTABLE" &&
          result.workflow?.id === "PROCESS_PLEADING_V1" &&
          !processStepDone(result.workflow, processContext.permit.checkpoint) &&
          result.waitingForUser !== true
        ) {
          const checkpoint = processContext.permit.checkpoint;
          result.answer = `${result.answer ?? ""}\n\n${
            checkpoint === "CP-PEER" && result.workflow.peerVerdict === "PEER-STOP"
              ? PEER_STOP_NOTICE
              : checkpointBlockedNotice(checkpoint, blockedStepMissing(checkpoint, result.answer ?? ""))
          }`.trimStart();
        }

        if (pleadingReplyNote) result.answer = `${pleadingReplyNote}\n\n${result.answer ?? ""}`.trimEnd();
        result.processWorkflow = {
          caseId:
            processContext.caseId,
          ...(pleadingDraftWritten ? { draftWritten: pleadingDraftWritten } : {}),
          ...(state.pendingCheckpoint === "CP-PD" && pleadingEvidenceFiles !== undefined ? { awaitsDecision: pleadingEvidenceFiles >= BATCH_PLAN_DECISION_FILES } : {}),
          mode: state.mode,
          revision: state.revision,
          stage: state.stage,
          documentStatus:
            state.documentStatus,
          pendingCheckpoint:
            state.pendingCheckpoint,
          checkpoints: {
            ...state.checkpoints
          }
        };
      }

      const restoredFromDocuments = caseAllowsReidentification()
        ? restoreSessionDocumentAliases(result, options.documentService, canRestoreDocument)
        : [];
      if (appliedTemplate) result.firmTemplateApplied = appliedTemplate;
      // A chronology result is kept as the case's timeline (case memory) for the later work.
      const timelineToKeep =
        knowledge.caseId && options.caseMemoryStore && options.caseAccessService
          ? chronologyFromAnswer({
              answer: result.answer,
              status: result.status,
              ...(result.taskSkill ? { taskSkill: result.taskSkill } : {}),
              reportClosed:
                chronologyContext?.permit.checkpoint === "CHRONOLOGY_REPORT_COMPLETE" &&
                result.chronologyWorkflow?.closedCheckpoints.includes("CHRONOLOGY_REPORT_COMPLETE") === true,
              sessionId: result.sessionId
            })
          : null;
      // The court analysis's fact-norm and strategic matrices written in this answer: kept in the case file.
      const matricesToKeep =
        knowledge.caseId && options.caseMemoryStore && options.caseAccessService && result.status === "DRAFT_PRESENTABLE"
          ? analysisMatricesFromAnswer(result.answer, undefined, result.sessionId)
          : [];
      const overviewToKeep =
        knowledge.caseId && options.caseMemoryStore && options.caseAccessService
          ? overviewFromAnswer({ answer: result.answer, status: result.status, requested: overviewAsked, sessionId: result.sessionId })
          : null;
      // The register of the case's work: documents analysed (pages), the chronology, workflows done.
      const completedWorkflows = [
        result.courtWorkflow?.stage === "COMPLETE" ? "COURT_ANALYSIS_V1" : null,
        result.contractWorkflow?.stage === "COMPLETE" ? "CONTRACT_ANALYSIS_V1" : null,
        result.chronologyWorkflow?.stage === "COMPLETE" ? "CHRONOLOGY_V1" : null,
        result.orderedCaseWorkflow?.status === "COMPLETE" ? result.orderedCaseWorkflow.workflowId : null,
        result.processWorkflow?.documentStatus === "FINAL" ? "PROCESS_PLEADING_V1" : null
      ].filter((id): id is string => Boolean(id));
      // Points left open (to verify, to research) and settled: kept in the case memory with
      // their label and sent with every later message, past the trimmed conversation.
      const announced = result.pipelineNext?.choices?.some((choice) => choice.kind === "CONTINUE")
        ? (result.answer ?? "").split(/⚖️/u)[0]!.replace(/\s+/gu, " ").trim().slice(0, 200)
        : null;
      const issues = result.status === "DRAFT_PRESENTABLE"
        ? turnIssues({ blockedReferences: result.blockedReferences, evidence: result.evidence, announcedStep: announced, answer: result.answer ?? "" })
        : { open: [], resolved: [], gapsListed: false };
      // A fact the user corrected (applyFactCorrectionGate): kept in the register, so later
      // turns of any thread use it although the conversation that said it is trimmed.
      const correction = request.factCorrection && result.status === "DRAFT_PRESENTABLE" ? latestUserMessage(parseSkillSelectionEnvelope(request.query).query).trim() : "";
      // An interjection the step took: its line stays in the work register for the later steps.
      const interjectionKept = interjection && runningName && result.status === "DRAFT_PRESENTABLE" ? interjectionLabel(interjection, runningName) : "";
      if (interjectionKept && interjection) result.workflowInterjection = { kind: interjection.kind, checkpoint: interjection.checkpoint };
      // The correction stays binding for the later steps (the work register), and the answer says first
      // which steps opened again (CP-GATE §7.2: the reset is announced).
      const revisionKept = revisionAhead && revisionRuns && result.status === "DRAFT_PRESENTABLE" ? revisionLabel(revisionAhead.revision, WORKFLOW_NAMES[revisionAhead.workflow], revisionAhead.reopened) : "";
      if (revisionAhead && revisionRuns) {
        result.workflowRevision = { workflow: revisionAhead.workflow, checkpoint: revisionAhead.revision.checkpoint, label: revisionAhead.revision.label, basis: revisionAhead.revision.basis, reopened: revisionAhead.reopened };
        if (typeof result.answer === "string") result.answer = `${revisionNotice(revisionAhead.revision, revisionAhead.reopened)}\n\n${result.answer}`;
      }
      // Remarks to a pleading's step bind its later steps too (comparison with the chat 2026-12-21: in the
      // chat they are lost once the conversation is trimmed; before, they reached only the step sent back).
      // Set inside the pleading's closure: TypeScript narrows the outer `let` to null without the cast.
      const remarksSent = pleadingRemarks as { checkpoint: string; remarks: string } | null;
      const remarksKept =
        remarksSent && runningLane === "PROCESS_PLEADING_V1" && result.status === "DRAFT_PRESENTABLE"
          ? `polecenie poprawki w „${WORKFLOW_NAMES.PROCESS_PLEADING_V1}” do etapu ${remarksSent.checkpoint}: ${remarksSent.remarks}`.slice(0, MAX_WORK_LABEL)
          : "";
      const workChanged =
        Boolean(correction) ||
        Boolean(interjectionKept) ||
        Boolean(revisionKept) ||
        Boolean(remarksKept) ||
        result.status === "DRAFT_PRESENTABLE" &&
        ((result.documentAnalysis && result.documentCoverage?.length) || timelineToKeep || completedWorkflows.length ||
          issues.open.length ||
          caseWork.some(
            (item) =>
              item.kind === "OPEN_ISSUE" &&
              item.status === "OPEN" &&
              (issues.resolved.includes(item.key.slice("ISSUE:".length)) || (issues.gapsListed && item.key.startsWith("ISSUE:brak:")))
          ));
      if (knowledge.caseId && options.caseMemoryStore && options.caseAccessService && (timelineToKeep || overviewToKeep || matricesToKeep.length || workChanged)) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          const now = new Date().toISOString();
          await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", async (caseDataKey) => {
            const key = { caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion };
            const current = await options.caseMemoryStore!.getCaseMemory(key);
            await options.caseMemoryStore!.saveCaseMemory({
              ...key,
              ...(timelineToKeep && !keepsEarlierTimeline(current.chronology, timelineToKeep) ? { chronology: timelineToKeep } : {}),
              ...(overviewToKeep ? { overview: overviewToKeep } : {}),
              ...(matricesToKeep.length ? { analysisMatrices: matricesToKeep } : {}),
              ...(workChanged
                ? {
                    work: recordCaseWork(current.work ?? caseWork, {
                      now,
                      ...(result.taskSkill ? { skill: result.taskSkill } : {}),
                      ...(result.documentAnalysis ? { documentAnalysis: true } : {}),
                      ...(result.documentCoverage ? { coverage: result.documentCoverage } : {}),
                      chronologySaved: Boolean(timelineToKeep),
                      completedWorkflows,
                      openIssues: issues.open,
                      resolvedIssues: issues.resolved,
                      gapsListed: issues.gapsListed,
                      ...(correction ? { corrections: [correction] } : {}),
                      ...(interjectionKept || revisionKept || remarksKept ? { interjections: [interjectionKept, revisionKept, remarksKept].filter(Boolean) } : {})
                    })
                  }
                : {})
            });
          });
          if (timelineToKeep) result.chronologySaved = { updatedAt: timelineToKeep.updatedAt };
        } catch (error) {
          console.error("CASE_MEMORY_WORK_SAVE_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      // A part of a long letter: checked against the plan and the parts before it, kept in the
      // case memory when it passes; the chat shows "Część k z N" and the next part is asked for.
      // A part the gates blocked (a provision unverified or cited under the wrong act): no text
      // reaches the register, but the part is not lost from the loop - it is asked for again
      // with the citations to correct, as a part that failed its own check.
      if (
        result.status === "BLOCKED" &&
        longDocument &&
        askedLongPart &&
        knowledge.caseId &&
        options.caseMemoryStore &&
        options.caseAccessService
      ) {
        const problems = blockedPartProblems(result.blockedReferences);
        const state: LongDocumentState = { ...longDocument, failed: { k: askedLongPart, problems }, updatedAt: new Date().toISOString() };
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
            options.caseMemoryStore!.saveCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion, longDocument: state })
          );
          const n = state.plan.czesci.length;
          result.longDocument = { id: state.id, title: state.plan.tytul, part: askedLongPart, parts: n, ok: false, problems, complete: false, next: askedLongPart };
          const choice = { skill: result.taskSkill ?? result.primarySkill, kind: "CONTINUE" as const, reason: `Popraw część ${askedLongPart} z ${n}: ${problems.slice(0, 2).join("; ")}` };
          result.pipelineNext = { skill: choice.skill, reason: choice.reason, choices: [choice] };
        } catch (error) {
          console.error("CASE_MEMORY_LONG_DOCUMENT_SAVE_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      // The first letter of a case not yet in court: its addressee found by court_for_address
      // becomes the case's court for the letters after it.
      const letterCourt = result.status === "DRAFT_PRESENTABLE" && result.answer && !caseCourt && result.courtsFound?.length ? addresseeCourt(result.answer) : null;
      if (letterCourt && result.courtsFound!.includes(letterCourt) && knowledge.caseId && options.caseMemoryStore && options.caseAccessService) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
            options.caseMemoryStore!.saveCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion, court: { nazwa: letterCourt, zrodlo: "PISMO", at: new Date().toISOString() } })
          );
          result.caseCourt = { nazwa: letterCourt, zrodlo: "PISMO" };
        } catch (error) {
          console.error("CASE_COURT_SAVE_FAILED", error instanceof Error ? error.message : String(error));
        }
      } else if (caseCourt) {
        result.caseCourt = { nazwa: caseCourt.nazwa, zrodlo: caseCourt.zrodlo, ...(caseCourt.sygnatura ? { sygnatura: caseCourt.sygnatura } : {}) };
      }
      const writtenPart = result.status === "DRAFT_PRESENTABLE" && result.answer ? parsePart(result.answer) : null;
      if (writtenPart && knowledge.caseId && options.caseMemoryStore && options.caseAccessService) {
        const now = new Date().toISOString();
        const started: LongDocumentState | null =
          writtenPart.k === 1 && writtenPart.plan ? { id: randomUUID(), plan: writtenPart.plan, parts: [], updatedAt: now } : longDocument;
        if (started) {
          const check = checkPart(writtenPart, started.plan, started.parts);
          const { failed: _failed, ...clean } = started;
          const state: LongDocumentState = check.ok
            ? withPart(clean, writtenPart, now)
            : { ...started, failed: { k: writtenPart.k, problems: check.problems }, updatedAt: now };
          try {
            const actor = responseAuthContext(res);
            const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
            await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
              options.caseMemoryStore!.saveCaseMemory({ caseId: knowledge.caseId!, caseDataKey, keyVersion: caseView.keyVersion, longDocument: state })
            );
            const next = nextPart(state);
            result.answer = presentPart(result.answer!, writtenPart, state.plan.tytul);
            result.longDocument = {
              id: state.id,
              title: state.plan.tytul,
              part: writtenPart.k,
              parts: state.plan.czesci.length,
              ok: check.ok,
              problems: check.problems,
              complete: isComplete(state) && !state.failed,
              next
            };
            // The next part (or the same part again, with its problems), else the one file of
            // all the parts; the file's choice names the document so a reloaded thread keeps it.
            const skill = result.taskSkill ?? result.primarySkill;
            const choice = next
              ? {
                  skill,
                  kind: "CONTINUE" as const,
                  reason: check.ok ? `Część ${next} z ${state.plan.czesci.length}` : `Popraw część ${next} z ${state.plan.czesci.length}: ${check.problems.slice(0, 2).join("; ")}`
                }
              : { skill, kind: "DOCUMENT" as const, reason: `jeden plik z ${state.plan.czesci.length} części`, longDocumentId: state.id };
            // Parts still to write: a working file of those written so far is offered beside them.
            const partialFile = next && state.parts.length > 0
              ? [{ skill, kind: "DOCUMENT" as const, reason: `plik roboczy z ${state.parts.length} z ${state.plan.czesci.length} części`, longDocumentId: state.id, partial: true as const }]
              : [];
            result.pipelineNext = {
              skill: choice.skill,
              reason: choice.reason,
              choices: [choice, ...partialFile, ...(result.pipelineNext?.choices ?? []).filter((item) => item.kind !== "CONTINUE" && item.kind !== "DOCUMENT")].slice(0, 5)
            };
          } catch (error) {
            console.error("CASE_MEMORY_LONG_DOCUMENT_SAVE_FAILED", error instanceof Error ? error.message : String(error));
          }
        } else if (writtenPart.planInvalid || writtenPart.k > 1) {
          result.longDocument = {
            id: "",
            title: "",
            part: writtenPart.k,
            parts: writtenPart.n,
            ok: false,
            problems: [writtenPart.planInvalid ? "plan pisma nieczytelny: poproś o pismo jeszcze raz" : "brak planu tego pisma w sprawie: zacznij od części 1"],
            complete: false,
            next: null
          };
        }
      }
      // An answer (a letter, an analysis) kept with its session's trail for its file, made from
      // its text without a model turn. A DEGRADED finalization (references left marked
      // unverified) still makes a draft: the export gate names what was not verified.
      const internalState = result[SESSION_EXECUTION_INTERNAL];
      // A contract's last reading (AU-DISC): the kept contract stays the case's document, with this reading's edits in
      // it; its report never takes the contract's place.
      const lastReading = Boolean(
        result.contractWorkflow && result.contractWorkflow.mode !== "ANALYSIS" &&
        (internalState?.contractEdits || result.contractWorkflow.closedCheckpoints?.at(-1) === "AU-DISC") &&
        // A small contract is written and read in one answer (joinsContractSteps): that answer is the contract.
        !request.contractWorkflowContext?.checkpoints?.includes("AU-STRIP")
      );
      if (lastReading && knowledge.caseId && options.caseMemoryStore && options.caseAccessService && result.answer) {
        const edits = internalState?.contractEdits ?? [];
        let failed = edits;
        let applied = 0;
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          const key = { caseId: knowledge.caseId, keyVersion: caseView.keyVersion };
          const kept = (await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "ANALYZE", (caseDataKey) =>
            options.caseMemoryStore!.getCaseMemory({ ...key, caseDataKey })
          )).answerDocument;
          const keptFile = kept ? answerDocumentMarkup(kept.text) : null;
          const edited = kept && (keptFile?.contract || keptFile?.letter) ? withContractEdits(kept.text, edits) : null;
          if (kept && edited) {
            if (edited.applied.length) {
              await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
                options.caseMemoryStore!.saveCaseMemory({ ...key, caseDataKey, answerDocument: { ...kept, sessionId: result.sessionId, at: new Date().toISOString(), text: edited.text } })
              );
            }
            failed = edited.failed;
            applied = edited.applied.length;
            result.answerDocument = { sessionId: applied ? result.sessionId : kept.sessionId, letter: true, ...(applied ? { contractEdits: applied } : {}) };
          }
        } catch (error) {
          console.error("CONTRACT_EDITS_FAILED", error instanceof Error ? error.message : String(error));
        }
        if (edits.length) result.answer = withSectionBeforeDisclaimer(result.answer, contractEditsNotice(applied, failed));
      }
      const keptMarkup = !lastReading && result.answer && knowledge.caseId ? answerDocumentMarkup(result.answer) : null;
      if (
        knowledge.caseId &&
        options.caseMemoryStore &&
        options.caseAccessService &&
        internalState &&
        result.status === "DRAFT_PRESENTABLE" &&
        result.finalization !== "BLOCKED" &&
        auditKeepsAnswer(result.audit, result.finalization, internalState.auditEvents) &&
        result.answer &&
        !result.waitingForUser &&
        !result.longDocument &&
        keptMarkup
      ) {
        try {
          const actor = responseAuthContext(res);
          const caseView = options.caseAccessService.openCase(actor, knowledge.caseId);
          await options.caseAccessService.withCaseDataKey(actor, knowledge.caseId, "WRITE", (caseDataKey) =>
            options.caseMemoryStore!.saveCaseMemory({
              caseId: knowledge.caseId!,
              caseDataKey,
              keyVersion: caseView.keyVersion,
              answerDocument: {
                sessionId: result.sessionId,
                at: new Date().toISOString(),
                text: result.answer!,
                validationContext: answerValidationContext(request, result, internalState, result.answer!)
              }
            })
          );
          result.answerDocument = { sessionId: result.sessionId, letter: keptMarkup.letter, ...(keptMarkup.contract ? { contract: true } : {}) };
        } catch (error) {
          console.error("CASE_MEMORY_ANSWER_DOCUMENT_SAVE_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      if (knowledge.caseId && options.caseMemoryStore && options.caseAccessService && !trivialChat) {
        await rememberThreadEvidence({
          store: options.caseMemoryStore,
          caseAccessService: options.caseAccessService,
          actor: responseAuthContext(res),
          caseId: knowledge.caseId,
          previous: threadEvidence,
          result,
          // Real data restored into this answer: never "example data" later.
          realValues: [...(result.restorations ?? []).map((item) => item.text), ...restoredFromDocuments]
        });
      }
      // A workflow step held by a privacy or path refusal (workflow-step-close.ts): its checkpoint
      // was not closed; the user sees why and repeats it. Other refused steps close it as a draft.
      const held =
        result.status === "DRAFT_PRESENTABLE" &&
        isStatefulWorkflowAuditId(result.workflow?.id) &&
        result.waitingForUser !== true
          ? holdingAuditSteps(result)
          : [];
      if (held.length) result.checkpointHeld = { reason: "BLOCKED_STEP", steps: held };
      const trimmedManual = result.context?.manualTrimmed;
      if (trimmedManual) workflowNotices.push(ATTACHMENT_NOTICES.manualTrimmed(trimmedManual));
      if (workflowNotices.length) {
        result.answer = withNotices(result.answer, workflowNotices);
        result.workflowNotices = [...workflowNotices];
      }
      // Notes added to the answer above moved its text: the marks follow their values.
      if (result.restorations) result.restorations = anchorRestorations(result.answer ?? "", result.restorations);
      if (workflowLane) result.workflowLane = workflowLane;
      res.json(result);
    } catch (error) {
      if (
        sendCaseAccessError(
          res,
          error
        )
      ) {
        return;
      }

      if (error instanceof MissingProviderCredentialError) {
        res.status(503).json({
          error: "PROVIDER_NOT_CONFIGURED",
          provider: error.provider
        });
        return;
      }

      if (
        sendProcessWorkflowError(
          res,
          error
        )
      ) {
        return;
      }

      if (
        sendCourtWorkflowError(
          res,
          error
        )
      ) {
        return;
      }

      if (
        sendChronologyWorkflowError(
          res,
          error
        )
      ) {
        return;
      }

      if (
        sendContractWorkflowError(
          res,
          error
        )
      ) {
        return;
      }

      if (sendOrderedWorkflowError(res, error)) {
        return;
      }

      if (
        error instanceof Error &&
        [
          "DOCUMENT_CITATION_SOURCE_CHANGED",
          "DOCUMENT_CITATION_SOURCE_UNAVAILABLE",
          "DOCUMENT_CITATION_REFRESH_AUTH_REQUIRED"
        ].includes(error.message)
      ) {
        res.status(409).json({
          error: error.message
        });
        return;
      }

      if (error instanceof ContextBudgetError) {
        res.status(422).json({
          error: error.message,
          ...error.details
        });
        return;
      }

      if (error instanceof Error && error.message === "SHAREABLE_PROTECTED_TEXT_REQUIRED") {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof Error && error.message === "DOCUMENT_NOT_REVIEWED") {
        // Shown to the user: open the document's preview and confirm it first.
        res.status(422).json({ error: "DOCUMENT_NOT_REVIEWED" });
        return;
      }

      if (
        error instanceof Error &&
        [
          "UNKNOWN_LOCAL_DOCUMENT",
          "DOCUMENT_NOT_FINALIZED",
          "INVALID_DOCUMENT_CHUNK_SELECTION",
          "UNKNOWN_DOCUMENT_CHUNK",
          "DOCUMENT_ATTACHMENT_CONTEXT_TOO_LARGE",
          "TOO_MANY_DOCUMENT_ATTACHMENTS"
        ].includes(error.message)
      ) {
        res.status(422).json({
          error:
            "DOCUMENT_ATTACHMENT_RESOLUTION_FAILED"
        });
        return;
      }

      if (sendAccountPolicyError(res, error)) {
        return;
      }

      // The user stopped the turn ("Zatrzymaj"): not a model failure; the interface keeps the text
      // written so far as a working draft.
      if (executionAbort.getStore()?.aborted || (error instanceof ProviderGatewayError && error.code === "EXECUTION_CANCELLED")) {
        res.status(409).json({ error: "EXECUTION_CANCELLED" });
        return;
      }

      if (emptyModelAnswer(error)) {
        console.error("EMPTY_MODEL_ANSWER", request.model);
        res.json(emptyAnswerResponse(request, workflowNotices));
        return;
      }

      // A workflow gate of the application (e.g. a provision without an ELI text, the criminal
      // qualifier) is not a llama.cpp failure: it is reported as for a cloud model. Only an empty
      // model answer stays a local-model diagnostic.
      const localModelFailure =
        request.model.startsWith(
          "local/"
        ) &&
        !(
          error instanceof Error &&
          error.name === "LexExecutionError" &&
          !/empty/i.test(error.message)
        );
      const localFailureMessage =
        localModelFailure
          ? (
              error instanceof
                ProviderGatewayError &&
              error.causeValue instanceof
                Error
                ? error.causeValue
                    .message
                : error instanceof Error
                  ? error.message
                  : ""
            )
          : "";
      const parsedLocalFailureReason =
        localFailureMessage
          .split(
            ":",
            1
          )[0] ?? "";
      const localFailureReason =
        /^LOCAL_MODEL_[A-Z0-9_]+$/.test(
          parsedLocalFailureReason
        )
          ? parsedLocalFailureReason
          : classifyLocalInferenceFailure(
              localFailureMessage
            );
      if (
        localModelFailure
      ) {
        res.status(503).json({
          error:
            "LOCAL_MODEL_EXECUTION_FAILED",
          reason:
            localFailureReason,
          ...(localFailureMessage
            ? {
                description:
                  safeDiagnosticText(
                    localFailureMessage
                  )
              }
            : {})
        });
        return;
      }

      if (error instanceof ProviderGatewayError) {
        const rawReason =
          error.causeValue instanceof Error
            ? error.causeValue.message
            : "";
        const parsedReason =
          rawReason.split(
            ":",
            1
          )[0] ?? "";
        res.status(502).json({
          error: "PROVIDER_EXECUTION_FAILED",
          provider: error.provider,
          reason:
            /^[A-Z0-9_]+$/.test(
              parsedReason
            )
              ? parsedReason
              : "PROVIDER_UNCODED_FAILURE",
          ...(rawReason
            ? {
                description:
                  safeDiagnosticText(
                    rawReason
                  )
              }
            : {})
        });
        return;
      }

      if (
        error instanceof Error &&
        error.name ===
          "LexExecutionError"
      ) {
        const target =
          typeof (
            error as Error & {
              target?: unknown;
            }
          ).target === "string"
            ? (
                error as Error & {
                  target: string;
                }
              ).target
            : "UNKNOWN_LEGAL_WORKFLOW_GATE";
        const executionError =
          error as Error & {
            events?: Array<{
              sequence?: number;
              type?: string;
              target?: string;
              status?: string;
              detail?: string;
            }>;
          };
        res.status(422).json({
          error:
            "LEGAL_WORKFLOW_EXECUTION_FAILED",
          reason:
            target,
          stage:
            target,
          description:
            safeDiagnosticText(
              error
            ),
          trace:
            Array.isArray(
              executionError.events
            )
              ? executionError.events
                  .slice(-24)
                  .map((event) => ({
                    sequence:
                      event.sequence,
                    type:
                      event.type,
                    target:
                      event.target,
                    status:
                      event.status,
                    ...(event.detail
                      ? {
                          detail:
                            safeDiagnosticText(
                              event.detail
                            )
                        }
                      : {})
                  }))
              : []
        });
        return;
      }

      // The chat privacy gate is fail-closed: it blocks the turn when the
      // local pseudonymization pipeline cannot run. That is a named,
      // actionable condition, not an unknown server fault, so it must not
      // reach the client as a generic SESSION_EXECUTION_FAILED.
      if (
        error instanceof Error &&
        error.message ===
          "CHAT_PRIVACY_GATE_FAILED"
      ) {
        res.status(503).json({
          error:
            "CHAT_PRIVACY_GATE_FAILED",
          ...privacyGateReason(error)
        });
        return;
      }

      if (
        error instanceof Error &&
        error.message ===
          "WORKFLOW_AUDIT_STORE_UNAVAILABLE"
      ) {
        res.status(503).json({
          error:
            "WORKFLOW_AUDIT_UNAVAILABLE"
        });
        return;
      }

      // Every mapped failure above returns a specific code. Reaching here
      // means an unclassified error, and the client only ever sees
      // SESSION_EXECUTION_FAILED — without this there is no diagnostic
      // anywhere for an operator to work from. Name and message only: no
      // request body, no stack, nothing that could carry a credential.
      console.error(
        "SESSION_EXECUTION_FAILED",
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error)
      );
      res.status(500).json({
        error: "SESSION_EXECUTION_FAILED",
        description:
          safeDiagnosticText(
            error
          )
      });
    }
  });

  app.use((_req, res) => {
    res.status(404).json({
      error: "NOT_FOUND"
    });
  });
  app.use(jsonErrorHandler);

  return app;
}
