import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { applyPendingRestore, DataBackupService, listBackups, pendingRestore, prepareRestore } from "../src/data-backup.js";

const PASSWORD = "haslo-do-kopii-akt";
const temp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), name));

function installation(): { root: string; database: DatabaseSync } {
  const root = temp("lex-backup-data-");
  const put = (name: string, data: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), data);
  };
  put("cases/case_1/case.json", "{\"a\":1}");
  put("cases/case_1/documents/duży.bin", Buffer.alloc(3 * 1024 * 1024 + 17, 7));
  put("cases/case_1/documents/pusty.bin", "");
  put("settings/web-search.json", "{}");
  put("case-law-db/case-law.sqlite", "duża baza do pobrania");
  put("law-history.sqlite", "duża baza do pobrania");
  fs.mkdirSync(path.join(root, "auth"));
  const database = new DatabaseSync(path.join(root, "auth", "auth.sqlite"));
  database.exec("PRAGMA journal_mode=WAL; CREATE TABLE u(name TEXT); INSERT INTO u VALUES('jeszcze w dzienniku');");
  return { root, database };
}

describe("a copy of the firm's data", () => {
  it("is made from a running installation and put back on a new one at its start", async () => {
    const { root, database } = installation();
    const folder = temp("lex-backup-folder-");
    const service = new DataBackupService(root);
    expect(service.status()).toMatchObject({ configured: false, lastAt: null });
    service.configure({ folder, password: PASSWORD, daily: true, keep: 7 });
    expect(JSON.stringify(service.status())).not.toMatch(/salt|key/u);
    expect(fs.readFileSync(path.join(root, "settings", "backup.json"), "utf8")).not.toContain(PASSWORD);
    expect(await service.run()).toMatchObject({ lastError: null, running: false });
    database.close();

    const [copy] = await listBackups(folder);
    expect(copy!.size).toBeLessThan(200_000);
    expect(fs.readFileSync(copy!.file).includes("case_1")).toBe(false);
    expect(fs.readdirSync(root).some((name) => name.startsWith("backup-work-"))).toBe(false);

    const fresh = temp("lex-backup-fresh-");
    fs.mkdirSync(path.join(fresh, "auth"));
    fs.writeFileSync(path.join(fresh, "auth", "auth.sqlite"), "nowa instalacja");
    fs.mkdirSync(path.join(fresh, "cases", "case_new"), { recursive: true });
    fs.mkdirSync(path.join(fresh, "case-law-db"));
    fs.writeFileSync(path.join(fresh, "case-law-db", "x"), "pobrana tutaj");
    await expect(prepareRestore(fresh, copy!.file, "inne-haslo-do-kopii")).rejects.toThrow("BACKUP_PASSWORD_WRONG");
    expect(pendingRestore(fresh)).toBe(false);
    await prepareRestore(fresh, copy!.file, PASSWORD);
    // Nothing in use changes before the restart.
    expect(fs.readFileSync(path.join(fresh, "auth", "auth.sqlite"), "utf8")).toBe("nowa instalacja");
    const replaced = applyPendingRestore(fresh)!;
    expect(fs.readFileSync(path.join(replaced, "auth", "auth.sqlite"), "utf8")).toBe("nowa instalacja");
    expect(fs.existsSync(path.join(replaced, "cases", "case_new"))).toBe(true);
    expect(fs.existsSync(path.join(fresh, "cases", "case_new"))).toBe(false);
    expect(fs.readFileSync(path.join(fresh, "case-law-db", "x"), "utf8")).toBe("pobrana tutaj");
    for (const name of ["cases/case_1/case.json", "cases/case_1/documents/duży.bin", "cases/case_1/documents/pusty.bin", "settings/web-search.json"])
      expect(fs.readFileSync(path.join(fresh, name)).equals(fs.readFileSync(path.join(root, name))), name).toBe(true);
    const restored = new DatabaseSync(path.join(fresh, "auth", "auth.sqlite"));
    expect(restored.prepare("SELECT name FROM u").all()).toEqual([{ name: "jeszcze w dzienniku" }]);
    restored.close();
    expect(applyPendingRestore(fresh)).toBeNull();
  });

  it("a damaged or cut file, and a start broken off half way", async () => {
    const { root, database } = installation();
    database.close();
    const folder = temp("lex-backup-folder-");
    const service = new DataBackupService(root);
    service.configure({ folder, password: PASSWORD, daily: false, keep: 7 });
    await service.run();
    const [copy] = await listBackups(folder);
    const data = fs.readFileSync(copy!.file);
    const broken = path.join(folder, "zepsuta.lexkopia");
    const flipped = Buffer.from(data);
    flipped[flipped.length - 20]! ^= 1;
    for (const bytes of [data.subarray(0, data.length - 30), Buffer.concat([data, Buffer.from("x")]), flipped, Buffer.from("inny plik")]) {
      fs.writeFileSync(broken, bytes);
      await expect(prepareRestore(root, broken, PASSWORD)).rejects.toThrow(/BACKUP_(?:FILE_DAMAGED|PASSWORD_WRONG|FILE_UNKNOWN)/u);
    }
    expect(pendingRestore(root)).toBe(false);
    await prepareRestore(root, copy!.file, PASSWORD);
    const rename = fs.renameSync;
    let moves = 0;
    fs.renameSync = ((from: string, to: string) => {
      if (++moves === 5) throw new Error("PRĄD");
      rename(from, to);
    }) as typeof fs.renameSync;
    try {
      expect(() => applyPendingRestore(root)).toThrow("PRĄD");
    } finally {
      fs.renameSync = rename;
    }
    const replaced = applyPendingRestore(root)!;
    expect(fs.readdirSync(replaced).sort()).toEqual(["auth", "cases", "settings"]);
    expect(fs.existsSync(path.join(root, "cases/case_1/case.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, "auth/auth.sqlite"))).toBe(true);
    expect(fs.existsSync(path.join(root, "restore-ready"))).toBe(false);
  });

  it("keeps the chosen number, runs once a day, refuses a folder inside the data and a short password", async () => {
    const { root, database } = installation();
    database.close();
    const folder = temp("lex-backup-folder-");
    const service = new DataBackupService(root);
    expect(() => service.configure({ folder: path.join(root, "kopie"), password: PASSWORD, daily: true, keep: 2 })).toThrow("BACKUP_FOLDER_INSIDE_DATA");
    expect(() => service.configure({ folder, password: "krótkie", daily: true, keep: 2 })).toThrow("BACKUP_PASSWORD_TOO_SHORT");
    service.configure({ folder, password: PASSWORD, daily: true, keep: 2 });
    fs.writeFileSync(path.join(folder, "moje.txt"), "cudzy plik");
    const day = (n: number) => new Date(2027, 0, n, 9, 0, 0);
    expect(service.due(day(1))).toBe(true);
    for (const n of [1, 2, 3]) await service.run(day(n));
    expect(service.due(new Date(2027, 0, 3, 20))).toBe(false);
    expect(service.due(day(4))).toBe(true);
    expect((await listBackups(folder)).map((item) => item.name)).toEqual(["LexMachina-kopia-2027-01-03-090000.lexkopia", "LexMachina-kopia-2027-01-02-090000.lexkopia"]);
    expect(fs.existsSync(path.join(folder, "moje.txt"))).toBe(true);
    // The drive taken out: named, and the copies resume when it is back.
    fs.rmSync(folder, { recursive: true });
    await expect(service.run(day(4))).rejects.toThrow("BACKUP_FOLDER_UNAVAILABLE");
    expect(service.status().lastError).toBe("BACKUP_FOLDER_UNAVAILABLE");
  });
});
