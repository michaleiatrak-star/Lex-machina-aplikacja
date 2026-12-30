# SPDX-FileCopyrightText: 2026 michaleiatrak-star
# SPDX-License-Identifier: AGPL-3.0-only
"""Quality of the scanner on pages with a known text (fixtures/ocr-trudne.pdf and .json): share of words,
words with Polish letters and numbers read exactly, whatever the order of the lines.

usage: ocr_quality.py [engine ...]   engines: off (Paddle), openvino, dml, coreml; env as for the worker
Exit code 1: an engine below the floors, or worse than the first one by more than MAX_LOSS."""
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
FLOORS = {"words": 0.92, "polish": 0.88, "numbers": 0.91}
MAX_LOSS = 0.015


def words(text):
    # Quotes and dashes differ between fonts and engines without a change of the content.
    return [word for word in re.sub(r"[„”\"–—|]", " ", text).split() if word]


def shares(expected, read):
    """(found, all) for words, words with Polish letters, words with digits; plus the words not in the pattern."""
    want, got = Counter(words(expected)), Counter(words(read))
    kinds = {"words": lambda w: True, "polish": lambda w: re.search("[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]", w), "numbers": lambda w: re.search(r"\d", w)}
    result = {}
    for kind, chosen in kinds.items():
        items = {word: count for word, count in want.items() if chosen(word)}
        result[kind] = (sum(min(count, got[word]) for word, count in items.items()), sum(items.values()))
    result["extra"] = sum((got - want).values())
    return result


def total(pages):
    return {kind: sum(page[kind][0] for page in pages) / max(1, sum(page[kind][1] for page in pages)) for kind in FLOORS}


def failures(results):
    """What is wrong: a floor missed, a loss to the first engine, or text on an empty page."""
    found, first = [], None
    for engine, pages in results.items():
        got = total(pages)
        first = first or got
        for kind, floor in FLOORS.items():
            if got[kind] < floor:
                found.append(f"{engine}: {kind} {got[kind]:.3f} < {floor}")
            elif got[kind] < first[kind] - MAX_LOSS:
                found.append(f"{engine}: {kind} {got[kind]:.3f}, the first engine {first[kind]:.3f}")
        if any(page["words"][1] == 0 and page["extra"] for page in pages):
            found.append(f"{engine}: text on an empty page")
    return found


def read(engine, pdf, count):
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / "pages.json"
        run = subprocess.run([sys.executable, str(HERE / "paddle_worker.py"), "--input", str(pdf), "--output", str(target), "--lang", "pl",
                              "--pages", ",".join(str(page + 1) for page in range(count))],
                             env=dict(os.environ, LEX_OCR_ACCEL=engine, PYTHONUTF8="1"), capture_output=True, text=True, encoding="utf-8", errors="replace")
        if run.returncode:
            raise SystemExit(f"OCR_WORKER_FAILED:{engine}\n{run.stderr[-3000:]}")
        if engine != "off" and (not re.search(r"^LEX_OCR_ACCEL \S+ \d+$", run.stderr, re.M) or re.search(r"^LEX_OCR_ACCEL.*FAILED", run.stderr, re.M)):
            raise SystemExit(f"OCR_ENGINE_NOT_USED:{engine}\n{run.stderr[-3000:]}")
        # The dictionary corrects Polish letters: a result without it is not the application's.
        if "LEX_OCR_DICT_FAILED" in run.stderr:
            raise SystemExit(f"OCR_DICTIONARY_MISSING:{engine} (morfeusz2)")
        stats = json.loads(re.search(r"^LEX_OCR_STATS (.*)$", run.stderr, re.M).group(1))
        return [page["text"] for page in json.loads(target.read_text(encoding="utf-8"))], stats["pageSeconds"]


def main(engines):
    sys.stdout.reconfigure(encoding="utf-8")
    pattern = json.loads((HERE / "fixtures" / "ocr-trudne.json").read_text(encoding="utf-8"))
    results = {}
    for engine in engines or ["off"]:
        texts, seconds = read(engine, HERE / "fixtures" / "ocr-trudne.pdf", len(pattern))
        results[engine] = [shares(page["text"], text) for page, text in zip(pattern, texts)]
        for page, text, share, time in zip(pattern, texts, results[engine], seconds):
            missing = list((Counter(words(page["text"])) - Counter(words(text))).elements())
            print(f"{engine} | {page['name']} | {time:.1f} s | " + ", ".join(f"{kind} {share[kind][0]}/{share[kind][1]}" for kind in FLOORS) + f", extra {share['extra']} | missing: {' '.join(missing[:12])}")
        print(engine, {kind: round(value, 4) for kind, value in total(results[engine]).items()}, f"{sum(seconds) / len(seconds):.1f} s a page", flush=True)
    wrong = failures(results)
    print("\n".join(wrong) or "OK")
    return 1 if wrong else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
