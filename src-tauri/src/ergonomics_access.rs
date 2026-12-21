/// Ergonomics ships in every build the app has (owner decision, 2026-10-23); an unknown profile gets none.
pub fn profile_enabled(profile: &str) -> bool {
    matches!(profile, "development" | "private-beta")
}

/// The secondary reminder webview never receives the main window's IPC authority.
pub fn command_allowed(window: &str, command: &str, profile: &str) -> bool {
    // Settings in the main window shows and sets the same switches; the panel's other actions stay its own.
    if matches!(command, "quick_controls_status" | "quick_controls_set_tool") {
        return matches!(window, "quick-controls" | "main");
    }
    if command.starts_with("quick_controls_") {
        return window == "quick-controls";
    }
    // The Live Workspace shows spoken text, so its webview reaches nothing but its own commands.
    if command.starts_with("coach_workspace_") {
        return window == "coach-workspace";
    }
    // The saved-meeting card (approved mock meeting-saved-popup, 2026-12-16) reaches only its own two commands;
    // the main window alone shows, moves and closes it.
    if window == crate::meeting_result::LABEL {
        return matches!(command, "meeting_result_get" | "meeting_result_action");
    }
    if command.starts_with("meeting_result_") {
        return window == "main";
    }
    // The first-open film reaches only its own commands; the main window opens it and hands it its Home.
    if window == crate::intro_film::LABEL {
        return matches!(
            command,
            "intro_film_shot" | "intro_film_show" | "intro_film_covered" | "intro_film_end"
        );
    }
    if command.starts_with("intro_film_") {
        return window == "main" && matches!(command, "intro_film_open" | "intro_film_view");
    }
    // Native glass behind a web card: only the two floating windows that draw one (approved 2026-12-11).
    if command == "glass_place" {
        return crate::native_glass::GLASS_WINDOWS.contains(&window);
    }
    // The glass behind the whole window belongs to the main window alone.
    if command == "window_glass_place" {
        return window == crate::native_glass::MAIN_WINDOW;
    }
    if window == "coach-workspace" {
        return false;
    }
    // The page that samples the numbers owns the menu bar; Quick controls changes it through its own command.
    // Restore from Trash commands are used only by the main window's Files screen (DEVOPS-2).
    if command.starts_with("menu_stats_")
        || command.starts_with("app_settings_")
        || command.starts_with("calendar_permission_")
        || command.starts_with("trash_")
        || command.starts_with("invoice_")
        || command.starts_with("application_")
        || command.starts_with("startup_item_")
        || command.starts_with("security_settings_")
    {
        return window == "main";
    }
    if window == "quick-controls"
        && matches!(
            command,
            "ergonomics_quick_controls_status" | "ergonomics_quick_controls_set_enabled"
        )
    {
        return true;
    }
    if window == "ergonomics" {
        return profile_enabled(profile)
            && matches!(
                command,
                "ergonomics_get_state"
                    | "ergonomics_reminder_action"
                    | "ergonomics_companion_hit_areas"
            );
    }
    if command.starts_with("ergonomics_") {
        return window == "main" && profile_enabled(profile);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::command_allowed;

    #[test]
    fn the_meeting_card_reaches_only_its_own_commands_and_only_main_drives_it() {
        for command in ["meeting_result_get", "meeting_result_action"] {
            assert!(command_allowed("meeting-result", command, "production"));
        }
        for command in [
            "meeting_result_show",
            "meeting_result_close",
            "result_copy_text",
            "dictation_meeting_record_start",
            "ergonomics_get_state",
            "license_status",
        ] {
            assert!(
                !command_allowed("meeting-result", command, "production"),
                "{command}"
            );
        }
        for command in ["meeting_result_show", "meeting_result_close"] {
            assert!(command_allowed("main", command, "production"));
            for window in ["quick-controls", "ergonomics", "coach-workspace"] {
                assert!(
                    !command_allowed(window, command, "production"),
                    "{window} {command}"
                );
            }
        }
    }

    #[test]
    fn the_main_window_reads_the_switches_and_sets_the_ones_its_settings_show() {
        // Settings shows the on/off dots, Desktops in the menu bar and the menu bar items (owner report 2026-12-20).
        for command in ["quick_controls_status", "quick_controls_set_tool"] {
            assert!(command_allowed("main", command, "production"), "{command}");
            assert!(command_allowed("quick-controls", command, "production"));
            for window in [
                "ergonomics",
                "coach-workspace",
                "meeting-result",
                "intro-film",
            ] {
                assert!(
                    !command_allowed(window, command, "production"),
                    "{window} {command}"
                );
            }
        }
        // The panel's own actions stay the panel's.
        for command in [
            "quick_controls_disable_all",
            "quick_controls_pause_all",
            "quick_controls_open_settings",
        ] {
            assert!(!command_allowed("main", command, "production"), "{command}");
        }
    }

    #[test]
    fn menu_stats_commands_belong_to_the_main_window_only() {
        for command in [
            "menu_stats_status",
            "menu_stats_adopt_legacy",
            "app_settings_status",
            "app_settings_save",
            "calendar_permission_status",
            "calendar_permission_request",
        ] {
            assert!(command_allowed("main", command, "production"));
            for window in ["quick-controls", "ergonomics", "coach-workspace"] {
                assert!(!command_allowed(window, command, "production"));
            }
        }
    }

    #[test]
    fn companion_has_only_two_development_commands() {
        assert!(command_allowed(
            "ergonomics",
            "ergonomics_get_state",
            "development"
        ));
        assert!(command_allowed(
            "ergonomics",
            "ergonomics_reminder_action",
            "development"
        ));
        assert!(command_allowed(
            "ergonomics",
            "ergonomics_companion_hit_areas",
            "development"
        ));
        for (command, profile) in [
            ("ergonomics_get_state", "unknown"),
            ("ergonomics_update_settings", "development"),
            ("ergonomics_preview", "development"),
            ("plugin:event|listen", "development"),
        ] {
            assert!(!command_allowed("ergonomics", command, profile));
        }
    }

    #[test]
    fn trash_restore_commands_are_main_window_only() {
        for command in [
            "trash_restore_confirm",
            "trash_restore_apply",
            "trash_record_forget",
            "trash_restore_reveal",
            "invoice_library_reconnect",
        ] {
            assert!(command_allowed("main", command, "development"));
            assert!(command_allowed("main", command, "private-beta"));
            assert!(!command_allowed("quick-controls", command, "development"));
            assert!(!command_allowed("ergonomics", command, "development"));
        }
    }

    #[test]
    fn application_startup_and_security_commands_are_main_window_only() {
        for command in [
            "application_scan_start",
            "application_removal_apply",
            "application_reveal",
            "application_uninstaller_open",
            "startup_item_set",
            "security_settings_open",
        ] {
            assert!(command_allowed("main", command, "production"));
            for window in ["quick-controls", "ergonomics", "coach-workspace", "other"] {
                assert!(!command_allowed(window, command, "production"));
            }
        }
    }

    #[test]
    fn main_ergonomics_commands_work_in_every_build_and_other_commands_pass_through() {
        for profile in ["development", "private-beta"] {
            assert!(command_allowed(
                "main",
                "ergonomics_update_settings",
                profile
            ));
        }
        assert!(!command_allowed(
            "main",
            "ergonomics_update_settings",
            "unknown"
        ));
        assert!(!command_allowed(
            "other",
            "ergonomics_update_settings",
            "development"
        ));
        assert!(command_allowed("main", "ordinary_command", "private-beta"));
        assert!(command_allowed("other", "ordinary_command", "development"));
    }

    #[test]
    fn coach_workspace_window_gets_only_its_own_commands() {
        for command in [
            "coach_workspace_snapshot",
            "coach_workspace_dismiss",
            "coach_workspace_corrected_text",
            "coach_workspace_done",
        ] {
            assert!(command_allowed("coach-workspace", command, "production"));
            assert!(!command_allowed("main", command, "production"));
            assert!(!command_allowed("quick-controls", command, "production"));
        }
        for command in [
            "speech_coach_status",
            "dictation_start",
            "ergonomics_get_state",
            "quick_controls_set_tool",
        ] {
            assert!(!command_allowed("coach-workspace", command, "development"));
        }
    }

    #[test]
    fn only_the_glass_windows_can_place_native_glass() {
        assert!(command_allowed(
            "quick-controls",
            "glass_place",
            "production"
        ));
        assert!(command_allowed(
            "coach-workspace",
            "glass_place",
            "production"
        ));
        for window in ["main", "ergonomics", "other"] {
            assert!(!command_allowed(window, "glass_place", "development"));
        }
    }

    #[test]
    fn only_the_main_window_can_place_its_window_glass() {
        assert!(command_allowed("main", "window_glass_place", "production"));
        for window in ["quick-controls", "coach-workspace", "ergonomics", "other"] {
            assert!(!command_allowed(
                window,
                "window_glass_place",
                "development"
            ));
        }
    }

    #[test]
    fn quick_controls_get_only_pause_and_resume_authority() {
        assert!(command_allowed(
            "quick-controls",
            "ergonomics_quick_controls_status",
            "private-beta"
        ));
        assert!(command_allowed(
            "quick-controls",
            "ergonomics_quick_controls_set_enabled",
            "production"
        ));
        assert!(!command_allowed(
            "quick-controls",
            "ergonomics_update_settings",
            "development"
        ));
    }
}
