"""Given names of the PESEL register (given_names_pesel.tsv, build_given_name_base.py).

SGJP knows about a tenth of the first names in PESEL (4 298 of 44 675 men's,
2 089 of 26 811 women's): not Oleksandr, Tetiana, Juneyoung. The register says
whether a word is a given name and for which sex; the file has the format of
surnames_pesel.tsv and is searched the same way.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import surname_base

DEFAULT_PATH = Path(__file__).with_name("given_names_pesel.tsv")
# Official name lists of other countries (build_eu_name_base.py, eu_name_sources.json):
# all of them summed, and by country under the key "name:cc".
EU_PATH = Path(__file__).with_name("given_names_eu.tsv")
BY_COUNTRY_PATH = Path(__file__).with_name("given_names_eu_by_country.tsv")


@lru_cache(maxsize=1)
def default_base() -> surname_base.SurnameBase:
    return surname_base.SurnameBase(DEFAULT_PATH, env="LEX_GIVEN_NAME_BASE")


@lru_cache(maxsize=1)
def eu_base() -> surname_base.SurnameBase:
    return surname_base.SurnameBase(EU_PATH, env="LEX_GIVEN_NAME_BASE_EU")


@lru_cache(maxsize=1)
def country_base() -> surname_base.SurnameBase:
    return surname_base.SurnameBase(BY_COUNTRY_PATH, env="LEX_GIVEN_NAME_BASE_COUNTRY")


def _nominative_counts(word: str, base: surname_base.SurnameBase) -> tuple[int, int]:
    if not base.available or not word[:1].isalpha():
        return 0, 0
    men = max((n for _, _, n in surname_base.nominatives(word, "m1", base)), default=0)
    women = max((n for _, _, n in surname_base.nominatives(word, "f", base)), default=0)
    return men, women


@lru_cache(maxsize=65536)
def eu_counts(word: str) -> tuple[int, int]:
    """(men, women) in the name lists of other countries, case forms included ("Kajy" -> Kaja)."""
    return _nominative_counts(word, eu_base())


@lru_cache(maxsize=65536)
def exact_counts(word: str) -> tuple[int, int]:
    """(men, women) of exactly this form in PESEL and the other countries' lists together."""
    key = word.capitalize() if word.isupper() else word
    pesel = (default_base().counts(key) if default_base().available else None) or (0, 0)
    eu = (eu_base().counts(key) if eu_base().available else None) or (0, 0)
    return pesel[0] + eu[0], pesel[1] + eu[1]


@lru_cache(maxsize=65536)
def country_counts(word: str, country: str) -> tuple[int, int]:
    """(men, women) bearing the given name (or the nominative it is a case form of) in that country's list."""
    base = country_base()
    if not base.available or not word[:1].isalpha():
        return 0, 0
    candidates = [word] + [n for gender in ("m1", "f") for n, _, _ in surname_base.nominatives(word, gender, eu_base())]
    for nominative in candidates:
        found = base.counts(f"{nominative}:{country.lower()}")
        if found:
            return found
    return 0, 0


@lru_cache(maxsize=65536)
def sex_counts(word: str, country: str | None = None) -> tuple[int, int]:
    """(men, women) bearing a given name, for telling its sex: the country the person
    comes from or lives in first (Andrea: a man in Italy, a woman in Spain; Jean: a man
    in France, a woman in Ireland), then PESEL, then the other countries' lists."""
    if country:
        found = country_counts(word, country)
        if sum(found) >= 5:
            return found
    found = counts(word)
    if max(found) >= 2:
        return found
    return eu_counts(word)


@lru_cache(maxsize=65536)
def counts(word: str) -> tuple[int, int]:
    """(men, women) bearing `word` or the nominative it is a case form of
    ("Oleksandrowi" -> Oleksandr, "Tetiany" -> Tetiana); (0, 0) when unknown."""
    return _nominative_counts(word, default_base())


def is_given_name(word: str) -> bool:
    """A PESEL given name borne more often as a given name than as a surname; else a
    given name of the other countries' lists borne by at least 20 persons there and
    more often than as a surname there."""
    men, women = counts(word)
    given = max(men, women)
    if given >= 2:
        surname = max(surname_base.default_base().counts(word) or (0, 0))
        return given >= surname
    eu = max(eu_counts(word))
    if eu < 20 or max(surname_base.default_base().counts(word) or (0, 0)) > eu:
        return False
    return eu >= max(surname_base.eu_base().counts(word) or (0, 0))
