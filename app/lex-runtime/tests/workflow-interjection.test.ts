import { describe, expect, it } from "vitest";
import { interjectionBlock, interjectionLabel, splitMarkedInterjection, workflowInterjection } from "../src/workflow-interjection.js";
import { requestedPart } from "../src/long-document.js";
import { continuesPipeline } from "../src/pleading-standard.js";
import { caseWorkBlock, recordCaseWork } from "../src/case-work.js";

const thread = (assistant: string, user: string) => `Użytkownik: Przeprowadź analizę sądową sprawy.\n\nAsystent: ${assistant}\n\nUżytkownik: ${user}`;
const STEP_DONE = "Przejście I zakończone: mapa faktyczna gotowa. ⚖️ Następny krok: Przejście II.";

describe("an interjection between a running workflow's steps", () => {
  it("takes supplementary information as an element of its own", () => {
    const text = "Uzupełniam: pozwany zapłacił 5 000 zł w dniu 3 marca 2026 r. przelewem.";
    const found = workflowInterjection(text, thread(STEP_DONE, text), "PASS_II_SOURCES_VERIFIED");
    expect(found).toEqual({ kind: "INFORMACJA", text, checkpoint: "PASS_II_SOURCES_VERIFIED" });
  });

  it("takes an additional instruction, also one naming the later steps", () => {
    const text = "W dalszych krokach uwzględnij też art. 361 § 2 k.c. i utracone korzyści.";
    expect(workflowInterjection(text, thread(STEP_DONE, text), "PASS_II_SOURCES_VERIFIED")?.kind).toBe("POLECENIE");
  });

  it("leaves the workflow's ordinary moves alone", () => {
    for (const text of ["Kontynuuj.", "tak", "Dokończ analizę dokumentu „umowa.pdf” od strony 12.", "Nowa sprawa: najem lokalu", "Odpowiedzi do CP-1a: A. tak B. nie", "A. tak; B. 2026-03-01"]) {
      expect(workflowInterjection(text, thread(STEP_DONE, text), "X"), text).toBeNull();
    }
  });

  it("takes a reply to the step's own question as the step's answer", () => {
    const asked = "Przed Przejściem II potrzebuję jednej informacji: czy umowa była zawarta na piśmie? [CZEKAM NA ODPOWIEDŹ]";
    expect(workflowInterjection("Na piśmie, 12 stycznia 2026 r.", thread(asked, "Na piśmie, 12 stycznia 2026 r."), "X")).toBeNull();
  });

  it("gives the step a block that marks it as an interjection and keeps it in the work register", () => {
    const found = workflowInterjection("Pamiętaj, że klient jest konsumentem.", thread(STEP_DONE, "Pamiętaj, że klient jest konsumentem."), "PASS_II_SOURCES_VERIFIED")!;
    const block = interjectionBlock(found, "Analiza sądowa");
    expect(block).toContain("WTRĄCENIE UŻYTKOWNIKA MIĘDZY KROKAMI ŚCIEŻKI „Analiza sądowa” — DODATKOWE POLECENIE");
    expect(block).toContain("przed krokiem PASS_II_SOURCES_VERIFIED");
    const work = recordCaseWork([], { now: "2026-12-21T12:00:00.000Z", interjections: [interjectionLabel(found, "Analiza sądowa")] });
    expect(work.map((item) => item.kind)).toEqual(["INTERJECTION"]);
    expect(caseWorkBlock(work)).toContain("WTRĄCENIE UŻYTKOWNIKA (obowiązuje w dalszych krokach): polecenie wtrącone w „Analiza sądowa” przed krokiem PASS_II_SOURCES_VERIFIED: Pamiętaj, że klient jest konsumentem.");
  });

  it("splits the interjection queued during a running step from the step's own message", () => {
    const envelope = '__LEX_SKILLS_V1__ {"auto":true}\n';
    const step = thread("**Część 2 z 3 — Regulamin**", "Kontynuuj: napisz część 3 z 3.\n\nWtrącenie: Uwzględnij w dalszych częściach, że sklep sprzedaje też konsumentom z Niemiec.");
    const split = splitMarkedInterjection(envelope + step)!;
    expect(split.text).toBe("Uwzględnij w dalszych częściach, że sklep sprzedaje też konsumentom z Niemiec.");
    expect(split.query.endsWith("Użytkownik: Kontynuuj: napisz część 3 z 3.")).toBe(true);
    // The long letter finds its part again, the workflow its continuation.
    const state = { plan: { tytul: "Regulamin", czesci: [{ czesc: 1 }, { czesc: 2 }, { czesc: 3 }] }, parts: [{ k: 1, text: "" }, { k: 2, text: "" }] } as never;
    expect(requestedPart("Kontynuuj: napisz część 3 z 3.", state)).toBe(3);
    const workflow = splitMarkedInterjection(thread(STEP_DONE, "Kontynuuj.\n\nWtrącenie: Pozwany zapłacił 5 000 zł."))!;
    expect(continuesPipeline(workflow.query.slice(workflow.query.lastIndexOf("Użytkownik: ") + 12))).toBe(true);
    expect(workflowInterjection("Kontynuuj.", workflow.query, "X", workflow.text)).toEqual({ kind: "INFORMACJA", text: "Pozwany zapłacił 5 000 zł.", checkpoint: "X" });
    // A user's own "Wtrącenie:" after a message of their own stays as written.
    expect(splitMarkedInterjection(thread(STEP_DONE, "Mam pytanie.\n\nWtrącenie: coś"))).toBeNull();
    expect(splitMarkedInterjection(thread(STEP_DONE, "Kontynuuj."))).toBeNull();
  });
});
