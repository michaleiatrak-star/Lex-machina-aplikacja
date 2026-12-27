// Drugi urzędowy host API ELI (portal eli.gov.pl): ten sam JSON i te same pliki co
// api.sejm.gov.pl/eli (sprawdzone 2026-12-08: metryka, /references, /search, text.pdf,
// text.html). api.sejm.gov.pl potrafi odpowiedzieć odmową zapory F5 („Request Rejected”,
// HTML 200 zamiast JSON). Wtedy to samo zapytanie idzie do eli.gov.pl. Zwykłe zapytanie,
// bez podszywania się: drugi publikator, nie obejście zapory.

export const ELI_PRIMARY = "https://api.sejm.gov.pl/eli";
export const ELI_MIRROR = "https://eli.gov.pl/api";
const STICKY_MS = 600_000;
const REJECTED = /Request Rejected|The requested URL was rejected|TSPD_101/iu;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

// Stan przełączenia osobno dla każdego fetchera (globalny fetch aplikacji ma jeden wspólny).
const mirrorUntil = new WeakMap<FetchLike, number>();

export function resetEliMirror(fetcher?: FetchLike): void {
  if (fetcher) mirrorUntil.delete(fetcher);
}

/** Ta sama ścieżka na zapasowym hoście albo null dla adresu spoza API ELI. */
export function eliMirrorUrl(url: string): string | null {
  return url.startsWith(`${ELI_PRIMARY}/`) ? ELI_MIRROR + url.slice(ELI_PRIMARY.length) : null;
}

/** Odmowa zapory, a nie dane, brak aktu ani zwykła awaria: strona F5 (dowolny status) albo HTML
 * zamiast JSON. Puste 403/503 obsługuje dalej istniejąca logika (pauza po odmowach). */
async function rejected(response: Response, url: string): Promise<boolean> {
  const type = response.headers?.get?.("content-type") ?? "";
  if (!/text\/html/iu.test(type)) return false;
  const head = await response.clone().text().then((text) => text.slice(0, 30_000), () => "");
  if (head.length < 60_000 && REJECTED.test(head)) return true;
  // HTML pod adresem JSON-owym (metryka, /references, /search, /changes) to strona zapory, nie dane.
  return response.ok && !/\/text\.(html|pdf)$|\/text\/[A-Z]\//u.test(new URL(url).pathname);
}

/** fetch po API ELI: najpierw api.sejm.gov.pl, przy odmowie zapory eli.gov.pl (lepko 10 min). */
// Pierwsza próba danych JSON ma własny limit: zawieszone api.sejm (runner CI 2026-12-08) zużywało
// limit wywołującego i zapasowego hosta nie dało się już zapytać. Pliki (PDF, HTML) bez limitu:
// duży PDF czyta się dłużej, a api.sejm podaje pliki także tam, gdzie JSON odrzuca.
// Zwykła odpowiedź przychodzi w 0,3–1 s; po 4 s pyta się eli.gov.pl (8 s wstrzymywało całe pismo, 2026-12-22).
const FIRST_ATTEMPT_MS = 4_000;
const ACT = /\/acts\/(?:DU|MP)\/\d+\/\d+/u;
const FILE = /\/text\.(html|pdf)$|\/text\/[A-Z]\//u;

export function withEliMirror(fetcher: FetchLike, now: () => number = Date.now, firstAttemptMs = FIRST_ATTEMPT_MS): FetchLike {
  return async (url, init) => {
    const mirror = eliMirrorUrl(url);
    if (!mirror) return fetcher(url, init);
    const order = now() < (mirrorUntil.get(fetcher) ?? 0) ? [mirror, url] : [url, mirror];
    let failure: unknown = null;
    let last: Response | null = null;
    // One of api.sejm.gov.pl's servers answers "Act not found" for an act that the others have (DU/1997/517,
    // 2026-12-27: every third request). "Not found" counts only when the second official host says it too.
    let missing: Response | null = null;
    for (const candidate of order) {
      let response: Response | null = null;
      const own = candidate === order[0] && !FILE.test(new URL(candidate).pathname) ? AbortSignal.timeout(firstAttemptMs) : null;
      const signal = own ? (init?.signal ? AbortSignal.any([init.signal, own]) : own) : init?.signal;
      try {
        response = await fetcher(candidate, signal ? { ...init, signal } : init);
      } catch (error) {
        if (init?.signal?.aborted) throw error;
        failure = error;
      }
      if (response?.status === 404 && ACT.test(new URL(candidate).pathname)) {
        if (missing) return missing;
        missing = response;
        continue;
      }
      if (response && !(await rejected(response, candidate))) {
        if (missing) return response;
        if (candidate === mirror) mirrorUntil.set(fetcher, now() + STICKY_MS);
        else if (order[0] === mirror) mirrorUntil.delete(fetcher);
        return response;
      }
      last = response ?? last;
    }
    if (missing ?? last) return (missing ?? last)!;
    throw failure;
  };
}
