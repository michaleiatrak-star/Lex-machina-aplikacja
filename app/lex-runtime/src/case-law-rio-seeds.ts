import type { CrawlSeed } from "./case-law-sync.js";

/**
 * The seven regional chambers whose BIPs run on other systems than the common platform (user 2027-01-01). Each walk
 * was tried on the live pages on that day. Older resolutions of Katowice, Lublin and Olsztyn stand in archives
 * their robots.txt closes to programs (*.archiwum.bip.net.pl): not read.
 */
export const RIO_CITY_SEEDS: CrawlSeed[] = [
  { id: "rio-katowice", body: "Regionalna Izba Obrachunkowa w Katowicach", start: "https://riokatowice.bip.net.pl/mapa-strony?lang=PL",
    listing: /\/kategorie\/\d+-[^/?]+(?:\/artykuly\/\d+-(?:wa5210|[ivxlc]+-\d{1,2}-)[^/?]*)?\?lang=PL$/u, item: /\/api\/attachments\/[\da-f-]+$/u, itemHosts: ["riokatowice-api.bip.net.pl"], pageLimit: 600 },
  { id: "rio-lublin", body: "Regionalna Izba Obrachunkowa w Lublinie", start: "https://bip.lublin.rio.gov.pl/mapa-strony?lang=PL",
    listing: /\/kategorie\/(?:\d+-uchwaly-kolegium-izby|\d+-udzielone-wyjasnienia|\d+-[^/?]+\/artykuly\/\d+-(?:[^/?]*postepowania-nadzorczego|niewaznosc|[^/?]*naruszenie-prawa|wyjasnienia-udzielone)[^/?]*)\?lang=PL$/u, item: /\/api\/attachments\/[\da-f-]+$/u, itemHosts: ["bip-api.lublin.rio.gov.pl"] },
  { id: "rio-olsztyn", body: "Regionalna Izba Obrachunkowa w Olsztynie", start: "https://bip.olsztyn.rio.gov.pl/mapa-strony?lang=PL",
    listing: /\/artykuly\/\d+-uchwaly-kolegium-izby-\d{4}-rok\?lang=PL$/u, item: /\/api\/attachments\/[\da-f-]+$/u, itemHosts: ["bip-api.olsztyn.rio.gov.pl"] },
  { id: "rio-olsztyn-wyjasnienia", body: "Regionalna Izba Obrachunkowa w Olsztynie", start: "https://bip.olsztyn.rio.gov.pl/kategorie/59-wyjasnienia-w-sprawach-dotyczacych-stosowania-przepisow-o-finansach-publicznych?lang=PL",
    listing: /\/kategorie\/(?!(?:2|7|41|46|48|72|73|74|110|123|125|144|146|156)-)\d+-[^?]+\?lang=PL$/u, item: /\/api\/attachments\/[\da-f-]+$/u, itemHosts: ["bip-api.olsztyn.rio.gov.pl"], kind: "stanowisko" },
  { id: "rio-lodz", body: "Regionalna Izba Obrachunkowa w Łodzi", start: "https://www.lodz.rio.gov.pl/dzialalnosc-izby/uchwaly-kolegium",
    listing: /\/dzialalnosc-izby\/uchwaly-kolegium\?start=\d+$/u, item: /\/dokumenty\/upload\/uchw_kol_\d{4}\/[^?#]+\.pdf$/iu },
  { id: "rio-lodz-stanowiska", body: "Regionalna Izba Obrachunkowa w Łodzi", start: "https://www.lodz.rio.gov.pl/dzialalnosc-izby/stanowiska-rio", starts: ["https://www.lodz.rio.gov.pl/dzialalnosc-izby/pisma-i-opinie-prawne"],
    listing: /\/(?:stanowiska-rio|pisma-i-opinie-prawne)\?start=\d+$/u, item: /\/dzialalnosc-izby\/(?:stanowiska-rio|pisma-i-opinie-prawne)\/\d+-[^/?]+$|\/dokumenty\/[^?#]+\.(?:pdf|docx)$/iu, kind: "stanowisko" },
  { id: "rio-lodz-wyjasnienia", body: "Regionalna Izba Obrachunkowa w Łodzi", start: "https://bip.lodz.rio.gov.pl/artykuly/217/wyjasnienia-rio-lodz-art-13", starts: ["https://bip.lodz.rio.gov.pl/artykuly/238/pozostale-wyjasnienia"],
    listing: /\/artykuly\/(?:217|238)\/\d+\/10\/[^/?]+$/u, item: /\/artykul\/(?:217|238)\/\d+\/(?!.*pdf)[^/?]+$/u, attachment: /\/attachments\/download\/\d+$/u, kind: "stanowisko" },
  { id: "rio-opole", body: "Regionalna Izba Obrachunkowa w Opolu", start: "https://bip.rio.opole.pl/1545/uchwaly-kolegium-z-2026-roku-ii-pol.html",
    listing: /^https:\/\/bip\.rio\.opole\.pl\/\d+\/(?:uchwaly-kolegium-z-\d{4}-roku[^/?]*|udzielone-wyjasnienia-w-\d{4}-roku)\.html(?:\?Page=\d+)?$/u, item: /\/download\/attachment\/\d+\/[^/?]+\.pdf$/iu },
  { id: "rio-rzeszow", body: "Regionalna Izba Obrachunkowa w Rzeszowie", start: "https://bip.rzeszow.rio.gov.pl/1250/uchwaly-kolegium-2026.html", starts: ["https://bip.rzeszow.rio.gov.pl/1057/wyjasnienia-w-zakresie-stosowania-przepisow-o-finansach-publicznych.html"],
    listing: /^https:\/\/bip\.rzeszow\.rio\.gov\.pl\/\d+\/(?:uchwaly-kolegium-\d{4}|kolegium-nr-[^/?]+|\d{4})\.html(?:\?Page=\d+)?$/u, item: /\/download\/attachment\/\d+\/[^/?]+\.pdf$/iu, pageLimit: 1500 },
  { id: "rio-wroclaw", body: "Regionalna Izba Obrachunkowa we Wrocławiu", start: "https://bip.wroclaw.rio.gov.pl/dzialalnosc-nadzorcza/uchwaly-kolegium", starts: ["https://bip.wroclaw.rio.gov.pl/dzialalnosc-nadzorcza/stanowiska-kolegium", "https://bip.wroclaw.rio.gov.pl/wyjasnienia/wyjasnienia-udzielone-przez-izbe"],
    listing: /\/(?:uchwaly-kolegium|stanowiska-kolegium|wyjasnienia-udzielone-przez-izbe)\?start=\d+$/u, item: /\/(?:uchwaly-kolegium|stanowiska-kolegium|wyjasnienia-udzielone-przez-izbe)\/\d+-[^/?]+$/u, attachment: /\/dokumenty\/[^?#]+\.pdf$/iu }
];
