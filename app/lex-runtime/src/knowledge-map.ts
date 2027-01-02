import fs from "node:fs";
import path from "node:path";
import type { LexSkillRegistry } from "./registry.js";
import { isDomainSkill } from "./jurisdiction.js";

export type KnowledgeMapAct = {
  eli: string;
  title: string | null;
  labels: string[];
  domains: string[];
  articleCount: number;
  // USER: added by a user of this installation (checked in ELI when added).
  origin?: "MAP" | "VERIFIED" | "USER";
  // Set when the copy is not the current wording: check the act in ELI.
  eliCaution?: string | null;
};

function actLine(act: KnowledgeMapAct): string {
  const notes = [
    `${act.eli}, ${act.articleCount} art.`,
    ...(act.origin === "USER" ? ["dodany przez użytkownika"] : []),
    ...(act.eliCaution ? [`kopia nieaktualna: ${act.eliCaution} — brzmienie tylko po verify_legal_reference (ELI)`] : [])
  ];
  return `- ${act.labels[0] ?? oneLine(act.title, 80)} (${notes.join("; ")})`;
}

const act = (value: KnowledgeMapAct) => ({
  rank: value.origin === "USER" ? 0 : /^rozporządzenie|^obwieszczenie/iu.test(value.labels[0] ?? value.title ?? "") ? 2 : 1,
  at: value.eli.split("/").slice(-2).map(Number)
});
/** The user's own acts, statutes, then regulations; newest text first: by number alone regulations of 2016 filled the list and the companies code fell out (2026-12-29). */
function byUse(a: KnowledgeMapAct, b: KnowledgeMapAct): number {
  const [x, y] = [act(a), act(b)];
  return x.rank - y.rank || (y.at[0] ?? 0) - (x.at[0] ?? 0) || (y.at[1] ?? 0) - (x.at[1] ?? 0);
}

// The list stands before the conversation in the cached prompt, and on a new installation acts arrive in the
// background for hours: each one changed the list and the follow-up wrote everything after it anew (26 thousand
// tokens, live 2026-12-29). Held while messages keep coming within the life of a long work's cache (an hour: a step
// that wrote for seven minutes lost the list, 2027-01-01), a working day at most.
const HELD_IDLE_MS = 60 * 60_000;
const HELD_MOST_MS = 12 * 60 * 60_000;
const held = new Map<string, { lines: string[]; since: number; used: number }>();
export function heldLines(key: string, lines: string[], now = Date.now()): string[] {
  const before = held.get(key);
  const kept = before && now - before.used < HELD_IDLE_MS && now - before.since < HELD_MOST_MS ? before : { lines, since: now, used: now };
  kept.used = now;
  held.set(key, kept);
  return kept.lines;
}
/** Test seam. */
export function resetHeldLines(): void {
  held.clear();
}

const TEXT_FILE = /\.(md|txt|json|ya?ml|csv)$/i;
// Packaging and history files: no legal content for the model.
const NOISE = /(^|\/)(agents\/|CHANGELOG\.md$|PORTABILITY-MANIFEST\.md$)/i;
const fileCache = new Map<string, string[]>();

/** Every text file of a skill, relative to its folder (SKILL.md first), cached. */
export function skillFiles(directory: string): string[] {
  const cached = fileCache.get(directory);
  if (cached) return cached;
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (TEXT_FILE.test(entry.name)) {
        const relative = path.relative(directory, full).split(path.sep).join("/");
        if (!NOISE.test(relative)) files.push(relative);
      }
    }
  };
  walk(directory, 0);
  files.sort((a, b) => (a === "SKILL.md" ? -1 : b === "SKILL.md" ? 1 : a.localeCompare(b)));
  fileCache.set(directory, files);
  return files;
}

function oneLine(value: unknown, max: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * What the model can use in this turn and where it is: the files of every
 * active skill (modules, references, shared parts), the other skills, the
 * official texts in the local core-law index and the tools. Local models get
 * a short version (simplified mode); hosted models get the full file lists.
 */
export function knowledgeMapPrompt(args: {
  registry: LexSkillRegistry;
  activeSkills: string[];
  local: boolean;
  toolNames: ReadonlySet<string>;
  coreLaw?: KnowledgeMapAct[];
  // Claude with the corpus as its working directory reads files with Read.
  nativeFiles?: boolean;
  // AUTO already lists every skill; leave the catalog out there.
  catalog?: boolean;
  // A step of a workflow pipeline: the files of a skill are named on request (list_legal_resources),
  // not listed in every step's prompt (2026-11-13: 26k characters of file names in each step).
  filesOnRequest?: boolean;
}): string {
  const fileLimit = args.local ? 12 : 150;
  const readHow = args.nativeFiles
    ? "Read <folder>/<plik> (katalog roboczy to korpus skilli)"
    : args.toolNames.has("read_legal_resource")
      ? 'read_legal_resource skill=<nazwa> path=<plik>'
      : null;
  const active = [...new Set(args.activeSkills)].filter((name) => args.registry.get(name));
  const lines: string[] = [
    args.local ? "# MAPA WIEDZY (tryb uproszczony)" : "# MAPA WIEDZY - co masz dostępne w tej sesji",
    "Korzystaj z tych zasobów w całości: gdy skill odsyła do modułu, referencji lub pliku shared, przeczytaj go, zamiast odpowiadać z pamięci."
  ];

  if (active.length) lines.push("", "## Skille aktywne w tej turze (pełne foldery)");
  for (const name of active) {
    const skill = args.registry.get(name)!;
    const folder = path.basename(skill.directory);
    const files = skillFiles(skill.directory).filter((file) => file !== "SKILL.md");
    const shown = args.filesOnRequest ? [] : files.slice(0, fileLimit);
    lines.push(
      `- ${name} (${folder}/): ${files.length} ${files.length === 1 ? "plik" : "plików"} poza SKILL.md` +
        (shown.length ? `: ${shown.join(", ")}${files.length > shown.length ? `, … (+${files.length - shown.length})` : ""}` : "")
    );
  }
  if (readHow) lines.push(`Odczyt plików skilli: ${readHow}.${args.filesOnRequest && args.toolNames.has("list_legal_resources") ? " Lista plików skilla: list_legal_resources." : ""}`);

  const others = args.catalog === false ? [] : [...args.registry.skills.values()]
    .filter((skill) => !active.includes(skill.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (others.length) {
    lines.push("", "## Pozostałe skille w korpusie");
    if (args.local) {
      lines.push(others.map((skill) => skill.name).join(", "));
    } else {
      for (const skill of others) {
        lines.push(`- ${skill.name} (${skillFiles(skill.directory).length} plików) :: ${oneLine(skill.frontmatter.description, 140)}`);
      }
    }
  }

  const acts = (args.coreLaw ?? []).filter((act) => act.articleCount > 0);
  if (acts.length) {
    const domains = new Set(active.filter((name) => isDomainSkill(name)).map((name) => name.slice(0, 5)));
    // Acts added by users have no domain: a local model always sees them.
    // The whole catalogue of in-force acts (eli-catalog.ts) is thousands: the acts of the turn's
    // domains and the users' own are named, the rest counted and found with search_core_law.
    const hostedCap = 80;
    const ofDomains = acts.filter((act) => act.origin === "USER" || act.domains.some((domain) => domains.has(domain.slice(0, 5)))).sort(byUse);
    const relevant = args.local
      ? [
          ...acts.filter((act) => act.origin === "USER").slice(0, 15),
          ...acts
            .filter((act) => act.origin !== "USER" && act.domains.some((domain) => domains.has(domain.slice(0, 5))))
            .slice(0, 15)
        ]
      : acts.length <= hostedCap
        ? acts
        : ofDomains.slice(0, hostedCap);
    // No counts: acts are added in the background every minute or two, and this text precedes the
    // earlier conversation, which the provider reads from its cache only when nothing before it changed.
    lines.push(
      "",
      `## Rdzeń aktów prawnych (lokalnie, teksty z ELI)`,
      ...heldLines(
        [args.local, ...[...domains].sort(), "|", ...acts.filter((act) => act.origin === "USER").map((act) => act.eli)].join(","),
        [...relevant.map(actLine), ...(relevant.length < acts.length ? ["… oraz inne akty (search_core_law)."] : [])]
      ),
      args.toolNames.has("read_core_law_article")
        ? "Brzmienie przepisu: read_core_law_article / search_core_law; aktualność: verify_legal_reference."
        : "Brzmienie przepisu bierz z tych tekstów lub weryfikacji ELI, nigdy z pamięci."
    );
  }

  const groups: Array<[string, string[]]> = [
    ["weryfikacja przepisów i orzeczeń", ["verify_legal_reference", "verify_interpretation", "verify_case_reference", "verify_case_quote", "verify_case_proposition", "check_case_law_currency"]],
    ["orzecznictwo (SAOS, CBOSA, SN)", ["search_case_law", "search_case_law_library"]],
    ["źródła federacyjne MCP (ISAP, EUR-Lex, KRS i inne)", ["list_federated_legal_sources", "search_federated_legal_sources", "get_federated_legal_document", "call_federated_legal_source"]],
    ["wyszukiwanie w internecie i odczyt stron (tropy do sprawdzenia w źródle urzędowym)", ["web_search", "fetch_auxiliary_legal_source"]]
  ];
  const available = groups.filter(([, names]) => names.some((name) => args.toolNames.has(name)));
  if (available.length) {
    lines.push("", "## Narzędzia", ...available.map(([label, names]) => `- ${label}: ${names.filter((name) => args.toolNames.has(name)).join(", ")}`));
  }
  return lines.join("\n");
}
