import { Checkbox, SelectField, NativeInput } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import {
  useEffect,
  useState
} from "react";
import {
  listCaseFiles,
  listCaseTemplates,
  setSharedTemplateRole,
  uploadSharedTemplate,
  TEMPLATE_KINDS,
  type SharedTemplateManifest,
  type TemplateKindId,
  type StoredUploadResponse
} from "../../api.js";

export function CaseWorkspacePanel({
  caseId,
  isAdmin,
  refreshToken
}: {
  caseId: string;
  isAdmin: boolean;
  refreshToken: number;
}) {
  const [uploads, setUploads] =
    useState<StoredUploadResponse[]>([]);
  const [templates, setTemplates] =
    useState<SharedTemplateManifest[]>([]);
  const [loading, setLoading] =
    useState(false);
  const [error, setError] =
    useState("");

  useEffect(() => {
    let cancelled = false;
    if (!caseId) {
      setUploads([]);
      setTemplates([]);
      return;
    }

    setLoading(true);
    setError("");
    Promise.all([
      listCaseFiles(caseId),
      listCaseTemplates(caseId)
    ])
      .then(([files, library]) => {
        if (cancelled) return;
        setUploads(files.uploads);
        setTemplates(
          library.templates
        );
      })
      .catch((failure) => {
        if (cancelled) return;
        setError(
          failure instanceof Error
            ? failure.message
            : String(failure)
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [caseId, refreshToken]);

  async function addTemplate(
    file: File | undefined
  ): Promise<void> {
    if (!file) return;
    setLoading(true);
    setError("");
    try {
      await uploadSharedTemplate(
        file
      );
      const library =
        await listCaseTemplates(
          caseId
        );
      setTemplates(
        library.templates
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : String(failure)
      );
    } finally {
      setLoading(false);
    }
  }

  // The firm decides what a template is for and which one is the default per kind.
  async function changeRole(
    template: SharedTemplateManifest,
    role: { kind: TemplateKindId; isDefault: boolean } | null
  ): Promise<void> {
    setLoading(true);
    setError("");
    try {
      setTemplates((await setSharedTemplateRole(template.templateId, role)).templates);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="case-workspace-browser">
      <div className="case-workspace-column">
        <p className="eyebrow">
          {t("Akta wybranej sprawy")}
        </p>
        <h3>
          {t("Dokumenty sprawy")}
          <InfoTip>{t("Tylko pliki z katalogu wybranej sprawy.")}</InfoTip>
        </h3>

        {!caseId ? (
          <p className="workspace-empty">
            {t("Najpierw wybierz sprawę.")}
          </p>
        ) : uploads.length === 0 ? (
          <p className="workspace-empty">
            {t("Brak zapisanych dokumentów.")}
          </p>
        ) : (
          <ul className="workspace-file-list">
            {uploads.map((item) => (
              <li key={item.uploadId}>
                <strong>
                  {item.filename}
                </strong>
                <span>
                  {item.mediaType} ·{" "}
                  {item.bytes.toLocaleString(
                    "pl-PL"
                  )} B ·{" "}
                  {item.storedAt.slice(
                    0,
                    16
                  ).replace("T", " ")}
                </span>
                {item.archive &&
                  item.extracted.length >
                    0 && (
                    <small>
                      ZIP:{" "}
                      {item.extracted
                        .slice(0, 6)
                        .map(
                          (entry) =>
                            entry.relativePath
                        )
                        .join(", ")}
                      {item.extracted
                        .length > 6
                        ? "…"
                        : ""}
                    </small>
                  )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="case-workspace-column">
        <p className="eyebrow">
          {t("Katalog wspólny")}
        </p>
        <h3>
          {t("Wzory kancelarii")}
          <InfoTip>{t("Wzór jest dostępny w każdej sprawie, do której masz dostęp. Wzór domyślny dla rodzaju (np. pozew) jest używany, gdy nie wybierzesz innego. Papier firmowy (DOCX lub DOTX): nagłówek, stopka i układ strony trafiają do pisma; pola")} {"{{data}}"}, {"{{miejscowość}}"}, {"{{adresat}}"}, {"{{sygnatura}}"}, {"{{tytuł}}"}, {"{{nadawca}}"}, {"{{adres nadawcy}}"} {t("są wypełniane, a w osobnym wierszu")} {"{{treść}}"} {t("wskazuje miejsce na treść pisma.")}</InfoTip>
        </h3>

        {isAdmin && caseId && (
          <label className="file-button workspace-template-upload">
            {loading
              ? "Zapisywanie…"
              : t("Dodaj wzór DOCX/DOTX/ODT")}
            <NativeInput
              type="file"
              accept=".docx,.dotx,.odt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.wordprocessingml.template,application/vnd.oasis.opendocument.text"
              disabled={loading}
              onChange={(event) => {
                void addTemplate(
                  event.target
                    .files?.[0]
                );
                event.currentTarget
                  .value = "";
              }}
            />
          </label>
        )}

        {templates.length === 0 ? (
          <p className="workspace-empty">
            {t("Brak wspólnych wzorów.")}
          </p>
        ) : (
          <ul className="workspace-file-list">
            {templates.map(
              (template) => (
                <li
                  key={
                    template.templateId
                  }
                >
                  <strong>
                    {template.filename}
                  </strong>
                  <span>
                    {t("WSPÓLNY ·")}{" "}
                    {template.bytes.toLocaleString(
                      "pl-PL"
                    )} B
                  </span>
                  {isAdmin ? (
                    <span className="workspace-template-role">
                      <SelectField
                        aria-label={`Rodzaj dokumentu: ${template.filename}`}
                        value={template.role?.kind ?? ""}
                        disabled={loading}
                        onChange={(event) => {
                          const kind = event.target.value as TemplateKindId | "";
                          void changeRole(template, kind ? { kind, isDefault: template.role?.isDefault ?? false } : null);
                        }}
                      >
                        <option value="">{t("rodzaj: nie ustawiono")}</option>
                        {TEMPLATE_KINDS.map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </SelectField>
                      <label>
                        <Checkbox
                          checked={template.role?.isDefault ?? false}
                          disabled={loading || !template.role}
                          onChange={(event) => {
                            if (template.role) void changeRole(template, { kind: template.role.kind, isDefault: event.target.checked });
                          }}
                        />{" "}
                        {t("domyślny dla tego rodzaju")}
                      </label>
                    </span>
                  ) : (
                    <small>
                      {template.role
                        ? `${TEMPLATE_KINDS.find(([id]) => id === template.role!.kind)?.[1] ?? template.role.kind}${template.role.isDefault ? t(" · domyślny") : ""}`
                        : "rodzaj nieustawiony"}
                    </small>
                  )}
                </li>
              )
            )}
          </ul>
        )}
      </div>

      {error && (
        <div className="alert alert-error case-workspace-error">
          {error}
        </div>
      )}
    </section>
  );
}
