import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Postal addresses of other countries ("Hauptstraße 5, 10115 Berlin", "12 rue de Rivoli,
// 75001 Paris", "Na Příkopě 15, 110 00 Praha 1", "1010 Wien, Stephansplatz 1"): a postal code
// in a foreign format before a locality of the EU base (privacy/localities_eu.tsv), widened to
// the street and house number on either side. The country name stays readable.
const POSTCODE = String.raw `(?:(?:[A-Z]{1,2}-)?\d{5}|(?:[A-Z]{1,2}-)?\d{4}(?:-\d{3}|\s?[A-Z]{2}(?![\p{L}]))?|\d{3}\s\d{2}|\d{6}|[A-Z]{3}\s?\d{4})`;
const PLACE_WORD = String.raw `\p{Lu}[\p{L}'’.-]*`;
const PLACE = String.raw `${PLACE_WORD}(?:(?:\s+|-)(?:${PLACE_WORD}|(?:de|del|di|da|am|an|im|in|sur|sous|la|le|les|en|op|aan|den|der|upon)(?=\s+\p{Lu}))){0,3}`;
const CODE_AND_PLACE = new RegExp(String.raw `(?<![\p{L}\p{N}./§-])(${POSTCODE})\s+(${PLACE})(?:\s+(\d{1,2})(?![\p{L}\p{N}.,]?\d))?`, "gu");
// A street with a house number, on the left ("Via Roma 12", "12 rue de Rivoli") or on the right.
const NUMBER = String.raw `\d{1,4}[a-zA-Z]?(?:\s?[/-]\s?\d{1,4}[a-zA-Z]?)?`;
const NUMBER_TOKEN = /^\d{1,4}[a-zA-Z]?(?:[/-]\d{1,4}[a-zA-Z]?)?$/u;
const STREET_WORDS = new Set([
    "rue", "avenue", "boulevard", "bd", "chemin", "place", "allée", "quai", "impasse", "route", "via", "viale", "piazza", "corso",
    "largo", "vicolo", "calle", "avenida", "plaza", "paseo", "carrer", "rua", "travessa", "strada", "bulevardul", "straße", "strasse",
    "gasse", "weg", "platz", "allee", "straat", "laan", "plein", "gracht", "gade", "vej", "gatan", "vägen", "katu", "tie", "utca", "út",
    "ulica", "trg", "cesta", "iela", "gatvė", "tänav", "náměstí", "nám", "třída", "ulice", "námestie", "ulica"
]);
const PARTICLE = /^(?:de|du|des|del|della|di|da|do|dos|das|la|le|les|lo|van|von|der|den|het|am|an|im|na|nad|pod|u|v|ve|i|y|e|et|sur|al|el|of)$/u;
// Where the street and house number ending the text before the code start, or -1.
function streetBefore(before) {
    const found = /([^\n:;(),]*),\s*$/u.exec(before);
    if (!found)
        return -1;
    const tokens = [...found[1].matchAll(/\S+/gu)].map((token) => ({ word: token[0], at: found.index + token.index }));
    const allowed = (word) => /^\p{Lu}/u.test(word) || STREET_WORDS.has(word.toLocaleLowerCase("de")) || PARTICLE.test(word);
    let index = tokens.length - 1;
    const numberLast = index >= 0 && NUMBER_TOKEN.test(tokens[index].word);
    if (numberLast)
        index -= 1;
    let words = 0;
    while (index >= 0 && words < 5 && allowed(tokens[index].word) && !NUMBER_TOKEN.test(tokens[index].word)) {
        index -= 1;
        words += 1;
    }
    // The first word of a street is no particle ("de Rivoli" without "rue").
    while (words && PARTICLE.test(tokens[index + 1].word)) {
        index += 1;
        words -= 1;
    }
    if (!words)
        return -1;
    if (!numberLast) {
        if (index < 0 || !NUMBER_TOKEN.test(tokens[index].word))
            return -1;
        index -= 1;
    }
    return tokens[index + 1].at;
}
const STREET_RIGHT = new RegExp(String.raw `^\s*,\s*\p{Lu}[\p{L}'’.-]*(?:\s+\p{L}[\p{L}'’.-]*){0,4}\s+${NUMBER}(?![\p{L}\p{N}])`, "u");
// Words before a code that make it a number of something else ("art. 1010", "z 2024 r.").
const NOT_ADDRESS_BEFORE = /(?<!\p{L})(?:art|ust|pkt|poz|nr|par|§|lit|zł|r|rok|roku|sygn|dz\.\s*u|kwota|kwocie|kwotę|sumę|suma|sumie)\.?\s*$/iu;
let places = null;
function privacyDir() {
    const worker = process.env.LEX_GAZETTEER_WORKER;
    if (worker)
        return path.dirname(worker);
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../privacy");
}
function localities() {
    if (places)
        return places;
    places = new Set();
    try {
        const text = readFileSync(process.env.LEX_LOCALITIES_EU || path.join(privacyDir(), "localities_eu.tsv"), "utf8");
        for (const line of text.split("\n")) {
            const tab = line.indexOf("\t");
            if (tab > 0)
                places.add(line.slice(0, tab));
        }
    }
    catch {
        // Without the base no foreign address is recognised; the Polish ones still are.
    }
    return places;
}
/** Test seam: another localities file. */
export function useForeignLocalities(file) {
    places = null;
    if (file)
        process.env.LEX_LOCALITIES_EU = file;
    else
        delete process.env.LEX_LOCALITIES_EU;
}
// The longest leading part of the words that is a known locality ("Frankfurt am Main", "Praha").
function knownPlace(words) {
    const parts = words.split(/(?<=\s)|(?=\s)/u);
    const known = localities();
    for (let count = parts.length; count > 0; count -= 1) {
        const candidate = parts.slice(0, count).join("").trim().replace(/[.,]+$/u, "");
        if (candidate.length >= 2 && known.has(candidate.toLocaleLowerCase("pl")))
            return candidate;
    }
    return null;
}
export function detectForeignAddresses(text) {
    const spans = [];
    for (const match of text.matchAll(CODE_AND_PLACE)) {
        const code = match[1];
        // The Polish format belongs to the Polish detector; a year is no postal code without a street.
        if (/^\d{2}-\d{3}$/u.test(code))
            continue;
        const place = knownPlace(match[2]);
        if (!place)
            continue;
        let start = match.index;
        let end = start + match[0].indexOf(match[2]) + place.length;
        if (place === match[2] && match[3])
            end = start + match[0].length;
        if (NOT_ADDRESS_BEFORE.test(text.slice(Math.max(0, start - 12), start)))
            continue;
        const before = text.slice(Math.max(0, start - 80), start);
        const street = streetBefore(before);
        const right = STREET_RIGHT.exec(text.slice(end, end + 70));
        const yearLike = /^(?:1[89]|20)\d{2}$/u.test(code);
        if (yearLike && street < 0 && !right)
            continue;
        if (street >= 0)
            start = start - before.length + street;
        if (right)
            end += right[0].length;
        const value = text.slice(start, end);
        if (spans.some((span) => start < span.end && span.start < end))
            continue;
        spans.push({ start, end, kind: "ADDRESS", value, confidence: 0.85, source: "AUTO" });
    }
    return spans;
}
