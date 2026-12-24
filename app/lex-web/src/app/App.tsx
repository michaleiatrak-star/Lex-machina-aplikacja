import type { SettingsRequest } from "../features/chat/MatterChatApp.js";
import ParallelMatters from "../features/chat/ParallelMatters.js";
import { DocumentComponentsPanel } from "../features/settings/DocumentComponentsPanel.js";
import { LocalAiSetupPanel } from "../features/settings/LocalAiSetupPanel.js";
import { MaintenancePanel } from "../features/maintenance/MaintenancePanel.js";
import { CaseLawLibrarySection } from "../features/library/CaseLawLibrarySection.js";
import { useLawSourceWindowPages } from "../features/library/useLawSourceWindowPages.js";
import { LetterSenderSection } from "../features/settings/LetterSenderSection.js";
import { WebSearchSection } from "../features/settings/WebSearchSection.js";
import "../features/maintenance/maintenance.css";
import { AccountSecurityPanel } from "../features/settings/AccountSecurityPanel.js";
import { AdminUsersPanel } from "../features/settings/AdminUsersPanel.js";
import { CaseAccessAdminPanel } from "../features/cases/CaseAccessAdminPanel.js";
import { UserGroupsPanel } from "../features/settings/UserGroupsPanel.js";
import { McpConnectorsPanel } from "../features/settings/McpConnectorsPanel.js";
import { GOOGLE_INTEGRATION_VISIBLE, GoogleIntegrationPanel } from "../features/settings/GoogleIntegrationPanel.js";
import { MicrosoftIntegrationPanel } from "../features/settings/MicrosoftIntegration.js";
import { InvoiceSettingsPanel } from "../features/invoices/InvoiceSettingsPanel.js";
import { ServerAdminPanel } from "../features/settings/ServerAdminPanel.js";
import { MyServerAccountPanel } from "../features/settings/MyServerAccountPanel.js";
import { isDesktopShell } from "../api.js";
import { ApplicationUpdateProvider } from "../features/maintenance/ApplicationUpdateProvider.js";
import { UpdatePrompt } from "../features/maintenance/UpdatePrompt.js";
import type {
  AuthMeResponse,
  AuthenticatedUser
} from "../api.js";

export default function App({
  user,
  serverMode = false,
  onServerModeChanged,
  onAuthUpdated,
  settingsRequest,
  onLock,
  onLogout
}: {
  user: AuthenticatedUser;
  // Tryb serwerowy: bez funkcji lokalnych (CLI kont, modele lokalne), z planami i globalnymi kluczami API.
  serverMode?: boolean;
  onServerModeChanged?: (enabled: boolean) => void;
  onAuthUpdated: (
    value: AuthMeResponse
  ) => void;
  settingsRequest?: SettingsRequest | null;
  onLock: () => void;
  onLogout: () => void;
}) {
  // RPO and Rzecznik Finansowy: the pages the download needs are read by the source's window.
  useLawSourceWindowPages(isDesktopShell() && !serverMode && user.appRole === "ADMIN");
  return (
    <ApplicationUpdateProvider key={user.userId}>
    {/* Aktualizacja wykryta wcześniej: pytanie przy starcie (desktop, administrator, bez trybu serwerowego). */}
    {isDesktopShell() && !serverMode && user.appRole === "ADMIN" ? <UpdatePrompt /> : null}
    <ParallelMatters
      user={user}
      serverMode={serverMode}
      settingsRequest={settingsRequest}
      onLock={onLock}
      onLogout={onLogout}
      settingsPanels={{
        // W trybie serwerowym model lokalny serwera instaluje i zatrzymuje administrator.
        localAi: serverMode && user.appRole !== "ADMIN" ? null : (
          <LocalAiSetupPanel
            user={user}
            embedded
          />
        ),
        // Tryb serwerowy dotyczy wdrożenia otwieranego przez przeglądarkę; w oknie aplikacji desktop panel jest ukryty.
        server:
          user.appRole === "ADMIN" && !isDesktopShell() ? (
            <ServerAdminPanel
              currentUserId={user.userId}
              {...(onServerModeChanged
                ? { onModeChanged: onServerModeChanged }
                : {})}
            />
          ) : null,
        account: serverMode ? <MyServerAccountPanel /> : null,
        security: (
          <>
            {isDesktopShell() && !serverMode && user.appRole === "ADMIN" ? <DocumentComponentsPanel /> : null}
            <AccountSecurityPanel
              user={user}
              onAuthUpdated={
                onAuthUpdated
              }
            />
            <LetterSenderSection />
          </>
        ),
        users: user.appRole === "ADMIN"
          ? <AdminUsersPanel currentUserId={user.userId} serverMode={serverMode} />
          : null,
        caseAccess: user.appRole === "ADMIN"
          ? (onRenamed) => <CaseAccessAdminPanel currentUserId={user.userId} onRenamed={onRenamed} />
          : undefined,
        groups: user.appRole === "ADMIN" ? <UserGroupsPanel /> : null,
        integrations: (
          <>
            {GOOGLE_INTEGRATION_VISIBLE ? <GoogleIntegrationPanel /> : null}
            <MicrosoftIntegrationPanel />
            {/* Sources of the answers (case-law library, web search) sit with the integrations, not
                with the application's maintenance; on a server only the administrator sees them. */}
            {isDesktopShell() || user.appRole === "ADMIN" ? (
              <div className="maintenance-panel maintenance-panel-embedded">
                <CaseLawLibrarySection admin={user.appRole === "ADMIN"} />
                <WebSearchSection admin={user.appRole === "ADMIN"} />
              </div>
            ) : null}
          </>
        ),
        mcp:
          user.appRole ===
          "ADMIN" ? (
            <McpConnectorsPanel />
          ) : null,
        invoices: <InvoiceSettingsPanel />,
        maintenance: (
          <MaintenancePanel
            user={user}
            embedded
          />
        )
      }}
    />
    </ApplicationUpdateProvider>
  );
}
