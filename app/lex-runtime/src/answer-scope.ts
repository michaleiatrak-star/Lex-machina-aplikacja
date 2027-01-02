import { caseScopes, type ScopeSample } from "./usage-log.js";
import type { PathProfile } from "./mandatory-path.js";

/**
 * The user's choice beside the message: a short answer or a full analysis; none: the application decides, as before.
 * It picks the router's profile and the answer's length, never the checks: provisions, citations and the criminal
 * qualifier are verified in both (PROFIL-LEKKI, rule 3).
 */
export type AnswerScope = "SHORT" | "FULL";

export const parseAnswerScope = (value: unknown): AnswerScope | undefined => (value === "SHORT" || value === "FULL" ? value : undefined);

export function answerScopePrompt(scope: AnswerScope | undefined, profile: PathProfile, workflow: boolean): string[] {
  // A letter's steps have their own form and length.
  if (!scope || workflow) return [];
  if (scope === "FULL") {
    return ["# ZAKRES ODPOWIEDZI — WYBÓR UŻYTKOWNIKA: PEŁNA ANALIZA\nPrzeprowadź pełną analizę: stan faktyczny, podstawa prawna, przesłanki po kolei, argumenty obu stron, dowody, ryzyka, terminy i wniosek. Nie skracaj jej do samej odpowiedzi."];
  }
  return [
    "# ZAKRES ODPOWIEDZI — WYBÓR UŻYTKOWNIKA: KRÓTKO\n" +
      "Najpierw wprost odpowiedź na pytanie, potem podstawa prawna (artykuł i akt, zweryfikowane jak zawsze), najważniejszy wyjątek albo ryzyko i termin, jeśli biegnie; razem do około 250 słów. " +
      "Krótsza jest treść, nie kontrola: niczego nie powołuj z pamięci. Gdy krótka odpowiedź wprowadzałaby w błąd (wynik zależy od brakującego faktu), napisz to jednym zdaniem." +
      (profile === "PELNY" ? " W tej sprawie kontrole idą w pełnym zakresie (sprawa karna, pismo albo sprawdzenie cudzego materiału): skróć tylko tekst odpowiedzi." : "")
  ];
}

export type ScopeEstimate = { seconds: number; tokens: number; samples: number };

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** What an answer of this scope usually takes on this account and model; null before three such answers. */
export function scopeEstimate(samples: readonly ScopeSample[] | undefined): ScopeEstimate | null {
  if (!samples || samples.length < 3) return null;
  return { seconds: Math.round(median(samples.map((item) => item.ms)) / 1000), tokens: median(samples.map((item) => item.tokens)), samples: samples.length };
}

export function scopeEstimates(userId: string, provider: string, model: string): Record<AnswerScope, ScopeEstimate | null> {
  const found = caseScopes(userId, provider, model);
  return { SHORT: scopeEstimate(found.LEKKI), FULL: scopeEstimate(found.PELNY) };
}
