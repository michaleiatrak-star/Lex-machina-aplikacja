// Windows: a desktop window only, no console window next to it (user 2026-11-15: the server
// window is of no use to the user). Debug builds keep the console for the logs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "macos")]
    if lex_machina_desktop_lib::relaunch_macos_update_if_requested() {
        return;
    }
    lex_machina_desktop_lib::run();
}
