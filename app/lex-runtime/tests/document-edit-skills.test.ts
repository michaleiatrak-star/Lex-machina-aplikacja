import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { asksToEdit, genericEdit } from "../src/document-edit.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

// Requests to edit, correct, change, rebuild or extend a document, as users type them -> the skill
// that holds that work, also when no document came with the message: the skill asks for it (user,
// 2026-12-24: "analogiczne prośby o redagowanie, korektę, zmianę, przebudowę, dodanie fragmentu").
const EDITS: Record<string, string[]> = {
  "pisma-procesowe-v3": [
    "Popraw pozew",
    "Popraw mój pozew o zapłatę",
    "Zrób korektę pozwu",
    "Zredaguj uzasadnienie pozwu",
    "Przeredaguj apelację",
    "Przebuduj apelację, żeby zarzuty były na początku",
    "Zmień żądanie pozwu na 50 000 zł",
    "Dodaj do pozwu wniosek o przesłuchanie świadka",
    "Dopisz do pozwu wniosek o zabezpieczenie",
    "Dodaj zarzut naruszenia prawa materialnego do apelacji",
    "Dopisz fragment o przedawnieniu do odpowiedzi na pozew",
    "Napisz dodatkowy akapit do uzasadnienia apelacji",
    "Skróć odpowiedź na pozew do 5 stron",
    "Rozbuduj uzasadnienie skargi kasacyjnej",
    "Usuń z pozwu punkt o odsetkach",
    "Uzupełnij pozew o dowody",
    "Zaktualizuj pozew o nową kwotę",
    "Popraw błędy w zażaleniu na postanowienie sądu",
    "Popraw styl w pozwie",
    "Przerób pozew o zapłatę na pozew w postępowaniu upominawczym",
    "Rozwiń zarzuty w skardze do WSA",
    "Popraw pismo procesowe",
    "Dodaj wnioski dowodowe do pisma procesowego",
    "Przygotuj poprawioną wersję pozwu",
    "Wstaw do apelacji fragment o błędnej ocenie dowodów",
    "Przepisz uzasadnienie pozwu prostszym językiem",
    "Chcę zmienić pozew",
    "Możesz poprawić moją apelację?",
    "Proszę o korektę pozwu",
    "Potrzebuję korekty apelacji"
  ],
  "pisma-proste-v2": [
    "Popraw wezwanie do zapłaty",
    "Popraw moje wezwanie do zapłaty",
    "Zrób korektę reklamacji",
    "Skróć reklamację",
    "Dodaj do wezwania do zapłaty termin 7 dni",
    "Dopisz do reklamacji żądanie zwrotu pieniędzy",
    "Zmień wypowiedzenie umowy najmu na wypowiedzenie ze skutkiem natychmiastowym",
    "Przeredaguj skargę do pracodawcy",
    "Uzupełnij wniosek o urlop bezpłatny",
    "Popraw wniosek o udostępnienie informacji publicznej",
    "Popraw list do dłużnika",
    "Napisz wezwanie jeszcze raz, ale ostrzej",
    "Popraw oświadczenie o odstąpieniu od umowy",
    "Proszę o korektę wezwania do zapłaty",
    "Popraw sprzeciw od nakazu zapłaty"
  ],
  "analizator-umow-v1": [
    "Popraw umowę",
    "Popraw § 5 umowy najmu",
    "Zmień umowę zlecenia",
    "Zmień w umowie termin płatności na 14 dni",
    "Dodaj do umowy karę umowną",
    "Dopisz do umowy klauzulę poufności",
    "Dopisz paragraf o zakazie konkurencji",
    "Usuń z umowy karę umowną",
    "Przebuduj umowę na B2B",
    "Skróć umowę",
    "Zrób korektę umowy o dzieło",
    "Zredaguj paragraf o odpowiedzialności",
    "Napisz dodatkową klauzulę do umowy",
    "Napisz klauzulę o rozwiązaniu umowy",
    "Przerób umowę o dzieło na umowę zlecenia",
    "Uzupełnij regulamin sklepu o zwroty",
    "Popraw regulamin pracy",
    "Popraw politykę prywatności",
    "Zaktualizuj regulamin sklepu do nowych przepisów",
    "Dodaj punkt do ugody",
    "Popraw pełnomocnictwo",
    "Rozbuduj klauzulę RODO",
    "Popraw testament",
    "Zmień uchwałę wspólników",
    "Przygotuj poprawioną wersję umowy",
    "Zaproponuj zmiany do umowy najmu",
    "Proszę o korektę umowy",
    "Możesz poprawić umowę najmu?",
    "Wstaw do umowy klauzulę o sile wyższej",
    "Przepisz umowę prostszym językiem"
  ],
  "chronologia-sprawy-v1": ["Dodaj do chronologii sprawy datę wypowiedzenia", "Popraw chronologię sprawy"],
  "raport-klienta-v1": ["Popraw raport dla klienta", "Skróć raport dla klienta"],
  "przesluchanie-swiadkow-v2-min90": ["Dodaj pytania do świadka o godzinę spotkania", "Popraw pytania do świadka"],
  // A question about changing something is no edit of a document.
  "null": [
    "Czy pracodawca może zmienić umowę bez mojej zgody?",
    "Jak zmienić nazwisko po rozwodzie?",
    "Popraw humor",
    "Zmień kodeks pracy"
  ]
};

// No kind of document named: the thread's earlier work continues, else the letters' skill asks for the text.
const GENERIC = [
  "Popraw pismo do urzędu",
  "Popraw pismo",
  "Zredaguj to pismo",
  "Skróć to pismo",
  "Dodaj akapit do pisma",
  "Dopisz do pisma, że czekam na odpowiedź 14 dni",
  "Zrób korektę dokumentu",
  "Zmień ten dokument",
  "Przebuduj to pismo",
  "Dodaj fragment do dokumentu",
  "Możesz poprawić moje pismo do spółdzielni?"
];

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const executor = new SafeSessionExecutor(registry, new ProviderGateway(new ProviderRegistry()));

describe("a document to edit goes to its skill", () => {
  it.each(Object.entries(EDITS))("%s", (skill, requests) => {
    const missed = requests.map((request) => [request, String(executor.executiveSkillFor(request))]).filter(([, found]) => found !== skill);
    expect(missed).toEqual([]);
  }, 60_000);

  it("an unnamed document", () => {
    expect(GENERIC.filter((request) => !genericEdit(request))).toEqual([]);
    for (const request of ["Popraw humor", "Popraw pozew", "Przerób to na dokument Word", "Co poprawić w tym piśmie?"]) expect(genericEdit(request), request).toBe(false);
    for (const request of ["Jak zmienić umowę?", "Zamień to na plik docx", "Napisz pozew"]) expect(asksToEdit(request), request).toBe(false);
  });
});
