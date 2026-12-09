import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Panel } from "../../ui/layout/Panel";
import { PageHeader } from "../../ui/layout/PageHeader";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { InvoiceRegister } from "./InvoiceRegister";
import { Button, Checkbox, SelectField, TextArea, TextInput } from "../../ui/primitives/controls";
import "../../app/styles/office-panels.css";
import "../../app/styles/office-calendar-invoices.css";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { useCallback, useEffect, useId, useState } from "react";
import {
  ApiError,
  createInvoice,
  deleteInvoice,
  deleteInvoiceTemplate,
  duplicateInvoice,
  exportInvoicePdf,
  getInvoiceSettings,
  issueInvoice,
  listInvoiceTemplates,
  listInvoices,
  saveInvoiceTemplate,
  previewInvoiceNumber,
  updateInvoice,
  type InvoiceAnnotations,
  type InvoiceDraft,
  type InvoiceLine,
  type InvoiceParty,
  type InvoiceSettingsResponse,
  type InvoiceSort,
  type InvoiceTemplate,
  type InvoiceView
} from "../../api.js";
import {
  FACTORY_DEFAULTS,
  PAYMENT_METHODS,
  PAYMENT_TERMS,
  VAT_RATES,
  addDays,
  draftFromTemplate,
  draftOf,
  emptyDraft,
  emptyLine,
  formatMoney,
  templateFromDraft,
  termDaysOf,
  invoiceErrorText,
  lineNet,
  previewTotals
} from "./invoice-form.js";
import { CompanyNipField } from "../settings/CompanyNipField.js";
import type { CompanyLookup } from "./company-lookup.js";
import { InvoiceRequirementsCard } from "./InvoiceRequirementsCard.js";
import { downloadBlob } from "../../app/services/download-file.js";
import "./invoices.css";

type Editing = { invoiceId: string | null; draft: InvoiceDraft };

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function failureText(error: unknown): string {
  return invoiceErrorText(
    error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error)
  );
}

function PartyFields({
  title,
  party,
  onChange,
  onFound
}: {
  title: string;
  party: InvoiceParty;
  onChange: (next: InvoiceParty) => void;
  onFound?: (lookup: CompanyLookup) => string | null;
}) {
  return (
    <fieldset className="invoice-party">
      <legend>{title}</legend>
      <CompanyNipField party={party} onChange={onChange} onFound={onFound} />
      <label>
        {t("Nazwa")}
        <TextInput value={party.name} onChange={(event) => onChange({ ...party, name: event.target.value })} />
      </label>
      <label>
        {t("Adres")}
        <TextInput value={party.address} onChange={(event) => onChange({ ...party, address: event.target.value })} />
      </label>
    </fieldset>
  );
}

// Treść oznaczeń jak w polu faktury; brzmienie wymogu sprawdza „Zweryfikuj przez ELI”.
// Kept in Polish: statutory markings of a Polish VAT invoice (art. 106e ustawy o VAT).
function annotationTexts(annotations: InvoiceAnnotations | undefined): string[] {
  if (!annotations) return [];
  return [
    annotations.cashMethod ? "metoda kasowa" : "",
    annotations.selfBilling ? "samofakturowanie" : "",
    annotations.reverseCharge ? "odwrotne obciążenie" : "",
    annotations.splitPayment ? "mechanizm podzielonej płatności" : "",
    annotations.exemptionBasis ? `Podstawa zwolnienia: ${annotations.exemptionBasis}` : ""
  ].filter(Boolean);
}

// Kept in Polish: statutory markings of a Polish VAT invoice.
const ANNOTATION_FLAGS: Array<[keyof Omit<InvoiceAnnotations, "exemptionBasis">, string]> = [
  ["cashMethod", "metoda kasowa"],
  ["selfBilling", "samofakturowanie"],
  ["reverseCharge", "odwrotne obciążenie"],
  ["splitPayment", "mechanizm podzielonej płatności"]
];

function InvoiceDocument({
  invoice,
  settings
}: {
  invoice: InvoiceView;
  settings: InvoiceSettingsResponse | null;
}) {
  const party = (title: string, value: InvoiceParty) => (
    <div>
      <h4>{title}</h4>
      <strong>{value.name}</strong>
      <div>{value.address}</div>
      {value.nip ? <div>NIP: {value.nip}</div> : null}
    </div>
  );
  return (
    <article className="invoice-document" aria-label={`Faktura ${invoice.number}`}>
      <header>
        {settings?.logo ? (
          <img alt="" src={`data:${settings.logo.mediaType};base64,${settings.logo.base64}`} />
        ) : <span />}
        <div className="invoice-document-title">
          <h3>{t("Faktura")} {invoice.number}</h3>
          <div>{t("Data wystawienia:")} {invoice.issueDate}{invoice.placeOfIssue ? `, ${invoice.placeOfIssue}` : ""}</div>
          {invoice.saleDate ? <div>{t("Data sprzedaży / wykonania usługi:")} {invoice.saleDate}</div> : null}
          {invoice.status === "DRAFT" ? <div className="invoice-draft-mark">SZKIC</div> : null}
        </div>
      </header>
      <div className="invoice-document-parties">
        {party(t("Sprzedawca"), invoice.seller)}
        {party(t("Nabywca"), invoice.buyer)}
      </div>
      <table>
        <thead>
          <tr>
            <th>{t("Lp.")}</th>
            <th>{t("Nazwa towaru lub usługi")}</th>
            <th>J.m.</th>
            <th>{t("Ilość")}</th>
            <th>{t("Cena netto")}</th>
            <th>{t("Opust")}</th>
            <th>{t("Wartość netto")}</th>
            <th>{t("Stawka VAT")}</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line, index) => (
            <tr key={index}>
              <td>{index + 1}</td>
              <td>{line.name}</td>
              <td>{line.unit}</td>
              <td>{line.quantity}</td>
              <td>{formatMoney(Number(line.unitNetPrice).toFixed(2), invoice.currency)}</td>
              <td>{line.discount ? formatMoney(Number(line.discount).toFixed(2), invoice.currency) : "—"}</td>
              <td>{formatMoney(lineNet(line) ?? "0.00", invoice.currency)}</td>
              <td>{/^\d/.test(line.vatRate) ? `${line.vatRate}%` : line.vatRate}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="invoice-document-totals">
        <thead>
          <tr><th>{t("Stawka")}</th><th>{t("Netto")}</th><th>VAT</th><th>{t("Brutto")}</th></tr>
        </thead>
        <tbody>
          {invoice.totals.byRate.map((row) => (
            <tr key={row.vatRate}>
              <td>{/^\d/.test(row.vatRate) ? `${row.vatRate}%` : row.vatRate}</td>
              <td>{formatMoney(row.net, invoice.currency)}</td>
              <td>{formatMoney(row.vat, invoice.currency)}</td>
              <td>{formatMoney(row.gross, invoice.currency)}</td>
            </tr>
          ))}
          <tr className="invoice-document-sum">
            <td>{t("Razem")}</td>
            <td>{formatMoney(invoice.totals.net, invoice.currency)}</td>
            <td>{formatMoney(invoice.totals.vat, invoice.currency)}</td>
            <td>{formatMoney(invoice.totals.gross, invoice.currency)}</td>
          </tr>
        </tbody>
      </table>
      <footer>
        {invoice.paymentMethod === "zapłacono"
          ? <div className="invoice-paid-mark">{t("Zapłacono")}</div>
          : invoice.paymentMethod ? <div>{t("Sposób płatności:")} {invoice.paymentMethod}</div> : null}
        {invoice.paymentDueDate ? <div>{t("Termin płatności:")} {invoice.paymentDueDate}</div> : null}
        {invoice.bankAccount ? <div>{t("Rachunek:")} {invoice.bankAccount}</div> : null}
        {annotationTexts(invoice.annotations).map((entry) => <div key={entry}><strong>{entry}</strong></div>)}
        {invoice.notes ? <p>{invoice.notes}</p> : null}
      </footer>
    </article>
  );
}

// Karta „Faktury”: wyszukiwarka (klient, numer), sortowanie, formularz,
// wystawienie, nowa faktura na podstawie istniejącej i wydruk z logo.
export function InvoicesPanel({
  onOpenSettings,
  developerMode = false
}: {
  onOpenSettings?: () => void;
  // The art. 106e checklist (secondary sources, ELI check) is a developer's tool.
  developerMode?: boolean;
}) {
  const numberId = useId();
  const paymentMethodId = useId();
  const [settings, setSettings] = useState<InvoiceSettingsResponse | null>(null);
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<InvoiceSort>("date-desc");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<InvoiceView | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [suggestedNumber, setSuggestedNumber] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [templateName, setTemplateName] = useState<string | null>(null);

  const refreshTemplates = useCallback(async () => {
    const next = await listInvoiceTemplates();
    setTemplates(next.templates);
    setTemplateId((current) => (next.templates.some((item) => item.templateId === current) ? current : next.templates[0]?.templateId ?? ""));
  }, []);

  useEffect(() => {
    void refreshTemplates().catch((failure) => setError(failureText(failure)));
  }, [refreshTemplates]);

  const refresh = useCallback(async () => {
    const next = await listInvoices(query, sort);
    setInvoices(next.invoices);
  }, [query, sort]);

  useEffect(() => {
    void getInvoiceSettings().then(setSettings).catch((failure) => setError(failureText(failure)));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh().catch((failure) => setError(failureText(failure)));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  // success: a fixed text, or one the action leaves (e.g. where a file was saved).
  async function run(action: () => Promise<void | string>, success = ""): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const outcome = await action();
      setMessage(typeof outcome === "string" ? outcome : success);
      await refresh();
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setBusy(false);
    }
  }

  function open(invoice: InvoiceView): void {
    setSelected(invoice);
    setEditing(null);
    setConfirmIssue(false);
  }

  function startFromTemplate(): void {
    const template = templates.find((item) => item.templateId === templateId);
    if (!template) return;
    setSelected(null);
    setConfirmIssue(false);
    setTemplateName(null);
    setEditing({ invoiceId: null, draft: draftFromTemplate(template, settings?.seller, today(), defaults) });
    setMessage(t("Nowa faktura ze wzoru „{name}”. Uzupełnij numer i sprawdź pozycje.", { name: template.name }));
  }

  // Zapis jako wzór; wzór o tej samej nazwie jest aktualizowany.
  function saveTemplate(): void {
    if (!editing || templateName === null || !templateName.trim()) return;
    const name = templateName.trim();
    const existing = templates.find((item) => item.name.toLocaleLowerCase("pl") === name.toLocaleLowerCase("pl"));
    void run(async () => {
      const saved = await saveInvoiceTemplate(templateFromDraft(editing.draft, name), existing?.templateId);
      await refreshTemplates();
      setTemplateId(saved.template.templateId);
      setTemplateName(null);
    }, existing ? t("Wzór „{name}” zaktualizowany.", { name: name }) : t("Wzór „{name}” zapisany.", { name: name }));
  }

  function removeTemplate(): void {
    const template = templates.find((item) => item.templateId === templateId);
    if (!template || !window.confirm(t("Usunąć wzór „{name}”? Faktury utworzone ze wzoru zostają.", { name: template.name }))) return;
    void run(async () => {
      await deleteInvoiceTemplate(template.templateId);
      await refreshTemplates();
    }, t("Wzór „{name}” usunięty.", { name: template.name }));
  }

  function startNew(): void {
    setSelected(null);
    setConfirmIssue(false);
    setTemplateName(null);
    setEditing({ invoiceId: null, draft: emptyDraft(settings?.seller, today(), defaults) });
  }

  const defaults = settings?.defaults ?? FACTORY_DEFAULTS;

  // Termin przelewu: wybór liczby dni od daty wystawienia albo własna data.
  function setTerm(value: string, draft: InvoiceDraft): void {
    if (value === "custom") return patch({ paymentDueDate: draft.paymentDueDate || addDays(draft.issueDate, defaults.paymentTermDays) });
    patch({ paymentDueDate: addDays(draft.issueDate, Number(value)) });
  }

  function setIssueDate(issueDate: string, draft: InvoiceDraft): void {
    const days = draft.paymentMethod === "przelew" ? termDaysOf(draft.issueDate, draft.paymentDueDate) : null;
    patch(days === null ? { issueDate } : { issueDate, paymentDueDate: addDays(issueDate, days) });
  }

  function setPaymentMethod(paymentMethod: string, draft: InvoiceDraft): void {
    patch(paymentMethod === "przelew"
      ? { paymentMethod, paymentDueDate: draft.paymentDueDate || addDays(draft.issueDate, defaults.paymentTermDays) }
      : { paymentMethod, paymentDueDate: "", bankAccount: "" });
  }

  function patch(change: Partial<InvoiceDraft>): void {
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, ...change } } : current));
  }

  function patchLine(index: number, change: Partial<InvoiceLine>): void {
    setEditing((current) => {
      if (!current) return current;
      const lines = current.draft.lines.map((line, at) => (at === index ? { ...line, ...change } : line));
      return { ...current, draft: { ...current.draft, lines } };
    });
  }

  function save(): void {
    if (!editing) return;
    void run(async () => {
      const result = editing.invoiceId
        ? await updateInvoice(editing.invoiceId, editing.draft)
        : await createInvoice(editing.draft);
      setEditing(null);
      setSelected(result.invoice);
    }, "Szkic faktury zapisany.");
  }

  const editingIssueDate = editing?.draft.issueDate ?? "";
  const autoNumbering = Boolean(settings?.numbering);
  useEffect(() => {
    if (!autoNumbering || !/^\d{4}-\d{2}-\d{2}$/.test(editingIssueDate)) {
      setSuggestedNumber(null);
      return;
    }
    let cancelled = false;
    void previewInvoiceNumber(editingIssueDate)
      .then((next) => {
        if (!cancelled) setSuggestedNumber(next.number);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [autoNumbering, editingIssueDate]);

  function patchAnnotations(change: Partial<InvoiceAnnotations>): void {
    setEditing((current) =>
      current
        ? { ...current, draft: { ...current.draft, annotations: { ...current.draft.annotations, ...change } } }
        : current
    );
  }

  const totals = editing ? previewTotals(editing.draft.lines) : null;

  const showList = !editing && !selected;

  return (
    <WorkspacePage className="lex-office office-billing-page">
      {error ? <div className="alert alert-error invoice-no-print" role="alert">{error}</div> : null}
      {message ? <div className="alert invoice-no-print" role="status">{message}</div> : null}

      {showList ? (
        <>
          <PageHeader className="invoice-no-print" title={t("Faktury kancelarii")}>
            <div className="office-control-help">
              <Button type="button" variant="primary" disabled={busy} onClick={startNew}>
                <span aria-hidden="true">+</span> {t("Nowa faktura")}
              </Button>
              <InfoTip label={t("Co tworzy przycisk Nowa faktura?")}>
                {t("Najpierw zapisujesz szkic, który możesz zmienić lub usunąć. Faktura powstanie po wybraniu „Wystaw” i potwierdzeniu.")}
              </InfoTip>
            </div>
          </PageHeader>
          <InvoiceRegister
            invoices={invoices}
            query={query}
            status={status}
            sort={sort}
            busy={busy}
            onQueryChange={setQuery}
            onStatusChange={setStatus}
            onSortChange={setSort}
            onOpenInvoice={open}
            {...(onOpenSettings ? { onOpenSettings } : {})}
          />
          <Panel as="div" id="invoice-templates" className="invoice-templates  invoice-no-print">
            <h3>
              {t("Wzory faktur")}
              <InfoTip label={t("Jak zapisać wzór faktury?")}>{t("Wzór zapiszesz w edytorze faktury („Zapisz jako wzór”): nabywca, pozycje, płatność, miejsce wystawienia i uwagi, bez numeru i dat.")}</InfoTip>
            </h3>
            {templates.length ? (
              <>
                <ChoiceSelect
                  label={t("Wzór faktury")}
                  hideLabel
                  value={templateId}
                  onValueChange={setTemplateId}
                  options={templates.map((item) => ({ value: item.templateId, label: item.name }))}
                />
                <div className="chat-form-row">
                  <Button type="button" variant="primary" disabled={busy || !templateId} onClick={startFromTemplate}>
                    {t("Nowa ze wzoru")}
                  </Button>
                  <Button type="button" variant="secondary" disabled={busy || !templateId} onClick={removeTemplate}>
                    {t("Usuń wzór")}
                  </Button>
                </div>
              </>
            ) : (
              <p className="field-help">{t("Brak wzorów.")}</p>
            )}
          </Panel>
          {developerMode ? <InvoiceRequirementsCard /> : null}
        </>
      ) : (
        <>
          <PageHeader
            className="invoice-no-print"
            title={editing
              ? editing.invoiceId ? t("Edycja szkicu") : t("Nowa faktura")
              : t("Podgląd")}
          >
            <Button type="button" variant="secondary" disabled={busy} onClick={() => {
              setEditing(null);
              setSelected(null);
              setConfirmIssue(false);
            }}>
              ← {t("Faktury")}
            </Button>
          </PageHeader>
          {editing ? (
            <Panel as="article" className="invoice-editor">
              <div className="invoice-grid">
                <div className="office-field-with-help">
                  <div className="office-control-help">
                    <label htmlFor={numberId}>{t("Numer faktury")}</label>
                    {autoNumbering ? (
                      <InfoTip label={t("Kiedy numer faktury nadaje się automatycznie?")}>
                        {t("Jeśli zostawisz pole puste, aplikacja nada numer automatycznie przy zapisie szkicu.")}
                      </InfoTip>
                    ) : null}
                  </div>
                  <TextInput
                    id={numberId}
                    value={editing.draft.number}
                    placeholder={suggestedNumber ? `auto: ${suggestedNumber}` : ""}
                    onChange={(event) => patch({ number: event.target.value })}
                  />
                </div>
                <label>
                  {t("Data wystawienia")}
                  <TextInput type="date" value={editing.draft.issueDate} onChange={(event) => setIssueDate(event.target.value, editing.draft)} />
                </label>
                <label>
                  {t("Data sprzedaży / wykonania usługi")}
                  <TextInput type="date" value={editing.draft.saleDate ?? ""} onChange={(event) => patch({ saleDate: event.target.value })} />
                </label>
                <label>
                  {t("Miejsce wystawienia")}
                  <TextInput value={editing.draft.placeOfIssue ?? ""} onChange={(event) => patch({ placeOfIssue: event.target.value })} />
                </label>
              </div>
              <div className="invoice-parties">
                <PartyFields
                  title={t("Sprzedawca")}
                  party={editing.draft.seller}
                  onChange={(seller) => patch({ seller })}
                  onFound={(lookup) => {
                    // Jedyny rachunek sprzedawcy z wykazu VAT trafia do pustego pola rachunku.
                    if (editing.draft.paymentMethod !== "przelew" || editing.draft.bankAccount?.trim() || lookup.accounts.length !== 1) return null;
                    patch({ bankAccount: lookup.accounts[0] });
                    return t("Rachunek z wykazu VAT wstawiony.");
                  }}
                />
                <PartyFields title={t("Nabywca")} party={editing.draft.buyer} onChange={(buyer) => patch({ buyer })} />
              </div>
              <div className="lex-office-scroll">
                <table className="invoice-lines">
                  <thead>
                    <tr>
                      <th>{t("Nazwa towaru lub usługi")}</th>
                      <th>J.m.</th>
                      <th>{t("Ilość")}</th>
                      <th>{t("Cena netto")}</th>
                      <th>{t("Opust (kwota)")}</th>
                      <th>{t("Stawka VAT")}</th>
                      <th>{t("Wartość netto")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {editing.draft.lines.map((line, index) => (
                      <tr key={index}>
                        <td><TextInput aria-label={t("Nazwa towaru lub usługi")} value={line.name} onChange={(event) => patchLine(index, { name: event.target.value })} /></td>
                        <td><TextInput aria-label={t("Jednostka miary")} value={line.unit} onChange={(event) => patchLine(index, { unit: event.target.value })} /></td>
                        <td><TextInput inputMode="decimal" aria-label={t("Ilość")} value={line.quantity} onChange={(event) => patchLine(index, { quantity: event.target.value })} /></td>
                        <td><TextInput inputMode="decimal" aria-label={t("Cena netto")} value={line.unitNetPrice} onChange={(event) => patchLine(index, { unitNetPrice: event.target.value })} /></td>
                        <td><TextInput inputMode="decimal" aria-label={t("Opust (kwota)")} value={line.discount ?? ""} placeholder="0" onChange={(event) => patchLine(index, { discount: event.target.value })} /></td>
                        <td>
                          <SelectField value={line.vatRate} aria-label={t("Stawka VAT")} onChange={(event) => patchLine(index, { vatRate: event.target.value })}>
                            {line.vatRate === "" ? <option value="">{t("wybierz")}</option> : null}
                            {line.vatRate && !VAT_RATES.some(([rate]) => rate === line.vatRate)
                              ? <option value={line.vatRate}>{line.vatRate}</option>
                              : null}
                            {VAT_RATES.map(([rate, label]) => <option key={rate} value={rate}>{label}</option>)}
                          </SelectField>
                        </td>
                        <td>{lineNet(line) ?? "—"}</td>
                        <td>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={editing.draft.lines.length === 1}
                            onClick={() => patch({ lines: editing.draft.lines.filter((_, at) => at !== index) })}
                          >
                            {t("Usuń")}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => patch({ lines: [...editing.draft.lines, emptyLine(defaults.vatRate)] })}
              >
                {t("Dodaj pozycję")}
              </Button>
              <p className="invoice-totals-preview">
                {totals
                  ? `Netto ${formatMoney(totals.net, editing.draft.currency)} · VAT ${formatMoney(totals.vat, editing.draft.currency)} · Brutto ${formatMoney(totals.gross, editing.draft.currency)}`
                  : t("Uzupełnij ilość, cenę i stawkę w każdej pozycji, aby zobaczyć sumy.")}
              </p>
              <div className="invoice-grid">
                <label>
                  {t("Waluta")}
                  <TextInput maxLength={3} value={editing.draft.currency} onChange={(event) => patch({ currency: event.target.value.toUpperCase() })} />
                </label>
                <div className="office-field-with-help">
                  <div className="office-control-help">
                    <label htmlFor={paymentMethodId}>{t("Sposób płatności")}</label>
                    <InfoTip label={t("Jak sposób płatności wpływa na pola faktury?")}>
                      {t("Przelew udostępnia termin płatności i numer rachunku. Wybranie innego sposobu wyczyści oba pola w szkicu.")}
                    </InfoTip>
                  </div>
                  <SelectField id={paymentMethodId} value={editing.draft.paymentMethod ?? ""} onChange={(event) => setPaymentMethod(event.target.value, editing.draft)}>
                    {editing.draft.paymentMethod && !PAYMENT_METHODS.some(([method]) => method === editing.draft.paymentMethod)
                      ? <option value={editing.draft.paymentMethod}>{editing.draft.paymentMethod}</option>
                      : null}
                    {PAYMENT_METHODS.map(([method, label]) => <option key={method} value={method}>{label}</option>)}
                  </SelectField>
                </div>
                {editing.draft.paymentMethod === "przelew" ? (
                  <>
                    <ChoiceSelect
                      className="invoice-payment-term"
                      label={t("Termin płatności")}
                      value={String(termDaysOf(editing.draft.issueDate, editing.draft.paymentDueDate) ?? "custom")}
                      onValueChange={(value) => setTerm(value, editing.draft)}
                      options={[
                        ...PAYMENT_TERMS.map((days) => ({ value: String(days), label: `${days} ${t("dni")}` })),
                        { value: "custom", label: t("inna data") }
                      ]}
                    />
                    <label>
                      {t("Data płatności")}
                      <TextInput type="date" value={editing.draft.paymentDueDate ?? ""} onChange={(event) => patch({ paymentDueDate: event.target.value })} />
                    </label>
                    <label>
                      {t("Numer rachunku")}
                      <TextInput value={editing.draft.bankAccount ?? ""} onChange={(event) => patch({ bankAccount: event.target.value })} />
                    </label>
                  </>
                ) : null}
                <label className="invoice-wide">
                  {t("Uwagi")}
                  <TextArea value={editing.draft.notes ?? ""} onChange={(event) => patch({ notes: event.target.value })} />
                </label>
              </div>
              <fieldset className="invoice-party">
                <legend>{t("Oznaczenia na fakturze")}</legend>
                {ANNOTATION_FLAGS.map(([flag, label]) => (
                  <label key={flag} className="invoice-flag">
                    <Checkbox
                      checked={editing.draft.annotations?.[flag] === true}
                      onChange={(event) => patchAnnotations({ [flag]: event.target.checked })}
                    />
                    <span>„{label}”</span>
                  </label>
                ))}
                <label>
                  {t("Podstawa zwolnienia od podatku (wymagana przy pozycjach ze stawką „zw”)")}
                  <TextInput
                    value={editing.draft.annotations?.exemptionBasis ?? ""}
                    onChange={(event) => patchAnnotations({ exemptionBasis: event.target.value })}
                  />
                </label>
              </fieldset>
              {developerMode ? (
                <Disclosure className="invoice-requirements-details">
                  <DisclosureSummary>{t("Sprawdź wymagane elementy faktury")}</DisclosureSummary>
                  <InvoiceRequirementsCard />
                </Disclosure>
              ) : null}
              <div className="chat-form-row">
                <Button data-help-target="invoice-save-draft" type="button" variant="primary" disabled={busy} onClick={save}>
                  {t("Zapisz szkic")}
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setEditing(null)}>
                  {t("Anuluj")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setTemplateName(templateName === null ? editing.draft.buyer.name : null)}
                >
                  {t("Zapisz jako wzór…")}
                </Button>
              </div>
              {templateName !== null ? (
                <div className="chat-form-row invoice-template-save">
                  <label>
                    {t("Nazwa wzoru")}
                    <TextInput value={templateName} maxLength={200} onChange={(event) => setTemplateName(event.target.value)} />
                  </label>
                  <Button type="button" variant="primary" disabled={busy || !templateName.trim()} onClick={saveTemplate}>
                    {templates.some((item) => item.name.toLocaleLowerCase("pl") === templateName.trim().toLocaleLowerCase("pl"))
                      ? t("Zaktualizuj wzór")
                      : t("Zapisz wzór")}
                  </Button>
                  <InfoTip label={t("Co zapisuje się we wzorze?")}>{t("Wzór zapisuje nabywcę, pozycje, płatność (termin w dniach), miejsce wystawienia i uwagi; bez numeru i dat.")}</InfoTip>
                </div>
              ) : null}
            </Panel>
          ) : selected ? (
            <>
              <div className="chat-form-row invoice-no-print invoice-actions">
                {selected.status === "DRAFT" ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setEditing({ invoiceId: selected.invoiceId, draft: draftOf(selected) })}
                    >
                      {t("Edytuj")}
                    </Button>
                    <Button type="button" variant="primary" disabled={busy} onClick={() => setConfirmIssue(true)}>
                      {t("Wystaw")}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await deleteInvoice(selected.invoiceId);
                          setSelected(null);
                        }, t("Szkic usunięty."))
                      }
                    >
                      {t("Usuń szkic")}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const copy = await duplicateInvoice(selected.invoiceId);
                      setSelected(null);
                      setEditing({ invoiceId: copy.invoice.invoiceId, draft: draftOf(copy.invoice) });
                    }, t("Utworzono szkic na podstawie faktury {number}.", { number: selected.number }))
                  }
                >
                  {t("Nowa na podstawie tej")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const exported = await exportInvoicePdf(selected.invoiceId);
                      const saved = await downloadBlob(exported.blob, exported.filename);
                      if (saved === false) return t("Anulowano zapis.");
                      const where = saved ? `Zapisano: ${saved}.` : `Pobrano ${exported.filename}.`;
                      return exported.logoOmitted
                        ? t("{where} Logo pominięto: obraz w nieobsługiwanym formacie (np. PNG z przeplotem); zapisz logo ponownie jako zwykły PNG lub JPEG.", { where: where })
                        : where;
                    })
                  }
                >
                  {t("Eksport PDF")}
                </Button>
                <Button type="button" variant="secondary" onClick={() => window.print()}>
                  {t("Drukuj")}
                </Button>
                <div className="office-control-help">
                  <Button type="button" variant="secondary" disabled>
                    {t("Wyślij do KSeF")}
                  </Button>
                  <InfoTip label={t("Dlaczego wysyłka do KSeF jest niedostępna?")}>
                    {t("Ta wersja aplikacji nie wysyła faktur do KSeF. Możesz pobrać dokument jako PDF lub go wydrukować.")}
                  </InfoTip>
                </div>
              </div>
              {confirmIssue ? (
                <div className="invoice-confirm invoice-no-print">
                  <p>
                    {t("Wystawionej faktury nie można już edytować ani usunąć. Wystawić fakturę")} {selected.number}?
                  </p>
                  <div className="chat-form-row">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const issued = await issueInvoice(selected.invoiceId);
                          setSelected(issued.invoice);
                          setConfirmIssue(false);
                        }, `Faktura ${selected.number} wystawiona.`)
                      }
                    >
                      {t("Tak, wystaw")}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setConfirmIssue(false)}>
                      {t("Anuluj")}
                    </Button>
                  </div>
                </div>
              ) : null}
              <InvoiceDocument invoice={selected} settings={settings} />
            </>
          ) : null}
        </>
      )}
    </WorkspacePage>
  );
}
