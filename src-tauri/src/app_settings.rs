//! What first-run setup and the Settings page remember between launches.
//!
//! One small file in the app data folder: whether setup has run (and when), and the speech model the
//! owner chose. The tool switches and permissions are not copied here; they stay with the code that owns
//! them (desktop settings, the dictation shortcut, macOS itself), so nothing can disagree.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use crate::dictation::DictationModel;
use crate::native_glass::GlassLevel;

const SETTINGS_FILE: &str = "app-settings.json";
const MAX_SETTINGS_BYTES: u64 = 4 * 1024;
/// Bump when setup gains a step that existing users should see once.
pub const SETUP_VERSION: u32 = 1;
const MAX_DATE_CHARS: usize = 40;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub setup_done: bool,
    pub setup_version: u32,
    /// ISO date text from the window, shown as "Setup done · 23 Oct 2026".
    pub setup_completed_at: Option<String>,
    pub model_id: Option<String>,
    /// How see-through the floating overlays are (Settings › General › Appearance › Glass). Sent only on macOS,
    /// where the overlays draw glass, so the row shows only there.
    #[serde(
        deserialize_with = "lenient_glass",
        skip_serializing_if = "crate::native_glass::glass_setting_hidden"
    )]
    pub glass: GlassLevel,
    /// How the Weather widget and Home show temperatures (Settings › General › Appearance › Temperature).
    #[serde(deserialize_with = "lenient_temperature")]
    pub temperature: TemperatureUnit,
}

/// °C, °F, or the unit set in System Settings › General › Language & Region (the default).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TemperatureUnit {
    #[default]
    Auto,
    Celsius,
    Fahrenheit,
}

impl TemperatureUnit {
    /// Whether temperatures are shown in Fahrenheit; `system` is asked only for Follow macOS.
    pub fn fahrenheit(self, system: impl FnOnce() -> bool) -> bool {
        match self {
            Self::Celsius => false,
            Self::Fahrenheit => true,
            Self::Auto => system(),
        }
    }
}

/// An unknown saved unit means Follow macOS, and keeps the rest of the file.
fn lenient_temperature<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<TemperatureUnit, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// Regions whose default temperature unit is Fahrenheit, from CLDR's unit preferences, which macOS follows when no
/// Temperature was chosen in Language & Region. Not "not metric": Liberia and Myanmar are not metric but use Celsius.
const FAHRENHEIT_REGIONS: [&str; 6] = ["US", "BS", "BZ", "KY", "PR", "PW"];

/// Follow macOS: the Temperature chosen in Language & Region, otherwise the region's default.
pub fn follows_fahrenheit(chosen: Option<&str>, region: Option<&str>) -> bool {
    match chosen {
        Some("Fahrenheit") => true,
        Some("Celsius") => false,
        _ => region.is_some_and(|code| FAHRENHEIT_REGIONS.contains(&code)),
    }
}

#[cfg(target_os = "macos")]
pub fn system_fahrenheit() -> bool {
    use objc2_foundation::{ns_string, NSLocale, NSUserDefaults};
    let chosen = NSUserDefaults::standardUserDefaults()
        .stringForKey(ns_string!("AppleTemperatureUnit"))
        .map(|unit| unit.to_string());
    // The auto-updating locale, so a region changed while the app runs is used at once.
    let region = NSLocale::autoupdatingCurrentLocale()
        .countryCode()
        .map(|code| code.to_string());
    follows_fahrenheit(chosen.as_deref(), region.as_deref())
}

#[cfg(not(target_os = "macos"))]
pub fn system_fahrenheit() -> bool {
    false
}

/// Whether the Weather widget and Home show Fahrenheit now, from the saved choice.
pub fn fahrenheit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    read(&app.state::<AppSettingsRuntime>())
        .temperature
        .fahrenheit(system_fahrenheit)
}

/// An unknown saved level means Clear; it must not throw away the rest of the file (setup done, the model).
fn lenient_glass<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<GlassLevel, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettingsUpdate {
    pub setup_done: Option<bool>,
    pub setup_completed_at: Option<String>,
    pub model_id: Option<String>,
    pub glass: Option<GlassLevel>,
    pub temperature: Option<TemperatureUnit>,
}

impl AppSettings {
    /// Applies one update; an invalid field refuses the whole update and changes nothing.
    pub fn apply(&mut self, update: AppSettingsUpdate) -> Result<(), String> {
        if let Some(id) = update.model_id.as_deref() {
            if DictationModel::from_id(id).is_none() {
                return Err("Choose one of the supported local speech models".into());
            }
        }
        if let Some(date) = update.setup_completed_at.as_deref() {
            if date.chars().count() > MAX_DATE_CHARS || date.chars().any(char::is_control) {
                return Err("The setup date is not valid".into());
            }
        }
        if let Some(done) = update.setup_done {
            self.setup_done = done;
            self.setup_version = if done { SETUP_VERSION } else { 0 };
            if !done {
                self.setup_completed_at = None;
            }
        }
        if self.setup_done {
            if let Some(date) = update.setup_completed_at {
                self.setup_completed_at = Some(date);
            }
        }
        if let Some(id) = update.model_id {
            self.model_id = Some(id);
        }
        if let Some(glass) = update.glass {
            self.glass = glass;
        }
        if let Some(unit) = update.temperature {
            self.temperature = unit;
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct AppSettingsRuntime {
    state: Mutex<AppSettings>,
    directory: Mutex<Option<PathBuf>>,
}

pub fn load(directory: &Path) -> AppSettings {
    let path = directory.join(SETTINGS_FILE);
    let Ok(metadata) = std::fs::metadata(&path) else {
        return AppSettings::default();
    };
    if !metadata.is_file() || metadata.len() > MAX_SETTINGS_BYTES {
        return AppSettings::default();
    }
    std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn save(directory: &Path, settings: &AppSettings) -> Result<(), String> {
    let failed = || "Could not save settings".to_string();
    std::fs::create_dir_all(directory).map_err(|_| failed())?;
    let bytes = serde_json::to_vec_pretty(settings).map_err(|_| failed())?;
    let temporary = directory.join(format!("{SETTINGS_FILE}.tmp"));
    std::fs::write(&temporary, bytes).map_err(|_| failed())?;
    std::fs::rename(&temporary, directory.join(SETTINGS_FILE)).map_err(|_| failed())
}

/// Loads the saved settings at launch.
pub fn restore(app: &tauri::AppHandle) {
    let runtime = app.state::<AppSettingsRuntime>();
    let directory = app.path().app_data_dir().ok();
    if let (Some(directory), Ok(mut state)) = (directory.as_ref(), runtime.state.lock()) {
        *state = load(directory);
    }
    if let Ok(mut slot) = runtime.directory.lock() {
        *slot = directory;
    };
    crate::native_glass::apply_level(app, read(&runtime).glass);
}

fn read(runtime: &AppSettingsRuntime) -> AppSettings {
    match runtime.state.lock() {
        Ok(state) => state.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

#[tauri::command]
pub fn app_settings_status(runtime: State<'_, AppSettingsRuntime>) -> AppSettings {
    read(&runtime)
}

#[tauri::command]
pub fn app_settings_save(
    app: tauri::AppHandle,
    runtime: State<'_, AppSettingsRuntime>,
    update: AppSettingsUpdate,
) -> Result<AppSettings, String> {
    let (saved, glass_changed) = save_update(&runtime, update)?;
    if glass_changed {
        crate::native_glass::apply_level(&app, saved.glass);
    }
    Ok(saved)
}

/// Saves an update and says, under the same lock, whether the Glass level changed (the overlays redraw only then).
fn save_update(
    runtime: &AppSettingsRuntime,
    update: AppSettingsUpdate,
) -> Result<(AppSettings, bool), String> {
    let mut state = runtime
        .state
        .lock()
        .map_err(|_| "Settings are unavailable".to_string())?;
    let mut next = state.clone();
    next.apply(update)?;
    if let Ok(directory) = runtime.directory.lock() {
        if let Some(directory) = directory.as_ref() {
            save(directory, &next)?;
        }
    }
    let glass_changed = next.glass != state.glass;
    *state = next.clone();
    Ok((next, glass_changed))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!("officekit-app-settings-{name}"));
        let _ = std::fs::remove_dir_all(&directory);
        directory
    }

    fn done(date: &str) -> AppSettingsUpdate {
        AppSettingsUpdate {
            setup_done: Some(true),
            setup_completed_at: Some(date.into()),
            ..AppSettingsUpdate::default()
        }
    }

    #[test]
    fn a_new_mac_has_not_run_setup() {
        let settings = AppSettings::default();
        assert!(!settings.setup_done && settings.setup_version == 0);
        assert!(settings.setup_completed_at.is_none() && settings.model_id.is_none());
    }

    #[test]
    fn finishing_setup_records_the_version_and_date() {
        let mut settings = AppSettings::default();
        settings.apply(done("2026-10-23")).unwrap();
        assert!(settings.setup_done);
        assert_eq!(settings.setup_version, SETUP_VERSION);
        assert_eq!(settings.setup_completed_at.as_deref(), Some("2026-10-23"));
    }

    #[test]
    fn marking_setup_not_done_clears_the_date() {
        let mut settings = AppSettings::default();
        settings.apply(done("2026-10-23")).unwrap();
        settings
            .apply(AppSettingsUpdate {
                setup_done: Some(false),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert!(!settings.setup_done && settings.setup_version == 0);
        assert!(settings.setup_completed_at.is_none());
    }

    #[test]
    fn only_a_supported_model_can_be_saved() {
        let mut settings = AppSettings::default();
        let bad = AppSettingsUpdate {
            model_id: Some("gpt".into()),
            setup_done: Some(true),
            ..AppSettingsUpdate::default()
        };
        assert!(settings.apply(bad).is_err());
        assert_eq!(
            settings,
            AppSettings::default(),
            "a refused update changes nothing"
        );
        settings
            .apply(AppSettingsUpdate {
                model_id: Some("whisper_small".into()),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert_eq!(settings.model_id.as_deref(), Some("whisper_small"));
    }

    #[test]
    fn the_date_is_bounded_and_has_no_control_characters() {
        let mut settings = AppSettings::default();
        assert!(settings
            .apply(done(&"x".repeat(MAX_DATE_CHARS + 1)))
            .is_err());
        assert!(settings.apply(done("2026\n10")).is_err());
        assert_eq!(settings, AppSettings::default());
    }

    #[test]
    fn a_date_without_finishing_setup_is_ignored() {
        let mut settings = AppSettings::default();
        settings
            .apply(AppSettingsUpdate {
                setup_completed_at: Some("2026-10-23".into()),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert!(settings.setup_completed_at.is_none());
    }

    #[test]
    fn saved_settings_come_back_after_a_restart() {
        let directory = scratch("roundtrip");
        let mut settings = AppSettings::default();
        settings.apply(done("2026-10-23")).unwrap();
        settings
            .apply(AppSettingsUpdate {
                model_id: Some("parakeet_v3".into()),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        save(&directory, &settings).unwrap();
        assert_eq!(load(&directory), settings);
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn glass_starts_clear_and_saves_like_any_other_setting() {
        let directory = scratch("glass");
        let mut settings = AppSettings::default();
        assert_eq!(settings.glass, GlassLevel::Clear);
        settings
            .apply(AppSettingsUpdate {
                glass: Some(GlassLevel::Tinted),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert_eq!(settings.glass, GlassLevel::Tinted);
        save(&directory, &settings).unwrap();
        let restored = load(&directory);
        if cfg!(target_os = "macos") {
            assert_eq!(restored.glass, GlassLevel::Tinted);
        } else {
            assert_eq!(restored.glass, GlassLevel::Clear, "not written off macOS");
        }
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn the_overlays_are_told_only_when_the_glass_level_changes() {
        let runtime = AppSettingsRuntime::default();
        let glass = |level| AppSettingsUpdate {
            glass: Some(level),
            ..AppSettingsUpdate::default()
        };
        let (saved, changed) = save_update(&runtime, glass(GlassLevel::Tinted)).unwrap();
        assert_eq!(saved.glass, GlassLevel::Tinted);
        assert!(changed);
        assert!(!save_update(&runtime, glass(GlassLevel::Tinted)).unwrap().1);
        assert!(!save_update(&runtime, done("2026-12-11")).unwrap().1);
        assert!(save_update(&runtime, glass(GlassLevel::Clear)).unwrap().1);
    }

    #[test]
    fn an_unknown_saved_glass_level_keeps_the_rest_of_the_file() {
        let saved =
            r#"{"setupDone":true,"setupVersion":1,"modelId":"parakeet_v3","glass":"frosted"}"#;
        let settings: AppSettings = serde_json::from_str(saved).unwrap();
        assert!(settings.setup_done);
        assert_eq!(settings.model_id.as_deref(), Some("parakeet_v3"));
        assert_eq!(settings.glass, GlassLevel::Clear);
        let without: AppSettings = serde_json::from_str(r#"{"setupDone":true}"#).unwrap();
        assert_eq!(without.glass, GlassLevel::Clear);
    }

    #[test]
    fn a_glass_update_must_name_one_of_the_three_levels() {
        assert!(serde_json::from_str::<AppSettingsUpdate>(r#"{"glass":"solid"}"#).is_ok());
        assert!(serde_json::from_str::<AppSettingsUpdate>(r#"{"glass":"frosted"}"#).is_err());
        assert!(serde_json::from_str::<AppSettingsUpdate>(r#"{"glass":2}"#).is_err());
    }

    #[test]
    fn the_glass_level_is_sent_to_the_window_only_on_macos() {
        let json = serde_json::to_value(AppSettings::default()).unwrap();
        assert_eq!(json.get("glass").is_some(), cfg!(target_os = "macos"));
    }

    #[test]
    fn the_temperature_unit_follows_macos_until_one_is_chosen_and_comes_back_after_a_restart() {
        let directory = scratch("temperature");
        let mut settings = AppSettings::default();
        assert_eq!(settings.temperature, TemperatureUnit::Auto);
        assert!(settings.temperature.fahrenheit(|| true));
        assert!(!settings.temperature.fahrenheit(|| false));
        settings
            .apply(AppSettingsUpdate {
                temperature: Some(TemperatureUnit::Celsius),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert!(
            !settings
                .temperature
                .fahrenheit(|| panic!("macOS is not asked once °C is chosen")),
            "°C on a Mac set to Fahrenheit"
        );
        save(&directory, &settings).unwrap();
        assert_eq!(load(&directory).temperature, TemperatureUnit::Celsius);
        settings
            .apply(AppSettingsUpdate {
                temperature: Some(TemperatureUnit::Fahrenheit),
                ..AppSettingsUpdate::default()
            })
            .unwrap();
        assert!(settings.temperature.fahrenheit(|| false));
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn the_unit_the_widget_and_home_are_given_is_the_saved_choice() {
        let app = tauri::test::mock_app();
        app.manage(AppSettingsRuntime::default());
        let runtime = app.state::<AppSettingsRuntime>();
        let unit = |unit| AppSettingsUpdate {
            temperature: Some(unit),
            ..AppSettingsUpdate::default()
        };
        save_update(&runtime, unit(TemperatureUnit::Fahrenheit)).unwrap();
        assert!(fahrenheit(app.handle()));
        save_update(&runtime, unit(TemperatureUnit::Celsius)).unwrap();
        assert!(!fahrenheit(app.handle()));
        save_update(&runtime, unit(TemperatureUnit::Auto)).unwrap();
        assert_eq!(fahrenheit(app.handle()), system_fahrenheit());
    }

    #[test]
    fn follow_macos_takes_the_chosen_unit_and_otherwise_the_region_default() {
        assert!(follows_fahrenheit(Some("Fahrenheit"), Some("GB")));
        assert!(!follows_fahrenheit(Some("Celsius"), Some("US")));
        for fahrenheit in ["US", "BS", "BZ", "KY", "PR", "PW"] {
            assert!(follows_fahrenheit(None, Some(fahrenheit)), "{fahrenheit}");
        }
        // Not metric, yet Celsius: the rule is the region's temperature default, not its measurement system.
        for celsius in ["LR", "MM", "GB", "IN", "DE", "CA", "AU"] {
            assert!(!follows_fahrenheit(None, Some(celsius)), "{celsius}");
        }
        assert!(!follows_fahrenheit(None, None));
        assert!(
            !follows_fahrenheit(Some("Kelvin"), Some("GB")),
            "an odd stored value falls back to the region"
        );
        assert!(follows_fahrenheit(Some("Kelvin"), Some("US")));
    }

    #[test]
    fn a_temperature_update_must_name_one_of_the_three_choices_and_an_unknown_saved_one_keeps_the_file(
    ) {
        for ok in [
            r#"{"temperature":"auto"}"#,
            r#"{"temperature":"celsius"}"#,
            r#"{"temperature":"fahrenheit"}"#,
        ] {
            assert!(
                serde_json::from_str::<AppSettingsUpdate>(ok).is_ok(),
                "{ok}"
            );
        }
        for bad in [
            r#"{"temperature":"kelvin"}"#,
            r#"{"temperature":1}"#,
            r#"{"temperature":"F"}"#,
        ] {
            assert!(
                serde_json::from_str::<AppSettingsUpdate>(bad).is_err(),
                "{bad}"
            );
        }
        let saved: AppSettings = serde_json::from_str(
            r#"{"setupDone":true,"modelId":"parakeet_v3","temperature":"rankine"}"#,
        )
        .unwrap();
        assert!(saved.setup_done);
        assert_eq!(saved.model_id.as_deref(), Some("parakeet_v3"));
        assert_eq!(saved.temperature, TemperatureUnit::Auto);
        let json = serde_json::to_value(AppSettings::default()).unwrap();
        assert_eq!(
            json["temperature"], "auto",
            "the window reads the choice from the status"
        );
    }

    #[test]
    fn a_missing_oversized_or_corrupt_file_means_not_set_up() {
        let directory = scratch("bad");
        assert_eq!(load(&directory), AppSettings::default());
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join(SETTINGS_FILE), "not json").unwrap();
        assert_eq!(load(&directory), AppSettings::default());
        std::fs::write(
            directory.join(SETTINGS_FILE),
            vec![b' '; (MAX_SETTINGS_BYTES + 1) as usize],
        )
        .unwrap();
        assert_eq!(load(&directory), AppSettings::default());
        let _ = std::fs::remove_dir_all(&directory);
    }
}
