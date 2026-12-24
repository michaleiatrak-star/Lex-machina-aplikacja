import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { resolveActModules } from "../src/act-map-resolver.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseFlashRouting, rankDomains, suggestDomainModules, type FlashRoute } from "../src/domain-module-map.js";
import { partFor } from "../src/module-parts.js";
import { criminalQualifierExcerpt, qualifierPrinciples } from "../src/quick-legal-question.js";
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

  // The criminal qualifier is built like the Polish one: the same index, eight parts and their names.
  const QUALIFIER = "modules/mod-KK-kwalifikator-karnomaterialny.md";
  const parts = "modules/kwalifikator-karnomaterialny";
  it("has its own criminal qualifier under the same key, with the Polish layout", () => {
    const target = registry.jurisdictionModules().get("JUR:kwalifikator-karny")!;
    expect(target).toBe(`rw-03-prawo-karne-postepowanie-wykonanie-kar/${QUALIFIER}`);
    const rwanda = path.join(root, "jurysdykcje/rwanda/rw-03-prawo-karne-postepowanie-wykonanie-kar");
    const poland = path.join(root, "dr-03-prawo-karne-wykroczenia-egzekucja");
    expect(fs.readdirSync(path.join(rwanda, parts)).sort()).toEqual(fs.readdirSync(path.join(poland, parts)).sort());
    const blocks = (skill: string) => new Set([...fs.readFileSync(path.join(skill, QUALIFIER), "utf8").matchAll(/^\| ([0A-Z]) \|/gmu)].map((match) => match[1]));
    expect(blocks(rwanda)).toEqual(blocks(poland));
    expect(qualifierPrinciples(fs.readFileSync(path.join(rwanda, QUALIFIER), "utf8"))).toMatch(/PK art\. 4/u);
    for (const name of fs.readdirSync(path.join(rwanda, parts))) {
      expect(fs.readFileSync(path.join(rwanda, parts, name), "utf8"), name).not.toMatch(/(?<!mod-)\bKK\b|k\.k\.|Dz\.U\./u);
    }
  });

  it.each([
    ["Klienta złapano z konopiami w Kigali, co mu grozi za narkotyki?", "part-04"],
    ["Kierowca po alkoholu spowodował wypadek, czy to przestępstwo drogowe?", "part-04"],
    ["Ukradł telefon w nocy z włamaniem, czy to kradzież czy rozbój?", "part-01"],
    ["Pobicie, ofiara ma uszkodzenie ciała, jakie grozi za to zagrożenie?", "part-02"],
    ["Czy przerobione nagranie z twarzą polityka (deepfake) jest karalne?", "part-06"]
  ])("%s → %s", (question, part) => {
    const picked = partFor(registry, "rw-03-prawo-karne-postepowanie-wykonanie-kar", QUALIFIER, question)?.resource ?? "";
    const nodes = criminalQualifierExcerpt(path.join(root, "jurysdykcje/rwanda/rw-03-prawo-karne-postepowanie-wykonanie-kar", parts), question)?.files ?? [];
    expect([picked, ...nodes].join(" ")).toContain(part);
  });

  // The client's words lead to the qualifier's provisions, ahead of other modules' rows.
  it.each([
    ["Klient w nocy ukradł telefon, grożąc nożem. Co mu grozi?", "4119", "170"],
    ["Pracownik sklepu przywłaszczył utarg. Jaka kara?", "4054", "10"],
    ["Kierowca prowadził po alkoholu, co grozi?", "11001", "37"],
    ["Policja znalazła u syna konopie, co mu grozi?", "4115", "11"]
  ])("%s → art. %s/%s", (question, file, unit) => {
    const provisions = polishTopics(registry)(question);
    expect(provisions.map((item) => item.unit)).toContain(unit);
    expect(provisions[0]!.module).toBe("mod-KK-kwalifikator-karnomaterialny.md");
    expect(fs.readFileSync(path.join(root, "jurysdykcje/rwanda/rw-03-prawo-karne-postepowanie-wykonanie-kar", QUALIFIER), "utf8")).toContain(`/${file} |`);
  });

  // The act maps have the Polish layout: an act, its source, its module and status, and which articles a module covers.
  it("has the Polish act-map layout, in agreement with the modules", () => {
    const script = path.join(root, "audyt-systemu-v4/scripts/mapy_aktow_kraju.py");
    const run = spawnSync("python3", [script, "--kraj", "rwanda", "--sprawdz"], { encoding: "utf8" });
    expect(run.stdout + run.stderr).toContain("zgodne z modułami");
    const map = fs.readFileSync(path.join(root, "jurysdykcje/rwanda/rw-07-zamowienia-publiczne-ppp/MAPA-AKTOW.md"), "utf8");
    for (const part of ["| Akt prawny / zakres |", "| Moduł | Status bieżący |", "## Reguła użycia", "## Pokrycie treściowe", "## Migawka stanu prawnego"]) expect(map).toContain(part);
  });
  it.each([
    ["Zarzut z art. 167 PK, co robić?", "PRZEPIS", "mod-kk-mienie-dokumenty-porzadek"],
    ["Article 153 of Law n° 007/2021 of 05/02/2021", "PRZEPIS", "mod-spolki"],
    ["Ustawa nr 031/2022 — odwołanie", "DZU", "mod-zamowienia-odwolania-umowa-wykluczenie"]
  ])("act map: %s → %s %s", (question, rule, module) => {
    const [first] = resolveActModules(registry, question);
    expect([first?.rule, path.basename(first?.resource ?? "", ".md")]).toEqual([rule, module]);
  });

  // The same everyday questions as for Polish law, labelled by domain number: the grid is shared, so are the words.
  it("routes the labelled questions of the Polish test set to the same domain numbers", () => {
    const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-dr-50.json"), "utf8")) as { cases: Array<{ q: string; dr: string; alt: string[] }> };
    const right = cases.filter((item) => [item.dr, ...item.alt].map((code) => code.slice(-2)).includes(rankDomains(registry, rows, item.q)[0]?.skill.slice(3, 5) ?? "")).length;
    // 604 of 800 on 2026-12-24 (Polish law: 602); 385 before the shared phrases and rules.
    expect(right).toBeGreaterThanOrEqual(595);
  });
  it.each([
    ["Wójt nie odpowiada na skargę, co robić?", "rw-08"],
    ["Kupiłem auto w Niemczech, sprzedawca nie oddaje pieniędzy. Według jakiego prawa to rozstrzygać?", "rw-14"],
    ["Czy bez planu miejscowego dostanę warunki zabudowy?", "rw-09"]
  ])("shared words and rules: %s → %s", (question, code) => {
    expect(rankDomains(registry, rows, question)[0]?.skill.slice(0, 5)).toBe(code);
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
    // 2026-12-24, 28 questions in Polish against the acts: the right article read for 14, for 18 with every module searched.
    ["Od jakiego wieku dziecko odpowiada karnie w Rwandzie?", "3949", "85"],
    ["Od ilu lat można zatrudnić dziecko w Rwandzie?", "4554", "5"],
    ["W jakim terminie wnosi się apelację w sprawie karnej w Rwandzie?", "4000", "181"],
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
