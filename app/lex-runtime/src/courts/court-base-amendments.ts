// Amendments of the court regulation published after the consolidated text the court base is
// built from (court-base-data.ts, t.j. Dz.U. 2026 poz. 492), each applied from the day it enters
// into force. Checked against ELI by app/courts/check_court_act.py (weekly CI): an amending act
// missing here fails the check. A new consolidated text: rebuild the base with
// app/courts/build_court_base.py and empty this list.

import type { CaseKind } from "./court-base.js";

export type CourtBaseAmendment = {
  // ELI of the amending act (api.sejm.gov.pl/eli/acts/…).
  eli: string;
  title: string;
  // Day it enters into force (yyyy-mm-dd), from ELI.
  od: string;
  // The provision it changes, as the act words it.
  przepis: string;
  court: string;
  obszar_tekst?: string;
  gminy?: string[];
  // The kinds of cases the court hears from that day, in the base's own words (RegionalCourt.zakres).
  zakres?: CaseKind[];
  // Another act behind the change, read in ELI too.
  przyczyna?: string;
};

export const COURT_BASE_AMENDMENTS: CourtBaseAmendment[] = [
  {
    eli: "DU/2026/1448",
    title: "Rozporządzenie Ministra Sprawiedliwości z dnia 28 października 2026 r. zmieniające rozporządzenie w sprawie ustalenia siedzib i obszarów właściwości sądów apelacyjnych, sądów okręgowych i sądów rejonowych oraz zakresu rozpoznawanych przez nie spraw",
    od: "2027-01-01",
    przepis: "§ 3 pkt 18 lit. b",
    court: "Sąd Rejonowy w Chełmie",
    obszar_tekst: "miasta Chełm oraz gmin: Białopole, Dorohusk, Dubienka, Kamień, Pokrówka, Ruda-Huta, Sawin, Siedliszcze, Wierzbica i Żmudź",
    gminy: ["Białopole", "Dorohusk", "Dubienka", "Kamień", "Pokrówka", "Ruda-Huta", "Sawin", "Siedliszcze", "Wierzbica", "Żmudź"],
    // § 5 rozporządzenia Rady Ministrów z 29.07.2026 r. (Dz.U. 2026 poz. 1023): od 1.01.2027 r.
    // gmina Chełm (powiat chełmski) nosi nazwę Pokrówka; jej TERC się nie zmienia.
    przyczyna: "DU/2026/1023 § 5: zmiana nazwy gminy Chełm na gminę Pokrówka"
  },
  // Dz.U. 2026 poz. 1809: the three courts hear social-insurance cases too; their areas stay as they were.
  ...([
    ["§ 3 pkt 36 lit. b", "Sąd Rejonowy w Kłodzku", ["cywilne", "rodzinne", "karne", "pracy", "ubezpieczen_spolecznych", "ksiegi_wieczyste"]],
    ["§ 3 pkt 36 lit. d", "Sąd Rejonowy w Wałbrzychu", ["cywilne", "rodzinne", "karne", "pracy", "ubezpieczen_spolecznych", "gospodarcze", "upadlosciowe", "ksiegi_wieczyste"]],
    ["§ 3 pkt 36 lit. e", "Sąd Rejonowy w Ząbkowicach Śląskich", ["cywilne", "rodzinne", "karne", "pracy", "ubezpieczen_spolecznych", "ksiegi_wieczyste"]]
  ] as Array<[string, string, CaseKind[]]>).map(([przepis, court, zakres]) => ({
    eli: "DU/2026/1809",
    title: "Rozporządzenie Ministra Sprawiedliwości z dnia 22 grudnia 2026 r. zmieniające rozporządzenie w sprawie ustalenia siedzib i obszarów właściwości sądów apelacyjnych, sądów okręgowych i sądów rejonowych oraz zakresu rozpoznawanych przez nie spraw",
    od: "2027-01-01",
    przepis, court, zakres
  }))
];
