import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RestorationReview, type ReviewMark } from "./RestorationReview.js";

const content = "## Pozew\n\nWstęp bez danych **pogrubiony**.\n**Świadek:** Jan Kowalski [[LEXDOCREF:docref_1]] i Anna Lis.\nKoniec.\n| Prezes | Oksana Kravchuk | dowód |";
const mark = (value: string, confidence = 1): ReviewMark => ({
  start: content.indexOf(value), end: content.indexOf(value) + value.length, kind: "PERSON", confidence, source: "rule"
}) as unknown as ReviewMark;
const marks = [mark("Jan Kowalski", 0.3), mark("Anna Lis"), mark("Oksana Kravchuk")];
const render = (defaultOpen?: boolean) =>
  renderToStaticMarkup(<RestorationReview content={content} marks={marks} {...(defaultOpen === undefined ? {} : { defaultOpen })} onCorrect={async () => undefined} />);

describe("restored data under an answer (claim of 2026-12-24)", () => {
  it("shows only the lines with restored data, without the answer's notation", () => {
    const text = render(true).replace(/<br\/?>/gu, "\n").replace(/<[^>]+>/gu, "");
    expect(text).toContain("Świadek: Jan Kowalski  i Anna Lis.\nOksana Kravchuk · dowód".replace("\nOksana", "\nPrezes · Oksana"));
    expect(text).not.toMatch(/\*\*|LEXDOCREF|Wstęp bez danych|Koniec|## /u);
  });

  it("stays closed until opened, also with a form to check", () => {
    expect(render()).not.toContain("restoration-text");
  });
});
