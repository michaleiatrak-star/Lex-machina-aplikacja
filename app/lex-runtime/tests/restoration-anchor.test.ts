import { describe, expect, it } from "vitest";
import { anchorRestorations, joinRestorations } from "../src/privacy/restoration-anchor.js";

const marksOf = (answer: string, ...values: string[]) => {
  let from = 0;
  return values.map((text) => {
    const start = answer.indexOf(text, from);
    from = start + text.length;
    return { start, end: from, text };
  });
};
const shown = (answer: string, marks: Array<{ start: number; end: number }>) => marks.map((mark) => answer.slice(mark.start, mark.end));

describe("marks of restored data after the answer changed (claim of 2026-12-24)", () => {
  const answer = "Zeznania Oksany Kravchuk i Halina Wesoła. Dowód: Halina Wesoła, protokół.";
  const marks = marksOf(answer, "Oksany Kravchuk", "Halina Wesoła", "Halina Wesoła");

  it("follow a note added before the answer, also when it names the same person", () => {
    const final = `Uwzględniono: świadek Halina Wesoła.\n\n${answer}`;
    const moved = anchorRestorations(final, marks);
    expect(moved.map((mark) => mark.start)).toEqual(marks.map((mark) => mark.start + final.length - answer.length));
    expect(shown(final, moved)).toEqual(["Oksany Kravchuk", "Halina Wesoła", "Halina Wesoła"]);
  });

  it("follow a text removed in the middle and drop a value that is gone", () => {
    const final = answer.replace("Oksany Kravchuk i ", "");
    expect(shown(final, anchorRestorations(final, marks))).toEqual(["Halina Wesoła", "Halina Wesoła"]);
  });

  it("stay as they are in an unchanged answer", () => {
    expect(anchorRestorations(answer, marks)).toEqual(marks);
  });

  it("point at their values in several steps joined into one answer", () => {
    const second = "Pozwana: Halina Wesoła.";
    const joined = joinRestorations([{ text: answer, marks }, { text: second, marks: marksOf(second, "Halina Wesoła") }]);
    const final = `## CP-1c\n\n${answer}\n\n---\n\n## CP-1d\n\n${second}`;
    const moved = anchorRestorations(final, joined);
    expect(shown(final, moved)).toEqual(["Oksany Kravchuk", "Halina Wesoła", "Halina Wesoła", "Halina Wesoła"]);
    expect(moved.at(-1)!.start).toBe(final.lastIndexOf("Halina"));
  });
});
