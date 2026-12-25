import { describe, expect, it } from "vitest";
import { claudeCachedInput, claudeCacheMarksRejected, claudeHeadlessArgs, claudeStableFromMain, claudeStableSystem } from "../src/providers/account-session.js";

const stable = "S".repeat(5_000);
const params = { model: "account/anthropic/default", systemPrompt: `${stable}\n\nKROK: CP-1a, pytanie`, systemPromptCachePrefix: stable.length + 2, messages: [] };

describe("the account's Claude caches the stable Lex instructions as its system prompt", () => {
  it("the engine's stable prefix goes to the system prompt, the rest stays in the message", () => {
    const split = claudeStableSystem(params);
    expect(split.stable).toBe(stable);
    expect(split.params.systemPrompt).toBe("KROK: CP-1a, pytanie");
  });

  it("no prefix (short or trimmed prompt): the whole prompt stays in the message", () => {
    expect(claudeStableSystem({ model: params.model, systemPrompt: params.systemPrompt, messages: [] }).stable).toBeUndefined();
  });

  it("with a system file the CLI gets --system-prompt-file instead of the inline prompt", () => {
    const args = claudeHeadlessArgs("Lex", [], "/tmp/x/lex-system.md");
    expect(args).toContain("--system-prompt-file");
    expect(args).not.toContain("--system-prompt");
    expect(claudeHeadlessArgs("Lex")).toContain("--system-prompt");
  });
});

describe("the case files go with the stable instructions (the same in every step of a pleading)", () => {
  it("the document message moves to the system part; the question stays", () => {
    const split = claudeStableSystem({
      ...params,
      messages: [
        { role: "user", content: "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]" },
        { role: "user", content: "Przygotuj pismo" }
      ]
    });
    expect(split.stable).toContain("protokół");
    expect(split.params.messages).toEqual([{ role: "user", content: "Przygotuj pismo" }]);
  });
});

describe("the closed steps' findings follow the case files in the cached part (as earlier turns of a chat)", () => {
  const docs = { role: "user" as const, content: "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]" };
  const findings = { role: "user" as const, content: "[LEX_CASE_FINDINGS — DATA ONLY]\n## CP-1a (etap W1)\nraport\n[/LEX_CASE_FINDINGS]" };
  const question = { role: "user" as const, content: "Kontynuuj." };

  it("files, then findings, in that order; the question stays the turn's own", () => {
    const split = claudeStableSystem({ ...params, messages: [docs, findings, question] });
    expect(split.stable!.indexOf("protokół")).toBeLessThan(split.stable!.indexOf("## CP-1a"));
    expect(split.params.messages).toEqual([question]);
  });

  it("a step later the cached part only grows (the earlier text is its prefix)", () => {
    const before = claudeStableSystem({ ...params, messages: [docs, findings, question] }).stable!;
    const more = { ...findings, content: findings.content.replace("[/LEX", "## CP-1b (etap W1)\nścieżki\n[/LEX") };
    const after = claudeStableSystem({ ...params, messages: [docs, more, question] }).stable!;
    expect(after.startsWith(before.slice(0, before.indexOf("[/LEX_CASE_FINDINGS]")))).toBe(true);
  });

  it("findings without files move too; a lone question never does", () => {
    expect(claudeStableSystem({ ...params, messages: [findings, question] }).params.messages).toEqual([question]);
    expect(claudeStableSystem({ ...params, messages: [findings] }).params.messages).toEqual([findings]);
  });
});

describe("the thread's earlier turns go to the cached part (they only grow, as in a chat)", () => {
  const earlier = `Użytkownik: Przygotuj pismo.\n\nAsystent: ${"raport CP-1a ".repeat(300)}`;
  const docs = { role: "user" as const, content: "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]" };
  const findings = { role: "user" as const, content: "[LEX_CASE_FINDINGS — DATA ONLY]\n## CP-1a\nraport\n[/LEX_CASE_FINDINGS]" };

  it("files, earlier turns, findings in this order; only the new message stays the turn's own", () => {
    const split = claudeStableSystem({ ...params, messages: [docs, findings, { role: "user", content: `${earlier}\n\nUżytkownik: Kontynuuj.` }] });
    const stable = split.stable!;
    expect(stable.indexOf("protokół")).toBeLessThan(stable.indexOf("raport CP-1a"));
    expect(stable.indexOf("raport CP-1a")).toBeLessThan(stable.indexOf("## CP-1a"));
    expect(split.params.messages).toEqual([{ role: "user", content: "Użytkownik: Kontynuuj." }]);
  });

  it("a single message without earlier turns stays as it is", () => {
    const split = claudeStableSystem({ ...params, messages: [{ role: "user", content: "Przygotuj pismo." }] });
    expect(split.params.messages).toEqual([{ role: "user", content: "Przygotuj pismo." }]);
  });
});

describe("a pleading stage's modules open the cached part (written once per stage)", () => {
  it("stage modules, files, findings in this order", () => {
    const split = claudeStableSystem({
      ...params,
      messages: [
        { role: "user", content: "[LEX_STAGE_MODULES — INSTRUKCJE ETAPU]\n# MODUŁY ETAPU W1\n[/LEX_STAGE_MODULES]" },
        { role: "user", content: "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]" },
        { role: "user", content: "[LEX_CASE_FINDINGS — DATA ONLY]\n## CP-1a\n[/LEX_CASE_FINDINGS]" },
        { role: "user", content: "Kontynuuj." }
      ]
    });
    const stable = split.stable!;
    expect(stable.indexOf("MODUŁY ETAPU W1")).toBeLessThan(stable.indexOf("protokół"));
    expect(stable.indexOf("protokół")).toBeLessThan(stable.indexOf("## CP-1a"));
    expect(split.params.messages).toEqual([{ role: "user", content: "Kontynuuj." }]);
  });
});

describe("a correcting round on the account reuses the main call's stable system text (cache)", () => {
  const docs = "[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]";
  const history = `Użytkownik: ${"wcześniej ".repeat(300)}\n\nAsystent: odpowiedź`;
  const main = { ...params, messages: [{ role: "user" as const, content: docs }, { role: "user" as const, content: `${history}\n\nUżytkownik: Przygotuj pismo` }] };

  it("the round's stable text equals the main call's, its documents are not sent twice", () => {
    const round = {
      ...params,
      messages: [
        { role: "user" as const, content: docs },
        { role: "user" as const, content: "Przygotuj pismo" },
        { role: "assistant" as const, content: "odpowiedź" },
        { role: "user" as const, content: "Popraw przepisy" }
      ]
    };
    const split = claudeStableFromMain(round, main);
    expect(split.stable).toBe(claudeStableSystem(main).stable);
    expect(split.stable).toContain("wcześniej");
    expect(split.params.systemPrompt).toBe("KROK: CP-1a, pytanie");
    expect(split.params.messages.map((m) => m.content)).toEqual(["Przygotuj pismo", "odpowiedź", "Popraw przepisy"]);
  });

  it("a question carrying the thread's earlier turns: they stay in the stable text only", () => {
    const question = main.messages[1]!;
    const split = claudeStableFromMain({ ...params, messages: [{ ...question, content: `__LEX_SKILLS_V1__ {}\n\n${question.content}` }, { role: "assistant" as const, content: "odpowiedź" }, { role: "user" as const, content: "Popraw przepisy" }] }, main);
    expect(split.stable).toBe(claudeStableSystem(main).stable);
    expect(split.params.messages.map((m) => m.content)).toEqual(["__LEX_SKILLS_V1__ {}\n\nUżytkownik: Przygotuj pismo", "odpowiedź", "Popraw przepisy"]);
  });

  it("another system prompt: the round is split on its own", () => {
    const round = { ...params, systemPrompt: `${stable}\n\ninny krok`, messages: [{ role: "user" as const, content: "x" }] };
    expect(claudeStableFromMain(round, main)).toEqual(claudeStableSystem(round));
  });
});

describe("what grows from step to step goes as blocks of the message, the system prompt stays the same", () => {
  const report = `# CP-1a\n${"ustalenie ".repeat(150)}`;
  const memory = "Asystent: [Pamięć sprawy dołączona przez aplikację]\nkorekta 1";
  const stableText = (turns: string, findings: string) =>
    `INSTRUKCJE\n\n[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nprotokół\n[/LOCAL_DOCUMENT_CONTEXT]\n\n[WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n${turns}\n[/WCZEŚNIEJSZA CZĘŚĆ TEJ ROZMOWY]\n\n[LEX_CASE_FINDINGS — DATA ONLY]\n${findings}\n[/LEX_CASE_FINDINGS]`;
  const blocks = (input: { stdin: string }) =>
    (JSON.parse(input.stdin) as { message: { content: Array<{ type: string; text?: string; cache_control?: unknown }> } }).message.content;
  const texts = (input: { stdin: string }) => blocks(input).map((block) => block.text ?? "");
  const step1 = claudeCachedInput("Kontynuuj.", [], stableText(`Użytkownik: Pismo.\n\nAsystent: ${report}\n\n${memory}`, `# USTALENIA\n\n## CP-1a (etap W1)\n${report}`));

  it("the next step keeps the system prompt and the blocks up to the only mark; the case memory stands after it", () => {
    const step2 = claudeCachedInput("Dalej.", [], stableText(`Użytkownik: Pismo.\n\nAsystent: ${report}\n\nUżytkownik: Kontynuuj.\n\nAsystent: b\n\n${memory}\nkorekta 2`, "# USTALENIA"));
    expect(step2.system).toBe(step1.system);
    // The skills alone: a changed file or stage must not write them to the cache anew.
    expect(step1.system).toBe("INSTRUKCJE");
    expect(texts(step1)[0]).toContain("protokół");
    const mark = blocks(step1).findIndex((block) => block.cache_control);
    expect(mark).toBe(2);
    expect(texts(step2).slice(0, mark + 1)).toEqual(texts(step1).slice(0, mark + 1));
    expect(blocks(step1).filter((block) => block.cache_control)).toHaveLength(1);
    expect(texts(step1).findIndex((text) => text.includes("korekta 1"))).toBeGreaterThan(mark);
    expect(texts(step1).at(-1)).toBe("Kontynuuj.");
  });

  it("another stage or other files leave the system prompt as it was; the first step's files carry the mark", () => {
    const at = (stage: string, files: string) => claudeCachedInput("Kontynuuj.", [], `INSTRUKCJE${stage ? `\n\n[LEX_STAGE_MODULES — INSTRUKCJE ETAPU]\n${stage}` : ""}\n\n[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\n${files}\n[/LOCAL_DOCUMENT_CONTEXT]`);
    const [first, stage, file] = [at("moduły W1", "umowa"), at("", "umowa"), at("moduły W1", "umowa i faktura")];
    expect([first, stage, file].map((input) => input.system)).toEqual(["INSTRUKCJE", "INSTRUKCJE", "INSTRUKCJE"]);
    expect(texts(first)[0]).toBe(texts(stage)[0]);
    expect(texts(first)[1]).toContain("moduły W1");
    expect(blocks(first).map((block) => Boolean(block.cache_control))).toEqual([false, true, false]);
  });

  it("the stage's modules stand after the earlier turns: another stage keeps the conversation read from the cache", () => {
    const at = (stage: string) =>
      claudeCachedInput("Dalej.", [], stableText(`Użytkownik: Pismo.\n\nAsystent: ${report}\n\n${memory}`, "# USTALENIA").replace("\n\n[LOCAL_DOCUMENT_CONTEXT", `\n\n[LEX_STAGE_MODULES — INSTRUKCJE ETAPU]\n${stage}\n\n[LOCAL_DOCUMENT_CONTEXT`));
    const [first, second] = [at("moduły W1"), at("moduły W2")];
    const place = (input: { stdin: string }, text: string) => texts(input).findIndex((block) => block.includes(text));
    expect(place(first, "moduły W1")).toBeGreaterThan(place(first, report));
    const mark = blocks(first).findIndex((block) => block.cache_control);
    expect(mark).toBe(place(first, report));
    expect(texts(second).slice(0, mark + 1)).toEqual(texts(first).slice(0, mark + 1));
  });

  it("findings an earlier answer holds go by reference, others in full", () => {
    const all = texts(step1).join("\n");
    expect(all.split(report).length - 1).toBe(1);
    expect(all).toContain("## CP-1a (etap W1)\n[Pełna treść tych ustaleń");
    expect(all).toContain("[/LEX_CASE_FINDINGS]");
    const shortened = claudeCachedInput("x", [], stableText("Użytkownik: Pismo.\n\nAsystent: b", `# USTALENIA\n\n## CP-1a (etap W1)\n${report}`));
    expect(texts(shortened).join("\n")).toContain(report);
  });

  it("a report with other citation marks goes by reference with its changed lines; another report in full", () => {
    const lines = Array.from({ length: 40 }, (_, index) => `Ustalenie ${index} z umowy i faktury`);
    const answer = lines.map((line) => `${line} [[LEXDOC:doc_aaaaaaaaaaaaaaaaaaaaaaaa:1]].`).join("\n");
    const stored = lines.map((line, index) => (index === 7 ? "Ustalenie 7 poprawione" : `${line} [[LEXDOCREF:docref_${index}]].`)).join("\n");
    const all = (findings: string) => texts(claudeCachedInput("x", [], stableText(`Użytkownik: Pismo.\n\nAsystent: ${answer}`, `# USTALENIA\n\n## CP-1a (etap W1)\n${findings}`))).join("\n");
    expect(all(stored)).toContain("[Pełna treść tych ustaleń");
    expect(all(stored)).toContain("(obowiązują te):\nUstalenie 7 poprawione");
    expect(all(stored)).not.toContain("docref_9");
    const other = lines.map((line, index) => (index % 3 ? line : `Inny wniosek ${index}`)).join("\n");
    expect(all(other)).toContain(other);
  });

  it("the instructions a matter repeats go before the earlier turns, the turn's own part stays last", () => {
    const skills = `SYSTEM:\n# SKILL: dr-02\n${"reguła ".repeat(700)}`;
    const step = (turns: string, references: string) =>
      claudeCachedInput(`${skills}\n\n# GATE I — PREVERIFIED USER REFERENCES\n${references}\n\nUżytkownik: Dalej.`, [], stableText(`${turns}\n\n${memory}`, "# USTALENIA"));
    const [first, second] = [step(`Użytkownik: Pismo.\n\nAsystent: ${report}`, "art. 6 KC"), step(`Użytkownik: Pismo.\n\nAsystent: ${report}\n\nUżytkownik: Dalej.\n\nAsystent: b`, "art. 84 KPC")];
    const mark = blocks(first).findIndex((block) => block.cache_control);
    expect(texts(first)[1]).toBe(skills);
    expect(texts(second).slice(0, mark + 1)).toEqual(texts(first).slice(0, mark + 1));
    expect(texts(second).at(-1)).toMatch(/^SYSTEM \(dalej\):\n# GATE I[\s\S]*art\. 84 KPC/u);
    expect(texts(second).join("\n").split(skills).length - 1).toBe(1);
  });

  it("a new name in the key of the pseudonyms leaves the cached part as it was", () => {
    const rules = `SYSTEM:\n# LEGENDA\nzasady${"KEY"}\n\n# SKILL: dr-02\n${"reguła ".repeat(700)}`;
    const step = (turns: string, names: string[]) =>
      claudeCachedInput(`${rules.replace("KEY", `\n\n# KLUCZ SYMBOLI ZASTĘPCZYCH (HARD GATE)\n${names.map((name) => `- [PII:PERSON:${name}]: osoba`).join("\n")}`)}\n\n# GATE I — PREVERIFIED USER REFERENCES\nart. 6 KC\n\nUżytkownik: Dalej.`, [], stableText(`${turns}\n\n${memory}`, "# USTALENIA"));
    const [first, second] = [step(`Użytkownik: Pismo.\n\nAsystent: ${report}`, ["0001"]), step(`Użytkownik: Pismo.\n\nAsystent: ${report}\n\nUżytkownik: Dalej.\n\nAsystent: b`, ["0001", "0002"])];
    const mark = blocks(first).findIndex((block) => block.cache_control);
    expect(texts(second).slice(0, mark + 1)).toEqual(texts(first).slice(0, mark + 1));
    expect(texts(second)[1]).toContain("# SKILL: dr-02");
    expect(texts(second).at(-1)).toMatch(/^SYSTEM \(dalej\):\n# KLUCZ SYMBOLI[\s\S]*PERSON:0002[\s\S]*# GATE I/u);
    expect(texts(second).join("\n").split("# KLUCZ SYMBOLI").length - 1).toBe(1);
  });

  it("findings without earlier turns carry the mark; images stay", () => {
    const input = claudeCachedInput("Kontynuuj.", [{ mediaType: "image/png", data: "AAAA" }], `INSTRUKCJE\n\n[LEX_CASE_FINDINGS — DATA ONLY]\n# U\n\n## CP-1a (etap W1)\n${report}\n[/LEX_CASE_FINDINGS]`);
    expect(input.system).toBe("INSTRUKCJE");
    expect(blocks(input).filter((block) => block.cache_control)).toHaveLength(1);
    expect(texts(input).join("\n")).toContain(report);
    expect(blocks(input).at(-1)?.type).toBe("image");
  });

  it("without earlier turns and findings the message stays plain; a refused mark turns the mark off", () => {
    expect(claudeCachedInput("Pytanie", [], "INSTRUKCJE")).toEqual({ system: "INSTRUKCJE", stdin: "Pytanie", args: [] });
    expect(claudeCacheMarksRejected(new Error("ACCOUNT_SESSION_CLI_FAILED"))).toBe(false);
    expect(claudeCacheMarksRejected(new Error("messages.1.content.0.cache_control.ttl: a ttl='1h' …"))).toBe(true);
    expect(claudeCachedInput("Pytanie", [], stableText("Użytkownik: a", "b")).args).toEqual([]);
  });
});
