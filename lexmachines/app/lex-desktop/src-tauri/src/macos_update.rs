// The current release is ad-hoc signed. Never execute its package scripts or elevate it.
use sha2::{Digest, Sha256};
use std::{
    ffi::{c_char, c_int, CString},
    fs::{self, DirBuilder, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};

const BUNDLE_ID: &str = "pl.lexmachina.desktop";
const APP_NAME: &str = "Lex Machina.app";
const EXECUTABLE: &str = "lex-machina";
const RELAUNCH_MODE: &str = "--lex-relaunch-update";
const NO_FOLLOW_NONBLOCK: c_int = 0x100 | 0x04;
const AT_FDCWD: c_int = -2;
const RENAME_SWAP: u32 = 0x02;
const PERMISSION: &str = "APPLICATION_UPDATE_PERMISSION_REQUIRED";
const PACKAGE_INVALID: &str = "APPLICATION_UPDATE_PACKAGE_INVALID";
const BUNDLE_INVALID: &str = "APPLICATION_UPDATE_BUNDLE_INVALID";
const RESTART_FAILED: &str = "APPLICATION_UPDATE_RESTART_FAILED";
const STAGING_FAILED: &str = "APPLICATION_UPDATE_STAGING_FAILED";

extern "C" {
    fn geteuid() -> u32;
    fn kill(pid: c_int, signal: c_int) -> c_int;
    fn renameatx_np(
        from_dir: c_int,
        from: *const c_char,
        to_dir: c_int,
        to: *const c_char,
        flags: u32,
    ) -> c_int;
}

static IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct UpdateAttempt;
impl UpdateAttempt {
    fn begin() -> Result<Self, &'static str> {
        IN_PROGRESS
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "APPLICATION_UPDATE_ALREADY_RUNNING")?;
        Ok(Self)
    }
}
impl Drop for UpdateAttempt {
    fn drop(&mut self) {
        IN_PROGRESS.store(false, Ordering::Release);
    }
}

struct Stage {
    path: PathBuf,
    keep_previous: bool,
}
impl Stage {
    fn new(parent: &Path) -> Result<Self, &'static str> {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).map_err(|_| STAGING_FAILED)?;
        let id = hex(&random);
        let path = parent.join(format!(".lex-machina-update-{id}"));
        DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .map_err(permission_or_staging)?;
        Ok(Self { path, keep_previous: false })
    }
}
impl Drop for Stage {
    fn drop(&mut self) {
        // If the previous bundle cannot be moved to the Trash, leave it intact as a backup.
        if !self.keep_previous {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn permission_or_staging(error: io::Error) -> &'static str {
    if error.kind() == io::ErrorKind::PermissionDenied {
        PERMISSION
    } else {
        STAGING_FAILED
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

type Version = [u64; 3];

fn version(value: &str) -> Result<Version, &'static str> {
    let mut components = value.split('.');
    let mut numeric = [0; 3];
    for part in &mut numeric {
        let raw = components.next().ok_or(BUNDLE_INVALID)?;
        if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err(BUNDLE_INVALID);
        }
        *part = raw.parse().map_err(|_| BUNDLE_INVALID)?;
    }
    if components.next().is_some() {
        return Err(BUNDLE_INVALID);
    }
    Ok(numeric)
}

struct Receipt {
    installer: String,
    sha256: String,
    bytes: u64,
    version: Version,
}

fn user_file(path: &Path, uid: u32) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(NO_FOLLOW_NONBLOCK)
        .open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || metadata.uid() != uid || metadata.mode() & 0o022 != 0 {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "unsafe update file"));
    }
    Ok(file)
}

fn read_receipt(staging: &Path, token: &str, uid: u32) -> Result<Receipt, &'static str> {
    const INVALID: &str = "APPLICATION_UPDATE_RECEIPT_INVALID";
    if !super::valid_update_receipt_token(token) {
        return Err("APPLICATION_UPDATE_RECEIPT_TOKEN_INVALID");
    }
    let root = fs::symlink_metadata(staging).map_err(|_| "APPLICATION_UPDATE_RECEIPT_MISSING")?;
    if !root.is_dir() || root.uid() != uid || root.mode() & 0o022 != 0 {
        return Err(INVALID);
    }
    let mut text = String::new();
    user_file(&staging.join(token), uid)
        .map_err(|_| "APPLICATION_UPDATE_RECEIPT_MISSING")?
        .take(16_385)
        .read_to_string(&mut text)
        .map_err(|_| INVALID)?;
    if text.len() > 16_384 {
        return Err(INVALID);
    }

    let data: serde_json::Value = serde_json::from_str(&text).map_err(|_| INVALID)?;
    let receipt_version = data["version"].as_str().ok_or(INVALID)?;
    let sha256 = data["sha256"].as_str().ok_or(INVALID)?.to_ascii_lowercase();
    let bytes = data["bytes"].as_u64().filter(|bytes| *bytes > 0).ok_or(INVALID)?;
    let version = version(receipt_version).map_err(|_| INVALID)?;
    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(INVALID);
    }
    let stem = format!("update_{}_{}", receipt_version.replace('.', "-"), &sha256[..16]);
    let installer = format!("{stem}.pkg");
    if data["schemaVersion"].as_u64() != Some(1)
        || data["kind"].as_str() != Some("LEX_MACHINA_APPLICATION_UPDATE")
        || data["installerToken"].as_str() != Some(installer.as_str())
        || token != format!("{stem}.json")
    {
        return Err(INVALID);
    }
    Ok(Receipt { installer, sha256, bytes, version })
}

fn copy_verified_package(staging: &Path, receipt: &Receipt, target: &Path, uid: u32) -> Result<(), &'static str> {
    // Hash the bytes copied into the private staging directory. The path provided by
    // the downloader is never reopened by pkgutil after validation.
    let source = user_file(&staging.join(&receipt.installer), uid)
        .map_err(|_| "APPLICATION_UPDATE_INSTALLER_MISSING")?;
    let mut source = source.take(receipt.bytes.saturating_add(1));
    let mut output = OpenOptions::new().write(true).create_new(true).mode(0o600)
        .open(target).map_err(permission_or_staging)?;
    let mut hash = Sha256::new();
    let mut total = 0;
    let mut buffer = [0u8; 65_536];
    loop {
        let count = source.read(&mut buffer).map_err(|_| "APPLICATION_UPDATE_INSTALLER_READ_FAILED")?;
        if count == 0 {
            break;
        }
        total += count as u64;
        hash.update(&buffer[..count]);
        output.write_all(&buffer[..count]).map_err(permission_or_staging)?;
    }
    if total != receipt.bytes || hex(&hash.finalize()) != receipt.sha256 {
        return Err("APPLICATION_UPDATE_SHA256_MISMATCH");
    }
    Ok(())
}

fn plist_value(bundle: &Path, key: &str) -> Result<String, &'static str> {
    let output = Command::new("/usr/bin/plutil")
        .args(["-extract", key, "raw", "-o", "-"])
        .arg(bundle.join("Contents/Info.plist"))
        .output()
        .map_err(|_| BUNDLE_INVALID)?;
    if !output.status.success() {
        return Err(BUNDLE_INVALID);
    }
    String::from_utf8(output.stdout)
        .map(|text| text.trim_end().to_owned())
        .map_err(|_| BUNDLE_INVALID)
}

fn bundle_version(bundle: &Path) -> Result<Version, &'static str> {
    let executable = bundle.join("Contents/MacOS").join(EXECUTABLE);
    if bundle.canonicalize().as_deref().ok() != Some(bundle)
        || !fs::symlink_metadata(&executable).is_ok_and(|info| info.is_file() && info.mode() & 0o111 != 0)
        || plist_value(bundle, "CFBundleIdentifier")? != BUNDLE_ID
        || plist_value(bundle, "CFBundleExecutable")? != EXECUTABLE
    {
        return Err(BUNDLE_INVALID);
    }
    version(&plist_value(bundle, "CFBundleShortVersionString")?)
}

fn expand_package(package: &Path, stage: &Path) -> Result<PathBuf, &'static str> {
    let expanded = stage.join("expanded");
    let status = Command::new("/usr/sbin/pkgutil")
        .arg("--expand-full")
        .arg(package)
        .arg(&expanded)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| PACKAGE_INVALID)?;
    if !status.success() {
        return Err(PACKAGE_INVALID);
    }
    // Keep the installed location fixed; never take an installation target from the package.
    Ok(expanded.join("LexMachina-component.pkg/Payload/Applications").join(APP_NAME))
}

fn validate_candidate(candidate: &Path, expected: Version) -> Result<(), &'static str> {
    if bundle_version(candidate)? != expected {
        return Err(BUNDLE_INVALID);
    }
    let verified = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict", "-R", "=identifier \"pl.lexmachina.desktop\""])
        .arg(candidate)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| BUNDLE_INVALID)?;
    if !verified.success() {
        return Err(BUNDLE_INVALID);
    }
    Ok(())
}

fn swap_apps(candidate: &Path, target: &Path) -> io::Result<()> {
    let path = |item: &Path| CString::new(item.as_os_str().as_bytes())
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error));
    let candidate = path(candidate)?;
    let target = path(target)?;
    // Darwin exchanges both directory entries atomically on the same volume.
    let result = unsafe { renameatx_np(AT_FDCWD, candidate.as_ptr(), AT_FDCWD, target.as_ptr(), RENAME_SWAP) };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn schedule_restart(previous: &Path, target: &Path) -> Result<(), &'static str> {
    Command::new(previous.join("Contents/MacOS").join(EXECUTABLE))
        .arg(RELAUNCH_MODE)
        .arg(std::process::id().to_string())
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|_| RESTART_FAILED)
}

fn open_bundle(target: &Path) -> bool {
    let Ok(mut launcher) = Command::new("/usr/bin/open")
        .arg("-n")
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    for _ in 0..200 {
        match launcher.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(_) => break,
        }
    }
    let _ = launcher.kill();
    let _ = launcher.wait();
    false
}

fn wait_for_previous(pid: c_int) -> bool {
    for _ in 0..120 {
        if unsafe { kill(pid, 0) } != 0 {
            return true;
        }
        thread::sleep(Duration::from_secs(1));
    }
    false
}

fn report_relaunch_failure(error: &'static str) {
    let _ = Command::new("/usr/bin/logger").args(["-t", "LexMachina", error]).status();
    let _ = Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(concat!(
            "display alert \"Nie udało się ponownie uruchomić Lex Machina\" ",
            "message \"Otwórz aplikację Lex Machina ponownie. ",
            "Jeśli problem się powtórzy, przekaż informację administratorowi.\""
        ))
        .spawn();
}

fn retire_previous(stage: &mut Stage, previous: &Path) {
    let uid = unsafe { geteuid() };
    if fs::symlink_metadata(previous).is_ok_and(|metadata| metadata.uid() == uid)
        && fs::remove_dir_all(previous).is_ok()
    {
        return;
    }

    // A package may have installed a root-owned bundle. Moving it can succeed
    // even when recursively deleting it as this user cannot.
    let trashed = std::env::var_os("HOME")
        .and_then(|home| stage.path.file_name().map(|name| PathBuf::from(home).join(".Trash").join(name).with_extension("app")))
        .is_some_and(|trash| fs::rename(previous, trash).is_ok());
    if !trashed {
        stage.keep_previous = true;
        let _ = fs::remove_file(stage.path.join("package.pkg"));
        let _ = Command::new("/usr/bin/logger")
            .args(["-t", "LexMachina", "APPLICATION_UPDATE_PREVIOUS_BUNDLE_RETAINED"])
            .arg(previous)
            .status();
    }
}

fn finish_restart(
    previous: &Path,
    target: &Path,
    previous_exited: bool,
    open: impl Fn(&Path) -> bool,
) -> Result<(), &'static str> {
    if previous_exited && open(target) {
        return Ok(());
    }
    swap_apps(previous, target).map_err(|_| "APPLICATION_UPDATE_ROLLBACK_FAILED")?;
    if previous_exited {
        let _ = open(target);
    }
    Err(RESTART_FAILED)
}

// The same app executable acts as an unprivileged, short-lived restart helper.
// Only the previous bundle in our private staging directory can take this path.
pub(crate) fn handle_relaunch() -> bool {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new(RELAUNCH_MODE)) {
        return false;
    }
    if let Err(error) = relaunch_in_stage(&mut args) {
        report_relaunch_failure(error);
    }
    true
}

fn relaunch_in_stage(args: &mut impl Iterator<Item = std::ffi::OsString>) -> Result<(), &'static str> {
    let uid = unsafe { geteuid() };
    let pid = args.next().and_then(|value| value.to_str()?.parse::<c_int>().ok())
        .filter(|pid| *pid > 1).ok_or(RESTART_FAILED)?;
    let target = args.next().map(PathBuf::from).ok_or(RESTART_FAILED)?;
    if uid == 0 || args.next().is_some() {
        return Err(PERMISSION);
    }
    let executable = std::env::current_exe().and_then(|path| path.canonicalize()).map_err(|_| BUNDLE_INVALID)?;
    let previous = executable.ancestors().nth(3).ok_or(BUNDLE_INVALID)?;
    let stage_path = previous.ancestors().nth(5).ok_or(BUNDLE_INVALID)?;
    let meta = fs::symlink_metadata(stage_path).map_err(|_| BUNDLE_INVALID)?;
    if !stage_path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.starts_with(".lex-machina-update-"))
        || stage_path.parent() != target.parent()
        || stage_path.join("expanded/LexMachina-component.pkg/Payload/Applications").join(APP_NAME) != previous
        || !meta.is_dir() || meta.uid() != uid || meta.mode() & 0o077 != 0
        || bundle_version(&target)? <= bundle_version(previous)?
    {
        return Err(BUNDLE_INVALID);
    }

    let mut stage = Stage { path: stage_path.to_owned(), keep_previous: true };
    let result = finish_restart(previous, &target, wait_for_previous(pid), open_bundle);
    match result {
        Ok(()) => {
            stage.keep_previous = false;
            retire_previous(&mut stage, previous);
        }
        Err(RESTART_FAILED) => {
            // A successful rollback put the new, user-owned bundle in staging.
            stage.keep_previous = false;
        }
        Err(_) => {} // Preserve the previous bundle for recovery.
    }
    result
}

fn replace_and_restart(
    candidate: &Path,
    target: &Path,
    launch: impl FnOnce(&Path) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    swap_apps(candidate, target).map_err(permission_or_staging)?;
    if let Err(error) = launch(target) {
        swap_apps(candidate, target).map_err(|_| "APPLICATION_UPDATE_ROLLBACK_FAILED")?;
        return Err(error);
    }
    Ok(())
}

pub(crate) fn install(staging: &Path, token: &str) -> Result<(), &'static str> {
    let _attempt = UpdateAttempt::begin()?;
    let uid = unsafe { geteuid() };
    if uid == 0 {
        return Err(PERMISSION);
    }
    let current = std::env::current_exe()
        .and_then(|executable| executable.canonicalize())
        .map_err(|_| BUNDLE_INVALID)?;
    let target = current.ancestors().nth(3).ok_or(BUNDLE_INVALID)?;
    if target.extension().and_then(|ext| ext.to_str()) != Some("app")
        || current != target.join("Contents/MacOS").join(EXECUTABLE)
    {
        return Err(BUNDLE_INVALID);
    }
    let installed = bundle_version(target)?;
    let receipt = read_receipt(staging, token, uid)?;
    if receipt.version <= installed {
        return Err("APPLICATION_UPDATE_VERSION_NOT_NEWER");
    }

    let mut stage = Stage::new(target.parent().ok_or(BUNDLE_INVALID)?)?;
    let package = stage.path.join("package.pkg");
    copy_verified_package(staging, &receipt, &package, uid)?;
    let candidate = expand_package(&package, &stage.path)?;
    validate_candidate(&candidate, receipt.version)?;
    if bundle_version(target)? != installed {
        return Err("APPLICATION_UPDATE_VERSION_CHANGED");
    }
    if let Err(error) = replace_and_restart(&candidate, target, |target| schedule_restart(&candidate, target)) {
        if error == "APPLICATION_UPDATE_ROLLBACK_FAILED" {
            stage.keep_previous = true;
        }
        return Err(error);
    }
    stage.keep_previous = true; // The restart helper owns the rollback and cleanup now.
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_receipt(root: &Path, content: &[u8]) -> String {
        let digest = hex(&Sha256::digest(content));
        let stem = format!("update_1-2-4_{}", &digest[..16]);
        let token = format!("{stem}.json");
        let installer = format!("{stem}.pkg");
        let json = serde_json::json!({
            "schemaVersion": 1,
            "kind": "LEX_MACHINA_APPLICATION_UPDATE",
            "version": "1.2.4",
            "installerToken": installer,
            "bytes": content.len(),
            "sha256": digest
        });
        fs::write(root.join(&installer), content).unwrap();
        fs::write(root.join(&token), json.to_string()).unwrap();
        token
    }

    #[test]
    fn validates_the_private_snapshot_and_rejects_changed_or_symlinked_packages() {
        let temp = std::env::temp_dir().canonicalize().unwrap();
        let stage = Stage::new(&temp).unwrap();
        let destination = Stage::new(&temp).unwrap();
        let uid = unsafe { geteuid() };
        let token = write_receipt(&stage.path, b"original");
        let receipt = read_receipt(&stage.path, &token, uid).unwrap();
        assert_eq!(receipt.version, [1, 2, 4]);
        assert!(read_receipt(&stage.path, "../outside", uid).is_err());

        let verified = destination.path.join("verified.pkg");
        copy_verified_package(&stage.path, &receipt, &verified, uid).unwrap();
        let mutable = stage.path.join(&receipt.installer);
        fs::write(&mutable, b"modified").unwrap();
        assert_eq!(fs::read(&verified).unwrap(), b"original");
        assert_eq!(
            copy_verified_package(&stage.path, &receipt, &destination.path.join("modified.pkg"), uid),
            Err("APPLICATION_UPDATE_SHA256_MISMATCH")
        );

        fs::remove_file(&mutable).unwrap();
        std::os::unix::fs::symlink(&verified, &mutable).unwrap();
        assert_eq!(
            copy_verified_package(&stage.path, &receipt, &destination.path.join("linked.pkg"), uid),
            Err("APPLICATION_UPDATE_INSTALLER_MISSING")
        );
    }

    fn write_bundle(bundle: &Path, id: &str, version: &str) {
        let macos = bundle.join("Contents/MacOS");
        fs::create_dir_all(&macos).unwrap();
        fs::copy("/usr/bin/true", macos.join(EXECUTABLE)).unwrap();
        fs::write(
            bundle.join("Contents/Info.plist"),
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>{id}</string>
<key>CFBundleExecutable</key><string>{EXECUTABLE}</string>
<key>CFBundleShortVersionString</key><string>{version}</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>"#
            ),
        )
        .unwrap();
        let status = Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-", "--identifier", id])
            .arg(bundle)
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn rolls_back_when_launch_fails_or_previous_app_does_not_exit() {
        use std::cell::Cell;
        let temp = std::env::temp_dir().canonicalize().unwrap();
        let stage = Stage::new(&temp).unwrap();
        let target = stage.path.join("target");
        let previous = stage.path.join("previous");
        fs::write(&target, b"new").unwrap();
        fs::write(&previous, b"old").unwrap();
        let opens = Cell::new(0);
        let launch = |path: &Path| {
            opens.set(opens.get() + 1);
            fs::read(path).unwrap() == b"old"
        };
        assert_eq!(finish_restart(&previous, &target, true, launch), Err(RESTART_FAILED));
        assert_eq!(opens.get(), 2);
        assert_eq!(fs::read(&target).unwrap(), b"old");
        assert_eq!(fs::read(&previous).unwrap(), b"new");

        swap_apps(&previous, &target).unwrap();
        assert_eq!(finish_restart(&previous, &target, false, launch), Err(RESTART_FAILED));
        assert_eq!(opens.get(), 2);
        assert_eq!(fs::read(&target).unwrap(), b"old");
    }

    #[test]
    fn validates_the_release_metadata_and_numeric_order() {
        let temp = std::env::temp_dir().canonicalize().unwrap();
        let stage = Stage::new(&temp).unwrap();
        let uid = unsafe { geteuid() };
        let token = write_receipt(&stage.path, b"package");
        let path = stage.path.join(&token);
        let mut json: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        for (key, val) in [
            ("kind", serde_json::json!("OTHER")),
            ("schemaVersion", serde_json::json!(2)),
            ("version", serde_json::json!("1.2.5")),
            ("installerToken", serde_json::json!("../package.pkg")),
            ("bytes", serde_json::json!(0)),
        ] {
            let current = std::mem::replace(&mut json[key], val);
            fs::write(&path, json.to_string()).unwrap();
            assert!(read_receipt(&stage.path, &token, uid).is_err(), "{key}");
            json[key] = current;
        }
        assert!(version("1.20.1").unwrap() > version("1.3.40").unwrap());
        assert!(version("1.2.4-rc1").is_err());
    }

    #[test]
    fn expands_the_real_package_as_a_user_and_swaps_only_a_valid_bundle() {
        let temp = std::env::temp_dir().canonicalize().unwrap();
        let stage = Stage::new(&temp).unwrap();
        let sandbox = &stage.path;
        let payload = sandbox.join("payload");
        let scripts = sandbox.join("scripts");
        let incoming = payload.join("Applications").join(APP_NAME);
        fs::create_dir(&scripts).unwrap();
        write_bundle(&incoming, BUNDLE_ID, "1.2.4");
        let postinstall = scripts.join("postinstall");
        fs::write(&postinstall, "#!/bin/sh\nexit 99\n").unwrap();
        fs::set_permissions(&postinstall, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let component = sandbox.join("LexMachina-component.pkg");
        let status = Command::new("/usr/bin/pkgbuild")
            .arg("--root").arg(&payload)
            .arg("--scripts").arg(&scripts)
            .args(["--identifier", BUNDLE_ID, "--version", "1.2.4", "--install-location", "/"])
            .arg(&component)
            .status().unwrap();
        assert!(status.success());
        let package = sandbox.join("test.pkg");
        let status = Command::new("/usr/bin/productbuild")
            .arg("--package").arg(&component).arg(&package)
            .status().unwrap();
        assert!(status.success());

        let candidate = expand_package(&package, sandbox).unwrap();
        validate_candidate(&candidate, [1, 2, 4]).unwrap();
        assert_eq!(validate_candidate(&candidate, [1, 2, 5]), Err(BUNDLE_INVALID));
        let wrong_id = sandbox.join("Other.app");
        write_bundle(&wrong_id, "pl.test.unrelated", "1.2.4");
        assert_eq!(validate_candidate(&wrong_id, [1, 2, 4]), Err(BUNDLE_INVALID));

        let installed = sandbox.join(APP_NAME);
        write_bundle(&installed, BUNDLE_ID, "1.2.3");
        let failed = replace_and_restart(&candidate, &installed, |_| Err(RESTART_FAILED));
        assert_eq!(failed, Err(RESTART_FAILED));
        assert_eq!(bundle_version(&installed).unwrap(), [1, 2, 3]);
        assert_eq!(bundle_version(&candidate).unwrap(), [1, 2, 4]);
        replace_and_restart(&candidate, &installed, |target| {
            assert_eq!(target, &installed);
            assert_eq!(bundle_version(target).unwrap(), [1, 2, 4]);
            Ok(())
        }).unwrap();
        assert_eq!(bundle_version(&candidate).unwrap(), [1, 2, 3]);
    }
}
