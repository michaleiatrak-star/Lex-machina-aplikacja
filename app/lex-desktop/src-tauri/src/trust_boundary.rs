use base64::{
    engine::general_purpose::URL_SAFE_NO_PAD,
    Engine as _,
};
use ed25519_dalek::{
    Signer,
    SigningKey,
};
use getrandom::fill as random_fill;
use keyring::{Entry, Error as KeyringError};
use serde_json::{json, Value};
use std::{
    env,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Condvar, Mutex},
    thread,
    time::Duration,
};
use tauri::http::{Request, Response, StatusCode};

const MAX_REQUEST_BYTES: usize = 160 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 192 * 1024 * 1024;
const DEFAULT_PROXY_READ_TIMEOUT_SECS: u64 = 120;
// Direct MCP search: SAOS retries up to 3 x 45 s, CEIDG 2 x 45 s, SUDOP waits
// 50 s for its queue; the runtime gives a connector call up to 280 s.
const MCP_SEARCH_PROXY_READ_TIMEOUT_SECS: u64 = 300;
const LOCAL_MODEL_START_PROXY_READ_TIMEOUT_SECS: u64 = 300;
// Login waits up to 5 min for the user in the official client window.
const PROVIDER_ACCOUNT_LOGIN_PROXY_READ_TIMEOUT_SECS: u64 = 420;
const AI_SESSION_PROXY_READ_TIMEOUT_SECS: u64 = 1_200;
const LOCAL_MODEL_MAINTENANCE_PROXY_READ_TIMEOUT_SECS: u64 = 7_200;
// OCR, text extraction and local-model PII detection run inside these calls;
// with a local model on CPU they routinely exceed the 120 s default.
const DOCUMENT_PROCESSING_PROXY_READ_TIMEOUT_SECS: u64 = 1_200;
const CASE_LAW_PACKAGE_PROXY_READ_TIMEOUT_SECS: u64 = 60 * 60;
const CASE_LAW_SCREEN_PROXY_READ_TIMEOUT_SECS: u64 = 10 * 60;
// Every non-safelisted header the web UI sends must be listed here, otherwise
// the webview preflight fails and fetch() rejects with "Failed to fetch".
const CORS_ALLOWED_REQUEST_HEADERS: &str =
    "Accept, Content-Type, Cache-Control, X-Lex-Filename, X-Lex-Target-Path, X-Lex-Case-Id, X-Lex-Execution-Id, X-Lex-Progress, X-Lex-Processing, X-Lex-Keep-Alive, X-Lex-Document-Password, X-Lex-Language";
const MANAGED_LOGIN: &str = "local-admin";
const MANAGED_KEYRING_SERVICE: &str = "LexMachina/Desktop";
const PROVIDER_KEYRING_SERVICE: &str = "LexMachina/ProviderCredential";
const ACCOUNT_OAUTH_KEYRING_SERVICE: &str = "LexMachina/AccountOAuthCredential";
const SUPPORT_KEYRING_SERVICE: &str = "LexMachina/SupportIdentity";
const SUPPORT_INSTALLATION_ACCOUNT: &str = "installation-id";
const SUPPORT_SIGNING_KEY_ACCOUNT: &str = "challenge-signing-key";
const NATIVE_LOGIN_SENTINEL: &str = "__LEX_NATIVE_LOGIN__";
const NATIVE_REAUTH_SENTINEL: &str = "__LEX_NATIVE_REAUTH__";

struct BridgeState {
    address: Option<SocketAddr>,
    bootstrap_token: String,
    session_token: Option<String>,
    service_token: Option<String>,
    managed_password: Option<String>,
    child: Option<Child>,
    // Why the runtime did not start (shown on the sign-in screen instead of a crash).
    start_error: Option<String>,
    // Raised by every shutdown: a start that was under way then ends instead of taking over.
    shutdowns: u64,
}

pub struct RuntimeBridge {
    state: Mutex<BridgeState>,
    // The runtime starts beside the window: the interface's requests wait here until the start
    // and the managed sign-in are over (or failed), so the sign-in screen does not flash first.
    starting: Mutex<bool>,
    started: Condvar,
    // Held for the whole start (up to 60 s), so that `state` is not: the window's own thread
    // reads `state` (status, closing) and a wait there shows a white window that does not respond.
    start_lock: Mutex<()>,
}

impl RuntimeBridge {
    pub fn new() -> Result<Self, String> {
        let mut bytes = [0_u8; 32];
        random_fill(&mut bytes)
            .map_err(|error| format!("DESKTOP_RANDOM_FAILED:{error}"))?;
        let bootstrap_token = bytes
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        bytes.fill(0);

        Ok(Self {
            state: Mutex::new(BridgeState {
                address: None,
                bootstrap_token,
                session_token: None,
                service_token: None,
                managed_password: None,
                child: None,
                start_error: None,
                shutdowns: 0,
            }),
            starting: Mutex::new(false),
            started: Condvar::new(),
            start_lock: Mutex::new(()),
        })
    }

    /// Starts the runtime and the managed sign-in on their own thread; the window stays responsive.
    pub fn start_in_background(self: &Arc<Self>, resource_dir: PathBuf) {
        self.set_starting(true);
        let bridge = Arc::clone(self);
        thread::spawn(move || {
            let result = bridge
                .start(&resource_dir)
                .and_then(|_| bridge.ensure_managed_identity().map(|_| ()));
            if let Err(error) = result {
                bridge.record_start_error(error);
            }
            bridge.set_starting(false);
        });
    }

    fn set_starting(&self, value: bool) {
        *self.starting.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = value;
        self.started.notify_all();
    }

    /// At most 90 s (the runtime's own start limit is 60 s): a panicked start must not hang the window.
    fn wait_until_started(&self) {
        let guard = self.starting.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = self.started.wait_timeout_while(guard, Duration::from_secs(90), |starting| *starting);
    }

    pub fn start(&self, resource_dir: &Path) -> Result<(), String> {
        let _starting = self
            .start_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut state = self
            .state
            .lock()
            .map_err(|_| "DESKTOP_STATE_POISONED".to_string())?;

        if state.address.is_some() {
            return Ok(());
        }

        if let Ok(raw) = env::var("LEX_DESKTOP_RUNTIME_ADDR") {
            let address = parse_loopback_address(&raw)?;
            state.address = Some(address);
            if let Ok(token) = env::var("LEX_DESKTOP_RUNTIME_BOOTSTRAP_TOKEN") {
                state.bootstrap_token = token;
            } else {
                state.bootstrap_token.clear();
            }
            return Ok(());
        }
        let shutdowns = state.shutdowns;
        let bootstrap_token = state.bootstrap_token.clone();
        drop(state);

        let executable = env::var_os("LEX_DESKTOP_RUNTIME_EXECUTABLE")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| {
                resource_dir
                    .join("runtime")
                    .join(runtime_executable_name())
            });
        self.start_executable(&executable, bootstrap_token, shutdowns, Duration::from_secs(60))
    }

    // `state` is locked only to store the child and its address, never while waiting.
    fn start_executable(
        &self,
        executable: &Path,
        bootstrap_token: String,
        shutdowns: u64,
        limit: Duration,
    ) -> Result<(), String> {
        if !executable.is_file() {
            return Err(format!(
                "DESKTOP_RUNTIME_MISSING:{}",
                executable.display()
            ));
        }

        let support_identity =
            load_or_create_support_identity()
                .ok();

        let mut command = Command::new(executable);
        command
            .env("LEX_HOST", "127.0.0.1")
            .env("LEX_PORT", "0")
            // The runtime ends when this process is gone. Windows never re-parents an orphan and
            // node's parent is the sidecar, which outlives an app ended by force: node kept building
            // the database in the background and the next launch waited for that "other copy"
            // (user 2026-12-05: one window open, "bazę buduje inna uruchomiona kopia (proces 13320)").
            .env("LEX_DESKTOP_PID", std::process::id().to_string())
            // File reads and host names share this pool (4 by default): a few slow ones right after the
            // start held every other request of the window (user 2026-12-25).
            .env("UV_THREADPOOL_SIZE", "16")
            .env(
                "LEX_DESKTOP_BOOTSTRAP_TOKEN",
                &bootstrap_token,
            )
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            // The sidecar's and the runtime's errors (a missing component, a failed
            // bootstrap) go to a log the user can send; before they were discarded.
            .stderr(runtime_log_file().map(Stdio::from).unwrap_or_else(Stdio::null));

        if let Some(identity) =
            support_identity.as_ref()
        {
            command.env(
                "LEX_SUPPORT_INSTALLATION_ID",
                &identity.installation_id,
            );
            command.env(
                "LEX_SUPPORT_CHALLENGE_PUBLIC_KEY",
                &identity.public_key,
            );
        }
        if let Some(public_key) =
            option_env!(
                "LEX_SUPPORT_VENDOR_PUBLIC_KEY_PEM"
            )
        {
            command.env(
                "LEX_SUPPORT_VENDOR_PUBLIC_KEY_PEM",
                public_key,
            );
        }
        if let Some(key_id) =
            option_env!(
                "LEX_SUPPORT_VENDOR_KEY_ID"
            )
        {
            command.env(
                "LEX_SUPPORT_VENDOR_KEY_ID",
                key_id,
            );
        }

        // Windows: the sidecar is a console program; without this flag it opened a console
        // window ("the server window") the user has no use for. Its node child inherits the
        // hidden console, so the runtime and its workers open no window either.
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command
            .spawn()
            .map_err(|error| format!("DESKTOP_RUNTIME_SPAWN_FAILED:{error}"))?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "DESKTOP_RUNTIME_STDOUT_MISSING".to_string())?;
        {
            // In `state` from the first moment: a window closed during the start ends the runtime.
            let mut state = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if state.shutdowns != shutdowns {
                drop(state);
                kill_runtime_tree(&mut child);
                return Err("DESKTOP_RUNTIME_START_CANCELLED".to_string());
            }
            state.child = Some(child);
        }
        let (tx, rx) = mpsc::channel();

        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(address) = runtime_address_from_line(&line) {
                    let _ = tx.send(address);
                    break;
                }
            }
        });

        let received = rx.recv_timeout(limit);
        let mut state = self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if state.shutdowns != shutdowns {
            return Err("DESKTOP_RUNTIME_START_CANCELLED".to_string());
        }
        match received {
            Ok(address) => {
                state.address = Some(address);
                Ok(())
            }
            Err(_) => {
                let child = state.child.take();
                drop(state);
                if let Some(mut child) = child {
                    kill_runtime_tree(&mut child);
                }
                Err("DESKTOP_RUNTIME_START_TIMEOUT".to_string())
            }
        }
    }

    pub fn record_start_error(&self, error: String) {
        if let Ok(mut state) = self.state.lock() {
            state.start_error = Some(error);
        }
    }

    pub fn start_error(&self) -> Option<String> {
        self.state.lock().ok().and_then(|state| state.start_error.clone())
    }

    pub fn shutdown(&self) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "DESKTOP_STATE_POISONED".to_string())?;

        state.shutdowns += 1;
        state.address = None;
        if let Some(mut token) = state.session_token.take() {
            unsafe_zero_string(&mut token);
        }
        if let Some(mut token) = state.service_token.take() {
            unsafe_zero_string(&mut token);
        }
        if let Some(mut secret) = state.managed_password.take() {
            unsafe_zero_string(&mut secret);
        }

        let child = state.child.take();
        drop(state);
        if let Some(mut child) = child {
            #[cfg(target_os = "windows")]
            kill_runtime_tree(&mut child);

            #[cfg(not(target_os = "windows"))]
            {
                // The runtime is this child (the sidecar execs node): SIGTERM lets it
                // stop its Python workers; SIGKILL only if it does not end in 5 s.
                let _ = Command::new("kill")
                    .args(["-TERM", &child.id().to_string()])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
                let deadline = std::time::Instant::now() + Duration::from_secs(5);
                while std::time::Instant::now() < deadline {
                    if matches!(child.try_wait(), Ok(Some(_))) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(100));
                }
                let _ = child.kill();
            }

            wait_at_most(&mut child, Duration::from_secs(5));
        }

        Ok(())
    }

    pub fn ensure_managed_identity(&self) -> Result<bool, String> {
        let entry = match Entry::new(
            MANAGED_KEYRING_SERVICE,
            MANAGED_LOGIN,
        ) {
            Ok(entry) => entry,
            Err(_) => return Ok(false),
        };

        let stored_password = match entry.get_password() {
            Ok(password) => Some(password),
            Err(KeyringError::NoEntry) => None,
            Err(_) => return Ok(false),
        };

        let status_response = self.internal_json_request(
            "GET",
            "/api/auth/status",
            None,
        )?;
        if !status_response.status().is_success() {
            return Err(format!(
                "DESKTOP_AUTH_STATUS_FAILED:{}",
                status_response.status()
            ));
        }
        let status: Value = serde_json::from_slice(
            status_response.body()
        )
        .map_err(|_| "DESKTOP_AUTH_STATUS_INVALID".to_string())?;
        let requires_bootstrap = status
            .get("requiresBootstrap")
            .and_then(Value::as_bool)
            .ok_or_else(|| "DESKTOP_AUTH_STATUS_INVALID".to_string())?;

        let mut password = stored_password;
        if requires_bootstrap {
            if password.is_none() {
                let mut generated = random_secret()?;
                if entry
                    .set_password(&generated)
                    .is_err()
                {
                    unsafe_zero_string(&mut generated);
                    return Ok(false);
                }
                password = Some(generated);
            }

            let secret = password
                .as_ref()
                .ok_or_else(|| "DESKTOP_MANAGED_PASSWORD_MISSING".to_string())?;
            let response = self.internal_json_request(
                "POST",
                "/api/auth/bootstrap-managed",
                Some(json!({
                    "password": secret
                })),
            )?;
            if !response.status().is_success() {
                return Err(format!(
                    "DESKTOP_NATIVE_BOOTSTRAP_FAILED:{}",
                    response.status()
                ));
            }
        } else if let Some(secret) = password.as_ref() {
            let response = self.internal_json_request(
                "POST",
                "/api/auth/login",
                Some(json!({
                    "loginName": MANAGED_LOGIN,
                    "password": secret
                })),
            )?;
            if !response.status().is_success() {
                // Existing multi-user or manually changed account: keep
                // the normal login UI available rather than fail startup.
                return Ok(false);
            }
        } else {
            return Ok(false);
        }

        if let Some(secret) = password {
            self.replace_managed_password(secret);
        }
        // A Keychain item the system will not hand over (after an update of the
        // ad-hoc signed macOS app, or "Deny") must not stop the application: the
        // key is entered again in Settings.
        if let Err(error) = self.restore_provider_credentials() {
            eprintln!("{error}");
        }
        Ok(true)
    }

    fn restore_provider_credentials(&self) -> Result<(), String> {
        for provider in ["openai", "anthropic", "xai", "google", "deepseek"] {
            let entry = Entry::new(
                PROVIDER_KEYRING_SERVICE,
                provider,
            )
            .map_err(|error| format!(
                "DESKTOP_PROVIDER_KEYRING_OPEN_FAILED:{error}"
            ))?;
            let api_key = match entry.get_password() {
                Ok(value) => value,
                Err(KeyringError::NoEntry) => continue,
                Err(error) => {
                    return Err(format!(
                        "DESKTOP_PROVIDER_KEYRING_READ_FAILED:{error}"
                    ));
                }
            };

            let response = self.internal_json_request(
                "PUT",
                &format!(
                    "/api/admin/providers/{provider}/credential"
                ),
                Some(restore_credential_body(&api_key)),
            )?;
            if !response.status().is_success() {
                return Err(format!(
                    "DESKTOP_PROVIDER_RESTORE_FAILED:{provider}:{}",
                    response.status()
                ));
            }
        }

        let oauth_entry = Entry::new(
            ACCOUNT_OAUTH_KEYRING_SERVICE,
            "anthropic",
        )
        .map_err(|error| format!(
            "DESKTOP_ACCOUNT_OAUTH_KEYRING_OPEN_FAILED:{error}"
        ))?;
        match oauth_entry.get_password() {
            Ok(mut token) => {
                let response = self.internal_json_request(
                    "PUT",
                    "/api/admin/provider-accounts/anthropic/oauth-token",
                    Some(restore_account_oauth_body(&token)),
                )?;
                unsafe_zero_string(&mut token);
                if !response.status().is_success() {
                    return Err(format!(
                        "DESKTOP_ACCOUNT_OAUTH_RESTORE_FAILED:{}",
                        response.status()
                    ));
                }
            }
            Err(KeyringError::NoEntry) => {}
            Err(error) => {
                return Err(format!(
                    "DESKTOP_ACCOUNT_OAUTH_KEYRING_READ_FAILED:{error}"
                ));
            }
        }
        Ok(())
    }

    fn persist_account_oauth_credential(
        &self,
        token: &str,
    ) -> Result<(), String> {
        Entry::new(
            ACCOUNT_OAUTH_KEYRING_SERVICE,
            "anthropic",
        )
        .map_err(|error| format!(
            "DESKTOP_ACCOUNT_OAUTH_KEYRING_OPEN_FAILED:{error}"
        ))?
        .set_password(token)
        .map_err(|error| format!(
            "DESKTOP_ACCOUNT_OAUTH_KEYRING_WRITE_FAILED:{error}"
        ))
    }

    fn delete_account_oauth_credential(
        &self,
    ) -> Result<(), String> {
        let entry = Entry::new(
            ACCOUNT_OAUTH_KEYRING_SERVICE,
            "anthropic",
        )
        .map_err(|error| format!(
            "DESKTOP_ACCOUNT_OAUTH_KEYRING_OPEN_FAILED:{error}"
        ))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(format!(
                "DESKTOP_ACCOUNT_OAUTH_KEYRING_DELETE_FAILED:{error}"
            )),
        }
    }

    fn persist_provider_credential(
        &self,
        provider: &str,
        api_key: &str,
    ) -> Result<(), String> {
        Entry::new(
            PROVIDER_KEYRING_SERVICE,
            provider,
        )
        .map_err(|error| format!(
            "DESKTOP_PROVIDER_KEYRING_OPEN_FAILED:{error}"
        ))?
        .set_password(api_key)
        .map_err(|error| format!(
            "DESKTOP_PROVIDER_KEYRING_WRITE_FAILED:{error}"
        ))
    }

    fn delete_provider_credential(
        &self,
        provider: &str,
    ) -> Result<(), String> {
        let entry = Entry::new(
            PROVIDER_KEYRING_SERVICE,
            provider,
        )
        .map_err(|error| format!(
            "DESKTOP_PROVIDER_KEYRING_OPEN_FAILED:{error}"
        ))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(error) => Err(format!(
                "DESKTOP_PROVIDER_KEYRING_DELETE_FAILED:{error}"
            )),
        }
    }

    fn internal_json_request(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Response<Vec<u8>>, String> {
        let bytes = match body {
            Some(value) => serde_json::to_vec(&value)
                .map_err(|_| "DESKTOP_INTERNAL_JSON_INVALID".to_string())?,
            None => Vec::new(),
        };
        let mut builder = Request::builder()
            .method(method)
            .uri(path)
            .header("Accept", "application/json");
        if !bytes.is_empty() {
            builder = builder.header("Content-Type", "application/json");
        }
        let request = builder
            .body(bytes)
            .map_err(|_| "DESKTOP_INTERNAL_REQUEST_INVALID".to_string())?;
        self.proxy(request)
    }

    pub fn handle(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        if request.method() == "OPTIONS" {
            return cors_response(StatusCode::NO_CONTENT, Vec::new(), None);
        }

        let path = request.uri().path();
        if !route_allowed(request.method().as_str(), path) {
            return json_error(StatusCode::FORBIDDEN, "DESKTOP_ROUTE_NOT_ALLOWED");
        }

        if request.body().len() > MAX_REQUEST_BYTES {
            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "DESKTOP_REQUEST_TOO_LARGE");
        }

        self.wait_until_started();
        match self.proxy(request) {
            Ok(response) => response,
            Err(error) => json_error(
                StatusCode::BAD_GATEWAY,
                &format!("DESKTOP_RUNTIME_PROXY_FAILED:{error}"),
            ),
        }
    }

    fn proxy(&self, mut request: Request<Vec<u8>>) -> Result<Response<Vec<u8>>, String> {
        let path = request.uri().path().to_string();
        let method = request.method().as_str().to_string();
        let provider_credential_input =
            provider_credential_from_request(
                &method,
                &path,
                request.body(),
            )?;
        let account_oauth_credential_input =
            account_oauth_credential_from_request(
                &method,
                &path,
                request.body(),
            )?;
        let completes_managed_password_setup =
            managed_password_setup_from_request(
                &method,
                &path,
                request.body(),
            )?;
        let (
            address,
            bootstrap_token,
            session_token,
            service_token,
            managed_password,
        ) = {
            let state = self
                .state
                .lock()
                .map_err(|_| "DESKTOP_STATE_POISONED".to_string())?;
            (
                state
                    .address
                    .ok_or_else(|| "DESKTOP_RUNTIME_NOT_READY".to_string())?,
                state.bootstrap_token.clone(),
                state.session_token.clone(),
                state.service_token.clone(),
                state.managed_password.clone(),
            )
        };

        if let Some(secret) = managed_password.as_ref() {
            inject_managed_password(
                &path,
                &mut request,
                secret,
            )?;
        }

        let authenticated = requires_session(&path);
        let bearer = if authenticated {
            session_token.as_deref()
        } else {
            None
        };
        let service_bearer =
            if path.starts_with("/api/support/") {
                service_token.as_deref()
            } else {
                None
            };

        let mut proxied = raw_http_request(
            address,
            &bootstrap_token,
            bearer,
            service_bearer,
            &request,
        )?;

        let status = proxied.status;
        if status == StatusCode::UNAUTHORIZED {
            if path.starts_with("/api/support/") {
                self.clear_service_session();
            } else if unauthorized_ends_session(&proxied.body) {
                self.clear_session();
            }
        }
        if (
            completes_managed_password_setup
                && status.is_success()
        ) {
            self.clear_managed_identity_secret()?;
        }

        if (
            path == "/api/admin/support/challenge"
                && status.is_success()
        ) {
            proxied.body =
                sign_support_challenge_response(
                    &proxied.body
                )?;
        }

        if (
            path == "/api/admin/support/activate"
                && status.is_success()
        ) {
            if let Some((token, sanitized)) =
                extract_and_strip_service_token(
                    &proxied.body
                )?
            {
                self.replace_service_session(token);
                proxied.body = sanitized;
            } else {
                self.clear_service_session();
                return Err(
                    "DESKTOP_SERVICE_TOKEN_MISSING"
                        .to_string()
                );
            }
        }

        if session_producing_route(&path) && status.is_success() {
            if let Some((token, sanitized)) = extract_and_strip_session_token(&proxied.body)? {
                self.replace_session(token);
                proxied.body = sanitized;
                // The runtime seeds the first admin account itself, so the
                // managed-identity startup path no longer runs and was the only
                // caller that pushed keyring-stored provider keys back into the
                // in-memory runtime. Restore them on every authenticated
                // session instead. Best effort: a keyring failure must not
                // break login, the user can re-enter the key.
                let _ = self.restore_provider_credentials();
            } else {
                self.clear_session();
                return Err("DESKTOP_SESSION_TOKEN_MISSING".to_string());
            }
        }

        if path == "/api/auth/logout" || path == "/api/auth/lock" {
            self.clear_session();
        }
        if path == "/api/support/logout" {
            self.clear_service_session();
        }

        if status.is_success() {
            if let Some(operation) =
                account_oauth_credential_input
            {
                match operation {
                    ProviderCredentialOperation::Set {
                        mut api_key,
                        persist,
                    } => {
                        let result =
                            if persist {
                                self.persist_account_oauth_credential(
                                    &api_key,
                                )
                            } else {
                                self.delete_account_oauth_credential()
                            };
                        unsafe_zero_string(&mut api_key);
                        result?;
                    }
                    ProviderCredentialOperation::Delete => {
                        self.delete_account_oauth_credential()?;
                    }
                }
            }

            if let Some((provider, operation)) =
                provider_credential_input
            {
                match operation {
                    ProviderCredentialOperation::Set {
                        mut api_key,
                        persist,
                    } => {
                        let result =
                            if persist {
                                self.persist_provider_credential(
                                    &provider,
                                    &api_key,
                                )
                            } else {
                                self.delete_provider_credential(
                                    &provider
                                )
                            };
                        unsafe_zero_string(&mut api_key);
                        result?;
                    }
                    ProviderCredentialOperation::Delete => {
                        self.delete_provider_credential(
                            &provider
                        )?;
                    }
                }
            }
        }

        Ok(build_response(proxied))
    }

    fn replace_session(&self, token: String) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut previous) = state.session_token.take() {
                unsafe_zero_string(&mut previous);
            }
            state.session_token = Some(token);
        }
    }

    fn clear_session(&self) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut token) = state.session_token.take() {
                unsafe_zero_string(&mut token);
            }
        }
    }

    fn replace_service_session(&self, token: String) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut previous) =
                state.service_token.take()
            {
                unsafe_zero_string(&mut previous);
            }
            state.service_token = Some(token);
        }
    }

    fn clear_service_session(&self) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut token) =
                state.service_token.take()
            {
                unsafe_zero_string(&mut token);
            }
        }
    }

    fn clear_managed_identity_secret(&self) -> Result<(), String> {
        let entry = Entry::new(
            MANAGED_KEYRING_SERVICE,
            MANAGED_LOGIN,
        )
        .map_err(|error| format!(
            "DESKTOP_KEYRING_OPEN_FAILED:{error}"
        ))?;
        match entry.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => {}
            Err(error) => {
                return Err(format!(
                    "DESKTOP_KEYRING_DELETE_FAILED:{error}"
                ));
            }
        }

        let mut state = self
            .state
            .lock()
            .map_err(|_| "DESKTOP_STATE_POISONED".to_string())?;
        if let Some(mut password) =
            state.managed_password.take()
        {
            unsafe_zero_string(&mut password);
        }
        Ok(())
    }

    fn replace_managed_password(&self, password: String) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut previous) = state.managed_password.take() {
                unsafe_zero_string(&mut previous);
            }
            state.managed_password = Some(password);
        }
    }

    #[cfg(test)]
    fn has_session(&self) -> bool {
        self.state
            .lock()
            .map(|state| state.session_token.is_some())
            .unwrap_or(false)
    }
}

// Windows: sidecar uruchamia node jako własne dziecko, a Child::kill kończy tylko
// sidecar; node zostawał wtedy osierocony i blokował pliki instalacji (kopia
// zapasowa aktualizacji, deinstalacja). taskkill /T kończy całe drzewo.
fn kill_runtime_tree(child: &mut Child) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let pid = child.id().to_string();
        if let Ok(mut taskkill) = Command::new("taskkill.exe")
            .args(["/PID", &pid, "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            wait_at_most(&mut taskkill, Duration::from_secs(5));
        }
    }
    let _ = child.kill();
    wait_at_most(child, Duration::from_secs(5));
}

// Never without a limit: Windows does not end a process whose read from a disk that stopped
// answering is still pending, and the window's own thread waits here when the app closes. The
// app then stayed open and its update never started (user report 2026-12-23, 0.2.110).
fn wait_at_most(child: &mut Child, limit: Duration) -> bool {
    let deadline = std::time::Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(None) if std::time::Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            Ok(None) => return false,
            _ => return true,
        }
    }
}

impl Drop for RuntimeBridge {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            if let Some(mut token) = state.session_token.take() {
                unsafe_zero_string(&mut token);
            }
            if let Some(mut token) = state.service_token.take() {
                unsafe_zero_string(&mut token);
            }
            if let Some(mut password) = state.managed_password.take() {
                unsafe_zero_string(&mut password);
            }
            unsafe_zero_string(&mut state.bootstrap_token);
            if let Some(child) = state.child.as_mut() {
                kill_runtime_tree(child);
            }
        }
    }
}

enum ProviderCredentialOperation {
    Set {
        api_key: String,
        persist: bool,
    },
    Delete,
}

/// Body used when a credential already held in the OS keyring is pushed back
/// into the in-memory runtime. The `persistence` field is mandatory: an omitted
/// value means PROCESS_MEMORY, and the success path would then delete the very
/// entry being restored.
fn restore_credential_body(api_key: &str) -> Value {
    json!({
        "apiKey": api_key,
        "persistence": "OS_KEYRING"
    })
}

fn restore_account_oauth_body(token: &str) -> Value {
    json!({
        "token": token,
        "persistence": "OS_KEYRING"
    })
}

fn account_oauth_credential_from_request(
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<Option<ProviderCredentialOperation>, String> {
    if path !=
        "/api/admin/provider-accounts/anthropic/oauth-token"
    {
        return Ok(None);
    }
    if method == "DELETE" {
        return Ok(Some(
            ProviderCredentialOperation::Delete
        ));
    }
    if method != "PUT" {
        return Ok(None);
    }

    let value: Value =
        serde_json::from_slice(body)
            .map_err(|_|
                "DESKTOP_ACCOUNT_OAUTH_REQUEST_INVALID"
                    .to_string()
            )?;
    let mut token = value
        .get("token")
        .and_then(Value::as_str)
        .filter(|value| {
            !value.trim().is_empty()
                && value.len() <= 16_384
        })
        .ok_or_else(||
            "DESKTOP_ACCOUNT_OAUTH_REQUEST_INVALID"
                .to_string()
        )?
        .to_string();
    let persist = match value
        .get("persistence")
        .and_then(Value::as_str)
    {
        Some("OS_KEYRING") => true,
        Some("PROCESS_MEMORY") | None => false,
        _ => {
            unsafe_zero_string(&mut token);
            return Err(
                "DESKTOP_ACCOUNT_OAUTH_PERSISTENCE_INVALID"
                    .to_string()
            );
        }
    };

    Ok(Some(
        ProviderCredentialOperation::Set {
            api_key: token,
            persist,
        }
    ))
}

fn provider_credential_from_request(
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<Option<(String, ProviderCredentialOperation)>, String> {
    let prefix = "/api/admin/providers/";
    let suffix = "/credential";
    if !path.starts_with(prefix)
        || !path.ends_with(suffix)
    {
        return Ok(None);
    }
    let provider = &path[
        prefix.len()..
        path.len() - suffix.len()
    ];
    if !matches!(
        provider,
        "openai" | "anthropic" | "xai" | "google" | "deepseek"
    ) {
        return Err(
            "DESKTOP_PROVIDER_INVALID".to_string()
        );
    }

    if method == "DELETE" {
        return Ok(Some((
            provider.to_string(),
            ProviderCredentialOperation::Delete,
        )));
    }
    if method != "PUT" {
        return Ok(None);
    }

    let value: Value = serde_json::from_slice(body)
        .map_err(|_|
            "DESKTOP_PROVIDER_CREDENTIAL_REQUEST_INVALID"
                .to_string()
        )?;
    let mut api_key = value
        .get("apiKey")
        .and_then(Value::as_str)
        .filter(|value| {
            !value.trim().is_empty()
                && value.len() <= 16_384
        })
        .ok_or_else(||
            "DESKTOP_PROVIDER_CREDENTIAL_REQUEST_INVALID"
                .to_string()
        )?
        .to_string();

    let persist = match value
        .get("persistence")
        .and_then(Value::as_str)
    {
        Some("OS_KEYRING") => true,
        Some("PROCESS_MEMORY") | None => false,
        _ => {
            unsafe_zero_string(&mut api_key);
            return Err(
                "DESKTOP_PROVIDER_CREDENTIAL_PERSISTENCE_INVALID"
                    .to_string()
            );
        }
    };

    Ok(Some((
        provider.to_string(),
        ProviderCredentialOperation::Set {
            api_key,
            persist,
        },
    )))
}

struct SupportIdentity {
    installation_id: String,
    public_key: String,
}

fn load_or_create_support_identity(
) -> Result<SupportIdentity, String> {
    let installation_entry = Entry::new(
        SUPPORT_KEYRING_SERVICE,
        SUPPORT_INSTALLATION_ACCOUNT,
    )
    .map_err(|error| format!(
        "DESKTOP_SUPPORT_KEYRING_OPEN_FAILED:{error}"
    ))?;
    let signing_entry = Entry::new(
        SUPPORT_KEYRING_SERVICE,
        SUPPORT_SIGNING_KEY_ACCOUNT,
    )
    .map_err(|error| format!(
        "DESKTOP_SUPPORT_KEYRING_OPEN_FAILED:{error}"
    ))?;

    let installation_id =
        match installation_entry.get_password() {
            Ok(value)
                if value.starts_with("install_")
                    && value.len() == 40 =>
            {
                value
            }
            Ok(_) => {
                return Err(
                    "DESKTOP_SUPPORT_INSTALLATION_ID_INVALID"
                        .to_string()
                );
            }
            Err(KeyringError::NoEntry) => {
                let mut bytes = [0_u8; 16];
                random_fill(&mut bytes)
                    .map_err(|error| format!(
                        "DESKTOP_RANDOM_FAILED:{error}"
                    ))?;
                let value = format!(
                    "install_{}",
                    bytes
                        .iter()
                        .map(|byte| format!("{byte:02x}"))
                        .collect::<String>()
                );
                bytes.fill(0);
                installation_entry
                    .set_password(&value)
                    .map_err(|error| format!(
                        "DESKTOP_SUPPORT_KEYRING_WRITE_FAILED:{error}"
                    ))?;
                value
            }
            Err(error) => {
                return Err(format!(
                    "DESKTOP_SUPPORT_KEYRING_READ_FAILED:{error}"
                ));
            }
        };

    let signing_key =
        match signing_entry.get_password() {
            Ok(mut encoded) => {
                let mut decoded =
                    URL_SAFE_NO_PAD
                        .decode(encoded.as_bytes())
                        .map_err(|_|
                            "DESKTOP_SUPPORT_SIGNING_KEY_INVALID"
                                .to_string()
                        )?;
                unsafe_zero_string(&mut encoded);
                if decoded.len() != 32 {
                    decoded.fill(0);
                    return Err(
                        "DESKTOP_SUPPORT_SIGNING_KEY_INVALID"
                            .to_string()
                    );
                }
                let mut seed = [0_u8; 32];
                seed.copy_from_slice(&decoded);
                decoded.fill(0);
                let key =
                    SigningKey::from_bytes(&seed);
                seed.fill(0);
                key
            }
            Err(KeyringError::NoEntry) => {
                let mut seed = [0_u8; 32];
                random_fill(&mut seed)
                    .map_err(|error| format!(
                        "DESKTOP_RANDOM_FAILED:{error}"
                    ))?;
                let mut encoded =
                    URL_SAFE_NO_PAD.encode(seed);
                signing_entry
                    .set_password(&encoded)
                    .map_err(|error| format!(
                        "DESKTOP_SUPPORT_KEYRING_WRITE_FAILED:{error}"
                    ))?;
                unsafe_zero_string(
                    &mut encoded
                );
                let key =
                    SigningKey::from_bytes(&seed);
                seed.fill(0);
                key
            }
            Err(error) => {
                return Err(format!(
                    "DESKTOP_SUPPORT_KEYRING_READ_FAILED:{error}"
                ));
            }
        };

    let public_key = format!(
        "ed25519:{}",
        URL_SAFE_NO_PAD.encode(
            signing_key
                .verifying_key()
                .to_bytes()
        )
    );
    Ok(SupportIdentity {
        installation_id,
        public_key,
    })
}

fn load_support_signing_key(
) -> Result<SigningKey, String> {
    let entry = Entry::new(
        SUPPORT_KEYRING_SERVICE,
        SUPPORT_SIGNING_KEY_ACCOUNT,
    )
    .map_err(|error| format!(
        "DESKTOP_SUPPORT_KEYRING_OPEN_FAILED:{error}"
    ))?;
    let mut encoded = entry
        .get_password()
        .map_err(|error| format!(
            "DESKTOP_SUPPORT_KEYRING_READ_FAILED:{error}"
        ))?;
    let mut decoded =
        URL_SAFE_NO_PAD
            .decode(encoded.as_bytes())
            .map_err(|_|
                "DESKTOP_SUPPORT_SIGNING_KEY_INVALID"
                    .to_string()
            )?;
    unsafe_zero_string(&mut encoded);
    if decoded.len() != 32 {
        decoded.fill(0);
        return Err(
            "DESKTOP_SUPPORT_SIGNING_KEY_INVALID"
                .to_string()
        );
    }
    let mut seed = [0_u8; 32];
    seed.copy_from_slice(&decoded);
    decoded.fill(0);
    let key =
        SigningKey::from_bytes(&seed);
    seed.fill(0);
    Ok(key)
}

fn sign_support_challenge_response(
    body: &[u8],
) -> Result<Vec<u8>, String> {
    let mut value: Value =
        serde_json::from_slice(body)
            .map_err(|_|
                "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                    .to_string()
            )?;
    let object = value
        .as_object_mut()
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;

    let installation_id = object
        .get("installationId")
        .and_then(Value::as_str)
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;
    let challenge_public_key = object
        .get("challengePublicKey")
        .and_then(Value::as_str)
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;
    let nonce = object
        .get("nonce")
        .and_then(Value::as_str)
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;
    let issued_at = object
        .get("issuedAt")
        .and_then(Value::as_str)
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;
    let expires_at = object
        .get("expiresAt")
        .and_then(Value::as_str)
        .ok_or_else(||
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )?;

    let canonical = format!(
        "{installation_id}\n{challenge_public_key}\n{nonce}\n{issued_at}\n{expires_at}"
    );
    let signing_key =
        load_support_signing_key()?;
    let signature =
        signing_key.sign(
            canonical.as_bytes()
        );
    object.insert(
        "challengeSignature".to_string(),
        Value::String(
            URL_SAFE_NO_PAD.encode(
                signature.to_bytes()
            )
        ),
    );
    object.insert(
        "challengeProofAlgorithm".to_string(),
        Value::String(
            "Ed25519".to_string()
        ),
    );
    serde_json::to_vec(&value)
        .map_err(|_|
            "DESKTOP_SUPPORT_CHALLENGE_INVALID"
                .to_string()
        )
}

fn random_secret() -> Result<String, String> {
    let mut bytes = [0_u8; 48];
    random_fill(&mut bytes)
        .map_err(|error| format!("DESKTOP_RANDOM_FAILED:{error}"))?;
    let secret = bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    bytes.fill(0);
    Ok(secret)
}

fn managed_password_setup_from_request(
    method: &str,
    path: &str,
    body: &[u8],
) -> Result<bool, String> {
    if method != "POST"
        || path != "/api/auth/password"
    {
        return Ok(false);
    }
    let value: Value = serde_json::from_slice(body)
        .map_err(|_| "DESKTOP_MANAGED_REQUEST_INVALID".to_string())?;
    let object = value
        .as_object()
        .ok_or_else(|| "DESKTOP_MANAGED_REQUEST_INVALID".to_string())?;
    Ok(
        object
            .get("currentPassword")
            .and_then(Value::as_str)
            == Some(NATIVE_REAUTH_SENTINEL)
    )
}

fn inject_managed_password(
    path: &str,
    request: &mut Request<Vec<u8>>,
    managed_password: &str,
) -> Result<(), String> {
    if path != "/api/auth/login"
        && path != "/api/deanonymization/reauthorize"
        && path != "/api/auth/password"
    {
        return Ok(());
    }
    let mut value: Value = serde_json::from_slice(request.body())
        .map_err(|_| "DESKTOP_MANAGED_REQUEST_INVALID".to_string())?;
    let object = value
        .as_object_mut()
        .ok_or_else(|| "DESKTOP_MANAGED_REQUEST_INVALID".to_string())?;
    let field = if path == "/api/auth/password" {
        "currentPassword"
    } else {
        "password"
    };
    let password = object
        .get(field)
        .and_then(Value::as_str)
        .unwrap_or("");

    let allowed = if path == "/api/auth/login" {
        object
            .get("loginName")
            .and_then(Value::as_str)
            == Some(MANAGED_LOGIN)
            && password == NATIVE_LOGIN_SENTINEL
    } else {
        password == NATIVE_REAUTH_SENTINEL
    };

    if !allowed {
        return Ok(());
    }

    object.insert(
        field.to_string(),
        Value::String(managed_password.to_string()),
    );
    *request.body_mut() = serde_json::to_vec(&value)
        .map_err(|_| "DESKTOP_MANAGED_REQUEST_INVALID".to_string())?;
    Ok(())
}

/// The runtime's error log: ~/Library/Logs/LexMachina on macOS, the application data
/// directory elsewhere. Rewritten at each start.
pub fn runtime_log_path() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let dir = PathBuf::from(env::var_os("HOME")?).join("Library").join("Logs").join("LexMachina");
    #[cfg(not(target_os = "macos"))]
    let dir = match env::var_os("LOCALAPPDATA") {
        Some(local) => PathBuf::from(local).join("LexMachina").join("logs"),
        None => PathBuf::from(env::var_os("HOME")?).join(".lex-machina").join("logs"),
    };
    Some(dir.join("runtime.log"))
}

fn runtime_log_file() -> Option<fs::File> {
    let path = runtime_log_path()?;
    fs::create_dir_all(path.parent()?).ok()?;
    fs::File::create(path).ok()
}

fn runtime_executable_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "lex-runtime-sidecar.exe"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "lex-runtime-sidecar"
    }
}

fn parse_loopback_address(raw: &str) -> Result<SocketAddr, String> {
    let address: SocketAddr = raw
        .parse()
        .map_err(|_| "DESKTOP_RUNTIME_ADDR_INVALID".to_string())?;
    if !address.ip().is_loopback() {
        return Err("DESKTOP_RUNTIME_ADDR_NOT_LOOPBACK".to_string());
    }
    Ok(address)
}

fn runtime_address_from_line(line: &str) -> Option<SocketAddr> {
    let marker = "http://";
    let start = line.find(marker)? + marker.len();
    let raw = line[start..].trim();
    parse_loopback_address(raw).ok()
}

/// 401 po błędnym haśle przy ponownym potwierdzeniu (zmiana hasła, kod odzyskiwania,
/// ponowna autoryzacja odanonimizowania) nie kończy ważnej sesji: wylogowanie po literówce
/// zostawiało sesję w runtime aktywną. Sesja jest czyszczona przy każdym innym 401.
fn unauthorized_ends_session(body: &[u8]) -> bool {
    let code = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| value.get("error").and_then(Value::as_str).map(str::to_owned));
    !matches!(
        code.as_deref(),
        Some("INVALID_CREDENTIALS" | "INVALID_RECOVERY_CREDENTIALS")
    )
}

fn requires_session(path: &str) -> bool {
    // Ramka widgetu nie dostaje tokenu sesji: widget nie działa w imieniu użytkownika.
    if path.starts_with("/api/support/") || is_widget_frame_route(path) {
        return false;
    }
    !matches!(
        path,
        "/health"
            | "/api/auth/status"
            | "/api/auth/bootstrap"
            | "/api/auth/bootstrap-managed"
            | "/api/auth/login"
            | "/api/auth/recover"
            | "/api/auth/author-recovery/request"
            | "/api/auth/author-recovery/reset"
    )
}

fn session_producing_route(path: &str) -> bool {
    matches!(
        path,
        "/api/auth/bootstrap"
            | "/api/auth/bootstrap-managed"
            | "/api/auth/login"
            | "/api/auth/recover"
            | "/api/auth/author-recovery/reset"
            | "/api/auth/password"
    )
}

/// /api/cases/{caseId}/team-assignments/{groupId}
fn is_case_team_assignment_route(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    parts.len() == 6
        && parts[1] == "api"
        && parts[2] == "cases"
        && !parts[3].is_empty()
        && parts[4] == "team-assignments"
        && !parts[5].is_empty()
}

fn route_allowed(method: &str, path: &str) -> bool {
    match path {
        "/health" => method == "GET",
        "/api/auth/status" | "/api/auth/me" => method == "GET",
        "/api/auth/me/profile" => method == "PATCH",
        "/api/auth/author-recovery" => matches!(method, "GET" | "PUT"),
        "/api/usage/me" | "/api/usage/estimate" => method == "GET",
        "/api/auth/bootstrap"
        | "/api/auth/login"
        | "/api/auth/recover"
        | "/api/auth/author-recovery/request"
        | "/api/auth/author-recovery/reset"
        | "/api/auth/password"
        | "/api/auth/recovery-code"
        | "/api/auth/lock"
        | "/api/auth/activity"
        | "/api/auth/logout"
        | "/api/deanonymization/reauthorize"
        | "/api/deanonymization/finalize"
        | "/api/deanonymization/preview"
        | "/api/privacy/name-forms"
        | "/api/sessions/execute"
        | "/api/sessions/document-fit"
        | "/api/downloads/save"
        | "/api/downloads/save-as"
        | "/api/routes/validate" => method == "POST",
        "/api/cases"
        | "/api/skills"
        | "/api/providers"
        | "/api/provider-accounts"
        | "/api/routes"
        | "/api/update/status"
        | "/api/update/progress"
        | "/api/local-models"
        | "/api/local-models/update/status"
        | "/api/local-models/vision-ocr"
        | "/api/local-models/transcription"
        | "/api/local-models/ocr-acceleration"
        | "/api/diagnostics/chat-turns"
        | "/api/courts/wokanda"
        | "/api/local-models/transcription-acceleration"
        | "/api/skills/update/status"
        | "/api/guide/state"
        | "/api/schedule/upcoming" => {
            method == "GET"
                || (path == "/api/cases" && method == "POST")
        }
        "/api/skills/channel/status" => method == "GET",
        "/api/skills/channel/refresh" => method == "POST",
        // Automatyczna aktualizacja skilli: stan, włączenie, sprawdzenie teraz (administrator).
        "/api/skills/auto-update" => method == "GET" || method == "PUT",
        "/api/skills/auto-update/run" => method == "POST",
        // Wokandy of the common courts: re-checked from this computer (administrator).
        "/api/courts/wokanda/recheck" => method == "POST",
        // A court's browser verification passed by the user in the court's window (as for sn.pl).
        "/api/courts/wokanda/session/probe" | "/api/courts/wokanda/session/server-attempt" => method == "POST",
        // A law source behind a bot check passed by the user in the source's window (as for sn.pl).
        "/api/law-sources/session/probe" | "/api/law-sources/session/server-attempt" => method == "POST",
        // RPO, Rzecznik Finansowy: the system browser's check window opened and its session taken ("Gotowe").
        "/api/law-sources/check-window/open" | "/api/law-sources/check-window/confirm" => method == "POST",
        "/api/update/download"
        | "/api/local-models/provision"
        | "/api/local-models/repair"
        | "/api/local-models/remove"
        | "/api/local-models/start"
        | "/api/local-models/stop"
        | "/api/local-models/update/apply"
        | "/api/local-models/vision-ocr/install"
        | "/api/local-models/vision-ocr/remove"
        | "/api/local-models/transcription/install"
        | "/api/local-models/transcription/remove"
        | "/api/local-models/transcription/speakers"
        | "/api/local-models/ocr-acceleration/install"
        | "/api/local-models/ocr-acceleration/measure"
        | "/api/local-models/ocr-acceleration/remove"
        | "/api/local-models/transcription-acceleration/install"
        | "/api/local-models/transcription-acceleration/measure"
        | "/api/local-models/transcription-acceleration/remove"
        | "/api/skills/update/apply"
        | "/api/guide/initialize"
        | "/api/guide/transition" => method == "POST",
        "/api/firm-knowledge" | "/api/shared/templates" => {
            method == "GET" || method == "POST"
        }
        // Rodzaj wzoru kancelarii i wzór domyślny dla rodzaju (administrator).
        _ if path.starts_with("/api/shared/templates/template_") && path.ends_with("/role") => {
            let id = &path["/api/shared/templates/".len()..path.len() - "/role".len()];
            method == "PUT"
                && id.len() == "template_".len() + 32
                && id["template_".len()..].bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }
        _ if path.starts_with("/api/admin/users") => {
            matches!(method, "GET" | "POST" | "PATCH" | "DELETE")
        }
        "/api/admin/case-access" => method == "GET",
        // Miernik jakości (Ustawienia -> Konserwacja, tylko administrator).
        "/api/admin/quality-benchmark" => matches!(method, "GET" | "POST"),
        "/api/admin/quality-benchmark/cancel" => method == "POST",
        _ if path.starts_with("/api/admin/quality-benchmark/reports/") => method == "GET",
        // Deduplikacja bazy wiedzy prawnej (Ustawienia -> Konserwacja, tylko administrator).
        "/api/admin/dedup/case-law" | "/api/admin/dedup/law" => method == "GET",
        "/api/admin/dedup/case-law/inspect"
        | "/api/admin/dedup/case-law/cancel"
        | "/api/admin/dedup/case-law/apply"
        | "/api/admin/dedup/law/inspect"
        | "/api/admin/dedup/law/cancel"
        | "/api/admin/dedup/law/apply" => method == "POST",
        "/api/core-law/status" => method == "GET",
        "/api/core-law/check"
        | "/api/core-law/apply"
        | "/api/core-law/acts"
        | "/api/core-law/acts/lookup"
        | "/api/core-law/acts/remove"
        | "/api/core-law/provision-preview"
        | "/api/case-law/preview"
        | "/api/case-law/copy"
        | "/api/case-law/resolve"
        | "/api/case-law/library/remove"
        | "/api/case-law/sync/run"
        | "/api/case-law/import"
        | "/api/case-law/export-to-file"
        | "/api/case-law/build"
        | "/api/case-law/reset" => method == "POST",
        "/api/case-law/server/documents" | "/api/case-law/export" => method == "GET",
        "/api/case-law/library" | "/api/letter-sender" => matches!(method, "GET" | "PUT"),
        "/api/letter-sender/logo" | "/api/letter-sender/signature" => {
            matches!(method, "PUT" | "DELETE")
        }
        // Klient konta Google (Antigravity CLI albo Gemini CLI): odczyt i wybór w Ustawieniach.
        "/api/provider-accounts/google/client" => matches!(method, "GET" | "PUT"),
        "/api/core-law/settings" | "/api/core-law/history" => method == "PUT",
        // Model zapasowy routingu dziedzin (Ustawienia; lex-web api.ts).
        "/api/settings/domain-fallback" => matches!(method, "GET" | "PUT"),
        // Tryb offline modelu lokalnego (bez źródeł zewnętrznych).
        "/api/settings/local-offline" => matches!(method, "GET" | "PUT"),
        // Wyszukiwarka internetowa: adres SearXNG i test porównawczy (zmiana tylko administrator — runtime).
        "/api/settings/web-search" => matches!(method, "GET" | "PUT"),
        "/api/settings/web-search/test" => method == "POST",
        // Lokalna instancja SearXNG (pliki, uruchomienie w Docker/Podman; tylko administrator — runtime).
        "/api/settings/web-search/searxng-local" => method == "POST",
        "/api/settings/web-search/browser" => method == "GET" || method == "POST",
        // Jurysdykcja (pakiet prawa krajowego; odczyt dla użytkownika, zmiana tylko administrator — runtime).
        "/api/settings/jurisdiction" => matches!(method, "GET" | "PUT"),
        "/api/settings/legal-sources/legi" => method == "GET",
        "/api/settings/legal-sources/legi/build" => method == "POST",
        // Dziennik nieprawidłowości (Ustawienia -> Konserwacja, tylko administrator).
        "/api/diagnostics/anomalies" => matches!(method, "GET" | "DELETE"),
        "/api/diagnostics/anomalies/export" => method == "GET",
        "/api/admin/provider-accounts/anthropic/oauth-token" => {
            matches!(method, "PUT" | "DELETE")
        }
        _ if path.starts_with("/api/admin/providers/") => {
            matches!(method, "GET" | "PUT" | "DELETE")
        }
        _ if path.starts_with("/api/provider-accounts/")
            && (path.ends_with("/login")
                || path.ends_with("/logout")
                || path.ends_with("/uninstall")) =>
        {
            method == "POST"
        }
        _ if path.starts_with("/api/provider-accounts/")
            && path.ends_with("/provision") =>
        {
            matches!(method, "GET" | "POST")
        }
        _ if path.starts_with("/api/admin/support") => {
            matches!(method, "GET" | "POST")
        }
        _ if path.starts_with("/api/support/") => {
            matches!(method, "GET" | "POST")
        }
        // Where the local RAG lives (Settings, administrator): read, move or point, cancel a move.
        "/api/rag-location" => matches!(method, "GET" | "PUT"),
        "/api/rag-location/pending/caseLaw" | "/api/rag-location/pending/coreLaw" => method == "DELETE",
        // Choosing the new place of the RAG: directories listed by the runtime (no system dialog).
        "/api/rag-location/browse" => method == "POST",
        // Kopia zapasowa danych kancelarii: folder i hasło, kopia teraz, odtworzenie przy następnym uruchomieniu.
        "/api/backup" => matches!(method, "GET" | "PUT"),
        "/api/backup/run" | "/api/backup/files" => method == "POST",
        "/api/backup/restore" => matches!(method, "POST" | "DELETE"),
        // Deleting the old directory after a copy, once checked against the place in use.
        "/api/rag-location/remove-old" => method == "POST",
        "/api/case-law/semantic" => method == "GET",
        // Pages read by the open window of a source behind a check (RPO, Rzecznik Finansowy).
        "/api/case-law/published" => matches!(method, "GET" | "POST"),
        "/api/case-law/window-pages" => method == "GET",
        _ if path.starts_with("/api/case-law/window-pages/")
            && path["/api/case-law/window-pages/".len()..].bytes().all(|byte| byte.is_ascii_alphanumeric())
            && path.len() > "/api/case-law/window-pages/".len() => method == "POST",
        "/api/case-law/semantic/enable" => method == "POST",
        "/api/case-law/semantic/reset" => method == "POST",
        "/api/case-law/semantic/scope" => method == "PUT",
        "/api/developer/bielik-training" => method == "GET",
        // Routing spraw: patterns or the local model (Bielik), and its measure on the corpus.
        "/api/developer/routing" => method == "GET" || method == "PUT",
        "/api/developer/routing/benchmark" => method == "POST",
        "/api/developer/bielik-training/check"
        | "/api/developer/bielik-training/start"
        | "/api/developer/bielik-training/cancel"
        | "/api/developer/bielik-training/prepare"
        | "/api/developer/bielik-training/prepare/cancel"
        | "/api/developer/bielik-training/export"
        | "/api/developer/bielik-training/resume"
        | "/api/developer/bielik-training/install-local"
        | "/api/developer/bielik-training/weights/remove"
        | "/api/developer/bielik-training/hf-token/forget"
        | "/api/developer/bielik-training/old-runs/remove"
        | "/api/developer/bielik-training/temporary/remove"
        // What the model learned, saved to and loaded from a package (bielik-knowledge.ts).
        | "/api/developer/bielik-training/knowledge/export"
        | "/api/developer/bielik-training/knowledge/inspect"
        | "/api/developer/bielik-training/knowledge/import" => method == "POST",
        "/api/developer/bielik-training/weights" => method == "GET",
        "/api/developer/bielik-training/old-runs" => method == "GET",
        "/api/developer/bielik-training/temporary" => method == "GET",
        // Bielik routing of matters and skills: measurement (developer) and the choice (Settings).
        "/api/developer/bielik-routing" => method == "GET",
        "/api/developer/bielik-routing/evaluate" | "/api/developer/bielik-routing/cancel" => method == "POST",
        "/api/settings/skill-routing" => matches!(method, "GET" | "PUT"),
        // Looking for newer Bielik instances published by SpeakLeash.
        "/api/local-models/bielik/check" => method == "POST",
        // Case teams (groups assigned to a case): list for all, change by the case owner.
        "/api/case-team-assignments" => method == "GET",
        _ if is_case_team_assignment_route(path) => matches!(method, "PUT" | "DELETE"),
        _ if path.starts_with("/api/cases/") => {
            matches!(method, "GET" | "POST" | "PATCH" | "DELETE")
        }
        // Groups of users to share a case with (administrator manages, everyone lists).
        "/api/user-groups" => matches!(method, "GET" | "POST"),
        // The usage of one matter: exactly one segment with the matter's id.
        _ if path.starts_with("/api/usage/case/") => {
            method == "GET"
                && path.strip_prefix("/api/usage/case/").is_some_and(|id| {
                    !id.is_empty()
                        && id
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
                })
        }
        _ if path.starts_with("/api/user-groups/") => matches!(method, "PATCH" | "DELETE"),
        _ if path.starts_with("/api/documents/") => {
            matches!(method, "GET" | "POST")
        }
        _ if path.starts_with("/api/models/") => method == "GET",
        _ if is_execution_progress_route(path) => method == "GET",
        _ if is_execution_cancel_route(path) => method == "POST",
        _ if path.starts_with("/api/sensitive-download/") => method == "GET",
        _ if is_mcp_route(method, path) => true,
        _ if is_invoice_route(method, path) => true,
        "/api/widgets" => method == "POST",
        _ if is_widget_frame_route(path) => method == "GET",
        // Ustawienia -> Integracje: konto Google (Gmail, Dysk) tylko do odczytu.
        "/api/google/workspace/status"
        | "/api/google/gmail/threads"
        | "/api/google/drive/files" => method == "GET",
        // OneDrive and SharePoint (Microsoft Graph), read-only.
        "/api/microsoft/status" | "/api/microsoft/files" => method == "GET",
        "/api/microsoft/connect"
        | "/api/microsoft/connect/result"
        | "/api/microsoft/disconnect" => method == "POST",
        "/api/google/workspace/connect"
        | "/api/google/workspace/connect/result"
        | "/api/google/workspace/disconnect" => method == "POST",
        _ => false,
    }
}

// Ramka widgetu: adres-klucz /api/widgets/frame/<32 znaki hex>, bez sesji użytkownika.
fn is_widget_frame_route(path: &str) -> bool {
    path.strip_prefix("/api/widgets/frame/")
        .map(|id| id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .unwrap_or(false)
}

// Karta Faktury i Ustawienia → Faktury i KSeF: tylko te trasy i metody.
fn is_invoice_route(method: &str, path: &str) -> bool {
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    let invoice_id = |id: &str| {
        id.len() == 36
            && id.starts_with("inv_")
            && id[4..].bytes().all(|b| b.is_ascii_hexdigit())
    };
    match segments.as_slice() {
        ["api", "invoices"] => matches!(method, "GET" | "POST"),
        ["api", "invoices", "settings"]
        | ["api", "invoices", "legal-basis"]
        | ["api", "invoices", "requirements"]
        | ["api", "invoices", "next-number"] => method == "GET",
        ["api", "invoices", "templates"] => matches!(method, "GET" | "POST"),
        ["api", "invoices", "templates", id] => {
            matches!(method, "PUT" | "DELETE")
                && id.len() == 36
                && id.starts_with("tpl_")
                && id[4..].bytes().all(|b| b.is_ascii_hexdigit())
        }
        ["api", "invoices", "settings", "ksef-token" | "logo"] => {
            matches!(method, "PUT" | "DELETE")
        }
        ["api", "invoices", "settings", "ksef-environment" | "seller" | "defaults" | "numbering"] => {
            method == "PUT"
        }
        ["api", "invoices", id] => {
            matches!(method, "GET" | "PUT" | "DELETE") && invoice_id(id)
        }
        ["api", "invoices", id, "issue" | "duplicate"] => method == "POST" && invoice_id(id),
        ["api", "invoices", id, "pdf"] => method == "GET" && invoice_id(id),
        _ => false,
    }
}

// Konektory MCP (Ustawienia) i karta Wyszukiwanie: tylko te trasy i metody.
fn is_mcp_route(method: &str, path: &str) -> bool {
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    let server_id = |id: &str| {
        (1..=16).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase())
    };
    match segments.as_slice() {
        ["api", "admin", "mcp-connectors"] => method == "GET",
        ["api", "admin", "mcp-connectors", "ceidg", "key"] => {
            matches!(method, "PUT" | "DELETE")
        }
        ["api", "admin", "mcp-connectors", id, "install" | "uninstall" | "check"] => {
            method == "POST" && server_id(id)
        }
        ["api", "mcp-search", "sources"] => method == "GET",
        ["api", "mcp-search", "sources", id, "tools"] => method == "GET" && server_id(id),
        ["api", "mcp-search", "query"] => method == "POST",
        // Podgląd strony źródła (runtime pobiera tylko z oficjalnych domen).
        ["api", "mcp-search", "source-preview"] => method == "POST",
        // Sesja sn.pl z weryfikacji (captcha) wykonanej przez użytkownika w oknie sn.pl.
        ["api", "mcp-search", "sn-session"] => matches!(method, "PUT" | "DELETE"),
        // Auto-„Gotowe”: sonda snproxy z ciasteczek okna sn.pl (gdy przeszło — zapisuje sesję).
        ["api", "mcp-search", "sn-session", "probe"] => method == "POST",
        // Weryfikacja sn.pl przez serwer (tryb serwerowy; w aplikacji na komputerze też dozwolona).
        ["api", "mcp-search", "sn-session", "server-attempt"] => method == "POST",
        _ => false,
    }
}

struct ProxiedResponse {
    status: StatusCode,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

fn is_execution_progress_route(path: &str) -> bool {
    match path.strip_prefix("/api/sessions/progress/") {
        Some(id) => {
            (16..=64).contains(&id.len())
                && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        }
        None => false,
    }
}

// "Zatrzymaj": the same execution id shape as the progress route.
fn is_execution_cancel_route(path: &str) -> bool {
    match path.strip_prefix("/api/sessions/cancel/") {
        Some(id) => {
            (16..=64).contains(&id.len())
                && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        }
        None => false,
    }
}

fn is_document_processing_route(path: &str) -> bool {
    if matches!(path, "/api/documents/review" | "/api/documents/ingest") {
        return true;
    }
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    match segments.as_slice() {
        // detect: the local text model (Bielik) checks personal data page by page.
        // correct: the vision model; all of them wait for the document work before them.
        ["api", "documents", document_id, "finalize" | "detect" | "correct"] => !document_id.is_empty(),
        ["api", "documents", document_id, "pages", page, "text"] => {
            !document_id.is_empty() && !page.is_empty()
        }
        ["api", "cases", case_id, "files", upload_id, "process"] => {
            !case_id.is_empty() && !upload_id.is_empty()
        }
        ["api", "cases", case_id, "files", upload_id, "members", file_id, "process"] => {
            !case_id.is_empty() && !upload_id.is_empty() && !file_id.is_empty()
        }
        _ => false,
    }
}

// Generowanie pisma to pełna sesja modelu (router, weryfikacja, AST) — lokalny model
// potrzebuje na nią tyle samo czasu co /api/sessions/execute, nie domyślnych 120 s.
fn is_document_generation_route(path: &str) -> bool {
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    matches!(
        segments.as_slice(),
        ["api", "cases", case_id, "artifacts", "generate"] if !case_id.is_empty()
    )
}

fn proxy_read_timeout(request: &Request<Vec<u8>>) -> Duration {
    let method = request.method().as_str();
    let path = request.uri().path();

    if method == "POST" && path == "/api/update/download" {
        return Duration::from_secs(35 * 60);
    }

    // Package of the local rulings (os error 10060, user 2026-12-08): hundreds of thousands of rulings
    // are compressed before the first byte, longer than the default 120 s; loading one is as long.
    if (method == "GET" && path == "/api/case-law/export")
        || (method == "POST"
            && matches!(path, "/api/case-law/export-to-file" | "/api/case-law/import" | "/api/downloads/save-as" | "/api/backup/run" | "/api/backup/restore"))
    {
        return Duration::from_secs(CASE_LAW_PACKAGE_PROXY_READ_TIMEOUT_SECS);
    }

    // The local case-law base's own screens (semantic index, library, reset of a source): on a base of
    // millions of documents a count or a reset ran past the default 120 s (os error 10060, user
    // 2026-12-15: reset of the semantic index, MCP connectors). The runtime reads them from doc_facts
    // now; this keeps a large base usable while that table is filled once after the update.
    if path.starts_with("/api/case-law/semantic")
        || matches!(path, "/api/case-law/library" | "/api/case-law/library/remove" | "/api/case-law/server/documents" | "/api/case-law/reset")
    {
        return Duration::from_secs(CASE_LAW_SCREEN_PROXY_READ_TIMEOUT_SECS);
    }

    if method == "POST" && (path == "/api/sessions/execute" || is_document_generation_route(path)) {
        return Duration::from_secs(AI_SESSION_PROXY_READ_TIMEOUT_SECS);
    }

    if method == "POST" && is_document_processing_route(path) {
        return Duration::from_secs(
            DOCUMENT_PROCESSING_PROXY_READ_TIMEOUT_SECS,
        );
    }

    if method == "POST"
        && matches!(path, "/api/mcp-search/query" | "/api/settings/web-search/test")
    {
        return Duration::from_secs(MCP_SEARCH_PROXY_READ_TIMEOUT_SECS);
    }

    if method == "POST" && path == "/api/local-models/start" {
        return Duration::from_secs(LOCAL_MODEL_START_PROXY_READ_TIMEOUT_SECS);
    }

    if method == "POST"
        && path.starts_with("/api/provider-accounts/")
        && path.ends_with("/login")
    {
        return Duration::from_secs(
            PROVIDER_ACCOUNT_LOGIN_PROXY_READ_TIMEOUT_SECS,
        );
    }

    if method == "POST"
        && matches!(
            path,
            "/api/local-models/provision"
                | "/api/local-models/repair"
                | "/api/local-models/update/apply"
                | "/api/skills/channel/refresh"
                | "/api/skills/auto-update/run"
        )
    {
        return Duration::from_secs(
            LOCAL_MODEL_MAINTENANCE_PROXY_READ_TIMEOUT_SECS,
        );
    }

    Duration::from_secs(DEFAULT_PROXY_READ_TIMEOUT_SECS)
}

fn raw_http_request(
    address: SocketAddr,
    bootstrap_token: &str,
    bearer: Option<&str>,
    service_bearer: Option<&str>,
    request: &Request<Vec<u8>>,
) -> Result<ProxiedResponse, String> {
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(5))
        .map_err(|error| format!("CONNECT:{error}"))?;
    let read_timeout = proxy_read_timeout(request);
    stream
        .set_read_timeout(Some(read_timeout))
        .map_err(|error| format!("READ_TIMEOUT:{error}"))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| format!("WRITE_TIMEOUT:{error}"))?;

    let target = request
        .uri()
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or(request.uri().path());

    let mut head = format!(
        "{} {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nAccept-Encoding: identity\r\n",
        request.method(),
        target,
        address
    );

    if !bootstrap_token.is_empty() {
        head.push_str("X-Lex-Desktop-Bootstrap: ");
        head.push_str(bootstrap_token);
        head.push_str("\r\n");
    }

    if let Some(token) = bearer {
        head.push_str("Authorization: Bearer ");
        head.push_str(token);
        head.push_str("\r\n");
    }
    if let Some(token) = service_bearer {
        head.push_str(
            "X-Lex-Service-Authorization: Bearer "
        );
        head.push_str(token);
        head.push_str("\r\n");
    }

    for (name, value) in request.headers() {
        let lower = name.as_str().to_ascii_lowercase();
        let allowed = matches!(
            lower.as_str(),
            "accept" | "content-type" | "cache-control"
        ) || (lower.starts_with("x-lex-")
            && lower != "x-lex-desktop-bootstrap"
            && lower != "x-lex-service-authorization");
        if !allowed {
            continue;
        }
        let value = value
            .to_str()
            .map_err(|_| "REQUEST_HEADER_INVALID".to_string())?;
        if value.contains('\r') || value.contains('\n') {
            return Err("REQUEST_HEADER_INVALID".to_string());
        }
        head.push_str(name.as_str());
        head.push_str(": ");
        head.push_str(value);
        head.push_str("\r\n");
    }

    head.push_str(&format!("Content-Length: {}\r\n\r\n", request.body().len()));

    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(request.body()))
        .and_then(|_| stream.flush())
        .map_err(|error| format!("WRITE:{error}"))?;

    let mut raw = Vec::new();
    stream
        .take((MAX_RESPONSE_BYTES + 1024 * 1024) as u64)
        .read_to_end(&mut raw)
        .map_err(|error| format!("READ:{error}"))?;

    if raw.len() > MAX_RESPONSE_BYTES {
        return Err("RESPONSE_TOO_LARGE".to_string());
    }

    parse_http_response(raw)
}

fn parse_http_response(raw: Vec<u8>) -> Result<ProxiedResponse, String> {
    let header_end = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "HTTP_RESPONSE_HEADER_INVALID".to_string())?;

    let header_bytes = &raw[..header_end];
    let header_text = std::str::from_utf8(header_bytes)
        .map_err(|_| "HTTP_RESPONSE_HEADER_UTF8".to_string())?;
    let mut lines = header_text.split("\r\n");
    let status_line = lines
        .next()
        .ok_or_else(|| "HTTP_RESPONSE_STATUS_MISSING".to_string())?;
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .ok_or_else(|| "HTTP_RESPONSE_STATUS_INVALID".to_string())?
        .parse::<u16>()
        .map_err(|_| "HTTP_RESPONSE_STATUS_INVALID".to_string())?;
    let status = StatusCode::from_u16(status_code)
        .map_err(|_| "HTTP_RESPONSE_STATUS_INVALID".to_string())?;

    let mut headers = Vec::new();
    let mut chunked = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            return Err("HTTP_RESPONSE_HEADER_INVALID".to_string());
        };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim().to_string();
        if name == "transfer-encoding"
            && value.to_ascii_lowercase().contains("chunked")
        {
            chunked = true;
        }
        headers.push((name, value));
    }

    let body = raw[(header_end + 4)..].to_vec();
    let body = if chunked {
        decode_chunked(&body)?
    } else {
        body
    };

    Ok(ProxiedResponse {
        status,
        headers,
        body,
    })
}

fn decode_chunked(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut cursor = 0_usize;
    let mut output = Vec::new();

    loop {
        let line_end = raw[cursor..]
            .windows(2)
            .position(|window| window == b"\r\n")
            .map(|offset| cursor + offset)
            .ok_or_else(|| "HTTP_CHUNK_SIZE_MISSING".to_string())?;
        let size_text = std::str::from_utf8(&raw[cursor..line_end])
            .map_err(|_| "HTTP_CHUNK_SIZE_INVALID".to_string())?;
        let size_text = size_text.split(';').next().unwrap_or(size_text);
        let size = usize::from_str_radix(size_text.trim(), 16)
            .map_err(|_| "HTTP_CHUNK_SIZE_INVALID".to_string())?;
        cursor = line_end + 2;

        if size == 0 {
            break;
        }
        let end = cursor
            .checked_add(size)
            .ok_or_else(|| "HTTP_CHUNK_OVERFLOW".to_string())?;
        if end + 2 > raw.len() || &raw[end..end + 2] != b"\r\n" {
            return Err("HTTP_CHUNK_TRUNCATED".to_string());
        }
        if output.len() + size > MAX_RESPONSE_BYTES {
            return Err("RESPONSE_TOO_LARGE".to_string());
        }
        output.extend_from_slice(&raw[cursor..end]);
        cursor = end + 2;
    }

    Ok(output)
}

fn extract_and_strip_session_token(
    body: &[u8],
) -> Result<Option<(String, Vec<u8>)>, String> {
    let mut value: Value = serde_json::from_slice(body)
        .map_err(|_| "DESKTOP_AUTH_RESPONSE_INVALID".to_string())?;
    let object = value
        .as_object_mut()
        .ok_or_else(|| "DESKTOP_AUTH_RESPONSE_INVALID".to_string())?;
    let Some(token) = object
        .remove("sessionToken")
        .and_then(|value| value.as_str().map(ToOwned::to_owned))
    else {
        return Ok(None);
    };
    if token.len() < 32 || token.len() > 4096 {
        return Err("DESKTOP_SESSION_TOKEN_INVALID".to_string());
    }
    let sanitized = serde_json::to_vec(&value)
        .map_err(|_| "DESKTOP_AUTH_RESPONSE_INVALID".to_string())?;
    Ok(Some((token, sanitized)))
}

fn extract_and_strip_service_token(
    body: &[u8],
) -> Result<Option<(String, Vec<u8>)>, String> {
    let mut value: Value =
        serde_json::from_slice(body)
            .map_err(|_|
                "DESKTOP_SUPPORT_RESPONSE_INVALID"
                    .to_string()
            )?;
    let object = value
        .as_object_mut()
        .ok_or_else(||
            "DESKTOP_SUPPORT_RESPONSE_INVALID"
                .to_string()
        )?;
    let Some(token) = object
        .remove("serviceToken")
        .and_then(|value|
            value.as_str().map(ToOwned::to_owned)
        )
    else {
        return Ok(None);
    };
    if token.len() < 32 || token.len() > 4096 {
        return Err(
            "DESKTOP_SERVICE_TOKEN_INVALID"
                .to_string()
        );
    }
    let sanitized =
        serde_json::to_vec(&value)
            .map_err(|_|
                "DESKTOP_SUPPORT_RESPONSE_INVALID"
                    .to_string()
            )?;
    Ok(Some((token, sanitized)))
}

fn build_response(response: ProxiedResponse) -> Response<Vec<u8>> {
    let content_type = header_value(&response.headers, "content-type");
    let content_disposition = header_value(&response.headers, "content-disposition");
    let retry_after = header_value(&response.headers, "retry-after");
    let cache_control = header_value(&response.headers, "cache-control");
    // Własne CSP ramki widgetu (bez sieci); inne odpowiedzi runtime go nie ustawiają.
    let frame_policy = header_value(&response.headers, "content-security-policy")
        .filter(|_| response_is_html(&response.headers));

    let mut builder = Response::builder()
        .status(response.status)
        .header("Access-Control-Allow-Origin", "*")
        .header(
            "Access-Control-Expose-Headers",
            "Content-Disposition, Retry-After",
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Length", response.body.len().to_string());

    if let Some(value) = content_type {
        builder = builder.header("Content-Type", value);
    }
    if let Some(value) = content_disposition {
        builder = builder.header("Content-Disposition", value);
    }
    if let Some(value) = retry_after {
        builder = builder.header("Retry-After", value);
    }
    if let Some(value) = cache_control {
        builder = builder.header("Cache-Control", value);
    }
    if let Some(value) = frame_policy {
        builder = builder.header("Content-Security-Policy", value);
    }

    builder
        .body(response.body)
        .unwrap_or_else(|_| {
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "DESKTOP_RESPONSE_BUILD_FAILED")
        })
}

fn response_is_html(headers: &[(String, String)]) -> bool {
    header_value(headers, "content-type")
        .map(|value| value.to_ascii_lowercase().starts_with("text/html"))
        .unwrap_or(false)
}

fn header_value(headers: &[(String, String)], name: &str) -> Option<String> {
    headers
        .iter()
        .find(|(candidate, _)| candidate == name)
        .map(|(_, value)| value.clone())
}

/// Okno główne aplikacji: jedyny webview, który może używać schematu lex-api.
pub const MAIN_WEBVIEW_LABEL: &str = "main";

/// Odpowiedź dla schematu lex-api wywołanego z innego okna (np. okna sn.pl z captchą,
/// które ładuje zewnętrzną stronę): bez dostępu do API i bez nagłówków CORS, żeby skrypt
/// obcej strony nie mógł czytać danych spraw z sesją użytkownika.
pub fn foreign_webview_response() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::FORBIDDEN)
        .header("Content-Type", "application/json")
        .body(br#"{"error":"LEX_API_FOREIGN_WEBVIEW"}"#.to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn cors_response(
    status: StatusCode,
    body: Vec<u8>,
    content_type: Option<&str>,
) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header(
            "Access-Control-Allow-Methods",
            "GET, POST, PATCH, PUT, DELETE, OPTIONS",
        )
        .header(
            "Access-Control-Allow-Headers",
            CORS_ALLOWED_REQUEST_HEADERS,
        )
        .header(
            "Access-Control-Expose-Headers",
            "Content-Disposition, Retry-After",
        )
        .header("Cache-Control", "no-store")
        .header("Content-Length", body.len().to_string());

    if let Some(content_type) = content_type {
        builder = builder.header("Content-Type", content_type);
    }

    builder.body(body).unwrap_or_else(|_| Response::new(Vec::new()))
}

fn json_error(status: StatusCode, code: &str) -> Response<Vec<u8>> {
    let body = serde_json::to_vec(&serde_json::json!({ "error": code }))
        .unwrap_or_else(|_| b"{\"error\":\"DESKTOP_INTERNAL_ERROR\"}".to_vec());
    cors_response(status, body, Some("application/json"))
}

fn unsafe_zero_string(value: &mut String) {
    unsafe {
        value.as_bytes_mut().fill(0);
    }
    value.clear();
}

#[cfg(test)]
mod tests {
    #[test]
    fn interface_requests_wait_for_the_background_start() {
        let bridge = std::sync::Arc::new(super::RuntimeBridge::new().unwrap());
        bridge.set_starting(true);
        let other = std::sync::Arc::clone(&bridge);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(200));
            other.set_starting(false);
        });
        let began = std::time::Instant::now();
        bridge.wait_until_started();
        let waited = began.elapsed().as_millis();
        assert!((150..5_000).contains(&waited), "{waited}");
        let again = std::time::Instant::now();
        bridge.wait_until_started();
        assert!(again.elapsed().as_millis() < 100);
    }

    #[test]
    fn foreign_webview_gets_forbidden_without_cors() {
        let response = super::foreign_webview_response();
        assert_eq!(response.status(), tauri::http::StatusCode::FORBIDDEN);
        assert!(response.headers().get("Access-Control-Allow-Origin").is_none());
        assert_eq!(super::MAIN_WEBVIEW_LABEL, "main");
    }

    use super::*;

    #[test]
    fn wrong_password_on_reauthentication_keeps_the_session() {
        assert!(!unauthorized_ends_session(br#"{"error":"INVALID_CREDENTIALS"}"#));
        assert!(!unauthorized_ends_session(br#"{"error":"INVALID_RECOVERY_CREDENTIALS"}"#));
        assert!(unauthorized_ends_session(br#"{"error":"SESSION_REVOKED"}"#));
        assert!(unauthorized_ends_session(br#"{"error":"AUTHENTICATION_REQUIRED"}"#));
        assert!(unauthorized_ends_session(b"not json"));
    }

    #[test]
    fn preflight_allows_every_custom_header_sent_by_the_web_ui() {
        let preflight = cors_response(StatusCode::NO_CONTENT, Vec::new(), None);
        let allowed = preflight
            .headers()
            .get("Access-Control-Allow-Headers")
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let web_api = include_str!("../../../lex-web/src/api.ts");
        let mut checked = 0;
        for (index, _) in web_api.match_indices("\"X-Lex-") {
            let name: String = web_api[index + 1..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect();
            assert!(
                allowed.split(", ").any(|item| item == name.to_ascii_lowercase()),
                "{name} missing from Access-Control-Allow-Headers"
            );
            checked += 1;
        }
        assert!(checked >= 3);
    }

    #[test]
    fn allowlist_rejects_unknown_routes_and_methods() {
        assert!(route_allowed("POST", "/api/auth/activity"));
        assert!(route_allowed("POST", "/api/case-law/resolve"));
        assert!(route_allowed("GET", "/api/case-law/library"));
        assert!(route_allowed("PUT", "/api/case-law/library"));
        assert!(route_allowed("POST", "/api/case-law/library/remove"));
        assert!(route_allowed("POST", "/api/case-law/sync/run"));
        assert!(!route_allowed("GET", "/api/case-law/sync/run"));
        assert!(route_allowed("GET", "/api/case-law/server/documents"));
        assert!(!route_allowed("POST", "/api/case-law/server/documents"));
        assert!(!route_allowed("DELETE", "/api/case-law/library"));
        assert!(route_allowed("GET", "/api/case-law/export"));
        assert!(!route_allowed("POST", "/api/case-law/export"));
        assert!(route_allowed("POST", "/api/case-law/import"));
        assert!(route_allowed("POST", "/api/case-law/export-to-file"));
        assert!(!route_allowed("GET", "/api/case-law/export-to-file"));
        assert!(route_allowed("POST", "/api/downloads/save-as"));
        let export = Request::builder().method("GET").uri("/api/case-law/export").body(Vec::new()).unwrap();
        assert_eq!(proxy_read_timeout(&export), Duration::from_secs(CASE_LAW_PACKAGE_PROXY_READ_TIMEOUT_SECS));
        let to_file = Request::builder().method("POST").uri("/api/case-law/export-to-file").body(Vec::new()).unwrap();
        assert_eq!(proxy_read_timeout(&to_file), Duration::from_secs(CASE_LAW_PACKAGE_PROXY_READ_TIMEOUT_SECS));
        assert!(!route_allowed("GET", "/api/case-law/import"));
        assert!(route_allowed("POST", "/api/case-law/build"));
        assert!(!route_allowed("GET", "/api/case-law/build"));
        assert!(route_allowed("GET", "/api/case-law/published"));
        assert!(route_allowed("POST", "/api/case-law/published"));
        assert!(!route_allowed("DELETE", "/api/case-law/published"));
        assert!(route_allowed("POST", "/api/case-law/reset"));
        assert!(!route_allowed("GET", "/api/case-law/reset"));
        assert!(route_allowed("GET", "/api/letter-sender"));
        assert!(route_allowed("PUT", "/api/letter-sender"));
        assert!(!route_allowed("DELETE", "/api/letter-sender"));
        assert!(route_allowed("PUT", "/api/letter-sender/logo"));
        assert!(route_allowed("DELETE", "/api/letter-sender/logo"));
        assert!(!route_allowed("GET", "/api/letter-sender/logo"));
        assert!(route_allowed("PUT", "/api/letter-sender/signature"));
        assert!(route_allowed("DELETE", "/api/letter-sender/signature"));
        assert!(!route_allowed("GET", "/api/letter-sender/signature"));
        assert!(route_allowed("GET", "/api/provider-accounts/google/client"));
        assert!(route_allowed("PUT", "/api/provider-accounts/google/client"));
        assert!(!route_allowed("POST", "/api/provider-accounts/google/client"));
        assert!(!route_allowed("GET", "/api/auth/activity"));
        assert!(route_allowed("POST", "/api/privacy/name-forms"));
        assert!(route_allowed("POST", "/api/deanonymization/preview"));
        assert!(!route_allowed("GET", "/api/deanonymization/preview"));
        assert!(!route_allowed("GET", "/api/privacy/name-forms"));
        assert!(route_allowed("GET", "/api/cases"));
        assert!(route_allowed("GET", "/api/schedule/upcoming"));
        assert!(route_allowed("GET", "/api/admin/quality-benchmark"));
        assert!(route_allowed("POST", "/api/admin/quality-benchmark"));
        assert!(route_allowed("POST", "/api/admin/quality-benchmark/cancel"));
        assert!(route_allowed("GET", "/api/admin/quality-benchmark/reports/qb_20261003120000000_0a1b2c3d"));
        assert!(!route_allowed("DELETE", "/api/admin/quality-benchmark"));
        assert!(route_allowed("GET", "/api/admin/dedup/law"));
        assert!(route_allowed("POST", "/api/admin/dedup/case-law/apply"));
        assert!(!route_allowed("GET", "/api/admin/dedup/law/apply"));
        assert!(!route_allowed("POST", "/api/admin/dedup/other"));
        assert!(!route_allowed("POST", "/api/schedule/upcoming"));
        assert!(route_allowed("POST", "/api/cases/case_abc/contacts"));
        assert!(route_allowed("POST", "/api/cases/case_abc/files"));
        assert!(route_allowed("GET", "/api/google/workspace/status"));
        assert!(route_allowed("POST", "/api/google/workspace/connect"));
        assert!(route_allowed("GET", "/api/google/drive/files"));
        assert!(route_allowed("GET", "/api/microsoft/files"));
        assert!(route_allowed("GET", "/api/user-groups"));
        assert!(route_allowed("PATCH", "/api/user-groups/grp_1"));
        assert!(!route_allowed("PUT", "/api/user-groups"));
        assert!(route_allowed("POST", "/api/microsoft/connect"));
        assert!(route_allowed("POST", "/api/microsoft/connect/result"));
        assert!(!route_allowed("POST", "/api/microsoft/files"));
        assert!(route_allowed("POST", "/api/cases/case_1/microsoft/import"));
        assert!(route_allowed("POST", "/api/cases/case_abc/google/import"));
        assert!(!route_allowed("DELETE", "/api/google/workspace/status"));
        assert!(!route_allowed("POST", "/api/google/recovery/unlink"));
        assert!(route_allowed("GET", "/api/sensitive-download/download_abc"));
        assert!(!route_allowed("POST", "/api/update/status"));
        assert!(route_allowed("POST", "/api/update/download"));
        assert!(route_allowed("GET", "/api/update/progress"));
        assert!(!route_allowed("POST", "/api/update/progress"));
        let download = Request::builder().method("POST").uri("/api/update/download").body(Vec::new()).unwrap();
        assert_eq!(proxy_read_timeout(&download), Duration::from_secs(35 * 60));
        for (method, uri) in [("POST", "/api/case-law/semantic/reset"), ("GET", "/api/case-law/semantic"), ("GET", "/api/case-law/library")] {
            let screen = Request::builder().method(method).uri(uri).body(Vec::new()).unwrap();
            assert_eq!(proxy_read_timeout(&screen), Duration::from_secs(CASE_LAW_SCREEN_PROXY_READ_TIMEOUT_SECS));
        }
        assert!(route_allowed("GET", "/api/local-models"));
        assert!(route_allowed("GET", "/api/provider-accounts"));
        assert!(route_allowed("POST", "/api/provider-accounts/openai/logout"));
        assert!(!route_allowed("GET", "/api/provider-accounts/openai/logout"));
        assert!(route_allowed("POST", "/api/provider-accounts/xai/uninstall"));
        assert!(!route_allowed("GET", "/api/provider-accounts/xai/uninstall"));
        assert!(route_allowed("PUT", "/api/rag-location"));
        assert!(route_allowed("DELETE", "/api/rag-location/pending/caseLaw"));
        assert!(!route_allowed("DELETE", "/api/rag-location"));
        assert!(route_allowed("POST", "/api/rag-location/browse"));
        assert!(!route_allowed("GET", "/api/rag-location/browse"));
        assert!(route_allowed("POST", "/api/rag-location/remove-old"));
        assert!(route_allowed("PUT", "/api/backup"));
        assert!(route_allowed("POST", "/api/backup/run"));
        assert!(route_allowed("DELETE", "/api/backup/restore"));
        assert!(!route_allowed("DELETE", "/api/backup"));
        assert!(!route_allowed("DELETE", "/api/rag-location/remove-old"));
        assert!(route_allowed("GET", "/api/developer/bielik-training"));
        assert!(route_allowed("GET", "/api/developer/bielik-training/weights"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/weights/remove"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/hf-token/forget"));
        assert!(!route_allowed("GET", "/api/developer/bielik-training/hf-token/forget"));
        assert!(!route_allowed("DELETE", "/api/developer/bielik-training/weights/remove"));
        assert!(route_allowed("GET", "/api/developer/bielik-training/old-runs"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/old-runs/remove"));
        assert!(!route_allowed("GET", "/api/developer/bielik-training/old-runs/remove"));
        assert!(route_allowed("GET", "/api/developer/bielik-training/temporary"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/temporary/remove"));
        assert!(!route_allowed("GET", "/api/developer/bielik-training/temporary/remove"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/knowledge/export"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/knowledge/inspect"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/knowledge/import"));
        assert!(!route_allowed("GET", "/api/developer/bielik-training/knowledge/import"));
        assert!(route_allowed("POST", "/api/case-law/semantic/enable"));
        assert!(route_allowed("POST", "/api/case-law/semantic/reset"));
        assert!(route_allowed("PUT", "/api/case-law/semantic/scope"));
        assert!(route_allowed("POST", "/api/developer/bielik-training/start"));
        assert!(!route_allowed("GET", "/api/developer/bielik-training/start"));
        assert!(route_allowed("GET", "/api/case-team-assignments"));
        assert!(!route_allowed("POST", "/api/case-team-assignments"));
        assert!(route_allowed("PUT", "/api/cases/case_1/team-assignments/grp_1"));
        assert!(route_allowed("DELETE", "/api/cases/case_1/team-assignments/grp_1"));
        assert!(!route_allowed("PUT", "/api/cases/case_1/files"));
        assert!(route_allowed("GET", "/api/admin/case-access"));
        assert!(!route_allowed("POST", "/api/admin/case-access"));
        assert!(route_allowed("GET", "/api/core-law/status"));
        assert!(route_allowed("POST", "/api/core-law/check"));
        assert!(route_allowed("POST", "/api/core-law/apply"));
        assert!(route_allowed("PUT", "/api/core-law/settings"));
        assert!(route_allowed("PUT", "/api/core-law/history"));
        assert!(!route_allowed("DELETE", "/api/core-law/history"));
        assert!(!route_allowed("DELETE", "/api/core-law/settings"));
        assert!(route_allowed("GET", "/api/settings/domain-fallback"));
        assert!(route_allowed("PUT", "/api/settings/domain-fallback"));
        assert!(!route_allowed("DELETE", "/api/settings/domain-fallback"));
        assert!(route_allowed("PUT", "/api/settings/local-offline"));
        assert!(!route_allowed("POST", "/api/settings/local-offline"));
        assert!(route_allowed("GET", "/api/settings/web-search"));
        assert!(route_allowed("PUT", "/api/settings/web-search"));
        assert!(!route_allowed("DELETE", "/api/settings/web-search"));
        assert!(route_allowed("POST", "/api/settings/web-search/test"));
        assert!(!route_allowed("GET", "/api/settings/web-search/test"));
        assert!(route_allowed("GET", "/api/settings/jurisdiction"));
        assert!(route_allowed("PUT", "/api/settings/jurisdiction"));
        assert!(!route_allowed("DELETE", "/api/settings/jurisdiction"));
        assert!(route_allowed("GET", "/api/settings/legal-sources/legi"));
        assert!(route_allowed("POST", "/api/settings/legal-sources/legi/build"));
        assert!(!route_allowed("GET", "/api/settings/legal-sources/legi/build"));
        assert!(route_allowed("POST", "/api/core-law/acts"));
        assert!(route_allowed("POST", "/api/core-law/acts/lookup"));
        assert!(route_allowed("POST", "/api/core-law/acts/remove"));
        assert!(!route_allowed("GET", "/api/core-law/acts"));
        assert!(!route_allowed("DELETE", "/api/core-law/acts/DU/2025/126"));
        assert!(route_allowed("GET", "/api/diagnostics/anomalies"));
        assert!(route_allowed("DELETE", "/api/diagnostics/anomalies"));
        assert!(!route_allowed("POST", "/api/diagnostics/anomalies"));
        assert!(route_allowed("GET", "/api/diagnostics/anomalies/export"));
        assert!(!route_allowed("DELETE", "/api/diagnostics/anomalies/export"));
        assert!(route_allowed(
            "POST",
            "/api/provider-accounts/openai/login"
        ));
        assert!(!route_allowed(
            "DELETE",
            "/api/provider-accounts/openai/login"
        ));
        assert!(route_allowed(
            "POST",
            "/api/provider-accounts/google/provision"
        ));
        assert!(route_allowed(
            "GET",
            "/api/provider-accounts/xai/provision"
        ));
        assert!(!route_allowed(
            "DELETE",
            "/api/provider-accounts/xai/provision"
        ));
        assert!(route_allowed("GET", "/api/local-models/update/status"));
        assert!(route_allowed("POST", "/api/local-models/update/apply"));
        assert!(route_allowed("GET", "/api/guide/state"));
        assert!(route_allowed("POST", "/api/guide/initialize"));
        assert!(route_allowed("POST", "/api/guide/transition"));
        assert!(!route_allowed("DELETE", "/api/guide/state"));
        assert!(route_allowed("POST", "/api/local-models/provision"));
        assert!(route_allowed("POST", "/api/local-models/repair"));
        assert!(route_allowed("POST", "/api/local-models/remove"));
        assert!(route_allowed("POST", "/api/local-models/start"));
        assert!(route_allowed("POST", "/api/local-models/stop"));
        assert!(route_allowed("GET", "/api/local-models/vision-ocr"));
        assert!(!route_allowed("POST", "/api/local-models/vision-ocr"));
        assert!(route_allowed("POST", "/api/local-models/vision-ocr/install"));
        assert!(route_allowed("POST", "/api/local-models/vision-ocr/remove"));
        assert!(!route_allowed("GET", "/api/local-models/vision-ocr/install"));
        assert!(route_allowed("GET", "/api/local-models/transcription"));
        assert!(route_allowed("POST", "/api/local-models/transcription/install"));
        assert!(route_allowed("POST", "/api/local-models/transcription/remove"));
        assert!(route_allowed("POST", "/api/local-models/transcription/speakers"));
        assert!(!route_allowed("GET", "/api/local-models/transcription/install"));
        assert!(route_allowed("GET", "/api/local-models/ocr-acceleration"));
        assert!(route_allowed("POST", "/api/local-models/ocr-acceleration/install"));
        assert!(route_allowed("POST", "/api/local-models/ocr-acceleration/measure"));
        assert!(route_allowed("POST", "/api/local-models/ocr-acceleration/remove"));
        assert!(!route_allowed("GET", "/api/local-models/ocr-acceleration/measure"));
        assert!(route_allowed("GET", "/api/diagnostics/chat-turns"));
        assert!(route_allowed("GET", "/api/courts/wokanda"));
        assert!(route_allowed("POST", "/api/courts/wokanda/recheck"));
        assert!(route_allowed("POST", "/api/courts/wokanda/session/probe"));
        assert!(route_allowed("POST", "/api/courts/wokanda/session/server-attempt"));
        assert!(route_allowed("POST", "/api/law-sources/session/probe"));
        assert!(route_allowed("POST", "/api/law-sources/session/server-attempt"));
        assert!(!route_allowed("GET", "/api/law-sources/session/probe"));
        assert!(route_allowed("POST", "/api/law-sources/check-window/open"));
        assert!(route_allowed("POST", "/api/law-sources/check-window/confirm"));
        assert!(!route_allowed("POST", "/api/law-sources/check-window/other"));
        assert!(route_allowed("PATCH", "/api/cases/case_1/court"));
        assert!(route_allowed("POST", "/api/cases/case_1/wokanda"));
        assert!(route_allowed("GET", "/api/local-models/transcription-acceleration"));
        assert!(route_allowed("POST", "/api/local-models/transcription-acceleration/install"));
        assert!(route_allowed("POST", "/api/local-models/transcription-acceleration/measure"));
        assert!(route_allowed("POST", "/api/local-models/transcription-acceleration/remove"));
        assert!(!route_allowed("GET", "/api/local-models/transcription-acceleration/measure"));
        assert!(route_allowed("GET", "/api/skills"));
        assert!(route_allowed("GET", "/api/skills/update/status"));
        // The auxiliary model role was removed: no routing preferences route.
        assert!(!route_allowed("GET", "/api/model-routing/preferences"));
        assert!(!route_allowed("PUT", "/api/model-routing/preferences"));
        assert!(route_allowed("POST", "/api/skills/update/apply"));
        assert!(!route_allowed("DELETE", "/api/local-models"));
        assert!(!route_allowed("POST", "/api/auth/bootstrap-managed"));
        assert!(route_allowed("POST", "/api/admin/support/challenge"));
        assert!(route_allowed("POST", "/api/admin/support/activate"));
        assert!(route_allowed("GET", "/api/support/diagnostics"));
        assert!(route_allowed("POST", "/api/support/logout"));
        assert!(!route_allowed("DELETE", "/api/support/diagnostics"));
        assert!(route_allowed(
            "GET",
            "/api/sessions/progress/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
        ));
        assert!(!route_allowed(
            "POST",
            "/api/sessions/progress/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
        ));
        assert!(!route_allowed("GET", "/api/sessions/progress/short"));
        assert!(route_allowed(
            "POST",
            "/api/sessions/cancel/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
        ));
        assert!(!route_allowed(
            "GET",
            "/api/sessions/cancel/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"
        ));
        assert!(!route_allowed("POST", "/api/sessions/cancel/../../auth/me"));
        assert!(route_allowed("PATCH", "/api/auth/me/profile"));
        assert!(route_allowed("PUT", "/api/auth/author-recovery"));
        assert!(route_allowed("POST", "/api/auth/author-recovery/request"));
        assert!(!route_allowed("GET", "/api/auth/author-recovery/reset"));
        assert!(!requires_session("/api/auth/author-recovery/reset"));
        assert!(requires_session("/api/auth/author-recovery"));
        assert!(route_allowed("GET", "/api/usage/me"));
        assert!(!route_allowed("POST", "/api/usage/me"));
        assert!(route_allowed("GET", "/api/usage/estimate"));
        assert!(!route_allowed("POST", "/api/usage/estimate"));
        assert!(route_allowed("GET", "/api/usage/case/case_0f1e2d3c"));
        assert!(!route_allowed("POST", "/api/usage/case/case_0f1e2d3c"));
        assert!(!route_allowed("GET", "/api/usage/case/"));
        assert!(!route_allowed("GET", "/api/usage/case/../../auth/me"));
        assert!(!route_allowed("POST", "/api/auth/me/profile"));
        assert!(!route_allowed("GET", "/api/sessions/progress/../../auth/me"));
        assert!(!route_allowed("GET", "/api/arbitrary"));
        assert!(!route_allowed("GET", "https://example.com/"));
    }

    #[test]
    fn allowlist_admits_only_mcp_connector_and_search_routes() {
        assert!(route_allowed("GET", "/api/admin/mcp-connectors"));
        assert!(route_allowed("POST", "/api/admin/mcp-connectors/nbp/install"));
        assert!(route_allowed("POST", "/api/admin/mcp-connectors/cbosa/uninstall"));
        assert!(route_allowed("POST", "/api/admin/mcp-connectors/isap/check"));
        assert!(route_allowed("PUT", "/api/admin/mcp-connectors/ceidg/key"));
        assert!(route_allowed("DELETE", "/api/admin/mcp-connectors/ceidg/key"));
        assert!(route_allowed("GET", "/api/mcp-search/sources"));
        assert!(route_allowed("GET", "/api/mcp-search/sources/saos/tools"));
        assert!(route_allowed("POST", "/api/mcp-search/query"));
        assert!(route_allowed("POST", "/api/mcp-search/source-preview"));
        assert!(!route_allowed("GET", "/api/mcp-search/source-preview"));
        assert!(route_allowed("PUT", "/api/mcp-search/sn-session"));
        assert!(route_allowed("POST", "/api/mcp-search/sn-session/probe"));
        assert!(!route_allowed("GET", "/api/mcp-search/sn-session/probe"));
        assert!(route_allowed("POST", "/api/mcp-search/sn-session/server-attempt"));
        assert!(!route_allowed("GET", "/api/mcp-search/sn-session/server-attempt"));

        assert!(!route_allowed("DELETE", "/api/admin/mcp-connectors"));
        assert!(!route_allowed("GET", "/api/admin/mcp-connectors/nbp/install"));
        assert!(!route_allowed("POST", "/api/admin/mcp-connectors/nbp/delete"));
        assert!(!route_allowed("POST", "/api/admin/mcp-connectors/../install"));
        assert!(!route_allowed("GET", "/api/admin/mcp-connectors/ceidg/key"));
        assert!(route_allowed("PUT", "/api/mcp-search/sn-session"));
        assert!(route_allowed("DELETE", "/api/mcp-search/sn-session"));
        assert!(!route_allowed("GET", "/api/mcp-search/sn-session"));
        assert!(!route_allowed("POST", "/api/mcp-search/sources"));
        assert!(!route_allowed("GET", "/api/mcp-search/query"));
        assert!(!route_allowed("GET", "/api/mcp-search/sources/saos/tools/extra"));
        assert!(!route_allowed("GET", "/api/mcp-search/sources/SAOS/tools"));
    }

    #[test]
    fn allowlist_admits_only_invoice_routes() {
        let id = "inv_0123456789abcdef0123456789abcdef";
        assert!(route_allowed("GET", "/api/invoices"));
        assert!(route_allowed("POST", "/api/invoices"));
        assert!(route_allowed("GET", "/api/invoices/settings"));
        assert!(route_allowed("GET", "/api/invoices/legal-basis"));
        assert!(route_allowed("PUT", "/api/invoices/settings/ksef-token"));
        assert!(route_allowed("DELETE", "/api/invoices/settings/ksef-token"));
        assert!(route_allowed("PUT", "/api/invoices/settings/ksef-environment"));
        assert!(route_allowed("PUT", "/api/invoices/settings/seller"));
        assert!(route_allowed("PUT", "/api/invoices/settings/defaults"));
        assert!(route_allowed("POST", "/api/widgets"));
        assert!(route_allowed("PUT", &format!("/api/shared/templates/template_{}/role", "ab".repeat(16))));
        assert!(!route_allowed("PUT", "/api/shared/templates/template_x/role"));
        assert!(route_allowed("GET", "/api/invoices/templates"));
        assert!(route_allowed("POST", "/api/invoices/templates"));
        assert!(route_allowed("PUT", &format!("/api/invoices/templates/tpl_{}", "ab".repeat(16))));
        assert!(route_allowed("DELETE", &format!("/api/invoices/templates/tpl_{}", "ab".repeat(16))));
        assert!(!route_allowed("PUT", "/api/invoices/templates/inv_x"));
        assert!(route_allowed("GET", &format!("/api/widgets/frame/{}", "a1".repeat(16))));
        assert!(!route_allowed("GET", "/api/widgets/frame/../auth/me"));
        assert!(!route_allowed("GET", &format!("/api/widgets/frame/{}", "A1".repeat(16))));
        assert!(!route_allowed("POST", &format!("/api/widgets/frame/{}", "a1".repeat(16))));
        assert!(!requires_session(&format!("/api/widgets/frame/{}", "a1".repeat(16))));
        assert!(requires_session("/api/widgets"));
        assert!(route_allowed("PUT", "/api/invoices/settings/logo"));
        assert!(route_allowed("DELETE", "/api/invoices/settings/logo"));
        assert!(route_allowed("PUT", "/api/invoices/settings/numbering"));
        assert!(route_allowed("GET", "/api/invoices/requirements"));
        assert!(route_allowed("GET", "/api/invoices/next-number"));
        assert!(!route_allowed("POST", "/api/invoices/next-number"));
        assert!(route_allowed("GET", &format!("/api/invoices/{id}")));
        assert!(route_allowed("PUT", &format!("/api/invoices/{id}")));
        assert!(route_allowed("DELETE", &format!("/api/invoices/{id}")));
        assert!(route_allowed("POST", &format!("/api/invoices/{id}/issue")));
        assert!(route_allowed("POST", &format!("/api/invoices/{id}/duplicate")));

        assert!(!route_allowed("DELETE", "/api/invoices"));
        assert!(!route_allowed("GET", "/api/invoices/settings/ksef-token"));
        assert!(!route_allowed("PUT", "/api/invoices/settings"));
        assert!(!route_allowed("GET", "/api/invoices/inv_xyz"));
        assert!(!route_allowed("GET", "/api/invoices/../cases"));
        assert!(!route_allowed("GET", &format!("/api/invoices/{id}/issue")));
        assert!(!route_allowed("POST", &format!("/api/invoices/{id}/send")));
    }

    #[test]
    fn allowlist_admits_document_fit_check() {
        // Pasek okna modelu i blokada zbyt dużych plików przed wysłaniem.
        assert!(route_allowed("POST", "/api/sessions/document-fit"));
        assert!(!route_allowed("GET", "/api/sessions/document-fit"));
    }

    #[test]
    fn allowlist_admits_download_save() {
        // Zapis wygenerowanego pisma w folderze Pobrane (WebView nie pobiera blob URL).
        assert!(route_allowed("POST", "/api/downloads/save"));
        assert!(!route_allowed("GET", "/api/downloads/save"));
    }

    #[test]
    fn allowlist_admits_skill_channel_routes() {
        assert!(route_allowed("GET", "/api/skills/channel/status"));
        assert!(route_allowed("POST", "/api/skills/channel/refresh"));
        assert!(!route_allowed("POST", "/api/skills/channel/status"));
        assert!(!route_allowed("GET", "/api/skills/channel/refresh"));
        assert!(route_allowed("GET", "/api/skills/auto-update"));
        assert!(route_allowed("PUT", "/api/skills/auto-update"));
        assert!(!route_allowed("DELETE", "/api/skills/auto-update"));
        assert!(route_allowed("POST", "/api/skills/auto-update/run"));
        assert!(!route_allowed("GET", "/api/skills/auto-update/run"));
    }

    #[test]
    fn long_running_local_ai_routes_have_extended_proxy_timeouts() {
        let session = Request::builder()
            .method("POST")
            .uri("/api/sessions/execute")
            .body(Vec::new())
            .expect("session request");
        assert_eq!(
            proxy_read_timeout(&session),
            Duration::from_secs(AI_SESSION_PROXY_READ_TIMEOUT_SECS)
        );

        let generate = Request::builder()
            .method("POST")
            .uri("/api/cases/case_0123456789abcdef/artifacts/generate")
            .body(Vec::new())
            .expect("document generation request");
        assert_eq!(
            proxy_read_timeout(&generate),
            Duration::from_secs(AI_SESSION_PROXY_READ_TIMEOUT_SECS)
        );
        let empty_case = Request::builder()
            .method("POST")
            .uri("/api/cases//artifacts/generate")
            .body(Vec::new())
            .expect("empty case request");
        assert_eq!(
            proxy_read_timeout(&empty_case),
            Duration::from_secs(DEFAULT_PROXY_READ_TIMEOUT_SECS)
        );

        let login = Request::builder()
            .method("POST")
            .uri("/api/provider-accounts/anthropic/login")
            .body(Vec::new())
            .expect("account login request");
        assert_eq!(
            proxy_read_timeout(&login),
            Duration::from_secs(
                PROVIDER_ACCOUNT_LOGIN_PROXY_READ_TIMEOUT_SECS
            )
        );

        let start = Request::builder()
            .method("POST")
            .uri("/api/local-models/start")
            .body(Vec::new())
            .expect("start request");
        assert_eq!(
            proxy_read_timeout(&start),
            Duration::from_secs(
                LOCAL_MODEL_START_PROXY_READ_TIMEOUT_SECS
            )
        );

        let mcp_search = Request::builder()
            .method("POST")
            .uri("/api/mcp-search/query")
            .body(Vec::new())
            .expect("mcp search request");
        assert_eq!(
            proxy_read_timeout(&mcp_search),
            Duration::from_secs(MCP_SEARCH_PROXY_READ_TIMEOUT_SECS)
        );

        for path in [
            "/api/local-models/provision",
            "/api/local-models/repair",
            "/api/local-models/update/apply",
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(path)
                .body(Vec::new())
                .expect("maintenance request");
            assert_eq!(
                proxy_read_timeout(&request),
                Duration::from_secs(
                    LOCAL_MODEL_MAINTENANCE_PROXY_READ_TIMEOUT_SECS
                )
            );
        }

        for path in [
            "/api/documents/review",
            "/api/documents/ingest",
            "/api/documents/doc_abc/finalize",
            "/api/documents/doc_abc/detect",
            "/api/documents/doc_abc/correct",
            "/api/documents/doc_abc/pages/2/text",
            "/api/cases/case_1/files/up_1/process",
            "/api/cases/case_1/files/up_1/members/f_1/process",
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(path)
                .body(Vec::new())
                .expect("document processing request");
            assert_eq!(
                proxy_read_timeout(&request),
                Duration::from_secs(
                    DOCUMENT_PROCESSING_PROXY_READ_TIMEOUT_SECS
                )
            );
        }
        let listing = Request::builder()
            .method("POST")
            .uri("/api/cases/case_1/files")
            .body(Vec::new())
            .expect("upload request");
        assert_eq!(
            proxy_read_timeout(&listing),
            Duration::from_secs(DEFAULT_PROXY_READ_TIMEOUT_SECS)
        );

        let ordinary = Request::builder()
            .method("GET")
            .uri("/api/cases")
            .body(Vec::new())
            .expect("ordinary request");
        assert_eq!(
            proxy_read_timeout(&ordinary),
            Duration::from_secs(DEFAULT_PROXY_READ_TIMEOUT_SECS)
        );
    }

    #[test]
    fn provider_credentials_require_explicit_keyring_opt_in() {
        let memory = provider_credential_from_request(
            "PUT",
            "/api/admin/providers/openai/credential",
            br#"{"apiKey":"memory-key-123456","persistence":"PROCESS_MEMORY"}"#,
        )
        .expect("memory request")
        .expect("provider operation");
        match memory.1 {
            ProviderCredentialOperation::Set {
                mut api_key,
                persist,
            } => {
                assert!(!persist);
                assert_eq!(api_key, "memory-key-123456");
                unsafe_zero_string(&mut api_key);
            }
            ProviderCredentialOperation::Delete => {
                panic!("unexpected delete");
            }
        }

        let persistent = provider_credential_from_request(
            "PUT",
            "/api/admin/providers/openai/credential",
            br#"{"apiKey":"stored-key-123456","persistence":"OS_KEYRING"}"#,
        )
        .expect("persistent request")
        .expect("provider operation");
        match persistent.1 {
            ProviderCredentialOperation::Set {
                mut api_key,
                persist,
            } => {
                assert!(persist);
                assert_eq!(api_key, "stored-key-123456");
                unsafe_zero_string(&mut api_key);
            }
            ProviderCredentialOperation::Delete => {
                panic!("unexpected delete");
            }
        }

        assert!(
            provider_credential_from_request(
                "PUT",
                "/api/admin/providers/openai/credential",
                br#"{"apiKey":"bad-key-123456","persistence":"UNKNOWN"}"#,
            )
            .is_err()
        );
    }

    #[test]
    fn restoring_a_stored_credential_keeps_it_in_the_os_keyring() {
        let body = serde_json::to_vec(
            &restore_credential_body("stored-key-123456"),
        )
        .expect("restore body");

        let parsed = provider_credential_from_request(
            "PUT",
            "/api/admin/providers/openai/credential",
            &body,
        )
        .expect("restore request")
        .expect("provider operation");

        match parsed.1 {
            ProviderCredentialOperation::Set {
                mut api_key,
                persist,
            } => {
                assert!(
                    persist,
                    "restoring a keyring credential must re-persist it, not delete it"
                );
                assert_eq!(api_key, "stored-key-123456");
                unsafe_zero_string(&mut api_key);
            }
            ProviderCredentialOperation::Delete => {
                panic!("restore must not be treated as a delete");
            }
        }
    }

    #[test]
    fn account_oauth_credentials_require_explicit_keyring_opt_in() {
        let memory = account_oauth_credential_from_request(
            "PUT",
            "/api/admin/provider-accounts/anthropic/oauth-token",
            br#"{"token":"oauth-token-abcdefghijklmnopqrstuvwxyz","persistence":"PROCESS_MEMORY"}"#,
        )
        .expect("oauth memory request")
        .expect("oauth operation");
        match memory {
            ProviderCredentialOperation::Set {
                mut api_key,
                persist,
            } => {
                assert!(!persist);
                assert!(api_key.starts_with("oauth-token-"));
                unsafe_zero_string(&mut api_key);
            }
            ProviderCredentialOperation::Delete => {
                panic!("unexpected delete");
            }
        }

        let persistent = account_oauth_credential_from_request(
            "PUT",
            "/api/admin/provider-accounts/anthropic/oauth-token",
            br#"{"token":"oauth-token-abcdefghijklmnopqrstuvwxyz","persistence":"OS_KEYRING"}"#,
        )
        .expect("oauth persistent request")
        .expect("oauth operation");
        match persistent {
            ProviderCredentialOperation::Set {
                mut api_key,
                persist,
            } => {
                assert!(persist);
                unsafe_zero_string(&mut api_key);
            }
            ProviderCredentialOperation::Delete => {
                panic!("unexpected delete");
            }
        }
    }

    #[test]
    fn managed_password_setup_uses_native_secret_injection() {
        let body = br#"{"currentPassword":"__LEX_NATIVE_REAUTH__","newPassword":"user-password-123456789"}"#;
        assert!(
            managed_password_setup_from_request(
                "POST",
                "/api/auth/password",
                body,
            )
            .expect("setup detection")
        );

        let mut request = Request::builder()
            .method("POST")
            .uri("/api/auth/password")
            .body(body.to_vec())
            .expect("request");
        inject_managed_password(
            "/api/auth/password",
            &mut request,
            "managed-bootstrap-secret",
        )
        .expect("secret injection");
        let value: Value =
            serde_json::from_slice(request.body())
                .expect("json");
        assert_eq!(
            value
                .get("currentPassword")
                .and_then(Value::as_str),
            Some("managed-bootstrap-secret")
        );
        assert_eq!(
            value
                .get("newPassword")
                .and_then(Value::as_str),
            Some("user-password-123456789")
        );
    }

    #[test]
    fn support_response_token_is_removed_before_webview() {
        let raw = br#"{"serviceToken":"abcdefghijklmnopqrstuvwxyz0123456789SERVICE","session":{"sessionId":"support_abc","role":"SERVICE"}}"#;
        let (token, sanitized) =
            extract_and_strip_service_token(raw)
                .expect("support response")
                .expect("service token");
        assert_eq!(
            token,
            "abcdefghijklmnopqrstuvwxyz0123456789SERVICE"
        );
        let value: Value =
            serde_json::from_slice(&sanitized)
                .expect("sanitized json");
        assert!(
            value.get("serviceToken").is_none()
        );
        assert_eq!(
            value
                .get("session")
                .and_then(|session|
                    session.get("role")
                )
                .and_then(Value::as_str),
            Some("SERVICE")
        );
    }

    #[test]
    fn service_routes_do_not_require_user_session() {
        assert!(!requires_session(
            "/api/support/me"
        ));
        assert!(!requires_session(
            "/api/support/diagnostics"
        ));
        assert!(requires_session(
            "/api/admin/support/activate"
        ));
    }

    #[test]
    fn auth_response_token_is_removed_before_webview() {
        let raw = br#"{"user":{"userId":"u"},"session":{"sessionId":"s"},"sessionToken":"abcdefghijklmnopqrstuvwxyz0123456789TOKEN"}"#;
        let (token, sanitized) = extract_and_strip_session_token(raw)
            .expect("valid response")
            .expect("token present");
        assert!(token.contains("TOKEN"));
        let text = String::from_utf8(sanitized).expect("utf8");
        assert!(!text.contains("sessionToken"));
        assert!(!text.contains("TOKEN"));
    }

    #[test]
    fn bridge_session_is_native_only() {
        let bridge = RuntimeBridge::new().expect("bridge");
        assert!(!bridge.has_session());
        bridge.replace_session("x".repeat(64));
        assert!(bridge.has_session());
        bridge.clear_session();
        assert!(!bridge.has_session());
    }

    #[test]
    fn runtime_address_parser_is_loopback_only() {
        assert!(parse_loopback_address("127.0.0.1:4317").is_ok());
        assert!(parse_loopback_address("0.0.0.0:4317").is_err());
        assert!(parse_loopback_address("192.168.1.10:4317").is_err());
    }

    // A runtime that starts but never announces its address (a slow disk, an antivirus scan, the
    // first build of the database).
    #[cfg(unix)]
    fn silent_runtime(name: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = std::env::temp_dir().join(format!("lex-silent-{name}-{}", std::process::id()));
        std::fs::write(&path, "#!/bin/sh\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    fn start_silent(bridge: &Arc<RuntimeBridge>, executable: &Path, limit: Duration) -> thread::JoinHandle<Result<(), String>> {
        let handle = {
            let bridge = Arc::clone(bridge);
            let executable = executable.to_path_buf();
            thread::spawn(move || bridge.start_executable(&executable, "token".to_string(), 0, limit))
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while bridge.state.try_lock().map(|state| state.child.is_none()).unwrap_or(true) {
            assert!(std::time::Instant::now() < deadline, "state is held during the start");
            thread::sleep(Duration::from_millis(10));
        }
        handle
    }

    #[cfg(unix)]
    #[test]
    fn window_thread_never_waits_for_a_runtime_that_is_starting() {
        let executable = silent_runtime("status");
        let bridge = Arc::new(RuntimeBridge::new().unwrap());
        let start = start_silent(&bridge, &executable, Duration::from_secs(20));

        let asked = std::time::Instant::now();
        assert_eq!(bridge.start_error(), None);
        assert!(asked.elapsed() < Duration::from_millis(500));

        // Closing the window during the start ends the runtime at once.
        bridge.shutdown().unwrap();
        assert!(asked.elapsed() < Duration::from_secs(3));
        assert_eq!(start.join().unwrap(), Err("DESKTOP_RUNTIME_START_CANCELLED".to_string()));
        assert!(asked.elapsed() < Duration::from_secs(3));
        let state = bridge.state.lock().unwrap();
        assert!(state.child.is_none() && state.address.is_none());
        let _ = std::fs::remove_file(&executable);
    }

    #[cfg(unix)]
    #[test]
    fn silent_runtime_is_ended_after_the_limit_and_not_started_after_a_shutdown() {
        let executable = silent_runtime("limit");
        let bridge = Arc::new(RuntimeBridge::new().unwrap());
        let start = start_silent(&bridge, &executable, Duration::from_millis(300));
        assert_eq!(start.join().unwrap(), Err("DESKTOP_RUNTIME_START_TIMEOUT".to_string()));
        assert!(bridge.state.lock().unwrap().child.is_none());

        bridge.shutdown().unwrap();
        assert_eq!(
            bridge.start_executable(&executable, "token".to_string(), 0, Duration::from_secs(20)),
            Err("DESKTOP_RUNTIME_START_CANCELLED".to_string())
        );
        let _ = std::fs::remove_file(&executable);
    }

    #[cfg(unix)]
    #[test]
    fn closing_does_not_wait_for_a_process_that_does_not_end() {
        let mut child = Command::new("sleep").arg("30").spawn().unwrap();
        let asked = std::time::Instant::now();
        assert!(!super::wait_at_most(&mut child, Duration::from_millis(200)));
        assert!(asked.elapsed() < Duration::from_secs(2));
        child.kill().unwrap();
        assert!(super::wait_at_most(&mut child, Duration::from_secs(5)));
    }

    // A plain `#[tauri::command] fn` runs on the window's own thread. Only the stubs that return
    // a constant may; anything that waits (a process, a lock, a file) needs `command(async)`.
    #[test]
    fn commands_that_may_wait_do_not_run_on_the_window_thread() {
        let source = include_str!("lib.rs").replace("\r\n", "\n");
        let plain: Vec<&str> = source
            .split("#[tauri::command]\nfn ")
            .skip(1)
            .filter_map(|rest| rest.split('(').next())
            .collect();
        assert_eq!(plain, ["component_setup_status", "component_setup_start", "component_setup_finish"]);
    }
}
