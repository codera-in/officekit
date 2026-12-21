//! The first launch: the Mac's screen fades to black, the first-open film plays over the whole of it, and its last shot
//! lands exactly where the OfficeKit window sits (ui/intro/intro.js; owner, 2026-12-20). The film has its own
//! borderless, see-through window above the menu bar; its page draws the black and both fades. The main window waits
//! underneath at Home, and shows the setup card once `intro_film_open` answers.
//!
//! It can never keep the screen: a page that isn't ready in time is closed before it is ever shown, and a film that
//! runs past its limit is closed too.
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::Manager;

pub const LABEL: &str = "intro-film";
const READY_WITHIN: Duration = Duration::from_secs(6);
const FILM_WITHIN: Duration = Duration::from_secs(25);
const RING_OUT: Duration = Duration::from_millis(2200);
const MAX_HOME_BYTES: usize = 4 * 1024 * 1024;
/// NSScreenSaverWindowLevel: over the menu bar and the Dock.
const OVER_EVERYTHING: isize = 1000;

/// The main window's own Home, theme and sidebar width: the film's last screen is a copy of it.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct View {
    home: String,
    theme: String,
    side: f64,
}

impl View {
    fn check(&self) -> Result<(), String> {
        let known_theme = matches!(self.theme.as_str(), "light" | "dark");
        if self.home.len() > MAX_HOME_BYTES || !known_theme || !(0.0..=2000.0).contains(&self.side)
        {
            return Err("The first-open film could not use that view.".into());
        }
        Ok(())
    }
}

/// Where the main window is on the film's screen, in points from the screen's top left.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Frame {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Serialize)]
pub struct Shot {
    #[serde(flatten)]
    view: View,
    frame: Frame,
}

struct Film {
    view: View,
    frame: Frame,
    said: Sender<Said>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Said {
    Shown,
    Ended,
}

#[derive(Default)]
pub struct IntroFilm(Mutex<Option<Film>>);

impl IntroFilm {
    fn with<T>(&self, f: impl FnOnce(&mut Option<Film>) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }
}

fn frame_on_screen(window: (i32, i32), size: (u32, u32), screen: (i32, i32), scale: f64) -> Frame {
    Frame {
        x: f64::from(window.0 - screen.0) / scale,
        y: f64::from(window.1 - screen.1) / scale,
        w: f64::from(size.0) / scale,
        h: f64::from(size.1) / scale,
    }
}

/// Waits for the film: `Err` when it never got on screen, so the window plays it inside itself instead.
/// `Ok(true)` when it ended by itself, `Ok(false)` when it ran past its limit.
fn wait(
    said: &std::sync::mpsc::Receiver<Said>,
    ready: Duration,
    film: Duration,
) -> Result<bool, String> {
    match said.recv_timeout(ready) {
        Ok(Said::Shown) => {}
        Ok(Said::Ended) => return Ok(true),
        Err(_) => return Err("The first-open film did not start.".into()),
    }
    Ok(said.recv_timeout(film).is_ok())
}

/// Hands the Mac back at once. A film that ended by itself is see-through by now: it takes no more clicks and goes when
/// its last notes have rung out.
fn close(app: &tauri::AppHandle, ring_out: Duration) {
    app.state::<IntroFilm>().with(|film| *film = None);
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.set_ignore_cursor_events(true);
        if ring_out.is_zero() {
            let _ = window.destroy();
        } else {
            std::thread::spawn(move || {
                std::thread::sleep(ring_out);
                let _ = window.destroy();
            });
        }
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
}

/// Main window: plays the film over the whole screen and answers when it is over.
#[tauri::command]
pub async fn intro_film_open(window: tauri::WebviewWindow, view: View) -> Result<(), String> {
    view.check()?;
    let app = window.app_handle().clone();
    let no = |_| String::from("The first-open film could not open.");
    if app.get_webview_window(LABEL).is_some()
        || window.is_fullscreen().map_err(no)?
        || !window.is_visible().map_err(no)?
    {
        return Err("The first-open film could not open.".into());
    }
    let screen = window
        .current_monitor()
        .map_err(no)?
        .ok_or("The first-open film found no screen.")?;
    let scale = screen.scale_factor();
    let at = window.outer_position().map_err(no)?;
    let size = window.inner_size().map_err(no)?;
    let corner = screen.position();
    let frame = frame_on_screen(
        (at.x, at.y),
        (size.width, size.height),
        (corner.x, corner.y),
        scale,
    );
    let (origin, area) = (
        corner.to_logical::<f64>(scale),
        screen.size().to_logical::<f64>(scale),
    );

    let (said, heard) = channel();
    app.state::<IntroFilm>()
        .with(|film| *film = Some(Film { view, frame, said }));
    let built = tauri::WebviewWindowBuilder::new(
        &app,
        LABEL,
        tauri::WebviewUrl::App("assets/officekit-intro.html#film".into()),
    )
    .title("OfficeKit")
    .position(origin.x, origin.y)
    .inner_size(area.width, area.height)
    .decorations(false)
    .resizable(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build();
    if built.is_err() {
        close(&app, Duration::ZERO);
        return Err("The first-open film could not open.".into());
    }
    let answer =
        tauri::async_runtime::spawn_blocking(move || wait(&heard, READY_WITHIN, FILM_WITHIN))
            .await
            .unwrap_or_else(|_| Err("The first-open film stopped.".into()));
    let ring_out = if answer == Ok(true) {
        RING_OUT
    } else {
        Duration::ZERO
    };
    close(&app, ring_out);
    answer.map(|_| ())
}

/// Main window: its Home as it is now. The film copies it late, once readings and tools have arrived.
#[tauri::command]
pub fn intro_film_view(state: tauri::State<'_, IntroFilm>, view: View) -> Result<(), String> {
    view.check()?;
    state.with(|film| {
        if let Some(film) = film {
            film.view = view;
        }
    });
    Ok(())
}

/// Film window: what to land on.
#[tauri::command]
pub fn intro_film_shot(state: tauri::State<'_, IntroFilm>) -> Result<Shot, String> {
    state
        .with(|film| {
            film.as_ref().map(|f| Shot {
                view: f.view.clone(),
                frame: f.frame,
            })
        })
        .ok_or_else(|| "The first-open film is over.".into())
}

/// Film window: its page is drawn (still see-through), so it goes over the screen.
#[tauri::command]
pub fn intro_film_show(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, IntroFilm>,
) -> Result<(), String> {
    window
        .show()
        .and_then(|()| window.set_focus())
        .map_err(|_| "The first-open film could not be shown.")?;
    #[cfg(target_os = "macos")]
    {
        let film = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(pointer) = film.ns_window() {
                let address = pointer as usize;
                let _ = crate::ergonomics::guard_appkit(move || unsafe {
                    let ns_window = &*(address as *const objc2_app_kit::NSWindow);
                    let _: () = objc2::msg_send![ns_window, setLevel: OVER_EVERYTHING];
                });
            }
        });
    }
    state.with(|film| {
        if let Some(film) = film {
            let _ = film.said.send(Said::Shown);
        }
    });
    Ok(())
}

/// Film window: the screen is black, so the main window can put Home behind it.
#[tauri::command]
pub fn intro_film_covered(app: tauri::AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval("window.OfficeKitIntroHost&&window.OfficeKitIntroHost.covered()");
    }
}

/// Film window: it has faded away.
#[tauri::command]
pub fn intro_film_end(state: tauri::State<'_, IntroFilm>) {
    state.with(|film| {
        if let Some(film) = film {
            let _ = film.said.send(Said::Ended);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(home: &str, theme: &str, side: f64) -> View {
        View {
            home: home.into(),
            theme: theme.into(),
            side,
        }
    }

    #[test]
    fn the_window_is_placed_in_points_on_its_own_screen() {
        // A second screen to the left, at 2x.
        let frame = frame_on_screen((-3000, 300), (2480, 1680), (-3456, 0), 2.0);
        assert_eq!(
            frame,
            Frame {
                x: 228.0,
                y: 150.0,
                w: 1240.0,
                h: 840.0
            }
        );
    }

    #[test]
    fn a_film_that_never_shows_fails_and_one_that_never_ends_is_ended() {
        let short = Duration::from_millis(20);
        let (_silent, heard) = channel();
        assert!(wait(&heard, short, short).is_err());
        let (said, heard) = channel();
        said.send(Said::Shown).unwrap();
        assert_eq!(
            wait(&heard, short, short),
            Ok(false),
            "shown, then past its limit"
        );
        let (said, heard) = channel();
        said.send(Said::Shown).unwrap();
        said.send(Said::Ended).unwrap();
        assert_eq!(wait(&heard, short, Duration::from_secs(60)), Ok(true));
        let (said, heard) = channel::<Said>();
        drop(said);
        assert!(wait(&heard, Duration::from_secs(60), short).is_err());
    }

    #[test]
    fn a_view_is_bounded() {
        assert!(view("<div></div>", "dark", 224.0).check().is_ok());
        assert!(view("", "blue", 224.0).check().is_err());
        assert!(view("", "light", f64::NAN).check().is_err());
        assert!(view("", "light", -1.0).check().is_err());
        assert!(view(&"x".repeat(MAX_HOME_BYTES + 1), "light", 224.0)
            .check()
            .is_err());
    }

    #[test]
    fn the_film_gets_the_newest_home_and_nothing_once_it_is_over() {
        let app = tauri::test::mock_app();
        app.manage(IntroFilm::default());
        assert!(intro_film_shot(app.state()).is_err());
        let (said, heard) = channel();
        let frame = Frame {
            x: 1.0,
            y: 2.0,
            w: 3.0,
            h: 4.0,
        };
        app.state::<IntroFilm>().with(|film| {
            *film = Some(Film {
                view: view("old", "light", 224.0),
                frame,
                said,
            })
        });
        assert!(intro_film_view(app.state(), view("new", "neon", 224.0)).is_err());
        intro_film_view(app.state(), view("new", "dark", 224.0)).unwrap();
        let shot = serde_json::to_value(intro_film_shot(app.state()).unwrap()).unwrap();
        assert_eq!(shot["home"], "new");
        assert_eq!(shot["frame"]["w"], 3.0);
        intro_film_end(app.state());
        assert_eq!(heard.try_recv(), Ok(Said::Ended));
    }

    #[test]
    fn only_the_film_drives_the_film_and_only_main_opens_it() {
        use crate::ergonomics_access::command_allowed;
        for command in [
            "intro_film_shot",
            "intro_film_show",
            "intro_film_covered",
            "intro_film_end",
        ] {
            assert!(command_allowed(LABEL, command, "development"), "{command}");
            assert!(
                !command_allowed("main", command, "development"),
                "{command}"
            );
        }
        for command in ["intro_film_open", "intro_film_view"] {
            assert!(command_allowed("main", command, "development"), "{command}");
            assert!(!command_allowed(LABEL, command, "development"), "{command}");
            assert!(
                !command_allowed("quick-controls", command, "development"),
                "{command}"
            );
        }
        assert!(!command_allowed(LABEL, "license_activate", "development"));
    }
}
