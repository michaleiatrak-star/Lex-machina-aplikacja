/**
 * At or above this share the two texts are one document; below it they are different documents of
 * one case. Set high: two decisions for two co-applicants differ in a name only (CBOSA, 0.94),
 * and keeping a second copy costs less than losing a document.
 */
export const SAME_DOCUMENT_CONTAIN = 0.96;
const RUN = 12;
const flat = (text) => text.normalize("NFKC").toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, "");
function runs(text) {
    const counts = new Map();
    for (let i = 0; i + RUN <= text.length; i++) {
        const run = text.slice(i, i + RUN);
        counts.set(run, (counts.get(run) ?? 0) + 1);
    }
    return counts;
}
const round = (value) => Math.round(value * 1000) / 1000;
export function textAgreement(a, b) {
    const left = flat(a);
    const right = flat(b);
    if (left === right)
        return { identical: true, contain: 1, dice: 1, letters: [left.length, right.length] };
    const A = runs(left);
    const B = runs(right);
    const na = Math.max(0, left.length - RUN + 1);
    const nb = Math.max(0, right.length - RUN + 1);
    let common = 0;
    for (const [run, count] of A)
        common += Math.min(count, B.get(run) ?? 0);
    return { identical: false, contain: round(common / Math.max(1, Math.min(na, nb))), dice: round((2 * common) / Math.max(1, na + nb)), letters: [left.length, right.length] };
}
export const emptyDuplicateCheck = () => ({ checked: 0, identical: 0, minor: 0, different: 0, untested: 0, last: [] });
export function duplicateProgress(check) {
    if (!check?.checked)
        return "";
    return `; porównanie z innymi bazami (ta sama sygnatura, data i rodzaj): ${check.checked}, tekst zgodny ${check.identical}, różnice tylko w zapisie (odstępy, anonimizacja, OCR) ${check.minor}, inne dokumenty ${check.different} (zachowane osobno)` +
        (check.untested ? `, bez tekstu do porównania ${check.untested}` : "");
}
