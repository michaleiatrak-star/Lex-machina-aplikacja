import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { flashDomains, parseFlashRouting } from "../src/domain-module-map.js";

// Common non-legal words (20 000 most frequent Polish words, FrequencyWords pl / OpenSubtitles 2018)
// that a one-word flash phrase reached through its stem (scan 2026-12-19). Each must route nowhere
// by that phrase, while the phrase's own forms still do.
const rows = parseFlashRouting(
  fs.readFileSync(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana/prawo-polskie-v2/SKILL.md"), "utf8")
);
const phrasesOf = (text: string) => flashDomains(rows, text).flatMap((row) => row.matched.map((phrase) => phrase.toLowerCase()));

const FALSE: Array<[string, string[]]> = [
  ["posłowie", ["posłuchaj", "poślubić", "posłał"]],
  ["chwilówka", ["chwilowo"]],
  ["dług", ["długa", "długie", "długiej", "długim", "długich"]],
  ["komisant", ["komisarz", "komisariat", "komisariacie"]],
  ["reklamacja", ["reklama"]],
  ["spadek", ["spędzić", "spada", "spadł", "spadnie", "spadają"]],
  ["zachowek", ["zachować", "zachowuje", "zachowanie"]],
  ["nieletniego", ["niełatwo"]],
  ["przełożony", ["przełożyć"]],
  ["renta", ["rentgen"]],
  ["kierownik", ["kierownicę", "kierownicą"]],
  ["zasiłek", ["zasilanie"]],
  ["starostwo", ["starość", "starości"]],
  ["globe", ["global"]],
  ["jedz", ["jedź", "jedz"]],
  ["rio", ["rio"]],
  ["zachem", ["zachód", "zachwycony", "zachorował"]],
  ["kamieniołom", ["kamienie", "kamieniem"]],
  ["las", ["laska", "łaski", "laser"]],
  ["myśliwy", ["myśliwce"]],
  ["odpady", ["odpada", "odpadł"]],
  ["wiata", ["wiatr", "wietrze", "wietnamie"]],
  ["wycieczka", ["wyciąć"]],
  ["szkoła", ["szkolenie"]],
  ["mica", ["michel", "mickey"]],
  ["sąd", ["sądzę", "sądzi", "sądząc", "sądzić", "sądził"]],
  ["rezerwa", ["rezerwację"]],
  ["dyplomata", ["dyplom"]],
  ["strategia", ["stratę"]],
  ["prasa", ["presja", "presję"]]
];
const TRUE: Array<[string, string[]]> = [
  ["dług", ["długi", "długu", "długów"]],
  ["spadek", ["spadek", "spadku", "spadkiem"]],
  ["zachowek", ["zachowek", "zachowku"]],
  ["renta", ["renta", "renty"]],
  ["kierownik", ["kierownik", "kierownika"]],
  ["zasiłek", ["zasiłek", "zasiłku"]],
  ["starostwo", ["starostwo", "starostwa"]],
  ["jedz", ["JEDZ"]],
  ["rio", ["RIO"]],
  ["zachem", ["Zachem", "Zachemu"]],
  ["kamieniołom", ["kamieniołom", "kamieniołomu"]],
  ["las", ["las", "lasu", "lasy"]],
  ["odpady", ["odpady", "odpadów"]],
  ["wiata", ["wiata", "wiaty"]],
  ["sąd", ["sąd", "sądu", "sądzie"]],
  ["prasa", ["prasa", "prasie"]],
  ["strategia", ["strategia", "strategii"]]
];

describe("common non-legal words do not route (false friends)", () => {
  it.each(FALSE)("%s: not by %j", (phrase, words) => {
    for (const word of words) expect(phrasesOf(`Mam pytanie: ${word} wczoraj.`), word).not.toContain(phrase);
  });
  it.each(TRUE)("%s: still by %j", (phrase, words) => {
    for (const word of words) expect(phrasesOf(`Mam pytanie: ${word} wczoraj.`), word).toContain(phrase);
  });
});
