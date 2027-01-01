import { useEffect, useState } from "react";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { N_, currentLocale, t } from "../../i18n";
import { Panel } from "../../ui/layout/Panel";
import { MarkdownContent } from "../../ui/content/MarkdownContent.js";
import { CollapsibleCaseSection } from "./CollapsibleCaseSection";
import { SourceLinkedText } from "../chat/SourceLinkedText.js";
import { ContractDependencyMatrix } from "./ContractDependencyMatrix";
import { getCaseRecord, type CaseRecordView } from "../../api.js";

const date = (value: string | null) => (value ? new Date(value).toLocaleDateString(currentLocale()) : "—");

const FACT_KIND: Record<CaseRecordView["facts"][number]["kind"], string> = {
  KWOTA: N_("Kwota"),
  TWIERDZENIE: N_("Twierdzenie strony"),
  USTALENIE: N_("Ustalenie sądu lub biegłego"),
  ZEZNANIE: N_("Zeznanie"),
  WYJASNIENIA: N_("Wyjaśnienia podejrzanego lub oskarżonego")
};

/**
 * The case's findings in its file (user 2026-12-11): parties, the fact base, the chronology and the
 * fact matrices, gathered from the case documents as the work goes on. Read only: they change with
 * the documents and the work, as the court and the signature do.
 */
type Witness = NonNullable<CaseRecordView["parties"][number]["witness"]>;

/** What the case documents say of a witness: kind, who, tie to the parties, who calls, what was said. */
function WitnessProfile({ witness }: { witness: Witness }) {
  const rows: Array<[string, string[]]> = [
    [t("Rodzaj świadka"), witness.types],
    [t("O świadku"), witness.traits],
    [t("Stosunek do stron"), witness.relation],
    [t("Kto powołuje"), witness.calledBy]
  ];
  const empty = t("brak w dokumentach");
  return (
    <div className="witness-profile">
      <dl className="witness-profile-list">
        {rows.map(([name, values]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{values.length ? values.join(", ") : <span className="field-help">{empty}</span>}</dd>
          </div>
        ))}
      </dl>
      {witness.statements.length ? (
        <Disclosure>
          <DisclosureSummary>{t("Co zeznał: {count}", { count: witness.statements.length })}</DisclosureSummary>
          <ul>
            {witness.statements.map((item, index) => (
              <li key={index}>
                {item.text} <small className="matter-contact-lines">({item.source.label})</small>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

export function CaseRecordCard({ caseId, refreshToken }: { caseId: string; refreshToken: unknown }) {
  const [record, setRecord] = useState<CaseRecordView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getCaseRecord(caseId)
      .then((next) => {
        if (active) setRecord(next);
      })
      .catch((failure) => {
        if (active) setError(t("Ustalenia sprawy niedostępne: {error}", { error: failure instanceof Error ? failure.message : String(failure) }));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [caseId, refreshToken]);

  const parties = record?.parties ?? [];
  const facts = record?.facts ?? [];
  const events = record?.events ?? [];
  const matrices = record?.matrices ?? [];
  const contracts = record?.contracts ?? [];
  const analysisMatrices = record?.analysisMatrices ?? [];
  const court = record?.court ?? null;
  const source = (label: string) => <small className="matter-contact-lines">{t("Źródło:")} {label}</small>;

  return (
    <>
      <Panel as="div" className="matter-compact-row">
        <span className="matter-compact-heading">
          <strong>{t("Sąd i sygnatura")}</strong>
          <span className={court ? "matter-compact-count has-entries" : "matter-compact-count"}>
            {court ? [court.name, court.department, court.signature].filter(Boolean).join(", ") : t("nieustalone")}
          </span>
        </span>
      </Panel>
      {record && !record.reidentified && parties.length ? (
        <p className="field-help">{t("Osoby są pokazane jako symbole: to konto nie ma uprawnienia do odtworzenia danych osobowych w tej sprawie.")}</p>
      ) : null}

      <CollapsibleCaseSection
        eyebrow={N_("Strony i uczestnicy")}
        title={t("Strony i uczestnicy z dokumentów sprawy")}
        count={parties.length}
        loading={loading}
        error={error}
        resetKey={caseId}
        addLabel=""
      >
        {parties.map((party, index) => (
          <div className="matter-schedule-item" key={`${party.name}-${index}`}>
            <div className="matter-schedule-item-main">
              <span className="matter-schedule-kind">
                {party.kind === "OSOBA" ? t("Osoba") : t("Podmiot")}
                {party.roles.length ? ` · ${party.roles.join(", ")}` : ""}
              </span>
              <strong>{party.name}</strong>
              {party.witness ? <WitnessProfile witness={party.witness} /> : null}
              {source(party.sources.map((item) => item.label).join(", "))}
            </div>
          </div>
        ))}
      </CollapsibleCaseSection>

      <CollapsibleCaseSection
        eyebrow={N_("Baza faktów")}
        title={t("Fakty z dokumentów sprawy")}
        count={facts.length}
        loading={loading}
        resetKey={caseId}
        addLabel=""
      >
        {facts.map((fact, index) => (
          <div className="matter-schedule-item" key={index}>
            <div className="matter-schedule-item-main">
              <span className="matter-schedule-kind">
                {t(FACT_KIND[fact.kind])}
                {fact.speaker ? ` · ${fact.speaker}` : ""}
              </span>
              <p>{fact.text}</p>
              {source(fact.source.label)}
            </div>
          </div>
        ))}
      </CollapsibleCaseSection>

      <CollapsibleCaseSection
        eyebrow={N_("Chronologia")}
        title={t("Zdarzenia sprawy według dat")}
        count={events.length + (record?.chronology ? 1 : 0)}
        loading={loading}
        resetKey={caseId}
        addLabel=""
      >
        {record?.chronology ? (
          <div className="matter-schedule-item">
            <div className="matter-schedule-item-main">
              <span className="matter-schedule-kind">{t("Oś czasu z chronologii z {date}", { date: date(record.chronology.updatedAt) })}</span>
              <MarkdownContent content={record.chronology.text} renderText={(text) => text} />
            </div>
          </div>
        ) : null}
        {events.map((event, index) => (
          <div className="matter-schedule-item" key={index}>
            <div className="matter-schedule-item-main">
              <span className="matter-schedule-kind">{date(event.date)}</span>
              <p>{event.text}</p>
              {source(event.source.label)}
            </div>
          </div>
        ))}
      </CollapsibleCaseSection>

      <CollapsibleCaseSection
        eyebrow={N_("Macierze faktów")}
        title={t("Porównanie faktów między dokumentami")}
        count={matrices.length}
        loading={loading}
        resetKey={caseId}
        addLabel=""
      >
        {matrices.map((matrix, index) => {
          const records = [...new Set(matrix.rows.flatMap((row) => row.cells.map((cell) => cell.record)))];
          return (
            <div className="matter-schedule-item" key={index}>
              <div className="matter-schedule-item-main">
                <span className="matter-schedule-kind">
                  {matrix.kind === "ZEZNANIA" ? t("Zeznania świadka") : t("Dokumenty sprawy")} · {date(matrix.at)}
                  {" · "}
                  {t("różnice: {count}", { count: matrix.rows.filter((row) => row.differs).length })}
                </span>
                <div className="chat-md-table-wrap">
                  <table className="chat-md-table">
                    <thead>
                      <tr>
                        <th scope="col">{t("Temat")}</th>
                        <th scope="col">{t("Cecha")}</th>
                        {records.map((name) => (
                          <th scope="col" key={name}>{name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrix.rows.map((row, rowIndex) => (
                        <tr key={rowIndex} className={row.differs ? "matrix-row-differs" : undefined}>
                          <td>{row.topic}</td>
                          <td>
                            {row.attribute}
                            {row.differs ? <strong> {row.inRecord ? t("(różnica w tym samym dokumencie)") : t("(różnica)")}</strong> : null}
                            {row.settle?.length ? <strong> {t("(do rozliczenia w piśmie: {kinds})", { kinds: row.settle.map((kind) => t(kind.toLowerCase())).join(", ") })}</strong> : null}
                          </td>
                          {records.map((name) => (
                            <td key={name}>{row.cells.find((cell) => cell.record === name)?.values.join("; ") ?? "—"}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          );
        })}
      </CollapsibleCaseSection>
      <CollapsibleCaseSection
        eyebrow={N_("Macierze analizy sądowej")}
        title={t("Macierz fakt–norma i macierz strategiczna z analizy sądowej")}
        count={analysisMatrices.length}
        loading={loading}
        resetKey={caseId}
        addLabel=""
      >
        {analysisMatrices.map((matrix) => (
          <div className="matter-schedule-item" key={matrix.kind}>
            <div className="matter-schedule-item-main">
              <span className="matter-schedule-kind">
                {matrix.kind === "FAKT_NORMA" ? t("Macierz fakt–norma") : t("Macierz strategiczna")} · {date(matrix.at)}
              </span>
              <div className="chat-md-table-wrap">
                <table className="chat-md-table">
                  <thead>
                    <tr>
                      {matrix.columns.map((column, index) => (
                        <th scope="col" key={index}>{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex}>{cell ? <SourceLinkedText content={cell} /> : "—"}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {matrix.notes.length ? (
                <ul className="matter-contact-lines">
                  {matrix.notes.map((note, index) => (
                    <li key={index}>
                      <strong>{note.label}:</strong> <SourceLinkedText content={note.text} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ))}
      </CollapsibleCaseSection>
      <CollapsibleCaseSection
        eyebrow={N_("Macierz zależności postanowień")}
        title={t("Relacje między postanowieniami umowy")}
        count={contracts.length}
        loading={loading}
        resetKey={caseId}
        addLabel=""
      >
        {contracts.map((contract) => (
          <ContractDependencyMatrix key={contract.documentId} contract={contract} date={date(contract.at)} />
        ))}
      </CollapsibleCaseSection>
      {record?.updatedAt ? <p className="field-help">{t("Stan z")} {date(record.updatedAt)}. {t("Uzupełnia się przy każdej pracy na dokumentach sprawy.")}</p> : null}
    </>
  );
}
