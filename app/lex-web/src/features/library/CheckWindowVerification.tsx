import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { confirmCheckWindow, openCheckWindow } from "../../api.js";

/**
 * RPO, Rzecznik Finansowy (Imperva), as sn.pl: the runtime opens a window of the system browser
 * (Edge/Chrome) on the source; it closes by itself once the source answers. "Gotowe" takes the
 * window's session as it is and closes the window (user 2026-12-08).
 */
export function CheckWindowVerification({ source, label, autoStart, onVerified }: { source: string; label: string; autoStart: boolean; onVerified: () => void }) {
  const [state, setState] = useState<"idle" | "open" | "busy">("idle");
  const [message, setMessage] = useState("");
  const started = useRef(false);

  const open = async () => {
    setMessage("");
    try {
      const { open: opened, reason } = await openCheckWindow(source);
      setState(opened ? "open" : "idle");
      if (opened) setMessage("");
      else if (reason === "START_FAILED") setMessage(t("Przeglądarka Edge/Chrome nie uruchomiła się na czas: spróbuj otworzyć okno ponownie."));
      else setMessage(t("Nie znaleziono przeglądarki Edge ani Chrome do weryfikacji."));
    } catch {
      setMessage(t("Nie udało się otworzyć okna weryfikacji."));
    }
  };

  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    void open();
  }, [autoStart]);

  const confirm = async () => {
    setState("busy");
    try {
      const { ready, open: stillOpen } = await confirmCheckWindow(source);
      setState("idle");
      if (ready) onVerified();
      else if (stillOpen === false) setMessage(t("Okno weryfikacji {label} zostało zamknięte, zanim weryfikacja przeszła (zamyka się samo po 15 minutach): otwórz je ponownie.", { label }));
      else setMessage(t("Sesja {label} nie została przejęta: otwórz okno ponownie i przejdź weryfikację.", { label }));
    } catch {
      setState("open");
      setMessage(t("Nie udało się przejąć sesji."));
    }
  };

  return (
    <span className="case-law-check-window">
      {state === "idle" ? (
        <Button variant="link" type="button" className="case-law-session-button" onClick={() => void open()}>
          {t("Otwórz okno weryfikacji {label}", { label })}
        </Button>
      ) : (
        <>
          <span>{t("Okno przeglądarki z {label} jest otwarte: przejdź weryfikację i kliknij Gotowe.", { label })}</span>{" "}
          <Button variant="link" type="button" className="case-law-session-button" disabled={state === "busy"} onClick={() => void confirm()}>
            {t("Gotowe")}
          </Button>
        </>
      )}
      {message ? <span role="status"> {message}</span> : null}
    </span>
  );
}
