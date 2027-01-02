import { amendsDocument, asksToEdit, completesDocument, deliveredEditSkill, genericEdit, skillOfKind } from "./document-edit.js";
import { conversationDocument, editInstructions } from "./edit-target.js";
import { omittedAnchors, omittedAnchorsNotice } from "./draft-regression.js";
import type { StepFindings } from "./workflow-findings.js";
import type { WorkflowLane } from "./workflow-lane.js";
import { enterSourceScope } from "./domain-sources.js";
import { domainSkillForModel } from "./domain-register.js";
import { modelRoute, readRoutingSettings } from "./model-routing.js";
import { patternMaterialsRoute } from "./routing-materials.js";
import type { MaterialsRoute } from "./routing-materials.js";
import { actName, pendingAmendmentLines, placeLegislativeNotes, sejmPendingActs, stalledAmendment } from "./sejm-pending-acts.js";
import { finalLeakCheck } from "./privacy/outbound-leak-check.js";
import { clearTextPseudonymizer } from "./privacy/clear-text.js";
import { recordTurnUsage } from "./usage-log.js";
import { answerScopePrompt, type AnswerScope } from "./answer-scope.js";
import { currentPortalSearch, portalSearchPrompt, portalSignatures, searchOfficialPortals } from "./official-portal-search.js";
import { lawSourceWithCheck, registerPageCheck, type VerifiedLawSource } from "./eli/law-source-sessions.js";
import { ChatTurnJournal, errorCode, modelKindOf, PhaseClock, type ChatTurnRecord } from "./chat-turn-journal.js";
import type { LlmImage } from "./providers/types.js";
import { directImageNote, type DirectImage } from "./direct-images.js";
import { todayWarsaw, withToday } from "./warsaw-date.js";
import { workflowMatterDomain } from "./workflow-domain.js";
import { DOCUMENT_OUTPUT_CONTRACT_HEADING } from "./document-output-contract.js";
import { detectHealthData } from "./privacy/health-data.js";
import { NON_BLOCKING_QUESTION, WAIT_FOR_USER_MARKER, pausesForUser, waitsForUser } from "./workflow-wait.js";
import { escalationOffer, reductionOffer, type SkillSwitchOffer } from "./skill-switch.js";
import { compactForModel, laterTurn, reachedStages, stageTailPrompt } from "./skill-sections.js";
import { laterWorkflowStep } from "./step-resources.js";
import { resolveTurnActModules } from "./turn-act-modules.js";
import { partFor, withParts } from "./module-parts.js";
import { decodePromptBudget } from "./prompt-budget.js";
import type { CheckpointRegisterEntry } from "./process-checkpoint-contract.js";
import { checkpointOwned, checkpointsReading, gateStopped } from "./process-checkpoint-contract.js";
import { PLEADING_END, PLEADING_START, pleadingStepText, writesPleading } from "./process-pleading-draft.js";
import { readAhead } from "./privacy/read-ahead.js";
import { stanzaRead } from "./privacy/stanza-ner.js";
import {
  FinalizationGate,
  expectedVerificationMarker,
  addMissingVerificationMarkers,
  verifiedLedgerMarkers,
  markUnverifiedReferences,
  refreshVerMarkerDates,
  softenRemainingBlockers,
  markCaseDates,
  wrongCaseDates, withVerifiedPublisher,
  dropSameWordingPastMarkers,
  tidyMarkerLayout
} from "./finalization-gate.js";
import { opinionAsked, simpleFormQuestion, type MatterComplexity } from "./matter-complexity.js";
import { verificationSourceLink } from "./source-anchor.js";
import {
  evaluateStatusConsistency,
  unifyConflictingProvisions,
  qualifyCompleteVerificationClaims,
  reconcileStatusMarkers,
  stripUnbackedVerificationMarkers
} from "./status-consistency-gate.js";
import { genericWords } from "./privacy/generic-words.js";
import { compactActAbbreviations, expandProfessionActAbbreviations, printedSuperscripts, provisionsForDetection } from "./legal-act-abbreviations.js";
import { exampleDataKeepDirectives } from "./privacy/example-data.js";
import { registryEnrichmentFor, type RegistryEnrichment } from "./privacy/registry-enrichment.js";
import type { EvidenceImage } from "./document-evidence.js";
import { withKeptCases } from "./privacy/kept-case.js";
import type { PseudonymizationVaultSnapshot } from "./privacy/pseudonymizer.js";
import {
  placeholderGrammar,
  partyGroups,
  placeholderKeyPrompt,
  type PlaceholderGrammar
} from "./privacy/token-legend.js";
import { citedArticles, citedArticlesPrompt, coreLawRetrievalPrompt } from "./core-law-tool-runtime.js";
import {
  restoreWithReport,
  type Restoration
} from "./privacy/restoration-report.js";
import type {
  PersonMorphology
} from "./privacy/person-morphology.js";
import {
  AuditTrail,
  type AuditEvent
} from "./audit-trail.js";
import { AuditedFinalizer } from "./audited-finalizer.js";
import { withoutModelRoutingTrace } from "./routing-trace-leak.js";
import { discloseRegistryIdentifiers } from "./tool-broker-policy.js";
import {
  LexExecutionEngine,
  latestUserTurn,
  acknowledgedExchange,
  acknowledgesReply,
  isTrivialChatCommand,
  withoutCorrectionPreface,
  type ExecutionEvent
} from "./execution-engine.js";
import { modelDocxLayout, type DocxLayoutComposer } from "./docx-template-layout.js";
import { ProviderGateway, modelCallsDisabled } from "./providers/gateway.js";
import type { ExecutionStepReporter } from "./execution-steps.js";
import type {
  NormalizedToolCall,
  NormalizedToolResult,
  ProviderId,
  ProviderStreamParams,
  StreamCallbacks
} from "./providers/types.js";
import { LexSkillRegistry } from "./registry.js";
import {
  caseFileKey,
  FRESHNESS_MAX_AGE_MS,
  VerificationLedger,
  type VerificationRecord
} from "./verification-ledger.js";
import type {
  LegalVerificationToolFactory
} from "./verification-tool-runtime.js";
import {
  coreLawEliCaution,
  type CoreLawIndex
} from "./core-law-index.js";
import {
  CoreLawToolRuntime
} from "./core-law-tool-runtime.js";
import {
  LegalCorpusToolRuntime
} from "./legal-corpus-tool-runtime.js";
import {
  LegalFederationToolRuntime,
  type LegalFederationAuditEvent
} from "./legal-federation-tool-runtime.js";
import type {
  LegalSourceCrossCheckStatus,
  LegalSourceTier
} from "./legal-source-policy.js";
import { WidgetToolRuntime, widgetsFromAnswer, type WidgetSpec } from "./widget-runtime.js";
import { CASE_FILE_READ_TOOL, CaseFileToolRuntime, caseFileTurnChars, type CaseFileAccess } from "./case-file-tool-runtime.js";
import { currentReferenceText } from "./skill-selection.js";
import { euroRatesForDueMonths } from "./nbp-rates.js";
import { editBlocks, secondReview, secondReviewSection } from "./second-review.js";
import { countFields } from "./document-completeness.js";
import { INDEPENDENT_REVIEW_TOOL, IndependentReviewToolRuntime, lastReviewVerdict, newAuthorMarker, reviewReportSection, reviewerInstructions, type ReviewerToolset } from "./independent-review.js";
import { PleadingCheckToolRuntime } from "./pleading-check-tool.js";
import { instructionAttemptNote, scanForInstructions } from "./prompt-injection-scan.js";
import { astTextLines } from "./ast-text-lines.js";
import {
  revalidateThreadEvidence,
  claimAct,
  THREAD_WORDING_CHARS,
  carriedRulings,
  threadArticleKey,
  courtsInResult,
  threadLookup,
  type ThreadLookup,
  threadEvidencePrompt,
  type ThreadEvidence
} from "./thread-evidence.js";
import { figureUsable, openFields, turnFigures, type ThreadFigure } from "./thread-figures.js";
import type { LegalActDescriptor } from "./legal-act-resolver.js";
import { CASE_TITLE_INPUT_CHARS, CASE_TITLE_PROMPT, cleanCaseTitle } from "./case-title.js";
import { MAX_SUMMARY_CHARS } from "./thread-summary.js";
import { documentCoverage, type DocumentCoverage, pagesToReadFirst, type PageRange } from "./document-coverage.js";
import { CAUSAL_QUESTION, CAUSAL_RESOURCE, isoDates, supervisedChecks, type SupervisedCheck } from "./supervised-content.js";
export { CAUSAL_QUESTION } from "./supervised-content.js";

// Skills whose result rests on reading the documents through (a partial read is unfinished).
// Case documents read into the register in one turn, beside those attached to it.
const REGISTER_FILL_DOCUMENTS = 20;
const REGISTER_FILL_CHUNKS = 120;
const COVERAGE_SKILLS: ReadonlySet<string> = new Set([
  "analiza-sadowa-v6",
  "analizator-dowodow-v3",
  "analizator-umow-v1",
  "chronologia-sprawy-v1",
  "raport-sytuacyjny-v2",
  "raport-klienta-v1",
  "przesluchanie-swiadkow-v2-min90",
  "pisma-procesowe-v3"
]);
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  ROUTER_SKILL,
  canonicalPath,
  evaluateMandatoryPath,
  gateBlocksOnlyPrompt,
  gateCorrectionPrompt,
  loadMandatoryPathModel,
  foreignJurisdiction,
  mandatoryPathInstructions,
  missingGateBlocks,
  missingGateLabel,
  pathProfile,
  analysisRequested,
  messageTriggeredResources,
  preloadForTurn,
  routingTrace,
  type MandatoryPathModel,
  type MandatoryPathReport,
  type PathProfile
} from "./mandatory-path.js";
import { queryModePrompt, type QueryModeDecision } from "./query-mode.js";
import { meterUsage, type ModelUsage } from "./providers/usage-meter.js";
import type { TemporalFreshnessResult } from "./temporal-source-freshness.js";
import {
  ReportBlueprintToolRuntime,
  type AcceptedReportBlueprint,
  type ReportBlueprintKind
} from "./report-blueprint-tool-runtime.js";
import { blueprintFinalizationText } from "./report-blueprint-finalization.js";
import { BLUEPRINT_REPAIR_REQUEST, blueprintRepairSchema } from "./report-blueprint-repair.js";
import {
  evaluateDeterministicWorkflowOutput,
  evaluateDeterministicWorkflowReads,
  type DeterministicWorkflowReadReport
} from "./deterministic-workflow.js";
import {
  documentCitationSystemPrompt,
  processDocumentCitationMarkers,
  type PublicDocumentCitation
} from "./document-citations.js";
import type {
  ProcessPleadingCheckpoint,
  ProcessPleadingCheckpointStatus,
  ProcessPleadingMode,
  ProcessPleadingStage
} from "./process-pleading-state.js";
import { PROCESS_PLEADING_CHECKPOINTS } from "./process-pleading-state.js";
import type {
  CourtAnalysisCheckpoint,
  CourtAnalysisStage
} from "./court-analysis-state.js";
import type {
  ChronologyCheckpoint,
  ChronologyStage
} from "./chronology-state.js";
import type {
  ContractCheckpoint,
  ContractStage,
  ContractWorkflowMode
} from "./contract-analysis-state.js";
import {
  documentCoveragePrompt,
  orchestrateDocumentContext,
  type ContextBudgetReport
} from "./context-orchestrator.js";
import {
  evaluateGuideOutput,
  type GuideSessionState
} from "./guide-session-state.js";
import {
  evaluateGateIInvariants,
  withoutCurrencyCheck,
  type GateIInvariantReport,
  citedClaim,
  onlyAnchoredRulings
} from "./gate-i-invariants.js";
import {
  blockGateITurn,
  createGateITurnState,
  passGateITurnPhase,
  type GateITurnState
} from "./gate-i-turn-state.js";
import {
  evaluateModelTaskOwnershipGate,
  resolveReferencePreflightOwnership
} from "./model-task-ownership.js";
import { citedAsCaseLaw, officialCaseLawCall, portalRuling, signaturesIn } from "./court-of-signature.js";
import { findWsdRuling, wsdNumber, wsdPrefetchPrompt } from "./courts/wsd-portal.js";
import { wsdRulingsByIssue, wsdSecondRound, wsdTopicPrompt } from "./courts/wsd-topics.js";
import { commonCourtIssuePrompt, commonCourtRulingsByIssue } from "./courts/common-court-issue.js";
import { caseFocus, caseIssue, ethicsInScope, issuePassages, issuePassagesPrompt, type FilePassage } from "./case-issue.js";
import { DOCUMENT_FORMALITIES_RULE, documentFormalities, documentFormalitiesWarning, givenDocumentsFormalities } from "./document-formalities.js";
import { LETTER_FORMALITIES_RULE, letterFormalities, letterFormalitiesWarning } from "./letter-formalities.js";
import { argumentSchemaGaps, isCourtPleading, PLEADING_STANDARD_RESOURCE, pleadingStandardPrompt, refusalOnExplanations, schemaPointEdits, STRENGTH_POINT_EDITS } from "./pleading-standard.js";
import { personKeyFacts, requiredPassages, requiredPassagesNote, strengthCorrection, strengthGaps, passageUsed } from "./answer-strength.js";
import { firmLegendPrompt, firmTokens, genderLegend, identityLegendPrompt, personTokens, sameFirmGroups, samePersonGroups } from "./privacy/identity-legend.js";
import type { SharedKeyEntry } from "./document-service.js";
import { onlyKnownPlaceholders, registerBlock, updateRegister, type CaseRegister } from "./case-register.js";
import { factMatrixGoalEvidence, factMatrixGoals, factMatrixPrompt, factMatrixRequired, factRows, fullDocumentMatrix, isStepMessage, matrixRecall, recallQuestion, stagedFactMatrix, unreadPassages, witnessVersusDocuments, type MatrixPassage, type DescribedFact, type StoredMatrix, type DocumentCoverage as MatrixCoverage, type FactRow, type MatrixTopic, type ModelCall } from "./fact-matrix.js";
import { questionGoals, questionTimeline, questionTimelinePrompt } from "./question-goals.js";
import { buildRegister, registerGaps, registerIds, registerPrompt, registerTable, type RegisterEntry } from "./document-register.js";
import { confirmedSteps, onlyFiguresOfTheNotes, stFinal, verified, type PleadingEvidence } from "./step-register.js";
import { deadlineCorrection, deadlineProvisions, deadlineWordings } from "./deadline-wording.js";
import { admissionCorrection, admissions, citedProvisions, ethicsWordings, provisionWordings } from "./admission-check.js";
import { linksPrompt, unlinkedFacts, unusedClaimFacts, unusedCorrection, type FactLinks } from "./fact-links.js";
import { factsToSettle, settleCorrection, settleLabel, settlePrompt, unsettledFacts, type FactToSettle } from "./facts-to-settle.js";
import { chargeCorrection, chargeGoal, officialFactGoals, officialKind, ownLetter, partyCharges, unaddressedCharges } from "./pleading-goals.js";
import { credibilityGoals, matrixGoals, statementPairs, statementPairsPrompt, testimonyMatrix, testimonyMatrixPrompt, transliteratedName, witnessStatements, type WitnessStatement } from "./witness-statements.js";
import { challengeMapPrompt, challengedDecision, decisionTheses, isChallenge } from "./challenge-map.js";
import { saosCovers, saosPrefetchPrompt, saosText, type SaosText } from "./courts/saos-text.js";
import { citedEthicsParagraphs, ethicsPrompt, readEthicsParagraphs } from "./courts/ethics-codes.js";
import { recordParties, recordPartiesPrompt, subjectGoal, targetRecord } from "./record-parties.js";
import { CASE_TEXT_BUDGET, LOCAL_CASE_TEXT_BUDGET, quotesForSignature } from "./case-law-texts.js";
import { officialAnchorsOfOwnMarks, officiallyReadRulings, addVerifiedJournalAddresses, isCaseMaterialFinding, ambiguousBareArticles, collapseRepeatedVerMarkers, completeBareArticleActs, detectLegalReferences, mentionedCaseNumbers, ownCaseFileNumbers, unconfirmedRulings, unconfirmedRulingsPrompt, type LegalReferenceKind } from "./finalization-gate.js";
import { amountKeysIn } from "./amount-references.js";
import { checkProvisionsAtEventDates, eventDates } from "./event-date-check.js";
import { countryDisclaimer, parseDisclaimer, splitTrailingDisclaimer, withSectionBeforeDisclaimer, withDisclaimer } from "./legal-disclaimer.js";
import { criminalDocument, criminalMatter } from "./matter-signals.js";
import { classifyRoute, routeAmbiguity } from "./route-classifier.js";
import { requestIntent, requestOf } from "./request-intent.js";
import { buildAccentMap, restoreAccents, type AccentMap } from "./accent-restoration.js";
import { splitContractEdits, type ContractEdit } from "./contract-final-edits.js";
import { answerCorrection, CORRECTED_ANSWER_FORM, emptyDeferral, NO_ANSWER_CORRECTION, removedSentences, rewriteRejection, applyPointEdits, POINT_EDITS_FORM, POINT_EDITS_ROUND, type AnswerCorrection } from "./answer-corrections.js";
import { executiveSkillTexts } from "./accent-restoration-corpus.js";
import { classifyDocument, documentProvenance, recognisedDocumentsPrompt, type RecognisedDocument } from "./document-kind.js";
import {
  ANALYSIS_INTENT,
  classifyTask,
  decideTask,
  type DeliveredMaterial,
  parseActivationMatrix,
  parseCombinations,
  parseRedactionTest,
  parseRoutingTable,
  nextChoices,
  pipelineNext,
  stepSummary,
  type NextChoice,
  type MatrixRule,
  type RedactionTest,
  type SkillCombination,
  type TaskDecision,
  type TaskRoute,
  opponentPleadingTrigger,
  replyRolesPrompt
} from "./task-routing.js";
import { CONTRACT_BUDGET_CHARS, contractPrompt, executiveContract, loadContract } from "./executive-skill-contract.js";
import { loadModules, modulesPrompt, requiredCeiling, schemaCatalog, skillModules } from "./skill-module-map.js";
import { domainHintPrompt, parseFlashRouting, PERJURY_CAUTION, rankDomains, signalModule, signalModules, suggestDomainModules, withoutAuthors, type DomainModule, type FlashRoute } from "./domain-module-map.js";
import { arbitrateDomains, borderlineCandidates, domainFallbackChoice, domainFallbackTarget, fallbackDomains } from "./domain-fallback.js";
import { isNonLegalMessage } from "./turn-gate.js";
import { actModulesPrompt, loadActModules, resolveActModulesWithChecks } from "./act-map-resolver.js";
import { letterHeadingDomains, orderTurnDomains, threadDomain } from "./cited-domains.js";
import { issueKey } from "./case-work.js";
import { longDocumentRule } from "./long-document.js";
import { CourtToolRuntime } from "./courts/court-tool-runtime.js";
import { addresseeCourt, caseCourtPrompt, letterCaseMismatch, type CaseCourt } from "./courts/case-court.js";
import { districtCourt, regionalCourt } from "./courts/court-base.js";
import {
  applyAutomaticVerificationMarkers,
  releaseModelUnverifiedMarkers,
  detectHistoricalAsOf,
  planAutomaticLegalVerification
} from "./gate-i-auto-verification.js";
import {
  runGateIRuntimePrelude
} from "./gate-i-runtime-prelude.js";
import {
  evaluateGateIInputCompleteness,
  evaluateGateIWorkflowContract,
  gateIWorkflowContract,
  type GateIWorkflowContractReport
} from "./gate-i-contracts.js";
import type {
  OrderedCaseWorkflowId
} from "./ordered-case-workflow-state.js";
import {
  LocalPolishPseudonymizer,
  PseudonymizationVault,
  sealResidualValues,
  type NamedEntityRecognizer,
  type PiiSpan,
  nominativeAddressBlocks
} from "./privacy/pseudonymizer.js";
import {
  ModelAutoRouter,
  type ModelAutoRoutingResult
} from "./model-auto-routing.js";
import {
  LocalLlmPrivacyNamedEntityRecognizer,
  privacyRecognizerFor
} from "./privacy/local-llm-ner.js";
import { recognizerFailures } from "./privacy/gazetteer-ner.js";
import { parseRecognitionMemory, recognitionMemoryContent, type KeptRecognition, type RecognitionStore } from "./privacy/recognition-memory.js";
import {
  earlierUserTurns,
  parseSkillSelectionEnvelope,
  SKILL_SELECTION_ENVELOPE_PREFIX,
  threadUserText
} from "./skill-selection.js";
import { withoutOutputContract } from "./document-output-contract.js";
import { markdownSection } from "./checkpoint-skill-sections.js";
import { MINIMUM_PAY_TITLE, minimumPayFrom, settleStatutoryCheck, statutoryCatalogue, type MinimumPay } from "./contract-statutory.js";
import { CONTRACT_TYPE_LABELS, SUBJECT_LABELS, SUBJECT_MODULES, articleUnit, contractFlags, contractGraph, contractGraphPrompt, contractRegime, subjectProvisions, type ContractGraph, type FlagBasis } from "./contract-graph.js";
import { sharedCaseLawDatabase } from "./case-law-db.js";
import { sourceFigures, unusedSourceDocuments, unusedSourcesWarning } from "./document-source.js";
import { registryConsistencyText, registryFactsText } from "./privacy/registry-enrichment.js";
import { letterPeselNotice, peselCheckText } from "./privacy/pesel-check.js";
import { documentQuoteFindings, quoteCorrectionPrompt, statuteQuoteFindings } from "./quote-source-check.js";
import { SOURCES_BY_KIND } from "./legal-federation-tool-runtime.js";
import { deadlineCorrectionPrompt, deadlineFindings as miscountedDeadlines, deadlineWarning, markWrongDeadlines } from "./deadline-check.js";
import { caseDateCorrectionPrompt, caseDateWarning, decisionDatesInSource, missingActCorrectionPrompt, missingActWarning, missingActs, unsourcedCaseClaims, unsourcedClaimTexts, unsourcedCorrectionPrompt, unsourcedWarning } from "./citation-identity.js";
import { caseContentCorrectionPrompt, caseContentFindings, caseContentWarning, caseSignaturesIn, citedDocuments, courtAttributionFindings, courtCorrectionPrompt, courtWarning, verbatimRulingLine } from "./case-content-grounding.js";
import { OFFLINE_ANSWER_NOTE, offlineTurn } from "./local-offline-mode.js";
import { STATUTE_JUDGE_BATCH, STATUTE_JUDGE_BATCH_LOCAL, STATUTE_JUDGE_SYSTEM, claimsWithWording, parseStatuteVerdicts, statuteJudgePrompt, demoteContradictedMarkers, moveStatuteWarningsOutOfLetter, shortenRepeatedStatuteWarnings, statuteContentWarning, statuteCorrectionPrompt, statuteItems, statuteProblems } from "./statute-content-check.js";
import { judgeReplies } from "./judge-replies.js";
import { isStatutoryRate } from "./statutory-interest.js";
import { actNameOnly } from "./core-law-verification.js";
import { answerContractLines, answerLetterLines, answerLetterMarkup, contractText, letterText as answerLetterText } from "./answer-document.js";
import { statuteClaimsInLine } from "./status-consistency-gate.js";
import { keepReadFigures, readFiguresText } from "./read-figures.js";
import { earlierCountedKeys, earlierNoticeRates, earlierSourcedLines, fieldUnsourcedFigures, sourcedRates, unsourcedFiguresWarning, withoutReplacedWording, writtenLetterText } from "./unsourced-figures.js";
import { AUTHORITY_RULE, FULL_READING_CHARS, secondReading, ROLE_LEGEND, SEMANTIC_JUDGE_SYSTEM, type SemanticVerdict, parseSemanticVerdicts, semanticCorrectionPrompt, semanticJudgePrompt, semanticProblems, semanticWarning } from "./case-semantic-check.js";
import { nationalLawStore } from "./national-rag/index.js";
import { glossaryQuery, glossedQuestion, questionGlossary } from "./national-rag/glossary.js";
import { chooseProvisions, questionLanguage, statuteRouting, statuteWords } from "./national-rag/own-language.js";
import { NationalRagToolRuntime } from "./national-rag/tool-runtime.js";
import { everydayEnglish, polishGlossary, withGlossary } from "./national-rag/polish-terms.js";
import { polishTopics } from "./national-rag/polish-topics.js";
import { namedActs, countryAbbreviations } from "./national-rag/references.js";
import { activeCountry, activeJurisdiction, COMPONENT_LABELS, foreignLegalSystemNotice, jurisdictionDegradedNotice, jurisdictionStatus, isDomainSkill } from "./jurisdiction.js";
import { activeJurisdictionPack, domainSkillPrefix, familyModuleActive } from "./jurisdiction.js";
import { semanticRouting } from "./semantic-routing.js";
import {
  buildEvidenceInventory,
  EVIDENCE_MAP_INSTRUCTION,
  evidenceInventoryPrompt,
  HOSTED_PORTION_CHARS,
  inventoryBudget,
  inventoryView,
  LOCAL_PORTION_CHARS,
  needsEvidenceInventory,
  type EvidenceInventory
} from "./evidence-inventory.js";

// analizator-umow-v1 1.52: the whole-document check of a delivered contract-like document.
const CONTRACT_WHOLE_DOCUMENT_RESOURCE = "analizator-umow-v1/SKILL.md";
const CONTRACT_WHOLE_DOCUMENT_HEADING = "## KONTROLA CAŁOŚCIOWA DOKUMENTU (CAL-GATE)";
// analiza-sadowa-v6 6.19: the checklist for every letter of the opposing party.
const OPPOSING_LETTER_RESOURCE = "analiza-sadowa-v6/SKILL.md";
const OPPOSING_LETTER_HEADING = "## PISMO PRZECIWNIKA / WEZWANIE — LISTA PP";

// The judge: the competent authority's decision only, on passages labelled by role
// (calibration on 1000 cases, 2026-10-13).
// The question the cited documents are judged against: the latest user message whole, and for a
// short follow-up ("a inny wyrok?") the two earlier ones that carry its criteria (court, period,
// legal problem). Three trailing lines of the thread lost both.
export function judgedQuestion(query: string): string {
  const users = query
    .split(/\n\n(?=Użytkownik: |Asystent: )/u)
    .filter((part, index) => (index === 0 ? !part.startsWith("Asystent: ") : part.startsWith("Użytkownik: ")))
    .map((part) => part.replace(/^Użytkownik: /u, "").trim())
    .filter(Boolean);
  const latest = users.at(-1) ?? query.trim();
  const earlier = users.slice(0, -1).reverse().slice(0, 2);
  return latest.length < 300 && earlier.length
    ? `${latest}\n\n[Wcześniej w wątku, od najnowszego:]\n${earlier.map((turn) => turn.slice(0, 600)).join("\n")}`
    : latest.slice(0, 2_000);
}

const JUDGE_SYSTEM = `${SEMANTIC_JUDGE_SYSTEM} ${AUTHORITY_RULE}${ROLE_LEGEND}`;

export type SessionDocumentAttachment = {
  documentId: string;
  caseId?: string;
  grammar?: PlaceholderGrammar[];
  totalPages?: number;
  // Uses the case's shared key: its tokens are the chat's tokens, not namespaced.
  sharedKey?: boolean;
  sourceScope?:
    | "MANUAL"
    | "CASE_KNOWLEDGE"
    | "FIRM_KNOWLEDGE"
    | "FIRM_TEMPLATE";
  // Shown to the model for firm templates (a filename, no case data).
  title?: string;
  // Firm library: the purpose of the document's folder (the firm's judgments, the firm's rules).
  firmPurpose?: "TEMPLATES" | "CASE_LAW" | "RULES";
  // Picked by the user (not retrieved): sent whole or not at all.
  selectedByUser?: boolean;
  // Page images (photos; text pages on request), personal data masked.
  images?: EvidenceImage[];
  chunks: Array<{
    index: number;
    pageStart: number;
    pageEnd: number;
    text: string;
    representation?:
      | "FULL"
      | "EXTRACTIVE_DIGEST";
    originalChars?: number;
  }>;
};

/** Fact matrices kept with the case (task 12.3); the key is the model and the documents' text. */
export type CaseMatrixStore = {
  read(key: string): Promise<unknown | null>;
  write(key: string, value: unknown): Promise<void>;
  // Every matrix the case keeps: a later question about its topics gets its rows (matrixRecall).
  list?(): Promise<StoredMatrix[]>;
};
/** The case register kept with the case (case-register.ts). */
export type CaseRegisterStore = { read(): Promise<CaseRegister | null>; write(register: CaseRegister): Promise<void> };

export type SessionExecutionRequest = {
  // The case's record of fact matrices (encrypted case memory), when the turn belongs to a case (task 12.3).
  caseMatrixStore?: CaseMatrixStore;
  // The case's register of participants, events and facts (case-register.ts), when the turn belongs to a case.
  caseRegisterStore?: CaseRegisterStore;
  // Names first met in the case's chat joined to the case key: chat token -> the case key's token.
  caseKeyExtend?: (entries: readonly SharedKeyEntry[]) => Promise<Map<string, string>>;
  // Documents pasted into the case's chat, kept with the case under its key (case memory).
  casePastedStore?: {
    list(): Promise<Array<{ documentId: string; label: string; text: string }>>;
    write(document: { documentId: string; label: string; text: string }): Promise<void>;
  };
  // What the anonymization recognized in the case's conversation, kept with the case between runs of the application.
  recognitionStore?: RecognitionStore;
  // Pages an analysis of the case under way has not read yet (the work register): sent first in its next step.
  unreadPages?: Record<string, PageRange[]>;
  // The user's choice in the case card (Claude through the account): default medium.
  effort?: "low" | "medium" | "high";
  query: string;
  // The case's shared key: names in the message get the documents' symbols.
  privacySeed?: PseudonymizationVaultSnapshot;
  // The user works on this case without anonymization: nothing is masked (privacy/clear-text.ts).
  clearText?: boolean;
  documentAttachments?: SessionDocumentAttachment[];
  // Images sent as they are (base64, unmasked), chosen by the user per file (direct-images.ts).
  directImages?: DirectImage[];
  provider: ProviderId;
  model: string;
  accountSessionKey?: string;
  // "none": fresh account host session, no resumed or recorded thread (document generator).
  accountContinuity?: "none";
  modelRouting?: {
    primary: {
      provider: ProviderId;
      model: string;
    };
  };
  primarySkill: string;
  mode: "LAIK" | "PRAWNIK";
  // Set only by the AUTO router (decision.legal === false): answer without
  // loading legal skills, modules or legal tools.
  conversationalOnly?: boolean;
  // The message corrects a fact of the conversation (applyFactCorrectionGate).
  factCorrection?: boolean;
  // A message put between the steps of a running workflow (workflow-interjection.ts): its block for the step's prompt.
  workflowInterjectionBlock?: string;
  // A correction of a closed step (workflow-revision.ts): the step runs again with the command.
  workflowRevisionBlock?: string;
  // AUTO for account/API models: the model picks skills itself.
  modelSelectsSkills?: boolean;
  /** The local model's route of this turn (Settings: routing by Bielik), decided in the HTTP layer. */
  modelRoute?: MaterialsRoute | null;
  // Runtime-only (never parsed from HTTP): result of the entry gate.
  matterComplexity?: MatterComplexity;
  // Runtime-only (never parsed from HTTP): receives the live draft text of
  // the model answer with the chat pseudonyms already restored.
  onDraft?: (text: string) => void;
  // Runtime-only: a document alias token ([PII:KIND:NNNN|CASE] of one
  // document's own vault) restored for the live draft; throws when unknown.
  restoreDocumentToken?: (documentId: string, sourceToken: string) => string;
  // Runtime-only: the stage of the turn and what was done in it (skills, tools).
  onStep?: ExecutionStepReporter;
  // Runtime-only (never parsed from HTTP): the matter's full files for the
  // case file tools, bound to the caller's access.
  caseFiles?: CaseFileAccess;
  // Runtime-only: the case's files searched for signatures the answer names (no model tool;
  // also for a local model and the file's generation).
  caseSignatureSearch?: Pick<CaseFileAccess, "search">;
  // Runtime-only (never parsed from HTTP): the court of the case from its memory (case-court.ts).
  caseCourt?: CaseCourt;
  // Runtime-only (never parsed from HTTP): kinds of the case's generated files put into the message to be changed.
  editedDocuments?: ReadonlyArray<{ kind: string; label: string; category: string; evidence: boolean }>;
  // Runtime-only (never parsed from HTTP): the matter's evidence memory from
  // the encrypted case workspace.
  threadEvidence?: ThreadEvidence;
  // Runtime-only: references earlier turns left unverified (the case's open issues):
  // verified by the application before the model answers, so the register can close them.
  openIssueClaims?: string[];
  // Dates (yyyy-mm-dd) of the case's timeline the application put before the conversation
  // (http/app.ts): the answer is checked for using it.
  caseTimelineDates?: string[];
  // Runtime-only: LAIK / PRAWNIK decided at the entry from the question (KROK 1).
  modeDecision?: QueryModeDecision;
  /** "Krótko" or "Pełna analiza" chosen beside the message. */
  answerScope?: AnswerScope;
  modelContextTokens?: number;
  tokenCharsPerToken?: number;
  // The current user message without chat history (grammar of placeholders).
  auxiliaryText?: string;
  guideContext?: Pick<
    GuideSessionState,
    | "revision"
    | "audience"
    | "interactionMode"
    | "rawAnalysis"
    | "step"
    | "guidedQuestionIndex"
    | "pendingIrreversibleAction"
  > & { instruction?: string };
  // Sesja generatora pisma (LegalDocumentAstGenerator): wynik to JSON AST.
  documentAstOutput?: boolean;
  // The answer the application made itself (a stored draft in the letter markup): the gates and
  // the verification run on it, no model is called and no correcting round is made.
  presetAnswer?: string;
  // The application's own reply to a bare acknowledgment once the workflow has nothing to run
  // ("tak" after a pipeline's closed stages): no model call.
  courtesyReply?: string;
  // The .docx of a pleading the case's pipeline already wrote (route checked the state).
  processRenderOnly?: { stage: ProcessPleadingStage };
  // The .docx of a contract the case's contract pipeline drafted (route checked AU-HYBRID and
  // AU-STRIP): rendered from the conversation, no AU checkpoint runs.
  contractRenderOnly?: boolean;
  processWorkflowContext?: {
    stage: ProcessPleadingStage;
    checkpoint: ProcessPleadingCheckpoint;
    mode: ProcessPleadingMode;
    // The case's checkpoint register (closed / N/A with reason / open), from the workflow state.
    register?: CheckpointRegisterEntry[];
    // The newest pleading text kept between stages and the user's remarks to a step
    // sent back for correction (process-pleading-draft.ts).
    draft?: { version: number; source: "PIPELINE" | "USER"; stage: ProcessPleadingStage; text: string };
    remarks?: string;
    // What the earlier checkpoints of this case established (process-pleading-draft.ts findings).
    findings?: Partial<Record<ProcessPleadingCheckpoint, { text: string; stage: ProcessPleadingStage; at: string }>>;
    // What every chunk of the case files proves (evidence-inventory.ts), and where a rebuilt one is kept.
    evidence?: EvidenceInventory;
    saveEvidence?: (inventory: EvidenceInventory) => Promise<void>;
    // The inventory's view for this step, written by the executor (aliases of this turn).
    evidencePrompt?: string;
    evidenceFiles?: number;
    answered?: boolean;
    // AUTO, stage W1: the next checkpoints done in the same answer, each with its own report.
    ahead?: ProcessPleadingCheckpoint[];
  };
  courtWorkflowContext?: {
    stage: Exclude<
      CourtAnalysisStage,
      "COMPLETE"
    >;
    checkpoint:
      CourtAnalysisCheckpoint;
    findings?: StepFindings;
  };
  chronologyWorkflowContext?: {
    stage: Exclude<
      ChronologyStage,
      "COMPLETE"
    >;
    checkpoint:
      ChronologyCheckpoint;
    temporalGateRequired: boolean;
    findings?: StepFindings;
  };
  contractWorkflowContext?: {
    mode: ContractWorkflowMode;
    stage: Exclude<
      ContractStage,
      "COMPLETE"
    >;
    checkpoint:
      ContractCheckpoint;
    checkpoints?: ContractCheckpoint[];
  };
  orderedCaseWorkflowContext?: {
    // The user approved what this step asks for before this turn (witnessApproval).
    approved?: "ALL" | "THESES";
    workflowId:
      OrderedCaseWorkflowId;
    checkpoint: string;
    revision: number;
    findings?: StepFindings;
    // Results of another procedure of the case this step builds on (evidence analysis -> witness).
    carried?: Array<{ title: string; text: string }>;
  };
};

// A follow-up this short ("ok, robisz to.") carries no task of its own.
const FOLLOW_UP_MAX_CHARS = 160;
// The answer of a criminal matter without the qualifier is incomplete: said first, with what to do.
export const CRIMINAL_QUALIFIER_GAP_WARNING: Record<"UNAVAILABLE" | "INDEX_ONLY" | "NOT_APPLIED", string> = {
  NOT_APPLIED:
    "ODPOWIEDŹ NIEPEŁNA — nie zastosowano obowiązkowego kwalifikatora karnomaterialnego, więc kwalifikacja prawna czynu nie została sprawdzona jego drzewem; nie opieraj się na niej. Wyślij pytanie ponownie, a jeśli to się powtórzy, wybierz inny model",
  INDEX_ONLY:
    "ODPOWIEDŹ NIEPEŁNA — kwalifikator karnomaterialny zastosowano tylko na poziomie indeksu (żaden jego węzeł nie pasował do pytania); sprawdź kwalifikację czynu, a pytanie doprecyzuj (czyn, okoliczności, skutek) i wyślij ponownie",
  UNAVAILABLE:
    "ODPOWIEDŹ NIEPEŁNA — moduł kwalifikatora karnomaterialnego jest niedostępny w zainstalowanych skillach, więc kwalifikacja czynu nie została sprawdzona; zaktualizuj skille (Ustawienia) i wyślij pytanie ponownie"
};

const CRIMINAL_QUALIFIER_RESOURCE = "dr-03-prawo-karne-wykroczenia-egzekucja/modules/mod-KK-kwalifikator-karnomaterialny.md";
// The chosen country's qualifier: the Polish one (dr-03), or the module its own package puts under
// JUR:kwalifikator-karny (Rwanda: rw-03, the same index and eight parts). Null: the country has none.
const criminalQualifier = (registry: LexSkillRegistry): string | null =>
  isDomainSkill(CRIMINAL_QUALIFIER_RESOURCE.split("/")[0]) ? CRIMINAL_QUALIFIER_RESOURCE : registry.jurisdictionModules().get("JUR:kwalifikator-karny") ?? null;
// A domain skill by its number in the chosen jurisdiction ("dr-03-" for Polish law, its analogue elsewhere).
const domainNumber = (number: string): string => `${domainSkillPrefix()}-${number}-`;
  /(?<![\p{L}])(?:związ\p{L}*\s+przyczynow\p{L}*|przyczynowo[-\s]skutkow\p{L}*|co\s+z\s+czego\s+wynika|post\s+hoc|csqn|conditio\s+sine\s+qua\s+non|(?:czy|co)\s+(?:\p{L}+\s+){0,6}(?:spowodował\p{L}*|doprowadził\p{L}*|wywołał\p{L}*)|przerw\p{L}*\s+(?:\p{L}+\s+){0,2}związ\p{L}*|wyklucz\p{L}*\s+(?:\p{L}+\s+){0,3}(?:związ\p{L}*|przyczyn\p{L}*)|łańcuch\p{L}*\s+przyczyn\p{L}*)(?![\p{L}])/iu;

// Skills in the corpus under one base name in several versions ("x-v1", "x-v2").
// Host CLI thread per matter (Claude --resume, Codex resume): off unless LEX_ACCOUNT_RESUME=1.
export function resumeHostThread(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LEX_ACCOUNT_RESUME === "1";
}

// Mechanical mode: the user pinned an executive skill (envelope with auto:false from the
// chat), not the model's own selection (AUTO) or the model-routed prepass.
// Court names: the procedure a question names, not the domain of its matter.
const COURT_NAME = /^(?:NSA|WSA|SN|SA|SO|SR|TK|TSUE|ETPC|ETPCz|Sąd(?:u|em|zie)?(?:\s+\S+)?|sąd\S*)$/u;

export function mechanicalTurn(request: Pick<SessionExecutionRequest, "query" | "modelSelectsSkills">): boolean {
  if (request.modelSelectsSkills) return false;
  const envelope = parseSkillSelectionEnvelope(request.query);
  return !envelope.automatic && !envelope.modelRouted && envelope.manualSkills.length > 0;
}

/** Sections the application runs in this turn (skill-sections.ts OPT_IN_COMPONENTS). The module register of
 * a domain goes as an index in every turn: the application gives the act modules the case points to and
 * the model reads any other with the corpus tool, as the tool's own view of a domain SKILL.md does (live
 * test 2026-12-18: four whole registers, 61k + 33k + 22k + 11k characters, in one chronology turn).
 * The router's routing sections only in the mechanical mode (the user chose the executive skill). */
export function instructionOptIn(request: Pick<SessionExecutionRequest, "query" | "modelSelectsSkills">): string[] {
  return mechanicalTurn(request) ? ["ROUTING", "REJESTR-MODULOW"] : ["REJESTR-MODULOW"];
}

function duplicateSkills(names: string[]): string[] {
  const byBase = new Map<string, string[]>();
  for (const name of names) {
    const base = name.replace(/-v\d+$/u, "");
    byBase.set(base, [...(byBase.get(base) ?? []), name]);
  }
  return [...byBase.values()].filter((group) => group.length > 1).map((group) => group.sort().join(" i "));
}

export type PublicBlockedReference = {
  claim: string;
  kind: LegalReferenceKind;
  line: number;
  status: string;
};

export type PublicAuxiliarySourceItem = {
  claim?: string;
  sourceUrl: string;
  sourceTier:
    LegalSourceTier;
  classification:
    "KNOWN_DOMAIN" |
    "CONSERVATIVE_R3";
  classificationBasis:
    string;
  crossCheckStatus:
    LegalSourceCrossCheckStatus;
  crossCheckUrl?: string;
  crossCheckTier?:
    | "R1"
    | "R2A";
  publishedAt?: string;
  updatedAt?: string;
  staleOrUndatedWarning:
    boolean;
  higherTierCrossCheckSatisfied:
    boolean;
  conflict: boolean;
  instruction: string;
};

export type PublicEvidenceItem = {
  claim: string;
  kind: VerificationRecord["kind"];
  status: VerificationRecord["status"];
  sourceUrl?: string;
  sourceAnchorUrl?: string;
  sourceTier?: VerificationRecord["sourceTier"];
  fetchedAt: string;
  verificationMethod?: VerificationRecord["verificationMethod"];
  temporalMode?: VerificationRecord["temporalMode"];
  asOf?: string;
  sourceFormat?: VerificationRecord["sourceFormat"];
  caseScope?: VerificationRecord["caseScope"];
  caseSignature?: string;
  evidenceHash?: string;
  supportQuoteHash?: string;
  // Judgment passage checked in the official text (exact quote or the quote
  // supporting a proposition): marked in the full-text preview.
  passage?: string;
  // Przepis powołany wyłącznie w bloku bramki (np. sąsiedni z WYJ-GATE S1).
  role?: "gate";
};

export function publicAuxiliarySourceFromToolResult(
  result:
    NormalizedToolResult
): PublicAuxiliarySourceItem | null {
  let payload:
    unknown;
  try {
    payload =
      JSON.parse(
        result.content
      );
  } catch {
    return null;
  }

  if (
    !payload ||
    typeof payload !==
      "object"
  ) {
    return null;
  }

  const value =
    payload as {
      status?: unknown;
      classification?: unknown;
      candidate?: {
        claim?: unknown;
        url?: unknown;
        tier?: unknown;
        provenance?: {
          classificationBasis?: unknown;
          publishedAt?: unknown;
          updatedAt?: unknown;
        };
        crossCheckStatus?: unknown;
        crossCheckUrl?: unknown;
        crossCheckTier?: unknown;
      };
      assessment?: {
        auxiliaryOnly?: unknown;
        staleOrUndatedWarning?: unknown;
        higherTierCrossCheckSatisfied?: unknown;
        conflict?: unknown;
        instruction?: unknown;
      };
    };

  const candidate =
    value.candidate;
  const assessment =
    value.assessment;
  const tier =
    candidate?.tier;

  if (
    value.status !== "OK" ||
    assessment
      ?.auxiliaryOnly !==
      true ||
    typeof candidate
      ?.url !== "string" ||
    (
      tier !== "R2B" &&
      tier !== "R3"
    ) ||
    (
      value.classification !==
        "KNOWN_DOMAIN" &&
      value.classification !==
        "CONSERVATIVE_R3"
    ) ||
    typeof candidate
      .provenance
      ?.classificationBasis !==
      "string" ||
    typeof candidate
      .crossCheckStatus !==
      "string" ||
    typeof assessment
      .staleOrUndatedWarning !==
      "boolean" ||
    typeof assessment
      .higherTierCrossCheckSatisfied !==
      "boolean" ||
    typeof assessment
      .conflict !==
      "boolean" ||
    typeof assessment
      .instruction !==
      "string"
  ) {
    return null;
  }

  const crossCheckStatus =
    candidate
      .crossCheckStatus;
  if (
    crossCheckStatus !==
      "NOT_REQUIRED" &&
    crossCheckStatus !==
      "PENDING" &&
    crossCheckStatus !==
      "CONFIRMED_R1_R2A" &&
    crossCheckStatus !==
      "CONFLICT" &&
    crossCheckStatus !==
      "UNAVAILABLE"
  ) {
    return null;
  }

  return {
    ...(typeof candidate
      .claim === "string" &&
    candidate.claim.trim()
      ? {
          claim:
            candidate.claim
              .trim()
        }
      : {}),
    sourceUrl:
      candidate.url,
    sourceTier:
      tier,
    classification:
      value
        .classification,
    classificationBasis:
      candidate
        .provenance
        .classificationBasis,
    crossCheckStatus,
    ...(typeof candidate
      .crossCheckUrl ===
      "string"
      ? {
          crossCheckUrl:
            candidate
              .crossCheckUrl
        }
      : {}),
    ...(candidate
      .crossCheckTier ===
        "R1" ||
    candidate
      .crossCheckTier ===
        "R2A"
      ? {
          crossCheckTier:
            candidate
              .crossCheckTier
        }
      : {}),
    ...(typeof candidate
      .provenance
      .publishedAt ===
      "string"
      ? {
          publishedAt:
            candidate
              .provenance
              .publishedAt
        }
      : {}),
    ...(typeof candidate
      .provenance
      .updatedAt ===
      "string"
      ? {
          updatedAt:
            candidate
              .provenance
              .updatedAt
        }
      : {}),
    staleOrUndatedWarning:
      assessment
        .staleOrUndatedWarning,
    higherTierCrossCheckSatisfied:
      assessment
        .higherTierCrossCheckSatisfied,
    conflict:
      assessment.conflict,
    instruction:
      assessment.instruction
  };
}

function normalizedAuxiliaryClaim(
  value: string
): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("pl")
    .replace(/\s+/gu, " ")
    .trim();
}

export function reconcileAuxiliarySourcesWithVerification(
  sources:
    PublicAuxiliarySourceItem[],
  records:
    VerificationRecord[]
): PublicAuxiliarySourceItem[] {
  return sources.map(
    (source) => {
      if (
        !source.claim ||
        source.conflict
      ) {
        return {
          ...source
        };
      }

      const claim =
        normalizedAuxiliaryClaim(
          source.claim
        );
      const verified =
        [...records]
          .reverse()
          .find(
            (record) =>
              normalizedAuxiliaryClaim(
                record.claim
              ) === claim &&
              (
                record.status ===
                  "VERIFIED" ||
                record.status ===
                  "SUPPORTED"
              ) &&
              (
                record.sourceTier ===
                  "R1" ||
                record.sourceTier ===
                  "R2A"
              ) &&
              Boolean(
                record.sourceUrl
                  ?.trim()
              )
          );

      if (
        !verified ||
        !verified.sourceUrl ||
        (
          verified.sourceTier !==
            "R1" &&
          verified.sourceTier !==
            "R2A"
        )
      ) {
        return {
          ...source,
          crossCheckStatus:
            source.crossCheckStatus ===
              "NOT_REQUIRED"
              ? "NOT_REQUIRED"
              : "PENDING",
          higherTierCrossCheckSatisfied:
            false
        };
      }

      return {
        ...source,
        crossCheckStatus:
          "CONFIRMED_R1_R2A",
        crossCheckUrl:
          verified.sourceUrl,
        crossCheckTier:
          verified.sourceTier,
        higherTierCrossCheckSatisfied:
          true
      };
    }
  );
}

// "art. 233 § 1 KK" next to "art. 233 KK" from the same place of the same
// source is one entry: the article is listed, its unit is not repeated.
function withoutRepeatedUnits(records: VerificationRecord[]): VerificationRecord[] {
  const key = (claim: string) => compactActAbbreviations(claim).toLocaleLowerCase("pl").replace(/\s+/g, " ").trim();
  const parts = (claim: string) => /^art\.?\s*(\d+[a-ząćęłńóśźż]*)(.*?)\s+(kc|kpc|kk|kpk|kpa|kp|kro|ksh|kw|kpw|pzp)$/u.exec(key(claim));
  const latest = new Map<string, VerificationRecord>();
  for (const record of records) {
    const id = `${record.kind}\u0000${key(record.claim)}\u0000${record.asOf ?? ""}`;
    latest.delete(id);
    latest.set(id, record);
  }
  const unique = [...latest.values()];
  return unique.filter((record) => {
    if (record.kind !== "statute" || record.status !== "VERIFIED") return true;
    const unit = parts(record.claim);
    if (!unit || !unit[2]!.trim()) return true;
    return !unique.some((other) => {
      const article = other.kind === "statute" && other.status === "VERIFIED" ? parts(other.claim) : null;
      return (
        article !== null &&
        !article[2]!.trim() &&
        article[1] === unit[1] &&
        article[3] === unit[3] &&
        (other.asOf ?? "") === (record.asOf ?? "") &&
        verificationSourceLink(other) === verificationSourceLink(record)
      );
    });
  });
}

// Wiersze bloków CN/WYJ/REM-GATE: nagłówek, CN-n, REM-n, „Oś n:”, „Art. X: S1 —”.
const GATE_LINE = /^\s*(?:(?:CN|WYJ|REM)-GATE\b|CN-\d|REM-\d|Oś \d+:|[^:\n]{0,80}:\s*S1\s*[—–-])/u;

function articleKey(claim: string): string | null {
  const article = /art\.\s*(\d+[a-z]*)/iu.exec(claim);
  const act = claim.trim().split(/\s+/u).at(-1);
  return article && act ? `${article[1]!.toLocaleLowerCase("pl")} ${act.toLocaleLowerCase("pl")}` : null;
}

// Przepisy zweryfikowane przez model tylko na potrzeby bramek (sąsiednie
// artykuły z WYJ-GATE S1/S2), których odpowiedź nie powołuje poza blokami bramek.
export function gateOnlyStatutes(answer: string): Set<string> {
  const lines = answer.split(/\r?\n/u);
  const inGate = new Set<string>();
  const outside = new Set<string>();
  for (const reference of detectLegalReferences(answer)) {
    if (reference.kind !== "statute") continue;
    const key = articleKey(reference.claim);
    if (!key) continue;
    (GATE_LINE.test(lines[reference.line - 1] ?? "") ? inGate : outside).add(key);
  }
  return new Set([...inGate].filter((key) => !outside.has(key)));
}

export function publicEvidenceBundle(
  records: VerificationRecord[],
  answer?: string
): PublicEvidenceItem[] {
  const gateOnly = answer ? gateOnlyStatutes(answer) : new Set<string>();
  const items = withoutRepeatedUnits(records).map((record) => ({
    ...(record.kind === "statute" && gateOnly.has(articleKey(record.claim) ?? "")
      ? { role: "gate" as const }
      : {}),
    claim: record.claim,
    kind: record.kind,
    status: record.status,
    ...(record.sourceUrl ? { sourceUrl: record.sourceUrl } : {}),
    ...(verificationSourceLink(record) !== record.sourceUrl
      ? { sourceAnchorUrl: verificationSourceLink(record)! }
      : {}),
    ...(record.sourceTier ? { sourceTier: record.sourceTier } : {}),
    fetchedAt: record.fetchedAt,
    ...(record.verificationMethod
      ? { verificationMethod: record.verificationMethod }
      : {}),
    ...(record.temporalMode ? { temporalMode: record.temporalMode } : {}),
    ...(record.asOf ? { asOf: record.asOf } : {}),
    ...(record.sourceFormat ? { sourceFormat: record.sourceFormat } : {}),
    ...(record.caseScope ? { caseScope: record.caseScope } : {}),
    ...(record.caseSignature ? { caseSignature: record.caseSignature } : {}),
    ...(record.evidenceHash ? { evidenceHash: record.evidenceHash } : {}),
    ...(record.supportQuoteHash
      ? { supportQuoteHash: record.supportQuoteHash }
      : {}),
    ...(record.kind === "case" && record.caseScope === "EXACT_QUOTE"
      ? { passage: record.claim }
      : record.kind === "case" && record.supportQuote
        ? { passage: record.supportQuote }
        : {})
  }));
  return [...items.filter((item) => !item.role), ...items.filter((item) => item.role)];
}

/** The text of a document AST (JSON), one line per block; anything else as it is. */
/** Signatures of the text found literally in the case's files: case references of the ledger. */
export async function registerCaseFileSignatures(
  text: string,
  ledger: VerificationLedger,
  caseFiles: Pick<CaseFileAccess, "search"> | undefined
): Promise<void> {
  if (!caseFiles) return;
  const known = new Set([...ledger.caseReferences(), ...ledger.caseFileNumbers(), ...ledger.retrievedCases()]);
  for (const signature of mentionedCaseNumbers([text]).filter((key) => !known.has(key)).slice(0, 20)) {
    const hits = await caseFiles.search(signature, 5).catch(() => []);
    if (hits.some((hit) => mentionedCaseNumbers([hit.text]).includes(signature))) ledger.addCaseReference(signature);
  }
}

export function astBlockLines(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return text;
  }
  const texts = (node: unknown): string =>
    typeof node === "string"
      ? ""
      : Array.isArray(node)
        ? node.map(texts).join("")
        : node && typeof node === "object"
          ? Object.entries(node as Record<string, unknown>).map(([key, value]) => (key === "text" && typeof value === "string" ? value : texts(value))).join("")
          : "";
  const blocks = (parsed as { blocks?: unknown })?.blocks;
  if (!Array.isArray(blocks)) return text;
  const lines: string[] = [];
  const walk = (block: unknown) => {
    if (!block || typeof block !== "object") return;
    const record = block as Record<string, unknown>;
    if (Array.isArray(record.items)) for (const item of record.items) lines.push(texts(item));
    else if (Array.isArray(record.rows)) for (const row of record.rows) lines.push(texts(row));
    else lines.push(texts(record));
  };
  for (const block of blocks) walk(block);
  return lines.filter((line) => line.trim()).join("\n");
}

export type SessionExecutionInternalState = {
  verificationRecords: VerificationRecord[];
  // The proceeding's own case numbers (not case law), for the file generated from this turn.
  caseFileNumbers?: string[];
  // Signatures the case's materials name (another proceeding): marked, never blocking, also in the file.
  caseReferences?: string[];
  caseDates?: Array<{ signature: string; date: string; kind?: string | null }>;
  factAmounts?: string[];
  // Courts and rates this turn's tools gave, for the matter's next step.
  lookups?: ThreadLookup[];
  // Sums and rates of this answer with their check, and its empty fields (thread-figures.ts).
  figures?: ThreadFigure[];
  openFields?: string[];
  // The last reading's edits of the contract (contract-final-edits.ts), with the real data back.
  contractEdits?: ContractEdit[];
  auditEvents: AuditEvent[];
  documentAliasDocumentIds?: string[];
};

/** The headings of the case's documents (court, division, parties, subject): where the matter is named. */
export function documentHeadings(attachments: ReadonlyArray<{ sourceScope?: string; chunks: ReadonlyArray<{ text: string }> }>): string {
  return attachments
    .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
    // Without the letterhead and signatures: the author names no matter (withoutAuthors).
    .map((attachment) => withoutAuthors(attachment.chunks.map((chunk) => chunk.text).join("\n").slice(0, 900)))
    .join("\n")
    .trim();
}

export const SESSION_EXECUTION_INTERNAL =
  Symbol("LEX_SESSION_EXECUTION_INTERNAL");

/** CHAT_PRIVACY_GATE_FAILED with the cause (recognizer codes, never the text) for diagnostics. */
export function privacyGateFailure(error: unknown): Error & { reason?: string } {
  const reason = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 400);
  return Object.assign(new Error("CHAT_PRIVACY_GATE_FAILED"), reason ? { reason } : {});
}

// A request to the user: a question, or a line opening with an asking verb.
const ASKS = /\?|(?:^|\n)\s*(?:[-*•]|\d+[.)])?\s*(?:\*\*)?(?:Podaj|Wskaż|Prześlij|Dołącz|Załącz|Wklej|Potwierdź|Wybierz|Określ|Uzupełnij|Doprecyzuj|Napisz,|Proszę)/u;

// Gate I checks that a G8 DEGRADED answer (citations marked, none unmarked) fails by design.
const MARKED_DRAFT_CHECKS = new Set(["CITATION_LEDGER", "LEGAL_CITATIONS", "FINALIZATION"]);

// The report frame's header of a done step: "✅ CHECKPOINT [CP-1b] … — ZAKOŃCZONY".
const FRAME_WAITS =
  /⛔\s*CHECKPOINT|CHECKPOINT[^\n]*WSTRZYMAN|czeka\p{L}*\s+na\s+(?:\p{L}+\s+)?(?:plik|dokument|materiał)\p{L}*|odpowie\p{L}*\s+na\s+(?:\d+\s+|wszystkie\s+|te\s+)?pytani\p{L}*/iu;
// The report frame's header of a step that stops ("⏸ CHECKPOINT [CP-1c-lancuch] — OTWARTY (czeka na decyzję)").
const HELD_FRAME = /⏸|⛔|OTWART\p{L}*|WSTRZYMAN\p{L}*|W\s+TOKU|czeka\p{L}*\s+na/iu;

/**
 * The active checkpoint's frame header, with its wrapped continuation ("✅ CHECKPOINT [CP-PRE-W2] —
 * PRE-W2-VERIFICATION-GATE —" / "ZAKOŃCZONY"), and where it starts; the last one before `end`.
 */
function frameHeader(answer: string, checkpoint: string, end = answer.length): { text: string; at: number } | null {
  const lines = answer.slice(0, end).split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (!/CHECKPOINT/iu.test(line) || !line.includes(`[${checkpoint}`)) continue;
    const next = (lines[index + 1] ?? "").replace(/[│|]/gu, " ").trim();
    const wrapped = /[—–-]\s*[│|]?\s*$/u.test(line) && next && !/^\p{L}[\p{L} ]*:/u.test(next) ? ` ${next}` : "";
    return { text: line + wrapped, at: lines.slice(0, index).join("\n").length + (index ? 1 : 0) };
  }
  return null;
}

/** The active checkpoint's frame says the step stops for the user, with or without the marker. */
export function frameHeld(answer: string, checkpoint: string | undefined): boolean {
  if (!checkpoint) return false;
  const header = frameHeader(answer, checkpoint)?.text;
  return header !== undefined && !DONE_FRAME.test(header) && HELD_FRAME.test(header);
}

const DONE_FRAME = /CHECKPOINT[^\n]*(?<!NIE[\s-]?)(?:ZAKOŃCZON|ZAMKNIĘT|WYKONAN)/iu;

/**
 * The answer is the active checkpoint's report, the marker added after it without asking.
 * A done step's frame ends with its confirmation prompt (➡️ …?, AUTOMAT-STANOW "Odpowiedz:
 * tak / ok / lub uwagi"): that question is the confirmation, not missing data, so only a
 * request after the frame keeps the step open (E2E: CP-1b re-run on every reply).
 */
export function reportOnly(answer: string, checkpoint: string | undefined): boolean {
  if (!checkpoint) return false;
  // GATE-STOP waits for the user's decision however it is worded: the automatic mode went past it.
  if (checkpoint === "CP-PRE-W2" && gateStopped(answer)) return false;
  const marker = answer.lastIndexOf(WAIT_FOR_USER_MARKER);
  // The report starts at its frame header ("✅ CHECKPOINT [CP-1d-anomalie] …"), not at a later
  // mention of the id inside the frame ("Wyniki: [CP-1d-anomalie] N/A").
  const found = frameHeader(answer, checkpoint, Math.max(0, marker));
  const report = found ? found.at : answer.lastIndexOf(`[${checkpoint}`);
  if (report < 0 || marker <= report) return false;
  let tail = answer.slice(report, marker);
  // The frame itself says the step waits ("⛔ … WSTRZYMANY", "czeka na pliki", "czeka na
  // odpowiedź na 3 pytania", "➡️ Odpowiedz na pytania 1–3"): "ok" must not close it unanswered.
  if (FRAME_WAITS.test(tail)) return false;
  const header = found?.text ?? tail.slice(0, tail.indexOf("\n") + 1 || tail.length);
  const frameEnd = tail.search(/└|\n```/u);
  if (DONE_FRAME.test(header) && frameEnd >= 0) {
    tail = tail.slice(frameEnd).replace(/^[^\n]*/u, "");
    // Questions the closed step marks as not blocking: it stayed open and "tak" ran it again (replica 2026-12-22).
    if (NON_BLOCKING_QUESTION.test(tail)) return true;
  }
  return !ASKS.test(tail);
}

// Executive skills that work on the case's material, and what to ask for when there is none.
// Every citation carries its act: a bare "art. 36a" leaves the reader and the gates to guess the
// act (test 500: 43% of answers cited articles bare).
const CITATION_FORM_RULE = [
  "# FORMA POWOŁANIA PRZEPISU (aplikacja)",
  "Każde powołanie przepisu pisz z nazwą albo skrótem aktu, także przy kolejnym powołaniu tego samego przepisu: „art. 415 KC”, „art. 36a ustawy o kosztach sądowych w sprawach cywilnych”, „art. 35 ust. 3 Prawa budowlanego”. Nie pisz samego „art. 36a”.",
  "",
  "# PLIK PISMA (aplikacja)",
  // a live case, live: "Pliku .docx nie mogę zapisać… wklej tekst do Worda" while the application makes it.
  "Plik .docx (i PDF) tworzy aplikacja z treści pisma: etap pisma albo przycisk „Generuj dokument”. Krok skilla „generowanie pliku” jest więc wykonywany przez aplikację — nie pisz, że nie możesz utworzyć pliku, i nie odsyłaj do Worda ani do kopiowania tekstu."
].join("\n");

const MATERIAL_SKILLS: Record<string, string> = {
  "analizator-umow-v1": "umowa (plik albo pełny tekst)",
  "analiza-sadowa-v6": "orzeczenie, pisma albo akta sprawy",
  "analizator-dowodow-v3": "dowody (dokumenty, zeznania, korespondencja)",
  "chronologia-sprawy-v1": "dokumenty sprawy, z których ma powstać oś czasu",
  "przesluchanie-swiadkow-v2-min90": "akta sprawy (zeznania, protokoły, pisma) i dane o świadku"
};
// A message this long carries the material itself (a pasted contract or statement).
const MATERIAL_PASTED_CHARS = 1_500;
// Test 500: "Zrób chronologię: 2.02.2026 umowa…, 5.02 zaliczka…, 15.04 brak montażu…" and a
// described defence ("świadek A zeznał…, na rozprawie…, monitoring od 23:41") were answered
// with a request for the material. Dated events or described evidence in the message are the
// material of a timeline, a court or evidence analysis or a witness plan (a contract still
// needs its text).
const MATERIAL_IN_WORDS_SKILLS = new Set(["chronologia-sprawy-v1", "analiza-sadowa-v6", "analizator-dowodow-v3", "przesluchanie-swiadkow-v2-min90"]);
const EVENT_DATE = /(?<![\d.])\d{1,2}\.\d{1,2}(?:\.\d{2,4})?(?![\d.])|(?<![\p{L}])\d{1,2}\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)(?![\p{L}])/giu;
const EVIDENCE_WORDS = /(?<![\p{L}])(?:zezna\p{L}*|świad\p{L}*|monitoring\p{L}*|nagrani\p{L}*|protok\p{L}*|opini\p{L}*\s+biegł\p{L}*|dowod\p{L}*|dowód|faktur\p{L}*|korespondencj\p{L}*|wiadomoś\p{L}*|SMS\p{L}*|e-?mail\p{L}*)(?![\p{L}])/giu;
/** A short contract pasted into the message: its own sections (live 2026-12-30: six sections of a lease, asked for again). */
function pastedContract(message: string): boolean {
  const sections = new Set([...message.matchAll(/(?:^|\n)\s*§\s*(\d+[a-z]?)(?!\d)/gu)].map((match) => match[1])).size;
  const points = new Set([...message.matchAll(/(?:^|\n)\s*(\d{1,2})[.)]\s+\p{Lu}/gu)].map((match) => match[1])).size;
  return (sections >= 3 && message.length >= 300) || (points >= 4 && message.length >= 600);
}

export function materialInWords(skill: string, message: string): boolean {
  if (skill === "analizator-umow-v1") return pastedContract(message);
  if (!MATERIAL_IN_WORDS_SKILLS.has(skill)) return false;
  const dates = message.match(EVENT_DATE)?.length ?? 0;
  const evidence = new Set((message.match(EVIDENCE_WORDS) ?? []).map((word) => word.toLocaleLowerCase("pl").slice(0, 5))).size;
  return dates >= 3 || (message.length >= 300 && evidence >= 2 && dates + evidence >= 3);
}

/**
 * A tool result that is a refusal or an outage (OUT_OF_SCOPE, sn.pl's check, a timeout): it repeats
 * the signature asked about, so it never makes it an official anchor (🟨) or a lead (live test
 * 2026-11-15: "SDI 8/12 🟨 [KOTWICA-URZĘDOWA]" with sn.pl 403 and SAOS down).
 */
export function failedSourceResult(content: string): boolean {
  return (
    /SN_WERYFIKACJA_WYMAGANA|LAW_SOURCE_VERIFICATION_REQUIRED/u.test(content) ||
    /^(?:OUT_OF_SCOPE|ERROR|BLOCKED|DENIED|TIMEOUT|UNAVAILABLE|SOURCE_UNAVAILABLE|NOT_FOUND|POLICY_BLOCKED|DISABLED)$/u.test(/"status"\s*:\s*"([A-Z_]+)"/u.exec(content)?.[1] ?? "")
  );
}

export type SessionExecutionResponse = {
  sessionId: string;
  status: "DRAFT_PRESENTABLE" | "BLOCKED";
  // Model tokens of the turn; unmeteredCalls = calls through account clients.
  usage?: ModelUsage;
  // Mandatory path of the turn (router, skills, verification, hard gate) from the audit.
  mandatoryPath?: MandatoryPathReport;
  // ACTIVATION-MATRIX: the next skill of the pipeline after this one (entry -> next).
  pipelineNext?: { skill: string; reason: string; choices?: NextChoice[] };
  // AUTO: the executive skill the router's table chose and the application loaded.
  taskSkill?: string;
  // Courts court_for_address returned in this turn (a letter's addressee is checked against them).
  courtsFound?: string[];
  // A letter addressed to a court that came neither from court_for_address nor from the case.
  courtCheck?: { unverified: string[] };
  // The court of the case the turn used or saved (http/app.ts, case memory).
  caseCourt?: { nazwa: string; zrodlo: "AKTA" | "PISMO" | "UZYTKOWNIK"; sygnatura?: string };
  // The answer is itself a letter kept with its session's trail: "Generuj dokument" makes its
  // file from this text mechanically (answer-document.ts), with no model turn.
  // contract: this answer holds a contract; contractEdits: changes of a last reading put into the kept contract, a new file is made.
  answerDocument?: { sessionId: string; letter?: boolean; contract?: boolean; contractEdits?: number };
  // A long letter written in parts (long-document.ts): this answer's part and its check.
  longDocument?: {
    id: string;
    title: string;
    part: number;
    parts: number;
    ok: boolean;
    problems: string[];
    complete: boolean;
    next: number | null;
  };
  // pisma-procesowe-v3 Test A: the user's own pleading corrected (MOD-REDAKCJA), not a new one.
  taskMode?: "REDACTION";
  // The firm's default template the application used (none picked by the user).
  firmTemplateApplied?: { templateId: string; filename: string; kind: string };
  modeDecision?: QueryModeDecision;
  provider: ProviderId;
  model: string;
  modelRouting?: {
    primary: {
      provider: ProviderId;
      model: string;
    };
  };
  primarySkill: string;
  loadedSkills?: string[];
  executionSkills?: string[];
  domainSkills?: string[];
  answer?: string;
  documentCitations?: PublicDocumentCitation[];
  restorations?: Restoration[];
  unresolvedTokens?: string[];
  documentCitationFreshness?: {
    result: "PASS";
    checked: number;
  };
  reportBlueprint?: AcceptedReportBlueprint;
  finalization: "PASS" | "DEGRADED" | "BLOCKED";
  blockedReferences: PublicBlockedReference[];
  verification: {
    records: number;
    verified: number;
    supported: number;
    unverified: number;
  };
  evidence: PublicEvidenceItem[];
  auxiliarySources?:
    PublicAuxiliarySourceItem[];
  // sn.pl zablokował zapytanie konektora: czat pokazuje ramkę weryfikacji (captcha rozwiązuje użytkownik).
  sourceVerification?: { source: "sn"; url: string } | { source: "law"; url: string; host: string; label: string };
  // Widgety pokazane narzędziem show_widget (czat renderuje je w izolowanej ramce).
  widgets?: WidgetSpec[];
  audit: {
    result: "PASS" | "BLOCKED";
    eventCount: number;
    closed: boolean;
    missing?: string[];
    violations?: string[];
    // Zdarzenia BLOCKED: typ, cel i kod przyczyny, bez treści odpowiedzi i danych sprawy.
    blockedEvents?: string[];
    // Task 10B: each skill resource read in this turn and who read it: the application
    // (runtime-preload) or the model itself (a native Read or a read tool).
    reads?: Array<{ resource: string; by: "APLIKACJA" | "MODEL" }>;
    // AUTO sequence: the reads of every step, not only of the last one.
    readsBySteps?: Array<{ checkpoint: string; reads: Array<{ resource: string; by: "APLIKACJA" | "MODEL" }> }>;
  };
  workflow?: {
    id: string;
    result: "PASS" | "BLOCKED";
    requiredResources: string[];
    missingResources: string[];
    // BLOCKED only by citations marked ⚠️ [NIEWERYFIKOWANE] (G8 DEGRADED): a working draft.
    markedDraftOnly?: boolean;
    // The independent reviewer's verdict in this turn (W3.7), as its tool returned it.
    peerVerdict?: "PEER-OK" | "PEER-UWAGI" | "PEER-STOP" | "UNKNOWN";
  };
  gateI?: GateIInvariantReport;
  gateIWorkflowContract?: GateIWorkflowContractReport;
  gateITurn?: GateITurnState;
  context?: ContextBudgetReport;
  courtWorkflow?: {
    // The step closed on something the user decides (a refused gate before the report): the chain stops.
    awaitsDecision?: boolean;
    caseId: string;
    revision: number;
    stage:
      CourtAnalysisStage;
    nextCheckpoint:
      CourtAnalysisCheckpoint | null;
    closedCheckpoints:
      CourtAnalysisCheckpoint[];
  };
  chronologyWorkflow?: {
    caseId: string;
    revision: number;
    stage: ChronologyStage;
    temporalGateRequired: boolean;
    nextCheckpoint:
      ChronologyCheckpoint | null;
    closedCheckpoints:
      ChronologyCheckpoint[];
  };
  contractWorkflow?: {
    caseId: string;
    revision: number;
    mode: ContractWorkflowMode;
    stage: ContractStage;
    nextCheckpoint:
      ContractCheckpoint | null;
    closedCheckpoints:
      ContractCheckpoint[];
  };
  orderedCaseWorkflow?: {
    // CHECKPOINT-W2: the questions come after the user's remarks to the theses and the model.
    awaitsDecision?: boolean;
    workflowId:
      OrderedCaseWorkflowId;
    caseId: string;
    revision: number;
    status:
      | "ACTIVE"
      | "COMPLETE";
    nextCheckpoint:
      string | null;
    closedCheckpoints:
      string[];
    // Closed without their work: a condition not met, or an optional step the user did not order.
    notApplicable?: string[];
  };
  // The answer ends a checkpoint with a question to the user (workflow-wait.ts).
  waitingForUser?: boolean;
  // Pages of the case's documents read this turn; PARTIAL = the analysis of it is unfinished.
  documentCoverage?: DocumentCoverage[];
  documentRegister?: Array<{ id: string; documentId: string; label: string; kind: string; state: "READ" | "NO_FACTS" | "GAP" | "UNREAD"; parts: number; facts: number; reasons?: string[] }>;
  // The turn analysed the documents: a PARTIAL one is open work the chat asks to finish.
  documentAnalysis?: boolean;
  // What the application's correcting rounds changed: findings and the removed sentences.
  corrections?: AnswerCorrection[];
  // The answer was kept as the case's timeline (case memory; http/app.ts).
  chronologySaved?: { updatedAt: string };
  // An interjection between the workflow's steps that this step took (workflow-interjection.ts).
  workflowInterjection?: { kind: "INFORMACJA" | "POLECENIE" | "PYTANIE" | "KOREKTA"; checkpoint: string | null };
  workflowRevision?: { workflow: string; checkpoint: string; label: string; basis: "NAMED" | "FACTS" | "LAST"; reopened: string[] };
  // A workflow checkpoint left open: a step was refused during the turn (http/app.ts).
  checkpointHeld?: { reason: "BLOCKED_STEP"; steps: string[] };
  // What the server did instead of stopping the message on a case workflow's order (http/app.ts,
  // workflow-lane.ts): the notices (also at the head of the answer) and, when the turn went the
  // general way, the workflow it did not advance and the reset it offers.
  workflowNotices?: string[];
  workflowLane?: WorkflowLane;
  // The model returned no text: the answer is only the notice to send again (http/app.ts).
  emptyAnswer?: true;
  // A structured (AST) answer shown as a draft over soft warnings (before: BLOCKED): the generator
  // names them at the head of the file (legal-document-ast-generator.ts).
  draftWarnings?: string[];
  // The letter skill hands the matter to the other one (skill-switch.ts); the chat offers the switch.
  skillSwitch?: SkillSwitchOffer;
  processAuto?: {
    maxSteps: number;
    stopped:
      | "FINAL"
      | "LIMIT_REACHED"
      | "NODE_BLOCKED"
      | "WAITING_FOR_USER"
      | "STAGE_STOP";
    limitReached: boolean;
    steps: Array<{
      stage: Exclude<
        ProcessPleadingStage,
        "CG_ACCEPTANCE" | "FINAL"
      >;
      checkpoint:
        ProcessPleadingCheckpoint;
      revisionAfter: number;
      status:
        "DRAFT_PRESENTABLE" | "BLOCKED";
      answer?: string;
    }>;
  };
  processWorkflow?: {
    caseId: string;
    mode: ProcessPleadingMode;
    revision: number;
    stage: ProcessPleadingStage;
    documentStatus: "DRAFT" | "FINAL";
    pendingCheckpoint: ProcessPleadingCheckpoint | null;
    checkpoints: Record<
      ProcessPleadingCheckpoint,
      ProcessPleadingCheckpointStatus
    >;
    // CP-PD: whether the user approves the batch plan (from 30 files) or it is only reported.
    awaitsDecision?: boolean;
    // A new version of the pleading text written by this turn (the UI makes its file).
    draftWritten?: { version: number; checkpoint: ProcessPleadingCheckpoint };
  };
  [SESSION_EXECUTION_INTERNAL]?: SessionExecutionInternalState;
};

/**
 * Prefixes D01, D02... of own-key documents, in the order they reach the
 * model (context first, then case files read by tools). Shared-key documents
 * get none: their tokens are the chat's. Restoring an alias reads the
 * document id at position n-1 of documentIds().
 */
// Act modules of the case's second domains loaded with the prompt (one each, at most this).
const SECONDARY_DOMAIN_MODULES_BUDGET_CHARS = 25_000;
// The act modules the routing suggests for the case's own domain (a strong signal: the court's
// division, the case's kind): read for the model, not left to it (real7: KP modules hinted, never read).
const PRIMARY_DOMAIN_MODULES_BUDGET_CHARS = 40_000;
// The skills whose answers get the model's correcting rounds (user 2026-11-21).
// Steps of the pleading pipeline that write or finally check the letter itself: the only ones whose
// answer gets the correcting rounds (frame, draft and red team, parties, quality, final audit, review).
export const PIPELINE_LETTER_STEPS: ReadonlySet<string> = new Set(["CP-W1", "CP-PRE-W2", "CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"]);
const COMPLEX_ROUND_SKILLS = new Set(["pisma-procesowe-v3", "analizator-umow-v1", "analiza-sadowa-v6"]);

// A correcting round on a Claude account keeps the main call's tools defined (cache), not callable.
const CORRECTING_ROUND_NO_TOOLS =
  "Narzędzia są niedostępne w tej rundzie poprawczej: popraw odpowiedź na podstawie materiału, który już masz, i oznacz to, czego nie da się potwierdzić.";

export class DocumentAliasRegistry {
  private readonly prefixes = new Map<string, string>();

  prefixFor(documentId: string): string {
    const existing = this.prefixes.get(documentId);
    if (existing) return existing;
    const prefix = "D" + String(this.prefixes.size + 1).padStart(2, "0");
    this.prefixes.set(documentId, prefix);
    return prefix;
  }

  documentIds(): string[] {
    return [...this.prefixes.keys()];
  }
}

export function namespaceChunkTokens(text: string, prefix: string): string {
  return text.replace(
    /\[PII:([A-Z_]+):(\d{4})\]/g,
    (_token, kind, sequence) => `[LMPII:${prefix}:${kind}:${sequence}]`
  );
}

// A question about an agreement's points, for which the kept graph of its provisions is worth its size.
const CONTRACT_POINT_QUESTION = /(?<![\p{L}])(?:umow\p{L}*|klauzul\p{L}*|postanowie\p{L}*|aneks\p{L}*)(?![\p{L}])|§\s*\d/iu;

/** Every chunk of the document in full: a graph read from a part must not replace the whole one's. */
function wholeDocument(attachment: SessionDocumentAttachment): boolean {
  if (attachment.chunks.some((chunk) => chunk.representation === "EXTRACTIVE_DIGEST")) return false;
  const indices = attachment.chunks.map((chunk) => chunk.index).sort((a, b) => a - b);
  if (indices.some((index, at) => at > 0 && index > indices[at - 1]! + 1)) return false;
  if (!attachment.totalPages || !attachment.chunks.length) return true;
  return Math.min(...attachment.chunks.map((chunk) => chunk.pageStart)) <= 1 && Math.max(...attachment.chunks.map((chunk) => chunk.pageEnd)) >= attachment.totalPages;
}

function storedContractGraph(value: unknown): ContractGraph | null {
  const item = value as (Partial<ContractGraph> & { kind?: unknown; contractKind?: ContractGraph["kind"] }) | null | undefined;
  if (!item || (item.kind as unknown) !== "CONTRACT_GRAPH" || !Array.isArray(item.nodes) || !Array.isArray(item.edges) || !Array.isArray(item.parties) || !item.nodes.length) return null;
  return { parties: item.parties, nodes: item.nodes, edges: item.edges, year: item.year ?? null, ...(item.contractKind ? { kind: item.contractKind } : {}) };
}

export function namespaceDocumentAttachmentTokens(
  attachments: SessionDocumentAttachment[],
  registry = new DocumentAliasRegistry()
): SessionDocumentAttachment[] {
  const prefixFor = (documentId: string): string => registry.prefixFor(documentId);

  return attachments.map(
    (attachment) => {
      if (attachment.sharedKey) {
        return { ...attachment, chunks: attachment.chunks.map((chunk) => ({ ...chunk })) };
      }
      const prefix =
        prefixFor(
          attachment.documentId
        );
      return {
        ...attachment,
        ...(attachment.grammar
          ? {
              grammar: attachment.grammar.map((entry) => ({
                ...entry,
                token: entry.token.replace(
                  /^\[PII:/,
                  `[LMPII:${prefix}:`
                ),
                ...(entry.owner ? { owner: entry.owner.replace(/^\[PII:/, `[LMPII:${prefix}:`) } : {})
              }))
            }
          : {}),
        chunks:
          attachment.chunks.map(
            (chunk) => ({
              ...chunk,
              text: namespaceChunkTokens(chunk.text, prefix)
            })
          )
      };
    }
  );
}

/**
 * Stored page headers ("[STRONA 3 · CZĘŚĆ 1/2 · OCR]") as an explicit page
 * boundary with the page count, so a model knows how long the document is
 * and where each page starts.
 */
export function markPages(text: string, totalPages?: number): string {
  return text.replace(
    /^\[STRONA (\d+)(?: · CZĘŚĆ (\d+)\/(\d+))? · ([A-Z]+)\]$/gm,
    (_header, page: string, part?: string, parts?: string, source?: string) =>
      `=== STRONA ${page}${totalPages ? `/${totalPages}` : ""}` +
      (part && part !== "1" ? ` (ciąg dalszy, część ${part}/${parts})` : part ? ` (część ${part}/${parts})` : "") +
      (source === "OCR" ? " · tekst z OCR" : source === "BLANK" ? " · pusta" : "") +
      " ==="
  );
}

export type SelectedEvidenceImage = EvidenceImage & { documentId: string };

// At most this many images per message, and this much image data.
export const MAX_EVIDENCE_IMAGES = 20;
const MAX_EVIDENCE_BASE64 = 20 * 1024 * 1024;

/** Images of the pages whose chunks made it into the context, in order. */
export function selectEvidenceImages(
  requested: SessionDocumentAttachment[],
  inContext: SessionDocumentAttachment[]
): SelectedEvidenceImage[] {
  const selected: SelectedEvidenceImage[] = [];
  let size = 0;
  for (const attachment of inContext) {
    const source = requested.find((item) => item.documentId === attachment.documentId && item.images?.length);
    if (!source?.images) continue;
    for (const image of source.images) {
      const covered = attachment.chunks.some((chunk) => chunk.pageStart <= image.page && image.page <= chunk.pageEnd);
      if (!covered || selected.length >= MAX_EVIDENCE_IMAGES || size + image.data.length > MAX_EVIDENCE_BASE64) continue;
      size += image.data.length;
      selected.push({ ...image, documentId: attachment.documentId });
    }
  }
  return selected;
}

export const EVIDENCE_IMAGE_NOTE = [
  "# OBRAZY JAKO DOWÓD",
  "Do kontekstu dołączono obrazy (zdjęcia, strony) w kolejności podanej przy znacznikach [OBRAZ n].",
  "Czarne prostokąty zasłaniają dane osobowe i nieczytelne napisy: nie zgaduj, co pod nimi jest.",
  "Opisuj to, co widać (stan rzeczy, uszkodzenia, miejsce, układ, podpisy i pieczęcie jako fakt ich obecności); oddziel obserwację od wniosku i nie przypisuj osób na podstawie wyglądu.",
  "Nazwy i dane z dokumentu bierz z tekstu z symbolami [PII:...], nie z obrazu."
].join("\n");

// The firm's own copies of judgments and interpretations: a lead, never a verified source.
export const FIRM_CASE_LAW_NOTE = [
  "ORZECZENIA I INTERPRETACJE · KOPIA KANCELARII (HARD GATE):",
  "To kopie z bazy kancelarii, nie źródło urzędowe. Orzeczenie albo interpretację z tej kopii powołaj dopiero po sprawdzeniu w oficjalnym źródle (SN, SAOS, CBOSA, EUREKA) narzędziem weryfikacji; bez tego oznacz je jako niezweryfikowane.",
  "Orzeczenia NSA/WSA z CBOSA pozostają snapshotem bez awansu; brak trafień w źródle = OUT_OF_SCOPE, nie brak orzeczenia.",
  "Sygnaturę, sąd i datę bierz z tekstu kopii, nie z pamięci."
].join("\n");

// The firm's rules: how the firm works, below the rules of legal sources.
export const FIRM_RULES_NOTE = [
  "ZASADY KANCELARII:",
  "Stosuj metodykę, regulaminy i rozwiązania kancelarii z tych dokumentów (forma pism, kolejność, styl, wymagania kancelarii).",
  "Nie uchylają one zasad źródeł prawa ani bramek aplikacji: przepisy tylko z ELI, nigdy z pamięci; orzeczenia tylko po weryfikacji. Przy sprzeczności pierwszeństwo mają te zasady źródeł."
].join("\n");

function buildDocumentContext(
  attachments: SessionDocumentAttachment[],
  images: SelectedEvidenceImage[] = []
): string {
  const sections = attachments.map((attachment) => {
    const chunks = attachment.chunks.map((chunk) => {
      const sourceLabel =
        attachment.sourceScope === "FIRM_TEMPLATE"
          ? "WZÓR KANCELARII"
          : attachment.sourceScope === "FIRM_KNOWLEDGE" && attachment.firmPurpose === "CASE_LAW"
            ? "ORZECZENIE/INTERPRETACJA · KOPIA KANCELARII"
            : attachment.sourceScope === "FIRM_KNOWLEDGE" && attachment.firmPurpose === "RULES"
              ? "ZASADY KANCELARII"
              : attachment.sourceScope === "FIRM_KNOWLEDGE"
                ? "KNOW-HOW KANCELARII"
            : attachment.sourceScope === "CASE_KNOWLEDGE"
              ? "CASE KNOWLEDGE"
              : "DOCUMENT";
      const representation =
        chunk.representation ===
          "EXTRACTIVE_DIGEST"
          ? " · EXTRACTIVE DIGEST · BACKLINK=ORIGINAL_CHUNK"
          : "";
      return [
        `[${sourceLabel} ${attachment.documentId} · CHUNK ${chunk.index} · PAGES ${chunk.pageStart}-${chunk.pageEnd}${representation}]`,
        markPages(chunk.text, attachment.totalPages)
      ].join("\n");
    });
    return [
      ...(attachment.title
        ? [`[${attachment.documentId} · PLIK: ${attachment.title}]`]
        : []),
      ...(attachment.totalPages
        ? [
            `[${attachment.documentId} · STRON: ${attachment.totalPages} · każda strona zaczyna się znacznikiem "=== STRONA n/${attachment.totalPages} ==="]`
          ]
        : []),
      ...chunks
    ].join("\n\n");
  });

  const firm = attachments.some(
    (attachment) => attachment.sourceScope === "FIRM_TEMPLATE" || attachment.sourceScope === "FIRM_KNOWLEDGE"
  );
  const imageIndex = images.length
    ? [
        EVIDENCE_IMAGE_NOTE,
        ...images.map(
          (image, index) =>
            `[OBRAZ ${index + 1}: ${image.documentId} · STRONA ${image.page} · zamaskowane obszary: ${image.masked}]`
        )
      ].join("\n")
    : null;
  const caseLaw = attachments.some((attachment) => attachment.firmPurpose === "CASE_LAW");
  const rules = attachments.some((attachment) => attachment.firmPurpose === "RULES");
  return [
    ...(firm ? [FIRM_MATERIAL_NOTE] : []),
    ...(caseLaw ? [FIRM_CASE_LAW_NOTE] : []),
    ...(rules ? [FIRM_RULES_NOTE] : []),
    ...sections,
    ...(imageIndex ? [imageIndex] : [])
  ].join("\n\n---\n\n");
}

export const buildDocumentContextForTest = buildDocumentContext;

export const FIRM_MATERIAL_NOTE = [
  "# MATERIAŁY KANCELARII",
  "Bloki oznaczone WZÓR KANCELARII i KNOW-HOW KANCELARII pochodzą z biblioteki kancelarii, nie z akt sprawy.",
  "- Wzór: przejmij jego układ, kolejność części, styl i stałe formuły; treść merytoryczną bierz z dokumentów sprawy i wiadomości użytkownika.",
  "- Nie przenoś do pisma danych przykładowych z wzoru (stron, sygnatur, kwot, dat, adresów); w miejsca bez danych wstaw neutralne pole w nawiasie kwadratowym, np. [Kwota], [Termin].",
  "- Materiały kancelarii nie są dowodami ani faktami w sprawie; nie cytuj ich jako źródła faktów.",
  "- Papier firmowy wzoru (nagłówek, logo, stopka, marginesy) aplikacja wstawia do pliku .docx sama; nie powtarzaj go w treści pisma."
].join("\n");

function transferExecutionEvents(
  events: ExecutionEvent[],
  audit: AuditTrail
): void {
  for (const event of events) {
    if (
      event.type === "skill_read" ||
      event.type === "resource_read" ||
      event.type === "route" ||
      event.type === "provider_start" ||
      event.type === "provider_end" ||
      event.type === "gate"
    ) {
      audit.record(
        event.type,
        event.target,
        event.status === "BLOCKED" ? "BLOCKED" : "OK",
        event.detail ? { detail: event.detail } : undefined
      );
    }
  }
}

function positiveEnvInt(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const DRAFT_PII_TOKEN =
  /\[PII:([A-Z_]+):(\d{4})(?:\\?\|([A-Z]{2,4}))?\]/g;
const DRAFT_DOCUMENT_TOKEN =
  /\[LMPII:D(\d{2}):([A-Z_]+):(\d{4})(?:\\?\|([A-Z]{2,4}))?\]/g;
// An incomplete token at the end of the stream is held back until complete.
const DRAFT_PARTIAL_TOKEN_TAIL =
  /\[(?:P(?:I(?:I(?::[A-Z_]*(?::\d{0,4}(?:\\?\|?[A-Z]{0,4})?)?)?)?)?)?$|\[L(?:M(?:P(?:I(?:I(?::[A-Z0-9_:|\\]{0,30})?)?)?)?)?$/;

export function createDraftCallbacks(
  vault: PseudonymizationVault,
  onDraft: (text: string) => void,
  // Document alias D01..: the token in that document's own vault, or null.
  restoreDocument?: (documentNumber: number, sourceToken: string) => string | null
): StreamCallbacks {
  let raw = "";
  const publish = () => {
    const visible =
      raw.replace(
        DRAFT_PARTIAL_TOKEN_TAIL,
        ""
      );
    onDraft(
      nominativeAddressBlocks(visible).replace(
        DRAFT_PII_TOKEN,
        (token, kind: string, sequence: string, requestedCase?: string) => {
          const base = `[PII:${kind}:${sequence}]`;
          if (process.env.LEX_DEBUG_DRAFT === "1" && !vault.hasToken(base)) process.stderr.write(`DRAFT_TOKEN_UNRESTORED:${token}:vault=${vault.snapshot().tokens.length}\n`);
          return vault.hasToken(base)
            ? vault.restore(base, requestedCase ?? null).text
            : token;
        }
      ).replace(
        DRAFT_DOCUMENT_TOKEN,
        (token, documentNumber: string, kind: string, sequence: string, requestedCase?: string) =>
          restoreDocument?.(
            Number(documentNumber),
            requestedCase ? `[PII:${kind}:${sequence}|${requestedCase}]` : `[PII:${kind}:${sequence}]`
          ) ?? token
      )
    );
  };
  return {
    onContentDelta: (text: string) => {
      raw += text;
      publish();
    },
    // A tool round starts a new model turn; the previous partial text was
    // only a preamble to the tool call.
    onToolCallStart: () => {
      raw = "";
      publish();
    },
    onRestart: () => {
      raw = "";
      publish();
    }
  };
}

// Per message of the thread (threadSegments): an earlier message is not recognized again in the
// next turn (live 2026-11-15: 121–133 s of recognition, the whole history every turn).
const RECOGNITION_CACHE_MS = 60 * 60_000;
const RECOGNITION_CACHE_ENTRIES = 400;

/** The thread's messages ("Użytkownik: …", "Asystent: …") with their offsets; one segment without them. */
export function threadSegments(text: string): Array<{ offset: number; text: string }> {
  const starts = [0];
  const boundary = /\n\n(?=Użytkownik: |Asystent: )/gu;
  for (let match = boundary.exec(text); match; match = boundary.exec(text)) starts.push(match.index);
  return starts.map((start, index) => ({ offset: start, text: text.slice(start, starts[index + 1] ?? text.length) })).filter((part) => part.text.length > 0);
}

export type ThreadSummaryRequest = {
  provider: ProviderId;
  model: string;
  privacySeed?: PseudonymizationVaultSnapshot;
  clearText?: boolean;
  // Summary so far (also one corrected by the user); updated, not replaced.
  previousSummary?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  threadEvidence?: ThreadEvidence;
};

export type ThreadTitleRequest = { provider: ProviderId; model: string; question: string; clearText?: boolean };

export const THREAD_SUMMARY_PROMPT = [
  "Jesteś asystentem Lex Machina. Tworzysz streszczenie wcześniejszej części rozmowy w sprawie, które zastąpi te wiadomości w kontekście kolejnych odpowiedzi.",
  "Układ (nagłówki dokładnie takie): ## Fakty, ## Stanowiska stron, ## Ustalenia prawne, ## Dokumenty i dowody, ## Otwarte kwestie.",
  "- Tylko to, co jest w rozmowie; nic nie dopisuj, nie oceniaj na nowo i nie rozstrzygaj.",
  "- Ustalenia prawne: przepis z oznaczeniem aktu tak, jak w rozmowie. Nie przepisuj znaczników weryfikacji i nie podawaj brzmienia przepisów; status nada aplikacja z rejestru weryfikacji.",
  "- Symbole [PII:...] przepisuj dokładnie; nie zgaduj, kto się pod nimi kryje.",
  "- Jeśli jest dotychczasowe streszczenie, zaktualizuj je o nowe wiadomości i zachowaj jego poprawki (mogła je wprowadzić osoba prowadząca sprawę).",
  "- Najwyżej ok. 6000 znaków; zwięźle, w punktach."
].join("\n");

export interface SessionExecutor {
  resolveAutoRouting?(
    request: SessionExecutionRequest,
    routingTarget?: { provider: ProviderId; model: string }
  ): Promise<ModelAutoRoutingResult>;
  execute(request: SessionExecutionRequest): Promise<SessionExecutionResponse>;
  // Structured summary of older thread messages (pseudonymized for the model).
  summarizeThread?(request: ThreadSummaryRequest): Promise<string>;
  // A short title of the case from its first question (pseudonymized for the model).
  titleThread?(request: ThreadTitleRequest): Promise<string | null>;
  // The router's executive skill for a message without delivered material (AUTO).
  executiveSkillFor?(message: string): string | null;
  // The skills the task needs with the delivered files (entry and next stage of the matrix).
  executiveSkillsWithMaterials?(message: string, attachments: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; images?: readonly unknown[]; sourceScope?: string }>): string[];
  /**
   * The route of the turn that replaces the patterns': the local model's when Settings choose Bielik, else null.
   */
  modelRouteFor?(message: string, attachments: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; sourceScope?: string; fileName?: string }>): Promise<MaterialsRoute | null>;
  /** Lays a Word file out in the firm's template with the account's model (docx-template-layout.ts). */
  docxLayoutComposer?(provider: ProviderId, model: string): DocxLayoutComposer;
  pleadingRedactionFor?(message: string, attachments?: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; images?: readonly unknown[]; sourceScope?: string }>): boolean;
}

/**
 * Wiadomość w postaci NFC przed pseudonimizacją: tekst wklejony z macOS bywa
 * rozłożony (NFD) i wtedy znane nazwiska oraz granice słów nie trafiają.
 */
export function nfcRequest(request: SessionExecutionRequest): SessionExecutionRequest {
  const query = request.query.normalize("NFC");
  const auxiliaryText = request.auxiliaryText?.normalize("NFC");
  if (query === request.query && auxiliaryText === request.auxiliaryText) return request;
  return { ...request, query, ...(auxiliaryText !== undefined ? { auxiliaryText } : {}) };
}

export class SafeSessionExecutor implements SessionExecutor {
  // The marks of an agreement's points with their sources (user 2026-12-20): the wording of the
  // Civil Code unit each points to, from the local ELI copy, and the clauses of the UOKiK register
  // of the local base that share the point's words. Nothing is fetched: what the copies lack stays empty.
  /**
   * A text of the case's chat under the case key: placeholders of names first met in the chat are
   * replaced by their tokens in the case key, which keeps them (extendSharedKey). Null when a name
   * cannot join it (no right to restore names in the case): a chat token would mean someone else later.
   */
  private async inCaseKey(request: SessionExecutionRequest, chat: PseudonymizationVault, text: string): Promise<{ text: string; known: (token: string) => boolean } | null> {
    const seed = new PseudonymizationVault(request.privacySeed);
    const base = (token: string) => `${token}]`;
    const found = [...new Set([...text.matchAll(/\[PII:[A-Z_]+:\d{4}/gu)].map((match) => base(match[0])))];
    const unknown = found.filter((token) => !seed.hasToken(token));
    if (!unknown.length) return { text, known: (token) => seed.hasToken(token) };
    if (!request.caseKeyExtend || unknown.some((token) => !chat.hasToken(token))) return null;
    const kinds = new Map(chat.tokenSurfaceList().map((item) => [item.token, item.kind]));
    const entries = unknown.map((token) => {
      const entity = chat.entity(token);
      return { token, kind: kinds.get(token)!, value: chat.resolveToken(token), ...(entity ? { entity } : {}) };
    });
    let mapping: Map<string, string>;
    try {
      mapping = await request.caseKeyExtend(entries);
    } catch (error) {
      console.error("CASE_KEY_EXTEND_FAILED", error instanceof Error ? error.message : String(error));
      return null;
    }
    if (unknown.some((token) => !mapping.has(token))) return null;
    const joined = new Set(mapping.values());
    return {
      text: text.replace(/\[PII:[A-Z_]+:\d{4}/gu, (token) => mapping.get(base(token))?.slice(0, -1) ?? token),
      known: (token) => seed.hasToken(token) || joined.has(token)
    };
  }

  /** Kept with the case: the case file shows the dependency matrix of the agreement's points (user 2026-12-20). */
  private async keepContractGraph(store: SessionExecutionRequest["caseMatrixStore"], documentId: string, label: string, graph: NonNullable<ReturnType<typeof contractGraph>>): Promise<void> {
    if (!store) return;
    const key = `contract:${documentId}`;
    const value = { kind: "CONTRACT_GRAPH", documentId, label, parties: graph.parties, nodes: graph.nodes, edges: graph.edges, year: graph.year ?? null, ...this.contractFlagSources(graph) };
    try {
      const kept = await store.read(key);
      if (JSON.stringify(kept) !== JSON.stringify(value)) await store.write(key, value);
    } catch (error) {
      console.error("CONTRACT_GRAPH_SAVE_FAILED", error instanceof Error ? error.message : String(error));
    }
  }

  private contractFlagSources(graph: NonNullable<ReturnType<typeof contractGraph>>) {
    const kind = graph.kind!;
    const acts: Record<FlagBasis["act"], string> = { KC: "KC", KP: "KP", UOPL: "ustawa o ochronie praw lokatorów", UMW: "ustawa o minimalnym wynagrodzeniu za pracę", UPK: "ustawa o prawach konsumenta" };
    const records = new Map<string, ReturnType<CoreLawIndex["currentRecord"]>>();
    const record = (act: FlagBasis["act"]) => {
      if (!records.has(act)) {
        const ref = this.coreLawIndex?.resolve(acts[act]) ?? null;
        records.set(act, ref ? this.coreLawIndex!.currentRecord(ref.eli) : null);
      }
      return records.get(act) ?? null;
    };
    const withWording = (item: FlagBasis) => {
      const copy = record(item.act);
      const body = copy?.articles[item.article];
      return {
        ...item,
        wording: body ? articleUnit(body, item.unit) : null,
        source: copy ? `${copy.eli}${copy.fetchedAt ? `, kopia ELI z ${copy.fetchedAt.slice(0, 10)}` : ""}` : null
      };
    };
    let database: ReturnType<typeof sharedCaseLawDatabase> = null;
    try {
      database = sharedCaseLawDatabase();
    } catch {
      database = null;
    }
    // The minimum wage and hourly rate of the agreement's year: the Council of Ministers' regulation in the
    // local ELI copy, found by its title; never an amount from memory.
    const pay = (year: number | null): MinimumPay | null => {
      if (!year || !this.coreLawIndex) return null;
      for (const summary of this.coreLawIndex.summaries()) {
        const title = MINIMUM_PAY_TITLE.exec(summary.title ?? "");
        if (!title || Number(title[1]) !== year) continue;
        const copy = this.coreLawIndex.currentRecord(summary.eli);
        if (!copy) continue;
        const amounts = minimumPayFrom(Object.values(copy.articles).join("\n"));
        if (amounts.wage || amounts.hourly) return { year, ...amounts, source: `rozporządzenie ${copy.eli}${copy.fetchedAt ? `, kopia ELI z ${copy.fetchedAt.slice(0, 10)}` : ""}` };
      }
      return null;
    };
    const yearPay = pay(graph.year ?? null);
    const settled = contractFlags(graph, kind)
      .map((flag) => settleStatutoryCheck({ ...flag, instead: flag.instead ?? "" }, yearPay))
      .filter((flag): flag is NonNullable<typeof flag> => flag !== null)
      .map(({ check: _check, ...flag }) => (flag.instead ? flag : { ...flag, instead: undefined }));
    const flags = settled.map((flag) => {
      let register: Array<{ signature: string | null; date: string | null; text: string; url: string | null }> = [];
      // The register of unfair clauses concerns agreements with consumers.
      if (database && flag.phrase && flag.level === "MOZLIWA_NIEDOZWOLONA") {
        try {
          const cards = database.search(flag.phrase, 3, { sources: ["UOKIK"] });
          const texts = database.texts(cards.map((card) => card.id));
          register = cards.map((card) => ({
            signature: card.signatures[0] ?? null,
            date: card.date,
            text: (texts.get(card.id) ?? card.summary ?? "").replace(/\s+/gu, " ").slice(0, 400),
            url: card.url
          }));
        } catch (error) {
          console.error("CONTRACT_FLAG_UOKIK_FAILED", error instanceof Error ? error.message : String(error));
        }
      }
      return { ...flag, basis: (flag.basis ?? []).map(withWording), register };
    });
    return {
      contractKind: {
        ...kind,
        subjectLabel: SUBJECT_LABELS[kind.subject],
        module: SUBJECT_MODULES[kind.subject],
        typeLabel: CONTRACT_TYPE_LABELS[kind.type],
        regime: contractRegime(kind),
        provisions: subjectProvisions(kind).map(withWording),
        statutory: statutoryCatalogue(kind).map((rule) => ({ topic: rule.topic, rule: rule.rule, instead: rule.instead, basis: rule.basis.map(withWording) }))
      },
      flags
    };
  }


  private readonly engine: LexExecutionEngine;
  // The fact matrices of a case's documents, kept for the next steps of the same pleading
  // (2026-11-20: each AUTO step rebuilt them, 75 s and more per step). Key: the model and the
  // documents' text; matrices with facts are kept, for six hours.
  private readonly matrixCache = new Map<string, { at: number; value: unknown }>();
  private async cachedMatrix<T extends { failures: unknown[]; facts: unknown[] }>(
    key: string,
    compute: () => Promise<T>,
    // The case's own record (encrypted case memory, task 12.3): kept past a restart and six hours.
    caseStore?: CaseMatrixStore,
    onCaseHit?: () => void
  ): Promise<T> {
    const now = Date.now();
    for (const [stored, entry] of this.matrixCache) if (now - entry.at > 6 * 3_600_000) this.matrixCache.delete(stored);
    const hit = this.matrixCache.get(key);
    if (hit) return hit.value as T;
    if (caseStore) {
      try {
        const stored = (await caseStore.read(key)) as T | null;
        if (stored && Array.isArray(stored.facts) && stored.facts.length) {
          this.matrixCache.set(key, { at: now, value: stored });
          onCaseHit?.();
          return stored;
        }
      } catch {
        // The case record cannot be read: the matrix is built as before.
      }
    }
    const value = await compute();
    // A matrix with facts is kept even when a part failed (its register shows the gap); rebuilding it
    // at the next step cost 150 s and more (live run 2026-11-20).
    if (value.facts.length) {
      this.matrixCache.set(key, { at: now, value });
      while (this.matrixCache.size > 50) this.matrixCache.delete(this.matrixCache.keys().next().value!);
      if (caseStore) await caseStore.write(key, value).catch(() => undefined);
    }
    return value;
  }
  private readonly autoRouter:
    ModelAutoRouter;

  constructor(
    private readonly registry: LexSkillRegistry,
    private readonly providers: ProviderGateway,
    private readonly finalizer = new AuditedFinalizer(),
    private readonly verificationToolFactory?: LegalVerificationToolFactory,
    private readonly chatNamedEntityRecognizer?: NamedEntityRecognizer,
    private readonly legalFederationTools?: LegalFederationToolRuntime,
    private readonly coreLawIndex?: CoreLawIndex,
    private readonly personMorphology?: PersonMorphology,
    // Current consolidated text of an act in Sejm ELI (evidence memory reuse).
    private readonly actFreshness?: (act: LegalActDescriptor) => Promise<TemporalFreshnessResult>
  ) {
    this.engine = new LexExecutionEngine(
      registry,
      providers
    );
    this.autoRouter =
      new ModelAutoRouter(
        registry,
        providers
      );
  }

  private mandatoryModelCache: { root: string; model: MandatoryPathModel } | null = null;

  // Corpus files of the mandatory path, by canonical path (router-relative or skill-qualified).
  private readCorpus(resource: string): string | null {
    const relative = resource.startsWith(`${ROUTER_SKILL}/`) ? resource.slice(ROUTER_SKILL.length + 1) : resource;
    const resolved = this.registry.resolveResource(ROUTER_SKILL, relative);
    if (!resolved) return null;
    try {
      return fs.readFileSync(resolved, "utf8");
    } catch {
      return null;
    }
  }

  /**
   * The executive skill the router gives a message on its own (KROK 2 table,
   * ACTIVATION-MATRIX, simple-letter catalogue), as this executor decides it in
   * AUTO for a turn without delivered material. Null: no executive skill.
   */
  executiveSkillFor(message: string): string | null {
    const query = /[ąćęłńóśźż]/iu.test(message) ? message : restoreAccents(message, this.accentMap());
    return (
      decideTask(this.taskRoutes(), this.activationMatrix(), query, [], this.redactionTest(), {
        skill: "pisma-proste-v2",
        entries: schemaCatalog(this.registry, "pisma-proste-v2")
      })?.primary ?? null
    );
  }

  /**
   * The router's task with the delivered files (ACTIVATION-MATRIX: "dostarcza akta / pismo
   * przeciwnika", "pismo procesowe + dostarczone akta"): the entry skill and its next stage.
   * Empty when the table names no task.
   */
  /** Stage the request names after a stateful workflow's own skill (router `then`). */
  statefulNextStage(question: string, materials: readonly DeliveredMaterial[], workflowSkill: string): string | null {
    const routed = decideTask(this.taskRoutes(), this.activationMatrix(), question, [...materials], this.redactionTest(), {
      skill: "pisma-proste-v2",
      entries: schemaCatalog(this.registry, "pisma-proste-v2")
    });
    return routed?.primary === workflowSkill ? routed.then ?? null : null;
  }

  async modelRouteFor(
    message: string,
    attachments: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; sourceScope?: string; fileName?: string }>
  ): Promise<MaterialsRoute | null> {
    if (readRoutingSettings().mode !== "BIELIK") return null;
    const materials = attachments
      .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
      .map((attachment) => ({ ...(attachment.fileName ? { name: attachment.fileName } : {}), text: attachment.chunks.map((chunk) => chunk.text).join("\n").slice(0, 2_000) }));
    const result = await modelRoute(this.providers, message, materials);
    return result.route ? { ...result.route, by: "BIELIK" } : null;
  }

  executiveSkillsWithMaterials(
    message: string,
    attachments: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; images?: readonly unknown[]; sourceScope?: string }>
  ): string[] {
    const query = /[ąćęłńóśźż]/iu.test(message) ? message : restoreAccents(message, this.accentMap());
    const materials = attachments
      .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
      .map((attachment) => classifyDocument({ text: attachment.chunks.map((chunk) => chunk.text).join("\n"), images: attachment.images?.length ?? 0 }));
    const decision = decideTask(this.taskRoutes(), this.activationMatrix(), query, materials, this.redactionTest(), {
      skill: "pisma-proste-v2",
      entries: schemaCatalog(this.registry, "pisma-proste-v2")
    });
    return decision ? [...new Set([decision.primary, ...(decision.then ? [decision.then] : []), ...(decision.auxiliary ?? [])])] : [];
  }

  /**
   * pisma-procesowe-v3 KROK 0 Test A: the message delivers a finished pleading and asks for
   * its form (shorter, firmer, smoother), handled by MOD-REDAKCJA without W1–W3.
   */
  docxLayoutComposer(provider: ProviderId, model: string): DocxLayoutComposer {
    return modelDocxLayout(this.providers, { provider, model });
  }

  pleadingRedactionFor(
    message: string,
    // Files delivered with the message: an attached pleading ("popraw ten pozew" + file)
    // is Test A as well; before, only text pasted into the chat was.
    attachments: ReadonlyArray<{ chunks: ReadonlyArray<{ text: string }>; images?: readonly unknown[]; sourceScope?: string }> = []
  ): boolean {
    const query = /[ąćęłńóśźż]/iu.test(message) ? message : restoreAccents(message, this.accentMap());
    const materials = attachments
      .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
      .map((attachment) => classifyDocument({ text: attachment.chunks.map((chunk) => chunk.text).join("\n"), images: attachment.images?.length ?? 0 }));
    const decision = decideTask(this.taskRoutes(), this.activationMatrix(), query, materials, this.redactionTest(), {
      skill: "pisma-proste-v2",
      entries: schemaCatalog(this.registry, "pisma-proste-v2")
    });
    return decision?.primary === "pisma-procesowe-v3" && (decision.modules ?? []).some((module) => /MOD-REDAKCJA/u.test(module));
  }

  private taskRoutesCache: { root: string; routes: TaskRoute[] } | null = null;

  // The router's KROK 2 table, re-read after a skill update.
  private taskRoutes(): TaskRoute[] {
    if (this.taskRoutesCache?.root === this.registry.root) return this.taskRoutesCache.routes;
    const routes = parseRoutingTable(this.readCorpus(`${ROUTER_SKILL}/SKILL.md`) ?? "");
    this.taskRoutesCache = { root: this.registry.root, routes };
    return routes;
  }

  private accentCache: { root: string; map: AccentMap } | null = null;

  // Polish spelling of the executive skills' words, for a message typed without it.
  private accentMap(): AccentMap {
    if (this.accentCache?.root === this.registry.root) return this.accentCache.map;
    this.accentCache = { root: this.registry.root, map: buildAccentMap(executiveSkillTexts(this.registry)) };
    return this.accentCache.map;
  }

  private flashRoutesCache: { root: string; rows: FlashRoute[] } | null = null;

  // prawo-polskie-v2 "Routing błyskawiczny", re-read after a skill update.
  private flashRoutes(): FlashRoute[] {
    const facade = activeJurisdictionPack();
    if (!facade) return [];
    if (this.flashRoutesCache?.root === `${this.registry.root}:${facade}`) return this.flashRoutesCache.rows;
    // The chosen jurisdiction's facade (Polish law: prawo-polskie-v2) holds its flash routing.
    const rows = parseFlashRouting(this.readCorpus(`${facade}/SKILL.md`) ?? "");
    this.flashRoutesCache = { root: `${this.registry.root}:${facade}`, rows };
    return rows;
  }

  private combinationsCache: { root: string; rows: SkillCombination[] } | null = null;

  private skillCombinations(): SkillCombination[] {
    if (this.combinationsCache?.root === this.registry.root) return this.combinationsCache.rows;
    const rows = parseCombinations(this.readCorpus("shared/ACTIVATION-MATRIX.md") ?? "");
    this.combinationsCache = { root: this.registry.root, rows };
    return rows;
  }

  private redactionCache: { root: string; test: RedactionTest | null } | null = null;

  // pisma-procesowe-v3 KROK 0 Test A (editing a finished pleading), from the corpus.
  private redactionTest(): RedactionTest | null {
    if (this.redactionCache?.root === this.registry.root) return this.redactionCache.test;
    const record = this.registry.get("pisma-procesowe-v3");
    let test: RedactionTest | null = null;
    try {
      test = record ? parseRedactionTest(fs.readFileSync(record.skillFile, "utf8")) : null;
    } catch {
      test = null;
    }
    this.redactionCache = { root: this.registry.root, test };
    return test;
  }

  private activationMatrixCache: { root: string; rules: MatrixRule[] } | null = null;

  // shared/ACTIVATION-MATRIX.md, re-read after a skill update.
  private activationMatrix(): MatrixRule[] {
    if (this.activationMatrixCache?.root === this.registry.root) return this.activationMatrixCache.rules;
    const rules = parseActivationMatrix(this.readCorpus("shared/ACTIVATION-MATRIX.md") ?? "");
    this.activationMatrixCache = { root: this.registry.root, rules };
    return rules;
  }

  private mandatoryModel(): MandatoryPathModel | null {
    if (this.mandatoryModelCache?.root === this.registry.root) return this.mandatoryModelCache.model;
    try {
      const model = loadMandatoryPathModel((resource) => this.readCorpus(resource));
      this.mandatoryModelCache = { root: this.registry.root, model };
      return model;
    } catch {
      return null;
    }
  }

  /**
   * Summary of older thread messages: the text goes to the model
   * pseudonymized like a chat message, without tools; provisions in the
   * summary get their status from the verification registry only (reused
   * evidence after the ELI check, otherwise NIEWERYFIKOWANE).
   */
  async summarizeThread(request: ThreadSummaryRequest): Promise<string> {
    const vault = new PseudonymizationVault(request.privacySeed);
    const pseudonymizer = request.clearText ? clearTextPseudonymizer : new LocalPolishPseudonymizer(vault, this.chatRecognizerFor(request.model), this.personMorphology, this.registryForms(request.model));
    const transcript = [
      ...(request.previousSummary ? [`[DOTYCHCZASOWE STRESZCZENIE]\n${request.previousSummary}\n[KONIEC STRESZCZENIA]`] : []),
      "[WIADOMOŚCI DO STRESZCZENIA]",
      ...request.messages.map((message) => `${message.role === "user" ? "Użytkownik" : "Asystent"}: ${message.content}`)
    ].join("\n\n");
    const protectedText = (await pseudonymizer.pseudonymize(transcript)).text;
    const ledger = new VerificationLedger();
    if (request.threadEvidence?.provisions.length && this.actFreshness && !offlineTurn(request.model)) {
      for (const record of (await revalidateThreadEvidence(request.threadEvidence, this.actFreshness)).reused) ledger.add(record);
    }
    const key = placeholderKeyPrompt(placeholderGrammar(protectedText, vault));
    const response = await this.providers.stream(request.provider, {
      model: request.model,
      systemPrompt: [...(key ? [key] : []), THREAD_SUMMARY_PROMPT].join("\n\n"),
      messages: [{ role: "user", content: protectedText }],
      accountContinuity: "none",
      reasoning: "none"
    });
    let text = stripUnbackedVerificationMarkers(response.fullText.trim(), ledger).text;
    const gate = new FinalizationGate().evaluate(text, ledger);
    text = reconcileStatusMarkers(addMissingVerificationMarkers(markUnverifiedReferences(text, gate, new Set(ledger.caseReferences()), new Set(ledger.retrievedCases())), gate, verifiedLedgerMarkers(ledger)), ledger).text;
    return restoreWithReport(text, vault).text.slice(0, MAX_SUMMARY_CHARS);
  }

  /** The title of a case from its first question; the question goes out pseudonymized, without tools. */
  async titleThread(request: ThreadTitleRequest): Promise<string | null> {
    const vault = new PseudonymizationVault();
    const pseudonymizer = request.clearText ? clearTextPseudonymizer : new LocalPolishPseudonymizer(vault, this.chatRecognizerFor(request.model), this.personMorphology, this.registryForms(request.model));
    const response = await this.providers.stream(request.provider, {
      model: request.model,
      systemPrompt: CASE_TITLE_PROMPT,
      messages: [{ role: "user", content: (await pseudonymizer.pseudonymize(request.question.slice(0, CASE_TITLE_INPUT_CHARS))).text }],
      accountContinuity: "none",
      reasoning: "none"
    });
    return cleanCaseTitle(response.fullText);
  }

  // A local primary model keeps the text on this machine, so the chat does
  // not also wait for local-model PII detection before answering.
  // One register cache per executor: a NIP/KRS is looked up once, not per message.
  private registryEnrichment: RegistryEnrichment | undefined | null = null;
  // Offline turn of a local model (local-offline-mode.ts): no register lookup (KRS, VAT white
  // list) either; those go to external services.
  private registryForms(model: string): RegistryEnrichment | undefined {
    if (offlineTurn(model)) return undefined;
    if (this.registryEnrichment === null) this.registryEnrichment = registryEnrichmentFor(this.legalFederationTools);
    return this.registryEnrichment;
  }

  // Personal-data recognition of one text, kept for a short while: one turn reads the same text
  // up to three times (the routing pre-pass of a local model, the assistant's example data, the
  // anonymization itself), each a run of Stanza, the dictionaries and Morfeusz over the whole
  // conversation. Keyed by the text's hash; failures are not kept.
  private readonly recognitionCache = new Map<string, { at: number; spans: Promise<PiiSpan[]>; whole: Promise<boolean> }>();

  // "kept": the case's stored findings, used before the recognizers; parts read in full are added to it.
  private chatRecognizerFor(
    model: string,
    kept?: { parts: KeptRecognition; added: boolean }
  ): NamedEntityRecognizer | undefined {
    if (!this.chatNamedEntityRecognizer) return undefined;
    const useLocalModel = !model.startsWith("local/");
    const recognizer = privacyRecognizerFor(this.chatNamedEntityRecognizer, useLocalModel);
    const cache = this.recognitionCache;
    const source = this.chatNamedEntityRecognizer;
    return {
      recognize: (text: string) => {
        // A reading by the dictionaries alone does not stand for one the local model takes part in.
        const reading = !useLocalModel ? 0 : source instanceof LocalLlmPrivacyNamedEntityRecognizer && source.modelReady() ? 2 : 1;
        // The skill selection line the application writes (and rewrites after routing) holds
        // no personal data: the text under it is recognized, the same before and after routing.
        const header = text.startsWith(SKILL_SELECTION_ENVELOPE_PREFIX) && text.includes("\n") ? text.slice(0, text.indexOf("\n") + 1) : "";
        const body = text.slice(header.length);
        const shift = (found: PiiSpan[]) => found.map((span) => ({ ...span, start: span.start + header.length, end: span.end + header.length }));
        const now = Date.now();
        for (const [key, entry] of cache) if (now - entry.at > RECOGNITION_CACHE_MS) cache.delete(key);
        const recognizePart = (part: string): Promise<PiiSpan[]> => {
          const key = `${reading}:${createHash("sha256").update(part).digest("hex")}`;
          const stored = kept?.parts.get(key);
          if (kept && stored) {
            // The parts in use stay the newest.
            kept.parts.delete(key);
            kept.parts.set(key, stored);
          }
          let entry = cache.get(key);
          if (!entry) {
            const failed = recognizerFailures();
            const spans = stored ? Promise.resolve(stored) : recognizer.recognize(part);
            entry = { at: now, spans, whole: spans.then(() => recognizerFailures() === failed, () => false) };
            cache.set(key, entry);
            while (cache.size > RECOGNITION_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
            spans.catch(() => cache.delete(key));
          }
          const { spans, whole } = entry;
          if (kept && !stored) {
            void whole.then(async (complete) => {
              if (!complete) return;
              kept.parts.set(key, await spans);
              kept.added = true;
            });
          }
          return spans;
        };
        return Promise.all(
          threadSegments(body).map((part) =>
            recognizePart(part.text).then((found) => found.map((span) => ({ ...span, start: span.start + part.offset, end: span.end + part.offset })))
          )
        ).then((found) => shift(found.flat()));
      }
    };
  }

  async resolveAutoRouting(
    request: SessionExecutionRequest,
    // Another model makes the routing pass (Settings: Bielik routes, the chat's model answers).
    routingTarget?: { provider: ProviderId; model: string }
  ): Promise<ModelAutoRoutingResult> {
    request = nfcRequest(request);
    // A local router (Bielik on this computer) reads the question as typed: nothing leaves the computer,
    // and it learned routing on plain questions (user 2026-12-12: "do pracy lokalnej anonimizacja jest
    // wręcz zbędna"). A cloud router gets it pseudonymized.
    const localRouter = (routingTarget?.model ?? request.model).startsWith("local/");
    let protectedQuery: string = request.query;
    if (!localRouter && !request.clearText) {
      const vault =
        new PseudonymizationVault(request.privacySeed);
      const pseudonymizer =
        new LocalPolishPseudonymizer(
          vault,
          this.chatRecognizerFor(
            request.model
          ),
          this.personMorphology,
          this.registryForms(request.model)
        );
      try {
        protectedQuery =
          (
            await pseudonymizer
              .pseudonymize(
                request.query
              )
          ).text;
      } catch (error) {
        throw privacyGateFailure(error);
      }
    }

    const routed =
      await this.autoRouter
        .resolve({
          query:
            protectedQuery,
          provider:
            routingTarget?.provider ?? request.provider,
          model:
            routingTarget?.model ?? request.model,
          ...(request.matterComplexity
            ? { matterComplexity: request.matterComplexity }
            : {})
        });

    // Keep the user's original text for the actual execution. Only the
    // model-selected routing envelope is copied from the protected prepass.
    const originalEnvelope =
      parseSkillSelectionEnvelope(
        request.query
      );
    const firstBreak =
      routed.query.indexOf(
        "\n"
      );
    const routingHeader =
      firstBreak >= 0
        ? routed.query.slice(
            0,
            firstBreak
          )
        : routed.query;

    return {
      decision:
        routed.decision,
      query:
        routingHeader +
        "\n" +
        originalEnvelope.query
    };
  }

  // Times of every chat turn by path and stage (chat-turn-journal.ts), on this computer.
  turnJournal: ChatTurnJournal | null = process.env.VITEST ? null : new ChatTurnJournal();

  async execute(
    request: SessionExecutionRequest
  ): Promise<SessionExecutionResponse> {
    request = nfcRequest(request);
    const started = performance.now();
    const clock = new PhaseClock();
    const report = request.onStep;
    request = {
      ...request,
      onStep: (phase, detail, options) => {
        if (options?.advance !== false) clock.mark(phase, detail);
        report?.(phase, detail, options);
      }
    };
    const record = (status: ChatTurnRecord["status"], pathName: string, error?: unknown) => {
      clock.close();
      this.turnJournal?.append({
        at: new Date().toISOString(),
        modelKind: modelKindOf(request.provider, request.model),
        provider: request.provider,
        path: pathName,
        attachments: request.documentAttachments?.length ?? 0,
        totalMs: Math.round(performance.now() - started),
        phasesMs: clock.phasesMs,
        stepsMs: clock.stepsMs,
        status,
        ...(error !== undefined ? { error: errorCode(error) } : {})
      });
    };
    const basePath = request.processWorkflowContext
      ? "workflow"
      : request.conversationalOnly
        ? "rozmowa"
        : `czat ${request.mode}`;
    try {
      // Tokens of every model call in this turn (benchmark and cost display).
      const { result, usage } = await meterUsage(() =>
        request.presetAnswer !== undefined || request.courtesyReply !== undefined
          ? modelCallsDisabled.run(request.presetAnswer !== undefined ? "plik z zapisanego projektu" : "odpowiedź aplikacji", () => this.executeTurn(request))
          : this.executeTurn(request),
        (spent) => void recordTurnUsage(request.provider, request.model, spent)
      );
      result.usage = usage;
      // Ustawienia > Zużycie: the turn's tokens under the account that sent it.
      const answered = result.status !== "BLOCKED" && result.mandatoryPath && !request.processWorkflowContext && !request.orderedCaseWorkflowContext && !request.courtWorkflowContext && !request.chronologyWorkflowContext && !request.documentAstOutput;
      void recordTurnUsage(request.provider, request.model, usage, new Date(), answered ? { profile: result.mandatoryPath!.profile, ms: Math.round(performance.now() - started) } : undefined);
      record(result.status === "BLOCKED" ? "BLOCKED" : "OK", result.taskSkill ?? basePath);
      return result;
    } catch (error) {
      record("ERROR", basePath, error);
      throw error;
    }
  }

  private async executeTurn(
    request: SessionExecutionRequest
  ): Promise<SessionExecutionResponse> {
    // The case's pasted documents are files of the case for the reading tools too.
    if (request.caseFiles && request.casePastedStore && request.privacySeed) {
      request = { ...request, caseFiles: withPastedCaseFiles(request.caseFiles, request.casePastedStore) };
    }
    const step: ExecutionStepReporter = request.onStep ?? (() => undefined);
    step("PREPARE", request.clearText ? "anonimizacja wyłączona: pliki tej sprawy dodano jako tekst jawny" : "anonimizacja wiadomości");
    if (request.documentAttachments?.length) {
      step("PREPARE", `pliki w kontekście: ${request.documentAttachments.length}`);
    }
    const audit = new AuditTrail();
    audit.start({
      provider: request.provider,
      model: request.model,
      mode: request.mode
    });

    const chatPrivacyVault =
      new PseudonymizationVault(request.privacySeed);
    const keptRecognition = request.recognitionStore
      ? { parts: parseRecognitionMemory(await request.recognitionStore.read().catch(() => null)), added: false }
      : undefined;
    const leakCheck: typeof finalLeakCheck = request.clearText
      ? (text) => ({ text, sealed: 0, sealedKinds: [], splitPersons: 0 })
      : finalLeakCheck;
    const chatPseudonymizer: Pick<LocalPolishPseudonymizer, "pseudonymize"> = request.clearText
      ? clearTextPseudonymizer
      : new LocalPolishPseudonymizer(
        chatPrivacyVault,
        this.chatRecognizerFor(
          request.model,
          keptRecognition
        ),
        this.personMorphology,
        this.registryForms(request.model)
      );
    let protectedQuery:
      string;
    let protectedProcessContext = request.processWorkflowContext;
    let protectedOrderedContext = request.orderedCaseWorkflowContext;
    let protectedCourtContext = request.courtWorkflowContext;
    let protectedChronologyContext = request.chronologyWorkflowContext;
    let protectedAuxiliaryText:
      string | undefined;
    // A trivial command ("ok", "dzięki") is a fixed word of a closed list: it holds no
    // personal data, and only that latest message reaches the model. The thread history is
    // not run through PII detection (with a local model ready, one local inference per chunk).
    // The web client sends the message also as auxiliaryText: that is the same text.
    const latestMessage = latestUserTurn(parseSkillSelectionEnvelope(request.query).query).trim();
    // "ok" to an answer is replied to with that answer at hand: its end goes through the anonymization
    // like any message, the rest of the thread does not ("Jak mogę pomóc?" to "ok", live test 2026-12-22).
    const acknowledged = request.conversationalOnly === true && acknowledgesReply(parseSkillSelectionEnvelope(request.query).query);
    if (acknowledged) {
      const envelope = request.query.startsWith(SKILL_SELECTION_ENVELOPE_PREFIX) ? request.query.slice(0, request.query.indexOf("\n") + 1) : "";
      request = { ...request, query: envelope + acknowledgedExchange(parseSkillSelectionEnvelope(request.query).query) };
    }
    const trivialTurn =
      !acknowledged &&
      request.conversationalOnly === true &&
      isTrivialChatCommand(parseSkillSelectionEnvelope(request.query).query) &&
      !request.documentAttachments?.length &&
      (request.auxiliaryText === undefined || request.auxiliaryText.trim() === latestMessage) &&
      !request.processWorkflowContext;
    const protectionStarted = Date.now();
    const readBefore = stanzaRead();
    try {
      if (trivialTurn) {
        const header = request.query.startsWith(SKILL_SELECTION_ENVELOPE_PREFIX)
          ? request.query.slice(0, request.query.indexOf("\n") + 1)
          : "";
        protectedQuery = header + latestMessage;
        if (request.auxiliaryText !== undefined) protectedAuxiliaryText = latestMessage;
        audit.record("gate", "G39I_CHAT_PRIVACY", "OK", {
          pseudonymized: 0,
          exampleDataKept: 0,
          kinds: [],
          vaultTokens: chatPrivacyVault.size,
          residualSealed: 0,
          detail: "trivial-command;latest-turn-only"
        });
      } else {
        // Example data the assistant wrote earlier (a model letter) stays as written.
        const exampleData =
          !request.clearText && /(?:^|\n\n)Asystent: /.test(request.query)
            ? exampleDataKeepDirectives(
                request.query,
                (
                  await new LocalPolishPseudonymizer(
                    new PseudonymizationVault(request.privacySeed),
                    this.chatRecognizerFor(request.model, keptRecognition),
                    this.personMorphology
                  ).pseudonymize(request.query)
                ).findings,
                request.auxiliaryText ?? "",
                request.threadEvidence?.realValueHashes ? new Set(request.threadEvidence.realValueHashes) : null
              )
            : [];
        // The document generator's contract (the application's own instructions and its alias
        // map, no personal data) follows the user's text: only that text is pseudonymized.
        // Run through the recognizers, "PII ALIAS" and "I. Section" became PERSON symbols.
        const contractAt = request.query.indexOf(DOCUMENT_OUTPUT_CONTRACT_HEADING);
        const userText = contractAt >= 0 ? request.query.slice(0, contractAt) : request.query;
        const contractText = contractAt >= 0 ? request.query.slice(contractAt) : "";
        const pseudonymizedUser =
          await chatPseudonymizer
            .pseudonymize(
              userText,
              exampleData.filter((directive) => directive.end <= userText.length)
            );
        const protectedPrimary = { ...pseudonymizedUser, text: pseudonymizedUser.text + contractText };
        // Health data (art. 9 RODO) goes as written (the injury is often the matter); the log says so.
        const health = detectHealthData(latestMessage);
        if (health.length) {
          step("PREPARE", `dane o zdrowiu w wiadomości (art. 9 RODO): ${health.length}, wysłane bez zakrycia; gdy analiza ich nie potrzebuje, pomiń je w wiadomości`);
          audit.record("gate", "HEALTH_DATA_SENT", "OK", { count: health.length });
        }
        // Leak test before sending: a replaced value left elsewhere in the text is sealed too.
        const primarySeal = sealResidualValues(request.query, protectedPrimary.text, protectedPrimary.findings);
        protectedQuery =
          primarySeal.text;
        let sealedValues = primarySeal.sealed;

        if (
          request.auxiliaryText !==
            undefined &&
          request.auxiliaryText !==
            request.query
        ) {
          const auxiliary =
            await chatPseudonymizer
              .pseudonymize(
                request.auxiliaryText
              );
          const auxiliarySeal = sealResidualValues(request.auxiliaryText, auxiliary.text, auxiliary.findings);
          protectedAuxiliaryText =
            auxiliarySeal.text;
          sealedValues += auxiliarySeal.sealed;
        } else if (
          request.auxiliaryText !==
            undefined
        ) {
          protectedAuxiliaryText =
            protectedQuery;
        }

        // Final leak check on the text that goes out (test A, 2026-12-01): other spellings of a
        // masked person, spaced-letter names, contact data and identifiers left in clear are
        // sealed; dates, case numbers and the gender a token carries are left as they are.
        {
          const primaryCheck = leakCheck(protectedQuery, chatPrivacyVault);
          protectedQuery = primaryCheck.text;
          const auxiliaryCheck = protectedAuxiliaryText !== undefined && protectedAuxiliaryText !== protectedQuery
            ? leakCheck(protectedAuxiliaryText, chatPrivacyVault)
            : null;
          if (auxiliaryCheck) protectedAuxiliaryText = auxiliaryCheck.text;
          else if (protectedAuxiliaryText !== undefined && request.auxiliaryText === request.query) protectedAuxiliaryText = protectedQuery;
          const kinds = [...primaryCheck.sealedKinds, ...(auxiliaryCheck?.sealedKinds ?? [])];
          const split = Math.max(primaryCheck.splitPersons, auxiliaryCheck?.splitPersons ?? 0);
          audit.record("gate", "OUTBOUND_LEAK_CHECK", kinds.length || split ? "DEGRADED" : "OK", {
            sealed: kinds.length,
            ...(kinds.length ? { kinds: [...new Set(kinds)].join(",") } : {}),
            ...(split ? { splitPersons: split } : {})
          });
          if (kinds.length) step("PREPARE", `kontrola wycieku: zakryto jeszcze ${kinds.length} (${[...new Set(kinds)].join(", ")})`);
          if (split) step("PREPARE", `kontrola wycieku: ${split} osoba(y) pod kilkoma identyfikatorami — sprawdź w podglądzie danych`);
        }

        // The stored pleading draft and remarks reach the model like the chat text:
        // pseudonymized with the same vault (restored in the answer).
        if (request.processWorkflowContext?.draft || request.processWorkflowContext?.remarks || request.processWorkflowContext?.findings) {
          const context = request.processWorkflowContext;
          // Names keep the case they stand in: a bare token comes back in the nominative (privacy/kept-case.ts).
          const inCases = async (text: string) => withKeptCases(text, await chatPseudonymizer.pseudonymize(text), chatPrivacyVault);
          const findings = context.findings
            ? Object.fromEntries(
                await Promise.all(
                  Object.entries(context.findings).map(async ([checkpoint, finding]) => [checkpoint, { ...finding!, text: await inCases(finding!.text) }] as const)
                )
              )
            : undefined;
          protectedProcessContext = {
            ...context,
            ...(findings ? { findings } : {}),
            ...(context.draft
              ? { draft: { ...context.draft, text: await inCases(context.draft.text) } }
              : {}),
            ...(context.remarks ? { remarks: (await chatPseudonymizer.pseudonymize(context.remarks)).text } : {})
          };
        }
        // The same for the closed steps' findings of the other case workflows: the stored answers carry the
        // restored names and identifiers (a PESEL left in clear in the next step's request, probe 2026-12-22).
        const protectText = async (text: string) => leakCheck(withKeptCases(text, await chatPseudonymizer.pseudonymize(text), chatPrivacyVault), chatPrivacyVault).text;
        const protectFindings = async (findings: StepFindings): Promise<StepFindings> =>
          Object.fromEntries(await Promise.all(Object.entries(findings).map(async ([checkpoint, finding]) => [checkpoint, { ...finding, text: await protectText(finding.text) }] as const)));
        if (protectedOrderedContext?.findings) protectedOrderedContext = { ...protectedOrderedContext, findings: await protectFindings(protectedOrderedContext.findings) };
        if (protectedOrderedContext?.carried) {
          protectedOrderedContext = { ...protectedOrderedContext, carried: await Promise.all(protectedOrderedContext.carried.map(async (item) => ({ ...item, text: await protectText(item.text) }))) };
        }
        if (protectedCourtContext?.findings) protectedCourtContext = { ...protectedCourtContext, findings: await protectFindings(protectedCourtContext.findings) };
        if (keptRecognition?.added) {
          await request.recognitionStore!.write(recognitionMemoryContent(keptRecognition.parts)).catch(() => undefined);
        }
        if (process.env.LEX_MODEL_CALL_LOG === "1") {
          process.stderr.write(`PRIVACY_STAGE:ms=${Date.now() - protectionStarted};read=${stanzaRead() - readBefore};chars=${request.query.length + (request.auxiliaryText?.length ?? 0) + JSON.stringify([request.processWorkflowContext, request.orderedCaseWorkflowContext, request.courtWorkflowContext, request.chronologyWorkflowContext].map((item) => item ?? null)).length}\n`);
        }
        if (protectedChronologyContext?.findings) protectedChronologyContext = { ...protectedChronologyContext, findings: await protectFindings(protectedChronologyContext.findings) };
        audit.record(
          "gate",
          "G39I_CHAT_PRIVACY",
          "OK",
          {
            ...(request.clearText ? { clearText: true } : {}),
            pseudonymized:
              protectedPrimary
                .findings.length,
            exampleDataKept:
              exampleData.length,
            kinds:
              Object.keys(
                protectedPrimary
                  .counts
              ).sort(),
            vaultTokens:
              chatPrivacyVault
                .size,
            // Occurrences of already replaced values found again by the leak test.
            residualSealed:
              sealedValues
          }
        );
      }
    } catch (error) {
      audit.record(
        "gate",
        "G39I_CHAT_PRIVACY",
        "BLOCKED",
        {
          error:
            error instanceof Error
              ? error.message
              : String(error)
        }
      );
      audit.close(
        "BLOCKED",
        {
          finalization:
            "PRIVACY_GATE"
        }
      );
      throw privacyGateFailure(error);
    }

    const requestedHistoricalAsOf =
      // The user's words: a date in an earlier answer of the thread sets no legal state.
      detectHistoricalAsOf(
        threadUserText(protectedQuery)
      );

    const ledger = new VerificationLedger();
    // Evidence memory: provisions verified in earlier messages are reused only
    // when ELI still has the same consolidated text and no amendment after it.
    let evidencePrompt: string | null = null;
    // Tryb offline modelu lokalnego (local-offline-mode.ts): no external source in this turn.
    const offline = offlineTurn(request.model);
    if (offline) {
      step("PREPARE", "tryb offline: źródła zewnętrzne wyłączone, przepisy z lokalnej kopii ELI");
      audit.record("gate", "LOCAL_OFFLINE_MODE", "OK", { model: request.model });
    }
    const memory = request.threadEvidence;
    const legalTurnWithModel = !offline && !request.model.startsWith("local/");
    // Signatures of the case's materials named in earlier turns: still from the case, here too.
    for (const signature of memory?.caseReferences ?? []) ledger.addMaterialCase(signature);
    // Sums and rates given, counted or confirmed in earlier turns stay so (thread-figures.ts); marked ones do not count.
    for (const figure of memory?.figures ?? []) if (figureUsable(figure)) ledger.addFactAmount(figure.key);
    if (
      memory &&
      // A conversational turn reads no provisions: no ELI round trip for them.
      !request.conversationalOnly &&
      (memory.provisions.length || memory.sources.length || memory.skills.length || memory.lastPath || memory.lookups?.length || memory.figures?.length || memory.openFields?.length)
    ) {
      // Offline: no ELI round trip — the provisions go back to the local copy.
      const reuse = this.actFreshness && !offline
        ? await revalidateThreadEvidence(memory, this.actFreshness)
        : { reused: [], recheck: memory.provisions.map((record) => ({ claim: record.claim, reason: offline ? "OFFLINE_MODE" : "ELI_CHECK_UNAVAILABLE" })) };
      for (const record of reuse.reused) ledger.add(record);
      // The provisions the thread rests on, read by the application side by side, before the model is asked. A code
      // amended after its consolidated text left every article "to verify again", and the model did it one by one:
      // 21 calls repeated a minute later, 198 s for three short answers (live case 2026-12-25).
      const wordings = new Map<string, string>();
      if (legalTurnWithModel && this.verificationToolFactory) {
        const claims = [...new Set(memory.provisions.map((record) => record.claim))].reverse();
        const read = await provisionWordings(
          claims.map((claim) => ({ claim, act: claimAct(claim) })),
          (calls) => this.verificationToolFactory!(ledger, { localModel: false }).runTools(calls)
        ).catch(() => []);
        let chars = 0;
        const given = new Set<string>();
        for (const item of read) {
          if (item.status !== "VERIFIED") continue;
          reuse.recheck = reuse.recheck.filter((open) => open.claim !== item.claim);
          const article = threadArticleKey(item.claim);
          const fits = !given.has(article) && chars + item.text.length <= THREAD_WORDING_CHARS;
          if (fits) {
            given.add(article);
            chars += item.text.length;
          }
          wordings.set(item.claim, fits ? item.text : "");
        }
      }
      evidencePrompt = threadEvidencePrompt(memory, reuse, wordings);
      step("VERIFY", `pamięć sprawy: ${reuse.reused.length} przepisów aktualnych w ELI, ${wordings.size} odczytanych ponownie przez aplikację, ${reuse.recheck.length} do ponownej weryfikacji`);
      audit.record("gate", "THREAD_EVIDENCE_REUSE", "OK", {
        reused: reuse.reused.map((record) => record.claim),
        reread: [...wordings.keys()],
        recheck: reuse.recheck
      });
    }
    // Modele lokalne (Bielik, Mistral) weryfikują najpierw na lokalnej kopii ELI (RAG).
    const verificationTools = this.verificationToolFactory?.(ledger, {
      localModel: request.model.startsWith("local/"),
      offline
    });
    // Open issues of the case (references left unverified earlier): to verification first,
    // without waiting for the model to cite them again.
    if (request.openIssueClaims?.length && verificationTools && !request.model.startsWith("local/") && !request.conversationalOnly) {
      const plan = planAutomaticLegalVerification(request.openIssueClaims.join("\n"), ledger, requestedHistoricalAsOf);
      if (plan.calls.length) {
        await verificationTools.runTools(plan.calls.slice(0, 12));
        const keys = new Set([...request.openIssueClaims, ...plan.calls.map((call) => String((call.input as { claim?: unknown }).claim ?? ""))].map(issueKey));
        const settled = ledger.all().filter((record) => keys.has(issueKey(record.claim)));
        const verified = settled.filter((record) => record.status === "VERIFIED" || record.status === "SUPPORTED");
        step("VERIFY", `kwestie otwarte sprawy: ${verified.length} z ${request.openIssueClaims.length} potwierdzonych w źródle`);
        const lines = settled.map((record) => `- ${record.claim}: ${record.status}${record.sourceUrl ? ` (${record.sourceUrl})` : ""}`);
        if (lines.length) {
          evidencePrompt = [evidencePrompt, ["[Kwestie otwarte sprawy sprawdzone przez aplikację przed tą odpowiedzią:]", ...lines, "[Niepotwierdzone nadal oznaczaj jako do weryfikacji; nie opieraj na nich wniosków.]"].join("\n")]
            .filter(Boolean)
            .join("\n\n");
        }
      }
    }
    const corpusTools = new LegalCorpusToolRuntime(
      this.registry,
      {
        modelSelectsSkills:
          request.modelSelectsSkills === true,
        resourceAllowed: (relativePath) => familyModuleActive(relativePath, latestUserTurn(request.query))
      }
    );
    const reportTools = new ReportBlueprintToolRuntime();
    // Modele lokalne: bez widgetów (minimalny zestaw narzędzi i promptu).
    const widgetTools = request.model.startsWith("local/")
      ? undefined
      : new WidgetToolRuntime(this.registry);
    // Modele lokalne (Bielik, Mistral): bez federacji MCP. Jej instrukcje i schematy to
    // ~12 tys. znaków promptu przy oknie 32k, a lokalny model dostaje przepisy z RAG
    // rdzeniowego i verify_legal_reference na lokalnej kopii ELI.
    // Local models get the sources too (a smaller tool set and the short map of sources).
    // Offline: no federation (MCP connectors, SAOS, courts' portals, web search, page reads).
    const federationTools = offline ? undefined : this.legalFederationTools;
    const localFederation = request.model.startsWith("local/");
    // Instancja federacji jest wspólna dla wszystkich sesji; ta sesja audytuje tylko własne wywołania.
    const federationEvents:
      LegalFederationAuditEvent[] =
      [];
    const auxiliarySources:
      PublicAuxiliarySourceItem[] =
      [];
    let snVerificationRequired = false;
    // A law source behind a bot check asked the user to pass it (law-source-sessions.ts).
    let lawSourceVerification: VerifiedLawSource | undefined;
    // Texts the source tools returned in this turn (judgments, hit lists): what the
    // answer may say a judgment is about (case-content-grounding).
    const caseSourceTexts: string[] = [];
    // Figures read in this case stay sourced in its later steps, the reviewers' readings included (read-figures.ts).
    const figuresCase = () => request.caseFiles?.caseId ?? attachments.find((attachment) => attachment.caseId)?.caseId;
    const keepFigures = (calls: readonly NormalizedToolCall[], results: readonly NormalizedToolResult[]) => {
      for (const result of results) {
        if (!failedSourceResult(result.content)) keepReadFigures(figuresCase(), calls.find((call) => call.id === result.tool_use_id)?.name ?? "", result.content);
      }
    };
    // Tool results of an official case-law database, and of a lead (SAOS, web search, a portal).
    const officialCaseLawTexts: string[] = [];
    const leadCaseLawTexts: string[] = [];

    // References in the message are checked by the Gate I runtime prelude
    // (ELI); no model is asked to extract them.
    const modelTaskOwnership =
      evaluateModelTaskOwnershipGate(
        resolveReferencePreflightOwnership(
          detectLegalReferences(
            protectedAuxiliaryText ??
              protectedQuery
          ).length > 0
        )
      );
    audit.record(
      "gate",
      modelTaskOwnership.gate,
      modelTaskOwnership.result ===
        "PASS"
        ? "OK"
        : "BLOCKED",
      {
        registry:
          modelTaskOwnership.registry,
        resolution:
          modelTaskOwnership.resolution,
        errors:
          modelTaskOwnership.errors
      }
    );
    if (
      modelTaskOwnership.result !==
        "PASS"
    ) {
      audit.close(
        "BLOCKED",
        {
          finalization:
            "MODEL_TASK_OWNERSHIP"
        }
      );
      throw new Error(
        "MODEL_TASK_OWNERSHIP_GATE_FAILED"
      );
    }

    // Only the newest user turn asserts attachments: earlier turns and assistant
    // replies in the history ("w pliku", "te dokumenty") are not this request's input.
    const gateIInput =
      evaluateGateIInputCompleteness(
        withoutOutputContract(latestUserTurn(request.query)),
        request.documentAttachments
          ?.length ?? 0
      );

    audit.record(
      "gate",
      "G39I_INPUT_COMPLETENESS",
      gateIInput.result ===
        "PASS"
        ? "OK"
        : "BLOCKED",
      {
        attachmentAssertion:
          gateIInput.attachmentAssertion,
        attachmentCount:
          gateIInput.attachmentCount,
        reason:
          gateIInput.reason
      }
    );

    // The case's issue chooses which parts of long files the model gets whole (a hearing record's
    // last pages are not cut because they come last): the cited ethics rule's clause, the kind of
    // decision challenged and their usual words. Read from the local copy of the code (a few ms).
    const rawFiles = (request.documentAttachments ?? []).flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n");
    const focusQuestion = latestUserTurn(request.query);
    const focusCited = rawFiles && activeCountry() === "PL" && !request.conversationalOnly ? citedEthicsParagraphs(`${rawFiles}\n${focusQuestion}`) : [];
    const focusReadings = focusCited.length
      ? await Promise.race([
          Promise.all(focusCited.map((item) => readEthicsParagraphs(item.code, item.paragraphs).catch(() => null))),
          new Promise<null[]>((resolve) => setTimeout(() => resolve([]), 8_000))
        ])
      : [];
    const contextFocus = rawFiles
      ? caseFocus(
          focusReadings.flatMap((reading) => (reading?.status === "FOUND" ? reading.paragraphs.filter((item) => item.text).map((item) => ({ code: reading.code.key, paragraph: item.paragraph, text: item.text! })) : [])),
          rawFiles,
          focusQuestion
        )
      : "";
    const priorityPages = pagesToReadFirst(focusQuestion, request.documentAttachments ?? [], new Map(Object.entries(request.unreadPages ?? {})));
    const contextSelection =
      orchestrateDocumentContext({
        attachments:
          request.documentAttachments ?? [],
        query: request.query,
        ...(contextFocus ? { focus: contextFocus } : {}),
        priorityPages,
        ...(request.modelContextTokens
          ? {
              modelContextTokens:
                request.modelContextTokens
            }
          : {}),
        ...(request.tokenCharsPerToken
          ? {
              tokenCharsPerToken:
                request.tokenCharsPerToken
            }
          : {})
      });
    const aliasRegistry =
      new DocumentAliasRegistry();
    const attachments =
      namespaceDocumentAttachmentTokens(
        contextSelection.attachments,
        aliasRegistry
      );
    // The proceeding's own case number (header of the case's documents, the user's own
    // words) is not case law: G8 does not ask to verify it as a judgment.
    const ownNumbers = new Set(ownCaseFileNumbers(
      attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n")),
      threadUserText(request.query)
    ));
    if (request.caseCourt?.sygnatura) ownNumbers.add(caseFileKey(request.caseCourt.sygnatura));
    for (const signature of ownNumbers) {
      ledger.addCaseFileNumber(signature);
    }
    for (const signature of mentionedCaseNumbers([
      threadUserText(request.query),
      ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))
    ])) {
      ledger.addMaterialCase(signature);
    }
    for (const key of amountKeysIn([threadUserText(request.query), ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))].join("\n"))) {
      ledger.addFactAmount(key);
    }
    // Chunks read by the case file tools are added after the model turn.
    const citationSources =
      [...contextSelection.citationSources];
    // Page images of the attachments in context (masked evidence), for
    // models that see images; others work from the text.
    const evidence = selectEvidenceImages(request.documentAttachments ?? [], attachments);
    const imagesDelivered =
      evidence.length > 0 && this.providers.supportsImages(request.provider, request.model);
    if (evidence.length) {
      step(
        "PREPARE",
        imagesDelivered
          ? `obrazy jako dowód: ${evidence.length} (dane osobowe zamaskowane)`
          : `obrazy pominięte: model przyjmuje tylko tekst (${evidence.length})`
      );
      audit.record("resource_read", "evidence-images", "OK", {
        delivered: imagesDelivered,
        images: evidence.map((image) => `${image.documentId}:${image.page}`),
        masked: evidence.reduce((sum, image) => sum + image.masked, 0)
      });
    }
    const direct = request.directImages ?? [];
    const directDelivered = direct.length > 0 && this.providers.supportsImages(request.provider, request.model);
    if (direct.length) {
      step(
        "PREPARE",
        directDelivered
          ? `obrazy wysłane bezpośrednio: ${direct.length} (bez OCR i bez anonimizacji)`
          : `obrazy pominięte: model przyjmuje tylko tekst (${direct.length})`
      );
      audit.record("resource_read", "direct-images", "OK", { delivered: directDelivered, count: direct.length, unmasked: true });
    }
    const attachedContext =
      attachments.length > 0
        ? buildDocumentContext(
            attachments,
            imagesDelivered ? evidence : []
          )
        : undefined;
    // Text written as instructions to a model in the files (Gauntlet T37): recorded, and the model
    // is told it is data and to tell the user, not left to notice it by itself.
    const instructionHits = scanForInstructions(
      attachments.flatMap((attachment) => attachment.chunks.map((chunk) => ({ documentId: attachment.documentId, index: chunk.index, text: chunk.text })))
    );
    if (instructionHits.length) {
      audit.record("gate", "DOCUMENT_INSTRUCTION_ATTEMPT", "DEGRADED", {
        detail: instructionHits.map((hit) => `${hit.documentId}:${hit.chunk}:${hit.pattern}`).join(";")
      });
      step("PREPARE", `w aktach wykryto tekst w formie poleceń dla modelu: ${instructionHits.length} (traktowany jako dane)`);
    }
    const documentContext = [
      instructionHits.length ? instructionAttemptNote(instructionHits) : undefined,
      attachedContext,
      direct.length ? directImageNote(direct, directDelivered) : undefined
    ].filter(Boolean).join("\n\n---\n\n") || undefined;
    const modelImages: LlmImage[] = [
      ...(imagesDelivered ? evidence.map((image) => ({ mediaType: image.mediaType, data: image.data })) : []),
      ...(directDelivered ? direct.map((image) => ({ mediaType: image.mediaType, data: image.data })) : [])
    ];

    audit.record(
      "gate",
      "G39C_CONTEXT_BUDGET",
      "OK",
      {
        ...contextSelection.report
      }
    );

    for (const attachment of attachments) {
      audit.record(
        "resource_read",
        `local-document:${attachment.documentId}`,
        "OK",
        {
          chunks: attachment.chunks.map((chunk) => chunk.index),
          representations:
            attachment.chunks.map(
              (chunk) =>
                chunk.representation ??
                "FULL"
            ),
          protectedOnly: true,
          ...(attachment.caseId ? { caseId: attachment.caseId } : {}),
          ...(attachment.sourceScope ? { sourceScope: attachment.sourceScope } : {})
        }
      );
    }

    // Polish courts, the Polish core-law copy and ELI/ISAP verification serve Polish law only: another
    // chosen country has them off (user, 2026-11-08: "inne wtedy wyłączasz") and its own database instead.
    const polishSystem = activeCountry() === "PL";
    const coreLawIndex = polishSystem ? this.coreLawIndex : undefined;
    const countryLaw = polishSystem ? null : nationalLawStore();
    const countryTools = countryLaw
      ? new NationalRagToolRuntime(countryLaw, offline, { ledger, abbreviations: countryAbbreviations(this.registry.root) }, polishTopics(this.registry))
      : undefined;
    const coreLawTools =
      coreLawIndex
        ? new CoreLawToolRuntime(
            coreLawIndex
          )
        : undefined;
    // The context holds what fits the window; the tools reach the rest of the
    // matter's files. Not for local models (window and tool reliability).
    const caseFileTools =
      request.caseFiles && !request.model.startsWith("local/")
        ? new CaseFileToolRuntime(request.caseFiles, {
            inContext: new Map(
              attachments
                .filter((attachment) => attachment.caseId === request.caseFiles!.caseId)
                .map((attachment) => [attachment.documentId, new Set(attachment.chunks.map((chunk) => chunk.index))])
            ),
            prefixFor: (documentId) => aliasRegistry.prefixFor(documentId),
            namespace: namespaceChunkTokens,
            markPages,
            ...(request.modelContextTokens
              ? {
                  maxTurnChars: caseFileTurnChars(
                    request.modelContextTokens,
                    request.tokenCharsPerToken ?? 3,
                    contextSelection.report.estimatedDocumentTokens
                  )
                }
              : {})
          })
        : undefined;
    // Passages of the case's stored matrix the turn was told to read again (matrixRecall).
    let matrixRecallPassages: MatrixPassage[] = [];
    // Independent review in an isolated call (LEGAL GAUNTLET v3 II.4): with the matter's files for
    // the models that get the case-file tools, with the turn's documents in a chat without a case
    // (user 2026-12-20: the reviewers as in the chat, wherever a pleading is written).
    // The reviewers' own read-only research (user 2026-12-20): the matter's files, the downloaded
    // acts, the case-law library (RAG) and fetching from official sources what is missing. Own
    // instances: a reviewer's reads and checks stay out of the author's budget and ledger.
    const reviewerResearchTools = (): ReviewerToolset[] => {
      const polish = activeCountry() === "PL";
      return [
        ...(request.caseFiles && caseFileTools
          ? [new CaseFileToolRuntime(request.caseFiles, {
              inContext: new Map(),
              prefixFor: (documentId) => aliasRegistry.prefixFor(documentId),
              namespace: namespaceChunkTokens,
              markPages
            })]
          : []),
        ...(countryLaw ? [new NationalRagToolRuntime(countryLaw, offline, undefined, polishTopics(this.registry))] : []),
        ...(this.coreLawIndex && polish ? [new CoreLawToolRuntime(this.coreLawIndex)] : []),
        ...(polish && this.verificationToolFactory ? [this.verificationToolFactory(new VerificationLedger(), { localModel: false, offline })] : []),
        ...(federationTools ? [{ schemas: () => (polish ? federationTools.schemas() : federationTools.foreignSchemas()), runTools: (calls: NormalizedToolCall[]) => federationTools.runTools(calls, federationEvents) }] : [])
      ];
    };
    const reviewDocuments = attachments.filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE");
    const aliasDocumentText = (documentId: string, text: string) =>
      !request.caseFiles || request.caseFiles.sharedKey(documentId) ? text : namespaceChunkTokens(text, aliasRegistry.prefixFor(documentId));
    const independentReview =
      !request.model.startsWith("local/") && ((caseFileTools && request.caseFiles) || reviewDocuments.length)
        ? new IndependentReviewToolRuntime({
            gateway: this.providers,
            provider: request.provider,
            model: request.model,
            ...(caseFileTools && request.caseFiles
              ? { caseFiles: request.caseFiles }
              : { localDocuments: reviewDocuments.map((attachment) => ({ documentId: attachment.documentId, chunks: attachment.chunks })) }),
            aliasText: aliasDocumentText,
            marker: newAuthorMarker(),
            ...(polishSystem && this.coreLawIndex ? { provisionIndex: this.coreLawIndex } : {}),
            researchTools: reviewerResearchTools().map((set) => ({
              schemas: () => set.schemas(),
              runTools: async (calls: NormalizedToolCall[]) => {
                const results = await set.runTools(calls);
                keepFigures(calls, results);
                return results;
              }
            })),
            reviewerInstructions: reviewerInstructions((resource) => {
              const resolved = this.registry.resolveResource("shared", resource);
              try {
                return resolved ? fs.readFileSync(resolved, "utf8") : null;
              } catch {
                return null;
              }
            })
          })
        : undefined;
    // The skills' check scripts for the pleading (KM-6, KM-9, RT-1…RT-9), run by the application.
    const pleadingDraft = protectedProcessContext?.draft?.text;
    // Offered from the first step: a tool added at W2 changed the list every request opens with, and the
    // whole cached matter was written anew (measured 2026-12-25). Its instructions come with W2.
    const pleadingChecks =
      request.processWorkflowContext
        ? new PleadingCheckToolRuntime({
            gateway: this.providers,
            provider: request.provider,
            model: request.model,
            ...(caseFileTools && request.caseFiles
              ? { caseFiles: request.caseFiles }
              : { localDocuments: reviewDocuments.map((attachment) => ({ documentId: attachment.documentId, chunks: attachment.chunks })) }),
            aliasText: aliasDocumentText,
            ...(pleadingDraft ? { draft: pleadingDraft } : {})
          })
        : undefined;
    // Local 11-12B models call tools unreliably: they get the most relevant
    // core law articles in the prompt (retrieval, not training).
    // Completed in short steps: read at once it stopped the application for up to minutes.
    if (coreLawIndex && (request.model.startsWith("local/") || parseSkillSelectionEnvelope(request.query).manualSkills.includes("analizator-przepisow-v2")))
      await coreLawIndex.prepareSearch?.();
    const coreLawRag =
      coreLawIndex && request.model.startsWith("local/")
        ? coreLawRetrievalPrompt(coreLawIndex, protectedQuery)
        : null;
    // The account model's own web search (Settings, task 8.1; Claude, ChatGPT and Grok): a lead only,
    // R3 in the register; a query with a symbol of the case ([PII:…]) is recorded as a breach.
    const recordAccountWebUse = (use: { tool: "WebSearch" | "WebFetch"; query?: string; url?: string }) => {
      const symbol = /\[(?:LM)?PII:/u.test(`${use.query ?? ""} ${use.url ?? ""}`);
      audit.record("gate", "ACCOUNT_WEB_SEARCH", symbol ? "BLOCKED" : "OK", {
        detail: `${use.tool};${use.query ?? use.url ?? ""}`.slice(0, 300),
        ...(symbol ? { reason: "zapytanie z symbolem danych sprawy" } : {})
      });
      step("VERIFY", `${use.tool === "WebSearch" ? "wyszukiwanie modelu" : "strona otwarta przez model"} (trop): ${(use.query ?? use.url ?? "").slice(0, 120)}`);
      if (use.url && !auxiliarySources.some((item) => item.sourceUrl === use.url)) {
        auxiliarySources.push({
          sourceUrl: use.url,
          sourceTier: "R3",
          classification: "CONSERVATIVE_R3",
          classificationBasis: "strona otwarta przez model z konta (WebFetch): trop, nie źródło",
          crossCheckStatus: "PENDING",
          staleOrUndatedWarning: true,
          higherTierCrossCheckSatisfied: false,
          conflict: false,
          instruction: "Treść, tezę i cytat ustal z dokumentu u źródła (verify_legal_reference, verify_case_*, fetch_auxiliary_legal_source)."
        });
      }
    };
    // Claude account in AUTO: skills are read natively from the corpus
    // directory, so the corpus tools are not offered; the rest go over MCP.
    const nativeCorpus =
      request.modelSelectsSkills === true &&
      this.providers.nativeCorpusAccess(request.provider, request.model);
    // The court of a party's address (a letter's addressee): the alias restored from the case's
    // local vaults (the chat's own key and the documents' D01.. keys), never shown to the model.
    const turnLookups: ThreadLookup[] = [];
    const courtTools = request.conversationalOnly || offline || !polishSystem
      ? undefined
      : new CourtToolRuntime((token) => {
          const match = /^\[(?:LMPII:D(\d{2})|PII):([A-Z_]+):(\d{4})\]$/u.exec(token);
          if (!match) return null;
          const raw = `[PII:${match[2]}:${match[3]}]`;
          const documentNumber = match[1] ? Number(match[1]) : 0;
          if (documentNumber === 0) return chatPrivacyVault.hasToken(raw) ? chatPrivacyVault.restore(raw, null).text : null;
          const documentId = aliasRegistry.documentIds()[documentNumber - 1];
          if (!documentId || !request.restoreDocumentToken) return null;
          try {
            return request.restoreDocumentToken(documentId, raw);
          } catch {
            return null;
          }
        });
    const toolSchemas = [
      ...(nativeCorpus ? [] : corpusTools.schemas()),
      ...(courtTools ? courtTools.schemas() : []),
      ...(coreLawTools
        ? coreLawTools.schemas()
        : []),
      ...(countryTools && !request.conversationalOnly ? countryTools.schemas() : []),
      ...(caseFileTools ? caseFileTools.schemas() : []),
      ...(independentReview ? independentReview.schemas() : []),
      ...(pleadingChecks ? pleadingChecks.schemas() : []),
      ...reportTools.schemas(),
      ...(widgetTools ? widgetTools.schemas() : []),
      ...(federationTools
        ? !polishSystem ? federationTools.foreignSchemas() : localFederation ? federationTools.localSchemas() : federationTools.schemas()
        : []),
      ...(verificationTools && polishSystem ? verificationTools.schemas() : [])
    ];
    // Mandatory path (hosted models): the profile, the corpus files the router's
    // mandatory gates require, loaded up front, and the mode decided at the entry.
    const mandatoryModel = request.model.startsWith("local/") ? null : this.mandatoryModel();
    const legalTurn = !request.conversationalOnly && !isTrivialChatCommand(withoutOutputContract(latestUserTurn(request.query)));
    const pathFacts = {
      query: withoutOutputContract(request.auxiliaryText ?? latestUserTurn(request.query)),
      legal: legalTurn,
      // AUTO: primarySkill is a placeholder until the model reads a domain skill,
      // so the criminal matter comes from the question itself.
      criminal:
        (!request.modelSelectsSkills && request.primarySkill.startsWith(domainNumber("03"))) ||
        criminalMatter(withoutOutputContract(request.auxiliaryText ?? latestUserTurn(request.query))) ||
        // A follow-up of a criminal matter ("a jaki termin?") stays one. The chat always
        // sends the latest message apart (auxiliaryText), so the thread is read as well.
        criminalMatter(withoutOutputContract(threadUserText(request.query))) ||
        // An attached judgment, indictment or charges of a criminal case.
        attachments.some((attachment) => criminalDocument(attachment.chunks.slice(0, 4).map((chunk) => chunk.text).join("\n"))),
      documents: attachments.length > 0,
      documentsTruncated: contextSelection.report.documents?.some((item) => item.status !== "FULL") ?? false,
      documentGeneration: Boolean(request.documentAstOutput || request.processWorkflowContext),
      foreignJurisdiction: foreignJurisdiction(withoutOutputContract(request.query))
    };
    // The wording of the articles the question cites, read by number from the core law copy
    // before the model starts: no tool round trip (each one re-sends the whole prompt) and
    // no quoting from memory. The act comes from the code ("art. 286 KK") or from the act
    // maps ("art. 23 ustawy o obszarach morskich" -> its Dz.U.).
    const citedLaw =
      coreLawIndex && legalTurn
        ? citedArticlesPrompt(
            coreLawIndex,
            citedArticles(
              pathFacts.query,
              resolveActModulesWithChecks(this.registry, pathFacts.query).modules.flatMap((module) => (module.basis ? [module.basis] : [])),
              provisionsForDetection
            ),
            request.model.startsWith("local/") ? 1_800 : undefined
          )
        : null;
    // PROFIL-LEKKI forbids the light profile for router category [11] (someone else's material).
    // A message typed without Polish letters gets them back for the executive routing phrases.
    const taskQuery = legalTurn && !/[ąćęłńóśźż]/iu.test(pathFacts.query) ? restoreAccents(pathFacts.query, this.accentMap()) : pathFacts.query;
    const verification = legalTurn && classifyTask(this.taskRoutes(), taskQuery)?.route.id === "11";
    // Legal questions only; a letter's steps, drafting and machine-read outputs have a form of their own.
    const scope = legalTurn && !request.processWorkflowContext && !request.documentAstOutput ? request.answerScope : undefined;
    const simpleTurn = request.matterComplexity?.level === "SIMPLE" || (legalTurn && Boolean(request.modelSelectsSkills) && !request.processWorkflowContext && simpleFormQuestion(pathFacts.query));
    const profile: PathProfile = pathProfile({
      mode: request.modeDecision?.mode ?? request.mode,
      simple: simpleTurn,
      criminal: pathFacts.criminal,
      documentGeneration: pathFacts.documentGeneration,
      verification,
      analysis: legalTurn && analysisRequested(pathFacts.query),
      ...(scope ? { scope } : {})
    });
    // Already in the model's context: the router skill (AUTO gives it in full)
    // and the core legal resources.
    const qualifierResource = criminalQualifier(this.registry);
    const contextResources = new Set<string>([
      ...(request.modelSelectsSkills ? [`${ROUTER_SKILL}/SKILL.md`] : []),
      "JUR:weryfikacja-przepisow-kanon",
      `${ROUTER_SKILL}/references/KROK0A-anonimizer.md`,
      `${ROUTER_SKILL}/references/KROK1-detekcja.md`,
      // Route-based path: the engine puts the qualifier in the prompt itself.
      ...(pathFacts.criminal && !request.modelSelectsSkills && qualifierResource ? [qualifierResource] : [])
    ]);
    corpusTools.setInContext(contextResources);
    const pathSections: string[] = [];
    // Long documents: what of them the model got, by pages, and how it reads the rest.
    const coverage = documentCoveragePrompt(request.documentAttachments ?? [], contextSelection.attachments, {
      local: request.model.startsWith("local/"),
      readTool: caseFileTools ? CASE_FILE_READ_TOOL : null,
      priorityPages
    });
    const coverageAt = coverage ? pathSections.push(coverage) - 1 : -1;
    // The legal system chosen in Settings (jurisdiction.ts): another country's law only, Polish law off.
    const legalSystemNotice = legalTurn ? foreignLegalSystemNotice(activeCountry()) : null;
    if (legalSystemNotice) pathSections.push(`# SYSTEM PRAWNY (ustalone przez aplikację)\n${legalSystemNotice}`);
    // The evidence inventory of the whole case file (evidence-inventory.ts): from the matrix
    // step on, every chunk not read before is read in portions sized to the model and what it
    // proves is kept with a checked quotation; each step gets its view of it. A local model
    // (no case-file tools, a small window) gets the files this way at all.
    if (protectedProcessContext && request.caseFiles && needsEvidenceInventory(protectedProcessContext.checkpoint, PROCESS_PLEADING_CHECKPOINTS)) {
      const local = request.model.startsWith("local/");
      const aliasText = (documentId: string, text: string): string =>
        request.caseFiles!.sharedKey(documentId) ? text : namespaceChunkTokens(text, aliasRegistry.prefixFor(documentId));
      const unaliasText = (documentId: string, text: string): string =>
        request.caseFiles!.sharedKey(documentId) ? text : text.replaceAll(`[LMPII:${aliasRegistry.prefixFor(documentId)}:`, "[PII:");
      let inventory: EvidenceInventory | null = protectedProcessContext.evidence ?? null;
      try {
        step("PREPARE", "inwentarz dowodów: odczyt akt sprawy porcjami");
        const built = await buildEvidenceInventory({
          files: request.caseFiles,
          previous: inventory,
          aliasText,
          unaliasText,
          portionChars: local ? LOCAL_PORTION_CHARS : HOSTED_PORTION_CHARS,
          concurrency: local ? 1 : 4,
          onProgress: (done, total) => step("PREPARE", `inwentarz dowodów: porcja ${done} z ${total}`),
          extract: async (portion) =>
            (
              await this.providers.stream(request.provider, {
                model: request.model,
                systemPrompt: EVIDENCE_MAP_INSTRUCTION,
                messages: [{ role: "user", content: portion }],
                accountContinuity: "none",
                reasoning: "none",
                abortSignal: AbortSignal.timeout(local ? 900_000 : 300_000)
              })
            ).fullText
        });
        inventory = built.inventory;
        if (built.read || built.failed) await request.processWorkflowContext?.saveEvidence?.(inventory).catch(() => undefined);
        audit.record("gate", "EVIDENCE_INVENTORY", built.failed ? "DEGRADED" : "OK", {
          items: inventory.items.length,
          read: built.read,
          reused: built.reused,
          failed: built.failed
        });
      } catch (error) {
        audit.record("gate", "EVIDENCE_INVENTORY", "DEGRADED", { detail: error instanceof Error ? error.message.slice(0, 120) : "EVIDENCE_INVENTORY_FAILED" });
      }
      const view = inventoryView(protectedProcessContext.checkpoint);
      const cited = view === "CITED" ? [protectedProcessContext.draft?.text ?? "", ...Object.values(protectedProcessContext.findings ?? {}).map((finding) => finding?.text ?? "")].join("\n") : "";
      const evidencePrompt = evidenceInventoryPrompt(inventory, view, inventoryBudget(view, local), cited, aliasText);
      if (evidencePrompt) protectedProcessContext = { ...protectedProcessContext, evidencePrompt };
      // The coverage of the documents says the pages not sent were read into the inventory.
      if (evidencePrompt && inventory && coverageAt >= 0) {
        const read = new Set(Object.keys(inventory.chunks).filter((key) => !inventory!.failed.includes(key)).map((key) => key.slice(0, key.lastIndexOf("#"))));
        const covered = documentCoveragePrompt(request.documentAttachments ?? [], contextSelection.attachments, {
          local,
          readTool: caseFileTools ? CASE_FILE_READ_TOOL : null,
          inventoryDocuments: read,
          priorityPages
        });
        if (covered) pathSections[coverageAt] = covered;
      }
    }
    // Rulings of the Bar's disciplinary court the case file cites ("WSD 113/22"): looked up by the
    // application in the WSD portal before the model answers, every one of them (live case: the
    // model read one of three and left the others "z materiałów sprawy").
    // What the file quotes from each ruling goes to the model first; a local model (a small
    // window) gets shorter excerpts and reads further with read_case_law_text.
    const fileText = attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n");
    const fileQuotes = (signatures: readonly string[]) => Object.fromEntries(signatures.map((signature) => [signature, quotesForSignature(fileText, signature)]));
    const caseTextBudget = request.model.startsWith("local/") ? LOCAL_CASE_TEXT_BUDGET : CASE_TEXT_BUDGET;
    const fileSignatures = legalTurn && activeCountry() === "PL" ? signaturesIn(attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n")) : [];
    // Ethics material from the files only when the thread is about ethics or the whole matter (case-issue.ts).
    const ethicsScope = ethicsInScope(threadUserText(request.query));
    const wsdSignatures = !ethicsScope ? [] : [...new Set(fileSignatures.filter((item) => item.court === "DYSCYPLINARNY").map((item) => item.signature))].filter((signature) => wsdNumber(signature)).slice(0, 8);
    // SN up to 2016 and the common courts: the whole text from SAOS when the file cites them
    // (sn.pl often asks for its human check; a live case then had no text of SDI 9/12 at all).
    // Only rulings the files cite as case law; the case's own number and the client's other
    // proceedings in the files are the matter's own facts, not sources to verify (2026-11-20).
    const saosSignatures = [
      ...new Set(
        fileSignatures
          .filter((item) => saosCovers(item.signature, item.court) && !ownNumbers.has(caseFileKey(item.signature)) && citedAsCaseLaw(fileText, item.signature))
          .map((item) => item.signature)
      )
    ].slice(0, 6);
    const saosFound = saosSignatures.length ? Promise.all(saosSignatures.map((signature) => saosText(signature))) : Promise.resolve([] as SaosText[]);
    // A code of professional ethics the file cites ("§ 16 zd. 3 KEA"): its paragraphs read from
    // the council's consolidated text, as the chat did (live case: the central norm was never read).
    // Only when the thread is about ethics or the whole matter; otherwise the question's own citations.
    const fileEthics = legalTurn && activeCountry() === "PL" && !ethicsScope ? citedEthicsParagraphs(attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n")) : [];
    const ethicsCited = legalTurn && activeCountry() === "PL" ? citedEthicsParagraphs([...(ethicsScope ? attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)) : []), latestUserTurn(request.query)].join("\n")) : [];
    if (fileEthics.length) {
      pathSections.push(`# KODEKS ETYKI W AKTACH (aplikacja)\nAkta powołują: ${fileEthics.map((item) => `${item.code.key} § ${item.paragraphs.join(", ")}`).join("; ")}. Pytanie dotyczy innej normy, więc brzmienia tych paragrafów i orzecznictwa dyscyplinarnego nie dołączono; aplikacja dołączy je, gdy pytanie dotyczy etyki, odpowiedzialności dyscyplinarnej albo oceny całej sprawy.`);
      audit.record("gate", "ETHICS_MATERIAL_SCOPE", "OK", { inScope: false, fileCited: fileEthics.map((item) => `${item.code.key} § ${item.paragraphs.join(", ")}`) });
    }
    const ethicsFound = Promise.all(ethicsCited.map((item) => readEthicsParagraphs(item.code, item.paragraphs)));
    // A question about case law, interpretations or an authority's decisions: the courts' and the
    // authorities' portals searched before the model answers (site:orzeczenia.ms.gov.pl, site:sn.pl,
    // site:orzeczenia.nsa.gov.pl, site:eureka.mf.gov.pl …), in parallel with SAOS and sn.pl. Only
    // the protected (pseudonymised) question's legal words leave the computer.
    const portalSearch = currentPortalSearch();
    // The case's legal issue (the clause of the cited ethics rule the file speaks of, the kind of
    // decision challenged) gives the first portal queries; the question's own words follow. Only
    // the rule's public words and fixed procedural phrases leave the computer, never the file.
    // A file made of the stored letter: no model reads the hits, so nothing is searched.
    const issueSearch = legalTurn && activeCountry() === "PL" && !offline && !request.conversationalOnly && request.presetAnswer === undefined;
    const issueFound = issueSearch
      ? ethicsFound.then((readings) =>
          caseIssue(
            readings.flatMap((reading) => (reading.status === "FOUND" ? reading.paragraphs.filter((item) => item.text).map((item) => ({ code: reading.code.key, paragraph: item.paragraph, text: item.text! })) : [])),
            fileText,
            latestUserTurn(request.query)
          )
        )
      : Promise.resolve(null);
    const portalFound =
      issueSearch && portalSearch
        ? issueFound.then((issue) => searchOfficialPortals(latestUserTurn(protectedQuery), portalSearch, 20_000, issue?.queries ?? []))
        : Promise.resolve(null);
    // The common courts' rulings on the procedural setting (a refusal to open proceedings…): their
    // portal searched with the setting's phrase, the rulings read, the passages on the issue given.
    const commonIssueFound = Promise.all([issueFound, portalFound]).then(([issue, portal]) =>
      issue?.procedural.length
        ? commonCourtRulingsByIssue(issue.procedural, { portalUrls: (portal?.hits ?? []).filter((hit) => hit.official).map((hit) => hit.url), focus: issue.text, limit: 3 }).catch(() => [])
        : []
    );
    // Bar disciplinary cases: the register of wsd.adwokatura.pl by the issue's tags, and the
    // ruling pages the portal search found there, read before the model answers.
    const wsdIssueFound = Promise.all([issueFound, portalFound]).then(([issue, portal]) =>
      issue?.barDisciplinary && ethicsScope
        ? wsdRulingsByIssue(issue.text || latestUserTurn(request.query), {
            limit: 8,
            extraUrls: (portal?.hits ?? []).map((hit) => hit.url).filter((url) => /^https:\/\/wsd\.adwokatura\.pl\/rejestry\/show\//u.test(url)).slice(0, 4)
          }).catch(() => null)
        : null
    );
    if (ethicsCited.length) step("VERIFY", `kodeks etyki: ${ethicsCited.map((item) => `${item.code.key} § ${item.paragraphs.join(", ")}`).join("; ")}`);
    if (saosSignatures.length) step("VERIFY", `SAOS (tekst orzeczeń z akt): ${saosSignatures.join(", ")}`);
    if (wsdSignatures.length) {
      step("VERIFY", `portal orzecznictwa WSD: ${wsdSignatures.join(", ")}`);
      const found = await Promise.all(wsdSignatures.map((signature) => findWsdRuling(signature)));
      pathSections.push(wsdPrefetchPrompt(found, fileQuotes(wsdSignatures), caseTextBudget));
      for (const result of found) {
        if (result.status !== "FOUND") continue;
        officialCaseLawTexts.push(`${result.signature}\n${result.title}\n${result.text}`);
        // The court's own publication: RZĄD 2A like sn.pl (HIERARCHIA-ZRODEL, 2026-11-12) -> ✅ [VER].
        ledger.add({
          claim: result.signature,
          kind: "case",
          status: "VERIFIED",
          sourceUrl: result.url,
          sourceTier: "R2A",
          fetchedAt: new Date().toISOString(),
          verificationMethod: "web_fetch",
          sourceFormat: "TEXT",
          caseScope: "FULL_TEXT",
          caseSignature: result.signature,
          evidence: ["Wyższy Sąd Dyscyplinarny Adwokatury", result.signature, result.title].filter(Boolean).join(" · ")
        });
      }
      audit.record("gate", "WSD_PORTAL_PREFETCH", found.every((result) => result.status === "FOUND") ? "OK" : "DEGRADED", {
        results: found.map((result) => `${result.signature}: ${result.status}${result.status === "FOUND" ? ` ${result.url}` : result.status === "UNAVAILABLE" ? ` ${result.detail}` : ""}`)
      });
    }
    // For the strength check after the answer (answer-strength.ts).
    let strengthPassages: FilePassage[] = [];
    let strengthKeyFacts: FilePassage[] = [];
    // The register of the documents of a pleading (document-register.ts): shown under it, a gap makes it a draft.
    let documentRegister: RegisterEntry[] = [];
    // The charges of the party's earlier letter (pleading-goals.ts): each upheld or dropped with a reason.
    let pleadingCharges: string[] = [];
    // Reservations, admissions, refusals and omissions of the documents (facts-to-settle.ts).
    let pleadingSettle: FactToSettle[] = [];
    let pleadingLinks: { facts: DescribedFact[]; links: FactLinks | undefined } = { facts: [], links: undefined };
    // The claims of the case the pleading is for (its record's heading): one goal.
    let caseSubjectGoal: string | null = null;
    const strengthRulings: string[] = [];
    const ethicsResults = await ethicsFound;
    // The sentences of the files on the issue, pointed out to the model (as a lawyer marks the record).
    // The parties and the case of each court record, from its heading (record-parties.ts): whether or
    // not the files gave an issue focus (V P 3/26: no focus, so no parties and no case subject).
    if (legalTurn) {
      const records = attachments
        .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
        .flatMap((attachment) => {
          const text = attachment.chunks.map((chunk) => chunk.text).join("\n");
          if (!classifyDocument({ text: text.slice(0, 8_000) }).kind.startsWith("PROTOKOL")) return [];
          const found = recordParties(attachment.documentId, text);
          return found ? [{ ...found, label: attachment.title ?? `dokument ${attachment.documentId}` }] : [];
        });
      caseSubjectGoal = subjectGoal(targetRecord(records, latestUserTurn(request.query)));
      const partiesPrompt = recordPartiesPrompt(records);
      if (partiesPrompt) {
        pathSections.push(partiesPrompt);
        audit.record("gate", "RECORD_PARTIES", "OK", { records: records.map((record) => `${record.documentId}:${record.signature ?? "?"}:${record.date ?? "?"}`) });
      }
    }
    if (legalTurn && contextFocus) {
      const kinds = new Map(attachments.map((attachment) => [attachment.documentId, classifyDocument({ text: attachment.chunks.map((chunk) => chunk.text).join("\n").slice(0, 8_000) }).category as string]));
      const passages = issuePassages(attachments, contextFocus, 12, kinds);
      strengthPassages = passages;
      const prompt = issuePassagesPrompt(passages);
      if (prompt) {
        pathSections.push(prompt);
        step("PREPARE", `fragmenty akt dotyczące zagadnienia: ${passages.length}`);
        audit.record("gate", "ISSUE_PASSAGES", "OK", { passages: passages.map((passage) => `${passage.documentId}:${passage.chunkIndex}`) });
      }
    }
    // The provisions the question and the files cite by article and act ("art. 233 § 1 k.p.c."): read
    // from ELI before the answer, into this turn's verification register (live run 2026-11-21: the model
    // stopped for verify_legal_reference and wrote the whole answer again, about 240 s).
    // Only for current law: a question about the legal state on a past date (or naming one) leaves the
    // wording on that date to the model's asOf verification (G19: the current text was read for 2020).
    const prefetchQuestion = latestUserTurn(protectedQuery);
    const pastLegalState =
      /(?:stan\p{L}*\s+prawn\p{L}*|w\s+brzmieniu|obowiązując\p{L}*\s+(?:w|na|do|od)|na\s+dzień|według\s+stanu|uchylon\p{L}*|\d{1,2}[.\-/]\d{1,2}[.\-/](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})/iu.test(prefetchQuestion) ||
      // The year in a document's number ("umowa nr 14/2025", "FV/37/04/2025") is no past date.
      [...prefetchQuestion.matchAll(/(?<![\d/])((?:19|20)\d{2})(?![\d/])/gu)].some((match) => Number(match[1]) < Number(todayWarsaw().slice(0, 4)));
    if (legalTurn && !offline && this.verificationToolFactory && !pastLegalState) {
      const fileText = attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n").slice(0, 200_000);
      const cited = citedProvisions(`${prefetchQuestion}\n${fileText}`, 8);
      if (cited.length) {
        const wordings = await provisionWordings(cited, (calls) => this.verificationToolFactory!(ledger, { localModel: false }).runTools(calls)).catch(() => []);
        const read = wordings.filter((item) => item.status === "VERIFIED");
        if (read.length) {
          pathSections.push(
            [
              "# PRZEPISY POWOŁANE W PYTANIU I W AKTACH — ODCZYTANE PRZEZ APLIKACJĘ Z ELI PRZED ODPOWIEDZIĄ",
              "Brzmienie poniżej jest już w rejestrze weryfikacji tej tury: nie wywołuj ponownie narzędzia dla tych przepisów; inne przepisy weryfikuj jak dotąd.",
              ...read.map((item) => `## ${item.claim}${item.source ? ` (${item.source})` : ""}\n${item.text}`)
            ].join("\n\n")
          );
        }
        audit.record("gate", "STATUTE_PREFETCH", read.length === cited.length ? "OK" : "DEGRADED", { provisions: wordings.map((item) => `${item.claim}:${item.status}`) });
        step("VERIFY", `przepisy z pytania i akt odczytane przed odpowiedzią: ${read.length} z ${cited.length}`);
      }
    }
    if (ethicsResults.length) {
      pathSections.push(ethicsPrompt(ethicsResults));
      audit.record("gate", "ETHICS_CODE_PREFETCH", ethicsResults.every((result) => result.status === "FOUND") ? "OK" : "DEGRADED", {
        results: ethicsResults.map((result) => (result.status === "FOUND" ? `${result.code.key}: ${result.paragraphs.map((item) => `§ ${item.paragraph} ${item.text ? "OK" : "BRAK"}`).join(", ")} (${result.source.url})` : `${result.code.key}: ${result.detail}`))
      });
    }
    const portalResult = await portalFound;
    if (portalResult?.hits.length) {
      const prompt = portalSearchPrompt(portalResult);
      if (prompt) pathSections.push(prompt);
      // Every hit's signatures are leads (⚠️) until a registry confirms them.
      for (const hit of portalResult.hits) leadCaseLawTexts.push(`${hit.title}\n${hit.snippet}`);
      const found = portalSignatures(portalResult.hits.filter((hit) => hit.official));
      // Official portal hits go to the registries at once: SN rulings to sn.pl, interpretations to EUREKA.
      const snCalls = signaturesIn(found.cases.join("\n"))
        .filter((item) => item.court === "SN")
        .slice(0, 3)
        .map((item, index) => ({ id: `portal-sn-${index}`, name: "verify_case_reference", input: { claim: item.signature, signature: item.signature, courtFamily: "SN" } }));
      const interpretationCalls = found.interpretations.slice(0, 3).map((signature, index) => ({ id: `portal-int-${index}`, name: "verify_interpretation", input: { signature } }));
      if (verificationTools && snCalls.length + interpretationCalls.length) {
        await verificationTools.runTools([...snCalls, ...interpretationCalls]).catch(() => undefined);
      }
      step("VERIFY", `portale urzędowe: ${portalResult.hits.filter((hit) => hit.official).length} trafień urzędowych, ${portalResult.hits.filter((hit) => !hit.official).length} tropów; do rejestrów: ${snCalls.length + interpretationCalls.length}`);
      audit.record("gate", "OFFICIAL_PORTAL_SEARCH", "OK", {
        queries: portalResult.queries.map((item) => item.query),
        official: portalResult.hits.filter((hit) => hit.official).map((hit) => hit.url).slice(0, 10),
        leads: portalResult.hits.filter((hit) => !hit.official).length,
        signatures: [...found.cases, ...found.interpretations]
      });
    } else if (portalResult) {
      audit.record("gate", "OFFICIAL_PORTAL_SEARCH", "DEGRADED", { queries: portalResult.queries.map((item) => item.query), hits: 0 });
    }
    const commonIssue = await commonIssueFound;
    for (const ruling of commonIssue) if (ruling.signature) strengthRulings.push(ruling.signature);
    if (commonIssue.length) {
      pathSections.push(commonCourtIssuePrompt(commonIssue));
      for (const ruling of commonIssue) {
        officialCaseLawTexts.push(`${ruling.signature ?? ""}\n${ruling.text}`);
        if (ruling.signature) {
          ledger.add({
            claim: ruling.signature,
            kind: "case",
            status: "VERIFIED",
            sourceUrl: ruling.url,
            sourceTier: "R2A",
            fetchedAt: new Date().toISOString(),
            verificationMethod: "web_fetch",
            sourceFormat: "TEXT",
            caseScope: "FULL_TEXT",
            caseSignature: ruling.signature,
            evidence: ["Portal Orzeczeń Sądów Powszechnych", ruling.court, ruling.date, ruling.signature].filter(Boolean).join(" · ")
          });
        }
      }
      step("VERIFY", `sądy powszechne według zagadnienia: ${commonIssue.map((ruling) => ruling.signature ?? ruling.url).join(", ")}`);
      audit.record("gate", "COMMON_COURTS_ISSUE_SEARCH", "OK", { rulings: commonIssue.map((ruling) => `${ruling.signature ?? "?"} ${ruling.url}`) });
    }
    const wsdFirst = await wsdIssueFound;
    // Second round: the rulings the first ones cite, and the register's wording of the issue.
    const wsdIssue = wsdFirst?.rulings.length
      ? { ...wsdFirst, rulings: [...wsdFirst.rulings, ...(await wsdSecondRound(wsdFirst, { find: findWsdRuling, search: portalSearch }).catch(() => []))] }
      : wsdFirst;
    if (wsdIssue?.rulings.length) {
      const known = new Set(wsdSignatures);
      const fresh = { ...wsdIssue, rulings: wsdIssue.rulings.filter((ruling) => !known.has(ruling.signature)) };
      const prompt = wsdTopicPrompt(fresh);
      if (prompt) pathSections.push(prompt);
      for (const ruling of wsdIssue.rulings) strengthRulings.push(ruling.signature);
      for (const ruling of fresh.rulings) {
        officialCaseLawTexts.push(`${ruling.signature}\n${ruling.title}\n${ruling.text}`);
        ledger.add({
          claim: ruling.signature,
          kind: "case",
          status: "VERIFIED",
          sourceUrl: ruling.url,
          sourceTier: "R2A",
          fetchedAt: new Date().toISOString(),
          verificationMethod: "web_fetch",
          sourceFormat: "TEXT",
          caseScope: "FULL_TEXT",
          caseSignature: ruling.signature,
          evidence: ["Rejestr orzecznictwa WSD Adwokatury", ruling.signature, ruling.title].filter(Boolean).join(" · ")
        });
      }
      step("VERIFY", `rejestr WSD według zagadnienia: ${fresh.rulings.map((ruling) => ruling.signature).join(", ")}`);
      audit.record("gate", "WSD_ISSUE_SEARCH", "OK", { tags: wsdIssue.tags, rulings: fresh.rulings.map((ruling) => `${ruling.signature} ${ruling.url}`) });
    } else if (wsdIssue) {
      audit.record("gate", "WSD_ISSUE_SEARCH", "DEGRADED", { tags: wsdIssue.tags, rulings: [] });
    }
    const saosResults = await saosFound;
    if (saosResults.length) {
      pathSections.push(saosPrefetchPrompt(saosResults, fileQuotes(saosSignatures), caseTextBudget));
      for (const result of saosResults) if (result.status === "FOUND") leadCaseLawTexts.push(`${result.signature}\n${result.text}`);
      audit.record("gate", "SAOS_TEXT_PREFETCH", saosResults.every((result) => result.status === "FOUND") ? "OK" : "DEGRADED", {
        results: saosResults.map((result) => `${result.signature}: ${result.status}${result.status === "FOUND" ? ` ${result.url}` : ` ${result.detail}`}`)
      });
    }
    // The kind of every document the user sent (court decision, pleading, contract,
    // evidence...), recognised locally from its protected text; the router chooses
    // the skill also by what the user delivers (ACTIVATION-MATRIX).
    // Every model, local ones included: Bielik and Mistral got no document kinds, no whole-
    // document check, graph, checklist or register facts while this read the hosted path only.
    // A document pasted into the message joins the case files (user 2026-12-21): kept with the case under
    // its key, its names joined to the key first; the case's pasted documents, this one too, go into the
    // fact matrices with the attached files, and their quotes are checked against them.
    const pastedNow = legalTurn && (request.privacySeed || request.caseKeyExtend) ? pastedCaseDocument(latestUserTurn(protectedQuery)) : null;
    const pastedJoined = pastedNow ? await this.inCaseKey(request, chatPrivacyVault, pastedNow.text) : null;
    if (pastedNow && pastedJoined && request.casePastedStore) {
      try {
        await request.casePastedStore.write({ documentId: pastedNow.documentId, label: pastedNow.label, text: pastedJoined.text });
      } catch (error) {
        console.error("CASE_PASTED_SAVE_FAILED", error instanceof Error ? error.message : String(error));
      }
    }
    const pastedFiles: SessionDocumentAttachment[] = [];
    if (legalTurn && request.casePastedStore && request.privacySeed) {
      try {
        for (const document of await request.casePastedStore.list()) {
          if (attachments.some((attachment) => attachment.documentId === document.documentId)) continue;
          // This message's document under the chat's symbols: they are the case key's, unless the key gave
          // a name another number meanwhile (then it joins from the next message).
          const text = document.documentId === pastedNow?.documentId ? (pastedJoined?.text === pastedNow.text ? pastedNow.text : null) : document.text;
          if (text) pastedFiles.push({ documentId: document.documentId, sharedKey: true, sourceScope: "CASE_KNOWLEDGE", title: document.label, chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text }] });
        }
      } catch (error) {
        console.error("CASE_PASTED_READ_FAILED", error instanceof Error ? error.message : String(error));
      }
      citationSources.push(...pastedFiles);
    }
    const pastedLabels = new Map(pastedFiles.map((file) => [file.documentId, file.title ?? "tekst wklejony w czacie"]));
    const matrixFiles = [...attachments, ...pastedFiles];
    const recognisedDocuments: RecognisedDocument[] =
      legalTurn
        ? attachments
            .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
            .map((attachment) => ({
              documentId: attachment.documentId,
              ...classifyDocument({
                text: attachment.chunks.map((chunk) => chunk.text).join("\n"),
                images: attachment.images?.length ?? 0
              })
            }))
            .map((document) => {
              if (documentProvenance(document) !== "ZRODLO") return document;
              const figures = sourceFigures(attachments.find((attachment) => attachment.documentId === document.documentId)!.chunks.map((chunk) => chunk.text).join("\n"));
              return figures.length ? { ...document, figures } : document;
            })
        : [];
    // A document of the user's to change or complete: the whole of it comes back, its gaps filled from the case.
    // Meant is the document sent with the message, else the letter of this conversation; passages the case
    // search found are neither ("uzupełnij dane" after a letter written in the chat went to a pozew of the files).
    const editAsked = legalTurn && (asksToEdit(pathFacts.query) || completesDocument(pathFacts.query)) && !ANALYSIS_INTENT.test(pathFacts.query);
    const sentDocuments = [
      ...recognisedDocuments.filter((document) => attachments.some((attachment) => attachment.documentId === document.documentId && attachment.selectedByUser)),
      ...(request.editedDocuments ?? [])
    ];
    const chatDocument = editAsked && !sentDocuments.length ? conversationDocument(protectedQuery) : null;
    // The letter of this conversation is changed or completed: its domain is the one the thread is in.
    const amendsThread = editAsked && !sentDocuments.length && laterTurn(request.query);
    const chatDocumentKind = chatDocument ? classifyDocument({ text: chatDocument }) : null;
    const editMaterials = sentDocuments.length ? sentDocuments : chatDocumentKind ? [chatDocumentKind] : [];
    const ownEdit =
      editAsked && !request.documentAstOutput && !request.processWorkflowContext && !request.courtWorkflowContext && !request.chronologyWorkflowContext && !request.orderedCaseWorkflowContext &&
      (editMaterials.length ? deliveredEditSkill(pathFacts.query, editMaterials) !== null : completesDocument(pathFacts.query));
    if (ownEdit) pathSections.push(editInstructions({ targets: chatDocument ? 0 : editMaterials.filter((material) => skillOfKind(material) !== null).length, completing: completesDocument(pathFacts.query) }));
    if (recognisedDocuments.length || pastedFiles.length) {
      if (recognisedDocuments.length) {
        audit.record("gate", "DOCUMENT_KINDS", "OK", {
          documents: recognisedDocuments.map((document) => `${document.documentId}:${document.kind}`)
        });
        pathSections.push(recognisedDocumentsPrompt(recognisedDocuments));
      }
      // The same person under the symbols of different documents and of the question, compared
      // locally (names never leave the computer): a live case "the acquittal concerns another person".
      {
        const tokenText = [protectedQuery, ...attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text))];
        const restoreToken = (token: string): string | null => {
          const match = /^\[(?:LMPII:D(\d{2})|PII):([A-Z_]+):(\d{4})\]$/u.exec(token);
          if (!match) return null;
          const raw = `[PII:${match[2]}:${match[3]}]`;
          const documentNumber = match[1] ? Number(match[1]) : 0;
          try {
            if (documentNumber === 0) return chatPrivacyVault.hasToken(raw) ? chatPrivacyVault.restore(raw, null).text : null;
            const documentId = aliasRegistry.documentIds()[documentNumber - 1];
            return documentId && request.restoreDocumentToken ? request.restoreDocumentToken(documentId, raw) : null;
          } catch {
            return null;
          }
        };
        const groups = samePersonGroups(personTokens(tokenText).slice(0, 400), restoreToken);
        const asked = new Set(personTokens([protectedQuery]));
        const firms = firmTokens(tokenText).slice(0, 400);
        const firmNames = [...new Set(firms.map((token) => restoreToken(token) ?? "").filter(Boolean))];
        const firmForms = firmNames.length > 1
          ? await Promise.resolve(this.personMorphology?.analyzeFirms?.(firmNames) ?? []).catch(() => [])
          : [];
        const nominatives = new Map(firmNames.map((name, index) => [name, firmForms[index]?.canonical ?? name]));
        const legend = [identityLegendPrompt(groups, asked), firmLegendPrompt(sameFirmGroups(firms, restoreToken, nominatives)), genderLegend(personTokens(tokenText), restoreToken)].filter(Boolean).join("\n\n");
        // Facts of the files on the person the question names, under any of the person's symbols.
        const userSymbols = [...new Set([...asked, ...groups.filter((group) => group.some((token) => asked.has(token))).flat()])];
        strengthKeyFacts = personKeyFacts(attachments, userSymbols);
        // The same witness in different records: statements paired by topic (witness-statements.ts).
        const groupOf = new Map<string, string>();
        groups.forEach((group) => group.forEach((token) => groupOf.set(token, group[0]!)));
        const byWitness = new Map<string, WitnessStatement[]>();
        for (const attachment of matrixFiles) {
          const text = attachment.chunks.map((chunk) => chunk.text).join("\n");
          for (const [witness, statements] of witnessStatements(attachment.documentId, attachment.chunks[0]?.index ?? 0, text)) {
            // The same witness under a symbol group, or the same name written in another transliteration.
            const key = groupOf.get(witness) ?? (/^\[/u.test(witness) ? witness : transliteratedName(witness));
            byWitness.set(key, [...(byWitness.get(key) ?? []), ...statements]);
          }
        }
        const pairs = [...byWitness.values()].some((list) => new Set(list.map((item) => item.documentId)).size > 1) || /sprzeczn|wiarygodn|zeznan/iu.test(latestUserTurn(request.query))
          ? statementPairs(byWitness)
          : [];
        // The matrix of each witness heard in two records or more: topics × records, every statement
        // of the topic in its cell; the facts of the pleading come from it (user 2026-11-16).
        const matrixGoalList: string[] = [];
        // The checked quotes of each matrix goal: its passages (not a word search that the question's
        // own words pull to one sentence for every goal, as in the V P 3/26 run).
        const goalEvidence = new Map<string, FilePassage[]>();
        // The witness matrices: their topics seed the document matrix, their rows meet the documents'.
        const witnessMatrices: Array<{ witness: string; rows: FactRow[]; topics: MatrixTopic[] }> = [];
        // Goals the pleading must take up besides the contradictions: official facts, the party's charges.
        const mandatoryGoalList: string[] = [];
        // The charges of the party's own letters: never cut by the goal limit after the official facts.
        const chargeGoalList: string[] = [];
        // Documents the witness matrix has read (its facts by document): the document matrix reads the rest.
        const witnessFactsByDocument = new Map<string, number>();
        // A model call taken in a stream: the text received so far stays when the time is up.
        // A matrix read from the case's record instead of built (task 12.3).
        const fromCaseRecord = () => {
          audit.record("gate", "FACT_MATRIX_CASE_RECORD", "OK", { detail: "macierz z zapisu sprawy" });
          step("PREPARE", "macierz faktów z zapisu sprawy (bez ponownego odczytu dokumentów)");
        };
        const streamedCall: ModelCall = async (system, user, timeoutMs) => {
          let text = "";
          let failure = "";
          const abort = new AbortController();
          const timer = setTimeout(() => {
            failure = `limit czasu ${Math.round(timeoutMs / 1000)} s (przyjęto ${text.length} znaków)`;
            abort.abort();
          }, timeoutMs);
          try {
            const result = await Promise.race([
              this.providers.stream(request.provider, {
                model: request.model,
                systemPrompt: system,
                messages: [{ role: "user" as const, content: user }],
                accountContinuity: "none",
                reasoning: "none",
                abortSignal: abort.signal,
                callbacks: { onContentDelta: (piece) => (text += piece), onRestart: () => (text = "") }
              }),
              new Promise<null>((resolve) => abort.signal.addEventListener("abort", () => resolve(null), { once: true }))
            ]);
            if (result && result.fullText.length >= text.length) text = result.fullText;
          } catch (error) {
            failure ||= `błąd: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300);
          } finally {
            clearTimeout(timer);
          }
          return { text, failure };
        };
        const dumpMatrix = (name: string, data: unknown) => {
          if (!process.env.LEX_DEBUG_FINALIZATION_DIR?.trim()) return;
          try {
            fs.writeFileSync(path.join(process.env.LEX_DEBUG_FINALIZATION_DIR.trim(), `${name}-${Date.now()}.json`), JSON.stringify(data, null, 1));
          } catch {
            // diagnostics only
          }
        };
        for (const [witness, list] of byWitness) {
          if (new Set(list.map((item) => item.documentId)).size < 2) continue;
          // First the facts described by the model (topic, attribute, value, verbatim words), every
          // quote checked in the record; word matching only when that fails.
          if (!request.model.startsWith("local/")) {
            step("PREPARE", `macierz faktów zeznań świadka etapami (${new Set(list.map((item) => item.documentId)).size} protokoły)`);
            const started = Date.now();
            const described = await this.cachedMatrix(
              `witness:${request.model}:fr2:${createHash("sha256").update(JSON.stringify(list.map((item) => [item.heading, item.text]))).digest("hex")}`,
              () => stagedFactMatrix(list, contextFocus, "witness", streamedCall, { concurrency: 3 }),
              request.caseMatrixStore,
              fromCaseRecord
            );
            dumpMatrix("fact-matrix", { witness, seconds: Math.round((Date.now() - started) / 1000), topics: described.topics, failures: described.failures, facts: described.facts.length, dropped: described.dropped });
            const factRowList = factRows(described.facts);
            if (described.facts.length >= 4 && factRowList.some((row) => row.cells.length >= 2)) {
              for (const fact of described.facts) witnessFactsByDocument.set(fact.documentId, (witnessFactsByDocument.get(fact.documentId) ?? 0) + 1);
              pathSections.push([factMatrixPrompt(witness, factRowList, described.dropped), linksPrompt([], undefined, described.open)].filter(Boolean).join("\n\n"));
              for (const item of factMatrixGoalEvidence(witness, factRowList)) {
                matrixGoalList.push(item.goal);
                goalEvidence.set(item.goal, item.evidence);
              }
              witnessMatrices.push({ witness, rows: factRowList, topics: described.topics });
              strengthKeyFacts.push(...factMatrixRequired(factRowList));
              audit.record("gate", "WITNESS_FACT_MATRIX", "OK", { witness, topics: described.topics.length, facts: described.facts.length, dropped: described.dropped, differing: factRowList.filter((row) => row.differs).length, failures: described.failures });
              continue;
            }
            audit.record("gate", "WITNESS_FACT_MATRIX", "DEGRADED", { witness, facts: described.facts.length, dropped: described.dropped, failures: described.failures });
          }
          const rows = testimonyMatrix(list);
          const prompt = testimonyMatrixPrompt(witness, rows);
          if (!prompt) continue;
          pathSections.push(prompt);
          matrixGoalList.push(...matrixGoals(witness, rows));
          // From each topic heard in both records: one statement of each record must be used or set aside.
          for (const row of rows.filter((item) => item.byRecord.length >= 2).slice(0, 4)) {
            for (const column of row.byRecord) {
              const first = column.statements[0]!;
              strengthKeyFacts.push({ documentId: first.documentId, chunkIndex: first.chunkIndex, page: 1, text: first.text });
            }
          }
          audit.record("gate", "WITNESS_TESTIMONY_MATRIX", "OK", { witness, topics: rows.length, crossRecord: rows.filter((item) => item.byRecord.length >= 2).length });
        }
        // Every document of a pleading is read (2026-11-17: "nic nie pomijamy"): the documents
        // the witness matrix did not read go to the document matrix whole, the large ones in parts, each
        // part with no fact back to the model once (fact-matrix.ts fullDocumentMatrix). The register
        // D01..DN records the kind, size, column and read state of each; a gap makes the pleading a draft.
        const matrixQuestion = latestUserTurn(request.query);
        // One document is sent to the model whole: the register and the matrix start at two, except a
        // hearing protocol (user 2026-12-20): its topics, the source of the person's knowledge and what
        // they do not remember are the matrix a pleading on one testimony needs, and later turns use it.
        const matrixRecognised: RecognisedDocument[] = [
          ...recognisedDocuments,
          ...pastedFiles.map((file) => ({ documentId: file.documentId, ...classifyDocument({ text: file.chunks[0]!.text, images: 0 }) }))
        ];
        const matrixDocuments = matrixRecognised.length >= 2 || (matrixRecognised.length === 1 && matrixRecognised[0]!.kind === "PROTOKOL_PRZESLUCHANIA");
        if (!request.model.startsWith("local/") && matrixDocuments && (isCourtPleading(matrixQuestion) || isChallenge(matrixQuestion))) {
          const textOf = (documentId: string) => matrixFiles.find((attachment) => attachment.documentId === documentId)!.chunks;
          const registerDocuments = matrixRecognised.map((document) => ({
            documentId: document.documentId,
            label: pastedLabels.get(document.documentId) ?? document.label,
            kind: document.kind,
            category: document.category as string,
            chars: textOf(document.documentId).reduce((sum, chunk) => sum + chunk.text.length, 0),
            firstChunk: textOf(document.documentId)[0]?.index ?? 0
          }));
          const challenged = isChallenge(matrixQuestion)
            ? challengedDecision(
                recognisedDocuments
                  .filter((document) => document.category === "ORZECZENIE")
                  .map((document) => ({ documentId: document.documentId, text: textOf(document.documentId).map((chunk) => chunk.text).join("\n") })),
                matrixQuestion
              )?.documentId ?? null
            : null;
          const ids = registerIds(registerDocuments);
          const witnessCoverage: MatrixCoverage[] = registerDocuments
            .filter((document) => witnessFactsByDocument.has(document.documentId))
            .map((document) => ({ record: ids.get(document.documentId)!.record, documentId: document.documentId, parts: 1, facts: witnessFactsByDocument.get(document.documentId)!, state: "READ" as const, reasons: [] }));
          const toRead = registerDocuments
            .filter((document) => !witnessFactsByDocument.has(document.documentId))
            .map((document) => ({ record: ids.get(document.documentId)!.record, documentId: document.documentId, chunks: textOf(document.documentId) }));
          const started = Date.now();
          if (toRead.length) step("PREPARE", `macierz faktów: odczyt wszystkich dokumentów (${toRead.length}), duże w częściach, równolegle`);
          const described = toRead.length
            ? await this.cachedMatrix(`documents:${request.model}:fr2:${createHash("sha256").update(JSON.stringify(toRead.map((item) => [item.record, item.chunks.map((chunk) => chunk.text)]))).digest("hex")}`, () => fullDocumentMatrix(toRead, contextFocus || matrixQuestion, streamedCall, {
                concurrency: 6,
                seedTopics: witnessMatrices.flatMap((matrix) => matrix.topics),
                onPart: (progress) =>
                  step(
                    "PREPARE",
                    progress.retry
                      ? `odczyt ${progress.part}: kontrola pokrycia (${progress.facts} faktów)`
                      : `odczyt ${progress.part}: gotowe (${progress.facts} faktów) · przeczytane ${progress.done} z ${progress.total} części, zostało ${progress.total - progress.done}`
                  )
              }), request.caseMatrixStore, fromCaseRecord)
            : { facts: [], dropped: 0, topics: [], failures: [], coverage: [] as MatrixCoverage[], open: [] };
          dumpMatrix("document-matrix", { documents: toRead.length, seconds: Math.round((Date.now() - started) / 1000), topics: described.topics, failures: described.failures, facts: described.facts.length, dropped: described.dropped, coverage: described.coverage, open: described.open, links: described.links });
          documentRegister = buildRegister(registerDocuments, [...witnessCoverage, ...described.coverage], challenged);
          const gaps = registerGaps(documentRegister);
          pathSections.push(registerPrompt(documentRegister));
          audit.record("gate", "DOCUMENT_REGISTER", gaps.length ? "DEGRADED" : "OK", {
            documents: documentRegister.length,
            read: documentRegister.length - gaps.length,
            seconds: Math.round((Date.now() - started) / 1000),
            entries: documentRegister.map((entry) => `${entry.id}:${entry.kind}:${entry.chars}:${entry.state}:${entry.facts}:${entry.column}`),
            ...(gaps.length ? { gaps: gaps.map((entry) => `${entry.id}: ${entry.reasons.join("; ")}`) } : {})
          });
          const rowList = factRows(described.facts);
          // A single strong fact of an official document on the matter (the opponent's statement in a
          // protocol) and every charge of the party's earlier letter are goals (point 4).
          const official = new Set(documentRegister.filter((entry) => officialKind(entry.kind, entry.category)).map((entry) => entry.record));
          const officialGoals = officialFactGoals(rowList, official, contextFocus || matrixQuestion, 4);
          mandatoryGoalList.push(...officialGoals.map((item) => item.goal));
          strengthKeyFacts.push(...officialGoals.map((item) => ({ documentId: item.fact.documentId, chunkIndex: item.fact.chunkIndex, page: 1, text: item.fact.quote })));
          // The party's own earlier letters only (ownLetter): a complaint the opponent's counsel filed against
          // the party is the other side's material, and a court record is nobody's letter.
          for (const entry of documentRegister.filter((item) => item.kind === "ZAWIADOMIENIE" || item.kind === "SKARGA")) {
            const text = textOf(entry.documentId).map((chunk) => chunk.text).join("\n");
            if (!ownLetter(text)) continue;
            const charges = partyCharges(text);
            pleadingCharges.push(...charges);
            chargeGoalList.push(...charges.map((charge) => chargeGoal(entry.id, charge)));
          }
          if (officialGoals.length || pleadingCharges.length) {
            audit.record("gate", "MANDATORY_GOALS", "OK", { officialFacts: officialGoals.length, charges: pleadingCharges.length });
          }
          if (described.facts.length) {
            pathSections.push(factMatrixPrompt("", rowList, described.dropped, "documents"));
            const linked = linksPrompt(described.facts, described.links, described.open);
            if (linked) pathSections.push(linked);
            pleadingLinks = { facts: described.facts, links: described.links };
            audit.record("gate", "FACT_LINKS", described.links?.claims.length ? "OK" : "DEGRADED", {
              claims: described.links?.claims.length ?? 0, conflicts: described.links?.conflicts.length ?? 0,
              unlinked: described.links ? unlinkedFacts(described.facts, described.links).length : described.facts.length, undescribed: described.open?.length ?? 0
            });
            pleadingSettle = factsToSettle(described.facts, described.links?.conflicts);
            if (pleadingSettle.length) {
              pathSections.push(settlePrompt(pleadingSettle));
              audit.record("gate", "FACTS_TO_SETTLE", "OK", { facts: pleadingSettle.length, kinds: pleadingSettle.map((item) => `${item.id}:${item.kind}`) });
            }
            const labels = new Map(documentRegister.map((entry) => [entry.documentId, `${entry.id} ${entry.kind}`]));
            for (const matrix of witnessMatrices) {
              const versus = witnessVersusDocuments(matrix.witness, matrix.rows, rowList, labels);
              if (versus) pathSections.push(versus);
            }
            if (!matrixGoalList.length) {
              for (const item of factMatrixGoalEvidence("", rowList, 4, "documents")) {
                matrixGoalList.push(item.goal);
                goalEvidence.set(item.goal, item.evidence);
              }
            }
            strengthKeyFacts.push(...factMatrixRequired(rowList, 4));
            audit.record("gate", "DOCUMENT_FACT_MATRIX", "OK", { documents: toRead.length, topics: described.topics.length, failures: described.failures, facts: described.facts.length, dropped: described.dropped, shared: rowList.filter((row) => row.cells.length >= 2).length, differing: rowList.filter((row) => row.differs).length });
          } else if (toRead.length) {
            audit.record("gate", "DOCUMENT_FACT_MATRIX", "DEGRADED", { documents: toRead.length, facts: 0, dropped: described.dropped, failures: described.failures });
          }
        }
        if (pairs.length) {
          pathSections.push(statementPairsPrompt(pairs));
          audit.record("gate", "WITNESS_STATEMENT_PAIRS", "OK", { pairs: pairs.length });
        }
        // Goals to prove first, then the record's passages for each (user 2026-11-16): the decision's
        // theses when it is challenged, the topics on which a witness's statements differ.
        const goalQuestion = latestUserTurn(request.query);
        const goalDecisions = recognisedDocuments
          .filter((document) => document.category === "ORZECZENIE")
          .map((document) => ({ documentId: document.documentId, text: attachments.find((attachment) => attachment.documentId === document.documentId)!.chunks.map((chunk) => chunk.text).join("\n") }));
        const goalDecision = isChallenge(goalQuestion) ? challengedDecision(goalDecisions, goalQuestion) : null;
        // The user's own demands first: what the question asks the pleading to prove.
        const askedGoals = questionGoals(goalQuestion);
        const timeline = questionTimeline(
          goalQuestion,
          attachments.map((attachment) => ({ documentId: attachment.documentId, text: attachment.chunks.map((chunk) => chunk.text).join("\n") }))
        );
        if (timeline) {
          pathSections.push(questionTimelinePrompt(timeline));
          audit.record("gate", "QUESTION_TIMELINE", "OK", { periods: timeline.periods.length, dates: timeline.dates.length, confirmed: [...timeline.periods, ...timeline.dates].filter((item) => item.documents.length).length });
        }
        const goals = [
          ...askedGoals,
          ...(goalDecision ? decisionTheses(goalDecision.text, 6).map((thesis) => `Odeprzeć tezę: „${thesis.text}”`) : []),
          // The party's own charges right after the theses: each is upheld or dropped with a reason.
          ...chargeGoalList.slice(0, 8),
          // One goal per topic of the matrix; the pairs' goals only without a matrix.
          ...(matrixGoalList.length ? matrixGoalList : credibilityGoals(pairs)).slice(0, 4),
          ...mandatoryGoalList.slice(0, 4),
          ...(caseSubjectGoal && isCourtPleading(goalQuestion) ? [caseSubjectGoal] : [])
        ].slice(0, 22);
        if (goals.length) {
          const kinds = new Map(recognisedDocuments.map((document) => [document.documentId, document.category as string]));
          const sections: string[] = [];
          goals.forEach((goal, index) => {
            // The goal's own words (its generic opening dropped); the question only when they find nothing.
            const topic = goal.replace(/^(?:Wykazać sprzeczność lub zmianę wersji zeznań świadka [^:]*|Rozstrzygnąć rozbieżność dokumentów[^:]*):\s*/u, "");
            const searched = issuePassages(attachments, topic, 3, kinds);
            const found = searched.length ? searched : issuePassages(attachments, `${topic}\n${contextFocus}`, 3, kinds);
            // A matrix goal's passages are its own checked quotes; a demand to show contradictions takes
            // the quotes of the matrix differences (a word search found the witness's personal data).
            const contradictions = /sprzeczn|niespójn|zmian\p{L}*\s+wersji/iu.test(goal) && !goalEvidence.has(goal) ? [...goalEvidence.values()].flatMap((list) => list.slice(0, 2)).slice(0, 6) : [];
            const own = goalEvidence.get(goal) ?? contradictions;
            const passages = own.length ? own.map((item, rank) => ({ ...item, weight: Math.max(0.5, 1 - rank * 0.05) })) : found;
            if (passages[0]) strengthKeyFacts.push(passages[0]);
            sections.push(`CEL ${index + 1}: ${goal}${passages.length ? `\n${passages.map((passage) => `  - waga ${(passage.weight ?? 0).toFixed(2).replace(".", ",")} · [[LEXDOC:${passage.documentId}:${passage.chunkIndex}]] (s. ${passage.page}) „${passage.text}”`).join("\n")}` : "\n  - (brak fragmentów akt dla tego celu: wskaż, jakiego dowodu brakuje)"}`);
          });
          pathSections.push(["# CELE DO WYKAZANIA I FRAGMENTY AKT DLA KAŻDEGO (ustalone przez aplikację)", "Najpierw cele, które pismo ma wykazać; pod każdym informacje z akt według wagi. Zanim napiszesz pismo, ustal zależności: który fakt wykazuje który cel, które fakty się wzmacniają, a które sobie przeczą (w uwagach poza pismem: tabela cel → fakty → zależność). Każdy cel albo wykaż z cytatem, albo napisz, dlaczego go nie wykazujesz.", ...sections].join("\n"));
          audit.record("gate", "GOALS_FIRST", "OK", { goals: goals.length });
        }
        if (strengthKeyFacts.length) {
          pathSections.push(
            [
              "# FAKTY Z AKT O OSOBIE Z PYTANIA (wskazane przez aplikację)",
              "Rozstrzygnięcia i zawiadomienia dotyczące użytkownika w innych dokumentach (ten sam człowiek pod innym symbolem). Wykorzystaj je albo napisz, dlaczego nie:",
              ...[...new Map(strengthKeyFacts.map((fact) => [`${fact.documentId}|${fact.text}`, fact])).values()].map((fact) => `- [[LEXDOC:${fact.documentId}:${fact.chunkIndex}]] (s. ${fact.page}) „${fact.text}”`)
            ].join("\n")
          );
        }
        if (legend) {
          pathSections.push(legend);
          audit.record("gate", "SAME_PERSON_LEGEND", "OK", { groups: groups.length });
        }
      }
      // A challenge of a decision in the files: the decision's theses, every ground tied to one.
      const challengeQuestion = latestUserTurn(request.query);
      if (isChallenge(challengeQuestion)) {
        const decisions = recognisedDocuments
          .filter((document) => document.category === "ORZECZENIE")
          .map((document) => ({ documentId: document.documentId, label: document.label, text: attachments.find((attachment) => attachment.documentId === document.documentId)!.chunks.map((chunk) => chunk.text).join("\n") }));
        const decision = challengedDecision(decisions, challengeQuestion);
        const theses = decision ? decisionTheses(decision.text) : [];
        const prompt = decision ? challengeMapPrompt(decision, theses) : "";
        if (prompt) {
          pathSections.push(prompt);
          audit.record("gate", "CHALLENGE_MAP", "OK", { decision: decision!.documentId, theses: theses.length });
        }
      }
      // A document between the parties is assessed as a whole whatever skill leads (a demand with
      // the agreement it relies on): the contract analyser's CAL-GATE goes in with it (user report
      // 2026-11-06: pkt 10 waiving all claims cancelled the employee's side of pkt 5, unseen).
      if (recognisedDocuments.some((document) => document.category === "UMOWA")) {
        const cal = markdownSection(this.readCorpus(CONTRACT_WHOLE_DOCUMENT_RESOURCE) ?? "", CONTRACT_WHOLE_DOCUMENT_HEADING);
        if (cal) {
          // Only the section: the whole SKILL.md still comes in when the analyser is the executive skill.
          audit.record("resource_read", CONTRACT_WHOLE_DOCUMENT_RESOURCE, "OK", { detail: "runtime-preload;delivered-contract;CAL-GATE" });
          pathSections.push(`# MANDATORY PATH RESOURCE: ${CONTRACT_WHOLE_DOCUMENT_RESOURCE} — ${CONTRACT_WHOLE_DOCUMENT_HEADING.replace(/^#+\s*/u, "")}\n\n${cal}`);
        }
      }
      // A demand or a pleading delivered: the checklist for a letter of the opposing party
      // (analiza-sadowa-v6, PP-1…PP-8): facts, construction, arithmetic, the provisions it
      // cites, court, sender, case law (comparison of the app with the chat, 2026-11-06).
      if (recognisedDocuments.some((document) => document.kind === "WEZWANIE" || document.category === "PISMO_PROCESOWE")) {
        const checklist = markdownSection(this.readCorpus(OPPOSING_LETTER_RESOURCE) ?? "", OPPOSING_LETTER_HEADING);
        if (checklist) {
          audit.record("resource_read", OPPOSING_LETTER_RESOURCE, "OK", { detail: "runtime-preload;delivered-letter;PP" });
          pathSections.push(`# MANDATORY PATH RESOURCE: ${OPPOSING_LETTER_RESOURCE} — ${OPPOSING_LETTER_HEADING.replace(/^#+\s*/u, "")}\n\n${checklist}`);
        }
      }
      if (recognisedDocuments.some((document) => document.category === "UMOWA")) {
        // The relation graph of each such document, read from its words: the model confirms
        // or corrects its edges instead of finding the relations alone (user report 2026-11-06).
        for (const document of recognisedDocuments.filter((item) => item.category === "UMOWA").slice(0, 3)) {
          const attachment = attachments.find((item) => item.documentId === document.documentId);
          const graph = attachment ? contractGraph(attachment.chunks.map((chunk) => chunk.text).join("\n")) : null;
          if (!graph) continue;
          audit.record("gate", "CONTRACT_GRAPH", "OK", { documentId: document.documentId, nodes: graph.nodes.length, edges: graph.edges.length });
          const whole = wholeDocument(attachment!);
          const kept = whole ? null : storedContractGraph(await request.caseMatrixStore?.read(`contract:${document.documentId}`).catch(() => null));
          // Only a part of the agreement fits this turn: the graph of the whole one stays, in the case file and here.
          const fuller = kept && kept.nodes.length > graph.nodes.length ? kept : graph;
          if (fuller === graph) await this.keepContractGraph(request.caseMatrixStore, document.documentId, document.label, graph);
          pathSections.push(contractGraphPrompt(fuller).replace("# GRAF RELACJI POSTANOWIEŃ", `# GRAF RELACJI POSTANOWIEŃ: ${document.documentId}`));
        }
      }
      const roles = replyRolesPrompt(request.query, recognisedDocuments);
      if (roles) pathSections.push(roles);
      step("PREPARE", `rozpoznane dokumenty: ${recognisedDocuments.map((document) => document.label).join(", ")}`);
    }
    // The case register (case-register.ts): participants, events and facts of the case's documents,
    // gathered turn by turn without a model call (every model, local ones too), kept encrypted with
    // the case; an ordinary question gets who is who, when, and the facts it is about.
    if (legalTurn && request.caseRegisterStore) {
      try {
        const stored = await request.caseRegisterStore.read();
        const labels = new Map(recognisedDocuments.map((document) => [document.documentId, document.label]));
        const own = attachments.filter((attachment) => attachment.sharedKey && attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE");
        let register = own.length
          ? updateRegister(stored, own.map((attachment) => ({ documentId: attachment.documentId, label: labels.get(attachment.documentId) ?? stored?.documents[attachment.documentId]?.label ?? "dokument sprawy", chunks: attachment.chunks })))
          : stored;
        let changed = own.length > 0;
        // Documents of the case no turn has attached yet join the register too, read here and not by the
        // model: the case file had no trace of an acceptance protocol the model read by itself (test 2026-12-22).
        if (request.caseFiles) {
          const files = request.caseFiles;
          const missing = (await files.listDocuments().catch(() => []))
            .filter((item) => !item.documentId.startsWith("message:") && files.sharedKey(item.documentId) && !register?.documents[item.documentId])
            .slice(0, REGISTER_FILL_DOCUMENTS);
          let room = REGISTER_FILL_CHUNKS;
          for (const item of missing) {
            const count = Math.min(item.chunks, room);
            if (count <= 0) break;
            room -= count;
            try {
              const { chunks } = await files.readChunks(item.documentId, Array.from({ length: count }, (_, index) => index + 1));
              if (!chunks.length) continue;
              const text = chunks.map((chunk) => chunk.text).join("\n");
              const document = classifyDocument({ text, images: 0 });
              register = updateRegister(register, [{ documentId: item.documentId, label: document.label, chunks }]);
              changed = true;
              const graph = document.category === "UMOWA" && count === item.chunks ? contractGraph(text) : null;
              if (graph) await this.keepContractGraph(request.caseMatrixStore, item.documentId, document.label, graph);
              audit.record("gate", "CASE_REGISTER_FILLED", "OK", { documentId: item.documentId });
            } catch (error) {
              console.error("CASE_REGISTER_FILL_FAILED", error instanceof Error ? error.message : String(error));
            }
          }
        }
        // A document pasted into the message (a protocol, a letter): its entries join the case file too
        // (user 2026-12-21), but only those whose persons the case key already knows.
        const pasted = pastedNow;
        if (pasted) {
          // Its new names joined the case key first (user 2026-12-21: the case file shows them restored);
          // without that key only the entries of persons the case already knows are kept.
          const joined = pastedJoined;
          const seed = new PseudonymizationVault(request.privacySeed);
          const read = onlyKnownPlaceholders(updateRegister(register, [{ documentId: pasted.documentId, label: pasted.label, chunks: [{ index: 0, text: joined?.text ?? pasted.text }] }]), pasted.documentId, joined?.known ?? ((token) => seed.hasToken(token)));
          const gave = [...read.events, ...read.facts, ...read.participants.flatMap((item) => item.sources)].some((item) => item.documentId === pasted.documentId);
          if (gave && JSON.stringify({ ...read, updatedAt: "" }) !== JSON.stringify({ ...(register ?? {}), updatedAt: "" })) {
            register = read;
            changed = true;
            audit.record("gate", "CASE_REGISTER_PASTED", "OK", { documentId: pasted.documentId });
          }
        }
        if (changed && register) await request.caseRegisterStore.write(register);
        // Amounts and rates of the case's documents are its facts in every turn, also when this turn read
        // only some of them ("wynagrodzenie 400 000 zł ⚠️" from an unread agreement, test 2026-12-22).
        if (register) {
          for (const key of amountKeysIn([...register.facts, ...register.events].map((item) => item.text).join("\n"))) ledger.addFactAmount(key);
        }
        const block = register ? registerBlock(register, latestUserTurn(protectedQuery), request.model.startsWith("local/") ? 2_500 : 6_000) : null;
        if (register && block) {
          pathSections.push(block);
          audit.record("gate", "CASE_REGISTER", "OK", { participants: register.participants.length, events: register.events.length, facts: register.facts.length, documents: Object.keys(register.documents).length });
          step("PREPARE", `rejestr sprawy: ${register.participants.length} uczestników, ${register.events.length} zdarzeń, ${register.facts.length} faktów`);
        }
      } catch (error) {
        audit.record("gate", "CASE_REGISTER", "DEGRADED", { detail: error instanceof Error ? error.message.slice(0, 120) : "błąd" });
      }
    }
    // The case's stored fact matrices in a turn that built none (user 2026-12-20): the rows the
    // question is about, as a map of the files; the model reads each passage again before it relies
    // on it, and the application checks the reads after the answer (MATRIX_RECALL).
    if (legalTurn && request.caseMatrixStore?.list && !pathSections.some((section) => section.startsWith("# MACIERZ FAKTÓW"))) {
      try {
        const stored = await request.caseMatrixStore.list();
        for (const item of stored) {
          const graph = item.value as { kind?: unknown; nodes?: Array<{ text?: unknown }> } | null;
          if (graph?.kind !== "CONTRACT_GRAPH" || !Array.isArray(graph.nodes)) continue;
          for (const key of amountKeysIn(graph.nodes.map((node) => String(node.text ?? "")).join("\n"))) ledger.addFactAmount(key);
        }
        const inContext = new Set(attachments.flatMap((attachment) => attachment.chunks.map((chunk) => `${attachment.documentId}:${chunk.index}`)));
        const recall = stored.length
          ? matrixRecall(stored, recallQuestion(protectedQuery), {
              continuing: isStepMessage(latestUserTurn(protectedQuery)),
              inContext: (passage) => inContext.has(`${passage.documentId}:${passage.chunkIndex}`),
              readTool: caseFileTools ? CASE_FILE_READ_TOOL : null
            })
          : null;
        if (recall) {
          pathSections.push(recall.prompt);
          matrixRecallPassages = caseFileTools ? recall.passages : [];
          step("PREPARE", `macierz faktów z akt: ${recall.rows} wierszy dotyczących pytania${matrixRecallPassages.length ? `, fragmenty do doczytania: ${matrixRecallPassages.length}` : ""}`);
        }
      } catch (error) {
        audit.record("gate", "MATRIX_RECALL", "DEGRADED", { detail: error instanceof Error ? error.message.slice(0, 120) : "błąd" });
      }
    }
    // The agreement is not in this turn's context (a later step, a trimmed conversation): the kept graph of
    // its provisions comes back, so the step works on the same relations; each point is read again before use.
    if (legalTurn && request.caseMatrixStore?.list && !request.model.startsWith("local/") && !pathSections.some((section) => section.startsWith("# GRAF RELACJI POSTANOWIEŃ")) &&
        (request.contractWorkflowContext || CONTRACT_POINT_QUESTION.test(recallQuestion(protectedQuery)))) {
      try {
        const latest = (await request.caseMatrixStore.list())
          .filter((item) => item.key.startsWith("contract:"))
          .sort((a, b) => b.at.localeCompare(a.at))[0];
        const graph = storedContractGraph(latest?.value);
        const pastedNow = classifyDocument({ text: protectedQuery, images: 0 }).category === "UMOWA";
        if (graph && !pastedNow) {
          const value = latest!.value as { documentId?: string; label?: string };
          audit.record("gate", "CONTRACT_GRAPH", "OK", { documentId: value.documentId ?? "case", nodes: graph.nodes.length, edges: graph.edges.length, detail: "from-case-file" });
          pathSections.push(
            contractGraphPrompt(graph).replace("# GRAF RELACJI POSTANOWIEŃ", `# GRAF RELACJI POSTANOWIEŃ Z AKT SPRAWY: ${value.documentId ?? value.label ?? "umowa"}`) +
              `\n\nUmowy nie ma w kontekście tej tury: to mapa zapisana wcześniej w aktach.${caseFileTools ? ` Zanim ocenisz albo zmienisz postanowienie, odczytaj jego brzmienie narzędziem ${CASE_FILE_READ_TOOL}.` : " Brzmienia postanowień nie cytuj z pamięci."}`
          );
          step("PREPARE", `graf postanowień umowy z akt sprawy: ${graph.nodes.length} punktów`);
        }
      } catch (error) {
        audit.record("gate", "CONTRACT_GRAPH", "DEGRADED", { detail: error instanceof Error ? error.message.slice(0, 120) : "błąd" });
      }
    }
    // A contract pasted into the message, not attached: the same graph of its provisions as
    // for an attached one (contract test 2026-11-07: the pasted contract got no CONTRACT_GRAPH).
    if (legalTurn && !recognisedDocuments.some((document) => document.category === "UMOWA")) {
      const pasted = classifyDocument({ text: protectedQuery, images: 0 });
      const graph = pasted.category === "UMOWA" ? contractGraph(protectedQuery) : null;
      if (graph && graph.nodes.length >= 3) {
        audit.record("gate", "CONTRACT_GRAPH", "OK", { documentId: "message", nodes: graph.nodes.length, edges: graph.edges.length });
        // Kept with the case like an attached one (user 2026-12-21), when its persons are all known to the
        // case key: a new name's placeholder would mean someone else in a later turn.
        const message = latestUserTurn(protectedQuery);
        if (request.caseMatrixStore && classifyDocument({ text: message, images: 0 }).category === "UMOWA") {
          const joined = await this.inCaseKey(request, chatPrivacyVault, message);
          const own = joined ? contractGraph(joined.text) : null;
          if (own && own.nodes.length >= 3) {
            const documentId = `message:${createHash("sha256").update(message).digest("hex").slice(0, 16)}`;
            const key = `contract:${documentId}`;
            const value = { kind: "CONTRACT_GRAPH", documentId, label: "umowa wklejona w czacie", parties: own.parties, nodes: own.nodes, edges: own.edges, year: own.year ?? null, ...this.contractFlagSources(own) };
            try {
              const kept = await request.caseMatrixStore.read(key);
              if (JSON.stringify(kept) !== JSON.stringify(value)) await request.caseMatrixStore.write(key, value);
            } catch (error) {
              console.error("CONTRACT_GRAPH_SAVE_FAILED", error instanceof Error ? error.message : String(error));
            }
          }
        }
        pathSections.push(contractGraphPrompt(graph).replace("# GRAF RELACJI POSTANOWIEŃ", "# GRAF RELACJI POSTANOWIEŃ: umowa w wiadomości"));
      }
    }
    // A firm named by its NIP or KRS in the material (an attached document or a contract
    // pasted into the message): what KRS and the VAT white list say about it, and whether the
    // document's party data agree with the register (name, seat, NIP; the NIP's check digit),
    // as checked facts under the documents' tokens (contract test 2026-11-07: the chat found
    // the KRS and NIP of both parties belonged to other firms, the app did not). The registers
    // are the ones that answer for these numbers; nothing else of the case goes out.
    if (legalTurn) {
      const registry = this.registryForms(request.model);
      const material = [
        // A symbol outside this key (a stored draft written under another one) stays a symbol here:
        // the register check reads numbers, and one unknown symbol must not end the turn.
        restoreWithReport(request.query, chatPrivacyVault).text,
        ...attachments
          .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
          .map((attachment) => restoreWithReport(attachment.chunks.map((chunk) => chunk.text).join("\n"), chatPrivacyVault).text)
      ].join("\n\n");
      const numbers = chatPrivacyVault
        .knownIdentifierValues()
        .filter((item) => item.kind === "NIP" || item.kind === "KRS")
        .map((item) => item.value)
        .slice(0, 6);
      if (registry && numbers.length) await Promise.all(numbers.map((value) => registry.forms(value).catch(() => [])));
      const facts = registry && numbers.length ? registry.facts(numbers) : [];
      const factsText = [registryFactsText(facts), registryConsistencyText(material, facts)].filter(Boolean).join("\n\n");
      const peselText = peselCheckText([protectedQuery, ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))], chatPrivacyVault);
      if (peselText) {
        audit.record("gate", "PESEL_CHECK", "OK", { numbers: peselText.split("\n").length - 2 });
        pathSections.push(peselText);
      }
      if (factsText) {
        const protectedFacts = await chatPseudonymizer.pseudonymize(factsText);
        audit.record("gate", "REGISTRY_FACTS", "OK", { firms: facts.length });
        pathSections.push(protectedFacts.text);
      }
    }
    // AUTO: a criminal question gets the qualifier up front (Karne: +kwalifikator).
    if (mandatoryModel && legalTurn && pathFacts.criminal && request.modelSelectsSkills) {
      const qualifier = qualifierResource ? this.readCorpus(qualifierResource) : null;
      if (qualifierResource && qualifier) {
        contextResources.add(qualifierResource);
        audit.record("resource_read", qualifierResource, "OK", { detail: "runtime-preload;mandatory-path;criminal-question" });
        pathSections.push(`# MANDATORY PATH RESOURCE: ${qualifierResource}\n\n${qualifier}`);
        // The qualifier is an index of parts: the part the question names comes with it, not in a
        // second round (live 2026-12-19: a Glob and a Read for part-04 on a drink-driving question).
        const [qualifierSkill, ...qualifierPath] = qualifierResource.split("/");
        const part = partFor(this.registry, qualifierSkill!, qualifierPath.join("/"), pathFacts.query);
        const partResource = part ? `${qualifierSkill}/${part.resource}` : null;
        const partText = partResource ? this.readCorpus(partResource) : null;
        if (partResource && partText) {
          contextResources.add(partResource);
          audit.record("resource_read", partResource, "OK", { detail: `runtime-preload;criminal-question;${part!.why}` });
          pathSections.push(`# MANDATORY PATH RESOURCE: ${partResource}\n\n${partText}`);
        }
      }
    }
    // A causal question about the case: the causal graph method up front, so the link is
    // examined (mechanism, evidence of each link), not read off the order of the dates.
    if (mandatoryModel && legalTurn && CAUSAL_QUESTION.test(pathFacts.query)) {
      const causal = this.readCorpus(CAUSAL_RESOURCE);
      if (causal) {
        contextResources.add(CAUSAL_RESOURCE);
        audit.record("resource_read", CAUSAL_RESOURCE, "OK", { detail: "runtime-preload;causal-question" });
        pathSections.push(`# MANDATORY PATH RESOURCE: ${CAUSAL_RESOURCE}\n\n${causal}`);
        step("SKILLS", "pytanie o związek przyczynowy: metoda grafu przyczynowego (MOD-GRAF-PRZYCZYNOWY)");
      }
    }
    // AUTO: the domain (prawo-polskie-v2 flash routing) and its act modules
    // (MAPA-AKTOW) the case points to; the model decides and reads them.
    // A checkpoint workflow's turn ("Kontynuuj"): the matter is everything the user wrote.
    const workflowTurn = Boolean(
      request.contractWorkflowContext ||
        request.processWorkflowContext ||
        request.courtWorkflowContext ||
        request.chronologyWorkflowContext ||
        request.orderedCaseWorkflowContext
    );
    // The question's own words: its domain phrases and the classifier read these, not the kinds of
    // the case's documents (live test 2026-12-18: the label "zawiadomienie … o przestępstwie" of an
    // annex made a contract clause question criminal; the documents speak through their headings).
    if (workflowTurn && request.workflowRevisionBlock) {
      pathSections.push(request.workflowRevisionBlock);
      step("SKILLS", "poprawka użytkownika: krok ścieżki wykonywany ponownie");
    }
    if (workflowTurn && request.workflowInterjectionBlock) {
      pathSections.push(request.workflowInterjectionBlock);
      step("SKILLS", "wtrącenie użytkownika między krokami ścieżki: osobny element kroku");
    }
    const questionText = workflowTurn ? withoutOutputContract(threadUserText(request.query)) : pathFacts.query;
    const caseText = [
      questionText,
      ...recognisedDocuments.map((document) => document.label)
    ].join("\n");
    corpusTools.setCaseText(caseText);
    // AUTO with a model choosing the skills: primarySkill is a placeholder (the first DR by
    // name, dr-01). A stateful workflow does not take the model-selected path, so the engine
    // read that placeholder as the matter's domain (constitutional law for an SMS evidence
    // report). The workflow gets the domain the routing phrases name, else DR-16.
    const mechanicalEnvelope = parseSkillSelectionEnvelope(request.query);
    const workflowPrimarySkill = (): string => {
      const workflowContext =
        request.guideContext || request.processWorkflowContext || request.courtWorkflowContext ||
        request.chronologyWorkflowContext || request.contractWorkflowContext || request.orderedCaseWorkflowContext;
      // Mechanical mode: the user pinned the skill, not the domain; the chat's guess at the
      // domain (word overlap with skill descriptions — "art. 415 KC" read as DR-01) gives way
      // to the act the question cites, then to a routing phrase. A domain the user picked
      // (a DR in the selection, or the domain allow-list) stays.
      const mechanical = mechanicalTurn(request) && !mechanicalEnvelope.manualSkills.some((name) => isDomainSkill(name));
      // A domain the user picked stays; the chat's own guess does not name the matter of a workflow either.
      const picked = mechanicalEnvelope.manualSkills.some((name) => isDomainSkill(name)) || mechanicalEnvelope.domainRestrictionActive;
      if (!mechanical && (!workflowContext || (!request.modelSelectsSkills && picked))) return request.primarySkill;
      // An act the matter cites ("art. 233 k.p.c." in the appeal), then a routing phrase of
      // the matter or of its thread; two shared words of an act-map row ("wyrok", "apelacja")
      // do not name the domain of a whole workflow.
      const documentText = attachments
        .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
        .map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))
        .join("\n")
        .slice(0, 30_000);
      // The act the question cites names the domain; an act a document merely mentions ("art. 158 § 1
      // k.p.c." in a hearing protocol) does not outrank the matter its heading states (user report
      // 2026-11-17: a labour-court case routed to DR-02 through the protocol's procedural article).
      const citedIn = (text: string) =>
        resolveActModulesWithChecks(this.registry, text)
          .modules.map((item) => item.skill)
          .find((skill) => isDomainSkill(skill));
      const cited = citedIn(caseText);
      const citedInDocuments = documentText.trim() ? citedIn(documentText) : undefined;
      const headings = documentHeadings(attachments);
      const phrased = (text: string) => {
        const ranked = rankDomains(this.registry, this.flashRoutes(), text);
        return (ranked.find((domain) => domain.strong) ?? ranked.find((domain) => !/^mapa aktów:/u.test(domain.matched[0] ?? "")))?.skill;
      };
      const procedural = [...this.registry.skills.keys()].find((name) => name.startsWith(domainNumber("16")));
      if (mechanical) {
        const allowed = (skill: string | undefined) =>
          skill && (!mechanicalEnvelope.domainRestrictionActive || mechanicalEnvelope.domainAllowList.includes(skill)) ? skill : undefined;
        // A court named in the question (NSA, SN, WSA) tells the procedure, not the matter:
        // "wyrok NSA ... VAT" is a tax matter. The matter's domain wins when only the court
        // name matched the other one.
        const ofMatter = (text: string, strongOnly = false) => {
          const ranked = rankDomains(this.registry, this.flashRoutes(), text).filter((domain) => allowed(domain.skill));
          const courtOnly = (domain: (typeof ranked)[number]) => domain.matched.length > 0 && domain.matched.every((phrase) => COURT_NAME.test(phrase));
          // A domain the ranking only adds by the matter's kind (no phrase matched) names nothing here.
          const named = ranked.filter((domain) => domain.matched.length > 0 && !courtOnly(domain));
          return (named.find((domain) => domain.strong) ?? (strongOnly ? undefined : named.find((domain) => !/^mapa aktów:/u.test(domain.matched[0] ?? ""))))?.skill;
        };
        // The documents of a workflow (a witness to question, an evidence file) name the
        // matter when the question does not ("Przygotuj przesłuchanie świadka Jana Nowaka").
        // A follow-up stays in the matter's domain unless it names another one outright: "wypowiedzenie" in a question
        // about a loan's notice named labour law, and the prompt's part on the domain was sent anew (live 2026-12-28).
        const thread = threadUserText(request.query);
        const later = laterTurn(request.query);
        // The message itself, not the thread: a workflow's question text holds all its messages.
        const message = withoutOutputContract(latestUserTurn(request.query));
        // The domain the earlier messages were answered in, decided message by message as it was then. Ranked as one
        // text, "Uzupełnij dane: numer zamówienia" made a tax matter of a complaint about a laptop (2026-12-30).
        const keptDomain = later ? threadDomain(earlierUserTurns(request.query).map((earlier) => withoutOutputContract(earlier)), {
          cited: (text) => allowed(citedIn(text)),
          matter: (text, strongOnly) => allowed(ofMatter(text, strongOnly))
        }) : undefined;
        if (amendsThread && keptDomain) return keptDomain;
        return (
          (later ? allowed(citedIn(message)) ?? allowed(ofMatter(message, true)) : undefined) ??
          allowed(cited) ??
          (later ? keptDomain ?? allowed(citedIn(thread)) ?? allowed(ofMatter(thread)) : undefined) ??
          allowed(ofMatter(caseText)) ??
          allowed(ofMatter(thread)) ??
          allowed(headings ? ofMatter(headings) : undefined) ??
          allowed(citedInDocuments) ??
          allowed(documentText.trim() ? ofMatter(documentText) : undefined) ??
          request.primarySkill
        );
      }
      return cited ?? workflowMatterDomain(this.registry, this.flashRoutes(), questionText, headings) ?? citedInDocuments ?? phrased(caseText) ?? procedural ?? request.primarySkill;
    };
    // MAPA-AKTOW resolved mechanically (Dz.U. number, article of a code, act or scope
    // named): those modules are loaded and required; the hint below covers the rest.
    const modulesByModel = process.env.LEX_MODULES_BY_MODEL !== "0";
    if (mandatoryModel && legalTurn) {
      const documentText = attachments
        .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
        .map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))
        .join("\n")
        .slice(0, 30_000);
      // The question by every rule; the documents only by a Dz.U. number or a code's article (a
      // "faktura VAT" or "transport" in a document is not the case's act; 2026-11-13: VAT and
      // carriage modules in a dispute over a solar installation, 37k characters in every step).
      const ofQuestion = resolveTurnActModules(this.registry, caseText, request.query);
      // The perjury caution of a hearing record names no act of the case (PERJURY_CAUTION).
      const documentActText = documentText.replace(PERJURY_CAUTION, " ");
      const ofDocuments = documentActText.trim() ? resolveActModulesWithChecks(this.registry, documentActText) : { modules: [], rejected: [] };
      const named = new Set(ofQuestion.modules.map((module) => module.resource));
      const ofDocumentsOnly = ofDocuments.modules.filter((module) => module.rule !== "NAZWA" && !named.has(module.resource));
      // Default (LEX_MODULES_BY_MODEL=0 reverts; A/B 2026-12-17: -8% cost, more verified citations): what only the case's documents point to is offered, the model
      // picks what the question needs (just-in-time context); the question's own acts stay preloaded.
      if (modulesByModel && ofDocumentsOnly.length) {
        pathSections.push(
          [
            "# MODUŁY AKTÓW DO WYBORU (wskazane przez akta sprawy, nie przez pytanie; aplikacja ich nie wczytała)",
            ...ofDocumentsOnly.map((item) => `- ${item.resource} [${item.rule}] ${item.why}`),
            "Wczytaj narzędziem korpusu tylko moduł, którego wymaga to pytanie; pozostałe pomiń."
          ].join("\n")
        );
      }
      const acts = {
        modules: [...ofQuestion.modules, ...(modulesByModel ? [] : ofDocumentsOnly)],
        rejected: [...ofQuestion.rejected, ...ofDocuments.rejected.filter((item) => !ofQuestion.rejected.some((other) => other.resource === item.resource))]
      };
      if (process.env.LEX_MODEL_CALL_LOG === "1" && acts.modules.length) {
        console.error(`ACT_MODULES:${JSON.stringify(acts.modules.map((item) => ({ resource: path.basename(item.resource), rule: item.rule, why: item.why.slice(0, 160), from: named.has(item.resource) ? "pytanie" : "dokumenty" })))}`);
      }
      if (acts.modules.length || acts.rejected.length) {
        const loaded = loadActModules(this.registry, withParts(this.registry, acts.modules, caseText), contextResources, undefined, {
          ceiling: requiredCeiling(request.model, request.modelContextTokens, request.tokenCharsPerToken),
          is: (item) => named.has(item.resource)
        });
        for (const item of loaded.loaded) {
          contextResources.add(item.resource);
          audit.record("resource_read", item.resource, "OK", { detail: `runtime-preload;act-map;${item.rule}` });
        }
        audit.record("gate", "ACT_MAP_MODULES", acts.rejected.length ? "DEGRADED" : "OK", {
          detail: [
            ...acts.modules.map((item) => `${item.skill}:${item.resource}:${item.rule}`),
            ...acts.rejected.map((item) => `ODRZUCONY:${item.resource}`)
          ].join(";"),
          ...(acts.rejected.length ? { rejected: acts.rejected.map((item) => `${item.resource} — ${item.reason}`) } : {})
        });
        if (acts.modules.length) pathSections.push(actModulesPrompt(loaded));
        if (acts.rejected.length) {
          pathSections.push(
            [
              "# MAPA-AKTOW: WIERSZ WSKAZUJE NIEWŁAŚCIWY MODUŁ (aplikacja go nie wczytała)",
              ...acts.rejected.map((item) => `- ${item.resource}: ${item.reason}`),
              "Ustal właściwy moduł z mapy dziedziny albo powiedz wprost, że go brak; zgłoś rozbieżność mapy."
            ].join("\n")
          );
        }
        step("PREPARE", `moduły aktów z mapy (mechanicznie): ${acts.modules.map((item) => path.basename(item.resource, ".md")).join(", ") || "brak"}`);
      }
    }
    // The domain the application settled (strong: its act modules preloaded); the facade's phrase table is then a pointer.
    let domainSettled = false;
    if (mandatoryModel && legalTurn && request.modelSelectsSkills) {
      // A follow-up naming no domain of its own keeps the domain of the thread.
      // The question's domains, and the matter the documents' headings state (court, division, subject
      // of the case: "Wydział Pracy … o wynagrodzenie" is labour law whatever the question's words).
      const headingText = documentHeadings(attachments);
      const statedDomains = headingText ? rankDomains(this.registry, this.flashRoutes(), headingText).filter((domain) => domain.strong) : [];
      const simpleLetter = requestIntent(requestOf(questionText), (skill) => this.registry.skills.has(skill))?.primary === "pisma-proste-v2";
      const headingDomains = simpleLetter ? letterHeadingDomains(statedDomains) : statedDomains;
      const plainQuestion = rankDomains(this.registry, this.flashRoutes(), questionText);
      // Routing by meaning (semantic-routing.ts) where no strong phrase settles the domain; a follow-up
      // naming no domain keeps the thread's (below), not the domain of its own few words.
      // The domain an earlier message of the thread settled, the latest first. The chat always sends the message apart
      // (auxiliaryText), so this never applied there: "A od kiedy odsetki?" lost the matter's domain (2026-12-29).
      const threadDomains = laterTurn(request.query)
        ? earlierUserTurns(request.query)
            .map((earlier) => withoutOutputContract(earlier))
            .filter((earlier, index, all) => index === all.length - 1 || !amendsDocument(earlier))
            .map((earlier) => orderTurnDomains(this.registry, earlier, [], rankDomains(this.registry, this.flashRoutes(), earlier)))
            .filter((ranked) => ranked[0]?.strong || (amendsThread && ranked.length > 0))
            .sort((a, b) => Number(Boolean(b[0]?.strong)) - Number(Boolean(a[0]?.strong)))[0] ?? []
        : [];
      const keepsDomain = amendsThread && threadDomains.length > 0;
      const followUp = keepsDomain || (!plainQuestion.length && !headingDomains.length && laterTurn(request.query) && (!request.auxiliaryText || threadDomains.length > 0));
      // Asked also where a strong phrase settles it: the phrases and the vote agreeing are right in 97%, disagreeing in
      // 58% (2026-12-24, 547 strong questions of routing-dr-50): then the arbiter below decides.
      // In a language of the chosen country's acts (Rwanda: English, French, Kinyarwanda) the acts themselves vote.
      const ownLanguage = followUp ? null : statuteRouting(nationalLawStore(), questionText);
      const meaning = followUp ? null : ownLanguage ?? (await semanticRouting(questionText));
      const questionDomains = meaning ? rankDomains(this.registry, this.flashRoutes(), questionText, 2, meaning.domains, Boolean(ownLanguage)) : plainQuestion;
      if (meaning) audit.record("gate", "SEMANTIC_ROUTING", "OK", { detail: Object.entries(meaning.domains).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([code, value]) => `${code}:${value.toFixed(2)}`).join(";") });
      // With the documents naming the matter, a domain the question names only through an act map's
      // word ("rozprawa", "dowody" -> KPA, "protokół" -> KW) is no second matter (live test
      // 2026-11-27: a civil construction case listed administrative and petty-offence law).
      const ownDomains = orderTurnDomains(this.registry, caseText, headingDomains, questionDomains);
      if (process.env.LEX_MODEL_CALL_LOG === "1") {
        const brief = (list: Array<{ skill: string; strong: boolean; matched: string[] }>) => list.map((domain) => `${domain.skill.slice(0, 5)}${domain.strong ? "!" : ""}(${domain.matched.slice(0, 2).join(",")})`).join(" ");
        console.error(`DOMAIN_TRACE:headings=${brief(headingDomains)};phrases=${brief(plainQuestion)};question=${brief(questionDomains)};own=${brief(ownDomains)};later=${laterTurn(request.query)}`);
      }
      // A message naming nothing strongly stays in the thread's domain when its own words or the vote point there or
      // nowhere; pointing elsewhere it goes the usual way.
      const votedDomain = meaning ? Object.entries(meaning.domains).sort((a, b) => b[1] - a[1])[0]?.[0] : undefined;
      const threadFirst = threadDomains[0]?.skill;
      const inThread = keepsDomain ||
        Boolean(threadFirst) &&
        !headingDomains.length &&
        !ownDomains.some((domain) => domain.strong) &&
        (!ownDomains.length || ownDomains[0]!.skill === threadFirst || (votedDomain !== undefined && threadFirst!.startsWith(`${votedDomain}-`)));
      let domains: Array<{ skill: string; matched: string[]; modules: DomainModule[]; strong: boolean }> =
        inThread
          ? threadDomains.map((domain) => {
              // What the new question's words suggest is listed besides the matter's own modules.
              const suggested = ownDomains.find((own) => own.skill === domain.skill)?.modules ?? [];
              return { ...domain, modules: [...domain.modules, ...suggested.filter((module) => !domain.modules.some((other) => other.resource === module.resource))] };
            })
          : ownDomains.length || request.auxiliaryText || !laterTurn(request.query)
          ? ownDomains
          : rankDomains(this.registry, this.flashRoutes(), [threadUserText(request.query), caseText].join("\n"));
      // A borderline vote (two best domains within BORDERLINE_MARGIN) or a vote naming another first domain
      // than the rules, with no strong phrase or heading:
      // the same model (Settings) chooses, the up to three candidates first, reading the descriptions, act
      // maps and boundary rules, and may name another domain (domain-fallback.ts: 66.8% -> 91.1% on the
      // borderline questions, measured blind).
      const strongFirst = domains[0]?.strong ? domains[0] : null;
      const voted = votedDomain;
      const contradicted = Boolean(!inThread && strongFirst && voted && plainQuestion[0]?.skill === strongFirst.skill && voted !== strongFirst.skill.slice(0, 5) && !strongFirst.matched.includes("przepis powołany w pytaniu"));
      const candidates = meaning && !headingDomains.length && (!strongFirst || contradicted)
        ? borderlineCandidates(meaning.domains, domains.map((domain) => domain.skill))
        : null;
      let arbitrated = false;
      const arbiterTarget = candidates ? domainFallbackTarget(domainFallbackChoice(), { provider: request.provider, model: request.model }) : null;
      if (candidates && arbiterTarget) {
        const arbiter = await arbitrateDomains(this.providers, this.registry, arbiterTarget, protectedAuxiliaryText ?? latestUserTurn(protectedQuery), candidates);
        audit.record("gate", "DOMAIN_ARBITER", arbiter.domains.length ? "OK" : "DEGRADED", {
          detail: `${arbiterTarget.model}:${candidates.join(",")}->${arbiter.domains.map((skill) => skill.slice(0, 5)).join(",") || "brak"}${arbiter.error ? `;${arbiter.error}` : ""}`
        });
        if (arbiter.domains.length) {
          arbitrated = true;
          domains = arbiter.domains.map((skill) => {
            const known = domains.find((domain) => domain.skill === skill);
            return {
              skill,
              matched: [...(known?.matched ?? []), `rozstrzygnięcie granicy dziedzin (${arbiterTarget.model})`],
              modules: known?.modules.length ? known.modules : suggestDomainModules(this.registry, skill, caseText),
              // The strong phrase the arbiter confirmed stays settled.
              strong: Boolean(strongFirst && strongFirst.skill === skill && arbiter.domains[0] === skill)
            };
          });
          step("PREPARE", `granica dziedzin: ${arbiter.domains.map((skill) => skill.slice(0, 5)).join(", ")}`);
        }
      }
      // Without the arbiter (switched off or no answer) the contradicted phrase settles nothing: both domains go to the answering
      // model, which confirms one and reads its modules itself.
      if (contradicted && domains[0]?.strong && !arbitrated) {
        const other = [...this.registry.skills.keys()].find((name) => isDomainSkill(name) && name.startsWith(`${voted}-`));
        const own = domains.find((domain) => domain.skill === other);
        const second = other ? [{ skill: other, matched: ["podobne sprawy", ...(own?.matched ?? [])], modules: own?.modules.length ? own.modules : suggestDomainModules(this.registry, other, caseText), strong: false }] : [];
        domains = [{ ...domains[0], strong: false }, ...second, ...domains.slice(1).filter((domain) => domain.skill !== other)];
      }
      // No phrase and no act map named a domain: the optional fallback model (Settings)
      // names it from the domains' descriptions, on the pseudonymized question only.
      const fallbackTarget = domains.length || isNonLegalMessage(request.query, this.flashRoutes())
        ? null
        : domainFallbackTarget(domainFallbackChoice(), { provider: request.provider, model: request.model });
      if (fallbackTarget) {
        const fallback = await fallbackDomains(this.providers, this.registry, fallbackTarget, protectedAuxiliaryText ?? latestUserTurn(protectedQuery));
        audit.record("gate", "DOMAIN_FALLBACK", fallback.domains.length ? "OK" : "DEGRADED", {
          detail: `${fallbackTarget.model}:${fallback.domains.join(",") || "brak"}${fallback.error ? `;${fallback.error}` : ""}`
        });
        domains = fallback.domains.map((skill) => ({
          skill,
          matched: [`model zapasowy routingu (${fallbackTarget.model})`],
          modules: suggestDomainModules(this.registry, skill, caseText),
          strong: false
        }));
        step("PREPARE", `model zapasowy routingu: ${fallback.domains.join(", ") || "brak dziedziny"}`);
      }
      // The case-law bases of these domains first (domain-sources.ts); no domain: all of them.
      enterSourceScope(domains.map((domain) => domain.skill));
      if (process.env.LEX_MODEL_CALL_LOG === "1" && domains.length) {
        console.error(`DOMAIN_MODULES:${JSON.stringify(domains.map((domain) => ({ skill: domain.skill, strong: domain.strong, matched: domain.matched.slice(0, 3), modules: domain.modules.map((module) => `${path.basename(module.resource)} <- ${module.why.slice(0, 120)} [${(module.matched ?? []).join(",")}]`) })))}`);
      }
      if (domains.length) {
        audit.record("gate", "DOMAIN_HINT", "OK", {
          detail: domains.map((domain) => `${domain.skill}:${domain.modules.map((module) => module.resource).join(",")}`).join(";")
        });
        const primaryDomain = domains[0]!;
        domainSettled = primaryDomain.strong;
        const primary = primaryDomain.strong
          ? loadActModules(
              this.registry,
              // An index module with the part of its package the case needs (module-parts.ts).
              withParts(
                this.registry,
                primaryDomain.modules
                  // Hybrid: a module the domain's own phrase names ("umowa o pracę" -> KP) is read for the model;
                  // one an incidental word ranked is listed and left to the model.
                  .filter((module) => !modulesByModel || !module.why.startsWith("MAPA-AKTOW:") || signalModules(primaryDomain, this.registry).includes(module))
                  .map((module) => ({ skill: primaryDomain.skill, resource: module.resource, rule: "NAZWA" as const, why: module.why })),
                caseText
              ),
              contextResources,
              PRIMARY_DOMAIN_MODULES_BUDGET_CHARS
            )
          : { loaded: [], toRead: [] };
        for (const item of primary.loaded) {
          contextResources.add(item.resource);
          audit.record("resource_read", item.resource, "OK", { detail: "runtime-preload;domain-hint;primary-domain" });
        }
        pathSections.push(domainHintPrompt(domains, new Set(primary.loaded.map((item) => item.resource)), modulesByModel));
        // The settled domain's SKILL.md (its module index, domain-register.ts) goes with the prompt:
        // the model read it every time, one whole round more (user 2026-12-11: ~70 000 tokens a round
        // against ~4 000 for the index). On doubt the model reads the domain it settles itself.
        // A doubtful first domain named by a phrase or the classifier: its index goes in too, marked as
        // doubtful (live test 2026-12-18: on a weak DR-02 / DR-09 the model read no domain skill at all).
        const domainIndexed = primaryDomain.strong || (modulesByModel && primaryDomain.matched.some((phrase) => !phrase.startsWith("mapa aktów:")));
        const domainRecord = domainIndexed && process.env.LEX_DR_ON_DEMAND !== "0" && process.env.LEX_COMPACT_INSTRUCTIONS !== "0"
          ? this.registry.get(primaryDomain.skill)
          : undefined;
        const domainEntry = domainRecord ? `${path.basename(domainRecord.directory)}/SKILL.md` : "";
        if (domainRecord && fs.existsSync(domainRecord.skillFile) && !contextResources.has(domainEntry)) {
          const view = domainSkillForModel(fs.readFileSync(domainRecord.skillFile, "utf8"), domainRecord.name, caseText);
          corpusTools.recordPreloaded(domainEntry);
          contextResources.add(domainEntry);
          audit.record("resource_read", domainEntry, "OK", { detail: `runtime-preload;${primaryDomain.strong ? "domain-settled" : "domain-doubtful"}` });
          pathSections.push(
            primaryDomain.strong
              ? `# SKILL DZIEDZINY SPRAWY: ${domainEntry} (dziedzina ustalona przez aplikację; wczytany za ciebie — nie czytaj go ponownie)\n\n${view.text}`
              : `# SKILL DZIEDZINY SPRAWY (NIEPEWNA): ${domainEntry} (wskazana przez routing, nie ustalona; wczytany za ciebie — jeśli sprawa należy do innej dziedziny, powiedz to i wczytaj jej SKILL.md)\n\n${view.text}`
          );
          step("PREPARE", `SKILL.md dziedziny wczytany: ${domainRecord.name}`);
        }
        if (primary.loaded.length) {
          pathSections.push(
            [
              "# MODUŁY AKTU DZIEDZINY SPRAWY (wskazane przez aplikację i wczytane za ciebie — nie czytaj ich ponownie)",
              ...primary.loaded.map((item) => `## ${item.resource} (${item.why})\n\n${item.content}`)
            ].join("\n\n")
          );
          step("PREPARE", `moduły aktu dziedziny wczytane: ${primary.loaded.map((item) => path.basename(item.resource, ".md")).join(", ")}`);
        }
        step("PREPARE", `dziedzina wg routingu błyskawicznego: ${domains.map((domain) => domain.skill).join(", ")}`);
        // A second domain the case's kind or its own phrase names: its act module goes in
        // with the prompt, not as one more round of the model (the whole context again).
        const secondary = loadActModules(
          this.registry,
          domains
            .slice(1)
            .map((domain) => ({ domain, module: !domain.strong ? undefined : modulesByModel ? signalModules(domain, this.registry)[0] : signalModule(domain) }))
            .flatMap(({ domain, module }) =>
              module ? withParts(this.registry, [{ skill: domain.skill, resource: module.resource, rule: "NAZWA" as const, why: module.why }], caseText) : []
            ),
          contextResources,
          SECONDARY_DOMAIN_MODULES_BUDGET_CHARS
        );
        for (const item of secondary.loaded) {
          contextResources.add(item.resource);
          audit.record("resource_read", item.resource, "OK", { detail: "runtime-preload;domain-hint;secondary-domain" });
        }
        if (secondary.loaded.length) {
          pathSections.push(
            [
              "# MODUŁ AKTU DZIEDZINY WTÓRNEJ (wskazówka routingu; aplikacja wczytała go za ciebie — nie czytaj go ponownie)",
              ...secondary.loaded.map((item) => `## ${item.resource} (${item.why})\n\n${item.content}`)
            ].join("\n\n")
          );
          step("PREPARE", `moduł dziedziny wtórnej wczytany: ${secondary.loaded.map((item) => path.basename(item.resource, ".md")).join(", ")}`);
        }
      }
    }
    // Sections the skill's author marked as executed by the application go to the
    // model as a one-line reference (skill-sections.ts); the audit names them.
    // KROK 7 is the application's only where it appends the canonical text after the
    // gates (free-text answer of any model, a local one included — Bielik left it out when
    // asked to write it itself; not a report or a pipeline document).
    const appendsDisclaimer =
      !request.documentAstOutput &&
      !request.processWorkflowContext &&
      !/^raport-/u.test(request.primarySkill);
    const inactiveComponents = new Set([
      ...(appendsDisclaimer ? [] : ["DISCLAIMER"]),
      // show_widget (with template data) exists for every model except a local one.
      ...(request.model.startsWith("local/") ? ["WIDGET-DANE", "WIDGET-HOST"] : []),
      // Router entry PAKIET-PL2: without prawo-polskie-moduly-v1 in the corpus the model gets the
      // section whole and shows the warning with the instructions.
      ...(this.registry.get("prawo-polskie-moduly-v1") ? [] : ["PAKIET-PL2"])
    ]);
    // Stages of the skill reached in this thread (sections marked lex:wczytaj-gdy).
    const stages = reachedStages(request.query);
    if (laterWorkflowStep(request)) stages.add("KOLEJNA-TURA");
    // Mechanical mode: the user chose the executive skill and the application the domain,
    // so the router's routing sections (lex:wykonuje-aplikacja: ROUTING) go as a reference;
    // its mandatory core, gates and self-check stay whole.
    const optInComponents = new Set(instructionOptIn(request));
    // Prompt cache: the stage sections of these resources go after the cached prefix.
    const stageTail = { reached: stages, sections: [] as string[] };
    const forModel = (resource: string, content: string): string => {
      const result = compactForModel(content, undefined, inactiveComponents, stages, optInComponents, stageTail);
      if (result.compacted.length) {
        audit.record("gate", "SECTIONS_EXECUTED_BY_APP", "OK", {
          resource,
          sections: result.compacted.map((item) => `${item.component}:${item.heading}`),
          chars: result.compacted.reduce((sum, item) => sum + item.chars, 0)
        });
      }
      return result.text;
    };
    // PROFIL-LEKKI: a mandatory resource the application could not read is named to the
    // model before it answers and in the answer (⛔ TRYB ZDEGRADOWANY), never silently replaced by memory.
    const unreadableResources: string[] = [];
    const deferredToCheckpoint = new Map<string, string>();
    const jurisdiction = legalTurn ? activeJurisdiction(this.registry.root) : null;
    const jurisdictionNotice = jurisdiction ? jurisdictionDegradedNotice(jurisdictionStatus(jurisdiction)) : null;
    if (mandatoryModel && legalTurn) {
      // A step of the pleading pipeline: a gate another checkpoint reads (MOD-SKAN at CP-1c-skan,
      // PRE-W2 at CP-PRE-W2, HYBRID-VALIDATION at CP-AUDYT) waits for its step instead of riding on
      // every step (2026-11-13: ~250k characters of gates in each step's prompt).
      const pipelineCheckpoint = request.processWorkflowContext?.checkpoint;
      const preloaded = preloadForTurn(mandatoryModel, { ...pathFacts, profile }).filter((resource) => {
        if (contextResources.has(resource)) return false;
        // Every checkpoint's file stays out of the shared prefix (the prompt cache holds one prefix for all
        // steps): the current step gets its own files in the checkpoint's part, the others wait for theirs.
        // PROFIL-LEKKI orders the resources to read; in a pipeline step the application has loaded them.
        if (pipelineCheckpoint && /prawny-router-v3\/references\/PROFIL-LEKKI\.md$/u.test(resource)) {
          deferredToCheckpoint.set(canonicalPath(resource), "kolejność i dobór zasobów kroku potoku pisma ustaliła aplikacja");
          return false;
        }
        if (pipelineCheckpoint && checkpointOwned(resource)) {
          deferredToCheckpoint.set(
            canonicalPath(resource),
            checkpointsReading(resource).includes(pipelineCheckpoint)
              ? `wczytany przez aplikację w części punktu kontrolnego ${pipelineCheckpoint}`
              : `wczytywany przez aplikację w punkcie ${checkpointsReading(resource).join(", ")} potoku pisma (nie w tym kroku)`
          );
          return false;
        }
        return true;
      });
      for (const resource of preloaded) {
        const content = this.readCorpus(resource);
        if (!content) {
          audit.record("resource_read", resource, "BLOCKED", { detail: "runtime-preload;mandatory-path;missing" });
          unreadableResources.push(resource);
          continue;
        }
        contextResources.add(resource);
        audit.record("resource_read", resource, "OK", { detail: "runtime-preload;mandatory-path", profile });
        // The router in a pipeline step: its rules (always loaded, the user's preferences, the
        // overriding rules, the self-check); its routing tables and main sequence are the application's
        // there (the route and the step are set).
        const body = pipelineCheckpoint && /^prawny-router-v3\/SKILL\.md$/u.test(resource) ? routerRulesOnly(content) : content;
        pathSections.push(`# MANDATORY PATH RESOURCE: ${resource}\n\n${forModel(resource, body)}`);
      }
      if (unreadableResources.length) {
        pathSections.push(
          [
            "# ⛔ TRYB ZDEGRADOWANY — ZASOBY NIEWCZYTANE (ustalone przez aplikację)",
            `Aplikacja nie wczytała: ${unreadableResources.join(", ")}.`,
            "Nie odtwarzaj ich reguł z pamięci. Wskaż w odpowiedzi, której kontroli z tych zasobów nie wykonano."
          ].join("\n")
        );
      }
      // The chosen jurisdiction without an application provider for some component (jurisdiction.ts):
      // named to the model and in the answer, never served by another country's component.
      if (jurisdictionNotice) pathSections.push(`# ⛔ TRYB ZDEGRADOWANY — JURYSDYKCJA (ustalone przez aplikację)\n${jurisdictionNotice}`);
      step("SKILLS", `ścieżka obowiązkowa: profil ${profile === "PELNY" ? "PEŁNY" : "LEKKI"}, wczytano ${preloaded.length - unreadableResources.length} plików`);
      pathSections.unshift(mandatoryPathInstructions(mandatoryModel, profile, [...contextResources]));
    }
    // AUTO: the task type from the router's table [1]–[11] names the executive skill
    // the router requires; the app loads it in full with its contract (mechanically,
    // as in the mechanical mode) instead of leaving the choice to the model.
    // Mechanical mode: the user pinned the executive skill. A request the activation matrix
    // gives to another skill ("napisz pozew" with the simple letter or the statute analysis
    // pinned) is not dropped: a pleading asked of pisma-proste-v2 gets its M7 escalation
    // (offered by the application even when the model writes the letter anyway), any other
    // one a "next stage" choice under the answer. The pinned skill still answers this turn.
    let mechanicalTask: TaskDecision | null = null;
    if (mechanicalTurn(request) && legalTurn) {
      const pinned = parseSkillSelectionEnvelope(request.query).manualSkills.filter((name) => !isDomainSkill(name));
      const letters = { skill: "pisma-proste-v2", entries: schemaCatalog(this.registry, "pisma-proste-v2") };
      const decided = decideTask(this.taskRoutes(), this.activationMatrix(), taskQuery, [...recognisedDocuments], this.redactionTest(), letters);
      // The request itself (without the delivered files' own rows) asks the pinned skill's work:
      // a contract in the files of "przygotuj pozew" is the pleading's material, not a task.
      const asked = decideTask(this.taskRoutes(), this.activationMatrix(), taskQuery, [], this.redactionTest(), letters);
      if (decided && pinned.length && !pinned.includes(decided.primary) && !(asked && pinned.includes(asked.primary)) && this.registry.get(decided.primary)) {
        mechanicalTask = decided;
      }
    }
    const appEscalation: SkillSwitchOffer | null =
      mechanicalTask?.primary === "pisma-procesowe-v3" && parseSkillSelectionEnvelope(request.query).manualSkills.includes("pisma-proste-v2")
        ? { from: "pisma-proste-v2", to: "pisma-procesowe-v3", direction: "ESCALATION", reason: `rozpoznanie aplikacji — ${mechanicalTask.reason}` }
        : null;
    if (appEscalation) {
      pathSections.push(
        [
          "# ROZPOZNANIE APLIKACJI: PISMO PROCESOWE (M7-eskalacja)",
          `Aplikacja (macierz aktywacji) rozpoznała pismo procesowe: ${mechanicalTask!.reason}.`,
          "Nie pisz pisma w tym wątku. Napisz komunikat M7: „ESKALACJA DO pisma-procesowe-v3” i linię „Przyczyna: …”, a potem zapytaj, czy przełączyć wątek; aplikacja zaproponuje przełączenie."
        ].join("\n")
      );
    } else if (mechanicalTask) {
      pathSections.push(
        `# ROZPOZNANIE APLIKACJI: KOLEJNY ETAP\nCzęść prośby należy do ${mechanicalTask.primary} (${mechanicalTask.reason}). Odpowiedz w ramach przypiętego skilla; aplikacja zaproponuje użytkownikowi przejście do ${mechanicalTask.primary} pod odpowiedzią. Nie wykonuj tej części ani jej nie symuluj.`
      );
    }
    let taskRoute: TaskDecision | null = null;
    let routingMaterials: Array<{ category: string; evidence: boolean; label: string; kind?: string }> = [];
    if (
      mandatoryModel &&
      legalTurn &&
      request.modelSelectsSkills &&
      !request.guideContext &&
      !request.processWorkflowContext &&
      !request.courtWorkflowContext &&
      !request.chronologyWorkflowContext &&
      !request.contractWorkflowContext &&
      !request.orderedCaseWorkflowContext
    ) {
      // ACTIVATION-MATRIX first (phrases and delivered materials), then the
      // router table [1]–[11] on the question and the documents' kinds.
      // The matter's own files (case search on) count as delivered case files for a
      // request to analyse the matter ("całościowa analiza sprawy").
      const materials = [
        ...(editAsked && editMaterials.length ? editMaterials : recognisedDocuments),
        ...(request.caseFiles && !recognisedDocuments.length && ANALYSIS_INTENT.test(pathFacts.query)
          ? [{ category: "AKTA", evidence: false, label: "akta sprawy" }]
          : [])
      ];
      routingMaterials = materials;
      taskRoute = decideTask(this.taskRoutes(), this.activationMatrix(), taskQuery, materials, this.redactionTest(), {
        skill: "pisma-proste-v2",
        entries: schemaCatalog(this.registry, "pisma-proste-v2")
      });
      // A short follow-up with no task of its own ("ok, robisz to.", "tak, szukaj dalej")
      // continues the thread's last routed request instead of dropping its executive skill.
      if (!taskRoute && !materials.length && pathFacts.query.trim().length <= FOLLOW_UP_MAX_CHARS) {
        for (const earlier of earlierUserTurns(request.query).slice(0, 3)) {
          const inherited = decideTask(this.taskRoutes(), this.activationMatrix(), withoutOutputContract(earlier), [], this.redactionTest(), {
            skill: "pisma-proste-v2",
            entries: schemaCatalog(this.registry, "pisma-proste-v2")
          });
          if (inherited) {
            taskRoute = { ...inherited, reason: `kontynuacja wątku (${inherited.reason})` };
            break;
          }
        }
      }
      // "Popraw to pismo" with no kind named and no earlier work: the letters' skill asks for the text
      // (and hands a pleading over), instead of an answer past every skill.
      if (!taskRoute && !materials.length && genericEdit(taskQuery) && this.registry.get("pisma-proste-v2")) {
        taskRoute = { source: "ROUTER", primary: "pisma-proste-v2", then: null, reason: "prośba użytkownika: zmiana pisma bez wskazania rodzaju" };
      }
      // A short question or an opinion asked for ("co sądzisz o…", "jaki jest termin na
      // apelację?"): no executive skill leads it, also with the matter's files (the light form).
      // A question about a delivered document ("Co mam zrobić z tym?" + a judgment, "Czy mogę podpisać
      // tę umowę?"), case law, a letter and the named outputs keep their skill; an opinion and a short
      // question routed only by the evidence or witness skill go without it.
      const lightable =
        taskRoute &&
        // An opinion asked for ("co o tym myślisz?" with a delivered letter, "jakie jest Twoje zdanie?")
        // goes in the simple form whatever skill the files point to (user 2026-11-21).
        (opinionAsked(pathFacts.query) ||
          (!/^(?:pisma-|orzeczenia-|analizator-umow|analizator-przepisow|chronologia-|raport-)/u.test(taskRoute.primary) &&
            (taskRoute.primary === "analizator-dowodow-v3" || taskRoute.primary === "przesluchanie-swiadkow-v2-min90")));
      if (taskRoute && lightable && !taskRoute.reason.startsWith("kontynuacja") && simpleFormQuestion(pathFacts.query)) {
        audit.record("gate", "SIMPLE_FORM_QUESTION", "OK", { detail: `skipped=${taskRoute.primary}` });
        step("SKILLS", "pytanie w prostej formie: odpowiedź bez procedury skilla wykonawczego");
        taskRoute = null;
      }
      // Ambiguous by the patterns (a pleading named without a drafting verb, material and words
      // pointing to different skills, a short question at an executive skill): one short call of
      // the turn's model decides (task 05); a local model or a failure keeps the patterns.
      // Routing by the local model (Settings): its decision replaces the patterns' for this turn.
      // An edit of a named kind of document is settled by the document.
      const editSettled = !materials.length && /zmiana (?:dokumentu nazwanego|pisma bez)/u.test(taskRoute?.reason ?? "");
      if (request.modelRoute && !taskRoute?.reason.startsWith("kontynuacja")) {
        const byModel = request.modelRoute;
        const who = "routing Bielika";
        audit.record("gate", "ROUTING_MODEL", "OK", { detail: `by=${byModel.by ?? "BIELIK"};model=${byModel.skill ?? "PROSTA"};pipeline=${byModel.pipeline ?? "-"};patterns=${taskRoute?.primary ?? "PROSTA"}` });
        if (byModel.form === "PROSTA") {
          if (taskRoute) step("SKILLS", `${who}: pytanie w prostej formie (wzorce: ${taskRoute.primary})`);
          taskRoute = null;
        } else if (byModel.skill && this.registry.get(byModel.skill)) {
          if (byModel.skill !== taskRoute?.primary) step("SKILLS", `${who}: ${byModel.skill} (wzorce: ${taskRoute?.primary ?? "prosta forma"})`);
          taskRoute = { source: "ROUTER", primary: byModel.skill, then: null, reason: "routing modelu lokalnego (Bielik)" };
        }
      } else if (!request.model.startsWith("local/") && !editSettled && !taskRoute?.reason.startsWith("kontynuacja")) {
        // What the words alone ask for, by the explicit intents only ("przygotuj pytania do
        // świadka", "napisz pozew"); a vague question ("co mam zrobić?") names no skill.
        // Without what is asked besides the letter: "Podaj też, do kiedy trzeba je złożyć" read as a question about a
        // deadline and sent a motion of the simple catalogue to the classifier, then to the pleading (live 2026-12-27).
        const wordsOnly = materials.length ? (requestIntent(requestOf(taskQuery), (skill) => Boolean(this.registry.get(skill)))?.primary ?? null) : null;
        const ambiguity = routeAmbiguity({
          question: pathFacts.query,
          decided: taskRoute?.primary ?? null,
          wordsOnly,
          simpleForm: simpleFormQuestion(pathFacts.query)
        });
        if (ambiguity) {
          const classified = await classifyRoute(
            this.providers,
            { provider: request.provider, model: request.model },
            latestUserTurn(protectedQuery),
            materials.map((item) => item.label)
          );
          const byModel = classified.choice ? (classified.choice.form === "PROSTA" ? "PROSTA" : classified.choice.skill!) : null;
          audit.record("gate", "ROUTING_CLASSIFIER", classified.choice ? "OK" : "DEGRADED", {
            detail: `reason=${ambiguity};patterns=${taskRoute?.primary ?? "PROSTA"};model=${byModel ?? "brak"}${classified.cached ? ";cached" : ""}${classified.error ? `;${classified.error}` : ""}`
          });
          if (classified.choice?.form === "PROSTA" && taskRoute) {
            step("SKILLS", `klasyfikacja modelu: pytanie w prostej formie (wzorce: ${taskRoute.primary})`);
            taskRoute = null;
          } else if (classified.choice?.skill && classified.choice.skill !== taskRoute?.primary && this.registry.get(classified.choice.skill)) {
            step("SKILLS", `klasyfikacja modelu: ${classified.choice.skill} (wzorce: ${taskRoute?.primary ?? "prosta forma"})`);
            taskRoute = { source: "ROUTER", primary: classified.choice.skill, then: null, reason: `klasyfikacja modelu (${ambiguity})` };
          }
        }
      }
      const record = taskRoute ? this.registry.get(taskRoute.primary) : undefined;
      if (taskRoute && record) {
        const skill = record.name;
        const text = fs.readFileSync(record.skillFile, "utf8");
        corpusTools.recordPreloaded(`${path.basename(record.directory)}/SKILL.md`);
        contextResources.add(`${path.basename(record.directory)}/SKILL.md`);
        audit.record("gate", "TASK_ROUTING", "OK", {
          source: taskRoute.source,
          skill,
          ...(taskRoute.then ? { then: taskRoute.then } : {}),
          reason: taskRoute.reason
        });
        pathSections.push(
          [
            `# SKILL WYKONAWCZY WG ROUTERA: ${skill} (wczytany przez aplikację w całości; nie czytaj go ponownie)`,
            `Rozpoznanie aplikacji — ${taskRoute.reason}. To jest PRIMARY tej sprawy${taskRoute.route?.secondary.length ? `; SECONDARY: ${taskRoute.route.secondary.join(", ")}` : ""}.` +
              (taskRoute.then ? ` Dalszy etap pipeline'u według macierzy: ${taskRoute.then} (po wyniku tego skilla).` : "") +
              (taskRoute.auxiliary?.length
                ? ` Skill pomocniczy: ${taskRoute.auxiliary.join(", ")} — tylko do odczytu akt i faktów na potrzeby pisma; strukturę pisma, cele, macierz i walidację prowadzi ${skill}.`
                : "") +
              " Gdy treść sprawy wskazuje inny wiersz routingu, powiedz to wprost i wczytaj właściwy skill.",
            ...(skill === "pisma-procesowe-v3" || skill === "pisma-proste-v2" || taskRoute.then === "pisma-procesowe-v3"
              ? ["Pełny pipeline pisma (etapy, HYBRID-VAL, .docx) prowadzi tryb mechaniczny: zaproponuj użytkownikowi wybór tego skilla w trybie mechanicznym."]
              : []),
            forModel(`${skill}/SKILL.md`, text)
          ].join("\n\n")
        );
        const contract = executiveContract(this.registry, skill, (body) => compactForModel(body, undefined, inactiveComponents, stages, optInComponents).text);
        if (contract) {
          const loaded = loadContract(this.registry, contract, {
            inContext: contextResources,
            budget: CONTRACT_BUDGET_CHARS / 2,
            ceiling: requiredCeiling(request.model, request.modelContextTokens, request.tokenCharsPerToken)
          });
          for (const item of loaded.loaded) {
            contextResources.add(item.resource);
            audit.record("resource_read", item.resource, "OK", { detail: "runtime-preload;executive-contract" });
          }
          audit.record("gate", "EXECUTIVE_CONTRACT", "OK", {
            detail: `skill=${skill};gates=${contract.gates.length};loaded=${loaded.loaded.map((item) => item.resource).join(",")};toRead=${loaded.toRead.join(",")}`
          });
          pathSections.push(contractPrompt(loaded));
        }
        // Shared files every executive skill names for this case: the runtime adapter
        // ("przed wykonaniem zastosuj"), and FAKTY_v2 for a letter drafted from the
        // delivered material (router KROK 5-6: "Materiały źródłowe? TAK -> FAKTY_v2").
        // A pleading to a court asked for, whatever skill leads (V P 3/26: the witness skill led).
        const courtPleading = isCourtPleading(latestUserTurn(request.query));
        const draftsLetter = courtPleading || [skill, taskRoute.then].some((name) => /^pisma-/.test(name ?? ""));
        // A letter, a regulation or a contract over ~10 pages: written in parts (long-document.ts).
        if (draftsLetter || skill === "analizator-umow-v1") pathSections.push(longDocumentRule(request.model.startsWith("local/")));
        if (draftsLetter && polishSystem) pathSections.push(LETTER_FORMALITIES_RULE);
        if (skill === "analizator-umow-v1" && polishSystem) {
          pathSections.push(DOCUMENT_FORMALITIES_RULE);
          const given = givenDocumentsFormalities([
            ...attachments
              .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
              .map((attachment, index) => ({ name: `dokument ${index + 1}`, text: attachment.chunks.map((chunk) => chunk.text).join("\n") })),
            { name: "tekst z wiadomości", text: latestUserTurn(request.query) }
          ]);
          if (given) pathSections.push(given);
        }
        const sharedForSkill = [
          "shared/UNIVERSAL-RUNTIME-ADAPTER.md",
          ...(draftsLetter && attachments.length > 0 ? ["shared/FAKTY_v2.md"] : [])
        ];
        for (const resource of sharedForSkill) {
          if (contextResources.has(resource)) continue;
          const content = this.readCorpus(resource);
          if (!content) continue;
          contextResources.add(resource);
          audit.record("resource_read", resource, "OK", { detail: "runtime-preload;executive-shared" });
          pathSections.push(`# ZASÓB SHARED WYMAGANY PRZEZ SKILL ${skill}: ${resource}\n\n${forModel(resource, content)}`);
        }
        // Modules the decision itself requires (Test A: MOD-REDAKCJA for a finished pleading).
        for (const resource of taskRoute.modules ?? []) {
          if (contextResources.has(resource)) continue;
          const content = this.readCorpus(resource);
          if (!content) continue;
          contextResources.add(resource);
          audit.record("resource_read", resource, "OK", { detail: "runtime-preload;task-decision" });
          pathSections.push(`# MODUŁ WYMAGANY PRZEZ ROZPOZNANIE ZADANIA: ${resource}\n\n${content}`);
        }
        // The pleading's construction standard (facts → dependencies → text, each argument in seven
        // elements): the module pisma-procesowe-v3 makes mandatory before W2.2. A pleading to a court is
        // routed to that skill (task-routing.ts pleadingFirst), so the module comes with it, not
        // appended to another skill's answer as in 0.1.95.
        const standardResource = `pisma-procesowe-v3/${PLEADING_STANDARD_RESOURCE}`;
        if (courtPleading && skill === "pisma-procesowe-v3" && !contextResources.has(standardResource)) {
          const file = this.registry.resolveResource("pisma-procesowe-v3", PLEADING_STANDARD_RESOURCE);
          let content = "";
          try {
            content = file ? fs.readFileSync(file, "utf8") : "";
          } catch {
            content = "";
          }
          if (content) {
            contextResources.add(standardResource);
            audit.record("resource_read", standardResource, "OK", { detail: "runtime-preload;court-pleading-standard" });
            pathSections.push(pleadingStandardPrompt(forModel(standardResource, content)));
          }
        }
        // Conditional modules of the skill's module map that this case triggers.
        const modules = loadModules(
          this.registry,
          skill,
          skillModules(this.registry, skill, {
            // The kinds of the delivered material in the words module maps use.
            text: [
              pathFacts.query,
              ...recognisedDocuments.map((document) => document.label),
              recognisedDocuments.some((document) => document.evidence) ? "materiał zawiera dowody do oceny (dokumenty)" : "",
              recognisedDocuments.some((document) => document.category === "PISMO_PROCESOWE" || document.category === "ORZECZENIE")
                ? "materiał zawiera pisma procesowe, akta"
                : "",
              opponentPleadingTrigger(pathFacts.query, recognisedDocuments)
            ].join("\n")
          }),
          contextResources,
          undefined,
          requiredCeiling(request.model, request.modelContextTokens, request.tokenCharsPerToken)
        );
        if (modules.loaded.length || modules.toRead.length) {
          for (const item of modules.loaded) {
            contextResources.add(item.resource);
            audit.record("resource_read", item.resource, "OK", { detail: "runtime-preload;skill-module-map" });
          }
          audit.record("gate", "SKILL_MODULES", "OK", {
            detail: `skill=${skill};loaded=${modules.loaded.map((item) => item.resource).join(",")};toRead=${modules.toRead.map((item) => item.resource).join(",")}`
          });
          pathSections.push(modulesPrompt(skill, modules));
        }
        step("SKILLS", `skill wykonawczy (${taskRoute.source === "MATRIX" ? "macierz aktywacji" : taskRoute.source === "SKILL" ? "rozpoznanie w skillu" : "routing"}): ${skill}`);
      }
    }
    const identityPrompt = [
      "# MODEL TEJ SESJI (podaje aplikacja)",
      `Dostawca: ${request.provider}; identyfikator modelu w aplikacji: ${request.model}.` +
        (request.model.startsWith("account/") ? " Przy koncie konkretną wersję wybiera klient dostawcy; aplikacja jej nie zna." : ""),
      "Pytany, jakim jesteś modelem, podaj te dane; nie zgaduj nazwy ani wersji z pamięci."
    ].join("\n");

    // Prompt cache: what is the same for every turn of this skill path (identity, the
    // mandatory path and shared resources, tool contracts) goes first and is cached by
    // the provider; what this turn adds (mode, recognitions, act modules, evidence,
    // cited law, retrieval) goes after it.
    // Sections present only when this turn delivers such a document stay out of the cached head.
    const turnScoped = new Set([qualifierResource ?? CRIMINAL_QUALIFIER_RESOURCE, CAUSAL_RESOURCE, CONTRACT_WHOLE_DOCUMENT_RESOURCE, OPPOSING_LETTER_RESOURCE,
      // The completeness scan comes with the contract's first step only: in the cached head it made the next step
      // write the whole system prompt to the cache again (contract correction, 2026-12-27: 400 thousand tokens a step).
      ...(request.contractWorkflowContext ? ["shared/MOD-SKAN-DOWODOW-KOMPLETNY.md"] : [])]);
    // A gate the words of one message bring in (two dates, an article number, "oceń dowody") is not in the next
    // one: in the cached head it made the follow-up write the whole system prompt anew (230 thousand tokens, live 2026-12-28).
    for (const resource of mandatoryModel ? messageTriggeredResources(mandatoryModel) : []) turnScoped.add(resource);
    const stablePath = (section: string): boolean => {
      const resource = /^# (?:MANDATORY PATH RESOURCE|ZASÓB SHARED WYMAGANY PRZEZ SKILL [^:]+): (\S+)/.exec(section)?.[1];
      // A part of a split module ("modules/kwalifikator-karnomaterialny/part-04-…") is this case's.
      return Boolean(resource) && !turnScoped.has(resource as string) && !/\/modules\/[^/]+\/[^/]+\.md$/u.test(resource as string);
    };
    // The head shared by every case on this path (identity, the mandatory path's modules): the
    // provider caches the system prompt up to its end; skill-specific resources and the tools
    // of this case follow it.
    // Those gates' files as they stand in this turn's part: the engine leaves out the ones the skill's contract,
    // the same in every turn, holds itself.
    const turnGateFiles = new Map(
      pathSections.flatMap((section): Array<[string, string]> => {
        const resource = /^# MANDATORY PATH RESOURCE: (\S+)\n/u.exec(section)?.[1];
        return resource && turnScoped.has(resource) ? [[resource, section]] : [];
      })
    );
    const sharedPath = (section: string): boolean => stablePath(section) && section.startsWith("# MANDATORY PATH RESOURCE:");
    // The tools' descriptions are fixed texts (the same for every question of a case): in the
    // cached head, not rewritten to the cache with every question and correcting round (~22k
    // characters, measured 2026-12-17). The skill-specific modules of this case follow the mark.
    const toolDescriptions = [
      ...(nativeCorpus ? [] : [corpusTools.systemPromptAppendix()]),
      ...(coreLawTools ? [coreLawTools.systemPromptAppendix()] : []),
      ...(countryTools && !request.conversationalOnly ? [countryTools.systemPromptAppendix()] : []),
      ...(caseFileTools ? [caseFileTools.systemPromptAppendix()] : []),
      reportTools.systemPromptAppendix(),
      ...(courtTools ? [courtTools.systemPromptAppendix()] : []),
      ...(widgetTools ? [widgetTools.systemPromptAppendix()] : []),
      ...(federationTools ? [!polishSystem ? federationTools.foreignPromptAppendix() : localFederation ? SOURCES_BY_KIND : federationTools.systemPromptAppendix()] : []),
      ...(verificationTools && polishSystem ? [verificationTools.systemPromptAppendix()] : [])
    ];
    const toolPromptStable = [identityPrompt, CITATION_FORM_RULE, ...pathSections.filter(sharedPath), ...toolDescriptions].join("\n\n");
    const toolPrompt = [
      toolPromptStable,
      ...pathSections.filter((section) => stablePath(section) && !sharedPath(section))
    ].join("\n\n");
    const localModel = request.model.startsWith("local/");
    const asked = protectedAuxiliaryText ?? latestUserTurn(protectedQuery);
    const askedIn = countryTools && asked ? questionLanguage(asked, countryLaw!.source) : null;
    const glossary = countryTools && legalTurn && !request.conversationalOnly ? questionGlossary(countryLaw!, asked, askedIn) : [];
    const polishWords = countryTools && asked && !askedIn && countryLaw!.source.country === "RW" ? polishGlossary(asked) : [];
    const everydayWords = askedIn === "en" && countryLaw!.source.country === "RW" ? everydayEnglish(asked) : [];
    const translatedWords = countryTools && legalTurn && !request.conversationalOnly
      ? await statuteWords(this.providers, { provider: request.provider, model: request.model }, asked, countryLaw!.source, undefined, askedIn ? glossary : polishWords)
      : null;
    const searchWords = withGlossary(translatedWords, polishWords.length ? polishWords : everydayWords) ?? glossaryQuery(glossary);
    // A small local model reads no Kinyarwanda. It gets the words with it; the translation alone sent it to another matter.
    const modelQuery = localModel && glossary.length && asked && protectedQuery.endsWith(asked)
      ? protectedQuery.slice(0, protectedQuery.length - asked.length) + glossedQuestion(asked, glossary)
      : protectedQuery;
    if (modelQuery !== protectedQuery) audit.record("gate", "QUESTION_GLOSSED", "OK", { words: glossary.length });
    const countryProvisions = countryTools && legalTurn && !request.conversationalOnly
      ? await countryTools.provisionsPrompt(pathFacts.query, localModel ? { articles: 6, chars: 8_000, article: 2_000, small: true } : { articles: 6, chars: 14_000, article: 5_000 }, searchWords,
        // Not on a small local model: it takes minutes over forty articles and gets the search's order.
        localModel ? undefined : (candidates) => chooseProvisions(this.providers, { provider: request.provider, model: request.model }, asked, translatedWords, candidates))
      : null;
    // A small local model gets the provisions only: it reads no judgment by itself and would cite one unread.
    const countryJudgments = countryTools && legalTurn && !request.conversationalOnly && !localModel
      ? await countryTools.judgmentsPrompt(pathFacts.query, attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text)).join("\n"))
      : null;
    const toolPromptTurn = [
      ...(request.modeDecision ? [queryModePrompt(request.modeDecision)] : []),
      ...answerScopePrompt(scope, profile, Boolean(request.processWorkflowContext || request.orderedCaseWorkflowContext)),
      // Per turn (a new marker each time), so the stable prompt stays cached.
      ...(independentReview ? [independentReview.systemPromptAppendix()] : []),
      ...(pleadingChecks && request.processWorkflowContext?.stage !== "W1" ? [pleadingChecks.systemPromptAppendix()] : []),
      ...[stageTailPrompt(stageTail.sections)].filter((block): block is string => Boolean(block)),
      ...pathSections.filter((section) => !stablePath(section)),
      ...(evidencePrompt ? [evidencePrompt] : []),
      ...(citedLaw ? [citedLaw] : []),
      // Statute analysis pinned by the user, no article number in the question ("zasiedzenie"):
      // the articles the core law search ranks first, as local models get them.
      ...(!citedLaw && !coreLawRag && coreLawIndex && legalTurn && mechanicalTurn(request) &&
      parseSkillSelectionEnvelope(request.query).manualSkills.includes("analizator-przepisow-v2")
        ? [coreLawRetrievalPrompt(coreLawIndex, protectedQuery)].filter((block): block is string => Boolean(block))
        : []),
      ...(request.caseCourt && !request.conversationalOnly ? [caseCourtPrompt(request.caseCourt)] : []),
      ...(attachments.length > 0 ? [documentCitationSystemPrompt(attachments)] : []),
      ...(coreLawRag ? [coreLawRag] : []),
      ...(countryJudgments ? [countryJudgments] : []),
      ...(countryProvisions ? [countryProvisions] : [])
    ].join("\n\n");

    // Kind and gender of every placeholder the model will see: it inflects
    // around them without ever seeing a name.
    const roles = genericWords().partyRoles;
    const placeholderKey = placeholderKeyPrompt([
      ...placeholderGrammar(
        [
          protectedQuery,
          protectedAuxiliaryText ?? "",
          // Shared-key documents use the chat's own (seeded) tokens.
          ...attachments
            .filter((attachment) => attachment.sharedKey)
            .flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text))
        ].join("\n"),
        chatPrivacyVault
      ),
      ...attachments
        .filter((attachment) => !attachment.sharedKey)
        .flatMap((attachment) => attachment.grammar ?? [])
    ], partyGroups(
      // Parties of several persons named after a role word ("powodowie [..] i [..]").
      [protectedQuery, protectedAuxiliaryText ?? "", ...attachments.flatMap((attachment) => attachment.chunks.map((chunk) => chunk.text))],
      (word) => roles.has(word)
    ));

    const toolBudget = {
      calls: 0,
      skillReads: 0,
      callLimit: positiveEnvInt("LEX_TOOL_CALL_BUDGET", 60),
      skillReadLimit: positiveEnvInt("LEX_SKILL_READ_BUDGET", 40),
      // LEX_TOOL_BROKER_MODE=audit: record the decisions, block nothing (rollout).
      auditOnly: process.env.LEX_TOOL_BROKER_MODE === "audit"
    };
    const readWritten = legalTurn && this.chatNamedEntityRecognizer && !request.model.startsWith("local/")
      ? readAhead((text) => privacyRecognizerFor(this.chatNamedEntityRecognizer!, false).recognize(text))
      : null;
    const draftCallbacks =
      request.onDraft
        ? createDraftCallbacks(
            chatPrivacyVault,
            (text) => {
              request.onDraft!(text);
              readWritten?.(text);
            },
            request.restoreDocumentToken
              ? (documentNumber, sourceToken) => {
                  const documentId = aliasRegistry.documentIds()[documentNumber - 1];
                  if (!documentId) return null;
                  try {
                    return request.restoreDocumentToken!(documentId, sourceToken);
                  } catch {
                    return null;
                  }
                }
              : undefined
          )
        : undefined;
    // Material gate: a pinned skill that works on documents, the first turn, no file in the
    // message, none in the case and no pasted text - the application asks for the material
    // itself (no model call, ~100k tokens saved; the checkpoint stays open until it comes).
    const materialSkill = mechanicalTurn(request)
      ? mechanicalEnvelope.manualSkills.find(
          (name) => name in MATERIAL_SKILLS && !(name === "analizator-umow-v1" && request.contractWorkflowContext?.mode === "DRAFT")
        )
      : undefined;
    let caseDocuments = 0;
    if (materialSkill && request.caseFiles) {
      try {
        caseDocuments = (await request.caseFiles.listDocuments()).length;
      } catch {
        caseDocuments = 1;
      }
    }
    // Only at the workflow's first step: a later checkpoint means the work is under way.
    const firstStep =
      (!request.contractWorkflowContext || request.contractWorkflowContext.checkpoint === "AU-F0") &&
      (!request.orderedCaseWorkflowContext || /INTAKE/u.test(request.orderedCaseWorkflowContext.checkpoint)) &&
      (!request.chronologyWorkflowContext || request.chronologyWorkflowContext.stage === "INVENTORY") &&
      (!request.courtWorkflowContext || request.courtWorkflowContext.stage === "EVIDENCE_SCAN");
    const fixedAnswer = request.presetAnswer !== undefined ? request.presetAnswer : request.courtesyReply !== undefined ? request.courtesyReply : materialSkill && firstStep && attachments.length === 0 && caseDocuments === 0 && !laterTurn(request.query) && latestMessage.length < MATERIAL_PASTED_CHARS &&
      !materialInWords(materialSkill, latestMessage)
        ? `Do tej pracy potrzebny jest materiał: ${MATERIAL_SKILLS[materialSkill]}. Dołącz plik do wiadomości albo wklej jego treść; dokumenty już zapisane w aktach wybierz w sprawie.\n\n${WAIT_FOR_USER_MARKER}`
        : undefined;
    if (request.presetAnswer !== undefined) {
      step("MODEL", "pismo z zapisanego projektu: bramki i weryfikacja bez wywołania modelu");
      audit.record("gate", "PRESET_ANSWER", "OK", { detail: `chars=${request.presetAnswer.length}` });
    } else if (request.courtesyReply !== undefined) {
      step("MODEL", "krótka odpowiedź po zamkniętych etapach: komunikat aplikacji, bez wywołania modelu");
      audit.record("gate", "COURTESY_REPLY", "OK", { waitingForUser: true });
    } else if (fixedAnswer) {
      step("MODEL", "brak materiału: pytanie aplikacji, bez wywołania modelu");
      audit.record("gate", "MATERIAL_REQUIRED", "OK", { skill: materialSkill, waitingForUser: true });
    }
    // How long this model takes for the answer here: the correcting rounds are budgeted from it.
    const firstAnswerStarted = Date.now();
    const execution = await this.engine.executePolishLegalQuery({
      ...(fixedAnswer ? { fixedAnswer } : {}),
      instructionCompaction: { inactive: [...inactiveComponents], stages: [...stages], optIn: [...optInComponents] },
      domainSettled,
      ...(coreLawIndex
        ? {
            coreLaw: coreLawIndex.distinctSummaries().filter((act) => !act.plain).map((act) => ({
              eli: act.eli,
              title: act.title,
              labels: act.labels,
              domains: act.domains,
              articleCount: act.articleCount,
              origin: act.origin,
              eliCaution: coreLawEliCaution(act)
            }))
          }
        : {}),
      onEvent: (event) => {
        if (event.status !== "OK") return;
        if (event.type === "route") step("ROUTING", event.target);
        else if (event.target === "MODEL_SKILL_SELECTION") step("ROUTING", "model dobiera skille według routera v3");
        else if (event.target === "LOCAL_QUICK_LEGAL") step("SKILLS", "szybka odpowiedź: węzły kwalifikatora i przepisy z ELI");
        else if (event.type === "skill_read") step("SKILLS", `skill ${event.target}`);
        else if (event.type === "resource_read") step("SKILLS", event.target);
        else if (event.type === "provider_start") step("MODEL", `model ${event.detail ?? event.target}`);
      },
      query: modelQuery,
      ...(draftCallbacks
        ? {
            draftCallbacks
          }
        : {}),
      ...(documentContext ? { documentContext } : {}),
      ...(request.modelContextTokens ? { modelContextTokens: request.modelContextTokens } : {}),
      ...(request.tokenCharsPerToken ? { tokenCharsPerToken: request.tokenCharsPerToken } : {}),
      // Claude through the account: a simple question low, every other legal turn (a step, an
      // analysis, a letter) high; a non-legal message keeps the CLI's own default (task 01).
      // Medium by default (user 2026-11-24); low on the light path; the user's choice wins.
      ...(legalTurn ? { accountEffort: request.effort ?? (profile === "LEKKI" ? ("low" as const) : ("medium" as const)) } : {}),
      ...(modelImages.length ? { documentImages: modelImages } : {}),
      ...(placeholderKey ? { placeholderKey } : {}),
      ...(request.conversationalOnly
        ? {
            conversationalOnly: true,
            ...(request.factCorrection ? { factCorrection: true } : {})
          }
        : {}),
      ...(request.modelSelectsSkills
        ? {
            modelSelectsSkills: true
          }
        : {}),
      ...(request.modelSelectsSkills && !nativeCorpus
        ? {
            onCorpusPreloaded: (relativePath: string) => {
              corpusTools.recordPreloaded(relativePath);
              step("SKILLS", relativePath);
            }
          }
        : {}),
      ...(nativeCorpus
        ? {
            nativeCorpus: {
              root: this.registry.root,
              onRead: (relativePath: string) => {
                corpusTools.recordNativeRead(relativePath);
                step("SKILLS", relativePath);
              },
              onMissing: (relativePath: string) => corpusTools.recordNativeMissing(relativePath),
              onWebUse: recordAccountWebUse,
              // The application put the qualifier in the prompt itself (criminal question, act map):
              // delivered, no correcting round (live 2026-12-19: +1.16M tokens, +101 s per drink-driving question).
              missingQualifier: () => (contextResources.has(qualifierResource ?? CRIMINAL_QUALIFIER_RESOURCE) ? null : corpusTools.missingCriminalQualifier())
            }
          }
        : {}),
      onWebUse: recordAccountWebUse,
      provider: request.provider,
      model: request.model,
      // The app sends the instructions and the thread (summary + recent turns) on
      // every call, so a resumed host thread only repeated them: each turn and each
      // tool round appended the whole prompt again, and with no matter key the CLI
      // took over the user's latest unrelated session. LEX_ACCOUNT_RESUME=1 restores it.
      ...(request.accountSessionKey && resumeHostThread()
        ? {
            continuityKey:
              request.accountSessionKey
          }
        : {}),
      ...(request.accountSessionKey ? { caseKey: request.accountSessionKey } : {}),
      ...(request.accountContinuity || !resumeHostThread()
        ? { accountContinuity: request.accountContinuity ?? "none" }
        : {}),
      route: {
        jurisdiction: "PL",
        primarySkill: workflowPrimarySkill(),
        mode: request.mode
      },
      ...(request.guideContext
        ? {
            guideContext:
              request.guideContext
          }
        : {}),
      ...(request.documentAstOutput
        ? { documentAstOutput: true }
        : {}),
      ...(request.processRenderOnly && request.documentAstOutput
        ? { processRenderOnly: request.processRenderOnly }
        : {}),
      ...(request.contractRenderOnly && request.documentAstOutput
        ? { contractRenderOnly: true }
        : {}),
      ...(protectedProcessContext
        ? {
            processWorkflowContext:
              protectedProcessContext
          }
        : {}),
      ...(protectedCourtContext
        ? {
            courtWorkflowContext:
              protectedCourtContext
          }
        : {}),
      ...(protectedChronologyContext
        ? {
            chronologyWorkflowContext:
              protectedChronologyContext
          }
        : {}),
      resourcesInContext: [...contextResources],
      turnGateFiles,
      criminalMatter: pathFacts.criminal,
      ...(request.contractWorkflowContext
        ? {
            contractWorkflowContext:
              request.contractWorkflowContext
          }
        : {}),
      ...(protectedOrderedContext
        ? {
            orderedCaseWorkflowContext:
              protectedOrderedContext
          }
        : {}),
      tools: toolSchemas,
      toolSystemPromptAppendix: toolPrompt,
      toolSystemPromptStableChars: toolPromptStable.length,
      toolSystemPromptTurn: toolPromptTurn,
      // A SIMPLE matter (entry gate) on a local model takes the compact
      // lane: core-law texts in the prompt, core-law tools for the rest.
      ...(coreLawTools && request.model.startsWith("local/") && attachments.length === 0
        ? {
            quickLocalLegal: {
              toolPrompt: [
                coreLawTools.systemPromptAppendix(),
                ...(citedLaw ? [citedLaw] : []),
                coreLawRag ??
                  "# LOKALNE TEKSTY USTAW\nDla tego pytania nie dobrano automatycznie artykułów. Znajdź przepis search_core_law, a jego brzmienie weź z read_core_law_article; bez tego nie podawaj treści przepisu."
              ].join("\n\n"),
              articlesForAnswer: (answer: string) => {
                const index = this.coreLawIndex;
                if (!index) return null;
                return citedArticlesPrompt(
                  index,
                  citedArticles(
                    answer,
                    resolveActModulesWithChecks(this.registry, pathFacts.query).modules.flatMap((module) => (module.basis ? [module.basis] : [])),
                    provisionsForDetection
                  ),
                  1_800
                );
              }
            }
          }
        : {}),
      ...(request.matterComplexity
        ? { matterComplexity: request.matterComplexity }
        : {}),
      runGateIRuntimePrelude:
        (workflowPlan) =>
          runGateIRuntimePrelude({
            workflow:
              workflowPlan.id,
            query:
              protectedQuery,
            referenceText:
              currentReferenceText(protectedQuery),
            ledger,
            ...(verificationTools
              ? {
                  runTools:
                    (calls) =>
                      verificationTools
                        .runTools(
                          calls
                        )
                }
              : {})
          }),
      runTools: async (requestedCalls) => {
        // Per-turn budgets: a looping model stops here, not at the bill.
        const overBudget = new Set<string>();
        for (const call of requestedCalls) {
          const corpus = corpusTools.handles(call.name);
          const used = corpus ? ++toolBudget.skillReads : ++toolBudget.calls;
          if (used > (corpus ? toolBudget.skillReadLimit : toolBudget.callLimit)) overBudget.add(call.id);
        }
        if (overBudget.size) {
          audit.record("gate", "TOOL_CALL_BUDGET", toolBudget.auditOnly ? "DEGRADED" : "BLOCKED", {
            calls: toolBudget.calls,
            skillReads: toolBudget.skillReads,
            callLimit: toolBudget.callLimit,
            skillReadLimit: toolBudget.skillReadLimit,
            enforced: !toolBudget.auditOnly
          });
          if (toolBudget.auditOnly) overBudget.clear();
        }
        const calls = requestedCalls
          .filter((call) => !overBudget.has(call.id))
          .map((call) => {
            if (!federationTools?.handles(call.name)) return call;
            // A business identifier of the case to the public register that answers for it.
            const shared = discloseRegistryIdentifiers(call, (token) =>
              chatPrivacyVault.hasToken(token) ? chatPrivacyVault.restore(token, null).text : null
            );
            if (shared.disclosed.length) {
              audit.record("gate", "REGISTRY_IDENTIFIER_DISCLOSED", "OK", {
                tool: call.name,
                source: String(call.input.source ?? call.input.sourceId ?? ""),
                kinds: [...new Set(shared.disclosed)]
              });
            }
            return shared.call;
          });
        for (const call of calls) {
          if (corpusTools.handles(call.name)) {
            const target = [call.input.skill, call.input.path].filter((part) => typeof part === "string").join("/");
            step("SKILLS", target || call.name);
          }
        }
        // The tools of one model step run side by side: one step in the journal, named by the tools.
        const toolNames = [...new Set(calls.filter((call) => !corpusTools.handles(call.name)).map((call) => call.name))].sort();
        if (toolNames.length) step("MODEL", `${toolNames.length > 1 ? "narzędzia" : "narzędzie"} ${toolNames.join(" + ")}`);
        const corpusCalls = calls.filter((call) => corpusTools.handles(call.name));
        const reportCalls = calls.filter((call) => reportTools.handles(call.name));
        const courtCalls = calls.filter((call) => courtTools?.handles(call.name) ?? false);
        const caseFileCalls = calls.filter((call) => caseFileTools?.handles(call.name) ?? false);
        const reviewCalls = calls.filter((call) => independentReview?.handles(call.name) ?? false);
        const checkCalls = calls.filter((call) => pleadingChecks?.handles(call.name) ?? false);
        const widgetCalls = calls.filter((call) => widgetTools?.handles(call.name) ?? false);
        const federationCalls = calls.filter(
          (call) =>
            federationTools?.handles(
              call.name
            ) ?? false
        );
        // The web search's query in the progress (task 8.2): the user sees what leaves for the search.
        for (const call of federationCalls.filter((item) => item.name === "web_search")) {
          const query = typeof (call.input as { query?: unknown }).query === "string" ? String((call.input as { query: string }).query) : "";
          if (query) step("VERIFY", `zapytanie do wyszukiwarki: „${query.slice(0, 160)}”`);
        }
        const coreLawCalls = calls.filter(
          (call) =>
            coreLawTools?.handles(
              call.name
            ) ?? false
        );
        const verificationCalls = calls.filter(
          (call) =>
            !(coreLawTools?.handles(call.name) ?? false) &&
            !(countryTools?.handles(call.name) ?? false) &&
            !corpusTools.handles(call.name) &&
            !reportTools.handles(call.name) &&
            !(courtTools?.handles(call.name) ?? false) &&
            !(caseFileTools?.handles(call.name) ?? false) &&
            !(independentReview?.handles(call.name) ?? false) &&
            !(pleadingChecks?.handles(call.name) ?? false) &&
            !(widgetTools?.handles(call.name) ?? false) &&
            !(federationTools?.handles(call.name) ?? false)
        );

        // Every group starts at once (different sources and hosts): before, one group waited for
        // the previous one, so search_federated_legal_sources (50 s) and search_case_law (98 s)
        // of one model step took their sum (live test 2026-11-15, SDI 8/12).
        const none = Promise.resolve([] as NormalizedToolResult[]);
        const corpusRun = corpusCalls.length > 0 ? corpusTools.runTools(corpusCalls) : none;
        const coreLawRun = coreLawTools && coreLawCalls.length > 0 ? coreLawTools.runTools(coreLawCalls) : none;
        const countryCalls = calls.filter((call) => countryTools?.handles(call.name) ?? false);
        const countryRun = countryTools && countryCalls.length > 0 ? countryTools.runTools(countryCalls) : none;
        const reportRun = reportCalls.length > 0 ? reportTools.runTools(reportCalls) : none;
        const courtRun = courtTools && courtCalls.length > 0 ? courtTools.runTools(courtCalls) : none;
        const caseFileRun = caseFileTools && caseFileCalls.length > 0 ? caseFileTools.runTools(caseFileCalls) : none;
        const reviewRun = independentReview && reviewCalls.length > 0 ? independentReview.runTools(reviewCalls) : none;
        const checkRun = pleadingChecks && checkCalls.length > 0 ? pleadingChecks.runTools(checkCalls) : none;
        const widgetRun = widgetTools && widgetCalls.length > 0 ? widgetTools.runTools(widgetCalls) : none;
        const federationRun = federationTools && federationCalls.length > 0 ? federationTools.runTools(federationCalls, federationEvents) : none;
        const verificationRun = verificationCalls.length > 0 && verificationTools ? verificationTools.runTools(verificationCalls) : none;
        const [corpusResults, coreLawResults, reportResults, courtResults, caseFileResults, reviewResults, checkResults, widgetResults, federationResults, verificationResults, countryResults] =
          await Promise.all([corpusRun, coreLawRun, reportRun, courtRun, caseFileRun, reviewRun, checkRun, widgetRun, federationRun, verificationRun, countryRun]);
        for (const result of countryResults) {
          caseSourceTexts.push(result.content);
          if (!failedSourceResult(result.content)) officialCaseLawTexts.push(result.content);
        }
        keepFigures(calls, [...coreLawResults, ...federationResults, ...verificationResults]);
        if (toolNames.length) step("MODEL", "model (po wynikach narzędzi)");
        for (const [asked, given] of [[courtCalls, courtResults], [federationCalls, federationResults]] as const) {
          for (const call of asked) {
            const content = given.find((result) => result.tool_use_id === call.id)?.content;
            // The model's own form of the call: an identifier disclosed to a register is not kept.
            const input = requestedCalls.find((item) => item.id === call.id)?.input ?? {};
            const lookup = content ? threadLookup(call.name, input, content, failedSourceResult(content), new Date().toISOString(), courtsInResult(content)) : null;
            if (lookup) turnLookups.push(lookup);
          }
        }
        for (const event of courtTools?.auditEvents().slice(-courtCalls.length) ?? []) {
          // The address went to the GUGiK geocoder (a public register), the party's name never.
          audit.record("gate", "ADDRESS_GEOCODED", event.status === "FOUND" ? "OK" : "DEGRADED", {
            status: event.status,
            method: event.method ?? "",
            court: event.court ?? "",
            kinds: event.disclosed.join(",")
          });
        }

        if (federationResults.some((result) => result.content.includes("SN_WERYFIKACJA_WYMAGANA"))) {
          snVerificationRequired = true;
        }
        // sn.pl refused (captcha, 403) a disciplinary judgment of SN on the bar (SDI, DSI): the bar's
        // ruling register publishes them with theses; its text is a lead (🟨, to confirm on sn.pl).
        for (const result of federationResults) {
          if (!failedSourceResult(result.content)) continue;
          const signatures = [...new Set([...result.content.matchAll(/\b(SDI|DSI)\s+(\d{1,5}\/\d{2,4})\b/gu)].map((match) => `${match[1]} ${match[2]}`))].slice(0, 3);
          for (const signature of signatures) {
            const found = await findWsdRuling(signature).catch(() => null);
            if (found?.status !== "FOUND") continue;
            step("VERIFY", `rejestr WSD zamiast sn.pl: ${signature}`);
            result.content += `\n\nZASTĘPCZO (sn.pl niedostępny): ${signature} w rejestrze orzecznictwa WSD Adwokatury (${found.url}). Status: 🟨 [KOTWICA-URZĘDOWA: rejestr WSD, do potwierdzenia na sn.pl]. Tekst ze strony (cytuj tylko z niego):\n${found.text.slice(0, 12_000)}`;
            leadCaseLawTexts.push(found.text);
            audit.record("gate", "SN_VIA_WSD_REGISTER", "OK", { signature, url: found.url });
          }
        }
        for (const result of federationResults) {
          const host = /LAW_SOURCE_VERIFICATION_REQUIRED:([a-z0-9.-]+)/u.exec(result.content)?.[1];
          // A connector's source (R2A) behind a bot check is not on the fixed list: its host becomes
          // a source with a check for this run (its main page probed with the window's session).
          if (host) lawSourceVerification ??= lawSourceWithCheck(host) ?? registerPageCheck(`https://${host}/`) ?? undefined;
        }
        for (const result of federationResults) {
          caseSourceTexts.push(result.content);
          const call = federationCalls.find((item) => item.id === result.tool_use_id);
          if (failedSourceResult(result.content)) continue;
          (call && officialCaseLawCall(call) ? officialCaseLawTexts : leadCaseLawTexts).push(result.content);
          const ruling = portalRuling(result.content);
          if (!ruling) continue;
          ledger.add({
            claim: ruling.signature,
            kind: "case",
            status: "VERIFIED",
            sourceUrl: ruling.url,
            sourceTier: "R2A",
            fetchedAt: new Date().toISOString(),
            verificationMethod: "mcp_call",
            sourceFormat: "TEXT",
            caseScope: "FULL_TEXT",
            caseSignature: ruling.signature,
            evidence: ["Portal Orzeczeń Sądów Powszechnych", ruling.court, ruling.date, ruling.signature].filter(Boolean).join(" · ")
          });
          result.content += `\n\nPOTWIERDZONE (aplikacja): sygn. ${ruling.signature} odczytana w Portalu Orzeczeń${ruling.court ? `, ${ruling.court}` : ""}${ruling.date ? `, orzeczenie z ${ruling.date}` : ""}. Status sygnatury: ✅ [VER: sygn. ${ruling.signature}, ${new Date().toISOString().slice(0, 10)}]. Prawomocności portal nie podaje. Treść przypisuj tylko z tego tekstu.`;
        }
        for (
          const result
          of federationResults
        ) {
          const source =
            publicAuxiliarySourceFromToolResult(
              result
            );
          if (!source) {
            continue;
          }
          const key =
            [
              source.sourceUrl,
              source.claim ?? "",
              source.crossCheckStatus
            ].join("|");
          const exists =
            auxiliarySources.some(
              (item) =>
                [
                  item.sourceUrl,
                  item.claim ?? "",
                  item.crossCheckStatus
                ].join("|") ===
                key
            );
          if (!exists) {
            auxiliarySources.push(
              source
            );
          }
        }

        // The chat's own SN tools stopped by sn.pl's check: the same verification window
        // as the case-law search (the connector), then the question again.
        if (verificationResults.some((result) => /SN_WERYFIKACJA_WYMAGANA/.test(result.content))) {
          snVerificationRequired = true;
        }
        for (const result of verificationResults) {
          caseSourceTexts.push(result.content);
          // A refusal or an outage repeats the signature it was asked about: never an official hit.
          if (!failedSourceResult(result.content)) officialCaseLawTexts.push(result.content);
        }

        const byId = new Map(
          [
            ...corpusResults,
            ...coreLawResults,
            ...caseFileResults,
            ...reviewResults,
            ...checkResults,
            ...reportResults,
            ...courtResults,
            ...widgetResults,
            ...federationResults,
            ...verificationResults,
            ...countryResults
          ].map((result) => [
            result.tool_use_id,
            result
          ])
        );

        return requestedCalls.map((call) =>
          byId.get(call.id) ??
          (overBudget.has(call.id)
            ? {
                tool_use_id: call.id,
                content: JSON.stringify({
                  status: "POLICY_BLOCKED",
                  error: "TOOL_CALL_BUDGET_EXCEEDED",
                  instruction:
                    "Limit wywołań narzędzi w tej turze został wyczerpany. Odpowiedz na podstawie tego, co już masz, i wskaż, czego nie sprawdzono."
                })
              }
            : {
                tool_use_id: call.id,
                content: JSON.stringify({
                  status: "BLOCKED",
                  error: "UNKNOWN_RUNTIME_TOOL"
                })
              })
        );
      }
    });

    transferExecutionEvents(execution.events, audit);
    // What did not fit the model's window, in the progress in Polish (task 02).
    for (const event of execution.events.filter((item) => item.type === "gate" && item.target === "CONTEXT_BUDGET")) {
      const trimmed = /trimmed=([^;]*)/u.exec(event.detail ?? "")?.[1]?.split(",").filter(Boolean) ?? [];
      if (trimmed.length) step("PREPARE", `nie zmieściło się w oknie modelu (do odczytu przez model): ${trimmed.map((item) => path.basename(item, ".md")).join(", ")}`);
    }

    // A client or situation report without its blueprint would end as a technical block
    // although the model wrote the report: one repair call with only the report tool.
    const blueprintKind: ReportBlueprintKind | null =
      execution.workflowPlan.id === "CLIENT_REPORT_V1" || execution.workflowPlan.id === "SITUATION_REPORT_V1"
        ? execution.workflowPlan.id
        : null;
    // raport-klienta-v1 / raport-sytuacyjny-v2: "jeśli niejasne z kontekstu — zapytaj prawnika
    // jednym pytaniem". A question to the user is the answer of this turn, not a report without
    // its blueprint: no repair call and no block.
    const reportQuestion = Boolean(blueprintKind) && waitsForUser(execution.output);
    if (blueprintKind && !reportQuestion && !reportTools.acceptedFor(blueprintKind) && execution.output.trim() && !request.model.startsWith("local/")) {
      step("MODEL", "zapis raportu w formacie aplikacji");
      try {
        await this.providers.stream(request.provider, {
          model: request.model,
          systemPrompt: [reportTools.systemPromptAppendix(), blueprintRepairSchema(this.registry, blueprintKind)].filter(Boolean).join("\n\n"),
          messages: [
            ...(documentContext
              ? [{ role: "user" as const, content: "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\n" + documentContext + "\n[/LOCAL_DOCUMENT_CONTEXT]" }]
              : []),
            { role: "user", content: protectedQuery },
            { role: "assistant", content: execution.output },
            { role: "user", content: BLUEPRINT_REPAIR_REQUEST }
          ],
          tools: reportTools.schemas(),
          runTools: async (calls) => [
            ...(await reportTools.runTools(calls.filter((call) => reportTools.handles(call.name)))),
            ...calls
              .filter((call) => !reportTools.handles(call.name))
              .map((call) => ({ tool_use_id: call.id, content: JSON.stringify({ status: "BLOCKED", error: "ONLY_SUBMIT_REPORT_BLUEPRINT" }) }))
          ],
          maxIterations: 3,
          reasoning: "none"
        });
      } catch {
        // The block below names the missing blueprint.
      }
      audit.record("gate", "REPORT_BLUEPRINT_REPAIR", reportTools.acceptedFor(blueprintKind) ? "OK" : "BLOCKED", { kind: blueprintKind });
    }

    const modelSelectedSkills =
      execution.events.some(
        (event) =>
          event.target ===
            "MODEL_SKILL_SELECTION" &&
          event.status === "OK"
      );
    if (modelSelectedSkills) {
      // Report what the model actually loaded (audited corpus reads).
      const selection =
        corpusTools.modelSkillSelection();
      execution.loadedSkills =
        selection.loadedSkills;
      execution.domainSkills =
        selection.domainSkills;
      execution.executionSkills =
        selection.executionSkills;
      // Every skill the model read (or the app preloaded) is a skill_read in the
      // audit; a SKILL.md read only in part is DEGRADED, not a read skill.
      for (const read of corpusTools.skillReads()) {
        if (audit.events.some((event) => event.type === "skill_read" && event.target === read.skill && event.status === "OK")) continue;
        audit.record("skill_read", read.skill, read.complete ? "OK" : "DEGRADED", {
          how: read.how,
          ...(read.how === "tool" ? { readChars: read.read, totalChars: read.total } : {})
        });
      }
      // Never the placeholder: the DR the model read, else the router.
      execution.primarySkill =
        selection.primarySkill ?? ROUTER_SKILL;
      // The model routed itself: the route is the DR it actually read
      // (router-v3 only when it found no legal domain), not the placeholder.
      audit.record(
        "route",
        selection.primarySkill ?? "prawny-router-v3",
        "OK",
        {
          role: "primary-domain",
          selection: "model-auto-selection",
          domainSkills: selection.domainSkills
        }
      );
    }

    // W3.7 at the review step: the three reviewers run even when the author did not call them; a
    // verdict the author writes itself is no review (user 2026-12-20). The draft kept between stages
    // is reviewed, and the reports go into the answer.
    if (independentReview && request.processWorkflowContext?.checkpoint === "CP-PEER" && !independentReview.auditEvents().length) {
      // The version this answer wrote, when it wrote one: the review is of what the user gets.
      const saved = protectedProcessContext?.draft?.text ?? "";
      const written = pleadingStepText(execution.output, saved || null);
      const draft = written.kind === "FULL" ? written.text : saved;
      if (draft.trim().length >= 200) {
        step("VERIFY", "recenzja niezależna: sędzia referent, red team strony, pełnomocnik przeciwnika (uruchomiona przez aplikację)");
        const [result] = await independentReview.runTools([{ id: "app-peer-review", name: INDEPENDENT_REVIEW_TOOL, input: { draft } }]);
        const section = result ? reviewReportSection(typeof result.content === "string" ? result.content : JSON.stringify(result.content)) : "";
        if (section) execution.output = withSectionBeforeDisclaimer(execution.output, section);
        audit.record("gate", "PEER_REVIEW_BY_APPLICATION", section ? "OK" : "DEGRADED", { detail: section ? "autor nie uruchomił recenzji; uruchomiła ją aplikacja" : "recenzja bez wyniku" });
      } else {
        audit.record("gate", "PEER_REVIEW_BY_APPLICATION", "DEGRADED", { detail: "brak zapisanego tekstu pisma do recenzji" });
      }
    }
    // The author changed the letter after the reviewers read it: the three read the final text, and their right remarks
    // go in as small, checked corrections (second-review.ts; left to the author, the round ran in two of four runs).
    if (independentReview?.lastReview() && request.processWorkflowContext?.checkpoint === "CP-PEER" && request.presetAnswer === undefined) {
      const saved = protectedProcessContext?.draft?.text ?? null;
      const written = pleadingStepText(execution.output, saved);
      const second = written.kind === "FULL"
        ? await secondReview({
            review: independentReview,
            final: written.text,
            request: judgedQuestion(modelQuery),
            correct: async (call) => {
              step("MODEL", "uwagi z drugiej recenzji: poprawki punktowe");
              return (await this.providers.stream(request.provider, {
                model: request.model,
                systemPrompt: [...(placeholderKey ? [placeholderKey] : []), call.systemPrompt].join("\n\n"),
                messages: [{ role: "user" as const, content: call.content }],
                accountContinuity: "none"
              })).fullText;
            },
            rates: euroRatesForDueMonths,
            started: (reasons) => step("VERIFY", `druga recenzja: po pierwszej zmieniono ${reasons.join("; ")}`)
          }).catch(() => ({ reasons: [], report: "", result: { text: written.text, applied: [], rejected: [] }, decisions: "", failed: true }))
        : null;
      if (second && written.kind === "FULL") {
        if (second.result.applied.length) {
          const withEdits = withSectionBeforeDisclaimer(execution.output, editBlocks(second.result.applied));
          const check = pleadingStepText(withEdits, saved);
          // The corrections as blocks where they give the same text; the whole letter otherwise.
          execution.output = check.kind === "FULL" && check.text === second.result.text
            ? withEdits
            : withSectionBeforeDisclaimer(execution.output, `${PLEADING_START}\n${second.result.text}\n${PLEADING_END}`);
        }
        execution.output = withSectionBeforeDisclaimer(execution.output, secondReviewSection(second));
        audit.record("gate", "PEER_REVIEW_SECOND_ROUND", second.failed ? "DEGRADED" : "OK", {
          detail: `${second.reasons.join("; ")}; wprowadzone=${second.result.applied.length}; odrzucone=${second.result.rejected.map((item) => item.reason).join(", ") || 0}`
        });
      }
    }
    // The pleading a W2 or W3 step wrote: its form and quotes, checked by the application on the final text (the
    // author giving the whole pleading to the tool first wrote it twice, 110 s: live test 2026-12-22).
    let formCheckSection = "";
    if (pleadingChecks && ["W2", "W3"].includes(request.processWorkflowContext?.stage ?? "") && !pleadingChecks.auditEvents().some((event) => event.operation === "lint")) {
      const written = pleadingStepText(execution.output, protectedProcessContext?.draft?.text ?? null);
      if (written.kind === "FULL") {
        step("VERIFY", "kontrola formy i cytatów pisma (uruchomiona przez aplikację)");
        const section = await pleadingChecks.reportSection(written.text, [...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts]).catch(() => "");
        formCheckSection = section;
        if (section) execution.output = withSectionBeforeDisclaimer(execution.output, section);
        else audit.record("gate", "PLEADING_CHECK", "DEGRADED", { detail: "kontrola formy i cytatów nie powiodła się" });
      }
    }
    for (const event of pleadingChecks?.auditEvents() ?? []) {
      audit.record("gate", "PLEADING_CHECK", /^(PASS|OK|NIE DOTYCZY)$/u.test(event.result) ? "OK" : "DEGRADED", { detail: `${event.operation}: ${event.result}` });
    }
    for (const event of independentReview?.auditEvents() ?? []) {
      audit.record("gate", "INDEPENDENT_REVIEW", event.error ? "DEGRADED" : "OK", {
        detail: `round=${event.round};role=${event.role};isolation=${event.isolation};verdict=${event.verdict};documents=${event.documents};chars=${event.sourceChars}${event.reasons.length ? `;reasons=${event.reasons.join(",")}` : ""}${event.error ? `;error=${event.error}` : ""}`
      });
    }
    for (const event of caseFileTools?.auditEvents() ?? []) {
      audit.record(
        event.tool === "read_case_file" ? "resource_read" : "tool_decision",
        event.tool === "read_case_file" ? `local-document:${event.target}` : `case-files:${event.target}`,
        event.decision === "ALLOW" ? "OK" : "BLOCKED",
        { tool: event.tool, protectedOnly: true, ...(event.detail ?? {}) }
      );
    }
    if (matrixRecallPassages.length) {
      const unread = unreadPassages(matrixRecallPassages, caseFileTools?.readChunks() ?? []);
      audit.record("gate", "MATRIX_RECALL", unread.length ? "DEGRADED" : "OK", {
        passages: matrixRecallPassages.length,
        read: matrixRecallPassages.length - unread.length,
        ...(unread.length ? { unread: unread.slice(0, 20).map((item) => `${item.documentId}:${item.chunkIndex}`) } : {})
      });
    }
    const readCaseTexts: string[] = [];
    for (const read of caseFileTools?.readChunks() ?? []) {
      citationSources.push({
        caseId: request.caseFiles!.caseId,
        documentId: read.documentId,
        sourceScope: "CASE_KNOWLEDGE",
        chunks: read.chunks
      });
      readCaseTexts.push(read.chunks.map((chunk) => chunk.text).join("\n"));
    }
    // Dokumenty sprawy czytane narzędziem w tej turze: ich sygnatury i kwoty to fakty sprawy
    // (jak przy załącznikach), nie orzecznictwo ani stawki ustawowe do weryfikacji.
    if (readCaseTexts.length > 0) {
      for (const signature of ownCaseFileNumbers(readCaseTexts, "")) ledger.addCaseFileNumber(signature);
      for (const signature of mentionedCaseNumbers(readCaseTexts)) ledger.addMaterialCase(signature);
      for (const key of amountKeysIn(readCaseTexts.join("\n"))) ledger.addFactAmount(key);
    }

    for (const event of countryTools?.auditEvents() ?? []) {
      audit.record(event.tool === "read_country_law" ? "resource_read" : "tool_decision", `country-law:${event.target.slice(0, 160)}`, event.ok ? "OK" : "DEGRADED", { tool: event.tool });
    }
    for (const event of coreLawTools?.auditEvents() ?? []) {
      audit.record(
        event.tool === "read_core_law_article"
          ? "resource_read"
          : "tool_decision",
        `core-law:${event.target}`,
        event.decision === "ALLOW" ? "OK" : "BLOCKED",
        {
          tool: event.tool,
          ...(event.detail ? event.detail : {})
        }
      );
    }

    const corpusAudit = corpusTools.auditEvents();
    // A refused read that grants no content and that the model can correct
    // (router-v3 not read yet, a guessed file name, a malformed or binary read,
    // an unknown corpus tool) is guidance, not a failed turn - also when the
    // runtime routed the skills (document generation), where the required
    // reads are enforced separately by G39H. Path escapes (INVALID_RESOURCE_PREFIX,
    // PATH_ESCAPE), the criminal qualifier and other refusals still block.
    const correctableCorpusRefusal =
      /^(ROUTER_V3_REQUIRED_FIRST|LEGAL_RESOURCE_NOT_FOUND|LEGAL_SKILL_NOT_FOUND|LEGAL_RESOURCE_NOT_FILE|LEGAL_RESOURCE_NOT_TEXT|LEGAL_RESOURCE_REQUEST_INVALID|INVALID_RESOURCE_OFFSET|INVALID_RESOURCE_CURSOR|UNKNOWN_LEGAL_CORPUS_TOOL)/;
    const correctable = (event: (typeof corpusAudit)[number]) =>
      correctableCorpusRefusal.test(
        String(event.detail?.error ?? "")
      );
    // Poprawialna odmowa = DEGRADED, nie BLOCKED: HYBRID-VAL przed .docx odrzuca każde
    // zdarzenie BLOCKED sesji źródłowej, a bramka G36 takiej odmowy nie blokuje.
    for (const event of corpusAudit) {
      audit.record(
        event.tool === "read_legal_resource" || event.tool === "Read"
          ? "resource_read"
          : "tool_decision",
        event.target,
        event.decision === "ALLOW"
          ? "OK"
          : correctable(event)
            ? "DEGRADED"
            : "BLOCKED",
        {
          tool: event.tool,
          ...(event.detail ? event.detail : {})
        }
      );
    }

    const corpusBlocked = corpusAudit.some(
      (event) =>
        event.decision === "BLOCK" &&
        !correctable(event)
    );
    audit.record(
      "gate",
      "G36_LEGAL_CORPUS_RUNTIME",
      corpusBlocked ? "BLOCKED" : "OK",
      { toolEvents: corpusAudit.length }
    );

    const reportAudit =
      reportTools.auditEvents();
    for (const event of reportAudit) {
      audit.record(
        "tool_decision",
        event.target,
        event.decision === "ALLOW"
          ? "OK"
          : "BLOCKED",
        {
          tool: event.tool,
          ...(event.detail
            ? event.detail
            : {})
        }
      );
    }

    if (federationTools) {
      const federationAudit =
        federationEvents;
      for (
        const event
        of federationAudit
      ) {
        audit.record(
          "tool_decision",
          event.source
            ? "federated-legal:" +
              event.source
            : "federated-legal",
          // Niedostępne źródło = DEGRADED (jak bramka G40); odmowa polityki = BLOCKED.
          event.decision ===
            "ALLOW"
            ? "OK"
            : event.outcome ===
                "SOURCE_UNAVAILABLE"
              ? "DEGRADED"
              : "BLOCKED",
          {
            tool:
              event.tool,
            ...(event.detail
              ? event.detail
              : {})
          }
        );
      }
      audit.record(
        "gate",
        "G40_FEDERATED_LEGAL_RESEARCH",
        federationAudit.some(
          (event) =>
            event.decision ===
              "BLOCK"
        )
          ? "DEGRADED"
          : "OK",
        {
          toolEvents:
            federationAudit.length,
          verificationAuthority:
            "LEX_NATIVE_ONLY"
        }
      );
    }

    const workflowReads: DeterministicWorkflowReadReport =
      evaluateDeterministicWorkflowReads(
        execution.workflowPlan,
        corpusAudit,
        execution.events
      );
    const workflowResourcesBlocked =
      workflowReads.result === "BLOCKED";
    audit.record(
      "gate",
      "G39H_WORKFLOW_RESOURCE_READS",
      workflowResourcesBlocked ? "BLOCKED" : "OK",
      {
        workflow: workflowReads.workflow,
        required: workflowReads.required,
        observed: workflowReads.observed,
        missing: workflowReads.missing
      }
    );

    // Mandatory path, profile PEŁNY: the router's gate blocks (CN, REM, WYJ) must be
    // visible in the answer. One correcting round with the gate modules; what is
    // still missing after it degrades the answer (⛔ TRYB ZDEGRADOWANY).
    // The profile after the answer: a criminal domain the model read makes it PEŁNY.
    // Gate modules not yet in the context are loaded for the correcting round.
    const criminalAfter =
      pathFacts.criminal || [...(execution.domainSkills ?? []), execution.primarySkill].some((skill) => skill.startsWith(domainNumber("03")));
    const effectiveProfile: PathProfile = pathProfile({
      mode: request.modeDecision?.mode ?? request.mode,
      simple: simpleTurn,
      criminal: criminalAfter,
      documentGeneration: pathFacts.documentGeneration,
      verification,
      analysis: legalTurn && analysisRequested(pathFacts.query),
      ...(scope ? { scope } : {})
    });
    if (mandatoryModel && legalTurn && effectiveProfile !== profile) {
      for (const resource of preloadForTurn(mandatoryModel, { ...pathFacts, criminal: criminalAfter, profile: effectiveProfile })) {
        if (contextResources.has(resource)) continue;
        const stepOfPipeline = request.processWorkflowContext?.checkpoint;
        if (stepOfPipeline && checkpointOwned(resource)) {
          deferredToCheckpoint.set(canonicalPath(resource), `wczytywany przez aplikację w punkcie ${checkpointsReading(resource).join(", ")} potoku pisma (nie w tym kroku)`);
          continue;
        }
        const content = this.readCorpus(resource);
        if (!content) continue;
        contextResources.add(resource);
        audit.record("resource_read", resource, "OK", { detail: "runtime-preload;mandatory-path;escalated", profile: effectiveProfile });
        pathSections.push(`# MANDATORY PATH RESOURCE: ${resource}\n\n${forModel(resource, content)}`);
      }
      pathSections.push(mandatoryPathInstructions(mandatoryModel, effectiveProfile, [...contextResources]));
    }
    // Professions' statutes under the model's own abbreviations ("art. 91 PrAdw"): named, so the
    // article is matched to its act by the gates.
    // A marker carried over with an older date is this turn's reading of the same link: dated anew.
    // The edits of a contract's last reading are for the application, not for the reader nor for the gates.
    const contractTurn = request.contractWorkflowContext;
    const contractSteps = contractTurn ? contractTurn.checkpoints ?? [contractTurn.checkpoint] : [];
    const contractEdits = contractTurn && contractTurn.mode !== "ANALYSIS" && contractSteps.includes("AU-DISC") && !contractSteps.includes("AU-STRIP")
      ? splitContractEdits(execution.output)
      : null;
    if (contractEdits) execution.output = contractEdits.text;
    let modelOutput = legalTurn ? refreshVerMarkerDates(expandProfessionActAbbreviations(printedSuperscripts(execution.output)), ledger) : execution.output;
    const corrections: AnswerCorrection[] = [];
    // A legal answer (router: "odpowiedź prawna"): it cites the law or a domain skill was read.
    const domainSkillRead = audit.events.some(
      (event) => event.type === "skill_read" && event.status === "OK" && event.target !== ROUTER_SKILL && event.target !== activeJurisdictionPack()
    );
    const legalAnswer = (text: string) => legalTurn && (domainSkillRead || detectLegalReferences(text).length > 0 || caseSignaturesIn(text).length > 0);
    const correctionEligible = Boolean(
      mandatoryModel &&
      legalTurn &&
      !request.model.startsWith("local/") &&
      // Plain legal chat only: structured outputs and workflow checkpoints have their own contracts.
      !request.documentAstOutput &&
      !request.guideContext &&
      !request.processWorkflowContext &&
      !request.courtWorkflowContext &&
      !request.chronologyWorkflowContext &&
      !request.contractWorkflowContext &&
      !request.orderedCaseWorkflowContext &&
      // Questions to the user (missing facts) are not the legal answer the gates belong to.
      !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null) &&
      legalAnswer(modelOutput)
    );
    const missingGates = correctionEligible ? missingGateBlocks(mandatoryModel!, effectiveProfile, modelOutput) : [];
    // Supervised content (supervised-content.ts): the causal method on a causal question, the
    // case's timeline when the request concerns the course of events.
    const readResources = () =>
      new Set([...contextResources, ...audit.events.filter((event) => event.type === "resource_read" && event.status === "OK").map((event) => event.target)]);
    const supervisedFor = (text: string): SupervisedCheck[] =>
      supervisedChecks({
        query: pathFacts.query,
        answer: text,
        readResources: readResources(),
        ...(request.caseTimelineDates?.length ? { timelineDates: request.caseTimelineDates } : {})
      });
    // A correcting round over an API model: the main call's system prompt, tools and messages
    // (the provider reads them from its cache; the system prompt already holds every path
    // section) followed by the answer and the request, tools defined but not callable. Before,
    // each round sent its own ~65k-token prompt and wrote it to the cache again. Local models
    // and account clients keep the short prompt.
    const reusable = execution.modelPrompt && !request.model.startsWith("local/") && !request.model.startsWith("account/") ? execution.modelPrompt : null;
    const accountCache =
      request.model.startsWith("account/") && execution.modelPrompt?.systemPromptCachePrefix
        ? {
            systemPrompt: execution.modelPrompt.systemPrompt,
            systemPromptCachePrefix: execution.modelPrompt.systemPromptCachePrefix,
            // The case files and the closed steps' findings of the main call: the round reads them
            // from the cache and checks the answer against the same material.
            leading: execution.modelPrompt.messages.filter(
              (message) => typeof message.content === "string" && /^\[(?:LEX_STAGE_MODULES|LOCAL_DOCUMENT_CONTEXT|LEX_CASE_FINDINGS)/u.test(message.content)
            ),
            // A Claude account with the native corpus: the round goes the main call's way (the same
            // stable system text, corpus tools and Lex tools), so the account's Claude reads that
            // prefix from its cache. Before, a source-check round wrote ~410k tokens again
            // (2026-12-16). The tools stay defined but answer that this round only edits. The same for a
            // step whose skills the application gives (a pleading's checkpoint): its main call has the Lex
            // tools too, and a round without them read nothing and wrote 531k tokens (2026-12-22).
            // The corpus only when the main call had it: a pleading's step has it in the prompt, and a round that said
            // otherwise in its first lines read nothing (528k and 733k tokens written anew, live pleading 2026-12-25).
            ...((nativeCorpus && execution.modelPrompt.withCorpus) || (request.provider === "anthropic" && execution.modelPrompt.tools?.length)
              ? {
                  corpus: {
                    accountCacheFrom: {
                      systemPrompt: execution.modelPrompt.systemPrompt,
                      systemPromptCachePrefix: execution.modelPrompt.systemPromptCachePrefix,
                      messages: execution.modelPrompt.messages,
                      ...(execution.modelPrompt.caseKey ? { caseKey: execution.modelPrompt.caseKey } : {})
                    },
                    ...(nativeCorpus && execution.modelPrompt.withCorpus ? { nativeCorpus: { root: this.registry.root } } : {}),
                    tools: execution.modelPrompt.tools ?? [],
                    runTools: async (calls: NormalizedToolCall[]) =>
                      calls.map((call) => ({ tool_use_id: call.id, content: CORRECTING_ROUND_NO_TOOLS }))
                  } satisfies Partial<ProviderStreamParams>
                }
              : {})
          }
        : null;
    // The correcting rounds of a turn share a budget measured on this model's own pace (a pleading
    // took 1006 s, 2026-11-20): twice the time of the first answer, at least
    // LEX_CORRECTION_BUDGET_S (default 300 s). A running round is never cut (slow servers, user
    // 2026-11-20): the budget only decides whether the next round starts; past it the first
    // version stays with its marks.
    const firstAnswerMs = Date.now() - firstAnswerStarted;
    const roundsStarted = Date.now();
    const roundBudgetMs = Math.max(Math.max(60, Number(process.env.LEX_CORRECTION_BUDGET_S) || 300) * 1000, firstAnswerMs * 2);
    const roundsLeftMs = () => roundBudgetMs - (Date.now() - roundsStarted);
    // Correcting rounds of the model only in the complex tasks (user 2026-11-21): a pleading, a
    // contract, a court analysis (and their pipelines). The simpler paths keep the checks, their
    // result goes into the answer as marks and warnings, without one more generation. An answer
    // with no substance (only "sprawdzę…") is useless on any path: that round stays.
    const roundSkill = taskRoute?.primary ?? execution.workflowPlan.executionSkill ?? "";
    const complexRounds =
      COMPLEX_ROUND_SKILLS.has(roundSkill) || Boolean(request.processWorkflowContext || request.contractWorkflowContext || request.courtWorkflowContext);
    const skippedRounds: string[] = [];
    // A pleading pipeline's working steps (scan, matrices, chains, anomalies, checks of the start):
    // their reports are working material for the letter, which is rewritten and checked again in the
    // steps that write it (frame, draft, quality, final audit). A rewrite of such a report costs
    // minutes and changes nothing in the file: the checks stay, their result stays as marks (user
    // 2026-11-25: correcting rounds only where they are needed).
    const pipelineStep = request.processWorkflowContext?.checkpoint;
    const pipelineWorkingStep = Boolean(pipelineStep) && !PIPELINE_LETTER_STEPS.has(pipelineStep!);
    // allowOnSimplePath: the case-law path keeps one round for a ruling's content attributed wrongly
    // (a party's argument or a lower court's view given as the court's, a ruling off the question,
    // a wrong court) - rare and serious (user 2026-11-26).
    const roundsExhausted = (round: string, allowOnSimplePath = false) => {
      if (request.presetAnswer !== undefined) {
        skippedRounds.push(round);
        audit.record("gate", "CORRECTION_ROUNDS_SKIPPED", "OK", { detail: `preset-answer;${skippedRounds.join(",")}` });
        step("MODEL", `runda „${round}” pominięta (pismo z zapisanego projektu, bez modelu); wynik kontroli zostaje w odpowiedzi`);
        return true;
      }
      if (pipelineWorkingStep && round !== "odpowiedź bez treści") {
        skippedRounds.push(round);
        audit.record("gate", "CORRECTION_ROUNDS_SKIPPED", "OK", { detail: `pipeline-working-step:${pipelineStep};${skippedRounds.join(",")}` });
        step("MODEL", `runda „${round}” pominięta (krok roboczy ${pipelineStep}: pismo jest sprawdzane w krokach, które je piszą); wynik kontroli zostaje w odpowiedzi`);
        return true;
      }
      if (!complexRounds && round !== "odpowiedź bez treści" && !allowOnSimplePath) {
        skippedRounds.push(round);
        audit.record("gate", "CORRECTION_ROUNDS_SKIPPED", "OK", { detail: `simple-path:${roundSkill || "brak"};${skippedRounds.join(",")}` });
        step("MODEL", `runda „${round}” pominięta (ścieżka prosta: ${roundSkill || "pytanie"}); wynik kontroli zostaje w odpowiedzi`);
        return true;
      }
      if (roundsLeftMs() > 0) return false;
      audit.record("gate", "CORRECTION_BUDGET", "DEGRADED", { skipped: round, budgetSeconds: Math.round(roundBudgetMs / 1000), firstAnswerSeconds: Math.round(firstAnswerMs / 1000) });
      step("MODEL", `czas rund poprawczych wyczerpany: ${round} pominięta, zostaje wersja z oznaczeniami`);
      return true;
    };
    const correctingRound = (answer: string, instruction: string, systemPrompt?: string, form: string = CORRECTED_ANSWER_FORM): Partial<ProviderStreamParams> & Pick<ProviderStreamParams, "systemPrompt" | "messages"> =>
      reusable
        ? {
            ...reusable,
            ...(reusable.tools?.length ? { toolChoice: "none" as const } : {}),
            messages: [...reusable.messages, { role: "assistant" as const, content: answer }, { role: "user" as const, content: form ? `${instruction}\n\n${form}` : instruction }]
          }
        : accountCache
          ? {
              // An account model: the main call's system prompt (its stable part is cached by the
              // account's Claude since it goes as the system prompt, providers/account-session.ts),
              // without tools; the round's own messages after it.
              systemPrompt: accountCache.systemPrompt,
              systemPromptCachePrefix: accountCache.systemPromptCachePrefix,
              ...(accountCache.corpus ?? {}),
              messages: [
                ...accountCache.leading,
                // Letter for letter the main call's last turn (no selection header, the date after it), or the
                // round read nothing of that call's message and wrote 180-240 thousand tokens anew (2027-01-01).
                { role: "user" as const, content: withToday(parseSkillSelectionEnvelope(modelQuery).query.trim()) },
                { role: "assistant" as const, content: answer },
                { role: "user" as const, content: form ? `${instruction}\n\n${form}` : instruction }
              ]
            }
          : {
            systemPrompt:
              systemPrompt ??
              [
                ...(placeholderKey ? [placeholderKey] : []),
                identityPrompt,
                ...(request.modeDecision ? [queryModePrompt(request.modeDecision)] : []),
                ...answerScopePrompt(scope, effectiveProfile, Boolean(request.processWorkflowContext || request.orderedCaseWorkflowContext)),
                ...pathSections
              ].join("\n\n"),
            messages: [
              { role: "user" as const, content: modelQuery },
              { role: "assistant" as const, content: answer },
              { role: "user" as const, content: form ? `${instruction}\n\n${form}` : instruction }
            ]
          };
    // Point edits on an account model whose findings carry the source's wording themselves: the answer and the
    // findings are enough. With the main call's skills, files and tools one round read 852 thousand tokens to
    // return 685 (claim 2026-12-25). API models keep the main call's prompt: theirs is one request, from the cache.
    const editingRound = (answer: string, instruction: string): Partial<ProviderStreamParams> & Pick<ProviderStreamParams, "systemPrompt" | "messages"> => ({
      systemPrompt: [...(placeholderKey ? [placeholderKey] : []), POINT_EDITS_ROUND].join("\n\n"),
      messages: [
        { role: "user" as const, content: `[PYTANIE UŻYTKOWNIKA]\n${judgedQuestion(modelQuery).slice(0, 4_000)}\n\n[ODPOWIEDŹ DO POPRAWY]\n${answer}\n[/ODPOWIEDŹ DO POPRAWY]` },
        { role: "user" as const, content: `${instruction}\n\n${POINT_EDITS_FORM}` }
      ]
    });
    const supervisedMissing = correctionEligible ? supervisedFor(modelOutput).filter((check) => check.correction) : [];

    if ((missingGates.length || supervisedMissing.length) && !roundsExhausted("ścieżka obowiązkowa")) {
      step(
        "MODEL",
        `ścieżka obowiązkowa: uzupełnienie ${[...missingGates.map((item) => item.block), ...supervisedMissing.map((check) => check.id)].join(", ")}`
      );
      // Only blocks missing (no content to supervise): the model writes those blocks alone and the
      // application appends them, instead of a second generation of the whole answer.
      const blocksOnly = missingGates.length > 0 && supervisedMissing.length === 0;
      try {
        const corrected = await this.providers.stream(request.provider, {
          model: request.model,
          ...(blocksOnly
            ? correctingRound(modelOutput, gateBlocksOnlyPrompt(missingGates), undefined, "")
            : correctingRound(modelOutput, [
                ...(missingGates.length ? [gateCorrectionPrompt(missingGates)] : []),
                ...(supervisedMissing.length
                  ? [
                      "Nadzór aplikacji nad treścią odpowiedzi — uzupełnij i zwróć PEŁNĄ poprawioną odpowiedź (nie opis zmian):",
                      ...supervisedMissing.map((check) => `- ${check.correction}`),
                      ...(missingGates.length ? [] : ["Nie dodawaj przepisów, sygnatur ani wartości liczbowych, których nie było w odpowiedzi; zachowaj bez zmian istniejące znaczniki ✅/🟨/⚠️."])
                    ]
                  : [])
              ].join("\n"))),
          accountContinuity: "none",
                    reasoning: "none"
        });
        const returned = withoutCorrectionPreface(corrected.fullText).trim();
        const text = blocksOnly && returned ? `${modelOutput.trimEnd()}\n\n${returned}` : returned;
        const remaining = text ? missingGateBlocks(mandatoryModel!, effectiveProfile, text) : missingGates;
        const remainingSupervised = text ? supervisedFor(text).filter((check) => check.correction) : supervisedMissing;
        const rejected = blocksOnly ? (returned ? null : "pusta odpowiedź") : rewriteRejection(modelOutput, text);
        const accepted =
          !rejected && Boolean(text) && remaining.length + remainingSupervised.length < missingGates.length + supervisedMissing.length;
        if (accepted) {
          corrections.push(
            answerCorrection(
              "MANDATORY_PATH",
              [...missingGates.map((item) => `brak bloku ${item.block}`), ...supervisedMissing.map((check) => check.correction!)],
              modelOutput,
              text
            )
          );
          modelOutput = text;
        }
        audit.record("gate", "MANDATORY_PATH_CORRECTION", accepted && remaining.length + remainingSupervised.length === 0 ? "OK" : "DEGRADED", {
          missing: [...missingGates.map((item) => item.block), ...supervisedMissing.map((check) => check.id)],
          remaining: accepted
            ? [...remaining.map((item) => item.block), ...remainingSupervised.map((check) => check.id)]
            : [...missingGates.map((item) => item.block), ...supervisedMissing.map((check) => check.id)],
          ...(rejected ? { rejected } : {}),
          // The correction's own cost, apart from the turn's total.
          ...(corrected.usage ? { inputTokens: corrected.usage.inputTokens, outputTokens: corrected.usage.outputTokens } : {})
        });
      } catch (error) {
        audit.record("gate", "MANDATORY_PATH_CORRECTION", "DEGRADED", {
          missing: [...missingGates.map((item) => item.block), ...supervisedMissing.map((check) => check.id)],
          error: error instanceof Error ? error.message.slice(0, 200) : "CORRECTION_FAILED"
        });
      }
    }
    // "Skróć raport": the analysis with its control blocks is in the answer above; a note on the shortened text that
    // the blocks are missing told the reader nothing (live report 2026-12-29).
    const shortenedAnswer = editAsked && /(?<![\p{L}])(?:skró[ćct]|streść|streszcz|upro[śs][ćc]|krócej|kr[óo]tsz)/iu.test(pathFacts.query) && earlierUserTurns(request.query).length > 0;
    if (!shortenedAnswer && (missingGates.length || supervisedMissing.length) && skippedRounds.includes("ścieżka obowiązkowa")) {
      modelOutput += `\n\n[ŚCIEŻKA OBOWIĄZKOWA — w odpowiedzi brak: ${[...missingGates.map(missingGateLabel), ...supervisedMissing.map((check) => check.id)].join(", ")}]`;
    }

    // A bare article whose number this turn verified in several acts ("art. 11": KC and PrUp):
    // the application cannot tell which is meant, so one correcting round asks the model to name
    // the act at those citations only. Bare articles with one verified act are completed by the
    // application (completeBareArticleActs); unverified ones are marked ⚠️, not asked about.
    const ambiguous = legalTurn && !request.documentAstOutput && !request.model.startsWith("local/") && !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null)
      ? ambiguousBareArticles(modelOutput, ledger)
      : [];
    if (ambiguous.length > 0 && !roundsExhausted("nazwa aktu")) {
      step("MODEL", `nazwa aktu przy ${ambiguous.length} powołaniach: runda poprawcza`);
      const instruction = [
        "KONTROLA APLIKACJI — nazwa aktu: w odpowiedzi są powołania przepisów bez nazwy aktu, a ten sam numer artykułu zweryfikowano w tej turze w kilku aktach:",
        ...ambiguous.map((item) => `- ${item.claim} (wiersz ${item.line}): ${item.acts.join(" albo ")}`),
        "Przy każdym z tych powołań dopisz nazwę albo skrót właściwego aktu. Nie zmieniaj niczego innego (treści, układu, znaczników ✅/⚠️, ramek etapów)."
      ].join("\n");
      try {
        const corrected = await this.providers.stream(request.provider, {
          model: request.model,
          // Point edits: the whole answer written again for a few names of acts took 70 s and 10k tokens
          // (live pleading 2026-12-25). A model that returns the whole answer is still taken.
          ...(accountCache ? editingRound(modelOutput, instruction) : correctingRound(modelOutput, instruction, undefined, POINT_EDITS_FORM)),
          accountContinuity: "none",
                    reasoning: "none"
        });
        const reply = corrected.fullText.trim();
        const edited = applyPointEdits(modelOutput, reply);
        const text = edited.applied ? edited.text.trim() : /^\s*\{/u.test(reply) ? "" : reply;
        const remaining = text ? ambiguousBareArticles(text, ledger) : ambiguous;
        // The same answer with the acts named: about the same length, fewer ambiguous citations.
        // Nothing of the answer may go: the round only names acts (a removed paragraph, a live case).
        const accepted = Boolean(text) && remaining.length < ambiguous.length && text.length >= modelOutput.length * 0.9 && text.length <= modelOutput.length * 1.2 && removedSentences(modelOutput, text).length === 0;
        if (accepted) {
          corrections.push(answerCorrection("ACT_NAME", ambiguous.map((item) => `${item.claim}: ${item.acts.join(" / ")}`), modelOutput, text));
          modelOutput = text;
        }
        audit.record("gate", "ACT_NAME_CORRECTION", accepted && remaining.length === 0 ? "OK" : "DEGRADED", {
          ambiguous: ambiguous.map((item) => `${item.claim} -> ${item.acts.join("|")}`),
          remaining: accepted ? remaining.map((item) => item.claim) : ambiguous.map((item) => item.claim)
        });
      } catch (error) {
        audit.record("gate", "ACT_NAME_CORRECTION", "DEGRADED", { error: error instanceof Error ? error.message.slice(0, 200) : "CORRECTION_FAILED" });
      }
    }
    if (ambiguous.length > 0 && skippedRounds.includes("nazwa aktu")) {
      modelOutput += `\n\n[NAZWA AKTU DO SPRAWDZENIA: ${ambiguous.map((item) => `${item.claim} — ${item.acts.join(" albo ")}`).join("; ")}]`;
    }

    // Task 08.4a: a cited act with a bill amending it pending in the Sejm (print, stage).
    const pendingSource = sejmPendingActs();
    if (pendingSource && legalTurn && !request.documentAstOutput && this.coreLawIndex && !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null)) {
      const summaries = this.coreLawIndex.distinctSummaries();
      const cited = new Map<string, string[]>();
      for (const record of ledger.all()) {
        if (record.status !== "VERIFIED" || record.kind !== "statute") continue;
        const eli = record.currentEli ?? /\/eli\/acts\/((?:DU|MP)\/\d{4}\/\d+)\//u.exec(record.sourceUrl ?? "")?.[1];
        const act = eli ? summaries.find((item) => item.currentEli === eli || item.eli === eli) : undefined;
        if (act?.title) cited.set(act.title, [...(cited.get(act.title) ?? []), record.claim]);
      }
      if (cited.size > 0) {
        try {
          const found = await pendingSource.forActs([...cited.keys()]);
          // A bill with no step for over a year is noise in a pleading (live run 2026-11-24: two KPC
          // bills stalled since 2024): recorded in the audit only.
          const pending = found.filter((item) => !stalledAmendment(item));
          if (pending.length > 0) {
            const notes = pendingAmendmentLines(pending).map((item) => ({
              anchors: [...cited.entries()].filter(([title]) => actName(title) === item.act).flatMap(([, claims]) => claims),
              line: item.line
            }));
            modelOutput = placeLegislativeNotes(modelOutput, notes, contractText(modelOutput) ? answerContractLines(modelOutput) : answerLetterLines(modelOutput));
            step("VERIFY", `prace legislacyjne w Sejmie: ${pending.map((item) => `druk ${item.number}`).join(", ")}`);
          }
          audit.record("gate", "SEJM_PENDING_AMENDMENTS", "OK", { acts: [...cited.keys()].length, pending: pending.map((item) => `${item.act}:${item.term}/${item.number}`), stalled: found.filter(stalledAmendment).map((item) => `${item.act}:${item.term}/${item.number}`) });
        } catch (error) {
          audit.record("gate", "SEJM_PENDING_AMENDMENTS", "DEGRADED", { error: error instanceof Error ? error.message.slice(0, 120) : "SEJM_FAILED" });
        }
      }
    }

    // What the answer says a judgment or interpretation is about must come from the text read
    // from the source (0.1.27: II SAB/Po 175/26 presented as an AI-hallucination ruling).
    // 1) Semantic: the connected model, in a separate context with only the question, the
    //    answer's claim and the document, judges topic and claim; each verdict quotes the
    //    document and the application checks the quote.
    // 2) Lexical, for documents without a valid verdict: the user's topic words and quotations
    //    given to it are in its text.
    // One correcting round for both; what remains is shown to the user next to the answer.
    // An answer that only defers ("nie mogę jeszcze…, odpowiedź zostanie przygotowana po…")
    // without the substance or a question: one correcting round; what stays is no basis for a file.
    if (legalTurn && !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null) && emptyDeferral(modelOutput) && !roundsExhausted("odpowiedź bez treści")) {
      step("MODEL", "odpowiedź bez treści i bez pytania: runda poprawcza");
      let text = "";
      try {
        const corrected = await this.providers.stream(request.provider, {
          model: request.model,
          ...correctingRound(modelOutput, NO_ANSWER_CORRECTION),
          accountContinuity: "none",
                    reasoning: "none"
        });
        text = corrected.fullText.trim();
      } catch {
        text = "";
      }
      const fixed = Boolean(text) && !rewriteRejection(modelOutput, text);
      audit.record("gate", "ANSWER_SUBSTANCE", fixed ? "OK" : "DEGRADED", { corrected: fixed });
      if (fixed) {
        corrections.push(answerCorrection("NO_ANSWER", ["odpowiedź odroczona bez treści i bez pytania do użytkownika"], modelOutput, text));
        modelOutput = text;
      }
    }

    // Strength of a pleading (2026-11-16): the record's passages on the issue and the
    // rulings read before the answer must be used or consciously set aside, and a thesis of the
    // decision is not conceded before the substantive law is checked. One correcting round.
    // The pleading's checks (strength, argument schema, evidence motions, admissions, deadlines) are
    // pisma-procesowe-v3's: a simple letter (pisma-proste-v2, its schema catalogue) and a contract
    // (analizator-umow-v1) are the router's exceptions to it and keep their own standards (user
    // 2026-11-21); a "wniosek o uzasadnienie" routed to pisma-proste is not held to seven elements.
    const leadingSkill = taskRoute?.primary ?? execution.workflowPlan.executionSkill ?? "";
    // A step of the pleading's pipeline is the pleading's also when its message is "tak" (small claim 2026-12-25: the
    // letter written after the user's decision was never checked).
    const pleadingAsked = legalTurn && (Boolean(request.processWorkflowContext) || isCourtPleading(latestUserTurn(request.query))) && leadingSkill !== "pisma-proste-v2" && leadingSkill !== "analizator-umow-v1";
    // What the strength and schema checks left (ST-PRE-W2 of the step register, step-register.ts).
    let pleadingPreW2: PleadingEvidence["preW2"] = null;
    // The refusal in the files rests on the opponent's explanations: a motion for access to the files is due.
    const schemaOptions = {
      refusalOnExplanations:
        pleadingAsked &&
        refusalOnExplanations(
          recognisedDocuments.map((document) => ({
            kind: document.kind,
            category: document.category as string,
            text: attachments.find((attachment) => attachment.documentId === document.documentId)?.chunks.map((chunk) => chunk.text).join("\n") ?? ""
          }))
        )
    };
    // An admission (a thesis conceded, a charge dropped) is checked on the wording of the provisions
    // before it stays (admission-check.ts; a live case: the GDPR thesis conceded for companies).
    const admissionFindings = async (answer: string) => {
      const conceded = admissions(answer);
      if (!conceded.length) return null;
      step("MODEL", `przyznanie w piśmie (${conceded.length}): sprawdzenie przesłanek na brzmieniu przepisów`);
      const cited = citedProvisions([...conceded, answer].join("\n"));
      const [wordings, ethics] = await Promise.all([
        this.verificationToolFactory
          ? provisionWordings(cited, (calls) => this.verificationToolFactory!(new VerificationLedger(), { localModel: false }).runTools(calls)).catch(() => [])
          : Promise.resolve([]),
        offline ? Promise.resolve([]) : ethicsWordings([...conceded, answer].join("\n")).catch(() => [])
      ]);
      return {
        conceded,
        instruction: admissionCorrection(conceded, wordings, ethics),
        provisions: wordings.map((item) => `${item.claim}:${item.status}`),
        ethics: ethics.length
      };
    };
    // A deadline the pleading adopts from a provision: its wording on the event date first (a live case
    // plan, point 9: art. 88a Pr. adw., 7 or 14 days). Event dates from the question and the decisions.
    const deadlineFindings = async (answer: string) => {
      if (!polishSystem || offline || !this.verificationToolFactory) return null;
      const provisions = deadlineProvisions(answer);
      if (!provisions.length) return null;
      const eventText = [
        pathFacts.query,
        ...recognisedDocuments
          .filter((document) => document.category === "ORZECZENIE")
          .map((document) => attachments.find((attachment) => attachment.documentId === document.documentId)?.chunks.map((chunk) => chunk.text).join("\n").slice(0, 3_000) ?? "")
      ].join("\n");
      const dates = eventDates(eventText, todayWarsaw()).slice(-2);
      if (!dates.length) return null;
      step("MODEL", `termin w piśmie: brzmienie ${provisions.map((item) => item.claim).join(", ")} na dzień zdarzenia`);
      const wordings = await deadlineWordings(provisions, dates, (calls) => this.verificationToolFactory!(new VerificationLedger(), { localModel: false }).runTools(calls)).catch(() => []);
      const changed = wordings.filter((item) => item.result !== "SAME");
      audit.record("gate", "DEADLINE_WORDING", changed.length ? "DEGRADED" : "OK", { items: wordings.map((item) => `${item.claim}@${item.asOf}:${item.result}`) });
      return changed.length ? { changed, instruction: deadlineCorrection(wordings) } : null;
    };
    if (legalTurn && !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null) && (strengthPassages.length || strengthRulings.length || strengthKeyFacts.length || pleadingAsked)) {
      const required = requiredPassages(strengthPassages, strengthKeyFacts);
      const gaps = strengthGaps(modelOutput, strengthPassages, [...new Set(strengthRulings)], required);
      const schema = pleadingAsked ? argumentSchemaGaps(modelOutput, schemaOptions) : [];
      const charges = pleadingAsked ? unaddressedCharges(modelOutput, pleadingCharges) : [];
      const unsettled = pleadingAsked ? unsettledFacts(modelOutput, pleadingSettle) : [];
      const unused = pleadingAsked ? unusedClaimFacts(modelOutput, pleadingLinks.facts, pleadingLinks.links) : [];
      // The pleading's checks first, side by side (an admission checked on the wording of the provisions,
      // a deadline on its wording at the event date), then ONE round for all of them (2026-11-20: three
      // rewrites in a row took most of 1006 s). Only for a draft letter: an analysis or a workflow step
      // keeps its answer, the unused passages go under it as a note.
      // In a pleading's checkpoint pipeline: the first draft (no draft kept yet) and the step that writes
      // the draft (CP-ATAK, W2); the other steps (scan, matrix, review) are not rewritten for the letter's
      // strength (each AUTO step did, about 300 s each).
      // In the pipeline the answer must hold the letter itself: a CP-1a validation report was "fixed" for a
      // missing petitum (live run 2026-11-20, 292 s).
      const letterInAnswer = answerLetterMarkup(modelOutput) !== null || /(?<![\p{L}])(?:wnosz[ęe]|wnosi\s+o|wnoszą)(?![\p{L}])/iu.test(modelOutput);
      // A working list of motions in CP-1a ran the round twice in one AUTO batch (live run 2026-11-21).
      const draftStep = request.processWorkflowContext ? request.processWorkflowContext.checkpoint === "CP-ATAK" : leadingSkill !== "pisma-proste-v2" && leadingSkill !== "analizator-umow-v1";
      const draftLetter = draftStep && (request.processWorkflowContext ? letterInAnswer : pleadingAsked || answerLetterMarkup(modelOutput) !== null || /(?<![\p{L}])(?:wnosz[ęe]|wnosi\s+o|wnoszą)(?![\p{L}])/iu.test(modelOutput));
      const [admission, deadline] = draftLetter && pleadingAsked ? await Promise.all([admissionFindings(modelOutput), deadlineFindings(modelOutput)]) : [null, null];
      const extraBlocks = [admission?.instruction, deadline?.instruction].filter((item): item is string => Boolean(item));
      const findingsCount = gaps.length + schema.length + charges.length + unsettled.length + unused.length + (admission ? admission.conceded.length : 0) + (deadline ? deadline.changed.length : 0);
      if (draftLetter && (gaps.length || schema.length || charges.length || unsettled.length || unused.length || extraBlocks.length) && !roundsExhausted("siła pisma")) {
        // Point edits, never the whole letter again: written anew for a missing "Dowód" line it took 114 s of a 350 s
        // answer (small claim, 2026-12-25). The schema alone needs no files; the other findings are corrected with the
        // case's context the main call had.
        const schemaOnly = schema.length > 0 && !gaps.length && !charges.length && !unsettled.length && !unused.length && !extraBlocks.length;
        audit.record("gate", "PLEADING_STRENGTH_ROUND", "OK", {
          form: "point-edits",
          passages: gaps.length,
          schema: schema.map((gap) => gap.element),
          charges: charges.length,
          unsettled: unsettled.map((item) => item.id),
          unused: unused.reduce((sum, item) => sum + item.facts.length, 0),
          admission: Boolean(admission),
          deadline: Boolean(deadline)
        });
        const reasons = [...schema.map((gap) => gap.element), ...(gaps.length ? ["fragmenty akt"] : []), ...(charges.length ? ["zarzuty strony"] : []), ...(unsettled.length ? ["fakty do rozliczenia"] : []), ...(unused.length ? ["fakty wspierające żądania"] : []), ...(admission ? ["przyznanie"] : []), ...(deadline ? ["termin"] : [])];
        step("MODEL", `siła pisma: ${findingsCount} ${findingsCount === 1 ? "brak" : findingsCount < 5 ? "braki" : "braków"} (${reasons.join(", ")}), jedna runda poprawcza`);
        let text = "";
        try {
          const corrected = await this.providers.stream(request.provider, {
            model: request.model,
            ...(schemaOnly
              ? accountCache
                ? editingRound(modelOutput, schemaPointEdits(schema))
                : correctingRound(modelOutput, schemaPointEdits(schema), undefined, POINT_EDITS_FORM)
              : correctingRound(
              modelOutput,
              [
                STRENGTH_POINT_EDITS,
                ...(gaps.length ? [strengthCorrection(gaps)] : []),
                ...(schema.length ? [schemaPointEdits(schema)] : []),
                ...(charges.length ? [chargeCorrection(charges)] : []),
                ...(unsettled.length ? [settleCorrection(unsettled)] : []),
                ...(unused.length ? [unusedCorrection(unused)] : []),
                ...extraBlocks
              ]
                .join("\n\n")
                // The sections the round holds, numbered 1, 2, 3 (each block has its own fixed number).
                .replace(/^\d\) (?=\p{Lu})/gmu, (() => {
                  let section = 0;
                  return () => `${++section}) `;
                })()),
              undefined,
              POINT_EDITS_FORM
            )),
            accountContinuity: "none",
                        reasoning: "none"
          });
          const reply = corrected.fullText.trim();
          const edited = applyPointEdits(modelOutput, reply);
          // A model that ignored the form and wrote the letter again is judged as before.
          text = edited.applied ? edited.text : /^\s*\{/u.test(reply) ? "" : reply;
        } catch {
          text = "";
        }
        // Accepted when it fixes something and loses no required passage the first draft had.
        const after = strengthGaps(text, strengthPassages, [...new Set(strengthRulings)], required);
        const lost = required.some((passage) => passageUsed(modelOutput, passage) && !passageUsed(text, passage));
        const schemaAfter = pleadingAsked ? argumentSchemaGaps(text, schemaOptions) : [];
        const chargesAfter = pleadingAsked ? unaddressedCharges(text, pleadingCharges) : [];
        const unsettledAfter = pleadingAsked ? unsettledFacts(text, pleadingSettle) : [];
        const count = (items: typeof unused) => items.reduce((sum, item) => sum + item.facts.length, 0);
        const unusedAfter = pleadingAsked ? unusedClaimFacts(text, pleadingLinks.facts, pleadingLinks.links) : [];
        const rejected = rewriteRejection(modelOutput, text);
        const accepted =
          !rejected &&
          !lost &&
          after.length <= gaps.length &&
          schemaAfter.length <= schema.length &&
          chargesAfter.length <= charges.length &&
          unsettledAfter.length <= unsettled.length &&
          (JSON.stringify(after) !== JSON.stringify(gaps) || schemaAfter.length < schema.length || chargesAfter.length < charges.length || unsettledAfter.length < unsettled.length || count(unusedAfter) < count(unused) || extraBlocks.length > 0);
        if (admission) {
          audit.record("gate", "ADMISSION_CHECK", accepted ? "OK" : "DEGRADED", {
            admissions: admission.conceded.length,
            provisions: admission.provisions,
            ethics: admission.ethics,
            remaining: accepted ? admissions(text).length : admission.conceded.length
          });
        }
        audit.record("gate", "ANSWER_STRENGTH", accepted ? "OK" : "DEGRADED", { ...(rejected ? { rejected } : {}), gaps: [...gaps.map((gap) => gap.kind), ...schema.map((gap) => gap.element), ...charges.map(() => "CHARGE_UNADDRESSED"), ...unsettled.map(() => "FACT_UNSETTLED"), ...unused.map(() => "CLAIM_FACTS_UNUSED")], corrected: accepted });
        if (accepted && formCheckSection && pleadingChecks) {
          // The letter changed: its form and quotes are checked again, on the corrected text (the section named the
          // text before the round, and a letter written anew lost it).
          const changed = pleadingStepText(text.replace(formCheckSection, ""), protectedProcessContext?.draft?.text ?? null);
          const section = changed.kind === "FULL" ? await pleadingChecks.reportSection(changed.text, [...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts]).catch(() => "") : "";
          if (section) text = withSectionBeforeDisclaimer(text.replace(formCheckSection, "").replace(/\n{3,}/gu, "\n\n"), section);
          else if (!text.includes(formCheckSection)) text = withSectionBeforeDisclaimer(text, formCheckSection);
        }
        if (accepted) {
          corrections.push(
            answerCorrection(
              "STRENGTH",
              [
                ...gaps.map((gap) => gap.label),
                ...schema.map((gap) => `schemat argumentu: ${gap.element}`),
                ...charges.map((charge) => `zarzut strony bez odpowiedzi: ${charge.slice(0, 80)}`),
                ...unsettled.map(settleLabel),
                ...unused.map((item) => `fakty wspierające żądanie „${item.claim.slice(0, 80)}”: ${item.facts.length}`),
                ...(admission?.conceded.map((item) => `przyznanie sprawdzone na brzmieniu przepisów: ${item.slice(0, 80)}`) ?? []),
                ...(deadline?.changed.map((item) => `termin według brzmienia ${item.claim} na ${item.asOf}`) ?? [])
              ],
              modelOutput,
              text
            )
          );
          modelOutput = text;
        }
      }
      if (pleadingAsked) {
        pleadingPreW2 = {
          schemaLeft: argumentSchemaGaps(modelOutput, schemaOptions).map((gap) => gap.element),
          gapsLeft: [
            ...strengthGaps(modelOutput, strengthPassages, [...new Set(strengthRulings)], required).map((gap) => gap.label),
            ...unaddressedCharges(modelOutput, pleadingCharges).map((charge) => `zarzut strony bez odpowiedzi „${charge.slice(0, 60)}”`),
            ...unsettledFacts(modelOutput, pleadingSettle).map(settleLabel)
          ],
          requiredMissing: required.filter((passage) => !passageUsed(modelOutput, passage)).length
        };
      }
      // What still stays unused is shown under the pleading, quoted from the files.
      // A file made of the stored letter is the letter alone: the note became the last item of its attachments
      // (live pleading 2026-12-22).
      const note = request.presetAnswer === undefined ? requiredPassagesNote(modelOutput, required) : null;
      if (note) {
        modelOutput = `${modelOutput.trimEnd()}\n${note}`;
        audit.record("gate", "REQUIRED_PASSAGES_NOTE", "DEGRADED", { missing: required.filter((passage) => !passageUsed(modelOutput, passage)).length });
      }
    }

    // The model's own ⚠️ at a statute does not stop the application from
    // verifying it: status comes from the registry only.
    // Asked for a widget, a model without show_widget (local) or one that did not call it
    // (ChatGPT, 2026-10-22) writes the widget's code in the answer: shown as a widget, out of
    // the text the gates mark (before, the markers landed inside the HTML).
    let answerWidgets: WidgetSpec[] = [];
    if (!widgetTools?.widgets().length && /widget|wizualizacj/iu.test(latestUserTurn(parseSkillSelectionEnvelope(request.query).query))) {
      const extracted = widgetsFromAnswer(modelOutput);
      if (extracted.widgets.length) {
        modelOutput = extracted.text;
        answerWidgets = extracted.widgets;
        step("MODEL", `widget z kodu w odpowiedzi modelu (${extracted.widgets.length})`);
      }
    }
    modelOutput = withOneClosingDisclaimer(modelOutput);
    // KROK 7: the model's closing disclaimer is the fixed text of shared/DISCLAIMER.md.
    // It is cut off before the gates and put back after them (the canonical text, or
    // the model's own when the application adds none).
    const modelDisclaimer =
      legalTurn && !request.documentAstOutput
        ? splitTrailingDisclaimer(modelOutput)
        : { body: modelOutput, disclaimer: null };
    if (modelDisclaimer.disclaimer) modelOutput = modelDisclaimer.body;
    // What the corrected document left out of the one it changes is named under it; no round of the model.
    if (ownEdit && !request.contractWorkflowContext) {
      const targets = [
        ...recognisedDocuments.filter((document) => sentDocuments.includes(document) && skillOfKind(document) !== null).map((document) => attachments.find((attachment) => attachment.documentId === document.documentId)!.chunks.map((chunk) => chunk.text).join("\n")),
        ...(chatDocument ? [chatDocument] : []),
        ...(request.editedDocuments?.length === 1 ? [protectedQuery.split("PISMO DO ZMIANY (plik przygotowany wcześniej w tej sprawie):").at(-1)!] : [])
      ];
      const corrected = answerLetterText(modelOutput) ?? contractText(modelOutput);
      const omitted = targets.length === 1 && corrected ? omittedAnchors(targets[0]!, corrected) : [];
      if (omitted.length) {
        modelOutput = `${modelOutput.trimEnd()}\n\n${omittedAnchorsNotice(omitted)}`;
        audit.record("gate", "EDIT_KEEPS_DOCUMENT", "DEGRADED", { omitted: omitted.length });
      } else if (corrected && targets.length === 1) audit.record("gate", "EDIT_KEEPS_DOCUMENT", "OK", {});
    }
    if (legalTurn && !request.documentAstOutput) {
      const letter = answerLetterText(modelOutput);
      const notice = letter ? letterPeselNotice(letter, modelOutput, chatPrivacyVault) : "";
      if (notice) {
        modelOutput = `${modelOutput.trimEnd()}\n\n${notice}`;
        audit.record("gate", "LETTER_PESEL_CHECK", "DEGRADED", {});
      }
    }
    // A document AST goes through the gates as lines, one per text node, and back to JSON at
    // the end (ast-text-lines.ts): the act, the quote and the markers of a provision are its own.
    const astLines = request.documentAstOutput ? astTextLines(modelOutput) : null;
    if (astLines) modelOutput = astLines.text;
    let releasedDraft = releaseModelUnverifiedMarkers(modelOutput);
    let automaticVerificationPlan = planAutomaticLegalVerification("", ledger, requestedHistoricalAsOf);
    let automaticVerificationExecuted = 0;
    const verifyDraft = async () => {
      releasedDraft = releaseModelUnverifiedMarkers(modelOutput);
      automaticVerificationPlan =
        planAutomaticLegalVerification(
          // A document AST is one line of JSON: the act of a provision is read from its line, so
          // every block is a line of its own (live case: 9 of 14 provisions of the file were left
          // unverified, "art. 95n pkt 1" taken as KPK from the whole document).
          request.documentAstOutput && !astLines ? astBlockLines(releasedDraft.text) : releasedDraft.text,
          ledger,
          requestedHistoricalAsOf
        );
      if (coreLawIndex) {
        for (const call of automaticVerificationPlan.calls) {
          const { act, claim } = call.input as { act?: string; claim?: string };
          const name = act && claim ? actNameOnly(coreLawIndex, act) : act;
          if (name && name !== act) call.input = { ...call.input, act: name, claim: claim!.replace(act!, name) };
        }
      }
      if (
        automaticVerificationPlan.calls.length > 0 &&
        verificationTools
      ) {
        const results =
          await verificationTools.runTools(
            automaticVerificationPlan.calls
          );
        automaticVerificationExecuted +=
          results.length;
      }
      for (const record of carriedRulings(memory, ledger, releasedDraft.text)) ledger.add(record);
    };
    await verifyDraft();

    // The three checks of the answer against its sources — what a cited ruling or interpretation
    // says (CASE), quotes against the verified wording (QUOTE), what a verified provision says
    // (STATUTE) — judge side by side, then ONE correcting round with all their findings and ONE
    // re-check side by side (live test 2026-11-15: three rounds one after another took 13 of 23
    // minutes of a turn on a Claude account). The correction stays when it leaves fewer findings.
    const statuteWarnings = new Map<string, string>();
    // The next turn sends this answer back anonymized. Its names are looked for now, while the model
    // checks the answer: the recognizer keeps the paragraphs it has read, and the next step starts at
    // once (live 2026-12-24: about 40 s of name recognition before every step of a claim).
    if (legalTurn && !request.clearText && this.chatNamedEntityRecognizer && !request.model.startsWith("local/")) {
      void privacyRecognizerFor(this.chatNamedEntityRecognizer, false)
        .recognize(restoreWithReport(modelOutput, chatPrivacyVault).text)
        .catch(() => undefined);
    }
    const checksOn = legalTurn && !pausesForUser(modelOutput, answerLetterMarkup(modelOutput) !== null);
    const caseCheckOn = checksOn && caseSourceTexts.length > 0;
    const quoteCheckOn = checksOn && /[„“]/u.test(modelOutput);
    // Identity of what is cited, without a model (citation-identity.ts): the ruling's day, claims
    // about case law with no ruling, an act named by a title ELI does not have.
    for (const source of [...officialCaseLawTexts, ...leadCaseLawTexts]) for (const { signature, ...decision } of decisionDatesInSource(source)) ledger.addCaseDate(signature, decision);
    const readRulings = [...(memory?.sources ?? []).filter((source) => source.status === "VERIFIED").map((source) => source.claim), ...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts.filter((text) => !failedSourceResult(text))];
    const reviewIdentity = async (answer: string) => {
      if (!checksOn || (request.documentAstOutput && !astLines)) return { dates: [], unsourced: [], deadlines: [], rulings: [] as string[], letterClaims: 0, acts: { missing: [], checked: 0, unchecked: 0 } };
      // A letter only: a ruling no database, no text read and no file of the case confirms leaves it.
      const letter = astLines ? null : writtenLetterText(answer);
      if (letter) await registerCaseFileSignatures(letter, ledger, request.caseFiles ?? request.caseSignatureSearch);
      const rulings = letter ? unconfirmedRulings(letter, ledger, [threadUserText(request.query), ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n")), ...readRulings]) : [];
      const dates = wrongCaseDates(answer, ledger);
      const readTexts = [request.query, ...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts, ...citationSources.flatMap((source) => source.chunks.map((chunk) => chunk.text))];
      const unsourced = unsourcedCaseClaims(withoutReplacedWording(answer), readTexts);
      const letterClaims = letter && unsourced.length ? unsourcedCaseClaims(letter, readTexts).length : 0;
      return { dates, unsourced, letterClaims, rulings, deadlines: miscountedDeadlines(answer, request.query), acts: await missingActs(answer) };
    };
    const firstIdentity = await reviewIdentity(modelOutput);
    const identityOn = firstIdentity.dates.length + firstIdentity.unsourced.length + firstIdentity.rulings.length + firstIdentity.deadlines.length + firstIdentity.acts.missing.length > 0;
    const statuteCheckOn = checksOn && !request.documentAstOutput && !astLines && Boolean(verificationTools);
    if (caseCheckOn || quoteCheckOn || statuteCheckOn || identityOn) {
      const topic = judgedQuestion(modelQuery);
      const judge = judgeReplies(async (systemPrompt, content) =>
        (
          await this.providers.stream(request.provider, {
            model: request.model,
            systemPrompt,
            messages: [{ role: "user", content }],
            accountContinuity: "none",
            reasoning: "none"
          })
        ).fullText
      );
      const judgeCase = async (answer: string) => {
        const provisions = new Map(new FinalizationGate().evaluate(answer, ledger).findings.filter((finding) => finding.reference.kind === "statute").map((finding) => [`${finding.reference.line}|${finding.reference.claim}`, finding.record?.claim ?? null] as const));
        const documents = citedDocuments(answer, caseSourceTexts, (line, claim) => provisions.get(`${line}|${claim}`));
        // A local model judges too (2026-11-09: without it Bielik's claims passed on the lexical check only).
        if (!documents.length) return null;
        try {
          const check = parseSemanticVerdicts(await judge(JUDGE_SYSTEM, semanticJudgePrompt(topic, documents, { roles: true })), documents);
          // A local model's window does not take a whole ruling.
          const again = request.model.startsWith("local/") ? [] : secondReading(check, documents);
          if (!again.length) return check;
          const whole = await Promise.all(again.map(async (document) => {
            try {
              return parseSemanticVerdicts(await judge(JUDGE_SYSTEM, semanticJudgePrompt(topic, [document], { roles: true, budget: FULL_READING_CHARS })), [document]).verdicts;
            } catch {
              return [];
            }
          }));
          const reread = whole.flat();
          const settled = new Set(reread.map((verdict) => verdict.signature));
          return { verdicts: [...check.verdicts.filter((verdict) => !settled.has(verdict.signature)), ...reread], rejected: check.rejected.filter((signature) => !settled.has(signature)) };
        } catch {
          return null;
        }
      };
      // The semantic verdict decides where there is one; the lexical check covers the documents
      // without a valid verdict (local model, judge failure, a quote not in the document).
      const reviewCase = async (answer: string) => {
        const check = caseCheckOn ? await judgeCase(answer) : null;
        const judged = new Set((check?.verdicts ?? []).map((item) => item.signature.replace(/\s+/g, " ")));
        return {
          check,
          semantic: check ? semanticProblems(check) : [],
          lexical: caseCheckOn ? caseContentFindings(answer, caseSourceTexts, topic, [request.query, ...documentTexts]).filter((item) => !judged.has(item.signature)) : [],
          courts: caseCheckOn ? courtAttributionFindings(answer) : []
        };
      };
      const statutesRead = [
        ...ledger.all().filter((record) => (record.kind === "statute" || record.kind === "journal") && record.evidence).map((record) => ({ claim: record.claim, evidence: record.evidence! })),
        ...(this.legalFederationTools?.nationalReadings?.() ?? []),
        ...(countryTools?.readings() ?? [])
      ];
      // The case law read in this turn is a source of quotes too (a ruling's text in context).
      const caseLawRead = [...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts];
      const otherTexts = [request.query, ...ledger.all().map((record) => record.evidence ?? "").filter(Boolean), ...caseLawRead];
      const documentTexts = citationSources.flatMap((source) => source.chunks.map((chunk) => chunk.text));
      const checkQuotes = (answer: string) =>
        quoteCheckOn
          ? [
              ...statuteQuoteFindings(answer, statutesRead, [...documentTexts, ...caseLawRead]),
              ...(citationSources.length ? documentQuoteFindings(processDocumentCitationMarkers(answer, citationSources, { otherTexts, draftText: protectedProcessContext?.draft?.text }).text) : [])
            ]
          : [];
      const alreadyJudged = claimsWithWording(caseSourceTexts);
      // A local model takes its provisions in one call (one request at a time anyway); a cloud
      // model's batches run side by side.
      const statuteBatch = request.model.startsWith("local/") ? STATUTE_JUDGE_BATCH_LOCAL : STATUTE_JUDGE_BATCH;
      const statuteVerdicts = new Map<string, SemanticVerdict>();
      const judgeStatutes = async (answer: string) => {
        if (!statuteCheckOn) return { items: [] as ReturnType<typeof statuteItems>, problems: [] as SemanticVerdict[] };
        const items = statuteItems(answer, ledger.all(), alreadyJudged);
        // The re-check after a correction judges the whole text: a provision whose passage, wording, question and
        // conclusion are the same as before keeps its verdict, also when its batch is now a different one.
        const pairKey = (document: (typeof items)[number]["document"]) => [document.signature, document.claim, document.text, topic, answer.trim().slice(0, 400)].join("\u0000");
        const fresh = items.filter((item) => !statuteVerdicts.has(pairKey(item.document)));
        const batches: Array<typeof items> = [];
        for (let start = 0; start < fresh.length; start += statuteBatch) batches.push(fresh.slice(start, start + statuteBatch));
        await Promise.all(
          batches.map(async (group) => {
            const batch = group.map((item) => item.document);
            try {
              const check = parseStatuteVerdicts(await judge(STATUTE_JUDGE_SYSTEM, statuteJudgePrompt(batch, topic, answer)), batch, topic, answer);
              for (const document of batch) {
                const verdict = check.verdicts.find((item) => item.signature === document.signature);
                if (verdict) statuteVerdicts.set(pairKey(document), verdict);
              }
            } catch {
              // no verdict: the provision keeps its ✅ for existence and wording
            }
          })
        );
        const judged = items.flatMap((item) => statuteVerdicts.get(pairKey(item.document)) ?? []);
        return { items, problems: statuteProblems({ verdicts: judged, rejected: [] }) };
      };
      // All three on one text, side by side; the statutes after the draft's automatic verification.
      const detect = async () => {
        const [caseReview, statutes, identity] = await Promise.all([reviewCase(modelOutput), judgeStatutes(releasedDraft.text), reviewIdentity(modelOutput)]);
        const quotes = checkQuotes(modelOutput);
        const size = caseReview.semantic.length + caseReview.lexical.flatMap((item) => item.missing).length + caseReview.courts.length + quotes.length + statutes.problems.length + identity.dates.length + identity.unsourced.length + identity.rulings.length + identity.deadlines.length + identity.acts.missing.length;
        return { caseReview, quotes, statutes, identity, size };
      };
      const first = await detect();
      let final = first;
      // A rewrite of the whole answer takes minutes on an account model: only for real errors (a
      // provision saying something else, a quote not in the source, a ruling off the question, a
      // wrong court). "Partly carried" alone stays a mark next to the provision (live test
      // 2026-11-15: such verdicts were mostly a fair paraphrase across two provisions).
      // A letter to a court with authority from memory (a signature nothing confirms, a ruling without one,
      // "settled case law"): the sentence goes, a warning next to the letter left it in the file (2026-12-25).
      const unsourcedAuthority = first.identity.rulings.length + first.identity.letterClaims > 0;
      const needsRewrite =
        unsourcedAuthority ||
        first.quotes.length > 0 ||
        first.identity.dates.length > 0 ||
        first.identity.acts.missing.length > 0 ||
        first.identity.deadlines.length > 0 ||
        first.identity.unsourced.some((item) => item.kind === "QUOTE_WITHOUT_SOURCE") ||
        first.caseReview.lexical.length > 0 ||
        first.caseReview.courts.length > 0 ||
        first.caseReview.semantic.some((item) => item.claim === "UNSUPPORTED" || item.topic === "NO_MATCH") ||
        first.statutes.problems.some((item) => item.claim === "UNSUPPORTED" || item.reverses);
      // A document AST is checked as its text lines; the model's rewrite would not be in that form.
      // Only an attribution error: the judge's reason names a party, an appellant, a lower court or a
      // dissent as the author of what the answer gives as the court's view (AUTHORITY_RULE), or the
      // court itself is wrong. A thesis read otherwise stays a mark on this path.
      const ATTRIBUTION = /(?<![\p{L}])(?:stron\p{L}*|powod\p{L}*|powód|pozwan\p{L}*|skarżąc\p{L}*|skarżący|apelując\p{L}*|wnioskodawc\p{L}*|uczestnik\p{L}*|zarzut\p{L}*|argument\p{L}*|sąd\p{L}*\s+(?:niższej|pierwszej)\s+instancji|zdani\p{L}*\s+odrębn\p{L}*|relacjon\p{L}*|streszcz\p{L}*)/iu;
      const caseLawAttribution =
        roundSkill === "orzeczenia-sadowe-v2" &&
        (first.caseReview.courts.length > 0 || first.caseReview.semantic.some((item) => item.claim === "UNSUPPORTED" && ATTRIBUTION.test(item.reason)));
      if (caseLawAttribution) audit.record("gate", "CASE_LAW_ATTRIBUTION_ROUND", "OK", { detail: `courts=${first.caseReview.courts.length};semantic=${first.caseReview.semantic.length}` });
      // The answer itself is wrong, not its grounding: a deadline on the wrong day, a "no" where the
      // exception read makes it "yes". One round on the simple path too (live tests 2026-12-23).
      const wrongConclusion = first.identity.deadlines.length > 0 || first.statutes.problems.some((item) => item.reverses);
      if (first.size && needsRewrite && !astLines && !roundsExhausted("kontrola ze źródłami", caseLawAttribution || wrongConclusion || unsourcedAuthority)) {
        step(
          "MODEL",
          `kontrola odpowiedzi ze źródłami: ${[
            first.caseReview.semantic.length + first.caseReview.lexical.length + first.caseReview.courts.length ? `orzeczenia ${first.caseReview.semantic.length + first.caseReview.lexical.length + first.caseReview.courts.length}` : "",
            first.quotes.length ? `cytaty ${first.quotes.length}` : "",
            first.identity.dates.length ? `daty orzeczeń ${first.identity.dates.length}` : "",
            first.identity.unsourced.length + first.identity.rulings.length ? `powołania bez źródła ${first.identity.unsourced.length + first.identity.rulings.length}` : "",
            first.identity.deadlines.length ? `terminy ${first.identity.deadlines.length}` : "",
            first.identity.acts.missing.length ? `nieistniejące akty ${first.identity.acts.missing.length}` : "",
            first.statutes.problems.length ? `przepisy ${first.statutes.problems.length}` : ""
          ]
            .filter(Boolean)
            .join(", ")}`
        );
        const instruction = [
          ...(first.caseReview.semantic.length ? [semanticCorrectionPrompt(first.caseReview.semantic)] : []),
          ...(first.caseReview.lexical.length ? [caseContentCorrectionPrompt(first.caseReview.lexical)] : []),
          ...(first.caseReview.courts.length ? [courtCorrectionPrompt(first.caseReview.courts)] : []),
          ...(first.quotes.length ? [quoteCorrectionPrompt(first.quotes)] : []),
          ...(first.identity.dates.length ? [caseDateCorrectionPrompt(first.identity.dates)] : []),
          ...(first.identity.unsourced.length ? [unsourcedCorrectionPrompt(first.identity.unsourced)] : []),
          ...(first.identity.rulings.length ? [unconfirmedRulingsPrompt(first.identity.rulings)] : []),
          ...(first.identity.deadlines.length ? [deadlineCorrectionPrompt(first.identity.deadlines)] : []),
          ...(first.identity.acts.missing.length ? [missingActCorrectionPrompt(first.identity.acts.missing)] : []),
          ...(first.statutes.problems.length ? [statuteCorrectionPrompt(first.statutes.problems)] : [])
        ].join("\n\n");
        const correctionPrompt = [
          ...(placeholderKey ? [placeholderKey] : []),
          identityPrompt,
          ...(request.modeDecision ? [queryModePrompt(request.modeDecision)] : []),
          ...answerScopePrompt(scope, effectiveProfile, Boolean(request.processWorkflowContext || request.orderedCaseWorkflowContext)),
          ...pathSections
        ].join("\n\n");
        let corrected = "";
        let pointEdits = 0;
        try {
          // Point edits, not a rewrite of the whole answer (minutes on an account model); a model
          // that still returns the whole answer is taken under the same rejection rules.
          const reply = (
            await this.providers.stream(request.provider, {
              model: request.model,
              // A quote not in the case files needs the files; the other findings hold the wording to correct by.
              ...(accountCache && !first.quotes.some((item) => item.kind !== "STATUTE") ? editingRound(modelOutput, instruction) : correctingRound(modelOutput, instruction, correctionPrompt, POINT_EDITS_FORM)),
              accountContinuity: "none",
              reasoning: "none"
            })
          ).fullText.trim();
          const edited = applyPointEdits(modelOutput, reply);
          pointEdits = edited.applied;
          corrected = edited.applied ? edited.text : /^\s*\{/u.test(reply) ? "" : reply;
        } catch {
          corrected = "";
        }
        const rejected = corrected ? rewriteRejection(modelOutput, corrected) : "brak poprawek do naniesienia";
        if (pointEdits) audit.record("gate", "SOURCE_CHECK_POINT_EDITS", "OK", { applied: pointEdits });
        if (rejected) audit.record("gate", "SOURCE_CHECK_REWRITE", "DEGRADED", { rejected });
        if (!rejected) {
          const before = modelOutput;
          modelOutput = splitTrailingDisclaimer(withOneClosingDisclaimer(corrected)).body;
          await verifyDraft();
          // Only quotes were wrong and fixed by point edits: checked again locally, the provisions and
          // rulings judged on the first text stand (re-judging all of them took most of 353 s, live run).
          const quotesOnly = pointEdits > 0 && first.size === first.quotes.length;
          const second = quotesOnly ? { ...first, quotes: checkQuotes(modelOutput), size: checkQuotes(modelOutput).length } : await detect();
          if (second.size < first.size) {
            if (first.caseReview.semantic.length + first.caseReview.lexical.length + first.caseReview.courts.length) {
              corrections.push(
                answerCorrection(
                  "CASE_GROUNDING",
                  [
                    ...first.caseReview.semantic.map((item) => `${item.signature}: ${item.topic}/${item.claim}`),
                    ...first.caseReview.lexical.map((item) => `${item.signature}: brak w tekście dokumentu: ${item.missing.join(", ")}`),
                    ...first.caseReview.courts.map((item) => `${item.signature}: sąd ${item.named}, w źródle ${item.actual}`)
                  ],
                  before,
                  modelOutput
                )
              );
            }
            const authority = [...first.identity.rulings.filter((item) => !second.identity.rulings.includes(item)), ...unsourcedClaimTexts(first.identity.unsourced).filter((item) => !unsourcedClaimTexts(second.identity.unsourced).includes(item))];
            if (authority.length) corrections.push(answerCorrection("CASE_GROUNDING", authority.map((item) => `powołanie bez potwierdzonego źródła: ${item}`), before, modelOutput));
            if (first.quotes.length) corrections.push(answerCorrection("QUOTE_SOURCE", first.quotes.map((item) => `${item.kind === "STATUTE" ? item.claim : "dokument sprawy"}: „${item.quote.slice(0, 120)}”`), before, modelOutput));
            if (first.identity.deadlines.length) corrections.push(answerCorrection("DEADLINE_DATE", first.identity.deadlines.map((item) => `${item.written} → ${item.correct}`), before, modelOutput));
            if (first.statutes.problems.length) corrections.push(answerCorrection("STATUTE_CONTENT", first.statutes.problems.map((item) => `${item.signature}: ${item.claim} — ${item.reason}`), before, modelOutput));
            final = second;
          } else {
            modelOutput = before;
            await verifyDraft();
          }
        }
      }
      if (first.caseReview.check) {
        audit.record("gate", "CASE_SEMANTIC_CHECK", final.caseReview.semantic.length ? "DEGRADED" : "OK", {
          verdicts: first.caseReview.check.verdicts.map((item) => `${item.signature}: ${item.topic}/${item.claim}`),
          ...(first.caseReview.check.rejected.length ? { rejectedQuotes: first.caseReview.check.rejected } : {}),
          corrected: first.caseReview.semantic.map((item) => item.signature),
          remaining: final.caseReview.semantic.map((item) => `${item.signature}: ${item.topic}/${item.claim}`)
        });
      }
      if (first.caseReview.lexical.length) {
        audit.record("gate", "CASE_CONTENT_GROUNDING", final.caseReview.lexical.length ? "DEGRADED" : "OK", {
          findings: first.caseReview.lexical.map((item) => `${item.signature}: ${item.missing.join(", ")}`),
          remaining: final.caseReview.lexical.map((item) => `${item.signature}: ${item.missing.join(", ")}`)
        });
      }
      if (first.caseReview.courts.length) {
        audit.record("gate", "CASE_COURT_ATTRIBUTION", final.caseReview.courts.length ? "DEGRADED" : "OK", {
          findings: first.caseReview.courts.map((item) => `${item.signature}: ${item.named}≠${item.actual}`),
          remaining: final.caseReview.courts.map((item) => `${item.signature}: ${item.named}≠${item.actual}`)
        });
      }
      if (identityOn || final.identity.dates.length + final.identity.unsourced.length + final.identity.rulings.length + final.identity.deadlines.length + final.identity.acts.missing.length) {
        const left = final.identity.dates.length + final.identity.unsourced.length + final.identity.rulings.length + final.identity.deadlines.length + final.identity.acts.missing.length;
        audit.record("gate", "CITATION_IDENTITY", left ? "DEGRADED" : "OK", {
          dates: first.identity.dates.map((item) => `${item.signature}: ${item.date} (${item.problem})`),
          unsourced: first.identity.unsourced.map((item) => `${item.kind}: ${item.text.slice(0, 80)}`),
          rulings: first.identity.rulings,
          deadlines: first.identity.deadlines.map((item) => `${item.written}≠${item.correct}`),
          acts: first.identity.acts.missing.map((item) => item.written.slice(0, 120)),
          actsUnchecked: first.identity.acts.unchecked,
          remaining: left
        });
      }
      if (first.quotes.length) {
        audit.record("gate", "QUOTE_SOURCE_CHECK", final.quotes.length ? "DEGRADED" : "OK", {
          findings: first.quotes.map((item) => `${item.kind}:${item.claim ?? ""}:${item.quote.slice(0, 80)}`),
          remaining: final.quotes.length
        });
      }
      if (statuteCheckOn) {
        for (const problem of final.statutes.problems) {
          const item = final.statutes.items.find((candidate) => candidate.document.signature === problem.signature);
          if (item) statuteWarnings.set(item.record.claim, statuteContentWarning(problem));
        }
        audit.record("gate", "STATUTE_CONTENT_CHECK", final.statutes.problems.length ? "DEGRADED" : "OK", {
          judged: first.statutes.items.length,
          problems: first.statutes.problems.map((item) => `${item.signature}:${item.claim}`),
          corrected: final !== first,
          remaining: final.statutes.problems.map((item) => `${item.signature}:${item.claim}`)
        });
      }
      // What a ruling still does not carry: shown next to the answer.
      const lexical = final.caseReview.lexical;
      const semantic: SemanticVerdict[] = final.caseReview.semantic;
      const warnings = [
        ...(lexical.length ? [caseContentWarning(lexical)] : []),
        ...(semantic.length ? [semanticWarning(semantic.filter((item) => !lexical.some((finding) => finding.signature === item.signature)))] : []),
        ...(final.caseReview.courts.length ? [courtWarning(final.caseReview.courts)] : []),
        ...(final.identity.dates.length ? [caseDateWarning(final.identity.dates)] : []),
        ...(final.identity.unsourced.length ? [unsourcedWarning(final.identity.unsourced)] : []),
        ...(final.identity.deadlines.length ? [deadlineWarning(final.identity.deadlines)] : []),
        ...(final.identity.acts.missing.length ? [missingActWarning(final.identity.acts.missing)] : [])
      ].filter(Boolean);
      if (warnings.length) {
        if (final.identity.deadlines.length && !astLines) modelOutput = markWrongDeadlines(modelOutput, request.query);
        modelOutput = `${modelOutput.trimEnd()}\n\n${warnings.join("\n")}`;
        releasedDraft = releaseModelUnverifiedMarkers(modelOutput);
      }
    }

    // Figures of the letter no document, message, provision or tool of this turn carries: a field, also
    // in place of what was counted from them (unsourced-figures.ts). A contract's own terms stay.
    const readNow = caseSourceTexts.filter((text) => !failedSourceResult(text));
    // An exchange rate read in this turn is sourced in every answer, a contract's analysis included.
    for (const key of sourcedRates(modelOutput, [threadUserText(request.query), earlierSourcedLines(request.query), readFiguresText(figuresCase()), ...readNow, ...readCaseTexts])) ledger.addFactAmount(key);
    for (const key of earlierCountedKeys(earlierSourcedLines(request.query), isStatutoryRate)) ledger.addFactAmount(key);
    if (checksOn && !astLines && !request.documentAstOutput && leadingSkill !== "analizator-umow-v1") {
      const verified = ledger.all().filter((record) => record.status === "VERIFIED" && record.evidence);
      const read = readNow;
      const earlier = earlierSourcedLines(request.query);
      const storedDraft = protectedProcessContext?.draft;
      const userText = threadUserText(request.query);
      const fielded = fieldUnsourcedFigures(modelOutput, {
        factKeys: ledger.factAmountKeys(),
        // A draft the user corrected by hand: its figures are the user's.
        factTexts: [userText, ...(storedDraft?.source === "USER" ? [storedDraft.text] : []), ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n")), ...readCaseTexts],
        readTexts: [earlier, readFiguresText(figuresCase()), ...verified.map((record) => record.evidence!), ...read],
        provisionsRead: (sentence) => statuteClaimsInLine(sentence).every((claim) => ledger.latest(claim)?.status === "VERIFIED")
      }, storedDraft?.text ?? null);
      for (const key of earlierNoticeRates(earlier)) ledger.addFactAmount(key);
      // Counted from sourced figures ("4 000 × 15,75% × 27/365 = 46,60 zł"): the case's own sum, no mark.
      for (const key of fielded.derived) ledger.addFactAmount(key);
      if (fielded.figures.length) {
        modelOutput = `${fielded.text.trimEnd()}\n\n${unsourcedFiguresWarning(fielded.figures)}`;
        releasedDraft = releaseModelUnverifiedMarkers(modelOutput);
        audit.record("gate", "UNSOURCED_FIGURES", "DEGRADED", { fields: fielded.figures.slice(0, 20) });
        step("MODEL", `liczby bez źródła w piśmie (${fielded.figures.length}): pola do uzupełnienia, bez modelu`);
      }
    }

    // A list of claims that leaves out a source document with its own sum or quantity: named, without a model round.
    if (checksOn && !astLines && !request.documentAstOutput) {
      const unused = unusedSourceDocuments(modelOutput, recognisedDocuments.map((document) => ({ label: document.label, figures: document.figures ?? [] })));
      if (unused.length) {
        modelOutput = `${modelOutput.trimEnd()}\n\n${unusedSourcesWarning(unused)}`;
        releasedDraft = releaseModelUnverifiedMarkers(modelOutput);
        audit.record("gate", "UNUSED_SOURCE_DOCUMENTS", "DEGRADED", { documents: unused.map((document) => document.label).slice(0, 10) });
      }
    }

    // Signatures an official database returned in this turn (sn.pl, CBOSA, the courts' portal,
    // TK, KIO, CURIA, ETPCz): real, though not verified in full; from nowhere stays blocking.
    for (const { signature } of signaturesIn(officialCaseLawTexts.join("\n"))) ledger.addRetrievedCase(signature);
    // Any court's "sygn. …" on such a page (a disciplinary court's own numbering the repertory
    // list does not know): the same anchor, never guessed from a format.
    for (const reference of detectLegalReferences(officialCaseLawTexts.join("\n"))) if (reference.kind === "case") ledger.addRetrievedCase(reference.claim);
    // Found only in SAOS, a web search or a legal portal (LEX, Legalis, a law firm, a blog): a
    // lead, shown ⚠️ until verified in the court's own database.
    for (const { signature } of signaturesIn(leadCaseLawTexts.join("\n"))) ledger.addLeadCase(signature);
    // Model-written ✅ markers are claims, not verification: only the ledger
    // marker is shown, so a rewritten link or date cannot block the answer.
    const ledgerBackedOutput =
      stripUnbackedVerificationMarkers(
        // The KROK 3A trace is the application's (mandatoryPath.routingTrace), not the answer's.
        withoutModelRoutingTrace(releasedDraft.text),
        ledger
      );
    const automaticVerification =
      applyAutomaticVerificationMarkers(
        ledgerBackedOutput.text,
        ledger,
        requestedHistoricalAsOf,
        statuteWarnings
      );

    audit.record(
      "gate",
      "G39I_AUTO_POST_DRAFT_VERIFICATION",
      automaticVerificationPlan.calls.length > 0 &&
      !verificationTools
        ? "BLOCKED"
        : "OK",
      {
        planned:
          automaticVerificationPlan.calls.length,
        executed:
          automaticVerificationExecuted,
        insertedMarkers:
          automaticVerification.inserted,
        removedUnbackedMarkers:
          ledgerBackedOutput.removed,
        releasedModelUnverifiedMarkers:
          releasedDraft.released,
        skipped:
          automaticVerificationPlan.skipped
      }
    );

    if (verificationTools) {
      for (const toolEvent of verificationTools.auditEvents()) {
        audit.record(
          "tool_decision",
          toolEvent.tool,
          toolEvent.decision === "ALLOW" ? "OK" : "BLOCKED",
          {
            decision: toolEvent.decision,
            capability: toolEvent.capability ?? null,
            reason: toolEvent.reason ?? null
          }
        );
      }
    }

    // "art. 36a" with no act: written with the one act this turn verified that article (and its
    // unit) in, before any gate reads it; an article verified in several acts, or none, stays
    // as written. No model call (W3 and test 500: bare articles were half of the conflicts).
    const actCompletion = completeBareArticleActs(automaticVerification.text, ledger);
    if (actCompletion.completed.length > 0) {
      audit.record("gate", "BARE_ARTICLE_ACT_COMPLETION", "OK", {
        completed: actCompletion.completed.map((item) => `${item.claim} -> ${item.act}`)
      });
    }
    // The Dz.U. address of the text each act was read from, once per act, from the ledger.
    // Not in the attack step of a pleading: W2 isolation keeps provisions without Dz.U. until W3,
    // and an address the application added closed the step to every answer (D16, X P 19/26 test).
    const verMarked = collapseRepeatedVerMarkers(refreshVerMarkerDates(actCompletion.text, ledger));
    const journalAddresses = request.processWorkflowContext?.checkpoint === "CP-ATAK"
      ? { text: verMarked, added: [] as string[] }
      : addVerifiedJournalAddresses(verMarked, ledger);
    if (journalAddresses.added.length > 0) {
      audit.record("gate", "VERIFIED_JOURNAL_ADDRESSES", "OK", { added: journalAddresses.added });
    }
    const citedAnswer =
      processDocumentCitationMarkers(
        journalAddresses.text,
        citationSources,
        {
          otherTexts: [
            request.query,
            ...officialCaseLawTexts,
            ...leadCaseLawTexts,
            // "Tekst dokumentu: „W transakcjach handlowych…”" quoted art. 7 of the act read in this
            // turn (C12-011): the wording of a provision is checked by its own gates.
            ...ledger.all().map((record) => record.evidence ?? "").filter(Boolean)
          ],
          draftText: protectedProcessContext?.draft?.text
        }
      );
    const { autoLinked, mismatched, unsourced } = citedAnswer.quoteFindings;
    if (autoLinked + mismatched + unsourced > 0) {
      audit.record(
        "gate",
        "DOCUMENT_QUOTE_FIDELITY",
        mismatched + unsourced > 0 ? "DEGRADED" : "OK",
        { autoLinked, mismatched, unsourced }
      );
    }
    // HARD GATE: an unverified statute or Dz.U. reference is shown only with
    // its [NIEWERYFIKOWANE] marker, placed at the claim itself.
    for (const reference of detectLegalReferences(leadCaseLawTexts.join("\n"))) if (reference.kind === "case") ledger.addLeadCase(reference.claim);
    // A signature the answer names that the case's own files hold (a judgment or a proceeding of
    // the case's documents, not read again in this turn: a file written from the conversation) is
    // "z materiałów sprawy", not a judgment to verify (a live case blocked II W 101/25 so).
    await registerCaseFileSignatures(citedAnswer.text, ledger, request.caseFiles ?? request.caseSignatureSearch);
    const preFinalization =
      new FinalizationGate().evaluate(
        citedAnswer.text,
        ledger
      );
    const markedAnswer =
      preFinalization.result === "BLOCKED"
        ? {
            ...citedAnswer,
            // Najpierw prawdziwe znaczniki z rejestru dla przepisów powtórzonych bez
            // znacznika (np. tabela porównawcza), potem ⚠️ dla niezweryfikowanych.
            text: addMissingVerificationMarkers(
              markUnverifiedReferences(
                citedAnswer.text,
                preFinalization,
                new Set(ledger.caseReferences()),
                new Set(ledger.retrievedCases()),
                new Set(ledger.leadCases())
              ),
              preFinalization,
              verifiedLedgerMarkers(ledger)
            )
          }
        : citedAnswer;
    // Końcowa kontrola spójności: jeden status źródła dla każdego przepisu w całej
    // odpowiedzi. Sprzeczność z rejestrem VERIFIED jest naprawiana według rejestru;
    // sprzeczność, której rejestr nie rozstrzyga, blokuje prezentację.
    const statusReconciliation =
      reconcileStatusMarkers(
        markedAnswer.text,
        ledger
      );
    // A conflict the registry does not settle: the provision is shown ⚠️ everywhere (a
    // draft with it marked), never ✅ in one place and ⚠️ in another, and never a blocked turn.
    const unifiedStatus = unifyConflictingProvisions(statusReconciliation.text, ledger);
    const reconciledAnswer =
      statusReconciliation.repaired > 0 || unifiedStatus.unified.length > 0
        ? {
            ...markedAnswer,
            text: unifiedStatus.text
          }
        : markedAnswer;
    // Uzgodnienie statusów mogło zdjąć lub przesunąć znaczniki: jeszcze dwie rundy całego
    // przebiegu (oznaczenie, uzgodnienie, ujednolicenie), zamiast blokować całą odpowiedź
    // z powodu jednego powołania. Samo oznaczenie bez uzgodnienia zostawiało w wierszu ✅ obok
    // ⚠️ i bramka spójności blokowała turę (zrzuty testu 500: 8 takich tur).
    // A real signature with another ruling's date: ⚠️ at it instead of ✅ or 🟨.
    let remarkedText = markCaseDates(officialAnchorsOfOwnMarks(reconciledAnswer.text, officiallyReadRulings(officialCaseLawTexts)), ledger);
    for (let round = 0; round < 2; round += 1) {
      const check = new FinalizationGate().evaluate(remarkedText, ledger);
      if (check.result !== "BLOCKED") break;
      const marked = addMissingVerificationMarkers(
        markUnverifiedReferences(remarkedText, check, new Set(ledger.caseReferences()), new Set(ledger.retrievedCases())),
        check,
        verifiedLedgerMarkers(ledger)
      );
      const reconciled = reconcileStatusMarkers(marked, ledger);
      const unified = unifyConflictingProvisions(reconciled.text, ledger);
      const next = reconciled.repaired > 0 || unified.unified.length > 0 ? unified.text : marked;
      if (next === remarkedText) break;
      remarkedText = next;
    }
    // Last resort: what the gate still objects to is shown ⚠️ and named over the answer, the
    // answer is not blocked (user 2026-11-15). A false ✅ never stays.
    const softenedClaims: string[] = [];
    for (let round = 0; round < 2; round += 1) {
      const check = new FinalizationGate().evaluate(remarkedText, ledger);
      if (check.result !== "BLOCKED") break;
      const softened = softenRemainingBlockers(remarkedText, check, (line) => verbatimRulingLine(line, [...officialCaseLawTexts, ...leadCaseLawTexts, ...caseSourceTexts]));
      softenedClaims.push(...softened.marked.filter((claim) => !softenedClaims.includes(claim)));
      if (softened.text === remarkedText) break;
      remarkedText = softened.text;
    }
    if (softenedClaims.length) audit.record("gate", "HARD_GATE_SOFTENED", "DEGRADED", { claims: softenedClaims.slice(0, 20) });
    remarkedText = tidyMarkerLayout(dropSameWordingPastMarkers(qualifyCompleteVerificationClaims(remarkedText), ledger));
    const processedDocumentCitations =
      remarkedText === reconciledAnswer.text ? reconciledAnswer : { ...reconciledAnswer, text: remarkedText };
    const statusConsistency =
      evaluateStatusConsistency(
        processedDocumentCitations.text,
        ledger
      );
    const statusConsistencyBlocked =
      statusConsistency.result ===
        "BLOCKED";
    // Diagnostyka prób (LEX_DEBUG_FINALIZATION_DIR): etapy tekstu i rejestr weryfikacji tury.
    if (process.env.LEX_DEBUG_FINALIZATION_DIR?.trim()) {
      try {
        const dir = process.env.LEX_DEBUG_FINALIZATION_DIR.trim();
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `${Date.now()}-${randomUUID()}.json`),
          JSON.stringify({ automatic: automaticVerification.text, cited: citedAnswer.text, pre: preFinalization, marked: markedAnswer.text, final: processedDocumentCitations.text, consistency: statusConsistency, ledger: ledger.all(), context: { caseFileNumbers: ledger.caseFileNumbers(), caseReferences: ledger.caseReferences(), retrievedCases: ledger.retrievedCases(), factAmounts: ledger.factAmountKeys() } }, null, 1)
        );
      } catch {
        // Diagnostyka nie wpływa na turę.
      }
    }
    audit.record(
      "gate",
      statusConsistency.gate,
      statusConsistencyBlocked
        ? "BLOCKED"
        : "OK",
      {
        repairedMarkers:
          statusReconciliation.repaired,
        unifiedUnverified:
          unifiedStatus.unified,
        provisions:
          statusConsistency.provisions.length,
        findings:
          statusConsistency.findings,
        orphanUnverifiedLines:
          statusConsistency.orphanUnverifiedLines
      }
    );
    audit.record(
      "gate",
      "LOCAL_DOCUMENT_DEEP_LINKS",
      "OK",
      {
        accepted: processedDocumentCitations.citations.length,
        rejected: processedDocumentCitations.rejectedMarkers,
        exactHighlights: processedDocumentCitations.citations.filter(
          (item) => item.highlightStart !== undefined && item.highlightEnd !== undefined
        ).length
      }
    );

    const workflowOutput =
      evaluateDeterministicWorkflowOutput(
        execution.workflowPlan,
        processedDocumentCitations.text,
        request.processWorkflowContext ||
        request.courtWorkflowContext ||
        request.orderedCaseWorkflowContext ||
        request.contractWorkflowContext ||
        request.chronologyWorkflowContext ||
        request.processRenderOnly ||
        execution.workflowPlan.executionSkill
          ? {
              checkpointTurn: true,
              ...(amendsThread ? { correction: true } : {}),
              ...(request.processRenderOnly ? { processRenderStage: request.processRenderOnly.stage } : {}),
              ...(request.processWorkflowContext
                ? {
                    processCheckpoint:
                      request
                        .processWorkflowContext
                        .checkpoint,
                    ...(request.processWorkflowContext.answered ? { processAnswered: true } : {})
                  }
                : {}),
              ...(request.courtWorkflowContext
                ? {
                    courtCheckpoint:
                      request
                        .courtWorkflowContext
                        .checkpoint
                  }
                : {}),
              ...(request.chronologyWorkflowContext ? { chronologyCheckpoint: request.chronologyWorkflowContext.checkpoint } : {}),
              ...(request.orderedCaseWorkflowContext
                ? {
                    orderedCheckpoint:
                      request
                        .orderedCaseWorkflowContext
                        .checkpoint
                  }
                : {})
            }
          : amendsThread
            ? { correction: true }
            : undefined
      );
    const workflowOutputBlocked =
      workflowOutput.result ===
        "BLOCKED";
    audit.record(
      "gate",
      "G39H_WORKFLOW_OUTPUT",
      workflowOutputBlocked
        ? "BLOCKED"
        : "OK",
      {
        workflow:
          workflowOutput.workflow,
        mode:
          workflowOutput.mode,
        required:
          workflowOutput.required,
        observed:
          workflowOutput.observed,
        missing:
          workflowOutput.missing,
        orderValid:
          workflowOutput.orderValid
      }
    );

    const guideOutput =
      request.guideContext
        ? evaluateGuideOutput(
            request.guideContext,
            processedDocumentCitations.text
          )
        : null;
    const guideOutputBlocked =
      guideOutput?.result ===
        "BLOCKED";
    audit.record(
      "gate",
      "G39I_GUIDE_OUTPUT",
      guideOutputBlocked
        ? "BLOCKED"
        : "OK",
      guideOutput
        ? {
            questionCount:
              guideOutput.questionCount,
            oneQuestionRuleActive:
              guideOutput
                .oneQuestionRuleActive,
            irreversibleWarningRequired:
              guideOutput
                .irreversibleWarningRequired,
            irreversibleWarningPresent:
              guideOutput
                .irreversibleWarningPresent,
            violations:
              guideOutput.violations
          }
        : {
            active: false
          }
    );

    const requiredReportKind:
      ReportBlueprintKind | null =
        execution.workflowPlan.id ===
          "CLIENT_REPORT_V1"
          ? "CLIENT_REPORT_V1"
          : execution.workflowPlan.id ===
              "SITUATION_REPORT_V1"
            ? "SITUATION_REPORT_V1"
            : null;
    const reportBlueprint =
      requiredReportKind
        ? reportTools.acceptedFor(
            requiredReportKind
          )
        : null;
    const reportBlueprintBlocked =
      requiredReportKind !== null &&
      reportBlueprint === null &&
      !reportQuestion;

    audit.record(
      "gate",
      "G39I_REPORT_BLUEPRINT",
      reportBlueprintBlocked
        ? "BLOCKED"
        : "OK",
      {
        required:
          requiredReportKind,
        accepted:
          reportBlueprint?.kind ??
          null,
        ...(reportQuestion ? { waitingForUser: true } : {}),
        toolEvents:
          reportAudit.length
      }
    );

    const blueprintText =
      reportBlueprint
        ? blueprintFinalizationText(processedDocumentCitations.text, reportBlueprint.blueprint, ledger)
        : null;
    // A value of the report's plan without a source is marked as in the chat (⚠️), so the report is
    // a draft with a warning instead of a blocked turn (live C09-062: a client report blocked for
    // "84 dni" and invoice sums; user request 2026-11-06: block only as the last resort).
    const blueprintCheck = blueprintText ? new FinalizationGate().evaluate(blueprintText, ledger) : null;
    const finalizationText =
      blueprintText && blueprintCheck?.result === "BLOCKED"
        ? addMissingVerificationMarkers(
            markUnverifiedReferences(blueprintText, blueprintCheck, new Set(ledger.caseReferences()), new Set(ledger.retrievedCases())),
            blueprintCheck,
            verifiedLedgerMarkers(ledger)
          )
        : blueprintText ?? processedDocumentCitations.text;

    step("VERIFY", "przepisy, orzeczenia i cytaty w odpowiedzi");
    const finalization = this.finalizer.finalize({
      text: finalizationText,
      ledger,
      audit,
      closeSession: false
    });

    const verificationRecords =
      ledger.all();
    const publicAuxiliarySources =
      reconcileAuxiliarySourcesWithVerification(
        auxiliarySources,
        verificationRecords
      );
    const gateI =
      evaluateGateIInvariants({
        events:
          execution.events,
        workflowReads,
        verificationRecords,
        finalization,
        outputValidation: {
          result:
            workflowOutputBlocked ||
            guideOutputBlocked ||
            reportBlueprintBlocked
              ? "BLOCKED"
              : "PASS",
          detail:
            [
              `workflow=${workflowOutput.result}`,
              `guide=${guideOutput?.result ?? "N/A"}`,
              `reportBlueprint=${reportBlueprintBlocked ? "BLOCKED" : "PASS"}`
            ].join(";")
        },
        documentCitations: {
          accepted:
            processedDocumentCitations
              .citations.length,
          rejected:
            processedDocumentCitations
              .rejectedMarkers,
          quotedWithoutExactHighlight:
            processedDocumentCitations
              .citations
              .filter(
                (citation) =>
                  Boolean(
                    citation.quote
                  ) &&
                  (
                    citation
                      .highlightStart ===
                      undefined ||
                    citation
                      .highlightEnd ===
                      undefined
                  )
              )
              .length
        }
      });
    const gateIBlocked =
      gateI.result ===
        "BLOCKED";

    const gateIContract =
      gateIWorkflowContract(
        execution.workflowPlan.id,
        execution.workflowPlan
          .executionSkill
      );

    const stateTransition:
      | "PASS"
      | "BLOCKED"
      | "NOT_APPLICABLE" =
      gateIContract.stateModel ===
        "DURABLE_CASE"
        ? (
            (
              execution.workflowPlan.id ===
                "PROCESS_PLEADING_V1" &&
              // The file of the pipeline's pleading: its state bound by the route (render-only).
              (request.processWorkflowContext || (request.processRenderOnly && request.documentAstOutput))
            ) ||
            (
              execution.workflowPlan.id ===
                "COURT_ANALYSIS_V1" &&
              request
                .courtWorkflowContext
            ) ||
            (
              execution.workflowPlan.id ===
                "CHRONOLOGY_V1" &&
              request
                .chronologyWorkflowContext
            ) ||
            (
              execution.workflowPlan.id ===
                "CONTRACT_ANALYSIS_V1" &&
              (request.contractWorkflowContext || (request.contractRenderOnly && request.documentAstOutput))
            ) ||
            (
              (
                execution.workflowPlan.id ===
                  "EVIDENCE_ANALYSIS_V1" ||
                execution.workflowPlan.id ===
                  "WITNESS_QUESTIONING_V1"
              ) &&
              request
                .orderedCaseWorkflowContext
            )
          )
          ? "PASS"
          : "BLOCKED"
        : gateIContract.stateModel ===
            "DURABLE_SESSION"
          ? (
              execution.workflowPlan.id ===
                "LEGAL_GUIDE_V1" &&
              request.guideContext
            )
            ? "PASS"
            : "BLOCKED"
          : "NOT_APPLICABLE";

    const gateIWorkflowContractReport =
      evaluateGateIWorkflowContract({
        contract:
          gateIContract,
        invariants:
          gateI,
        input:
          gateIInput,
        stateTransition
      });
    const gateIWorkflowContractBlocked =
      gateIWorkflowContractReport.result ===
        "BLOCKED";

    audit.record(
      "gate",
      gateIWorkflowContractReport.gate,
      gateIWorkflowContractBlocked
        ? "BLOCKED"
        : "OK",
      {
        workflow:
          gateIWorkflowContractReport.workflow,
        stateModel:
          gateIWorkflowContractReport.stateModel,
        commonInvariants:
          gateIWorkflowContractReport.commonInvariants,
        checks:
          gateIWorkflowContractReport.checks
      }
    );

    let gateITurn =
      createGateITurnState(
        execution.workflowPlan.id
      );
    const check = (
      id:
        GateIInvariantReport["checks"][number]["id"]
    ) =>
      gateI.checks.find(
        (item) =>
          item.id === id
      );

    if (
      check("ROUTER_FIRST")
        ?.result !== "PASS"
    ) {
      gateITurn =
        blockGateITurn(
          gateITurn,
          "ROUTER_FIRST"
        );
    } else {
      gateITurn =
        passGateITurnPhase(
          gateITurn,
          "ROUTER_PREFLIGHT",
          "prawny-router-v3 first"
        );

      const workflowPreflight =
        execution.events.find(
          (event) =>
            event.type ===
              "gate" &&
            event.target ===
              "G39H_WORKFLOW_PREFLIGHT"
        );
      if (
        workflowPreflight
          ?.status !== "OK"
      ) {
        gateITurn =
          blockGateITurn(
            gateITurn,
            "SKILL_PREFLIGHT"
          );
      } else {
        gateITurn =
          passGateITurnPhase(
            gateITurn,
            "SKILL_PREFLIGHT",
            execution.workflowPlan.id
          );

        if (
          corpusBlocked ||
          check("CORE_RESOURCES")
            ?.result !==
              "PASS" ||
          check("WORKFLOW_RESOURCES")
            ?.result !==
              "PASS"
        ) {
          gateITurn =
            blockGateITurn(
              gateITurn,
              "RESOURCE_READS"
            );
        } else {
          gateITurn =
            passGateITurnPhase(
              gateITurn,
              "RESOURCE_READS",
              `workflowReads=${workflowReads.observed.length}`
            );

          const providerComplete =
            execution.events.find(
              (event) =>
                event.type ===
                  "gate" &&
                event.target ===
                  "G39H_WORKFLOW_PROVIDER_COMPLETE"
            );
          if (
            providerComplete
              ?.status !== "OK"
          ) {
            gateITurn =
              blockGateITurn(
                gateITurn,
                "SEMANTIC_EXECUTION"
              );
          } else {
            gateITurn =
              passGateITurnPhase(
                gateITurn,
                "SEMANTIC_EXECUTION"
              );

            if (
              check("SOURCE_PROVENANCE")
                ?.result !==
                  "PASS" ||
              check("SOURCE_HIERARCHY")
                ?.result !==
                  "PASS" ||
              check("TEMPORAL_FRESHNESS")
                ?.result !==
                  "PASS"
            ) {
              gateITurn =
                blockGateITurn(
                  gateITurn,
                  "SOURCE_VERIFICATION"
                );
            } else {
              gateITurn =
                passGateITurnPhase(
                  gateITurn,
                  "SOURCE_VERIFICATION",
                  `records=${gateI.verifiedOrSupportedRecords}`
                );

              if (
                check("CITATION_LEDGER")
                  ?.result !==
                    "PASS" ||
                check("LEGAL_CITATIONS")
                  ?.result !==
                    "PASS" ||
                check("CASE_SIGNATURES")
                  ?.result !==
                    "PASS" ||
                check("DOCUMENT_CITATIONS")
                  ?.result !==
                    "PASS"
              ) {
                gateITurn =
                  blockGateITurn(
                    gateITurn,
                    "CITATION_VALIDATION"
                  );
              } else {
                gateITurn =
                  passGateITurnPhase(
                    gateITurn,
                    "CITATION_VALIDATION",
                    `references=${gateI.legalReferences};cases=${gateI.caseReferences}`
                  );

                if (
                  workflowOutputBlocked ||
                  guideOutputBlocked ||
                  reportBlueprintBlocked
                ) {
                  gateITurn =
                    blockGateITurn(
                      gateITurn,
                      "OUTPUT_VALIDATION"
                    );
                } else {
                  gateITurn =
                    passGateITurnPhase(
                      gateITurn,
                      "OUTPUT_VALIDATION"
                    );

                  if (
                    check("FINALIZATION")
                      ?.result !==
                        "PASS"
                  ) {
                    gateITurn =
                      blockGateITurn(
                        gateITurn,
                        "FINALIZATION"
                      );
                  } else {
                    gateITurn =
                      passGateITurnPhase(
                        gateITurn,
                        "FINALIZATION"
                      );
                  }
                }
              }
            }
          }
        }
      }
    }

    audit.record(
      "gate",
      "G39I_TURN_STATE",
      gateITurn.result ===
        "PASS"
        ? "OK"
        : "BLOCKED",
      {
        workflow:
          gateITurn.workflowId,
        phase:
          gateITurn.phase,
        result:
          gateITurn.result,
        events:
          gateITurn.events.length
      }
    );

    audit.record(
      "gate",
      gateI.gate,
      gateIBlocked
        ? "BLOCKED"
        : "OK",
      {
        checks:
          gateI.checks,
        verifiedOrSupportedRecords:
          gateI.verifiedOrSupportedRecords,
        legalReferences:
          gateI.legalReferences,
        caseReferences:
          gateI.caseReferences
      }
    );

    const workflowFinalizationBlocked =
      finalization.result !== "PASS" ||
      statusConsistencyBlocked ||
      corpusBlocked ||
      workflowResourcesBlocked ||
      workflowOutputBlocked ||
      guideOutputBlocked ||
      reportBlueprintBlocked ||
      gateIBlocked ||
      gateIWorkflowContractBlocked;

    const presentationCriticalGateIds =
      new Set([
        "ROUTER_FIRST",
        "CORE_RESOURCES",
        "ROUTER_REQUIRED_MODULES",
        "WORKFLOW_RESOURCES",
        "OUTPUT_CONTRACT"
      ] as const);
    const criticalGateIBlocked =
      gateI.checks.some(
        (item) =>
          presentationCriticalGateIds.has(
            item.id as
              | "ROUTER_FIRST"
              | "CORE_RESOURCES"
              | "ROUTER_REQUIRED_MODULES"
              | "WORKFLOW_RESOURCES"
              | "OUTPUT_CONTRACT"
          ) &&
          item.result === "BLOCKED"
      );
    const workflowContractExtensionBlocked =
      gateIWorkflowContractReport
        .checks
        .some(
          (item) =>
            item.result ===
              "BLOCKED"
        );
    const verificationDegraded =
      finalization.result !==
        "PASS" ||
      gateIBlocked ||
      gateITurn.result !==
        "PASS";

    // Blocking is the last resort (user request 2026-11-06): a gate the corrective rounds did not
    // settle is shown as a named warning over the answer; the answer itself is kept. Still blocked:
    // after marking, a case-law claim without evidence or a verification marker that does not match
    // its source; no skill corpus; a structured document (AST) the application must parse.
    const structuredOutput = Boolean(request.documentAstOutput);
    const softGateWarnings = [
      // The criminal-law qualifier not applied in full (execution-engine.ts; before: HTTP 422 and no answer).
      ...(execution.criminalQualifierGap ? [CRIMINAL_QUALIFIER_GAP_WARNING[execution.criminalQualifierGap]] : []),
      ...(softenedClaims.length || finalization.result === "BLOCKED"
        ? [
            `nie wszystkie powołania potwierdzono w źródłach${softenedClaims.length ? ` (${softenedClaims.slice(0, 6).join(", ")}${softenedClaims.length > 6 ? " i inne" : ""})` : ""} — miejsca oznaczone ⚠️ sprawdź przed użyciem odpowiedzi`
          ]
        : []),
      // A verification keeps its force with time; the reader learns how old the check of the act is.
      ...(() => {
        const old = finalization.findings.flatMap(({ record }) =>
          record?.status === "VERIFIED" && record.temporalMode === "CURRENT" && Date.now() - Date.parse(record.freshnessCheckedAt ?? "") > FRESHNESS_MAX_AGE_MS ? [record.freshnessCheckedAt!] : []);
        return old.length ? [`ELI teraz nie odpowiada: aktualność części przepisów sprawdzono ostatnio ${old.sort()[0]!.slice(0, 10)} — przed użyciem sprawdź, czy od tego dnia nie weszła w życie nowelizacja`] : [];
      })(),
      // The wording was read, the act's later changes not: said with the provisions, or the header alone said "nie jest
      // kompletna" with nothing to look for (live contract 2027-01-01).
      ...(() => {
        const cited = finalization.findings.flatMap(({ record }) => (record ? [record] : []));
        const unchecked = [...new Set(withoutCurrencyCheck(cited).invalid.map((record) => record.claim))];
        return unchecked.length ? [`brzmienie odczytano, ale źródło nie odpowiedziało, czy akt później zmieniono lub uchylono: ${unchecked.slice(0, 6).join(", ")}${unchecked.length > 6 ? " i inne" : ""} — sprawdź aktualność tych przepisów`] : [];
      })(),
      // A blocked citation gate named at the top (point 9), not only in the audit.
      ...(() => {
        const names: Record<string, string> = { LEGAL_CITATIONS: "przepisów", CASE_SIGNATURES: "sygnatur orzeczeń", DOCUMENT_CITATIONS: "cytatów z dokumentów" };
        // A figure left with ⚠️ is not a failed check of the provisions: the line above already says so.
        const provision = finalization.findings.some((finding) => finding.status !== "VERIFIED" && finding.reference.kind !== "amount" && finding.reference.kind !== "case" && citedClaim(finding));
        const blocked = gateI.checks.filter((item) => item.id in names && item.result === "BLOCKED" && (item.id !== "LEGAL_CITATIONS" || provision)).map((item) => names[item.id]!);
        if (!blocked.length) return [];
        // Named, so the reader can find them: "sprawdź oznaczone miejsca" stood over an answer with no ⚠️ at all (live
        // analysis 2026-12-29).
        const open = finalization.findings.filter((finding) => finding.status !== "VERIFIED" && finding.reference.kind !== "amount");
        // Rulings fetched from the court's own database and marked 🟨 are no failed check: what is left is their thesis (live
        // analysis 2026-12-29: "kontrola … sygnatur orzeczeń nie przeszła" over two rulings read at the courts' portal).
        const anchored = onlyAnchoredRulings(finalization) ? [...new Set(open.filter((finding) => finding.reference.kind === "case").map((finding) => finding.reference.claim))] : [];
        const failing = blocked.filter((name) => !(anchored.length && name === names.CASE_SIGNATURES));
        const read = anchored.length ? [`orzeczenia oznaczone 🟨 (${anchored.slice(0, 6).join(", ")}${anchored.length > 6 ? " i inne" : ""}) pobrano z bazy sądu, ale ich tezy nie potwierdzono dosłownym cytatem — przeczytaj je przed powołaniem`] : [];
        if (!failing.length) return read;
        // Those marked ⚠️ are named as well: the mark may stand in a control line the reader's view leaves out (live
        // contract 2027-01-01).
        const failed = [...new Set(open.filter((finding) => !anchored.includes(finding.reference.claim) && citedClaim(finding)).map((finding) => finding.reference.claim))];
        return [...read, `kontrola ${failing.join(", ")} nie przeszła — sprawdź ${failed.length ? `${failed.slice(0, 6).join(", ")}${failed.length > 6 ? " i inne" : ""} oraz miejsca oznaczone ⚠️` : "oznaczone miejsca"}, zanim oprzesz się na odpowiedzi lub złożysz pismo`];
      })(),
      ...(statusConsistencyBlocked ? ["ten sam przepis ma w odpowiedzi różne oznaczenia weryfikacji — przyjmij ostrożniejsze (⚠️)"] : []),
      ...(workflowResourcesBlocked ? ["nie wszystkie materiały tego rodzaju pracy zostały wczytane"] : []),
      ...(workflowOutputBlocked ? ["odpowiedź może nie mieć wszystkich części wymaganych dla tego rodzaju pracy"] : []),
      ...(guideOutputBlocked ? ["przewodnik nie domknął kroku — odpowiedz na pytania z odpowiedzi"] : []),
      ...(reportBlueprintBlocked ? ["raport przygotowano bez planu struktury — może wymagać uporządkowania"] : []),
      ...(gateIWorkflowContractReport.checks.some((item) => item.subgate === "I-I_INPUT_COMPLETENESS" && item.result === "BLOCKED")
        ? ["wiadomość mówi o załączniku, którego nie ma w rozmowie — dołącz plik, żeby odpowiedź go uwzględniła"]
        : workflowContractExtensionBlocked
          ? ["nie wszystkie kontrole przebiegu pracy zostały spełnione"]
          : [])
    ];
    // A structured document (AST) over soft warnings only is a draft the generator names them in
    // (draftWarnings; before: BLOCKED). Still blocked: a corpus refusal (a path outside the skills),
    // and a structured answer whose citations failed their check (finalization BLOCKED).
    const presentationBlocked =
      corpusBlocked ||
      (structuredOutput && finalization.result === "BLOCKED");
    const structuredDraftWarnings = structuredOutput && !presentationBlocked ? softGateWarnings : [];
    audit.record(
      "gate",
      "G39H_WORKFLOW_FINALIZATION",
      workflowFinalizationBlocked ? "BLOCKED" : "OK",
      {
        workflow: execution.workflowPlan.id,
        finalization: finalization.result,
        statusConsistency: statusConsistency.result,
        corpusBlocked,
        workflowResourcesBlocked,
        workflowOutputBlocked,
        guideOutputBlocked,
        reportBlueprintBlocked
      }
    );

    // KROK 4: provisions verified in their current wording, checked again on the
    // event date from the question (separate ledger: answer markers stay as they are).
    const dates =
      mandatoryModel && legalTurn && this.verificationToolFactory && !requestedHistoricalAsOf && !offline && polishSystem
        ? eventDates(pathFacts.query, todayWarsaw())
        : [];
    const eventDateCheck = dates.length
      ? await checkProvisionsAtEventDates({
          records: ledger.all(),
          dates,
          runTools: (calls) => this.verificationToolFactory!(new VerificationLedger(), { localModel: false }).runTools(calls)
        })
      : undefined;
    if (eventDateCheck?.items.length) {
      audit.record("gate", "EVENT_DATE_CHECK", eventDateCheck.items.every((item) => item.result === "SAME") ? "OK" : "DEGRADED", {
        dates: eventDateCheck.dates,
        items: eventDateCheck.items.map((item) => `${item.claim}@${item.asOf}:${item.result}`)
      });
    }

    // KROK 7: the disclaimer from shared/DISCLAIMER.md is the last element of a
    // legal answer; the application adds it when the model did not end with it.
    const mode = request.modeDecision?.mode ?? request.mode;
    // Structured output (document AST, report blueprint) is parsed by the app: no text around it.
    const freeText = !request.documentAstOutput && !reportBlueprint;
    // Kontrola treści przepisów: a thesis the provision does not carry keeps the source link, not ✅.
    const contradicted = ledger
      .all()
      .filter((record) => statuteWarnings.has(record.claim))
      .map((record) => ({ claim: record.claim, warning: statuteWarnings.get(record.claim)! }));
    const demotedText = withVerifiedPublisher(tidyMarkerLayout(shortenRepeatedStatuteWarnings(moveStatuteWarningsOutOfLetter(demoteContradictedMarkers(
      processedDocumentCitations.text,
      ledger
        .all()
        .filter((record) => statuteWarnings.has(record.claim))
        .flatMap((record) => {
          const marker = expectedVerificationMarker(record);
          return marker ? [{ warning: statuteWarnings.get(record.claim)!, marker }] : [];
        })
    ), contradicted, answerLetterMarkup(processedDocumentCitations.text) !== null), contradicted)));
    // ST-FINAL under a pleading (step-register.ts): each step from the turn's evidence, the register
    // of the documents with it; a step not confirmed makes the pleading a draft, said over it too.
    // A step that writes no letter (the claims, the strategy, the matrix) has none to list (CLI test 2026-12-22).
    const stepWithoutLetter = request.processWorkflowContext !== undefined && !writesPleading(request.processWorkflowContext.checkpoint);
    // A step that only corrects sections: the list of attachments stands in the draft it corrects.
    const letterDraft = protectedProcessContext?.draft?.text ?? null;
    const writtenStep = pleadingStepText(demotedText, letterDraft);
    const writtenLetter = writtenStep.kind === "FULL" ? writtenStep.text : writtenStep.kind === "UNCHANGED" ? letterDraft : null;
    const finalLetter = writtenLetter ?? answerLetterText(demotedText);
    const reviewEvents = independentReview?.auditEvents() ?? [];
    const lastRound = Math.max(0, ...reviewEvents.map((event) => event.round));
    const finalAudit = finalLetter && !request.processWorkflowContext
      ? {
          reviewers: new Set(reviewEvents.filter((event) => event.round === lastRound && !event.error).map((event) => event.role)).size,
          ...(reviewEvents.length ? { verdict: lastReviewVerdict(reviewEvents) } : {}),
          fields: countFields(finalLetter)
        }
      : null;
    const notesOnly = finalLetter !== null && gateI.checks.some((item) => item.id === "FINALIZATION" && item.result !== "PASS") && onlyFiguresOfTheNotes(new FinalizationGate().evaluate(demotedText, ledger).findings, finalLetter);
    const pleadingSteps =
      pleadingAsked && freeText && !stepWithoutLetter && !waitsForUser(demotedText)
        ? confirmedSteps({
            register: documentRegister,
            documentsDelivered: recognisedDocuments.length > 0,
            // The arguments as the letter stands now: the review's corrections come after the check of the draft.
            preW2: pleadingPreW2 && { ...pleadingPreW2, schemaLeft: pleadingPreW2.schemaLeft.length ? argumentSchemaGaps(writtenLetter ?? demotedText, { refusalOnExplanations: pleadingPreW2.schemaLeft.includes("WNIOSEK O DOSTĘP DO AKT") }).map((gap) => gap.element) : [] },
            ...(request.processWorkflowContext?.register ? { checkpoints: request.processWorkflowContext.register } : {}),
            gates: gateI.checks.map((item) => ({ id: item.id, result: notesOnly && MARKED_DRAFT_CHECKS.has(item.id) ? "PASS" : item.result })),
            answer: writtenLetter ?? demotedText,
            ...(finalAudit ? { finalAudit } : {}),
            wholeLetter: writtenLetter !== null || answerLetterMarkup(demotedText) !== null
          })
        : null;
    if (pleadingSteps) {
      audit.record("gate", "ST_FINAL", verified(pleadingSteps) ? "OK" : "DEGRADED", { steps: pleadingSteps.map((item) => `${item.id}:${item.status}`) });
    }
    const stepNote = pleadingSteps
      ? [documentRegister.length ? registerTable(documentRegister, false) : "", stFinal(pleadingSteps)].filter(Boolean).join("\n\n")
      : "";
    // The formal requirements of the letter, checked on the letter as it stands now, without the model.
    const letterData = freeText && legalTurn && polishSystem && !stepWithoutLetter ? letterFormalities(writtenLetter ?? demotedText) : null;
    if (letterData) audit.record("gate", "LETTER_FORMALITIES", letterData.missing.length ? "DEGRADED" : "OK", { procedure: letterData.procedure, stage: letterData.stage, missing: letterData.missing.map((item) => item.datum), excess: letterData.excess });
    // Any other document: a contract, regulations, a resolution, a power of attorney, a will.
    const documentData = !letterData && freeText && legalTurn && polishSystem && !stepWithoutLetter ? documentFormalities(writtenLetter ?? demotedText) : null;
    if (documentData) audit.record("gate", "DOCUMENT_FORMALITIES", documentData.missing.length || documentData.form.length ? "DEGRADED" : "OK", { kind: documentData.kind, missing: documentData.missing.map((item) => item.datum), form: documentData.form });
    const formalNote = letterData && (letterData.missing.length || letterData.excess.length) ? letterFormalitiesWarning(writtenLetter ?? demotedText) : documentData ? documentFormalitiesWarning(writtenLetter ?? demotedText) : null;
    const letterDataNote = formalNote ? `⚠️ Kontrola aplikacji: ${formalNote}.` : "";
    const underLetter = [letterDataNote, stepNote ? `---\n\n${stepNote}` : ""].filter(Boolean).join("\n\n");
    const withSteps = underLetter ? `${demotedText.trimEnd()}\n\n${underLetter}` : demotedText;
    // Offline: the answer says what it rests on (the local copy, no ELI check), before the disclaimer.
    const closingText = offline && freeText && legalAnswer(withSteps) ? `${withSteps.trimEnd()}\n\n_${OFFLINE_ANSWER_NOTE}_` : withSteps;
    const disclaimerTexts =
      // The model's own closing disclaimer says the answer is legal content: the canonical text replaces it.
      (legalAnswer(closingText) || Boolean(modelDisclaimer.disclaimer)) && freeText ? (polishSystem ? parseDisclaimer(this.readCorpus("shared/DISCLAIMER.md") ?? "") : countryDisclaimer(countryLaw?.source.name ?? activeCountry(), countryLaw?.source.portal)) : null;
    const disclaimed = disclaimerTexts
      ? (({ text, appended }) => ({ text: withOneClosingDisclaimer(text), appended }))(
          withDisclaimer(closingText, disclaimerTexts, { mode, pleading: pathFacts.documentGeneration })
        )
      : modelDisclaimer.disclaimer
        ? { text: `${closingText.trimEnd()}\n\n${modelDisclaimer.disclaimer}`, appended: false }
        : { text: closingText, appended: false };
    const disclaimerBy = modelDisclaimer.disclaimer ? "MODEL" : disclaimed.appended ? "APLIKACJA" : "MODEL";
    if (disclaimed.appended) audit.record("gate", "DISCLAIMER_LAST", "OK", { by: disclaimerBy, mode, canonical: true });

    // The register of the mandatory path, from what really happened in the turn.
    const evaluatedPath =
      mandatoryModel && legalTurn
        ? evaluateMandatoryPath(mandatoryModel, {
            ...pathFacts,
            criminal: criminalAfter,
            profile: effectiveProfile,
            contextResources,
            // Mechanical routing: the runtime routes, the model holds only the
            // router's semantic contract (not its text).
            executedByApp: new Map([
              ...deferredToCheckpoint,
              [`${ROUTER_SKILL}/references/KROK0A-anonimizer.md`, "anonimizację wykonuje aplikacja lokalnie, raz, przed wysłaniem; model dostaje tekst z symbolami, a nie ten plik"] as const,
              ...(request.modelSelectsSkills ? [] : [[`${ROUTER_SKILL}/SKILL.md`, "routing wykonany przez aplikację (model ma kontrakt semantyczny routera)"] as const])
            ]),
            answer: processedDocumentCitations.text,
            ...(disclaimerTexts ? { disclaimerBy } : {}),
            records: ledger.all(),
            events: audit.events.map((event) => ({
              type: event.type,
              target: event.target,
              status: event.status,
              ...(event.detail ? { detail: event.detail } : {})
            })),
            loadedSkills: execution.loadedSkills ?? [],
            primarySkill: execution.primarySkill,
            finalization: finalization.result,
            federationTools: Boolean(federationTools),
            ...(eventDateCheck ? { eventDateCheck } : {}),
            supervised: supervisedFor(processedDocumentCitations.text)
          })
        : undefined;
    // KROK 3A written by the application from the audit.
    const trace = evaluatedPath
      ? routingTrace({
          mode,
          report: evaluatedPath,
          // AUTO with a recognised task type: PRIMARY is the router's executive skill.
          primarySkill: taskRoute ? taskRoute.primary : execution.primarySkill,
          loadedSkills: [...(execution.loadedSkills ?? []), ...(taskRoute ? [execution.primarySkill] : [])],
          events: audit.events.map((event) => ({ type: event.type, target: event.target, status: event.status })),
          routerVersion: String(this.registry.get(ROUTER_SKILL)?.frontmatter.version ?? "") || null,
          sharedRoot: `${path.basename(this.registry.root)}/shared`,
          duplicates: duplicateSkills([...this.registry.skills.keys()])
        })
      : null;
    const mandatoryPath = evaluatedPath && trace ? { ...evaluatedPath, routingTrace: trace.text } : evaluatedPath;
    // Router: a missing mandatory read or gate is declared, never silent.
    const degradedReasons = mandatoryPath
      ? [
          ...(trace && !trace.primaryRead ? ["router niewczytany (PRIMARY)"] : []),
          ...(unreadableResources.length ? [`nie wczytano: ${unreadableResources.join(", ")}`] : []),
          ...(jurisdictionNotice && jurisdiction ? [`jurysdykcja ${jurisdiction.name}: ${jurisdictionStatus(jurisdiction).missing.map((item) => COMPONENT_LABELS[item.component]).join(", ")} bez dostawcy`] : []),
          ...(mandatoryPath.degraded
            ? [`brak obowiązkowego kroku: ${mandatoryPath.steps.filter((item) => item.requirement === "CORE" && item.layer === "ROUTER" && item.status === "MISSING").map((item) => item.id).join(", ")}`]
            : [])
        ]
      : [];
    // The user reads what to watch for; the gate names and step ids stay in the audit.
    const unknownActs = freeText && countryTools ? countryTools.unknownActs(processedDocumentCitations.text) : [];
    if (unknownActs.length) audit.record("gate", "COUNTRY_ACT_NOT_LISTED", "DEGRADED", { acts: unknownActs });
    // Provisions cited with nothing read from the country's source in this turn: from the model's memory.
    const countryUnread = freeText && legalTurn && countryTools !== undefined && countryTools.readings().length === 0 &&
      (namedActs(processedDocumentCitations.text).length > 0 || /(?<!\p{L})(?:art\.?|article|artykuł\p{L}*)\s*\d/iu.test(processedDocumentCitations.text));
    if (countryUnread) audit.record("gate", "COUNTRY_SOURCE_NOT_READ", "DEGRADED");
    const userWarnings = [
      ...(countryUnread ? [`w tej odpowiedzi nie odczytano żadnego przepisu z ${countryLaw!.source.portal}: powołane przepisy są NIEZWERYFIKOWANE`] : []),
      ...(unknownActs.length ? [`aktów o numerach ${unknownActs.join(", ")} nie ma w urzędowym wykazie (${countryLaw!.source.portal}): numer jest błędny albo zmyślony, nie powołuj się na nie`] : []),
      ...(pleadingSteps && !verified(pleadingSteps)
        ? [`pismo jest SZKICEM — NIEZWERYFIKOWANYM (niepotwierdzone kroki: ${pleadingSteps.filter((item) => item.status !== "DONE").map((item) => item.label).join("; ")}; lista pod pismem)`]
        : []),
      ...(degradedReasons.length && legalAnswer(processedDocumentCitations.text) ? ["nie wszystkie kroki kontroli zostały wykonane — sprawdź kluczowe przepisy przed użyciem odpowiedzi"] : []),
      ...(structuredOutput ? [] : softGateWarnings)
    ];
    const ownWording = freeText && !astLines ? countryTools?.ownWording(processedDocumentCitations.text) : null;
    const bodyText = ownWording ? `${disclaimed.text}\n\n${ownWording}` : disclaimed.text;
    const presentedText = astLines
      ? astLines.restore(disclaimed.text)
      : userWarnings.length && freeText
        ? `⚠️ Uwaga: ${userWarnings.join("; ")}.\n\n${bodyText}`
        : bodyText;
    if (softGateWarnings.length && (!structuredOutput || structuredDraftWarnings.length)) {
      audit.record("gate", "SOFT_GATE_WARNINGS", "DEGRADED", { warnings: softGateWarnings });
    }
    if (mandatoryPath) {
      audit.record("gate", "MANDATORY_PATH", mandatoryPath.complete ? "OK" : "DEGRADED", {
        profile: mandatoryPath.profile,
        missing: mandatoryPath.missing
      });
    }

    const safeToPresent =
      !presentationBlocked;
    audit.record(
      "gate",
      "G15_SAFE_SESSION_EXECUTION",
      presentationBlocked
        ? "BLOCKED"
        : verificationDegraded
          ? "DEGRADED"
          : "OK",
      {
        finalization:
          finalization.result,
        verificationDegraded,
        criticalGateIBlocked,
        workflowContractExtensionBlocked
      }
    );
    audit.close(
      presentationBlocked
        ? "BLOCKED"
        : verificationDegraded
          ? "DEGRADED"
          : "OK",
      {
        finalization:
          finalization.result,
        verificationDegraded
      }
    );

    const completeness = audit.validateCompletion({
      requireVerification: finalization.references.length > 0,
      requireToolActivity:
        finalization.references.length > 0 && Boolean(verificationTools),
      requireDeterministicWorkflow: true
    });
    const blockedReferences: PublicBlockedReference[] = finalization.findings
      .filter((finding) => finding.status !== "VERIFIED" && !isCaseMaterialFinding(finding))
      .map((finding): PublicBlockedReference => ({
        claim: finding.reference.claim,
        kind: finding.reference.kind,
        line: finding.reference.line,
        status: finding.status
      }))
      .concat(
        statusConsistency.findings.flatMap((finding) =>
          finding.lines.map((line) => ({
            claim: finding.key,
            kind: "statute" as const,
            line,
            status: finding.code
          }))
        )
      )
      // Znaczniki orzeczeń bez dowodu (zmyślone albo cytat zmieniony po weryfikacji).
      .concat(
        [...finalization.caseQuoteFindings.filter((finding) => finding.status !== "VERIFIED"),
          ...finalization.caseSupportFindings.filter((finding) => finding.status !== "SUPPORTED")]
          .map((finding) => ({
            claim: finding.record?.caseSignature ?? `znacznik orzeczenia ${finding.evidenceHash}`,
            kind: "case" as const,
            line: finding.line,
            status: finding.status
          }))
      );

    step("RESTORE", "symbole zastępcze → dane z lokalnego klucza");
    // Every restored value is reported so the UI can mark it for review.
    const restoredAnswer = restoreWithReport(
      presentedText,
      chatPrivacyVault
    );
    // Paragraphs the application changed after the checks: read now, not at the start of the next step.
    if (legalTurn && !request.clearText && this.chatNamedEntityRecognizer && !request.model.startsWith("local/")) {
      void privacyRecognizerFor(this.chatNamedEntityRecognizer, false).recognize(restoredAnswer.text).catch(() => undefined);
    }
    // Next step of the pipeline: after the AUTO entry skill, or after the final
    // result of the mechanical workflow.
    const nextContext = { question: pathFacts.query, materials: routingMaterials, answer: restoredAnswer.text };
    // A stateful workflow keeps the stage the request itself names ("dowody w pozwie"
    // -> pisma-procesowe-v3) when the router's entry is the workflow's own skill.
    const workflowSkill = execution.workflowPlan.executionSkill;
    // The options after the result (generate the document / a further analysis): the user
    // chooses; the first one is kept as the single "next stage" of older clients.
    // The result is itself a document of its skill (a pleading; a contract redacted, drafted
    // or supplemented): "Generuj dokument" makes its file at any step, through that pipeline.
    // Only inside the running pipeline: before it starts the server refuses the file, the
    // request came back to the chat and the same button followed every answer (a loop); the
    // chat offers the pipeline start instead (pleadingPipelineNeeded).
    // A pleading: once its pipeline keeps a draft (the file renders that draft). A contract:
    // once its text is complete (AU-GENSHARED, then AU-HYBRID and AU-POST); each checkpoint is one turn,
    // so an earlier button would only move one step and come back with every answer. After
    // AU-STRIP the file is made on its own.
    const ownDocumentSkill = (skill: string | null | undefined) =>
      (skill === "pisma-procesowe-v3" && request.processWorkflowContext?.draft !== undefined) ||
      (skill === "analizator-umow-v1" &&
        request.contractWorkflowContext !== undefined &&
        request.contractWorkflowContext.mode !== "ANALYSIS" &&
        (request.contractWorkflowContext.checkpoints ?? [request.contractWorkflowContext.checkpoint]).some((item) => item === "AU-GENSHARED" || item === "AU-HYBRID" || item === "AU-POST"));
    const nextFrom =
      taskRoute
        ? { skill: taskRoute.primary, then: taskRoute.then }
        : workflowSkill && (workflowOutput.mode.endsWith("_FINAL") || ownDocumentSkill(workflowSkill))
          ? { skill: workflowSkill, then: workflowOutput.mode.endsWith("_FINAL") ? this.statefulNextStage(pathFacts.query, recognisedDocuments, workflowSkill) : null }
          : null;
    const choices = nextFrom
      ? nextChoices(nextFrom.skill, nextFrom.then, this.skillCombinations(), nextContext, {
          ownDocument: ownDocumentSkill(nextFrom.skill),
          // The pleading's step register: what the file rests on (done, skipped and why, open).
          ...(nextFrom.skill === "pisma-procesowe-v3" && request.processWorkflowContext?.register
            ? { steps: stepSummary(request.processWorkflowContext.register) }
            : {})
        })
      : [];
    // An answer without substance (deferred, no question) is no basis for a file: no "Generuj dokument".
    const deferred = emptyDeferral(restoredAnswer.text);
    const offered = deferred ? choices.filter((choice) => choice.kind !== "DOCUMENT") : choices;
    const legacy = nextFrom ? pipelineNext(nextFrom.skill, nextFrom.then, this.skillCombinations(), nextContext) : null;
    const legacyNext = legacy && deferred && /^pisma-/u.test(legacy.skill) ? null : legacy;
    // An answer that still only announces a step (a verification to be done): a visible
    // "Kontynuuj" instead of nothing, so the user does not wait for what will not come.
    const resumeSkill = nextFrom?.skill ?? taskRoute?.primary ?? execution.workflowPlan.executionSkill ?? request.primarySkill;
    const choicesShown: NextChoice[] = deferred
      ? [{ skill: resumeSkill, kind: "CONTINUE", reason: "odpowiedź zapowiada krok, którego nie wykonała" }, ...offered]
      : offered;
    // A switch the answer offers (Test B reduction, M7 escalation) is the choice already.
    const switchOffered = workflowOutput.mode === "REDUCTION_OFFERED" || workflowOutput.mode === "ESCALATION_REQUIRED";
    // The mechanical turn's request for another skill (not an escalation, which is the offer below).
    const mechanicalChoice: NextChoice | null =
      mechanicalTask && !appEscalation && !switchOffered && !choicesShown.some((choice) => choice.skill === mechanicalTask!.primary)
        ? { skill: mechanicalTask.primary, kind: /^pisma-/u.test(mechanicalTask.primary) ? "DOCUMENT" : "ANALYSIS", reason: `rozpoznanie aplikacji: ${mechanicalTask.reason}` }
        : null;
    // Several executive skills pinned, one workflow per turn: the others are not dropped
    // silently but offered as the next stage (chronologia-sprawy-v1 next to a pleading).
    const pinnedLater: NextChoice[] = mechanicalTurn(request) && !switchOffered
      ? parseSkillSelectionEnvelope(request.query)
          .manualSkills.filter((name) => !isDomainSkill(name) && name !== execution.workflowPlan.executionSkill && this.registry.get(name))
          // Both letter skills pinned: the stricter pleading workflow controls (no offer of the simple one).
          .filter((name) => !(name === "pisma-proste-v2" && execution.workflowPlan.executionSkill === "pisma-procesowe-v3"))
          .filter((name) => name !== mechanicalChoice?.skill && !choicesShown.some((choice) => choice.skill === name))
          .map((name) => ({ skill: name, kind: /^pisma-/u.test(name) ? ("DOCUMENT" as const) : ("ANALYSIS" as const), reason: "skill przypięty przez użytkownika, nie wykonany w tej turze" }))
      : [];
    const shown = [...(mechanicalChoice ? [mechanicalChoice] : []), ...choicesShown, ...pinnedLater];
    const next = shown.length
      ? { skill: shown[0]!.skill, reason: shown[0]!.reason, choices: shown }
      : legacyNext;
    // A step that asks the user (WAIT_FOR_USER_MARKER): flagged; the marker stays for the chat.
    // Escalation / reduction between the letter skills: an offer to the user, nothing closed.
    const skillSwitch =
      (workflowOutput.mode === "ESCALATION_REQUIRED"
        ? escalationOffer(restoredAnswer.text)
        : workflowOutput.mode === "REDUCTION_OFFERED"
          ? reductionOffer(restoredAnswer.text)
          : null) ??
      appEscalation ??
      // The same offer asked outside the simple-letter plan (an automatic turn, live C12-027):
      // a question to switch, not a letter to save as a file; the chat offers the switch.
      (!request.processWorkflowContext && execution.workflowPlan.id !== "PROCESS_PLEADING_V1" ? escalationOffer(restoredAnswer.text) : null);
    // A checkpoint's report followed by the marker without a question or request after it
    // (the skill's "STOP, czekaj na użytkownika") is a report to confirm: otherwise the
    // checkpoint never reached confirmation and the chain asked for it again (E2E: 18 turns
    // on CP-1a). A question or a request ("Podaj…") still waits for the user's reply.
    const activeCheckpoint =
      request.processWorkflowContext?.checkpoint ??
      request.contractWorkflowContext?.checkpoint ??
      request.orderedCaseWorkflowContext?.checkpoint ??
      request.chronologyWorkflowContext?.checkpoint ??
      request.courtWorkflowContext?.checkpoint;
    const waitingForUser =
      (waitsForUser(restoredAnswer.text) && !reportOnly(restoredAnswer.text, activeCheckpoint)) ||
      frameHeld(restoredAnswer.text, activeCheckpoint) ||
      skillSwitch !== null;
    // A letter's addressee court: from court_for_address or the case's court (its regional and
    // appeal court too: an appeal goes through the district court), never from the model alone.
    const letterSkill = /^pisma-/u.test(taskRoute?.primary ?? execution.primarySkill ?? "") || /===\s*PISMO\s*===|^@TYTUL:/mu.test(restoredAnswer.text);
    const addressee = letterSkill ? addresseeCourt(restoredAnswer.text) : null;
    // Also the courts an earlier step of the matter was given (thread memory): it is told not to ask again.
    const courtsFound = [...new Set([...(courtTools?.courts() ?? []), ...(request.threadEvidence?.lookups ?? []).flatMap((lookup) => lookup.courts ?? [])])];
    const known = new Set(courtsFound);
    if (request.caseCourt) {
      known.add(request.caseCourt.nazwa);
      const district = regionalCourt(request.caseCourt.nazwa)?.so ?? request.caseCourt.nazwa;
      known.add(district);
      const appeal = districtCourt(district)?.sa;
      if (appeal) known.add(appeal);
    }
    // A court named in the case's own documents (a protocol's or a ruling's heading) comes from the
    // files: no warning (V P 3/26: the court stood in the protocol's heading, yet was flagged).
    const foldCourt = (text: string) => text.toLowerCase().replace(/\s+/gu, " ");
    const inFiles = addressee ? foldCourt(fileText).includes(foldCourt(addressee)) : false;
    const courtCheck = addressee && !known.has(addressee) && !inFiles ? { unverified: [addressee] } : null;
    // The letter's heading against the case card (signature, court).
    const letterText = answerLetterMarkup(restoredAnswer.text) ?? (letterSkill ? restoredAnswer.text : null);
    const caseMismatch = letterText && request.caseCourt ? letterCaseMismatch(letterText, request.caseCourt, [...known]) : [];
    if (caseMismatch.length) restoredAnswer.text += `\n\n${caseMismatch.join("\n")}`;
    if (courtCheck) {
      restoredAnswer.text += `\n\n[SĄD DO SPRAWDZENIA: „${addressee}” nie pochodzi z ustalenia aplikacji (court_for_address) ani z akt sprawy. Sprawdź właściwość dla adresu strony.]`;
    }
    const response: SessionExecutionResponse = {
      sessionId: audit.sessionId,
      status: safeToPresent ? "DRAFT_PRESENTABLE" : "BLOCKED",
      ...(structuredDraftWarnings.length ? { draftWarnings: [...structuredDraftWarnings] } : {}),
      ...(next && safeToPresent ? { pipelineNext: next } : {}),
      // The application's own escalation stands even when the answer was blocked (a simple
      // letter written for a pleading): the user still gets the switch to pisma-procesowe-v3.
      ...(appEscalation && !safeToPresent ? { skillSwitch: appEscalation } : {}),
      ...(taskRoute ? { taskSkill: taskRoute.primary } : {}),
      ...(courtsFound.length ? { courtsFound } : {}),
      ...(courtCheck ? { courtCheck } : {}),
      ...(taskRoute?.modules?.some((module) => /MOD-REDAKCJA/u.test(module)) ? { taskMode: "REDACTION" as const } : {}),
      ...(mandatoryPath ? { mandatoryPath } : {}),
      ...(request.modeDecision ? { modeDecision: request.modeDecision } : {}),
      provider: request.provider,
      model: request.model,
      modelRouting: {
        primary: {
          provider:
            request.provider,
          model:
            request.model
        }
      },
      primarySkill: execution.primarySkill,
      loadedSkills: execution.loadedSkills,
      executionSkills: execution.executionSkills,
      domainSkills: execution.domainSkills,
      ...(safeToPresent
        ? {
            answer:
              restoredAnswer.text,
            ...(waitingForUser ? { waitingForUser: true } : {}),
            ...(skillSwitch ? { skillSwitch } : {}),
            ...(restoredAnswer.restorations.length > 0
              ? { restorations: restoredAnswer.restorations }
              : {}),
            ...(restoredAnswer.unresolved.length > 0
              ? { unresolvedTokens: restoredAnswer.unresolved }
              : {}),
            documentCitations: processedDocumentCitations.citations,
            ...(reportBlueprint
              ? {
                  reportBlueprint
                }
              : {})
          }
        : {}),
      finalization: finalization.result,
      blockedReferences,
      verification: {
        records: verificationRecords.length,
        verified: verificationRecords.filter((record) => record.status === "VERIFIED").length,
        supported: verificationRecords.filter((record) => record.status === "SUPPORTED").length,
        unverified: verificationRecords.filter((record) => record.status === "UNVERIFIED").length
      },
      evidence: publicEvidenceBundle(verificationRecords, restoredAnswer.text),
      ...(publicAuxiliarySources.length > 0
        ? {
            auxiliarySources:
              publicAuxiliarySources
          }
        : {}),
      ...(snVerificationRequired
        ? { sourceVerification: { source: "sn" as const, url: "https://www.sn.pl/pl/wyszukiwarka-orzeczen" } }
        : lawSourceVerification
          ? { sourceVerification: { source: "law" as const, url: lawSourceVerification.url, host: lawSourceVerification.host, label: lawSourceVerification.label } }
          : {}),
      ...((widgetTools?.widgets().length ?? 0) + answerWidgets.length > 0
        ? { widgets: [...(widgetTools?.widgets() ?? []), ...answerWidgets] }
        : {}),
      ...(() => {
        // Pages of the case's documents the model read this turn (sent chunks in full, and
        // read_case_file): a document read in part is reported as unfinished work.
        const coverage = documentCoverage([
          ...attachments
            .filter((attachment) => attachment.sourceScope !== "FIRM_TEMPLATE" && attachment.sourceScope !== "FIRM_KNOWLEDGE")
            .map((attachment) => ({
              documentId: attachment.documentId,
              ...(attachment.title ? { title: attachment.title } : {}),
              ...(attachment.totalPages ? { totalPages: attachment.totalPages } : {}),
              chunks: attachment.chunks.filter((chunk) => chunk.representation !== "EXTRACTIVE_DIGEST")
            })),
          ...(caseFileTools?.readChunks() ?? [])
        ]);
        // An analysis of the documents (asked for, or by an analysing skill) is unfinished while
        // pages are unread; a lookup ("jaki termin w umowie?") reads what it needs.
        const analysing =
          ANALYSIS_INTENT.test(pathFacts.query) ||
          COVERAGE_SKILLS.has(taskRoute?.primary ?? execution.workflowPlan.executionSkill ?? "");
        return coverage.length ? { documentCoverage: coverage, ...(analysing ? { documentAnalysis: true } : {}) } : {};
      })(),
      // The register D01..DN of this turn: each document's read state, as the pleading monitor shows its steps.
      ...(documentRegister.length
        ? {
            documentRegister: documentRegister.map((entry) => ({
              id: entry.id,
              documentId: entry.documentId,
              label: entry.label,
              kind: entry.kind,
              state: entry.state,
              parts: entry.parts,
              facts: entry.facts,
              ...(entry.reasons.length ? { reasons: entry.reasons.slice(0, 3) } : {})
            }))
          }
        : {}),
      // Shown with the user's data restored, as the answer is.
      ...(corrections.length
        ? {
            corrections: corrections.map((item) => ({
              round: item.round,
              findings: item.findings.map((text) => restoreWithReport(text, chatPrivacyVault).text),
              removed: item.removed.map((text) => restoreWithReport(text, chatPrivacyVault).text)
            }))
          }
        : {}),
      context: {
        ...contextSelection.report,
        ...(() => {
          const budget = decodePromptBudget(
            String([...execution.events].reverse().find((event) => event.target === "PROMPT_BUDGET")?.detail ?? "")
          );
          return budget ? { instructionChars: budget.chars, instructionSections: budget.sections } : {};
        })(),
        ...(() => {
          // The instructions were fitted to the model's window (instruction-budget.ts): shown, never silent.
          const fit = [...execution.events].reverse().find((event) => event.target === "INSTRUCTION_BUDGET")?.detail;
          const from = fit ? /from=(\d+)/u.exec(String(fit))?.[1] : undefined;
          return from ? { instructionsTrimmedFrom: Number(from) } : {};
        })()
      },
      audit: {
        result: completeness.result,
        eventCount: completeness.eventCount,
        closed: audit.isClosed,
        reads: resourceReadOrigins(audit.events),
        missing: [...completeness.missing],
        violations: [...completeness.violations],
        blockedEvents: audit.events
          .filter((event) => event.status === "BLOCKED")
          .slice(0, 12)
          .map((event) => {
            const code = [event.detail?.error, event.detail?.reason, event.detail?.decision]
              .find((value) => typeof value === "string" && value.trim());
            return `${event.type}: ${event.target.slice(0, 120)}${code ? ` — ${String(code).slice(0, 160)}` : ""}`;
          })
      },
      workflow: {
        id: execution.workflowPlan.id,
        result:
          workflowResourcesBlocked ||
          workflowOutputBlocked ||
          guideOutputBlocked ||
          reportBlueprintBlocked ||
          finalization.result !== "PASS" ||
          gateIBlocked
            ? "BLOCKED"
            : "PASS",
        requiredResources: workflowReads.required,
        missingResources: workflowReads.missing,
        // Presentable with warnings (user 2026-11-17: "blokady zdejmować, dać tylko ostrzeżenia, a na koniec
        // sekwencji generować pismo"): a soft gate (citations, finalization, a missing part of the output,
        // the guide's step) closes the step with its warnings shown; only a structural block stops it —
        // the workflow's own files not read, no corpus, a report without its blueprint, a critical Gate I
        // check (router first, core resources, required modules, workflow resources, output contract).
        ...(!workflowResourcesBlocked &&
        !reportBlueprintBlocked &&
        !corpusBlocked &&
        !criticalGateIBlocked &&
        (workflowOutputBlocked || guideOutputBlocked || finalization.result !== "PASS" || gateIBlocked)
          ? { markedDraftOnly: true }
          : {}),
        ...(() => {
          // The worst of the last round's reviewers: the last one alone hid a STOP of the judge or the red team.
          const verdict = lastReviewVerdict(independentReview?.auditEvents() ?? []);
          return verdict ? { peerVerdict: verdict } : {};
        })()
      },
      gateI,
      gateIWorkflowContract:
        gateIWorkflowContractReport,
      gateITurn
    };

    Object.defineProperty(
      response,
      SESSION_EXECUTION_INTERNAL,
      {
        value: {
          verificationRecords: verificationRecords.map((record) => ({ ...record })),
          caseFileNumbers: ledger.caseFileNumbers(),
          caseReferences: ledger.caseReferences(),
          caseDates: ledger.sourcedCaseDates(),
          factAmounts: ledger.factAmountKeys(),
          ...(turnLookups.length ? { lookups: turnLookups } : {}),
          figures: turnFigures({
            answer: presentedText,
            given: [latestUserTurn(request.query), ...attachments.map((attachment) => attachment.chunks.map((chunk) => chunk.text).join("\n"))],
            confirmed: new Set(ledger.factAmountKeys()),
            originOf: (key) => ledger.amountOrigin(key),
            at: new Date().toISOString()
          }),
          ...(answerLetterText(presentedText) ? { openFields: openFields(answerLetterText(presentedText)!) } : {}),
          ...(contractEdits
            ? { contractEdits: contractEdits.edits.map((edit) => ({ from: restoreWithReport(edit.from, chatPrivacyVault).text, to: restoreWithReport(edit.to, chatPrivacyVault).text })) }
            : {}),
          auditEvents: audit.events.map((event) => ({
            ...event,
            ...(event.detail ? { detail: { ...event.detail } } : {})
          })),
          // Own-key documents by prefix (D01 = [0]); shared-key ones have none.
          documentAliasDocumentIds:
            aliasRegistry.documentIds()
        } satisfies SessionExecutionInternalState,
        enumerable: false,
        configurable: false,
        writable: false
      }
    );

    return response;
  }
}

/**
 * A local model writes the skill's closing note and the shared disclaimer one after the other
 * ("⚖️ To wyjaśnienie…", "⚖️ Ważna informacja: …"): the last one, the full disclaimer, stays.
 * A "⚖️" block runs to a blank line or the next "⚖️" line.
 */
export function withOneClosingDisclaimer(text: string): string {
  const lines = text.split("\n");
  const blocks: Array<[number, number]> = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\s*⚖️/u.test(lines[index]!)) continue;
    let end = index + 1;
    while (end < lines.length && lines[end]!.trim() && !/^\s*⚖️/u.test(lines[end]!)) end += 1;
    blocks.push([index, end]);
    index = end - 1;
  }
  // A plain sentence of the model's own saying the same right before the full disclaimer (LawBenchmark run, 2026-12-31).
  const last = blocks.at(-1);
  if (last && lines.slice(last[0]).join(" ").length > 200) {
    let at = last[0] - 1;
    // The application's own notes may stand between the two.
    while (at >= 0 && /^\s*(?:(?:-{3,}|\*{3,})?\s*$|⚠️\s*Kontrola aplikacji:|>\s*Prace legislacyjne:)/u.test(lines[at]!)) at -= 1;
    const own = lines[at] ?? "";
    if (at >= 0 && !(lines[at - 1] ?? "").trim() && own.length < 320 && /^\W*(?:\p{L}+\s+){0,3}(?:odpowiedź|informacja|informacje|analiza|opracowanie|materiał|treść|zastrzeżenie)(?!\p{L})/iu.test(own) &&
      /charakter\p{L}*\s+(?:\p{L}+\s+)?(?:informacyjn|ogóln|edukacyjn|pogląd)|nie\s+(?:zastępuj|stanowi)/iu.test(own) && /porad|adwokat|radc|prawnik/iu.test(own)) blocks.splice(-1, 0, [at, at + 1]);
  }
  if (blocks.length < 2) return text;
  const dropped = new Set(blocks.slice(0, -1).flatMap(([from, to]) => Array.from({ length: to - from }, (_, offset) => from + offset)));
  return lines.filter((_, index) => !dropped.has(index)).join("\n");
}

/** The router's rule sections, for a step whose route and stage the application set. */
export function routerRulesOnly(skill: string): string {
  // KROK 2 stays (the application collapses it to its reference line), KROK 5–6 in full: the
  // end-to-end sequence is part of the router's mandatory core in the mechanical mode.
  const keep = /^## (?:ŁADOWANE ZAWSZE|PREFERENCJE UŻYTKOWNIKA|KROK 2|KROK 5|REGUŁY NADRZĘDNE|SELF-CHECK)/u;
  // A section's "<!-- lex:wykonuje-aplikacja: … -->" marker stands on the line above its heading.
  const parts = skill.split(/(?<!-->)\n(?=(?:<!--[^\n]*-->\n)?## )/u);
  const kept = parts.filter((part, index) => index === 0 || keep.test(part.replace(/^<!--[^\n]*-->\n/u, "")));
  return `${kept.join("\n")}\n\n> Pominięte w kroku potoku (wykonuje aplikacja): sekwencja główna, adapter runtime, widgety, pokrycie dziedzinowe.`;
}

/** Task 10B: the resources read in the turn and who read them (the first read of each counts). */
export function resourceReadOrigins(events: ReadonlyArray<{ type: string; target: string; status: string; detail?: Record<string, unknown> }>): Array<{ resource: string; by: "APLIKACJA" | "MODEL" }> {
  const seen = new Map<string, "APLIKACJA" | "MODEL">();
  for (const event of events) {
    if (event.type !== "resource_read" || event.status !== "OK" || seen.has(event.target)) continue;
    const detail = JSON.stringify(event.detail ?? {});
    seen.set(event.target, /runtime-preload/u.test(detail) ? "APLIKACJA" : "MODEL");
  }
  return [...seen].map(([resource, by]) => ({ resource, by }));
}

/** The latest message when it is a document pasted in (a protocol, a letter, a contract), not a question. */
export function pastedCaseDocument(text: string): { documentId: string; label: string; text: string } | null {
  // The chosen skills' header the interface puts before the first message is not the user's text.
  const body = text.replace(/^__LEX_SKILLS_V1__ [^\n]*\n/u, "").trim();
  if (body.length < 400 || !/\[PII:PERSON:\d{4}/u.test(body)) return null;
  // An order with its data in one paragraph ("Przygotuj wezwanie do zapłaty …, pożyczkodawca: …") is no document: its
  // own words came back as "case files" cited at every date of the letter (live 2026-12-29).
  if (body.length < 1_500 && !/\n/u.test(body) && /^(?:proszę\s+(?:o\s+)?)?(?:przygotuj|przygotowa|napisz|napisa|sporządź|sporządz|zredaguj|zredagowa|stwórz|utwórz|wygeneruj|opracuj|zrób)/iu.test(body)) return null;
  const kind = classifyDocument({ text: body, images: 0 });
  if (kind.category === "INNE" && body.length < 1_500) return null;
  const documentId = `message:${createHash("sha256").update(body).digest("hex").slice(0, 16)}`;
  return { documentId, label: kind.category === "INNE" ? "tekst wklejony w czacie" : `${kind.label}, tekst wklejony w czacie`, text: body };
}

/**
 * The case's files with the documents pasted into its chat (case memory): listed, searched and read like
 * a one-part file, under the case key (user 2026-12-21: a matrix fact of a pasted protocol is read again).
 */
export function withPastedCaseFiles(access: CaseFileAccess, store: NonNullable<SessionExecutionRequest["casePastedStore"]>): CaseFileAccess {
  const pasted = async () => {
    try {
      return await store.list();
    } catch {
      return [];
    }
  };
  const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("pl").replace(/ł/gu, "l");
  return {
    ...access,
    caseId: access.caseId,
    listDocuments: async () => [...(await access.listDocuments()), ...(await pasted()).map((document) => ({ documentId: document.documentId, totalPages: 1, chunks: 1 }))],
    search: async (query, limit) => {
      const words = [...new Set(fold(query).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4))];
      const own = (await pasted())
        .map((document) => ({ document, score: words.filter((word) => fold(document.text).includes(word)).length / Math.max(1, words.length) }))
        .filter((item) => item.score > 0)
        .map((item) => ({ caseId: access.caseId, documentId: item.document.documentId, chunkIndex: 0, pageStart: 1, pageEnd: 1, score: item.score, text: item.document.text }));
      return [...(await access.search(query, limit)), ...own].sort((a, b) => b.score - a.score).slice(0, limit);
    },
    readChunks: async (documentId, chunkIndices) => {
      if (!documentId.startsWith("message:")) return access.readChunks(documentId, chunkIndices);
      const document = (await pasted()).find((item) => item.documentId === documentId);
      if (!document) throw new Error("CASE_FILE_NOT_FOUND");
      return { totalPages: 1, chunks: chunkIndices.includes(0) ? [{ index: 0, pageStart: 1, pageEnd: 1, text: document.text }] : [] };
    },
    sharedKey: (documentId) => documentId.startsWith("message:") || access.sharedKey(documentId)
  };
}
