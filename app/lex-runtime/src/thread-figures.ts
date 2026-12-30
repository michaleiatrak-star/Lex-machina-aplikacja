import { statedAmounts } from "./amount-references.js";
import { FRESHNESS_MAX_AGE_MS } from "./verification-ledger.js";

/**
 * The sums, rates and empty fields a case's answers wrote or marked, with the outcome of their check
 * (user 2026-12-30: "program ma pamiętać wszystkie dane, które oznaczał lub wprowadzał, w tym weryfikację").
 * Until now each turn checked them from the start: "193,48 zł", counted by the application in one answer,
 * came back with ⚠️ in the letter corrected next.
 */
export type FigureStatus =
  // The user's or a document's own figure.
  | "GIVEN"
  // Counted by the application, read in an official source, or following from the case's figures.
  | "CONFIRMED"
  // Shown with ⚠️: nothing confirmed it.
  | "UNCONFIRMED";

export type ThreadFigure = {
  key: string;
  value: string;
  status: FigureStatus;
  at: string;
  // Where it was confirmed ("M.P. 2026 poz. 367", "obliczenie aplikacji").
  origin?: string;
  // The words before it in the answer, without aliases of personal data.
  about?: string;
  // A rate or an announced sum: good for a week, then read again (it changes with the next announcement).
  announced?: true;
};

const MAX_FIGURES = 400;
const MAX_PROMPT_FIGURES = 60;
const MAX_FIELDS = 60;
const FIELD = /⬛\s*\[([^\]\r\n]{1,160})\]|\[⬛?\s*UZUPEŁNIJ:\s*([^\]\r\n]{1,140})\]/gu;
const MARKED = /^[*_\s)]{0,4}⚠/u;

const plain = (text: string): string =>
  text.replace(/\[(?:LMPII:D\d{2}|PII):[^\]]*\]/gu, "…").replace(/(?:✅|⚠\uFE0F?)\s*\[[^\]]*\]/gu, "").replace(/[*_|#>`]+/gu, " ").replace(/\s+/gu, " ").trim();

/** Figures of one turn: `answer` with aliases of personal data, before they are restored. */
export function turnFigures(args: {
  answer: string;
  given: readonly string[];
  confirmed: ReadonlySet<string>;
  originOf: (key: string) => string | undefined;
  at: string;
}): ThreadFigure[] {
  const out = new Map<string, ThreadFigure>();
  const givenKeys = new Set<string>();
  for (const text of args.given) for (const line of text.split("\n")) for (const item of statedAmounts(line)) {
    givenKeys.add(item.key);
    out.set(item.key, { key: item.key, value: item.text.trim(), status: "GIVEN", at: args.at, ...about(line, item.start) });
  }
  for (const line of args.answer.split("\n")) for (const item of statedAmounts(line)) {
    if (givenKeys.has(item.key)) continue;
    const marked = MARKED.test(line.slice(item.end));
    const confirmed = args.confirmed.has(item.key);
    if (!marked && !confirmed) continue;
    // A figure marked in one place of the answer is unconfirmed in all of it.
    const known = out.get(item.key);
    if (known && (!marked || known.status === "UNCONFIRMED")) continue;
    const origin = marked ? undefined : args.originOf(item.key);
    out.set(item.key, {
      key: item.key, value: item.text.trim(), status: marked ? "UNCONFIRMED" : "CONFIRMED", at: args.at,
      ...(origin ? { origin } : {}),
      ...(known?.about ? { about: known.about } : about(line, item.start)),
      ...(!marked && (item.key.endsWith("P") || /^(?:M\.P\.|Dz\.U\.)/u.test(origin ?? "")) ? { announced: true as const } : {})
    });
  }
  return [...out.values()];
}

function about(line: string, start: number): { about?: string } {
  const words = plain(line.slice(0, start)).slice(-90).replace(/^\S*\s/u, "").trim();
  return words.length > 2 ? { about: words } : {};
}

/** Labels of the empty fields ("⬛ [UZUPEŁNIJ: numer rachunku]") of the letter an answer carries. */
export function openFields(answer: string): string[] {
  return [...new Set([...answer.matchAll(FIELD)].map((match) => plain((match[1] ?? match[2] ?? "").replace(/^UZUPEŁNIJ:\s*/u, ""))).filter(Boolean))].slice(0, MAX_FIELDS);
}

/** Newest wins; what the user or a document gave stays given when an answer only repeats it. */
export function mergeFigures(previous: readonly ThreadFigure[], turn: readonly ThreadFigure[]): ThreadFigure[] {
  const all = new Map(previous.map((figure) => [figure.key, figure]));
  for (const figure of turn) {
    const known = all.get(figure.key);
    all.delete(figure.key);
    all.set(figure.key,
      known?.status === "GIVEN" && figure.status !== "GIVEN" ? { ...known, at: figure.at }
      // Repeated from memory: the day and the source of its check stay, or it would never be read again.
      : known?.status === "CONFIRMED" && figure.status === "CONFIRMED" && !figure.origin ? { ...figure, at: known.at, ...(known.origin ? { origin: known.origin } : {}), ...(known.announced ? { announced: true as const } : {}) }
      : figure);
  }
  return [...all.values()].slice(-MAX_FIGURES);
}

export const figureUsable = (figure: ThreadFigure, now: Date = new Date()): boolean =>
  figure.status !== "UNCONFIRMED" && !(figure.announced && now.getTime() - Date.parse(figure.at) > FRESHNESS_MAX_AGE_MS);

export function validFigures(value: unknown): ThreadFigure[] {
  return !Array.isArray(value) ? [] : value.filter((item): item is ThreadFigure =>
    Boolean(item) && typeof item.key === "string" && typeof item.value === "string" && typeof item.at === "string" && !Number.isNaN(Date.parse(item.at)) && ["GIVEN", "CONFIRMED", "UNCONFIRMED"].includes(item.status)).slice(-MAX_FIGURES);
}

export function figuresPrompt(figures: readonly ThreadFigure[], fields: readonly string[], now: Date = new Date()): string[] {
  const line = (figure: ThreadFigure) => `- ${figure.value}${figure.about ? ` (${figure.about})` : ""}${figure.origin ? `, źródło: ${figure.origin}` : ""}, ${figure.at.slice(0, 10)}`;
  const newest = [...figures].reverse();
  const part = (title: string, chosen: ThreadFigure[]) => (chosen.length ? [title, ...chosen.slice(0, MAX_PROMPT_FIGURES).map(line)] : []);
  return [
    ...part("Kwoty i stopy podane przez użytkownika lub w dokumentach (nie pytaj o nie ponownie; późniejsza korekta użytkownika ma pierwszeństwo):", newest.filter((figure) => figure.status === "GIVEN")),
    ...part("Kwoty i stopy już policzone lub potwierdzone (powtarzaj bez zmian; policz od nowa, gdy zmieniły się dane, na których stoją, albo data):", newest.filter((figure) => figure.status === "CONFIRMED" && figureUsable(figure, now))),
    ...part("Wartości ogłaszane okresowo, potwierdzone dawniej: odczytaj ponownie, zanim ich użyjesz:", newest.filter((figure) => figure.status === "CONFIRMED" && !figureUsable(figure, now))),
    ...part("Wartości oznaczone wcześniej jako niezweryfikowane: potwierdź narzędziem albo zostaw oznaczenie:", newest.filter((figure) => figure.status === "UNCONFIRMED")),
    ...(fields.length ? [`Pola pisma nadal puste: ${fields.join("; ")}. Wypełnij te, na które są już dane w sprawie; pozostałe zostaw.`] : [])
  ];
}
