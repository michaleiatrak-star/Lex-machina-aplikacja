import { downloadInstaller, type DownloadProgress } from "./application-download.js";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  WindowsAuthenticodeInstallerVerifier,
  type ApplicationInstallerVerifier,
  type VerifiedApplicationPublisher
} from "./application-update-verifier.js";
import { LexSkillRegistry } from "./registry.js";
import {
  SKILLS_REPOSITORY,
  downloadSkillChannelArchive,
  resolveSkillChannel,
  extractSkillChannelDirectory,
  verifyChannelFiles,
  skillChannelFrom,
  type SkillChannel
} from "./skill-channel.js";
import {
  skillUpdateSignatureMode,
  skillUpdateTrustReady,
  verifySkillUpdateIndex,
  type SkillUpdateIndex,
  type VerifiedSkillIndex
} from "./skill-update-verifier.js";
import {
  modelPackSignatureMode,
  modelPackTrustReady,
  modelUpdateFamilyForId,
  verifyModelPackIndex,
  type LocalModelUpdateFamily,
  type ModelPackEntry,
  type VerifiedModelPackIndex
} from "./model-pack-verifier.js";
import {
  CURRENT_APPLICATION_VERSION,
  compareVersions,
  type UpdateDiscovery,
  type UpdateDiscoveryResult,
  type VerifiedReleaseAsset
} from "./update-discovery.js";

export type ApplicationUpdateDownload = {
  version: string;
  token: string;
  receiptToken: string;
  filename: string;
  sha256: string;
  bytes: number;
  stagedAt: string;
  publisher: VerifiedApplicationPublisher;
};

export type ApplicationUpdateReceipt = {
  schemaVersion: 1;
  kind: "LEX_MACHINA_APPLICATION_UPDATE";
  version: string;
  installerToken: string;
  originalFilename: string;
  sha256: string;
  bytes: number;
  stagedAt: string;
  publisher: VerifiedApplicationPublisher;
};

export type SkillUpdateStatus = {
  currentVersion: string;
  status: "UP_TO_DATE" | "AVAILABLE" | "UNAVAILABLE";
  latestVersion?: string;
  checkedAt: string;
  bundleReady: boolean;
  verificationReady: boolean;
  blockedReason?:
    | "INDEX_MISSING"
    | "SIGNED_INDEX_MISSING"
    | "SIGNER_POLICY_MISSING";
  // Przy UNAVAILABLE: NO_RELEASE (brak wydania w repozytorium) albo błąd GitHub API.
  unavailableReason?: string;
  repository?: string;
  signatureMode:
    | "SIGNED_REQUIRED"
    | "UNSIGNED_ALLOWED";
};

// Skille z repozytorium Lex Machina, kanał rozwojowy (skill-channel.ts).
export type SkillChannelInstalled = {
  channel: SkillChannel;
  commit: string;
  directory: string;
  treeSha: string;
  installedAt: string;
  health: string | null;
};

export type SkillChannelStatus = {
  channel: SkillChannel;
  repository: string;
  status: "UP_TO_DATE" | "AVAILABLE" | "UNAVAILABLE";
  checkedAt: string;
  // Zainstalowana nakładka z kanału; brak = skille wbudowane w instalator aplikacji.
  installed: SkillChannelInstalled | null;
  latest?: {
    commit: string;
    committedAt: string | null;
    directory: string;
    treeSha: string;
    files: number;
  };
  unavailableReason?: string;
};

export type SkillChannelRefreshResult = {
  channel: SkillChannel;
  commit: string;
  directory: string;
  files: number;
  installedAt: string;
  restartRequired: true;
  skillRoot: string;
};

export type SkillUpdateApplyResult = {
  previousVersion: string;
  installedVersion: string;
  installedAt: string;
  restartRequired: true;
  skillRoot: string;
};

export type ModelPackUpdateStatus = {
  status:
    | "NOT_CONFIGURED"
    | "UP_TO_DATE"
    | "AVAILABLE"
    | "UNAVAILABLE"
    | "BLOCKED";
  checkedAt: string;
  // false: no model pack was ever published with the release (the model of the installer is the
  // newest one). Before, this read as "the update index is invalid".
  packPublished?: boolean;
  modelId?: string;
  modelFamily?: LocalModelUpdateFamily;
  currentSha256?: string;
  latestPackVersion?: string;
  targetModelId?: string;
  targetDisplayName?: string;
  targetBytes?: number;
  targetSha256?: string;
  verificationReady: boolean;
  signatureMode:
    | "SIGNED_REQUIRED"
    | "UNSIGNED_ALLOWED";
  signerKeyId?: string;
  blockedReason?:
    | "SIGNED_INDEX_MISSING"
    | "SIGNER_POLICY_MISSING"
    | "APP_INCOMPATIBLE"
    | "MODEL_NOT_IN_INDEX"
    | "PACK_VERSION_ROLLBACK"
    | "PACK_VERSION_HASH_CONFLICT"
    | "INDEX_INVALID";
};

export type VerifiedModelPackTarget = {
  packVersion: string;
  signerKeyId: string;
  indexSha256: string;
  model: ModelPackEntry;
};

function localAppDataRoot(): string {
  const base = process.env.LOCALAPPDATA?.trim();
  if (base) return path.resolve(base, "LexMachina");
  return path.resolve(os.homedir(), ".lex-machina");
}

export function skillAutoUpdateSettingsPath(): string {
  return path.join(localAppDataRoot(), "skills", "auto-update.json");
}

export function installedSkillOverlayRoot(): string {
  return path.join(localAppDataRoot(), "skills", "current");
}

export function installedSkillOverlayPreviousRoot(): string {
  return path.join(localAppDataRoot(), "skills", "previous");
}

export type SkillOverlayStartupResult = {
  root: string | null;
  action:
    | "BUNDLED"
    | "CURRENT_HEALTHY"
    | "CURRENT_RUNTIME_VALIDATION"
    | "ROLLED_BACK_TO_PREVIOUS"
    | "ROLLED_BACK_TO_BUNDLED";
  version: string | null;
  rolledBackFromVersion?: string;
};

export function validateSkillOverlayRoot(
  root: string,
  options?: {
    requireVersionMarker?: boolean;
    fallbackVersion?: string;
  }
): {
  healthy: boolean;
  version: string | null;
  issues: string[];
} {
  const resolved = path.resolve(root);
  if (
    !fs.existsSync(resolved) ||
    !fs.statSync(resolved).isDirectory()
  ) {
    return {
      healthy: false,
      version: null,
      issues: ["ROOT_MISSING"]
    };
  }

  let version: string | null = null;
  const versionMarker =
    markerPath(resolved);
  if (
    fs.existsSync(
      versionMarker
    )
  ) {
    try {
      const marker = JSON.parse(
        fs.readFileSync(
          versionMarker,
          "utf8"
        )
      ) as {
        version?: unknown;
      };
      if (
        typeof marker.version !==
          "string" ||
        !/^\d+\.\d+\.\d+$/.test(
          marker.version
        )
      ) {
        return {
          healthy: false,
          version: null,
          issues: [
            "VERSION_MARKER_INVALID"
          ]
        };
      }
      version = marker.version;
    } catch {
      return {
        healthy: false,
        version: null,
        issues: [
          "VERSION_MARKER_INVALID"
        ]
      };
    }
  } else if (
    options?.requireVersionMarker ??
    true
  ) {
    return {
      healthy: false,
      version: null,
      issues: [
        "VERSION_MARKER_MISSING"
      ]
    };
  } else {
    version =
      options?.fallbackVersion ??
      null;
  }

  const registry =
    new LexSkillRegistry(resolved);
  const issues = [
    ...registry.scan(),
    ...registry.validateDeclarations()
  ].map(
    (issue) =>
      issue.code +
      ":" +
      (issue.skill ?? "") +
      ":" +
      (issue.target ?? "")
  );
  if (
    registry.skills.size === 0
  ) {
    issues.push("NO_SKILLS");
  }

  return {
    healthy:
      issues.length === 0,
    version,
    issues
  };
}

type SkillHealthMarker = {
  version?: unknown;
  health?: unknown;
  installedAt?: unknown;
};

function readSkillHealthMarker(
  root: string
): SkillHealthMarker | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(
        markerPath(root),
        "utf8"
      )
    ) as unknown;
    return (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    )
      ? parsed as SkillHealthMarker
      : null;
  } catch {
    return null;
  }
}

function writeSkillHealthMarker(
  root: string,
  patch: Record<string, unknown>
): void {
  const target =
    markerPath(root);
  let existing:
    Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(
      fs.readFileSync(
        target,
        "utf8"
      )
    ) as unknown;
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    ) {
      existing =
        parsed as
          Record<string, unknown>;
    }
  } catch {
    // Validation runs before this helper is used.
  }

  const temporary =
    target + ".tmp";
  fs.writeFileSync(
    temporary,
    JSON.stringify(
      {
        ...existing,
        ...patch
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  fs.renameSync(
    temporary,
    target
  );
}

export function recoverSkillOverlayForStartup(
  bundledRoot?: string
): SkillOverlayStartupResult {
  const current =
    installedSkillOverlayRoot();
  const previous =
    installedSkillOverlayPreviousRoot();

  if (
    !fs.existsSync(current)
  ) {
    return {
      root: null,
      action: "BUNDLED",
      version: null
    };
  }

  const currentHealth =
    validateSkillOverlayRoot(
      current
    );
  const marker =
    currentHealth.healthy
      ? readSkillHealthMarker(
          current
        )
      : null;
  const markerHealth =
    typeof marker?.health ===
      "string"
      ? marker.health
      : null;

  if (
    currentHealth.healthy &&
    markerHealth ===
      "PENDING_RESTART_VALIDATION"
  ) {
    writeSkillHealthMarker(
      current,
      {
        health:
          "RUNTIME_VALIDATION_IN_PROGRESS",
        runtimeValidationStartedAt:
          new Date().toISOString()
      }
    );
    return {
      root: current,
      action:
        "CURRENT_RUNTIME_VALIDATION",
      version:
        currentHealth.version
    };
  }

  const effectiveCurrentHealth =
    currentHealth.healthy &&
    markerHealth ===
      "RUNTIME_VALIDATION_IN_PROGRESS"
      ? {
          healthy: false,
          version:
            currentHealth.version,
          issues: [
            "RUNTIME_VALIDATION_INCOMPLETE"
          ]
        }
      : currentHealth;

  if (
    effectiveCurrentHealth.healthy
  ) {
    return {
      root: current,
      action:
        "CURRENT_HEALTHY",
      version:
        effectiveCurrentHealth.version
    };
  }

  const previousHealth =
    validateSkillOverlayRoot(
      previous
    );
  if (
    !previousHealth.healthy
  ) {
    const bundledHealth =
      bundledRoot
        ? validateSkillOverlayRoot(
            bundledRoot,
            {
              requireVersionMarker:
                false,
              fallbackVersion:
                CURRENT_APPLICATION_VERSION
            }
          )
        : {
            healthy: false,
            version: null,
            issues: [
              "BUNDLED_ROOT_NOT_PROVIDED"
            ]
          };

    if (
      bundledRoot &&
      bundledHealth.healthy
    ) {
      const failed =
        path.join(
          path.dirname(current),
          "failed-" +
          Date.now() +
          "-" +
          randomBytes(4)
            .toString("hex")
        );
      fs.renameSync(
        current,
        failed
      );
      try {
        fs.rmSync(
          failed,
          {
            recursive: true,
            force: true
          }
        );
      } catch {
        // Keeping a quarantined failed overlay is safer than restoring it.
      }
      return {
        root:
          path.resolve(
            bundledRoot
          ),
        action:
          "ROLLED_BACK_TO_BUNDLED",
        version:
          bundledHealth.version,
        ...(effectiveCurrentHealth.version
          ? {
              rolledBackFromVersion:
                effectiveCurrentHealth.version
            }
          : {})
      };
    }

    throw new Error(
      "SKILL_OVERLAY_STARTUP_INVALID_NO_ROLLBACK:current=" +
      effectiveCurrentHealth.issues.join(",") +
      ":previous=" +
      previousHealth.issues.join(",") +
      ":bundled=" +
      bundledHealth.issues.join(",")
    );
  }

  const failed =
    path.join(
      path.dirname(current),
      "failed-" +
      Date.now() +
      "-" +
      randomBytes(4).toString("hex")
    );

  fs.renameSync(
    current,
    failed
  );
  try {
    fs.renameSync(
      previous,
      current
    );
  } catch (error) {
    fs.renameSync(
      failed,
      current
    );
    throw error;
  }

  try {
    writeSkillHealthMarker(
      current,
      {
        health:
          "ROLLED_BACK_HEALTHY",
        validatedAt:
          new Date().toISOString(),
        rolledBackFromVersion:
          effectiveCurrentHealth.version,
        rollbackReason:
          effectiveCurrentHealth.issues
      }
    );
    fs.rmSync(
      failed,
      {
        recursive: true,
        force: true
      }
    );
  } catch (error) {
    throw error;
  }

  return {
    root: current,
    action:
      "ROLLED_BACK_TO_PREVIOUS",
    version:
      previousHealth.version,
    ...(effectiveCurrentHealth.version
      ? {
          rolledBackFromVersion:
            effectiveCurrentHealth.version
        }
      : {})
  };
}

export function commitSkillOverlayRuntimeHealth(
  root: string
): void {
  const current =
    installedSkillOverlayRoot();
  const resolved =
    path.resolve(root);
  if (
    !fs.existsSync(current) ||
    resolved !==
      path.resolve(current)
  ) {
    return;
  }

  const health =
    validateSkillOverlayRoot(
      current
    );
  if (!health.healthy) {
    throw new Error(
      "SKILL_OVERLAY_RUNTIME_COMMIT_INVALID"
    );
  }

  const marker =
    readSkillHealthMarker(
      current
    );
  if (
    marker?.health !==
      "RUNTIME_VALIDATION_IN_PROGRESS"
  ) {
    return;
  }

  writeSkillHealthMarker(
    current,
    {
      health:
        "ACTIVE_HEALTHY",
      runtimeValidatedAt:
        new Date().toISOString()
    }
  );
}

export function applicationUpdateStagingRoot(): string {
  return path.join(os.tmpdir(), "LexMachinaUpdate");
}

function markerPath(root: string): string {
  return path.join(root, ".lex-skills-version.json");
}

export function installedSkillOverlayVersion(): string | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(markerPath(installedSkillOverlayRoot()), "utf8")
    ) as { version?: unknown };
    return typeof parsed.version === "string"
      ? parsed.version
      : null;
  } catch {
    return null;
  }
}

function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

async function downloadVerified(
  asset: VerifiedReleaseAsset,
  fetchImpl: typeof fetch
): Promise<Uint8Array> {
  const response = await fetchImpl(asset.url, {
    headers: {
      Accept: "application/octet-stream"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(30 * 60_000)
  });
  if (!response.ok) {
    throw new Error(`UPDATE_ASSET_DOWNLOAD_FAILED:${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== asset.sha256.toLowerCase()) {
    throw new Error("UPDATE_ASSET_HASH_MISMATCH");
  }
  if (asset.bytes !== undefined && bytes.byteLength !== asset.bytes) {
    throw new Error("UPDATE_ASSET_SIZE_MISMATCH");
  }
  return bytes;
}

function requireLatestVersion(
  status: UpdateDiscoveryResult
): string {
  if (!status.latestVersion) {
    throw new Error("UPDATE_RELEASE_VERSION_MISSING");
  }
  return status.latestVersion;
}

function extractZip(zipPath: string, destination: string): void {
  fs.mkdirSync(destination, { recursive: true });
  const result = process.platform === "win32"
    ? spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          "Expand-Archive -LiteralPath $args[0] -DestinationPath $args[1] -Force",
          zipPath,
          destination
        ],
        { encoding: "utf8", windowsHide: true }
      )
    : spawnSync(
        "unzip",
        ["-q", zipPath, "-d", destination],
        { encoding: "utf8" }
      );
  if (result.status !== 0) {
    throw new Error(
      `SKILL_UPDATE_EXTRACT_FAILED:${result.stderr || result.stdout || result.status}`
    );
  }
}

function skillFileSha256(
  filePath: string
): string {
  return createHash("sha256")
    .update(fs.readFileSync(filePath))
    .digest("hex");
}

export function validateSkillCandidateAgainstIndex(
  registry: LexSkillRegistry,
  index: SkillUpdateIndex
): void {
  // The whole corpus is replaced: every skill, not only those of the chosen legal system.
  const actualIds = [
    ...registry.everySkill.keys()
  ].sort();
  const indexedIds =
    index.skills
      .map((skill) => skill.id)
      .sort();

  if (
    JSON.stringify(actualIds) !==
    JSON.stringify(indexedIds)
  ) {
    throw new Error(
      "SKILL_UPDATE_INDEX_SKILL_SET_MISMATCH"
    );
  }

  for (const expected of index.skills) {
    const actual =
      registry.everySkill.get(expected.id);
    if (!actual) {
      throw new Error(
        "SKILL_UPDATE_INDEX_SKILL_SET_MISMATCH"
      );
    }
    const version =
      typeof actual.frontmatter.version ===
        "string"
        ? actual.frontmatter.version.trim()
        : "";
    if (version !== expected.version) {
      throw new Error(
        `SKILL_UPDATE_INDEX_VERSION_MISMATCH:${expected.id}`
      );
    }

    const actualHash =
      skillFileSha256(
        actual.skillFile
      );
    if (
      actualHash !==
      expected.sha256.toLowerCase()
    ) {
      throw new Error(
        `SKILL_UPDATE_INDEX_HASH_MISMATCH:${expected.id}`
      );
    }

    const dependencies = [
      ...new Set(
        actual.frontmatter
          .dependencies?.requires ??
          []
      )
    ].sort();
    if (
      JSON.stringify(dependencies) !==
      JSON.stringify(
        [...expected.dependencies]
          .sort()
      )
    ) {
      throw new Error(
        `SKILL_UPDATE_INDEX_DEPENDENCY_MISMATCH:${expected.id}`
      );
    }
  }
}

function locateSkillRoot(stage: string): string {
  for (const candidate of [
    path.join(stage, "Wersja rozwojowa rozpakowana"),
    path.join(stage, "corpus"),
    stage
  ]) {
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) {
      continue;
    }
    const registry = new LexSkillRegistry(candidate);
    const issues = [
      ...registry.scan(),
      ...registry.validateDeclarations()
    ];
    if (registry.skills.size > 0 && issues.length === 0) {
      return candidate;
    }
  }
  throw new Error("SKILL_UPDATE_CORPUS_INVALID");
}

/** "6.85" vs "6.9": each dotted part as a number (85 > 9); a part that is not a number as text. */
export function compareSkillVersions(left: string, right: string): number {
  const a = left.trim().split(".");
  const b = right.trim().split(".");
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const x = a[index] ?? "0";
    const y = b[index] ?? "0";
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    const order = nx !== null && ny !== null ? Math.sign(nx - ny) : x.localeCompare(y, "en");
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * A skills release against the skills in use (bundled with the application, installed earlier or
 * from the model accounts): newer skills and skills that would go back to an older version. A
 * release is installed only with something newer and nothing older, so a release published before
 * the application's own skills never replaces them.
 */
export function skillReleaseComparison(
  index: Pick<SkillUpdateIndex, "skills">,
  active: ReadonlyMap<string, string>
): { newer: string[]; older: string[] } {
  const newer: string[] = [];
  const older: string[] = [];
  for (const skill of index.skills) {
    const current = active.get(skill.id);
    const order = current === undefined ? 1 : compareSkillVersions(skill.version, current);
    if (order > 0) newer.push(skill.id);
    else if (order < 0) older.push(skill.id);
  }
  return { newer, older };
}

export class MaintenanceService {
  // Skills releases of the skills repository and the versions of the skills in use (server.ts);
  // without them (tests, older callers) skill updates come from the application's releases.
  private skillReleases: { discovery: UpdateDiscovery; activeVersions: () => ReadonlyMap<string, string> } | null = null;

  useSkillReleases(discovery: UpdateDiscovery, activeVersions: () => ReadonlyMap<string, string>): void {
    this.skillReleases = { discovery, activeVersions };
  }

  // The verified index of a skills release and how it compares with the skills in use.
  private async skillReleaseIndex(status: UpdateDiscoveryResult): Promise<{ index: SkillUpdateIndex; indexSha256: string; signerKeyId: string; installable: boolean }> {
    if (!status.skillsIndex) throw new Error("SKILL_UPDATE_INDEX_MISSING");
    const indexBytes = await downloadVerified(status.skillsIndex, this.fetchImpl);
    const signatureBytes = status.skillsSignature ? await downloadVerified(status.skillsSignature, this.fetchImpl) : new Uint8Array();
    const verified = this.skillIndexVerifier(indexBytes, signatureBytes);
    const index = verified.index;
    const compatible =
      compareVersions(CURRENT_APPLICATION_VERSION, index.compatibility.minAppVersion) >= 0 &&
      !(index.compatibility.maxAppVersion && compareVersions(CURRENT_APPLICATION_VERSION, index.compatibility.maxAppVersion) > 0);
    const comparison = skillReleaseComparison(index, this.skillReleases!.activeVersions());
    return {
      index,
      indexSha256: verified.indexSha256,
      signerKeyId: verified.signerKeyId,
      installable: compatible && comparison.newer.length > 0 && comparison.older.length === 0
    };
  }

  private updateDownload: Promise<ApplicationUpdateDownload> | null = null;
  private updateProgress: DownloadProgress = { phase: "idle", received: 0 };
  applicationDownloadProgress(): DownloadProgress { return { ...this.updateProgress }; }
  downloadApplicationUpdate(): Promise<ApplicationUpdateDownload> {
    if (this.updateDownload) return this.updateDownload;
    this.updateProgress = { phase: "checking", received: 0 };
    this.updateDownload = this.stageApplicationUpdate().then(result => {
      this.updateProgress = { phase: "ready", received: result.bytes, total: result.bytes };
      return result;
    }).catch(error => {
      this.updateProgress = { ...this.updateProgress, phase: "failed" };
      throw error;
    }).finally(() => { this.updateDownload = null; });
    return this.updateDownload;
  }

  constructor(
    private readonly discovery: UpdateDiscovery,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly installerVerifier: ApplicationInstallerVerifier =
      new WindowsAuthenticodeInstallerVerifier(),
    private readonly skillTrustReady:
      () => boolean =
        skillUpdateTrustReady,
    private readonly skillIndexVerifier:
      (
        indexBytes: Uint8Array,
        signatureBytes: Uint8Array
      ) => VerifiedSkillIndex =
        (indexBytes, signatureBytes) =>
          verifySkillUpdateIndex(
            indexBytes,
            signatureBytes
          ),
    private readonly modelPackTrustPolicyReady:
      () => boolean =
        modelPackTrustReady,
    private readonly modelPackIndexVerifier:
      (
        indexBytes: Uint8Array,
        signatureBytes: Uint8Array
      ) => VerifiedModelPackIndex =
        (indexBytes, signatureBytes) =>
          verifyModelPackIndex(
            indexBytes,
            signatureBytes
          ),
    private readonly skillSignatureMode:
      () =>
        | "SIGNED_REQUIRED"
        | "UNSIGNED_ALLOWED" =
      skillUpdateSignatureMode,
    private readonly modelSignatureMode:
      () =>
        | "SIGNED_REQUIRED"
        | "UNSIGNED_ALLOWED" =
      modelPackSignatureMode,
    private readonly channelExtractor:
      (zip: Uint8Array, directory: string, destination: string) => unknown =
      extractSkillChannelDirectory
  ) {}

  installedChannel(): SkillChannelInstalled | null {
    const marker = readSkillHealthMarker(installedSkillOverlayRoot()) as
      | (Record<string, unknown> & SkillHealthMarker)
      | null;
    if (
      !marker ||
      !skillChannelFrom(marker.channel) ||
      typeof marker.commit !== "string" ||
      typeof marker.treeSha !== "string"
    ) {
      return null;
    }
    return {
      channel: skillChannelFrom(marker.channel)!,
      commit: marker.commit,
      directory: typeof marker.directory === "string" ? marker.directory : "",
      treeSha: marker.treeSha,
      installedAt: typeof marker.installedAt === "string" ? marker.installedAt : "",
      health: typeof marker.health === "string" ? marker.health : null
    };
  }

  async skillChannelStatus(channel: SkillChannel): Promise<SkillChannelStatus> {
    const checkedAt = new Date().toISOString();
    const installed = this.installedChannel();
    try {
      const latest = await resolveSkillChannel(channel, this.fetchImpl);
      return {
        channel,
        repository: latest.repository,
        status:
          installed?.channel === channel && installed.treeSha === latest.treeSha
            ? "UP_TO_DATE"
            : "AVAILABLE",
        checkedAt,
        installed,
        latest: {
          commit: latest.commit,
          committedAt: latest.committedAt,
          directory: latest.directory,
          treeSha: latest.treeSha,
          files: latest.files.length
        }
      };
    } catch (error) {
      return {
        channel,
        repository: SKILLS_REPOSITORY,
        status: "UNAVAILABLE",
        checkedAt,
        installed,
        unavailableReason: error instanceof Error ? error.message : String(error)
      };
    }
  }

  /**
   * Odświeżenie skilli z kanału: commit gałęzi, archiwum, weryfikacja każdego pliku sumą
   * git, walidacja strukturalna, instalacja jako nakładka (poprzednia zostaje do wycofania,
   * start z nieudaną walidacją wraca do poprzedniej albo do wbudowanej).
   */
  async refreshSkillsFromChannel(channel: SkillChannel): Promise<SkillChannelRefreshResult> {
    // Kanał to gałąź repozytorium bez podpisanego indeksu: zgodność sum git dowodzi
    // tylko spójności dwóch odpowiedzi GitHub, nie autorstwa. Polityka wymagająca
    // podpisu skilli blokuje więc odświeżenie z kanału. Bez LEX_RUNTIME_ROOT (runtime
    // uruchomiony z repozytorium) nie ma zainstalowanej polityki; uszkodzona polityka
    // instalacji blokuje.
    let signatureMode: "SIGNED_REQUIRED" | "UNSIGNED_ALLOWED" | null = null;
    try {
      signatureMode = this.skillSignatureMode();
    } catch (error) {
      if (!(error instanceof Error && error.message === "SKILL_UPDATE_RUNTIME_ROOT_MISSING")) {
        throw error;
      }
    }
    if (signatureMode === "SIGNED_REQUIRED") {
      throw new Error("SKILL_CHANNEL_SIGNED_POLICY_BLOCKED");
    }
    const snapshot = await resolveSkillChannel(channel, this.fetchImpl);
    const bytes = await downloadSkillChannelArchive(snapshot, this.fetchImpl);
    const skillsRoot = path.join(localAppDataRoot(), "skills");
    // Krótki katalog roboczy i rozpakowanie samego katalogu kanału (bez prefiksu
    // archiwum): ścieżki skilli mieszczą się wtedy w limicie Windows (MAX_PATH).
    const workRoot = path.join(
      skillsRoot,
      `c-${randomBytes(4).toString("hex")}`
    );
    const candidate = path.join(workRoot, "s");
    fs.mkdirSync(workRoot, { recursive: true });
    try {
      this.channelExtractor(bytes, snapshot.directory, candidate);
      verifyChannelFiles(candidate, snapshot);

      const validation = new LexSkillRegistry(candidate);
      const issues = [...validation.scan(), ...validation.validateDeclarations()];
      if (validation.skills.size === 0 || issues.length > 0) {
        throw new Error("SKILL_CHANNEL_VALIDATION_FAILED");
      }

      const installedAt = new Date().toISOString();
      fs.writeFileSync(
        markerPath(candidate),
        JSON.stringify(
          {
            // Wersja aplikacji, dla której zainstalowano; źródło opisują pola kanału.
            version: CURRENT_APPLICATION_VERSION,
            installedAt,
            channel,
            repository: snapshot.repository,
            commit: snapshot.commit,
            directory: snapshot.directory,
            treeSha: snapshot.treeSha
          },
          null,
          2
        ),
        "utf8"
      );

      const current = installedSkillOverlayRoot();
      const backup = installedSkillOverlayPreviousRoot();
      fs.rmSync(backup, { recursive: true, force: true });
      if (fs.existsSync(current)) {
        fs.renameSync(current, backup);
      }
      try {
        fs.renameSync(candidate, current);
        writeSkillHealthMarker(current, { health: "PENDING_RESTART_VALIDATION" });
      } catch (error) {
        fs.rmSync(current, { recursive: true, force: true });
        if (fs.existsSync(backup)) {
          fs.renameSync(backup, current);
        }
        throw error;
      }

      return {
        channel,
        commit: snapshot.commit,
        directory: snapshot.directory,
        files: snapshot.files.length,
        installedAt,
        restartRequired: true,
        skillRoot: current
      };
    } finally {
      fs.rmSync(workRoot, { recursive: true, force: true });
    }
  }

  async applicationStatus(): Promise<UpdateDiscoveryResult> {
    return await this.discovery.check();
  }

  private async stageApplicationUpdate(): Promise<ApplicationUpdateDownload> {
    const status = await this.discovery.check();
    if (status.status !== "AVAILABLE") {
      throw new Error("APPLICATION_UPDATE_NOT_AVAILABLE");
    }
    if (!status.installer) {
      throw new Error("APPLICATION_UPDATE_INSTALLER_NOT_VERIFIED");
    }
    // The desktop verifies the staged package again immediately before installing it.
    const macos = process.platform === "darwin";
    // Linux: the package manager installs the .deb (administrator's password), from the release page.
    if (process.platform === "linux" && /\.deb$/i.test(status.installer.name)) {
      throw new Error("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED");
    }
    if (macos ? !/\.pkg$/i.test(status.installer.name) : this.installerVerifier.ready?.() === false) {
      throw new Error("APPLICATION_UPDATE_MANUAL_INSTALL_REQUIRED");
    }
    const version = requireLatestVersion(status);

    const root = applicationUpdateStagingRoot();
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    const nonce = status.installer.sha256.slice(0, 16).toLowerCase();
    const token = `update_${version.replaceAll(".", "-")}_${nonce}.${macos ? "pkg" : "exe"}`;
    const receiptToken = token.replace(/\.(?:exe|pkg)$/i, ".json");
    const target = path.join(root, token);
    const receiptPath = path.join(root, receiptToken);
    const receiptTemporary = `${receiptPath}.${randomBytes(8).toString("hex")}.tmp`;

    try {
      const downloadedBytes = await downloadInstaller(status.installer, target, value => { this.updateProgress = value; }, this.fetchImpl);
      const publisher: VerifiedApplicationPublisher = macos
        ? { verification: "UNSIGNED_ALLOWED", subject: null, thumbprint: null, productVersion: version, warning: "TEMPORARY_UNSIGNED_UPDATE_ALLOWED" }
        : this.installerVerifier.verify(
            target,
            version
          );
      const stagedAt = new Date().toISOString();
      const receipt: ApplicationUpdateReceipt = {
        schemaVersion: 1,
        kind: "LEX_MACHINA_APPLICATION_UPDATE",
        version,
        installerToken: token,
        originalFilename: status.installer.name,
        sha256: status.installer.sha256.toLowerCase(),
        bytes: downloadedBytes,
        stagedAt,
        publisher
      };
      fs.writeFileSync(
        receiptTemporary,
        `${JSON.stringify(receipt, null, 2)}\n`,
        { encoding: "utf8", flag: "wx", mode: 0o600 }
      );
      fs.renameSync(receiptTemporary, receiptPath);
      return {
        version,
        token,
        receiptToken,
        filename: status.installer.name,
        sha256: status.installer.sha256.toLowerCase(),
        bytes: downloadedBytes,
        stagedAt,
        publisher
      };
    } catch (error) {
      // Only this attempt's temporary receipt is private. Another running copy may
      // already have verified the same content and handed its receipt to the installer.
      fs.rmSync(receiptTemporary, { force: true });
      throw error;
    }
  }

  async skillStatus(): Promise<SkillUpdateStatus> {
    const status = await (this.skillReleases?.discovery ?? this.discovery).check();
    const currentVersion =
      installedSkillOverlayVersion() ??
      CURRENT_APPLICATION_VERSION;
    const latestVersion = status.latestVersion;
    let available =
      Boolean(status.skillsBundle && latestVersion) &&
      (this.skillReleases ? currentVersion !== latestVersion : compareVersions(currentVersion, latestVersion!) < 0);
    if (available && this.skillReleases && status.skillsIndex) {
      try {
        available = (await this.skillReleaseIndex(status)).installable;
      } catch (error) {
        return {
          currentVersion,
          status: "UNAVAILABLE",
          ...(latestVersion ? { latestVersion } : {}),
          unavailableReason: error instanceof Error ? error.message : String(error),
          ...(status.repository ? { repository: status.repository } : {}),
          checkedAt: status.checkedAt,
          bundleReady: false,
          verificationReady: this.skillTrustReady(),
          signatureMode: this.skillSignatureMode()
        };
      }
    }
    const signatureMode =
      this.skillSignatureMode();
    const indexAssetsReady = Boolean(
      status.skillsBundle &&
      status.skillsIndex &&
      (
        signatureMode ===
          "UNSIGNED_ALLOWED" ||
        status.skillsSignature
      )
    );
    const verificationReady =
      this.skillTrustReady();
    let blockedReason:
      SkillUpdateStatus["blockedReason"] |
      null = null;
    if (
      available &&
      !indexAssetsReady
    ) {
      blockedReason =
        status.skillsIndex
          ? "SIGNED_INDEX_MISSING"
          : "INDEX_MISSING";
    } else if (
      available &&
      !verificationReady
    ) {
      blockedReason =
        "SIGNER_POLICY_MISSING";
    }

    return {
      currentVersion,
      status:
        status.status === "UNAVAILABLE" || status.status === "NO_RELEASE"
          ? "UNAVAILABLE"
          : available
            ? "AVAILABLE"
            : "UP_TO_DATE",
      ...(latestVersion ? { latestVersion } : {}),
      ...(status.status === "NO_RELEASE"
        ? { unavailableReason: "NO_RELEASE" }
        : status.unavailableReason
          ? { unavailableReason: status.unavailableReason }
          : {}),
      ...(status.repository ? { repository: status.repository } : {}),
      checkedAt: status.checkedAt,
      bundleReady:
        indexAssetsReady &&
        verificationReady,
      verificationReady,
      signatureMode,
      ...(blockedReason
        ? { blockedReason }
        : {})
    };
  }

  async verifiedModelPackTarget(
    modelId: string
  ): Promise<VerifiedModelPackTarget> {
    const status =
      await this.discovery.check();
    const signatureMode =
      this.modelSignatureMode();
    if (!status.modelPackIndex) {
      throw new Error(
        "MODEL_PACK_INDEX_MISSING"
      );
    }
    if (
      signatureMode ===
        "SIGNED_REQUIRED" &&
      !status.modelPackSignature
    ) {
      throw new Error(
        "MODEL_PACK_SIGNED_INDEX_MISSING"
      );
    }
    if (
      !this.modelPackTrustPolicyReady()
    ) {
      throw new Error(
        "MODEL_PACK_SIGNER_POLICY_MISSING"
      );
    }

    const indexBytes =
      await downloadVerified(
        status.modelPackIndex,
        this.fetchImpl
      );
    const signatureBytes =
      status.modelPackSignature
        ? await downloadVerified(
            status.modelPackSignature,
            this.fetchImpl
          )
        : new Uint8Array();
    const verified =
      this.modelPackIndexVerifier(
        indexBytes,
        signatureBytes
      );
    const index =
      verified.index;

    if (
      compareVersions(
        CURRENT_APPLICATION_VERSION,
        index.compatibility
          .minAppVersion
      ) < 0 ||
      (
        index.compatibility
          .maxAppVersion &&
        compareVersions(
          CURRENT_APPLICATION_VERSION,
          index.compatibility
            .maxAppVersion
        ) > 0
      )
    ) {
      throw new Error(
        "MODEL_PACK_APP_INCOMPATIBLE"
      );
    }

    const model =
      index.models.find(
        (item) =>
          item.id === modelId
      );
    if (!model) {
      throw new Error(
        "MODEL_PACK_MODEL_NOT_IN_INDEX"
      );
    }

    const family =
      model.family ??
      modelUpdateFamilyForId(
        model.id
      );

    return {
      packVersion:
        index.version,
      signerKeyId:
        verified.signerKeyId,
      indexSha256:
        verified.indexSha256,
      model: {
        ...model,
        ...(family
          ? { family }
          : {})
      }
    };
  }

  async modelPackStatus(
    installed:
      | {
          modelId: string;
          sha256: string;
          packVersion?: string;
        }
      | null
  ): Promise<ModelPackUpdateStatus> {
    const discovery =
      await this.discovery.check();
    const signatureMode =
      this.modelSignatureMode();
    const verificationReady =
      this.modelPackTrustPolicyReady();
    const indexReady =
      Boolean(
        discovery.modelPackIndex &&
        (
          signatureMode ===
            "UNSIGNED_ALLOWED" ||
          discovery.modelPackSignature
        )
      );
    const installedFamily =
      installed
        ? modelUpdateFamilyForId(
            installed.modelId
          ) ??
          undefined
        : undefined;

    if (!installed) {
      return {
        status:
          "NOT_CONFIGURED",
        checkedAt:
          discovery.checkedAt,
        verificationReady,
        signatureMode
      };
    }

    if (
      discovery.status ===
        "UNAVAILABLE" ||
      (
        discovery.status ===
          "NO_RELEASE" &&
        (
          !indexReady
        )
      )
    ) {
      return {
        status:
          "UNAVAILABLE",
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256,
        verificationReady,
        signatureMode
      };
    }

    if (!discovery.modelPackIndex) {
      return {
        status: "UP_TO_DATE",
        packPublished: false,
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256,
        verificationReady,
        signatureMode
      };
    }

    if (!indexReady) {
      return {
        status: "BLOCKED",
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256,
        verificationReady,
        signatureMode,
        blockedReason:
          (
            discovery.modelPackIndex
              ? "SIGNED_INDEX_MISSING"
              : "INDEX_INVALID"
          )
      };
    }

    if (!verificationReady) {
      return {
        status: "BLOCKED",
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256,
        verificationReady,
        signatureMode,
        blockedReason:
          "SIGNER_POLICY_MISSING"
      };
    }

    try {
      const target =
        await this
          .verifiedModelPackTarget(
            installed.modelId
          );
      if (
        installed.packVersion
      ) {
        const packComparison =
          compareVersions(
            target.packVersion,
            installed.packVersion
          );
        if (
          packComparison < 0
        ) {
          return {
            status: "BLOCKED",
            checkedAt:
              discovery.checkedAt,
            modelId:
              installed.modelId,
            currentSha256:
              installed.sha256
                .toLowerCase(),
            latestPackVersion:
              target.packVersion,
            targetSha256:
              target.model.sha256,
            verificationReady:
              true,
            signatureMode,
            signerKeyId:
              target.signerKeyId,
            blockedReason:
              "PACK_VERSION_ROLLBACK"
          };
        }
        if (
          packComparison === 0 &&
          target.model.sha256 !==
            installed.sha256
              .toLowerCase()
        ) {
          return {
            status: "BLOCKED",
            checkedAt:
              discovery.checkedAt,
            modelId:
              installed.modelId,
            currentSha256:
              installed.sha256
                .toLowerCase(),
            latestPackVersion:
              target.packVersion,
            targetSha256:
              target.model.sha256,
            verificationReady:
              true,
            signatureMode,
            signerKeyId:
              target.signerKeyId,
            blockedReason:
              "PACK_VERSION_HASH_CONFLICT"
          };
        }
      }

      const available =
        target.model.sha256 !==
          installed.sha256
            .toLowerCase();
      return {
        status:
          available
            ? "AVAILABLE"
            : "UP_TO_DATE",
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256
            .toLowerCase(),
        latestPackVersion:
          target.packVersion,
        targetModelId:
          target.model.id,
        targetDisplayName:
          target.model.displayName,
        ...(target.model.bytes
          ? {
              targetBytes:
                target.model.bytes
            }
          : {}),
        targetSha256:
          target.model.sha256,
        verificationReady:
          true,
        signatureMode,
        signerKeyId:
          target.signerKeyId
      };
    } catch (error) {
      const code =
        error instanceof Error
          ? error.message
          : String(error);
      const blockedReason:
        ModelPackUpdateStatus["blockedReason"] =
        code ===
          "MODEL_PACK_APP_INCOMPATIBLE"
          ? "APP_INCOMPATIBLE"
          : code ===
              "MODEL_PACK_MODEL_NOT_IN_INDEX"
            ? "MODEL_NOT_IN_INDEX"
            : "INDEX_INVALID";
      return {
        status: "BLOCKED",
        checkedAt:
          discovery.checkedAt,
        modelId:
          installed.modelId,
        ...(installedFamily
          ? {
              modelFamily:
                installedFamily
            }
          : {}),
        currentSha256:
          installed.sha256,
        verificationReady:
          true,
        signatureMode,
        blockedReason
      };
    }
  }

  async applySkillUpdate(): Promise<SkillUpdateApplyResult> {
    const status = await (this.skillReleases?.discovery ?? this.discovery).check();
    const version = requireLatestVersion(status);
    const previousVersion =
      installedSkillOverlayVersion() ??
      CURRENT_APPLICATION_VERSION;
    // Skills releases: decided by the versions of the skills (skillReleaseComparison), checked
    // once the index is verified; application releases: by the release version.
    if (this.skillReleases ? previousVersion === version : compareVersions(previousVersion, version) >= 0) {
      throw new Error("SKILL_UPDATE_NOT_AVAILABLE");
    }
    if (!status.skillsBundle) {
      throw new Error("SKILL_UPDATE_BUNDLE_NOT_VERIFIED");
    }
    const signatureMode =
      this.skillSignatureMode();
    if (!status.skillsIndex) {
      throw new Error(
        "SKILL_UPDATE_INDEX_MISSING"
      );
    }
    if (
      signatureMode ===
        "SIGNED_REQUIRED" &&
      !status.skillsSignature
    ) {
      throw new Error(
        "SKILL_UPDATE_SIGNED_INDEX_MISSING"
      );
    }
    if (!this.skillTrustReady()) {
      throw new Error(
        "SKILL_UPDATE_SIGNER_POLICY_MISSING"
      );
    }

    const indexBytes =
      await downloadVerified(
        status.skillsIndex,
        this.fetchImpl
      );
    const signatureBytes =
      status.skillsSignature
        ? await downloadVerified(
            status.skillsSignature,
            this.fetchImpl
          )
        : new Uint8Array();
    const verifiedIndex =
      this.skillIndexVerifier(
        indexBytes,
        signatureBytes
      );
    const index =
      verifiedIndex.index;
    if (
      this.skillReleases &&
      !skillReleaseComparison(index, this.skillReleases.activeVersions()).newer.length
    ) {
      throw new Error("SKILL_UPDATE_NOT_AVAILABLE");
    }
    if (
      this.skillReleases &&
      skillReleaseComparison(index, this.skillReleases.activeVersions()).older.length
    ) {
      throw new Error("SKILL_UPDATE_WOULD_DOWNGRADE");
    }

    if (index.version !== version) {
      throw new Error(
        "SKILL_UPDATE_INDEX_RELEASE_VERSION_MISMATCH"
      );
    }
    if (
      compareVersions(
        CURRENT_APPLICATION_VERSION,
        index.compatibility.minAppVersion
      ) < 0 ||
      (
        index.compatibility.maxAppVersion &&
        compareVersions(
          CURRENT_APPLICATION_VERSION,
          index.compatibility.maxAppVersion
        ) > 0
      )
    ) {
      throw new Error(
        "SKILL_UPDATE_APP_INCOMPATIBLE"
      );
    }
    if (
      index.bundle.filename !==
        status.skillsBundle.name ||
      index.bundle.sha256 !==
        status.skillsBundle.sha256
          .toLowerCase() ||
      (
        status.skillsBundle.bytes !==
          undefined &&
        index.bundle.bytes !==
          status.skillsBundle.bytes
      )
    ) {
      throw new Error(
        "SKILL_UPDATE_INDEX_BUNDLE_MISMATCH"
      );
    }

    const bytes = await downloadVerified(
      status.skillsBundle,
      this.fetchImpl
    );
    if (
      sha256(bytes) !==
        index.bundle.sha256 ||
      bytes.byteLength !==
        index.bundle.bytes
    ) {
      throw new Error(
        "SKILL_UPDATE_SIGNED_BUNDLE_MISMATCH"
      );
    }
    const skillsRoot = path.join(localAppDataRoot(), "skills");
    const workRoot = path.join(
      skillsRoot,
      `update-${Date.now()}-${randomBytes(4).toString("hex")}`
    );
    const zipPath = path.join(workRoot, "skills.zip");
    const extracted = path.join(workRoot, "extracted");
    const candidate = path.join(workRoot, "candidate");
    fs.mkdirSync(workRoot, { recursive: true });
    fs.writeFileSync(zipPath, bytes);
    extractZip(zipPath, extracted);
    const sourceRoot = locateSkillRoot(extracted);
    fs.cpSync(sourceRoot, candidate, { recursive: true, force: true });

    const validation = new LexSkillRegistry(candidate);
    const issues = [
      ...validation.scan(),
      ...validation.validateDeclarations()
    ];
    if (validation.skills.size === 0 || issues.length > 0) {
      fs.rmSync(workRoot, { recursive: true, force: true });
      throw new Error("SKILL_UPDATE_VALIDATION_FAILED");
    }
    try {
      validateSkillCandidateAgainstIndex(
        validation,
        index
      );
    } catch (error) {
      fs.rmSync(
        workRoot,
        {
          recursive: true,
          force: true
        }
      );
      throw error;
    }

    const installedAt = new Date().toISOString();
    fs.writeFileSync(
      markerPath(candidate),
      JSON.stringify(
        {
          version,
          installedAt,
          indexSha256:
            verifiedIndex.indexSha256,
          signerKeyId:
            verifiedIndex.signerKeyId
        },
        null,
        2
      ),
      "utf8"
    );

    const current = installedSkillOverlayRoot();
    const backup = installedSkillOverlayPreviousRoot();
    fs.rmSync(backup, { recursive: true, force: true });
    if (fs.existsSync(current)) {
      fs.renameSync(current, backup);
    }
    try {
      fs.renameSync(candidate, current);
      writeSkillHealthMarker(
        current,
        {
          health:
            "PENDING_RESTART_VALIDATION"
        }
      );
    } catch (error) {
      fs.rmSync(current, { recursive: true, force: true });
      if (fs.existsSync(backup)) {
        fs.renameSync(backup, current);
      }
      throw error;
    } finally {
      fs.rmSync(workRoot, { recursive: true, force: true });
    }

    return {
      previousVersion,
      installedVersion: version,
      installedAt,
      restartRequired: true,
      skillRoot: current
    };
  }
}
