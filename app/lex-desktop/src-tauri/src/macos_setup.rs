//! Preparation runs before the runtime, so its UI also works on a clean Mac.
use std::{path::Path, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicI32, Ordering}}, process::{Command, Stdio}};
use tauri::Manager;
use crate::trust_boundary::RuntimeBridge;

pub struct SetupState {
    phase: Mutex<String>,
    lifecycle: Mutex<()>,
    pid: AtomicI32,
    repair: AtomicBool,
}
impl SetupState {
    pub fn new(pending: bool) -> Self {
        Self {
            phase: Mutex::new(if pending { "pending" } else { "unneeded" }.into()),
            lifecycle: Mutex::new(()),
            pid: AtomicI32::new(0),
            repair: AtomicBool::new(false),
        }
    }
}

fn root() -> std::path::PathBuf {
    std::env::var_os("HOME").map(std::path::PathBuf::from).unwrap_or_default()
        .join("Library/Application Support/LexMachina/runtime")
}
fn read(path: &Path) -> serde_json::Value {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(serde_json::Value::Null)
}
pub fn needed(resource: &Path) -> bool { needed_at(resource, &root()) }
/// The base components are ready and preparation has finished: the runtime may start.
pub fn ready(resource: &Path) -> bool { !needed(resource) && !root().join(".setup-lock").exists() }
fn needed_at(resource: &Path, components: &Path) -> bool {
    let code = resource.join("runtime");
    if !code.join("bootstrap/macos-online-bootstrap.sh").is_file() { return false; }
    let manifest = read(&code.join("release-source.json"));
    let Some(version) = manifest["applicationVersion"].as_str() else { return true; };
    let full = read(&components.join("component-lock.json"));
    let base = read(&components.join("base-component-lock.json"));
    let prepared = full["applicationVersion"].as_str() == Some(version)
        || (!code.join("offline").is_dir()
            && base["setupTier"] == "base"
            && base["applicationVersion"].as_str() == Some(version));
    !prepared || !components.join("node/bin/node").is_file()
        || !components.join("python/bin/python3").is_file()
}
#[tauri::command]
pub fn component_setup_status(state: tauri::State<'_, Arc<SetupState>>) -> serde_json::Value {
    let phase = state.phase.lock().unwrap().clone();
    let progress = if phase == "running" { read(&root().join("setup-progress.json")) } else { serde_json::Value::Null };
    serde_json::json!({"phase": phase, "progress": progress})
}

pub fn start(
    app: tauri::AppHandle,
    state: Arc<SetupState>,
    bridge: Arc<RuntimeBridge>,
    repair: bool,
) -> Result<(), String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let code = resources.join("runtime");
    let mut phase = state.phase.lock().map_err(|_| "SETUP_STATE_FAILED")?;
    if !matches!(phase.as_str(), "pending" | "failed") && !(repair && *phase == "unneeded") {
        return Ok(());
    }
    if repair {
        state.repair.store(true, Ordering::SeqCst);
    }
    let repair = state.repair.load(Ordering::SeqCst);
    let prepare = || -> Result<Option<std::process::Child>, String> {
        if repair {
            bridge.shutdown()?;
        } else if ready(&resources) {
            // Another process may already have prepared the components, or a
            // previous attempt prepared them but failed to start the runtime.
            return Ok(None);
        }
        std::fs::create_dir_all(root()).map_err(|e| e.to_string())?;
        let log = std::fs::File::create(root().join("setup.log")).map_err(|e| e.to_string())?;
        let err = log.try_clone().map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(root().join("setup-progress.json"));
        use std::os::unix::process::CommandExt;
        Command::new("/bin/bash")
            .arg(code.join("bootstrap/macos-online-bootstrap.sh")).arg(&code).arg(root()).arg("base")
            .process_group(0).stdin(Stdio::null()).stdout(log).stderr(err)
            .spawn().map(Some).map_err(|e| e.to_string())
    };
    let mut child = match prepare() {
        Ok(child) => child,
        Err(error) => {
            *phase = "failed".into();
            return Err(error);
        }
    };
    if let Some(child) = &child {
        state.pid.store(child.id() as i32, Ordering::SeqCst);
    }
    *phase = "running".into();
    drop(phase);
    std::thread::spawn(move || {
        let success = child.as_mut().map_or(true, |child| child.wait().is_ok_and(|status| status.success()));
        state.pid.store(0, Ordering::SeqCst);
        let lifecycle = state.lifecycle.lock().unwrap();
        if *state.phase.lock().unwrap() == "closing" {
            return;
        }
        if success && ready(&resources) {
            if repair {
                drop(lifecycle);
                app.restart();
            }
            let result = crate::start_runtime(&bridge, &resources);
            if let Err(error) = result {
                let _ = bridge.shutdown();
                bridge.record_start_error(error);
                *state.phase.lock().unwrap() = "failed".into();
            } else {
                *state.phase.lock().unwrap() = "unneeded".into();
            }
        } else {
            *state.phase.lock().unwrap() = "failed".into();
        }
    });
    Ok(())
}

#[tauri::command]
pub fn component_setup_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<SetupState>>,
    bridge: tauri::State<'_, Arc<RuntimeBridge>>,
) -> Result<(), String> {
    start(app, Arc::clone(&state), Arc::clone(&bridge), false)
}

pub fn stop(state: &SetupState) {
    let _lifecycle = state.lifecycle.lock().unwrap();
    *state.phase.lock().unwrap() = "closing".into();
    let pid = state.pid.load(Ordering::SeqCst);
    if pid > 0 { let _ = Command::new("/bin/kill").args(["-TERM", "--", &format!("-{pid}")]).status(); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preparation_is_required_for_new_missing_or_changed_components() {
        let base = std::env::temp_dir().join(format!("lex-setup-native-{}", std::process::id()));
        let resource = base.join("resources");
        let components = base.join("components");
        std::fs::create_dir_all(resource.join("runtime/bootstrap")).unwrap();
        std::fs::write(resource.join("runtime/bootstrap/macos-online-bootstrap.sh"), "").unwrap();
        std::fs::write(resource.join("runtime/release-source.json"), r#"{"applicationVersion":"0.1.70"}"#).unwrap();
        assert!(needed_at(&resource, &components));
        std::fs::create_dir_all(components.join("node/bin")).unwrap();
        std::fs::create_dir_all(components.join("python/bin")).unwrap();
        std::fs::write(components.join("node/bin/node"), "").unwrap();
        std::fs::write(components.join("python/bin/python3"), "").unwrap();
        std::fs::write(components.join("component-lock.json"), r#"{"applicationVersion":"0.1.69"}"#).unwrap();
        assert!(needed_at(&resource, &components));
        let base_receipt = components.join("base-component-lock.json");
        std::fs::write(&base_receipt, r#"{"applicationVersion":"0.1.70","setupTier":"full"}"#).unwrap();
        assert!(needed_at(&resource, &components));
        std::fs::write(&base_receipt, r#"{"applicationVersion":"0.1.70","setupTier":"base"}"#).unwrap();
        assert!(!needed_at(&resource, &components));
        std::fs::create_dir_all(resource.join("runtime/offline")).unwrap();
        assert!(needed_at(&resource, &components));
        std::fs::write(components.join("component-lock.json"), r#"{"applicationVersion":"0.1.70"}"#).unwrap();
        assert!(!needed_at(&resource, &components));
        std::fs::remove_file(components.join("node/bin/node")).unwrap();
        assert!(needed_at(&resource, &components));
        std::fs::remove_dir_all(base).unwrap();
    }
}
