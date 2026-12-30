"""Trudne strony akt (zmyślone dane) z wzorcowym tekstem: ocr/fixtures/ocr-trudne.pdf i .json. Czcionki Liberation (Linux)."""
import io, json, math, sys
from pathlib import Path
import numpy as np
import pymupdf
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(__file__).resolve().parents[3] / "ocr" / "fixtures"
W, H = 1654, 2339  # A4, 200 dpi
rng = np.random.default_rng(11)


def font(name, size):
    return ImageFont.truetype(f"/usr/share/fonts/truetype/liberation/Liberation{name}.ttf", size)


def page(text, name="Serif-Regular", size=31, step=1.6, top=150):
    image = Image.new("RGB", (W, H), "white")
    draw, y = ImageDraw.Draw(image), top
    for line in text.split("\n"):
        s = size
        while draw.textlength(line, font=font(name, s)) > W - 280:
            s -= 1
        draw.text((140, y), line, font=font(name, s), fill=(22, 22, 22))
        y += int(size * step)
    return image


def noise(image, sigma):
    a = np.asarray(image, float)
    return Image.fromarray(np.clip(a + rng.normal(0, sigma, a.shape[:2])[..., None], 0, 255).astype("uint8"))


def stamp(image, colour, at, lines, angle=-7):
    layer = Image.new("RGBA", (620, 260), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    draw.rectangle((4, 4, 615, 255), outline=colour, width=6)
    for index, line in enumerate(lines):
        draw.text((36, 24 + index * 54), line, font=font("Sans-Bold", 36), fill=colour)
    layer = layer.rotate(angle, expand=True, resample=Image.BICUBIC)
    # Tusz przyciemnia druk, nie zakrywa go.
    under = image.crop((at[0], at[1], at[0] + layer.width, at[1] + layer.height))
    ink = Image.new("RGB", layer.size, "white")
    ink.paste(layer, mask=layer.split()[3])
    image.paste(Image.fromarray(np.minimum(np.asarray(under), np.asarray(ink))), at)
    return image


def copy(image, fade, specks):
    """Kserokopia kserokopii: blady druk, kropki, szare tło."""
    a = np.asarray(image.convert("L").filter(ImageFilter.GaussianBlur(0.9)), float)
    a = a * (1 - fade) + 238 * fade + rng.normal(0, 7, a.shape)
    a[rng.random(a.shape) < specks] = 60
    return Image.fromarray(np.clip(a, 0, 255).astype("uint8")).convert("RGB")


def photo(image):
    """Zdjęcie telefonem: perspektywa, cień z boku, nieostrość."""
    corners = [(60, 90), (W - 20, 20), (W - 90, H - 40), (20, H - 110)]
    rows = []
    for (x, y), (u, v) in zip(corners, [(0, 0), (W, 0), (W, H), (0, H)]):
        rows += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
    target = [value for pair in [(0, 0), (W, 0), (W, H), (0, H)] for value in pair]
    image = image.transform((W, H), Image.PERSPECTIVE, np.linalg.solve(np.array(rows, float), np.array(target, float)), Image.BICUBIC, fillcolor=(120, 112, 100))
    shade = np.linspace(1.0, 0.55, W)[None, :, None]
    return noise(Image.fromarray((np.asarray(image.filter(ImageFilter.GaussianBlur(0.8)), float) * shade).astype("uint8")), 6)


def invoice():
    rows = [("Lp.", "Nazwa usługi", "Ilość", "Cena netto", "Wartość"), ("1", "Docieplenie ściany północnej", "124,5", "186,40", "23 206,80"),
            ("2", "Wymiana rynien i rur spustowych", "38", "97,25", "3 695,50"), ("3", "Tynk żywiczny, kolor jasnożółty", "124,5", "64,90", "8 080,05"),
            ("4", "Wywóz gruzu, kontener 7 m3", "3", "1 150,00", "3 450,00"), ("5", "Rusztowanie: montaż i dzierżawa", "1", "5 870,00", "5 870,00")]
    head = "FAKTURA VAT nr FV/2025/08/0173\nData wystawienia: 29.08.2025\nSprzedawca: Usługi Budowlane Zbąszyń, NIP 0000000000\nNabywca: Wspólnota Mieszkaniowa Źródlana 6\nRachunek: 00 1111 2222 3333 4444 5555 6666"
    image = page(head, "Sans-Regular", 30)
    draw, xs, y = ImageDraw.Draw(image), [140, 215, 900, 1060, 1285, 1510], 470
    for row in rows:
        for x, cell in zip(xs, row):
            draw.text((x + 12, y + 14), cell, font=font("Sans-Regular", 27), fill=(22, 22, 22))
        draw.rectangle((xs[0], y, xs[-1], y + 62), outline=(60, 60, 60), width=2)
        for x in xs[1:-1]:
            draw.line((x, y, x, y + 62), fill=(60, 60, 60), width=2)
        y += 62
    foot = "Razem netto: 44 302,35 zł, VAT 8%: 3 544,19 zł, do zapłaty: 47 846,54 zł"
    draw.text((140, y + 40), foot, font=font("Sans-Bold", 30), fill=(22, 22, 22))
    return image, "\n".join([head, *(" ".join(row) for row in rows), foot])


LETTER = """Sygn. akt I C 2087/25
Wrocław, dnia 19 listopada 2025 r.
Pełnomocnik pozwanej: radca prawny Świętosława Łukaszczyk-Żak
ODPOWIEDŹ NA POZEW
Działając w imieniu pozwanej, której pełnomocnictwo załączam, wnoszę o:
1) oddalenie powództwa w całości;
2) zasądzenie od powoda zwrotu kosztów procesu według norm przepisanych;
3) dopuszczenie dowodu z zeznań świadka Józefa Ćwiąkały na okoliczność treści ustnych ustaleń.
Pozwana kwestionuje roszczenie co do zasady i co do wysokości. Kwota 63 918,27 zł nie znajduje
oparcia w załączonych rachunkach, których suma wynosi 41 206,95 zł. Pismo z 7 lipca 2025 r.,
nadane przesyłką poleconą nr 00759007734, wróciło z adnotacją „adresat wyprowadził się”.
Zarzut przedawnienia opieram na art. 118 k.c.; termin upłynął 31 grudnia 2024 r.
Niezależnie od powyższego powód nie wykazał, żeby doręczył wezwanie do usunięcia wad."""
SMALL = """Ogólne warunki ubezpieczenia mieszkań. § 14. 1. Ubezpieczyciel nie odpowiada za szkody powstałe wskutek działań wojennych,
stanu wyjątkowego, strajków, zamieszek ani wskutek skażenia promieniotwórczego, chyba że umowa stanowi inaczej.
2. Odpowiedzialność za kradzież z włamaniem zachodzi, jeżeli drzwi zewnętrzne były zamknięte na co najmniej dwa zamki wielozastawkowe.
3. Ubezpieczający obowiązany jest zawiadomić Ubezpieczyciela o wypadku niezwłocznie, nie później niż w ciągu 5 dni od jego zajścia.
4. W razie naruszenia z winy umyślnej lub rażącego niedbalstwa obowiązku z ust. 3 świadczenie może być odpowiednio zmniejszone.
§ 15. 1. Wysokość szkody ustala się według cen z dnia powstania szkody, z uwzględnieniem stopnia zużycia, lecz nie więcej niż 70%.
2. Franszyza redukcyjna wynosi 350 zł, a dla szkód wodociągowych 500 zł w odniesieniu do jednego zdarzenia.
3. Świadczenie wypłaca się w terminie 30 dni; część bezsporną – w terminie, o którym mowa w ust. 2 § 11."""


def save(pages, name):
    document = pymupdf.open()
    for _, image, _ in pages:
        buffer = io.BytesIO()
        image.save(buffer, "JPEG", quality=62)
        document.new_page(width=595, height=842).insert_image(pymupdf.Rect(0, 0, 595, 842), stream=buffer.getvalue())
    document.save(OUT / f"{name}.pdf", deflate=True, no_new_id=True)
    (OUT / f"{name}.json").write_text(json.dumps([{"name": n, "text": t} for n, _, t in pages], ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


table, table_text = invoice()
STAMP = ["WPŁYNĘŁO", "Biuro Podawcze", "24. LIS. 2025"]
save([
    ("niebieska pieczęć na tekście", noise(stamp(page(LETTER), (40, 60, 190), (800, 560), STAMP), 5), LETTER + "\n" + "\n".join(STAMP)),
    ("tabela faktury", noise(table, 5), table_text),
    ("blada kserokopia z kropkami", copy(page(LETTER), 0.45, 0.0012), LETTER),
    ("skos 2,5 stopnia", noise(page(LETTER, "Mono-Regular", 27), 5).rotate(2.5, fillcolor=(250, 250, 250), resample=Image.BICUBIC), LETTER),
    ("drobny druk", noise(page(SMALL, "Sans-Regular", 21, 1.7), 5), SMALL),
    ("zdjęcie telefonem", photo(page(LETTER)), LETTER),
    ("pusta strona", noise(Image.new("RGB", (W, H), (248, 248, 246)), 4), ""),
], "ocr-trudne")
