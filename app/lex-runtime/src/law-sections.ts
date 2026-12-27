import fs from "node:fs";
import type { LexSkillRegistry } from "./registry.js";

// The tools of the skills keep the method; the law moved to the jurisdiction's package, one section per tool file, and
// the tool file says "view JUR:<key> (sekcja „…”)". The model got the file and not the section: every simple letter went
// out without the bases, fees and time limits of its own template (measured 2026-12-27: 0% in all 14 of the 22 tested requests whose template has them).

const SECTION = /^(?=## )/mu;
const OWN_KEY = /`JUR:([a-z0-9-]+)`/gu;
const POINTER = /view\s+`?JUR:([a-z0-9-]+)/gu;

/** The section of a jurisdiction file written for one key; null for a key that names a whole file. */
export function lawSection(registry: LexSkillRegistry, key: string): string | null {
  const target = registry.jurisdictionModules().get(`JUR:${key}`);
  if (!target) return null;
  let text: string;
  try {
    const file = registry.resolveResource("shared", target);
    if (!file) return null;
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  for (const section of text.split(SECTION).filter((part) => part.startsWith("## "))) {
    // "*Moduł `JUR:<key>` — wydzielone …": the note right under the heading names the section's own key.
    const note = /^## [^\n]*\n+(\*?Moduł[^\n]*)/u.exec(section)?.[1];
    if (note && [...note.matchAll(OWN_KEY)].some((match) => match[1] === key)) return section.trim();
  }
  return null;
}

/** The sections the text tells the model to open, except those already in `inContext`. */
export function lawSectionsFor(registry: LexSkillRegistry, text: string, inContext = text): Array<{ key: string; text: string }> {
  const found: Array<{ key: string; text: string }> = [];
  for (const key of new Set([...text.matchAll(POINTER)].map((match) => match[1]!))) {
    const section = lawSection(registry, key);
    if (section && !inContext.includes(section)) found.push({ key, text: section });
  }
  return found;
}

export function lawSectionsPrompt(sections: ReadonlyArray<{ key: string; text: string }>): string {
  if (!sections.length) return "";
  return [
    "# PRZEPISY DO WCZYTANYCH PLIKÓW — sekcje prawa krajowego, które te pliki każą otworzyć (`view JUR:…`); aplikacja je wczytała, nie otwieraj ich ponownie",
    ...sections.map((section) => `<!-- JUR:${section.key} -->\n${section.text}`)
  ].join("\n\n");
}
