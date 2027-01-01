import { t } from "../../i18n";
import type { ReactNode } from "react";

// Co aplikacja weryfikowała pod danym adresem (z listy źródeł odpowiedzi).
export type SourceClaim = { claim: string; url: string };

type SourceLinkedTextProps = {
  content: string;
  onOpenUrl?: (url: string) => Promise<void> | void;
  sources?: SourceClaim[];
  // Tekst przed tym fragmentem w tym samym wierszu (z MarkdownContent).
  before?: string;
};

// The article with its index: "art. 458[11]" is not "art. 458[10]" of the same page.
function articleNumber(claim: string): string | null {
  return /art\. (\d+[a-z]*(?:\^\d+[a-z]*)?)/u.exec(provisionKey(claim))?.[1] ?? null;
}

const DOCKET_CLAIM = /^(?:wyrok|postanowienie|uchwała|sygn\.?|sprawa)?[^\n]{0,60}?\b[A-Z0-9][A-Za-z0-9]*(?:\s+[A-Za-z0-9]+){0,4}\s+\d+\/\d{2,4}\b[^\n]{0,40}$/u;

// Opis linku VER: weryfikowany przepis zamiast adresu. Przy kilku przepisach
// z tej samej strony wybiera ten powołany w tekście najbliżej przed znacznikiem.
export function verifiedClaimLabel(url: string, before: string, sources: SourceClaim[]): string | null {
  const all = [...new Set(sources.filter((item) => item.url === url).map((item) => item.claim))];
  // A judgment's page holds its docket number and each passage quoted from it: the label is the number,
  // never the passages (run of 2026-12-31: two whole quotations inside every mark of one judgment).
  // "sygn. I CSK 748/12" and "I CSK 748/12" are one number, named once.
  const docket = (claim: string) => claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, "").replace(/\s+/gu, " ").trim();
  const dockets = all.filter((claim) => DOCKET_CLAIM.test(claim)).filter((claim, at, list) => !list.some((other, index) => docket(other) === docket(claim) && (other.length > claim.length || (other.length === claim.length && index < at))));
  const claims = dockets.length ? dockets : all;
  if (claims.length <= 1) return claims[0] && namesOtherArticles(before, claims[0]) ? null : claims[0] ? withoutOtherUnit(before, claims[0]) : null;
  const text = before.toLocaleLowerCase("pl");
  // The whole provision first (article with its superscript, §, ust., pkt): "art. 477^9 § 3"
  // is not "art. 477^9 § 1" from the same page (test 500, C03-016: the number alone matched both).
  const written = provisionKey(text);
  let exact: { claim: string; at: number; length: number } | null = null;
  for (const claim of claims) {
    const key = provisionKey(/[Aa]rt\.\s*\d+[^\n]*?(?=\s+(?:\p{Lu}|u\.|[Uu]staw|[Kk]odeks|rozporz|dyrekt|z\s)|$)/u.exec(claim)?.[0] ?? "");
    if (!key) continue;
    const at = lastProvision(written, key);
    if (at >= 0 && (!exact || at > exact.at || (at === exact.at && key.length > exact.length))) exact = { claim, at, length: key.length };
  }
  if (exact) return exact.claim;
  let best: { claim: string; at: number } | null = null;
  for (const claim of claims) {
    const number = articleNumber(claim);
    if (!number) continue;
    const pattern = new RegExp(`(?<![\\d^])${number.replace("^", "\\^")}(?![\\d^])`, "gu");
    let at = -1;
    for (const found of written.matchAll(pattern)) at = found.index ?? at;
    if (at >= 0 && (!best || at > best.at)) best = { claim, at };
  }
  if (best) return withoutOtherUnit(before, best.claim);
  // Every provision read on that page of the journal is no label: the address is shown.
  return claims.length > 2 || claims.every((claim) => namesOtherArticles(before, claim)) ? null : claims.join(", ");
}

// "art. 50 ust. 4 AI Act" at a source read as "art. 50 ust. 1 AI Act": the label names the article, not another unit.
function withoutOtherUnit(before: string, claim: string): string {
  const number = articleNumber(claim);
  const unit = /^art\. \S+ ((?:§|ust\.) (\S+))/u.exec(provisionKey(claim));
  if (!number || !unit) return claim;
  const written = [...provisionKey(before).matchAll(new RegExp(`art\\. ${number.replace("^", "\\^")}(?![\\d^a-z])([^;.()]{0,60})`, "gu"))].map((match) => match[1]!);
  const cited = written.filter((rest) => /^ (?:§|ust)/u.test(rest));
  if (!cited.length || cited.length < written.length) return claim;
  const same = new RegExp(`(?<![\\d^])${unit[2]!.replace("^", "\\^")}(?![\\d^a-z])`, "u");
  if (provisionKey(before).includes(unit[1]!) || cited.some((rest) => same.test(rest))) return claim;
  return claim.replace(/\s*(?:§|ust\.).*?(?=\s+(?:\p{Lu}|u\.|ustaw|kodeks|rozporz|dyrekt)|$)/u, "");
}

// The text cites articles, none of them the claim's ("art. 787¹ KPC" at a page read for art. 787): the source's address
// is shown, not another provision's number.
function namesOtherArticles(before: string, claim: string): boolean {
  const number = articleNumber(claim);
  if (!number) return false;
  const written = [...provisionKey(before).matchAll(/art\. ([^;.()]{1,80})/gu)].map((match) => match[1]!);
  if (!written.length) return false;
  const own = new RegExp(`(?<![\\d^])${number.replace("^", "\\^")}(?![\\d^a-z])`, "u");
  if (written.some((part) => own.test(part))) return false;
  // "art. 780–790": a range holds it.
  const value = Number.parseInt(number, 10);
  return !written.some((part) => [...part.matchAll(/(\d+)\S{0,3}\s?[–-]\s?(\d+)/gu)].some((range) => Number(range[1]) <= value && value <= Number(range[2])));
}

const SUPERSCRIPT: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };

// "Art. 477⁹ §3", "art. 477[9] § 3" and "art. 477^9 § 3" alike: lower case, superscript as ^, one space.
function provisionKey(value: string): string {
  return value
    .toLocaleLowerCase("pl")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, (digits) => "^" + [...digits].map((digit) => SUPERSCRIPT[digit]).join(""))
    .replace(/(?<=\d[a-z]{0,4})\s?\[(\d{1,3}[a-z]?)\]/gu, "^$1")
    .replace(/\s*\^\s*/gu, "^")
    .replace(/(art\.|§|ust\.|pkt|lit\.)\s*/gu, "$1 ")
    .replace(/\s+/gu, " ")
    .trim();
}

// Last place the provision is written, not followed by more of its number ("§ 1" is not "§ 12").
function lastProvision(text: string, key: string): number {
  let at = -1;
  for (let from = text.indexOf(key); from >= 0; from = text.indexOf(key, from + 1)) {
    if (!/^[\d^a-z]/u.test(text.slice(from + key.length, from + key.length + 1))) at = from;
  }
  return at;
}

// Act abbreviation compared without dots and case: „k.k.” = „KK”.
function actKey(value: string): string {
  return value.replace(/\./gu, "").toLocaleUpperCase("pl");
}

const PROVISION =
  /(?<![\p{L}\d])(art\.\s*(\d+[a-z]*)(?:\s*§\s*\d+[a-z]*)?(?:\s*(?:ust\.|pkt)\s*\d+[a-z]*)*\s+((?:\p{Lu}[\p{L}]{0,5}\.?){1,4}))(?![\p{L}\d])/giu;

// Verified provisions named in the text become links to the verified source,
// at the page of the cited article (the anchor of the VER record).
export function provisionLinks(
  text: string,
  sources: SourceClaim[]
): Array<{ start: number; end: number; url: string; claim: string }> {
  if (!sources.length) return [];
  const verified = sources.flatMap((item) => {
    const found = /art\.\s*(\d+[a-z]*)[^\n]*?\s((?:\p{Lu}[\p{L}]{0,5}\.?){1,4})\s*$/iu.exec(item.claim.trim());
    return found ? [{ ...item, article: found[1]!.toLocaleLowerCase("pl"), act: actKey(found[2]!) }] : [];
  });
  const links: Array<{ start: number; end: number; url: string; claim: string }> = [];
  for (const match of text.matchAll(PROVISION)) {
    const article = match[2]!.toLocaleLowerCase("pl");
    const act = actKey(match[3]!);
    const candidates = verified.filter((item) => item.article === article && item.act === act);
    const best = candidates.find((item) => item.url.includes("#")) ?? candidates[0];
    const url = best ? safeHttpsUrl(best.url) : null;
    if (best && url) links.push({ start: match.index!, end: match.index! + match[1]!.length, url, claim: best.claim });
  }
  return links;
}

function safeHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function normalizeLinkMarkup(value: string): string {
  return value
    // Repair the malformed pattern occasionally emitted by account CLIs:
    // [label]\([https://source](https://source))
    .replace(
      /\[([^\]\n]+)\]\\?\(\[(https:\/\/[^\]\s]+)\]\((https:\/\/[^)\s]+)\)\\?\)/giu,
      (_match, label: string, _shown: string, target: string) =>
        `[${label}](${target})`
    )
    .replace(/\\\(/gu, "(")
    .replace(/\\\)/gu, ")");
}

// Krótka etykieta linku znacznika VER: „Dz.U. 2025 poz. 383, s. 54” zamiast pełnego adresu.
export function shortSourceLabel(url: string): string {
  const eli = /\/eli\/acts\/(DU|MP)\/(\d{4})\/(\d+)\//iu.exec(url);
  const page = /#page=(\d+)/u.exec(url)?.[1];
  const base = eli
    ? `${eli[1]!.toUpperCase() === "DU" ? "Dz.U." : "M.P."} ${eli[2]} poz. ${eli[3]}`
    : (() => {
        try {
          return new URL(url).hostname.replace(/^www\./u, "");
        } catch {
          return url;
        }
      })();
  return page ? `${base}, s. ${page}` : base;
}

export function SourceLinkedText({
  content,
  onOpenUrl,
  sources = [],
  before = ""
}: SourceLinkedTextProps) {
  const normalized = normalizeLinkMarkup(content);
  const pattern =
    /\[VER:\s*(https:\/\/[^\s,\]]+)\s*,\s*([^\]\n]{1,160})\]|\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<>\[\]{}()]+)/giu;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  const plain = (start: number, end: number) => {
    const text = normalized.slice(start, end);
    let at = 0;
    for (const link of provisionLinks(text, sources)) {
      if (link.start > at) nodes.push(text.slice(at, link.start));
      nodes.push(
        <a
          key={`provision-${start + link.start}`}
          className="source-inline-link provision-link"
          href={link.url}
          title={`${link.claim} · ${shortSourceLabel(link.url)} · ${link.url}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={
            onOpenUrl
              ? (event) => {
                  event.preventDefault();
                  void onOpenUrl(link.url);
                }
              : undefined
          }
        >
          {text.slice(link.start, link.end)}
        </a>
      );
      at = link.end;
    }
    if (at < text.length) nodes.push(text.slice(at));
  };

  while ((match = pattern.exec(normalized)) !== null) {
    if (match.index > cursor) {
      plain(cursor, match.index);
    }

    const verUrl = match[1] ? safeHttpsUrl(match[1]) : null;
    if (verUrl) {
      // "2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)": where the copy came from stays in the hint, the date in the text.
      const origin = /,\s*ŹRÓDŁO:\s*(?:RAG\s*)?\(?([^)]*)\)?\s*$/iu.exec(match[2]!);
      const checked = (origin ? match[2]!.slice(0, origin.index) : match[2]!).trim();
      const claim = verifiedClaimLabel(verUrl, before + normalized.slice(0, match.index), sources);
      nodes.push(
        <span key={`source-ver-${match.index}`} className="source-ver">
          {t("[VER:")}{" "}
          <a
            className="source-inline-link"
            href={verUrl}
            title={`${shortSourceLabel(verUrl)} · sprawdzono ${checked}${origin?.[1] ? ` · ${origin[1].trim()}` : ""} · ${verUrl}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={
              onOpenUrl
                ? (event) => {
                    event.preventDefault();
                    void onOpenUrl(verUrl);
                  }
                : undefined
            }
          >
            {claim ?? shortSourceLabel(verUrl)}
          </a>
          , <span className="source-ver-date">{checked}</span>]
        </span>
      );
      cursor = pattern.lastIndex;
      continue;
    }

    const label = match[3];
    const rawUrl = match[4] ?? match[5] ?? "";
    const trailing = !match[4]
      ? rawUrl.match(/[.,;:!?]+$/u)?.[0] ?? ""
      : "";
    const candidate = trailing
      ? rawUrl.slice(0, -trailing.length)
      : rawUrl;
    const url = safeHttpsUrl(candidate);

    if (!url) {
      nodes.push(match[0]);
    } else {
      nodes.push(
        <a
          key={`source-link-${match.index}`}
          className="source-inline-link"
          href={url}
          title={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={
            onOpenUrl
              ? (event) => {
                  event.preventDefault();
                  void onOpenUrl(url);
                }
              : undefined
          }
        >
          {label ?? shortSourceLabel(url)}
        </a>
      );
      if (trailing) {
        nodes.push(trailing);
      }
    }

    cursor = pattern.lastIndex;
  }

  if (cursor < normalized.length) {
    plain(cursor, normalized.length);
  }

  return <>{nodes}</>;
}
