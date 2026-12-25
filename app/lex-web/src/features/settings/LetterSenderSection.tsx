import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { TextArea, TextInput, Button, NativeInput } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, getLetterSender, listSharedTemplates, saveLetterLogo, saveLetterSender, saveLetterSignature, uploadSharedTemplate, type LetterSender, type SharedTemplateManifest } from "../../api.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

/**
 * Papier firmowy: who sends the letters. The name (a person's or a firm's), address and contact go
 * to every letter's file: its letterhead with the case's signature when the firm has no template,
 * the template's {{nadawca}} and {{adres nadawcy}} when it has one. Kept on this computer.
 */
export function LetterSenderSection() {
  const [sender, setSender] = useState<LetterSender>({ name: "", address: "", contact: "", templateId: "", docxComposer: "app", logo: false });
  const [templates, setTemplates] = useState<SharedTemplateManifest[]>([]);
  const [saved, setSaved] = useState<LetterSender | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const headingId = useId();
  const logoInput = useRef<HTMLInputElement>(null);
  const signatureInput = useRef<HTMLInputElement>(null);
  const templateInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void getLetterSender()
      .then((value) => {
        setSender(value);
        setSaved(value);
      })
      .catch((caught: unknown) => setError(caught instanceof ApiError ? caught.code : String(caught)));
    // DOCX files of the firm's templates (Wzory i wiedza) that can serve as the letterhead.
    void listSharedTemplates()
      .then((list) => setTemplates(list.templates.filter((item) => item.mediaType.includes("wordprocessingml"))))
      .catch(() => setTemplates([]));
  }, []);

  async function changeLogo(file: File | null): Promise<void> {
    setError("");
    try {
      const value = await saveLetterLogo(file);
      setSender((current) => ({ ...current, logo: value.logo }));
      setSaved((current) => (current ? { ...current, logo: value.logo } : current));
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : String(caught);
      setError(code === "LETTER_LOGO_TOO_LARGE" ? t("Logo może mieć najwyżej 1 MB.") : code === "LETTER_LOGO_TYPE_UNSUPPORTED" ? t("Logo musi być plikiem PNG albo JPEG.") : code);
    }
  }

  async function changeSignature(file: File | null): Promise<void> {
    setError("");
    try {
      const value = await saveLetterSignature(file);
      setSender((current) => ({ ...current, signature: Boolean(value.signature) }));
      setSaved((current) => (current ? { ...current, signature: Boolean(value.signature) } : current));
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : String(caught);
      setError(code === "LETTER_LOGO_TOO_LARGE" ? t("Podpis może mieć najwyżej 1 MB.") : code === "LETTER_LOGO_TYPE_UNSUPPORTED" ? t("Podpis musi być plikiem PNG albo JPEG.") : code);
    }
  }

  // The firm's template can be added where it is chosen (before: only in a case's file panel).
  async function addTemplate(file: File): Promise<void> {
    setError("");
    try {
      const stored = await uploadSharedTemplate(file);
      setTemplates((current) => [...current.filter((item) => item.templateId !== stored.templateId), stored]);
      setSender((current) => ({ ...current, templateId: stored.templateId }));
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : String(caught);
      setError(code === "AUTHORIZATION_DENIED" ? t("Wzór kancelarii może dodać administrator.") : code);
    }
  }

  const changed = !saved || saved.name !== sender.name || saved.address !== sender.address || saved.contact !== sender.contact || saved.templateId !== sender.templateId || (saved.docxComposer ?? "app") !== (sender.docxComposer ?? "app");

  async function save(): Promise<void> {
    setError("");
    try {
      const value = await saveLetterSender(sender);
      setSender(value);
      setSaved(value);
      setMessage(t("Zapisano. Dane trafią do nagłówka każdego pisma."));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.code : String(caught));
    }
  }

  return (
    <section className="account-security-panel letter-sender" aria-labelledby={headingId}>
      <h3 id={headingId}>
        {t("Papier firmowy: dane nadawcy")}
        <InfoTip>
          {t("Imię i nazwisko albo nazwa kancelarii, adres i dane kontaktowe trafiają do nagłówka każdego pisma, razem z sygnaturą sprawy z karty sprawy. Gdy kancelaria ma własny wzór papieru firmowego, wypełniają jego pola")} {"{{nadawca}}"} {t("i")} {"{{adres nadawcy}}"}.
        </InfoTip>
      </h3>
      {!sender.name ? <p className="field-help">{t("Uzupełnij nazwę nadawcy: bez niej pismo nie ma nagłówka z danymi uczestnika.")}</p> : null}
      <div className="account-security-grid">
      <div>
      <label>
        {t("Imię i nazwisko albo nazwa")}
        <TextInput type="text" value={sender.name} maxLength={160} onChange={(event) => setSender({ ...sender, name: event.target.value })} />
      </label>
      <label>
        {t("Adres")}
        <TextArea rows={3} value={sender.address} maxLength={300} placeholder={t("ulica i numer, kod pocztowy i miejscowość")} onChange={(event) => setSender({ ...sender, address: event.target.value })} />
      </label>
      <label>
        {t("Kontakt (opcjonalnie)")}
        <TextArea rows={2} value={sender.contact} maxLength={200} placeholder={t("telefon, e-mail")} onChange={(event) => setSender({ ...sender, contact: event.target.value })} />
      </label>
      <div className="letter-sender-field">
        <span className="letter-sender-label">{t("Logo (PNG lub JPEG, do 1 MB)")}</span>
        <span className="letter-sender-logo">
          <span>{sender.logo ? t("Logo dodane") : t("Brak logo")}</span>
          <Button type="button" onClick={() => logoInput.current?.click()}>
            {sender.logo ? t("Zmień logo") : t("Dodaj logo")}
          </Button>
          <NativeInput
            ref={logoInput}
            type="file"
            hidden
            accept="image/png,image/jpeg"
            aria-label={t("Wybierz logo")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void changeLogo(file);
              event.target.value = "";
            }}
          />
          {sender.logo ? (
            <Button type="button" onClick={() => void changeLogo(null)}>
              {t("Usuń logo")}
            </Button>
          ) : null}
        </span>
      </div>
      <div className="letter-sender-field">
        <span className="letter-sender-label">{t("Podpis graficzny lub pieczęć (PNG lub JPEG, do 1 MB)")}</span>
        <span className="letter-sender-logo">
          <span>{sender.signature ? t("Podpis dodany") : t("Brak podpisu")}</span>
          <Button type="button" onClick={() => signatureInput.current?.click()}>
            {sender.signature ? t("Zmień podpis") : t("Dodaj podpis")}
          </Button>
          <NativeInput
            ref={signatureInput}
            type="file"
            hidden
            accept="image/png,image/jpeg"
            aria-label={t("Wybierz podpis graficzny")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void changeSignature(file);
              event.target.value = "";
            }}
          />
          {sender.signature ? (
            <Button type="button" onClick={() => void changeSignature(null)}>
              {t("Usuń podpis")}
            </Button>
          ) : null}
        </span>
        <small className="field-help">{t("Wstawiany nad linią podpisu w listach i wezwaniach. Nie trafia do pism procesowych ani umów: te podpisuje się odręcznie albo kwalifikowanym podpisem elektronicznym.")}</small>
      </div>
      <div>
        <ChoiceSelect
          label={t("Plik papieru firmowego z wzorów kancelarii (opcjonalnie)")}
            value={sender.templateId}
           options={[
             { value: "", label: t("Bez pliku: nagłówek z danych powyżej i logo") },
             ...templates.map((item) => ({ value: item.templateId, label: item.filename }))
           ]}
           onValueChange={(value) => setSender({ ...sender, templateId: value })}
        />
        <span className="letter-sender-logo letter-sender-template">
          <Button type="button" onClick={() => templateInput.current?.click()}>
            {t("Dodaj wzór")}
          </Button>
          <NativeInput
            ref={templateInput}
            type="file"
            hidden
            accept=".docx"
            aria-label={t("Wybierz plik wzoru")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void addTemplate(file);
              event.target.value = "";
            }}
          />
        </span>
        <small className="field-help">{t("Wybrany plik daje nagłówek i stopkę pisma, gdy przy piśmie nie wybrano innego wzoru. Numer strony jest dodawany, jeśli stopka go nie ma.")}</small>
      </div>
      <div className="letter-sender-composer">
        <ChoiceSelect
          label={t("Kto składa plik Word według wzoru")}
          value={sender.docxComposer ?? "app"}
          options={[
            { value: "app", label: t("Aplikacja (bez zużycia tokenów)") },
            { value: "model", label: t("Model z konta (styl wzoru, zużywa tokeny)") }
          ]}
          onValueChange={(value) => setSender({ ...sender, docxComposer: value === "model" ? "model" : "app" })}
        />
        <small className="field-help">{t("Aplikacja bierze ze wzoru nagłówek, stopkę i marginesy. Model układa też treść w stylach wzoru: nagłówki, wcięcia, czcionki. Nie widzi treści pisma; tekst i dane wstawia aplikacja. Działa przy wzorze DOCX i modelu z konta; model lokalny zawsze używa układu aplikacji.")}</small>
      </div>
      </div>
      </div>
      <div className="letter-sender-actions">
        <Button variant="primary" type="button" disabled={!changed} onClick={() => void save()}>
          {t("Zapisz")}
        </Button>
        {message && !changed ? <span className="field-help" role="status">{message}</span> : null}
      </div>
      {error ? <p className="chat-inline-error">{error}</p> : null}
    </section>
  );
}
