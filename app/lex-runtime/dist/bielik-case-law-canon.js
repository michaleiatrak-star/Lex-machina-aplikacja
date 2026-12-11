// The canon of rulings (user 2026-12-11: "wyroki, ktore sa najczesciej przywolywane powinny byc obecne,
// szczegolnie te o duzym znaczeniu ... grupa orzeczen bezwzglednie uczona"). Case law comes from the RAG;
// only this small group is learned for good: the rulings most cited by other rulings in the library
// and the resolutions of the Supreme Court and the Supreme Administrative Court and the Constitutional
// Tribunal's rulings, which set the line of case law. Each still carries a caution: before it is cited
// in a pleading its signature is checked in the source.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signatureKey } from "./signature-key.js";
// About 10 000 examples (two per ruling): a few per cent of the set, learned in every run.
export const CANON_LIMIT = 5_000;
// Cited by at least this many rulings in the library (fewer: chance, not a line of case law).
export const CANON_MIN_CITED = 3;
// Resolutions and the Tribunal's rulings weigh as this many citations.
const WEIGHT = [
    [/ (?:CZP|KZP|PZP|UZP|NZP|ZP) \d/u, 25, "uchwała Sądu Najwyższego"],
    [/ (?:OPS|FPS|GPS) \d/u, 25, "uchwała Naczelnego Sądu Administracyjnego"],
    [/^(?:K|SK|P|U|KP|PP) \d/u, 20, "orzeczenie Trybunału Konstytucyjnego"]
];
/**
 * Matters of great weight (user 2026-12-11: "wyroki w istotnych sprawach jak ... kredyt frankowy itd.
 * jako część korpusu do nauki"): for each, the rulings of the library about it, found by its full-text
 * index in the card's topics and thesis, ranked as the canon (resolutions first, then the most cited).
 * Only what the library holds: no signature is named here.
 */
export const CANON_TOPICS = [
    { name: "kredyty frankowe i indeksowane do walut obcych", query: 'frank* OR CHF OR "kredyt indeksowany" OR "kredytu indeksowanego" OR "kredyt denominowany" OR "kredytu denominowanego" OR "klauzula indeksacyjna" OR "klauzuli indeksacyjnej"' },
    { name: "wskaźnik WIBOR w umowach kredytu", query: 'WIBOR OR "wskaźnik referencyjny" OR "wskaźnika referencyjnego"' },
    { name: "sankcja kredytu darmowego", query: '"sankcja kredytu darmowego" OR "sankcji kredytu darmowego"' },
    { name: "klauzule niedozwolone w umowach z konsumentami", query: 'abuzywn* OR "klauzula niedozwolona" OR "klauzule niedozwolone" OR "postanowienie niedozwolone" OR "niedozwolone postanowienie" OR "niedozwolonych postanowień"' },
    { name: "odszkodowanie z ubezpieczenia OC sprawcy", query: '"pojazd zastępczy" OR "pojazdu zastępczego" OR "szkoda całkowita" OR "szkody całkowitej" OR "ubezpieczenia OC" OR "ubezpieczenie OC"' },
    { name: "zadośćuczynienie i ochrona dóbr osobistych", query: 'zadośćuczynien* OR "dobra osobiste" OR "dóbr osobistych"' },
    // Common family matters (user 2026-12-11: "alimenty, spadki, rozwody, to powszechne tematy").
    { name: "zachowek", query: 'zachowek OR zachowku OR "zapis windykacyjny" OR "zapisu windykacyjnego"' },
    { name: "spadki i dziedziczenie", query: 'spadk* OR dziedzicz* OR testament*' },
    { name: "alimenty", query: 'alimenty OR alimentów OR alimentacyjn*' },
    { name: "rozwody, separacja i władza rodzicielska", query: 'rozwod* OR rozwód OR separacj* OR "władza rodzicielska" OR "władzy rodzicielskiej" OR "kontakty z dzieckiem" OR "kontaktów z dzieckiem" OR "podział majątku wspólnego" OR "podziału majątku wspólnego"' },
    { name: "mobbing i dyskryminacja w pracy", query: 'mobbing* OR dyskryminacj*' },
    { name: "wypowiedzenie i rozwiązanie umowy o pracę", query: '"wypowiedzenie umowy o pracę" OR "wypowiedzenia umowy o pracę" OR "rozwiązanie umowy o pracę bez wypowiedzenia" OR "rozwiązania umowy o pracę bez wypowiedzenia"' },
    { name: "upadłość konsumencka", query: '"upadłość konsumencka" OR "upadłości konsumenckiej" OR "upadłość osoby fizycznej" OR "upadłości osoby fizycznej"' },
    { name: "zasiedzenie i służebność przesyłu", query: 'zasiedzeni* OR "służebność przesyłu" OR "służebności przesyłu"' },
    { name: "eksmisja i lokal socjalny", query: 'eksmisj* OR "lokal socjalny" OR "lokalu socjalnego"' },
    { name: "umowy deweloperskie i rękojmia", query: 'deweloper* OR rękojmi*' },
    { name: "odliczenie VAT i puste faktury", query: '"pustych faktur" OR "puste faktury" OR "podatku naliczonego" OR "oszustwo podatkowe" OR "oszustwa podatkowego"' },
    { name: "ochrona danych osobowych (RODO)", query: 'RODO OR "danych osobowych"' }
];
// Rulings per matter (over the canon itself): ~2 700 more rulings, ~5 400 examples.
export const CANON_PER_TOPIC = 150;
// Candidates read per matter from the full-text index before ranking.
const TOPIC_CANDIDATES = 3_000;
const LANDMARK_GLOBS = ["* CZP *", "* KZP *", "* PZP *", "* UZP *", "* NZP *", "* OPS *", "* FPS *", "* GPS *", "K [0-9]*", "SK [0-9]*", "P [0-9]*", "U [0-9]*", "KP [0-9]*", "PP [0-9]*"];
/** The thesis: the card's summary, or a resolution's operative part from its text. */
export function thesisOf(card, text) {
    const summary = card.summary?.trim();
    if (summary && summary.length >= 60)
        return summary;
    if (!text)
        return null;
    const flat = text.replace(/\s+/gu, " ");
    const operative = /(?:podj[aą]ł(?:\s+następującą)?\s+uchwał[eę]|uchwal(?:ił|a)\s*:|orzeka\s*:)\s*:?\s*(.{60,1500}?)(?=\s+(?:UZASADNIENIE|Uzasadnienie|U z a s a d n i e n i e)\b|$)/u.exec(flat)?.[1];
    return operative ? operative.trim().slice(0, 1_500) : null;
}
// A signature in a ruling's text: "III CZP 12/20", "I ACa 100/19", "II FSK 1234/18", "SK 5/20".
const CITED = /(?<![\p{L}\d])((?:[IVX]{1,4} )?[A-Z][A-Za-z]{0,4}(?:-[A-Za-z]{1,3})? \d{1,5}\/\d{2}(?:\d{2})?)(?![\d/])/gu;
const NOT_A_SIGNATURE = /^(?:NR|POZ|DZ|ART|UST|PKT|LIT|NIP|KRS|ZM|STR|TOM|T|R|S|M|L|E|N|ZAŁ|ROK|LP)\b/u;
/** The signatures a ruling cites in its text, its own signatures left out. */
export function citedIn(text, own) {
    const mine = new Set(own.map(signatureKey));
    const out = new Set();
    for (const match of text.normalize("NFKC").replace(/\s+/gu, " ").matchAll(CITED)) {
        const key = signatureKey(match[1]);
        if (!NOT_A_SIGNATURE.test(key) && !mine.has(key))
            out.add(key);
    }
    return out;
}
/**
 * How many rulings in the library cite each signature, read from their texts (the copies from
 * Hugging Face and most sources carry no citation links; only the SAOS dump does). The counts are
 * kept in cacheFile and each build reads only the documents added since the last one.
 */
export async function citationCounts(caseLawDir, cacheFile, log = () => { }) {
    const library = new DatabaseSync(path.join(caseLawDir, "case-law.sqlite"), { readOnly: true });
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const cache = new DatabaseSync(cacheFile);
    try {
        cache.exec("CREATE TABLE IF NOT EXISTS cited (target TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS done (k TEXT PRIMARY KEY, v INTEGER NOT NULL);");
        let last = Number(cache.prepare("SELECT v FROM done WHERE k = 'rowid'").get()?.v ?? 0);
        const total = Number(library.prepare("SELECT COUNT(*) AS n FROM documents WHERE rowid > ?").get(last).n);
        if (!total)
            return;
        log(`Cytowania w treści orzeczeń: do przeczytania ${total} dokumentów.`);
        const batch = library.prepare("SELECT rowid AS r, card, text FROM documents WHERE rowid > ? ORDER BY rowid LIMIT 2000");
        const bump = cache.prepare("INSERT INTO cited (target, n) VALUES (?, 1) ON CONFLICT(target) DO UPDATE SET n = n + 1");
        const mark = cache.prepare("INSERT INTO done (k, v) VALUES ('rowid', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v");
        let read = 0;
        for (;;) {
            const rows = batch.all(last);
            if (!rows.length)
                break;
            cache.exec("BEGIN");
            for (const row of rows) {
                last = Number(row.r);
                if (!row.text)
                    continue;
                let own = [];
                try {
                    own = JSON.parse(row.card).signatures ?? [];
                }
                catch {
                    // a broken card: its text is still read
                }
                for (const target of citedIn(row.text, own))
                    bump.run(target);
            }
            mark.run(last);
            cache.exec("COMMIT");
            read += rows.length;
            // Millions of texts: the server keeps answering between batches.
            await new Promise((resolve) => setImmediate(resolve));
            if (read % 100_000 < rows.length)
                log(`Cytowania w treści orzeczeń: ${read} z ${total}.`);
        }
    }
    finally {
        cache.close();
        library.close();
    }
}
/** The canon, most important first (exported for tests and the dataset). */
export function canonRulings(caseLawDir, limit = CANON_LIMIT, cacheFile = null, perTopic = CANON_PER_TOPIC) {
    const file = path.join(caseLawDir, "case-law.sqlite");
    if (!fs.existsSync(file) || (limit <= 0 && perTopic <= 0))
        return [];
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        const score = new Map();
        const cited = db.prepare("SELECT target, COUNT(DISTINCT id) AS n FROM links WHERE kind = 'CITES_CASE' GROUP BY target HAVING n >= ?").all(CANON_MIN_CITED);
        for (const row of cited)
            score.set(row.target, { cited: Number(row.n), weight: 0, why: null });
        // Counted in the texts: the larger count wins (the SAOS links and the text mostly name the same rulings).
        if (cacheFile && fs.existsSync(cacheFile)) {
            const cache = new DatabaseSync(cacheFile, { readOnly: true });
            try {
                for (const row of cache.prepare("SELECT target, n FROM cited WHERE n >= ?").iterate(CANON_MIN_CITED)) {
                    const entry = score.get(row.target);
                    if (entry)
                        entry.cited = Math.max(entry.cited, Number(row.n));
                    else
                        score.set(row.target, { cited: Number(row.n), weight: 0, why: null });
                }
            }
            finally {
                cache.close();
            }
        }
        const landmarks = db.prepare(`SELECT DISTINCT signature FROM signatures WHERE ${LANDMARK_GLOBS.map(() => "signature GLOB ?").join(" OR ")}`).all(...LANDMARK_GLOBS);
        for (const { signature } of landmarks) {
            const entry = score.get(signature) ?? { cited: 0, weight: 0, why: null };
            score.set(signature, entry);
        }
        for (const [signature, entry] of score) {
            const rule = WEIGHT.find(([pattern]) => pattern.test(signature));
            if (rule)
                [entry.weight, entry.why] = [rule[1], rule[2]];
        }
        const ranked = [...score].sort((a, b) => b[1].cited + b[1].weight - (a[1].cited + a[1].weight) || a[0].localeCompare(b[0]));
        const documents = db.prepare("SELECT d.id AS id, d.card AS card, d.text AS text FROM signatures s JOIN documents d ON d.id = s.id WHERE s.signature = ?");
        const out = [];
        const seen = new Set();
        for (const [signature, entry] of ranked) {
            if (out.length >= limit)
                break;
            // Several sources may hold one ruling: the card with the longest thesis.
            let best = null;
            for (const row of documents.all(signature)) {
                if (seen.has(row.id))
                    continue;
                let card;
                try {
                    card = JSON.parse(row.card);
                }
                catch {
                    continue;
                }
                const thesis = thesisOf(card, row.text);
                if (!thesis || !card.court)
                    continue;
                if (best && best.thesis.length >= thesis.length)
                    continue;
                best = {
                    id: row.id,
                    signature: card.signatures?.[0] ?? signature,
                    court: card.court,
                    kind: card.kind ?? (entry.why?.startsWith("uchwała") ? "uchwała" : "orzeczenie"),
                    date: card.date ?? null,
                    thesis,
                    url: card.url ?? null,
                    legalBases: card.legalBases ?? [],
                    citedBy: entry.cited,
                    why: [entry.why, entry.cited ? `cytowane w ${entry.cited} orzeczeniach z biblioteki` : null].filter(Boolean).join("; "),
                    administrative: /administracyjn|\bNSA\b|\bWSA\b/iu.test(card.court)
                };
            }
            if (!best)
                continue;
            seen.add(best.id);
            out.push(best);
        }
        if (perTopic > 0)
            out.push(...topicRulings(db, score, seen, perTopic));
        return out;
    }
    finally {
        db.close();
    }
}
/** The rulings of each matter in CANON_TOPICS, ranked as the canon; none already in it. */
function topicRulings(db, score, seen, perTopic) {
    const indexed = db.prepare("SELECT name FROM sqlite_master WHERE name = 'documents_fts'").get();
    if (!indexed)
        return [];
    const out = [];
    const find = db.prepare("SELECT d.id AS id, d.card AS card, d.text AS text FROM documents_fts f JOIN documents d ON d.id = f.id WHERE documents_fts MATCH ? LIMIT ?");
    for (const topic of CANON_TOPICS) {
        let rows;
        try {
            // In the card's topics and thesis: a word in a long text alone is not what a ruling is about.
            rows = find.all(`{keywords summary}: (${topic.query})`, TOPIC_CANDIDATES);
        }
        catch {
            continue;
        }
        const candidates = [];
        for (const row of rows) {
            if (seen.has(row.id))
                continue;
            let card;
            try {
                card = JSON.parse(row.card);
            }
            catch {
                continue;
            }
            const signature = card.signatures?.[0];
            const thesis = thesisOf(card, row.text);
            if (!signature || !thesis || !card.court)
                continue;
            const entry = score.get(signature);
            const rule = WEIGHT.find(([pattern]) => pattern.test(signature));
            const cited = entry?.cited ?? 0;
            candidates.push({
                rank: cited + (rule?.[1] ?? 0),
                ruling: {
                    id: row.id,
                    signature,
                    court: card.court,
                    kind: card.kind ?? (rule?.[2].startsWith("uchwała") ? "uchwała" : "orzeczenie"),
                    date: card.date ?? null,
                    thesis,
                    url: card.url ?? null,
                    legalBases: card.legalBases ?? [],
                    citedBy: cited,
                    why: [`ważna sprawa: ${topic.name}`, rule?.[2] ?? null, cited ? `cytowane w ${cited} orzeczeniach z biblioteki` : null].filter(Boolean).join("; "),
                    administrative: /administracyjn|\bNSA\b|\bWSA\b/iu.test(card.court)
                }
            });
        }
        // Ties (no citation counted): the newer ruling first, the newest line of case law.
        candidates.sort((a, b) => b.rank - a.rank || (b.ruling.date ?? "").localeCompare(a.ruling.date ?? "") || a.ruling.signature.localeCompare(b.ruling.signature));
        for (const { ruling } of candidates.slice(0, perTopic)) {
            seen.add(ruling.id);
            out.push(ruling);
        }
    }
    return out;
}
const SYSTEM = "Jesteś asystentem prawnym Lex Machina. Odpowiadasz po polsku, podajesz źródło (adres ELI albo sygnaturę i sąd) i datę stanu prawnego. Brzmienie przepisu sprawdza się zawsze w źródle urzędowym.";
/** Two examples per canon ruling: what it decided, and which ruling holds a given thesis. */
export function* canonExamples(rulings) {
    for (const ruling of rulings) {
        const when = ruling.date ?? "daty nieustalonej";
        const source = `${ruling.court}, ${ruling.kind} z ${when}, sygn. ${ruling.signature}${ruling.url ? `, ${ruling.url}` : ""}`;
        const caution = ruling.administrative
            ? "Karta pochodzi z kopii CBOSA: przed powołaniem sprawdź sygnaturę i tezę w CBOSA (verify_case_reference)."
            : "Przed powołaniem w piśmie sprawdź sygnaturę i tezę w źródle (verify_case_reference) i to, czy linia orzecznicza się nie zmieniła.";
        const bases = ruling.legalBases.length ? `\nPodstawa prawna: ${ruling.legalBases.slice(0, 6).join("; ")}.` : "";
        const first = ruling.thesis.split(/(?<=[.;])\s+/u)[0].slice(0, 300);
        yield [`canon:${ruling.id}`, {
                messages: [
                    { role: "system", content: SYSTEM },
                    { role: "user", content: `Co rozstrzygnął ${ruling.court} w sprawie ${ruling.signature}${ruling.date ? ` (${ruling.date})` : ""}?` },
                    { role: "assistant", content: `${ruling.thesis}${bases}\n\nŹródło: ${source}. Znaczenie: ${ruling.why}.\n${caution}` }
                ]
            }];
        yield [`canon:${ruling.id}#teza`, {
                messages: [
                    { role: "system", content: SYSTEM },
                    { role: "user", content: `Które orzeczenie przyjęło, że ${first.charAt(0).toLowerCase()}${first.slice(1)}` },
                    { role: "assistant", content: `To ${ruling.kind} ${ruling.court} z ${when}, sygn. ${ruling.signature} (${ruling.why}). Teza: ${ruling.thesis.slice(0, 600)}\n\n${caution}` }
                ]
            }];
    }
}
