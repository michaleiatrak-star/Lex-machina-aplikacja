/**
 * A measurement of OCR and the quiet reading of scans never run at once: both are background work, and a
 * scan read alongside made the processor look several times slower (807 s for 4 pages, 2026-12-30).
 */
export class OneAtATime {
  private tail: Promise<unknown> = Promise.resolve();

  alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }
}

export const ocrMeasurement = new OneAtATime();
