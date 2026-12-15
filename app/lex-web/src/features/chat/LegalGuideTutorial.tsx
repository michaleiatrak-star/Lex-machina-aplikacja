import { N_, t } from "../../i18n";

/**
 * How to use the legal guide (przewodnik-prawny-v2), shown when the user picks it: it runs only on
 * the user's call, never chosen by Auto (user 2026-12-13/14).
 */
const STEPS = [
  [N_("Opisz problem"), N_("Własnymi słowami: co się stało, kiedy, kto jest drugą stroną, czego chcesz. Nie musisz znać przepisów ani nazwy sprawy.")],
  [N_("Dołącz dokumenty, jeśli są"), N_("Pismo z urzędu, wyrok, umowę, wezwanie. Daty doręczenia decydują o terminach: podaj je, jeśli nie widać ich w dokumencie.")],
  [N_("Odpowiedz na pytania"), N_("Przewodnik dopyta tylko o to, od czego zależy ścieżka (np. tryb, etap postępowania, termin). Możesz odpowiedzieć „nie wiem”.")],
  [N_("Otrzymasz plan"), N_("Rozpoznanie problemu i dziedziny prawa, ścieżkę postępowania, listę dokumentów, terminy do sprawdzenia oraz skill do dalszej pracy (np. pismo, analiza dowodów).")],
  [N_("Przejdź dalej"), N_("Wybierz wskazany skill w menu zadań albo napisz „przygotuj pismo” / „przeanalizuj dowody”. Przewodnik nie zastępuje porady prawnika przy podpisaniu pisma.")]
] as const;

export function LegalGuideTutorial() {
  return (
    <section className="legal-guide-tutorial field-help" aria-label={t("Samouczek: przewodnik prawny")}>
      <strong>{t("Samouczek: przewodnik prawny")}</strong>
      <ol>
        {STEPS.map(([title, text]) => (
          <li key={title}>
            <strong>{t(title)}</strong> {t(text)}
          </li>
        ))}
      </ol>
      <small>{t("Przewodnik działa tylko na Twoje wywołanie: tryb automatyczny go nie wybiera. Możesz go też wywołać, pisząc „przewodnik” w wiadomości.")}</small>
    </section>
  );
}
