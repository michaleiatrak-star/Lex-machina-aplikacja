import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

// Document requests as users type them -> the skill whose catalogue holds the document (user
// 2026-12-24: "prośba o dokument powinna przejść przez właściwy skill odpowiednią ścieżką").
// "null": no executive skill, the answer of the domain (a legal opinion, a question).
const REQUESTS: Record<string, string[]> = {
  "pisma-procesowe-v3": [
    "Napisz nakaz zapłaty",
    "Przygotuj nakaz zapłaty",
    "Chcę uzyskać nakaz zapłaty przeciwko dłużnikowi",
    "Przygotuj wniosek o wydanie nakazu zapłaty",
    "Przygotuj dokumenty do nakazu zapłaty przeciwko kontrahentowi, który nie zapłacił faktury",
    "Napisz pozew o nakaz zapłaty",
    "Napisz pozew i wniosek o zabezpieczenie roszczenia",
    "Napisz pozew w postępowaniu upominawczym",
    "Przygotuj pozew do e-sądu (EPU)",
    "Napisz pozew o rozwód bez orzekania o winie",
    "Napisz pozew o alimenty na dziecko",
    "Przygotuj pozew o podwyższenie alimentów",
    "Napisz pozew o ustalenie istnienia stosunku pracy",
    "Napisz pozew o zachowek",
    "Przygotuj pozew o eksmisję najemcy",
    "Napisz pozew przeciwko deweloperowi o karę umowną za opóźnienie",
    "Napisz odpowiedź na pozew",
    "Napisz apelację od wyroku",
    "Napisz zażalenie na postanowienie o odrzuceniu pozwu",
    "Przygotuj skargę do WSA na decyzję SKO",
    "Napisz skargę kasacyjną do NSA",
    "Napisz skargę kasacyjną do Sądu Najwyższego",
    "Przygotuj kasację w sprawie karnej",
    "Napisz odwołanie od decyzji ZUS",
    "Napisz odwołanie od decyzji o warunkach zabudowy",
    "Napisz odwołanie od wypowiedzenia umowy o pracę",
    "Przygotuj odwołanie do KIO",
    "Napisz replikę na odpowiedź na pozew",
    "Napisz pozew wzajemny",
    "Napisz akt oskarżenia prywatny o zniesławienie",
    "Napisz skargę do ETPC",
    "Napisz skargę konstytucyjną",
    "Przygotuj zażalenie na umorzenie dochodzenia",
    "Napisz subsydiarny akt oskarżenia",
    "Napisz skargę o wznowienie postępowania cywilnego",
    "Napisz pismo przygotowawcze powoda",
    "Napisz odwołanie od decyzji urzędu skarbowego",
    "Napisz pozew zbiorowy przeciwko bankowi",
    "Przygotuj skargę na przewlekłość postępowania",
    "Napisz pozew o unieważnienie umowy kredytu we frankach",
    "prośba o nakaz zapłaty",
    "Zrób mi nakaz zapłaty na 5000 zł",
    "Chcę wystąpić o nakaz zapłaty",
    "Napisz pozew o zapłatę z nakazem zapłaty w postępowaniu nakazowym",
    "Napisz sprzeciw od wyroku zaocznego",
    "Napisz wniosek o stwierdzenie nabycia spadku"
  ],
  "pisma-proste-v2": [
    "Napisz sprzeciw od nakazu zapłaty",
    "Napisz zarzuty od nakazu zapłaty",
    "Napisz sprzeciw od wyroku nakazowego",
    "Przygotuj wniosek o nadanie klauzuli wykonalności nakazowi zapłaty",
    "Napisz wniosek o wszczęcie egzekucji",
    "Napisz wezwanie do zapłaty",
    "Napisz ostateczne przedsądowe wezwanie do zapłaty",
    "Napisz wniosek o uzasadnienie wyroku",
    "Napisz wniosek o zabezpieczenie roszczenia",
    "Napisz wniosek o zwolnienie od kosztów sądowych",
    "Napisz wniosek o przywrócenie terminu",
    "Napisz wniosek o odroczenie rozprawy",
    "Napisz wniosek o wgląd do akt",
    "Napisz skargę na czynności komornika",
    "Napisz skargę do UODO",
    "Napisz wniosek o interpretację indywidualną",
    "Napisz wypowiedzenie umowy najmu",
    "Napisz wypowiedzenie umowy o pracę",
    "Przygotuj wypowiedzenie umowy z siłownią",
    "Napisz reklamację butów",
    "Napisz reklamację do biura podróży",
    "Napisz odstąpienie od umowy zawartej przez internet",
    "Napisz zgłoszenie się pełnomocnika do sprawy",
    "Napisz wniosek o udostępnienie informacji publicznej",
    "Napisz zawiadomienie o popełnieniu przestępstwa",
    "Napisz wniosek o rozłożenie zaległości na raty",
    "Napisz oświadczenie o odrzuceniu spadku",
    "Napisz oświadczenie o sankcji kredytu darmowego",
    "Napisz oświadczenie o potrąceniu",
    "Napisz wniosek o umorzenie mandatu",
    "Napisz petycję do gminy",
    "Napisz prośbę o urlop bezpłatny",
    "Napisz wniosek o urlop wychowawczy",
    "Napisz ponaglenie do urzędu",
    "Napisz odpowiedź na wezwanie do zapłaty",
    "Napisz wniosek o dowód z opinii biegłego",
    "Napisz odwołanie od decyzji ubezpieczyciela",
    "Napisz pismo do spółdzielni w sprawie zalania mieszkania",
    "Napisz list do sąsiada o hałasach",
    "Napisz skargę na lekarza do rzecznika praw pacjenta",
    "Napisz wniosek o wydanie świadectwa pracy",
    "Napisz wniosek o ogłoszenie upadłości konsumenckiej",
    "Napisz żądanie usunięcia danych osobowych",
    "Napisz wniosek do KRS o zmianę zarządu",
    "Napisz wniosek o wpis do księgi wieczystej",
    "Napisz sprzeciw wobec przetwarzania danych",
    "Napisz wniosek o ugodę sądową",
    "Przygotuj zawezwanie do próby ugodowej",
    "Dostałem nakaz zapłaty, napisz sprzeciw",
    "Napisz wniosek o doręczenie nakazu zapłaty",
    "Napisz wniosek o sprostowanie protokołu rozprawy",
    "Napisz wniosek o uchylenie nakazu zapłaty"
  ],
  "analizator-umow-v1": [
    "Napisz umowę o wykonanie strony internetowej z freelancerem",
    "Przygotuj umowę najmu mieszkania",
    "Sporządź umowę zlecenia",
    "Potrzebuję umowy o dzieło",
    "Potrzebuję wzoru umowy pożyczki",
    "Zrób mi umowę sprzedaży samochodu",
    "Stwórz umowę licencyjną",
    "Wygeneruj umowę o zachowaniu poufności",
    "Napisz NDA",
    "Napisz aneks do umowy",
    "Napisz umowę o pracę",
    "Przygotuj kontrakt menedżerski",
    "Przygotuj umowę spółki z o.o.",
    "Przygotuj statut fundacji",
    "Przygotuj statut stowarzyszenia",
    "Napisz uchwałę zarządu",
    "Napisz uchwałę wspólnoty mieszkaniowej",
    "Przygotuj protokół zgromadzenia wspólników",
    "Przygotuj protokół zdawczo-odbiorczy mieszkania",
    "Przygotuj protokół odbioru robót",
    "Przygotuj pełnomocnictwo procesowe",
    "Przygotuj prokurę",
    "Napisz regulamin sklepu internetowego",
    "Napisz regulamin pracy",
    "Napisz regulamin wynagradzania",
    "Napisz OWU",
    "Napisz ogólne warunki współpracy",
    "Napisz politykę prywatności",
    "Napisz klauzulę informacyjną RODO",
    "Napisz politykę AI w firmie",
    "Napisz procedurę zgłoszeń wewnętrznych dla sygnalistów",
    "Napisz procedurę AML",
    "Napisz testament",
    "Napisz ugodę z dłużnikiem",
    "Napisz ugodę pozasądową",
    "Napisz list intencyjny",
    "Napisz porozumienie o rozwiązaniu umowy o pracę",
    "Napisz porozumienie rodzicielskie",
    "Napisz umowę darowizny mieszkania",
    "Napisz umowę majątkową małżeńską",
    "Przygotuj weksel z deklaracją wekslową",
    "Przygotuj ofertę handlową",
    "Przygotuj klauzulę o karze umownej",
    "Napisz term sheet",
    "Napisz zgodę na przetwarzanie danych osobowych",
    "Napisz zgodę na wykorzystanie wizerunku",
    "Przygotuj ugodę po nakazie zapłaty"
  ],
  "orzeczenia-sadowe-v2": [
    "Znajdź orzeczenia o zachowku"
  ],
  "raport-klienta-v1": [
    "Przygotuj raport dla klienta"
  ],
  "chronologia-sprawy-v1": [
    "Przygotuj chronologię sprawy"
  ],
  "przesluchanie-swiadkow-v2-min90": [
    "Przygotuj pytania do świadka"
  ],
  "analiza-sadowa-v6": [
    "Dostałem nakaz zapłaty, jakie mam szanse?",
    "Przeanalizuj nakaz zapłaty"
  ],
  "null": [
    "Napisz opinię prawną o zakazie konkurencji",
    "Dostałem nakaz zapłaty, co robić?",
    "Dostałem zgodę na budowę, co dalej?"
  ]
};

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const executor = new SafeSessionExecutor(registry, new ProviderGateway(new ProviderRegistry()));

describe("a document asked for goes to its skill", () => {
  it.each(Object.entries(REQUESTS))("%s", (skill, requests) => {
    const missed = requests.map((request) => [request, String(executor.executiveSkillFor(request))]).filter(([, found]) => found !== skill);
    expect(missed).toEqual([]);
  }, 60_000);
});
