import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const MAX_TEXT = 2_000_000;
export function courtOfCard(cardUrl) {
    let host = "";
    try {
        host = new URL(cardUrl).hostname.toLowerCase();
    }
    catch {
        return "?";
    }
    if (/(^|\.)sn\.pl$/.test(host))
        return "SN";
    if (host === "orzeczenia.nsa.gov.pl")
        return "NSA/WSA";
    if (host === "orzeczenia.ms.gov.pl" || /^orzeczenia\.[a-z0-9-]+\.(sr|so|sa)\.gov\.pl$/.test(host))
        return "SP";
    if (/(^|\.)trybunal\.gov\.pl$/.test(host))
        return "TK";
    if (host === "etpcz.ms.gov.pl")
        return "ETPCz";
    if (/(^|\.)saos\.org\.pl$/.test(host))
        return "SAOS";
    if (host === "orzeczenia.uzp.gov.pl")
        return "KIO";
    if (host === "eureka.mf.gov.pl")
        return "EUREKA";
    if (/(^|\.)uodo\.gov\.pl$/.test(host))
        return "UODO";
    if (/(^|\.)curia\.europa\.eu$/.test(host))
        return "TSUE";
    return host;
}
// The library (RAG) keeps official sources only: SAOS is an unofficial copy, used to find a ruling
// and read in the case, never kept in the library (also an earlier copy is not shown or used).
export function inLibrary(cardUrl) {
    return courtOfCard(cardUrl) !== "SAOS";
}
// One key per decision: sn.pl and www.sn.pl cards of the same ID are one card.
function cardKey(cardUrl) {
    try {
        const url = new URL(cardUrl);
        const id = url.searchParams.get("orzeczenie");
        if (/(^|\.)sn\.pl$/i.test(url.hostname) && id)
            return `sn:${id}`;
    }
    catch {
        // not a URL: the text itself is the key
    }
    return cardUrl;
}
export class CaseLawStore {
    dir;
    constructor(dir) {
        this.dir = dir;
    }
    file(cardUrl) {
        return path.join(this.dir, `${createHash("sha256").update(cardKey(cardUrl)).digest("hex").slice(0, 40)}.json`);
    }
    get(cardUrl) {
        try {
            const entry = JSON.parse(fs.readFileSync(this.file(cardUrl), "utf8"));
            return cardKey(entry.cardUrl) === cardKey(cardUrl) && typeof entry.text === "string" ? entry : null;
        }
        catch {
            return null;
        }
    }
    delete(cardUrl) {
        try {
            fs.rmSync(this.file(cardUrl));
            return true;
        }
        catch {
            return false;
        }
    }
    /** Saves a copy once; a later save keeps the first copy and fills in missing metadata. */
    put(input) {
        const text = input.text.trim();
        if (text.length < 40 || text.length > MAX_TEXT)
            return null;
        const existing = this.get(input.cardUrl);
        const entry = existing
            ? {
                ...existing,
                ...(existing.signature || !input.signature ? {} : { signature: input.signature }),
                ...(existing.date || !input.date ? {} : { date: input.date }),
                ...(existing.form || !input.form ? {} : { form: input.form })
            }
            : {
                cardUrl: input.cardUrl,
                court: input.court ?? courtOfCard(input.cardUrl),
                ...(input.signature ? { signature: input.signature } : {}),
                ...(input.date ? { date: input.date } : {}),
                ...(input.form ? { form: input.form } : {}),
                text,
                sha256: createHash("sha256").update(text).digest("hex"),
                fetchedAt: input.fetchedAt ?? new Date().toISOString()
            };
        if (existing && JSON.stringify(existing) === JSON.stringify(entry))
            return existing;
        try {
            fs.mkdirSync(this.dir, { recursive: true });
            const target = this.file(input.cardUrl);
            const temporary = `${target}.${process.pid}.tmp`;
            fs.writeFileSync(temporary, JSON.stringify(entry), "utf8");
            fs.renameSync(temporary, target);
            return entry;
        }
        catch {
            return null;
        }
    }
}
const CASE_ID = /^[A-Za-z0-9_-]{1,100}$/;
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"));
    }
    catch {
        return null;
    }
}
function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value), "utf8");
    fs.renameSync(temporary, file);
}
/**
 * Where downloaded decisions live. Each case keeps its own copies (used to
 * mark quotes in that case). The case-law library (Settings, off by
 * default) additionally catalogues every downloaded decision by court,
 * signature and date, searchable by the user and the model.
 */
// Official decisions downloaded once are kept for the next call whatever the library switch
// (user 2026-12-03: "raz pobrany dokument z sieci używaj dalej przy kolejnych jego wywołaniach").
// Not shown in the library catalogue; found by court and signature.
const DOWNLOADED_MAX = 5_000;
export class CaseLawRepository {
    root;
    library;
    downloaded;
    constructor(root) {
        this.root = root;
        this.library = new CaseLawStore(path.join(root, "library"));
        this.downloaded = new CaseLawStore(path.join(root, "downloaded"));
    }
    /** Copies of an official decision already downloaded or in the library, by court and signature. */
    officialCopies(court, signature) {
        const wanted = signature.normalize("NFKC").replace(/\s+/gu, " ").trim().toUpperCase();
        const same = (item) => item.court === court && (item.signature ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim().toUpperCase() === wanted;
        const found = new Map();
        for (const item of readJson(this.downloadedIndexFile()) ?? []) {
            if (!same(item))
                continue;
            const entry = this.downloaded.get(item.cardUrl);
            if (entry)
                found.set(entry.cardUrl, entry);
        }
        for (const item of this.index()) {
            if (!same(item) || found.has(item.cardUrl))
                continue;
            const entry = this.library.get(item.cardUrl);
            if (entry)
                found.set(entry.cardUrl, entry);
        }
        return [...found.values()];
    }
    /** The downloaded copies by card (deduplication compares them with the library, law-dedup.ts). */
    downloadedEntries() {
        return readJson(this.downloadedIndexFile()) ?? [];
    }
    /** The library catalogue's cards (deduplication). */
    libraryCards() {
        return this.index().map((item) => item.cardUrl);
    }
    /** Removes one downloaded copy and its index line (the library keeps its own copy). */
    removeDownloaded(cardUrl) {
        const removed = this.downloaded.delete(cardUrl);
        const index = this.downloadedEntries();
        const rest = index.filter((item) => item.cardUrl !== cardUrl);
        if (rest.length !== index.length)
            writeJson(this.downloadedIndexFile(), rest);
        return removed;
    }
    downloadedIndexFile() {
        return path.join(this.root, "downloaded", "index.json");
    }
    keepDownloaded(input) {
        if (!inLibrary(input.cardUrl) || !input.signature)
            return;
        const kept = this.downloaded.put(input);
        if (!kept?.signature)
            return;
        const rest = (readJson(this.downloadedIndexFile()) ?? []).filter((item) => item.cardUrl !== kept.cardUrl);
        const index = [...rest, { cardUrl: kept.cardUrl, court: kept.court, signature: kept.signature }];
        // The oldest copies go first when the cap is reached.
        for (const dropped of index.splice(0, Math.max(0, index.length - DOWNLOADED_MAX)))
            this.downloaded.delete(dropped.cardUrl);
        try {
            writeJson(this.downloadedIndexFile(), index);
        }
        catch {
            // the copy stays usable by its card; only the lookup by signature misses it
        }
    }
    libraryEnabled() {
        return readJson(path.join(this.root, "settings.json"))?.library === true;
    }
    setLibraryEnabled(enabled) {
        writeJson(path.join(this.root, "settings.json"), { library: enabled });
    }
    forCase(caseId) {
        return CASE_ID.test(caseId) ? new CaseLawStore(path.join(this.root, "cases", caseId)) : null;
    }
    /** The case's copy first, then the library (when enabled). */
    get(cardUrl, caseId) {
        return (caseId ? this.forCase(caseId)?.get(cardUrl) : null) ?? (this.libraryEnabled() && inLibrary(cardUrl) ? this.library.get(cardUrl) : null) ??
            (inLibrary(cardUrl) ? this.downloaded.get(cardUrl) : null) ?? null;
    }
    /** Saves into the case (when given) and into the library (when enabled). */
    put(input, caseId) {
        this.keepDownloaded(input);
        const inCase = caseId ? this.forCase(caseId)?.put(input) ?? null : null;
        const kept = this.libraryEnabled() && inLibrary(input.cardUrl) ? this.library.put(input) : null;
        if (kept)
            this.indexEntry(kept);
        return inCase ?? kept;
    }
    indexFile() {
        return path.join(this.root, "library", "index.json");
    }
    index() {
        return readJson(this.indexFile()) ?? [];
    }
    indexEntry(entry) {
        const { text, ...meta } = entry;
        const rest = this.index().filter((item) => item.cardUrl !== entry.cardUrl);
        writeJson(this.indexFile(), [...rest, { ...meta, chars: text.length }]);
    }
    /** The library catalogue: newest first; a query matches the signature, court or text. */
    catalog(query = "", limit = 50) {
        const all = this.index().filter((item) => inLibrary(item.cardUrl)).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt));
        const wanted = query.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("pl");
        if (!wanted)
            return all.slice(0, limit);
        const found = [];
        for (const item of all) {
            if (found.length >= limit)
                break;
            const meta = [item.court, item.signature, item.form, item.date].filter(Boolean).join(" ").toLocaleLowerCase("pl");
            if (meta.includes(wanted)) {
                found.push(item);
                continue;
            }
            const text = this.library.get(item.cardUrl)?.text;
            const at = text ? text.normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase("pl").indexOf(wanted) : -1;
            if (text && at >= 0) {
                const flat = text.normalize("NFKC").replace(/\s+/g, " ");
                found.push({ ...item, snippet: flat.slice(Math.max(0, at - 200), at + wanted.length + 300) });
            }
        }
        return found;
    }
    /** The library's copies for a package (the court mapped to the database's source names). */
    *exportEntries(sources) {
        for (const item of this.index()) {
            if (!inLibrary(item.cardUrl))
                continue;
            if (sources?.length && !sources.includes(packageSource(item.court)))
                continue;
            const entry = this.library.get(item.cardUrl);
            if (entry)
                yield entry;
        }
    }
    /**
     * A copy from a package: kept in the library whatever the switch (the user loaded it on
     * purpose); false when this library already holds the same text or the copy is not usable.
     */
    importEntry(entry) {
        if (!entry || typeof entry.cardUrl !== "string" || typeof entry.text !== "string" || !inLibrary(entry.cardUrl))
            return "invalid";
        const before = this.library.get(entry.cardUrl);
        if (before && before.sha256 === createHash("sha256").update(entry.text.trim()).digest("hex"))
            return "skipped";
        const kept = this.library.put({
            cardUrl: entry.cardUrl,
            text: entry.text,
            ...(typeof entry.court === "string" ? { court: entry.court } : {}),
            ...(typeof entry.signature === "string" ? { signature: entry.signature } : {}),
            ...(typeof entry.date === "string" ? { date: entry.date } : {}),
            ...(typeof entry.form === "string" ? { form: entry.form } : {}),
            ...(typeof entry.fetchedAt === "string" ? { fetchedAt: entry.fetchedAt } : {})
        });
        if (!kept)
            return "invalid";
        this.indexEntry(kept);
        return before ? "skipped" : "imported";
    }
    remove(cardUrl) {
        const rest = this.index().filter((item) => item.cardUrl !== cardUrl);
        const removed = this.library.delete(cardUrl);
        writeJson(this.indexFile(), rest);
        return removed;
    }
    removeCase(caseId) {
        if (CASE_ID.test(caseId))
            fs.rmSync(path.join(this.root, "cases", caseId), { recursive: true, force: true });
    }
}
// The library's courts named like the database's sources, for choosing what goes into a package.
export function packageSource(court) {
    return court === "NSA/WSA" ? "CBOSA" : court;
}
let configured = null;
/** The application's repository (set by the HTTP server); null in tests and tools without a data directory. */
export function configureCaseLawStore(dir) {
    configured = dir ? new CaseLawRepository(dir) : null;
}
export function caseLawRepository() {
    return configured;
}
