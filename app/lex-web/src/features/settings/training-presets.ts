// Recommended training values, set as soon as the set is chosen (user 2026-12-11: "dla obu zbiorow
// ustaw optymalne wartosci ... od razu po wyborze zbioru"). The user may still change each value.
export type TrainingScope = "LAW" | "ROUTING" | "BOTH" | "MECHANICS";

export type TrainingPreset = { epochs: number; learningRate: number; loraRank?: number };

/**
 * Routing is a choice from a list with short answers: 2 epochs, rank 16. The acts are a wide body of
 * text: 1 epoch (more fixes old wordings), rank 32. Continuing an adapter: a half learning rate so the
 * new examples do not wash out what it knows; its rank is kept (the adapter's own), so none is set.
 * Mechanics are ~6 000 short answers of a fixed shape (rules of behaviour, not knowledge): 3 epochs to
 * fix the shape, rank 16 as for routing.
 */
export function trainingPreset(scope: TrainingScope, continuing: boolean): TrainingPreset {
  const epochs = scope === "MECHANICS" ? 3 : scope === "ROUTING" ? 2 : 1;
  if (continuing) return { epochs, learningRate: 5e-5 };
  return { epochs, learningRate: 1e-4, loraRank: scope === "ROUTING" || scope === "MECHANICS" ? 16 : 32 };
}
