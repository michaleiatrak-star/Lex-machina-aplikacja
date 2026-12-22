// What each closed step of a case workflow established (its answer), kept in the workflow's state for the
// later steps: a long conversation is summarized and a local model has a short history, so a step that
// builds on an earlier one ("mapa faktów" of Przejście I in Przejście III) must not depend on the chat.
// Evidence and witness procedures had it (task 03.4); the court analysis and the chronology did not
// (probe 2026-12-22: nothing of Przejście I reached Przejścia II-IV, the gate or the report).

export type StepFindings = Record<string, { text: string; at: string }>;

const FINDING_MAX = 12_000;
const FINDINGS_MAX = 16;

// The start and the end of a long result: a step's last section (KROK 3B, the list of corrections) stood
// at the end and was cut without a word.
function bounded(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = Math.floor(max * 0.35);
  const head = Math.max(0, max - tail - 80);
  return `${text.slice(0, head)}\n[… skrócono środek: ${text.length - head - tail} znaków; pełny tekst w rozmowie]\n${text.slice(-tail)}`;
}

/** The closed step's answer kept for the later steps (the disclaimer dropped, bounded). */
export function withStepFinding(findings: StepFindings | undefined, checkpoint: string, answer: string, at = new Date().toISOString()): StepFindings | undefined {
  const text = bounded(answer.replace(/\n-{3,}\n⚖️[\s\S]*$/u, "").replace(/\n{3,}/gu, "\n\n").trim(), FINDING_MAX);
  if (!text || findings?.[checkpoint]?.text === text) return findings;
  const { [checkpoint]: _before, ...others } = findings ?? {};
  return Object.fromEntries(Object.entries({ ...others, [checkpoint]: { text, at } }).slice(-FINDINGS_MAX));
}

/** The findings left when these steps open again. */
export function withoutStepFindings(findings: StepFindings | undefined, reopened: ReadonlySet<string>): StepFindings | undefined {
  return findings ? Object.fromEntries(Object.entries(findings).filter(([checkpoint]) => !reopened.has(checkpoint))) : undefined;
}

/** The earlier steps' findings for the step now running, in the workflow's order, within the budget. */
export function stepFindingsPrompt(order: readonly string[], findings: StepFindings | undefined, current: string, budget: number, carried: ReadonlyArray<{ title: string; text: string }> = []): string | null {
  const parts = [
    ...carried.filter((item) => item.text.trim()).map((item) => ({ title: `Z innej ścieżki tej sprawy: ${item.title}`, text: item.text })),
    ...order
      .slice(0, Math.max(0, order.indexOf(current)))
      .filter((checkpoint) => findings?.[checkpoint])
      .map((checkpoint) => ({ title: checkpoint, text: findings![checkpoint]!.text }))
  ];
  if (!parts.length) return null;
  const total = parts.reduce((sum, part) => sum + part.text.length + 40, 0);
  const share = total <= budget ? Number.POSITIVE_INFINITY : Math.max(800, Math.floor(budget / parts.length));
  return [
    "# USTALENIA Z ZAMKNIĘTYCH KROKÓW TEJ SPRAWY (zapisane przez aplikację)",
    "Wyniki wcześniejszych kroków tej procedury: opieraj na nich ten krok; nie ustalaj ich od nowa i nie pomijaj; rozbieżność z dokumentami wskaż wprost.",
    ...parts.map((part) => `## ${part.title}\n${bounded(part.text, share)}`)
  ].join("\n\n");
}
