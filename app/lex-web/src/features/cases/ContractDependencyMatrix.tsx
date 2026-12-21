import { N_, t } from "../../i18n";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import type { CaseRecordFlagLevel, CaseRecordView } from "../../api.js";

type Contract = NonNullable<CaseRecordView["contracts"]>[number];

// Relations of an agreement's points (contract-graph.ts), keyed with "_" for a space; a conflict is marked.
const relationKey = (relation: string) => relation.replace(/ /gu, "_");
const CONFLICTS = new Set(["SPRZECZNOŚĆ", "ZNOSI_PRAWO", "PODWÓJNA_SANKCJA", "ASYMETRIA"]);
const RELATION_LABELS: Record<string, string> = {
  "SPRZECZNOŚĆ": N_("sprzeczność"),
  ZNOSI_PRAWO: N_("znosi prawo"),
  PODWÓJNA_SANKCJA: N_("podwójna sankcja"),
  ASYMETRIA: N_("asymetria"),
  SANKCJONUJE: N_("sankcjonuje"),
  "ODSYŁA": N_("odsyła")
};
// Short forms for the cells of the grid, explained under it.
const RELATION_SHORT: Record<string, string> = {
  "SPRZECZNOŚĆ": N_("sprz."),
  ZNOSI_PRAWO: N_("znosi"),
  PODWÓJNA_SANKCJA: N_("podw."),
  ASYMETRIA: N_("asym."),
  SANKCJONUJE: N_("sank."),
  "ODSYŁA": N_("odsył.")
};
const KIND_LABELS: Record<string, string> = {
  "OBOWIĄZEK": N_("obowiązek"),
  PRAWO: N_("prawo"),
  KARA: N_("kara"),
  ZRZECZENIE: N_("zrzeczenie"),
  "OŚWIADCZENIE": N_("oświadczenie")
};
const LEVEL_LABELS: Record<CaseRecordFlagLevel, string> = {
  ZASTAPIONE: N_("zastąpione przez ustawę"),
  MOZLIWA_NIEDOZWOLONA: N_("możliwa klauzula niedozwolona"),
  MOZLIWA_NIEWAZNA: N_("możliwie nieważne"),
  RYZYKOWNA: N_("ryzykowne")
};
const LEVELS: CaseRecordFlagLevel[] = ["ZASTAPIONE", "MOZLIWA_NIEDOZWOLONA", "MOZLIWA_NIEWAZNA", "RYZYKOWNA"];
const relationLabel = (relation: string) => t(RELATION_LABELS[relationKey(relation)] ?? relation);
const units = (value: string) => value.split(/\s*,\s*/u).filter(Boolean);

/** The dependency matrix of one agreement: its kind, the marks, the grid of relations and each point. */
export function ContractDependencyMatrix({ contract, date }: { contract: Contract; date: string }) {
  const conflicts = contract.relations.filter((relation) => CONFLICTS.has(relationKey(relation.relation))).length;
  const marked = (level: CaseRecordFlagLevel) => contract.points.filter((point) => point.flags?.some((flag) => flag.level === level)).map((point) => point.unit);
  // The grid: a cell holds the relations read from the row's point to the column's point.
  const grid = new Map<string, string[]>();
  for (const relation of contract.relations) {
    for (const from of units(relation.from)) {
      for (const to of units(relation.to)) {
        const cell = (key: string) => grid.set(key, [...new Set([...(grid.get(key) ?? []), relationKey(relation.relation)])]);
        cell(`${from}|${to}`);
        if (relationKey(relation.relation) === "SPRZECZNOŚĆ") cell(`${to}|${from}`);
      }
    }
  }
  const linked = contract.points.filter((point) => [...grid.keys()].some((key) => key.split("|").includes(point.unit))).map((point) => point.unit);
  return (
    <div className="matter-schedule-item">
      <div className="matter-schedule-item-main">
        <span className="matter-schedule-kind">
          {contract.label} · {date} · {t("kolizje: {count}", { count: conflicts })}
        </span>
        {contract.kind ? (
          <div>
            <small className="matter-contact-lines">
              {t("Rodzaj:")} {contract.kind.subject}
              {contract.kind.dwelling ? ` (${t("lokal mieszkalny")})` : ""} · {contract.kind.type} · {t("moduł skilla:")} {contract.kind.module}
            </small>
            <p className="field-help">{contract.kind.regime}</p>
          </div>
        ) : null}
        {contract.parties.length ? (
          <div>
            <small className="matter-contact-lines">
              {t("Strony:")} {contract.parties.join(", ")}
            </small>
          </div>
        ) : null}
        <ul className="contract-flag-summary">
          {LEVELS.map((level) => (
            <li key={level}>
              <strong>{t(LEVEL_LABELS[level])}:</strong> {marked(level).join(", ") || t("brak")}
            </li>
          ))}
        </ul>
        <p className="field-help">{t("Oznaczenia odczytane z brzmienia umowy, do potwierdzenia w ocenie prawnej.")}</p>

        {linked.length ? (
          <div className="chat-md-table-wrap">
            <table className="chat-md-table">
              <caption>{t("Siatka zależności: wiersz działa na kolumnę")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("Postanowienie")}</th>
                  {linked.map((unit) => (
                    <th scope="col" key={unit}>{unit}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linked.map((row) => (
                  <tr key={row}>
                    <th scope="row">{row}</th>
                    {linked.map((column) => {
                      const cell = grid.get(`${row}|${column}`) ?? [];
                      const conflict = cell.some((key) => CONFLICTS.has(key));
                      const label = cell.map((key) => t(RELATION_SHORT[key] ?? key)).join(", ");
                      return (
                        <td key={column} className={conflict ? "matrix-row-differs" : undefined} title={cell.map((key) => t(RELATION_LABELS[key] ?? key)).join(", ")}>
                          {row === column ? "·" : conflict ? <strong>{label}</strong> : label || ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <small className="matter-contact-lines">
              {Object.keys(RELATION_SHORT)
                .map((key) => `${t(RELATION_SHORT[key]!)} = ${t(RELATION_LABELS[key]!)}`)
                .join(" · ")}
            </small>
          </div>
        ) : null}

        <div className="chat-md-table-wrap">
          <table className="chat-md-table">
            <thead>
              <tr>
                <th scope="col">{t("Postanowienie")}</th>
                <th scope="col">{t("Relacja")}</th>
                <th scope="col">{t("Postanowienie")}</th>
                <th scope="col">{t("Uwaga")}</th>
              </tr>
            </thead>
            <tbody>
              {contract.relations.length ? (
                contract.relations.map((relation, index) => (
                  <tr key={index} className={CONFLICTS.has(relationKey(relation.relation)) ? "matrix-row-differs" : undefined}>
                    <td>{relation.from}</td>
                    <td>{CONFLICTS.has(relationKey(relation.relation)) ? <strong>{relationLabel(relation.relation)}</strong> : relationLabel(relation.relation)}</td>
                    <td>{relation.to}</td>
                    <td>{relation.note || "—"}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4}>{t("Nie wykryto relacji między postanowieniami.")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="chat-md-table-wrap">
          <table className="chat-md-table">
            <thead>
              <tr>
                <th scope="col">{t("Postanowienie")}</th>
                <th scope="col">{t("Brzmienie")}</th>
                <th scope="col">{t("Wiąże / na rzecz")}</th>
                <th scope="col">{t("Zależy od")}</th>
                <th scope="col">{t("Wpływa na")}</th>
                <th scope="col">{t("Ocena")}</th>
              </tr>
            </thead>
            <tbody>
              {contract.points.map((point) => {
                const flags = point.flags ?? [];
                return (
                  <tr key={point.unit} className={flags.some((flag) => flag.level !== "RYZYKOWNA") ? "matrix-row-differs" : undefined}>
                    <td>
                      {point.unit}
                      {point.kinds.length ? <small className="matter-contact-lines"> {point.kinds.map((kind) => t(KIND_LABELS[kind] ?? kind)).join(", ")}</small> : null}
                    </td>
                    <td>{point.text}</td>
                    <td>
                      {point.bound.join(", ") || "—"} / {point.favour.join(", ") || "—"}
                    </td>
                    <td>{point.dependsOn?.join("; ") || "—"}</td>
                    <td>{point.affects?.join("; ") || "—"}</td>
                    <td>
                      {flags.length
                        ? flags.map((flag, index) => (
                            <div key={index}>
                              <strong>{t(LEVEL_LABELS[flag.level])}</strong>: {flag.reason}
                              {flag.instead ? (
                                <div>
                                  <em>{t("Obowiązuje zamiast:")}</em> {flag.instead}
                                </div>
                              ) : null}
                              {flag.basis.map((basis) => (
                                <Disclosure key={basis.citation}>
                                  <DisclosureSummary>{basis.citation}</DisclosureSummary>
                                  <small className="matter-contact-lines">
                                    {basis.wording ?? t("Brzmienia brak w lokalnej kopii ELI.")}
                                    {basis.source ? ` (${basis.source})` : ""}
                                  </small>
                                </Disclosure>
                              ))}
                              {flag.register.length ? (
                                <Disclosure>
                                  <DisclosureSummary>{t("Rejestr klauzul UOKiK: {count}", { count: flag.register.length })}</DisclosureSummary>
                                  {flag.register.map((entry, entryIndex) => (
                                    <small className="matter-contact-lines" key={entryIndex}>
                                      {[entry.signature, entry.date].filter(Boolean).join(", ")}: {entry.text}
                                    </small>
                                  ))}
                                </Disclosure>
                              ) : null}
                            </div>
                          ))
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {contract.kind?.statutory?.length ? (
          <Disclosure>
            <DisclosureSummary>{t("Przepisy bezwzględnie obowiązujące dla tego rodzaju umowy: {count}", { count: contract.kind.statutory.length })}</DisclosureSummary>
            <p className="field-help">{t("Postanowienie gorsze niż przepis nie wiąże w tej części; w jego miejsce wchodzi przepis.")}</p>
            {contract.kind.statutory.map((rule) => (
              <div key={rule.topic}>
                <p className="field-help">
                  <strong>{rule.topic}</strong>: {rule.rule}
                </p>
                {rule.basis.map((basis) => (
                  <div className="matter-contact-lines" key={basis.citation}>
                    <small>
                      {basis.citation}: {basis.wording ?? t("Brzmienia brak w lokalnej kopii ELI.")}
                      {basis.source ? ` (${basis.source})` : ""}
                    </small>
                  </div>
                ))}
              </div>
            ))}
          </Disclosure>
        ) : null}
        {contract.kind?.provisions.length ? (
          <Disclosure>
            <DisclosureSummary>{t("Przepisy właściwe dla rodzaju umowy")}</DisclosureSummary>
            {contract.kind.provisions.map((basis) => (
              <p className="field-help" key={basis.citation}>
                <strong>{basis.citation}</strong>: {basis.wording ?? t("Brzmienia brak w lokalnej kopii ELI.")}
                {basis.source ? ` (${basis.source})` : ""}
              </p>
            ))}
          </Disclosure>
        ) : null}
      </div>
    </div>
  );
}
