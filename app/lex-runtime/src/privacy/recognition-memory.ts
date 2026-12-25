import { CURRENT_APPLICATION_VERSION } from "../update-discovery.js";
import type { PiiSpan } from "./pseudonymizer.js";

/**
 * The recognizers' findings for the parts of a case's conversation, kept with the case between runs of the
 * application. Without it the first message after each start read the whole conversation again: 127-318 s before
 * the model was asked, 2-20 s after (live pleading 2026-12-25). A part is known by the hash of its text; findings of
 * another version of the application are not used (its dictionaries and rules may find more).
 */
export type RecognitionStore = { read(): Promise<string | null>; write(content: string): Promise<void> };

const MAX_ENTRIES = 600;
const MAX_CHARS = 6_000_000;

export type KeptRecognition = Map<string, PiiSpan[]>;

export function parseRecognitionMemory(content: string | null): KeptRecognition {
  const kept: KeptRecognition = new Map();
  if (!content) return kept;
  try {
    const stored = JSON.parse(content) as { schemaVersion?: number; version?: string; parts?: Array<[string, PiiSpan[]]> };
    if (stored.schemaVersion !== 1 || stored.version !== CURRENT_APPLICATION_VERSION || !Array.isArray(stored.parts)) return kept;
    for (const [key, spans] of stored.parts) {
      if (!/^[012]:[a-f0-9]{64}$/u.test(key) || !Array.isArray(spans)) return new Map();
      if (!spans.every((span) => Number.isSafeInteger(span?.start) && Number.isSafeInteger(span.end) && span.start >= 0 && span.end > span.start && typeof span.kind === "string" && typeof span.value === "string")) return new Map();
      kept.set(key, spans);
    }
  } catch {
    return new Map();
  }
  return kept;
}

/** The newest parts, up to the limits. */
export function recognitionMemoryContent(kept: KeptRecognition): string {
  const parts: Array<[string, PiiSpan[]]> = [];
  let chars = 0;
  for (const entry of [...kept].slice(-MAX_ENTRIES).reverse()) {
    chars += JSON.stringify(entry).length;
    if (chars > MAX_CHARS) break;
    parts.unshift(entry);
  }
  return JSON.stringify({ schemaVersion: 1, version: CURRENT_APPLICATION_VERSION, parts });
}
