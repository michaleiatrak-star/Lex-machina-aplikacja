"""Polish person-name morphology for reversible pseudonymization.

Given one form of a person's name as it occurs in a document (any case), the
engine determines the canonical name (nominative), the person's gender and the
full singular paradigm (7 cases). Sources, in order of authority:

1. exceptions confirmed by the user (JSON file),
2. the SGJP dictionary through Morfeusz2,
3. deterministic rules for names SGJP does not know (foreign surnames),
4. otherwise the form is kept and marked for review - nothing is guessed.

Every generated form carries its source and a confidence so the review screens
can show what was dictionary-backed and what needs a human look.
"""

from __future__ import annotations

import json
import sys
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Embedded Python (the online installer, python._pth) does not put the script's folder on
# sys.path: the sibling modules were not found and the worker never started ("Morfeusz: błąd
# uruchomienia"). The folder goes first, as for a regular interpreter.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import foreign_surnames
import given_name_base
import surname_base

CASES = ("nom", "gen", "dat", "acc", "inst", "loc", "voc")
# Particles of foreign names, not inflected before the name's last word.
NAME_PARTICLES = {"al", "el", "ul", "bin", "ibn", "abu", "bint", "van", "von", "de", "da", "di", "du", "la", "le",
                  "del", "della", "der", "den", "ter", "ten", "dos", "das", "do", "mac", "mc", "o'"}
GENDERS = ("m1", "f")
LETTER = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿĄĆĘŁŃÓŚŹŻąćęłńóśźż]")
# Kept as written: academic titles, initials.
FROZEN = re.compile(r"^(?:[A-ZĄĆĘŁŃÓŚŹŻ]\.|dr|dr\.|hab\.|prof\.|mgr|inż\.|adw\.|r\.pr\.|ks\.|płk|gen\.|mec\.)$", re.I)
NAME_TYPES = {"imię": "given", "nazwisko": "surname"}
# The most frequent Polish given names (Cenzor measurement list, MIT): when
# SGJP offers a common and a rare reading (Jacek/Jack, Martyna/Martyn), the
# common one wins.
COMMON_GIVEN = set(["Adam", "Adrian", "Agata", "Agnieszka", "Aleksander", "Aleksandra", "Alicja", "Andrzej", "Aneta", "Anna", "Antoni", "Arkadiusz", "Artur", "Barbara", "Bartosz", "Bartłomiej", "Beata", "Bogdan", "Bogumiła", "Bożena", "Bronisław", "Błażej", "Cezary", "Cyprian", "Czesław", "Dagmara", "Damian", "Daniel", "Danuta", "Dariusz", "Dawid", "Dominik", "Dominika", "Dorota", "Edward", "Elżbieta", "Emilia", "Ewa", "Ewelina", "Filip", "Franciszek", "Gabriela", "Grażyna", "Grzegorz", "Halina", "Hanna", "Henryk", "Ignacy", "Irena", "Iwona", "Izabela", "Jacek", "Jadwiga", "Jakub", "Jan", "Janina", "Janusz", "Jarosław", "Jerzy", "Joanna", "Jolanta", "Julia", "Justyna", "Józef", "Kacper", "Kamil", "Kamila", "Karol", "Karolina", "Katarzyna", "Kazimierz", "Kinga", "Klaudia", "Konrad", "Krystyna", "Krzysztof", "Leszek", "Lidia", "Lucyna", "Maciej", "Maciej", "Magdalena", "Maja", "Malwina", "Marcin", "Marek", "Maria", "Mariola", "Mariusz", "Marta", "Martyna", "Marzena", "Mateusz", "Michał", "Mieczysław", "Mirosław", "Mirosława", "Monika", "Natalia", "Norbert", "Olga", "Oliwia", "Patryk", "Paulina", "Paweł", "Piotr", "Przemysław", "Rafał", "Renata", "Robert", "Roman", "Ryszard", "Sandra", "Sebastian", "Stanisław", "Stanisława", "Stefan", "Sylwia", "Szymon", "Sławomir", "Tadeusz", "Teresa", "Tomasz", "Urszula", "Wanda", "Weronika", "Wiesław", "Wiesława", "Wiktor", "Wiktoria", "Wioletta", "Witold", "Wojciech", "Władysław", "Włodzimierz", "Zbigniew", "Zdzisław", "Zofia", "Zuzanna", "Łukasz"])
# Frequent foreign women's names that do not end in -a (Sarah ends in -ah).
FOREIGN_FEMALE_GIVEN = {"ruth", "judith", "esther", "ingrid", "astrid", "karin", "margit", "sigrid", "gudrun",
                        "beatrix", "carmen", "mercedes", "dolores", "agnes", "doris", "iris", "alice", "grace",
                        "rose", "marie", "sophie", "julie", "claire", "nicole", "michelle", "isabelle", "chloe",
                        "zoe", "elif", "ayşe", "fatma", "mei", "yuki", "jennifer", "elizabeth", "catherine",
                        "kathleen", "megan", "emily", "ashley", "kimberly", "lily", "ellen", "helen", "carol"}
# Name particles are written as they are (Jerzy de Vries, Ludwig van Beethoven).
PARTICLES = {"de", "van", "von", "da", "di", "del", "della", "der", "den", "du", "la", "le", "ten", "ter", "bin", "ibn", "al", "el", "y", "zu"}


@dataclass
class Candidate:
    lemma_id: str
    lemma: str
    genders: set[str]
    cases: set[str]
    role: str | None
    penalty: float


@dataclass
class WordPlan:
    surface: str
    frozen: bool = False
    candidates: list[Candidate] = field(default_factory=list)


def _features(tag: str) -> list[set[str]]:
    return [set(part.split(".")) for part in tag.split(":")]


def _match_case(surface: str, value: str) -> str:
    if surface.isupper() and len(surface) > 1:
        return value.upper()
    if surface[:1].isupper():
        # "Podobalska", not SGJP's segmented lemma "podObalska"; a surface with
        # inner capitals (McDonald) keeps the dictionary's.
        rest = value[1:].lower() if surface[1:] == surface[1:].lower() else value[1:]
        return value[:1].upper() + rest
    return value


def _common_prefix(a: str, b: str) -> int:
    count = 0
    for x, y in zip(a.lower(), b.lower()):
        if x != y:
            break
        count += 1
    return count


class Exceptions:
    """User-confirmed paradigms: {"Müller": {"m1": {"gen": "Müllera", ...}}}."""

    def __init__(self, path: Path | None) -> None:
        self.entries: dict[str, dict[str, dict[str, str]]] = {}
        if path and path.is_file():
            self.entries = json.loads(path.read_text(encoding="utf-8"))

    def lookup(self, word: str) -> dict[str, dict[str, str]] | None:
        return self.entries.get(word) or self.entries.get(word.capitalize())

    def reverse(self, surface: str) -> list[tuple[str, str, str]]:
        found = []
        for base, by_gender in self.entries.items():
            for gender, forms in by_gender.items():
                for case, form in forms.items():
                    if form.lower() == surface.lower():
                        found.append((base, gender, case))
        return found


# --- rules for words SGJP does not know ---------------------------------

_LOC_PALATAL = [
    ("str", "strze"), ("st", "ście"), ("zd", "ździe"), ("sł", "śle"),
    ("r", "rze"), ("t", "cie"), ("d", "dzie"), ("n", "nie"), ("s", "sie"),
    ("z", "zie"), ("ł", "le"), ("m", "mie"), ("p", "pie"), ("b", "bie"),
    ("w", "wie"), ("f", "fie"),
]


def _rule_masculine(base: str) -> dict[str, str] | None:
    low = base.lower()
    if low.endswith(("ski", "cki", "dzki")):
        stem = base[:-1]
        return {"nom": base, "gen": stem + "iego", "dat": stem + "iemu", "acc": stem + "iego",
                "inst": stem + "im", "loc": stem + "im", "voc": base}
    if not re.search(r"[bcćdfghjklłmnprsśtwzźż]$", low):
        return None  # vowel-final foreign surnames: no safe rule
    ins = base + ("iem" if low.endswith(("k", "g")) else "em")
    if low.endswith(("k", "g", "ch", "c", "cz", "sz", "rz", "ż", "dż", "j", "l")):
        loc = base + "u"
    else:
        loc = None
        for ending, replacement in _LOC_PALATAL:
            if low.endswith(ending):
                loc = base[: len(base) - len(ending)] + replacement
                break
        if loc is None:
            loc = base + "u"
    return {"nom": base, "gen": base + "a", "dat": base + "owi", "acc": base + "a",
            "inst": ins, "loc": loc, "voc": loc}


_FEM_DAT = [("ka", "ce"), ("ga", "dze"), ("cha", "sze"), ("ra", "rze"), ("ta", "cie"),
            ("da", "dzie"), ("na", "nie"), ("sa", "sie"), ("za", "zie"), ("ła", "le"),
            ("ma", "mie"), ("pa", "pie"), ("ba", "bie"), ("wa", "wie"), ("fa", "fie")]


def _rule_feminine(base: str) -> dict[str, str] | None:
    low = base.lower()
    if low.endswith("a") and not low.endswith(("ska", "cka", "dzka")) and len(low) > 2:
        stem = base[:-1]
        soft = low.endswith(("ia", "ja", "la", "ca", "cza", "sza", "rza", "ża"))
        gen = stem + ("i" if low.endswith(("ka", "ga", "ia", "la", "ja")) else "y")
        if low.endswith(("ia",)):
            gen = stem + "i"
        dat = None
        if soft:
            dat = gen
        else:
            for ending, replacement in _FEM_DAT:
                if low.endswith(ending):
                    dat = base[: len(base) - len(ending)] + replacement
                    break
        if dat is None:
            return None
        return {"nom": base, "gen": gen, "dat": dat, "acc": stem + "ę",
                "inst": stem + "ą", "loc": dat, "voc": stem + "o"}
    if low.endswith(("ska", "cka", "dzka")):
        stem = base[:-1]
        return {"nom": base, "gen": stem + "iej", "dat": stem + "iej", "acc": base[:-1] + "ą",
                "inst": base[:-1] + "ą", "loc": stem + "iej", "voc": base}
    if re.search(r"[bcćdfghjklłmnprsśtwzźż]$", low):
        # Feminine consonant-final surnames do not inflect (Anna Nowak, Anna Smith).
        return {case: base for case in CASES}
    return None


def surname_rule(base: str, gender: str) -> tuple[dict[str, str], float] | None:
    """Paradigm of a surname SGJP does not know (foreign_surnames: the Polish
    norms by ending and spelling origin) and the confidence the norm deserves."""
    if gender == "m1":
        ruled = foreign_surnames.masculine(base)
    else:
        db = surname_base.default_base()
        ruled = foreign_surnames.feminine(base, lambda surname: db.count(surname, "m1"))
    return (ruled[0], ruled[1]) if ruled else None


ADJECTIVAL_SURNAME = re.compile(r"^(.{2,}(?:sk|ck|dzk))(i|iego|iemu|im|a|iej|ą)$", re.IGNORECASE)
ADJECTIVAL_ENDINGS = {
    "i": [("m1", ("nom", "voc"))],
    "iego": [("m1", ("gen", "acc"))],
    "iemu": [("m1", ("dat",))],
    "im": [("m1", ("inst", "loc"))],
    "a": [("f", ("nom", "voc"))],
    "iej": [("f", ("gen", "dat", "loc"))],
    "ą": [("f", ("acc", "inst"))],
}


UNKNOWN_SURNAME_ENDINGS = (
    ("a", ("",)), ("owi", ("",)), ("iem", ("",)), ("em", ("",)), ("u", ("",)),
    ("y", ("a",)), ("i", ("a",)), ("ę", ("a",)), ("ą", ("a",)),
    # A surname declined as an adjective ("Janem Testowym", "Janowi Testowemu", "Anny Testowej"): the nominative came
    # out "Jan Testowym", its genitive "Jana Testowyma" (live contract 2026-12-30).
    ("ym", ("y",)), ("emu", ("y",)), ("ego", ("y",)), ("ej", ("a",)),
)


class PersonMorphology:
    def __init__(self, exceptions_path: Path | None = None) -> None:
        import morfeusz2

        self.engine = morfeusz2.Morfeusz()
        self.exceptions = Exceptions(exceptions_path)

    # -- analysis ---------------------------------------------------------

    def _candidates(self, word: str) -> list[Candidate]:
        found: list[Candidate] = []
        for base, gender, case in self.exceptions.reverse(word):
            found.append(Candidate(f"exception:{base}", base, {gender}, {case}, None, -1.0))
        try:
            analyses = self.engine.analyse(word)
        except Exception:
            analyses = []
        for item in analyses:
            _orth, lemma_id, tag, name_types, _qualifiers = item[2]
            parts = _features(tag)
            if parts[0] != {"subst"} or len(parts) < 4:
                continue
            numbers, cases, genders = parts[1], parts[2], parts[3]
            if "sg" not in numbers:
                continue
            genders = genders & set(GENDERS)
            if not genders:
                continue
            lemma = lemma_id.split(":", 1)[0]
            roles = [NAME_TYPES[t] for t in name_types if t in NAME_TYPES]
            capitalized_lemma = lemma[:1].isupper()
            penalty = 0.0 if roles else (0.6 if capitalized_lemma else 2.0)
            if "given" in roles and lemma not in COMMON_GIVEN:
                penalty += 0.1
                # "Barbara" read as a case of the rare "Barbar": the common
                # name written exactly so is far more likely.
                if word in COMMON_GIVEN:
                    penalty += 0.3
            # A prefix glued to a known name ("preKrasny", "stuKalski", "podObalska")
            # is Morfeusz's segmentation, not a dictionary entry: a register
            # surname or another reading wins over it.
            if lemma[:1].islower() and any(ch.isupper() for ch in lemma[1:]):
                penalty += 0.5
            # SGJP pairs every surname with an indeclinable feminine lemma; an
            # inflected reading (Siuty -> Siuta) is preferred when one exists.
            if cases >= set(CASES):
                penalty += 0.15
            found.append(Candidate(lemma_id, lemma, genders, cases & set(CASES), roles[0] if roles else None, penalty))
        dictionary_surname = any(c.role == "surname" for c in found)
        # Surnames of the PESEL register SGJP does not know in this form
        # ("Klejny" is only a genitive there, "Tkachukiem" nothing at all).
        for gender in GENDERS:
            for nominative, cases, _persons in surname_base.nominatives(word, gender):
                if any(c.role == "surname" and gender in c.genders and c.lemma.lower() == nominative.lower()
                       for c in found):
                    continue
                rule = surname_rule(nominative, gender)
                if rule and len(set(rule[0].values())) == 1:
                    cases = set(CASES)
                elif rule:
                    # Only the cases whose form the rule really gives.
                    cases = {case for case in CASES if rule[0][case].lower() == word.lower()} or cases
                penalty = 0.25 if nominative.lower() == word.lower() else 0.35
                found.append(Candidate(f"pesel:{nominative}", _match_case(word, nominative), {gender},
                                       cases & set(CASES), "surname", penalty))
        # Given names of PESEL and of the other countries' lists SGJP does not know
        # ("Toomasa" is the genitive of Toomas, "Kai" of Kaja): borne by at least 20 persons
        # of that sex, in the cases their noun paradigm gives.
        if word[:1].isupper() and not any(c.role == "given" for c in found):
            for gender in GENDERS:
                for base in (given_name_base.default_base(), given_name_base.eu_base()):
                    for nominative, cases, _persons in surname_base.nominatives(word, gender, base):
                        men, women = given_name_base.exact_counts(nominative)
                        if (men if gender == "m1" else women) < 20 or any(
                            c.role == "given" and gender in c.genders and c.lemma.lower() == nominative.lower() for c in found
                        ):
                            continue
                        penalty = 0.25 if nominative.lower() == word.lower() else 0.3
                        found.append(Candidate(f"pesel:{nominative}", _match_case(word, nominative), {gender},
                                               cases & set(CASES), "given", penalty))
        # Adjectival surnames SGJP does not know (Dziewulinski, Kępińarska) are
        # fully regular: any case form gives the nominative and the gender.
        if not dictionary_surname:
            match = ADJECTIVAL_SURNAME.match(word)
            # The register's own nominative (Vyshnevskyi) beats a guessed one (Vyshnevski).
            registered = {g for c in found if c.lemma_id.startswith("pesel:") for g in c.genders}
            if match and match.group(1)[:1].isupper():
                stem, ending = match.group(1), match.group(2).lower()
                for gender, cases in ADJECTIVAL_ENDINGS.get(ending, []):
                    if gender in registered:
                        continue
                    base = stem + ("i" if gender == "m1" else "a")
                    found.append(Candidate(f"adjsurname:{base}", base, {gender}, set(cases), "surname", 0.3))
        # A surname neither SGJP nor PESEL has ("Brzęczyszczykiewicza"): the nominatives whose regular
        # paradigm gives this form, tried only when the given name rules the nominative out (the
        # penalty stays above that of an unknown word in the nominative, 1.5). "Grzegorza
        # Brzęczyszczykiewicza" gave the nominative "Grzegorz Brzęczyszczykiewicza" (2026-12-24).
        if not found and word[:1].isupper() and len(word) > 4 and not word.isupper():
            for gender in GENDERS:
                for ending, nominative_endings in UNKNOWN_SURNAME_ENDINGS:
                    if not word.endswith(ending):
                        continue
                    for nominative_ending in nominative_endings:
                        base = word[: len(word) - len(ending)] + nominative_ending
                        rule = surname_rule(base, gender)
                        cases = {case for case in CASES if case != "nom" and rule and rule[0][case] == word}
                        if cases and rule[0]["nom"] != word:
                            found.append(Candidate(f"rule:{base}", base, {gender}, cases, "surname", 1.6))
        return found

    def _plan(self, surface: str) -> list[WordPlan]:
        plans: list[WordPlan] = []
        for token in re.findall(r"\S+", surface):
            if FROZEN.match(token) or token in PARTICLES or not LETTER.search(token):
                plans.append(WordPlan(token, frozen=True))
                continue
            plans.append(WordPlan(token, candidates=self._candidates(token.strip(",;"))))
        return plans

    # -- plural surnames: families and shared surnames -------------------

    def _plural_surname(self, word: str) -> tuple[str, str, str, set[str], bool] | None:
        """(lemma_id, lemma, gender, cases, also_singular) of a surname read in the plural."""
        try:
            analyses = self.engine.analyse(word.strip(",;"))
        except Exception:
            return None
        plural = None
        singular = False
        for item in analyses:
            _orth, lemma_id, tag, name_types, _q = item[2]
            parts = _features(tag)
            if parts[0] != {"subst"} or len(parts) < 4 or "nazwisko" not in name_types:
                continue
            if "sg" in parts[1]:
                singular = True
            elif "pl" in parts[1] and plural is None:
                genders = parts[3] & {"m1", "f"}
                if genders:
                    gender = "m1" if "m1" in genders else "f"
                    plural = (lemma_id, lemma_id.split(":", 1)[0], gender, parts[2] & set(CASES))
        if plural is None:
            return None
        return (*plural, singular)

    def _plural_paradigm(self, lemma_id: str, gender: str) -> dict[str, str] | None:
        try:
            generated = self.engine.generate(lemma_id)
        except Exception:
            return None
        by_case: dict[str, list[str]] = {case: [] for case in CASES}
        for orth, _lemma, tag, *_rest in generated:
            parts = _features(tag)
            if parts[0] != {"subst"} or len(parts) < 4 or "pl" not in parts[1] or gender not in parts[3]:
                continue
            for case in parts[2] & set(CASES):
                by_case[case].append(orth)
        if not all(by_case[case] for case in CASES):
            return None
        return {case: by_case[case][0] for case in CASES}

    def _singular_surname(self, lemma_id: str, lemma: str, gender: str, case: str) -> str | None:
        """The singular form of a surname for one person of the family."""
        if gender == "m1":
            try:
                generated = self.engine.generate(lemma_id)
            except Exception:
                generated = []
            for orth, _lemma, tag, *_rest in generated:
                parts = _features(tag)
                if parts[0] == {"subst"} and len(parts) >= 4 and "sg" in parts[1] and "m1" in parts[3] and case in parts[2]:
                    return orth
            rule = _rule_masculine(lemma)
            return rule[case] if rule else None
        low = lemma.lower()
        base = lemma[:-1] + "a" if low.endswith(("ski", "cki", "dzki")) else lemma
        rule = _rule_feminine(base)
        return rule[case] if rule else None

    def _group(self, surface: str, plural: tuple[str, str, str, set[str], bool]) -> dict[str, Any] | None:
        lemma_id, _lemma, gender, _cases, _sg = plural
        paradigm = self._plural_paradigm(lemma_id, gender)
        if not paradigm:
            return None
        forms = {
            case: {"text": _match_case(surface, paradigm[case]), "source": "sgjp", "confidence": 1.0}
            for case in CASES
        }
        return {
            "surface": surface,
            "canonical": forms["nom"]["text"],
            "gender": gender,
            "genderAlternatives": [],
            "observedCase": "nom",
            "forms": forms,
            "status": "ok",
            "warnings": ["GROUP"],
            "number": "pl",
        }

    def analyze(self, surface: str, gender_hint: str | None = None, number_hint: str | None = None,
                country_hint: str | None = None) -> dict[str, Any]:
        """Canonical form, gender and paradigm for one person mention (or a family named together).
        `country_hint`: the person's country (person_country), whose name list tells the sex."""
        self._country = country_hint
        tokens = re.findall(r"\S+", surface)
        name_tokens = [t for t in tokens if not FROZEN.match(t) and t not in PARTICLES and LETTER.search(t)]
        if name_tokens and "-" not in name_tokens[-1]:
            plural = self._plural_surname(name_tokens[-1])
            if plural:
                lemma_id, lemma, _gender, cases, also_singular = plural
                if len(name_tokens) == 1 and number_hint == "sg":
                    # Set by the user: one person of the family ("Kowalscy" -> Kowalski / Kowalska).
                    person_gender = gender_hint or "m1"
                    single = self._singular_surname(lemma_id, lemma, person_gender, "nom")
                    if single:
                        return self._analyze_single(_match_case(name_tokens[-1], single), person_gender)
                elif len(name_tokens) == 1 and (not also_singular or number_hint == "pl"):
                    # "Kowalscy", "Nowakowie", "(państwo) Wiśniewscy": a family.
                    group = self._group(surface, plural)
                    if group:
                        return group
                elif len(name_tokens) > 1:
                    # "Marii Nowakom" in "Piotrowi i Marii Nowakom": one person
                    # of the family; the surname becomes her or his own. A
                    # surname that is also singular ("Kowalskim") is read so
                    # only when the ordinary reading fails.
                    ordinary = self._analyze_single(surface, gender_hint) if also_singular else None
                    if ordinary is not None and ordinary["status"] == "ok":
                        return ordinary
                    given = self._plan(name_tokens[0])[0].candidates
                    genders = {g for c in given if c.role == "given" for g in c.genders}
                    if genders:
                        person_gender = gender_hint or ("f" if genders == {"f"} else "m1")
                        given_cases = {c for cand in given if cand.role == "given" and person_gender in cand.genders for c in cand.cases}
                        case = next((c for c in CASES if c in cases and c in given_cases), None)
                        single = self._singular_surname(lemma_id, lemma, person_gender, case) if case else None
                        if single:
                            rebuilt = " ".join(tokens[:-1] + [_match_case(name_tokens[-1], single)])
                            result = self._analyze_single(rebuilt, person_gender)
                            if result["status"] != "needs_review" or ordinary is None:
                                result["surface"] = surface
                                result["warnings"] = [*result["warnings"], "SHARED_SURNAME"]
                                return result
                    if ordinary is not None:
                        return ordinary
            elif number_hint == "pl" and len(name_tokens) == 1 and gender_hint:
                # Set by the user (always with a gender): "Kowalski" -> the family
                # "Kowalscy" ("Kowalska" + f -> "Kowalskie"). From context alone
                # ("najemcy Kowalskiemu") a singular form stays one person.
                singular = self._singular_surname_lemma(name_tokens[-1], gender_hint)
                if singular:
                    group = self._group(surface, singular)
                    if group:
                        group["canonical"] = group["forms"]["nom"]["text"]
                        return group
        return self._analyze_single(surface, gender_hint)

    def _singular_surname_lemma(self, word: str, gender_hint: str | None) -> tuple[str, str, str, set[str], bool] | None:
        """A surname in the singular as the lemma of its family's plural."""
        want = "f" if gender_hint == "f" else "m1"
        if want == "f" and word.lower().endswith(("ski", "cki", "dzki")):
            # "Kowalski" + women: the feminine lemma "Kowalska", not the
            # indeclinable feminine reading SGJP gives every surname.
            return self._singular_surname_lemma(word[:-1] + "a", "f")
        try:
            analyses = self.engine.analyse(word.strip(",;"))
        except Exception:
            return None
        for item in analyses:
            _orth, lemma_id, tag, name_types, _q = item[2]
            parts = _features(tag)
            if parts[0] == {"subst"} and len(parts) >= 4 and "nazwisko" in name_types and want in parts[3]:
                if self._plural_paradigm(lemma_id, want):
                    return (lemma_id, lemma_id.split(":", 1)[0], want, set(CASES), True)
        return None

    def _analyze_single(self, surface: str, gender_hint: str | None = None, _mixed: bool = False) -> dict[str, Any]:
        words = []
        for token in re.findall(r"\S+", surface):
            # Hyphenated surnames inflect part by part (Kowalska-Nowak).
            words.append(token.split("-"))
        flat = [part for word in words for part in word]
        # "Kowalska-" or "--": an empty part stays as written.
        # Name particles stay as written: "Al-Rashida", not "Ala-Rashida"; "Van Thanha".
        plans = [
            WordPlan(part, frozen=True)
            if index < len(flat) - 1 and part.lower() in NAME_PARTICLES
            else (self._plan(part) or [WordPlan(part, frozen=True)])[0]
            for index, part in enumerate(flat)
        ]

        unfrozen = [plan for plan in plans if not plan.frozen]
        first_name = unfrozen[0] if len(unfrozen) > 1 else None
        country = getattr(self, "_country", None)

        def register_nominative(plan: WordPlan, gender: str) -> bool:
            if any(c.role == "given" and not c.lemma_id.startswith("pesel:") for c in plan.candidates):
                return False
            men, women = given_name_base.exact_counts(plan.surface)
            return (men if gender == "m1" else women) >= 20

        # The name list of the person's country, when it is all but unanimous, outweighs SGJP's
        # reading of the given name (Jean: a man's name in SGJP, a woman's in Ireland).
        decisive = None
        if country and first_name is not None:
            men, women = given_name_base.country_counts(first_name.surface, country)
            if men + women >= 50 and max(men, women) >= 0.95 * (men + women):
                decisive = "m1" if men > women else "f"

        def reading(gender: str, case: str) -> tuple[float, list[Candidate | None]]:
            score = 0.0
            chosen: list[Candidate | None] = []
            for plan in plans:
                if plan.frozen:
                    chosen.append(None)
                    continue
                matching = [c for c in plan.candidates if gender in c.genders and case in c.cases]
                if (case == "nom" and plan is first_name and register_nominative(plan, gender)
                        and not any(c.lemma == plan.surface for c in matching)):
                    # A first name a register has in this very form for this sex, read by SGJP or
                    # PESEL only as some other word ("Kelli": not a case of the surname "Kello").
                    chosen.append(None)
                    continue
                if matching:
                    pick = min(matching, key=lambda c: (c.penalty, c.role != "given"))
                    score += pick.penalty
                    chosen.append(pick)
                else:
                    # Unknown to SGJP: plausible only as an uninflected nominative.
                    score += 1.5 if case == "nom" else 4.0
                    chosen.append(None)
            # A multi-word person name normally contains a given name; a reading
            # made only of surnames ("Jan" as a feminine surname) is unlikely.
            name_words = [plan for plan in plans if not plan.frozen]
            if len(name_words) > 1 and not any(
                any(other.role == "given" and gender in other.genders and case in other.cases
                    for other in plan.candidates)
                for plan in plans if not plan.frozen
            ):
                score += 0.8
            # "Barbara Lech": the given name stands first. The other order ("Lech" the given name of a man
            # surnamed "Barbara") read equally well and gave "Barbarę Lecha" (lease of 2026-12-27).
            # A man's name first ("Lech Barbara") stays open to a woman listed surname first.
            if first_name is not None:
                sexes = {g for c in first_name.candidates if c.role == "given" and c.lemma == first_name.surface
                         and "nom" in c.cases for g in c.genders}
                if case == "nom" and sexes and gender not in sexes:
                    score += 0.3 if sexes == {"f"} else 0.2
            # A first name unknown to SGJP (Hans, Emma): -a suggests a woman.
            # (A register surname reading, "Sarah" in PESEL, does not make it known.)
            if name_words and not [c for c in name_words[0].candidates if not c.lemma_id.startswith("pesel:")]:
                first = name_words[0].surface.lower()
                # The register of the person's country, PESEL or another country's list says
                # which sex bears the name (Nikita, Luca: men; Andrea in Spain: a woman).
                men, women = given_name_base.sex_counts(name_words[0].surface, getattr(self, "_country", None))
                if men or women:
                    looks_female = women > men
                else:
                    looks_female = first.endswith(("a", "ah")) or first in FOREIGN_FEMALE_GIVEN
                if (gender == "f") != looks_female:
                    score += 0.3
            if decisive and gender != decisive:
                score += 2.0
            # Nominative is the most frequent reading of an ambiguous mention.
            # A vocative is next to never the mention in a legal text: "Nino" is a name of its own
            # (Georgian), not the vocative of Nina.
            score += 0.0 if case == "nom" else (2.0 if case == "voc" else 0.05)
            return score, chosen

        best: tuple[float, str, str, list[Candidate | None]] | None = None
        for gender in GENDERS:
            if gender_hint and gender != gender_hint:
                continue
            for case in CASES:
                score, chosen = reading(gender, case)
                if best is None or score < best[0]:
                    best = (score, gender, case, chosen)
        assert best is not None
        score, gender, observed_case, chosen = best

        # Gender is ambiguous when the other gender reads equally well ("Nowak").
        alternatives = []
        if not gender_hint:
            for other in GENDERS:
                # Small preferences (common name, inflected surname) choose a
                # default, but a near-equal reading of the other gender is flagged.
                if other != gender and any(
                    reading(other, case)[0] - score < 0.25 for case in CASES
                ):
                    alternatives.append(other)

        forms: dict[str, dict[str, Any]] = {case: {"parts": []} for case in CASES}
        warnings: list[str] = []
        index = 0
        rendered: dict[str, list[str]] = {case: [] for case in CASES}
        confidence: dict[str, float] = {case: 1.0 for case in CASES}
        sources: dict[str, set[str]] = {case: set() for case in CASES}
        for word in words:
            pieces: dict[str, list[str]] = {case: [] for case in CASES}
            for part in word:
                plan = plans[index]
                candidate = chosen[index]
                index += 1
                paradigm, source, conf = self._paradigm(plan, candidate, gender, observed_case)
                # Single forms the user corrected win over the computed ones.
                corrected = {} if plan.frozen else self._corrected_forms(plan, candidate, gender)
                if source == "unresolved" and len(corrected) < len(CASES):
                    warnings.append(f"NO_PARADIGM:{plan.surface}")
                for case in CASES:
                    if case in corrected:
                        pieces[case].append(_match_case(plan.surface, corrected[case]))
                        sources[case].add("exception")
                        continue
                    pieces[case].append(_match_case(plan.surface, paradigm[case]) if not plan.frozen else plan.surface)
                    confidence[case] = min(confidence[case], conf if case != observed_case else 1.0)
                    sources[case].add(source)
            for case in CASES:
                rendered[case].append("-".join(pieces[case]))

        paradigm_out = {
            case: {
                "text": " ".join(rendered[case]),
                "source": "+".join(sorted(sources[case])) or "frozen",
                "confidence": round(confidence[case], 2),
            }
            for case in CASES
        }
        status = "ok"
        if alternatives:
            status = "gender_ambiguous"
        name_words = [plan for plan in plans if not plan.frozen]
        if not gender_hint and name_words and not any(
            c.role == "given" for plan in name_words for c in plan.candidates
        ) and len(name_words) > 1:
            # Gender came from a heuristic only (unknown first name).
            warnings.append("GENDER_HEURISTIC")
            status = "needs_review"
        # No word read as a given name although one could be ("Annie Kowalskim"
        # read as the register surnames Ann + Kowalski): not trusted.
        if (
            len(name_words) > 1
            and not any(c is not None and c.role == "given" for c in chosen)
            and any(
                c is not None and c.lemma_id.startswith("pesel:") and any(o.role == "given" for o in plan.candidates)
                for plan, c in zip(plans, chosen)
            )
        ):
            warnings.append("GIVEN_NAME_READ_AS_SURNAME")
        # "Michałem Wiatrak": the given name has a reading only in another case than the surname's
        # nominative, so the best reading left it as an unknown word (no warning, the nominative
        # "Michałem"; live run 2026-12-17: "Powód: Michałem Wiatrak").
        given_unread = (
            first_name is not None
            and chosen[plans.index(first_name)] is None
            and any(c.role == "given" and gender in c.genders and not c.lemma_id.startswith("pesel:") for c in first_name.candidates)
        )
        if ("GIVEN_NAME_READ_AS_SURNAME" in warnings or given_unread) and first_name is not None and not _mixed:
            # "Michała Wiatrak" (a pleading's own form): the given name inflected, the surname left
            # as written. Read as the given name's nominative with the rest unchanged, when that
            # reading is a given name of this gender and needs no warning (test CLI 2026-12-16).
            given = sorted(
                (c for c in first_name.candidates
                 if c.role == "given" and gender in c.genders and not c.lemma_id.startswith("pesel:")
                 and c.lemma.lower() != first_name.surface.lower()),
                key=lambda c: c.penalty,
            )
            rest_nominative = all(
                all(c.lemma_id.startswith("rule:") for c in plan.candidates) or any(
                    gender in c.genders and "nom" in c.cases and not c.lemma_id.startswith("pesel:") for c in plan.candidates
                )
                for plan in unfrozen[1:]
            )
            if given and rest_nominative:
                rebuilt = surface.replace(first_name.surface, _match_case(first_name.surface, given[0].lemma), 1)
                again = self._analyze_single(rebuilt, gender, _mixed=True)
                if again["gender"] == gender and again["status"] == "ok":
                    again["surface"] = surface
                    again["warnings"] = [*again["warnings"], "GIVEN_NAME_INFLECTED_SURNAME_NOT"]
                    return again
        if any(w.startswith("NO_PARADIGM") for w in warnings) or min(confidence.values()) < 0.6 or "GIVEN_NAME_READ_AS_SURNAME" in warnings:
            status = "needs_review"
        return {
            "surface": surface,
            "canonical": paradigm_out["nom"]["text"],
            "gender": gender,
            "genderAlternatives": alternatives,
            "observedCase": observed_case,
            "forms": paradigm_out,
            "status": status,
            "warnings": warnings,
        }

    def _corrected_forms(self, plan: WordPlan, candidate: Candidate | None, gender: str) -> dict[str, str]:
        word = plan.surface.strip(",;")
        base = candidate.lemma if candidate and candidate.lemma_id.startswith("exception:") else word
        entry = self.exceptions.lookup(base)
        if not entry or gender not in entry:
            return {}
        return {case: form for case, form in entry[gender].items() if case in CASES}

    def _paradigm(self, plan: WordPlan, candidate: Candidate | None, gender: str, observed_case: str) -> tuple[dict[str, str], str, float]:
        if plan.frozen:
            return {case: plan.surface for case in CASES}, "frozen", 1.0
        word = plan.surface.strip(",;")
        complete = self._corrected_forms(plan, candidate, gender)
        if len(complete) == len(CASES):
            return complete, "exception", 1.0
        if candidate and candidate.lemma_id.startswith("pesel:"):
            rule = surname_rule(candidate.lemma, gender)
            if rule:
                return {case: _match_case(plan.surface, form) for case, form in rule[0].items()}, "rule", rule[1]
            return {case: candidate.lemma for case in CASES}, "unresolved", 0.3
        if candidate and candidate.lemma_id.startswith("rule:"):
            ruled = surname_rule(candidate.lemma, gender)
            if ruled:
                # As for the nominative of an unknown surname: the ending alone, less certain.
                return ruled[0], "rule", min(ruled[1], 0.75)
        if candidate and candidate.lemma_id.startswith("adjsurname:"):
            rule = _rule_masculine(candidate.lemma) if gender == "m1" else _rule_feminine(candidate.lemma)
            if rule:
                return {case: _match_case(plan.surface, form) for case, form in rule.items()}, "rule", 0.9
        if candidate:
            try:
                generated = self.engine.generate(candidate.lemma_id)
            except Exception:
                generated = []
            by_case: dict[str, list[str]] = {case: [] for case in CASES}
            for orth, _lemma, tag, *_rest in generated:
                parts = _features(tag)
                if parts[0] != {"subst"} or len(parts) < 4 or "sg" not in parts[1] or gender not in parts[3]:
                    continue
                for case in parts[2] & set(CASES):
                    by_case[case].append(orth)
            if all(by_case[case] for case in CASES):
                # An inflected variant beside an uninflected one (Caruso: Carusa
                # and Caruso): one paradigm, the inflected one, not a mix.
                nominative_forms = set(by_case["nom"])
                for case in CASES:
                    inflected = [form for form in by_case[case] if form not in nominative_forms]
                    if case != "nom" and inflected and any(
                        form not in nominative_forms for other in CASES if other != "nom" for form in by_case[other]
                    ):
                        by_case[case] = inflected if len(inflected) < len(by_case[case]) else by_case[case]
                # Variant forms (Stępnia/Stępienia): follow the stem seen in the document.
                paradigm = {
                    case: max(by_case[case], key=lambda form: (_common_prefix(form, word), -by_case[case].index(form)))
                    for case in CASES
                }
                return paradigm, "sgjp", 1.0
        base = word if observed_case == "nom" else None
        if base is not None:
            ruled = surname_rule(base, gender)
            if ruled:
                rule, conf = ruled
                # Not in PESEL either: the ending alone, less certain.
                return rule, "rule", min(conf, 0.75) if len(set(rule.values())) > 1 else conf
        return {case: word for case in CASES}, "unresolved", 0.3



# --- firms ------------------------------------------------------------------

def _firm_noun(engine: Any, word: str) -> dict[str, dict[tuple[str, str], set[str]]]:
    """Common-noun readings of a word of a firm's name: lemma id -> (number, gender) -> cases."""
    readings: dict[str, dict[tuple[str, str], set[str]]] = {}
    for _start, _end, (_orth, lemma_id, tag, *_rest) in engine.analyse(word):
        parts = _features(tag)
        # "Sowa" is also the surname; the common noun is written in small letters in SGJP.
        if parts[0] not in ({"subst"}, {"ger"}) or len(parts) < 4 or lemma_id[:1].isupper():
            continue
        for number in parts[1]:
            for gender in parts[3]:
                readings.setdefault(lemma_id, {}).setdefault((number, gender), set()).update(parts[2] & set(CASES))
    return readings


def _firm_adjective(engine: Any, word: str) -> dict[str, set[tuple[str, str, str]]]:
    readings: dict[str, set[tuple[str, str, str]]] = {}
    for _start, _end, (_orth, lemma_id, tag, *_rest) in engine.analyse(word):
        parts = _features(tag)
        if parts[0] not in ({"adj"}, {"ppas"}, {"pact"}) or len(parts) < 4:
            continue
        for number in parts[1]:
            for case in parts[2] & set(CASES):
                for gender in parts[3]:
                    readings.setdefault(lemma_id, set()).add((number, case, gender))
    return readings


def _firm_word_forms(engine: Any, lemma_id: str, word: str, number: str, gender: str, adjective: bool) -> dict[str, str] | None:
    """The seven cases of one word of a firm's name, written as in the text (capitals)."""
    analysed = {tag.split(":")[0] for _s, _e, (_o, lemma, tag, *_r) in engine.analyse(word) if lemma == lemma_id}
    forms: dict[str, str] = {}
    for orth, _lemma, tag, *_rest in engine.generate(lemma_id):
        parts = _features(tag)
        if len(parts) < 4 or number not in parts[1] or gender not in parts[3] or not (parts[0] & analysed):
            continue
        if adjective and len(parts) > 4 and "pos" not in parts[4] and "aff" not in parts[4]:
            continue
        for case in parts[2] & set(CASES):
            forms.setdefault(case, _match_case(word, orth))
    if "nom" not in forms:
        return None
    forms.setdefault("voc", forms["nom"])
    return forms if all(case in forms for case in CASES) else None


def analyze_firm(engine: Any, surface: str) -> dict[str, Any] | None:
    """Nominative and case forms of a firm's name: "Stolarnię Jarzębina" -> "Stolarnia Jarzębina".

    The noun that opens the name and the adjectives agreeing with it are declined; the firm's own
    name after them is not. None: nothing to decline, the name stays as written."""
    words = surface.split()
    if len(words) < 2:
        return None
    options = []
    # The noun is the first word, or follows adjectives that agree with it ("Zielony Las").
    for head, word in enumerate(words[:4]):
        if not word[:1].isupper():
            break
        for lemma_id, groups in _firm_noun(engine, word).items():
            for (number, gender), cases in groups.items():
                for case in cases:
                    agrees = [any((number, case, gender) in r for r in _firm_adjective(engine, other).values()) for other in words]
                    if not all(agrees[:head]):
                        continue
                    end = head + 1
                    while end < len(words) and agrees[end]:
                        end += 1
                    # More agreeing words first; then the nominative as written, then the singular.
                    options.append((-end, case != "nom", number != "sg", CASES.index(case), head, lemma_id, number, gender, case, list(range(end))))
        if not _firm_adjective(engine, word):
            break
    for *_rank, head, lemma_id, number, gender, case, agreeing in sorted(options):
        plan: dict[int, dict[str, str]] = {}
        for index in agreeing:
            if index == head:
                forms = _firm_word_forms(engine, lemma_id, words[index], number, gender, False)
            else:
                adjective = next(l for l, r in _firm_adjective(engine, words[index]).items() if (number, case, gender) in r)
                forms = _firm_word_forms(engine, adjective, words[index], number, gender, True)
            if not forms:
                break
            plan[index] = forms
        if len(plan) != len(agreeing):
            continue
        name = {c: " ".join(plan[i][c] if i in plan else word for i, word in enumerate(words)) for c in CASES}
        return {
            "surface": surface,
            "canonical": name["nom"],
            "gender": "n",
            "genderAlternatives": [],
            "observedCase": case,
            "forms": {c: {"text": name[c], "source": "sgjp", "confidence": 1.0} for c in CASES},
            "status": "ok",
            "warnings": ["ORGANIZATION"],
        }
    return None


# --- addresses: polish_address_morphology.AddressMorphology -----------------


def known_word(word: str, engine: "PersonMorphology", address_engine) -> bool:
    readings = [interp for interp in engine.engine.analyse(word) if interp[2][2] != "ign"]
    if not word[:1].isupper():
        # A lowercase word is known only as a common word: Morfeusz also reads "zych"
        # as the surname Zych and "mand" as the name Manda, which made OCR glue look like words.
        return any(not interp[2][1][:1].isupper() for interp in readings)
    if readings:
        return True
    import address_base
    import given_name_base

    name = word.capitalize() if word.isupper() else word
    if max(given_name_base.counts(name)) >= 2:
        return True
    if any(surname_base.nominatives(name, gender) for gender in ("m1", "f")):
        return True
    base = address_base.default_base()
    if base.available and (base.street(name) or address_engine.locality_readings(name)):
        return True
    return False


def main() -> None:
    import argparse
    import os

    parser = argparse.ArgumentParser()
    parser.add_argument("--input")
    parser.add_argument("--output")
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    if not args.serve and (not args.input or not args.output):
        parser.error("--input and --output are required without --serve")
    exceptions_raw = os.environ.get("LEX_NAME_EXCEPTIONS", "").strip()
    engine = PersonMorphology(Path(exceptions_raw) if exceptions_raw else None)
    from polish_address_morphology import AddressMorphology

    address_engine = AddressMorphology(engine.engine)
    if args.serve:
        serve(engine, address_engine)
        return
    requests = json.loads(Path(args.input).read_text(encoding="utf-8"))
    Path(args.output).write_text(
        json.dumps(answer(requests, engine, address_engine), ensure_ascii=False),
        encoding="utf-8",
    )


def answer(requests: dict, engine: "PersonMorphology", address_engine) -> dict:
    from person_country import person_country

    results = [
        engine.analyze(item["surface"], item.get("genderHint"), item.get("numberHint"),
                       person_country(item.get("contextHint"), engine.engine))
        for item in requests.get("persons", [])
    ]
    surfaces = tuple(item["surface"] for item in requests.get("addresses", []))
    addresses = [address_engine.analyze(surface, surfaces) for surface in surfaces]
    # OCR correction: is the word a form known to SGJP or, for a capitalized word, a given
    # name or surname of the PESEL register or a TERYT locality or street, in any case form?
    known = [known_word(word, engine, address_engine) for word in requests.get("words", [])]
    firms = [analyze_firm(engine.engine, item["surface"]) for item in requests.get("firms", [])]
    return {"persons": results, "addresses": addresses, "known": known, "firms": firms}


def serve(engine: "PersonMorphology", address_engine) -> None:
    # One JSON request per stdin line ({"id", "text": <request JSON>}), one answer per stdout
    # line: Morfeusz, SGJP and the name bases are loaded once for all pages and files.
    answer({"persons": [{"surface": "Jana Kowalskiego"}], "addresses": [{"surface": "ul. Długiej 5"}]}, engine, address_engine)
    sys.stdout.write(json.dumps({"ready": True}) + "\n")
    sys.stdout.flush()
    for line in sys.stdin:
        if not line.strip():
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get("id")
            reply = {"id": request_id, "spans": answer(json.loads(request["text"]), engine, address_engine)}
        except Exception as error:  # the worker survives one bad request
            reply = {"id": request_id, "error": str(error)[:500]}
        sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
