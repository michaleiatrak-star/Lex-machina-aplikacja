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
  "rf.gov.pl": "https://rf.gov.pl/dla-klientow/istotne-poglady-2/istotne-poglady/"
};

const CHECK_PAGE = /_Incapsula_Resource|Incapsula incident|Please wait while your request is being verified/u;

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function useLawSourceWindowPages(enabled: boolean): void {
  useEffect(() => {
    const invoke = desktopInvoke();
    if (!enabled || !invoke) return undefined;
    let stopped = false;
    let busy = false;
    let openHost: string | null = null;
    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const { requests } = await getWindowPageRequests();
        for (const request of requests) {
          if (stopped) break;
          const start = WINDOW_PAGE_SOURCES[request.host];
          if (!start) {
            await sendWindowPage(request.id, { error: "UNKNOWN_HOST" });
            continue;
          }
          if (openHost !== request.host) {
            await invoke("law_source_verification_open", { url: start, minimized: true });
            openHost = request.host;
            await new Promise((resolve) => window.setTimeout(resolve, 5000));
          }
          try {
            const page = (await invoke("law_source_window_fetch", { url: request.url })) as { status: number; contentType: string; body: string; error: string };
            if (page.error) {
              await sendWindowPage(request.id, { error: page.error });
              continue;
            }
            const body = decodeBase64(page.body);
            // The source asks the user to confirm: the window shows itself; the download waits for it.
            if (/html/u.test(page.contentType) && CHECK_PAGE.test(new TextDecoder().decode(body.subarray(0, 20000)))) {
              await invoke("verification_window_show", { kind: "law-source" }).catch(() => undefined);
            }
            await sendWindowPage(request.id, { status: page.status, contentType: page.contentType, body });
          } catch (failure) {
            openHost = null;
            await sendWindowPage(request.id, { error: String(failure) });
          }
        }
      } catch {
        // The runtime is restarting or the user is not an administrator: try again on the next tick.
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 3000);
    void tick();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [enabled]);
}
