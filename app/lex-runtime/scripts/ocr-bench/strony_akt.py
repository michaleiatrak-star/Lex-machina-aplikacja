"""Zmyślone strony akt sądowych (4 rodzaje, dobry i słaby skan) z wzorcowym tekstem: akta.pdf, wzor.json w bieżącym katalogu."""
import json,random,numpy as np,glob,io
from PIL import Image,ImageDraw,ImageFont,ImageFilter
F="/usr/share/fonts/truetype/liberation/Liberation"
def font(n,s): return ImageFont.truetype(F+n+".ttf",s)
D={
"pozew":("Serif-Regular",46,"""Gdańsk, dnia 14 września 2026 r.
Sąd Rejonowy Gdańsk-Południe w Gdańsku
I Wydział Cywilny
Powód: Żaneta Brzęczyszczykiewicz-Łąk, zam. ul. Świętokrzyska 17/3, 80-180 Gdańsk
Pozwany: Źródło Usług Sp. z o.o. z siedzibą w Pruszczu Gdańskim, KRS 0000999888
Wartość przedmiotu sporu: 18 742,35 zł
POZEW O ZAPŁATĘ
Działając w imieniu własnym, wnoszę o zasądzenie od pozwanego na rzecz powoda kwoty 18 742,35 zł
(słownie: osiemnaście tysięcy siedemset czterdzieści dwa złote 35/100) wraz z odsetkami ustawowymi
za opóźnienie liczonymi od dnia 3 marca 2025 r. do dnia zapłaty oraz zwrotu kosztów procesu.
Na podstawie art. 187 § 1 pkt 3 k.p.c. oświadczam, że strony podjęły próbę pozasądowego
rozwiązania sporu, jednak pozwany nie odpowiedział na wezwanie z 21 maja 2025 r.
UZASADNIENIE
Strony zawarły w dniu 5 stycznia 2024 r. umowę o roboty budowlane, na mocy której pozwany
zobowiązał się wykonać ocieplenie ścian zewnętrznych budynku mieszkalnego powódki. Prace
rozpoczęto z opóźnieniem, a następnie przerwano bez podania przyczyny. Powódka uiściła zaliczkę
w wysokości 18 000,00 zł, której pozwany – mimo odstąpienia od umowy – nie zwrócił.
Dowód: umowa z 5.01.2024 r., potwierdzenie przelewu nr 2024/01/0157, wezwanie do zapłaty.
Zgodnie z art. 494 § 1 k.c. strona, która odstępuje od umowy wzajemnej, obowiązana jest zwrócić
drugiej stronie wszystko, co otrzymała od niej na mocy umowy; może ponadto żądać naprawienia szkody
wynikłej z niewykonania zobowiązania. Mając powyższe na uwadze, powództwo jest w pełni zasadne."""),
"wyrok":("Serif-Regular",48,"""Sygn. akt II Ca 4417/25
WYROK
W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ
Dnia 9 października 2025 r.
Sąd Okręgowy w Łodzi, III Wydział Cywilny Odwoławczy w składzie następującym:
Przewodniczący: Sędzia SO Wacław Gżegżółka
Protokolant: st. sekr. sąd. Kinga Pędziwiatr
po rozpoznaniu w dniu 25 września 2025 r. na rozprawie sprawy z powództwa Jędrzeja Śliwińskiego
przeciwko Towarzystwu Ubezpieczeń „Tarcza” Spółce Akcyjnej w Łodzi o zadośćuczynienie,
na skutek apelacji pozwanego od wyroku Sądu Rejonowego z dnia 11 kwietnia 2025 r.
1. zmienia zaskarżony wyrok w punkcie 1 (pierwszym) w ten sposób, że zasądzoną kwotę 50 000 zł
obniża do kwoty 35 500 (trzydzieści pięć tysięcy pięćset) złotych;
2. oddala apelację w pozostałym zakresie;
3. znosi wzajemnie między stronami koszty postępowania apelacyjnego;
4. nakazuje pobrać od pozwanego na rzecz Skarbu Państwa 1 275,00 zł tytułem nieuiszczonych opłat.
Zadośćuczynienie, o którym mowa w art. 445 § 1 k.c., ma charakter kompensacyjny. Jego wysokość
powinna uwzględniać stopień i czas trwania cierpień fizycznych i psychicznych, nieodwracalność
następstw, wiek poszkodowanego oraz jego dotychczasową aktywność życiową i zawodową."""),
"protokol":("Mono-Regular",38,"""PROTOKÓŁ ROZPRAWY GŁÓWNEJ
Sygnatura akt: VII K 1093/24          Dnia 17 lutego 2025 r.
Rozprawę rozpoczęto o godz. 9:15, zakończono o godz. 11:40.
Świadek Bożena Wróżyńska, lat 47, zawód: księgowa, niekarana
za fałszywe zeznania, w stosunku do oskarżonego obca, zeznaje:
"W dniu 6 grudnia 2023 r. około godziny 18:30 wracałam z pracy
ulicą Żwirki i Wigury. Zobaczyłam mężczyznę, który szarpał się
z drugim mężczyzną przy samochodzie marki Škoda. Nie widziałam,
żeby ktokolwiek trzymał nóż. Usłyszałam krzyk: oddaj pieniądze."
Na pytanie obrońcy świadek odpowiada:
"Stałam w odległości może piętnastu metrów. Było ciemno,
ale latarnia świeciła. Okularów nie noszę."
Przewodniczący ujawnia protokół przesłuchania świadka z k. 34-36.
Świadek: "Podtrzymuję te zeznania, tak było. Wcześniej lepiej
pamiętałam szczegóły, minęło już przecież ponad czternaście miesięcy."
Sąd postanowił: odroczyć rozprawę do dnia 24 kwietnia 2025 r.,
godz. 10:00, sala nr 218, o czym obecnych zawiadomiono."""),
"umowa":("Sans-Regular",36,"""UMOWA NAJMU LOKALU MIESZKALNEGO NR 7/2025
§ 1. Wynajmujący oświadcza, że jest właścicielem lokalu nr 12 położonego przy ul. Łąkowej 8 w Białymstoku,
o powierzchni użytkowej 54,30 m2, dla którego Sąd Rejonowy prowadzi księgę wieczystą BI1B/00123456/7.
§ 2. 1. Najemca zobowiązuje się płacić czynsz w wysokości 2 350,00 zł miesięcznie, z góry, do 10. dnia miesiąca.
2. Oprócz czynszu Najemca ponosi opłaty za energię elektryczną, gaz, wodę i odprowadzanie ścieków.
§ 3. 1. Najemca wpłaca kaucję w kwocie 4 700,00 zł, która zabezpiecza należności z tytułu najmu.
2. Kaucja podlega zwrotowi w ciągu miesiąca od dnia opróżnienia lokalu, po potrąceniu należności Wynajmującego.
§ 4. Umowa zostaje zawarta na czas oznaczony od 1 lutego 2025 r. do 31 stycznia 2027 r.
§ 5. Najemca nie może bez zgody Wynajmującego oddać lokalu do bezpłatnego używania ani go podnająć.
§ 6. Wynajmujący może wypowiedzieć umowę, jeżeli Najemca dopuszcza się zwłoki z zapłatą czynszu
za co najmniej trzy pełne okresy płatności, mimo uprzedzenia na piśmie i wyznaczenia dodatkowego,
miesięcznego terminu do zapłaty zaległych i bieżących należności.
§ 7. Zmiany umowy wymagają formy pisemnej pod rygorem nieważności.
§ 8. Umowę sporządzono w dwóch jednobrzmiących egzemplarzach, po jednym dla każdej ze stron."""),
}
def page(fn,size,text):
    im=Image.new("L",(2480,3508),255); d=ImageDraw.Draw(im); y=230; f=font(fn,size)
    for l in text.split("\n"):
        s=size
        while d.textlength(l,font=font(fn,s))>2060: s-=1
        d.text((210,y),l,font=font(fn,s),fill=20); y+=int(size*(1.62 if len(text)<1700 else 1.5))
    return im
rng=np.random.default_rng(7)
def scan(im,dpi,ang,noise,blur,q,fade=0):
    im=im.rotate(ang,fillcolor=250,resample=Image.BICUBIC); w=int(8.27*dpi); im=im.resize((w,int(w*3508/2480)),Image.LANCZOS)
    if blur: im=im.filter(ImageFilter.GaussianBlur(blur))
    a=np.asarray(im,float); a=a*(1-fade)+fade*255; a+=rng.normal(0,noise,a.shape)+np.linspace(0,-14,a.shape[1])[None,:]
    b=io.BytesIO(); Image.fromarray(np.clip(a,0,255).astype("uint8")).save(b,"JPEG",quality=q); b.seek(0); return Image.open(b).convert("RGB")
P=[]; T=[]
for n,(fn,s,t) in D.items():
    P.append(scan(page(fn,s,t),200,0.4,5,0.4,75)); T.append((n+" dobry",t))
for n,(fn,s,t) in D.items():
    P.append(scan(page(fn,s,t),150,-0.9,11,0.7,45,0.25)); T.append((n+" slaby",t))
import pymupdf
doc=pymupdf.open()
for p in P:
    b=io.BytesIO(); p.save(b,"JPEG",quality=90); doc.new_page(width=595,height=842).insert_image(pymupdf.Rect(0,0,595,842),stream=b.getvalue())
doc.save("akta.pdf")
json.dump(T,open("wzor.json","w"),ensure_ascii=False)
