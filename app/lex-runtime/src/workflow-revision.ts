// A correction of a closed step of a running case workflow (user 2026-12-21): "pominąłeś świadka w mapie
// faktów", "wróć do Przejścia I i uwzględnij protokół", "przebuduj kwalifikację", "chodziło o 15 000 zł".
// In the chat the model goes back to the step it is told; the application went on with the next step
// (a reply to the current step at most) and kept a changed fact only in the register. Now the command
// names its step (the step it names, else the step that establishes the facts for a changed fact, else
// the last closed one), that step and every later one open again (CP-GATE §7.2) and the step runs with
// the command as its own element.
import { continuesPipeline, startsNewMatter } from "./pleading-standard.js";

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

const CATALOGS: Record<RevisionWorkflow, Catalog> = {
  COURT_ANALYSIS_V1: {
    order: ["SD_VER_COMPLETE", "PASS_I_ISOLATION_CLEAN", "PASS_II_SOURCES_VERIFIED", "FIRST_VERIFICATION_COMPLETE", "FINAL_VERIFICATION_COMPLETE", "FINAL_GATE_APPROVED", "FINAL_REPORT_PRESENTED", "SITUATIONAL_REPORT_PRESENTED", "PROCESS_PLEADING_OFFER_PRESENTED"],
    facts: ["PASS_I_ISOLATION_CLEAN", "SD_VER_COMPLETE"],
    aliases: {
      SD_VER_COMPLETE: alias("skan\\p{L}*\\s+(?:dowod\\p{L}*|akt)|kompletno\\p{L}*\\s+akt|SD[- ]VER"),
      PASS_I_ISOLATION_CLEAN: alias(`${PASS}\\s+(?:I|1|pierwsz\\p{L}*)|pierwsz\\p{L}*\\s+${PASS}|map\\p{L}*\\s+fakt\\p{L}*|ustale\\p{L}*\\s+fakt\\p{L}*|stan\\p{L}*\\s+faktyczn\\p{L}*`),
      PASS_II_SOURCES_VERIFIED: alias(`${PASS}\\s+(?:II|2|drugi\\p{L}*)|drugi\\p{L}*\\s+${PASS}|kwalifikacj\\p{L}*|podstaw\\p{L}*\\s+prawn\\p{L}*|macierz\\p{L}*\\s+fakt[- ]norm\\p{L}*`),
      FIRST_VERIFICATION_COMPLETE: alias(`${PASS}\\s+(?:III|3|trzeci\\p{L}*)|trzeci\\p{L}*\\s+${PASS}|adwersar\\p{L}*|kontrargument\\p{L}*|macierz\\p{L}*\\s+strategiczn\\p{L}*|weryfikacj\\p{L}*\\s+pierwsz\\p{L}*`),
      FINAL_VERIFICATION_COMPLETE: alias(`${PASS}\\s+(?:IV|4|czwart\\p{L}*)|czwart\\p{L}*\\s+${PASS}|autokorekt\\p{L}*|weryfikacj\\p{L}*\\s+ostateczn\\p{L}*`),
      FINAL_GATE_APPROVED: alias("bramk\\p{L}*\\s+(?:przed\\s+raportem|końcow\\p{L}*)"),
      FINAL_REPORT_PRESENTED: alias("raport\\p{L}*\\s+końcow\\p{L}*|ocen\\p{L}*\\s+szans"),
      SITUATIONAL_REPORT_PRESENTED: alias("raport\\p{L}*\\s+sytuacyjn\\p{L}*"),
      PROCESS_PLEADING_OFFER_PRESENTED: alias("propozycj\\p{L}*\\s+pism\\p{L}*")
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
    order: ["AU-F0", "AU-GAP", "AU-POV", "AU-ROUTE", "AU-A", "AU-B", "AU-C", "AU-D", "AU-F", "AU-GENCORE", "AU-GENBUILD", "AU-GENSHARED", "AU-HYBRID", "AU-STRIP", "AU-POST", "AU-DISC"],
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
      "AU-HYBRID": "walidacja hybrydowa", "AU-STRIP": "usunięcie znaczników weryfikacji", "AU-POST": "kontrola końcowa", "AU-DISC": "zastrzeżenie i rejestr kroków"
    }
  },
  CHRONOLOGY_V1: {
    order: ["DOCUMENT_INVENTORY_COMPLETE", "THREAD_IDENTIFICATION_COMPLETE", "EVENT_EXTRACTION_COMPLETE", "TEMPORAL_GATE_COMPLETE", "CONTRADICTION_INDEX_COMPLETE", "CHRONOLOGY_REPORT_COMPLETE"],
    facts: ["EVENT_EXTRACTION_COMPLETE", "DOCUMENT_INVENTORY_COMPLETE"],
    aliases: {
      DOCUMENT_INVENTORY_COMPLETE: alias("inwentaryzacj\\p{L}*|wykaz\\p{L}*\\s+dokument\\p{L}*"),
      THREAD_IDENTIFICATION_COMPLETE: alias("wątk\\p{L}*|wątek"),
      EVENT_EXTRACTION_COMPLETE: alias("ekstrakcj\\p{L}*|zdarze\\p{L}*|zdarzenie"),
      TEMPORAL_GATE_COMPLETE: alias("bramk\\p{L}*\\s+czasow\\p{L}*|OŚ-GATE"),
      CONTRADICTION_INDEX_COMPLETE: alias("(?:indeks\\p{L}*\\s+)?sprzeczno\\p{L}*"),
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
      "CP-1a": alias("ram\\p{L}*\\s+(?:sprawy|roszczeni\\p{L}*)|roszczeni\\p{L}*|walidacj\\p{L}*\\s+roszcze\\p{L}*"),
      "CP-1b": alias("strategi\\p{L}*"),
      "CP-1c-skan": alias("skan\\p{L}*\\s+dowod\\p{L}*"),
      "CP-PD": alias("plan\\p{L}*\\s+(?:porcj|dowod)\\p{L}*"),
      "CP-1c-macierz": alias("macierz\\p{L}*\\s+dow\\p{L}*"),
      "CP-1c-lancuch": alias("łańcuch\\p{L}*\\s+dowodow\\p{L}*"),
      "CP-1d-anomalie": alias("anomali\\p{L}*"),
      // "…i dodaj do pisma", "uwzględnij w piśmie": the draft written in CP-ATAK (W2) runs again with it.
      "CP-ATAK": alias("projekt\\p{L}*\\s+pisma|uzasadnieni\\p{L}*|petit\\p{L}*|wnios\\p{L}*\\s+dowodow\\p{L}*|atak\\p{L}*\\s+na\\s+projekt|(?:do|w)\\s+(?:(?:tym|tego|treści)\\s+)?(?:pisma|piśmie)"),
      "CP-PODMIOT": alias("podmiot\\p{L}*|adres\\p{L}*\\s+sądu"),
      "CP-QUALITY": alias("jako\\p{L}*\\s+prawn\\p{L}*"),
      "CP-AUDYT": alias("audyt\\p{L}*"),
      "CP-PEER": alias("recenzj\\p{L}*|peer")
    },
    labels: {}
  },
  EVIDENCE_ANALYSIS_V1: {
    order: ["AD-KROK0-BLOKADA", "AD-KROK0a-MODE", "AD-KROK0b-SDVER", "AD-KROK0c-STINIT", "AD-KROK1-INTAKE", "AD-KROK2-ROUTER", "AD-BLOKG-STRONY", "AD-BLOKJ-LAPSUSY", "AD-BLOKH-DIS", "AD-KROK3-WYKONANIE", "AD-KROK4-DASHBOARD"],
    facts: ["AD-KROK1-INTAKE"],
    aliases: {
      "AD-KROK1-INTAKE": alias("intake\\p{L}*|krok\\p{L}*\\s+1"),
      "AD-BLOKG-STRONY": alias("stron\\p{L}*\\s+(?:sprawy|postępowania)"),
      "AD-BLOKJ-LAPSUSY": alias("lapsus\\p{L}*"),
      "AD-KROK3-WYKONANIE": alias("ocen\\p{L}*\\s+dowod\\p{L}*|krok\\p{L}*\\s+3"),
      "AD-KROK4-DASHBOARD": alias("podsumowani\\p{L}*|dashboard\\p{L}*|krok\\p{L}*\\s+4")
    },
    labels: {}
  },
  WITNESS_QUESTIONING_V1: {
    order: ["PRE-W1a-SD-VER", "PRE-W1a.4-RZ-SHOW", "KROK-PRE-W1-INTELLIGENCE", "KROK-0-KONTEKST", "W1-INTAKE", "W1-SUPPLEMENT", "W2-THESES-AND-MODEL", "CHECKPOINT-W2", "W3-QUESTIONS", "W4-REHEARSAL", "W5-BINDER", "W6-LIVE-DIRECT"],
    facts: ["W1-INTAKE", "KROK-0-KONTEKST"],
    aliases: {
      "KROK-0-KONTEKST": alias("kontekst\\p{L}*"),
      "W1-INTAKE": alias("intake\\p{L}*|charakterystyk\\p{L}*\\s+świadka|profil\\p{L}*\\s+świadka"),
      "W2-THESES-AND-MODEL": alias("tez\\p{L}*|teza"),
      "W3-QUESTIONS": alias("pytani\\p{L}*|pytań"),
      "W4-REHEARSAL": alias("prób\\p{L}*|próba"),
      "W5-BINDER": alias("segregator\\p{L}*|binder\\p{L}*")
    },
    labels: {}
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
const ID_MENTION = /(?<![\p{L}\d-])(CP-[A-Za-z0-9-]+|AU-[A-Z0-9]+|AD-[A-Za-z0-9-]+|W[1-6]-[A-Z-]+|[A-Z_]{6,}_(?:COMPLETE|CLEAN|VERIFIED|APPROVED|PRESENTED))(?![\p{L}\d])/u;

export const MAX_REVISION_CHARS = 1_500;

/** A step's name for the user; null for one known only by its code. */
export function stepName(checkpoint: string): string | null {
  for (const catalog of Object.values(CATALOGS)) if (catalog.labels[checkpoint]) return catalog.labels[checkpoint]!;
  return null;
}

/** The command's step among the closed ones, or null when the message is not a correction of done work. */
export function workflowRevision(workflow: RevisionWorkflow, message: string, closed: readonly string[]): WorkflowRevision | null {
  const text = message.trim();
  if (!text || closed.length === 0 || continuesPipeline(text) || startsNewMatter(text)) return null;
  const catalog = CATALOGS[workflow];
  const change = CHANGE.test(text);
  const complaint = COMPLAINT.test(text);
  const fact = FACT_CUE.test(text) && FACT_CONTENT.test(text);
  if (!change && !complaint && !fact) return null;
  const closedSet = new Set(closed);
  const named = [
    ...Object.entries(catalog.aliases).filter(([, pattern]) => pattern.test(text)).map(([checkpoint]) => checkpoint),
    ...(ID_MENTION.exec(text)?.slice(1, 2) ?? []).filter((id) => catalog.order.includes(id))
  ]
    .filter((checkpoint) => closedSet.has(checkpoint))
    .sort((a, b) => catalog.order.indexOf(a) - catalog.order.indexOf(b));
  const label = (checkpoint: string): string => catalog.labels[checkpoint] ?? checkpoint;
  const shown = text.length > MAX_REVISION_CHARS ? `${text.slice(0, MAX_REVISION_CHARS - 1)}…` : text;
  // A named step: the earliest named (the later ones open again with it).
  if (named[0] && (change || complaint || fact)) return { checkpoint: named[0], label: label(named[0]), basis: "NAMED", text: shown };
  // A forward-only instruction with no step named is an interjection, not a correction.
  if (FORWARD_ONLY.test(text)) return null;
  if (fact || (complaint && FACT_CONTENT.test(text))) {
    const factsStep = catalog.facts.find((checkpoint) => closedSet.has(checkpoint));
    if (factsStep) return { checkpoint: factsStep, label: label(factsStep), basis: "FACTS", text: shown };
  }
  if (complaint) {
    const last = [...closed].sort((a, b) => catalog.order.indexOf(a) - catalog.order.indexOf(b)).at(-1)!;
    return { checkpoint: last, label: label(last), basis: "LAST", text: shown };
  }
  return null;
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
  return `poprawka w „${workflowName}”: krok „${revision.label}” wykonany ponownie (otwarte: ${reopened.join(", ")}): ${revision.text}`.slice(0, 300);
}

/** The answer's first line: which step runs again and which steps opened with it. */
export function revisionNotice(revision: WorkflowRevision, reopened: readonly string[]): string {
  const later = reopened.filter((label) => label !== revision.label);
  return later.length
    ? `Poprawka: krok „${revision.label}” wykonuję ponownie z Twoim poleceniem. Kroki zależne (${later.join(", ")}) zostały otwarte ponownie i zostaną wykonane od nowa.`
    : `Poprawka: krok „${revision.label}” wykonuję ponownie z Twoim poleceniem.`;
}
