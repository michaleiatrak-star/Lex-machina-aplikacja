import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Button } from "../../ui/primitives/controls";
import { WorkspaceHelp } from "./WorkspaceHelp";
import { guides, reviewedPrivacyGuide, type Guide, type GuideStep } from "./guide-catalog";
import { FirstSteps, type FirstStepsActions } from "./FirstSteps";
import { screenTours } from "./screen-tours";
import "./workspace-guide.css";

const controls = "button, summary, a[href], input:not([type=hidden]), textarea, select, [role=button], [role=tab], [contenteditable=true]";
type TourItem = { element: HTMLElement; title: string; text: string };
type Tour = { items: TourItem[]; index: number; parent?: Tour };
type Run = Tour | { guide: Guide; index: number };

function visible(element: HTMLElement) {
  return element.isConnected && !element.closest("[hidden], [aria-hidden=true]") &&
    Boolean(element.getClientRects().length) && getComputedStyle(element).visibility === "visible";
}

function find(selector: string, root: ParentNode = document) {
  for (const candidate of selector.split(",").map((item) => item.trim())) {
    const element = Array.from(root.querySelectorAll<HTMLElement>(candidate)).find(visible);
    if (element) return element;
  }
  return undefined;
}

function labelText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('button, input, select, textarea, [role=combobox], [aria-hidden=true]').forEach((child) => child.remove());
  return copy.textContent ?? "";
}

function label(element: HTMLElement) {
  const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/)
    .map((id) => document.getElementById(id))
    .filter((node): node is HTMLElement => node !== null && !element.contains(node))
    .map(labelText).join(" ");
  const field = element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
  return (element.getAttribute("aria-label") || labelledBy?.trim() ||
    (field ? Array.from(element.labels ?? [], labelText).join(" ").trim() : labelText(element).trim()) ||
    element.getAttribute("placeholder") || element.title || "").replace(/\s+/g, " ").trim();
}

function describe(element: HTMLElement, title: string): string {
  if (element.matches(".lex-case-open")) return t("Otwórz tę sprawę i przejrzyj jej akta.");
  if (element.matches('input[type="file"]')) return t("Otwórz wybór plików z komputera. Wybrane dokumenty dodasz do akt tej sprawy.");
  return element.getAttribute("data-help-text") || controlCopy.get(title) || "";
}

const controlCopy = new Map([
  [t("Stan"), t("Wybierz sprawy aktywne, archiwalne albo wszystkie. Zmiana filtra dotyczy tylko tej listy.")],
  [t("Sortuj"), t("Wybierz kolejność spraw na liście, na przykład według ostatniej zmiany albo nazwy.")],
  [t("Szukaj spraw"), t("Wpisz fragment nazwy sprawy. Po wyczyszczeniu pola znów zobaczysz pełną listę.")],
  [t("Osoba z dostępem"), t("Wybierz osobę, aby sprawdzić, do których spraw ma dostęp.")],
  [t("Typ dokumentu"), t("Pokaż tylko dokumenty wybranego rodzaju. Wybierz „Wszystkie”, aby zobaczyć pełną listę.")],
  [t("Zakres wyszukiwania dokumentów"), t("Wpisz szukaną frazę, a następnie wybierz bieżący folder lub wszystkie foldery sprawy.")],
  [t("Szukaj dokumentów w sprawie"), t("Wpisz część nazwy pliku lub tekstu, którego szukasz w dokumentach.")],
  [t("Zaznacz wszystkie widoczne"), t("Zaznacz pliki aktualnie widoczne na liście, na przykład przed pracą z kilkoma z nich.")],
  [t("Filtr stanu faktury"), t("Wybierz stan, aby zobaczyć na przykład tylko szkice albo faktury oznaczone jako zapłacone.")],
  [t("Sortowanie"), t("Zmień kolejność faktur, na przykład pokaż najnowsze na górze.")],
  [t("Dostawca"), t("Wybierz usługę AI, z której korzystasz, albo model uruchamiany na tym komputerze.")],
  [t("Nowa sprawa"), t("Rozpocznij zakładanie sprawy. Możesz nadać jej nazwę, po której później znajdziesz akta.")],
  [t("Szukaj sprawy"), t("Wpisz fragment nazwy, aby pokazać pasujące sprawy. Wyczyść pole, aby wrócić do całej listy.")],
  [t("Kalendarz"), t("Otwórz kalendarz i sprawdź terminy z dostępnych spraw.")],
  [t("Otwórz bibliotekę"), t("Przejdź do wspólnych dokumentów i wzorów kancelarii.")],
  [t("Zmień model"), t("Otwórz ustawienia, w których wybierzesz asystenta do rozmów.")],
  [t("Nowa rozmowa"), t("Zacznij osobny temat i przejdź do pola wiadomości.")],
  [t("Dodaj pliki do wiadomości"), t("Otwórz menu i wybierz, skąd dołączyć dokument.")],
  [t("Pamięć sprawy"), t("Sprawdź zapisane ustalenia, od których asystent zaczyna kolejne odpowiedzi.")],
  [t("Wystaw"), t("Otwórz potwierdzenie wystawienia faktury. Szkic pozostanie szkicem do czasu potwierdzenia.")],
  [t("Tak, wystaw"), t("Potwierdź wystawienie. Dokument przestanie być szkicem.")],
  [t("Usuń szkic"), t("Usuń ten dokument z rejestru szkiców.")],
  [t("Zapisz szkic"), t("Zachowaj wpisane dane faktury i wróć do edycji w dowolnej chwili.")],
  [t("Usuń z kolejki"), t("Pomiń plik czekający na przetworzenie.")],
  [t("Odłącz od wiadomości"), t("Pomiń plik w tej wiadomości. Dokument pozostanie w aktach.")],
  [t("Dodaj termin"), t("Otwórz formularz nowego terminu dla wybranego dnia.")],
  [t("Otwórz sprawę"), t("Przejdź do sprawy związanej z tym wpisem.")],
  [t("Nowa faktura"), t("Otwórz formularz nowego szkicu faktury.")],
  [t("Zapisz jako nowy plik"), t("Zapisz zmienioną wersję w nowym pliku i zachowaj oryginał.")],
  [t("Poprzednia sekcja"), t("Wróć do miejsca, które było otwarte wcześniej.")],
  [t("Następna sekcja"), t("Przejdź do kolejnego odwiedzonego miejsca.")],
]);

const guideDisclosure = ".chat-add-menu, .lex-home-composer-context, .lex-home-configuration";
function collect(root: ParentNode): TourItem[] {
  const exampleRows = new Map<Element, Element>();
  return Array.from(root.querySelectorAll<HTMLElement>(controls)).flatMap((element) => {
    if (element.closest("[data-guide-ui]")) return [];
    const disclosure = element.closest<HTMLDetailsElement>(guideDisclosure);
    if (!visible(element) && !(disclosure && !disclosure.open && visible(disclosure) && !element.matches('input[type="hidden"]'))) return [];
    const row = element.closest("tbody > tr");
    if (row?.parentElement) {
      const first = exampleRows.get(row.parentElement);
      if (first && row !== first) return [];
      exampleRows.set(row.parentElement, row);
    }
    const title = label(element);
    const text = title && describe(element, title);
    return text ? [{ element, title, text }] : [];
  });
}

function currentSurface() {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"][aria-modal=true]'));
  return dialogs.filter((item) => visible(item) && !item.closest("[data-guide-ui]")).at(-1)
    ?? document.querySelector(".lex-workspace, .auth-card") ?? document.body;
}

function position(element?: HTMLElement): CSSProperties {
  const rect = element?.getBoundingClientRect();
  if (!rect || rect.bottom < 0 || rect.top >= innerHeight || rect.right < 0 || rect.left >= innerWidth) return {};
  const left = Math.max(4, rect.left - 6);
  const top = Math.max(4, rect.top - 6);
  const width = Math.min(innerWidth - 4, rect.right + 6) - left;
  const height = Math.min(innerHeight - 4, rect.bottom + 6) - top;
  return { "--target-x": left + "px", "--target-y": top + "px", "--target-w": width + "px", "--target-h": height + "px" } as CSSProperties;
}

type Box = { left: number; top: number; right: number; bottom: number };
const MARGIN = 12;
const overlaps = (a: Box, b: Box) => a.left < b.right + MARGIN && b.left < a.right + MARGIN && a.top < b.bottom + MARGIN && b.top < a.bottom + MARGIN;

/**
 * Miejsce karty przewodnika, które nie zasłania wskazanego elementu ani pola, w którym użytkownik
 * pracuje: z prawej, z lewej, pod, nad; inaczej wolny róg ekranu (najpierw prawy dolny).
 */
function placeCard(avoid: Box[], width: number, height: number): CSSProperties {
  const fits = (box: Box) => box.left >= 8 && box.top >= 8 && box.right <= innerWidth - 8 && box.bottom <= innerHeight - 8;
  const free = (box: Box) => fits(box) && !avoid.some((other) => overlaps(box, other));
  const at = (left: number, top: number): Box => ({ left, top, right: left + width, bottom: top + height });
  const target = avoid[0];
  const clampX = (x: number) => Math.max(8, Math.min(x, innerWidth - width - 8));
  const clampY = (y: number) => Math.max(8, Math.min(y, innerHeight - height - 8));
  // Najpierw z boku: formularz biegnie w dół, więc karta pod polem zasłaniałaby kolejne pola.
  const candidates: Box[] = target ? [
    at(target.right + MARGIN, clampY(target.top)),
    at(target.left - width - MARGIN, clampY(target.top)),
    at(clampX(target.left), target.bottom + MARGIN),
    at(clampX(target.left), target.top - height - MARGIN),
  ] : [];
  candidates.push(
    at(innerWidth - width - 8, innerHeight - height - 8),
    at(8, innerHeight - height - 8),
    at(innerWidth - width - 8, 8),
    at(8, 8),
  );
  const chosen = candidates.find(free) ?? candidates.find((box) => fits(box) && (!target || !overlaps(box, target))) ?? candidates[candidates.length - 4]!;
  return { left: chosen.left, top: chosen.top, right: "auto", bottom: "auto" };
}

function GuideLayer({ run, move, close, explore, back }: { explore: (items: TourItem[]) => void; back: () => void; run: Run; move: (index: number) => void; close: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const viewing = "items" in run;
  const raw = viewing ? run.items[run.index] : run.guide.steps[run.index];
  const step = !viewing ? raw as GuideStep : undefined;
  const [geometry, setGeometry] = useState<CSSProperties>({});
  const [present, setPresent] = useState(false);
  const [assistantUnavailable, setAssistantUnavailable] = useState(false);
  const card = useRef<HTMLElement>(null);
  const [cardPosition, setCardPosition] = useState<CSSProperties>({});

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const target = () => viewing ? (raw as TourItem).element : find((raw as GuideStep).target);
    const guidedMenu = viewing && (raw as TourItem).element.closest<HTMLDetailsElement>(guideDisclosure);
    const restoreMenu = guidedMenu && !guidedMenu.open &&
      (raw as TourItem).element !== guidedMenu.querySelector("summary");
    if (restoreMenu) guidedMenu.open = true;
    let previous: HTMLElement | undefined;
    let frame = 0;
    const update = () => {
      const current = target();
      const available = current && visible(current) ? current : undefined;
      if (available && previous !== available) {
        available.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      previous = available;
      setPresent(Boolean(available));
      setAssistantUnavailable(Boolean(find('[data-help-target="assistant-unavailable"]')));
      if (card.current) {
        // Przewodnik nie blokuje ekranu: karta omija wskazany element i pole, w którym użytkownik pracuje.
        const avoid: Box[] = [];
        if (available) avoid.push(available.getBoundingClientRect());
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && !card.current.contains(active) && active !== available) {
          avoid.push(active.getBoundingClientRect());
        }
        const { width, height } = card.current.getBoundingClientRect();
        const next = placeCard(avoid, width, height);
        setCardPosition((old) => JSON.stringify(old) === JSON.stringify(next) ? old : next);
      }
      setGeometry((old) => {
        const next = position(available);
        return JSON.stringify(old) === JSON.stringify(next) ? old : next;
      });
    };
    const queue = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    const resize = new ResizeObserver(queue);
    if (card.current) resize.observe(card.current);
    const anchor = target();
    if (anchor) resize.observe(anchor);
    window.addEventListener("resize", queue);
    window.addEventListener("scroll", queue, true);
    document.addEventListener("focusin", queue);
    const observer = new MutationObserver(queue);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden", "class", "aria-expanded"] });
    return () => {
      observer.disconnect();
      resize.disconnect();
      if (restoreMenu) guidedMenu.open = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", queue);
      window.removeEventListener("scroll", queue, true);
      document.removeEventListener("focusin", queue);
    };
  }, [raw, viewing]);

  const last = run.index === (viewing ? run.items.length : run.guide.steps.length) - 1;
  const text = viewing ? raw.text : t(raw.text);
  const title = viewing ? raw.title : t(raw.title);
  const details = viewing && !run.parent ? collect((raw as TourItem).element) : [];
  const spotlight = Object.keys(geometry).length > 0;
  const content = <>
    {spotlight && <div className="lx-guide-spotlight" style={geometry} aria-hidden="true" />}
    <section ref={card} className="lx-guide-card" style={cardPosition} aria-labelledby={id}>
      <p className="lx-guide-counter">{t("Krok {step} z {total}", { step: run.index + 1, total: viewing ? run.items.length : run.guide.steps.length })}</p>
      <h2 id={id} ref={heading} tabIndex={-1}>{title}</h2>
      <p>{text}</p>
      {assistantUnavailable && step?.advanceOn === "message-accepted" && <p role="status">{t("Asystent jest niedostępny. Możesz zamknąć przewodnik i wrócić do szkicu po przywróceniu połączenia.")}</p>}
      {!present && <p role="status">{t("Wskazany element nie jest teraz widoczny. Możesz wrócić do poprzedniego kroku lub zakończyć przewodnik.")}</p>}
      {details.length > 0 && <Button variant="ghost" onClick={() => explore(details)}>{t("Poznaj przyciski w tej części")}</Button>}
      <div className="lx-guide-actions">
        {viewing && run.parent && <Button onClick={back}>{t("Wróć do oprowadzania")}</Button>}
        {run.index > 0 && <Button onClick={() => move(run.index - 1)}>{t("Wstecz")}</Button>}
        {!step?.advanceOn && <Button variant="primary" onClick={last ? (viewing && run.parent ? back : close) : () => move(run.index + 1)}>{last ? t("Gotowe") : t("Dalej")}</Button>}
        <Button variant="ghost" onClick={close}>{t("Zakończ przewodnik")}</Button>
      </div>
    </section>
  </>;
  // Oprowadzanie i przewodnik zadania nie blokują ekranu: warstwa przepuszcza kliknięcia, wskazany element
  // jest oznaczony ramką, a w trakcie można pracować na polach (bez okna modalnego i szarego tła).
  return createPortal(
    <aside key={viewing ? "tour" : "task"} className={`lx-guide-layer ${viewing ? "lx-guide-viewing" : "lx-guide-task"}`} data-guide-ui
      aria-label={viewing ? undefined : t("Pomoc podczas pracy")} aria-labelledby={viewing ? id : undefined}
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) close(); }}>{content}</aside>,
    document.body);
}

/** Per start of the application, not per window: every open matter has its own guide. */
const guideOffered = new Set<string>(), setupChecked = new Set<string>();

export function WorkspaceGuide({ surface, professional, account, openPleading, firstSteps }: { firstSteps?: FirstStepsActions; surface: string; professional?: boolean; account?: string; openPleading?: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [available, setAvailable] = useState<Guide[]>([]);
  const [empty, setEmpty] = useState(false);
  const [offer, setOffer] = useState(false);
  const [returning, setReturning] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (!account || !firstSteps || firstSteps.access === "checking" || guideOffered.has(account)) return;
    try {
      if (["v1", "v2"].some((version) => localStorage.getItem(`lex-first-steps-${version}:${account}`) === "seen")) return;
    } catch { /* Optional preference. */ }
    guideOffered.add(account);
    setOffer(true);
  }, [account, firstSteps?.access]);

  // Nothing to answer with, whether or not the guide was seen: once after the start, and only for the person who can connect it.
  useEffect(() => {
    if (!account || firstSteps?.noAssistant === undefined || setupChecked.has(account)) return;
    setupChecked.add(account);
    if (firstSteps.noAssistant && firstSteps.chooseAccount) setOffer(true);
  }, [account, firstSteps?.noAssistant]);

  useEffect(() => {
    const launchConnection = () => {
      if (menu.current) menu.current.open = false;
      setRun(null);
      setReturning(true);
      setOffer(true);
    };
    document.addEventListener("lex-guide-connect-ai", launchConnection);
    return () => document.removeEventListener("lex-guide-connect-ai", launchConnection);
  }, []);

  function dismissOffer() {
    setOffer(false);
    remember();
  }

  function remember() {
    if (!account) return;
    try { localStorage.setItem("lex-first-steps-v2:" + account, "seen"); } catch { /* Optional preference. */ }
  }

  function close() {
    setRun(null);
    requestAnimationFrame(() => menu.current?.querySelector("summary")?.focus());
  }

  function start() {
    const root = currentSurface();
    const view = find('[data-help-target="privacy-reviewed"]', root) ? "privacyReview"
      : surface === "chat" && find(".chat-case-file-picker", root) ? "filePicker"
      : surface === "invoices" && find(".invoice-editor", root) ? "invoiceEditor"
      : surface === "settings" && find(".chat-settings-primary", root) ? "connection"
      : surface;
    const overview = (screenTours[view] ?? []).flatMap(([selector, title, text]) => {
      const element = find(selector, root);
      return element ? [{ element, title: t(title), text: t(text) }] : [];
    });
    const localDialog = root.matches('dialog, [aria-modal=true], .auth-card');
    const items = overview.length ? overview : localDialog ? collect(root) : [];
    if (!items.length) { setEmpty(true); return; }
    dismissOffer();
    setComplete(false);
    if (menu.current) menu.current.open = false;
    setRun({ items, index: 0 });
  }

  useEffect(() => {
    const launch = () => {
      const guide = find('[data-help-target="privacy-approve"]') ? reviewedPrivacyGuide : guides.find((item) => item.id === "privacy");
      if (guide && find(guide.steps[0].target)) {
        setOffer(false);
        setRun({ guide, index: 0 });
      }
    };
    if (!account) return;
    document.addEventListener("lex-guide-privacy", launch);
    return () => document.removeEventListener("lex-guide-privacy", launch);
  }, [account]);

  function refreshGuides() {
    setAvailable(guides.filter((guide) => {
      if (guide.id === "privacy") return Boolean(find('[data-help-target="privacy-approve"]') || find(guide.steps[0].target));
      if (guide.id === "pleading") return Boolean(openPleading);
      if (guide.id === "calendar") return Boolean(find('[data-help-target="calendar-add"], .lex-calendar-editor form'));
      if (guide.id === "first-message") return Boolean(find(guide.steps[0].target) || find(guide.steps[1].target));
      return Boolean(find(guide.steps[0].target));
    }));
  }

  function startTask(requested: Guide) {
    const guide = requested.id === "privacy" && find('[data-help-target="privacy-approve"]') ? reviewedPrivacyGuide : requested;
    dismissOffer();
    setComplete(false);
    if (menu.current) menu.current.open = false;
    if (helpDialog.current?.open) helpDialog.current.close();
    if (guide.id === "pleading") openPleading?.();
    let index = 0;
    if (guide.id === "first-message" && surface === "chat") index = 1;
    if (guide.id === "calendar" && find(".lex-calendar-editor form")) index = 1;
    if (guide.id === "attachment" && find(".chat-case-file-picker")) index = 2;
    if (guide.id === "pleading" && find('[data-help-target="pleading-download"]')) index = 2;
    setRun({ guide, index });
  }

  useEffect(() => {
    if (!run || "items" in run) return;
    const advance = (name: string) => {
      setRun((current) => {
        if (!current || "items" in current) return current;
        if (name === "message-accepted" && current.guide.id === "first-message" && current.index === 1 ||
            name === "pleading-file-downloaded" && current.guide.id === "pleading" && current.index === 2) return null;
        if (current.guide.steps[current.index].advanceOn !== name) return current;
        return current.index + 1 < current.guide.steps.length ? { ...current, index: current.index + 1 } : null;
      });
      if (run.index === run.guide.steps.length - 1 && run.guide.steps[run.index].advanceOn === name ||
          name === "message-accepted" && run.guide.id === "first-message" && run.index === 1 ||
          name === "pleading-file-downloaded" && run.guide.id === "pleading" && run.index === 2) {
        setComplete(true);
        requestAnimationFrame(() => menu.current?.querySelector("summary")?.focus());
      }
    };
    const signal = (event: Event) => advance((event as CustomEvent<string>).detail);
    const openSource = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(".source-inline-link, .document-citation-link")) {
        advance("source-opened");
      }
    };
    const check = () => {
      const condition = run.guide.steps[run.index].advanceOn;
      if (condition === "attachment-menu" && find('[data-help-target="case-files"]')) advance(condition);
      if (condition === "composer-opened" && find(".chat-composer textarea")) advance(condition);
      if (condition === "file-picker" && find(".chat-case-file-picker")) advance(condition);
      if (condition === "calendar-form" && find(".lex-calendar-editor form")) advance(condition);
      if (condition === "pleading-final" && find('[data-help-target="pleading-download"]')) advance(condition);
      if (condition === "pleading-file-ready" && find('[data-help-target="pleading-file"]')) advance(condition);
    };
    document.addEventListener("lex-guide-progress", signal);
    document.addEventListener("click", openSource, true);
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden"] });
    check();
    return () => {
      document.removeEventListener("lex-guide-progress", signal);
      document.removeEventListener("click", openSource, true);
      observer.disconnect();
    };
  }, [run]);

  return <div className="lx-guide-launcher" data-guide-ui>
    <Disclosure ref={menu} onToggle={(event) => { if (event.currentTarget.open) { refreshGuides(); setEmpty(false); } }}>
      <DisclosureSummary variant="plain" title={t("Pomoc do tego ekranu")} aria-label={t("Pomoc do tego ekranu")}>?</DisclosureSummary>
      <div className="lx-guide-menu" onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current) {
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }
      }}>
        <strong>{t("Pomoc do tego ekranu")}</strong>
        {firstSteps && <Button onClick={() => {if (menu.current) menu.current.open = false; setRun(null); setReturning(true); setOffer(true);}}>{t("Pierwsze kroki")}</Button>}
        <Button onClick={start}>{t("Oprowadź mnie po tym ekranie")}</Button>
        {available.map((guide) => <Button key={guide.id} onClick={() => startTask(guide)}>{t(guide.title)}</Button>)}
        {empty && <p role="status">{t("Na tym ekranie nie ma teraz dostępnych elementów do pokazania.")}</p>}
        {surface !== "help" && <Button variant="ghost" onClick={() => { if (menu.current) menu.current.open = false; refreshGuides(); helpDialog.current?.showModal(); }}>{t("Wszystkie tematy")}</Button>}
      </div>
    </Disclosure>
    {offer && firstSteps && !run && <FirstSteps actions={firstSteps} returning={returning} surface={surface} remember={remember}
      close={() => { dismissOffer(); requestAnimationFrame(() => menu.current?.querySelector("summary")?.focus()); }}
      practice={() => {
        dismissOffer();
        setRun({ guide: {
          id: "onboarding-question", title: t("Pierwsze pytanie"), steps: [
            { target: ".chat-composer textarea", title: t("O co chcesz zapytać?"),
              text: t("Możesz zacząć od pytania „Co sprawdzić przed podpisaniem umowy najmu?”. Wpisz je własnymi słowami. Jeśli chcesz otrzymać odpowiedź, wybierz „Wyślij”. Szkic możesz też zostawić na później."), advanceOn: "message-accepted" },
            { target: ".chat-message-list", title: t("Tu znajdziesz odpowiedź"),
              text: t("Przeczytaj odpowiedź i sprawdź podane źródła. Możesz dopisać kolejne pytanie w tej samej rozmowie. Po wskazówki do innych ekranów sięgnij do pytajnika w górnym pasku.") },
          ],
        }, index: 0 });
      }} />}
    <dialog ref={helpDialog} className="lx-guide-help-dialog" aria-label={t("Pomoc")}
      onClose={() => menu.current?.querySelector("summary")?.focus()}>
      <WorkspaceHelp professional={Boolean(professional)} availableGuides={available.map((guide) => guide.id)} onGuide={(id) => {
        const guide = available.find((item) => item.id === id);
        if (guide) startTask(guide);
      }} onBack={() => helpDialog.current?.close()} />
    </dialog>
    {complete && <span className="sr-only" role="status">{t("Zadanie zakończone.")}</span>}
    {run && <GuideLayer run={run} close={close} explore={(items) => { if ("items" in run) setRun({ items, index: 0, parent: run }); }} back={() => { if ("items" in run && run.parent) setRun(run.parent); }} move={(index) => setRun({ ...run, index })} />}
  </div>;
}
