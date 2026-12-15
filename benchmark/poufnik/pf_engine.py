"""Measure the Poufnik engine (anonymizer-engine.exe) on the synthetic name/place set.

Usage: python pf_engine.py ENGINE_EXE DATA_DIR OUT_JSON
Same texts as the Lex Machina benchmark: leaks, one token per person, restore, places.
"""
import json, re, subprocess, sys, time, urllib.request, urllib.error

exe, data, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
proc = subprocess.Popen([exe, "--mode", "sidecar"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
log, info = [], None
t0 = time.time()
while time.time() - t0 < 300:
    line = proc.stdout.readline()
    if not line:
        break
    log.append(line.rstrip())
    s = line.strip()
    if s.startswith("{"):
        try:
            info = json.loads(s)
            break
        except ValueError:
            pass
if not info:
    print("\n".join(log[-40:]))
    sys.exit("no sidecar handshake")
port = info.get("port")
key = info.get("token") or info.get("api_key")
print("handshake keys:", sorted(info))
BASE = f"http://127.0.0.1:{port}"


def call(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "X-Api-Key": key or "", "Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw.decode("utf-8", "replace")


for _ in range(300):
    try:
        st, h = call("GET", "/v1/health")
        if st == 200 and h.get("models_loaded") is not False:
            break
    except Exception:
        pass
    time.sleep(2)
meta = {"health": call("GET", "/v1/health"), "info": call("GET", "/v1/info"),
        "deanonymize_schema_probe": call("POST", "/v1/deanonymize", {})}
print(json.dumps(meta, ensure_ascii=False)[:3000])


def anonymize(text, mode="tokens"):
    st, r = call("POST", "/v1/anonymize", {"text": text, "language": "pl", "mode": mode})
    if st != 200:
        raise RuntimeError(f"anonymize {st}: {str(r)[:500]}")
    return r


def deanonymize(r):
    for body in ({"anonymized_text": r["anonymized_text"], "replacement_map": r["replacement_map"]},
                 {"text": r["anonymized_text"], "replacement_map": r["replacement_map"]}):
        st, d = call("POST", "/v1/deanonymize", body)
        if st == 200:
            return d.get("original_text") or d.get("text"), d.get("warnings")
        last = (st, d)
    raise RuntimeError(f"deanonymize {last[0]}: {str(last[1])[:500]}")


def entries(r):
    m = r.get("replacement_map") or {}
    return m.get("entries", m if isinstance(m, list) else [])


def person_tokens(r):
    toks = set()
    for e in entries(r):
        cat = str(e.get("category") or e.get("entity_type") or e.get("label") or "")
        if re.search(r"PERS|OSOB|NAME", cat, re.I) or re.search(r"OSOBA", str(e.get("token", ""))):
            toks.add(e.get("token"))
    return toks


res = []
for p in json.load(open(f"{data}/persons.json", encoding="utf-8")):
    f = p["forms"]; role = "Powódka" if p["fem"] else "Powód"; verb = "wniosła" if p["fem"] else "wniósł"
    text = (f"{role} {f['nom'][0]} {f['nom'][1]} {verb} pozew o zapłatę. Pełnomocnik {f['gen'][0]} {f['gen'][1]} złożył replikę. "
            f"Sąd doręczył odpis pisma {f['dat'][0]} {f['dat'][1]} w dniu 3.11.2026 r. Pozwany zawarł z {f['inst'][0]} {f['inst'][1]} umowę najmu. "
            f"Pozwany zaprzecza twierdzeniom {f['gen'][1]}.")
    row = {"group": p["group"], "name": p["given"] + " " + p["surname"]}
    try:
        t = time.time(); r = anonymize(text); row["ms"] = int((time.time() - t) * 1000)
        out = r["anonymized_text"]
        words = {w for c in ("nom", "gen", "dat", "inst") for part in f[c] for w in re.split(r"[\s-]+", part) if len(w) > 1}
        row["leaked"] = [w for w in words if re.search(rf"(?<!\w){re.escape(w)}(?!\w)", out)]
        row["personTokens"] = len(person_tokens(r))
        row["out"] = out
        back, warn = deanonymize(r)
        row["roundtrip"] = back == text
        if back != text:
            row["restored"] = back
        row["warnings"] = warn
        if len(res) < 3:
            row["sample_map"] = entries(r)[:6]
        try:
            ps = anonymize(text, "pseudonyms")
            row["pseudo_out"] = ps["anonymized_text"]
            back2, _ = deanonymize(ps)
            row["pseudo_roundtrip"] = back2 == text
        except Exception as e:
            row["pseudo_error"] = str(e)[:300]
    except Exception as e:
        row["error"] = str(e)[:500]
    res.append(row)

for pl in json.load(open(f"{data}/places.json", encoding="utf-8")):
    text = f"Prokuratura Rejonowa w {pl['loc']} wszczęła postępowanie. Świadek zamieszkały w {pl['loc']} przy ul. Długiej 5 zeznał. Spotkanie odbyło się w {pl['loc']}."
    row = {"group": pl["group"], "name": pl["nom"]}
    try:
        r = anonymize(text); out = r["anonymized_text"]
        row.update(out=out, courtKept=out.startswith(f"Prokuratura Rejonowa w {pl['loc']}"),
                   laterMentionMasked=not out.endswith(f"w {pl['loc']}."),
                   personAsPlace=any(pl["loc"] in str(e.get("original") or e.get("value") or "") and re.search(r"PERS|OSOB", str(e.get("category") or e.get("token")), re.I) for e in entries(r)))
        back, _ = deanonymize(r); row["roundtrip"] = back == text
    except Exception as e:
        row["error"] = str(e)[:500]
    res.append(row)

json.dump({"meta": meta, "results": res}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
proc.kill()
ok = [x for x in res if "error" not in x]
print("rows", len(res), "errors", len(res) - len(ok))
