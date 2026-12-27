import { describe, expect, it } from "vitest";
import { CONTRACT_EDITS_MARKER, contractEditsNotice, splitContractEdits, withContractEdits } from "../src/contract-final-edits.js";
import { answerDocumentMarkup } from "../src/answer-document.js";

// The contract revision of 2026-12-27 (invented parties): the last reading left three changes for the user to copy.
const KEPT = [
  "Poniżej jest pełny tekst umowy.", "", "---", "", "# UMOWA WDROŻENIOWA NR 8/2026", "", "zawarta w Poznaniu pomiędzy stronami.", "",
  "## § 11. Odpowiedzialność", "", "1. Odpowiedzialność jest ograniczona do 360 000 zł.", "2. Do limitu nie wlicza się zwrotu ceny.", "",
  "## § 12. Postanowienia końcowe", "", "1. Zmiany wymagają formy pisemnej.", "", "……………………", "podpisy Stron", "", "---", "", "# Wykaz zmian", "", "- § 11 ust. 2: Do limitu nie wlicza się zwrotu ceny."
].join("\n");

describe("edits of a contract's last reading", () => {
  it("leave the answer and stand in the contract, not in the notes under it", () => {
    const answer = ["Kontrola wykazała jedną lukę w § 11 ust. 2.", "", CONTRACT_EDITS_MARKER, "```json", '{"bylo": "Do limitu nie wlicza się zwrotu ceny.", "ma_byc": "Do limitu nie wlicza się zwrotu ceny z „VAT”.\\n3. Limit nie obejmuje winy umyślnej."}', '{"bylo": "Tego zdania nie ma w umowie.", "ma_byc": "Nowe zdanie."}', "```", "", "⚖️ Ważna informacja: tekst."].join("\n");
    const split = splitContractEdits(answer)!;
    expect(split.text).not.toMatch(/POPRAWKI|bylo|```/u);
    expect(split.text).toContain("⚖️ Ważna informacja");
    expect(split.edits).toHaveLength(2);
    const made = withContractEdits(KEPT, split.edits)!;
    expect(made.applied).toHaveLength(1);
    expect(made.failed.map((edit) => edit.from)).toEqual(["Tego zdania nie ma w umowie."]);
    expect(made.text).toContain("2. Do limitu nie wlicza się zwrotu ceny z „VAT”.\n3. Limit nie obejmuje winy umyślnej.");
    expect(made.text).toContain("- § 11 ust. 2: Do limitu nie wlicza się zwrotu ceny.");
    expect(answerDocumentMarkup(made.text)!.markup).toContain("Limit nie obejmuje winy umyślnej");
    expect(contractEditsNotice(1, made.failed)).toMatch(/naniosła 1 zmianę[\s\S]*Do naniesienia ręcznie/u);
    expect(contractEditsNotice(3, [])).toContain("naniosła 3 zmiany");
    expect(contractEditsNotice(12, [])).toContain("naniosła 12 zmian ");
  });
  it("an answer without the block is untouched", () => {
    expect(splitContractEdits("Tekst zgodny, bez zmian.")).toBeNull();
  });
});
