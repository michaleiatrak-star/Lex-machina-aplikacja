import { useEffect } from "react";
import { getWindowPageRequests, sendWindowPage } from "../../api.js";
import { desktopInvoke } from "./SnVerification.js";

/**
 * The pages a download needs from a source behind a check (RPO, Rzecznik Finansowy), read by that
 * source's window of the application: the user's browser on the session the user opened there
 * (user 2026-12-02: "pomimo otwarcia jest cały czas 0"). The window opens minimized when a page is
 * needed and shows itself when the source asks the user to confirm.
 */
export const WINDOW_PAGE_SOURCES: Record<string, string> = {
  "bip.brpo.gov.pl": "https://bip.brpo.gov.pl/sprawy-generalne/index.php?p_rodzaj=8779",
  "rf.gov.pl": "https://rf.gov.pl/dla-klientow/istotne-poglady-2/istotne-poglady/",
  // NIL shares its rulings "view only": the share link gives the guest session, then each PDF opens in
  // NIL's viewer and its pages are read as pictures for OCR (user 2026-12-02).
  "naczelnaizbalekarska.sharepoint.com": "https://naczelnaizbalekarska.sharepoint.com/:f:/s/POS/EiRRs6eE8sNGtSJJRT69kHwBLaKO5R-jbumgeU3WZObHgg?e=VKXz6e",
  // Rwanda: law reports (Decisia) and the Rwanda Law Journal (AJOL), read for a question, never copied whole.
  // Kept in step with WINDOW_READ_HOSTS (lex-runtime law-source-window-pages.ts).
  "decisia.lexum.com": "https://decisia.lexum.com/rlr/kn/nav.do",
  "www.ajol.info": "https://www.ajol.info/index.php/rlj"
};

// How long a reopened window may load before its page counts as refused: 8 × 5 s after the first wait.
const LOAD_RETRIES = 8;
const LOAD_RETRY_MS = 5000;

// Imperva injects its /_Incapsula_Resource script into every page it protects, the real ones too: that
// script alone made the passed RPO list a check page (user 2026-12-05: the window showed the
// submissions, the application took none). A check page has the incident text, its SWUDNSAI frame or
// the wait notice, or the script and not one link. Kept in step with lex-desktop lib.rs (CHECK_PAGE_JS).
// DataDome's check page (Decisia) loads captcha-delivery.com.
const CHECK_PAGE = /Incapsula incident|_Incapsula_Resource\?SWUDNSAI|Request unsuccessful\. Incapsula|Please wait while your request is being verified|(?:geo|ct)\.captcha-delivery\.com/u;

export function isCheckHtml(html: string): boolean {
  return CHECK_PAGE.test(html) || (/_Incapsula_Resource/u.test(html) && !/<a\s[^>]*href=/iu.test(html));
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The source's check page instead of the page asked for (Imperva). */
export function isCheckPage(page: { contentType: string; body: string }): boolean {
  return /html/u.test(page.contentType) && isCheckHtml(new TextDecoder().decode(decodeBase64(page.body)));
}

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The same page, whatever the order of its query or a trailing fragment. */
export function samePage(a: string, b: string): boolean {
  try {
    const left = new URL(a.replace(/&amp;/gu, "&"));
    const right = new URL(b.replace(/&amp;/gu, "&"));
    left.searchParams.sort();
    right.searchParams.sort();
    return left.host === right.host && left.pathname === right.pathname && left.search === right.search;
  } catch {
    return false;
  }
}

// The window is closed when no page has been asked for this long and it is not waiting for the user:
// the download it served is over (user 2026-12-07: the RPO window stayed open after it opened). The
// runtime asks again every 30 s while a source waits, so an open check keeps its window.
export const IDLE_CLOSE_MS = 90_000;
type WindowPage = { status: number; contentType: string; body: string; error: string };

/** One pass over the queued pages; `state.openHost` is the source the window was last opened on. */
export async function serveWindowPages(
  invoke: Invoke,
  state: { openHost: string | null; openUrl?: string | null; stopped?: boolean; shown?: boolean; lastRequestAt?: number },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
  now: () => number = () => Date.now()
): Promise<void> {
  const { requests } = await getWindowPageRequests();
  if (!requests.length) {
    if (state.openHost && !state.shown && now() - (state.lastRequestAt ?? now()) >= IDLE_CLOSE_MS) {
      await invoke("law_source_verification_close").catch(() => undefined);
      state.openHost = null;
      state.openUrl = null;
    }
    return;
  }
  state.lastRequestAt = now();
  for (const request of requests) {
    if (state.stopped) break;
    const start = WINDOW_PAGE_SOURCES[request.host];
    if (!start) {
      await sendWindowPage(request.id, { error: "UNKNOWN_HOST" });
      continue;
    }
    const open = async (url = start) => {
      await invoke("law_source_verification_open", { url, minimized: true });
      state.openHost = request.host;
      state.openUrl = url;
      await wait(url === start ? 5000 : 8000);
    };
    try {
      if (state.openHost !== request.host) await open();
      // A page of a document in the source's viewer, as a picture: the viewer opens once per document.
      const capture = request.capture
        ? async () => {
            if (state.openUrl !== request.url) await open(request.url);
            return invoke("law_source_window_capture", { page: request.capture }) as Promise<WindowPage>;
          }
        : null;
      const fetchPage = () => capture ? capture() : invoke("law_source_window_fetch", { url: request.url }) as Promise<WindowPage>;
      // The one source window was moved to another source (NIL's folder, the user's button): the
      // page is on another site, so the window goes back to this source once.
      // A source behind a check (BIP RPO: Imperva) loads longer than the first wait: until it has
      // loaded, the window is not yet on the source's site and the page is refused as another site.
      // The window is then given time to load instead of being opened again (user 2026-12-03: the
      // RPO window showed the decisions, but each page reopened it, so its load never finished).
      const otherSite = (failure: unknown) => /LAW_SOURCE_URL_INVALID|LAW_SOURCE_VERIFICATION_WINDOW_MISSING/u.test(String(failure));
      const page = await fetchPage().catch(async (failure: unknown) => {
        if (!otherSite(failure)) throw failure;
        await open();
        for (let attempt = 0; ; attempt += 1) {
          try {
            return await fetchPage();
          } catch (again) {
            if (!otherSite(again) || attempt >= LOAD_RETRIES) throw again;
            await wait(LOAD_RETRY_MS);
          }
        }
      });
      if (page.error) {
        await sendWindowPage(request.id, { error: page.error });
        continue;
      }
      let answer: WindowPage = page;
      // The window is shown and the user has passed the check there: the page it shows now is the
      // source's own, so the check is over and the window reads the page asked for itself (user
      // 2026-12-05: the RPO window stayed on the submissions, the application took none, because only
      // fetch() was tried while the window was shown and Imperva keeps refusing it).
      // The page the window shows is the one asked for (the list it was opened on): it is taken as it
      // is. Going to it again made Imperva check once more, so the window stayed in front and nothing
      // was taken (user 2026-12-07: RPO 0 documents, "czeka na okno BIP RPO", the window never closed).
      if (!capture && state.shown && isCheckPage(answer)) {
        const current = await (invoke("law_source_window_current") as Promise<WindowPage & { url?: string }>).catch(() => null);
        if (current && !current.error && !isCheckPage(current)) {
          state.shown = false;
          await invoke("verification_window_minimize", { kind: "law-source" }).catch(() => undefined);
          if (current.url && samePage(current.url, request.url)) answer = current;
        }
      }
      // The page's own fetch() got the check page where a navigation passes (user 2026-12-04: RPO at 0
      // with the window open): the window goes to the page itself, as the user's browser does. Not
      // while the window is shown to the user: that would take the check away from under the user.
      if (!capture && !state.shown && isCheckPage(answer)) {
        answer = await (invoke("law_source_window_read", { url: request.url }) as Promise<WindowPage>).catch(() => answer);
        state.openUrl = request.url;
      }
      // The source asks the user to confirm: the window shows itself; the download waits for it.
      if (isCheckPage(answer)) {
        if (!state.shown) await invoke("verification_window_show", { kind: "law-source" }).catch(() => undefined);
        state.shown = true;
      } else if (state.shown && !answer.error) {
        // The check passed: the window goes back to the background (it stayed in front before).
        state.shown = false;
        await invoke("verification_window_minimize", { kind: "law-source" }).catch(() => undefined);
      }
      if (answer.error) {
        await sendWindowPage(request.id, { error: answer.error });
        continue;
      }
      await sendWindowPage(request.id, { status: answer.status, contentType: answer.contentType, body: decodeBase64(answer.body) });
    } catch (failure) {
      state.openHost = null;
      state.openUrl = null;
      await sendWindowPage(request.id, { error: String(failure) });
    }
  }
}

export function useLawSourceWindowPages(enabled: boolean): void {
  useEffect(() => {
    const invoke = desktopInvoke();
    if (!enabled || !invoke) return undefined;
    const state: { openHost: string | null; openUrl: string | null; stopped: boolean; shown: boolean } = { openHost: null, openUrl: null, stopped: false, shown: false };
    let busy = false;
    const tick = async () => {
      if (busy || state.stopped) return;
      busy = true;
      try {
        await serveWindowPages(invoke, state);
      } catch {
        // The runtime is restarting or the user is not an administrator: try again on the next tick.
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 3000);
    void tick();
    return () => {
      state.stopped = true;
      window.clearInterval(timer);
    };
  }, [enabled]);
}
