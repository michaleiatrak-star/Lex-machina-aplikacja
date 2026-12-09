// One key for a case signature or an interpretation number, wherever two are compared: the
// local database, texts read in the turn, the answer's citations, the verification ledger.
// "sygn. akt II FSK 123/22." and "II FSK 123/22" are one; "I SA / Wa 5/20" is "I SA/WA 5/20".
// A dot inside a token stays: interpretation numbers ("0114-KDIP4-2.4012.597.2024.2.MC") are
// told apart by it; a dot ending a token ("sygn.", "K.", the sentence's end) is dropped.
export function signatureKey(value) {
    return String(value ?? "")
        .normalize("NFKC")
        .replace(/^\s*sygn\.?\s*(?:akt\s*)?:?\s*/iu, "")
        .replace(/\s*\/\s*/gu, "/")
        .replace(/\.(?=\s|$)|(?<=^|\s)\./gu, "")
        .replace(/\s+/gu, " ")
        .trim()
        .toLocaleUpperCase("pl");
}
