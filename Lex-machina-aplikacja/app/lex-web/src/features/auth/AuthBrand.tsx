import { t } from "../../i18n";
import { LEX_MACHINA_BRAND_ICON } from "../../ui/primitives/brand-icon.js";
import "./auth-workspace.css";

export function AuthBrand({ subtitle = false }: { subtitle?: boolean }) {
  return (
    <div className="auth-brand-lockup">
      <img className="auth-brand-icon" src={LEX_MACHINA_BRAND_ICON} alt="" aria-hidden="true" />
      {subtitle ? (
        <div>
          <strong>Lex Machina</strong>
          <span>{t("Lokalny warsztat prawny")}</span>
        </div>
      ) : (
        <strong>Lex Machina</strong>
      )}
    </div>
  );
}
