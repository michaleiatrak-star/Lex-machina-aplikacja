import { currentLocale } from "./i18n";
import type { ChatWidget, RestorationMark } from "./app/services/workspace-client.js";

export type ProviderId = "openai" | "anthropic" | "xai" | "google" | "deepseek";

export type AuthStatusResponse = {
  initialized: boolean;
  requiresBootstrap: boolean;
  temporaryAdminCredentialsActive: boolean;
  /** This build has the author's key: a reset with the author's help can be asked for. */
  authorRecovery?: boolean;
};

/** The account from the first start still on its publicly known password: only the password change is open. */
export function publicFirstPassword(user: { loginName: string; passwordSetupPending?: boolean } | undefined): boolean {
  return user?.passwordSetupPending === true && user.loginName.toLowerCase() === "admin";
}

export type AccountKind = "PROFESSIONAL" | "INDIVIDUAL";

export type AuthenticatedUser = {
  userId: string;
  loginName: string;
  displayName: string;
  appRole: "ADMIN" | "USER";
  // INDIVIDUAL: a private person's chat only (automatic mode, conversations instead of cases).
  accountKind?: AccountKind;
  // Contact e-mail set in the account dialog (server mode: the login is the e-mail).
  email?: string;
  status: "ACTIVE" | "DISABLED";
  passwordSetupPending?: boolean;
  // One-time password from the administrator: the user must set their own before anything else.
  passwordChangeRequired?: boolean;
  createdAt: string;
  lastLoginAt?: string;
};

export type AdminUsersResponse = {
  users: AuthenticatedUser[];
};

export type DeletedUserResponse = {
  userId: string;
  deletedAt: string;
};

export type AuthSessionInfo = {
  sessionId: string;
  userId: string;
  createdAt: string;
  lastActivityAt: string;
  lastFullAuthenticationAt: string;
  idleExpiresAt: string;
  overallExpiresAt: string;
};

export type AuthSuccessResponse = {
  user: AuthenticatedUser;
  session: AuthSessionInfo;
  sessionToken?: string;
  recoveryCode?: string;
};

export type AuthMeResponse = {
  user: AuthenticatedUser;
  session: AuthSessionInfo;
};

export type SupportCapability =
  | "DIAGNOSTICS"
  | "ACCOUNT_READ"
  | "UPDATE_READ";

export type SupportSessionInfo = {
  sessionId: string;
  role: "SERVICE";
  installationId: string;
  capabilities: SupportCapability[];
  ticket: string;
  approvedByUserId: string;
  activatedAt: string;
  expiresAt: string;
};

export type SupportStatusResponse = {
  installationId: string;
  roleModel:
    ["SERVICE", "ADMIN", "USER"];
  configured: boolean;
  nativeIdentityReady: boolean;
  vendorKeyId?: string;
  activeSessions: number;
};

export type SupportChallengeResponse = {
  installationId: string;
  challengePublicKey: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  challengeSignature: string;
  challengeProofAlgorithm?: "Ed25519";
};

export type SignedSupportEntitlement = {
  keyId: string;
  entitlement: {
    version: 1;
    installationId: string;
    challengePublicKey: string;
    nonce: string;
    challengeSignature: string;
    capabilities:
      SupportCapability[];
    issuedAt: string;
    expiresAt: string;
    ticket: string;
  };
  signature: string;
};

export type RecoveryCodeResponse = {
  recoveryCode: string;
  createdAt: string;
};

export type AuthRecoveryResponse =
  AuthSuccessResponse & {
    recoveryCode: string;
  };

export type PiiKind =
  | "PESEL"
  | "NIP"
  | "REGON"
  | "IBAN"
  | "EMAIL"
  | "PHONE"
  | "PERSON"
  | "ADDRESS"
  | "ID_CARD"
  | "PASSPORT"
  | "KRS"
  | "LAND_REGISTRY"
  | "BIRTH_DATE"
  | "VEHICLE_PLATE"
  | "VIN"
  | "POLICY_NUMBER"
  | "BAR_NUMBER"
  | "PAYMENT_CARD"
  | "NETWORK_ID"
  | "GEO_POSITION"
  | "SECRET"
  | "CUSTOM"
  // The user's mark of a firm name (a firm token on the runtime side).
  | "FIRM";

export type PrivacyAction =
  | "PSEUDONYMIZE"
  | "KEEP"
  | "LABEL";

export type PagePrivacyDirective = {
  page: number;
  start: number;
  end: number;
  action: PrivacyAction;
  kind?: PiiKind;
  label?: string;
};

export type CaseRole =
  | "OWNER"
  | "EDITOR"
  | "ANALYST"
  | "VIEWER";

// The user's role in a case as the interface names it.
export const CASE_ROLE_LABEL: Record<CaseRole, string> = {
  OWNER: "właściciel",
  EDITOR: "edycja",
  ANALYST: "analiza",
  VIEWER: "podgląd"
};

export type CaseKind =
  | "MATTER"
  | "FIRM_KNOWLEDGE";

export type CaseResponse = {
  caseId: string;
  caseKind: CaseKind;
  displayName?: string;
  createdAt: string;
  updatedAt?: string;
  createdByUserId?: string;
  keyVersion?: number;
  role?: CaseRole;
  canReidentify?: boolean;
  archivedAt?: string;
};

export type CaseListItem = {
  caseId: string;
  caseKind: CaseKind;
  displayName?: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  keyVersion: number;
  role: CaseRole;
  canReidentify: boolean;
  archivedAt?: string;
};

export type CaseListResponse = {
  cases: CaseListItem[];
};

export type CaseScheduleKind =
  | "CLIENT_MEETING"
  | "COURT_HEARING"
  | "DEADLINE"
  | "OTHER";

export type CaseScheduleEvent = {
  eventId: string;
  kind: CaseScheduleKind;
  title: string;
  startsAt: string;
  location?: string;
  notes?: string;
  createdAt: string;
  createdByUserId: string;
};

export type CaseScheduleResponse = {
  events: CaseScheduleEvent[];
};

export type UpcomingCaseEvent = CaseScheduleEvent & {
  caseId: string;
  caseDisplayName?: string;
};

export type CaseContactKind = "PERSON" | "ORGANIZATION";

export type CaseContact = {
  contactId: string;
  kind: CaseContactKind;
  name: string;
  role?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  createdAt: string;
  createdByUserId: string;
};

export type CaseContactInput = {
  kind: CaseContactKind;
  name: string;
  role?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
};

export type CaseAccessEntry = {
  user: AuthenticatedUser;
  role: CaseRole;
  canReidentify: boolean;
  grantedByUserId: string;
  grantedAt: string;
  keyVersion: number;
};

export type CaseAccessResponse = {
  access: CaseAccessEntry[];
};

export type CaseAccessCandidatesResponse = {
  users: AuthenticatedUser[];
};

export type FirmKnowledgeWorkspaceResponse = {
  workspace: CaseListItem | null;
};

export type CaseKnowledgeHit = {
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  score: number;
  text: string;
};

export type CaseKnowledgeSearchResponse = {
  caseId: string;
  caseKind: CaseKind;
  hits: CaseKnowledgeHit[];
};

export type StoredArchiveEntry = {
  relativePath: string;
  compressedBytes: number;
  uncompressedBytes: number;
  sha256: string;
  mediaType: string | null;
  processable: boolean;
};

export type StoredUploadResponse = {
  caseId: string;
  uploadId: string;
  filename: string;
  mediaType: string;
  sha256: string;
  bytes: number;
  storedAt: string;
  archive: boolean;
  extracted: StoredArchiveEntry[];
  processing?: {
    documentId: string;
    complete: true;
    totalPages: number;
    digitalPages: number;
    ocrPages: number;
    blankPages: number;
    chunkIndices: number[];
    // false: processed without anonymization (plain text, no key).
    anonymized?: boolean;
    // Every page in clear by the user's choice: alone in the case, it turns the anonymization off.
    clearText?: boolean;
    // On the case's shared key (one symbol per person across the case).
    sharedKey?: boolean;
    // false: not confirmed after a preview; never sent to a model outside the computer.
    reviewed?: boolean;
    shareableMaskedText?: boolean;
  };
};

export function joinSharedKey(
  caseId: string,
  documentId: string
): Promise<AnonymizedVersion & { remapped: number }> {
  return json(`/api/cases/${caseId}/documents/${documentId}/join-shared-key`, { method: "POST" });
}

/** Directives that keep every page as written: OCR/text only, no key. */
export function keepAllDirectives(review: DocumentReviewResponse): PagePrivacyDirective[] {
  return review.pages
    .filter((page) => page.text.length > 0)
    .map((page) => ({ page: page.page, start: 0, end: page.text.length, action: "KEEP" as const }));
}

export type CaseFilesResponse = {
  caseId: string;
  uploads: StoredUploadResponse[];
};

export type SharedTemplateManifest = {
  templateId: string;
  scope: "FIRM_SHARED";
  filename: string;
  mediaType:
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    | "application/vnd.oasis.opendocument.text";
  sha256: string;
  bytes: number;
  createdAt: string;
  createdByUserId: string;
  generationReady: false;
  // Set by the firm: document kind and default for that kind.
  role?: { kind: TemplateKindId; isDefault: boolean };
};

// Same list as the runtime's TEMPLATE_KINDS (template-roles.ts).
export const TEMPLATE_KINDS = [
  ["pozew", "Pozew"],
  ["apelacja", "Apelacja"],
  ["zazalenie", "Zażalenie"],
  ["sprzeciw", "Sprzeciw / zarzuty"],
  ["odpowiedz_na_pozew", "Odpowiedź na pozew"],
  ["wniosek", "Wniosek / pismo procesowe"],
  ["wezwanie", "Wezwanie"],
  ["pismo", "Pismo / list"],
  ["umowa", "Umowa"],
  ["regulamin", "Regulamin"],
  ["opinia", "Opinia prawna"],
  ["pelnomocnictwo", "Pełnomocnictwo"],
  ["inne", "Inny dokument"]
] as const;
export type TemplateKindId = (typeof TEMPLATE_KINDS)[number][0];

export function setSharedTemplateRole(
  templateId: string,
  role: { kind: TemplateKindId; isDefault: boolean } | null
): Promise<SharedTemplateListResponse> {
  return json<SharedTemplateListResponse>(`/api/shared/templates/${encodeURIComponent(templateId)}/role`, {
    method: "PUT",
    body: JSON.stringify({ role })
  });
}

export type SharedTemplateListResponse = {
  templates: SharedTemplateManifest[];
};

export type LegalDocumentFormat =
  | "docx"
  | "odt";

export type LegalDocumentType =
  | "pleading"
  | "contract"
  | "opinion"
  | "letter"
  | "report"
  | "other";

export type LegalStyleProfile =
  | "lex-classic-clean-v1"
  | "lex-light-legal-design-v1"
  | "lex-classic-tnr-v1"
  | "lex-office-tnr-v1";

export type StoredCaseArtifact = {
  schemaVersion: 1;
  caseId: string;
  artifactId: string;
  filename: string;
  mediaType: string;
  sha256: string;
  bytes: number;
  createdAt: string;
  createdByUserId?: string;
  sensitivity:
    | "PROTECTED"
    | "CLEAR_PII";
  storage:
    "ENCRYPTED_LME1";
};

export type GeneratedDocumentResponse = {
  sessionId: string;
  artifact:
    StoredCaseArtifact;
  format:
    LegalDocumentFormat;
  tokenizedSha256?: string;
  vaultGeneration?: number;
  sha256?: string;
  aliasesUsed: string[];
  deanonymizationKeyBound?: boolean;
  readyForDownload?: boolean;
  /** A pleading of the case's pipeline: a DRAFT keeps its symbols until the pipeline is FINAL. */
  processDocumentStatus?: "DRAFT" | "FINAL";
  // The document came back with the case's data at once (no password); the placeholder
  // version stays in the case files.
  deanonymized?: {
    tokenizedArtifactId: string;
    replacements: number;
    restorations?: Array<{ status: string }>;
  };
  // Fields left in square brackets, missing title or signature.
  warnings?: string[];
  // The firm's DOCX template (letterhead) put around the generated body, or why not.
  letterhead?:
    | { applied: true; headers: number; footers: number; images: number; layout?: "model"; layoutError?: string }
    | { applied: false; reason: string };
  downloadTicket?: {
    ticketId: string;
    caseId: string;
    artifactId: string;
    finalSha256: string;
    expiresAt: string;
    remainingUses:
      0 | 1;
  };
  templateProfile?: {
    templateId: string;
    sourceFormat:
      LegalDocumentFormat;
    styleProfile:
      LegalStyleProfile;
    sourceSha256: string;
  };
};

export type DeanonymizationIntentResponse = {
  intent: {
    intentId: string;
    caseId: string;
    artifactId: string;
    artifactFormat:
      LegalDocumentFormat;
    expiresAt: string;
    status:
      | "PENDING"
      | "AUTHORIZED"
      | "CONSUMED"
      | "REVOKED"
      | "EXPIRED";
  };
};

export type DeanonymizationReauthorizationResponse = {
  grant: {
    grantId: string;
    intentId: string;
    caseId: string;
    artifactId: string;
    artifactFormat:
      LegalDocumentFormat;
    expiresAt: string;
  };
  session:
    AuthSessionInfo;
};

/** An alias used in a generated document, as it will be restored. */
export type DocumentRestoration = {
  alias: string;
  kind: string;
  case?: string;
  text: string;
  source: string;
  confidence: number;
  status: string;
  canonical?: string;
  gender?: "m1" | "f";
  caseMissing?: boolean;
  // A verb or role word next to the symbol disagrees with the key's gender or number.
  agreement?: string;
  occurrences: number;
};

export type DeanonymizationPreview = {
  text: string;
  restorations: DocumentRestoration[];
  marks: Array<{ start: number; end: number; alias: string }>;
};

export function previewDeanonymization(
  grantId: string
): Promise<DeanonymizationPreview> {
  return json<DeanonymizationPreview>(
    "/api/deanonymization/preview",
    {
      method: "POST",
      body: JSON.stringify({ grantId })
    }
  );
}

/** "Zapisz formę": remember how a name inflects on this computer. */
export async function saveNameForm(correction: {
  canonical: string;
  gender: "m1" | "f";
  case: string;
  text: string;
}): Promise<void> {
  const response = await fetch(`${apiBase()}/api/privacy/name-forms`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...authorizationHeaders()
    },
    body: JSON.stringify(correction)
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error || `HTTP_${response.status}`);
  }
}

export type FinalizedDocumentResponse = {
  artifact:
    StoredCaseArtifact;
  format:
    LegalDocumentFormat;
  sha256: string;
  replacements: number;
  deanonymizationBasis:
    "PRIVACY_VAULT_KEY";
  keyBindingVerified:
    boolean;
  restorations?: DocumentRestoration[];
  downloadTicket?: {
    ticketId: string;
    caseId: string;
    artifactId: string;
    finalSha256: string;
    expiresAt: string;
    remainingUses:
      0 | 1;
  };
};

export type CaseTemplateListResponse = {
  caseId: string;
  scope: "FIRM_SHARED";
  templates: SharedTemplateManifest[];
};

export type DocumentReviewResponse = {
  documentId: string;
  mediaType:
    | "application/pdf"
    | "image/jpeg"
    | "image/png"
    | "image/webp"
    | "image/tiff"
    | "image/heic"
    | "text/plain"
    | "text/markdown"
    | "text/csv"
    | "text/tab-separated-values"
    | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    | "application/vnd.oasis.opendocument.text"
    | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    | "application/vnd.ms-excel.sheet.macroenabled.12";
  complete: true;
  totalPages: number;
  pages: Array<{
    page: number;
    text: string;
    source: "DIGITAL" | "OCR" | "BLANK";
    confidence?: number;
    engine?: string;
    // OCR words fixed: spaces restored, and by the local model.
    corrections?: Array<{ line: number; from: string; to: string }>;
    // Lines to check against the scan (handwriting, stamps, doubtful reading).
    review?: Array<{ line: number; text: string; score?: number; reason: "LOW_CONFIDENCE" | "UNKNOWN_WORDS" | "GARBLED" | "STAMP" | "LAYER_MISMATCH" }>;
    // The user corrected this page's text by hand.
    editedByUser?: boolean;
    // OCR read with low certainty: to check against the scan.
    lowConfidence?: true;
    // A photo the OCR read no text from: the user sees the picture and types or re-reads the text.
    unread?: true;
  }>;
  // The local vision model can read a low-certainty page again.
  visionReread?: true;
  // Local recognizers down during the detection (Morfeusz, Stanza): their finds may be missing.
  recognizerWarnings?: Array<{ name: string; reason: string }>;
  // Health data (art. 9 RODO), not masked unless the user masks them.
  healthData?: Array<{ page: number; start: number; end: number }>;
  suggestions: Array<{
    page: number;
    start: number;
    end: number;
    kind: PiiKind;
    // A firm's name, from a public register (VAT white list, KRS) or from the text.
    firm?: "REGISTRY" | "TEXT";
    // The local model read it as no person ("słowo pospolite"); masked until the user unmasks it.
    aiNotPerson?: string;
    // Masked as a known person's surname, but the word may be a common noun: the user decides.
    uncertain?: string;
  }>;
};

/** What reached the model for one document of a sent message. */
export type DocumentDelivery = {
  documentId: string;
  title?: string;
  sourceScope?: "MANUAL" | "CASE_KNOWLEDGE" | "FIRM_KNOWLEDGE" | "FIRM_TEMPLATE";
  chunks: number;
  fullChunks: number;
  digestChunks: number;
  status: "FULL" | "PARTIAL" | "DIGEST" | "OMITTED";
  totalPages?: number;
  pagesSent?: number;
};

export type DocumentFitResponse = {
  limit: number;
  local: boolean;
  count: number;
  estimate: {
    modelContextTokens: number;
    budgetTokens: number;
    neededTokens: number;
    fits: boolean;
    documents: Array<{ documentId: string; title?: string; tokens: number }>;
  } | null;
};

/** Whether the picked files fit the chosen model, checked before sending. */
export function checkDocumentFit(input: {
  provider: ProviderId;
  model: string;
  attachments: DocumentAttachmentSelection[];
  firmTemplates: string[];
}): Promise<DocumentFitResponse> {
  return json<DocumentFitResponse>("/api/sessions/document-fit", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export type DocumentAttachmentSelection = {
  caseId: string;
  documentId: string;
  chunkIndices: number[];
};

export type DocumentIngestionResponse = {
  documentId: string;
  mediaType: DocumentReviewResponse["mediaType"];
  complete: true;
  totalPages: number;
  digitalPages: number;
  ocrPages: number;
  blankPages: number;
  sourceChars: number;
  pseudonymizedChars: number;
  chunks: Array<{
    index: number;
    pageStart: number;
    pageEnd: number;
    text: string;
  }>;
  privacy: {
    findings: number;
    counts: Partial<Record<PiiKind, number>>;
    manualPseudonymizations: number;
    keptRanges: number;
    annotations: Array<{
      page: number;
      start: number;
      end: number;
      label: string;
    }>;
    reversibleLocally: true;
  };
};

export type HealthResponse = {
  status: "ok";
  service: string;
  localOnly: boolean;
};

export type RouteListResponse = {
  jurisdiction: "PL";
  primarySkills: string[];
};

export type RouteValidationResponse = {
  valid: boolean;
  primarySkill: string;
  reason?: string;
};

export type ModelDescriptor = {
  provider: ProviderId;
  id: string;
  displayName: string;
  selectable: boolean;
  compatibilityReason?: string;
  createdAt?: string;
  ownedBy?: string;
  contextWindow?: number;
  nativeContextWindow?: number;
  contextMode?:
    | "NATIVE_OR_REDUCED"
    | "YARN_EXTENDED";
  inputModalities?: string[];
  outputModalities?: string[];
  capabilities?: string[];
};

export type ModelsResponse = {
  provider: ProviderId;
  models: ModelDescriptor[];
};

export type LocalModelDescriptor = {
  provider: "local";
  id: string;
  displayName: string;
  selectable: true;
  contextWindow: number;
  nativeContextWindow: number;
  minimumContextWindow: number;
  maximumContextWindow: number;
  configuredContextWindow?: number;
  contextMode:
    | "NATIVE_OR_REDUCED"
    | "YARN_EXTENDED";
  quantization: string;
  license: string;
  source: string;
  localOnly: true;
  installed: boolean;
  // A newer Bielik from the publisher's repository, or one trained here.
  instance?: { origin: "HF_SPEAKLEASH" | "LEX_TRAINED"; repository: string; revision: string; sizeBytes: number };
};

export type LocalModelsResponse = {
  provider: "local";
  models: LocalModelDescriptor[];
  runtime: {
    configured: boolean;
    selectedModelId: string | null;
    activeModelId: string | null;
    state:
      | "STOPPED"
      | "PROVISIONING"
      | "STARTING"
      | "READY";
  };
};

export type ProviderConfigurationStatus = {
  provider: ProviderId;
  configured: boolean;
};

export type ProviderCredentialPersistence =
  | "PROCESS_MEMORY"
  | "OS_KEYRING";

export type ProviderCredentialMutationResponse = {
  provider: ProviderId;
  storage: "PROCESS_MEMORY";
  configured?: boolean;
  cleared?: boolean;
};

export type ProviderStatusResponse = {
  providers: ProviderConfigurationStatus[];
};

export type ProviderAccountSessionStatus = {
  provider: ProviderId;
  command: string;
  installed: boolean;
  authenticated: boolean;
  installHint: string;
  resumeMode:
    | "LAST_OR_NEW"
    | "LEX_CONTEXT_ONLY";
  oauthTokenConfigured?: boolean;
  managedClientInstalled?: boolean;
  // Google: Antigravity CLI (personal accounts) or Gemini CLI (Code Assist, organisation accounts).
  accountClient?: GoogleAccountClient;
  // The installed client cannot start: Grok on Linux without bubblewrap.
  problem?: "SANDBOX_MISSING";
};

export type GoogleAccountClient = "antigravity" | "gemini-cli";

export type ProviderAccountStatusResponse = {
  providers: ProviderAccountSessionStatus[];
};

export type GuideSessionState = {
  schemaVersion: 1;
  sessionId: string;
  revision: number;
  audience: "LAIK" | "PRAWNIK";
  interactionMode:
    | "PROWADZENIE"
    | "QA"
    | "MENU";
  rawAnalysis: boolean;
  step:
    | "FAZA0"
    | "A"
    | "B"
    | "C"
    | "D"
    | "E"
    | "F"
    | "G"
    | "H"
    | "I"
    | "M"
    | "Q";
  guidedQuestionIndex:
    0 | 1 | 2 | 3;
  pendingIrreversibleAction:
    | {
        actionId: string;
        warningAcknowledged:
          boolean;
      }
    | null;
  createdAt: string;
  updatedAt: string;
};

export type GuideTransition =
  | {
      type: "SET_AUDIENCE";
      audience:
        "LAIK" | "PRAWNIK";
    }
  | {
      type:
        "SET_INTERACTION_MODE";
      mode:
        | "PROWADZENIE"
        | "QA"
        | "MENU";
    }
  | {
      type:
        "SET_RAW_ANALYSIS";
      enabled: boolean;
    }
  | {
      type: "MOVE_STEP";
      step:
        GuideSessionState["step"];
    }
  | {
      type:
        "ADVANCE_GUIDED_QUESTION";
    }
  | {
      type:
        | "BEGIN_IRREVERSIBLE_ACTION"
        | "ACKNOWLEDGE_IRREVERSIBLE_WARNING"
        | "CLEAR_IRREVERSIBLE_ACTION";
      actionId: string;
    };

export type UpdateStatusResponse = {
  currentVersion: string;
  status:
    | "NO_RELEASE"
    | "UP_TO_DATE"
    | "AVAILABLE"
    | "UNAVAILABLE";
  checkedAt: string;
  latestVersion?: string;
  releaseUrl?: string;
  releaseName?: string;
  publishedAt?: string;
  // The last update that did not install (Windows update runner's journal).
  lastAttempt?: {
    state: "REJECTED" | "ABORTED_BEFORE_INSTALL" | "ROLLED_BACK" | "ROLLBACK_FAILED" | "INTERRUPTED";
    targetVersion: string;
    lastError: string;
    at: string | null;
  };
};

export type ApplicationUpdateDownloadResponse = {
  version: string;
  token: string;
  receiptToken: string;
  filename: string;
  sha256: string;
  bytes: number;
  stagedAt: string;
  publisher:
    | {
        verification: "AUTHENTICODE";
        subject: string;
        thumbprint: string;
        productVersion: string;
      }
    | {
        verification: "UNSIGNED_ALLOWED";
        subject: null;
        thumbprint: null;
        productVersion: string;
        warning:
          "TEMPORARY_UNSIGNED_UPDATE_ALLOWED";
      };
};

export type SkillUpdateStatusResponse = {
  currentVersion: string;
  status: "UP_TO_DATE" | "AVAILABLE" | "UNAVAILABLE";
  latestVersion?: string;
  checkedAt: string;
  bundleReady: boolean;
  verificationReady: boolean;
  signatureMode:
    | "SIGNED_REQUIRED"
    | "UNSIGNED_ALLOWED";
  blockedReason?:
    | "INDEX_MISSING"
    | "SIGNED_INDEX_MISSING"
    | "SIGNER_POLICY_MISSING";
  unavailableReason?: string;
  repository?: string;
};

export type SkillUpdateApplyResponse = {
  previousVersion: string;
  installedVersion: string;
  installedAt: string;
  restartRequired: true;
  skillRoot: string;
};



export type BlockedReference = {
  claim: string;
  kind: "statute" | "journal" | "case" | "interpretation" | "amount";
  line: number;
  status: string;
};

export type AuxiliarySourceItem = {
  claim?: string;
  sourceUrl: string;
  sourceTier:
    | "R2B"
    | "R3";
  classification:
    | "KNOWN_DOMAIN"
    | "CONSERVATIVE_R3";
  classificationBasis: string;
  crossCheckStatus:
    | "NOT_REQUIRED"
    | "PENDING"
    | "CONFIRMED_R1_R2A"
    | "CONFLICT"
    | "UNAVAILABLE";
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

export type EvidenceItem = {
  claim: string;
  kind: "statute" | "journal" | "case" | "deadline" | "amount" | "interpretation";
  status: "VERIFIED" | "SUPPORTED" | "UNVERIFIED";
  sourceUrl?: string;
  // sourceUrl z kotwicą do artykułu/jednostki, gdy runtime ją ustalił.
  sourceAnchorUrl?: string;
  sourceTier?: "R1" | "R2A" | "R2B" | "R3";
  fetchedAt: string;
  // Przepis powołany tylko w bloku bramki (np. sąsiedni z WYJ-GATE S1).
  role?: "gate";
  verificationMethod?:
    | "web_fetch"
    | "web_fetch_pdf"
    | "web_search"
    | "mcp_call"
    | "provider_tool"
    | "file_read";
  temporalMode?: "CURRENT" | "HISTORICAL";
  asOf?: string;
  sourceFormat?: "TEXT" | "PDF";
  caseScope?:
    | "FULL_TEXT"
    | "EXACT_QUOTE"
    | "PROPOSITION_SUPPORT";
  caseSignature?: string;
  evidenceHash?: string;
  supportQuoteHash?: string;
  // Fragment orzeczenia sprawdzony w oficjalnym tekście (zaznaczany w podglądzie).
  passage?: string;
};

export type MandatoryPathStep = {
  layer: "ROUTER" | "SKILL" | "VERIFICATION" | "HARD_GATE";
  id: string;
  label: string;
  requirement: "CORE" | "TRIGGERED" | "CONDITIONAL";
  status: "MET" | "MISSING" | "NOT_TRIGGERED" | "NOT_EVALUATED";
  by?: "APLIKACJA" | "MODEL";
  evidence: string;
};

export type MandatoryPathView = {
  source: string;
  profile: "LEKKI" | "PELNY";
  complete: boolean;
  degraded: boolean;
  steps: MandatoryPathStep[];
  missing: string[];
  // KROK 3A wypisany przez aplikację z audytu.
  routingTrace?: string;
};

export type QueryModeDecisionView = {
  mode: "LAIK" | "PRAWNIK";
  decision: "PRAWNIK" | "LAIK" | "POPRZEDNI" | "ODPOWIEDZ_NA_PYTANIE" | "NIEROZSTRZYGNIETY" | "KONTO_KANCELARII";
  signals: { laik: string[]; prawnik: string[]; direct: string[] };
};

/** Pages of a case document read for an answer; PARTIAL in an analysis = unfinished work. */
export type DocumentCoverageEntry = {
  documentId: string;
  title?: string;
  totalPages: number;
  pages: Array<[number, number]>;
  status: "FULL" | "PARTIAL";
};

export type AnswerCorrection = { round: "MANDATORY_PATH" | "CASE_GROUNDING" | "NO_ANSWER" | "ACT_NAME" | "QUOTE_SOURCE" | "STATUTE_CONTENT" | "DEADLINE_DATE" | "STRENGTH"; findings: string[]; removed: string[] };

export type SessionExecutionResponse = {
  sessionId: string;
  // The answer was kept as the case's timeline (case memory).
  chronologySaved?: { updatedAt: string };
  // Pages of the case's documents read this turn; documentAnalysis: the turn analysed them.
  documentCoverage?: DocumentCoverageEntry[];
  // The register D01..DN of a pleading's turn: each document's read state.
  documentRegister?: DocumentRegisterEntry[];
  documentAnalysis?: boolean;
  // What the application's correcting rounds removed from the answer, and why.
  corrections?: AnswerCorrection[];
  mandatoryPath?: MandatoryPathView;
  // The answer is itself a letter kept in the case: its file is made from it mechanically.
  // contract: this answer holds a contract; contractEdits: changes of a last reading put into the kept contract, a new file is made.
  answerDocument?: { sessionId: string; letter?: boolean; contract?: boolean; contractEdits?: number };
  // A part of a long letter written in parts: checked against its plan and the parts before it.
  longDocument?: { id: string; title: string; part: number; parts: number; ok: boolean; problems: string[]; complete: boolean; next: number | null };
  // Next skill of the pipeline (ACTIVATION-MATRIX).
  pipelineNext?: { skill: string; reason: string; choices?: Array<{ skill: string; kind: "DOCUMENT" | "ANALYSIS" | "CONTINUE"; reason: string; own?: true; steps?: { done: number; total: number; skipped: Array<{ checkpoint: string; reason?: string }>; open: string[] }; longDocumentId?: string; partial?: true }> };
  // AUTO: the executive skill the router's table chose and the application loaded.
  taskSkill?: string;
  // The firm's default template the application used (none picked).
  firmTemplateApplied?: { templateId: string; filename: string; kind: string };
  modeDecision?: QueryModeDecisionView;
  // Values restored locally into the answer, for highlighting and correction.
  restorations?: RestorationMark[];
  unresolvedTokens?: string[];
  status: "DRAFT_PRESENTABLE" | "BLOCKED";
  provider: ProviderId;
  model: string;
  modelRouting?: {
    primary: {
      provider: ProviderId;
      model: string;
    };
  };
  primarySkill: string;
  answer?: string;
  documentCitationFreshness?: {
    result: "PASS";
    checked: number;
  };
  context?: {
    strategy:
      | "MODEL_CONTEXT_WINDOW"
      | "LEGACY_CHAR_CAP";
    modelContextTokens?: number;
    reservedOutputTokens?: number;
    reservedSystemTokens?: number;
    documentBudgetTokens?: number;
    estimatedDocumentTokens: number;
    instructionChars?: number;
    instructionsTrimmedFrom?: number;
    instructionSections?: Array<{ label: string; chars: number }>;
    charsPerTokenEstimate?: number;
    selectedChunks: number;
    omittedChunks: number;
    selectedDocuments: number;
    omittedDocuments: number;
    documents?: DocumentDelivery[];
  };
  finalization: "PASS" | "DEGRADED" | "BLOCKED";
  blockedReferences: BlockedReference[];
  verification: {
    records: number;
    verified: number;
    supported: number;
    unverified: number;
  };
  evidence: EvidenceItem[];
  auxiliarySources?:
    AuxiliarySourceItem[];
  sourceVerification?: SourceVerification;
  widgets?: ChatWidget[];
  audit: {
    result: "PASS" | "BLOCKED";
    eventCount: number;
    closed: boolean;
    missing?: string[];
    violations?: string[];
    blockedEvents?: string[];
  };
  workflow?: {
    id: string;
    result: "PASS" | "BLOCKED";
    requiredResources: string[];
    missingResources: string[];
  };
  gateI?: {
    gate: string;
    result: "PASS" | "BLOCKED";
    verifiedOrSupportedRecords?: number;
    legalReferences?: number;
    caseReferences?: number;
  };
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
      stage:
        Exclude<
          ProcessPleadingStage,
          "CG_ACCEPTANCE" | "FINAL"
        >;
      checkpoint:
        ProcessPleadingCheckpoint;
      revisionAfter: number;
      status:
        | "DRAFT_PRESENTABLE"
        | "BLOCKED";
      answer?: string;
    }>;
  };
  processWorkflow?: ProcessPleadingWorkflowView;
  courtWorkflow?: CourtAnalysisWorkflowView;
  // Checkpoint workflows of a case: the next step and the closed ones.
  contractWorkflow?: { caseId: string; revision: number; mode: string; stage: string; nextCheckpoint: string | null; closedCheckpoints: string[] };
  chronologyWorkflow?: { caseId: string; revision: number; stage: string; nextCheckpoint: string | null; closedCheckpoints: string[] };
  orderedCaseWorkflow?: { awaitsDecision?: boolean; notApplicable?: string[]; workflowId: string; caseId: string; revision: number; status: string; nextCheckpoint: string | null; closedCheckpoints: string[] };
  // pisma-procesowe-v3 Test A: the user's own pleading corrected (MOD-REDAKCJA).
  taskMode?: "REDACTION";
  // The answer ends a checkpoint with a question to the user.
  waitingForUser?: boolean;
  // A workflow checkpoint left open: a step was refused for privacy or a path outside the skills
  // (any other refused step closes it as a draft, named in workflowNotices).
  checkpointHeld?: { reason: "BLOCKED_STEP"; steps: string[] };
  // The model returned no text: the answer is only the notice to send the message again.
  emptyAnswer?: true;
  // A case workflow's order no longer stops the message (runtime workflow-lane.ts): what the
  // server did instead (also at the head of the answer) and the reset it offers.
  workflowNotices?: string[];
  workflowLane?: WorkflowLane;
  // The letter skill hands the matter to the other one; the chat offers the switch.
  // The step a user's correction opened again, run in this turn.
  workflowRevision?: { workflow: string; checkpoint: string; label: string; reopened: string[] };
  skillSwitch?: import("./features/chat/skill-switch-offer.js").SkillSwitchOffer;
};

export type ProcessPleadingCheckpoint =
  | "CP-1a"
  | "CP-1b"
  | "CP-1c-skan"
  | "CP-PD"
  | "CP-FSL-D"
  | "CP-1c-macierz"
  | "CP-1c-lancuch"
  | "CP-1d-anomalie"
  | "CP-1d"
  | "CP-W1"
  | "CP-PRE-W2"
  | "CP-ATAK"
  | "CP-PODMIOT"
  | "CP-QUALITY"
  | "CP-AUDYT"
  | "CP-PEER";

export type ProcessPleadingCheckpointStatus =
  | "OPEN"
  | "PENDING_CONFIRMATION"
  | "CLOSED"
  | "NA";

export type ProcessPleadingStage =
  | "CG_ACCEPTANCE"
  | "W1"
  | "PRE_W2"
  | "W2"
  | "W3"
  | "FINAL";

export type ProcessPleadingWorkflowView = {
  caseId: string;
  mode: "CHECKPOINT" | "AUTO";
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
  // A new version of the pleading text written by this turn.
  draftWritten?: { version: number; checkpoint: ProcessPleadingCheckpoint };
};

export type ProcessPleadingWorkflowState =
  ProcessPleadingWorkflowView & {
    schemaVersion: 1;
    workflowId: "PROCESS_PLEADING_V1";
    startAccepted: boolean;
    history: Array<{
      sequence: number;
      at: string;
      type: string;
      checkpoint?: ProcessPleadingCheckpoint;
      fromStage?: ProcessPleadingStage;
      toStage?: ProcessPleadingStage;
    }>;
    createdAt: string;
    updatedAt: string;
  };

export type ProcessPleadingWorkflowResponse = {
  caseId: string;
  state: ProcessPleadingWorkflowState | null;
};

export type CourtAnalysisCheckpoint =
  | "SD_VER_COMPLETE"
  | "PASS_I_ISOLATION_CLEAN"
  | "PASS_II_SOURCES_VERIFIED"
  | "FIRST_VERIFICATION_COMPLETE"
  | "FINAL_VERIFICATION_COMPLETE"
  | "FINAL_GATE_APPROVED"
  | "FINAL_REPORT_PRESENTED"
  | "SITUATIONAL_REPORT_PRESENTED"
  | "PROCESS_PLEADING_OFFER_PRESENTED";

export type CourtAnalysisStage =
  | "EVIDENCE_SCAN"
  | "PASS_I_FACTS"
  | "PASS_II_LAW"
  | "PASS_III_ADVERSARIAL"
  | "PASS_IV_FINAL_VERIFICATION"
  | "FINAL_REPORT"
  | "SITUATIONAL_REPORT"
  | "PROCESS_PLEADING_OFFER"
  | "COMPLETE";

export type CourtAnalysisWorkflowView = {
  // The gate before the report was refused: the user decides.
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

export type ApiFailureTraceEvent = {
  sequence?: number;
  type?: string;
  target?: string;
  status?: string;
  detail?: string;
};

export type ApiFailure = {
  error: string;
  provider?: ProviderId;
  reason?: string;
  retryAfter?: string;
  description?: string;
  stage?: string;
  trace?: ApiFailureTraceEvent[];
  // Export refused: the provisions behind it, and whether a draft naming them may be saved.
  references?: ExportBlockedReference[];
  draftAvailable?: boolean;
};

export type ExportBlockedReference = {
  claim: string;
  status: string;
  line: number;
};

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryAfter?: string,
    readonly reason?: string,
    readonly description?: string,
    readonly stage?: string,
    readonly trace?: ApiFailureTraceEvent[],
    readonly references?: ExportBlockedReference[],
    readonly draftAvailable?: boolean
  ) {
    super(code);
    this.name = "ApiError";
  }
}

const DEFAULT_API_BASE = "http://127.0.0.1:4317";
const DESKTOP_API_BASE = "http://lex-api.localhost";
// Tauri serves the lex-api protocol at http://lex-api.localhost on Windows (WebView2)
// and at lex-api://localhost on macOS and Linux (WKWebView, WebKitGTK). With the
// Windows address on a Mac no request reached the runtime: the first sign-in failed
// and the admin/admin notice never showed (its status request failed too).
const DESKTOP_API_BASE_WEBKIT = "lex-api://localhost";

export function desktopApiBase(userAgent: string): string {
  return /Windows/i.test(userAgent) ? DESKTOP_API_BASE : DESKTOP_API_BASE_WEBKIT;
}

export function isDesktopShell(): boolean {
  if (
    typeof window ===
      "undefined"
  ) {
    return false;
  }
  return Boolean(
    (
      window as Window & {
        __TAURI_INTERNALS__?:
          unknown;
      }
    ).__TAURI_INTERNALS__
  );
}

let inMemorySessionToken: string | null = null;
let authenticationFailureHandler:
  (() => void) | null = null;

// Signed in again after a lock or an expired session: the application kept mounted behind the
// lock screen reloads what failed meanwhile with AUTHENTICATION_REQUIRED (user 2026-12-20: the
// settings stayed full of that code after unlocking, "Sprawdź ponownie" did not clear it).
const AUTH_RESTORED_EVENT = "lex:auth-restored";

export function notifyAuthRestored(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_RESTORED_EVENT));
}

/** Back to the sign-in (lock) screen at the user's request: an ended session shown in a view. */
export function requestSignInAgain(): void {
  clearAuthSession();
  authenticationFailureHandler?.();
}

export function onAuthRestored(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(AUTH_RESTORED_EVENT, listener);
  return () => window.removeEventListener(AUTH_RESTORED_EVENT, listener);
}

export function setAuthenticationFailureHandler(
  handler: (() => void) | null
): void {
  authenticationFailureHandler = handler;
}

export function clearAuthSession(): void {
  inMemorySessionToken = null;
}

function setAuthSessionToken(
  token: string | undefined
): void {
  if (isDesktopShell()) {
    inMemorySessionToken = null;
    return;
  }
  inMemorySessionToken =
    token ?? null;
}

export function authorizationHeaders():
  Record<string, string> {
  if (isDesktopShell()) {
    return {};
  }
  return inMemorySessionToken
    ? {
        Authorization:
          `Bearer ${inMemorySessionToken}`
      }
    : {};
}

export function apiBase(): string {
  if (isDesktopShell()) {
    return desktopApiBase(typeof navigator === "undefined" ? "" : navigator.userAgent);
  }
  // Strona podana przez serwer Lex Machina: API pod tym samym adresem (także z sieci).
  if (
    typeof document !== "undefined" &&
    typeof window !== "undefined" &&
    document.querySelector('meta[name="lex-api-base"]')?.getAttribute("content") === "same-origin"
  ) {
    return window.location.origin;
  }
  const configured = import.meta.env.VITE_LEX_API_BASE;
  return typeof configured === "string" && configured.trim()
    ? configured.trim().replace(/\/$/, "")
    : DEFAULT_API_BASE;
}

async function json<T>(
  pathname: string,
  init?: RequestInit,
  options?: {
    authenticated?: boolean;
  }
): Promise<T> {
  const authenticated =
    options?.authenticated !== false;
  const response = await fetch(
    `${apiBase()}${pathname}`,
    {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body
          ? {
              "Content-Type":
                "application/json"
            }
          : {}),
        ...(authenticated
          ? authorizationHeaders()
          : {}),
        ...init?.headers
      }
    }
  );

  const payload =
    await response.json() as
      | T
      | ApiFailure;
  // A long file generation answers 200 at once and keeps the connection alive; its JSON
  // carries the real status (keepResponseAlive in lex-runtime).
  const deferred =
    (payload as { deferredStatus?: unknown } | null)?.deferredStatus;
  const status =
    typeof deferred === "number"
      ? deferred
      : response.status;
  if (status < 200 || status > 299) {
    const failure =
      payload as ApiFailure;
    // Błędne hasło przy ponownym potwierdzeniu (zmiana hasła, kod odzyskiwania,
    // odanonimizowanie) to też 401, ale sesja pozostaje ważna: bez wylogowania.
    if (
      authenticated &&
      status === 401 &&
      failure.error !== "INVALID_CREDENTIALS" &&
      failure.error !== "INVALID_RECOVERY_CREDENTIALS"
    ) {
      clearAuthSession();
      authenticationFailureHandler?.();
    }
    throw new ApiError(
      failure.error ||
        `HTTP_${status}`,
      status,
      failure.retryAfter,
      failure.reason,
      failure.description,
      failure.stage,
      failure.trace,
      failure.references,
      failure.draftAvailable
    );
  }
  return payload as T;
}

export function getHealth(): Promise<HealthResponse> {
  return json<HealthResponse>(
    "/health",
    undefined,
    { authenticated: false }
  );
}

export function getAuthStatus():
  Promise<AuthStatusResponse> {
  return json<AuthStatusResponse>(
    "/api/auth/status",
    undefined,
    { authenticated: false }
  );
}

export async function bootstrapAdmin(input: {
  loginName: string;
  displayName: string;
  password: string;
}): Promise<AuthSuccessResponse> {
  const result =
    await json<AuthSuccessResponse>(
      "/api/auth/bootstrap",
      {
        method: "POST",
        body: JSON.stringify(input)
      },
      { authenticated: false }
    );
  setAuthSessionToken(
    result.sessionToken
  );
  return result;
}

export async function login(input: {
  loginName: string;
  password: string;
}): Promise<AuthSuccessResponse> {
  const payload =
    isDesktopShell() &&
    input.loginName ===
      "local-admin" &&
    input.password ===
      "__LEX_NATIVE_LOGIN__"
      ? {
          loginName:
            input.loginName,
          password:
            "__LEX_NATIVE_LOGIN__"
        }
      : input;
  const result =
    await json<AuthSuccessResponse>(
      "/api/auth/login",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      { authenticated: false }
    );
  setAuthSessionToken(
    result.sessionToken
  );
  return result;
}

export function getSupportStatus():
  Promise<SupportStatusResponse> {
  return json<SupportStatusResponse>(
    "/api/admin/support/status"
  );
}

export function issueSupportChallenge():
  Promise<SupportChallengeResponse> {
  return json<SupportChallengeResponse>(
    "/api/admin/support/challenge",
    {
      method: "POST"
    }
  );
}

export function activateSupport(
  input: SignedSupportEntitlement
): Promise<{
  session: SupportSessionInfo;
  serviceToken?: string;
}> {
  return json<{
    session: SupportSessionInfo;
    serviceToken?: string;
  }>(
    "/api/admin/support/activate",
    {
      method: "POST",
      body: JSON.stringify(input)
    }
  );
}

export function getSupportSession():
  Promise<{
    session: SupportSessionInfo;
  }> {
  return json<{
    session: SupportSessionInfo;
  }>(
    "/api/support/me",
    undefined,
    {
      authenticated: false
    }
  );
}

export function getSupportDiagnostics():
  Promise<{
    service: string;
    localOnly: true;
    role: "SERVICE";
    installationId: string;
    expiresAt: string;
  }> {
  return json(
    "/api/support/diagnostics",
    undefined,
    {
      authenticated: false
    }
  );
}

export async function deactivateSupport():
  Promise<void> {
  const response = await fetch(
    `${apiBase()}/api/support/logout`,
    {
      method: "POST",
      headers: {
        Accept:
          "application/json"
      }
    }
  );
  if (!response.ok) {
    let code =
      `HTTP_${response.status}`;
    try {
      const payload =
        await response.json() as
          ApiFailure;
      code =
        payload.error || code;
    } catch {
      // Preserve generic HTTP code.
    }
    throw new ApiError(
      code,
      response.status
    );
  }
}

export function listAdminUsers():
  Promise<AdminUsersResponse> {
  return json<AdminUsersResponse>(
    "/api/admin/users"
  );
}

export function createAdminUser(input: {
  loginName: string;
  displayName: string;
  password: string;
  accountKind?: AccountKind;
}): Promise<{
  user: AuthenticatedUser;
}> {
  return json<{
    user: AuthenticatedUser;
  }>(
    "/api/admin/users",
    {
      method: "POST",
      body: JSON.stringify(input)
    }
  );
}

export function setAccountKind(
  userId: string,
  accountKind: AccountKind
): Promise<{ user: AuthenticatedUser }> {
  return json<{ user: AuthenticatedUser }>(`/api/admin/users/${userId}/account-kind`, {
    method: "PATCH",
    body: JSON.stringify({ accountKind })
  });
}

// Account dialog: display name and contact e-mail (administrator).
export function setAdminUserProfile(
  userId: string,
  profile: { displayName?: string; email?: string }
): Promise<{ user: AuthenticatedUser }> {
  return json<{ user: AuthenticatedUser }>(`/api/admin/users/${userId}/profile`, {
    method: "PATCH",
    body: JSON.stringify(profile)
  });
}

// Server mode: a one-time password for the account (shown once); the user must replace it at login.
export function setAdminOneTimePassword(userId: string): Promise<{ oneTimePassword: string }> {
  return json<{ oneTimePassword: string }>(`/api/server-mode/accounts/${encodeURIComponent(userId)}/one-time-password`, { method: "POST" });
}

// Server mode: a password reset link sent by the administrator to the account's e-mail.
export function sendAdminPasswordReset(userId: string): Promise<{ sentTo: string }> {
  return json<{ sentTo: string }>(`/api/server-mode/accounts/${encodeURIComponent(userId)}/password-reset`, { method: "POST" });
}

// Role of another account (administrator only); the account's sessions end.
export function setAdminUserRole(
  userId: string,
  appRole: AuthenticatedUser["appRole"]
): Promise<{ user: AuthenticatedUser }> {
  return json<{ user: AuthenticatedUser }>(`/api/admin/users/${userId}/role`, {
    method: "PATCH",
    body: JSON.stringify({ appRole })
  });
}

export function setAdminUserStatus(
  userId: string,
  status:
    | "ACTIVE"
    | "DISABLED"
): Promise<{
  user: AuthenticatedUser;
}> {
  return json<{
    user: AuthenticatedUser;
  }>(
    `/api/admin/users/${userId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({
        status
      })
    }
  );
}

export function deleteAdminUser(
  userId: string
): Promise<DeletedUserResponse> {
  return json<DeletedUserResponse>(
    `/api/admin/users/${userId}`,
    {
      method: "DELETE"
    }
  );
}

export async function createRecoveryCode(
  password: string
): Promise<RecoveryCodeResponse> {
  return json<RecoveryCodeResponse>(
    "/api/auth/recovery-code",
    {
      method: "POST",
      body: JSON.stringify({
        password
      })
    }
  );
}

export async function changePassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<AuthSuccessResponse> {
  const result =
    await json<AuthSuccessResponse>(
      "/api/auth/password",
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    );
  setAuthSessionToken(
    result.sessionToken
  );
  return result;
}

export async function recoverAccount(input: {
  loginName: string;
  recoveryCode: string;
  newPassword: string;
}): Promise<AuthRecoveryResponse> {
  const result =
    await json<AuthRecoveryResponse>(
      "/api/auth/recover",
      {
        method: "POST",
        body: JSON.stringify(input)
      },
      {
        authenticated: false
      }
    );
  setAuthSessionToken(
    result.sessionToken
  );
  return result;
}

export function requestAuthorRecovery(loginName: string): Promise<{ request: string; check: string; expiresAt: string }> {
  return json("/api/auth/author-recovery/request", { method: "POST", body: JSON.stringify({ loginName }) }, { authenticated: false });
}

export async function resetWithAuthor(input: { loginName: string; answer: string; newPassword: string }): Promise<AuthRecoveryResponse> {
  const result = await json<AuthRecoveryResponse>("/api/auth/author-recovery/reset", { method: "POST", body: JSON.stringify(input) }, { authenticated: false });
  setAuthSessionToken(result.sessionToken);
  return result;
}

export type AuthorRecoveryState = { available: boolean; enabled: boolean };
export const getAuthorRecovery = (): Promise<AuthorRecoveryState> => json<AuthorRecoveryState>("/api/auth/author-recovery");
export const setAuthorRecovery = (enabled: boolean): Promise<AuthorRecoveryState> =>
  json<AuthorRecoveryState>("/api/auth/author-recovery", { method: "PUT", body: JSON.stringify({ enabled }) });

// The signed-in account's own display name (Ustawienia > Profil).
export function setMyDisplayName(displayName: string): Promise<{ user: AuthenticatedUser }> {
  return json<{ user: AuthenticatedUser }>("/api/auth/me/profile", {
    method: "PATCH",
    body: JSON.stringify({ displayName })
  });
}

export function getAuthMe():
  Promise<AuthMeResponse> {
  return json<AuthMeResponse>(
    "/api/auth/me"
  );
}

/**
 * Tells the runtime the user is active in the window. Best effort: an expired
 * session is detected by the regular /api/auth/me check.
 */
export async function reportUserActivity():
  Promise<void> {
  try {
    await fetch(
      `${apiBase()}/api/auth/activity`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          ...authorizationHeaders()
        }
      }
    );
  } catch {
    // Offline runtime: nothing to extend.
  }
}

export async function lockAuth():
  Promise<void> {
  const headers =
    authorizationHeaders();
  try {
    const response = await fetch(
      `${apiBase()}/api/auth/lock`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          ...headers
        }
      }
    );
    if (
      !response.ok &&
      response.status !== 401
    ) {
      let code =
        `HTTP_${response.status}`;
      try {
        const body =
          await response.json() as
            ApiFailure;
        code = body.error || code;
      } catch {
        // no body
      }
      throw new ApiError(
        code,
        response.status
      );
    }
  } finally {
    clearAuthSession();
  }
}

export async function logoutAuth():
  Promise<void> {
  const headers =
    authorizationHeaders();
  try {
    const response = await fetch(
      `${apiBase()}/api/auth/logout`,
      {
        method: "POST",
        headers: {
          Accept:
            "application/json",
          ...headers
        }
      }
    );
    if (
      !response.ok &&
      response.status !== 401
    ) {
      throw new ApiError(
        `HTTP_${response.status}`,
        response.status
      );
    }
  } finally {
    clearAuthSession();
  }
}

export function listCases():
  Promise<CaseListResponse> {
  return json<CaseListResponse>(
    "/api/cases"
  );
}

export function openCase(
  caseId: string
): Promise<CaseListItem> {
  return json<CaseListItem>(
    `/api/cases/${caseId}`
  );
}

export function createCase(
  displayName?: string
): Promise<CaseResponse> {
  return json<CaseResponse>("/api/cases", {
    method: "POST",
    body: JSON.stringify({
      ...(displayName?.trim()
        ? { displayName: displayName.trim() }
        : {})
    })
  });
}

export function renameCase(
  caseId: string,
  displayName: string
): Promise<CaseListItem> {
  return json<CaseListItem>(
    `/api/cases/${caseId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        displayName
      })
    }
  );
}

/** The case's name written by the model from the first question; null when the name was changed by hand. */
export function titleCaseFromQuestion(
  caseId: string,
  input: { question: string; currentName: string; provider: string; model: string }
): Promise<{ renamed: CaseListItem | null }> {
  return json(`/api/cases/${caseId}/title`, { method: "POST", body: JSON.stringify(input) });
}

export type CaseThreadSummary = {
  text: string;
  coveredMessages: number;
  updatedAt: string;
  editedByUser?: boolean;
};

export type CaseMemory = {
  summary: CaseThreadSummary | null;
  // The case's timeline from its last chronology; later answers in the case start from it.
  chronology?: { text: string; updatedAt: string; source: "CHRONOLOGY_V1" | "AUTO" } | null;
  // The case summary made on the user's request (parties, documents, timeline, key facts, gaps).
  overview?: { text: string; updatedAt: string } | null;
  // Work done and open in the case (the application's register): later answers use it.
  work?: Array<{ key: string; kind: string; label: string; status: "DONE" | "OPEN"; at: string; line: string }>;
  evidence: {
    updatedAt: string;
    provisions: Array<{
      claim: string;
      status: string;
      sourceUrl: string | null;
      consolidatedText: string | null;
      fetchedAt: string;
      freshnessCheckedAt: string | null;
    }>;
    sources: Array<{ claim: string; status: string; url: string; fetchedAt: string }>;
    // Sums and rates the answers wrote or marked, with their check, and the letter's empty fields.
    figures?: Array<{ value: string; status: "GIVEN" | "CONFIRMED" | "UNCONFIRMED"; at: string; origin: string | null; about: string | null }>;
    openFields?: string[];
    skills: string[];
  } | null;
};

export function getCaseMemory(caseId: string): Promise<CaseMemory> {
  return json<CaseMemory>(`/api/cases/${caseId}/memory`);
}

// An agreement's marks: a possibly unfair term, a possibly void one, a risky one; their provisions and UOKiK entries.
// ZASTAPIONE: the statute puts its own rule in place of the term ("instead").
export type CaseRecordFlagLevel = "ZASTAPIONE" | "MOZLIWA_NIEDOZWOLONA" | "MOZLIWA_NIEWAZNA" | "RYZYKOWNA";
export type CaseRecordBasis = { citation: string; wording: string | null; source: string | null };
export type CaseRecordRegisterEntry = { signature: string | null; date: string | null; text: string; url: string | null };
// The case's findings for the case file preview: parties, facts, events, chronology, fact matrices.
export type CaseRecordSource = { documentId: string; label: string };
export type CaseRecordView = {
  updatedAt: string | null;
  court: { name: string; department: string | null; signature: string | null; source: "AKTA" | "PISMO" | "UZYTKOWNIK" } | null;
  parties: Array<{
    name: string;
    kind: "OSOBA" | "PODMIOT";
    roles: string[];
    sources: CaseRecordSource[];
    witness?: { types: string[]; traits: string[]; relation: string[]; calledBy: string[]; statements: Array<{ text: string; source: CaseRecordSource }> };
  }>;
  facts: Array<{ kind: "KWOTA" | "TWIERDZENIE" | "USTALENIE" | "ZEZNANIE" | "WYJASNIENIA"; speaker: string; text: string; source: CaseRecordSource }>;
  events: Array<{ date: string; text: string; source: CaseRecordSource }>;
  chronology: { updatedAt: string; text: string } | null;
  matrices: Array<{
    kind: "ZEZNANIA" | "DOKUMENTY";
    at: string;
    rows: Array<{ topic: string; attribute: string; differs: boolean; inRecord?: boolean; settle?: string[]; cells: Array<{ record: string; values: string[] }> }>;
  }>;
  // The court analysis's fact-norm and strategic matrices, kept from the chat's answers.
  analysisMatrices?: Array<{ kind: "FAKT_NORMA" | "STRATEGICZNA"; at: string; columns: string[]; rows: string[][]; notes: Array<{ label: string; text: string }> }>;
  contracts?: Array<{
    documentId: string;
    label: string;
    at: string;
    parties: string[];
    points: Array<{
      unit: string;
      bound: string[];
      favour: string[];
      kinds: string[];
      topics: string[];
      text: string;
      dependsOn?: string[];
      affects?: string[];
      flags?: Array<{ level: CaseRecordFlagLevel; reason: string; instead?: string | null; basis: CaseRecordBasis[]; register: CaseRecordRegisterEntry[] }>;
    }>;
    relations: Array<{ from: string; relation: string; to: string; note: string }>;
    kind?: { subject: string; type: string; dwelling: boolean; module: string; regime: string; provisions: CaseRecordBasis[]; statutory?: Array<{ topic: string; rule: string; instead: string; basis: CaseRecordBasis[] }> };
  }>;
  reidentified: boolean;
};

export function getCaseRecord(caseId: string): Promise<CaseRecordView> {
  return json<CaseRecordView>(`/api/cases/${caseId}/record`);
}

export function updateCaseSummary(caseId: string, text: string): Promise<{ summary: CaseThreadSummary }> {
  return json(`/api/cases/${caseId}/memory/summary`, {
    method: "PATCH",
    body: JSON.stringify({ text })
  });
}

/** The case's files this user picked for the chat, kept in the encrypted case data. */
export function getPickedDocuments(caseId: string): Promise<{ documentIds: string[] }> {
  return json(`/api/cases/${caseId}/picked-documents`);
}

export function savePickedDocuments(caseId: string, documentIds: string[]): Promise<{ documentIds: string[] }> {
  return json(`/api/cases/${caseId}/picked-documents`, { method: "PATCH", body: JSON.stringify({ documentIds }) });
}

export function clearCaseMemory(caseId: string): Promise<{ cleared: true }> {
  return json(`/api/cases/${caseId}/memory`, { method: "DELETE" });
}

export function listCaseSchedule(
  caseId: string
): Promise<CaseScheduleResponse> {
  return json<CaseScheduleResponse>(
    `/api/cases/${caseId}/schedule`
  );
}

export function addCaseScheduleEvent(
  caseId: string,
  input: {
    kind: CaseScheduleKind;
    title: string;
    startsAt: string;
    location?: string;
    notes?: string;
  }
): Promise<CaseScheduleEvent> {
  return json<CaseScheduleEvent>(
    `/api/cases/${caseId}/schedule`,
    {
      method: "POST",
      body:
        JSON.stringify(input)
    }
  );
}

export function updateCaseScheduleEvent(
  caseId: string,
  eventId: string,
  input: {
    kind: CaseScheduleKind;
    title: string;
    startsAt: string;
    location?: string;
    notes?: string;
  }
): Promise<CaseScheduleEvent> {
  return json<CaseScheduleEvent>(`/api/cases/${caseId}/schedule/${eventId}`, {
    method: "PATCH",
    body: JSON.stringify(input)
  });
}

export function deleteCaseScheduleEvent(
  caseId: string,
  eventId: string
): Promise<{
  eventId: string;
  deletedAt: string;
}> {
  return json(
    `/api/cases/${caseId}/schedule/${eventId}`,
    {
      method: "DELETE"
    }
  );
}

/** Events of all the user's active cases from the start of today (or `from`). */
export function listUpcomingEvents(
  options: { limit?: number; from?: string; until?: string } = {}
): Promise<{ events: UpcomingCaseEvent[] }> {
  const query = new URLSearchParams();
  if (options.limit) query.set("limit", String(options.limit));
  if (options.from) query.set("from", options.from);
  if (options.until) query.set("until", options.until);
  const suffix = query.toString();
  return json(`/api/schedule/upcoming${suffix ? `?${suffix}` : ""}`);
}

export function listCaseContacts(
  caseId: string
): Promise<{ contacts: CaseContact[] }> {
  return json(`/api/cases/${caseId}/contacts`);
}

export function addCaseContact(
  caseId: string,
  input: CaseContactInput
): Promise<CaseContact> {
  return json<CaseContact>(`/api/cases/${caseId}/contacts`, {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export function deleteCaseContact(
  caseId: string,
  contactId: string
): Promise<{ contactId: string; deletedAt: string }> {
  return json(`/api/cases/${caseId}/contacts/${contactId}`, {
    method: "DELETE"
  });
}

export function archiveCase(
  caseId: string
): Promise<CaseListItem> {
  return json<CaseListItem>(
    `/api/cases/${caseId}/archive`,
    { method: "POST" }
  );
}

export function unarchiveCase(
  caseId: string
): Promise<CaseListItem> {
  return json<CaseListItem>(
    `/api/cases/${caseId}/unarchive`,
    { method: "POST" }
  );
}

export function deleteCase(
  caseId: string,
  password: string
): Promise<{
  caseId: string;
  deletedAt: string;
}> {
  return json(
    `/api/cases/${caseId}`,
    {
      method: "DELETE",
      body: JSON.stringify({
        password
      })
    }
  );
}

export function getFirmKnowledgeWorkspace():
  Promise<FirmKnowledgeWorkspaceResponse> {
  return json<FirmKnowledgeWorkspaceResponse>(
    "/api/firm-knowledge"
  );
}

export function createFirmKnowledgeWorkspace():
  Promise<FirmKnowledgeWorkspaceResponse> {
  return json<FirmKnowledgeWorkspaceResponse>(
    "/api/firm-knowledge",
    {
      method: "POST"
    }
  );
}

export function searchCaseKnowledge(
  caseId: string,
  query: string,
  limit = 8
): Promise<CaseKnowledgeSearchResponse> {
  return json<CaseKnowledgeSearchResponse>(
    `/api/cases/${caseId}/knowledge/search`,
    {
      method: "POST",
      body: JSON.stringify({
        query,
        limit
      })
    }
  );
}

export const getFirmKnowledge =
  getFirmKnowledgeWorkspace;

export const createFirmKnowledge =
  createFirmKnowledgeWorkspace;

export function listCaseAccess(
  caseId: string
): Promise<CaseAccessResponse> {
  return json<CaseAccessResponse>(
    `/api/cases/${caseId}/access`
  );
}

// Local copy of law from Sejm ELI (RAG) and its updates.
export type CoreLawAmendment = {
  eli: string;
  title: string | null;
  promulgation: string | null;
};

export type CoreLawActStatus = {
  eli: string;
  title: string | null;
  status: string | null;
  consolidated: boolean;
  labels: string[];
  domains: string[];
  textSource: "html" | "pdf" | "ocr" | "none" | null;
  articleCount: number;
  fetchedAt: string | null;
  lastError: string | null;
  unavailable?: string | null;
  relationsCheckedAt: string | null;
  currentEli: string;
  amendmentsAfter: CoreLawAmendment[];
  pendingConsolidated: CoreLawAmendment | null;
  pendingAmendments: CoreLawAmendment[];
  origin: "MAP" | "VERIFIED" | "USER";
  addedAt: string | null;
  addedBy: string | null;
  state: "CURRENT" | "UPDATE_AVAILABLE" | "CHECK_DUE" | "MISSING" | "ERROR" | "UNAVAILABLE";
};

export type CoreLawProgress = {
  eli: string;
  phase: "download" | "extract" | "ocr";
  done: number;
  total: number;
};

/** The law of past years: repealed acts and replaced consolidated texts, read only for a given day. */
export type LawHistoryMode = "OFF" | "STATUTES" | "ALL";
export type LawHistoryStatus = {
  mode: LawHistoryMode;
  listed: number;
  statutes: { wanted: number; held: number };
  regulations: { wanted: number; held: number };
  scans: number;
  failed: number;
  bytes: number;
  running: boolean;
};

export type CoreLawStatus = {
  history?: LawHistoryStatus | null;
  autoApply: boolean;
  refreshing: boolean;
  progress?: CoreLawProgress | null;
  blockedUntil: string | null;
  lastCheckAt: string | null;
  counts: { consolidated: number; amendments: number; other: number; articles: number };
  pending: { consolidated: number; amendments: number };
  recent: Array<{
    at: string;
    kind: "CONSOLIDATED" | "AMENDMENT" | "ADDED" | "REMOVED" | "REPEALED";
    actEli: string;
    eli: string;
    title: string | null;
  }>;
  acts: CoreLawActStatus[];
};

export function getCoreLawStatus(): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/status");
}

export function checkCoreLawUpdates(): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/check", { method: "POST" });
}

export function applyCoreLawUpdates(elis?: string[]): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/apply", {
    method: "POST",
    body: JSON.stringify(elis?.length ? { elis } : {})
  });
}

export function setCoreLawAutoApply(autoApply: boolean): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/settings", {
    method: "PUT",
    body: JSON.stringify({ autoApply })
  });
}

export function setLawHistoryMode(mode: LawHistoryMode): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/history", { method: "PUT", body: JSON.stringify({ mode }) });
}

// An additional act checked in Sejm ELI before it is added to the copy.
export type CoreLawActLookup = {
  inputEli: string;
  baseEli: string;
  currentEli: string;
  title: string;
  type: string | null;
  status: string | null;
  promulgation: string | null;
  consolidated: boolean;
  consolidatedTitle: string | null;
  amendmentsAfter: number;
  sourceUrl: string;
};

export function lookupCoreLawAct(
  reference: string
): Promise<{ act: CoreLawActLookup; presentAs: string | null }> {
  return json("/api/core-law/acts/lookup", {
    method: "POST",
    body: JSON.stringify({ reference })
  });
}

export function addCoreLawAct(
  reference: string
): Promise<{ act: CoreLawActLookup; status: CoreLawStatus }> {
  return json("/api/core-law/acts", {
    method: "POST",
    body: JSON.stringify({ reference })
  });
}

export function removeCoreLawAct(eli: string): Promise<CoreLawStatus> {
  return json<CoreLawStatus>("/api/core-law/acts/remove", {
    method: "POST",
    body: JSON.stringify({ eli })
  });
}

// Administrator overview of who may open which case (metadata only).
export type CaseAccessOverviewItem = {
  caseId: string;
  caseKind: CaseKind;
  displayName?: string;
  archivedAt?: string;
  // Older runtimes do not send it: sorted as the oldest.
  createdAt?: string;
  updatedAt: string;
  viewerRole?: CaseRole;
  canManage: boolean;
  members: Array<{
    userId: string;
    loginName: string;
    displayName: string;
    status: string;
    role: CaseRole;
    canReidentify: boolean;
    grantedAt: string;
  }>;
};

export function getCaseAccessOverview(): Promise<{
  cases: CaseAccessOverviewItem[];
}> {
  return json("/api/admin/case-access");
}

export function listCaseAccessCandidates(
  caseId: string
): Promise<CaseAccessCandidatesResponse> {
  return json<CaseAccessCandidatesResponse>(
    `/api/cases/${caseId}/access-candidates`
  );
}

export function grantCaseAccess(
  caseId: string,
  input: {
    userId: string;
    role: Exclude<
      CaseRole,
      "OWNER"
    >;
    canReidentify: boolean;
  }
): Promise<CaseAccessEntry> {
  return json<CaseAccessEntry>(
    `/api/cases/${caseId}/access`,
    {
      method: "POST",
      body: JSON.stringify(
        input
      )
    }
  );
}

export function transferCaseOwnership(
  caseId: string,
  userId: string,
  password: string
): Promise<{
  caseId: string;
  previousOwnerUserId: string;
  newOwnerUserId: string;
  previousOwnerRole:
    "EDITOR";
  keyVersion: number;
  transferredAt: string;
}> {
  return json(
    `/api/cases/${caseId}/transfer-owner`,
    {
      method: "POST",
      body: JSON.stringify({
        userId,
        password
      })
    }
  );
}

export function revokeCaseAccess(
  caseId: string,
  userId: string
): Promise<{
  caseId: string;
  revokedUserId: string;
  keyVersion: number;
}> {
  return json(
    `/api/cases/${caseId}/access/${userId}`,
    {
      method: "DELETE"
    }
  );
}

export function listCaseFiles(
  caseId: string
): Promise<CaseFilesResponse> {
  return json<CaseFilesResponse>(
    `/api/cases/${caseId}/files`
  );
}

export function listCaseTemplates(
  caseId: string
): Promise<CaseTemplateListResponse> {
  return json<CaseTemplateListResponse>(
    `/api/cases/${caseId}/templates`
  );
}

export function listSharedTemplates():
  Promise<SharedTemplateListResponse> {
  return json<SharedTemplateListResponse>(
    "/api/shared/templates"
  );
}

export async function uploadSharedTemplate(
  file: File
): Promise<SharedTemplateManifest> {
  const lower =
    file.name.toLowerCase();
  const mediaType =
    file.type ||
    (
      lower.endsWith(".docx") || lower.endsWith(".dotx")
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : lower.endsWith(".odt")
          ? "application/vnd.oasis.opendocument.text"
          : "application/octet-stream"
    );

  const response = await fetch(
    `${apiBase()}/api/shared/templates`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": mediaType,
        ...authorizationHeaders(),
        "X-Lex-Filename":
          encodeURIComponent(
            file.name
          )
      },
      body: await binaryBody(file)
    }
  );
  const payload =
    await response.json() as
      | SharedTemplateManifest
      | ApiFailure;
  if (!response.ok) {
    throw new ApiError(
      (payload as ApiFailure)
        .error ||
        `HTTP_${response.status}`,
      response.status
    );
  }
  return payload as
    SharedTemplateManifest;
}

export function generateLegalDocument(
  caseId: string,
  input: {
    query: string;
    provider: ProviderId;
    model: string;
    primarySkill: string;
    mode:
      | "LAIK"
      | "PRAWNIK";
    format:
      LegalDocumentFormat;
    documentType:
      LegalDocumentType;
    styleProfile?:
      LegalStyleProfile;
    templateId?: string;
    attachments?:
      DocumentAttachmentSelection[];
    firmTemplates?: string[];
    filename?: string;
    // Save a draft naming its unverified references (user's decision).
    acceptUnverified?: boolean;
    // The user's own pleading corrected in the chat (MOD-REDAKCJA), not the W1–W3 pipeline;
    // ANSWER: the letter of an answer kept in the case, made into the file mechanically.
    source?: "REDACTION" | "ANSWER";
    answerSessionId?: string;
    // A long letter written in parts in the chat: the file renders its joined parts.
    longDocumentId?: string;
  },
  // The stages of the work are polled under this id (getSessionProgress).
  executionId?: string
): Promise<
  GeneratedDocumentResponse
> {
  return json<
    GeneratedDocumentResponse
  >(
    `/api/cases/${caseId}/artifacts/generate`,
    {
      method: "POST",
      ...(executionId ? { headers: { "X-Lex-Execution-Id": executionId } } : {}),
      // Converting a long letter takes minutes: the server keeps the connection alive.
      body:
        JSON.stringify({
          ...input,
          keepAlive: true
        })
    }
  );
}

export async function downloadGeneratedArtifact(
  caseId: string,
  artifactId: string
): Promise<Blob> {
  const response =
    await fetch(
      `${apiBase()}/api/cases/${caseId}/artifacts/${artifactId}/download`,
      {
        headers: {
          ...authorizationHeaders()
        },
        cache: "no-store"
      }
    );

  if (!response.ok) {
    let code =
      `HTTP_${response.status}`;
    try {
      const failure =
        await response
          .json() as
            ApiFailure;
      code =
        failure.error ||
        code;
    } catch {
      // no JSON body
    }
    throw new ApiError(
      code,
      response.status
    );
  }

  return await response.blob();
}

export function createDeanonymizationIntent(
  caseId: string,
  artifactId: string
): Promise<
  DeanonymizationIntentResponse
> {
  return json<
    DeanonymizationIntentResponse
  >(
    `/api/cases/${caseId}/artifacts/${artifactId}/deanonymization-intent`,
    {
      method: "POST"
    }
  );
}

// Without a password: the signed-in session's grant (the chat's answers show the data too).
export function reauthorizeDeanonymization(
  intentId: string,
  password = ""
): Promise<
  DeanonymizationReauthorizationResponse
> {
  return json<
    DeanonymizationReauthorizationResponse
  >(
    "/api/deanonymization/reauthorize",
    {
      method: "POST",
      body:
        JSON.stringify({
          intentId,
          // A password typed by the user is forwarded verbatim; none -> the session's grant.
          // The desktop bridge still substitutes __LEX_NATIVE_REAUTH__ when a
          // managed bootstrap secret exists, but that secret is absent once the
          // runtime seeds the first admin account, so a sentinel sent from here
          // would reach the runtime literally and fail reauthorization.
          ...(password ? { password } : {})
        })
    }
  );
}

export function finalizeDeanonymization(
  grantId: string,
  filename?: string,
  overrides?: Record<string, string>
): Promise<
  FinalizedDocumentResponse
> {
  return json<
    FinalizedDocumentResponse
  >(
    "/api/deanonymization/finalize",
    {
      method: "POST",
      body:
        JSON.stringify({
          grantId,
          ...(filename
            ? {
                filename
              }
            : {}),
          ...(overrides &&
          Object.keys(overrides).length > 0
            ? { overrides }
            : {})
        })
    }
  );
}

export async function downloadSensitiveArtifact(
  ticketId: string
): Promise<Blob> {
  const response =
    await fetch(
      `${apiBase()}/api/sensitive-download/${ticketId}`,
      {
        headers: {
          ...authorizationHeaders()
        },
        cache: "no-store"
      }
    );
  if (!response.ok) {
    let code =
      `HTTP_${response.status}`;
    try {
      const failure =
        await response
          .json() as
            ApiFailure;
      code =
        failure.error ||
        code;
    } catch {
      // no JSON body
    }
    if (
      response.status ===
        401
    ) {
      clearAuthSession();
      authenticationFailureHandler
        ?.();
    }
    throw new ApiError(
      code,
      response.status
    );
  }
  return await response.blob();
}

export function getRoutes(): Promise<RouteListResponse> {
  return json<RouteListResponse>("/api/routes");
}

export function getSkills(): Promise<{
  count: number;
  skills: Array<{
    name: string;
    version?: string;
    type?: string;
    status?: string;
    description?: string;
    category?: string;
  }>;
}> {
  return json("/api/skills");
}

export function setProviderApiKey(
  provider: ProviderId,
  apiKey: string,
  persistence:
    ProviderCredentialPersistence =
      "PROCESS_MEMORY"
): Promise<ProviderCredentialMutationResponse> {
  return json<ProviderCredentialMutationResponse>(
    `/api/admin/providers/${provider}/credential`,
    {
      method: "PUT",
      body: JSON.stringify({
        apiKey,
        persistence
      })
    }
  );
}

export function clearProviderApiKey(
  provider: ProviderId
): Promise<ProviderCredentialMutationResponse> {
  return json<ProviderCredentialMutationResponse>(
    `/api/admin/providers/${provider}/credential`,
    {
      method: "DELETE"
    }
  );
}

export function setClaudeOAuthToken(
  token: string,
  persistence:
    ProviderCredentialPersistence =
      "PROCESS_MEMORY"
): Promise<ProviderCredentialMutationResponse> {
  return json<ProviderCredentialMutationResponse>(
    "/api/admin/provider-accounts/anthropic/oauth-token",
    {
      method: "PUT",
      body: JSON.stringify({
        token,
        persistence
      })
    }
  );
}

export function clearClaudeOAuthToken():
  Promise<ProviderCredentialMutationResponse> {
  return json<ProviderCredentialMutationResponse>(
    "/api/admin/provider-accounts/anthropic/oauth-token",
    {
      method: "DELETE"
    }
  );
}

export function getProviderAccountStatus():
  Promise<ProviderAccountStatusResponse> {
  return json<ProviderAccountStatusResponse>(
    "/api/provider-accounts"
  );
}

export type AccountClientProvisionProgress = {
  provider: ProviderId;
  stage: "IDLE" | "CHECKING" | "DOWNLOADING" | "VERIFYING" | "READY" | "FAILED";
  startedAt?: string;
  elapsedMs: number;
  packagesFetched: number;
  bytesOnDisk: number;
  error?: string;
  status?: ProviderAccountSessionStatus;
};

// Starts downloading the pinned account client (Codex, Claude Code, Gemini
// CLI, Grok Build) in the background; a first install can take minutes.
export function startProviderAccountProvision(
  provider: ProviderId
): Promise<AccountClientProvisionProgress> {
  return json<AccountClientProvisionProgress>(
    `/api/provider-accounts/${provider}/provision`,
    { method: "POST" }
  );
}

export function getProviderAccountProvision(
  provider: ProviderId
): Promise<AccountClientProvisionProgress> {
  return json<AccountClientProvisionProgress>(
    `/api/provider-accounts/${provider}/provision`
  );
}

export function loginProviderAccount(
  provider: ProviderId
): Promise<ProviderAccountSessionStatus> {
  return json<ProviderAccountSessionStatus>(
    `/api/provider-accounts/${provider}/login`,
    {
      method: "POST"
    }
  );
}

// Removes the client Lex Machina downloaded; the provider login stays.
export function uninstallProviderAccountClient(
  provider: ProviderId
): Promise<{
  provider: ProviderId;
  removed: boolean;
  status: ProviderAccountSessionStatus;
}> {
  return json(
    `/api/provider-accounts/${provider}/uninstall`,
    { method: "POST" }
  );
}

export function setGoogleAccountClient(
  client: GoogleAccountClient
): Promise<{ client: GoogleAccountClient; status: ProviderAccountSessionStatus }> {
  return json(
    "/api/provider-accounts/google/client",
    { method: "PUT", body: JSON.stringify({ client }) }
  );
}

export function logoutProviderAccount(
  provider: ProviderId
): Promise<ProviderAccountSessionStatus> {
  return json<ProviderAccountSessionStatus>(
    `/api/provider-accounts/${provider}/logout`,
    { method: "POST" }
  );
}

export function getGuideState():
  Promise<{
    state:
      GuideSessionState | null;
  }> {
  return json(
    "/api/guide/state"
  );
}

export function initializeGuideState(
  audience:
    "LAIK" | "PRAWNIK"
): Promise<{
  state:
    GuideSessionState;
}> {
  return json(
    "/api/guide/initialize",
    {
      method: "POST",
      body: JSON.stringify({
        audience
      })
    }
  );
}

export function transitionGuideState(
  expectedRevision: number,
  transition: GuideTransition
): Promise<{
  state:
    GuideSessionState;
}> {
  return json(
    "/api/guide/transition",
    {
      method: "POST",
      body: JSON.stringify({
        expectedRevision,
        transition
      })
    }
  );
}

export function getUpdateStatus():
  Promise<UpdateStatusResponse> {
  return json<UpdateStatusResponse>(
    "/api/update/status"
  );
}

export function getSkillUpdateStatus():
  Promise<SkillUpdateStatusResponse> {
  return json<SkillUpdateStatusResponse>(
    "/api/skills/update/status"
  );
}

// The stable channel was withdrawn (2026-12-01): skills come from the development channel only.
export type SkillChannel = "development";

export type SkillChannelStatusResponse = {
  channel: SkillChannel;
  repository: string;
  status: "UP_TO_DATE" | "AVAILABLE" | "UNAVAILABLE";
  checkedAt: string;
  installed: {
    channel: SkillChannel;
    commit: string;
    directory: string;
    treeSha: string;
    installedAt: string;
    health: string | null;
  } | null;
  latest?: {
    commit: string;
    committedAt: string | null;
    directory: string;
    treeSha: string;
    files: number;
  };
  unavailableReason?: string;
};

export type SkillChannelRefreshResponse = {
  channel: SkillChannel;
  commit: string;
  directory: string;
  files: number;
  installedAt: string;
  restartRequired: true;
  skillRoot: string;
};

export function getSkillChannelStatus(
  channel: SkillChannel
): Promise<SkillChannelStatusResponse> {
  return json<SkillChannelStatusResponse>(
    `/api/skills/channel/status?channel=${encodeURIComponent(channel)}`
  );
}

export function refreshSkillsFromChannel(
  channel: SkillChannel
): Promise<SkillChannelRefreshResponse> {
  return json<SkillChannelRefreshResponse>(
    "/api/skills/channel/refresh",
    {
      method: "POST",
      body: JSON.stringify({ channel })
    }
  );
}

export type SkillAutoUpdateStateResponse = {
  enabled: boolean;
  running: boolean;
  intervalHours: number;
  lastResult: {
    at: string;
    outcome: "UP_TO_DATE" | "INSTALLED" | "BLOCKED" | "FAILED";
    source: "channel" | "release";
    channel?: SkillChannel;
    target?: string;
    detail?: string;
  } | null;
  pendingActivation: boolean;
  nextCheckAt: string | null;
};

export function getSkillAutoUpdate(): Promise<SkillAutoUpdateStateResponse> {
  return json<SkillAutoUpdateStateResponse>("/api/skills/auto-update");
}

export function setSkillAutoUpdate(enabled: boolean): Promise<SkillAutoUpdateStateResponse> {
  return json<SkillAutoUpdateStateResponse>("/api/skills/auto-update", {
    method: "PUT",
    body: JSON.stringify({ enabled })
  });
}

export function applySkillUpdate():
  Promise<SkillUpdateApplyResponse> {
  return json<SkillUpdateApplyResponse>(
    "/api/skills/update/apply",
    { method: "POST" }
  );
}

export type ApplicationDownloadProgress = { phase: "idle" | "downloading" | "checking" | "ready" | "failed"; received: number; total?: number };
export function getApplicationDownloadProgress(): Promise<ApplicationDownloadProgress> {
  return json<ApplicationDownloadProgress>("/api/update/progress");
}

export function downloadApplicationUpdate():
  Promise<ApplicationUpdateDownloadResponse> {
  return json<ApplicationUpdateDownloadResponse>(
    "/api/update/download",
    { method: "POST" }
  );
}

function tauriInvoke(): ((command: string, args?: Record<string, unknown>) => Promise<unknown>) | null {
  if (!isDesktopShell()) return null;
  return (
    (window as Window & { __TAURI_INTERNALS__?: { invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown> } })
      .__TAURI_INTERNALS__?.invoke ?? null
  );
}

export type DesktopRuntimeStatus = { error: string | null; logPath: string | null; repairAvailable: boolean };

/** Desktop: why the local runtime did not start and where its log is (null in a browser). */
export async function desktopRuntimeStatus(): Promise<DesktopRuntimeStatus | null> {
  const invoke = tauriInvoke();
  if (!invoke) return null;
  try {
    return (await invoke("runtime_start_status")) as DesktopRuntimeStatus;
  } catch {
    return null;
  }
}

/** macOS: runs the installer's component bootstrap again in a Terminal window. */
export async function repairDesktopRuntime(): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke) throw new ApiError("TAURI_INVOKE_UNAVAILABLE", 503);
  await invoke("runtime_repair");
  window.location.reload();
}

export async function installStagedApplicationUpdate(
  receiptToken: string
): Promise<void> {
  if (!isDesktopShell()) {
    throw new ApiError(
      "APPLICATION_UPDATE_DESKTOP_REQUIRED",
      409
    );
  }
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
    throw new ApiError(
      "TAURI_INVOKE_UNAVAILABLE",
      503
    );
  }
  await internals.invoke(
    "install_application_update",
    { receiptToken }
  );
}

export function getProviderStatus(): Promise<ProviderStatusResponse> {
  return json<ProviderStatusResponse>("/api/providers");
}

export function validateRoute(
  primarySkill: string
): Promise<RouteValidationResponse> {
  return json<RouteValidationResponse>("/api/routes/validate", {
    method: "POST",
    body: JSON.stringify({ primarySkill })
  });
}

/** The account session's models: the provider's newest of each line (the seed when unreadable). */
export function getAccountModels(provider: ProviderId): Promise<{ provider: ProviderId; models: Array<{ id: string; label: string }>; source: "PROVIDER" | "SEED" | "CLIENT_DEFAULT" }> {
  return json(`/api/models/${provider}/account`);
}

export function getModels(
  provider: ProviderId
): Promise<ModelsResponse> {
  return json<ModelsResponse>(`/api/models/${provider}`);
}

export function getLocalModels():
  Promise<LocalModelsResponse> {
  return json<LocalModelsResponse>(
    "/api/local-models"
  );
}

export function startLocalModel(
  modelId: string
): Promise<{
  model: LocalModelDescriptor;
  runtime: LocalModelsResponse["runtime"];
}> {
  return json(
    "/api/local-models/start",
    {
      method: "POST",
      body: JSON.stringify({
        modelId
      })
    }
  );
}

export function repairLocalModel(): Promise<{
  model: LocalModelDescriptor;
  contextTokens: number;
  configPath: string;
  runtime: LocalModelsResponse["runtime"];
}> {
  return json(
    "/api/local-models/repair",
    {
      method: "POST"
    }
  );
}

export function provisionLocalModel(
  modelId: string,
  contextTokens: number
): Promise<{
  model: LocalModelDescriptor;
  contextTokens: number;
  configPath: string;
  runtime: LocalModelsResponse["runtime"];
}> {
  return json(
    "/api/local-models/provision",
    {
      method: "POST",
      body: JSON.stringify({
        modelId,
        contextTokens
      })
    }
  );
}

export type ContractAnalysisMode = "ANALYSIS" | "REDACTION" | "DRAFT" | "SUPPLEMENT";

// Contract analysis needs its mode chosen once per case before the first execution
// (G39I); the runtime answers CONTRACT_STATE_REQUIRED until it is.
export function initializeContractAnalysisWorkflow(
  caseId: string,
  mode: ContractAnalysisMode
): Promise<{ caseId: string; state: unknown }> {
  return json(`/api/cases/${caseId}/workflow/contract-analysis/initialize`, {
    method: "POST",
    body: JSON.stringify({ mode })
  });
}

export type ResettableWorkflow =
  | { kind: "process-pleading" }
  | { kind: "court-analysis" }
  | { kind: "chronology" }
  | { kind: "contract-analysis" }
  | { kind: "ordered"; workflowId: string };

// The runtime's answer instead of a refusal (workflow-lane.ts): GENERAL = answered without the
// workflow, its state unchanged; STARTED = the server started the workflow the message asked for.
export type WorkflowLane = {
  workflow: string;
  action: "GENERAL" | "STARTED";
  reason: string;
  reset?: ResettableWorkflow;
  processMode?: "CHECKPOINT" | "AUTO";
  contractMode?: ContractAnalysisMode;
};

// A finished workflow of the case starts again: the current revision is read and the
// reset confirmed with it (the runtime refuses a reset of a changed state).
export async function resetCaseWorkflow(caseId: string, workflow: ResettableWorkflow): Promise<void> {
  const path =
    workflow.kind === "ordered"
      ? `ordered/${encodeURIComponent(workflow.workflowId)}`
      : workflow.kind;
  const confirmation =
    workflow.kind === "process-pleading"
      ? "RESET_PROCESS_PLEADING"
      : workflow.kind === "court-analysis"
        ? "RESET_COURT_ANALYSIS"
        : workflow.kind === "chronology"
          ? "RESET_CHRONOLOGY"
        : workflow.kind === "contract-analysis"
          ? "RESET_CONTRACT_ANALYSIS"
          : "RESET_ORDERED_WORKFLOW";
  const current = await json<{ state: { revision: number } | null }>(`/api/cases/${caseId}/workflow/${path}`);
  if (!current.state) return;
  await json(`/api/cases/${caseId}/workflow/${path}/reset`, {
    method: "POST",
    body: JSON.stringify({ expectedRevision: current.state.revision, confirmation })
  });
}

export function getProcessPleadingWorkflow(
  caseId: string
): Promise<ProcessPleadingWorkflowResponse> {
  return json<ProcessPleadingWorkflowResponse>(
    `/api/cases/${caseId}/workflow/process-pleading`
  );
}

export function initializeProcessPleadingWorkflow(
  caseId: string,
  mode: "CHECKPOINT" | "AUTO" = "CHECKPOINT"
): Promise<{
  caseId: string;
  state: ProcessPleadingWorkflowState;
}> {
  return json(
    `/api/cases/${caseId}/workflow/process-pleading/initialize`,
    {
      method: "POST",
      body: JSON.stringify({ mode })
    }
  );
}

export function acceptProcessPleadingWorkflowStart(
  caseId: string
): Promise<{
  caseId: string;
  state: ProcessPleadingWorkflowState;
}> {
  return json(
    `/api/cases/${caseId}/workflow/process-pleading/accept-start`,
    { method: "POST" }
  );
}

export function confirmProcessPleadingCheckpoint(
  caseId: string,
  checkpoint: ProcessPleadingCheckpoint
): Promise<{
  caseId: string;
  state: ProcessPleadingWorkflowState;
}> {
  return json(
    `/api/cases/${caseId}/workflow/process-pleading/confirm`,
    {
      method: "POST",
      body: JSON.stringify({
        checkpoint
      })
    }
  );
}

export type ProcessPleadingDraftVersion = {
  version: number;
  text: string;
  source: "PIPELINE" | "USER";
  stage: ProcessPleadingWorkflowState["stage"];
  checkpoint?: ProcessPleadingCheckpoint;
  change?: "MINOR" | "SUBSTANTIVE";
  createdAt: string;
};

export type ProcessPleadingDraftView = {
  revision: number;
  latest: ProcessPleadingDraftVersion | null;
  versions: Array<Omit<ProcessPleadingDraftVersion, "text"> & { chars: number }>;
  remarks?: { checkpoint: ProcessPleadingCheckpoint; text: string; at: string };
} | null;

// The pleading text the pipeline keeps between its stages (newest version and history).
export function getProcessPleadingDraft(caseId: string): Promise<{ caseId: string; draft: ProcessPleadingDraftView }> {
  return json(`/api/cases/${caseId}/workflow/process-pleading/draft`);
}

// The user's own version: MINOR keeps the closed checks, SUBSTANTIVE reopens CP-ATAK and W3.
export function saveProcessPleadingDraft(
  caseId: string,
  input: { text: string; change: "MINOR" | "SUBSTANTIVE"; expectedRevision: number }
): Promise<{ caseId: string; draft: ProcessPleadingDraftView; state: ProcessPleadingWorkflowState }> {
  return json(`/api/cases/${caseId}/workflow/process-pleading/draft`, {
    method: "POST",
    body: JSON.stringify(input)
  });
}

// CHECKPOINT mode: the step waiting for confirmation goes back with remarks.
export function reviseProcessPleadingCheckpoint(
  caseId: string,
  checkpoint: ProcessPleadingCheckpoint,
  remarks: string
): Promise<{ caseId: string; state: ProcessPleadingWorkflowState }> {
  return json(`/api/cases/${caseId}/workflow/process-pleading/revise`, {
    method: "POST",
    body: JSON.stringify({ checkpoint, remarks })
  });
}

export type CaseOverviewEntry = {
  caseId: string;
  signature: string | null;
  court?: string | null;
  files: number | null;
  team?: {
    owner: string | null;
    people: Array<{ name: string; role: CaseRole }>;
    sharedCount: number;
  };
};

// Sprawy: the listed cases' court signature and number of files.
export type CaseFilterPerson = {
  userId: string;
  displayName: string;
  loginName: string;
  caseIds: string[];
};

export function listCaseFilterPeople(): Promise<{ people: CaseFilterPerson[] }> {
  return json<{ people: CaseFilterPerson[] }>("/api/cases/people-filter");
}

export function getCasesOverview(caseIds: string[]): Promise<{ cases: CaseOverviewEntry[] }> {
  return json<{ cases: CaseOverviewEntry[] }>("/api/cases/overview", { method: "POST", body: JSON.stringify({ caseIds }) });
}

export type UsageRow = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; modelCalls: number; unmeteredCalls: number; turns: number };
export type UsageMonth = { month: string; total: UsageRow; models: Array<{ model: string } & UsageRow> };

// Ustawienia > Zużycie: the account's tokens per month and model.
export function getMyUsage(): Promise<{ months: UsageMonth[] }> {
  return json<{ months: UsageMonth[] }>("/api/usage/me");
}

/** What the account has used in a case; `limit`: its model account is close to its limit or has reached it. */
export type CaseUsage = UsageRow & { limit?: { status: string; utilization?: number; resetsAt?: string } };
export function getCaseUsage(caseId: string, provider: string): Promise<CaseUsage> {
  return json<CaseUsage>(`/api/usage/case/${encodeURIComponent(caseId)}?provider=${encodeURIComponent(provider)}`);
}

/** The scope of an answer chosen beside the message and what such an answer usually takes on this account and model. */
export type AnswerScope = "SHORT" | "FULL";
export type ScopeEstimates = Record<AnswerScope, { seconds: number; tokens: number; samples: number } | null>;
export function getScopeEstimates(provider: string, model: string): Promise<ScopeEstimates> {
  return json<ScopeEstimates>(`/api/usage/estimate?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`);
}

// "Zatrzymaj": stops the running turn of this execution id (its owner only).
export function cancelExecution(executionId: string): Promise<{ cancelled: true }> {
  return json<{ cancelled: true }>(`/api/sessions/cancel/${encodeURIComponent(executionId)}`, { method: "POST" });
}

export function executeSession(input: {
  query: string;
  provider: ProviderId;
  model: string;
  primarySkill: string;
  auxiliaryText?: string;
  mode?: "LAIK" | "PRAWNIK";
  // Claude through the account: reasoning effort (medium by default).
  effort?: "low" | "medium" | "high";
  answerScope?: AnswerScope;
  attachments?: DocumentAttachmentSelection[];
  // Page images as evidence: photos (default) or also pages with text.
  evidenceImages?: "photos" | "all";
  // Firm templates (DOCX/ODT) sent as text with the message.
  firmTemplates?: string[];
  // Scans and photos sent to the model as they are (base64): no OCR, no masking.
  directImages?: Array<{ name: string; mediaType: "image/png" | "image/jpeg"; data: string }>;
  knowledge?: {
    caseId?: string;
    includeCase?: boolean;
    includeFirm?: boolean;
    limit?: number;
    // Firm know-how: the files and folders picked for this conversation.
    firmSelection?: { folderIds: string[]; itemIds: string[] };
  };
}, executionId?: string): Promise<SessionExecutionResponse> {
  return json<SessionExecutionResponse>("/api/sessions/execute", {
    method: "POST",
    // A local model can answer for longer than the desktop proxy waits in silence.
    headers: {
      "X-Lex-Keep-Alive": "1",
      // The model answers in the interface language (Polish adds nothing).
      ...(currentLocale() !== "pl" ? { "X-Lex-Language": currentLocale() } : {}),
      ...(executionId ? { "X-Lex-Execution-Id": executionId } : {})
    },
    body: JSON.stringify({
      ...input,
      mode: input.mode ?? "PRAWNIK"
    })
  });
}

export type ExecutionStepsSnapshot = {
  current: number;
  total: number;
  phases: Array<{
    key: string;
    label: string;
    status: "done" | "active" | "pending";
    details: string[];
  }>;
};

export type DocumentRegisterEntry = { id: string; documentId: string; label: string; kind: string; state: "READ" | "NO_FACTS" | "GAP" | "UNREAD"; parts: number; facts: number; reasons?: string[] };

export type SessionExecutionProgress = {
  text: string;
  updatedAt: string;
  // Stages of the turn: done, running, pending, with skills and tools used.
  steps?: ExecutionStepsSnapshot;
  // The connection to the model is lost; the application repeats the call by itself.
  connection?: { attempt: number; retryInSeconds: number };
};

/** Live draft of a running execution (null when not available). */
export async function getSessionProgress(
  executionId: string
): Promise<SessionExecutionProgress | null> {
  try {
    return await json<SessionExecutionProgress>(
      `/api/sessions/progress/${encodeURIComponent(executionId)}`
    );
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 404
    ) {
      return null;
    }
    throw error;
  }
}

// Recordings by extension: browsers name the same file differently (audio/x-m4a, audio/wave)
// or not at all (.mkv, .opus); the runtime takes these names.
const RECORDING_TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/opus",
  ".flac": "audio/flac",
  ".weba": "audio/webm",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo"
};

export function recordingMediaType(filename: string): string | null {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? null : RECORDING_TYPES[filename.slice(dot).toLowerCase()] ?? null;
}

export const RECORDING_FILE_ACCEPT = Object.keys(RECORDING_TYPES).join(",");

function uploadMediaType(file: File): string {
  const recording = recordingMediaType(file.name);
  if (recording) return recording;
  const lowerName = file.name.toLowerCase();
  // Browsers name these differently (text/rtf, application/msword, empty); the runtime takes one name.
  if (lowerName.endsWith(".eml")) return "message/rfc822";
  if (lowerName.endsWith(".rtf")) return "application/rtf";
  if (lowerName.endsWith(".doc")) return "application/msword";
  // iPhone photos: browsers give image/heic, image/heif or nothing.
  if (/\.(?:heic|heif)$/u.test(lowerName) || file.type === "image/heif") return "image/heic";
  if (file.type) return file.type;
  const lower =
    file.name.toLowerCase();
  if (lower.endsWith(".zip")) {
    return "application/zip";
  }
  if (lower.endsWith(".pdf")) {
    return "application/pdf";
  }
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (lower.endsWith(".odt")) {
    return "application/vnd.oasis.opendocument.text";
  }
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".xlsm")) {
    return "application/vnd.ms-excel.sheet.macroenabled.12";
  }
  if (lower.endsWith(".csv")) {
    return "text/csv";
  }
  if (lower.endsWith(".tsv")) {
    return "text/tab-separated-values";
  }

  if (lower.endsWith(".md")) {
    return "text/markdown";
  }
  if (lower.endsWith(".txt")) {
    return "text/plain";
  }
  return "application/octet-stream";
}

// Desktop: the runtime saves the file in the user's Downloads folder (the WebView does
// not perform <a download> of blob URLs). Returns the saved path.
export async function saveToDownloads(
  blob: Blob,
  filename: string
): Promise<{ path: string; filename: string }> {
  const response = await fetch(
    `${apiBase()}/api/downloads/save`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/octet-stream",
        ...authorizationHeaders(),
        "X-Lex-Filename": encodeURIComponent(filename)
      },
      body: await binaryBody(blob)
    }
  );
  const payload =
    await response.json() as
      | { path: string; filename: string }
      | ApiFailure;
  if (!response.ok) {
    throw new ApiError(
      (payload as ApiFailure).error || `HTTP_${response.status}`,
      response.status
    );
  }
  return payload as { path: string; filename: string };
}

// Desktop "Zapisz jako" (user, 2026-12-08): the native save dialog, as an import has its open dialog.
// null when the user cancels; throws SAVE_DIALOG_UNAVAILABLE outside the desktop shell.
export async function chooseSavePath(
  filename: string,
  filter?: { name: string; extensions: string[] }
): Promise<string | null> {
  const invoke = tauriInvoke();
  if (!invoke) throw new ApiError("SAVE_DIALOG_UNAVAILABLE", 0);
  const picked = await invoke("choose_save_path", {
    filename,
    filterName: filter?.name ?? null,
    extensions: filter?.extensions ?? null
  });
  return typeof picked === "string" && picked ? picked : null;
}

// The runtime writes the bytes to the path chosen in that dialog.
export async function saveToPath(blob: Blob, target: string): Promise<{ path: string; filename: string }> {
  const response = await fetch(`${apiBase()}/api/downloads/save-as`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/octet-stream",
      ...authorizationHeaders(),
      "X-Lex-Target-Path": encodeURIComponent(target)
    },
    body: await binaryBody(blob)
  });
  const payload = (await response.json().catch(() => ({}))) as { path: string; filename: string } | ApiFailure;
  if (!response.ok) {
    throw new ApiError((payload as ApiFailure).error || `HTTP_${response.status}`, response.status);
  }
  return payload as { path: string; filename: string };
}

// A File/Blob request body sent as bytes. WKWebView (macOS) hands a Blob body to the
// lex-api:// scheme handler as an HTTPBodyStream, which the handler can read as 0 bytes
// (DOCUMENT_BODY_REQUIRED for a non-empty file); an ArrayBuffer goes in HTTPBody.
export function binaryBody(blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer();
}

export async function uploadCaseFile(
  caseId: string,
  file: File
): Promise<StoredUploadResponse> {
  const response = await fetch(
    `${apiBase()}/api/cases/${caseId}/files`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": uploadMediaType(file),
        ...authorizationHeaders(),
        "X-Lex-Filename":
          encodeURIComponent(file.name)
      },
      body: await binaryBody(file)
    }
  );
  const payload =
    await response.json() as
      | StoredUploadResponse
      | ApiFailure;
  if (!response.ok) {
    throw new Error(
      (payload as ApiFailure).error ||
      `HTTP_${response.status}`
    );
  }
  return payload as StoredUploadResponse;
}

export async function reviewDocument(
  file: File,
  caseId: string,
  // localAi: the local model also checks personal data; ocrFix: the vision model corrects OCR;
  // detect false: only read now (OCR), personal data later by detectDocument.
  // background: read ahead of the user's work on another file; yields to it in the runtime.
  // password: a protected PDF/DOCX/XLSX, opened by the runtime for this request only.
  options?: { localAi?: boolean; ocrFix?: boolean; detect?: boolean; background?: boolean; password?: string },
  progressId?: string
): Promise<DocumentReviewResponse> {
  const processing = [
    ...(options?.localAi ? ["local-ai"] : []),
    ...(options?.ocrFix ? ["ocr-fix"] : []),
    ...(options?.detect === false ? ["ocr-only"] : []),
    ...(options?.background ? ["background"] : [])
  ].join(",");
  const response = await fetch(
    `${apiBase()}/api/documents/review`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": uploadMediaType(file),
        ...authorizationHeaders(),
        "X-Lex-Case-Id": caseId,
        ...(processing ? { "X-Lex-Processing": processing } : {}),
        ...(progressId ? { "X-Lex-Progress": progressId } : {}),
        "X-Lex-Keep-Alive": "1",
        ...(options?.password ? { "X-Lex-Document-Password": encodeURIComponent(options.password) } : {}),
        "X-Lex-Filename":
          encodeURIComponent(file.name)
      },
      body: await binaryBody(file)
    }
  );
  const payload =
    await response.json() as
      | DocumentReviewResponse
      | ApiFailure;
  // Kept alive (X-Lex-Keep-Alive): 200 at once, the real status in the JSON.
  const deferred = (payload as { deferredStatus?: unknown } | null)?.deferredStatus;
  const status = typeof deferred === "number" ? deferred : response.status;
  if (status < 200 || status > 299) {
    const failure =
      payload as ApiFailure;
    throw new ApiError(
      failure.error ||
        `HTTP_${status}`,
      status,
      failure.retryAfter,
      failure.reason,
      failure.description,
      failure.stage,
      failure.trace
    );
  }
  return payload as DocumentReviewResponse;
}

/**
 * Personal data of a document read with detect: false. Several files: all are read first
 * (vision model, text models stopped), then detected (the text model starts once).
 */
export async function detectDocument(
  caseId: string,
  documentId: string,
  options?: { localAi?: boolean },
  progressId?: string
): Promise<DocumentReviewResponse> {
  const request = () => json<DocumentReviewResponse>(`/api/documents/${documentId}/detect`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Lex-Keep-Alive": "1",
      ...(options?.localAi ? { "X-Lex-Processing": "local-ai" } : {}),
      ...(progressId ? { "X-Lex-Progress": progressId } : {})
    },
    body: JSON.stringify({ caseId })
  });
  // A dropped connection does not stop the check in the runtime: asked again, the request
  // joins the run still going (or reuses the pages the local model already checked).
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= DETECT_RESUME_ATTEMPTS || !connectionDropped(error)) throw error;
    }
  }
}

const DETECT_RESUME_ATTEMPTS = 4;

/**
 * The vision model's correction of a document read in the background, after the user chose
 * "z korektą AI"; a document read without line images comes back as it was.
 */
export function correctDocument(caseId: string, documentId: string, progressId?: string): Promise<DocumentReviewResponse> {
  return json<DocumentReviewResponse>(`/api/documents/${documentId}/correct`, {
    method: "POST",
    headers: { "X-Lex-Keep-Alive": "1", ...(progressId ? { "X-Lex-Progress": progressId } : {}) },
    body: JSON.stringify({ caseId })
  });
}

/** The desktop proxy lost the connection to the runtime (not an answer of the runtime). */
export function connectionDropped(error: unknown): boolean {
  const code = error instanceof ApiError ? error.code : error instanceof Error ? error.message : "";
  return /^DESKTOP_RUNTIME_PROXY_FAILED:(READ|CONNECT)/.test(code);
}

/**
 * Re-run OCR and the local pseudonymizer over a file that is already stored in
 * the case files. Until now this endpoint existed but nothing called it, so the
 * privacy pipeline could only ever run at upload time and a document that
 * failed or arrived before a decision could not be reprocessed.
 */
export async function processStoredCaseFile(
  caseId: string,
  uploadId: string,
  fileId?: string,
  progressId?: string,
  // "z lokalnym AI": the local model also checks the document; detect false: OCR only now;
  // background: read before the user's decision, yields to the user's own document work.
  options?: { localAi?: boolean; ocrFix?: boolean; detect?: boolean; background?: boolean; speakers?: number }
): Promise<DocumentReviewResponse> {
  const path = fileId
    ? `/api/cases/${caseId}/files/${uploadId}/members/${fileId}/process`
    : `/api/cases/${caseId}/files/${uploadId}/process`;
  return json<DocumentReviewResponse>(
    path,
    {
      method: "POST",
      headers: { "X-Lex-Keep-Alive": "1", ...(progressId ? { "X-Lex-Progress": progressId } : {}) },
      ...(options?.localAi || typeof options?.ocrFix === "boolean" || options?.detect === false || options?.background || options?.speakers !== undefined
        ? {
            headers: {
              "X-Lex-Keep-Alive": "1",
              ...(progressId ? { "X-Lex-Progress": progressId } : {}),
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              ...(options.localAi ? { localAi: true } : {}),
              ...(typeof options.ocrFix === "boolean" ? { ocrFix: options.ocrFix } : {}),
              ...(options.detect === false ? { detect: false } : {}),
              ...(options.background ? { background: true } : {}),
              ...(options.speakers !== undefined ? { speakers: options.speakers } : {})
            })
          }
        : {})
    }
  );
}

export function finalizeDocument(
  caseId: string,
  documentId: string,
  directives: PagePrivacyDirective[],
  progressId?: string,
  // Confirmed by the user in the preview; without it the document never reaches a model outside the computer.
  reviewed = false,
  // A published decision from an official database: kept as written, but no choice to work without anonymization.
  publicSource = false
): Promise<DocumentIngestionResponse> {
  return json<DocumentIngestionResponse>(
    `/api/documents/${documentId}/finalize`,
    {
      method: "POST",
      // Waits for the document work before it (background OCR pauses, one confirmation at a time).
      headers: { "X-Lex-Keep-Alive": "1", ...(progressId ? { "X-Lex-Progress": progressId } : {}) },
      body: JSON.stringify({
        caseId,
        directives,
        ...(reviewed ? { reviewed: true } : {}),
        ...(publicSource ? { publicSource: true } : {})
      })
    }
  );
}

export type VisionOcrStatus = {
  available: boolean;
  modelId: string | null;
  label: string;
  license: string | null;
  bytes: number;
  installed: boolean;
  engineInstalled: boolean;
  state: "IDLE" | "DOWNLOADING" | "FAILED";
  progress: { phase: string; label: string; bytesDownloaded: number; bytesTotal: number | null; percent: number | null } | null;
  error?: string;
};

export function getVisionOcrStatus(): Promise<VisionOcrStatus> {
  return json<VisionOcrStatus>("/api/local-models/vision-ocr");
}

/** The user's confirmation of an anonymized version after its preview. */
export function approveAnonymizedVersion(caseId: string, documentId: string): Promise<AnonymizedVersion> {
  return json<AnonymizedVersion>(anonymizedPath(caseId, documentId, "approve"), { method: "POST" });
}

/** The user's own correction of one page's text (a poor scan); personal data on it is detected again. */
/** The scan of a page, with the box of every OCR line (null: no box for that line). */
export type DocumentPageScan = {
  page: number;
  mediaType: "image/jpeg";
  data: string;
  width: number;
  height: number;
  lines: Array<{ text: string; box: [number, number, number, number] | null; poly?: Array<[number, number]> }>;
};

/** Null when the page has no scan (text layer of a PDF, a page past the image limit). */
export async function getDocumentPageScan(caseId: string, documentId: string, page: number): Promise<DocumentPageScan | null> {
  try {
    return await json<DocumentPageScan>(`/api/documents/${documentId}/pages/${page}/scan?caseId=${encodeURIComponent(caseId)}`);
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 404) return null;
    throw failure;
  }
}

/** The page read again by the local vision model: a proposal, saved only through editDocumentPage. */
export function visionReadDocumentPage(caseId: string, documentId: string, page: number): Promise<{ page: number; text: string }> {
  return json(`/api/documents/${documentId}/pages/${page}/vision-read`, {
    method: "POST",
    headers: { "X-Lex-Keep-Alive": "1" },
    body: JSON.stringify({ caseId })
  });
}

export function editDocumentPage(
  caseId: string,
  documentId: string,
  page: number,
  text: string
): Promise<{
  page: DocumentReviewResponse["pages"][number];
  suggestions: DocumentReviewResponse["suggestions"];
}> {
  return json(`/api/documents/${documentId}/pages/${page}/text`, {
    method: "POST",
    headers: { "X-Lex-Keep-Alive": "1" },
    body: JSON.stringify({ caseId, text })
  });
}

export type ProcessingProgress = {
  stage: "READING" | "OCR" | "TRANSCRIPTION" | "DETECTING" | "AI_CHECK" | "PSEUDONYMIZING" | "SAVING";
  done?: number;
  total?: number;
  // The document page being processed now.
  page?: number;
  // AI_CHECK: the words the local model is checking now.
  item?: string;
  updatedAt: string;
};

export function newProgressId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getProcessingProgress(
  caseId: string,
  progressId: string
): Promise<ProcessingProgress | null> {
  const body = await json<{ progress: ProcessingProgress | null }>(
    `/api/cases/${caseId}/progress/${progressId}`
  );
  return body.progress;
}

export type PrivacyKeyEntry = {
  token: string;
  kind: string;
  value: string;
  forms?: Array<{ case: string; text: string }>;
  gender?: "m" | "f" | "unknown";
  // Person tokens: one person, several persons named together, or a firm.
  entity?: "person" | "group" | "organization";
  legalForm?: string;
  occurrences: number;
};

export type KeyGrammar = "m" | "f" | "group-m" | "group-f" | "organization";

export type AnonymizedVersion = {
  documentId: string;
  totalPages: number;
  chunks: Array<{ index: number; pageStart: number; pageEnd: number; text: string }>;
  highlighted: Array<{
    index: number;
    pageStart: number;
    pageEnd: number;
    text: string;
    marks: Array<{ start: number; end: number; token: string; kind: string }>;
  }>;
  entries: PrivacyKeyEntry[];
  // Legend and key for a model (no values); null without person/address symbols.
  modelKey?: string | null;
  portableTokenSignatures?: Record<string, string>;
  // false: not confirmed after a preview, so never sent to a model outside the computer.
  reviewed?: boolean;
};

export type CaseArtifact = {
  artifactId: string;
  filename: string;
  mediaType: string;
  bytes: number;
  createdAt: string;
  sensitivity: "PROTECTED" | "CLEAR_PII";
  sourceArtifactId?: string;
};

export async function listCaseArtifacts(caseId: string): Promise<CaseArtifact[]> {
  return (await json<{ artifacts: CaseArtifact[] }>(`/api/cases/${caseId}/workspace/artifacts`)).artifacts;
}

export async function renameCaseArtifact(
  caseId: string,
  artifactId: string,
  filename: string
): Promise<{ artifactId: string; filename: string }> {
  return json<{ artifactId: string; filename: string }>(
    `/api/cases/${caseId}/workspace/artifacts/${artifactId}`,
    { method: "PATCH", body: JSON.stringify({ filename }) }
  );
}

export function deanonymizeUpload(
  caseId: string,
  uploadId: string,
  // One document's key, or several: each symbol is restored with the key that authenticates it.
  documentId: string | readonly string[]
): Promise<{ upload: StoredUploadResponse; restored: number; unresolved: string[] }> {
  return json(`/api/cases/${caseId}/files/${uploadId}/deanonymize`, {
    method: "POST",
    body: JSON.stringify(typeof documentId === "string" ? { documentId } : { documentIds: documentId })
  });
}

function anonymizedPath(caseId: string, documentId: string, action = ""): string {
  return `/api/cases/${caseId}/documents/${documentId}/anonymized${action ? `/${action}` : ""}`;
}

export function getAnonymizedVersion(caseId: string, documentId: string): Promise<AnonymizedVersion> {
  return json<AnonymizedVersion>(anonymizedPath(caseId, documentId));
}

export function getProtectedDocumentText(caseId: string, documentId: string): Promise<AnonymizedVersion> {
  return json<AnonymizedVersion>(`/api/cases/${caseId}/documents/${documentId}/protected-text`);
}

export function addToAnonymization(
  caseId: string,
  documentId: string,
  text: string,
  kind: PiiKind
): Promise<AnonymizedVersion & { token: string; replaced: number }> {
  return json(anonymizedPath(caseId, documentId, "protect"), {
    method: "POST",
    body: JSON.stringify({ text, kind })
  });
}

export function removeFromAnonymization(
  caseId: string,
  documentId: string,
  token: string
): Promise<AnonymizedVersion & { restored: number }> {
  return json(anonymizedPath(caseId, documentId, "unprotect"), {
    method: "POST",
    body: JSON.stringify({ token })
  });
}

/** The user's correction of one fragment of the anonymized version (symbols must stay the key's). */
export function editAnonymizedText(
  caseId: string,
  documentId: string,
  chunkIndex: number,
  text: string
): Promise<AnonymizedVersion> {
  return json(anonymizedPath(caseId, documentId, "text"), {
    method: "POST",
    body: JSON.stringify({ chunkIndex, text })
  });
}

export function updateAnonymizationForms(
  caseId: string,
  documentId: string,
  token: string,
  forms: Record<string, string>
): Promise<AnonymizedVersion> {
  return json(anonymizedPath(caseId, documentId, "forms"), {
    method: "POST",
    body: JSON.stringify({ token, forms })
  });
}

/** What a person symbol is: a man, a woman, several persons, a firm. */
export function updateAnonymizationGrammar(
  caseId: string,
  documentId: string,
  token: string,
  grammar: KeyGrammar
): Promise<AnonymizedVersion> {
  return json(anonymizedPath(caseId, documentId, "grammar"), {
    method: "POST",
    body: JSON.stringify({ token, grammar })
  });
}

export async function getPrivacyKey(
  caseId: string,
  documentId: string
): Promise<PrivacyKeyEntry[]> {
  const body = await json<{ entries: PrivacyKeyEntry[] }>(
    `/api/cases/${caseId}/documents/${documentId}/privacy-key`
  );
  return body.entries;
}

export type McpServerCheck = {
  at: string;
  ok: boolean;
  tools?: string[];
  error?: string;
};

export type McpServerStatus = {
  id: string;
  group: string;
  label: string;
  requiresKey?: string;
  installed: boolean;
  ready: boolean;
  desktopInstalled: boolean;
  lastCheck?: McpServerCheck;
};

export type McpPackageInfo = {
  integrity: "MATCH" | "MISMATCH" | "UNVERIFIED" | "MISSING";
  sha256?: string;
  expectedSha256?: string;
  version?: string;
  skillVersion?: string;
};

export type McpConnectorStatusResponse = {
  packagePath: string;
  packageAvailable: boolean;
  package: McpPackageInfo;
  ceidg: {
    keyConfigured: boolean;
    keyUrl: string;
  };
  sn?: {
    sessionSavedAt: string | null;
  };
  desktop: {
    configPath: string;
    available: boolean;
  };
  servers: McpServerStatus[];
};

export type CeidgKeyResponse = {
  verification:
    | "VERIFIED"
    | "RATE_LIMITED"
    | "UNREACHABLE";
  httpStatus?: number;
  containsPersonalData: boolean;
  status: McpConnectorStatusResponse;
};

export function getMcpConnectors(): Promise<McpConnectorStatusResponse> {
  return json<McpConnectorStatusResponse>("/api/admin/mcp-connectors");
}

export function installMcpConnector(
  server: string,
  desktop: boolean
): Promise<{ server: string; tools: string[]; status: McpConnectorStatusResponse }> {
  return json(
    `/api/admin/mcp-connectors/${encodeURIComponent(server)}/install`,
    {
      method: "POST",
      body: JSON.stringify({ desktop })
    }
  );
}

export function checkMcpConnector(
  server: string
): Promise<{ server: string; check: McpServerCheck; status: McpConnectorStatusResponse }> {
  return json(
    `/api/admin/mcp-connectors/${encodeURIComponent(server)}/check`,
    {
      method: "POST",
      body: JSON.stringify({})
    }
  );
}

export function uninstallMcpConnector(
  server: string,
  desktop: boolean
): Promise<{ server: string; status: McpConnectorStatusResponse }> {
  return json(
    `/api/admin/mcp-connectors/${encodeURIComponent(server)}/uninstall`,
    {
      method: "POST",
      body: JSON.stringify({ desktop })
    }
  );
}

export function setCeidgApiKey(
  key: string
): Promise<CeidgKeyResponse> {
  return json<CeidgKeyResponse>(
    "/api/admin/mcp-connectors/ceidg/key",
    {
      method: "PUT",
      body: JSON.stringify({ key })
    }
  );
}

// Sesja sn.pl po weryfikacji (captcha) wykonanej przez użytkownika w oknie sn.pl aplikacji.
export function saveSnSession(
  cookie: string,
  userAgent: string
): Promise<{ savedAt: string; cookies: number }> {
  return json("/api/mcp-search/sn-session", {
    method: "PUT",
    body: JSON.stringify({ cookie, userAgent })
  });
}

// Server mode: the server tries sn.pl's protection itself (no window); reason when it cannot.
export function attemptSnSessionOnServer(): Promise<{ ready: boolean; reason?: "SN_CONNECTOR_UNAVAILABLE" | "SN_SERVER_BROWSER_MISSING" | "SN_SERVER_REJECTED" }> {
  return json("/api/mcp-search/sn-session/server-attempt", { method: "POST", body: "{}" });
}

// Server mode: the sn.pl verification window through the server (a one-time ticket in its path).
export function openSnProxyWindow(): Promise<{ ticket: string; url: string }> {
  return json("/api/mcp-search/sn-proxy/ticket", { method: "POST", body: "{}" });
}

export function snProxyWindowStatus(ticket: string): Promise<{ ready: boolean }> {
  return json(`/api/mcp-search/sn-proxy/ticket/${encodeURIComponent(ticket)}`);
}

export function closeSnProxyWindow(ticket: string): Promise<{ closed: boolean }> {
  return json(`/api/mcp-search/sn-proxy/ticket/${encodeURIComponent(ticket)}`, { method: "DELETE" });
}

export function clearSnSession(): Promise<{ cleared: boolean }> {
  return json("/api/mcp-search/sn-session", { method: "DELETE" });
}

// Auto-„Gotowe”: sonda snproxy z ciasteczek okna sn.pl. ready:true = weryfikacja przeszła
// (brak captchy albo rozwiązana) i runtime zapisał sesję — można ponowić zapytanie.
export function probeSnSession(
  cookie: string,
  userAgent: string
): Promise<{ ready: boolean }> {
  return json("/api/mcp-search/sn-session/probe", {
    method: "POST",
    body: JSON.stringify({ cookie, userAgent })
  });
}

export function clearCeidgApiKey(): Promise<{ status: McpConnectorStatusResponse }> {
  return json(
    "/api/admin/mcp-connectors/ceidg/key",
    {
      method: "DELETE"
    }
  );
}

export type McpSearchSource = {
  id: string;
  group: string;
  label: string;
  ready: boolean;
  lastCheck?: McpServerCheck;
};

export type McpToolInputProperty = {
  type?: string;
  description?: string;
  enum?: string[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  items?: {
    type?: string;
  };
};

export type McpSearchTool = {
  name: string;
  description?: string;
  inputSchema: {
    type?: string;
    properties?: Record<string, McpToolInputProperty>;
    required?: string[];
  };
};

export type McpSearchQueryResponse = {
  source: string;
  tool: string;
  ok: boolean;
  result: unknown;
};

export type McpSourcePreview =
  | { kind: "html"; url: string; html: string }
  | { kind: "pdf"; url: string; base64: string };

// Page of an official source (search result) fetched by the runtime without scripts.
// Widget: rejestracja ramki (zalogowany użytkownik) i adres ramki z własnym CSP runtime.
export function registerChatWidget(widget: ChatWidget): Promise<{ widgetId: string }> {
  return json("/api/widgets", { method: "POST", body: JSON.stringify({ widget }) });
}

export function chatWidgetFrameUrl(widgetId: string): string {
  return `${apiBase()}/api/widgets/frame/${widgetId}`;
}

export type ProvisionPreview = {
  kind: "html";
  html: string;
  anchor: string;
  eli: string;
  article: string;
  unit: string | null;
  unitFound: boolean;
  copyFetchedAt: string;
  sourceUrl: string;
};

export function previewProvision(claim: string, sourceUrl?: string): Promise<ProvisionPreview> {
  return json<ProvisionPreview>("/api/core-law/provision-preview", {
    method: "POST",
    body: JSON.stringify({ claim, ...(sourceUrl ? { sourceUrl } : {}) })
  });
}

export type CaseLawPreview = {
  url: string;
  html: string;
  anchor: string;
  match: "EXACT" | "PARTIAL" | "SIGNATURE" | "NONE";
  chars: number;
  source?: "LOCAL" | "NETWORK";
  storedAt?: string;
};

// Pełny tekst orzeczenia/interpretacji z oficjalnego źródła, cytowany fragment zaznaczony.
export function previewCaseLaw(input: {
  sourceUrl: string;
  passage?: string;
  signature?: string;
  attributed?: string;
  caseId?: string;
}): Promise<CaseLawPreview> {
  return json<CaseLawPreview>("/api/case-law/preview", { method: "POST", body: JSON.stringify(input) });
}

export type CaseLawCopy = {
  cardUrl: string;
  court: string;
  signature?: string;
  date?: string;
  form?: string;
  text: string;
  sha256: string;
  fetchedAt: string;
};

// Kopia orzeczenia zapisana w aplikacji (do akt sprawy); źródłem jest karta orzeczenia.
export function copyCaseLaw(input: { sourceUrl: string; signature?: string; caseId?: string }): Promise<CaseLawCopy> {
  return json<CaseLawCopy>("/api/case-law/copy", { method: "POST", body: JSON.stringify(input) });
}

// Orzeczenie wskazane przez użytkownika (karta, sygnatura SN, blob: z sygnaturą) pobrane z bazy urzędowej.
export function resolveCaseLaw(input: { cardUrl?: string; signature?: string; caseId?: string }): Promise<CaseLawCopy> {
  return json<CaseLawCopy>("/api/case-law/resolve", { method: "POST", body: JSON.stringify(input) });
}

export type CaseLawCatalogEntry = Omit<CaseLawCopy, "text"> & { chars: number; snippet?: string };

// Baza orzeczeń serwera (tryb serwerowy): synchronizacja całych źródeł, stan każdego źródła.
export type CaseLawSyncRun = { at: string | null; requests: number; stored: number; duplicates: number; error?: string; waiting?: string; held?: boolean };
export type CaseLawBody = {
  body: string;
  documents: number;
  group?: "ADWOKACI" | "RADCOWIE";
  run?: string;
  running?: boolean;
  lastRun?: CaseLawSyncRun | null;
  notPublished?: string;
};

export type CaseLawServerDocument = { id: string; court: string; signatures: string[]; date: string | null; kind: string | null; url: string | null };

export function getCaseLawServerDocuments(source: string, court: string, offset = 0): Promise<{ total: number; items: CaseLawServerDocument[] }> {
  const params = new URLSearchParams({ source, offset: String(offset) });
  if (court) params.set("court", court);
  return json(`/api/case-law/server/documents?${params.toString()}`);
}

export type CaseLawServerStatus = {
  active: boolean;
  /** Server mode: every source on this schedule, in full first, then only what is new. */
  schedule?: { intervalMinutes: number; nextAt: string | null };
  sources: Array<{ source: string; label: string; documents: number; progress: string; phase?: "NONE" | "PARTIAL" | "COMPLETE"; running: boolean; building?: boolean; refreshing?: boolean; lastRun: CaseLawSyncRun | null; bodies?: CaseLawBody[] }>;
  notBulk: Array<{ source: string; reason: string }>;
  split?: { done: boolean; remaining: number; blocked: { source: string; neededBytes: number; freeBytes: number } | null } | null;
  /** Acts of the repealed law held here. */
  repealedLaw?: number;
};

export function getCaseLawLibrary(query = ""): Promise<{ enabled: boolean; available: boolean; entries: CaseLawCatalogEntry[]; server?: CaseLawServerStatus }> {
  return json(`/api/case-law/library${query ? `?q=${encodeURIComponent(query)}` : ""}`);
}

export function runCaseLawSource(source: string): Promise<{ started: boolean; server: CaseLawServerStatus }> {
  return json("/api/case-law/sync/run", { method: "POST", body: JSON.stringify({ source }) });
}

// "Buduj bazę" / "Zatrzymaj" (administrator): one source downloaded on request until caught up.
export function buildCaseLawSource(source: string, stop = false): Promise<{ changed: boolean; server: CaseLawServerStatus }> {
  return json("/api/case-law/build", { method: "POST", body: JSON.stringify({ source, stop }) });
}

// "Resetuj źródło" (administrator): the source's documents and saved place removed, its build starts again.
export function resetCaseLawSource(source: string): Promise<{ removed: number; server: CaseLawServerStatus }> {
  return json("/api/case-law/reset", { method: "POST", body: JSON.stringify({ source }) });
}

export function setCaseLawLibrary(enabled: boolean): Promise<{ enabled: boolean }> {
  return json("/api/case-law/library", { method: "PUT", body: JSON.stringify({ enabled }) });
}

// A package of the local database of rulings (gzip JSON lines; each document keeps its source).
export async function exportCaseLawPackage(sources: string[]): Promise<{ blob: Blob; filename: string }> {
  const query = sources.length ? `?sources=${encodeURIComponent(sources.join(","))}` : "";
  const response = await fetch(`${apiBase()}/api/case-law/export${query}`, { headers: authorizationHeaders() });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? `HTTP_${response.status}`, response.status);
  }
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "orzeczenia.lexcl.gz";
  return { blob: await response.blob(), filename };
}

// Desktop: the package goes straight into the chosen file; it never passes through the window.
export async function exportCaseLawPackageToFile(sources: string[], target: string): Promise<{ path: string; filename: string; bytes: number }> {
  const response = await fetch(`${apiBase()}/api/case-law/export-to-file`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", ...authorizationHeaders() },
    body: JSON.stringify({ path: target, sources })
  });
  const payload = (await response.json().catch(() => ({}))) as { path: string; filename: string; bytes: number } | ApiFailure;
  if (!response.ok) {
    throw new ApiError((payload as ApiFailure).error || `HTTP_${response.status}`, response.status);
  }
  return payload as { path: string; filename: string; bytes: number };
}

/** The ready bases published on GitHub, one per source, and the loading of those asked for. */
export type PublishedPackage = { source: string; label: string; documents: number; held: number; withoutText: number; updatedAt: string | null; bytes: number; files: number; taken: boolean };
export type PublishedProgress = {
  label: string;
  state: "WAITING" | "DOWNLOADING" | "IMPORTING" | "DONE" | "STOPPED" | "FAILED";
  files: number; filesDone: number; bytes: number; bytesDone: number;
  imported: number; repaired: number; skipped: number; invalid: number; error: string | null;
};
type PublishedReply = { progress: Record<string, PublishedProgress>; server: CaseLawServerStatus };

export function getPublishedBases(progressOnly = false): Promise<PublishedReply & { packages: PublishedPackage[] }> {
  return json(`/api/case-law/published${progressOnly ? "?progress=1" : ""}`);
}

export function takePublishedBases(sources: string[]): Promise<PublishedReply> {
  return json("/api/case-law/published", { method: "POST", body: JSON.stringify({ sources }) });
}

export function stopPublishedBases(): Promise<PublishedReply> {
  return json("/api/case-law/published", { method: "POST", body: JSON.stringify({ stop: true }) });
}

export type CaseLawImportResult = { format: string | null; imported: number; repaired?: number; skipped: number; invalid: number; sources: Record<string, number> };

export async function importCaseLawPackage(file: File): Promise<CaseLawImportResult & { server: CaseLawServerStatus }> {
  const response = await fetch(`${apiBase()}/api/case-law/import`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": /\.gz$/i.test(file.name) ? "application/gzip" : "application/x-ndjson", ...authorizationHeaders() },
    body: await binaryBody(file)
  });
  const payload = (await response.json().catch(() => null)) as (CaseLawImportResult & { server: CaseLawServerStatus; error?: string }) | null;
  if (!response.ok || !payload) throw new ApiError(payload?.error ?? `HTTP_${response.status}`, response.status);
  return payload;
}

// Papier firmowy: the sender of the user's letters (Settings), put into each letter's file.
export type LetterSender = { name: string; address: string; contact: string; templateId: string; docxComposer?: "app" | "model"; logo: boolean; signature?: boolean };

export function getLetterSender(): Promise<LetterSender> {
  return json("/api/letter-sender");
}

export function saveLetterSender(sender: LetterSender): Promise<LetterSender> {
  return json("/api/letter-sender", { method: "PUT", body: JSON.stringify(sender) });
}

export function saveLetterLogo(file: File | null): Promise<LetterSender> {
  return saveLetterImage("logo", file);
}

/** The graphic signature or stamp above the signature line of letters. */
export function saveLetterSignature(file: File | null): Promise<LetterSender> {
  return saveLetterImage("signature", file);
}

async function saveLetterImage(kind: "logo" | "signature", file: File | null): Promise<LetterSender> {
  if (!file) return json(`/api/letter-sender/${kind}`, { method: "DELETE" });
  const response = await fetch(`${apiBase()}/api/letter-sender/${kind}`, {
    method: "PUT",
    headers: { Accept: "application/json", "Content-Type": file.type === "image/png" ? "image/png" : "image/jpeg", ...authorizationHeaders() },
    body: await binaryBody(file)
  });
  const payload = (await response.json().catch(() => null)) as (LetterSender & { error?: string }) | null;
  if (!response.ok || !payload) throw new ApiError(payload?.error ?? `HTTP_${response.status}`, response.status);
  return payload;
}

export type DomainFallbackChoice = "off" | "session" | "local/bielik-11b-v3-q4km" | "local/mistral-nemo-12b-q4km";

export function getLocalOffline(): Promise<{ enabled: boolean; forced: boolean }> {
  return json("/api/settings/local-offline");
}

export function setLocalOffline(enabled: boolean): Promise<{ enabled: boolean }> {
  return json("/api/settings/local-offline", { method: "PUT", body: JSON.stringify({ enabled }) });
}

export type SearchEngineName = "startpage" | "searxng" | "duckduckgo" | "firecrawl" | "gemini" | "claude" | "openai";

export type SearchEngineScore = {
  engine: SearchEngineName;
  score: number;
  availability: number;
  officialSources: number;
  freeSources?: number;
  relevance: number;
  medianMs: number | null;
  queries: number;
  answered: number;
  error?: string;
  // SearXNG only (newer runtimes): its source engines that answered and those that refused.
  engines?: { answered: Array<{ name: string; results: number }>; refused: Array<{ name: string; reason: string }> };
};

export type WebSearchSettings = {
  searxngUrl: string;
  order: SearchEngineName[];
  effectiveOrder: SearchEngineName[];
  engines: SearchEngineName[];
  lastTest: { testedAt: string; scores: SearchEngineScore[] } | null;
  searxngUrlForced: boolean;
  firecrawlConfigured: boolean;
  firecrawlKeyForced: boolean;
  providerForced: string | null;
  startpageSession: boolean;
  /** Keep the Startpage session after a restart (cookies sealed on this computer). */
  startpageSessionKeep: boolean;
  startpageSessionSaved: boolean;
  startpageSessionActive?: boolean;
  /** Claude through the account: its own WebSearch/WebFetch (identifying data blocked). */
  accountModelWebSearch?: boolean;
  /** The browser the model drives (on unless turned off). */
  modelBrowser?: boolean;
};

export function setModelBrowser(modelBrowser: boolean): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ modelBrowser }) });
}

export function setAccountModelWebSearch(accountModelWebSearch: boolean): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ accountModelWebSearch }) });
}

export function setStartpageSession(startpageSession: boolean): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ startpageSession }) });
}

export function setStartpageSessionKeep(startpageSessionKeep: boolean): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ startpageSessionKeep }) });
}

export function getWebSearchSettings(): Promise<WebSearchSettings> {
  return json("/api/settings/web-search");
}

export type LocalSearxngResult = {
  directory: string;
  url: string;
  engine: "docker" | "podman" | null;
  started: boolean;
  reachable: boolean;
  commands: string[];
  error?: string;
  /** The system the application's server runs on ("linux": a server, Docker Engine instead of Docker Desktop). */
  platform?: string;
};

export function setupLocalSearxng(install = false): Promise<{ local: LocalSearxngResult; settings: WebSearchSettings }> {
  return json("/api/settings/web-search/searxng-local", { method: "POST", body: JSON.stringify({ start: true, install }) });
}

/** The browser for reading pages (Chromium in Docker on this computer): whether it answers. */
export function getLocalBrowser(): Promise<{ ready: boolean }> {
  return json("/api/settings/web-search/browser");
}

export function setupLocalBrowser(install = false): Promise<{ local: LocalSearxngResult; ready: boolean }> {
  return json("/api/settings/web-search/browser", { method: "POST", body: JSON.stringify({ install }) });
}

export function setSearxngUrl(searxngUrl: string): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ searxngUrl }) });
}

export function setFirecrawlApiKey(firecrawlApiKey: string): Promise<WebSearchSettings> {
  return json("/api/settings/web-search", { method: "PUT", body: JSON.stringify({ firecrawlApiKey }) });
}

export function runWebSearchTest(): Promise<WebSearchSettings> {
  return json("/api/settings/web-search/test", { method: "POST", body: "{}" });
}

export function getDomainFallback(): Promise<{ choice: DomainFallbackChoice; choices: DomainFallbackChoice[] }> {
  return json("/api/settings/domain-fallback");
}

export function setDomainFallback(choice: DomainFallbackChoice): Promise<{ choice: DomainFallbackChoice }> {
  return json("/api/settings/domain-fallback", { method: "PUT", body: JSON.stringify({ choice }) });
}

export type JurisdictionOption = {
  pack: string;
  country: string;
  name: string;
  language: string;
  currency: string;
  connectors: string[];
  missing: string[];
};

export type LegalSystemOption = { code: string; name: string;
  // Legal family (category in Settings): civil law, Nordic, mixed or common law.
  family?: "kontynentalne" | "nordyckie" | "mieszane" | "common-law";
  familyLabel?: string;
  familyNote?: string; reading: string; note: string; portal: string; pack: string | null };

/** The chosen country's own database of acts (none for Poland: its core-law copy is reported elsewhere). */
export type CountryLawDatabase = { name: string; portal: string; acts: number; actsWithText: number; scans: number; failed: number; judgments: number; judgmentsWithText: number; repealed: number; repealedWithText: number; listed: number; done: number; catalogueAt: string | null; running: boolean };
export type JurisdictionSettings = { active: string; country: string; lawDatabase?: CountryLawDatabase | null; countries: LegalSystemOption[]; jurisdictions: JurisdictionOption[] };

export function getJurisdiction(): Promise<JurisdictionSettings> {
  return json("/api/settings/jurisdiction");
}

export function setJurisdiction(pack: string): Promise<JurisdictionSettings> {
  return json("/api/settings/jurisdiction", { method: "PUT", body: JSON.stringify({ pack }) });
}

/** The legal system the application applies: one country, the others off. */
export function setLegalSystem(country: string): Promise<JurisdictionSettings> {
  return json("/api/settings/jurisdiction", { method: "PUT", body: JSON.stringify({ country }) });
}

export type LegiIndexStatus = {
  built: { built: string; codes: number; versions: number; archive: string } | null;
  build: { state: "BUILDING" | "FAILED"; files: number; error?: string; started: string } | null;
};

export function getLegiIndex(): Promise<LegiIndexStatus> {
  return json("/api/settings/legal-sources/legi");
}

export function buildLegiIndex(): Promise<LegiIndexStatus> {
  return json("/api/settings/legal-sources/legi/build", { method: "POST", body: "{}" });
}

export function removeCaseLawLibraryEntry(cardUrl: string): Promise<{ removed: boolean }> {
  return json("/api/case-law/library/remove", { method: "POST", body: JSON.stringify({ cardUrl }) });
}

export function previewMcpSource(url: string): Promise<McpSourcePreview> {
  return json<McpSourcePreview>("/api/mcp-search/source-preview", {
    method: "POST",
    body: JSON.stringify({ url })
  });
}

export function getMcpSearchSources(): Promise<{ package: McpPackageInfo; sources: McpSearchSource[] }> {
  return json("/api/mcp-search/sources");
}

export function getMcpSearchTools(
  source: string
): Promise<{ source: string; tools: McpSearchTool[] }> {
  return json(`/api/mcp-search/sources/${encodeURIComponent(source)}/tools`);
}

export function queryMcpSearch(
  source: string,
  tool: string,
  args: Record<string, unknown>
): Promise<McpSearchQueryResponse> {
  return json<McpSearchQueryResponse>(
    "/api/mcp-search/query",
    {
      method: "POST",
      body: JSON.stringify({ source, tool, arguments: args })
    }
  );
}

export type AnomalySeverity = "WARN" | "ERROR";
export type AnomalyArea = "SKILL_PATH" | "CORPUS" | "GATE" | "SESSION" | "EXECUTION";

export type AnomalyEntry = {
  at: string;
  severity: AnomalySeverity;
  area: AnomalyArea;
  code: string;
  provider?: string;
  model?: string;
  sessionId?: string;
  target?: string;
  detail?: Record<string, string | number | boolean | string[]>;
};

export type AnomalySummaryRow = {
  severity: AnomalySeverity;
  area: AnomalyArea;
  code: string;
  target: string | null;
  count: number;
  lastAt: string;
  providers: string[];
};

export function getAnomalies(filter: { severity?: AnomalySeverity; since?: string; limit?: number } = {}):
  Promise<{ file: string; summary: AnomalySummaryRow[]; entries: AnomalyEntry[] }> {
  const params = new URLSearchParams();
  if (filter.severity) params.set("severity", filter.severity);
  if (filter.since) params.set("since", filter.since);
  if (filter.limit) params.set("limit", String(filter.limit));
  const query = params.toString();
  return json(`/api/diagnostics/anomalies${query ? `?${query}` : ""}`);
}

// Faktura w PDF z logo wystawcy (z ustawień). logoOmitted: logo, którego nie dało się osadzić.
export async function exportInvoicePdf(invoiceId: string): Promise<{ blob: Blob; filename: string; logoOmitted: boolean }> {
  const response = await fetch(`${apiBase()}/api/invoices/${encodeURIComponent(invoiceId)}/pdf`, {
    headers: authorizationHeaders()
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? `HTTP_${response.status}`, response.status);
  }
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "Faktura.pdf";
  return { blob: await response.blob(), filename, logoOmitted: Boolean(response.headers.get("x-lex-invoice-logo")) };
}

export async function exportAnomalies(): Promise<Blob> {
  const response = await fetch(`${apiBase()}/api/diagnostics/anomalies/export`, {
    headers: authorizationHeaders()
  });
  if (!response.ok) throw new ApiError(`HTTP_${response.status}`, response.status);
  return response.blob();
}

export async function clearAnomalies(): Promise<void> {
  const response = await fetch(`${apiBase()}/api/diagnostics/anomalies`, {
    method: "DELETE",
    headers: authorizationHeaders()
  });
  if (!response.ok) throw new ApiError(`HTTP_${response.status}`, response.status);
}

// Faktury i KSeF (dane użytkownika szyfrowane jego kluczem; token nie wraca z API).

export type KsefEnvironment = "test" | "production";

export type KsefSettings = {
  environment: KsefEnvironment;
  tokenConfigured: boolean;
  tokenHint?: string;
  tokenSetAt?: string;
  contextNip?: string;
};

export type InvoiceParty = {
  name: string;
  nip?: string;
  address: string;
  countryCode?: string;
};

export type InvoiceLine = {
  name: string;
  unit: string;
  quantity: string;
  unitNetPrice: string;
  vatRate: string;
  discount?: string;
};

export type InvoiceAnnotations = {
  cashMethod?: boolean;
  selfBilling?: boolean;
  reverseCharge?: boolean;
  splitPayment?: boolean;
  exemptionBasis?: string;
};

export type NumberingSettings = {
  pattern: string;
  reset: "monthly" | "yearly" | "never";
  padding: number;
};

export type InvoiceRequirementStatus = "UNVERIFIED" | "VERIFIED" | "MISMATCH" | "NOT_FOUND";

export type InvoiceRequirementsReport = {
  eli: string;
  article: string;
  sourceUrl?: string;
  statusDate?: string;
  retrievedAt?: string;
  requirements: Array<{
    id: string;
    point: string;
    label: string;
    fields: string[];
    condition?: string;
    status: InvoiceRequirementStatus;
    excerpt?: string;
  }>;
  uncoveredPoints: Array<{ point: string; excerpt: string }>;
  error?: string;
};

export type InvoiceLogo = {
  mediaType: "image/png" | "image/jpeg";
  fileName: string;
  base64: string;
  uploadedAt: string;
};

export type InvoiceDraft = {
  number: string;
  issueDate: string;
  saleDate?: string;
  placeOfIssue?: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  lines: InvoiceLine[];
  currency: string;
  paymentMethod?: string;
  paymentDueDate?: string;
  bankAccount?: string;
  notes?: string;
  annotations?: InvoiceAnnotations;
};

export type InvoiceTotals = {
  byRate: Array<{ vatRate: string; net: string; vat: string; gross: string }>;
  net: string;
  vat: string;
  gross: string;
};

export type InvoiceView = InvoiceDraft & {
  invoiceId: string;
  status: "DRAFT" | "ISSUED";
  basedOnInvoiceId?: string;
  createdAt: string;
  updatedAt: string;
  totals: InvoiceTotals;
};

export type InvoiceSort = "date-desc" | "date-asc" | "client-asc" | "client-desc";

export type InvoicePaymentMethod = "przelew" | "gotówka" | "zapłacono";

export type InvoiceDefaults = {
  paymentMethod: InvoicePaymentMethod;
  paymentTermDays: number;
  vatRate: string;
};

export type InvoiceSettingsResponse = {
  ksef: KsefSettings;
  seller?: InvoiceParty;
  logo?: InvoiceLogo;
  defaults?: InvoiceDefaults;
  numbering?: NumberingSettings;
};

export function setInvoiceDefaults(defaults: InvoiceDefaults): Promise<{ defaults: InvoiceDefaults }> {
  return json("/api/invoices/settings/defaults", {
    method: "PUT",
    body: JSON.stringify({ defaults })
  });
}

export function getInvoiceSettings(): Promise<InvoiceSettingsResponse> {
  return json<InvoiceSettingsResponse>("/api/invoices/settings");
}

export function setKsefToken(token: string, contextNip?: string): Promise<{ ksef: KsefSettings }> {
  return json("/api/invoices/settings/ksef-token", {
    method: "PUT",
    body: JSON.stringify({ token, ...(contextNip ? { contextNip } : {}) })
  });
}

export function clearKsefToken(): Promise<{ ksef: KsefSettings }> {
  return json("/api/invoices/settings/ksef-token", { method: "DELETE" });
}

export function setKsefEnvironment(
  environment: KsefEnvironment,
  confirmProduction = false
): Promise<{ ksef: KsefSettings }> {
  return json("/api/invoices/settings/ksef-environment", {
    method: "PUT",
    body: JSON.stringify({ environment, confirmProduction })
  });
}

export function setInvoiceSeller(seller: InvoiceParty): Promise<{ seller: InvoiceParty }> {
  return json("/api/invoices/settings/seller", {
    method: "PUT",
    body: JSON.stringify({ seller })
  });
}

export function setInvoiceLogo(logo: {
  mediaType: string;
  base64: string;
  fileName: string;
}): Promise<{ logo: InvoiceLogo }> {
  return json("/api/invoices/settings/logo", {
    method: "PUT",
    body: JSON.stringify(logo)
  });
}

export function clearInvoiceLogo(): Promise<{ ok: true }> {
  return json("/api/invoices/settings/logo", { method: "DELETE" });
}

export function listInvoices(query: string, sort: InvoiceSort): Promise<{ invoices: InvoiceView[] }> {
  const params = new URLSearchParams({ sort });
  if (query.trim()) params.set("q", query.trim());
  return json(`/api/invoices?${params.toString()}`);
}

export function createInvoice(invoice: InvoiceDraft): Promise<{ invoice: InvoiceView }> {
  return json("/api/invoices", { method: "POST", body: JSON.stringify({ invoice }) });
}

export function updateInvoice(invoiceId: string, invoice: InvoiceDraft): Promise<{ invoice: InvoiceView }> {
  return json(`/api/invoices/${encodeURIComponent(invoiceId)}`, {
    method: "PUT",
    body: JSON.stringify({ invoice })
  });
}

export function deleteInvoice(invoiceId: string): Promise<{ ok: true }> {
  return json(`/api/invoices/${encodeURIComponent(invoiceId)}`, { method: "DELETE" });
}

export function issueInvoice(invoiceId: string): Promise<{ invoice: InvoiceView }> {
  return json(`/api/invoices/${encodeURIComponent(invoiceId)}/issue`, { method: "POST" });
}

// Wzór faktury do wielokrotnego użytku (nabywca, pozycje, płatność).
export type InvoiceTemplate = {
  templateId: string;
  name: string;
  buyer: InvoiceParty;
  lines: InvoiceLine[];
  currency: string;
  paymentMethod?: string;
  paymentTermDays?: number;
  bankAccount?: string;
  placeOfIssue?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type InvoiceTemplateInput = Omit<InvoiceTemplate, "templateId" | "createdAt" | "updatedAt">;

export function listInvoiceTemplates(): Promise<{ templates: InvoiceTemplate[] }> {
  return json("/api/invoices/templates");
}

export function saveInvoiceTemplate(
  template: InvoiceTemplateInput,
  templateId?: string
): Promise<{ template: InvoiceTemplate }> {
  return json(templateId ? `/api/invoices/templates/${encodeURIComponent(templateId)}` : "/api/invoices/templates", {
    method: templateId ? "PUT" : "POST",
    body: JSON.stringify({ template })
  });
}

export function deleteInvoiceTemplate(templateId: string): Promise<{ ok: true }> {
  return json(`/api/invoices/templates/${encodeURIComponent(templateId)}`, { method: "DELETE" });
}

export function duplicateInvoice(invoiceId: string): Promise<{ invoice: InvoiceView }> {
  return json(`/api/invoices/${encodeURIComponent(invoiceId)}/duplicate`, { method: "POST" });
}

// Bez tematu: art. 106e; "vat-rate": fragmenty ustawy o VAT z frazą stawki, z ELI.
export function getInvoiceLegalBasis(topic?: "vat-rate"): Promise<{
  eli: string;
  article?: string;
  search?: string;
  ok: boolean;
  result: unknown;
  retrievedAt: string;
  report: InvoiceRequirementsReport;
  secondarySources: string[];
}> {
  return json(topic ? `/api/invoices/legal-basis?topic=${topic}` : "/api/invoices/legal-basis");
}

export function getInvoiceRequirements(): Promise<{
  report: InvoiceRequirementsReport;
  secondarySources: string[];
}> {
  return json("/api/invoices/requirements");
}

export function setInvoiceNumbering(
  numbering: NumberingSettings | null
): Promise<{ numbering: NumberingSettings | null }> {
  return json("/api/invoices/settings/numbering", {
    method: "PUT",
    body: JSON.stringify({ numbering })
  });
}

export function previewInvoiceNumber(issueDate: string): Promise<{ number: string | null }> {
  return json(`/api/invoices/next-number?issueDate=${encodeURIComponent(issueDate)}`);
}

// Ustawienia -> Integracje: konto Google (Gmail i Dysk tylko do odczytu).
export type GoogleWorkspaceStatus = {
  configured: boolean;
  connected: boolean;
  email?: string;
  gmail: boolean;
  drive: boolean;
  connectedAt?: string;
};

export type GoogleFlowStart = { flowId: string; flowToken: string; authorizationUrl: string };

export type GmailThreadSummary = { id: string; subject: string; from: string; date: string; snippet: string; messages: number };

export type DriveItem = { id: string; name: string; mimeType: string; folder: boolean; size?: number; modifiedTime?: string };

export function getGoogleWorkspaceStatus(): Promise<GoogleWorkspaceStatus> {
  return json("/api/google/workspace/status");
}

export function startGoogleWorkspaceConnect(): Promise<GoogleFlowStart> {
  return json("/api/google/workspace/connect", { method: "POST", body: JSON.stringify({}) });
}

export function googleWorkspaceConnectResult(
  flow: Pick<GoogleFlowStart, "flowId" | "flowToken">
): Promise<{ status: "PENDING" | "DONE" | "FAILED"; result?: GoogleWorkspaceStatus; error?: string }> {
  return json("/api/google/workspace/connect/result", { method: "POST", body: JSON.stringify(flow) });
}

export function disconnectGoogleWorkspace(): Promise<GoogleWorkspaceStatus> {
  return json("/api/google/workspace/disconnect", { method: "POST", body: JSON.stringify({}) });
}

export function searchGmailThreads(q: string, pageToken?: string): Promise<{ threads: GmailThreadSummary[]; nextPageToken?: string }> {
  const params = new URLSearchParams({ q });
  if (pageToken) params.set("pageToken", pageToken);
  return json(`/api/google/gmail/threads?${params}`);
}

export function listDriveFiles(options: { folderId?: string; q?: string; pageToken?: string }): Promise<{ items: DriveItem[]; nextPageToken?: string }> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value) params.set(key, value);
  return json(`/api/google/drive/files?${params}`);
}

export function importFromGoogle(
  caseId: string,
  selection: { gmailThreadIds?: string[]; driveFileIds?: string[] }
): Promise<{ files: unknown[] }> {
  return json(`/api/cases/${encodeURIComponent(caseId)}/google/import`, { method: "POST", body: JSON.stringify(selection) });
}

export type MicrosoftStatus = { configured: boolean; connected: boolean; email?: string; sharepoint: boolean; connectedAt?: string };

export type MicrosoftItem = { id: string; name: string; folder: boolean; kind: "file" | "folder" | "site" | "library"; size?: number; modified?: string };

export function getMicrosoftStatus(): Promise<MicrosoftStatus> {
  return json("/api/microsoft/status");
}

export function startMicrosoftConnect(): Promise<GoogleFlowStart> {
  return json("/api/microsoft/connect", { method: "POST", body: JSON.stringify({}) });
}

export function microsoftConnectResult(
  flow: Pick<GoogleFlowStart, "flowId" | "flowToken">
): Promise<{ status: "PENDING" | "DONE" | "FAILED"; result?: MicrosoftStatus; error?: string }> {
  return json("/api/microsoft/connect/result", { method: "POST", body: JSON.stringify(flow) });
}

export function disconnectMicrosoft(): Promise<MicrosoftStatus> {
  return json("/api/microsoft/disconnect", { method: "POST", body: JSON.stringify({}) });
}

export function listMicrosoftFiles(options: { place?: string; q?: string; next?: string }): Promise<{ items: MicrosoftItem[]; next?: string }> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) if (value) params.set(key, value);
  return json(`/api/microsoft/files?${params}`);
}

export function importFromMicrosoft(caseId: string, itemIds: string[]): Promise<{ files: unknown[] }> {
  return json(`/api/cases/${encodeURIComponent(caseId)}/microsoft/import`, { method: "POST", body: JSON.stringify({ itemIds }) });
}

export type UserGroup = { groupId: string; name: string; memberUserIds: string[]; createdAt: string; updatedAt: string };

export function listUserGroups(): Promise<{ groups: UserGroup[] }> {
  return json("/api/user-groups");
}

export type CaseTeamAssignments = {
  teams: Array<Pick<UserGroup, "groupId" | "name">>;
  assignments: Array<{ caseId: string; groupId: string }>;
};

export function listCaseTeamAssignments(): Promise<CaseTeamAssignments> {
  return json("/api/case-team-assignments");
}

export async function setCaseTeamAssignment(caseId: string, groupId: string, assigned: boolean): Promise<void> {
  const route = `/api/cases/${encodeURIComponent(caseId)}/team-assignments/${encodeURIComponent(groupId)}`;
  await json(route, { method: assigned ? "PUT" : "DELETE" });
}

export function createUserGroup(input: { name: string; memberUserIds: string[] }): Promise<UserGroup> {
  return json("/api/user-groups", { method: "POST", body: JSON.stringify(input) });
}

export function updateUserGroup(groupId: string, input: { name?: string; memberUserIds?: string[] }): Promise<UserGroup> {
  return json(`/api/user-groups/${encodeURIComponent(groupId)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function deleteUserGroup(groupId: string): Promise<void> {
  await json(`/api/user-groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
}

export type GroupShareResult = { granted: string[]; skipped: Array<{ userId: string; reason: string }> };

export function shareCaseWithGroup(
  caseId: string,
  input: { groupId: string; role: "EDITOR" | "ANALYST" | "VIEWER"; canReidentify: boolean }
): Promise<GroupShareResult> {
  return json(`/api/cases/${encodeURIComponent(caseId)}/access/group`, { method: "POST", body: JSON.stringify(input) });
}

// The anonymized version of a stored .docx as .docx (formatting kept, values as symbols).
export function anonymizedDocx(
  caseId: string,
  uploadId: string,
  documentId: string
): Promise<{ filename: string; mediaType: string; data: string; warnings: string[] }> {
  return json(`/api/cases/${encodeURIComponent(caseId)}/files/${encodeURIComponent(uploadId)}/anonymized-docx`, {
    method: "POST",
    body: JSON.stringify({ documentId })
  });
}

// ---- Tryb serwerowy (konta rejestrowane e-mailem, plany, globalne klucze API i limit, podgląd tur) ----

export type ServerModeStatus = {
  serverMode: boolean;
  registration: boolean;
};

// Dostęp przez przeglądarkę: LOCAL — tylko ten komputer (127.0.0.1), NETWORK — także z sieci,
// PROXY — z internetu przez serwer pośredniczący na tym komputerze (adres publiczny https://).
export type NetworkAccess = "LOCAL" | "NETWORK" | "PROXY";
export type BrowserProtocol = "HTTPS" | "HTTP";

export type ServerSettings = {
  serverMode: boolean;
  forced: boolean;
  // LEX_NETWORK_ACCESS_FORCE: the access is fixed by the server's configuration.
  networkForced?: boolean;
  networkAccess: NetworkAccess;
  browserProtocol: BrowserProtocol;
  browser: {
    state: "OFF" | "LISTENING" | "UNAVAILABLE";
    port: number;
    protocol: "https" | "http";
    certificate: { fingerprint256: string; validTo: string; custom: boolean; names: string[] } | null;
    networkAccess: NetworkAccess;
    addresses: string[];
    error?: string;
  } | null;
  publicBaseUrl: string;
  defaultPlanId: string | null;
  smtp: { host: string; port: number; secure: boolean; user: string; from: string; passwordSet: boolean } | null;
  mailConfigured: boolean;
  // Suma tokenów wszystkich kont w miesiącu (UTC); null: bez limitu globalnego.
  globalMonthlyTokenLimit: number | null;
  globalUsage: MonthlyTokenUsage;
  month: string;
};

export type ServerSettingsInput = {
  publicBaseUrl?: string;
  defaultPlanId?: string | null;
  // 0 albo null: bez limitu globalnego.
  globalMonthlyTokenLimit?: number | null;
  smtp?: { host: string; port: number; secure: boolean; user: string; from: string; password?: string; clearPassword?: boolean };
};

export type ServerPlan = {
  planId: string;
  name: string;
  monthlyTokenLimit: number | null;
  allowedProviders: ProviderId[];
  externalSubscriptionId: string | null;
};

export type ServerPlanInput = Omit<ServerPlan, "planId">;

export type MonthlyTokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  modelCalls: number;
};

export type ServerAccount = AuthenticatedUser & {
  emailVerified: boolean;
  planId: string | null;
  planName: string | null;
  usage: MonthlyTokenUsage;
  monthlyTokenLimit: number | null;
};

export type LiveTurn = {
  turnId: string;
  userId: string;
  loginName: string;
  caseId: string | null;
  skill: string | null;
  stage: string | null;
  step: number;
  totalSteps: number;
  inputTokens: number;
  outputTokens: number;
  status: "RUNNING" | "DONE" | "FAILED";
  startedAt: string;
  finishedAt?: string;
};

export type MyServerAccount = {
  plan: { name: string; monthlyTokenLimit: number | null } | null;
  usage: MonthlyTokenUsage;
  month: string;
};

// Tylko informacja, czy klucz jest ustawiony; sam klucz nie wraca z serwera.
export type ServerProviderKey = {
  provider: ProviderId;
  configured: boolean;
  updatedAt: string | null;
};

// Odpowiedź bez treści (204) albo błąd w formacie ApiFailure.
async function send(pathname: string, init: RequestInit, authenticated = true): Promise<void> {
  const response = await fetch(`${apiBase()}${pathname}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(authenticated ? authorizationHeaders() : {})
    }
  });
  if (response.ok) return;
  const failure = (await response.json().catch(() => ({}))) as Partial<ApiFailure>;
  if (authenticated && response.status === 401) {
    clearAuthSession();
    authenticationFailureHandler?.();
  }
  throw new ApiError(failure.error || `HTTP_${response.status}`, response.status, response.headers.get("retry-after") ?? undefined);
}

export async function getServerModeStatus(): Promise<ServerModeStatus> {
  try {
    return await json<ServerModeStatus>("/api/server-mode/status", undefined, { authenticated: false });
  } catch {
    // Starszy runtime bez trybu serwerowego.
    return { serverMode: false, registration: false };
  }
}

export function registerAccount(input: { email: string; displayName: string; password: string }): Promise<void> {
  return send("/api/server-mode/register", { method: "POST", body: JSON.stringify(input) }, false);
}

export function verifyEmail(token: string, password: string): Promise<void> {
  return send("/api/server-mode/verify-email", { method: "POST", body: JSON.stringify({ token, password }) }, false);
}

export function requestPasswordReset(email: string): Promise<void> {
  return send("/api/server-mode/password-reset/request", { method: "POST", body: JSON.stringify({ email }) }, false);
}

export function confirmPasswordReset(token: string, newPassword: string): Promise<void> {
  return send("/api/server-mode/password-reset/confirm", { method: "POST", body: JSON.stringify({ token, newPassword }) }, false);
}

export function getServerSettings(): Promise<ServerSettings> {
  return json<ServerSettings>("/api/server-mode/settings");
}

export function updateServerSettings(input: ServerSettingsInput): Promise<ServerSettings> {
  return json<ServerSettings>("/api/server-mode/settings", { method: "PUT", body: JSON.stringify(input) });
}

export function setServerModeEnabled(enabled: boolean): Promise<ServerSettings> {
  return json<ServerSettings>("/api/server-mode/enabled", { method: "PUT", body: JSON.stringify({ enabled }) });
}

export function setServerNetworkAccess(mode: NetworkAccess): Promise<ServerSettings> {
  return json<ServerSettings>("/api/server-mode/network", { method: "PUT", body: JSON.stringify({ mode }) });
}

export function setServerBrowserProtocol(protocol: BrowserProtocol): Promise<ServerSettings> {
  return json<ServerSettings>("/api/server-mode/browser-protocol", { method: "PUT", body: JSON.stringify({ protocol }) });
}

export function sendServerTestMail(to: string): Promise<void> {
  return send("/api/server-mode/smtp/test", { method: "POST", body: JSON.stringify({ to }) });
}

export async function listServerPlans(): Promise<ServerPlan[]> {
  return (await json<{ plans: ServerPlan[] }>("/api/server-mode/plans")).plans;
}

export async function saveServerPlan(planId: string | null, input: ServerPlanInput): Promise<ServerPlan> {
  const result = await json<{ plan: ServerPlan }>(planId ? `/api/server-mode/plans/${encodeURIComponent(planId)}` : "/api/server-mode/plans", {
    method: planId ? "PUT" : "POST",
    body: JSON.stringify(input)
  });
  return result.plan;
}

export function deleteServerPlan(planId: string): Promise<void> {
  return send(`/api/server-mode/plans/${encodeURIComponent(planId)}`, { method: "DELETE" });
}

export async function listServerAccounts(): Promise<ServerAccount[]> {
  return (await json<{ accounts: ServerAccount[] }>("/api/server-mode/accounts")).accounts;
}

export function assignServerPlan(userId: string, planId: string | null): Promise<void> {
  return send(`/api/server-mode/accounts/${encodeURIComponent(userId)}/plan`, { method: "PUT", body: JSON.stringify({ planId }) });
}

export function setServerAccountStatus(userId: string, status: "ACTIVE" | "DISABLED"): Promise<void> {
  return send(`/api/server-mode/accounts/${encodeURIComponent(userId)}/status`, { method: "PUT", body: JSON.stringify({ status }) });
}

export async function listLiveTurns(): Promise<LiveTurn[]> {
  return (await json<{ turns: LiveTurn[] }>("/api/server-mode/turns")).turns;
}

export function getMyServerAccount(): Promise<MyServerAccount> {
  return json<MyServerAccount>("/api/server-mode/me");
}

export async function listServerProviderKeys(): Promise<ServerProviderKey[]> {
  return (await json<{ providerKeys: ServerProviderKey[] }>("/api/server-mode/provider-keys")).providerKeys;
}

export async function setServerProviderKey(provider: ProviderId, apiKey: string): Promise<ServerProviderKey[]> {
  return (await json<{ providerKeys: ServerProviderKey[] }>(`/api/server-mode/provider-keys/${provider}`, { method: "PUT", body: JSON.stringify({ apiKey }) })).providerKeys;
}

export async function clearServerProviderKey(provider: ProviderId): Promise<ServerProviderKey[]> {
  return (await json<{ providerKeys: ServerProviderKey[] }>(`/api/server-mode/provider-keys/${provider}`, { method: "DELETE" })).providerKeys;
}

// --- Court of the case and its wokanda (runtime courts/wokanda.ts) ----------------------------

export type CaseCourtInfo = {
  nazwa: string;
  wydzial?: string;
  sygnatura?: string;
  zrodlo: "AKTA" | "PISMO" | "UZYTKOWNIK";
  at: string;
};

export type WokandaStatus = "PORTAL" | "BROWSER" | "NONE" | "UNREACHABLE";

export type WokandaCourtInfo = {
  nazwa: string;
  domena: string;
  status: WokandaStatus;
  system?: "MS_PORTAL" | "CMS_FORM" | "GET_FORM" | "POST_FORM" | "DRUPAL_VIEW" | "LIST";
  url?: string;
  powod?: string;
  sprawdzono?: string;
  zrodlo?: "WYDANIE" | "TEN_KOMPUTER";
  // The court's verification window was passed and its session is kept.
  sesja?: boolean;
};

export type WokandaHearing = {
  sygnatura: string;
  wydzial: string;
  data: string;
  godzina: string;
  sala: string;
  status: string;
  miejsce?: string;
  przewodniczacy?: string;
  sklad?: string;
  url: string;
};

export type WokandaCheck =
  | { state: "FOUND" | "NOT_FOUND"; court: string; signature: string; searchUrl: string; hearings: WokandaHearing[]; checkedAt: string; note?: string }
  | {
      state: "BROWSER_ONLY" | "NO_WOKANDA" | "UNREACHABLE";
      court: string;
      signature: string;
      url?: string;
      reason: string;
      checkedAt: string;
      // The court's browser verification, passed by the user in its window (as for sn.pl).
      verification?: { domain: string; url: string; savedSession: boolean };
    };

export function getCaseCourt(caseId: string): Promise<{ court: CaseCourtInfo | null; wokanda: WokandaCourtInfo | null }> {
  return json(`/api/cases/${caseId}/court`);
}

export function setCaseCourt(
  caseId: string,
  input: { nazwa?: string; wydzial?: string; sygnatura?: string }
): Promise<{ court: CaseCourtInfo | null; wokanda: WokandaCourtInfo | null }> {
  return json(`/api/cases/${caseId}/court`, { method: "PATCH", body: JSON.stringify(input) });
}

export function checkCaseWokanda(caseId: string): Promise<WokandaCheck> {
  return json(`/api/cases/${caseId}/wokanda`, { method: "POST", body: "{}" });
}

export function listWokandaCourts(): Promise<{ checkedAt: string; courts: WokandaCourtInfo[] }> {
  return json("/api/courts/wokanda");
}

export function recheckWokandaCourts(courts?: string[]): Promise<{ courts: WokandaCourtInfo[] }> {
  return json("/api/courts/wokanda/recheck", { method: "POST", body: JSON.stringify(courts ? { courts } : {}) });
}

/** A source the user has to verify in its window: sn.pl, or an official law source behind a bot check. */
export type SourceVerification = { source: "sn"; url: string } | { source: "law"; url: string; host: string; label: string };

/** keep: the user's "Gotowe" — the window's session is kept even when the probe does not pass. */
export function probeLawSourceSession(host: string, cookie: string, userAgent: string, keep = false): Promise<{ ready: boolean; kept?: boolean }> {
  return json("/api/law-sources/session/probe", { method: "POST", body: JSON.stringify({ host, cookie, userAgent, ...(keep ? { keep: true } : {}) }) });
}

/**
 * RPO, Rzecznik Finansowy: the window of the system browser on the source (opened by the runtime), and
 * the user's "Gotowe" that takes its session and closes it.
 */
export function openCheckWindow(source: string): Promise<{ open: boolean; reason?: "NO_BROWSER" | "START_FAILED" }> {
  return json("/api/law-sources/check-window/open", { method: "POST", body: JSON.stringify({ source }) });
}

export function confirmCheckWindow(source: string): Promise<{ ready: boolean; open: boolean }> {
  return json("/api/law-sources/check-window/confirm", { method: "POST", body: JSON.stringify({ source }) });
}

/** Server mode: the server tries the source's bot check in its own headless browser. */
export function attemptLawSourceSessionOnServer(host: string): Promise<{ ready: boolean; reason?: string }> {
  return json("/api/law-sources/session/server-attempt", { method: "POST", body: JSON.stringify({ host }) });
}

/** Server mode: the server tries the court's wokanda check in its own headless browser. */
export function attemptWokandaSessionOnServer(domain: string): Promise<{ ready: boolean; reason?: string }> {
  return json("/api/courts/wokanda/session/server-attempt", { method: "POST", body: JSON.stringify({ domain }) });
}

export type WokandaProbe = { ready: boolean; reason?: "GUARD" | "BLOCKED" | "NO_SYSTEM" | "ERROR"; url?: string };

// pageUrl: the address the court's window shows now (tried before the register's).
export function probeWokandaSession(domain: string, cookie: string, userAgent: string, pageUrl?: string): Promise<WokandaProbe> {
  return json("/api/courts/wokanda/session/probe", { method: "POST", body: JSON.stringify({ domain, cookie, userAgent, ...(pageUrl ? { pageUrl } : {}) }) });
}

export type DocumentComponentsStatus = { phase: "unsupported" | "missing" | "ready" | "installing" | "restart" | "failed"; progress?: string };
export function getDocumentComponents(): Promise<DocumentComponentsStatus> {
  return json<DocumentComponentsStatus>("/api/document-components");
}
export function installDocumentComponents(): Promise<DocumentComponentsStatus> {
  return json<DocumentComponentsStatus>("/api/document-components/install", { method: "POST" });
}

export async function restartAfterDocumentComponents(): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke) throw new ApiError("TAURI_INVOKE_UNAVAILABLE", 503);
  await invoke("restart_after_document_components");
}

// Where the local RAG lives (Settings > Konserwacja): a move runs at the next start of the app.
export type RagKind = "caseLaw" | "coreLaw" | "training" | "localAi";
export type RagPlace = {
  kind: RagKind;
  path: string;
  builtIn: string;
  custom: boolean;
  files: number;
  bytes: number;
  pending: { kind: RagKind; from: string; to: string; keep?: boolean } | null;
  kept: { path: string; files: number; bytes: number } | null;
};
export type RagLocationStatus = {
  caseLaw: RagPlace;
  coreLaw: RagPlace;
  // The local AI models and the Bielik training folder (older runtimes do not send them).
  localAi?: RagPlace;
  training?: RagPlace;
  lastResult: { at: string; kind: RagKind; ok: boolean; detail: string } | null;
};
export type BackupStatus = {
  configured: boolean; folder: string; daily: boolean; keep: number;
  lastAt: string | null; lastSize: number; lastFiles: number; lastError: string | null;
  running: boolean; restoreReady: boolean;
};
export type BackupFile = { file: string; name: string; size: number; createdAt: string; version: string };

export const getBackupStatus = (): Promise<BackupStatus> => json("/api/backup");
export const saveBackupSettings = (input: { folder: string; password?: string; daily: boolean; keep: number }): Promise<BackupStatus> =>
  json("/api/backup", { method: "PUT", body: JSON.stringify(input) });
export const runBackup = (): Promise<BackupStatus> => json("/api/backup/run", { method: "POST" });
export const listBackupFiles = (folder: string): Promise<{ files: BackupFile[] }> => json("/api/backup/files", { method: "POST", body: JSON.stringify({ folder }) });
export const prepareBackupRestore = (file: string, password: string): Promise<{ createdAt: string; files: number; status: BackupStatus }> =>
  json("/api/backup/restore", { method: "POST", body: JSON.stringify({ file, password }) });
export const cancelBackupRestore = (): Promise<BackupStatus> => json("/api/backup/restore", { method: "DELETE" });

export function getRagLocation(): Promise<RagLocationStatus> {
  return json("/api/rag-location");
}
export type RagLocationMode = "move" | "copy" | "use";
export type RagDirectoryListing = { path: string; parent: string | null; directories: Array<{ name: string; path: string }>; roots: string[] };
export function browseRagDirectories(path: string | null): Promise<RagDirectoryListing> {
  return json("/api/rag-location/browse", { method: "POST", body: JSON.stringify({ path }) });
}
export function removeOldRagCopy(kind: RagKind): Promise<{ ok: boolean; removed: { path: string; files: number; bytes: number } }> {
  return json("/api/rag-location/remove-old", { method: "POST", body: JSON.stringify({ kind }) });
}
export function setRagLocation(kind: RagKind, target: string, mode: RagLocationMode): Promise<{ ok: boolean; restartRequired: boolean }> {
  return json("/api/rag-location", { method: "PUT", body: JSON.stringify({ kind, target, mode }) });
}
export function cancelRagMove(kind: RagKind): Promise<{ ok: boolean }> {
  return json(`/api/rag-location/pending/${kind}`, { method: "DELETE" });
}

// Developer mode: Bielik trained on the local RAG (bielik-training.ts in the runtime).
export type BielikTrainingSettings = {
  // ROUTING and MECHANICS: saved by older versions, trained as ROUTING_MECHANICS.
  scope?: "LAW" | "BOTH" | "ROUTING_MECHANICS" | "LAW_ON_ROUTING" | "ROUTING" | "MECHANICS";
  baseModelDir: string;
  llamaCppDir: string;
  epochs: number;
  learningRate: number;
  loraRank: number;
  quantization: "Q4_K_M" | "Q5_K_M" | "Q8_0";
  // The model trained: Bielik 11B v3 or Mistral NeMo 12B.
  baseFamily?: "BIELIK" | "MISTRAL";
  // The Bielik version trained: "3.0" or a newer one installed here.
  bielikVersion?: string;
  // NEW_ONLY: from the last run's adapter, only what it has not learned; REBUILD: a new adapter on the whole set.
  trainingMode?: "NEW_ONLY" | "REBUILD";
  // AUTO: a rebuild in place of continuing when outdated articles, runs or rulings in the adapter call for it.
  forgetting?: "AUTO" | "OFF";
  // Examples of answering from RAG passages: OFF, ACTS (uniform texts) or ALL (also rulings, resolutions, interpretations).
  ragUse?: "OFF" | "ACTS" | "ALL";
  // How much of the set one run learns, and the skill catalog of the routing cases (names only: SHORT).
  datasetSize?: "FAST" | "MEDIUM" | "FULL";
  routingCatalog?: "SHORT" | "FULL";
  // CORE_RAFT: the core acts by heart (three questions each), the rest from the RAG; ALL_WORDING: every act's wording.
  lawKnowledge?: "CORE_RAFT" | "ALL_WORDING";
};
export type BielikLearned = { examples: number; articles: number; acts: number; caseLaw: number; routing: number; rag?: number; canon?: number; mechanics?: number; runs: number; runsSinceRebuild?: number; lastAt: string | null; adapterDir: string | null };
export type BielikTrainingCheck = {
  python: string | null;
  pythonVersion: string | null;
  torch: boolean;
  cuda: boolean;
  gpu: { name: string; memoryGb: number } | null;
  gpuMemoryGb: number | null;
  packages: string[];
  baseModel: boolean;
  baseModelMissing?: string[];
  llamaCpp: boolean;
  settings: Pick<BielikTrainingSettings, "baseModelDir" | "llamaCppDir">;
  hfTokenStored?: boolean;
  problems: string[];
};
export type BielikTrainingPreparation = { running: boolean; step: string | null; log: string[]; error: string | null; finishedAt: string | null };
export type BielikTrainingStatus = {
  phase: "IDLE" | "DATASET" | "TRAINING" | "MERGING" | "CONVERTING" | "DONE" | "FAILED" | "CANCELLED";
  startedAt: string | null;
  step: number;
  totalSteps: number;
  loss: number | null;
  validLoss: number | null;
  dataset: {
    train: number;
    valid: number;
    sources: { eliActs: number; eliArticles: number; caseLaw: number; newestEliCopy: string | null; routing?: number; rag?: number; canon?: number; mechanics?: number };
    fresh?: number;
    replayed?: number;
    incremental?: boolean;
    changed?: number;
    repealed?: number;
    resourced?: number;
  } | null;
  gguf: { path: string; bytes: number; sha256: string } | null;
  error: string | null;
  log: string[];
  runDir?: string | null;
  resumedFrom?: string | null;
  progress?: { stage: number; stages: number; percent: number | null; etaSeconds: number | null };
  resumable?: { runDir: string; phase: BielikTrainingStatus["phase"]; step: number; totalSteps: number; savedAt: string } | null;
  continuesFrom?: string | null;
  // What the chosen base model already learned in finished runs.
  learned?: BielikLearned;
  // Law and routing learn on separate adapters.
  tracks?: { law: BielikLearned; routing: BielikLearned; mechanics?: BielikLearned; staged?: BielikLearned };
  // Why this run was a rebuild in place of continuing.
  forgot?: "CASE_LAW_TO_RAG" | "MANY_RUNS" | "OUTDATED" | "CATALOG" | "STAGE_BASE" | null;
  // Where the model was loaded: a card too small moves parts of it to RAM.
  // Training while the application's local model runs on the same card.
  gpuShared?: boolean;
  device?: { cuda: boolean; quantized: boolean; gpu: string | null; vramGb: number | null; freeGb: number | null; freeBeforeGb?: number | null; bf16: boolean | null; offloaded: number; layers: number } | null;
  // How the examples go through the card: version 1 is a run started before 0.2.51 (kept on resume).
  // The parts of the set (Szybki 10, Średni 3): learned in this run, and by the model once it is done.
  datasetParts?: { count: number; include: number[]; learned: number[] } | null;
  batching?: { version: number; budget: number; fitted: boolean; failed: boolean; freeGb: number | null; longer: number; rows: number | null; examples: number | null; skipped?: number; oomSkipped?: number; oomSplit?: number } | null;
};
// Routing spraw (model-routing.ts in the runtime): the patterns or the local model (Bielik).
export type RoutingMode = "PATTERNS" | "BIELIK";
export type RoutingScore = { at: string; router: "PATTERNS" | "LOCAL"; model: string | null; total: number; ok: number; unanswered: number; accuracy: number; msPerCase: number; byClass: Record<string, { total: number; ok: number }> };
export type RoutingBenchmark = RoutingScore & { misses: Array<{ id: number; class: string; message: string; expected: unknown; got: unknown }> };
/** The local model's measure in the background: progress, then the result or the error. */
export type RoutingJob = { router: "LOCAL"; model: string; running: boolean; done: number; total: number; startedAt: string; finishedAt: string | null; error: string | null; result: RoutingBenchmark | null };
export type RoutingInfo = { settings: { mode: RoutingMode }; model: string | null; corpus: { train: number; test: number }; history: RoutingScore[]; job?: RoutingJob | null };
export function getRouting(): Promise<RoutingInfo> {
  return json("/api/developer/routing");
}
export function saveRouting(mode: RoutingMode): Promise<{ settings: { mode: RoutingMode } }> {
  return json("/api/developer/routing", { method: "PUT", body: JSON.stringify({ mode }) });
}
export function benchmarkRouting(router: "PATTERNS"): Promise<RoutingBenchmark>;
export function benchmarkRouting(router: "LOCAL"): Promise<{ job: RoutingJob }>;
export function benchmarkRouting(router: "PATTERNS" | "LOCAL"): Promise<RoutingBenchmark | { job: RoutingJob }> {
  return json("/api/developer/routing/benchmark", { method: "POST", body: JSON.stringify({ router }) });
}
export function resumeBielikTraining(): Promise<BielikTrainingStatus> {
  return json("/api/developer/bielik-training/resume", { method: "POST", body: "{}" });
}
export function installTrainedBielik(): Promise<{ model: { id: string; displayName: string } }> {
  return json("/api/developer/bielik-training/install-local", { method: "POST", body: "{}" });
}
// Bielik as the router of matters and skills (Settings) and its measurement on held-out cases.
export type SkillRoutingSettings = { router: "session" | "bielik"; routers?: string[]; model: string | null; bielikModel: string };
export function getSkillRouting(): Promise<SkillRoutingSettings> {
  return json("/api/settings/skill-routing");
}
export function setSkillRouting(router: "session" | "bielik", model: string | null): Promise<SkillRoutingSettings> {
  return json("/api/settings/skill-routing", { method: "PUT", body: JSON.stringify({ router, model }) });
}
type Tally = { ok: number; total: number };
export type BielikRoutingEvaluation = {
  running: boolean;
  done: number;
  total: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  sample?: "HOLDOUT" | "FOREIGN";
  result: { model: string; cases: number; legalGate: Tally; primaryDomain: Tally; executionSkill: Tally; failed: number; msPerCase: number; misses: Array<{ id: string; expected: string; got: string }> } | null;
};
export function getBielikRouting(): Promise<{ router: string; model: string; cases: { total: number; holdout: number; foreign?: number }; evaluation: BielikRoutingEvaluation | null }> {
  return json("/api/developer/bielik-routing");
}
export function evaluateBielikRouting(limit: number, model?: string, sample: "HOLDOUT" | "FOREIGN" = "HOLDOUT"): Promise<BielikRoutingEvaluation> {
  return json("/api/developer/bielik-routing/evaluate", { method: "POST", body: JSON.stringify({ limit, sample, ...(model ? { model } : {}) }) });
}
export function cancelBielikRoutingEvaluation(): Promise<BielikRoutingEvaluation | null> {
  return json("/api/developer/bielik-routing/cancel", { method: "POST", body: "{}" });
}
// Newer Bielik versions from the publisher's repository (local-model-runtime checkBielikInstances).
export function getLocalModelList(): Promise<{ models: Array<{ id: string; displayName: string; installed: boolean }> }> {
  return json("/api/local-models");
}
export function checkBielikInstances(): Promise<{ instances: Array<{ id: string; displayName: string; repository: string; revision: string; sizeBytes: number }>; skipped: Array<{ repository: string; reason: string }>; checkedAt: string }> {
  return json("/api/local-models/bielik/check", { method: "POST", body: "{}" });
}
export function getBielikTraining(): Promise<{ settings: BielikTrainingSettings; status: BielikTrainingStatus; preparation?: BielikTrainingPreparation; bielikVersions?: string[]; trainingRoot?: string; localAiRoot?: string }> {
  return json("/api/developer/bielik-training");
}
export type BielikTrainingWeights = { id: string; repo: string; path: string; sizeBytes: number; location: "MODELS" | "HF_CACHE"; complete: boolean; partialBytes?: number; parts?: { done: number; total: number } };
export function getBielikTrainingWeights(): Promise<{ weights: BielikTrainingWeights[] }> {
  return json("/api/developer/bielik-training/weights");
}
export type BielikOldRuns = { runs: number; bytes: number };
export function getBielikOldRuns(): Promise<BielikOldRuns> {
  return json("/api/developer/bielik-training/old-runs");
}
export function removeBielikOldRuns(): Promise<{ removed: BielikOldRuns; left: BielikOldRuns }> {
  return json("/api/developer/bielik-training/old-runs/remove", { method: "POST", body: "{}" });
}
export type BielikTemporaryItem = { kind: "RUN_TEMP" | "PREP_TEMP" | "STATE_PART" | "DOWNLOAD_PART" | "APP_TEMP" | "DATASETS_CACHE" | "TORCH_CACHE"; path: string; bytes: number; own: boolean };
export type BielikTemporary = { items: BielikTemporaryItem[]; bytes: number; ownBytes: number };
export function getBielikTemporary(): Promise<BielikTemporary> {
  return json("/api/developer/bielik-training/temporary");
}
export function removeBielikTemporary(): Promise<{ removed: { removed: number; bytes: number }; left: BielikTemporary }> {
  return json("/api/developer/bielik-training/temporary/remove", { method: "POST", body: "{}" });
}
export function removeBielikTrainingWeights(id: string): Promise<{ weights: BielikTrainingWeights[] }> {
  return json("/api/developer/bielik-training/weights/remove", { method: "POST", body: JSON.stringify({ id }) });
}
export function forgetBielikHfToken(): Promise<{ hfTokenStored: boolean }> {
  return json("/api/developer/bielik-training/hf-token/forget", { method: "POST", body: "{}" });
}
export function checkBielikTraining(settings: BielikTrainingSettings): Promise<BielikTrainingCheck> {
  return json("/api/developer/bielik-training/check", { method: "POST", body: JSON.stringify(settings) });
}
export function startBielikTraining(settings: BielikTrainingSettings): Promise<BielikTrainingStatus> {
  return json("/api/developer/bielik-training/start", { method: "POST", body: JSON.stringify(settings) });
}
// Pages read by the open window of a source behind a check (law-source-window-pages.ts in the runtime).
export type WindowPageRequest = { id: number; host: string; url: string; capture?: number };
export function getWindowPageRequests(): Promise<{ requests: WindowPageRequest[] }> {
  return json("/api/case-law/window-pages");
}
export async function sendWindowPage(id: number, page: { status: number; contentType: string; body: Uint8Array } | { error: string }): Promise<void> {
  const query = "error" in page
    ? `error=${encodeURIComponent(page.error.slice(0, 200))}`
    : `status=${page.status}&type=${encodeURIComponent(page.contentType.slice(0, 200))}`;
  await fetch(`${apiBase()}/api/case-law/window-pages/${id}?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", ...authorizationHeaders() },
    // A plain ArrayBuffer: Uint8Array<ArrayBufferLike> is not a BodyInit in the stricter DOM types.
    body: "error" in page ? null : page.body.buffer.slice(page.body.byteOffset, page.body.byteOffset + page.body.byteLength) as ArrayBuffer
  });
}
export function prepareBielikTraining(settings: BielikTrainingSettings, hfToken = ""): Promise<{ check: BielikTrainingCheck; preparation: BielikTrainingPreparation }> {
  return json("/api/developer/bielik-training/prepare", { method: "POST", body: JSON.stringify({ ...settings, hfToken }) });
}
export function cancelBielikPreparation(): Promise<BielikTrainingPreparation> {
  return json("/api/developer/bielik-training/prepare/cancel", { method: "POST", body: "{}" });
}
export function cancelBielikTraining(): Promise<BielikTrainingStatus> {
  return json("/api/developer/bielik-training/cancel", { method: "POST", body: "{}" });
}
// What the model learned, as a package for another computer (bielik-knowledge.ts in the runtime).
export type BielikKnowledgeTrack = "LAW" | "ROUTING" | "MECHANICS" | "STAGED";
export type BielikKnowledgeManifest = {
  createdAt: string;
  base: string;
  tracks: Partial<Record<BielikKnowledgeTrack, Omit<BielikLearned, "adapterDir"> & { adapter: boolean }>>;
  model?: { filename: string; displayName: string; quantization: string };
  files: Array<{ path: string; bytes: number }>;
};
export function exportBielikKnowledge(targetDir: string, withModel: boolean): Promise<{ dir: string; manifest: BielikKnowledgeManifest }> {
  return json("/api/developer/bielik-training/knowledge/export", { method: "POST", body: JSON.stringify({ targetDir, withModel }) });
}
export function inspectBielikKnowledge(source: string): Promise<{ manifest: BielikKnowledgeManifest }> {
  return json("/api/developer/bielik-training/knowledge/inspect", { method: "POST", body: JSON.stringify({ source }) });
}
export function importBielikKnowledge(
  source: string,
  replace: boolean,
  installModel: boolean
): Promise<{ imported: { base: string; tracks: BielikKnowledgeTrack[]; replaced: BielikKnowledgeTrack[] }; installed: { displayName: string } | null; installError: string | null; status: BielikTrainingStatus }> {
  return json("/api/developer/bielik-training/knowledge/import", { method: "POST", body: JSON.stringify({ source, replace, installModel }) });
}
export function exportBielikTraining(targetDir: string, publishUrl: string): Promise<{ files: string[] }> {
  return json("/api/developer/bielik-training/export", { method: "POST", body: JSON.stringify({ targetDir, publishUrl }) });
}

// Search by meaning in the database of rulings (case-law-semantic.ts in the runtime).
export type CaseLawSemanticStatus = {
  scope?: "BASE" | "FULL";
  installed: boolean;
  installing: boolean;
  progress: { file: string; received: number; total: number } | null;
  indexed: number;
  documents: number;
  preparing?: boolean;
  error: string | null;
};
export function getCaseLawSemantic(): Promise<CaseLawSemanticStatus> {
  return json("/api/case-law/semantic");
}
export function enableCaseLawSemantic(): Promise<CaseLawSemanticStatus> {
  return json("/api/case-law/semantic/enable", { method: "POST", body: "{}" });
}
export function resetCaseLawSemantic(restart: boolean): Promise<CaseLawSemanticStatus> {
  return json("/api/case-law/semantic/reset", { method: "POST", body: JSON.stringify({ restart }) });
}
export function setCaseLawSemanticScope(scope: "BASE" | "FULL"): Promise<CaseLawSemanticStatus> {
  return json("/api/case-law/semantic/scope", { method: "PUT", body: JSON.stringify({ scope }) });
}

// ── Deduplikacja bazy wiedzy (runtime: case-law-dedup.ts, case-document-dedup.ts, http/dedup-routes.ts).

export type CaseLawDedupEntry = {
  id: string;
  source: string;
  origin: string | null;
  class: "OFFICIAL" | "COPY" | "UNOFFICIAL" | "SECONDARY";
  court: string;
  kind: string | null;
  signatures: string[];
  date: string | null;
  fetchedAt: string;
  letters: number;
};
export type CaseLawDedupCopy = CaseLawDedupEntry & { identical: boolean; contain: number; dice: number };
export type CaseLawDedupGroup = { groupId: string; signature: string; date: string; original: CaseLawDedupEntry; copies: CaseLawDedupCopy[] };
export type CaseLawDedupReport = {
  reportId: string;
  createdAt: string;
  finishedAt: string;
  cancelled: boolean;
  threshold: number;
  keys: number;
  compared: number;
  untested: number;
  groups: CaseLawDedupGroup[];
  truncated: boolean;
  copies: number;
  orphanVectors: number;
  writing: string[];
};
export type CaseLawDedupJob = { reportId: string; startedAt: string; done: number; total: number; current: string | null; cancelling: boolean; error?: string };
export type CaseLawDedupStatus = { job: CaseLawDedupJob | null; failed: CaseLawDedupJob | null; report: CaseLawDedupReport | null; busy: string[] };
export type CaseLawDedupApplyResult = {
  results: Array<{ id: string; status: string }>;
  removed: number;
  vectorsRemoved: number;
  orphanVectorsRemoved: number;
};

export function getCaseLawDedup(): Promise<CaseLawDedupStatus> {
  return json("/api/admin/dedup/case-law");
}

export function inspectCaseLawDedup(): Promise<{ job: CaseLawDedupJob }> {
  return json("/api/admin/dedup/case-law/inspect", { method: "POST", body: "{}" });
}

export function cancelCaseLawDedup(): Promise<{ job: CaseLawDedupJob | null }> {
  return json("/api/admin/dedup/case-law/cancel", { method: "POST", body: "{}" });
}

export function applyCaseLawDedup(reportId: string, ids: string[], orphanVectors = false): Promise<CaseLawDedupApplyResult> {
  return json("/api/admin/dedup/case-law/apply", { method: "POST", body: JSON.stringify({ reportId, ids, orphanVectors }) });
}

export type LawDedupEntry = { ref: string; label: string; fetchedAt: string | null; chars: number };
export type LawDedupCopy = LawDedupEntry & { identical: boolean; contain: number; dice: number };
export type LawDedupGroup = { groupId: string; kind: "CORE_LAW" | "OFFICIAL_TEXT" | "CASE_LAW_CACHE"; title: string; original: LawDedupEntry; copies: LawDedupCopy[] };
export type LawDedupReport = {
  reportId: string;
  createdAt: string;
  finishedAt: string;
  cancelled: boolean;
  threshold: number;
  checked: Record<"CORE_LAW" | "OFFICIAL_TEXT" | "CASE_LAW_CACHE", number>;
  groups: LawDedupGroup[];
  copies: number;
  libraryOff: boolean;
};
export type LawDedupStatus = { job: CaseLawDedupJob | null; failed: CaseLawDedupJob | null; report: LawDedupReport | null; busy: boolean };

export function getLawDedup(): Promise<LawDedupStatus> {
  return json("/api/admin/dedup/law");
}

export function inspectLawDedup(): Promise<{ job: CaseLawDedupJob }> {
  return json("/api/admin/dedup/law/inspect", { method: "POST", body: "{}" });
}

export function cancelLawDedup(): Promise<{ job: CaseLawDedupJob | null }> {
  return json("/api/admin/dedup/law/cancel", { method: "POST", body: "{}" });
}

export function applyLawDedup(reportId: string, refs: string[]): Promise<{ results: Array<{ ref: string; status: string }>; removed: number }> {
  return json("/api/admin/dedup/law/apply", { method: "POST", body: JSON.stringify({ reportId, refs }) });
}
