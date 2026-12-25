import { describe, expect, it } from "vitest";
import { everydayEnglish, polishGlossary, withGlossary } from "../src/national-rag/polish-terms.js";

describe("Polish legal terms in the words of the statutes of Rwanda", () => {
  it("names what a small model mistranslated; the longer term wins", () => {
    expect(polishGlossary("Jaka kara grozi za gwałt?")).toEqual(["gwalt = rape"]);
    expect(polishGlossary("Czy pracodawca może płacić pensję gotówką?")).toEqual(["pracodawca = employer", "pensje = salary"]);
    expect(polishGlossary("Kiedy sąd uchyli wyrok sądu polubownego?").at(-1)).toBe("wyrok sadu polubownego = arbitral award");
    expect(polishGlossary("Ile trwa urlop macierzyński?")).toEqual(["urlop macierzynski = maternity leave"]);
  });
  it("leaves words that only begin alike", () => {
    expect(polishGlossary("najmniej właściwie społeczny zarządzenie wizerunek bieg spraw")).toEqual([]);
    expect(polishGlossary("Z jakich powodów można żądać rozwodu?")).toEqual(["jakich powodow = grounds", "rozwodu = divorce"]);
    expect(polishGlossary("How long is maternity leave?")).toEqual([]);
  });
  it("gives the statute's word for an everyday English one", () => {
    expect(everydayEnglish("How long is the probation of a civil servant?")).toEqual(["civil servant = public servant"]);
    expect(everydayEnglish("Can my landlord evict me?")).toEqual(["landlord = lessor"]);
    expect(everydayEnglish("How long is maternity leave?")).toEqual([]);
  });
  it("adds the terms to the search beside the model's own", () => {
    expect(withGlossary({ question: "What is the penalty for rape?", terms: "sexual offences" }, ["gwalt = rape", "rozboj = theft with violence / robbery"])).toEqual({ question: "What is the penalty for rape?", terms: "rape, theft with violence, sexual offences" });
    expect(withGlossary(null, ["gwalt = rape"])).toBeNull();
  });
});
