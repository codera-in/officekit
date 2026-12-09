//! What this Mac's processor cannot run. The feature table is `platform-features.json`; the backend reads
//! it for the app. The shell only needs to know whether speech is on, so a Rust test pins the two together.

/// Said by every speech command on an Intel Mac. The UI never offers speech there; this is the backstop.
pub const SPEECH_REFUSAL: &str = "Speech features need Apple silicon.";

/// Dictation, Meeting Notes and Speech Coach run on Apple Silicon only (owner decision, 2026-12-09).
pub fn speech_available_on(architecture: &str) -> bool {
    architecture == "aarch64"
}

/// Whether this build runs speech features.
pub fn speech_available() -> bool {
    speech_available_on(std::env::consts::ARCH)
}

/// Start of every command that captures audio, records, transcribes, or downloads or loads a speech model.
pub fn require_speech() -> Result<(), String> {
    require_speech_on(speech_available())
}

fn require_speech_on(available: bool) -> Result<(), String> {
    if available {
        Ok(())
    } else {
        Err(SPEECH_REFUSAL.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TABLE: &str = include_str!("../../platform-features.json");

    #[test]
    fn speech_runs_on_apple_silicon_only() {
        assert!(speech_available_on("aarch64"));
        assert!(!speech_available_on("x86_64"));
        assert!(!speech_available_on(""));
        assert!(!speech_available_on("arm64"));
    }

    #[test]
    fn this_build_agrees_with_its_architecture() {
        assert_eq!(speech_available(), cfg!(target_arch = "aarch64"));
    }

    /// The text of every definition of `name`, up to its closing brace at column 0.
    fn bodies<'a>(source: &'a str, name: &str) -> Vec<&'a str> {
        let marker = format!("fn {name}(");
        source
            .match_indices(&marker)
            .map(|(start, _)| {
                let rest = &source[start..];
                &rest[..rest.find("\n}\n").map_or(rest.len(), |end| end + 3)]
            })
            .collect()
    }

    #[test]
    fn the_speech_library_is_an_apple_silicon_only_dependency() {
        let manifest = include_str!("../Cargo.toml");
        let section = manifest
            .split("[target.'cfg(all(target_os = \"macos\", target_arch = \"aarch64\"))'.dependencies]")
            .nth(1)
            .expect("an Apple silicon only dependency section");
        let section = section.split("\n[").next().unwrap();
        assert!(section.contains("fluidaudio-rs"));
        let before = manifest.split("[target.'cfg(all(target_os").next().unwrap();
        assert!(
            !before.contains("fluidaudio-rs"),
            "not in the shared sections"
        );
        assert!(include_str!("lib.rs").contains("use fluid_stub::FluidAudio;"));
    }

    #[test]
    fn every_speech_entry_point_is_guarded() {
        let lib = include_str!("lib.rs");
        let coach = include_str!("speech_coach.rs");
        // Each macOS definition (not the non-macOS stub) must start with the guard.
        for name in [
            "dictation_capture_start",
            "dictation_transcribe_audio_file",
            "dictation_meeting_record_start",
            "dictation_hotkey_enable",
            "dictation_prepare_model",
        ] {
            let found = bodies(lib, name);
            assert!(!found.is_empty(), "{name} exists");
            assert!(
                found.iter().any(|body| body.contains("require_speech()")),
                "{name} refuses speech where it is off"
            );
        }
        assert!(bodies(lib, "quick_controls_set_tool")[0].contains("require_speech()"));
        assert!(bodies(lib, "toggle_coach_panel_from_menu")[0].contains("speech_available()"));
        for name in ["speech_coach_set_enabled", "speech_coach_set_listen_in"] {
            assert!(
                bodies(coach, name)[0].contains("require_speech()"),
                "{name} is guarded"
            );
        }
        assert!(
            lib.contains("if platform_features::speech_available() {"),
            "the coach recognition thread starts only where speech runs"
        );
    }

    #[test]
    fn a_speech_command_is_refused_with_the_fixed_message_when_speech_is_off() {
        assert_eq!(require_speech_on(false), Err(SPEECH_REFUSAL.to_string()));
        assert_eq!(require_speech_on(true), Ok(()));
        assert_eq!(SPEECH_REFUSAL, "Speech features need Apple silicon.");
    }

    #[test]
    fn the_table_lists_speech_as_unavailable_on_intel_and_nothing_on_apple_silicon() {
        let table: serde_json::Value =
            serde_json::from_str(TABLE).expect("the table is valid JSON");
        let object = table.as_object().expect("the table is an object");
        assert_eq!(
            object.keys().collect::<Vec<_>>(),
            ["x86_64"],
            "Apple Silicon has no entry"
        );
        let ids: Vec<&str> = object["x86_64"]["unavailable"]
            .as_array()
            .expect("a list")
            .iter()
            .map(|row| row["id"].as_str().expect("an id"))
            .collect();
        for speech in [
            "dictation",
            "meeting_notes",
            "speech_coach",
            "neural_speech_models",
        ] {
            assert!(ids.contains(&speech), "{speech} is masked on Intel");
        }
        assert!(!speech_available_on("x86_64"));
    }
}
