import { userWork } from "../user-work.js";
import { backgroundThreads, measureLoad } from "../background-load.js";
import { MATRIX_IDLE_MS, type Embedder } from "../case-law-semantic.js";
import { E5_ROUTING, embedderFor, ensureModel } from "../routing-model.js";
import { refreshGlossary } from "./glossary.js";
import type { NationalLawStore } from "./store.js";

/**
 * A country's articles by meaning, beside the search by words (multilingual-e5-small, the model routing that
 * country already uses). 88 questions, 2026-12-24, the right article first / among 4 / among 6: words 42/64/67,
 * with this list at weight 2 53/69/71.
 */
const DIMENSIONS = 384;
const BATCH = 32;
/** A new title is mostly "Law amending Law …": the changed act itself goes first. */
const CHANGING = 0.02;
const CACHE_REFRESH_MS = 5 * 60_000;
const QUESTION_MS = 6_000;

export type MeaningUnit = { id: number; name: string; heading: string; body: string };
export type VectorRow = { ref: string; unit: string; name: string; vector: Uint8Array };

/** "LAW N° 66/2018 OF 30/08/2018 REGULATING LABOUR IN RWANDA" -> "regulating labour in rwanda". */
export const subjectOf = (name: string): string => name.replace(/^.*?\d{4}\s+(?:OF\s+[\d/ ]+\s+)?/u, "").slice(0, 110).toLowerCase();
export const passageOf = ({ name, heading, body }: MeaningUnit): string => `${heading}. ${subjectOf(name)}. ${body.slice(heading.length, heading.length + 260)}`;

/** A unit vector in int8; the scale is not kept, as the scores of the search are of one length. */
export function packed(vector: Float32Array): Uint8Array {
  let largest = 0;
  for (const value of vector) largest = Math.max(largest, Math.abs(value));
  return new Uint8Array(Int8Array.from(vector, (value) => Math.round((value / (largest || 1)) * 127)).buffer);
}

export class NationalMeaning {
  private cache: { keys: Array<{ ref: string; unit: string }>; matrix: Int8Array; factors: Float32Array; minus: Float32Array; held: number; at: number } | null = null;
  private idle: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private waited = 0;

  constructor(
    private readonly store: NationalLawStore,
    private readonly embedder: Embedder = embedderFor(E5_ROUTING),
    private readonly model: () => Promise<boolean> = () => ensureModel(E5_ROUTING)
  ) {}

  /** Vectors of up to `max` articles still without one; how many were made. */
  async indexNext(max = 256): Promise<number> {
    const units = this.store.unitsWithoutVector(max);
    for (let from = 0; from < units.length && !userWork.paused(); from += BATCH) {
      const part = units.slice(from, from + BATCH);
      const vectors = await this.embedder.embed(part.map(passageOf), "passage");
      this.store.putVectors(part.map((unit, index) => ({ id: unit.id, vector: packed(vectors[index]!) })));
    }
    return units.length;
  }

  /** In the background, when the computer has room; an hour later again for the acts read since. */
  start(): void {
    if (this.running) return;
    this.running = true;
    const step = async (): Promise<void> => {
      let wait = 60_000;
      if (userWork.paused()) {
        this.timer = setTimeout(() => void step(), 5_000);
        this.timer.unref?.();
        return;
      }
      try {
        await refreshGlossary(this.store);
        if (!(await this.model())) wait = 3_600_000;
        else if (this.waited < 60 && backgroundThreads(await measureLoad()) === 0) {
          this.waited += 1;
          wait = 20_000;
        } else {
          this.waited = 0;
          wait = this.running && (await this.indexNext()) > 0 ? 500 : 300_000;
        }
      } catch (error) {
        process.stderr.write(`LEX_NATIONAL_MEANING:${error instanceof Error ? error.message : String(error)}\n`);
        wait = 600_000;
      }
      if (!this.running) return;
      this.timer = setTimeout(() => void step(), wait);
      this.timer.unref?.();
    };
    this.timer = setTimeout(() => void step(), 5_000);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.idle) clearTimeout(this.idle);
    this.timer = this.idle = null;
    this.cache = null;
    this.embedder.close();
  }

  private vectors() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => (this.cache = null), MATRIX_IDLE_MS);
    this.idle.unref?.();
    const { units, vectors: held } = this.store.vectorCounts();
    // A part of the articles would push the others down: used once nine in ten have a vector.
    if (!held || held < units * 0.9) return null;
    if (this.cache && (this.cache.held === held || Date.now() - this.cache.at < CACHE_REFRESH_MS)) return this.cache;
    const keys: Array<{ ref: string; unit: string }> = [];
    const matrix = new Int8Array(held * DIMENSIONS), factors = new Float32Array(held), minus = new Float32Array(held);
    for (const { ref, unit, name, vector } of this.store.vectorRows()) {
      const row = keys.length;
      if (row >= held || vector.byteLength !== DIMENSIONS) continue;
      const values = new Int8Array(vector.buffer, vector.byteOffset, DIMENSIONS);
      let square = 0;
      for (const value of values) square += value * value;
      matrix.set(values, row * DIMENSIONS);
      factors[row] = 1 / Math.sqrt(square || 1);
      minus[row] = this.store.source.changing?.test(name) ? CHANGING : 0;
      keys.push({ ref, unit });
    }
    return (this.cache = { keys, matrix, factors, minus, held, at: Date.now() });
  }

  /** The articles nearest in meaning, best first; none while the vectors are being made or the model is slow. */
  async nearest(question: string, limit = 80): Promise<Array<{ ref: string; unit: string }>> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const held = this.vectors();
      if (!held || !question.trim()) return [];
      const [query] = await Promise.race([
        this.embedder.embed([question], "query"),
        new Promise<Float32Array[]>((resolve) => { timer = setTimeout(() => resolve([]), QUESTION_MS); })
      ]);
      if (!query) return [];
      const scores = new Float32Array(held.keys.length);
      for (let row = 0; row < scores.length; row += 1) {
        let dot = 0;
        for (let column = 0, at = row * DIMENSIONS; column < DIMENSIONS; column += 1) dot += held.matrix[at + column]! * query[column]!;
        scores[row] = dot * held.factors[row]! - held.minus[row]!;
      }
      return [...scores.keys()].sort((a, b) => scores[b]! - scores[a]!).slice(0, limit).map((row) => held.keys[row]!);
    } catch (error) {
      process.stderr.write(`LEX_NATIONAL_MEANING:${error instanceof Error ? error.message : String(error)}\n`);
      return [];
    } finally {
      clearTimeout(timer);
    }
  }
}
