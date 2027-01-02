import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { caseLawPackageManifest, CaseLawDatabase, type CaseLawCard } from "./case-law-db.js";
import { PublishedBases } from "./case-law-published.js";
import { holdCaseLawSource, type SyncFetch } from "./case-law-sync.js";
import { replacesHeld, textDamage } from "./case-law-text-repair.js";

const open: CaseLawDatabase[] = [];
afterEach(() => open.splice(0).forEach((db) => db.close()));
const database = () => {
  const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-published-")));
  open.push(db);
  return db;
};
const WHOLE = "Prezes Urzędu po przeprowadzeniu postępowania wymierza karę pieniężną za naruszenie obowiązku, a uzasadnienie wskazuje na przesłanki ustawy. ".repeat(12);
const LOST = "nast puj cym uzasadnieniem w dniu wydania decyzji na podstawie ustawy oraz po rozpatrzeniu sprawy nie jest dopuszczalne i nie ma podstaw do zmiany ".repeat(12);
const card = (n: number, extra: Partial<CaseLawCard> = {}) => ({
  source: "UKE", sourceId: `https://bip.uke.gov.pl/${n}.pdf`, court: "Prezes UKE", courtType: "AUTHORITY", division: null, signatures: [`DZ.${n}.2026`], date: "2026-02-03", kind: "decyzja",
  judges: [], keywords: [], legalBases: [], summary: null, url: `https://bip.uke.gov.pl/${n}.pdf`, modified: null, ...extra
}) as Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">;
const pack = (rows: Array<[ReturnType<typeof card>, string | null]>, states: Array<Record<string, unknown>> = []) =>
  gzipSync([caseLawPackageManifest({}), ...rows.map(([item, text]) => JSON.stringify({ card: item, text, links: [] })), ...states.map((state) => JSON.stringify(state))].join("\n") + "\n");

/** A repository with one package of two files; `cut`: the first answer for a file breaks off half-way. */
function repository(files: Record<string, Buffer>, { cut = false, damaged = false } = {}) {
  const calls: Array<{ url: string; range: string | null }> = [];
  let broken = !cut;
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const range = (init.headers as Record<string, string> | undefined)?.range ?? null;
    calls.push({ url, range });
    if (url.includes("api.github.com")) return new Response("a".repeat(40));
    const name = url.split("/").pop()!;
    if (url.endsWith("/polska/uke/opis.json")) return Response.json({ dokumentow: 3, bezTresci: 0, zaktualizowano: "2027-01-01T00:00:00Z", pliki: Object.entries(files).map(([plik, data]) => ({ plik, bajtow: data.length, sha256: createHash("sha256").update(data).digest("hex") })) });
    const data = files[name];
    if (!data) return new Response("", { status: 404 });
    if (damaged) return new Response(new Uint8Array(data.length));
    const from = Number(/\d+/u.exec(range ?? "")?.[0] ?? 0);
    if (!broken) {
      broken = true;
      let sent = false;
      return new Response(new ReadableStream({ pull(controller) { if (sent) controller.error(new TypeError("terminated")); else { sent = true; controller.enqueue(new Uint8Array(data.subarray(0, 50))); } } }));
    }
    return new Response(new Uint8Array(data.subarray(from)), { status: from ? 206 : 200 });
  }) as unknown as SyncFetch;
  return { fetcher, calls };
}
const bases = (db: CaseLawDatabase, fetcher: SyncFetch, built: string[] = []) => new PublishedBases({ database: () => db, fetcher, freeBytes: () => null, busyMs: 5, build: (source) => built.push(source) });

describe("gotowe bazy z GitHuba", () => {
  it("pierwsza baza: części po kolei, stan z najnowszej, przerwane pobieranie od miejsca przerwania, potem przyrost ze źródła", async () => {
    const db = database();
    const { fetcher, calls } = repository({
      "uke-01.lexcl.gz": pack([[card(1), WHOLE], [card(2), WHOLE.slice(20)]], [{ state: "UKE", cursor: { rounds: 0, seed: 1 } }]),
      "uke-nowe.lexcl.gz": pack([[card(3), WHOLE.slice(40)]], [{ state: "UKE", cursor: { seed: 0, rounds: 1, lastRoundAt: "2026-12-31T00:00:00.000Z" } }, { state: "PUBLISHED:queue", cursor: ["RIO"] }])
    }, { cut: true });
    const built: string[] = [];
    const published = bases(db, fetcher, built);
    expect(published.take(["UKE", "NIEZNANE"])).toEqual(["UKE"]);
    await published.settled();
    expect(published.status().UKE).toMatchObject({ state: "DONE", filesDone: 2, imported: 3, repaired: 0, invalid: 0 });
    expect(db.count("UKE")).toBe(3);
    expect(db.state("UKE")).toMatchObject({ rounds: 1 });
    expect(db.state("PUBLISHED:queue")).toBeNull();
    expect(calls.some((call) => call.range === "bytes=50-")).toBe(true);
    expect(calls.filter((call) => call.url.includes("/polska/")).every((call) => call.url.includes("a".repeat(40)))).toBe(true);
    expect(built).toEqual(["UKE"]);
    expect(fs.readdirSync(db.directory).filter((name) => name.startsWith("published-"))).toEqual([]);
    // A second look takes nothing again.
    const before = calls.length;
    published.take(["UKE"]);
    await published.settled();
    expect(calls.slice(before).some((call) => call.url.endsWith(".gz"))).toBe(false);
  });

  it("baza, która już jest: brakujące dochodzą, uszkodzone są zastępowane, pełniejsze i własny stan zostają", async () => {
    const db = database();
    db.upsert(card(1), null, []);
    db.upsert(card(2), LOST, []);
    db.upsert(card(3), `${WHOLE}Załącznik odczytany u użytkownika.`.repeat(2), []);
    db.upsert(card(4), "Inne orzeczenie izby. Czytaj więcej", []);
    db.saveState("UKE", { rounds: 5 });
    const { fetcher } = repository({ "uke-01.lexcl.gz": pack([[card(1, { origin: "hf:kopia" } as Partial<CaseLawCard>), WHOLE], [card(2), WHOLE], [card(3), WHOLE], [card(4), WHOLE], [card(5), WHOLE.slice(9)]], [{ state: "UKE", cursor: { rounds: 1 } }]) });
    const built: string[] = [];
    const published = bases(db, fetcher, built);
    published.take(["UKE"]);
    await published.settled();
    expect(published.status().UKE).toMatchObject({ state: "DONE", imported: 4, repaired: 3, skipped: 1 });
    const text = (n: number) => db.texts([`UKE:https://bip.uke.gov.pl/${n}.pdf`]).get(`UKE:https://bip.uke.gov.pl/${n}.pdf`) ?? "";
    expect([text(1), text(2), text(4)]).toEqual([WHOLE, WHOLE, WHOLE]);
    expect(text(3)).toContain("Załącznik odczytany u użytkownika.");
    expect(db.state("UKE")).toEqual({ rounds: 5 });
    expect(built).toEqual([]);
  });

  it("paczka o innej sumie kontrolnej nie trafia do bazy, a brak miejsca zatrzymuje pobieranie", async () => {
    const files = { "uke-01.lexcl.gz": pack([[card(1), WHOLE]]) };
    const db = database();
    const published = bases(db, repository(files, { damaged: true }).fetcher);
    published.take(["UKE"]);
    await published.settled();
    expect(published.status().UKE).toMatchObject({ state: "FAILED", error: "PUBLISHED_BASE_DAMAGED" });
    expect(db.count("UKE")).toBe(0);
    const full = new PublishedBases({ database: () => db, fetcher: repository(files).fetcher, freeBytes: () => 1_000_000, busyMs: 5 });
    full.take(["UKE"]);
    await full.settled();
    expect(full.status().UKE).toMatchObject({ state: "FAILED", error: "PUBLISHED_BASE_NO_ROOM" });
  });

  it("czeka, aż skończy się własne pobieranie źródła; zatrzymanie opróżnia kolejkę", async () => {
    const db = database();
    const release = holdCaseLawSource("UKE")!;
    const { fetcher } = repository({ "uke-01.lexcl.gz": pack([[card(1), WHOLE]]) });
    const published = bases(db, fetcher);
    published.take(["UKE", "RF"]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(db.count("UKE")).toBe(0);
    published.stop();
    await published.settled();
    expect(published.status()).toMatchObject({ UKE: { state: "STOPPED" }, RF: { state: "STOPPED" } });
    expect(db.state("PUBLISHED:queue")).toBeNull();
    release();
    published.take(["UKE"]);
    await published.settled();
    expect(db.count("UKE")).toBe(1);
  });
});

describe("która wersja dokumentu zostaje", () => {
  const version = (text: string | null, modified: string | null = null) => ({ text, summary: null, modified });
  it("uszkodzenie: brak treści, sam tytuł, zajawka, zgubione litery, złe kodowanie", () => {
    expect([textDamage(null), textDamage("Tytuł druku sejmowego w sprawie zmiany ustawy", "Tytuł druku sejmowego w sprawie zmiany ustawy"), textDamage("Wyrok w innej sprawie, w której izba orzekła. Czytaj więcej")]).toEqual([1, 1, 1]);
    expect(textDamage(LOST)).toBeGreaterThan(0.9);
    expect(textDamage("Przewodnicz¹cy Rady oraz cz³onkowie stwierdzaj¹, ¿e uchwa³a zosta³a podjêta z naruszeniem prawa. ".repeat(4))).toBeGreaterThan(0);
    expect(textDamage(WHOLE)).toBe(0);
  });
  it("nowsza wersja źródła wygrywa z dłuższą, a przy tej samej dacie zostaje pełniejsza", () => {
    expect(replacesHeld(version(WHOLE, "2026-01-01"), version(WHOLE.slice(200), "2026-05-01"))).toBe(true);
    expect(replacesHeld(version(WHOLE, "2026-05-01"), version(`${WHOLE}${WHOLE}`, "2026-01-01"))).toBe(false);
    expect(replacesHeld(version(WHOLE), version(WHOLE.slice(200)))).toBe(false);
    expect(replacesHeld(version(WHOLE), version(`${WHOLE}${WHOLE}`))).toBe(true);
    expect(replacesHeld(version(WHOLE), version(null, "2027-01-01"))).toBe(false);
  });
});
