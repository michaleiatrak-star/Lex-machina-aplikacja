import { Panel } from "../../ui/layout/Panel";
import { SelectField, TextInput, Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import { useEffect, useMemo, useState } from "react";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { CourtPicker } from "./CourtPicker.js";
import { WokandaVerification } from "../calendar/WokandaVerification.js";
import { DEPARTMENTS, EMPTY_SIGNATURE, composeSignature, repertoriesFor, signatureYears, splitSignature, type SignatureParts } from "./case-signature.js";
import {
  addCaseScheduleEvent,
  checkCaseWokanda,
  listCaseSchedule,
  getCaseCourt,
  listWokandaCourts,
  setCaseCourt,
  type CaseCourtInfo,
  type CaseScheduleEvent,
  type WokandaCheck,
  type WokandaCourtInfo,
  type WokandaHearing
} from "../../api.js";

export const WOKANDA_STATUS_LABEL: Record<WokandaCourtInfo["status"], string> = {
  PORTAL: t("wokanda dostępna dla aplikacji"),
  BROWSER: t("wokanda tylko w przeglądarce"),
  NONE: t("sąd nie publikuje wokandy"),
  UNREACHABLE: t("strona sądu nie odpowiada")
};

const SOURCE_LABEL: Record<CaseCourtInfo["zrodlo"], string> = {
  AKTA: t("z dokumentów sprawy"),
  PISMO: t("z pierwszego pisma"),
  UZYTKOWNIK: t("wpisane ręcznie")
};

/** "2026-11-05" + "08:00" as the local time of this computer (Poland). */
export function hearingStartsAt(hearing: Pick<WokandaHearing, "data" | "godzina">): string {
  const time = /^\d{2}:\d{2}$/u.test(hearing.godzina) ? hearing.godzina : "00:00";
  return new Date(`${hearing.data}T${time}:00`).toISOString();
}

/** A hearing already in the case's calendar: a court hearing at the same minute. */
export function hearingInCalendar(hearing: Pick<WokandaHearing, "data" | "godzina">, events: readonly Pick<CaseScheduleEvent, "kind" | "startsAt">[]): boolean {
  const at = new Date(hearingStartsAt(hearing)).getTime();
  return events.some((event) => event.kind === "COURT_HEARING" && Math.abs(new Date(event.startsAt).getTime() - at) < 60_000);
}

export function hearingLine(hearing: WokandaHearing): string {
  return [
    `${hearing.data} ${hearing.godzina}`,
    hearing.sala ? `sala ${hearing.sala}` : "",
    hearing.miejsce ?? "",
    hearing.wydzial,
    hearing.przewodniczacy ? t("przewodniczący: {przewodniczacy}", { przewodniczacy: hearing.przewodniczacy }) : "",
    hearing.status ? `status: ${hearing.status}` : ""
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The court and signature of a case and its hearings on the court's wokanda (on request). */
export function CaseCourtCard({ caseId, canWrite, onScheduleChanged }: { caseId: string; canWrite: boolean; onScheduleChanged?: () => void }) {
  const [court, setCourt] = useState<CaseCourtInfo | null>(null);
  const [wokanda, setWokanda] = useState<WokandaCourtInfo | null>(null);
  const [courts, setCourts] = useState<WokandaCourtInfo[]>([]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ nazwa: "", wydzial: "" });
  // The signature as the courts write it: department, repertory, number and year.
  const [parts, setParts] = useState<SignatureParts>(EMPTY_SIGNATURE);
  const [schedule, setSchedule] = useState<CaseScheduleEvent[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [check, setCheck] = useState<WokandaCheck | null>(null);

  useEffect(() => {
    let active = true;
    setCheck(null);
    setMessage("");
    getCaseCourt(caseId)
      .then((result) => {
        if (!active) return;
        setCourt(result.court);
        setWokanda(result.wokanda);
        setDraft({ nazwa: result.court?.nazwa ?? "", wydzial: result.court?.wydzial ?? "" });
        setParts((result.court?.sygnatura ? splitSignature(result.court.sygnatura) : null) ?? EMPTY_SIGNATURE);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [caseId]);

  useEffect(() => {
    if (!editing || courts.length) return;
    listWokandaCourts().then((result) => setCourts(result.courts), () => undefined);
  }, [editing, courts.length]);

  const courtNames = useMemo(() => courts.map((item) => item.nazwa).sort((a, b) => a.localeCompare(b, "pl")), [courts]);

  const partsStarted = Object.values(parts).some((value) => value.trim());
  const signature = composeSignature(parts);

  async function save(clear = false) {
    if (!clear && partsStarted && !signature) {
      setMessage(t("Uzupełnij sygnaturę: nr wydziału, repertorium, numer i rok (np. XI C 1768/26)."));
      return;
    }
    setBusy("save");
    setMessage("");
    try {
      const result = await setCaseCourt(caseId, clear ? {} : { nazwa: draft.nazwa.trim(), wydzial: draft.wydzial.trim(), ...(signature ? { sygnatura: signature } : {}) });
      setCourt(result.court);
      setWokanda(result.wokanda);
      setCheck(null);
      setEditing(false);
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      setMessage(
        code.includes("CASE_COURT_UNKNOWN")
          ? t("Wybierz sąd z listy sądów powszechnych.")
          : code.includes("CASE_SIGNATURE_INVALID")
            ? t("Sygnatura w postaci: wydział repertorium numer/rok, np. XI C 1768/26.")
            : code
      );
    } finally {
      setBusy("");
    }
  }

  async function runCheck() {
    setBusy("check");
    setMessage("");
    try {
      const [result, events] = await Promise.all([checkCaseWokanda(caseId), listCaseSchedule(caseId).catch(() => ({ events: [] as CaseScheduleEvent[] }))]);
      setSchedule(events.events);
      setCheck(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy("");
    }
  }

  async function addToCalendar(hearing: WokandaHearing) {
    setBusy(`add:${hearing.url}`);
    try {
      await addCaseScheduleEvent(caseId, {
        kind: "COURT_HEARING",
        title: `Rozprawa ${hearing.sygnatura}`,
        startsAt: hearingStartsAt(hearing),
        location: [court?.nazwa, hearing.miejsce, hearing.sala ? `sala ${hearing.sala}` : ""].filter(Boolean).join(", "),
        notes: t("Z wokandy sądu ({url}).{value}", { url: hearing.url, value: hearing.przewodniczacy ? ` Przewodniczący: ${hearing.przewodniczacy}.` : "" })
      });
      setMessage(t("Termin {data} {godzina} dodany do kalendarza sprawy.", { data: hearing.data, godzina: hearing.godzina }));
      setSchedule((await listCaseSchedule(caseId).catch(() => ({ events: schedule }))).events);
      onScheduleChanged?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy("");
    }
  }

  return (
    <Panel as="article" className="case-court-card">
      <p className="eyebrow">
        {t("Sąd i sygnatura")}
        <InfoTip>
          {t("Sąd i sygnatura sprawy. Wokandę sprawdzasz na żądanie: aplikacja wysyła jedno zapytanie o tę sygnaturę na stronę sądu, jak przeglądarka. Nie odpytuje sądów w tle.")}
        </InfoTip>
      </p>
      {editing ? (
        <form
          className="case-court-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label>
            {t("Sąd")}
            <CourtPicker value={draft.nazwa} courts={courtNames} onChange={(nazwa) => setDraft({ ...draft, nazwa })} />
          </label>
          <label>
            {t("Wydział")}
            <TextInput value={draft.wydzial} maxLength={120} placeholder={t("I Wydział Cywilny")} onChange={(event) => setDraft({ ...draft, wydzial: event.target.value })} />
          </label>
          <fieldset className="case-signature-fields">
            <legend>
              {t("Sygnatura akt")}
              <InfoTip>{t("Jak w sądzie: nr wydziału, repertorium, numer i rok. Zapis „XI C 1768/26” powstaje z tych pól.")}</InfoTip>
            </legend>
            <label>
              {t("Nr wydziału")}
              <SelectField value={parts.wydzial} onChange={(event) => setParts({ ...parts, wydzial: event.target.value })}>
                <option value="">–</option>
                {DEPARTMENTS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SelectField>
            </label>
            <label>
              {t("Repertorium")}
              <TextInput
                list={`repertoria-${caseId}`}
                value={parts.repertorium}
                maxLength={8}
                placeholder="C"
                onChange={(event) => setParts({ ...parts, repertorium: event.target.value.trim() })}
              />
              <datalist id={`repertoria-${caseId}`}>
                {repertoriesFor(draft.nazwa).map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </label>
            <label>
              {t("Numer")}
              <TextInput inputMode="numeric" value={parts.numer} maxLength={6} placeholder="1768" onChange={(event) => setParts({ ...parts, numer: event.target.value.replace(/\D/gu, "") })} />
            </label>
            <label>
              {t("Rok")}
              <SelectField value={parts.rok} onChange={(event) => setParts({ ...parts, rok: event.target.value })}>
                <option value="">–</option>
                {signatureYears().map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SelectField>
            </label>
            <small className="case-signature-preview" aria-live="polite">
              {signature ? `Sygnatura: ${signature}` : partsStarted ? t("Uzupełnij wszystkie cztery pola.") : t("Bez sygnatury (sprawa jeszcze nie w sądzie).")}
            </small>
          </fieldset>
          <div className="case-court-actions">
            <Button variant="primary" type="submit" disabled={Boolean(busy) || !draft.nazwa.trim()}>
              {t("Zapisz")}
            </Button>
            <Button type="button" disabled={Boolean(busy)} onClick={() => setEditing(false)}>
              {t("Anuluj")}
            </Button>
            {court ? (
              <Button type="button" disabled={Boolean(busy)} onClick={() => void save(true)}>
                {t("Usuń sąd ze sprawy")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : court ? (
        <div className="case-court-view">
          <strong>{court.nazwa}</strong>
          <small>
            {[court.wydzial, court.sygnatura ? `sygn. ${court.sygnatura}` : "bez sygnatury", SOURCE_LABEL[court.zrodlo]].filter(Boolean).join(" · ")}
          </small>
          {wokanda ? <small>{t("Wokanda:")} {WOKANDA_STATUS_LABEL[wokanda.status]}</small> : null}
        </div>
      ) : (
        <p className="field-help">{t("Sprawa nie ma przypisanego sądu.")}</p>
      )}
      {!editing ? (
        <div className="case-court-actions">
          {canWrite ? (
            <Button type="button" disabled={Boolean(busy)} onClick={() => setEditing(true)}>
              {court ? t("Zmień sąd lub sygnaturę") : t("Przypisz sąd")}
            </Button>
          ) : null}
          {court?.sygnatura ? (
            <Button variant="primary" type="button" disabled={Boolean(busy)} onClick={() => void runCheck()}>
              {busy === "check" ? "Sprawdzanie wokandy…" : t("Sprawdź wokandę")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {check ? (
        <WokandaCheckView
          check={check}
          canWrite={canWrite}
          busy={busy}
          inCalendar={(hearing) => hearingInCalendar(hearing, schedule)}
          onAdd={(hearing) => void addToCalendar(hearing)}
          onVerified={() => void runCheck()}
        />
      ) : null}
      {message ? <p className="field-help">{message}</p> : null}
    </Panel>
  );
}

function WokandaCheckView({
  check,
  canWrite,
  busy,
  inCalendar,
  onAdd,
  onVerified
}: {
  check: WokandaCheck;
  canWrite: boolean;
  busy: string;
  inCalendar: (hearing: WokandaHearing) => boolean;
  onAdd: (hearing: WokandaHearing) => void;
  onVerified: () => void;
}) {
  const when = new Date(check.checkedAt).toLocaleString(currentLocale());
  if (check.state === "FOUND" || check.state === "NOT_FOUND") {
    return (
      <div className="case-court-result" role="status">
        <small>
          {t("Wokanda")} {check.court}{t(", sygn.")} {check.signature} {t("· sprawdzono")} {when} ·{" "}
          <a href={check.searchUrl} target="_blank" rel="noreferrer">
            {t("strona sądu")}
          </a>
        </small>
        {check.note ? <p className="field-help">{check.note}</p> : null}
        {check.state === "NOT_FOUND" ? (
          <p className="field-help">{t("Na wokandzie nie ma terminów tej sprawy (wokanda pokazuje zwykle najbliższe posiedzenia jawne).")}</p>
        ) : (
          <ul className="case-court-hearings">
            {check.hearings.map((hearing) => (
              <li key={hearing.url + hearing.data + hearing.godzina}>
                <span>{hearingLine(hearing)}</span>
                {hearing.sklad ? <small>{t("skład:")} {hearing.sklad}</small> : null}
                <span className="case-court-actions">
                  <a href={hearing.url} target="_blank" rel="noreferrer">
                    {t("szczegóły")}
                  </a>
                  {inCalendar(hearing) ? (
                    <small className="case-court-in-calendar">{t("w kalendarzu sprawy")}</small>
                  ) : canWrite ? (
                    <Button type="button" disabled={Boolean(busy)} onClick={() => onAdd(hearing)}>
                      {t("Dodaj do kalendarza")}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  // Narrowed by hand: the application build (tsc -b) does not narrow the union by the return above.
  const blocked = check as Extract<WokandaCheck, { reason: string }>;
  if (blocked.verification) {
    return (
      <div className="case-court-result" role="status">
        <WokandaVerification verification={blocked.verification} onVerified={onVerified} />
      </div>
    );
  }
  return (
    <div className="case-court-result" role="status">
      <p className="field-help">
        {blocked.reason}{" "}
        {blocked.url ? (
          <a href={blocked.url} target="_blank" rel="noreferrer">
            {t("Otwórz wokandę sądu")}
          </a>
        ) : null}
      </p>
    </div>
  );
}
