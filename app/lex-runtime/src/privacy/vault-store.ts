import {
  PERSON_CASES,
  type PersonEntity
} from "./person-morphology.js";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes
} from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { open, rename, rm } from "../locked-file.js";
import os from "node:os";
import path from "node:path";
import {
  PseudonymizationVault,
  type PseudonymizationVaultSnapshot
} from "./pseudonymizer.js";

const MAGIC =
  Buffer.from("LMV1", "ascii");
const SCHEMA_VERSION = 1;
const CIPHER_SUITE = 1;
const GCM_TAG_BYTES = 16;
const NONCE_BYTES = 12;
const HEADER_BYTES =
  4 + 2 + 2 + 4 + 8 + 2 + 4 + 8;

export type PrivacyVaultPayloadV1 = {
  schemaVersion: 1;
  caseId: string;
  generation: number;
  documents: Record<
    string,
    PseudonymizationVaultSnapshot
  >;
  // One key for the whole case: every member document uses its tokens, so
  // a person has one symbol in all of the case's documents.
  shared?: {
    snapshot: PseudonymizationVaultSnapshot;
    members: string[];
    // Tokens of names first met in the case's chat (no document holds them): kept when a document goes.
    chat?: string[];
  };
};

export type PrivacyVaultMeta = {
  schemaVersion: 1;
  cipherSuite:
    "AES-256-GCM";
  generation: number;
  keyVersion: number;
  encryptedBytes: number;
  ciphertextSha256: string;
  modifiedAt: string;
};

export type EncryptedPrivacyVaultStoreOptions = {
  rootDir?: string;
};

function defaultRootDir(): string {
  return path.resolve(
    process.env.LEX_DATA_DIR ??
      path.join(
        os.homedir(),
        ".lex-machina",
        "data"
      )
  );
}

function validCaseId(
  value: string
): boolean {
  return /^case_[a-f0-9]{32}$/
    .test(value);
}

function validDocumentId(
  value: string
): boolean {
  return /^doc_[a-f0-9]{24}$/
    .test(value);
}

function assertCaseKey(
  key: Buffer
): void {
  if (key.byteLength !== 32) {
    throw new Error(
      "INVALID_CASE_DATA_KEY"
    );
  }
}

function derivePrivacyVaultKey(
  caseDataKey: Buffer,
  caseId: string
): Buffer {
  assertCaseKey(caseDataKey);
  return Buffer.from(
    hkdfSync(
      "sha256",
      caseDataKey,
      Buffer.from(
        caseId,
        "utf8"
      ),
      Buffer.from(
        "lex/privacy-vault/v1",
        "utf8"
      ),
      32
    )
  );
}

export function privacyVaultDeanonymizationKeyBinding(
  args: {
    caseId: string;
    caseDataKey:
      Buffer;
    keyVersion:
      number;
  }
): string {
  if (
    !validCaseId(
      args.caseId
    )
  ) {
    throw new Error(
      "INVALID_CASE_ID"
    );
  }
  if (
    !Number.isInteger(
      args.keyVersion
    ) ||
    args.keyVersion < 1
  ) {
    throw new Error(
      "INVALID_VAULT_KEY_VERSION"
    );
  }

  const key =
    derivePrivacyVaultKey(
      args.caseDataKey,
      args.caseId
    );
  try {
    return createHmac(
      "sha256",
      key
    )
      .update(
        JSON.stringify({
          purpose:
            "lex/privacy-vault/deanonymization-binding/v1",
          caseId:
            args.caseId,
          keyVersion:
            args.keyVersion
        }),
        "utf8"
      )
      .digest(
        "hex"
      );
  } finally {
    key.fill(0);
  }
}

function canonicalSnapshot(
  snapshot:
    PseudonymizationVaultSnapshot
): PseudonymizationVaultSnapshot {
  const counters:
    PseudonymizationVaultSnapshot[
      "counters"
    ] = {};
  for (
    const key
    of Object.keys(
      snapshot.counters
    ).sort()
  ) {
    const kind =
      key as keyof typeof snapshot.counters;
    const value =
      snapshot.counters[kind];
    if (
      value !== undefined
    ) {
      counters[kind] =
        value;
    }
  }

  return {
    counters,
    tokens:
      [...snapshot.tokens]
        .sort((a, b) =>
          a.token.localeCompare(
            b.token,
            "en"
          )
        )
        .map((item) => ({
          token: item.token,
          kind: item.kind,
          value: item.value,
          createdAt:
            item.createdAt,
          ...(item.entity
            ? {
                entity:
                  canonicalEntity(
                    item.entity
                  )
              }
            : {})
        }))
  };
}

// Person identity and paradigm, in a fixed field order for the canonical payload.
function canonicalEntity(
  entity: PersonEntity
): PersonEntity {
  const forms = {} as PersonEntity["forms"];
  for (const personCase of PERSON_CASES) {
    const form = entity.forms[personCase];
    forms[personCase] = {
      text: String(form.text),
      source: String(form.source),
      confidence: Number(form.confidence)
    };
  }
  return {
    canonical: String(entity.canonical),
    gender:
      entity.gender === "f" || entity.gender === "m3" || entity.gender === "n"
        ? entity.gender
        : "m1",
    genderAlternatives: [...entity.genderAlternatives].map(String),
    status: entity.status,
    forms,
    warnings: [...entity.warnings].map(String),
    // Only when set: keys written before these fields keep their exact bytes.
    ...(entity.number === "pl" ? { number: "pl" as const } : {}),
    ...(entity.type === "organization" ? { type: "organization" as const } : {}),
    ...(typeof entity.legalForm === "string" && entity.legalForm ? { legalForm: String(entity.legalForm).slice(0, 60) } : {})
  };
}

function canonicalPayload(
  payload:
    PrivacyVaultPayloadV1
): PrivacyVaultPayloadV1 {
  const documents:
    PrivacyVaultPayloadV1[
      "documents"
    ] = {};
  for (
    const documentId
    of Object.keys(
      payload.documents
    ).sort()
  ) {
    documents[documentId] =
      canonicalSnapshot(
        payload.documents[
          documentId
        ]!
      );
  }
  return {
    schemaVersion: 1,
    caseId:
      payload.caseId,
    generation:
      payload.generation,
    documents,
    ...(payload.shared
      ? {
          shared: {
            snapshot: canonicalSnapshot(payload.shared.snapshot),
            members: [...new Set(payload.shared.members)].sort(),
            ...(payload.shared.chat?.length ? { chat: [...new Set(payload.shared.chat)].sort() } : {})
          }
        }
      : {})
  };
}

function aadBytes(args: {
  caseId: string;
  generation: number;
  keyVersion: number;
}): Buffer {
  return Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      caseId: args.caseId,
      generation:
        args.generation,
      keyVersion:
        args.keyVersion
    }),
    "utf8"
  );
}

function encodeEnvelope(args: {
  caseId: string;
  payload:
    PrivacyVaultPayloadV1;
  caseDataKey: Buffer;
  keyVersion: number;
}): Buffer {
  if (
    !Number.isInteger(
      args.keyVersion
    ) ||
    args.keyVersion < 1
  ) {
    throw new Error(
      "INVALID_VAULT_KEY_VERSION"
    );
  }

  const payload =
    canonicalPayload(
      args.payload
    );
  const plaintext =
    Buffer.from(
      JSON.stringify(
        payload
      ),
      "utf8"
    );
  const aad = aadBytes({
    caseId: args.caseId,
    generation:
      payload.generation,
    keyVersion:
      args.keyVersion
  });
  const nonce =
    randomBytes(
      NONCE_BYTES
    );
  const key =
    derivePrivacyVaultKey(
      args.caseDataKey,
      args.caseId
    );

  try {
    const cipher =
      createCipheriv(
        "aes-256-gcm",
        key,
        nonce
      );
    cipher.setAAD(aad);
    const ciphertext =
      Buffer.concat([
        cipher.update(
          plaintext
        ),
        cipher.final()
      ]);
    const tag =
      cipher.getAuthTag();

    const header =
      Buffer.alloc(
        HEADER_BYTES
      );
    let offset = 0;
    MAGIC.copy(
      header,
      offset
    );
    offset += 4;
    header.writeUInt16BE(
      SCHEMA_VERSION,
      offset
    );
    offset += 2;
    header.writeUInt16BE(
      CIPHER_SUITE,
      offset
    );
    offset += 2;
    header.writeUInt32BE(
      args.keyVersion,
      offset
    );
    offset += 4;
    header.writeBigUInt64BE(
      BigInt(
        payload.generation
      ),
      offset
    );
    offset += 8;
    header.writeUInt16BE(
      nonce.byteLength,
      offset
    );
    offset += 2;
    header.writeUInt32BE(
      aad.byteLength,
      offset
    );
    offset += 4;
    header.writeBigUInt64BE(
      BigInt(
        ciphertext.byteLength
      ),
      offset
    );

    return Buffer.concat([
      header,
      nonce,
      aad,
      ciphertext,
      tag
    ]);
  } finally {
    key.fill(0);
    plaintext.fill(0);
  }
}

function decodeEnvelope(args: {
  data: Buffer;
  caseId: string;
  caseDataKey: Buffer;
  expectedKeyVersion: number;
}): PrivacyVaultPayloadV1 {
  const data = args.data;
  if (
    data.byteLength <
      HEADER_BYTES +
        NONCE_BYTES +
        GCM_TAG_BYTES
  ) {
    throw new Error(
      "PRIVACY_VAULT_TRUNCATED"
    );
  }

  let offset = 0;
  if (
    !data.subarray(
      0,
      4
    ).equals(MAGIC)
  ) {
    throw new Error(
      "PRIVACY_VAULT_MAGIC_INVALID"
    );
  }
  offset += 4;

  const schema =
    data.readUInt16BE(
      offset
    );
  offset += 2;
  const suite =
    data.readUInt16BE(
      offset
    );
  offset += 2;
  const keyVersion =
    data.readUInt32BE(
      offset
    );
  offset += 4;
  const generationBig =
    data.readBigUInt64BE(
      offset
    );
  offset += 8;
  const nonceLength =
    data.readUInt16BE(
      offset
    );
  offset += 2;
  const aadLength =
    data.readUInt32BE(
      offset
    );
  offset += 4;
  const ciphertextLengthBig =
    data.readBigUInt64BE(
      offset
    );
  offset += 8;

  if (
    schema !==
      SCHEMA_VERSION ||
    suite !==
      CIPHER_SUITE ||
    keyVersion !==
      args.expectedKeyVersion ||
    nonceLength !==
      NONCE_BYTES ||
    generationBig >
      BigInt(
        Number.MAX_SAFE_INTEGER
      ) ||
    ciphertextLengthBig >
      BigInt(
        Number.MAX_SAFE_INTEGER
      )
  ) {
    throw new Error(
      "PRIVACY_VAULT_HEADER_INVALID"
    );
  }

  const generation =
    Number(
      generationBig
    );
  const ciphertextLength =
    Number(
      ciphertextLengthBig
    );
  const expectedLength =
    HEADER_BYTES +
    nonceLength +
    aadLength +
    ciphertextLength +
    GCM_TAG_BYTES;

  if (
    data.byteLength !==
      expectedLength
  ) {
    throw new Error(
      "PRIVACY_VAULT_LENGTH_INVALID"
    );
  }

  const nonce =
    data.subarray(
      offset,
      offset + nonceLength
    );
  offset += nonceLength;
  const aad =
    data.subarray(
      offset,
      offset + aadLength
    );
  offset += aadLength;
  const ciphertext =
    data.subarray(
      offset,
      offset +
        ciphertextLength
    );
  offset +=
    ciphertextLength;
  const tag =
    data.subarray(
      offset,
      offset +
        GCM_TAG_BYTES
    );

  const expectedAad =
    aadBytes({
      caseId: args.caseId,
      generation,
      keyVersion
    });
  if (
    !aad.equals(
      expectedAad
    )
  ) {
    throw new Error(
      "PRIVACY_VAULT_AAD_INVALID"
    );
  }

  const key =
    derivePrivacyVaultKey(
      args.caseDataKey,
      args.caseId
    );
  let plaintext:
    Buffer | undefined;
  try {
    const decipher =
      createDecipheriv(
        "aes-256-gcm",
        key,
        nonce
      );
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    plaintext =
      Buffer.concat([
        decipher.update(
          ciphertext
        ),
        decipher.final()
      ]);
    const parsed =
      JSON.parse(
        plaintext.toString(
          "utf8"
        )
      ) as
        PrivacyVaultPayloadV1;

    if (
      parsed.schemaVersion !==
        1 ||
      parsed.caseId !==
        args.caseId ||
      parsed.generation !==
        generation ||
      !parsed.documents ||
      typeof parsed.documents !==
        "object" ||
      Array.isArray(
        parsed.documents
      )
    ) {
      throw new Error(
        "PRIVACY_VAULT_PAYLOAD_INVALID"
      );
    }

    for (
      const [
        documentId,
        snapshot
      ] of Object.entries(
        parsed.documents
      )
    ) {
      if (
        !validDocumentId(
          documentId
        ) ||
        !snapshot ||
        typeof snapshot !==
          "object" ||
        !Array.isArray(
          snapshot.tokens
        )
      ) {
        throw new Error(
          "PRIVACY_VAULT_PAYLOAD_INVALID"
        );
      }
      new PseudonymizationVault(
        snapshot
      );
    }

    if (parsed.shared !== undefined) {
      if (
        !parsed.shared ||
        typeof parsed.shared !== "object" ||
        !Array.isArray(parsed.shared.members) ||
        parsed.shared.members.some((id) => typeof id !== "string" || !validDocumentId(id)) ||
        !parsed.shared.snapshot ||
        !Array.isArray(parsed.shared.snapshot.tokens) ||
        (parsed.shared.chat !== undefined && (!Array.isArray(parsed.shared.chat) || parsed.shared.chat.some((token) => typeof token !== "string" || !/^\[PII:[A-Z_]+:\d{4}\]$/u.test(token))))
      ) {
        throw new Error("PRIVACY_VAULT_PAYLOAD_INVALID");
      }
      new PseudonymizationVault(parsed.shared.snapshot);
    }

    return canonicalPayload(
      parsed
    );
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith(
        "PRIVACY_VAULT_"
      )
    ) {
      throw error;
    }
    throw new Error(
      "PRIVACY_VAULT_AUTHENTICATION_FAILED"
    );
  } finally {
    key.fill(0);
    plaintext?.fill(0);
  }
}

/**
 * Wpisy klucza, których token ([PII:RODZAJ:NNNN], także z przypadkiem
 * [PII:RODZAJ:NNNN|DOP]) występuje w którymś z tekstów. Liczniki zostają,
 * więc usunięty numer nie trafi do innej osoby.
 */
export function pruneSnapshot(
  snapshot: PseudonymizationVaultSnapshot,
  texts: string[]
): PseudonymizationVaultSnapshot {
  const used = new Set<string>();
  for (const text of texts) {
    // "[PII:PERSON:0004\|NOM]": a token in a Markdown table cell has its "|" escaped; dropped from the
    // key it stayed a symbol in the answer (X P 19/26: names in tables shown as symbols).
    for (const match of text.matchAll(/\[PII:[A-Z_]+:\d{4}(?=\\?[\]|])/g)) used.add(match[0]);
  }
  return {
    counters: { ...snapshot.counters },
    tokens: snapshot.tokens.filter((token) => used.has(token.token.replace(/\]$/, "")))
  };
}

// One write queue per case directory for the whole process: two store instances over the same
// root (a route and a document job) must not interleave their vault/meta renames.
const VAULT_QUEUES = new Map<string, Promise<void>>();

export class EncryptedPrivacyVaultStore {
  readonly rootDir: string;
  private readonly queues = VAULT_QUEUES;

  constructor(
    options:
      EncryptedPrivacyVaultStoreOptions = {}
  ) {
    this.rootDir =
      path.resolve(
        options.rootDir ??
          defaultRootDir()
      );
  }

  private privacyDir(
    caseId: string
  ): string {
    if (
      !validCaseId(
        caseId
      )
    ) {
      throw new Error(
        "INVALID_CASE_ID"
      );
    }
    const target =
      path.resolve(
        this.rootDir,
        "cases",
        caseId,
        "private",
        "privacy"
      );
    const base =
      path.resolve(
        this.rootDir,
        "cases",
        caseId
      ) + path.sep;
    if (
      !target.startsWith(
        base
      )
    ) {
      throw new Error(
        "PRIVACY_VAULT_PATH_ESCAPE"
      );
    }
    return target;
  }

  private vaultPath(
    caseId: string
  ): string {
    return path.join(
      this.privacyDir(
        caseId
      ),
      "vault.lmv"
    );
  }

  private async withCaseQueue<T>(
    caseId: string,
    operation:
      () => Promise<T>
  ): Promise<T> {
    const queueKey = this.vaultPath(caseId);
    const previous =
      this.queues.get(
        queueKey
      ) ??
      Promise.resolve();
    let release:
      (() => void) |
      undefined;
    const current =
      new Promise<void>(
        (resolve) => {
          release = resolve;
        }
      );
    const chain =
      previous.then(
        () => current
      );
    this.queues.set(
      queueKey,
      chain
    );

    await previous;
    try {
      return await operation();
    } finally {
      release?.();
      if (
        this.queues.get(
          queueKey
        ) === chain
      ) {
        this.queues.delete(
          queueKey
        );
      }
    }
  }

  private async readPayload(
    caseId: string,
    caseDataKey: Buffer,
    keyVersion: number
  ): Promise<
    PrivacyVaultPayloadV1
  > {
    let data: Buffer;
    try {
      data = await readFile(
        this.vaultPath(
          caseId
        )
      );
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return {
          schemaVersion: 1,
          caseId,
          generation: 0,
          documents: {}
        };
      }
      throw error;
    }

    let payload =
      decodeEnvelope({
        data,
        caseId,
        caseDataKey,
        expectedKeyVersion:
          keyVersion
      });

    let meta:
      PrivacyVaultMeta;
    try {
      meta = JSON.parse(
        await readFile(
          path.join(
            this.privacyDir(
              caseId
            ),
            "vault-meta.json"
          ),
          "utf8"
        )
      ) as PrivacyVaultMeta;
    } catch {
      throw new Error(
        "PRIVACY_VAULT_META_MISSING_OR_INVALID"
      );
    }

    const matches = (candidate: PrivacyVaultMeta, bytes: Buffer, generation: number) =>
      candidate.schemaVersion === 1 &&
      candidate.cipherSuite === "AES-256-GCM" &&
      candidate.generation === generation &&
      candidate.keyVersion === keyVersion &&
      candidate.encryptedBytes === bytes.byteLength &&
      candidate.ciphertextSha256 === createHash("sha256").update(bytes).digest("hex");
    // A save renames the vault, then its meta. A read outside the case's queue (getGeneration,
    // loadDocumentVault, sharedState) between the two saw the new vault with the old meta: with several
    // files of a case processed at once the approval of a file failed with PRIVACY_VAULT_META_MISMATCH
    // (user 2026-12-14). Read again, a moment later, before calling it a mismatch.
    for (let attempt = 0; attempt < 4 && !matches(meta, data, payload.generation); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
      try {
        data = await readFile(this.vaultPath(caseId));
        payload = decodeEnvelope({ data, caseId, caseDataKey, expectedKeyVersion: keyVersion });
        meta = JSON.parse(await readFile(path.join(this.privacyDir(caseId), "vault-meta.json"), "utf8")) as PrivacyVaultMeta;
      } catch {
        // a file between its partial and its rename: the next attempt reads it
      }
    }
    if (!matches(meta, data, payload.generation)) {
      // The application stopped between the two renames: the vault one generation ahead of its meta.
      // The vault authenticated with the case's key (AES-GCM) and is newer, so it is no rollback:
      // the meta is written again for it. Any other difference (an older vault, another key) stays an error.
      const interruptedSave =
        meta.schemaVersion === 1 &&
        meta.cipherSuite === "AES-256-GCM" &&
        meta.keyVersion === keyVersion &&
        payload.generation === meta.generation + 1;
      if (!interruptedSave) {
        throw new Error(
          "PRIVACY_VAULT_META_MISMATCH"
        );
      }
      await this.writeMeta(caseId, data, payload.generation, keyVersion, `.repair-${process.pid}-${Date.now()}`);
    }

    return payload;
  }

  private async writeMeta(caseId: string, data: Buffer, generation: number, keyVersion: number, suffix = ".partial"): Promise<void> {
    const meta: PrivacyVaultMeta = {
      schemaVersion: 1,
      cipherSuite: "AES-256-GCM",
      generation,
      keyVersion,
      encryptedBytes: data.byteLength,
      ciphertextSha256: createHash("sha256").update(data).digest("hex"),
      modifiedAt: new Date().toISOString()
    };
    const metaPath = path.join(this.privacyDir(caseId), "vault-meta.json");
    const metaPartial = metaPath + suffix;
    await rm(metaPartial, { force: true });
    const metaHandle = await open(metaPartial, "wx", 0o600);
    try {
      await metaHandle.writeFile(JSON.stringify(meta, null, 2), { encoding: "utf8" });
      await metaHandle.sync();
    } finally {
      await metaHandle.close();
    }
    await rename(metaPartial, metaPath);
  }

  private async writePayload(
    caseId: string,
    caseDataKey: Buffer,
    keyVersion: number,
    payload:
      PrivacyVaultPayloadV1
  ): Promise<void> {
    const dir =
      this.privacyDir(
        caseId
      );
    await mkdir(
      dir,
      {
        recursive: true,
        mode: 0o700
      }
    );

    const data =
      encodeEnvelope({
        caseId,
        payload,
        caseDataKey,
        keyVersion
      });
    const finalPath =
      this.vaultPath(
        caseId
      );
    const partialPath =
      finalPath + ".partial";
    await rm(
      partialPath,
      { force: true }
    );

    const handle =
      await open(
        partialPath,
        "wx",
        0o600
      );
    try {
      await handle.writeFile(
        data
      );
      await handle.sync();
    } finally {
      await handle.close();
    }

    const verify =
      decodeEnvelope({
        data:
          await readFile(
            partialPath
          ),
        caseId,
        caseDataKey,
        expectedKeyVersion:
          keyVersion
      });
    if (
      verify.generation !==
        payload.generation
    ) {
      throw new Error(
        "PRIVACY_VAULT_VERIFY_FAILED"
      );
    }

    await rename(
      partialPath,
      finalPath
    );

    const meta:
      PrivacyVaultMeta = {
        schemaVersion: 1,
        cipherSuite:
          "AES-256-GCM",
        generation:
          payload.generation,
        keyVersion,
        encryptedBytes:
          data.byteLength,
        ciphertextSha256:
          createHash("sha256")
            .update(data)
            .digest("hex"),
        modifiedAt:
          new Date()
            .toISOString()
      };
    const metaPath =
      path.join(
        dir,
        "vault-meta.json"
      );
    const metaPartial =
      metaPath + ".partial";
    await rm(
      metaPartial,
      { force: true }
    );
    const metaHandle =
      await open(
        metaPartial,
        "wx",
        0o600
      );
    try {
      await metaHandle.writeFile(
        JSON.stringify(
          meta,
          null,
          2
        ),
        {
          encoding: "utf8"
        }
      );
      await metaHandle.sync();
    } finally {
      await metaHandle.close();
    }
    await rename(
      metaPartial,
      metaPath
    );
  }

  async getGeneration(args: {
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
  }): Promise<number> {
    const payload =
      await this.readPayload(
        args.caseId,
        args.caseDataKey,
        args.keyVersion
      );
    return payload.generation;
  }

  async loadDocumentVault(args: {
    caseId: string;
    documentId: string;
    caseDataKey: Buffer;
    keyVersion: number;
  }): Promise<
    PseudonymizationVault
  > {
    if (
      !validDocumentId(
        args.documentId
      )
    ) {
      throw new Error(
        "INVALID_DOCUMENT_ID"
      );
    }
    const payload =
      await this.readPayload(
        args.caseId,
        args.caseDataKey,
        args.keyVersion
      );
    const snapshot =
      payload.documents[
        args.documentId
      ];
    return new PseudonymizationVault(
      snapshot
    );
  }

  async saveDocumentVault(args: {
    caseId: string;
    documentId: string;
    vault:
      PseudonymizationVault;
    caseDataKey: Buffer;
    keyVersion: number;
  }): Promise<number> {
    if (
      !validDocumentId(
        args.documentId
      )
    ) {
      throw new Error(
        "INVALID_DOCUMENT_ID"
      );
    }
    return await this.withCaseQueue(
      args.caseId,
      async () => {
        const payload =
          await this.readPayload(
            args.caseId,
            args.caseDataKey,
            args.keyVersion
          );
        const next:
          PrivacyVaultPayloadV1 = {
            ...payload,
            generation:
              payload.generation +
              1,
            documents: {
              ...payload.documents,
              [args.documentId]:
                args.vault
                  .snapshot()
            }
          };
        await this.writePayload(
          args.caseId,
          args.caseDataKey,
          args.keyVersion,
          next
        );
        return next.generation;
      }
    );
  }

  /** The case's shared key and its member documents (null before the first one). */
  async sharedState(args: {
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
  }): Promise<{ snapshot: PseudonymizationVaultSnapshot; members: Set<string> } | null> {
    const payload = await this.readPayload(args.caseId, args.caseDataKey, args.keyVersion);
    return payload.shared
      ? { snapshot: payload.shared.snapshot, members: new Set(payload.shared.members) }
      : null;
  }

  /** Documents that use the case's shared key. */
  async sharedMembers(args: {
    caseId: string;
    caseDataKey: Buffer;
    keyVersion: number;
  }): Promise<Set<string>> {
    const payload = await this.readPayload(args.caseId, args.caseDataKey, args.keyVersion);
    return new Set(payload.shared?.members ?? []);
  }

  /**
   * Runs an operation on the case's shared key under the case lock (no two
   * documents can hand out the same new token), then saves it and copies it
   * to every member document's key, so each document key stays complete.
   * Nothing is written when the operation fails.
   */
  async withSharedVault<T>(
    args: {
      caseId: string;
      caseDataKey: Buffer;
      keyVersion: number;
    },
    member: string | null,
    operation: (vault: PseudonymizationVault, members: ReadonlySet<string>, chat: Set<string>) => Promise<T>
  ): Promise<T> {
    if (member !== null && !validDocumentId(member)) {
      throw new Error("INVALID_DOCUMENT_ID");
    }
    return await this.withCaseQueue(args.caseId, async () => {
      const payload = await this.readPayload(args.caseId, args.caseDataKey, args.keyVersion);
      const vault = new PseudonymizationVault(payload.shared?.snapshot);
      const members = new Set(payload.shared?.members ?? []);
      const chat = new Set(payload.shared?.chat ?? []);
      const result = await operation(vault, members, chat);
      if (member !== null) members.add(member);
      const snapshot = vault.snapshot();
      const documents = { ...payload.documents };
      for (const id of members) documents[id] = snapshot;
      await this.writePayload(args.caseId, args.caseDataKey, args.keyVersion, {
        ...payload,
        generation: payload.generation + 1,
        documents,
        shared: { snapshot, members: [...members].sort(), ...(chat.size ? { chat: [...chat].sort() } : {}) }
      });
      return result;
    });
  }

  /**
   * Usuwa klucz dokumentu. Wspólny klucz sprawy traci wpisy, których nie
   * używa już żaden z pozostałych dokumentów (prawo do usunięcia danych):
   * `remainingText` zwraca zanonimizowany tekst pozostałych członków, a gdy
   * któregoś nie da się odczytać (null), wspólny klucz zostaje bez zmian.
   * Bez członków wspólny klucz znika w całości.
   */
  async deleteDocumentVault(args: {
    caseId: string;
    documentId: string;
    caseDataKey: Buffer;
    keyVersion: number;
    remainingText?: (documentIds: string[]) => Promise<string[] | null>;
  }): Promise<boolean> {
    if (
      !validDocumentId(
        args.documentId
      )
    ) {
      throw new Error(
        "INVALID_DOCUMENT_ID"
      );
    }
    return await this.withCaseQueue(
      args.caseId,
      async () => {
        const payload =
          await this.readPayload(
            args.caseId,
            args.caseDataKey,
            args.keyVersion
          );
        if (
          payload.documents[
            args.documentId
          ] === undefined
        ) {
          return false;
        }
        const documents = {
          ...payload.documents
        };
        delete documents[
          args.documentId
        ];
        const { shared: _shared, ...rest } = payload;
        let shared = payload.shared;
        if (shared) {
          const members = shared.members.filter((id) => id !== args.documentId);
          let snapshot = shared.snapshot;
          const chat = shared.chat ?? [];
          if (members.length > 0 && args.remainingText) {
            const texts = await args.remainingText(members);
            if (texts) snapshot = pruneSnapshot(snapshot, [...texts, chat.join(" ")]);
          } else if (members.length === 0 && chat.length > 0) {
            snapshot = pruneSnapshot(snapshot, [chat.join(" ")]);
          }
          for (const id of members) {
            if (documents[id] !== undefined) documents[id] = snapshot;
          }
          shared = members.length > 0 || chat.length > 0 ? { snapshot, members, ...(chat.length ? { chat } : {}) } : undefined;
        }
        const next:
          PrivacyVaultPayloadV1 = {
            ...rest,
            generation:
              payload.generation +
              1,
            documents,
            ...(shared ? { shared } : {})
          };
        await this.writePayload(
          args.caseId,
          args.caseDataKey,
          args.keyVersion,
          next
        );
        return true;
      }
    );
  }

  async rekeyCaseVault(args: {
    caseId: string;
    oldCaseDataKey: Buffer;
    oldKeyVersion: number;
    newCaseDataKey: Buffer;
    newKeyVersion: number;
  }): Promise<boolean> {
    return await this.withCaseQueue(
      args.caseId,
      async () => {
        let payload:
          PrivacyVaultPayloadV1;
        try {
          payload =
            await this.readPayload(
              args.caseId,
              args.oldCaseDataKey,
              args.oldKeyVersion
            );
        } catch (error) {
          throw error;
        }

        if (
          payload.generation === 0 &&
          Object.keys(
            payload.documents
          ).length === 0
        ) {
          try {
            await readFile(
              this.vaultPath(
                args.caseId
              )
            );
          } catch (error) {
            if (
              error instanceof Error &&
              "code" in error &&
              error.code ===
                "ENOENT"
            ) {
              return false;
            }
            throw error;
          }
        }

        const next = {
          ...payload,
          generation:
            payload.generation +
            1
        };
        await this.writePayload(
          args.caseId,
          args.newCaseDataKey,
          args.newKeyVersion,
          next
        );
        return true;
      }
    );
  }

  async loadPayloadForTest(
    caseId: string,
    caseDataKey: Buffer,
    keyVersion: number
  ): Promise<
    PrivacyVaultPayloadV1
  > {
    return this.readPayload(
      caseId,
      caseDataKey,
      keyVersion
    );
  }
}
