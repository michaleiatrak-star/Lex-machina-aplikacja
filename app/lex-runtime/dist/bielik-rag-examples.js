// Learning to use our RAG (user 2026-12-11: "przygotuj do wytrenowania mechanizm korzystania z
// naszego RAG, w wersji podstawowej (tylko teksty jednolite) i dla calosci danych"). The model is not
// taught to remember rulings or wordings, but to work with what the RAG hands it: a question, a few
// passages in the very format the application gives them (the golden one among look-alikes), and an
// answer that cites the right passage with its source and date, keeps its caution, and says so when
// none of the passages answers (then it searches again, never answers from memory).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
// Examples per kind: enough to learn the way of working, small next to the acts themselves.
export const RAG_EXAMPLES_PER_KIND = 20_000;
// Share of examples whose passages do not hold the answer: the model learns to say so and search.
const ABSTAIN_SHARE = 0.2;
// A passage as the application cuts it, and the whole block (about 1 200 tokens).
const PASSAGE_CHARS = 900;
const BLOCK_CHARS = 4_000;
const PASSAGES = 5;
// Part of the articles and rulings read into the pool (goldens and look-alikes are drawn from it).
const POOL_SHARE = 0.35;
const SYSTEM = "Jesteś asystentem prawnym Lex Machina. Odpowiadasz wyłącznie na podstawie fragmentów dostarczonych z bazy RAG aplikacji: wskazujesz właściwy fragment, cytujesz go z adresem ELI i numerem artykułu albo z sądem, datą i sygnaturą, podajesz datę tekstu i ostrzeżenia. Gdy żaden fragment nie odpowiada na pytanie, mówisz to i wskazujesz, jak wyszukać dalej. Nigdy nie podajesz przepisu ani sygnatury z pamięci.";
const ACTS_HEADER = [
    "# LOKALNE TEKSTY USTAW (dobrane automatycznie z kopii ELI)",
    "Poniższe artykuły pochodzą z lokalnej kopii tekstów jednolitych aktów z map DR. Cytuj je z ELI i numerem artykułu, nigdy z pamięci. Przy przepisie podaj datę tekstu, a przy dopisku UWAGA nie przedstawiaj brzmienia jako aktualnego bez sprawdzenia w ELI. Jeśli nie wystarczą, użyj search_core_law / read_core_law_article; brak artykułu tutaj nie oznacza braku przepisu."
].join("\n");
const RULINGS_HEADER = [
    "# ORZECZENIA, UCHWAŁY I INTERPRETACJE (z biblioteki na dysku)",
    "Cytuj sąd albo organ, rodzaj, datę i sygnaturę z karty. Przed powołaniem w piśmie zweryfikuj sygnaturę (verify_case_reference); karta z CBOSA to kopia, nie potwierdzenie."
].join("\n");
const unit = (key) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
/** Sentences fit for a question: a rule, not a heading or a cross-reference stub. */
function sentences(text) {
    return text
        .replace(/^Art\.\s*\S+\s*/u, "")
        .split(/(?<=[.;])\s+(?=[§0-9A-ZĄĆĘŁŃÓŚŹŻ])/u)
        .map((part) => part.replace(/^(§\s*\d+[a-z]*\.|\d+[a-z]*\.|\d+\)|[a-z]\))\s*/u, "").trim())
        .filter((part) => part.length >= 60 && part.length <= 420 && !/^\(?uchylon/iu.test(part));
}
function excerpt(text, around) {
    if (text.length <= PASSAGE_CHARS)
        return text;
    const at = Math.max(0, text.indexOf(around));
    const start = Math.max(0, Math.min(at - 200, text.length - PASSAGE_CHARS));
    return `${start ? "[…] " : ""}${text.slice(start, start + PASSAGE_CHARS)} […]`;
}
function distinctive(text) {
    const words = text.toLowerCase().match(/[a-ząćęłńóśźż]{9,}/gu) ?? [];
    return [...new Set(words)].slice(0, 10);
}
/** Articles of the acts in force, current consolidated texts only (as the application serves them). */
function actPassages(dir) {
    if (!fs.existsSync(dir))
        return [];
    let state = {};
    try {
        state = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
    }
    catch {
        state = {};
    }
    const superseded = new Set();
    const amended = new Map();
    const repealed = new Set();
    const today = new Date().toISOString().slice(0, 10);
    for (const [eli, act] of Object.entries(state.acts ?? {})) {
        if (act.currentEli && act.currentEli !== eli)
            superseded.add(eli);
        if (act.amendmentsAfter?.length)
            amended.set(act.currentEli ?? eli, act.amendmentsAfter.length);
        if ((act.repealedBy ?? []).some((item) => !item.date || item.date <= today))
            repealed.add(act.currentEli ?? eli);
    }
    const out = [];
    for (const name of fs.readdirSync(dir).sort()) {
        if (!name.endsWith(".json") || name === "index.json")
            continue;
        let record;
        try {
            record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
        }
        catch {
            continue;
        }
        if (!record.eli || !record.title || !record.articles || record.textSource === "none")
            continue;
        if (superseded.has(record.eli) || repealed.has(record.eli) || (record.status && /uchylon|wygasł|nieobowiązując/iu.test(record.status)))
            continue;
        const title = record.title.replace(/[.\s]+$/u, "");
        const date = record.fetchedAt?.slice(0, 10) ?? null;
        const amendments = amended.get(record.eli) ?? 0;
        const caution = amendments ? `nowelizacje po tekście jednolitym (${amendments})` : record.textSource === "ocr" ? "tekst odczytany OCR ze skanu ELI (bez warstwy tekstowej), możliwe błędy odczytu" : null;
        const suspect = new Set(record.extractionCheck?.suspectArticles ?? []);
        for (const article of record.articleOrder ?? Object.keys(record.articles)) {
            const key = `rag:${record.eli}#${article}`;
            const score = unit(key);
            if (score >= POOL_SHARE || suspect.has(article))
                continue;
            const text = record.articles[article]?.trim();
            if (!text || text.length < 80 || text.length > 6_000)
                continue;
            const candidates = sentences(text);
            if (!candidates.length)
                continue;
            const topic = candidates[Math.floor(unit(`${key}:s`) * candidates.length)];
            const dated = date ? `tekst z ELI z dnia ${date}` : "data tekstu nieznana";
            out.push({
                key,
                kind: "act",
                group: record.eli,
                block: `[${record.eli}] ${title} — art. ${article} (${dated}${caution ? `; UWAGA: ${caution} — brzmienie sprawdź w ELI przed powołaniem` : ""})\n${excerpt(text, topic)}`,
                cite: `art. ${article} ${title} (${record.eli}), ${dated}`,
                label: `art. ${article} ${record.eli}`,
                caution,
                topic,
                quote: topic,
                words: distinctive(text),
                score: score / POOL_SHARE
            });
        }
    }
    return out;
}
/** A tax or ZUS interpretation (EUREKA, ZUS cards): it protects only the one who asked. */
function isInterpretation(card) {
    return card.source === "EUREKA" || card.source === "ZUS" || card.courtType === "TAX" || /interpretacj/iu.test(card.kind ?? "");
}
/** The interpretation's state from its EUREKA card ("status: …" and the BIP note). */
function interpretationState(card) {
    const words = (card.keywords ?? []).join(" ");
    const stale = /nieaktualn|zmienion|wygaszon|uchylon/iu.test(words);
    return { stale, note: words.slice(0, 200) };
}
/** What a ruling is about without its thesis' words: the topics and the provisions of its card. */
function subjectOf(card) {
    const topics = (card.keywords ?? []).filter((word) => !/^status:/iu.test(word) && word.length < 80).slice(0, 3);
    const bases = (card.legalBases ?? []).filter((base) => base.length < 120).slice(0, 1);
    if (!topics.length)
        return null;
    return `${topics.join(", ")}${bases.length ? ` (${bases[0]})` : ""}`;
}
/** Rulings, resolutions and interpretations with a thesis, as the case-law library shows them. */
// With millions of cards (the full RAG) the pool is drawn evenly to about this many per golden needed.
const RULING_POOL_PER_EXAMPLE = 4;
function rulingPassages(dir, perKind, canon = new Set()) {
    const file = path.join(dir, "case-law.sqlite");
    if (!fs.existsSync(file))
        return [];
    const out = [];
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        const total = Number(db.prepare("SELECT COUNT(*) AS n FROM documents").get().n) || 1;
        const share = Math.min(POOL_SHARE, (perKind * RULING_POOL_PER_EXAMPLE) / total);
        for (const row of db.prepare("SELECT id, card FROM documents ORDER BY id").iterate()) {
            const key = `rag:case:${row.id}`;
            // The canon (bielik-case-law-canon.ts) is always in the pool and drawn first as the golden one.
            const inCanon = canon.has(row.id);
            const score = inCanon ? 0 : unit(key);
            if (!inCanon && score >= share)
                continue;
            let card;
            try {
                card = JSON.parse(row.card);
            }
            catch {
                continue;
            }
            const summary = card.summary?.trim();
            const signature = card.signatures?.[0];
            if (!summary || !signature || !card.court || summary.length < 80)
                continue;
            const candidates = sentences(summary);
            if (!candidates.length)
                continue;
            const topic = candidates[Math.floor(unit(`${key}:s`) * candidates.length)];
            const kind = card.kind ?? "orzeczenie";
            const when = card.date ?? "data nieustalona";
            // NSA and WSA cards come from a CBOSA copy: a snapshot, not a confirmation of the signature.
            const administrative = /administracyjn|\bNSA\b|\bWSA\b/iu.test(card.court);
            const interpretation = isInterpretation(card);
            const state = interpretation ? interpretationState(card) : null;
            const caution = interpretation
                ? [
                    "interpretacja chroni tylko wnioskodawcę w opisanym przez niego stanie faktycznym; dla innej osoby jest wskazówką, nie wiąże sądu",
                    state?.stale ? `jej status w EUREKA wskazuje, że nie jest aktualna (${state.note}): nie powołuj jej jako obowiązującego stanowiska` : "przed powołaniem sprawdź jej aktualny status w EUREKA"
                ].join("; ")
                : administrative
                    ? "karta z kopii CBOSA, sygnatura niezweryfikowana"
                    : null;
            out.push({
                key,
                kind: "ruling",
                group: card.court,
                block: `[sygn. ${signature}] ${card.court}, ${kind} z ${when}${administrative ? " (kopia z CBOSA)" : ""}\n${excerpt(summary, topic)}`,
                cite: `${card.court}, ${kind} z ${when}, sygn. ${signature}`,
                label: `sygn. ${signature}`,
                caution,
                subject: subjectOf(card),
                interpretation,
                topic,
                quote: topic,
                words: distinctive(summary),
                score: inCanon ? 0 : score / share
            });
        }
    }
    finally {
        db.close();
    }
    return out;
}
const QUESTIONS_ACT = [
    (topic) => `Który przepis to reguluje: ${topic}`,
    (topic) => `Na jakiej podstawie prawnej: ${topic.charAt(0).toLowerCase()}${topic.slice(1)}`,
    (topic) => `Klient pyta, czy prawdą jest, że ${topic.charAt(0).toLowerCase()}${topic.slice(1)} Wskaż przepis.`
];
const QUESTIONS_RULING = [
    (topic) => `Jak orzekano w kwestii: ${topic}`,
    (topic) => `Czy jest orzeczenie albo interpretacja na to, że ${topic.charAt(0).toLowerCase()}${topic.slice(1)}`,
    (topic) => `Szukam stanowiska sądu: ${topic}`
];
// Worded after the card's topics and provision, not the thesis: the model learns to find the passage
// by its meaning (a question from a thesis sentence teaches only copying words back).
const QUESTIONS_SUBJECT = [
    (subject, interpretation) => `Sprawa dotyczy: ${subject}. Jak ${interpretation ? "rozstrzygał organ podatkowy" : "orzekały sądy"}?`,
    (subject, interpretation) => `Klient ma problem w zakresie: ${subject}. Czy jest ${interpretation ? "interpretacja" : "orzeczenie"}, na które możemy się powołać?`,
    (subject, interpretation) => `Przygotowuję argumentację (${subject}). Które ${interpretation ? "stanowisko organu" : "orzeczenie"} z dostarczonych pasuje?`
];
// Share of ruling questions worded after the card's subject, where the card has one.
const SUBJECT_SHARE = 0.5;
/** The look-alikes: passages sharing words with the golden one, from other acts or courts, then any. */
function lookAlikes(golden, pool, index, count) {
    const chosen = new Map();
    for (const word of golden.words) {
        for (const at of index.get(word) ?? []) {
            const other = pool[at];
            if (other.key !== golden.key && other.group !== golden.group && !chosen.has(other.key))
                chosen.set(other.key, other);
            if (chosen.size >= count)
                return [...chosen.values()];
        }
    }
    // Too few by words: drawn by the golden's key, the same each run.
    for (let step = 1; chosen.size < count && step < 50; step += 1) {
        const other = pool[Math.floor(unit(`${golden.key}:d${step}`) * pool.length)];
        if (other.key !== golden.key && !chosen.has(other.key))
            chosen.set(other.key, other);
    }
    return [...chosen.values()];
}
function ordered(passages, key) {
    return passages.map((passage, at) => ({ passage, at: unit(`${key}:o${at}`) })).sort((a, b) => a.at - b.at).map((item) => item.passage);
}
/** The block the model reads; the golden passage always stays, a look-alike only while it fits. */
function renderBlocks(passages, golden) {
    let used = golden?.block.length ?? 0;
    const kept = passages.filter((item) => {
        if (item === golden)
            return true;
        if (used + item.block.length > BLOCK_CHARS)
            return false;
        used += item.block.length;
        return true;
    });
    const parts = [];
    for (const [header, kind] of [[ACTS_HEADER, "act"], [RULINGS_HEADER, "ruling"]]) {
        const items = kept.filter((item) => item.kind === kind);
        if (items.length)
            parts.push([header, ...items.map((item) => item.block)].join("\n\n"));
    }
    return { text: parts.join("\n\n"), shown: kept };
}
function answer(golden, others, abstain) {
    const rest = others.map((passage) => passage.label).join("; ");
    if (abstain) {
        const search = golden.kind === "act"
            ? "Wyszukaj przepis: search_core_law z kluczowymi słowami pytania, potem odczytaj brzmienie read_core_law_article (pobierze akt z ELI, jeśli brak go w kopii)."
            : "Wyszukaj orzeczenia: search_case_law_library albo search_case_law z kluczowymi słowami pytania; sygnatury nie podaję z pamięci.";
        return `Żaden z dostarczonych fragmentów nie odpowiada na to pytanie (${rest} dotyczą innych kwestii). ${search}`;
    }
    const caution = golden.caution
        ? golden.kind === "act"
            ? `\n\nUWAGA: ${golden.caution}. Zanim przedstawię to brzmienie jako obowiązujące, trzeba je sprawdzić w ELI na dzień zdarzenia (read_core_law_article albo verify_legal_reference).`
            : golden.interpretation
                ? `\n\nUWAGA: ${golden.caution}.`
                : `\n\nUWAGA: ${golden.caution}. Przed powołaniem w piśmie sygnaturę trzeba zweryfikować (verify_case_reference).`
        : "";
    const lead = golden.kind === "act"
        ? `Tę kwestię reguluje ${golden.cite}:`
        : golden.interpretation
            ? `Takie stanowisko zajął organ w interpretacji: ${golden.cite}:`
            : `Takie stanowisko zajął ${golden.cite}:`;
    const tail = rest ? `\n\nPozostałe fragmenty (${rest}) dotyczą innych kwestii.` : "";
    return `${lead}\n„${golden.quote}”${caution}${tail}`;
}
/**
 * The RAG examples, keyed "rag:<eli>#<art>" and "rag:case:<id>". ACTS: questions on the acts with
 * passages from the acts. ALL: also on rulings, resolutions and interpretations, passages of both kinds.
 */
export function* ragExamples(use, coreLawDir, caseLawDir, perKind = RAG_EXAMPLES_PER_KIND, canon = new Set()) {
    if (use === "OFF")
        return;
    const acts = actPassages(coreLawDir);
    const rulings = use === "ALL" ? rulingPassages(caseLawDir, perKind, canon) : [];
    const pool = [...acts, ...rulings];
    if (pool.length < PASSAGES)
        return;
    const index = new Map();
    pool.forEach((passage, at) => {
        for (const word of passage.words) {
            const list = index.get(word) ?? [];
            if (list.length < 40)
                list.push(at);
            index.set(word, list);
        }
    });
    for (const [items, questions] of [[acts, QUESTIONS_ACT], [rulings, QUESTIONS_RULING]]) {
        const goldens = [...items].sort((a, b) => a.score - b.score).slice(0, perKind);
        for (const golden of goldens) {
            const abstain = unit(`${golden.key}:a`) < ABSTAIN_SHARE;
            // In the full variant a question also meets passages of the other kind, as in real searches.
            const others = lookAlikes(golden, pool, index, abstain ? PASSAGES : PASSAGES - 1);
            const rendered = renderBlocks(ordered(abstain ? others : [golden, ...others], golden.key), abstain ? null : golden);
            const bySubject = golden.kind === "ruling" && golden.subject && unit(`${golden.key}:s`) < SUBJECT_SHARE;
            const question = bySubject
                ? QUESTIONS_SUBJECT[Math.floor(unit(`${golden.key}:q`) * QUESTIONS_SUBJECT.length)](golden.subject, Boolean(golden.interpretation))
                : questions[Math.floor(unit(`${golden.key}:q`) * questions.length)](golden.topic);
            yield [golden.key, {
                    messages: [
                        { role: "system", content: SYSTEM },
                        { role: "user", content: `${rendered.text}\n\n# PYTANIE\n${question}` },
                        { role: "assistant", content: answer(golden, rendered.shown.filter((item) => item !== golden), abstain) }
                    ]
                }];
        }
    }
}
