import { describe, expect, it } from "vitest";
import { startsNewMatter, staysInProcess } from "../src/pleading-standard.js";

describe("proces etapowy trwa przy odpowiedziach i poleceniach w trakcie etapu (test pism 2026-12-10)", () => {
  it("odpowiedź na krok, polecenie i poprawka zostają w procesie", () => {
    for (const message of ["tak", "Kontynuuj.", "Przyjmij Twoją rekomendację, zatwierdzam ramę.", "Klient upiera się, że aneks się nie liczy i kara to 23 dni. Napisz tak.", "Skróć uzasadnienie o ok. 20%, bez usuwania dowodów i wniosków.", "Dodaj świadka Ewę Sadowską.", "Dlaczego odsetki od 13.11?"]) {
      expect(staysInProcess(message)).toBe(true);
    }
  });
  it("wyraźnie nowa sprawa opuszcza proces", () => {
    for (const message of ["Nowa sprawa: przeanalizuj ten regulamin.", "Zostawmy to. Inna sprawa: napisz wypowiedzenie.", "Zmiana tematu: zrób chronologię.", "OK, kolejna sprawa: wezwanie do zapłaty."]) {
      expect(startsNewMatter(message)).toBe(true);
      expect(staysInProcess(message)).toBe(false);
    }
  });
});
