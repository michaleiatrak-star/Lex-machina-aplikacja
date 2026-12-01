import { LEX_MACHINA_BRAND_ICON } from "../../ui/primitives/brand-icon.js";
import "./auth-workspace.css";

export function AuthBrand() {
  return (
    <div className="auth-brand-lockup">
      <img className="auth-brand-icon" src={LEX_MACHINA_BRAND_ICON} alt="" />
      <strong>Lex Machina</strong>
    </div>
  );
}
