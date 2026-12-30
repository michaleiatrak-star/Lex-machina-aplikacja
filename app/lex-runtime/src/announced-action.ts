// An answer that only announces the work ("Szukam teraz polskiego orzeczenia...",
// "Przeszukuję bazę pomocniczą SAOS; znaleziony wynik będzie...") ends the turn with
// nothing done: the user has to write again (version 0.1.27). One more round with the
// tools asks for the announced search and its result.

const ANNOUNCEMENT =
  /(?:^|[.!?;:]\s+|\n)\s*(?:(?:teraz|zaraz|najpierw|następnie|w\s+takim\s+razie)\s+)?(?:szukam|wyszukuję|przeszukuję|sprawdzam|weryfikuję|poszukam|sprawdzę|wyszukam|przeszukam|zweryfikuję|przejdę\s+do\s+(?:wyszukania|sprawdzenia|weryfikacji)|przystępuję\s+do|rozpoczynam\s+(?:wyszukiwanie|sprawdzanie|weryfikację)|kontynuuję\s+(?:wyszukiwanie|sprawdzanie))(?![\p{L}])/iu;

// What a finished answer carries: a result, an explicit no-hit, a question to the user, a link.
const RESULT =
  /(?<![\p{L}\d])[IVXL]{1,5}\s+[A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]{0,5}(?:\/[A-Z][a-z]{0,2})?\s+\d{1,5}\/\d{2,4}|nie\s+znalaz\p{L}*|nie\s+znaleziono|brak\s+(?:trafień|wyników|orzecze\p{L}*)|https?:\/\/|\[CZEKAM NA ODPOWIEDŹ\]|\?\s*$/imu;

const DISCLAIMER_START = /\n\s*(?:⚖️|\*\*?Ważna informacja|Ważna informacja|Informacja ma charakter|To wyjaśnienie ma charakter)/u;

// The answer itself announced and not given ("Sprawdziłem w Kodeksie cywilnym terminy (…), więc teraz składam
// odpowiedź." — the whole answer after nine tool rounds, live 2026-12-29); also with what it will hold ("teraz składam
// krótką odpowiedź z tekstem dla klienta i uwagami dla prawnika.", a client's report with nothing after it).
const ANSWER_ANNOUNCED =
  /(?<!\p{L})(?<!nie\s)(?:(?:składam|formułuję|piszę|podaję|przygotowuję|przedstawiam|udzielam|redaguję|przechodzę\s+do)|(?:teraz|zaraz)\s+(?:sformułuję|napiszę|podam|przygotuję|przedstawię|udzielę|zredaguję|przejdę\s+do))\s+(?:(?:teraz|już)\s+)?(?:\p{L}+\s+){0,2}(?:odpowied\p{L}*|analiz\p{L}*|raport\p{L}*|pism\p{L}*|podsumowani\p{L}*|rozwinięci\p{L}*|wyjaśnieni\p{L}*)(?:\s+(?:z|ze|dla|o|w|wraz|na)\s[^.:;?!\d\n]{0,140})?\s*[.:…]*\s*$/iu;
// Something is asked of the user first: a finished answer.
const ASKS_USER = /\?|(?<!\p{L})(?:podaj|prześlij|wskaż|uzupełnij|dołącz|proszę)(?!\p{L})/iu;
const ANNOUNCED_ANSWER_CHARS = 400;

/** The answer is only announced: the text ends where it should begin. */
export function onlyAnnouncesAnswer(answer: string): boolean {
  const body = answer.split(DISCLAIMER_START)[0]!.replace(/\n\s*-{3,}\s*$/u, "").trim();
  return body.length > 0 && body.length <= ANNOUNCED_ANSWER_CHARS && ANSWER_ANNOUNCED.test(body) && !ASKS_USER.test(body);
}

// The author's own progress as the first line ("Kończę zestawienie; weryfikacja jest już zrobiona.", live 2026-12-29).
const WORK_DONE =
  /^\s*(?:kończę|skończyłem|skończyłam|zakończyłem|zakończyłam|mam\s+już|weryfikacja\s+(?:jest\s+)?(?:już\s+)?(?:zrobiona|zakończona))(?!\p{L})(?![^\n]*(?:\d|:\s*$))[^\n]{0,160}(?:zestawieni|weryfikacj|sprawdz|odpowied|materiał|źród|orzecze|analiz|zrobion|zakończon)[^\n]{0,80}$/iu;

// "Składam teraz odpowiedź: przepisy i orzecznictwo mam już sprawdzone." (live 2026-12-30).
const ANSWER_AND_WORK_DONE =
  /^\s*(?:teraz\s+)?(?:składam|podaję|przedstawiam|formułuję|piszę)\s+(?:teraz\s+|już\s+)?(?:\p{L}+\s+)?(?:odpowied\p{L}*|analiz\p{L}*|raport\p{L}*)\s*[:;,–-][^\n\d]{0,160}(?:sprawdz|zweryfikow|gotow|zebran)\p{L}*\s*\.?\s*$/iu;

/** An answer that opens with that announcement ("Sprawdziłem już podstawy zwrotu (…). Teraz składam odpowiedź."): without it. */
export function withoutAnnouncement(answer: string): string {
  const opening = /^\s*([^\n]+)\n+/u.exec(answer);
  if (!opening || !(onlyAnnouncesAnswer(opening[1]!) || WORK_DONE.test(opening[1]!) || ANSWER_AND_WORK_DONE.test(opening[1]!))) return answer;
  const rest = answer.slice(opening[0].length).replace(/^(?:-{3,}\s*\n)?\s*/u, "");
  return rest.trim() ? rest : answer;
}

export const ANNOUNCED_ANSWER_PROMPT =
  "Twoja odpowiedź tylko zapowiada odpowiedź i na tym się kończy; użytkownik nie dostał treści. Napisz ją teraz w całości, na podstawie tego, co już sprawdzono; narzędzi użyj tylko do tego, czego brakuje. Nie zapowiadaj dalszych czynności i nie pisz o poprzedniej wersji ani o tym poleceniu.";

export function onlyAnnouncesWork(answer: string): boolean {
  if (onlyAnnouncesAnswer(answer)) return true;
  const body = answer.split(DISCLAIMER_START)[0]!.trim();
  return body.length > 0 && body.length <= 700 && ANNOUNCEMENT.test(body) && !RESULT.test(body);
}

export const ANNOUNCED_ACTION_PROMPT =
  "Twoja odpowiedź zapowiada wyszukiwanie albo sprawdzenie, ale go nie zawiera. Wykonaj je teraz narzędziami w tej turze i podaj wynik: co znaleziono (z sygnaturą, sądem, datą i przedmiotem sprawy z pobranego tekstu) albo wprost, że nie znaleziono orzeczenia spełniającego kryteria i co sprawdzono. Nie zapowiadaj dalszych czynności. Zwróć pełną odpowiedź.";

// "Niezweryfikowane: nie mogę tu potwierdzić aktualnego brzmienia przepisów (...) dlatego nie podaję ich numerów"
// with the tools that read them at hand (live test 2026-12-23, warranty for a car: no provision, no answer).
const UNCHECKED =
  /(?<![\p{L}])(?:nie\s+(?:mogę|mogłem|mogłam|udało\s+(?:mi\s+)?się|zdołałem|zdołałam)\s+(?:\p{L}+\s+){0,2}(?:potwierdzić|zweryfikować|sprawdzić|odczytać|ustalić)|nie\s+(?:zweryfikowałem|zweryfikowałam|sprawdziłem|sprawdziłam|potwierdziłem|potwierdziłam))[^.\n]{0,80}(?:brzmieni|przepis|ustaw|stan\p{L}*\s+prawn)/iu;
const PROVISION = /(?<![\p{L}])(?:art\.|artykuł\p{L}*)\s*\d/iu;

/** An answer that names no provision and says it did not check them: no basis to rely on. */
export function leavesLawUnchecked(answer: string): boolean {
  const body = answer.split(DISCLAIMER_START)[0]!;
  return UNCHECKED.test(body) && !PROVISION.test(body);
}

export const UNCHECKED_LAW_PROMPT =
  "Twoja odpowiedź nie powołuje żadnego przepisu i sama mówi, że ich nie sprawdzono, choć masz narzędzia do odczytu ustaw. Odczytaj teraz właściwe przepisy (także ich wyjątki i terminy) i odpowiedz na pytanie: wniosek w pierwszym zdaniu, przy podanych faktach, z powołaniem przepisów. Gdy narzędzia czegoś nie zwrócą, napisz wprost, czego. Nie pisz o poprzedniej wersji ani o tym poleceniu; zwróć całą odpowiedź.";
