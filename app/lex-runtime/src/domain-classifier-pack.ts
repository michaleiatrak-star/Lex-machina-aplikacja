// The domain classifier's weights stored compactly (train-domain-classifier.ts): the feature names
// joined by "\n" and, per feature, one signed byte per class (base64), the weight = byte * scale.
import type { LearnedWeights } from "./routing-learned.js";

export type PackedWeights = { classes: string[]; names: string; scale: number; data: string };

export function unpackWeights(packed: PackedWeights): LearnedWeights {
  const names = packed.names.split("\n");
  const bytes = Int8Array.from(Buffer.from(packed.data, "base64"), (value) => (value > 127 ? value - 256 : value));
  const K = packed.classes.length;
  const weights: LearnedWeights["weights"] = {};
  names.forEach((name, f) => {
    const row: Array<[number, number]> = [];
    for (let k = 0; k < K; k++) {
      const value = bytes[f * K + k]!;
      if (value) row.push([k, value * packed.scale]);
    }
    if (row.length) weights[name] = row;
  });
  return { classes: packed.classes, weights };
}

export function packWeights(classes: string[], rows: Array<[string, Float64Array | number[]]>): PackedWeights {
  const K = classes.length;
  let top = 1e-9;
  for (const [, values] of rows) for (let k = 0; k < K; k++) top = Math.max(top, Math.abs(values[k]!));
  const scale = top / 127;
  const bytes = new Int8Array(rows.length * K);
  rows.forEach(([, values], f) => {
    for (let k = 0; k < K; k++) bytes[f * K + k] = Math.max(-127, Math.min(127, Math.round(values[k]! / scale)));
  });
  return { classes, names: rows.map(([name]) => name).join("\n"), scale, data: Buffer.from(bytes.buffer).toString("base64") };
}
