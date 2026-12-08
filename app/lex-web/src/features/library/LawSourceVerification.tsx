import { TextInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { attemptLawSourceSessionOnServer, probeLawSourceSession } from "../../api.js";
import { AUTO_TRIES, desktopInvoke, openExternalUrl } from "./SnVerification.js";
import { WINDOW_PAGE_SOURCES, isCheckPage } from "./useLawSourceWindowPages.js";

/**
 * An official law source behind a bot check (Cloudflare, DataDome), handled as sn.pl and the courts'
 * wokanda: the user passes the check in the source's window of the application; while the window is
 * open its cookies are probed every few seconds against the source, and once it answers the window
 * closes and the question is asked again. Outside the desktop application: the source in the browser.
 */
export function LawSourceVerification({
  verification,
  onVerified,
  autoStart = true
}: {
  verification: { url: string; host: string; label: string };
  onVerified: () => void;
  /** Open the window minimized right away; false for an older message of the conversation. */
  autoStart?: boolean;
}) {
  const invoke = desktopInvoke();
  const [open, setOpen] = useState(false);
  // Opened by itself, minimized; shown after AUTO_TRIES probes without a session (a captcha).
  const [quiet, setQuiet] = useState(false);
  const quietRef = useRef(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const done = useRef(false);
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;

  useEffect(() => {
    if (!invoke || !open) return;
    let cancelled = false;
    let tries = 0;
    async function tick(): Promise<void> {
      if (cancelled || done.current) return;
      tries += 1;
      try {
        // A source read through its window (BIP RPO, Rzecznik Finansowy): the server's own requests
        // never pass its check even with the window's cookies, so the session was never "taken" and the
        // window stayed in front (user 2026-12-04). It is verified when the window itself reads the page;
        // the window then goes back to the background and stays open for the download.
        if (WINDOW_PAGE_SOURCES[verification.host]) {
          // The page the window shows: Imperva keeps refusing the page's own fetch() after the user
          // has passed its check, so fetch() alone never verified and the window stayed in front
          // (user 2026-12-07). The window's document on the source's site, not a check page, is passed.
          type Page = { status: number; contentType: string; body: string; error: string; url?: string };
          const shown = (await (invoke!("law_source_window_current") as Promise<Page>).catch(() => null));
          const onSite = (page: Page | null) => page && !page.error && (!page.url || new URL(page.url).host === verification.host);
          const page = onSite(shown) && !isCheckPage(shown!) ? shown! : (await invoke!("law_source_window_fetch", { url: verification.url })) as Page;
          if (!page.error && page.status >= 0 && page.status < 400 && !isCheckPage(page) && !cancelled && !done.current) {
            done.current = true;
            await invoke!("verification_window_minimize", { kind: "law-source" }).catch(() => undefined);
            setOpen(false);
            onVerifiedRef.current();
            return;
          }
        } else {
          const cookie = String(await invoke!("law_source_verification_cookies", { url: verification.url }));
          if (cookie) {
            const { ready } = await probeLawSourceSession(verification.host, cookie, navigator.userAgent);
            if (ready && !cancelled && !done.current) {
              done.current = true;
              await invoke!("law_source_verification_close").catch(() => undefined);
              setOpen(false);
              onVerifiedRef.current();
              return;
            }
          }
        }
      } catch {
        // the window was closed or the session is not set yet: try again up to the limit
      }
      if (quietRef.current && tries >= AUTO_TRIES && !cancelled && !done.current) {
        quietRef.current = false;
        setQuiet(false);
        await invoke!("verification_window_show", { kind: "law-source" }).catch(() => undefined);
      }
      if (tries >= 45) setMessage(t("Weryfikacja trwa: dokończ ją w oknie źródła albo otwórz okno ponownie."));
    }
    const timer = window.setInterval(() => void tick(), 4000);
    const first = window.setTimeout(() => void tick(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(first);
    };
  }, [invoke, open, verification.host, verification.url]);

  async function start(minimized: boolean): Promise<void> {
    setMessage("");
    done.current = false;
    if (!invoke) {
      await openExternalUrl(verification.url);
      return;
    }
    if (open && !minimized) {
      quietRef.current = false;
      setQuiet(false);
      await invoke("verification_window_show", { kind: "law-source" }).catch(() => undefined);
      return;
    }
    try {
      await invoke("law_source_verification_open", { url: verification.url, minimized });
      quietRef.current = minimized;
      setQuiet(minimized);
      setOpen(true);
    } catch (failure) {
      setMessage(String(failure));
    }
  }

  // "Gotowe — ponów zapytanie" (as sn.pl): the window's session handed over by the user when the
  // probe does not see it (user 2026-12-08: the Portal Orzeczeń window stayed open with no button).
  async function finish(): Promise<void> {
    if (!invoke || done.current) return;
    setMessage("");
    setSaving(true);
    try {
      if (!WINDOW_PAGE_SOURCES[verification.host]) {
        const cookie = String(await invoke("law_source_verification_cookies", { url: verification.url }));
        if (!cookie) {
          setMessage(t("Źródło nie ustawiło jeszcze sesji — dokończ weryfikację w jego oknie."));
          return;
        }
        await probeLawSourceSession(verification.host, cookie, navigator.userAgent, true);
        await invoke("law_source_verification_close").catch(() => undefined);
      } else {
        await invoke("verification_window_minimize", { kind: "law-source" }).catch(() => undefined);
      }
      done.current = true;
      setOpen(false);
      onVerifiedRef.current();
    } catch (failure) {
      setMessage(t("Nie udało się odczytać sesji z okna źródła — otwórz je ponownie.") + ` (${String(failure)})`);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (invoke && autoStart) void start(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verification.url]);

  return (
    <div className="alert">
      <p>
        <strong>{t("Źródło prawa wymaga weryfikacji przeglądarki:")} {verification.label}.</strong> {invoke ? t("Aplikacja sama jej nie przechodzi.") : null}
      </p>
      {invoke ? (
        <>
          <p className="field-help">{t("Otwórz okno źródła i przejdź weryfikację, jeśli się pojawi. Pytanie ponowi się samo; nie zamykaj okna przed wynikiem.")}</p>
          {quiet ? <p className="field-help">{t("Sprawdzam w tle (do ok. 20 s); okno pokaże się, jeśli potrzebna będzie captcha.")}</p> : null}
          <div className="chat-form-row compact">
            <Button type="button" onClick={() => void start(false)}>
              {open ? t("Okno źródła otwarte…") : t("Otwórz okno źródła")}
            </Button>
            <Button variant="primary" type="button" disabled={!open || saving} onClick={() => void finish()}>
              {saving ? t("Zapisuję…") : t("Gotowe — ponów zapytanie")}
            </Button>
          </div>
        </>
      ) : (
        <ServerSessionVerification
          url={verification.url}
          autoStart={autoStart}
          attempt={() => attemptLawSourceSessionOnServer(verification.host)}
          probe={(cookie) => probeLawSourceSession(verification.host, cookie, navigator.userAgent)}
          onVerified={() => onVerifiedRef.current()}
        />
      )}
      {message ? <p className="field-help">{message}</p> : null}
    </div>
  );
}

const SERVER_REASONS: Record<string, string> = {
  SERVER_BROWSER_MISSING: t("Na serwerze nie ma przeglądarki do weryfikacji. Administrator instaluje ją w Ustawienia > Wyszukiwarka internetowa > „Zainstaluj przeglądarkę”; do tego czasu wklej sesję z przeglądarki."),
  SERVER_REJECTED: t("Serwer nie przeszedł weryfikacji tego źródła (np. captcha). Otwórz źródło w przeglądarce w sieci serwera, przejdź weryfikację i wklej sesję.")
};

// Server mode (a browser, no application window): the server tries the check itself in its headless
// browser; without success the user passes it in a browser in the server's network and pastes the
// Cookie header of the source's request, probed at the source before it is kept.
export function ServerSessionVerification({
  url,
  autoStart,
  attempt,
  probe,
  onVerified
}: {
  url: string;
  autoStart: boolean;
  attempt: () => Promise<{ ready: boolean; reason?: string }>;
  probe: (cookie: string) => Promise<{ ready: boolean }>;
  onVerified: () => void;
}) {
  const [stage, setStage] = useState<"idle" | "server" | "paste" | "saving">("idle");
  const [cookie, setCookie] = useState("");
  const [message, setMessage] = useState("");

  async function tryServer(): Promise<void> {
    setStage("server");
    setMessage(t("Serwer próbuje przejść weryfikację źródła (do ok. 30 s)…"));
    try {
      const result = await attempt();
      if (result.ready) {
        setMessage("");
        setStage("idle");
        onVerified();
        return;
      }
      setMessage(SERVER_REASONS[result.reason ?? ""] ?? SERVER_REASONS.SERVER_REJECTED!);
    } catch {
      setMessage(SERVER_REASONS.SERVER_REJECTED!);
    }
    setStage("paste");
  }

  useEffect(() => {
    if (autoStart) void tryServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  async function save(): Promise<void> {
    if (!cookie.trim()) return;
    setStage("saving");
    try {
      const { ready } = await probe(cookie.trim());
      if (ready) {
        setCookie("");
        setMessage("");
        setStage("idle");
        onVerified();
        return;
      }
      setMessage(t("Źródło nie przyjęło tej sesji (inna sieć albo wygasła)."));
    } catch {
      setMessage(t("Nie udało się sprawdzić sesji."));
    }
    setStage("paste");
  }

  return (
    <>
      <div className="chat-form-row compact">
        <Button type="button" disabled={stage === "server" || stage === "saving"} onClick={() => void tryServer()}>
          {t("Spróbuj na serwerze")}
        </Button>
        <Button type="button" onClick={() => void openExternalUrl(url)}>
          {t("Otwórz źródło")}
        </Button>
        <Button type="button" disabled={stage === "server"} onClick={() => setStage("paste")}>
          {t("Wklej sesję")}
        </Button>
      </div>
      {stage === "paste" || stage === "saving" ? (
        <div className="chat-form-row compact">
          <TextInput
            aria-label={t("Nagłówek Cookie ze źródła")}
            placeholder={t("Nagłówek Cookie ze źródła")}
            value={cookie}
            autoComplete="off"
            onChange={(event) => setCookie(event.target.value)}
          />
          <Button variant="primary" type="button" disabled={!cookie.trim() || stage === "saving"} onClick={() => void save()}>
            {t("Sprawdź i zapisz")}
          </Button>
        </div>
      ) : null}
      {message ? <p className="field-help">{message}</p> : null}
    </>
  );
}
