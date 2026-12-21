/**
 * Compact export of the collision clauses (collision-clauses.ts) for the chat plug-in's ELI server
 * (isap_tekst), which reads one act at a time and cannot scan all acts itself. Unit-scoped clauses
 * are expanded here to the target act's articles (its structure is known only from its text).
 *
 *   npx tsx src/collision-export.ts <seed-dir> <corpus> <out.mjs>
 */
import fs from "node:fs";
import path from "node:path";
import { CoreLawIndex } from "./core-law-index.js";
import { scopeCovers, structureOf, titleKeys, type CollisionClause } from "./collision-clauses.js";

export interface ChatCollision {
  /** w = wyłączenie, p = stosowanie posiłkowe, o = odesłanie */
  k: "w" | "p" | "o";
  /** source act: current ELI, short title, article */
  s: [string, string, string];
  /** articles of the target act reached; absent = the whole act */
  a?: string[];
  f: string;
}

export interface ChatCollisionData {
  generated: string;
  /** target key (current ELI of the copy, and title key such as "kodeks cywilny") -> target id */
  keys: Record<string, number>;
  /** per target id: clauses reaching single articles or units, then a few whole-act ones */
  targets: Array<{ eli: string; title: string; clauses: ChatCollision[]; wholeAct: number }>;
}

const KIND = { WYLACZENIE: "w", POSILKOWE: "p", ODESLANIE: "o" } as const;
const shortTitle = (title: string | null) => (title ?? "").replace(/^.*?jednolitego tekstu\s+/u, "").replace(/\s+/gu, " ").trim().slice(0, 120);

export function exportForChat(index: CoreLawIndex): ChatCollisionData {
  const collisions = index.collisions();
  const byTarget = new Map<string, CollisionClause[]>();
  // Group clauses by resolved target (the index keeps them per source).
  for (const act of index.distinctSummaries()) {
    if (!act.fetchedAt) continue;
    const found = collisions.clausesOf(act.currentEli);
    for (const clause of found) {
      if (!clause.targetEli || clause.kind === "ODREBNE") continue;
      const list = byTarget.get(clause.targetEli) ?? [];
      list.push(clause);
      byTarget.set(clause.targetEli, list);
    }
  }
  const data: ChatCollisionData = { generated: new Date().toISOString().slice(0, 10), keys: {}, targets: [] };
  for (const [eli, clauses] of [...byTarget.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const record = index.record(eli);
    if (!record) continue;
    const structure = record.text ? structureOf(record.text) : new Map<string, Array<[string, string]>>();
    const scoped: ChatCollision[] = [];
    const whole: ChatCollision[] = [];
    for (const clause of clauses) {
      const entry: ChatCollision = { k: KIND[clause.kind as keyof typeof KIND], s: [clause.sourceEli, shortTitle(clause.sourceTitle), clause.sourceArticle], f: clause.fragment.slice(0, 300) };
      if (!clause.scope) { whole.push(entry); continue; }
      const reached = record.articleOrder.filter((article) => scopeCovers(clause.scope, article, structure.get(article)));
      if (!reached.length) continue;
      scoped.push({ ...entry, a: reached });
    }
    const order = (c: ChatCollision) => (c.k === "w" ? 0 : c.k === "p" ? 1 : 2);
    whole.sort((a, b) => order(a) - order(b));
    const id = data.targets.length;
    data.targets.push({ eli, title: shortTitle(record.title), clauses: [...scoped, ...whole.slice(0, 3)], wholeAct: whole.length });
    data.keys[eli] = id;
    const keys = titleKeys(record.title ?? "");
    const key = keys.code ?? keys.subject;
    if (key && data.keys[key] === undefined) data.keys[key] = id;
  }
  return data;
}

const invoked = process.argv[1] && path.resolve(process.argv[1]).replace(/\.(ts|js)$/u, "") === path.resolve(new URL(import.meta.url).pathname).replace(/\.(ts|js)$/u, "");
if (invoked) {
  const [seedDir, corpus, out] = process.argv.slice(2);
  if (!seedDir || !corpus || !out) {
    console.error("użycie: collision-export <seed-dir> <corpus> <out.mjs>");
    process.exit(2);
  }
  process.env.LEX_ELI_FULL_CATALOG = "1";
  const index = new CoreLawIndex(path.resolve(seedDir), (async () => { throw new Error("NO_NETWORK"); }) as never);
  index.load(path.resolve(corpus));
  const data = exportForChat(index);
  fs.writeFileSync(out, `// Wygenerowane przez lex-runtime src/collision-export.ts z kopii ELI aplikacji (${data.generated}). Nie edytuj ręcznie.\n` +
    `export const KOLIZJE = ${JSON.stringify(data)};\n`);
  console.log(`akty docelowe: ${data.targets.length}, klauzule: ${data.targets.reduce((n, t) => n + t.clauses.length, 0)}`);
}
