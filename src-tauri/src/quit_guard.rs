// Quit from the app menu or ⌘Q goes through the same question as Quit in the menu-bar menu (tools batch 1, TB-9):
// the page knows about an unsaved Markdown draft, a recording or a file job, asks, and calls `officekit_quit` itself.
// macOS's own Quit item ends the app without telling it, so the app menu carries an item of ours instead.
// Quit from the Dock icon, logout and shutdown do not pass through the menu and are not asked about.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Listener, Manager};

pub const MENU_ID: &str = "officekit-app-quit";
/// Sent by the main page once it listens for "quit".
pub const PAGE_READY_EVENT: &str = "officekit-quit-guard-ready";
/// Sent by the main page when it is about to ask, so the question is not behind a hidden window.
pub const PAGE_ASKING_EVENT: &str = "officekit-quit-guard-asking";

static PAGE_READY: AtomicBool = AtomicBool::new(false);

#[derive(Debug, PartialEq, Eq)]
pub enum QuitRoute {
    AskPage,
    Exit,
}

/// Before the main page has said it listens, or without a main window, the app quits at once. A page that hangs
/// later cannot be told apart here; Dock Quit and Force Quit still work then.
pub fn route(page_ready: bool, main_window_exists: bool) -> QuitRoute {
    if page_ready && main_window_exists {
        QuitRoute::AskPage
    } else {
        QuitRoute::Exit
    }
}

/// Tauri's default menu with the last item of the app submenu, the system Quit, replaced.
#[cfg(target_os = "macos")]
pub fn app_menu<R: tauri::Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem};

    let menu = Menu::default(app)?;
    let items = menu.items()?;
    if let Some(submenu) = items.first().and_then(|item| item.as_submenu()) {
        let count = submenu.items()?.len();
        submenu.remove_at(count.saturating_sub(1))?;
        submenu.append(&MenuItem::with_id(
            app,
            MENU_ID,
            format!("Quit {}", app.package_info().name),
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

pub fn on_menu_event(app: &AppHandle, id: &str) {
    if id == MENU_ID {
        request(app);
    }
}

/// Quits, or lets the main page ask first.
pub fn request(app: &AppHandle) {
    let main_window_exists = app.get_webview_window("main").is_some();
    match route(PAGE_READY.load(Ordering::SeqCst), main_window_exists) {
        QuitRoute::AskPage => {
            let _ = app.emit("quick-access", serde_json::json!({"action": "quit"}));
        }
        QuitRoute::Exit => app.exit(0),
    }
}

pub fn listen(app: &AppHandle) {
    app.listen_any(PAGE_READY_EVENT, |_| {
        PAGE_READY.store(true, Ordering::SeqCst);
    });
    let handle = app.clone();
    app.listen_any(PAGE_ASKING_EVENT, move |_| {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ready_main_page_is_asked() {
        assert_eq!(route(true, true), QuitRoute::AskPage);
    }

    #[test]
    fn without_a_page_that_can_answer_quit_still_quits() {
        assert_eq!(route(false, true), QuitRoute::Exit);
        assert_eq!(route(true, false), QuitRoute::Exit);
        assert_eq!(route(false, false), QuitRoute::Exit);
    }
}
