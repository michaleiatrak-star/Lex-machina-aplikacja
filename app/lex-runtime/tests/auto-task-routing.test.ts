import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { learnedRoute } from "../src/routing-learned.js";
import { classifyDocument } from "../src/document-kind.js";
import { PIPELINE_HANDOFF, classifyTask, decideTask, parseActivationMatrix, parseCombinations, parseRedactionTest, parseRoutingTable, pipelineNext, nextChoices, letterComplexity, replyRolesPrompt } from "../src/task-routing.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const routes = parseRoutingTable(fs.readFileSync(path.join(CORPUS, "prawny-router-v3/SKILL.md"), "utf8"));

describe("router KROK 2 table from the corpus", () => {
  it("reads rows [1]–[11] with their PRIMARY skill", () => {
    expect(routes.map((route) => route.id)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);
    expect(routes.find((route) => route.id === "3")!.primary).toBe("pisma-procesowe-v3");
    expect(routes.find((route) => route.id === "11")!.phrases.length).toBeGreaterThan(3);
  });

  it.each([
    ["Napisz apelację od wyroku sądu rejonowego", "pisma-procesowe-v3"],
    ["Napisz sprzeciw od nakazu zapłaty", "pisma-proste-v2"],
    ["Napisz umowę o wykonanie strony internetowej z freelancerem", "analizator-umow-v1"],
    ["Przeanalizuj tę umowę najmu, czy mogę podpisać?", "analizator-umow-v1"],
    ["Dostałem nakaz zapłaty, jakie mam szanse?", "analiza-sadowa-v6"],
    ["Znajdź wyrok SN o zasiedzeniu", "orzeczenia-sadowe-v2"],
    ["Mam maile i SMS-y od pracodawcy, czy to dowód?", "analizator-dowodow-v3"],
    ["Przygotuj pytania do świadka", "przesluchanie-swiadkow-v2-min90"],
    ["Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.", "analizator-przepisow-v2"],
    ["Sprawdź tę opinię prawną", "analizator-przepisow-v2"]
  ])("%s -> %s", (question, skill) => {
    expect(classifyTask(routes, question)?.route.primary).toBe(skill);
  });

  it.each([
    ["Przygotuj pełnomocnictwo procesowe", "analizator-umow-v1"],
    ["Przygotuj prokurę dla dyrektora", "analizator-umow-v1"],
    ["Napisz umowę o wykonanie strony internetowej z freelancerem", "analizator-umow-v1"],
    ["Napisz wypowiedzenie umowy najmu", "pisma-proste-v2"]
  ])("a document asked for goes to its skill: %s -> %s", (question, skill) => {
    expect(decideTask(routes, [], question)?.primary).toBe(skill);
  });

  it("a plain domain question names no executive skill", () => {
    expect(classifyTask(routes, "Sąsiad uszkodził mi samochód, należy mi się odszkodowanie?")).toBeNull();
  });
});

describe("AUTO: the router's executive skill is loaded mechanically", () => {
  it("loads pisma-procesowe-v3 with its contract for an appeal and registers it", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Apelację wnosi się za pośrednictwem sądu pierwszej instancji." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    const result = await executor.execute({
      query: "Napisz apelację od wyroku sądu rejonowego w sprawie o zapłatę",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "PRAWNIK"
    });
    const prompt = calls[0]!.systemPrompt ?? "";
    expect(prompt).toContain("# SKILL WYKONAWCZY WG ROUTERA: pisma-procesowe-v3");
    expect(prompt).toContain("# KONTRAKT SKILLA WYKONAWCZEGO: pisma-procesowe-v3");
    expect(prompt).toContain("tryb mechaniczny");
    const steps = result.mandatoryPath!.steps;
    expect(steps.find((step) => step.id === "SKILL:pisma-procesowe-v3")).toMatchObject({ status: "MET", by: "APLIKACJA" });
    expect(steps.find((step) => step.id === "KONTRAKT:pisma-procesowe-v3")).toBeTruthy();
    expect(result.mandatoryPath!.routingTrace).toContain("PRIMARY: pisma-procesowe-v3 — ROUTER-WCZYTANY: TAK");
  }, 60_000);

  it("puts the core it counts as read (R-2..R-4) into the prompt", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Odpowiedź." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    const result = await executor.execute({
      query: "Sąsiad uszkodził mi samochód, należy mi się odszkodowanie?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
      modelSelectsSkills: true,
      mode: "PRAWNIK"
    });
    const prompt = calls[0]!.systemPrompt ?? "";
    for (const resource of ["JUR:weryfikacja-przepisow-kanon", "prawny-router-v3/references/KROK0A-anonimizer.md", "prawny-router-v3/references/KROK1-detekcja.md"]) {
      expect(prompt).toContain(`# ${resource} (już wczytany - nie czytaj ponownie)`);
    }
    // The body, not only a header: the HARD GATE's own heading.
    const hardGate = fs.readFileSync(path.join(CORPUS, "prawo-polskie-v2", "krajowe", "shared", "PRAWO-HARDGATE.md"), "utf8");
    const heading = hardGate.split("\n").find((line) => line.startsWith("# "))!;
    expect(prompt).toContain(heading);
    const core = result.mandatoryPath!.steps.filter((step) => /^R-[234]/u.test(step.id));
    expect(core.length).toBeGreaterThan(0);
    expect(core.every((step) => step.status === "MET")).toBe(true);
  }, 60_000);
});

describe("materials the user delivers (documents and evidence)", () => {
  const matrix = parseActivationMatrix(fs.readFileSync(path.join(CORPUS, "shared/ACTIVATION-MATRIX.md"), "utf8"));
  const kind = (text: string, images = 0) => ({ ...classifyDocument({ text, images }) });
  const judgment = kind("Sygn. akt I C 123/24\n\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ");
  const invoice = kind("Faktura VAT nr 12/2024\nSprzedawca: [PII:ORG:0001]\nNabywca: [PII:ORG:0002]\nRazem brutto 1230,00 zł");
  const photo = kind("=== STRONA 1/1 ===", 1);
  const protocol = kind("PROTOKÓŁ ODBIORU\nW dniu 2 marca strony stwierdzają");
  const contract = kind("UMOWA NAJMU\nzawarta w dniu 1 lutego 2024 r.\n§ 1 Przedmiot");

  it("recognises court decisions, evidence and contracts", () => {
    expect([judgment, invoice, photo, protocol, contract].map((item) => item.kind)).toEqual(["WYROK", "FAKTURA", "ZDJECIE", "PROTOKOL", "UMOWA"]);
    expect([invoice, photo, protocol].every((item) => item.evidence)).toBe(true);
  });

  it("chooses the skill by what is delivered, as the activation matrix says", () => {
    expect(decideTask(routes, matrix, "Co mam zrobić?", [judgment])?.primary).toBe("analiza-sadowa-v6");
    // A pleading asked for: pisma-procesowe-v3 leads, the analysis of the judgment serves it.
    expect(decideTask(routes, matrix, "Napisz apelację", [judgment])).toMatchObject({ primary: "pisma-procesowe-v3", then: null, auxiliary: ["analiza-sadowa-v6"] });
    expect(decideTask(routes, matrix, "Oceń te materiały", [invoice, photo, protocol])?.primary).toBe("analizator-dowodow-v3");
    expect(decideTask(routes, matrix, "Proszę o analizę", [contract])?.primary).toBe("analizator-umow-v1");
    // Evidence next to a judgment is not "evidence without a pleading".
    expect(decideTask(routes, matrix, "Oceń te materiały", [judgment, invoice])?.primary).toBe("analiza-sadowa-v6");
  });

  it("a reply to the court built from the record is a pleading, not an evidence assessment", () => {
    const record = kind("PROTOKÓŁ ROZPRAWY\nSąd Okręgowy\nSygn. akt X P 1/26\nŚwiadek zeznał", 0);
    for (const ask of [
      "Przygotuj odpowiedź do sądu wykorzystując wcześniejszy protokół z rozprawy",
      "Napisz stanowisko do sądu w sprawie zeznań świadka",
      "Przygotuj odpowiedź na zarządzenie sądu"
    ]) {
      expect(decideTask(routes, matrix, ask, [record, protocol])?.primary).toBe("pisma-procesowe-v3");
      expect(decideTask(routes, matrix, ask)?.primary).toBe("pisma-procesowe-v3");
    }
    expect(decideTask(routes, matrix, "Oceń zeznania świadka z protokołu", [record])?.primary).not.toBe("pisma-procesowe-v3");
  });
});

describe("coverage of executive skills (documents and tasks)", () => {
  const matrix = parseActivationMatrix(fs.readFileSync(path.join(CORPUS, "shared/ACTIVATION-MATRIX.md"), "utf8"));
  const redaction = parseRedactionTest(fs.readFileSync(path.join(CORPUS, "pisma-procesowe-v3/SKILL.md"), "utf8"));
  const kind = (text: string) => classifyDocument({ text });
  const terms = kind("REGULAMIN SKLEPU INTERNETOWEGO\n§ 1 Postanowienia ogólne");
  const settlement = kind("POROZUMIENIE\nzawarte w dniu 1 marca 2024 r. pomiędzy stronami\n§ 1");
  const contract = kind("UMOWA NAJMU\nzawarta w dniu 1 lutego 2024 r.\n§ 1 Przedmiot");
  const hearing = kind("PROTOKÓŁ ROZPRAWY\nŚwiadek [PII:PERSON:0001] zeznaje: ...");
  const claim = kind("POZEW O ZAPŁATĘ\nWartość przedmiotu sporu: 10 000 zł");
  const judgment = kind("Sygn. akt I C 1/24\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ");
  const mail = kind("Od: x\nDo: y\nTemat: z");
  const caseFiles = { category: "AKTA" as const, evidence: false, label: "akta sprawy" };
  const pick = (question: string, materials: Parameters<typeof decideTask>[3] = []) => {
    const decision = decideTask(routes, matrix, question, materials, redaction);
    return decision ? [decision.primary, decision.then].filter(Boolean).join(" -> ") : null;
  };

  // User 2026-12-20: "zawarta w Krakowie dnia …" and the parties "zwaną dalej", numbered "1." points, no "§ 1".
  it("recognises an agreement concluded in a named place, its points numbered", () => {
    const lease = classifyDocument({ text: "UMOWA NAJMU LOKALU MIESZKALNEGO\nzawarta w Krakowie dnia 2 stycznia 2026 r. pomiędzy:\nA, zwaną dalej „Wynajmującym”,\na B, zwanym dalej „Najemcą”.\n1. Wynajmujący oddaje Najemcy lokal." });
    expect([lease.kind, lease.category]).toEqual(["UMOWA", "UMOWA"]);
  });

  it("recognises settlements and hearing protocols", () => {
    expect([terms, settlement, contract, hearing].map((item) => item.kind)).toEqual(["REGULAMIN", "POROZUMIENIE", "UMOWA", "PROTOKOL_PRZESLUCHANIA"]);
    expect(hearing.evidence).toBe(true);
  });

  it("reads Test A of pisma-procesowe-v3 with its redaction module", () => {
    expect(redaction).toMatchObject({ skill: "pisma-procesowe-v3", module: "pisma-procesowe-v3/modules/MOD-REDAKCJA.md" });
    expect(redaction!.signals).toEqual(expect.arrayContaining(["zredaguj", "skróć"]));
  });

  it("contracts, terms and settlements go to analizator-umow-v1", () => {
    expect(pick("Przeanalizuj ten regulamin", [terms])).toBe("analizator-umow-v1");
    expect(pick("Oceń to porozumienie", [settlement])).toBe("analizator-umow-v1");
    expect(pick("Czy mogę podpisać tę umowę?", [contract])).toBe("analizator-umow-v1");
  });

  it("a whole-case analysis goes to analiza-sadowa-v6", () => {
    expect(pick("Zrób całościową analizę sprawy", [claim, judgment, mail])).toBe("analiza-sadowa-v6");
    expect(pick("Zrób całościową analizę sprawy", [caseFiles])).toBe("analiza-sadowa-v6");
    expect(pick("Przeanalizuj pismo przeciwnika", [claim])).toBe("analiza-sadowa-v6");
  });

  it("an analysed hearing protocol is evidence, questions for a witness are a hearing preparation", () => {
    expect(pick("Przeanalizuj protokół przesłuchania świadka", [hearing])).toBe("analizator-dowodow-v3");
    expect(pick("Przygotuj pytania do świadka na rozprawę", [hearing])).toBe("przesluchanie-swiadkow-v2-min90");
    expect(pick("Przygotuj mnie do przesłuchania w charakterze świadka")).toBe("przesluchanie-swiadkow-v2-min90");
  });

  it("improving one's own pleading is a redaction (Test A) unless new substance is asked for", () => {
    const decision = decideTask(routes, matrix, "Popraw mój pozew", [claim], redaction);
    expect(decision).toMatchObject({ source: "SKILL", primary: "pisma-procesowe-v3", modules: ["pisma-procesowe-v3/modules/MOD-REDAKCJA.md"] });
    expect(pick("Skróć i wzmocnij ton tego pisma", [claim])).toBe("pisma-procesowe-v3");
    expect(pick("Popraw mój pozew, dodaj zarzut przedawnienia", [claim])).toBe("analiza-sadowa-v6 -> pisma-procesowe-v3");
  });

  it("an appeal from a delivered judgment is led by the pleading skill, the analysis serves it", () => {
    expect(pick("Napisz apelację", [judgment])).toBe("pisma-procesowe-v3");
    expect(decideTask(routes, matrix, "Napisz apelację", [judgment])?.auxiliary).toEqual(["analiza-sadowa-v6"]);
    expect(pick("Napisz apelację")).toBe("pisma-procesowe-v3");
  });

  it("chronology and reports", () => {
    expect(pick("Wyciągnij chronologię zdarzeń z dokumentów", [mail, claim])).toBe("chronologia-sprawy-v1");
    expect(pick("Ułóż oś czasu sprawy")).toBe("chronologia-sprawy-v1");
    expect(pick("Przygotuj raport dla klienta")).toBe("raport-klienta-v1");
    expect(pick("Przygotuj raport o stanie sprawy")).toBe("raport-sytuacyjny-v2");
    expect(pick("Przygotuj raport")).toBe("raport-sytuacyjny-v2");
  });

  it("the matrix rows said in other words, without materials", () => {
    expect(pick("Zrób całościową analizę sprawy")).toBe("analiza-sadowa-v6");
    expect(pick("Przygotuj klienta do przesłuchania jako strony")).toBe("przesluchanie-swiadkow-v2-min90");
    // przewodnik-prawny-v2 only when the user calls it (user 2026-12-13).
    expect(pick("Co to znaczy przedawnienie?")).toBeNull();
    expect(pick("Co to znaczy przedawnienie? Wyjaśnij przez przewodnik prawny.")).toBe("przewodnik-prawny-v2");
  });
});

describe("AUTO with an attached judgment", () => {
  it("recognises the document, tells the model and loads analiza-sadowa-v6", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Analiza wyroku." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    await executor.execute({
      query: "Co mam zrobić z tym?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK",
      documentAttachments: [
        {
          documentId: "doc_wyrok",
          selectedByUser: true,
          totalPages: 1,
          chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "Sygn. akt I C 123/24\n\nWYROK\nW IMIENIU RZECZYPOSPOLITEJ POLSKIEJ\nSąd Rejonowy zasądza od pozwanego kwotę." }]
        }
      ]
    });
    const prompt = calls[0]!.systemPrompt ?? "";
    expect(prompt).toContain("# ROZPOZNANE MATERIAŁY");
    expect(prompt).toContain("doc_wyrok: wyrok");
    expect(prompt).toContain("# SKILL WYKONAWCZY WG ROUTERA: analiza-sadowa-v6");
  }, 60_000);
});

describe("AUTO with a demand and the agreement it relies on", () => {
  it("whatever skill leads, the agreement gets the contract analyser's whole-document check (user report 2026-11-06)", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Analiza." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    await executor.execute({
      query: "Czy żądanie zapłaty jest zasadne? Co mam zrobić?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK",
      documentAttachments: [
        {
          documentId: "doc_wezwanie",
          selectedByUser: true,
          totalPages: 1,
          chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "WEZWANIE DO ZAPRZESTANIA NARUSZEŃ WRAZ Z WEZWANIEM DO ZAPŁATY\nwzywam do zapłaty kwoty 60.000,00 zł kary umownej" }]
        },
        {
          documentId: "doc_porozumienie",
          selectedByUser: true,
          totalPages: 1,
          chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "Porozumienie stron o rozwiązaniu umowy o pracę\nzawarte w dniu 9 października 2024 r. pomiędzy X, zwaną dalej „Pracodawcą”, a Y, zwanym dalej „Pracownikiem”.\nPracodawca i Pracownik zgodnie postanawiają, co następuje:\n1. Umowa o pracę zostaje rozwiązana z dniem 31 października 2024 r.\n2. Pracodawca zwalnia Pracownika z obowiązku świadczenia pracy z zachowaniem prawa do wynagrodzenia.\n3. Strony zobowiązują się do zachowania poufności.\n4. Za każde naruszenie każda ze stron zobowiązana będzie do zapłaty kary w kwocie 5.000,00 zł\n5. Pracownik zrzeka się wszystkich roszczeń przeszłych i przyszłych." }]
        }
      ]
    });
    const prompt = calls[0]!.systemPrompt ?? "";
    expect(prompt).toContain("doc_porozumienie: porozumienie / ugoda");
    expect(prompt).toContain("# MANDATORY PATH RESOURCE: analizator-umow-v1/SKILL.md — KONTROLA CAŁOŚCIOWA DOKUMENTU (CAL-GATE)");
    expect(prompt).toContain("a) ZRZECZENIE");
    // The agreement's relation graph, and the checklist for the opposing party's demand.
    expect(prompt).toContain("# GRAF RELACJI POSTANOWIEŃ: doc_porozumienie");
    expect(prompt).toMatch(/\| pkt 5 \| ZNOSI PRAWO \| pkt 4 \|/u);
    expect(prompt).toContain("# MANDATORY PATH RESOURCE: analiza-sadowa-v6/SKILL.md — PISMO PRZECIWNIKA / WEZWANIE — LISTA PP");
  }, 60_000);
});

describe("a local model with a demand and the agreement (Bielik, Mistral)", () => {
  it("gets the document kinds, the whole-document check, the graph and the checklist like a hosted model", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Analiza." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    await executor.execute({
      query: "Czy żądanie zapłaty jest zasadne? Co mam zrobić?",
      provider: "openai",
      model: "local/bielik-test",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK",
      documentAttachments: [
        {
          documentId: "doc_wezwanie",
          selectedByUser: true,
          totalPages: 1,
          chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "WEZWANIE DO ZAPRZESTANIA NARUSZEŃ WRAZ Z WEZWANIEM DO ZAPŁATY\nwzywam do zapłaty kwoty 60.000,00 zł kary umownej" }]
        },
        {
          documentId: "doc_porozumienie",
          selectedByUser: true,
          totalPages: 1,
          chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "Porozumienie stron o rozwiązaniu umowy o pracę\nzawarte w dniu 9 października 2024 r. pomiędzy X, zwaną dalej „Pracodawcą”, a Y, zwanym dalej „Pracownikiem”.\nPracodawca i Pracownik zgodnie postanawiają, co następuje:\n1. Umowa o pracę zostaje rozwiązana z dniem 31 października 2024 r.\n2. Pracodawca zwalnia Pracownika z obowiązku świadczenia pracy z zachowaniem prawa do wynagrodzenia.\n3. Strony zobowiązują się do zachowania poufności.\n4. Za każde naruszenie każda ze stron zobowiązana będzie do zapłaty kary w kwocie 5.000,00 zł\n5. Pracownik zrzeka się wszystkich roszczeń przeszłych i przyszłych." }]
        }
      ]
    });
    const prompt = calls.map((call) => call.systemPrompt ?? "").join("\n");
    expect(prompt).toContain("doc_porozumienie: porozumienie / ugoda");
    expect(prompt).toContain("# MANDATORY PATH RESOURCE: analizator-umow-v1/SKILL.md — KONTROLA CAŁOŚCIOWA DOKUMENTU (CAL-GATE)");
    expect(prompt).toContain("a) ZRZECZENIE");
    // The agreement's relation graph, and the checklist for the opposing party's demand.
    expect(prompt).toContain("# GRAF RELACJI POSTANOWIEŃ: doc_porozumienie");
    expect(prompt).toMatch(/\| pkt 5 \| ZNOSI PRAWO \| pkt 4 \|/u);
    expect(prompt).toContain("# MANDATORY PATH RESOURCE: analiza-sadowa-v6/SKILL.md — PISMO PRZECIWNIKA / WEZWANIE — LISTA PP");
  }, 60_000);
});

describe("pipeline handoffs (ACTIVATION-MATRIX combinations)", () => {
  const markdown = fs.readFileSync(path.join(CORPUS, "shared/ACTIVATION-MATRIX.md"), "utf8");
  const combinations = parseCombinations(markdown);
  const matrix = parseActivationMatrix(markdown);

  it("reads entry points and their next skills", () => {
    expect(combinations.find((row) => row.entry === "analiza-sadowa-v6")?.next[0]).toBe("pisma-procesowe-v3");
    expect(combinations.find((row) => row.entry === "raport-klienta-v1")?.next).toEqual([]);
  });

  it("names the next step and honours the continue button", () => {
    expect(pipelineNext("analizator-dowodow-v3", null, combinations)?.skill).toBe("analiza-sadowa-v6");
    expect(pipelineNext("analiza-sadowa-v6", "pisma-procesowe-v3", combinations)?.skill).toBe("pisma-procesowe-v3");
    expect(decideTask(routes, matrix, `${PIPELINE_HANDOFF} pisma-procesowe-v3. Kontynuuj na podstawie powyższego wyniku.`)?.primary).toBe("pisma-procesowe-v3");
  });

  it("offers a combination only when its parts are in the case (no Przepis + pismo without a letter)", () => {
    const plain = { question: "Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.", materials: [] };
    expect(pipelineNext("analizator-przepisow-v2", null, combinations, plain)).toBeNull();
    const letter = { question: "Co mówi art. 238 KK? Napisz zawiadomienie.", materials: [] };
    expect(pipelineNext("analizator-przepisow-v2", null, combinations, letter)?.reason).toContain("Przepis + pismo");
  });

  it("after a result offers the user a choice: generate the document or a further analysis", () => {
    const demand = classifyDocument({ text: "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kary umownej 20 000 zł." });
    const choices = nextChoices("analizator-umow-v1", "pisma-proste-v2", combinations, { question: "Odpowiedz na ten dokument.", materials: [demand] });
    // An out-of-court document alone (a demand, a contract, an agreement): no court-file analysis.
    expect(choices.map((choice) => [choice.kind, choice.skill])).toEqual([["DOCUMENT", "pisma-proste-v2"]]);
    // With court material in the case the stage is offered.
    const claim = classifyDocument({ text: "POZEW o zapłatę\nWartość przedmiotu sporu: 20 000 zł\nWnoszę o zasądzenie." });
    expect(
      nextChoices("analizator-umow-v1", "pisma-proste-v2", combinations, { question: "Odpowiedz na ten dokument.", materials: [demand, claim] }).map((choice) => choice.skill)
    ).toContain("analiza-sadowa-v6");
    // A reply to a demand between the parties is a simple letter, not a court pleading.
    expect(nextChoices("analizator-umow-v1", null, combinations, { question: "Przeanalizuj to wezwanie.", materials: [demand] })[0]).toMatchObject({
      kind: "DOCUMENT",
      skill: "pisma-proste-v2"
    });
  });

  it("out of court the letter skill follows the letter's complexity", () => {
    const demand = classifyDocument({ text: "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kary umownej 20 000 zł." });
    const simple = { question: "Odpowiedz na to wezwanie.", materials: [demand], answer: "Kwestionuję roszczenie w całości." };
    expect(letterComplexity(simple)).toBe("SIMPLE");
    expect(nextChoices("analizator-umow-v1", "pisma-proste-v2", combinations, simple)[0]?.skill).toBe("pisma-proste-v2");
    const reasoned = {
      ...simple,
      answer: "Podstawą są art. 483 KC, art. 484 § 2 KC, art. 471 KC oraz art. 101(2) KP i art. 6 KC; kara jest rażąco wygórowana."
    };
    expect(letterComplexity(reasoned)).toBe("COMPLEX");
    expect(nextChoices("analizator-umow-v1", "pisma-proste-v2", combinations, reasoned)[0]?.skill).toBe("pisma-procesowe-v3");
    expect(letterComplexity({ ...simple, question: "Przygotuj szczegółową odpowiedź z uzasadnieniem prawnym." })).toBe("COMPLEX");
  });

  it("a reply to a delivered document names who writes to whom", () => {
    const demand = classifyDocument({ text: "PRZEDSĄDOWE WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kary umownej 20 000 zł." });
    const roles = replyRolesPrompt("Odpowiedz na ten dokument i podważ w nim to, co jest niezgodne z prawem", [demand]);
    expect(roles).toContain("Nadawcą odpowiedzi jest ADRESAT dostarczonego pisma");
    expect(roles).toContain("nigdy do osoby, w której imieniu piszesz");
    expect(replyRolesPrompt("Przeanalizuj tę umowę.", [demand])).toBeNull();
    expect(replyRolesPrompt("Odpowiedz na pismo.", [])).toBeNull();
  });

  it("offers the file of the result itself for a pleading and a redacted contract", () => {
    const pleading = nextChoices("pisma-procesowe-v3", null, combinations, { question: "Napisz pozew o zapłatę.", materials: [] }, { ownDocument: true });
    expect(pleading[0]).toEqual({ skill: "pisma-procesowe-v3", kind: "DOCUMENT", reason: "plik z tego wyniku", own: true });
    expect(pleading.filter((choice) => choice.kind === "DOCUMENT")).toHaveLength(1);
    const contract = nextChoices("analizator-umow-v1", null, combinations, { question: "Popraw zapisy o karach umownych w mojej umowie.", materials: [] }, { ownDocument: true });
    expect(contract[0]).toMatchObject({ skill: "analizator-umow-v1", own: true });
    // An analysis is not a document of its own.
    expect(nextChoices("analizator-umow-v1", null, combinations, { question: "Przeanalizuj umowę.", materials: [] }).some((choice) => choice.own)).toBe(false);
  });

  it("does not offer analiza-sadowa-v6 after every evidence analysis (Dowody + terminy + koszty)", () => {
    expect(nextChoices("analizator-dowodow-v3", null, combinations, { question: "Oceń moje dowody.", materials: [] })).toEqual([]);
    expect(
      nextChoices("analizator-dowodow-v3", null, combinations, { question: "Oceń dowody, terminy i koszty procesu.", materials: [] }).map((choice) => choice.skill)
    ).toEqual(["analiza-sadowa-v6"]);
  });
});

describe("case law next to a provision (ACTIVATION-MATRIX: orzeczenia-sadowe-v2 vs analiza)", () => {
  const matrix = parseActivationMatrix(fs.readFileSync(path.join(CORPUS, "shared/ACTIVATION-MATRIX.md"), "utf8"));

  it.each([
    ["Wykaż różnice pomiędzy 233 kk, 234 kk i 238 kk.", "analizator-przepisow-v2", null],
    ["Jakie jest orzecznictwo do art. 233 KK?", "orzeczenia-sadowe-v2", null],
    ["Jak sądy interpretują art. 234 kk?", "orzeczenia-sadowe-v2", null],
    ["Wykaż różnice między 233 kk i 234 kk i podaj orzecznictwo SN", "analizator-przepisow-v2", "orzeczenia-sadowe-v2"],
    ["Sprawdź sygnaturę II KK 123/20", "orzeczenia-sadowe-v2", null],
    ["Co mówi art. 415 kc?", "analizator-przepisow-v2", null]
  ])("%s -> %s then %s", (question, primary, then) => {
    const decision = decideTask(routes, matrix, question);
    expect(decision?.primary).toBe(primary);
    expect(decision?.then ?? null).toBe(then);
  });
});

describe("a request with the document pasted after it (test przeglądu umowy 2026-11-07)", () => {
  const matrix = parseActivationMatrix(fs.readFileSync(path.join(CORPUS, "shared/ACTIVATION-MATRIX.md"), "utf8"));
  const contract = [
    "UMOWA NR 14/2026 O WYKONANIE I UTRZYMANIE SYSTEMU",
    "§ 1. Wykonawca wykona System.",
    "§ 4. Wady nieistotne nie uprawniają do odmowy odbioru. O tym, czy wada jest istotna, rozstrzyga Wykonawca.",
    "§ 11. Wykonawca może wypowiedzieć umowę w każdym czasie z 7-dniowym okresem wypowiedzenia.",
    "Spory rozstrzyga sąd właściwy dla siedziby Wykonawcy."
  ].join("\n");

  it.each([
    `Przejrzyj umowę i wskaż ryzyka dla Zamawiającego.\n\nTreść umowy:\n\n${contract}`,
    `Jestem prawnikiem Zamawiającego. Przejrzyj umowę i zaproponuj zmiany.\n\n${contract}`
  ])("the contract's own sentences do not route to a letter: %#", (question) => {
    expect(decideTask(routes, matrix, question)?.primary).toBe("analizator-umow-v1");
  });
});

describe("the learned classifier over the patterns' route", () => {
  it("takes a rewrite to the redaction, and leaves a motion to hear a witness out of the questioning", () => {
    const pozew = [{ text: "POZEW O ZAPŁATĘ Sąd Okręgowy w Poznaniu. Wnoszę o zasądzenie" }];
    const patterns = { form: "PELNA", skill: "analiza-sadowa-v6", pipeline: null } as const;
    expect(learnedRoute("Popraw styl tego pozwu.", pozew, patterns)).toMatchObject({ changed: true, route: { skill: "pisma-procesowe-v3", pipeline: "REDAKCJA" } });
    expect(learnedRoute("Dodaj do pisma wniosek o przesłuchanie świadka.", pozew, patterns)).toMatchObject({ changed: false });
  });
});
