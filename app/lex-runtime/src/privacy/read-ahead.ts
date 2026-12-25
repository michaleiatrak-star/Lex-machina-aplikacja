/**
 * The answer read for names while the model writes it. The next step sends it back anonymized, and a recognizer that
 * has kept its paragraphs starts at once; read only after the step, a long answer took 25-37 s (live pleading
 * 2026-12-25). The model writes some 400 characters a second, the recognizer reads some 2 000.
 */
export function readAhead(recognize: (text: string) => Promise<unknown>, every = 3_000): (written: string) => void {
  let read = 0;
  return (written: string) => {
    // A new turn after a tool round starts the text again.
    if (written.length < read) read = 0;
    // Whole paragraphs only: the last one is still being written.
    const end = written.lastIndexOf("\n\n");
    if (end - read < every) return;
    const part = written.slice(read, end);
    read = end;
    void recognize(part).catch(() => undefined);
  };
}
