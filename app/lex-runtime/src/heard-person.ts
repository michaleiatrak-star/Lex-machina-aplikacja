// Who is heard in a protocol, from its heading and opening (a hearing record has one kind for every
// person heard): the suspect or the accused gives explanations, the victim and a witness testify
// (k.p.k. keeps them apart; a register or a label that calls explanations testimony misleads).
const fold = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/gu, "l");

export type HeardPerson = "podejrzany" | "oskarżony" | "pokrzywdzony" | "świadek";
export function heardPerson(text: string): HeardPerson | null {
  const head = fold(text.slice(0, 1_500));
  if (!/protokol|przesluchani|zeznaj|wyjasni/u.test(head)) return null;
  if (/przesluchani\w* podejrzan|podejrzan\w*[^.]{0,120}wyjasni|wyjasnieni\w* podejrzan/u.test(head)) return "podejrzany";
  if (/przesluchani\w* oskarzon|oskarzon\w*[^.]{0,120}wyjasni|wyjasnieni\w* oskarzon/u.test(head)) return "oskarżony";
  if (/przesluchani\w*[^.\n]{0,40}pokrzywdzon|pokrzywdzon\w*[^.]{0,120}zeznaj/u.test(head)) return "pokrzywdzony";
  if (/przesluchani\w* swiad|swiad\w*[^.]{0,120}zeznaj/u.test(head)) return "świadek";
  return null;
}


const LABEL: Record<HeardPerson, string> = {
  podejrzany: "protokół przesłuchania podejrzanego (wyjaśnienia)",
  oskarżony: "protokół przesłuchania oskarżonego (wyjaśnienia)",
  pokrzywdzony: "protokół przesłuchania pokrzywdzonego (zeznania)",
  świadek: "protokół przesłuchania świadka (zeznania)"
};

/** The label of a hearing protocol by who is heard; null when the opening does not say. */
export function heardLabel(text: string): string | null {
  // A trial or session record hears several people: it keeps its own name (test 2026-12-21).
  if (/protokol\w*\s+(?:z\s+)?(?:rozpraw|posiedzeni)/u.test(fold(text.slice(0, 400)))) return null;
  const heard = heardPerson(text);
  return heard ? LABEL[heard] : null;
}
