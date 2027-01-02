import {
  AUTHOR_REQUEST_TTL_MS,
  makeAuthorEnvelope,
  makeAuthorRequest,
  openAuthorAnswer,
  readAuthorEnvelope,
  shippedAuthorKey,
  writeAuthorEnvelope,
  type AuthorEnvelope,
  type AuthorKey
} from "./author-recovery.js";
import { isBlockedAccountEmail } from "./access-policy.js";
import {
  randomBytes
} from "node:crypto";
import type {
  AuthClock,
  AuthenticatedContext,
  AuthKdfPolicy,
  AuthStatus,
  AuthSuccess,
  AuthSessionView,
  AuthRecoverySuccess,
  GoogleRecoveryLinkView,
  PublicLocalUser,
  RecoveryCodeResult,
  LocalUserStatus,
  AccountKind,
  StoredLocalUser
} from "./types.js";
import {
  DEFAULT_AUTH_KDF
} from "./types.js";
import {
  decryptGoogleRecoveryUserMasterKey,
  decryptRecoveryUserMasterKey,
  deriveGoogleRecoveryKey,
  encryptGoogleRecoveryUserMasterKey,
  decryptUserMasterKey,
  deriveRecoveryKey,
  encryptRecoveryUserMasterKey,
  encryptUserMasterKey,
  generateRecoveryCode,
  isValidLoginName,
  normalizeLoginName,
  PasswordKdfExecutor,
  randomKdfSalt,
  randomRecoverySalt,
  randomUserMasterKey,
  validateDisplayName,
  validateNewPassword
} from "./crypto.js";
import {
  generateUserSharingKeys
} from "../case-crypto.js";
import {
  AuthSessionManager,
  type SessionRevocationEvent
} from "./session-manager.js";
import {
  LocalAuthStore,
  type AuthRateLimitRecord
} from "./store.js";

export type AuthErrorCode =
  | "INVALID_BOOTSTRAP_REQUEST"
  | "BOOTSTRAP_ALREADY_COMPLETED"
  | "INVALID_CREDENTIALS"
  | "AUTH_BACKOFF_ACTIVE"
  | "AUTH_BUSY"
  | "AUTHENTICATION_REQUIRED"
  | "AUTHORIZATION_DENIED"
  | "INVALID_USER_REQUEST"
  | "ACCOUNT_LOGIN_EXISTS"
  | "ACCOUNT_DOMAIN_BLOCKED"
  | "USER_NOT_FOUND"
  | "USER_STATUS_CONFLICT"
  | "SELF_ADMIN_MUTATION_DENIED"
  | "LAST_ADMIN_REQUIRED"
  | "USER_DELETE_REQUIRES_DISABLE"
  | "USER_DELETE_REQUIRES_CASE_CLEANUP"
  | "SESSION_IDLE_EXPIRED"
  | "SESSION_OVERALL_EXPIRED"
  | "SESSION_REVOKED"
  | "INVALID_PASSWORD_CHANGE"
  | "INVALID_RECOVERY_REQUEST"
  | "AUTHOR_RECOVERY_REQUEST_EXPIRED"
  | "AUTHOR_RECOVERY_UNAVAILABLE"
  | "INVALID_RECOVERY_CREDENTIALS"
  | "GOOGLE_RECOVERY_NOT_LINKED";

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    readonly httpStatus: number,
    readonly retryAfter?: string
  ) {
    super(code);
    this.name = "AuthError";
  }
}

function assertAccountDomainAllowed(address: string | null | undefined): void {
  if (isBlockedAccountEmail(address)) throw new AuthError("ACCOUNT_DOMAIN_BLOCKED", 403);
}

export interface AuthService {
  status(): AuthStatus;
  bootstrap(input: {
    loginName: string;
    displayName: string;
    password: string;
    passwordSetupPending?: boolean;
  }): Promise<AuthSuccess>;
  login(input: {
    loginName: string;
    password: string;
  }): Promise<AuthSuccess>;
  authenticateAuthorization(
    authorization: string | undefined
  ): AuthenticatedContext;
  touchSession(
    sessionId: string
  ): void;
  logoutAuthorization(
    authorization: string | undefined
  ): void;
  lockSession(
    sessionId: string
  ): void;
  createUser(
    actor: AuthenticatedContext,
    input: {
      loginName: string;
      displayName: string;
      password: string;
      accountKind?: AccountKind;
    }
  ): Promise<PublicLocalUser>;
  setAccountKind(
    actor: AuthenticatedContext,
    userId: string,
    accountKind: AccountKind
  ): PublicLocalUser;
  setAppRole(
    actor: AuthenticatedContext,
    userId: string,
    appRole: "ADMIN" | "USER"
  ): PublicLocalUser;
  setProfile(
    actor: AuthenticatedContext,
    userId: string,
    profile: { displayName?: unknown; email?: unknown }
  ): PublicLocalUser;
  setOwnDisplayName(actor: AuthenticatedContext, displayName: unknown): PublicLocalUser;
  listUsers(
    actor: AuthenticatedContext
  ): PublicLocalUser[];
  setUserStatus(
    actor: AuthenticatedContext,
    userId: string,
    status: LocalUserStatus
  ): PublicLocalUser;
  deleteUser(
    actor: AuthenticatedContext,
    userId: string
  ): {
    userId: string;
    deletedAt: string;
  };
  createRecoveryCode(
    actor: AuthenticatedContext,
    input: {
      password: string;
    }
  ): Promise<RecoveryCodeResult>;
  changePassword(
    actor: AuthenticatedContext,
    input: {
      currentPassword: string;
      newPassword: string;
    }
  ): Promise<
    AuthSuccess | AuthRecoverySuccess
  >;
  recoverAccount(input: {
    loginName: string;
    recoveryCode: string;
    newPassword: string;
  }): Promise<AuthRecoverySuccess>;
  authorRecoveryStatus(userId: string): { available: boolean; enabled: boolean };
  setAuthorRecovery(actor: AuthenticatedContext, enabled: boolean): Promise<{ available: boolean; enabled: boolean }>;
  requestAuthorRecovery(loginName: string): { request: string; check: string; expiresAt: string };
  recoverWithAuthor(input: { loginName: string; answer: string; newPassword: string }): Promise<AuthRecoverySuccess>;
  reauthenticate(
    actor: AuthenticatedContext,
    password: string,
    purpose: string
  ): Promise<AuthSessionView>;
  onSessionRevoked(
    listener: (
      event: SessionRevocationEvent
    ) => void
  ): () => void;
  withSessionUserMasterKey<T>(
    sessionId: string,
    callback: (
      userMasterKey: Buffer
    ) => T | Promise<T>
  ): Promise<T>;
}

type DummyUser = Pick<
  StoredLocalUser,
  | "userId"
  | "normalizedLoginName"
  | "kdf"
  | "kdfSalt"
  | "umkWrapNonce"
  | "umkWrapCiphertext"
  | "umkWrapTag"
  | "umkKeyVersion"
>;

const SYSTEM_CLOCK: AuthClock = {
  now: () => Date.now()
};

const QUIET_RESET_MS =
  24 * 60 * 60 * 1000;

function delayForFailures(
  failures: number
): number {
  if (failures < 5) return 0;
  if (failures === 5) return 30_000;
  if (failures === 6) return 60_000;
  if (failures === 7) return 2 * 60_000;
  if (failures === 8) return 5 * 60_000;
  if (failures === 9) return 15 * 60_000;
  return 30 * 60_000;
}

function publicUser(
  user: StoredLocalUser
): PublicLocalUser {
  return {
    userId: user.userId,
    loginName: user.loginName,
    displayName: user.displayName,
    appRole: user.appRole,
    accountKind: user.accountKind ?? "PROFESSIONAL",
    ...(user.email ? { email: user.email } : {}),
    status: user.status,
    passwordSetupPending:
      user.passwordSetupPending === true,
    ...(user.passwordChangeRequired ? { passwordChangeRequired: true } : {}),
    createdAt: user.createdAt,
    ...(user.lastLoginAt
      ? {
          lastLoginAt:
            user.lastLoginAt
        }
      : {})
  };
}

function parseBearer(
  authorization: string | undefined
): string | null {
  if (!authorization) return null;
  const match =
    /^Bearer\s+([A-Za-z0-9_-]{20,})$/i
      .exec(authorization.trim());
  return match?.[1] ?? null;
}

function strongerPolicyNeeded(
  current: AuthKdfPolicy,
  target: AuthKdfPolicy
): boolean {
  return (
    current.version <
      target.version ||
    current.memoryKiB <
      target.memoryKiB ||
    current.iterations <
      target.iterations ||
    current.parallelism <
      target.parallelism ||
    current.keyLength <
      target.keyLength
  );
}

export class LocalAuthService
implements AuthService {
  private readonly store:
    LocalAuthStore;
  private readonly sessions:
    AuthSessionManager;
  private readonly kdf:
    AuthKdfPolicy;
  private readonly clock:
    AuthClock;
  private readonly kdfExecutor:
    PasswordKdfExecutor;
  private readonly dummy:
    DummyUser;
  private readonly revocationSubscribers =
    new Set<
      (
        event:
          SessionRevocationEvent
      ) => void
    >();

  private readonly authorKey: AuthorKey | null;

  constructor(
    store: LocalAuthStore,
    options?: {
      kdf?: Partial<
        Omit<
          AuthKdfPolicy,
          "algorithm"
        >
      >;
      clock?: AuthClock;
      sessionManager?:
        AuthSessionManager;
      kdfExecutor?:
        PasswordKdfExecutor;
      authorKey?: AuthorKey | null;
    }
  ) {
    this.store = store;
    this.authorKey = options?.authorKey === undefined ? shippedAuthorKey() : options.authorKey;
    this.clock =
      options?.clock ?? SYSTEM_CLOCK;
    this.kdf = {
      ...DEFAULT_AUTH_KDF,
      ...options?.kdf,
      algorithm: "ARGON2ID"
    };
    this.sessions =
      options?.sessionManager ??
      new AuthSessionManager({
        clock: this.clock
      });
    this.kdfExecutor =
      options?.kdfExecutor ??
      new PasswordKdfExecutor();
    this.sessions
      .setRevocationListener(
        (event) =>
          this.recordSessionRevocation(
            event
          )
      );

    const dummyKey =
      randomBytes(32);
    const dummyUmk =
      randomBytes(32);
    const userId =
      "user_" +
      randomBytes(16).toString("hex");
    const normalizedLoginName =
      "synthetic-user";
    const keyVersion = 1;
    const envelope =
      encryptUserMasterKey(
        dummyKey,
        dummyUmk,
        {
          userId,
          normalizedLoginName,
          keyVersion
        }
      );
    dummyKey.fill(0);
    dummyUmk.fill(0);
    this.dummy = {
      userId,
      normalizedLoginName,
      kdf: this.kdf,
      kdfSalt: randomKdfSalt(),
      umkWrapNonce:
        envelope.nonce,
      umkWrapCiphertext:
        envelope.ciphertext,
      umkWrapTag:
        envelope.tag,
      umkKeyVersion:
        keyVersion
    };
  }

  close(): void {
    this.sessions.clear();
    this.store.close();
    this.dummy.kdfSalt.fill(0);
    this.dummy.umkWrapNonce.fill(0);
    this.dummy.umkWrapCiphertext.fill(0);
    this.dummy.umkWrapTag.fill(0);
  }

  status(): AuthStatus {
    const initialized =
      this.store.countUsers() > 0;
    const temporaryAdminCredentialsActive =
      initialized &&
      this.store
        .listUsers()
        .some(
          (user) =>
            user.normalizedLoginName ===
              "admin" &&
            user.passwordSetupPending ===
              true
        );
    return {
      initialized,
      requiresBootstrap:
        !initialized,
      temporaryAdminCredentialsActive,
      ...(this.authorKey ? { authorRecovery: true } : {})
    };
  }

  async bootstrap(input: {
    loginName: string;
    displayName: string;
    password: string;
    passwordSetupPending?: boolean;
  }): Promise<AuthSuccess> {
    if (this.store.countUsers() > 0) {
      throw new AuthError(
        "BOOTSTRAP_ALREADY_COMPLETED",
        409
      );
    }

    const normalizedLoginName =
      normalizeLoginName(
        input.loginName
      );
    assertAccountDomainAllowed(normalizedLoginName);
    if (
      !isValidLoginName(
        normalizedLoginName
      )
    ) {
      throw new AuthError(
        "INVALID_BOOTSTRAP_REQUEST",
        400
      );
    }

    let password: string;
    let displayName: string;
    try {
      const temporaryDefaultAdmin =
        input.passwordSetupPending === true &&
        normalizedLoginName === "admin" &&
        input.password === "admin";
      password =
        temporaryDefaultAdmin
          ? input.password.normalize("NFKC")
          : validateNewPassword(
              input.password
            );
      displayName =
        validateDisplayName(
          input.displayName
        );
    } catch {
      throw new AuthError(
        "INVALID_BOOTSTRAP_REQUEST",
        400
      );
    }

    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    const userId =
      "user_" +
      randomBytes(16)
        .toString("hex");
    const salt =
      randomKdfSalt();
    const userMasterKey =
      randomUserMasterKey();
    const keyEncryptionKey =
      await this.deriveKey(
        password,
        salt,
        this.kdf
      );

    try {
      const envelope =
        encryptUserMasterKey(
          keyEncryptionKey,
          userMasterKey,
          {
            userId,
            normalizedLoginName,
            keyVersion: 1
          }
        );

      const stored:
        StoredLocalUser = {
          userId,
          loginName:
            input.loginName
              .normalize("NFKC")
              .trim(),
          normalizedLoginName,
          displayName,
          appRole: "ADMIN",
          status: "ACTIVE",
          passwordSetupPending:
            input.passwordSetupPending ===
            true,
          createdAt: now,
          updatedAt: now,
          authEpoch: 1,
          kdf: { ...this.kdf },
          kdfSalt: salt,
          umkWrapNonce:
            envelope.nonce,
          umkWrapCiphertext:
            envelope.ciphertext,
          umkWrapTag:
            envelope.tag,
          umkKeyVersion: 1
        };

      if (
        !this.store
          .createFirstUser(stored)
      ) {
        throw new AuthError(
          "BOOTSTRAP_ALREADY_COMPLETED",
          409
        );
      }

      this.ensureUserSharingKeys(
        userId,
        userMasterKey,
        now
      );

      this.store.recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16)
            .toString("hex"),
        userId,
        eventType:
          "account_created",
        occurredAt: now,
        result: "PASS",
        metadata: {
          appRole: "ADMIN"
        }
      });

      return this.createSuccess(
        stored,
        userMasterKey
      );
    } finally {
      keyEncryptionKey.fill(0);
      userMasterKey.fill(0);
    }
  }

  async login(input: {
    loginName: string;
    password: string;
  }): Promise<AuthSuccess> {
    const candidate =
      normalizeLoginName(
        input.loginName
          .slice(0, 256)
      );
    assertAccountDomainAllowed(candidate);
    const validLogin =
      isValidLoginName(candidate);
    const loginTag =
      this.store.loginTag(
        candidate
      );
    const nowMs =
      this.clock.now();
    const nowIso =
      new Date(
        nowMs
      ).toISOString();

    const rate =
      this.normalizedRateRecord(
        this.store.getRateLimit(
          loginTag
        ),
        nowMs
      );
    if (
      rate?.retryAfter &&
      Date.parse(
        rate.retryAfter
      ) > nowMs
    ) {
      throw new AuthError(
        "AUTH_BACKOFF_ACTIVE",
        429,
        rate.retryAfter
      );
    }

    const realUser =
      validLogin
        ? this.store
            .getUserByNormalizedLogin(
              candidate
            )
        : null;
    const verifier =
      realUser ?? this.dummy;
    const normalizedPassword =
      input.password.normalize("NFKC");
    const passwordLength =
      Array.from(
        normalizedPassword
      ).length;
    const passwordForKdf =
      passwordLength <= 128
        ? input.password
        : "invalid-overlong-password";
    const passwordLengthAccepted =
      passwordLength <= 128;

    let keyEncryptionKey:
      Buffer | undefined;
    let userMasterKey:
      Buffer | undefined;
    let verified = false;
    try {
      keyEncryptionKey =
        await this.deriveKey(
          passwordForKdf,
          verifier.kdfSalt,
          verifier.kdf
        );
      try {
        userMasterKey =
          decryptUserMasterKey(
            keyEncryptionKey,
            verifier as StoredLocalUser
          );
        verified =
          passwordLengthAccepted &&
          realUser !== null &&
          realUser.status ===
            "ACTIVE";
      } catch {
        verified = false;
      }

      if (
        !verified ||
        !realUser ||
        !userMasterKey
      ) {
        const retryAfter =
          this.recordFailure(
            loginTag,
            rate,
            nowMs
          );
        this.store
          .recordSecurityEvent({
            eventId:
              "event_" +
              randomBytes(16)
                .toString("hex"),
            eventType:
              "login_failure",
            occurredAt: nowIso,
            result: "BLOCKED",
            metadata: {
              reason:
                "INVALID_CREDENTIALS"
            }
          });
        if (retryAfter) {
          this.store
            .recordSecurityEvent({
              eventId:
                "event_" +
                randomBytes(16)
                  .toString("hex"),
              eventType:
                "login_backoff_started",
              occurredAt:
                nowIso,
              result: "BLOCKED",
              metadata: {
                retryAfter
              }
            });
          throw new AuthError(
            "AUTH_BACKOFF_ACTIVE",
            429,
            retryAfter
          );
        }
        throw new AuthError(
          "INVALID_CREDENTIALS",
          401
        );
      }

      // The contact address is told apart only after the password was right.
      assertAccountDomainAllowed(realUser.email);

      this.store.clearRateLimit(
        loginTag
      );
      this.store.updateLastLogin(
        realUser.userId,
        nowIso
      );

      if (
        strongerPolicyNeeded(
          realUser.kdf,
          this.kdf
        )
      ) {
        await this.upgradeEnvelope(
          realUser,
          input.password,
          userMasterKey,
          nowIso
        );
      }

      this.ensureUserSharingKeys(
        realUser.userId,
        userMasterKey,
        nowIso
      );

      const refreshed =
        this.store.getUserById(
          realUser.userId
        ) ?? realUser;
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            realUser.userId,
          eventType:
            "login_success",
          occurredAt: nowIso,
          result: "PASS"
        });

      return this.createSuccess(
        {
          ...refreshed,
          lastLoginAt: nowIso
        },
        userMasterKey
      );
    } finally {
      keyEncryptionKey?.fill(0);
      userMasterKey?.fill(0);
    }
  }

  async createUser(
    actor: AuthenticatedContext,
    input: {
      loginName: string;
      displayName: string;
      password: string;
      accountKind?: AccountKind;
    }
  ): Promise<PublicLocalUser> {
    if (
      actor.user.appRole !==
        "ADMIN"
    ) {
      throw new AuthError(
        "AUTHORIZATION_DENIED",
        403
      );
    }

    const normalizedLoginName =
      normalizeLoginName(
        input.loginName
      );
    assertAccountDomainAllowed(normalizedLoginName);
    if (
      !isValidLoginName(
        normalizedLoginName
      ) ||
      this.store
        .getUserByNormalizedLogin(
          normalizedLoginName
        )
    ) {
      if (
        this.store
          .getUserByNormalizedLogin(
            normalizedLoginName
          )
      ) {
        throw new AuthError(
          "ACCOUNT_LOGIN_EXISTS",
          409
        );
      }
      throw new AuthError(
        "INVALID_USER_REQUEST",
        400
      );
    }

    let password: string;
    let displayName: string;
    try {
      password =
        validateNewPassword(
          input.password
        );
      displayName =
        validateDisplayName(
          input.displayName
        );
    } catch {
      throw new AuthError(
        "INVALID_USER_REQUEST",
        400
      );
    }

    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    const userId =
      "user_" +
      randomBytes(16)
        .toString("hex");
    const salt =
      randomKdfSalt();
    const userMasterKey =
      randomUserMasterKey();
    const keyEncryptionKey =
      await this.deriveKey(
        password,
        salt,
        this.kdf
      );

    try {
      const envelope =
        encryptUserMasterKey(
          keyEncryptionKey,
          userMasterKey,
          {
            userId,
            normalizedLoginName,
            keyVersion: 1
          }
        );
      const stored:
        StoredLocalUser = {
          userId,
          loginName:
            input.loginName
              .normalize("NFKC")
              .trim(),
          normalizedLoginName,
          displayName,
          appRole: "USER",
          accountKind: input.accountKind === "INDIVIDUAL" ? "INDIVIDUAL" : "PROFESSIONAL",
          status: "ACTIVE",
          createdAt: now,
          updatedAt: now,
          authEpoch: 1,
          kdf: {
            ...this.kdf
          },
          kdfSalt: salt,
          umkWrapNonce:
            envelope.nonce,
          umkWrapCiphertext:
            envelope.ciphertext,
          umkWrapTag:
            envelope.tag,
          umkKeyVersion: 1
        };

      try {
        this.store.createUser(
          stored
        );
      } catch (error) {
        if (
          error instanceof Error &&
          /UNIQUE|normalized_login_name/i
            .test(error.message)
        ) {
          throw new AuthError(
            "ACCOUNT_LOGIN_EXISTS",
            409
          );
        }
        throw error;
      }

      this.ensureUserSharingKeys(
        userId,
        userMasterKey,
        now
      );
      this.store.recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16)
            .toString("hex"),
        userId:
          actor.user.userId,
        eventType:
          "account_created",
        occurredAt: now,
        result: "PASS",
        metadata: {
          targetUserId: userId,
          appRole: "USER"
        }
      });
      return publicUser(stored);
    } finally {
      keyEncryptionKey.fill(0);
      userMasterKey.fill(0);
    }
  }

  listUsers(
    actor: AuthenticatedContext
  ): PublicLocalUser[] {
    if (
      actor.user.appRole !==
        "ADMIN"
    ) {
      throw new AuthError(
        "AUTHORIZATION_DENIED",
        403
      );
    }
    return this.store
      .listUsers()
      .map(publicUser);
  }

  /** Only the administrator sets an account's kind, as the other account settings. */
  setAccountKind(
    actor: AuthenticatedContext,
    userId: string,
    accountKind: AccountKind
  ): PublicLocalUser {
    if (!/^user_[a-f0-9]{32}$/.test(userId) || !["PROFESSIONAL", "INDIVIDUAL"].includes(accountKind)) {
      throw new AuthError("INVALID_USER_REQUEST", 400);
    }
    if (actor.user.appRole !== "ADMIN") {
      throw new AuthError("AUTHORIZATION_DENIED", 403);
    }
    const target = this.store.getUserById(userId);
    if (!target) throw new AuthError("USER_NOT_FOUND", 404);
    if ((target.accountKind ?? "PROFESSIONAL") === accountKind) return publicUser(target);
    this.store.setAccountKind(userId, accountKind, new Date(this.clock.now()).toISOString());
    return publicUser(this.store.getUserById(userId)!);
  }

  /** The administrator edits an account's name and contact e-mail (own account included). */
  /**
   * The signed-in account changes its own display name (Ustawienia > Profil). Its e-mail, used for
   * the password reset, and every other account stay with the administrator (setProfile).
   */
  setOwnDisplayName(actor: AuthenticatedContext, displayName: unknown): PublicLocalUser {
    const target = this.store.getUserById(actor.user.userId);
    if (!target) throw new AuthError("USER_NOT_FOUND", 404);
    let name: string;
    try {
      name = validateDisplayName(String(displayName ?? ""));
    } catch {
      throw new AuthError("INVALID_USER_REQUEST", 400);
    }
    const now = new Date(this.clock.now()).toISOString();
    this.store.setProfile(target.userId, { displayName: name, email: target.email ?? null }, now);
    this.store.recordSecurityEvent({
      eventId: "event_" + randomBytes(16).toString("hex"),
      userId: target.userId,
      eventType: "account_profile_changed",
      occurredAt: now,
      result: "PASS",
      metadata: { targetUserId: target.userId, displayNameChanged: name !== target.displayName, emailChanged: false }
    });
    return publicUser(this.store.getUserById(target.userId)!);
  }

  setProfile(
    actor: AuthenticatedContext,
    userId: string,
    profile: { displayName?: unknown; email?: unknown }
  ): PublicLocalUser {
    if (actor.user.appRole !== "ADMIN") throw new AuthError("AUTHORIZATION_DENIED", 403);
    if (!/^user_[a-f0-9]{32}$/.test(userId)) throw new AuthError("INVALID_USER_REQUEST", 400);
    const target = this.store.getUserById(userId);
    if (!target) throw new AuthError("USER_NOT_FOUND", 404);
    let displayName = target.displayName;
    if (profile.displayName !== undefined) {
      try {
        displayName = validateDisplayName(String(profile.displayName));
      } catch {
        throw new AuthError("INVALID_USER_REQUEST", 400);
      }
    }
    let email = target.email ?? null;
    if (profile.email !== undefined) {
      const value = String(profile.email ?? "").trim().toLowerCase();
      if (value && (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value))) throw new AuthError("INVALID_USER_REQUEST", 400);
      assertAccountDomainAllowed(value);
      email = value || null;
    }
    const now = new Date(this.clock.now()).toISOString();
    this.store.setProfile(userId, { displayName, email }, now);
    this.store.recordSecurityEvent({
      eventId: "event_" + randomBytes(16).toString("hex"),
      userId: actor.user.userId,
      eventType: "account_profile_changed",
      occurredAt: now,
      result: "PASS",
      metadata: { targetUserId: userId, displayNameChanged: displayName !== target.displayName, emailChanged: email !== (target.email ?? null) }
    });
    return publicUser(this.store.getUserById(userId)!);
  }

  /**
   * The administrator changes another account's role (independent of the account kind: a private
   * person's installation has one INDIVIDUAL administrator). One active administrator always remains; the account's sessions end, so the new rights apply at
   * the next login. Own role is not changed (another administrator does it).
   */
  setAppRole(
    actor: AuthenticatedContext,
    userId: string,
    appRole: "ADMIN" | "USER"
  ): PublicLocalUser {
    if (actor.user.appRole !== "ADMIN") throw new AuthError("AUTHORIZATION_DENIED", 403);
    if (!/^user_[a-f0-9]{32}$/.test(userId) || !["ADMIN", "USER"].includes(appRole)) throw new AuthError("INVALID_USER_REQUEST", 400);
    if (userId === actor.user.userId) throw new AuthError("SELF_ADMIN_MUTATION_DENIED", 409);
    const target = this.store.getUserById(userId);
    if (!target) throw new AuthError("USER_NOT_FOUND", 404);
    if (target.appRole === appRole) return publicUser(target);
    if (appRole === "ADMIN" && target.status !== "ACTIVE") throw new AuthError("USER_STATUS_CONFLICT", 409);
    if (appRole === "USER" && !this.store.listUsers().some((user) => user.userId !== userId && user.appRole === "ADMIN" && user.status === "ACTIVE")) {
      throw new AuthError("LAST_ADMIN_REQUIRED", 409);
    }
    const now = new Date(this.clock.now()).toISOString();
    this.store.setAppRoleAndIncrementEpoch(userId, appRole, now);
    this.sessions.revokeUser(userId, "USER_REVOKED");
    this.store.recordSecurityEvent({
      eventId: "event_" + randomBytes(16).toString("hex"),
      userId: actor.user.userId,
      eventType: "account_role_changed",
      occurredAt: now,
      result: "PASS",
      metadata: { targetUserId: userId, appRole }
    });
    return publicUser(this.store.getUserById(userId)!);
  }

  setUserStatus(
    actor: AuthenticatedContext,
    userId: string,
    status: LocalUserStatus
  ): PublicLocalUser {
    if (
      actor.user.appRole !==
        "ADMIN"
    ) {
      throw new AuthError(
        "AUTHORIZATION_DENIED",
        403
      );
    }
    if (
      !/^user_[a-f0-9]{32}$/
        .test(userId) ||
      ![
        "ACTIVE",
        "DISABLED"
      ].includes(status)
    ) {
      throw new AuthError(
        "INVALID_USER_REQUEST",
        400
      );
    }
    if (
      userId === actor.user.userId
    ) {
      throw new AuthError(
        "SELF_ADMIN_MUTATION_DENIED",
        409
      );
    }

    const target =
      this.store.getUserById(
        userId
      );
    if (!target) {
      throw new AuthError(
        "USER_NOT_FOUND",
        404
      );
    }
    if (
      target.appRole !== "USER"
    ) {
      throw new AuthError(
        "USER_STATUS_CONFLICT",
        409
      );
    }
    if (
      target.status === status
    ) {
      return publicUser(target);
    }

    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    this.store
      .setUserStatusAndIncrementEpoch(
        userId,
        status,
        now
      );
    this.sessions.revokeUser(
      userId,
      "USER_REVOKED"
    );
    this.store.recordSecurityEvent({
      eventId:
        "event_" +
        randomBytes(16)
          .toString("hex"),
      userId:
        actor.user.userId,
      eventType:
        status === "DISABLED"
          ? "account_disabled"
          : "account_reactivated",
      occurredAt: now,
      result: "PASS",
      metadata: {
        targetUserId: userId
      }
    });

    const updated =
      this.store.getUserById(
        userId
      );
    if (!updated) {
      throw new AuthError(
        "USER_NOT_FOUND",
        404
      );
    }
    return publicUser(updated);
  }

  deleteUser(
    actor: AuthenticatedContext,
    userId: string
  ): {
    userId: string;
    deletedAt: string;
  } {
    if (
      actor.user.appRole !==
        "ADMIN"
    ) {
      throw new AuthError(
        "AUTHORIZATION_DENIED",
        403
      );
    }
    if (
      !/^user_[a-f0-9]{32}$/
        .test(userId)
    ) {
      throw new AuthError(
        "INVALID_USER_REQUEST",
        400
      );
    }
    if (
      userId === actor.user.userId
    ) {
      throw new AuthError(
        "SELF_ADMIN_MUTATION_DENIED",
        409
      );
    }

    const target =
      this.store.getUserById(
        userId
      );
    if (!target) {
      throw new AuthError(
        "USER_NOT_FOUND",
        404
      );
    }
    if (
      target.appRole !== "USER"
    ) {
      throw new AuthError(
        "USER_STATUS_CONFLICT",
        409
      );
    }
    if (
      target.status !==
        "DISABLED"
    ) {
      throw new AuthError(
        "USER_DELETE_REQUIRES_DISABLE",
        409
      );
    }

    const relations =
      this.store
        .getUserCaseRelationCounts(
          userId
        );
    if (
      relations.createdCases > 0 ||
      relations.accessRows > 0 ||
      relations.grantedRows > 0
    ) {
      throw new AuthError(
        "USER_DELETE_REQUIRES_CASE_CLEANUP",
        409
      );
    }

    const deletedAt =
      new Date(
        this.clock.now()
      ).toISOString();
    this.sessions.revokeUser(
      userId,
      "USER_REVOKED"
    );
    if (
      !this.store.deleteUser(
        userId
      )
    ) {
      throw new AuthError(
        "USER_NOT_FOUND",
        404
      );
    }
    this.store.recordSecurityEvent({
      eventId:
        "event_" +
        randomBytes(16)
          .toString("hex"),
      userId:
        actor.user.userId,
      eventType:
        "account_deleted",
      occurredAt: deletedAt,
      result: "PASS",
      metadata: {
        targetUserId: userId
      }
    });

    return {
      userId,
      deletedAt
    };
  }

  async createRecoveryCode(
    actor: AuthenticatedContext,
    input: {
      password: string;
    }
  ): Promise<RecoveryCodeResult> {
    const user =
      this.store.getUserById(
        actor.user.userId
      );
    if (
      !user ||
      user.status !== "ACTIVE"
    ) {
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }

    const userMasterKey =
      await this
        .verifyPasswordForUser(
          user,
          input.password,
          "recovery_setup"
        );
    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    const previous =
      this.store
        .getRecoveryEnvelope(
          user.userId
        );
    const keyVersion =
      (previous?.keyVersion ??
        0) + 1;
    const recoveryCode =
      generateRecoveryCode();
    const salt =
      randomRecoverySalt();
    const recoveryKey =
      deriveRecoveryKey(
        recoveryCode,
        salt,
        {
          userId:
            user.userId,
          keyVersion
        }
      );

    try {
      const envelope =
        encryptRecoveryUserMasterKey(
          recoveryKey,
          userMasterKey,
          {
            userId:
              user.userId,
            keyVersion
          }
        );
      this.store
        .putRecoveryEnvelope({
          userId:
            user.userId,
          algorithm:
            "HKDF-SHA256-AES-256-GCM",
          salt,
          nonce:
            envelope.nonce,
          ciphertext:
            envelope.ciphertext,
          tag:
            envelope.tag,
          keyVersion,
          createdAt: now,
          updatedAt: now
        });
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            user.userId,
          eventType:
            "recovery_code_created",
          occurredAt: now,
          result: "PASS",
          metadata: {
            keyVersion
          }
        });
      return {
        recoveryCode,
        createdAt: now
      };
    } finally {
      userMasterKey.fill(0);
      recoveryKey.fill(0);
      salt.fill(0);
    }
  }

  async changePassword(
    actor: AuthenticatedContext,
    input: {
      currentPassword: string;
      newPassword: string;
    }
  ): Promise<
    AuthSuccess | AuthRecoverySuccess
  > {
    const user =
      this.store.getUserById(
        actor.user.userId
      );
    if (
      !user ||
      user.status !== "ACTIVE"
    ) {
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }

    let newPassword: string;
    try {
      newPassword =
        validateNewPassword(
          input.newPassword
        );
    } catch {
      throw new AuthError(
        "INVALID_PASSWORD_CHANGE",
        400
      );
    }

    const userMasterKey =
      await this
        .verifyPasswordForUser(
          user,
          input.currentPassword,
          user.passwordSetupPending
            ? "password_setup"
            : "password_change"
        );
    const salt =
      randomKdfSalt();
    const newKey =
      await this.deriveKey(
        newPassword,
        salt,
        this.kdf
      );
    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    const keyVersion =
      user.umkKeyVersion + 1;
    const completingSetup =
      user.passwordSetupPending ===
      true;
    const recoveryCode =
      completingSetup
        ? generateRecoveryCode()
        : undefined;
    const recoverySalt =
      completingSetup
        ? randomRecoverySalt()
        : undefined;
    const previousRecovery =
      completingSetup
        ? this.store
            .getRecoveryEnvelope(
              user.userId
            )
        : null;
    const recoveryKeyVersion =
      (previousRecovery?.keyVersion ??
        0) + 1;
    const recoveryKey =
      recoveryCode &&
      recoverySalt
        ? deriveRecoveryKey(
            recoveryCode,
            recoverySalt,
            {
              userId:
                user.userId,
              keyVersion:
                recoveryKeyVersion
            }
          )
        : undefined;

    try {
      const envelope =
        encryptUserMasterKey(
          newKey,
          userMasterKey,
          {
            userId:
              user.userId,
            normalizedLoginName:
              user
                .normalizedLoginName,
            keyVersion
          }
        );

      if (
        completingSetup &&
        recoveryCode &&
        recoverySalt &&
        recoveryKey
      ) {
        const recoveryEnvelope =
          encryptRecoveryUserMasterKey(
            recoveryKey,
            userMasterKey,
            {
              userId:
                user.userId,
              keyVersion:
                recoveryKeyVersion
            }
          );
        this.store
          .completePasswordSetupAndRotateRecovery({
            password: {
              userId:
                user.userId,
              updatedAt: now,
              kdf: this.kdf,
              kdfSalt: salt,
              nonce:
                envelope.nonce,
              ciphertext:
                envelope.ciphertext,
              tag:
                envelope.tag,
              keyVersion
            },
            recovery: {
              userId:
                user.userId,
              algorithm:
                "HKDF-SHA256-AES-256-GCM",
              salt:
                recoverySalt,
              nonce:
                recoveryEnvelope.nonce,
              ciphertext:
                recoveryEnvelope
                  .ciphertext,
              tag:
                recoveryEnvelope.tag,
              keyVersion:
                recoveryKeyVersion,
              createdAt: now,
              updatedAt: now
            }
          });
      } else {
        this.store
          .updatePasswordEnvelopeAndIncrementEpoch({
            userId:
              user.userId,
            updatedAt: now,
            kdf: this.kdf,
            kdfSalt: salt,
            nonce:
              envelope.nonce,
            ciphertext:
              envelope.ciphertext,
            tag: envelope.tag,
            keyVersion
          });
      }

      this.sessions
        .revokeUser(
          user.userId,
          "AUTH_EPOCH"
        );
      const refreshed =
        this.store.getUserById(
          user.userId
        );
      if (!refreshed) {
        throw new Error(
          "AUTH_USER_MISSING_AFTER_PASSWORD_CHANGE"
        );
      }
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            user.userId,
          eventType:
            completingSetup
              ? "password_setup_completed"
              : "password_changed",
          occurredAt: now,
          result: "PASS",
          metadata: {
            authEpoch:
              refreshed.authEpoch,
            umkKeyVersion:
              keyVersion,
            ...(completingSetup
              ? {
                  recoveryKeyVersion
                }
              : {})
          }
        });

      const success =
        this.createSuccess(
          refreshed,
          userMasterKey
        );
      return completingSetup &&
        recoveryCode
        ? {
            ...success,
            recoveryCode
          }
        : success;
    } finally {
      userMasterKey.fill(0);
      newKey.fill(0);
      salt.fill(0);
      recoveryKey?.fill(0);
      recoverySalt?.fill(0);
    }
  }

  async recoverAccount(input: {
    loginName: string;
    recoveryCode: string;
    newPassword: string;
  }): Promise<AuthRecoverySuccess> {
    const normalizedLoginName =
      normalizeLoginName(
        input.loginName
          .slice(0, 256)
      );
    let newPassword: string;
    try {
      if (
        !isValidLoginName(
          normalizedLoginName
        )
      ) {
        throw new Error(
          "INVALID_LOGIN"
        );
      }
      newPassword =
        validateNewPassword(
          input.newPassword
        );
    } catch {
      throw new AuthError(
        "INVALID_RECOVERY_REQUEST",
        400
      );
    }

    const user =
      this.store
        .getUserByNormalizedLogin(
          normalizedLoginName
        );
    const recovery =
      user
        ? this.store
            .getRecoveryEnvelope(
              user.userId
            )
        : null;

    if (
      !user ||
      user.status !== "ACTIVE" ||
      !recovery
    ) {
      throw new AuthError(
        "INVALID_RECOVERY_CREDENTIALS",
        401
      );
    }

    let recoveryKey:
      Buffer | undefined;
    let userMasterKey:
      Buffer | undefined;
    try {
      recoveryKey =
        deriveRecoveryKey(
          input.recoveryCode,
          recovery.salt,
          {
            userId:
              user.userId,
            keyVersion:
              recovery.keyVersion
          }
        );
      userMasterKey =
        decryptRecoveryUserMasterKey(
          recoveryKey,
          {
            nonce:
              recovery.nonce,
            ciphertext:
              recovery.ciphertext,
            tag:
              recovery.tag
          },
          {
            userId:
              user.userId,
            keyVersion:
              recovery.keyVersion
          }
        );
    } catch {
      recoveryKey?.fill(0);
      userMasterKey?.fill(0);
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            user.userId,
          eventType:
            "recovery_failure",
          occurredAt:
            new Date(
              this.clock.now()
            ).toISOString(),
          result: "BLOCKED",
          metadata: {
            reason:
              "INVALID_RECOVERY_CREDENTIALS"
          }
        });
      throw new AuthError(
        "INVALID_RECOVERY_CREDENTIALS",
        401
      );
    } finally {
      recoveryKey?.fill(0);
    }
    return this.replaceLostPassword(user, userMasterKey!, newPassword, recovery.keyVersion, "recovery_used");
  }

  /** A new password and a new recovery code around the recovered key; the old ones and every session end. */
  private async replaceLostPassword(
    user: StoredLocalUser,
    userMasterKey: Buffer,
    newPassword: string,
    previousRecoveryVersion: number,
    eventType: string
  ): Promise<AuthRecoverySuccess> {
    const passwordSalt =
      randomKdfSalt();
    const passwordKey =
      await this.deriveKey(
        newPassword,
        passwordSalt,
        this.kdf
      );
    const nextRecoveryCode =
      generateRecoveryCode();
    const nextRecoverySalt =
      randomRecoverySalt();
    const nextRecoveryVersion =
      previousRecoveryVersion + 1;
    const nextRecoveryKey =
      deriveRecoveryKey(
        nextRecoveryCode,
        nextRecoverySalt,
        {
          userId:
            user.userId,
          keyVersion:
            nextRecoveryVersion
        }
      );
    const now =
      new Date(
        this.clock.now()
      ).toISOString();
    const passwordKeyVersion =
      user.umkKeyVersion + 1;

    try {
      const passwordEnvelope =
        encryptUserMasterKey(
          passwordKey,
          userMasterKey,
          {
            userId:
              user.userId,
            normalizedLoginName:
              user
                .normalizedLoginName,
            keyVersion:
              passwordKeyVersion
          }
        );
      const recoveryEnvelope =
        encryptRecoveryUserMasterKey(
          nextRecoveryKey,
          userMasterKey,
          {
            userId:
              user.userId,
            keyVersion:
              nextRecoveryVersion
          }
        );

      this.store
        .recoverPasswordAndRotateRecovery({
          password: {
            userId:
              user.userId,
            updatedAt: now,
            kdf: this.kdf,
            kdfSalt:
              passwordSalt,
            nonce:
              passwordEnvelope.nonce,
            ciphertext:
              passwordEnvelope
                .ciphertext,
            tag:
              passwordEnvelope.tag,
            keyVersion:
              passwordKeyVersion
          },
          recovery: {
            userId:
              user.userId,
            algorithm:
              "HKDF-SHA256-AES-256-GCM",
            salt:
              nextRecoverySalt,
            nonce:
              recoveryEnvelope.nonce,
            ciphertext:
              recoveryEnvelope
                .ciphertext,
            tag:
              recoveryEnvelope.tag,
            keyVersion:
              nextRecoveryVersion,
            createdAt: now,
            updatedAt: now
          }
        });

      this.sessions
        .revokeUser(
          user.userId,
          "AUTH_EPOCH"
        );
      const refreshed =
        this.store.getUserById(
          user.userId
        );
      if (!refreshed) {
        throw new Error(
          "AUTH_USER_MISSING_AFTER_RECOVERY"
        );
      }
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            user.userId,
          eventType,
          occurredAt: now,
          result: "PASS",
          metadata: {
            authEpoch:
              refreshed.authEpoch,
            recoveryKeyVersion:
              nextRecoveryVersion,
            umkKeyVersion:
              passwordKeyVersion
          }
        });

      return {
        ...this.createSuccess(
          refreshed,
          userMasterKey
        ),
        recoveryCode:
          nextRecoveryCode
      };
    } finally {
      userMasterKey.fill(0);
      passwordKey.fill(0);
      passwordSalt.fill(0);
      nextRecoveryKey.fill(0);
      nextRecoverySalt.fill(0);
    }
  }

  /** Whether the assisted reset is part of this build, and the user's own switch. */
  authorRecoveryStatus(userId: string): { available: boolean; enabled: boolean } {
    const row = this.store.getAuthorRecovery(userId);
    return { available: this.authorKey !== null, enabled: this.authorKey !== null && row?.envelope != null };
  }

  async setAuthorRecovery(actor: AuthenticatedContext, enabled: boolean): Promise<{ available: boolean; enabled: boolean }> {
    const user = this.store.getUserById(actor.user.userId);
    if (!user || user.status !== "ACTIVE") throw new AuthError("SESSION_REVOKED", 401);
    const now = new Date(this.clock.now()).toISOString();
    if (!enabled) this.store.putAuthorRecovery(user.userId, null, now);
    else if (this.authorKey) await this.withSessionUserMasterKey(actor.session.sessionId, (key) => this.keepAuthorEnvelope(user, key, true));
    this.recordAuthorRecovery(user.userId, enabled ? "author_recovery_enabled" : "author_recovery_disabled", "PASS");
    return this.authorRecoveryStatus(user.userId);
  }

  /** The text to pass to the author; the same one while the request is open. */
  requestAuthorRecovery(loginName: string): { request: string; check: string; expiresAt: string } {
    const { user, envelope, requestKey, requestExpiresAt } = this.authorEnvelopeFor(loginName);
    const now = this.clock.now();
    if (requestKey && requestExpiresAt && Date.parse(requestExpiresAt) > now) {
      const open = makeAuthorRequest(envelope, requestKey);
      return { request: open.text, check: open.check, expiresAt: requestExpiresAt };
    }
    const made = makeAuthorRequest(envelope);
    const expiresAt = new Date(now + AUTHOR_REQUEST_TTL_MS).toISOString();
    this.store.setAuthorRecoveryRequest(user.userId, made.privateKey, expiresAt, new Date(now).toISOString());
    this.recordAuthorRecovery(user.userId, "author_recovery_requested", "PASS");
    return { request: made.text, check: made.check, expiresAt };
  }

  /** Only sets a new password: the answer opens nothing by itself and works once. */
  async recoverWithAuthor(input: { loginName: string; answer: string; newPassword: string }): Promise<AuthRecoverySuccess> {
    let newPassword: string;
    try {
      newPassword = validateNewPassword(input.newPassword);
    } catch {
      throw new AuthError("INVALID_RECOVERY_REQUEST", 400);
    }
    const { user, envelope, requestKey, requestExpiresAt } = this.authorEnvelopeFor(input.loginName);
    if (!requestKey || !requestExpiresAt || Date.parse(requestExpiresAt) < this.clock.now()) throw new AuthError("AUTHOR_RECOVERY_REQUEST_EXPIRED", 409);
    let userMasterKey: Buffer;
    try {
      userMasterKey = openAuthorAnswer(input.answer.slice(0, 2_000), requestKey, envelope, user.userId);
    } catch {
      this.recordAuthorRecovery(user.userId, "author_recovery_failure", "BLOCKED");
      throw new AuthError("INVALID_RECOVERY_CREDENTIALS", 401);
    }
    const keptKey = Buffer.from(userMasterKey);
    try {
      const result = await this.replaceLostPassword(user, userMasterKey, newPassword, this.store.getRecoveryEnvelope(user.userId)?.keyVersion ?? 0, "author_recovery_used");
      // A new secret: the answer already given opens nothing any more.
      this.keepAuthorEnvelope(user, keptKey, true);
      return result;
    } finally {
      keptKey.fill(0);
    }
  }

  private authorEnvelopeFor(loginName: string): { user: StoredLocalUser; envelope: AuthorEnvelope; requestKey: Buffer | null; requestExpiresAt: string | null } {
    const normalized = normalizeLoginName(loginName.slice(0, 256));
    const user = this.authorKey && isValidLoginName(normalized) ? this.store.getUserByNormalizedLogin(normalized) : null;
    const row = user && user.status === "ACTIVE" ? this.store.getAuthorRecovery(user.userId) : null;
    const envelope = row?.envelope ? readAuthorEnvelope(row.envelope) : null;
    if (!user || !row || !envelope || envelope.keyId !== this.authorKey?.keyId) throw new AuthError("AUTHOR_RECOVERY_UNAVAILABLE", 404);
    return { user, envelope, requestKey: row.requestKey, requestExpiresAt: row.requestExpiresAt };
  }

  /** At each sign-in with the key at hand: accounts made before this function, or before a new author's key. */
  private keepAuthorEnvelope(user: StoredLocalUser, userMasterKey: Buffer, renew = false): void {
    if (!this.authorKey) return;
    const row = this.store.getAuthorRecovery(user.userId);
    // Switched off by the user: stays off until switched on again.
    if (!renew && row && (row.envelope === null || readAuthorEnvelope(row.envelope)?.keyId === this.authorKey.keyId)) return;
    this.store.putAuthorRecovery(user.userId, writeAuthorEnvelope(makeAuthorEnvelope(this.authorKey, user.userId, userMasterKey)), new Date(this.clock.now()).toISOString());
  }

  private recordAuthorRecovery(userId: string, eventType: string, result: "PASS" | "BLOCKED"): void {
    this.store.recordSecurityEvent({ eventId: "event_" + randomBytes(16).toString("hex"), userId, eventType, occurredAt: new Date(this.clock.now()).toISOString(), result, metadata: {} });
  }

  googleRecoveryStatus(
    userId: string
  ): GoogleRecoveryLinkView | null {
    const link =
      this.store.getGoogleRecoveryLink(userId);
    return link
      ? {
          googleEmail: link.googleEmail,
          linkedAt: link.updatedAt
        }
      : null;
  }

  // Wraps the session's user master key with a key derived from `secret`.
  // The caller has already stored `secret` in the user's Drive app folder
  // under `driveFileId`; the session must have passed a recent reauth.
  async linkGoogleRecovery(input: {
    userId: string;
    sessionId: string;
    googleSub: string;
    googleEmail: string;
    secret: Buffer;
    driveFileId: string;
  }): Promise<GoogleRecoveryLinkView> {
    const user =
      this.store.getUserById(input.userId);
    if (!user || user.status !== "ACTIVE") {
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }
    const previous =
      this.store.getGoogleRecoveryLink(user.userId);
    const binding = {
      userId: user.userId,
      googleSub: input.googleSub,
      keyVersion:
        (previous?.keyVersion ?? 0) + 1
    };
    const salt = randomRecoverySalt();
    const recoveryKey =
      deriveGoogleRecoveryKey(
        input.secret,
        salt,
        binding
      );
    const now =
      new Date(this.clock.now()).toISOString();
    try {
      const envelope =
        await this.withSessionUserMasterKey(
          input.sessionId,
          (userMasterKey) =>
            encryptGoogleRecoveryUserMasterKey(
              recoveryKey,
              userMasterKey,
              binding
            )
        );
      this.store.putGoogleRecoveryLink({
        userId: user.userId,
        googleSub: input.googleSub,
        googleEmail: input.googleEmail,
        salt,
        nonce: envelope.nonce,
        ciphertext: envelope.ciphertext,
        tag: envelope.tag,
        keyVersion: binding.keyVersion,
        driveFileId: input.driveFileId,
        createdAt: previous?.createdAt ?? now,
        updatedAt: now
      });
      this.store.recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16).toString("hex"),
        userId: user.userId,
        eventType: "google_recovery_linked",
        occurredAt: now,
        result: "PASS",
        metadata: {
          keyVersion: binding.keyVersion
        }
      });
      return {
        googleEmail: input.googleEmail,
        linkedAt: now
      };
    } finally {
      recoveryKey.fill(0);
    }
  }

  unlinkGoogleRecovery(
    actor: AuthenticatedContext
  ): boolean {
    const removed =
      this.store.deleteGoogleRecoveryLink(
        actor.user.userId
      );
    if (removed) {
      this.store.recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16).toString("hex"),
        userId: actor.user.userId,
        eventType: "google_recovery_unlinked",
        occurredAt:
          new Date(this.clock.now()).toISOString(),
        result: "PASS"
      });
    }
    return removed;
  }

  // Sets a new password after the caller proved control of the linked
  // Google account and fetched the Drive secret. The regular recovery code
  // stays valid.
  async recoverAccountWithGoogle(input: {
    loginName: string;
    googleSub: string;
    readSecret: (
      driveFileId: string
    ) => Promise<Buffer>;
    newPassword: string;
  }): Promise<AuthSuccess> {
    const normalizedLoginName =
      normalizeLoginName(
        input.loginName.slice(0, 256)
      );
    let newPassword: string;
    try {
      if (!isValidLoginName(normalizedLoginName)) {
        throw new Error("INVALID_LOGIN");
      }
      newPassword =
        validateNewPassword(input.newPassword);
    } catch {
      throw new AuthError(
        "INVALID_RECOVERY_REQUEST",
        400
      );
    }

    const user =
      this.store.getUserByNormalizedLogin(
        normalizedLoginName
      );
    const link = user
      ? this.store.getGoogleRecoveryLink(user.userId)
      : null;
    const fail = (reason: string): never => {
      if (user) {
        this.store.recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16).toString("hex"),
          userId: user.userId,
          eventType: "google_recovery_failure",
          occurredAt:
            new Date(this.clock.now()).toISOString(),
          result: "BLOCKED",
          metadata: { reason }
        });
      }
      throw new AuthError(
        "INVALID_RECOVERY_CREDENTIALS",
        401
      );
    };
    if (
      !user ||
      user.status !== "ACTIVE" ||
      !link
    ) {
      return fail("NOT_LINKED");
    }
    if (link.googleSub !== input.googleSub) {
      return fail("GOOGLE_ACCOUNT_MISMATCH");
    }

    let secret: Buffer | undefined;
    let recoveryKey: Buffer | undefined;
    let userMasterKey: Buffer | undefined;
    try {
      secret =
        await input.readSecret(link.driveFileId);
      recoveryKey =
        deriveGoogleRecoveryKey(
          secret,
          link.salt,
          {
            userId: user.userId,
            googleSub: link.googleSub,
            keyVersion: link.keyVersion
          }
        );
      userMasterKey =
        decryptGoogleRecoveryUserMasterKey(
          recoveryKey,
          {
            nonce: link.nonce,
            ciphertext: link.ciphertext,
            tag: link.tag
          },
          {
            userId: user.userId,
            googleSub: link.googleSub,
            keyVersion: link.keyVersion
          }
        );
    } catch {
      userMasterKey?.fill(0);
      return fail("ESCROW_UNAVAILABLE");
    } finally {
      secret?.fill(0);
      recoveryKey?.fill(0);
    }

    const passwordSalt = randomKdfSalt();
    const passwordKey =
      await this.deriveKey(
        newPassword,
        passwordSalt,
        this.kdf
      );
    const now =
      new Date(this.clock.now()).toISOString();
    const passwordKeyVersion =
      user.umkKeyVersion + 1;
    try {
      const passwordEnvelope =
        encryptUserMasterKey(
          passwordKey,
          userMasterKey!,
          {
            userId: user.userId,
            normalizedLoginName:
              user.normalizedLoginName,
            keyVersion: passwordKeyVersion
          }
        );
      const authEpoch =
        this.store
          .updatePasswordEnvelopeAndIncrementEpoch({
            userId: user.userId,
            updatedAt: now,
            kdf: this.kdf,
            kdfSalt: passwordSalt,
            nonce: passwordEnvelope.nonce,
            ciphertext:
              passwordEnvelope.ciphertext,
            tag: passwordEnvelope.tag,
            keyVersion: passwordKeyVersion
          });
      this.sessions.revokeUser(
        user.userId,
        "AUTH_EPOCH"
      );
      const refreshed =
        this.store.getUserById(user.userId);
      if (!refreshed) {
        throw new Error(
          "AUTH_USER_MISSING_AFTER_RECOVERY"
        );
      }
      this.store.recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16).toString("hex"),
        userId: user.userId,
        eventType: "google_recovery_used",
        occurredAt: now,
        result: "PASS",
        metadata: {
          authEpoch,
          umkKeyVersion: passwordKeyVersion
        }
      });
      return this.createSuccess(
        refreshed,
        userMasterKey!
      );
    } finally {
      userMasterKey?.fill(0);
      passwordKey.fill(0);
      passwordSalt.fill(0);
    }
  }

  async reauthenticate(
    actor: AuthenticatedContext,
    password: string,
    purpose: string
  ): Promise<AuthSessionView> {
    const user =
      this.store.getUserById(
        actor.user.userId
      );
    if (
      !user ||
      user.status !== "ACTIVE"
    ) {
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }
    const umk =
      await this
        .verifyPasswordForUser(
          user,
          password,
          purpose
        );
    try {
      const refreshed =
        this.sessions
          .markFullAuthentication(
            actor.session
              .sessionId
          );
      if (!refreshed) {
        throw new AuthError(
          "SESSION_REVOKED",
          401
        );
      }
      this.store
        .recordSecurityEvent({
          eventId:
            "event_" +
            randomBytes(16)
              .toString("hex"),
          userId:
            user.userId,
          eventType:
            "reauth_success",
          occurredAt:
            refreshed
              .lastFullAuthenticationAt,
          result: "PASS",
          metadata: {
            purpose,
            sessionId:
              refreshed.sessionId
          }
        });
      return refreshed;
    } finally {
      umk.fill(0);
    }
  }

  async withSessionUserMasterKey<T>(
    sessionId: string,
    callback: (
      userMasterKey: Buffer
    ) => T | Promise<T>
  ): Promise<T> {
    try {
      return await this.sessions
        .withUserMasterKey(
          sessionId,
          callback
        );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message ===
          "SESSION_KEY_UNAVAILABLE"
      ) {
        throw new AuthError(
          "SESSION_REVOKED",
          401
        );
      }
      throw error;
    }
  }

  authenticateAuthorization(
    authorization:
      string | undefined
  ): AuthenticatedContext {
    const token =
      parseBearer(authorization);
    if (!token) {
      throw new AuthError(
        "AUTHENTICATION_REQUIRED",
        401
      );
    }

    const lookup =
      this.sessions.lookup(token);
    if (
      lookup.status ===
      "IDLE_EXPIRED"
    ) {
      throw new AuthError(
        "SESSION_IDLE_EXPIRED",
        401
      );
    }
    if (
      lookup.status ===
      "OVERALL_EXPIRED"
    ) {
      throw new AuthError(
        "SESSION_OVERALL_EXPIRED",
        401
      );
    }
    if (
      lookup.status !== "OK"
    ) {
      throw new AuthError(
        "AUTHENTICATION_REQUIRED",
        401
      );
    }

    const internal =
      this.sessions
        .getInternalBySessionId(
          lookup.session
            .sessionId
        );
    if (!internal) {
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }
    const user =
      this.store.getUserById(
        internal.userId
      );
    if (
      !user ||
      user.status !== "ACTIVE" ||
      user.authEpoch !==
        internal.authEpoch
    ) {
      this.sessions
        .revokeSessionId(
          lookup.session
            .sessionId,
          "AUTH_EPOCH"
        );
      throw new AuthError(
        "SESSION_REVOKED",
        401
      );
    }

    return {
      user: publicUser(user),
      session:
        lookup.session
    };
  }

  touchSession(
    sessionId: string
  ): void {
    this.sessions.touch(
      sessionId
    );
  }

  logoutAuthorization(
    authorization:
      string | undefined
  ): void {
    const token =
      parseBearer(authorization);
    if (token) {
      this.sessions
        .revokeToken(
          token,
          "LOGOUT"
        );
    }
  }

  lockSession(
    sessionId: string
  ): void {
    this.sessions
      .revokeSessionId(
        sessionId,
        "USER_LOCK"
      );
  }

  onSessionRevoked(
    listener: (
      event:
        SessionRevocationEvent
    ) => void
  ): () => void {
    this.revocationSubscribers
      .add(listener);
    return () => {
      this.revocationSubscribers
        .delete(listener);
    };
  }

  /**
   * Server mode registration: the account (password envelope of a new UMK) is
   * prepared but not stored until the e-mail is verified. The callback gets
   * the UMK (e.g. to escrow it); the key is wiped afterwards.
   */
  async prepareAccount<T>(
    input: { loginName: string; displayName: string; password: string },
    withUserMasterKey: (userId: string, userMasterKey: Buffer) => T
  ): Promise<{ user: StoredLocalUser; extra: T }> {
    const normalizedLoginName = normalizeLoginName(input.loginName);
    assertAccountDomainAllowed(normalizedLoginName);
    let password: string;
    let displayName: string;
    try {
      if (!isValidLoginName(normalizedLoginName)) throw new Error("INVALID_LOGIN");
      password = validateNewPassword(input.password);
      displayName = validateDisplayName(input.displayName);
    } catch {
      throw new AuthError("INVALID_USER_REQUEST", 400);
    }
    const now = new Date(this.clock.now()).toISOString();
    const userId = "user_" + randomBytes(16).toString("hex");
    const salt = randomKdfSalt();
    const userMasterKey = randomUserMasterKey();
    const keyEncryptionKey = await this.deriveKey(password, salt, this.kdf);
    try {
      const envelope = encryptUserMasterKey(keyEncryptionKey, userMasterKey, { userId, normalizedLoginName, keyVersion: 1 });
      const user: StoredLocalUser = {
        userId,
        loginName: input.loginName.normalize("NFKC").trim(),
        normalizedLoginName,
        displayName,
        appRole: "USER",
        status: "ACTIVE",
        createdAt: now,
        updatedAt: now,
        authEpoch: 1,
        kdf: { ...this.kdf },
        kdfSalt: salt,
        umkWrapNonce: envelope.nonce,
        umkWrapCiphertext: envelope.ciphertext,
        umkWrapTag: envelope.tag,
        umkKeyVersion: 1
      };
      return { user, extra: withUserMasterKey(userId, userMasterKey) };
    } finally {
      keyEncryptionKey.fill(0);
      userMasterKey.fill(0);
    }
  }

  /** Stores an account prepared by prepareAccount (after the e-mail was verified). */
  insertPreparedAccount(
    user: StoredLocalUser
  ): PublicLocalUser {
    if (this.store.getUserByNormalizedLogin(user.normalizedLoginName)) {
      throw new AuthError("ACCOUNT_LOGIN_EXISTS", 409);
    }
    try {
      this.store.createUser(user);
    } catch (error) {
      if (error instanceof Error && /UNIQUE|normalized_login_name/i.test(error.message)) {
        throw new AuthError("ACCOUNT_LOGIN_EXISTS", 409);
      }
      throw error;
    }
    this.store.recordSecurityEvent({
      eventId: "event_" + randomBytes(16).toString("hex"),
      userId: user.userId,
      eventType: "account_created",
      occurredAt: new Date(this.clock.now()).toISOString(),
      result: "PASS",
      metadata: { appRole: user.appRole, source: "email_registration" }
    });
    return publicUser(user);
  }

  findUserByLogin(
    loginName: string
  ): PublicLocalUser | null {
    const normalized = normalizeLoginName(loginName.slice(0, 256));
    const user = isValidLoginName(normalized) ? this.store.getUserByNormalizedLogin(normalized) : null;
    return user ? publicUser(user) : null;
  }

  getUser(
    userId: string
  ): PublicLocalUser | null {
    const user = this.store.getUserById(userId);
    return user ? publicUser(user) : null;
  }

  /**
   * Password reset by e-mail (server mode): the UMK comes from the server
   * escrow, is wrapped with the new password, the auth epoch moves on and
   * every session of the account ends.
   */
  async resetPasswordWithUserMasterKey(
    userId: string,
    newPasswordInput: string,
    userMasterKey: Buffer
  ): Promise<void> {
    const user = this.store.getUserById(userId);
    if (!user || user.status !== "ACTIVE") throw new AuthError("USER_NOT_FOUND", 404);
    let newPassword: string;
    try {
      newPassword = validateNewPassword(newPasswordInput);
    } catch {
      throw new AuthError("INVALID_PASSWORD_CHANGE", 400);
    }
    const salt = randomKdfSalt();
    const passwordKey = await this.deriveKey(newPassword, salt, this.kdf);
    const now = new Date(this.clock.now()).toISOString();
    const keyVersion = user.umkKeyVersion + 1;
    try {
      const envelope = encryptUserMasterKey(passwordKey, userMasterKey, {
        userId,
        normalizedLoginName: user.normalizedLoginName,
        keyVersion
      });
      const authEpoch = this.store.updatePasswordEnvelopeAndIncrementEpoch({
        userId,
        updatedAt: now,
        kdf: this.kdf,
        kdfSalt: salt,
        nonce: envelope.nonce,
        ciphertext: envelope.ciphertext,
        tag: envelope.tag,
        keyVersion
      });
      this.sessions.revokeUser(userId, "AUTH_EPOCH");
      this.store.recordSecurityEvent({
        eventId: "event_" + randomBytes(16).toString("hex"),
        userId,
        eventType: "password_reset_by_email",
        occurredAt: now,
        result: "PASS",
        metadata: { authEpoch, umkKeyVersion: keyVersion }
      });
    } finally {
      passwordKey.fill(0);
      salt.fill(0);
    }
  }

  /**
   * One-time password from the administrator (server mode, UMK from the escrow): the account's
   * sessions end and, at the next login, nothing but the password change is allowed.
   */
  async setOneTimePasswordWithUserMasterKey(
    actor: AuthenticatedContext,
    userId: string,
    oneTimePassword: string,
    userMasterKey: Buffer
  ): Promise<void> {
    if (actor.user.appRole !== "ADMIN") throw new AuthError("AUTHORIZATION_DENIED", 403);
    if (userId === actor.user.userId) throw new AuthError("SELF_ADMIN_MUTATION_DENIED", 409);
    await this.resetPasswordWithUserMasterKey(userId, oneTimePassword, userMasterKey);
    const now = new Date(this.clock.now()).toISOString();
    this.store.requirePasswordChange(userId, now);
    this.store.recordSecurityEvent({
      eventId: "event_" + randomBytes(16).toString("hex"),
      userId: actor.user.userId,
      eventType: "one_time_password_set",
      occurredAt: now,
      result: "PASS",
      metadata: { targetUserId: userId }
    });
  }

  revokeUserSessions(
    userId: string
  ): void {
    this.sessions
      .revokeUser(
        userId,
        "USER_REVOKED"
      );
  }

  private async verifyPasswordForUser(
    user: StoredLocalUser,
    password: string,
    purpose: string
  ): Promise<Buffer> {
    const nowMs =
      this.clock.now();
    const nowIso =
      new Date(
        nowMs
      ).toISOString();
    const loginTag =
      this.store.loginTag(
        user.normalizedLoginName
      );
    const rate =
      this.normalizedRateRecord(
        this.store.getRateLimit(
          loginTag
        ),
        nowMs
      );
    if (
      rate?.retryAfter &&
      Date.parse(
        rate.retryAfter
      ) > nowMs
    ) {
      throw new AuthError(
        "AUTH_BACKOFF_ACTIVE",
        429,
        rate.retryAfter
      );
    }

    const normalizedPassword =
      password.normalize("NFKC");
    const length =
      Array.from(
        normalizedPassword
      ).length;
    const passwordForKdf =
      length <= 128
        ? password
        : "invalid-overlong-password";
    let key:
      Buffer | undefined;
    let umk:
      Buffer | undefined;
    try {
      key =
        await this.deriveKey(
          passwordForKdf,
          user.kdfSalt,
          user.kdf
        );
      try {
        umk =
          decryptUserMasterKey(
            key,
            user
          );
      } catch {
        umk = undefined;
      }

      if (
        length > 128 ||
        !umk ||
        user.status !== "ACTIVE"
      ) {
        const retryAfter =
          this.recordFailure(
            loginTag,
            rate,
            nowMs
          );
        this.store
          .recordSecurityEvent({
            eventId:
              "event_" +
              randomBytes(16)
                .toString("hex"),
            userId:
              user.userId,
            eventType:
              "reauth_failure",
            occurredAt:
              nowIso,
            result: "BLOCKED",
            metadata: {
              purpose,
              reason:
                "INVALID_CREDENTIALS",
              ...(retryAfter
                ? {
                    retryAfter
                  }
                : {})
            }
          });
        if (retryAfter) {
          throw new AuthError(
            "AUTH_BACKOFF_ACTIVE",
            429,
            retryAfter
          );
        }
        throw new AuthError(
          "INVALID_CREDENTIALS",
          401
        );
      }

      this.store.clearRateLimit(
        loginTag
      );
      return umk;
    } finally {
      key?.fill(0);
    }
  }

  private ensureUserSharingKeys(
    userId: string,
    userMasterKey: Buffer,
    at: string
  ): void {
    if (
      this.store
        .getUserSharingKeys(userId)
    ) {
      return;
    }
    const generated =
      generateUserSharingKeys(
        userMasterKey,
        userId
      );
    this.store.putUserSharingKeys({
      userId,
      algorithm: "X25519",
      publicKeyDer:
        generated.publicKeyDer,
      privateKeyWrapNonce:
        generated
          .privateKeyEnvelope
          .nonce,
      privateKeyWrapCiphertext:
        generated
          .privateKeyEnvelope
          .ciphertext,
      privateKeyWrapTag:
        generated
          .privateKeyEnvelope
          .tag,
      keyVersion:
        generated.keyVersion,
      createdAt: at,
      updatedAt: at
    });
  }

  private recordSessionRevocation(
    event: SessionRevocationEvent
  ): void {
    for (
      const listener
      of this.revocationSubscribers
    ) {
      try {
        listener(event);
      } catch {
        // Session revocation must not be blocked by a subscriber.
      }
    }
    if (
      event.reason ===
        "SERVICE_CLOSE"
    ) {
      return;
    }
    const eventType =
      event.reason ===
        "USER_LOCK"
        ? "session_locked"
        : event.reason ===
              "LOGOUT"
          ? "logout"
          : event.reason ===
                "IDLE_TIMEOUT" ||
              event.reason ===
                "OVERALL_TIMEOUT"
            ? "session_expired"
            : "session_revoked";
    this.store
      .recordSecurityEvent({
        eventId:
          "event_" +
          randomBytes(16)
            .toString("hex"),
        userId: event.userId,
        eventType,
        occurredAt:
          event.occurredAt,
        result: "PASS",
        metadata: {
          reason: event.reason,
          sessionId:
            event.sessionId
        }
      });
  }

  private createSuccess(
    user: StoredLocalUser,
    userMasterKey: Buffer
  ): AuthSuccess {
    this.keepAuthorEnvelope(user, userMasterKey);
    const created =
      this.sessions.create({
        userId: user.userId,
        authEpoch:
          user.authEpoch,
        userMasterKey
      });
    return {
      user: publicUser(user),
      session:
        created.session,
      sessionToken:
        created.token
    };
  }

  private normalizedRateRecord(
    record:
      AuthRateLimitRecord | null,
    nowMs: number
  ): AuthRateLimitRecord | null {
    if (
      !record?.lastFailureAt
    ) {
      return record;
    }
    const last =
      Date.parse(
        record.lastFailureAt
      );
    if (
      Number.isFinite(last) &&
      nowMs - last >=
        QUIET_RESET_MS
    ) {
      return null;
    }
    return record;
  }

  private recordFailure(
    loginTag: Buffer,
    current:
      AuthRateLimitRecord | null,
    nowMs: number
  ): string | undefined {
    const failures =
      (current
        ?.consecutiveFailures ??
        0) + 1;
    const delay =
      delayForFailures(failures);
    const lastFailureAt =
      new Date(
        nowMs
      ).toISOString();
    const retryAfter =
      delay > 0
        ? new Date(
            nowMs + delay
          ).toISOString()
        : undefined;

    this.store.setRateLimit(
      loginTag,
      {
        consecutiveFailures:
          failures,
        lastFailureAt,
        ...(retryAfter
          ? { retryAfter }
          : {})
      }
    );
    return retryAfter;
  }

  private async deriveKey(
    password: string,
    salt: Buffer,
    policy: AuthKdfPolicy
  ): Promise<Buffer> {
    try {
      return await this.kdfExecutor
        .derive(
          password,
          salt,
          policy
        );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message ===
          "AUTH_KDF_BUSY"
      ) {
        throw new AuthError(
          "AUTH_BUSY",
          503
        );
      }
      throw error;
    }
  }

  private async upgradeEnvelope(
    user: StoredLocalUser,
    password: string,
    userMasterKey: Buffer,
    nowIso: string
  ): Promise<void> {
    const salt =
      randomKdfSalt();
    const key =
      await this.deriveKey(
        password,
        salt,
        this.kdf
      );
    try {
      const keyVersion =
        user.umkKeyVersion + 1;
      const envelope =
        encryptUserMasterKey(
          key,
          userMasterKey,
          {
            userId:
              user.userId,
            normalizedLoginName:
              user
                .normalizedLoginName,
            keyVersion
          }
        );
      this.store
        .updatePasswordEnvelope({
          userId: user.userId,
          updatedAt: nowIso,
          kdf: this.kdf,
          kdfSalt: salt,
          nonce:
            envelope.nonce,
          ciphertext:
            envelope.ciphertext,
          tag: envelope.tag,
          keyVersion
        });
    } finally {
      key.fill(0);
    }
  }
}
