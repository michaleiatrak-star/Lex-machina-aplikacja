// A domain's SKILL.md as the model reads it on demand (read_legal_resource), user 2026-12-11: the
// module register (60-80% of the file: DR-03 27 of 36 thousand characters) goes as an index of
// names with a line of description, and an index entry of a segment the matter does not touch
// (petty offences in a criminal case, the execution of sentences, fiscal offences) is left out with
// a note. The model pulls the module it needs with the tool; nothing is cut from the modules.
import { activeJurisdictionPack } from "./jurisdiction.js";
import { compactForModel } from "./skill-sections.js";

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/ł/gu, "l");

/** A segment of a domain: its modules by name, and the words of a matter that touches it. */
type Segment = { domain: string; label: string; modules: RegExp; signal: RegExp };

export const DOMAIN_SEGMENTS: readonly Segment[] = [
  {
    domain: "dr-03",
    label: "wykroczenia (KW, KPW, mandaty)",
    modules: /^mod-(?:KW|KPW|KW-KPW)-|^mod-grzywny-mandaty/u,
    signal: /wykrocz|mandat|\bkpw\b|\bkw\b|kodeks\w* wykroczen|sad\w* grodzk|przekrocz\w* predkos|parkow|zaklocen\w* (?:spokoju|ciszy)|nagan|wniosek o ukaranie|szkod\w* (?:do|ponizej) 800/u
  },
  {
    domain: "dr-03",
    label: "wykonanie kar (KKW)",
    modules: /^mod-KKW-/u,
    signal: /odbyw|wykonan\w* (?:kary|wyroku)|zaklad\w* karn|wiezien|dozor\w* elektron|przedterminow|odroczen\w* (?:wykonania )?kary|przerw\w* w (?:wykonaniu|odbywaniu)|\bkkw\b|kurator|zastepcz\w* kar|prace spoleczn|prac\w* spolecznie|osadzon/u
  },
  {
    domain: "dr-03",
    label: "przestępstwa skarbowe (KKS)",
    modules: /^mod-KKS-/u,
    signal: /skarbow|\bvat\b|akcyz|podat|\bclo\b|\bcla\b|celn|\bkks\b|fiskus|faktur|hazard|pranie|\baml\b/u
  }
];

export type DomainSkillView = { text: string; omitted: Array<{ label: string; modules: string[] }> };

/**
 * The domain SKILL.md for the model: the register as an index, without the index entries of a
 * segment the case text does not touch. With no case text every entry stays (the matter is not
 * known yet: the model pulls what it needs).
 */
export function domainSkillForModel(text: string, domain: string, caseText: string): DomainSkillView {
  // LEX_DR_ON_DEMAND=0: the file whole, as before 0.2.42.
  if (process.env.LEX_DR_ON_DEMAND === "0") return { text, omitted: [] };
  const compact = compactForModel(text, undefined, new Set(), undefined, new Set(["REJESTR-MODULOW"])).text;
  const matter = fold(caseText);
  const segments = matter.trim() ? DOMAIN_SEGMENTS.filter((segment) => domain.startsWith(segment.domain) && !segment.signal.test(matter)) : [];
  if (!segments.length) return { text: compact, omitted: [] };
  const omitted = segments.map((segment) => ({ label: segment.label, modules: [] as string[] }));
  const lines = compact.split("\n").filter((line) => {
    const name = /^- (mod-[\w.-]+)/u.exec(line)?.[1];
    if (!name) return true;
    const at = segments.findIndex((segment) => segment.modules.test(name));
    if (at < 0) return true;
    omitted[at]!.modules.push(name);
    return false;
  });
  const left = omitted.filter((item) => item.modules.length);
  if (!left.length) return { text: compact, omitted: [] };
  // The note stands right after the index (its last entry), before the next section.
  const lastEntry = lines.reduce((last, line, index) => (/^- mod-/u.test(line) ? index : last), -1);
  const note = `- [pominięte w indeksie, sprawa ich nie dotyczy: ${left
    .map((item) => `${item.label}: ${item.modules.length} mod.`)
    .join("; ")} — gdy sprawa jednak ich dotyczy, wczytaj moduł narzędziem read_legal_resource po nazwie]`;
  lines.splice(lastEntry + 1, 0, note);
  return { text: lines.join("\n"), omitted: left };
}

// The jurisdiction facade (prawo-polskie-v2/SKILL.md) as the model gets it with the prompt, user
// 2026-12-11. Its only per-case content is the phrase table (Routing błyskawiczny) that picks the DR;
// the modules come from the chosen DR's own index. With the domain settled by the application (its
// act modules preloaded) the table is a pointer: the model reads the file with the tool only when the
// case names another domain. On doubt it stays whole: the model settles the domain with it. The
// sections on keeping the skill itself (its audit decision, the DR -> map -> audit protocol) never
// concern a case and go as a one-line note.
const FACADE_UPKEEP = [/^## ⛔ DECYZJA ZAPISANA — ZAKRES /u, /^## Protokół integracji DR /u];
const FACADE_ROUTING = /^## Routing błyskawiczny\s*$/u;

/** The title of the full phrase table given with the turn. */
export const FACADE_TABLE_TITLE = "ROUTING BŁYSKAWICZNY — PEŁNA TABELA";

/**
 * The phrase table alone, for a turn whose domain the application did not settle. The facade in the cached head is
 * the same in every turn: whole in one and short in the next, it made the follow-up write everything anew (2026-12-29).
 */
export function facadeRoutingTable(text: string): string {
  if (process.env.LEX_DR_ON_DEMAND === "0") return "";
  const lines = text.split("\n");
  const from = lines.findIndex((line) => FACADE_ROUTING.test(line));
  if (from < 0) return "";
  const rest = lines.slice(from + 1);
  const to = rest.findIndex((line) => /^## /u.test(line));
  return `# ${FACADE_TABLE_TITLE} (${activeJurisdictionPack()}/SKILL.md)\n\n${(to < 0 ? rest : rest.slice(0, to)).join("\n").trim()}`;
}

export function facadeForModel(text: string, settled: boolean): string {
  if (process.env.LEX_DR_ON_DEMAND === "0") return text;
  const out: string[] = [];
  let skipping: "upkeep" | "routing" | null = null;
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^```/u.test(line)) fence = !fence;
    const heading = !fence && /^## /u.test(line);
    if (heading) {
      skipping = null;
      if (FACADE_UPKEEP.some((pattern) => pattern.test(line))) {
        skipping = "upkeep";
        out.push(`${line}\n\n[sekcja utrzymania skilla (audyt, synchronizacja map) — nie dotyczy sprawy, pominięta]\n`);
        continue;
      }
      if (settled && FACADE_ROUTING.test(line)) {
        skipping = "routing";
        out.push(
          `${line}\n\n[tabela fraz wykonana przez aplikację na tej sprawie — dziedzina i jej moduły w sekcji „DZIEDZINA I MODUŁ AKTU”; ` +
            `gdy aplikacja dziedziny nie ustaliła, pełna tabela stoi niżej w sekcji „${FACADE_TABLE_TITLE}”. ` +
            "Gdy treść sprawy wskazuje inną lub dodatkową dziedzinę, wczytaj ten plik narzędziem read_legal_resource " +
            `(skill ${activeJurisdictionPack()}, SKILL.md) i wybierz z pełnej tabeli.]\n`
        );
        continue;
      }
    }
    if (!skipping) out.push(line);
  }
  return out.join("\n");
}
