//! Liquid Glass behind OfficeKit's floating overlays (approved mocks 2026-12-11).
//!
//! The Glass setting (Settings › General › Appearance: Clear, Tinted or Solid) lives in `app-settings.json`; this
//! module hands it to the native overlays and places glass behind the web cards of Quick Access and the Speech Coach
//! workspace. The drawing is in `macos-glass.swift`. Other platforms keep today's look: `glass_place` answers "none"
//! and the cards stay opaque.

use serde::{Deserialize, Serialize};

/// How see-through the overlays are. Clear is the default; Reduce Transparency in macOS settings always wins.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GlassLevel {
    #[default]
    Clear,
    Tinted,
    Solid,
}

impl GlassLevel {
    /// The code `officekit_glass_set_level` takes (the Swift `OfficeKitGlassLevel` raw values).
    pub fn code(self) -> i32 {
        match self {
            GlassLevel::Clear => 0,
            GlassLevel::Tinted => 1,
            GlassLevel::Solid => 2,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            GlassLevel::Clear => "clear",
            GlassLevel::Tinted => "tinted",
            GlassLevel::Solid => "solid",
        }
    }
}

/// The setting only means something where the overlays draw glass, so other platforms do not show it.
pub fn glass_setting_hidden(_: &GlassLevel) -> bool {
    !cfg!(target_os = "macos")
}

/// The web windows that may ask for glass behind their card. Any other window is refused.
pub const GLASS_WINDOWS: [&str; 2] = ["quick-controls", crate::coach_workspace::WINDOW_LABEL];

/// What a window answers when it has no native glass: the card keeps its opaque look.
pub const NO_GLASS: &str = "none";

const MAX_EDGE: f64 = 4096.0;
const MAX_RADIUS: f64 = 200.0;

/// A web card's box in CSS pixels from the window's top-left corner, and its corner radius.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GlassFrame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

impl GlassFrame {
    pub fn validate(&self) -> Result<(), String> {
        let values = [self.x, self.y, self.width, self.height, self.radius];
        if values.iter().any(|value| !value.is_finite()) {
            return Err("The card frame must be finite numbers".into());
        }
        if !(1.0..=MAX_EDGE).contains(&self.width) || !(1.0..=MAX_EDGE).contains(&self.height) {
            return Err("The card must be between 1 and 4096 pixels on each side".into());
        }
        if self.x.abs() > MAX_EDGE || self.y.abs() > MAX_EDGE {
            return Err("The card must be inside the window".into());
        }
        if !(0.0..=MAX_RADIUS).contains(&self.radius) {
            return Err("The corner radius must be between 0 and 200 pixels".into());
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn officekit_glass_set_level(code: i32);
    fn officekit_glass_place(
        window: *mut std::ffi::c_void,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        radius: f64,
    ) -> i32;
    fn officekit_window_glass_fill(window: *mut std::ffi::c_void, dark: i32) -> i32;
}

impl GlassLevel {
    fn from_code(code: i32) -> Option<Self> {
        [GlassLevel::Clear, GlassLevel::Tinted, GlassLevel::Solid]
            .into_iter()
            .find(|level| level.code() == code)
    }
}

/// What `glass_place` answers for the native result: the level the glass is drawn at (Solid while Reduce
/// Transparency is on), or "none" when it was not placed, failed, or did not answer in time.
pub fn glass_answer(drawn: Option<i32>) -> &'static str {
    drawn
        .and_then(GlassLevel::from_code)
        .map_or(NO_GLASS, GlassLevel::name)
}

/// Hands the level to the native overlays and asks the glass web windows to place their glass again.
pub fn apply_level(app: &tauri::AppHandle, level: GlassLevel) {
    #[cfg(target_os = "macos")]
    unsafe {
        officekit_glass_set_level(level.code());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = level;
    use tauri::Manager;
    for label in GLASS_WINDOWS.into_iter().chain([MAIN_WINDOW]) {
        if let Some(window) = app.get_webview_window(label) {
            // A fixed script with no data in it; the page asks for its glass again through `glass_place`.
            let _ =
                window.eval("window.officekitNativeGlass && window.officekitNativeGlass.refresh()");
        }
    }
}

/// Places glass behind the calling window's card and answers the level it is drawn at: "clear", "tinted" or
/// "solid", or "none" when there is no native glass (another platform, or it could not be placed).
#[tauri::command]
pub async fn glass_place(
    window: tauri::WebviewWindow,
    frame: GlassFrame,
) -> Result<String, String> {
    if !GLASS_WINDOWS.contains(&window.label()) {
        return Err("Only Quick Access and the Speech Coach workspace use native glass".into());
    }
    frame.validate()?;
    #[cfg(target_os = "macos")]
    {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                let drawn = target.ns_window().ok().map(|pointer| unsafe {
                    officekit_glass_place(
                        pointer,
                        frame.x,
                        frame.y,
                        frame.width,
                        frame.height,
                        frame.radius,
                    )
                });
                let _ = sender.send(drawn);
            })
            .map_err(|_| "Glass is unavailable".to_string())?;
        let drawn = tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(std::time::Duration::from_secs(2))
                .ok()
                .flatten()
        })
        .await
        .ok()
        .flatten();
        return Ok(glass_answer(drawn).to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Ok(NO_GLASS.to_string())
    }
}

/// The one window whose whole background is glass (approved 2026-12-11).
pub const MAIN_WINDOW: &str = "main";

/// The page's own theme, which the window's native appearance follows so the glass matches the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowTheme {
    Light,
    Dark,
}

/// Puts glass behind the whole main window, in the page's theme, and answers the level the page styles for: "clear",
/// "tinted" or "solid", or "none" when there is no native glass and the page keeps today's opaque look.
#[tauri::command]
pub async fn window_glass_place(
    window: tauri::WebviewWindow,
    theme: WindowTheme,
) -> Result<String, String> {
    if window.label() != MAIN_WINDOW {
        return Err("Only the main window has a glass background".into());
    }
    #[cfg(target_os = "macos")]
    {
        let dark = i32::from(theme == WindowTheme::Dark);
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let target = window.clone();
        window
            .run_on_main_thread(move || {
                let drawn = target
                    .ns_window()
                    .ok()
                    .map(|pointer| unsafe { officekit_window_glass_fill(pointer, dark) });
                let _ = sender.send(drawn);
            })
            .map_err(|_| "Glass is unavailable".to_string())?;
        let drawn = tauri::async_runtime::spawn_blocking(move || {
            receiver
                .recv_timeout(std::time::Duration::from_secs(2))
                .ok()
                .flatten()
        })
        .await
        .ok()
        .flatten();
        return Ok(glass_answer(drawn).to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = theme;
        Ok(NO_GLASS.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_theme_is_light_or_dark_only() {
        let parse = |text: &str| serde_json::from_str::<WindowTheme>(text);
        assert_eq!(parse("\"light\"").unwrap(), WindowTheme::Light);
        assert_eq!(parse("\"dark\"").unwrap(), WindowTheme::Dark);
        for bad in ["\"system\"", "\"Dark\"", "\"\"", "1", "null"] {
            assert!(parse(bad).is_err(), "{bad} must be refused");
        }
    }

    fn frame(x: f64, y: f64, width: f64, height: f64, radius: f64) -> GlassFrame {
        GlassFrame {
            x,
            y,
            width,
            height,
            radius,
        }
    }

    #[test]
    fn the_levels_match_the_native_codes_and_names() {
        assert_eq!(GlassLevel::default(), GlassLevel::Clear);
        assert_eq!(
            [GlassLevel::Clear, GlassLevel::Tinted, GlassLevel::Solid].map(GlassLevel::code),
            [0, 1, 2]
        );
        assert_eq!(
            [GlassLevel::Clear, GlassLevel::Tinted, GlassLevel::Solid].map(GlassLevel::name),
            ["clear", "tinted", "solid"]
        );
    }

    #[test]
    fn the_answer_is_the_drawn_level_or_none() {
        assert_eq!(glass_answer(Some(0)), "clear");
        assert_eq!(glass_answer(Some(1)), "tinted");
        assert_eq!(
            glass_answer(Some(2)),
            "solid",
            "Reduce Transparency draws solid"
        );
        assert_eq!(glass_answer(Some(-1)), NO_GLASS, "not placed");
        assert_eq!(glass_answer(Some(7)), NO_GLASS);
        assert_eq!(
            glass_answer(None),
            NO_GLASS,
            "no window, or no answer in time"
        );
    }

    #[test]
    fn only_the_three_level_names_are_accepted() {
        assert_eq!(
            serde_json::from_str::<GlassLevel>("\"tinted\"").unwrap(),
            GlassLevel::Tinted
        );
        assert!(serde_json::from_str::<GlassLevel>("\"Tinted\"").is_err());
        assert!(serde_json::from_str::<GlassLevel>("\"frosted\"").is_err());
        assert!(serde_json::from_str::<GlassLevel>("1").is_err());
    }

    #[test]
    fn a_card_frame_is_finite_bounded_and_inside_the_window() {
        assert!(frame(8.0, 8.0, 300.0, 420.0, 18.0).validate().is_ok());
        assert!(frame(0.0, 0.0, 1.0, 1.0, 0.0).validate().is_ok());
        assert!(frame(f64::NAN, 0.0, 10.0, 10.0, 4.0).validate().is_err());
        assert!(frame(0.0, 0.0, f64::INFINITY, 10.0, 4.0)
            .validate()
            .is_err());
        assert!(frame(0.0, 0.0, 0.0, 10.0, 4.0).validate().is_err());
        assert!(frame(0.0, 0.0, 10.0, 4097.0, 4.0).validate().is_err());
        assert!(frame(-5000.0, 0.0, 10.0, 10.0, 4.0).validate().is_err());
        assert!(frame(0.0, 0.0, 10.0, 10.0, -1.0).validate().is_err());
        assert!(frame(0.0, 0.0, 10.0, 10.0, 201.0).validate().is_err());
    }

    #[test]
    fn a_card_frame_has_exactly_the_five_fields() {
        let good = r#"{"x":8,"y":8,"width":300,"height":400,"radius":18}"#;
        assert!(serde_json::from_str::<GlassFrame>(good).is_ok());
        let extra = r#"{"x":8,"y":8,"width":300,"height":400,"radius":18,"window":"main"}"#;
        assert!(serde_json::from_str::<GlassFrame>(extra).is_err());
        let missing = r#"{"x":8,"y":8,"width":300,"height":400}"#;
        assert!(serde_json::from_str::<GlassFrame>(missing).is_err());
    }

    #[test]
    fn only_quick_access_and_the_coach_workspace_get_glass() {
        assert!(GLASS_WINDOWS.contains(&"quick-controls"));
        assert!(GLASS_WINDOWS.contains(&"coach-workspace"));
        assert!(!GLASS_WINDOWS.contains(&"main"));
        assert!(!GLASS_WINDOWS.contains(&"ergonomics"));
    }

    #[test]
    fn the_setting_shows_only_where_glass_is_drawn() {
        assert_eq!(
            glass_setting_hidden(&GlassLevel::Clear),
            !cfg!(target_os = "macos")
        );
    }
}
