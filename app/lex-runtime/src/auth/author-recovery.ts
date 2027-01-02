import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes } from "node:crypto";
import { AUTHOR_PUBLIC_KEY } from "./author-recovery-key.js";

/**
 * Password reset with the author's help, for a user who has lost both the password and the recovery code.
 *
 * The author never gets the user's key: it is wrapped here with a key made of two secrets, one sealed to the author's
 * public key and one that stays in this database. The author's tool (app/tools/reset-hasla.html, used offline) opens
 * the sealed one and seals it again to a key made for this single request; the answer works only for that request and
 * only sets a new password. P-256, HKDF-SHA256 and AES-256-GCM: what the browser's WebCrypto has as well.
 */
const CURVE = "prime256v1";
const REQUEST_PREFIX = "LMRA1-";
const ANSWER_PREFIX = "LMRO1-";
export const AUTHOR_REQUEST_TTL_MS = 72 * 60 * 60_000;

export type AuthorKey = { keyId: string; publicKey: Buffer };

/** keyId: the first 16 hex characters of the public key's SHA-256. */
export function authorKeyFrom(publicKey: string): AuthorKey | null {
  const bytes = Buffer.from(publicKey.trim(), "base64url");
  if (bytes.length !== 65 || bytes[0] !== 4) return null;
  try {
    const probe = createECDH(CURVE);
    probe.generateKeys();
    probe.computeSecret(bytes);
  } catch {
    return null;
  }
  return { keyId: createHash("sha256").update(bytes).digest("hex").slice(0, 16), publicKey: bytes };
}

/** The author's public key shipped with the application; while it is empty the feature is off. */
export function shippedAuthorKey(): AuthorKey | null {
  return AUTHOR_PUBLIC_KEY ? authorKeyFrom(AUTHOR_PUBLIC_KEY) : null;
}

function sealKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeral, recipient]), purpose, 32));
}

/** ephemeral public key (65) + nonce (12) + ciphertext + tag (16). */
export function seal(recipient: Buffer, value: Buffer, purpose: string): Buffer {
  const own = createECDH(CURVE);
  const ephemeral = own.generateKeys();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", sealKey(own.computeSecret(recipient), ephemeral, recipient, purpose), nonce);
  return Buffer.concat([ephemeral, nonce, cipher.update(value), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(privateKey: Buffer, sealed: Buffer, purpose: string): Buffer {
  const own = createECDH(CURVE);
  own.setPrivateKey(privateKey);
  const ephemeral = sealed.subarray(0, 65);
  const decipher = createDecipheriv("aes-256-gcm", sealKey(own.computeSecret(ephemeral), ephemeral, own.getPublicKey(), purpose), sealed.subarray(65, 77));
  decipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([decipher.update(sealed.subarray(77, -16)), decipher.final()]);
}

export const ESCROW_PURPOSE = "lex-author-escrow-v1";
export const ANSWER_PURPOSE = "lex-author-answer-v1";

export type AuthorEnvelope = { keyId: string; sealedSecret: Buffer; localSecret: Buffer; nonce: Buffer; ciphertext: Buffer; tag: Buffer };

function wrapKey(secret: Buffer, localSecret: Buffer, userId: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.concat([secret, localSecret]), Buffer.from(userId, "utf8"), "lex-author-umk-v1", 32));
}

export function makeAuthorEnvelope(author: AuthorKey, userId: string, userMasterKey: Buffer): AuthorEnvelope {
  const secret = randomBytes(32);
  const localSecret = randomBytes(32);
  const nonce = randomBytes(12);
  const key = wrapKey(secret, localSecret, userId);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(userId, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(userMasterKey), cipher.final()]);
    return { keyId: author.keyId, sealedSecret: seal(author.publicKey, secret, ESCROW_PURPOSE), localSecret, nonce, ciphertext, tag: cipher.getAuthTag() };
  } finally {
    secret.fill(0);
    key.fill(0);
  }
}

/** The text the user passes to the author, with the private half kept for the answer; check: read out over the phone. */
export function makeAuthorRequest(envelope: AuthorEnvelope, openKey: Buffer | null = null): { text: string; check: string; privateKey: Buffer } {
  const own = createECDH(CURVE);
  // An open request is shown again, not replaced: asking twice does not spoil the author's answer on its way.
  if (openKey) own.setPrivateKey(openKey);
  else own.generateKeys();
  const publicKey = own.getPublicKey();
  const body = Buffer.concat([Buffer.from(envelope.keyId, "hex"), publicKey, envelope.sealedSecret]);
  return { text: REQUEST_PREFIX + body.toString("base64url"), check: requestCheck(body), privateKey: own.getPrivateKey() };
}

export function requestCheck(body: Buffer): string {
  const digits = createHash("sha256").update(body).digest().readUInt32BE(0) % 1_000_000;
  return String(digits).padStart(6, "0").replace(/^(\d{3})/u, "$1 ");
}

/** The user's master key from the author's answer; any other answer throws. */
export function openAuthorAnswer(answer: string, requestPrivateKey: Buffer, envelope: AuthorEnvelope, userId: string): Buffer {
  const text = answer.replace(/\s+/gu, "");
  if (!text.startsWith(ANSWER_PREFIX)) throw new Error("AUTHOR_ANSWER_FORMAT");
  const secret = unseal(requestPrivateKey, Buffer.from(text.slice(ANSWER_PREFIX.length), "base64url"), ANSWER_PURPOSE);
  const key = wrapKey(secret, envelope.localSecret, userId);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, envelope.nonce);
    decipher.setAAD(Buffer.from(userId, "utf8"));
    decipher.setAuthTag(envelope.tag);
    return Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]);
  } finally {
    secret.fill(0);
    key.fill(0);
  }
}

const ENVELOPE_PARTS = ["sealedSecret", "localSecret", "nonce", "ciphertext", "tag"] as const;

export function writeAuthorEnvelope(envelope: AuthorEnvelope): string {
  return JSON.stringify({ keyId: envelope.keyId, ...Object.fromEntries(ENVELOPE_PARTS.map((part) => [part, envelope[part].toString("base64url")])) });
}

export function readAuthorEnvelope(text: string): AuthorEnvelope | null {
  try {
    const value = JSON.parse(text) as Record<string, string>;
    if (typeof value.keyId !== "string" || ENVELOPE_PARTS.some((part) => typeof value[part] !== "string")) return null;
    return { keyId: value.keyId, ...(Object.fromEntries(ENVELOPE_PARTS.map((part) => [part, Buffer.from(value[part]!, "base64url")])) as Omit<AuthorEnvelope, "keyId">) };
  } catch {
    return null;
  }
}
