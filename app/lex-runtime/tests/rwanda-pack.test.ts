import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseFlashRouting, rankDomains, suggestDomainModules, type FlashRoute } from "../src/domain-module-map.js";
import { polishTopics } from "../src/national-rag/polish-topics.js";
import { LexSkillRegistry } from "../src/registry.js";

// The Rwandan law package of the repository's own corpus: a question reaches its domain and module.
const root = path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana");
const QUESTIONS: Array<[string, string, string]> = [
  ["rw-04", "mod-rozwiazanie-umowy-spory", "Pracodawca w Kigali zwolnił mnie bez wypowiedzenia, jaka odprawa mi się należy?"],
  ["rw-04", "mod-rozwiazanie-umowy-spory", "Employer terminated my employment contract without notice, what can I claim?"],
  ["rw-02", "mod-spolki", "Chcę założyć spółkę w Rwandzie, ilu dyrektorów potrzebuję?"],
  ["rw-02", "mod-umowy", "Kontrahent nie wykonał umowy sprzedaży, czy mogę żądać odszkodowania?"],
  ["rw-03", "mod-kpk-dochodzenie-zatrzymanie-areszt", "Policja zatrzymała brata, jak długo może trwać areszt tymczasowy?"],
  ["rw-03", "mod-kk-przeciwko-osobie", "Sąsiad pobił mnie i ukradł telefon, co mu grozi?"],
  ["rw-05", "mod-imigracja-emigracja", "Odmówiono mi wizy pracowniczej w Rwandzie, jak się odwołać?"],
  ["rw-06", "mod-vat", "Jaka jest stawka VAT i kiedy trzeba się zarejestrować?"],
  ["rw-07", "mod-zamowienia-odwolania-umowa-wykluczenie", "Przegraliśmy przetarg, do kogo i w jakim terminie odwołanie w przetargu?"],
  ["rw-08", "mod-dystrykt", "Kto powołuje burmistrza dystryktu?"],
  ["rw-09", "mod-wywlaszczenie-wycena", "Dystrykt wywłaszcza moją działkę pod drogę, jak liczy się odszkodowanie?"],
  ["rw-10", "mod-leki-zywnosc-rwanda-fda", "Czy lek trzeba zarejestrować w Rwanda FDA?"],
  ["rw-11", "mod-dane-osobowe", "Wyciekły dane osobowe klientów, komu zgłosić naruszenie danych?"],
  ["rw-12", "mod-zawody-zaufania-publicznego", "Które zawody zaufania publicznego mają w Rwandzie samorząd zawodowy?"],
  ["rw-12", "mod-komornicy", "Ile bierze komornik za egzekucję?"],
  ["rw-13", "mod-bron-ochrona-prywatna", "Pozwolenie na broń w Rwandzie"],
  ["rw-14", "mod-orzeczenia-zagraniczne-prawo-wlasciwe", "Czy wyrok polskiego sądu zostanie uznany w Rwandzie (exequatur)?"],
  ["rw-15", "mod-sygnalisci", "Czy firma musi chronić sygnalistę?"],
  ["rw-16", "mod-kpc-srodki-zaskarzenia", "Jaki jest termin na apelację w sprawie cywilnej?"],
  ["rw-01", "mod-zrodla-prawa-oglaszanie-jezyki", "Która wersja językowa ustawy rozstrzyga?"]
];

describe("Rwandan law package", () => {
  const before = { pack: process.env.LEX_JURISDICTION_PACK, country: process.env.LEX_JURISDICTION_COUNTRY };
  let registry: LexSkillRegistry;
  let rows: FlashRoute[];
  beforeAll(() => {
    process.env.LEX_JURISDICTION_PACK = "prawo-rwandyjskie";
    process.env.LEX_JURISDICTION_COUNTRY = "RW";
    registry = new LexSkillRegistry(root);
    expect(registry.scan()).toEqual([]);
    rows = parseFlashRouting(fs.readFileSync(path.join(root, "jurysdykcje/rwanda/prawo-rwandyjskie/SKILL.md"), "utf8"));
  });
  afterAll(() => {
    for (const [name, value] of [["LEX_JURISDICTION_PACK", before.pack], ["LEX_JURISDICTION_COUNTRY", before.country]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("names sixteen domains", () => {
    expect(new Set(rows.map((row) => row.skill)).size).toBe(16);
  });

  // The texts are in English: a question in Polish reaches the article through the modules.
  it.each([
    ["areszt tymczasowy jak długo", "4000", "79"],
    ["stawka VAT", "4326", "4"],
    ["Ilu dyrektorów musi mieć spółka?", "4925", "153"],
    ["termin na apelację w sprawie cywilnej", "4005", "147"],
    ["Ile trwa urlop macierzyński?", "4259", "54"],
    ["komu zgłosić naruszenie danych osobowych", "3947", "43"],
    ["wywłaszczenie odszkodowanie za działkę", "4514", "27"],
    ["zajęcie towaru przez celników termin", "rra:/fileadmin/user_upload/eac_cma__2004_updated.pdf", "214"]
  ])("%s: act %s, article %s", (question, ref, unit) => {
    expect(polishTopics(registry)(question).slice(0, 4)).toContainEqual(expect.objectContaining({ ref, unit }));
  });
  it("names no provision for a question without legal words", () => {
    expect(polishTopics(registry)("Dzień dobry")).toEqual([]);
  });

  it.each(QUESTIONS)("%s / %s: %s", (domain, module, question) => {
    const best = rankDomains(registry, rows, question)[0]?.skill ?? "";
    expect(best.slice(0, 5)).toBe(domain);
    expect(suggestDomainModules(registry, best, question).map((item) => path.basename(item.resource, ".md"))).toContain(module);
  });
});
