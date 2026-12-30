import { intermediateCourt, rwandaCourts, RWANDA_COURTS_SOURCE } from "./rwanda-courts.js";
import { rwandaDeadline } from "./rwanda-deadlines.js";
import { advocates, BAR_SEARCH, findProfessionals, professionalRegister } from "./rwanda-professionals.js";
import type { NationalTool } from "./store.js";

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const string = (description: string) => ({ type: "string", description });

/** One answer names this many; the rest is a count. */
const PEOPLE = 10;

export const RWANDA_TOOLS: NationalTool[] = [
  {
    name: "country_deadline",
    description: "Rwanda: the last day of a procedural time limit, with Rwanda's holidays and the rules of civil (working days) or criminal (calendar days) procedure. Read the length of the limit in the act first.",
    required: ["start", "count", "unit", "procedure"],
    properties: {
      start: string("Day of the event (service, pronouncement), YYYY-MM-DD."), count: { type: "integer", minimum: 1 },
      unit: { type: "string", enum: ["days", "months", "years"] },
      procedure: { type: "string", enum: ["civil", "criminal"], description: "civil: also commercial, labour and administrative." }
    },
    async run(input) {
      const unit = input.unit === "months" || input.unit === "years" ? input.unit : "days";
      const found = rwandaDeadline({ start: text(input.start), count: Number(input.count), unit, procedure: input.procedure === "criminal" ? "criminal" : "civil" });
      return {
        status: "OK", ...found, holidays: "Presidential Order n° 062/01 of 19/10/2022, art. 27-28 (https://www.amategeko.gov.rw/view/doc/8898/9241)",
        instruction: `${found.careful ? "Podaj obie daty i zaleć złożenie pisma najpóźniej w dniu `careful`. " : ""}${found.uncertain.length ? "W okresie wypada święto ruchome ogłaszane co roku: sprawdź ogłoszenie, data końcowa może się przesunąć. " : ""}Święto ogłoszone dodatkowo nie jest uwzględnione.`
      };
    }
  },
  {
    name: "country_court",
    description: "Rwanda: the Primary Court and the Intermediate Court for a sector (umurenge) or district (akarere), from the annexes to the law on the jurisdiction of courts.",
    required: [],
    properties: { sector: string("Sector, e.g. Kimironko."), district: string("District, e.g. Gasabo.") },
    async run(input) {
      const place = { sector: text(input.sector), district: text(input.district) };
      const courts = place.sector || place.district ? rwandaCourts(place) : [];
      const own = place.district ? intermediateCourt(place.district) : null;
      return {
        status: courts.length || own ? "OK" : "NOT_FOUND", courts, ...(own ? { intermediateCourtOfDistrict: own } : {}),
        source: `Law n° 30/2018 of 02/06/2018, annexes I-II (${RWANDA_COURTS_SOURCE})`,
        instruction: courts.length > 1 ? "Kilka sądów: sektor o tej nazwie jest w kilku dystryktach albo dystrykt ma kilka sądów. Ustal sektor i dystrykt, nie zgaduj." : "Handlowe, wojskowe i karne wyjątki od właściwości: sprawdź ustawę. Adresu i kontaktu sądu ta baza nie ma."
      };
    }
  },
  {
    name: "country_exchange_rate",
    description: "Rwanda: the National Bank of Rwanda's exchange rate of the franc (RWF) on a day (the last one published before a day without rates).",
    required: ["currency"],
    properties: { currency: string("ISO code, e.g. USD, EUR, PLN."), date: string("YYYY-MM-DD; without it the latest.") },
    async run(input, http) {
      const currency = text(input.currency).toUpperCase(), date = text(input.date);
      if (!/^[A-Z]{3}$/u.test(currency) || (date && !/^\d{4}-\d{2}-\d{2}$/u.test(date))) return { status: "ERROR", error: "COUNTRY_RATE_INPUT" };
      const [rate] = await http.json<Array<{ date: string; rate: number }>>(`https://api.frankfurter.dev/v2/rates?${new URLSearchParams({ providers: "BNRRW", base: currency, quotes: "RWF", ...(date ? { date } : {}) })}`)
        // The bank publishes no rate of this currency.
        .catch((error: Error) => { if (error.message === "NATIONAL_SOURCE_422") return []; throw error; });
      if (!rate) return { status: "NOT_FOUND", instruction: "BNR nie podaje kursu tej waluty na ten dzień. Przelicz przez USD albo EUR i napisz, że to kurs krzyżowy." };
      return { status: "OK", currency, rwf: rate.rate, date: rate.date, source: "kursy BNR przez api.frankfurter.dev; do pisma potwierdź na https://www.bnr.rw (strona nie wpuszcza programów)" };
    }
  },
  {
    name: "country_professional",
    description: "Rwanda: find or check a private notary (registry of the Ministry of Justice) or a professional bailiff (list of their chamber) by district or name, with contact, restrictions and sanctions. An advocate: by name only, from the Bar Association's public search (entry number, status, firm).",
    required: ["profession"],
    properties: {
      profession: { type: "string", enum: ["notary", "bailiff", "advocate"] },
      district: string("District or sector of the office, e.g. Gasabo."), name: string("Name, to check one person.")
    },
    async run(input, http) {
      const asked = { name: text(input.name), district: text(input.district) };
      if (input.profession === "advocate") {
        const words = asked.name || asked.district, url = `${BAR_SEARCH}${words ? `?q=${encodeURIComponent(words)}` : ""}`;
        const found = asked.name ? await advocates(asked.name, http).catch(() => null) : null;
        if (found) {
          return {
            status: found.length ? "OK" : "NOT_FOUND", listAsOf: new Date().toISOString().slice(0, 10), source: url, total: found.length,
            people: found.slice(0, PEOPLE).map(({ name, regNumber, status, lawFirm, place, restrictions }) => ({ name, regNumber, status, lawFirm, place, restrictions })),
            instruction: `${found.length ? "" : "Brak wyniku to nie dowód braku uprawnień: sprawdź pisownię i kolejność imion, potem potwierdź w izbie. "}Podaj datę odczytu, adres i status; osoby o tym samym nazwisku rozróżnij numerem wpisu, nie zgaduj. Nie polecaj konkretnej osoby.`
          };
        }
        return {
          status: "USER_OPENS", url,
          instruction: `${asked.name ? "Wyszukiwarka adwokatów Rwanda Bar Association nie odpowiedziała." : "Wyszukiwarka izby szuka po nazwisku."} Podaj użytkownikowi ten adres i poproś o status oraz numer wpisu z wyniku; sam niczego o wpisie nie pisz. Listę adwokatów wywiesza też każdy sąd (Law n° 83/2013, art. 9).`
        };
      }
      if (input.profession !== "notary" && input.profession !== "bailiff") return { status: "ERROR", error: "COUNTRY_PROFESSIONAL_INPUT" };
      const register = await professionalRegister(input.profession, http);
      const found = findProfessionals(register.people, asked);
      return {
        status: found.length ? "OK" : "NOT_FOUND", listAsOf: register.asOf, source: register.source, inRegister: register.people.length, total: found.length, people: found.slice(0, PEOPLE),
        instruction: `${found.length > PEOPLE ? `Pokazano ${PEOPLE} z ${found.length}: podaj, że to część wykazu, i zawęź sektor albo nazwisko. ` : ""}${asked.name && !found.length ? "Brak na wykazie to nie dowód braku uprawnień: sprawdź pisownię i kolejność imion, potem potwierdź w urzędzie. " : ""}Podaj datę wykazu, źródło i każde ograniczenie. Nie polecaj konkretnej osoby. ${input.profession === "notary" ? "Wykaz obejmuje notariuszy prywatnych; notariusze publiczni są w District i Sector, a do gruntów właściwy jest notariusz do spraw gruntów." : "Wykaz obejmuje komorników zawodowych; po jego dacie sprawdź odwołania w Official Gazette."}`
      };
    }
  }
];
