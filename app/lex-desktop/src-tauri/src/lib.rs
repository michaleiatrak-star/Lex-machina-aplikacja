#[cfg(any(target_os = "macos", target_os = "linux"))]
mod component_setup;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use component_setup::{component_setup_status, component_setup_start, component_setup_finish};
mod trust_boundary;

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
};
use tauri::Manager;
use trust_boundary::RuntimeBridge;

fn is_allowed_external_url(url: &str) -> bool {
    let normalized = url.trim().to_ascii_lowercase();
    normalized.starts_with("https://")
        && !normalized.contains('\r')
        && !normalized.contains('\n')
}

fn valid_workspace_open_token(token: &str) -> bool {
    if token.contains('/')
        || token.contains('\\')
        || token.contains('\r')
        || token.contains('\n')
        || token.contains("..")
    {
        return false;
    }
    let Some(rest) = token.strip_prefix("open_") else {
        return false;
    };
    let (hex, extension) = match rest.split_once('.') {
        Some((hex, extension)) => (hex, Some(extension)),
        None => (rest, None),
    };
    if hex.len() != 32
        || !hex.bytes().all(|value| value.is_ascii_hexdigit())
    {
        return false;
    }
    // Domyślny program uruchamia się tylko dla dokumentów i obrazów, nigdy dla pliku
    // wykonywalnego (.exe, .bat, .hta, .command) ani dokumentu z makrami.
    extension.is_some_and(|value| OPEN_ALLOWED_EXTENSIONS.contains(&value))
}

// Zgodne z OPEN_ALLOWED_EXTENSIONS w lex-runtime/src/http/workspace-routes.ts.
const OPEN_ALLOWED_EXTENSIONS: &[&str] = &[
    "pdf", "docx", "doc", "odt", "rtf", "txt", "md", "csv", "xlsx", "xls", "ods", "pptx", "ppt",
    "odp", "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff",
];

fn workspace_open_root() -> PathBuf {
    env::temp_dir().join("LexMachinaOpen")
}

/// Przy zamknięciu aplikacji usuwa odszyfrowane kopie "Otwórz w programie" (best-effort:
/// plik wciąż otwarty w innym programie na Windows zostaje do następnego otwarcia).
fn wipe_workspace_open_copies(root: &Path) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name.starts_with("open_") && entry.file_type().is_ok_and(|kind| kind.is_file()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

// Katalog stagingu aktualizacji jak w runtime (os.tmpdir(): najpierw TEMP) i runnerze
// ($env:TEMP). env::temp_dir() czyta najpierw TMP, więc przy różnych TMP i TEMP
// paragon nie był znajdowany (APPLICATION_UPDATE_RECEIPT_MISSING).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn update_staging_root(temp: Option<std::ffi::OsString>) -> PathBuf {
    temp.filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(env::temp_dir)
        .join("LexMachinaUpdate")
}

// Where the update runner keeps its journal and log (app-update-transaction.ps1): the
// start log of the runner's own process sits next to them.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn update_log_dir(
    local_app_data: Option<std::ffi::OsString>,
    temp: Option<std::ffi::OsString>,
) -> PathBuf {
    match local_app_data.filter(|value| !value.is_empty()) {
        Some(root) => PathBuf::from(root).join("LexMachina"),
        None => update_staging_root(temp),
    }
}

/// The last bytes of the runner's start log, one line, for the error shown to the user.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn start_log_tail(text: &str) -> String {
    let flat: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    let start = flat
        .char_indices()
        .rev()
        .nth(399)
        .map(|(index, _)| index)
        .unwrap_or(0);
    flat[start..].to_string()
}

/// The plain form of a verbatim Windows path (`\\?\C:\x` -> `C:\x`, `\\?\UNC\s\x` ->
/// `\\s\x`): Tauri's resource directory comes verbatim, and Windows PowerShell 5.1 then has a
/// `$PSScriptRoot` its own `Join-Path` rejects; the update stopped before its first line.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn plain_windows_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

fn valid_update_receipt_token(token: &str) -> bool {
    if token.len() < 16
        || token.len() > 180
        || !token.starts_with("update_")
        || !token.ends_with(".json")
        || token.contains('/')
        || token.contains('\\')
        || token.contains(':')
        || token.contains("..")
        || token.contains('\r')
        || token.contains('\n')
    {
        return false;
    }
    token.bytes().all(|byte| {
        byte.is_ascii_alphanumeric()
            || matches!(byte, b'_' | b'-' | b'.')
    })
}

fn authorized_workspace_open_path(token: &str) -> Result<PathBuf, String> {
    if !valid_workspace_open_token(token) {
        return Err("WORKSPACE_OPEN_TOKEN_INVALID".to_string());
    }
    let root = workspace_open_root();
    let root = root
        .canonicalize()
        .map_err(|_| "WORKSPACE_OPEN_ROOT_MISSING".to_string())?;
    let target = root.join(token);
    let target = target
        .canonicalize()
        .map_err(|_| "WORKSPACE_OPEN_FILE_MISSING".to_string())?;
    if !target.starts_with(&root) || !target.is_file() {
        return Err("WORKSPACE_OPEN_PATH_NOT_ALLOWED".to_string());
    }
    Ok(target)
}

fn launch_default_handler(target: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let child = Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(target)
        .spawn();

    #[cfg(target_os = "macos")]
    let child = Command::new("open")
        .arg(target)
        .spawn();

    #[cfg(all(unix, not(target_os = "macos")))]
    let child = Command::new("xdg-open")
        .arg(target)
        .spawn();

    let child = child.map_err(|_| "DEFAULT_HANDLER_LAUNCH_FAILED".to_string())?;
    settle_launch(child, std::time::Duration::from_secs(2))
}

/// The system's launcher ends only once the program has started: a cold Word took many seconds and
/// "Otwórz w Wordzie" stood still (user 2026-12-24). A refusal comes at once; a launcher still
/// running after `limit` is starting the program, and is left to end by itself.
fn settle_launch(mut child: std::process::Child, limit: std::time::Duration) -> Result<(), String> {
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(None) if started.elapsed() < limit => {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Ok(None) => {
                std::thread::spawn(move || child.wait());
                return Ok(());
            }
            _ => return Err("DEFAULT_HANDLER_LAUNCH_FAILED".to_string()),
        }
    }
}

// "Zapisz jako" (user, 2026-12-08: the place of an export chosen like the place of an import).
// Only the main window may ask; the dialog runs off the async runtime, as it blocks until closed.
// None when the user cancels.
#[tauri::command]
async fn choose_save_path(
    app: tauri::AppHandle,
    webview: tauri::WebviewWindow,
    filename: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    if webview.label() != trust_boundary::MAIN_WEBVIEW_LABEL {
        return Err("SAVE_DIALOG_NOT_ALLOWED".to_string());
    }
    let name: String = filename
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\'))
        .take(200)
        .collect();
    let mut dialog = app.dialog().file().set_parent(&webview).set_file_name(if name.is_empty() { "eksport".to_string() } else { name });
    let extensions: Vec<String> = extensions
        .unwrap_or_default()
        .into_iter()
        .filter(|e| !e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .collect();
    if !extensions.is_empty() {
        let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(filter_name.unwrap_or_else(|| "Plik".to_string()), &refs);
    }
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await
        .map_err(|_| "SAVE_DIALOG_FAILED".to_string())?;
    match picked {
        None => Ok(None),
        Some(path) => path
            .into_path()
            .map(|p| Some(p.to_string_lossy().into_owned()))
            .map_err(|_| "SAVE_DIALOG_PATH_INVALID".to_string()),
    }
}

// `command(async)`: off the window's thread; a plain command there stops the whole window while it waits.
#[tauri::command(async)]
fn open_external_url(url: String) -> Result<(), String> {
    if !is_allowed_external_url(&url) {
        return Err("EXTERNAL_URL_NOT_ALLOWED".to_string());
    }

    #[cfg(target_os = "windows")]
    let status = Command::new("rundll32.exe")
        .arg("url.dll,FileProtocolHandler")
        .arg(&url)
        .status();

    #[cfg(target_os = "macos")]
    let status = Command::new("open")
        .arg(&url)
        .status();

    #[cfg(all(unix, not(target_os = "macos")))]
    let status = Command::new("xdg-open")
        .arg(&url)
        .status();

    let status = status
        .map_err(|_| "EXTERNAL_BROWSER_LAUNCH_FAILED".to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("EXTERNAL_BROWSER_LAUNCH_FAILED".to_string())
    }
}

/// Why the local runtime did not start, the log to send, and whether a repair can run.
// `command(async)`: off the window's thread; a plain command there stops the whole window while it waits.
#[tauri::command(async)]
fn runtime_start_status(bridge: tauri::State<'_, Arc<RuntimeBridge>>) -> serde_json::Value {
    serde_json::json!({
        "error": bridge.start_error(),
        "logPath": trust_boundary::runtime_log_path().map(|path| path.display().to_string()),
        "repairAvailable": cfg!(any(target_os = "macos", target_os = "linux"))
    })
}

/// macOS and Linux: repair uses the same visible preparation window as first installation.
// `command(async)`: off the window's thread; a plain command there stops the whole window while it waits.
#[tauri::command(async)]
fn runtime_repair(app: tauri::AppHandle, bridge: tauri::State<'_, Arc<RuntimeBridge>>) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        bridge.shutdown()?;
        let state = Arc::clone(&app.state::<Arc<component_setup::SetupState>>());
        component_setup::start(app, state)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = app;
        let _ = bridge;
        Err("RUNTIME_REPAIR_PLATFORM_UNSUPPORTED".to_string())
    }
}

// Weryfikacja sn.pl: użytkownik sam rozwiązuje captcha (Imperva) w oknie sn.pl; aplikacja
// odczytuje tylko ciasteczka tej sesji i przekazuje je konektorowi SN. Strona zdalna nie ma IPC.
const SN_VERIFICATION_LABEL: &str = "sn-verification";
const SN_VERIFICATION_URL: &str = "https://www.sn.pl/pl/wyszukiwarka-orzeczen";

fn is_sn_url(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && matches!(url.host_str(), Some("www.sn.pl") | Some("sn.pl"))
}

fn valid_cookie_part(name: &str, value: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
        && value.len() <= 4096
        && !value
            .bytes()
            .any(|byte| matches!(byte, b';' | b'\r' | b'\n'))
}

fn cookie_header<'a>(pairs: impl Iterator<Item = (&'a str, &'a str)>) -> String {
    pairs
        .filter(|(name, value)| valid_cookie_part(name, value))
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("; ")
}

// `minimized`: the window opens minimized and unfocused; a check that passes on its own in a real
// browser engine needs nothing from the user. The application shows it (verification_window_show)
// only when the check waits for the user (a captcha). Without `minimized` the window is shown.
#[tauri::command]
async fn sn_verification_open(app: tauri::AppHandle, minimized: Option<bool>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SN_VERIFICATION_LABEL) {
        if minimized.unwrap_or(false) {
            return Ok(());
        }
        let _ = window.unminimize();
        return window
            .set_focus()
            .map_err(|_| "SN_VERIFICATION_WINDOW_FAILED".to_string());
    }
    let url = SN_VERIFICATION_URL
        .parse::<tauri::Url>()
        .map_err(|_| "SN_VERIFICATION_URL_INVALID".to_string())?;
    let quiet = minimized.unwrap_or(false);
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        SN_VERIFICATION_LABEL,
        tauri::WebviewUrl::External(url),
    )
    .title("Weryfikacja sn.pl - rozwiaz captcha, potem kliknij Gotowe w Lex Machina")
    .inner_size(1000.0, 760.0)
    .focused(!quiet)
    .on_navigation(is_sn_url)
    .build()
    .map_err(|error| format!("SN_VERIFICATION_WINDOW_FAILED:{error}"))?;
    if quiet {
        let _ = window.minimize();
    }
    Ok(())
}

// A verification window opened minimized, brought to the front: its check waits for the user.
#[tauri::command]
async fn verification_window_show(
    app: tauri::AppHandle,
    kind: String,
    slot: Option<u32>,
) -> Result<(), String> {
    let label = match kind.as_str() {
        "sn" => SN_VERIFICATION_LABEL.to_string(),
        "wokanda" => wokanda_label(slot),
        "law-source" => LAW_SOURCE_VERIFICATION_LABEL.to_string(),
        _ => return Err("VERIFICATION_WINDOW_UNKNOWN".to_string()),
    };
    let window = app
        .get_webview_window(&label)
        .ok_or_else(|| "VERIFICATION_WINDOW_MISSING".to_string())?;
    let _ = window.unminimize();
    window
        .set_focus()
        .map_err(|_| "VERIFICATION_WINDOW_FAILED".to_string())
}

// A verification window whose check has passed goes back to the background, minimized: the window of
// a source read through it (BIP RPO, Rzecznik Finansowy) stays open for the download (user 2026-12-04:
// the RPO window came up and never went away).
#[tauri::command]
async fn verification_window_minimize(app: tauri::AppHandle, kind: String) -> Result<(), String> {
    let label = match kind.as_str() {
        "sn" => SN_VERIFICATION_LABEL,
        "law-source" => LAW_SOURCE_VERIFICATION_LABEL,
        _ => return Err("VERIFICATION_WINDOW_UNKNOWN".to_string()),
    };
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.minimize();
    }
    Ok(())
}

// Odczyt ciasteczek okna sn.pl jako nagłówek Cookie. Async: na Windows odczyt WebView2
// w komendzie synchronicznej blokuje się (wry#583).
fn sn_cookie_header(app: &tauri::AppHandle) -> Result<String, String> {
    let window = app
        .get_webview_window(SN_VERIFICATION_LABEL)
        .ok_or_else(|| "SN_VERIFICATION_WINDOW_MISSING".to_string())?;
    let url = SN_VERIFICATION_URL
        .parse::<tauri::Url>()
        .map_err(|_| "SN_VERIFICATION_URL_INVALID".to_string())?;
    let cookies = window
        .cookies_for_url(url)
        .map_err(|_| "SN_VERIFICATION_COOKIES_FAILED".to_string())?;
    Ok(cookie_header(
        cookies.iter().map(|cookie| (cookie.name(), cookie.value())),
    ))
}

// Auto-„Gotowe”: odczyt ciasteczek BEZ zamykania okna — aplikacja sonduje nimi snproxy
// i dopiero po potwierdzeniu zamyka okno (sn_verification_close). Pusty wynik = brak sesji.
#[tauri::command]
async fn sn_verification_cookies(app: tauri::AppHandle) -> Result<String, String> {
    sn_cookie_header(&app)
}

// Ręczne „Gotowe”: odczyt ciasteczek i zamknięcie okna (zapas, gdy auto-sonda nie zdążyła).
#[tauri::command]
async fn sn_verification_finish(app: tauri::AppHandle) -> Result<String, String> {
    let header = sn_cookie_header(&app)?;
    if let Some(window) = app.get_webview_window(SN_VERIFICATION_LABEL) {
        let _ = window.close();
    }
    if header.is_empty() {
        return Err("SN_VERIFICATION_NO_COOKIES".to_string());
    }
    Ok(header)
}

// Zamknięcie okna sn.pl po udanej auto-sondzie (sesja już zapisana po stronie runtime).
#[tauri::command]
async fn sn_verification_close(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SN_VERIFICATION_LABEL) {
        let _ = window.close();
    }
    Ok(())
}

// Weryfikacja wokandy sądu (jak sn.pl): użytkownik sam przechodzi weryfikację przeglądarki
// w oknie strony sądu; aplikacja odczytuje tylko ciasteczka tej sesji i przekazuje je runtime.
// Okno zostaje w domenie tego sądu (sądy powszechne: *.sa|so|sr.gov.pl); strona nie ma IPC.
const WOKANDA_VERIFICATION_LABEL: &str = "wokanda-verification";
// Bulk verification (settings, courts without access): up to this many court windows at once.
const WOKANDA_MAX_SLOTS: u32 = 10;

fn wokanda_label(slot: Option<u32>) -> String {
    match slot {
        Some(slot) if slot < WOKANDA_MAX_SLOTS => format!("{WOKANDA_VERIFICATION_LABEL}-{slot}"),
        _ => WOKANDA_VERIFICATION_LABEL.to_string(),
    }
}

fn court_host(host: &str) -> Option<String> {
    let bare = host.strip_prefix("www.").unwrap_or(host).to_ascii_lowercase();
    let mut parts = bare.rsplitn(4, '.');
    let (gov_pl_pl, gov, level, name) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    let valid_name = !name.is_empty()
        && name.len() <= 63
        && name.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    (gov_pl_pl == "pl" && gov == "gov" && matches!(level, "sa" | "so" | "sr") && valid_name).then_some(bare)
}

fn wokanda_court_url(raw: &str) -> Result<tauri::Url, String> {
    let url = raw
        .parse::<tauri::Url>()
        .map_err(|_| "WOKANDA_VERIFICATION_URL_INVALID".to_string())?;
    if url.scheme() != "https" || url.host_str().and_then(court_host).is_none() {
        return Err("WOKANDA_VERIFICATION_URL_INVALID".to_string());
    }
    Ok(url)
}

// `minimized`: as sn_verification_open (most courts' browser check passes on its own).
#[tauri::command]
async fn wokanda_verification_open(
    app: tauri::AppHandle,
    url: String,
    minimized: Option<bool>,
    slot: Option<u32>,
) -> Result<(), String> {
    let target = wokanda_court_url(&url)?;
    let court = target.host_str().and_then(court_host).unwrap_or_default();
    let label = wokanda_label(slot);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.close();
    }
    let quiet = minimized.unwrap_or(false);
    // The windows of one round in a cascade, so each court's check is visible.
    let offset = f64::from(slot.unwrap_or(0) % WOKANDA_MAX_SLOTS) * 28.0;
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        &label,
        tauri::WebviewUrl::External(target),
    )
    .title(format!(
        "Weryfikacja wokandy: {court} - przejdz weryfikacje, okno zamknie sie samo"
    ))
    .inner_size(1000.0, 760.0)
    .position(60.0 + offset, 40.0 + offset)
    .focused(!quiet)
    .on_navigation(move |next| {
        next.scheme() == "https" && next.host_str().and_then(court_host).as_deref() == Some(court.as_str())
    })
    .build()
    .map_err(|error| format!("WOKANDA_VERIFICATION_WINDOW_FAILED:{error}"))?;
    if quiet {
        let _ = window.minimize();
    }
    Ok(())
}


// Ciasteczka okna sądu dla adresu tego sądu, jako nagłówek Cookie (bez zamykania okna).
#[tauri::command]
async fn wokanda_verification_cookies(
    app: tauri::AppHandle,
    url: String,
    slot: Option<u32>,
) -> Result<String, String> {
    let target = wokanda_court_url(&url)?;
    let window = app
        .get_webview_window(&wokanda_label(slot))
        .ok_or_else(|| "WOKANDA_VERIFICATION_WINDOW_MISSING".to_string())?;
    let cookies = window
        .cookies_for_url(target)
        .map_err(|_| "WOKANDA_VERIFICATION_COOKIES_FAILED".to_string())?;
    Ok(cookie_header(
        cookies.iter().map(|cookie| (cookie.name(), cookie.value())),
    ))
}

// The address the court's window shows now (the user may have reached the wokanda by another link
// than the register's): only an https address of that court.
#[tauri::command]
async fn wokanda_verification_url(
    app: tauri::AppHandle,
    slot: Option<u32>,
) -> Result<String, String> {
    let window = app
        .get_webview_window(&wokanda_label(slot))
        .ok_or_else(|| "WOKANDA_VERIFICATION_WINDOW_MISSING".to_string())?;
    let url = window
        .url()
        .map_err(|_| "WOKANDA_VERIFICATION_URL_FAILED".to_string())?;
    if url.scheme() != "https" || url.host_str().and_then(court_host).is_none() {
        return Err("WOKANDA_VERIFICATION_URL_FAILED".to_string());
    }
    Ok(url.to_string())
}

#[tauri::command]
async fn wokanda_verification_close(
    app: tauri::AppHandle,
    slot: Option<u32>,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&wokanda_label(slot)) {
        let _ = window.close();
    }
    Ok(())
}

// Official law sources behind a bot check (as sn.pl and the courts' wokanda): the user passes the check
// in the source's own window; the application reads only that host's cookies. Closed list of hosts,
// kept in step with lex-runtime/src/eli/law-source-sessions.ts; the window stays on that host.
const LAW_SOURCE_VERIFICATION_LABEL: &str = "law-source-verification";
const LAW_SOURCE_HOSTS: &[&str] = &[
    "www.nysenate.gov",
    "nmonesource.com",
    "leginfo.legislature.ca.gov",
    "www.oscn.net",
    "www.capitol.hawaii.gov",
    // Startpage search on the user's session (its check, Anubis, passed by the user; off by default).
    "www.startpage.com",
];

fn law_source_url(raw: &str) -> Result<(tauri::Url, &'static str), String> {
    let url = raw
        .parse::<tauri::Url>()
        .map_err(|_| "LAW_SOURCE_URL_INVALID".to_string())?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let known = LAW_SOURCE_HOSTS
        .iter()
        .find(|item| host == **item || host == format!("www.{item}") || format!("www.{host}") == **item)
        .copied();
    match known {
        Some(item) if url.scheme() == "https" => Ok((url, item)),
        _ => Err("LAW_SOURCE_URL_INVALID".to_string()),
    }
}

// An auxiliary page (R2B/R3: an article, a commentary, an authority's or a chamber's site) whose bot
// check the runtime met while answering: any public https site by its name, never an address, a
// local name or another port. The window stays on that site and only its cookies are read.
fn page_check_url(raw: &str) -> Result<(tauri::Url, String), String> {
    let url = raw
        .parse::<tauri::Url>()
        .map_err(|_| "LAW_SOURCE_URL_INVALID".to_string())?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let public_name = !host.is_empty()
        && !host.starts_with('[')
        && host.parse::<std::net::IpAddr>().is_err()
        && host.contains('.')
        && !host.ends_with(".local")
        && !host.ends_with(".localhost")
        && !host.ends_with(".internal")
        && host != "localhost"
        && host
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-');
    if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() || !public_name {
        return Err("LAW_SOURCE_URL_INVALID".to_string());
    }
    Ok((url, host))
}

// A listed law source (its fixed host) or an auxiliary page met while answering.
fn verification_page_url(raw: &str) -> Result<(tauri::Url, String), String> {
    match law_source_url(raw) {
        Ok((url, item)) => Ok((url, item.to_string())),
        Err(_) => page_check_url(raw),
    }
}

fn law_source_same_site(next: &tauri::Url, item: &str) -> bool {
    let host = next.host_str().unwrap_or_default().to_ascii_lowercase();
    let bare = item.strip_prefix("www.").unwrap_or(item);
    next.scheme() == "https" && (host == bare || host.ends_with(&format!(".{bare}")))
}

#[tauri::command]
async fn law_source_verification_open(
    app: tauri::AppHandle,
    url: String,
    minimized: Option<bool>,
) -> Result<(), String> {
    let (target, item) = verification_page_url(&url)?;
    if let Some(window) = app.get_webview_window(LAW_SOURCE_VERIFICATION_LABEL) {
        let _ = window.close();
        // close() only requests closing: a new window under the same label fails while the old one
        // still exists, so the source's window was not opened again (user 2026-12-03, BIP RPO).
        for _ in 0..50 {
            if app.get_webview_window(LAW_SOURCE_VERIFICATION_LABEL).is_none() {
                break;
            }
            let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(100))).await;
        }
        if let Some(stale) = app.get_webview_window(LAW_SOURCE_VERIFICATION_LABEL) {
            let _ = stale.destroy();
        }
    }
    let quiet = minimized.unwrap_or(false);
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        LAW_SOURCE_VERIFICATION_LABEL,
        tauri::WebviewUrl::External(target),
    )
    .title("Weryfikacja zrodla prawa - przejdz weryfikacje, pytanie ponowi sie samo")
    .inner_size(1000.0, 760.0)
    .focused(!quiet)
    // The check's own pages load from other hosts inside the page; top-level navigation stays on the source.
    .on_navigation(move |next| law_source_same_site(next, &item))
    .build()
    .map_err(|error| format!("LAW_SOURCE_VERIFICATION_WINDOW_FAILED:{error}"))?;
    if quiet {
        let _ = window.minimize();
    }
    Ok(())
}

// Cookies of the source's window for that source, as a Cookie header (the window stays open).
#[tauri::command]
async fn law_source_verification_cookies(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let (target, _) = verification_page_url(&url)?;
    let window = app
        .get_webview_window(LAW_SOURCE_VERIFICATION_LABEL)
        .ok_or_else(|| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let cookies = window
        .cookies_for_url(target)
        .map_err(|_| "LAW_SOURCE_VERIFICATION_COOKIES_FAILED".to_string())?;
    Ok(cookie_header(
        cookies.iter().map(|cookie| (cookie.name(), cookie.value())),
    ))
}

// Pages of a source read inside its window (user 2026-12-02: RPO, Rzecznik Finansowy and the UOKiK
// register stay at 0 although the window is open). Their bot check (Imperva) answers the runtime's own
// requests with its check page even with the window's cookies; the window itself, the user's browser
// with the session the user opened, reads the page with fetch() on its own site and hands it back.
// Only the open law-source window, only its own site, only on the application's request.
// The window's script keeps its answer in the page (window.__lexPages[id]) and the application reads
// it back with eval_with_callback. An IPC call from the source's own (remote) page is refused by
// Tauri's ACL unless a permission names the command, so no page ever reached the application
// (user 2026-12-03: "RPO nadal nie pobiera"). Nothing on the source's site can call the application.
static WINDOW_PAGE_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn window_answer(raw: &str) -> Option<serde_json::Value> {
    match serde_json::from_str::<serde_json::Value>(raw).ok()? {
        serde_json::Value::String(inner) if !inner.is_empty() => serde_json::from_str(&inner).ok(),
        _ => None,
    }
}

async fn window_result(
    window: &tauri::WebviewWindow,
    id: u64,
    limit: std::time::Duration,
) -> Result<serde_json::Value, String> {
    let read = format!(
        "(function(){{const p=window.__lexPages||{{}};const v=p[{id}];if(v===undefined)return '';delete p[{id}];return v;}})()"
    );
    let deadline = std::time::Instant::now() + limit;
    loop {
        let (sender, receiver) = std::sync::mpsc::channel::<String>();
        window
            .eval_with_callback(read.clone(), move |out| {
                let _ = sender.send(out);
            })
            .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
        let out = tauri::async_runtime::spawn_blocking(move || receiver.recv_timeout(std::time::Duration::from_secs(5)))
            .await
            .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
        if let Some(answer) = out.ok().as_deref().and_then(window_answer) {
            let field = |name: &str, empty: serde_json::Value| answer.get(name).cloned().unwrap_or(empty);
            return Ok(serde_json::json!({
                "status": field("status", serde_json::json!(0)),
                "contentType": field("contentType", serde_json::json!("")),
                "body": field("body", serde_json::json!("")),
                "error": field("error", serde_json::json!(""))
            }));
        }
        if std::time::Instant::now() >= deadline {
            return Err("LAW_SOURCE_WINDOW_FETCH_TIMEOUT".to_string());
        }
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(500))).await;
    }
}

fn window_fetch_script(id: u64, url: &str) -> String {
    let target = serde_json::to_string(url).unwrap_or_else(|_| "\"\"".to_string());
    format!(
        "(async()=>{{const send=async(a)=>{{(window.__lexPages=window.__lexPages||{{}})[{id}]=JSON.stringify(a);}};\
try{{const r=await fetch({target},{{credentials:'include'}});const b=new Uint8Array(await r.arrayBuffer());let s='';\
for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode.apply(null,b.subarray(i,i+32768));\
await send({{status:r.status,contentType:r.headers.get('content-type')||'',body:btoa(s),error:''}});}}\
catch(e){{await send({{status:0,contentType:'',body:'',error:String(e).slice(0,200)}});}}}})()"
    )
}

/// One page of the source read by the open law-source window; {status, contentType, body (base64)}.
#[tauri::command]
async fn law_source_window_fetch(app: tauri::AppHandle, url: String) -> Result<serde_json::Value, String> {
    let window = app
        .get_webview_window(LAW_SOURCE_VERIFICATION_LABEL)
        .ok_or_else(|| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let current = window.url().map_err(|_| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let target = url.parse::<tauri::Url>().map_err(|_| "LAW_SOURCE_URL_INVALID".to_string())?;
    let site = current.host_str().unwrap_or_default().to_ascii_lowercase();
    if target.scheme() != "https" || !law_source_same_site(&target, &site) {
        return Err("LAW_SOURCE_URL_INVALID".to_string());
    }
    let id = WINDOW_PAGE_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    window
        .eval(&window_fetch_script(id, target.as_str()))
        .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
    window_result(&window, id, std::time::Duration::from_secs(120)).await
}

// Imperva's check page, not a page of the source. Imperva also injects its /_Incapsula_Resource script
// into every page it protects, the real ones too: that script alone made the passed RPO list a "check
// page" (user 2026-12-05: the window showed the submissions, the application took none). A check page
// has the incident text, its SWUDNSAI frame or the wait notice, or the script and not one link.
// Kept in step with lex-web useLawSourceWindowPages.ts and lex-runtime case-law-sync.ts.
const CHECK_PAGE_JS: &str = "((h)=>/Incapsula incident|_Incapsula_Resource\\?SWUDNSAI|Request unsuccessful\\. Incapsula|Please wait while your request is being verified|(?:geo|ct)\\.captcha-delivery\\.com/.test(h)||(/_Incapsula_Resource/.test(h)&&!/<a\\s[^>]*href=/i.test(h)))";

// One page of the source read by the window itself going to it, as the user's browser does (user
// 2026-12-04: RPO stayed at 0 with the window open). The page's own fetch() can get Imperva's check page
// where a navigation passes; the window goes to the page and hands back the document once it has loaded.
// The old document is marked first, so it is never taken for the new one.
fn window_document_script(id: u64, accept_check: bool) -> String {
    format!(
        "(function(){{if(window.__lexLeaving||document.readyState!=='complete')return;\
const h=document.documentElement.outerHTML;const check={CHECK_PAGE_JS}(h);\
if(check&&!{accept_check})return;(window.__lexPages=window.__lexPages||{{}})[{id}]=JSON.stringify({{status:check?403:200,\
contentType:'text/html; charset=utf-8',body:btoa(unescape(encodeURIComponent('<!DOCTYPE html>'+h))),error:''}});}})()"
    )
}

/// One page of the source read by navigating the open law-source window to it; {status, contentType, body}.
#[tauri::command]
async fn law_source_window_read(app: tauri::AppHandle, url: String) -> Result<serde_json::Value, String> {
    let window = app
        .get_webview_window(LAW_SOURCE_VERIFICATION_LABEL)
        .ok_or_else(|| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let current = window.url().map_err(|_| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let target = url.parse::<tauri::Url>().map_err(|_| "LAW_SOURCE_URL_INVALID".to_string())?;
    let site = current.host_str().unwrap_or_default().to_ascii_lowercase();
    if target.scheme() != "https" || !law_source_same_site(&target, &site) {
        return Err("LAW_SOURCE_URL_INVALID".to_string());
    }
    window
        .eval("window.__lexLeaving=true;")
        .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
    window
        .navigate(target)
        .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
    // Up to a minute for the page (the check passes by itself in most cases); the last read takes
    // the check page too, so the application shows the window and the user confirms.
    const READS: u32 = 60;
    for attempt in 0..READS {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(1000))).await;
        let id = WINDOW_PAGE_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        if window.eval(&window_document_script(id, attempt + 1 == READS)).is_err() {
            continue;
        }
        if let Ok(page) = window_result(&window, id, std::time::Duration::from_millis(1500)).await {
            return Ok(page);
        }
    }
    Err("LAW_SOURCE_WINDOW_FETCH_TIMEOUT".to_string())
}

/// The document the open law-source window shows now, without going anywhere: once the user has
/// passed the check in the shown window, its page is the source's page (user 2026-12-05: the RPO
/// window stayed on the submissions and nothing was taken). {status, contentType, body, url}.
#[tauri::command]
async fn law_source_window_current(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let window = app
        .get_webview_window(LAW_SOURCE_VERIFICATION_LABEL)
        .ok_or_else(|| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let current = window.url().map_err(|_| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    let id = WINDOW_PAGE_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    window
        .eval(&window_document_script(id, true))
        .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
    let mut page = window_result(&window, id, std::time::Duration::from_secs(3)).await?;
    page["url"] = serde_json::json!(current.to_string());
    Ok(page)
}

// One page of a document shown by the source's own viewer, read from the viewer's canvas: NIL shares
// its rulings "view only" (no download), so the page the user can see is taken as a picture for OCR
// (user 2026-12-02). Page 1 waits for the viewer; a later page presses its "next page" button.
fn window_capture_script(id: u64, page: u32) -> String {
    format!(
        "(async()=>{{const send=async(a)=>{{(window.__lexPages=window.__lexPages||{{}})[{id}]=JSON.stringify(a);}};\
const sleep=(ms)=>new Promise((r)=>setTimeout(r,ms));const want={page};\
try{{let canvas=null;for(let i=0;i<60&&!canvas;i++){{canvas=document.querySelector('canvas');if(!canvas)await sleep(500);}}\
if(!canvas){{await send({{status:404,contentType:'',body:'',error:''}});return;}}\
const live=()=>(document.querySelector('[aria-live]')||{{}}).textContent||'';\
const box=document.querySelector('input[type=text]');const total=Number((/do\\s+(\\d+)/.exec(box?box.getAttribute('aria-label')||'':'')||[])[1]||0);\
const on=(n)=>new RegExp('(?:Strona|stronie)\\\\s+'+n+'\\\\b').test(live());\
if(want>1&&!on(want)){{if(total&&want>total){{await send({{status:404,contentType:'',body:'',error:''}});return;}}\
const next=[...document.querySelectorAll('button')].find((b)=>/następnej strony/.test(b.getAttribute('aria-label')||''));\
if(!next||next.disabled){{await send({{status:404,contentType:'',body:'',error:''}});return;}}\
next.click();for(let i=0;i<40&&!on(want);i++)await sleep(500);if(!on(want)){{await send({{status:404,contentType:'',body:'',error:''}});return;}}}}\
await sleep(want>1?2500:4000);canvas=document.querySelector('canvas');const data=canvas.toDataURL('image/png');\
await send({{status:200,contentType:'image/png; pages='+total+'; page='+want,body:data.slice(data.indexOf(',')+1),error:''}});}}\
catch(e){{await send({{status:0,contentType:'',body:'',error:String(e).slice(0,200)}});}}}})()"
    )
}

/// One page of the document open in the law-source window, as a PNG of the viewer's canvas.
#[tauri::command]
async fn law_source_window_capture(app: tauri::AppHandle, page: u32) -> Result<serde_json::Value, String> {
    let window = app
        .get_webview_window(LAW_SOURCE_VERIFICATION_LABEL)
        .ok_or_else(|| "LAW_SOURCE_VERIFICATION_WINDOW_MISSING".to_string())?;
    if page == 0 || page > 2000 {
        return Err("LAW_SOURCE_PAGE_INVALID".to_string());
    }
    if page == 1 {
        // The canvas is as sharp as the window is large and a minimized viewer does not draw: the
        // window shows itself (not focused) at the screen's height, the page fitted in it.
        let _ = window.unminimize();
        if let Ok(Some(monitor)) = window.current_monitor() {
            let scale = monitor.scale_factor();
            let height = (f64::from(monitor.size().height) / scale * 0.9).max(700.0);
            let _ = window.set_size(tauri::LogicalSize::new((height * 0.75).min(1400.0), height));
        }
    }
    let id = WINDOW_PAGE_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    window
        .eval(&window_capture_script(id, page))
        .map_err(|_| "LAW_SOURCE_WINDOW_FETCH_FAILED".to_string())?;
    window_result(&window, id, std::time::Duration::from_secs(90)).await
}

#[tauri::command]
async fn law_source_verification_close(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LAW_SOURCE_VERIFICATION_LABEL) {
        let _ = window.close();
    }
    Ok(())
}

// `command(async)`: off the window's thread; a plain command there stops the whole window while it waits.
#[tauri::command(async)]
fn open_workspace_file(token: String) -> Result<(), String> {
    let target = authorized_workspace_open_path(&token)?;
    launch_default_handler(&target)
}

// macOS: the runtime staged a verified .pkg next to its receipt; the receipt names it and its
// SHA-256 (from the GitHub release digest). The file is hashed again before it is opened.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn pkg_from_receipt(staging: &Path, receipt_token: &str) -> Result<PathBuf, String> {
    use sha2::Digest;
    if !valid_update_receipt_token(receipt_token) {
        return Err("APPLICATION_UPDATE_RECEIPT_TOKEN_INVALID".to_string());
    }
    let receipt_path = staging.join(receipt_token);
    let receipt: serde_json::Value = std::fs::read_to_string(&receipt_path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .ok_or_else(|| "APPLICATION_UPDATE_RECEIPT_MISSING".to_string())?;
    let installer = receipt
        .get("installerToken")
        .and_then(|value| value.as_str())
        .unwrap_or_default();
    let expected = receipt
        .get("sha256")
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    // The installer token is the receipt token with .pkg: nothing else in the folder is opened.
    if installer != receipt_token.replace(".json", ".pkg") || expected.len() != 64 {
        return Err("APPLICATION_UPDATE_RECEIPT_INVALID".to_string());
    }
    let package = staging.join(installer);
    use std::io::Read;
    let mut file = std::fs::File::open(&package)
        .map_err(|_| "APPLICATION_UPDATE_INSTALLER_MISSING".to_string())?;
    let mut hash = sha2::Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer).map_err(|_| "APPLICATION_UPDATE_INSTALLER_READ_FAILED".to_string())?;
        if count == 0 { break; }
        hash.update(&buffer[..count]);
    }
    let digest = hash.finalize();
    let actual: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    if actual != expected {
        return Err("APPLICATION_UPDATE_SHA256_MISMATCH".to_string());
    }
    Ok(package)
}

// `command(async)`: off the window's thread; a plain command there stops the whole window while it waits.
#[tauri::command(async)]
fn install_application_update(
    app: tauri::AppHandle,
    receipt_token: String,
) -> Result<(), String> {
    // macOS: the verified .pkg opens in the system Installer; the app closes so the installer
    // can replace it (the user confirms the steps of the installer).
    #[cfg(target_os = "macos")]
    {
        let package = pkg_from_receipt(&update_staging_root(env::var_os("TEMP")), &receipt_token)?;
        launch_default_handler(&package)?;
        app.exit(0);
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = app;
        let _ = receipt_token;
        return Err("APPLICATION_UPDATE_PLATFORM_UNSUPPORTED".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        if !valid_update_receipt_token(&receipt_token) {
            return Err("APPLICATION_UPDATE_RECEIPT_TOKEN_INVALID".to_string());
        }

        let resource_dir = app
            .path()
            .resource_dir()
            .map_err(|_| "APPLICATION_UPDATE_RESOURCE_DIR_MISSING".to_string())?;
        let runtime_root = resource_dir.join("runtime");
        let runner = runtime_root
            .join("bootstrap")
            .join("app-update-transaction.ps1");
        if !runner.is_file() {
            return Err("APPLICATION_UPDATE_RUNNER_MISSING".to_string());
        }

        let receipt = update_staging_root(env::var_os("TEMP"))
            .join(&receipt_token);
        if !receipt.is_file() {
            return Err("APPLICATION_UPDATE_RECEIPT_MISSING".to_string());
        }

        let executable = env::current_exe()
            .map_err(|_| "APPLICATION_UPDATE_EXECUTABLE_MISSING".to_string())?;
        let install_root = executable
            .parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "APPLICATION_UPDATE_INSTALL_ROOT_MISSING".to_string())?;
        let powershell = env::var_os("SystemRoot")
            .map(PathBuf::from)
            .map(|root| {
                root.join("System32")
                    .join("WindowsPowerShell")
                    .join("v1.0")
                    .join("powershell.exe")
            })
            .unwrap_or_else(|| PathBuf::from("powershell.exe"));

        // The runner outlives this process (it waits for it to exit, installs and starts the
        // new version): its own hidden console, its own process group, out of any job the app
        // runs in (a job closed with the app would end the runner too, and the update with it).
        // Not DETACHED_PROCESS: powershell.exe without any console can end before the script's
        // first line (0.1.54 -> 0.1.55 left neither journal nor log).
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        // The runner's own output goes to a start log: a PowerShell stopped before the script's
        // first line (execution policy set by Group Policy, an antivirus) left no trace at all.
        let log_dir = update_log_dir(env::var_os("LOCALAPPDATA"), env::var_os("TEMP"));
        let _ = std::fs::create_dir_all(&log_dir);
        let start_log = log_dir.join("update-runner-start.log");
        let mut log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&start_log)
            .map_err(|error| format!("APPLICATION_UPDATE_START_LOG_FAILED:{error}"))?;
        {
            use std::io::Write;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_secs())
                .unwrap_or(0);
            let _ = writeln!(
                log,
                "--- {now} start {} receipt {}",
                runner.display(),
                receipt_token
            );
        }
        let output = |log: &std::fs::File| -> Result<(std::process::Stdio, std::process::Stdio), String> {
            let out = log
                .try_clone()
                .map_err(|error| format!("APPLICATION_UPDATE_START_LOG_FAILED:{error}"))?;
            let err = log
                .try_clone()
                .map_err(|error| format!("APPLICATION_UPDATE_START_LOG_FAILED:{error}"))?;
            Ok((out.into(), err.into()))
        };
        let runner_command = |flags: u32, stdout: std::process::Stdio, stderr: std::process::Stdio| {
            let mut command = Command::new(&powershell);
            command
                .creation_flags(flags)
                .stdin(std::process::Stdio::null())
                .stdout(stdout)
                .stderr(stderr);
            command
        };
        let detached = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        let (stdout, stderr) = output(&log)?;
        let mut command = runner_command(detached | CREATE_BREAKAWAY_FROM_JOB, stdout, stderr);
        let mut child = match configure_runner(&mut command, &runner, &receipt, &runtime_root, &install_root, &executable).spawn() {
            Ok(child) => child,
            // A job that forbids breakaway: start it detached all the same.
            Err(_) => {
                let (stdout, stderr) = output(&log)?;
                let mut fallback = runner_command(detached, stdout, stderr);
                configure_runner(&mut fallback, &runner, &receipt, &runtime_root, &install_root, &executable)
                    .spawn()
                    .map_err(|error| format!("APPLICATION_UPDATE_RUNNER_START_FAILED:{error}"))?
            }
        };
        drop(log);

        // The runner waits for this process to exit before it does anything to the installation:
        // one that ended within seconds never ran the script. The app then stays open and says why.
        for _ in 0..30 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if let Ok(Some(status)) = child.try_wait() {
                let text = std::fs::read(&start_log)
                    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                    .unwrap_or_default();
                let last = text.rsplit("--- ").next().unwrap_or("");
                let detail = last.split_once('\n').map(|(_, rest)| rest).unwrap_or("");
                return Err(format!(
                    "APPLICATION_UPDATE_RUNNER_EXITED:{}:{}",
                    status.code().map(|code| code.to_string()).unwrap_or_else(|| "?".to_string()),
                    start_log_tail(detail)
                ));
            }
        }

        app.exit(0);
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn configure_runner<'a>(
    command: &'a mut Command,
    runner: &Path,
    receipt: &Path,
    runtime_root: &Path,
    install_root: &Path,
    executable: &Path,
) -> &'a mut Command {
    command
        .arg("-NoProfile")
        .arg("-NonInteractive")
        .arg("-ExecutionPolicy")
        .arg("Bypass")
        .arg("-WindowStyle")
        .arg("Hidden")
        .arg("-File")
        .arg(plain_windows_path(runner))
        .arg("-ReceiptPath")
        .arg(plain_windows_path(receipt))
        .arg("-RuntimeRoot")
        .arg(plain_windows_path(runtime_root))
        .arg("-InstallRoot")
        .arg(plain_windows_path(install_root))
        .arg("-AppExecutable")
        .arg(plain_windows_path(executable))
        .arg("-ParentPid")
        .arg(std::process::id().to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn component_setup_status() -> serde_json::Value { serde_json::json!({"phase": "unneeded"}) }
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn component_setup_start() -> Result<(), String> { Err("SETUP_PLATFORM_UNSUPPORTED".into()) }
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
#[tauri::command]
fn component_setup_finish() -> Result<(), String> { Err("SETUP_PLATFORM_UNSUPPORTED".into()) }

/// WebKitGTK draws an empty window with NVIDIA's own driver when it renders through DMABUF.
#[cfg(target_os = "linux")]
fn webkit_environment() {
    const DISABLE: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    if env::var_os(DISABLE).is_none() && Path::new("/proc/driver/nvidia/version").exists() {
        // Before the first thread and the first window.
        env::set_var(DISABLE, "1");
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    webkit_environment();
    let bridge = Arc::new(
        RuntimeBridge::new()
            .expect("failed to initialize desktop trust boundary")
    );
    let protocol_bridge = Arc::clone(&bridge);
    let setup_bridge = Arc::clone(&bridge);
    let status_bridge = Arc::clone(&bridge);
    let exit_bridge = Arc::clone(&bridge);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(status_bridge)
        .invoke_handler(
            tauri::generate_handler![
                open_external_url,
                choose_save_path,
                open_workspace_file,
                install_application_update,
                sn_verification_open,
                sn_verification_cookies,
                sn_verification_finish,
                sn_verification_close,
                wokanda_verification_open,
                wokanda_verification_cookies,
                wokanda_verification_url,
                wokanda_verification_close,
                verification_window_show,
                verification_window_minimize,
                law_source_verification_open,
                law_source_verification_cookies,
                law_source_verification_close,
                law_source_window_fetch,
                law_source_window_read,
                law_source_window_current,
                law_source_window_capture,
                runtime_start_status,
                runtime_repair,
                component_setup_status,
                component_setup_start,
                component_setup_finish
            ]
        )
        .register_asynchronous_uri_scheme_protocol(
            "lex-api",
            move |context, request, responder| {
                // Schemat jest rejestrowany dla wszystkich webview aplikacji, także dla
                // okna sn.pl (zewnętrzna strona). API z sesją użytkownika tylko dla okna głównego.
                if context.webview_label() != trust_boundary::MAIN_WEBVIEW_LABEL {
                    responder.respond(trust_boundary::foreign_webview_response());
                    return;
                }
                let bridge = Arc::clone(&protocol_bridge);
                std::thread::spawn(move || {
                    responder.respond(
                        bridge.handle(request)
                    );
                });
            },
        )
        .setup(move |app| {
            let resource_dir = app.path().resource_dir()?;
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            {
                app.manage(Arc::new(component_setup::SetupState::default()));
                if component_setup::needed(&resource_dir) {
                    // The .pkg opens the app before the components exist; they may then be prepared
                    // outside this window (a headless bootstrap, a terminal). A second "open" only
                    // brings this instance forward, so it starts the runtime itself once they are ready.
                    let bridge = Arc::clone(&setup_bridge);
                    let resources = resource_dir.clone();
                    std::thread::spawn(move || {
                        while !component_setup::ready(&resources) {
                            std::thread::sleep(std::time::Duration::from_secs(2));
                        }
                        let started = bridge
                            .start(&resources)
                            .and_then(|_| bridge.ensure_managed_identity().map(|_| ()));
                        if let Err(error) = started {
                            bridge.record_start_error(error);
                        }
                    });
                    return Ok(());
                }
            }
            // A runtime that does not start (macOS: components missing for this user,
            // a failed bootstrap) is reported on the sign-in screen with its log, not
            // a crash: Tauri closed the app at launch without a word.
            setup_bridge.start_in_background(resource_dir);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Lex Machina desktop");

    app.run(move |_app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            component_setup::stop(&_app_handle.state::<Arc<component_setup::SetupState>>());
            let _ = exit_bridge.shutdown();
            wipe_workspace_open_copies(&workspace_open_root());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        cookie_header,
        court_host,
        law_source_same_site,
        law_source_url,
        verification_page_url,
        is_allowed_external_url,
        is_sn_url,
        pkg_from_receipt,
        plain_windows_path,
        start_log_tail,
        update_log_dir,
        update_staging_root,
        valid_update_receipt_token,
        valid_workspace_open_token,
        wokanda_court_url,
    };
    use std::path::{Path, PathBuf};
    #[cfg(unix)]
    use {super::settle_launch, std::process::Command};

    #[test]
    fn pkg_from_receipt_opens_only_the_hashed_package_named_by_the_receipt() {
        let staging = std::env::temp_dir().join(format!("lex-pkg-test-{}", std::process::id()));
        std::fs::create_dir_all(&staging).unwrap();
        let token = "update_0-1-47_0123456789abcdef.json";
        std::fs::write(staging.join("update_0-1-47_0123456789abcdef.pkg"), b"pkg").unwrap();
        // A digest other than the file's.
        let sha = "2a3c4b3ad5c4ec8a6dc4ab8d3f1f2e2fcc4a8dd16b1a5d3ae2cbff1e6a63c8a7";
        let receipt = |installer: &str, digest: &str| {
            std::fs::write(
                staging.join(token),
                format!("{{\"installerToken\":\"{installer}\",\"sha256\":\"{digest}\"}}"),
            )
            .unwrap();
        };
        let real = {
            use sha2::Digest;
            sha2::Sha256::digest(b"pkg").iter().map(|b| format!("{b:02x}")).collect::<String>()
        };
        receipt("update_0-1-47_0123456789abcdef.pkg", &real);
        assert!(pkg_from_receipt(&staging, token).unwrap().ends_with("update_0-1-47_0123456789abcdef.pkg"));
        receipt("update_0-1-47_0123456789abcdef.pkg", sha);
        assert_eq!(pkg_from_receipt(&staging, token).unwrap_err(), "APPLICATION_UPDATE_SHA256_MISMATCH");
        receipt("../other.pkg", &real);
        assert_eq!(pkg_from_receipt(&staging, token).unwrap_err(), "APPLICATION_UPDATE_RECEIPT_INVALID");
        assert_eq!(pkg_from_receipt(&staging, "../x.json").unwrap_err(), "APPLICATION_UPDATE_RECEIPT_TOKEN_INVALID");
        std::fs::remove_dir_all(&staging).unwrap();
    }

    #[test]
    fn plain_windows_path_drops_the_verbatim_prefix() {
        assert_eq!(
            plain_windows_path(Path::new(r"\\?\C:\Users\Mi\AppData\Local\Lex Machina\runtime\bootstrap\x.ps1")),
            PathBuf::from(r"C:\Users\Mi\AppData\Local\Lex Machina\runtime\bootstrap\x.ps1")
        );
        assert_eq!(plain_windows_path(Path::new(r"\\?\UNC\srv\share\a")), PathBuf::from(r"\\srv\share\a"));
        assert_eq!(plain_windows_path(Path::new(r"C:\plain")), PathBuf::from(r"C:\plain"));
    }

    #[test]
    fn update_log_dir_matches_the_runner_journal() {
        let local = std::env::temp_dir().join("lex-local-app-data");
        assert_eq!(
            update_log_dir(Some(local.clone().into_os_string()), None),
            local.join("LexMachina")
        );
        let temp = std::env::temp_dir().join("lex-temp-variable");
        assert_eq!(
            update_log_dir(None, Some(temp.clone().into_os_string())),
            temp.join("LexMachinaUpdate")
        );
    }

    #[test]
    fn start_log_tail_is_one_line_of_the_last_400_characters() {
        assert_eq!(start_log_tail("a\r\nb\tc  "), "a b c");
        let long = "ż".repeat(1000);
        assert_eq!(start_log_tail(&long).chars().count(), 400);
    }

    #[test]
    fn update_staging_root_prefers_temp_like_runtime_and_runner() {
        let temp = std::env::temp_dir().join("lex-temp-variable");
        assert_eq!(
            update_staging_root(Some(temp.clone().into_os_string())),
            temp.join("LexMachinaUpdate")
        );
        assert_eq!(
            update_staging_root(Some(std::ffi::OsString::new())),
            std::env::temp_dir().join("LexMachinaUpdate")
        );
        assert_eq!(
            update_staging_root(None),
            std::env::temp_dir().join("LexMachinaUpdate")
        );
    }

    #[test]
    fn external_url_requires_https() {
        assert!(is_allowed_external_url("https://example.com/path"));
        assert!(!is_allowed_external_url("http://example.com"));
        assert!(!is_allowed_external_url("file:///C:/secret.txt"));
        assert!(!is_allowed_external_url("https://example.com\r\nX-Test: 1"));
    }

    #[test]
    fn law_source_verification_only_for_listed_sources() {
        assert!(law_source_url("https://www.nysenate.gov/legislation/laws/PEN/125.27").is_ok());
        assert!(law_source_url("https://nmonesource.com/nmos/nmsa/en/nav_date.do").is_ok());
        assert!(law_source_url("https://leginfo.legislature.ca.gov/faces/codes.xhtml").is_ok());
        assert!(law_source_url("https://www.oscn.net/applications/oscn/index.asp").is_ok());
        assert!(law_source_url("https://www.capitol.hawaii.gov/docs/HRS.htm").is_ok());
        assert!(law_source_url("http://www.nysenate.gov/").is_err());
        assert!(law_source_url("https://evil.example/").is_err());
        // Google search on the user's session was removed (2026-11-15): no Google window.
        assert!(law_source_url("https://www.google.com/search?q=kodeks+karny&hl=pl").is_err());
        assert!(law_source_url("https://www.startpage.com/sp/search?query=kodeks+karny&language=polski").is_ok());
        assert!(law_source_url("https://evil.startpage.com.example/").is_err());
        assert!(law_source_url("https://www.google.evil.example/").is_err());
        assert!(law_source_url("https://nysenate.gov.evil.example/").is_err());
        // Auxiliary pages met while answering: public https names only.
        assert!(verification_page_url("https://www.gazetaprawna.pl/artykuly/1.html").is_ok());
        assert!(verification_page_url("https://www.nysenate.gov/").is_ok());
        assert!(verification_page_url("http://www.gazetaprawna.pl/").is_err());
        assert!(verification_page_url("https://127.0.0.1/").is_err());
        assert!(verification_page_url("https://[::1]/").is_err());
        assert!(verification_page_url("https://localhost/").is_err());
        assert!(verification_page_url("https://printer.local/").is_err());
        assert!(verification_page_url("https://intranet/").is_err());
        assert!(verification_page_url("https://example.pl:8443/").is_err());
        assert!(verification_page_url("https://user@example.pl/").is_err());
        let (_, page) = verification_page_url("https://Sub.Example.pl/x").unwrap();
        assert_eq!(page, "sub.example.pl");
        let (_, item) = law_source_url("https://www.nysenate.gov/").unwrap();
        assert!(law_source_same_site(&"https://www.nysenate.gov/legislation".parse().unwrap(), item));
        assert!(!law_source_same_site(&"https://example.com/".parse().unwrap(), item));
    }

    #[test]
    fn wokanda_verification_stays_on_a_common_court() {
        assert_eq!(court_host("www.krakow.so.gov.pl").as_deref(), Some("krakow.so.gov.pl"));
        assert_eq!(court_host("bielsko-biala.sr.gov.pl").as_deref(), Some("bielsko-biala.sr.gov.pl"));
        assert!(court_host("krakow.so.gov.pl.example.com").is_none());
        assert!(court_host("so.gov.pl").is_none());
        assert!(court_host("evil.gov.pl").is_none());
        assert!(wokanda_court_url("https://olsztyn.so.gov.pl/wokanda").is_ok());
        assert!(wokanda_court_url("http://olsztyn.so.gov.pl/wokanda").is_err());
        assert!(wokanda_court_url("https://www.sn.pl/").is_err());
    }

    #[test]
    fn sn_verification_stays_on_sn_pl_and_keeps_valid_cookies() {
        assert!(is_sn_url(&"https://www.sn.pl/pl/wyszukiwarka-orzeczen".parse().unwrap()));
        assert!(!is_sn_url(&"http://www.sn.pl/".parse().unwrap()));
        assert!(!is_sn_url(&"https://sn.pl.example.com/".parse().unwrap()));
        assert_eq!(
            cookie_header(
                [("incap_ses_1", "a"), ("bad name", "x"), ("visid_incap_1", "b;c"), ("nlbi_1", "d")]
                    .into_iter()
            ),
            "incap_ses_1=a; nlbi_1=d"
        );
    }

    #[cfg(unix)]
    #[test]
    fn opening_a_file_does_not_wait_for_the_program_to_start() {
        let run = |script: &str| {
            let started = std::time::Instant::now();
            let child = Command::new("sh").args(["-c", script]).spawn().unwrap();
            (settle_launch(child, std::time::Duration::from_millis(300)), started.elapsed())
        };
        assert!(run("exit 0").0.is_ok());
        assert_eq!(run("exit 3").0, Err("DEFAULT_HANDLER_LAUNCH_FAILED".to_string()));
        let (slow, took) = run("sleep 3");
        assert!(slow.is_ok() && took < std::time::Duration::from_secs(2));
    }

    #[test]
    fn workspace_open_token_cannot_escape_temp_root() {
        assert!(valid_workspace_open_token(
            "open_0123456789abcdef0123456789abcdef.pdf"
        ));
        assert!(!valid_workspace_open_token(
            "open_0123456789abcdef0123456789abcdef"
        ));
        assert!(!valid_workspace_open_token("../secret.pdf"));
        assert!(!valid_workspace_open_token(
            "open_0123456789abcdef0123456789abcdef/secret.pdf"
        ));
        assert!(!valid_workspace_open_token(
            "open_0123456789abcdef0123456789abcdef.PDF"
        ));
    }

    #[test]
    fn workspace_open_token_never_launches_executables() {
        for extension in ["exe", "bat", "cmd", "hta", "command", "app", "js", "vbs", "docm", "lnk"] {
            assert!(!valid_workspace_open_token(&format!(
                "open_0123456789abcdef0123456789abcdef.{extension}"
            )));
        }
        assert!(valid_workspace_open_token(
            "open_0123456789abcdef0123456789abcdef.docx"
        ));
    }

    #[test]
    fn exit_wipes_only_open_copies() {
        let root = std::env::temp_dir().join(format!("lex-open-wipe-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("open_0123456789abcdef0123456789abcdef.pdf"), b"x").unwrap();
        std::fs::write(root.join("inny.txt"), b"y").unwrap();
        super::wipe_workspace_open_copies(&root);
        assert!(!root.join("open_0123456789abcdef0123456789abcdef.pdf").exists());
        assert!(root.join("inny.txt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn update_receipt_token_cannot_escape_staging_root() {
        assert!(valid_update_receipt_token(
            "update_0-1-4_0123456789abcdef.json"
        ));
        assert!(!valid_update_receipt_token("../update.json"));
        assert!(!valid_update_receipt_token("update_a/b.json"));
        assert!(!valid_update_receipt_token("update_a\\b.json"));
        assert!(!valid_update_receipt_token("receipt.json"));
    }
}
