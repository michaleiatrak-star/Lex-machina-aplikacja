#!/usr/bin/env python3
"""The skills' pleading checks (storage/pleading_tools, copies of shared/tools) on texts from stdin.

The matter's text stays in memory: the tools read files, so their functions get the texts directly.
In: one JSON object {"operation": ..., "text": ..., ...}; out: one JSON object.
"""
import argparse
import contextlib
import io
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent / "pleading_tools"))

import kontrola_poprawki  # noqa: E402
import lint_pisma  # noqa: E402
import rejestr_twierdzen as rt  # noqa: E402


def sources(items):
    return {str(i["name"]): " " + rt.norm(re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", i["text"])) + " " for i in items}


def accepted(lines):
    out = []
    for line in lines or []:
        entry, bar, reason = str(line).partition("|")
        if not bar or not reason.strip():
            raise ValueError("wymagany format: pozycja | uzasadnienie")
        out.append(rt.norm(entry))
    return out


def lint(d):
    notes = lint_pisma.sprawdz([p for p in d["text"].split("\n") if p.strip()])
    errors = sum(n["poziom"] == "BŁĄD" for n in notes)
    return {"wynik": "FAIL" if errors else "PASS", "bledy": errors, "uwagi": notes}


def amendment(d):
    paragraphs = [p.strip() for p in d["text"].split("\n") if p.strip()]
    earlier = {str(i["name"]): [i["text"]] for i in d.get("earlier") or []}
    kontrola_poprawki.akapity = lambda name: earlier.get(name, paragraphs)
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = kontrola_poprawki.tryb_poprawka(argparse.Namespace(
            pismo="", kotwica=d["anchor"], nowy=d["replacement"], tryb=d.get("mode") or "zamien", wczesniej=list(earlier)))
    return {"wynik": {0: "PASS", 1: "FAIL"}.get(code, "BŁĄD WEJŚCIA"), "raport": out.getvalue()}


def quotes(d):
    src = sources(d["sources"])
    if not src:
        return {"wynik": "BRAK ŹRÓDEŁ", "cytaty": []}
    found = rt.cytaty(d["text"], src, accepted(d.get("confirmed")))
    return {"wynik": "BLOKADA" if any(q["status"] == "BRAK" for q in found) else "OK", "cytaty": found}


def regression(d):
    lost, doubtful = rt.regresja(d["previous"], d["text"], accepted(d.get("accepted")))
    blocked = any(not x["zaakceptowane"] for x in lost)
    return {"wynik": "BLOKADA" if blocked else "OK", "utracone_kotwice": lost, "zdania_bez_odpowiednika": doubtful}


def register(d):
    hits = rt.rejestr(d["text"], d["register"])
    return {"wynik": "BLOKADA" if hits else "OK", "trafienia": hits}


def claims(d):
    return {"lista": rt.lista(d["text"])}


def verdicts(d):
    problems, stats, _, support, partial = rt.werdykty(d["text"], d["claims"], d["verdicts"], sources(d["sources"]))
    return {"wynik": "BLOKADA" if problems else "OK", "problemy": problems, "statystyka": stats,
            "wskaznik_poparcia": support, "dowod_czesciowo_w_aktach": partial}


OPERATIONS = {"lint": lint, "poprawka": amendment, "cytaty": quotes, "regresja": regression,
              "rejestr": register, "lista": claims, "werdykty": verdicts}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    d = json.load(sys.stdin)
    try:
        result = OPERATIONS[d["operation"]](d)
    except (KeyError, ValueError, TypeError, re.error) as error:
        result = {"wynik": "BŁĄD WEJŚCIA", "opis": f"{type(error).__name__}: {error}"}
    json.dump(result, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
