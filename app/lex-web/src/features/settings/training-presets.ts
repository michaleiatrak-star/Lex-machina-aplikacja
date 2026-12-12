// Recommended training values, set as soon as the set is chosen (user 2026-12-11: "dla obu zbiorow
// ustaw optymalne wartosci ... od razu po wyborze zbioru"). The user may still change each value.
export type TrainingScope = "LAW" | "ROUTING" | "BOTH" | "MECHANICS" | "ROUTING_MECHANICS";

export type TrainingPreset = { epochs: number; learningRate: number; loraRank?: number };

/**
 * After expert guidance (QLoRA; Biderman et al. 2024 "LoRA Learns Less and Forgets Less"; Thinking
 * Machines "LoRA Without Regret"; Unsloth's LoRA guide): LoRA on all linear layers, alpha = 2 x rank,
 * a rate about 10x that of full fine-tuning (Unsloth starts at 0.0002), 1 to 3 epochs.
 * Routing and the mechanics are short answers of a fixed shape: 0.0002, rank 16; routing 2 epochs,
 * the mechanics (~6 000 examples) 3. The acts are a wide body of facts, where a higher rate learns
 * more and forgets more of the base: 0.0001, rank 32, 1 epoch (more fixes old wordings).
 * Continuing an adapter: half the rate, so the new examples do not wash out what it knows; its rank
 * is kept (the adapter's own), so none is set.
 */
export function trainingPreset(scope: TrainingScope, continuing: boolean): TrainingPreset {
  // Routing with the mechanics: 2 epochs, as routing (its ~140 000 cases outweigh the ~3 300 of the mechanics).
  const epochs = scope === "MECHANICS" ? 3 : scope === "ROUTING" || scope === "ROUTING_MECHANICS" ? 2 : 1;
  const shape = scope === "ROUTING" || scope === "MECHANICS" || scope === "ROUTING_MECHANICS";
  const learningRate = shape ? 2e-4 : 1e-4;
  if (continuing) return { epochs, learningRate: learningRate / 2 };
  return { epochs, learningRate, loraRank: shape ? 16 : 32 };
}
