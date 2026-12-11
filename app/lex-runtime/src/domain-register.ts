// A domain's SKILL.md as the model reads it on demand (read_legal_resource), user 2026-12-11: the
// module register (60-80% of the file: DR-03 27 of 36 thousand characters) goes as an index of
// names with a line of description, and an index entry of a segment the matter does not touch
// (petty offences in a criminal case, the execution of sentences, fiscal offences) is left out with
// a note. The model pulls the module it needs with the tool; nothing is cut from the modules.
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
