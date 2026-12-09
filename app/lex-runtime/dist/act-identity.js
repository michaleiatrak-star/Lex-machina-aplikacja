// Which act a provision belongs to, from the words right after it ("art. 16 ust. 1 pkt 4
// u.p.d.o.p.", "art. 415 kodeksu cywilnego", "art. 145 § 1 pkt 1 lit. a ustawy - Prawo o
// postępowaniu przed sądami administracyjnymi"). One key for the abbreviation and the name, so
// the provision index, the outgoing references and the quote check compare the same act.
// Merged (2026-12) from the index's abbreviation key (case-law-selection) and the quote check's
// code aliases (quote-source-check). With the whole text (resolveActs: lists, aliases, "tej ustawy",
// quoted provisions, a statute's own idioms, tax treaties) the act is settled for 95.7% of the
// provision references of CBOSA, 96.6% of SP and 96.9% of EUREKA (1000 documents each, a part not
// used while writing the rules; 95.5%, 93.1% and 95.0% on a part partly looked at). The rest name
// no act at all ("art. 15 ust. 1"); the context's guess for them is marked as such and never indexed.
import { isoDate, MONTH_WORDS, monthNumber } from "./polish-dates.js";
// Known acts: their abbreviations (dots and spaces removed, lower case) and their names.
const KNOWN = [
    { key: "konstytucja", abbreviations: ["krp"], name: /^(?:konstytucj\p{L}*)/iu },
    { key: "rodo", abbreviations: ["rodo"], name: /^(?:rodo|rozporządzeni\p{L}*\s+(?:Parlamentu\s+Europejskiego\s+i\s+Rady\s+\(UE\)\s+)?2016\/679|ogólnego\s+rozporządzenia\s+o\s+ochronie\s+danych)/iu },
    { key: "kpk", abbreviations: ["kpk"], name: /^kodeks\p{L}*\s+postępowania\s+karnego/iu },
    { key: "kpc", abbreviations: ["kpc"], name: /^kodeks\p{L}*\s+postępowania\s+cywilnego/iu },
    { key: "kpa", abbreviations: ["kpa"], name: /^kodeks\p{L}*\s+postępowania\s+administracyjnego/iu },
    { key: "kkw", abbreviations: ["kkw"], name: /^kodeks\p{L}*\s+karn\p{L}*\s+wykonawcz/iu },
    { key: "kks", abbreviations: ["kks"], name: /^kodeks\p{L}*\s+karn\p{L}*\s+skarbow/iu },
    { key: "mppoip", abbreviations: ["mppoip"], name: /^międzynarodow\p{L}*\s+pakt\p{L}*\s+praw\s+obywatelskich/iu },
    { key: "dkk", abbreviations: ["dkk"], name: /^kodeks\p{L}*\s+karn\p{L}*\s+z\s+(?:dnia\s+)?(?:19\s+kwietnia\s+)?1969/iu },
    { key: "kk", abbreviations: ["kk"], name: /^kodeks\p{L}*\s+karn\p{L}*(?!\s+(?:wykonawcz|skarbow))/iu },
    { key: "kc", abbreviations: ["kc"], name: /^kodeks\p{L}*\s+cywiln/iu },
    { key: "kp", abbreviations: ["kp"], name: /^kodeks\p{L}*\s+pracy/iu },
    { key: "kro", abbreviations: ["kro", "krio"], name: /^kodeks\p{L}*\s+rodzinn/iu },
    { key: "kw", abbreviations: ["kw"], name: /^kodeks\p{L}*\s+wykroczeń/iu },
    { key: "ksh", abbreviations: ["ksh"], name: /^kodeks\p{L}*\s+spółek\s+handlowych/iu },
    { key: "op", abbreviations: ["op", "ordpod"], name: /^(?:ustaw\p{L}*\s+(?:z\s+dnia\s+29\s+sierpnia\s+1997\s*r\.\s*)?[-–]?\s*)?ordynacj\p{L}*[\s-]+podatkow/iu },
    { key: "ppsa", abbreviations: ["ppsa", "psa", "uppsa"], name: /^(?:ustaw\p{L}*\s+(?:z\s+dnia\s+30\s+sierpnia\s+2002\s*r\.\s*)?[-–]?\s*)?praw\p{L}*\s+o?\s*postępowani\p{L}*\s+przed\s+sądami\s+administracyjnymi/iu },
    { key: "updop", abbreviations: ["pdopru", "updop", "updp", "pdop", "updop", "upodop"], name: /^ustaw\p{L}*\s+(?:z\s+dnia\s+15\s+lutego\s+1992\s*r\.\s*)?o\s+(?:podatku\s+dochodowym\s+od\s+osób\s+prawnych|CIT)(?![\p{L}])/iu },
    { key: "updof", abbreviations: ["pdofizu", "updof", "pdof", "updf", "upodof"], name: /^ustaw\p{L}*\s+(?:z\s+dnia\s+26\s+lipca\s+1991\s*r\.\s*)?o\s+(?:podatku\s+dochodowym\s+od\s+osób\s+fizycznych|PIT)(?![\p{L}])/iu },
    { key: "uptu", abbreviations: ["uptu", "uptiu", "uvat", "ptu"], name: /^ustaw\p{L}*\s+(?:z\s+dnia\s+11\s+marca\s+2004\s*r\.\s*)?o\s+(?:podatku\s+od\s+towarów\s+i\s+usług|VAT)(?![\p{L}])/iu },
    { key: "upea", abbreviations: ["upea", "upeia"], name: /^ustaw\p{L}*\s+(?:z\s+dnia\s+17\s+czerwca\s+1966\s*r\.\s*)?o\s+postępowaniu\s+egzekucyjnym\s+w\s+administracji/iu },
    { key: "pzp", abbreviations: ["pzp", "upzp"], name: /^(?:ustaw\p{L}*\s+(?:z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.\s*)?[-–]?\s*)?praw\p{L}*\s+zamówień\s+publicznych/iu },
    { key: "pb", abbreviations: ["pb", "prbud", "upb"], name: /^(?:ustaw\p{L}*\s+(?:z\s+dnia\s+7\s+lipca\s+1994\s*r\.\s*)?[-–]?\s*)?praw\p{L}*\s+budowlan/iu },
    { key: "ekpc", abbreviations: ["ekpc"], name: /^(?:(?:europejsk\p{L}*\s+)?konwencj\p{L}*\s+o\s+ochronie\s+praw\p{L}*\s+człowieka|europejsk\p{L}*\s+(?:konwencj|komisj)\p{L}*\s+praw\s+człowiek|ekpcz)/iu },
    { key: "tfue", abbreviations: ["tfue"], name: /^traktat\p{L}*\s+o\s+funkcjonowaniu\s+unii\s+europejskiej/iu },
    { key: "tue", abbreviations: ["tue"], name: /^traktat\p{L}*\s+o\s+unii\s+europejskiej/iu },
    { key: "twe", abbreviations: ["twe"], name: /^traktat\p{L}*\s+ustanawiając\p{L}*\s+wspólnot\p{L}*\s+europejsk/iu },
    { key: "kpp", abbreviations: ["kpp"], name: /^kart\p{L}*\s+praw\s+podstawowych/iu },
    { key: "kpw", abbreviations: ["kpw", "kpsw"], name: /^kodeks\p{L}*\s+postępowania\s+w\s+sprawach\s+o\s+wykroczenia/iu },
    { key: "kmp", abbreviations: ["kmp"], name: /^kodeks\p{L}*\s+morsk/iu },
    { key: "kwy", abbreviations: ["kwy"], name: /^kodeks\p{L}*\s+wyborcz/iu },
    { key: "praw wodn", abbreviations: ["pw", "prwod"], name: /^(?:ustaw\p{L}*\s+(?:z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.\s*)?[-–]?\s*)?praw\p{L}*\s+wodn/iu },
    { key: "kn", abbreviations: ["kn"], name: /^kart\p{L}*\s+nauczyciela/iu },
    { key: "układ europejski", abbreviations: [], name: /^układ\p{L}*\s+europejsk/iu }
];
// Words pointing back to an act named before ("tej ustawy", "powołanej wyżej ustawy", "tego aktu").
/** "ustawy zmieniającej": the amending act last named, never the statute it amends. */
const AMENDING = "ustawa zmieniająca";
const POINTER = /^(?:(?:tej|niniejszej|tejże|samej|powyżej|wcześniej|przytoczon\p{L}*|powoływan\p{L}*|znowelizowan\p{L}*|pow\.|powołan\p{L}*|przywołan\p{L}*|zmieniając\p{L}*|nowelizując\p{L}*|cytowan\p{L}*|cyt\.|ww\.|w\.w\.|w\/w|wyżej|wymienion\p{L}*|omawian\p{L}*|wskazan\p{L}*|wspomnian\p{L}*|przedmiotow\p{L}*|tego|tegoż|niniejszego|tych|powyższ\p{L}*|zmienian\p{L}*|zmienion\p{L}*|now\p{L}*|nowelizowan\p{L}*|obowiązując\p{L}*|aktualn\p{L}*|obecn\p{L}*|już|dotychczasow\p{L}*|poprzedni\p{L}*|uprzednio)\s+){1,3}(ustaw\p{L}*|aktu|rozporządzeni\p{L}*|kodeksu|dyrektyw\p{L}*|regulacji)(?![\p{L}])/iu;
// Pointer words before an act's name or abbreviation ("cyt. k.p.a.", "powołanej Ordynacji").
const LEADING_POINTER = /^(?:(?:cyt\.|cytowan\p{L}*|powołan\p{L}*|przywołan\p{L}*|wskazan\p{L}*|wymienion\p{L}*|ww\.|w\.w\.|w\/w|powyższ\p{L}*|przytoczon\p{L}*|omawian\p{L}*|wspomnian\p{L}*|powoływan\p{L}*)\s*)+(?=\S)/iu;
// Codes and acts copied without their dots ("art. 444 § 1 kc", "art. 19 § 4 upea", "k p a."), also glued ("kpcoraz").
const BARE = /^(d[.\s]?k[.\s]?k|k[.\s]?p[.\s]?s[.\s]?w|k[.\s]?k[.\s]?w(?!\s+(?:zw|zb|związ|w\s))|k[.\s]?w(?=\.?(?![\p{L}\d]))|k[.\s]?k[.\s]?s|k[.\s]?p[.\s]?c|k[.\s]?p[.\s]?k|k[.\s]?p[.\s]?a|k[.\s]?r[.\s]?i[.\s]?o|k[.\s]?r[.\s]?o|k[.\s]?c|k[.\s]?k|k[.\s]?p(?![.\s]?[ackwr](?![\p{L}]))|ksh|ppsa|krp|upea|updop|updof|updf|pdop|pdof|uptu|pzp|rodo|tfue|ekpc|twe|tue|o\.?p)\.?(?:(?![\p{L}\d])|(?=poprzez|przez|oraz|w\s|i\s|iart|i\s?art|w\s?zw))/iu;
// Glued to the next word in some copies ("kpcpoprzez", "kpawymierzył"): the codes no Polish word begins with.
// "kkwymierzono" is "k.k." and "wymierzono"; "kkw" only when nothing follows it.
const GLUED = /^(kpc|kpk|kpa|kpw|ppsa|upea|krio|kro|kc|kk(?!w(?![\p{L}])))(?=\p{Ll}{3,}|[wiz]\s|i\s?[\d§]|oraz)/u;
const KEY_OF_ABBREVIATION = new Map(KNOWN.flatMap((act) => act.abbreviations.map((abbreviation) => [abbreviation, act.key])));
/** The keys of codes and other acts known by name (not "ustawa o ...", not "inna ustawa"). */
export const KNOWN_ACT_KEYS = new Set(KNOWN.map((act) => act.key));
// Before the act: the provision's further units and its continuation ("ust. 2", "i 2", "i § 3", "zd. 1",
// "lit. a)", "lit. „c”", "§ l, 2 i 4", "§ 2-8", "i ust. 3 pkt 1").
// A number glued to the act in some copies ("§ 5ustawy", "zd. 2k.p.c.") ends before it.
const UNIT_VALUE = String.raw `(?:(?:\d+\p{Ll}{0,2}|l\p{Ll}?|["„“']?\p{Ll}["”“']?)(?![\p{L}\d])|\d+(?=\p{Lu}\p{Ll})|(?:\d+|l\p{Ll}?)(?=ustaw|kodeks|przepis|k\.|u\.|kp[ack]|kk|kc|cytowan|powołan|przywołan|wspomnian|wymienion|przedmiotow|wskazan|aktualn|obecn|tej\s|ww\.))\)?`;
// A unit's letters written apart ("art. 39 a ustawy", "art. 14 b § 1", "art. 15 zzs4 ust. 3"), when a unit or an act follows.
const SPLIT_SUFFIX = String.raw `(?:\s?(?!(?:kk|kc|kw|kp|kr)(?![\p{L}]))(?:[a-z]{1,2}|[a-z]{1,4}\d{1,2})(?=\s+(?:ust|§|pkt|ustaw|kodeks|\p{Lu}|\p{L}{1,5}\.\s?\p{L}|o\.?p|tej|w\/w|ww)))?(?:\s\d{1,2}(?=\s+(?:kodeks|ustaw|§|pkt|\p{L}{1,4}\.\s?\p{L}{1,4}\.)))?`;
const LEAD = new RegExp(String.raw `^${SPLIT_SUFFIX}(?:[\s,]*(?:in\s+fine|ab\s+ini(?:ti?)o|\(\s*\d{1,3}\s*\)|\(\d+\p{Ll}{0,2}(?:\s*(?:ust\.?|§)\s*\d+\p{Ll}{0,2})?\)|,?\s*(?:dodan\p{L}*|wprowadzon\p{L}*)\s+do\s+(?=ustaw)|(?:(?:w\s+)?zw\.?\s*z|w\s+związku\s+z|w\s+powiązaniu\s+z)\s*(?:(?:(?:ust|pkt|lit)\.?\s*|§\s*|artykuł\p{L}*\s*)\d+\p{Ll}{0,2}|\d+\p{Ll}{0,2})(?![\p{L}\d])\)?|(?:litera|punkt|pokt)\s*\.?\s*[\d\p{Ll}]{1,4}(?![\p{L}\d])\)?|\((?:zdanie|zd\.)\s*\p{L}*\)|\((?:jeden|dwa|trzy|cztery|pięć|sześć)\)|i\s+(?:następn\p{L}*|dalsz\p{L}*|nast\.?|n\.)\)?|(?:następn\p{L}*|nast\.)(?=\s)|do\s+\d+\p{Ll}{0,2}(?![\p{L}\d])|\.\d{1,3}\p{Ll}{0,2}(?![\p{L}\d])|(?:ust|pkt)\.?(?=\s*\.\d)|[a-z]\)(?=[\s,;])|(?:i|oraz|lub|albo|,)\s*lit\.?\s*\p{Ll}{1,2}(?![\p{L}\d])\)?|część\s+\p{Lu}(?![\p{L}])|(?:ust|pkt)\.(?=\s*(?:pkt|lit)\.?\s*\d)|\.(?=\s+(?:ustaw|kodeks|rozporządzeni)|\s*(?:ust|pkt|lit|§)\.?\s*\d|\s+(?:kpc|kpk|kpa|kk|kc|kp|kw|ksh|ppsa)(?:(?![\p{L}])|(?=[wiz]\s)))|(?:(?:ust|pkt|ppkt|lit|zd)(?![\p{L}])[.,]?(?:\s*ust\.)?|zdanie|(?:§\s*)+\.?|par\.?(?=\s*\d)|p\.(?=\s*\d))\s*${UNIT_VALUE}|zd\.?\s*(?:pierwsz|drug|trzec|czwart|ostatni)\p{L}*|§(?=\s+(?:\p{Lu}|\p{L}{1,4}\.))|tiret\s+(?:\d+|pierwsz\p{L}*|drug\p{L}*|trzec\p{L}*|czwart\p{L}*)|in\s+princ\p{L}*\.?|(?:i|oraz|lub|,)\s*["„]?[b-hj-np-tv-y]["”]?\)?(?![\p{L}\d])|[-–]\s*["„]?[a-z]["”]?\)?(?![\p{L}\d])|akapit\p{L}*\s+(?:\d+|pierwsz\p{L}*|drug\p{L}*|trzec\p{L}*|czwart\p{L}*|piąt\p{L}*|ostatni\p{L}*)|(?:i|oraz|lub|albo|[-–]|,)\s*(?:(?:ust|pkt|lit|zd)(?![\p{L}])\.?\s*|§\s*)?\d+\p{Ll}{0,2}(?![\p{L}\d])\)?|(?:i|oraz|lub|albo|[-–]|,)\s*\d+\p{Ll}{0,2}(?=ustaw|kodeks|przepis)|przepisów\s*(?=ustaw)|in\s+fine|zdanie\s+(?:pierwsze|drugie|trzecie|czwarte|ostatnie)|(?:ust|pkt|lit)\.?\s*(?=\p{L}{1,4}\.\p{L})|⚠️\s*\[[^\]]*\]|✅\s*\[[^\]]*\]|[)/]))*[\s,]*`, "u");
// An abbreviation: two to seven letter groups each closed by a dot ("k.p.c.", "u.p.d.o.p.", "P.p.s.a.", "O.p.").
const ABBREVIATION = /^((?:\p{L}{1,6}\.\s?){2,7})/u;
// Words that are not part of an act's abbreviation when glued after it in a copy ("k.p.c.iart.", "k.c.zw.").
const NOT_ACT_TOKEN = /^(?:\p{L}{0,2}art|ust|pkt|lit|zd|zw|zwz|por|tj|jw|nr|poz|ze|zm|i|w|z|r|dz|u)$/u;
// Dotted words that open a remark, not an act ("cyt. ustawy", "t.j. Dz. U.", "zob. art.").
const NOT_ACT_FIRST = new Set(["cyt", "zob", "por", "tzw", "tj", "t", "np", "ww", "wg", "jw", "dz", "poz", "nr", "m", "in", "pt", "ok", "sygn", "zm"]);
// A title's words stop before the sentence goes on ("ustawy o ochronie przyrody stanowi ...").
const TITLE_STOP = /^(?:stanowi\p{L}*|przewiduj\p{L}*|wskazuj\p{L}*|nie|jest|są|był\p{L}*|któr\p{L}+|oraz|poprzez|przez|należy|zgodnie|dalej|tj|tekst|dz|t\.?j|ze|zm|poz|nr|wynika|mówi|określ\p{L}*|reguluj\p{L}*|stosuje|stosuj\p{L}*|się|to|a|że|ma|mają|można)$/iu;
const stems = (words) => {
    const list = words.toLocaleLowerCase("pl").split(/\s+/u).filter(Boolean);
    const stop = list.findIndex((word, index) => index > 0 && TITLE_STOP.test(word));
    return (stop > 0 ? list.slice(0, stop) : list).map((word) => word.slice(0, 4)).join(" ");
};
// "ustawy z dnia 14 czerwca 1960 r. – Kodeks ...", "ustawy z 30 sierpnia 2002r. - Prawo ...", "ustawy z dnia 29.07.2005 r. o ...":
// the date goes, the title stays ("ustawy o ..." keeps its word).
const STATUTE_DATE = new RegExp(String.raw `^(ustaw\p{L}*)\s+(?:za?\s+)?(?:(?:dnia|dn\.)\s*)?(?:(\d{1,2})\s+(${MONTH_WORDS})\s+(\d{4})|(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}))\s*(?:r\.|roku|r(?![\p{L}]))?\s*(?:\([^)]{0,120}\)\s*)?,?\s*(?:[-–]\s*)?`, "iu");
// A statute named by its date alone ("ustawy z 5 lipca 2018 r. zawiera ..."): "ustawa z 2018-07-05".
const TITLED = /^(?:Kodeks\p{L}*|Praw[oa]|Ordynacj\p{L}*|Przepisy\s+wprowadzające|Kart\p{L}*)(?![\p{L}])/u;
const TITLE_AFTER_STATUTE = new RegExp(String.raw `^ustaw\p{L}*\s+(?:[-–]\s*)?(?=${TITLED.source.slice(1)})`, "u");
function undated(text) {
    const date = STATUTE_DATE.exec(text);
    if (date) {
        const after = text.slice(date[0].length);
        if (/^o\s/iu.test(after))
            return { text: `${date[1]} ${after}` };
        if (TITLED.test(after))
            return { text: after };
        const day = date[2] ? isoDate(date[4], monthNumber(date[3]) ?? 0, date[2]) : isoDate(date[7], date[6], date[5]);
        return day ? { text, key: `ustawa z ${day}` } : { text };
    }
    return { text: text.replace(TITLE_AFTER_STATUTE, "") };
}
// A tax treaty ("umowy o unikaniu podwójnego opodatkowania", "umowy polsko-kanadyjskiej", "umowy między
// Rzecząpospolitą Polską a Chinami"): a ratified international agreement, keyed by the other state
// ("upo kana"), unlike a contract ("umowy najmu"). null when the words are no treaty's.
const AVOIDANCE = /^umow\p{L}*\s+(?:z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.\s*)?(?:\([^)]{0,60}\)\s*)?(?:zawart\p{L}*\s+)?o\s+unikaniu\s+podwójnego\s+opodatkowania/iu;
const STATE = String.raw `(?:(?:Rząd\p{L}*|Republik\p{L}*|Królestw\p{L}*|Wielki\p{L}*\s+Księstw\p{L}*|Federacj\p{L}*|Konfederacj\p{L}*|Zjednoczon\p{L}*|Socjalistyczn\p{L}*|Ludow\p{L}*|Federaln\p{L}*|Islamsk\p{L}*|Arabsk\p{L}*|Rumuni\p{L}*\s*(?=$))\s+)*`;
const BETWEEN = new RegExp(String.raw `^(?:[^.;]|(?<=\d\s?r)\.){0,160}?(?:po)?między\s+(?:Rząd\p{L}*\s+)?(?:Polsk\p{L}*\s+Rzecz\p{L}*\s+Ludow\p{L}*|Rzecz\p{L}*\s+Polsk\p{L}*|Polsk\p{L}*)\s+a\s+${STATE}(\p{Lu}\p{L}+)`, "u");
// The states Poland has a tax treaty with, named after "umowy z" ("umowy z Cyprem"); "umowy z Wnioskodawcą" is a contract.
const COUNTRY = String.raw `(?:Cypr|Malt|Niem|Czech|Słowac|Austri|Szwajcar|Holandi|Niderland|Luksembur|Wielk\p{L}*\s+Brytani|Irlandi|Francj|Belgi|Dani|Szwecj|Norwegi|Finlandi|Hiszpani|Portugali|Włoch|Stan\p{L}*\s+Zjednoczon|USA|Kanad|Chin|Japoni|Indi|Rosj|Ukrain|Białoru|Litw|Łotw|Estoni|Węgr|Rumuni|Bułgari|Chorwacj|Słoweni|Grecj|Turcj|Izrael|Emirat|Singapur|Kore|Australi|Brazyli|Meksyk|Islandi|Serbi|Gruzj|Kazachstan|Egipt)\p{L}*`;
const stateKey = (name) => `upo ${name.normalize("NFD").replace(/[\u0300-\u036f]/gu, "").replace(/ł/gu, "l").toLowerCase().slice(0, 4)}`;
function treatyKey(text) {
    const adjective = /^[Uu]mow\p{L}*\s+(?:o\s+unikaniu\s+podwójnego\s+opodatkowania\s+)?polsko[-\s–]+(\p{Ll}{3,})/u.exec(text);
    if (adjective)
        return stateKey(adjective[1]);
    const partnered = new RegExp(String.raw `^[Uu]mow\p{L}*\s+(?:UPO\s+)?(?:zawart\p{L}*\s+)?z\s+${STATE}(${COUNTRY})`, "u").exec(text);
    if (partnered)
        return stateKey(partnered[1]);
    if (!/^[Uu]mow\p{L}*\s+(?:o\s+unikaniu|zawart|z\s+dnia|(?:po)?między\s+(?:Rząd\p{L}*\s+)?(?:Rzecz|Polsk))/u.test(text))
        return null;
    const between = BETWEEN.exec(text);
    if (between)
        return stateKey(between[1]);
    const avoidance = AVOIDANCE.exec(text);
    if (!avoidance)
        return null;
    const partner = new RegExp(String.raw `^\s*(?:\([^)]{0,60}\)\s*)?(?:zawart\p{L}*\s+)?z\s+${STATE}(\p{Lu}\p{L}+)`, "u").exec(text.slice(avoidance[0].length));
    return partner ? stateKey(partner[1]) : "upo";
}
/**
 * The act named right after a provision as a comparable key: a known act ("kc", "ppsa", "updop"),
 * an abbreviation not known ("ugn"), "ustawa o <stems>", the stems of "Prawo ...", "inna ustawa"
 * for "tej ustawy" and the like; null when none is named.
 */
const codeOnly = (act) => (act && (CODES.has(act) || act === "kpw") ? act : null);
export function actIdentity(rest) {
    const plain = undated(rest.replace(/^[\u00B9\u00B2\u00B3\u2070-\u2079]+/u, "").normalize("NFKC").replace(LEAD, "").replace(/^(ustaw[yąaie])o\s/u, "$1 o ").replace(/^(\p{Ll}{3,}(?:ej|ego|ym)|ww\.|w\/w)(?=ustaw)/u, "$1 "));
    if (plain.key)
        return plain.key;
    const text = plain.text;
    // A pointer word before a named act ("cyt. k.p.a.", "cytowanej Ordynacji podatkowej", "powołanej
    // u.p.d.o.f."): the act named after it. A pointer before a kind word is read below (POINTER).
    const lead = LEADING_POINTER.exec(text);
    if (lead && !POINTER.test(text)) {
        const inner = actIdentity(text.slice(lead[0].length));
        if (inner && !POINTING.has(inner))
            return inner;
    }
    const abbreviation = ABBREVIATION.exec(text);
    if (abbreviation) {
        const tokens = abbreviation[1].split(".").map((token) => token.trim().toLocaleLowerCase("pl")).filter(Boolean);
        if (NOT_ACT_FIRST.has(tokens[0]))
            tokens.length = 0;
        // A known code whose last letter is also a short word ("k.w.", "k.p.") stays whole.
        const whole = KEY_OF_ABBREVIATION.get(tokens.join(""));
        if (whole && tokens.length >= 2)
            return whole;
        while (tokens.length && NOT_ACT_TOKEN.test(tokens.at(-1)))
            tokens.pop();
        // "k.k. w zw. z": the dotted groups end at "k.k."; a glued word ("iart") is no letter of it.
        if (tokens.length >= 2 && tokens.every((token) => /^\p{L}{1,6}$/u.test(token))) {
            const joined = tokens.join("");
            return KEY_OF_ABBREVIATION.get(joined) ?? joined;
        }
    }
    // An acronym with capitals inside ("UoBiA", "uCOVID-19", "uPZP"): its letters as the key.
    const acronym = /^((?:u|U)(?:\p{Ll}{0,2}\p{Lu}[\p{L}]{0,6})(?:-\d{1,2})?)(?![\p{L}\d])/u.exec(text);
    if (acronym)
        return KEY_OF_ABBREVIATION.get(acronym[1].toLowerCase()) ?? acronym[1].toLowerCase();
    // A known act in mixed case ("PDoFizU", "UPDOP"), the VAT act by its tax ("art. 6 pkt 1 vatu").
    const mixed = /^([A-Za-z]{3,8})(?![\p{L}])/u.exec(text);
    if (mixed && /\p{Lu}/u.test(mixed[1]) && KEY_OF_ABBREVIATION.has(mixed[1].toLowerCase()))
        return KEY_OF_ABBREVIATION.get(mixed[1].toLowerCase());
    if (/^(?:VAT|vat(?:u|-u))(?![\p{L}])/u.test(text))
        return "uptu";
    // Copies that lost the dots ("art. 444 § 1 kc", "art. 266 § 1 kkw"): the codes only, never a short word.
    const upper = /^(OP|KP|KW|KC|KK|KPC|KPK|KPA)(?![\p{L}])/u.exec(text) ?? /^(KPC|KPA|KPK|KP|KC|KK)(?=w\s?zw|\p{Ll}{3,})/u.exec(text);
    if (upper)
        return KEY_OF_ABBREVIATION.get(upper[1].toLowerCase());
    const mixedGlued = /^(Kc|Kpc|Kpa|Kpk|Kk|Kro|Kp)(?=\p{Ll}{3,}|[wiz]\s)/u.exec(text) ?? /^(k\.\s?r\.\s?o)(?=\p{Ll}{3,}|[wiz]\s|i\s?\d)/u.exec(text);
    if (mixedGlued)
        return KEY_OF_ABBREVIATION.get(mixedGlued[1].toLowerCase().replace(/[.\s]/gu, ""));
    const bare = BARE.exec(text) ?? GLUED.exec(text);
    if (bare)
        return KEY_OF_ABBREVIATION.get(bare[1].toLowerCase().replace(/[.\s]/gu, ""));
    // "powołanej ustawy – Prawo o ...", "cyt. ustawy o VAT": the name after the pointer word wins.
    const pointer = POINTER.exec(text);
    if (pointer) {
        const after = text.slice(pointer[0].length);
        if (/^ustaw/iu.test(pointer[1])) {
            const inner = actIdentity(`ustawy${after}`);
            if (inner && !POINTING.has(inner))
                return inner;
            // "zmieniającej ustawy", "ustawy nowelizującej": the amending act, never the statute it amends.
            return /zmieniając|nowelizując/iu.test(pointer[0]) || inner === AMENDING ? AMENDING : "inna ustawa";
        }
        // "wspomnianego rozporządzenia z dnia 4 lutego 2014 r.": a dated or numbered act is that act, not the last of its kind.
        if (/^\s*(?:z\s+dnia|\(?(?:UE|WE|EWG|EU)\)?\s*(?:nr|\d)|nr\s*\d|\d+\/\d+)/u.test(after) && !/^(?:ustaw|kodeks)/iu.test(pointer[1])) {
            const inner = actIdentity(`${pointer[1]}${after}`);
            return inner && !POINTING.has(inner) ? inner : null;
        }
        // "powołanego Kodeksu postępowania administracyjnego": the code named after the pointer.
        if (/^kodeks/iu.test(pointer[1])) {
            const inner = actIdentity(`Kodeksu${after}`);
            if (inner && !POINTING.has(inner))
                return inner;
        }
        return kindPointer(pointer[1]) ?? "ten akt";
    }
    const treaty = treatyKey(text);
    if (treaty && treaty !== "upo")
        return treaty;
    // A bare kind word ("art. 16 ust. 3 Rozporządzenia", "art. 30 Konwencji"): the last act of that kind.
    if (/^(?:VI|szóst\p{L}*)\s+[Dd]yrektyw/u.test(text))
        return "dyrektywa 77/388";
    if (/^(?:I|[Pp]ierwsz\p{L}*)\s+[Dd]yrektyw\p{L}*\s+Rady(?:\s+(?:z\s+dnia\s+)?11\s+kwietnia\s+1967|\s*\(?67\/227|(?=[\s,.;)]))/u.test(text))
        return "dyrektywa 67/227";
    if (/^Akt(?:u|em)?(?![\p{L}])/u.test(text))
        return "ten akt";
    const kind = /^([Rr]ozporządzeni\p{L}*|[Dd]yrektyw\p{L}*|[Kk]onwencj\p{L}*|[Tt]raktat\p{L}*|[Kk]art\p{L}*|[Uu]kład\p{L}*|[Pp]rotokoł\p{L}*|[Dd]ekret\p{L}*|DEKRET\p{Lu}*)(?=\s*(?:[,.;:)]|$|\s+(?![A-ZĄĆĘŁŃÓŚŹŻ(]|nr\s|\d|z\s+dnia|Parlament|Rady|Komisji|w\s+sprawie|o\s|praw|nauczyciel)))/u.exec(text);
    // "dyrektywy horyzontalnej", "dyrektywy energetycznej": one directive by its name, not the last one cited.
    const byName = /^[Dd]yrektyw\p{L}*\s+(?!tej|tejże|niniejszej)(\p{Ll}{4,}(?:ej|iej))(?![\p{L}])/u.exec(text);
    if (byName)
        return `dyrektywa ${byName[1].slice(0, 4)}`;
    if (kind)
        return kindPointer(kind[1]);
    // "art. 121, art. 180 cyt. Ordynacji,": the tax ordinance (Ordynacja podatkowa) named alone.
    if (/^[Oo]rdynacj\p{L}*(?![\p{L}])(?!\s+(?:wyborcz|samorząd|do\s|sejm|senat|prezydent|gmin|powiat|wojew|rad|europ|celn|emerytal|kościel|szlachec))/u.test(text))
        return "op";
    // "art. 555 Kodeksu, do przekształcenia ...": the code last named.
    if (/^[Kk]odeks(?:u|em|ie|owi)?(?=\s*[,.;:)]|\s*$|\s+(?:w\s|i\s|oraz\s|stanowi|przewiduj|wedle|według|do\s|z\s(?!dnia)|na\s|nie\s|jest\s|określ))/u.test(text))
        return "ten kodeks";
    for (const act of KNOWN)
        if (act.name.test(text))
            return act.key;
    if (/^ustaw\p{L}*\s+(?:o\s+)?VAT(?![\p{L}])/u.test(text))
        return "uptu";
    if (/^ustaw\p{L}*\s+(?:o\s+)?(?:CIT|pdop|updop)(?![\p{L}])/u.test(text))
        return "updop";
    if (/^ustaw\p{L}*\s+(?:o\s+)?(?:PIT|pdof|updof)(?![\p{L}])/u.test(text))
        return "updof";
    if (/^ustaw\p{L}*\s+(?:o\s+)?(?:ptu|uptu)(?![\p{L}])/u.test(text))
        return "uptu";
    if (/^ustaw\p{L}*\s+zasadnicz/iu.test(text))
        return "konstytucja";
    const adjective = /^ustaw\p{L}*\s+(\p{Ll}+(?:owej|nej|skiej|ckiej|ciej|wej))(?![\p{L}])/u.exec(text);
    if (adjective && !/^(?:zmieniając|nowelizując|podatkow|szczególn|wprowadzając|powołan|cytowan|wymienion|omawian|tej)/u.test(adjective[1]))
        return `ustawa ${adjective[1].slice(0, 4)}`;
    if (/^ustaw\p{L}*(?![\p{L}])/iu.test(text)) {
        if (/^ustaw\p{L}*\s+(?:nowelizując|zmieniając)\p{L}*/iu.test(text))
            return AMENDING;
        // "ustawy K.p.a.", "ustawy k.p.c.": the code named right after the word.
        const code = /^ustaw\p{L}*\s+[-–]?\s*(?=\p{L}{1,6}\.)/u.exec(text);
        if (code) {
            const inner = actIdentity(text.slice(code[0].length));
            if (inner && KNOWN_ACT_KEYS.has(inner))
                return inner;
        }
        const titled = /^ustaw\p{L}*\s+(?:z\s+dnia\s+(?:\d{1,2}\s+\p{L}+\s+\d{4}|\[[^\]]{0,16}\]|\(\.\.\.\)|\.\.\.|…)\s*r\.\s*)?(?:[-–]\s*)?(Praw\p{L}*(?:\s+(?:o\s+)?\p{L}+){1,2})/u.exec(text);
        if (titled)
            return stems(titled[1]);
        const named = /^ustaw\p{L}*\s+(?:z\s+dnia\s+(?:\d{1,2}\s+\p{L}+\s+\d{4}|\[[^\]]{0,16}\]|\(\.\.\.\)|\.\.\.|…)\s*r\.\s*)?o\s+((?:\p{L}+\s*){1,3})/iu.exec(text);
        return named ? `ustawa o ${stems(named[1])}` : "inna ustawa";
    }
    // "Prawo budowlane", "prawa o notariacie", "Prawa przedsiębiorców"; not "Prawo do odliczenia" or "prawa strony".
    const lawText = text.replace(/^([Pp]raw[oa]\s+)(\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){0,2})/u, (_, word, title) => word + title.toLocaleLowerCase("pl"));
    const law = /^([Pp]raw[oa]\s+(?:o\s+\p{L}+(?:\s+\p{L}+)?|(?:przedsiębiorców|ochrony\s+środowiska|działalności\s+gospodarczej|zamówień\s+publicznych|własności\s+przemysłowej|wodne|łowieckie)|\p{Ll}+(?:ne|we|kie|cze|ckie|ego|ym)(?:\s+i\s+\p{Ll}+(?:ne|cze|ego))?(?=$|[^\p{L}]|poprzez|przez|w\s?zw)))/u.exec(lawText);
    if (law)
        return stems(law[1]);
    const introducing = /^Przepis\p{L}*\s+wprowadzając\p{L}*\s+((?:\S+\s*){1,5})/u.exec(text);
    if (introducing)
        return `przepisy wprowadzające ${stems(introducing[1].replace(/^ustaw\p{L}*\s+(?:[-–]\s*)?/u, ""))}`;
    const code = /^kodeks\p{L}*\s+(\p{Ll}+)/iu.exec(text);
    if (code && !/^(?:postępowania|karn|cywil|pracy|rodzinn|wykrocz|spółek|morsk|wyborcz)/u.test(code[1]))
        return `kodeks ${code[1].slice(0, 4)}`;
    if (/^dyrektyw\p{L}*\s+(?:(?:nr\s+)?112(?![\d/])|VAT|2006\/112)/iu.test(text))
        return "dyrektywa 2006/112";
    const namedDirective = /^[Dd]yrektyw\p{L}*\s+(\p{Lu}\p{Ll}+(?:nej|ej|owej|kiej))(?![\p{L}])/u.exec(text);
    if (namedDirective)
        return `dyrektywa ${namedDirective[1].toLocaleLowerCase("pl").slice(0, 4)}`;
    const convention = /^[Kk]onwencj\p{L}*\s+(?:(\p{Ll}+(?:skiej|ckiej|nej))(?![\p{L}])|o\s+((?:\p{L}+\s*){1,4}))/u.exec(text);
    if (convention)
        return convention[1] ? `konwencja ${convention[1].slice(0, 4)}` : `konwencja o ${stems(convention[2])}`;
    const decree = new RegExp(String.raw `^[Dd]ekret\p{L}*\s+(?:[^.;()]{0,60}?\s)?z\s+(?:dnia\s+)?(\d{1,2})\s+(${MONTH_WORDS})\s+(\d{4})`, "u").exec(text);
    const decreeDay = decree ? isoDate(decree[3], monthNumber(decree[2]) ?? 0, decree[1]) : null;
    if (decreeDay)
        return `dekret z ${decreeDay}`;
    const numbered = /^rozporządzeni\p{L}*\s+(?:\((?:UE|WE|EWG)\)\s+)?(?:nr\s+)?(\d{1,4}\/\d{2,4})(?![\d])/iu.exec(text);
    if (numbered)
        return `rozporządzenie ${numbered[1]}`;
    const regulation = /^rozporządzeni\p{L}*\s+(?:Parlamentu\s+Europejskiego\s+i\s+Rady|Rady|Komisji)\s+(?:\(?(?:UE|WE|EWG)\)?\s+)?(?:nr\s+)?(\d{1,4}\/\d{1,4})/iu.exec(text);
    if (regulation)
        return `rozporządzenie ${regulation[1]}`;
    const directive = /^dyrektyw\p{L}*\s+(?:(?:Parlamentu\s+Europejskiego\s+i\s+Rady|Rady|Komisji)\s+)?(?:\((?:UE|WE|EWG)\)\s+)?(?:nr\s+)?(\d{1,4}\/\d{1,4})/iu.exec(text);
    if (directive)
        return `dyrektywa ${directive[1]}`;
    // "rozporządzenia Ministra Finansów z dnia 28 marca 2011 r. w sprawie ...": its date names it.
    const ordinance = new RegExp(String.raw `^rozporządzeni\p{L}*\s+(?:[^.;()]{0,90}?\s)?z\s+dnia\s+(\d{1,2})\s+(${MONTH_WORDS})\s+(\d{4})`, "iu").exec(text);
    const day = ordinance ? isoDate(ordinance[3], monthNumber(ordinance[2]) ?? 0, ordinance[1]) : null;
    return day ? `rozporządzenie z ${day}` : null;
}
/** The key of an act as a person names it ("u.p.d.o.p.", "ustawa o podatku dochodowym od osób prawnych", "k.c."), for a filter. */
export function actQueryKey(act) {
    const text = act.trim().replace(/^ustawa\s/iu, "ustawy ").replace(/^kodeks\s/iu, "kodeksu ");
    const key = actIdentity(text);
    return key && !POINTING.has(key) ? key : null;
}
/** Which rule gave a "sentence" act (sentence, quote, idiom, repeat): for measurement only. */
export const ACT_RULE = new WeakMap();
const ACT_HEAD = /(?<![\p{L}])(?:ustaw|kodeks|rozporządzeni|praw[oaem]\s|ordynacj|konstytucj|dyrektyw|traktat|konwencj|kart\p{L}*\s+praw)/giu;
const ALIAS = /\((?:[^()]{0,160}?[;,]\s*)?(?:dalej(?:\s+(?:jako|też|również|zwan\p{L}*|w\s+skrócie|cyt\.?|powoływan\p{L}*))?|zwan\p{L}*\s+dalej|w\s+skrócie|dalej\s+w\s+skrócie)\s*(?:jako|też)?\s*[:\-–]?\s*[„"“']?([^()„”"“]{1,50}?)[”"“']?\s*\)/giu;
// Between the references of one list: a comma, "i", "oraz", "lub", "w zw. z", "w związku z", "a także".
const LIST_GAP = /^[\s,;]*(?:(?:i|oraz|lub|albo|a\s+także|jak\s+również|jak\s+i|a|w\s+zb\.?\s*z|w\s+zw\.?|na|do|z|ze|od|przez|w|we|w\s+zw\.?\s*z|w\s+związku\s+z|w\s+powiązaniu\s+z|w\s+zw\.?z|zw\.?\s*z|związku\s+z|tj\.|czy|bądź|względnie|ewentualnie|tudzież|[-–])[\s,]*)*$/iu;
const wordStems = (text) => text.toLocaleLowerCase("pl").normalize("NFKC").replace(/[.,;:]/gu, " ").split(/\s+/u).filter(Boolean).map((word) => word.slice(0, 4));
// The kind of act a word points to ("Rozporządzenia" -> the regulation last named).
const CODES = new Set(["kc", "kk", "kpc", "kpk", "kpa", "kp", "kro", "kw", "ksh", "kks", "kkw", "dkk"]);
const KINDS = [
    [/^rozporządzeni/iu, "to rozporządzenie", (act) => act.startsWith("rozporządzenie ") || act === "rodo"],
    [/^dyrektyw/iu, "ta dyrektywa", (act) => act.startsWith("dyrektywa ")],
    [/^konwencj/iu, "ta konwencja", (act) => act === "ekpc" || act.startsWith("konwencja ")],
    [/^traktat/iu, "ten traktat", (act) => act === "tfue" || act === "twe" || act === "tue"],
    [/^kart/iu, "ta karta", (act) => act === "kpp" || act === "kn"],
    [/^układ/iu, "ten układ", (act) => act.startsWith("układ ")],
    [/^protokoł/iu, "ten protokół", (act) => act.startsWith("protokół ")],
    [/^dekret/iu, "ten dekret", (act) => act.startsWith("dekret ")],
    [/^kodeks/iu, "ten kodeks", (act) => CODES.has(act) || act.startsWith("kodeks ")]
];
function kindPointer(word) {
    return KINDS.find(([pattern]) => pattern.test(word))?.[1] ?? null;
}
// What the words after a provision may name that is not an act: no act is inferred for it.
const NOT_AN_ACT = /^(?:(?:tej|tego|tych|niniejszej|niniejszego|powołan\p{L}*|wskazan\p{L}*|ww\.|cyt\.)\s+)?(?:umow\p{L}*|regulamin\p{L}*|statut\p{L}*|uchwał\p{L}*|porozumieni\p{L}*|zaleceń|zaleceni\p{L}*|decyzj\p{L}*|wytycznych|instrukcj\p{L}*|zarządzeni\p{L}*|aneks\p{L}*|SIWZ|specyfikacj\p{L}*|planu|miejscowego|projektu|wniosku|skargi|pozwu|apelacji|przepisów\s+porządkowych|układu\s+zbiorowego)(?![\p{L}])/iu;
// Words that point back to an act ("tej ustawy", "tego aktu"): the context names it.
const POINTING = new Set(["inna ustawa", "ten akt", AMENDING, ...KINDS.map(([, pointer]) => pointer)]);
// Codes, the constitution, EU and international acts: not what "tej ustawy" points back to.
const NOT_STATUTE = new Set(["konstytucja", "rodo", "kpk", "kpc", "kpa", "kkw", "kks", "kk", "kc", "kp", "kro", "kw", "ksh", "ekpc", "tfue", "tue", "twe", "kpp", "kpw", "kmp", "kwy"]);
const COURT_STATUTE = /^(?:praw o ustr sąd|przepisy wprowadzające \(\.\.\. po)/u;
const isStatute = (act) => !NOT_STATUTE.has(act) && !/^(?:rozporządzenie|dyrektywa|upo)(?:\s|$)/u.test(act);
/** One act under two keys: a title cut at another word ("ustawa o tran drog", "ustawa o tran dro"). */
const sameAct = (a, b) => a === b || ((a.startsWith("ustawa o ") || a.startsWith("praw o ")) && (a.startsWith(b) || b.startsWith(a) || a.slice(0, 14) === b.slice(0, 14)));
const KNOWN_KEYS = new Set(KNOWN.map((act) => act.key));
/**
 * Whether an act named after a reference is surely another act than the one inferred: a known act or
 * code, a statute named in words ("ustawy o ochronie przyrody", "Prawo o ustroju"), an EU act; an
 * unknown abbreviation ("uztwn", "u.t.d.") only against a known act, since it may be the inferred
 * statute's own abbreviation. Not a date alone ("ustawy z dnia 29 sierpnia 1997 r.") or a phrase
 * read as a law ("prawa majątkowego").
 */
const distinctAct = (other, act) => {
    if (/^(?:ustawa|rozporządzenie) z \d/u.test(other) || other.startsWith("ustawa o zmia") || other === AMENDING)
        return false;
    if (KNOWN_KEYS.has(other) || /^(?:ustawa o |praw o |dyrektywa |rozporządzenie |upo |konstytucja)/u.test(other))
        return true;
    return /^[\p{Ll}]{2,8}$/u.test(other) && KNOWN_KEYS.has(act);
};
/** Every act a text names, at the place it names it ("na podstawie ustawy z dnia ... o ...", "Kodeksu cywilnego"). */
export function actMentions(text) {
    const mentions = [];
    for (const head of text.matchAll(ACT_HEAD)) {
        const at = head.index ?? 0;
        const act = actIdentity(text.slice(at, at + 200));
        if (act && !POINTING.has(act))
            mentions.push({ at, act });
    }
    for (const word of text.matchAll(/(?<![\p{L}])umow\p{L}*/giu)) {
        const act = treatyKey(text.slice(word.index, word.index + 260));
        if (act && act !== "upo")
            mentions.push({ at: word.index, act });
    }
    return mentions.sort((a, b) => a.at - b.at);
}
/** The aliases a text defines ("(dalej: ustawa o VAT)", "(zwanej dalej „ustawą”)") with the act each stands for. */
export function actAliases(text) {
    const aliases = [];
    for (const match of text.matchAll(ALIAS)) {
        const alias = wordStems(match[1]);
        if (!alias.length || alias.length > 6)
            continue;
        const start = match.index ?? 0;
        const before = text.slice(Math.max(0, start - 320), start);
        // The act's whole title, not a word inside it ("ustawy ... o szczególnych rozwiązaniach ... Służby Więziennej (dalej: ...)"):
        // the earliest head in the same sentence, with no other provision between it and the bracket.
        const heads = [...before.matchAll(ACT_HEAD)].map((head) => head.index ?? 0).filter((head) => !/\.\s+\p{Lu}|art\.\s*\d/u.test(before.slice(head)));
        for (const head of heads) {
            const act = actIdentity(before.slice(head));
            if (act && !POINTING.has(act)) {
                aliases.push({ alias, act, at: start });
                break;
            }
        }
    }
    return aliases;
}
const SENTENCE_BREAK = /(?<![\s(](?:Dz|U|r|nr|Nr|poz|zm|późn|ust|pkt|art|lit|tj|ww|cyt|tzw|ok|m\.in|j\.t|t\.j|ze zm))[.;]\s+(?:\p{Lu}\p{Ll}|\d+\.\s)/u;
const LIST_TAIL = /^(?:[\s,)]*(?:(?:i|oraz|lub|albo|w\s+zw\.\s*z|w\s+związku\s+z|[-–])\s*)?(?:art\.?\s*)?\d+[a-z]{0,3}(?:\s*(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*\d*[a-z]?\)?)*)*[\s,)]*(?:i\s+n(?:ast)?\.\s*)?/iu;
const DOCUMENT_AFTER = /^(?:umow|konwencj|dyrektyw|rozporządze|regulamin|statut|uchwał|traktat|porozumie|ordynacj|konstytucj|kodeks|ustaw|załącznik|karty|decyzj)\p{L}*/iu;
const SAME_PROVISION = /[.;]\s+(?:W\s+myśl\s+(?:tego|powołanego|cytowanego|ww\.)|Zgodnie\s+z\s+(?:tym|powołanym|cytowanym)|Stosownie\s+do\s+(?:tego|powołanego)|Na\s+mocy\s+(?:tego|powołanego)|(?:Przepis|Artykuł)\s+ten)(?![\p{L}])/gu;
// The words of a statute before a reference to its own provision.
// The idiom may open a list ("z zastrzeżeniem art. 114, art. 119 ust. 4 oraz art. 124").
const LIST_TOKEN = String.raw `(?:art\.?|ust\.?|pkt\.?|lit\.?|§|\d+\p{Ll}{0,2}|[a-z]\)|[-–]|,|i|oraz|lub|albo)`;
const STATUTE_IDIOM = new RegExp(String.raw `(?:o\s+któr\p{L}+\s+mowa\s+w|określon\p{L}*\s+w|wymienion\p{L}*\s+w|z\s+zastrzeżeniem|przepisy|przepisów|zgodnie\s+z\s+(?:przepisami|trybem)|na\s+zasadach\s+określonych\s+w)(?:\s*${LIST_TOKEN}(?![\p{L}\d]))*\s*$`, "iu");
// The place of the quotation mark that opens a quote still open at `at` (none closes it before),
// at most 3000 characters back; null when `at` is not inside a quote.
const QUOTE_MARK = /(?<=^|[\s:(\[\/-])["„“«](?=\S)|(?<=\S)["”“»](?=[\s.,;:)\]?!]|$)/gu;
function quoteOpenedBefore(text, at) {
    const from = Math.max(0, at - 3000);
    let open = null;
    for (const mark of text.slice(from, at).matchAll(QUOTE_MARK)) {
        const place = from + mark.index;
        const opening = mark[0] === "„" || mark[0] === "«" || (mark[0] !== "”" && mark[0] !== "»" && (place === 0 || /[\s:(\[\/-]/u.test(text[place - 1])));
        open = opening ? place : null;
    }
    return open;
}
/**
 * The act of each provision reference of a text, given the references' [start, end) in it, in
 * order: named after it, by an alias defined before it, by the list it is part of, or by the
 * context (the act last named or aliased before it in the text). null when the text names no act
 * before it.
 */
export function resolveActs(text, spans) {
    const aliases = actAliases(text);
    // Not an act's provision: a contract's, a resolution's, or a commentary's ("Komentarz do art. 206").
    const blocked = spans.map(([start, end]) => NOT_AN_ACT.test(text.slice(end, end + 80).normalize("NFKC").replace(LEAD, "")) || /komentarz\p{L}*\s+do\s*$/iu.test(text.slice(Math.max(0, start - 30), start)));
    const own = spans.map(([start, end]) => {
        const rest = text.slice(end, end + 160);
        const lead = rest.normalize("NFKC").replace(LEAD, "");
        const words = wordStems(lead.slice(0, 80));
        // The longest alias defined before the reference that the words after it begin with.
        let aliased = null;
        let length = 0;
        for (const { alias, act, at } of aliases) {
            if (at > end || alias.length <= length)
                continue;
            if (alias.every((stem, i) => words[i] === stem)) {
                aliased = act;
                length = alias.length;
            }
        }
        // A copy that ran the code into the number ("art. 7091k.c.", "art. 96 § 3k.w."): the letter is the code's.
        const swallowed = /\d([a-z])$/u.exec(text.slice(start, end));
        const named = (swallowed && rest.startsWith(".") ? codeOnly(actIdentity(swallowed[1] + rest)) : null) ?? actIdentity(rest);
        // A generic word ("ustawy", "rozporządzenia") is the alias; an act's own name wins over one.
        if (aliased && (!named || POINTING.has(named) || (length > 1 && !KNOWN_ACT_KEYS.has(named))))
            return { act: aliased, source: "alias" };
        if (named)
            return { act: named, source: "named" };
        // Named just before it: "ustawa o wynalazczości w art. 125", "ustawy o ofercie (art. 87 pkt 5)".
        const before = /(?<![\p{L}])((?:[Uu]staw|[Kk]odeks|[Rr]ozporządzeni|[Dd]yrektyw|[Kk]onstytucj|[Oo]rdynacj|[Tt]raktat)\p{L}*\s[^.;()]{0,90}?|[A-Z]?[a-z]{1,4}\.(?:\s?[a-zA-Z]{1,4}\.){1,6})\s*(?:\(|w|we|wedle|według)\s*$/u.exec(text.slice(Math.max(0, start - 120), start));
        const prior = before ? actIdentity(before[1]) : null;
        return prior && !POINTING.has(prior) ? { act: prior, source: "named" } : { act: null, source: null };
    });
    // A list closes with its act: walk back, each reference without one takes the next one's.
    for (let i = spans.length - 2; i >= 0; i--) {
        if (own[i].act)
            continue;
        // A remark in brackets between them ("art. 10 (zasada zaufania), art. 11") is no break of the list.
        const gap = text.slice(spans[i][1], spans[i + 1][0]).normalize("NFKC").replace(LEAD, "").replace(/\((?![^()]*(?:ustaw|kodeks|Dz\.\s?U))[^()]{0,120}\)/gu, " ");
        const next = own[i + 1];
        if (next.act && LIST_GAP.test(gap.replace(/\bart\.?\s*$/iu, "")))
            own[i] = { act: next.act, source: "list" };
    }
    // "art. 10 ust. 3 ww. umowy", "art. 12 umowy, określenie ...": the tax treaty the text last spoke of,
    // when the last "umowa" before was that treaty (or pointed back to it), never after a contract's.
    const treatyAt = new Map();
    let treaty = null;
    for (const word of text.matchAll(/(?<![\p{L}])(?:[Uu]mow\p{L}*|UMOW\p{Lu}*|UPO(?![\p{L}]))/gu)) {
        const at = word.index;
        if (word[0] === "UPO") {
            treatyAt.set(at, treaty);
            continue;
        }
        const named = treatyKey(text.slice(at, at + 260));
        if (named)
            treaty = named === "upo" ? treaty : named;
        else if (!/(?:ww\.|cyt\.|tej|tejże|powołan\p{L}*|wskazan\p{L}*|przywołan\p{L}*|wspomnian\p{L}*|niniejszej|powyższ\p{L}*|tej\s+samej|przedmiotow\p{L}*)\s*$/iu.test(text.slice(Math.max(0, at - 25), at))
            && !/^umow\p{L}*(?=\s*[,.;:)]|\s+(?:określenie|stanowi|przewiduj|wynika|nie\s|w\s|i\s|oraz|zgodnie|należy|ma\s|dochod|dywidend|odsetk|należności|emerytur))/iu.test(text.slice(at, at + 40)))
            treaty = null;
        treatyAt.set(at, treaty);
    }
    own.forEach((resolved, index) => {
        if (resolved.act && resolved.act !== "upo")
            return;
        const lead = text.slice(spans[index][1], spans[index][1] + 120).normalize("NFKC").replace(LEAD, "");
        const pointer = /^(?:(?:ww\.|cyt\.|tej|tejże|powołan\p{L}*|wskazan\p{L}*|przywołan\p{L}*|wspomnian\p{L}*|niniejszej|powyższ\p{L}*|tej\s+samej|przedmiotow\p{L}*)\s+)?(?:umow\p{L}*|UPO(?![\p{L}]))/iu.exec(lead);
        if (!pointer)
            return;
        const at = text.indexOf(pointer[0].replace(/^.*?(?=umow|UPO)/isu, ""), spans[index][1]);
        const act = treatyAt.get(at);
        if (act) {
            resolved.act = act;
            resolved.source = "pointer";
        }
    });
    // The context: the act last named before, at a reference or anywhere ("na podstawie ustawy o ..."); "tej ustawy" only a statute's.
    const mentions = actMentions(text);
    let last = null;
    let statute = null;
    // The statute last cited by an article: "art. 41 ustawy" in a VAT ruling is the VAT act, not a statute named in passing.
    let citedStatute = null;
    const lastOf = {};
    let amending = null;
    const named = {};
    const seenAt = {};
    const note = (act, at) => {
        seenAt[act] = at;
        named[act] = (named[act] ?? 0) + 1;
        last = act;
        if (act.startsWith("ustawa o zmia"))
            amending = act;
        if (isStatute(act))
            statute = act;
        for (const [, pointer, belongs] of KINDS)
            if (belongs(act))
                lastOf[pointer] = act;
    };
    let cursor = 0;
    own.forEach((resolved, index) => {
        while (cursor < mentions.length && mentions[cursor].at < spans[index][0]) {
            note(mentions[cursor].act, mentions[cursor].at);
            cursor++;
        }
        if (resolved.act && !POINTING.has(resolved.act)) {
            note(resolved.act, spans[index][0]);
            if (isStatute(resolved.act))
                citedStatute = resolved.act;
            return;
        }
        if (blocked[index])
            return;
        const kind = KINDS.find(([, pointer]) => pointer === resolved.act);
        // A bare "ustawy" after the provision is the substantive statute of the case: never the court
        // procedure ("art. 33 ust. 2 ustawy" where the p.p.s.a. was cited last).
        const bare = resolved.act === "inna ustawa" && /^\s*ustaw/iu.test(text.slice(spans[index][1], spans[index][1] + 12));
        const statuteOf = (act) => (bare && act === "ppsa" ? null : act);
        // The court's own statutes cited in passing ("art. 1 § 1 ustawy - Prawo o ustroju sądów administracyjnych"),
        // or a statute named once beside one the ruling keeps naming: "ustawy" is the one it keeps naming, or open.
        const mainStatute = (act) => {
            if (!act)
                return act;
            const top = Object.entries(named).filter(([key]) => isStatute(key) && !COURT_STATUTE.test(key)).sort((a, b) => b[1] - a[1])[0];
            // The p.p.s.a. named far back is the court's procedure, not what "ww. ustawy" here points to.
            const far = act === "ppsa" && spans[index][0] - (seenAt[act] ?? 0) > 400;
            if (COURT_STATUTE.test(act) || far)
                return top && top[1] >= 2 ? top[0] : far ? act : null;
            return (named[act] ?? 0) <= 1 && top && top[0] !== act && top[1] >= 3 ? null : act;
        };
        const inherited = resolved.act === AMENDING ? amending : resolved.act === "inna ustawa" ? mainStatute(statuteOf(citedStatute) ?? statuteOf(statute)) : kind ? lastOf[kind[1]] ?? null : resolved.act === "ten akt" || !resolved.act ? last : null;
        if (inherited) {
            resolved.source = resolved.act ? "pointer" : "context";
            resolved.act = inherited;
        }
    });
    // A pointing word before the text names any act ("art. 5 ustawy" in a summary heading the ruling): the first one named after it.
    own.forEach((resolved, index) => {
        if (!resolved.act || !POINTING.has(resolved.act))
            return;
        const kind = KINDS.find(([, pointer]) => pointer === resolved.act);
        const wanted = (act) => !POINTING.has(act) && (resolved.act === AMENDING ? act.startsWith("ustawa o zmia") : resolved.act === "inna ustawa" ? isStatute(act) : kind ? kind[2](act) : true);
        const ahead = own.slice(index + 1).find((later) => later.source !== "context" && later.act && wanted(later.act))?.act
            ?? mentions.find((mention) => mention.at > spans[index][1] && wanted(mention.act))?.act;
        if (ahead) {
            resolved.act = ahead;
            resolved.source = "pointer";
        }
        else
            resolved.act = null;
    });
    // Not settled by the text: a guess from the context, or nothing named before it (and not a contract's).
    const unsettled = (resolved, index) => resolved.source === "context" || (!resolved.act && !blocked[index]);
    // An act named right after the reference, in its sentence, that differs from the one inferred
    // ("art. 16 ust. 2 uztwn", "art. 1 § 1 i 2 z dnia 25 lipca 2002 r. Prawo o ustroju", "art. 154 ut. 1
    // cyt. ustawy Prawo własności przemysłowej"): a typo kept the list from reading it, the inference
    // would give the act of the sentence before. CBOSA 2026-12-09: 5 of 7 errors of the sentence rule.
    const namedAhead = (index, act) => {
        // Past the reference and the list it heads ("art. 33 i 34, art. 62 ust. 1 i 2, art. 66 ust. 1"):
        // the first words after it, in its sentence.
        let last = index;
        while (last + 1 < spans.length && spans[last + 1][0] - spans[last][1] <= 40 && LIST_GAP.test(text.slice(spans[last][1], spans[last + 1][0])))
            last++;
        // Bare numbers continuing the list ("art. 120, 121 § 1, 122, 124 ... Ordynacji") belong to it too.
        let window = text.slice(spans[last][1], spans[last][1] + 400)
            .replace(/^(?:[\s,;–-]*(?:i|oraz|lub|albo|w\s+zw\.?\s*z)?\s*(?:§\s*)?\d+\p{Ll}{0,2}(?:\s*(?:§|ust\.?|pkt\.?|lit\.?|zd\.?)\s*[\d\p{Ll}]{1,4}(?![\p{L}]))*)+(?=[\s,;])/u, "")
            .slice(0, 90);
        // To the sentence's end or the next reference, whose act is its own.
        const stop = window.search(/[.;]\s+(?=\p{Lu})|[„“”"]|(?<![\p{L}])art\.?\s*\d/iu);
        if (stop >= 0)
            window = window.slice(0, stop + 1);
        // An acronym in capitals right after it that is no act this text knows ("art. 221 ust. 3 WKC").
        if (/^[\s,]*(?!(?:[IVX]{1,4}|RP|UE|WE|EWG|EU|NSA|WSA|SN|TK|ETS|TSUE|ZUS|KRUS|VAT|PIT|CIT)(?![\p{L}]))\p{Lu}{2,6}(?![\p{L}\d])(?!\.\p{L})/u.test(window) && !actIdentity(` ${window}`))
            return true;
        // The same for an abbreviation in lower case built like a statute's ("art. 2 updr").
        if (/^[\s,]*u(?!st)[b-df-hj-np-tv-zł]{2}\p{Ll}{0,3}(?![\p{L}\d.])/u.test(window) && !actIdentity(` ${window}`))
            return true;
        for (const start of window.matchAll(/(?:^|[\s,(\]])(?=[\p{L}])/gu)) {
            if (start.index > 25)
                break;
            const other = actIdentity(` ${window.slice(start.index + start[0].length)}`);
            if (!other || POINTING.has(other) || sameAct(other, act) || !distinctAct(other, act))
                continue;
            return true;
        }
        return false;
    };
    // A sentence ends at a full stop or semicolon before a capitalised word, not after an abbreviation
    // ("Dz. U. z 2012 r. Nr 177", "z późn. zm.)"); the next sentence that points back at the provision
    // ("W myśl tego artykułu", "Zgodnie z tym przepisem") continues it.
    // A sentence that paraphrases a cited provision ("Zgodnie z art. 41 ust. 1 ustawy o VAT stawka wynosi 22%,
    // z zastrzeżeniem art. 83, art. 119 ust. 7") names the act's own articles without it: the act of the
    // reference before them in that sentence, not the one last named anywhere. An amending act quotes
    // the provisions of the act it amends, so it is no anchor.
    own.forEach((resolved, index) => {
        if (!unsettled(resolved, index))
            return;
        for (let before = index - 1; before >= 0; before--) {
            const gap = text.slice(spans[before][1], spans[index][0]);
            if (gap.length > 400 || /[„”"]/u.test(gap) || SENTENCE_BREAK.test(gap.replace(SAME_PROVISION, "")))
                return;
            const anchor = own[before];
            // A nearer reference whose act is not settled ("art. 41 ust. 4 ustawy z 2004 r.") may be the
            // one meant: no older anchor is taken past it. A list member without an act is passed over.
            if (!anchor.act || anchor.source === "context" || anchor.source === null || POINTING.has(anchor.act)) {
                if (!LIST_GAP.test(text.slice(spans[before][1], spans[before + 1][0])))
                    return;
                continue;
            }
            if (/^ustawa o zmia/u.test(anchor.act) || /^(?:ustawa|rozporządzenie) z \d/u.test(anchor.act))
                return;
            // Another act named between them ("art. 6 K.p.a., ale w Konstytucji RP (art. 7)"), or right after
            // the reference and its list ("z art. 1, art. 2 i art. 3 umowy"), is the act meant.
            if (mentions.some((mention) => mention.at > spans[before][1] && mention.at < spans[index][0] && mention.act !== anchor.act))
                return;
            if (DOCUMENT_AFTER.test(text.slice(spans[index][1], spans[index][1] + 200).replace(LIST_TAIL, "")))
                return;
            if (namedAhead(index, anchor.act))
                return;
            resolved.act = anchor.act;
            resolved.source = "sentence";
            ACT_RULE.set(resolved, "sentence");
            return;
        }
    });
    // A quoted provision ("art. 7 ust. 1 ustawy: „Przez dostawę towarów, o której mowa w art. 5 ust. 1
    // pkt 1, rozumie się ...”") refers to its own act's articles without naming it (the drafting rule for
    // a reference within the same act): a reference inside the quote, with no other act named in it,
    // is of the act of the provision that opens the quote right before it.
    own.forEach((resolved, index) => {
        if (!unsettled(resolved, index))
            return;
        const start = spans[index][0];
        const inside = quoteOpenedBefore(text, start);
        if (inside === null)
            return;
        const opener = own.findLastIndex((other, i) => i < index && spans[i][1] <= inside && inside - spans[i][1] <= 150);
        if (opener < 0)
            return;
        const anchor = own[opener];
        if (!anchor.act || anchor.source === "context" || anchor.source === null || POINTING.has(anchor.act) || /^ustawa o zmia/u.test(anchor.act))
            return;
        const intro = text.slice(spans[opener][1], inside);
        if (/[„“”"«»]/u.test(intro) || SENTENCE_BREAK.test(`${intro} Xx`.replace(/\s+Xx$/u, "")) || /[.;]\s+\p{Lu}/u.test(intro))
            return;
        if (mentions.some((mention) => mention.at > inside && mention.at < start && mention.act !== anchor.act))
            return;
        if (DOCUMENT_AFTER.test(text.slice(spans[index][1], spans[index][1] + 200).replace(LIST_TAIL, "")))
            return;
        if (namedAhead(index, anchor.act))
            return;
        resolved.act = anchor.act;
        resolved.source = "sentence";
        ACT_RULE.set(resolved, "quote");
    });
    // A provision copied out without quotation marks refers to its own act's articles in the drafting
    // idioms of a statute ("o którym mowa w art. 86 ust. 2", "wymienionych w art. 21", "z zastrzeżeniem
    // art. 114", "Przepisy art. 3 ust. 1 ... stosuje się"): such a reference is of the act of the
    // provision last cited before it, at most 1500 characters back, with no other act named between.
    own.forEach((resolved, index) => {
        if (!unsettled(resolved, index))
            return;
        const start = spans[index][0];
        if (!STATUTE_IDIOM.test(text.slice(Math.max(0, start - 160), start)))
            return;
        let anchor = -1;
        for (let before = index - 1; before >= 0 && start - spans[before][1] <= 1500; before--) {
            const other = own[before];
            if (other.act && other.source && other.source !== "context") {
                anchor = before;
                break;
            }
        }
        if (anchor < 0)
            return;
        const act = own[anchor].act;
        if (POINTING.has(act) || /^ustawa o zmia/u.test(act))
            return;
        if (mentions.some((mention) => mention.at > spans[anchor][1] && mention.at < start && mention.act !== act))
            return;
        if (DOCUMENT_AFTER.test(text.slice(spans[index][1], spans[index][1] + 200).replace(LIST_TAIL, "")))
            return;
        if (namedAhead(index, act))
            return;
        resolved.act = act;
        resolved.source = "sentence";
        ACT_RULE.set(resolved, "idiom");
    });
    // The same provision cited again ("art. 19 ust. 4 ustawy o podatku dochodowym od osób prawnych. Zgodnie
    // z art. 19 ust. 4 jeżeli ..."): the act it was cited with, with no other act named between.
    const cited = spans.map(([start, end]) => text.slice(start, end).toLowerCase().replace(/[\s.]/gu, ""));
    own.forEach((resolved, index) => {
        if (!unsettled(resolved, index) || !/\d\D+\d/u.test(cited[index]))
            return;
        for (let before = index - 1; before >= 0 && spans[index][0] - spans[before][1] <= 3000; before--) {
            const anchor = own[before];
            if (cited[before] !== cited[index] || !anchor.act || !anchor.source || anchor.source === "context" || POINTING.has(anchor.act))
                continue;
            if (mentions.some((mention) => mention.at > spans[before][1] && mention.at < spans[index][0] && mention.act !== anchor.act))
                return;
            if (namedAhead(index, anchor.act))
                return;
            resolved.act = anchor.act;
            resolved.source = "sentence";
            ACT_RULE.set(resolved, "repeat");
            return;
        }
    });
    // One key per statute in a text: "ustawa o służ więz post" (a title run into the sentence) is "ustawa o służ więz".
    const titles = [...new Set(own.map((resolved) => resolved.act).filter((act) => !!act && act.startsWith("ustawa o ")))];
    for (const resolved of own) {
        if (!resolved.act?.startsWith("ustawa o "))
            continue;
        const shorter = titles.filter((title) => title !== resolved.act && resolved.act.startsWith(`${title} `) && title.split(" ").length >= 3);
        if (shorter.length)
            resolved.act = shorter.sort((a, b) => a.length - b.length)[0];
    }
    return own;
}
/**
 * The act of each provision reference in a whole text, looked up by a sentence of it (as split
 * after collapsing whitespace) and the reference's place in that sentence. `reference` is the
 * caller's provision pattern (global), so the references are the ones the caller finds.
 */
export function actResolver(text, reference) {
    const flat = text.replace(/\s+/gu, " ");
    const pattern = new RegExp(reference.source, reference.flags.includes("g") ? reference.flags : `${reference.flags}g`);
    const matches = [...flat.matchAll(pattern)];
    const spans = matches.map((match) => [match.index ?? 0, (match.index ?? 0) + match[0].length]);
    const resolved = resolveActs(flat, spans);
    const byStart = new Map(spans.map(([start], index) => [start, resolved[index]]));
    const placed = new Map();
    return (sentence, index) => {
        let at = placed.get(sentence);
        if (at === undefined) {
            at = flat.indexOf(sentence);
            placed.set(sentence, at);
        }
        return at < 0 ? null : byStart.get(at + index) ?? null;
    };
}
/** The act of a resolved reference when the text itself settles it (named, alias, list, pointer); null for a guess from the context. */
export const settledAct = (resolved) => (resolved && resolved.source && resolved.source !== "context" ? resolved.act : null);
