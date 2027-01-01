import { beforeEach, describe, expect, it } from "vitest";
import { MonitorPolski, clearMonitorTexts, figureKind, interestKind, monitorEli } from "../src/monitor-polski.js";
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

  it("asks once more after a dropped connection", async () => {
    let failures = 1;
    const fetcher = async (url: string) => {
      if (failures-- > 0) throw new TypeError("fetch failed");
      return url.endsWith("/text.pdf") ? new Response("x") : Response.json({ title: "Obwieszczenie", items: ITEMS });
    };
    const monitor = new MonitorPolski(fetcher as never, { extract: async () => ({ text: "tekst" }) });
    expect((await monitor.interest("DELAY", "2026-10-01")).items.length).toBeGreaterThan(0);
    clearMonitorTexts();
    failures = 9;
    await expect(monitor.interest("DELAY", "2026-10-01")).rejects.toThrow("fetch failed");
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
    const apart = "Rekompensata wynosi równowartość 100 euro.\n| Wariant | Rekompensata |\n| 60 dni | 425,07 zł |\n| 90 dni | 424,99 zł |";
    expect(sourcedRates(apart, ['{"kurs_sredni":4.2507}'])).toEqual(["425,07Z"]);
  });
});

describe("announced figures (limits, wages, pensions)", () => {
  const title = (text: string) => `Komunikat Prezesa Zakładu Ubezpieczeń Społecznych z dnia 1 stycznia 2026 r. w sprawie ${text}`;
  const quarter = "kwot przychodu odpowiadających 70 % i 130 % przeciętnego miesięcznego wynagrodzenia ogłoszonego za kwartał";
  const listed = [
    { ELI: "MP/2026/1157", announcementDate: "2026-11-17", title: title(quarter) },
    { ELI: "MP/2026/839", announcementDate: "2026-08-18", title: title(quarter) },
    { ELI: "MP/2026/499", announcementDate: "2026-05-14", title: title(quarter) },
    { ELI: "MP/2026/1158", announcementDate: "2026-11-17", title: title("granicznych kwot przychodu dla 2026 r. stosowanych przy zawieszaniu") },
    { ELI: "MP/2025/1198", announcementDate: "2025-11-18", title: title("granicznych kwot przychodu dla 2025 r. stosowanych przy zawieszaniu") }
  ];
  const fetcher = async (url: string) =>
    url.includes("search?") ? Response.json({ items: listed })
      : url.endsWith("text.pdf") ? new Response(new Uint8Array([1]))
        : Response.json({ title: listed.find((item) => url.includes(item.ELI))?.title });
  const pdf = { extract: async () => ({ text: "od dnia 1 grudnia 2026 r. 70 % wynosi 6522,00 zł" }) };

  it("knows the figure by its name and leaves statutes alone", () => {
    expect(figureKind("kwoty graniczne przychodu")?.query).toContain("odpowiadających");
    expect(figureKind("roczne kwoty graniczne przychodu")?.query).toContain("dla");
    expect(figureKind("najniższa emerytura i maksymalne zmniejszenia")?.query).toContain("najniższej");
    expect(figureKind("przeciętne wynagrodzenie w III kwartale 2026")?.query).toBe("przeciętnego wynagrodzenia w");
    expect(figureKind("minimalne wynagrodzenie")?.publisher).toBe("DU");
    for (const act of ["ustawa o minimalnym wynagrodzeniu za pracę", "art. 104 ustawy o emeryturach", "KC", "Dz.U. 2026 poz. 1213"]) expect(figureKind(act)).toBeNull();
  });

  it("reads the announcement of the day: the newest two, or the one of the year", async () => {
    clearMonitorTexts();
    const monitor = new MonitorPolski(fetcher, pdf);
    const read = async (name: string, day: string) => (await monitor.figures(figureKind(name)!, day)).map((item) => item.eli);
    expect(await read("kwoty graniczne przychodu", "2026-11-20")).toEqual(["MP/2026/1157", "MP/2026/839"]);
    expect(await read("kwoty graniczne przychodu", "2026-09-10")).toEqual(["MP/2026/839", "MP/2026/499"]);
    expect(await read("roczne kwoty graniczne przychodu", "2025-06-30")).toEqual(["MP/2025/1198"]);
  });
});
