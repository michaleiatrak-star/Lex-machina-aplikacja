"""Given names (by sex) and surnames of other EU countries from their official open data.

    python build_eu_name_base.py CACHE_DIR [OUT_DIR]

Writes given_names_eu.tsv and surnames_eu.tsv in the format of given_names_pesel.tsv
(lowercase name, men, women; sorted for a binary search) and eu_name_sources.json
(country, source, licence, rows, error). A source that cannot be fetched is listed with
its error and left out; the PESEL registers stay first, these only fill what they lack.
Downloads are kept in CACHE_DIR, so a second run reads them from there.
"""
from __future__ import annotations

import csv
import io
import json
import urllib.parse
import re
import sys
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

CACHE = Path(sys.argv[1])
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parent
UA = {"User-Agent": "Mozilla/5.0 (compatible; lex-machina name base builder)"}
GIVEN: dict[str, list[int]] = defaultdict(lambda: [0, 0])
# The same per country: where a person lives or comes from decides "Andrea" (IT: a man).
GIVEN_BY_COUNTRY: dict[tuple[str, str], list[int]] = defaultdict(lambda: [0, 0])
CURRENT = {"country": ""}
SURNAME: dict[str, list[int]] = defaultdict(lambda: [0, 0])
REPORT: list[dict] = []
PARTICLES = {"de", "del", "la", "las", "los", "y", "da", "das", "do", "dos", "di", "van", "von", "der", "den", "le", "du"}


def fetch(url: str, name: str, data: bytes | None = None, timeout: int = 300, agent: dict | None = None) -> bytes:
    path = CACHE / name
    if path.exists() and path.stat().st_size > 0:
        return path.read_bytes()
    request = urllib.request.Request(url, data=data, headers={**(UA if agent is None else agent), **({"Content-Type": "application/json"} if data else {})})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return body


def clean(name: str) -> str:
    return re.sub(r"\s+", " ", str(name)).strip().strip('"').lower()


def add_given(name: str, sex: str, count: int, split: bool = True) -> None:
    name = clean(name)
    if not name or count <= 0 or not re.search(r"[^\W\d_]", name):
        return
    words = [w for w in re.split(r"[\s]+", name) if w and w not in PARTICLES] if split else [name]
    for word in words:
        if len(word) < 2 or not re.fullmatch(r"[^\W\d_]+(?:[-'’][^\W\d_]+)*", word):
            continue
        GIVEN[word][0 if sex == "m" else 1] += count
        GIVEN_BY_COUNTRY[(word, CURRENT["country"])][0 if sex == "m" else 1] += count


def add_surname(name: str, count: int, sex: str | None = None) -> None:
    name = clean(name)
    if len(name) < 2 or count <= 0 or not re.fullmatch(r"[^\W\d_]+(?:[-'’ ][^\W\d_]+)*", name):
        return
    if sex == "m":
        SURNAME[name][0] += count
    elif sex == "f":
        SURNAME[name][1] += count
    else:
        # Sex not published: the surname is a surname of both.
        SURNAME[name][0] += count
        SURNAME[name][1] += count


def source(country: str, what: str, url: str, licence: str):
    def wrap(function):
        def run() -> None:
            before = (len(GIVEN), len(SURNAME))
            entry = {"country": country, "what": what, "url": url, "licence": licence}
            CURRENT["country"] = country
            try:
                function()
                entry["new_given"] = len(GIVEN) - before[0]
                entry["new_surnames"] = len(SURNAME) - before[1]
            except Exception as error:  # noqa: BLE001 - a source that fails is reported, not fatal
                entry["error"] = f"{type(error).__name__}: {error}"[:300]
            REPORT.append(entry)
            print(json.dumps(entry, ensure_ascii=False), flush=True)
        SOURCES.append(run)
        return run
    return wrap


SOURCES: list = []


def table(body: bytes, sheet=None, header_words=("name", "nombre", "nom", "prénom", "etunimi", "sukunimi", "név", "navn", "apellido")):
    """Rows of a spreadsheet or CSV with the header row found by its words."""
    import pandas as pd
    try:
        frames = pd.read_excel(io.BytesIO(body), sheet_name=sheet, header=None)
    except Exception:  # noqa: BLE001
        text = body.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:5000], delimiters=",;\t")
        frames = {"csv": pd.DataFrame(list(csv.reader(io.StringIO(text), dialect)))}
    if not isinstance(frames, dict):
        frames = {sheet: frames}
    return frames


def name_count_rows(frame):
    """(name, count): the first column mostly letters, the first mostly numbers after it."""
    rows = frame.dropna(how="all").values.tolist()
    best = None
    for column in range(len(rows[0]) if rows else 0):
        letters = sum(1 for r in rows[:200] if isinstance(r[column], str) and re.search(r"[^\W\d_]{2}", r[column]))
        if letters > len(rows[:200]) * 0.5:
            best = column
            break
    if best is None:
        return []
    count_column = None
    for column in range(best + 1, len(rows[0])):
        numbers = sum(1 for r in rows[:200] if isinstance(r[column], (int, float)) and r[column] == r[column])
        if numbers > len(rows[:200]) * 0.5:
            count_column = column
            break
    if count_column is None:
        return []
    return [(r[best], int(r[count_column])) for r in rows if isinstance(r[best], str) and isinstance(r[count_column], (int, float)) and r[count_column] == r[count_column]]


# --- Latvia ------------------------------------------------------------------
@source("LV", "imiona z płcią (rejestr osób, PMLP)", "https://data.gov.lv/dati/dataset/personu-vardi", "CC0 1.0")
def latvia_given() -> None:
    body = fetch("https://data.gov.lv/dati/dataset/ac246d11-d5d6-445e-a6c7-8f5013460335/resource/10f0bb84-dd18-44e9-9a80-dc1515a4b3a9/download/vardi-dz-20260701.csv", "lv/vardi-dz.csv")
    for row in csv.DictReader(io.StringIO(body.decode("utf-8-sig"))):
        sex = {"VĪRIETIS": "m", "SIEVIETE": "f"}.get(row["Dzimums"])
        if sex and int(row["Skaits"]) >= 5:
            add_given(row["Vardi"], sex, int(row["Skaits"]))


# --- Sweden ------------------------------------------------------------------
SCB = "https://api.scb.se/OV0104/v1/doris/en/ssd/BE/BE0001/BE0001G/"


@source("SE", "imiona z płcią (≥10 osób, SCB TAB4140, 2020)", SCB + "BE0001TNamn10", "CC0 1.0")
def sweden_given() -> None:
    query = {"query": [{"code": "Tilltalsnamn", "selection": {"filter": "all", "values": ["*"]}}, {"code": "Tid", "selection": {"filter": "item", "values": ["2020"]}}], "response": {"format": "json"}}
    data = json.loads(fetch(SCB + "BE0001TNamn10", "se/given.json", json.dumps(query).encode()))
    for row in data["data"]:
        key, value = row["key"][0], row["values"][0]
        if value.isdigit() and key[-1:] in "KM":
            add_given(key[:-1], "f" if key[-1] == "K" else "m", int(value))


@source("SE", "nazwiska (≥10 osób, SCB TAB614, 2020)", SCB + "BE0001ENamn10", "CC0 1.0")
def sweden_surnames() -> None:
    query = {"query": [{"code": "Efternamn", "selection": {"filter": "all", "values": ["*"]}}, {"code": "Tid", "selection": {"filter": "item", "values": ["2020"]}}], "response": {"format": "json"}}
    data = json.loads(fetch(SCB + "BE0001ENamn10", "se/surnames.json", json.dumps(query).encode()))
    for row in data["data"]:
        if row["values"][0].isdigit():
            add_surname(row["key"][0], int(row["values"][0]))


# --- Spain -------------------------------------------------------------------
INE = "https://www.ine.es/daco/daco42/nombyapel/"


@source("ES", "imiona z płcią (≥20 osób, INE 1.01.2025)", INE + "nombres_por_edad_media.xlsx", "INE: ponowne wykorzystanie ze wskazaniem źródła")
def spain_given() -> None:
    import pandas as pd
    body = fetch(INE + "nombres_por_edad_media.xlsx", "es/nombres.xlsx")
    for sheet, sex in (("Hombres", "m"), ("Mujeres", "f")):
        frame = pd.read_excel(io.BytesIO(body), sheet_name=sheet, header=None)
        for name, count in name_count_rows(frame):
            add_given(name, sex, count)


@source("ES", "nazwiska (≥20 osób, INE 1.01.2025)", INE + "apellidos_frecuencia.xls", "INE: ponowne wykorzystanie ze wskazaniem źródła")
def spain_surnames() -> None:
    import pandas as pd
    body = fetch(INE + "apellidos_frecuencia.xls", "es/apellidos.xls")
    for frame in pd.read_excel(io.BytesIO(body), sheet_name=None, header=None).values():
        for row in frame.values.tolist():
            if isinstance(row[1], str) and isinstance(row[2], (int, float)) and row[2] == row[2]:
                second = row[3] if isinstance(row[3], (int, float)) and row[3] == row[3] else 0
                add_surname(row[1], int(row[2]) + int(second))


# --- France ------------------------------------------------------------------
@source("FR", "imiona z płcią (urodzenia 1900–2025, INSEE)", "https://www.insee.fr/fr/statistiques/8595130", "Licence Ouverte 2.0")
def france_given() -> None:
    body = fetch("https://www.insee.fr/fr/statistiques/fichier/8595130/prenoms-2025-nat_csv.zip", "fr/prenoms.zip")
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        text = archive.read(archive.namelist()[0]).decode("utf-8-sig", errors="replace")
    for row in csv.DictReader(io.StringIO(text), delimiter=";"):
        name = row.get("prenom") or ""
        if name.startswith("_") or not (row.get("valeur") or "").isdigit():
            continue
        add_given(name, "m" if row.get("sexe") == "1" else "f", int(row["valeur"]), split=False)


@source("FR", "nazwiska (urodzenia 1891–2000, ≥30 osób, INSEE)", "https://www.insee.fr/fr/statistiques/3536630", "Licence Ouverte 2.0")
def france_surnames() -> None:
    body = fetch("https://www.insee.fr/fr/statistiques/fichier/3536630/noms2008nat_txt.zip", "fr/noms.zip")
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        text = archive.read(archive.namelist()[0]).decode("latin-1")
    for row in csv.reader(io.StringIO(text), delimiter="\t"):
        if row and row[0] != "NOM":
            add_surname(row[0], sum(int(x) for x in row[1:] if x.isdigit()))


# --- Austria -----------------------------------------------------------------
@source("AT", "imiona z płcią (urodzenia od 1984, Statistik Austria)", "https://data.statistik.gv.at/web/meta.jsp?dataset=OGDEXT_VORNAMEN_1", "CC BY 4.0")
def austria_given() -> None:
    body = fetch("https://data.statistik.gv.at/data/OGDEXT_VORNAMEN_1.csv", "at/vornamen.csv")
    for row in csv.DictReader(io.StringIO(body.decode("utf-8-sig", errors="replace")), delimiter=";"):
        sex = {"1": "m", "2": "f"}.get(row["C-GESCHLECHT-0"])
        if sex and row["F-ANZAHL_LGEB"].isdigit():
            add_given(row["F-VORNAME_NORMALISIERT"], sex, int(row["F-ANZAHL_LGEB"]))


# --- Slovenia ----------------------------------------------------------------
SURS = "https://pxweb.stat.si/SiStatData/api/v1/en/Data/"


def surs(table_id: str) -> list[tuple[str, int]]:
    meta = json.loads(fetch(SURS + table_id, f"si/{table_id}.meta.json"))
    name_var = next(v for v in meta["variables"] if v["code"] not in ("MERITVE", "LETO") and len(v["values"]) > 50)
    year = next(v for v in meta["variables"] if v["code"] == "LETO")
    measures = next((v for v in meta["variables"] if v["code"] == "MERITVE"), None)
    query = [{"code": name_var["code"], "selection": {"filter": "all", "values": ["*"]}}, {"code": "LETO", "selection": {"filter": "item", "values": [year["values"][-1]]}}]
    if measures:
        number = next((c for c, t in zip(measures["values"], measures["valueTexts"]) if re.search(r"number|holders|število", t, re.I)), measures["values"][0])
        query.append({"code": "MERITVE", "selection": {"filter": "item", "values": [number]}})
    data = json.loads(fetch(SURS + table_id, f"si/{table_id}.json", json.dumps({"query": query, "response": {"format": "json"}}).encode()))
    names = dict(zip(name_var["values"], name_var["valueTexts"]))
    rows = []
    for row in data["data"]:
        value = row["values"][0]
        if value.replace(".", "").isdigit():
            rows.append((names.get(row["key"][0], ""), int(float(value))))
    return rows


@source("SI", "imiona męskie i żeńskie (SURS 05X1005S, 05X1010S)", "https://podatki.gov.si/dataset/surs05x1005s", "CC BY 4.0")
def slovenia_given() -> None:
    for table_id, sex in (("05X1005S.px", "m"), ("05X1010S.px", "f")):
        for name, count in surs(table_id):
            add_given(name, sex, count)


@source("SI", "nazwiska (SURS 05X1015S–05X1018S)", "https://www.stat.si/statweb/Field/Index/17/51", "CC BY 4.0")
def slovenia_surnames() -> None:
    for table_id in ("05X1015S.px", "05X1016S.px", "05X1017S.px", "05X1018S.px"):
        for name, count in surs(table_id):
            add_surname(name, count)


# --- Ireland -----------------------------------------------------------------
@source("IE", "imiona noworodków z płcią (CSO VSA50/VSA60, 1964–2025)", "https://www.cso.ie/en/statistics/birthsdeathsandmarriages/irishbabiesnames/", "CC BY 4.0")
def ireland_given() -> None:
    for table_id, sex in (("VSA50", "m"), ("VSA60", "f")):
        body = fetch(f"https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset/{table_id}/CSV/1.0/en", f"ie/{table_id}.csv")
        reader = csv.reader(io.StringIO(body.decode("utf-8-sig")))
        header = next(reader)
        label, name_column = header.index("Statistic Label"), header.index("UNIT") - 1
        for row in reader:
            if "Rank" not in row[label] and row[-1].isdigit():
                add_given(row[name_column], sex, int(row[-1]))


# --- Finland, Denmark, Hungary, Belgium, Czechia: hosts some networks refuse ----
@source("FI", "imiona (pierwsze, z płcią) i nazwiska (DVV, rejestr ludności)", "https://avoindata.suomi.fi/data/en/dataset/57282ad6-3ab1-48fb-983a-8aba5ff8d29a", "CC BY 4.0")
def finland() -> None:
    # The portal answers 403 to an unknown User-Agent and redirects the plain urllib one to the file.
    import pandas as pd
    for index, resource in enumerate(("08c89936-a230-42e9-a9fc-288632e234f5", "26c2d0fc-c27d-4c8a-b646-95155f9b6e59")):
        body = fetch(f"https://avoindata.suomi.fi/data/dataset/57282ad6-3ab1-48fb-983a-8aba5ff8d29a/resource/{resource}/download", f"fi/{index}.xlsx", agent={})
        for sheet, frame in pd.read_excel(io.BytesIO(body), sheet_name=None, header=None).items():
            label = sheet.lower()
            rows = name_count_rows(frame)
            if "miehet" in label:
                for name, count in rows:
                    add_given(name, "m", count)
            elif "naiset" in label:
                for name, count in rows:
                    add_given(name, "f", count)
            elif "suku" in label or "nimet" in label:
                for name, count in rows:
                    add_surname(name, count)


@source("DK", "imiona kobiet, mężczyzn i nazwiska całej ludności (DST/CPR, 1.01.2020)", "https://www.dst.dk/da/Statistik/emner/borgere/navne/hvor-mange-hedder", "Danmarks Statistik: ponowne wykorzystanie ze wskazaniem źródła")
def denmark() -> None:
    body = fetch("https://sprogtek-ressources.digst.govcloud.dk/danmarks%20statistik/navne_registreret_i_danmark_2020.zip", "dk/navne.zip")
    with zipfile.ZipFile(io.BytesIO(body)) as archive:
        for member in archive.namelist():
            label = member.lower()
            if member.endswith("/"):
                continue
            frames = table(archive.read(member))
            rows = [r for frame in frames.values() for r in name_count_rows(frame)]
            if "kvind" in label or "pige" in label or "women" in label:
                for name, count in rows:
                    add_given(name, "f", count)
            elif "mænd" in label or "maend" in label or "drenge" in label or "men" in label:
                for name, count in rows:
                    add_given(name, "m", count)
            elif "efter" in label or "surname" in label:
                for name, count in rows:
                    add_surname(name, count)


# Hungary: the Ministry of the Interior moved its statistics from nyilvantarto.hu (now a stub with an
# incomplete certificate chain) to kormany.hu; each file is the top 100 as of 1 January 2026.
HU_FILES = "https://kormany.hu/nyilvantartasok/statisztika/lakossagi-szamadatok"


@source("HU", "nazwiska, 100 najczęstszych (Belügyminisztérium, 1.01.2026)", HU_FILES, "Dane publiczne (közérdekű adat)")
def hungary_surnames() -> None:
    body = fetch("https://cdn.kormany.hu/uploads/document/a/ab/abb/abb23fee88bca655a7148ed448b50298bb0e5fa6.xlsx", "hu/csalnev2026.xlsx")
    for frame in table(body).values():
        for name, count in name_count_rows(frame):
            add_surname(name, count)


def hungary_halves(body: bytes) -> None:
    """Men in columns 1-3, women in 6-8: name, as first given name, as second given name."""
    import pandas as pd
    for frame in pd.read_excel(io.BytesIO(body), sheet_name=None, header=None).values():
        for row in frame.values.tolist():
            for name_column, sex in ((1, "m"), (6, "f")):
                if len(row) <= name_column + 2:
                    continue
                name, first, second = row[name_column], row[name_column + 1], row[name_column + 2]
                counts = [c for c in (first, second) if isinstance(c, (int, float)) and c == c]
                if isinstance(name, str) and counts:
                    add_given(name, sex, int(sum(counts)))


@source("HU", "imiona z płcią: ludność i urodzeni w 2025, po 100 najczęstszych (Belügyminisztérium, 1.01.2026)", HU_FILES, "Dane publiczne (közérdekű adat)")
def hungary_given() -> None:
    hungary_halves(fetch("https://cdn.kormany.hu/uploads/document/3/32/322/3222d7d872357b8e86e19012582062708af44955.xlsx", "hu/utonevek2026.xlsx"))
    hungary_halves(fetch("https://cdn.kormany.hu/uploads/document/c/cf/cf4/cf4316e4063d00f1dffb83c5e61b6cea1cd5954e.xlsx", "hu/ujszulott2026.xlsx"))


# Germany has no national list; Munich publishes the given names of its newborns with sex each year.
@source("DE", "imiona noworodków z płcią (München, 2017–2025)", "https://opendata.muenchen.de/dataset/vornamen-von-neugeborenen", "Datenlizenz Deutschland – Namensnennung 2.0")
def germany_munich_given() -> None:
    package = json.loads(fetch("https://opendata.muenchen.de/api/3/action/package_show?id=99ad40ec-9d7b-4a2e-87eb-9bac783fb57a", "de/muenchen.json"))
    for resource in package["result"]["resources"]:
        if str(resource.get("format", "")).lower() != "csv":
            continue
        body = fetch(resource["url"], f"de/muenchen-{resource['id']}.csv")
        text = body.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:2000], delimiters=",;\t")
        for row in csv.DictReader(io.StringIO(text), dialect=dialect):
            row = {str(k).strip().lower(): v for k, v in row.items() if k}
            sex = str(row.get("geschlecht", "")).strip().lower()[:1]
            count = str(row.get("anzahl", "")).strip()
            if sex in ("m", "w") and count.isdigit():
                add_given(row.get("vorname", ""), "m" if sex == "m" else "f", int(count))



WIKIDATA_PAIRS: set[tuple[str, str]] = set()

@source("LU", "100 najczęściej nadawanych imion z płcią (RNPP, 2020)", "https://data.public.lu/fr/datasets/prenoms-les-plus-donnes-au-luxembourg/", "CC0 1.0")
def luxembourg() -> None:
    # A ranking without counts: each name weighs 1, like a Wikidata name (WIKIDATA_PAIRS keeps it per country).
    import csv
    body = fetch("https://download.data.public.lu/resources/prenoms-les-plus-donnes-au-luxembourg/20201014-124908/rnrpp-prenoms-les-plus-utilises-2020.csv", "lu/prenoms-2020.csv")
    for row in csv.DictReader(io.StringIO(body.decode("latin-1"))):
        sex = row.get("SEXE", "").strip().upper()
        if sex in ("M", "F") and row.get("PRENOM"):
            add_given(row["PRENOM"], sex.lower(), 1, split=False)
            WIKIDATA_PAIRS.add((clean(row["PRENOM"]), "LU"))

# Wikidata (CC0): given names with their sex (male or female given name) and language, for the
# countries whose registers publish no name statistics or block automated downloads. No counts,
# so each name weighs 1: enough to give the country's sex to a name, not to outweigh a register.
WIKIDATA_LANGUAGES = {"CZ": ("Q9056", "cs"), "LT": ("Q9083", "lt"), "BG": ("Q7918", "bg"), "NL": ("Q7411", "nl"),
                      "IT": ("Q652", "it"), "SK": ("Q9058", "sk"), "HR": ("Q6654", "hr"), "RO": ("Q7913", "ro"),
                      "PT": ("Q5146", "pt"), "DK": ("Q9035", "da")}



def wikidata_given(country: str) -> None:
    item, code = WIKIDATA_LANGUAGES[country]
    query = f"""SELECT ?cls ?native ?label WHERE {{
  VALUES ?cls {{ wd:Q12308941 wd:Q11879590 }}
  ?x wdt:P31 ?cls ; wdt:P407 wd:{item} .
  OPTIONAL {{ ?x wdt:P1705 ?native . }}
  OPTIONAL {{ ?x rdfs:label ?label . FILTER(LANG(?label) = "{code}") }}
}}"""
    body = fetch("https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query, "format": "json"}), f"wikidata/{country}.json")
    for row in json.loads(body)["results"]["bindings"]:
        name = (row.get("native") or row.get("label") or {}).get("value", "")
        sex = "m" if row["cls"]["value"].endswith("Q12308941") else "f"
        if name and not re.search(r"[(\d]", name):
            add_given(name, sex, 1, split=False)
            WIKIDATA_PAIRS.add((clean(name), country))


for _country in WIKIDATA_LANGUAGES:
    source(_country, "imiona z płcią i językiem (Wikidata: imię męskie/żeńskie, język nazwy)", "https://query.wikidata.org/", "CC0 1.0")(
        lambda country=_country: wikidata_given(country))

def estonia() -> None:
    """Estonia publishes the names of its population register without sex and without telling
    given names from surnames. A register name gets a sex only from name dictionaries that
    have one: Statistics Estonia's own tables (with counts) and then PESEL and the EU lists
    above (Finnish and Latvian among them); a name none of them knows is left out."""
    entry = {"country": "EE", "what": "imiona z rejestru ludności; płeć z tabel Statistikaamet oraz słowników imion (PESEL, UE)", "url": "https://andmed.eesti.ee/datasets/rahvastikuregistris-leiduvad-nimed", "licence": "otwarte dane (Siseministeerium); Statistikaamet: ze wskazaniem źródła"}
    CURRENT["country"] = "EE"
    try:
        known = {name: (men, women) for name, (men, women) in GIVEN.items()}
        pesel = Path(__file__).with_name("given_names_pesel.tsv")
        if pesel.exists():
            for line in pesel.read_text(encoding="utf-8").splitlines():
                name, men, women = line.split("\t")
                old = known.get(name, (0, 0))
                known[name] = (old[0] + int(men), old[1] + int(women))
        official = 0
        for page in ("TOP", "TOP_AASTAD", "TOP_MAAKONNAD"):
            text = fetch(f"https://stat.ee/nimed/{page}", f"ee/{page}.html").decode("utf-8", errors="replace")
            text = re.sub(r"<script.*?</script>|<style.*?</style>", "", text, flags=re.S)
            text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text))
            if page != "TOP":
                continue  # by birth years and counties: the same names, counted again
            for block in re.finditer(r"(Meeste|Naiste) nimed (.*?)(?=(?:Meeste|Naiste) nimed|Kontaktid|$)", text):
                sex = "m" if block.group(1) == "Meeste" else "f"
                for _rank, name, count in re.findall(r"(\d+) ([^\W\d_][^\d]*?) (\d+)", block.group(2)):
                    add_given(name, sex, int(count))
                    official += 1
        body = fetch("https://opendata.smit.ee/etl/rahvastik/nimedrahvastikuregistris.csv", "ee/nimed.csv")
        matched = unknown = 0
        for line in body.decode("utf-8-sig", errors="replace").splitlines()[1:]:
            name = clean(line)
            if not re.fullmatch(r"[^\W\d_]+(?:-[^\W\d_]+)?", name or ""):
                continue
            men, women = known.get(name, (0, 0))
            if men + women < 20:
                unknown += 1
                continue
            # The sex share of the dictionaries, weighed as five bearers: the register gives no count.
            share = men / (men + women)
            add_given(name, "m", round(5 * share))
            add_given(name, "f", round(5 * (1 - share)))
            matched += 1
        entry.update(official_top=official, register_names_with_sex=matched, register_names_without_sex=unknown)
    except Exception as error:  # noqa: BLE001
        entry["error"] = f"{type(error).__name__}: {error}"[:300]
    REPORT.append(entry)
    print(json.dumps(entry, ensure_ascii=False), flush=True)


def rwanda() -> None:
    """Rwanda (outside the EU): NISR publishes only the 20 most frequent names of the newborns
    of the year by sex; the rest comes from people with Rwandan citizenship in Wikidata (CC0),
    whose sex is recorded. A Kinyarwanda name is personal, not inherited: it is used as the
    given name and as the surname alike, so it goes into both bases with the bearer's sex.
    A word the PESEL or EU dictionaries know as a given name (Jean, Agnes) stays a given name."""
    entry = {"country": "RW", "what": "imiona noworodków z płcią (NISR CRVS 2025, top 20) oraz imiona i nazwiska osób z obywatelstwem Rwandy z płcią (Wikidata)",
             "url": "https://statistics.gov.rw/statistical-publications/vital-statistics/rwanda-vital-statistics-report-2025",
             "licence": "NISR: ze wskazaniem źródła; Wikidata: CC0 1.0"}
    CURRENT["country"] = "RW"
    try:
        import openpyxl
        known = {name: (men, women) for name, (men, women) in GIVEN.items()}
        pesel = Path(__file__).with_name("given_names_pesel.tsv")
        if pesel.exists():
            for line in pesel.read_text(encoding="utf-8").splitlines():
                name, men, women = line.split("\t")
                old = known.get(name, (0, 0))
                known[name] = (old[0] + int(men), old[1] + int(women))
        body = fetch("https://statistics.gov.rw/sites/default/files/documents/2026-05/Final%20Tables_CRVS_2025_0.xlsx", "rw/crvs2025.xlsx")
        sheet = openpyxl.load_workbook(io.BytesIO(body), read_only=True)["Annex2"]
        official = 0
        for row in sheet.iter_rows(values_only=True):
            cells = [c for c in row if c is not None]
            # Rank, female name, count, male name, count.
            if len(cells) >= 5 and isinstance(cells[0], (int, float)) and isinstance(cells[2], (int, float)):
                for name, count, sex in ((cells[1], cells[2], "f"), (cells[3], cells[4], "m")):
                    add_given(str(name), sex, int(count))
                    add_surname(str(name), int(count), sex)
                    official += 2
        query = ('SELECT ?l ?sex WHERE { ?p wdt:P27 wd:Q1037; wdt:P31 wd:Q5; rdfs:label ?l FILTER(LANG(?l)="en"). '
                 'OPTIONAL{?p wdt:P21 ?s. BIND(STRAFTER(STR(?s),"entity/") AS ?sex)} }')
        body = fetch("https://query.wikidata.org/sparql?format=json&query=" + urllib.parse.quote(query), "rw/wikidata.json")
        people = given = local = 0
        for item in json.loads(body)["results"]["bindings"]:
            sex = {"Q6581097": "m", "Q6581072": "f"}.get(item.get("sex", {}).get("value", ""))
            words = [clean(w) for w in item["l"]["value"].split()]
            if not sex or not all(re.fullmatch(r"[^\W\d_]+(?:-[^\W\d_]+)?", w or "") for w in words) or len(words) < 2:
                continue
            people += 1
            for word in words:
                men, women = known.get(word, (0, 0))
                if men + women >= 20:
                    add_given(word, sex, 1)
                    given += 1
                else:
                    add_given(word, sex, 1)
                    add_surname(word, 1, sex)
                    local += 1
        entry.update(official_top=official, wikidata_people=people, given_words=given, kinyarwanda_words=local)
    except Exception as error:  # noqa: BLE001
        entry["error"] = f"{type(error).__name__}: {error}"[:300]
    REPORT.append(entry)
    print(json.dumps(entry, ensure_ascii=False), flush=True)


EU = ("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE").split()


OUTSIDE_EU = ("UA BY RU MD GE AM AZ KZ UZ TR GB NO CH IS RS BA ME MK AL US CA IL IN CN JP KR VN TH PH EG MA TN DZ NG "
              "AE SA IR IQ SY AF PK BD BR AR MX AU").split()


# Official municipality registers, the counterparts of TERYT that publish an open file: every
# municipality, also the ones under 500 inhabitants that GeoNames cities500 leaves out.
OFFICIAL_MUNICIPALITIES = {
    "FR": ("INSEE, Code officiel géographique 2025 (communes)", "https://www.insee.fr/fr/statistiques/fichier/8377162/v_commune_2025.csv", "Licence Ouverte / Open Licence 2.0"),
    "IT": ("ISTAT, Elenco dei comuni italiani", "https://www.istat.it/storage/codici-unita-amministrative/Elenco-comuni-italiani.csv", "CC BY 4.0"),
    "DE": ("Destatis, Gemeindeverzeichnis-Informationssystem GV-ISys (Gemeinden)", "https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Gemeindeverzeichnis/Administrativ/Archiv/GVAuszugQ/AuszugGV4QAktuell.xlsx?__blob=publicationFile", "Datenlizenz Deutschland – Namensnennung 2.0"),
    "AT": ("Statistik Austria, Gemeindeliste", "https://www.statistik.at/verzeichnis/reglisten/gemliste_knz.csv", "CC BY 4.0"),
    "ES": ("INE, Relación de municipios y sus códigos", "https://www.ine.es/daco/daco42/codmun/diccionario25.xlsx", "INE, uso libre con cita de la fuente"),
    "CZ": ("ČSÚ, číselník obcí (CISOB 43)", "https://apl.czso.cz/iSMS/do_cis_export?kodcis=43&typdat=0&cisjaz=203&format=2&separator=%2C", "ČSÚ, otevřená data s uvedením zdroje"),
    "NL": ("Kadaster, Basisregistratie Adressen en Gebouwen (woonplaatsen, PDOK)", "https://service.pdok.nl/lv/bag/wfs/v2_0?service=WFS&version=2.0.0&request=GetFeature&typeNames=bag:woonplaats&outputFormat=application/json&propertyName=woonplaats", "CC0 1.0"),
    "DK": ("Danmarks Statistik, BY1 (byområder)", "https://api.statbank.dk/v1/tableinfo/BY1?lang=da&format=JSON", "CC BY 4.0"),
    "EE": ("Maa- ja Ruumiamet, EHAK asustusüksused", "https://s3.pilw.io/rp-kemit-kataster/EHAK/asustusyksus_shp.zip", "Maa- ja Ruumiamet: avaandmed, viidates Maa- ja Ruumiametile"),
}


def official_municipalities(country: str) -> list[tuple[str, int]]:
    """(name, inhabitants or 0) of every municipality in the official register of `country`."""
    import csv
    _what, url, _licence = OFFICIAL_MUNICIPALITIES[country]
    found: list[tuple[str, int]] = []
    if country == "NL":
        start = 0
        while True:
            page = json.loads(fetch(f"{url}&count=1000&startIndex={start}", f"official/NL-{start}.json"))
            names = [feature["properties"]["woonplaats"] for feature in page.get("features", [])]
            found += [(name, 0) for name in names]
            if len(names) < 1000:
                return found
            start += 1000
    if country == "EE":
        # Settlement units in the shapefile's attribute table (dBASE, cp1257): "Andineeme küla".
        import struct

        with zipfile.ZipFile(io.BytesIO(fetch(url, "official/EE.zip"))) as archive:
            data = archive.read("asustusyksus.dbf")
        records, header, size = struct.unpack("<IHH", data[4:12])
        fields, at = [], 32
        while data[at] != 0x0D:
            fields.append((data[at:at + 11].split(b"\0")[0].decode("ascii"), data[at + 16]))
            at += 32
        for index in range(records):
            row, offset = data[header + index * size + 1:header + (index + 1) * size], 0
            values = {}
            for name, length in fields:
                values[name] = row[offset:offset + length].decode("cp1257").strip()
                offset += length
            name = re.sub(r"\s+(küla|alevik|alev|linn|vallasisene linn)$", "", values["ANIMI"])
            found.append((name, 0))
        return found
    body = fetch(url, f"official/{country}" + (".xlsx" if url.split("?")[0].endswith(".xlsx") else (".json" if country == "DK" else ".csv")))
    if country == "CZ":
        for row in csv.DictReader(io.StringIO(body.decode("utf-8"))):
            found.append((row["text"], 0))
    elif country == "DK":
        variable = next(v for v in json.loads(body)["variables"] if v["id"] == "BYER")
        for value in variable["values"]:
            # "101-01100 København (del af Hovedstadsområdet)" -> "København"; rural districts,
            # municipalities and regions are no locality.
            name = re.sub(r"^[\d-]+\s+", "", value["text"])
            name = re.sub(r"\s*\(.*\)$", "", name).strip()
            if name and not re.search(r"Landdistrikter|Kommune|område|Uden fast|Region", name):
                found.append((name, 0))
    elif country == "FR":
        for row in csv.DictReader(io.StringIO(body.decode("utf-8"))):
            if row["TYPECOM"] == "COM":
                found.append((row["LIBELLE"], 0))
    elif country == "IT":
        rows = list(csv.reader(io.StringIO(body.decode("latin-1")), delimiter=";"))
        for row in rows[1:]:
            if len(row) > 7:
                found += [(row[6], 0)] + [(name, 0) for name in row[7].split("/") if name.strip()]
    elif country == "AT":
        for row in csv.reader(io.StringIO(body.decode("utf-8-sig", "replace")), delimiter=";"):
            if len(row) > 1 and row[0].isdigit():
                found.append((row[1], 0))
    else:
        import openpyxl
        book = openpyxl.load_workbook(io.BytesIO(body), read_only=True)
        if country == "DE":
            for row in book[book.sheetnames[1]].iter_rows(values_only=True):
                if row[0] == "60" and row[7]:
                    found.append((str(row[7]).split(",")[0], int(row[9] or 0) if str(row[9] or "").isdigit() else 0))
        else:
            for row in book[book.sheetnames[0]].iter_rows(min_row=3, values_only=True):
                for name in str(row[4] or "").split("/"):
                    # "Coruña, A" -> "A Coruña"
                    head, _, article = name.partition(", ")
                    found.append((f"{article} {head}" if article else name, 0))
    return [(name, people) for name, people in found if name.strip()]


NATIVE_LANGUAGES = {
    "AT": ("de",), "BE": ("nl", "fr", "de"), "HR": ("hr",), "CY": ("el", "tr"), "CZ": ("cs",), "DK": ("da",), "EE": ("et",),
    "FI": ("fi", "sv"), "FR": ("fr",), "DE": ("de",), "GR": ("el",), "HU": ("hu",), "IE": ("ga", "en"), "IT": ("it",),
    "LV": ("lv",), "LT": ("lt",), "LU": ("lb", "fr", "de"), "MT": ("mt", "en"), "NL": ("nl",), "PT": ("pt",), "RO": ("ro",),
    "SK": ("sk",), "SI": ("sl",), "ES": ("es", "ca", "gl", "eu"), "SE": ("sv",), "BG": ("bg",),
}


def build_localities() -> None:
    """Populated places of the other EU countries (GeoNames cities500: over 500 inhabitants or
    a seat of an administrative unit), with their Polish names (Monachium, Akwizgran)."""
    entry = {"country": "UE", "what": "miejscowości UE (GeoNames cities500 i urzędowe rejestry gmin i miejscowości FR, IT, DE, AT, ES, CZ, NL, DK, EE) oraz główne miasta świata (cities15000), z nazwami polskimi", "url": "https://download.geonames.org/export/dump/", "registers": {code: {"what": what, "url": url, "licence": licence} for code, (what, url, licence) in OFFICIAL_MUNICIPALITIES.items()}, "licence": "CC BY 4.0 (GeoNames)"}
    try:
        places: dict[str, list] = {}
        with zipfile.ZipFile(io.BytesIO(fetch("https://download.geonames.org/export/dump/cities500.zip", "geo/cities500.zip"))) as archive:
            text = archive.read("cities500.txt").decode("utf-8")
        ids: dict[str, tuple[str, int]] = {}
        for line in text.splitlines():
            f = line.split("\t")
            country, population = f[8], int(f[14] or 0)
            if country not in EU or country == "PL" or not f[7].startswith("PPL"):
                continue
            ids[f[0]] = (country, population)
            for name in {f[1], f[2]}:
                key = clean(name)
                if len(key) >= 2:
                    old = places.get(key)
                    if not old or old[1] < population:
                        places[key] = [country, population]
        polish = native = 0
        for country in EU:
            if country == "PL":
                continue
            with zipfile.ZipFile(io.BytesIO(fetch(f"https://download.geonames.org/export/dump/alternatenames/{country}.zip", f"geo/alt-{country}.zip"))) as archive:
                member = next(m for m in archive.namelist() if m.endswith(f"{country}.txt"))
                for line in archive.read(member).decode("utf-8").splitlines():
                    f = line.split("\t")
                    # The native name too ("Praha", "Roma"): GeoNames often keeps the English one.
                    if len(f) > 3 and f[1] in ids and f[2] in NATIVE_LANGUAGES.get(country, ()) and f[2] != "pl":
                        key = clean(f[3])
                        if len(key) >= 3 and not re.search(r"[\u0370-\u03ff\u0400-\u04ff]", key) and (key not in places or places[key][1] < ids[f[1]][1]):
                            places[key] = list(ids[f[1]])
                            native += 1
                        continue
                    if len(f) > 3 and f[2] == "pl" and f[1] in ids:
                        key = clean(f[3])
                        country_code, population = ids[f[1]]
                        if len(key) >= 2 and (key not in places or places[key][1] < population):
                            places[key] = [country_code, population]
                            polish += 1
        # Main cities outside the EU (over 15 000 inhabitants, GeoNames cities15000): Lwów,
        # Moskwa, Londyn. Polish names from GeoNames for the countries Polish files name most.
        world_ids: dict[str, tuple[str, int]] = {}
        with zipfile.ZipFile(io.BytesIO(fetch("https://download.geonames.org/export/dump/cities15000.zip", "geo/cities15000.zip"))) as archive:
            text = archive.read("cities15000.txt").decode("utf-8")
        for line in text.splitlines():
            f = line.split("\t")
            country, population = f[8], int(f[14] or 0)
            if country in EU or not f[7].startswith("PPL"):
                continue
            world_ids[f[0]] = (country, population)
            names = {f[1], f[2]} | {a for a in f[3].split(",") if re.search(r"[ąćęłńóśźż]", a, re.I)}
            for name in names:
                key = clean(name)
                if len(key) >= 3 and re.fullmatch(r"[a-ząćęłńóśźżäöüéèáíúâêôçñ' .-]+", key) and (key not in places or places[key][1] < population):
                    places[key] = [country, population]
        for country in OUTSIDE_EU:
            with zipfile.ZipFile(io.BytesIO(fetch(f"https://download.geonames.org/export/dump/alternatenames/{country}.zip", f"geo/alt-{country}.zip"))) as archive:
                member = next(m for m in archive.namelist() if m.endswith(f"{country}.txt"))
                for line in archive.read(member).decode("utf-8").splitlines():
                    f = line.split("\t")
                    if len(f) > 3 and f[2] == "pl" and f[1] in world_ids:
                        key = clean(f[3])
                        country_code, population = world_ids[f[1]]
                        if len(key) >= 3 and (key not in places or places[key][1] < population):
                            places[key] = [country_code, population]
                            polish += 1
        # Official registers fill in the small municipalities. A name that is also a Polish
        # locality (TERYT) is left out unless the foreign place is a city of 100 000 or more
        # (Berlin, Kolonia): "zamieszkały w Lipnie" must not make a person Czech.
        import unicodedata

        def folded(name: str) -> str:
            return "".join(c for c in unicodedata.normalize("NFKD", name.replace("ł", "l")) if not unicodedata.combining(c))

        polish_places = {line.split("\t", 1)[0] for line in (Path(__file__).parent / "localities_teryt.tsv").read_text(encoding="utf-8").splitlines()}
        for key in [k for k, (_c, people) in places.items() if people < 100000 and folded(k) in polish_places]:
            del places[key]
        official: dict[str, int] = {}
        for country in OFFICIAL_MUNICIPALITIES:
            added = 0
            for name, people in official_municipalities(country):
                key = clean(name)
                if len(key) < 3 or folded(key) in polish_places:
                    continue
                if key not in places:
                    places[key] = [country, people]
                    added += 1
                elif places[key][0] == country and places[key][1] < people:
                    places[key][1] = people
            official[country] = added
        with open(OUT / "localities_eu.tsv", "w", encoding="utf-8", newline="\n") as out:
            for key in sorted(places, key=lambda n: n.encode("utf-8")):
                out.write(f"{key}\t{places[key][0]}\t{places[key][1]}\n")
        entry.update(places=len(places), polish_names=polish, native_names=native, official_registers=official)
    except Exception as error:  # noqa: BLE001
        entry["error"] = f"{type(error).__name__}: {error}"[:300]
    REPORT.append(entry)
    print(json.dumps(entry, ensure_ascii=False), flush=True)


def main() -> None:
    for run in SOURCES:
        run()
    estonia()
    rwanda()
    OUT.mkdir(parents=True, exist_ok=True)
    build_localities()
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "given_names_eu.tsv", "w", encoding="utf-8", newline="\n") as out:
        for name in sorted(GIVEN, key=lambda n: n.encode("utf-8")):
            men, women = GIVEN[name]
            out.write(f"{name}\t{men}\t{women}\n")
    with open(OUT / "given_names_eu_by_country.tsv", "w", encoding="utf-8", newline="\n") as out:
        # Key "name:cc", byte-sorted: searched like the other bases (surname_base.SurnameBase).
        # Rwanda counts persons one by one (Wikidata), so a single bearer is kept there; a Wikidata
        # given name has no count and is kept for its language's country.
        rows = {f"{name}:{country.lower()}": counts for (name, country), counts in GIVEN_BY_COUNTRY.items()
                if sum(counts) >= (1 if country == "RW" or (name, country) in WIKIDATA_PAIRS else 5)}
        for key in sorted(rows, key=lambda k: k.encode("utf-8")):
            men, women = rows[key]
            out.write(f"{key}\t{men}\t{women}\n")
    with open(OUT / "surnames_eu.tsv", "w", encoding="utf-8", newline="\n") as out:
        for name in sorted(SURNAME, key=lambda n: n.encode("utf-8")):
            men, women = SURNAME[name]
            out.write(f"{name}\t{men}\t{women}\n")
    (OUT / "eu_name_sources.json").write_text(json.dumps(REPORT, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("given", len(GIVEN), "surnames", len(SURNAME))


if __name__ == "__main__":
    main()
