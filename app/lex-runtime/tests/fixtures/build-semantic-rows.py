"""Rows of the routing-by-meaning index (build-semantic-routing.ts) -> storage/routing-semantic-rows.json.

The hand-labelled cases (routing-training-cases.json, not holdout), the first 36 situations of each DR
module ("fact question"; the last 6 are the pack's test) and their paraphrases
(routing-situation-paraphrases.json). Measured 2026-12-13 against the hand cases plus half of the DR
pack: the same or better on every set at a fifth of the rows.

2026-12-15: legal-language situations (dr-situations-legal.txt, "dr | fact | question | topic"); each
third is the test (routing-legal-test.json). Putting the other two thirds in the index was measured in the
full router on the paraphrases p1/p2 and the legal test (657 questions): 544 right without them, 548 with
one variant each, 541 with three, 546-547 with their votes weighed 0.3-0.5; p1 fell 84% -> 80-83%.
Within noise, so LEGAL_VARIANTS = 0: the index keeps its rows.

python3 tests/fixtures/build-semantic-rows.py
npx tsx tests/fixtures/embed-routing-fixture.ts tests/fixtures/routing-legal-test.json
"""
import importlib.util
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from dr_situations import S  # noqa: E402

STORAGE = os.path.join(HERE, "..", "..", "..", "storage")
TRAIN_SITUATIONS = 36
LEGAL_VARIANTS = 0


def legal_split():
    """(train, test) lists of (dr, (fact, question, topic), id) from dr-situations-legal.txt."""
    train, test, count = [], [], {}
    for line in open(os.path.join(HERE, "dr-situations-legal.txt"), encoding="utf-8"):
        if not line.strip():
            continue
        dr, fact, question, topic = [part.strip() for part in line.split("|")]
        i = count.get(dr, 0)
        count[dr] = i + 1
        (test if i % 3 == 2 else train).append((dr, (fact, question, topic), f"{dr}/n{i:03d}"))
    return train, test


def pack_module():
    spec = importlib.util.spec_from_file_location("build_dr_pack", os.path.join(HERE, "build-dr-pack.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

hand = json.load(open(os.path.join(STORAGE, "routing-training-cases.json"), encoding="utf-8"))["cases"]
paraphrases = json.load(open(os.path.join(HERE, "routing-situation-paraphrases.json"), encoding="utf-8"))["cases"]
rows, seen = [], set()


def add(q, dr):
    q = q.strip()
    if q and q not in seen:
        seen.add(q)
        rows.append({"q": q, "dr": dr})


for case in hand:
    if case["legal"] and isinstance(case["dr"], str) and not case.get("holdout"):
        add(case["q"], case["dr"])
for dr in S:
    for fact, question, _ in S[dr][:TRAIN_SITUATIONS]:
        add(f"{fact} {question}", dr)
for case in paraphrases:
    assert int(case["situation"].split("/")[1]) <= TRAIN_SITUATIONS, case["id"]
    add(case["q"], case["dr"])
pack = pack_module()
rng = random.Random(20261215)
for dr, situation, _ in (legal_split()[0] if LEGAL_VARIANTS else []):
    made = set()
    for _ in range(40):
        if len(made) >= LEGAL_VARIANTS:
            break
        text = pack.compose(rng, situation, pack.OPEN_TR, pack.CTX_TR, pack.ASK_TR, [80, 12, 8])[0]
        if text not in made:
            made.add(text)
            add(text, dr)
with open(os.path.join(STORAGE, "routing-semantic-rows.json"), "w", encoding="utf-8") as out:
    json.dump({"rows": rows}, out, ensure_ascii=False, indent=0)
# The test third: one variant per situation with the pack's test frames; vectors by embed-routing-fixture.ts.
test_rng = random.Random(20261216)
legal_test = [{"q": pack.compose(test_rng, situation, pack.OPEN_TE, pack.CTX_TE, pack.ASK_TE, [80, 12, 8])[0], "dr": dr, "situation": sid}
              for dr, situation, sid in legal_split()[1]]
assert not any(item["q"] in seen for item in legal_test)
legal_file = os.path.join(HERE, "routing-legal-test.json")
if os.path.exists(legal_file):
    vectors = {item["q"]: item["vec"] for item in json.load(open(legal_file, encoding="utf-8"))["cases"] if "vec" in item}
    for item in legal_test:
        if item["q"] in vectors:
            item["vec"] = vectors[item["q"]]
with open(legal_file, "w", encoding="utf-8") as out:
    json.dump({"cases": legal_test}, out, ensure_ascii=False, indent=0)
print(len(rows), len(legal_test))
