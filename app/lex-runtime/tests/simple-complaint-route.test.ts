import { expect, it } from "vitest";
import { draftsCourtPleading, simpleComplaint } from "../src/routing-materials.js";

// Live run 2026-12-27: "Napisz skargę na czynność komornika" with the case's files started the staged
// pleading because of the word "skargę", although the router had chosen the simple catalogue.
it("a complaint of the simple catalogue is not staged as a pleading, an objection and a cassation complaint are", () => {
  const complaint = "Napisz skargę na czynność komornika w imieniu Eweliny Sochy.";
  expect(draftsCourtPleading(complaint)).toBe(true);
  expect(simpleComplaint(complaint, "pisma-proste-v2")).toBe(true);
  expect(simpleComplaint("Napisz skargę kasacyjną od wyroku.", "pisma-procesowe-v3")).toBe(false);
  expect(simpleComplaint("Napisz sprzeciw od nakazu zapłaty.", "pisma-proste-v2")).toBe(false);
  expect(simpleComplaint(complaint, undefined)).toBe(false);
});
