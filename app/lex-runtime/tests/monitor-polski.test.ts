import { beforeEach, describe, expect, it } from "vitest";
import { MonitorPolski, clearMonitorTexts, interestKind, monitorEli } from "../src/monitor-polski.js";
import { sourcedRates } from "../src/unsourced-figures.js";

const title = (tail: string) => `Obwieszczenie Ministra w sprawie wysokości odsetek ustawowych${tail}`;
const ITEMS = [
  { ELI: "MP/2025/1257", announcementDate: "2025-12-11", title: title(" za opóźnienie w transakcjach handlowych") },
  { ELI: "MP/2025/685", announcementDate: "2025-07-22", title: title(" za opóźnienie") },
  { ELI: "MP/2025/602", announcementDate: "2025-06-20", title: title(" za opóźnienie w transakcjach handlowych") },
  { ELI: "MP/2024/1106", announcementDate: "2024-12-18", title: title(" za opóźnienie w transakcjach handlowych") },
  { ELI: "MP/2024/546", announcementDate: "2024-06-27", title: title(" za opóźnienie w transakcjach handlowych") }
];

describe("Monitor Polski", () => {
  beforeEach(clearMonitorTexts);

  it("names an item of Monitor Polski, never the same position of Dziennik Ustaw", () => {
    expect(monitorEli("M.P. 2025 poz. 602")).toBe("MP/2025/602");
    expect(monitorEli("M.P. z 2025 r. poz. 602")).toBe("MP/2025/602");
    expect(monitorEli("MP/2025/602")).toBe("MP/2025/602");
    for (const other of ["Dz.U. 2025 poz. 602", "DU/2025/602", "KC", "KMP 2025 poz. 602"]) expect(monitorEli(other)).toBeNull();
  });

  it("tells the three kinds of statutory interest apart and leaves a statute to the act check", () => {
    expect(interestKind("odsetki ustawowe za opóźnienie w transakcjach handlowych")).toBe("COMMERCIAL");
    expect(interestKind("odsetki ustawowe za opóźnienie")).toBe("DELAY");
    expect(interestKind("wysokość odsetek ustawowych")).toBe("CAPITAL");
    expect(interestKind("ustawa o terminach zapłaty (odsetki ustawowe)")).toBeNull();
    expect(interestKind("KC")).toBeNull();
  });

  it("reads every announcement from the one in force on the first day of interest", async () => {
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      if (url.includes("/search?")) return Response.json({ items: ITEMS });
      if (url.endsWith("/text.pdf")) return new Response(new TextEncoder().encode(url));
      return Response.json(ITEMS.find((item) => url.endsWith(item.ELI)));
    };
    const pdf = { extract: async (data: Uint8Array) => ({ text: `tekst ${new TextDecoder().decode(data)}` }) };
    const { items, earlier } = await new MonitorPolski(fetcher, pdf).interest("COMMERCIAL", "2025-06-17");
    expect(items.map((item) => item.reference)).toEqual(["M.P. 2024 poz. 1106", "M.P. 2025 poz. 602", "M.P. 2025 poz. 1257"]);
    expect(earlier).toBe(false);
    expect(asked.some((url) => url.includes("MP/2025/685") || url.includes("MP/2024/546"))).toBe(false);
    expect((await new MonitorPolski(fetcher, pdf).interest("COMMERCIAL", "2020-01-01")).earlier).toBe(true);
  });
});

describe("sourcedRates", () => {
  it("counts the compensation in euro by the rate a source gave", () => {
    const line = "rekompensata 100 euro: 425,07 zł (kurs NBP 4,2507 z 30 maja 2025 r.)";
    expect(sourcedRates(line, ['{"kurs_sredni":4.2507}'])).toEqual(["4,2507Z", "425,07Z"]);
    expect(sourcedRates(line, ['{"kurs_sredni":4.1839}'])).toEqual([]);
  });
});
