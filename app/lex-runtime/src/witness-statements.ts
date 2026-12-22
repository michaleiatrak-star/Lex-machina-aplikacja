// The same witness heard in different hearings (user 2026-11-16: "wykazanie sprzeczności świadka"):
// a lawyer lays the two records side by side and compares what the witness said on each topic.
// The application finds the witness in each record (the identity legend joins the symbols), takes
// the statements the record attributes to the witness, pairs those on the same topic, and marks
// what differs: numbers and dates, a "nie" in one and not the other, words used in one only. The
// model judges whether a difference is a contradiction; no list of topics or words per case.

export type WitnessStatement = { documentId: string; chunkIndex: number; heading: string; text: string };
export type StatementPair = { witness: string; first: WitnessStatement; second: WitnessStatement; shared: string[]; differences: string[]; score: number };

const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ł/gu, "l");

const STOP = new Set(
  "ktore ktory ktora jest bylo byly bedzie oraz przez przy jako tego tych takze zgodnie wobec ramach sprawie sprawy dnia roku powod powoda powodem powodowi pozwany pozwanej pozwana pozwanego swiadek swiadka mnie mi sie nie tak juz tylko bardzo".split(" ")
);
// Five letters: the inflected forms of one word meet ("kontaktowali", "kontaktu" -> "konta").
// Names of one role or channel meet too (F-240: "informatyk" in one record, "programista" in the other).
const SAME_STEM: Record<string, string> = { progr: "infor", smsow: "wiado", whats: "wiado" };
const stem = (word: string) => {
  const head = word.length >= 6 ? word.slice(0, 5) : word;
  return SAME_STEM[head] ?? head;
};
// The witness disclaims knowledge or memory ("nie pamiętam", "nie są mi znane", "już nie").
const IGNORANCE = /\bnie\s+(?:pamietam|wiem|wiadomo|sa\s+mi\s+znan|jest\s+mi\s+(?:wiadom|znan)|widzial\p{L}*|slyszal\p{L}*|mam\s+(?:zadnej\s+)?wiedzy|uczestniczyl\p{L}*)|\bjuz\s+nie\b/gu;
// The witness shows knowledge: an assessment, a sequence, a document, a number.
const KNOWS = /zarzadzeni|umow[aey]\b|ukladal\p{L}*\s+sie|dobrze|\bzle\b|problem|na\s+poczatku|pozniej|potem|\b\d{1,4}\b/u;
// The words of the disclaimer itself ("nie jest mi wiadomym") are not the topic.
const stemsOf = (text: string) => [...new Set((fold(text).replace(IGNORANCE, " ").match(/\p{L}{4,}/gu) ?? []).filter((word) => !STOP.has(word)).map(stem))];
const disclaims = (text: string) => new RegExp(IGNORANCE.source, "u").test(fold(text));

// Numbers, years, months and lengths of time: what a witness most often says differently.
const QUANTITY = /\b\d{1,4}(?:[.,]\d+)?\b|\b(?:styczni|lut|marc|kwietni|maj|czerwc|lipc|sierpni|wrzesni|pazdziernik|listopad|grudni)\p{L}*|\b(?:raz|dwa|trzy|kilka|kilkanascie|ponad|okolo|moze)\s+(?:na\s+)?(?:dzien|tydzien|miesiac|miesiace|miesiecy|rok|lata|lat)\b|\b(?:wczoraj|zeszl\p{L}*\s+rok\p{L}*|w\s+tym\s+roku|na\s+poczatku|pozniej|potem|wczesniej)\b/gu;

/** The heading of a record: its signature and date ("Sygn. akt V P 3/26", "Dnia 13 listopada 2026 r."). */
export function recordHeading(text: string): string {
  const signature = /Sygn\.?\s*akt:?\s*([^\n]{3,30}?)(?:\s{2,}|\n|$)/u.exec(text)?.[1]?.trim();
  const date = /Dnia[,\s]*(\d{1,2}\s+\p{L}+\s+\d{4})/u.exec(text)?.[1];
  return [signature, date].filter(Boolean).join(", ");
}

// A name in a record: "Jan Testowy", "Anna Nowak-Testowa", "JAN TESTOWY", or the placeholder.
const NAME = String.raw`\[(?:LMPII:D\d{2}|PII):PERSON:\d{4}\]|\p{Lu}(?:\p{Ll}+|\p{Lu}+)(?:\s+\p{Lu}(?:\p{Ll}+|\p{Lu}+)(?:-\p{Lu}(?:\p{Ll}+|\p{Lu}+))?){1,2}`;
// "zeznaje" in a court record, "zeznał(a)" in a police one (test 2026-12-21: a police protocol gave no
// statements); "podaje:", "oświadcza:", "wyjaśnia:" of other clerks, with the colon that opens the testimony.
const TESTIMONY = /zezna(?:je|ję|ł[ao]?)(?![\p{L}])\s*(?:,?\s*co\s+następuje)?\s*:?|(?:podaje|podał[ao]?|oświadcza|oświadczył[ao]?|wyjaśnia|wyjaśnił[ao]?|odpowiada|mówi)(?:,?\s*co\s+następuje)?\s*:/iu;
const RELEASE = /(?:[ŚS]wiadka\s+zwolniono|S[ąa]d\s+postanowi[łl]|Zatrzymano\s+rejestracj)/u;
// A new speaker of a transcript at the start of a line ("Pełnomocnik powoda: …", "Przewodniczący: …").
const SPEAKER = /\n\s*(?:Przewodnicząc\p{L}*|S[ęe]dzi\p{L}*|S[ąa]d|Pe[łl]nomocni\p{L}*|Prokurator\p{L}*|Obro[ńn]c\p{L}*|Adwokat|Adw\.|Radca|R\.\s*pr\.|Pow[óo]d\p{L}*|Pozwan\p{L}*|Oskar[żz]\p{L}*|[ŚS]wiad\p{L}*|Biegł\p{L}*|Protokolant\p{L}*)[^\n:]{0,60}:/u;

/** The words of a testimony split into statements; the record's own acts are not the witness's words. */
function statementsOf(body: string): string[] {
  return body
    .replace(/\b\d{2}:\d{2}:\d{2}\b/gu, "\n")
    // "ul. Długiej", "nr 5", "dr. Testowy": the full stop of an abbreviation ends no statement.
    .split(/\n\s*[-–•]\s*|(?<=[.!?])(?<!(?<!\p{L})(?:[Uu]l|[Aa]l|[Pp]l|[Oo]s|[Nn]r|[Aa]rt|[Dd]r|[Mm]gr|[Ii]nż|[Śś]w|[Ii]m|[Tt]zw|[Nn]p|[Tt]j|[Oo]k|godz|pkt|ust|poz|zam|ur|p|\p{Lu})\.)\s+(?=\p{Lu})/u)
    .map((item) => item.replace(/\s+/gu, " ").trim())
    // "Na pytanie pełnomocnika powoda: …" introduces the witness's answer, unless another person answers.
    .map((item) => (/^Na\s+pytani\p{L}*[^:]{0,120}\b(?:pow[óo]d(?:ka)?|pozwan[yae]|biegł\p{L}*)\s+(?:oświadcza|wyjaśnia|podaje|odpowiada)/iu.test(item) ? "" : item.replace(/^Na\s+pytani\p{L}*[^:]{0,120}:\s*[-–„]?\s*/iu, "")))
    .filter((item) => item.length >= 15 && !/^Na\s+pytani/iu.test(item) && !/^(?:Przewodnicząc\p{L}*|S[ąa]d\s|Pow[óo]d\s+(?:podnosi|ponosi|wnosi|oświadcza|precyzuje)|Pe[łl]nomocnik|Protok|W\s+tym\s+miejscu|[ŚS]wiadk\p{L}*\s+zwolniono)/u.test(item));
}

/**
 * The statements of each witness in a record: the text after the witness is called ("świadek X …
 * zeznaje:") up to the witness's release or the court's next decision, split into statements; in a
 * transcript ("Świadek X: …") each turn of the witness up to the next speaker.
 * The witness is the placeholder (or name) named after "świadek".
 */
export function witnessStatements(documentId: string, chunkIndex: number, text: string): Map<string, WitnessStatement[]> {
  const result = new Map<string, WitnessStatement[]>();
  const heading = recordHeading(text);
  const mentions = [...text.matchAll(new RegExp(`(?:Staje\\s+)?(?:[ŚSśs]wiadek|ŚWIADEK|SWIADEK)\\s*[–-]?\\s*(${NAME})`, "gu"))].map((match) => {
    const start = match.index + match[0].length;
    const upper = match[1] === match[1]!.toLocaleUpperCase("pl") && !match[1]!.startsWith("[");
    // "JAN TESTOWY" and "Jan Testowy" are one witness.
    const witness = upper ? match[1]!.toLocaleLowerCase("pl").replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toLocaleUpperCase("pl")) : match[1]!;
    return { witness, index: match.index, start, turn: /(?:^|\n)[^\S\n]*[-–]?[^\S\n]*$/u.test(text.slice(0, match.index)) && /^[^\S\n]*:/u.test(text.slice(start, start + 5)) };
  });
  // A witness only named in another's testimony ("świadek Adam F. kierował budową") ends nothing.
  const calls = mentions.filter((mention, index) => {
    const next = mentions.slice(index + 1).find((other) => other.witness !== mention.witness)?.index ?? text.length;
    const head = text.slice(mention.start, Math.min(next, mention.start + 600));
    const testimony = TESTIMONY.exec(head);
    // "Świadek X, lat 45, pouczony …, zeznaje": before the verb only the particulars of the call.
    return mention.turn || (testimony !== null && !RELEASE.test(head.slice(0, testimony.index)));
  });
  calls.forEach((call, index) => {
    const rest = text.slice(call.start, calls.slice(index + 1).find((other) => other.turn || other.witness !== call.witness)?.index ?? text.length);
    let body: string;
    if (call.turn) {
      const next = SPEAKER.exec(rest);
      body = rest.slice(rest.indexOf(":") + 1, next?.index);
    } else {
      const testimony = TESTIMONY.exec(rest)!;
      body = rest.slice(testimony.index + testimony[0].length);
    }
    const end = body.search(RELEASE);
    const list = result.get(call.witness) ?? [];
    for (const statement of statementsOf(end >= 0 ? body.slice(0, end) : body)) {
      // A witness called twice in one record ("stawił się świadek X", "Staje świadek X"): once.
      if (!list.some((item) => item.documentId === documentId && item.text === statement)) list.push({ documentId, chunkIndex, heading, text: statement });
    }
    result.set(call.witness, list);
  });
  return result;
}

function quantities(text: string): string[] {
  return [...new Set((fold(text).match(QUANTITY) ?? []).map((item) => item.trim()))];
}

/**
 * Pairs of statements of the same witness from different records (or the same record) on the same
 * topic, strongest first: shared words make the topic, differing quantities, a negation present
 * in one only and words of one only make the difference.
 */
export function statementPairs(byWitness: ReadonlyMap<string, WitnessStatement[]>, limit = 12): StatementPair[] {
  const pairs: StatementPair[] = [];
  for (const [witness, statements] of byWitness) {
    for (let i = 0; i < statements.length; i++) {
      for (let j = i + 1; j < statements.length; j++) {
        const first = statements[i]!;
        const second = statements[j]!;
        if (first.documentId === second.documentId && first.text === second.text) continue;
        const a = stemsOf(first.text);
        const b = new Set(stemsOf(second.text));
        const shared = a.filter((item) => b.has(item));
        const sameRecord = first.documentId === second.documentId;
        // F-240: a disclaimer of memory or knowledge in one record against an assessment or detail
        // on the same topic in another ("współpraca układała się dobrze" / "nie pamiętam … programista"):
        // one shared word of the topic is enough, the disclaimer is the difference.
        const ignA = disclaims(first.text);
        const ignB = disclaims(second.text);
        if (!sameRecord && shared.length >= 1 && ignA !== ignB && KNOWS.test(fold(ignA ? second.text : first.text))) {
          pairs.push({ witness, first, second, shared, differences: ["niepamięć lub brak wiedzy w jednej wypowiedzi wobec wiedzy w drugiej (SW-A9)"], score: (shared.length + 3) * 3 });
          continue;
        }
        // Within one record only a sharp difference (a quantity or a negation on three shared words).
        if (shared.length < 2) continue;
        const differences: string[] = [];
        const qa = quantities(first.text);
        const qb = quantities(second.text);
        const quantityDiffers = qa.length > 0 && qb.length > 0 && qa.join("|") !== qb.join("|");
        // Two shared words make a topic only with a differing quantity ("ostatnią wiadomość … w marcu
        // 2026" / "… w zeszłym roku"); otherwise three (V P 3/26: "pracowników" and "związany" paired
        // the witness's job with documents he never saw).
        if (shared.length < 3 && (sameRecord || !quantityDiffers)) continue;
        if (quantityDiffers) differences.push(`liczby i czas: „${qa.join(", ")}” wobec „${qb.join(", ")}”`);
        const negA = /\bnie\b/u.test(fold(first.text));
        const negB = /\bnie\b/u.test(fold(second.text));
        if (negA !== negB) differences.push("zaprzeczenie tylko w jednej wypowiedzi");
        const onlyA = a.filter((item) => !b.has(item)).slice(0, 4);
        const onlyB = [...b].filter((item) => !a.includes(item)).slice(0, 4);
        if (!differences.length && !(onlyA.length && onlyB.length)) continue;
        if (sameRecord && !differences.length) continue;
        const crossRecord = sameRecord ? 1 : 3;
        pairs.push({ witness, first, second, shared, differences, score: (shared.length + differences.length * 2) * crossRecord });
      }
    }
  }
  // Many topics, not one statement against all others: each statement in at most two pairs.
  const uses = new Map<string, number>();
  const chosen: StatementPair[] = [];
  for (const pair of pairs.sort((x, y) => y.score - x.score)) {
    const keys = [`${pair.first.documentId}|${pair.first.text}`, `${pair.second.documentId}|${pair.second.text}`];
    if (keys.some((key) => (uses.get(key) ?? 0) >= 2)) continue;
    for (const key of keys) uses.set(key, (uses.get(key) ?? 0) + 1);
    chosen.push(pair);
    if (chosen.length >= limit) break;
  }
  return chosen;
}

export function statementPairsPrompt(pairs: readonly StatementPair[]): string {
  if (!pairs.length) return "";
  return [
    "# ZEZNANIA TEGO SAMEGO ŚWIADKA — PARY WYPOWIEDZI NA TEN SAM TEMAT (zestawione przez aplikację)",
    "Wypowiedzi przypisane świadkowi w protokołach, zestawione tematycznie; zaznaczono różnice (liczby i czas, zaprzeczenie, słowa tylko w jednej, niepamięć wobec wiedzy). Para „niepamięć wobec wiedzy”: świadek w jednym protokole ocenił lub opisał to, czego w drugim „nie pamięta” albo co wyklucza — wykaż, że wiedzę miał (SW-A9). Oceń każdą parę: sprzeczność, uzupełnienie czy zgodność. Sprzeczność wykazuj dosłownym cytatem obu wypowiedzi ze wskazaniem protokołu (sygnatura, data) i znacznikiem dokumentu. Nie twórz sprzeczności, których cytaty nie pokazują.",
    ...pairs.map(
      (pair, index) =>
        `P${index + 1}. świadek ${pair.witness}\n  A [[LEXDOC:${pair.first.documentId}:${pair.first.chunkIndex}]] (${pair.first.heading || "protokół"}): „${pair.first.text}”\n  B [[LEXDOC:${pair.second.documentId}:${pair.second.chunkIndex}]] (${pair.second.heading || "protokół"}): „${pair.second.text}”${pair.differences.length ? `\n  różnice: ${pair.differences.join("; ")}` : ""}`
    )
  ].join("\n");
}

/** Goals of a credibility challenge: one per topic on which the witness's statements differ. */
export function credibilityGoals(pairs: readonly StatementPair[], limit = 6): string[] {
  return pairs.slice(0, limit).map((pair) => `Wykazać sprzeczność lub niespójność zeznań świadka ${pair.witness} w temacie: ${pair.shared.slice(0, 4).join(", ")}`);
}

/**
 * The matrix of a witness's testimony (user 2026-11-16: "facts from the matrix, once the
 * dependencies and the different statements on one topic are known", not the ten heaviest
 * sentences): rows are topics, columns are the records, cells hold every statement of the witness
 * on that topic in that record. A statement that only continues the previous one ("Trwało to może
 * 3 miesiące", "Dostawałem je raz na miesiąc") belongs to its topic. Topics join statements that
 * share a word rare in the testimony (idf-weighted), with no list of topics per case.
 */
export type TopicRow = { label: string; byRecord: Array<{ heading: string; documentId: string; statements: WitnessStatement[] }>; differences: string[] };

// A statement that refers back: its subject is in the previous statement.
const CONTINUES = /^(?:to|je|ją|go|on|ona|oni|one|tego|tam|wtedy|potem|było\s+to|trwało\s+to|\p{L}+(?:łem|łam|liśmy)\s+(?:je|ją|go|to))(?![\p{L}])/iu;

export function testimonyMatrix(statements: readonly WitnessStatement[], maxTopics = 10): TopicRow[] {
  // Units: a statement with the ones that continue it (same record, in order).
  const units: Array<{ statements: WitnessStatement[]; stems: Set<string> }> = [];
  for (const statement of statements) {
    const last = units[units.length - 1];
    if (last && CONTINUES.test(statement.text.trim()) && last.statements[0]!.documentId === statement.documentId) last.statements.push(statement);
    else units.push({ statements: [statement], stems: new Set() });
  }
  for (const unit of units) unit.stems = new Set(stemsOf(unit.statements.map((item) => item.text).join(" ")));
  const frequency = new Map<string, number>();
  for (const unit of units) for (const item of unit.stems) frequency.set(item, (frequency.get(item) ?? 0) + 1);
  // A word in few units of the testimony is a topic's word; a common one ("praca") is not.
  const rare = (item: string) => (frequency.get(item) ?? 0) <= Math.max(2, Math.ceil(units.length / 8));
  const similarity = (a: Set<string>, b: Set<string>) => {
    const shared = [...a].filter((item) => b.has(item) && rare(item));
    return { count: shared.length, weight: shared.reduce((sum, item) => sum + 1 / (frequency.get(item) ?? 1), 0) };
  };
  // Topics around a seed (no chaining: a unit joins a topic only if it is like the topic's seed),
  // seeds taken in the order of the testimony; a unit joins the most similar topic.
  const topicsList: Array<{ seed: Set<string>; units: typeof units }> = [];
  for (const unit of units) {
    let best: (typeof topicsList)[number] | null = null;
    let bestWeight = 0;
    for (const topic of topicsList) {
      const sim = similarity(unit.stems, topic.seed);
      if ((sim.count >= 2 || sim.weight >= 0.5) && sim.weight > bestWeight) {
        best = topic;
        bestWeight = sim.weight;
      }
    }
    if (best) best.units.push(unit);
    else topicsList.push({ seed: unit.stems, units: [unit] });
  }
  // Mutual nearest statements of two records (each the other's most similar in the other record)
  // tell one thing twice: the second joins the first one's topic, whatever the order of seeding.
  const recordOfUnit = (unit: (typeof units)[number]) => unit.statements[0]!.documentId;
  const nearest = units.map((unit) => {
    let best = -1;
    let bestWeight = 0.3;
    units.forEach((other, index) => {
      if (recordOfUnit(other) === recordOfUnit(unit)) return;
      const sim = similarity(unit.stems, other.stems);
      if (sim.weight > bestWeight) {
        best = index;
        bestWeight = sim.weight;
      }
    });
    return best;
  });
  const topicOf = (unit: (typeof units)[number]) => topicsList.find((topic) => topic.units.includes(unit))!;
  units.forEach((unit, index) => {
    const other = nearest[index]!;
    if (other < 0 || nearest[other] !== index || index > other) return;
    const home = topicOf(unit);
    const away = topicOf(units[other]!);
    if (home === away) return;
    away.units = away.units.filter((item) => item !== units[other]);
    home.units.push(units[other]!);
  });
  // A topic heard in one record only and one heard in another record only, on the same subject
  // (one rarer word in common is enough here), are one topic told twice: joined.
  const recordsOf = (topic: (typeof topicsList)[number]) => new Set(topic.units.flatMap((unit) => unit.statements.map((item) => item.documentId)));
  const stemsOfTopic = (topic: (typeof topicsList)[number]) => new Set(topic.units.flatMap((unit) => [...unit.stems]));
  for (let i = 0; i < topicsList.length; i++) {
    const a = topicsList[i]!;
    const recordsA = recordsOf(a);
    if (recordsA.size !== 1 || !a.units.length) continue;
    let best = -1;
    let bestWeight = 0.4;
    for (let j = 0; j < topicsList.length; j++) {
      const b = topicsList[j]!;
      if (i === j || !b.units.length) continue;
      const recordsB = recordsOf(b);
      if (recordsB.size !== 1 || [...recordsB][0] === [...recordsA][0]) continue;
      const sim = similarity(stemsOfTopic(a), stemsOfTopic(b));
      if (sim.weight > bestWeight) {
        best = j;
        bestWeight = sim.weight;
      }
    }
    if (best >= 0) {
      topicsList[best]!.units.push(...a.units);
      a.units = [];
    }
  }
  const topics = new Map(topicsList.filter((topic) => topic.units.length).map((topic, index) => [index, topic.units]));
  const rows: Array<TopicRow & { weight: number }> = [];
  for (const group of topics.values()) {
    const all = group.flatMap((unit) => unit.statements);
    const records = [...new Set(all.map((item) => item.documentId))];
    const counts = new Map<string, number>();
    for (const unit of group) for (const item of unit.stems) if (rare(item)) counts.set(item, (counts.get(item) ?? 0) + 1);
    const label = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([item]) => item).join(", ");
    const byRecord = records.map((documentId) => {
      const statementsOf = all.filter((item) => item.documentId === documentId);
      return { documentId, heading: statementsOf[0]!.heading, statements: statementsOf };
    });
    const differences: string[] = [];
    if (byRecord.length >= 2) {
      const quantitiesOf = byRecord.map((column) => quantities(column.statements.map((item) => item.text).join(" ")));
      if (quantitiesOf.every((list) => list.length) && new Set(quantitiesOf.map((list) => list.join("|"))).size > 1) {
        differences.push(`liczby i czas: ${byRecord.map((column, index) => `${column.heading || column.documentId}: „${quantitiesOf[index]!.join(", ")}”`).join(" wobec ")}`);
      }
    }
    // Rows on which the records differ first, then rows heard in both, then the rest.
    const weight = (byRecord.length >= 2 ? 10 : 0) + differences.length * 5 + all.length;
    rows.push({ label, byRecord, differences, weight });
  }
  return rows.sort((a, b) => b.weight - a.weight).slice(0, maxTopics).map(({ weight: _weight, ...row }) => row);
}

export function testimonyMatrixPrompt(witness: string, rows: readonly TopicRow[]): string {
  if (!rows.length) return "";
  return [
    `# MACIERZ ZEZNAŃ ŚWIADKA ${witness} — TEMATY × PROTOKOŁY (zestawione przez aplikację)`,
    "Wiersz = temat, kolumny = protokoły; w komórce wszystkie wypowiedzi świadka na ten temat w tym protokole (dosłownie). Pracuj na macierzy: dla każdego tematu z dwoma protokołami porównaj komórki (sprzeczność, zmiana wersji, nowy element, zgodność) i oceń, czy ocena świadka zgadza się z jego własnym opisem faktów. Fakty do pisma bierz z macierzy, cytując obie komórki ze wskazaniem protokołu.",
    ...rows.map(
      (row, index) =>
        `T${index + 1}. temat: ${row.label || "—"}${row.differences.length ? ` · różnice: ${row.differences.join("; ")}` : ""}\n` +
        row.byRecord.map((column) => `  [${column.heading || column.documentId}] ${column.statements.map((item) => `„${item.text}” [[LEXDOC:${item.documentId}:${item.chunkIndex}]]`).join(" ")}`).join("\n")
    )
  ].join("\n");
}

/** One goal per topic heard in two records (no duplicates for one topic). */
export function matrixGoals(witness: string, rows: readonly TopicRow[], limit = 6): string[] {
  return rows.filter((row) => row.byRecord.length >= 2).slice(0, limit).map((row) => `Wykazać sprzeczność lub zmianę wersji zeznań świadka ${witness} w temacie: ${row.label}`);
}

/**
 * A name's key across transliterations ("Jurij Lenk" / "Yurii Lenk", "Mychajło" / "Mykhailo"): the same
 * witness in two records written differently (V P 3/26 and IV P 12/25). Not for symbols ([PII…]).
 */
export function transliteratedName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ł/gu, "l")
    .split(/\s+/u)
    .map((word) =>
      word
        .replace(/kh/gu, "ch")
        .replace(/sh/gu, "sz")
        .replace(/zh/gu, "z")
        .replace(/ts/gu, "c")
        .replace(/^y(?=[aeiou])/u, "j")
        .replace(/yu/gu, "ju")
        .replace(/ya/gu, "ja")
        .replace(/ye/gu, "je")
        .replace(/(?:ii|iy|yi|ij|yj)$/u, "ij")
        .replace(/y(?=[aeiou])/gu, "j")
        .replace(/w/gu, "v")
        .replace(/([a-z])\1/gu, "$1")
    )
    .join(" ");
}
