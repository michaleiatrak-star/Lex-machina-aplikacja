import { describe, expect, it } from "vitest";
import { runText } from "./CaseLawLibrarySection";

const run = (error: string) => ({ at: "2026-12-03T21:45:00.000Z", requests: 3, stored: 0, duplicates: 0, error });

// User 2026-12-03: TK, KIO, SN and EUREKA showed only "brak połączenia ze źródłem"; the runtime's
// diagnosis (0.2.22) was cut off by this line.
describe("błąd przebiegu bazy orzeczeń", () => {
  it("zachowuje diagnozę połączenia i przyczynę", () => {
    const text = runText(run("fetch failed (UND_ERR_SOCKET) · diagnoza ipo.trybunal.gov.pl: DNS, TCP i TLS działają — źródło zrywa zapytania (przeciążenie albo blokada zapytań automatycznych)"));
    expect(text).toContain("brak połączenia ze źródłem (UND_ERR_SOCKET) · diagnoza ipo.trybunal.gov.pl: DNS, TCP i TLS działają");
  });

  it("bez diagnozy jak dotąd", () => {
    expect(runText(run("fetch failed (ECONNRESET)"))).toMatch(/błąd: brak połączenia ze źródłem \(ECONNRESET\)$/u);
    expect(runText(run("HTTP_500 https://api.sejm.gov.pl/sejm/term8/processes/963"))).toMatch(/błąd: HTTP_500 https:/u);
  });
});
