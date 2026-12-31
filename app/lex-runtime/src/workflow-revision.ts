// A correction of a closed step of a running case workflow (user 2026-12-21): "pominąłeś świadka w mapie
// faktów", "wróć do Przejścia I i uwzględnij protokół", "przebuduj kwalifikację", "chodziło o 15 000 zł".
// In the chat the model goes back to the step it is told; the application went on with the next step
// (a reply to the current step at most) and kept a changed fact only in the register. Now the command
// names its step (the step it names, else the step that establishes the facts for a changed fact, else
// the last closed one), that step and every later one open again (CP-GATE §7.2) and the step runs with
// the command as its own element.
import { MAX_WORK_LABEL } from "./case-work.js";
import { continuesPipeline, startsNewMatter } from "./pleading-standard.js";
import { languageRemark } from "./pleading-text-edit.js";

export type RevisionWorkflow =
  | "COURT_ANALYSIS_V1"
  | "CONTRACT_ANALYSIS_V1"
  | "CHRONOLOGY_V1"
  | "PROCESS_PLEADING_V1"
  | "EVIDENCE_ANALYSIS_V1"
  | "WITNESS_QUESTIONING_V1";

export type WorkflowRevision = {
  checkpoint: string;
  label: string;
  // NAMED: the step the command names; FACTS: a changed or missing fact, the step establishing facts;
  // LAST: a complaint about the work done, the last closed step.
  basis: "NAMED" | "FACTS" | "LAST";
  text: string;
};

type Catalog = { order: readonly string[]; facts: readonly string[]; aliases: Record<string, RegExp>; labels: Record<string, string> };

const W = "(?![\\p{L}])";
const alias = (source: string): RegExp => new RegExp(`(?<![\\p{L}])(?:${source})${W}`, "iu");
const PASS = "przej(?:ście|ścia|ściu|ściem|scie|scia)";
// A Roman numeral only in capitals: "Wróć do drugiego przejścia i popraw" read the conjunction as Przejście I and
// opened the whole analysis again (probe 2026-12-22).
const ROMAN = (source: string): RegExp => new RegExp(`(?<![\\p{L}])[Pp]rzej(?:ście|ścia|ściu|ściem)\\s+${source}(?![\\p{L}])`, "u");
const either = (...patterns: RegExp[]): RegExp => ({ test: (text: string) => patterns.some((pattern) => pattern.test(text)) }) as RegExp;

const CATALOGS: Record<RevisionWorkflow, Catalog> = {
  COURT_ANALYSIS_V1: {
    order: ["SD_VER_COMPLETE", "PASS_I_ISOLATION_CLEAN", "PASS_II_SOURCES_VERIFIED", "FIRST_VERIFICATION_COMPLETE", "FINAL_VERIFICATION_COMPLETE", "FINAL_GATE_APPROVED", "FINAL_REPORT_PRESENTED", "SITUATIONAL_REPORT_PRESENTED", "PROCESS_PLEADING_OFFER_PRESENTED"],
    facts: ["PASS_I_ISOLATION_CLEAN", "SD_VER_COMPLETE"],
    aliases: {
      SD_VER_COMPLETE: alias("skan\\p{L}*\\s+(?:dowod\\p{L}*|akt|kompletno\\p{L}*)|kompletno\\p{L}*\\s+(?:akt|plik\\p{L}*)|inwentaryzacj\\p{L}*|SD[- ]VER"),
      PASS_I_ISOLATION_CLEAN: either(ROMAN("I"), alias(`${PASS}\\s+(?:1|pierwsz\\p{L}*)|pierwsz\\p{L}*\\s+${PASS}|map\\p{L}*\\s+fakt\\p{L}*|ustale\\p{L}*\\s+fakt\\p{L}*|stan\\p{L}*\\s+faktyczn\\p{L}*`)),
      PASS_II_SOURCES_VERIFIED: either(ROMAN("II"), alias(`${PASS}\\s+(?:2|drugi\\p{L}*)|drugi\\p{L}*\\s+${PASS}|kwalifikacj\\p{L}*|podstaw\\p{L}*\\s+prawn\\p{L}*|macierz\\p{L}*\\s+fakt\\p{L}*\\s*(?:[-–—]|i)?\\s*norm\\p{L}*`)),
      FIRST_VERIFICATION_COMPLETE: either(ROMAN("III"), alias(`${PASS}\\s+(?:3|trzeci\\p{L}*)|trzeci\\p{L}*\\s+${PASS}|adwersar\\p{L}*|adversari\\p{L}*|perspektyw\\p{L}*\\s+sędzi\\p{L}*|kontrargument\\p{L}*|macierz\\p{L}*\\s+strategiczn\\p{L}*|weryfikacj\\p{L}*\\s+pierwsz\\p{L}*|pierwsz\\p{L}*\\s+weryfikacj\\p{L}*`)),
      FINAL_VERIFICATION_COMPLETE: either(ROMAN("IV"), alias(`${PASS}\\s+(?:4|czwart\\p{L}*)|czwart\\p{L}*\\s+${PASS}|autokorekt\\p{L}*|weryfikacj\\p{L}*\\s+ostateczn\\p{L}*|(?:drug|ostateczn)\\p{L}*\\s+weryfikacj\\p{L}*`)),
      FINAL_GATE_APPROVED: alias("bramk\\p{L}*\\s+(?:przed\\s+raportem|końcow\\p{L}*)"),
      FINAL_REPORT_PRESENTED: alias("raport\\p{L}*\\s+końcow\\p{L}*|ocen\\p{L}*\\s+szans|predykcj\\p{L}*"),
      SITUATIONAL_REPORT_PRESENTED: alias("raport\\p{L}*\\s+sytuacyjn\\p{L}*"),
      PROCESS_PLEADING_OFFER_PRESENTED: alias("(?:propozycj|ofert)\\p{L}*\\s+pism\\p{L}*")
    },
    labels: {
      SD_VER_COMPLETE: "skan kompletności akt",
      PASS_I_ISOLATION_CLEAN: "Przejście I: mapa faktów",
      PASS_II_SOURCES_VERIFIED: "Przejście II: kwalifikacja prawna",
      FIRST_VERIFICATION_COMPLETE: "Przejście III: analiza adwersaryjna",
      FINAL_VERIFICATION_COMPLETE: "Przejście IV: autokorekta i weryfikacja",
      FINAL_GATE_APPROVED: "bramka przed raportem",
      FINAL_REPORT_PRESENTED: "raport końcowy",
      SITUATIONAL_REPORT_PRESENTED: "raport sytuacyjny",
      PROCESS_PLEADING_OFFER_PRESENTED: "propozycja pisma procesowego"
    }
  },
  CONTRACT_ANALYSIS_V1: {
    order: ["AU-F0", "AU-GAP", "AU-POV", "AU-ROUTE", "AU-A", "AU-B", "AU-C", "AU-D", "AU-F", "AU-GENCORE", "AU-GENBUILD", "AU-GENSHARED", "AU-HYBRID", "AU-POST", "AU-STRIP", "AU-DISC"],
    facts: ["AU-A", "AU-F0"],
    aliases: {
      "AU-F0": alias("intake\\p{L}*"),
      "AU-GAP": alias("brak\\p{L}*\\s+danych"),
      "AU-POV": alias("(?:weryfikacj\\p{L}*\\s+)?podmiot\\p{L}*\\s+umowy|stron\\p{L}*\\s+umowy"),
      "AU-ROUTE": alias("(?:wyb\\p{L}*\\s+)?modu\\p{L}*\\s+dla\\s+typu|typ\\p{L}*\\s+umowy"),
      "AU-A": alias("modu\\p{L}*\\s+A|identyfikacj\\p{L}*\\s+dokumentu"),
      "AU-B": alias("modu\\p{L}*\\s+B|analiz\\p{L}*\\s+klauzul|klauzul\\p{L}*\\s+(?:niedozwolon|ryzykown|abuzywn)\\p{L}*"),
      "AU-C": alias("modu\\p{L}*\\s+C|zgodno\\p{L}*\\s+z\\s+prawem"),
      "AU-D": alias("modu\\p{L}*\\s+D|balans\\p{L}*"),
      "AU-F": alias("modu\\p{L}*\\s+F|raport\\p{L}*\\s+końcow\\p{L}*"),
      "AU-GENCORE": alias("rdze\\p{L}*\\s+umowy"),
      "AU-GENBUILD": alias("tre\\p{L}*\\s+(?:umowy|dokumentu)"),
      "AU-GENSHARED": alias("modu\\p{L}*\\s+dodatkow\\p{L}*"),
      "AU-HYBRID": alias("walidacj\\p{L}*\\s+hybrydow\\p{L}*"),
      "AU-STRIP": alias("znacznik\\p{L}*\\s+weryfikacji"),
      "AU-POST": alias("kontrol\\p{L}*\\s+końcow\\p{L}*"),
      "AU-DISC": alias("zastrze\\p{L}*")
    },
    labels: {
      "AU-F0": "zebranie informacji", "AU-GAP": "braki danych", "AU-POV": "weryfikacja podmiotów umowy", "AU-ROUTE": "wybór modułu dla typu umowy",
      "AU-A": "Moduł A: identyfikacja dokumentu", "AU-B": "Moduł B: analiza klauzul", "AU-C": "Moduł C: zgodność z prawem", "AU-D": "Moduł D: balans umowy",
      "AU-F": "Moduł F: raport końcowy", "AU-GENCORE": "generowanie: rdzeń", "AU-GENBUILD": "generowanie: treść", "AU-GENSHARED": "generowanie: moduły dodatkowe",
      "AU-HYBRID": "walidacja hybrydowa", "AU-POST": "kontrola końcowa", "AU-STRIP": "usunięcie znaczników weryfikacji", "AU-DISC": "zastrzeżenie i rejestr kroków"
    }
  },
  CHRONOLOGY_V1: {
    order: ["DOCUMENT_INVENTORY_COMPLETE", "THREAD_IDENTIFICATION_COMPLETE", "EVENT_EXTRACTION_COMPLETE", "TEMPORAL_GATE_COMPLETE", "CONTRADICTION_INDEX_COMPLETE", "CHRONOLOGY_REPORT_COMPLETE"],
    facts: ["EVENT_EXTRACTION_COMPLETE", "DOCUMENT_INVENTORY_COMPLETE"],
    aliases: {
      DOCUMENT_INVENTORY_COMPLETE: alias("inwentaryzacj\\p{L}*|(?:wykaz|list)\\p{L}*\\s+dokument\\p{L}*"),
      THREAD_IDENTIFICATION_COMPLETE: alias("wątk\\p{L}*|wątek"),
      EVENT_EXTRACTION_COMPLETE: alias("ekstrakcj\\p{L}*|zdarze\\p{L}*|zdarzenie|korelacj\\p{L}*\\s+finansow\\p{L}*"),
      TEMPORAL_GATE_COMPLETE: alias("bramk\\p{L}*\\s+czasow\\p{L}*|OŚ-GATE|siatk\\p{L}*\\s+interwał\\p{L}*|chwil\\p{L}*\\s+oceny"),
      // LUKI CZASOWE are written with the index of contradictions (chronologia-sprawy-v1, FORMAT RAPORTU).
      CONTRADICTION_INDEX_COMPLETE: alias("(?:indeks\\p{L}*\\s+)?sprzeczno\\p{L}*|luk\\p{L}*\\s+czasow\\p{L}*"),
      CHRONOLOGY_REPORT_COMPLETE: alias("raport\\p{L}*\\s+chronologiczn\\p{L}*|oś\\s+czasu|osi\\s+czasu")
    },
    labels: {
      DOCUMENT_INVENTORY_COMPLETE: "inwentaryzacja dokumentów", THREAD_IDENTIFICATION_COMPLETE: "wątki prawne", EVENT_EXTRACTION_COMPLETE: "ekstrakcja zdarzeń",
      TEMPORAL_GATE_COMPLETE: "bramka czasowa", CONTRADICTION_INDEX_COMPLETE: "indeks sprzeczności", CHRONOLOGY_REPORT_COMPLETE: "raport chronologiczny"
    }
  },
  PROCESS_PLEADING_V1: {
    order: ["CP-1a", "CP-1b", "CP-1c-skan", "CP-PD", "CP-FSL-D", "CP-1c-macierz", "CP-1c-lancuch", "CP-1d-anomalie", "CP-1d", "CP-W1", "CP-PRE-W2", "CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"],
    facts: ["CP-1a"],
    aliases: {
      "CP-1a": alias("ram\\p{L}*\\s+(?:sprawy|roszczeni\\p{L}*)|roszczeni\\p{L}*|walidacj\\p{L}*\\s+(?:roszcze|twierdze)\\p{L}*|tez\\p{L}*\\s+centraln\\p{L}*"),
      "CP-1b": alias("strategi\\p{L}*"),
      "CP-1c-skan": alias("skan\\p{L}*\\s+dowod\\p{L}*"),
      "CP-PD": alias("plan\\p{L}*\\s+(?:porcj|dowod)\\p{L}*"),
      "CP-FSL-D": alias("FSL(?:-D)?|(?:przypisani|powiązani)\\p{L}*\\s+(?:dowod|fakt)\\p{L}*"),
      "CP-1d": alias("poszlak\\p{L}*"),
      "CP-W1": alias("(?:raport\\p{L}*\\s+)?W1|map\\p{L}*\\s+przepis\\p{L}*|ram\\p{L}*\\s+pisma"),
      "CP-PRE-W2": alias("PRE-W2|bramk\\p{L}*\\s+przed\\s+(?:W2|projektem)|weryfikacj\\p{L}*\\s+przed\\s+projektem"),
      "CP-1c-macierz": alias("macierz\\p{L}*\\s+dow\\p{L}*"),
      "CP-1c-lancuch": alias("łańcuch\\p{L}*\\s+dowodow\\p{L}*"),
      "CP-1d-anomalie": alias("anomali\\p{L}*"),
      // "…i dodaj do pisma", "uwzględnij w piśmie": the draft written in CP-ATAK (W2) runs again with it.
      "CP-ATAK": alias("projekt\\p{L}*|uzasadnieni\\p{L}*|petit\\p{L}*|żądani\\p{L}*|nagłówe?k\\p{L}*|wnios\\p{L}*\\s+dowodow\\p{L}*|atak\\p{L}*\\s+na\\s+projekt|(?:do|w)\\s+(?:(?:tym|tego|treści)\\s+)?(?:pisma|piśmie)"),
      "CP-PODMIOT": alias("podmiot\\p{L}*|adres\\p{L}*\\s+sądu"),
      "CP-QUALITY": alias("jako\\p{L}*\\s+prawn\\p{L}*|weryfikacj\\p{L}*\\s+przepis\\p{L}*"),
      "CP-AUDYT": alias("audyt\\p{L}*"),
      "CP-PEER": alias("recenzj\\p{L}*|peer")
    },
    labels: {
      "CP-1a": "weryfikacja roszczenia", "CP-1b": "wybór strategii", "CP-1c-skan": "przegląd kompletności dowodów", "CP-PD": "uporządkowanie dowodów",
      "CP-FSL-D": "powiązanie faktów z dokumentami", "CP-1c-macierz": "zestawienie dowodów i twierdzeń", "CP-1c-lancuch": "łańcuch dowodowy",
      "CP-1d-anomalie": "nieprawidłowości w dokumentach", "CP-1d": "poszlaki i kontekst", "CP-W1": "rama pisma i strategia", "CP-PRE-W2": "weryfikacja przed projektem",
      "CP-ATAK": "projekt pisma i jego krytyczny przegląd", "CP-PODMIOT": "kontrola stron i podmiotów", "CP-QUALITY": "kontrola jakości prawnej",
      "CP-AUDYT": "kontrola końcowa", "CP-PEER": "recenzja końcowa"
    }
  },
  EVIDENCE_ANALYSIS_V1: {
    order: ["AD-KROK0-BLOKADA", "AD-KROK0a-MODE", "AD-KROK0b-SDVER", "AD-KROK0c-STINIT", "AD-KROK1-INTAKE", "AD-KROK2-ROUTER", "AD-BLOKG-STRONY", "AD-BLOKJ-LAPSUSY", "AD-BLOKH-DIS", "AD-KROK3-WYKONANIE", "AD-KROK4-DASHBOARD"],
    facts: ["AD-KROK1-INTAKE"],
    aliases: {
      // "krok 0", not "krok 0a/0b/0c".
      "AD-KROK0-BLOKADA": alias("krok\\p{L}*\\s+0|kontrol\\p{L}*\\s+wstępn\\p{L}*|blokad\\p{L}*\\s+wstępn\\p{L}*"),
      "AD-KROK1-INTAKE": alias("intake\\p{L}*|krok\\p{L}*\\s+1"),
      "AD-BLOKG-STRONY": alias("stron\\p{L}*\\s+(?:sprawy|postępowania)|blok\\p{L}*\\s+G|rejestr\\p{L}*\\s+(?:stron|osób|świadków)\\p{L}*"),
      "AD-BLOKJ-LAPSUSY": alias("lapsus\\p{L}*|blok\\p{L}*\\s+J"),
      "AD-KROK0a-MODE": alias("tryb\\p{L}*\\s+(?:analizy|na\\s+(?:jedno|dwu)stronn\\p{L}*)|MODE|krok\\p{L}*\\s+0\\s?a"),
      "AD-KROK0b-SDVER": alias("krok\\p{L}*\\s+0\\s?b|skan\\p{L}*\\s+(?:dowod\\p{L}*|akt|kompletno\\p{L}*)|kompletno\\p{L}*\\s+(?:akt|plik\\p{L}*)"),
      "AD-KROK0c-STINIT": alias("krok\\p{L}*\\s+0\\s?c|rejestr\\p{L}*\\s+kroków"),
      "AD-KROK3-WYKONANIE": alias("ocen\\p{L}*\\s+dowod\\p{L}*|macierz\\p{L}*\\s+dowodow\\p{L}*|map\\p{L}*\\s+pokryci\\p{L}*|pokryci\\p{L}*\\s+przesłan\\p{L}*|krok\\p{L}*\\s+3"),
      "AD-KROK2-ROUTER": alias("wyb\\p{L}*\\s+modu\\p{L}*|router\\p{L}*|krok\\p{L}*\\s+2"),
      "AD-BLOKH-DIS": alias("(?:kwesti|spraw)\\p{L}*\\s+sporn\\p{L}*|blok\\p{L}*\\s+H"),
      "AD-KROK4-DASHBOARD": alias("podsumowani\\p{L}*|dashboard\\p{L}*|krok\\p{L}*\\s+4")
    },
    labels: {
      "AD-KROK0-BLOKADA": "kontrola wstępna", "AD-KROK0a-MODE": "wybór trybu analizy", "AD-KROK0b-SDVER": "skan kompletności plików", "AD-KROK0c-STINIT": "rejestr kroków",
      "AD-KROK1-INTAKE": "zebranie informacji", "AD-KROK2-ROUTER": "wybór modułów oceny", "AD-BLOKG-STRONY": "rejestr stron i świadków", "AD-BLOKJ-LAPSUSY": "lapsusy autorskie",
      "AD-BLOKH-DIS": "kwestie sporne", "AD-KROK3-WYKONANIE": "ocena dowodów", "AD-KROK4-DASHBOARD": "podsumowanie"
    }
  },
  WITNESS_QUESTIONING_V1: {
    order: ["PRE-W1a-SD-VER", "PRE-W1a.4-RZ-SHOW", "KROK-PRE-W1-INTELLIGENCE", "KROK-0-KONTEKST", "W1-INTAKE", "W1-SUPPLEMENT", "W2-THESES-AND-MODEL", "CHECKPOINT-W2", "W3-QUESTIONS", "W4-REHEARSAL", "W5-BINDER", "W6-LIVE-DIRECT"],
    facts: ["W1-INTAKE", "KROK-0-KONTEKST"],
    aliases: {
      "KROK-0-KONTEKST": alias("kontekst\\p{L}*"),
      "W1-INTAKE": alias("intake\\p{L}*|charakterystyk\\p{L}*\\s+świadka|etap\\p{L}*\\s+W1"),
      "W2-THESES-AND-MODEL": alias("tez\\p{L}*|teza|etap\\p{L}*\\s+W2|model\\p{L}*\\s+przesłuchani\\p{L}*"),
      "CHECKPOINT-W2": alias("podsumowani\\p{L}*\\s+W2"),
      "W3-QUESTIONS": alias("pytani\\p{L}*|pytań|etap\\p{L}*\\s+W3"),
      "W4-REHEARSAL": alias("prób\\p{L}*|próba|etap\\p{L}*\\s+W4"),
      "W5-BINDER": alias("segregator\\p{L}*|binder\\p{L}*|etap\\p{L}*\\s+W5"),
      "W6-LIVE-DIRECT": alias("etap\\p{L}*\\s+W6|wsparci\\p{L}*\\s+na\\s+sali"),
      "PRE-W1a-SD-VER": alias("skan\\p{L}*\\s+(?:dowod\\p{L}*|akt)|kompletno\\p{L}*\\s+(?:akt|plik\\p{L}*)"),
      "KROK-PRE-W1-INTELLIGENCE": alias("rozpoznani\\p{L}*\\s+(?:sprawy|akt)|wywiad\\p{L}*|profil\\p{L}*\\s+świadka|map\\p{L}*\\s+wiedzy(?:\\s+świadka)?"),
      "W1-SUPPLEMENT": alias("uzupełnieni\\p{L}*\\s+(?:profilu|W1)"),
      "PRE-W1a.4-RZ-SHOW": alias("list\\p{L}*\\s+(?:plik\\p{L}*|załącznik\\p{L}*)")
    },
    labels: {
      "PRE-W1a-SD-VER": "skan kompletności akt", "PRE-W1a.4-RZ-SHOW": "lista załączników", "KROK-PRE-W1-INTELLIGENCE": "rozpoznanie akt", "KROK-0-KONTEKST": "kontekst procesowy",
      "W1-INTAKE": "charakterystyka świadka", "W1-SUPPLEMENT": "uzupełnienie profilu świadka", "W2-THESES-AND-MODEL": "tezy i model przesłuchania", "CHECKPOINT-W2": "zatwierdzenie tez",
      "W3-QUESTIONS": "pytania", "W4-REHEARSAL": "próba przesłuchania", "W5-BINDER": "segregator na rozprawę", "W6-LIVE-DIRECT": "wsparcie na sali"
    }
  }
};

// A command to change done work (a verb of change), or a complaint about it.
const CHANGE = alias(
  "popraw\\p{L}*|uzupełnij|uzupełnić|przebuduj\\p{L}*|powtórz\\p{L}*|ponów\\p{L}*|wykonaj\\s+ponownie|zrób\\s+ponownie|zrób\\s+jeszcze\\s+raz|wróć\\s+do|wróćmy\\s+do|cofnij\\p{L}*|zmień\\p{L}*|dodaj\\p{L}*|usuń\\p{L}*|uwzględnij\\p{L}*|przelicz\\p{L}*|przeanalizuj\\s+ponownie|przeredaguj\\p{L}*|skoryguj\\p{L}*|nie\\s+zgadzam\\s+się"
);
const COMPLAINT = alias(
  "pominął\\p{L}*|pominięt\\p{L}*|pominięcie|nie\\s+uwzględni\\p{L}*|nie\\s+wziął\\p{L}*\\s+pod\\s+uwagę|brakuje|zabrakło|brak\\s+(?:w|jest)|przeoczy\\p{L}*|błędnie|źle\\s+(?:ustal|oceni|przyj|policz|zakwalifik)\\p{L}*|niepoprawn\\p{L}*|nieprawidłow\\p{L}*"
);
// A changed or new fact of the case: a correction or a supplement with a fact in it.
const FACT_CUE = alias(
  "chodziło\\s+o|powinno\\s+być|ma\\s+być|właściwie\\s+(?:to\\s+)?(?:jest|był\\p{L}*)|w\\s+rzeczywistości|okazało\\s+się|uzupełniam|dosyłam\\s+informacj\\p{L}*|nowy\\s+fakt|nowe\\s+fakty|nie\\s+\\S+,?\\s+(?:tylko|lecz|ale)"
);
const FACT_CONTENT =
  /\d|(?<![\p{L}])(?:umow\p{L}*|ustn\p{L}*|pisemn\p{L}*|zapłac\p{L}*|doręcz\p{L}*|świad\p{L}*|pozwan\p{L}*|powód\p{L}*|powod\p{L}*|stron\p{L}*|termin\p{L}*|data|dat\p{L}*|kwot\p{L}*|zł|euro|faktur\p{L}*|protokoł\p{L}*|protokół)(?![\p{L}])/iu;
// Forward only: the interjection's ground (workflow-interjection.ts), not a change of done work.
const FORWARD_ONLY = alias("w\\s+(?:dalszych|kolejnych|następnych|następnym|kolejnym)\\s+(?:krok\\p{L}*|etap\\p{L}*|część\\p{L}*)|od\\s+teraz|odtąd|na\\s+przyszłość");
// A step's own code, in any spelling of its letters ("cp-w1", "PRE-W1a-SD-VER"): the longest one in the message.
function mentionedStep(order: readonly string[], text: string): string | null {
  const escaped = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return [...order].sort((a, b) => b.length - a.length).find((id) => new RegExp(`(?<![\\p{L}\\d-])${escaped(id)}(?![\\p{L}\\d-])`, "iu").test(text)) ?? null;
}
// A question about the work or the case ("Czy brakuje jakiegoś dokumentu?") is answered, it opens no closed
// step; "Dlaczego pominąłeś świadka?" is a complaint about the work done.
const PURE_QUESTION = /^\s*(?:a\s+)?(?:czy|jak\p{L}*|kiedy|ile|dlaczego|czemu|kto|komu|gdzie|któr\p{L}+|co)(?![\p{L}])[^]*\?\s*$/iu;
const YOU_OMITTED = alias("pominą?[łe]\\p{L}*ś|nie\\s+uwzględnił\\p{L}*ś|przeoczył\\p{L}*ś|nie\\s+wzi[ąę]ł\\p{L}*ś");
// "Oceń materiał dowodowy: co jest udowodnione, czego brakuje i gdzie są sprzeczności": what the user asks to be found
// is no complaint about the work done. After a finished chronology that request opened its index of contradictions
// again, and the evidence was never assessed by its own skill (run of 2026-12-31).
const ASKED_ABOUT = /(?<![\p{L}])(?:czego|co|kogo|czy|gdzie|jakich\s+\p{L}+|których\s+\p{L}+|ile)\s+(?:\p{L}+\s+){0,2}?(?:brakuje|zabrakło|pominięto|przeoczono|nie\s+uwzględniono|jest\s+(?:nieprawidłow|niepoprawn|błędn)\p{L}*)(?![\p{L}])/giu;
const ASSIGNMENT = /^\s*(?:proszę\s*,?\s*)?(?:oce[ńn]|przygotuj|sporz[ąa]d[źz]|znajd[źz]|przeanalizuj|napisz|zbadaj|sprawd[źz]|wska[żz]|ustal|wyszukaj|zr[óo]b|opracuj|zestaw)(?![\p{L}])/iu;
const DISAGREES = alias("nie\\s+zgadzam\\s+się");
// One value in place of another: "umowę zawarto 5 maja, nie 12 marca".
const REPLACED_VALUE = /\d[^.!?\n]*[,–—-]\s*(?:a\s+)?nie\s+(?:\p{L}+\s+){0,3}\d/iu;

export const MAX_REVISION_CHARS = 1_500;

/** A step's name for the user; null for one known only by its code. */
export function stepName(checkpoint: string): string | null {
  for (const catalog of Object.values(CATALOGS)) if (catalog.labels[checkpoint]) return catalog.labels[checkpoint]!;
  return null;
}

/** The command's step among the closed ones, or null when the message is not a correction of done work. */
// "Wprowadź uwagi recenzentów do pisma", "popraw projekt według uwag z recenzji": the final review runs again and
// writes them into the letter (live pleading 2026-12-22: the finished letter took no such command).
const REVIEWERS_REMARKS =
  /(?<![\p{L}])(?:wprowad[źz]\p{L}*|uwzględni\p{L}*|zastosuj\p{L}*|nanie[śs]\p{L}*|popraw\p{L}*|zmie[nń]\p{L}*)(?![\p{L}])[^.?!]*(?<![\p{L}])(?:recenzj\p{L}*|recenzen\p{L}*|(?:uwag|popraw)\p{L}*\s+(?:z\s+)?(?:sędzi\p{L}*|red\s+team\p{L}*|przeciwnika))(?![\p{L}])/iu;

export function workflowRevision(workflow: RevisionWorkflow, message: string, closed: readonly string[]): WorkflowRevision | null {
  const text = message.trim();
  if (!text || closed.length === 0 || continuesPipeline(text) || startsNewMatter(text)) return null;
  const catalog = CATALOGS[workflow];
  if (languageRemark(text) && !mentionedStep(catalog.order, text)) return languageRevision(workflow, text, closed);
  if (workflow === "PROCESS_PLEADING_V1" && closed.includes("CP-PEER") && REVIEWERS_REMARKS.test(text) && !mentionedStep(catalog.order, text)) {
    return { checkpoint: "CP-PEER", label: catalog.labels["CP-PEER"]!, basis: "NAMED", text: text.slice(0, MAX_REVISION_CHARS) };
  }
  const change = CHANGE.test(text);
  if (!change && PURE_QUESTION.test(text) && !YOU_OMITTED.test(text)) return null;
  const disagrees = DISAGREES.test(text);
  const complaint = COMPLAINT.test(ASSIGNMENT.test(text) ? text.replace(ASKED_ABOUT, " ") : text) || disagrees;
  const fact = (FACT_CUE.test(text) && FACT_CONTENT.test(text)) || REPLACED_VALUE.test(text);
  if (!change && !complaint && !fact) return null;
  const closedSet = new Set(closed);
  // The step's code (also from the step list's button) decides alone: the words of its name may be another's alias.
  const byCode = mentionedStep(catalog.order, text);
  let named = (byCode ? [byCode] : Object.entries(catalog.aliases).filter(([, pattern]) => pattern.test(text)).map(([checkpoint]) => checkpoint))
    .filter((checkpoint) => closedSet.has(checkpoint))
    .sort((a, b) => catalog.order.indexOf(a) - catalog.order.indexOf(b));
  // Several names: the one the command stands at ("Popraw raport końcowy: ocena podstawy prawnej jest błędna",
  // "Popraw pytania: brakuje pytania do tezy T2"), i.e. named before the colon or the first clause's end.
  if (named.length > 1 && !byCode && workflow !== "PROCESS_PLEADING_V1") {
    const head = /^[^:;.\n]{3,}?(?=[:;]|\.\s)/u.exec(text)?.[0];
    const inHead = head ? named.filter((checkpoint) => catalog.aliases[checkpoint]?.test(head)) : [];
    if (inHead.length) named = inHead;
  }
  // "Na osi czasu brakuje faktury z 5 maja": an event missing in the timeline is extracted, not only reported.
  if (workflow === "CHRONOLOGY_V1" && complaint && !change && named[0] === "CHRONOLOGY_REPORT_COMPLETE" && closedSet.has("EVENT_EXTRACTION_COMPLETE")) named = ["EVENT_EXTRACTION_COMPLETE"];
  // "Popraw uzasadnienie roszczenia odsetkowego": the letter's text, not the validation of the claims
  // (probe 2026-12-22: the word "roszczenia" opened all 16 steps); a new claim still goes back to it.
  if (!byCode && workflow === "PROCESS_PLEADING_V1" && named.includes("CP-ATAK") && !/(?<![\p{L}])(?:walidacj|ram\p{L}*\s+sprawy|(?:dodaj|now\p{L}+)\s+(?:\p{L}+\s+)?roszczeni|tez\p{L}*\s+centraln)/iu.test(text)) {
    named = named.filter((checkpoint) => checkpoint !== "CP-1a");
  }
  const label = (checkpoint: string): string => catalog.labels[checkpoint] ?? checkpoint;
  const shown = text.length > MAX_REVISION_CHARS ? `${text.slice(0, MAX_REVISION_CHARS - 1)}…` : text;
  // A named step: the earliest named (the later ones open again with it).
  if (named[0] && (change || complaint || fact)) return { checkpoint: named[0], label: label(named[0]), basis: "NAMED", text: shown };
  // A forward-only instruction with no step named is an interjection, not a correction.
  if (FORWARD_ONLY.test(text)) return null;
  if (fact || (complaint && !disagrees && FACT_CONTENT.test(text))) {
    // The finished pleading: a changed fact runs the attack on the draft and the final checks again, not the
    // whole path (CP-GATE §7.2).
    const finished = workflow === "PROCESS_PLEADING_V1" && closedSet.has("CP-PEER") && closedSet.has("CP-ATAK");
    const factsStep = finished ? "CP-ATAK" : catalog.facts.find((checkpoint) => closedSet.has(checkpoint));
    if (factsStep) return { checkpoint: factsStep, label: label(factsStep), basis: "FACTS", text: shown };
  }
  if (complaint) {
    const last = [...closed].sort((a, b) => catalog.order.indexOf(a) - catalog.order.indexOf(b)).at(-1)!;
    return { checkpoint: last, label: label(last), basis: "LAST", text: shown };
  }
  return null;
}

// The steps that write the text a language remark is about; the letter's first writer (CP-ATAK) also attacks
// the draft, and the contract's one (AU-GENBUILD) is its only writer.
const LANGUAGE_WRITERS: Partial<Record<RevisionWorkflow, readonly string[]>> = {
  PROCESS_PLEADING_V1: ["CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"],
  CONTRACT_ANALYSIS_V1: ["AU-GENBUILD"]
};

/** A language remark: the last step that writes the text, or the last closed one; never an earlier check. */
function languageRevision(workflow: RevisionWorkflow, text: string, closed: readonly string[]): WorkflowRevision | null {
  const { order, labels, aliases } = CATALOGS[workflow];
  const last = [...closed].sort((a, b) => order.indexOf(a) - order.indexOf(b)).at(-1)!;
  const writer = [...(LANGUAGE_WRITERS[workflow] ?? [])].reverse().find((checkpoint) => closed.includes(checkpoint));
  // Elsewhere only the step just shown is written again when the remark names it; else the next step takes the
  // remark as an instruction (workflow-interjection.ts).
  const checkpoint = writer ?? (workflow !== "PROCESS_PLEADING_V1" && aliases[last]?.test(text) ? last : null);
  return checkpoint ? { checkpoint, label: labels[checkpoint] ?? checkpoint, basis: "NAMED", text: text.slice(0, MAX_REVISION_CHARS) } : null;
}

/** The steps that open again with the corrected one (it and the closed ones after it), in order. */
export function reopenedSteps(workflow: RevisionWorkflow, revision: WorkflowRevision, closed: readonly string[]): string[] {
  const order = CATALOGS[workflow].order;
  const from = order.indexOf(revision.checkpoint);
  return closed.filter((checkpoint) => order.indexOf(checkpoint) >= from).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((checkpoint) => CATALOGS[workflow].labels[checkpoint] ?? checkpoint);
}

/** The block the step's prompt gets: the step runs again with the user's command. */
export function revisionBlock(revision: WorkflowRevision, workflowName: string, reopened: readonly string[]): string {
  const why =
    revision.basis === "NAMED"
      ? "wskazał ten krok"
      : revision.basis === "FACTS"
        ? "zmienił albo uzupełnił fakt sprawy, a ten krok ustala fakty"
        : "zgłosił brak w ostatnim zamkniętym kroku";
  return [
    `# POPRAWKA UŻYTKOWNIKA — KROK „${revision.label}” ŚCIEŻKI „${workflowName}” WYKONYWANY PONOWNIE`,
    `Użytkownik ${why}: „${revision.text}”`,
    `Otwarte ponownie (wykonywane od nowa po kolei): ${reopened.join(", ")}.`,
    "",
    "Zasady:",
    "1. Wykonaj ten krok od nowa w pełnym zakresie, z poleceniem użytkownika jako wiążącym (nie podważaj go; jeśli jest sprzeczne z aktami, wskaż to i zastosuj je jako twierdzenie użytkownika).",
    "2. Nowy fakt od użytkownika oznacz jako jego twierdzenie (źródło: polecenie w czacie), nie jako ustalenie z dokumentu.",
    "3. Na początku, w akapicie „Poprawka:”, wymień, co zmienia się względem poprzedniej wersji tego kroku (dodane, usunięte, zmienione ustalenia).",
    "4. Dalsze kroki zostaną wykonane ponownie na podstawie tej wersji: nie powtarzaj ich teraz."
  ].join("\n");
}

/** Its line in the case's work register (case-work.ts). */
export function revisionLabel(revision: WorkflowRevision, workflowName: string, reopened: readonly string[]): string {
  // The command before the list of the steps: a cut never takes the command's end.
  return `poprawka w „${workflowName}”: krok „${revision.label}” wykonany ponownie: ${revision.text} (otwarte: ${reopened.join(", ")})`.slice(0, MAX_WORK_LABEL);
}

/** The answer's first line: which step runs again and which steps opened with it. */
export function revisionNotice(revision: WorkflowRevision, reopened: readonly string[]): string {
  const later = reopened.filter((label) => label !== revision.label);
  return later.length
    ? `Poprawka: krok „${revision.label}” wykonuję ponownie z Twoim poleceniem. Kroki zależne (${later.join(", ")}) zostały otwarte ponownie i zostaną wykonane od nowa.`
    : `Poprawka: krok „${revision.label}” wykonuję ponownie z Twoim poleceniem.`;
}
