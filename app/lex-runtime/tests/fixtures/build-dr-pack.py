"""Paczka kazusów DR (2026-12-11): 2 000 na moduł do nauki (16 x 2 000 = 32 000) i test 100 na moduł.

Kazus = otwarcie + stan faktyczny + kontekst + prośba. Prośba wyznacza skill wykonawczy (null,
analizator-przepisow-v2, orzeczenia-sadowe-v2; przewodnik-prawny-v2 tylko na wywolanie). Test jest rozłączny z nauką:
ostatnie 6 sytuacji modułu, osobne otwarcia, konteksty i ramy prośby.

python3 tests/fixtures/build-dr-pack.py
-> app/storage/routing-training-cases-dr.json (nauka), tests/fixtures/routing-dr-pack-test.json (test)
"""
import json
import os
import random
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(__file__))
from dr_situations import S  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
STORAGE = os.path.abspath(os.path.join(HERE, "../../../storage"))
PER_DR_TRAIN = 2000
PER_DR_TEST = 100
TEST_SITUATIONS = 6

OPEN_TR = ["", "", "", "Dzień dobry. ", "Mam pytanie. ", "Potrzebuję porady. ", "Witam, ", "Proszę o pomoc. ",
           "Sprawa wygląda tak: ", "Piszę w imieniu mamy. ", "Krótko opiszę sytuację. ", "Mam taki problem. ",
           "Hej, ", "Szanowni Państwo, ", "Pytam w imieniu klienta. "]
OPEN_TE = ["", "", "Cześć. ", "Zwracam się z prośbą. ", "Opiszę, o co chodzi. ", "Pytam dla brata. "]

CTX_TR = ["", "", "", "", "To się stało w zeszłym miesiącu.", "Sprawa ciągnie się od roku.", "Nie wiem, co robić.",
          "Mam wszystkie dokumenty.", "Zależy mi na czasie.", "Rozmowy nic nie dały.", "Dostałem już pismo w tej sprawie.",
          "Nie stać mnie na długi proces.", "Chcę to załatwić polubownie.", "Boję się konsekwencji.",
          "Sprawa dotyczy też mojej rodziny.", "Wcześniej nie miałem takiej sytuacji."]
CTX_TE = ["", "", "Wszystko zaczęło się kilka tygodni temu.", "Jestem w kropce.", "Mam pisma i notatki."]

# Prośby: (szablon, skill). {q} = pytanie sytuacji, {t} = temat w dopełniaczu.
ASK_TR = [
    ("{q}", None), ("{q}", None), ("{q}", None), ("{q} Proszę o krótką odpowiedź.", None),
    ("{q} Co mi przysługuje?", None), ("Jak wygląda kwestia {t}? {q}", None),
    ("Przeanalizuj przepisy dotyczące {t}.", "analizator-przepisow-v2"),
    ("Jakie przepisy regulują kwestię {t}?", "analizator-przepisow-v2"),
    ("{q} Wskaż przepisy dotyczące {t} i ich przesłanki.", "analizator-przepisow-v2"),
    ("Znajdź orzecznictwo w sprawie {t}.", "orzeczenia-sadowe-v2"),
    ("Wyszukaj wyroki dotyczące {t}.", "orzeczenia-sadowe-v2"),
    ("{q} Znajdź też orzeczenia sądów w sprawie {t}.", "orzeczenia-sadowe-v2"),
    # przewodnik-prawny-v2 tylko na wywolanie uzytkownika (2026-12-13): prosba "krok po kroku" bez skilla.
    ("{q} Co mogę zrobić krok po kroku?", None),
    ("Od czego mam zacząć i do kogo się zwrócić?", None),
]
ASK_TE = [
    ("{q}", None), ("{q}", None), ("{q} Odpowiedz w kilku zdaniach.", None),
    ("Omów przepisy w zakresie {t}.", "analizator-przepisow-v2"),
    ("Podaj orzecznictwo dotyczące {t}.", "orzeczenia-sadowe-v2"),
    ("{q} Powiedz mi krok po kroku, co mam teraz robić.", None),
]


def strip(text):
    return "".join(c for c in unicodedata.normalize("NFD", text.replace("ł", "l").replace("Ł", "L")) if not unicodedata.combining(c))


def compose(rng, situation, opens, ctxs, asks, variants):
    fact, question, topic = situation
    opening, ctx = rng.choice(opens), rng.choice(ctxs)
    template, skill = rng.choice(asks)
    fact_text = fact[0].lower() + fact[1:] if opening.endswith(", ") or opening.endswith(": ") else fact
    parts = [opening + fact_text, ctx, template.format(q=question, t=topic)]
    text = " ".join(part for part in parts if part).strip()
    variant = rng.choices(["pełny", "bez-ogonków", "małe-litery"], weights=variants)[0]
    if variant == "bez-ogonków":
        text = strip(text)
    elif variant == "małe-litery":
        text = text.lower()
    return text, skill, variant


def build():
    rng = random.Random(20261211)
    train, test = [], []
    for dr in sorted(S):
        situations = S[dr]
        assert len(situations) >= 40, dr
        learn, held = situations[:-TEST_SITUATIONS], situations[-TEST_SITUATIONS:]
        seen = set()
        n = 0
        while n < PER_DR_TRAIN:
            at = rng.randrange(len(learn))
            text, skill, variant = compose(rng, learn[at], OPEN_TR, CTX_TR, ASK_TR, [80, 12, 8])
            if text in seen:
                continue
            seen.add(text)
            n += 1
            train.append({"id": f"drp-{dr[3:]}-{n:04d}", "q": text, "legal": True, "dr": dr, "skill": skill, "situation": f"{dr}/{at + 1:02d}"})
        tested = set()
        while len(tested) < PER_DR_TEST:
            text, skill, variant = compose(rng, rng.choice(held), OPEN_TE, CTX_TE, ASK_TE, [80, 12, 8])
            if text in tested or text in seen:
                continue
            tested.add(text)
            test.append({"q": text, "kind": "dr-pack", "legal": True, "dr": dr, "skill": skill, "variant": variant})
    train_texts = {item["q"] for item in train}
    assert not any(item["q"] in train_texts for item in test)
    with open(os.path.join(STORAGE, "routing-training-cases-dr.json"), "w", encoding="utf-8") as out:
        json.dump({
            "schemaVersion": 1,
            "note": "Paczka DR (tests/fixtures/build-dr-pack.py): 2 000 kazusów na moduł DR-01..DR-16 do nauki; test rozłączny w tests/fixtures/routing-dr-pack-test.json.",
            "cases": train,
        }, out, ensure_ascii=False, separators=(",", ":"))
        out.write("\n")
    with open(os.path.join(HERE, "routing-dr-pack-test.json"), "w", encoding="utf-8") as out:
        json.dump(test, out, ensure_ascii=False, indent=0)
        out.write("\n")
    print(f"nauka {len(train)}, test {len(test)}")


if __name__ == "__main__":
    build()
