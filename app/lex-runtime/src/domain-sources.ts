import { AsyncLocalStorage } from "node:async_hooks";
import type { CaseLawSource } from "./case-law-db.js";
import type { LexMcpServerId } from "./lex-mcp-connectors.js";

/**
 * Which case-law bases and connectors a matter's domains need (user 2026-12-15: "przy sprawach karnych
 * zbędne są orzeczenia KIO czy interpretacje podatkowe"). The general courts and the copy layer serve
 * every domain; the rest by the domain that rules on such matters. A search in the scope that finds
 * nothing is repeated over all bases (case-law-search.ts), so a wrong domain costs a second query, not
 * a missed ruling. dr-16 (pleadings, evidence, case-law research) works across domains: no scope.
 */
const CORE_BASES: CaseLawSource[] = ["SN", "SP", "TK", "SAOS", "PRAWMI"];
export const DOMAIN_BASES: Record<string, CaseLawSource[]> = {
  "dr-01": ["CBOSA", "SEJM", "RPO"],
  "dr-02": ["UOKIK", "RF", "KNF"],
  "dr-03": ["RPO"],
  "dr-04": ["ZUS", "CBOSA"],
  "dr-05": ["CBOSA", "RPO", "DZU"],
  "dr-06": ["CBOSA", "EUREKA", "KNF", "RIO"],
  "dr-07": ["KIO", "CBOSA", "RIO"],
  "dr-08": ["CBOSA", "RIO", "DZU"],
  "dr-09": ["CBOSA", "URE", "DZU"],
  "dr-10": ["CBOSA", "NIL"],
  "dr-11": ["UODO", "UKE", "KRRIT", "UOKIK", "CBOSA"],
  "dr-12": ["WSD", "OSD", "NIL"],
  "dr-13": ["CBOSA"],
  "dr-14": ["RPO", "CBOSA"],
  "dr-15": ["UODO", "KNF", "UOKIK", "CBOSA"]
};

const CORE_CONNECTORS: LexMcpServerId[] = ["isap", "eurlex", "saos", "sn", "sp", "tk", "etpcz"];
export const DOMAIN_CONNECTORS: Record<string, LexMcpServerId[]> = {
  "dr-01": ["cbosa"],
  "dr-02": ["krs", "ceidg", "nbp", "umowy"],
  "dr-03": [],
  "dr-04": ["cbosa"],
  "dr-05": ["cbosa"],
  "dr-06": ["cbosa", "eureka", "wl", "nbp", "krs"],
  "dr-07": ["kio", "cbosa", "krs", "ceidg"],
  "dr-08": ["cbosa"],
  "dr-09": ["cbosa"],
  "dr-10": ["cbosa"],
  "dr-11": ["uodo", "cbosa"],
  "dr-12": ["krs"],
  "dr-13": ["cbosa"],
  "dr-14": ["cbosa", "sudop"],
  "dr-15": ["uodo", "krs", "wl", "umowy"]
};

export type SourceScope = { domains: string[]; bases: CaseLawSource[]; connectors: LexMcpServerId[] };

/** The scope of the domains (skill names or "dr-NN"), or null when one of them needs every source. */
export function sourceScope(domains: readonly string[]): SourceScope | null {
  const codes = [...new Set(domains.map((name) => name.slice(0, 5)))];
  if (!codes.length || codes.some((code) => !DOMAIN_BASES[code])) return null;
  return {
    domains: codes,
    bases: [...new Set([...CORE_BASES, ...codes.flatMap((code) => DOMAIN_BASES[code]!)])],
    connectors: [...new Set([...CORE_CONNECTORS, ...codes.flatMap((code) => DOMAIN_CONNECTORS[code]!)])]
  };
}

const scope = new AsyncLocalStorage<SourceScope | null>();

/** The rest of this turn's work searches within the domains' sources. */
export function enterSourceScope(domains: readonly string[]): void {
  scope.enterWith(sourceScope(domains));
}

export function currentSourceScope(): SourceScope | null {
  return scope.getStore() ?? null;
}

export function runWithSourceScope<T>(value: SourceScope | null, work: () => T): T {
  return scope.run(value, work);
}

/** The map as a graph: domain -> base and domain -> connector edges, core ones marked (for the view and the checks). */
export function sourceGraph(): { domains: string[]; bases: string[]; connectors: string[]; edges: Array<{ from: string; to: string; kind: "base" | "connector"; core: boolean }> } {
  const domains = Object.keys(DOMAIN_BASES).sort();
  const edges: Array<{ from: string; to: string; kind: "base" | "connector"; core: boolean }> = [];
  for (const domain of domains) {
    for (const base of CORE_BASES) edges.push({ from: domain, to: base, kind: "base", core: true });
    for (const base of DOMAIN_BASES[domain]!) edges.push({ from: domain, to: base, kind: "base", core: false });
    for (const id of CORE_CONNECTORS) edges.push({ from: domain, to: id, kind: "connector", core: true });
    for (const id of DOMAIN_CONNECTORS[domain]!) edges.push({ from: domain, to: id, kind: "connector", core: false });
  }
  const of = (kind: "base" | "connector") => [...new Set(edges.filter((edge) => edge.kind === kind).map((edge) => edge.to))].sort();
  return { domains, bases: of("base"), connectors: of("connector"), edges };
}
