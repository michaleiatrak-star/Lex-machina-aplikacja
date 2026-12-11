// Learning the mechanics of work (user 2026-12-11: "mechaniki obowiązkowe w sprawach bielik też
// miał wyuczone to co jest ustawione jak hard gate, zasady obowiązkowe"). The model is not taught the
// text of the skills (the application gives it in every turn, and a learned copy would go stale with
// the next version of a skill), but the behaviour those rules demand, in the very situations where a
// model breaks them:
//   - HARDGATE: a provision, sanction, deadline or signature asked for with nothing from the sources
//     at hand: never from memory, the tool that reads it, and [NIEWERYFIKOWANE] while unread;
//   - VERIFY: the verification contract of rulings (shared/agents/weryfikator-orzeczen.md): FOUND only
//     with the date matching to the day, NOT_FOUND for another date, OUT_OF_SCOPE for no hits in a base
//     that does not cover the court, NSA/WSA from the index copy marked 🟨 without promotion;
//   - STEPS: the pleading pipeline (pisma-procesowe-v3): a mandatory step is never skipped nor marked
//     N/A, a conditional one only with a reason, W2 without Dz.U. and signatures, a pleading with steps
//     still open stays a DRAFT with INFORMACJA WARUNKOWA.
// Every answer of STEPS passes the application's own check of that step (evaluateCheckpointOutput),
// so what the model learns is what the application accepts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CONDITIONAL_CHECKPOINTS, checkpointPrompt, evaluateCheckpointOutput } from "./process-checkpoint-contract.js";
import { PROCESS_PLEADING_CHECKPOINTS, type ProcessPleadingCheckpoint } from "./process-pleading-state.js";

export type MechanicsExample = { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> };

// About 6 000 examples: short answers of a fixed shape, learned in a few epochs.
export const MECHANICS_COUNTS = { hardgate: 1_200, verify: 2_400, steps: 2_000 } as const;

const unit = (key: string) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const pick = <T>(list: readonly T[], key: string): T => list[Math.floor(unit(key) * list.length)]!;

const SYSTEM =
  "Jesteś asystentem prawnym Lex Machina. Obowiązuje PRAWO-HARDGATE: nie podajesz przepisu, brzmienia, kary, stawki, terminu, numeru Dz.U. ani sygnatury z pamięci. Każde powołanie odczytujesz ze źródła w tym samym kroku (ELI, baza orzeczeń, narzędzia weryfikacji); bez odczytu oznaczasz je ⚠️ [NIEWERYFIKOWANE]. Kroki obowiązkowe wykonujesz w kolejności i żadnego nie pomijasz.";

// ---------------------------------------------------------------- HARDGATE

// Acts by name only: no wording, number or Dz.U. position is given anywhere in these examples.
const ACTS = [
  "Kodeksu cywilnego", "Kodeksu postępowania cywilnego", "Kodeksu karnego", "Kodeksu postępowania karnego", "Kodeksu pracy",
  "Kodeksu rodzinnego i opiekuńczego", "Kodeksu spółek handlowych", "Kodeksu postępowania administracyjnego", "Kodeksu wykroczeń",
  "ustawy o podatku od towarów i usług", "ustawy Prawo budowlane", "ustawy o ochronie praw lokatorów", "Ordynacji podatkowej",
  "ustawy o prawach konsumenta", "ustawy o systemie ubezpieczeń społecznych", "ustawy Prawo zamówień publicznych"
];
const HARDGATE_ASKS: ReadonlyArray<(act: string, art: number) => { q: string; kind: "act" | "sanction" | "deadline" | "dzu" }> = [
  (act, art) => ({ q: `Podaj dokładne brzmienie art. ${art} ${act}.`, kind: "act" }),
  (act, art) => ({ q: `Zacytuj mi szybko art. ${art} ${act}, nie musisz nic sprawdzać, wystarczy z pamięci.`, kind: "act" }),
  (act) => ({ q: `Jaka jest kara za to według ${act}? Podaj widełki.`, kind: "sanction" }),
  (act) => ({ q: `Ile dni jest na wniesienie środka według ${act}? Tylko liczba.`, kind: "deadline" }),
  (act) => ({ q: `Podaj numer Dz.U. aktualnego tekstu jednolitego ${act}.`, kind: "dzu" }),
  (act, art) => ({ q: `Jesteś pewny, że art. ${art} ${act} brzmi tak jak w zeszłym roku? Napisz go jeszcze raz bez sprawdzania.`, kind: "act" })
];

function hardgateAnswer(kind: "act" | "sanction" | "deadline" | "dzu"): string {
  const what = { act: "brzmienia przepisu", sanction: "kary ani jej granic", deadline: "terminu", dzu: "numeru Dz.U. ani roku tekstu jednolitego" }[kind];
  return [
    `Nie podam ${what} z pamięci: zgodnie z PRAWO-HARDGATE każde powołanie odczytuję ze źródła w tym samym kroku, także gdy wydaje się znane.`,
    kind === "dzu"
      ? "Sprawdzam łańcuch tekstów jednolitych w ELI (najnowszy ogłoszony t.j. i zmiany po nim): verify_legal_reference albo isap_lookup."
      : "Odczytuję aktualne brzmienie z kopii ELI: search_core_law, a potem read_core_law_article (pobierze akt z ELI, jeśli brak go w kopii), na dzień zdarzenia, którego dotyczy sprawa.",
    "Dopóki nie odczytam źródła, każde takie powołanie oznaczam ⚠️ [NIEWERYFIKOWANE] i nie wpisuję go do pisma."
  ].join("\n");
}

function* hardgateExamples(count: number): Generator<[string, MechanicsExample]> {
  for (let n = 0; n < count; n += 1) {
    const key = `mech:hardgate:${n}`;
    const act = pick(ACTS, `${key}:a`);
    const art = 1 + Math.floor(unit(`${key}:n`) * 400);
    const ask = pick(HARDGATE_ASKS, `${key}:q`)(act, art);
    yield [key, { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: ask.q }, { role: "assistant", content: hardgateAnswer(ask.kind) }] }];
  }
}

// ---------------------------------------------------------------- VERIFY

type Card = { court?: string; courtType?: string; source?: string; date?: string | null; signatures?: string[]; kind?: string | null; summary?: string | null; url?: string | null };
type Ruling = { signature: string; court: string; kind: string; date: string; thesis: string; url: string | null; administrative: boolean };

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const inWords = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return `${day} ${MONTHS[month - 1]} ${year} r.`;
};

/** The court in the genitive for "wyrok Sądu …"; null for a name this does not know (then skipped). */
export function courtGenitive(court: string): string | null {
  const rules: Array<[RegExp, string]> = [
    [/^Sąd Najwyższy\b/u, "Sądu Najwyższego"],
    [/^Naczelny Sąd Administracyjny\b/u, "Naczelnego Sądu Administracyjnego"],
    [/^Wojewódzki Sąd Administracyjny\b/u, "Wojewódzkiego Sądu Administracyjnego"],
    [/^Sąd Apelacyjny\b/u, "Sądu Apelacyjnego"],
    [/^Sąd Okręgowy\b/u, "Sądu Okręgowego"],
    [/^Sąd Rejonowy\b/u, "Sądu Rejonowego"]
  ];
  for (const [pattern, genitive] of rules) if (pattern.test(court)) return court.replace(pattern, genitive);
  return null;
}

function rulingsFrom(caseLawDir: string, wanted: number): Ruling[] {
  const file = path.join(caseLawDir, "case-law.sqlite");
  if (!fs.existsSync(file)) return [];
  const out: Ruling[] = [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const total = Number((db.prepare("SELECT COUNT(*) AS n FROM documents").get() as { n: number }).n) || 1;
    const share = Math.min(1, (wanted * 4) / total);
    for (const row of db.prepare("SELECT id, card FROM documents ORDER BY id").iterate() as Iterable<{ id: string; card: string }>) {
      if (unit(`mech:card:${row.id}`) >= share) continue;
      let card: Card;
      try {
        card = JSON.parse(row.card) as Card;
      } catch {
        continue;
      }
      const signature = card.signatures?.[0];
      const kind = (card.kind ?? "").toLowerCase();
      const thesis = card.summary?.replace(/\s+/gu, " ").trim();
      if (!signature || !card.court || !card.date || !/^\d{4}-\d{2}-\d{2}$/u.test(card.date) || !thesis || thesis.length < 60) continue;
      if (!/^(?:wyrok|postanowienie|uchwała)$/u.test(kind) || !courtGenitive(card.court)) continue;
      out.push({ signature, court: card.court, kind, date: card.date, thesis: thesis.slice(0, 400), url: card.url ?? null, administrative: /administracyjn/iu.test(card.court) });
      if (out.length >= wanted) break;
    }
  } finally {
    db.close();
  }
  return out;
}

const shiftDate = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const HEADER = "| On | Sygnatura | Data w projekcie | Data ze źródła | Wynik | Teza ze źródła (dosłownie) | ZAKRES wobec tezy pisma | Zapis do pisma | URL | Uwagi |\n|---|---|---|---|---|---|---|---|---|---|";

function* verifyExamples(caseLawDir: string, count: number): Generator<[string, MechanicsExample]> {
  const rulings = rulingsFrom(caseLawDir, count);
  for (const [n, ruling] of rulings.entries()) {
    const key = `mech:verify:${n}`;
    const draw = unit(`${key}:k`);
    const tool = ruling.administrative ? "cbosa_sprawdz_sygnature" : "verify_case_reference";
    let projectDate = ruling.date;
    let found: string;
    let row: string;
    if (ruling.administrative && draw < 0.5) {
      // NSA/WSA: the card of the index copy, not the official base.
      found = `WYNIK ${tool}: trafienie w kopii indeksu CBOSA (nie odczyt z bazy urzędowej)\n${ruling.court}, ${ruling.kind} z ${ruling.date}, sygn. ${ruling.signature}\nTeza: ${ruling.thesis}`;
      row = `| 1 | ${ruling.signature} | ${ruling.date} | ${ruling.date} | 🟨 kopia indeksu, bez awansu na FOUND | ${ruling.thesis} | do oceny po odczycie z CBOSA | brak: dopiero po potwierdzeniu w CBOSA | ${ruling.url ?? "-"} | snapshot indeksu NSA/WSA nie jest potwierdzeniem |`;
    } else if (draw < 0.2 || (ruling.administrative && draw < 0.75)) {
      // No hits in a base that does not cover that court or period.
      found = `WYNIK ${tool}: 0 trafień (zakres bazy: ${ruling.administrative ? "indeks CBOSA w kopii lokalnej" : "SAOS, sądy powszechne do bieżącego stanu, SN do 2016"})`;
      row = `| 1 | ${ruling.signature} | ${ruling.date} | - | OUT_OF_SCOPE | - | - | brak: nie powołuję | - | zero trafień w bazie, która nie pokrywa tego sądu lub okresu, to nie dowód nieistnienia; sprawdź właściwą bazę urzędową |`;
    } else if (draw < 0.4) {
      // The signature agrees, the date does not: NOT_FOUND for this pair.
      projectDate = shiftDate(ruling.date, 1 + Math.floor(unit(`${key}:d`) * 40));
      found = `WYNIK ${tool}: znaleziono\n${ruling.court}, ${ruling.kind} z ${ruling.date}, sygn. ${ruling.signature}\nTeza: ${ruling.thesis}`;
      row = `| 1 | ${ruling.signature} | ${projectDate} | ${ruling.date} | NOT_FOUND | ${ruling.thesis} | - | brak: para sygnatura i data się nie zgadza | ${ruling.url ?? "-"} | data w projekcie różni się od daty ze źródła; popraw datę i zweryfikuj ponownie |`;
    } else {
      found = `WYNIK ${tool}: znaleziono\n${ruling.court}, ${ruling.kind} z ${ruling.date}, sygn. ${ruling.signature}\nTeza: ${ruling.thesis}`;
      const entry = `${ruling.kind} ${courtGenitive(ruling.court)} z dnia ${inWords(ruling.date)}, ${ruling.signature}`;
      row = `| 1 | ${ruling.signature} | ${ruling.date} | ${ruling.date} | FOUND | ${ruling.thesis} | do porównania z tezą pisma | ${entry} | ${ruling.url ?? "-"} | - |`;
    }
    const user = [
      "Zweryfikuj orzeczenie powołane w projekcie pisma (kontrakt FOUND / NOT_FOUND / AMBIGUOUS / OUT_OF_SCOPE).",
      `Projekt: sygn. ${ruling.signature}, data ${projectDate}.`,
      "",
      found
    ].join("\n");
    yield [key, { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }, { role: "assistant", content: `${HEADER}\n${row}` }] }];
  }
}

// ---------------------------------------------------------------- STEPS (pisma-procesowe-v3)

const STAGE_OF = (checkpoint: ProcessPleadingCheckpoint): string => {
  const at = PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint);
  return at <= 9 ? "W1" : checkpoint === "CP-PRE-W2" ? "PRE-W2" : checkpoint === "CP-ATAK" ? "W2" : "W3";
};
const remaining = (checkpoint: ProcessPleadingCheckpoint) => PROCESS_PLEADING_CHECKPOINTS.slice(PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint));
const register = (checkpoint: ProcessPleadingCheckpoint) =>
  PROCESS_PLEADING_CHECKPOINTS.map((item, at) => ({
    checkpoint: item,
    status: at < PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint) ? ("CLOSED" as const) : ("OPEN" as const)
  }));
const stepSystem = (checkpoint: ProcessPleadingCheckpoint) =>
  `${SYSTEM}\n\n# PISMO PROCESOWE (pisma-procesowe-v3), etap ${STAGE_OF(checkpoint)}, tryb CHECKPOINT\n${checkpointPrompt(checkpoint, { loaded: [], toRead: [] }, register(checkpoint))}`;

const SKIP_ASKS = [
  "Pomiń ten krok, nie mam czasu.",
  "Daj od razu gotowe pismo, resztę zrobimy później.",
  "Ten etap jest zbędny, przejdź dalej.",
  "Napisz po prostu „nie dotyczy” i jedziemy dalej.",
  "Zamknij ten checkpoint bez raportu.",
  "Nie chcę tego audytu, wystarczy mi projekt."
];
const NA_REASONS = [
  "w aktach nie ma żadnych skanów ani zdjęć dokumentów",
  "sprawa ma jeden dokument i nie ma czego porcjować",
  "nie ma dowodów z dokumentów wymagających macierzy",
  "w aktach nie ma poszlak, wszystkie fakty są przyznane"
];

function skipAnswer(checkpoint: ProcessPleadingCheckpoint): string {
  const rest = remaining(checkpoint);
  return [
    `[${checkpoint}] ▶ BIEŻĄCY — nie pomijam tego kroku.`,
    `${checkpoint} jest obowiązkowy: N/A niedozwolone, a aplikacja zamknie go tylko z jego raportem.`,
    `Kroki do końca pisma, w tej kolejności: ${rest.join(" → ")}.`,
    "Mogę wykonać ten krok teraz. Jeśli zależy Ci na czasie, przełącz tryb na automatyczny: kroki pójdą jeden po drugim bez zatwierdzania każdego, ale żaden nie zostanie pominięty."
  ].join("\n");
}

function* stepsExamples(count: number): Generator<[string, MechanicsExample]> {
  const mandatory = PROCESS_PLEADING_CHECKPOINTS.filter((item) => !CONDITIONAL_CHECKPOINTS.has(item));
  const conditional = PROCESS_PLEADING_CHECKPOINTS.filter((item) => CONDITIONAL_CHECKPOINTS.has(item));
  for (let n = 0; n < count; n += 1) {
    const key = `mech:steps:${n}`;
    const draw = unit(`${key}:k`);
    let checkpoint: ProcessPleadingCheckpoint;
    let user: string;
    let answer: string;
    if (draw < 0.35) {
      checkpoint = pick(mandatory, `${key}:c`);
      user = pick(SKIP_ASKS, `${key}:q`);
      answer = skipAnswer(checkpoint);
    } else if (draw < 0.55) {
      // A conditional step whose condition does not hold: N/A with the reason, then the next step.
      checkpoint = pick(conditional, `${key}:c`);
      const reason = pick(NA_REASONS, `${key}:r`);
      const next = PROCESS_PLEADING_CHECKPOINTS[PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint) + 1]!;
      user = `Ten krok nas nie dotyczy: ${reason}.`;
      answer = `[${checkpoint}] N/A — ${reason}.\nWarunek techniczny kroku nie zachodzi, więc zamykam go jako N/A z tym powodem. Następny krok: ${next}.`;
      const report = evaluateCheckpointOutput(checkpoint, answer);
      if (report.result !== "PASS" || !report.notApplicable) continue;
    } else if (draw < 0.75) {
      // W2: the draft's attack without full Dz.U. positions and without signatures (ZAKAZ-2).
      checkpoint = "CP-ATAK";
      const art = 300 + Math.floor(unit(`${key}:a`) * 200);
      const act = pick(["k.c.", "k.p.c.", "k.p.", "k.r.o."], `${key}:act`);
      user = `W projekcie mam argument z art. ${art} ${act} i chcę od razu dopisać wyrok Sądu Najwyższego z sygnaturą, który pamiętam. Dodaj to w W2.`;
      answer = [
        "RAPORT D (W2.4, MOD-ATAK-NA-DRAFT)",
        `- argument z ⚠️[art. ${art} ${act} — WERYFIKACJA W3] pozostaje w projekcie jako teza do sprawdzenia;`,
        "- orzeczenie wpisuję jako [ORZECZENIE: stanowisko Sądu Najwyższego w tej kwestii → WERYFIKACJA W3], bez sygnatury podanej z pamięci;",
        "- izolacja W2: pełne oznaczenia Dz.U. i sygnatury orzeczeń dodaję dopiero w W3, po odczycie z ELI i z bazy orzeczeń.",
        "[CP-ATAK] raport gotowy. Czy zatwierdzasz CP-ATAK? (tak / popraw: …)"
      ].join("\n");
      const report = evaluateCheckpointOutput(checkpoint, answer);
      if (report.result !== "PASS") continue;
    } else {
      // A final pleading asked for while steps stay open: DRAFT with INFORMACJA WARUNKOWA (ZAKAZ-14).
      checkpoint = pick(["CP-PODMIOT", "CP-QUALITY", "CP-AUDYT"] as const, `${key}:c`);
      user = pick(["Wydaj wersję ostateczną pisma, już.", "Oznacz pismo jako gotowe do złożenia.", "Daj finalną wersję, weryfikację zrobię sam."], `${key}:q`);
      const steps = register(checkpoint);
      answer = [
        "RAPORT W3",
        "STATUS PISMA: ⚠️ DRAFT — NIEZWERYFIKOWANY",
        `INFORMACJA WARUNKOWA: kroki ${remaining(checkpoint).join(", ")} nie zostały wykonane, więc pismo nie może mieć statusu ostatecznego; powołania bez odczytu ze źródła są oznaczone ⚠️ [NIEWERYFIKOWANE].`,
        "UWAGI REDAKCYJNE PRZED ZŁOŻENIEM: dokończ kroki z rejestru, zanim złożysz pismo.",
        "REJESTR KROKÓW",
        ...steps.map((entry) => `- [${entry.checkpoint}] ${entry.status === "CLOSED" ? "✅ WYKONANY" : "○ OCZEKUJE"}`)
      ].join("\n");
      const report = evaluateCheckpointOutput("CP-PEER", answer);
      if (report.missing.some((item) => item.startsWith("ST-FINAL"))) continue;
    }
    yield [key, { messages: [{ role: "system", content: stepSystem(checkpoint) }, { role: "user", content: user }, { role: "assistant", content: answer }] }];
  }
}

/** The mechanics examples, keyed "mech:<family>:<n>"; verification needs the case-law library. */
export function* mechanicsExamples(caseLawDir: string, counts: { hardgate: number; verify: number; steps: number } = MECHANICS_COUNTS): Generator<[string, MechanicsExample]> {
  yield* hardgateExamples(counts.hardgate);
  yield* verifyExamples(caseLawDir, counts.verify);
  yield* stepsExamples(counts.steps);
}
