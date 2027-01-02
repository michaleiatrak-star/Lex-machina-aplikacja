import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { createGunzip, createGzip } from "node:zlib";
import { CURRENT_APPLICATION_VERSION } from "./update-discovery.js";

/**
 * A copy of everything the firm made — cases, documents, letters, accounts, templates, settings — in one file,
 * encrypted with a password, in a folder the administrator chose. What the application can download again (the bases
 * of rulings and of law) is left out. A copy is put back at the next start, before any store opens; what was there is
 * kept in a folder beside it.
 */
const MAGIC = Buffer.from("LEXKOPIA1\n");
const FRAME = 1024 * 1024;
const SCRYPT = { N: 1 << 15, r: 8, p: 3, maxmem: 128 * 1024 * 1024 };
export const BACKUP_EXTENSION = ".lexkopia";
const NAME = /^LexMachina-kopia-\d{4}-\d{2}-\d{2}-\d{6}\.lexkopia$/u;
const STAGED = "restore-ready";
const PARTIAL = "restore-partial";
const REPLACED = "before-restore-";
/** Downloaded again from their sources, or belonging to this computer and this run only. */
const LEFT_OUT = new Set(["case-law-db", "official-texts", "legi", "eli-pdf-text", STAGED, PARTIAL]);
const leftOut = (name: string): boolean => LEFT_OUT.has(name) || name.startsWith(REPLACED) || name.startsWith("backup-work-") || name.startsWith("law-history");

export type BackupSummary = { files: number; bytes: number };
type Header = { version: string; createdAt: string; salt: string; nonce: string; scrypt: { N: number; r: number; p: number } };

export function backupKey(password: string, salt: Buffer): Buffer {
  if (password.length < 12) throw new Error("BACKUP_PASSWORD_TOO_SHORT");
  return scryptSync(password.normalize("NFC"), salt, 32, SCRYPT);
}

function* listed(root: string, relative = ""): Generator<string> {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!relative && leftOut(entry.name)) continue;
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* listed(root, name);
    // A database is copied whole through SQLite; its journal files belong to the running one.
    else if (entry.isFile() && !/\.(?:sqlite-(?:wal|shm|journal)|tmp|part)$/u.test(entry.name)) yield name;
  }
}

const sized = (value: unknown): Buffer => {
  const json = Buffer.from(JSON.stringify(value), "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  return Buffer.concat([length, json]);
};

async function* contents(root: string, work: string, summary: BackupSummary): AsyncGenerator<Buffer> {
  for (const name of listed(root)) {
    let source = path.join(root, name);
    if (name.endsWith(".sqlite")) {
      const copy = path.join(work, `${randomUUID()}.sqlite`);
      const database = new DatabaseSync(source, { readOnly: true });
      try {
        database.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
      } finally {
        database.close();
      }
      source = copy;
    }
    let handle: fs.promises.FileHandle;
    try {
      handle = await fs.promises.open(source, "r");
    } catch (error) {
      // Removed since the folder was read (a case deleted meanwhile).
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    try {
      const { size } = await handle.stat();
      yield sized({ path: name, size });
      for (let left = size; left > 0; ) {
        const { bytesRead, buffer } = await handle.read(Buffer.alloc(Math.min(left, FRAME)), 0, Math.min(left, FRAME));
        if (!bytesRead) throw new Error("BACKUP_FILE_CHANGED");
        left -= bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
      summary.files += 1;
      summary.bytes += size;
    } finally {
      await handle.close();
      if (source.startsWith(work)) fs.rmSync(source, { force: true });
    }
  }
  yield sized({ end: true, files: summary.files, bytes: summary.bytes });
}

const frameNonce = (base: Buffer, counter: number): Buffer => {
  const nonce = Buffer.alloc(12);
  base.copy(nonce, 0, 0, 8);
  nonce.writeUInt32BE(counter, 8);
  return nonce;
};

/** Frames of 1 MiB: each authenticated with its number, the header and whether it is the last one. */
async function* sealed(source: AsyncIterable<Buffer>, key: Buffer, head: Buffer, base: Buffer): AsyncGenerator<Buffer> {
  const bound = createHash("sha256").update(head).digest();
  let counter = 0;
  const frame = (data: Buffer, last: boolean): Buffer => {
    const cipher = createCipheriv("aes-256-gcm", key, frameNonce(base, counter++));
    cipher.setAAD(Buffer.concat([bound, Buffer.from([last ? 1 : 0])]));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    const lead = Buffer.alloc(5);
    lead.writeUInt32BE(body.length);
    lead[4] = last ? 1 : 0;
    return Buffer.concat([lead, body, cipher.getAuthTag()]);
  };
  yield head;
  let held: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    held.push(chunk);
    size += chunk.length;
    while (size > FRAME) {
      const all = Buffer.concat(held);
      yield frame(all.subarray(0, FRAME), false);
      held = [all.subarray(FRAME)];
      size = all.length - FRAME;
    }
  }
  yield frame(Buffer.concat(held), true);
}

/** Reads exactly the asked number of bytes from a stream; null at its end. */
function reader(source: AsyncIterable<Buffer>): (length: number) => Promise<Buffer | null> {
  const iterator = source[Symbol.asyncIterator]();
  let held: Buffer[] = [];
  let size = 0;
  return async (length) => {
    while (size < length) {
      const next = await iterator.next();
      if (next.done) {
        if (!size) return null;
        throw new Error("BACKUP_FILE_DAMAGED");
      }
      held.push(next.value);
      size += next.value.length;
    }
    const all = held.length === 1 ? held[0]! : Buffer.concat(held);
    held = [all.subarray(length)];
    size = all.length - length;
    return all.subarray(0, length);
  };
}

async function readHead(read: (length: number) => Promise<Buffer | null>): Promise<{ header: Header; head: Buffer }> {
  const lead = await read(MAGIC.length + 4).catch(() => null);
  if (!lead || !lead.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("BACKUP_FILE_UNKNOWN");
  const length = lead.readUInt32BE(MAGIC.length);
  const json = length < 4096 ? await read(length) : null;
  if (!json) throw new Error("BACKUP_FILE_UNKNOWN");
  return { header: JSON.parse(json.toString("utf8")) as Header, head: Buffer.concat([lead, json]) };
}

async function* opened(read: (length: number) => Promise<Buffer | null>, key: Buffer, head: Buffer, base: Buffer): AsyncGenerator<Buffer> {
  const bound = createHash("sha256").update(head).digest();
  for (let counter = 0; ; counter++) {
    const lead = await read(5);
    if (!lead) throw new Error("BACKUP_FILE_DAMAGED");
    const length = lead.readUInt32BE(0);
    if (length > FRAME) throw new Error("BACKUP_FILE_DAMAGED");
    const body = await read(length + 16);
    if (!body) throw new Error("BACKUP_FILE_DAMAGED");
    const decipher = createDecipheriv("aes-256-gcm", key, frameNonce(base, counter));
    decipher.setAAD(Buffer.concat([bound, lead.subarray(4)]));
    decipher.setAuthTag(body.subarray(length));
    let data: Buffer;
    try {
      data = Buffer.concat([decipher.update(body.subarray(0, length)), decipher.final()]);
    } catch {
      // The first frame tells a wrong password; a later one a damaged file.
      throw new Error(counter ? "BACKUP_FILE_DAMAGED" : "BACKUP_PASSWORD_WRONG");
    }
    yield data;
    if (lead[4] === 1) {
      if (await read(1)) throw new Error("BACKUP_FILE_DAMAGED");
      return;
    }
  }
}

const stamp = (now: Date): string => {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())}-${part(now.getHours())}${part(now.getMinutes())}${part(now.getSeconds())}`;
};

/** Writes one copy; a failed one leaves nothing under the name. */
export async function writeBackup(root: string, folder: string, key: Buffer, salt: Buffer, now = new Date()): Promise<BackupSummary & { file: string; size: number }> {
  const file = path.join(folder, `LexMachina-kopia-${stamp(now)}${BACKUP_EXTENSION}`);
  const partial = `${file}.part`;
  const work = path.join(root, `backup-work-${randomUUID()}`);
  const summary: BackupSummary = { files: 0, bytes: 0 };
  const nonce = randomBytes(8);
  const header: Header = { version: CURRENT_APPLICATION_VERSION, createdAt: now.toISOString(), salt: salt.toString("base64"), nonce: nonce.toString("base64"), scrypt: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p } };
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  try {
    const gzip = createGzip({ level: 1 });
    const packed = pipeline(Readable.from(contents(root, work, summary)), gzip);
    // Its failure reaches the reader of `gzip` as well: one of the two reports it.
    packed.catch(() => undefined);
    await pipeline(Readable.from(sealed(gzip, key, Buffer.concat([MAGIC, sized(header)]), nonce)), fs.createWriteStream(partial, { mode: 0o600 }));
    await packed;
    await fs.promises.rename(partial, file);
    return { ...summary, file, size: (await fs.promises.stat(file)).size };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(partial, { force: true });
  }
}

const number = (version: string): number[] => version.split(".").map((part) => Number.parseInt(part, 10) || 0);
const newer = (one: string, other: string): boolean => {
  const [a, b] = [number(one), number(other)];
  for (let index = 0; index < 3; index++) if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
  return false;
};

/**
 * Reads a copy whole, checks it, and leaves it ready for the next start (applyPendingRestore). Nothing in use changes
 * here: a wrong password or a damaged file ends before the copy is taken.
 */
export async function prepareRestore(root: string, file: string, password: string): Promise<BackupSummary & { createdAt: string }> {
  const partial = path.join(root, PARTIAL);
  fs.rmSync(partial, { recursive: true, force: true });
  const input = fs.createReadStream(file, { highWaterMark: FRAME });
  try {
    const read = reader(input as AsyncIterable<Buffer>);
    const { header, head } = await readHead(read);
    if (header.scrypt.N !== SCRYPT.N || header.scrypt.r !== SCRYPT.r || header.scrypt.p !== SCRYPT.p) throw new Error("BACKUP_VERSION_NEWER");
    if (newer(header.version, CURRENT_APPLICATION_VERSION)) throw new Error("BACKUP_VERSION_NEWER");
    const key = backupKey(password, Buffer.from(header.salt, "base64"));
    const gunzip = createGunzip();
    let failure: unknown;
    const unpacked = pipeline(Readable.from(opened(read, key, head, Buffer.from(header.nonce, "base64"))), gunzip).catch((error: unknown) => void (failure = error));
    const summary: BackupSummary = { files: 0, bytes: 0 };
    try {
      const take = reader(gunzip as AsyncIterable<Buffer>);
      for (;;) {
        const length = (await take(4))?.readUInt32BE(0);
        const json = length !== undefined && length < 65536 ? await take(length) : null;
        if (!json) throw new Error("BACKUP_FILE_DAMAGED");
        const entry = JSON.parse(json.toString("utf8")) as { path?: string; size?: number; end?: boolean; files?: number; bytes?: number };
        if (entry.end) {
          if (entry.files !== summary.files || entry.bytes !== summary.bytes || (await take(1))) throw new Error("BACKUP_FILE_DAMAGED");
          break;
        }
        const target = path.resolve(partial, String(entry.path));
        if (!target.startsWith(partial + path.sep) || typeof entry.size !== "number" || leftOut(String(entry.path).split("/")[0]!)) throw new Error("BACKUP_FILE_DAMAGED");
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        const output = await fs.promises.open(target, "wx", 0o600);
        try {
          for (let left = entry.size; left > 0; ) {
            const data = await take(Math.min(left, FRAME));
            if (!data) throw new Error("BACKUP_FILE_DAMAGED");
            await output.write(data);
            left -= data.length;
          }
        } finally {
          await output.close();
        }
        summary.files += 1;
        summary.bytes += entry.size;
      }
    } catch (error) {
      gunzip.destroy();
      await unpacked;
      throw failure instanceof Error && failure.message.startsWith("BACKUP_") ? failure : error instanceof Error && error.message.startsWith("BACKUP_") ? error : new Error((error as NodeJS.ErrnoException).code === "ENOSPC" ? "BACKUP_NO_SPACE" : "BACKUP_FILE_DAMAGED");
    }
    await unpacked;
    if (failure) throw failure;
    if (!fs.existsSync(path.join(partial, "auth", "auth.sqlite"))) throw new Error("BACKUP_FILE_DAMAGED");
    const staged = path.join(root, STAGED);
    fs.rmSync(staged, { recursive: true, force: true });
    fs.renameSync(partial, staged);
    return { ...summary, createdAt: header.createdAt };
  } finally {
    input.destroy();
    fs.rmSync(partial, { recursive: true, force: true });
  }
}

export const pendingRestore = (root: string): boolean => fs.existsSync(path.join(root, STAGED));

export function cancelRestore(root: string): void {
  fs.rmSync(path.join(root, STAGED), { recursive: true, force: true });
}

/**
 * At the start, before any store opens: the prepared copy takes the place of the current data, which moves to a folder
 * of its own. Entry by entry, so a start broken off half way is finished by the next one.
 */
export function applyPendingRestore(root: string, now = new Date()): string | null {
  const staged = path.join(root, STAGED);
  if (!fs.existsSync(staged)) return null;
  const marker = path.join(staged, ".replaced");
  const replaced = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : path.join(root, `${REPLACED}${stamp(now)}`);
  fs.writeFileSync(marker, replaced);
  fs.mkdirSync(replaced, { recursive: true, mode: 0o700 });
  const incoming = new Set(fs.readdirSync(staged).filter((name) => name !== ".replaced"));
  // What the copy does not hold goes as well: a case made after it has no key in the accounts of the copy.
  const done = new Set<string>(fs.existsSync(`${marker}-done`) ? fs.readFileSync(`${marker}-done`, "utf8").split("\n") : []);
  for (const name of fs.readdirSync(root)) {
    if (leftOut(name) || done.has(name)) continue;
    fs.renameSync(path.join(root, name), path.join(replaced, name));
  }
  for (const name of incoming) {
    if (name === ".replaced-done") continue;
    fs.appendFileSync(`${marker}-done`, `${name}\n`);
    fs.renameSync(path.join(staged, name), path.join(root, name));
  }
  fs.rmSync(staged, { recursive: true, force: true });
  return replaced;
}

export type BackupFile = { file: string; name: string; size: number; createdAt: string; version: string };

/** The copies in a folder, newest first. */
export async function listBackups(folder: string): Promise<BackupFile[]> {
  const found: BackupFile[] = [];
  for (const name of await fs.promises.readdir(folder).catch(() => [] as string[])) {
    if (!name.endsWith(BACKUP_EXTENSION)) continue;
    const file = path.join(folder, name);
    const input = fs.createReadStream(file, { end: 8191 });
    try {
      const { header } = await readHead(reader(input as AsyncIterable<Buffer>));
      found.push({ file, name, size: (await fs.promises.stat(file)).size, createdAt: header.createdAt, version: header.version });
    } catch {
      // Not a copy of this application, or a damaged one.
    } finally {
      input.destroy();
    }
  }
  return found.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

type Settings = { folder: string; salt: string; key: string; daily: boolean; keep: number; lastAt: string | null; lastSize: number; lastFiles: number; lastError: string | null };
export type BackupStatus = { configured: boolean; folder: string; daily: boolean; keep: number; lastAt: string | null; lastSize: number; lastFiles: number; lastError: string | null; running: boolean; restoreReady: boolean };

const reason = (error: unknown): string => {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOSPC") return "BACKUP_NO_SPACE";
  if (code === "ENOENT" || code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ENOTDIR") return "BACKUP_FOLDER_UNAVAILABLE";
  const message = error instanceof Error ? error.message : "";
  return /^BACKUP_[A-Z_]+$/u.test(message) ? message : "BACKUP_FAILED";
};
export const backupErrorCode = reason;

/** The copies of one installation: where, how often, how many are kept. */
export class DataBackupService {
  private running: Promise<unknown> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly root: string) {}

  private get file(): string {
    return path.join(this.root, "settings", "backup.json");
  }

  private read(): Settings | null {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8")) as Settings;
    } catch {
      return null;
    }
  }

  private save(settings: Settings): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(settings), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  status(): BackupStatus {
    const { salt: _salt, key: _key, ...shown } = this.read() ?? { salt: "", key: "", folder: "", daily: true, keep: 7, lastAt: null, lastSize: 0, lastFiles: 0, lastError: null };
    return { configured: this.read() !== null, ...shown, running: this.running !== null, restoreReady: pendingRestore(this.root) };
  }

  /** The password is not kept, only the key made of it: the copy holds the same encrypted files this computer does. */
  configure(input: { folder: string; password?: string | undefined; daily: boolean; keep: number }): BackupStatus {
    const folder = input.folder.trim();
    if (!path.isAbsolute(folder)) throw new Error("BACKUP_FOLDER_NOT_ABSOLUTE");
    const inside = path.relative(this.root, path.resolve(folder));
    if (!inside || (!inside.startsWith("..") && !path.isAbsolute(inside))) throw new Error("BACKUP_FOLDER_INSIDE_DATA");
    fs.mkdirSync(folder, { recursive: true });
    fs.accessSync(folder, fs.constants.W_OK);
    const current = this.read();
    if (!input.password && !current) throw new Error("BACKUP_PASSWORD_TOO_SHORT");
    const salt = input.password ? randomBytes(16) : Buffer.from(current!.salt, "base64");
    const key = input.password ? backupKey(input.password, salt).toString("base64") : current!.key;
    this.save({
      folder: path.resolve(folder), salt: salt.toString("base64"), key, daily: input.daily, keep: Math.min(60, Math.max(1, Math.round(input.keep) || 7)),
      lastAt: current?.lastAt ?? null, lastSize: current?.lastSize ?? 0, lastFiles: current?.lastFiles ?? 0, lastError: null
    });
    return this.status();
  }

  async run(now = new Date()): Promise<BackupStatus> {
    if (this.running) throw new Error("BACKUP_RUNNING");
    const settings = this.read();
    if (!settings) throw new Error("BACKUP_NOT_CONFIGURED");
    const work = writeBackup(this.root, settings.folder, Buffer.from(settings.key, "base64"), Buffer.from(settings.salt, "base64"), now);
    this.running = work;
    try {
      const made = await work;
      this.save({ ...(this.read() ?? settings), lastAt: now.toISOString(), lastSize: made.size, lastFiles: made.files, lastError: null });
      // Only copies this service named, and only after a new one is whole.
      const own = (await fs.promises.readdir(settings.folder)).filter((name) => NAME.test(name)).sort();
      for (const name of own.slice(0, Math.max(0, own.length - settings.keep))) await fs.promises.unlink(path.join(settings.folder, name)).catch(() => undefined);
    } catch (error) {
      this.save({ ...(this.read() ?? settings), lastError: reason(error) });
      throw new Error(reason(error));
    } finally {
      this.running = null;
    }
    return this.status();
  }

  /** Once a day, at the first quarter of an hour the application works after a day has passed. */
  due(now = new Date()): boolean {
    const settings = this.read();
    return Boolean(settings?.daily) && !this.running && (!settings!.lastAt || now.getTime() - Date.parse(settings!.lastAt) >= 24 * 60 * 60_000 - 10 * 60_000);
  }

  start(): void {
    this.timer ??= setInterval(() => {
      if (this.due()) void this.run().catch((error: unknown) => console.error(`DATA_BACKUP_FAILED:${reason(error)}`));
    }, 15 * 60_000);
    this.timer.unref();
  }
}
