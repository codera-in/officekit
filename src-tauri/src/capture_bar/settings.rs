//! Capture bar settings: the strict DTO the Screenshot tool saves, and the `capture-bar.json` store.
//!
//! Loading never writes: an unreadable file falls back to defaults and is left as it is.

use std::path::Path;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const FILE: &str = "capture-bar.json";
const MAX_BYTES: u64 = 16 * 1024;
const VERSION: u32 = 1;
// Seconds a ready preview stays open: 30 s, 1, 2 and 5 minutes, or 0 for Never (approved 2026-12-05; the 3, 6 and 10 second
// choices were too short to read a preview).
const CLOSE_CHOICES: [u32; 5] = [0, 30, 60, 120, 300];
// The short choices an older settings file may still hold; they move to the shortest new choice when it loads.
const RETIRED_CLOSE_CHOICES: [u32; 3] = [3, 6, 10];
const KEEP_CHOICES: [u32; 3] = [1, 7, 30];
const CLOSE_MESSAGE: &str = "Choose 30 seconds, 1, 2 or 5 minutes, or Never";
const KEEP_MESSAGE: &str = "Keep originals for 1, 7 or 30 days";
const VERSION_MESSAGE: &str = "Unsupported capture bar settings version";
const SAVE_MESSAGE: &str = "Could not save capture bar settings";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct Sources {
    pub shortcut: bool,
    pub folder: bool,
    pub clipboard: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum AutoAction {
    #[default]
    Compress,
    Convert {
        format: ConvertFormat,
    },
    Pipeline {
        #[serde(rename = "pipelineId")]
        pipeline_id: Uuid,
    },
    Off,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConvertFormat {
    Png,
    Jpeg,
    Webp,
    Avif,
    Heic,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    #[default]
    BottomRight,
}

/// How Mask PII covers what it finds (the `image-pii-mask` operation's `style`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MaskStyle {
    /// A black box with the PII tool's short hint (owner default, 2026-12-10).
    #[default]
    Partial,
    Box,
    Pixelate,
    Blur,
}

impl MaskStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Partial => "partial",
            Self::Box => "box",
            Self::Pixelate => "pixelate",
            Self::Blur => "blur",
        }
    }
}

/// Settings › Screenshots › Capture bar › Privacy (MP-9). A file written before this block
/// existed loads these defaults.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct PrivacySettings {
    pub mask_style: MaskStyle,
    pub mask_faces: bool,
    pub mask_barcodes: bool,
    /// Mask every new screenshot, before auto-compress.
    pub mask_new: bool,
}

impl Default for PrivacySettings {
    fn default() -> Self {
        Self {
            mask_style: MaskStyle::Partial,
            mask_faces: true,
            mask_barcodes: true,
            mask_new: false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct CaptureBarSettings {
    pub version: u32,
    pub enabled: bool,
    pub sources: Sources,
    pub auto_action: AutoAction,
    pub close_after_seconds: u32,
    pub keep_originals_days: u32,
    pub corner: Corner,
    pub trim_copied_text: bool,
    pub privacy: PrivacySettings,
}

impl Default for CaptureBarSettings {
    fn default() -> Self {
        Self {
            version: VERSION,
            enabled: false,
            sources: Sources::default(),
            auto_action: AutoAction::default(),
            close_after_seconds: 30,
            keep_originals_days: 7,
            corner: Corner::default(),
            trim_copied_text: false,
            privacy: PrivacySettings::default(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrivacyUpdate {
    pub mask_style: Option<MaskStyle>,
    pub mask_faces: Option<bool>,
    pub mask_barcodes: Option<bool>,
    pub mask_new: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourcesUpdate {
    pub shortcut: Option<bool>,
    pub folder: Option<bool>,
    pub clipboard: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CaptureBarSettingsUpdate {
    pub version: Option<u32>,
    pub enabled: Option<bool>,
    pub sources: Option<SourcesUpdate>,
    pub auto_action: Option<AutoAction>,
    pub close_after_seconds: Option<u32>,
    pub keep_originals_days: Option<u32>,
    pub corner: Option<Corner>,
    pub trim_copied_text: Option<bool>,
    pub privacy: Option<PrivacyUpdate>,
}

impl CaptureBarSettings {
    /// Applies one update. Every field is checked before any is written, so a refused update
    /// changes nothing.
    pub fn apply(&mut self, update: CaptureBarSettingsUpdate) -> Result<(), String> {
        if update.version.is_some_and(|v| v != VERSION) {
            return Err(VERSION_MESSAGE.into());
        }
        if update
            .close_after_seconds
            .is_some_and(|s| !CLOSE_CHOICES.contains(&s))
        {
            return Err(CLOSE_MESSAGE.into());
        }
        if update
            .keep_originals_days
            .is_some_and(|d| !KEEP_CHOICES.contains(&d))
        {
            return Err(KEEP_MESSAGE.into());
        }

        if let Some(v) = update.enabled {
            self.enabled = v;
        }
        if let Some(sources) = update.sources {
            if let Some(v) = sources.shortcut {
                self.sources.shortcut = v;
            }
            if let Some(v) = sources.folder {
                self.sources.folder = v;
            }
            if let Some(v) = sources.clipboard {
                self.sources.clipboard = v;
            }
        }
        if let Some(v) = update.auto_action {
            self.auto_action = v;
        }
        if let Some(v) = update.close_after_seconds {
            self.close_after_seconds = v;
        }
        if let Some(v) = update.keep_originals_days {
            self.keep_originals_days = v;
        }
        if let Some(v) = update.corner {
            self.corner = v;
        }
        if let Some(v) = update.trim_copied_text {
            self.trim_copied_text = v;
        }
        if let Some(privacy) = update.privacy {
            if let Some(v) = privacy.mask_style {
                self.privacy.mask_style = v;
            }
            if let Some(v) = privacy.mask_faces {
                self.privacy.mask_faces = v;
            }
            if let Some(v) = privacy.mask_barcodes {
                self.privacy.mask_barcodes = v;
            }
            if let Some(v) = privacy.mask_new {
                self.privacy.mask_new = v;
            }
        }
        Ok(())
    }

    /// Milliseconds a ready card stays open, or `None` for "Never".
    pub fn close_after_ms(&self) -> Option<u64> {
        match self.close_after_seconds {
            0 => None,
            seconds => Some(u64::from(seconds) * 1000),
        }
    }

    /// The bar is on and the OfficeKit capture shortcut feeds it.
    pub fn shortcut_on(&self) -> bool {
        self.enabled && self.sources.shortcut
    }

    /// The bar is on and watches the macOS screenshot folder.
    pub fn folder_on(&self) -> bool {
        self.enabled && self.sources.folder
    }

    /// The bar is on and captures images copied to the clipboard.
    pub fn clipboard_on(&self) -> bool {
        self.enabled && self.sources.clipboard
    }

    /// Trims copied plain text. This is a clipboard setting (Settings › Clipboard & snippets since
    /// 2026-12-04), so it runs whether or not the capture bar is on; only the stored key stays here.
    pub fn trim_on(&self) -> bool {
        self.trim_copied_text
    }
}

/// Reads the settings file. Missing, oversized or unparseable files mean defaults; nothing is written.
pub fn load(dir: &Path) -> CaptureBarSettings {
    let path = dir.join(FILE);
    let Ok(metadata) = std::fs::metadata(&path) else {
        return CaptureBarSettings::default();
    };
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return CaptureBarSettings::default();
    }
    std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<CaptureBarSettings>(&bytes).ok())
        .map(|mut stored| {
            // A retired short delay keeps the user's choice of "auto-close" but moves it to the shortest new one.
            if RETIRED_CLOSE_CHOICES.contains(&stored.close_after_seconds) {
                stored.close_after_seconds = 30;
            }
            stored
        })
        .filter(CaptureBarSettings::is_valid)
        .unwrap_or_default()
}

impl CaptureBarSettings {
    /// A stored file must hold the same values an update may set; a hand-edited or older
    /// file with, say, a 999 s delay or a 0-day keep period loads the defaults instead.
    fn is_valid(&self) -> bool {
        self.version == VERSION
            && CLOSE_CHOICES.contains(&self.close_after_seconds)
            && KEEP_CHOICES.contains(&self.keep_originals_days)
    }
}

/// Writes the settings through a temporary file, then renames it into place.
pub fn save(dir: &Path, settings: &CaptureBarSettings) -> Result<(), String> {
    let failed = || SAVE_MESSAGE.to_string();
    std::fs::create_dir_all(dir).map_err(|_| failed())?;
    let bytes = serde_json::to_vec_pretty(settings).map_err(|_| failed())?;
    let temporary = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&temporary, bytes).map_err(|_| failed())?;
    std::fs::rename(&temporary, dir.join(FILE)).map_err(|_| failed())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PIPELINE_ID: &str = "0f8e3c2a-9b1d-4e7f-8a6b-5c4d3e2f1a0b";

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "officekit-capture-bar-settings-{name}-{}",
            Uuid::new_v4()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn update(json: &str) -> CaptureBarSettingsUpdate {
        serde_json::from_str(json).expect("test update parses")
    }

    #[test]
    fn defaults_are_off_compress_six_seconds_seven_days_bottom_right() {
        let s = CaptureBarSettings::default();
        assert_eq!(s.version, 1);
        assert!(!s.enabled);
        assert_eq!(s.sources, Sources::default());
        assert!(!s.sources.shortcut && !s.sources.folder && !s.sources.clipboard);
        assert_eq!(s.auto_action, AutoAction::Compress);
        assert_eq!(s.close_after_seconds, 30);
        assert_eq!(s.keep_originals_days, 7);
        assert_eq!(s.corner, Corner::BottomRight);
        assert!(!s.trim_copied_text);
    }

    #[test]
    fn a_valid_update_applies_every_field() {
        let mut s = CaptureBarSettings::default();
        s.apply(update(
            r#"{"enabled":true,"sources":{"folder":true},"autoAction":{"kind":"off"},
                "closeAfterSeconds":120,"keepOriginalsDays":30,"corner":"top-left",
                "trimCopiedText":true}"#,
        ))
        .unwrap();
        assert!(s.enabled && s.sources.folder && !s.sources.shortcut);
        assert_eq!(s.auto_action, AutoAction::Off);
        assert_eq!(s.close_after_seconds, 120);
        assert_eq!(s.keep_originals_days, 30);
        assert_eq!(s.corner, Corner::TopLeft);
        assert!(s.trim_copied_text);
    }

    #[test]
    fn an_invalid_close_delay_refuses_the_whole_update() {
        let mut s = CaptureBarSettings::default();
        let before = s.clone();
        let err = s
            .apply(update(r#"{"enabled":true,"closeAfterSeconds":5}"#))
            .unwrap_err();
        assert_eq!(err, "Choose 30 seconds, 1, 2 or 5 minutes, or Never");
        assert_eq!(s, before, "no field changed");
    }

    #[test]
    fn an_invalid_keep_period_refuses_the_whole_update() {
        let mut s = CaptureBarSettings::default();
        let before = s.clone();
        let err = s
            .apply(update(
                r#"{"enabled":true,"sources":{"clipboard":true},"keepOriginalsDays":2}"#,
            ))
            .unwrap_err();
        assert_eq!(err, "Keep originals for 1, 7 or 30 days");
        assert_eq!(s, before, "no field changed");
    }

    #[test]
    fn an_unsupported_version_refuses_the_whole_update() {
        let mut s = CaptureBarSettings::default();
        let before = s.clone();
        assert!(s
            .apply(update(r#"{"version":2,"trimCopiedText":true}"#))
            .is_err());
        assert_eq!(s, before);
    }

    #[test]
    fn every_allowed_close_delay_is_accepted_and_maps_to_milliseconds() {
        for (seconds, ms) in [
            (0, None),
            (30, Some(30_000)),
            (60, Some(60_000)),
            (120, Some(120_000)),
            (300, Some(300_000)),
        ] {
            let mut s = CaptureBarSettings::default();
            s.apply(CaptureBarSettingsUpdate {
                close_after_seconds: Some(seconds),
                ..CaptureBarSettingsUpdate::default()
            })
            .unwrap();
            assert_eq!(s.close_after_ms(), ms, "{seconds} seconds");
        }
    }

    #[test]
    fn every_allowed_keep_period_is_accepted() {
        for days in [1, 7, 30] {
            let mut s = CaptureBarSettings::default();
            s.apply(CaptureBarSettingsUpdate {
                keep_originals_days: Some(days),
                ..CaptureBarSettingsUpdate::default()
            })
            .unwrap();
            assert_eq!(s.keep_originals_days, days);
        }
    }

    #[test]
    fn unknown_fields_are_rejected_in_updates_and_in_settings() {
        assert!(serde_json::from_str::<CaptureBarSettingsUpdate>(r#"{"bogus":1}"#).is_err());
        assert!(serde_json::from_str::<CaptureBarSettingsUpdate>(
            r#"{"sources":{"shortcut":true,"bogus":true}}"#
        )
        .is_err());
        assert!(serde_json::from_str::<CaptureBarSettings>(r#"{"bogus":1}"#).is_err());
    }

    #[test]
    fn compress_auto_action_round_trips() {
        let json = r#"{"kind":"compress"}"#;
        let parsed: AutoAction = serde_json::from_str(json).unwrap();
        assert_eq!(parsed, AutoAction::Compress);
        assert_eq!(serde_json::to_string(&parsed).unwrap(), json);
    }

    #[test]
    fn convert_auto_action_round_trips_for_every_format() {
        for (name, format) in [
            ("png", ConvertFormat::Png),
            ("jpeg", ConvertFormat::Jpeg),
            ("webp", ConvertFormat::Webp),
            ("avif", ConvertFormat::Avif),
            ("heic", ConvertFormat::Heic),
        ] {
            let action = AutoAction::Convert { format };
            let json = format!(r#"{{"kind":"convert","format":"{name}"}}"#);
            assert_eq!(serde_json::to_string(&action).unwrap(), json);
            assert_eq!(serde_json::from_str::<AutoAction>(&json).unwrap(), action);
        }
    }

    #[test]
    fn convert_rejects_an_unknown_format() {
        assert!(
            serde_json::from_str::<AutoAction>(r#"{"kind":"convert","format":"gif"}"#).is_err()
        );
    }

    #[test]
    fn pipeline_auto_action_uses_camel_case_uuid_and_round_trips() {
        let json = format!(r#"{{"kind":"pipeline","pipelineId":"{PIPELINE_ID}"}}"#);
        let parsed: AutoAction = serde_json::from_str(&json).unwrap();
        assert_eq!(
            parsed,
            AutoAction::Pipeline {
                pipeline_id: Uuid::parse_str(PIPELINE_ID).unwrap()
            }
        );
        assert_eq!(serde_json::to_string(&parsed).unwrap(), json);
    }

    #[test]
    fn pipeline_rejects_a_non_uuid_id() {
        assert!(serde_json::from_str::<AutoAction>(
            r#"{"kind":"pipeline","pipelineId":"not-a-uuid"}"#
        )
        .is_err());
    }

    #[test]
    fn off_auto_action_round_trips() {
        let json = r#"{"kind":"off"}"#;
        let parsed: AutoAction = serde_json::from_str(json).unwrap();
        assert_eq!(parsed, AutoAction::Off);
        assert_eq!(serde_json::to_string(&parsed).unwrap(), json);
    }

    #[test]
    fn corner_uses_kebab_case_names() {
        assert_eq!(
            serde_json::to_string(&Corner::TopRight).unwrap(),
            r#""top-right""#
        );
        assert_eq!(
            serde_json::from_str::<Corner>(r#""bottom-left""#).unwrap(),
            Corner::BottomLeft
        );
    }

    #[test]
    fn close_after_ms_is_none_for_never() {
        let mut s = CaptureBarSettings::default();
        assert_eq!(s.close_after_ms(), Some(30_000));
        s.close_after_seconds = 0;
        assert_eq!(s.close_after_ms(), None);
    }

    #[test]
    fn saved_settings_load_back_unchanged() {
        let dir = scratch("roundtrip");
        let mut s = CaptureBarSettings::default();
        s.enabled = true;
        s.auto_action = AutoAction::Pipeline {
            pipeline_id: Uuid::parse_str(PIPELINE_ID).unwrap(),
        };
        save(&dir, &s).unwrap();
        assert_eq!(load(&dir), s);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_retired_short_delay_moves_to_thirty_seconds_and_keeps_the_rest_of_the_file() {
        for retired in [3, 6, 10] {
            let dir = scratch(&format!("retired-{retired}"));
            std::fs::create_dir_all(&dir).unwrap();
            let stored = CaptureBarSettings {
                enabled: true,
                close_after_seconds: retired,
                keep_originals_days: 30,
                ..CaptureBarSettings::default()
            };
            std::fs::write(dir.join(FILE), serde_json::to_vec(&stored).unwrap()).unwrap();
            let loaded = load(&dir);
            assert_eq!(
                loaded.close_after_seconds, 30,
                "{retired} seconds moves to 30"
            );
            assert!(loaded.enabled, "the other settings are kept");
            assert_eq!(loaded.keep_originals_days, 30);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn an_out_of_range_saved_delay_or_keep_period_loads_defaults() {
        for (field, value) in [
            ("closeAfterSeconds", 999),
            ("keepOriginalsDays", 0),
            ("version", 2),
        ] {
            let dir = scratch("range");
            std::fs::create_dir_all(&dir).unwrap();
            let mut stored = serde_json::to_value(CaptureBarSettings {
                enabled: true,
                ..CaptureBarSettings::default()
            })
            .unwrap();
            stored[field] = serde_json::json!(value);
            let bytes = serde_json::to_vec(&stored).unwrap();
            std::fs::write(dir.join(FILE), &bytes).unwrap();
            assert_eq!(
                load(&dir),
                CaptureBarSettings::default(),
                "{field} = {value}"
            );
            assert_eq!(
                std::fs::read(dir.join(FILE)).unwrap(),
                bytes,
                "left untouched"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn each_source_needs_the_master_switch_and_its_own_switch() {
        type Probe = fn(&CaptureBarSettings) -> bool;
        let probes: [(&str, Probe, fn(&mut CaptureBarSettings, bool)); 3] = [
            ("shortcut", CaptureBarSettings::shortcut_on, |s, v| {
                s.sources.shortcut = v
            }),
            ("folder", CaptureBarSettings::folder_on, |s, v| {
                s.sources.folder = v
            }),
            ("clipboard", CaptureBarSettings::clipboard_on, |s, v| {
                s.sources.clipboard = v
            }),
        ];
        // Trim copied text follows only its own switch: it is a clipboard setting, not a bar source.
        for (enabled, trim) in [(false, true), (true, true), (false, false), (true, false)] {
            let settings = CaptureBarSettings {
                enabled,
                trim_copied_text: trim,
                ..CaptureBarSettings::default()
            };
            assert_eq!(settings.trim_on(), trim, "trim: enabled={enabled}");
        }
        for (name, probe, set) in probes {
            for (enabled, source, expected) in [
                (false, true, false),
                (true, false, false),
                (false, false, false),
                (true, true, true),
            ] {
                let mut settings = CaptureBarSettings {
                    enabled,
                    ..CaptureBarSettings::default()
                };
                set(&mut settings, source);
                assert_eq!(
                    probe(&settings),
                    expected,
                    "{name}: enabled={enabled} source={source}"
                );
            }
        }
    }

    #[test]
    fn privacy_defaults_are_partial_with_faces_and_codes_and_no_auto_mask() {
        let privacy = CaptureBarSettings::default().privacy;
        assert_eq!(privacy.mask_style, MaskStyle::Partial);
        assert!(privacy.mask_faces && privacy.mask_barcodes);
        assert!(!privacy.mask_new);
        assert_eq!(
            serde_json::to_value(&privacy).unwrap(),
            serde_json::json!({"maskStyle":"partial","maskFaces":true,"maskBarcodes":true,"maskNew":false})
        );
    }

    #[test]
    fn a_settings_file_written_before_privacy_loads_the_privacy_defaults() {
        let dir = scratch("no-privacy");
        std::fs::create_dir_all(&dir).unwrap();
        let mut stored = serde_json::to_value(CaptureBarSettings {
            enabled: true,
            keep_originals_days: 30,
            ..CaptureBarSettings::default()
        })
        .unwrap();
        stored.as_object_mut().unwrap().remove("privacy");
        std::fs::write(dir.join(FILE), serde_json::to_vec(&stored).unwrap()).unwrap();
        let loaded = load(&dir);
        assert!(loaded.enabled, "the rest of the file is kept");
        assert_eq!(loaded.keep_originals_days, 30);
        assert_eq!(loaded.privacy, PrivacySettings::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn privacy_settings_round_trip_through_the_file() {
        let dir = scratch("privacy-roundtrip");
        let mut s = CaptureBarSettings::default();
        s.privacy = PrivacySettings {
            mask_style: MaskStyle::Pixelate,
            mask_faces: false,
            mask_barcodes: true,
            mask_new: true,
        };
        save(&dir, &s).unwrap();
        assert_eq!(load(&dir), s);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_mask_style_uses_its_kebab_case_name() {
        for (name, style) in [
            ("partial", MaskStyle::Partial),
            ("box", MaskStyle::Box),
            ("pixelate", MaskStyle::Pixelate),
            ("blur", MaskStyle::Blur),
        ] {
            let json = format!(r#""{name}""#);
            assert_eq!(serde_json::to_string(&style).unwrap(), json);
            assert_eq!(serde_json::from_str::<MaskStyle>(&json).unwrap(), style);
            assert_eq!(style.as_str(), name);
        }
    }

    #[test]
    fn a_privacy_update_merges_only_the_fields_it_names() {
        let mut s = CaptureBarSettings::default();
        s.apply(update(r#"{"privacy":{"maskStyle":"blur"}}"#))
            .unwrap();
        s.apply(update(r#"{"privacy":{"maskNew":true}}"#)).unwrap();
        assert_eq!(
            s.privacy,
            PrivacySettings {
                mask_style: MaskStyle::Blur,
                mask_faces: true,
                mask_barcodes: true,
                mask_new: true,
            }
        );
        s.apply(update(
            r#"{"privacy":{"maskFaces":false,"maskBarcodes":false}}"#,
        ))
        .unwrap();
        assert!(!s.privacy.mask_faces && !s.privacy.mask_barcodes);
        assert_eq!(s.privacy.mask_style, MaskStyle::Blur, "kept");
    }

    #[test]
    fn an_unknown_mask_style_or_privacy_field_is_rejected() {
        assert!(serde_json::from_str::<CaptureBarSettingsUpdate>(
            r#"{"privacy":{"maskStyle":"scribble"}}"#
        )
        .is_err());
        assert!(serde_json::from_str::<CaptureBarSettingsUpdate>(
            r#"{"privacy":{"maskEverything":true}}"#
        )
        .is_err());
        assert!(serde_json::from_str::<CaptureBarSettings>(
            r#"{"privacy":{"maskStyle":"box","bogus":1}}"#
        )
        .is_err());
        assert!(
            serde_json::from_str::<CaptureBarSettings>(r#"{"privacy":{"maskNew":"yes"}}"#).is_err()
        );
    }

    #[test]
    fn a_missing_file_loads_defaults() {
        let dir = scratch("missing");
        assert_eq!(load(&dir), CaptureBarSettings::default());
    }

    #[test]
    fn a_garbage_file_loads_defaults_and_is_left_untouched() {
        let dir = scratch("garbage");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE);
        std::fs::write(&path, b"{ not json at all").unwrap();
        assert_eq!(load(&dir), CaptureBarSettings::default());
        assert_eq!(std::fs::read(&path).unwrap(), b"{ not json at all");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_oversized_file_loads_defaults_and_is_left_untouched() {
        let dir = scratch("oversized");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE);
        let bytes = vec![b' '; (MAX_BYTES + 1) as usize];
        std::fs::write(&path, &bytes).unwrap();
        assert_eq!(load(&dir), CaptureBarSettings::default());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
