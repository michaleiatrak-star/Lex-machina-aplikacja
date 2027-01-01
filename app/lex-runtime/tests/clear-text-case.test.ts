import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { anonymizationOff, wholeTextKept } from "../src/privacy/clear-text.js";
import { detectIdentifiers } from "../src/privacy/identifiers.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

describe("no anonymization: off for the whole case (user 2027-01-01)", () => {
  it("only when every client file is in clear", () => {
    expect(anonymizationOff([])).toBe(false);
    expect(anonymizationOff([{ findings: 0 }])).toBe(false);
    expect(anonymizationOff([{ findings: 0, clearText: true }, { findings: 0 }])).toBe(true);
    expect(anonymizationOff([{ findings: 0, clearText: true }, { findings: 3 }])).toBe(false);
  });

  it("a page kept in part is not the whole file in clear", () => {
    const pages = [{ page: 1, text: "Jan Nowak" }, { page: 2, text: " " }];
    expect(wholeTextKept(pages, [{ page: 1, start: 0, end: 9, action: "KEEP" }])).toBe(true);
    expect(wholeTextKept(pages, [{ page: 1, start: 0, end: 3, action: "KEEP" }])).toBe(false);
    expect(wholeTextKept(pages, [])).toBe(false);
  });

  it("the message, the step findings and the draft reach the model as written", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const run = async (clearText: boolean) => {
      const sent: string[] = [];
      const providers = new ProviderRegistry();
      providers.register({
        id: "openai",
        label: "test",
        capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
        async stream(request) {
          sent.push(JSON.stringify([request.systemPrompt, request.messages]));
          return { fullText: "Przyjęto." };
        }
      });
      await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
        provider: "openai",
        model: "gpt-test",
        primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
        mode: "PRAWNIK",
        query: "Przygotuj pismo procesowe. Telefon powoda 601 202 303.",
        processWorkflowContext: {
          stage: "W3",
          checkpoint: "CP-QUALITY",
          mode: "AUTO",
          draft: { version: 1, source: "USER", stage: "W3", text: "Powód, PESEL 44051401359, e-mail jan@przyklad.pl" },
          remarks: "REGON 453067097",
          findings: { "CP-P1": { text: "E-mail powoda: jan@przyklad.pl" } }
        },
        ...(clearText ? { clearText: true } : {})
      } as never).catch(() => null);
      return sent.join("\n");
    };
    const [clear, masked] = [await run(true), await run(false)];
    for (const all of [clear, masked]) expect(all).toContain("AKTUALNY PROJEKT PISMA");
    expect(clear).toContain("44051401359");
    expect(clear).toContain("jan@przyklad.pl");
    expect(clear).toContain("601 202 303");
    expect(clear).not.toMatch(/\[PII:[A-Z]+:\d{4}/u);
    expect(masked).not.toContain("44051401359");
    expect(masked).not.toContain("601 202 303");
    expect(masked).not.toContain("jan@przyklad.pl");
  });
});

describe("what was masked only from the second message on (live lawsuits 2027-01-01)", () => {
  it("digits inside a technical mark are no REGON; a REGON in the text is", () => {
    expect(detectIdentifiers("[[LEXDOC:doc_2a4e6544f453067097f9f16a:1]] [CASE-QUOTE:1dc755133819d8e0df2b]")).toEqual([]);
    expect(detectIdentifiers("REGON 453067097, nr 453067097").length).toBeGreaterThanOrEqual(2);
  });

  it("a trader's firm is masked whole in the first message, and the same way later", async () => {
    const pseudonymizer = new LocalPolishPseudonymizer(new PseudonymizationVault());
    const first = (await pseudonymizer.pseudonymize("Pozwana Anna Lis prowadząca działalność gospodarczą pod firmą Rowerownia Pod Dębem Anna Lis.")).text;
    const symbol = /\[PII:FIRM:\d{4}\]/u.exec(first)?.[0];
    expect(symbol).toBeDefined();
    expect(first).not.toMatch(/Rowerownia|Dębem/u);
    expect((await pseudonymizer.pseudonymize("firma Rowerownia Pod Dębem, zlecenie 61")).text).toBe(`firma ${symbol}, zlecenie 61`);
  });

  it("a firm opening with its trade has one symbol with the trade or without it", async () => {
    const pseudonymizer = new LocalPolishPseudonymizer(new PseudonymizationVault());
    const { text } = await pseudonymizer.pseudonymize(
      "Powódka Maria Bąk prowadzi działalność gospodarczą pod firmą Pracownia Introligatorska Ziarnko Maria Bąk. Firma Ziarnko istnieje od 2001 r."
    );
    const symbol = /\[PII:FIRM:\d{4}\]/u.exec(text)?.[0];
    expect(symbol).toBeDefined();
    expect(text).not.toContain("Ziarnko");
    expect(text).toContain(`Firma ${symbol} istnieje`);
    expect((await pseudonymizer.pseudonymize("Zlecenie dla Ziarnko nr 7")).text).toBe(`Zlecenie dla ${symbol} nr 7`);
  });

  it("a court's address in a table cell is not masked; a party's is", async () => {
    const { text } = await new LocalPolishPseudonymizer(new PseudonymizationVault()).pseudonymize(
      "| Sąd | **Sąd Rejonowy w Iławie**, ul. Kopernika 4B, 14-200 Iława |\n| Powód | adres: ul. Lipowa 7, 14-200 Iława |"
    );
    expect(text).toContain("ul. Kopernika 4B");
    expect(text).not.toContain("ul. Lipowa 7");
  });
});
