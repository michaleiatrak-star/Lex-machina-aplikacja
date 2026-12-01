import { Button } from "../../ui/primitives/controls";
import { CASE_ROLE_LABEL, type CaseListItem } from "../../api";
import { CaseRename } from "./CaseRename";
import { t } from "../../i18n";

interface CaseRecordsHeaderProps {
  selectedCase?: CaseListItem;
  individual: boolean;
  caseBusy: boolean;
  onRenameCase: (caseId: string, name: string) => Promise<void>;
  onOpenChat: () => void;
}

export function CaseRecordsHeader({
  selectedCase, individual, caseBusy, onRenameCase, onOpenChat,
}: CaseRecordsHeaderProps) {
  return (
    <header className="case-records-header">
      <div className="case-records-title">
        <p className="eyebrow">{t("Akta i dokumenty")}</p>
        <CaseRename
          key={selectedCase?.caseId}
          name={selectedCase?.displayName}
          disabled={caseBusy}
          editorClassName="matter-title-edit"
          onRename={selectedCase?.role === "OWNER" && !selectedCase.archivedAt
            ? (name) => onRenameCase(selectedCase.caseId, name)
            : undefined}
        >
          {(renameTrigger) => (
            <h1 className="matter-title">
              {selectedCase ? selectedCase.displayName || (individual ? t("Rozmowa") : t("Sprawa bez nazwy")) : individual ? t("Nowa rozmowa") : t("Nowa sprawa")}
              {renameTrigger}
            </h1>
          )}
        </CaseRename>
      </div>
      {selectedCase ? (
        <div className="matter-case-meta">
          <span>{t("Rola:")} {CASE_ROLE_LABEL[selectedCase.role]}</span>
          <span>{selectedCase.archivedAt ? t("Archiwalna (tylko odczyt)") : t("Aktywna")}</span>
        </div>
      ) : null}
      {selectedCase ? (
        <Button type="button" onClick={onOpenChat}>
          {t("Otwórz rozmowę")}
        </Button>
      ) : null}
    </header>
  );
}
