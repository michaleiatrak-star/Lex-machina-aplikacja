import { describe, expect, it } from "vitest";
import { resolveActByTitle } from "../src/core-law-verification.js";

const act = (eli: string, title: string) => ({ eli, title, articleCount: 100 }) as never;
const index = {
  summaries: () => [
    act("DU/2023/725", "Obwieszczenie Marszałka Sejmu z dnia 10 marca 2023 r. w sprawie ogłoszenia jednolitego tekstu ustawy o ochronie praw lokatorów, mieszkaniowym zasobie gminy i o zmianie Kodeksu cywilnego"),
    act("DU/2026/1263", "Obwieszczenie Marszałka Sejmu z dnia 1 września 2026 r. w sprawie ogłoszenia jednolitego tekstu ustawy o podatku od towarów i usług"),
    act("DU/2021/2076", "Ustawa z dnia 29 października 2021 r. o zmianie ustawy o podatku od towarów i usług oraz niektórych innych ustaw"),
    act("DU/2024/1", "Obwieszczenie Marszałka Sejmu z dnia 2 stycznia 2024 r. w sprawie ogłoszenia jednolitego tekstu ustawy o ochronie konkurencji i konsumentów")
  ]
};

// Live contract test 2026-12-03: "art. 6 ust. 4 ustawy o ochronie praw lokatorów mówi o zwrocie" left
// the provision ⚠️ although the copy holds it; "ustawa o podatku od towarów i usług" named an amending act.
describe("akt po tytule w kopii ELI", () => {
  it("słowa zdania po nazwie aktu nie psują dopasowania", () => {
    expect(resolveActByTitle(index, "ustawy o ochronie praw lokatorów mówi o zwrocie")).toBe("DU/2023/725");
    expect(resolveActByTitle(index, "ustawy o podatku od towarów i usług nakłada")).toBe("DU/2026/1263");
  });

  it("ustawa zmieniająca tylko wtedy, gdy o zmianę chodzi", () => {
    expect(resolveActByTitle(index, "ustawa o podatku od towarów i usług")).toBe("DU/2026/1263");
    expect(resolveActByTitle(index, "ustawy o zmianie ustawy o podatku od towarów i usług")).toBe("DU/2021/2076");
  });

  it("ustawa nazwana samą datą to ustawa z tego dnia albo żadna (na żywo 2026-12-29: Prawo o stowarzyszeniach)", () => {
    expect(resolveActByTitle(index, "ustawy z 13.04.2018 r")).toBeNull();
    expect(resolveActByTitle(index, "ustawy z dnia 13 kwietnia 2018 r.")).toBeNull();
    expect(resolveActByTitle(index, "ustawy")).toBeNull();
    expect(resolveActByTitle(index, "ustawy z 29.10.2021 r.")).toBe("DU/2021/2076");
    expect(resolveActByTitle(index, "ustawy z 11.03.2004 r. o podatku od towarów i usług")).toBe("DU/2026/1263");
  });
});

it("a code is matched to the code, not to the act that introduces it nor to one of the same stem", () => {
  const act = (eli: string, title: string) => ({ eli, title, status: "obowiązujący", articleCount: 10 });
  const index = {
    summaries: () => [
      act("DU/2011/113", "Ustawa z dnia 5 stycznia 2011 r. - Przepisy wprowadzające ustawę - Kodeks wyborczy"),
      act("DU/2002/984", "Ustawa z dnia 20 czerwca 2002 r. o bezpośrednim wyborze wójta, burmistrza i prezydenta miasta"),
      act("DU/2025/365", "Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 5 marca 2025 r. w sprawie ogłoszenia jednolitego tekstu ustawy - Kodeks wyborczy")
    ]
  } as unknown as Parameters<typeof resolveActByTitle>[0];
  expect(resolveActByTitle(index, "Kodeksu wyborczego")).toBe("DU/2025/365");
  expect(resolveActByTitle(index, "Przepisy wprowadzające ustawę Kodeks wyborczy")).toBe("DU/2011/113");
});
