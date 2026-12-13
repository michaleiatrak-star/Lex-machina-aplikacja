"""Rows of the routing-by-meaning index (build-semantic-routing.ts) -> storage/routing-semantic-rows.json.

The hand-labelled cases (routing-training-cases.json, not holdout), the first 36 situations of each DR
module ("fact question"; the last 6 are the pack's test) and their paraphrases
(routing-situation-paraphrases.json). Measured 2026-12-13 against the hand cases plus half of the DR
pack: the same or better on every set at a fifth of the rows.

python3 tests/fixtures/build-semantic-rows.py
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from dr_situations import S  # noqa: E402

STORAGE = os.path.join(HERE, "..", "..", "..", "storage")
TRAIN_SITUATIONS = 36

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
with open(os.path.join(STORAGE, "routing-semantic-rows.json"), "w", encoding="utf-8") as out:
    json.dump({"rows": rows}, out, ensure_ascii=False, indent=0)
print(len(rows))
