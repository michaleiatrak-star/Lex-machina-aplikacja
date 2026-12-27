import { applyPointEdits } from "./answer-corrections.js";
import { answerContractLines } from "./answer-document.js";

// The last reading of a contract (AU-DISC) comes after its clean text (AU-STRIP) and may still find a gap. Told in
// prose, the changes were left for the user to copy into the Word file by hand (live contract 2026-12-27: three of
// them). The model gives them as edits and the application puts them into the contract's text and its file.
export const CONTRACT_EDITS_MARKER = "=== POPRAWKI UMOWY ===";
export const CONTRACT_EDITS_FORM =
  `Gdy to czytanie ujawni wadę tekstu umowy (błąd przepisania, sprzeczność, lukę), nie każ użytkownikowi nanosić zmian: w odpowiedzi opisz każdą jednym zdaniem (miejsce i powód), a na samym końcu dodaj wiersz ${CONTRACT_EDITS_MARKER} i pod nim wiersze JSON, jeden obiekt na zmianę: {"bylo": "fragment tekstu umowy z poprzedniego kroku skopiowany dosłownie, krótki, ale jednoznaczny", "ma_byc": "nowe brzmienie bez znaczników weryfikacji"}. Aplikacja naniesie je w tekście umowy i w pliku Word. Nowy ustęp dopisz w "ma_byc" po powtórzonym końcu poprzedniego. Bez wad tekstu nie dodawaj tego wiersza.`;

export type ContractEdit = { from: string; to: string };

/** The answer without its block of edits, and the edits; null when it holds none. */
export function splitContractEdits(answer: string): { text: string; edits: ContractEdit[] } | null {
  const lines = answer.replace(/\r\n?/gu, "\n").split("\n");
  const at = lines.findIndex((line) => line.replace(/[*_#`]/gu, "").trim() === CONTRACT_EDITS_MARKER);
  if (at < 0) return null;
  const edits: ContractEdit[] = [];
  const rest: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const candidate = line.trim().replace(/^[-*]\s*/u, "").replace(/,$/u, "");
    if (/^`{3}/u.test(candidate)) continue;
    if (!candidate.startsWith("{") || !candidate.includes('"bylo"')) {
      rest.push(line);
      continue;
    }
    try {
      const edit = JSON.parse(candidate) as { bylo?: unknown; ma_byc?: unknown };
      if (typeof edit.bylo === "string" && typeof edit.ma_byc === "string") edits.push({ from: edit.bylo, to: edit.ma_byc });
    } catch {
      rest.push(line);
    }
  }
  return { text: [...lines.slice(0, at), ...rest].join("\n").replace(/\n{3,}/gu, "\n\n").trimEnd(), edits };
}

/** The kept answer with the edits in its contract (not in the notes around it), and the edits that found no place. */
export function withContractEdits(kept: string, edits: ContractEdit[]): { text: string; applied: ContractEdit[]; failed: ContractEdit[] } | null {
  const range = answerContractLines(kept);
  if (!range) return null;
  const lines = kept.replace(/\r\n?/gu, "\n").split("\n");
  let contract = lines.slice(range.from, range.to).join("\n");
  const applied: ContractEdit[] = [];
  const failed: ContractEdit[] = [];
  for (const edit of edits) {
    const made = applyPointEdits(contract, JSON.stringify({ bylo: edit.from, ma_byc: edit.to }));
    if (made.applied) {
      contract = made.text;
      applied.push(edit);
    } else failed.push(edit);
  }
  return { text: [...lines.slice(0, range.from), contract, ...lines.slice(range.to)].join("\n"), applied, failed };
}

/** What the answer says about it: the count, and the wording of the edits left to the user. */
export function contractEditsNotice(applied: number, failed: ContractEdit[]): string {
  const forms = applied === 1 ? "1 zmianę" : applied % 10 >= 2 && applied % 10 <= 4 && !(applied % 100 >= 12 && applied % 100 <= 14) ? `${applied} zmiany` : `${applied} zmian`;
  return [
    ...(applied ? [`**Tekst umowy:** aplikacja naniosła ${forms} z tego czytania. Aktualny plik Word już je zawiera.`] : []),
    ...(failed.length ? ["**Do naniesienia ręcznie** (aplikacja nie znalazła jednoznacznego miejsca w tekście):", ...failed.map((edit) => `- zamiast „${edit.from}”: „${edit.to}”`)] : [])
  ].join("\n\n");
}
