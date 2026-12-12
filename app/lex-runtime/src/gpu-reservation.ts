/**
 * The graphics card held for Bielik training (user 2026-12-12: "zwolnienia zasobów karty do nauki").
 * While it is held, OCR and transcription run on the processor: their workers would take memory the
 * training needs, and on Windows the driver then moves training memory to RAM, many times slower.
 */
let holder: string | null = null;

export function holdGpu(owner: string): void {
  holder = owner;
}

export function releaseGpu(owner: string): void {
  if (holder === owner) holder = null;
}

export function gpuHeld(): boolean {
  return holder !== null;
}
