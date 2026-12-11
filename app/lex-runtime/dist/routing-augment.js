import { createHash } from "node:crypto";
/**
 * More routing examples for Bielik from the labelled ones (test on a foreign sample, 2026-12-11:
 * the model and the patterns lost on frames the corpora do not use and on requests for a skill
 * worded otherwise than in the few hand cases of that skill).
 *
 * 1. Framings: the same matter with an opening and a closing that change nothing in the route
 *    (a forwarded question, a colleague's request, time pressure, emotions), some without
 *    diacritics. The label stays: the model learns that the frame does not move the domain.
 * 2. Compositions: a matter of the DR pack (its domain known) with a request for an executive
 *    skill. The label is the matter's domain and the skill: the model learns the request apart
 *    from the matter, for every skill alike (the hand cases have 24 to 220 per skill).
 *
 * Deterministic (hash of the case id): the same dataset each run. Holdout cases must not be
 * passed in: their framings would leak the holdout into training.
 */
const unit = (key) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const pick = (list, key) => list[Math.floor(unit(key) * list.length)];
export function withoutDiacritics(text) {
    return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/gu, "l").replace(/Ł/gu, "L");
}
const OPENINGS = [
    "Przekazuję pytanie od klienta: ",
    "Kolega z kancelarii prosi o pomoc w takiej sprawie. ",
    "Witam serdecznie. ",
    "Pytanie z formularza kontaktowego: ",
    "Klientka dzwoniła dziś rano. ",
    "Mam taką sytuację. ",
    "Wracam do sprawy z zeszłego tygodnia. ",
    "Dostałem od znajomego taką wiadomość: ",
    "Proszę o pomoc. ",
    "Z rozmowy telefonicznej z klientem: "
];
// Closings that must not move the domain (a frame word, e.g. "czas", pulled a matter to DR-04).
const CLOSINGS = [
    " Termin mnie goni.",
    " Zależy mi na czasie.",
    " Klient jest bardzo zdenerwowany.",
    " Nie wiem, od czego zacząć.",
    " Z góry dziękuję za odpowiedź.",
    " Chodzi też o niemałe pieniądze.",
    " Proszę o odpowiedź jeszcze dziś.",
    " To dla mnie ważna sprawa.",
    " Mam na to tylko chwilę w przerwie w pracy.",
    " Rodzina naciska, żebym coś z tym zrobił."
];
/** One framing of a matter: opening, closing, and every third without diacritics, lower case. */
export function framed(q, key) {
    const body = q.trim();
    const text = `${pick(OPENINGS, `${key}:o`)}${body}${pick(CLOSINGS, `${key}:c`)}`;
    return unit(`${key}:d`) < 1 / 3 ? withoutDiacritics(text).toLowerCase() : text;
}
/**
 * Requests for each executive skill, worded after what the skill does (its SKILL.md description),
 * each in several ways. "{m}" is the matter. Every request names a work product, so the request
 * is not a "short question" (matter-complexity WORK_PRODUCT) and the skill stays in its label.
 */
export const SKILL_REQUESTS = {
    "pisma-procesowe-v3": [
        "Przygotuj pozew w tej sprawie. {m}",
        "Napisz odpowiedź na pozew. Stan sprawy: {m}",
        "Potrzebuję apelacji od wyroku w takiej sprawie: {m}",
        "Zredaguj zażalenie. {m}",
        "Sporządź pismo procesowe do sądu, sprawa wygląda tak: {m}"
    ],
    "pisma-proste-v2": [
        "Napisz wezwanie do zapłaty. {m}",
        "Przygotuj krótkie pismo do urzędu w tej sprawie: {m}",
        "Zredaguj wniosek o wydanie zaświadczenia. {m}",
        "Potrzebuję prostego pisma z odpowiedzią na wezwanie. {m}",
        "Sporządź reklamację na piśmie. {m}"
    ],
    "analiza-sadowa-v6": [
        "Przeanalizuj akta tej sprawy i oceń szanse w sądzie. {m}",
        "Zrób pełną analizę sprawy przed rozprawą: fakty, kwalifikacja, ryzyka. {m}",
        "Oceń, jak sąd może rozstrzygnąć tę sprawę, z analizą argumentów obu stron. {m}",
        "Przeanalizuj wyrok i uzasadnienie w takiej sprawie: {m}"
    ],
    "orzeczenia-sadowe-v2": [
        "Znajdź orzecznictwo do tej sprawy. {m}",
        "Jaka jest linia orzecznicza w takiej sytuacji? {m}",
        "Wyszukaj wyroki sądów, które pasują do tego stanu faktycznego. {m}",
        "Potrzebuję orzeczeń na poparcie argumentu w tej sprawie: {m}"
    ],
    "analizator-dowodow-v3": [
        "Oceń dowody, które mamy w tej sprawie. {m}",
        "Oceń, które dowody są mocne, a które słabe. {m}",
        "Przeanalizuj materiał dowodowy i wskaż braki. {m}",
        "Sprawdź, czy dowody pokrywają przesłanki roszczenia. {m}"
    ],
    "przesluchanie-swiadkow-v2-min90": [
        "Przygotuj pytania do świadka w tej sprawie. {m}",
        "Ułóż plan przesłuchania świadka. {m}",
        "Jakie pytania zadać świadkowi strony przeciwnej? {m}",
        "Przygotuj mnie do przesłuchania świadków na rozprawie. {m}"
    ],
    "analizator-przepisow-v2": [
        "Przeanalizuj przepisy, które mają tu zastosowanie, z przesłankami i wykładnią. {m}",
        "Zrób analizę przepisu właściwego dla tej sprawy, także jego brzmienia na dzień zdarzenia. {m}",
        "Wyjaśnij wykładnię przepisów w takim stanie faktycznym. {m}",
        "Przeanalizuj, jak zmieniało się brzmienie przepisów stosowanych w tej sprawie. {m}"
    ],
    "analizator-umow-v1": [
        "Przeanalizuj umowę i wskaż ryzykowne klauzule. {m}",
        "Sprawdź umowę przed podpisaniem. {m}",
        "Przygotuj projekt umowy w takiej sprawie. {m}",
        "Oceń postanowienia umowy pod kątem ryzyk dla klienta. {m}"
    ],
    "chronologia-sprawy-v1": [
        "Ułóż chronologię zdarzeń w tej sprawie. {m}",
        "Przygotuj oś czasu sprawy z datami. {m}",
        "Uporządkuj zdarzenia według dat. {m}",
        "Zestaw kalendarium wydarzeń z dokumentów sprawy. {m}"
    ],
    "raport-klienta-v1": [
        "Przygotuj raport dla klienta o stanie sprawy. {m}",
        "Napisz klientowi zrozumiałe podsumowanie sprawy z ryzykami i następnymi krokami. {m}",
        "Przełóż analizę na prosty raport dla klienta. {m}",
        "Przygotuj informację dla klienta, co dalej w jego sprawie. {m}"
    ],
    "raport-sytuacyjny-v2": [
        "Przygotuj raport sytuacyjny sprawy. {m}",
        "Zrób syntezę sprawy: fakty, ryzyka, terminy, warianty. {m}",
        "Potrzebuję pełnego obrazu sytuacji w tej sprawie w jednym raporcie. {m}",
        "Zestaw w raporcie priorytety i warianty działania. {m}"
    ],
    "przewodnik-prawny-v2": [
        "Nie wiem, jaka to sprawa ani gdzie z nią iść, poprowadź mnie krok po kroku. {m}",
        "Pomóż ustalić, jaki to problem prawny i jakie dokumenty przygotować. {m}",
        "Od czego zacząć i do kogo się zwrócić? Potrzebuję planu działania. {m}",
        "Wskaż ścieżkę postępowania i potrzebne dokumenty. {m}"
    ]
};
/** The first sentence of a pack case: the matter, without its question. */
function matterOf(q) {
    const first = q.trim().split(/(?<=[.!?])\s+/u)[0]?.trim() ?? "";
    if (first.length < 30 || first.endsWith("?"))
        return null;
    return first;
}
export const FRAMINGS_PER_HAND_CASE = 2;
export const FRAMED_PACK_SHARE = 0.25;
export const COMPOSITIONS_PER_SKILL = 200;
/**
 * The extra cases: framings of the hand cases (two each) and of a quarter of the DR pack (ids
 * "drp-…" keep their prefix: the pack is not repeated in train), and compositions per skill.
 */
export function augmentRoutingCases(cases) {
    const out = [];
    const matters = [];
    for (const item of cases) {
        if (item.holdout)
            continue;
        const pack = item.id.startsWith("drp-");
        if (pack) {
            const matter = item.legal && item.dr && !item.skill ? matterOf(item.q) : null;
            if (matter)
                matters.push({ dr: item.dr, text: matter, id: item.id });
            if (unit(`${item.id}:share`) >= FRAMED_PACK_SHARE)
                continue;
            out.push({ ...item, id: `${item.id}~f1`, q: framed(item.q, `${item.id}:1`) });
            continue;
        }
        for (let n = 1; n <= FRAMINGS_PER_HAND_CASE; n += 1)
            out.push({ ...item, id: `${item.id}~f${n}`, q: framed(item.q, `${item.id}:${n}`) });
    }
    if (matters.length) {
        for (const [skill, requests] of Object.entries(SKILL_REQUESTS)) {
            for (let n = 0; n < COMPOSITIONS_PER_SKILL; n += 1) {
                const key = `skx:${skill}:${n}`;
                const matter = pick(matters, key);
                const request = pick(requests, `${key}:r`).replace("{m}", matter.text);
                out.push({
                    id: `skx-${skill}-${n}`,
                    q: unit(`${key}:d`) < 0.2 ? withoutDiacritics(request).toLowerCase() : request,
                    legal: true,
                    dr: matter.dr,
                    skill
                });
            }
        }
    }
    return out;
}
