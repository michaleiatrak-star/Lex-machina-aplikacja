// A module the instructions already hold is not written into them a second time: the later copy becomes
// a pointer to the first, with the lines the first does not have.

const LONG_SECTION = 2_500;
const same = (paragraph: string) => paragraph.replace(/\s+/gu, " ").trim();

/** The instructions with every long section (a "# " heading and its text) kept at its first place only. */
export function withoutRepeatedModules(prompt: string): string {
  const seen = new Map<string, Set<string>>();
  return prompt
    .split(/\n\n(?=# )/u)
    .map((section) => {
      const heading = same(section.split("\n", 1)[0] ?? "");
      const paragraphs = section.split(/\n{2,}/u);
      const first = seen.get(heading);
      if (section.length < LONG_SECTION || !heading.startsWith("# ")) return section;
      if (!first) {
        seen.set(heading, new Set(paragraphs.map(same)));
        return section;
      }
      const missing = paragraphs.slice(1).filter((paragraph) => same(paragraph) && !first.has(same(paragraph)));
      // Another text under the same heading (a longer or newer version) stays whole.
      if (missing.join("").length > section.length * 0.1) {
        for (const paragraph of paragraphs) first.add(same(paragraph));
        return section;
      }
      return [heading, "(Pełna treść tego modułu jest wyżej w tych instrukcjach, pod tym samym nagłówkiem; obowiązuje także tutaj.)", ...missing].join("\n\n");
    })
    .join("\n\n");
}
