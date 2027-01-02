import { isUserTask, userWork } from "../user-work.js";
import { cachedEliFetch } from "../eli/eli-response-cache.js";
import { setRoutingModel } from "../model-routing.js";
import { patternMaterialsRoute } from "../routing-materials.js";
import { applyPendingRagMoves } from "../rag-location.js";
import { configurePythonCache, primeOcr } from "../python-cache.js";
import { DocumentComponents, usesDocumentTools } from "../document-components.js";
import { configureUsageLog } from "../usage-log.js";
import { PublicWebSearch } from "../web-search.js";
import { configurePortalSearch } from "../official-portal-search.js";
import { firmDocumentPurposes, firmKnowledgeDocumentIds, firmKnowledgeItems } from "../firm-knowledge-scope.js";
import { publishedBases } from "../case-law-published.js";
import { nationalLawStore } from "../national-rag/index.js";
import { startCaseLawSync, type SyncFetch } from "../case-law-sync.js";
import { startSemanticSearch } from "../case-law-semantic.js";
import { CaseLawDatabase, rulingKind, defaultCaseLawDbDir, hasCaseLawDatabase, setSharedCaseLawDatabase, sharedCaseLawDatabase } from "../case-law-db.js";
import { SkillAutoUpdater } from "../skill-auto-update.js";
import { setCoreLawScope } from "../core-law-index.js";
import { UserGroupStore } from "../user-groups.js";
import { LocalDocumentDecryptor } from "../document-decryption.js";
import { LocalWhisperTranscriber, TranscriptionModelManager } from "../transcription.js";
import { OcrAccelerationManager } from "../ocr/ocr-acceleration.js";
import { OcrCpuEngineManager, setOcrCpuEngine } from "../ocr/ocr-cpu-engine.js";
import { TranscriptionAccelerationManager } from "../transcription-acceleration.js";
import { registerSnProxyRoutes, SN_PROXY_PREFIX, SnVerificationProxy } from "./sn-proxy.js";
import { registryEnrichmentFor } from "../privacy/registry-enrichment.js";
import { LocalPageImageMasker } from "../document-evidence.js";
import { configureCaseLawStore } from "../case-law-store.js";
import { timingSafeEqual } from "node:crypto";
import express, {
  type NextFunction,
  type Request,
  type Response
} from "express";
import helmet from "helmet";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowedPublicOrigin, createLexHttpApp, jsonErrorHandler, sessionActivityMiddleware } from "./app.js";
import { BrowserAccess, DEFAULT_BROWSER_PORT, browserSameOrigin, registerWebApp, resolveWebRoot } from "./browser-access.js";
import { certificateNames, ensureCertificate } from "./tls-certificate.js";
import { localOnlyRoute } from "../server-mode/routes.js";
import { GoogleRecoveryController } from "../google/recovery-controller.js";
import { GoogleWorkspaceController } from "../google/workspace-controller.js";
import { MicrosoftController } from "../microsoft/controller.js";
import { GOOGLE_CALLBACK_PATH } from "../google/config.js";
import { registerLegacyMigrationRoutes } from "./legacy-migration-routes.js";
import { registerWorkspaceRoutes } from "./workspace-routes.js";
import { registerQualityBenchmarkRoutes } from "./quality-benchmark-routes.js";
import { QualityBenchmarkService } from "../quality-benchmark-service.js";
import { LocalOfficeEditor } from "../office-edit.js";
import { LocalPdfFormFiller } from "../pdf-form.js";
import { registerMaintenanceRoutes } from "./maintenance-routes.js";
import { registerDedupRoutes } from "./dedup-routes.js";
import { CaseLawDedupService } from "../case-law-dedup.js";
import { LawDedupService } from "../law-dedup.js";
import { AnomalyJournal, withAnomalyJournal } from "../anomaly-journal.js";
import { registerCoreLawRoutes } from "./core-law-routes.js";
import { LawHistory, lawHistory, setLawHistory } from "../law-history.js";
import { registerMcpConnectorRoutes } from "./mcp-connector-routes.js";
import { registerBackupRoutes } from "./backup-routes.js";
import { applyPendingRestore, DataBackupService } from "../data-backup.js";
import { registerInvoiceRoutes } from "./invoice-routes.js";
import { registerWidgetRoutes } from "./widget-routes.js";
import { WidgetFrameStore } from "../widget-runtime.js";
import { ServerModeStore } from "../server-mode/store.js";
import { ServerSecretBox } from "../server-mode/secret-box.js";
import { ServerModeService } from "../server-mode/service.js";
import { ServerModeCredentialResolver } from "../server-mode/credentials.js";
import { registerServerModeRoutes } from "../server-mode/routes.js";
import { EncryptedInvoiceStore } from "../invoice-store.js";
import {
  LexMcpConnectorStore,
  lexMcpPackagePath
} from "../lex-mcp-connectors.js";
import { LexSkillRegistry } from "../registry.js";
import { warmChatPathsInSteps } from "../chat-warmup.js";
import { warmSemanticRouting } from "../semantic-routing.js";
import { DynamicModelCatalog } from "../providers/model-catalog.js";
import {
  EnvironmentCredentialResolver,
  MemoryOverlayCredentialResolver
} from "../providers/credentials.js";
import { createLiveProviderRegistry } from "../providers/ai-sdk-adapter.js";
import {
  AccountSessionManager
} from "../providers/account-session.js";
import { ProviderGateway } from "../providers/gateway.js";
import {
  applicationUpdateDiscovery,
  skillReleaseDiscovery
} from "../update-discovery.js";
import {
  applyAccountSkills
} from "../account-skills.js";
import {
  CoreLawIndex,
  defaultCoreLawDir
} from "../core-law-index.js";
import { setEuLawCopyDir } from "../eu-law-verifier.js";
import type { LegalActDescriptor } from "../legal-act-resolver.js";
import {
  LocalPersonMorphology
} from "../privacy/person-morphology.js";
import {
  MaintenanceService,
  commitSkillOverlayRuntimeHealth,
  recoverSkillOverlayForStartup,
  skillAutoUpdateSettingsPath
} from "../maintenance-service.js";
import { LocalModelRuntime } from "../local-model-runtime.js";
import { SafeSessionExecutor } from "../session-executor.js";
import { LegalVerificationToolRuntime } from "../verification-tool-runtime.js";
import { configureDomainFallback, setDomainFallbackLocalResolver } from "../domain-fallback.js";
import { configureSkillRouting, setBielikRoutingResolver } from "../skill-routing-settings.js";
import { BielikRoutingEvaluator, readRoutingCases, routingPackFile } from "../bielik-routing-eval.js";
import { ModelAutoRouter, routingTrainingExamples } from "../model-auto-routing.js";
import { augmentRoutingCases } from "../routing-augment.js";
import { configureLocalOfflineMode } from "../local-offline-mode.js";
import { setInterestCorpus } from "../statutory-interest.js";
import { configureGeminiSearchKey, configureProviderSearchKey, configureWebSearchSettings, startpageSessionStore, searxngUrlForced, setSearxngUrl, webSearchDataDirectory, webSearchSettings, wokandaSessionDiskStore } from "../web-search-settings.js";
import { autostartLocalSearxng, firstRunLocalSearch, hideDockerDashboardOnStart, LOCAL_SEARXNG_URL } from "../searxng-local.js";
import { CdpPageRenderer, configurePageRenderer } from "../browser-render.js";
import { configureModelBrowser, ModelBrowser } from "../model-browser.js";
import { containerEngineDeclined, startSystemBrowser, systemBrowserWanted } from "../system-browser.js";
import { configureSejmPendingActs, SejmPendingActs } from "../sejm-pending-acts.js";
import { commonCourtsCandidates, configureCommonCourtsReader, configureCommonCourtsSearch } from "../case-law-search.js";
import { configureWokandaSessionStore } from "../courts/wokanda.js";
import { configureBrowserSessionsFile, configureLawSourceSessionStore } from "../eli/law-source-sessions.js";
import { SupremeCourtCaseVerifier, withSnSession } from "../case-law-verifier.js";
import { CaseLawSearchService } from "../case-law-search.js";
import { LegalFederationToolRuntime } from "../legal-federation-tool-runtime.js";
import { TemporalSourceFreshnessChecker, setLocalAmendmentText } from "../temporal-source-freshness.js";
import { OfficialLegalSourceVerifier, configurePdfTextCache } from "../legal-source-verifier.js";
import { setArticleOracle } from "../finalization-gate.js";
import { setActExistenceFetch, setDecisionOracle } from "../citation-identity.js";
import { caseLawRepository } from "../case-law-store.js";
import { articleInAct } from "../core-law-verification.js";
import { LocalPdfTextExtractor } from "../pdf-text-extractor.js";
import { CompleteDocumentIngestor } from "../document-ingestion.js";
import { PdfJsDocumentPageSource } from "../pdf-document-page-source.js";
import { LocalPaddleOcrEngine, ocrWorkerPath, removeOcrLeftovers } from "../ocr/paddle-ocr-engine.js";
import { CURRENT_APPLICATION_VERSION } from "../update-discovery.js";
import { LocalPaddleImageOcrEngine } from "../ocr/paddle-image-ocr-engine.js";
import { configureAccountModelWebSearch } from "../providers/account-session.js";
import { CompleteImageIngestor } from "../image-ingestion.js";
import { LocalStanzaNamedEntityRecognizer } from "../privacy/stanza-ner.js";
import {
  CompositeRecognizer,
  LocalGazetteerRecognizer
} from "../privacy/gazetteer-ner.js";
import { LocalLlmPrivacyNamedEntityRecognizer } from "../privacy/local-llm-ner.js";
import { LocalPrivateDocumentService } from "../document-service.js";
import { LocalVisionLineReader } from "../ocr-vision.js";
import { LocalCaseFileStore } from "../case-file-store.js";
import { LocalAuthStore } from "../auth/store.js";
import { LocalAuthService } from "../auth/service.js";
import {
  LocalCaseAccessService
} from "../case-access.js";
import {
  LocalSharedTemplateStore
} from "../shared-template-store.js";
import {
  LocalTemplateProfileService
} from "../template-profile-service.js";
import {
  EncryptedPrivacyVaultStore
} from "../privacy/vault-store.js";
import {
  SecureCaseUploadStore
} from "../case-secure-store.js";
import {
  CaseSecurityRotationCoordinator
} from "../case-security-rotation.js";
import {
  SecureCaseDocumentStore
} from "../case-document-store.js";
import {
  LocalCaseKnowledgeSearch
} from "../case-knowledge-search.js";
import {
  SecureCaseArtifactStore
} from "../case-artifact-store.js";
import {
  EncryptedCaseWorkspaceStore
} from "../case-workspace-store.js";
import {
  EncryptedCaseScheduleStore
} from "../case-schedule-store.js";
import {
  LegacyCaseStorageMigrator
} from "../legacy-case-migration.js";
import {
  LocalOfficeDocumentTextExtractor
} from "../office-document-extractor.js";
import {
  LocalSpreadsheetTextExtractor
} from "../spreadsheet-extractor.js";
import {
  DocumentGenerationStateStore
} from "../document-generation-state.js";
import {
  LocalDocumentAuthoringService
} from "../document-authoring-service.js";
import {
  DeanonymizationReauthorizationManager
} from "../auth/reauthorization.js";
import {
  SensitiveDownloadTicketManager
} from "../sensitive-download-ticket.js";
import {
  LegalDocumentAstGenerator
} from "../legal-document-ast-generator.js";
import {
  LocalSupportService
} from "../support-service.js";
import {
  GuideSessionStateStore
} from "../guide-session-state.js";
import { activeCountry, configureJurisdiction } from "../jurisdiction.js";
import { followJurisdiction, setNationalOcr } from "../national-rag/index.js";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4317;

export function assertLoopbackHost(host: string): void {
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error(
      "Lex Machina local server refuses non-loopback bind addresses."
    );
  }
}

function isLoopbackOrigin(
  origin: string
): boolean {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" ||
        url.protocol === "https:") &&
      [
        "localhost",
        "127.0.0.1",
        "::1",
        "[::1]"
      ].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function desktopBootstrapGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const expected =
    process.env
      .LEX_DESKTOP_BOOTSTRAP_TOKEN
      ?.trim();
  // The system browser cannot send the desktop secret. The Google callback
  // only completes flows a bootstrapped client started and returns a static
  // page.
  if (
    !expected ||
    (req.method === "GET" &&
      req.path === GOOGLE_CALLBACK_PATH)
  ) {
    next();
    return;
  }

  const provided =
    req.get(
      "x-lex-desktop-bootstrap"
    )?.trim() ?? "";
  const expectedBytes =
    Buffer.from(
      expected,
      "utf8"
    );
  const providedBytes =
    Buffer.from(
      provided,
      "utf8"
    );
  const accepted =
    expectedBytes.length ===
      providedBytes.length &&
    expectedBytes.length >
      0 &&
    timingSafeEqual(
      expectedBytes,
      providedBytes
    );
  expectedBytes.fill(0);
  providedBytes.fill(0);

  if (!accepted) {
    res.status(401).json({
      error:
        "DESKTOP_BOOTSTRAP_REQUIRED"
    });
    return;
  }
  next();
}

function loopbackOriginGuard(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const origin = req.get("origin");
  if (
    !origin ||
    // The sandboxed sn.pl verification window (opaque origin): its ticket, never a login.
    (origin === "null" && req.path.startsWith(`${SN_PROXY_PREFIX}/s/`)) ||
    isLoopbackOrigin(origin) ||
    allowedPublicOrigin(origin) ||
    browserSameOrigin(req)
  ) {
    next();
    return;
  }
  res.status(403).json({
    error: "ORIGIN_NOT_ALLOWED"
  });
}

export function bundledRuntimeRoot(): string {
  const here =
    path.dirname(
      fileURLToPath(
        import.meta.url
      )
    );
  const repositoryRoot =
    path.resolve(
      here,
      "../../../.."
    );
  return path.resolve(
    path.join(
      repositoryRoot,
      "Wersja rozwojowa rozpakowana"
    )
  );
}

/**
 * The corpus whose MCP connector package is used: the account's or channel's skills first, then the
 * installer's own corpus (desktop: LEX_BUNDLED_SKILLS_PATH, runtime\\corpus), then the repository's.
 * Skills updated from a channel without mcp-servers (the stable folder of 07.10.2026 predates them)
 * keep the connectors this way instead of "Brak pakietu … lex-mcp.mjs".
 */
export function connectorCorpusRoot(runtimeRoot: string, baseRuntimeRoot: string): string {
  const bundled = process.env.LEX_BUNDLED_SKILLS_PATH?.trim();
  return [runtimeRoot, baseRuntimeRoot, ...(bundled ? [path.resolve(bundled)] : []), bundledRuntimeRoot()]
    .find((root) => fs.existsSync(lexMcpPackagePath(root))) ?? runtimeRoot;
}

/**
 * The core-law copy shipped with the installer, next to its corpus (runtime\\core-law-seed), or
 * LEX_CORE_LAW_SEED; null when the installation has none (a source checkout).
 */
export function coreLawSeedDir(): string | null {
  const explicit = process.env.LEX_CORE_LAW_SEED?.trim();
  const bundled = process.env.LEX_BUNDLED_SKILLS_PATH?.trim();
  const candidates = [
    ...(explicit ? [path.resolve(explicit)] : []),
    ...(bundled ? [path.resolve(bundled, "..", "core-law-seed")] : []),
    path.resolve(bundledRuntimeRoot(), "..", "core-law-seed")
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.json"))) ?? null;
}

export function resolveRuntimeRoot(): string {
  const explicitlyConfigured =
    process.env
      .LEX_SKILLS_PATH
      ?.trim();
  if (explicitlyConfigured) {
    return path.resolve(
      explicitlyConfigured
    );
  }

  // Desktop (sidecar) podaje korpus wbudowany osobno, aby nakładka skilli
  // przeszła walidację przy starcie i w razie awarii wróciła do poprzedniej
  // lub wbudowanej wersji.
  const bundledFromEnv =
    process.env
      .LEX_BUNDLED_SKILLS_PATH
      ?.trim();
  const bundled =
    bundledFromEnv
      ? path.resolve(
          bundledFromEnv
        )
      : bundledRuntimeRoot();
  const recovered =
    recoverSkillOverlayForStartup(
      bundled
    );
  return recovered.root ??
    bundled;
}

// Newer legal skills from the model accounts, unless the corpus path is
// pinned explicitly (development, validation).
function resolveAccountSkillRoot(
  baseRoot: string
): string {
  if (process.env.LEX_SKILLS_PATH?.trim()) {
    return baseRoot;
  }
  try {
    const result =
      applyAccountSkills(
        baseRoot
      );
    for (const skill of result.applied) {
      process.stderr.write(
        `LEX_ACCOUNT_SKILL_APPLIED:${skill.name}:${skill.source}:${skill.bundledVersion ?? "none"}->${skill.version}\n`
      );
    }
    for (const skill of result.rejected) {
      process.stderr.write(
        `LEX_ACCOUNT_SKILL_REJECTED:${skill.name}:${skill.source}:${skill.reason}\n`
      );
    }
    return result.root;
  } catch (error) {
    process.stderr.write(
      `LEX_ACCOUNT_SKILLS_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}\n`
    );
    return baseRoot;
  }
}

// A text model idle this long gives the card to OCR (ms).
const LOCAL_MODEL_OCR_RELEASE_IDLE_MS = 60_000;

export async function startLocalServer(options?: {
  host?: string;
  port?: number;
}): Promise<{
  host: string;
  port: number;
  close(): Promise<void>;
}> {
  const host = options?.host ?? process.env.LEX_HOST ?? DEFAULT_HOST;
  const rawPort = options?.port ?? Number(process.env.LEX_PORT ?? DEFAULT_PORT);
  const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535
    ? rawPort
    : DEFAULT_PORT;

  assertLoopbackHost(host);

  const baseRuntimeRoot =
    resolveRuntimeRoot();
  const runtimeRoot =
    resolveAccountSkillRoot(
      baseRuntimeRoot
    );
  const registry =
    new LexSkillRegistry(
      runtimeRoot
    );
  const issues = [...registry.scan(), ...registry.validateDeclarations()];
  if (issues.length > 0) {
    throw new Error(
      `Lex corpus validation failed before HTTP startup: ${issues.length} issue(s).`
    );
  }

  const caseFileStore =
    new LocalCaseFileStore();
  // A copy chosen in Settings takes the data's place here, before any store opens it.
  const replacedData = applyPendingRestore(caseFileStore.rootDir);
  if (replacedData) console.log(`DATA_RESTORED:previous=${replacedData}`);
  // Decisions downloaded once (verification, preview): quotes are marked on this copy.
  configureCaseLawStore(path.join(caseFileStore.rootDir, "case-law"));
  configurePdfTextCache(path.join(caseFileStore.rootDir, "eli-pdf-text"));
  // Model zapasowy routingu dziedzin (Ustawienia, domyślnie wyłączony).
  configureDomainFallback(path.join(caseFileStore.rootDir, "settings"));
  configureLocalOfflineMode(path.join(caseFileStore.rootDir, "settings"));
  configureWebSearchSettings(path.join(caseFileStore.rootDir, "settings"));
  configureUsageLog(path.join(caseFileStore.rootDir, "usage"));
  // Pages built by JavaScript or behind a bot check: read through the local browser (Docker, next
  // to SearXNG) when it runs; LEX_BROWSER_RENDER=0 turns it off.
  if (process.env.LEX_SEJM_PENDING !== "0") {
    const pending = new SejmPendingActs();
    configureSejmPendingActs(pending);
    // The current term's bills load in the background, so the first answer need not wait for them.
    void pending.ready(0);
  }
  if (process.env.LEX_BROWSER_RENDER !== "0") configurePageRenderer(new CdpPageRenderer(process.env.LEX_BROWSER_URL?.trim() || undefined));
  // The browser the model drives: the same local Chromium, its own tabs; off in Settings or with LEX_MODEL_BROWSER=0.
  if (process.env.LEX_BROWSER_RENDER !== "0" && process.env.LEX_MODEL_BROWSER !== "0") {
    configureModelBrowser(new ModelBrowser(process.env.LEX_BROWSER_URL?.trim() || undefined), () => webSearchSettings().modelBrowser);
  }
  // Startpage on the user's session: the cookies kept (sealed) across restarts when the user chose it.
  configureLawSourceSessionStore(startpageSessionStore);
  // Courts' wokanda sessions from the user's verification windows survive a restart (sealed).
  configureWokandaSessionStore(wokandaSessionDiskStore);
  configureJurisdiction(path.join(caseFileStore.rootDir, "settings"));
  const authStore =
    new LocalAuthStore({
      rootDir:
        caseFileStore.rootDir
    });
  const sharedTemplateStore =
    new LocalSharedTemplateStore({
      rootDir:
        caseFileStore.rootDir
    });
  const officeEditor =
    new LocalOfficeEditor();
  const templateProfileService =
    new LocalTemplateProfileService(
      sharedTemplateStore
    );
  const privacyVaultStore =
    new EncryptedPrivacyVaultStore({
      rootDir:
        caseFileStore.rootDir
    });
  const secureCaseUploadStore =
    new SecureCaseUploadStore({
      rootDir:
        caseFileStore.rootDir
    });
  const secureCaseDocumentStore =
    new SecureCaseDocumentStore({
      rootDir:
        caseFileStore.rootDir
    });
  const secureCaseArtifactStore =
    new SecureCaseArtifactStore({
      rootDir:
        caseFileStore.rootDir
    });
  const workspaceStore =
    new EncryptedCaseWorkspaceStore({
      rootDir:
        caseFileStore.rootDir
    });
  const caseScheduleStore =
    new EncryptedCaseScheduleStore({
      rootDir:
        caseFileStore.rootDir
    });
  const documentGenerationState =
    new DocumentGenerationStateStore({
      rootDir:
        caseFileStore.rootDir
    });
  const caseKnowledgeSearch =
    new LocalCaseKnowledgeSearch(
      secureCaseDocumentStore
    );
  const legacyCaseStorageMigrator =
    new LegacyCaseStorageMigrator(
      secureCaseUploadStore,
      {
        rootDir:
          caseFileStore.rootDir
      }
    );
  const caseSecurityRotation =
    new CaseSecurityRotationCoordinator(
      privacyVaultStore,
      secureCaseUploadStore,
      secureCaseDocumentStore,
      secureCaseArtifactStore,
      workspaceStore,
      caseScheduleStore
    );
  await secureCaseUploadStore
    .cleanupOrphanedWorkdirs();

  const authService =
    new LocalAuthService(
      authStore
    );
  if (
    authService.status()
      .requiresBootstrap
  ) {
    const bootstrap =
      await authService.bootstrap({
        loginName: "admin",
        displayName: "Administrator",
        password: "admin",
        passwordSetupPending: true
      });
    authService.logoutAuthorization(
      `Bearer ${bootstrap.sessionToken}`
    );
  }
  const guideSessionStore =
    new GuideSessionStateStore();
  const unsubscribeGuideRevocation =
    authService.onSessionRevoked(
      (event) => {
        guideSessionStore.revoke(
          event.sessionId
        );
      }
    );
  const supportService =
    new LocalSupportService({
      installationId:
        process.env
          .LEX_SUPPORT_INSTALLATION_ID,
      challengePublicKey:
        process.env
          .LEX_SUPPORT_CHALLENGE_PUBLIC_KEY,
      vendorPublicKeyPem:
        process.env
          .LEX_SUPPORT_VENDOR_PUBLIC_KEY_PEM,
      vendorKeyId:
        process.env
          .LEX_SUPPORT_VENDOR_KEY_ID,
      securityEvents:
        authStore
    });
  const caseAccessService =
    new LocalCaseAccessService(
      authStore,
      authService,
      caseFileStore,
      caseSecurityRotation,
      caseScheduleStore
    );
  const documentAuthoringService =
    new LocalDocumentAuthoringService(
      privacyVaultStore,
      secureCaseArtifactStore,
      documentGenerationState
    );
  const reauthorizationManager =
    new DeanonymizationReauthorizationManager(
      authService,
      caseAccessService,
      authStore,
      documentGenerationState
    );
  const sensitiveDownloadTickets =
    new SensitiveDownloadTicketManager(
      authService
    );

  const updateDiscovery =
    applicationUpdateDiscovery();
  const maintenance =
    new MaintenanceService(
      updateDiscovery
    );
  // Skills update from the skills repository's releases, against the versions of the skills in use.
  maintenance.useSkillReleases(skillReleaseDiscovery(), () =>
    new Map([...registry.everySkill].map(([name, skill]) => [name, typeof skill.frontmatter.version === "string" ? skill.frontmatter.version.trim() : ""]))
  );
  const skillAutoUpdate = new SkillAutoUpdater(maintenance, skillAutoUpdateSettingsPath());
  if (!process.env.VITEST && process.env.LEX_SKILL_AUTO_UPDATE !== "off") skillAutoUpdate.start();
  const localModels =
    new LocalModelRuntime();
  // Routing by the local model (Settings → Routing spraw): the installed model routes the turns.
  setRoutingModel(() => localModels.configuredModelId());
  setDomainFallbackLocalResolver((id) => localModels.bielikFamilyMember(id));
  setBielikRoutingResolver(() => localModels.bielikFamilyMember("local/bielik-11b-v3.2-q4km"));
  configureSkillRouting(path.join(caseFileStore.rootDir, "settings"));
  const transcriptionModel = new TranscriptionModelManager(path.join(localModels.rootDir, "transcription"));
  const ocrAcceleration = new OcrAccelerationManager(path.join(localModels.rootDir, "ocr-acceleration"));
  // The engine and the threads of OCR on the processor, chosen by a measurement on this computer.
  const ocrCpu = new OcrCpuEngineManager(path.join(localModels.rootDir, "ocr-cpu"), ocrAcceleration.modelDir);
  setOcrCpuEngine(ocrCpu);
  const transcriptionAcceleration = new TranscriptionAccelerationManager(path.join(localModels.rootDir, "transcription-acceleration"));
  transcriptionAcceleration.modelInstalled = () => transcriptionModel.installed();

  // Server mode (off by default; LEX_SERVER_MODE_FORCE=on|off fixes it for a container).
  const serverModeDir = path.join(caseFileStore.rootDir, "server");
  const serverMode = new ServerModeService(
    new ServerModeStore(serverModeDir),
    new ServerSecretBox({ keyPath: path.join(serverModeDir, "secret.key"), envKey: process.env.LEX_SERVER_SECRET_KEY }),
    authService,
    { forceEnv: process.env.LEX_SERVER_MODE_FORCE, networkForceEnv: process.env.LEX_NETWORK_ACCESS_FORCE }
  );
  // A container fixed to PROXY without its public https:// name: nobody is let in from outside, said at start.
  if (process.env.LEX_NETWORK_ACCESS_FORCE?.trim().toUpperCase() === "PROXY" && serverMode.networkAccess() !== "PROXY") {
    process.stderr.write("LEX_NETWORK_ACCESS_FORCE:PROXY_INACTIVE: server mode off or LEX_PUBLIC_BASE_URL not https://name\n");
  }
  // Server mode: the admin's global API keys for every account.
  // RAG of the acts (core law): the chosen jurisdiction on a desktop, every jurisdiction in server mode.
  setCoreLawScope(() => (serverMode.isEnabled() ? "all" : "active"));
  const environmentCredentials =
    new EnvironmentCredentialResolver();
  const credentials =
    new ServerModeCredentialResolver(
      new MemoryOverlayCredentialResolver(
        environmentCredentials
      ),
      environmentCredentials,
      serverMode
    );
  // Internet search through Gemini with Google Search uses the Google key saved for the models.
  configureGeminiSearchKey(() => credentials.getApiKey("google"));
  configureProviderSearchKey("anthropic", () => credentials.getApiKey("anthropic"));
  configureProviderSearchKey("openai", () => credentials.getApiKey("openai"));
  const accountSessions =
    new AccountSessionManager();
  const providerRegistry = createLiveProviderRegistry(
    credentials,
    localModels,
    accountSessions
  );
  const providerGateway = new ProviderGateway(providerRegistry, serverMode);
  // Stanza NER plus the SGJP name dictionary and address patterns. The Stanza model
  // is loaded once, in the background now, not for every checked message.
  const documentComponents = new DocumentComponents();
  const stanzaRecognizer =
    new LocalStanzaNamedEntityRecognizer();
  if (!["missing", "installing", "restart", "failed"].includes(documentComponents.status().phase)) stanzaRecognizer.warmUp();
  const gazetteerRecognizer =
    new LocalGazetteerRecognizer();
  if (!["missing", "installing", "restart", "failed"].includes(documentComponents.status().phase)) gazetteerRecognizer.warmUp();
  documentComponents.setBeforeStart(() => { stanzaRecognizer.close(); gazetteerRecognizer.close(); });
  const stanzaNamedEntities =
    new CompositeRecognizer([
      stanzaRecognizer,
      gazetteerRecognizer
    ]);
  // Start check of the local recognizers (Stanza, Morfeusz): a failure and its reason are
  // logged now and shown in the first document preview, not found out on a leaked name.
  if (!["missing", "installing", "restart", "failed"].includes(documentComponents.status().phase)) void stanzaNamedEntities.selfTest().then((statuses) => {
    for (const status of statuses) {
      process.stderr.write(`PRIVACY_RECOGNIZER_SELF_TEST:${status.name}:${status.ok ? "OK" : status.reason ?? "FAILED"}\n`);
    }
  });
  const privacyNamedEntities =
    new LocalLlmPrivacyNamedEntityRecognizer(
      providerGateway,
      localModels,
      stanzaNamedEntities
    );
  const modelCatalog =
    new DynamicModelCatalog(
      credentials,
      undefined,
      localModels
    );

  // One act, one request: every check of a provision reads the kept ELI answer.
  const eliFetch = cachedEliFetch(globalThis.fetch.bind(globalThis));
  const legalSourceVerifier =
    new OfficialLegalSourceVerifier(
      eliFetch,
      undefined,
      new LocalPdfTextExtractor(undefined, { lines: true, markSmallLines: true })
    );
  // Konto może nadpisać korpus samymi skillami — serwery MCP bierzemy z pierwszego korpusu, który je ma.
  const mcpConnectors =
    new LexMcpConnectorStore(
      connectorCorpusRoot(runtimeRoot, baseRuntimeRoot)
    );
  // Sessions of the verification windows reach the connectors (R2A sources behind a bot check).
  configureBrowserSessionsFile(mcpConnectors.browserSessionsFile);
  const snFetch = withSnSession(globalThis.fetch.bind(globalThis), () => mcpConnectors.snSession());
  const legalFederationTools =
    new LegalFederationToolRuntime(
      undefined,
      undefined,
      mcpConnectors
    );
  // Common courts: their portal (the "sp" connector) is searched before SAOS (case-law-search.ts).
  configureCommonCourtsSearch(async (query, limit) => {
    const reply = await legalFederationTools.direct({ source: "sp", tool: "sp_szukaj", arguments: { fraza: query } });
    if (!reply.ok) return null;
    const raw = typeof reply.result === "string" ? reply.result : JSON.stringify(reply.result);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
      const text = (parsed as { content?: Array<{ text?: string }> }).content?.[0]?.text;
      if (text) parsed = JSON.parse(text);
    } catch {
      return null;
    }
    return commonCourtsCandidates(parsed, query, limit);
  });
  // The ruling's text from the same portal (sp_pobierz): read before the model answers (case-issue).
  configureCommonCourtsReader(async (urlOrId) => {
    const reply = await legalFederationTools.direct({ source: "sp", tool: "sp_pobierz", arguments: { url_lub_id: urlOrId } });
    if (!reply.ok) return null;
    const raw = typeof reply.result === "string" ? reply.result : JSON.stringify(reply.result);
    try {
      let parsed = JSON.parse(raw) as Record<string, unknown>;
      const inner = (parsed as { content?: Array<{ text?: string }> }).content?.[0]?.text;
      if (inner) parsed = JSON.parse(inner) as Record<string, unknown>;
      const result = (parsed.result ?? parsed) as Record<string, unknown>;
      const text = typeof result.tresc === "string" ? result.tresc : "";
      if (text.length < 200) return null;
      return {
        text,
        ...(typeof result.sygnatura === "string" ? { signature: result.sygnatura } : {}),
        ...(typeof result.sad === "string" ? { court: result.sad } : {}),
        ...(typeof result.data === "string" ? { date: result.data } : {})
      };
    } catch {
      return null;
    }
  });

  // Morfeusz2/SGJP person-name morphology in the payload Python.
  const personMorphology =
    new LocalPersonMorphology();
  personMorphology.warmUp();

  // Official ELI texts of every act named in the domain act maps; refreshed
  // in the background, kept locally for offline and local-model use. Scanned
  // PDFs (old Dz.U.) are read with the local OCR.
  // On the graphics card when it was measured faster here, as the files of a case (a page of a treaty
  // takes the processor about a minute); while a local model is loaded the card is left to it.
  const quietOcr = new LocalPaddleOcrEngine({
    quiet: true,
    persistent: true,
    acceleration: () => (localModels.resident ? null : ocrAcceleration.environment())
  });
  void removeOcrLeftovers();
  const coreLawIndex =
    new CoreLawIndex(undefined, undefined, undefined, undefined, undefined, quietOcr);
  try {
    coreLawIndex.load(
      runtimeRoot,
      coreLawSeedDir()
    );
    // The law of past years in its own file: what this copy replaces or finds repealed goes there.
    try {
      const history = new LawHistory(path.join(coreLawIndex.directory, "history"));
      setLawHistory(history);
      coreLawIndex.onRetired = (record) => history.keep(record);
    } catch (error) {
      process.stderr.write(`LEX_LAW_HISTORY_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}\n`);
    }
    // A bare article given an act that has no such article: the one act named in the answer that
    // holds it (finalization-gate.ts actHoldingArticle), read from this copy.
    // The day of a ruling and the existence of an act named by its title (citation-identity.ts).
    setDecisionOracle((signature) => [
      ...(sharedCaseLawDatabase()?.bySignature(signature) ?? []).flatMap(({ card }) => (card.date ? [{ date: card.date.slice(0, 10), kind: rulingKind(card.kind) }] : [])),
      ...(caseLawRepository()?.officialCopies("SN", signature) ?? []).flatMap((copy) => (copy.date ? [{ date: copy.date.slice(0, 10), kind: copy.form ?? null }] : []))
    ]);
    setActExistenceFetch((url) => fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" } }));
    setArticleOracle((act, claim) => articleInAct(coreLawIndex, act, claim));
    if (
      !/^(off|0|false)$/i.test(
        process.env.LEX_CORE_LAW_REFRESH?.trim() ?? ""
      )
    ) {
      void coreLawIndex
        .refresh()
        .catch((error) => {
          process.stderr.write(
            `LEX_CORE_LAW_REFRESH_FAILED:${error instanceof Error ? error.message : String(error)}\n`
          );
        });
      // Daily ELI check while the application runs, not only at start.
      coreLawIndex.startSchedule();
      lawHistory()?.start();
      // The local database of rulings (case-law-db.ts): on in server mode, or LEX_CASE_LAW_SYNC=1.
      configureAccountModelWebSearch(() => webSearchSettings().accountModelWebSearch);
      startCaseLawSync({
        isServerMode: () => serverMode.isEnabled(),
        snFetcher: snFetch as unknown as SyncFetch,
        ocr: quietOcr,
        // Scans pasted into .doc files (the ZUS archives): read by the same picture OCR as case files.
        imageOcr: new LocalPaddleImageOcrEngine({ acceleration: () => ocrAcceleration.environment(), persistent: true })
      });
      publishedBases({
        database: () => {
          const held = sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir());
          setSharedCaseLawDatabase(held);
          return held;
        },
        national: () => nationalLawStore()
      })?.resume();
      // Search by meaning (case-law-semantic.ts) when its model is on this computer.
      startSemanticSearch(() => {
        // Polish rulings: with another country chosen the desktop leaves them alone (server mode keeps every country).
        if (activeCountry() !== "PL" && !serverMode.isEnabled()) return null;
        const held = sharedCaseLawDatabase() ?? (hasCaseLawDatabase(defaultCaseLawDbDir()) ? new CaseLawDatabase(defaultCaseLawDbDir()) : null);
        if (held && !sharedCaseLawDatabase()) setSharedCaseLawDatabase(held);
        return held;
      }, () => defaultCaseLawDbDir());
      // Another legal system chosen in Settings: its acts are read and downloaded at once (the previous
      // jurisdiction's are no longer updated on a desktop; server mode keeps every jurisdiction).
      mcpConnectors.onJurisdictionChange(() => {
        coreLawIndex.reloadMapsIfChanged();
        void coreLawIndex.refresh().catch(() => undefined);
        followJurisdiction(serverMode.isEnabled());
      });
      // The chosen country's own database of acts (national-rag), apart from the Polish copy.
      followJurisdiction(serverMode.isEnabled());
    }
  } catch (error) {
    process.stderr.write(
      `LEX_CORE_LAW_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}\n`
    );
  }

  // Nieprawidłowości każdej sesji (ścieżki skilli, blokady, błędy) - bez treści spraw.
  const anomalyJournal =
    new AnomalyJournal(caseFileStore.rootDir);
  // Pamięć dowodowa wątku: przepis z poprzedniej wiadomości tylko przy tym samym t.j. w ELI.
  // ELI down: the earlier verification stands, unless the local copy already knows of a change of the act.
  const freshnessChecker = new TemporalSourceFreshnessChecker(eliFetch);
  const actFreshness = {
    check: async (act: LegalActDescriptor) => {
      try {
        return await freshnessChecker.check(act);
      } catch (error) {
        const copy = coreLawIndex.summary(act.eli) ?? coreLawIndex.summary(act.baseEli);
        if (!copy || !(copy.pendingConsolidated || copy.pendingAmendments.length)) throw error;
        return { status: "STALE_CONSOLIDATED_TEXT" as const, mode: "CURRENT" as const, checkedAt: copy.relationsCheckedAt ?? "", baseEli: act.baseEli, pinnedEli: act.eli, amendmentsAfter: [] };
      }
    }
  };
  setEuLawCopyDir(path.join(defaultCoreLawDir(), "eu-law"));
  // An amending act after the t.j. is read from the local ELI copy when it holds its text layer
  // (not OCR); otherwise ELI is asked.
  setLocalAmendmentText((eli) => {
    const record = coreLawIndex.record(eli);
    return record && (record.textSource === "html" || record.textSource === "pdf") && record.text?.trim() ? record.text : null;
  });
  setInterestCorpus(registry.root);
  const sessionExecutor = withAnomalyJournal(
    new SafeSessionExecutor(
      registry,
      providerGateway,
      undefined,
      (ledger, context) =>
        new LegalVerificationToolRuntime(
          ledger,
          legalSourceVerifier,
          undefined,
          new TemporalSourceFreshnessChecker(eliFetch),
          // sn.pl with the session the user verified in the app's sn.pl window,
          // as the SN connector of the case-law search does.
          new SupremeCourtCaseVerifier(snFetch),
          new CaseLawSearchService(snFetch),
          coreLawIndex,
          eliFetch,
          (act) => coreLawIndex.adopt(act),
          context?.localModel === true,
          context?.offline === true
        ),
      privacyNamedEntities,
      legalFederationTools,
      coreLawIndex,
      personMorphology,
      (act) => actFreshness.check(act)
    ),
    anomalyJournal
  );
  // Official portals searched before the model answers a question about case law,
  // interpretations or an authority's decisions (official-portal-search.ts).
  configurePortalSearch(async (query, maxResults) => (await new PublicWebSearch().search(query, maxResults)).hits);
  const documentAstGenerator =
    new LegalDocumentAstGenerator(
      sessionExecutor
    );
  // OCR on the card: a text model idle for a minute gives the card back first (the next answer
  // starts it again); during a series of documents, when it answers every few seconds, it stays.
  const ocrCardEnvironment = () => {
    const environment = ocrAcceleration.environment();
    if (environment) void localModels.releaseIfIdle(LOCAL_MODEL_OCR_RELEASE_IDLE_MS, "OCR");
    return environment;
  };
  const caseOcrEngine = new LocalPaddleOcrEngine({
    lineCrops: () => localModels.visionOcr() !== null,
    acceleration: ocrCardEnvironment,
    textModelResident: () => localModels.resident,
    persistent: true
  });
  setNationalOcr(caseOcrEngine);
  // After a series of documents or a conversation: the model's memory back after a quiet while.
  const idleMinutes = Number(process.env.LEX_LOCAL_MODEL_IDLE_MINUTES ?? "5");
  if (Number.isFinite(idleMinutes) && idleMinutes > 0) {
    setInterval(() => {
      void localModels.releaseIfIdle(idleMinutes * 60_000, "IDLE");
    }, 60_000).unref();
  }
  // The measurement reads without the vision model's line images, like any plain OCR.
  const benchmarkOcr = new LocalPaddleOcrEngine();
  ocrAcceleration.reader = (data, pages, acceleration) => benchmarkOcr.benchmarkRead(data, pages, acceleration);
  // The card is set up by the app itself, once: a few minutes after the start (not to slow
  // the first minutes of work); the 6-hourly check only retries a failed attempt.
  const autoOcrAcceleration = () => {
    ocrAcceleration.autoSetup().catch((error: unknown) => {
      process.stderr.write(`OCR_ACCEL_AUTO_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
    });
  };
  ocrCpu.reader = (data, pages, engine, threads) => benchmarkOcr.benchmarkRead(data, pages, engine, threads);
  // After the card (its models are the same files); hourly, because the user's work interrupts it.
  const autoOcrCpu = () => {
    if (!process.env.VITEST && !["DOWNLOADING", "MEASURING"].includes(ocrAcceleration.status().state)) void ocrCpu.autoSetup();
  };
  setTimeout(autoOcrCpu, 15 * 60_000).unref();
  setInterval(autoOcrCpu, 60 * 60_000).unref();
  setTimeout(autoOcrAcceleration, 3 * 60_000).unref();
  setInterval(autoOcrAcceleration, 6 * 60 * 60_000).unref();
  // Transcription on an NVIDIA card: the same once-only setup, a little later than the OCR one
  // (both measurements are background work and would only wait for each other).
  const recordingTranscriber = new LocalWhisperTranscriber(() => transcriptionModel.dir, {
    acceleration: () => transcriptionAcceleration.environment(),
    speakersDir: () => (transcriptionModel.speakersInstalled() ? transcriptionModel.speakersDir : null),
    speakerCount: () => transcriptionModel.speakerCount(),
    mlxDir: () => (transcriptionModel.mlxInstalled() ? transcriptionModel.mlxDir : null)
  });
  // Speaker models (tens of MB) for a transcription model installed before they existed: fetched
  // once in the background, checked against their SHA-256 (the administrator chose transcription).
  // (and on Apple Silicon the GPU copy of the model)
  if (!process.env.VITEST && transcriptionModel.installed() && !transcriptionModel.complete()) {
    setTimeout(() => {
      transcriptionModel.start().catch(() => undefined);
    }, 20_000).unref();
  }
  transcriptionAcceleration.reader = (data, env) => recordingTranscriber.benchmark(data, "audio/opus", env);
  const autoTranscriptionAcceleration = () => {
    transcriptionAcceleration.autoSetup().catch((error: unknown) => {
      process.stderr.write(`STT_ACCEL_AUTO_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
    });
  };
  setTimeout(autoTranscriptionAcceleration, 8 * 60_000).unref();
  setInterval(autoTranscriptionAcceleration, 6 * 60 * 60_000).unref();
  const documentService =
    new LocalPrivateDocumentService(
      new CompleteDocumentIngestor(
        new PdfJsDocumentPageSource(),
        caseOcrEngine
      ),
      privacyNamedEntities,
      24_000,
      new CompleteImageIngestor(
        new LocalPaddleImageOcrEngine({
          lineCrops: () => localModels.visionOcr() !== null,
          acceleration: () => ocrAcceleration.environment(),
          persistent: true
        })
      ),
      privacyVaultStore,
      secureCaseDocumentStore,
      new LocalOfficeDocumentTextExtractor(),
      new LocalSpreadsheetTextExtractor(),
      personMorphology,
      new LocalPageImageMasker(),
      registryEnrichmentFor(legalFederationTools),
      () => {
        const vision = localModels.visionOcr();
        return vision ? new LocalVisionLineReader(vision.executable, vision.model, { gpuOffload: vision.gpuOffload }) : null;
      },
      // The vision step: a running text model gives its memory to the vision model.
      async () => {
        if (localModels.status().state !== "STOPPED") await localModels.stop();
      },
      // "z lokalnym AI": the text model starts right before the detection of personal data.
      async () => {
        const modelId = localModels.configuredModelId();
        if (modelId && localModels.status().state !== "READY") await localModels.ensureRunning(modelId);
      },
      recordingTranscriber,
      (fn, fallback) => localModels.withExclusiveModel(fn, fallback)
    );

  const coreApp = createLexHttpApp({
    registry,
    documentDecryptor: new LocalDocumentDecryptor(),
    // Off until a Google OAuth client is configured (see google/config.ts).
    googleRecovery:
      new GoogleRecoveryController(authService),
    googleWorkspace:
      new GoogleWorkspaceController(authService, caseFileStore.rootDir),
    microsoft: new MicrosoftController(authService, caseFileStore.rootDir),
    userGroups: new UserGroupStore(caseFileStore.rootDir, (userId) => authStore.getUserById(userId) !== undefined),
    personMorphology,
    modelCatalog,
    credentialResolver: credentials,
    credentialManager: credentials,
    accountSessions,
    updateDiscovery,
    guideSessionStore,
    processWorkflowStore:
      workspaceStore,
    courtAnalysisWorkflowStore:
      workspaceStore,
    chronologyWorkflowStore:
      workspaceStore,
    contractWorkflowStore:
      workspaceStore,
    orderedCaseWorkflowStore:
      workspaceStore,
    caseMemoryStore:
      workspaceStore,
    // Firm know-how: only the picked files and folders and the firm's default folders.
    firmKnowledgeScope: async ({ caseId, caseDataKey, keyVersion, selection }) => {
      const index = await workspaceStore.readIndex({ caseId, caseDataKey, keyVersion });
      const uploads = await secureCaseUploadStore.listUploads({ caseId, caseDataKey, keyVersion });
      return firmKnowledgeDocumentIds(firmKnowledgeItems(index, selection), uploads);
    },
    // How the model uses each firm document: by the purpose of its folder.
    firmDocumentPurposes: async ({ caseId, caseDataKey, keyVersion }) => {
      const index = await workspaceStore.readIndex({ caseId, caseDataKey, keyVersion });
      const uploads = await secureCaseUploadStore.listUploads({ caseId, caseDataKey, keyVersion });
      return firmDocumentPurposes(index, uploads);
    },
    documentGenerationState,
    caseFileStore,
    secureCaseUploadStore,
    sharedTemplateStore,
    officeEditor,
    templateProfileService,
    authService,
    supportService,
    caseAccessService,
    caseScheduleService:
      caseAccessService,
    caseKnowledgeSearch,
    documentAuthoringService,
    documentAstGenerator,
    reauthorizationManager,
    sensitiveDownloadTickets,
    secureCaseArtifactStore,
    documentService,
    sessionExecutor
  });

  const app = express();
  app.disable("x-powered-by");
  // Strona w przeglądarce: w aplikacji desktop osobny nasłuch (LEX_BROWSER_PORT, domyślnie 4317,
  // 0 wyłącza); bez aplikacji desktop główny nasłuch serwera.
  const desktop = Boolean(process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN?.trim());
  const browserPortSetting = Number(process.env.LEX_BROWSER_PORT ?? DEFAULT_BROWSER_PORT);
  const browserAccess = new BrowserAccess(
    app,
    desktop ? (Number.isInteger(browserPortSetting) && browserPortSetting > 0 && browserPortSetting <= 65535 ? browserPortSetting : 0) : port,
    // The admin's "Adres aplikacji" (before: only LEX_PUBLIC_BASE_URL, so the setting did not open the name).
    () => serverMode.publicAddress(),
    host,
    () => {
      if (serverMode.browserProtocol() !== "HTTPS") return undefined;
      const extra = (process.env.LEX_ALLOWED_HOSTS ?? "").split(",");
      try {
        const base = process.env.LEX_PUBLIC_BASE_URL?.trim();
        if (base) extra.push(new URL(base).hostname);
      } catch {
        // Niepoprawny adres nie trafia do certyfikatu.
      }
      try {
        return ensureCertificate(path.join(serverModeDir, "tls"), certificateNames(extra));
      } catch (error) {
        process.stderr.write(`BROWSER_TLS_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}\n`);
        return undefined;
      }
    }
  );
  app.use(helmet());
  app.use(browserAccess.guard(localOnlyRoute));
  app.use((req, res, next) => {
    if (browserAccess.isBrowserSocket(req.socket)) next();
    else desktopBootstrapGuard(req, res, next);
  });
  app.use(loopbackOriginGuard);
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", sessionActivityMiddleware(authService));
  // The application's own work (rulings, acts, old scans) waits while the office's task runs.
  app.use((req, res, next) => {
    if (isUserTask(req.method, req.path)) {
      const end = userWork.begin();
      res.once("finish", end);
      res.once("close", end);
    }
    next();
  });
  // No new OCR/privacy work while a light installation lacks tools or they are being installed.
  // Count active work too: installation cannot replace dependencies beneath a running request.
  app.use((req, res, next) => {
    const documentWork = usesDocumentTools(req.method, req.path);
    const chatWork = req.method === "POST" && req.path === "/api/sessions/execute";
    if (!documentWork && !chatWork) { next(); return; }
    const release = documentComponents.beginDocumentRequest(chatWork);
    if (!release) { res.status(409).json({ error: "DOCUMENT_COMPONENTS_REQUIRED" }); return; }
    res.once("finish", release); res.once("close", release); next();
  });
  registerServerModeRoutes(app, { authService, serverMode, browserAccess });
  registerLegacyMigrationRoutes(
    app,
    {
      authService,
      securityEvents: authStore,
      caseAccessService,
      migrator:
        legacyCaseStorageMigrator
    }
  );
  registerWorkspaceRoutes(
    app,
    {
      authService,
      caseAccessService,
      uploads:
        secureCaseUploadStore,
      templates:
        sharedTemplateStore,
      privacyVaults:
        privacyVaultStore,
      documentService,
      protectedDocuments:
        secureCaseDocumentStore,
      workspace:
        workspaceStore,
      rootDir:
        caseFileStore.rootDir,
      officeEditor,
      pdfForms: new LocalPdfFormFiller(),
      artifacts:
        secureCaseArtifactStore
    }
  );
  registerMaintenanceRoutes(
    app,
    {
      authService,
      documentComponents,
      localModels,
      maintenance,
      skillAutoUpdate,
      anomalyJournal,
      transcriptionModel,
      ocrAcceleration,
      ocrCpu,
      transcriptionAcceleration,
      routingGateway: providerGateway,
      // The programmatic route as the session applies it: the routing table's task decision for the files.
      patternRoute: (message, materials, stage) =>
        patternMaterialsRoute(message, materials, (text) => {
          const skills = sessionExecutor.executiveSkillsWithMaterials?.(text, materials.map((item) => ({ chunks: [{ text: item.text }] }))) ?? [];
          return skills[0] ? { primary: skills[0] } : null;
        }, stage),
      // The hand-labelled cases without their holdout, and the DR pack (32 000, routing-training-cases-dr.json).
      // Plus their framings and the request compositions per skill (routing-augment.ts).
      routingTrainingExamples: (shortCatalog = false) => {
        const cases = [...readRoutingCases().filter((item) => !item.holdout), ...readRoutingCases(routingPackFile())];
        return routingTrainingExamples(registry, [...cases, ...augmentRoutingCases(cases)], { shortCatalog });
      },
      routingEvaluator: new BielikRoutingEvaluator(async (query, model) =>
        (await new ModelAutoRouter(registry, providerGateway).resolve({ query, provider: "openai", model })).decision
      )
    }
  );
  registerCoreLawRoutes(app, {
    authService,
    index: coreLawIndex
  });
  // Miernik jakości: runtime woła własne API (adres znany po starcie nasłuchu).
  let selfBaseUrl = "";
  registerQualityBenchmarkRoutes(app, {
    authService,
    benchmark: new QualityBenchmarkService({
      rootDir: caseFileStore.rootDir,
      baseUrl: () => selfBaseUrl,
      ...(process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN?.trim() ? { desktopBootstrapToken: process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN.trim() } : {})
    })
  });
  registerDedupRoutes(app, {
    authService,
    caseLaw: new CaseLawDedupService(),
    law: new LawDedupService({ coreLaw: () => coreLawIndex })
  });
  // sn.pl verification window through this server (server mode, browser): sn-proxy.ts.
  registerSnProxyRoutes(app, { authService, proxy: new SnVerificationProxy(mcpConnectors) });
  registerMcpConnectorRoutes(
    app,
    {
      authService,
      caseAccess:
        caseAccessService,
      connectors:
        mcpConnectors,
      search:
        new LegalFederationToolRuntime(
          undefined,
          undefined,
          mcpConnectors
        )
    }
  );
  const dataBackup = new DataBackupService(caseFileStore.rootDir);
  dataBackup.start();
  registerBackupRoutes(app, { authService, backup: dataBackup, root: caseFileStore.rootDir });
  registerWidgetRoutes(app, { authService, frames: new WidgetFrameStore() });
  registerInvoiceRoutes(app, {
    authService,
    invoices: new EncryptedInvoiceStore({
      rootDir: caseFileStore.rootDir
    }),
    legalText: new LegalFederationToolRuntime(
      undefined,
      undefined,
      mcpConnectors
    )
  });
  registerWebApp(app, resolveWebRoot());
  app.use(coreApp);
  app.use(jsonErrorHandler);

  // Chat routing indexes built a few seconds after start (the UI's first requests first),
  // not on the user's first question (chat-warmup.ts). Without the desktop shell too: a server's
  // first question waited 5 s for them (2026-12-23).
  const warmChat = () => {
    if (process.env.VITEST || process.env.LEX_CHAT_WARMUP === "off") return;
    setTimeout(() => {
      void warmChatPathsInSteps(registry, undefined, sessionExecutor).then((ms) => {
        process.stderr.write(`LEX_CHAT_WARMUP:${ms}ms\n`);
        warmSemanticRouting();
      });
    }, 3_000).unref();
  };

  const networkAtStart = serverMode.networkAccess();
  if (!desktop) {
    // Bez aplikacji desktop: jeden nasłuch na stronę i API (127.0.0.1 albo z sieci).
    await browserAccess.start(networkAtStart);
    if (browserAccess.state !== "LISTENING") {
      throw new Error(`LEX_PORT_UNAVAILABLE:${port}:${browserAccess.error ?? ""}`);
    }
    try {
      commitSkillOverlayRuntimeHealth(baseRuntimeRoot);
    } catch (error) {
      await browserAccess.stop();
      gazetteerRecognizer.close();
      personMorphology.close();
      throw error;
    }
    selfBaseUrl = `http://127.0.0.1:${browserAccess.listeningPort}`;
    warmChat();
    return {
      host: networkAtStart === "NETWORK" ? "0.0.0.0" : host,
      port: browserAccess.listeningPort,
      close: async () => {
        await browserAccess.stop();
        void localModels.stop();
        stanzaRecognizer.close();
        gazetteerRecognizer.close();
        personMorphology.close();
        credentials.close();
        skillAutoUpdate.stop();
        serverMode.close();
        supportService.close();
        unsubscribeGuideRevocation();
        guideSessionStore.clear();
        authService.close();
      }
    };
  }
  if (browserAccess.listeningPort > 0) await browserAccess.start(networkAtStart);

  return new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once("error", reject);
    server.once("listening", () => {
      try {
        commitSkillOverlayRuntimeHealth(
          baseRuntimeRoot
        );
      } catch (error) {
        gazetteerRecognizer.close();
        personMorphology.close();
        server.close(() => {
          reject(
            error instanceof Error
              ? error
              : new Error(
                  String(error)
                )
          );
        });
        return;
      }

      const address = server.address();
      const actualPort =
        typeof address === "object" && address
          ? address.port
          : port;
      selfBaseUrl = `http://${host.includes(":") ? `[${host}]` : host}:${actualPort}`;
      warmChat();
      if (!process.env.VITEST) {
        reportBlockedRuntime();
        // The window opens and the user logs in first; the background work starts after it.
        setTimeout(userWork.begin(), START_HOLD_MS).unref();
      }

      resolve({
        host,
        port: actualPort,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            void browserAccess.stop();
            server.close((error) => {
              void localModels.stop();
              stanzaRecognizer.close();
              gazetteerRecognizer.close();
              personMorphology.close();
              credentials.close();
              skillAutoUpdate.stop();
              serverMode.close();
              supportService.close();
              unsubscribeGuideRevocation();
              guideSessionStore.clear();
              authService.close();
              if (error) closeReject(error);
              else closeResolve();
            });
          })
      });
    });
  });
}

const START_HOLD_MS = 30_000;

/** Work that kept the runtime from answering anything for 2 s or more, with its time after the start (runtime.log). */
function reportBlockedRuntime(): void {
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const late = Math.round(now - last - 500);
    if (late >= 2_000) process.stderr.write(`LEX_RUNTIME_BLOCKED:${late}ms:${Math.round(now / 1000)}s\n`);
    last = now;
  }, 500).unref();
}

// The parent at start (the desktop app); an orphan is re-parented, on macOS and Linux
// to launchd/init (pid 1).
const PARENT_AT_START = process.ppid;

/** Where the runtime notes what nearly or did end it (no case text: the error and its stack). */
export function runtimeCrashLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, "LexMachina", "runtime-crash.log")
    : path.join(os.tmpdir(), "LexMachina-runtime-crash.log");
}

function noteRuntimeFault(kind: string, error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error);
  const line = `--- ${new Date().toISOString()} ${kind}\n${detail.slice(0, 4000)}\n`;
  process.stderr.write(`RUNTIME_${kind}:${detail.split("\n")[0]?.slice(0, 300)}\n`);
  try {
    const file = runtimeCrashLogPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const previous = fs.existsSync(file) ? fs.readFileSync(file, "utf8").slice(-60_000) : "";
    fs.writeFileSync(file, previous + line);
  } catch {
    // The note never adds a second failure.
  }
}

/** Where the runtime keeps its diagnostic lines (the desktop app shows no console). */
export function runtimeDiagnosticLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, "LexMachina", "runtime.log")
    : path.join(os.tmpdir(), "LexMachina-runtime.log");
}

/** A diagnostic line worth keeping: a code first ("LOCAL_PRIVACY_MODEL_DEGRADED:…"), never free text. */
export function diagnosticLine(chunk: string): string | null {
  const line = chunk.split("\n")[0] ?? "";
  return /^[A-Z][A-Z0-9_]{3,}[:\s]/.test(line) ? line.slice(0, 400) : null;
}

/**
 * The desktop app inherits the runtime's stderr and shows it nowhere, so a slow or failing
 * recognizer left no trace (user 2026-12-01: anonymisation stood still, nothing to read).
 * Code-prefixed lines only, cut to 400 characters, kept under 1 MB.
 */
export function installRuntimeDiagnosticLog(): void {
  const file = runtimeDiagnosticLogPath();
  const write = process.stderr.write.bind(process.stderr) as (chunk: unknown, ...rest: unknown[]) => boolean;
  (process.stderr as unknown as { write: typeof write }).write = (chunk: unknown, ...rest: unknown[]) => {
    try {
      const text = typeof chunk === "string" ? chunk : Buffer.isBuffer(chunk) ? chunk.toString("utf8") : "";
      for (const part of text.split("\n")) {
        const line = diagnosticLine(part);
        if (!line) continue;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 1_000_000) fs.renameSync(file, `${file}.1`);
        fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
      }
    } catch {
      // Logging never adds a failure.
    }
    return write(chunk, ...rest);
  };
}

export function installRuntimeCrashGuards(): void {
  process.on("unhandledRejection", (reason) => noteRuntimeFault("UNHANDLED_REJECTION", reason));
  process.on("uncaughtException", (error) => {
    noteRuntimeFault("UNCAUGHT_EXCEPTION", error);
    process.exit(70);
  });
}
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === "EPERM";
  }
}

/**
 * The desktop application that started this runtime is gone. Its own process id (LEX_DESKTOP_PID)
 * is checked first: on Windows process.ppid never changes and is the sidecar, which outlives an
 * application ended by force, so the runtime went on alone (user 2026-12-05: the next launch waited
 * for "another copy" building the database). Without it, the parent changing (macOS, Linux).
 */
export function desktopParentGone(
  ppid = process.ppid,
  platform = process.platform,
  desktopPid = Number(process.env.LEX_DESKTOP_PID),
  alive: (pid: number) => boolean = processAlive
): boolean {
  if (Number.isInteger(desktopPid) && desktopPid > 0 && !alive(desktopPid)) return true;
  return ppid !== PARENT_AT_START || (platform !== "win32" && ppid === 1);
}

if (
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) ===
    path.resolve(process.argv[1])
) {
  // One rejected promise nobody awaited (a background task, a timer) ended the whole runtime
  // on Node 24: chat, OCR and transcription stopped at once and the app showed no server.
  // It is logged and the runtime goes on; an uncaught exception still ends it (its state is
  // unknown) and the desktop sidecar starts it again.
  installRuntimeCrashGuards();
  installRuntimeDiagnosticLog();
  // A move of the RAG chosen in Settings runs now, before any database is opened.
  applyPendingRagMoves();
  const pythonCache = configurePythonCache(CURRENT_APPLICATION_VERSION);
  const server = await startLocalServer();
  // After the names' recognizers and the chat's indexes, and never beside the user's own task.
  if (pythonCache && new DocumentComponents().status().phase === "ready") {
    setTimeout(() => {
      void userWork.idle().then(() => primeOcr(pythonCache, ocrWorkerPath()));
    }, 45_000).unref();
  }
  process.stdout.write(
    `Lex Machina runtime listening on http://${server.host}:${server.port}\n`
  );
  // Local SearXNG created in Settings starts with the application (Docker Desktop opened if closed).
  const searchDirectory = webSearchDataDirectory();
  // Docker Desktop started at sign-in opens its dashboard too: turned off once, the app uses the engine only.
  if (process.platform !== "linux") hideDockerDashboardOnStart();
  if (searchDirectory && process.env.LEX_SEARXNG_AUTOSTART !== "0") {
    // First start with a container engine here (Docker installed with the application): the local
    // SearXNG and the browser for reading pages are set up once without the settings.
    const searxngDirectory = path.join(searchDirectory, "searxng");
    const searxngUrl = webSearchSettings().searxngUrl;
    void firstRunLocalSearch({ directory: searxngDirectory, searxngUrl })
      .then((result) => {
        if (!result) return autostartLocalSearxng({ directory: searxngDirectory, searxngUrl });
        if (result.reachable && result.url === LOCAL_SEARXNG_URL && !searxngUrl.trim() && !searxngUrlForced()) setSearxngUrl(result.url);
        return result;
      })
      .then((result) => {
        if (result) process.stderr.write(`LEX_SEARXNG_AUTOSTART:${result.reachable ? "OK" : result.error ?? "NOT_ANSWERING"}\n`);
        return systemBrowserFallback(searchDirectory, result ? (result.error ?? null) : null, Boolean(result));
      })
      .catch((error: unknown) => process.stderr.write(`LEX_SEARXNG_AUTOSTART:${error instanceof Error ? error.message : String(error)}\n`));
  } else if (searchDirectory) {
    void systemBrowserFallback(searchDirectory, null, false);
  }
  // Desktop: the runtime ends with the application that started it. On macOS an app
  // that crashed or was force-quit left node and its Python workers running (a new
  // set at every launch); the parent changing means it is gone.
  if (process.env.LEX_DESKTOP_BOOTSTRAP_TOKEN?.trim()) {
    setInterval(() => {
      if (desktopParentGone()) process.exit(0);
    }, 5_000).unref();
  }
}

/** Task 08.3: the system browser reads JavaScript pages when no container browser can come. */
async function systemBrowserFallback(dataDirectory: string, autostartError: string | null, autostartRan: boolean): Promise<void> {
  if (process.env.LEX_BROWSER_RENDER === "0" || process.env.LEX_SYSTEM_BROWSER === "0") return;
  if (!systemBrowserWanted({ declined: containerEngineDeclined(), autostartError, autostartRan })) return;
  try {
    const result = await startSystemBrowser({ dataDirectory });
    process.stderr.write(`LEX_SYSTEM_BROWSER:${result.started ? `OK:${path.basename(result.executable)}` : result.reason}\n`);
  } catch (error) {
    process.stderr.write(`LEX_SYSTEM_BROWSER:${error instanceof Error ? error.message : String(error)}\n`);
  }
}
