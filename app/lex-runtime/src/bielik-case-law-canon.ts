// The canon of rulings (user 2026-12-11: "wyroki, ktore sa najczesciej przywolywane powinny byc obecne,
// szczegolnie te o duzym znaczeniu ... grupa orzeczen bezwzglednie uczona"). Case law comes from the RAG;
// only this small group is learned for good: the rulings most cited by other rulings in the library
// and the resolutions of the Supreme Court and the Supreme Administrative Court and the Constitutional
// Tribunal's rulings, which set the line of case law. Each still carries a caution: before it is cited
// in a pleading its signature is checked in the source.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signatureKey } from "./signature-key.js";

// About 10 000 examples (two per ruling): a few per cent of the set, learned in every run.
export const CANON_LIMIT = 5_000;
// Cited by at least this many rulings in the library (fewer: chance, not a line of case law).
export const CANON_MIN_CITED = 3;

// Resolutions and the Tribunal's rulings weigh as this many citations.
const WEIGHT: Array<[RegExp, number, string]> = [
  [/ (?:CZP|KZP|PZP|UZP|NZP|ZP) \d/u, 25, "uchwała Sądu Najwyższego"],
  [/ (?:OPS|FPS|GPS) \d/u, 25, "uchwała Naczelnego Sądu Administracyjnego"],
  [/^(?:K|SK|P|U|KP|PP) \d/u, 20, "orzeczenie Trybunału Konstytucyjnego"]
];
const LANDMARK_GLOBS = ["* CZP *", "* KZP *", "* PZP *", "* UZP *", "* NZP *", "* OPS *", "* FPS *", "* GPS *", "K [0-9]*", "SK [0-9]*", "P [0-9]*", "U [0-9]*", "KP [0-9]*", "PP [0-9]*"];

type Card = { court?: string; date?: string | null; signatures?: string[]; summary?: string | null; kind?: string | null; url?: string | null; legalBases?: string[]; source?: string };

export type CanonRuling = {
  id: string;
  signature: string;
  court: string;
  kind: string;
  date: string | null;
  thesis: string;
  url: string | null;
  legalBases: string[];
  citedBy: number;
  why: string; // "uchwała Sądu Najwyższego", "cytowane w 41 orzeczeniach"
  administrative: boolean;
};

/** The thesis: the card's summary, or a resolution's operative part from its text. */
export function thesisOf(card: Card, text: string | null): string | null {
  const summary = card.summary?.trim();
  if (summary && summary.length >= 60) return summary;
  if (!text) return null;
  const flat = text.replace(/\s+/gu, " ");
  const operative = /(?:podj[aą]ł(?:\s+następującą)?\s+uchwał[eę]|uchwal(?:ił|a)\s*:|orzeka\s*:)\s*:?\s*(.{60,1500}?)(?=\s+(?:UZASADNIENIE|Uzasadnienie|U z a s a d n i e n i e)\b|$)/u.exec(flat)?.[1];
  return operative ? operative.trim().slice(0, 1_500) : null;
}

// A signature in a ruling's text: "III CZP 12/20", "I ACa 100/19", "II FSK 1234/18", "SK 5/20".
const CITED = /(?<![\p{L}\d])((?:[IVX]{1,4} )?[A-Z][A-Za-z]{0,4}(?:-[A-Za-z]{1,3})? \d{1,5}\/\d{2}(?:\d{2})?)(?![\d/])/gu;
const NOT_A_SIGNATURE = /^(?:NR|POZ|DZ|ART|UST|PKT|LIT|NIP|KRS|ZM|STR|TOM|T|R|S|M|L|E|N|ZAŁ|ROK|LP)\b/u;

/** The signatures a ruling cites in its text, its own signatures left out. */
export function citedIn(text: string, own: string[]): Set<string> {
  const mine = new Set(own.map(signatureKey));
  const out = new Set<string>();
  for (const match of text.normalize("NFKC").replace(/\s+/gu, " ").matchAll(CITED)) {
    const key = signatureKey(match[1]!);
    if (!NOT_A_SIGNATURE.test(key) && !mine.has(key)) out.add(key);
  }
  return out;
}

/**
 * How many rulings in the library cite each signature, read from their texts (the copies from
 * Hugging Face and most sources carry no citation links; only the SAOS dump does). The counts are
 * kept in cacheFile and each build reads only the documents added since the last one.
 */
export async function citationCounts(caseLawDir: string, cacheFile: string, log: (line: string) => void = () => {}): Promise<void> {
  const library = new DatabaseSync(path.join(caseLawDir, "case-law.sqlite"), { readOnly: true });
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const cache = new DatabaseSync(cacheFile);
  try {
    cache.exec("CREATE TABLE IF NOT EXISTS cited (target TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS done (k TEXT PRIMARY KEY, v INTEGER NOT NULL);");
    let last = Number((cache.prepare("SELECT v FROM done WHERE k = 'rowid'").get() as { v: number } | undefined)?.v ?? 0);
    const total = Number((library.prepare("SELECT COUNT(*) AS n FROM documents WHERE rowid > ?").get(last) as { n: number }).n);
    if (!total) return;
    log(`Cytowania w treści orzeczeń: do przeczytania ${total} dokumentów.`);
    const batch = library.prepare("SELECT rowid AS r, card, text FROM documents WHERE rowid > ? ORDER BY rowid LIMIT 2000");
    const bump = cache.prepare("INSERT INTO cited (target, n) VALUES (?, 1) ON CONFLICT(target) DO UPDATE SET n = n + 1");
    const mark = cache.prepare("INSERT INTO done (k, v) VALUES ('rowid', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v");
    let read = 0;
    for (;;) {
      const rows = batch.all(last) as Array<{ r: number; card: string; text: string | null }>;
      if (!rows.length) break;
      cache.exec("BEGIN");
      for (const row of rows) {
        last = Number(row.r);
        if (!row.text) continue;
        let own: string[] = [];
        try {
          own = (JSON.parse(row.card) as Card).signatures ?? [];
        } catch {
          // a broken card: its text is still read
        }
        for (const target of citedIn(row.text, own)) bump.run(target);
      }
      mark.run(last);
      cache.exec("COMMIT");
      read += rows.length;
      // Millions of texts: the server keeps answering between batches.
      await new Promise((resolve) => setImmediate(resolve));
      if (read % 100_000 < rows.length) log(`Cytowania w treści orzeczeń: ${read} z ${total}.`);
    }
  } finally {
    cache.close();
    library.close();
  }
}

/** The canon, most important first (exported for tests and the dataset). */
export function canonRulings(caseLawDir: string, limit = CANON_LIMIT, cacheFile: string | null = null): CanonRuling[] {
  const file = path.join(caseLawDir, "case-law.sqlite");
  if (!fs.existsSync(file) || limit <= 0) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const score = new Map<string, { cited: number; weight: number; why: string | null }>();
    const cited = db.prepare("SELECT target, COUNT(DISTINCT id) AS n FROM links WHERE kind = 'CITES_CASE' GROUP BY target HAVING n >= ?").all(CANON_MIN_CITED) as Array<{ target: string; n: number }>;
    for (const row of cited) score.set(row.target, { cited: Number(row.n), weight: 0, why: null });
    // Counted in the texts: the larger count wins (the SAOS links and the text mostly name the same rulings).
    if (cacheFile && fs.existsSync(cacheFile)) {
      const cache = new DatabaseSync(cacheFile, { readOnly: true });
      try {
        for (const row of cache.prepare("SELECT target, n FROM cited WHERE n >= ?").iterate(CANON_MIN_CITED) as Iterable<{ target: string; n: number }>) {
          const entry = score.get(row.target);
          if (entry) entry.cited = Math.max(entry.cited, Number(row.n));
          else score.set(row.target, { cited: Number(row.n), weight: 0, why: null });
        }
      } finally {
        cache.close();
      }
    }
    const landmarks = db.prepare(`SELECT DISTINCT signature FROM signatures WHERE ${LANDMARK_GLOBS.map(() => "signature GLOB ?").join(" OR ")}`).all(...LANDMARK_GLOBS) as Array<{ signature: string }>;
    for (const { signature } of landmarks) {
      const entry = score.get(signature) ?? { cited: 0, weight: 0, why: null };
      score.set(signature, entry);
    }
    for (const [signature, entry] of score) {
      const rule = WEIGHT.find(([pattern]) => pattern.test(signature));
      if (rule) [entry.weight, entry.why] = [rule[1], rule[2]];
    }
    const ranked = [...score].sort((a, b) => b[1].cited + b[1].weight - (a[1].cited + a[1].weight) || a[0].localeCompare(b[0]));
    const documents = db.prepare("SELECT d.id AS id, d.card AS card, d.text AS text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ?");
    const out: CanonRuling[] = [];
    const seen = new Set<string>();
    for (const [signature, entry] of ranked) {
      if (out.length >= limit) break;
      // Several sources may hold one ruling: the card with the longest thesis.
      let best: CanonRuling | null = null;
      for (const row of documents.all(signature) as Array<{ id: string; card: string; text: string | null }>) {
        if (seen.has(row.id)) continue;
        let card: Card;
        try {
          card = JSON.parse(row.card) as Card;
        } catch {
          continue;
        }
        const thesis = thesisOf(card, row.text);
        if (!thesis || !card.court) continue;
        if (best && best.thesis.length >= thesis.length) continue;
        best = {
          id: row.id,
          signature: card.signatures?.[0] ?? signature,
          court: card.court,
          kind: card.kind ?? (entry.why?.startsWith("uchwała") ? "uchwała" : "orzeczenie"),
          date: card.date ?? null,
          thesis,
          url: card.url ?? null,
          legalBases: card.legalBases ?? [],
          citedBy: entry.cited,
          why: [entry.why, entry.cited ? `cytowane w ${entry.cited} orzeczeniach z biblioteki` : null].filter(Boolean).join("; "),
          administrative: /administracyjn|\bNSA\b|\bWSA\b/iu.test(card.court)
        };
      }
      if (!best) continue;
      seen.add(best.id);
      out.push(best);
    }
    return out;
  } finally {
    db.close();
  }
}

const SYSTEM =
  "Jesteś asystentem prawnym Lex Machina. Odpowiadasz po polsku, podajesz źródło (adres ELI albo sygnaturę i sąd) i datę stanu prawnego. Brzmienie przepisu sprawdza się zawsze w źródle urzędowym.";

export type CanonExample = { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> };

/** Two examples per canon ruling: what it decided, and which ruling holds a given thesis. */
export function* canonExamples(rulings: CanonRuling[]): Generator<[string, CanonExample]> {
  for (const ruling of rulings) {
    const when = ruling.date ?? "daty nieustalonej";
    const source = `${ruling.court}, ${ruling.kind} z ${when}, sygn. ${ruling.signature}${ruling.url ? `, ${ruling.url}` : ""}`;
    const caution = ruling.administrative
      ? "Karta pochodzi z kopii CBOSA: przed powołaniem sprawdź sygnaturę i tezę w CBOSA (verify_case_reference)."
      : "Przed powołaniem w piśmie sprawdź sygnaturę i tezę w źródle (verify_case_reference) i to, czy linia orzecznicza się nie zmieniła.";
    const bases = ruling.legalBases.length ? `\nPodstawa prawna: ${ruling.legalBases.slice(0, 6).join("; ")}.` : "";
    const first = ruling.thesis.split(/(?<=[.;])\s+/u)[0]!.slice(0, 300);
    yield [`canon:${ruling.id}`, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Co rozstrzygnął ${ruling.court} w sprawie ${ruling.signature}${ruling.date ? ` (${ruling.date})` : ""}?` },
        { role: "assistant", content: `${ruling.thesis}${bases}\n\nŹródło: ${source}. Znaczenie: ${ruling.why}.\n${caution}` }
      ]
    }];
    yield [`canon:${ruling.id}#teza`, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Które orzeczenie przyjęło, że ${first.charAt(0).toLowerCase()}${first.slice(1)}` },
        { role: "assistant", content: `To ${ruling.kind} ${ruling.court} z ${when}, sygn. ${ruling.signature} (${ruling.why}). Teza: ${ruling.thesis.slice(0, 600)}\n\n${caution}` }
      ]
    }];
  }
}
