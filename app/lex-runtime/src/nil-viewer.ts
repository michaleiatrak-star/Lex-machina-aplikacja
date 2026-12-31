import type { CheckBrowser } from "./eli/check-browser.js";

/**
 * A ruling of NIL as its public folder shows it. The folder is shared "view only": PDFs open in SharePoint's viewer
 * (a canvas) and Word files in Word's web viewer (a picture of each page). Every page is taken as the picture shown and
 * read by OCR. The installation's own Edge or Chrome opens the public link in the background, so no window is needed
 * (user 2026-12-31: 33 of 274 rulings had their text, no Word file among them).
 */
export type ViewerPage = { page: number; total: number; image: Buffer };
export type ViewerBrowser = Required<Pick<CheckBrowser, "visit" | "evaluateIn">> & Pick<CheckBrowser, "alive">;

const WORD_VIEWER_HOST = "officeapps.live.com";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `same`: the viewer kept showing the picture of another page (a page it did not draw, or an identical one). */
type Shot = { total: number; data: string; same?: boolean } | null;

// The PDF viewer: its page box says "od 1 do 4"; a page counts once the box names it and the canvas has changed from the
// page before and stopped changing (a canvas taken while the viewer opened was a thumbnail of page 1).
const pdfPageScript = (page: number): string => `(async (want) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const field = () => [...document.querySelectorAll("input[type=text]")].find((i) => /(?:do|to|of|and)\\s+\\d+/i.test(i.getAttribute("aria-label") || ""));
  let box = null;
  for (let i = 0; i < 80 && !box; i += 1) { box = field(); if (!box || !document.querySelector("canvas")) { box = null; await wait(500); } }
  if (!box) return null;
  const total = Number(/(?:do|to|of|and)\\s+(\\d+)/i.exec(box.getAttribute("aria-label"))[1]);
  if (want > total) return { total, data: "" };
  const at = () => Number((field() || {}).value);
  for (let step = 0; step < total && at() !== want; step += 1) {
    const before = at();
    const next = [...document.querySelectorAll("button")].find((b) => (before < want ? /następnej strony|next page/i : /poprzedniej strony|previous page/i).test(b.getAttribute("aria-label") || ""));
    if (!next || next.disabled) return { total, data: "" };
    next.click();
    for (let i = 0; i < 40 && at() === before; i += 1) await wait(250);
  }
  if (at() !== want) return { total, data: "" };
  const shown = () => document.querySelector("canvas").toDataURL("image/png");
  const last = window.__lexPage;
  let now = shown();
  for (let i = 0, still = 0; i < 40 && still < 3; i += 1) {
    await wait(400);
    const next = shown();
    still = next === now && !(last && last.page !== want && last.data === next) ? still + 1 : 0;
    now = next;
  }
  if (last && last.page !== want && last.data === now) return { total, data: "", same: true };
  window.__lexPage = { page: want, data: now };
  return { total, data: now.slice(now.indexOf(",") + 1) };
})(${page})`;

// Word's viewer has a few page frames and moves them along: a frame moved to page 6 still shows the picture of page 1
// until its own arrives (live check 2026-12-31: pages 5-11 of a ruling came as copies of pages 1-4). A picture already
// seen on another page is therefore waited out, and never given as this page's.
const wordPageScript = (page: number, total: number): string => `(async (want, total) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = (window.__lexSeen = window.__lexSeen || {});
  const box = document.querySelector(".WACContainer") || document.scrollingElement;
  let image = null, still = 0, now = "";
  for (let i = 0; i < 80; i += 1) {
    if (box && box.scrollHeight > box.clientHeight) box.scrollTop = Math.floor(box.scrollHeight * (want - 1) / total) + 4;
    image = document.getElementById("i" + want);
    const src = image && image.complete && image.naturalWidth > 200 && /^data:image\\/png/.test(image.src) ? image.src : "";
    const other = src && Object.keys(seen).some((n) => Number(n) !== want && seen[n] === src);
    still = src && !other && src === now ? still + 1 : 0;
    now = src;
    if (still >= 2) { seen[want] = src; return { total, data: src.slice(src.indexOf(",") + 1) }; }
    await wait(250);
  }
  return { total, data: "", same: !!now };
})(${page}, ${total})`;

// "2 z 13": the number of pages stands in the page around the viewer, once the document is open.
const WORD_TOTAL_SCRIPT = `(async () => {
  for (let i = 0; i < 60; i += 1) {
    const found = /(?:^|\\s)(?:z|of)\\s+(\\d+)(?!\\d)/.exec(document.body ? document.body.innerText : "");
    if (found) return Number(found[1]);
    await new Promise((r) => setTimeout(r, 500));
  }
  return 0;
})()`;

export type ViewerReading = { pages: Map<number, string>; total: number };

/**
 * Reads the document page by page. `known` holds the pages read in an earlier run: they are not read again. A page that
 * does not come is tried once more and then left out of `pages`: the reading is complete only with every page.
 */
export async function readViewerDocument(
  browser: ViewerBrowser,
  viewer: string,
  kind: "pdf" | "word",
  recognize: (image: Buffer) => Promise<string>,
  options: { maxPages: number; known?: ViewerReading; onPage?: (reading: ViewerReading) => void; wait?: (ms: number) => Promise<void> }
): Promise<ViewerReading> {
  const wait = options.wait ?? sleep;
  const reading: ViewerReading = { pages: new Map(options.known?.pages ?? []), total: 0 };
  await browser.visit(viewer);
  if (kind === "word") {
    reading.total = (await browser.evaluateIn<number>(null, WORD_TOTAL_SCRIPT)) ?? 0;
    if (!reading.total) return reading;
  }
  // The document changed its length since the earlier run: its pages are read anew.
  const settle = (total: number) => {
    if (options.known?.total && options.known.total !== total) reading.pages.clear();
  };
  if (reading.total) settle(reading.total);
  for (let page = 1; page <= options.maxPages && (page === 1 || page <= reading.total); page += 1) {
    if (reading.pages.has(page) && (reading.total || options.known?.total)) {
      reading.total ||= options.known?.total ?? 0;
      continue;
    }
    let shot: Shot = null;
    for (let attempt = 0; attempt < 2 && !shot?.data && browser.alive(); attempt += 1) {
      if (attempt) await wait(1500);
      shot = await (kind === "pdf"
        ? browser.evaluateIn<Shot>(null, pdfPageScript(page))
        : browser.evaluateIn<Shot>(WORD_VIEWER_HOST, wordPageScript(page, reading.total))).catch(() => null);
      if (shot?.total && !reading.total) {
        reading.total = shot.total;
        settle(shot.total);
      }
    }
    // The viewer did not open at all: nothing to go on with.
    if (!reading.total || !browser.alive()) break;
    if (!shot?.data) continue;
    reading.pages.set(page, await recognize(Buffer.from(shot.data, "base64")));
    options.onPage?.(reading);
  }
  return reading;
}

/** The text in page order; a page that could not be read is named in its place, never left out in silence. */
export function readingText(reading: ViewerReading): { text: string; complete: boolean } {
  const parts: string[] = [];
  for (let page = 1; page <= reading.total; page += 1) parts.push(reading.pages.get(page) ?? `[strona ${page} z ${reading.total}: nie odczytano]`);
  return { text: parts.join("\n"), complete: reading.total > 0 && reading.pages.size === reading.total };
}
