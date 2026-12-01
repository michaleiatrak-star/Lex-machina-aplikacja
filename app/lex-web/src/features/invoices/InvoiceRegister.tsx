import { DataTable } from "../../ui/layout/DataTable";
import type { InvoiceSort, InvoiceView } from "../../api.js";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { formatMoney } from "./invoice-form.js";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Button, TextInput } from "../../ui/primitives/controls";

const SORTS: Array<[InvoiceSort, string]> = [
  ["date-desc", "Data: najnowsze"],
  ["date-asc", "Data: najstarsze"],
  ["client-asc", t("Klient: A–Z")],
  ["client-desc", t("Klient: Z–A")]
];

interface InvoiceRegisterProps {
  invoices: readonly InvoiceView[];
  query: string;
  status: string;
  sort: InvoiceSort;
  busy: boolean;
  onQueryChange: (query: string) => void;
  onStatusChange: (status: string) => void;
  onSortChange: (sort: InvoiceSort) => void;
  onOpenInvoice: (invoice: InvoiceView) => void;
  onOpenSettings?: () => void;
}

export function InvoiceRegister({
  invoices, query, status, sort, busy, onQueryChange, onStatusChange, onSortChange, onOpenInvoice, onOpenSettings
}: InvoiceRegisterProps) {
  const visibleInvoices = invoices.filter((invoice) => !status || invoice.status === status);

  return (
    <article id="invoice-register" className="invoice-no-print lex-invoice-register">
      <div className="lex-invoice-filters">
        <TextInput
          type="search"
          aria-label={t("Szukaj po kliencie, NIP lub numerze")}
          placeholder={t("Szukaj po kliencie, NIP lub numerze")}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        <div className="office-invoice-filter office-control-help">
          <ChoiceSelect
            label={t("Filtr stanu faktury")}
            hideLabel
            value={status || "ALL"}
            onValueChange={(value) => onStatusChange(value === "ALL" ? "" : value)}
            options={[
              { value: "ALL", label: t("Wszystkie stany") },
              { value: "DRAFT", label: t("Szkice") },
              { value: "ISSUED", label: t("Wystawione") }
            ]}
          />
          <InfoTip label={t("Co oznaczają statusy faktur?")}>
            {t("Szkic można edytować i usunąć. „Wystawiona” oznacza, że dokument został zatwierdzony. „Zapłacono” wynika z oznaczenia wpisanego na fakturze. Aplikacja nie sprawdza wpływu środków na rachunek.")}
          </InfoTip>
        </div>
        <ChoiceSelect
          className="office-invoice-filter"
          label={t("Sortowanie")}
          hideLabel
          value={sort}
          onValueChange={(value) => onSortChange(value as InvoiceSort)}
          options={SORTS.map(([value, label]) => ({ value, label }))}
        />
      </div>
      <div className="lex-office-scroll office-invoice-table-wrap" tabIndex={0} role="region" aria-label={t("Rejestr faktur")}>
        <DataTable className="lex-invoice-table">
          <thead>
            <tr>
              <th scope="col">{t("Numer")}</th>
              <th scope="col">{t("Nabywca")}</th>
              <th scope="col" className="office-invoice-money">{t("Netto")}</th>
              <th scope="col">{t("Status")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleInvoices.map((invoice) => (
              <tr key={invoice.invoiceId}>
                <th scope="row">
                  <Button type="button" variant="ghost" className="office-invoice-number" disabled={busy} onClick={() => onOpenInvoice(invoice)}>
                    {invoice.number}
                  </Button>
                  <small className="office-invoice-meta">
                    {t("Data wystawienia")} <time dateTime={invoice.issueDate}>{invoice.issueDate}</time>
                  </small>
                </th>
                <td>
                  {invoice.buyer.name}
                  {invoice.buyer.nip ? <small className="office-invoice-meta">NIP {invoice.buyer.nip}</small> : null}
                </td>
                <td className="lex-invoice-value office-invoice-money">
                  {formatMoney(invoice.totals.net, invoice.currency)}
                  <small className="office-invoice-meta">{t("Brutto")} {formatMoney(invoice.totals.gross, invoice.currency)}</small>
                </td>
                <td>
                  <span className="lex-invoice-status" data-invoice-status={invoice.status}>{invoice.status === "DRAFT" ? t("Szkic") : invoice.paymentMethod === "zapłacono" ? t("Zapłacono") : t("Wystawiona")}</span>
                  {invoice.paymentDueDate ? (
                    <small className="office-invoice-meta">
                      {t("Termin płatności")} <time dateTime={invoice.paymentDueDate}>{invoice.paymentDueDate}</time>
                    </small>
                  ) : null}
                </td>
              </tr>
            ))}
            {visibleInvoices.length === 0 ? <tr><td colSpan={4} className="office-invoice-empty">{t("Brak faktur.")}</td></tr> : null}
          </tbody>
        </DataTable>
      </div>
      <div className="office-invoice-ksef">
        <p className="field-help">
          {t("Wysyłka do KSeF niedostępna w tej wersji.")}
          <InfoTip label={t("Jak rozliczać faktury bez wysyłki do KSeF?")}>
            {t("Fakturę zapisujesz w aplikacji. W podglądzie możesz pobrać PDF lub wydrukować dokument.")}
          </InfoTip>
        </p>
        {onOpenSettings ? (
          <Button id="invoice-ksef-settings" type="button" variant="secondary" onClick={onOpenSettings}>
            {t("Ustawienia KSeF")}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
