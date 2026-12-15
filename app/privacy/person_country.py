"""The country a person comes from or lives in, read from the words next to the name.

"obywatel Francji", "obywatelstwa irlandzkiego", "pochodząca z Hiszpanii", "zamieszkały
w Kigali": the country chooses that country's name list for the sex of a given name
(Andrea: a man in Italy, a woman in Spain). Places outside Poland come from
localities_eu.tsv (GeoNames, build_eu_name_base.py).
"""

from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

# Lemma of the country (Morfeusz) or of its adjective -> ISO code.
COUNTRIES = {
    "austria": "AT", "austriacki": "AT", "belgia": "BE", "belgijski": "BE", "bułgaria": "BG", "bułgarski": "BG",
    "chorwacja": "HR", "chorwacki": "HR", "cypr": "CY", "cypryjski": "CY", "czechy": "CZ", "czeski": "CZ",
    "dania": "DK", "duński": "DK", "estonia": "EE", "estoński": "EE", "finlandia": "FI", "fiński": "FI",
    "francja": "FR", "francuski": "FR", "niemcy": "DE", "niemiecki": "DE", "grecja": "GR", "grecki": "GR",
    "węgry": "HU", "węgierski": "HU", "irlandia": "IE", "irlandzki": "IE", "włochy": "IT", "włoski": "IT",
    "łotwa": "LV", "łotewski": "LV", "litwa": "LT", "litewski": "LT", "luksemburg": "LU", "luksemburski": "LU",
    "malta": "MT", "maltański": "MT", "holandia": "NL", "niderlandy": "NL", "holenderski": "NL", "niderlandzki": "NL",
    "portugalia": "PT", "portugalski": "PT", "rumunia": "RO", "rumuński": "RO", "słowacja": "SK", "słowacki": "SK",
    "słowenia": "SI", "słoweński": "SI", "hiszpania": "ES", "hiszpański": "ES", "szwecja": "SE", "szwedzki": "SE",
    "polska": "PL", "polski": "PL", "rwanda": "RW", "rwandyjski": "RW",
}
CUE = re.compile(
    r"\b(?:obywatel\w*|narodowości|pochodz\w*|zamieszka\w*|zameldowan\w*|mieszka\w*|urodzon\w*|ur\.|zam\.|"
    r"przyby\w*|wyjecha\w*|z\s+kraju|cudzoziem\w*)",
    re.IGNORECASE,
)
WORD = re.compile(r"[^\W\d_]+", re.UNICODE)


@lru_cache(maxsize=1)
def _places() -> dict[str, str]:
    """Polish or local name of a place outside Poland -> the country of its largest bearer."""
    path = Path(__file__).with_name("localities_eu.tsv")
    best: dict[str, tuple[int, str]] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            name, country, population = line.split("\t")
            people = int(population or 0)
            if people >= best.get(name, (-1, ""))[0]:
                best[name] = (people, country)
    return {name: country for name, (_people, country) in best.items()}


def _lemmas(engine, word: str) -> set[str]:
    found = {word.lower()}
    try:
        for item in engine.analyse(word):
            found.add(item[2][1].split(":", 1)[0].lower())
    except Exception:  # noqa: BLE001
        pass
    return found


def person_country(context: str | None, engine) -> str | None:
    """ISO code of the country named after a residence or origin cue in `context`, or None."""
    if not context:
        return None
    places = _places()
    for cue in CUE.finditer(context):
        tail = context[cue.end(): cue.end() + 60]
        words = WORD.findall(tail)[:5]
        for index, word in enumerate(words):
            for lemma in _lemmas(engine, word):
                if lemma in COUNTRIES:
                    return COUNTRIES[lemma]
            # A place: one or two capitalized words ("Kigali", "Nowym Jorku").
            if word[:1].isupper():
                for size in (2, 1):
                    phrase = words[index: index + size]
                    if len(phrase) < size or not all(w[:1].isupper() for w in phrase):
                        continue
                    for lemma in _phrase_lemmas(engine, phrase):
                        if lemma in places:
                            return places[lemma]
    return None


def _phrase_lemmas(engine, words: list[str]) -> set[str]:
    if len(words) == 1:
        return _lemmas(engine, words[0])
    first, second = _lemmas(engine, words[0]), _lemmas(engine, words[1])
    return {f"{a} {b}" for a in first for b in second}
